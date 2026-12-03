/**
 * noise.js
 * シード付きのなめらかなノイズ（値ノイズの重ね合わせ）。ワールド生成と地形の見た目で使う。
 */
import { createSeededRandom } from './random.js';

/** 0〜1 のなめらかなノイズ関数 (x, z) => number を作る */
export function createNoise(seed) {
  const random = createSeededRandom(seed);
  const size = 256;
  const table = new Float32Array(size * size);
  for (let i = 0; i < table.length; i += 1) table[i] = random();
  const lookup = (x, z) => table[((z & (size - 1)) * size) + (x & (size - 1))];
  const smooth = (t) => t * t * (3 - 2 * t);
  const valueNoise = (x, z) => {
    const x0 = Math.floor(x);
    const z0 = Math.floor(z);
    const tx = smooth(x - x0);
    const tz = smooth(z - z0);
    const a = lookup(x0, z0) + (lookup(x0 + 1, z0) - lookup(x0, z0)) * tx;
    const b = lookup(x0, z0 + 1) + (lookup(x0 + 1, z0 + 1) - lookup(x0, z0 + 1)) * tx;
    return a + (b - a) * tz;
  };
  return (x, z) => valueNoise(x + 1000, z + 1000) * 0.65 + valueNoise(x * 2.1 + 500, z * 2.1 + 500) * 0.35;
}

/** ノイズの値（0.5付近に集まりがち）を 0〜1 に広げる */
export function stretch(value, amount = 1.9) {
  return Math.min(1, Math.max(0, (value - 0.5) * amount + 0.5));
}

/* ---------------- 巨大ワールド用（繰り返しの無いノイズ） ---------------- */

/** 整数座標とシードから 0〜1 の値を作るハッシュ（表を持たないので数km先でも繰り返さない） */
export function hash2(seed, x, z) {
  let h = Math.imul(x | 0, 0x27d4eb2d) ^ Math.imul(z | 0, 0x165667b1) ^ Math.imul(seed | 0, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** 0〜1 の値ノイズ（1オクターブ）。scale はノイズ1格子の大きさ（ブロック） */
export function createValueNoise(seed) {
  const s = seed | 0;
  return (x, z) => {
    const x0 = Math.floor(x);
    const z0 = Math.floor(z);
    const fx = x - x0;
    const fz = z - z0;
    const tx = fx * fx * (3 - 2 * fx);
    const tz = fz * fz * (3 - 2 * fz);
    const a = hash2(s, x0, z0);
    const b = hash2(s, x0 + 1, z0);
    const c = hash2(s, x0, z0 + 1);
    const d = hash2(s, x0 + 1, z0 + 1);
    const ab = a + (b - a) * tx;
    const cd = c + (d - c) * tx;
    return ab + (cd - ab) * tz;
  };
}

/**
 * フラクタルノイズ（オクターブの重ね合わせ）。0〜1 付近の値
 * @param {number} seed
 * @param {number} octaves
 */
export function createFbm(seed, octaves = 4, lacunarity = 2.03, gain = 0.5) {
  const layers = [];
  for (let i = 0; i < octaves; i += 1) layers.push(createValueNoise(seed + i * 7919));
  let norm = 0;
  for (let i = 0, amp = 1; i < octaves; i += 1, amp *= gain) norm += amp;
  return (x, z) => {
    let sum = 0;
    let amp = 1;
    let freq = 1;
    for (let i = 0; i < octaves; i += 1) {
      sum += layers[i](x * freq + i * 31.7, z * freq - i * 17.3) * amp;
      amp *= gain;
      freq *= lacunarity;
    }
    return sum / norm;
  };
}

/** 尾根のノイズ（山脈の稜線）。0〜1、1 が尾根 */
export function createRidged(seed, octaves = 3) {
  const layers = [];
  for (let i = 0; i < octaves; i += 1) layers.push(createValueNoise(seed + i * 104729));
  return (x, z) => {
    let sum = 0;
    let amp = 0.6;
    let freq = 1;
    let weight = 1;
    let norm = 0;
    for (let i = 0; i < octaves; i += 1) {
      let v = 1 - Math.abs(layers[i](x * freq, z * freq) * 2 - 1);
      v *= v * weight;
      weight = Math.min(1, v * 1.6);
      sum += v * amp;
      norm += amp;
      amp *= 0.5;
      freq *= 2.1;
    }
    return sum / norm;
  };
}
