/**
 * giantHubModels.js
 * 巨大Hub（仕様 #760）の見た目。小さい Hub と同じ色・同じ部品の形を使う。
 * - hub_giant: 床・ロケット発射台・床の配線（配線は見た目だけ）
 * - 納品端末・掲示板（4×2）・ショップ（3×2）・拠点端末（3×1）・弾薬補給・チャレンジ端末（9×9）
 * - 完成形のプレビュー（設置・撤去の枠）
 */
import { ModelKit } from './modelKit.js';
import { PALETTE, buildLaunchSite } from './models.js';
import { GIANT_HUB_SIZE, HUB_PARTS } from '../systems/giantHub.js';
import { ROOF_THICKNESS, wallBox } from '../systems/walls.js';

const { TransformNode, MeshBuilder, StandardMaterial, Color3 } = BABYLON;
const { width: W, depth: D } = GIANT_HUB_SIZE;
/** 床の厚み */
const FLOOR = 0.04;
/** 発射台の真ん中と、東側の納品コンテナ（敷地の座標） */
const PAD_AT = { x: 1.3, z: 1.5 };
const DEPOT_AT = { x: 2.6, z: 1.5 };

function glow(scene, name, hex) {
  const cached = scene.getMaterialByName(name);
  if (cached) return cached;
  const material = new StandardMaterial(name, scene);
  material.diffuseColor = Color3.FromHexString(hex).scale(0.3);
  material.emissiveColor = Color3.FromHexString(hex);
  material.specularColor = Color3.Black();
  material.disableLighting = true;
  return material;
}

function glowBox(scene, material, width, height, depth, x, y, z, parent) {
  const mesh = MeshBuilder.CreateBox('glow', { width, height, depth }, scene);
  mesh.material = material;
  mesh.position.set(x, y + height / 2, z);
  mesh.parent = parent;
  mesh.metadata = { noShadow: true };
  return mesh;
}

/** 床の配線（配置図の黄色い線）。発電機から HQ・納品端末・チャレンジ端末へ。敷地の座標、z は北が大きい */
const CABLES = [
  [[2, 21.5], [4, 21.5], [4, 20], [1.8, 20]],
  [[4, 21.5], [18.5, 21.5], [18.5, 18]],
  [[4, 20], [4, 18]],
  [[4, 20], [1.2, 19], [1.2, 12.5]],
  [[2.4, 9], [2.4, 3.5], [2, 3.5]],
];

/** 本体: 床の板・出入口の縞・発射台・ロケット・納品コンテナ */
export function buildGiantHubModel(scene) {
  const root = new TransformNode('hub_giant_root', scene);
  const at = (x, z) => ({ x: x - W / 2, z: z - D / 2 });
  const fixed = (name) => {
    const node = new TransformNode(name, scene);
    node.parent = root;
    node.metadata = { animated: true }; // まとめ描きに入れない（床は押しても選ばれない・配線は後から出る）
    return node;
  };

  // 床。上を歩き、空いた所には設備を置くので、押しても Hub を選ばない
  const floorKit = new ModelKit(scene, 'hub_giant_floor');
  floorKit.box(PALETTE.concrete, W, FLOOR, D, 0, 0, 0);
  for (const z of [-1, 1]) floorKit.hazardStripe(6, FLOOR + 0.006, 0.4, at(7, 0).x, 0, z * (D / 2 - 0.25), 'x', 12);
  const floor = floorKit.build(fixed('hub_giant_floor'));
  floor.isPickable = false;
  floor.metadata = { noShadow: true };

  // 床の配線（発電機が建ってから）
  const cables = fixed('hub_giant_cables');
  const cableKit = new ModelKit(scene, 'hub_giant_cable');
  for (const line of CABLES) {
    for (let i = 1; i < line.length; i += 1) {
      const [ax, az] = line[i - 1];
      const [bx, bz] = line[i];
      const mid = at((ax + bx) / 2, (az + bz) / 2);
      cableKit.box(PALETTE.yellow, 0.09, 0.05, Math.hypot(bx - ax, bz - az) + 0.09, mid.x, FLOOR, mid.z, { ry: Math.atan2(bx - ax, bz - az) });
    }
  }
  const cableMesh = cableKit.build(cables);
  cableMesh.isPickable = false;
  cables.setEnabled(false);

  // 発射台（3×3）
  const base = at(1.5, 1.5);
  const padAt = at(PAD_AT.x, PAD_AT.z);
  const kit = new ModelKit(scene, 'hub_giant_pad');
  kit.chamferBox(PALETTE.concreteDark, 2.96, 0.12, 2.96, 0.3, base.x, FLOOR, base.z);
  const top = FLOOR + 0.12;
  kit.cylinder(PALETTE.rubber, 0.12, 2.0, 2.0, padAt.x, top, padAt.z, { tessellation: 12 });
  kit.cylinder(PALETTE.yellow, 0.02, 1.4, 1.4, padAt.x, top + 0.12, padAt.z, { tessellation: 12 });
  kit.cylinder(PALETTE.rubber, 0.03, 1.15, 1.15, padAt.x, top + 0.125, padAt.z, { tessellation: 12 });
  // 鉄塔（西の端）と、ロケットを支える腕
  for (const z of [-0.45, 0.45]) kit.box(PALETTE.frame, 0.1, 2.7, 0.1, base.x - 1.3, top, base.z + z);
  for (let level = 0; level < 5; level += 1) kit.box(PALETTE.orange, 0.07, 0.07, 0.9, base.x - 1.3, top + 0.35 + level * 0.55, base.z);
  kit.box(PALETTE.frameLight, 0.55, 0.06, 0.16, base.x - 1.03, top + 1.45, base.z);
  kit.hazardStripe(2.4, 0.03, 0.12, base.x, top, base.z - 1.34, 'x', 10);
  kit.hazardStripe(2.4, 0.03, 0.12, base.x, top, base.z + 1.34, 'x', 10);
  kit.build(root);
  const beaconMaterial = new StandardMaterial('hub_giant_beacon', scene);
  beaconMaterial.diffuseColor = Color3.Black();
  beaconMaterial.specularColor = Color3.Black();
  beaconMaterial.emissiveColor = Color3.FromHexString(PALETTE.lampRed);
  beaconMaterial.disableLighting = true;
  glowBox(scene, beaconMaterial, 0.16, 0.14, 0.16, base.x - 1.3, top + 2.7, base.z, root);

  const depotAt = at(DEPOT_AT.x, DEPOT_AT.z);
  const launch = buildLaunchSite(scene, root, { x: padAt.x, y: top + 0.185, z: padAt.z }, { x: depotAt.x, y: top, z: depotAt.z, turn: -Math.PI / 2 });
  let time = 0;
  return {
    root,
    shuttle: launch.shuttle,
    animate(deltaSeconds, state) {
      time += deltaSeconds;
      const alarming = ['alarm', 'close', 'convey', 'lock', 'liftoff'].includes(state.launchStage?.id);
      beaconMaterial.emissiveColor.set(Math.sin(time * (alarming ? 14 : 3)) > 0 ? 1 : 0.25, 0.2, 0.15);
      cables.setEnabled(Boolean(state.powered));
      launch.animate(deltaSeconds, state);
    },
  };
}

/** 納品端末（1×1）: 橙の投入口と画面 */
function buildDeliveryModel(scene) {
  const root = new TransformNode('hub_delivery_root', scene);
  const kit = new ModelKit(scene, 'hub_delivery');
  kit.chamferBox(PALETTE.concreteDark, 0.96, 0.1, 0.96, 0.14, 0, 0, 0);
  kit.chamferBox(PALETTE.panel, 0.8, 0.95, 0.5, 0.1, 0, 0.1, 0.12);
  kit.chamferBox(PALETTE.orange, 0.84, 0.1, 0.54, 0.11, 0, 1.05, 0.12);
  kit.box(PALETTE.frame, 0.6, 0.34, 0.06, 0, 0.62, -0.15);
  // 投入口の受け皿
  kit.box(PALETTE.frame, 0.6, 0.06, 0.3, 0, 0.36, -0.26);
  kit.box(PALETTE.rubber, 0.5, 0.18, 0.05, 0, 0.42, -0.14);
  kit.hazardStripe(0.6, 0.05, 0.03, 0, 0.36, -0.42, 'x', 4);
  kit.build(root);
  glowBox(scene, glow(scene, 'hub_delivery_screen', PALETTE.glowTeal), 0.5, 0.24, 0.02, 0, 0.67, -0.19, root);
  return { root };
}

/** 掲示板（4×2）: 横長の板と貼り紙、上の灯り、前の書き物台 */
function buildNoticeModel(scene) {
  const root = new TransformNode('hub_notice_root', scene);
  const kit = new ModelKit(scene, 'hub_notice');
  kit.chamferBox(PALETTE.concreteDark, 3.92, 0.08, 1.92, 0.16, 0, 0, 0);
  for (const x of [-1.75, 0, 1.75]) kit.box(PALETTE.frame, 0.12, 1.95, 0.12, x, 0.08, 0.4);
  kit.box('#7a5a3c', 3.6, 1.15, 0.08, 0, 0.7, 0.32);
  kit.box(PALETTE.frame, 3.7, 0.08, 0.16, 0, 1.85, 0.32);
  kit.box(PALETTE.frame, 3.7, 0.06, 0.12, 0, 0.66, 0.32);
  const papers = [
    [-1.45, 1.22, 0.42, 0.44, '#e9e4d8'], [-0.95, 1.36, 0.3, 0.32, '#f2d16b'], [-0.92, 0.84, 0.4, 0.4, '#e9e4d8'],
    [-0.35, 1.12, 0.5, 0.56, '#e9e4d8'], [0.25, 1.4, 0.32, 0.28, PALETTE.orange], [0.3, 0.88, 0.36, 0.4, '#e9e4d8'],
    [0.85, 1.14, 0.46, 0.5, '#f2d16b'], [1.4, 1.36, 0.36, 0.32, '#e9e4d8'], [1.42, 0.84, 0.4, 0.4, '#9fc4c0'],
  ];
  for (const [x, y, w, h, color] of papers) kit.box(color, w, h, 0.02, x, y, 0.27);
  // 前の低い台
  kit.box(PALETTE.frame, 1.2, 0.5, 0.3, 0, 0.08, -0.45);
  kit.box(PALETTE.steel, 1.36, 0.05, 0.42, 0, 0.58, -0.47, { rx: -0.2 });
  kit.build(root);
  glowBox(scene, glow(scene, 'hub_notice_lamp', PALETTE.glowTeal), 3.3, 0.04, 0.05, 0, 1.8, 0.22, root);
  return { root };
}

/** ショップ（3×2）: 日よけの付いた売店。カウンターと品物の棚 */
function buildMarketModel(scene) {
  const root = new TransformNode('hub_market_root', scene);
  const kit = new ModelKit(scene, 'hub_market');
  kit.chamferBox(PALETTE.concreteDark, 2.92, 0.1, 1.92, 0.14, 0, 0, 0);
  kit.box(PALETTE.panel, 2.6, 0.85, 0.45, 0, 0.1, -0.5);
  kit.box(PALETTE.steel, 2.72, 0.06, 0.58, 0, 0.95, -0.5);
  kit.hazardStripe(2.6, 0.06, 0.02, 0, 0.16, -0.73, 'x', 10);
  kit.box(PALETTE.panel, 2.7, 1.8, 0.1, 0, 0.1, 0.82);
  for (const y of [0.65, 1.1, 1.52]) kit.box(PALETTE.frameLight, 2.55, 0.04, 0.32, 0, y, 0.62);
  const goods = [[-1.0, 0.69, PALETTE.orange], [-0.5, 0.69, '#63a0d9'], [0.3, 0.69, '#7ac36a'], [0.9, 0.69, '#d9c45b'], [-0.8, 1.14, '#d9c45b'], [-0.1, 1.14, PALETTE.orange], [0.7, 1.14, '#63a0d9'], [1.05, 1.14, '#7ac36a']];
  for (const [x, y, color] of goods) kit.box(color, 0.28, 0.24, 0.22, x, y, 0.62);
  for (const x of [-1.36, 1.36]) for (const z of [-0.86, 0.82]) kit.box(PALETTE.frame, 0.08, z < 0 ? 1.92 : 2.1, 0.08, x, 0.1, z);
  // 日よけ（前へ下がる。橙と生成りの縞）
  for (let i = 0; i < 6; i += 1) kit.box(i % 2 ? PALETTE.panel : PALETTE.orange, 0.5, 0.06, 1.94, -1.25 + i * 0.5, 2.08, 0, { rx: -0.1 });
  kit.build(root);
  glowBox(scene, glow(scene, 'hub_market_register', PALETTE.glowTeal), 0.26, 0.16, 0.03, 0.95, 1.08, -0.5, root);
  return { root };
}

/** 拠点端末（3×1）: 3枚の画面が並ぶ操作卓。町・電力・課題をまとめて見る */
function buildHubTerminalModel(scene) {
  const root = new TransformNode('hub_terminal_root', scene);
  const kit = new ModelKit(scene, 'hub_terminal');
  kit.chamferBox(PALETTE.concreteDark, 2.94, 0.08, 0.94, 0.12, 0, 0, 0);
  kit.box(PALETTE.frame, 2.7, 0.66, 0.5, 0, 0.08, 0.12);
  kit.box(PALETTE.steel, 2.8, 0.06, 0.66, 0, 0.74, 0.06);
  kit.box(PALETTE.orange, 2.8, 0.05, 0.04, 0, 0.75, -0.28);
  for (const x of [-0.9, 0, 0.9]) {
    kit.box(PALETTE.frameLight, 0.08, 0.2, 0.08, x, 0.8, 0.28);
    kit.box(PALETTE.frame, 0.82, 0.56, 0.06, x, 0.96, 0.26);
    kit.box(PALETTE.rubber, 0.5, 0.03, 0.18, x, 0.8, -0.1);
  }
  kit.build(root);
  const screens = [['hub_terminal_a', PALETTE.glowTeal], ['hub_terminal_b', '#8fe8ff'], ['hub_terminal_c', PALETTE.glowOrange]];
  screens.forEach(([name, color], index) => glowBox(scene, glow(scene, name, color), 0.72, 0.44, 0.02, (index - 1) * 0.9, 1.02, 0.22, root));
  return { root };
}

/** 弾薬補給（1×1）: ふたの開いた弾薬箱と、壁の表示 */
function buildAmmoModel(scene) {
  const root = new TransformNode('hub_ammo_root', scene);
  const kit = new ModelKit(scene, 'hub_ammo');
  kit.chamferBox(PALETTE.concreteDark, 0.94, 0.08, 0.94, 0.12, 0, 0, 0);
  kit.box('#5a6b4a', 0.8, 0.46, 0.5, 0, 0.08, 0);
  kit.box('#4a5a3c', 0.84, 0.05, 0.54, 0, 0.5, 0);
  kit.box('#5a6b4a', 0.8, 0.06, 0.48, 0, 0.72, 0.3, { rx: -1.15 });
  kit.box(PALETTE.yellow, 0.3, 0.12, 0.02, 0, 0.24, -0.26);
  for (let i = 0; i < 6; i += 1) kit.cylinder('#d9a94a', 0.16, 0.07, 0.03, -0.3 + i * 0.12, 0.54, -0.08, { tessellation: 6 });
  for (const x of [-0.36, 0.36]) kit.box(PALETTE.frame, 0.06, 1.5, 0.06, x, 0.08, 0.4);
  kit.box(PALETTE.panel, 0.8, 0.34, 0.06, 0, 1.24, 0.4);
  kit.hazardStripe(0.8, 0.06, 0.07, 0, 1.2, 0.4, 'x', 5);
  kit.build(root);
  const lamp = glow(scene, 'hub_ammo_lamp', PALETTE.glowOrange);
  for (const x of [-0.18, 0, 0.18]) glowBox(scene, lamp, 0.07, 0.18, 0.02, x, 1.32, 0.355, root);
  return { root };
}

/** Hub のチャレンジエリア（9×9）: 端末はエリアの西隣。床に 5×5・7×7 の線（目印だけ） */
function buildHubChallengeModel(scene) {
  const root = new TransformNode('hub_challenge_root', scene);
  const size = 9;
  const half = size / 2;
  const kit = new ModelKit(scene, 'hub_challenge');
  kit.box(PALETTE.concreteDark, size - 0.04, 0.05, size - 0.04);
  for (let k = 1; k < size; k += 1) {
    kit.box(PALETTE.concrete, 0.03, 0.055, size - 0.3, k - half, 0, 0);
    kit.box(PALETTE.concrete, size - 0.3, 0.055, 0.03, 0, 0, k - half);
  }
  // 広さごとの枠。端末の側（西）と上下の真ん中にそろえる
  for (const [side, color] of [[5, PALETTE.glowTeal], [7, PALETTE.yellow], [9, PALETTE.orange]]) {
    const cx = -half + side / 2;
    const reach = side / 2 - 0.07;
    for (const sign of [-1, 1]) {
      kit.box(color, side - 0.06, 0.07, 0.1, cx, 0, sign * reach);
      kit.box(color, 0.1, 0.07, side - 0.06, cx + sign * reach, 0, 0);
    }
  }
  // 端末（正面は南）
  const tx = -0.5 - half;
  kit.chamferBox(PALETTE.concreteDark, 0.96, 0.14, 0.96, 0.2, tx, 0, 0);
  kit.chamferBox(PALETTE.frame, 0.5, 0.9, 0.4, 0.08, tx, 0.14, 0.1);
  kit.box(PALETTE.panel, 0.72, 0.46, 0.08, tx, 0.98, 0.02, { rx: -0.35 });
  kit.box(PALETTE.orange, 0.6, 0.06, 0.3, tx, 1.04, 0.14);
  kit.build(root);
  const screen = glowBox(scene, glow(scene, 'hub_challenge_screen', PALETTE.glowTeal), 0.6, 0.34, 0.02, tx, 0.92, -0.04, root);
  screen.rotation.x = -0.35;
  return { root };
}

/**
 * 巨大Hubの完成形（設置のプレビュー・チュートリアルの影・撤去の赤い印）。
 * @param {(def: object) => object} modelOf 設備データ → モデル
 * @param {Array} [parts] 見せる部品（省くと全部）
 */
export function buildGiantHubPreview(scene, data, modelOf, parts = HUB_PARTS) {
  const { root } = buildGiantHubModel(scene);
  const walls = [];
  for (const part of parts) {
    const def = data.buildings.get(part.type);
    if (!def) continue;
    if (def.kind === 'wall' || def.kind === 'roof') {
      // 壁と屋根は数が多いので、箱を1つにまとめる
      const box = def.kind === 'wall' ? wallBox(def, part) : { cx: part.x + 1, cz: part.z + 1, sx: 2, sz: 2, height: ROOF_THICKNESS };
      const mesh = MeshBuilder.CreateBox('hub_preview_wall', { width: box.sx, height: box.height, depth: box.sz }, scene);
      mesh.position.set(box.cx - W / 2, (part.y ?? 0) + box.height / 2, box.cz - D / 2);
      walls.push(mesh);
      continue;
    }
    const model = modelOf(def);
    const turned = part.rotation % 2 === 1;
    const width = turned ? def.size.depth : def.size.width;
    const depth = turned ? def.size.width : def.size.depth;
    model.root.position.set(part.x + width / 2 - W / 2, 0, part.z + depth / 2 - D / 2);
    model.root.rotation.y = (part.rotation * Math.PI) / 2;
    model.root.parent = root;
  }
  if (walls.length) {
    const merged = BABYLON.Mesh.MergeMeshes(walls, true, true);
    let material = scene.getMaterialByName('hub_preview_wall');
    if (!material) {
      material = new StandardMaterial('hub_preview_wall', scene);
      material.diffuseColor = Color3.FromHexString(PALETTE.concrete);
      material.specularColor = Color3.Black();
    }
    merged.material = material;
    merged.parent = root;
  }
  return { root };
}

export const GIANT_HUB_MODEL_FACTORIES = {
  hub_giant: buildGiantHubModel,
  hub_delivery: buildDeliveryModel,
  hub_notice: buildNoticeModel,
  hub_market: buildMarketModel,
  hub_terminal: buildHubTerminalModel,
  hub_ammo: buildAmmoModel,
  hub_challenge: buildHubChallengeModel,
};
