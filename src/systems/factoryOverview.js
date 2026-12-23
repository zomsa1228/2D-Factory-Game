/**
 * factoryOverview.js
 * 工場を見渡す（仕様 #727、2.51.0）。マップの「工場を見渡す」から始める。
 * 2026-12-24 ユーザー「単に画面を引いて上から工場を見渡すだけの要素にして」「モードを終了するボタンだけ表示し見渡せる形に」:
 * - カメラを上へ引いて、いつもの3Dの景色のまま工場全体を画面に入れるだけ。流れ・状態の印・一覧は出さない。
 * - 画面に出すのは終了ボタンだけ。ほかのUIは CSS（body.is-overview）で隠す。
 * - なぞる・ドラッグ・移動の操作で横へ動かし、ピンチ・ホイールで距離を変える。
 * - 見ている間もゲームは進む（パネルを開いているときと同じ）。
 */
import { el } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { padHint } from '../ui/padGlyphs.js';
import { rotatedSize } from '../world/buildGrid.js';

// 遠くまで延びる物は「工場の広さ」に数えない（線路の先まで入れると、工場が小さくなりすぎる）
const IGNORED_KINDS = new Set(['wire', 'signal_wire', 'pole', 'repeater', 'rail', 'rail_signal', 'truck_route', 'escape_pod']);
const EMPTY_HALF = 16; // 何も建てていないときに映す広さの半分（ブロック）
const CLUSTER_RANGE = 110; // 全体が入りきらないとき、いちばん近い設備からこの範囲だけを最初に映す
const BUILDING_HEIGHT = 4; // 画面の端で設備の上側が切れないように見込む高さ
const FIT_MARGIN = 1.08;
const PAN_SPEED = 0.7; // キー・スティックで1秒に動く量（カメラの距離に対する割合）
const STREAM_BUDGET_MS = 10; // 離れた工場へ動いたとき、地形を早く出す（1フレームに使う時間）

export class FactoryOverview {
  constructor(game) {
    this.game = game;
    this.active = false;
    this.target = new BABYLON.Vector3();
    this.pointers = new Map(); // 触れている指・マウス → { x, y }
  }

  start() {
    const { game } = this;
    if (this.active) return;
    game.panels.close();
    if (game.buildMode.active) game.buildMode.exit(); // 置く前の形やグリッドを景色に残さない
    this.active = true;
    this.moved = false;
    this.pointers.clear();
    game.cameraRig.startOverview();
    game.renderer.streamBudgetMs = STREAM_BUDGET_MS;
    this.box = this.factoryBox();
    this.fit();
    document.body.classList.add('is-overview');
    this.root = this.buildView();
    document.getElementById('ui-root').append(this.root);
  }

  stop() {
    if (!this.active) return;
    this.active = false;
    this.game.cameraRig.setMode('play');
    this.game.renderer.streamBudgetMs = undefined;
    document.body.classList.remove('is-overview');
    this.root.remove();
    this.root = null;
    this.game.audio?.play('close');
  }

  /** 画面全体で操作を受ける板と、終了ボタン。板があるので、下の3D画面の操作（調べる・攻撃など）には届かない */
  buildView() {
    const exit = el('button', { class: 'btn btn--labeled overview-exit', type: 'button', onclick: () => this.stop() }, [
      icon('x', { size: 18 }),
      el('span', { class: 'btn__label', text: '見渡しを終える' }),
      padHint('B', null, 'btn__pad'),
    ]);
    const surface = el('div', { class: 'overview-view__surface' });
    surface.addEventListener('pointerdown', (event) => {
      surface.setPointerCapture(event.pointerId);
      this.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    });
    surface.addEventListener('pointermove', (event) => this.onPointerMove(event));
    const release = (event) => this.pointers.delete(event.pointerId);
    surface.addEventListener('pointerup', release);
    surface.addEventListener('pointercancel', release);
    surface.addEventListener('contextmenu', (event) => event.preventDefault());
    surface.addEventListener('wheel', (event) => {
      event.preventDefault();
      this.zoom(Math.exp(Math.sign(event.deltaY) * 0.12));
    }, { passive: false });
    return el('div', { class: 'overview-view' }, [surface, exit]);
  }

  /** 1本指・ドラッグで動かす。2本指は間隔で距離、真ん中の動きで移動 */
  onPointerMove(event) {
    const last = this.pointers.get(event.pointerId);
    if (!last) return;
    const before = this.gesture();
    last.x = event.clientX;
    last.y = event.clientY;
    const after = this.gesture();
    const perPixel = this.game.cameraRig.viewHeight() / Math.max(1, this.game.canvas.getBoundingClientRect().height);
    this.pan((before.x - after.x) * perPixel, (after.y - before.y) * perPixel);
    if (before.spread && after.spread) this.zoom(before.spread / after.spread);
  }

  /** 触れている点の真ん中と、2本指の間隔 */
  gesture() {
    const [a, b] = [...this.pointers.values()];
    if (!b) return { x: a.x, y: a.y, spread: 0 };
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, spread: Math.hypot(a.x - b.x, a.y - b.y) };
  }

  /** 画面の右へ right、上へ up（ブロック）だけ動かす。工場の外までは行かない */
  pan(right, up) {
    if (!right && !up) return;
    const rig = this.game.cameraRig;
    const forward = rig.groundForward();
    const side = rig.groundRight();
    const depth = up / Math.sin(rig.overviewPitch()); // 斜めに見ているぶん、画面の上下は地面では長くなる
    const { minX, maxX, minZ, maxZ } = this.box;
    this.target.x = Math.min(maxX, Math.max(minX, this.target.x + side.x * right + forward.x * depth));
    this.target.z = Math.min(maxZ, Math.max(minZ, this.target.z + side.z * right + forward.z * depth));
    this.moved = true;
  }

  zoom(scale) {
    this.game.cameraRig.scaleOverview(scale);
    this.moved = true;
  }

  /** 毎フレーム（main.js の入力処理から）。閉じるキーと、キー・スティックでの移動 */
  update(deltaSeconds) {
    const { input, panels, cameraRig: rig } = this.game;
    // 打ち上げ後の画面など、見ている間にパネルが開いたら、そちらを見せる
    if (panels.isOpen || input.wasPressed('cancel') || input.wasPressed('map')) {
      this.stop();
      return;
    }
    const move = input.moveVector();
    const step = rig.overviewRadius * PAN_SPEED * deltaSeconds;
    this.pan(move.x * step, move.y * step);
    if (input.wasPressed('zoomIn')) this.zoom(1 / 1.15);
    if (input.wasPressed('zoomOut')) this.zoom(1.15);
    // 端末の向きを変えたら入れ直す（自分で動かした後は、そのまま）
    if (!this.moved && this.fittedAspect !== rig.aspect()) this.fit();
    this.target.y = this.game.factory.groundLevel(Math.floor(this.target.x), Math.floor(this.target.z));
  }

  /** 工場全体が画面に入る位置と距離にする。遠く離れた拠点があって入りきらなければ、近くの工場だけを入れる */
  fit() {
    const { game } = this;
    const rig = game.cameraRig;
    this.fittedAspect = rig.aspect();
    let view = this.box;
    if (this.radiusFor(view) > rig.config.overviewRadiusMax) view = this.factoryBox(CLUSTER_RANGE);
    this.target.copyFrom(this.centerOf(view));
    rig.setOverviewRadius(this.radiusFor(view));
  }

  centerOf({ minX, maxX, minZ, maxZ }) {
    const x = (minX + maxX) / 2;
    const z = (minZ + maxZ) / 2;
    return new BABYLON.Vector3(x, this.game.factory.groundLevel(Math.floor(x), Math.floor(z)), z);
  }

  /** 範囲の角が全部画面に入る、いちばん近いカメラの距離 */
  radiusFor(box) {
    const rig = this.game.cameraRig;
    const center = this.centerOf(box);
    const forward = rig.groundForward();
    const right = rig.groundRight();
    const sin = Math.sin(rig.overviewPitch());
    const cos = Math.cos(rig.overviewPitch());
    const tanY = Math.tan(rig.baseFov / 2);
    const tanX = tanY * rig.aspect();
    let radius = 0;
    for (const x of [box.minX, box.maxX]) {
      for (const z of [box.minZ, box.maxZ]) {
        for (const y of [0, BUILDING_HEIGHT]) {
          const dx = x - center.x;
          const dz = z - center.z;
          const ahead = dx * forward.x + dz * forward.z;
          const across = Math.abs(dx * right.x + dz * right.z);
          const up = Math.abs(ahead * sin + y * cos);
          const towards = y * sin - ahead * cos; // カメラに近い角ほど、余分に離れる必要がある
          radius = Math.max(radius, towards + across / tanX, towards + up / tanY);
        }
      }
    }
    return radius * FIT_MARGIN;
  }

  /** 設備のある範囲。range を渡すと、主人公にいちばん近い設備から range 以内の設備だけ */
  factoryBox(range = Infinity) {
    const { game } = this;
    const player = game.player.position;
    const rects = [];
    for (const building of game.factory.buildings.values()) {
      const def = game.data.buildings.get(building.typeId);
      if (!def || IGNORED_KINDS.has(def.kind)) continue;
      const { width, depth } = rotatedSize(def.size, building.rotation ?? 0);
      rects.push({ minX: building.x, minZ: building.z, maxX: building.x + width, maxZ: building.z + depth });
    }
    if (!rects.length) {
      return { minX: player.x - EMPTY_HALF, maxX: player.x + EMPTY_HALF, minZ: player.z - EMPTY_HALF, maxZ: player.z + EMPTY_HALF };
    }
    const distance = (rect, point) => Math.hypot(rect.minX - point.x, rect.minZ - point.z);
    let nearest = rects[0];
    for (const rect of rects) if (distance(rect, player) < distance(nearest, player)) nearest = rect;
    const origin = { x: nearest.minX, z: nearest.minZ };
    const box = { ...nearest };
    for (const rect of rects) {
      if (distance(rect, origin) > range) continue;
      box.minX = Math.min(box.minX, rect.minX);
      box.minZ = Math.min(box.minZ, rect.minZ);
      box.maxX = Math.max(box.maxX, rect.maxX);
      box.maxZ = Math.max(box.maxZ, rect.maxZ);
    }
    return box;
  }
}
