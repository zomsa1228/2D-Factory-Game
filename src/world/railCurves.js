/**
 * railCurves.js
 * 線路の角を4×4の大きなカーブにする（2026-12-03 ユーザー指定「線路の角はベルトコンベアーみたいに丸めよう。
 * ただし列車が曲がる描写が変にならないように4×4のカーブにしよう」）。
 *
 * きまり:
 * - 直角に曲がるセル（角）から両方向に、まっすぐの線路が3マスずつ同じ高さで続いていれば、
 *   角＋両側3マス（L字の7マス、4×4の範囲）を半径3.5の円弧として描き、列車もその円弧の上を走る。
 * - 足りない角（短い・分岐・斜面・ターミナルの線路）は今までどおりの直角のまま。
 * - 列車の経路（マス目）は変えない。位置を円弧に写すだけなので、駅・停車・積み下ろしのきまりは同じ。
 *
 * levelAt(x, z): そのセルの線路の高さ（なければ undefined）。
 * eligible(x, z): カーブにしてよい線路か（ふつうの線路だけ）。
 * connected(ax, az, bx, bz): 隣どうしがつながっているか。
 */
import { RAIL_DIRS, railSlope } from './railSlope.js';

export const CURVE_LEG = 3;
export const CURVE_RADIUS = CURVE_LEG + 0.5;

const same = (a, b) => Math.abs(a - b) < 0.01;

/** @returns {Map<string, {cx:number, cz:number, a:{x,z}, b:{x,z}, y:number}>} セル → カーブ */
export function buildRailCurves(cells, { levelAt, eligible, connected }) {
  const links = (x, z) => RAIL_DIRS.map(([dx, dz]) => connected(x, z, x + dx, z + dz));
  const sorted = [...cells].sort((p, q) => p.z - q.z || p.x - q.x);
  const map = new Map();
  for (const { x, z } of sorted) {
    if (map.has(`${x},${z}`) || !eligible(x, z)) continue;
    const y = levelAt(x, z);
    if (y === undefined || railSlope(levelAt, x, z) >= 0) continue;
    const on = links(x, z);
    if (on.filter(Boolean).length !== 2) continue;
    const dirs = on.map((v, i) => (v ? i : -1)).filter((i) => i >= 0);
    if (dirs[0] % 2 === dirs[1] % 2) continue; // まっすぐ
    const legs = dirs.map((i) => ({ x: RAIL_DIRS[i][0], z: RAIL_DIRS[i][1], i }));
    const claimed = [`${x},${z}`];
    let ok = true;
    for (const leg of legs) {
      for (let k = 1; k <= CURVE_LEG && ok; k += 1) {
        const lx = x + leg.x * k;
        const lz = z + leg.z * k;
        const key = `${lx},${lz}`;
        const level = levelAt(lx, lz);
        if (map.has(key) || !eligible(lx, lz) || level === undefined || !same(level, y) || railSlope(levelAt, lx, lz) >= 0) { ok = false; break; }
        const l = links(lx, lz);
        // 脚の線路は脚の向き（行き・戻り）だけにつながる（分岐はカーブにしない）
        if (l.some((v, i) => v && i % 2 !== leg.i % 2)) { ok = false; break; }
        if (!l[(leg.i + 2) % 4]) { ok = false; break; }
        if (k < CURVE_LEG && !l[leg.i]) { ok = false; break; }
        claimed.push(key);
      }
    }
    if (!ok) continue;
    const curve = { cx: x + 0.5, cz: z + 0.5, a: { x: legs[0].x, z: legs[0].z }, b: { x: legs[1].x, z: legs[1].z }, y };
    for (const key of claimed) map.set(key, curve);
  }
  return map;
}

/** 円弧上の点。s は脚a の端（0）→ 角（3.5）→ 脚b の端（7） */
export function curvePoint(curve, s) {
  const R = CURVE_RADIUS;
  const theta = (s / (2 * R)) * (Math.PI / 2);
  const ox = curve.cx + R * (curve.a.x + curve.b.x);
  const oz = curve.cz + R * (curve.a.z + curve.b.z);
  const cos = Math.cos(theta);
  const sin = Math.sin(theta);
  return {
    x: ox - R * curve.b.x * cos - R * curve.a.x * sin,
    z: oz - R * curve.b.z * cos - R * curve.a.z * sin,
    // 脚a → 脚b へ進むときの向き
    tx: curve.b.x * sin - curve.a.x * cos,
    tz: curve.b.z * sin - curve.a.z * cos,
  };
}

/** マス目の経路上の点 (x, z) を、カーブの中なら円弧の上に写す。dir は進む向き（向きを合わせる） */
export function smoothOnCurve(curves, x, z, dir) {
  if (!curves?.size) return null;
  const curve = curves.get(`${Math.floor(x)},${Math.floor(z)}`);
  if (!curve) return null;
  const rx = x - curve.cx;
  const rz = z - curve.cz;
  const ua = rx * curve.a.x + rz * curve.a.z;
  const ub = rx * curve.b.x + rz * curve.b.z;
  const R = CURVE_RADIUS;
  let s;
  if (Math.abs(ub) < 0.02 && ua >= -0.02 && ua <= R) s = R - Math.max(0, ua);
  else if (Math.abs(ua) < 0.02 && ub >= -0.02 && ub <= R) s = R + Math.max(0, ub);
  else return null;
  const p = curvePoint(curve, s);
  let { tx, tz } = p;
  if (dir && tx * dir.x + tz * dir.z < 0) { tx = -tx; tz = -tz; }
  return { x: p.x, z: p.z, heading: Math.atan2(tx, tz) };
}
