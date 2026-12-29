/**
 * powerModels.js
 * 電力設備の固有モデル（電柱・電線・バイオマス発電機・石炭発電機・蓄電所）と、電力不足の表示。
 * デザインは他の設備と同じ: 生成りパネル＋ガンメタル＋警告帯、細い発光ライン。
 * 規格: ルートは占有範囲の中心・地面の高さ（電柱は頂点、電線は原点）。正面は南（-Z）。
 */
import { ModelKit } from './modelKit.js';
import { PALETTE } from './models.js';
import { wireSag } from '../systems/power.js';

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

function foundation(kit, width, depth) {
  kit.chamferBox(PALETTE.concreteDark, width, 0.08, depth, 0.22, 0, 0, 0);
  kit.chamferBox(PALETTE.concrete, width - 0.12, 0.06, depth - 0.12, 0.18, 0, 0.08, 0);
}

/** 電柱（頂点に立つ。高さ約2ブロック）。1.0.0 仕様 6.5: 縦棒の上に球体を付けただけの簡素な形 */
export function buildPowerPoleModel(scene) {
  const root = new TransformNode('pole_root', scene);
  const kit = new ModelKit(scene, 'pole');
  kit.cylinder(PALETTE.concreteDark, 0.08, 0.34, 0.3, 0, 0, 0, { tessellation: 8 });
  kit.cylinder(PALETTE.frame, 1.68, 0.1, 0.1, 0, 0.08, 0, { tessellation: 8 });
  kit.build(root);
  const ball = MeshBuilder.CreateSphere('pole_ball', { diameter: 0.26, segments: 8 }, scene);
  const material = new StandardMaterial('pole_ball_mat', scene);
  material.diffuseColor = Color3.FromHexString('#d7dde2');
  material.emissiveColor = Color3.FromHexString('#2a5a6a');
  material.specularColor = new Color3(0.3, 0.3, 0.3);
  ball.material = material;
  ball.position.y = 1.84;
  ball.parent = root;
  return { root };
}

/** 電線の中間点（たるみ付き）。a, b はワールド座標 {x,y,z} */
export function wireCurve(a, b, hose = false, segments = 12) {
  const length = Math.hypot(b.x - a.x, b.z - a.z);
  const sag = wireSag(length, hose);
  const points = [];
  for (let i = 0; i <= segments; i += 1) {
    const t = i / segments;
    points.push(new BABYLON.Vector3(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t - sag * 4 * t * (1 - t), a.z + (b.z - a.z) * t));
  }
  return points;
}

function wireMaterial(scene, hose) {
  const name = hose ? 'water_hose_mat' : 'power_wire_mat';
  let material = scene.getMaterialByName(name);
  if (!material) {
    material = new StandardMaterial(name, scene);
    material.diffuseColor = Color3.FromHexString(hose ? '#2f79ad' : '#1f2124');
    material.specularColor = new Color3(0.25, 0.2, 0.15);
  }
  return material;
}

/**
 * 電線（電柱→電柱・電柱→設備の接続口を結ぶ、少したるんだケーブル）
 * @param {Array<{x,y,z}>} path 両端の接続位置（ワールド座標）
 * @param {boolean} hose 給水ホース（青く、太い）
 */
export function buildWireModel(scene, path, hose = false) {
  const root = new TransformNode('wire_root', scene);
  const [a, b] = path;
  if (!a || !b) return { root };
  const points = wireCurve(a, b, hose);
  const cable = MeshBuilder.CreateTube('wire_cable', { path: points, radius: hose ? 0.06 : 0.035, tessellation: 6, cap: BABYLON.Mesh.CAP_ALL }, scene);
  cable.material = wireMaterial(scene, hose);
  cable.parent = root;
  // 細くて選びにくいので、撤去・調べる用に見えない太い当たり判定を付ける
  const hit = MeshBuilder.CreateTube('wire_hit', { path: points, radius: 0.22, tessellation: 4 }, scene);
  hit.visibility = 0;
  hit.parent = root;
  hit.metadata = { noShadow: true };
  return { root };
}

/** 設備の電線の接続口（背面の壁に付く小さな受け口と碍子）。正面(-Z)が壁の外向き */
export function buildPowerConnectorModel(scene) {
  const root = new TransformNode('power_connector', scene);
  const kit = new ModelKit(scene, 'power_connector');
  kit.box(PALETTE.frame, 0.3, 0.3, 0.1, 0, -0.15, 0.08);
  kit.box(PALETTE.frameLight, 0.08, 0.08, 0.16, 0, -0.04, 0);
  kit.cylinder(PALETTE.panel, 0.1, 0.1, 0.07, 0, -0.06, -0.06, { tessellation: 6 });
  kit.box(PALETTE.yellow, 0.3, 0.04, 0.1, 0, -0.19, 0.06);
  kit.build(root);
  // 2026-12-16 仕様「電源口を光らせる」: 差し込み口のまわりに光る枠（材質は1つを共有し、電線を張る間は明るくする）
  const light = powerPortGlowMaterial(scene);
  glowBox(scene, light, 0.34, 0.045, 0.03, 0, 0.0, 0.03, root);
  glowBox(scene, light, 0.34, 0.045, 0.03, 0, -0.33, 0.03, root);
  glowBox(scene, light, 0.045, 0.33, 0.03, -0.17, -0.33, 0.03, root);
  glowBox(scene, light, 0.045, 0.33, 0.03, 0.17, -0.33, 0.03, root);
  return { root };
}

const POWER_PORT_DIM = Color3.FromHexString('#c9a43a');
const POWER_PORT_BRIGHT = Color3.FromHexString('#fff06a');
let powerPortMaterial = null;
/** 電源口の光る枠の材質（いつもはうっすら、電線を張っている間は強く光る） */
export function powerPortGlowMaterial(scene) {
  if (!powerPortMaterial || powerPortMaterial.getScene() !== scene) {
    powerPortMaterial = glow(scene, 'power_port_glow', '#c9a43a');
    powerPortMaterial.emissiveColor = POWER_PORT_DIM.clone();
  }
  return powerPortMaterial;
}

/** 電線を張っている間（建築で電線・電柱を選んでいる間）は電源口を強く光らせる */
export function setPowerPortHighlight(scene, on) {
  const material = powerPortGlowMaterial(scene);
  material.emissiveColor = (on ? POWER_PORT_BRIGHT : POWER_PORT_DIM).clone();
  material.diffuseColor = material.emissiveColor.clone();
}

/** バイオマス発電機（2×2） */
export function buildBiomassBurnerModel(scene) {
  const root = new TransformNode('biomass_root', scene);
  const kit = new ModelKit(scene, 'biomass');
  foundation(kit, 1.96, 1.96);
  // 燃焼室（八角）と投入口
  kit.chamferBox(PALETTE.frame, 1.4, 0.9, 1.3, 0.3, 0, 0.14, 0.15);
  kit.chamferBox(PALETTE.panel, 1.2, 0.35, 1.1, 0.25, 0, 1.04, 0.15);
  kit.box(PALETTE.steel, 0.6, 0.35, 0.5, 0, 1.39, 0.45);
  kit.hazardStripe(1.2, 0.08, 0.05, 0, 0.9, -0.52, 'x', 6);
  // 発電部（側面の円筒）と排気筒
  kit.pipe(PALETTE.frameLight, 0.5, 0.55, -0.72, 0.55, -0.4, 'x');
  kit.cylinder(PALETTE.panelShade, 1.1, 0.28, 0.24, 0.6, 1.0, 0.6, { tessellation: 8 });
  kit.cylinder(PALETTE.orange, 0.08, 0.3, 0.3, 0.6, 1.5, 0.6, { tessellation: 8 });
  // 火の窓枠
  kit.box(PALETTE.rubber, 0.6, 0.4, 0.06, 0, 0.25, -0.52);
  kit.build(root);
  const fire = glow(scene, 'biomass_fire', '#3a1408');
  glowBox(scene, fire, 0.5, 0.3, 0.04, 0, 0.3, -0.56, root);
  const lamp = glow(scene, 'biomass_lamp', '#63e3d1');
  glowBox(scene, lamp, 0.9, 0.04, 0.03, 0, 1.2, -0.42, root);
  let t = 0;
  return {
    root,
    animate(dt, state) {
      t += dt * 9;
      const level = state.generating > 0 ? 0.6 + Math.sin(t) * 0.12 + Math.min(0.3, state.generating / 100) : 0.08;
      fire.emissiveColor.set(level, level * 0.45, level * 0.1);
    },
  };
}

/** 石炭発電機（3×4） */
export function buildCoalGeneratorModel(scene) {
  const root = new TransformNode('coal_gen_root', scene);
  const kit = new ModelKit(scene, 'coal_gen');
  foundation(kit, 2.96, 3.96);
  // ボイラー（横倒しの円筒）とタービン室
  kit.pipe(PALETTE.panel, 2.6, 1.5, 0, 1.0, 0.4, 'z', { tessellation: 8 });
  kit.box(PALETTE.frame, 2.4, 0.3, 2.8, 0, 0.14, 0.4);
  kit.chamferBox(PALETTE.frame, 2.6, 1.6, 1.0, 0.25, 0, 0.14, -1.3);
  kit.chamferBox(PALETTE.panelShade, 2.4, 0.2, 0.9, 0.22, 0, 1.74, -1.3);
  kit.vent(PALETTE.rubber, 1.8, 0.8, 0, 0.5, -1.81, 5);
  // 煙突2本
  for (const x of [-0.8, 0.8]) {
    kit.cylinder(PALETTE.panelShade, 2.2, 0.42, 0.36, x, 1.0, 1.4, { tessellation: 8 });
    kit.cylinder(PALETTE.orange, 0.12, 0.44, 0.44, x, 2.6, 1.4, { tessellation: 8 });
    kit.cylinder(PALETTE.rubber, 0.12, 0.4, 0.4, x, 3.08, 1.4, { tessellation: 8 });
  }
  kit.hazardStripe(2.6, 0.1, 0.06, 0, 0.3, -1.82, 'x', 8);
  kit.railing(PALETTE.yellow, 2.4, 0, 1.74, -1.75, 'x', 5);
  kit.build(root);
  const lamp = glow(scene, 'coal_lamp', '#63e3d1');
  glowBox(scene, lamp, 0.04, 0.8, 0.04, -1.31, 0.6, -1.3, root);
  glowBox(scene, lamp, 0.04, 0.8, 0.04, 1.31, 0.6, -1.3, root);
  const fire = glow(scene, 'coal_fire', '#3a1408');
  glowBox(scene, fire, 0.7, 0.2, 0.04, 0, 0.25, -1.84, root);
  let t = 0;
  return {
    root,
    animate(dt, state) {
      t += dt * 7;
      const level = state.generating > 0 ? 0.7 + Math.sin(t) * 0.1 : 0.08;
      fire.emissiveColor.set(level, level * 0.45, level * 0.1);
    },
  };
}

/** 蓄電所（2×2）。側面のゲージが蓄電量で伸びる */
export function buildBatteryModel(scene) {
  const root = new TransformNode('battery_root', scene);
  const kit = new ModelKit(scene, 'battery');
  foundation(kit, 1.96, 1.96);
  for (const [x, z] of [[-0.42, -0.42], [0.42, -0.42], [-0.42, 0.42], [0.42, 0.42]]) {
    kit.chamferBox(PALETTE.panel, 0.72, 1.5, 0.72, 0.16, x, 0.14, z);
    kit.chamferBox(PALETTE.frame, 0.6, 0.12, 0.6, 0.12, x, 1.64, z);
    kit.box(PALETTE.yellow, 0.74, 0.08, 0.74, x, 1.2, z, { sx: 1, sz: 1 });
  }
  kit.box(PALETTE.frame, 1.7, 0.12, 0.2, 0, 1.76, 0);
  kit.box(PALETTE.frame, 0.2, 0.12, 1.7, 0, 1.76, 0);
  kit.build(root);
  const gaugeBack = glow(scene, 'battery_gauge_bg', '#1b2a30');
  glowBox(scene, gaugeBack, 0.5, 1.0, 0.02, 0, 0.3, -0.8, root);
  const gaugeMaterial = glow(scene, 'battery_gauge', '#63e3d1');
  const gauge = glowBox(scene, gaugeMaterial, 0.4, 1.0, 0.03, 0, 0.3, -0.81, root);
  return {
    root,
    animate(dt, state) {
      const ratio = Math.max(0.02, state.chargeRatio ?? 0);
      gauge.scaling.y = ratio;
      gauge.position.y = 0.3 + ratio * 0.5;
    },
  };
}

/** 電力が来ていない設備の上に出す稲妻マーク（原型） */
export function buildNoPowerMarker(scene) {
  const kit = new ModelKit(scene, 'nopower');
  kit.box('#ff4a3a', 0.12, 0.3, 0.06, 0.04, 0.2, 0, { rz: -0.4 });
  kit.box('#ff4a3a', 0.12, 0.3, 0.06, -0.04, -0.05, 0, { rz: -0.4 });
  kit.box('#ff4a3a', 0.2, 0.06, 0.06, 0, 0.17, 0);
  const mesh = kit.build(null, { textured: false });
  const material = glow(scene, 'nopower_mat', '#ff4a3a');
  mesh.material = material;
  mesh.isPickable = false;
  mesh.setEnabled(false);
  return mesh;
}

export const POWER_MODEL_FACTORIES = {
  power_pole: buildPowerPoleModel,
  biomass_burner: buildBiomassBurnerModel,
  coal_generator: buildCoalGeneratorModel,
  battery: buildBatteryModel,
};
