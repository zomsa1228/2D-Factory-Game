/**
 * siteModels.js
 * 素材サイト（Free Game 3D Assets、CC0）のモデルを、変換済みのデータ（assets/site/*.js）からメッシュにする。
 *
 * - 変換（tools/site-models/convert.mjs）で、テクスチャの色は頂点色に焼き込み、葉・草・花びらの切り抜きだけを
 *   小さなアトラス画像に残している。だから 1 モデル = 1 メッシュ・1 マテリアルで、thin instance やインポスターに
 *   そのまま使える（工場の設備と同じ頂点色の作り）。
 * - 切り抜きのあるモデルは、アトラスの不透明度で穴を開ける（alphaCutOff）。切り抜きの無い所は、アトラスの白い帯を読む。
 * - データは同期で作れる（画像だけ後から読み込まれる）。
 */
import { separateCoplanarFaces } from './coplanarFix.js';
const { Mesh, VertexData, StandardMaterial, Texture, Color3 } = BABYLON;

const materialCache = new WeakMap(); // scene → Map(data → material)
const NO_ATLAS = { atlas: null, models: {} };

function decode(b64, Type) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
  return new Type(bytes.buffer);
}

/** データ1つ（アトラス1枚）につき1つの共有マテリアル */
export function siteMaterial(scene, data) {
  let perScene = materialCache.get(scene);
  if (!perScene) { perScene = new Map(); materialCache.set(scene, perScene); }
  if (perScene.has(data)) return perScene.get(data);
  const material = new StandardMaterial('site_model_mat', scene);
  material.diffuseColor = Color3.White();
  material.specularColor = new Color3(0.06, 0.06, 0.06);
  material.specularPower = 24;
  if (data.atlas) {
    const texture = new Texture(data.atlas, scene, false, true, Texture.TRILINEAR_SAMPLINGMODE);
    texture.hasAlpha = true;
    material.diffuseTexture = texture;
    // true にしないと穴が開かない（transparencyMode を指定すると、Babylon は計算後の不透明度だけで判定する）。葉の外側が黒い四角になっていた（2.46.0）
    material.useAlphaFromDiffuseTexture = true;
    material.alphaCutOff = 0.45;
    material.transparencyMode = 1; // ALPHATEST
    material.backFaceCulling = false; // 葉・草は両面
    material.twoSidedLighting = false; // 葉の法線は変換で外向きにそろえてある
  }
  perScene.set(data, material);
  return material;
}

/** 頂点データ（共有）。同じモデルを何度作っても1回だけ展開する */
const vertexCache = new WeakMap();
function vertexData(data, name) {
  let perData = vertexCache.get(data);
  if (!perData) { perData = new Map(); vertexCache.set(data, perData); }
  if (perData.has(name)) return perData.get(name);
  const src = data.models[name];
  if (!src) throw new Error(`site model not found: ${name}`);
  const p16 = decode(src.p, Int16Array);
  const positions = new Float32Array(p16.length);
  for (let i = 0; i < p16.length; i += 1) positions[i] = p16[i] * src.q;
  const n8 = decode(src.n, Int8Array);
  const normals = new Float32Array(n8.length);
  for (let i = 0; i < n8.length; i += 1) normals[i] = n8[i] / 127;
  const c8 = decode(src.c, Uint8Array);
  const colors = new Float32Array((c8.length / 3) * 4);
  for (let i = 0, j = 0; i < c8.length; i += 3, j += 4) {
    colors[j] = c8[i] / 255;
    colors[j + 1] = c8[i + 1] / 255;
    colors[j + 2] = c8[i + 2] / 255;
    colors[j + 3] = 1;
  }
  const vd = new VertexData();
  vd.positions = positions;
  vd.normals = normals;
  vd.colors = colors;
  vd.indices = src.i32 ? decode(src.i, Uint32Array) : decode(src.i, Uint16Array);
  if (src.u) {
    const u16 = decode(src.u, Uint16Array);
    const uvs = new Float32Array(u16.length);
    for (let i = 0; i < u16.length; i += 1) uvs[i] = u16[i] / 65535;
    vd.uvs = uvs;
  }
  const entry = { vd, masked: !!src.masked, size: src.size };
  perData.set(name, entry);
  return entry;
}

/** 名前のモデルを1つのメッシュとして作る */
export function buildSiteModel(scene, data, name, meshName = name) {
  const { vd, masked } = vertexData(data, name);
  const mesh = new Mesh(meshName, scene);
  vd.applyToMesh(mesh, false);
  mesh.material = siteMaterial(scene, data.atlas ? data : NO_ATLAS);
  mesh.metadata = { ...(mesh.metadata ?? {}), siteModel: name, siteMasked: masked, siteAtlas: data.atlas ?? null };
  // 2026-12-17: 素材のモデルには色の違う面がぴったり重なった所がある（車輪のタイヤとホイール、道具の柄など）。ちらつかないよう離す
  if (!masked) separateCoplanarFaces(mesh, `site:${name}`);
  return mesh;
}

/** モデルの大きさ（変換で決めた [x, y, z]） */
export function siteModelSize(data, name) {
  return data.models[name]?.size ?? null;
}
