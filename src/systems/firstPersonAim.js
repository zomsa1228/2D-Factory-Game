/**
 * firstPersonAim.js — 構え＝一人称視点（2026-12-09 ユーザー「武器の構える操作はFPS視点でFPSゲームのようにする」「構え操作はFPSと同じ」）。
 *
 * - 銃（16種、2026-12-10 置き換え）と弓を持っている間に構えると、カメラが目の高さへ移って一人称になる。
 *   画面の中央に照準、手前に腕と武器（ビューモデル）を出す。撃つ向きはいつも画面の中央（自分で狙って当てる。ロックオンはしない）。
 * - 構える操作:
 *     PC        右クリックを押している間（B キーは押すたびに切り替え）。構えている間はマウスで視点、左クリックで撃つ
 *     パッド    LT を押している間（銃・弓を持っているとき。持っていなければ従来どおりダッシュ）。右スティックで視点、RT で撃つ
 *     スマホ    「構える」ボタンで切り替え。画面を1本指でなぞって視点、攻撃ボタンで撃つ
 * - サイト（ガンスミス台）を付けた銃は、その倍率でズームする（ADS）。付けていなければ少しだけ寄る。
 * - 構えている間は歩く速さが落ち、ダッシュできない。建築・運転・画面を開く・持ち替えで構えを解く。
 *
 * カメラは cameraRig の fp* 値で一人称へなめらかに切り替える（同じカメラのまま。地形の読み込み・選択はそのまま動く）。
 * ビューモデルはカメラの子にして renderingGroupId 2 で描く（深さを消してから描くので、壁に近づいても埋まらない）。
 *
 * 視点の切り替え（2026-12-10 ユーザー「普通に一人称視点と三人称視点切り替えボタン欲しい」）:
 * 構えとは別に、普段の移動中も一人称のままにできる（viewFirst。オプションに保存）。
 *     PC        H キー（操作設定で変えられる）・右上の目のボタン。マウスで視点（カーソル固定。外れたら画面をクリックで戻る）
 *     パッド    十字キー↑（ズームが一番近いときにもう一度押す）で一人称、十字キー↓で三人称
 *     スマホ    「視点」ボタン（UI配置で動かせる）
 * 一人称の間は画面の中央が「狙う所」: 調べる対象・クリック・攻撃の向きは中央。銃・弓は腰だめで画面の中央へ撃てる（構えると覗く）。
 * 建築・運転・乗車・採掘の間は三人称に戻り、終わるとまた一人称になる。
 */
import { buildItemModel } from '../render/itemModels.js';
import { WEAPON_SPECS, SLASHES } from '../render/hero/heroWeapons.js';
import { buildWeaponModel, partLibrary, weaponModelKey } from '../render/weaponModels.js';
import { reloadPose, cyclePose } from './fpGunAnim.js';
import { buildOptic } from '../render/fpOptics.js';
import { FpArm, HAND_SHAPES, clipFingers, gripAround } from '../render/fpArms.js';
import { inputMode } from '../ui/inputGuide.js';
import { FirstPersonMotion } from './fpCameraMotion.js';
import { FP_TOOL_KINDS, buildToolView, updateToolView, playToolAnim } from './fpToolView.js';

const { Vector3, Quaternion, TransformNode, MeshBuilder, StandardMaterial, Color3, Matrix } = BABYLON;

/** 一人称で構えられる武器の種類 */
export const FP_WEAPON_TYPES = new Set(['single', 'auto', 'shotgun', 'bow']);

const EYE_HEIGHT = 1.55; // 目の高さ（足元から。キャラの身長に合わせた仮値）
const VIEW_GROUP = 2; // ビューモデルの描画グループ（深さを消してから描く）
const MOUSE_RAD_PER_PX = 0.0022; // マウス 1px あたりの回転（ラジアン、感度1・倍率1）
const TOUCH_RAD_PER_PX = 0.0048; // スマホのなぞり 1px あたり
const PAD_YAW_SPEED = 2.4; // 右スティックいっぱいでの回転（ラジアン/秒）
const PAD_PITCH_SPEED = 1.7;
const PITCH_LIMIT = (82 * Math.PI) / 180;
const OPEN_SIGHT_ZOOM = 1.2; // アイアンサイト（サイト枠が空のとき）・ドット・ホロの寄り（仮値）
const NO_SIGHT_ZOOM = 1.1; // 銃以外（弓）の寄り（仮値）
/** 覗くまでの秒数（種類ごとの仮値。アタッチメントのエイム速度で速くなる） */
const ADS_SECONDS = {
  pistol: 0.14, revolver: 0.16, mp: 0.15, smg: 0.17, carbine: 0.19, ar: 0.21, bullpup: 0.22, heavy_ar: 0.25, br: 0.23,
  shotgun: 0.24, lever: 0.24, rifle: 0.27, bolt: 0.3, dmr: 0.28, sniper: 0.34, lmg: 0.38,
};
const AIM_WALK_SCALE = 0.6; // 構えている間の歩く速さ
const VIEW_FOV = (58 * Math.PI) / 180; // 手前の武器を作った基準の縦の画角
const VIEW_SCALE = 0.72; // 手前の武器・腕の大きさ（キャラが持つときより小さくして、画面をふさがない）
/** 一人称の弓の傾き（上が右へ倒れる。左手で斜めに構える） */
const BOW_TILT = -0.42;
// 弓を持つ所（左手の握り）。体の近くに持ち、引くと右手が右のほおの横へ来る（2026-12-25 ユーザー「弓ももっと体に近づけて打つ感じで」）
const BOW_HOLD = new Vector3(-0.02, -0.075, 0.38);
const BOW_DRAWN = new Vector3(-0.015, -0.05, 0.42);
const BOW_TURN = 0.24; // 引いたとき、矢の後ろの端が右下（ほおの横）へ来るように傾ける角度（ラジアン）
const BOW_PULL = 0.2; // 引ききったときに弦の手が下がる量
/** 弓の握りの太さ（半径、モデルの座標 m）と、握りの中心から矢までの高さ（m） */
const BOW_GRIP_RADIUS = 0.013;
// 弓を構える腕（手前の座標: 右 +X・上 +Y・前 +Z。2026-12-25 ユーザーの参考写真）: 左腕は肩からまっすぐ伸ばして弓を押し、右ひじは矢の後ろへ引く
const BOW_LEFT_SHOULDER = new Vector3(-0.2, -0.2, 0);
// 弦の手からひじへの向き: 引き始めは下から、引ききると矢の後ろ（始めから上げると、腕が画面をふさぐ）
const BOW_RIGHT_FOREARM = [new Vector3(0.45, -0.7, -0.6).normalize(), new Vector3(0.5, 0, -0.85).normalize()];
const BOW_RIGHT_UPPER = new Vector3(0.75, -0.65, -0.1).normalize(); // ひじから肩への向き
const ARROW_REST = 0.042;

/**
 * 手の持ち方（仕様 #748。fpGunAnim の hand・rhand ごと）。along = 指の向き（曲げる前）、back = 手の甲の向き。
 * どちらも銃の座標（右 +X・上 +Y・銃口 +Z）、free なら手前の武器の座標。
 * grip は手の中で合わせる点（手の座標、m。省くと握りこぶしの中）、shape は指の形（HAND_SHAPES）
 */
/** 銃を持つ手首が折れてよい角度（ラジアン） */
const WRIST_BEND = 0.45;
const V_TMP = new Vector3();
/** 先台ではなく、縦の握りが前に付いている銃 */
const POST_GRIP = new Set(['gun_aug', 'gun_thompson', 'gun_m60e4', 'gun_mp7a1']);
const PINCH = [0.0, -0.025, 0.1];
const UNDER = { along: [0.5, 0.2, 0.85], back: [-0.25, -1, 0], shape: 'foreGrip', grip: [0.0, -0.035, 0.075] };
const LEFT_HOLDS = {
  fore: UNDER, // 下から支える: 手のひらは上向き、指先は銃口の側、親指は左側、ほかの指は右側（2026-12-30 ユーザーの参考画像。指先を真横へ向けると手が逆向きに見える）
  short: { ...UNDER, along: [0.8, 0.2, 0.4] }, // 前が短い銃（マシンピストル）: 指先が銃口の前へ出たり、前のマガジンに刺さったりしないよう、右へ回す
  post: { along: [0.25, 0.25, 1], back: [-1, 0.12, 0], shape: 'fist', grip: [0, -0.047, 0.065] }, // 縦の前握り: 左側から握る
  handgun: { along: [0.35, 0.2, 0.9], back: [-1, -0.35, 0], shape: 'foreGrip', grip: [0.0, -0.03, 0.06] }, // 右手の下と左側を包む
  mag: { along: [0.35, 0.85, 0.3], back: [-1, 0.1, -0.2], shape: 'pinch', grip: PINCH },
  magTap: { along: [0.75, 0.1, 0.65], back: [-0.1, -1, 0], shape: 'flat', grip: [0.0, -0.02, 0.05] }, // 手のひらで底を叩く
  port: { along: [0.45, 0.85, 0.25], back: [-0.9, -0.2, -0.3], shape: 'pinch', grip: PINCH },
  pouch: { along: [0.3, -0.3, 1], back: [-1, 0.2, 0], shape: 'relaxed', free: true },
  bolt: { along: [1, 0.05, 0.35], back: [0, 1, 0.2], shape: 'pinch', grip: PINCH }, // 右側・後ろのハンドル: 上から回す
  boltLeft: { along: [0.45, 0.5, 0.75], back: [-1, 0.25, -0.2], shape: 'pinch', grip: PINCH }, // 左側のハンドル
  slide: { along: [0.95, 0.0, 0.35], back: [-0.1, 1, 0.1], shape: 'pinch', grip: [0.0, -0.03, 0.085] }, // 上から挟む
  breech: { along: [0.6, -0.35, 0.7], back: [-0.4, 0.9, 0.2], shape: 'pinch', grip: PINCH },
  chamber: { along: [0.7, 0.1, 0.7], back: [-0.6, 0.8, 0], shape: 'pinch', grip: PINCH },
  cylinder: { along: [0.4, 0.3, 0.9], back: [-1, 0.2, 0], shape: 'foreGrip', grip: PINCH },
  clip: { along: [0.7, -0.45, 0.55], back: [-0.2, 0.9, 0.4], shape: 'pinch', grip: PINCH },
  cover: { along: [0.8, -0.1, 0.6], back: [-0.2, 1, 0], shape: 'pinch', grip: PINCH },
  belt: { along: [0.85, -0.1, 0.5], back: [-0.2, 1, 0], shape: 'pinch', grip: PINCH },
};
const RIGHT_HOLDS = {
  grip: { along: [0, 0.25, 1], back: [1, 0.12, 0], shape: 'pistolGrip', grip: [0, -0.047, 0.065] }, // グリップを巻く（手のひらの厚みの分だけ右へ離し、甲へ突き抜けないように）。人差し指は引き金、親指は左側
  lever: { along: [0, 0.25, 1], back: [1, 0.12, 0], shape: 'pistolGrip' },
  hammer: { along: [0, 0.25, 1], back: [1, 0.12, 0], shape: 'thumbCock' },
  bolt: { along: [-0.5, -0.1, 0.85], back: [0.35, 1, 0.1], shape: 'pinch', grip: [0.0, -0.035, 0.085] }, // 上から握る
  mag: { along: [-0.35, 0.85, 0.3], back: [1, 0.1, -0.2], shape: 'pinch', grip: PINCH },
  magTap: { along: [-0.75, 0.1, 0.65], back: [0.1, -1, 0], shape: 'flat', grip: [0.0, -0.02, 0.05] },
  pouch: { along: [-0.3, -0.3, 1], back: [1, 0.2, 0], shape: 'relaxed', free: true },
  clip: { along: [-0.6, -0.45, 0.65], back: [0.3, 0.9, 0.4], shape: 'pinch', grip: PINCH },
  gate: { along: [-0.75, 0.1, 0.65], back: [0.6, 0.8, 0], shape: 'pinch', grip: PINCH },
  breech: { along: [-0.5, -0.4, 0.75], back: [0.3, 0.9, 0.3], shape: 'pinch', grip: PINCH },
};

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

/** 画面の端の位置を腕に知らせる（縦横を縮めた後の、手前の武器の座標。腕の端が見えるかを調べるため） */
function setArmScreenEdge(view, aspect) {
  const half = Math.tan(VIEW_FOV / 2) / Math.min(1, aspect);
  for (const arm of [view.right, view.left]) if (arm) arm.screenEdge = { x: half * aspect, y: half };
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
    this.motion = new FirstPersonMotion(game); // ダッシュ・しゃがみ・スライディングのカメラの動き
    this.hitFlash = 0;
    this.view = null; // { root, weaponId, muzzle, arrow }
    this.ads = 0; // 覗く度合い（0〜1）
    this.cycle = null; // 撃つたびの操作（ボルト・ポンプ・スライド）{ equip, start }
    this.sightShown = false;
    this.viewFirst = Boolean(game.settings?.get('firstPersonView')); // 普段の視点が一人称か（2026-12-10）
    this.eyeWas = false;
    this.buildCrosshair();
    this.buildSight();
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

  /** 一人称で手に持って見せる銃・弓以外の持ち物（採掘中はツルハシか斧）。なければ null */
  heldToolId() {
    const game = this.game;
    if (game.driving || game.riding) return null;
    if (game.mining.active) return game.mining.node?.tree ? 'axe' : 'pickaxe';
    const entry = game.hotbar.selectedEntry;
    if (!entry || entry.tool) return null;
    const equip = game.hotbar.equipOf(entry);
    if (!equip || !FP_TOOL_KINDS[equip.type] || !game.hotbar.isAvailable(entry)) return null;
    return entry.item;
  }

  /**
   * 一人称の剣・短剣・槍の振り: キャラと同じ振りの一覧（SLASHES）から、続けて振ったら次の振りを選んで手前で動かす。
   * 当たる瞬間（秒）を返す。手前に持っていなければ null（キャラの振りに任せる）
   */
  startSlash(itemId, equip) {
    if (!this.view?.isTool || this.view.itemId !== itemId) return null;
    const list = SLASHES[itemId];
    if (!list?.length) {
      playToolAnim(this.view, equip?.type === 'thrust' ? 'thrust' : 'swing');
      return null;
    }
    const now = performance.now() / 1000;
    const prev = this.lastSlash;
    const combo = prev && prev.itemId === itemId && now - prev.at < prev.slash.keys[prev.slash.keys.length - 1].t + 0.45;
    const index = combo ? (prev.index + 1) % list.length : 0;
    const slash = list[index];
    this.lastSlash = { itemId, index, slash, at: now };
    playToolAnim(this.view, 'swing', { slash });
    return slash.contact;
  }

  /** 一人称の持ち物の動き（振る・突く・採掘・食べる・使う）。三人称の間は何もしない */
  playTool(name, options) {
    if (this.view?.isTool) playToolAnim(this.view, name, options);
  }

  /** 今、構えられる場面か */
  canUse() {
    const game = this.game;
    if (game.buildMode.active || game.driving || game.riding || game.panels.isOpen || game.mining.active) return false;
    if (game.landing?.blocksInput || game.loadGuard?.paused || game.overview?.active) return false;
    return Boolean(this.weapon());
  }

  /**
   * 普段の一人称視点が使える場面か。2026-12-16 ユーザー「一人称視点でフルプレイ可能に」: 建築・運転・乗車・採掘も一人称のまま
   * （以前はこれらの間は三人称に戻していた）。着陸の演出と工場の見渡しの間だけ三人称
   */
  canView() {
    const game = this.game;
    if (game.landing?.blocksInput || game.overview?.active) return false; // 見渡しを終えたら一人称に戻る
    return true;
  }

  /** 普段の一人称視点になっているか（構えていなくても） */
  get viewOn() {
    return this.viewFirst && this.canView();
  }

  /** カメラが目の位置にあるか（構え・一人称視点のどちらか）。画面の中央が狙う所になる */
  get eyeMode() {
    return this.active || this.viewOn;
  }

  /** 目から撃つか（一人称で銃・弓を持っている）。構えていなければ腰だめ */
  get firing() {
    return this.eyeMode && Boolean(this.weapon());
  }

  /** 一人称視点 ⇔ 三人称視点（H キー・右上の目のボタン・スマホの「視点」ボタン・パッドの十字キー） */
  toggleView(on = !this.viewFirst) {
    on = Boolean(on);
    if (on === this.viewFirst) return;
    this.viewFirst = on;
    this.game.settings?.set('firstPersonView', on);
    this.game.hud?.toast(on ? '一人称視点' : '三人称視点');
    // 建築中に切り替えたら、見下ろし（三人称）⇔ 目の高さ（一人称）も切り替える
    const build = this.game.buildMode;
    if (build?.active) {
      this.game.cameraRig.setMode(on ? 'play' : 'build');
      const pos = this.game.player.position;
      this.game.renderer.setBuildView?.(on ? null : { x: pos.x, y: this.game.playerFloor?.() ?? pos.y, z: pos.z });
      if (!on) build.focus.copyFrom(pos);
    }
    this.game.audio?.play('click');
    if (on) this.requestLock();
    else if (!this.active) this.releaseLock();
  }

  /** ズーム倍率: サイトの倍率（なければ少しだけ） */
  zoom() {
    const equip = this.weapon();
    if (!equip) return 1;
    if (!equip.gunClass) return NO_SIGHT_ZOOM;
    if (!equip.zoom) return OPEN_SIGHT_ZOOM; // サイト枠が空＝アイアンサイト
    if (equip.sightType === 'scope') return Math.max(1, equip.zoom);
    return Math.max(OPEN_SIGHT_ZOOM, equip.zoom);
  }

  /** 今の寄り（覗いている度合いで） */
  currentZoom() {
    const equip = this.weapon();
    if (!equip?.gunClass) return this.zoom();
    return 1 + (this.zoom() - 1) * this.ads;
  }

  /** カメラの寄り。スコープはレンズの中だけ拡大するので、画面全体はほとんど寄らない */
  cameraZoom() {
    const equip = this.weapon();
    if (equip?.sightType === 'scope') return 1 + 0.1 * this.ads;
    return this.currentZoom();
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
      this.game.hud.toast('構えられるのは銃と弓です', 'warn');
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
      // 一人称視点でカーソルが外れているとき（Esc・画面を開いた後）: 画面の左クリックはカーソルを固定し直すだけ（そのクリックでは何もしない）
      if (pressed(1) && event.target === canvas && this.eyeMode && !this.game.touch?.enabled && document.pointerLockElement !== canvas && this.lockAvailable !== false) {
        this.requestLock();
        this.swallowUp = true;
        event.stopImmediatePropagation();
        return;
      }
      if (released(1) && this.swallowUp) {
        this.swallowUp = false;
        event.stopImmediatePropagation();
        return;
      }
      if (pressed(2) && onCanvas && this.canUse()) {
        this.setHeld('mouse', true);
        this.requestLock();
      }
      if (released(2)) this.setHeld('mouse', false);
      if (pressed(1) && onCanvas && this.firing) {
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
      if (event.pointerType !== 'mouse' || !this.eyeMode) return;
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
    // Alt: 一人称視点のまま、カーソルを出して画面のボタン（建築メニューなど）を押す。画面をクリックすると視点の操作に戻る
    window.addEventListener('keydown', (event) => {
      if (event.key !== 'Alt' || !this.eyeMode || document.pointerLockElement !== canvas) return;
      event.preventDefault();
      this.releaseLock();
    });
    document.addEventListener('pointerlockchange', () => {
      this.lockChangedAt = performance.now();
      // Esc などで外れたら、切り替えで構えていたときは構えを解く
      if (document.pointerLockElement !== canvas && this.toggled && !this.game.touch?.enabled) this.toggled = false;
      // 一人称視点のままカーソルが外れたら、戻し方を一度だけ知らせる
      if (document.pointerLockElement !== canvas && this.viewOn && inputMode() === 'kb' && !this.lockHinted) {
        this.lockHinted = true;
        this.game.hud?.toast('画面をクリックすると、マウスで視点を動かす操作に戻ります');
      }
    });
  }

  requestLock() {
    const canvas = this.game.canvas;
    if (this.game.touch?.enabled || document.pointerLockElement === canvas) return;
    try {
      const result = canvas.requestPointerLock?.();
      result?.then?.(() => { this.lockAvailable = true; }, () => { this.lockAvailable = false; });
    } catch { this.lockAvailable = false; /* 使えないブラウザはロックなし（押している間のマウスの動きで回す） */ }
  }

  releaseLock() {
    if (document.pointerLockElement === this.game.canvas) document.exitPointerLock?.();
  }

  /** 倍率が高いほど回りを遅くする（覗いたときに照準がぶれない） */
  zoomSensitivityDivisor() {
    return Math.max(1, this.currentZoom() * 0.85);
  }

  /** 視点を回す。yaw は右回りが +、pitch は上が +（ラジアン） */
  look(yaw, pitch) {
    if (!this.eyeMode) return;
    const rig = this.game.cameraRig;
    rig.camera.alpha -= yaw;
    rig.directionIndex = Math.round(rig.yaw / (Math.PI / 2));
    this.pitch = Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, this.pitch + pitch));
    // 武器は少し遅れてついてくる
    this.sway.x = Math.max(-0.05, Math.min(0.05, this.sway.x - yaw * 0.35));
    this.sway.y = Math.max(-0.05, Math.min(0.05, this.sway.y - pitch * 0.35));
  }

  /** マウスのドラッグ（px。カーソルを固定できないときの一人称視点） */
  lookMousePixels(dx, dy) {
    const settings = this.game.settings;
    const scale = (MOUSE_RAD_PER_PX * (settings.get('cameraSensitivity') ?? 1)) / this.zoomSensitivityDivisor();
    const flipX = settings.get('invertX') ? -1 : 1;
    const flipY = settings.get('invertY') ? -1 : 1;
    this.look(dx * scale * flipX, -dy * scale * flipY);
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
    const game = this.game;
    // 乗り物・列車に乗っている間は運転席・客席の目の高さ（2026-12-16）
    const seat = this.seatPose();
    if (seat) {
      const fx = Math.sin(seat.heading);
      const fz = Math.cos(seat.heading);
      return new Vector3(seat.x + fx * seat.forward, seat.y + seat.height, seat.z + fz * seat.forward);
    }
    const position = game.player.position;
    const sink = game.player.swimming ? 1.05 : this.motion.sink;
    return new Vector3(position.x, position.y + EYE_HEIGHT - sink + this.motion.bob(this.bobTime), position.z);
  }

  /**
   * 一人称の間、画面の点（CSS px）を通る目からの線。三人称なら null（ふつうのカメラで選ぶ）。
   * worldRenderer の地面・物の選択がこれを使う（カメラはフレームの途中で三人称の値に戻っていることがあるため）
   */
  screenRay(x, y) {
    if (!this.eyeMode || this.blend < 0.5) return null;
    const game = this.game;
    const rig = game.cameraRig;
    const w = game.canvas.clientWidth || 1;
    const h = game.canvas.clientHeight || 1;
    const aspect = w / h;
    const tanV = rig.fpHalfHeight(aspect);
    const forward = this.direction();
    const levelRight = Vector3.Cross(Vector3.Up(), forward).normalize();
    const levelUp = Vector3.Cross(forward, levelRight).normalize();
    // スライディングで傾いている間は、画面の右と上も同じだけ傾ける
    const cos = Math.cos(rig.roll);
    const sin = Math.sin(rig.roll);
    const right = levelRight.scale(cos).subtract(levelUp.scale(sin));
    const up = levelUp.scale(cos).add(levelRight.scale(sin));
    const nx = (x / w) * 2 - 1;
    const ny = 1 - (y / h) * 2;
    const dir = forward.add(right.scale(nx * tanV * aspect)).add(up.scale(ny * tanV)).normalize();
    return new BABYLON.Ray(this.eye(), dir, 1000);
  }

  /** 乗っている乗り物・列車の席（位置・向き・目の高さ・前へのずれ）。乗っていなければ null */
  seatPose() {
    const game = this.game;
    if (game.driving) {
      const v = game.vehicles.vehicles.get(game.driving);
      if (!v) return null;
      const spec = game.data.config.vehicles?.[v.type] ?? {};
      return { x: v.x, y: v.y ?? 0, z: v.z, heading: v.heading ?? 0, height: 1.45, forward: (spec.length ?? 2) * 0.18 };
    }
    if (game.riding) {
      const train = game.rail.trains.get(game.riding);
      if (!train) return null;
      const pose = game.ridePose(train);
      return { x: pose.x, y: pose.y ?? 0, z: pose.z, heading: pose.heading ?? 0, height: 1.7, forward: 0 };
    }
    return null;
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
  spreadDirection(degrees, center = null) {
    const off = this.spreadOffset(degrees);
    return this.direction(off.yaw + (center?.yaw ?? 0), off.pitch + (center?.pitch ?? 0));
  }

  /** ばらつきの円錐の中のずれ { yaw, pitch }（ショットガンの粒を、ずれた中心の周りに散らすため） */
  spreadOffset(degrees) {
    if (!degrees) return { yaw: 0, pitch: 0 };
    const r = ((degrees * Math.PI) / 180) * Math.sqrt(Math.random());
    const a = Math.random() * Math.PI * 2;
    return { yaw: Math.cos(a) * r, pitch: Math.sin(a) * r };
  }

  /**
   * 目から dir へ range まで撃つ。地形に当たったらそこで止まる。標的（球）に当たれば一番近いものを返す。
   * @returns {{ target: object|null, point: {x,y,z} }}
   */
  hitScan(dir, range, targets) {
    const origin = this.eye();
    let maxT = range;
    const { cave, field } = this.game.caveExplorer;
    const heightAt = this.game.cameraRig.heightAt;
    if (cave) maxT = field.clearDistance(origin, dir, range); // 洞窟の中は、壁・天井・床で止まる
    else if (heightAt) {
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

  /** 撃ったとき: 反動（視点が上がって左右にぶれる。自動では戻さず、自分で照準を下げて抑える）と銃口の光、撃つたびの操作 */
  kick(equip) {
    const deg = Math.PI / 180;
    const vertical = equip?.recoil?.vertical ?? (equip?.type === 'bow' ? 0.3 : 1);
    const horizontal = equip?.recoil?.horizontal ?? 10; // 縦の何％ぶん横へぶれるか
    const up = vertical * deg;
    this.pitch = Math.min(PITCH_LIMIT, this.pitch + up);
    this.game.cameraRig.camera.alpha -= (Math.random() * 2 - 1) * up * (horizontal / 100);
    this.kickAmount = Math.min(1, this.kickAmount + Math.min(1, 0.25 + vertical * 0.18));
    if (equip?.gunClass) this.cycle = { equip, start: performance.now() };
    const flashScale = equip?.flashScale ?? 1;
    if (this.view?.flash && equip?.type !== 'bow' && flashScale > 0.05) {
      const view = this.view;
      view.flash.setEnabled(true);
      view.flash.rotation.z = Math.random() * Math.PI * 2;
      view.flash.scaling.setAll(flashScale * (0.85 + Math.random() * 0.3));
      // パックのマズルフラッシュ（4×4 コマ）: 撃つたびに別の行のコマを出す
      if (view.flashTextures?.length) {
        const row = Math.floor(Math.random() * 4) * 0.25;
        for (const tex of view.flashTextures) tex.vOffset = row;
      }
      this.flashTime = view.flashSeconds ?? 0.05;
    }
    // 撃つたびに引き金・撃鉄、リボルバーはシリンダーが1つ回る
    if (this.view?.isGun) {
      this.view.fireAt = performance.now();
      if (this.view.spin) this.view.spin.turns += 1;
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
    // ボタンの点灯（右上の目・スマホの視点）
    if (this.viewShown !== this.viewFirst) {
      this.viewShown = this.viewFirst;
      game.hud?.viewButton?.classList.toggle('is-active', this.viewFirst);
      game.touch?.setViewActive?.(this.viewFirst);
    }
    // 一人称視点（構えとは別）に入る・出る
    const eye = this.eyeMode;
    if (eye !== this.eyeWas) {
      this.eyeWas = eye;
      if (eye && this.blend <= 0) this.pitch = -0.04; // 見下ろしから入るときはほぼ水平
      document.body.classList.toggle('is-fps', eye);
      document.body.classList.toggle('is-fp-view', eye && !this.active);
      if (!eye) this.releaseLock();
    }
    if (eye) document.body.classList.toggle('is-fp-view', !this.active);
    // 画面（パネル）を開いたらカーソルを放す（閉じた後は画面をクリックで視点に戻る）
    if (eye && (game.panels.isOpen || game.loadGuard?.paused)) this.releaseLock();

    // カメラの切り替え（0.18 秒ほど。アタッチメントの「構える速さ」で速くなる）
    const speed = (deltaSeconds / 0.18) * Math.max(0.3, this.weapon()?.raiseSpeed ?? 1);
    this.blend = eye ? Math.min(1, this.blend + speed) : Math.max(0, this.blend - speed);
    const rig = game.cameraRig;
    rig.fpBlend = this.blend;
    if (game.player.horizontalSpeed > 0.3 && game.player.onGround) this.bobTime += deltaSeconds * 9; // 足どり（手とカメラで同じ拍を使う）
    this.motion.update(deltaSeconds, this.active || Boolean(this.seatPose()));
    rig.fpFovExtra = this.motion.fovExtra;
    rig.fpRoll = this.motion.roll;
    if (this.blend > 0) {
      rig.fpEye = this.eye();
      rig.fpPitch = this.pitch;
      if (this.active) rig.fpZoom = this.cameraZoom();
      else if (eye) rig.fpZoom = 1 + ((rig.fpZoom ?? 1) - 1) * Math.exp(-deltaSeconds * 14); // 構えを解いたら元の画角へ
    }

    // キャラは一人称の間は消す（カメラが頭の中に入るため）。乗り物などで消しているときは触らない
    const hideBody = this.blend > 0.55;
    // 着陸シーンでポッドの中にいる間は、表示に戻さない（2026-12-17 降りてくる前からキャラが外に立っていた）
    if (hideBody !== this.bodyHidden && !game.landing?.hidesPlayer) {
      this.bodyHidden = hideBody;
      if (!game.driving && !game.riding) game.playerModel.root.setEnabled(!hideBody);
    }
    // 乗り物から降りた・建築を抜けたときに戻されたキャラも、一人称の間は隠したまま
    if (hideBody && !game.driving && !game.riding && game.playerModel.root.isEnabled()) game.playerModel.root.setEnabled(false);
    if (eye) this.updateFullPlay(deltaSeconds);

    if (!this.active) this.ads = 0;
    if (this.active) {
      // 構えている間の歩く速さ（アンダーバレルの「ADS中の移動速度」を掛ける）
      game.player.speedScale = game.gunMelee.charge ? 1 : AIM_WALK_SCALE * (this.weapon()?.adsMoveSpeed ?? 1);
      // キャラはカメラの向きを向く。照準はマウスの代わりに画面の中央
      game.player.faceTowards(rig.yaw + Math.PI, 0.3);
      if (!game.touch?.enabled) game.mousePoint = { x: game.canvas.clientWidth / 2, y: game.canvas.clientHeight / 2 };
    } else if (eye) {
      // 一人称視点: キャラはカメラの向きを向き、画面の中央が狙う所
      game.player.faceTowards(rig.yaw + Math.PI, 0.3);
      if (!game.touch?.enabled) game.mousePoint = { x: game.canvas.clientWidth / 2, y: game.canvas.clientHeight / 2 };
    }
    this.updateView(deltaSeconds);
    this.updateCrosshair(deltaSeconds);
    this.updateSight();
  }

  /**
   * 一人称のまま運転・乗車・採掘・建築するとき（2026-12-16）
   * - 運転・乗車: 乗り物が曲がった分だけ視点も回す（見回した向きはそのまま）
   * - 採掘: カーソルを放して採掘の画面を押せるようにし、掘っている物の方を向く
   * - 建築: 視点が動いたら、画面の中央の置き場所を更新する
   */
  updateFullPlay(deltaSeconds) {
    const game = this.game;
    const rig = game.cameraRig;
    const seat = this.seatPose();
    if (seat) {
      if (this.seatHeading !== undefined && this.seatHeading !== null) {
        const turn = Math.atan2(Math.sin(seat.heading - this.seatHeading), Math.cos(seat.heading - this.seatHeading));
        rig.camera.alpha -= turn;
      } else {
        // 乗った瞬間は前を向く
        rig.camera.alpha -= Math.atan2(Math.sin(seat.heading - rig.yaw), Math.cos(seat.heading - rig.yaw));
      }
      this.seatHeading = seat.heading;
    } else this.seatHeading = null;
    if (game.mining.active) {
      if (!this.miningWas) {
        this.miningWas = true;
        this.releaseLock();
      }
      const node = game.mining.node;
      const p = game.player.position;
      if (node && Number.isFinite(node.x)) {
        const half = node.tree ? 0.5 : 1; // 鉱床は2マス、木は1マス（main.startMining と同じ）
        const cx = node.x + half;
        const cz = node.z + half;
        const want = Math.atan2(cx - p.x, cz - p.z);
        const diff = Math.atan2(Math.sin(want - rig.yaw), Math.cos(want - rig.yaw));
        rig.camera.alpha -= diff * (1 - Math.exp(-deltaSeconds * 6));
        this.pitch += (-0.35 - this.pitch) * (1 - Math.exp(-deltaSeconds * 6));
      }
    } else this.miningWas = false;
    if (game.buildMode.active && !game.panels.isOpen) {
      const key = `${rig.yaw.toFixed(3)}|${this.pitch.toFixed(3)}|${game.player.position.x.toFixed(2)}|${game.player.position.z.toFixed(2)}|${game.player.position.y.toFixed(2)}`;
      if (key !== this.buildViewKey) {
        this.buildViewKey = key;
        game.buildMode.onPointerMove({ x: game.canvas.clientWidth / 2, y: game.canvas.clientHeight / 2 });
      }
      if (!this.buildHinted && !game.touch?.enabled) {
        this.buildHinted = true;
        game.hud?.toast('一人称の建築: 画面の中央に置きます。メニューを押すときは Alt でカーソルを出します', 'info');
      }
    }
  }

  enter() {
    const game = this.game;
    this.active = true;
    // 三人称の見下ろしから入るときは、ほぼ水平を向く（少しだけ下）
    if (this.blend <= 0) this.pitch = -0.04;
    game.aimHold = null;
    game.renderer.effects.showAim(null);
    document.body.classList.add('is-aiming');
    game.audio?.play('click');
    game.player.speedScale = AIM_WALK_SCALE;
    game.hud?.renderHotbar?.();
  }

  exit() {
    const game = this.game;
    this.active = false;
    if (!this.viewOn) this.releaseLock(); // 一人称視点のままなら、マウスの視点はそのまま
    if (game.action?.pointerId === 'fp' && !this.firing) game.action = null;
    document.body.classList.remove('is-aiming');
    game.player.speedScale = 1;
    game.hud?.renderHotbar?.();
  }

  /* ---------------- 手前の腕と武器 ---------------- */

  buildView(weaponId, key) {
    this.disposeView();
    if (weaponId === 'bow' || !this.game.data.items.get(weaponId)?.equip?.gunClass) this.buildBowView(weaponId);
    else this.buildGunView(weaponId);
    if (this.view) this.view.key = key;
  }

  /** ビューモデルの共通の仕上げ: 手前のグループで描く。影・選択・視錐台の外し判定は使わない */
  finishView(root) {
    for (const mesh of root.getChildMeshes(false)) {
      mesh.renderingGroupId = VIEW_GROUP;
      mesh.isPickable = false;
      mesh.alwaysSelectAsActiveMesh = true;
      mesh.receiveShadows = false;
    }
  }

  /**
   * 銃（2026-12-10 銃とサイトの置き換え）: キャラが持つのと同じモデル（weaponModels、GLB＋付けたアタッチメント）を手前に出す。
   * 右手は握り、左手は装填の動き（fpGunAnim）に合わせて先台・マガジン・ボルト・ポンプなどへ動く。
   * 動く部品（マガジン・ボルト・スライド・ポンプ・中折れの銃身）はその点に置いた支点（pivot）へ付け替えて、銃の座標で動かす。
   */
  buildGunView(weaponId) {
    const game = this.game;
    const scene = game.scene;
    const camera = game.cameraRig.camera;
    const equip = this.weapon();
    const model = buildWeaponModel(game, weaponId);
    const spec = model.metadata?.weaponSpec ?? {};
    const glb = model.metadata?.gun ?? null;
    const s = (spec.scale ?? 1) * VIEW_SCALE * (spec.handgun ? 1.15 : 1);
    const gunNode = new TransformNode('fp_gun', scene);
    model.parent = gunNode;
    // 大きさ（銃の座標、m）は親を付ける前に測る
    gunNode.computeWorldMatrix(true);
    for (const node of [model, ...model.getDescendants(false)]) node.computeWorldMatrix?.(true);
    const bounds = model.getHierarchyBoundingVectors(true);
    // 付けたサイトの箱（銃の座標）。ドット・ホロは覗いたときにこの箱の中心を画面の中央に合わせ、サイトの絵の枠を箱の大きさに合わせる
    const sightNode = [model, ...model.getDescendants(false)].find((n) => n.metadata?.sightPart);
    let sightBox = null;
    if (sightNode) {
      const b = sightNode.getHierarchyBoundingVectors(true);
      sightBox = { min: b.min.clone(), max: b.max.clone(), center: b.min.add(b.max).scale(0.5) };
    }
    // 銃そのもの（付けたサイトを除く）の一番高い所。サイトの照準線は銃の上を通す（銃の部品で隠れないように）
    let gunTop = -Infinity;
    // レーザーサイトの光が出る所（部品の前の端の中心、銃の座標）
    const laserNode = equip?.laser ? [model, ...model.getDescendants(false)].find((n) => n.metadata?.sidePart) : null;
    let laserAt = null;
    if (laserNode) {
      const b = laserNode.getHierarchyBoundingVectors(true);
      laserAt = new Vector3((b.min.x + b.max.x) / 2, (b.min.y + b.max.y) / 2, b.max.z);
    }
    const sightMeshes = new Set(sightNode ? [sightNode, ...sightNode.getDescendants(false)] : []);
    for (const mesh of model.getChildMeshes(false)) {
      if (sightMeshes.has(mesh) || !mesh.isEnabled() || !mesh.getTotalVertices?.()) continue;
      mesh.computeWorldMatrix(true);
      gunTop = Math.max(gunTop, mesh.getBoundingInfo().boundingBox.maximumWorld.y);
      // ベルト給弾の銃: 機関部の真上に出ている弾は、覗いたときに照準の前をふさぐので隠す（横から入るベルトは残す）
      if (equip?.reloadStyle === 'belt' && /Ammo_Visible/.test(mesh.name) && Math.abs(mesh.getBoundingInfo().boundingBox.centerWorld.x) < 0.02) mesh.isVisible = false;
    }
    const P = (a, fallback) => {
      const v = a ?? fallback;
      return new Vector3(v[0], v[1], v[2]);
    };
    const points = {
      grip: P(spec.grip, [0, 0, 0]),
      fore: P(spec.fore, [0, 0.05, 0.2]),
      mag: P(spec.mag, [0, -0.04, 0.06]),
      bolt: P(spec.bolt, [0.03, 0.06, 0]),
      rail: P(spec.rail, [0, 0.08, 0.1]),
      muzzle: P(spec.muzzle, [0, 0.08, 0.5]),
    };
    points.hinge = glb?.points?.hinge?.clone() ?? points.bolt.clone();
    points.eject = points.bolt.clone(); // 排莢口
    // 動く部品: 付け替えると骨（スキン）の付いたモデルが崩れるので、元の親のまま「銃の座標での動き」を親の座標へ直して掛ける
    //   新しいローカル = 元のローカル × C × D × C⁻¹（C = 親 → 銃の座標、D = 銃の座標での動き）
    const pivots = {};
    const toGunSpace = BABYLON.Matrix.Invert(model.getWorldMatrix());
    const pivotFor = (name, nodes, at) => {
      const list = [nodes].flat().filter(Boolean);
      if (!list.length) return;
      const entries = list.map((node) => {
        const parent = node.parent;
        const C = parent ? parent.getWorldMatrix().multiply(toGunSpace) : toGunSpace.clone();
        const rest = BABYLON.Matrix.Compose(node.scaling.clone(), node.rotationQuaternion?.clone() ?? Quaternion.FromEulerVector(node.rotation), node.position.clone());
        if (!node.rotationQuaternion) node.rotationQuaternion = new Quaternion();
        return { node, C, Cinv: BABYLON.Matrix.Invert(C), rest };
      });
      pivots[name] = { at: at.clone(), entries };
    };
    // パックの銃の動く部品（2026-12-16 銃の全面入替）。部品の原点が回る所（撃鉄・引き金・シリンダー）。
    // レバー・上蓋は箱の前の端を支点にする（原点が真ん中にある物があるため）
    const parts = glb?.parts ?? {};
    const gunPos = (node) => {
      node.computeWorldMatrix(true);
      return Vector3.TransformCoordinates(node.getAbsolutePosition(), toGunSpace);
    };
    const gunBox = (node) => {
      let min = new Vector3(Infinity, Infinity, Infinity);
      let max = new Vector3(-Infinity, -Infinity, -Infinity);
      for (const mesh of [node, ...node.getDescendants(false)]) {
        if (!mesh.getTotalVertices?.()) continue;
        mesh.computeWorldMatrix(true);
        for (const c of mesh.getBoundingInfo().boundingBox.vectorsWorld) {
          const v = Vector3.TransformCoordinates(c, toGunSpace);
          min = Vector3.Minimize(min, v);
          max = Vector3.Maximize(max, v);
        }
      }
      return Number.isFinite(min.x) ? { min, max } : null;
    };
    if (parts.mag) pivotFor('mag', parts.mag, P(spec.mag, [0, -0.04, 0.06]));
    for (const key of ['bolt', 'slide', 'pump', 'barrel', 'hammer', 'trigger']) if (parts[key]) pivotFor(key, parts[key], key === 'barrel' && glb?.points?.hinge ? glb.points.hinge : gunPos(parts[key]));
    // レバーアクションの撃鉄は、部品の原点が真ん中にある。根元で回さないと、起こしたとき前の角が照準の前に出る
    if (parts.hammer && equip?.leverAction) {
      const b = gunBox(parts.hammer);
      if (b) pivotFor('hammer', parts.hammer, new Vector3(gunPos(parts.hammer).x, b.min.y + 0.002, (b.min.z + b.max.z) / 2));
    }
    for (const key of ['lever', 'cover']) {
      const box = parts[key] && gunBox(parts[key]);
      if (box) pivotFor(key, parts[key], new Vector3((box.min.x + box.max.x) / 2, key === 'lever' ? box.max.y : (box.min.y + box.max.y) / 2, box.max.z));
    }
    if (parts.clip) pivotFor('clip', parts.clip, gunPos(parts.clip));
    let spin = null;
    if (parts.cylinder) {
      // リボルバー: 振り出し（クレーンの軸の周り）と、撃つたび・込めるたびに1つ回る（シリンダーの軸の周り）
      pivotFor('swing', [parts.crane, parts.cylinder], gunPos(parts.crane ?? parts.cylinder));
      spin = { node: parts.cylinder, at: gunPos(parts.cylinder), turns: 0, angle: 0, chambers: Math.max(5, equip?.magazine ?? 6) };
    }
    /** 部品の頂点のうち score が一番大きい所（銃の座標）。つまむ所・握る所を部品の形から決める */
    const tipOf = (node, score) => {
      let best = null;
      let bestScore = -Infinity;
      for (const mesh of [node, ...node.getDescendants(false)]) {
        const data = mesh.getTotalVertices?.() ? mesh.getVerticesData('position') : null;
        if (!data) continue;
        const M = mesh.computeWorldMatrix(true).multiply(toGunSpace);
        for (let i = 0; i < data.length; i += 3) {
          const v = Vector3.TransformCoordinates(new Vector3(data[i], data[i + 1], data[i + 2]), M);
          const n = score(v);
          if (n > bestScore) { bestScore = n; best = v; }
        }
      }
      return best;
    };
    if (parts.bolt) points.knob = tipOf(parts.bolt, equip?.boltAction ? (v) => v.x : (v) => Math.abs(v.x) - v.z * 0.05);
    if (parts.slide) {
      const box = gunBox(parts.slide);
      points.slide = new Vector3((box.min.x + box.max.x) / 2, box.max.y - 0.012, box.min.z + 0.03);
    }
    if (parts.hammer) points.hammer = tipOf(parts.hammer, (v) => v.y - v.z);
    if (parts.cylinder) {
      const box = gunBox(parts.cylinder);
      points.cylinder = box.min.add(box.max).scale(0.5);
      points.chamber = new Vector3(points.cylinder.x, points.cylinder.y + 0.012, box.min.z);
    }
    if (parts.cover) {
      const box = gunBox(parts.cover);
      points.cover = new Vector3((box.min.x + box.max.x) / 2, box.max.y, box.min.z + 0.03);
      points.feed = new Vector3((box.min.x + box.max.x) / 2, box.min.y + 0.01, (box.min.z + box.max.z) / 2);
    }
    if (parts.clip) {
      const box = gunBox(parts.clip);
      points.clip = new Vector3((box.min.x + box.max.x) / 2, box.max.y, (box.min.z + box.max.z) / 2);
    }
    if (parts.lever) {
      const box = gunBox(parts.lever);
      points.lever = new Vector3((box.min.x + box.max.x) / 2, box.min.y + 0.02, (box.min.z + box.max.z) / 2);
    }
    if (parts.mag) {
      const box = gunBox(parts.mag);
      points.magLow = new Vector3((box.min.x + box.max.x) / 2, box.min.y, (box.min.z + box.max.z) / 2);
    } else points.magLow = points.mag.add(new Vector3(0, spec.handgun ? -0.1 : -0.12, 0));
    // チューブの装填口: 引き金の前の、機関部の下
    const under = (z) => {
      const y = glb?.profile?.bottom(z - 0.01, z + 0.01);
      return Number.isFinite(y) ? y : 0;
    };
    if (/^tube_/.test(equip?.reloadStyle ?? '')) points.port = new Vector3(0, under(0.12), 0.12);
    // マシンピストルの左手は、握りではなく前側を下から支える（仕様 #748）。前が短いので引き金の前〜銃口の間
    const foreGripHandgun = equip?.gunClass === 'mp';
    if (foreGripHandgun) {
      // マガジンが前にある銃は、その前を支える
      const magFront = parts.mag ? gunBox(parts.mag).max.z : 0;
      const z = Math.min(points.muzzle.z - 0.02, Math.max(points.muzzle.z * 0.62, magFront + 0.03));
      points.fore = new Vector3(0, under(z), z);
    }
    // 支える所のすぐ前にマガジンがある銃（PPSh-41）も、指先がマガジンに刺さらないよう右へ回す
    const magAt = parts.mag ? gunBox(parts.mag).min.z - points.fore.z : Infinity;
    const magAhead = magAt > -0.02 && magAt < 0.14;
    gunNode.scaling.setAll(s);
    const root = new TransformNode('fp_view', scene);
    root.parent = camera;
    const holder = new TransformNode('fp_weapon', scene);
    holder.parent = root;
    gunNode.parent = holder;
    // 銃口と光
    const muzzle = new TransformNode('fp_muzzle', scene);
    muzzle.parent = gunNode;
    muzzle.position.copyFrom(points.muzzle);
    // マズルフラッシュ: パックの炎（銃ごと・消音器なら小さい物）。読み込み前は光る板
    const lib = partLibrary(game);
    const info = glb?.info ?? null;
    const flashId = equip?.suppressed || equip?.quiet ? 'mf_suppressed_subsonic' : info?.flash;
    const flash = new TransformNode('fp_flash', scene);
    flash.parent = muzzle;
    let flashTextures = [];
    let flashSeconds = 0.05;
    const flashModel = flashId ? lib.instantiate('flash', flashId, 'fp_flash') : null;
    if (flashModel) {
      flashModel.parent = flash;
      flashModel.rotation.x = Math.PI / 2; // 炎は +Y 向きに作ってある → 銃口の向き（+Z）へ
      const mats = new Set(flashModel.getChildMeshes(false).map((m) => m.material).filter(Boolean));
      for (const mat of mats) {
        for (const tex of [mat.albedoTexture, mat.emissiveTexture, mat.diffuseTexture, mat.opacityTexture]) if (tex && !flashTextures.includes(tex)) flashTextures.push(tex);
        mat.disableLighting = true;
      }
      flashSeconds = Math.max(0.03, (game.gunModels?.manifest?.flashes?.[flashId]?.decayMs ?? 45) / 1000);
    } else {
      const plane = MeshBuilder.CreatePlane('fp_flash_plane', { size: 0.16 / s }, scene);
      plane.material = emissive(scene, 'fp_flash_mat', '#ffd27a');
      plane.parent = flash;
      plane.position.z = 0.03 / s;
    }
    flash.setEnabled(false);
    // フラッシュライト（アンダーバレル）: 銃口の向きを照らす
    let light = null;
    if (equip?.light) {
      light = new BABYLON.SpotLight('fp_gun_light', Vector3.Zero(), new Vector3(0, 0, 1), 0.6, 6, scene);
      light.parent = muzzle;
      light.intensity = 1.6;
      light.range = 30;
      light.diffuse = new Color3(1, 0.96, 0.88);
    }
    // 替えのマガジン（部品が分かれていない銃は、抜く・差す物をこれで見せる）と、手に持つ1発
    const handgun = Boolean(spec.handgun);
    const twoHandGrip = handgun && !foreGripHandgun; // 左手を右手に添える（拳銃・リボルバー）
    const leftHold = LEFT_HOLDS[twoHandGrip ? 'handgun' : POST_GRIP.has(weaponId) ? 'post' : foreGripHandgun || magAhead ? 'short' : 'fore'];
    const dark = material(scene, 'fp_mag_mat', '#2a2d30', 0.2);
    const magSize = handgun ? { width: 0.022, height: 0.1, depth: 0.03 }
      : equip?.reloadStyle === 'belt' ? { width: 0.09, height: 0.11, depth: 0.12 } : { width: 0.03, height: 0.15, depth: 0.07 };
    const proxyMag = MeshBuilder.CreateBox('fp_proxy_mag', magSize, scene);
    proxyMag.material = dark;
    proxyMag.parent = gunNode;
    proxyMag.setPivotPoint(new Vector3(0, magSize.height / 2, 0));
    proxyMag.setEnabled(false);
    const oldProxy = proxyMag.clone('fp_proxy_mag_old');
    oldProxy.parent = gunNode;
    oldProxy.setEnabled(false);
    const shell = equip?.ammo === 'ammo_shotgun';
    const roundMat = material(scene, 'fp_round_mat', shell ? '#a8322b' : '#c9a04a', 0.5);
    /** 弾を1発作る。その銃の弾のモデル（パック）、読み込み前は円柱 */
    const makeRound = (name) => {
      const mesh = MeshBuilder.CreateCylinder(name, { height: shell ? 0.065 : 0.045, diameter: shell ? 0.022 : 0.011, tessellation: 8 }, scene);
      mesh.material = roundMat;
      mesh.rotation.x = Math.PI / 2;
      const inner = info?.caliber ? lib.instantiate('ammo', `ammo_${info.caliber}`, `${name}_model`) : null;
      if (inner) {
        mesh.isVisible = false;
        inner.parent = mesh;
        inner.rotation.x = -Math.PI / 2;
      }
      return { mesh, inner };
    };
    // 手に持つ1発（込める手で持つ）
    const round = makeRound('fp_round');
    const roundR = makeRound('fp_round_r');
    for (const r of [round, roundR]) {
      r.inner?.scaling.setAll(s * 1.3);
      r.mesh.setEnabled(false);
    }
    // 弾薬ベルト（ベルト給弾の装填でカバーを開けている間だけ見せる）
    let belt = null;
    if (points.feed) {
      belt = new TransformNode('fp_belt', scene);
      belt.parent = gunNode;
      for (let i = 0; i < 8; i += 1) {
        const link = makeRound(`fp_belt_${i}`);
        link.mesh.parent = belt;
        link.mesh.position.set(-0.017 * i, -0.0006 * i * i, 0);
      }
      belt.setEnabled(false);
    }
    // 出てくる空薬莢
    const casing = MeshBuilder.CreateCylinder('fp_casing', { height: shell ? 0.06 : 0.035, diameter: shell ? 0.02 : 0.01, tessellation: 6 }, scene);
    casing.material = material(scene, 'fp_casing_mat', shell ? '#a8322b' : '#d4ab52', 0.5);
    casing.parent = holder;
    casing.setEnabled(false);
    // 腕と手袋の手（2026-12-16 作り直し: 骨入りの1枚の曲面。指を曲げて握る。render/fpArms.js）
    const a = VIEW_SCALE;
    const right = new FpArm(scene, 'fp_r_arm', 1, holder, a);
    const left = new FpArm(scene, 'fp_l_arm', -1, holder, a);
    right.blendShape(HAND_SHAPES.pistolGrip, 0, 0);
    left.blendShape(HAND_SHAPES.foreGrip, 0, 0);
    for (const [r, arm] of [[round, left], [roundR, right]]) {
      r.mesh.attachToBone(arm.bones[arm.index.Index2], arm.mesh);
      r.mesh.position.set(0.0, -0.012, 0.0);
    }
    // 肩はホルダーの座標で決めておく（手の初めの位置から）。手が動いても肩は動かない
    const toHolder = (p) => p.scale(s);
    right.shoulder = toHolder(points.grip).add(new Vector3(0.16 * a, -0.52 * a, -0.06 * a));
    left.shoulder = toHolder(points.fore).add(new Vector3(-0.16 * a, -0.52 * a, -0.2 * a));
    if (twoHandGrip) left.shoulder = toHolder(points.grip).add(new Vector3(-0.2 * a, -0.5 * a, -0.08 * a));
    // 覗くサイト（レティクルはサイトの中に映す。部品の箱は隠す）
    // 元から載っているスコープの箱（銃の座標）。サイトを付けていないときはこれを覗く
    let builtInScopeBox = null;
    if (glb?.scopeNodes?.length) {
      const toGun = BABYLON.Matrix.Invert(model.getWorldMatrix());
      let min = new Vector3(Infinity, Infinity, Infinity);
      let max = new Vector3(-Infinity, -Infinity, -Infinity);
      for (const node of glb.scopeNodes) {
        for (const mesh of [node, ...node.getDescendants(false)]) {
          if (!mesh.getTotalVertices?.()) continue; // 部品の節（メッシュは子）
          mesh.computeWorldMatrix(true);
          for (const c of mesh.getBoundingInfo().boundingBox.vectorsWorld) {
            const p = Vector3.TransformCoordinates(c, toGun);
            min = Vector3.Minimize(min, p);
            max = Vector3.Maximize(max, p);
          }
        }
      }
      builtInScopeBox = { min, max, center: min.add(max).scale(0.5) };
    }
    const optic = buildOptic({ scene, gunNode, equip, sightBox, points: { ...points, butt: P(spec.butt, [0, 0, -0.3]) }, handgun, gunTop, scale: s, irons: glb?.irons ?? null, profile: glb?.profile ?? null, builtInScopeBox, scopeTextureSize: game.data.config.rendering.scopeTextureSize });
    if (optic && sightNode) sightNode.setEnabled(false);
    // 照準線の低い銃（ボルトアクション・AK など）は、先台を握る左手が照星を隠さないよう、手の上端を照準線より下へ
    if (optic && !handgun && optic.type === 'iron') {
      const lineAt = optic.eye.y + Math.tan(optic.pitch ?? 0) * (points.fore.z - optic.eye.z);
      const handTop = (0.0175 * a) / s;
      const over = points.fore.y + handTop - (lineAt - 0.015);
      if (over > 0) points.fore.y -= over;
    }
    this.finishView(root);
    this.view = {
      optic,
      root, holder, gunNode, model, weaponId, muzzle, flash, isBow: false, isGun: true, handgun, s, sightBox, sightNode,
      topY: bounds.max.y, backZ: bounds.min.z, points, pivots, proxyMag, oldProxy, round: round.mesh, roundR: roundR.mesh, belt, casing, right, left, twoHandGrip, leftHold,
      hasMag: Boolean(pivots.mag), leftAt: null, rightOff: new Vector3(),
      // 撃つたびに動くボルトか（チャージングハンドルは動かない）
      firesBolt: /_Bolt$/.test(parts.bolt?.metadata?.gunPartName ?? '') || /^tube_semi$/.test(equip?.reloadStyle ?? '') || (handgun && !parts.slide),
      casingLife: 0, casingVel: new Vector3(), lastEject: false,
      flashTextures, flashSeconds, spin, fireAt: -1e9, magDir: info?.reload === 'p90_top_mag' ? -1 : 1,
      scopeFire: Boolean(equip?.scopeFire), light, laserAt: laserAt ?? (equip?.laser ? points.muzzle.clone() : null), raised: false,
    };
    game.gunAudio?.prepare(equip);
  }

  /** 弓（と銃以外）: 以前の手作りのビューモデル */
  buildBowView(weaponId) {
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
    model.scaling.setAll(scale);
    model.computeWorldMatrix(true);
    const bounds = model.getHierarchyBoundingVectors(true);
    if (isBow) {
      // 寝かせて作ってある弓を立てて、弦を手前に向ける（少し右へ傾ける）
      const stand = new TransformNode('fp_bow', scene);
      stand.parent = holder;
      stand.rotation.set(0, Math.PI / 2, BOW_TILT);
      model.parent = stand;
      model.rotation.x = -Math.PI / 2;
    } else model.parent = holder;
    const v = (p) => new Vector3(p[0] * scale, p[1] * scale, p[2] * scale);
    const muzzle = new TransformNode('fp_muzzle', scene);
    muzzle.parent = holder;
    muzzle.position = isBow ? new Vector3(0, 0, 0.38 * VIEW_SCALE) : v(spec.muzzle ?? [0, 0.12, 0.4]);
    const flash = MeshBuilder.CreatePlane('fp_flash', { size: 0.16 }, scene);
    flash.material = emissive(scene, 'fp_flash_mat', '#ffd27a');
    flash.parent = muzzle;
    flash.position.z = 0.03;
    flash.setEnabled(false);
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
    }
    const rightHand = isBow ? new Vector3(0, 0, -0.12 * VIEW_SCALE) : v(spec.grip ?? [0, 0.02, -0.08]);
    // 弓の握りの中心と、握りに沿う向き（モデルの Z が弓の縦）
    const toHolder = isBow ? model.computeWorldMatrix(true).multiply(Matrix.Invert(holder.computeWorldMatrix(true))) : null;
    const leftHand = isBow ? Vector3.TransformCoordinates(new Vector3(...spec.grip), toHolder) : v(spec.fore ?? [0, 0.07, 0.12]);
    const bowUp = isBow ? Vector3.TransformNormal(Vector3.Forward(), toHolder).normalize() : null;
    if (bowUp && bowUp.y < 0) bowUp.scaleInPlace(-1);
    const bowGrip = isBow ? gripAround((BOW_GRIP_RADIUS * scale) / VIEW_SCALE) : null;
    if (arrow) arrow.position.y = leftHand.y + ARROW_REST * VIEW_SCALE; // 矢はこぶしの上に載せる
    const a = VIEW_SCALE;
    // 腕と手袋の手（2026-12-16 作り直し、render/fpArms.js）。弓は左手でこぶし握り、右手は弦に指を掛ける
    const right = new FpArm(scene, 'fp_r_arm', 1, holder, a);
    const left = new FpArm(scene, 'fp_l_arm', -1, holder, a);
    right.blendShape(isBow ? HAND_SHAPES.draw : HAND_SHAPES.pistolGrip, 0, 0);
    left.blendShape(isBow ? HAND_SHAPES.fist : HAND_SHAPES.foreGrip, 0, 0);
    right.shoulder = rightHand.add(new Vector3(0.16 * a, -0.52 * a, -0.08 * a));
    left.shoulder = leftHand.add(new Vector3(-0.15 * a, -0.52 * a, -0.16 * a)); // 弓では BOW_LEFT_SHOULDER を使う
    const rightArm = { position: new Vector3() }; // 弦を引いた分のずれ
    this.finishView(root);
    this.view = { root, holder, weaponId, muzzle, flash, arrow, rightArm, right, left, rightHand, leftHand, bowUp, bowGrip, isBow, isGun: false, topY: bounds.max.y, backZ: bounds.min.z };
  }

  disposeView() {
    if (!this.view) return;
    this.view.optic?.dispose();
    this.view.right?.skeleton?.dispose();
    this.view.left?.skeleton?.dispose();
    this.view.light?.dispose();
    if (this.view.isTool || !this.view.isGun) {
      this.view.root.dispose(false, true);
      this.view = null;
      return;
    }
    // 銃・アタッチメント・炎の材質とテクスチャは銃のモデル同士で共有（gunGlb）なので消さない。腕など、この手前の表示で作った物だけ消す
    const shared = /^(gun_mat_|arsenal_|mf_|Mat_Ammo)/;
    const own = new Set();
    for (const mesh of this.view.root.getChildMeshes(false)) if (mesh.material && !shared.test(mesh.material.name)) own.add(mesh.material);
    this.view.root.dispose(false, false);
    for (const mat of own) mat.dispose(true, true);
    this.view = null;
  }

  /** 覗く速さ（秒）: 種類ごとの仮値をアタッチメントの「エイム速度」で割る */
  adsSeconds(equip) {
    const base = ADS_SECONDS[equip?.gunClass] ?? 0.2;
    return base / Math.max(0.3, equip?.aimSpeed ?? 1);
  }

  updateView(deltaSeconds) {
    const game = this.game;
    // 建築・運転・乗車の間は手に何も持たない（2026-12-16 一人称のままの建築・運転）
    const busy = game.buildMode.active || game.driving || game.riding;
    const show = this.blend > 0.5 && !busy;
    const equip = game.mining.active ? null : this.weapon(); // 採掘中はツルハシ・斧を持つ
    const weaponId = show && equip ? game.hotbar.selectedEntry?.item : null;
    // 銃・弓以外の持ち物（剣・槍・道具・食べ物など。2026-12-16）
    const toolId = show && !equip ? this.heldToolId() : null;
    if (!weaponId && !toolId) {
      if (this.view) this.disposeView();
      this.cycle = null;
      return;
    }
    if (toolId) {
      if (!this.view?.isTool || this.view.itemId !== toolId) {
        this.disposeView();
        this.view = buildToolView(this, toolId, VIEW_SCALE);
        this.finishView(this.view.root);
      }
      const tv = this.view;
      const tt = Math.min(1, (this.blend - 0.5) / 0.5);
      const moving = game.player.horizontalSpeed > 0.3 && game.player.onGround;
      this.sway.x *= Math.exp(-deltaSeconds * 10);
      this.sway.y *= Math.exp(-deltaSeconds * 10);
      const fovT = game.cameraRig.camera.fov;
      const aspectT = game.engine.getRenderWidth() / Math.max(1, game.engine.getRenderHeight());
      const kT = (Math.tan(fovT / 2) * Math.min(1, aspectT)) / Math.tan(VIEW_FOV / 2);
      tv.root.scaling.set(kT, kT, 1);
      setArmScreenEdge(tv, aspectT);
      updateToolView(this, tv, tt * tt * (3 - 2 * tt), moving ? 1 : 0, deltaSeconds);
      return;
    }
    const key = weaponModelKey(game, weaponId);
    if (!this.view || this.view.isTool || this.view.weaponId !== weaponId || this.view.key !== key) this.buildView(weaponId, key);
    const view = this.view;
    const t = Math.min(1, (this.blend - 0.5) / 0.5);
    const ease = t * t * (3 - 2 * t);
    // 歩くと少し揺れる
    const moving = game.player.horizontalSpeed > 0.3 && game.player.onGround;
    const bob = moving ? 1 : 0;
    this.kickAmount *= Math.exp(-deltaSeconds * 14);
    this.sway.x *= Math.exp(-deltaSeconds * 10);
    this.sway.y *= Math.exp(-deltaSeconds * 10);
    // 画角（ズーム）が変わっても手前の武器の見た目の大きさは変えない: 縦横だけ tan(画角/2) の比で縮める
    // （縦長の画面は横の幅で合わせる）
    const fov = game.cameraRig.camera.fov;
    const aspect = game.engine.getRenderWidth() / Math.max(1, game.engine.getRenderHeight());
    const k = (Math.tan(fov / 2) * Math.min(1, aspect)) / Math.tan(VIEW_FOV / 2);
    view.root.scaling.set(k, k, 1);
    setArmScreenEdge(view, aspect);
    if (view.isGun) this.updateGunView(view, equip, ease, bob, deltaSeconds);
    else this.updateBowView(view, equip, ease, bob, deltaSeconds);
    if (this.flashTime > 0) {
      this.flashTime -= deltaSeconds;
      if (this.flashTime <= 0) view.flash.setEnabled(false);
    }
  }

  updateBowView(view, equip, ease, bob, deltaSeconds) {
    const game = this.game;
    const zBase = Math.max(0.22, -view.backZ + 0.08);
    const aimPos = view.isBow ? Vector3.Lerp(BOW_HOLD, BOW_DRAWN, view.charge ?? 0) : new Vector3(0.085, -view.topY - 0.06, zBase + 0.03);
    const lowPos = new Vector3(0.22, -0.34, 0.24);
    const reloading = game.reloadState ? 1 : 0;
    this.reloadLower = (this.reloadLower ?? 0) + (reloading - (this.reloadLower ?? 0)) * (1 - Math.exp(-deltaSeconds * 10));
    const pos = Vector3.Lerp(lowPos, aimPos, ease);
    pos.x += this.sway.x + Math.sin(this.bobTime) * 0.006 * bob;
    pos.y += this.sway.y + Math.abs(Math.cos(this.bobTime)) * 0.006 * bob - this.reloadLower * 0.12;
    pos.z -= this.kickAmount * 0.06;
    view.holder.position.copyFrom(pos);
    const turn = (view.charge ?? 0) * BOW_TURN;
    view.holder.rotation.set(-this.kickAmount * 0.12 + this.reloadLower * 0.5 - turn, (1 - ease) * -0.25 - turn, (1 - ease) * 0.35 + this.reloadLower * -0.4);
    if (view.arrow) {
      const action = game.action;
      const charge = action?.pointerId === 'fp' && action.equip?.type === 'bow' ? game.chargeOf(action.equip, action.startedAt) : 0;
      const hasArrow = game.creative || game.inventory.count(equip.ammo ?? 'arrow') > 0;
      view.arrow.setEnabled(hasArrow);
      view.arrow.position.z = -charge * BOW_PULL;
      view.rightArm.position.set(0, view.arrow.position.y, -charge * BOW_PULL); // 矢の端（矢筈）についていく
      view.charge = charge;
    }
    this.placeBowArms(view, deltaSeconds);
    view.root.setEnabled(true);
  }

  /** 弓（と銃以外）の腕: 弓は左手で握りを、右手で弦（矢筈）をつまむ */
  placeBowArms(view, deltaSeconds) {
    const { right, left } = view;
    if (view.isBow) {
      const clip = clipFingers('bowDraw', view.charge ?? 0, null, true); // 撮った弓を引く指の動き（あれば）
      // 細かい弦の動きはざっくり（2026-12-17 ユーザー「ざっくり誤魔化していい」）:
      // 引いていない間は右手を右下に下ろしておき、引き始めたら弦へ手を掛けて手前へ引く（両手が真ん中で重ならない）
      const drawing = (view.charge ?? 0) > 0 ? 1 : 0;
      view.reach = (view.reach ?? 0) + (drawing - (view.reach ?? 0)) * (1 - Math.exp(-deltaSeconds * 14));
      const reach = view.reach * view.reach * (3 - 2 * view.reach);
      const atString = view.rightHand.add(view.rightArm.position);
      const rest = new Vector3(0.15, -0.2, -0.16);
      right.blendShape(reach > 0.5 ? (clip?.R ?? HAND_SHAPES.draw) : HAND_SHAPES.relaxed, deltaSeconds);
      // 右手は甲を右上に向け、人差し・中・薬指を弦に掛ける（曲げた指の内側を矢筈に合わせる）
      // 肩は弓の傾きに付いて回らないよう、手前の座標で決めて弓の座標へ直す
      const toHolder = Matrix.Invert(view.holder.computeWorldMatrix(true).multiply(Matrix.Invert(view.root.computeWorldMatrix(true))));
      const contact = Vector3.Lerp(rest, atString, reach);
      const forearm = Vector3.TransformNormal(Vector3.Lerp(...BOW_RIGHT_FOREARM, view.charge ?? 0).normalize(), toHolder);
      const elbow = atString.add(forearm.scale((right.foreLength + 0.08) * right.scale));
      const drawn = elbow.add(Vector3.TransformNormal(BOW_RIGHT_UPPER, toHolder).scale(right.upperLength * right.scale));
      const shoulder = Vector3.Lerp(right.shoulder, drawn, reach);
      const along = Vector3.Lerp(new Vector3(-0.35, 0.1, 1), forearm.scale(-1), reach);
      const pole = Vector3.Lerp(new Vector3(1, -0.6, -0.5), elbow.subtract(Vector3.Center(shoulder, contact)).normalize(), reach);
      right.place({ shoulder, contact, along, back: new Vector3(0.9, 0.4, 0.3), grip: new Vector3(0, -0.034, 0.118), pole });
      left.blendShape(view.bowGrip.shape, deltaSeconds);
      // 左手は前腕と同じ向きに伸ばし、手首を曲げずに握りを押す（親指が上、指は弓の向こう側を巻く）
      const leftShoulder = Vector3.TransformCoordinates(BOW_LEFT_SHOULDER, toHolder);
      const push = view.leftHand.subtract(leftShoulder);
      const palm = push.subtract(view.bowUp.scale(Vector3.Dot(push, view.bowUp))).normalize();
      left.place({ shoulder: leftShoulder, contact: view.leftHand, along: palm, back: Vector3.Cross(palm, view.bowUp), grip: view.bowGrip.grip, pole: new Vector3(-1, -0.6, 0) });
    } else {
      right.blendShape(HAND_SHAPES.pistolGrip, deltaSeconds);
      right.place({ shoulder: right.shoulder, contact: view.rightHand.add(view.rightArm.position), along: new Vector3(0, 0.25, 1), back: new Vector3(1, 0.12, 0) });
      left.blendShape(HAND_SHAPES.foreGrip, deltaSeconds);
      left.place({ shoulder: left.shoulder, contact: view.leftHand, along: new Vector3(0.85, 0.2, 0.45), back: new Vector3(-0.5, -1, 0), grip: new Vector3(0, -0.035, 0.075), pole: new Vector3(-1, -1.2, -0.3) });
    }
  }

  /** 銃の姿勢: 腰（構えの途中）→ 覗く。装填・撃つたびの操作は fpGunAnim の姿勢を足す */
  updateGunView(view, equip, ease, bob, deltaSeconds) {
    const game = this.game;
    const now = performance.now();
    const prevNow = this.lastViewNow ?? now;
    this.lastViewNow = now;
    // 装填中・撃つたびの操作
    let pose = null;
    view.fingerClip = null; // 撮った指の動き（あればこちらの指の形を使う）
    const state = game.reloadState;
    if (state && state.item === view.weaponId) {
      const result = reloadPose(state, now, prevNow);
      pose = result.pose;
      view.fingerClip = clipFingers('reload', (now - state.startedAt) / 1000, equip?.gunClass);
      for (const cue of result.cues) game.gunAudio ? game.gunAudio.cue(equip, cue) : game.audio?.play(cue);
      this.cycle = null;
      // 1発込めるたびにシリンダーが1つ回る（リボルバー）
      if (view.spin && state.perRound && state.rounds !== this.lastRounds) {
        if (this.lastRounds != null && state.rounds > this.lastRounds) view.spin.turns += state.rounds - this.lastRounds;
        this.lastRounds = state.rounds;
      }
    } else if (this.cycle) {
      this.lastRounds = null;
      const age = (now - this.cycle.start) / 1000;
      const result = cyclePose(this.cycle.equip, age, (prevNow - this.cycle.start) / 1000);
      pose = result.pose;
      view.fingerClip = clipFingers('cycle', age, equip?.gunClass);
      for (const cue of result.cues) game.gunAudio ? game.gunAudio.cue(this.cycle.equip, cue) : game.audio?.play(cue);
      if (result.done) this.cycle = null;
    } else this.lastRounds = null;
    // 狙撃銃: 覗いたまま撃てるのはエルゴノミクス（Mod）のアタッチメントを付けたときだけ（総合仕様）。
    //   付けていなければ撃つたびにスコープから目を離す（ボルトを引く間・撃った直後）
    const sniper = equip?.gunClass === 'sniper';
    const scopeOut = sniper && !equip.scopeFire && this.cycle && (now - this.cycle.start) / 1000 < 0.5;
    if (pose && this.cycle && equip?.scopeFire) pose.lower = 0;
    const lower = pose?.lower ?? 0;
    // 覗く度合い: 装填中は覗くのをやめる
    const wantAds = this.active && !(state && state.item === view.weaponId) && lower < 0.2 && !scopeOut && !game.gunMelee.busy ? 1 : 0;
    view.raised = lower < 0.15 && !game.gunMelee.busy && ease >= 0.99; // 銃を上げている（レーザーを出してよい）か
    const adsStep = deltaSeconds / this.adsSeconds(equip);
    this.ads = wantAds ? Math.min(1, this.ads + adsStep) : Math.max(0, this.ads - adsStep * 1.5);
    const adsEase = this.ads * this.ads * (3 - 2 * this.ads);
    const { s, points } = view;
    const handgun = view.handgun;
    // 腰の位置（右下）と覗く位置（照準が画面の中央）
    const hip = handgun ? new Vector3(0.1, -0.09, 0.36) : new Vector3(0.13, -0.11, 0.38); // 画面の下のホットバーより上に見える高さ
    let adsPos;
    const railZ = points.rail.z * s;
    if (view.optic) {
      // サイトの目の位置（窓の中心・接眼レンズ・照門）を目の前に、アイレリーフの分だけ離して置く
      // 照準線が前上がりなら銃を前へ傾ける（握りが回転の中心なので、傾けた後の目の位置で合わせる）
      const e = BABYLON.Vector3.TransformCoordinates(view.optic.eye, BABYLON.Matrix.RotationX((view.optic.pitch ?? 0)));
      adsPos = new Vector3(-e.x * s, -e.y * s, view.optic.eyeDistance - e.z * s);
    }
    else adsPos = new Vector3(0.055, -view.topY * s - 0.035, (handgun ? 0.36 : 0.24) - railZ);
    const lowPos = new Vector3(0.22, -0.34, 0.24);
    const pos = Vector3.Lerp(lowPos, Vector3.Lerp(hip, adsPos, adsEase), ease);
    // 構えを解く（装填）: 下げて少し中央へ・手前へ
    // 構えを解く（装填）: 画面の中央寄りへ持ち上げ、銃口を左へ向けて傾け、マガジンの口を見せる
    pos.x += -lower * 0.06;
    pos.y += lower * 0.03;
    pos.z += lower * 0.07;
    const steady = 1 - adsEase * 0.7;
    pos.x += this.sway.x * steady + Math.sin(this.bobTime) * 0.006 * bob * steady;
    pos.y += this.sway.y * steady + Math.abs(Math.cos(this.bobTime)) * 0.006 * bob * steady;
    pos.z -= this.kickAmount * (handgun ? 0.03 : 0.05);
    // 銃剣（と殴る動き）: 画面の真ん中へ寄せながら、まっすぐ突き出す
    const { thrust, bash } = game.gunMelee;
    pos.x -= Math.max(0, thrust) * (bash ? 0.02 : 0);
    pos.y -= Math.max(0, thrust) * (bash ? -0.03 : 0.09);
    pos.z += thrust * 0.24;
    view.holder.position.copyFrom(pos);
    view.holder.rotation.set(0, (1 - ease) * -0.25, (1 - ease) * 0.35);
    // 銃そのものの傾き（握りを中心に）。反動は銃口が上へ跳ねる
    const g = view.gunNode;
    g.rotation.set(-(pose?.pitch ?? 0) - this.kickAmount * (handgun ? 0.25 : 0.1) - lower * 0.1 + (view.optic?.pitch ?? 0) * adsEase, (pose?.yaw ?? 0) - lower * 0.28, -(pose?.roll ?? 0) - lower * 0.15);
    // 突く: 刃先が画面の真ん中へ来るように少し向ける。殴る: 銃口を左上へ倒して、銃の横腹で押す
    g.rotation.x -= Math.max(0, thrust) * (bash ? 0 : 0.2);
    g.rotation.y -= bash * 0.95 + (bash ? 0 : Math.max(0, thrust) * 0.3);
    g.rotation.z += bash * 0.5;
    this.lastDelta = deltaSeconds;
    this.applyGunParts(view, pose, equip);
    this.updateArms(view, pose, deltaSeconds);
    this.updateCasing(view, pose, deltaSeconds);
    view.optic?.update(this, view);
    // 覗ききったら画面の照準は消す（サイトのレティクルで狙う）
    this.sightShown = Boolean(view.optic) && this.active && adsEase > 0.92 && ease >= 0.99;
  }

  /** 動く部品と、替えのマガジン・手に持つ1発 */
  applyGunParts(view, pose, equip) {
    const { pivots, points, proxyMag, oldProxy } = view;
    const size = view.handgun ? 0.35 : 1;
    const M = BABYLON.Matrix;
    const scratch = { s: new Vector3(), p: new Vector3() };
    // 支点 at の周りに rx/rz だけ回して (dx, dy, dz) ずらす（hide = 見えないほど小さく）。pre = 部品ごとに先に掛ける動き（銃の座標）
    const set = (name, dx, dy, dz, rx = 0, rz = 0, hide = false, pre = null) => {
      const pv = pivots[name];
      if (!pv) return;
      const at = pv.at;
      const D = M.Translation(-at.x, -at.y, -at.z)
        .multiply(M.Scaling(hide ? 1e-4 : 1, hide ? 1e-4 : 1, hide ? 1e-4 : 1))
        .multiply(M.RotationX(rx)).multiply(M.RotationZ(rz))
        .multiply(M.Translation(at.x + dx, at.y + dy, at.z + dz));
      pv.moved = D; // 手がこの部品に付いていくため（handTarget）
      for (const e of pv.entries) {
        const G = pre && pre.node === e.node ? pre.matrix.multiply(D) : D;
        const local = e.rest.multiply(e.C).multiply(G).multiply(e.Cinv);
        local.decompose(scratch.s, e.node.rotationQuaternion, scratch.p);
        e.node.scaling.copyFrom(scratch.s);
        e.node.position.copyFrom(scratch.p);
      }
    };
    const boltBack = Math.max(pose?.bolt ?? 0, view.firesBolt ? pose?.fireBolt ?? 0 : 0);
    set('bolt', 0, 0, (view.handgun ? -0.03 : -0.07) * boltBack, 0, 0.9 * (pose?.boltTurn ?? 0));
    set('slide', 0, 0, -0.03 * (pose?.slide ?? 0) * (view.handgun ? 1 : 0.5));
    set('pump', 0, 0, -0.08 * (pose?.pump ?? 0));
    set('barrel', 0, 0, 0, 0.5 * (pose?.barrelOpen ?? 0));
    // 撃った瞬間: 引き金を引き、撃鉄が起きて落ちる（パックの部品がある銃）
    const fireAge = (performance.now() - (view.fireAt ?? -1e9)) / 1000;
    const trigger = fireAge < 0.12 ? Math.sin((Math.PI * fireAge) / 0.12) : 0;
    set('trigger', 0, 0, -0.003 * trigger, -0.3 * trigger);
    const hammerFire = fireAge < 0.18 ? Math.sin((Math.PI * fireAge) / 0.18) : 0;
    // シングルアクション（黒色火薬の回転式・単発）はふだん撃鉄が起きていて、撃つと落ちる。単発は次の弾を込めて起こすまで落ちたまま
    const cocked = equip?.reloadStyle === 'gate' || equip?.leverAction || (equip?.reloadStyle === 'single' && this.game.ammoLeft(view.weaponId, equip) > 0);
    set('hammer', 0, 0, 0, (equip?.leverAction ? -0.43 : -0.65) * (pose?.hammer ?? (cocked ? 1 : hammerFire)));
    set('lever', 0, 0, 0, -0.95 * (pose?.lever ?? 0));
    set('cover', 0, 0, 0, 1.15 * (pose?.cover ?? 0));
    // 挿弾子・クリップ: 込める間だけ上から見せる（ふだんは隠す）
    if (pose?.clip != null) set('clip', 0, 0.09 * pose.clip, 0);
    else set('clip', 0, 0, 0, 0, 0, true);
    // リボルバー: 撃つたび・込めるたびに1つ回り、装填では左へ振り出す
    if (view.spin) {
      const sp = view.spin;
      const target = ((sp.turns + (pose?.spin ?? 0)) * Math.PI * 2) / sp.chambers;
      sp.angle += (target - sp.angle) * Math.min(1, (this.lastDelta ?? 0.016) * 30);
      const at = sp.at;
      const pre = { node: sp.node, matrix: M.Translation(-at.x, -at.y, -at.z).multiply(M.RotationZ(sp.angle)).multiply(M.Translation(at.x, at.y, at.z)) };
      set('swing', 0, 0, 0, 0, 1.25 * (pose?.cylinderOut ?? 0), false, pre);
    }
    const oldMag = pose?.oldMag;
    const newMag = pose?.newMag;
    const between = Boolean(pose && pose.magHidden);
    if (view.hasMag) {
      const m = oldMag ?? newMag;
      if (m) set('mag', 0, m.dy * size * (view.magDir ?? 1), m.dz * size, m.rx);
      else set('mag', 0, 0, 0, 0, 0, between);
      proxyMag.setEnabled(false);
      oldProxy.setEnabled(false);
    } else {
      // 部品が分かれていない銃: 抜く物・差す物を替えのマガジンで見せる（差し込み切ったら消す）
      const place = (mesh, m) => {
        mesh.setEnabled(Boolean(m) && m.dy < -0.01);
        if (!m) return;
        mesh.position.set(points.mag.x, points.mag.y - (view.handgun ? 0.05 : 0.075) + m.dy * size, points.mag.z + m.dz * size);
        mesh.rotation.x = m.rx;
      };
      place(oldProxy, oldMag);
      place(proxyMag, newMag);
    }
    view.round.setEnabled(pose?.round != null);
    view.roundR.setEnabled(pose?.roundR != null);
    if (view.belt) {
      view.belt.setEnabled(pose?.belt != null);
      if (pose?.belt != null) view.belt.position.copyFrom(points.feed).addInPlaceFromFloats(-0.13 * (1 - pose.belt), 0.01 * (1 - pose.belt), 0);
    }
  }

  /**
   * 手の行き先（銃の座標）。name は fpGunAnim の hand・rhand。つまんでいる部品が動けば手も一緒に動く
   * @returns {BABYLON.Vector3|null} null = いつもの持ち方の所
   */
  handTarget(view, pose, name) {
    const { points, pivots } = view;
    const size = view.handgun ? 0.35 : 1;
    const follow = (part, point) => (pivots[part]?.moved ? Vector3.TransformCoordinates(point, pivots[part].moved) : point);
    const add = (v, x, y, z) => v.add(new Vector3(x, y, z));
    switch (name) {
      case 'mag': {
        // マガジンの下半分をつかむ
        const at = Vector3.Lerp(points.mag, points.magLow, 0.75);
        if (view.hasMag) return follow('mag', at);
        const m = pose.oldMag ?? pose.newMag;
        return add(at, 0, (m?.dy ?? 0) * size, 0);
      }
      case 'magTap': return add(points.magLow, 0, (-0.04 * (1 - (pose.tap ?? 0)) + 0.005) * (view.magDir ?? 1), 0);
      case 'bolt': return follow('bolt', points.knob ?? points.bolt);
      case 'slide': return points.slide ? follow('slide', points.slide) : follow('bolt', points.knob ?? points.bolt);
      case 'port': return points.port ?? points.mag;
      case 'breech': return pivots.barrel ? follow('barrel', add(points.hinge, 0, 0.05, -0.01)) : add(points.rail, 0, -0.01, -0.03);
      case 'cylinder': return follow('swing', points.cylinder ?? points.mag);
      case 'chamber': return follow('swing', points.chamber ?? points.mag);
      case 'gate': return add(points.eject, 0.005, -0.02, 0);
      case 'clip': return follow('clip', points.clip ?? add(points.rail, 0, 0.03 + 0.09 * (pose.clip ?? 1), 0));
      case 'cover': return follow('cover', points.cover ?? points.rail);
      case 'belt': return view.belt ? add(view.belt.position, -0.03, 0.01, 0) : points.rail;
      case 'lever': return points.lever ? points.grip.add(follow('lever', points.lever).subtract(points.lever)) : null;
      case 'hammer': return add(points.grip, 0, 0.012, 0);
      default: return null;
    }
  }

  updateArms(view, pose, deltaSeconds) {
    view.root.computeWorldMatrix(true);
    view.holder.computeWorldMatrix(true);
    view.gunNode.computeWorldMatrix(true);
    const { points, pivots } = view;
    const p = pose ?? {};
    const toHolder = view.gunNode.getWorldMatrix().multiply(BABYLON.Matrix.Invert(view.holder.getWorldMatrix()));
    const gun = (v) => Vector3.TransformCoordinates(v, toHolder);
    const dirs = (hold) => {
      const turn = (v) => (hold.free ? new Vector3(...v) : Vector3.TransformNormal(new Vector3(...v), toHolder).normalize());
      return { along: turn(hold.along), back: turn(hold.back), grip: hold.grip ? new Vector3(...hold.grip) : null };
    };
    const clip = view.fingerClip ?? clipFingers('hold', performance.now() / 1000, this.game.data.items.get(view.weaponId)?.equip?.gunClass);
    // 右手: ふだんはグリップ。ボルト・レバー・撃鉄・右側の装填口へ動くときは、グリップからのずれをなめらかに変える
    const gripAt = gun(points.grip);
    const rightTo = p.rhand === 'pouch' ? new Vector3(0.24, -0.4, 0.14) : p.rhand ? gun(this.handTarget(view, p, p.rhand) ?? points.grip) : gripAt;
    view.rightOff = Vector3.Lerp(view.rightOff, rightTo.subtract(gripAt), 1 - Math.exp(-deltaSeconds * 26));
    const rightHold = RIGHT_HOLDS[p.rhand] ?? RIGHT_HOLDS.grip;
    const away = view.rightOff.lengthSquared() > 1e-5;
    view.right.blendShape(clip?.R ?? HAND_SHAPES[rightHold.shape], deltaSeconds);
    view.right.place({ shoulder: view.right.shoulder, contact: gripAt.add(view.rightOff), ...dirs(rightHold), pole: new Vector3(1, -1.2, -0.2), turn: away ? 20 : 0, dt: deltaSeconds, bend: WRIST_BEND });
    // 左手: ふだんは前側を下から支える（ポンプ・中折れの銃身と一緒に動く）
    const foreAt = () => {
      if (view.twoHandGrip) return points.fore.add(new Vector3(-0.01, 0, 0));
      const part = pivots.pump ? 'pump' : pivots.barrel ? 'barrel' : null;
      return part && pivots[part].moved ? Vector3.TransformCoordinates(points.fore, pivots[part].moved) : points.fore;
    };
    const leftTo = p.hand === 'pouch' ? new Vector3(-0.1, -0.36, 0.16) : gun((p.hand && this.handTarget(view, p, p.hand)) || foreAt());
    // 点から点へなめらかに移る（行き先が急に変わっても飛ばない）
    view.leftAt = view.leftAt ? Vector3.Lerp(view.leftAt, leftTo, 1 - Math.exp(-deltaSeconds * 22)) : leftTo;
    const onLeft = (p.hand === 'bolt' || p.hand === 'slide') && !points.slide && (points.knob?.x ?? 0) < -0.012;
    const leftHold = p.hand ? (onLeft ? LEFT_HOLDS.boltLeft : LEFT_HOLDS[p.hand] ?? LEFT_HOLDS.fore) : view.leftHold;
    view.left.blendShape(clip?.L ?? (!p.hand && view.fitted?.left) ?? HAND_SHAPES[leftHold.shape], deltaSeconds);
    view.left.place({ shoulder: view.left.shoulder, contact: view.leftAt, ...dirs(leftHold), ...(!p.hand && view.fitted?.leftAt), pole: new Vector3(-1, -1.2, -0.3), turn: 16, dt: deltaSeconds, bend: WRIST_BEND });
    if (!view.fitted && !pose && (view.leftHold === LEFT_HOLDS.fore || view.leftHold === LEFT_HOLDS.short)) this.fitGrip(view, toHolder);
  }

  /** 銃を持ち替えたとき1回だけ: 左手のひらを先台に当て、指をその銃の形に触れるまで曲げる */
  fitGrip(view, toHolder) {
    const triangles = [];
    const toGun = BABYLON.Matrix.Invert(view.gunNode.getWorldMatrix());
    for (const mesh of view.gunNode.getChildMeshes(false)) {
      const points = mesh.isEnabled() && mesh.isVisible && mesh.getVerticesData('position');
      const indices = points && mesh.getIndices();
      if (!indices) continue;
      const at = mesh.computeWorldMatrix(true).multiply(toGun).multiply(toHolder);
      const moved = [];
      for (let i = 0; i < points.length; i += 3) {
        Vector3.TransformCoordinatesFromFloatsToRef(points[i], points[i + 1], points[i + 2], at, V_TMP);
        moved.push(V_TMP.x, V_TMP.y, V_TMP.z);
      }
      for (const i of indices) triangles.push(moved[i * 3], moved[i * 3 + 1], moved[i * 3 + 2]);
    }
    const { grip, shape } = view.leftHold;
    const leftAt = { grip: view.left.fitPalm(new Vector3(...grip), triangles) };
    const left = view.left.fitFingers(HAND_SHAPES[shape], ['Index', 'Middle', 'Ring', 'Pinky'], triangles);
    view.fitted = { left, leftAt };
  }

  /** 空薬莢: 排莢の瞬間に、排莢口のある側へ飛ばす（下に出る銃は下へ、中折れ・リボルバーは後ろ下へ落ちる） */
  updateCasing(view, pose, deltaSeconds) {
    const eject = Boolean(pose?.eject);
    if (eject && !view.lastEject) {
      view.holder.computeWorldMatrix(true);
      const toHolder = BABYLON.Matrix.Invert(view.holder.getWorldMatrix());
      const from = Vector3.TransformCoordinates(view.points.eject, view.gunNode.getWorldMatrix().multiply(toHolder));
      view.casing.position.copyFrom(from);
      const jitter = Math.random() * 0.3;
      const style = this.game.data.items.get(view.weaponId)?.equip?.reloadStyle;
      if (style === 'cylinder' || style === 'break') view.casingVel.set(-0.1 + jitter, -0.2, -0.6 - jitter);
      else if (view.points.eject.y < -0.01) view.casingVel.set(0.1 + jitter, -0.9, -0.1);
      else view.casingVel.set((view.points.eject.x < -0.01 ? -1 : 1) * (0.9 + jitter), 0.8 + jitter, -0.2);
      view.casingLife = 0.45;
      view.casing.setEnabled(true);
    }
    view.lastEject = eject;
    if (view.casingLife > 0) {
      view.casingLife -= deltaSeconds;
      view.casingVel.y -= 6 * deltaSeconds;
      view.casing.position.addInPlace(view.casingVel.scale(deltaSeconds));
      view.casing.rotation.z += deltaSeconds * 18;
      if (view.casingLife <= 0) view.casing.setEnabled(false);
    }
  }

  /* ---------------- 照準 ---------------- */

  buildCrosshair() {
    const el = document.createElement('div');
    el.className = 'fp-crosshair';
    el.setAttribute('aria-hidden', 'true');
    // 中央の「+」はいつも出す。銃・弓を持つと、外側の4本の線が弾の散らばりに合わせて開く
    el.innerHTML = '<i class="fp-crosshair__line fp-crosshair__line--t"></i><i class="fp-crosshair__line fp-crosshair__line--b"></i>'
      + '<i class="fp-crosshair__line fp-crosshair__line--l"></i><i class="fp-crosshair__line fp-crosshair__line--r"></i>'
      + '<i class="fp-crosshair__plus"></i><i class="fp-crosshair__hit"></i><i class="fp-crosshair__charge"></i>';
    document.body.appendChild(el);
    this.crosshair = el;
  }

  updateCrosshair(deltaSeconds) {
    const el = this.crosshair;
    // 画面（持ち物・お知らせの窓など）を開いている間は、窓の文字に重ならないように隠す
    const { panels, loadGuard, pause } = this.game;
    const covered = panels.isOpen || loadGuard?.paused || pause?.paused;
    const show = this.eyeMode && this.blend > 0.7 && !covered;
    el.classList.toggle('is-on', show);
    // 銃・弓を持っていないときは中央の「+」だけ
    el.classList.toggle('is-plain', show && !this.active && !this.weapon());
    if (!show) return;
    const game = this.game;
    const equip = this.weapon();
    // 広がり: 武器のばらつき＋歩き・撃った直後で開く
    const moving = game.player.horizontalSpeed > 0.3 ? 1 : 0;
    const spread = 9 + (equip?.spreadDegrees ?? 0) * 3 + moving * 6 + this.kickAmount * 14;
    el.style.setProperty('--gap', `${spread.toFixed(1)}px`);
    const action = game.action;
    const charge = action?.pointerId === 'fp' && equip?.type === 'bow' ? game.chargeOf(equip, action.startedAt) : 0;
    el.style.setProperty('--charge', charge.toFixed(3));
    el.classList.toggle('is-charging', charge > 0);
    el.classList.remove('is-scope'); // スコープの暗い縁は画面ではなくレンズのまわりに出す（fpOptics）
    el.classList.toggle('is-sighted', Boolean(this.sightShown));
    if (this.hitFlash > 0) {
      this.hitFlash -= deltaSeconds;
      if (this.hitFlash <= 0) el.classList.remove('is-hit', 'is-kill');
    }
  }

  /* ---------------- サイトの絵（覗いたときの見え方） ---------------- */

  /**
   * 覗ききったときのサイトの絵（sights/*.svg、ユーザー提供）。
   * スコープ = 画面いっぱい（円の外は黒、横の余りも黒）。ドット・ホロ = 中央に窓。アイアンサイト = 前の柱の先が画面の中央に来るよう置く
   */
  buildSight() {
    const el = document.createElement('div');
    el.className = 'fp-sight';
    el.setAttribute('aria-hidden', 'true');
    const img = document.createElement('img');
    img.className = 'fp-sight__img';
    img.alt = '';
    img.draggable = false;
    el.appendChild(img);
    document.body.appendChild(el);
    this.sight = el;
    this.sightImg = img;
  }

  updateSight() {
    const el = this.sight;
    const equip = this.weapon();
    // 2026-12-10: レティクルは銃のサイトの中に映す（fpOptics）。画面に重ねる絵は使わない
    const on = false;
    el.classList.toggle('is-on', on);
    if (!on) return;
    if (this.sightSrc !== equip.reticle) {
      this.sightSrc = equip.reticle;
      this.sightImg.src = equip.reticle;
    }
    if (this.sightType !== equip.sightType) {
      el.classList.remove('is-scope', 'is-window', 'is-iron');
      this.sightType = equip.sightType;
      el.classList.add(`is-${equip.sightType}`);
    }
    // 撃った直後は少し跳ねる
    el.style.setProperty('--kick', `${(this.kickAmount * 10).toFixed(2)}px`);
    // ドット・ホロ: 絵の枠（幅 1000 のうち約 600）を、手前の銃に付いたサイトの箱にぴったり重ねる
    const rect = this.sightRect;
    if (rect && rect.width > 4) {
      const size = Math.max(rect.width / 0.6, rect.height / 0.52);
      el.style.setProperty('--sight-size', `${size.toFixed(1)}px`);
      el.style.setProperty('--sight-x', `${rect.x.toFixed(1)}px`);
      el.style.setProperty('--sight-y', `${rect.y.toFixed(1)}px`);
      el.classList.add('is-fitted');
    } else el.classList.remove('is-fitted');
  }
}
