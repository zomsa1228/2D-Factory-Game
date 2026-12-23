/**
 * productionModels.js
 * 複数の材料を使う加工設備のモデル（2026-11-27 追加）: 組立機（2×2）・製造機（4×4）・混合機（4×4）。
 * 大きさは入口と出口の数の多い方に合わせる（buildings.json の _sizeRule）。入口は後ろ（+Z）、出口は正面（-Z）。
 * 座標は設備の床の中心が原点、y は箱の底。
 */
import { ModelKit } from './modelKit.js';
import { PALETTE } from './models.js';

const { TransformNode, MeshBuilder, StandardMaterial, Color3 } = BABYLON;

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

/** 床（コンクリートの台と黄黒の縁） */
function base(kit, w, d) {
  kit.chamferBox(PALETTE.concreteDark, w - 0.04, 0.14, d - 0.04, 0.2, 0, 0, 0);
  kit.hazardStripe(w - 0.2, 0.05, 0.06, 0, 0.14, -(d / 2 - 0.12), 'x', Math.round(w * 4));
}

/** 後ろの辺の入口ごとの取り込み口（ベルトから材料を受ける箱） */
function intakes(kit, w, d, xs, hex) {
  for (const x of xs) {
    kit.box(PALETTE.frame, 0.7, 0.5, 0.36, x, 0.14, d / 2 - 0.3);
    kit.box(hex, 0.72, 0.06, 0.38, x, 0.64, d / 2 - 0.3);
  }
}

/* ================================================================== */
/* 組立機（2×2）: 2つの材料を作業台で組み合わせる。往復する2本のアーム   */
/* ================================================================== */
export function buildAssemblerModel(scene) {
  const root = new TransformNode('assembler_root', scene);
  const kit = new ModelKit(scene, 'assembler');
  base(kit, 2, 2);
  intakes(kit, 2, 2, [-0.5, 0.5], '#4fd1b8');
  // 作業台
  kit.chamferBox(PALETTE.frame, 1.7, 0.5, 1.1, 0.2, 0, 0.14, -0.15);
  kit.chamferBox(PALETTE.panel, 1.76, 0.16, 1.16, 0.2, 0, 0.64, -0.15);
  kit.box(PALETTE.rubber, 1.2, 0.04, 0.5, 0, 0.8, -0.25);
  // 左右の柱と上の梁（門型）
  for (const x of [-0.82, 0.82]) {
    kit.box(PALETTE.panel, 0.2, 1.6, 0.36, x, 0.14, 0.25);
    kit.box(PALETTE.orange, 0.22, 0.1, 0.38, x, 1.2, 0.25);
  }
  kit.box(PALETTE.panel, 1.86, 0.26, 0.42, 0, 1.74, 0.25);
  kit.hazardStripe(1.86, 0.06, 0.43, 0, 1.72, 0.25, 'x', 8);
  kit.vent(PALETTE.frameLight, 0.7, 0.18, 0, 1.78, 0.03, 3);
  kit.box(PALETTE.panel, 0.4, 0.5, 0.3, 0.72, 0.14, -0.78);
  kit.build(root);
  glowBox(scene, glow(scene, 'assembler_screen', PALETTE.glowTeal), 0.26, 0.14, 0.02, 0.72, 0.46, -0.94, root);

  // 左右から材料を寄せるアーム
  const arms = [-1, 1].map((side) => {
    const arm = new TransformNode(`assembler_arm_${side}`, scene);
    arm.parent = root;
    const armKit = new ModelKit(scene, `assembler_arm_${side}`);
    armKit.box(PALETTE.yellow, 0.12, 0.12, 0.6, side * 0.55, 1.5, 0);
    armKit.box(PALETTE.frame, 0.12, 0.62, 0.12, side * 0.55, 0.9, -0.25);
    armKit.box(PALETTE.steel, 0.22, 0.08, 0.2, side * 0.55, 0.84, -0.25);
    armKit.build(arm);
    return { arm, side };
  });
  let phase = 0;
  return {
    root,
    animate(dt, state) {
      if (!state.running) return;
      phase += dt * 2.4;
      for (const { arm, side } of arms) arm.position.x = -side * (0.18 + Math.sin(phase + (side > 0 ? 0 : Math.PI)) * 0.18);
    },
  };
}

/* ================================================================== */
/* 製造機（4×4）: 4本の取り込み口から中央の大きな組立室へ。上の天井クレーン */
/* ================================================================== */
export function buildManufacturerModel(scene) {
  const root = new TransformNode('manufacturer_root', scene);
  const kit = new ModelKit(scene, 'manufacturer');
  base(kit, 4, 4);
  intakes(kit, 4, 4, [-1.5, -0.5, 0.5, 1.5], '#4fd1b8');
  // 取り込み口から本体へのシュート
  for (const x of [-1.5, -0.5, 0.5, 1.5]) kit.box(PALETTE.frameLight, 0.4, 0.14, 0.7, x, 0.62, 1.15, { rx: 0.25 });
  // 本体（組立室）
  kit.chamferBox(PALETTE.frame, 3.5, 0.6, 2.4, 0.3, 0, 0.14, -0.25);
  kit.chamferBox(PALETTE.panel, 3.3, 1.2, 2.1, 0.35, 0, 0.74, -0.25);
  kit.chamferBox(PALETTE.panelShade, 3.36, 0.12, 2.16, 0.35, 0, 1.94, -0.25);
  kit.chamferBox(PALETTE.orange, 3.0, 0.14, 1.8, 0.3, 0, 2.06, -0.25);
  // 正面の窓と開口
  kit.box(PALETTE.frame, 2.2, 0.7, 0.06, 0, 0.95, -1.36);
  kit.box(PALETTE.rubber, 0.9, 0.55, 0.07, -0.5, 0.14, -1.47);
  kit.vent(PALETTE.frameLight, 0.9, 0.3, 1.0, 0.3, -1.46, 4);
  // 屋上の機器と排気
  kit.box(PALETTE.frameLight, 0.9, 0.35, 0.7, -1.0, 2.2, 0.1);
  kit.cylinder(PALETTE.frame, 0.5, 0.36, 0.32, 1.1, 2.2, 0.3, { tessellation: 8 });
  kit.cylinder(PALETTE.rubber, 0.1, 0.4, 0.4, 1.1, 2.7, 0.3, { tessellation: 8 });
  kit.railing(PALETTE.yellow, 3.0, 0, 2.2, -1.1, 'x', 6);
  // 側面の配線管
  kit.pipe(PALETTE.orange, 2.0, 0.12, -1.78, 0.5, -0.25, 'z');
  kit.pipe(PALETTE.copperPipe, 2.0, 0.12, 1.78, 0.5, -0.25, 'z');
  kit.build(root);
  const screen = glow(scene, 'manufacturer_screen', PALETTE.glowTeal);
  const window = glowBox(scene, screen, 2.0, 0.5, 0.02, 0, 1.05, -1.4, root);
  // 天井クレーン（左右に往復する）
  const crane = new TransformNode('manufacturer_crane', scene);
  crane.parent = root;
  const craneKit = new ModelKit(scene, 'manufacturer_crane');
  craneKit.box(PALETTE.yellow, 0.3, 0.22, 2.0, 0, 2.3, -0.25);
  craneKit.box(PALETTE.frame, 0.2, 0.3, 0.2, 0, 2.05, -0.6);
  craneKit.build(crane);
  let phase = 0;
  return {
    root,
    animate(dt, state) {
      window.scaling.x = state.running ? 1 : 0.35;
      if (!state.running) return;
      phase += dt * 0.9;
      crane.position.x = Math.sin(phase) * 1.2;
    },
  };
}

/* ================================================================== */
/* 混合機（4×4）: 液体2本とベルト2本を受け、混合タンクで撹拌する          */
/* ================================================================== */
export function buildBlenderModel(scene) {
  const root = new TransformNode('blender_root', scene);
  const kit = new ModelKit(scene, 'blender');
  base(kit, 4, 4);
  // 後ろ: 左2つは液体の口（配管）、右2つはベルトの取り込み口
  for (const x of [-1.5, -0.5]) {
    kit.pipe('#c9c2b2', 0.9, 0.26, x, 0.42, 1.5, 'z');
    kit.cylinder('#4a8fd0', 0.12, 0.4, 0.4, x, 0.3, 1.9, { tessellation: 10, rx: Math.PI / 2 });
  }
  intakes(kit, 4, 4, [0.5, 1.5], '#4fd1b8');
  // 2本の混合タンク
  for (const [x, hex] of [[-0.9, PALETTE.panel], [0.6, PALETTE.panelShade]]) {
    kit.cylinder(PALETTE.frame, 0.3, 1.5, 1.5, x, 0.14, 0, { tessellation: 10 });
    kit.cylinder(hex, 1.6, 1.36, 1.36, x, 0.44, 0, { tessellation: 10 });
    kit.cylinder(PALETTE.orange, 0.1, 1.4, 1.4, x, 1.4, 0, { tessellation: 10 });
    kit.cylinder(PALETTE.frameLight, 0.3, 0.9, 1.36, x, 2.04, 0, { tessellation: 10 });
  }
  // タンクをつなぐ配管と、正面の出口へ下りる配管
  kit.pipe('#c9c2b2', 1.0, 0.2, -0.15, 1.7, 0, 'x');
  kit.pipe('#c9c2b2', 1.2, 0.26, -0.5, 0.42, -1.3, 'z');
  kit.box(PALETTE.frame, 0.7, 0.6, 0.5, 0.5, 0.14, -1.3);
  kit.hazardStripe(0.7, 0.06, 0.52, 0.5, 0.74, -1.3, 'x', 4);
  // 足場と手すり
  kit.box(PALETTE.frame, 3.4, 0.08, 0.5, 0, 1.2, 0.95);
  kit.railing(PALETTE.yellow, 3.4, 0, 1.28, 1.18, 'x', 6);
  kit.build(root);
  const lamp = glow(scene, 'blender_lamp', '#7fd6ff');
  const lights = [-0.9, 0.6].map((x) => glowBox(scene, lamp, 0.5, 0.08, 0.02, x, 1.0, -0.69, root));
  // 撹拌機（タンクの上で回る）
  const mixers = [-0.9, 0.6].map((x) => {
    const mixer = new TransformNode('blender_mixer', scene);
    mixer.parent = root;
    mixer.position.set(x, 0, 0);
    const mixKit = new ModelKit(scene, 'blender_mixer');
    mixKit.box(PALETTE.yellow, 0.7, 0.08, 0.12, 0, 2.38, 0);
    mixKit.cylinder(PALETTE.frame, 0.3, 0.16, 0.16, 0, 2.3, 0, { tessellation: 6 });
    mixKit.build(mixer);
    return mixer;
  });
  return {
    root,
    animate(dt, state) {
      for (const light of lights) light.scaling.x = state.running ? 1 : 0.3;
      if (!state.running) return;
      mixers.forEach((mixer, index) => {
        mixer.rotation.y += dt * (index ? -3 : 3);
      });
    },
  };
}


/* ================================================================== */
/* 鋳造炉（2×3）: 2つの投入口から炉へ。煙突と赤く光る炉口             */
/* ================================================================== */
export function buildFoundryModel(scene) {
  const root = new TransformNode('foundry_root', scene);
  const kit = new ModelKit(scene, 'foundry');
  base(kit, 2, 2);
  intakes(kit, 2, 2, [-0.5, 0.5], '#4fd1b8');
  kit.chamferBox(PALETTE.frame, 1.7, 0.4, 1.3, 0.2, 0, 0.14, -0.15);
  kit.chamferBox(PALETTE.concrete, 1.5, 0.9, 1.1, 0.3, 0, 0.54, -0.15);
  kit.chamferBox(PALETTE.panelShade, 1.56, 0.14, 1.16, 0.3, 0, 1.44, -0.15);
  for (const x of [-0.45, 0.45]) {
    kit.cylinder(PALETTE.frameLight, 0.8, 0.3, 0.24, x, 1.58, 0.1, { tessellation: 10 });
    kit.cylinder(PALETTE.rubber, 0.08, 0.3, 0.3, x, 2.36, 0.1, { tessellation: 10 });
  }
  kit.hazardStripe(1.5, 0.06, 0.05, 0, 1.0, -0.72, 'x', 6);
  kit.build(root);
  const mouth = glowBox(scene, glow(scene, 'foundry_mouth', PALETTE.glowOrange), 0.7, 0.34, 0.02, 0, 0.62, -0.71, root);
  let phase = 0;
  return {
    root,
    animate(dt, state) {
      phase += dt * (state.running ? 6 : 1);
      mouth.visibility = state.running ? 0.75 + Math.sin(phase) * 0.25 : 0.35;
    },
  };
}

/* ================================================================== */
/* ガンスミス台（横長3×2、2026-12-16）: 工具を吊るした長い作業台と万力  */
/* ================================================================== */
export function buildGunWorkbenchModel(scene) {
  const root = new TransformNode('gun_workbench_root', scene);
  const kit = new ModelKit(scene, 'gun_workbench');
  base(kit, 3, 2);
  // 長い作業台（引き出し付きの台と木の天板）
  kit.chamferBox(PALETTE.frame, 2.7, 0.7, 0.9, 0.15, 0, 0.14, -0.2);
  for (const x of [-0.9, 0, 0.9]) kit.box(PALETTE.frameLight, 0.6, 0.04, 0.02, x, 0.5, -0.66);
  kit.chamferBox('#7a5a3c', 2.8, 0.08, 0.96, 0.1, 0, 0.84, -0.2);
  // 後ろの工具の壁
  kit.box(PALETTE.panel, 2.7, 1.2, 0.08, 0, 0.92, 0.38);
  for (const x of [-1.31, 1.31]) kit.box(PALETTE.frame, 0.08, 2.0, 0.1, x, 0.12, 0.38); // 2026-12-17: 壁が支えなしで宙に浮いていた → 床からの柱
  kit.box(PALETTE.frameLight, 2.5, 0.04, 0.04, 0, 1.7, 0.33);
  for (const x of [-1.0, -0.7, -0.35, 0.3, 0.65, 1.0]) kit.box(PALETTE.steel, 0.05, 0.3 + (Math.abs(x) % 0.5) * 0.4, 0.03, x, 1.32, 0.325); // 2026-12-17: 壁から 1.5cm 浮いていた
  // 壁に掛けた銃の影絵
  kit.box(PALETTE.rubber, 0.9, 0.08, 0.03, -0.05, 1.18, 0.33);
  kit.box(PALETTE.rubber, 0.18, 0.2, 0.03, 0.25, 1.0, 0.33);
  // 万力・分解中の銃・部品箱
  kit.box(PALETTE.steel, 0.22, 0.18, 0.2, -1.0, 0.92, -0.3);
  kit.box(PALETTE.rubber, 0.7, 0.08, 0.12, 0.1, 0.92, -0.3); // 2026-12-17: 天板から 2cm 浮いていた
  kit.box(PALETTE.frame, 0.3, 0.1, 0.08, 0.25, 0.94, -0.3);
  kit.box(PALETTE.orange, 0.36, 0.12, 0.26, 0.95, 0.92, -0.25);
  kit.box(PALETTE.orange, 2.7, 0.08, 0.1, 0, 2.08, 0.38);
  kit.build(root);
  glowBox(scene, glow(scene, 'gun_workbench_lamp', PALETTE.glowTeal), 1.8, 0.04, 0.06, 0, 1.92, 0.31, root);
  return { root };
}

/** 間欠泉発電所（1.0.0）: 2×2。中央の井戸を覆うタービン塔と、上から湯気を出す煙突 */
export function buildGeyserPlantModel(scene) {
  const root = new TransformNode('geyser_plant_root', scene);
  const kit = new ModelKit(scene, 'geyser_plant');
  base(kit, 2, 2);
  kit.chamferBox(PALETTE.frame, 1.7, 0.5, 1.7, 0.15, 0, 0.12, 0);
  kit.cylinder(PALETTE.panel, 1.2, 1.1, 1.3, 0, 0.62, 0, { tessellation: 12 });
  kit.cylinder(PALETTE.yellow, 0.08, 1.36, 1.36, 0, 1.2, 0, { tessellation: 12 });
  kit.cylinder(PALETTE.metal ?? PALETTE.frame, 0.9, 0.36, 0.42, 0.45, 1.65, 0.45, { tessellation: 10 });
  kit.box(PALETTE.rubber, 0.5, 0.35, 0.3, -0.55, 0.55, -0.72);
  kit.build(root);
  const steam = MeshBuilder.CreateCylinder('geyser_plant_steam', { height: 1.4, diameterTop: 0.9, diameterBottom: 0.3, tessellation: 8 }, scene);
  const mat = glow(scene, 'geyser_plant_steam_mat', '#eef6f7');
  mat.alpha = 0.3;
  steam.material = mat;
  steam.position.set(0.45, 2.85, 0.45);
  steam.parent = root;
  steam.isPickable = false;
  steam.metadata = { noShadow: true };
  let t = 0;
  return {
    root,
    animate(dt, state) {
      t += dt;
      const on = state.running !== false;
      steam.setEnabled(on);
      if (on) steam.scaling.y = 0.85 + Math.sin(t * 2.2) * 0.15;
    },
  };
}


/* ================================================================== */
/* 三次元チャレンジ: 端末とエリアの一体（5×5〜13×13）・排出口（1×1）・投入口（2×2） */
/* ================================================================== */
/** size×size のエリアの床と、正面の左の角（ローカルのマス 0,0）に立つ端末 */
export function buildChallengeTerminalModel(scene, size) {
  const root = new TransformNode('challenge_terminal_root', scene);
  const kit = new ModelKit(scene, `challenge_terminal_${size}`);
  const half = size / 2;
  // 床: 歩いて入れて、上にベルトを敷ける薄い板。マス目の線と、外周の枠
  kit.box(PALETTE.concreteDark, size - 0.04, 0.04, size - 0.04);
  for (let k = 1; k < size; k += 1) {
    kit.box(PALETTE.concrete, 0.03, 0.05, size - 0.3, k - half, 0, 0);
    kit.box(PALETTE.concrete, size - 0.3, 0.05, 0.03, 0, 0, k - half);
  }
  for (const side of [-1, 1]) {
    kit.box(PALETTE.orange, size - 0.04, 0.07, 0.1, 0, 0, side * (half - 0.07));
    kit.box(PALETTE.orange, 0.1, 0.07, size - 0.04, side * (half - 0.07), 0, 0);
  }
  // 端末の無い3つの角の低い柱（エリアの範囲が遠くからも分かるように）
  for (const [x, z] of [[1, -1], [-1, 1], [1, 1]]) {
    kit.box(PALETTE.frame, 0.16, 0.5, 0.16, x * (half - 0.1), 0, z * (half - 0.1));
    kit.box(PALETTE.orange, 0.18, 0.08, 0.18, x * (half - 0.1), 0.5, z * (half - 0.1));
  }
  // 端末
  const tx = 0.5 - half;
  const tz = 0.5 - half;
  kit.chamferBox(PALETTE.concreteDark, 0.96, 0.14, 0.96, 0.2, tx, 0, tz);
  kit.chamferBox(PALETTE.frame, 0.5, 0.9, 0.4, 0.08, tx, 0.14, tz + 0.1);
  kit.box(PALETTE.panel, 0.72, 0.46, 0.08, tx, 0.98, tz + 0.02, { rx: -0.35 });
  kit.box(PALETTE.orange, 0.6, 0.06, 0.3, tx, 1.04, tz + 0.14);
  kit.build(root);
  const screen = glowBox(scene, glow(scene, 'challenge_terminal_screen', PALETTE.glowTeal), 0.6, 0.34, 0.02, tx, 0.92, tz - 0.04, root);
  screen.rotation.x = -0.35;
  let t = 0;
  return {
    root,
    animate(dt) {
      t += dt;
      screen.visibility = 0.75 + Math.sin(t * 3) * 0.25;
    },
  };
}

export function buildChallengeEmitterModel(scene) {
  const root = new TransformNode('challenge_emitter_root', scene);
  const kit = new ModelKit(scene, 'challenge_emitter');
  base(kit, 1, 1);
  kit.chamferBox(PALETTE.panel, 0.82, 0.7, 0.82, 0.1, 0, 0.14, 0.04);
  kit.hazardStripe(0.8, 0.06, 0.04, 0, 0.66, -0.4, 'x', 4);
  kit.box(PALETTE.frame, 0.5, 0.36, 0.14, 0, 0.18, -0.42);
  kit.cylinder(PALETTE.frameLight, 0.5, 0.28, 0.22, 0, 0.84, 0.1, { tessellation: 10 });
  kit.build(root);
  const lamp = glowBox(scene, glow(scene, 'challenge_emitter_lamp', PALETTE.glowTeal ?? '#5fe0d0'), 0.2, 0.14, 0.2, 0, 1.34, 0.1, root);
  let t = 0;
  return {
    root,
    animate(dt, state) {
      t += dt;
      const on = state.running !== false;
      lamp.scaling.y = on ? 1 + Math.abs(Math.sin(t * 6)) * 0.8 : 0.4;
    },
  };
}

export function buildChallengeIntakeModel(scene) {
  const root = new TransformNode('challenge_intake_root', scene);
  const kit = new ModelKit(scene, 'challenge_intake');
  base(kit, 2, 2);
  kit.chamferBox(PALETTE.frame, 1.7, 0.5, 1.7, 0.15, 0, 0.12, 0);
  kit.box(PALETTE.concreteDark, 1.2, 0.06, 1.2, 0, 0.62, 0);
  for (const [x, z] of [[-0.8, -0.8], [0.8, -0.8], [-0.8, 0.8], [0.8, 0.8]]) kit.box(PALETTE.orange, 0.14, 1.3, 0.14, x, 0.12, z);
  kit.box(PALETTE.frameLight, 1.74, 0.1, 0.1, 0, 1.4, -0.8);
  kit.box(PALETTE.frameLight, 1.74, 0.1, 0.1, 0, 1.4, 0.8);
  kit.build(root);
  const ring = MeshBuilder.CreateTorus('challenge_intake_ring', { diameter: 1.1, thickness: 0.06, tessellation: 24 }, scene);
  ring.material = glow(scene, 'challenge_intake_ring_mat', PALETTE.glowTeal ?? '#5fe0d0');
  ring.position.set(0, 0.9, 0);
  ring.parent = root;
  ring.isPickable = false;
  ring.metadata = { noShadow: true };
  let t = 0;
  return {
    root,
    animate(dt) {
      t += dt;
      ring.position.y = 0.8 + Math.sin(t * 2) * 0.2;
      ring.rotation.y = t;
    },
  };
}

export const PRODUCTION_MODEL_FACTORIES = {
  ...Object.fromEntries([5, 7, 9, 11, 13].map((size) => [`challenge_terminal_${size}`, (scene) => buildChallengeTerminalModel(scene, size)])),
  challenge_emitter: buildChallengeEmitterModel,
  challenge_intake: buildChallengeIntakeModel,
  geyser_power_plant: buildGeyserPlantModel,
  foundry: buildFoundryModel,
  gun_workbench: buildGunWorkbenchModel,
  assembler: buildAssemblerModel,
  manufacturer: buildManufacturerModel,
  blender: buildBlenderModel,
};
