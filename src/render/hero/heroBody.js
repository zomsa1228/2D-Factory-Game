/**
 * heroBody.js — 主人公の体と衣装（body.md・outfit.md）。
 *
 * 比率は参照の三面図（skills/anime-character/reference/reference-three-view.png）を測ったもの:
 * 身長 約1.72m（髪込み）、頭部（あご〜頭頂）0.2m、肩幅は頭幅の約1.7倍、股は身長の約半分、腕を下ろすと手首が股の高さ。
 * 衣装は三面図の下段: 短い革ジャケット（立ち襟・袖まくり）、白シャツ、赤いネッカチーフ、胸のX字ベルト、
 * ショートパンツと重ねたベルト・舵輪風の飾り・腰から垂れる赤い布、太ももベルト、ニーハイのロングブーツ、指なし手袋。
 *
 * 動く単位（腰・胴・上腕・前腕・もも・すね）ごとに1メッシュ。座標は立ち姿の絶対座標で作り、
 * 関節のノードの下に offset ノードを置いて絶対座標のまま付ける（hero.js）。
 */
import { Geo, sectionTable, sectionPoint } from './geo.js';
import { lerp, smoothstep, gauss2 } from './meshUtils.js';

/** 色（参照画像から） */
export const HERO_COLORS = {
  skin: '#f7ded3',
  shirt: '#efe8de',
  shirtShade: '#d8cfc4',
  leather: '#3e2924',
  leatherDark: '#2b1c19',
  leatherLight: '#5b3e34',
  boot: '#35231e',
  bootLight: '#4a3129',
  metal: '#b8a17a',
  brass: '#c9a25a',
  steel: '#9aa3ab',
  scarf: '#b7333c',
  scarfDark: '#8e242d',
  cloth: '#9b2b34',
  clothDark: '#74202a',
  wood: '#8b6a45',
};
const C = HERO_COLORS;

/** 骨格（関節の位置、立ち姿の絶対座標） */
export const RIG = {
  hipY: 0.92, // 腰（骨盤）
  waistY: 1.02, // 胴の付け根（背骨）
  neckY: 1.45, // 首の付け根（頭が回る点）
  chinY: 1.515, // あご先（頭部単位の原点）
  headUnit: 0.2, // 頭部単位 1 = 0.2m
  shoulder: [0.146, 1.405, 0.006],
  elbowDrop: 0.27,
  wristDrop: 0.235,
  legHip: [0.078, 0.86, 0.0],
  kneeDrop: 0.39,
  ankleDrop: 0.39,
};

/* ------------------------------------------------------------------ */
/* 胴の断面（腰〜首の付け根）。y ごとの半幅 w・前の深さ f・後ろの深さ b      */
/* ------------------------------------------------------------------ */
const TORSO_ROWS = [
  { y: 0.76, w: 0.085, f: 0.056, b: 0.064, cz: 0.004 },
  { y: 0.8, w: 0.118, f: 0.066, b: 0.08, cz: 0.004 },
  { y: 0.85, w: 0.134, f: 0.07, b: 0.088, cz: 0.004 },
  { y: 0.9, w: 0.136, f: 0.068, b: 0.084, cz: 0.004 },
  { y: 0.95, w: 0.127, f: 0.064, b: 0.072, cz: 0.004 },
  { y: 1.0, w: 0.113, f: 0.06, b: 0.062, cz: 0.004 },
  { y: 1.05, w: 0.104, f: 0.058, b: 0.058, cz: 0.006 },
  { y: 1.1, w: 0.106, f: 0.062, b: 0.06, cz: 0.008 },
  { y: 1.15, w: 0.112, f: 0.07, b: 0.064, cz: 0.01 },
  { y: 1.2, w: 0.118, f: 0.08, b: 0.068, cz: 0.01 },
  { y: 1.26, w: 0.123, f: 0.08, b: 0.07, cz: 0.01 },
  { y: 1.32, w: 0.127, f: 0.07, b: 0.072, cz: 0.012 },
  { y: 1.37, w: 0.131, f: 0.06, b: 0.068, cz: 0.012 },
  { y: 1.405, w: 0.12, f: 0.052, b: 0.06, cz: 0.012 },
  { y: 1.43, w: 0.088, f: 0.045, b: 0.05, cz: 0.014 },
  { y: 1.455, w: 0.05, f: 0.038, b: 0.042, cz: 0.016 },
];
export const torsoSec = sectionTable(TORSO_ROWS);

/** 胸のふくらみ（シャツの前面。左右の山） */
function bust(x, y) {
  return 0.022 * (gauss2(x - 0.05, y - 1.215, 0.042, 0.045) + gauss2(x + 0.05, y - 1.215, 0.042, 0.045));
}
const torsoDisp = (x, y, z) => (z < 0 ? [0, 0, -bust(x, y) * smoothstep(0, -0.04, z)] : [0, 0, 0]);

/** 胴の前面の表面（変位込み）。x の位置の z */
export function torsoFrontZ(x, y, lift = 0) {
  const sec = torsoSec(y);
  const r = Math.min(0.999, Math.abs(x - sec.cx) / sec.w);
  const k = (1 - r ** 2.2) ** (1 / 2.2);
  return sec.cz - sec.f * k - bust(x, y) - lift;
}

const rowsFrom = (ys, extra = {}, inflate = 0) => ys.map((y) => ({ ...torsoSec(y, inflate), ...extra }));

/* ------------------------------------------------------------------ */
/* 腰（ショートパンツ・ベルト・ポーチ・飾り）                             */
/* ------------------------------------------------------------------ */
export function buildHips() {
  const g = new Geo();
  // ショートパンツ（体の断面を少しふくらませた革）。上端はシャツの中（ベルトで隠れる）
  const ys = [1.0, 0.97, 0.94, 0.91, 0.88, 0.85, 0.82, 0.79, 0.77];
  g.loft(rowsFrom(ys, { col: C.leather }, 0.004), { segs: 20, capBottom: true });
  // 前の縫い目
  g.tube(C.leatherDark, [[0, 0.95, 0], [0, 0.86, 0], [0, 0.79, 0]].map(([x, y]) => [x, y, torsoFrontZ(x, y, 0.005)]), 0.0035, { sides: 4 });
  // 重ねたベルト（1本はまっすぐ、2本は斜め）とバックル
  g.band(torsoSec, 0.975, 0.032, { inflate: 0.011, col: C.leatherDark, thick: 0.008 });
  g.box(C.metal, 0.04, 0.034, 0.008, 0, 0.975, torsoFrontZ(0, 0.975, 0.018), { k: 3 });
  g.box(C.leatherDark, 0.022, 0.016, 0.006, 0, 0.975, torsoFrontZ(0, 0.975, 0.021));
  g.band(torsoSec, 0.93, 0.024, { inflate: 0.017, col: C.leatherLight, tilt: [-0.28, 0], thick: 0.006 });
  g.box(C.metal, 0.032, 0.026, 0.008, 0.07, 0.93 - 0.28 * 0.07, torsoFrontZ(0.07, 0.91, 0.024), { k: 3, rz: -0.28, ry: -0.35 });
  g.band(torsoSec, 0.9, 0.022, { inflate: 0.022, col: C.leatherDark, tilt: [0.3, 0], thick: 0.006 });
  // ポーチ（左右と後ろ）: 体の面に沿って置く
  const pouch = (t, y, w = 0.055, h = 0.07, d = 0.032) => {
    const sec = torsoSec(y, 0.03);
    const [x, z] = sectionPoint(sec, t);
    g.box(C.leatherDark, w, h, d, x, y - 0.012, z, { ry: -t });
    g.box(C.leather, w * 1.06, h * 0.36, d * 1.12, x, y + h * 0.28 - 0.012, z, { ry: -t });
    const [bx, bz] = sectionPoint(torsoSec(y, 0.03 + d / 2 + 0.003), t);
    g.box(C.metal, 0.012, 0.012, 0.004, bx, y + 0.002, bz, { ry: -t, k: 3 });
  };
  pouch(-0.85, 0.91);
  pouch(-1.55, 0.91, 0.05, 0.075);
  pouch(1.6, 0.9, 0.05, 0.08);
  pouch(2.7, 0.92, 0.06, 0.06);
  pouch(-2.7, 0.92, 0.06, 0.06);
  // 舵輪風の飾り（ベルトから下がる真鍮の輪、8本の取っ手）: 向かって左寄り
  const gx = -0.045;
  const gy = 0.905;
  const gz = torsoFrontZ(gx, gy, 0.03);
  const ringPts = [];
  for (let i = 0; i < 16; i += 1) {
    const a = (i / 16) * Math.PI * 2;
    ringPts.push([gx + Math.cos(a) * 0.022, gy + Math.sin(a) * 0.022, gz]);
  }
  g.tube(C.brass, ringPts, 0.0038, { sides: 4, closed: true, k: 3 });
  for (let i = 0; i < 4; i += 1) g.box(C.brass, 0.058, 0.004, 0.004, gx, gy, gz, { rz: (i * Math.PI) / 4, k: 3 });
  g.box(C.brass, 0.012, 0.012, 0.008, gx, gy, gz, { k: 3 });
  g.box(C.leatherDark, 0.01, 0.04, 0.005, gx, gy + 0.04, gz + 0.004);
  // 前に下がる小さな飾り先
  g.box(C.metal, 0.012, 0.024, 0.006, 0.04, 0.86, torsoFrontZ(0.04, 0.86, 0.012), { rz: Math.PI / 4, k: 3 });
  return g;
}

/** 腰から垂れる赤い布（揺れ物。キャラの左腰）。sway の重み = 結び目0 → すそ1 */
export function buildSash() {
  const g = new Geo();
  const panel = (cols, a0, a1, yTop, ends, flare, seed) => {
    const edges = [];
    const n = ends.length;
    for (let e = 0; e < n; e += 1) {
      const u = e / (n - 1);
      const angle = a0 + (a1 - a0) * u; // 腰の周りの角度（0=正面、+π/2=キャラの左）
      const edge = [];
      const steps = 6;
      for (let k = 0; k <= steps; k += 1) {
        const t = k / steps;
        const y = lerp(yTop, ends[e], t);
        const sec = torsoSec(Math.max(0.8, Math.min(1.0, y)), 0.03 + flare * t);
        const [x, z] = sectionPoint(sec, angle);
        const wave = Math.sin(u * Math.PI * 2.3 + seed + t * 2) * 0.012 * t;
        edge.push([x + Math.sin(angle) * wave + 0.008 * t, y, z - Math.cos(angle) * wave]);
      }
      edges.push(edge);
    }
    g.cloth(cols, edges, { sway: (s) => s ** 1.4, k: 0 });
  };
  panel([C.clothDark, C.clothDark], 1.2, 2.2, 0.935, [0.6, 0.55, 0.5, 0.53, 0.47, 0.5], 0.04, 1.3);
  panel([C.cloth, C.cloth], 0.75, 1.7, 0.94, [0.56, 0.5, 0.44, 0.4, 0.43, 0.48, 0.52], 0.03, 0.2);
  panel([C.scarf, C.scarf], 0.55, 1.05, 0.945, [0.74, 0.68, 0.63, 0.66, 0.7], 0.02, 2.4);
  // 結び目
  const [kx, kz] = sectionPoint(torsoSec(0.94, 0.035), 1.2);
  g.box(C.cloth, 0.036, 0.05, 0.05, kx, 0.94, kz, { ry: -1.2 });
  return g;
}

/* ------------------------------------------------------------------ */
/* 胴（シャツ・ジャケット・X字ベルト・襟・ネッカチーフ）                     */
/* ------------------------------------------------------------------ */
export function buildTorso() {
  const g = new Geo();
  // シャツ（体そのもの。ショートパンツの中へ入れている）
  const ys = [1.455, 1.43, 1.405, 1.37, 1.32, 1.26, 1.2, 1.15, 1.1, 1.05, 1.0, 0.965];
  g.loft(rowsFrom(ys, { col: C.shirt }), { segs: 22, capTop: true, disp: torsoDisp });
  // シャツの前立てとボタン
  g.tube(C.shirtShade, [1.13, 1.08, 1.03, 0.99].map((y) => [0.008, y, torsoFrontZ(0.008, y, 0.002)]), 0.003, { sides: 4 });
  // 胸の X 字ベルト（肩からウエストへ。シャツの表面に沿わせ、みぞおちで交差）
  for (const side of [-1, 1]) {
    const pts = [];
    for (let k = 0; k <= 7; k += 1) {
      const t = k / 7;
      const y = lerp(1.41, 1.0, t);
      const x = side * lerp(0.085, -0.075, t);
      pts.push([x, y, torsoFrontZ(x, y, 0.004 + (side > 0 ? 0.003 : 0))]);
    }
    g.tube(C.leatherDark, pts, 0.008, { sides: 4, flat: 0.45, rot: Math.PI / 4 });
  }
  g.box(C.metal, 0.02, 0.02, 0.008, 0, 1.205, torsoFrontZ(0, 1.205, 0.012), { rz: Math.PI / 4, k: 3 });
  g.band(torsoSec, 1.005, 0.016, { inflate: 0.004, col: C.leatherDark, thick: 0.004 });

  // ジャケット: 前の開いた短い丈の殻（胸の下まで）。肩は少し角ばらせる
  const jacketRows = [1.445, 1.43, 1.405, 1.37, 1.32, 1.26, 1.2, 1.15, 1.13].map((y) => ({
    ...torsoSec(y, 0.016), col: C.leather, colIn: C.leatherDark,
  }));
  const open = 0.62;
  g.shell(jacketRows, open, Math.PI * 2 - open, { steps: 22, thick: 0.01, disp: (x, y, z) => (z < 0 ? [0, 0, -bust(x, y) * 0.75] : [0, 0, 0]) });
  // すその縁（濃い革）
  g.shell([{ ...torsoSec(1.145, 0.022), col: C.leatherDark }, { ...torsoSec(1.125, 0.022), col: C.leatherDark }], open, Math.PI * 2 - open, { steps: 22, thick: 0.012 });
  // 立ち襟（前の開いた殻。外へ少し開く）
  const collar = [
    { y: 1.52, w: 0.086, f: 0.066, b: 0.07, cz: 0.02, col: C.leather, colIn: C.leatherDark },
    { y: 1.49, w: 0.074, f: 0.058, b: 0.06, cz: 0.02, col: C.leather, colIn: C.leatherDark },
    { y: 1.455, w: 0.074, f: 0.058, b: 0.062, cz: 0.018, col: C.leather, colIn: C.leatherDark },
  ];
  g.shell(collar, 0.95, Math.PI * 2 - 0.95, { steps: 16, thick: 0.008 });
  // 前身ごろの横ベルト3本と金具（左右）
  for (const side of [-1, 1]) {
    for (const [y, len] of [[1.335, 0.5], [1.265, 0.55], [1.195, 0.5]]) {
      const a0 = side > 0 ? open - 0.06 : Math.PI * 2 - open - len + 0.06;
      g.shell([{ ...torsoSec(y + 0.009, 0.026), col: C.leatherDark }, { ...torsoSec(y - 0.009, 0.026), col: C.leatherDark }], a0, a0 + len, { steps: 5, thick: 0.007, disp: (x, yy, z) => [0, 0, -bust(x, yy) * 0.75] });
      const t = side > 0 ? open + 0.05 : -open - 0.05;
      const [bx, bz] = sectionPoint(torsoSec(y, 0.036), t);
      g.box(C.metal, 0.018, 0.022, 0.006, bx, y, bz - bust(bx, y) * 0.75, { ry: -t, k: 3 });
    }
  }
  // 背中の縫い目と腰の飾りベルト
  for (const side of [-1, 1]) g.tube(C.leatherDark, [1.42, 1.32, 1.22, 1.14].map((y) => { const s = torsoSec(y, 0.021); return [side * 0.05, y, s.cz + s.b * 0.97]; }), 0.003, { sides: 3 });
  g.shell([{ ...torsoSec(1.25, 0.027), col: C.leatherDark }, { ...torsoSec(1.232, 0.027), col: C.leatherDark }], Math.PI - 0.9, Math.PI + 0.9, { steps: 8, thick: 0.006 });
  // ネッカチーフ（首に巻いた輪と結び目）
  const neck = (y, w) => ({ y, w, f: w * 0.92, b: w * 0.95, cz: 0.016, col: C.scarf, a: 0.45 });
  g.shell([neck(1.505, 0.05), neck(1.485, 0.056), neck(1.46, 0.06), neck(1.445, 0.058)], 0, Math.PI * 2, { steps: 18, thick: 0.01 });
  return g;
}

/** ネッカチーフの前に垂れる三角の布（揺れ物） */
export function buildScarfTail() {
  const g = new Geo();
  const top = 1.475;
  g.cloth([C.scarf, C.scarf, C.scarfDark], [
    [[-0.04, top, -0.04], [-0.03, 1.43, -0.07], [-0.012, 1.36, -0.088], [0.004, 1.31, -0.094]],
    [[0.008, top - 0.005, -0.058], [0.008, 1.42, -0.078], [0.008, 1.36, -0.094], [0.008, 1.3, -0.1]],
    [[0.05, top, -0.04], [0.04, 1.43, -0.07], [0.026, 1.37, -0.088], [0.012, 1.32, -0.094]],
  ], { sway: (s) => s ** 1.3 });
  g.cloth([C.scarfDark, C.scarfDark], [
    [[0.0, top - 0.008, -0.058], [0.022, 1.42, -0.08], [0.04, 1.37, -0.09]],
    [[0.028, top - 0.008, -0.055], [0.045, 1.43, -0.078], [0.058, 1.39, -0.084]],
  ], { sway: (s) => s ** 1.3 });
  return g;
}

/* ------------------------------------------------------------------ */
/* 腕（上腕: 革の袖・ベルト / 前腕: まくった白い袖・素肌・手甲・指なし手袋）     */
/* ------------------------------------------------------------------ */
const limbRow = (y, r, col, extra = {}) => ({ y, w: r, f: r * (extra.fr ?? 1), b: r * (extra.br ?? 1), cx: extra.cx ?? 0, cz: extra.cz ?? 0, n: extra.n ?? 2.1, col, k: extra.k ?? 0, a: extra.a });

export function buildUpperArm(side) {
  const g = new Geo();
  const [sx, sy, sz] = RIG.shoulder;
  const x = side * sx;
  const R = (dy, r, col, extra) => ({ ...limbRow(sy + dy, r, col, extra), cx: x + side * (extra?.out ?? 0), cz: sz + (extra?.cz ?? 0) });
  // 肩の丸み（ジャケットの肩）→ 革の袖（ひじの少し下まで）
  g.loft([
    R(0.03, 0.01, C.leather, { out: -0.012 }),
    R(0.024, 0.03, C.leather, { out: -0.008 }),
    R(0.01, 0.041, C.leather, { out: -0.002 }),
    R(-0.01, 0.045, C.leather, { out: 0.002 }),
    R(-0.07, 0.042, C.leather),
    R(-0.14, 0.04, C.leather, { br: 1.08 }),
    R(-0.21, 0.037, C.leather, { br: 1.05 }),
    R(-0.265, 0.036, C.leather),
    R(-0.29, 0.034, C.leather),
  ], { segs: 12, capTop: true, capBottom: true });
  // 上腕のベルト2本（金具つき）
  for (const [dy, r] of [[-0.09, 0.045], [-0.175, 0.043]]) {
    g.shell([R(dy + 0.009, r, C.leatherDark), R(dy - 0.009, r, C.leatherDark)], 0, Math.PI * 2, { steps: 12, thick: 0.006 });
    g.box(C.metal, 0.016, 0.02, 0.006, x + side * 0.012, sy + dy, sz - r - 0.001, { k: 3 });
  }
  // 肩の紋章（キャラの左腕。オリジナルの菱形）
  if (side > 0) {
    g.box(C.metal, 0.03, 0.03, 0.006, x + side * 0.05, sy - 0.04, sz, { ry: Math.PI / 2, rx: Math.PI / 4, k: 3 });
    g.box(C.scarf, 0.014, 0.014, 0.008, x + side * 0.052, sy - 0.04, sz, { ry: Math.PI / 2, rx: Math.PI / 4 });
  }
  return g;
}

export function buildForearm(side) {
  const g = new Geo();
  const [sx, sy, sz] = RIG.shoulder;
  const x = side * sx;
  const ey = sy - RIG.elbowDrop;
  const R = (dy, r, col, extra) => ({ ...limbRow(ey + dy, r, col, extra), cx: x + (extra?.dx ?? 0), cz: sz + (extra?.cz ?? 0) });
  // まくった白い袖（ふくらんだ折り返し、2段）→ 素肌の前腕 → 手甲（革） → 手首
  g.loft([
    R(0.035, 0.03, C.shirt),
    R(0.02, 0.046, C.shirt),
    R(-0.005, 0.053, C.shirt),
    R(-0.03, 0.051, C.shirtShade),
    R(-0.035, 0.052, C.shirt),
    R(-0.06, 0.047, C.shirt),
    R(-0.07, 0.036, C.shirtShade, { a: 0.2 }),
    R(-0.07, 0.035, C.skin, { k: 1 }),
    R(-0.1, 0.035, C.skin, { k: 1 }),
    R(-0.135, 0.031, C.skin, { k: 1 }),
    R(-0.14, 0.035, C.leatherDark),
    R(-0.175, 0.036, C.leatherDark),
    R(-0.215, 0.032, C.leatherDark),
    R(-0.225, 0.026, C.leatherDark),
  ], { segs: 12 });
  for (const dy of [-0.155, -0.195]) g.shell([R(dy + 0.007, 0.039, C.leather), R(dy - 0.007, 0.038, C.leather)], 0, Math.PI * 2, { steps: 12, thick: 0.005 });
  g.box(C.metal, 0.012, 0.012, 0.005, x + side * 0.03, ey - 0.155, sz - 0.022, { ry: side * 0.9, k: 3 });
  // 手（指なし手袋）: 手のひらは体の内側を向く。横に薄い
  const hy = ey - RIG.wristDrop;
  const H = (dy, w, d, col, k = 0, dz = 0) => ({ y: hy + dy, w, f: d, b: d, cx: x + side * 0.002, cz: sz + dz, n: 2.4, col, k });
  g.loft([
    H(0.012, 0.022, 0.028, C.leatherDark),
    H(-0.01, 0.021, 0.036, C.leatherDark),
    H(-0.045, 0.017, 0.042, C.leatherDark),
    H(-0.068, 0.015, 0.04, C.leatherDark),
    H(-0.068, 0.0145, 0.039, C.skin, 1),
    H(-0.075, 0.012, 0.036, C.skin, 1),
  ], { segs: 10, capBottom: true, capTop: true });
  // 指（素肌）: 少し曲げて前へ
  for (let f = 0; f < 4; f += 1) {
    const fz = sz - 0.026 + f * 0.017;
    const len = [0.05, 0.056, 0.052, 0.042][f];
    g.tube(C.skin, [[x, hy - 0.07, fz], [x - side * 0.004, hy - 0.07 - len * 0.6, fz - 0.004], [x - side * 0.01, hy - 0.07 - len, fz - 0.012]], (s) => 0.0068 - s * 0.0018, { sides: 5, k: 1 });
  }
  // 親指
  g.tube(C.leatherDark, [[x - side * 0.006, hy - 0.02, sz - 0.03], [x - side * 0.014, hy - 0.05, sz - 0.042]], 0.0085, { sides: 5 });
  g.tube(C.skin, [[x - side * 0.014, hy - 0.05, sz - 0.042], [x - side * 0.018, hy - 0.07, sz - 0.046]], (s) => 0.0075 - s * 0.002, { sides: 5, k: 1 });
  return g;
}

/* ------------------------------------------------------------------ */
/* 脚（もも: ショートパンツのすそ・素肌・太ももベルト・ロングブーツ /           */
/*      すね: ブーツ・ひざ当て・足首の折り返し・ヒールのある足）                */
/* ------------------------------------------------------------------ */
export function buildThigh(side) {
  const g = new Geo();
  const [lx, ly] = RIG.legHip;
  const x = side * lx;
  const R = (dy, r, col, extra = {}) => ({ ...limbRow(ly + dy, r, col, extra), cx: x + side * (extra.out ?? 0), cz: extra.cz ?? 0 });
  g.loft([
    R(0.07, 0.05, C.leather, { out: -0.01 }),
    R(0.03, 0.072, C.leather, { out: 0.004, br: 1.1 }),
    R(-0.03, 0.076, C.leather, { out: 0.006, br: 1.08 }),
    R(-0.062, 0.079, C.leather, { out: 0.006 }),
    R(-0.07, 0.079, C.leatherDark, { out: 0.006 }),
    R(-0.072, 0.064, C.leatherDark, { a: 0.15 }),
    R(-0.072, 0.064, C.skin, { k: 1, a: 0.3 }),
    R(-0.1, 0.064, C.skin, { k: 1, fr: 1.03 }),
    R(-0.15, 0.061, C.skin, { k: 1, fr: 1.03 }),
    R(-0.19, 0.058, C.skin, { k: 1 }),
    R(-0.19, 0.06, C.boot),
    R(-0.205, 0.068, C.bootLight),
    R(-0.215, 0.066, C.bootLight),
    R(-0.22, 0.061, C.boot),
    R(-0.28, 0.057, C.boot),
    R(-0.34, 0.051, C.boot, { br: 1.04 }),
    R(-0.4, 0.048, C.boot),
    R(-0.42, 0.04, C.boot),
  ], { segs: 14, capTop: true, capBottom: true });
  // 太ももベルト（ガーター）と吊り
  g.shell([R(-0.12, 0.068, C.leatherDark), R(-0.136, 0.068, C.leatherDark)], 0, Math.PI * 2, { steps: 14, thick: 0.006 });
  g.box(C.metal, 0.016, 0.018, 0.005, x + side * 0.05, ly - 0.128, -0.046, { ry: side * 0.85, k: 3 });
  g.tube(C.leatherDark, [[x + side * 0.03, ly - 0.06, -0.072], [x + side * 0.034, ly - 0.12, -0.066]], 0.005, { sides: 4, flat: 0.5 });
  // ブーツの脇の縫い目とベルト
  g.tube(C.leatherDark, [[x + side * 0.06, ly - 0.23, 0], [x + side * 0.054, ly - 0.32, 0], [x + side * 0.047, ly - 0.4, 0]], 0.003, { sides: 3 });
  g.shell([R(-0.3, 0.058, C.leatherDark), R(-0.314, 0.057, C.leatherDark)], 0, Math.PI * 2, { steps: 14, thick: 0.005 });
  g.box(C.metal, 0.014, 0.016, 0.005, x + side * 0.054, ly - 0.307, 0, { ry: side * Math.PI / 2, k: 3 });
  if (side > 0) {
    // キャラの左もも外側の小さな刃物差し
    g.box(C.leatherDark, 0.022, 0.12, 0.04, x + side * 0.07, ly - 0.15, 0.012);
    g.box(C.steel, 0.014, 0.05, 0.02, x + side * 0.07, ly - 0.06, 0.012, { k: 3 });
  }
  return g;
}

export function buildShin(side) {
  const g = new Geo();
  const [lx, ly] = RIG.legHip;
  const x = side * lx;
  const ky = ly - RIG.kneeDrop;
  const R = (dy, r, col, extra = {}) => ({ ...limbRow(ky + dy, r, col, extra), cx: x, cz: extra.cz ?? 0 });
  // すね（ふくらはぎは後ろへ）→ 足首の折り返し → 足首
  g.loft([
    R(0.04, 0.046, C.boot),
    R(0.0, 0.05, C.boot),
    R(-0.06, 0.05, C.boot, { br: 1.18, cz: 0.004 }),
    R(-0.13, 0.047, C.boot, { br: 1.14, cz: 0.004 }),
    R(-0.22, 0.04, C.boot),
    R(-0.28, 0.036, C.boot),
    R(-0.33, 0.037, C.boot),
    R(-0.37, 0.04, C.boot),
    R(-0.385, 0.036, C.boot),
  ], { segs: 14, capTop: true, capBottom: true });
  // 足首の折り返し（ゆるくたるんだ革）とベルト
  g.shell([R(-0.255, 0.048, C.bootLight), R(-0.29, 0.054, C.bootLight), R(-0.33, 0.052, C.bootLight)], 0, Math.PI * 2, { steps: 14, thick: 0.008 });
  g.shell([R(-0.296, 0.056, C.leatherDark), R(-0.31, 0.056, C.leatherDark)], 0, Math.PI * 2, { steps: 14, thick: 0.005 });
  g.box(C.metal, 0.014, 0.014, 0.005, x + side * 0.03, ky - 0.303, -0.046, { ry: side * 0.6, k: 3 });
  // ひざ当て（前だけの殻、ベルト2本、とがった金具）
  const pad = (dy, r) => ({ ...limbRow(ky + dy, r, C.leatherDark), cx: x, cz: -0.004 });
  g.shell([pad(0.07, 0.042), pad(0.04, 0.058), pad(-0.01, 0.06), pad(-0.06, 0.054), pad(-0.08, 0.046)], -1.15, 1.15, { steps: 8, thick: 0.008 });
  for (const dy of [0.035, -0.045]) g.shell([R(dy + 0.008, 0.055, C.leather), R(dy - 0.008, 0.055, C.leather)], 0, Math.PI * 2, { steps: 14, thick: 0.005 });
  g.box(C.metal, 0.026, 0.026, 0.012, x, ky - 0.005, -0.066, { rz: Math.PI / 4, k: 3 });
  g.box(C.metal, 0.012, 0.012, 0.012, x, ky - 0.005, -0.075, { rz: Math.PI / 4, rx: Math.PI / 4, k: 3 });
  // 足（ヒールのあるブーツ）: 前へ伸びるロフト（断面は x の半幅 w、上 up・下 down）
  const ay = ky - RIG.ankleDrop; // 足首の高さ（地面から 0.08）
  const footRows = [
    [0.05, 0.026, 0.03, 0.028, 0.012, C.boot],
    [0.03, 0.034, 0.04, 0.034, 0.004, C.boot],
    [-0.01, 0.036, 0.04, 0.036, -0.012, C.boot],
    [-0.06, 0.038, 0.028, 0.03, -0.042, C.boot],
    [-0.1, 0.037, 0.02, 0.022, -0.058, C.bootLight],
    [-0.13, 0.03, 0.014, 0.016, -0.064, C.metal],
    [-0.148, 0.014, 0.008, 0.009, -0.067, C.metal],
  ];
  const ids = [];
  const segs = 12;
  for (const [fz, w, up, down, cy, col] of footRows) {
    const rgb = col;
    const line = [];
    for (let j = 0; j < segs; j += 1) {
      const t = (j / segs) * Math.PI * 2;
      const s = Math.sin(t);
      const c = Math.cos(t);
      const px = x + w * Math.sign(s) * Math.abs(s) ** (2 / 2.4);
      const py = ay + cy + (c >= 0 ? up : -down) * Math.abs(c) ** (2 / 2.4);
      line.push(g.vertex(px, py, fz, hexOf(rgb), 0.5, col === C.metal ? 3 : 0));
    }
    ids.push(line);
  }
  g.grid(ids, true, false);
  g.fan(g.vertex(x, ay - 0.067, -0.152, hexOf(C.metal), 0.5, 3), ids[ids.length - 1], false);
  g.fan(g.vertex(x, ay + 0.012, 0.056, hexOf(C.boot)), ids[0], true);
  // 靴底とヒール
  g.box('#1d1614', 0.07, 0.01, 0.11, x, ay - 0.075, -0.075, { rx: -0.08 });
  g.box('#1d1614', 0.05, 0.065, 0.045, x, ay - 0.048, 0.028);
  // 甲のベルト
  g.tube(C.leatherDark, [[x - 0.04, ay + 0.0, -0.02], [x, ay + 0.03, -0.04], [x + 0.04, ay + 0.0, -0.02]], 0.0065, { sides: 4, flat: 0.5 });
  return g;
}

const hexCache = new Map();
function hexOf(col) {
  if (!hexCache.has(col)) {
    const n = parseInt(col.slice(1), 16);
    hexCache.set(col, [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]);
  }
  return hexCache.get(col);
}

/* ------------------------------------------------------------------ */
/* 採掘道具（右手に持つ。持ち手の上端が原点、-Y へ伸びる）                   */
/* ------------------------------------------------------------------ */
export function buildPickaxe() {
  const g = new Geo();
  g.tube(C.wood, [[0, 0.04, 0], [0, -0.66, 0]], (s) => 0.016 - s * 0.002, { sides: 6 });
  g.tube(C.leatherDark, [[0, 0.02, 0], [0, -0.11, 0]], 0.02, { sides: 6 });
  const y = -0.66;
  g.box(C.steel, 0.05, 0.07, 0.1, 0, y - 0.015, 0, { k: 3 });
  g.tube(C.steel, [[0, y - 0.01, 0.03], [0, y + 0.03, 0.15], [0, y + 0.08, 0.26]], (s) => 0.022 * (1 - s) + 0.002, { sides: 5, k: 3 });
  g.tube(C.steel, [[0, y - 0.01, -0.03], [0, y + 0.02, -0.12], [0, y + 0.05, -0.18]], (s) => 0.02 * (1 - s) + 0.002, { sides: 5, k: 3 });
  g.tube(C.brass, [[0, y + 0.04, 0], [0, y + 0.06, 0]], 0.022, { sides: 6, k: 3 });
  return g;
}

export function buildAxe() {
  const g = new Geo();
  g.tube(C.wood, [[0, 0.04, 0], [0, -0.66, 0]], (s) => 0.016 - s * 0.002, { sides: 6 });
  g.tube(C.leatherDark, [[0, 0.02, 0], [0, -0.11, 0]], 0.02, { sides: 6 });
  const y = -0.66;
  g.box('#4a4f55', 0.05, 0.1, 0.07, 0, y - 0.015, 0, { k: 3 });
  g.box(C.steel, 0.022, 0.15, 0.13, 0, y - 0.06, 0.08, { k: 3 });
  g.box('#e6e9ec', 0.012, 0.18, 0.03, 0, y - 0.06, 0.15, { k: 3 });
  g.tube(C.brass, [[0, y + 0.04, 0], [0, y + 0.06, 0]], 0.022, { sides: 6, k: 3 });
  return g;
}
