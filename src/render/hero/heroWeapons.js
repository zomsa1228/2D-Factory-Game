/**
 * heroWeapons.js — 主人公が武器（短剣・剣・ボルトアクションライフル・アサルトライフル）を手に持ち、振る・構えて撃つ動き（2026-12-03）。
 *
 * - 武器のモデルはアイテムと同じもの（itemModels.js）を大きくして、右手の位置に毎フレーム置く（骨の子にはしない。
 *   GLB は左右反転の下にあるため、世界の座標で向きを決める）。
 * - 腕は 2 本の骨の IK（肩→ひじ→手首）で、キーポーズ（体の座標）へ寄せる。重み 0 ではモーキャプの腕のまま。
 * - 剣・短剣: 振りかぶり → 打ち込み → 振り抜き → 体の右側の構えへ戻す。続けて振ると SLASHES の順に型が変わる（仕様 #748）。
 *   当たる瞬間（contact）は打ち込みの途中。ゲーム側はこの時刻に当たり判定と音を出す。
 * - 銃: 構え（ボルトアクションライフルは両手で前へ、ライフルは肩付け）へ素早く上げ、撃つと反動で跳ねる。撃ったあと少し構えたまま待って下ろす。
 *   ライフルは構えていなくても両手で低く持つ。
 * - 使っていない間は背中に背負う（2026-12-03 ユーザー指示）。重い側（切っ先・銃口・つるはしの頭）を下へ向ける。
 *   剣は振っている間と振り終えて少しの間、銃は構えている間だけ手に持つ。つるはし・斧は採掘中だけ GLB の道具を手に持つ。クワ・鎌は剣と同じ（2026-12-24 ユーザー指示「使うときだけ取り出す」）。
 * - ボルトアクションは左手で先台を支えたまま、右手でボルトを引いて押す。レバーアクションは右手でレバーを下へ開いて戻す（仕様 #747・#748）。ライフルは弾倉を外して入れ替え、ボルトを引くリロード（2026-12-03）。
 *   音はこの動きの瞬間に ctx.cue(name) で知らせる（boltAction / magOut / magIn / boltRelease）。
 * - チェーンソー: 押している間だけ両手で腰の前に構え、回っている間はバーを下げて左右にゆっくり振り、細かく震わせる（2026-12-03）。
 * - 刃の軌跡は細く薄い帯を一瞬だけ（攻撃エフェクトは控えめに、というユーザー指示）。
 *
 * 体の座標（root のローカル）: -Z が正面、+X がキャラの左、+Y が上。
 */
const { Vector3, Quaternion, Matrix } = BABYLON;

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const smooth = (x) => x * x * (3 - 2 * x);
const v3 = (a) => new Vector3(a[0], a[1], a[2]);
const nrm = (a) => v3(a).normalize();

/** 武器ごとの持ち方。点はアイテムモデルの座標（+Z が刃先・銃口の向き） */
export const WEAPON_SPECS = {
  // back: 背負うときの置き方。center = モデルのどの点を背中の位置に合わせるか、dir = 重い側の向き（胴の座標: x 左・y 上・z 背中側）
  tool_hand_tool: { kind: 'tool', scale: 1.7, grip: [0, 0.015, -0.1], back: { center: [0, 0, 0], dir: [0.38, -0.92, 0] } },
  // 装備枠のピッケル・斧（2026-12-03）。背中だけ（採掘中は GLB の道具を手に持つ）。頭を下へ
  pickaxe: { kind: 'tool', scale: 1.7, grip: [0, 0.015, -0.1], back: { center: [0, 0, 0], dir: [0.38, -0.92, 0] } },
  axe: { kind: 'tool', scale: 1.7, grip: [-0.049, 0, -0.12], back: { center: [0, 0, 0], dir: [0.38, -0.92, 0] } },
  // クワ・鎌（2026-12-23）: 振りは刃物と同じ仕組み
  hoe: { kind: 'blade', tool: true, scale: 1.9, slim: 0.75, gripRadius: 0.022, grip: [0, 0.014, -0.16], base: [0, 0, 0.1], tip: [0, -0.06, 0.2], back: { center: [0, 0, 0], dir: [0.38, -0.92, 0] } },
  sickle: { kind: 'blade', tool: true, scale: 1.7, slim: 0.8, gripRadius: 0.023, grip: [0, 0.016, -0.12], base: [0.02, 0, 0.06], tip: [0.12, 0, 0.16], back: { center: [0, 0, 0], dir: [0.38, -0.92, 0] } },
  dagger: { kind: 'blade', scale: 1.5, grip: [0, 0.006, -0.1], base: [0, 0.006, -0.03], tip: [0, 0.006, 0.155], back: { center: [0, 0, 0.03], dir: [0.3, -0.95, 0] } },
  sword: { kind: 'blade', scale: 2.1, grip: [0, 0.006, -0.177], base: [0, 0.006, -0.06], tip: [0, 0.006, 0.21], back: { center: [0, 0, 0.03], dir: [0.38, -0.92, 0] } },
  // ボルトアクションライフル（id は古いセーブのため pistol のまま。2026-12-05 ユーザー「単発銃はピストルではなくライフル」）
  // bolt = ボルトハンドルの位置（閉じた所）。撃つたび・リロードで右手が引いて押す
  pistol: { kind: 'gun', scale: 1.15, grip: [0, 0.02, -0.08], fore: [0, 0.075, 0.14], butt: [0, 0.07, -0.28], muzzle: [0, 0.125, 0.43], bolt: [0.04, 0.14, -0.04], clipGuide: [0, 0.165, -0.0], recoil: 0.9, back: { center: [0, 0.12, 0.06], dir: [-0.4, -0.92, 0] } },
  // チェーンソー: 右手で後ろハンドル、左手で上ハンドル。背負うときは重いエンジンを下（バーを上）へ
  chainsaw: { kind: 'saw', scale: 1.45, gripRadius: 0.023, grip: [0, 0.125, -0.15], fore: [0.01, 0.171, 0.02], muzzle: [0, 0.054, 0.3], back: { center: [0, 0.08, 0.05], dir: [-0.35, 0.93, 0] } },
  // 槍（2026-12-05）: 刃物と同じ扱いで、振りの代わりに真っすぐ突く
  spear: { kind: 'blade', scale: 2.6, gripRadius: 0.026, grip: [0, 0.012, -0.12], base: [0, 0.012, 0.18], tip: [0, 0.012, 0.32], back: { center: [0, 0, 0], dir: [0.3, 0.95, 0] } },
  // ショットガン（2026-12-05）: ライフルと同じ肩付けの両手持ち。先台（ポンプ）は fore
  shotgun: { kind: 'gun', scale: 1.15, grip: [0, 0.02, -0.07], fore: [0, 0.07, 0.12], butt: [0, 0.065, -0.25], muzzle: [0, 0.125, 0.33], recoil: 1.2, back: { center: [0, 0.12, 0.04], dir: [-0.4, -0.92, 0] } },
  // 弓・釣り竿（2026-12-24 ユーザー指示: 三人称でも背中と手に見せる）。弓はモデルの -X が矢の向き、Z が弓の縦
  bow: { kind: 'bow', scale: 2.1, gripRadius: 0.029, grip: [-0.038, 0.02, 0], string: [0.045, 0.02, 0], muzzle: [-0.05, 0.02, 0], back: { center: [0.02, 0, 0], dir: [0.38, -0.92, 0] } },
  fishing_rod: { kind: 'rod', scale: 2.6, gripRadius: 0.027, grip: [0, 0.02, -0.17], back: { center: [0, 0.02, 0], dir: [0.3, 0.95, 0] } },
  rifle: { kind: 'gun', scale: 1.12, grip: [0, 0.02, -0.07], fore: [0, 0.05, 0.05], butt: [0, 0.065, -0.25], muzzle: [0, 0.11, 0.33], recoil: 0.35, back: { center: [0, 0.12, 0.04], dir: [-0.4, -0.92, 0] } },
};

/*
 * 振りのキー（右肩からの手首の位置・刃の向き・胴のひねり）。時刻は秒。
 * twist > 0 = 右肩を後ろへ引く（振りかぶり）、< 0 = 左へ振り抜く。pole はひじの向き。
 */
export const SLASHES = { // 一人称の手前の剣・短剣・槍も同じ振りを使う（systems/fpToolView.js、2026-12-16）
  // 剣（仕様 #748）: 横振り（右肩の横から左へ）→ 横振り（左から右へ）→ 縦振り → 突き。続けて振るとこの順に出る
  sword: [
    {
      fp: 'toLeft',
      keys: [
        { t: 0.15, wrist: [-0.22, 0.0, -0.1], dir: [-0.8, 0.25, 0.35], twist: 0.5, lean: -0.02, pole: [-1, -0.5, 0.3] },
        { t: 0.24, wrist: [0.08, -0.1, -0.42], dir: [-0.1, 0, -1], twist: -0.05, lean: 0.1, pole: [-0.6, -1, 0.3] },
        { t: 0.36, wrist: [0.32, -0.16, -0.2], dir: [0.9, -0.05, -0.1], twist: -0.5, lean: 0.06, pole: [-0.4, -1, 0.4] },
      ],
      contact: 0.21, end: 0.7,
    },
    {
      fp: 'toRight',
      keys: [
        { t: 0.13, wrist: [0.28, -0.12, -0.2], dir: [0.9, 0.1, 0.1], twist: -0.5, lean: 0.04, pole: [-0.4, -1, 0.4] },
        { t: 0.22, wrist: [0.0, -0.08, -0.43], dir: [0.1, 0, -1], twist: 0, lean: 0.1, pole: [-0.6, -1, 0.3] },
        { t: 0.34, wrist: [-0.22, -0.08, -0.24], dir: [-0.9, 0.05, -0.05], twist: 0.45, lean: 0.02, pole: [-1, -0.6, 0.3] },
      ],
      contact: 0.19, end: 0.68,
    },
    { // 頭の上へ振りかぶり、正面へ振り下ろす
      fp: 'down',
      keys: [
        { t: 0.17, wrist: [0.06, 0.34, -0.04], dir: [0.05, 0.7, 0.7], twist: 0.2, lean: -0.08, pole: [-1, 0.2, -0.2] },
        { t: 0.26, wrist: [0.07, -0.04, -0.45], dir: [0, 0.15, -1], twist: -0.05, lean: 0.12, pole: [-0.7, -1, 0.2] },
        { t: 0.37, wrist: [0.07, -0.32, -0.34], dir: [0, -0.7, -0.7], twist: -0.15, lean: 0.2, pole: [-0.7, -1, 0.3] },
      ],
      contact: 0.23, end: 0.74,
    },
    { // 柄を右腰の横へ引き、剣先を正面へ向けてまっすぐ突く
      fp: 'thrust',
      keys: [
        { t: 0.16, wrist: [-0.14, -0.27, 0.0], dir: [0.12, 0.12, -1], twist: 0.45, lean: -0.02, pole: [-1, -0.3, 0.6] },
        { t: 0.24, wrist: [0.02, -0.1, -0.5], dir: [0, 0.02, -1], twist: -0.3, lean: 0.14, pole: [-0.8, -1, 0.2] },
        { t: 0.38, wrist: [0.02, -0.12, -0.43], dir: [0, 0.02, -1], twist: -0.2, lean: 0.1, pole: [-0.8, -1, 0.2] },
      ],
      contact: 0.21, end: 0.7,
    },
  ],
  dagger: [
    { // 右から左へ水平に
      fp: 'toLeft',
      keys: [
        { t: 0.07, wrist: [-0.12, -0.12, -0.22], dir: [-0.85, 0.05, -0.5], twist: 0.35, lean: 0, pole: [-1, -0.6, 0.3] },
        { t: 0.13, wrist: [0.1, -0.14, -0.4], dir: [0.15, -0.05, -1], twist: 0, lean: 0.08, pole: [-0.6, -1, 0.3] },
        { t: 0.21, wrist: [0.28, -0.18, -0.25], dir: [0.85, -0.1, -0.3], twist: -0.4, lean: 0.06, pole: [-0.4, -1, 0.4] },
      ],
      contact: 0.1, end: 0.38,
    },
    { // 左から右へ切り返す
      fp: 'toRight',
      keys: [
        { t: 0.06, wrist: [0.22, -0.18, -0.25], dir: [0.8, -0.1, -0.4], twist: -0.35, lean: 0.04, pole: [-0.4, -1, 0.4] },
        { t: 0.12, wrist: [0, -0.12, -0.43], dir: [-0.1, 0, -1], twist: 0.05, lean: 0.08, pole: [-0.6, -1, 0.3] },
        { t: 0.2, wrist: [-0.18, -0.12, -0.3], dir: [-0.85, 0.05, -0.4], twist: 0.3, lean: 0.02, pole: [-1, -0.6, 0.3] },
      ],
      contact: 0.09, end: 0.36,
    },
  ],
  hoe: [
    { // 右肩の上から足元の土へ打ち下ろし、手前へ引く
      keys: [
        { t: 0.16, wrist: [-0.12, 0.12, -0.14], dir: [-0.15, 0.8, 0.5], twist: 0.2, lean: -0.05, pole: [-1, -0.2, 0.3] },
        { t: 0.27, wrist: [0.08, -0.28, -0.38], dir: [0.05, -0.55, -0.85], twist: -0.1, lean: 0.24, pole: [-0.7, -1, 0.3] },
        { t: 0.42, wrist: [0.06, -0.32, -0.2], dir: [0.05, -0.75, -0.6], twist: 0.05, lean: 0.2, pole: [-0.7, -1, 0.4] },
      ],
      contact: 0.24, end: 0.72,
    },
  ],
  sickle: [
    { // 低い所を右から左へ刈る
      keys: [
        { t: 0.1, wrist: [-0.16, -0.32, -0.2], dir: [-0.9, -0.35, -0.4], twist: 0.35, lean: 0.14, pole: [-1, -0.6, 0.3] },
        { t: 0.19, wrist: [0.08, -0.36, -0.38], dir: [0.1, -0.45, -1], twist: 0, lean: 0.24, pole: [-0.6, -1, 0.3] },
        { t: 0.3, wrist: [0.26, -0.34, -0.22], dir: [0.85, -0.35, -0.35], twist: -0.35, lean: 0.16, pole: [-0.4, -1, 0.4] },
      ],
      contact: 0.17, end: 0.55,
    },
  ],
  spear: [
    { // 引いてから真っすぐ前へ突く（単体攻撃）
      keys: [
        { t: 0.12, wrist: [0.02, -0.12, 0.08], dir: [0.05, 0.05, -1], twist: 0.35, lean: -0.05, pole: [-1, -0.6, 0.3] },
        { t: 0.2, wrist: [-0.05, -0.08, -0.5], dir: [0, 0, -1], twist: -0.25, lean: 0.14, pole: [-0.8, -1, 0.2] },
        { t: 0.34, wrist: [-0.02, -0.1, -0.4], dir: [0, -0.05, -1], twist: -0.15, lean: 0.1, pole: [-0.8, -1, 0.2] },
      ],
      contact: 0.17, end: 0.6,
    },
  ],
};
/**
 * 三人称の剣の3連続（仕様 #748、2026-12-30 ユーザー決定）。体ごとの動き（hero.glb の sword_1〜3）で振る。一人称は上の SLASHES のまま。
 * warp = [振ってからの秒, 動きの中の秒]。当たる瞬間（contact）は前の振りと同じ速さにそろえてある。
 * hold = 振り切った姿勢で次の振りを待つ終わり、end = 構えへ戻り終わる時刻、
 * step = [振ってからの秒, 前へ進んだ距離 m]（元の動きの踏み込み。主人公を動かすのは player.js の lunge）
 */
export const COMBOS = {
  sword: [
    { clip: 'sword_1', warp: [[0, 0], [0.43, 0.43]], contact: 0.21, trail: [0.1, 0.36], hold: 0.64, end: 0.9, step: [[0, 0], [0.067, 0.242], [0.133, 0.496], [0.2, 0.678], [0.267, 0.779], [0.333, 0.829]] },
    { clip: 'sword_2', warp: [[0, 0], [0.19, 0.225], [0.5, 0.53]], contact: 0.19, trail: [0.1, 0.32], hold: 0.64, end: 0.9 },
    { clip: 'sword_3', warp: [[0, 0], [0.23, 0.65], [0.73, 1.15]], contact: 0.23, trail: [0.03, 0.36], hold: 0.73, end: 1.05, step: [[0, 0], [0.024, 0.042], [0.047, 0.198], [0.071, 0.453], [0.094, 0.704], [0.118, 0.846], [0.165, 0.944], [0.189, 1.058], [0.212, 1.256], [0.247, 1.389], [0.313, 1.437]] },
  ],
};
/** [[t, 値], …] を t で直線補間する（端は止める） */
export function along(points, t) {
  let i = 1;
  while (i < points.length - 1 && t > points[i][0]) i += 1;
  const [t0, v0] = points[i - 1]; const [t1, v1] = points[i];
  return v0 + (v1 - v0) * clamp((t - t0) / (t1 - t0), 0, 1);
}
/** 続けて振ったとみなす間（前の振りの振り抜きからこの秒数以内なら、次の型へ） */
const COMBO_WINDOW = 0.45;

/** 銃の構え。wrist は右肩から、butt は右肩からの床尾の位置（肩付け） */
const GUN_POSES = {
  pistol: {
    aim: { wrist: [0.07, -0.01, -0.42], twist: 0.1, pole: [-0.6, -1, 0.2], leftFromRight: [0.065, -0.03, 0.03], leftPole: [0.6, -1, 0.2] },
  },
  rifle: {
    ready: { wrist: [0.1, -0.27, -0.2], dir: [0.45, -0.35, -0.8], twist: 0.3, pole: [-0.8, -1, 0.3], leftPole: [0.4, -1, 0.1] },
    aim: { butt: [0.05, 0.01, -0.01], twist: 0.85, pole: [-1, -0.6, 0.2], leftPole: [0.3, -1, 0.1] },
  },
};
GUN_POSES.shotgun = GUN_POSES.rifle;
GUN_POSES.pistol = GUN_POSES.rifle;
// 拳銃・リボルバー（2026-12-10）: 低く持つときは右手で前下へ、構えると両手で顔の前へ突き出す（床尾の代わりに体の前の点を使う）
GUN_POSES.handgun = {
  ready: { wrist: [0.06, -0.34, -0.2], dir: [0.15, -0.55, -0.82], twist: 0.05, pole: [-0.8, -1, 0.3], leftPole: [0.6, -1, 0.1] },
  aim: { butt: [0.1, 0.02, 0.04], twist: 0.05, pole: [-0.7, -1, 0.1], leftPole: [0.7, -1, 0.1] },
};

const AIM_RAISE = 0.11; // 構えるまでの秒数
const AIM_LOWER = 0.28;
const AIM_HOLD = 1.1; // 撃ったあと構えたままでいる秒数
/** 単発銃のコッキング（撃ってからの秒数）。sound で音を鳴らすと 0.16 秒後に引く・0.46 秒後に戻す音 */
const COCK = { sound: 0.38, end: 1.0 };
/** 剣・短剣の構え（右手首は右肩から、左手首は左肩から。体の座標）: 右肩の横に置き、剣先は正面やや上、刃は前。左手は体の左側 */
const BLADE_STANCE = { wrist: [-0.05, -0.2, -0.22], dir: [0.08, 0.66, -0.75], pole: [-0.8, -1, 0.3], left: [0.14, -0.33, -0.12], leftPole: [0.7, -0.6, 0.6] };
/** ライフルのリロード（1.8 秒の動き。実際の秒数に合わせて伸び縮み） */
// 音の瞬間は素材の頭の無音を見込んで早める（弾倉を外す音の山 0.24 秒・はめる音 0.32 秒・ボルト 0.2 秒）
const RELOAD = { base: 1.8, cues: [[0.18, 'magOut'], [0.92, 'magIn'], [1.3, 'boltRelease']] };
/** 背中から手へ動かす秒数（2026-12-24 ユーザー決定）。攻撃・採掘の始まりは待たせない */
const DRAW_SECONDS = 0.1;
/** 弓の構え（体の座標。2026-12-25 ユーザーの参考写真）: 体を横に向け、左手首は左肩から前へまっすぐ伸ばし、右手は弦を顔の横まで引いて、ひじを矢の後ろへ出す（m） */
const BOW_POSE = { wrist: [-0.02, 0.0, -0.5], twist: 0.8, tilt: 0.25, pull: 0.4, leftPole: [0.8, -1, 0.1], pole: [-0.5, 0.2, 1] };
/** 釣り竿の持ち方（右肩からの手首・竿の向き） */
const ROD_POSE = { wrist: [0.04, -0.3, -0.3], dir: [0.02, 0.5, -0.85], pole: [-0.7, -1, 0.3] };
/** 手首が曲がる範囲: 前腕の向きと、にぎった物の向き（親指側）の角度（ラジアン） */
const WRIST_BEND = { min: 0.66, max: 2.2 };
/** 普通ににぎった手の穴の半径（m）。これより太い物は手を開いてにぎる */
const FIST_RADIUS = 0.017;
/** 手の中で物が傾いてよい角度（手首だけで足りない分） */
const GRIP_TILT = 0.44;
/** 銃の握りの向き（銃の座標: 上・前）。ピストル形の握りと、銃床の細い所をつかむ銃 */
const GUN_GRIP = { pistol: [0, 0.94, 0.34], stock: [0, 0.6, 0.8] };
const HAND_LINGER = 0.45; // 振り終えてから背中へ戻すまでの秒数（続けて振れるように）
/** 背負う位置（胸の骨から: y 上、z 背中側） */
const BACK_OFFSET = { y: -0.06, z: 0.12 };

/** 銃床の細い所をつかむ銃か（昔ながらの小銃・レバー式・散弾銃） */
const STOCK_GRIP = (spec) => ['bolt', 'lever', 'rifle'].includes(spec.gunClass) || (spec.gunClass === 'shotgun' && ['break', 'tube_pump', 'tube_semi'].includes(spec.style)) || (spec.gunClass === 'sniper' && spec.style === 'clip');

/** Catmull-Rom（端は片側を複製） */
function catmull(p0, p1, p2, p3, u) {
  const u2 = u * u; const u3 = u2 * u;
  return p1.scale(1).add(p2.subtract(p0).scale(0.5 * u))
    .add(p0.scale(1).subtract(p1.scale(2.5)).add(p2.scale(2)).subtract(p3.scale(0.5)).scale(u2))
    .add(p1.scale(1.5).subtract(p0.scale(0.5)).subtract(p2.scale(1.5)).add(p3.scale(0.5)).scale(u3));
}

/** 手でにぎれる太さになるよう、柄（頭より手前）だけを細くする。アイコンや一人称のモデルは変えない */
function slimHandle(mesh, spec) {
  if (mesh.metadata?.slimmed) return;
  mesh.makeGeometryUnique?.();
  const kind = BABYLON.VertexBuffer.PositionKind;
  const p = mesh.getVerticesData(kind);
  if (!p) return;
  const [cx, cy] = spec.grip;
  for (let i = 0; i < p.length; i += 3) {
    if (p[i + 2] > spec.base[2] || Math.hypot(p[i] - cx, p[i + 1] - cy) > 0.03) continue;
    p[i] = cx + (p[i] - cx) * spec.slim;
    p[i + 1] = cy + (p[i + 1] - cy) * spec.slim;
  }
  mesh.setVerticesData(kind, p, false);
  mesh.metadata = { ...(mesh.metadata ?? {}), slimmed: true };
}

/** 振りの時刻 t の姿勢（キーの間を曲線でつなぐ）。w は腕を寄せる重み */
function slashPose(slash, t) {
  const keys = slash.keys;
  const first = keys[0]; const last = keys[keys.length - 1];
  let w = 1;
  if (t < first.t) w = smooth(clamp(t / first.t, 0, 1));
  else if (t > last.t) w = 1 - smooth(clamp((t - last.t) / (slash.end - last.t), 0, 1));
  const tt = clamp(t, first.t, last.t);
  let i = 0;
  while (i < keys.length - 2 && tt > keys[i + 1].t) i += 1;
  const a = keys[i]; const b = keys[i + 1];
  let u = (tt - a.t) / (b.t - a.t);
  // 打ち込み（最初の区間）は加速して振り抜く
  u = i === 0 ? u * u * (1.6 - 0.6 * u) : smooth(u);
  const k0 = keys[Math.max(0, i - 1)]; const k3 = keys[Math.min(keys.length - 1, i + 2)];
  const lerpN = (name) => catmull(nrm(k0[name]), nrm(a[name]), nrm(b[name]), nrm(k3[name]), u).normalize();
  return {
    w,
    wrist: catmull(v3(k0.wrist), v3(a.wrist), v3(b.wrist), v3(k3.wrist), u),
    dir: lerpN('dir'),
    pole: lerpN('pole'),
    twist: a.twist + (b.twist - a.twist) * u,
    lean: a.lean + (b.lean - a.lean) * u,
    // 刃の平らな面は振りの面に直交させる（刃筋を立てる）
    flat: Vector3.Cross(nrm(first.dir), nrm(keys[1].dir)).normalize(),
  };
}

/**
 * @param scene
 * @param ctx { root, nodes, updateChain, turnToward, addRot }
 */
export function createWeaponRig(scene, ctx) {
  const { root, nodes } = ctx;
  const st = {
    id: null, spec: null, mesh: null,
    slashIndex: 1, slashAge: 10, slash: null, handTimer: 0,
    cockAge: 10, reloadAge: 10, reloadDur: 0,
    aiming: false, aimW: 0, aimHold: 0, recoilAge: 10, readyW: 0,
    sawHeld: false, sawRunning: false, sawW: 0, sawRun: 0, sawTime: 0, sawPull: Vector3.Zero(),
    axes: null,
    held: false, drawAge: 10, leaving: false, charge: 0, using: false,
  };

  /* ---- 刃の軌跡（細く薄い帯。0.1秒で消える） ---- */
  const TRAIL_N = 10;
  const trail = new BABYLON.Mesh('hero_blade_trail', scene);
  const trailPos = new Float32Array(TRAIL_N * 2 * 3);
  const trailCol = new Float32Array(TRAIL_N * 2 * 4);
  const trailIdx = [];
  for (let i = 0; i < TRAIL_N - 1; i += 1) {
    const a = i * 2; trailIdx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }
  const vd = new BABYLON.VertexData();
  vd.positions = trailPos; vd.colors = trailCol; vd.indices = trailIdx;
  vd.applyToMesh(trail, true);
  const trailMat = new BABYLON.StandardMaterial('hero_blade_trail_mat', scene);
  trailMat.disableLighting = true;
  trailMat.emissiveColor = new BABYLON.Color3(0.92, 0.96, 1);
  trailMat.backFaceCulling = false;
  trailMat.alpha = 0.999; // 頂点の A で薄くする
  trail.material = trailMat;
  trail.hasVertexAlpha = true;
  trail.useVertexColors = true;
  trail.isPickable = false;
  trail.alwaysSelectAsActiveMesh = true;
  trail.metadata = { noShadow: true };
  trail.setEnabled(false);
  const samples = []; // { base, tip, age }

  const boneAxis = (name, child) => {
    const n = nodes[name]; const c = nodes[child];
    ctx.updateChain(c);
    const d = c.getAbsolutePosition().subtract(n.getAbsolutePosition());
    return { local: Vector3.TransformNormal(d, Matrix.Invert(n.getWorldMatrix())).normalize(), len: d.length() };
  };

  const ensureAxes = () => {
    if (st.axes) return;
    st.axes = {};
    for (const side of ['R', 'L']) st.axes[side] = { ua: boneAxis(`upper_arm.${side}`, `forearm.${side}`), fa: boneAxis(`forearm.${side}`, `hand.${side}`) };
  };

  const toWorldP = (p) => Vector3.TransformCoordinates(p, root.getWorldMatrix());
  const toWorldN = (p) => Vector3.TransformNormal(p, root.getWorldMatrix()).normalize();
  const up3 = () => toWorldN(new Vector3(0, 1, 0));
  const twistQ = new Quaternion();
  const rotByTwist = (v, twist) => {
    // 体の座標で Y 軸回り（twist > 0 = 右肩が後ろへ）
    Quaternion.RotationAxisToRef(Vector3.Up(), twist * TWIST_SIGN, twistQ);
    return v.rotateByQuaternionToRef(twistQ, new Vector3());
  };

  /** 胴をひねった分だけ首と頭を戻し、ねらう方（正面）を見たままにする */
  const faceFront = (twist) => { ctx.addRot('neck', Vector3.Up(), -twist * BONE_TWIST * 0.4); ctx.addRot('head', Vector3.Up(), -twist * BONE_TWIST * 0.5); };
  /** 胴をひねる（twist > 0 = 右肩を後ろへ、左肩を前へ） */
  const twistBody = (twist) => { for (const [bone, k] of [['spine', 0.3], ['chest', 0.3], ['upper_chest', 0.4]]) ctx.addRot(bone, Vector3.Up(), twist * BONE_TWIST * k); };

  /** 腕の 2 本 IK: 肩 S から手首 target へ。pole はひじを出す向き（世界）。w で今の手首から寄せる */
  const solveArm = (side, target, pole, w) => {
    if (w <= 1e-3) return;
    const ua = nodes[`upper_arm.${side}`]; const fa = nodes[`forearm.${side}`]; const hand = nodes[`hand.${side}`];
    const ax = st.axes[side];
    ctx.updateChain(hand);
    const S = ua.getAbsolutePosition().clone();
    const H0 = hand.getAbsolutePosition().clone();
    const T = Vector3.Lerp(H0, target, w);
    const a = ax.ua.len; const b = ax.fa.len;
    let toT = T.subtract(S);
    let c = toT.length();
    const maxC = (a + b) * 0.999;
    if (c > maxC) { toT = toT.scale(maxC / c); c = maxC; }
    const dir = toT.scale(1 / Math.max(c, 1e-5));
    const cosA = clamp((a * a + c * c - b * b) / (2 * a * Math.max(c, 1e-5)), -1, 1);
    const along = a * cosA; const perp = a * Math.sqrt(1 - cosA * cosA);
    let pp = pole.subtract(dir.scale(Vector3.Dot(pole, dir)));
    if (pp.length() < 1e-4) pp = new Vector3(0, -1, 0);
    pp.normalize();
    const E = S.add(dir.scale(along)).add(pp.scale(perp));
    ctx.turnToward(ua, ax.ua.local, E.subtract(S).normalize(), 1);
    ctx.updateChain(fa);
    const E2 = fa.getAbsolutePosition();
    ctx.turnToward(fa, ax.fa.local, S.add(toT).subtract(E2).normalize(), 1);
    ctx.updateChain(hand);
  };

  /** 手の穴の中心（手の骨の座標）。太い物をにぎるときは指先の側へずれる */
  const open = { R: 0, L: 0 };
  const fistLocal = (side) => ctx.fists[side].center.add(ctx.fists[side].fingersStep.scale(open[side]));
  /** にぎる物の半径（m）に合わせて手を開く */
  const gripSize = (side, radius) => { open[side] = ctx.openHand(side, (radius ?? 0) - FIST_RADIUS); };
  /** にぎった手の穴の中心（世界） */
  const fistCenter = (side) => {
    const hand = nodes[`hand.${side}`];
    ctx.updateChain(hand);
    return Vector3.TransformCoordinates(fistLocal(side), hand.getWorldMatrix());
  };
  /**
   * 手首を回して、にぎった手の穴（小指側→親指側）を握る物の向き axis（世界）に合わせる。
   * 指は前腕の先の方へ向けたまま、手首が曲がる範囲（WRIST_BEND）で止め、足りない分は手の中の傾き（GRIP_TILT）で補う。
   * hint は axis が前腕とほとんど平行なときに親指を倒す向き。
   * @returns {BABYLON.Vector3} 握れる向き（axis そのものか、手首の限界まで寄せた向き）
   */
  const orientHand = (side, axis, hint) => {
    const hand = nodes[`hand.${side}`]; const fa = nodes[`forearm.${side}`]; const fist = ctx.fists[side];
    ctx.updateChain(hand);
    const F = hand.getAbsolutePosition().subtract(fa.getAbsolutePosition()).normalize();
    const D = axis.normalizeToNew();
    const across = (v) => v.subtract(F.scale(Vector3.Dot(v, F)));
    const u = across(D).add(across(hint).scale(0.25)).normalize();
    const want = Math.acos(clamp(Vector3.Dot(D, F), -1, 1));
    const angle = clamp(want, WRIST_BEND.min, WRIST_BEND.max);
    const thumb = F.scale(Math.cos(angle)).add(u.scale(Math.sin(angle)));
    const fingers = F.scale(Math.sin(angle)).subtract(u.scale(Math.cos(angle)));
    const place = () => {
      ctx.turnToward(hand, fist.thumb, thumb, 1);
      ctx.updateChain(hand);
      ctx.turnToward(hand, fist.fingers, fingers, 1);
      ctx.updateChain(hand);
    };
    // 手首だけでねじると袖口がつぶれるので、ねじれの半分を前腕に分ける
    const now = across(Vector3.TransformNormal(fist.thumb, hand.getWorldMatrix())).normalize();
    const twist = Math.atan2(Vector3.Dot(Vector3.Cross(now, u), F), Vector3.Dot(now, u));
    const half = now.scale(Math.cos(twist / 2)).add(Vector3.Cross(F, now).scale(Math.sin(twist / 2)));
    const local = Vector3.TransformNormal(now, Matrix.Invert(fa.getWorldMatrix())).normalize();
    ctx.turnToward(fa, local, half, 1);
    ctx.updateChain(hand);
    place();
    const off = Math.acos(clamp(Vector3.Dot(thumb, D), -1, 1));
    if (off <= GRIP_TILT) return D;
    return Vector3.Lerp(thumb, D, GRIP_TILT / off).normalize();
  };
  /** 手の穴の中心が point に来るように腕を伸ばし、穴の向きを axis に合わせる（重み w で寄せる） */
  const reachGrip = (side, point, axis, hint, pole, w = 1) => {
    if (w <= 1e-3) return;
    const hand = nodes[`hand.${side}`];
    ctx.updateChain(hand);
    const from = hand.getAbsolutePosition().clone();
    let target = point.subtract(Vector3.TransformNormal(fistLocal(side), hand.getWorldMatrix()));
    const place = (goal) => {
      solveArm(side, Vector3.Lerp(from, goal, w), pole, 1);
      orientHand(side, axis, hint);
    };
    // 腕を動かすと手首の向きも変わるので、手の穴が点に合うまで少しずつ寄せる。行き過ぎたら一番近かった所に戻す
    let best = null;
    let least = Infinity;
    for (let i = 0; i < 9; i += 1) {
      place(target);
      if (w < 1 && i >= 2) return;
      const gap = point.subtract(fistCenter(side));
      const miss = gap.length();
      if (miss < least) { least = miss; best = target; }
      if (miss < 0.004) return;
      target = w < 1 ? point.subtract(fistCenter(side).subtract(hand.getAbsolutePosition())) : target.add(gap.scale(i < 2 ? 1 : 0.5));
    }
    place(best);
  };

  /**
   * 左手で支える所（銃の座標）。先台の点に手が届かない長い銃は、届く所まで手前へずらす（弾倉より前）。
   * 高さは銃の下の面に手のひらが当たる所
   */
  const foreHold = (spec) => {
    if (spec.pose === 'handgun' || !spec.fore) return spec.fore;
    const profile = st.mesh.metadata?.gun?.profile;
    const ax = st.axes.L;
    const reach = ax.ua.len + ax.fa.len + 0.045;
    ctx.updateChain(nodes['upper_arm.L']);
    const shoulder = nodes['upper_arm.L'].getAbsolutePosition();
    const at = (z) => {
      const bottom = profile ? profile.bottom(z - 0.02, z + 0.02) : NaN;
      return [spec.fore[0], Number.isFinite(bottom) && Math.abs(bottom - spec.fore[1]) < 0.08 ? bottom + 0.022 : spec.fore[1], z];
    };
    const nearest = Math.min(spec.fore[2], (spec.mag?.[2] ?? 0) + 0.075);
    for (let z = spec.fore[2]; z > nearest; z -= 0.02) if (weaponPoint(at(z)).subtract(shoulder).length() < reach) return at(z);
    return at(nearest);
  };

  /** 武器を置く: 握りの点を手の穴の中心に、向きは dir（刃先・銃口）・up。side = 持つ手 */
  const placeWeapon = (dir, up, side = 'R') => {
    const palm = fistCenter(side);
    let y = up.subtract(dir.scale(Vector3.Dot(up, dir)));
    if (y.length() < 1e-4) y = Vector3.Cross(dir, Vector3.Right());
    y.normalize();
    const x = Vector3.Cross(y, dir).normalize();
    const q = Quaternion.RotationQuaternionFromAxis(x, y, dir);
    const m = st.mesh;
    m.rotationQuaternion = m.rotationQuaternion ?? new Quaternion();
    m.rotationQuaternion.copyFrom(q);
    const s = st.spec.scale;
    m.scaling.setAll(s);
    const g = v3(st.spec.grip).scale(s).rotateByQuaternionToRef(q, new Vector3());
    m.position.copyFrom(palm.subtract(g));
    m.computeWorldMatrix(true);
  };
  /** 背中に背負う: 胴の向き（首・両肩の位置から作る）に合わせ、重い側を下へ */
  const placeOnBack = () => {
    const chest = nodes.upper_chest; const neck = nodes.neck; const ul = nodes['upper_arm.L']; const ur = nodes['upper_arm.R'];
    ctx.updateChain(neck); ctx.updateChain(ul); ctx.updateChain(ur);
    const C = chest.getAbsolutePosition();
    const Y = neck.getAbsolutePosition().subtract(C).normalize();
    let X = ul.getAbsolutePosition().subtract(ur.getAbsolutePosition());
    X = X.subtract(Y.scale(Vector3.Dot(X, Y))).normalize();
    const Z = Vector3.Cross(X, Y).normalize(); // 背中側
    const b = st.spec.back;
    const dir = X.scale(b.dir[0]).add(Y.scale(b.dir[1])).add(Z.scale(b.dir[2])).normalize();
    // 平らな面を背中に沿わせる（モデルの上 = 背中の外側）
    let y = Z.subtract(dir.scale(Vector3.Dot(Z, dir))).normalize();
    const x = Vector3.Cross(y, dir).normalize();
    const q = Quaternion.RotationQuaternionFromAxis(x, y, dir);
    const m = st.mesh;
    m.rotationQuaternion = m.rotationQuaternion ?? new Quaternion();
    m.rotationQuaternion.copyFrom(q);
    const s = st.spec.scale;
    m.scaling.setAll(s);
    const anchor = C.add(Y.scale(BACK_OFFSET.y)).add(Z.scale(BACK_OFFSET.z));
    const c = v3(b.center).scale(s).rotateByQuaternionToRef(q, new Vector3());
    m.position.copyFrom(anchor.subtract(c));
    m.computeWorldMatrix(true);
    y = null;
  };
  /** 時刻つきの点の列（[t, () => 世界座標]）を t で補間する */
  const keyed = (keys, t) => {
    if (t <= keys[0][0]) return keys[0][1]();
    for (let i = 0; i < keys.length - 1; i += 1) {
      const [t0, f0] = keys[i]; const [t1, f1] = keys[i + 1];
      if (t <= t1) return Vector3.Lerp(f0(), f1(), smooth((t - t0) / Math.max(1e-4, t1 - t0)));
    }
    return keys[keys.length - 1][1]();
  };
  /** 動きの中の音の瞬間（前のフレームから今のフレームの間に来たもの）を知らせる */
  const cues = (list, from, to) => { for (const [t, name] of list) if (from < t && to >= t) ctx.cue?.(name); };
  const weaponPoint = (p) => Vector3.TransformCoordinates(v3(p), st.mesh.getWorldMatrix());

  const api = {
    get id() { return st.id; },
    /** 手首を握る物の向きへ回す・手の穴を握る所へ届かせる（ピッケル・斧の両手でも使う） */
    orientHand,
    solveArm(...args) { ensureAxes(); solveArm(...args); },
    reachGrip(...args) { ensureAxes(); reachGrip(...args); },
    /** 武器を手に持っているか（背負っている間は false） */
    get inHand() { return Boolean(st.id && st.held); },
    /** 武器を持つ（id = アイテムID、mesh = buildItemModel の結果）。null で手放す */
    set(id, mesh) {
      if (st.mesh && st.mesh !== mesh) st.mesh.dispose();
      // 銃（2026-12-10）はモデルに持ち方（metadata.weaponSpec）が付いてくる
      const spec = mesh?.metadata?.weaponSpec ?? (id ? WEAPON_SPECS[id] : null);
      const same = Boolean(id && spec && st.id === id); // 銃の読み込み・付け替えで作り直しただけなら、取り出しをやり直さない
      st.id = id && spec ? id : null;
      st.spec = st.id ? spec : null;
      st.mesh = st.id ? mesh : null;
      if (mesh && !st.id) mesh.dispose();
      if (st.mesh && spec.slim) slimHandle(st.mesh, spec);
      if (st.mesh) {
        st.mesh.isPickable = false;
        st.mesh.alwaysSelectAsActiveMesh = true;
      }
      st.slashAge = 10; st.slash = null; st.aimW = 0; st.aimHold = 0; st.recoilAge = 10;
      st.cockAge = 10; st.reloadAge = 10; st.reloadDur = 0;
      st.sawHeld = false; st.sawRunning = false; st.sawW = 0; st.sawRun = 0; st.sawPull = Vector3.Zero();
      if (!same) { st.held = false; st.drawAge = 10; st.charge = 0; st.using = false; st.handTimer = 0; }
      st.leaving = false;
      samples.length = 0; trail.setEnabled(false);
    },
    /** チェーンソーを構えているか（押している間）・回っているか */
    setSawing(held, running) { st.sawHeld = Boolean(held); st.sawRunning = Boolean(held && running); },
    /** 振る。当たる瞬間までの秒数を返す（銃や持っていないときは 0） */
    slash() {
      const list = st.spec?.kind === 'blade' ? COMBOS[st.id] ?? SLASHES[st.id] : null;
      if (!list) return 0;
      const prev = st.slash;
      const combo = prev && st.slashAge < (prev.clip ? prev.end : prev.keys[prev.keys.length - 1].t + COMBO_WINDOW);
      st.slashIndex = combo ? (st.slashIndex + 1) % list.length : 0;
      st.slash = list[st.slashIndex];
      st.slashAge = 0;
      samples.length = 0;
      return st.slash.contact;
    },
    /** 体ごとの動き（COMBOS）で振っているときの、dt 秒後の動きの名前・時刻・重み。それ以外は null */
    bodyMotion(dt) {
      const { slash } = st;
      const age = st.slashAge + dt;
      if (!slash?.clip || !st.mesh || age >= slash.end) return null;
      return { clip: slash.clip, t: along(slash.warp, age), w: 1 - smooth(clamp((age - slash.hold) / (slash.end - slash.hold), 0, 1)), age };
    },
    /** 振るのをやめて、すぐ背中へ戻す（素手の動きを始めるとき） */
    stow() { st.slash = null; st.slashAge = 10; st.handTimer = 0; st.held = false; },
    /** 今の振り（SLASHES の1つ: keys・contact・end）。一人称の手前の剣も同じ振りを使う（2026-12-16） */
    currentSlash() { return st.slash ?? null; },
    /** 構えているか（押している間など）。true の間は構え続ける。charge = 弓の引き絞り（0〜1） */
    setAiming(on, charge = 0) { st.aiming = Boolean(on); st.charge = clamp(charge, 0, 1); },
    /** 銃で殴る・銃剣で突く（量は systems/gunMelee.js: thrust = 突き出す -1〜1、bash = 横に倒す 0〜1、charging = 突撃中）。その間は銃を手に取る */
    setThrust({ thrust, bash, busy, charging }) {
      st.thrust = thrust; st.bash = bash; st.charging = charging;
      if (busy && st.spec?.kind === 'gun') { st.aimHold = Math.max(st.aimHold, 0.35); st.aimW = Math.max(st.aimW, 0.6); }
    },
    /** 釣り竿を使っているか（浮きを投げてから引くまで） */
    setUsing(on) { st.using = Boolean(on); },
    /** 使っていなくても、ずっと手に持つ（持ち物画面の主人公） */
    setAlwaysHeld(on) { st.alwaysHeld = Boolean(on); },
    /** 背中のピッケル・斧を手へ動かし、着いたら消す（その後は GLB の道具を見せる） */
    leaveBack() { st.leaving = true; st.drawAge = 0; },
    stayOnBack() { st.leaving = false; st.drawAge = 10; },
    /** 構えの度合い（0〜1）。1 に近ければすぐ撃てる */
    get aimWeight() { return st.spec?.kind === 'gun' ? st.aimW : 0; },
    /** 撃った: 反動と、しばらく構えたまま */
    fire() { st.recoilAge = 0; st.aimHold = AIM_HOLD; st.aimW = Math.max(st.aimW, 0.85); },
    /** 単発銃のコッキング（撃った直後に呼ぶ） */
    cock() { st.cockAge = 0; st.aimHold = Math.max(st.aimHold, COCK.end + 0.3); },
    /** 弾倉の入れ替え（seconds 秒） */
    reload(seconds, clips = null) { st.reloadAge = 0; st.reloadDur = seconds; st.reloadClips = clips ?? { count: 0, open: 0, seconds: 1 }; st.aimHold = 0; st.aiming = false; },
    get reloading() { return st.reloadAge < st.reloadDur; },
    /** 銃口の世界座標（持っていなければ null） */
    muzzle() {
      if (!st.mesh || !st.spec?.muzzle) return null;
      return weaponPoint(st.spec.muzzle);
    },

    /** 毎フレーム（モーキャプの姿勢を書き込んだあと）。moving = 歩いている度合い */
    update(dt, moving) {
      const wasHeld = st.held;
      pose(dt, moving);
      if (!st.mesh?.isEnabled(false)) return;
      if (st.held && !wasHeld) st.drawAge = 0;
      if (!st.held || st.drawAge >= DRAW_SECONDS) return;
      // 取り出し: 背中の位置から手の位置へ動かす
      st.drawAge += dt;
      const m = st.mesh;
      const w = smooth(clamp(st.drawAge / DRAW_SECONDS, 0, 1));
      const position = m.position.clone(); const rotation = m.rotationQuaternion.clone();
      placeOnBack();
      m.position.copyFrom(Vector3.Lerp(m.position, position, w));
      m.rotationQuaternion.copyFrom(Quaternion.Slerp(m.rotationQuaternion, rotation, w));
      m.computeWorldMatrix(true);
      if (st.leaving && w >= 1) api.set(null, null);
    },
    dispose() { st.mesh?.dispose(); trail.dispose(); trailMat.dispose(); },
  };

  /** 武器と腕の姿勢（使っている間は手、それ以外は背中） */
  function pose(dt, moving) {
    if (!st.mesh) { trail.setEnabled(false); return; }
    // 武器は体（root）の子ではないので、体を隠している間（車に乗っている間など）は武器も隠す（2026-12-03）
    if (!root.isEnabled()) {
      st.mesh.setEnabled(false);
      samples.length = 0; trail.setEnabled(false);
      return;
    }
    ensureAxes();
    const spec = st.spec;
    gripSize('R', 0); gripSize('L', 0);
    const rm = root.getWorldMatrix();
    const mv = clamp(moving, 0, 1);
    st.mesh.setEnabled(true);
    // 手に持つのは使っている間だけ。それ以外は背中
    if (spec.kind === 'blade') {
      st.slashAge += dt;
      const active = st.slash && st.slashAge < st.slash.end;
      if (active) st.handTimer = HAND_LINGER; else st.handTimer = Math.max(0, st.handTimer - dt);
      st.slashAge -= dt; // 下の処理で進める
    }
    if (spec.kind === 'rod') st.handTimer = st.using ? HAND_LINGER : Math.max(0, st.handTimer - dt);
    if (st.alwaysHeld && spec.kind !== 'tool') {
      // 構えずに、下げた手で持つ。長い槍と釣り竿は体の横に立てる
      const side = spec.kind === 'bow' ? 'L' : 'R';
      const long = spec.kind === 'rod' || st.id === 'spear';
      const out = side === 'R' ? -1 : 1;
      st.held = true;
      gripSize(side, spec.gripRadius);
      ctx.updateChain(nodes[`hand.${side}`]);
      const dir = toWorldN(long ? new Vector3(0.3 * out, 0.95, -0.12) : new Vector3(0.16 * out, -0.9, -0.4));
      const flat = toWorldN(new Vector3(1, 0, 0));
      placeWeapon(orientHand(side, dir, flat), spec.kind === 'gun' || spec.kind === 'saw' ? toWorldN(new Vector3(0, 0.4, -0.9)) : flat, side);
      return;
    }
    const inHand = spec.kind === 'blade' ? st.handTimer > 0
      : spec.kind === 'tool' ? st.leaving
      : spec.kind === 'rod' ? st.handTimer > 0
      : spec.kind === 'bow' ? (st.aiming || st.aimHold > 0 || st.aimW > 0.01)
      : spec.kind === 'saw' ? (st.sawHeld || st.sawW > 0.01)
      : spec.kind === 'gun' ? (st.aiming || st.aimHold > 0 || st.aimW > 0.01 || st.reloadAge < st.reloadDur || st.cockAge < COCK.end) : false;
    st.held = inHand;
    gripSize('R', inHand && spec.kind !== 'bow' ? spec.gripRadius : 0);
    gripSize('L', inHand && spec.kind === 'bow' ? spec.gripRadius : 0);
    if (!inHand) {
      st.aimW = 0; st.sawW = 0;
      samples.length = 0; trail.setEnabled(false);
      placeOnBack();
      return;
    }

    if (spec.kind === 'blade') {
      st.slashAge += dt;
      const carryDir = toWorldN(new Vector3(-0.12 - mv * 0.1, -0.78, -0.6 + mv * 1.1));
      const carryUp = toWorldN(new Vector3(1, 0, 0));
      let dir = carryDir; let up = carryUp;
      const slash = st.slash;
      const swinging = Boolean(slash && st.slashAge < slash.end);
      const body = swinging && slash.clip ? 1 - smooth(clamp((st.slashAge - slash.hold) / (slash.end - slash.hold), 0, 1)) : 0; // 体ごとの動きの重み
      const p = swinging && !slash.clip ? slashPose(slash, st.slashAge) : null;
      // 剣・短剣は振りの前後を右肩の横の構えにつなぐ（槍は真っすぐ突くだけなので使わない）
      const guard = st.id !== 'spear';
      const guardW = !guard ? 0 : swinging && slash.clip ? 1 - body : swinging ? smooth(clamp(st.slashAge / 0.08, 0, 1)) : smooth(clamp(st.handTimer / 0.2, 0, 1));
      const guardDir = guard ? toWorldN(v3(BLADE_STANCE.dir)) : carryDir;
      if (guard) { dir = Vector3.Lerp(carryDir, guardDir, guardW).normalize(); }
      if (p) {
        // 胴のひねり・前のめり（spine 0.3・chest 0.3・upper_chest 0.4）
        const tw = p.twist * p.w * TWIST_SIGN;
        twistBody(tw);
        ctx.addRot('spine', Vector3.Right(), p.lean * p.w * LEAN_SIGN);
        ctx.updateChain(nodes['hand.R']);
        const sh = nodes['upper_arm.R'].getAbsolutePosition().clone();
        const wristL = rotByTwist(p.wrist, p.twist);
        const target = sh.add(Vector3.TransformNormal(wristL, rm));
        const pole = Vector3.TransformNormal(rotByTwist(p.pole, p.twist), rm).normalize();
        const from = guard ? sh.add(Vector3.TransformNormal(v3(BLADE_STANCE.wrist), rm)) : null;
        const foldedPole = guard ? Vector3.Lerp(toWorldN(v3(BLADE_STANCE.pole)), pole, p.w).normalize() : pole;
        solveArm('R', guard ? Vector3.Lerp(from, target, p.w) : target, foldedPole, guard ? guardW : p.w);
        const sd = Vector3.TransformNormal(rotByTwist(p.dir, p.twist), rm).normalize();
        const sf = Vector3.TransformNormal(rotByTwist(p.flat, p.twist), rm).normalize();
        dir = Vector3.Lerp(dir, sd, p.w).normalize();
        // 平らな面は裏表どちらでも同じなので、構えに近い側を選んで途中で裏返らないようにする
        if (guard && Vector3.Dot(sf, carryUp) < 0) sf.scaleInPlace(-1);
        up = Vector3.Lerp(carryUp, sf, p.w).normalize();
      } else if (guard) {
        const sh = nodes['upper_arm.R'].getAbsolutePosition();
        ctx.updateChain(nodes['hand.R']);
        solveArm('R', sh.add(Vector3.TransformNormal(v3(BLADE_STANCE.wrist), rm)), toWorldN(v3(BLADE_STANCE.pole)), guardW);
      }
      if (guard) {
        // 左手は体の左側でバランスを取る
        ctx.updateChain(nodes['hand.L']);
        const shL = nodes['upper_arm.L'].getAbsolutePosition().clone();
        solveArm('L', shL.add(Vector3.TransformNormal(v3(BLADE_STANCE.left), rm)), toWorldN(v3(BLADE_STANCE.leftPole)), guardW * 0.8);
      }
      if (body > 0) {
        // 手首は動きのまま。剣は手の穴に沿わせ、刃を指の付け根の側へ向ける
        const hand = nodes['hand.R'];
        ctx.updateChain(hand);
        const own = hand.rotationQuaternion.clone();
        const clipDir = Vector3.TransformNormal(ctx.fists.R.thumb, hand.getWorldMatrix()).normalize();
        const clipUp = Vector3.Cross(clipDir, Vector3.TransformNormal(ctx.fists.R.fingers, hand.getWorldMatrix())).normalize();
        if (body < 1) {
          dir = orientHand('R', dir, up3());
          Quaternion.SlerpToRef(hand.rotationQuaternion, own, body, hand.rotationQuaternion);
          ctx.updateChain(hand);
          if (Vector3.Dot(clipUp, up) < 0) up = up.scale(-1); // 裏表は同じなので、途中で裏返さない
        }
        dir = Vector3.Lerp(dir, clipDir, body).normalize();
        up = Vector3.Lerp(up, clipUp, body).normalize();
      } else dir = orientHand('R', dir, up3());
      placeWeapon(dir, up);
      // 刃の軌跡: 振りかぶりの終わりから振り抜きまで
      const k = slash?.keys;
      const [trailFrom, trailTo] = slash?.trail ?? (k ? [k[0].t - 0.02, k[k.length - 1].t] : [1, 0]);
      const sampling = slash && st.slashAge >= trailFrom && st.slashAge <= trailTo;
      for (const s of samples) s.age += dt;
      if (sampling) samples.push({ base: weaponPoint(spec.base), tip: weaponPoint(spec.tip), age: 0 });
      while (samples.length && (samples[0].age > 0.1 || samples.length > TRAIL_N)) samples.shift();
      updateTrail();
      return;
    }

    if (spec.kind === 'tool') {
      // ピッケル・斧: 手までの行き先だけ決める（着いたら GLB の道具に替わる）
      placeWeapon(toWorldN(new Vector3(0, 0.6, -0.8)), toWorldN(new Vector3(0, 0.8, 0.6)));
      return;
    }

    if (spec.kind === 'rod') {
      const w = smooth(clamp(st.handTimer / 0.2, 0, 1));
      ctx.updateChain(nodes['hand.R']);
      const sh = nodes['upper_arm.R'].getAbsolutePosition().clone();
      solveArm('R', sh.add(Vector3.TransformNormal(v3(ROD_POSE.wrist), rm)), toWorldN(v3(ROD_POSE.pole)), w);
      placeWeapon(orientHand('R', toWorldN(v3(ROD_POSE.dir)), up3()), up3());
      return;
    }

    if (spec.kind === 'bow') {
      // 左手で弓を前に立て、右手で弦を引く（引く長さは引き絞りに合わせる）
      st.aimHold = Math.max(0, st.aimHold - dt);
      st.aimW = st.aiming || st.aimHold > 0 ? Math.min(1, st.aimW + dt / AIM_RAISE) : Math.max(0, st.aimW - dt / AIM_LOWER);
      const w = smooth(st.aimW);
      const tw = BOW_POSE.twist * w * TWIST_SIGN;
      twistBody(tw);
      faceFront(tw);
      ctx.updateChain(nodes['hand.L']); ctx.updateChain(nodes['hand.R']);
      const fwd = toWorldN(new Vector3(0, 0, -1));
      const upright = toWorldN(new Vector3(-BOW_POSE.tilt, 1, 0));
      const sh = nodes['upper_arm.L'].getAbsolutePosition().clone();
      solveArm('L', sh.add(Vector3.TransformNormal(v3(BOW_POSE.wrist), rm)), toWorldN(v3(BOW_POSE.leftPole)), w);
      orientHand('L', upright, upright);
      placeWeapon(upright, Vector3.Cross(upright, fwd.scale(-1)).normalize(), 'L');
      const nock = weaponPoint(spec.string).subtract(fwd.scale(BOW_POSE.pull * st.charge));
      if (st.aiming) reachGrip('R', nock, upright, upright, toWorldN(v3(BOW_POSE.pole)), w);
      return;
    }

    if (spec.kind === 'saw') {
      trail.setEnabled(false);
      // 構え: 押すと 0.12 秒で両手に、離すと 0.25 秒で下ろして背中へ
      st.sawW = st.sawHeld ? Math.min(1, st.sawW + dt / 0.12) : Math.max(0, st.sawW - dt / 0.25);
      st.sawRun = st.sawRunning ? Math.min(1, st.sawRun + dt / 0.2) : Math.max(0, st.sawRun - dt / 0.3);
      st.sawTime += dt;
      const w = smooth(st.sawW);
      const run = smooth(st.sawRun);
      // 回っている間はバーを下げ、左右にゆっくり振る（周りの木を払うように）。細かい震え
      const sweep = Math.sin(st.sawTime * 2.4) * 0.4 * run;
      const buzz = run * 0.006;
      const jitter = new Vector3((Math.random() - 0.5) * buzz, (Math.random() - 0.5) * buzz, (Math.random() - 0.5) * buzz);
      ctx.addRot('spine', Vector3.Right(), (0.06 + 0.08 * run) * w * LEAN_SIGN);
      ctx.addRot('chest', Vector3.Up(), (0.3 + sweep * 0.25) * w * TWIST_SIGN * BONE_TWIST);
      ctx.updateChain(nodes['hand.R']); ctx.updateChain(nodes['hand.L']);
      const shR = nodes['upper_arm.R'].getAbsolutePosition().clone();
      const wristL = rotByTwist(new Vector3(0.02 - sweep * 0.06, -0.27 - 0.02 * run, -0.19 - 0.02 * run), sweep * 0.5);
      const target = shR.add(Vector3.TransformNormal(wristL.add(st.sawPull), rm)).add(jitter);
      solveArm('R', target, Vector3.TransformNormal(nrm([-1, 0.1, 0.5]), rm), w);
      const dirL = rotByTwist(new Vector3(-0.08, -0.12 - 0.2 * run, -1).normalize(), sweep * 0.9);
      const carry = toWorldN(new Vector3(-0.1, -0.85, -0.4 + mv * 0.4));
      const dir = Vector3.Lerp(carry, Vector3.TransformNormal(dirL, rm).normalize(), w).normalize();
      const up = up3();
      orientHand('R', dir, up);
      placeWeapon(dir, up);
      // 左手は上ハンドル
      const inward = toWorldN(new Vector3(-1, 0, 0));
      const fore = weaponPoint(spec.fore);
      reachGrip('L', fore, inward, inward, Vector3.TransformNormal(nrm([1, 0, 0.4]), rm), w);
      // 左手が届かない分だけ、次のフレームから本体を左手の側へ寄せる（離れたまま振らない）
      const miss = fistCenter('L', spec.gripRadius).subtract(fore).scaleInPlace(0.5 * w);
      const pull = st.sawPull.scale(0.97).add(Vector3.TransformNormal(miss, Matrix.Invert(rm)));
      st.sawPull = pull.length() > 0.2 ? pull.normalize().scale(0.2) : pull;
      return;
    }

    /* ---- 銃 ---- */
    trail.setEnabled(false);
    st.aimHold = Math.max(0, st.aimHold - dt);
    const want = st.aiming || st.aimHold > 0 ? 1 : 0;
    st.aimW = want > st.aimW ? Math.min(1, st.aimW + dt / AIM_RAISE) : Math.max(0, st.aimW - dt / AIM_LOWER);
    st.recoilAge += dt;
    const ra = st.recoilAge;
    const recoil = (ra < 0.03 ? ra / 0.03 : Math.exp(-(ra - 0.03) / 0.07)) * (spec.recoil ?? 1) * (ra < 0.5 ? 1 : 0);
    const aw = smooth(st.aimW);
    const poses = GUN_POSES[spec.pose ?? st.id] ?? GUN_POSES.rifle;
    const fwd = toWorldN(new Vector3(0, 0, -1));
    const upW = toWorldN(new Vector3(0, 1, 0));
    // 反動: 銃口が上へ跳ね、手が後ろへ
    const kick = (d) => d.add(upW.scale(0.45 * recoil)).normalize();
    const twistTotal = (poses.ready?.twist ?? 0) * (1 - aw) + (poses.aim.twist ?? 0) * aw;
    if (Math.abs(twistTotal) > 1e-3) {
      const tw = twistTotal * TWIST_SIGN * (poses.ready ? 1 : aw);
      twistBody(tw);
      faceFront(tw);
    }
    const thrust = st.thrust ?? 0;
    if (thrust) ctx.addRot('spine', Vector3.Right(), 0.22 * thrust * LEAN_SIGN); // 銃剣: 前のめりに突く
    ctx.addRot('upper_chest', Vector3.Right(), -0.06 * recoil * LEAN_SIGN);
    ctx.updateChain(nodes['hand.R']); ctx.updateChain(nodes['hand.L']);
    const shR = nodes['upper_arm.R'].getAbsolutePosition().clone();
    // 銃剣は床尾を肩から離し、少し低い所から前へ突き出す
    const back = fwd.scale(-0.05 * recoil + 0.34 * thrust).add(upW.scale(0.02 * recoil - (st.charging ? 0.2 : 0.1) * Math.abs(thrust)));

    // ライフル: 低く構えた姿勢（ready）と肩付け（aim）を混ぜる。どちらも両手
    const ready = poses.ready; const aim = poses.aim;
    const prevReload = st.reloadAge;
    const reloading = st.reloadAge < st.reloadDur;
    st.reloadAge += dt;
    // リロードの時刻（1.8 秒の動きに直した値）
    const ru = reloading ? (st.reloadAge / st.reloadDur) * RELOAD.base : -1;
    const shotgun = Boolean(spec.perRound ?? st.id === 'shotgun'); // 1発ずつ込める銃（ショットガン・リボルバー）
    const boltRifle = Boolean(spec.boltAction ?? st.id === 'pistol'); // 撃つたびにボルトを操作する
    let rightT = null; // 右手がグリップを離れるときの行き先（ボルト・レバー）
    const style = st.reloadClips?.style ?? spec.style ?? 'mag';
    if (reloading && spec.clipReload) {
      // ボルトアクション: ボルトを開ける → 5発のクリップを上から押し込む（クリップの数だけ） → ボルトを閉じる
      const clips = st.reloadClips;
      const list = [[0.05, 'boltAction'], ...Array.from({ length: clips.count }, (_, i) => [clips.open + clips.seconds * i + clips.seconds * 0.55, 'clipLoad']), [clips.open + clips.seconds * clips.count + 0.05, 'boltRelease']];
      cues(list, prevReload, st.reloadAge);
      st.aimW = Math.max(st.aimW, 0.5);
    } else if (reloading) {
      // 1発ずつ込める銃は込める音をゲーム側で1発ずつ鳴らす。中折れは開く・2発・閉じる
      if (style === 'break') cues([[0.12, 'boltAction'], [0.45, 'shellLoad'], [0.62, 'shellLoad'], [0.86, 'boltRelease']].map(([t, n]) => [t * st.reloadDur, n]), prevReload, st.reloadAge);
      else if (!shotgun) {
        const list = RELOAD.cues.map(([t, n]) => [t * st.reloadDur / RELOAD.base, n]);
        if (boltRifle) list.push([st.reloadDur * 0.8, 'boltAction']);
        cues(list, prevReload, st.reloadAge);
      }
      st.aimW = Math.max(st.aimW, 0.5);
    }
    const s = spec.scale;
    const readyDir = toWorldN(nrm(ready.dir));
    const aimDir = kick(fwd);
    let dir = Vector3.Lerp(readyDir, aimDir, aw).normalize();
    // リロード中は胸の前で銃口を少し上げ、弾倉を見せる
    const tilt = reloading ? (spec.clipReload ? 0.7 : Math.sin(Math.PI * clamp(ru / RELOAD.base, 0, 1))) : 0;
    if (tilt > 0) dir = Vector3.Lerp(dir, Vector3.Lerp(readyDir, upW, 0.45).normalize(), tilt * 0.6).normalize();
    // 殴る: 銃を横に倒して、銃の横腹で押す
    if (st.bash) dir = Vector3.Lerp(dir, toWorldN(new Vector3(-0.75, 0.55, -0.35)), st.bash * 0.8).normalize();
    const up = upW;
    // 肩付けのときの手首: 床尾を肩に当てた銃の握りの位置から逆算
    const readyWrist = shR.add(Vector3.TransformNormal(v3(ready.wrist), rm));
    let yv = upW.subtract(aimDir.scale(Vector3.Dot(upW, aimDir))).normalize();
    const xv = Vector3.Cross(yv, aimDir).normalize();
    const qa = Quaternion.RotationQuaternionFromAxis(xv, yv, aimDir);
    const butt = shR.add(Vector3.TransformNormal(v3(aim.butt), rm)).add(back);
    const gripAim = butt.add(v3(spec.grip).subtract(v3(spec.butt)).scale(s).rotateByQuaternionToRef(qa, new Vector3()));
    const readyGrip = readyWrist.add(readyDir.scale(0.07));
    const target = Vector3.Lerp(readyGrip, gripAim, aw);
    const pole = Vector3.TransformNormal(Vector3.Lerp(nrm(ready.pole), nrm(aim.pole), aw).normalize(), rm);
    const armW = Math.min(1, st.aimW * 4); // 背中から取り出すあいだに両手を寄せる
    const gunUp = up.subtract(dir.scale(Vector3.Dot(up, dir))).normalize();
    const gg = STOCK_GRIP(spec) ? GUN_GRIP.stock : GUN_GRIP.pistol;
    const gripAxis = gunUp.scale(gg[1]).add(dir.scale(gg[2]));
    reachGrip('R', target, gripAxis, gunUp, pole, armW);
    placeWeapon(dir, up);
    // 左手は先台へ
    const fore = foreHold(spec);
    const foreT = () => weaponPoint(fore);
    gripSize('L', 0.028);
    let leftT = foreT();
    const prevCock = st.cockAge;
    st.cockAge += dt;
    const gripWrist = fistCenter('R');
    const gripT = () => gripWrist;
    const boltAt = (z) => () => weaponPoint([spec.bolt[0], spec.bolt[1], spec.bolt[2] + z]).add(toWorldN(new Vector3(0.05, 0.02, 0)).scale(0.04));
    if (boltRifle && !reloading && spec.bolt) {
      // 撃ったあと: 左手は先台のまま、右手でボルトを引いて押し、グリップへ戻す（コッキング）
      cues([[COCK.sound, 'boltAction']], prevCock, st.cockAge);
      if (st.cockAge < COCK.end) rightT = keyed([[0.2, gripT], [0.36, boltAt(0)], [0.46, boltAt(0)], [0.56, boltAt(-0.1)], [0.72, boltAt(-0.1)], [0.82, boltAt(0)], [COCK.end, gripT]], st.cockAge);
    } else if (spec.leverAction && !reloading && st.cockAge < 0.5) {
      // レバーアクション: 右手でレバーを下へ開いて戻す
      rightT = gripT().subtract(up.scale(0.09 * Math.sin(Math.PI * clamp((st.cockAge - 0.08) / 0.38, 0, 1))));
    } else if (spec.clipReload && reloading) {
      const clips = st.reloadClips;
      const pouch = () => { ctx.updateChain(nodes.hips); return nodes.hips.getAbsolutePosition().add(Vector3.TransformNormal(new Vector3(0.16, 0.02, -0.12), rm)); };
      const guide = (lift) => () => weaponPoint(spec.clipGuide).add(up.scale(lift));
      const t = st.reloadAge;
      const closeAt = clips.open + clips.seconds * clips.count;
      if (t < clips.open) leftT = keyed([[0, foreT], [0.15, boltAt(0)], [0.3, boltAt(-0.1)], [clips.open, boltAt(-0.1)]], t);
      else if (t < closeAt) {
        const u = (t - clips.open) % clips.seconds;
        const c = clips.seconds;
        leftT = keyed([[0, boltAt(-0.1)], [c * 0.3, pouch], [c * 0.5, guide(0.07)], [c * 0.75, guide(0)], [c, guide(0.02)]], u);
      } else leftT = keyed([[0, guide(0.02)], [0.12, boltAt(-0.1)], [0.25, boltAt(0)], [0.4, foreT]], t - closeAt);
    } else if ((spec.pumpAction ?? st.id === 'shotgun') && !reloading && st.cockAge < 0.7) {
      // 撃ったあとのポンプ: 先台を後ろへ引いて戻す
      const pull = Math.sin(Math.PI * clamp((st.cockAge - 0.2) / 0.4, 0, 1));
      leftT = leftT.subtract(dir.scale(0.09 * pull));
    } else if (shotgun && reloading) {
      // シェルを腰から取り、銃の下から1発ずつ込める（0.5 秒ごとに往復）
      const per = st.reloadClips?.perRound ?? 0.5;
      const phase = (Math.max(0, st.reloadAge - (st.reloadClips?.open ?? 0)) % per) / per;
      const pouch = () => { ctx.updateChain(nodes.hips); return nodes.hips.getAbsolutePosition().add(Vector3.TransformNormal(new Vector3(0.16, 0.02, -0.12), rm)); };
      const port = () => weaponPoint(spec.mag ?? [0, 0.04, -0.01]).subtract(up.scale(0.05));
      leftT = Vector3.Lerp(port(), pouch(), Math.sin(Math.PI * phase));
    } else if (reloading) {
      const mp = spec.mag ?? [0, 0, 0.035];
      const bp = spec.bolt ?? [0, 0.17, 0];
      const mag = (y) => () => weaponPoint([mp[0], mp[1] + y, mp[2]]);
      const bolt = (z) => () => weaponPoint([bp[0], bp[1], bp[2] + z]).add(toWorldN(new Vector3(0.05, 0, 0)).scale(0.05));
      // ボルトアクションは左手を先台から離さず、マガジンもボルトも右手で扱う。ほかは左手
      const side = boltRifle ? -1 : 1;
      const home = boltRifle ? gripT : foreT;
      const pouch = () => { ctx.updateChain(nodes.hips); return nodes.hips.getAbsolutePosition().add(Vector3.TransformNormal(new Vector3(0.16 * side, 0.02, -0.12), rm)); };
      const at = keyed([[0, home], [0.25, mag(-0.06)], [0.4, mag(-0.06)], [0.68, pouch], [0.85, pouch], [1.08, mag(-0.13)], [1.24, mag(-0.06)],
        [1.38, bolt(0)], [1.5, bolt(-0.09)], [1.6, bolt(-0.09)], [RELOAD.base, home]], ru);
      if (boltRifle) rightT = at;
      else leftT = at;
    }
    // 右手がボルト・レバーへ動く間も、銃は左手と肩で支えたまま動かない（placeWeapon のあとに右腕だけ動かす）
    if (rightT) reachGrip('R', rightT, gripAxis, gunUp, pole, armW);
    const lpole = Vector3.TransformNormal(Vector3.Lerp(nrm(ready.leftPole), nrm(aim.leftPole), aw).normalize(), rm);
    const outward = toWorldN(new Vector3(1, -0.4, 0));
    // 装填の間は、弾倉・弾をつまむ向き（親指が上）にする
    const busy = reloading ? smooth(clamp(Math.min(st.reloadAge, st.reloadDur - st.reloadAge) / 0.2, 0, 1)) : 0;
    reachGrip('L', leftT, Vector3.Lerp(dir, gunUp, busy).normalize(), outward, lpole, armW);
  }

  function updateTrail() {
    const n = samples.length;
    if (n < 2) { trail.setEnabled(false); return; }
    trail.setEnabled(true);
    for (let i = 0; i < TRAIL_N; i += 1) {
      const s = samples[Math.min(i, n - 1)];
      // 刃元から 35% の所から先だけを帯にする（細く）
      const b = Vector3.Lerp(s.base, s.tip, 0.35);
      trailPos.set([b.x, b.y, b.z, s.tip.x, s.tip.y, s.tip.z], i * 6);
      const fade = i < n ? clamp(1 - s.age / 0.1, 0, 1) * (i / (n - 1)) : 0;
      const a = 0.3 * fade;
      trailCol.set([1, 1, 1, a * 0.4, 1, 1, 1, a], i * 8);
    }
    trail.updateVerticesData(BABYLON.VertexBuffer.PositionKind, trailPos);
    trail.updateVerticesData(BABYLON.VertexBuffer.ColorKind, trailCol);
    trail.refreshBoundingInfo();
  }

  return api;
}

/** 回転の向きの補正（Babylon の左手系と GLB の左右反転のため。テストで確かめた値） */
const TWIST_SIGN = 1;
/** 骨を回すときは左右反転の親の中なので、体の座標とは逆に回す（両肩の位置を測って確かめた） */
const BONE_TWIST = -1;
const LEAN_SIGN = -1;
