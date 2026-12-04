/**
 * heroPreview.js — 持ち物画面の装備ウィンドウに出す主人公の3D表示（2026-11-28）。
 *
 * 操作キャラと同じ GLB・同じ塗り・同じ動き（buildHeroModel）を、専用の小さなキャンバスに描く。
 * - 手に持つ道具は操作キャラと同じものを毎フレーム写す（getTool）。
 * - 顔はマウス（タッチ）の位置を目で追う。キャンバスを横にドラッグすると体の向きを回せる。
 * - 画面を閉じてキャンバスが外れている間は描かない。作るのは最初に開いたときの1回だけ。
 */
import { buildHeroModel } from './heroGlb.js';

export class HeroPreview {
  constructor({ getTool } = {}) {
    this.getTool = getTool ?? (() => null);
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'gear-window__figure gear-window__figure--3d';
    this.canvas.setAttribute('aria-label', 'キャラクターの全身（3D）');
    this.canvas.setAttribute('role', 'img');
    this.engine = null;
    this.turn = 0;
    this.pointer = null;
  }

  /** 装備ウィンドウにキャンバスを差し込む（作り直しのたびに同じキャンバスを付け替える） */
  mount(parent) {
    parent.append(this.canvas);
    if (!this.engine) this.start();
    requestAnimationFrame(() => this.engine?.resize());
    return this.canvas;
  }

  start() {
    const engine = new BABYLON.Engine(this.canvas, true, { alpha: true, premultipliedAlpha: false, preserveDrawingBuffer: false, stencil: false }, true);
    engine.setHardwareScalingLevel(1 / Math.min(2, window.devicePixelRatio || 1));
    // 枠の大きさが変わったら（画面回転など）描画サイズを合わせる。合わせないと絵が縦横に伸びる
    if (window.ResizeObserver) new ResizeObserver(() => {
      if (this.canvas.clientWidth === 0) return;
      engine.setHardwareScalingLevel(1 / Math.min(2, window.devicePixelRatio || 1));
      engine.resize();
    }).observe(this.canvas);
    const scene = new BABYLON.Scene(engine);
    scene.clearColor = new BABYLON.Color4(0, 0, 0, 0);
    scene.skipPointerMovePicking = true;
    // 正面やや右上から、全身が入る正射影に近い望遠
    const cam = new BABYLON.ArcRotateCamera('preview_cam', -Math.PI / 2 - 0.35, 1.42, 4.7, new BABYLON.Vector3(0, 0.88, 0), scene);
    cam.fov = 0.38;
    cam.minZ = 0.1;
    new BABYLON.HemisphericLight('preview_h', new BABYLON.Vector3(0, 1, 0), scene).intensity = 0.9;
    const hero = buildHeroModel(scene, {});
    this.hero = hero;
    this.engine = engine;
    this.scene = scene;
    this.cam = cam;
    // 顔の向き: ページ上のカーソル位置をキャンバスの中心（顔の高さ）から見た角度に
    this.onMove = (event) => {
      const p = event.touches?.[0] ?? event;
      this.pointer = { x: p.clientX, y: p.clientY };
    };
    window.addEventListener('pointermove', this.onMove, { passive: true });
    // ドラッグで体を回す
    let drag = null;
    this.canvas.addEventListener('pointerdown', (event) => { drag = { x: event.clientX, turn: this.turn }; this.canvas.setPointerCapture?.(event.pointerId); });
    this.canvas.addEventListener('pointermove', (event) => { if (drag) this.turn = drag.turn + (event.clientX - drag.x) * 0.012; });
    const end = () => { drag = null; };
    this.canvas.addEventListener('pointerup', end);
    this.canvas.addEventListener('pointercancel', end);
    const state = { horizontalSpeed: 0, onGround: true, verticalSpeed: 0, isSliding: false, facing: 0 };
    engine.runRenderLoop(() => {
      if (!this.canvas.isConnected || this.canvas.clientWidth === 0) return; // 画面を閉じている間は描かない
      const dt = Math.min(0.1, engine.getDeltaTime() / 1000);
      const tool = this.getTool();
      if (hero.toolName !== tool) hero.setTool(tool);
      state.facing = this.turn;
      hero.setLook(...this.lookAngles());
      hero.animate(dt, state);
      scene.render();
    });
  }

  lookAngles() {
    if (!this.pointer) return [0, 0];
    const r = this.canvas.getBoundingClientRect();
    if (r.width === 0) return [0, 0];
    const fx = r.left + r.width / 2;
    const fy = r.top + r.height * 0.16; // 顔のあたり
    // 画面上の距離を角度へ（キャンバスの高さを 1m 程度とみなす）。体を回していれば、その分を引く
    const yaw = Math.atan2((this.pointer.x - fx) / r.height, 0.9) - this.turn * 0.0;
    const pitch = Math.atan2(-(this.pointer.y - fy) / r.height, 0.9);
    return [yaw, pitch];
  }

  dispose() {
    window.removeEventListener('pointermove', this.onMove);
    this.engine?.dispose();
    this.engine = null;
  }
}
