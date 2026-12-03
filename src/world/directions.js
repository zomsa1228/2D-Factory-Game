/**
 * directions.js
 * 水平4方向の規格（仮規格。仕様27「基本モデルの寸法・原点・ピボット規格」は未確定）。
 *
 * 方向番号は設備の回転と同じ: 0=南(-Z) 1=西(-X) 2=北(+Z) 3=東(+X)（上から見て時計回り）。
 * 回転 r の設備の「正面」は方向 r。右手側は r+1、背面は r+2、左手側は r+3。
 */
export const DIRS = [
  { x: 0, z: -1, name: '南' },
  { x: -1, z: 0, name: '西' },
  { x: 0, z: 1, name: '北' },
  { x: 1, z: 0, name: '東' },
];

export const SIDE_OFFSET = { front: 0, right: 1, back: 2, left: 3 };

export function turn(dir, steps) {
  return (((dir + steps) % 4) + 4) % 4;
}

export function opposite(dir) {
  return turn(dir, 2);
}

/** 2セル間の方向（隣接していなければ -1） */
export function dirBetween(from, to) {
  const dx = to.x - from.x;
  const dz = to.z - from.z;
  return DIRS.findIndex((dir) => dir.x === dx && dir.z === dz);
}

export function step(cell, dir, count = 1) {
  return { x: cell.x + DIRS[dir].x * count, y: cell.y ?? 0, z: cell.z + DIRS[dir].z * count };
}

export function cellKey3(x, y, z) {
  return `${x},${y},${z}`;
}

/** 回転0のローカル方向ベクトルを回転 r 分まわす（Babylon の rotation.y = r·90° と同じ向き） */
export function rotateVector(vx, vz, rotation) {
  let x = vx;
  let z = vz;
  for (let i = 0; i < ((rotation % 4) + 4) % 4; i += 1) {
    const nx = z;
    const nz = -x;
    x = nx;
    z = nz;
  }
  return { x, z };
}
