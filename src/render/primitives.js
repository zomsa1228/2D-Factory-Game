/**
 * primitives.js
 * 基本形状モデル（仕様5-2）とマテリアルの共通管理。
 *
 * - 立方体モデル: 設備本体・建築物の構成に使う。複数ブロックサイズに対応。
 * - 平面モデル: 床・道路・ベルトなどに使う水平面。
 * - 壁モデル: ブロック境界に置く薄い板。
 * 境界線モデル・電柱モデルは電力システム実装時に追加する。
 *
 * 寸法の単位は1ブロック = 1.0。原点は「底面の中心」（仮規格）。
 */
const { MeshBuilder, StandardMaterial, Color3 } = BABYLON;

/** 同じ色のマテリアルを使い回すためのキャッシュ（描画負荷の削減） */
export class MaterialLibrary {
  constructor(scene) {
    this.scene = scene;
    this.cache = new Map();
  }

  /**
   * @param {string} hex '#rrggbb'
   * @param {object} [options] { emissive: '#rrggbb', alpha: 0..1 }
   */
  get(hex, options = {}) {
    const key = `${hex}|${options.emissive ?? ''}|${options.alpha ?? 1}`;
    if (this.cache.has(key)) return this.cache.get(key);

    const material = new StandardMaterial(`mat_${key}`, this.scene);
    material.diffuseColor = Color3.FromHexString(hex);
    material.specularColor = new Color3(0.06, 0.06, 0.06);
    if (options.emissive) material.emissiveColor = Color3.FromHexString(options.emissive);
    if (options.alpha !== undefined && options.alpha < 1) {
      material.alpha = options.alpha;
    }
    material.freeze();
    this.cache.set(key, material);
    return material;
  }

  /** 発光量などを後から変える用（凍結しない個別マテリアル） */
  createDynamic(name, hex) {
    const material = new StandardMaterial(name, this.scene);
    material.diffuseColor = Color3.FromHexString(hex);
    material.specularColor = new Color3(0.06, 0.06, 0.06);
    return material;
  }
}

/** 立方体モデル。原点は底面中心 */
export function createCube(scene, name, { width = 1, height = 1, depth = 1 }, material, parent, offset = {}) {
  const mesh = MeshBuilder.CreateBox(name, { width, height, depth }, scene);
  mesh.material = material;
  mesh.position.set(offset.x ?? 0, (offset.y ?? 0) + height / 2, offset.z ?? 0);
  if (parent) mesh.parent = parent;
  return mesh;
}

/** 平面モデル（水平）。床や塗装の下地 */
export function createFlatPlane(scene, name, { width = 1, depth = 1 }, material, parent, offset = {}) {
  const mesh = MeshBuilder.CreateGround(name, { width, height: depth }, scene);
  mesh.material = material;
  mesh.position.set(offset.x ?? 0, offset.y ?? 0.01, offset.z ?? 0);
  if (parent) mesh.parent = parent;
  return mesh;
}

/** 壁モデル。ブロック境界に置く薄い板（厚さ0.1ブロック・仮値） */
export function createWall(scene, name, { length = 1, height = 1, thickness = 0.1 }, material, parent, offset = {}) {
  return createCube(scene, name, { width: length, height, depth: thickness }, material, parent, offset);
}

/** 円柱（固有モデルの部品用） */
export function createCylinder(scene, name, { height = 1, diameter = 1, diameterTop, tessellation = 8 }, material, parent, offset = {}) {
  const mesh = MeshBuilder.CreateCylinder(
    name,
    { height, diameterBottom: diameter, diameterTop: diameterTop ?? diameter, tessellation },
    scene,
  );
  mesh.material = material;
  mesh.position.set(offset.x ?? 0, (offset.y ?? 0) + height / 2, offset.z ?? 0);
  if (parent) mesh.parent = parent;
  return mesh;
}
