/**
 * transportModels.js
 * 輸送設備の固有モデル（ベルト・階段・リフト・分岐機・合流機・支柱・ポート表示・ベルト上のアイテム）。
 *
 * 描画軽量化（仕様24-2）:
 * - ベルトは種類ごとに1つの原型メッシュを作り、インスタンスで並べる（ドローコールを増やさない）。
 * - ベルト面は帯の模様テクスチャをスクロールさせ、スクロールの速さを実際の輸送速度と一致させる（仕様12-1）。
 * - ベルト上のアイテムはアイテムごとの3Dモデル（itemModels.js）を種類別の thin instance で描く。数が多いときは上限まで（代表表示）。
 *
 * 回転0の向き: 正面（送り出す側）= 南（-Z）。ルートはセルの中心・セルの底面の高さ。
 */
import { ModelKit } from './modelKit.js';
import { PALETTE } from './models.js';
import { buildItemModel } from './itemModels.js';
import { HOLE_DEPTH } from './portHoles.js';
import { DIRS as DIRS4 } from '../world/directions.js';

const { TransformNode, MeshBuilder, Color3, Color4, StandardMaterial, DynamicTexture, Texture, Mesh, VertexData, Matrix } = BABYLON;

/**
 * 2026-12-16 仕様「地面のベルトはブロック中央で少し浮かせる」: ベルトの本体を BELT_LIFT だけ持ち上げ、
 * 脚を地面まで伸ばす（地面・土台の面とベルトが重なって見えないように）。運ぶ品物の高さ（conveyor.js の BELT_HEIGHT）も同じだけ上げてある
 */
export const BELT_LIFT = 0.12;
const BELT_SURFACE_Y = 0.26 + BELT_LIFT;
const lifted = (mesh) => {
  mesh.bakeTransformIntoVertices(Matrix.Translation(0, BELT_LIFT, 0));
  return mesh;
};

/** ベルト面の模様（横桟と中央の矢印）。v 方向 = 進行方向。1ブロックで1周期 */
function createBeltTexture(scene, accentHex) {
  const size = 128;
  const texture = new DynamicTexture(`belt_tex_${accentHex}`, { width: size, height: size }, scene, true, Texture.TRILINEAR_SAMPLINGMODE);
  const ctx = texture.getContext();
  ctx.fillStyle = '#2a2c31';
  ctx.fillRect(0, 0, size, size);
  // 横桟（2本 = アイテム間隔 0.5 ブロックと同じ周期）
  for (let i = 0; i < 2; i += 1) {
    const y = (i * size) / 2;
    ctx.fillStyle = '#3b3e45';
    ctx.fillRect(0, y, size, 6);
    ctx.fillStyle = '#1c1d21';
    ctx.fillRect(0, y + 6, size, 2);
  }
  // 中央の矢印「↓」（ティア色。軸＋先端。▼より向きが読みやすい：2026-12-02 ユーザー指定）
  // 先端が v の大きい側（進行方向）を向く
  ctx.fillStyle = accentHex;
  ctx.fillRect(size * 0.455, size * 0.16, size * 0.09, size * 0.46);
  ctx.beginPath();
  ctx.moveTo(size * 0.3, size * 0.56);
  ctx.lineTo(size * 0.5, size * 0.84);
  ctx.lineTo(size * 0.7, size * 0.56);
  ctx.closePath();
  ctx.fill();
  texture.update(false);
  texture.wrapU = Texture.WRAP_ADDRESSMODE;
  texture.wrapV = Texture.WRAP_ADDRESSMODE;
  texture.anisotropicFilteringLevel = 8;
  return texture;
}

/** 平らな四角形（ベルト面）。points は4頂点 [始点左, 始点右, 終点右, 終点左]、vLength は v 方向の長さ */
function quad(scene, name, points, vLength) {
  const positions = points.flat();
  const uvs = [0, 0, 1, 0, 1, vLength, 0, vLength];
  const indices = [0, 2, 1, 0, 3, 2];
  const normals = [];
  VertexData.ComputeNormals(positions, indices, normals);
  if (normals[1] < 0) {
    indices.splice(0, 6, 0, 1, 2, 0, 2, 3);
    normals.length = 0;
    VertexData.ComputeNormals(positions, indices, normals);
  }
  const data = new VertexData();
  data.positions = positions;
  data.indices = indices;
  data.normals = normals;
  data.uvs = uvs;
  const mesh = new Mesh(name, scene);
  data.applyToMesh(mesh);
  return mesh;
}

export class TransportModels {
  constructor(scene, gameData, shadowGenerator) {
    this.scene = scene;
    this.data = gameData;
    this.shadowGenerator = shadowGenerator;
    this.prototypes = new Map();
    this.surfaceMaterials = new Map(); // tier -> { material, def }
    this.time = 0;
    this.holder = new TransformNode('transport_prototypes', scene);
    this.holder.setEnabled(false);
  }

  surfaceMaterial(def) {
    if (this.surfaceMaterials.has(def.id)) return this.surfaceMaterials.get(def.id).material;
    const material = new StandardMaterial(`belt_surface_${def.id}`, this.scene);
    material.diffuseTexture = createBeltTexture(this.scene, def.color ?? '#d9a536');
    material.specularColor = new Color3(0.08, 0.08, 0.08);
    this.surfaceMaterials.set(def.id, { material, def });
    return material;
  }

  /** 原型（無効化したメッシュ）を作り、キャッシュする */
  prototype(key, build) {
    if (!this.prototypes.has(key)) {
      const meshes = build().filter(Boolean);
      for (const mesh of meshes) {
        mesh.parent = this.holder;
        mesh.isPickable = true;
        mesh.receiveShadows = true;
      }
      this.prototypes.set(key, meshes);
    }
    return this.prototypes.get(key);
  }

  /* ---------------- ベルト ---------------- */
  flatBelt(def) {
    return this.prototype(`belt_flat_${def.id}`, () => {
      const kit = new ModelKit(this.scene, `belt_${def.id}`);
      // 側面のフレーム（ガンメタル）と、ティア色の細い帯
      for (const side of [-1, 1]) {
        kit.box(PALETTE.frame, 0.1, 0.22, 1, side * 0.42, 0.06, 0);
        kit.box(def.color, 0.03, 0.05, 1, side * 0.475, 0.16, 0);
        kit.box(PALETTE.frameLight, 0.12, 0.03, 1, side * 0.42, 0.28, 0);
      }
      // 脚
      for (const side of [-1, 1]) kit.box(PALETTE.frameLight, 0.08, 0.08 + BELT_LIFT, 0.12, side * 0.4, -BELT_LIFT, 0);
      kit.box(PALETTE.rubber, 0.74, 0.08, 1, 0, 0.16, 0);
      const frame = lifted(kit.build(null));
      const surface = quad(this.scene, `belt_surface_${def.id}`, [[-0.37, BELT_SURFACE_Y, 0.5], [0.37, BELT_SURFACE_Y, 0.5], [0.37, BELT_SURFACE_Y, -0.5], [-0.37, BELT_SURFACE_Y, -0.5]], 1);
      surface.material = this.surfaceMaterial(def);
      return [frame, surface];
    });
  }

  /**
   * 角のベルト（カーブ）。side=1 は右手側（ローカル +X）から、side=2 は左手側（-X）から入り、正面（-Z）へ出る。
   * セルの角を中心にした4分の1の円弧。ベルト面の模様もカーブに沿ってスクロールする。
   */
  curvedBelt(def, side) {
    return this.prototype(`belt_curve_${def.id}_${side}`, () => {
      const ex = side === 1 ? -1 : 1; // 入ってくる向き e = (ex, 0)。正面 f = (0, -1)
      const px = -ex * 0.5;
      const pz = -0.5;
      const at = (angle, r) => ({ x: px + ex * Math.sin(angle) * r, z: pz + Math.cos(angle) * r });
      const tangent = (angle) => ({ x: ex * Math.cos(angle), z: -Math.sin(angle) });
      const kit = new ModelKit(this.scene, `belt_curve_${def.id}`);
      const segments = 10;
      const piece = (hex, width, height, radius, y) => {
        for (let i = 0; i < segments; i += 1) {
          const angle = ((i + 0.5) / segments) * (Math.PI / 2);
          const p = at(angle, radius);
          const t = tangent(angle);
          const length = (radius * Math.PI) / 2 / segments * 1.12 + 0.01;
          kit.box(hex, width, height, length, p.x, y, p.z, { ry: Math.atan2(t.x, t.z) });
        }
      };
      // 側面のフレーム（内側・外側）とティア色の帯
      for (const radius of [0.08, 0.92]) {
        piece(PALETTE.frame, 0.1, 0.22, radius, 0.06);
        piece(PALETTE.frameLight, 0.12, 0.03, radius, 0.28);
      }
      piece(def.color, 0.03, 0.05, 0.975, 0.16);
      piece(PALETTE.rubber, 0.74, 0.08, 0.5, 0.16);
      // 脚（入口側と出口側）
      for (const angle of [0, Math.PI / 2]) {
        for (const radius of [0.1, 0.9]) {
          const p = at(angle, radius);
          kit.box(PALETTE.frameLight, 0.08, 0.08 + BELT_LIFT, 0.08, p.x, -BELT_LIFT, p.z);
        }
      }
      const frame = lifted(kit.build(null));

      // ベルト面: 円弧の帯。v は進行方向（入口0→出口1）、u は平らなベルトと同じ向きの幅方向
      const positions = [];
      const uvs = [];
      const indices = [];
      const steps = 16;
      for (let i = 0; i <= steps; i += 1) {
        const angle = (i / steps) * (Math.PI / 2);
        for (const radius of [0.13, 0.87]) {
          const p = at(angle, radius);
          positions.push(p.x, BELT_SURFACE_Y, p.z);
          const u = side === 1 ? (0.87 - radius) / 0.74 : (radius - 0.13) / 0.74;
          uvs.push(u, i / steps);
        }
        if (i < steps) {
          const k = i * 2;
          indices.push(k, k + 1, k + 3, k, k + 3, k + 2);
        }
      }
      let normals = [];
      VertexData.ComputeNormals(positions, indices, normals);
      if (normals[1] < 0) {
        for (let i = 0; i < indices.length; i += 3) [indices[i + 1], indices[i + 2]] = [indices[i + 2], indices[i + 1]];
        normals = [];
        VertexData.ComputeNormals(positions, indices, normals);
      }
      const data = new VertexData();
      data.positions = positions;
      data.indices = indices;
      data.normals = normals;
      data.uvs = uvs;
      const surface = new Mesh(`belt_curve_surface_${def.id}_${side}`, this.scene);
      data.applyToMesh(surface);
      surface.material = this.surfaceMaterial(def);
      return [frame, surface];
    });
  }

  /** 階段式: 3ブロックで1段上がる（下がる）。ルートは最初のセルの中心、高さはベルトの y（下り坂は入口の高さ） */
  rampBelt(def, rise) {
    return this.prototype(`belt_ramp_${def.id}_${rise}`, () => {
      const kit = new ModelKit(this.scene, `ramp_${def.id}`);
      const length = Math.hypot(3, 1);
      const angle = Math.atan2(1, 3) * (rise > 0 ? 1 : -1);
      // 斜めのフレーム（中心は3セルの真ん中、高さは半段）
      const midY = rise > 0 ? 0.5 : -0.5;
      for (const side of [-1, 1]) {
        kit.box(PALETTE.frame, 0.1, 0.22, length, side * 0.42, 0.06 + midY - 0.11, -1, { rx: angle });
        kit.box(def.color, 0.03, 0.05, length, side * 0.475, 0.16 + midY - 0.025, -1, { rx: angle });
      }
      kit.box(PALETTE.rubber, 0.74, 0.08, length, 0, 0.16 + midY - 0.04, -1, { rx: angle });
      // 中間の支え
      const lowY = rise > 0 ? 0 : -1;
      kit.box(PALETTE.frameLight, 0.08, 0.5 + BELT_LIFT, 0.08, -0.4, lowY + 0.05 - BELT_LIFT, -1);
      kit.box(PALETTE.frameLight, 0.08, 0.5 + BELT_LIFT, 0.08, 0.4, lowY + 0.05 - BELT_LIFT, -1);
      const frame = lifted(kit.build(null));
      const start = BELT_SURFACE_Y;
      const end = BELT_SURFACE_Y + rise;
      const surface = quad(this.scene, `ramp_surface_${def.id}`, [[-0.37, start, 0.5], [0.37, start, 0.5], [0.37, end, -2.5], [-0.37, end, -2.5]], length);
      surface.material = this.surfaceMaterial(def);
      return [frame, surface];
    });
  }

  /** 坂ベルト（2026-12-16）: 地形の斜面・斜めブロック・斜面の上で、1マスで1段上がる（下がる）。ルートはセルの中心、高さはベルトの y（下りは入口の高さ） */
  slopeBelt(def, rise) {
    return this.prototype(`belt_slope_${def.id}_${rise}`, () => {
      const kit = new ModelKit(this.scene, `slope_${def.id}`);
      const length = Math.SQRT2;
      const angle = (Math.PI / 4) * (rise > 0 ? 1 : -1);
      const midY = rise > 0 ? 0.5 : -0.5;
      for (const side of [-1, 1]) {
        kit.box(PALETTE.frame, 0.1, 0.22, length, side * 0.42, 0.06 + midY - 0.11, 0, { rx: angle });
        kit.box(def.color, 0.03, 0.05, length, side * 0.475, 0.16 + midY - 0.025, 0, { rx: angle });
      }
      kit.box(PALETTE.rubber, 0.74, 0.08, length, 0, 0.16 + midY - 0.04, 0, { rx: angle });
      const frame = lifted(kit.build(null));
      const start = BELT_SURFACE_Y;
      const end = BELT_SURFACE_Y + rise;
      const surface = quad(this.scene, `slope_surface_${def.id}`, [[-0.37, start, 0.5], [0.37, start, 0.5], [0.37, end, -0.5], [-0.37, end, -0.5]], length);
      surface.material = this.surfaceMaterial(def);
      return [frame, surface];
    });
  }

  /**
   * コンベアリフト（垂直式）: 背面の下から入り、h 段上（下）の正面へ出る。
   * 四隅の柱で囲んだ塔。左右は生成りのパネル（段ごとの継ぎ目・ティア色の縦帯）、中は昇降する桟付きの帯。
   * 入口・出口は開口（のれん）とベルト面で、つながるベルトと高さをそろえる。
   */
  liftBelt(def, h) {
    return this.prototype(`belt_lift_${def.id}_${h}`, () => {
      const kit = new ModelKit(this.scene, `lift_${def.id}`);
      const bottom = Math.min(0, h);
      const top = Math.max(0, h);
      const height = Math.abs(h) + 1;
      const inY = 0; // 入口の段（置いた高さ）。出口は h 段上（下りは下）
      const outY = h;
      // 足元の台座と四隅の柱
      kit.chamferBox(PALETTE.concreteDark, 0.98, 0.06, 0.98, 0.16, 0, bottom, 0);
      for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
        kit.box(PALETTE.frame, 0.12, height - 0.04, 0.12, sx * 0.42, bottom + 0.04, sz * 0.42);
      }
      // 左右のパネル（段ごとに継ぎ目の横桟、ティア色の縦帯）
      for (const side of [-1, 1]) {
        kit.box(PALETTE.panel, 0.05, height - 0.2, 0.74, side * 0.44, bottom + 0.1, 0);
        kit.box(def.color, 0.02, height - 0.5, 0.06, side * 0.47, bottom + 0.25, 0.22);
        for (let level = 0; level <= Math.abs(h) + 1; level += 1) kit.box(PALETTE.frameLight, 0.07, 0.05, 0.86, side * 0.44, bottom + Math.min(level, height - 0.05), 0);
      }
      // 背面（入口の上）と正面（出口の下）を塞ぐパネル
      const backFrom = inY + 0.55;
      if (top + 1 - backFrom > 0.1) kit.box(PALETTE.panelShade, 0.8, top + 1 - backFrom - 0.12, 0.05, 0, backFrom, 0.44);
      const frontTo = outY;
      if (frontTo - bottom > 0.1) kit.box(PALETTE.panelShade, 0.8, frontTo - bottom - 0.02, 0.05, 0, bottom + 0.06, -0.44);
      // 入口・出口の開口: 上の庇（青緑=入口、橙=出口）と黒いのれん
      kit.box(PALETTE.frame, 0.84, 0.1, 0.1, 0, inY + 0.5, 0.44);
      kit.box('#4fd1b8', 0.6, 0.05, 0.03, 0, inY + 0.52, 0.5);
      kit.box(PALETTE.frame, 0.84, 0.1, 0.1, 0, outY + 0.5, -0.44);
      kit.box('#f08a2c', 0.6, 0.05, 0.03, 0, outY + 0.52, -0.5);
      // 中の昇降帯（ゴム）と桟
      kit.box(PALETTE.rubber, 0.62, height - 0.3, 0.12, 0, bottom + 0.15, 0.05);
      for (let y = bottom + 0.3; y < top + 0.8; y += 0.25) kit.box('#3b3e45', 0.6, 0.03, 0.16, 0, y, 0.05);
      // 天井と警告帯
      kit.chamferBox(PALETTE.panel, 0.96, 0.1, 0.96, 0.14, 0, bottom + height - 0.1, 0);
      kit.box(PALETTE.frame, 0.98, 0.04, 0.98, 0, bottom + height - 0.14, 0);
      kit.hazardStripe(0.8, 0.06, 0.04, 0, inY + 0.06, 0.465, 'x', 5);
      // 入口・出口のベルト面（つながるベルトと同じ高さ）
      kit.box(PALETTE.rubber, 0.74, 0.08, 0.45, 0, inY + 0.16 + BELT_LIFT, 0.25);
      kit.box(PALETTE.rubber, 0.74, 0.08, 0.45, 0, outY + 0.16 + BELT_LIFT, -0.25);
      return [kit.build(null)];
    });
  }

  /** 高い位置のベルトを支える支柱（コンベア支柱） */
  support() {
    return this.prototype('belt_support', () => {
      const kit = new ModelKit(this.scene, 'support');
      kit.chamferBox(PALETTE.concreteDark, 0.5, 0.08, 0.5, 0.12, 0, 0, 0);
      kit.box(PALETTE.frame, 0.12, 1, 0.12, 0, 0.08, 0);
      kit.box(PALETTE.yellow, 0.14, 0.12, 0.14, 0, 0.2, 0);
      return [kit.build(null)];
    })[0];
  }

  /* ---------------- 分岐機・合流機 ---------------- */
  splitterOrMerger(def) {
    return this.prototype(`node_${def.id}`, () => {
      const kit = new ModelKit(this.scene, def.id);
      const isSplitter = def.kind === 'splitter';
      kit.chamferBox(PALETTE.concreteDark, 0.96, 0.06, 0.96, 0.18, 0, 0, 0);
      kit.chamferBox(PALETTE.frame, 0.86, 0.5, 0.86, 0.2, 0, 0.06, 0);
      kit.chamferBox(PALETTE.panel, 0.7, 0.14, 0.7, 0.16, 0, 0.56, 0);
      // 上面の菱形は暗くして、その上の矢印（青緑・橙）を目立たせる。優先型は縁を橙に
      kit.box(def.smart ? '#4fd1b8' : def.priority ? PALETTE.orange : PALETTE.yellow, 0.72, 0.05, 0.72, 0, 0.7, 0, { ry: Math.PI / 4, sx: 0.7, sz: 0.7 });
      kit.box('#23272d', 0.6, 0.06, 0.6, 0, 0.7, 0, { ry: Math.PI / 4, sx: 0.7, sz: 0.7 });
      // 開口部（2026-12-03 入口・出口を色分け）。正面=-Z、背面=+Z、左右=±X
      // 分岐機: 背面から入り、正面・左・右へ出る（入1出3）
      // 合流機: 背面・左・右から入り、正面へ出る（入3出1）
      const IN = '#4fd1b8';
      const OUT = '#f08a2c';
      const mouth = (x, z, along, color) => {
        kit.box(PALETTE.rubber, along ? 0.5 : 0.08, 0.3, along ? 0.08 : 0.5, x, 0.1, z);
        // 開口の上の色帯（青緑=入口、橙=出口。建物の搬入出口と同じ色）
        const ox = Math.sign(x) * 0.03;
        const oz = Math.sign(z) * 0.03;
        kit.box(color, along ? 0.56 : 0.05, 0.07, along ? 0.05 : 0.56, x + ox, 0.42, z + oz);
      };
      mouth(0, -0.44, true, OUT); // 正面: どちらも出口
      mouth(0, 0.44, true, IN); // 背面: どちらも入口
      const side = isSplitter ? OUT : IN;
      mouth(-0.44, 0, false, side);
      mouth(0.44, 0, false, side);
      // 上面の矢印。from→to へ向かう軸と、to に先端の山形
      const top = 0.76;
      const arrow = (fx, fz, tx, tz, color, head = true) => {
        const dx = tx - fx;
        const dz = tz - fz;
        const len = Math.hypot(dx, dz);
        const ux = dx / len;
        const uz = dz / len;
        const ry = Math.atan2(-ux, -uz); // ローカル -Z を (ux, uz) へ向ける
        const shaft = head ? len - 0.05 : len;
        kit.box(color, 0.08, 0.03, shaft, fx + ux * shaft / 2, top, fz + uz * shaft / 2, { ry });
        if (!head) return;
        for (const s of [1, -1]) {
          // 先端から後ろ斜めへ伸びる羽根（進行方向を 135° 回した向き）
          const a = Math.atan2(uz, ux) + s * (Math.PI * 3) / 4;
          const wx = Math.cos(a);
          const wz = Math.sin(a);
          kit.box(color, 0.08, 0.03, 0.17, tx + wx * 0.07, top, tz + wz * 0.07, { ry: Math.atan2(-wx, -wz) });
        }
      };
      if (isSplitter) {
        arrow(0, 0.34, 0, 0.02, IN, false); // 背面から中央へ
        arrow(0, 0.02, 0, -0.32, OUT); // 正面へ
        arrow(0, 0, 0.3, 0, OUT); // 左右へ
        arrow(0, 0, -0.3, 0, OUT);
      } else {
        arrow(0.32, 0, 0.06, 0, IN); // 左右から中央へ
        arrow(-0.32, 0, -0.06, 0, IN);
        arrow(0, 0.34, 0, 0.02, IN, false); // 背面から中央へ
        arrow(0, 0.02, 0, -0.32, OUT); // 正面へ
      }
      if (def.priority) kit.hazardStripe(0.7, 0.06, 0.04, 0, 0.42, -0.44, 'x', 5);
      return [kit.build(null)];
    });
  }

  /* ---------------- 搬入出口の表示 ---------------- */
  portMarker(kind, height = 1) {
    if (kind === 'fluid') {
      // 液体口: 青い輪のフランジ
      return this.prototype('port_fluid', () => {
        const kit = new ModelKit(this.scene, 'port_fluid');
        kit.box(PALETTE.frame, 0.46, 0.46, 0.08, 0, 0.2, 0);
        kit.box('#4a8fd0', 0.34, 0.34, 0.1, 0, 0.26, -0.01);
        kit.box('#7fd6ff', 0.4, 0.04, 0.04, 0, 0.7, -0.04);
        return [kit.build(null)];
      })[0];
    }
    return this.prototype(`port_${kind}_${height}`, () => {
      const kit = new ModelKit(this.scene, `port_${kind}_${height}`);
      const inward = kind !== 'out';
      const color = kind === 'fuel' ? '#e2a23b' : kind === 'in' ? '#4fd1b8' : '#f08a2c';
      // 高さ1ブロックの穴の内側と枠（2026-12-30 ユーザー決定）。正面=外側が -Z、z = 0 が設備の外の面。
      // 本体は portHoles.js が切り抜いてあり、その切り口をこのトンネルで隠す。ベルトがそのまま中へ続いて見える
      const depth = HOLE_DEPTH;
      const mid = depth / 2;
      for (const side of [-1, 1]) {
        kit.box(PALETTE.frame, 0.06, height, depth, side * 0.45, 0, mid); // 横の壁
        kit.box(PALETTE.frame, 0.08, 0.22, depth, side * 0.38, 0.18, mid); // ベルトの側面のフレームの続き
        kit.box(color, 0.07, height, 0.05, side * 0.455, 0, -0.015); // 縁の柱
      }
      kit.box(PALETTE.frame, 0.96, 0.07, depth, 0, height, mid); // 天井
      kit.box('#15181c', 0.86, height, 0.03, 0, 0, depth - 0.02); // 奥（暗い）
      kit.box('#15181c', 0.86, 0.03, depth, 0, 0, mid); // 床
      kit.box(PALETTE.rubber, 0.7, 0.05, depth, 0, 0.31, mid); // ベルト面の続き
      for (const z of [0.08, 0.24, 0.4]) kit.box('#3b3e45', 0.7, 0.012, 0.03, 0, 0.36, z);
      // 上の縁。色で入口・出口を見分ける（燃料専用は黄黒の縞）
      if (kind === 'fuel') kit.hazardStripe(0.98, 0.09, 0.05, 0, height - 0.01, -0.015, 'x', 7);
      else kit.box(color, 0.98, 0.09, 0.05, 0, height - 0.01, -0.015);
      // 矢印（入口は内向き、出口は外向き）
      const tip = inward ? 0.36 : 0.12;
      const turn = inward ? Math.PI / 4 : -Math.PI / 4;
      kit.box(color, 0.07, 0.03, 0.34, 0, height + 0.07, 0.24);
      for (const side of [-1, 1]) kit.box(color, 0.2, 0.03, 0.07, side * 0.07, height + 0.07, tip, { ry: side * turn });
      return [kit.build(null)];
    })[0];
  }

  /** 原型からインスタンスを作って parent に付ける */
  instantiate(meshes, parent, metadata) {
    const instances = [];
    for (const mesh of meshes) {
      const instance = mesh.createInstance(`${mesh.name}_i`);
      instance.parent = parent;
      instance.metadata = metadata;
      instance.isPickable = true;
      this.shadowGenerator?.addShadowCaster(instance, false);
      instances.push(instance);
    }
    return instances;
  }

  /** 毎フレーム: ベルト面のスクロール（実際の輸送速度と同じ速さ） */
  update(deltaSeconds, spacing) {
    this.time += deltaSeconds;
    for (const { material, def } of this.surfaceMaterials.values()) {
      const speed = ((def.itemsPerMinute ?? 60) / 60) * spacing; // ブロック/秒
      material.diffuseTexture.vOffset = -((this.time * speed) % 1);
    }
  }
}

/** ベルト上のアイテム（thin instance の小箱。色はアイテムの色） */
/** ベルト上で見やすいよう、アイテムのモデルを少し大きく描く（モデルは幅0.28前後 → ベルト幅の約4割） */
const BELT_ITEM_SCALE = 1.4;

export class BeltItemRenderer {
  constructor(scene, gameData, maxCount) {
    this.scene = scene;
    this.data = gameData;
    this.maxCount = maxCount;
    /** itemId → { mesh, matrices, capacity, count } 。種類ごとに1メッシュ＋thin instance */
    this.kinds = new Map();
    // 毎フレームの作業用（確保し直さない）
    this.scratchItems = [];
    this.scratchFloats = new Float32Array(0);
    this.drawnCount = 0;
    this.totalCount = 0;
  }

  kindOf(itemId) {
    let kind = this.kinds.get(itemId);
    if (!kind) {
      const mesh = buildItemModel(this.scene, this.data, itemId);
      mesh.name = `belt_item_${itemId}`;
      mesh.alwaysSelectAsActiveMesh = true; // thin instance はワールド中に散るので、原型の境界で間引かない
      mesh.doNotSyncBoundingInfo = true;
      mesh.material.freeze?.();
      kind = { mesh, matrices: new Float32Array(16 * 16), capacity: 16, count: 0 };
      mesh.thinInstanceSetBuffer('matrix', kind.matrices, 16, false);
      mesh.thinInstanceCount = 0;
      this.kinds.set(itemId, kind);
    }
    return kind;
  }

  grow(kind, need) {
    if (need <= kind.capacity) return;
    let capacity = kind.capacity;
    while (capacity < need) capacity *= 2;
    const next = new Float32Array(capacity * 16);
    next.set(kind.matrices.subarray(0, kind.count * 16));
    kind.matrices = next;
    kind.capacity = capacity;
    kind.mesh.thinInstanceSetBuffer('matrix', kind.matrices, 16, false);
  }

  /**
   * conveyor.forEachItem を読み、アイテムの種類ごとに位置と向きを書き込む。
   * 向き = ベルトの進む向き（カーブは接線、階段は傾き、リフトの縦の区間は設備の正面向きのまま）
   */
  update(conveyor, filter = null) {
    const items = this.scratchItems;
    items.length = 0;
    let floats = this.scratchFloats;
    let n = 0;
    conveyor.forEachItem((item, point, building, pos) => {
      if (floats.length < (n + 1) * 6) {
        const next = new Float32Array(Math.max(1024, floats.length * 2));
        next.set(floats);
        floats = next;
        this.scratchFloats = next;
      }
      let fx;
      let fy;
      let fz;
      const dir = DIRS4[building.rotation ?? 0];
      if (pos === null || pos === undefined) {
        fx = dir.x; fy = 0; fz = dir.z;
      } else {
        const ahead = conveyor.pointOnBelt(building, pos + 0.03);
        fx = ahead.x - point.x; fy = ahead.y - point.y; fz = ahead.z - point.z;
        const len = Math.hypot(fx, fy, fz);
        if (len < 1e-5 || Math.abs(fy) > len * 0.9) {
          fx = dir.x; fy = 0; fz = dir.z;
        } else {
          fx /= len; fy /= len; fz /= len;
        }
      }
      const o = n * 6;
      floats[o] = point.x; floats[o + 1] = point.y; floats[o + 2] = point.z;
      floats[o + 3] = fx; floats[o + 4] = fy; floats[o + 5] = fz;
      items.push(item);
      n += 1;
    }, filter);

    for (const kind of this.kinds.values()) kind.count = 0;
    // 上限を超えたら間引いて代表表示
    const stride = n > this.maxCount ? n / this.maxCount : 1;
    let drawn = 0;
    for (let k = 0; k < n && drawn < this.maxCount; k += stride) {
      const i = Math.floor(k);
      const kind = this.kindOf(items[i]);
      this.grow(kind, kind.count + 1);
      const o = i * 6;
      const fx = floats[o + 3];
      const fy = floats[o + 4];
      const fz = floats[o + 5];
      // 右 = 水平に直交、上 = 前 × 右（左手系）
      const rl = Math.hypot(fx, fz) || 1;
      const rx = fz / rl;
      const rz = -fx / rl;
      const ux = fy * rz;
      const uy = fz * rx - fx * rz;
      const uz = -fy * rx;
      const m = kind.matrices;
      const off = kind.count * 16;
      const sc = BELT_ITEM_SCALE;
      m[off] = rx * sc; m[off + 1] = 0; m[off + 2] = rz * sc; m[off + 3] = 0;
      m[off + 4] = ux * sc; m[off + 5] = uy * sc; m[off + 6] = uz * sc; m[off + 7] = 0;
      m[off + 8] = fx * sc; m[off + 9] = fy * sc; m[off + 10] = fz * sc; m[off + 11] = 0;
      m[off + 12] = floats[o]; m[off + 13] = floats[o + 1] + 0.005; m[off + 14] = floats[o + 2]; m[off + 15] = 1;
      kind.count += 1;
      drawn += 1;
    }
    for (const kind of this.kinds.values()) {
      const visible = kind.count > 0;
      if (kind.mesh.isEnabled() !== visible) kind.mesh.setEnabled(visible);
      if (!visible) continue;
      kind.mesh.thinInstanceCount = kind.count;
      kind.mesh.thinInstanceBufferUpdated('matrix');
    }
    this.drawnCount = drawn;
    this.totalCount = n;
  }
}

export { Matrix };
