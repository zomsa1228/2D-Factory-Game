/**
 * fluidModels.js
 * 液体設備のモデル: パイプ（隣のパイプ・液体口に合わせて形が変わる）、ポンプ、液体タンク、
 * 抽出機（旧 水抽出機）、揚水ポンプ、原油抽出機、精製機、充填機、燃料発電機、地下水源・原油源。
 * パイプ本体は pipeModels.js（口のつながりに合わせて直管・曲がりを描く）。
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

/** ポンプ（1×1）。インペラの筐体と矢印 */
export function buildPumpModel(scene) {
  const root = new TransformNode('pump_root', scene);
  const kit = new ModelKit(scene, 'pump');
  kit.chamferBox(PALETTE.concreteDark, 0.8, 0.12, 0.8, 0.12, 0, 0, 0);
  kit.pipe(PIPE_COLOR, 0.96, 0.26, 0, PIPE_Y, 0, 'z', { tessellation: 8 });
  kit.cylinder(PALETTE.orange, 0.34, 0.56, 0.56, 0, 0.12, 0, { tessellation: 10 }); // 2026-12-17: 台から 2cm 浮いていた
  kit.cylinder(PALETTE.frame, 0.32, 0.3, 0.26, 0, 0.46, 0.05, { tessellation: 8 });
  kit.box(PALETTE.yellow, 0.1, 0.04, 0.3, 0, 0.78, -0.05);
  kit.box(PALETTE.yellow, 0.22, 0.04, 0.08, 0, 0.78, -0.18, { ry: 0 });
  kit.build(root);
  const lamp = glow(scene, 'pump_lamp', '#63e3d1');
  const light = glowBox(scene, lamp, 0.08, 0.06, 0.08, 0.2, 0.46, -0.2, root);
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

/** 液体タンク Mk.1（2×2、高さ1.5、1.4.1）。Mk.2 と同じ広さで背の低いずんぐりしたタンク。帯1本・窓1本・上に点検口 */
export function buildFluidTankMk1Model(scene) {
  const root = new TransformNode('tank1_root', scene);
  const kit = new ModelKit(scene, 'tank1');
  kit.chamferBox(PALETTE.concreteDark, 1.96, 0.14, 1.96, 0.3, 0, 0, 0);
  kit.cylinder(PALETTE.panel, 1.0, 1.7, 1.7, 0, 0.14, 0, { tessellation: 12 });
  kit.cylinder(PALETTE.frameLight, 0.08, 1.76, 1.76, 0, 0.62, 0, { tessellation: 12 });
  kit.cylinder(PALETTE.frame, 0.24, 1.76, 1.2, 0, 1.14, 0, { tessellation: 12 });
  kit.cylinder(PALETTE.frameLight, 0.1, 0.4, 0.4, 0, 1.38, 0, { tessellation: 8 });
  kit.hazardStripe(1.2, 0.08, 0.06, 0, 0.22, -0.86, 'x', 6);
  // 液体口（前・後）
  kit.pipe(PIPE_COLOR, 0.3, 0.26, -0.5, PIPE_Y, -0.9, 'z');
  kit.pipe(PIPE_COLOR, 0.3, 0.26, -0.5, PIPE_Y, 0.9, 'z');
  kit.build(root);
  const back = glow(scene, 'tank1_window_bg', '#1b2a30');
  glowBox(scene, back, 0.22, 0.7, 0.02, 0.45, 0.32, -0.83, root);
  const fluidMaterial = glow(scene, 'tank1_fluid', '#4a8fd0');
  const level = glowBox(scene, fluidMaterial, 0.16, 0.7, 0.03, 0.45, 0.32, -0.84, root);
  return {
    root,
    animate(dt, state) {
      const ratio = Math.max(0.01, Math.min(1, state.fluidRatio ?? 0));
      level.scaling.y = ratio;
      level.position.y = 0.32 + (0.7 * ratio) / 2;
      if (state.fluidColor) fluidMaterial.emissiveColor = Color3.FromHexString(state.fluidColor);
    },
  };
}

/**
 * 液体タンク Mk.3（3×3、高さ4、1.2.1）。Mk.2 の拡大ではなく別の形: 太い胴に帯3本、上は低い円錐の屋根と手すり、
 * 側面にはしご、窓は2本、正面の足元に黄黒の帯を2段。Mk.2 と並べて見分けられるようにした
 */
export function buildFluidTankMk3Model(scene) {
  const root = new TransformNode('tank3_root', scene);
  const kit = new ModelKit(scene, 'tank3');
  kit.chamferBox(PALETTE.concreteDark, 2.96, 0.16, 2.96, 0.4, 0, 0, 0);
  kit.cylinder(PALETTE.panel, 3.3, 2.7, 2.7, 0, 0.16, 0, { tessellation: 16 });
  for (const y of [0.8, 1.7, 2.6]) kit.cylinder(PALETTE.frameLight, 0.1, 2.76, 2.76, 0, y, 0, { tessellation: 16 });
  kit.cylinder(PALETTE.frame, 0.2, 2.78, 2.78, 0, 3.46, 0, { tessellation: 16 });
  kit.cylinder(PALETTE.frame, 0.34, 2.7, 0.9, 0, 3.66, 0, { tessellation: 16 });
  kit.cylinder(PALETTE.frameLight, 0.12, 0.5, 0.5, 0, 4.0, 0, { tessellation: 10 });
  kit.railing(PALETTE.frameLight, 1.6, 0, 3.66, -1.2, 'x', 4);
  kit.railing(PALETTE.frameLight, 1.6, 0, 3.66, 1.2, 'x', 4);
  // はしご（東の側面）
  for (const z of [-0.22, 0.22]) kit.box(PALETTE.frame, 0.06, 3.5, 0.06, 1.36, 0.16, z);
  for (let y = 0.4; y < 3.6; y += 0.4) kit.box(PALETTE.frameLight, 0.05, 0.04, 0.44, 1.36, y, 0);
  kit.hazardStripe(1.8, 0.1, 0.06, 0, 0.3, -1.34, 'x', 8);
  kit.hazardStripe(1.8, 0.1, 0.06, 0, 0.5, -1.34, 'x', 8);
  // 液体口（前・後）
  kit.pipe(PIPE_COLOR, 0.3, 0.3, 0, PIPE_Y, -1.4, 'z');
  kit.pipe(PIPE_COLOR, 0.3, 0.3, 0, PIPE_Y, 1.4, 'z');
  kit.build(root);
  const back = glow(scene, 'tank3_window_bg', '#1b2a30');
  const fluidMaterial = glow(scene, 'tank3_fluid', '#4a8fd0');
  const levels = [];
  for (const x of [-0.55, 0.55]) {
    glowBox(scene, back, 0.22, 2.6, 0.02, x, 0.7, -1.33, root);
    levels.push(glowBox(scene, fluidMaterial, 0.16, 2.6, 0.03, x, 0.7, -1.34, root));
  }
  return {
    root,
    animate(dt, state) {
      const ratio = Math.max(0.01, Math.min(1, state.fluidRatio ?? 0));
      for (const level of levels) {
        level.scaling.y = ratio;
        level.position.y = 0.7 + (2.6 * ratio) / 2;
      }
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

/** 抽出機（旧 水抽出機、2×2）。吸い上げ管と水色の帯 */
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

/** 揚水ポンプ（1×1、池・湖の水面に置く）。浮き台の上のポンプ筐体と、水へ下ろした吸い込み管 */
export function buildWaterPumpModel(scene) {
  const root = new TransformNode('water_pump_root', scene);
  const kit = new ModelKit(scene, 'water_pump');
  // 浮き台（黄黒の縁）と吸い込み管
  kit.chamferBox(PALETTE.frame, 0.94, 0.12, 0.94, 0.12, 0, 0, 0);
  kit.hazardStripe(0.86, 0.06, 0.04, 0, 0.03, -0.46, 'x', 5);
  kit.cylinder(PIPE_COLOR, 0.5, 0.2, 0.2, 0.26, -0.38, 0.26, { tessellation: 8 });
  kit.cylinder(PALETTE.frameLight, 0.06, 0.3, 0.3, 0.26, -0.42, 0.26, { tessellation: 8 });
  // ポンプ筐体（水色の帯）とモーター
  kit.chamferBox(PALETTE.panel, 0.62, 0.62, 0.62, 0.1, 0, 0.12, 0.06);
  kit.box('#4a8fd0', 0.64, 0.08, 0.64, 0, 0.56, 0.06);
  kit.cylinder(PALETTE.frame, 0.34, 0.3, 0.3, 0, 0.74, 0.1, { tessellation: 10 });
  kit.cylinder(PALETTE.orange, 0.06, 0.32, 0.32, 0, 1.06, 0.1, { tessellation: 10 });
  // 吸い込み管から筐体へ、筐体から正面の液体口へ
  kit.pipe(PIPE_COLOR, 0.4, 0.16, 0.26, 0.3, 0.26, 'y');
  kit.pipe(PIPE_COLOR, 0.34, 0.26, 0, PIPE_Y, -0.36, 'z');
  kit.build(root);
  const lamp = glow(scene, 'water_pump_lamp', '#7fd6ff');
  const light = glowBox(scene, lamp, 0.4, 0.05, 0.02, 0, 0.4, -0.26, root);
  let t = 0;
  return {
    root,
    animate(dt, state) {
      t += dt;
      light.scaling.x = state.running ? 0.7 + Math.sin(t * 6) * 0.3 : 0.3;
    },
  };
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
  const flare = glowBox(scene, lamp, 0.16, 0.24, 0.16, -0.4, 2.9, 0.6, root); // 2026-12-17: 塔の上から 2cm 浮いていた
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
  kit.pipe(PIPE_COLOR, 0.3, 0.26, 0.5, PIPE_Y, -0.8, 'z'); // 2026-12-17: 本体から 2cm 離れていた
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
  glowBox(scene, fire, 0.9, 0.12, 0.03, 0, 1.3, -1.315, root); // 2026-12-17: 正面から 1.5cm 浮いていた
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
  const isGeyser = resource === 'geyser';
  const base = isWater ? '#3d6f8f' : isGeyser ? '#9fc7cc' : '#1d1a17';
  const rim = isWater ? '#5f8f6a' : isGeyser ? '#c9b98f' : '#3a3530';
  kit.cylinder(rim, 0.04, 1.95, 1.9, 0, 0, 0, { tessellation: 9, ry: random() });
  kit.cylinder(base, 0.05, 1.5, 1.4, 0, 0.01, 0, { tessellation: 9, ry: random() });
  const vents = purity === 'high' ? 3 : purity === 'normal' ? 2 : 1;
  for (let i = 0; i < vents; i += 1) {
    const angle = random() * Math.PI * 2;
    kit.cylinder(PALETTE.rockDark, 0.18, 0.34, 0.2, Math.cos(angle) * 0.4, 0.02, Math.sin(angle) * 0.4, { tessellation: 6 });
  }
  const mesh = kit.build(root, { textured: false });
  void mesh;
  if (isGeyser) {
    // 間欠泉: 湯気の柱（白い半透明の円すい）
    const steam = MeshBuilder.CreateCylinder('geyser_steam', { height: 2.6, diameterTop: 1.1, diameterBottom: 0.35, tessellation: 8 }, scene);
    const steamMat = glow(scene, 'geyser_steam_mat', '#e8f2f4');
    steamMat.alpha = 0.28;
    steam.material = steamMat;
    steam.parent = root;
    steam.position.y = 1.35;
    steam.isPickable = false;
    steam.metadata = { noShadow: true };
  }
  const sheen = glow(scene, `fluid_sheen_${resource}`, isWater ? '#7fd6ff' : isGeyser ? '#d8f4f6' : '#4b2f4d');
  sheen.alpha = 0.35;
  // 水面のつやは、下の丸い水面（上の直径1.4）からはみ出さない円にする（仕様 #846）
  const plate = MeshBuilder.CreateDisc('fluid_sheen', { radius: 0.65, tessellation: 32 }, scene);
  plate.rotation.x = Math.PI / 2;
  plate.material = sheen;
  plate.parent = root;
  plate.position.y = 0.07;
  plate.metadata = { noShadow: true };
  return { root };
}

export const FLUID_MODEL_FACTORIES = {
  pump: buildPumpModel,
  fluid_tank: buildFluidTankModel,
  fluid_tank_mk1: buildFluidTankMk1Model,
  fluid_tank_mk3: buildFluidTankMk3Model,
  water_extractor: buildWaterExtractorModel,
  water_pump: buildWaterPumpModel,
  oil_extractor: buildOilExtractorModel,
  refinery: buildRefineryModel,
  filler: buildFillerModel,
  fuel_generator: buildFuelGeneratorModel,
};

export { DIRS };
