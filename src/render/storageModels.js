/**
 * storageModels.js
 * 倉庫（チェスト・通常・大型・仕分け）とコンテナの固有モデル。
 * デザインは他の設備と同じ: 生成りパネル＋ガンメタルの骨組み＋警告帯、細い発光ライン。
 * 規格: ルートは占有範囲の中心・地面の高さ。正面（搬出口）は南（-Z）。
 * 側面の発光ゲージが使用スタック枠の割合で伸びる。
 */
import { ModelKit } from './modelKit.js';
import { PALETTE } from './models.js';
import { buildDeathCrateModel } from './deathCrateModel.js';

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

/** 側面の縦ゲージ（x の面に貼る）。満杯に近づくと橙になる */
function fillGauge(scene, name, root, x, y, z, height) {
  const back = glow(scene, `${name}_gauge_bg`, '#1b2a30');
  glowBox(scene, back, 0.02, height, 0.16, x, y, z, root);
  const material = glow(scene, `${name}_gauge`, '#63e3d1');
  const bar = glowBox(scene, material, 0.03, height, 0.1, x + Math.sign(x) * 0.01, y, z, root);
  const teal = Color3.FromHexString('#63e3d1');
  const warn = Color3.FromHexString('#ff8a2e');
  return (ratio) => {
    const r = Math.max(0.03, Math.min(1, ratio));
    bar.scaling.y = r;
    bar.position.y = y + (height * r) / 2;
    material.emissiveColor = ratio >= 0.95 ? warn : teal;
  };
}

/** 倉庫の本体（棚の入った箱）。w×d の占有、高さ h */
function warehouseBody(kit, w, d, h, accent) {
  kit.chamferBox(PALETTE.concreteDark, w - 0.04, 0.08, d - 0.04, 0.12, 0, 0, 0);
  // 四隅の柱
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    kit.box(PALETTE.frame, 0.12, h - 0.1, 0.12, sx * (w / 2 - 0.1), 0.08, sz * (d / 2 - 0.1));
  }
  // 側壁パネル（縦リブ付き）
  kit.box(PALETTE.panel, w - 0.3, h - 0.35, d - 0.2, 0, 0.14, 0);
  const ribs = Math.max(2, Math.round(d * 2));
  for (let i = 0; i < ribs; i += 1) {
    const z = -d / 2 + 0.2 + ((d - 0.4) * (i + 0.5)) / ribs;
    for (const sx of [-1, 1]) kit.box(PALETTE.panelShade, 0.04, h - 0.45, 0.06, sx * (w / 2 - 0.14), 0.2, z);
  }
  // 屋根と帯
  kit.chamferBox(PALETTE.frame, w - 0.08, 0.12, d - 0.08, 0.1, 0, h - 0.22, 0);
  kit.box(accent, w - 0.28, 0.05, d - 0.28, 0, h - 0.1, 0);
  kit.hazardStripe(w - 0.3, 0.08, 0.04, 0, 0.3, -d / 2 + 0.08, 'x', Math.max(3, Math.round(w * 4)));
}

/** ベルト口（搬入・搬出の開口） */
function beltMouth(kit, w, z, front) {
  const sign = front ? -1 : 1;
  kit.box(PALETTE.rubber, 0.62, 0.36, 0.05, 0, 0.14, z + sign * 0.02);
  kit.box(front ? PALETTE.orange : PALETTE.steel, 0.74, 0.06, 0.08, 0, 0.52, z + sign * 0.03);
}

export function buildSmallStorageModel(scene) {
  const root = new TransformNode('storage_small_root', scene);
  const kit = new ModelKit(scene, 'storage_small');
  kit.chamferBox(PALETTE.concreteDark, 0.92, 0.06, 0.92, 0.1, 0, 0, 0);
  kit.chamferBox(PALETTE.panel, 0.78, 0.6, 0.72, 0.1, 0, 0.06, 0);
  kit.chamferBox(PALETTE.frame, 0.84, 0.08, 0.78, 0.1, 0, 0.66, 0);
  kit.box(PALETTE.frame, 0.84, 0.08, 0.06, 0, 0.3, -0.37);
  kit.box(PALETTE.yellow, 0.18, 0.12, 0.04, 0, 0.42, -0.38);
  for (const sx of [-1, 1]) kit.box(PALETTE.frameLight, 0.06, 0.5, 0.06, sx * 0.4, 0.1, -0.33);
  kit.build(root);
  const setFill = fillGauge(scene, 'storage_small', root, 0.4, 0.12, 0.1, 0.45);
  return { root, animate(dt, state) { setFill(state.fillRatio ?? 0); } };
}

/** チャレンジ端末の横の取り出し箱: 端末と同じ橙と青緑で、正面に取り出し口がある箱。中に物があると口が光る */
export function buildChallengeBoxModel(scene) {
  const root = new TransformNode('challenge_box_root', scene);
  const kit = new ModelKit(scene, 'challenge_box');
  kit.chamferBox(PALETTE.concreteDark, 0.92, 0.08, 0.92, 0.1, 0, 0, 0);
  kit.chamferBox(PALETTE.frame, 0.8, 0.66, 0.7, 0.08, 0, 0.08, 0.04);
  kit.chamferBox(PALETTE.orange, 0.84, 0.07, 0.74, 0.08, 0, 0.74, 0.04);
  // 正面の取り出し口と、下の受け皿
  kit.box(PALETTE.rubber, 0.56, 0.3, 0.03, 0, 0.26, -0.32);
  kit.box(PALETTE.orange, 0.64, 0.05, 0.05, 0, 0.57, -0.33);
  kit.box(PALETTE.steel, 0.64, 0.05, 0.14, 0, 0.2, -0.37);
  for (const sx of [-1, 1]) kit.box(PALETTE.frameLight, 0.05, 0.42, 0.06, sx * 0.32, 0.2, -0.33);
  kit.build(root);
  const lamp = glowBox(scene, glow(scene, 'challenge_box_lamp', PALETTE.glowTeal), 0.5, 0.05, 0.02, 0, 0.64, -0.32, root);
  return { root, animate(dt, state) { lamp.scaling.x = state.fillRatio > 0 ? 1 : 0.15; } };
}

/**
 * 2026-12-16: 倉庫は最低2×3、大型倉庫は3×4に。ベルト口は正面から見て左の列（ポートの x=0）。
 * 左の列の中心 = -w/2 + 0.5
 */
export function buildStorageModel(scene) {
  const root = new TransformNode('storage_root', scene);
  const kit = new ModelKit(scene, 'storage');
  warehouseBody(kit, 1.98, 2.98, 1.7, PALETTE.yellow);
  mouthsLeft(kit, 2, 3);
  kit.build(root);
  const setFill = fillGauge(scene, 'storage', root, 0.85, 0.25, 0, 1.05); // 2026-12-17: 壁から浮いていた → 壁の面
  return { root, animate(dt, state) { setFill(state.fillRatio ?? 0); } };
}

/** 左の列の搬入口（後ろ）・搬出口（正面） */
function mouthsLeft(kit, w, d) {
  const x = -w / 2 + 0.5;
  // 2026-12-17: 口が壁から 10cm 離れて宙に浮いていた → 壁から敷地の端まで届く奥行きにする
  kit.box(PALETTE.rubber, 0.62, 0.36, 0.14, x, 0.14, -d / 2 + 0.04);
  kit.box(PALETTE.orange, 0.74, 0.06, 0.16, x, 0.52, -d / 2 + 0.04);
  kit.box(PALETTE.rubber, 0.62, 0.36, 0.14, x, 0.14, d / 2 - 0.04);
  kit.box(PALETTE.steel, 0.74, 0.06, 0.16, x, 0.52, d / 2 - 0.04);
}

export function buildLargeStorageModel(scene) {
  const root = new TransformNode('storage_large_root', scene);
  const kit = new ModelKit(scene, 'storage_large');
  warehouseBody(kit, 2.98, 3.98, 1.95, PALETTE.yellow);
  mouthsLeft(kit, 3, 4);
  // 屋根の換気塔
  kit.cylinder(PALETTE.frameLight, 0.3, 0.4, 0.34, 0.8, 1.9, 0.9, { tessellation: 8 }); // 2026-12-17: 屋根から 1cm 浮いていた
  kit.vent(PALETTE.rubber, 1.2, 0.5, 0.6, 0.8, -1.91, 5); // 2026-12-17: 壁から 9cm 浮いていた
  kit.build(root);
  const setFill = fillGauge(scene, 'storage_large', root, 1.35, 0.3, 0, 1.3);
  return { root, animate(dt, state) { setFill(state.fillRatio ?? 0); } };
}

export function buildFilterStorageModel(scene) {
  const root = new TransformNode('storage_filter_root', scene);
  const kit = new ModelKit(scene, 'storage_filter');
  warehouseBody(kit, 1.98, 2.98, 1.7, PALETTE.glowTeal);
  mouthsLeft(kit, 2, 3);
  // 仕分けの目印: 屋根の上の判定ゲート
  // 2026-12-17: 屋根から 5cm 浮いていた → 屋根の上に載せる
  kit.box(PALETTE.frame, 0.9, 0.3, 0.12, 0.3, 1.65, -0.8);
  kit.box(PALETTE.frameLight, 0.08, 0.3, 0.7, -0.11, 1.65, -0.45);
  kit.box(PALETTE.frameLight, 0.08, 0.3, 0.7, 0.71, 1.65, -0.45);
  kit.build(root);
  const lamp = glow(scene, 'storage_filter_lamp', '#63e3d1');
  glowBox(scene, lamp, 0.6, 0.05, 0.03, 0.3, 1.8, -0.87, root);
  const setFill = fillGauge(scene, 'storage_filter', root, 0.85, 0.25, 0, 1.05);
  return { root, animate(dt, state) { setFill(state.fillRatio ?? 0); } };
}

/** コンテナ（1×2）。波板の側面・観音扉・四隅の金具 */
export function buildContainerModel(scene) {
  const root = new TransformNode('container_root', scene);
  const kit = new ModelKit(scene, 'container');
  const w = 0.92;
  const d = 1.92;
  const h = 0.9;
  kit.box(PALETTE.rubber, w - 0.1, 0.06, d - 0.1, 0, 0, 0);
  kit.box(PALETTE.orange, w - 0.06, h - 0.12, d - 0.06, 0, 0.06, 0);
  // 波板（側面の縦の凹凸）
  for (let i = 0; i < 9; i += 1) {
    const z = -d / 2 + 0.16 + (i * (d - 0.32)) / 8;
    for (const sx of [-1, 1]) kit.box('#c9541f', 0.03, h - 0.24, 0.07, sx * (w / 2 - 0.02), 0.12, z);
  }
  // 屋根の縁
  kit.box('#c9541f', w - 0.04, 0.05, d - 0.04, 0, h - 0.06, 0);
  // 四隅の金具
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) for (const y of [0.02, h - 0.12]) {
    kit.box(PALETTE.frame, 0.1, 0.1, 0.1, sx * (w / 2 - 0.03), y, sz * (d / 2 - 0.03));
  }
  // 正面の観音扉と閂
  // 2026-12-17: 扉の合わせ目・閂・後ろの札が本体の面から 3cm 浮いていた → 本体の面に付ける
  kit.box(PALETTE.frame, 0.02, h - 0.2, 0.02, 0, 0.1, -d / 2 + 0.02);
  for (const sx of [-0.22, -0.1, 0.1, 0.22]) kit.box(PALETTE.steel, 0.025, h - 0.26, 0.03, sx, 0.13, -d / 2 + 0.02);
  kit.box(PALETTE.panel, 0.34, 0.12, 0.02, 0, h - 0.3, d / 2 - 0.02);
  kit.build(root);
  const setFill = fillGauge(scene, 'container', root, w / 2 - 0.005, 0.15, 0.55, 0.55); // 2026-12-17: 波板から 1.5cm 浮いていた
  return { root, animate(dt, state) { setFill(state.fillRatio ?? 0); } };
}

export const STORAGE_MODEL_FACTORIES = {
  storage_small: buildSmallStorageModel,
  storage: buildStorageModel,
  storage_large: buildLargeStorageModel,
  storage_filter: buildFilterStorageModel,
  container: buildContainerModel,
  death_crate: buildDeathCrateModel,
  challenge_box: buildChallengeBoxModel,
};
