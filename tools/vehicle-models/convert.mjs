// 乗り物の部品（STL、mm・Z が上・正面が -Y）→ ゲーム用の軽い形式（assets/vehicles/logiVehicleData.js）に変換する
// 使い方: npm i meshoptimizer のあと node convert.mjs <STLのフォルダ> ../../assets/vehicles/logiVehicleData.js
// 形式は src/render/siteModels.js の buildSiteModel が読む物と同じ。1ブロック = 100mm
import fs from 'node:fs';
import path from 'node:path';
import { MeshoptSimplifier } from 'meshoptimizer';

const [stlDir, outPath] = process.argv.slice(2);
await MeshoptSimplifier.ready;

const SCALE = 0.01;
const CREASE = Math.cos((38 * Math.PI) / 180);
const partsDir = path.join(import.meta.dirname, 'parts');

/** モデルごとの部品。at は置く場所(mm)、turn は真上から見た向き（度）、color は部品の色の代わり */
const MODELS = {
  truck_chassis: [['truck_glass'], ['truck_frame'], ['truck_trim'], ['truck_steel']],
  truck_cab: [['truck_cab', { color: '#ffffff' }]], // 色はゲーム側で種類ごとに塗る
  truck_bed: [['truck_deck'], ['truck_stakes']],
  truck_skeletal: [['truck_skeletal']],
  truck_wheel: [['truck_tyre'], ['truck_rim']],
  truck_wheel_dual: [['truck_tyre'], ['truck_rim'], ['truck_tyre', { at: [-14, 0, 0] }]],
  loco_body: [['loco_boiler'], ['loco_frame'], ['loco_red'], ['loco_brass'], ['loco_steel'], ['loco_glass']],
  loco_driver: [['loco_driver'], ['loco_tyre']],
  loco_small: [['loco_small']],
  loco_rod: [['loco_rod']],
  offroad_body: [['x_body'], ['x_glass'], ['x_frame'], ['x_tyre', { at: [0, 135, 98], turn: 90 }], ['x_rim', { at: [0, 135, 98], turn: 90 }]],
  offroad_axle: [['x_axle'], ['x_shock', { at: [46, 0, 9] }], ['x_shock', { at: [-46, 0, 9] }]],
  offroad_wheel: [['x_tyre'], ['x_rim']],
  offroad_spring: [['x_spring']],
};
/** 面を減らすときに許すずれ(mm) */
const ERROR = { truck_tyre: 0.4, truck_rim: 0.4, x_rim: 0.4, x_tyre: 0.3, loco_tyre: 0.3, loco_driver: 0.3, x_spring: 0.45, loco_boiler: 0.25, loco_brass: 0.3, loco_steel: 0.3 };

const round = (v) => Math.round(v * 1e3) / 1e3;
const partCache = new Map();

function loadPart(name) {
  if (partCache.has(name)) return partCache.get(name);
  const buffer = fs.readFileSync(path.join(stlDir, `${name}.stl`));
  const triangles = buffer.readUInt32LE(80);
  const index = new Uint32Array(triangles * 3);
  const positions = [];
  const seen = new Map();
  for (let t = 0; t < triangles; t += 1) {
    for (let k = 0; k < 3; k += 1) {
      const at = 84 + t * 50 + 12 + k * 12;
      const p = [0, 4, 8].map((o) => round(buffer.readFloatLE(at + o)));
      const key = p.join();
      let id = seen.get(key);
      if (id === undefined) { id = positions.length / 3; positions.push(...p); seen.set(key, id); }
      index[t * 3 + k] = id;
    }
  }
  const [simple] = MeshoptSimplifier.simplify(index, new Float32Array(positions), 3, 0, ERROR[name] ?? 0.15, ['ErrorAbsolute']);
  const color = /^\s*color "(#[0-9a-f]{6})"/m.exec(fs.readFileSync(path.join(partsDir, `${name}.part.txt`), 'utf8'))[1];
  const part = { positions, index: simple, color };
  partCache.set(name, part);
  return part;
}

function buildModel(entries) {
  const P = []; const N = []; const C = []; const I = [];
  for (const [name, { at = [0, 0, 0], turn = 0, color } = {}] of entries) {
    const part = loadPart(name);
    const rgb = [1, 3, 5].map((o) => parseInt((color ?? part.color).slice(o, o + 2), 16));
    const cos = Math.cos((turn * Math.PI) / 180); const sin = Math.sin((turn * Math.PI) / 180);
    const point = (id) => {
      const [x, y, z] = [0, 1, 2].map((k) => part.positions[id * 3 + k]);
      // Z が上 → Y が上（右手系 → 左手系なので、入れ替えるだけで裏返らない）
      return [(x * cos - y * sin + at[0]) * SCALE, (z + at[2]) * SCALE, (x * sin + y * cos + at[1]) * SCALE];
    };
    const faces = [];
    const around = new Map();
    for (let t = 0; t < part.index.length; t += 3) {
      const ids = [part.index[t], part.index[t + 1], part.index[t + 2]];
      const [a, b, c] = ids.map(point);
      const u = b.map((v, k) => v - a[k]); const w = c.map((v, k) => v - a[k]);
      // 座標を入れ替えたので外積の向きは逆
      const n = [w[1] * u[2] - w[2] * u[1], w[2] * u[0] - w[0] * u[2], w[0] * u[1] - w[1] * u[0]];
      const area = Math.hypot(...n);
      if (area < 1e-9) continue;
      const face = { ids, points: [a, b, c], n: n.map((v) => v / area), area };
      faces.push(face);
      for (const id of ids) { if (!around.has(id)) around.set(id, []); around.get(id).push(face); }
    }
    const seen = new Map();
    for (const face of faces) {
      face.ids.forEach((id, k) => {
        // 角度の近い面どうしだけ、なめらかにつなぐ
        const n = [0, 0, 0];
        for (const other of around.get(id)) {
          if (other.n[0] * face.n[0] + other.n[1] * face.n[1] + other.n[2] * face.n[2] < CREASE) continue;
          for (let j = 0; j < 3; j += 1) n[j] += other.n[j] * other.area;
        }
        const length = Math.hypot(...n) || 1;
        const normal = n.map((v) => Math.round((v / length) * 127));
        const key = `${id}:${normal}`;
        let out = seen.get(key);
        if (out === undefined) { out = P.length / 3; seen.set(key, out); P.push(...face.points[k]); N.push(...normal); C.push(...rgb); }
        I.push(out);
      });
    }
  }
  let max = 0; const lo = [9, 9, 9]; const hi = [-9, -9, -9];
  P.forEach((v, i) => { max = Math.max(max, Math.abs(v)); lo[i % 3] = Math.min(lo[i % 3], v); hi[i % 3] = Math.max(hi[i % 3], v); });
  const q = max / 32767;
  const b64 = (array) => Buffer.from(array.buffer).toString('base64');
  if (P.length / 3 > 65535) throw new Error('頂点が多すぎます');
  return { q, p: b64(Int16Array.from(P, (v) => Math.round(v / q))), n: b64(Int8Array.from(N)), c: b64(Uint8Array.from(C)), i: b64(Uint16Array.from(I)), size: hi.map((v, k) => round(v - lo[k])), tris: I.length / 3 };
}

const models = {};
for (const [name, entries] of Object.entries(MODELS)) {
  const { tris, ...model } = buildModel(entries);
  models[name] = model;
  console.log(name, tris, model.size);
}
fs.writeFileSync(outPath, `/* 乗り物（トラック・蒸気機関車・探索車）。tools/vehicle-models の部品から自動生成。手で書き換えない */\nexport default ${JSON.stringify({ atlas: null, models })};\n`);
console.log(fs.statSync(outPath).size, 'bytes');
