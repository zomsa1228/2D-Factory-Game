/**
 * fpToolView.js — 一人称で持つ剣・槍・道具・食べ物などの手前の見た目と動き（2026-12-16 ユーザー「剣やその他道具の動きも一応作って」）
 *
 * 銃・弓は firstPersonAim.js の buildGunView / buildBowView。それ以外の持ち物はここ。
 * - 右手（render/fpArms.js の骨入りの腕）で柄を握り、持ち物を画面の右下に出す。チェーンソーだけ左手で上の取っ手を持つ。
 * - 動き: 振る（剣・短剣・斧・ツルハシ・採掘の1回）、突く（槍）、回す（チェーンソーの震え）、食べる（口へ運ぶ）、使う（前へ差し出す）。
 *   どの動きも 0〜1 の進みで決まる姿勢（位置・回転）を足すだけ。キャラの三人称の動きとは別に、ここで作る。
 * - 撮った手の動き（RGB MoCap）は指の形だけ（fpArms の HAND_SHAPES と同じ形）。今は持ち方の形を使う。
 */
import { buildItemModel } from '../render/itemModels.js';
import { WEAPON_SPECS } from '../render/hero/heroWeapons.js';
import { FpArm, HAND_SHAPES, gripAround } from '../render/fpArms.js';

const { Vector3, TransformNode, Matrix, Quaternion } = BABYLON;

/** 一人称で手に持って見せる持ち物の種類（equip.type → 動きの種類） */
export const FP_TOOL_KINDS = {
  melee: 'swing', thrust: 'thrust', chainsaw: 'saw', food: 'food', scanner: 'device', detonator: 'device',
  rock_bomb: 'throwable', fishing: 'rod', seed: 'food', feed: 'food', tool: 'swing',
};

/** 動きの長さ（秒） */
const DURATION = { swing: 0.42, thrust: 0.38, mine: 0.34, eat: 0.9, use: 0.45, throw: 0.5 };

const lerp = (a, b, t) => a + (b - a) * t;
const ease = (t) => t * t * (3 - 2 * t);

/**
 * 持ち方（握る所を原点にした持ち物の向き）。rot は持ち物の回転（x: 先を上へ起こす −、y: 左右、z: ひねり）、
 * hand は右手の向き（持ち物の座標）、shape は指の形
 */
const HOLDS = {
  // 剣: 体の右側に立て、剣先は正面やや上、刃は前向き（仕様 #748。向きは BLADE_STANCE）
  blade: { pos: [0.19, -0.16, 0.36], rot: [0, 0, 0], shape: 'fist' },
  spear: { pos: [0.15, -0.15, 0.28], rot: [-0.12, -0.08, 0.2], shape: 'fist' },
  // ピッケル・斧・クワ・鎌: 向きは TOOL_STANCE
  tool: { pos: [0.17, -0.15, 0.34], rot: [0, 0, 0], shape: 'fist' },
  saw: { pos: [0.17, -0.2, 0.36], rot: [0.05, -0.12, 0], shape: 'pistolGrip' },
  small: { pos: [0.14, -0.12, 0.32], rot: [-0.2, -0.5, 0.2], shape: 'pinch' },
  rod: { pos: [0.16, -0.15, 0.32], rot: [-0.6, -0.2, 0.3], shape: 'fist' },
};

/** 剣・短剣の構えの向き（手前の座標: 右 +X・上 +Y・前 +Z）。dir = 剣先、edge = 刃 */
const BLADE_STANCE = { dir: [-0.1, 0.66, 0.74], edge: [0.1, -0.74, 0.66] };
/**
 * 剣・短剣の一人称の振り（heroWeapons の SLASHES の fp ごと）。振りかぶり → 当たり → 振り抜きの3点で、時刻は SLASHES の keys と同じ。
 * 三人称の手の位置をそのまま映すと画面の下へ外れるので、画面に収まる位置をここで決める。刃（edge）は進む方向へ向ける
 */
const BLADE_SWINGS = {
  toLeft: [
    { pos: [0.27, -0.08, 0.3], dir: [0.8, 0.45, 0.25], edge: [-0.3, 0, 0.95] },
    { pos: [0.06, -0.1, 0.42], dir: [0.15, 0.12, 1], edge: [-1, -0.05, 0.1] },
    { pos: [-0.17, -0.15, 0.32], dir: [-0.9, 0.0, 0.4], edge: [-0.4, 0, -0.9] },
  ],
  toRight: [
    { pos: [-0.14, -0.12, 0.3], dir: [-0.85, 0.25, 0.4], edge: [0.4, 0, 0.9] },
    { pos: [0.05, -0.1, 0.42], dir: [0, 0.12, 1], edge: [1, 0, 0] },
    { pos: [0.26, -0.13, 0.3], dir: [0.9, 0.1, 0.35], edge: [0.35, 0, -0.9] },
  ],
  down: [
    { pos: [0.1, 0.07, 0.32], dir: [0.02, 0.92, -0.35], edge: [0, 0.35, 0.92] },
    { pos: [0.06, -0.05, 0.42], dir: [0, 0.3, 1], edge: [0, -1, 0.3] },
    { pos: [0.05, -0.17, 0.38], dir: [-0.02, -0.5, 0.86], edge: [0, -0.86, -0.5] },
  ],
  thrust: [
    { pos: [0.2, -0.19, 0.22], dir: [-0.12, 0.1, 1], edge: [0, -1, 0.1] },
    { pos: [0.07, -0.11, 0.52], dir: [-0.02, 0.05, 1], edge: [0, -1, 0.05] },
    { pos: [0.08, -0.12, 0.49], dir: [-0.02, 0.05, 1], edge: [0, -1, 0.05] },
  ],
};

/** ピッケル・斧・クワ・鎌の構えの向き。edge = 刃（くちばし）の向き。振り下ろす前と少し左へ向ける */
const TOOL_STANCE = { dir: [-0.26, 0.64, 0.72], edge: [-0.55, -0.6, 0.45] };
/** ピッケル・斧・クワ・鎌の一人称の振り。振りかぶり → 当たり → 振り抜きの3点。当たりは「+」の少し下で、刃（edge）は進む方向へ向ける */
const TOOL_SWINGS = {
  // 上から振り下ろし、石に当たって止まる
  pickaxe: [
    { pos: [0.15, -0.06, 0.35], dir: [0.06, 0.95, 0.12], edge: [-0.2, -0.12, 0.95] },
    { pos: [0.1, -0.12, 0.43], dir: [-0.22, 0.28, 0.93], edge: [-0.12, -0.95, 0.28] },
    { pos: [0.1, -0.14, 0.42], dir: [-0.22, 0.16, 0.96], edge: [-0.12, -0.97, 0.16] },
  ],
  // 右上から左下へ、幹に斜めに打ち込む
  axe: [
    { pos: [0.2, -0.07, 0.35], dir: [0.3, 0.9, 0.1], edge: [-0.7, 0.15, 0.68] },
    { pos: [0.1, -0.11, 0.43], dir: [-0.16, 0.22, 0.96], edge: [-0.82, -0.56, 0] },
    { pos: [0.07, -0.13, 0.42], dir: [-0.26, 0.14, 0.95], edge: [-0.82, -0.56, -0.12] },
  ],
  // 上から土へ打ち込み、手前へ引く
  hoe: [
    { pos: [0.15, -0.09, 0.36], dir: [0.06, 0.93, 0.2], edge: [-0.12, -0.2, 0.95] },
    { pos: [0.1, -0.14, 0.42], dir: [-0.16, 0.06, 0.98], edge: [-0.1, -0.98, 0.06] },
    { pos: [0.11, -0.13, 0.33], dir: [-0.16, 0.0, 0.98], edge: [-0.1, -0.98, 0] },
  ],
  // 右から左へ、草の高さで払う
  sickle: [
    { pos: [0.25, -0.12, 0.33], dir: [0.6, 0.3, 0.74], edge: [-0.75, 0, 0.66] },
    { pos: [0.08, -0.14, 0.42], dir: [-0.05, 0.1, 1], edge: [-1, 0, 0] },
    { pos: [-0.12, -0.15, 0.34], dir: [-0.78, 0.08, 0.6], edge: [-0.62, 0, -0.78] },
  ],
};
/** 採掘・伐採の時刻（秒）: 振りかぶり・当たり。キャラの振り（heroGlb.js の SWING）と同じ。打った後は振りかぶって次を待つ */
const MINE_TIMES = { pickaxe: { lift: 0.233, hit: 0.433 }, axe: { lift: 0.2, hit: 0.4 } };
const MINE_AFTER = { follow: 0.09, raise: 0.36, hold: 1.0, end: 1.35 };

/** 剣先の向き dir と刃の向き edge から持ち物の回転（モデルは +Z が剣先、+X が刃、Y が平らな面） */
function bladeRotation({ dir, edge }) {
  const z = new Vector3(...dir).normalize();
  const e = new Vector3(...edge);
  const x = e.subtract(z.scale(Vector3.Dot(e, z))).normalize();
  return Quaternion.RotationQuaternionFromAxis(x, Vector3.Cross(z, x), z);
}

/** 刃の向きを決めて振る物の構え */
const stanceOf = (hold) => ({ pos: HOLDS[hold].pos, ...(hold === 'blade' ? BLADE_STANCE : TOOL_STANCE) });

const poseAt = (point) => ({ pos: new Vector3(...point.pos), q: bladeRotation(point) });

/** 振りの通り道: 姿勢 points と時刻 times。strike は当たりの番号（そこへは加速し、そこからは減速する） */
function swingPath(hold, swing, keys, end) {
  const stance = stanceOf(hold);
  return { points: [stance, ...swing, stance].map(poseAt), times: [0, ...keys.map((k) => k.t), end], strike: 2 };
}

/** 採掘・伐採の1回。空振り（strong でない）は当たりの手前で止める */
function minePath(itemId, strong) {
  const { lift, hit } = MINE_TIMES[itemId];
  const stance = poseAt(stanceOf('tool'));
  const [raised, impact, follow] = TOOL_SWINGS[itemId].map(poseAt);
  const reach = strong ? 1 : 0.7;
  const part = (to) => ({ pos: Vector3.Lerp(raised.pos, to.pos, reach), q: Quaternion.Slerp(raised.q, to.q, reach) });
  return {
    points: [stance, raised, part(impact), part(follow), raised, raised, stance],
    times: [0, lift, hit, hit + MINE_AFTER.follow, hit + MINE_AFTER.raise, hit + MINE_AFTER.hold, hit + MINE_AFTER.end],
    strike: 2,
  };
}

/** 通り道の time 秒の姿勢（手前の座標の位置 pos と、向き q） */
function pathPose({ points, times, strike }, time) {
  const t = Math.min(time, times[times.length - 1]);
  let i = 0;
  while (i < times.length - 2 && t > times[i + 1]) i += 1;
  const raw = Math.max(0, (t - times[i]) / Math.max(0.01, times[i + 1] - times[i]));
  const k = i === strike - 1 ? raw * raw * (1.6 - 0.6 * raw) : i === strike ? raw * (2 - raw) : ease(raw); // 打ち込みは加速、振り抜きは減速
  return { pos: Vector3.Lerp(points[i].pos, points[i + 1].pos, k), q: Quaternion.Slerp(points[i].q, points[i + 1].q, k) };
}

/** 柄の太さ（握る所の半径、モデルの座標 m）。指はこの太さに沿って巻く（render/fpArms.js の gripAround） */
const HANDLE_RADIUS = {
  axe: 0.0125, pickaxe: 0.017, tool_hand_tool: 0.017, hoe: 0.015, sickle: 0.018,
  spear: 0.01, sword: 0.006, dagger: 0.012, fishing_rod: 0.0105,
};

/** 一人称だけ握る所をずらす長さ（手の座標 m、+ で柄尻の側）。剣は一人称の手が柄に対して大きいので、柄頭に当たらないよう少し鍔へ */
const GRIP_BACK = { sword: -0.012 };

/** 柄の軸まわりにモデルを回す角度（ラジアン）。刃・くちばしを +X にそろえる（クワのモデルは刃が -Y） */
const MODEL_ROLL = { hoe: Math.PI / 2 };

/** 持ち物のモデルと、握る所（モデルの座標、m）・持ち方 */
function modelFor(game, itemId) {
  const spec = WEAPON_SPECS[itemId] ?? null;
  const model = buildItemModel(game.scene, game.data, itemId);
  let hold = 'small';
  let grip = [0, 0, 0];
  let scale = 1;
  if (spec && itemId !== 'fishing_rod') {
    scale = spec.scale ?? 1;
    grip = spec.grip ?? grip;
    if (itemId === 'spear') hold = 'spear';
    else if (spec.kind === 'blade') hold = spec.tool ? 'tool' : 'blade';
    else if (spec.kind === 'saw') hold = 'saw';
    else if (spec.kind === 'tool') hold = 'tool';
  } else if (itemId === 'fishing_rod') {
    hold = 'rod';
    grip = spec.grip;
    scale = 1.4;
  } else {
    scale = 0.75;
  }
  return { model, spec, hold, grip, scale };
}

/**
 * 持ち物の手前の見た目を作る
 * @param {object} aim FirstPersonAim
 * @param {string} itemId
 * @param {number} viewScale 手前の武器・腕の大きさ
 * @param {number} renderGroup 手前の描画グループ
 */
export function buildToolView(aim, itemId, viewScale) {
  const game = aim.game;
  const scene = game.scene;
  const camera = game.cameraRig.camera;
  const root = new TransformNode('fp_view', scene);
  root.parent = camera;
  const holder = new TransformNode('fp_tool_holder', scene);
  holder.parent = root;
  const swing = new TransformNode('fp_tool_swing', scene);
  swing.parent = holder;
  const { model, spec, hold, grip, scale } = modelFor(game, itemId);
  const s = scale * viewScale * (hold === 'small' ? 1 : hold === 'tool' ? 0.55 : 0.8); // 長い物は画面をふさがないよう少し小さく（ツルハシ・斧は頭が大きいのでさらに）
  model.scaling.setAll(s);
  model.parent = swing;
  const roll = MODEL_ROLL[itemId] ?? 0;
  model.rotationQuaternion = null;
  model.rotation.set(0, 0, roll);
  model.position.copyFrom(Vector3.TransformCoordinates(new Vector3(-grip[0] * s, -grip[1] * s, -grip[2] * s), Matrix.RotationZ(roll)));
  const right = new FpArm(scene, 'fp_r_arm', 1, holder, viewScale);
  // 柄を握る物は、柄の太さに合わせた指の形と手の中の位置
  const around = HANDLE_RADIUS[itemId] ? gripAround((HANDLE_RADIUS[itemId] * s) / viewScale) : null;
  const handGrip = around?.grip.add(new Vector3(-(GRIP_BACK[itemId] ?? 0), 0, 0)) ?? null;
  right.blendShape(around?.shape ?? HAND_SHAPES[HOLDS[hold].shape], 0, 0);
  right.shoulder = new Vector3(0.16, -0.45, 0.06);
  let left = null;
  if (hold === 'saw' && spec?.fore) {
    left = new FpArm(scene, 'fp_l_arm', -1, holder, viewScale);
    left.blendShape(HAND_SHAPES.foreGrip, 0, 0);
    left.shoulder = new Vector3(-0.2, -0.45, 0.06);
  }
  const fore = spec?.fore ? new Vector3(spec.fore[0] - grip[0], spec.fore[1] - grip[1], spec.fore[2] - grip[2]).scale(s) : null;
  return { root, holder, swing, model, right, left, around, handGrip, hold, fore, itemId, isTool: true, anim: null, scale: s };
}

/**
 * 動きを始める
 * @param {object} view
 * @param {'swing'|'thrust'|'mine'|'eat'|'use'|'throw'} name
 * @param {object} [o] strong: 強め（採掘で拍に合ったとき）
 */
export function playToolAnim(view, name, o = {}) {
  if (!view?.isTool) return;
  // 三人称のキャラと同じ振り（2026-12-16 ユーザー「これらは三人称でも使う」）: キャラの振りの手首の動き・刃の向き（SLASHES）をそのまま使う
  if (o.slash?.keys?.length) {
    const swing = BLADE_SWINGS[o.slash.fp] ?? TOOL_SWINGS[view.itemId];
    if (swing) {
      view.anim = { name: 'slash', time: 0, end: o.slash.end ?? 0.6, path: swingPath(view.hold, swing, o.slash.keys, o.slash.end ?? 0.6) };
      return;
    }
    view.anim = { name: 'slash', time: 0, keys: o.slash.keys, end: o.slash.end ?? 0.6 };
    return;
  }
  if (name === 'mine' && MINE_TIMES[view.itemId]) {
    const path = minePath(view.itemId, o.strong !== false);
    // 続けて振るとき（前の振りがまだ終わっていない）は、今の姿勢からすぐ打ち下ろす。キャラと同じ
    const chained = view.anim?.path && view.anim.time > path.times[1];
    if (chained) path.points[1] = pathPose(view.anim.path, view.anim.time);
    view.anim = { name: 'slash', time: chained ? path.times[1] : 0, end: path.times[path.times.length - 1], path };
    return;
  }
  // 三人称のキャラと同じタイミング（2026-12-16 ユーザー「これらは三人称でも使う」）: contact（振り始めから当たるまでの秒）が
  // 分かるときは、振り下ろしの真ん中（進み 0.42）が当たる瞬間に来るよう長さを合わせる
  let dur = DURATION[name] ?? 0.4;
  if (o.contact > 0 && (name === 'swing' || name === 'mine')) dur = Math.min(0.9, Math.max(0.25, o.contact / 0.42));
  if (o.contact > 0 && name === 'thrust') dur = Math.min(0.9, Math.max(0.25, o.contact / 0.35));
  view.anim = { name, t: 0, dur, strong: o.strong !== false, side: (view.swingSide = -(view.swingSide ?? 1)) };
}

/**
 * キャラの振り（胴の座標: x 左・y 上・z 背中側）を手前の座標（x 右・y 上・z 前）に直して、time 秒の手首のずれ・刃の向きを返す。
 * 始めと終わりは構えの姿勢（ずれ 0・向きは持ち方のまま）につなぐ
 */
function slashPose(anim) {
  // 目の高さから見下ろしにならないよう、上下の動きは半分・刃の向きは少し上げる（キャラの振りは肩の高さで通る）
  const toView = (v, k = 1) => new Vector3(-v[0] * k, v[1] * k * 0.5, -v[2] * k * 0.6);
  const toDir = (v) => new Vector3(-v[0], v[1] + 0.55, -v[2]).normalize();
  const keys = anim.keys;
  const t = anim.time;
  const last = keys[keys.length - 1];
  const WRIST = 0.55; // 手前は画面に収まるよう小さく動かす
  if (t <= keys[0].t) {
    const k = ease(t / keys[0].t);
    return { pos: toView(keys[0].wrist, WRIST * k), dir: toDir(keys[0].dir), weight: k };
  }
  for (let i = 0; i < keys.length - 1; i++) {
    const a = keys[i];
    const b = keys[i + 1];
    if (t <= b.t) {
      const k = ease((t - a.t) / (b.t - a.t));
      return { pos: Vector3.Lerp(toView(a.wrist, WRIST), toView(b.wrist, WRIST), k), dir: Vector3.Lerp(toDir(a.dir), toDir(b.dir), k).normalize(), weight: 1 };
    }
  }
  const k = 1 - ease(Math.min(1, (t - last.t) / Math.max(0.05, anim.end - last.t)));
  return { pos: toView(last.wrist, WRIST * k), dir: toDir(last.dir), weight: k };
}

/** 動きの進み t（0〜1）の姿勢: 位置のずれ・回転のずれ */
function animPose(anim) {
  const t = anim.t;
  const pos = new Vector3();
  const rot = new Vector3();
  switch (anim.name) {
    case 'swing':
    case 'mine': {
      // 振りかぶる（0〜0.3）→ 振り下ろす（0.3〜0.55）→ 戻す
      const up = t < 0.3 ? ease(t / 0.3) : t < 0.55 ? 1 - ease((t - 0.3) / 0.25) : 0;
      const down = t < 0.3 ? 0 : t < 0.55 ? ease((t - 0.3) / 0.25) : 1 - ease((t - 0.55) / 0.45);
      const k = anim.strong ? 1 : 0.7;
      const across = anim.name === 'swing' ? 1 : 0.35; // 剣は斜めに、採掘は縦に
      pos.set(lerp(0.02, -0.14 * across, down) * k, (0.07 * up - 0.05 * down) * k, (-0.04 * up + 0.06 * down) * k);
      rot.set((-0.7 * up + 1.0 * down) * k, (0.25 * up * across - 0.55 * down * across) * k, (0.2 * up - 0.5 * down * across) * k);
      break;
    }
    case 'thrust': {
      const out = t < 0.35 ? ease(t / 0.35) : 1 - ease((t - 0.35) / 0.65);
      const back = t < 0.12 ? ease(t / 0.12) * 0.3 : 0;
      pos.set(-0.03 * out, 0.02 * out, 0.2 * out - 0.04 * back);
      rot.set(-0.06 * out, -0.08 * out, 0);
      break;
    }
    case 'eat': {
      const lift = t < 0.25 ? ease(t / 0.25) : t < 0.75 ? 1 : 1 - ease((t - 0.75) / 0.25);
      const chew = t > 0.25 && t < 0.75 ? Math.sin((t - 0.25) * 40) * 0.012 : 0;
      pos.set(-0.13 * lift, (0.11 + chew) * lift, -0.14 * lift);
      rot.set(-0.3 * lift, -0.4 * lift, 0);
      break;
    }
    case 'use':
    case 'throw': {
      const out = t < 0.3 ? ease(t / 0.3) : 1 - ease((t - 0.3) / 0.7);
      pos.set(-0.05 * out, 0.06 * out, 0.1 * out);
      rot.set(-0.2 * out, 0, 0);
      break;
    }
    default: break;
  }
  return { pos, rot };
}

/**
 * 毎フレーム: 構えの切り替え（ease）・歩きの揺れ・動きを足して、手を柄に合わせる
 * @param {object} aim FirstPersonAim
 */
export function updateToolView(aim, view, show, bob, deltaSeconds) {
  const game = aim.game;
  const hold = HOLDS[view.hold];
  // チェーンソー: 回している間は前へ出して震わせる
  const sawing = view.hold === 'saw' && game.action?.equip?.type === 'chainsaw';
  view.sawing = (view.sawing ?? 0) + ((sawing ? 1 : 0) - (view.sawing ?? 0)) * (1 - Math.exp(-deltaSeconds * 10));
  let slash = null;
  if (view.anim?.name === 'slash') {
    view.anim.time += deltaSeconds;
    slash = view.anim.path ? pathPose(view.anim.path, view.anim.time) : slashPose(view.anim);
    if (view.anim.path) slash.pos.subtractInPlace(new Vector3(...hold.pos)); // 構えからのずれ
    if (view.anim.time >= view.anim.end) view.anim = null;
  } else if (view.anim) {
    view.anim.t += deltaSeconds / view.anim.dur;
    if (view.anim.t >= 1) view.anim = null;
  }
  const pose = view.anim && !slash ? animPose(view.anim) : { pos: slash?.pos ?? new Vector3(), rot: new Vector3() };
  const low = new Vector3(0.24, -0.42, 0.22);
  const base = new Vector3(...hold.pos);
  const pos = Vector3.Lerp(low, base, show).add(pose.pos);
  pos.x += aim.sway.x + Math.sin(aim.bobTime) * 0.008 * bob;
  pos.y += aim.sway.y + Math.abs(Math.cos(aim.bobTime)) * 0.008 * bob;
  if (view.sawing > 0.01) {
    const buzz = view.sawing * 0.0035;
    pos.x += (Math.random() - 0.5) * buzz;
    pos.y += (Math.random() - 0.5) * buzz + 0.03 * view.sawing;
    pos.z += 0.05 * view.sawing;
  }
  view.holder.position.copyFrom(pos);
  const blade = view.hold === 'blade' || view.hold === 'tool'; // 刃の向きを決めて持つ物
  const restQ = blade ? bladeRotation(stanceOf(view.hold)) : Quaternion.FromEulerAngles(hold.rot[0] + pose.rot.x - view.sawing * 0.12, hold.rot[1] + pose.rot.y, hold.rot[2] + pose.rot.z);
  if (slash?.q) view.swing.rotationQuaternion = slash.q;
  else if (slash && slash.weight > 0) {
    const toDir = new Quaternion();
    Quaternion.FromUnitVectorsToRef(Vector3.Forward(), slash.dir, toDir);
    view.swing.rotationQuaternion = Quaternion.Slerp(restQ, toDir, slash.weight);
  } else view.swing.rotationQuaternion = restQ;
  // 右手: 柄を握る（持ち物の座標で、親指が先の方・甲が右）
  view.holder.computeWorldMatrix(true);
  view.swing.computeWorldMatrix(true);
  const toHolder = view.swing.getWorldMatrix().multiply(Matrix.Invert(view.holder.getWorldMatrix()));
  const dir = (x, y, z) => Vector3.TransformNormal(new Vector3(x, y, z), toHolder).normalize();
  const contact = Vector3.TransformCoordinates(Vector3.Zero(), toHolder);
  const small = view.hold === 'small';
  view.right.blendShape(view.around?.shape ?? HAND_SHAPES[hold.shape], deltaSeconds);
  if (small) {
    // 小さい物（食べ物・機械）は手のひらに載せて指でつまむ
    view.right.place({ shoulder: view.right.shoulder, contact, along: dir(-0.3, 0.2, 1), back: dir(0.4, -1, 0), grip: new Vector3(0, -0.035, 0.08), pole: new Vector3(1, -1.2, -0.2) });
  } else if (view.hold === 'saw') {
    view.right.place({ shoulder: view.right.shoulder, contact, along: dir(0, 0.25, 1), back: dir(1, 0.12, 0), grip: new Vector3(0, -0.046, 0.065), pole: new Vector3(1, -1.2, -0.2) });
  } else if (blade) {
    // 柄を握る: 指は刃の側から巻き、親指は柄の左側、人差し指は鍔の近く
    view.right.place({ shoulder: view.right.shoulder, contact, along: dir(1, 0, 0), back: dir(0, 1, 0), grip: view.handGrip ?? new Vector3(0, -0.035, 0.06), pole: new Vector3(1, -1.2, -0.2) });
  } else {
    view.right.place({ shoulder: view.right.shoulder, contact, along: dir(0, -1, 0), back: dir(1, 0, 0), grip: view.handGrip ?? new Vector3(0, -0.035, 0.06), pole: new Vector3(1, -1.2, -0.2) });
  }
  if (view.left && view.fore) {
    view.left.blendShape(HAND_SHAPES.foreGrip, deltaSeconds);
    view.left.place({ shoulder: view.left.shoulder, contact: Vector3.TransformCoordinates(view.fore, toHolder), along: dir(0, 0, 1), back: dir(0, 1, 0), grip: new Vector3(0, -0.03, 0.07), pole: new Vector3(-1, -1.2, -0.3) });
  }
  view.root.setEnabled(show > 0.02);
}
