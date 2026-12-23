/**
 * gasModels.js
 * 気体フェーズの設備（2026-12-16）: 大気圧縮機・分解機・合成機（旧型）、焙焼炉・高炉（2.43.0）と、液体トラックターミナル。
 * 規格は他の設備と同じ: ルートは設備の中心・地面の高さ、正面は -Z。マス (i, j) の中心は x = i − (幅−1)/2、z = j − (奥行−1)/2。
 */
import { ModelKit } from './modelKit.js';
import { PALETTE } from './models.js';

const { TransformNode, MeshBuilder, StandardMaterial, Color3 } = BABYLON;

const PIPE_Y = 0.42;
const PIPE_COLOR = '#c9c2b2';
/** 気体の設備の目印の色（ボンベの肩の色と同じ考え方） */
const GAS_ACCENT = '#8fa8e8';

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

/** 大気圧縮機（2×2、高さ2.4）。上向きの吸気口と回る羽根、圧縮タンク */
export function buildAirCompressorModel(scene) {
  const root = new TransformNode('air_comp_root', scene);
  const kit = new ModelKit(scene, 'air_comp');
  kit.chamferBox(PALETTE.concreteDark, 1.96, 0.14, 1.96, 0.3, 0, 0, 0);
  kit.chamferBox(PALETTE.frame, 1.6, 0.6, 1.6, 0.25, 0, 0.14, 0);
  kit.box(GAS_ACCENT, 1.62, 0.08, 1.62, 0, 0.74, 0);
  // 吸気口（太い円筒と網）
  kit.cylinder(PALETTE.panel, 0.9, 1.1, 1.0, 0.25, 0.82, 0.25, { tessellation: 12 });
  kit.cylinder(PALETTE.frameLight, 0.1, 1.16, 1.16, 0.25, 1.72, 0.25, { tessellation: 12 });
  kit.cylinder(PALETTE.rubber, 0.04, 0.96, 0.96, 0.25, 1.78, 0.25, { tessellation: 12 });
  // 圧縮した空気のタンク（横倒し）と配管
  kit.pipe(PALETTE.panelShade, 1.1, 0.42, -0.55, 1.0, -0.1, 'z', { tessellation: 10 });
  kit.pipe(PALETTE.frameLight, 0.08, 0.46, -0.55, 1.0, -0.62, 'z', { tessellation: 10 });
  kit.pipe(PALETTE.frameLight, 0.08, 0.46, -0.55, 1.0, 0.42, 'z', { tessellation: 10 });
  kit.box(PIPE_COLOR, 0.12, 0.6, 0.12, -0.5, 0.42, -0.62);
  kit.pipe(PIPE_COLOR, 0.5, 0.26, -0.5, PIPE_Y, -0.82, 'z');
  kit.hazardStripe(1.3, 0.08, 0.05, 0, 0.3, -0.81, 'x', 6);
  kit.build(root);
  // 羽根（回る）
  const fanKit = new ModelKit(scene, 'air_comp_fan');
  for (let i = 0; i < 4; i += 1) fanKit.box(PALETTE.steel, 0.82, 0.03, 0.14, 0, 0, 0, { ry: (i * Math.PI) / 4 });
  const fan = fanKit.build(null);
  const pivot = new TransformNode('air_comp_fan_pivot', scene);
  pivot.parent = root;
  pivot.position.set(0.25, 1.7, 0.25);
  fan.parent = pivot;
  const lamp = glow(scene, 'air_comp_lamp', '#9fe8ff');
  const light = glowBox(scene, lamp, 0.4, 0.05, 0.02, 0.35, 0.5, -0.81, root);
  return {
    root,
    animate(dt, state) {
      if (state.running) pivot.rotation.y += dt * 12;
      light.scaling.x = state.running ? 1 : 0.3;
    },
  };
}

/** 分解機（2×3、高さ2.6）。2本の分解槽（左=窒素・水素、右=酸素）と、泡のように明滅する窓 */
export function buildElectrolyzerModel(scene) {
  const root = new TransformNode('electrolyzer_root', scene);
  const kit = new ModelKit(scene, 'electrolyzer');
  kit.chamferBox(PALETTE.concreteDark, 1.96, 0.14, 2.96, 0.3, 0, 0, 0);
  kit.chamferBox(PALETTE.frame, 1.7, 0.7, 2.6, 0.3, 0, 0.14, 0);
  kit.box(GAS_ACCENT, 1.72, 0.08, 2.62, 0, 0.84, 0);
  // 分解槽2本
  for (const [x, hex] of [[-0.45, '#8fa8e8'], [0.45, '#e8f0ff']]) {
    kit.cylinder(PALETTE.panel, 1.5, 0.66, 0.6, x, 0.92, -0.35, { tessellation: 10 });
    kit.cylinder(hex, 0.12, 0.7, 0.7, x, 1.7, -0.35, { tessellation: 10 });
    kit.cylinder(PALETTE.frameLight, 0.2, 0.3, 0.2, x, 2.42, -0.35, { tessellation: 8 });
  }
  // 電極の箱と太い電線
  kit.chamferBox(PALETTE.panelShade, 1.4, 0.9, 0.8, 0.12, 0, 0.92, 0.75);
  kit.vent(PALETTE.rubber, 1.0, 0.5, 0, 1.1, 1.16, 4);
  // 2026-12-17: 電線が箱から 3cm、縦の電線が箱から 1cm 浮いていた → 箱に付ける
  kit.pipe(PALETTE.copperPipe, 0.9, 0.1, 0, 1.87, 0.75, 'x');
  for (const x of [-0.45, 0.45]) kit.box(PALETTE.copperPipe, 0.08, 0.5, 0.08, x, 1.4, 0.31);
  // 配管: 後ろの左が入口、正面の左右が出口。後ろの右のベルトの入口は、ほかの設備と同じく出入口の表示が付く
  kit.pipe(PIPE_COLOR, 0.4, 0.26, -0.5, PIPE_Y, 1.35, 'z');
  kit.pipe(PIPE_COLOR, 0.3, 0.26, -0.5, PIPE_Y, -1.35, 'z');
  kit.pipe(PIPE_COLOR, 0.3, 0.26, 0.5, PIPE_Y, -1.35, 'z');
  kit.box('#8fa8e8', 0.3, 0.06, 0.05, -0.5, 0.66, -1.33);
  kit.box('#e8f0ff', 0.3, 0.06, 0.05, 0.5, 0.66, -1.33);
  kit.hazardStripe(1.6, 0.08, 0.05, 0, 0.14, -1.32, 'x', 8);
  kit.build(root);
  const left = glow(scene, 'electrolyzer_l', '#9fb8ff');
  const right = glow(scene, 'electrolyzer_r', '#f2f6ff');
  const windows = [glowBox(scene, left, 0.08, 0.6, 0.3, -0.78, 1.0, -0.35, root), glowBox(scene, right, 0.08, 0.6, 0.3, 0.78, 1.0, -0.35, root)];
  let t = 0;
  return {
    root,
    animate(dt, state) {
      t += dt * 7;
      windows.forEach((mesh, index) => {
        mesh.scaling.y = state.running ? 0.75 + Math.abs(Math.sin(t + index * 1.7)) * 0.25 : 0.25;
      });
    },
  };
}

/** 合成機（2×3、高さ2.8）。高圧の球形反応器と、2本の入口の配管 */
export function buildSynthesizerModel(scene) {
  const root = new TransformNode('synth_root', scene);
  const kit = new ModelKit(scene, 'synth');
  kit.chamferBox(PALETTE.concreteDark, 1.96, 0.14, 2.96, 0.3, 0, 0, 0);
  kit.chamferBox(PALETTE.frame, 1.7, 0.5, 2.6, 0.3, 0, 0.14, 0);
  kit.box('#b8e0a0', 1.72, 0.08, 2.62, 0, 0.64, 0);
  // 反応器（球）と支え
  for (const [x, z] of [[-0.5, -0.65], [0.5, -0.65], [-0.5, 0.25], [0.5, 0.25]]) kit.box(PALETTE.frameLight, 0.1, 0.7, 0.1, x, 0.72, z);
  kit.blob(PALETTE.panel, 0.72, 0, 1.6, -0.2, { subdivisions: 2 });
  kit.cylinder(PALETTE.frameLight, 0.1, 1.2, 1.2, 0, 1.55, -0.2, { tessellation: 14 });
  kit.cylinder(PALETTE.steel, 0.36, 0.22, 0.16, 0, 2.26, -0.2, { tessellation: 8 });
  // 熱交換の塔
  kit.cylinder(PALETTE.panelShade, 1.6, 0.4, 0.36, 0.55, 0.72, 0.85, { tessellation: 8 });
  kit.cylinder(PALETTE.frameLight, 0.08, 0.44, 0.44, 0.55, 1.6, 0.85, { tessellation: 8 });
  kit.pipe(PALETTE.copperPipe, 0.8, 0.12, 0.15, 1.9, 0.85, 'x');
  // 配管: 後ろの2つが入口、正面の左が出口
  kit.pipe(PIPE_COLOR, 0.4, 0.26, -0.5, PIPE_Y, 1.35, 'z');
  kit.pipe(PIPE_COLOR, 0.4, 0.26, 0.5, PIPE_Y, 1.35, 'z');
  kit.pipe(PIPE_COLOR, 0.3, 0.26, -0.5, PIPE_Y, -1.35, 'z');
  kit.hazardStripe(1.6, 0.08, 0.05, 0, 0.14, -1.32, 'x', 8);
  kit.build(root);
  const lamp = glow(scene, 'synth_lamp', '#c8f5a8');
  const band = glowBox(scene, lamp, 1.24, 0.05, 1.24, 0, 1.64, -0.2, root);
  let t = 0;
  return {
    root,
    animate(dt, state) {
      t += dt * 3;
      band.scaling.y = state.running ? 1 + Math.sin(t) * 0.5 : 0.3;
    },
  };
}

/** 焙焼炉（2×2、高さ2.2）。横に寝かせた回る窯と、燃える口、煙突 */
export function buildRoasterModel(scene) {
  const root = new TransformNode('roaster_root', scene);
  const kit = new ModelKit(scene, 'roaster');
  kit.chamferBox(PALETTE.concreteDark, 1.96, 0.14, 1.96, 0.3, 0, 0, 0);
  kit.chamferBox(PALETTE.frame, 1.7, 0.4, 1.5, 0.2, 0, 0.14, 0);
  for (const x of [-0.6, 0.6]) kit.box(PALETTE.frameLight, 0.16, 0.36, 1.0, x, 0.54, 0);
  // 焼く口の箱と煙突
  kit.chamferBox(PALETTE.concrete, 0.5, 1.0, 1.1, 0.15, 0.68, 0.54, 0);
  kit.cylinder(PALETTE.frameLight, 0.8, 0.3, 0.24, 0.68, 1.4, 0.2, { tessellation: 10 });
  kit.cylinder(PALETTE.rubber, 0.06, 0.3, 0.3, 0.68, 2.14, 0.2, { tessellation: 10 });
  kit.hazardStripe(1.5, 0.08, 0.05, 0, 0.3, -0.76, 'x', 7);
  kit.build(root);
  // 回る窯
  const drumKit = new ModelKit(scene, 'roaster_drum');
  drumKit.pipe(PALETTE.panelShade, 1.35, 0.78, 0, 0, 0, 'x', { tessellation: 12 });
  for (const x of [-0.5, 0, 0.42]) drumKit.pipe(PALETTE.steel, 0.09, 0.86, x, 0, 0, 'x', { tessellation: 12 });
  drumKit.box(PALETTE.orange, 1.2, 0.06, 0.1, 0, 0.38, 0);
  const pivot = new TransformNode('roaster_pivot', scene);
  pivot.parent = root;
  pivot.position.set(-0.22, 1.08, 0);
  drumKit.build(null).parent = pivot;
  const mouth = glowBox(scene, glow(scene, 'roaster_mouth', PALETTE.glowOrange), 0.34, 0.3, 0.02, 0.68, 0.74, -0.56, root);
  let t = 0;
  return {
    root,
    animate(dt, state) {
      t += dt * (state.running ? 6 : 1);
      if (state.running) pivot.rotation.x += dt * 1.2;
      mouth.visibility = state.running ? 0.75 + Math.sin(t) * 0.25 : 0.35;
    },
  };
}

/** 高炉（2×3、高さ3）。下がふくらんだ高い炉と、原料を上げる斜めの橋、気体を集める管 */
export function buildBlastFurnaceModel(scene) {
  const root = new TransformNode('blast_root', scene);
  const kit = new ModelKit(scene, 'blast');
  kit.chamferBox(PALETTE.concreteDark, 1.96, 0.14, 2.96, 0.3, 0, 0, 0);
  kit.chamferBox(PALETTE.frame, 1.7, 0.4, 2.5, 0.25, 0, 0.14, 0);
  // 炉の胴（下から 湯だまり・ふくらみ・すぼまり・頭）
  kit.cylinder(PALETTE.concrete, 0.5, 1.3, 1.2, 0, 0.54, -0.3, { tessellation: 12 });
  kit.cylinder(PALETTE.panelShade, 1.2, 0.8, 1.3, 0, 1.04, -0.3, { tessellation: 12 });
  kit.cylinder(PALETTE.steel, 0.08, 1.36, 1.36, 0, 1.02, -0.3, { tessellation: 12 });
  kit.cylinder(PALETTE.steel, 0.08, 1.06, 1.06, 0, 1.7, -0.3, { tessellation: 12 });
  kit.cylinder(PALETTE.frameLight, 0.34, 0.5, 0.8, 0, 2.24, -0.3, { tessellation: 12 });
  kit.cylinder(PALETTE.orange, 0.08, 0.86, 0.86, 0, 2.2, -0.3, { tessellation: 12 });
  // 原料を炉の頭へ上げる塔と渡し
  kit.box(PALETTE.frameLight, 0.5, 2.1, 0.4, 0, 0.54, 0.95);
  kit.box(PALETTE.yellow, 0.54, 0.1, 1.1, 0, 2.6, 0.5);
  // 気体を集めて正面の右へ下ろす管
  kit.pipe(PIPE_COLOR, 0.75, 0.2, 0.36, 2.42, -0.3, 'x');
  kit.box(PIPE_COLOR, 0.2, 2.1, 0.2, 0.7, 0.42, -0.3);
  kit.pipe(PIPE_COLOR, 1.1, 0.26, 0.5, PIPE_Y, -0.95, 'z');
  kit.hazardStripe(1.6, 0.08, 0.05, 0, 0.14, -1.27, 'x', 8);
  kit.build(root);
  const mouth = glowBox(scene, glow(scene, 'blast_mouth', PALETTE.glowOrange), 0.42, 0.3, 0.04, -0.2, 0.62, -0.95, root);
  let t = 0;
  return {
    root,
    animate(dt, state) {
      t += dt * (state.running ? 5 : 1);
      mouth.visibility = state.running ? 0.75 + Math.sin(t) * 0.25 : 0.35;
    },
  };
}

/**
 * 液体トラックターミナル（4×4）: 西の2列は道（道と同じ描き方で別に描く）、東の2列に横倒しのタンクと積み込みの腕。
 * 後ろの辺（+Z）に液体の入口（x=2）と出口（x=3）
 */
export function buildTankerTerminalModel(scene) {
  const root = new TransformNode('tanker_terminal_root', scene);
  const kit = new ModelKit(scene, 'tanker_terminal');
  kit.box(PALETTE.concreteDark, 1.96, 0.12, 3.96, 1, 0, 0);
  kit.box(PALETTE.yellow, 0.06, 0.05, 3.96, -0.03, 0, 0); // 道との境の縁石
  // タンク（横倒し）
  for (const z of [-1.2, 1.0]) {
    kit.box(PALETTE.frame, 1.3, 0.5, 0.18, 1.1, 0.12, z);
  }
  kit.pipe(PALETTE.panel, 3.0, 1.1, 1.1, 1.0, -0.1, 'z', { tessellation: 12 });
  kit.pipe(PALETTE.frameLight, 0.08, 1.16, 1.1, 1.0, -1.2, 'z', { tessellation: 12 });
  kit.pipe(PALETTE.frameLight, 0.08, 1.16, 1.1, 1.0, 1.0, 'z', { tessellation: 12 });
  kit.box(GAS_ACCENT, 1.12, 0.08, 0.5, 1.1, 1.52, -0.1);
  // 積み込みの腕（道の上へ張り出す）
  kit.box(PALETTE.frameLight, 0.14, 1.9, 0.14, 0.15, 0.12, 0.6);
  kit.box(PALETTE.orange, 1.4, 0.12, 0.14, -0.5, 1.9, 0.6);
  kit.box(PALETTE.rubber, 0.1, 0.5, 0.1, -1.1, 1.42, 0.6);
  // 配管: 後ろの入口（x=2 → 0.5）と出口（x=3 → 1.5）
  kit.pipe(PIPE_COLOR, 0.4, 0.26, 0.5, PIPE_Y, 1.82, 'z');
  kit.pipe(PIPE_COLOR, 0.4, 0.26, 1.5, PIPE_Y, 1.82, 'z');
  // 2026-12-17: 縦の管が床とタンクのどちらにも付かず 15cm 浮いていた → 床から立ててタンクの後ろへつなぐ
  for (const x of [0.5, 1.5]) {
    kit.box(PIPE_COLOR, 0.14, 0.9, 0.14, x, 0.12, 1.62);
    kit.pipe(PIPE_COLOR, 0.32, 0.14, x, 0.95, 1.5, 'z');
  }
  kit.hazardStripe(1.8, 0.08, 0.05, 1, 0.12, -1.96, 'x', 8);
  kit.build(root);
  const lamp = glow(scene, 'tanker_terminal_lamp', '#9fe8ff');
  const light = glowBox(scene, lamp, 0.5, 0.06, 0.06, 1.1, 1.56, -1.2, root);
  return {
    root,
    animate(dt, state) {
      light.scaling.x = 0.3 + Math.min(1, state.fillRatio ?? 0) * 0.7;
    },
  };
}

export const GAS_MODEL_FACTORIES = {
  air_compressor: buildAirCompressorModel,
  electrolyzer: buildElectrolyzerModel,
  synthesizer: buildSynthesizerModel,
  roaster: buildRoasterModel,
  blast_furnace: buildBlastFurnaceModel,
  tanker_terminal: buildTankerTerminalModel,
};
