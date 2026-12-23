/**
 * slopeShape.js
 * 坂の形の決まり（地形の斜面と斜めブロック・斜面で共通）。2026-12-02 角斜面を追加。
 *
 * 坂の形は1つの数（コード）で表す。坂でなければ -1。
 * - 0〜3: まっすぐな坂。その向き（0=-Z, 1=-X, 2=+Z, 3=+X。directions.js と同じ）へ1段上る
 * - 4〜7: 外角の坂（角が1つだけ高い）。r = コード - 4 として、向き r と r+1 の間の角が高い
 * - 8〜11: 内角の坂（角が1つだけ低い）。向き r と r+1 の側が高く、反対の角が低い
 *
 * 外角の上面は「高い角」を通る対角線で2枚の三角形、内角は「低い角」を通る対角線で2枚に分かれる。
 * 高さは区画の中の位置 (u: +X へ 0〜1, v: +Z へ 0〜1) で 0〜1。
 */
export const SLOPE_NONE = -1;
export const SLOPE_OUTER = 4;
export const SLOPE_INNER = 8;

/** まっすぐな坂の、低い端 0 → 高い端 1 */
export function slopeAlong(dir, u, v) {
  const a = Math.min(1, Math.max(0, u));
  const b = Math.min(1, Math.max(0, v));
  return dir === 3 ? a : dir === 1 ? 1 - a : dir === 2 ? b : 1 - b;
}

/** 'ramp' | 'outer' | 'inner' | null */
export function slopeKind(code) {
  if (code === null || code === undefined || code < 0) return null;
  if (code < 4) return 'ramp';
  if (code < 8) return 'outer';
  return 'inner';
}

/** 坂のコード（kind: 'ramp' | 'outer' | 'inner'、rotation: 0〜3） */
export function slopeCode(kind, rotation) {
  const r = (((rotation ?? 0) % 4) + 4) % 4;
  if (kind === 'outer') return SLOPE_OUTER + r;
  if (kind === 'inner') return SLOPE_INNER + r;
  return r;
}

/** 坂の上の高さ（0〜1）。坂でなければ 0 */
export function slopeHeight(code, u, v) {
  const kind = slopeKind(code);
  if (!kind) return 0;
  if (kind === 'ramp') return slopeAlong(code, u, v);
  const r = code & 3;
  const a = slopeAlong(r, u, v);
  const b = slopeAlong((r + 1) & 3, u, v);
  return kind === 'outer' ? Math.min(a, b) : Math.max(a, b);
}

/** 区画の4つの角（順: (0,0) (0,1) (1,1) (1,0)）の高さ */
export const CORNER_UV = [[0, 0], [0, 1], [1, 1], [1, 0]];
export function cornerHeights(code) {
  return CORNER_UV.map(([u, v]) => slopeHeight(code, u, v));
}

/**
 * 上面を2枚の三角形に分ける対角線の始まりの角（CORNER_UV の番号）。
 * 外角は高い角、内角は低い角を通る。まっすぐな坂はどちらでも同じなので 0
 */
export function diagonalStart(code) {
  const kind = slopeKind(code);
  if (kind !== 'outer' && kind !== 'inner') return 0;
  const h = cornerHeights(code);
  const odd = kind === 'outer' ? 1 : 0;
  return Math.max(0, h.findIndex((value) => value === odd));
}

/** 坂の「上る向き」を表す水平ベクトル（矢印用）。角の坂は2つの向きの間の斜め */
export function slopeArrow(code) {
  const kind = slopeKind(code);
  const vec = [[0, -1], [-1, 0], [0, 1], [1, 0]];
  if (!kind) return null;
  if (kind === 'ramp') return { x: vec[code][0], z: vec[code][1] };
  const r = code & 3;
  const a = vec[r];
  const b = vec[(r + 1) & 3];
  return { x: (a[0] + b[0]) * Math.SQRT1_2, z: (a[1] + b[1]) * Math.SQRT1_2 };
}

/** 斜めブロック・斜面の定義（buildings.json の ramp: true | "outer" | "inner"）と回転から坂のコード */
export function foundationSlopeCode(def, rotation) {
  if (!def?.ramp) return SLOPE_NONE;
  return slopeCode(def.ramp === true ? 'ramp' : def.ramp, rotation);
}
