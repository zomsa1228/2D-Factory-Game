/**
 * railSlope.js
 * 線路（とトラック用の道）の斜面（2026-11-30 ユーザー指定「段差の付近に設置すると斜面になる（Minecraft方式）」）。
 *
 * きまり:
 * - 線路のセルの隣（上下左右）に、ちょうど1段高い線路があれば、そのセルは「そちらへ上る斜面」になる。
 *   斜面はまっすぐ（上る向きとその反対だけにつながる）。高い側の端で隣の高さに、低い側の端で自分の高さになる。
 * - 同じ高さの線路どうしはつながる（ただし斜面の横からはつながらない）。
 *   1段違う線路どうしは、低い方がそちらへ上る斜面ならつながる。2段以上はつながらない。
 * - 線路の高さは設置したセルの地面（地形の段・土台）で決まるので、段差の手前に置くだけで斜面になる。
 *
 * levelAt(x, z) は「そのセルの線路の高さ（線路がなければ undefined）」を返す関数。t は1区画の大きさ（道は2）。
 */

/** 向き: 0 = -Z, 1 = -X, 2 = +Z, 3 = +X（設備の回転・RailRenderer と同じ） */
export const RAIL_DIRS = [
  [0, -1],
  [-1, 0],
  [0, 1],
  [1, 0],
];

const same = (a, b) => Math.abs(a - b) < 0.01;

export function dirIndex(dx, dz) {
  if (dz < 0) return 0;
  if (dx < 0) return 1;
  if (dz > 0) return 2;
  return 3;
}

/** そのセルが斜面なら上る向き（0〜3）、斜面でなければ -1 */
export function railSlope(levelAt, x, z, t = 1) {
  const y = levelAt(x, z);
  if (y === undefined) return -1;
  for (let i = 0; i < 4; i += 1) {
    const [dx, dz] = RAIL_DIRS[i];
    const next = levelAt(x + dx * t, z + dz * t);
    if (next !== undefined && same(next, y + 1)) return i;
  }
  return -1;
}

/** 隣り合う2つの区画の線路がつながっているか */
export function railConnected(levelAt, ax, az, bx, bz, t = 1) {
  const a = levelAt(ax, az);
  const b = levelAt(bx, bz);
  if (a === undefined || b === undefined) return false;
  const dir = dirIndex(Math.sign(bx - ax), Math.sign(bz - az));
  if (same(a, b)) {
    // 斜面の横からはつながらない
    const sa = railSlope(levelAt, ax, az, t);
    if (sa >= 0 && sa % 2 !== dir % 2) return false;
    const sb = railSlope(levelAt, bx, bz, t);
    if (sb >= 0 && sb % 2 !== dir % 2) return false;
    return true;
  }
  if (same(b, a + 1)) return railSlope(levelAt, ax, az, t) === dir;
  if (same(a, b + 1)) return railSlope(levelAt, bx, bz, t) === (dir + 2) % 4;
  return false;
}

/**
 * 区画の中の点 (x, z) での線路の上面の高さ。斜面なら低い端から高い端へ1段ぶん上がる
 * @param {number} cellX 区画の最小角
 * @param {number} cellZ
 */
export function railHeightAt(levelAt, cellX, cellZ, x, z, t = 1) {
  const y = levelAt(cellX, cellZ);
  if (y === undefined) return undefined;
  const slope = railSlope(levelAt, cellX, cellZ, t);
  if (slope < 0) return y;
  const fx = Math.min(1, Math.max(0, (x - cellX) / t));
  const fz = Math.min(1, Math.max(0, (z - cellZ) / t));
  const along = slope === 3 ? fx : slope === 1 ? 1 - fx : slope === 2 ? fz : 1 - fz;
  return y + along;
}
