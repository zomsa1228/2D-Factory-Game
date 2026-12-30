/**
 * heroPreview.js — 持ち物画面の装備ウィンドウに出す主人公の3D表示（2026-12-30 ユーザー決定で、全身の絵から戻した）。
 *
 * 操作キャラと同じ GLB・同じ塗り・同じ動き（buildHeroModel）を、専用の小さなキャンバスに描く。
 * - ホットバーで選んでいる道具・武器を手に持つ。
 * - 顔はカーソル（指）の位置を目で追う。横になぞると体が回る。
 * - 画面を閉じてキャンバスが外れている間は描かない。作るのは最初に開いたときの1回だけ。
 * - 3D を用意できない端末では何も描かない（装備の枠はそのまま使える）。
 */
import { buildHeroModel } from './heroGlb.js';
import { buildWeaponModel, isHeldWeapon, weaponModelKey } from '../weaponModels.js';

const { Vector3 } = BABYLON;
const TURN_PER_PIXEL = 0.012;
/** 暗い画面でも見やすいよう、影を減らして明るくした塗り（2026-12-30 ユーザー決定。ゲーム中の塗りは変えない） */
const LOOK = { uExposure: 1.12, uThreshold: -0.35, uSoftness: 0.12 };
/**
 * 立ち方（2026-12-30 ユーザー「立ち方は元の画像に合わせよう」）。前に使っていた全身の絵で測った、骨の向き。
 * 絵の右・上・手前を +X・+Y・+Z とする。絵の主人公は、体を TURN だけ絵の左へ向けている
 */
const TURN = 0.38;
const STANCE = [
  ['thigh.R', 'shin.R', [0.045, -1, 0.05]], ['shin.R', 'foot.R', [0.04, -1, -0.06]],
  ['thigh.L', 'shin.L', [0.3, -1, 0.08]], ['shin.L', 'foot.L', [0.36, -1, -0.02]],
  ['upper_arm.R', 'forearm.R', [-0.23, -1, -0.05]], ['forearm.R', 'hand.R', [-0.38, -1, 0.3]],
];
const HEAD_TILT = 0.12; // 首をかしげる角度（ラジアン）
const WRENCH_OUT = 1.2; // スパナの先が体の外を向くまで、手首をひねる角度
const WRENCH_DOWN = 0.5; // 先を下げる角度
const HAND_ON_HIP = [['upper_arm.L', 'forearm.L', [0.62, -1, -0.2]], ['forearm.L', 'hand.L', [-1, -0.6, 0.75]]];
const clamp = (value, limit) => Math.max(-limit, Math.min(limit, value));
const FACE_AT = 0.14; // 顔の高さ（キャンバスの上から）

export class HeroPreview {
  constructor(game) {
    this.game = game;
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'gear-window__figure';
    this.canvas.setAttribute('aria-label', 'キャラクターの全身。横になぞると回ります');
    this.canvas.setAttribute('role', 'img');
    this.turn = TURN;
    this.look = { yaw: 0, pitch: 0 };
    this.pointer = null;
    this.started = false;
  }

  /** 装備ウィンドウに入れるキャンバス（画面を作り直すたびに同じ物を付け替える） */
  show() {
    if (!this.started) {
      this.started = true;
      requestAnimationFrame(() => {
        try { this.start(); } catch (error) { console.warn('持ち物画面の3D表示を用意できませんでした', error); }
      });
    }
    return this.canvas;
  }

  start() {
    const { canvas } = this;
    const mainScene = this.game.scene;
    const engine = new BABYLON.Engine(canvas, true, { alpha: true, premultipliedAlpha: false, stencil: false });
    const scene = new BABYLON.Scene(engine);
    BABYLON.EngineStore._LastCreatedScene = mainScene; // シーンを省いた呼び出しが、こちらに作られないように
    const fit = () => {
      if (!canvas.clientWidth) return;
      engine.setHardwareScalingLevel(1 / Math.min(2, window.devicePixelRatio || 1));
      engine.resize();
    };
    new ResizeObserver(fit).observe(canvas);
    fit();
    scene.clearColor = new BABYLON.Color4(0, 0, 0, 0);
    scene.skipPointerMovePicking = true;
    const camera = new BABYLON.ArcRotateCamera('preview_cam', -Math.PI / 2, 1.45, 5.05, new Vector3(0.03, 0.89, 0), scene);
    camera.fov = 0.38;
    camera.minZ = 0.1;
    new BABYLON.HemisphericLight('preview_light', new Vector3(0.2, 1, -0.6), scene).intensity = 1.1;
    this.hero = buildHeroModel(scene);
    this.hero.setAlwaysHeld(true);
    this.hero.setPose((rig) => this.stand(rig, Math.min(0.1, engine.getDeltaTime() / 1000)));
    scene.onNewMaterialAddedObservable.add((material) => this.brighten(material));
    this.scene = scene;
    // 武器のモデルは、このシーン用に別に作る（銃の読み込みの控えもこちらで持つ）
    const { data, gunsmith } = this.game;
    this.weaponGame = { scene, data, gunsmith };
    this.bindPointer();
    const state = { horizontalSpeed: 0, onGround: true, verticalSpeed: 0, isSliding: false, facing: 0 };
    engine.runRenderLoop(() => {
      if (!canvas.isConnected || !canvas.clientWidth) return; // 画面を閉じている間は描かない
      this.updateHeld();
      state.facing = this.turn;
      this.hero.animate(Math.min(0.1, engine.getDeltaTime() / 1000), state);
      scene.render();
    });
  }

  /** 主人公の塗りを LOOK に替える（モデルの読み込みが済むと材質が足される） */
  brighten(material) {
    // 材質の初期値が入ったあとに上書きする
    queueMicrotask(() => {
      if (material.shaderPath?.fragment !== 'heroSkinToon') return;
      for (const [name, value] of Object.entries(LOOK)) material.setFloat(name, value);
    });
  }

  /** 骨を1本ずつ STANCE の向きへ回し、低い方の足を床に着ける */
  stand({ nodes, rest, addRot, root }, seconds) {
    const fix = (node) => { if (node.parent && node.parent !== root) fix(node.parent); node.computeWorldMatrix(true); };
    const at = (name) => { fix(nodes[name]); return nodes[name].getAbsolutePosition().clone(); };
    const lowest = () => Math.min(at('foot.L').y, at('foot.R').y);
    const floor = lowest();
    const toRoot = BABYLON.Matrix.Invert(root.getWorldMatrix());
    const bow = this.heldKey === 'bow'; // 弓は左手に持つので、腰に当てない
    for (const [bone, child, [x, y, z]] of bow ? STANCE : [...STANCE, ...HAND_ON_HIP]) {
      const now = Vector3.TransformNormal(at(child).subtract(at(bone)), toRoot).normalize();
      const want = new Vector3(x * Math.cos(TURN) + z * Math.sin(TURN), y, x * Math.sin(TURN) - z * Math.cos(TURN)).normalize();
      const axis = Vector3.Cross(want, now); // 骨は左右反転で入っているので、回る向きが逆
      if (axis.length() > 1e-4) addRot(bone, axis.normalize(), Math.acos(Math.min(1, Vector3.Dot(now, want))));
    }
    // 待機の動きは横を向くことがあるので、顔は正面に戻してから、カーソルの方へ向ける
    const [yaw, pitch] = this.lookAngles();
    const ease = 1 - Math.exp(-seconds * 9);
    this.look.yaw += (clamp(yaw, 0.9) - this.look.yaw) * ease;
    this.look.pitch += (clamp(pitch, 0.5) - this.look.pitch) * ease;
    for (const [bone, part] of [['neck', 0.4], ['head', 0.6]]) {
      nodes[bone].rotationQuaternion.copyFrom(rest[bone].q);
      addRot(bone, Vector3.Up(), this.look.yaw * part);
      addRot(bone, Vector3.Right(), -this.look.pitch * part);
    }
    addRot('neck', Vector3.Forward(), -HEAD_TILT);
    if (!this.heldKey) {
      addRot('hand.R', Vector3.TransformNormal(at('hand.R').subtract(at('forearm.R')), toRoot).normalize(), WRENCH_OUT);
      addRot('hand.R', Vector3.Forward(), -WRENCH_DOWN);
    }
    nodes.hips.position.z += floor - lowest(); // 骨の座標は Z が上
  }

  /** ホットバーで選んでいる道具・武器を手に持たせる */
  updateHeld() {
    const { hotbar } = this.game;
    const entry = hotbar.selectedEntry;
    const id = hotbar.isAvailable(entry) && isHeldWeapon(this.game, entry.item) ? entry.item : null;
    const key = weaponModelKey(this.weaponGame, id);
    if (key === this.heldKey) return;
    this.heldKey = key;
    const tool = id === 'pickaxe' || id === 'axe' ? id : null; // ピッケル・斧は主人公のモデルに付いている
    this.hero.setWeapon(tool ? null : id, id && !tool ? buildWeaponModel(this.weaponGame, id) : null);
    this.hero.setTool(tool);
  }

  bindPointer() {
    const { canvas } = this;
    window.addEventListener('pointermove', (event) => { this.pointer = { x: event.clientX, y: event.clientY }; }, { passive: true });
    let drag = null;
    canvas.addEventListener('pointerdown', (event) => {
      drag = { x: event.clientX, turn: this.turn };
      canvas.setPointerCapture(event.pointerId);
    });
    canvas.addEventListener('pointermove', (event) => { if (drag) this.turn = drag.turn - (event.clientX - drag.x) * TURN_PER_PIXEL; });
    const end = () => { drag = null; };
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);
  }

  /** 顔の向き: 画面の上の距離を角度へ直し、体を回した分を足し引きする。後ろを向いている間は追わない */
  lookAngles() {
    const turned = Math.atan2(Math.sin(this.turn), Math.cos(this.turn));
    if (Math.abs(turned) > 1.8) return [0, 0];
    if (!this.pointer) return [turned, 0];
    const box = this.canvas.getBoundingClientRect();
    const yaw = Math.atan2((this.pointer.x - box.left - box.width / 2) / box.height, 0.9);
    const pitch = Math.atan2(-(this.pointer.y - box.top - box.height * FACE_AT) / box.height, 0.9);
    return [yaw + turned, pitch];
  }
}
