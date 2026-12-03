/**
 * random.js
 * シード値から同じ乱数列を再現するための疑似乱数（仕様20-2）。
 * Math.random() はワールド生成に使わない。
 */

/** mulberry32: 32bitシードから 0以上1未満 の乱数を返す関数を作る */
export function createSeededRandom(seed) {
  let state = seed >>> 0;
  return function nextRandom() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** min以上max以下の整数 */
export function randomInt(random, min, max) {
  return Math.floor(random() * (max - min + 1)) + min;
}

/** 配列から1つ選ぶ */
export function randomPick(random, list) {
  return list[Math.floor(random() * list.length)];
}
