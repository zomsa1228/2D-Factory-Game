/**
 * farmModels.js
 * 2026-12-05 追加の設備・建材のモデル: 壁・柵・柵の扉・水源・給水口・信号回路の部品・調理機など。
 * 座標は設備の床の中心が原点、y は底。正面は -Z、後ろは +Z（ほかの設備と同じ）。
 * 壁は X 方向に伸びる形で作り、置くときに縁の向きへ回す（worldRenderer）。
 */
import { ModelKit } from './modelKit.js';
import { PALETTE } from './models.js';

const { TransformNode, MeshBuilder, StandardMaterial, Color3 } = BABYLON;

function glowMat(scene, name, hex) {
  const material = new StandardMaterial(name, scene);
  const color = Color3.FromHexString(hex);
  material.diffuseColor = color;
  material.emissiveColor = color;
  material.specularColor = Color3.Black();
  material.disableLighting = true;
  return material;
}

function wallModel(span, height, thickness = 0.16) {
  return (scene) => {
    const root = new TransformNode(`wall_${span}_${height}_${thickness}_root`, scene);
    const kit = new ModelKit(scene, `wall_${span}_${height}_${thickness}`);
    kit.box(PALETTE.concrete, span - 0.02, height, thickness, 0, 0, 0);
    kit.box(PALETTE.frame, span, 0.06, thickness + 0.04, 0, height - 0.06, 0);
    if (height >= 1) {
      // 継ぎ目と黄黒の帯
      for (let i = 1; i < span; i += 1) kit.box(PALETTE.frameLight, 0.05, height - 0.1, thickness + 0.02, -span / 2 + i, 0, 0);
      kit.hazardStripe(span - 0.1, 0.08, thickness + 0.01, 0, 0.12, 0, 'x', span * 4);
    }
    kit.build(root);
    return { root };
  };
}

/** 扉（1.0.0 段階7c）: 壁と同じ縁に付く。開け閉めで扉の板が回る */
function buildDoorModel(scene) {
  const root = new TransformNode('door_root', scene);
  const kit = new ModelKit(scene, 'door_frame');
  for (const x of [-0.46, 0.46]) kit.box(PALETTE.frame, 0.08, 2, 0.2, x, 0, 0);
  kit.box(PALETTE.frame, 1, 0.12, 0.2, 0, 1.88, 0);
  kit.box(PALETTE.yellow, 0.84, 0.04, 0.21, 0, 1.84, 0);
  kit.build(root);
  const hinge = new TransformNode('door_hinge', scene);
  hinge.parent = root;
  hinge.position.x = -0.42;
  hinge.metadata = { animated: true };
  const doorKit = new ModelKit(scene, 'door_panel');
  doorKit.box('#6f7378', 0.84, 1.82, 0.08, 0.42, 0.02, 0);
  doorKit.box('#585c61', 0.7, 0.04, 0.09, 0.42, 0.6, 0);
  doorKit.box('#585c61', 0.7, 0.04, 0.09, 0.42, 1.3, 0);
  doorKit.box('#9fd8ff', 0.36, 0.28, 0.09, 0.42, 1.42, 0, { emissive: '#1d3b52' });
  doorKit.box(PALETTE.yellow, 0.06, 0.18, 0.14, 0.74, 0.92, 0);
  doorKit.build(hinge);
  let angle = 0;
  return {
    root,
    animate(dt, state) {
      const target = state.open ? -Math.PI * 0.55 : 0;
      angle += (target - angle) * Math.min(1, dt * 7);
      hinge.rotation.y = angle;
    },
  };
}

/** 柵の柱（横木は FarmRenderer がつながりに合わせて描く） */
function buildFenceModel(scene) {
  const root = new TransformNode('fence_root', scene);
  const kit = new ModelKit(scene, 'fence');
  kit.box('#7a5432', 0.18, 1.5, 0.18, 0, 0, 0);
  kit.box('#5b3d24', 0.22, 0.06, 0.22, 0, 1.44, 0);
  kit.build(root);
  return { root };
}

function buildFenceGateModel(scene) {
  const root = new TransformNode('fence_gate_root', scene);
  const kit = new ModelKit(scene, 'fence_gate_posts');
  for (const x of [-0.45, 0.45]) kit.box('#5b3d24', 0.12, 1.5, 0.18, x, 0, 0);
  kit.build(root);
  const hinge = new TransformNode('fence_gate_hinge', scene);
  hinge.parent = root;
  hinge.position.x = -0.4;
  hinge.metadata = { animated: true }; // 開け閉めで回すので、動かない設備の固定（freezeStatic）から外す
  const doorKit = new ModelKit(scene, 'fence_gate_door');
  for (const y of [0.35, 0.95]) doorKit.box('#8a6038', 0.8, 0.12, 0.08, 0.4, y, 0);
  doorKit.box('#8a6038', 0.08, 0.8, 0.08, 0.04, 0.25, 0);
  doorKit.box('#8a6038', 0.08, 0.8, 0.08, 0.76, 0.25, 0);
  doorKit.box(PALETTE.yellow, 0.12, 0.08, 0.1, 0.68, 0.66, 0); // 2026-12-17: 縦木から 4cm 離れて浮いていた
  doorKit.build(hinge);
  let angle = 0;
  return {
    root,
    animate(dt, state) {
      const target = state.open ? -Math.PI / 2 : 0;
      angle += (target - angle) * Math.min(1, dt * 8);
      hinge.rotation.y = angle;
    },
  };
}

function troughModel(size) {
  return (scene) => {
    const root = new TransformNode(`trough_${size}_root`, scene);
    const kit = new ModelKit(scene, `trough_${size}`);
    kit.box(PALETTE.concreteDark, size, 0.08, size, 0, 0, 0);
    for (const [x, z, w, d] of [[0, -size / 2 + 0.05, size, 0.1], [0, size / 2 - 0.05, size, 0.1], [-size / 2 + 0.05, 0, 0.1, size], [size / 2 - 0.05, 0, 0.1, size]]) kit.box(PALETTE.frame, w, 0.3, d, x, 0, z);
    kit.box('#3c3a36', size - 0.2, 0.04, size - 0.2, 0, 0.08, 0);
    // 給水ホースの口（真ん中の柱）
    kit.cylinder(PALETTE.copperPipe, 0.4, 0.12, 0.12, 0, 0.1, 0);
    kit.cylinder('#2f79ad', 0.1, 0.22, 0.22, 0, 0.5, 0);
    kit.build(root);
    const water = MeshBuilder.CreateBox('trough_water', { width: size - 0.22, height: 0.04, depth: size - 0.22 }, scene);
    const material = new StandardMaterial('trough_water_mat', scene);
    material.diffuseColor = Color3.FromHexString('#3d7fb3');
    material.emissiveColor = Color3.FromHexString('#12324a');
    material.alpha = 0.85;
    water.material = material;
    water.position.y = 0.24;
    water.parent = root;
    water.isVisible = false;
    return {
      root,
      animate(dt, state) {
        // 水かさで残りが分かるように、水面の高さを変える
        water.isVisible = state.fluidRatio > 0;
        water.position.y = 0.12 + 0.12 * (state.fluidRatio ?? 0);
      },
    };
  };
}

/** スプリンクラー（2026-12-16）: 2×2の台に柱と回るノズル。水が来ている間ノズルが回る（水しぶきは farmRenderer） */
function buildSprinklerModel(scene) {
  const root = new TransformNode('sprinkler_root', scene);
  const kit = new ModelKit(scene, 'sprinkler');
  kit.box(PALETTE.concreteDark, 1.9, 0.08, 1.9, 0, 0, 0);
  kit.box(PALETTE.frame, 0.5, 0.12, 0.5, 0, 0.08, 0);
  kit.cylinder(PALETTE.copperPipe, 0.5, 0.1, 0.1, 0, 0.2, 0);
  kit.cylinder('#2f79ad', 0.1, 0.18, 0.18, 0, 0.5, 0); // 給水ホースの口
  kit.build(root);
  const head = new TransformNode('sprinkler_head', scene);
  head.parent = root;
  head.metadata = { animated: true }; // 回すので、動かない設備の固定（freezeStatic）から外す
  head.position.y = 0.7; // 2026-12-17: 柱の上から 2cm 浮いていた
  const headKit = new ModelKit(scene, 'sprinkler_head');
  headKit.cylinder(PALETTE.yellow, 0.12, 0.16, 0.16, 0, 0, 0);
  headKit.box(PALETTE.frame, 0.7, 0.05, 0.06, 0, 0.05, 0);
  headKit.build(head);
  return {
    root,
    animate(dt, state) {
      if (state.water) head.rotation.y += dt * 3;
    },
  };
}

/** 給水口（仕様 #852）: 後ろのパイプから水を受け、上の口から給水ホースを出す */
function buildInletModel(scene) {
  const root = new TransformNode('water_inlet_root', scene);
  const kit = new ModelKit(scene, 'water_inlet');
  kit.chamferBox(PALETTE.concreteDark, 0.94, 0.1, 0.94, 0.08, 0, 0, 0);
  kit.chamferBox(PALETTE.panel, 0.6, 0.5, 0.6, 0.08, 0, 0.1, 0);
  kit.box(PALETTE.frame, 0.66, 0.06, 0.66, 0, 0.34, 0);
  kit.cylinder(PALETTE.copperPipe, 0.24, 0.16, 0.16, 0, 0.6, 0);
  kit.cylinder('#2f79ad', 0.1, 0.26, 0.26, 0, 0.8, 0);
  kit.build(root);
  return { root };
}

function buildTransformerModel(scene) {
  const root = new TransformNode('transformer_root', scene);
  const kit = new ModelKit(scene, 'transformer');
  kit.chamferBox(PALETTE.concreteDark, 0.96, 0.12, 1.96, 0.1, 0, 0, 0);
  kit.chamferBox(PALETTE.panel, 0.74, 0.9, 1.3, 0.12, 0, 0.12, 0.15);
  for (const z of [-0.2, 0.15, 0.5]) kit.box(PALETTE.frame, 0.8, 0.06, 0.08, 0, 0.6, z);
  for (const x of [-0.18, 0.18]) {
    kit.cylinder('#d9d2c0', 0.32, 0.12, 0.08, x, 1.02, 0.5);
    kit.cylinder(PALETTE.copperPipe, 0.06, 0.06, 0.06, x, 1.34, 0.5);
  }
  kit.box(PALETTE.copperPipe, 0.5, 0.08, 0.3, 0, 0.12, -0.8);
  kit.hazardStripe(0.86, 0.05, 0.06, 0, 0.12, -0.96, 'x', 4);
  kit.build(root);
  const lamp = MeshBuilder.CreateBox('transformer_lamp', { width: 0.2, height: 0.12, depth: 0.04 }, scene);
  const on = glowMat(scene, 'transformer_lamp_on', '#ff5a3a');
  const off = new StandardMaterial('transformer_lamp_off', scene);
  off.diffuseColor = Color3.FromHexString('#3a2020');
  lamp.material = off;
  lamp.position.set(0, 0.75, -0.51);
  lamp.parent = root;
  return { root, animate(dt, state) { lamp.material = state.signal > 0 ? on : off; } };
}

/** 銅線の見本（図鑑など）。置いた銅線は farmRenderer がつながりに合わせて描く */
function buildSignalWireModel(scene) {
  const root = new TransformNode('signal_wire_root', scene);
  const kit = new ModelKit(scene, 'signal_wire');
  kit.box(PALETTE.copperPipe, 0.22, 0.05, 0.22, 0, 0.01, 0);
  kit.box(PALETTE.copperPipe, 0.1, 0.04, 1, 0, 0.01, 0);
  kit.build(root);
  return { root };
}

function buildRepeaterModel(scene) {
  const root = new TransformNode('repeater_root', scene);
  const kit = new ModelKit(scene, 'repeater');
  kit.box('#bdb7aa', 0.9, 0.12, 0.9, 0, 0, 0);
  kit.box(PALETTE.copperPipe, 0.12, 0.04, 0.9, 0, 0.12, 0);
  kit.box(PALETTE.frame, 0.3, 0.06, 0.12, 0, 0.12, -0.36);
  kit.box(PALETTE.frame, 0.12, 0.06, 0.3, -0.1, 0.12, -0.26, { ry: 0.7 });
  kit.box(PALETTE.frame, 0.12, 0.06, 0.3, 0.1, 0.12, -0.26, { ry: -0.7 });
  kit.build(root);
  const on = glowMat(scene, 'repeater_on', '#ff5a3a');
  const off = new StandardMaterial('repeater_off', scene);
  off.diffuseColor = Color3.FromHexString('#4a2a22');
  const torches = [-0.1, 0.25].map((z) => {
    const torch = MeshBuilder.CreateCylinder('repeater_torch', { height: 0.18, diameter: 0.08, tessellation: 6 }, scene);
    torch.position.set(0, 0.21, z);
    torch.material = off;
    torch.parent = root;
    return torch;
  });
  return { root, animate(dt, state) { for (const torch of torches) torch.material = state.signal > 0 ? on : off; } };
}

function buildCollectorModel(scene) {
  const root = new TransformNode('collector_root', scene);
  const kit = new ModelKit(scene, 'collector');
  kit.box(PALETTE.frame, 1, 0.16, 1, 0, 0, 0);
  kit.box('#262a30', 0.7, 0.02, 0.7, 0, 0.16, 0);
  for (const t of [-0.2, 0, 0.2]) kit.box(PALETTE.steel, 0.7, 0.025, 0.05, 0, 0.165, t);
  kit.box(PALETTE.orange, 0.5, 0.03, 0.1, 0, 0.16, -0.45);
  kit.build(root);
  return { root };
}

function buildDispenserModel(scene) {
  const root = new TransformNode('dispenser_root', scene);
  const kit = new ModelKit(scene, 'dispenser');
  kit.chamferBox(PALETTE.panel, 0.9, 0.9, 0.9, 0.1, 0, 0, 0);
  kit.box(PALETTE.frame, 0.92, 0.1, 0.92, 0, 0, 0);
  kit.cylinder(PALETTE.frame, 0.12, 0.42, 0.42, 0, 0.45, -0.46, { rx: Math.PI / 2 });
  kit.cylinder('#1c1f24', 0.13, 0.28, 0.28, 0, 0.45, -0.47, { rx: Math.PI / 2 });
  kit.hazardStripe(0.86, 0.06, 0.06, 0, 0.8, -0.46, 'x', 4);
  kit.box('#4fd1b8', 0.4, 0.3, 0.06, 0, 0.3, 0.45);
  kit.build(root);
  return { root };
}

function smallMachine(name, top, accent) {
  return (scene) => {
    const root = new TransformNode(`${name}_root`, scene);
    const kit = new ModelKit(scene, name);
    kit.chamferBox(PALETTE.concreteDark, 0.96, 0.12, 0.96, 0.1, 0, 0, 0);
    kit.chamferBox(PALETTE.panel, 0.8, 0.8, 0.8, 0.1, 0, 0.12, 0);
    kit.cylinder(top, 0.35, 0.6, 0.5, 0, 0.92, 0);
    kit.box(accent, 0.6, 0.06, 0.06, 0, 0.6, -0.41);
    kit.box('#4fd1b8', 0.3, 0.2, 0.06, 0, 0.12, 0.42);
    kit.box(PALETTE.orange, 0.3, 0.2, 0.06, 0, 0.12, -0.42);
    kit.build(root);
    return { root };
  };
}

function buildCookerModel(scene) {
  const root = new TransformNode('cooker_root', scene);
  const kit = new ModelKit(scene, 'cooker');
  kit.chamferBox(PALETTE.concreteDark, 1.96, 0.14, 2.96, 0.2, 0, 0, 0);
  kit.hazardStripe(1.76, 0.05, 0.06, 0, 0.14, -1.36, 'x', 8);
  for (const x of [-0.5, 0.5]) {
    kit.box(PALETTE.frame, 0.7, 0.5, 0.36, x, 0.14, 1.2);
    kit.box('#4fd1b8', 0.72, 0.06, 0.38, x, 0.64, 1.2);
  }
  kit.chamferBox(PALETTE.panel, 1.6, 1.1, 1.8, 0.2, 0, 0.14, -0.1);
  kit.box('#2a2a2e', 1.0, 0.5, 0.06, 0, 0.4, -1.01);
  kit.box(PALETTE.orange, 1.1, 0.08, 0.08, 0, 0.95, -1.02);
  kit.cylinder(PALETTE.steel, 0.9, 0.36, 0.3, 0.45, 1.24, 0.4);
  kit.cylinder(PALETTE.frame, 0.08, 0.42, 0.42, 0.45, 2.1, 0.4);
  kit.vent(PALETTE.frameLight, 0.8, 0.2, -0.3, 1.0, 0.75, 3);
  kit.build(root);
  const fire = MeshBuilder.CreateBox('cooker_fire', { width: 0.8, height: 0.3, depth: 0.02 }, scene);
  fire.material = glowMat(scene, 'cooker_fire', '#ff8a2e');
  fire.position.set(0, 0.5, -1.05);
  fire.parent = root;
  return { root, animate(dt, state) { fire.isVisible = Boolean(state.running); } };
}

export const FARM_MODEL_FACTORIES = {
  wall: wallModel(2, 2),
  wall_half: wallModel(1, 2),
  wall_thick: wallModel(2, 2.5, 0.6), // 厚い壁（2026-12-16、Hub の射撃演習所の仕切り）
  wall_low: wallModel(2, 0.5),
  wall_low_half: wallModel(1, 0.5),
  fence: buildFenceModel,
  fence_gate: buildFenceGateModel,
  door: buildDoorModel,
  water_trough: troughModel(2),
  water_trough_half: troughModel(1),
  sprinkler: buildSprinklerModel,
  water_inlet: buildInletModel,
  transformer: buildTransformerModel,
  signal_wire: buildSignalWireModel,
  repeater: buildRepeaterModel,
  collector: buildCollectorModel,
  dispenser: buildDispenserModel,
  composter: smallMachine('composter', '#6b5a3a', PALETTE.yellow),
  spinner: smallMachine('spinner', '#ecebe6', PALETTE.yellow),
  cooker: buildCookerModel,
};
