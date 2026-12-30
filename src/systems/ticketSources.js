/**
 * ticketSources.js
 * シンク廃止（2026-12-16）の代わりのチケット稼ぎ: ランダムタスク（RandomTaskSystem）と三次元チャレンジ（ChallengeSystem）。
 *
 * ランダムタスク（2026-12-16 ユーザー決定）
 *
 * - 軌道エレベーターの画面に1件だけ出る（2026-12-25 に Hub の「納品」から移した。仕様 #782）。
 * - 中身は解放済みの設備で作れる製品（phases.json の randomTask.pool から）を1種類、数量は min〜max（5単位）。
 * - 持ち物から納品すると、その場でチケット（品物ごとの tickets、既定 ticketsBase）がもらえ、次のタスクが出る。シャトルは使わない。
 * - 引き直しは無料。ただし rerollSeconds 秒（ゲーム内の時間）に1回まで。
 * - 乱数はワールドのシードと通し番号（納品・引き直しのたびに1増える）から作るので、同じワールドなら同じ順に出る。
 * - 数値は仮値（Claude判断 2026-12-16）。
 */
import { createSeededRandom, randomInt } from '../core/random.js';
import { buildingCells, localToWorldCell } from './shapes.js';
import { footprintCells } from '../world/buildGrid.js';
import { RoofSystem, wallBox } from './walls.js';

/** エリアの中身として片付ける高さ（床からの段）。これより上を通るベルトなどは、エリアの物とみなさない */
const AREA_HEIGHT = 5;
/** エリアにかかっていても片付けない設備 */
const RETURN_BOX = 'challenge_box'; // 端末の横の取り出し箱
const KEEP_KINDS = new Set(['hub', 'space_elevator', 'escape_pod', 'challenge_terminal']);

export class RandomTaskSystem {
  constructor(gameData, inventory, factory, events, seed = 1, hub = null) {
    this.data = gameData;
    this.inventory = inventory;
    this.factory = factory;
    this.events = events;
    this.seed = seed;
    this.hub = hub;
    this.config = { pool: [], ticketsBase: 1, rerollSeconds: 30, ...(gameData.phases?.randomTask ?? {}) };
    this.tps = gameData.config.simulation.ticksPerSecond;
    this.reset();
  }

  reset() {
    this.task = null; // { serial, item, amount, tickets }
    this.delivered = 0;
    this.serial = 0; // 作ったタスクの通し番号
    this.completed = 0; // 納品したタスクの数
    this.rerollTicks = 0; // 次に引き直せるまでの残りTick
  }

  /** ランダムタスクが出ているか（チュートリアル後） */
  get available() {
    return Boolean(this.hub?.tutorialDone) && this.config.pool.length > 0;
  }

  /** 今のタスク（まだ無ければ作る）。出せる品物が無ければ null */
  get current() {
    if (!this.available) return null;
    if (!this.task) this.task = this.generate();
    return this.task;
  }

  /** 作れる品物から1つ選んでタスクを作る */
  generate() {
    const memo = new Map();
    const pool = this.config.pool.filter((entry) => this.data.items.has(entry.item) && this.canMake(entry.item, memo));
    if (!pool.length) return null;
    this.serial += 1;
    const random = createSeededRandom(((this.seed ^ 0x7a5c3d) + Math.imul(this.serial, 2246822519)) >>> 0);
    let entry = pool[Math.floor(random() * pool.length)];
    // 引き直しで同じ品物が続かないようにする（候補が2つ以上あるとき）
    if (this.task && entry.item === this.task.item && pool.length > 1) entry = pool[(pool.indexOf(entry) + 1 + Math.floor(random() * (pool.length - 1))) % pool.length];
    const amount = Math.max(5, Math.round(randomInt(random, entry.min, entry.max) / 5) * 5);
    return { serial: this.serial, item: entry.item, amount, tickets: entry.tickets ?? this.config.ticketsBase ?? 1 };
  }

  /**
   * 今解放されている設備（と Hub の作業台）だけで、材料までさかのぼって作れるか。原料は採掘できる（採掘機が解放済みか手掘り）ものとする。
   * 採取・釣り・家畜など設備の無い入手（レシピの無い品物）は作れる扱い
   */
  canMake(itemId, memo = new Map(), depth = 0) {
    if (memo.has(itemId)) return memo.get(itemId);
    if (depth > 12) return false;
    memo.set(itemId, false); // 循環するレシピは作れない扱いで止める
    const unlocked = this.factory.unlocked;
    const recipes = [...this.data.recipes.values()].filter((recipe) => !recipe.legacy && recipe.outputs.some((out) => out.item === itemId) && !recipe.id.startsWith('unpack_'));
    let ok = recipes.length === 0;
    for (const recipe of recipes) {
      if (recipe.unlockedWith && !unlocked.has(recipe.unlockedWith)) continue;
      if (!(recipe.building === 'workbench' || unlocked.has(recipe.building))) continue;
      if ((recipe.inputs ?? []).every((input) => this.canMake(input.item, memo, depth + 1))) {
        ok = true;
        break;
      }
    }
    memo.set(itemId, ok);
    return ok;
  }

  get remaining() {
    return this.task ? Math.max(0, this.task.amount - this.delivered) : 0;
  }

  get canReroll() {
    return Boolean(this.current) && this.rerollTicks <= 0;
  }

  get rerollSecondsLeft() {
    return Math.ceil(this.rerollTicks / this.tps);
  }

  /** 引き直す（無料、rerollSeconds に1回）。入れていた分は持ち物へ戻す */
  reroll() {
    if (!this.canReroll) return false;
    if (this.delivered > 0) this.hub?.giveItems({ [this.task.item]: this.delivered });
    this.delivered = 0;
    this.task = this.generate();
    this.rerollTicks = Math.round((this.config.rerollSeconds ?? 30) * this.tps);
    this.events.emit('hub:changed', null);
    return true;
  }

  /** 納品した数を決める（納品の枠へ入れた・取り出したとき）。揃ったらチケットを渡して次のタスクを出す */
  setDelivered(amount) {
    const task = this.current;
    if (!task) return;
    this.delivered = amount;
    if (this.remaining === 0) {
      this.completed += 1;
      const name = this.data.itemName ? this.data.itemName(task.item) : task.item;
      this.task = null;
      this.delivered = 0;
      this.hub?.addTickets(task.tickets, `ランダム課題 ${name}×${task.amount}`);
      this.events.emit('randomTask:completed', task);
    }
    this.events.emit('hub:changed', null);
  }

  tick() {
    if (this.rerollTicks > 0) this.rerollTicks -= 1;
  }

  /** 画面の作り直しが要るかを見るための文字列 */
  get signature() {
    return `${this.task?.serial ?? 0}|${this.delivered}|${this.rerollTicks > 0 ? this.rerollSecondsLeft : 0}`;
  }

  toJSON() {
    return { task: this.task, delivered: this.delivered, serial: this.serial, completed: this.completed, rerollTicks: this.rerollTicks };
  }

  loadFrom(saved = {}) {
    this.reset();
    if (!saved) return;
    this.task = saved.task && this.data.items.has(saved.task.item) ? saved.task : null;
    this.delivered = this.task ? Math.min(saved.delivered ?? 0, this.task.amount) : 0;
    this.serial = saved.serial ?? 0;
    this.completed = saved.completed ?? 0;
    this.rerollTicks = Math.max(0, saved.rerollTicks ?? 0);
  }
}

/**
 * 三次元チャレンジ（2026-12-16 ユーザー決定。「一旦最初から解放しっぱなし」）。
 *
 * - 端末とエリアは一体の設備（2026-12-22 仕様。5×5・7×7・9×9・11×11・13×13、最初から置ける）。端末がまわりにエリアを作るのではない。
 * - 端末で段階を選ぶと、エリアの中の排出口（challenge_emitter）と投入口（challenge_intake）が動き出す。
 * - 段階ごとに要るエリアの広さ（stage.area）があり、それ以上の広さの端末で遊べる（どの広さで何を遊べるかは仮。Claude判断）。
 * - 排出口は決まった資源を決まった速さ（rate 個/分）で出す。burst のある排出口は burst 個ずつまとめて出す（上の段階）。
 * - 投入口に届いた数を直近 seconds 秒で数え、始めてから seconds 秒たった後に「1分あたり target 個」以上ならクリア。
 * - 段階式（phases.json の challenges.stages、置き場所はエリアの中のマス）と、レベルを選ぶ自動生成（乱数はシードと通し番号）がある。
 * - 報酬: 段階の初回クリアでチケット（stage.tickets）と称号（stage.title）。2回目以降は repeatTickets。自動生成はレベルと同じ枚数。
 * - クリア・やめると、排出口と投入口は消える。数値は仮値（Claude判断）。
 * - 挑戦中は端末（エリア）を撤去できない（factory.remove）。クリアすると、エリアの中に置いた物を全部片付ける（2026-12-23 ユーザー決定）。
 *   素材と中身は、端末の横に付いている取り出し箱へ入れる（同日ユーザー決定）。やめたとき・段階を切り替えたときは残す
 */
export class ChallengeSystem {
  constructor(gameData, factory, events, seed = 1, hub = null) {
    this.data = gameData;
    this.factory = factory;
    this.events = events;
    this.seed = seed;
    this.hub = hub;
    this.config = { seconds: 60, repeatTickets: 1, stages: [], random: {}, ...(gameData.phases?.challenges ?? {}) };
    this.tps = gameData.config.simulation.ticksPerSecond;
    this.reset();
    events.on('building:removed', ({ building }) => {
      if (this.removing || !this.active) return;
      if (building?.id === this.active.terminalId || this.active.ids.includes(building?.id)) this.end('端末が撤去されたので、チャレンジをやめました');
    });
  }

  reset() {
    this.active = null;
    this.cleared = {}; // 段階 id -> クリア回数
    this.titles = []; // もらった称号
    this.generated = 0; // 自動生成の通し番号
    this.randomCleared = 0;
    this.tickCount = 0;
  }

  get stages() {
    return this.config.stages ?? [];
  }

  stageById(id) {
    return this.stages.find((stage) => stage.id === id) ?? null;
  }

  /** 端末のエリアの1辺（マス） */
  areaOf(terminal) {
    return this.data.buildings.get(terminal.typeId)?.area ?? 0;
  }

  /** 自動生成のレベルに要るエリアの1辺（レベル1=5×5 〜 レベル5=13×13） */
  areaForLevel(level) {
    return 3 + level * 2;
  }

  /** 自動生成のレイアウト（level 1〜5）。size×size のエリアの中に、投入口を真ん中、排出口を外側に置く */
  generate(level, serial, size) {
    const cfg = { items: ['iron_ore', 'copper_ore', 'limestone', 'coal'], ...(this.config.random ?? {}) };
    const random = createSeededRandom(((this.seed ^ 0x3d3c4a1) + Math.imul(serial, 2654435761) + level * 7919) >>> 0);
    const count = [1, 2, 2, 3, 4][level - 1] ?? 2;
    const middle = (size - 1) / 2;
    const intake = { x: middle, z: middle };
    // 外周と、その1マス内側から選ぶ。端末のまわりと、排出口どうしが近い所は除く
    const edge = [];
    for (let x = 0; x < size; x += 1) {
      for (let z = 0; z < size; z += 1) {
        const ring = Math.min(x, z, size - 1 - x, size - 1 - z);
        if (ring > (size >= 9 ? 1 : 0) || x + z < 3) continue;
        // 投入口（2×2）の前後の、ベルトをつなぐマスは空けておく
        if (x >= intake.x - 1 && x <= intake.x + 2 && z >= intake.z - 1 && z <= intake.z + 2) continue;
        edge.push({ x, z });
      }
    }
    const emitters = [];
    for (let k = 0; k < count; k += 1) {
      const free = edge.filter((cell) => emitters.every((entry) => Math.abs(entry.x - cell.x) + Math.abs(entry.z - cell.z) >= 4));
      if (!free.length) break;
      const cell = free[Math.floor(random() * free.length)];
      const rate = Math.min(90, 20 + level * 8 + Math.floor(random() * 3) * 5);
      const burst = level >= 3 && k % 2 === 1 ? 10 + level * 3 : 0;
      emitters.push({ ...cell, dy: level >= 4 && k % 2 === 0 ? 1 : 0, item: cfg.items[Math.floor(random() * cfg.items.length)], rate, burst });
    }
    const total = emitters.reduce((sum, entry) => sum + entry.rate, 0);
    return { id: `random_${level}`, name: `自動生成 レベル${level}`, level, area: size, intake, emitters, target: Math.max(10, Math.floor((total * 0.8) / 5) * 5), tickets: level };
  }

  /** 排出口の向き: 正面の1マス先が投入口にいちばん近い向き */
  facingToward(x, z, tx, tz) {
    const def = this.data.buildings.get('challenge_emitter');
    let best = 0;
    let bestDistance = Infinity;
    for (let rotation = 0; rotation < 4; rotation += 1) {
      const front = localToWorldCell(def, { x, z, rotation }, 0, -1);
      const distance = Math.hypot(front.x - tx, front.z - tz);
      if (distance < bestDistance) {
        bestDistance = distance;
        best = rotation;
      }
    }
    return best;
  }

  /** layout を端末のエリアの中に置く。置けなければ置いた分を消して理由を返す */
  placeLayout(terminal, layout) {
    const def = this.data.buildings.get(terminal.typeId);
    // 段階より広いエリアでは真ん中に寄せる
    const offset = Math.floor((def.area - layout.area) / 2);
    // 巨大Hubでは、床の5×5・7×7の線に合わせて端末の側（西）へ寄せる
    const cellAt = (x, z) => localToWorldCell(def, terminal, x + (def.terminalCell ? 0 : offset), z + offset);
    const floor = terminal.y ?? 0;
    const placed = [];
    const fail = (what, reason) => {
      this.removing = true;
      for (const id of placed) this.factory.remove(id, { force: true });
      this.removing = false;
      return { ok: false, reason: reason === 'ほかの物と重なっています' ? `${what}の場所に物があります。エリアの中を片付けてから始めてください` : `${what}を置けません（${reason}）` };
    };
    const a = cellAt(layout.intake.x, layout.intake.z);
    const b = cellAt(layout.intake.x + 1, layout.intake.z + 1);
    const ix = Math.min(a.x, b.x);
    const iz = Math.min(a.z, b.z);
    const intake = this.factory.place('challenge_intake', ix, iz, terminal.rotation, null, { free: true, y: floor });
    if (!intake.ok) return fail('投入口', intake.reason);
    placed.push(intake.building.id);
    const emitters = [];
    for (const entry of layout.emitters) {
      const { x, z } = cellAt(entry.x, entry.z);
      const rotation = this.facingToward(x, z, ix + 0.5, iz + 0.5);
      const result = this.factory.place('challenge_emitter', x, z, rotation, null, { free: true, y: floor + (entry.dy ?? 0) });
      if (!result.ok) return fail('排出口', result.reason);
      placed.push(result.building.id);
      emitters.push({ id: result.building.id, item: entry.item, rate: entry.rate, burst: entry.burst ?? 0, progress: 0 });
    }
    return { ok: true, intakeId: intake.building.id, emitters, ids: placed };
  }

  /** 始める。spec = { stage: id } か { level: 1〜5 } */
  start(terminal, spec) {
    const size = this.areaOf(terminal);
    let layout = spec.stage ? this.stageById(spec.stage) : null;
    const level = Math.max(1, Math.min(5, spec.level ?? 1));
    const need = layout ? layout.area : this.areaForLevel(level);
    if (size < need) return { ok: false, reason: `${need}×${need}以上のチャレンジ端末で遊べます` };
    if (this.active) this.end();
    let result = null;
    if (layout) result = this.placeLayout(terminal, layout);
    else {
      // 自動生成は置ける配置が出るまで作り直す
      for (let attempt = 0; attempt < 24; attempt += 1) {
        this.generated += 1;
        layout = this.generate(level, this.generated, size);
        result = this.placeLayout(terminal, layout);
        if (result.ok) break;
      }
    }
    if (!result?.ok) return result ?? { ok: false, reason: '段階がありません' };
    this.active = {
      stageId: spec.stage ?? null,
      level: layout.level ?? null,
      name: layout.name,
      target: layout.target,
      tickets: layout.tickets ?? 1,
      title: layout.title ?? null,
      terminalId: terminal.id,
      inArea: true,
      intakeId: result.intakeId,
      emitters: result.emitters,
      ids: result.ids,
      items: [...new Set(layout.emitters.map((entry) => entry.item))],
      startTick: this.tickCount,
      log: [],
    };
    this.events.emit('challenge:started', this.active);
    this.events.emit('hub:changed', null);
    return { ok: true };
  }

  /** やめる（排出口と投入口を消す） */
  end(message = null) {
    if (!this.active) return;
    const ids = this.active.ids;
    this.active = null;
    this.removing = true;
    for (const id of ids) this.factory.remove(id, { force: true });
    this.removing = false;
    if (message) this.events.emit('challenge:ended', { message });
    this.events.emit('hub:changed', null);
  }

  /** 何も消さずにチャレンジを終える（設備を全部消すとき） */
  forget() {
    this.active = null;
  }

  emitterOf(building) {
    return this.active?.emitters.find((entry) => entry.id === building.id) ?? null;
  }

  /** 排出口: 毎Tick。出す分を building.output に足す（ベルトへは factory が1Tickに1個ずつ送る） */
  tickEmitter(building) {
    const entry = this.emitterOf(building);
    if (!entry) return;
    const have = building.output?.amount ?? 0;
    if (have >= 60) {
      building.running = false;
      return;
    }
    building.running = true;
    entry.progress += entry.rate / 60 / this.tps;
    const step = entry.burst > 0 ? entry.burst : 1;
    while (entry.progress >= step) {
      entry.progress -= step;
      building.output = { item: entry.item, amount: (building.output?.amount ?? 0) + step };
    }
  }

  canAccept(building, item) {
    return Boolean(this.active && this.active.intakeId === building.id && this.active.items.includes(item));
  }

  insert(building, item) {
    if (!this.canAccept(building, item)) return;
    this.active.log.push(this.tickCount);
  }

  get windowTicks() {
    return Math.round((this.config.seconds ?? 60) * this.tps);
  }

  /** 今の速さ（直近 seconds 秒に届いた数を1分あたりに直す） */
  get rate() {
    if (!this.active) return 0;
    return Math.round((this.active.log.length * 60) / (this.config.seconds ?? 60));
  }

  /** 始めてからの秒数 */
  get elapsedSeconds() {
    return this.active ? Math.floor((this.tickCount - this.active.startTick) / this.tps) : 0;
  }

  tick() {
    this.tickCount += 1;
    const active = this.active;
    if (!active) return;
    const from = this.tickCount - this.windowTicks;
    while (active.log.length && active.log[0] <= from) active.log.shift();
    if (this.tickCount - active.startTick >= this.windowTicks && this.rate >= active.target) this.clear();
  }

  clear() {
    const active = this.active;
    let tickets = active.tickets;
    let title = null;
    if (active.stageId) {
      const first = !this.cleared[active.stageId];
      this.cleared[active.stageId] = (this.cleared[active.stageId] ?? 0) + 1;
      if (!first) tickets = this.config.repeatTickets ?? 1;
      if (first && active.title && !this.titles.includes(active.title)) {
        this.titles.push(active.title);
        title = active.title;
      }
    } else this.randomCleared += 1;
    const name = active.name;
    const terminal = this.factory.buildings.get(active.terminalId);
    this.end();
    const { kept, returned } = terminal ? this.clearArea(terminal) : { kept: 0, returned: 0 };
    this.hub?.addTickets(tickets, `三次元チャレンジ ${name}`);
    this.events.emit('challenge:cleared', { name, tickets, title, kept, returned });
  }

  /** エリアの中に少しでもかかっている設備 */
  contentsOf(terminal) {
    const def = this.data.buildings.get(terminal.typeId);
    const floor = terminal.y ?? 0;
    const cells = footprintCells(terminal.x, terminal.z, def.size, terminal.rotation);
    const inArea = new Set(cells.map((cell) => `${cell.x},${cell.z}`));
    const minX = Math.min(...cells.map((cell) => cell.x));
    const minZ = Math.min(...cells.map((cell) => cell.z));
    // 壁・電柱はマスの縁や角に立つので、エリアの外周の線の上は外の物とみなす
    const strictlyInside = (x, z) => x > minX && z > minZ && x < minX + def.area && z < minZ + def.area;
    const inHeight = (y) => y >= floor && y < floor + AREA_HEIGHT;
    return [...this.factory.buildings.values()].filter((building) => {
      const kind = this.data.buildings.get(building.typeId);
      if (!kind || building.hubId || kind.buildable === false || KEEP_KINDS.has(kind.kind) || kind.kind === 'wire') return false; // 電線は、つないだ設備と一緒に外れる
      const y = building.y ?? 0;
      if (kind.kind === 'wall') {
        const box = wallBox(kind, building);
        return inHeight(y) && strictlyInside(box.cx, box.cz);
      }
      if (kind.kind === 'roof') return inHeight(y) && RoofSystem.tileCells(kind, building).some((cell) => inArea.has(`${cell.x},${cell.z}`));
      if (kind.kind === 'pole') return inHeight(y) && strictlyInside(building.x, building.z);
      // 土台の y は上面の高さなので、床と同じ高さならエリアを支えている土台。残す。
      // 斜めの物は y が低い端、畑は厚みが無いので、床と同じ高さでも床の上に置いた物のことがある（畑は置いた順で見分ける）
      if (kind.kind === 'foundation') {
        const tile = kind.tile ?? 1;
        const covers = cells.some((cell) => cell.x >= building.x && cell.x < building.x + tile && cell.z >= building.z && cell.z < building.z + tile);
        const placedLater = Number(building.id.slice(1)) > Number(terminal.id.slice(1));
        return covers && inHeight(y) && (y > floor || Boolean(kind.ramp) || (kind.surface === 'farm' && placedLater));
      }
      return buildingCells(kind, building).some((cell) => inHeight(cell.y) && inArea.has(`${cell.x},${cell.z}`));
    });
  }

  /** 取り出し箱を置くマス（端末の隣。どの段階の排出口・投入口とも重ならない） */
  boxCell(terminal) {
    const def = this.data.buildings.get(terminal.typeId);
    return localToWorldCell(def, terminal, def.boxCell?.x ?? 1, def.boxCell?.z ?? 0);
  }

  /** 端末の横の取り出し箱（無ければ null） */
  boxOf(terminal) {
    const cell = this.boxCell(terminal);
    const building = this.factory.buildings.get(this.factory.space.get(cell.x, terminal.y ?? 0, cell.z));
    return building?.typeId === RETURN_BOX ? building : null;
  }

  /** 取り出し箱が無ければ置く。前のセーブでそのマスに物があるときは置けず null（次にエリアを片付けたときに置く） */
  ensureBox(terminal) {
    const box = this.boxOf(terminal);
    if (box) return box;
    const cell = this.boxCell(terminal);
    const result = this.factory.place(RETURN_BOX, cell.x, cell.z, terminal.rotation, null, { free: true, y: terminal.y ?? 0 });
    return result.ok ? result.building : null;
  }

  /** 読み込みの後: 取り出し箱が付く前のセーブの端末にも箱を置く */
  ensureBoxes() {
    for (const building of [...this.factory.buildings.values()]) if (this.areaOf(building)) this.ensureBox(building);
  }

  /** エリアの中に置いた物を全部片付け、素材と中身を取り出し箱へ入れる。戻り値は { kept: 片付けられず残った数, returned: 箱へ入れた個数 } */
  clearArea(terminal) {
    // 土台は上の物を片付けてから、高い順に
    const isFoundation = (building) => this.data.buildings.get(building.typeId).kind === 'foundation';
    const list = this.contentsOf(terminal).sort((a, b) => Number(isFoundation(a)) - Number(isFoundation(b)) || (b.y ?? 0) - (a.y ?? 0));
    const counts = {};
    let kept = 0;
    for (const building of list) {
      if (this.factory.buildings.has(building.id) && !this.factory.remove(building.id, { replaced: true, into: counts })) kept += 1;
    }
    const box = this.ensureBox(terminal);
    if (box) for (const [item, amount] of Object.entries(counts)) box.storage[item] = (box.storage[item] ?? 0) + amount;
    else this.hub?.giveItems(counts); // 箱のマスが落とし物ボックスなどでふさがっているとき
    return { kept, returned: Object.values(counts).reduce((sum, amount) => sum + amount, 0) };
  }

  toJSON() {
    return { active: this.active, cleared: this.cleared, titles: this.titles, generated: this.generated, randomCleared: this.randomCleared, tickCount: this.tickCount };
  }

  loadFrom(saved = {}) {
    this.reset();
    if (!saved) return;
    this.cleared = saved.cleared ?? {};
    this.titles = saved.titles ?? [];
    this.generated = saved.generated ?? 0;
    this.randomCleared = saved.randomCleared ?? 0;
    this.tickCount = saved.tickCount ?? 0;
    const active = saved.active;
    // 排出口・投入口が読み込めていなければ、チャレンジはやめた扱い
    // エリア一体になる前（端末のまわりに出していたころ）の挑戦もやめた扱い
    if (active?.inArea && [active.intakeId, ...active.emitters.map((entry) => entry.id)].every((id) => this.factory.buildings.has(id))) this.active = active;
    else if (active) {
      this.removing = true;
      for (const id of active.ids ?? []) if (this.factory.buildings.has(id)) this.factory.remove(id, { force: true });
      this.removing = false;
    }
  }
}
