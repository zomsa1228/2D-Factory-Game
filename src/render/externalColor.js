/**
 * externalColor.js
 * 外部の3Dモデル（GLB: 家畜・銃）の色を、ゲームの色（ローポリの落ち着いた色）にそろえる（2026-12-16 仕様「外部モデルの色は全部まとめて直す」）。
 *
 * - glTF の色（baseColorFactor）は直線（リニア）の値。StandardMaterial はそのまま画面の色として使うので、
 *   そのままだと暗く・濃く出る（豚が真っ赤に見えていた）。sRGB に直してから使う。
 * - ゲームの他の物と並べて浮かないよう、彩度を少し落とし、明るさを白飛び・黒つぶれしない範囲に収める。
 */
const { Color3 } = BABYLON;

/**
 * @param {BABYLON.Color3} linear glTF の色（リニア）
 * @param {{ saturation?: number, min?: number, max?: number }} [options] 彩度の倍率（1 = そのまま）、明るさの下限・上限
 */
export function paletteColor(linear, { saturation = 0.82, min = 0.1, max = 0.88 } = {}) {
  const toGamma = (v) => Math.pow(Math.max(0, Math.min(1, v)), 1 / 2.2);
  let r = toGamma(linear.r);
  let g = toGamma(linear.g);
  let b = toGamma(linear.b);
  const gray = 0.3 * r + 0.59 * g + 0.11 * b;
  r = gray + (r - gray) * saturation;
  g = gray + (g - gray) * saturation;
  b = gray + (b - gray) * saturation;
  const peak = Math.max(r, g, b);
  const scale = peak > max ? max / peak : 1;
  const clamp = (v) => Math.max(min, v * scale);
  return new Color3(clamp(r), clamp(g), clamp(b));
}
