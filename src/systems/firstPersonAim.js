/**
 * firstPersonAim.js — 構え＝一人称視点（2026-12-09 ユーザー「武器の構える操作はFPS視点でFPSゲームのようにする」「構え操作はFPSと同じ」）。
 *
 * - 銃（ボルトアクションライフル・ライフル・ショットガン）と弓を持っている間に構えると、カメラが目の高さへ移って一人称になる。
 *   画面の中央に照準、手前に腕と武器（ビューモデル）を出す。撃つ向きはいつも画面の中央（自分で狙って当てる。ロックオンはしない）。
 * - 構える操作:
 *     PC        右クリックを押している間（B キーは押すたびに切り替え）。構えている間はマウスで視点、左クリックで撃つ
 *     パッド    LT を押している間（銃・弓を持っているとき。持っていなければ従来どおりダッシュ）。右スティックで視点、RT で撃つ
 *     スマホ    「構える」ボタンで切り替え。画面を1本指でなぞって視点、攻撃ボタンで撃つ
 * - サイト（銃作業台）を付けた銃は、その倍率でズームする（ADS）。付けていなければ少しだけ寄る。
 * - 構えている間は歩く速さが落ち、ダッシュできない。建築・運転・画面を開く・持ち替えで構えを解く。
 *
 * カメラは cameraRig の fp* 値で一人称へなめらかに切り替える（同じカメラのまま。地形の読み込み・選択はそのまま動く）。
 * ビューモデルはカメラの子にして renderingGroupId 2 で描く（深さを消してから描くので、壁に近づいても埋まらない）。
 */
import { buildItemModel } from '../render/itemModels.js';
import { WEAPON_SPECS } from '../render/hero/heroWeapons.js';

const { Vector3, Quaternion, TransformNode, MeshBuilder, StandardMaterial, Color3 } = BABYLON;

/** 一人称で構えられる武器の種類 */
export const FP_WEAPON_TYPES = new Set(['single', 'auto', 'shotgun', 'bow']);

const EYE_HEIGHT = 1.55; // 目の高さ（足元から。キャラの身長に合わせた仮値）
const VIEW_GROUP = 2; // ビューモデルの描画グループ（深さを消してから描く）
const MOUSE_RAD_PER_PX = 0.0022; // マウス 1px あたりの回転（ラジアン、感度1・倍率1）
const TOUCH_RAD_PER_PX = 0.0048; // スマホのなぞり 1px あたり
const PAD_YAW_SPEED = 2.4; // 右スティックいっぱいでの回転（ラジアン/秒）
const PAD_PITCH_SPEED = 1.7;
const PITCH_LIMIT = (82 * Math.PI) / 180;
const NO_SIGHT_ZOOM = 1.25; // サイトなしの寄り
const AIM_WALK_SCALE = 0.6; // 構えている間の歩く速さ
const SKIN = '#c98f6b';
const VIEW_FOV = (58 * Math.PI) / 180; // 手前の武器を作った基準の縦の画角
const VIEW_SCALE = 0.72; // 手前の武器・腕の大きさ（キャラが持つときより小さくして、画面をふさがない）

function material(scene, name, hex, specular = 0.12) {
  const m = new StandardMaterial(name, scene);
  m.diffuseColor = Color3.FromHexString(hex);
  m.specularColor = new Color3(specular, specular, specular);
  return m;
}

function emissive(scene, name, hex) {
  const m = new StandardMaterial(name, scene);
  const c = Color3.FromHexString(hex);
  m.diffuseColor = c;
  m.emissiveColor = c;
  m.disableLighting = true;
  m.specularColor = Color3.Black();
  return m;
}

/** from から to へ伸びる円柱（腕・袖） */
function limb(scene, name, from, to, topDiameter, bottomDiameter, mat, parent) {
  const dir = to.subtract(from);
  const length = dir.length();
  const mesh = MeshBuilder.CreateCylinder(name, { height: length, diameterTop: topDiameter, diameterBottom: bottomDiameter, tessellation: 10 }, scene);
  mesh.material = mat;
  mesh.parent = parent;
  mesh.position = from.add(dir.scale(0.5));
  mesh.rotationQuaternion = new Quaternion();
  Quaternion.FromUnitVectorsToRef(Vector3.Up(), dir.normalize(), mesh.rotationQuaternion);
  return mesh;
}

export class FirstPersonAim {
  constructor(game) {
    this.game = game;
    this.active = false;
    this.blend = 0; // 0 = 三人称、1 = 一人称（カメラの切り替えの進み）
    this.holds = new Set(); // 押している間の構え: 'mouse' | 'pad'
    this.toggled = false; // B キー・スマホのボタン（押すたびに切り替え）
    this.pitch = 0; // 見上げる角度（ラジアン、上が +）
    this.sway = { x: 0, y: 0 }; // 視点を回したときの武器の遅れ
    this.kickAmount = 0; // 撃った反動（0〜1）
    this.bobTime = 0;
    this.hitFlash = 0;
    this.view = null; // { root, weaponId, muzzle, arrow }
    this.buildCrosshair();
    this.bindMouse();
  }

  /* ---------------- 状態 ---------------- */

  /** 選んでいる武器（構えられるものだけ。なければ null） */
  weapon() {
    const game = this.game;
    const entry = game.hotbar.selectedEntry;
    if (!entry || entry.tool) return null;
    const equip = game.hotbar.equipOf(entry);
    if (!equip || !FP_WEAPON_TYPES.has(equip.type) || !game.hotbar.isAvailable(entry)) return null;
    return equip;
  }

  /** 今、構えられる場面か */
  canUse() {
    const game = this.game;
    if (game.buildMode.active || game.driving || game.riding || game.panels.isOpen || game.mining.active) return false;
    if (game.landing?.blocksInput || game.loadGuard?.paused) return false;
    return Boolean(this.weapon());
  }

  /** ズーム倍率: サイトの倍率（なければ少しだけ） */
  zoom() {
    const equip = this.weapon();
    return equip?.zoom ? Math.max(1, equip.zoom) : NO_SIGHT_ZOOM;
  }

  setHeld(source, down) {
    if (down) this.holds.add(source);
    else this.holds.delete(source);
  }

  toggle() {
    if (this.active || this.toggled) {
      this.toggled = false;
      this.holds.clear();
      return;
    }
    if (!this.canUse()) {
      this.game.hud.toast('構えられるのは銃と弓です');
      return;
    }
    this.toggled = true;
    this.requestLock(); // PC: マウスで視点を回せるようにカーソルを固定（Esc で外れると構えも解く）
  }

  /* ---------------- 入力 ---------------- */

  bindMouse() {
    const canvas = this.game.canvas;
    // 右ボタン = 押している間だけ構える。左ボタン = 構えている間の引き金。
    // pointerdown を止める処理があると mouse イベントが来ず、2つ目のボタンは pointerdown/up にならない（pointermove の buttons が変わるだけ）。
    // そこで pointer イベントの buttons の変化から、ボタンごとの押した・離したを見る（window の capture で先に受ける）
    this.mouseButtons = 0;
    const onButtons = (event) => {
      if (event.pointerType !== 'mouse') return;
      const now = event.buttons ?? 0;
      const before = this.mouseButtons;
      this.mouseButtons = now;
      const onCanvas = event.target === canvas || document.pointerLockElement === canvas;
      const pressed = (bit) => (now & bit) && !(before & bit);
      const released = (bit) => !(now & bit) && (before & bit);
      if (pressed(2) && onCanvas && this.canUse()) {
        this.setHeld('mouse', true);
        this.requestLock();
      }
      if (released(2)) this.setHeld('mouse', false);
      if (pressed(1) && onCanvas && this.active) {
        this.leftHeld = true;
        this.game.fpTriggerDown();
      }
      if (released(1) && this.leftHeld) {
        this.leftHeld = false;
        this.game.fpTriggerUp();
      }
    };
    window.addEventListener('pointerdown', onButtons, true);
    window.addEventListener('pointerup', onButtons, true);
    window.addEventListener('pointermove', (event) => {
      // 押したまま別のボタンを押す・離すと pointermove の button にそのボタンが入る（ただの移動は -1。ロック中に buttons が 0 で来るブラウザもあるので見ない）
      if (event.button !== -1 && event.button !== undefined) onButtons(event);
      if (event.pointerType !== 'mouse' || !this.active) return;
      const locked = document.pointerLockElement === canvas;
      if (!locked && !this.holds.has('mouse')) return;
      // カーソルを固定した直後は、ブラウザが大きな移動量を1回送ってくることがあるので捨てる
      const mx = event.movementX ?? 0;
      const my = event.movementY ?? 0;
      if (performance.now() - (this.lockChangedAt ?? -1e9) < 80 || Math.abs(mx) > 240 || Math.abs(my) > 240) return;
      const settings = this.game.settings;
      const scale = (MOUSE_RAD_PER_PX * (settings.get('cameraSensitivity') ?? 1)) / this.zoomSensitivityDivisor();
      const flipX = settings.get('invertX') ? -1 : 1;
      const flipY = settings.get('invertY') ? -1 : 1;
      this.look(mx * scale * flipX, -my * scale * flipY);
    }, true);
    // ウィンドウの外で離したときなど
    window.addEventListener('blur', () => {
      this.mouseButtons = 0;
      this.setHeld('mouse', false);
      if (this.leftHeld) {
        this.leftHeld = false;
        this.game.fpTriggerUp();
      }
    });
    document.addEventListener('pointerlockchange', () => {
      this.lockChangedAt = performance.now();
      // Esc などで外れたら、切り替えで構えていたときは構えを解く
      if (document.pointerLockElement !== canvas && this.toggled && !this.game.touch?.enabled) this.toggled = false;
    });
  }

  requestLock() {
    const canvas = this.game.canvas;
    if (this.game.touch?.enabled || document.pointerLockElement === canvas) return;
    try {
      const result = canvas.requestPointerLock?.();
      result?.catch?.(() => {});
    } catch { /* 使えないブラウザはロックなし（押している間のマウスの動きで回す） */ }
  }

  releaseLock() {
    if (document.pointerLockElement === this.game.canvas) document.exitPointerLock?.();
  }

  /** 倍率が高いほど回りを遅くする（覗いたときに照準がぶれない） */
  zoomSensitivityDivisor() {
    return Math.max(1, this.zoom() * 0.85);
  }

  /** 視点を回す。yaw は右回りが +、pitch は上が +（ラジアン） */
  look(yaw, pitch) {
    if (!this.active) return;
    const rig = this.game.cameraRig;
    rig.camera.alpha -= yaw;
    rig.directionIndex = Math.round(rig.yaw / (Math.PI / 2));
    this.pitch = Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, this.pitch + pitch));
    // 武器は少し遅れてついてくる
    this.sway.x = Math.max(-0.05, Math.min(0.05, this.sway.x - yaw * 0.35));
    this.sway.y = Math.max(-0.05, Math.min(0.05, this.sway.y - pitch * 0.35));
  }

  /** スマホのなぞり（px） */
  lookPixels(dx, dy) {
    const settings = this.game.settings;
    const scale = (TOUCH_RAD_PER_PX * (settings.get('cameraSensitivity') ?? 1)) / this.zoomSensitivityDivisor();
    const flipX = settings.get('invertX') ? -1 : 1;
    const flipY = settings.get('invertY') ? -1 : 1;
    this.look(dx * scale * flipX, -dy * scale * flipY);
  }

  /** コントローラーの右スティック */
  lookStick(right, deltaSeconds) {
    if (!right.x && !right.y) return;
    const settings = this.game.settings;
    const sensitivity = (settings.get('padCameraSensitivity') ?? 1) / this.zoomSensitivityDivisor();
    const flipX = settings.get('invertX') ? -1 : 1;
    const flipY = settings.get('invertY') ? -1 : 1;
    // 小さく倒したときは細かく狙えるよう、倒した量の2乗で回す
    const curve = (v) => Math.sign(v) * v * v;
    this.look(curve(right.x) * PAD_YAW_SPEED * deltaSeconds * sensitivity * flipX, -curve(right.y) * PAD_PITCH_SPEED * deltaSeconds * sensitivity * flipY);
  }

  /* ---------------- 狙い・当たり判定 ---------------- */

  /** 目の位置 */
  eye() {
    const position = this.game.player.position;
    const sink = this.game.player.swimming ? 1.05 : 0;
    return new Vector3(position.x, position.y + EYE_HEIGHT - sink, position.z);
  }

  /** 画面中央の向き（単位ベクトル） */
  direction(yawOffset = 0, pitchOffset = 0) {
    const yaw = this.game.cameraRig.yaw + yawOffset;
    const pitch = this.pitch + pitchOffset;
    return new Vector3(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch));
  }

  /** 向いている方向の水平面上の点（attackAt の向き合わせに使う） */
  groundAim(range) {
    const position = this.game.player.position;
    const yaw = this.game.cameraRig.yaw;
    return { x: position.x + Math.sin(yaw) * range, z: position.z + Math.cos(yaw) * range };
  }

  /** ばらつき（度）の円錐の中で向きを少しずらす */
  spreadDirection(degrees) {
    if (!degrees) return this.direction();
    const r = ((degrees * Math.PI) / 180) * Math.sqrt(Math.random());
    const a = Math.random() * Math.PI * 2;
    return this.direction(Math.cos(a) * r, Math.sin(a) * r);
  }

  /**
   * 目から dir へ range まで撃つ。地形に当たったらそこで止まる。標的（球）に当たれば一番近いものを返す。
   * @returns {{ target: object|null, point: {x,y,z} }}
   */
  hitScan(dir, range, targets) {
    const origin = this.eye();
    let maxT = range;
    const heightAt = this.game.cameraRig.heightAt;
    if (heightAt) {
      for (let t = 0.6; t <= range; t += 0.5) {
        const x = origin.x + dir.x * t;
        const z = origin.z + dir.z * t;
        const ground = heightAt(x, z);
        if (Number.isFinite(ground) && origin.y + dir.y * t < ground) {
          maxT = t;
          break;
        }
      }
    }
    let best = null;
    for (const target of targets) {
      const c = target.center;
      const ox = c.x - origin.x;
      const oy = c.y - origin.y;
      const oz = c.z - origin.z;
      const along = ox * dir.x + oy * dir.y + oz * dir.z;
      if (along < 0) continue;
      const r = target.radius + 0.06; // 少しだけ甘く（見た目の輪郭と合わせる）
      const d2 = ox * ox + oy * oy + oz * oz - along * along;
      if (d2 > r * r) continue;
      const t = Math.max(0, along - Math.sqrt(r * r - d2));
      if (t > maxT) continue;
      if (!best || t < best.t) best = { target, t };
    }
    const t = best ? best.t : maxT;
    return { target: best?.target ?? null, point: { x: origin.x + dir.x * t, y: origin.y + dir.y * t, z: origin.z + dir.z * t } };
  }

  /** 銃口（ビューモデルの先）の位置。弾の線の始まり */
  muzzle() {
    const node = this.view?.muzzle;
    if (!node) return this.eye();
    node.computeWorldMatrix(true);
    const p = node.getAbsolutePosition();
    return { x: p.x, y: p.y, z: p.z };
  }

  /** 撃ったとき: 反動（武器が跳ねて視点も少し上がる）と銃口の光 */
  kick(equip) {
    const strength = equip?.type === 'shotgun' ? 1 : equip?.type === 'single' ? 0.8 : equip?.type === 'bow' ? 0.25 : 0.35;
    this.kickAmount = Math.min(1, this.kickAmount + strength);
    this.pitch = Math.min(PITCH_LIMIT, this.pitch + strength * 0.012);
    this.game.cameraRig.camera.alpha -= (Math.random() - 0.5) * strength * 0.006;
    if (this.view?.flash && equip?.type !== 'bow') {
      this.view.flash.setEnabled(true);
      this.view.flash.rotation.z = Math.random() * Math.PI;
      this.flashTime = 0.05;
    }
  }

  /** 当たった印（照準の × を一瞬出す） */
  showHit(killed = false) {
    this.hitFlash = 0.22;
    this.crosshair.classList.toggle('is-kill', killed);
    this.crosshair.classList.add('is-hit');
  }

  /* ---------------- 毎フレーム ---------------- */

  update(deltaSeconds) {
    const game = this.game;
    const can = this.canUse();
    if (!can) {
      this.holds.clear();
      this.toggled = false;
    }
    const want = can && (this.holds.size > 0 || this.toggled);
    if (want && !this.active) this.enter();
    else if (!want && this.active) this.exit();

    // カメラの切り替え（0.18 秒ほど）
    const speed = deltaSeconds / 0.18;
    this.blend = this.active ? Math.min(1, this.blend + speed) : Math.max(0, this.blend - speed);
    const rig = game.cameraRig;
    rig.fpBlend = this.blend;
    if (this.blend > 0) {
      rig.fpEye = this.eye();
      rig.fpPitch = this.pitch;
      rig.fpZoom = this.active ? this.zoom() : rig.fpZoom ?? 1;
    }

    // キャラは一人称の間は消す（カメラが頭の中に入るため）。乗り物などで消しているときは触らない
    const hideBody = this.blend > 0.55;
    if (hideBody !== this.bodyHidden) {
      this.bodyHidden = hideBody;
      if (!game.driving && !game.riding) game.playerModel.root.setEnabled(!hideBody);
    }

    if (this.active) {
      // キャラはカメラの向きを向く。照準はマウスの代わりに画面の中央
      game.player.faceTowards(rig.yaw + Math.PI, 0.3);
      if (!game.touch?.enabled) game.mousePoint = { x: game.canvas.clientWidth / 2, y: game.canvas.clientHeight / 2 };
    }
    this.updateView(deltaSeconds);
    this.updateCrosshair(deltaSeconds);
  }

  enter() {
    const game = this.game;
    this.active = true;
    // 三人称の見下ろしから入るときは、ほぼ水平を向く（少しだけ下）
    if (this.blend <= 0) this.pitch = -0.04;
    game.aimHold = null;
    game.renderer.effects.showAim(null);
    document.body.classList.add('is-aiming', 'is-fps');
    game.audio?.play('click');
    game.player.speedScale = AIM_WALK_SCALE;
    game.hud?.renderHotbar?.();
  }

  exit() {
    const game = this.game;
    this.active = false;
    this.releaseLock();
    if (game.action?.pointerId === 'fp') game.action = null;
    document.body.classList.remove('is-aiming', 'is-fps');
    game.player.speedScale = 1;
    game.hud?.renderHotbar?.();
  }

  /* ---------------- 手前の腕と武器 ---------------- */

  buildView(weaponId) {
    this.disposeView();
    const game = this.game;
    const scene = game.scene;
    const camera = game.cameraRig.camera;
    const root = new TransformNode('fp_view', scene);
    root.parent = camera;
    const holder = new TransformNode('fp_weapon', scene);
    holder.parent = root;
    const isBow = weaponId === 'bow';
    const spec = WEAPON_SPECS[weaponId] ?? { scale: 1.1, grip: [0, 0.02, -0.08], fore: [0, 0.07, 0.12], muzzle: [0, 0.12, 0.4] };
    const scale = (isBow ? 1.0 : spec.scale ?? 1.1) * VIEW_SCALE;
    const model = buildItemModel(scene, game.data, weaponId);
    // 大きさから構えの位置を決める（親を付ける前に測る）: 銃床がカメラより前、照準（上の面）が画面の中央のすぐ下に来るように
    model.scaling.setAll(scale);
    model.computeWorldMatrix(true);
    const bounds = model.getHierarchyBoundingVectors(true);
    const topY = bounds.max.y;
    const backZ = bounds.min.z;
    if (isBow) {
      // 寝かせて作ってある弓を立てて、弦を手前に向ける（少し右へ傾ける）
      const stand = new TransformNode('fp_bow', scene);
      stand.parent = holder;
      stand.rotation.set(0, Math.PI / 2, -0.22);
      model.parent = stand;
      model.rotation.x = -Math.PI / 2;
    } else model.parent = holder;
    const v = (a) => new Vector3(a[0] * scale, a[1] * scale, a[2] * scale);
    // 銃口
    const muzzle = new TransformNode('fp_muzzle', scene);
    muzzle.parent = holder;
    muzzle.position = isBow ? new Vector3(0, 0, 0.38 * VIEW_SCALE) : v(spec.muzzle ?? [0, 0.12, 0.4]);
    // 銃口の光
    const flash = MeshBuilder.CreatePlane('fp_flash', { size: 0.16 }, scene);
    flash.material = emissive(scene, 'fp_flash_mat', '#ffd27a');
    flash.parent = muzzle;
    flash.position.z = 0.03;
    flash.setEnabled(false);
    // 弓は矢をつがえて見せる（引き絞るほど手前へ）
    let arrow = null;
    if (isBow) {
      arrow = new TransformNode('fp_arrow', scene);
      arrow.parent = holder;
      arrow.scaling.setAll(VIEW_SCALE);
      const shaft = MeshBuilder.CreateBox('fp_arrow_shaft', { width: 0.01, height: 0.01, depth: 0.5 }, scene);
      shaft.material = material(scene, 'fp_arrow_mat', '#8a6a44');
      shaft.parent = arrow;
      shaft.position.z = 0.12;
      const tip = MeshBuilder.CreateCylinder('fp_arrow_tip', { height: 0.05, diameterTop: 0, diameterBottom: 0.026, tessellation: 6 }, scene);
      tip.material = material(scene, 'fp_arrow_tip_mat', '#6d7378', 0.5);
      tip.parent = arrow;
      tip.rotation.x = Math.PI / 2;
      tip.position.z = 0.39;
      // 弦をつかむ右手は矢の後ろ（画面の右下へ抜ける）
    }
    // 腕: 袖（オリーブの上着）と革の手袋。手の位置は持ち方（grip / fore）から
    const sleeve = material(scene, 'fp_sleeve', '#5d6244');
    const glove = material(scene, 'fp_glove', '#5a3a24');
    const skin = material(scene, 'fp_skin', SKIN);
    const rightHand = isBow ? new Vector3(0.012, -0.01, -0.09 * VIEW_SCALE) : v(spec.grip ?? [0, 0.02, -0.08]);
    const leftHand = isBow ? new Vector3(0, 0, 0.0) : v(spec.fore ?? [0, 0.07, 0.12]);
    const arms = new TransformNode('fp_arms', scene);
    arms.parent = holder;
    // ひじ・肩は画面の下へ抜ける（カメラの後ろへ回すと手前で大きく映るので、前のまま下ろす）
    const a = VIEW_SCALE;
    const rElbow = rightHand.add(new Vector3(0.09 * a, -0.2 * a, -0.05 * a));
    const rShoulder = rElbow.add(new Vector3(0.07 * a, -0.32 * a, -0.03 * a));
    const lElbow = leftHand.add(new Vector3(-0.1 * a, -0.2 * a, -0.1 * a));
    const lShoulder = lElbow.add(new Vector3(-0.05 * a, -0.32 * a, -0.06 * a));
    const rightArm = new TransformNode('fp_right_arm', scene);
    rightArm.parent = arms;
    limb(scene, 'fp_r_fore', rightHand, rElbow, 0.075 * a, 0.085 * a, sleeve, rightArm);
    limb(scene, 'fp_r_upper', rElbow, rShoulder, 0.09 * a, 0.1 * a, sleeve, rightArm);
    limb(scene, 'fp_l_fore', leftHand, lElbow, 0.075 * a, 0.085 * a, sleeve, arms);
    limb(scene, 'fp_l_upper', lElbow, lShoulder, 0.09 * a, 0.1 * a, sleeve, arms);
    for (const [name, at] of [['fp_r_hand', rightHand], ['fp_l_hand', leftHand]]) {
      const hand = MeshBuilder.CreateBox(name, { width: 0.07 * a, height: 0.085 * a, depth: 0.1 * a }, scene);
      hand.material = glove;
      hand.parent = name === 'fp_r_hand' ? rightArm : arms;
      hand.position = at.add(new Vector3((name === 'fp_r_hand' ? 0.02 : -0.02) * a, -0.025 * a, 0));
      const cuff = MeshBuilder.CreateCylinder(`${name}_cuff`, { height: 0.035 * a, diameter: 0.082 * a, tessellation: 10 }, scene);
      cuff.material = skin;
      cuff.parent = hand;
      cuff.rotation.x = Math.PI / 2;
      cuff.position.z = -0.065 * a;
    }
    // ビューモデルはすべて手前のグループで描く。影・選択・視錐台の外し判定は使わない
    for (const mesh of root.getChildMeshes(false)) {
      mesh.renderingGroupId = VIEW_GROUP;
      mesh.isPickable = false;
      mesh.alwaysSelectAsActiveMesh = true;
      mesh.receiveShadows = false;
    }
    this.view = { root, holder, weaponId, muzzle, flash, arrow, rightArm, isBow, topY, backZ };
  }

  disposeView() {
    if (!this.view) return;
    this.view.root.dispose(false, true);
    this.view = null;
  }

  updateView(deltaSeconds) {
    const game = this.game;
    const show = this.blend > 0.5;
    const equip = this.weapon();
    const weaponId = show && equip ? game.hotbar.selectedEntry?.item : null;
    if (!weaponId) {
      if (this.view) this.disposeView();
      return;
    }
    if (this.view?.weaponId !== weaponId) this.buildView(weaponId);
    const view = this.view;
    // 構えの位置: 画面の中央やや下（照準を覗く）。切り替えの途中は右下から上げる
    const t = Math.min(1, (this.blend - 0.5) / 0.5);
    const ease = t * t * (3 - 2 * t);
    const isBow = view.isBow;
    // サイトあり: 照準を覗く（中央）。サイトなし: 右寄りで少し下（腰だめより上）。弓: 左手で前へ突き出す
    const zBase = Math.max(0.22, -view.backZ + 0.08);
    const aimPos = isBow ? new Vector3(-0.03, -0.05, 0.44)
      : equip.zoom ? new Vector3(0, -view.topY - 0.004, zBase) : new Vector3(0.085, -view.topY - 0.06, zBase + 0.03);
    const lowPos = new Vector3(0.22, -0.34, 0.24);
    // 歩くと少し揺れる
    const moving = game.player.horizontalSpeed > 0.3 && game.player.onGround;
    this.bobTime += deltaSeconds * (moving ? 9 : 0);
    const bob = moving ? 1 : 0;
    // 撃った反動・視点の遅れは戻していく
    this.kickAmount *= Math.exp(-deltaSeconds * 14);
    this.sway.x *= Math.exp(-deltaSeconds * 10);
    this.sway.y *= Math.exp(-deltaSeconds * 10);
    // リロード中は下げて傾ける
    const reloading = game.reloadState ? 1 : 0;
    this.reloadPose = (this.reloadPose ?? 0) + (reloading - (this.reloadPose ?? 0)) * (1 - Math.exp(-deltaSeconds * 10));
    const pos = Vector3.Lerp(lowPos, aimPos, ease);
    pos.x += this.sway.x + Math.sin(this.bobTime) * 0.006 * bob;
    pos.y += this.sway.y + Math.abs(Math.cos(this.bobTime)) * 0.006 * bob - this.reloadPose * 0.12;
    pos.z -= this.kickAmount * 0.06;
    view.holder.position.copyFrom(pos);
    // 画角（ズーム）が変わっても手前の武器の見た目の大きさは変えない: 縦横だけ tan(画角/2) の比で縮める
    // （カメラの原点を中心にした拡大縮小なので、照準と武器の位置関係はそのまま）
    // 縦長の画面（スマホ縦）は横の幅で合わせる（はみ出さないように）
    const fov = game.cameraRig.camera.fov;
    const aspect = game.engine.getRenderWidth() / Math.max(1, game.engine.getRenderHeight());
    const k = (Math.tan(fov / 2) * Math.min(1, aspect)) / Math.tan(VIEW_FOV / 2);
    view.root.scaling.set(k, k, 1);
    view.holder.rotation.set(-this.kickAmount * 0.12 + this.reloadPose * 0.5, (1 - ease) * -0.25, (1 - ease) * 0.35 + this.reloadPose * -0.4);
    // 弓: 引き絞るほど矢と右手を手前へ
    if (view.arrow) {
      const action = game.action;
      const charge = action?.pointerId === 'fp' && action.equip?.type === 'bow' ? game.chargeOf(action.equip, action.startedAt) : 0;
      const hasArrow = game.creative || game.inventory.count(equip.ammo ?? 'arrow') > 0;
      view.arrow.setEnabled(hasArrow);
      view.arrow.position.z = -charge * 0.1;
      view.rightArm.position.set(0.035 + charge * 0.04, -0.03 - charge * 0.03, -charge * 0.08); // 弦を引く手は右下へ（画面をふさがない）
    }
    // 倍率の高いサイト（スコープ）を覗ききったら、手前の武器は消してスコープの視界だけにする
    view.root.setEnabled(!(equip.zoom >= 2 && ease >= 0.99));
    if (this.flashTime > 0) {
      this.flashTime -= deltaSeconds;
      if (this.flashTime <= 0) view.flash.setEnabled(false);
    }
  }

  /* ---------------- 照準 ---------------- */

  buildCrosshair() {
    const el = document.createElement('div');
    el.className = 'fp-crosshair';
    el.setAttribute('aria-hidden', 'true');
    el.innerHTML = '<i class="fp-crosshair__line fp-crosshair__line--t"></i><i class="fp-crosshair__line fp-crosshair__line--b"></i>'
      + '<i class="fp-crosshair__line fp-crosshair__line--l"></i><i class="fp-crosshair__line fp-crosshair__line--r"></i>'
      + '<i class="fp-crosshair__dot"></i><i class="fp-crosshair__hit"></i><i class="fp-crosshair__charge"></i>';
    document.body.appendChild(el);
    this.crosshair = el;
  }

  updateCrosshair(deltaSeconds) {
    const el = this.crosshair;
    const show = this.active && this.blend > 0.7;
    el.classList.toggle('is-on', show);
    if (!show) return;
    const game = this.game;
    const equip = this.weapon();
    // 広がり: 武器のばらつき＋歩き・撃った直後で開く
    const moving = game.player.horizontalSpeed > 0.3 ? 1 : 0;
    const spread = 6 + (equip?.spreadDegrees ?? 0) * 3 + moving * 6 + this.kickAmount * 14;
    el.style.setProperty('--gap', `${spread.toFixed(1)}px`);
    const action = game.action;
    const charge = action?.pointerId === 'fp' && equip?.type === 'bow' ? game.chargeOf(equip, action.startedAt) : 0;
    el.style.setProperty('--charge', charge.toFixed(3));
    el.classList.toggle('is-charging', charge > 0);
    el.classList.toggle('is-scope', Boolean(equip?.zoom && equip.zoom >= 2));
    if (this.hitFlash > 0) {
      this.hitFlash -= deltaSeconds;
      if (this.hitFlash <= 0) el.classList.remove('is-hit', 'is-kill');
    }
  }
}
