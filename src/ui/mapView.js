/**
 * mapView.js
 * ワールドマップ（1.0.0 仕様 6.6）。M キー／マップボタンで開く。
 * - 地形はバイオームの色と段の明るさで塗る。地形の計算（computeCell）は重いので、数行ずつ数フレームに分けて描き、
 *   同じ中心・縮尺の絵は使い回す。
 * - 設備（小さな四角）・Hub・自分の位置と向き・目印を重ねる。
 * - 「工場を見渡す」ボタンから、カメラを上へ引いて工場を眺める（systems/factoryOverview.js）。
 * - ドラッグで動かす、＋−で縮尺、タップで目印を置く（コンパスに出す／光の柱を立てる）。
 */
import { el } from './dom.js';
import { icon } from './icons.js';
import { guide } from './inputGuide.js';
import { rotatedSize } from '../world/buildGrid.js';

const SCALES = [64, 128, 256, 512, 1024]; // 画面の幅に映るマス数
const RES = 192; // 地形の絵の1辺の点の数
const WATER = [62, 118, 168];
const WATER_DEEP = [40, 86, 140];

function hexToRgb(hex) {
  const value = parseInt(hex.slice(1), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

export class MapView {
  constructor(game) {
    this.game = game;
    this.scaleIndex = 2;
    this.center = null; // null = 自分の位置
    this.terrainCanvas = document.createElement('canvas');
    this.terrainCanvas.width = RES;
    this.terrainCanvas.height = RES;
    this.terrainKey = null;
    this.pending = null; // タップした場所 { x, z }
    this.colors = new Map();
  }

  get span() {
    return SCALES[this.scaleIndex];
  }

  viewCenter() {
    if (this.center) return this.center;
    const p = this.game.player.position;
    return { x: p.x, z: p.z };
  }

  biomeRgb(index) {
    if (!this.colors.has(index)) {
      const biome = this.game.factory.terrain?.biomes?.[index];
      this.colors.set(index, hexToRgb(biome?.colors?.ground ?? '#7f9660'));
    }
    return this.colors.get(index);
  }

  /** 地形の絵を描き始める（中心は8マス単位にそろえて、少し動いただけでは描き直さない） */
  ensureTerrain() {
    const c = this.viewCenter();
    const snap = Math.max(8, this.span / 16);
    const cx = Math.round(c.x / snap) * snap;
    const cz = Math.round(c.z / snap) * snap;
    const key = `${cx},${cz},${this.span}`;
    if (key === this.terrainKey) return;
    this.terrainKey = key;
    const span = this.span * 1.25; // 中心をそろえた分のずれでも端が欠けないよう、少し広く描く
    this.terrainOrigin = { x: cx - span / 2, z: cz - span / 2, span };
    this.terrainRow = 0;
    this.imageData = this.terrainCanvas.getContext('2d').createImageData(RES, RES);
  }

  /** 1フレームに数行ずつ地形を塗る */
  stepTerrain(budgetMs = 6) {
    const terrain = this.game.factory.terrain;
    if (!this.imageData || this.terrainRow >= RES || !terrain?.computeCell) return;
    const start = performance.now();
    const { x: ox, z: oz, span } = this.terrainOrigin;
    const step = span / RES;
    const data = this.imageData.data;
    const scratch = {};
    while (this.terrainRow < RES && performance.now() - start < budgetMs) {
      const row = this.terrainRow;
      // 画面の上が北（+Z）
      const z = Math.floor(oz + span - (row + 0.5) * step);
      for (let col = 0; col < RES; col += 1) {
        const x = Math.floor(ox + (col + 0.5) * step);
        let rgb;
        let shade = 1;
        if (terrain.inside && !terrain.inside(x, z)) rgb = [24, 28, 32];
        else {
          const cell = terrain.computeCell(x, z, scratch);
          if (cell.lake) rgb = cell.height < 0.2 ? WATER_DEEP : WATER;
          else {
            rgb = this.biomeRgb(cell.biome);
            shade = 0.82 + Math.min(10, cell.level) * 0.035;
          }
        }
        const i = (row * RES + col) * 4;
        data[i] = Math.min(255, rgb[0] * shade);
        data[i + 1] = Math.min(255, rgb[1] * shade);
        data[i + 2] = Math.min(255, rgb[2] * shade);
        data[i + 3] = 255;
      }
      this.terrainRow += 1;
    }
    this.terrainCanvas.getContext('2d').putImageData(this.imageData, 0, 0);
  }

  /** パネルの中身 */
  render() {
    const game = this.game;
    this.canvas = el('canvas', { class: 'map-view__canvas', width: 640, height: 640 });
    this.bindCanvas(this.canvas);
    const zoomOut = el('button', { class: 'btn btn--icon', type: 'button', 'aria-label': '広く', onclick: () => this.zoom(1) }, [icon('minus', { size: 18 })]);
    const zoomIn = el('button', { class: 'btn btn--icon', type: 'button', 'aria-label': '狭く', onclick: () => this.zoom(-1) }, [icon('plus', { size: 18 })]);
    const recenter = el('button', { class: 'btn', type: 'button', onclick: () => { this.center = null; this.draw(); } }, [icon('locate', { size: 16 }), '自分の位置']);
    const overview = el('button', { class: 'btn btn--labeled', type: 'button', onclick: () => this.game.overview.start() }, [icon('scan-eye', { size: 16 }), el('span', { class: 'btn__label', text: '工場を見渡す' })]);
    this.scaleLabel = el('span', { class: 'map-view__scale' });
    this.pendingBox = el('div', { class: 'map-view__pending', hidden: true });
    this.list = el('div', { class: 'map-view__list' });
    this.renderList();
    this.renderPending();
    return [
      el('div', { class: 'panel__header' }, [el('h2', { class: 'panel__title', text: 'マップ' }), guide('p', 'panel__subtitle', '<kb>ドラッグで動かし、クリックした場所に目印を置けます。</kb><touch>なぞって動かし、タップした場所に目印を置けます。</touch><pad>[RS]で動かす　[LT][RT]で縮尺　[X]で真ん中に目印。</pad>目印はコンパスに出すか、フィールドに光の柱を立てるかを選べます。')]),
      el('div', { class: 'map-view' }, [
        el('div', { class: 'map-view__frame' }, [this.canvas, el('span', { class: 'map-view__north', text: '北' }), el('span', { class: 'map-view__cross pad-only', 'aria-hidden': 'true' })]),
        el('div', { class: 'map-view__tools' }, [zoomOut, this.scaleLabel, zoomIn, recenter, overview]),
        this.pendingBox,
        this.list,
      ]),
    ];
  }

  zoom(delta) {
    this.scaleIndex = Math.max(0, Math.min(SCALES.length - 1, this.scaleIndex + delta));
    this.draw();
  }

  /** コントローラーの右スティックで見る場所を動かす（1秒で画面の約0.7枚分） */
  padPan(x, y, deltaSeconds) {
    const c = this.viewCenter();
    const step = this.span * 0.7 * deltaSeconds;
    this.center = { x: c.x + x * step, z: c.z - y * step };
    this.draw();
  }

  /** コントローラー: 真ん中（十字の所）をタップしたのと同じ */
  markCenter() {
    this.tapAt(this.viewCenter());
  }

  /** 地図の1か所を押した: 目印を置く候補を出す */
  tapAt(world) {
    this.pending = { x: Math.round(world.x), z: Math.round(world.z) };
    this.game.audio?.play('click');
    this.renderPending();
    this.draw();
  }

  /** キャンバス上の点 → ワールドの座標 */
  toWorld(px, py) {
    const rect = this.canvas.getBoundingClientRect();
    const c = this.viewCenter();
    const u = (px - rect.left) / rect.width - 0.5;
    const v = (py - rect.top) / rect.height - 0.5;
    return { x: c.x + u * this.span, z: c.z - v * this.span };
  }

  bindCanvas(canvas) {
    let drag = null;
    canvas.addEventListener('pointerdown', (event) => {
      canvas.setPointerCapture?.(event.pointerId);
      drag = { x: event.clientX, y: event.clientY, start: { ...this.viewCenter() }, moved: false };
    });
    canvas.addEventListener('pointermove', (event) => {
      if (!drag) return;
      const dx = event.clientX - drag.x;
      const dy = event.clientY - drag.y;
      if (!drag.moved && Math.hypot(dx, dy) < 6) return; // 少しの指のぶれではタップのまま
      drag.moved = true;
      const rect = canvas.getBoundingClientRect();
      this.center = { x: drag.start.x - (dx / rect.width) * this.span, z: drag.start.z + (dy / rect.height) * this.span };
      this.draw();
    });
    canvas.addEventListener('pointerup', (event) => {
      if (drag && !drag.moved) this.tapAt(this.toWorld(event.clientX, event.clientY));
      drag = null;
    });
    canvas.addEventListener('pointercancel', () => { drag = null; });
    canvas.addEventListener('wheel', (event) => {
      event.preventDefault();
      this.zoom(event.deltaY > 0 ? 1 : -1);
    }, { passive: false });
  }

  renderPending() {
    if (!this.pendingBox) return;
    const pending = this.pending;
    this.pendingBox.hidden = !pending;
    if (!pending) return;
    const add = (mode) => {
      this.game.mapPoints.add(pending.x, pending.z, mode);
      this.pending = null;
      this.renderPending();
      this.renderList();
      this.draw();
    };
    this.pendingBox.replaceChildren(
      el('span', { class: 'map-view__pending-text', text: `目印を置く（${pending.x}, ${pending.z}）` }),
      el('button', { class: 'btn btn--primary', type: 'button', onclick: () => add('compass') }, [icon('compass', { size: 16 }), 'コンパスに出す']),
      el('button', { class: 'btn', type: 'button', onclick: () => add('beacon') }, [icon('flag', { size: 16 }), '光の柱を立てる']),
      el('button', { class: 'btn', type: 'button', onclick: () => { this.pending = null; this.renderPending(); this.draw(); } }, 'やめる'),
    );
  }

  renderList() {
    if (!this.list) return;
    const points = this.game.mapPoints.points;
    if (!points.length) {
      this.list.replaceChildren(el('p', { class: 'panel__empty', text: '目印はまだありません。' }));
      return;
    }
    this.list.replaceChildren(...points.map((point) => el('div', { class: 'map-view__item' }, [
      el('span', { class: 'map-view__swatch', style: `background:${point.color}` }),
      el('span', { class: 'map-view__name', text: `${point.name}（${point.x}, ${point.z}）` }),
      el('button', {
        class: 'btn btn--small',
        type: 'button',
        title: '出し方を切り替える',
        onclick: () => { this.game.mapPoints.setMode(point.id, point.mode === 'compass' ? 'beacon' : 'compass'); this.renderList(); },
      }, [icon(point.mode === 'compass' ? 'compass' : 'flag', { size: 14 }), point.mode === 'compass' ? 'コンパス' : '光の柱']),
      el('button', { class: 'btn btn--small', type: 'button', onclick: () => { this.center = { x: point.x, z: point.z }; this.draw(); } }, '見る'),
      el('button', { class: 'btn btn--small btn--danger', type: 'button', 'aria-label': '消す', onclick: () => { this.game.mapPoints.remove(point.id); this.renderList(); this.draw(); } }, [icon('trash', { size: 14 })]),
    ])));
  }

  /** 毎フレーム（パネルを開いている間）: 地形を少し塗って、全体を描き直す */
  update() {
    if (!this.canvas?.isConnected) return;
    this.ensureTerrain();
    this.stepTerrain();
    this.draw();
  }

  draw() {
    const canvas = this.canvas;
    if (!canvas) return;
    const view = this.beginDraw();
    this.drawTerrain(view);
    this.drawBuildings(view);
    this.drawHub(view);
    this.drawCaves(view);
    this.drawPoints(view);
    this.drawPending(view);
    this.drawPlayer(view);
    this.updateScaleLabel();
  }

  /** 描く準備。view = { ctx, W（絵の1辺の長さ）, span（映るマス数）, c（中心）, toPx（ワールド → 絵の上の点） } */
  beginDraw() {
    this.ensureTerrain();
    const ctx = this.canvas.getContext('2d');
    const W = this.prepareCanvas(ctx);
    const span = this.span;
    const c = this.viewCenter();
    const toPx = (x, z) => [((x - c.x) / span + 0.5) * W, (0.5 - (z - c.z) / span) * W];
    ctx.fillStyle = '#14181c';
    ctx.fillRect(0, 0, W, W);
    return { ctx, W, span, c, toPx };
  }

  /** 絵の1辺の長さ（描くときの単位）を返す */
  prepareCanvas() {
    return this.canvas.width;
  }

  drawTerrain({ ctx, W, span, toPx }) {
    // 地形の絵（描いた時の中心からのずれを合わせて置く）
    const o = this.terrainOrigin;
    if (o) {
      const [x0, y0] = toPx(o.x, o.z + o.span);
      const size = (o.span / span) * W;
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(this.terrainCanvas, x0, y0, size, size);
    }
  }

  /** 設備（小さな四角） */
  drawBuildings({ ctx, W, span, c, toPx }) {
    const game = this.game;
    const cell = W / span;
    const half = span / 2 + 8;
    for (const building of game.factory.buildings.values()) {
      if (Math.abs(building.x - c.x) > half || Math.abs(building.z - c.z) > half) continue;
      const def = game.data.buildings.get(building.typeId);
      if (!def || def.kind === 'wire' || def.kind === 'foundation' || def.kind === 'wall' || def.kind === 'roof') continue;
      const transport = def.kind === 'belt' || def.kind === 'pipe' || def.kind === 'rail' || def.kind === 'truck_route';
      const { width: w, depth: d } = transport ? { width: 1, depth: 1 } : rotatedSize(def.size, building.rotation);
      const [px, py] = toPx(building.x, building.z + d); // 左上の角（画面の上が +Z）
      ctx.fillStyle = def.core ? 'rgba(242, 178, 51, 0.3)' : def.kind === 'hub' ? '#f2b233' : transport ? 'rgba(40, 44, 50, 0.85)' : '#ddd7c9';
      ctx.fillRect(px, py, Math.max(1.5, w * cell), Math.max(1.5, d * cell));
    }
  }

  drawHub({ ctx, toPx }) {
    const center = this.game.hubCenter;
    if (center) {
      const [hx, hy] = toPx(center.x, center.z);
      ctx.fillStyle = '#f2b233';
      ctx.strokeStyle = '#1b1405';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(hx, hy - 11);
      ctx.lineTo(hx + 10, hy - 2);
      ctx.lineTo(hx + 7, hy - 2);
      ctx.lineTo(hx + 7, hy + 8);
      ctx.lineTo(hx - 7, hy + 8);
      ctx.lineTo(hx - 7, hy - 2);
      ctx.lineTo(hx - 10, hy - 2);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
  }

  /** 見つけた洞窟の入口（中の道は載せない） */
  drawCaves({ ctx, toPx }) {
    for (const { x, z } of this.game.caveExplorer.foundEntrances()) {
      const [px, py] = toPx(x + 0.5, z + 0.5);
      ctx.fillStyle = '#17120f';
      ctx.strokeStyle = '#e9dcc4';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(px - 9, py + 7);
      ctx.lineTo(px - 9, py - 1);
      ctx.arc(px, py - 1, 9, Math.PI, 0);
      ctx.lineTo(px + 9, py + 7);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
  }

  /** 目印 */
  drawPoints({ ctx, toPx }) {
    for (const point of this.game.mapPoints.points) {
      const [px, py] = toPx(point.x + 0.5, point.z + 0.5);
      ctx.fillStyle = point.color;
      ctx.strokeStyle = '#0c1014';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(px, py - 12, 8, Math.PI * 0.8, Math.PI * 2.2);
      ctx.lineTo(px, py);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
  }

  /** 目印を置く候補の十字 */
  drawPending({ ctx, toPx }) {
    if (this.pending) {
      const [px, py] = toPx(this.pending.x + 0.5, this.pending.z + 0.5);
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(px, py, 9, 0, Math.PI * 2);
      ctx.moveTo(px - 14, py);
      ctx.lineTo(px + 14, py);
      ctx.moveTo(px, py - 14);
      ctx.lineTo(px, py + 14);
      ctx.stroke();
    }
  }

  /** 自分（向きの三角） */
  drawPlayer({ ctx, toPx }) {
    const game = this.game;
    const p = game.player.position;
    const [mx, my] = toPx(p.x, p.z);
    const heading = game.cameraRig.yaw;
    ctx.save();
    ctx.translate(mx, my);
    ctx.rotate(heading);
    ctx.fillStyle = '#63e3d1';
    ctx.strokeStyle = '#0c1014';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, -11);
    ctx.lineTo(8, 8);
    ctx.lineTo(0, 4);
    ctx.lineTo(-8, 8);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  updateScaleLabel() {
    if (this.scaleLabel) {
      const text = `${Math.round(this.span)}マス`;
      if (this.scaleLabel.textContent !== text) this.scaleLabel.textContent = text;
    }
  }
}
