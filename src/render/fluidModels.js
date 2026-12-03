/**
 * fluidModels.js
 * 液体設備のモデル: パイプ（隣のパイプ・液体口に合わせて形が変わる）、ポンプ、液体タンク、
 * 水抽出機、原油抽出機、精製機、充填機、燃料発電機、地下水源・原油源。
 * パイプは大量に置かれるので thin instance でまとめて描く。
 * 規格: 設備のルートは占有範囲の中心・地面。正面は -Z。
 */
import { ModelKit } from './modelKit.js';
import { PALETTE } from './models.js';
import { buildingCells, worldPorts, portOutsideCell } from '../systems/shapes.js';
import { DIRS } from '../world/directions.js';

const { TransformNode, MeshBuilder, StandardMaterial, Color3, Matrix, Quaternion, Vector3 } = BABYLON;

const PIPE_Y = 0.42;
const PIPE_COLOR = '#c9c2b2';

function glow(scene, name, hex) {
  const material = new StandardMaterial(name, scene);
  const color = Color3.FromHexString(hex);
  material.diffuseColor = color;
  material.emissiveColor = color;
  material.specularColor = Color3.Black();
  material.disableLighting = true;
  return material;
}

function glowBox(scene, material, w, h, d, x, y, z, parent) {
  const mesh = MeshBuilder.CreateBox('glow', { width: w, height: h, depth: d }, scene);
  mesh.material = material;
  mesh.position.set(x, y + h / 2, z);
  mesh.parent = parent;
  mesh.metadata = { noShadow: true };
  return mesh;
}

function prepareThin(mesh) {
  mesh.isPickable = false;
  mesh.receiveShadows = true;
  mesh.thinInstanceSetBuffer('matrix', new Float32Array(16), 16, false);
  mesh.thinInstanceCount = 0;
  mesh.isVisible = false;
  return mesh;
}

function fill(mesh, matrices) {
  const buffer = new Float32Array(Math.max(1, matrices.length) * 16);
  matrices.forEach((matrix, index) => matrix.copyToArray(buffer, index * 16));
  mesh.thinInstanceSetBuffer('matrix', buffer, 16, false);
  mesh.thinInstanceCount = matrices.length;
  mesh.isVisible = matrices.length > 0;
  mesh.thinInstanceRefreshBoundingInfo(false);
}

/** パイプをまとめて描く */
export class PipeRenderer {
  constructor(scene, data) {
    this.scene = scene;
    this.data = data;
    this.dirty = true;
    // 継ぎ手（フランジ付きの八角の箱）
    const joint = new ModelKit(scene, 'pipe_joint');
    joint.chamferBox(PALETTE.frameLight, 0.36, 0.36, 0.36, 0.1, 0, -0.18, 0);
    joint.box(PALETTE.glowTeal, 0.38, 0.04, 0.38, 0, 0.06, 0);
    this.joint = prepareThin(joint.build(null));
    // 継ぎ手はクリックで選べる（パネルを開く）
    this.joint.isPickable = true;
    this.joint.thinInstanceEnablePicking = true;
    this.joint.metadata = { pickType: 'pipe', instanceIds: [] };
    // 中心から -Z へ半分のびる管
    const half = new ModelKit(scene, 'pipe_half');
    half.pipe(PIPE_COLOR, 0.5, 0.24, 0, 0, -0.25, 'z', { tessellation: 8 });
    half.pipe(PALETTE.frame, 0.06, 0.3, 0, 0, -0.44, 'z', { tessellation: 8 });
    this.half = prepareThin(half.build(null));
    // 高い所のパイプの支柱
    const post = new ModelKit(scene, 'pipe_post');
    post.box(PALETTE.frame, 0.12, 1, 0.12, 0, 0, 0);
    this.post = prepareThin(post.build(null));
  }

  markDirty() {
    this.dirty = true;
  }

  rebuild(buildings) {
    if (!this.dirty) return;
    this.dirty = false;
    const cells = new Map();
    const ports = new Map();
    for (const building of buildings) {
      const def = this.data.buildings.get(building.typeId);
      if (def.kind === 'pipe') {
        for (const cell of buildingCells(def, building)) cells.set(`${cell.x},${cell.y},${cell.z}`, { ...cell, id: building.id });
      } else if (def.ports?.some((port) => port.kind === 'fluid')) {
        for (const port of worldPorts(def, building)) {
          if (port.kind !== 'fluid') continue;
          const outside = portOutsideCell(port);
          // パイプから見た設備の方向
          ports.set(`${outside.x},${outside.y},${outside.z}`, (port.side + 2) % 4);
        }
      }
    }
    const joints = [];
    const ids = [];
    const halves = [];
    const posts = [];
    const horizontal = [[0, 0, -1, 0], [-1, 0, 0, 1], [0, 0, 1, 2], [1, 0, 0, 3]];
    for (const cell of cells.values()) {
      const center = new Vector3(cell.x + 0.5, cell.y + PIPE_Y, cell.z + 0.5);
      joints.push(Matrix.Translation(center.x, center.y, center.z));
      ids.push(cell.id);
      for (const [dx, dy, dz, index] of horizontal) {
        const neighbor = cells.has(`${cell.x + dx},${cell.y + dy},${cell.z + dz}`);
        const toPort = ports.get(`${cell.x},${cell.y},${cell.z}`) === index;
        if (neighbor || toPort) halves.push(Matrix.Compose(Vector3.One(), Quaternion.RotationYawPitchRoll((index * Math.PI) / 2, 0, 0), center));
      }
      // 上下のつながり（-Z の管を上・下へ向ける）
      // X軸まわりに +90° で -Z → +Y（上）、-90° で -Y（下）
      if (cells.has(`${cell.x},${cell.y + 1},${cell.z}`)) halves.push(Matrix.Compose(Vector3.One(), Quaternion.RotationYawPitchRoll(0, Math.PI / 2, 0), center));
      if (cells.has(`${cell.x},${cell.y - 1},${cell.z}`)) halves.push(Matrix.Compose(Vector3.One(), Quaternion.RotationYawPitchRoll(0, -Math.PI / 2, 0), center));
      // 高い所で下にパイプがなければ支柱
      if (cell.y > 0 && !cells.has(`${cell.x},${cell.y - 1},${cell.z}`)) {
        const height = cell.y + PIPE_Y - 0.18;
        posts.push(Matrix.Compose(new Vector3(1, height, 1), Quaternion.Identity(), new Vector3(center.x, 0, center.z)));
      }
    }
    fill(this.joint, joints);
    this.joint.metadata.instanceIds = ids;
    fill(this.half, halves);
    fill(this.post, posts);
  }
}

/** ポンプ（1×1）。インペラの筐体と矢印 */
export function buildPumpModel(scene) {
  const root = new TransformNode('pump_root', scene);
  const kit = new ModelKit(scene, 'pump');
  kit.chamferBox(PALETTE.concreteDark, 0.8, 0.12, 0.8, 0.12, 0, 0, 0);
  kit.pipe(PIPE_COLOR, 0.96, 0.26, 0, PIPE_Y, 0, 'z', { tessellation: 8 });
  kit.cylinder(PALETTE.orange, 0.34, 0.56, 0.56, 0, 0.14, 0, { tessellation: 10 });
  kit.cylinder(PALETTE.frame, 0.32, 0.3, 0.26, 0, 0.48, 0.05, { tessellation: 8 });
  kit.box(PALETTE.yellow, 0.1, 0.04, 0.3, 0, 0.82, -0.05);
  kit.box(PALETTE.yellow, 0.22, 0.04, 0.08, 0, 0.82, -0.18, { ry: 0 });
  kit.build(root);
  const lamp = glow(scene, 'pump_lamp', '#63e3d1');
  const light = glowBox(scene, lamp, 0.08, 0.06, 0.08, 0.2, 0.5, -0.2, root);
  let t = 0;
  return {
    root,
    animate(dt, state) {
      t += dt;
      light.scaling.y = state.running ? 1 + Math.sin(t * 10) * 0.3 : 0.4;
    },
  };
}

/** 液体タンク（2×2、高さ3）。側面の窓が中身の量で満ちる */
export function buildFluidTankModel(scene) {
  const root = new TransformNode('tank_root', scene);
  const kit = new ModelKit(scene, 'tank');
  kit.chamferBox(PALETTE.concreteDark, 1.96, 0.14, 1.96, 0.3, 0, 0, 0);
  kit.cylinder(PALETTE.panel, 2.5, 1.7, 1.7, 0, 0.14, 0, { tessellation: 12 });
  kit.cylinder(PALETTE.frame, 0.26, 1.76, 1.5, 0, 2.64, 0, { tessellation: 12 });
  for (const y of [0.7, 1.5]) kit.cylinder(PALETTE.frameLight, 0.08, 1.76, 1.76, 0, y, 0, { tessellation: 12 });
  kit.hazardStripe(1.2, 0.1, 0.06, 0, 0.3, -0.86, 'x', 6);
  // 液体口（前・後）
  kit.pipe(PIPE_COLOR, 0.3, 0.26, -0.5, PIPE_Y, -0.9, 'z');
  kit.pipe(PIPE_COLOR, 0.3, 0.26, 0.5, PIPE_Y, 0.9, 'z');
  kit.build(root);
  const back = glow(scene, 'tank_window_bg', '#1b2a30');
  glowBox(scene, back, 0.22, 1.9, 0.02, 0.45, 0.4, -0.83, root);
  const fluidMaterial = glow(scene, 'tank_fluid', '#4a8fd0');
  const level = glowBox(scene, fluidMaterial, 0.16, 1.9, 0.03, 0.45, 0.4, -0.84, root);
  return {
    root,
    animate(dt, state) {
      const ratio = Math.max(0.01, Math.min(1, state.fluidRatio ?? 0));
      level.scaling.y = ratio;
      level.position.y = 0.4 + (1.9 * ratio) / 2;
      if (state.fluidColor) fluidMaterial.emissiveColor = Color3.FromHexString(state.fluidColor);
    },
  };
}

function extractorBase(kit, accent) {
  kit.chamferBox(PALETTE.concreteDark, 1.96, 0.14, 1.96, 0.3, 0, 0, 0);
  kit.chamferBox(PALETTE.frame, 1.5, 0.5, 1.5, 0.3, 0, 0.14, 0);
  kit.box(accent, 1.52, 0.08, 1.52, 0, 0.64, 0);
  kit.pipe(PIPE_COLOR, 0.5, 0.26, -0.5, PIPE_Y, -0.82, 'z');
  kit.hazardStripe(1.3, 0.08, 0.05, 0, 0.3, -0.76, 'x', 6);
}

/** 水抽出機（2×2）。吸い上げ管と水色の帯 */
export function buildWaterExtractorModel(scene) {
  const root = new TransformNode('water_ext_root', scene);
  const kit = new ModelKit(scene, 'water_ext');
  extractorBase(kit, '#4a8fd0');
  kit.cylinder(PALETTE.panel, 0.9, 0.9, 0.8, 0.1, 0.72, 0.15, { tessellation: 10 });
  kit.cylinder(PALETTE.frameLight, 0.12, 0.92, 0.92, 0.1, 1.62, 0.15, { tessellation: 10 });
  kit.pipe(PIPE_COLOR, 0.9, 0.18, -0.35, 1.2, 0.15, 'x');
  kit.build(root);
  const lamp = glow(scene, 'water_ext_lamp', '#7fd6ff');
  glowBox(scene, lamp, 0.6, 0.05, 0.02, 0.1, 1.2, -0.27, root);
  return { root };
}

/** 原油抽出機（2×2、高さ3）。上下するポンプの腕 */
export function buildOilExtractorModel(scene) {
  const root = new TransformNode('oil_ext_root', scene);
  const kit = new ModelKit(scene, 'oil_ext');
  extractorBase(kit, '#1d1a17');
  kit.box(PALETTE.frame, 0.16, 1.7, 0.16, -0.35, 0.72, 0.3);
  kit.box(PALETTE.frame, 0.16, 1.7, 0.16, 0.35, 0.72, 0.3);
  kit.box(PALETTE.yellow, 0.86, 0.12, 0.2, 0, 2.3, 0.3);
  kit.build(root);
  const arm = new ModelKit(scene, 'oil_arm');
  arm.box(PALETTE.orange, 0.18, 0.18, 1.8, 0, -0.09, 0);
  arm.box(PALETTE.frame, 0.3, 0.4, 0.3, 0, -0.2, -0.9);
  const armMesh = arm.build(null);
  const pivot = new TransformNode('oil_pivot', scene);
  pivot.parent = root;
  pivot.position.set(0, 2.5, 0.3);
  armMesh.parent = pivot;
  let t = 0;
  return {
    root,
    animate(dt, state) {
      if (state.running) t += dt * 2.2;
      pivot.rotation.x = Math.sin(t) * 0.25;
    },
  };
}

/** 精製機（2×3、高さ3）。2本の塔と配管 */
export function buildRefineryModel(scene) {
  const root = new TransformNode('refinery_root', scene);
  const kit = new ModelKit(scene, 'refinery');
  kit.chamferBox(PALETTE.concreteDark, 1.96, 0.14, 2.96, 0.3, 0, 0, 0);
  kit.chamferBox(PALETTE.frame, 1.7, 0.7, 2.6, 0.3, 0, 0.14, 0);
  kit.box(PALETTE.yellow, 1.72, 0.08, 2.62, 0, 0.84, 0);
  kit.cylinder(PALETTE.panel, 2.0, 0.7, 0.62, -0.4, 0.9, 0.6, { tessellation: 10 });
  kit.cylinder(PALETTE.panelShade, 1.5, 0.56, 0.5, 0.45, 0.9, 0.2, { tessellation: 10 });
  for (const y of [1.4, 2.2]) kit.cylinder(PALETTE.frameLight, 0.08, 0.74, 0.74, -0.4, y, 0.6, { tessellation: 10 });
  kit.pipe(PALETTE.copperPipe, 0.9, 0.14, 0, 2.0, 0.4, 'x');
  kit.pipe(PIPE_COLOR, 0.4, 0.26, -0.5, PIPE_Y, 1.4, 'z');
  kit.pipe(PIPE_COLOR, 0.3, 0.26, 0.5, PIPE_Y, -1.35, 'z');
  kit.box(PALETTE.rubber, 0.62, 0.36, 0.05, -0.5, 0.14, -1.33);
  kit.hazardStripe(1.6, 0.08, 0.05, 0, 0.6, -1.32, 'x', 8);
  kit.build(root);
  const lamp = glow(scene, 'refinery_lamp', '#ff8a2e');
  const flare = glowBox(scene, lamp, 0.16, 0.24, 0.16, -0.4, 2.92, 0.6, root);
  let t = 0;
  return {
    root,
    animate(dt, state) {
      t += dt * 8;
      flare.scaling.y = state.running ? 1 + Math.sin(t) * 0.35 : 0.2;
    },
  };
}

/** 充填機（2×2）。容器を詰める箱型の機械 */
export function buildFillerModel(scene) {
  const root = new TransformNode('filler_root', scene);
  const kit = new ModelKit(scene, 'filler');
  kit.chamferBox(PALETTE.concreteDark, 1.96, 0.14, 1.96, 0.3, 0, 0, 0);
  kit.chamferBox(PALETTE.panel, 1.6, 1.2, 1.5, 0.25, 0, 0.14, 0.1);
  kit.box(PALETTE.frame, 1.64, 0.12, 1.54, 0, 1.34, 0.1);
  kit.cylinder('#4a8fd0', 0.6, 0.44, 0.44, 0.45, 1.46, 0.35, { tessellation: 10 });
  kit.box(PALETTE.rubber, 0.62, 0.36, 0.05, -0.5, 0.14, -0.68);
  kit.pipe(PIPE_COLOR, 0.3, 0.26, 0.5, PIPE_Y, -0.82, 'z');
  kit.pipe(PIPE_COLOR, 0.3, 0.26, 0.5, PIPE_Y, 0.92, 'z');
  kit.hazardStripe(1.4, 0.08, 0.05, 0, 0.9, -0.66, 'x', 6);
  kit.build(root);
  const lamp = glow(scene, 'filler_lamp', '#63e3d1');
  const light = glowBox(scene, lamp, 0.5, 0.05, 0.02, -0.3, 1.1, -0.66, root);
  return {
    root,
    animate(dt, state) {
      light.scaling.x = state.running ? 1 : 0.3;
    },
  };
}

/** 燃料発電機（2×3、高さ3） */
export function buildFuelGeneratorModel(scene) {
  const root = new TransformNode('fuel_gen_root', scene);
  const kit = new ModelKit(scene, 'fuel_gen');
  kit.chamferBox(PALETTE.concreteDark, 1.96, 0.14, 2.96, 0.3, 0, 0, 0);
  kit.chamferBox(PALETTE.panel, 1.7, 1.4, 2.4, 0.3, 0, 0.14, -0.1);
  kit.box(PALETTE.frame, 1.74, 0.12, 2.44, 0, 1.54, -0.1);
  kit.vent(PALETTE.rubber, 1.2, 0.8, 0, 0.4, -1.31, 5);
  for (const x of [-0.45, 0.45]) {
    kit.cylinder(PALETTE.panelShade, 1.2, 0.36, 0.3, x, 1.66, 0.6, { tessellation: 8 });
    kit.cylinder(PALETTE.orange, 0.1, 0.38, 0.38, x, 2.7, 0.6, { tessellation: 8 });
  }
  kit.box(PALETTE.rubber, 0.62, 0.36, 0.05, -0.5, 0.14, 1.47);
  kit.hazardStripe(1.6, 0.1, 0.06, 0, 0.3, -1.32, 'x', 8);
  kit.build(root);
  const fire = glow(scene, 'fuel_gen_fire', '#3a1408');
  glowBox(scene, fire, 0.9, 0.12, 0.03, 0, 1.3, -1.33, root);
  let t = 0;
  return {
    root,
    animate(dt, state) {
      t += dt * 6;
      const level = state.generating > 0 ? 0.7 + Math.sin(t) * 0.1 : 0.08;
      fire.emissiveColor.set(level * 0.4, level * 0.8, level);
    },
  };
}

/** 地下水源・原油源（2×2）。地面のにじみと湧き口 */
export function buildFluidSourceModel(scene, resource, purity, random) {
  const root = new TransformNode('fluid_source_root', scene);
  const kit = new ModelKit(scene, 'fluid_source');
  const isWater = resource === 'water';
  const base = isWater ? '#3d6f8f' : '#1d1a17';
  const rim = isWater ? '#5f8f6a' : '#3a3530';
  kit.cylinder(rim, 0.04, 1.95, 1.9, 0, 0, 0, { tessellation: 9, ry: random() });
  kit.cylinder(base, 0.05, 1.5, 1.4, 0, 0.01, 0, { tessellation: 9, ry: random() });
  const vents = purity === 'high' ? 3 : purity === 'normal' ? 2 : 1;
  for (let i = 0; i < vents; i += 1) {
    const angle = random() * Math.PI * 2;
    kit.cylinder(PALETTE.rockDark, 0.18, 0.34, 0.2, Math.cos(angle) * 0.4, 0.02, Math.sin(angle) * 0.4, { tessellation: 6 });
  }
  const mesh = kit.build(root, { textured: false });
  void mesh;
  const sheen = glow(scene, `fluid_sheen_${resource}`, isWater ? '#7fd6ff' : '#4b2f4d');
  sheen.alpha = 0.35;
  const plate = MeshBuilder.CreateGround('fluid_sheen', { width: 1.1, height: 1.1 }, scene);
  plate.material = sheen;
  plate.parent = root;
  plate.position.y = 0.07;
  plate.metadata = { noShadow: true };
  return { root };
}

export const FLUID_MODEL_FACTORIES = {
  pump: buildPumpModel,
  fluid_tank: buildFluidTankModel,
  water_extractor: buildWaterExtractorModel,
  oil_extractor: buildOilExtractorModel,
  refinery: buildRefineryModel,
  filler: buildFillerModel,
  fuel_generator: buildFuelGeneratorModel,
};

export { DIRS };
