/**
 * overview.js
 * 工場を見渡す画面（仕様 #727、2.40.0）。マップの「工場を見渡す」から開く。
 * - 建築とは別の、見るだけの画面。物の流れ（ベルトの品物・パイプの液体・乗り物）と、止まっている場所を地図の上に出す。
 * - 開いたときは工場全体が入る広さにする。動かし方・縮尺は MapView と同じ（ドラッグ・ホイール・コントローラー）。
 * - 止まっていることは知らせるが、原因は書かない（仕様 #723・UX-rule 5）。毎分の数や合計も出さない（生産統計は入れない、#721）。
 * - 設備の「動作中・待ち・停止」は世界の状態ランプと同じ判定・同じ色（statusLamps.js の machineState）。
 */
import { el } from './dom.js';
import { icon } from './icons.js';
import { guide } from './inputGuide.js';
import { MapView } from './mapView.js';
import { LAMP_COLORS, machineState } from '../render/statusLamps.js';
import { footprintCenter, rotatedSize } from '../world/buildGrid.js';
import { DIRS } from '../world/directions.js';

const SAMPLE_MS = 250; // 状態を調べ直す間隔
const DRAW_MS = 50; // 描き直す間隔（スマホの負荷を抑える）
const CARRY_STOP_SECONDS = 10; // 仮の値: ベルトの品物がこの時間まったく動かなければ「止まっている」（遅い設備の順番待ちと分ける）
const RUN_HOLD_MS = 3000; // 仮の値: 設備・パイプが動いてからこの時間は「動いている」のまま（材料が届く一瞬の合間でちらつかせない）
const MIN_SPAN = 16;
const MAX_SPAN = 4096;
const MAX_PIXEL_RATIO = 2;

const STATE_NAMES = { run: '動いている', wait: '待ち', stop: '止まっている', empty: '空' };
const COLORS = {
  flow: '#7fd6ff', // 流れているベルト（DESIGN.md の line）
  fluid: '#63e3d1', // 流れているパイプ（teal）
  empty: '#575c62',
  track: 'rgba(167, 173, 178, 0.35)', // 道・線路
  building: '#a7adb2', // 状態の無い設備（倉庫など）
  vehicle: '#a77bff',
  outline: '#0c1014',
  selected: '#ffffff',
};
const TRACK_KINDS = new Set(['rail', 'truck_route']);
// 流れにも停止にも関わらないもの（床・壁・電線・飾り・着陸ポッド・落とし物）は描かない
const HIDDEN_KINDS = new Set(['wire', 'pole', 'foundation', 'wall', 'roof', 'fence', 'paint', 'signal_wire', 'repeater', 'rail_signal', 'target', 'hub', 'escape_pod', 'bed']);

export class FactoryOverview extends MapView {
  constructor(game) {
    super(game);
    this.spanCells = 64;
    this.lastRun = new Map(); // 設備ID・パイプ網 → 最後に動いているのを見た時刻
    this.cycle = new Map(); // 一覧の行 → 次に見せる場所の番号
    this.reset();
  }

  /** 調べた結果。描くときは工場全体ではなくこれだけを見る */
  reset() {
    this.belts = []; // { building, state, path:[{x,z}] }
    this.pipes = []; // { cell, state }
    this.machines = []; // { building, def, state, center, size }
    this.tracks = []; // building
    this.stops = []; // 止まっている・待っている場所 { key, state, name, x, z }
    this.selected = null;
    this.sampledAt = -Infinity;
    this.drawnAt = -Infinity;
  }

  get span() {
    return this.spanCells;
  }

  zoom(delta) {
    this.spanCells = Math.max(MIN_SPAN, Math.min(MAX_SPAN, this.spanCells * (delta > 0 ? 1.5 : 1 / 1.5)));
    this.draw();
  }

  /** 工場全体が入る中心と縮尺にする */
  fit() {
    let minX = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxZ = -Infinity;
    const include = (x0, z0, x1, z1) => {
      minX = Math.min(minX, x0);
      minZ = Math.min(minZ, z0);
      maxX = Math.max(maxX, x1);
      maxZ = Math.max(maxZ, z1);
    };
    for (const { center, size } of this.machines) include(center.x - size.width / 2, center.z - size.depth / 2, center.x + size.width / 2, center.z + size.depth / 2);
    for (const { building } of this.belts) include(building.x, building.z, building.x + 1, building.z + 1);
    for (const { cell } of this.pipes) include(cell.x, cell.z, cell.x + 1, cell.z + 1);
    const hub = this.game.hubBuilding;
    if (hub) include(hub.x, hub.z, hub.x + 1, hub.z + 1);
    if (!Number.isFinite(minX)) {
      this.center = null; // まだ何も建てていない: 自分のまわり
      this.spanCells = 64;
      return;
    }
    this.center = { x: (minX + maxX) / 2, z: (minZ + maxZ) / 2 };
    this.spanCells = Math.max(32, Math.min(MAX_SPAN, Math.max(maxX - minX, maxZ - minZ) * 1.12));
  }

  /* ---------------- 画面 ---------------- */
  render() {
    this.reset();
    this.canvas = el('canvas', { class: 'map-view__canvas', role: 'img', 'aria-label': '工場全体の物の流れと、止まっている場所' });
    this.bindCanvas(this.canvas);
    this.scaleLabel = el('span', { class: 'map-view__scale' });
    this.counts = {};
    const legend = (state, name) => {
      this.counts[state] = el('b', { class: 'overview__count', text: '0' });
      return el('span', { class: 'overview__key' }, [el('i', { class: `overview__mark overview__mark--${state}` }), name, this.counts[state]]);
    };
    this.pickBox = el('div', { class: 'map-view__pending', hidden: true, 'aria-live': 'polite' });
    this.list = el('div', { class: 'overview__list' });
    this.rows = new Map();
    this.sample();
    this.fit();
    return [
      el('div', { class: 'panel__header' }, [
        el('h2', { class: 'panel__title', text: '工場の見渡し' }),
        guide('p', 'panel__subtitle', '<kb>ドラッグで動かし、ホイールで縮尺。クリックした物を調べられます。</kb><touch>なぞって動かし、タップした物を調べられます。</touch><pad>[RS]で動かす　[LT][RT]で縮尺　[X]で真ん中の物を調べる。</pad>'),
      ]),
      el('div', { class: 'map-view overview' }, [
        el('div', { class: 'overview__legend' }, [
          legend('run', '動いている'),
          legend('wait', '待ち'),
          legend('stop', '止まっている'),
          el('span', { class: 'overview__key' }, [el('i', { class: 'overview__line overview__line--belt' }), 'ベルト']),
          el('span', { class: 'overview__key' }, [el('i', { class: 'overview__line overview__line--pipe' }), 'パイプ']),
          el('span', { class: 'overview__key' }, [el('i', { class: 'overview__line overview__line--stop' }), '流れていない']),
        ]),
        el('div', { class: 'map-view__frame overview__frame' }, [this.canvas, el('span', { class: 'map-view__north', text: '北' }), el('span', { class: 'map-view__cross pad-only', 'aria-hidden': 'true' })]),
        el('div', { class: 'overview__side' }, [
          el('div', { class: 'map-view__tools' }, [
            el('button', { class: 'btn btn--icon', type: 'button', 'aria-label': '広く', onclick: () => this.zoom(1) }, [icon('minus', { size: 18 })]),
            this.scaleLabel,
            el('button', { class: 'btn btn--icon', type: 'button', 'aria-label': '狭く', onclick: () => this.zoom(-1) }, [icon('plus', { size: 18 })]),
            el('button', { class: 'btn', type: 'button', onclick: () => { this.fit(); this.draw(); } }, [icon('scan-eye', { size: 16 }), '全体を見る']),
            el('button', { class: 'btn', type: 'button', onclick: () => { this.center = null; this.draw(); } }, [icon('locate', { size: 16 }), '自分の位置']),
            el('button', { class: 'btn', type: 'button', onclick: () => this.game.panels.open('map') }, [icon('map', { size: 16 }), 'マップに戻る']),
          ]),
          this.pickBox,
          this.list,
        ]),
      ]),
    ];
  }

  /** 毎フレーム（画面を開いている間） */
  update() {
    if (!this.canvas?.isConnected) return;
    const now = performance.now();
    if (now - this.sampledAt >= SAMPLE_MS) this.sample(now);
    if (now - this.drawnAt < DRAW_MS) return;
    this.ensureTerrain();
    this.stepTerrain();
    this.draw();
  }

  /* ---------------- 状態を調べる ---------------- */
  sample(now = performance.now()) {
    this.sampledAt = now;
    const { factory, data } = this.game;
    this.belts = [];
    this.machines = [];
    this.tracks = [];
    this.pipes = [];
    const counts = { run: 0, wait: 0, stop: 0 };
    const carriers = new Map(); // ベルト・分岐機・合流機のID → 状態
    for (const building of factory.buildings.values()) {
      const def = data.buildings.get(building.typeId);
      if (!def || HIDDEN_KINDS.has(def.kind) || def.kind === 'pipe' || def.id === 'death_crate') continue;
      if (factory.conveyor.isTransport(def)) {
        const state = this.carrierState(building);
        carriers.set(building.id, state);
        this.belts.push({ building, state, path: def.kind === 'belt' ? this.beltPath(building) : null });
      } else if (TRACK_KINDS.has(def.kind)) this.tracks.push(building);
      else {
        const lamp = def.railPower ? null : machineState(building, def);
        const state = lamp && this.settle(building.id, lamp, now);
        if (state) counts[state] += 1;
        this.machines.push({ building, def, state, center: footprintCenter(building.x, building.z, def.size, building.rotation ?? 0), size: rotatedSize(def.size, building.rotation ?? 0) });
      }
    }
    for (const cell of factory.fluids.cells.values()) {
      const network = cell.network;
      if (!network) continue;
      this.pipes.push({ cell, state: network.amount <= 1e-3 ? 'empty' : this.settle(network, network.flow > 0.005 ? 'run' : 'stop', now) });
    }
    for (const [key, time] of this.lastRun) if (now - time > RUN_HOLD_MS) this.lastRun.delete(key);
    this.collectStops(carriers);
    if (this.selected && !this.stillThere(this.selected)) this.selected = null;
    for (const [state, node] of Object.entries(this.counts ?? {})) setText(node, String(counts[state]));
    this.renderList();
    this.renderPick();
  }

  /** 一瞬の合間は「動いている」のままにする */
  settle(key, state, now) {
    if (state === 'run') this.lastRun.set(key, now);
    else if (now - (this.lastRun.get(key) ?? -Infinity) <= RUN_HOLD_MS) return 'run';
    return state;
  }

  /** ベルト・分岐機・合流機: 品物が最後に動いた Tick（conveyor.js の movedTick）から判定する */
  carrierState(building) {
    const { tickIndex = 0, tps } = this.game.factory;
    if (!building.items?.length && !building.buffer) return 'empty';
    return tickIndex - (building.movedTick ?? 0) > CARRY_STOP_SECONDS * tps ? 'stop' : 'run';
  }

  beltPath(building) {
    const { conveyor } = this.game.factory;
    const length = conveyor.lengthOf(building);
    const steps = building.curve ? [0, 0.5, 1] : [0, 1];
    return steps.map((t) => conveyor.pointOnBelt(building, length * t));
  }

  /**
   * 止まっている・待っている場所をまとめる。
   * つながって止まったベルトは、いちばん先（それより先が止まったベルトではない所）の1か所だけを出す
   */
  collectStops(carriers) {
    const { factory, data } = this.game;
    this.stops = [];
    for (const { building, def, state, center } of this.machines) {
      if (state !== 'stop' && state !== 'wait') continue;
      this.stops.push({ key: `${state}:${def.id}`, state, name: def.name, id: building.id, x: center.x, z: center.z });
    }
    for (const { building, state } of this.belts) {
      if (state !== 'stop') continue;
      const next = factory.conveyor.outLinks.get(building.id) ?? [];
      if (next.some((link) => link && carriers.get(link.building.id) === 'stop')) continue;
      const item = building.items?.[0]?.item ?? building.buffer;
      this.stops.push({ key: `stop:carry:${item}`, state: 'stop', name: `ベルト（${data.itemName(item)}）`, id: building.id, x: building.x + 0.5, z: building.z + 0.5 });
    }
    const seen = new Set();
    for (const { cell, state } of this.pipes) {
      if (state !== 'stop' || seen.has(cell.network)) continue;
      seen.add(cell.network);
      const fluid = cell.network.fluid;
      this.stops.push({ key: `stop:pipe:${fluid}`, state: 'stop', name: `パイプ（${data.itemName(fluid)}）`, id: cell.buildingId, x: cell.x + 0.5, z: cell.z + 0.5 });
    }
  }

  /* ---------------- 一覧 ---------------- */
  /** 同じ種類をまとめた一覧。行は使い回す（作り直すとコントローラーの選択や押している指が外れるため） */
  renderList() {
    if (!this.list) return;
    const groups = new Map();
    for (const stop of this.stops) {
      if (!groups.has(stop.key)) groups.set(stop.key, []);
      groups.get(stop.key).push(stop);
    }
    this.groups = groups;
    for (const [key, row] of this.rows) {
      if (groups.has(key)) continue;
      row.node.remove();
      this.rows.delete(key);
    }
    for (const [key, stops] of groups) {
      let row = this.rows.get(key);
      if (!row) {
        const name = el('span', { class: 'map-view__name' });
        const node = el('div', { class: 'map-view__item' }, [
          el('i', { class: `overview__mark overview__mark--${stops[0].state}` }),
          name,
          el('span', { class: 'overview__state', text: STATE_NAMES[stops[0].state] }),
          el('button', { class: 'btn btn--small', type: 'button', 'aria-label': `${stops[0].name}の場所を見る`, onclick: () => this.showNext(key) }, '場所を見る'),
        ]);
        row = { node, name };
        this.rows.set(key, row);
        // 止まっている物を先、待ちを後に並べる
        const firstWait = stops[0].state === 'stop' ? this.list.querySelector('[data-state="wait"]') : null;
        node.dataset.state = stops[0].state;
        this.list.insertBefore(node, firstWait);
      }
      setText(row.name, stops.length > 1 ? `${stops[0].name} ×${stops.length}` : stops[0].name);
    }
    if (!this.emptyNote) this.emptyNote = el('p', { class: 'panel__empty', text: '止まっている場所はありません。' });
    if (groups.size) this.emptyNote.remove();
    else if (this.emptyNote.parentNode !== this.list) this.list.append(this.emptyNote);
  }

  /** 一覧の行の場所へ地図を動かす。同じ種類が複数あれば、押すたびに次の場所 */
  showNext(key) {
    const stops = this.groups.get(key);
    if (!stops) return;
    const index = (this.cycle.get(key) ?? 0) % stops.length;
    this.cycle.set(key, index + 1);
    const stop = stops[index];
    this.center = { x: stop.x, z: stop.z };
    this.spanCells = Math.min(this.spanCells, 48);
    this.select(stop);
    this.canvas.scrollIntoView({ block: 'nearest' });
  }

  /* ---------------- 1つを調べる ---------------- */
  /** 地図の1か所を押した（MapView のタップ・コントローラーの X）: そこにある物を選ぶ */
  tapAt(world) {
    const slop = Math.max(0.3, (this.span / this.canvas.getBoundingClientRect().width) * 14); // 指で押せる大きさまで広げる
    let best = null;
    const consider = (id, x, z, width, depth) => {
      const dx = Math.max(0, Math.abs(world.x - x) - width / 2);
      const dz = Math.max(0, Math.abs(world.z - z) - depth / 2);
      const distance = Math.hypot(dx, dz);
      if (distance <= slop && (!best || distance < best.distance)) best = { id, x, z, distance };
    };
    for (const { building, center, size } of this.machines) consider(building.id, center.x, center.z, size.width, size.depth);
    for (const { building } of this.belts) consider(building.id, building.x + 0.5, building.z + 0.5, 1, 1);
    for (const { cell } of this.pipes) consider(cell.buildingId, cell.x + 0.5, cell.z + 0.5, 1, 1);
    this.game.audio?.play('click');
    this.select(best);
  }

  select(target) {
    this.selected = target ? { id: target.id, x: target.x, z: target.z } : null;
    this.renderPick();
    this.draw();
  }

  stillThere({ id }) {
    return this.game.factory.buildings.has(id);
  }

  /** 選んでいる物の { 名前, 運んでいる・作っている物, 状態 } */
  describe(id) {
    const { data } = this.game;
    const machine = this.machines.find((entry) => entry.building.id === id);
    if (machine) {
      const recipe = data.recipes.get(machine.building.recipeId);
      return { name: machine.def.name, content: recipe?.name ?? null, state: machine.state };
    }
    const belt = this.belts.find((entry) => entry.building.id === id);
    if (belt) {
      const item = belt.building.items?.[0]?.item ?? belt.building.buffer;
      return { name: data.buildings.get(belt.building.typeId).name, content: item ? data.itemName(item) : null, state: belt.state };
    }
    const pipe = this.pipes.find((entry) => entry.cell.buildingId === id);
    if (!pipe) return null;
    const fluid = pipe.cell.network.fluid;
    return { name: data.buildings.get(this.game.factory.buildings.get(id).typeId).name, content: fluid ? data.itemName(fluid) : null, state: pipe.state };
  }

  renderPick() {
    if (!this.pickBox) return;
    const info = this.selected && this.describe(this.selected.id);
    this.pickBox.hidden = !info;
    if (!info) {
      this.pickedId = null;
      return;
    }
    if (this.pickedId !== this.selected.id) {
      // 選び直したときだけ作り直す（状態が変わったときは文字だけ）
      this.pickedId = this.selected.id;
      this.pickText = el('span', { class: 'map-view__pending-text' });
      const { x, z } = this.selected;
      this.pickBox.replaceChildren(
        this.pickText,
        el('button', { class: 'btn btn--primary', type: 'button', onclick: (event) => this.addPoint(event.currentTarget, x, z) }, [icon('compass', { size: 16 }), 'コンパスに出す']),
        el('button', { class: 'btn', type: 'button', onclick: () => this.select(null) }, '選ぶのをやめる'),
      );
    }
    setText(this.pickText, [info.content ? `${info.name}（${info.content}）` : info.name, info.state && STATE_NAMES[info.state]].filter(Boolean).join('　'));
  }

  addPoint(button, x, z) {
    const point = this.game.mapPoints.add(Math.floor(x), Math.floor(z), 'compass');
    button.disabled = true;
    button.textContent = point ? 'コンパスに出しました' : '目印がいっぱいです（マップで消せます）';
    this.game.audio?.play('click');
    this.draw();
  }

  /* ---------------- 描く ---------------- */
  draw() {
    if (!this.canvas) return;
    this.drawnAt = performance.now();
    const view = this.beginDraw();
    view.cell = view.W / view.span; // 1マスのpx
    const half = view.span / 2 + 4;
    view.visible = (x, z) => Math.abs(x - view.c.x) <= half && Math.abs(z - view.c.z) <= half;
    this.drawTerrain(view);
    // 地形は場所が分かる程度に暗くして、流れを目立たせる
    view.ctx.fillStyle = 'rgba(17, 22, 26, 0.68)';
    view.ctx.fillRect(0, 0, view.W, view.W);
    this.drawTracks(view);
    this.drawPipes(view);
    this.drawBelts(view);
    this.drawMachines(view);
    this.drawHub(view);
    this.drawVehicles(view);
    this.drawPoints(view);
    this.drawStops(view);
    this.drawSelected(view);
    this.drawPlayer(view);
    this.updateScaleLabel();
  }

  /** 画面の px と同じ単位で描く（印と文字がスマホの小さい地図でもつぶれない） */
  prepareCanvas(ctx) {
    const size = Math.max(1, Math.round(this.canvas.clientWidth));
    const ratio = Math.min(MAX_PIXEL_RATIO, window.devicePixelRatio || 1);
    const pixels = Math.round(size * ratio);
    if (this.canvas.width !== pixels) {
      this.canvas.width = pixels;
      this.canvas.height = pixels;
    }
    ctx.setTransform(pixels / size, 0, 0, pixels / size, 0, 0);
    return size;
  }

  drawTracks({ ctx, cell, toPx, visible }) {
    ctx.fillStyle = COLORS.track;
    const size = Math.max(1.5, cell);
    for (const building of this.tracks) {
      if (!visible(building.x, building.z)) continue;
      const [px, py] = toPx(building.x, building.z + 1);
      ctx.fillRect(px, py, size, size);
    }
  }

  /** パイプ: 口の向きに中心から線を出す */
  drawPipes({ ctx, cell, toPx, visible }) {
    const paths = { run: new Path2D(), stop: new Path2D(), empty: new Path2D() };
    for (const { cell: pipe, state } of this.pipes) {
      if (!visible(pipe.x, pipe.z)) continue;
      const x = pipe.x + 0.5;
      const z = pipe.z + 0.5;
      for (const link of pipe.links) {
        const dir = DIRS[link];
        if (!dir) continue; // 上下の口は地図では同じマス
        paths[state].moveTo(...toPx(x, z));
        paths[state].lineTo(...toPx(x + dir.x / 2, z + dir.z / 2));
      }
    }
    ctx.lineCap = 'square';
    ctx.lineWidth = Math.max(1.5, cell * 0.3);
    strokeStates(ctx, paths, COLORS.fluid);
  }

  /** ベルト: 状態の色の線。近くでは流れている品物そのもの、遠くでは進む向きに動く明るい目盛り */
  drawBelts(view) {
    const { ctx, cell, toPx, visible } = view;
    const paths = { run: new Path2D(), stop: new Path2D(), empty: new Path2D() };
    const pulse = new Path2D();
    const showItems = cell >= 7;
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const shift = reduced ? 0 : Math.floor(performance.now() / 160);
    const shown = [];
    for (const belt of this.belts) {
      const { building, state, path } = belt;
      if (!visible(building.x, building.z)) continue;
      if (!path) {
        // 分岐機・合流機: 1マスの四角
        const [px, py] = toPx(building.x + 0.15, building.z + 0.85);
        paths[state].rect(px, py, cell * 0.7, cell * 0.7);
        continue;
      }
      const lines = [paths[state]];
      const dir = DIRS[building.rotation];
      if (!showItems && state === 'run' && mod(building.x * dir.x + building.z * dir.z - shift, 5) === 0) lines.push(pulse);
      for (const line of lines) path.forEach((point, index) => line[index ? 'lineTo' : 'moveTo'](...toPx(point.x, point.z)));
      if (showItems && building.items.length) shown.push(building);
    }
    ctx.lineCap = 'butt';
    ctx.lineWidth = Math.max(2, cell * 0.5);
    strokeStates(ctx, paths, showItems ? '#3f6b7f' : COLORS.flow);
    if (!showItems) {
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = Math.max(3, cell * 0.7);
      ctx.stroke(pulse);
      return;
    }
    const { conveyor } = this.game.factory;
    const { items } = this.game.data;
    ctx.strokeStyle = COLORS.outline;
    ctx.lineWidth = 1;
    const size = Math.max(4, cell * 0.36);
    for (const building of shown) {
      for (const entry of building.items) {
        const point = conveyor.pointOnBelt(building, entry.pos);
        const [px, py] = toPx(point.x, point.z);
        ctx.fillStyle = items.get(entry.item)?.color ?? COLORS.building;
        ctx.fillRect(px - size / 2, py - size / 2, size, size);
        ctx.strokeRect(px - size / 2, py - size / 2, size, size);
      }
    }
  }

  drawMachines({ ctx, cell, toPx, visible }) {
    ctx.strokeStyle = COLORS.outline;
    ctx.lineWidth = 1;
    for (const { state, center, size } of this.machines) {
      if (!visible(center.x, center.z)) continue;
      const [px, py] = toPx(center.x - size.width / 2, center.z + size.depth / 2);
      const w = Math.max(3, size.width * cell);
      const d = Math.max(3, size.depth * cell);
      ctx.fillStyle = state ? LAMP_COLORS[state] : COLORS.building;
      ctx.fillRect(px, py, w, d);
      if (cell >= 3) ctx.strokeRect(px, py, w, d);
    }
  }

  /** トラック・探索車・列車（先頭の向きの三角） */
  drawVehicles({ ctx, toPx, visible }) {
    const { vehicles, rail } = this.game;
    const poses = [...vehicles.vehicles.values()];
    for (const train of rail.trains.values()) poses.push(rail.carPose(train, rail.locoSlot(train)));
    ctx.fillStyle = COLORS.vehicle;
    ctx.strokeStyle = COLORS.outline;
    ctx.lineWidth = 2;
    for (const pose of poses) {
      if (!visible(pose.x, pose.z)) continue;
      const [px, py] = toPx(pose.x, pose.z);
      ctx.save();
      ctx.translate(px, py);
      ctx.rotate(pose.heading ?? 0);
      ctx.beginPath();
      ctx.moveTo(0, -11);
      ctx.lineTo(8, 9);
      ctx.lineTo(-8, 9);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
  }

  /** 止まっている場所の印。画面上の大きさは縮尺によらず同じ。近すぎる印は1つにまとめて数を出す */
  drawStops({ ctx, W, toPx, visible }) {
    const bin = 22;
    const bins = new Map();
    for (const stop of this.stops) {
      if (!visible(stop.x, stop.z)) continue;
      const [px, py] = toPx(stop.x, stop.z);
      if (px < 0 || py < 0 || px > W || py > W) continue;
      const key = `${stop.state}:${Math.floor(px / bin)},${Math.floor(py / bin)}`;
      const entry = bins.get(key) ?? { state: stop.state, x: 0, y: 0, count: 0 };
      entry.x += px;
      entry.y += py;
      entry.count += 1;
      bins.set(key, entry);
    }
    // 待ちを先に描き、止まっている印を必ず手前にする
    const marks = [...bins.values()].sort((a, b) => (a.state === 'stop') - (b.state === 'stop'));
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 2;
    for (const { state, x, y, count } of marks) {
      const px = x / count;
      const py = y / count;
      const r = (state === 'stop' ? 8 : 6) + (count > 1 ? 3 : 0);
      ctx.beginPath();
      // 色だけに頼らない: 止まっている=ひし形、待ち=丸
      if (state === 'stop') {
        ctx.moveTo(px, py - r);
        ctx.lineTo(px + r, py);
        ctx.lineTo(px, py + r);
        ctx.lineTo(px - r, py);
        ctx.closePath();
      } else ctx.arc(px, py, r, 0, Math.PI * 2);
      ctx.fillStyle = LAMP_COLORS[state];
      ctx.strokeStyle = COLORS.outline;
      ctx.stroke();
      ctx.fill();
      if (count > 1) {
        ctx.fillStyle = COLORS.outline;
        ctx.font = `700 12px "M PLUS 1", sans-serif`;
        ctx.fillText(String(count), px, py + 1);
      }
    }
  }

  drawSelected({ ctx, toPx }) {
    if (!this.selected) return;
    const [px, py] = toPx(this.selected.x, this.selected.z);
    ctx.strokeStyle = COLORS.outline;
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.arc(px, py, 15, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = COLORS.selected;
    ctx.lineWidth = 2;
    ctx.stroke();
  }
}

/** 空 → 流れている → 止まっている の順に重ねる（止まっている線を隠さない） */
function strokeStates(ctx, paths, runColor) {
  for (const [state, color] of [['empty', COLORS.empty], ['run', runColor], ['stop', LAMP_COLORS.stop]]) {
    ctx.strokeStyle = color;
    ctx.stroke(paths[state]);
  }
}

function mod(value, n) {
  return ((value % n) + n) % n;
}

function setText(node, text) {
  if (node.textContent !== text) node.textContent = text;
}
