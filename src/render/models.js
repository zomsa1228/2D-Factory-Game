/**
 * models.js
 * 固有モデル（仕様5-3）: プレイヤー・設備・Hub・シャトル・鉱床・木・岩・草。
 * すべてオリジナルのローポリ形状。modelKit.js の部品を組み合わせ、頂点カラーで塗る。
 *
 * デザイン方針（仕様6-3）
 * - 設備: 無骨・重厚・機能的。生成りの外装パネル＋ガンメタルの骨組み＋黄色の警告帯。
 *         遠目には形（シルエット）と色で種類が分かり、近づくと配管・手すり・換気口・ランプが見える。
 * - キャラクター: 主人公は hero/ のアニメ調モデル（buildPlayerModel = buildHeroModel）。
 *
 * モデルの規格（仮。仕様27で未確定）
 * - ルートは占有範囲の中心・地面の高さ。回転0のとき正面は南（-Z）。1ブロック = 1.0。
 * - 戻り値は { root, animate(deltaSeconds, state) }。animate は描画だけの動き。
 */
import { ModelKit, paint } from './modelKit.js';
import { buildBiomassBurnerModel } from './powerModels.js';
import { buildSiteModel } from './siteModels.js';
import NATURE_MODELS from '../../assets/site/natureModelData.js';

const { TransformNode, MeshBuilder, Color3, StandardMaterial } = BABYLON;

/** 共通パレット（仮） */
export const PALETTE = {
  panel: '#ddd7c9', // 外装パネル（生成り）
  panelShade: '#b8b2a4',
  frame: '#3a3f47', // 骨組み（ガンメタル）
  frameLight: '#59616b',
  steel: '#7f878f',
  rubber: '#24262b',
  yellow: '#f2b233',
  orange: '#e3622c',
  concrete: '#a49e92',
  concreteDark: '#857f74',
  copperPipe: '#b9733f',
  glowTeal: '#63e3d1',
  glowOrange: '#ff8a2e',
  lampRed: '#ff4a3a',
  suit: '#f07a32',
  suitDark: '#b8521f',
  helmet: '#f4f0e6',
  visor: '#2a3440',
  leafA: '#5d8650',
  leafB: '#4d7444',
  leafC: '#7a9152',
  pine: '#3f6a4c',
  pineDark: '#30543f',
  trunk: '#6d4a33',
  rock: '#8b877f',
  rockDark: '#6a665f',
  moss: '#7a9a4a',
  oreRock: '#4d4842',
  ore: '#b8683f',
  oreBright: '#e0a06a',
};

/** 発光マテリアル（共有） */
const glowCache = new WeakMap();
function glowMaterial(scene, hex) {
  if (!glowCache.has(scene)) glowCache.set(scene, new Map());
  const cache = glowCache.get(scene);
  if (cache.has(hex)) return cache.get(hex);
  const material = new StandardMaterial(`glow_${hex}`, scene);
  const color = Color3.FromHexString(hex);
  material.diffuseColor = color.scale(0.3);
  material.emissiveColor = color;
  material.specularColor = Color3.Black();
  material.disableLighting = true;
  cache.set(hex, material);
  return material;
}

/** 明るさを後から変えられる発光部品（ランプ・炉口） */
function dynamicGlow(scene, name, hex) {
  const material = new StandardMaterial(name, scene);
  material.diffuseColor = Color3.Black();
  material.specularColor = Color3.Black();
  material.emissiveColor = Color3.FromHexString(hex);
  material.disableLighting = true;
  return material;
}

function glowBox(scene, material, width, height, depth, x, y, z, parent) {
  const mesh = MeshBuilder.CreateBox('glow', { width, height, depth }, scene);
  mesh.material = material;
  mesh.position.set(x, y + height / 2, z);
  mesh.parent = parent;
  mesh.metadata = { ...(mesh.metadata ?? {}), noShadow: true }; // 光る面は薄いので影に入れない（影の描き込みを減らす）
  return mesh;
}

/** 設備共通の土台: 45°に面取りした2段のコンクリート床＋四隅の区画マーク */
function foundation(kit, width, depth) {
  kit.chamferBox(PALETTE.concreteDark, width, 0.08, depth, 0.22, 0, 0, 0);
  kit.chamferBox(PALETTE.concrete, width - 0.12, 0.06, depth - 0.12, 0.18, 0, 0.08, 0);
  // 四隅のL字の区画線（床の塗装）
  const mark = '#d9a536';
  const insetX = width / 2 - 0.2;
  const insetZ = depth / 2 - 0.2;
  for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
    kit.box(mark, 0.28, 0.012, 0.05, sx * (insetX - 0.1), 0.14, sz * insetZ);
    kit.box(mark, 0.05, 0.012, 0.28, sx * insetX, 0.14, sz * (insetZ - 0.1));
  }
}

/**
 * 発光する細いアクセントライン（「線」のモチーフ。控えめに使う）
 * axis 方向に length の線を置く。y は線の中心の高さ
 */
const ACCENT = '#7fd6ff';
function accentLine(scene, parent, length, x, y, z, axis = 'x', hex = ACCENT, thickness = 0.035) {
  const width = axis === 'x' ? length : thickness;
  const depth = axis === 'z' ? length : thickness;
  const height = axis === 'y' ? length : thickness;
  const mesh = MeshBuilder.CreateBox('accent', { width, height, depth }, scene);
  mesh.material = glowMaterial(scene, hex);
  mesh.position.set(x, y, z);
  mesh.parent = parent;
  mesh.metadata = { noShadow: true };
  return mesh;
}

/* ================================================================== */
/* プレイヤーキャラクター                                               */
/* ================================================================== */
/*
 * 主人公は hero/ にまとめた（2026-11-28 作り直し）。skills/anime-character の造形手順
 * （パラメトリックな頭部・毛束の髪・断面ロフトの体と衣装・アニメ塗りと輪郭線）と、
 * skills/anime-3d-motion の動き（キーポーズ・接地/沈み/通過/伸び上がり・溜めと打ち込み・ばねの揺れ物）。
 */
export { buildHeroModel as buildPlayerModel } from './hero/heroGlb.js';

/* ================================================================== */
/* 採掘機 Mk.1（2×2）                                                   */
/* ================================================================== */
export function buildMinerModel(scene) {
  const root = new TransformNode('miner_root', scene);
  const kit = new ModelKit(scene, 'miner');
  foundation(kit, 1.96, 1.96);

  // 鉱床をまたぐ4本脚の架台
  for (const [x, z] of [[-0.72, -0.72], [0.72, -0.72], [-0.72, 0.72], [0.72, 0.72]]) {
    kit.box(PALETTE.frame, 0.2, 1.25, 0.2, x, 0.14, z);
    kit.box(PALETTE.frameLight, 0.3, 0.1, 0.3, x, 0.14, z); // 脚の足元
  }
  kit.box(PALETTE.frame, 1.6, 0.12, 0.14, 0, 0.75, -0.72); // 補強の梁
  kit.box(PALETTE.frame, 1.6, 0.12, 0.14, 0, 0.75, 0.72);
  // 上部の作業床
  kit.box(PALETTE.frame, 1.78, 0.12, 1.78, 0, 1.38, 0);
  kit.hazardStripe(1.78, 0.08, 0.06, 0, 1.4, -0.9, 'x', 8);
  kit.railing(PALETTE.yellow, 1.7, 0, 1.5, 0.84, 'x', 4);
  kit.railing(PALETTE.yellow, 1.6, 0.84, 1.5, 0, 'z', 3);
  // 駆動部の外装
  kit.chamferBox(PALETTE.panel, 1.0, 0.75, 1.0, 0.2, -0.15, 1.5, -0.05);
  kit.chamferBox(PALETTE.panelShade, 1.06, 0.1, 1.06, 0.22, -0.15, 1.5, -0.05);
  kit.chamferBox(PALETTE.orange, 1.04, 0.12, 1.04, 0.21, -0.15, 2.1, -0.05);
  kit.vent(PALETTE.frame, 0.6, 0.3, -0.15, 1.65, -0.57, 3);
  kit.cylinder(PALETTE.frameLight, 0.35, 0.55, 0.45, -0.15, 2.22, -0.05, { tessellation: 8 }); // モーター
  kit.cylinder(PALETTE.panel, 0.08, 0.6, 0.6, -0.15, 2.57, -0.05, { tessellation: 8 });
  // 排気筒
  kit.cylinder(PALETTE.frame, 0.7, 0.16, 0.14, 0.55, 1.5, 0.45, { tessellation: 6 });
  kit.cylinder(PALETTE.rubber, 0.08, 0.2, 0.2, 0.55, 2.2, 0.45, { tessellation: 6 });
  // 鉱石を運ぶ配管と正面の排出口
  // 2026-12-17: 横向きで宙に浮いていた → 排出口の上から作業床の下まで立ち上げる
  kit.cylinder(PALETTE.steel, 0.79, 0.16, 0.16, 0.45, 0.59, -0.8, { tessellation: 6 });
  kit.box(PALETTE.panel, 0.6, 0.45, 0.42, 0.45, 0.14, -0.95);
  kit.hazardStripe(0.6, 0.08, 0.44, 0.45, 0.59, -0.95, 'x', 4);
  kit.box(PALETTE.rubber, 0.4, 0.2, 0.05, 0.45, 0.22, -1.17);
  kit.build(root);

  // ドリル（回転）
  const drill = new TransformNode('miner_drill', scene);
  drill.parent = root;
  drill.position.set(-0.15, 0, -0.05);
  const drillKit = new ModelKit(scene, 'miner_drill_mesh');
  drillKit.cylinder(PALETTE.steel, 1.0, 0.18, 0.18, 0, 0.45, 0, { tessellation: 6 });
  drillKit.cylinder(PALETTE.yellow, 0.5, 0.06, 0.5, 0, 0.05, 0, { tessellation: 6 });
  drillKit.box(PALETTE.rubber, 0.62, 0.08, 0.1, 0, 0.35, 0);
  drillKit.box(PALETTE.rubber, 0.1, 0.08, 0.62, 0, 0.25, 0);
  drillKit.build(drill);

  accentLine(scene, root, 0.6, -0.15, 1.95, -0.565, 'x');
  accentLine(scene, root, 0.35, 0.36, 1.78, -0.55, 'y');
  // 回転灯
  const lamp = dynamicGlow(scene, 'miner_lamp', PALETTE.glowOrange);
  glowBox(scene, lamp, 0.14, 0.14, 0.14, 0.22, 2.22, -0.42, root); // 2026-12-17: 宙に浮いていた → 外装の屋根の上

  let time = 0;
  return {
    root,
    animate(deltaSeconds, state) {
      time += deltaSeconds;
      if (state.running) {
        drill.rotation.y += deltaSeconds * 9;
        drill.position.y = Math.sin(time * 14) * 0.02;
        lamp.emissiveColor.set(1, 0.55 + Math.sin(time * 8) * 0.3, 0.15);
      } else {
        lamp.emissiveColor.set(0.25, 0.12, 0.05);
      }
    },
  };
}

/* ================================================================== */
/* 製錬炉（2×2）                                                        */
/* ================================================================== */
export function buildSmelterModel(scene) {
  const root = new TransformNode('smelter_root', scene);
  const kit = new ModelKit(scene, 'smelter');
  foundation(kit, 1.96, 1.96);

  // 炉の下部（耐火の八角胴）
  kit.cylinder(PALETTE.frame, 0.9, 1.5, 1.45, 0, 0.14, 0.05, { tessellation: 8 });
  kit.cylinder(PALETTE.frameLight, 0.1, 1.56, 1.56, 0, 1.0, 0.05, { tessellation: 8 });
  // 上部の外装
  kit.cylinder(PALETTE.panel, 0.55, 1.3, 1.0, 0, 1.1, 0.05, { tessellation: 8 });
  kit.cylinder(PALETTE.orange, 0.1, 1.04, 1.04, 0, 1.6, 0.05, { tessellation: 8 });
  // 投入ホッパー（逆円錐）
  kit.cylinder(PALETTE.steel, 0.4, 0.3, 0.8, 0, 1.7, 0.05, { tessellation: 6 });
  kit.cylinder(PALETTE.frame, 0.06, 0.84, 0.84, 0, 2.1, 0.05, { tessellation: 6 });
  // 煙突
  kit.cylinder(PALETTE.panelShade, 1.6, 0.36, 0.32, 0.6, 0.9, 0.55, { tessellation: 8 });
  kit.cylinder(PALETTE.rubber, 0.12, 0.4, 0.4, 0.6, 2.5, 0.55, { tessellation: 8 });
  kit.cylinder(PALETTE.orange, 0.08, 0.38, 0.38, 0.6, 1.8, 0.55, { tessellation: 8 });
  kit.cylinder(PALETTE.orange, 0.08, 0.38, 0.38, 0.6, 2.15, 0.55, { tessellation: 8 });
  // 炉口の枠（正面）
  kit.box(PALETTE.frame, 0.8, 0.7, 0.2, 0, 0.14, -0.7);
  kit.hazardStripe(0.8, 0.1, 0.22, 0, 0.84, -0.7, 'x', 5);
  // 側面の配管（エルボつき）
  kit.pipe(PALETTE.copperPipe, 0.9, 0.14, -0.85, 0.55, 0.1, 'z');
  kit.cylinder(PALETTE.copperPipe, 0.8, 0.14, 0.14, -0.85, 0.55, 0.55, { tessellation: 6 });
  kit.pipe(PALETTE.copperPipe, 0.35, 0.14, -0.7, 1.35, 0.55, 'x');
  kit.box(PALETTE.frameLight, 0.2, 0.2, 0.2, -0.85, 0.45, -0.35);
  // 制御盤
  kit.box(PALETTE.panel, 0.38, 0.6, 0.28, 0.72, 0.14, -0.55);
  kit.box(PALETTE.frame, 0.3, 0.2, 0.03, 0.72, 0.48, -0.7);
  kit.build(root);

  accentLine(scene, root, 0.5, -0.49, 1.35, -0.45, 'y', ACCENT, 0.03).rotation.y = Math.PI / 4;
  accentLine(scene, root, 0.5, 0.49, 1.35, -0.45, 'y', ACCENT, 0.03).rotation.y = Math.PI / 4;
  // 炉口の火（明るさが変わる）
  const fire = dynamicGlow(scene, 'smelter_fire', '#3a1408');
  glowBox(scene, fire, 0.55, 0.42, 0.05, 0, 0.22, -0.81, root);
  glowBox(scene, glowMaterial(scene, PALETTE.glowTeal), 0.24, 0.12, 0.02, 0.72, 0.52, -0.715, root);

  // 煙（小さな多面体を上昇させる、ローポリの煙）。1.0.0 段階6: 精錬炉ごとのメッシュをやめ、
  // 全部の精錬炉の煙を1つの thin instance（puffField）にまとめて描く（1台3個）
  const field = puffField(scene);
  const puffCount = 3;
  const puffs = [];
  for (let i = 0; i < puffCount; i += 1) puffs.push({ age: i / puffCount });

  let flicker = 0;
  return {
    root,
    animate(deltaSeconds, state) {
      flicker += deltaSeconds * 10;
      const target = state.running ? 0.85 + Math.sin(flicker) * 0.12 : 0.12;
      const current = fire.emissiveColor.r + (target - fire.emissiveColor.r) * Math.min(1, deltaSeconds * 5);
      fire.emissiveColor.set(current, current * 0.42, current * 0.1);

      const world = state.running ? root.getWorldMatrix() : null;
      for (const puff of puffs) {
        puff.age += deltaSeconds * 0.45;
        if (puff.age >= 1) puff.age -= 1;
        if (!world) continue;
        const t = puff.age;
        field.push(world, 0.6 + Math.sin(t * 6 + flicker * 0.05) * 0.1, 2.65 + t * 1.6, 0.55 + t * 0.3, 0.6 + t * 1.4 * (1 - t * 0.6), t * 3);
      }
    },
  };
}

/* ================================================================== */
/* 製作機（2×3）                                                        */
/* ================================================================== */
export function buildConstructorModel(scene) {
  const root = new TransformNode('constructor_root', scene);
  const kit = new ModelKit(scene, 'constructor');
  foundation(kit, 1.96, 2.96);

  // 作業台の本体
  kit.chamferBox(PALETTE.frame, 1.7, 0.5, 2.7, 0.25, 0, 0.14, 0);
  kit.chamferBox(PALETTE.panel, 1.78, 0.22, 2.5, 0.3, 0, 0.3, 0);
  kit.vent(PALETTE.frameLight, 0.9, 0.2, -0.2, 0.18, -1.36, 2);
  // ローラーの並んだ搬送面
  kit.box(PALETTE.rubber, 1.1, 0.06, 2.6, 0, 0.64, 0);
  for (let i = 0; i < 9; i += 1) {
    kit.pipe(PALETTE.steel, 1.0, 0.07, 0, 0.7, -1.15 + i * 0.29, 'x', { tessellation: 5 });
  }
  // 側面の手すりとケーブル管
  kit.railing(PALETTE.yellow, 2.5, -0.82, 0.64, 0, 'z', 4);
  kit.pipe(PALETTE.orange, 2.4, 0.1, 0.82, 0.55, 0, 'z');
  // 正面の警告帯
  kit.hazardStripe(1.7, 0.12, 0.08, 0, 0.14, -1.37, 'x', 8);
  // 後方の制御キャビン
  kit.chamferBox(PALETTE.panel, 1.2, 0.9, 0.6, 0.15, 0.15, 0.64, 1.1);
  kit.chamferBox(PALETTE.orange, 1.24, 0.1, 0.64, 0.16, 0.15, 1.54, 1.1);
  kit.box(PALETTE.frame, 0.4, 0.25, 0.4, -0.15, 1.64, 1.1);
  kit.cylinder(PALETTE.frame, 0.5, 0.05, 0.05, 0.5, 1.64, 1.25, { tessellation: 4 });
  kit.build(root);
  glowBox(scene, glowMaterial(scene, PALETTE.glowTeal), 0.7, 0.3, 0.03, 0.15, 1.05, 0.79, root);
  accentLine(scene, root, 2.3, -0.9, 0.42, -0.05, 'z');
  accentLine(scene, root, 2.3, 0.9, 0.42, -0.05, 'z');

  // 門型のプレス（往復する）
  const gantry = new TransformNode('constructor_gantry', scene);
  gantry.parent = root;
  const gantryKit = new ModelKit(scene, 'constructor_gantry_mesh');
  gantryKit.box(PALETTE.yellow, 0.16, 1.15, 0.3, -0.78, 0.64, 0);
  gantryKit.box(PALETTE.yellow, 0.16, 1.15, 0.3, 0.78, 0.64, 0);
  gantryKit.box(PALETTE.yellow, 1.72, 0.24, 0.36, 0, 1.75, 0);
  gantryKit.hazardStripe(1.72, 0.06, 0.37, 0, 1.73, 0, 'x', 8);
  gantryKit.box(PALETTE.frame, 0.5, 0.25, 0.4, 0, 1.55, 0);
  gantryKit.build(gantry);
  const press = new TransformNode('constructor_press', scene);
  press.parent = gantry;
  const pressKit = new ModelKit(scene, 'constructor_press_mesh');
  pressKit.cylinder(PALETTE.steel, 0.5, 0.1, 0.1, 0, 1.05, 0, { tessellation: 6 });
  pressKit.box(PALETTE.frame, 0.42, 0.18, 0.32, 0, 0.88, 0);
  pressKit.build(press);

  let phase = 0;
  return {
    root,
    animate(deltaSeconds, state) {
      if (!state.running) return;
      phase += deltaSeconds * 1.8;
      gantry.position.z = Math.sin(phase) * 0.85;
      press.position.y = -Math.max(0, Math.sin(phase * 5)) * 0.16;
    },
  };
}

/* ================================================================== */
/* Hub（5×5）とシャトル                                                 */
/* ================================================================== */
export function buildShuttleModel(scene) {
  const root = new TransformNode('shuttle_root', scene);
  const kit = new ModelKit(scene, 'shuttle');
  kit.cylinder(PALETTE.helmet, 1.0, 0.56, 0.6, 0, 0.15, 0, { tessellation: 8 });
  kit.cylinder(PALETTE.panelShade, 0.12, 0.62, 0.62, 0, 0.45, 0, { tessellation: 8 });
  kit.cylinder(PALETTE.orange, 0.55, 0.56, 0.05, 0, 1.15, 0, { tessellation: 8 });
  kit.box(PALETTE.visor, 0.2, 0.14, 0.06, 0, 0.85, -0.28);
  for (let i = 0; i < 4; i += 1) {
    const angle = (i / 4) * Math.PI * 2 + Math.PI / 4;
    kit.box(PALETTE.frame, 0.06, 0.5, 0.3, Math.cos(angle) * 0.33, 0.0, Math.sin(angle) * 0.33, { ry: -angle });
  }
  kit.cylinder(PALETTE.rubber, 0.18, 0.34, 0.44, 0, -0.03, 0, { tessellation: 8 });
  kit.build(root);

  const flame = MeshBuilder.CreateCylinder('shuttle_flame', { height: 0.9, diameterTop: 0.38, diameterBottom: 0, tessellation: 6 }, scene);
  flame.convertToFlatShadedMesh();
  flame.material = glowMaterial(scene, '#ffb040');
  flame.position.y = -0.5;
  flame.parent = root;
  flame.isVisible = false;
  flame.metadata = { noShadow: true };
  return { root, flameMesh: flame };
}

/**
 * 拠点端末（5×5、2026-12-16 ユーザー決定「既存Hubモデルはロケットを外して拠点端末にする」）。
 * Hub の建物（基礎・本棟・増築・アンテナ・正面の端末）から、発射台・ロケット・倉庫・発電所を外した形
 */
export function buildBaseTerminalModel(scene) {
  const root = new TransformNode('base_terminal_root', scene);
  const kit = new ModelKit(scene, 'base_terminal');
  kit.box(PALETTE.concreteDark, 4.96, 0.2, 4.96, 0, 0, 0);
  kit.box(PALETTE.concrete, 4.8, 0.12, 4.8, 0, 0.2, 0);
  kit.hazardStripe(4.8, 0.03, 0.14, 0, 0.32, -2.33, 'x', 16);
  kit.hazardStripe(4.8, 0.03, 0.14, 0, 0.32, 2.33, 'x', 16);
  kit.hazardStripe(4.5, 0.03, 0.14, -2.33, 0.32, 0, 'z', 15);
  kit.hazardStripe(4.5, 0.03, 0.14, 2.33, 0.32, 0, 'z', 15);
  kit.box(PALETTE.concrete, 1.2, 0.11, 0.25, 0.4, 0, -2.6);
  // 本棟の1階と2階
  kit.box(PALETTE.frame, 3.9, 0.25, 1.7, 0.1, 0.32, 1.35);
  kit.chamferBox(PALETTE.panel, 3.7, 1.3, 1.5, 0.3, 0.1, 0.57, 1.4);
  kit.vent(PALETTE.frameLight, 1.0, 0.5, 1.2, 0.7, 0.63, 4);
  kit.box(PALETTE.frame, 3.72, 0.35, 0.05, 0.1, 1.2, 0.64);
  kit.chamferBox(PALETTE.panel, 2.2, 0.8, 1.2, 0.25, -0.45, 1.87, 1.5);
  kit.chamferBox(PALETTE.orange, 2.26, 0.12, 1.26, 0.26, -0.45, 2.67, 1.5);
  kit.box(PALETTE.steel, 0.5, 0.3, 0.5, 1.2, 1.87, 1.6);
  kit.box(PALETTE.steel, 0.5, 0.3, 0.5, 1.2, 1.87, 1.0);
  // アンテナ柱
  kit.cylinder(PALETTE.frame, 1.3, 0.08, 0.06, -1.3, 2.67, 1.8, { tessellation: 4 });
  kit.box(PALETTE.frame, 0.5, 0.04, 0.04, -1.3, 3.5, 1.8);
  kit.cylinder(PALETTE.frameLight, 0.25, 0.3, 0.3, 0.3, 2.67, 1.6, { tessellation: 6 });
  // 前庭の植え込み（ロケットの発射台の代わり）と、正面の端末
  kit.box(PALETTE.frame, 1.8, 0.14, 1.6, -1.3, 0.32, -0.9);
  kit.box('#5f7f45', 1.6, 0.1, 1.4, -1.3, 0.46, -0.9);
  kit.box(PALETTE.frame, 0.95, 0.16, 0.6, 0.4, 0.32, -1.9);
  kit.chamferBox(PALETTE.panel, 0.85, 0.95, 0.45, 0.12, 0.4, 0.48, -1.85);
  kit.chamferBox(PALETTE.orange, 0.88, 0.12, 0.48, 0.13, 0.4, 1.43, -1.85);
  kit.hazardStripe(0.85, 0.08, 0.47, 0.4, 0.48, -1.85, 'x', 5);
  kit.build(root);
  const teal = glowMaterial(scene, PALETTE.glowTeal);
  glowBox(scene, teal, 0.6, 0.3, 0.03, 0.4, 1.0, -2.09, root);
  glowBox(scene, teal, 3.4, 0.22, 0.03, 0.1, 1.26, 0.62, root);
  accentLine(scene, root, 4.4, 0, 0.36, -2.2, 'x');
  const beacon = dynamicGlow(scene, 'base_terminal_beacon', PALETTE.glowTeal);
  glowBox(scene, beacon, 0.12, 0.12, 0.12, -1.3, 3.97, 1.8, root);
  const radar = new TransformNode('base_terminal_radar', scene);
  radar.parent = root;
  radar.position.set(0.3, 2.92, 1.6);
  radar.metadata = { animated: true };
  const radarKit = new ModelKit(scene, 'base_terminal_radar_mesh');
  radarKit.box(PALETTE.panel, 0.9, 0.35, 0.08, 0, 0.05, 0, { rx: -0.35 });
  radarKit.box(PALETTE.frame, 0.08, 0.3, 0.08, 0, 0, 0.1);
  radarKit.build(radar);
  let time = 0;
  return {
    root,
    animate(dt) {
      time += dt;
      radar.rotation.y += dt * 0.8;
      const pulse = 0.55 + 0.45 * Math.max(0, Math.sin(time * 2));
      beacon.emissiveColor.set(0.39 * pulse, 0.89 * pulse, 0.82 * pulse);
    },
  };
}

/**
 * 脱出ポッド（3×3、2026-12-17 ユーザー「最初の着陸は単なる脱出ポッドでいい。壊すとHub素材になる」）。
 * 新しいワールドの始まりに主人公を乗せて降りてくる。焦げた耐熱シールドの上に円すい台の船体、正面（-Z）にハッチ。
 * opened = ハッチが下へ倒れて地面までの坂になった形（着地後に置かれる設備はこの形）。
 * 着陸シーン（landingScene.js）も同じ形を使い、hatch を動かす
 */
export const POD_HATCH = { y: 0.42, z: -1.16, closed: 0.34, open: -2.12 };
export function buildEscapePodModel(scene, { opened = true, name = 'escape_pod' } = {}) {
  const root = new TransformNode(`${name}_root`, scene);
  const kit = new ModelKit(scene, name);
  // 耐熱シールド（大気圏で焦げた底）と、船体との継ぎ目
  kit.cylinder('#2b2724', 0.3, 2.5, 2.62, 0, 0, 0, { tessellation: 12 });
  kit.cylinder(PALETTE.frame, 0.12, 2.64, 2.6, 0, 0.3, 0, { tessellation: 12 });
  kit.hazardStripe(1.3, 0.1, 0.06, 0, 0.12, -1.28, 'x', 6);
  // 船体（下が太い円すい台）と、オレンジの帯
  kit.cylinder(PALETTE.helmet, 1.5, 2.45, 1.4, 0, 0.42, 0, { tessellation: 12 });
  kit.cylinder(PALETTE.orange, 0.24, 2.04, 1.88, 0, 1.06, 0, { tessellation: 12 });
  kit.cylinder(PALETTE.frame, 0.06, 1.5, 1.48, 0, 1.86, 0, { tessellation: 12 });
  // 屋根とパラシュートの収納筒、アンテナ
  kit.cylinder(PALETTE.panelShade, 0.26, 1.4, 1.08, 0, 1.92, 0, { tessellation: 12 });
  kit.cylinder(PALETTE.orange, 0.22, 0.86, 0.74, 0, 2.18, 0, { tessellation: 10 });
  kit.box(PALETTE.frame, 0.05, 0.62, 0.05, 0.34, 2.2, 0.32);
  // 横の小窓（左右）と、側面の取っ手
  kit.box(PALETTE.visor, 0.07, 0.3, 0.42, 0.93, 1.3, 0, { rz: 0.34 });
  kit.box(PALETTE.visor, 0.07, 0.3, 0.42, -0.93, 1.3, 0, { rz: -0.34 });
  kit.box(PALETTE.frameLight, 0.5, 0.06, 0.06, 0, 1.5, 0.92);
  // 開いたハッチの奥（暗い入口）
  kit.box('#15171b', 0.74, 0.86, 0.05, 0, POD_HATCH.y + 0.04, POD_HATCH.z + 0.06, { rx: POD_HATCH.closed });
  kit.build(root);
  // ハッチ（下の辺が蝶番。閉じると船体の斜面に沿い、開くと下へ倒れて地面までの坂になる）
  const hatch = new TransformNode(`${name}_hatch`, scene);
  hatch.parent = root;
  hatch.position.set(0, POD_HATCH.y, POD_HATCH.z);
  hatch.rotation.x = opened ? POD_HATCH.open : POD_HATCH.closed;
  const hatchKit = new ModelKit(scene, `${name}_hatch_mesh`);
  hatchKit.box(PALETTE.panel, 0.84, 0.8, 0.08, 0, 0, -0.04);
  hatchKit.hazardStripe(0.84, 0.08, 0.1, 0, 0.68, -0.04, 'x', 4);
  hatchKit.box(PALETTE.frameLight, 0.06, 0.06, 0.3, 0, 0.4, -0.1);
  hatchKit.build(hatch);
  return { root, hatch };
}

export function buildHubModel(scene) {
  const root = new TransformNode('hub_root', scene);
  const kit = new ModelKit(scene, 'hub');
  // 1.0.0 段階7b（仕様5.2「Hub はチュートリアルで徐々にデカくなる」）: 区画ごとに節を分け、育ち具合（growth 0〜3）で出す。
  // 0=最初（基礎・本棟の1階・発射台・納品端末）、1=発電所（0-1 の後）、2=本棟の増築と窓（0-4 の後）、3=通信アンテナとレーダー（チュートリアル終了）。
  // 節は metadata.animated にして、まとめ描き・位置の固定から外す（出し入れ・出てくる動きのため）
  const section = (name, x, y, z) => {
    const node = new TransformNode(`hub_sec_${name}`, scene);
    node.parent = root;
    node.position.set(x, y, z);
    node.metadata = { animated: true, hubSection: name };
    return node;
  };

  // 基礎スラブ（2段）と縁の警告帯
  kit.box(PALETTE.concreteDark, 4.96, 0.2, 4.96, 0, 0, 0);
  kit.box(PALETTE.concrete, 4.8, 0.12, 4.8, 0, 0.2, 0);
  kit.hazardStripe(4.8, 0.03, 0.14, 0, 0.32, -2.33, 'x', 16);
  kit.hazardStripe(4.8, 0.03, 0.14, 0, 0.32, 2.33, 'x', 16);
  kit.hazardStripe(4.5, 0.03, 0.14, -2.33, 0.32, 0, 'z', 15);
  kit.hazardStripe(4.5, 0.03, 0.14, 2.33, 0.32, 0, 'z', 15);
  // 正面の階段
  kit.box(PALETTE.concrete, 1.2, 0.11, 0.25, 0.4, 0, -2.6);

  // 本棟（後方）の1階
  kit.box(PALETTE.frame, 3.9, 0.25, 1.7, 0.1, 0.32, 1.35);
  kit.chamferBox(PALETTE.panel, 3.7, 1.3, 1.5, 0.3, 0.1, 0.57, 1.4);
  kit.vent(PALETTE.frameLight, 1.0, 0.5, 1.2, 0.7, 0.63, 4);

  // 発射台（左前）: 円形パッドと鉄塔
  kit.cylinder(PALETTE.rubber, 0.12, 1.7, 1.7, -1.3, 0.32, -0.75, { tessellation: 8 });
  kit.cylinder(PALETTE.yellow, 0.02, 1.2, 1.2, -1.3, 0.44, -0.75, { tessellation: 8 });
  kit.cylinder(PALETTE.rubber, 0.03, 1.0, 1.0, -1.3, 0.445, -0.75, { tessellation: 8 });
  for (let level = 0; level < 4; level += 1) {
    // 2026-12-17: 柱の間の宙に浮いていた横木 → 外側と内側の柱どうしを渡す
    for (const x of [-2.25, -1.95]) kit.box(PALETTE.orange, 0.06, 0.06, 0.5, x, 0.6 + level * 0.55, -0.75);
  }
  kit.box(PALETTE.frame, 0.1, 2.4, 0.1, -2.25, 0.32, -0.95);
  kit.box(PALETTE.frame, 0.1, 2.4, 0.1, -2.25, 0.32, -0.55);
  kit.box(PALETTE.frame, 0.1, 2.4, 0.1, -1.95, 0.32, -0.95);
  kit.box(PALETTE.frame, 0.1, 2.4, 0.1, -1.95, 0.32, -0.55);
  kit.box(PALETTE.orange, 0.45, 0.1, 0.55, -2.1, 2.72, -0.75);

  // 発電所の置き場（右前）: 区画が来るまでは黄色い枠の空き地
  kit.box(PALETTE.yellow, 1.2, 0.015, 0.06, 1.65, 0.32, -1.32);
  kit.box(PALETTE.yellow, 1.2, 0.015, 0.06, 1.65, 0.32, -0.18);
  kit.box(PALETTE.yellow, 0.06, 0.015, 1.2, 1.08, 0.32, -0.75);
  kit.box(PALETTE.yellow, 0.06, 0.015, 1.2, 2.22, 0.32, -0.75);

  // 納品端末（正面中央）
  kit.box(PALETTE.frame, 0.95, 0.16, 0.6, 0.4, 0.32, -1.9);
  kit.chamferBox(PALETTE.panel, 0.85, 0.95, 0.45, 0.12, 0.4, 0.48, -1.85);
  kit.chamferBox(PALETTE.orange, 0.88, 0.12, 0.48, 0.13, 0.4, 1.43, -1.85);
  kit.box(PALETTE.frame, 0.6, 0.08, 0.16, 0.4, 0.82, -2.1); // 投入口
  kit.hazardStripe(0.85, 0.08, 0.47, 0.4, 0.48, -1.85, 'x', 5);
  kit.build(root);

  const teal = glowMaterial(scene, PALETTE.glowTeal);
  glowBox(scene, teal, 0.6, 0.3, 0.03, 0.4, 1.0, -2.09, root); // 端末の画面
  accentLine(scene, root, 4.4, 0, 0.36, -2.2, 'x'); // 基礎の縁の光の線

  // ---- 区画2: 本棟の増築（2階・窓帯・屋上設備）。基準点は本棟の屋上 ----
  const upper = section('upper', 0.1, 1.87, 1.4);
  const upperKit = new ModelKit(scene, 'hub_upper');
  upperKit.box(PALETTE.frame, 3.72, 0.35, 0.05, 0, 1.2 - 1.87, 0.64 - 1.4); // 窓帯の枠
  upperKit.chamferBox(PALETTE.panel, 2.2, 0.8, 1.2, 0.25, -0.55, 0, 0.1);
  upperKit.chamferBox(PALETTE.orange, 2.26, 0.12, 1.26, 0.26, -0.55, 0.8, 0.1);
  upperKit.box(PALETTE.steel, 0.5, 0.3, 0.5, 1.1, 0, 0.2);
  upperKit.box(PALETTE.steel, 0.5, 0.3, 0.5, 1.1, 0, -0.4);
  upperKit.build(upper);
  glowBox(scene, teal, 3.4, 0.22, 0.03, 0, 1.26 - 1.87, 0.62 - 1.4, upper); // 本棟の窓帯
  accentLine(scene, upper, 3.2, 0, 1.82 - 1.87, 0.64 - 1.4, 'x');

  // ---- 区画3: 通信アンテナとレーダー（チュートリアル終了で届く） ----
  const antenna = section('antenna', -0.5, 2.67, 1.7);
  const antennaKit = new ModelKit(scene, 'hub_antenna');
  antennaKit.cylinder(PALETTE.frame, 1.3, 0.08, 0.06, -0.8, 0, 0.1, { tessellation: 4 }); // アンテナ柱
  antennaKit.box(PALETTE.frame, 0.5, 0.04, 0.04, -0.8, 0.83, 0.1);
  antennaKit.cylinder(PALETTE.frameLight, 0.25, 0.3, 0.3, 0.8, 0, -0.1, { tessellation: 6 }); // レーダー台
  antennaKit.build(antenna);
  accentLine(scene, antenna, 1.0, -1.7, 0.85 - 2.67, 1.4 - 1.7, 'y');
  const beacon = dynamicGlow(scene, 'hub_beacon', PALETTE.lampRed);
  glowBox(scene, beacon, 0.12, 0.12, 0.12, -0.8, 1.3, 0.1, antenna);
  // 回るレーダー皿
  const radar = new TransformNode('hub_radar', scene);
  radar.parent = antenna;
  radar.position.set(0.8, 0.25, -0.1);
  const radarKit = new ModelKit(scene, 'hub_radar_mesh');
  radarKit.box(PALETTE.panel, 0.9, 0.35, 0.08, 0, 0.05, 0, { rx: -0.35 });
  radarKit.box(PALETTE.frame, 0.08, 0.3, 0.08, 0, 0, 0.1);
  radarKit.build(radar);

  // ---- 区画1: 内蔵発電所 = バイオマス発電機（同じ見た目・同じ火の演出）と本棟への送電管 ----
  const power = section('power', 1.65, 0.32, -0.75);
  const pipeKit = new ModelKit(scene, 'hub_power_pipe');
  pipeKit.pipe(PALETTE.copperPipe, 0.6, 0.1, 0, 0.75 - 0.32, -0.05 + 0.75, 'z');
  pipeKit.build(power);
  const burner = buildBiomassBurnerModel(scene);
  burner.root.parent = power;
  burner.root.scaling.setAll(0.7);

  const sections = { power, upper, antenna };
  const sectionNeed = { power: 1, upper: 2, antenna: 3 };
  let shownGrowth = null; // 今見せている育ち具合（null=まだ決めていない）
  const pops = new Map(); // 区画 → 出てくる動きの経過秒

  const pad = { x: -1.3, y: 0.505, z: -0.75 }; // 2026-12-17: 発射台から 11cm 浮いていた → 噴射口が台に乗る高さ
  const launch = buildLaunchSite(scene, root, pad, { x: -1.3, y: 0.32, z: -2.05 });
  const { shuttle, emitSmokeAt } = launch;

  let time = 0;
  return {
    root,
    shuttle,
    /**
     * シャトル演出。launchStage: 打ち上げの段（alarm〜liftoff）。shuttleProgress: 0〜1 の往復（null=発射台）。
     * 往路は轟音でゆっくり上昇しつつ加速、復路は最後の数秒でスラスターを噴かしながら静かに降りて着陸する。
     */
    animate(deltaSeconds, state) {
      time += deltaSeconds;
      radar.rotation.y += deltaSeconds * 0.8;
      const stage = state.launchStage;
      const alarming = stage && ['alarm', 'close', 'convey', 'lock', 'liftoff'].includes(stage.id);
      beacon.emissiveColor.set(Math.sin(time * (alarming ? 14 : 3)) > 0 ? 1 : 0.25, 0.2, 0.15);
      burner.animate(deltaSeconds, { generating: state.generating ?? 0 });

      // 育ち具合（仕様5.2）: 増えた区画は、煙を出しながら少し弾んで出てくる。最初の1回（読み込み）はそのまま出す
      const growth = state.growth ?? 3;
      if (growth !== shownGrowth) {
        for (const [name, node] of Object.entries(sections)) {
          const show = growth >= sectionNeed[name];
          const wasShown = shownGrowth !== null && shownGrowth >= sectionNeed[name];
          node.setEnabled(show);
          if (show && !wasShown && shownGrowth !== null) {
            pops.set(name, 0);
            for (let i = 0; i < 6; i += 1) emitSmokeAt(node.position.x, node.position.y, node.position.z, 0.9);
          }
          if (!show) pops.delete(name);
        }
        shownGrowth = growth;
      }
      for (const [name, elapsed] of pops) {
        const t = elapsed + deltaSeconds;
        const node = sections[name];
        if (t >= 0.7) {
          node.scaling.setAll(1);
          pops.delete(name);
          continue;
        }
        pops.set(name, t);
        // 0→1.12→1 に弾む（縦は少し遅れて伸びる）
        const k = t / 0.7;
        const spring = 1 + Math.sin(k * Math.PI * 1.5) * (1 - k) * 0.35;
        const grow = Math.min(1, k * 2.2);
        node.scaling.set(grow * spring, Math.min(1, k * 1.8) * spring, grow * spring);
      }

      launch.animate(deltaSeconds, state);
    },
  };
}

/**
 * シャトルと、その横の納品コンテナ（ロケットへ運ぶ短いベルト付き）。root の下に作り、打ち上げ・往復・着陸を動かす。
 * 小さい Hub と巨大Hub の両方で使う。
 * @param {{x:number, y:number, z:number}} pad シャトルの噴射口が乗る所
 * @param {{x:number, y:number, z:number, turn?:number}} depotAt コンテナの台の位置。turn = 台の向き（0 でロケットが +Z 側）
 */
export function buildLaunchSite(scene, root, pad, depotAt) {
  const shuttle = buildShuttleModel(scene);
  shuttle.root.parent = root;
  shuttle.root.position.set(pad.x, pad.y, pad.z);

  // ロケットの横の倉庫（納品物の入るコンテナ）と、ロケットへ運ぶ短いベルト（1.0.0 仕様 5.4・5.5）
  const depot = new TransformNode('hub_depot', scene);
  depot.parent = root;
  depot.position.set(depotAt.x, depotAt.y, depotAt.z);
  depot.rotation.y = depotAt.turn ?? 0;
  const depotKit = new ModelKit(scene, 'hub_depot_mesh');
  depotKit.box(PALETTE.frame, 0.9, 0.08, 0.7, 0, 0, 0);
  depotKit.box(PALETTE.rubber, 0.16, 0.05, 1.0, 0, 0.08, 0.55); // ベルト
  depotKit.build(depot);
  const crate = new TransformNode('hub_crate', scene);
  crate.parent = depot;
  const crateKit = new ModelKit(scene, 'hub_crate_mesh');
  crateKit.chamferBox(PALETTE.orange, 0.5, 0.36, 0.42, 0.04, 0, 0.08, 0);
  crateKit.hazardStripe(0.5, 0.05, 0.43, 0, 0.3, 0, 'x', 3);
  crateKit.build(crate);
  const lid = new TransformNode('hub_crate_lid', scene);
  lid.parent = crate;
  lid.position.set(0, 0.44, 0.21);
  const lidKit = new ModelKit(scene, 'hub_crate_lid_mesh');
  lidKit.box(PALETTE.frame, 0.52, 0.04, 0.44, 0, 0, -0.22);
  lidKit.build(lid);
  const readyLamp = dynamicGlow(scene, 'hub_ready_lamp', PALETTE.glowTeal);
  glowBox(scene, readyLamp, 0.5, 0.04, 0.04, 0, 0.08, -0.33, depot); // 2026-12-17: 宙に浮いていた → 台の前の縁
  // 打ち上げの煙（簡単な板の玉。演出中だけ見える）
  const smoke = [];
  const smokeMat = new StandardMaterial('hub_smoke', scene);
  smokeMat.diffuseColor = new Color3(0.82, 0.8, 0.76);
  smokeMat.emissiveColor = new Color3(0.35, 0.34, 0.32);
  smokeMat.specularColor = Color3.Black();
  smokeMat.alpha = 0.55;
  for (let i = 0; i < 14; i += 1) {
    const puff = MeshBuilder.CreateIcoSphere('hub_smoke_puff', { radius: 0.35, subdivisions: 1, flat: true }, scene);
    puff.material = smokeMat;
    puff.parent = root;
    puff.isVisible = false;
    puff.isPickable = false;
    puff.metadata = { noShadow: true };
    smoke.push({ mesh: puff, life: 0, vx: 0, vz: 0 });
  }
  let smokeIndex = 0;
  const emitSmokeAt = (x, y, z, strength) => {
    const entry = smoke[smokeIndex % smoke.length];
    smokeIndex += 1;
    const angle = Math.random() * Math.PI * 2;
    entry.life = 1;
    entry.vx = Math.cos(angle) * (0.8 + Math.random()) * strength;
    entry.vz = Math.sin(angle) * (0.8 + Math.random()) * strength;
    entry.mesh.position.set(x, y + 0.1, z);
    entry.mesh.scaling.setAll(0.4);
    entry.mesh.isVisible = true;
  };
  const emitSmoke = (strength) => {
    const entry = smoke[smokeIndex % smoke.length];
    smokeIndex += 1;
    const angle = Math.random() * Math.PI * 2;
    entry.life = 1;
    entry.vx = Math.cos(angle) * (0.8 + Math.random()) * strength;
    entry.vz = Math.sin(angle) * (0.8 + Math.random()) * strength;
    entry.mesh.position.set(pad.x, pad.y + 0.1, pad.z);
    entry.mesh.scaling.setAll(0.4);
    entry.mesh.isVisible = true;
  };

  let time = 0;
  let smokeTimer = 0;
  const landing = { flying: false, age: 9 };
  return {
    shuttle,
    emitSmokeAt,
    /** state: { launchStage, shuttleProgress, roundTripSeconds, ready, filled } */
    animate(deltaSeconds, state) {
      time += deltaSeconds;
      const stage = state.launchStage;
      readyLamp.emissiveColor.set(state.ready ? 0.3 : 0.1, state.ready ? 1 : 0.35, state.ready ? 0.7 : 0.3);
      // 倉庫のコンテナ: 待機中は開いている。閉じる→ベルトでロケットへ→消える。シャトルが戻るまで空
      let lidAngle = -1.1;
      let crateZ = 0;
      let crateScale = state.filled || state.ready ? 1 : 0.85;
      let crateVisible = true;
      if (stage) {
        const order = ['alarm', 'close', 'convey', 'lock', 'door', 'countdown', 'liftoff'];
        const at = order.indexOf(stage.id);
        if (at >= 1) lidAngle = stage.id === 'close' ? -1.1 * (1 - easeOut(stage.t)) : 0;
        if (stage.id === 'convey') {
          crateZ = easeInOut(stage.t) * 1.15;
          crateScale = 1 - stage.t * 0.6;
          if (stage.t > 0.6) shuttle.root.position.x = pad.x + Math.sin(stage.t * 60) * 0.004; // ガシャン
        }
        if (at >= 3) crateVisible = false;
      } else if (state.shuttleProgress !== null && state.shuttleProgress !== undefined) {
        crateVisible = state.filled;
        crateScale = 0.85;
      }
      lid.rotation.x = lidAngle;
      crate.position.z = crateZ;
      crate.scaling.setAll(crateScale);
      crate.setEnabled(crateVisible);

      // 煙
      for (const entry of smoke) {
        if (entry.life <= 0) continue;
        entry.life -= deltaSeconds * 0.45;
        entry.mesh.position.x += entry.vx * deltaSeconds;
        entry.mesh.position.z += entry.vz * deltaSeconds;
        entry.mesh.position.y += deltaSeconds * 0.4;
        entry.mesh.scaling.setAll(0.4 + (1 - entry.life) * 2.2);
        if (entry.life <= 0) entry.mesh.isVisible = false;
      }

      shuttle.root.position.x = stage?.id === 'convey' ? shuttle.root.position.x : pad.x;
      shuttle.root.position.z = pad.z;
      // 1.0.0 段階7d: 打ち上げ・着陸のモーション（溜め → 伸びて飛び出す → 回りながら傾いて上昇 / 揺れながら降りる → 着地で潰れて弾む）
      const body = shuttle.root;
      body.rotation.set(0, 0, 0);
      body.scaling.setAll(1);
      if (stage) {
        landing.flying = false;
        let height = 0;
        if (stage.id === 'countdown') {
          // 秒読みの間に震えが強くなり、最後は少し沈み込む（溜め）
          body.position.x = pad.x + Math.sin(time * 70) * 0.012 * stage.t;
          const crouch = stage.t > 0.75 ? easeOut((stage.t - 0.75) / 0.25) * 0.07 : 0;
          body.scaling.set(1 + crouch * 0.5, 1 - crouch, 1 + crouch * 0.5);
        }
        if (stage.id === 'liftoff') {
          const t = stage.t * 3; // 秒
          const go = Math.max(0, t - 0.08);
          height = 0.5 * 2.4 * go * go; // ゆっくり上昇しつつ加速
          // 飛び出した瞬間に縦へ伸び、すぐ戻る
          const stretch = Math.exp(-go * 5) * Math.min(1, go * 20) * 0.16;
          body.scaling.set(1 - stretch * 0.4, 1 + stretch, 1 - stretch * 0.4);
          // 上がるにつれてゆっくり回り、1秒過ぎから少し傾いて横へ流れる（重力ターン）
          body.rotation.y = go * go * 0.6;
          const turn = Math.max(0, go - 1);
          body.rotation.z = Math.min(0.32, turn * turn * 0.12);
          body.position.x = pad.x - turn * turn * turn * 0.6;
          smokeTimer -= deltaSeconds;
          if (smokeTimer <= 0 && t < 2.6) { emitSmoke(1.7); smokeTimer = 0.05; }
          shuttle.flameMesh.scaling.y = (1.1 + Math.random() * 0.9) * (1 + Math.min(1, go) * 0.6);
        } else {
          shuttle.flameMesh.scaling.y = 0.9 + Math.random() * 0.8;
          if (stage.id === 'countdown' && stage.t > 0.6) {
            smokeTimer -= deltaSeconds;
            if (smokeTimer <= 0) { emitSmoke(0.6); smokeTimer = 0.12; }
          }
        }
        body.position.y = pad.y + height;
        body.setEnabled(true);
        shuttle.flameMesh.isVisible = stage.id === 'liftoff';
        return;
      }
      const progress = state.shuttleProgress;
      if (progress === null || progress === undefined) {
        // 着地した直後: 潰れて弾んでから止まる
        if (landing.flying) {
          landing.flying = false;
          landing.age = 0;
          for (let i = 0; i < 10; i += 1) emitSmoke(1.4);
        }
        landing.age += deltaSeconds;
        const a = landing.age;
        const squash = a < 0.9 ? Math.exp(-a * 7) * Math.cos(a * 20) * 0.14 : 0;
        body.scaling.set(1 + squash * 0.5, 1 - squash, 1 + squash * 0.5);
        body.position.y = pad.y;
        body.setEnabled(true);
        shuttle.flameMesh.isVisible = false;
        return;
      }
      // 往復中: 宇宙にいる間は見えない。最後の 4 秒でスラスターを噴かしながら降りてくる
      const total = state.roundTripSeconds ?? 12;
      const left = (1 - progress) * total;
      if (left > 4) {
        body.setEnabled(false);
        landing.flying = false;
        return;
      }
      landing.flying = true;
      body.setEnabled(true);
      const t = left / 4; // 1=上空 → 0=着地
      body.position.y = pad.y + 30 * t * t; // 減速しながら降りる
      // 上空では斜めに入ってきて、姿勢を立て直しながら降りる（小さく揺れる）
      body.position.x = pad.x + t * t * 3 + Math.sin(time * 2.6) * 0.12 * t;
      body.rotation.z = -t * t * 0.3 + Math.sin(time * 2.1) * 0.05 * t;
      body.rotation.y = t * 1.2;
      shuttle.flameMesh.isVisible = true;
      // 着地の直前は逆噴射を強める
      shuttle.flameMesh.scaling.y = 0.4 + t * 0.6 + (t < 0.2 ? (0.2 - t) * 4 : 0) + Math.random() * 0.3;
      smokeTimer -= deltaSeconds;
      if (t < 0.15 && smokeTimer <= 0) { emitSmoke(1); smokeTimer = 0.08; }
    },
  };
}

function easeOut(t) {
  return 1 - (1 - t) * (1 - t);
}

function easeInOut(t) {
  return t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
}

/* ================================================================== */
/* 資源鉱床（2×2）                                                      */
/* ================================================================== */
/** 鉱石ごとの結晶の色 [暗, 明, 岩盤]（鉄=灰、銅=濃茶、石灰岩=砂色。遠目でも見分けられるよう岩盤の色も変える） */
const ORE_COLORS = {
  iron_ore: ['#8f949b', '#c8cdd2', '#62666c'],
  copper_ore: ['#5c3720', '#86532f', '#3a2c22'],
  coal: ['#2a2b2e', '#4a4c52'],
  limestone: ['#cdb27e', '#e8d6a8', '#8a7b60'],
  sulfur: ['#c9b232', '#f0dc5a'],
  bauxite: ['#a4533a', '#cf7c5a'],
  nickel_ore: ['#8c7f45', '#cdbd72', '#4d5247'],
  lead_ore: ['#4f5670', '#8b95b8', '#2f3340'],
  zinc_ore: ['#7d4f3c', '#b9c6c2', '#6d6a62'],
};

export function buildOreNodeModel(scene, purity, random, resource = 'iron_ore') {
  const colors = ORE_COLORS[resource] ?? [PALETTE.ore, PALETTE.oreBright];
  const ore = colors[0];
  const oreBright = colors[1];
  const oreRock = colors[2] ?? PALETTE.oreRock;
  const root = new TransformNode('ore_root', scene);
  const kit = new ModelKit(scene, 'ore');

  // 地面に食い込んだ暗い岩盤
  kit.cylinder(oreRock, 0.05, 1.9, 1.7, 0, 0, 0, { tessellation: 7, shade: 0.85, ry: random() });
  for (let i = 0; i < 4; i += 1) {
    const angle = (i / 4) * Math.PI * 2 + random();
    kit.blob(oreRock, 0.38 + random() * 0.15, Math.cos(angle) * 0.6, 0.12, Math.sin(angle) * 0.6, {
      sx: 1.2, sy: 0.55, sz: 1.0, ry: random() * 3,
    });
  }

  // 鉱石の結晶（純度が高いほど多く、高く、明るい）
  const crystalCount = { low: 4, normal: 6, high: 9 }[purity] ?? 5;
  const heightScale = { low: 0.75, normal: 1.0, high: 1.25 }[purity] ?? 1;
  for (let i = 0; i < crystalCount; i += 1) {
    const angle = random() * Math.PI * 2;
    const distance = i === 0 ? 0 : 0.2 + random() * 0.5;
    const height = (0.45 + random() * 0.45) * heightScale * (i === 0 ? 1.4 : 1);
    const width = 0.16 + random() * 0.12;
    const hex = i % 3 === 0 ? oreBright : ore;
    kit.cylinder(hex, height, width * 1.6, width * 0.4, Math.cos(angle) * distance, 0.04, Math.sin(angle) * distance, {
      tessellation: 4,
      rx: (random() - 0.5) * 0.6,
      rz: (random() - 0.5) * 0.6,
      ry: random() * 3,
    });
  }
  // 小石
  for (let i = 0; i < 5; i += 1) {
    kit.blob(i % 2 ? ore : oreRock, 0.08 + random() * 0.06, (random() - 0.5) * 1.7, 0.05, (random() - 0.5) * 1.7);
  }
  kit.build(root, { textured: false });
  return { root };
}

/* ================================================================== */
/* 木・岩・草（インスタンス用の元メッシュ）                                */
/* ================================================================== */
export function buildDecorationPrototypes(scene) {
  // 2026-12-16: 木・岩・草・花は素材サイト（Free Game 3D Assets、CC0）のモデル。変換は tools/site-models
  const site = (name) => {
    const mesh = buildSiteModel(scene, NATURE_MODELS, name);
    mesh.isVisible = false;
    mesh.isPickable = false;
    return mesh;
  };
  return {
    // どのバイオームにどの木・岩を使うかは biomes.json の treeModels / rockModels
    tree: Object.keys(NATURE_MODELS.models).filter((name) => name.startsWith('tree_')).map(site),
    rock: Object.keys(NATURE_MODELS.models).filter((name) => name.startsWith('rock_')).map(site),
    grass: [site('grass_a'), site('grass_b')],
    pickGrass: [site('grass_pick')], // 摘める草（背の高い株。飾りの草・木と見分けられる別のモデル。2026-12-22 決定）
    flower: [site('flower_white'), site('flower_yellow'), site('flower_pink')],
  };
}

/** モデル名 → 生成関数（buildings.json の model から参照） */
export const BUILDING_MODEL_FACTORIES = {
  miner: buildMinerModel,
  smelter: buildSmelterModel,
  constructor: buildConstructorModel,
  hub: buildHubModel,
  base_terminal: buildBaseTerminalModel,
  escape_pod: buildEscapePodModel,
};

export { paint };


/**
 * 精錬炉の煙をまとめて描く入れ物（1.0.0 段階6）。シーンに1つ。
 * 毎フレーム begin() → 各精錬炉の animate が push() → end() で、その数だけ描く。
 */
export function puffField(scene) {
  if (scene.__puffField) return scene.__puffField;
  const material = new StandardMaterial('smoke_mat', scene);
  material.diffuseColor = Color3.FromHexString('#d6d3cc');
  material.specularColor = Color3.Black();
  material.emissiveColor = new Color3(0.35, 0.35, 0.35);
  const mesh = MeshBuilder.CreateIcoSphere('smoke_field', { radius: 0.18, subdivisions: 1, flat: true }, scene);
  mesh.material = material;
  mesh.isPickable = false;
  mesh.metadata = { noShadow: true };
  mesh.alwaysSelectAsActiveMesh = true;
  mesh.doNotSyncBoundingInfo = true;
  let capacity = 256;
  let buffer = new Float32Array(capacity * 16);
  mesh.thinInstanceSetBuffer('matrix', buffer, 16, false);
  mesh.thinInstanceCount = 0;
  const point = new BABYLON.Vector3();
  const field = {
    mesh,
    count: 0,
    begin() { field.count = 0; },
    /** world: 設備の root の行列、(x, y, z): root から見た位置 */
    push(world, x, y, z, scale, rotY) {
      if (field.count >= capacity) {
        capacity *= 2;
        const next = new Float32Array(capacity * 16);
        next.set(buffer);
        buffer = next;
        mesh.thinInstanceSetBuffer('matrix', buffer, 16, false);
      }
      BABYLON.Vector3.TransformCoordinatesFromFloatsToRef(x, y, z, world, point);
      const c = Math.cos(rotY) * scale;
      const s = Math.sin(rotY) * scale;
      const o = field.count * 16;
      buffer[o] = c; buffer[o + 1] = 0; buffer[o + 2] = -s; buffer[o + 3] = 0;
      buffer[o + 4] = 0; buffer[o + 5] = scale; buffer[o + 6] = 0; buffer[o + 7] = 0;
      buffer[o + 8] = s; buffer[o + 9] = 0; buffer[o + 10] = c; buffer[o + 11] = 0;
      buffer[o + 12] = point.x; buffer[o + 13] = point.y; buffer[o + 14] = point.z; buffer[o + 15] = 1;
      field.count += 1;
    },
    end() {
      mesh.thinInstanceCount = field.count;
      mesh.isVisible = field.count > 0;
      if (field.count) mesh.thinInstanceBufferUpdated('matrix');
    },
  };
  scene.__puffField = field;
  return field;
}
