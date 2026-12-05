/**
 * vehicleDockArrows.js
 * 乗り物の出入口の矢印（2026-12-03 ユーザー「乗り物が出入りする場所に専用色の矢印がほしい」）。
 *
 * - 色は乗り物専用の紫 #c77dff。ベルトの搬入(青緑 #4fd1b8)・搬出(橙 #f08a2c)・液体(青 #5fb4ff)・燃料(黄 #e2a23b)と混ざらない色。
 * - 形も二重の山形（＞＞）にして、ベルトの一本矢印と色以外でも見分けられるようにする。
 * - 置いた設備: 実際に乗り物が止まる道・線路のマスに、設備へ向かう矢印を地面に描く（面ごとに1つ）。
 *   まだ道・線路がない設備は、建築中だけ全部の面に薄い矢印を出す（どこに敷けばよいかの目安）。
 * - 設置プレビュー: 全部の面に矢印（トラックターミナル・駅・貨物プラットフォームはどの面でも乗り物を受け付けるため）。
 *
 * 描画負荷: 種類ごとに1メッシュの thin instance。位置は main から 0.5 秒ごとに渡し、揺れだけ毎フレーム。
 */
import { terminalTrack, terminalRoad, localToWorldCell } from '../systems/shapes.js';

const { Mesh, StandardMaterial, Color3, VertexData, Matrix, Quaternion, Vector3 } = BABYLON;

export const VEHICLE_DOCK_COLOR = '#c77dff';

/** 二重の山形の矢印（先端はローカル -Z）。幅は道1マスより少し狭い */
function buildChevronArrow(scene, name) {
  const w = 0.42;
  const t = 0.17;
  const positions = [];
  const indices = [];
  for (const z0 of [-0.36, 0.06]) {
    const base = positions.length / 3;
    // 外側の先端・左・右、内側の先端・左・右
    positions.push(
      0, 0, z0, -w, 0, z0 + w, w, 0, z0 + w,
      0, 0, z0 + t, -w, 0, z0 + w + t, w, 0, z0 + w + t,
    );
    indices.push(base + 1, base, base + 3, base + 1, base + 3, base + 4);
    indices.push(base, base + 2, base + 5, base, base + 5, base + 3);
  }
  const normals = [];
  VertexData.ComputeNormals(positions, indices, normals);
  const data = new VertexData();
  data.positions = positions;
  data.indices = indices;
  data.normals = normals;
  const mesh = new Mesh(name, scene);
  data.applyToMesh(mesh);
  mesh.isPickable = false;
  return mesh;
}

function material(scene, name, alpha) {
  const mat = new StandardMaterial(name, scene);
  mat.emissiveColor = Color3.FromHexString(VEHICLE_DOCK_COLOR);
  mat.diffuseColor = Color3.Black();
  mat.specularColor = Color3.Black();
  mat.disableLighting = true;
  mat.backFaceCulling = false;
  mat.alpha = alpha;
  return mat;
}

/**
 * 設備のまわりの面ごとの矢印の位置。
 * @param {{x:number, z:number, width:number, depth:number, y:number, lift?:number}} rect 設備の占有（回転後）。lift は地面からの浮かせ量（線路の上に出すため）
 * @param {(x:number, z:number) => boolean} [isDock] そのマスに乗り物が止まれるか。省略時は全部の面
 * @returns {Array<{x:number, y:number, z:number, angle:number}>}
 */
export function dockArrowsAround(rect, isDock = null, yAt = null) {
  const sides = [
    // 面の外側のマスの並びと、設備へ向かう向き（dx, dz）
    { cells: range(rect.x, rect.width).map((x) => ({ x, z: rect.z - 1 })), dx: 0, dz: 1 },
    { cells: range(rect.x, rect.width).map((x) => ({ x, z: rect.z + rect.depth })), dx: 0, dz: -1 },
    { cells: range(rect.z, rect.depth).map((z) => ({ x: rect.x - 1, z })), dx: 1, dz: 0 },
    { cells: range(rect.z, rect.depth).map((z) => ({ x: rect.x + rect.width, z })), dx: -1, dz: 0 },
  ];
  const arrows = [];
  for (const side of sides) {
    const cells = isDock ? side.cells.filter((cell) => isDock(cell.x, cell.z)) : side.cells;
    if (!cells.length) continue;
    const cx = cells.reduce((sum, cell) => sum + cell.x, 0) / cells.length + 0.5;
    const cz = cells.reduce((sum, cell) => sum + cell.z, 0) / cells.length + 0.5;
    const y = (yAt ? Math.max(...cells.map((cell) => yAt(cell.x, cell.z))) : rect.y) + (rect.lift ?? 0);
    // 先端が設備の屋根の下に隠れないよう、マスの中心より少し外に置く
    arrows.push({ x: cx - side.dx * 0.12, y, z: cz - side.dz * 0.12, angle: Math.atan2(-side.dx, -side.dz) });
  }
  return arrows;
}

/**
 * 線路一体型のターミナルの矢印（2026-12-03）。ends: 線路の両端の外側（ここに線路をつなげる）、bay: 貨物ターミナルの東側（コンテナトラックの停車位置）
 * @param {{x:number, z:number, rotation:number, y?:number}} building
 */
export function trackTerminalArrows(def, building, yAt = null) {
  const track = terminalTrack(def, building);
  const baseY = building.y ?? 0;
  // 幅2の駅（2026-12-05）: 端は粗い格子の座標なので、世界座標の 2×2 区画の中心に描く
  const g = track?.gauge === 2 ? 2 : 1;
  if (g === 2) {
    return {
      ends: track.ends.map((end) => ({
        cell: { x: end.x * 2, z: end.z * 2 },
        gauge: 2,
        x: end.x * 2 + 1 - end.inward.x * 0.2,
        y: (yAt ? yAt(end.x * 2, end.z * 2) : baseY) + 0.26,
        z: end.z * 2 + 1 - end.inward.z * 0.2,
        angle: Math.atan2(-end.inward.x, -end.inward.z),
      })),
      bay: trackBay(def, building, yAt, baseY),
    };
  }
  const ends = (track?.ends ?? []).map((end) => ({
    cell: { x: end.x, z: end.z },
    x: end.x + 0.5 - end.inward.x * 0.1,
    y: (yAt ? yAt(end.x, end.z) : baseY) + 0.26,
    z: end.z + 0.5 - end.inward.z * 0.1,
    angle: Math.atan2(-end.inward.x, -end.inward.z),
  }));
  return { ends, bay: trackBay(def, building, yAt, baseY) };
}

/** 道が一体になったターミナル（2026-12-05）: 道の両端の外側（2×2区画の中心）に、ターミナルへ入る向きの矢印 */
export function roadTerminalArrows(def, building, yAt) {
  const road = terminalRoad(def, building);
  const baseY = building.y ?? 0;
  return (road?.ends ?? []).map((end) => ({
    cell: { x: end.x, z: end.z },
    x: end.x + 1 - end.inward.x * 0.2,
    y: (yAt ? yAt(end.x, end.z) : baseY) + 0.1,
    z: end.z + 1 - end.inward.z * 0.2,
    angle: Math.atan2(-end.inward.x, -end.inward.z),
  }));
}

function trackBay(def, building, yAt, baseY) {
  const bay = [];
  if (def.truckBay && !def.roadLane) {
    // 東の辺の外側の中央に、ターミナルへ向かう矢印
    const a = localToWorldCell(def, building, def.size.width, Math.floor(def.size.depth / 2) - 1);
    const b = localToWorldCell(def, building, def.size.width, Math.floor(def.size.depth / 2));
    const inner = localToWorldCell(def, building, def.size.width - 1, Math.floor(def.size.depth / 2));
    const dx = inner.x - b.x;
    const dz = inner.z - b.z;
    bay.push({ x: (a.x + b.x) / 2 + 0.5 - dx * 0.1, y: (yAt ? yAt(b.x, b.z) : baseY), z: (a.z + b.z) / 2 + 0.5 - dz * 0.1, angle: Math.atan2(-dx, -dz) });
  }
  return bay;
}

function range(start, count) {
  return Array.from({ length: count }, (_, i) => start + i);
}

export class VehicleDockArrows {
  constructor(scene) {
    this.layers = {};
    for (const [key, alpha] of [['dock', 0.95], ['hint', 0.45], ['ghost', 0.9]]) {
      const mesh = buildChevronArrow(scene, `vehicle_dock_${key}`);
      mesh.material = material(scene, `vehicle_dock_${key}_mat`, alpha);
      mesh.renderingGroupId = key === 'ghost' ? 1 : 0;
      mesh.thinInstanceSetBuffer('matrix', new Float32Array(16), 16, false);
      mesh.thinInstanceCount = 0;
      mesh.isVisible = false;
      this.layers[key] = { mesh, list: [], capacity: 0, buffer: null };
    }
    this.matrix = new Matrix();
    this.quat = new Quaternion();
    this.scale = new Vector3(1.15, 1, 1.15);
    this.pos = new Vector3();
  }

  /** 置いた設備の矢印（dock: 道・線路あり、hint: まだ無い設備の目安） */
  update(dock, hint) {
    this.layers.dock.list = dock ?? [];
    this.layers.hint.list = hint ?? [];
  }

  showGhost(list) {
    this.layers.ghost.list = list ?? [];
  }

  hideGhost() {
    this.layers.ghost.list = [];
  }

  /** 毎フレーム: 設備へ向かって少し進んでは戻る */
  animate() {
    const slide = ((performance.now() / 900) % 1) * 0.16 - 0.08;
    for (const layer of Object.values(this.layers)) {
      const { mesh, list } = layer;
      mesh.isVisible = list.length > 0;
      if (!list.length) {
        mesh.thinInstanceCount = 0;
        continue;
      }
      if (list.length > layer.capacity) {
        layer.capacity = Math.max(8, list.length * 2);
        layer.buffer = new Float32Array(layer.capacity * 16);
        mesh.thinInstanceSetBuffer('matrix', layer.buffer, 16, false);
      }
      list.forEach((arrow, index) => {
        Quaternion.RotationYawPitchRollToRef(arrow.angle, 0, 0, this.quat);
        // 先端（ローカル -Z）の向き = (-sin, -cos)
        this.pos.set(arrow.x - Math.sin(arrow.angle) * slide, arrow.y + 0.09, arrow.z - Math.cos(arrow.angle) * slide);
        Matrix.ComposeToRef(this.scale, this.quat, this.pos, this.matrix);
        this.matrix.copyToArray(layer.buffer, index * 16);
      });
      mesh.thinInstanceCount = list.length;
      mesh.thinInstanceBufferUpdated('matrix');
    }
  }
}
