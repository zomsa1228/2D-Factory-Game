/**
 * pipeModels.js
 * パイプの見た目（2026-12-03 ユーザー「パイプはちゃんとベルトコンベアのようにつながるデザインに」）。
 *
 * - セルごとの「口」（systems/pipeLinks.js）に合わせて、直管・なめらかな曲がり（水平は半径0.5、ベルトのカーブと同じ）・
 *   上下の曲がりを1本の管として描く。セルの継ぎ目には細い継ぎ輪だけを入れ、途切れて見えないようにする。
 * - 設備の液体口とつながる所には太いフランジと水色の輪、どこにもつながっていない端にはふた付きのフランジ。
 * - 地面のパイプは低い台座、高い所のパイプは支柱で支える（1つおき＋曲がり・端には必ず）。
 * - 十字の分岐（pipe_junction）は八角の継ぎ手から4方向へ管を出す。
 * - 大量に置かれるので、形ごとに thin instance でまとめて描く。クリックで選べる（instanceIds）。
 */
import { collectPipeNetwork, linkTarget, UP, DOWN } from '../systems/pipeLinks.js';
import { groundLevelAt } from '../systems/shapes.js';
import { DIRS } from '../world/directions.js';
import { SlotIndex } from './thinBatch.js';

const { MeshBuilder, Mesh, StandardMaterial, Color3, Matrix, Quaternion, Vector3, VertexBuffer } = BABYLON;

export const PIPE_Y = 0.42;
const PIPE_COLOR = '#c9c2b2';
const FLANGE_COLOR = '#3a3f47';
const FLANGE_LIGHT = '#59616b';
const RADIUS = { mk1: 0.12, mk2: 0.135 };

function linkVector(dir) {
  if (dir === UP) return new Vector3(0, 1, 0);
  if (dir === DOWN) return new Vector3(0, -1, 0);
  return new Vector3(DIRS[dir].x, 0, DIRS[dir].z);
}

/** セルの中心から口の端（セルの境界）までの長さ */
function linkLength(dir) {
  if (dir === UP) return 1 - PIPE_Y;
  if (dir === DOWN) return PIPE_Y;
  return 0.5;
}

/** -Z 向きの部品を dir へ向ける回転 */
function linkRotation(dir) {
  if (dir === UP) return Quaternion.RotationYawPitchRoll(0, Math.PI / 2, 0);
  if (dir === DOWN) return Quaternion.RotationYawPitchRoll(0, -Math.PI / 2, 0);
  return Quaternion.RotationYawPitchRoll((dir * Math.PI) / 2, 0, 0);
}

function paint(mesh, hex) {
  const color = Color3.FromHexString(hex);
  const count = mesh.getTotalVertices();
  const colors = new Float32Array(count * 4);
  for (let i = 0; i < count; i += 1) {
    colors[i * 4] = color.r;
    colors[i * 4 + 1] = color.g;
    colors[i * 4 + 2] = color.b;
    colors[i * 4 + 3] = 1;
  }
  mesh.setVerticesData(VertexBuffer.ColorKind, colors);
  return mesh;
}

/** 円柱（中心 0、-Z 方向の軸）。ring・フランジ用 */
function disc(scene, hex, diameter, length, z, tessellation = 16) {
  const mesh = MeshBuilder.CreateCylinder('pipe_disc', { height: length, diameter, tessellation }, scene);
  mesh.rotation.x = Math.PI / 2;
  mesh.position.z = z;
  mesh.bakeCurrentTransformIntoVertices();
  return paint(mesh, hex);
}

function box(scene, hex, w, h, d, x, y, z) {
  const mesh = MeshBuilder.CreateBox('pipe_box', { width: w, height: h, depth: d }, scene);
  mesh.position.set(x, y + h / 2, z);
  mesh.bakeCurrentTransformIntoVertices();
  mesh.convertToFlatShadedMesh();
  return paint(mesh, hex);
}

function merge(name, parts, material) {
  const mesh = Mesh.MergeMeshes(parts, true, true);
  mesh.name = name;
  mesh.material = material;
  return mesh;
}

function prepareThin(mesh, pickable) {
  mesh.receiveShadows = true;
  mesh.isPickable = pickable;
  if (pickable) mesh.thinInstanceEnablePicking = true;
  mesh.thinInstanceSetBuffer('matrix', new Float32Array(16), 16, false);
  mesh.thinInstanceCount = 0;
  mesh.isVisible = false;
  mesh.metadata = { pickType: 'pipe', instanceIds: [] };
  return mesh;
}

function fill(mesh, entries, slots) {
  const buffer = new Float32Array(Math.max(1, entries.length) * 16);
  entries.forEach((entry, index) => entry.matrix.copyToArray(buffer, index * 16));
  mesh.thinInstanceSetBuffer('matrix', buffer, 16, false);
  mesh.thinInstanceCount = entries.length;
  mesh.isVisible = entries.length > 0;
  mesh.metadata.instanceIds = entries.map((entry) => entry.id);
  if (entries.length) mesh.thinInstanceRefreshBoundingInfo(false);
  slots.record(mesh, buffer, entries);
}

/** パイプをまとめて描く */
export class PipeRenderer {
  constructor(scene, data) {
    this.scene = scene;
    this.data = data;
    this.dirty = true;
    this.meshes = new Map(); // key -> mesh
    this.slots = new SlotIndex();
    this.material = new StandardMaterial('pipe_mat', scene);
    this.material.diffuseColor = Color3.White();
    this.material.specularColor = new Color3(0.28, 0.28, 0.26);
    this.material.specularPower = 40;
    this.glow = new StandardMaterial('pipe_glow', scene);
    this.glow.emissiveColor = Color3.FromHexString('#63e3d1');
    this.glow.diffuseColor = Color3.Black();
    this.glow.disableLighting = true;
  }

  markDirty() {
    this.dirty = true;
  }

  tierOf(def) {
    return (def.fluidPerMinute ?? 300) > 300 ? 'mk2' : 'mk1';
  }

  /** 形ごとの原型（thin instance の元）。なければ作る */
  mesh(key, build, pickable = true) {
    if (!this.meshes.has(key)) this.meshes.set(key, prepareThin(build(), pickable));
    return this.meshes.get(key);
  }

  /** 2つの口をつなぐ管（直管・曲がり）。セル中心が原点 */
  tubeMesh(tier, a, b) {
    const [p, q] = a < b ? [a, b] : [b, a];
    return this.mesh(`tube_${tier}_${p}_${q}`, () => {
      const va = linkVector(p);
      const vb = linkVector(q);
      const la = linkLength(p);
      const lb = linkLength(q);
      const path = [];
      if (Math.abs(Vector3.Dot(va, vb)) > 0.5) {
        // 直管
        path.push(va.scale(la), vb.scale(lb));
      } else {
        // 曲がり: 水平どうしはベルトのカーブと同じ半径0.5、上下へは小さめ
        const both = p < 4 && q < 4;
        const r = both ? 0.5 : 0.3;
        const center = va.add(vb).scale(r);
        path.push(va.scale(la));
        const steps = both ? 14 : 10;
        for (let i = 0; i <= steps; i += 1) {
          const t = (i / steps) * (Math.PI / 2);
          path.push(center.subtract(vb.scale(r * Math.cos(t))).subtract(va.scale(r * Math.sin(t))));
        }
        path.push(vb.scale(lb));
        // 同じ点が続くと管がよじれるので除く
        for (let i = path.length - 1; i > 0; i -= 1) if (Vector3.Distance(path[i], path[i - 1]) < 1e-4) path.splice(i, 1);
      }
      const tube = MeshBuilder.CreateTube('pipe_tube', { path, radius: RADIUS[tier], tessellation: 14, cap: Mesh.NO_CAP }, this.scene);
      paint(tube, PIPE_COLOR);
      return merge(`pipe_tube_${tier}_${p}_${q}`, [tube], this.material);
    });
  }

  /** 中心から -Z の端までの管（十字の分岐の腕） */
  armMesh(tier) {
    return this.mesh(`arm_${tier}`, () => {
      const tube = MeshBuilder.CreateTube('pipe_arm', { path: [new Vector3(0, 0, -0.18), new Vector3(0, 0, -0.5)], radius: RADIUS[tier], tessellation: 14, cap: Mesh.NO_CAP }, this.scene);
      paint(tube, PIPE_COLOR);
      return merge(`pipe_arm_${tier}`, [tube, disc(this.scene, FLANGE_COLOR, RADIUS[tier] * 2 + 0.08, 0.05, -0.2)], this.material);
    });
  }

  /** セルの継ぎ目の細い継ぎ輪（-Z の端に置く） */
  seamMesh(tier) {
    return this.mesh(`seam_${tier}`, () => merge(`pipe_seam_${tier}`, [
      disc(this.scene, FLANGE_LIGHT, RADIUS[tier] * 2 + 0.05, 0.07, 0),
      disc(this.scene, FLANGE_COLOR, RADIUS[tier] * 2 + 0.07, 0.025, -0.02),
      disc(this.scene, FLANGE_COLOR, RADIUS[tier] * 2 + 0.07, 0.025, 0.02),
    ], this.material), false);
  }

  /** 直管の中ほどの帯（ティア色。1つおきのセル） */
  bandMesh(tier, hex) {
    return this.mesh(`band_${tier}`, () => merge(`pipe_band_${tier}`, [disc(this.scene, hex, RADIUS[tier] * 2 + 0.02, 0.1, 0)], this.material), false);
  }

  /** 設備の液体口とつながるフランジ（-Z の端に置く）と水色の輪 */
  portFlangeMesh(tier) {
    return this.mesh(`port_${tier}`, () => merge(`pipe_port_${tier}`, [
      disc(this.scene, FLANGE_COLOR, RADIUS[tier] * 2 + 0.14, 0.07, -0.035, 8),
      disc(this.scene, FLANGE_LIGHT, RADIUS[tier] * 2 + 0.05, 0.12, 0.04),
    ], this.material), false);
  }

  portRingMesh() {
    return this.mesh('port_ring', () => {
      const ring = disc(this.scene, '#63e3d1', RADIUS.mk2 * 2 + 0.17, 0.025, -0.075, 8);
      ring.material = this.glow;
      ring.metadata = { noShadow: true };
      return ring;
    }, false);
  }

  /** どこにもつながっていない端: ふた付きのフランジ */
  endCapMesh(tier) {
    return this.mesh(`end_${tier}`, () => merge(`pipe_end_${tier}`, [
      disc(this.scene, FLANGE_COLOR, RADIUS[tier] * 2 + 0.1, 0.06, -0.03, 8),
      disc(this.scene, '#e3622c', RADIUS[tier] * 2 - 0.04, 0.03, -0.07),
    ], this.material));
  }

  /** 地面のパイプの台座 */
  standMesh(tier) {
    return this.mesh(`stand_${tier}`, () => {
      const top = PIPE_Y - RADIUS[tier];
      return merge(`pipe_stand_${tier}`, [
        box(this.scene, FLANGE_COLOR, 0.36, 0.04, 0.16, 0, 0, 0),
        box(this.scene, FLANGE_LIGHT, 0.08, top - 0.06, 0.08, 0, 0.04, 0),
        box(this.scene, FLANGE_COLOR, 0.32, 0.05, 0.1, 0, top - 0.04, 0),
      ], this.material);
    });
  }

  /** 高い所のパイプの支柱（高さは scaling.y で伸ばす。原点は地面） */
  postMesh() {
    return this.mesh('post', () => merge('pipe_post', [
      box(this.scene, FLANGE_COLOR, 0.1, 1, 0.1, 0, 0, 0),
    ], this.material));
  }

  postFootMesh() {
    return this.mesh('post_foot', () => merge('pipe_post_foot', [
      box(this.scene, FLANGE_COLOR, 0.3, 0.05, 0.3, 0, 0, 0),
      box(this.scene, FLANGE_LIGHT, 0.3, 0.05, 0.08, 0, -0.06, 0),
    ], this.material));
  }

  /** 十字の分岐の継ぎ手（八角の箱＋上のバルブ＋台座） */
  junctionMesh(tier) {
    return this.mesh(`junction_${tier}`, () => {
      const parts = [];
      const body = MeshBuilder.CreateCylinder('pipe_junction', { height: 0.4, diameter: 0.5, tessellation: 8 }, this.scene);
      body.rotation.y = Math.PI / 8;
      body.bakeCurrentTransformIntoVertices();
      body.convertToFlatShadedMesh();
      parts.push(paint(body, PIPE_COLOR));
      for (const y of [-0.2, 0.2]) {
        const rim = MeshBuilder.CreateCylinder('pipe_junction_rim', { height: 0.05, diameter: 0.54, tessellation: 8 }, this.scene);
        rim.rotation.y = Math.PI / 8;
        rim.position.y = y;
        rim.bakeCurrentTransformIntoVertices();
        rim.convertToFlatShadedMesh();
        parts.push(paint(rim, FLANGE_COLOR));
      }
      const stem = MeshBuilder.CreateCylinder('pipe_junction_stem', { height: 0.14, diameter: 0.06, tessellation: 6 }, this.scene);
      stem.position.y = 0.29;
      stem.bakeCurrentTransformIntoVertices();
      parts.push(paint(stem, FLANGE_LIGHT));
      const wheel = MeshBuilder.CreateTorus('pipe_junction_wheel', { diameter: 0.22, thickness: 0.035, tessellation: 12 }, this.scene);
      wheel.position.y = 0.37;
      wheel.bakeCurrentTransformIntoVertices();
      parts.push(paint(wheel, '#f2b233'));
      parts.push(box(this.scene, FLANGE_COLOR, 0.34, 0.06, 0.34, 0, -PIPE_Y, 0));
      parts.push(box(this.scene, FLANGE_LIGHT, 0.12, PIPE_Y - 0.26, 0.12, 0, -PIPE_Y + 0.06, 0));
      return merge(`pipe_junction_${tier}`, parts, this.material);
    });
  }

  rebuild(buildings) {
    if (!this.dirty) return;
    this.dirty = false;
    const network = collectPipeNetwork(buildings, this.data);
    const lists = new Map(); // mesh -> entries
    const add = (mesh, matrix, id) => {
      if (!lists.has(mesh)) lists.set(mesh, []);
      lists.get(mesh).push({ matrix, id });
    };
    const at = (rotation, position, scaling = Vector3.One()) => Matrix.Compose(scaling, rotation, position);
    const none = Quaternion.Identity();

    for (const cell of network.cells.values()) {
      const def = cell.def;
      const tier = this.tierOf(def);
      const id = cell.buildingId;
      const center = new Vector3(cell.x + 0.5, cell.y + PIPE_Y, cell.z + 0.5);
      const targets = cell.links.map((dir) => linkTarget(network, cell, dir));
      if (def.junction) {
        add(this.junctionMesh(tier), at(none, center), id);
        cell.links.forEach((dir) => add(this.armMesh(tier), at(linkRotation(dir), center), id));
      } else {
        add(this.tubeMesh(tier, cell.links[0], cell.links[1]), at(none, center), id);
      }
      // 口ごとの継ぎ目・フランジ・ふた
      cell.links.forEach((dir, index) => {
        const edge = center.add(linkVector(dir).scale(linkLength(dir)));
        const rotation = linkRotation(dir);
        const target = targets[index];
        if (target === 'port') {
          add(this.portFlangeMesh(tier), at(rotation, edge), id);
          add(this.portRingMesh(), at(rotation, edge), id);
        } else if (!target) {
          add(this.endCapMesh(tier), at(rotation, edge), id);
        } else if (dir === 2 || dir === 3 || dir === UP) {
          // パイプどうしの継ぎ目は片側からだけ描く
          add(this.seamMesh(tier), at(rotation, edge), id);
        }
      });
      const vertical = cell.links.includes(UP) || cell.links.includes(DOWN);
      const opposite = cell.links.length === 2 && Math.abs(cell.links[0] - cell.links[1]) === 2 && !vertical;
      if (!def.junction && opposite && ((cell.x + cell.z) & 1) === 0) {
        add(this.bandMesh(tier, def.color ?? (tier === 'mk2' ? '#e3622c' : '#4fb3c9')), at(linkRotation(cell.links[0]), center), id);
      }
      // 支え: 1つおき＋曲がり・端・設備との接続部には必ず
      if (def.junction) continue;
      const hasBelow = cell.links.includes(DOWN);
      if (hasBelow) continue;
      const needs = ((cell.x + cell.z) & 1) === 0 || !opposite || targets.some((target) => target !== 'pipe');
      if (!needs || vertical) continue;
      const ground = groundLevelAt(cell.x, cell.z, cell.y);
      if (cell.y <= ground) {
        add(this.standMesh(tier), at(none, new Vector3(center.x, cell.y, center.z)), id);
      } else {
        const height = cell.y + PIPE_Y - RADIUS[tier] - ground;
        add(this.postMesh(), at(none, new Vector3(center.x, ground, center.z), new Vector3(1, height, 1)), id);
        add(this.postFootMesh(), at(none, new Vector3(center.x, ground, center.z)), id);
      }
    }
    this.slots.clear();
    for (const mesh of this.meshes.values()) fill(mesh, lists.get(mesh) ?? [], this.slots);
  }
}
