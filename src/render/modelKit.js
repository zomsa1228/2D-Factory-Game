/**
 * modelKit.js
 * ローポリモデルを「部品の組み合わせ」で作るための道具。
 *
 * - 部品（箱・円柱・多面体）ごとに頂点カラーで色を塗り、最後に1つのメッシュへ結合する。
 *   → 1モデル = 1回の描画になり、設備を大量に置いても描画負荷が増えにくい（仕様24-2）。
 * - 面はすべてフラットシェーディング（ローポリの見た目）。
 * - 動く部品（ドリル・アームなど）や発光する部品は、別の Kit で作って別メッシュにする。
 *
 * 座標の決まり: box / cylinder の y は「部品の底面の高さ」。x, z は部品の中心。
 */
const { MeshBuilder, Mesh, Color4, Color3, VertexBuffer, StandardMaterial, Vector3, VertexData, DynamicTexture, Texture } = BABYLON;
import { separateCoplanarFaces } from './coplanarFix.js';

/** シーンごとに1つだけ作る、頂点カラー用の共通マテリアル */
const sharedMaterials = new WeakMap();

/** 色だけのマテリアル（木・岩・キャラクターなど有機的なもの） */
export function vertexColorMaterial(scene) {
  if (sharedMaterials.has(scene)) return sharedMaterials.get(scene).plain;
  const plain = new StandardMaterial('vertex_color_mat', scene);
  plain.diffuseColor = Color3.White();
  plain.specularColor = new Color3(0.08, 0.08, 0.08);
  plain.specularPower = 24;
  plain.freeze();

  // 工業用: 頂点カラー × パネル線テクスチャ
  const industrial = new StandardMaterial('industrial_mat', scene);
  industrial.diffuseColor = Color3.White();
  industrial.diffuseTexture = createPanelTexture(scene);
  industrial.specularColor = new Color3(0.1, 0.1, 0.1);
  industrial.specularPower = 32;
  industrial.freeze();

  sharedMaterials.set(scene, { plain, industrial });
  return plain;
}

export function industrialMaterial(scene) {
  vertexColorMaterial(scene);
  return sharedMaterials.get(scene).industrial;
}

/**
 * パネル線テクスチャ（2×2ブロックで1周期）。白地に暗い線を描き、頂点カラーに掛け合わせる。
 * 4枚のパネルで模様を変える:
 *   左上 = 四隅のボルト、右上 = 横リブ、左下 = 45°の斜線（幾何学模様）、右下 = 銘板と点検口
 * ミップマップ＋異方性フィルタで、斜めから見ても線がちらつかないようにする。
 */
function createPanelTexture(scene) {
  const size = 256;
  const texture = new DynamicTexture('panel_texture', { width: size, height: size }, scene, true, Texture.TRILINEAR_SAMPLINGMODE);
  const ctx = texture.getContext();
  const half = size / 2;
  const line = (alpha) => `rgba(20,24,28,${alpha})`;

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, size, size);

  // 左上: ボルト
  ctx.fillStyle = line(0.45);
  for (const [bx, by] of [[10, 10], [half - 14, 10], [10, half - 14], [half - 14, half - 14]]) ctx.fillRect(bx, by, 4, 4);
  ctx.fillStyle = 'rgba(255,255,255,0.6)';

  // 右上: 横リブ
  ctx.fillStyle = line(0.22);
  for (let y = 16; y < half - 8; y += 14) ctx.fillRect(half + 10, y, half - 20, 3);

  // 左下: 45°の斜線（シェブロン）
  ctx.strokeStyle = line(0.2);
  ctx.lineWidth = 3;
  for (let offset = -half; offset < half; offset += 22) {
    ctx.beginPath();
    ctx.moveTo(offset + 8, half + 8);
    ctx.lineTo(offset + half - 8, size - 8);
    ctx.stroke();
  }
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(18, half + 40, half - 36, half - 80); // 中央は無地の帯

  // 右下: 銘板・点検口
  ctx.strokeStyle = line(0.4);
  ctx.lineWidth = 2;
  ctx.strokeRect(half + 16, half + 16, half - 32, 34);
  ctx.fillStyle = line(0.3);
  ctx.fillRect(half + 22, half + 24, 40, 4);
  ctx.fillRect(half + 22, half + 34, 24, 4);
  ctx.strokeRect(half + 16, half + 64, 44, 44);
  ctx.beginPath();
  ctx.moveTo(half + 16, half + 108);
  ctx.lineTo(half + 60, half + 64);
  ctx.stroke();

  // パネルの継ぎ目（暗い線＋明るいハイライト）
  ctx.fillStyle = line(0.55);
  for (const p of [0, half]) {
    ctx.fillRect(p, 0, 2, size);
    ctx.fillRect(0, p, size, 2);
  }
  ctx.fillStyle = 'rgba(255,255,255,1)';
  texture.update(false);
  texture.wrapU = Texture.WRAP_ADDRESSMODE;
  texture.anisotropicFilteringLevel = 8;
  texture.wrapV = Texture.WRAP_ADDRESSMODE;
  return texture;
}

/** 面の向きで投影する UV（2ブロックで1周期）。部品の大きさに関係なく線の間隔がそろう */
function applyWorldUVs(mesh) {
  const positions = mesh.getVerticesData(VertexBuffer.PositionKind);
  const normals = mesh.getVerticesData(VertexBuffer.NormalKind);
  const uvs = new Float32Array((positions.length / 3) * 2);
  const scale = 0.5;
  for (let i = 0, v = 0; i < positions.length; i += 3, v += 2) {
    const nx = Math.abs(normals[i]);
    const ny = Math.abs(normals[i + 1]);
    const nz = Math.abs(normals[i + 2]);
    let u;
    let w;
    if (ny >= nx && ny >= nz) {
      u = positions[i];
      w = positions[i + 2];
    } else if (nx >= nz) {
      u = positions[i + 2];
      w = positions[i + 1];
    } else {
      u = positions[i];
      w = positions[i + 1];
    }
    uvs[v] = u * scale;
    uvs[v + 1] = w * scale;
  }
  mesh.setVerticesData(VertexBuffer.UVKind, uvs);
}

/** '#rrggbb' → Color4。shade で明るさを掛ける */
export function toColor4(hex, shade = 1) {
  const color = Color3.FromHexString(hex);
  return new Color4(Math.min(1, color.r * shade), Math.min(1, color.g * shade), Math.min(1, color.b * shade), 1);
}

/** メッシュの全頂点を1色で塗る */
export function paint(mesh, hex, shade = 1) {
  const count = mesh.getTotalVertices();
  const color = toColor4(hex, shade);
  const colors = new Float32Array(count * 4);
  for (let i = 0; i < count; i += 1) {
    colors[i * 4] = color.r;
    colors[i * 4 + 1] = color.g;
    colors[i * 4 + 2] = color.b;
    colors[i * 4 + 3] = 1;
  }
  mesh.setVerticesData(VertexBuffer.ColorKind, colors);
  return mesh;
}

/** 形の見分け用の短い署名（頂点数と座標の重み付き和） */
function shapeSignature(mesh) {
  const positions = mesh.getVerticesData(VertexBuffer.PositionKind) ?? [];
  let sum = 0;
  for (let i = 0; i < positions.length; i++) sum += positions[i] * ((i % 13) + 1);
  return `${positions.length}:${sum.toFixed(3)}`;
}

export class ModelKit {
  constructor(scene, name) {
    this.scene = scene;
    this.name = name;
    this.parts = [];
  }

  applyTransform(mesh, x, y, z, options) {
    mesh.position.set(x, y, z);
    mesh.rotation.set(options.rx ?? 0, options.ry ?? 0, options.rz ?? 0);
    if (options.sx || options.sy || options.sz) mesh.scaling.set(options.sx ?? 1, options.sy ?? 1, options.sz ?? 1);
  }

  /** 箱。y は底面の高さ */
  box(hex, width, height, depth, x = 0, y = 0, z = 0, options = {}) {
    const mesh = MeshBuilder.CreateBox(`${this.name}_box`, { width, height, depth }, this.scene);
    mesh.bakeTransformIntoVertices(BABYLON.Matrix.Translation(0, height / 2, 0));
    paint(mesh, hex, options.shade);
    this.applyTransform(mesh, x, y, z, options);
    this.parts.push(mesh);
    return mesh;
  }

  /**
   * 縦の角を45°で面取りした箱（八角柱）。工業設備の基本形。y は底面の高さ
   * @param {number} chamfer 面取りの大きさ（ブロック単位）
   */
  chamferBox(hex, width, height, depth, chamfer, x = 0, y = 0, z = 0, options = {}) {
    const w = width / 2;
    const d = depth / 2;
    const c = Math.min(chamfer, w * 0.9, d * 0.9);
    const outline = [
      [-w + c, -d], [w - c, -d], [w, -d + c], [w, d - c],
      [w - c, d], [-w + c, d], [-w, d - c], [-w, -d + c],
    ];
    const positions = [];
    const pushTri = (a, b, cc) => positions.push(...a, ...b, ...cc);
    for (let i = 0; i < outline.length; i += 1) {
      const [ax, az] = outline[i];
      const [bx, bz] = outline[(i + 1) % outline.length];
      // 側面
      pushTri([ax, 0, az], [bx, height, bz], [bx, 0, bz]);
      pushTri([ax, 0, az], [ax, height, az], [bx, height, bz]);
      // 上面・底面
      pushTri([0, height, 0], [bx, height, bz], [ax, height, az]);
      pushTri([0, 0, 0], [ax, 0, az], [bx, 0, bz]);
    }
    let indices = positions.map((_, index) => index).slice(0, positions.length / 3);
    let normals = [];
    VertexData.ComputeNormals(positions, indices, normals);
    // 上面の法線が下向きなら三角形の向きを反転
    if (normals[(2 * 3 + 0) * 3 + 1] < 0) {
      indices = [];
      for (let i = 0; i < positions.length / 3; i += 3) indices.push(i, i + 2, i + 1);
      normals = [];
      VertexData.ComputeNormals(positions, indices, normals);
    }
    const data = new VertexData();
    data.positions = positions;
    data.indices = indices;
    data.normals = normals;
    data.uvs = new Array((positions.length / 3) * 2).fill(0);
    const mesh = new Mesh(`${this.name}_chamfer`, this.scene);
    data.applyToMesh(mesh);
    paint(mesh, hex, options.shade);
    this.applyTransform(mesh, x, y, z, options);
    this.parts.push(mesh);
    return mesh;
  }

  /** 円柱・円錐。y は底面の高さ。横倒しは rx / rz で */
  cylinder(hex, height, diameterBottom, diameterTop, x = 0, y = 0, z = 0, options = {}) {
    const mesh = MeshBuilder.CreateCylinder(
      `${this.name}_cyl`,
      { height, diameterBottom, diameterTop: diameterTop ?? diameterBottom, tessellation: options.tessellation ?? 8 },
      this.scene,
    );
    mesh.bakeTransformIntoVertices(BABYLON.Matrix.Translation(0, height / 2, 0));
    mesh.convertToFlatShadedMesh();
    paint(mesh, hex, options.shade);
    this.applyTransform(mesh, x, y, z, options);
    this.parts.push(mesh);
    return mesh;
  }

  /** 中心を指定する横向きの円柱（配管用）。axis = 'x' | 'z' */
  pipe(hex, length, diameter, x, y, z, axis = 'x', options = {}) {
    const mesh = MeshBuilder.CreateCylinder(`${this.name}_pipe`, { height: length, diameter, tessellation: options.tessellation ?? 6 }, this.scene);
    mesh.convertToFlatShadedMesh();
    paint(mesh, hex, options.shade);
    mesh.position.set(x, y, z);
    if (axis === 'x') mesh.rotation.z = Math.PI / 2;
    if (axis === 'z') mesh.rotation.x = Math.PI / 2;
    this.parts.push(mesh);
    return mesh;
  }

  /** 多面体（岩・葉・頭など）。中心を指定 */
  blob(hex, radius, x = 0, y = 0, z = 0, options = {}) {
    const mesh = MeshBuilder.CreateIcoSphere(`${this.name}_blob`, { radius, subdivisions: options.subdivisions ?? 1, flat: true }, this.scene);
    paint(mesh, hex, options.shade);
    this.applyTransform(mesh, x, y, z, options);
    this.parts.push(mesh);
    return mesh;
  }

  /**
   * 黄黒の警告帯（斜めではなく交互の縞。遠目でも読みやすいように太め）
   * axis 方向に length の帯を count 本の縞で作る。y は底面
   */
  hazardStripe(length, height, depth, x, y, z, axis = 'x', count = 6) {
    const segment = length / count;
    for (let i = 0; i < count; i += 1) {
      const offset = -length / 2 + segment * (i + 0.5);
      const hex = i % 2 === 0 ? '#f2b233' : '#23252a';
      if (axis === 'x') this.box(hex, segment, height, depth, x + offset, y, z);
      else this.box(hex, depth, height, segment, x, y, z + offset);
    }
  }

  /** 手すり（柱と横棒） */
  railing(hex, length, x, y, z, axis = 'x', posts = 3) {
    const height = 0.38;
    for (let i = 0; i < posts; i += 1) {
      const offset = -length / 2 + (length / (posts - 1)) * i;
      if (axis === 'x') this.box(hex, 0.05, height, 0.05, x + offset, y, z);
      else this.box(hex, 0.05, height, 0.05, x, y, z + offset);
    }
    if (axis === 'x') {
      this.box(hex, length, 0.05, 0.05, x, y + height, z);
      this.box(hex, length, 0.04, 0.04, x, y + height * 0.5, z);
    } else {
      this.box(hex, 0.05, 0.05, length, x, y + height, z);
      this.box(hex, 0.04, 0.04, length, x, y + height * 0.5, z);
    }
  }

  /** 換気グリル（細い横板の並び）。正面 = -Z 向きの面に貼る */
  vent(hex, width, height, x, y, z, slats = 4) {
    const gap = height / slats;
    for (let i = 0; i < slats; i += 1) {
      this.box(hex, width, gap * 0.5, 0.04, x, y + gap * i + gap * 0.25, z);
    }
  }

  /**
   * 部品を1つのメッシュに結合する。
   * @param {BABYLON.Node} [parent]
   */
  build(parent, { textured = true } = {}) {
    if (this.parts.length === 0) return null;
    const merged = Mesh.MergeMeshes(this.parts, true, true);
    merged.name = this.name;
    // 部品どうしのぴったり重なった面を離す（2026-12-10 ちらつき対策）。同じ形の2回目からは覚えた結果を当てる
    separateCoplanarFaces(merged, `kit:${this.name}:${shapeSignature(merged)}`);
    if (textured) {
      applyWorldUVs(merged);
      merged.material = industrialMaterial(this.scene);
    } else {
      merged.material = vertexColorMaterial(this.scene);
    }
    if (parent) merged.parent = parent;
    this.parts = [];
    return merged;
  }
}

export { Vector3 };
