/**
 * conveyor.js
 * ベルトコンベア・コンベアリフト・分岐機・合流機によるアイテム輸送（仕様12）。CPU側・Tick単位。
 *
 * - ベルトの中では「アイテムの種類」と「ベルト上の位置（入口からの距離, ブロック）」を管理する（12-1）。
 * - 搬送量はベルト速度だけで決まる（12-3）。アイテムは最小間隔 itemSpacing を空けて流れ、
 *   流れる速さ(ブロック/秒) = 毎分の搬送量 / 60 × itemSpacing。独立した最大積載量は持たない。
 * - 搬送先が満杯なら先頭のアイテムが止まり、後続も詰まる。空きができれば再開する（12-4）。
 * - 通常分岐機は均等分配（順番に配る）、優先分岐機は設定した優先順位の高い出口から埋める（12-2）。
 * - 通常合流機は順番に取り込み、優先合流機は設定した優先順位の高い入口から取り込む（12-2）。
 * - 施設どうしは必ずベルトでつなぐ（2026-12-16 ユーザー決定）。出口と入口を隣に合わせても直接は受け渡さない。
 * - ベルトは後ろからだけ受け取る。横から突き当てる合流は合流機が要る。後ろが空で片側だけから入るときは角として受け取る（2026-12-05）。
 * - 階段式（3ブロックで1段）と垂直式（リフト）で上下に運べる（12-5・3-4）。
 * - 画面外でも毎Tick同じように動く（仕様2-5）。描画はこの状態を読むだけ。
 */
import { itemEnds, exitTargetCell, shapeKind } from './shapes.js';
import { DIRS } from '../world/directions.js';

/** 一区間の流れる速さを測る時間（秒）と、数字を出し始めるまでの時間 */
const FLOW_WINDOW = 60;
const FLOW_MIN = 10;

const BELT_HEIGHT = 0.42; // 描画用: ベルト面の高さ（セル底面から）。2026-12-16: ベルトを 0.12 浮かせた分（transportModels.js BELT_LIFT）上げた

/** 段違いでつながっていないとみなす、口とベルトの高さの差（段）の上限 */
const LEVEL_GAP_MAX = 3;

function endKey(x, y, z, dir) {
  return `${x},${y},${z},${dir}`;
}

/** 段違いの知らせの文（通知と設備の画面で同じ） */
export function levelGapText({ io, offset }, machineName) {
  return `${machineName}の${io === 'in' ? '搬入口' : '搬出口'}の前のベルトが${Math.abs(offset)}段${offset > 0 ? '高く' : '低く'}、つながっていません`;
}

export class ConveyorSystem {
  constructor(factory) {
    this.factory = factory;
    this.data = factory.data;
    this.tps = factory.tps;
    this.spacing = this.data.config.conveyor.itemSpacing;
    this.dirty = true;
    /** 設備ID → 出口slotごとの { target: building, slot } */
    this.outLinks = new Map();
    /** 設備ID → 入口slotごとの送り元 building（合流機の取り込み用） */
    this.inLinks = new Map();
    /** 設備ID → 出口slotごとの、ベルトをたどった先（routeOf が作る。つなぎ直したら捨てる） */
    this.routes = new Map();
    /** 設備ID → 高さが違ってつながらない搬出入口（levelGapsOf が作る。つなぎ直したら捨てる） */
    this.levelGaps = null;
    /** ベルトID → そのベルトを含む一区間（つなぎ直したら作り直す） */
    this.runs = new Map();
    /** 一区間の最後のベルトID → { since: 測り始めたTick, ticks: 品物が出て行ったTick }（保存しない） */
    this.flows = new Map();
    this.now = 0;
    /** 毎Tickの処理順（下流から） */
    this.order = [];
  }

  markDirty() {
    this.dirty = true;
  }

  isTransport(def) {
    return def.kind === 'belt' || def.kind === 'splitter' || def.kind === 'merger';
  }

  /** ベルトの長さ（経路の実際の長さ。表示速度と輸送速度を一致させるため） */
  lengthOf(building) {
    const kind = shapeKind(building);
    if (kind === 'ramp') return Math.hypot(3, 1);
    if (kind === 'slope') return Math.SQRT2;
    if (kind === 'lift') return Math.abs(building.shape.lift) + 1;
    return 1;
  }

  /** ベルトの流れる速さ（ブロック/秒） */
  speedOf(def) {
    return ((def.itemsPerMinute ?? 60) / 60) * this.spacing;
  }

  /* ---------------- 接続の作り直し ---------------- */
  rebuild() {
    const { buildings } = this.factory;
    const inputsByKey = new Map();
    for (const building of buildings.values()) {
      const def = this.data.buildings.get(building.typeId);
      for (const input of itemEnds(def, building).inputs) {
        inputsByKey.set(endKey(input.x, input.y, input.z, input.dir), { building, slot: input.slot });
      }
    }
    this.outLinks.clear();
    this.inLinks.clear();
    this.routes.clear();
    this.levelGaps = null;
    let directBlocked = 0;
    for (const building of buildings.values()) {
      const def = this.data.buildings.get(building.typeId);
      const links = [];
      for (const output of itemEnds(def, building).outputs) {
        const cell = exitTargetCell(output);
        const target = inputsByKey.get(endKey(cell.x, cell.y, cell.z, output.dir));
        // 施設どうしの受け渡しはベルト必須（2026-12-16 ユーザー決定）。出口と入口を隣に合わせても、
        // どちらかがベルト・リフト・分岐機・合流機でなければつながない
        if (target && target.building !== building && !this.isTransport(def) && !this.isTransport(this.data.buildings.get(target.building.typeId))) {
          directBlocked += 1;
          links[output.slot] = null;
          continue;
        }
        if (target && target.building !== building) {
          links[output.slot] = target;
          if (!this.inLinks.has(target.building.id)) this.inLinks.set(target.building.id, []);
          this.inLinks.get(target.building.id)[target.slot] = building;
        } else {
          links[output.slot] = null;
        }
      }
      this.outLinks.set(building.id, links);
    }
    // 隣に直接合わせた出入口が増えたら知らせる（ベルトを挟むよう案内する）
    if (directBlocked > (this.directBlocked ?? 0)) this.factory.events?.emit('conveyor:directBlocked', directBlocked);
    this.directBlocked = directBlocked;

    // 角のベルト: 平らなベルトで、背面からは入らず片方の側面だけから入るものはカーブとして描く（見た目だけ）
    const curveChanged = [];
    let sideBlocked = 0; // 横から突き当てて、品物が入らないベルト
    for (const building of buildings.values()) {
      const def = this.data.buildings.get(building.typeId);
      if (def.kind !== 'belt') continue;
      let curve = 0;
      if (building.shape?.curve) curve = building.shape.curve; // 角に固定したベルト
      else if (shapeKind(building) === 'flat') {
        const sources = this.inLinks.get(building.id) ?? [];
        if (!sources[0] && Boolean(sources[1]) !== Boolean(sources[2])) curve = sources[1] ? 1 : 2;
      }
      // 横からの合流（サイドロード）は不可（2026-12-05 ユーザー）。後ろが空で片側だけのとき（角）だけ横から入る
      const sources = this.inLinks.get(building.id) ?? [];
      building.sideLocked = !(shapeKind(building) === 'flat' && !sources[0] && Boolean(sources[1]) !== Boolean(sources[2]));
      if (building.sideLocked) sideBlocked += [sources[1], sources[2]].filter((source) => source && this.data.buildings.get(source.typeId).kind === 'belt').length;
      if ((building.curve ?? 0) !== curve) {
        building.curve = curve;
        curveChanged.push(building);
      }
    }
    if (sideBlocked > (this.sideBlocked ?? 0)) this.factory.events?.emit('conveyor:sideBlocked', sideBlocked);
    this.sideBlocked = sideBlocked;
    if (curveChanged.length) this.factory.events?.emit('conveyor:curveChanged', curveChanged);

    this.rebuildRuns();

    // 下流から処理する順番（後ろのアイテムが前のアイテムの位置を正しく見られる）
    const transport = [...buildings.values()].filter((building) => this.isTransport(this.data.buildings.get(building.typeId)));
    const upstreamCount = new Map(transport.map((building) => [building.id, 0]));
    const downstream = new Map();
    for (const building of transport) {
      for (const link of this.outLinks.get(building.id) ?? []) {
        if (!link || !upstreamCount.has(link.building.id)) continue;
        if (!downstream.has(link.building.id)) downstream.set(link.building.id, []);
        downstream.get(link.building.id).push(building);
      }
    }
    // 出口の先が輸送設備でないもの（末端）から逆にたどる
    const outDegree = new Map(transport.map((building) => [building.id, (this.outLinks.get(building.id) ?? []).filter((link) => link && upstreamCount.has(link.building.id)).length]));
    const queue = transport.filter((building) => outDegree.get(building.id) === 0);
    const order = [];
    const seen = new Set();
    while (queue.length) {
      const building = queue.shift();
      if (seen.has(building.id)) continue;
      seen.add(building.id);
      order.push(building);
      for (const upstream of downstream.get(building.id) ?? []) {
        outDegree.set(upstream.id, outDegree.get(upstream.id) - 1);
        if (outDegree.get(upstream.id) <= 0) queue.push(upstream);
      }
    }
    for (const building of transport) if (!seen.has(building.id)) order.push(building); // 輪になったベルト
    this.order = order;
    for (const building of transport) building.sleeping = false; // つなぎ直したら全部起こす
    this.dirty = false;
  }

  /* ---------------- 受け渡し ---------------- */
  canAccept(target, slot, item) {
    const def = this.data.buildings.get(target.typeId);
    if (def.kind === 'belt') {
      if (slot > 0 && target.sideLocked !== false) return false; // 横から入れるのは角（カーブ）のときだけ
      const items = target.items;
      return items.length === 0 || items[items.length - 1].pos >= this.spacing;
    }
    if (def.kind === 'splitter' || def.kind === 'merger') return !target.buffer;
    return this.factory.canInsertItem(target, item, slot);
  }

  accept(target, slot, item) {
    const def = this.data.buildings.get(target.typeId);
    if (def.kind === 'belt') {
      target.items.push({ item, pos: 0 });
      target.sleeping = false;
    } else if (def.kind === 'splitter' || def.kind === 'merger') target.buffer = item;
    else this.factory.insertItem(target, item, slot);
  }

  /**
   * 搬出口 slot から、分岐機・合流機を通らずにベルトだけでたどり着く先（2026-12-23）。
   * @returns {{ belts: object[], target: object|null, slot: number }} target = 最初に当たるベルト以外の設備（行き止まり・輪なら null）
   */
  routeOf(building, slot = 0) {
    if (this.dirty) this.rebuild();
    let routes = this.routes.get(building.id);
    if (!routes) this.routes.set(building.id, (routes = []));
    if (routes[slot]) return routes[slot];
    const belts = [];
    const seen = new Set([building.id]);
    let link = (this.outLinks.get(building.id) ?? [])[slot];
    while (link && !seen.has(link.building.id) && this.data.buildings.get(link.building.typeId).kind === 'belt') {
      seen.add(link.building.id);
      belts.push(link.building);
      link = (this.outLinks.get(link.building.id) ?? [])[0];
    }
    routes[slot] = { belts, target: link && !seen.has(link.building.id) ? link.building : null, slot: link?.slot ?? 0 };
    return routes[slot];
  }

  /** 品物が実際に流れ込む次のベルト。分岐機・合流機・施設・横から突き当てたベルト・行き止まりなら null */
  nextBelt(belt) {
    const link = (this.outLinks.get(belt.id) ?? [])[0];
    if (!link || this.data.buildings.get(link.building.typeId).kind !== 'belt') return null;
    return link.slot > 0 && link.building.sideLocked !== false ? null : link.building;
  }

  /** 品物が実際に流れ込んでくる手前のベルト。無ければ null */
  previousBelt(belt) {
    return (this.inLinks.get(belt.id) ?? []).find((source) => source && this.data.buildings.get(source.typeId).kind === 'belt' && this.nextBelt(source) === belt) ?? null;
  }

  /**
   * ベルトの一区間（仕様 #720 と同じ区切り）。分岐機・合流機・施設で途切れるまでのひと続きで、角・坂・リフトは含む。
   * 同じ区間のどのベルトから呼んでも、同じ物を返す。
   * @returns {{ belts: object[] }} belts = 上流から順。輪になったベルトは一周分
   */
  runOf(belt) {
    if (this.dirty) this.rebuild();
    return this.runs.get(belt.id);
  }

  /** 区間を全部作り直す。最後のベルトが変わらない区間は、流れの記録を引き継ぐ */
  rebuildRuns() {
    this.runs.clear();
    const flows = new Map();
    for (const building of this.factory.buildings.values()) {
      if (this.runs.has(building.id) || this.data.buildings.get(building.typeId).kind !== 'belt') continue;
      const { belts } = this.buildRun(building);
      const { id } = belts[belts.length - 1];
      flows.set(id, this.flows.get(id) ?? { since: this.now, ticks: [] });
    }
    this.flows = flows;
  }

  buildRun(belt) {
    let first = belt;
    for (let previous = this.previousBelt(first); previous && previous !== belt; previous = this.previousBelt(first)) first = previous;
    const run = { belts: [] };
    for (let current = first; current && !this.runs.has(current.id); current = this.nextBelt(current)) {
      run.belts.push(current);
      this.runs.set(current.id, run);
    }
    return run;
  }

  /** ベルトから品物が1個出て行った。区間の最後のベルトなら、流れた数として記録する */
  countOut(belt) {
    const flow = this.flows.get(belt.id);
    if (!flow) return;
    flow.ticks.push(this.now);
    this.trimFlow(flow);
  }

  trimFlow(flow) {
    const oldest = this.now - FLOW_WINDOW * this.tps;
    while (flow.ticks.length && flow.ticks[0] <= oldest) flow.ticks.shift();
  }

  /** 一区間を実際に流れた数（毎分）。直近1分に区間から出て行った数で、測り始めて1分たつまでは今までの分から出す。測り始めは null */
  flowPerMinute(run) {
    const flow = this.flows.get(run.belts[run.belts.length - 1].id);
    const seconds = Math.min(FLOW_WINDOW, (this.now - flow.since) / this.tps);
    if (seconds < FLOW_MIN) return null;
    this.trimFlow(flow);
    return (flow.ticks.length * 60) / seconds;
  }

  /**
   * 設備の搬出口から1個送り出せるか試す（factory から呼ぶ）
   * @param {(route: object) => boolean} [wanted] 出口の先（routeOf）を見て、この品物を送ってよいか決める
   */
  pushFromMachine(building, item, wanted = null) {
    const links = this.outLinks.get(building.id) ?? [];
    for (let attempt = 0; attempt < links.length; attempt += 1) {
      const index = ((building.outputCursor ?? 0) + attempt) % links.length;
      const link = links[index];
      if (!link || !this.canAccept(link.building, link.slot, item)) continue;
      if (wanted && !wanted(this.routeOf(building, index))) continue;
      this.accept(link.building, link.slot, item);
      building.outputCursor = index + 1;
      return true;
    }
    return false;
  }

  /** 外から中身を変えたベルト（手で取った等）と、その手前のベルトを起こす */
  wake(building) {
    building.sleeping = false;
    for (const source of this.inLinks.get(building.id) ?? []) if (source) source.sleeping = false;
  }

  /**
   * 設備の搬出入口のうち、正面のベルト（分岐機・合流機）が段違いで、つながっていないもの（2.75.0）。
   * io は設備から見た向き、offset はベルトが口より何段高いか（低ければ負）。設備とベルトのどちらからでも引ける
   * @returns {Array<{ machine: object, belt: object, io: 'in' | 'out', offset: number }>}
   */
  levelGapsOf(building) {
    if (this.dirty) this.rebuild();
    this.levelGaps ??= this.findLevelGaps();
    return this.levelGaps.get(building.id) ?? [];
  }

  findLevelGaps() {
    const gaps = new Map();
    const add = (id, gap) => {
      if (!gaps.has(id)) gaps.set(id, []);
      gaps.get(id).push(gap);
    };
    // つながっていない入口を、マスと向きごとに集める
    const openInputs = new Map();
    const openOutputs = [];
    for (const building of this.factory.buildings.values()) {
      const def = this.data.buildings.get(building.typeId);
      const transport = this.isTransport(def);
      const { inputs, outputs } = itemEnds(def, building);
      const sources = this.inLinks.get(building.id) ?? [];
      const links = this.outLinks.get(building.id) ?? [];
      for (const input of inputs) {
        // 後ろから受けているベルトの側面は、もともと入口にならない
        if (sources[input.slot] || (def.kind === 'belt' && sources.some(Boolean))) continue;
        const key = `${input.x},${input.z},${input.dir}`;
        if (!openInputs.has(key)) openInputs.set(key, []);
        openInputs.get(key).push({ building, transport, y: input.y });
      }
      for (const output of outputs) if (!links[output.slot]) openOutputs.push({ building, transport, output });
    }
    for (const { building, transport, output } of openOutputs) {
      const cell = exitTargetCell(output);
      for (const input of openInputs.get(`${cell.x},${cell.z},${output.dir}`) ?? []) {
        const up = output.y - input.y;
        // 設備とベルトの組だけ。何段も上（下）を通るベルトは、わざと離した物とみなす
        if (transport === input.transport || input.building === building || !up || Math.abs(up) > LEVEL_GAP_MAX) continue;
        const gap = transport
          ? { machine: input.building, belt: building, io: 'in', offset: up }
          : { machine: building, belt: input.building, io: 'out', offset: -up };
        add(gap.machine.id, gap);
        add(gap.belt.id, gap);
      }
    }
    return gaps;
  }

  hasOutputLink(building) {
    return (this.outLinks.get(building.id) ?? []).some(Boolean);
  }

  /* ---------------- 1Tick ---------------- */
  tick() {
    if (this.dirty) this.rebuild();
    this.now += 1;
    const dt = 1 / this.tps;
    for (const building of this.order) {
      // 眠っているベルト（詰まって動けず、先のベルトも変わっていない）は飛ばす。先が動いたら起こす（結果は変わらない。1.0.0 段階6）
      if (building.sleeping) continue;
      const def = this.data.buildings.get(building.typeId);
      if (def.kind === 'belt') this.tickBelt(building, def, dt);
      else if (def.kind === 'splitter') this.tickSplitter(building, def);
      else if (def.kind === 'merger') this.tickMerger(building, def);
    }
  }

  tickBelt(building, def, dt) {
    const items = building.items;
    if (items.length === 0) {
      building.moving = false;
      return;
    }
    const length = this.lengthOf(building);
    const advance = this.speedOf(def) * dt;
    const link = (this.outLinks.get(building.id) ?? [])[0];
    const nextDef = link ? this.data.buildings.get(link.building.typeId) : null;
    const nextIsBelt = nextDef?.kind === 'belt';
    // 横から突き当てたベルトは流れ込まない（2026-12-05 の決まり。角になっているときだけ入る）。端で止まる
    const sideBlocked = nextIsBelt && link.slot > 0 && link.building.sideLocked !== false;
    let moved = false;

    for (let index = 0; index < items.length; index += 1) {
      const entry = items[index];
      let limit;
      if (index > 0) {
        limit = items[index - 1].pos - this.spacing;
      } else if (nextIsBelt && !sideBlocked) {
        const nextItems = link.building.items;
        limit = nextItems.length ? length + nextItems[nextItems.length - 1].pos - this.spacing : Infinity;
      } else {
        limit = length;
      }
      const target = Math.min(entry.pos + advance, limit);
      if (target > entry.pos + 1e-9) {
        entry.pos = target;
        moved = true;
      }
    }

    // 先頭が端に着いたら次へ渡す（合流機は自分で取り込むので渡さない）
    const front = items[0];
    if (front && front.pos >= length - 1e-9 && link && !sideBlocked) {
      if (nextIsBelt) {
        if (front.pos >= length) {
          items.shift();
          this.countOut(building);
          link.building.items.push({ item: front.item, pos: Math.max(0, front.pos - length) });
          link.building.sleeping = false;
          moved = true;
        }
      } else if (nextDef.kind !== 'merger' && this.canAccept(link.building, link.slot, front.item)) {
        items.shift();
        this.countOut(building);
        this.accept(link.building, link.slot, front.item);
        moved = true;
      }
    }
    building.moving = moved;
    if (moved) {
      // 動いた（後ろに空きができた・先へ渡した）: 手前のベルトを起こす
      const sources = this.inLinks.get(building.id);
      if (sources) for (const source of sources) if (source?.sleeping) source.sleeping = false;
    } else if (nextIsBelt && items.length > 0) {
      // 先のベルトが詰まっていて全く動けない: 先が動くまで眠る
      building.sleeping = true;
    }
  }

  /** 出口・入口の並び順（優先型は優先順位、通常型は順番に） */
  slotOrder(building, def, count) {
    const slots = [...Array(count).keys()];
    if (def.priority) {
      const priorities = building.priorities ?? [1, 2, 3];
      return slots.filter((slot) => (priorities[slot] ?? 0) > 0).sort((a, b) => priorities[a] - priorities[b] || a - b);
    }
    const start = building.cursor ?? 0;
    return slots.map((offset) => (start + offset) % count);
  }

  /** スマート分配器: 品物が指定された出口 → 「すべて」の出口 → 「あふれ」の出口 の順 */
  smartSlots(building, item) {
    const filters = building.filters ?? ['any', 'any', 'any'];
    const order = this.slotOrder(building, {}, 3);
    const exact = order.filter((slot) => filters[slot] === item);
    const named = new Set(filters.filter((f) => f && !['any', 'none', 'overflow', 'other'].includes(f)));
    const other = named.has(item) ? [] : order.filter((slot) => filters[slot] === 'other');
    const any = order.filter((slot) => filters[slot] === 'any');
    const overflow = order.filter((slot) => filters[slot] === 'overflow');
    return { first: [...exact, ...other, ...any], overflow };
  }

  tickSplitter(building, def) {
    if (!building.buffer) return;
    const links = this.outLinks.get(building.id) ?? [];
    if (def.smart) {
      const { first, overflow } = this.smartSlots(building, building.buffer);
      for (const slot of [...first, ...overflow]) {
        const link = links[slot];
        if (!link || !this.canAccept(link.building, link.slot, building.buffer)) continue;
        this.accept(link.building, link.slot, building.buffer);
        building.buffer = null;
        building.cursor = (slot + 1) % 3;
        return;
      }
      return;
    }
    for (const slot of this.slotOrder(building, def, 3)) {
      const link = links[slot];
      if (!link || !this.canAccept(link.building, link.slot, building.buffer)) continue;
      this.accept(link.building, link.slot, building.buffer);
      building.buffer = null;
      building.cursor = (slot + 1) % 3;
      return;
    }
  }

  tickMerger(building, def) {
    const out = (this.outLinks.get(building.id) ?? [])[0];
    if (building.buffer && out && this.canAccept(out.building, out.slot, building.buffer)) {
      this.accept(out.building, out.slot, building.buffer);
      building.buffer = null;
    }
    if (building.buffer) return;
    const sources = this.inLinks.get(building.id) ?? [];
    for (const slot of this.slotOrder(building, def, 3)) {
      const source = sources[slot];
      if (!source || !source.items?.length) continue;
      const front = source.items[0];
      if (front.pos < this.lengthOf(source) - 1e-9) continue;
      source.items.shift();
      this.countOut(source);
      building.buffer = front.item;
      building.cursor = (slot + 1) % 3;
      return;
    }
  }

  /* ---------------- 描画・UI用 ---------------- */
  /** ベルト上の位置 → ワールド座標（描画用。シミュレーションは位置の数値だけを使う） */
  pointOnBelt(building, pos) {
    const y = building.y ?? 0;
    const d = DIRS[building.rotation];
    const cx = building.x + 0.5;
    const cz = building.z + 0.5;
    const kind = shapeKind(building);
    if (kind === 'ramp') {
      const t = pos / this.lengthOf(building);
      return { x: cx + d.x * (-0.5 + 3 * t), y: y + building.shape.ramp * t + BELT_HEIGHT, z: cz + d.z * (-0.5 + 3 * t) };
    }
    if (kind === 'slope') {
      const t = pos / this.lengthOf(building);
      return { x: cx + d.x * (-0.5 + t), y: y + building.shape.slope * t + BELT_HEIGHT, z: cz + d.z * (-0.5 + t) };
    }
    if (kind === 'lift') {
      const h = building.shape.lift;
      if (pos <= 0.5) return { x: cx + d.x * (pos - 0.5), y: y + BELT_HEIGHT, z: cz + d.z * (pos - 0.5) };
      if (pos <= 0.5 + Math.abs(h)) return { x: cx, y: y + Math.sign(h) * (pos - 0.5) + BELT_HEIGHT, z: cz };
      const after = pos - 0.5 - Math.abs(h);
      return { x: cx + d.x * after, y: y + h + BELT_HEIGHT, z: cz + d.z * after };
    }
    if (building.curve) {
      // カーブ: 側面の中央から入り、セルの角を中心とする半径0.5の円弧で正面の中央へ出る
      const e = DIRS[(building.rotation + (building.curve === 1 ? 1 : 3)) % 4]; // 入ってくる向き
      const px = cx - e.x * 0.5 + d.x * 0.5;
      const pz = cz - e.z * 0.5 + d.z * 0.5;
      const angle = (Math.min(1, Math.max(0, pos)) * Math.PI) / 2;
      const c = Math.cos(angle) * 0.5;
      const sn = Math.sin(angle) * 0.5;
      return { x: px - d.x * c + e.x * sn, y: y + BELT_HEIGHT, z: pz - d.z * c + e.z * sn };
    }
    return { x: cx + d.x * (pos - 0.5), y: y + BELT_HEIGHT, z: cz + d.z * (pos - 0.5) };
  }

  /** ベルト上・分岐機内のアイテムを列挙（描画用）。callback(item, point, building, pos)。分岐機内は pos = null */
  forEachItem(callback, filter = null) {
    for (const building of this.factory.buildings.values()) {
      if (filter && (building.items || building.buffer) && !filter(building)) continue;
      if (building.items) {
        for (const entry of building.items) callback(entry.item, this.pointOnBelt(building, entry.pos), building, entry.pos);
      } else if (building.buffer && (building.typeId.startsWith('splitter') || building.typeId.startsWith('merger'))) {
        callback(building.buffer, { x: building.x + 0.5, y: (building.y ?? 0) + 0.55, z: building.z + 0.5 }, building, null);
      }
    }
  }
}

export { BELT_HEIGHT };
