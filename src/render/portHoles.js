/**
 * portHoles.js — 設備のベルトの出入口を、高さ1ブロックの穴にする（2.99.0、2026-12-30 ユーザー決定）。
 *
 * 設備のモデルは箱や円柱の組み合わせなので、口の所の箱形の範囲に入る三角形を切り取るだけで穴になる。
 * 切り口は、同じ場所に置くトンネル形の枠（transportModels.js の portMarker）が隠す。
 * 設備を足すときは buildings.json の ports に書くだけでよく、モデル側に穴を作る必要はない。
 */
import { portOutsideCell, worldPorts } from '../systems/shapes.js';
import { DIRS } from '../world/directions.js';

const { Matrix, Vector3, VertexBuffer } = BABYLON;

/** 穴の幅（ベルトが入る幅）と奥行き。単位はブロック */
export const HOLE_WIDTH = 0.84;
export const HOLE_DEPTH = 0.5;
const FLOOR = 0.03; // 床の板は残す
const OUTSIDE = 0.3; // 外の面から少し出た飾りも切る

/** 穴の高さ。1ブロック。設備の高さがそれに足りないものは、上の枠が入る分だけ低くする */
export function holeHeight(def) {
  return (def.size.height ?? 1) >= 1.2 ? 1 : 0.84;
}

export function hasBeltPorts(def) {
  return Boolean(def.ports?.some((port) => port.kind === 'item'));
}

/** モデルを def.size に合わせて伸び縮みさせる倍率（modelSize が無ければ等倍） */
export function modelScale(def) {
  const from = def.modelSize;
  if (!from) return { x: 1, y: 1, z: 1 };
  const x = def.size.width / from.width;
  const z = def.size.depth / from.depth;
  return { x, y: Math.min(1, Math.max(x, z, 0.45)), z };
}

/** 切り取る範囲 [最小, 最大]（回転前のモデルの座標） */
function holeBoxes(def) {
  const scale = modelScale(def);
  // 向き0で原点に置いたときの口の場所を使う（接続の計算と同じ関数なので、穴と口がずれない）
  return worldPorts(def, { x: 0, z: 0, y: 0, rotation: 0 }).filter((port) => port.kind === 'item').map((port) => {
    const { x: dx, z: dz } = DIRS[port.side];
    const faceX = port.x + 0.5 - def.size.width / 2 + dx * 0.5;
    const faceZ = port.z + 0.5 - def.size.depth / 2 + dz * 0.5;
    const next = portOutsideCell(port);
    const inner = next.x >= 0 && next.z >= 0 && next.x < def.size.width && next.z < def.size.depth; // 口が設備の内側を向くときは、外の床を切らない
    const range = (face, dir) => {
      if (!dir) return [face - HOLE_WIDTH / 2, face + HOLE_WIDTH / 2];
      const ends = [face + (inner ? 0 : dir * OUTSIDE), face - dir * HOLE_DEPTH];
      return [Math.min(...ends), Math.max(...ends)];
    };
    const [x0, x1] = range(faceX, dx);
    const [z0, z1] = range(faceZ, dz);
    return [
      [x0 / scale.x, (port.y + FLOOR) / scale.y, z0 / scale.z],
      [x1 / scale.x, (port.y + holeHeight(def)) / scale.y, z1 / scale.z],
    ];
  });
}

/** 頂点は { p: 位置（root の座標）, data: 全部の頂点データ }。u→v の t の所の頂点 */
function between(u, v, t) {
  const mix = (a, b) => a.map((value, i) => value + (b[i] - value) * t);
  return { p: mix(u.p, v.p), data: mix(u.data, v.data) };
}

/** 多角形を面（axis の座標 = at）で2つに分ける。sign の側が outside */
function split(polygon, axis, at, sign) {
  const outside = [];
  const inside = [];
  polygon.forEach((u, i) => {
    const v = polygon[(i + 1) % polygon.length];
    const du = (u.p[axis] - at) * sign;
    const dv = (v.p[axis] - at) * sign;
    (du > 0 ? outside : inside).push(u);
    if (du > 0 !== dv > 0) {
      const cut = between(u, v, du / (du - dv));
      outside.push(cut);
      inside.push(cut);
    }
  });
  return [outside, inside];
}

/** 多角形から箱の中の部分を除いた残り。箱に触れなければ null */
function subtractBox(polygon, [min, max]) {
  if ([0, 1, 2].some((axis) => polygon.every((v) => v.p[axis] >= max[axis]) || polygon.every((v) => v.p[axis] <= min[axis]))) return null;
  const kept = [];
  let rest = polygon;
  for (const axis of [0, 1, 2]) {
    for (const [at, sign] of [[min[axis], -1], [max[axis], 1]]) {
      const [outside, inside] = split(rest, axis, at, sign);
      if (outside.length > 2) kept.push(outside);
      rest = inside;
      if (rest.length < 3) return kept;
    }
  }
  return kept;
}

function carveMesh(mesh, toRoot, boxes) {
  const kinds = mesh.getVerticesDataKinds().map((kind) => ({ kind, size: mesh.getVertexBuffer(kind).getSize(), values: mesh.getVerticesData(kind) }));
  const position = kinds.findIndex(({ kind }) => kind === VertexBuffer.PositionKind);
  kinds.unshift(...kinds.splice(position, 1)); // 位置を data の先頭に置く
  const vertices = Array.from({ length: mesh.getTotalVertices() }, (_, i) => {
    const data = kinds.flatMap(({ size, values }) => Array.from(values.slice(i * size, (i + 1) * size)));
    return { p: Vector3.TransformCoordinates(new Vector3(data[0], data[1], data[2]), toRoot).asArray(), data };
  });
  const indices = mesh.getIndices();
  let polygons = [];
  for (let i = 0; i < indices.length; i += 3) polygons.push([vertices[indices[i]], vertices[indices[i + 1]], vertices[indices[i + 2]]]);
  let changed = false;
  for (const box of boxes) {
    polygons = polygons.flatMap((polygon) => {
      const kept = subtractBox(polygon, box);
      if (!kept) return [polygon];
      changed = true;
      return kept;
    });
  }
  if (!changed) return;
  if (!polygons.length) polygons.push([vertices[0], vertices[0], vertices[0]]); // 全部切れた部品も、空のメッシュにはしない

  const outVertices = polygons.flat();
  const outIndices = [];
  let start = 0;
  for (const polygon of polygons) {
    for (let i = 1; i < polygon.length - 1; i += 1) outIndices.push(start, start + i, start + i + 1);
    start += polygon.length;
  }
  mesh.makeGeometryUnique();
  let offset = 0;
  for (const { kind, size } of kinds) {
    const from = offset;
    mesh.setVerticesData(kind, Float32Array.from(outVertices.flatMap((vertex) => vertex.data.slice(from, from + size))), false, size);
    offset += size;
  }
  mesh.setIndices(outIndices);
}

/** 設備のモデル（fitModelToSize で縮める前）の、ベルトの口の所を切り取る */
export function carvePortHoles(root, def) {
  if (!root || !hasBeltPorts(def)) return;
  const boxes = holeBoxes(def);
  root.computeWorldMatrix(true);
  const inverse = Matrix.Invert(root.getWorldMatrix());
  for (const mesh of root.getChildMeshes(false)) {
    if (mesh.isAnInstance || !mesh.getIndices()?.length) continue;
    carveMesh(mesh, mesh.computeWorldMatrix(true).multiply(inverse), boxes);
  }
}
