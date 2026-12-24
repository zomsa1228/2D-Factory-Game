/**
 * itemModels.js
 * アイテムごとのローポリ3Dモデル。
 *
 * - ベルト上のアイテム（BeltItemRenderer）と、UIのアイコン（itemIcons.js で一度だけ描いて画像にする）の両方がこれを使う。
 * - 1アイテム = 部品を頂点カラーで塗って1メッシュに結合（modelKit と同じ作り方）。ベルトでは種類ごとに thin instance で大量に描く。
 * - 座標: 底面 y=0、中心 x=z=0、長い向きは +Z（＝ベルトの進む向き）。横幅はおおむね 0.28 以内（ベルト幅に収まる）。
 * - 未定義のアイテムは、アイテムの色の木箱で表示する（Mod で追加したアイテムなど）。
 */
import { ModelKit, paint } from './modelKit.js';
import { buildSiteModel } from './siteModels.js';
import SITE_ITEMS from '../../assets/site/itemModelData.js';

const { MeshBuilder, Mesh, VertexData, VertexBuffer } = BABYLON;

/* ---------- 色の補助 ---------- */
function shade(hex, k) {
  const n = parseInt(hex.slice(1), 16);
  const c = (v) => Math.max(0, Math.min(255, Math.round(v * k))).toString(16).padStart(2, '0');
  return `#${c((n >> 16) & 255)}${c((n >> 8) & 255)}${c(n & 255)}`;
}

const STEEL = '#b7c0c9';
const DARK = '#2a2f35';
const GUNMETAL = '#4a525b';
const COPPER = '#c8743a';
const BRASS = '#d6b04a';
const CYAN = '#7fd6ff';
const ORANGE = '#f08a2c';

/* ---------- ItemKit: ModelKit に小物用の形を足したもの ---------- */
class ItemKit extends ModelKit {
  /**
   * 多角形を押し出した柱。outline は [x, z] の配列。top で上面を縮める（インゴットの台形など）
   */
  prism(hex, outline, height, x = 0, y = 0, z = 0, options = {}) {
    const top = options.top ?? 1;
    const positions = [];
    const tri = (a, b, c) => positions.push(...a, ...b, ...c);
    const n = outline.length;
    const cx = outline.reduce((s, p) => s + p[0], 0) / n;
    const cz = outline.reduce((s, p) => s + p[1], 0) / n;
    const up = ([px, pz]) => [cx + (px - cx) * top, height, cz + (pz - cz) * (options.topZ ?? top)];
    for (let i = 0; i < n; i += 1) {
      const a = outline[i];
      const b = outline[(i + 1) % n];
      const a0 = [a[0], 0, a[1]];
      const b0 = [b[0], 0, b[1]];
      const a1 = up(a);
      const b1 = up(b);
      tri(a0, b1, b0);
      tri(a0, a1, b1);
      tri([cx, height, cz], b1, a1);
      tri([cx, 0, cz], a0, b0);
    }
    this.pushCustom(hex, positions, x, y, z, options);
  }

  /** 角を面取りした長方形の板・箱（八角形の押し出し） */
  slab(hex, width, height, depth, chamfer, x = 0, y = 0, z = 0, options = {}) {
    const w = width / 2;
    const d = depth / 2;
    const c = Math.min(chamfer, w * 0.9, d * 0.9);
    const outline = [[-w + c, -d], [w - c, -d], [w, -d + c], [w, d - c], [w - c, d], [-w + c, d], [-w, d - c], [-w, -d + c]];
    this.prism(hex, outline, height, x, y, z, options);
  }

  /** 平らな台形の柱（インゴット） */
  taper(hex, width, height, depth, top, x = 0, y = 0, z = 0, options = {}) {
    const w = width / 2;
    const d = depth / 2;
    this.prism(hex, [[-w, -d], [w, -d], [w, d], [-w, d]], height, x, y, z, { ...options, top, topZ: options.topZ ?? (1 - (1 - top) * 0.5) });
  }

  pushCustom(hex, positions, x, y, z, options) {
    let indices = [];
    for (let i = 0; i < positions.length / 3; i += 1) indices.push(i);
    let normals = [];
    VertexData.ComputeNormals(positions, indices, normals);
    // 3つ目の三角形（上面）の法線が下向きなら、全体の巻き方向を反転
    if (normals[(2 * 3) * 3 + 1] < 0) {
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
    const mesh = new Mesh(`${this.name}_prism`, this.scene);
    data.applyToMesh(mesh);
    paint(mesh, hex, options.shade);
    this.applyTransform(mesh, x, y, z, options);
    this.parts.push(mesh);
    return mesh;
  }

  /** ごつごつした石（頂点を位置から決まる乱数で押し出す。同じ位置の頂点は同じだけ動くので割れない） */
  rock(hex, radius, x, y, z, seed = 1, options = {}) {
    const mesh = MeshBuilder.CreateIcoSphere(`${this.name}_rock`, { radius, subdivisions: options.subdivisions ?? 1, flat: true }, this.scene);
    const positions = mesh.getVerticesData(VertexBuffer.PositionKind);
    const rough = options.rough ?? 0.35;
    for (let i = 0; i < positions.length; i += 3) {
      const h = hash3(positions[i], positions[i + 1], positions[i + 2], seed);
      const k = 1 + (h - 0.5) * rough * 2;
      positions[i] *= k;
      positions[i + 1] *= k;
      positions[i + 2] *= k;
    }
    mesh.setVerticesData(VertexBuffer.PositionKind, positions);
    const indices = mesh.getIndices();
    const normals = [];
    VertexData.ComputeNormals(positions, indices, normals);
    mesh.setVerticesData(VertexBuffer.NormalKind, normals);
    paint(mesh, hex, options.shade);
    this.applyTransform(mesh, x, y, z, options);
    this.parts.push(mesh);
    return mesh;
  }

  /** 輪（ケーブルの巻き）。水平に寝かせる。y は中心の高さ */
  ring(hex, diameter, thickness, x, y, z, options = {}) {
    const mesh = MeshBuilder.CreateTorus(`${this.name}_ring`, { diameter, thickness, tessellation: options.tessellation ?? 12 }, this.scene);
    mesh.convertToFlatShadedMesh();
    paint(mesh, hex, options.shade);
    this.applyTransform(mesh, x, y, z, options);
    this.parts.push(mesh);
    return mesh;
  }
}

function hash3(x, y, z, seed) {
  const s = Math.sin(Math.round(x * 1000) * 12.9898 + Math.round(y * 1000) * 78.233 + Math.round(z * 1000) * 37.719 + seed * 4.1414) * 43758.5453;
  return s - Math.floor(s);
}

/* ---------- 形の部品 ---------- */

/** 鉱石・塊の山（3〜4個の石） */
function orePile(k, main, accent, seed, options = {}) {
  const r = options.size ?? 1;
  const sub = options.subdivisions ?? 1;
  const rough = options.rough ?? 0.35;
  k.rock(main, 0.078 * r, -0.04, 0.062 * r, 0.025, seed, { subdivisions: sub, rough, sy: 0.82 });
  k.rock(shade(main, 0.86), 0.066 * r, 0.055, 0.05 * r, -0.03, seed + 1, { subdivisions: sub, rough, sy: 0.8 });
  k.rock(shade(main, 1.1), 0.054 * r, 0.02, 0.042 * r, 0.085, seed + 2, { subdivisions: sub, rough, sy: 0.85 });
  if (accent) k.rock(accent, 0.036 * r, -0.07, 0.03 * r, -0.07, seed + 3, { subdivisions: sub, rough });
}

/** 液体を入れる角形の容器（空き容器・パック・燃料缶） */
function canister(k, body, band, cap) {
  k.slab(body, 0.15, 0.17, 0.19, 0.03, 0, 0, 0);
  if (band) {
    k.slab(band, 0.156, 0.05, 0.196, 0.03, 0, 0.06, 0);
  }
  // 側面の X 字のへこみ（缶の意匠）
  k.box(shade(body, 0.78), 0.012, 0.15, 0.02, 0.076, 0.012, 0, { rx: 0.62 });
  k.box(shade(body, 0.78), 0.012, 0.15, 0.02, 0.076, 0.012, 0, { rx: -0.62 });
  k.box(shade(body, 0.78), 0.012, 0.15, 0.02, -0.076, 0.012, 0, { rx: 0.62 });
  k.box(shade(body, 0.78), 0.012, 0.15, 0.02, -0.076, 0.012, 0, { rx: -0.62 });
  // 持ち手と口
  k.box(DARK, 0.03, 0.025, 0.11, 0, 0.17, 0.02);
  k.box(DARK, 0.03, 0.035, 0.02, 0, 0.17, -0.035);
  k.box(DARK, 0.03, 0.035, 0.02, 0, 0.17, 0.075);
  k.cylinder(cap ?? GUNMETAL, 0.035, 0.045, 0.04, 0, 0.165, -0.065, { tessellation: 8 });
}

/** 気体のボンベ（2026-12-16）。立てた円筒に丸い肩と弁、肩の色で中身を見分ける */
function cylinderBottle(k, shoulder) {
  k.cylinder('#7d8790', 0.17, 0.1, 0.1, 0, 0, 0, { tessellation: 12 });
  k.blob(shoulder ?? '#7d8790', 0.05, 0, 0.17, 0, { subdivisions: 2, sy: 0.7 });
  k.cylinder(shoulder ?? '#7d8790', 0.03, 0.104, 0.104, 0, 0.14, 0, { tessellation: 12 });
  k.cylinder(GUNMETAL, 0.03, 0.03, 0.03, 0, 0.2, 0, { tessellation: 8 });
  k.box(BRASS, 0.05, 0.016, 0.016, 0, 0.225, 0);
  k.cylinder(shade('#7d8790', 0.7), 0.01, 0.106, 0.106, 0, 0.02, 0, { tessellation: 12 });
}

/** 気体（2026-12-16）: ふわっとした雲のかたまり */
function gasCloud(k, color) {
  k.blob(color, 0.065, -0.04, 0.07, 0, { subdivisions: 2 });
  k.blob(shade(color, 1.1), 0.075, 0.035, 0.09, 0.02, { subdivisions: 2 });
  k.blob(shade(color, 0.9), 0.055, 0.02, 0.06, -0.06, { subdivisions: 2 });
  k.blob(shade(color, 1.2), 0.045, -0.02, 0.135, 0.04, { subdivisions: 2 });
}

/** しずく（液体アイコン） */
function droplet(k, color) {
  k.blob(color, 0.085, 0, 0.085, 0, { subdivisions: 2, sy: 0.92 });
  k.cylinder(color, 0.1, 0.11, 0, 0, 0.115, 0, { tessellation: 10 });
  k.blob(shade(color, 1.6), 0.02, -0.035, 0.12, -0.05, { subdivisions: 1 });
  k.cylinder(shade(color, 0.6), 0.008, 0.2, 0.2, 0, 0, 0, { tessellation: 12 });
}

function ingot(k, color) {
  k.taper(color, 0.15, 0.075, 0.25, 0.72, 0, 0, 0);
  k.box(shade(color, 0.8), 0.05, 0.004, 0.12, 0, 0.075, 0);
}

/* ---------- 同じ形を使い回す部品 ---------- */
/** 弾の部品の形 [底からの高さ, 半径]（mm）。銃のモデル集の .45 ACP（弾と空薬莢）を測った値。弾頭の底側は、薬莢に隠れる分を足した長さ */
const PISTOL_BULLET = [[0, 5.2], [0.8, 5.68], [7.5, 5.68], [10.9, 5.51], [13.8, 4.71], [15.7, 3.1], [16.7, 1.38], [16.9, 0.3]];
const PISTOL_CASE = [[0, 5.61], [0.3, 6.1], [1.21, 6.1], [1.51, 4.84], [2.66, 4.84], [3.06, 6.05], [23, 6]];
/** 2つを、アイコンで重ならない向きに並べる */
const TWO_ROUNDS = [[-0.066, 0.05], [0.066, -0.05]];

/** 断面の形 profile を回した物を立てる。上の高さを返す */
function lathe(k, c, profile, x, z, scale) {
  for (let i = 1; i < profile.length; i += 1) {
    const [y0, r0] = profile[i - 1];
    const [y1, r1] = profile[i];
    k.cylinder(c, (y1 - y0) * scale, r0 * 2 * scale, r1 * 2 * scale, x, y0 * scale, z, { tessellation: 14 });
  }
  return profile[profile.length - 1][0] * scale;
}

/** 管（鋼管・鉄管） */
function tube(k, c) {
  k.pipe(c, 0.28, 0.105, 0, 0.0525, 0, 'z', { tessellation: 8 });
  k.pipe('#17191c', 0.282, 0.07, 0, 0.0525, 0, 'z', { tessellation: 8 });
  k.pipe(shade(c, 1.25), 0.025, 0.113, 0, 0.0525, -0.1, 'z', { tessellation: 8 });
  k.pipe(shade(c, 1.25), 0.025, 0.113, 0, 0.0525, 0.1, 'z', { tessellation: 8 });
}

/** 銃のバレル: 薬室側が太い筒と銃口 */
function gunBarrel(k, c) {
  k.pipe(c, 0.28, 0.042, 0, 0.04, 0, 'z', { tessellation: 10 });
  k.pipe(shade(c, 0.85), 0.09, 0.075, 0, 0.04, -0.095, 'z', { tessellation: 10 });
  k.pipe(shade(c, 1.3), 0.012, 0.08, 0, 0.04, -0.05, 'z', { tessellation: 10 });
  k.pipe(shade(c, 1.3), 0.03, 0.054, 0, 0.04, 0.125, 'z', { tessellation: 10 });
  k.pipe('#17191c', 0.004, 0.026, 0, 0.04, 0.141, 'z', { tessellation: 8 });
}

/** 銃のボルト: 丸い本体と、横に出たハンドル */
function gunBolt(k, c) {
  k.pipe(c, 0.2, 0.062, -0.02, 0.034, 0, 'z', { tessellation: 10 });
  k.pipe(shade(c, 1.25), 0.04, 0.046, -0.02, 0.034, 0.115, 'z', { tessellation: 10 });
  k.pipe(shade(c, 0.7), 0.025, 0.072, -0.02, 0.036, -0.1, 'z', { tessellation: 10 });
  k.pipe(shade(c, 1.1), 0.09, 0.02, 0.045, 0.036, -0.06, 'x', { tessellation: 8 });
  k.box(shade(c, 0.7), 0.036, 0.036, 0.036, 0.1, 0.018, -0.06, { ry: Math.PI / 4 });
}

/** 銃のフレーム: 横に寝かせた機関部（前後に長い胴・握り・用心金）。素材は色と留め具の色で分ける */
function gunFrame(k, c, pin) {
  k.box(c, 0.07, 0.045, 0.27, -0.04, 0, 0);
  k.box(shade(c, 0.8), 0.03, 0.047, 0.15, -0.055, 0, 0.02);
  k.box(shade(c, 0.9), 0.11, 0.04, 0.055, 0.045, 0, -0.095, { ry: 0.3 });
  k.box(shade(c, 0.7), 0.05, 0.02, 0.012, 0.02, 0.012, 0.03);
  k.box(shade(c, 0.7), 0.012, 0.02, 0.09, 0.045, 0.012, -0.012);
  for (const z of [-0.105, 0.105]) k.cylinder(pin, 0.008, 0.02, 0.02, -0.03, 0.045, z, { tessellation: 8 });
}

/* ---------- アイテムごとのモデル ---------- */
const BUILDERS = {
  iron_ore: (k, c) => orePile(k, c, '#4f5358', 11),
  copper_ore: (k, c) => orePile(k, c, '#9a6440', 21),
  coal: (k, c) => orePile(k, c, '#4b4c55', 31, { rough: 0.42 }),
  limestone: (k, c) => {
    k.rock(c, 0.085, -0.035, 0.05, 0.02, 41, { subdivisions: 0, rough: 0.18, sy: 0.62 });
    k.rock(shade(c, 0.88), 0.07, 0.06, 0.04, -0.035, 42, { subdivisions: 0, rough: 0.18, sy: 0.6 });
    k.rock(shade(c, 0.95), 0.058, 0.02, 0.035, 0.09, 43, { subdivisions: 0, rough: 0.18, sy: 0.65 });
  },
  sulfur: (k, c) => {
    k.rock(shade(c, 0.8), 0.07, 0, 0.035, 0, 51, { subdivisions: 1, rough: 0.25, sy: 0.55 });
    const crystals = [[0, 0, 0, 0.16, 0], [0.05, 0, 0.03, 0.12, 0.45], [-0.05, 0, -0.02, 0.11, -0.5], [0.01, 0, -0.06, 0.1, 0.6], [-0.03, 0, 0.065, 0.09, -0.4]];
    for (const [x, , z, h, tilt] of crystals) k.cylinder(c, h, 0.045, 0, x, 0.02, z, { tessellation: 5, rz: tilt * 0.6, rx: tilt * 0.4 });
  },
  bauxite: (k, c) => orePile(k, c, '#8e4430', 61, { rough: 0.3 }),
  nickel_ore: (k, c) => orePile(k, c, '#5d6b52', 66, { rough: 0.36 }),
  lead_ore: (k, c) => orePile(k, c, '#8b95b8', 71, { rough: 0.24 }),
  zinc_ore: (k, c) => orePile(k, c, '#b9c6c2', 76, { rough: 0.32 }),
  wood: (k, c) => {
    for (const [x, y] of [[-0.05, 0.045], [0.05, 0.045], [0, 0.125]]) {
      k.pipe(c, 0.26, 0.09, x, y, 0, 'z', { tessellation: 7 });
      k.pipe('#d2aa72', 0.264, 0.066, x, y, 0, 'z', { tessellation: 7 });
    }
  },
  iron_ingot: (k, c) => ingot(k, c),
  copper_ingot: (k, c) => ingot(k, c),
  steel_ingot: (k, c) => ingot(k, c),
  aluminum_ingot: (k, c) => ingot(k, c),
  nickel_ingot: (k, c) => ingot(k, c),
  pure_nickel: (k, c) => {
    ingot(k, c);
    k.box('#5fb39a', 0.155, 0.02, 0.04, 0, 0.03, 0); // 純度を上げた印の帯
  },
  lead_ingot: (k, c) => ingot(k, c),
  zinc_ingot: (k, c) => ingot(k, c),
  brass_ingot: (k, c) => ingot(k, c),
  nickel_oxide: (k, c) => {
    // 焼いてできた粉の山
    k.cylinder(c, 0.1, 0.26, 0.03, 0, 0, 0, { tessellation: 9 });
    k.rock(shade(c, 1.2), 0.035, 0.07, 0.02, 0.05, 91, { subdivisions: 0, rough: 0.3 });
    k.rock(shade(c, 0.8), 0.03, -0.07, 0.02, -0.05, 92, { subdivisions: 0, rough: 0.3 });
  },
  iron_plate: (k, c) => {
    k.slab(shade(c, 0.85), 0.24, 0.025, 0.24, 0.035, 0, 0, 0, { ry: 0.12 });
    k.slab(c, 0.24, 0.025, 0.24, 0.035, 0, 0.025, 0);
    k.box(shade(c, 0.7), 0.2, 0.003, 0.012, 0, 0.05, -0.05);
    k.box(shade(c, 0.7), 0.2, 0.003, 0.012, 0, 0.05, 0.05);
  },
  copper_sheet: (k, c) => {
    k.slab(c, 0.22, 0.016, 0.24, 0.02, 0, 0, 0);
    k.pipe(shade(c, 1.12), 0.22, 0.04, 0, 0.022, 0.115, 'x', { tessellation: 8 });
    k.box(shade(c, 0.8), 0.16, 0.003, 0.01, 0, 0.016, -0.04);
  },
  reinforced_iron_plate: (k, c) => {
    k.slab(c, 0.25, 0.03, 0.25, 0.04, 0, 0, 0);
    k.box(GUNMETAL, 0.045, 0.022, 0.31, 0, 0.03, 0, { ry: Math.PI / 4 });
    k.box(GUNMETAL, 0.045, 0.022, 0.31, 0, 0.03, 0, { ry: -Math.PI / 4 });
    for (const [x, z] of [[-0.09, -0.09], [0.09, -0.09], [-0.09, 0.09], [0.09, 0.09], [0, 0]]) {
      k.cylinder('#d3d7db', 0.016, 0.03, 0.03, x, 0.05, z, { tessellation: 6 });
    }
  },
  modular_frame: (k, c) => {
    const s = 0.26;
    const t = 0.045;
    const h = 0.06;
    k.box(c, s, h, t, 0, 0, -s / 2 + t / 2);
    k.box(c, s, h, t, 0, 0, s / 2 - t / 2);
    k.box(shade(c, 0.9), t, h, s - t * 2, -s / 2 + t / 2, 0, 0);
    k.box(shade(c, 0.9), t, h, s - t * 2, s / 2 - t / 2, 0, 0);
    k.box(GUNMETAL, 0.025, h * 0.7, s * 1.2, 0, 0, 0, { ry: Math.PI / 4 });
    k.box(GUNMETAL, 0.025, h * 0.7, s * 1.2, 0, 0, 0, { ry: -Math.PI / 4 });
    for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) k.box(ORANGE, 0.05, 0.012, 0.05, x * (s / 2 - 0.025), h, z * (s / 2 - 0.025));
  },
  iron_rod: (k, c) => {
    for (const [x, y] of [[-0.024, 0.018], [0.024, 0.018], [0, 0.056]]) {
      k.pipe(c, 0.28, 0.038, x, y, 0, 'z', { tessellation: 6 });
    }
  },
  screw: (k, c) => {
    for (const [x, z, ry] of [[-0.05, -0.04, 0], [0.055, -0.02, 0.4], [0, 0.065, 0.9]]) {
      k.cylinder(shade(c, 0.85), 0.075, 0.026, 0.02, x, 0, z, { tessellation: 6, ry });
      for (let i = 0; i < 3; i += 1) k.cylinder(shade(c, 0.7), 0.008, 0.032, 0.032, x, 0.012 + i * 0.022, z, { tessellation: 6, ry });
      k.cylinder(c, 0.026, 0.066, 0.066, x, 0.075, z, { tessellation: 6, ry });
      k.box(DARK, 0.04, 0.004, 0.008, x, 0.101, z, { ry });
    }
  },
  steel_pipe: (k, c) => tube(k, c),
  /* 銃の部品（gen-guns.py の PARTS）。鉄と鋼は形を同じにして色で分ける */
  iron_pipe: (k, c) => tube(k, c),
  steel_rod: (k, c) => {
    for (const [x, y] of [[-0.024, 0.018], [0.024, 0.018], [0, 0.056]]) {
      k.pipe(c, 0.28, 0.038, x, y, 0, 'z', { tessellation: 6 });
      for (const z of [-0.132, 0.132]) k.pipe(shade(c, 1.35), 0.02, 0.041, x, y, z, 'z', { tessellation: 6 });
    }
  },
  iron_barrel: (k, c) => gunBarrel(k, c),
  steel_barrel: (k, c) => gunBarrel(k, c),
  iron_bolt: (k, c) => gunBolt(k, c),
  steel_bolt: (k, c) => gunBolt(k, c),
  wood_frame: (k, c) => gunFrame(k, c, BRASS),
  iron_frame: (k, c) => gunFrame(k, c, GUNMETAL),
  steel_frame: (k, c) => gunFrame(k, c, STEEL),
  aluminum_frame: (k, c) => gunFrame(k, c, DARK),
  polymer_frame: (k, c) => gunFrame(k, c, ORANGE),
  steel_beam: (k, c) => {
    k.box(c, 0.13, 0.02, 0.28, 0, 0, 0);
    k.box(shade(c, 0.85), 0.026, 0.08, 0.28, 0, 0.02, 0);
    k.box(c, 0.13, 0.02, 0.28, 0, 0.1, 0);
    k.box('#e2a23b', 0.132, 0.004, 0.04, 0, 0.12, 0.09);
  },
  motor: (k, c) => {
    k.box(GUNMETAL, 0.17, 0.03, 0.2, 0, 0, 0);
    k.pipe(c, 0.17, 0.135, 0, 0.1, 0, 'z', { tessellation: 10 });
    for (const z of [-0.05, 0, 0.05]) k.pipe(shade(c, 0.75), 0.014, 0.148, 0, 0.1, z, 'z', { tessellation: 10 });
    k.pipe(DARK, 0.2, 0.1, 0, 0.1, 0, 'z', { tessellation: 10 });
    k.pipe('#d3d7db', 0.29, 0.026, 0, 0.1, 0, 'z', { tessellation: 6 });
    k.box(DARK, 0.06, 0.03, 0.06, 0, 0.165, -0.02);
  },
  rotor: (k, c) => {
    k.pipe('#d3d7db', 0.29, 0.03, 0, 0.06, 0, 'z', { tessellation: 6 });
    k.pipe(c, 0.17, 0.1, 0, 0.06, 0, 'z', { tessellation: 8 });
    for (const z of [-0.06, -0.02, 0.02, 0.06]) k.pipe(COPPER, 0.022, 0.112, 0, 0.06, z, 'z', { tessellation: 8 });
    k.pipe(GUNMETAL, 0.02, 0.08, 0, 0.06, 0.1, 'z', { tessellation: 8 });
  },
  stator: (k, c) => {
    k.pipe(c, 0.13, 0.18, 0, 0.09, 0, 'z', { tessellation: 10 });
    k.pipe(COPPER, 0.142, 0.13, 0, 0.09, 0, 'z', { tessellation: 10 });
    k.pipe('#141618', 0.15, 0.075, 0, 0.09, 0, 'z', { tessellation: 10 });
    k.box(GUNMETAL, 0.12, 0.02, 0.1, 0, 0, 0);
  },
  battery: (k, c) => {
    k.slab(c, 0.14, 0.12, 0.22, 0.025, 0, 0, 0);
    k.slab(DARK, 0.146, 0.03, 0.226, 0.025, 0, 0.09, 0);
    k.box('#e2a23b', 0.147, 0.02, 0.06, 0, 0.04, 0);
    k.cylinder('#d24a3c', 0.03, 0.03, 0.03, 0, 0.12, -0.06, { tessellation: 8 });
    k.cylinder('#202226', 0.03, 0.03, 0.03, 0, 0.12, 0.06, { tessellation: 8 });
  },
  nimh_battery: (k, c) => {
    // 円筒の電池を3本束ねたもの
    for (const x of [-0.065, 0, 0.065]) {
      k.cylinder(c, 0.15, 0.06, 0.06, x, 0, 0, { tessellation: 10 });
      k.cylinder('#c9c5b2', 0.03, 0.062, 0.062, x, 0.1, 0, { tessellation: 10 });
      k.cylinder(GUNMETAL, 0.015, 0.024, 0.024, x, 0.15, 0, { tessellation: 8 });
    }
    k.box(DARK, 0.2, 0.03, 0.07, 0, 0.045, 0);
  },
  fuel_cell: (k, c) => {
    // 板を重ねた形（両端の押さえ板と、間の薄い板）
    k.slab(GUNMETAL, 0.2, 0.025, 0.2, 0.02, 0, 0, 0);
    for (let i = 0; i < 5; i += 1) k.box(i % 2 ? '#f4c7e8' : c, 0.17, 0.018, 0.17, 0, 0.025 + i * 0.02, 0);
    k.slab(GUNMETAL, 0.2, 0.025, 0.2, 0.02, 0, 0.125, 0);
    for (const x of [-0.05, 0.05]) k.cylinder('#c9c5b2', 0.03, 0.03, 0.03, x, 0.15, 0, { tessellation: 8 });
  },
  heat_sink: (k, c) => {
    k.box(shade(c, 0.85), 0.21, 0.025, 0.24, 0, 0, 0);
    for (let i = 0; i < 6; i += 1) k.box(c, 0.014, 0.08, 0.24, -0.09 + i * 0.036, 0.025, 0);
  },
  cable: (k, c) => {
    k.ring(c, 0.19, 0.045, 0, 0.022, 0);
    k.ring(shade(c, 1.2), 0.17, 0.045, 0, 0.06, 0);
    k.box(COPPER, 0.02, 0.02, 0.05, 0.08, 0.05, -0.09, { ry: 0.5 });
  },
  wire: (k, c) => {
    k.cylinder(GUNMETAL, 0.014, 0.17, 0.17, 0, 0, 0, { tessellation: 10 });
    k.cylinder(c, 0.09, 0.13, 0.13, 0, 0.014, 0, { tessellation: 10 });
    for (const y of [0.03, 0.06, 0.09]) k.cylinder(shade(c, 0.82), 0.006, 0.133, 0.133, 0, y, 0, { tessellation: 10 });
    k.cylinder(GUNMETAL, 0.014, 0.17, 0.17, 0, 0.104, 0, { tessellation: 10 });
    k.cylinder('#1a1c1f', 0.122, 0.04, 0.04, 0, 0, 0, { tessellation: 8 });
  },
  circuit_board: (k, c) => {
    k.slab(c, 0.22, 0.016, 0.26, 0.02, 0, 0, 0);
    k.box('#16181b', 0.07, 0.016, 0.07, -0.04, 0.016, -0.04);
    k.box('#16181b', 0.05, 0.014, 0.08, 0.055, 0.016, 0.05);
    k.box('#16181b', 0.04, 0.012, 0.04, -0.05, 0.016, 0.07);
    for (const z of [-0.1, -0.08, 0.0, 0.02, 0.1]) k.box(BRASS, 0.16, 0.003, 0.006, 0, 0.016, z);
    k.cylinder('#3d6fb0', 0.035, 0.022, 0.022, 0.07, 0.016, -0.06, { tessellation: 8 });
    k.cylinder('#3d6fb0', 0.035, 0.022, 0.022, 0.07, 0.016, -0.025, { tessellation: 8 });
  },
  computer: (k, c) => {
    k.slab(c, 0.17, 0.15, 0.21, 0.025, 0, 0, 0);
    k.box('#0e1418', 0.12, 0.075, 0.01, 0, 0.055, -0.105);
    k.box(CYAN, 0.1, 0.055, 0.01, 0, 0.065, -0.108);
    k.box(GUNMETAL, 0.176, 0.02, 0.216, 0, 0.15, 0);
    for (let i = 0; i < 3; i += 1) k.box('#20262c', 0.01, 0.004, 0.14, -0.04 + i * 0.04, 0.17, 0.01);
    k.box(ORANGE, 0.02, 0.012, 0.004, 0.06, 0.025, -0.106);
  },
  plastic: (k, c) => {
    k.slab(shade(c, 0.85), 0.21, 0.025, 0.23, 0.03, 0, 0, 0, { ry: -0.1 });
    k.slab(c, 0.21, 0.025, 0.23, 0.03, 0, 0.026, 0, { ry: 0.06 });
    k.slab(shade(c, 1.12), 0.21, 0.025, 0.23, 0.03, 0, 0.052, 0);
  },
  rubber: (k, c) => {
    k.slab(c, 0.2, 0.06, 0.22, 0.05, 0, 0, 0);
    k.slab(shade(c, 1.35), 0.2, 0.06, 0.22, 0.05, 0, 0.062, 0, { ry: 0.15, top: 0.92 });
    k.box(shade(c, 0.6), 0.14, 0.004, 0.012, 0, 0.122, 0, { ry: 0.15 });
  },
  synthetic_resin: (k, c) => {
    k.blob(c, 0.085, -0.03, 0.05, 0.01, { subdivisions: 2, sy: 0.6 });
    k.blob(shade(c, 1.1), 0.06, 0.06, 0.035, -0.04, { subdivisions: 2, sy: 0.6 });
    k.blob(shade(c, 0.9), 0.05, 0.035, 0.03, 0.08, { subdivisions: 2, sy: 0.6 });
  },
  petroleum_coke: (k, c) => {
    const spots = [[-0.05, -0.04], [0.04, -0.06], [0.07, 0.03], [-0.02, 0.05], [0.0, -0.005], [-0.07, 0.04], [0.03, 0.09]];
    spots.forEach(([x, z], i) => k.rock(shade(c, 0.85 + (i % 3) * 0.12), 0.04 + (i % 2) * 0.01, x, 0.03, z, 70 + i, { subdivisions: 0, rough: 0.3 }));
    k.rock(shade(c, 1.15), 0.045, 0.0, 0.07, 0.0, 79, { subdivisions: 0, rough: 0.3 });
  },
  empty_canister: (k, c) => canister(k, c, null, GUNMETAL),
  packaged_water: (k, c) => canister(k, '#9aa3ab', c, '#3a7fc0'),
  packaged_oil: (k, c) => canister(k, '#9aa3ab', c, DARK),
  packaged_heavy_oil: (k, c) => canister(k, '#9aa3ab', c, '#4b2f4d'),
  // 燃料・ターボ燃料・ロケット燃料は液体（2026-12-03）。品物になるのは充填機で詰めたパックだけ
  packaged_fuel: (k, c) => canister(k, c, DARK, DARK),
  packaged_turbofuel: (k, c) => canister(k, c, DARK, '#e2a23b'),
  packaged_rocket_fuel: (k, c) => canister(k, c, '#f2f2f2', DARK),
  water: (k, c) => droplet(k, c),
  air: (k, c) => gasCloud(k, c),
  nitrogen: (k, c) => gasCloud(k, c),
  oxygen: (k, c) => gasCloud(k, c),
  hydrogen: (k, c) => gasCloud(k, c),
  ammonia: (k, c) => gasCloud(k, c),
  carbon_monoxide: (k, c) => gasCloud(k, c),
  carbon_dioxide: (k, c) => gasCloud(k, c),
  ozone: (k, c) => gasCloud(k, c),
  nitric_acid: (k, c) => droplet(k, c),
  empty_cylinder: (k) => cylinderBottle(k, null),
  nitrogen_cylinder: (k, c) => cylinderBottle(k, c),
  oxygen_cylinder: (k, c) => cylinderBottle(k, c),
  hydrogen_cylinder: (k, c) => cylinderBottle(k, c),
  ammonia_cylinder: (k, c) => cylinderBottle(k, c),
  carbon_monoxide_cylinder: (k, c) => cylinderBottle(k, c),
  carbon_dioxide_cylinder: (k, c) => cylinderBottle(k, c),
  ozone_cylinder: (k, c) => cylinderBottle(k, c),
  crude_oil: (k, c) => droplet(k, '#2b2622'),
  heavy_oil_residue: (k, c) => droplet(k, c),
  // 2026-12-16: 箱のままだった液体（燃料・ターボ燃料・ロケット燃料・アルミナ溶液・間欠泉）
  fuel: (k, c) => droplet(k, c),
  turbo_fuel: (k, c) => {
    droplet(k, c);
    k.box(shade(c, 1.45), 0.012, 0.05, 0.012, 0.06, 0.07, 0.04, { rz: 0.5 }); // 火花のような光の筋
  },
  rocket_fuel: (k, c) => {
    droplet(k, c);
    k.cylinder(shade(c, 1.5), 0.02, 0.05, 0.05, 0, 0.2, 0, { tessellation: 8 }); // 先が光る
  },
  alumina_solution: (k, c) => {
    droplet(k, c);
    for (const [x, y, z] of [[0.03, 0.06, 0.05], [-0.04, 0.1, 0.04], [0.01, 0.13, 0.06]]) k.blob('#ffffff', 0.012, x, y, z, { subdivisions: 1 }); // 溶けた粒
  },
  geyser: (k, c) => {
    // 間欠泉の湯気: 吹き上がる白い湯気のかたまり
    k.cylinder(shade(c, 0.6), 0.008, 0.2, 0.2, 0, 0, 0, { tessellation: 12 });
    k.blob(c, 0.06, 0, 0.06, 0, { subdivisions: 1, sy: 0.8 });
    k.blob(shade(c, 1.05), 0.055, 0.03, 0.13, 0.01, { subdivisions: 1 });
    k.blob(shade(c, 1.1), 0.045, -0.02, 0.2, -0.01, { subdivisions: 1 });
    k.blob(shade(c, 1.15), 0.035, 0.01, 0.26, 0.02, { subdivisions: 1 });
  },
  dagger: (k, c) => {
    // 刃は水平（上から見て斜めに写す）。柄は革巻き
    k.prism(c, [[-0.026, 0], [0.026, 0], [0.018, 0.14], [0, 0.185], [-0.018, 0.14]], 0.012, 0, 0.006, -0.03);
    k.prism(shade(c, 1.25), [[-0.006, 0.01], [0.006, 0.01], [0.004, 0.12], [-0.004, 0.12]], 0.014, 0, 0.006, -0.03);
    k.box(GUNMETAL, 0.09, 0.022, 0.022, 0, 0, -0.04);
    k.box(BRASS, 0.016, 0.026, 0.026, -0.045, -0.002, -0.04);
    k.box(BRASS, 0.016, 0.026, 0.026, 0.045, -0.002, -0.04);
    k.box('#5b3a24', 0.026, 0.024, 0.08, 0, -0.001, -0.09);
    for (const z of [-0.07, -0.09, -0.11]) k.box('#3a2416', 0.03, 0.028, 0.006, 0, -0.003, z);
    k.slab(GUNMETAL, 0.036, 0.03, 0.03, 0.008, 0, -0.004, -0.14);
  },
  sword: (k, c) => {
    k.prism(c, [[-0.028, 0], [0.028, 0], [0.024, 0.24], [0, 0.29], [-0.024, 0.24]], 0.012, 0, 0.006, -0.08);
    k.prism(shade(c, 0.72), [[-0.006, 0.01], [0.006, 0.01], [0.006, 0.22], [-0.006, 0.22]], 0.014, 0, 0.006, -0.08);
    k.box(GUNMETAL, 0.13, 0.024, 0.026, 0, 0, -0.09);
    k.box(ORANGE, 0.02, 0.028, 0.03, -0.065, -0.002, -0.09);
    k.box(ORANGE, 0.02, 0.028, 0.03, 0.065, -0.002, -0.09);
    k.box('#5b3a24', 0.026, 0.024, 0.09, 0, 0, -0.15);
    for (const z of [-0.12, -0.14, -0.16, -0.18]) k.box('#3a2416', 0.03, 0.028, 0.006, 0, -0.002, z);
    k.slab(BRASS, 0.04, 0.032, 0.034, 0.01, 0, -0.004, -0.205);
  },
  pistol: (k, c) => {
    // ボルトアクションライフル（id は古いセーブのため pistol のまま。2026-12-05 ユーザー指摘で拳銃型から作り直し）
    // 横から見た形。木の銃床が銃身の下まで伸び、機関部の右にボルトハンドル、下に20発の箱形弾倉
    const WOOD = '#6b4429';
    k.prism(WOOD, [[-0.028, 0], [0.028, 0], [0.028, 0.115], [-0.028, 0.115]], 0.065, 0, 0.03, -0.29, { top: 1 }); // 床尾
    k.box(WOOD, 0.048, 0.06, 0.13, 0, 0.055, -0.17, { rx: 0.18 }); // 銃床の首
    k.box('#3a2a20', 0.044, 0.075, 0.04, 0, 0.0, -0.085, { rx: -0.35 }); // 握り
    k.box(WOOD, 0.05, 0.05, 0.36, 0, 0.085, 0.07); // 先台（銃身の下の木）
    k.box(shade(WOOD, 0.8), 0.052, 0.008, 0.34, 0, 0.11, 0.07);
    k.slab(c, 0.05, 0.05, 0.16, 0.01, 0, 0.13, -0.03); // 機関部
    k.pipe(GUNMETAL, 0.16, 0.034, 0, 0.165, -0.03, 'z', { tessellation: 10 }); // ボルト
    k.box(GUNMETAL, 0.05, 0.012, 0.012, 0.03, 0.15, -0.04); // ボルトハンドル
    k.blob(DARK, 0.014, 0.058, 0.14, -0.04, { subdivisions: 1 });
    k.box(DARK, 0.036, 0.07, 0.05, 0, 0.065, 0.0); // 弾倉
    k.box(shade(DARK, 1.4), 0.038, 0.008, 0.052, 0, 0.03, 0.0);
    k.box(DARK, 0.006, 0.03, 0.04, 0, 0.075, -0.08); // 用心金
    k.pipe(GUNMETAL, 0.26, 0.026, 0, 0.125, 0.31, 'z', { tessellation: 8 }); // 銃身
    k.pipe(DARK, 0.03, 0.034, 0, 0.125, 0.43, 'z', { tessellation: 8 }); // 銃口
    k.box(DARK, 0.01, 0.022, 0.014, 0, 0.148, 0.41); // 照星
    k.box(DARK, 0.03, 0.016, 0.02, 0, 0.165, 0.06); // 照門
    k.box(GUNMETAL, 0.054, 0.012, 0.014, 0, 0.1, 0.2); // 銃身バンド
    k.box('#e2a23b', 0.052, 0.012, 0.04, 0, 0.108, -0.2);
  },
  rifle: (k, c) => {
    k.prism('#5b3a24', [[-0.03, 0], [0.03, 0], [0.03, 0.13], [-0.03, 0.13]], 0.07, 0, 0.03, -0.25, { top: 1 });
    k.box('#5b3a24', 0.05, 0.045, 0.1, 0, 0.05, -0.12, { rx: 0.25 });
    k.slab(c, 0.06, 0.07, 0.24, 0.012, 0, 0.07, 0.0);
    k.box(DARK, 0.045, 0.09, 0.045, 0, 0.0, 0.03, { rx: 0.25 });
    k.box('#3a2a20', 0.045, 0.08, 0.04, 0, 0.0, -0.07, { rx: -0.3 });
    k.pipe(GUNMETAL, 0.2, 0.03, 0, 0.11, 0.21, 'z', { tessellation: 8 });
    k.pipe(DARK, 0.06, 0.046, 0, 0.11, 0.15, 'z', { tessellation: 8 });
    k.pipe(DARK, 0.03, 0.04, 0, 0.11, 0.31, 'z', { tessellation: 8 });
    k.box(DARK, 0.02, 0.03, 0.02, 0, 0.14, -0.02);
    k.box(DARK, 0.02, 0.03, 0.02, 0, 0.14, 0.06);
    k.pipe(GUNMETAL, 0.14, 0.04, 0, 0.18, 0.02, 'z', { tessellation: 8 });
    k.pipe(CYAN, 0.006, 0.032, 0, 0.18, 0.093, 'z', { tessellation: 8 });
    k.box('#e2a23b', 0.062, 0.016, 0.05, 0, 0.11, -0.06);
  },
  object_scanner: (k, c) => {
    k.box('#3a2a20', 0.045, 0.1, 0.045, 0, 0, -0.06, { rx: -0.25 });
    k.slab(GUNMETAL, 0.07, 0.06, 0.18, 0.012, 0, 0.08, -0.02);
    k.box('#0e1418', 0.056, 0.006, 0.08, 0, 0.14, -0.05);
    k.box(c, 0.046, 0.006, 0.064, 0, 0.143, -0.05);
    k.pipe(DARK, 0.05, 0.03, 0, 0.11, 0.09, 'z', { tessellation: 8 });
    k.cylinder(c, 0.05, 0.05, 0.17, 0, 0.11, 0.1, { tessellation: 12, rx: Math.PI / 2 });
    k.cylinder('#16303a', 0.012, 0.15, 0.15, 0, 0.11, 0.152, { tessellation: 12, rx: Math.PI / 2 });
    k.blob(c, 0.016, 0, 0.11, 0.17, { subdivisions: 1 });
    k.box(ORANGE, 0.072, 0.012, 0.03, 0, 0.1, -0.08);
  },
  rock_bomb: (k, c) => {
    // 石除去爆弾（2026-12-16、素材サイトに合うものが無いので自作）: 赤い筒3本を黒い帯で束ね、上に導火線
    for (const [x, z] of [[-0.032, 0.018], [0.032, 0.018], [0, -0.036]]) {
      k.cylinder(c, 0.17, 0.034, 0.034, x, 0, z, { tessellation: 12 });
      k.cylinder('#e9dcc0', 0.006, 0.03, 0.03, x, 0.17, z, { tessellation: 12 });
    }
    for (const y of [0.03, 0.12]) k.cylinder('#23252a', 0.022, 0.104, 0.104, 0, y, 0, { tessellation: 12 });
    k.box('#e2a23b', 0.03, 0.014, 0.004, 0, 0.131, 0.053);
    k.cylinder(DARK, 0.06, 0.006, 0.006, 0, 0.175, -0.036, { tessellation: 6, rx: 0.35 });
    k.blob('#ffcf5a', 0.011, 0, 0.233, -0.016, { subdivisions: 1 });
  },
  detonator: (k, c) => {
    k.slab('#3a3f45', 0.13, 0.09, 0.16, 0.02, 0, 0, 0);
    k.box('#e2a23b', 0.132, 0.016, 0.162, 0, 0.055, 0);
    k.box('#23252a', 0.134, 0.016, 0.03, 0, 0.055, -0.03);
    k.box('#23252a', 0.134, 0.016, 0.03, 0, 0.055, 0.03);
    k.cylinder(GUNMETAL, 0.012, 0.07, 0.07, -0.02, 0.09, 0.025, { tessellation: 12 });
    k.cylinder(c, 0.03, 0.055, 0.05, -0.02, 0.1, 0.025, { tessellation: 12 });
    k.box('#0e1418', 0.05, 0.004, 0.04, 0.03, 0.09, -0.045);
    k.box('#8fd4a0', 0.04, 0.004, 0.012, 0.03, 0.093, -0.045);
    k.cylinder(DARK, 0.15, 0.012, 0.008, 0.045, 0.09, 0.05, { tessellation: 6 });
    k.blob(c, 0.014, 0.045, 0.245, 0.05, { subdivisions: 1 });
  },
  chainsaw: (k, c) => {
    // チェーンソー: 横から見た形（+Z がバーの先）。後ろハンドル（右手）・上ハンドル（左手）・エンジン・バー
    k.slab(c, 0.09, 0.1, 0.16, 0.018, 0, 0.02, -0.02);
    k.box(shade(c, 0.7), 0.092, 0.012, 0.162, 0, 0.065, -0.02);
    k.box('#e2a23b', 0.094, 0.016, 0.03, 0, 0.09, 0.03);
    k.box('#23252a', 0.096, 0.016, 0.012, 0, 0.09, 0.03);
    for (const z of [-0.07, -0.05, -0.03]) k.box(DARK, 0.094, 0.05, 0.006, 0, 0.035, z);
    k.cylinder(DARK, 0.015, 0.03, 0.03, -0.025, 0.12, -0.06, { tessellation: 8 });
    // 後ろハンドル（輪）と引き金
    k.box(DARK, 0.03, 0.03, 0.1, 0, 0.11, -0.15);
    k.box(DARK, 0.03, 0.09, 0.025, 0, 0.03, -0.19);
    k.box(DARK, 0.03, 0.025, 0.08, 0, 0.02, -0.15);
    k.box(ORANGE, 0.016, 0.02, 0.02, 0, 0.09, -0.13);
    // 上ハンドル（左手）: エンジンをまたぐ弓形
    k.box(DARK, 0.11, 0.022, 0.024, 0, 0.16, 0.02);
    k.box(DARK, 0.02, 0.06, 0.024, 0.05, 0.11, 0.02);
    k.box(DARK, 0.02, 0.12, 0.024, -0.05, 0.05, 0.02);
    // 手を守る板
    k.box('#23252a', 0.1, 0.09, 0.01, 0, 0.12, 0.075, { rx: -0.25 });
    // バーと刃（鎖）
    k.box(DARK, 0.026, 0.064, 0.25, 0, 0.022, 0.19);
    k.box(STEEL, 0.034, 0.044, 0.235, 0, 0.032, 0.188); // 2026-12-17: バーの面と 2mm しか離れておらずちらついた
    k.cylinder(DARK, 0.026, 0.064, 0.064, 0.013, 0.054, 0.315, { tessellation: 10, rz: Math.PI / 2 });
    k.cylinder(STEEL, 0.03, 0.044, 0.044, 0.015, 0.054, 0.306, { tessellation: 10, rz: Math.PI / 2 });
    for (let i = 0; i < 9; i += 1) k.box('#3a3f45', 0.032, 0.006, 0.012, 0, 0.051, 0.085 + i * 0.026);
    k.box(CYAN, 0.094, 0.008, 0.01, 0, 0.05, 0.065);
  },
  biomass: (k, c) => {
    // バイオマス: 木くずと葉を固めた山
    const bits = [[-0.06, -0.03, 0.3], [0.05, -0.05, -0.5], [0.0, 0.05, 1.1], [-0.04, 0.07, -1.2], [0.07, 0.04, 0.8], [0.02, -0.08, 0.2], [-0.08, 0.02, 1.6]];
    k.blob(shade(c, 0.8), 0.1, 0, 0.03, 0, { subdivisions: 1, sy: 0.45 });
    bits.forEach(([x, z, ry], i) => k.box(i % 2 ? shade(c, 1.15) : '#a8834e', 0.08, 0.02, 0.025, x, 0.05 + (i % 3) * 0.015, z, { ry, rz: 0.2 * (i % 2 ? 1 : -1) }));
    k.blob(shade(c, 1.25), 0.035, 0.02, 0.09, -0.01, { subdivisions: 1, sy: 0.5 });
  },
  solid_biofuel: (k, c) => {
    // 固形バイオ燃料: 押し固めた四角いブロックを2段（側面に圧縮の筋）
    for (const [x, y, z, ry] of [[-0.055, 0, 0, 0.1], [0.06, 0, 0.01, -0.08], [0, 0.07, 0, 0.5]]) {
      k.slab(c, 0.11, 0.07, 0.15, 0.015, x, y, z, { ry });
      k.box(shade(c, 0.7), 0.114, 0.008, 0.154, x, y + 0.03, z, { ry });
      k.box(shade(c, 1.25), 0.07, 0.004, 0.1, x, y + 0.07, z, { ry });
    }
  },
  tool_hand_tool: (k) => {
    // 採掘ツール（つるはし）: 平らに置いた形。アイコンは上から斜めに写す
    k.box('#6b4a2e', 0.03, 0.03, 0.3, 0, 0, -0.03);
    for (const z of [-0.16, -0.14, -0.12, -0.1]) k.box('#3a2416', 0.036, 0.034, 0.008, 0, -0.002, z);
    k.box(DARK, 0.032, 0.034, 0.012, 0, -0.002, -0.178);
    // 頭は円弧に沿って重なる板を並べる（先端ほど細く、少し明るい）
    const R = 0.2;
    const steps = 11;
    for (let i = 0; i < steps; i += 1) {
      const t = i / (steps - 1) * 2 - 1; // -1..1
      const angle = t * 0.85;
      const taper = 1 - Math.abs(t) * 0.6;
      k.box(shade(STEEL, 1 + Math.abs(t) * 0.12), 0.05, 0.03 * taper + 0.006, 0.045 * taper + 0.01, R * Math.sin(angle), 0.012 * (1 - taper), -0.075 + R * Math.cos(angle), { ry: angle });
    }
    k.slab(GUNMETAL, 0.06, 0.05, 0.05, 0.01, 0, -0.007, 0.125); // 2026-12-17: 頭の板と上面が 1mm でちらついた → 少し高く
    k.box(ORANGE, 0.062, 0.01, 0.02, 0, 0.034, 0.125);
  },
  // ピッケル（手に持つ道具）: 採掘ツールと同じ形
  pickaxe: (k) => BUILDERS.tool_hand_tool(k),
  // クワ（畑を耕す。2026-12-23）: 斧と同じ木の柄。+Z が頭で、幅の広い刃が柄と直角に下（-Y）へ出る
  hoe: (k) => {
    k.box('#6b4a2e', 0.026, 0.028, 0.4, 0, 0, -0.02);
    for (const z of [-0.2, -0.18, -0.16, -0.14]) k.box('#3a2416', 0.032, 0.032, 0.008, 0, -0.002, z);
    k.box(DARK, 0.028, 0.032, 0.012, 0, -0.002, -0.222);
    k.slab(GUNMETAL, 0.044, 0.044, 0.044, 0.008, 0, -0.008, 0.18);
    k.box(ORANGE, 0.046, 0.01, 0.016, 0, 0.036, 0.18);
    // 刃: 根元の首から下へ広がる板。先だけ明るい鋼
    k.box(GUNMETAL, 0.03, 0.04, 0.016, 0, -0.045, 0.192);
    k.box(STEEL, 0.13, 0.05, 0.014, 0, -0.09, 0.192);
    k.box(shade(STEEL, 1.1), 0.142, 0.03, 0.012, 0, -0.118, 0.192);
    k.box('#eef2f5', 0.142, 0.008, 0.007, 0, -0.125, 0.192);
  },
  // 鎌（草を刈る。2026-12-23）: 短い木の柄に、+X 側へ弧を描く細い刃
  sickle: (k) => {
    k.box('#6b4a2e', 0.03, 0.032, 0.2, 0, 0, -0.1);
    for (const z of [-0.17, -0.15, -0.13, -0.11]) k.box('#3a2416', 0.036, 0.036, 0.008, 0, -0.002, z);
    k.box(DARK, 0.032, 0.036, 0.012, 0, -0.002, -0.2);
    k.slab(GUNMETAL, 0.04, 0.036, 0.034, 0.006, 0, -0.002, 0.012);
    k.box(ORANGE, 0.042, 0.01, 0.014, 0, 0.032, 0.012);
    const R = 0.12;
    const steps = 12;
    for (let i = 0; i < steps; i += 1) {
      const t = i / (steps - 1);
      const angle = Math.PI * (1 - t * 1.05); // 柄の先から前へ回り込んで右へ
      const x = R + R * Math.cos(angle);
      const z = 0.03 + R * Math.sin(angle) * 1.1;
      const width = 0.036 * (1 - t * 0.75) + 0.004;
      k.box(shade(STEEL, 0.95 + t * 0.2), 0.046, 0.012, width, x, 0.008, z, { ry: -angle + Math.PI / 2 });
    }
  },
  axe: (k) => {
    // 斧（手に持つ道具）: 平らに置いた形。+Z が頭。刃は +X 側へ張り出し、反対側は短い峰
    k.box('#6b4a2e', 0.028, 0.03, 0.34, 0, 0, -0.03);
    for (const z of [-0.18, -0.16, -0.14, -0.12]) k.box('#3a2416', 0.034, 0.034, 0.008, 0, -0.002, z);
    k.box(DARK, 0.03, 0.034, 0.012, 0, -0.002, -0.2);
    // 頭の芯（柄を通す鉄の箱）と峰
    k.slab(GUNMETAL, 0.05, 0.04, 0.06, 0.008, 0, -0.004, 0.13);
    k.box(GUNMETAL, 0.04, 0.034, 0.05, -0.04, -0.004, 0.13);
    // 刃: 根元は細く、先へ行くほど広がる板を重ねる（先端は明るい鋼）
    const steps = 6;
    for (let i = 0; i < steps; i += 1) {
      const t = i / (steps - 1);
      const width = 0.06 + t * 0.08;
      k.box(shade(STEEL, 0.9 + t * 0.25), 0.022, 0.02 - t * 0.008, width, 0.04 + t * 0.08, -0.004, 0.13);
    }
    k.box('#eef2f5', 0.008, 0.008, 0.15, 0.124, -0.004, 0.13);
    k.box(ORANGE, 0.052, 0.01, 0.02, 0, 0.022, 0.13);
  },
  tool_sonar: (k) => {
    // ソナー: 手持ちの探知機。画面に同心円、上に送受信の皿
    k.slab(GUNMETAL, 0.16, 0.05, 0.2, 0.03, 0, 0, 0);
    k.slab('#0e1418', 0.13, 0.008, 0.13, 0.02, 0, 0.05, -0.02);
    k.ring(CYAN, 0.1, 0.006, 0, 0.06, -0.02, { tessellation: 20 });
    k.ring(shade(CYAN, 0.75), 0.06, 0.006, 0, 0.06, -0.02, { tessellation: 16 });
    k.cylinder(CYAN, 0.006, 0.02, 0.02, 0, 0.058, -0.02, { tessellation: 8 });
    k.box('#63e3d1', 0.05, 0.004, 0.006, 0.022, 0.062, -0.012, { ry: 0.6 });
    k.box(ORANGE, 0.03, 0.012, 0.03, -0.05, 0.05, 0.075);
    k.box('#e2a23b', 0.03, 0.012, 0.03, 0.0, 0.05, 0.075);
    k.cylinder(DARK, 0.05, 0.016, 0.016, 0.05, 0.05, 0.075, { tessellation: 6 });
    k.cylinder('#d3d7db', 0.02, 0.07, 0.04, 0.05, 0.1, 0.075, { tessellation: 10 });
    k.box('#3a2a20', 0.06, 0.03, 0.05, 0, -0.0, -0.12);
  },
  /* ---------- 0.7.0 の新アイテム（2026-12-05） ---------- */
  quartz: (k, c) => {
    // 六角柱の結晶の群れ
    const hex6 = (r) => Array.from({ length: 6 }, (_, i) => [Math.cos((i * Math.PI) / 3) * r, Math.sin((i * Math.PI) / 3) * r]);
    k.rock(shade(c, 0.6), 0.07, 0, 0.02, 0, 31, { subdivisions: 0, rough: 0.3, sy: 0.5 });
    [[0, 0, 0.16, 0], [0.05, 0.03, 0.11, 0.35], [-0.05, -0.02, 0.12, -0.4], [0.02, -0.06, 0.09, 0.5]].forEach(([x, z, h, r]) => {
      k.prism(c, hex6(0.025), h, x, 0.02, z, { top: 0.35, rz: r, rx: r * 0.5 });
    });
  },
  silica: (k, c) => {
    k.cylinder(shade(c, 0.95), 0.06, 0.2, 0.06, 0, 0, 0, { tessellation: 10 });
    k.rock(shade(c, 1.08), 0.03, 0.06, 0.02, 0.04, 7, { subdivisions: 0 });
    k.rock(shade(c, 0.9), 0.025, -0.07, 0.015, -0.03, 8, { subdivisions: 0 });
  },
  crystal_oscillator: (k, c) => {
    k.slab('#2d6b3a', 0.16, 0.012, 0.12, 0.01, 0, 0, 0);
    k.slab(STEEL, 0.09, 0.035, 0.05, 0.02, 0, 0.012, 0);
    k.box(c, 0.05, 0.004, 0.02, 0, 0.047, 0);
    for (const x of [-0.035, 0.035]) k.box(BRASS, 0.006, 0.004, 0.04, x, 0.012, 0.045);
  },
  semiconductor: (k, c) => {
    k.slab('#1d2126', 0.12, 0.022, 0.12, 0.008, 0, 0.008, 0);
    k.box(c, 0.05, 0.004, 0.05, 0, 0.03, 0);
    for (let i = -2; i <= 2; i += 1) {
      k.box(STEEL, 0.008, 0.008, 0.16, i * 0.022, 0, 0);
      k.box(STEEL, 0.16, 0.008, 0.008, 0, 0, i * 0.022);
    }
  },
  seeds: (k, c) => {
    const spots = [[0, 0], [0.04, 0.02], [-0.035, 0.03], [0.02, -0.04], [-0.03, -0.025], [0.05, -0.02], [-0.01, 0.05]];
    spots.forEach(([x, z], i) => k.blob(shade(c, 0.85 + (i % 3) * 0.1), 0.018, x, 0.015, z, { subdivisions: 0, sy: 0.7, sx: 0.8 }));
  },
  wheat: (k, c) => {
    // 束ねた穂。茎は横倒し（長い向き +Z）
    for (const [x, y] of [[0, 0.02], [0.025, 0.03], [-0.025, 0.03], [0.012, 0.05], [-0.012, 0.05]]) {
      k.pipe(shade(c, 0.85), 0.26, 0.01, x, y, -0.03, 'z', { tessellation: 5 });
      k.blob(c, 0.022, x, y, 0.12, { subdivisions: 0, sz: 2.2 });
    }
    k.pipe('#a0743a', 0.015, 0.075, 0, 0.035, -0.02, 'z', { tessellation: 8 });
  },
  cotton_seeds: (k, c) => {
    // 種に白い綿毛が少し残る
    const spots = [[0, 0], [0.045, 0.02], [-0.04, 0.03], [0.02, -0.045], [-0.035, -0.03]];
    spots.forEach(([x, z], i) => {
      k.blob(shade(c, 0.8 + (i % 3) * 0.12), 0.022, x, 0.018, z, { subdivisions: 0, sy: 0.75, sz: 1.3 });
      k.blob('#f4f1e8', 0.011, x, 0.034, z + 0.012, { subdivisions: 0 });
    });
  },
  cotton: (k, c) => {
    // はじけた綿の実。下に茶色いがく
    for (let i = 0; i < 4; i += 1) {
      const a = (i * Math.PI) / 2 + 0.4;
      k.blob(shade(c, 0.95 + (i % 2) * 0.06), 0.05, Math.cos(a) * 0.045, 0.075, Math.sin(a) * 0.045, { subdivisions: 1 });
      k.box('#7a5a3a', 0.035, 0.012, 0.08, Math.cos(a + 0.8) * 0.045, 0.025, Math.sin(a + 0.8) * 0.045, { ry: -a - 0.8 + Math.PI / 2 });
    }
    k.blob(shade(c, 1.04), 0.045, 0, 0.11, 0, { subdivisions: 1 });
    k.pipe('#7a5a3a', 0.08, 0.016, 0, 0.012, -0.08, 'z', { tessellation: 6 });
  },
  carrot: (k, c) => {
    k.cylinder(c, 0.2, 0.06, 0.012, 0, 0.035, -0.02, { tessellation: 8, rx: Math.PI / 2 });
    for (const r of [-0.4, 0, 0.4]) k.box('#3f8a3a', 0.012, 0.006, 0.08, Math.sin(r) * 0.03, 0.035, -0.14, { ry: r });
  },
  potato: (k, c) => {
    k.rock(c, 0.06, 0, 0.045, 0, 13, { subdivisions: 1, rough: 0.15, sz: 1.35, sy: 0.8 });
    k.blob(shade(c, 0.7), 0.008, 0.03, 0.08, 0.02, { subdivisions: 0 });
  },
  raw_meat: (k, c) => {
    k.slab(c, 0.15, 0.04, 0.12, 0.03, 0, 0, 0);
    k.slab('#f0e4d8', 0.152, 0.012, 0.03, 0.012, 0, 0.03, 0.035);
    k.pipe('#f2ede4', 0.08, 0.022, 0.07, 0.022, -0.03, 'x', { tessellation: 6 });
  },
  cooked_meat: (k, c) => {
    k.slab(c, 0.15, 0.045, 0.12, 0.03, 0, 0, 0);
    for (const z of [-0.03, 0, 0.03]) k.box(shade(c, 0.6), 0.152, 0.004, 0.008, 0, 0.044, z);
    k.pipe('#f2ede4', 0.08, 0.022, 0.07, 0.024, -0.03, 'x', { tessellation: 6 });
  },
  bread: (k, c) => {
    k.slab(c, 0.12, 0.07, 0.2, 0.04, 0, 0, 0);
    for (const z of [-0.05, 0, 0.05]) k.box(shade(c, 1.2), 0.08, 0.006, 0.012, 0, 0.068, z, { ry: 0.5 });
  },
  baked_potato: (k, c) => {
    k.rock(c, 0.06, 0, 0.045, 0, 13, { subdivisions: 1, rough: 0.15, sz: 1.35, sy: 0.8 });
    k.box('#f4e3a0', 0.03, 0.01, 0.07, 0, 0.088, 0);
  },
  egg: (k, c) => {
    k.blob(c, 0.045, 0, 0.055, 0, { subdivisions: 2, sy: 1.3 });
  },
  leather: (k, c) => {
    k.prism(c, [[-0.1, -0.08], [-0.04, -0.1], [0.06, -0.09], [0.1, -0.03], [0.09, 0.08], [0.02, 0.1], [-0.08, 0.09], [-0.1, 0.02]], 0.015);
    k.prism(shade(c, 0.8), [[-0.06, -0.05], [0.05, -0.05], [0.05, 0.05], [-0.06, 0.05]], 0.017);
  },
  // 敵が落とす素材（2026-12-24）: 岩の殻が割れて、中の核が見える
  moss_core: (k, c) => {
    k.rock('#68636b', 0.085, 0, 0.07, 0, 21, { subdivisions: 1, rough: 0.2 });
    k.rock(c, 0.06, -0.03, 0.115, 0.01, 22, { subdivisions: 1, rough: 0.2, sy: 0.55, sx: 1.2 });
    k.rock(shade(c, 0.85), 0.035, 0.06, 0.09, -0.04, 23, { subdivisions: 1, rough: 0.2, sy: 0.7 });
    k.blob(ORANGE, 0.03, 0.045, 0.065, 0.06, { subdivisions: 0 });
  },
  dry_core: (k, c) => {
    k.rock(c, 0.08, 0, 0.066, 0, 31, { subdivisions: 1, rough: 0.24 });
    k.rock(shade(c, 1.18), 0.05, -0.045, 0.1, -0.03, 32, { subdivisions: 1, rough: 0.24 });
    k.rock(shade(c, 0.78), 0.04, 0.055, 0.045, -0.05, 33, { subdivisions: 1, rough: 0.24 });
    k.blob(ORANGE, 0.03, 0.035, 0.075, 0.06, { subdivisions: 0 });
  },
  crystal_core: (k, c) => {
    k.rock('#45414a', 0.075, 0, 0.055, 0, 41, { subdivisions: 1, rough: 0.2 });
    for (const [x, z, rx, rz, h] of [[0, 0, 0, 0, 0.11], [-0.045, 0.02, 0.2, 0.55, 0.08], [0.045, -0.01, -0.1, -0.55, 0.085], [0, -0.045, -0.6, 0, 0.07]]) {
      k.cylinder(h > 0.1 ? shade(c, 1.08) : c, h, 0.042, 0.004, x, 0.095 + h * 0.25, z, { tessellation: 6, rx, rz });
    }
  },
  blue_mane: (k, c) => {
    // 根元をたばねた、羽のようなたてがみの束
    for (const [ry, lift, tone] of [[-0.42, 0, 0.82], [0.42, 0.004, 0.9], [-0.2, 0.012, 1], [0.2, 0.016, 1.08], [0, 0.024, 1.18]]) {
      k.prism(shade(c, tone), [[0, -0.1], [0.03, -0.02], [0.026, 0.07], [0, 0.14], [-0.026, 0.07], [-0.03, -0.02]], 0.01, Math.sin(ry) * 0.03, 0.006 + lift, 0, { ry });
    }
    k.slab('#ece3d3', 0.06, 0.045, 0.03, 0.01, 0, 0, -0.085);
  },
  wool: (k, c) => {
    for (const [x, y, z, r] of [[0, 0.05, 0, 0.055], [0.05, 0.04, 0.03, 0.04], [-0.05, 0.04, -0.02, 0.045], [0.01, 0.08, -0.03, 0.035]]) k.blob(shade(c, 0.95 + r), r, x, y, z, { subdivisions: 1 });
  },
  feather: (k, c) => {
    k.prism(c, [[0, -0.12], [0.035, -0.05], [0.03, 0.06], [0, 0.12], [-0.03, 0.06], [-0.035, -0.05]], 0.008, 0, 0.004, 0, { ry: 0.3 });
    k.box('#d8d0c0', 0.006, 0.01, 0.26, 0, 0.004, 0, { ry: 0.3 });
  },
  cloth: (k, c) => {
    k.slab(c, 0.18, 0.03, 0.14, 0.01, 0, 0, 0);
    k.slab(shade(c, 0.9), 0.17, 0.03, 0.13, 0.01, 0, 0.03, 0);
    k.slab(shade(c, 1.05), 0.16, 0.03, 0.12, 0.01, 0, 0.06, 0);
    k.box(shade(c, 0.7), 0.02, 0.094, 0.15, 0.06, 0, 0); // 2026-12-17: 布の面と 1mm でちらついた
  },
  fertilizer: (k, c) => {
    k.slab(c, 0.14, 0.12, 0.1, 0.03, 0, 0, 0);
    k.slab(shade(c, 0.85), 0.1, 0.03, 0.07, 0.02, 0, 0.12, 0);
    k.box('#3f8a3a', 0.142, 0.03, 0.06, 0, 0.05, 0);
  },
  // 収穫量の肥料: 速度の肥料と同じ袋で、帯が黄色の2本
  fertilizer_yield: (k, c) => {
    k.slab(c, 0.14, 0.12, 0.1, 0.03, 0, 0, 0);
    k.slab(shade(c, 0.85), 0.1, 0.03, 0.07, 0.02, 0, 0.12, 0);
    k.box('#e7c65a', 0.142, 0.02, 0.06, 0, 0.03, 0);
    k.box('#e7c65a', 0.142, 0.02, 0.06, 0, 0.07, 0);
  },
  black_powder: (k, c) => {
    // 粉の山（2026-12-24 ユーザー指示「粉末状だとわかりやすい」）。すその広い山と、こぼれた粒
    let y = 0;
    for (const [height, bottom, top] of [[0.018, 0.3, 0.25], [0.04, 0.25, 0.15], [0.035, 0.15, 0.05], [0.01, 0.05, 0.012]]) {
      k.cylinder(c, height, bottom, top, 0, y, 0, { tessellation: 16 });
      y += height;
    }
    for (let i = 0; i < 46; i += 1) {
      const angle = i * 2.4; // 黄金角。まんべんなく散らす
      const r = 0.165 * Math.sqrt((i + 0.5) / 46);
      const top = r < 0.025 ? 0.095 : r < 0.075 ? 0.058 + (0.075 - r) * 0.7 : r < 0.125 ? 0.018 + (0.125 - r) * 0.8 : r < 0.15 ? (0.15 - r) * 0.72 : 0;
      const size = 0.012 + (i % 3) * 0.004;
      k.box(shade(c, i % 4 === 0 ? 1.9 : i % 2 ? 1.35 : 0.7), size, size, size, Math.cos(angle) * r, top - size * 0.3, Math.sin(angle) * r, { ry: angle });
    }
  },
  bullet: (k, c) => {
    // ボルトアクションライフル・アサルトライフルの銃弾。数発を並べる
    for (const [x, z] of [[-0.04, 0], [0, 0.02], [0.04, -0.01]]) {
      k.cylinder(BRASS, 0.08, 0.026, 0.026, x, 0, z, { tessellation: 8 });
      k.cylinder(c, 0.035, 0.024, 0.008, x, 0.08, z, { tessellation: 8 });
    }
  },
  bullet_tip: (k, c) => {
    // 鉛の弾頭。先の丸いピストル弾（.45 ACP）の形
    for (const [x, z] of TWO_ROUNDS) lathe(k, c, PISTOL_BULLET, x, z, 0.0115);
  },
  cartridge_case: (k, c) => {
    // 真鍮の薬莢。同じ .45 ACP の空薬莢の形（底のみぞと、口の暗い穴）
    for (const [x, z] of TWO_ROUNDS) {
      const top = lathe(k, c, PISTOL_CASE, x, z, 0.0105);
      k.cylinder('#2a2418', 0.004, 0.1, 0.1, x, top, z, { tessellation: 14 });
    }
  },
  shell: (k, c) => {
    // ショットガンのシェル（筒は樹脂、底は真鍮）
    for (const [x, z] of [[-0.035, 0], [0.035, 0.01]]) {
      k.cylinder(BRASS, 0.025, 0.05, 0.05, x, 0, z, { tessellation: 10 });
      k.cylinder(c, 0.1, 0.046, 0.046, x, 0.025, z, { tessellation: 10 });
    }
  },
  spear: (k, c) => {
    // 槍: 鉄のロッドの柄に鉄板の穂先。長い向き +Z、刃は水平
    k.pipe('#5b3a24', 0.5, 0.02, 0, 0.012, -0.08, 'z', { tessellation: 6 });
    for (const z of [-0.25, -0.22, -0.19]) k.pipe('#3a2416', 0.01, 0.026, 0, 0.012, z, 'z', { tessellation: 6 });
    k.pipe(GUNMETAL, 0.035, 0.03, 0, 0.012, 0.18, 'z', { tessellation: 8 });
    k.prism(c, [[-0.03, 0], [0.03, 0], [0.012, 0.09], [0, 0.13], [-0.012, 0.09]], 0.01, 0, 0.007, 0.19);
    k.prism(shade(c, 0.75), [[-0.004, 0.005], [0.004, 0.005], [0.004, 0.09], [-0.004, 0.09]], 0.012, 0, 0.007, 0.19);
    k.slab(ORANGE, 0.03, 0.028, 0.02, 0.006, 0, -0.002, 0.165);
  },
  shotgun: (k, c) => {
    // ショットガン: 横から見た形。銃身の下に筒形の弾倉と、前後に動く先台（ポンプ）
    k.prism('#5b3a24', [[-0.03, 0], [0.03, 0], [0.03, 0.12], [-0.03, 0.12]], 0.075, 0, 0.025, -0.25, { top: 1 });
    k.box('#5b3a24', 0.05, 0.05, 0.1, 0, 0.05, -0.12, { rx: 0.25 });
    k.slab(c, 0.06, 0.07, 0.15, 0.012, 0, 0.07, -0.02);
    k.box('#3a2a20', 0.045, 0.08, 0.04, 0, 0.0, -0.07, { rx: -0.3 });
    k.pipe(GUNMETAL, 0.3, 0.036, 0, 0.125, 0.18, 'z', { tessellation: 8 });
    k.pipe(DARK, 0.26, 0.03, 0, 0.088, 0.15, 'z', { tessellation: 8 });
    k.pipe('#5b3a24', 0.1, 0.05, 0, 0.088, 0.12, 'z', { tessellation: 8 });
    for (const z of [0.09, 0.11, 0.13, 0.15]) k.pipe('#3a2416', 0.006, 0.054, 0, 0.088, z, 'z', { tessellation: 8 });
    k.pipe(DARK, 0.02, 0.044, 0, 0.125, 0.33, 'z', { tessellation: 8 });
    k.box('#c03a2a', 0.062, 0.016, 0.04, 0, 0.1, -0.05);
    k.box(DARK, 0.012, 0.012, 0.02, 0, 0.145, 0.32);
  },
  ration: (k, c) => {
    k.slab(c, 0.11, 0.05, 0.2, 0.015, 0, 0, 0);
    k.box(shade(c, 0.7), 0.114, 0.052, 0.05, 0, 0, 0);
    k.box('#f2f2f2', 0.115, 0.012, 0.03, 0, 0.02, 0);
    k.box(shade(c, 1.1), 0.1, 0.03, 0.02, 0, 0.01, -0.105);
    k.box(shade(c, 1.1), 0.1, 0.03, 0.02, 0, 0.01, 0.105);
  },
  // ---- 1.0.0 段階7d: 仮の箱だった新アイテム ----
  aluminum_scrap: (k, c) => {
    const bits = [[-0.06, 0.02, 0.4], [0.05, -0.04, -0.6], [0.0, 0.07, 1.1], [0.07, 0.06, 0.2], [-0.05, -0.07, -1.2]];
    bits.forEach(([x, z, r], i) => k.prism(i % 2 ? shade(c, 0.85) : c, [[-0.05, -0.02], [0.05, -0.03], [0.04, 0.03], [-0.03, 0.025]], 0.012, x, 0.004 + i * 0.006, z, { ry: r, rx: 0.15 * (i - 2) }));
    k.pipe(shade(c, 1.1), 0.12, 0.02, 0.0, 0.03, -0.01, 'x', { tessellation: 6, ry: 0.7 });
  },
  alclad_sheet: (k, c) => {
    k.slab(shade(c, 0.88), 0.24, 0.014, 0.25, 0.02, 0, 0, 0, { ry: -0.08 });
    k.slab('#e9eef2', 0.24, 0.014, 0.25, 0.02, 0, 0.015, 0);
    k.slab(c, 0.24, 0.014, 0.25, 0.02, 0, 0.03, 0, { ry: 0.06 });
    for (const z of [-0.08, 0, 0.08]) k.box(shade(c, 0.75), 0.2, 0.003, 0.008, 0, 0.044, z);
  },
  aluminum_casing: (k, c) => {
    k.cylinder(c, 0.16, 0.15, 0.15, 0, 0, 0, { tessellation: 10 });
    k.cylinder(shade(c, 0.8), 0.02, 0.156, 0.156, 0, 0.02, 0, { tessellation: 10 });
    k.cylinder(shade(c, 0.8), 0.02, 0.156, 0.156, 0, 0.12, 0, { tessellation: 10 });
    k.cylinder(shade(c, 0.65), 0.01, 0.11, 0.11, 0, 0.16, 0, { tessellation: 10 });
  },
  processor: (k, c) => {
    k.slab('#1d5a3a', 0.2, 0.014, 0.2, 0.012, 0, 0, 0);
    k.slab(STEEL, 0.13, 0.02, 0.13, 0.01, 0, 0.014, 0);
    k.box(c, 0.08, 0.004, 0.08, 0, 0.034, 0);
    for (let i = 0; i < 7; i += 1) for (const s of [-1, 1]) {
      k.box(BRASS, 0.006, 0.004, 0.02, -0.075 + i * 0.025, 0.012, s * 0.085);
      k.box(BRASS, 0.02, 0.004, 0.006, s * 0.085, 0.012, -0.075 + i * 0.025);
    }
  },
  memory: (k, c) => {
    k.box('#1d5a3a', 0.016, 0.07, 0.28, 0, 0, 0);
    for (let i = 0; i < 4; i += 1) k.box(c, 0.022, 0.04, 0.05, 0, 0.018, -0.1 + i * 0.066);
    k.box(BRASS, 0.018, 0.012, 0.24, 0, 0, 0);
    k.box(DARK, 0.01, 0.02, 0.02, 0, 0.002, 0.04);
  },
  storage_drive: (k, c) => {
    k.slab(c, 0.16, 0.04, 0.22, 0.012, 0, 0, 0);
    k.box(GUNMETAL, 0.12, 0.004, 0.16, 0, 0.04, 0.0);
    k.box(DARK, 0.1, 0.02, 0.008, 0, 0.01, 0.108);
    k.box(CYAN, 0.014, 0.008, 0.004, 0.06, 0.02, -0.11);
    k.cylinder(shade(c, 1.15), 0.004, 0.08, 0.08, 0, 0.042, -0.02, { tessellation: 12 });
  },
  gpu: (k, c) => {
    k.slab(DARK, 0.18, 0.05, 0.28, 0.015, 0, 0, 0);
    k.box(c, 0.184, 0.012, 0.284, 0, 0.05, 0);
    for (const z of [-0.07, 0.07]) {
      k.cylinder('#16181b', 0.006, 0.11, 0.11, 0, 0.062, z, { tessellation: 12 });
      k.cylinder(GUNMETAL, 0.01, 0.03, 0.03, 0, 0.064, z, { tessellation: 8 });
    }
    k.box(BRASS, 0.012, 0.01, 0.16, -0.095, 0.0, 0.03);
    k.box(STEEL, 0.19, 0.04, 0.012, 0, 0.005, -0.145);
  },
  fish: (k, c) => {
    k.blob(c, 0.06, 0, 0.045, 0, { subdivisions: 1, sx: 0.7, sy: 0.8, sz: 2.0 });
    k.blob(shade(c, 1.25), 0.05, 0, 0.032, 0.01, { subdivisions: 1, sx: 0.6, sy: 0.45, sz: 1.8 });
    k.prism(shade(c, 0.8), [[0, 0], [0.04, -0.06], [-0.04, -0.06]], 0.012, 0, 0.04, -0.105, { rz: Math.PI / 2 });
    k.box(shade(c, 0.8), 0.008, 0.035, 0.05, 0, 0.085, 0.0);
    for (const x of [-0.03, 0.03]) k.blob('#111111', 0.008, x, 0.055, 0.085, { subdivisions: 0 });
  },
  cooked_fish: (k, c) => {
    k.cylinder('#d8d2c4', 0.012, 0.26, 0.26, 0, 0, 0, { tessellation: 12, sz: 0.65 });
    k.blob(c, 0.06, 0, 0.05, 0, { subdivisions: 1, sx: 0.7, sy: 0.7, sz: 2.0 });
    k.prism(shade(c, 0.75), [[0, 0], [0.04, -0.06], [-0.04, -0.06]], 0.012, 0, 0.045, -0.105, { rz: Math.PI / 2 });
    for (const z of [-0.04, 0.0, 0.04]) k.box('#3a2414', 0.11, 0.004, 0.008, 0, 0.088, z, { ry: 0.5 });
  },
  fried_egg: (k, c) => {
    k.cylinder('#d8d2c4', 0.012, 0.26, 0.26, 0, 0, 0, { tessellation: 12 });
    k.blob('#f7f3ea', 0.09, -0.01, 0.006, 0.0, { subdivisions: 1, sx: 1.1, sy: 0.12, sz: 0.9 });
    k.blob(c, 0.035, 0.015, 0.018, 0.01, { subdivisions: 1, sy: 0.6 });
  },
  arrow: (k, c) => {
    k.pipe('#a8784a', 0.3, 0.012, 0, 0.02, 0, 'z', { tessellation: 5 });
    k.cylinder(STEEL, 0.05, 0.026, 0.0, 0, 0.02, 0.17, { tessellation: 4, rx: Math.PI / 2 });
    for (const r of [0, 2.1, 4.2]) k.box(c, 0.002, 0.03, 0.06, Math.sin(r) * 0.012, 0.02 + Math.cos(r) * 0.012, -0.12, { rz: r });
  },
  bow: (k, c) => {
    // 寝かせた弓（上から見て弧になる）
    const WOOD = '#7a4f2c';
    for (let i = -3; i <= 3; i += 1) {
      const a = i * 0.24;
      k.box(i === 0 ? '#3a2a20' : WOOD, 0.026, 0.026, 0.075, 0.1 - Math.cos(a) * 0.1, 0.01, Math.sin(a) * 0.24, { ry: a });
    }
    k.box('#e8e0cc', 0.005, 0.005, 0.4, 0.045, 0.02, 0);
  },
  fishing_rod: (k, c) => {
    k.pipe('#3a2a20', 0.09, 0.022, 0, 0.02, -0.17, 'z', { tessellation: 6 });
    k.pipe(c, 0.34, 0.012, 0, 0.03, 0.04, 'z', { tessellation: 5, rx: -0.12 });
    k.cylinder(GUNMETAL, 0.018, 0.04, 0.04, 0.02, 0.022, -0.12, { tessellation: 10, rz: Math.PI / 2 });
    k.box('#e8e0cc', 0.002, 0.002, 0.3, 0, 0.04, 0.04);
    k.blob('#e05a4f', 0.012, 0, 0.02, 0.21, { subdivisions: 0 });
  },
  parachute: (k, c) => {
    k.slab(c, 0.18, 0.12, 0.13, 0.03, 0, 0, 0);
    k.box(shade(c, 0.75), 0.184, 0.02, 0.134, 0, 0.09, 0);
    for (const x of [-0.06, 0.06]) k.box(DARK, 0.022, 0.13, 0.012, x, 0, -0.07);
    k.box('#e05a4f', 0.03, 0.03, 0.02, 0, 0.04, 0.07);
  },
  backpack: (k, c) => {
    k.slab(c, 0.2, 0.2, 0.12, 0.035, 0, 0, 0);
    k.slab(shade(c, 0.82), 0.16, 0.08, 0.04, 0.015, 0, 0.03, 0.07);
    k.box(shade(c, 0.7), 0.204, 0.03, 0.124, 0, 0.17, 0);
    for (const x of [-0.06, 0.06]) k.box(DARK, 0.025, 0.18, 0.012, x, 0.01, -0.066);
    k.box(BRASS, 0.02, 0.02, 0.01, 0, 0.12, 0.092);
  },
  att_suppressor: (k, c) => {
    k.pipe(c, 0.22, 0.06, 0, 0.03, 0, 'z', { tessellation: 10 });
    k.pipe(shade(c, 0.7), 0.02, 0.064, 0, 0.03, -0.1, 'z', { tessellation: 10 });
    k.pipe(DARK, 0.004, 0.02, 0, 0.03, 0.111, 'z', { tessellation: 8 });
  },
  att_muzzle_brake: (k, c) => {
    k.slab(c, 0.05, 0.05, 0.1, 0.012, 0, 0.005, 0);
    for (const z of [-0.025, 0.0, 0.025]) for (const x of [-1, 1]) k.box(DARK, 0.006, 0.026, 0.012, x * 0.024, 0.017, z);
  },
  att_long_barrel: (k, c) => {
    k.pipe(c, 0.3, 0.03, 0, 0.02, 0, 'z', { tessellation: 8 });
    k.pipe(shade(c, 0.7), 0.03, 0.036, 0, 0.02, -0.13, 'z', { tessellation: 8 });
    k.box(DARK, 0.008, 0.016, 0.012, 0, 0.034, 0.13);
  },
  att_short_barrel: (k, c) => {
    k.pipe(c, 0.14, 0.032, 0, 0.02, 0, 'z', { tessellation: 8 });
    k.pipe(shade(c, 0.7), 0.03, 0.038, 0, 0.02, -0.06, 'z', { tessellation: 8 });
  },
  att_red_dot: (k, c) => {
    k.box(DARK, 0.05, 0.012, 0.09, 0, 0, 0);
    k.slab(c, 0.05, 0.06, 0.05, 0.012, 0, 0.012, 0);
    k.box('#88d8ff', 0.036, 0.036, 0.004, 0, 0.024, 0.026);
    k.blob('#ff3a3a', 0.005, 0, 0.044, 0.02, { subdivisions: 0 });
  },
  att_scope: (k, c) => {
    k.pipe(c, 0.22, 0.04, 0, 0.06, 0, 'z', { tessellation: 10 });
    for (const z of [-0.1, 0.1]) k.pipe(shade(c, 0.8), 0.04, 0.056, 0, 0.06, z, 'z', { tessellation: 10 });
    k.cylinder(shade(c, 0.8), 0.03, 0.026, 0.026, 0, 0.07, 0, { tessellation: 8 });
    for (const z of [-0.05, 0.05]) k.box(DARK, 0.03, 0.04, 0.02, 0, 0, z);
    k.pipe('#88d8ff', 0.004, 0.05, 0, 0.06, 0.122, 'z', { tessellation: 10 });
  },
  att_ext_mag: (k, c) => {
    k.box(c, 0.04, 0.2, 0.06, 0, 0, 0, { rx: 0.15 });
    k.box(shade(c, 1.3), 0.042, 0.012, 0.062, 0, 0.0, 0.0, { rx: 0.15 });
    k.box(BRASS, 0.016, 0.01, 0.03, 0, 0.198, -0.02);
  },
  att_quick_mag: (k, c) => {
    k.box(c, 0.04, 0.13, 0.06, 0, 0, 0, { rx: 0.1 });
    k.box('#e2a23b', 0.044, 0.025, 0.064, 0, 0.0, 0.0, { rx: 0.1 });
    k.box(DARK, 0.03, 0.02, 0.012, 0, 0.0, -0.04);
    k.box(BRASS, 0.016, 0.01, 0.03, 0, 0.128, -0.01);
  },
};

/**
 * 銃とサイトの置き換え（2026-12-10）の品物: 種類から作る（銃は GLB をアイコンにするので、ここは読み込み前の代わり）
 */
function builderFor(item) {
  if (!item) return null;
  const equip = item.equip;
  if (equip?.gunClass) {
    if (equip.handgun) return handgunModel;
    return BUILDERS[{ sniper: 'pistol', dmr: 'pistol', bolt: 'pistol', lever: 'pistol', rifle: 'pistol', shotgun: 'shotgun' }[equip.gunClass] ?? 'rifle'];
  }
  if (item.category === 'ammo' && item.id.startsWith('ammo_')) return item.id === 'ammo_shotgun' ? BUILDERS.shell : BUILDERS.bullet;
  const att = item.attachment;
  if (!att) return null;
  if (att.slot === 'sight') {
    if (att.sightType === 'iron') return ironSightModel;
    if (att.sightType === 'window') return item.id.startsWith('sight_holo') ? holoSightModel : BUILDERS.att_red_dot;
    return scopeModel(att.zoom);
  }
  if (att.slot === 'muzzle') return item.id === 'muzzle_flash_hider' ? flashHiderModel : suppressorModel(item.id);
  if (att.slot === 'underbarrel') return gripModel(att.family, item.id);
  // 2026-12-16 全面入替で増えた部位（バレル・エルゴノミクス）: 読み込み前の代わりは近い形
  if (att.slot === 'barrel') return item.id === 'barrel_short' ? BUILDERS.att_short_barrel : BUILDERS.att_long_barrel;
  if (att.slot === 'mod') return item.id === 'mod_quick_mag' ? BUILDERS.att_quick_mag : BUILDERS.att_ext_mag;
  return null;
}

function handgunModel(k, c) {
  // 拳銃の代わりの形（横から見た形、+Z が銃口）
  k.slab(c, 0.03, 0.035, 0.19, 0.006, 0, 0.07, 0.04);
  k.box(DARK, 0.028, 0.1, 0.04, 0, 0.0, -0.03, { rx: -0.25 });
  k.box(DARK, 0.006, 0.025, 0.04, 0, 0.045, 0.02);
  k.box(GUNMETAL, 0.02, 0.012, 0.012, 0, 0.095, 0.12);
}

function ironSightModel(k) {
  k.box(DARK, 0.03, 0.012, 0.05, 0, 0, 0);
  k.box(DARK, 0.03, 0.04, 0.008, 0, 0.02, -0.02);
  k.ring(GUNMETAL, 0.022, 0.006, 0, 0.04, -0.02, { rx: Math.PI / 2 });
}

function holoSightModel(k, c) {
  k.box(DARK, 0.055, 0.014, 0.1, 0, 0, 0);
  k.slab(c, 0.06, 0.06, 0.07, 0.01, 0, 0.014, -0.01);
  k.box('#88d8ff', 0.045, 0.04, 0.004, 0, 0.026, 0.026);
  k.blob('#ff3a3a', 0.005, 0, 0.046, 0.02, { subdivisions: 0 });
}

function scopeModel(zoom) {
  // 倍率が高いほど長く太い
  const length = 0.12 + Math.min(8, zoom) * 0.025;
  const tube = 0.032 + Math.min(8, zoom) * 0.003;
  return (k, c) => {
    k.pipe(c, length, tube, 0, 0.055, 0, 'z', { tessellation: 10 });
    for (const z of [-length / 2, length / 2]) k.pipe(shade(c, 0.8), 0.035, tube * 1.35, 0, 0.055, z, 'z', { tessellation: 10 });
    k.cylinder(shade(c, 0.8), 0.026, 0.022, 0.022, 0, 0.065, 0, { tessellation: 8 });
    for (const z of [-length * 0.25, length * 0.25]) k.box(DARK, 0.026, 0.04, 0.018, 0, 0.0, z);
    k.pipe('#88d8ff', 0.004, tube * 1.2, 0, 0.055, length / 2 + 0.018, 'z', { tessellation: 10 });
  };
}

function flashHiderModel(k, c) {
  k.pipe(c, 0.08, 0.034, 0, 0.03, 0, 'z', { tessellation: 8 });
  for (let i = 0; i < 4; i += 1) k.box(DARK, 0.006, 0.036, 0.03, Math.cos(i * 1.57) * 0.012, 0.03 + Math.sin(i * 1.57) * 0.012, 0.025);
}

function suppressorModel(id) {
  const thick = id === 'muzzle_composite' ? 0.07 : id === 'muzzle_light' ? 0.05 : 0.06;
  return (k, c) => {
    k.pipe(c, 0.22, thick, 0, 0.03, 0, 'z', { tessellation: 10 });
    k.pipe(shade(c, 0.7), 0.02, thick + 0.004, 0, 0.03, -0.1, 'z', { tessellation: 10 });
    if (id === 'muzzle_composite') k.pipe(shade(c, 1.3), 0.06, thick + 0.006, 0, 0.03, 0.04, 'z', { tessellation: 10 });
    k.pipe(DARK, 0.004, 0.02, 0, 0.03, 0.111, 'z', { tessellation: 8 });
  };
}

function gripModel(family, id) {
  const large = /large|classic|stepped|slim_stubby/.test(id);
  return (k, c) => {
    k.box(DARK, 0.03, 0.012, 0.07, 0, 0, 0); // レールに付く台
    if (family === 'angled') {
      k.prism(c, [[-0.05, 0], [0.04, 0], [0.04, 0.012], [-0.03, -0.035]], 0.028, 0, -0.004, 0);
      if (large) k.box(shade(c, 0.8), 0.03, 0.012, 0.03, 0, -0.03, 0.02);
    } else {
      const height = family === 'stubby' ? (large ? 0.05 : 0.035) : (large ? 0.1 : 0.08);
      k.cylinder(c, height, 0.03, 0.026, 0, -height, 0, { tessellation: 8 });
      if (/ribbed/.test(id)) for (let y = 0.02; y < height; y += 0.02) k.cylinder(shade(c, 0.75), 0.006, 0.032, 0.032, 0, -y, 0, { tessellation: 8 });
    }
  };
}

/** 定義の無いアイテム用: アイテムの色の箱（角に金具） */
function fallbackCrate(k, c) {
  k.slab(c, 0.2, 0.15, 0.2, 0.02, 0, 0, 0);
  k.box(shade(c, 0.7), 0.206, 0.02, 0.206, 0, 0.065, 0);
  for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) k.box(GUNMETAL, 0.03, 0.152, 0.03, x * 0.09, 0, z * 0.09);
}

/** ホットバーの道具（アイテムではない）のモデル。アイコン用の id は tool_<道具> */
export const TOOL_MODEL_IDS = ['tool_hand_tool', 'tool_sonar'];

/**
 * アイコンを撮る向き（既定は斜め上から）。alpha/beta は ArcRotateCamera の角度。
 * 刃物・つるはしは真上寄りから斜めに、銃・スキャナーは真横から撮ると形が読みやすい。
 */
const TOP_DIAGONAL = { alpha: -Math.PI / 2 - Math.PI / 4, beta: 0.45 };
const SIDE = { alpha: 0.18, beta: 1.32 };
export const ICON_VIEWS = {
  dagger: TOP_DIAGONAL,
  sword: TOP_DIAGONAL,
  tool_hand_tool: TOP_DIAGONAL,
  pickaxe: TOP_DIAGONAL,
  axe: TOP_DIAGONAL,
  hoe: { alpha: -Math.PI / 2 - Math.PI / 4, beta: 1.0 },
  sickle: TOP_DIAGONAL,
  pistol: SIDE,
  rifle: SIDE,
  shotgun: SIDE,
  spear: TOP_DIAGONAL,
  object_scanner: SIDE,
  chainsaw: SIDE,
  iron_rod: { alpha: -Math.PI / 2 - 0.9, beta: 0.8 },
  steel_rod: { alpha: -Math.PI / 2 - 0.9, beta: 0.8 },
  bow: TOP_DIAGONAL,
  fish: SIDE,
  cooked_fish: { alpha: -Math.PI / 2 - 0.6, beta: 0.75 },
  fishing_rod: SIDE,
  arrow: TOP_DIAGONAL,
  att_suppressor: SIDE,
  att_long_barrel: SIDE,
  att_short_barrel: SIDE,
  att_scope: SIDE,
  att_red_dot: SIDE,
  att_ext_mag: SIDE,
  att_quick_mag: SIDE,
  memory: SIDE,
};
/** 銃・アタッチメント（2026-12-10）は横から撮る */
export function iconViewFor(item) {
  if (!item) return null;
  if (item.equip?.gunClass || item.attachment) return SIDE;
  return null;
}

/** 3Dモデルのあるアイテムか（Mod の新アイテムは false） */
export function hasItemModel(itemId) {
  return itemId in BUILDERS;
}

/**
 * アイテムのモデルを作って1メッシュで返す（頂点カラー＋共通マテリアル）
 * @returns {BABYLON.Mesh}
 */
export function buildItemModel(scene, gameData, itemId) {
  // 2026-12-16: 素材サイト（Free Game 3D Assets、CC0）のモデルがあるアイテムはそれを使う（tools/site-models で変換）
  if (SITE_ITEMS.models[itemId]) {
    const mesh = buildSiteModel(scene, SITE_ITEMS, itemId, `item_${itemId}`);
    mesh.isPickable = false;
    return mesh;
  }
  const item = gameData.items.get(itemId);
  const color = item?.color ?? '#999999';
  const kit = new ItemKit(scene, `item_${itemId}`);
  (BUILDERS[itemId] ?? builderFor(item) ?? fallbackCrate)(kit, color, item);
  const mesh = kit.build(null, { textured: false });
  mesh.isPickable = false;
  return mesh;
}
