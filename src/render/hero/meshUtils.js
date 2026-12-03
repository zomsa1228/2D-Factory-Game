/**
 * meshUtils.js — 独自メッシュ生成の共通部品（Babylon.js のグローバル BABYLON を使う）
 * skills/anime-character/lib/meshUtils.js をゲームへ取り込んだもの（材質の種類 shadeKind を追加）。
 * 座標系: Y上、正面 = -Z（ゲーム prototype-26-2 と同じ）。頭部モジュールは「あご=0、頭頂=1」の頭部単位で作り、
 * 親ノードの scaling で実寸にする。
 */

export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export const smoothstep = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
export const gauss2 = (dx, dy, sx, sy) => Math.exp(-((dx / sx) ** 2) - ((dy / sy) ** 2));

/** '#rrggbb' → [r,g,b]（0〜1） */
export function hex(h) {
  const n = parseInt(h.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}
export const mixRGB = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];

/**
 * 単調3次補間（Fritsch–Carlson）。xs 昇順。行き過ぎ（オーバーシュート）が出ないので輪郭カーブに向く。
 */
export function monotoneSpline(xs, ys) {
  const n = xs.length;
  const d = new Array(n - 1);
  const m = new Array(n);
  for (let i = 0; i < n - 1; i += 1) d[i] = (ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i]);
  m[0] = d[0];
  m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i += 1) m[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2;
  for (let i = 0; i < n - 1; i += 1) {
    if (d[i] === 0) { m[i] = 0; m[i + 1] = 0; continue; }
    const a = m[i] / d[i];
    const b = m[i + 1] / d[i];
    const s = a * a + b * b;
    if (s > 9) { const t = 3 / Math.sqrt(s); m[i] = t * a * d[i]; m[i + 1] = t * b * d[i]; }
  }
  return (x) => {
    if (x <= xs[0]) return ys[0];
    if (x >= xs[n - 1]) return ys[n - 1];
    let i = 0;
    while (x > xs[i + 1]) i += 1;
    const h = xs[i + 1] - xs[i];
    const t = (x - xs[i]) / h;
    const t2 = t * t;
    const t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * ys[i] + (t3 - 2 * t2 + t) * h * m[i]
      + (-2 * t3 + 3 * t2) * ys[i + 1] + (t3 - t2) * h * m[i + 1];
  };
}

/** Catmull-Rom で制御点列（Vector3）をなめらかな点列に。count は出力点数 */
export function catmullRomPath(points, count) {
  const V3 = BABYLON.Vector3;
  const out = [];
  const n = points.length;
  for (let k = 0; k < count; k += 1) {
    const s = (k / (count - 1)) * (n - 1);
    const i = Math.min(n - 2, Math.floor(s));
    const t = s - i;
    const p0 = points[Math.max(0, i - 1)];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[Math.min(n - 1, i + 2)];
    out.push(V3.CatmullRom(p0, p1, p2, p3, t));
  }
  return out;
}

/** 行×列の格子インデックス。wrapCols=true なら列方向を輪にする（頭の周回） */
export function gridIndices(rows, cols, wrapCols = false) {
  const idx = [];
  const cc = wrapCols ? cols : cols - 1;
  for (let r = 0; r < rows - 1; r += 1) {
    for (let c = 0; c < cc; c += 1) {
      const c2 = (c + 1) % cols;
      const a = r * cols + c;
      const b = r * cols + c2;
      const d = (r + 1) * cols + c;
      const e = (r + 1) * cols + c2;
      idx.push(a, d, b, b, d, e);
    }
  }
  return idx;
}

/**
 * 配列からメッシュを作る。colors は RGBA（A は「影のなりやすさ」: 0.5標準 / 0常に影 / 1影にならない）。
 * outlineWidth（頂点ごと 0〜1）を渡すとアウトライン用の属性を持たせる。
 */
export function buildMesh(name, scene, { positions, indices, colors, uvs, outlineWidth, flip = false, kind = 0, kinds }) {
  const vd = new BABYLON.VertexData();
  vd.positions = positions;
  vd.indices = flip ? flipWinding(indices) : indices;
  const normals = [];
  BABYLON.VertexData.ComputeNormals(positions, vd.indices, normals);
  vd.normals = normals;
  if (colors) vd.colors = colors;
  if (uvs) vd.uvs = uvs;
  const mesh = new BABYLON.Mesh(name, scene);
  vd.applyToMesh(mesh, true);
  mesh.hasVertexAlpha = false;
  if (outlineWidth) mesh.setVerticesData('outlineWidth', outlineWidth, false, 1);
  // 材質の種類（0=服 1=肌 2=髪 3=金属）。主人公は1つのトゥーン材質で塗り分ける（toon.js）
  setKind(mesh, kinds ?? kind);
  return mesh;
}

/** 頂点ごとの材質の種類を設定する（数値なら全頂点同じ） */
export function setKind(mesh, kind) {
  const count = mesh.getTotalVertices();
  const data = typeof kind === 'number' ? new Float32Array(count).fill(kind) : Float32Array.from(kind);
  mesh.setVerticesData('shadeKind', data, false, 1);
}

export function flipWinding(indices) {
  const out = indices.slice();
  for (let i = 0; i < out.length; i += 3) { const t = out[i + 1]; out[i + 1] = out[i + 2]; out[i + 2] = t; }
  return out;
}

/** 位置が同じ頂点の法線を平均した「アウトライン用法線」を属性 outlineNormal として持たせる */
export function computeOutlineNormals(mesh) {
  const VB = BABYLON.VertexBuffer;
  const pos = mesh.getVerticesData(VB.PositionKind);
  const nor = mesh.getVerticesData(VB.NormalKind);
  const key = (i) => `${pos[i].toFixed(4)},${pos[i + 1].toFixed(4)},${pos[i + 2].toFixed(4)}`;
  const acc = new Map();
  for (let i = 0; i < pos.length; i += 3) {
    const k = key(i);
    const a = acc.get(k) ?? [0, 0, 0];
    a[0] += nor[i]; a[1] += nor[i + 1]; a[2] += nor[i + 2];
    acc.set(k, a);
  }
  const out = new Float32Array(nor.length);
  for (let i = 0; i < pos.length; i += 3) {
    const a = acc.get(key(i));
    const l = Math.hypot(a[0], a[1], a[2]) || 1;
    out[i] = a[0] / l; out[i + 1] = a[1] / l; out[i + 2] = a[2] / l;
  }
  mesh.setVerticesData('outlineNormal', out, false, 3);
  if (!mesh.getVerticesData('outlineWidth')) {
    mesh.setVerticesData('outlineWidth', new Float32Array(pos.length / 3).fill(1), false, 1);
  }
}

/**
 * 法線を楕円体の法線に寄せる（顔の陰影を大きな塊にする: Normal Sphering）。
 * weightFn(x,y,z) → 0〜1 で頂点ごとの寄せ具合を指定。
 */
export function sphereizeNormals(mesh, center, radii, weightFn) {
  const VB = BABYLON.VertexBuffer;
  const pos = mesh.getVerticesData(VB.PositionKind);
  const nor = mesh.getVerticesData(VB.NormalKind);
  for (let i = 0; i < pos.length; i += 3) {
    const w = weightFn(pos[i], pos[i + 1], pos[i + 2]);
    if (w <= 0) continue;
    let sx = (pos[i] - center.x) / (radii.x * radii.x);
    let sy = (pos[i + 1] - center.y) / (radii.y * radii.y);
    let sz = (pos[i + 2] - center.z) / (radii.z * radii.z);
    const sl = Math.hypot(sx, sy, sz) || 1;
    sx /= sl; sy /= sl; sz /= sl;
    let nx = lerp(nor[i], sx, w);
    let ny = lerp(nor[i + 1], sy, w);
    let nz = lerp(nor[i + 2], sz, w);
    const nl = Math.hypot(nx, ny, nz) || 1;
    nor[i] = nx / nl; nor[i + 1] = ny / nl; nor[i + 2] = nz / nl;
  }
  mesh.updateVerticesData(VB.NormalKind, nor);
}

/** 頂点数・三角形数 */
export function meshStats(meshes) {
  let v = 0;
  let t = 0;
  for (const m of meshes) { v += m.getTotalVertices(); t += m.getTotalIndices() / 3; }
  return { vertices: v, triangles: t };
}
