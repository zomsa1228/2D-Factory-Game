/**
 * terrain.js
 * 地形メッシュ（描画のみ）。2026-11-30 巨大マップ対応で、チャンク単位のストリーミングと LOD にした。
 *
 * - 近く（カメラの見ている所から nearDistance 以内）は 64×64 セルのチャンクごとに、1セル1段の正確な地形。
 * - 遠く（farDistance 以内）は 256×256 セルのタイルを 4×4 セル単位の粗いブロックで描く（近くのチャンクの所は穴にする）。
 *   境目のすき間は「スカート」（下へ垂らした壁）で隠し、霧で遠景を溶かす。
 * - 1フレームに作るメッシュは時間で区切る（スマホでもカクつかないように）。
 *
 * 立体の見やすさ（2026-11-30 ユーザー要望「立体が分かるように」）:
 * - 段の上面の角ごとに陰（高い壁の足元は暗く＝AO）と、崖の縁を明るく（縁取り）。
 * - 高い所ほど明るく・岩っぽく、山頂は白っぽく（高さで色が変わる）。
 * - 崖は地層の帯＋下ほど暗いグラデーション。1ブロックごとの細い線のテクスチャで段の数が読める。
 *
 * 高さの当たり判定はシミュレーション側（TerrainMap / ChunkedWorld）が持ち、このメッシュの形には依存しない。
 */
import { createNoise } from '../core/noise.js';
import { slopeHeight, slopeKind, diagonalStart } from '../world/slopeShape.js';

const { Mesh, VertexData, Color3, StandardMaterial, DynamicTexture, Texture } = BABYLON;

export { createNoise };

/** 湖の水面の下のくぼみ（ブロック） */
export const LAKE_DEPTH = 0.35;
export const CHUNK_CELLS = 64;
export const FAR_TILE_CELLS = 256;

const DIRT = Color3.FromHexString('#8f8573');
const DIRT_DARK = Color3.FromHexString('#6f685d');
const DRY = Color3.FromHexString('#9e9f74');
const ROCK = Color3.FromHexString('#8d8a84');
const SNOW = Color3.FromHexString('#e6eaec');
const LAKE_BED = Color3.FromHexString('#4d5f5a');
const HIGHLAND = Color3.FromHexString('#a7a57c');
const WATER = Color3.FromHexString('#4f8fa8');
/** 水面の色に掛ける値（浅い水・深い水） */
const SHALLOW_WATER_TINT = [1, 1, 1];
const DEEP_WATER_TINT = [0.36, 0.46, 0.62];

/**
 * ワールドの外側の丘（見た目だけ）の高さ関数
 * @returns {(x:number, z:number)=>number}
 */
export function createHeightFunction(worldConfig, border) {
  const noise = createNoise(worldConfig.seed + 7);
  const min = border;
  const maxX = worldConfig.sizeX - border;
  const maxZ = worldConfig.sizeZ - border;
  const step = 0.7; // 段の高さ（仮）

  return (x, z) => {
    const dx = Math.max(min - x, 0, x - maxX);
    const dz = Math.max(min - z, 0, z - maxZ);
    const outside = Math.hypot(dx, dz);
    if (outside <= 0) return 0;
    const n = noise(x * 0.12, z * 0.12);
    const raw = (outside - n * 1.2) * (0.55 + n * 0.9);
    if (raw <= 0) return 0;
    return Math.min(9, Math.floor(raw / step) * step + (raw > 4 ? (n - 0.5) * 0.3 : 0));
  };
}

/** 段の線と細かいざらつきのテクスチャ（2×2 ブロックで1枚。頂点カラーに掛ける） */
function createDetailTexture(scene) {
  const size = 128;
  const texture = new DynamicTexture('terrain_detail', { width: size, height: size }, scene, true);
  const ctx = texture.getContext();
  const image = ctx.createImageData(size, size);
  let seed = 12345;
  const rand = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  };
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      let v = 0.94 + rand() * 0.06;
      // 1ブロックごとの細い線（64px = 1ブロック）
      const lx = x % 64;
      const ly = y % 64;
      if (lx === 0 || ly === 0) v *= 0.9;
      else if (lx === 1 || ly === 1) v *= 0.96;
      // 斜めの細い筋（無骨な線の模様、ごく薄く）
      if ((x + y) % 32 === 0) v *= 0.975;
      const c = Math.round(Math.min(1, v) * 255);
      const i = (y * size + x) * 4;
      image.data[i] = c;
      image.data[i + 1] = c;
      image.data[i + 2] = c;
      image.data[i + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
  texture.update(false);
  texture.wrapU = Texture.WRAP_ADDRESSMODE;
  texture.wrapV = Texture.WRAP_ADDRESSMODE;
  texture.anisotropicFilteringLevel = 8;
  return texture;
}

/** 伸び縮みする Float32 / Uint32 の配列（メッシュを作る間だけ使う） */
class Buffer {
  constructor(Type, size) {
    this.Type = Type;
    this.data = new Type(size);
    this.length = 0;
  }

  reserve(count) {
    if (this.length + count <= this.data.length) return;
    let size = this.data.length * 2;
    while (size < this.length + count) size *= 2;
    const next = new this.Type(size);
    next.set(this.data.subarray(0, this.length));
    this.data = next;
  }

  view() {
    return this.data.subarray(0, this.length);
  }
}

export class MeshBuilderData {
  constructor() {
    this.positions = new Buffer(Float32Array, 4096 * 12);
    this.normals = new Buffer(Float32Array, 4096 * 12);
    this.colors = new Buffer(Float32Array, 4096 * 16);
    this.uvs = new Buffer(Float32Array, 4096 * 8);
    this.indices = new Buffer(Uint32Array, 4096 * 6);
    this.vertexCount = 0;
  }

  /**
   * 四角形（a→b→c→d の順の4頂点）。colors は4頂点ぶん [r,g,b] ×4、uv は [u,v] ×4
   */
  quad(p, n, c, uv) {
    const base = this.vertexCount;
    this.positions.reserve(12);
    this.normals.reserve(12);
    this.colors.reserve(16);
    this.uvs.reserve(8);
    this.indices.reserve(6);
    const P = this.positions.data;
    const N = this.normals.data;
    const C = this.colors.data;
    const U = this.uvs.data;
    let pi = this.positions.length;
    let ci = this.colors.length;
    let ui = this.uvs.length;
    for (let i = 0; i < 4; i += 1) {
      P[pi] = p[i * 3];
      P[pi + 1] = p[i * 3 + 1];
      P[pi + 2] = p[i * 3 + 2];
      N[pi] = n[0];
      N[pi + 1] = n[1];
      N[pi + 2] = n[2];
      pi += 3;
      C[ci] = c[i * 3];
      C[ci + 1] = c[i * 3 + 1];
      C[ci + 2] = c[i * 3 + 2];
      C[ci + 3] = 1;
      ci += 4;
      U[ui] = uv[i * 2];
      U[ui + 1] = uv[i * 2 + 1];
      ui += 2;
    }
    this.positions.length = pi;
    this.normals.length = pi;
    this.colors.length = ci;
    this.uvs.length = ui;
    const I = this.indices.data;
    const ii = this.indices.length;
    I[ii] = base;
    I[ii + 1] = base + 1;
    I[ii + 2] = base + 2;
    I[ii + 3] = base;
    I[ii + 4] = base + 2;
    I[ii + 5] = base + 3;
    this.indices.length = ii + 6;
    this.vertexCount += 4;
  }

  toMesh(name, scene, material) {
    if (!this.vertexCount) return null;
    const vertexData = new VertexData();
    vertexData.positions = this.positions.view();
    vertexData.normals = this.normals.view();
    vertexData.colors = this.colors.view();
    vertexData.uvs = this.uvs.view();
    vertexData.indices = this.indices.view();
    orientTriangles(vertexData.positions, vertexData.normals, vertexData.indices);
    const mesh = new Mesh(name, scene);
    vertexData.applyToMesh(mesh, false);
    mesh.material = material;
    mesh.isPickable = false;
    mesh.receiveShadows = true;
    mesh.freezeWorldMatrix();
    return mesh;
  }
}

/**
 * 三角形の表裏を法線の向きにそろえる（2026-12-03 背面カリング）。
 * 地形は面ごとに頂点の並び順がまちまちだったため両面を描いていた。表を法線側にそろえれば、
 * 裏向きの面（カメラから見えない側）は描かずに済む。Babylon の表面は (b-a)×(c-a)・法線 < 0 の向き。
 */
function orientTriangles(P, N, I) {
  for (let t = 0; t < I.length; t += 3) {
    const a = I[t] * 3;
    const b = I[t + 1] * 3;
    const c = I[t + 2] * 3;
    const ux = P[b] - P[a];
    const uy = P[b + 1] - P[a + 1];
    const uz = P[b + 2] - P[a + 2];
    const vx = P[c] - P[a];
    const vy = P[c + 1] - P[a + 1];
    const vz = P[c + 2] - P[a + 2];
    const dot = (uy * vz - uz * vy) * N[a] + (uz * vx - ux * vz) * N[a + 1] + (ux * vy - uy * vx) * N[a + 2];
    if (dot > 0) {
      const swap = I[t + 1];
      I[t + 1] = I[t + 2];
      I[t + 2] = swap;
    }
  }
}

const NORMAL_UP = [0, 1, 0];
/** 坂の上面の法線（上る向き 0=-Z, 1=-X, 2=+Z, 3=+X。1セルで1段なので45°） */
const SLOPE_NORMALS = [
  [0, Math.SQRT1_2, Math.SQRT1_2],
  [Math.SQRT1_2, Math.SQRT1_2, 0],
  [0, Math.SQRT1_2, -Math.SQRT1_2],
  [-Math.SQRT1_2, Math.SQRT1_2, 0],
];
/**
 * 壁の向き（SIDE_NORMALS の順: 0=-Z, 1=+Z, 2=-X, 3=+X）の隣が「こちらへ上る坂」であるときの、その坂の向き。
 * 例: -Z 側の隣が +Z へ上る（向き2）なら、こちらへ上ってくる
 */
const SIDE_TO_SLOPE_BACK = [2, 0, 3, 1];

/** 坂のセルの中の位置 (u, v: 0〜1) で、低い端 0 → 高い端 1 */
function slopeAlong(code, u, v) {
  return slopeHeight(code, u, v);
}
const SIDE_NORMALS = [
  [0, 0, -1], // -Z
  [0, 0, 1], // +Z
  [-1, 0, 0], // -X
  [1, 0, 0], // +X
];

/**
 * 地形の見た目の情報源（ワールドの種類に依らない形）
 * @typedef {object} TerrainSource
 * @property {number} sizeX
 * @property {number} sizeZ
 * @property {number} border
 * @property {(x:number,z:number)=>number} topAt 正確な地面の高さ（湖は -LAKE_DEPTH、ワールド外は丘）
 * @property {(x:number,z:number)=>number} fastTopAt 遠景用（チャンクを作らずに求める）
 * @property {(x:number,z:number)=>boolean} [isDeep] 泳げない深い水か
 * @property {(x:number,z:number)=>number} biomeAt バイオーム番号
 * @property {(x:number,z:number)=>number} fastBiomeAt
 * @property {Array} biomes
 * @property {{x:number,z:number}} hubCenter
 * @property {(x:number,z:number)=>number} patch 0〜1 の草の濃淡ノイズ
 */

export class TerrainStreamer {
  /**
   * @param {BABYLON.Scene} scene
   * @param {TerrainSource} source
   * @param {object} options { nearDistance, farDistance, farStep, shadowGenerator, shadowDistance }
   */
  constructor(scene, source, options = {}) {
    this.scene = scene;
    this.source = source;
    this.nearDistance = options.nearDistance ?? 170;
    this.farDistance = options.farDistance ?? 620;
    this.farStep = options.farStep ?? 4;
    this.shadowGenerator = options.shadowGenerator ?? null;
    this.shadowDistance = options.shadowDistance ?? 70;
    this.palettes = source.biomes.map((biome) => ({
      ground: Color3.FromHexString(biome.colors?.ground ?? '#7f9660'),
      groundAlt: Color3.FromHexString(biome.colors?.groundAlt ?? '#6b8352'),
      top: Color3.FromHexString(biome.colors?.top ?? '#76885e'),
      cliff: (biome.colors?.cliff ?? ['#8a8780', '#6f6c67', '#9a958b']).map((hex) => Color3.FromHexString(hex)),
    }));
    this.hillPalette = this.palettes[source.plainsIndex ?? this.palettes.length - 1];
    this.lipColor = new Color3();
    this.slopeColor = new Color3();

    this.material = new StandardMaterial('terrain_mat', scene);
    this.material.diffuseColor = Color3.White();
    this.material.specularColor = Color3.Black();
    this.material.diffuseTexture = createDetailTexture(scene);
    // 裏向きの面は描かない（toMesh で表裏を法線の向きにそろえてある。2026-12-03 背面カリング）
    this.material.backFaceCulling = true;

    this.waterMaterial = new StandardMaterial('lake_mat', scene);
    this.waterMaterial.diffuseColor = WATER;
    this.waterMaterial.specularColor = new Color3(0.5, 0.6, 0.65);
    this.waterMaterial.specularPower = 48;
    this.waterMaterial.emissiveColor = Color3.FromHexString('#173947');
    this.waterMaterial.alpha = 0.92;

    /** チャンクキー → { mesh, water, cx, cz } */
    this.near = new Map();
    /** タイルキー → { mesh, holes } */
    this.far = new Map();
    this.queue = [];
    this.center = { x: source.hubCenter.x, z: source.hubCenter.z };
    this.lastCenterChunk = null;
    /** 近くのチャンクが見える／見えなくなったとき（木・岩・鉱床の出し入れ） */
    this.onNearChanged = null;

    // ワールドの外側に1チャンク（丘）まで描く。無限ワールド（大きさ Infinity）は負の方向にもどこまでも描く
    this.minChunk = Number.isFinite(source.sizeX) && Number.isFinite(source.sizeZ) ? -1 : -Infinity;
    this.maxChunkX = Math.ceil(source.sizeX / CHUNK_CELLS);
    this.maxChunkZ = Math.ceil(source.sizeZ / CHUNK_CELLS);
  }

  static key(a, b) {
    return `${a},${b}`;
  }

  /** 矩形 (x0,z0)-(x1,z1) と点の距離 */
  static rectDistance(px, pz, x0, z0, x1, z1) {
    const dx = Math.max(x0 - px, 0, px - x1);
    const dz = Math.max(z0 - pz, 0, pz - z1);
    return Math.hypot(dx, dz);
  }

  /** 中心から distance 以内のチャンク（キーの Set と一覧） */
  chunksWithin(px, pz, distance) {
    const list = [];
    const c0x = Math.max(this.minChunk, Math.floor((px - distance) / CHUNK_CELLS));
    const c1x = Math.min(this.maxChunkX, Math.floor((px + distance) / CHUNK_CELLS));
    const c0z = Math.max(this.minChunk, Math.floor((pz - distance) / CHUNK_CELLS));
    const c1z = Math.min(this.maxChunkZ, Math.floor((pz + distance) / CHUNK_CELLS));
    for (let cx = c0x; cx <= c1x; cx += 1) {
      for (let cz = c0z; cz <= c1z; cz += 1) {
        const d = TerrainStreamer.rectDistance(px, pz, cx * CHUNK_CELLS, cz * CHUNK_CELLS, (cx + 1) * CHUNK_CELLS, (cz + 1) * CHUNK_CELLS);
        if (d <= distance) list.push({ cx, cz, d });
      }
    }
    list.sort((a, b) => a.d - b.d);
    return list;
  }

  /**
   * 見ている中心を変えて、必要なメッシュを作る・捨てる
   * @param {number} budgetMs このフレームで作ってよい時間（Infinity なら全部）
   */
  update(px, pz, budgetMs = 4) {
    this.center.x = px;
    this.center.z = pz;
    const cellKey = `${Math.floor(px / 16)},${Math.floor(pz / 16)}`;
    if (cellKey !== this.lastCenterChunk) {
      this.lastCenterChunk = cellKey;
      this.plan();
    }
    const start = performance.now();
    while (this.queue.length) {
      const job = this.queue.shift();
      job();
      if (performance.now() - start > budgetMs) break;
    }
  }

  /** どのチャンク・タイルを出すかを決め、作る仕事を積む */
  plan() {
    const { x: px, z: pz } = this.center;
    const wanted = this.chunksWithin(px, pz, this.nearDistance);
    const wantedKeys = new Set(wanted.map((c) => TerrainStreamer.key(c.cx, c.cz)));
    // 遠くなったチャンクを捨てる（少し余裕を持たせて、行ったり来たりで作り直さない）
    for (const [key, entry] of this.near) {
      if (wantedKeys.has(key)) continue;
      const d = TerrainStreamer.rectDistance(px, pz, entry.cx * CHUNK_CELLS, entry.cz * CHUNK_CELLS, (entry.cx + 1) * CHUNK_CELLS, (entry.cz + 1) * CHUNK_CELLS);
      if (d < this.nearDistance + 40) {
        wantedKeys.add(key);
        continue;
      }
      entry.mesh?.dispose();
      entry.water?.dispose();
      this.near.delete(key);
    }
    this.queue = [];
    this.plannedJobs = 0;
    for (const c of wanted) {
      const key = TerrainStreamer.key(c.cx, c.cz);
      if (this.near.has(key)) continue;
      this.queue.push(() => this.buildNear(c.cx, c.cz));
    }
    this.nearKeys = wantedKeys;
    // 遠景タイル
    const tiles = [];
    const t0x = Math.floor((px - this.farDistance) / FAR_TILE_CELLS);
    const t1x = Math.floor((px + this.farDistance) / FAR_TILE_CELLS);
    const t0z = Math.floor((pz - this.farDistance) / FAR_TILE_CELLS);
    const t1z = Math.floor((pz + this.farDistance) / FAR_TILE_CELLS);
    const tileMin = Math.floor((this.minChunk * CHUNK_CELLS) / FAR_TILE_CELLS);
    for (let tx = Math.max(tileMin, t0x); tx <= t1x; tx += 1) {
      for (let tz = Math.max(tileMin, t0z); tz <= t1z; tz += 1) {
        if (tx * FAR_TILE_CELLS > this.source.sizeX + CHUNK_CELLS * 2 || tz * FAR_TILE_CELLS > this.source.sizeZ + CHUNK_CELLS * 2) continue;
        const d = TerrainStreamer.rectDistance(px, pz, tx * FAR_TILE_CELLS, tz * FAR_TILE_CELLS, (tx + 1) * FAR_TILE_CELLS, (tz + 1) * FAR_TILE_CELLS);
        if (d <= this.farDistance) tiles.push({ tx, tz, d });
      }
    }
    const tileKeys = new Set(tiles.map((t) => TerrainStreamer.key(t.tx, t.tz)));
    for (const [key, entry] of this.far) {
      if (tileKeys.has(key)) continue;
      entry.mesh?.dispose();
      this.far.delete(key);
    }
    tiles.sort((a, b) => a.d - b.d);
    for (const t of tiles) {
      const holes = this.holeSignature(t.tx, t.tz, wantedKeys);
      const key = TerrainStreamer.key(t.tx, t.tz);
      const entry = this.far.get(key);
      if (entry && entry.holes === holes) continue;
      this.queue.push(() => this.buildFar(t.tx, t.tz, wantedKeys));
    }
    this.plannedJobs = this.queue.length;
    this.onNearChanged?.();
  }

  /** タイルの中で近くのチャンクが描く所（穴）の印 */
  holeSignature(tx, tz, nearKeys) {
    let signature = '';
    const per = FAR_TILE_CELLS / CHUNK_CELLS;
    for (let i = 0; i < per; i += 1) {
      for (let j = 0; j < per; j += 1) signature += nearKeys.has(TerrainStreamer.key(tx * per + i, tz * per + j)) ? '1' : '0';
    }
    return signature;
  }

  /** 全部作り終えるまで待つ（起動直後・ワープ直後） */
  flush(px, pz) {
    this.lastCenterChunk = null;
    this.update(px, pz, Infinity);
  }

  get pending() {
    return this.queue.length;
  }

  /* ---------------- 色 ---------------- */

  /** 上面の基本色（バイオーム・高さ・草の濃淡） */
  topColor(x, z, top, biomeIndex, out) {
    const source = this.source;
    const inside = x >= source.border && z >= source.border && x < source.sizeX - source.border && z < source.sizeZ - source.border;
    const palette = inside ? this.palettes[biomeIndex] ?? this.hillPalette : this.hillPalette;
    const patch = source.patch(x + 0.5, z + 0.5);
    if (top < 0) {
      out.copyFrom(LAKE_BED);
      return out;
    }
    if (top > 0.5 && inside) Color3.LerpToRef(palette.top, palette.groundAlt, patch > 0.55 ? 0.35 : 0, out);
    else {
      Color3.LerpToRef(palette.groundAlt, palette.ground, Math.min(1, Math.max(0, (patch - 0.3) * 2)), out);
      if (patch > 0.72) Color3.LerpToRef(out, DRY, (patch - 0.72) * 3.5, out);
      if (inside && top < 0.5) {
        const hubDistance = Math.hypot(x + 0.5 - source.hubCenter.x, z + 0.5 - source.hubCenter.z);
        if (hubDistance < 5.5 + patch * 1.5) Color3.LerpToRef(DIRT, out, hubDistance < 4.6 ? 0 : 0.5, out);
      }
      if (patch < 0.2) Color3.LerpToRef(out, DIRT_DARK, 0.5, out);
    }
    // 高さ: 低い所は暗く、高い所ほど明るく黄みがかり（等高の段が色で分かる）、もっと高い所は岩っぽく、山頂は白っぽく
    const lift = 0.82 + Math.min(1, top / 10) * 0.26 + (Math.floor(top) % 2) * 0.025;
    out.scaleToRef(lift, out);
    if (top > 0.5) Color3.LerpToRef(out, HIGHLAND, Math.min(0.3, top / 24), out);
    if (top > 8) Color3.LerpToRef(out, ROCK, Math.min(0.65, (top - 8) / 16), out);
    if (top > 22) Color3.LerpToRef(out, SNOW, Math.min(0.85, (top - 22) / 8), out);
    return out;
  }

  cliffColor(top, y, biomeIndex, inside, out) {
    const palette = inside ? this.palettes[biomeIndex] ?? this.hillPalette : this.hillPalette;
    const bands = palette.cliff;
    out.copyFrom(bands[((Math.floor(y) % bands.length) + bands.length) % bands.length]);
    if (top > 22) Color3.LerpToRef(out, SNOW, 0.25, out);
    return out;
  }

  /* ---------------- メッシュ作り ---------------- */

  /**
   * 区画（x0,z0 から count×count ブロック、1ブロック = step セル）の地形を作る
   * 平らな所（周りも含めて同じ高さの 4×4 ブロック）は1枚にまとめて、三角形の数を減らす。
   * @param {(i:number,j:number)=>boolean} [skip] 穴にするブロック
   * @param {boolean} fine 近くの正確な地形（step=1）か
   */
  buildRegion(x0, z0, count, step, fine, skip = null) {
    const source = this.source;
    const pad = count + 2;
    const tops = new Float32Array(pad * pad);
    const biomes = new Uint8Array(pad * pad);
    const holes = new Uint8Array(pad * pad);
    // 斜面（近くの正確な地形だけ）: 上る向き 0=-Z, 1=-X, 2=+Z, 3=+X（RAIL_DIRS と同じ）、なければ -1
    const slopes = new Int8Array(pad * pad).fill(-1);
    const withSlopes = fine && Boolean(source.slopeAt);
    const topAt = fine ? source.topAt : source.fastTopAt;
    const biomeAt = fine ? source.biomeAt : source.fastBiomeAt;
    const half = Math.floor(step / 2);
    for (let j = -1; j <= count; j += 1) {
      for (let i = -1; i <= count; i += 1) {
        const index = (j + 1) * pad + (i + 1);
        const x = x0 + i * step + half;
        const z = z0 + j * step + half;
        const outer = i < 0 || j < 0 || i >= count || j >= count;
        if (outer && !fine) {
          holes[index] = 1; // タイルの外はスカートで閉じる
          continue;
        }
        // 外周の1列は隣のチャンクの値。隣のチャンクを丸ごと作らずに済むよう、生成の式から直接求める
        tops[index] = outer ? source.fastTopAt(x, z) : topAt(x, z);
        biomes[index] = outer ? source.fastBiomeAt(x, z) : biomeAt(x, z);
        if (!outer && skip?.(i, j)) holes[index] = 1;
        if (fine && source.isCaveOpening?.(x, z)) holes[index] = 2; // 洞窟の入口の穴。穴の中の壁は caveRenderer が描く
        if (withSlopes) slopes[index] = outer ? source.fastSlopeAt(x, z) : source.slopeAt(x, z);
      }
    }
    const builder = new MeshBuilderData();
    const water = fine ? new MeshBuilderData() : null;
    const color = new Color3();
    const c00 = new Color3();
    const cliffTop = new Color3();
    const colors = new Array(12);
    const uv = new Array(8);
    const pos = new Array(12);
    const waterColors = new Array(12);
    const topOf = (i, j) => tops[(j + 1) * pad + (i + 1)];
    const isHole = (i, j) => holes[(j + 1) * pad + (i + 1)] > 0;
    const isCaveOpening = (i, j) => holes[(j + 1) * pad + (i + 1)] === 2;
    const slopeOf = (i, j) => slopes[(j + 1) * pad + (i + 1)];
    const s = step;
    const border = source.border;
    const hub = source.hubCenter;
    const G = 4;
    const done = new Uint8Array(count * count);

    // 平らなまとまり（G×G、周りの1列も同じ高さ・穴なし）を1枚の四角形にする
    for (let gj = 0; gj + G <= count; gj += G) {
      for (let gi = 0; gi + G <= count; gi += G) {
        const top = topOf(gi, gj);
        let flat = true;
        for (let j = gj - 1; j <= gj + G && flat; j += 1) {
          for (let i = gi - 1; i <= gi + G; i += 1) {
            if (isHole(i, j) || topOf(i, j) !== top || (i >= gi && j >= gj && i < gi + G && j < gj + G && slopeOf(i, j) >= 0)) {
              flat = false;
              break;
            }
          }
        }
        if (!flat) continue;
        const x = x0 + gi * s;
        const z = z0 + gj * s;
        const size = G * s;
        if (Math.hypot(x + size / 2 - hub.x, z + size / 2 - hub.z) < 10 + size) continue; // Hub 周りの土の広場は細かく描く
        // 角の色は角のブロックの色（バイオームの境目もなめらかにつながる）
        const cornerCells = [[gi, gj], [gi, gj + G - 1], [gi + G - 1, gj + G - 1], [gi + G - 1, gj]];
        for (let k = 0; k < 4; k += 1) {
          const [ci, cj] = cornerCells[k];
          this.topColor(x0 + ci * s, z0 + cj * s, top, biomes[(cj + 1) * pad + (ci + 1)], c00);
          colors[k * 3] = c00.r;
          colors[k * 3 + 1] = c00.g;
          colors[k * 3 + 2] = c00.b;
        }
        pos[0] = x; pos[1] = top; pos[2] = z;
        pos[3] = x; pos[4] = top; pos[5] = z + size;
        pos[6] = x + size; pos[7] = top; pos[8] = z + size;
        pos[9] = x + size; pos[10] = top; pos[11] = z;
        uv[0] = x / 2; uv[1] = z / 2;
        uv[2] = x / 2; uv[3] = (z + size) / 2;
        uv[4] = (x + size) / 2; uv[5] = (z + size) / 2;
        uv[6] = (x + size) / 2; uv[7] = z / 2;
        builder.quad(pos, NORMAL_UP, colors, uv);
        if (top < 0 && water) this.waterColor(cornerCells.map(([ci, cj]) => [x0 + ci * s, z0 + cj * s]), waterColors);
        if (top < 0 && water) water.quad([x, -0.1, z, x, -0.1, z + size, x + size, -0.1, z + size, x + size, -0.1, z], NORMAL_UP, waterColors, uv);
        for (let j = gj; j < gj + G; j += 1) for (let i = gi; i < gi + G; i += 1) done[j * count + i] = 1;
      }
    }

    for (let j = 0; j < count; j += 1) {
      for (let i = 0; i < count; i += 1) {
        if (done[j * count + i] || isHole(i, j)) continue;
        const x = x0 + i * s;
        const z = z0 + j * s;
        const top = topOf(i, j);
        const biome = biomes[(j + 1) * pad + (i + 1)];
        const inside = x >= border && z >= border && x < source.sizeX - border && z < source.sizeZ - border;
        if (slopeOf(i, j) >= 0) {
          this.buildSlopeCell(builder, i, j, x, z, top, slopeOf(i, j), biome, inside, topOf, isHole, count, fine, colors, uv, pos, slopeOf);
          continue;
        }
        this.topColor(x, z, top, biome, c00);
        // 角ごとの陰（周りの高いブロックの数）と縁の明るさ（低い隣）
        // 角の順: (x,z) (x,z+1) (x+1,z+1) (x+1,z)
        for (let k = 0; k < 4; k += 1) {
          const ci = k < 2 ? -1 : 1;
          const cj = k === 0 || k === 3 ? -1 : 1;
          const sideA = isHole(i + ci, j) ? top : topOf(i + ci, j);
          const sideB = isHole(i, j + cj) ? top : topOf(i, j + cj);
          const diag = isHole(i + ci, j + cj) ? top : topOf(i + ci, j + cj);
          let shade = 1;
          if (sideA > top + 0.1) shade -= 0.15;
          if (sideB > top + 0.1) shade -= 0.15;
          if (diag > top + 0.1 && sideA <= top + 0.1 && sideB <= top + 0.1) shade -= 0.08;
          if (sideA < top - 0.1 || sideB < top - 0.1) shade += 0.13; // 崖の縁を明るく
          colors[k * 3] = Math.min(1, c00.r * shade);
          colors[k * 3 + 1] = Math.min(1, c00.g * shade);
          colors[k * 3 + 2] = Math.min(1, c00.b * shade);
        }
        pos[0] = x; pos[1] = top; pos[2] = z;
        pos[3] = x; pos[4] = top; pos[5] = z + s;
        pos[6] = x + s; pos[7] = top; pos[8] = z + s;
        pos[9] = x + s; pos[10] = top; pos[11] = z;
        uv[0] = x / 2; uv[1] = z / 2;
        uv[2] = x / 2; uv[3] = (z + s) / 2;
        uv[4] = (x + s) / 2; uv[5] = (z + s) / 2;
        uv[6] = (x + s) / 2; uv[7] = z / 2;
        builder.quad(pos, NORMAL_UP, colors, uv);
        this.lipColor.set(Math.min(1, c00.r * 1.3 + 0.04), Math.min(1, c00.g * 1.3 + 0.04), Math.min(1, c00.b * 1.25 + 0.03));
        if (top < 0 && water) this.waterColor([[x, z], [x, z], [x, z], [x, z]], waterColors);
        if (top < 0 && water) water.quad([x, -0.1, z, x, -0.1, z + s, x + s, -0.1, z + s, x + s, -0.1, z], NORMAL_UP, waterColors, uv);
        // 低い隣に向けた崖。穴・区画の外に向けてはスカート（下まで）
        for (let dir = 0; dir < 4; dir += 1) {
          let ni = i;
          let nj = j;
          let ax;
          let az;
          let bx;
          let bz;
          if (dir === 0) { nj = j - 1; ax = x + s; az = z; bx = x; bz = z; }
          else if (dir === 1) { nj = j + 1; ax = x; az = z + s; bx = x + s; bz = z + s; }
          else if (dir === 2) { ni = i - 1; ax = x; az = z; bx = x; bz = z + s; }
          else { ni = i + 1; ax = x + s; az = z + s; bx = x + s; bz = z; }
          const outer = ni < 0 || nj < 0 || ni >= count || nj >= count;
          if (isCaveOpening(ni, nj)) continue;
          if (isHole(ni, nj)) {
            this.cliffColor(top, top - 1, biome, inside, cliffTop);
            c00.copyFrom(cliffTop).scaleToRef(0.72, c00);
            this.pushWall(builder, ax, az, bx, bz, Math.min(top, this.skirtBottom(x, z, s)), top, dir, c00, cliffTop, colors, uv, pos);
            continue;
          }
          const low = topOf(ni, nj);
          // 近くのチャンクの外周: 隣が遠景（粗い地形）になっても隙間が見えないよう、下まで壁を垂らす
          if (outer && fine) {
            const from = Math.min(top, low);
            const bottom = this.skirtBottom(x, z, s);
            if (from > bottom) {
              this.cliffColor(from, from - 1, biome, inside, cliffTop);
              c00.copyFrom(cliffTop).scaleToRef(0.72, c00);
              this.pushWall(builder, ax, az, bx, bz, bottom, from, dir, c00, cliffTop, colors, uv, pos);
            }
          }
          if (low >= top - 0.001) continue;
          // 隣が自分の方へ上る坂なら、縁はなめらかにつながる（帯を描かない。壁は坂の下に隠れる）
          // （角の坂も含め、隣の坂の面がこの辺の両端で自分の高さまで届いていれば帯を描かない）
          const neighborSlope = slopeOf(ni, nj);
          if (neighborSlope >= 0 && fine) {
            const nx0 = x + (ni - i) * s;
            const nz0 = z + (nj - j) * s;
            const ha = low + slopeAlong(neighborSlope, (ax - nx0) / s, (az - nz0) / s);
            const hb = low + slopeAlong(neighborSlope, (bx - nx0) / s, (bz - nz0) / s);
            if (ha >= top - 0.001 && hb >= top - 0.001) continue;
          } else if (neighborSlope >= 0 && neighborSlope === SIDE_TO_SLOPE_BACK[dir] && low + 1 >= top - 0.001) continue;
          // 崖の縁に明るい細い帯（面取りの光）。段の輪郭がくっきり見える
          if (top >= 0) this.pushLip(builder, ax, az, bx, bz, top, dir, s, colors, uv, pos);
          // 1ブロックごとに帯（地層）。上ほど明るく、足元は暗い
          for (let y = low; y < top - 0.001;) {
            const y1 = Math.min(top, Math.floor(y + 1e-6) + 1);
            const band = top < 0 ? LAKE_BED : this.cliffColor(top, y, biome, inside, color);
            const span = Math.max(1, top - low);
            const dark0 = 0.6 + 0.3 * Math.min(1, (y - low) / span);
            const dark1 = 0.6 + 0.3 * Math.min(1, (y1 - low) / span);
            c00.set(band.r * dark0, band.g * dark0, band.b * dark0);
            cliffTop.set(band.r * dark1, band.g * dark1, band.b * dark1);
            this.pushWall(builder, ax, az, bx, bz, y, y1, dir, c00, cliffTop, colors, uv, pos);
            y = y1;
          }
        }
      }
    }
    return { builder, water };
  }

  /**
   * 坂のセル（1セルで1段上がる）。上面は傾いた四角形、横と下の端は低い隣まで壁を垂らす
   */
  buildSlopeCell(builder, i, j, x, z, top, dir, biome, inside, topOf, isHole, count, fine, colors, uv, pos, slopeOf = null) {
    const c = this.slopeColor;
    this.topColor(x, z, top + 0.5, biome, c);
    // 坂の上面: 角の高さ（角の順: (x,z) (x,z+1) (x+1,z+1) (x+1,z)）
    const corner = [[0, 0], [0, 1], [1, 1], [1, 0]];
    for (let k = 0; k < 4; k += 1) {
      const [u, v] = corner[k];
      const along = slopeAlong(dir, u, v);
      pos[k * 3] = x + u;
      pos[k * 3 + 1] = top + along;
      pos[k * 3 + 2] = z + v;
      // 低い側は少し暗く、高い側は明るく（上り坂だと分かる）
      const shade = 0.93 + along * 0.12;
      colors[k * 3] = Math.min(1, c.r * shade);
      colors[k * 3 + 1] = Math.min(1, c.g * shade);
      colors[k * 3 + 2] = Math.min(1, c.b * shade);
      uv[k * 2] = (x + u) / 2;
      uv[k * 2 + 1] = (z + v) / 2;
    }
    if (slopeKind(dir) === 'ramp') builder.quad(pos, SLOPE_NORMALS[dir], colors, uv);
    else this.pushSlopeTriangles(builder, dir, pos, colors, uv);
    // 横・下の端の壁（隣が低い所だけ）。上の端は隣と同じ高さなので壁はない
    const wallTop = new Color3();
    const wallBottom = new Color3();
    for (let side = 0; side < 4; side += 1) {
      let ni = i;
      let nj = j;
      let ax;
      let az;
      let bx;
      let bz;
      if (side === 0) { nj = j - 1; ax = x + 1; az = z; bx = x; bz = z; }
      else if (side === 1) { nj = j + 1; ax = x; az = z + 1; bx = x + 1; bz = z + 1; }
      else if (side === 2) { ni = i - 1; ax = x; az = z; bx = x; bz = z + 1; }
      else { ni = i + 1; ax = x + 1; az = z + 1; bx = x + 1; bz = z; }
      const ya = top + slopeAlong(dir, ax - x, az - z);
      const yb = top + slopeAlong(dir, bx - x, bz - z);
      const outer = ni < 0 || nj < 0 || ni >= count || nj >= count;
      let low = isHole(ni, nj) ? Math.min(top, this.skirtBottom(x, z, 1)) : topOf(ni, nj);
      if (outer && fine) low = Math.min(low, this.skirtBottom(x, z, 1));
      if (low >= Math.max(ya, yb) - 0.001) continue;
      // 隣も坂（角の坂のとなりなど）で、この辺で面がつながっていれば壁はいらない
      const neighborSlope = !outer && !isHole(ni, nj) && slopeOf ? slopeOf(ni, nj) : -1;
      if (neighborSlope >= 0) {
        const na = low + slopeAlong(neighborSlope, ax - (x + ni - i), az - (z + nj - j));
        const nb = low + slopeAlong(neighborSlope, bx - (x + ni - i), bz - (z + nj - j));
        if (na >= ya - 0.001 && nb >= yb - 0.001) continue;
      }
      this.cliffColor(top, top, biome, inside, wallTop);
      wallTop.scaleToRef(0.9, wallTop);
      wallTop.scaleToRef(0.66, wallBottom);
      pos[0] = ax; pos[1] = Math.min(low, ya); pos[2] = az;
      pos[3] = ax; pos[4] = ya; pos[5] = az;
      pos[6] = bx; pos[7] = yb; pos[8] = bz;
      pos[9] = bx; pos[10] = Math.min(low, yb); pos[11] = bz;
      for (const k of [0, 3]) {
        colors[k * 3] = wallBottom.r;
        colors[k * 3 + 1] = wallBottom.g;
        colors[k * 3 + 2] = wallBottom.b;
      }
      for (const k of [1, 2]) {
        colors[k * 3] = wallTop.r;
        colors[k * 3 + 1] = wallTop.g;
        colors[k * 3 + 2] = wallTop.b;
      }
      const ua = (ax + az) / 2;
      const ub = (bx + bz) / 2;
      uv[0] = ua; uv[1] = pos[1] / 2;
      uv[2] = ua; uv[3] = ya / 2;
      uv[4] = ub; uv[5] = yb / 2;
      uv[6] = ub; uv[7] = pos[10] / 2;
      builder.quad(pos, SIDE_NORMALS[side], colors, uv);
    }
  }

  /**
   * 角の坂の上面（2枚の三角形。外角は高い角、内角は低い角を通る対角線で分ける）。
   * pos / colors / uv は角の順 (x,z) (x,z+1) (x+1,z+1) (x+1,z) の4頂点。三角形は4頂点目を3頂点目と同じにした四角形で描く
   */
  pushSlopeTriangles(builder, code, pos, colors, uv) {
    const k0 = diagonalStart(code);
    const p = new Array(12);
    const c = new Array(12);
    const t = new Array(8);
    for (const tri of [[k0, (k0 + 1) % 4, (k0 + 2) % 4], [k0, (k0 + 2) % 4, (k0 + 3) % 4]]) {
      const order = [tri[0], tri[1], tri[2], tri[2]];
      order.forEach((k, slot) => {
        for (let a = 0; a < 3; a += 1) {
          p[slot * 3 + a] = pos[k * 3 + a];
          c[slot * 3 + a] = colors[k * 3 + a];
        }
        t[slot * 2] = uv[k * 2];
        t[slot * 2 + 1] = uv[k * 2 + 1];
      });
      // 面の法線（上向きにそろえる）
      const ux = p[3] - p[0]; const uy = p[4] - p[1]; const uz = p[5] - p[2];
      const vx = p[6] - p[0]; const vy = p[7] - p[1]; const vz = p[8] - p[2];
      let nx = uy * vz - uz * vy;
      let ny = uz * vx - ux * vz;
      let nz = ux * vy - uy * vx;
      const len = Math.hypot(nx, ny, nz) || 1;
      const flip = ny < 0 ? -1 : 1;
      nx = (nx / len) * flip; ny = (ny / len) * flip; nz = (nz / len) * flip;
      builder.quad(p, [nx, ny, nz], c, t);
    }
  }

  /** 崖の縁の明るい帯（上面の端に沿った細い四角形）。色は直前の上面の角の色を明るくしたもの */
  pushLip(builder, ax, az, bx, bz, top, dir, step, colors, uv, pos) {
    const w = 0.09 * Math.min(step, 2);
    const inward = [[0, 1], [0, -1], [1, 0], [-1, 0]][dir];
    const y = top + 0.004;
    pos[0] = ax; pos[1] = y; pos[2] = az;
    pos[3] = ax + inward[0] * w; pos[4] = y; pos[5] = az + inward[1] * w;
    pos[6] = bx + inward[0] * w; pos[7] = y; pos[8] = bz + inward[1] * w;
    pos[9] = bx; pos[10] = y; pos[11] = bz;
    const lip = this.lipColor;
    for (let k = 0; k < 4; k += 1) {
      colors[k * 3] = lip.r;
      colors[k * 3 + 1] = lip.g;
      colors[k * 3 + 2] = lip.b;
    }
    for (let k = 0; k < 8; k += 1) uv[k] = 0.25;
    builder.quad(pos, NORMAL_UP, colors, uv);
  }

  pushWall(builder, ax, az, bx, bz, y0, y1, dir, bottomColor, topColor, colors, uv, pos) {
    pos[0] = ax; pos[1] = y0; pos[2] = az;
    pos[3] = ax; pos[4] = y1; pos[5] = az;
    pos[6] = bx; pos[7] = y1; pos[8] = bz;
    pos[9] = bx; pos[10] = y0; pos[11] = bz;
    for (const k of [0, 3]) {
      colors[k * 3] = bottomColor.r;
      colors[k * 3 + 1] = bottomColor.g;
      colors[k * 3 + 2] = bottomColor.b;
    }
    for (const k of [1, 2]) {
      colors[k * 3] = topColor.r;
      colors[k * 3 + 1] = topColor.g;
      colors[k * 3 + 2] = topColor.b;
    }
    const ua = (ax + az) / 2;
    const ub = (bx + bz) / 2;
    uv[0] = ua; uv[1] = y0 / 2;
    uv[2] = ua; uv[3] = y1 / 2;
    uv[4] = ub; uv[5] = y1 / 2;
    uv[6] = ub; uv[7] = y0 / 2;
    builder.quad(pos, SIDE_NORMALS[dir], colors, uv);
  }

  /** 水面の頂点の色。泳げない深い水（isDeep）は暗い色にして、浅い水と見分けられるようにする（2026-12-23） */
  waterColor(cells, out) {
    cells.forEach(([x, z], k) => {
      const tint = this.source.isDeep?.(x, z) ? DEEP_WATER_TINT : SHALLOW_WATER_TINT;
      for (let a = 0; a < 3; a += 1) out[k * 3 + a] = tint[a];
    });
  }

  buildNear(cx, cz) {
    const key = TerrainStreamer.key(cx, cz);
    if (this.near.has(key)) return;
    const { builder, water } = this.buildRegion(cx * CHUNK_CELLS, cz * CHUNK_CELLS, CHUNK_CELLS, 1, true);
    const mesh = builder.toMesh(`terrain_${key}`, this.scene, this.material);
    const waterMesh = water?.toMesh(`lake_${key}`, this.scene, this.waterMaterial) ?? null;
    if (waterMesh) waterMesh.receiveShadows = true;
    this.near.set(key, { mesh, water: waterMesh, cx, cz });
    this.updateShadowCasters();
  }

  /** 区画の縁の壁を垂らす深さ */
  skirtBottom(x, z, size) {
    return this.source.skirtBottom?.(x, z, size) ?? -1.5;
  }

  /** 近くの地形を作り直す（洞窟の入口がずれたとき） */
  rebuildNear() {
    for (const entry of this.near.values()) {
      entry.mesh?.dispose();
      entry.water?.dispose();
    }
    this.near.clear();
    this.lastCenterChunk = null;
  }

  buildFar(tx, tz, nearKeys) {
    const key = TerrainStreamer.key(tx, tz);
    const per = FAR_TILE_CELLS / CHUNK_CELLS;
    const step = this.farStep;
    const count = FAR_TILE_CELLS / step;
    const blocksPerChunk = CHUNK_CELLS / step;
    const holes = this.holeSignature(tx, tz, nearKeys);
    const skip = (i, j) => holes[Math.floor(i / blocksPerChunk) * per + Math.floor(j / blocksPerChunk)] === '1';
    const { builder } = this.buildRegion(tx * FAR_TILE_CELLS, tz * FAR_TILE_CELLS, count, step, false, skip);
    const old = this.far.get(key);
    old?.mesh?.dispose();
    const mesh = builder.toMesh(`terrain_far_${key}`, this.scene, this.material);
    if (mesh) mesh.position.y = -0.02; // 近くの地形と重なってちらつかないよう、ごくわずかに下げる
    this.far.set(key, { mesh, holes });
  }

  /** 影を落とす地形（カメラの近くのチャンクだけ。崖の影で高さが分かる） */
  updateShadowCasters() {
    if (!this.shadowGenerator) return;
    const map = this.shadowGenerator.getShadowMap();
    if (!map) return;
    const list = map.renderList;
    const { x: px, z: pz } = this.center;
    for (const entry of this.near.values()) {
      if (!entry.mesh) continue;
      const d = TerrainStreamer.rectDistance(px, pz, entry.cx * CHUNK_CELLS, entry.cz * CHUNK_CELLS, (entry.cx + 1) * CHUNK_CELLS, (entry.cz + 1) * CHUNK_CELLS);
      const index = list.indexOf(entry.mesh);
      if (d <= this.shadowDistance && index < 0) list.push(entry.mesh);
      else if (d > this.shadowDistance && index >= 0) list.splice(index, 1);
    }
    // 捨てたメッシュは外す
    for (let i = list.length - 1; i >= 0; i -= 1) if (list[i].isDisposed?.()) list.splice(i, 1);
  }
}
