/**
 * structureModels.js
 * 土台（床）と道路の塗装、計測ゲートのモデル。
 *
 * 土台は大量に敷かれるので、1枚ずつメッシュを作らず thin instance でまとめて描く（仕様24-2）。
 * 塗装は模様ごとに1枚の板（路面＋白線などを描いたテクスチャ）を thin instance で並べる。
 */
import { SlotIndex } from './thinBatch.js';
import { ModelKit, toColor4 } from './modelKit.js';
import { CORNER_UV, cornerHeights, diagonalStart, slopeCode } from '../world/slopeShape.js';
import { PALETTE } from './models.js';
import { ROOF_THICKNESS, RoofSystem } from '../systems/walls.js';

const { TransformNode, MeshBuilder, StandardMaterial, Color3, DynamicTexture, Texture, Matrix, Quaternion, Vector3, VertexData, VertexBuffer } = BABYLON;

/**
 * 箱を坂の形（くさび）に変える: 上面の +Z 側の辺を low の高さまで下げる。
 * 坂は -Z（設備の正面と同じ向き）へ上る
 */
function wedgeify(mesh, low) {
  const positions = mesh.getVerticesData(VertexBuffer.PositionKind);
  const indices = mesh.getIndices();
  const top = Math.max(...positions.filter((_, i) => i % 3 === 1));
  for (let i = 0; i < positions.length; i += 3) {
    if (positions[i + 1] > top - 1e-4 && positions[i + 2] > 0) positions[i + 1] = low;
  }
  const normals = [];
  VertexData.ComputeNormals(positions, indices, normals);
  mesh.setVerticesData(VertexBuffer.PositionKind, positions);
  mesh.setVerticesData(VertexBuffer.NormalKind, normals);
  return mesh;
}

export const FOUNDATION_TOP = 0.06;

/** 模様ごとの描き方（128px の正方形。上 = 進行方向） */
const PATTERNS = {
  asphalt: () => {},
  line_white: (ctx, s) => { ctx.fillStyle = '#f2f2ee'; ctx.fillRect(s / 2 - 5, 0, 10, s); },
  line_yellow: (ctx, s) => { ctx.fillStyle = '#f2b233'; ctx.fillRect(s / 2 - 13, 0, 8, s); ctx.fillRect(s / 2 + 5, 0, 8, s); },
  lane: (ctx, s) => { ctx.fillStyle = '#f2f2ee'; ctx.fillRect(s / 2 - 4, 8, 8, s / 2 - 16); ctx.fillRect(s / 2 - 4, s / 2 + 8, 8, s / 2 - 16); },
  stop: (ctx, s) => { ctx.fillStyle = '#f2f2ee'; ctx.fillRect(0, 6, s, 22); },
  arrow: (ctx, s) => {
    ctx.fillStyle = '#f2f2ee';
    ctx.beginPath();
    ctx.moveTo(s / 2, 12);
    ctx.lineTo(s / 2 + 30, 52);
    ctx.lineTo(s / 2 + 11, 52);
    ctx.lineTo(s / 2 + 11, s - 14);
    ctx.lineTo(s / 2 - 11, s - 14);
    ctx.lineTo(s / 2 - 11, 52);
    ctx.lineTo(s / 2 - 30, 52);
    ctx.closePath();
    ctx.fill();
  },
  start: (ctx, s) => checker(ctx, s, s / 2 - 16, 32, '#f2f2ee', '#16181b', '#58d68d'),
  goal: (ctx, s) => checker(ctx, s, 0, s, '#f2f2ee', '#16181b', null),
  parking: (ctx, s) => {
    ctx.fillStyle = '#f2f2ee';
    ctx.fillRect(4, 0, 8, s - 4);
    ctx.fillRect(s - 12, 0, 8, s - 4);
    ctx.fillRect(4, s - 12, s - 8, 8);
  },
};

function checker(ctx, s, y0, height, light, dark, accent) {
  const n = 8;
  const cell = s / n;
  for (let row = 0; row < Math.round(height / cell); row += 1) {
    for (let col = 0; col < n; col += 1) {
      ctx.fillStyle = (row + col) % 2 ? dark : light;
      ctx.fillRect(col * cell, y0 + row * cell, cell, cell);
    }
  }
  if (accent) {
    ctx.fillStyle = accent;
    ctx.fillRect(0, y0 - 4, s, 3);
    ctx.fillRect(0, y0 + height + 1, s, 3);
  }
}

function patternMaterial(scene, pattern) {
  const size = 128;
  const texture = new DynamicTexture(`paint_${pattern}`, { width: size, height: size }, scene, true, Texture.TRILINEAR_SAMPLINGMODE);
  const ctx = texture.getContext();
  // 路面（アスファルト）と細かな粒
  ctx.fillStyle = '#2c3035';
  ctx.fillRect(0, 0, size, size);
  for (let i = 0; i < 220; i += 1) {
    ctx.fillStyle = Math.random() < 0.5 ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.12)';
    ctx.fillRect(Math.random() * size, Math.random() * size, 2, 2);
  }
  ctx.strokeStyle = 'rgba(0,0,0,0.35)';
  ctx.lineWidth = 2;
  ctx.strokeRect(1, 1, size - 2, size - 2);
  PATTERNS[pattern]?.(ctx, size);
  texture.update(true);
  texture.anisotropicFilteringLevel = 8;
  const material = new StandardMaterial(`paint_mat_${pattern}`, scene);
  material.diffuseTexture = texture;
  material.specularColor = new Color3(0.06, 0.06, 0.06);
  material.freeze();
  return material;
}

/**
 * 坂の形の立体（底 y=0、上面は角ごとに FOUNDATION_TOP + 0〜1）。斜めブロック（外角・内角）に使う。
 * 面ごとに頂点を分けるのでフラットシェーディングになる。上面はコンクリート、側面と底は暗め
 */
let frontSign = 0;
function triangleWinding() {
  // Babylon の表面の向き（頂点の回り方）を箱から調べる（手で決めず、エンジンの決まりに合わせる）
  if (frontSign) return frontSign;
  const box = MeshBuilder.CreateBox('winding_probe', { size: 1 });
  const p = box.getVerticesData(VertexBuffer.PositionKind);
  const n = box.getVerticesData(VertexBuffer.NormalKind);
  const idx = box.getIndices();
  const [a, b, c] = [idx[0], idx[1], idx[2]];
  const ab = [p[b * 3] - p[a * 3], p[b * 3 + 1] - p[a * 3 + 1], p[b * 3 + 2] - p[a * 3 + 2]];
  const ac = [p[c * 3] - p[a * 3], p[c * 3 + 1] - p[a * 3 + 1], p[c * 3 + 2] - p[a * 3 + 2]];
  const cross = [ab[1] * ac[2] - ab[2] * ac[1], ab[2] * ac[0] - ab[0] * ac[2], ab[0] * ac[1] - ab[1] * ac[0]];
  frontSign = Math.sign(cross[0] * n[a * 3] + cross[1] * n[a * 3 + 1] + cross[2] * n[a * 3 + 2]) || 1;
  box.dispose();
  return frontSign;
}

function slopeSolid(scene, name, code) {
  const sign = triangleWinding();
  const positions = [];
  const indices = [];
  const colors = [];
  const top = toColor4(PALETTE.concrete);
  const side = toColor4(PALETTE.concreteDark, 0.92);
  const tri = (a, b, c, outward, color) => {
    const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const ac = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const cross = [ab[1] * ac[2] - ab[2] * ac[1], ab[2] * ac[0] - ab[0] * ac[2], ab[0] * ac[1] - ab[1] * ac[0]];
    const dot = cross[0] * outward[0] + cross[1] * outward[1] + cross[2] * outward[2];
    if (Math.abs(dot) < 1e-9 && Math.hypot(...cross) < 1e-9) return; // つぶれた三角形
    const ordered = Math.sign(dot) === sign ? [a, b, c] : [a, c, b];
    const base = positions.length / 3;
    for (const v of ordered) {
      positions.push(v[0], v[1], v[2]);
      colors.push(color.r, color.g, color.b, 1);
    }
    indices.push(base, base + 1, base + 2);
  };
  const h = cornerHeights(code).map((value) => FOUNDATION_TOP + value);
  const corner = (k, y = h[k]) => [CORNER_UV[k][0] - 0.5, y, CORNER_UV[k][1] - 0.5];
  // 上面: 対角線で2枚
  const k0 = diagonalStart(code);
  const k = (i) => (k0 + i) % 4;
  tri(corner(k(0)), corner(k(1)), corner(k(2)), [0, 1, 0], top);
  tri(corner(k(0)), corner(k(2)), corner(k(3)), [0, 1, 0], top);
  // 側面（角 i → i+1 の辺）と底
  const outwards = [[-1, 0, 0], [0, 0, 1], [1, 0, 0], [0, 0, -1]];
  for (let i = 0; i < 4; i += 1) {
    const j = (i + 1) % 4;
    const out = outwards[i];
    tri(corner(i, 0), corner(j, 0), corner(j), out, side);
    tri(corner(i, 0), corner(j), corner(i), out, side);
  }
  tri(corner(0, 0), corner(1, 0), corner(2, 0), [0, -1, 0], side);
  tri(corner(0, 0), corner(2, 0), corner(3, 0), [0, -1, 0], side);
  const mesh = new BABYLON.Mesh(name, scene);
  const data = new VertexData();
  data.positions = positions;
  data.indices = indices;
  data.colors = colors;
  data.uvs = new Array((positions.length / 3) * 2).fill(0); // 結合する箱とそろえる（UV は build で付け直す）
  const normals = [];
  VertexData.ComputeNormals(positions, indices, normals);
  data.normals = normals;
  data.applyToMesh(mesh, true);
  return mesh;
}

/** 土台をまとめて描く */
export class FoundationRenderer {
  constructor(scene) {
    this.scene = scene;
    this.dirty = true;
    this.slots = new SlotIndex();
    const kit = new ModelKit(scene, 'foundation');
    kit.box(PALETTE.concrete, 1, FOUNDATION_TOP - 0.012, 1, 0, 0, 0);
    // 縁の面取りと継ぎ目（ガンメタルの細い枠）
    kit.box(PALETTE.concreteDark, 0.96, 0.012, 0.96, 0, FOUNDATION_TOP - 0.012, 0);
    kit.box(PALETTE.frameLight, 0.06, 0.014, 0.06, -0.47, FOUNDATION_TOP - 0.012, -0.47);
    this.base = kit.build(null);
    // ブロック・土台の立方体（地面と同じ高さに敷いた古い土台には付けない）
    const pillarKit = new ModelKit(scene, 'foundation_pillar');
    pillarKit.box(PALETTE.concreteDark, 1, 1, 1, 0, -1, 0);
    pillarKit.box(PALETTE.frame, 1.004, 0.04, 1.004, 0, -0.06, 0);
    pillarKit.box(PALETTE.frameLight, 0.08, 1, 0.08, -0.47, -1, -0.47);
    pillarKit.box(PALETTE.frameLight, 0.08, 1, 0.08, 0.47, -1, 0.47);
    this.pillar = pillarKit.build(null);
    // 斜めブロック・斜面（1×1の部品を区画の大きさに広げて使う。-Z へ1段上る）。縁取りと滑り止めの帯で坂だと分かるように
    const rampKit = new ModelKit(scene, 'foundation_ramp');
    wedgeify(rampKit.box(PALETTE.concrete, 1, 1 + FOUNDATION_TOP, 1, 0, 0, 0), FOUNDATION_TOP);
    const angle = Math.atan2(1, 1);
    const along = Math.SQRT2;
    for (const side of [-0.47, 0.47]) {
      // 横の縁（ガンメタルの枠）
      rampKit.box(PALETTE.frame, 0.06, 0.03, along, side, 0.5 + FOUNDATION_TOP - 0.012, 0, { rx: angle });
    }
    for (const t of [-0.3, -0.1, 0.1, 0.3]) {
      // 坂を横切る滑り止めの帯
      rampKit.box(PALETTE.frameLight, 0.84, 0.016, 0.05, 0, 0.5 + FOUNDATION_TOP - t - 0.006, t, { rx: angle });
    }
    this.ramp = rampKit.build(null);
    // 角斜面（回転0で -Z と -X の間の角が高い＝外角、その反対の角だけ低い＝内角）
    const cornerMesh = (name, code) => {
      const cornerKit = new ModelKit(scene, name);
      cornerKit.parts.push(slopeSolid(scene, `${name}_solid`, code));
      // 高い辺・角の目印（ガンメタルの小さな角当て）
      const high = cornerHeights(code);
      CORNER_UV.forEach(([u, v], index) => {
        if (high[index] < 1) return;
        cornerKit.box(PALETTE.frameLight, 0.08, 0.02, 0.08, (u - 0.5) * 0.9, FOUNDATION_TOP + 1 - 0.012, (v - 0.5) * 0.9);
      });
      return cornerKit.build(null);
    };
    // 畑土台（2026-12-05）: コンクリートの枠に耕した土。畝（うね）の筋
    const farmKit = new ModelKit(scene, 'foundation_farm');
    farmKit.box(PALETTE.concreteDark, 1, FOUNDATION_TOP - 0.03, 1, 0, 0, 0);
    farmKit.box('#5a3d26', 0.92, 0.03, 0.92, 0, FOUNDATION_TOP - 0.03, 0);
    for (const t of [-0.3, 0, 0.3]) farmKit.box('#6b4a2e', 0.9, 0.02, 0.1, 0, FOUNDATION_TOP, t);
    this.farm = farmKit.build(null);
    // まだ耕していない畑（2026-12-23）: 畝がなく、乾いた明るい土に短い草と小石
    const rawKit = new ModelKit(scene, 'foundation_farm_raw');
    rawKit.box(PALETTE.concreteDark, 1, FOUNDATION_TOP - 0.03, 1, 0, 0, 0);
    rawKit.box('#8a7350', 0.92, 0.03, 0.92, 0, FOUNDATION_TOP - 0.03, 0);
    for (const [x, z] of [[-0.3, -0.25], [0.26, -0.32], [0.05, 0.08], [-0.24, 0.3], [0.33, 0.24]]) {
      rawKit.box('#7d9a4e', 0.03, 0.09, 0.03, x, FOUNDATION_TOP, z, { rz: 0.25 });
      rawKit.box('#6c8a42', 0.03, 0.07, 0.03, x + 0.05, FOUNDATION_TOP, z + 0.02, { rz: -0.3 });
    }
    for (const [x, z] of [[0.18, -0.08], [-0.12, -0.38], [-0.38, 0.06]]) rawKit.box('#a39a86', 0.07, 0.03, 0.06, x, FOUNDATION_TOP, z, { ry: 0.6 });
    this.farmRaw = rawKit.build(null);
    /** 畑のマスを耕したか（worldRenderer から設定） */
    this.isTilled = () => true;
    this.cornerOuter = cornerMesh('foundation_corner_outer', slopeCode('outer', 0));
    this.cornerInner = cornerMesh('foundation_corner_inner', slopeCode('inner', 0));
    for (const mesh of [this.base, this.farm, this.farmRaw, this.pillar, this.ramp, this.cornerOuter, this.cornerInner]) {
      mesh.isPickable = false;
      mesh.receiveShadows = true;
      mesh.thinInstanceSetBuffer('matrix', new Float32Array(16), 16, false);
      mesh.thinInstanceCount = 0;
    }
    /** 地形の段の高さ（土台を除く）。worldRenderer から設定 */
    this.terrainLevelAt = () => 0;
    /** 設備の定義（worldRenderer から設定） */
    this.defOf = () => null;
    /** 塗装の板（模様・区画の大きさ・区画の中のマスごと） */
    this.decals = new Map();
  }

  /**
   * 塗装の板。tile×tile の区画の模様のうち (qi, qj) のマスの部分を、1×1の板に貼る
   * （土台は1×1、塗装は2×2単位なので、模様を4枚に分けて描く）
   */
  decal(pattern, tile = 1, qi = 0, qj = 0) {
    const key = `${pattern}:${tile}:${qi}:${qj}`;
    if (!this.decals.has(key)) {
      const mesh = MeshBuilder.CreateGround(`paint_${key}`, { width: 1, height: 1 }, this.scene);
      if (tile > 1) {
        const positions = mesh.getVerticesData(VertexBuffer.PositionKind);
        const uvs = [];
        for (let i = 0; i < positions.length; i += 3) uvs.push((positions[i] + 0.5 + qi) / tile, (positions[i + 2] + 0.5 + qj) / tile);
        mesh.setVerticesData(VertexBuffer.UVKind, uvs);
      }
      if (!this.patternMaterials) this.patternMaterials = new Map();
      if (!this.patternMaterials.has(pattern)) this.patternMaterials.set(pattern, patternMaterial(this.scene, pattern));
      mesh.material = this.patternMaterials.get(pattern);
      mesh.isPickable = false;
      mesh.receiveShadows = true;
      mesh.thinInstanceSetBuffer('matrix', new Float32Array(16), 16, false);
      mesh.thinInstanceCount = 0;
      this.decals.set(key, mesh);
    }
    return this.decals.get(key);
  }

  markDirty() {
    this.dirty = true;
  }

  /** 土台の一覧から作り直す（変更があったときだけ） */
  rebuild(buildings) {
    if (!this.dirty) return;
    this.dirty = false;
    this.slots.clear();
    const bases = [];
    const farms = [];
    const rawFarms = [];
    const ramps = [];
    const outers = [];
    const inners = [];
    const pillars = [];
    const byDecal = new Map();
    for (const building of buildings) {
      const def = this.defOf(building.typeId);
      if (def?.kind !== 'foundation') continue;
      const y = building.y ?? 0;
      // 1ブロックの部品を区画の大きさ（tile）に広げて描く
      const t = def.tile ?? 1;
      const cx = building.x + t / 2;
      const cz = building.z + t / 2;
      const rotation = Quaternion.RotationYawPitchRoll(((building.rotation ?? 0) * Math.PI) / 2, 0, 0);
      const { id } = building;
      const matrix = (rot) => ({ id, matrix: Matrix.Compose(new Vector3(t, 1, t), rot, new Vector3(cx, y, cz)) });
      if (def.ramp === 'outer') outers.push(matrix(rotation));
      else if (def.ramp === 'inner') inners.push(matrix(rotation));
      else if (def.ramp) ramps.push(matrix(rotation));
      else if (def.surface === 'farm') (this.isTilled(building.x, building.z) ? farms : rawFarms).push(matrix(Quaternion.Identity()));
      else bases.push(matrix(Quaternion.Identity()));
      let floor = Infinity;
      for (let dx = 0; dx < t; dx += 1) for (let dz = 0; dz < t; dz += 1) floor = Math.min(floor, this.terrainLevelAt(building.x + dx, building.z + dz));
      // ブロック・土台は高さ1の立方体（上面が y）。斜めブロック・斜面は坂の部分だけで、下には何も付けない（#740）
      const lift = def.ramp ? 0 : Math.min(1, y - floor);
      if (lift > 0) pillars.push({ id, matrix: Matrix.Compose(new Vector3(t, lift, t), Quaternion.Identity(), new Vector3(cx, y, cz)) });
      if (building.paint?.pattern && !def.ramp) {
        // 模様の「上」（テクスチャのv方向 = +Z）を、塗ったときの向き（設備の正面と同じ規格）へ回す
        const angle = ((building.paint.rotation ?? 0) * Math.PI) / 2 + Math.PI;
        const part = building.paint.part;
        let mesh;
        if (part && part.tile > 1) {
          // 区画の中心から見たこのマスの位置を、模様の向きの座標に直して、模様のどの部分かを決める
          const T = part.tile;
          const offset = new Vector3(part.dx + 0.5 - T / 2, 0, part.dz + 0.5 - T / 2);
          const local = Vector3.TransformCoordinates(offset, Matrix.RotationY(-angle));
          const qi = Math.min(T - 1, Math.max(0, Math.round(local.x + T / 2 - 0.5)));
          const qj = Math.min(T - 1, Math.max(0, Math.round(local.z + T / 2 - 0.5)));
          mesh = this.decal(building.paint.pattern, T, qi, qj);
        } else {
          mesh = this.decal(building.paint.pattern);
        }
        const list = byDecal.get(mesh) ?? [];
        list.push({ id, matrix: Matrix.Compose(new Vector3(t, 1, t), Quaternion.RotationYawPitchRoll(angle, 0, 0), new Vector3(cx, y + FOUNDATION_TOP + 0.004, cz)) });
        byDecal.set(mesh, list);
      }
    }
    fill(this.base, bases, this.slots);
    fill(this.farm, farms, this.slots);
    fill(this.farmRaw, rawFarms, this.slots);
    fill(this.ramp, ramps, this.slots);
    fill(this.cornerOuter, outers, this.slots);
    fill(this.cornerInner, inners, this.slots);
    fill(this.pillar, pillars, this.slots);
    for (const mesh of this.decals.values()) fill(mesh, byDecal.get(mesh) ?? [], this.slots);
  }
}

/** 壁の上から外へ出る軒（のき）の長さ */
const EAVES = 0.12;

/**
 * 屋根をまとめて描く（2.48.0）。高さごとに1つのメッシュに分け、hideAbove 以上の高さの屋根は丸ごと描かない
 * （描かない屋根は影も落とさず、クリックでも選べない）
 */
export class RoofRenderer {
  constructor(scene, shadowGenerator) {
    this.scene = scene;
    this.shadowGenerator = shadowGenerator;
    this.dirty = true;
    /** 高さ y → メッシュ */
    this.layers = new Map();
    this.hideAbove = Infinity;
    this.slots = new SlotIndex();
    this.defOf = () => null;
  }

  markDirty() {
    this.dirty = true;
  }

  layer(y) {
    if (!this.layers.has(y)) {
      const kit = new ModelKit(this.scene, `roof_${y}`);
      kit.box(PALETTE.frame, 1, ROOF_THICKNESS - 0.03, 1, 0, 0, 0);
      kit.box(PALETTE.steel, 0.97, 0.03, 0.97, 0, ROOF_THICKNESS - 0.03, 0);
      // 折板屋根の山（上に乗った足が埋まらないよう低くする）
      for (const x of [-0.25, 0.25]) kit.box(PALETTE.frameLight, 0.06, 0.02, 0.97, x, ROOF_THICKNESS, 0);
      const mesh = kit.build(null);
      mesh.receiveShadows = true;
      mesh.metadata = { pickType: 'building', instanceIds: [] };
      mesh.thinInstanceEnablePicking = true;
      this.shadowGenerator?.addShadowCaster(mesh, false);
      this.layers.set(y, mesh);
    }
    return this.layers.get(y);
  }

  /** 屋根の一覧から作り直す（変更があったときだけ） */
  rebuild(buildings) {
    if (!this.dirty) return;
    this.dirty = false;
    this.slots.clear();
    const byLevel = new Map([...this.layers.keys()].map((y) => [y, []]));
    const covered = new Set();
    for (const building of buildings) {
      const def = this.defOf(building.typeId);
      if (def?.kind !== 'roof') continue;
      const y = building.y ?? 0;
      if (!byLevel.has(y)) byLevel.set(y, []);
      byLevel.get(y).push({ building, tile: def.tile ?? 1 });
      for (const cell of RoofSystem.tileCells(def, building)) covered.add(`${cell.x},${y},${cell.z}`);
    }
    for (const [y, list] of byLevel) {
      const mesh = this.layer(y);
      // 隣に屋根が無い辺は、軒の分だけ外へ伸ばす
      const eave = (tile, cellAt) => (Array.from({ length: tile }, (_, i) => cellAt(i)).some(([x, z]) => covered.has(`${x},${y},${z}`)) ? 0 : EAVES);
      fill(mesh, list.map(({ building: { id, x, z }, tile }) => {
        const x0 = x - eave(tile, (i) => [x - 1, z + i]);
        const x1 = x + tile + eave(tile, (i) => [x + tile, z + i]);
        const z0 = z - eave(tile, (i) => [x + i, z - 1]);
        const z1 = z + tile + eave(tile, (i) => [x + i, z + tile]);
        return { id, matrix: Matrix.Compose(new Vector3(x1 - x0, 1, z1 - z0), Quaternion.Identity(), new Vector3((x0 + x1) / 2, y, (z0 + z1) / 2)) };
      }), this.slots);
      mesh.metadata.instanceIds = list.map(({ building }) => building.id);
    }
    this.applyVisibility();
  }

  /** この高さ以上の屋根を描かない（Infinity で全部描く） */
  setHideAbove(y) {
    if (y === this.hideAbove) return;
    this.hideAbove = y;
    this.applyVisibility();
  }

  isHidden(y) {
    return y >= this.hideAbove;
  }

  applyVisibility() {
    for (const [y, mesh] of this.layers) mesh.setEnabled(mesh.thinInstanceCount > 0 && !this.isHidden(y));
  }
}

/** entries は { id（設備）, matrix } の並び */
function fill(mesh, entries, slots) {
  const buffer = new Float32Array(Math.max(1, entries.length) * 16);
  entries.forEach(({ matrix }, index) => matrix.copyToArray(buffer, index * 16));
  mesh.thinInstanceSetBuffer('matrix', buffer, 16, false);
  mesh.thinInstanceCount = entries.length;
  mesh.isVisible = entries.length > 0;
  mesh.thinInstanceRefreshBoundingInfo(false);
  slots.record(mesh, buffer, entries);
}

function glow(scene, name, hex) {
  const material = new StandardMaterial(name, scene);
  const color = Color3.FromHexString(hex);
  material.diffuseColor = color;
  material.emissiveColor = color;
  material.specularColor = Color3.Black();
  material.disableLighting = true;
  return material;
}

const ROLE_COLORS = { start: '#58d68d', goal: '#ff6a4a', lap: '#f2f2ee', checkpoint: '#7fd6ff' };

/** 計測ゲート（3×1）。2本の柱と、時刻表示板つきの梁。くぐれる */
export function buildTimingGateModel(scene) {
  const root = new TransformNode('gate_root', scene);
  const kit = new ModelKit(scene, 'gate');
  for (const x of [-1.38, 1.38]) {
    kit.chamferBox(PALETTE.concreteDark, 0.3, 0.12, 0.6, 0.08, x, 0, 0);
    kit.box(PALETTE.frame, 0.16, 2.2, 0.16, x, 0.12, 0);
    kit.hazardStripe(0.18, 0.5, 0.18, x, 0.3, 0, 'x', 2);
  }
  kit.box(PALETTE.frame, 2.96, 0.3, 0.26, 0, 2.1, 0);
  kit.box(PALETTE.panel, 1.2, 0.42, 0.08, 0, 1.98, -0.16);
  kit.box(PALETTE.rubber, 1.04, 0.28, 0.02, 0, 2.05, -0.2);
  kit.box(PALETTE.yellow, 2.96, 0.05, 0.27, 0, 2.4, 0);
  kit.build(root);
  const lampMaterial = glow(scene, 'gate_lamp', ROLE_COLORS.start);
  glowBox(scene, lampMaterial, 1.0, 0.06, 0.02, 0, 2.08, -0.215, root);
  const beam = glow(scene, 'gate_beam', '#7fd6ff');
  beam.alpha = 0.35;
  for (const x of [-1.26, 1.26]) glowBox(scene, beam, 0.03, 1.6, 0.03, x, 0.3, 0, root);
  let role = null;
  let flash = 0;
  return {
    root,
    animate(dt, state) {
      if (state.gateRole !== role) {
        role = state.gateRole;
        lampMaterial.emissiveColor = Color3.FromHexString(ROLE_COLORS[role] ?? '#7fd6ff');
      }
      flash = state.flash ? 1 : Math.max(0, flash - dt * 2);
      beam.alpha = 0.25 + flash * 0.6;
    },
  };
}

function glowBox(scene, material, w, h, d, x, y, z, parent) {
  const mesh = MeshBuilder.CreateBox('glow', { width: w, height: h, depth: d }, scene);
  mesh.material = material;
  mesh.position.set(x, y + h / 2, z);
  mesh.parent = parent;
  mesh.metadata = { noShadow: true };
  return mesh;
}

/** 情報端末の画面の色: 受付中・打ち上げできる・打ち上げ中 */
const TERMINAL_TONES = { active: '#63e3d1', ready: '#8be36a', launch: '#ff8a3a' };

/**
 * 軌道エレベーターの情報端末の画面。便の番号・品物ごとの納品数・状態を映す（2026-12-25 ユーザー）。
 * 絵は、内容（display.key）が変わったときだけ描き直す
 */
function buildTerminalScreen(scene, parent, width, height) {
  const material = new StandardMaterial('elevator_terminal_screen', scene);
  material.diffuseColor = Color3.Black();
  material.specularColor = Color3.Black();
  material.emissiveColor = Color3.FromHexString('#0d1b1e');
  const screen = MeshBuilder.CreatePlane('elevator_terminal_screen', { width, height }, scene);
  screen.material = material;
  screen.parent = parent;
  screen.metadata = { noShadow: true };
  let texture = null;
  let shown = null;
  screen.onDisposeObservable.add(() => {
    texture?.dispose();
    material.dispose();
  });
  const draw = (display) => {
    const w = 640;
    const h = Math.round((w * height) / width);
    texture ??= new DynamicTexture('elevator_terminal_tex', { width: w, height: h }, scene, true, Texture.TRILINEAR_SAMPLINGMODE);
    const ctx = texture.getContext();
    const color = TERMINAL_TONES[display.tone];
    const family = '"M PLUS 1", "Hiragino Sans", "Yu Gothic", sans-serif';
    ctx.fillStyle = '#0d1b1e';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, w, 82);
    ctx.fillStyle = '#0d1b1e';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.font = `700 46px ${family}`;
    ctx.fillText(`第${display.number}便`, 22, 43, 220);
    ctx.textAlign = 'right';
    ctx.font = `700 40px ${family}`;
    ctx.fillText(display.status, w - 22, 43, 360);
    const { rows } = display;
    const rowHeight = Math.min(84, (h - 100) / rows.length);
    rows.forEach(({ name, have, need }, index) => {
      const y = 96 + rowHeight * index;
      ctx.fillStyle = 'rgba(255,255,255,0.12)';
      ctx.fillRect(22, y + rowHeight - 14, w - 44, 8);
      ctx.fillStyle = color;
      ctx.fillRect(22, y + rowHeight - 14, ((w - 44) * have) / need, 8);
      ctx.fillStyle = have >= need ? color : '#e8f3f1';
      ctx.font = `700 38px ${family}`;
      ctx.textAlign = 'left';
      ctx.fillText(name, 22, y + (rowHeight - 14) / 2, 340);
      ctx.textAlign = 'right';
      ctx.fillText(`${have} / ${need}`, w - 22, y + (rowHeight - 14) / 2, 240);
    });
    texture.update(true);
    material.emissiveTexture = texture;
    material.emissiveColor = Color3.Black(); // 絵の色がそのまま光る（色とテクスチャは足し算になる）
  };
  return {
    screen,
    update(display) {
      if (!display || display.key === shown) return;
      shown = display.key;
      draw(display);
      // 文字の形がまだ読み込まれていないときは、読み込んでからもう一度描く
      const text = `第便${display.status}${display.rows.map((row) => row.name).join('')}`;
      const font = '700 40px "M PLUS 1"';
      if (document.fonts && !document.fonts.check(font, text)) {
        document.fonts.load(font, text).then(() => {
          if (shown === display.key && !screen.isDisposed()) draw(display);
        }).catch(() => {});
      }
    },
  };
}

/** 軌道エレベーター（4×4・高さ6）。格子の塔と、真上へ打ち上がるコンテナ */
export function buildSpaceElevatorModel(scene) {
  const root = new TransformNode('elevator_root', scene);
  const kit = new ModelKit(scene, 'elevator');
  kit.chamferBox(PALETTE.concreteDark, 3.96, 0.4, 3.96, 0.4, 0, 0, 0);
  kit.chamferBox(PALETTE.panel, 3.2, 0.9, 3.2, 0.36, 0, 0.4, 0);
  kit.hazardStripe(3.0, 0.12, 0.05, 0, 0.5, -1.62, 'x', 12);
  // 正面の情報端末の台（2026-12-25）。ここをターゲットすると画面が開く（buildings.json の terminalCell）
  kit.chamferBox(PALETTE.frame, 0.86, 0.12, 0.36, 0.06, 0, 0.4, -1.79);
  kit.chamferBox(PALETTE.panel, 0.66, 0.62, 0.26, 0.06, 0, 0.52, -1.77);
  kit.box(PALETTE.orange, 0.68, 0.05, 0.28, 0, 1.0, -1.77);
  kit.box(PALETTE.frame, 0.84, 0.07, 0.3, 0, 1.14, -1.83, { rx: -0.35 }); // 操作盤
  for (const x of [-0.24, -0.08, 0.08, 0.24]) kit.box(PALETTE.rubber, 0.11, 0.03, 0.12, x, 1.2, -1.85, { rx: -0.35 });
  kit.box(PALETTE.frame, 1.0, 0.82, 0.08, 0, 1.3, -1.66, { rx: 0.22 }); // 画面の枠
  // 4本の柱と、段ごとの梁（格子の塔）
  for (const [x, z] of [[-0.9, -0.9], [0.9, -0.9], [-0.9, 0.9], [0.9, 0.9]]) kit.box(PALETTE.frame, 0.2, 7.4, 0.2, x, 1.3, z);
  for (let y = 2.0; y < 8.6; y += 1.1) {
    kit.box(PALETTE.frameLight, 2.0, 0.1, 0.1, 0, y, -0.9);
    kit.box(PALETTE.frameLight, 2.0, 0.1, 0.1, 0, y, 0.9);
    kit.box(PALETTE.frameLight, 0.1, 0.1, 2.0, -0.9, y, 0);
    kit.box(PALETTE.frameLight, 0.1, 0.1, 2.0, 0.9, y, 0);
  }
  // 塔の頭は四角い枠にして、真ん中をコンテナが通り抜けられるように開けておく（2026-12-25）
  for (const side of [-1, 1]) {
    kit.box(PALETTE.orange, 2.2, 0.3, 0.3, 0, 8.7, side * 0.95);
    kit.box(PALETTE.orange, 0.3, 0.3, 1.6, side * 0.95, 8.7, 0);
  }
  kit.cylinder(PALETTE.steel, 1.4, 0.16, 0.06, 0.95, 9.0, 0.95, { tessellation: 6 });
  kit.build(root);
  const beacon = glow(scene, 'elevator_beacon', '#ff4a3a');
  glowBox(scene, beacon, 0.16, 0.16, 0.16, 0.95, 10.4, 0.95, root);
  const rail = glow(scene, 'elevator_rail', '#63e3d1');
  glowBox(scene, rail, 0.04, 6.4, 0.04, 0, 1.8, -0.82, root);
  const terminal = buildTerminalScreen(scene, root, 0.92, 0.72);
  terminal.screen.position.set(0, 1.72, -1.704);
  terminal.screen.rotation.x = 0.22;
  // 打ち上げるコンテナ。一辺 1.36 の立方体で、底の4つの噴射口からジェットを噴く（2026-12-25 ユーザー）
  const cargoKit = new ModelKit(scene, 'elevator_cargo');
  const nozzles = [[-0.36, -0.36], [0.36, -0.36], [-0.36, 0.36], [0.36, 0.36]];
  cargoKit.box(PALETTE.yellow, 1.28, 1.2, 1.28, 0, 0.08, 0);
  for (const y of [0, 1.24]) cargoKit.box(PALETTE.frame, 1.36, 0.12, 1.36, 0, y, 0);
  for (const x of [-0.62, 0.62]) for (const z of [-0.62, 0.62]) cargoKit.box(PALETTE.frame, 0.12, 1.12, 0.12, x, 0.12, z);
  for (const [x, z] of nozzles) cargoKit.cylinder(PALETTE.rubber, 0.2, 0.36, 0.24, x, -0.2, z, { tessellation: 8 });
  const cargo = cargoKit.build(null);
  cargo.parent = root;
  // 炎は外側（橙）と芯（白に近い黄）の2重。根元を原点にして下へ伸び縮みさせる。
  // 間に節をはさむと freezeStatic で位置が固定されるので、コンテナに直接付ける
  const flames = [['#ff8a2a', 0.34, 1.6], ['#fff0b0', 0.18, 0.95]].flatMap(([hex, width, height], layer) => {
    const material = glow(scene, `elevator_jet_${layer}`, hex);
    if (layer === 0) material.alpha = 0.6; // 外側を透かして芯を見せる
    return nozzles.map(([x, z]) => {
      const flame = MeshBuilder.CreateCylinder('elevator_jet', { height, diameterTop: width, diameterBottom: 0, tessellation: 8 }, scene);
      flame.bakeTransformIntoVertices(Matrix.Translation(0, -height / 2, 0));
      flame.material = material;
      flame.position.set(x, -0.2, z);
      flame.parent = cargo;
      flame.isVisible = false;
      flame.metadata = { noShadow: true };
      return flame;
    });
  });
  const restY = 1.52; // 噴射口が台の上に乗る高さ
  let t = 0;
  return {
    root,
    animate(dt, state) {
      t += dt;
      terminal.update(state.display);
      const stage = state.launchStage;
      const flying = stage?.id === 'liftoff';
      for (const flame of flames) {
        flame.isVisible = flying;
        if (flying) flame.scaling.y = (0.8 + Math.random() * 0.5) * (1 + stage.t * 1.5);
      }
      if (!stage) {
        cargo.position.set(0, restY + (Math.sin(t * 0.5) + 1) * 0.3, 0); // 待機中はゆっくり上下
      } else if (flying) {
        // 加速しながら真上へ飛んでいき、戻ってこない（3秒で約80マス上）。次の便では新しいコンテナが元の所に出る
        cargo.position.set(0, restY + 80 * stage.t * stage.t, 0);
      } else {
        // 警告音の間に下りて止まり、秒読みの間は震えが強くなる
        const shake = stage.id === 'countdown' ? Math.sin(t * 70) * 0.02 * stage.t : 0;
        cargo.position.set(shake, cargo.position.y + (restY - cargo.position.y) * Math.min(1, dt * 8), 0);
      }
      beacon.emissiveColor.r = 0.6 + Math.abs(Math.sin(t * 2)) * 0.4;
    },
  };
}

/** クラウド搬入機・搬出機（2×2）。アンテナの付いた箱 */
function buildCloudIoModel(scene, io) {
  const root = new TransformNode(`cloud_${io}_root`, scene);
  const kit = new ModelKit(scene, `cloud_${io}`);
  kit.chamferBox(PALETTE.concreteDark, 1.96, 0.2, 1.96, 0.2, 0, 0, 0);
  kit.chamferBox(PALETTE.panel, 1.6, 1.1, 1.6, 0.24, 0, 0.2, 0);
  kit.box(io === 'in' ? '#4fd1b8' : '#f08a2c', 1.62, 0.08, 1.62, 0, 0.9, 0);
  kit.vent(PALETTE.rubber, 1.0, 0.4, 0, 0.4, -0.8, 3);
  kit.box(PALETTE.frame, 0.12, 0.9, 0.12, 0.4, 1.3, 0.3);
  kit.cylinder(PALETTE.steel, 0.12, 0.9, 0.3, 0.4, 2.1, 0.3, { rx: -0.5 });
  kit.build(root);
  const light = glow(scene, `cloud_${io}_light`, io === 'in' ? '#63e3d1' : '#ffb15a');
  glowBox(scene, light, 0.8, 0.06, 0.02, 0, 1.05, -0.82, root);
  return { root };
}

/**
 * 鉄道信号（1×1、2026-12-16）。細い柱の上に黒い板と2つの灯（上=赤・下=緑）。
 * state.railAspect: 'stop'（先の区間に列車がいる）で赤、'clear' で緑、線路の隣でなければ両方消える
 */
function buildRailSignalModel(scene) {
  const root = new TransformNode('rail_signal_root', scene);
  const kit = new ModelKit(scene, 'rail_signal');
  kit.chamferBox(PALETTE.concreteDark, 0.7, 0.16, 0.7, 0.1, 0, 0, 0);
  kit.box(PALETTE.frame, 0.14, 2.3, 0.14, 0, 0.16, 0);
  kit.hazardStripe(0.16, 0.5, 0.16, 0, 0.3, 0, 'x', 2);
  kit.chamferBox(PALETTE.rubber, 0.42, 0.78, 0.2, 0.06, 0, 2.2, 0);
  kit.box(PALETTE.frame, 0.5, 0.06, 0.26, 0, 2.98, 0);
  kit.build(root);
  const red = glow(scene, 'rail_signal_red', '#ff4a3d');
  const green = glow(scene, 'rail_signal_green', '#5fe08a');
  const off = '#2a2d31';
  for (const [material, y] of [[red, 2.68], [green, 2.36]]) {
    for (const z of [-0.105, 0.105]) glowBox(scene, material, 0.22, 0.22, 0.02, 0, y, z, root);
  }
  let aspect;
  return {
    root,
    animate(dt, state) {
      if (state.railAspect === aspect) return;
      aspect = state.railAspect;
      red.emissiveColor = Color3.FromHexString(aspect === 'stop' ? '#ff4a3d' : off);
      green.emissiveColor = Color3.FromHexString(aspect === 'clear' ? '#5fe08a' : off);
    },
  };
}

/** クラウド投入口（2×3、2026-12-16）。後ろの2つの入口から品物を吸い込む、アンテナ付きの箱 */
function buildCloudInletModel(scene) {
  const root = new TransformNode('cloud_inlet_root', scene);
  const kit = new ModelKit(scene, 'cloud_inlet');
  kit.chamferBox(PALETTE.concreteDark, 1.96, 0.2, 2.96, 0.2, 0, 0, 0);
  kit.chamferBox(PALETTE.panel, 1.7, 1.0, 2.2, 0.24, 0, 0.2, -0.25);
  kit.box('#4fd1b8', 1.72, 0.08, 2.22, 0, 0.92, -0.25);
  // 後ろの投入ホッパー（入口2つ）
  for (const x of [-0.5, 0.5]) {
    kit.box(PALETTE.frame, 0.8, 0.5, 0.5, x, 0.2, 1.15);
    kit.box(PALETTE.rubber, 0.6, 0.06, 0.4, x, 0.7, 1.15);
  }
  kit.vent(PALETTE.rubber, 1.0, 0.4, 0, 0.4, -1.36, 3);
  kit.box(PALETTE.frame, 0.12, 1.0, 0.12, 0.55, 1.0, -0.9);
  kit.cylinder(PALETTE.steel, 0.12, 1.1, 0.34, 0.55, 2.0, -0.9, { rx: -0.5 });
  kit.build(root);
  const light = glow(scene, 'cloud_inlet_light', '#63e3d1');
  glowBox(scene, light, 0.9, 0.06, 0.02, 0, 0.98, -1.37, root);
  return { root };
}

/** クラウド管理端末（1×1、2026-12-16）。画面の付いた細い操作台 */
function buildCloudTerminalModel(scene) {
  const root = new TransformNode('cloud_terminal_root', scene);
  const kit = new ModelKit(scene, 'cloud_terminal');
  kit.chamferBox(PALETTE.concreteDark, 0.8, 0.12, 0.8, 0.08, 0, 0, 0);
  kit.box(PALETTE.frame, 0.36, 0.9, 0.3, 0, 0.12, 0.08);
  kit.chamferBox(PALETTE.panel, 0.7, 0.5, 0.14, 0.05, 0, 1.0, -0.02, { rx: -0.35 });
  kit.box('#4fd1b8', 0.72, 0.05, 0.16, 0, 1.44, -0.17, { rx: -0.35 }); // 2026-12-17: 画面板の後ろの宙に浮いていた → 画面板の上の縁
  kit.build(root);
  const screen = glow(scene, 'cloud_terminal_screen', '#63e3d1');
  const mesh = glowBox(scene, screen, 0.56, 0.36, 0.02, 0, 1.06, -0.11, root);
  mesh.rotation.x = -0.35;
  return { root };
}

export const STRUCTURE_MODEL_FACTORIES = {
  rail_signal: buildRailSignalModel,
  cloud_inlet: buildCloudInletModel,
  cloud_terminal: buildCloudTerminalModel,
  timing_gate: buildTimingGateModel,
  space_elevator: buildSpaceElevatorModel,
  cloud_uploader: (scene) => buildCloudIoModel(scene, 'in'),
  cloud_downloader: (scene) => buildCloudIoModel(scene, 'out'),
};

/** 練習用の標的（1×1）。支柱に丸い的。倒れると後ろへ倒れ、当たると白く光る */
export function buildTargetDummyModel(scene) {
  const root = new TransformNode('target_root', scene);
  const kit = new ModelKit(scene, 'target');
  kit.chamferBox(PALETTE.concreteDark, 0.9, 0.16, 0.9, 0.12, 0, 0, 0);
  kit.hazardStripe(0.8, 0.06, 0.04, 0, 0.06, -0.44, 'x', 4);
  kit.build(root);
  const pivot = new TransformNode('target_pivot', scene);
  pivot.parent = root;
  pivot.position.y = 0.16;
  const boardKit = new ModelKit(scene, 'target_board');
  boardKit.box(PALETTE.frame, 0.12, 1.0, 0.12, 0, 0, 0);
  boardKit.cylinder(PALETTE.yellow, 0.1, 0.9, 0.9, 0, 1.2, 0, { rx: -Math.PI / 2, tessellation: 12 });
  boardKit.cylinder(PALETTE.rubber, 0.12, 0.62, 0.62, 0, 1.2, 0, { rx: -Math.PI / 2, tessellation: 12 });
  boardKit.cylinder(PALETTE.yellow, 0.14, 0.34, 0.34, 0, 1.2, 0, { rx: -Math.PI / 2, tessellation: 12 });
  boardKit.cylinder('#e05a4f', 0.16, 0.12, 0.12, 0, 1.2, 0, { rx: -Math.PI / 2, tessellation: 8 });
  const board = boardKit.build(null);
  board.parent = pivot;
  const flashMaterial = glow(scene, 'target_flash', '#ffffff');
  flashMaterial.alpha = 0;
  const flash = MeshBuilder.CreateCylinder('target_flash', { height: 0.26, diameter: 0.96, tessellation: 12 }, scene); // 2026-12-17: 的の表面と同じ面でちらついた
  flash.material = flashMaterial;
  flash.rotation.x = Math.PI / 2;
  flash.position.y = 1.2;
  flash.parent = pivot;
  flash.metadata = { noShadow: true };
  let tilt = 0;
  return {
    root,
    animate(dt, state) {
      const goal = state.down ? -Math.PI / 2 + 0.1 : 0;
      tilt += (goal - tilt) * Math.min(1, dt * (state.down ? 9 : 4));
      pivot.rotation.x = -tilt;
      flashMaterial.alpha = Math.max(0, 0.8 - (state.hitAge ?? 9) * 5);
    },
  };
}
STRUCTURE_MODEL_FACTORIES.target_dummy = buildTargetDummyModel;

/** 装備作業場（2×2）: 鋼板の作業台に万力と工具の壁。手作業の台なので電気の部品は付けない */
export function buildEquipmentWorkshopModel(scene) {
  // 2026-12-16: 横長3×2の「装備製作台」。それまでの2×2のモデルを2×3に引き伸ばしていて形が崩れていたので、3×2で作り直した
  const root = new TransformNode('workshop_root', scene);
  const kit = new ModelKit(scene, 'workshop');
  kit.chamferBox(PALETTE.concreteDark, 2.92, 0.12, 1.92, 0.14, 0, 0, 0);
  kit.hazardStripe(2.7, 0.05, 0.04, 0, 0.05, -0.95, 'x', 11);
  // 作業台（天板と6本の脚）
  kit.box(PALETTE.steel, 2.5, 0.08, 0.8, 0, 0.86, -0.15);
  kit.box(PALETTE.orange, 2.5, 0.05, 0.04, 0, 0.82, -0.56);
  // 2026-12-17: 脚が床から 36cm 浮いて天板を突き抜けていた → 床から天板の下まで。下の棚は脚まで届く奥行きに
  for (const x of [-1.18, 0, 1.18]) for (const z of [-0.5, 0.2]) kit.box(PALETTE.frame, 0.08, 0.74, 0.08, x, 0.12, z);
  kit.box(PALETTE.frameLight, 2.36, 0.05, 0.72, 0, 0.3, -0.15);
  // 万力と、作りかけの道具
  kit.box(PALETTE.frame, 0.22, 0.16, 0.2, 0.85, 0.98, -0.3);
  kit.box(PALETTE.frameLight, 0.06, 0.12, 0.24, 1.0, 1.0, -0.3);
  kit.pipe(PALETTE.panelShade, 0.7, 0.06, 0.4, 0.95, -0.25, 'x');
  kit.box(PALETTE.panel, 0.3, 0.06, 0.22, -0.35, 0.93, -0.1);
  // 金床と、刃物の棚
  kit.box(PALETTE.frame, 0.4, 0.14, 0.24, -0.95, 0.94, -0.2);
  kit.box(PALETTE.steel, 0.5, 0.06, 0.2, -0.95, 1.08, -0.2);
  // 工具の壁（裏側）
  kit.box(PALETTE.panel, 2.6, 1.1, 0.08, 0, 0.9, 0.55);
  kit.box(PALETTE.frame, 2.6, 0.06, 0.1, 0, 2.0, 0.55);
  kit.box(PALETTE.frame, 0.08, 1.94, 0.1, -1.3, 0.12, 0.55);
  kit.box(PALETTE.frame, 0.08, 1.94, 0.1, 1.3, 0.12, 0.55);
  for (let i = 0; i < 7; i += 1) kit.box(PALETTE.frameLight, 0.05, 0.42, 0.05, -0.95 + i * 0.32, 1.25, 0.49);
  kit.box(PALETTE.orange, 0.36, 0.22, 0.05, 0.95, 1.72, 0.49);
  kit.vent(PALETTE.frameLight, 0.5, 0.3, -0.95, 1.0, 0.5, 3);
  kit.build(root);
  const lampMaterial = glow(scene, 'workshop_lamp', PALETTE.glowTeal);
  const lamp = MeshBuilder.CreateBox('workshop_lamp', { width: 1.8, height: 0.04, depth: 0.06 }, scene);
  lamp.material = lampMaterial;
  lamp.position.set(0, 1.96, 0.48);
  lamp.parent = root;
  lamp.metadata = { noShadow: true };
  return { root };
}
STRUCTURE_MODEL_FACTORIES.equipment_workshop = buildEquipmentWorkshopModel;

/* ---------------- Hub 複合施設の設備（2026-12-16） ---------------- */
/** 司令部の端末（3×2）: PC の机と、Logi の通信台（立体映像の円盤） */
export function buildHubHqModel(scene) {
  const root = new TransformNode('hub_hq_root', scene);
  const kit = new ModelKit(scene, 'hub_hq');
  kit.chamferBox(PALETTE.concreteDark, 2.92, 0.1, 1.92, 0.14, 0, 0, 0);
  // 机と3枚のモニター
  kit.box(PALETTE.frame, 1.9, 0.72, 0.8, -0.45, 0.1, 0.35);
  kit.box(PALETTE.steel, 2.0, 0.06, 0.9, -0.45, 0.82, 0.35);
  for (const [x, r] of [[-1.15, 0.35], [-0.45, 0], [0.25, -0.35]]) {
    kit.box(PALETTE.frame, 0.6, 0.42, 0.05, x, 1.0, 0.6, { ry: r });
    kit.box(PALETTE.frameLight, 0.06, 0.12, 0.06, x, 0.88, 0.62);
  }
  kit.box(PALETTE.rubber, 0.7, 0.03, 0.22, -0.45, 0.88, 0.1);
  // Logi の通信台（右）
  kit.cylinder(PALETTE.frame, 0.7, 0.8, 0.5, 1.0, 0.1, -0.1, { tessellation: 8 });
  kit.cylinder(PALETTE.orange, 0.06, 0.66, 0.66, 1.0, 0.6, -0.1, { tessellation: 8 });
  kit.build(root);
  const screen = glow(scene, 'hub_hq_screen', '#63e3d1');
  for (const [x, r] of [[-1.15, 0.35], [-0.45, 0], [0.25, -0.35]]) {
    const mesh = glowBox(scene, screen, 0.52, 0.34, 0.02, x, 1.04, 0.57, root);
    mesh.rotation.y = r;
  }
  const holo = glow(scene, 'hub_hq_holo', '#8fe8ff');
  const ring = MeshBuilder.CreateTorus('hub_hq_holo', { diameter: 0.5, thickness: 0.03, tessellation: 16 }, scene);
  ring.material = holo;
  ring.position.set(1.0, 1.15, -0.1);
  ring.parent = root;
  ring.metadata = { noShadow: true };
  const core = MeshBuilder.CreateIcoSphere('hub_hq_core', { radius: 0.13, subdivisions: 1, flat: true }, scene);
  core.material = holo;
  core.position.set(1.0, 1.15, -0.1);
  core.parent = root;
  core.metadata = { noShadow: true };
  return { root, animate(dt) { ring.rotation.y += dt * 0.8; core.rotation.y -= dt * 1.2; } };
}
STRUCTURE_MODEL_FACTORIES.hub_hq = buildHubHqModel;

/** 掲示板（2×1）: 2本の脚に掛けた板と、貼り紙・課題の灯り */
export function buildHubBoardModel(scene) {
  const root = new TransformNode('hub_board_root', scene);
  const kit = new ModelKit(scene, 'hub_board');
  for (const x of [-0.85, 0.85]) kit.box(PALETTE.frame, 0.1, 2.0, 0.1, x, 0, 0.1);
  kit.box('#7a5a3c', 1.8, 1.1, 0.08, 0, 0.75, 0.08);
  kit.box(PALETTE.frame, 1.86, 0.08, 0.14, 0, 1.85, 0.08);
  for (const [x, y, c] of [[-0.55, 1.2, '#e9e4d8'], [-0.1, 1.35, '#f2d16b'], [0.4, 1.15, '#e9e4d8'], [0.5, 0.9, PALETTE.orange], [-0.4, 0.88, '#e9e4d8']]) kit.box(c, 0.3, 0.32, 0.02, x, y, 0.03);
  kit.build(root);
  glowBox(scene, glow(scene, 'hub_board_lamp', PALETTE.glowTeal), 1.6, 0.04, 0.05, 0, 1.78, 0.02, root);
  return { root };
}
STRUCTURE_MODEL_FACTORIES.hub_board = buildHubBoardModel;

/** ショップ（2×2）: 屋根付きの売店。カウンターと品物の棚、橙の日よけ */
export function buildHubShopModel(scene) {
  const root = new TransformNode('hub_shop_root', scene);
  const kit = new ModelKit(scene, 'hub_shop');
  kit.chamferBox(PALETTE.concreteDark, 1.92, 0.1, 1.92, 0.14, 0, 0, 0);
  kit.box(PALETTE.panel, 1.7, 0.9, 0.5, 0, 0.1, -0.45);
  kit.box(PALETTE.steel, 1.8, 0.06, 0.6, 0, 1.0, -0.45);
  kit.box(PALETTE.panel, 1.7, 1.8, 0.1, 0, 0.1, 0.8);
  for (const y of [0.7, 1.15, 1.55]) kit.box(PALETTE.frameLight, 1.6, 0.04, 0.3, 0, y, 0.6);
  for (const [x, y, c] of [[-0.5, 0.74, PALETTE.orange], [0.1, 0.74, '#63a0d9'], [0.55, 1.19, '#d9c45b'], [-0.3, 1.19, '#7ac36a']]) kit.box(c, 0.25, 0.22, 0.2, x, y, 0.6);
  for (const x of [-0.88, 0.88]) for (const z of [-0.85, 0.8]) kit.box(PALETTE.frame, 0.08, 2.1, 0.08, x, 0.1, z);
  // 日よけ（前に傾けた屋根）
  kit.box(PALETTE.orange, 2.0, 0.06, 1.9, 0, 2.15, 0, { rx: -0.12 });
  kit.hazardStripe(1.9, 0.06, 0.04, 0, 2.08, -0.98, 'x', 8);
  kit.build(root);
  return { root };
}
STRUCTURE_MODEL_FACTORIES.hub_shop = buildHubShopModel;

/** Hub 発電所の操作盤（3×2）: 燃料の投入口・発電機の筒・メーター */
export function buildHubPowerStationModel(scene) {
  const root = new TransformNode('hub_power_station_root', scene);
  const kit = new ModelKit(scene, 'hub_power_station');
  kit.chamferBox(PALETTE.concreteDark, 2.92, 0.12, 1.92, 0.14, 0, 0, 0);
  kit.hazardStripe(2.7, 0.05, 0.04, 0, 0.12, -0.95, 'x', 11);
  // 燃焼室と投入口
  kit.chamferBox(PALETTE.frame, 1.3, 1.0, 1.2, 0.25, -0.65, 0.12, 0.2);
  kit.box(PALETTE.steel, 0.6, 0.3, 0.4, -0.65, 1.12, -0.1);
  kit.box(PALETTE.rubber, 0.6, 0.4, 0.06, -0.65, 0.3, -0.42);
  // 発電機の筒と煙突
  kit.pipe(PALETTE.frameLight, 0.45, 0.6, 0.6, 0.55, 0.3, 'x');
  kit.box(PALETTE.frame, 0.4, 0.15, 0.5, 0.6, 0.12, 0.3); // 2026-12-17: 筒が床から 13cm 浮いていた → 受け台
  kit.cylinder(PALETTE.panelShade, 1.4, 0.24, 0.2, 1.1, 0.12, 0.55, { tessellation: 8 });
  kit.cylinder(PALETTE.orange, 0.1, 0.26, 0.26, 1.1, 1.52, 0.55, { tessellation: 8 });
  // 操作盤
  kit.box(PALETTE.panel, 0.8, 1.1, 0.2, 0.7, 0.12, -0.55);
  kit.box(PALETTE.frame, 0.6, 0.3, 0.04, 0.7, 0.8, -0.66);
  kit.build(root);
  glowBox(scene, glow(scene, 'hub_power_fire', '#ff8a2e'), 0.5, 0.3, 0.03, -0.65, 0.35, -0.46, root);
  glowBox(scene, glow(scene, 'hub_power_meter', '#63e3d1'), 0.5, 0.2, 0.02, 0.7, 0.85, -0.69, root);
  return { root };
}
STRUCTURE_MODEL_FACTORIES.hub_power_station = buildHubPowerStationModel;

/**
 * クラフトテーブル（横長3×2、2026-12-16）: 木の天板の長い作業台に、ハンマー・のこぎり・材料の箱。
 * 装備製作台・ガンスミス台と同じ並びの形で、色は木と鋼で見分ける
 */
export function buildCraftTableModel(scene) {
  const root = new TransformNode('craft_table_root', scene);
  const kit = new ModelKit(scene, 'craft_table');
  kit.chamferBox(PALETTE.concreteDark, 2.92, 0.12, 1.92, 0.14, 0, 0, 0);
  kit.hazardStripe(2.7, 0.05, 0.04, 0, 0.05, -0.95, 'x', 11);
  // 脚と棚板
  for (const x of [-1.2, 0, 1.2]) for (const z of [-0.6, 0.45]) kit.box(PALETTE.frame, 0.1, 0.74, 0.1, x, 0.12, z);
  kit.box(PALETTE.frameLight, 2.4, 0.05, 1.0, 0, 0.32, -0.08);
  // 木の天板（厚め）と前の縁
  kit.chamferBox('#8a6440', 2.7, 0.1, 1.3, 0.08, 0, 0.86, -0.08);
  kit.box(PALETTE.orange, 2.6, 0.04, 0.04, 0, 0.82, -0.74);
  // 材料の箱（棚の上）とインゴット
  kit.box('#6d5236', 0.5, 0.3, 0.4, -0.85, 0.37, -0.1);
  kit.box(PALETTE.steel, 0.5, 0.3, 0.4, 0.75, 0.37, -0.1);
  kit.box('#b8743c', 0.22, 0.06, 0.1, -0.2, 0.96, -0.2);
  kit.box('#b8743c', 0.22, 0.06, 0.1, -0.2, 1.02, -0.18);
  // ハンマーとのこぎり
  kit.box('#6d5236', 0.06, 0.05, 0.45, 0.45, 0.96, -0.25, { ry: 0.4 });
  kit.box(PALETTE.frame, 0.16, 0.1, 0.08, 0.55, 0.96, -0.46, { ry: 0.4 });
  kit.box(PALETTE.steel, 0.6, 0.02, 0.14, -0.8, 0.96, -0.35, { ry: -0.2 });
  // 後ろの道具掛け（低め）
  kit.box(PALETTE.panel, 2.6, 0.6, 0.08, 0, 0.96, 0.62);
  kit.box(PALETTE.frame, 2.6, 0.06, 0.1, 0, 1.56, 0.62);
  for (let i = 0; i < 6; i += 1) kit.box(PALETTE.frameLight, 0.05, 0.3, 0.05, -1.0 + i * 0.4, 1.1, 0.56);
  kit.build(root);
  const lamp = MeshBuilder.CreateBox('craft_table_lamp', { width: 1.6, height: 0.04, depth: 0.06 }, scene);
  lamp.material = glow(scene, 'craft_table_lamp', PALETTE.glowTeal);
  lamp.position.set(0, 1.52, 0.56);
  lamp.parent = root;
  lamp.metadata = { noShadow: true };
  return { root };
}
STRUCTURE_MODEL_FACTORIES.craft_table = buildCraftTableModel;

/**
 * ベッド（1×2、2026-12-16）: 鉄パイプの枠に厚いマットレス、毛布と枕。頭は後ろ（+Z）。
 * 使うと復活地点になる。夜に使うと朝まで眠る
 */
export function buildBedModel(scene) {
  const root = new TransformNode('bed_root', scene);
  const kit = new ModelKit(scene, 'bed');
  // 脚と枠（ガンメタルの鉄パイプ）
  for (const x of [-0.4, 0.4]) for (const z of [-0.88, 0.88]) kit.box(PALETTE.frame, 0.07, 0.3, 0.07, x, 0, z);
  kit.box(PALETTE.frame, 0.86, 0.06, 1.84, 0, 0.26, 0);
  // 頭側の板（高い）と足側の板
  kit.box(PALETTE.frameLight, 0.86, 0.5, 0.06, 0, 0.26, 0.9);
  kit.box(PALETTE.orange, 0.7, 0.04, 0.07, 0, 0.66, 0.9);
  kit.box(PALETTE.frameLight, 0.86, 0.22, 0.06, 0, 0.26, -0.9);
  // マットレス・毛布・枕
  kit.box(PALETTE.panel, 0.8, 0.14, 1.74, 0, 0.32, 0);
  kit.box('#5a6b4a', 0.84, 0.08, 1.1, 0, 0.44, -0.3);
  kit.box('#4a5a3c', 0.84, 0.02, 0.08, 0, 0.52, 0.22);
  kit.box('#e9e4d8', 0.56, 0.1, 0.3, 0, 0.46, 0.66);
  kit.build(root);
  return { root };
}
STRUCTURE_MODEL_FACTORIES.bed = buildBedModel;

/** モデルの指定がない設備（Mod で足した設備など）の汎用モデル。大きさに合わせた箱 */
export function buildGenericModel(scene, def) {
  const root = new TransformNode('generic_root', scene);
  const kit = new ModelKit(scene, 'generic');
  const width = def.size.width - 0.08;
  const depth = def.size.depth - 0.08;
  const height = Math.max(0.6, (def.size.height ?? 2) - 0.2);
  kit.chamferBox(PALETTE.concreteDark, width, 0.2, depth, 0.2, 0, 0, 0);
  kit.chamferBox(PALETTE.panel, width - 0.3, height, depth - 0.3, 0.25, 0, 0.2, 0);
  kit.hazardStripe(width - 0.4, 0.1, 0.04, 0, 0.32, -(depth - 0.3) / 2 - 0.02, 'x', 6);
  kit.box(PALETTE.orange, width - 0.32, 0.08, depth - 0.32, 0, height + 0.2, 0);
  kit.build(root);
  return { root };
}
