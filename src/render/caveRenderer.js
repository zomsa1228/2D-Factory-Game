/**
 * caveRenderer.js
 * 山岳の洞窟（world/caves.js）の見た目。
 *
 * - 中の床・壁・天井は、昼夜の光に関係なくいつも同じ薄暗さ（明かりの道具なしで歩ける明るさ）で描く。
 * - 入口の穴（天井の無い所）は、地面と同じ材質で描いて外の光を受ける。
 * - 離れたカメラで中にいるときは、setView で頭より上を切り、切り口を暗い岩の板（cap）でふさぐ。
 */
import { CaveField } from '../world/caves.js';
import { MeshBuilderData } from './terrain.js';
import { cornerHeights } from '../world/slopeShape.js';

const { Color3, Color4, Matrix, Plane, StandardMaterial, Vector3 } = BABYLON;

/** 面の色（光を当てず、この色のまま描く） */
const FLOOR = [0.36, 0.335, 0.31];
const FLOOR_ALT = [0.345, 0.322, 0.3];
const WALL = [0.3, 0.285, 0.275];
const CEILING = [0.17, 0.165, 0.17];
const CAP = '#1a191c';
const CAP_REACH = 700; // 切り口の板を洞窟の外へ広げる幅（描画距離より広く）
/** 洞窟の中の光（主人公・敵・鉱石に当たる分） */
const LIGHT = { hemi: 0.62, diffuse: '#b9bfca', ground: '#5a5048', fog: CAP, ambient: [0.2, 0.2, 0.22], hero: 0.72 };
const FADE_PER_SECOND = 2.5;

/** 隣の向き: 壁の法線の番号、隣のマス、壁の両端 */
const SIDES = [
  { normal: [0, 0, 1], dx: 0, dz: -1, a: [0, 0], b: [1, 0] },
  { normal: [0, 0, -1], dx: 0, dz: 1, a: [0, 1], b: [1, 1] },
  { normal: [1, 0, 0], dx: -1, dz: 0, a: [0, 0], b: [0, 1] },
  { normal: [-1, 0, 0], dx: 1, dz: 0, a: [1, 0], b: [1, 1] },
];
const RAMP_NORMALS = [[0, Math.SQRT1_2, Math.SQRT1_2], [Math.SQRT1_2, Math.SQRT1_2, 0], [0, Math.SQRT1_2, -Math.SQRT1_2], [-Math.SQRT1_2, Math.SQRT1_2, 0]];

/** 切り口の板の穴を、カメラの側へ広げる最大の長さ（マス） */
const HOLE_REACH = 8;
/** カメラが切り口よりこれだけ上にあるときだけ切る（下からは、天井がそのまま見える） */
const CUT_MARGIN = 0.4;

/**
 * 高さ y より上を描かない切り方。カメラの「手前の端」を水平な面にそろえて、それより手前（上）を描く範囲から外す。
 * scene.clipPlane は、切り始めと切り終わりに全部の材質のシェーダーを作り直し、入った瞬間に画面が固まるので使わない。
 * 影響は scene.render() の間だけ。クリック位置の計算などは、いつもの投影のまま。
 */
export class CutView {
  constructor(scene) {
    this.scene = scene;
    /** 切る高さ（null = 切らない） */
    this.y = null;
    this.original = null;
    this.projection = new Matrix();
    scene.onBeforeRenderObservable.add(() => this.begin());
    scene.onAfterRenderObservable.add(() => this.end());
  }

  begin() {
    const camera = this.scene.activeCamera;
    if (this.y === null || !camera || camera.globalPosition.y < this.y + CUT_MARGIN) return;
    const original = camera.getProjectionMatrix();
    if (!this.cut(camera.getViewMatrix(), original)) return;
    this.original = original;
    camera.freezeProjectionMatrix(this.projection);
  }

  end() {
    if (!this.original) return;
    const camera = this.scene.activeCamera;
    camera.freezeProjectionMatrix(this.original);
    camera.unfreezeProjectionMatrix();
    this.original = null;
    this.scene.updateTransformMatrix();
  }

  /** 手前の端を、高さ y の水平な面（見えるのは下側）に置きかえた投影を作る */
  cut(view, original) {
    const plane = new Plane(0, -1, 0, this.y).transform(view);
    // 奥の端は、元の見える範囲の隅をちょうど含む所まで。隅がすべて面の上なら、映る物が無い
    const corner = Vector3.TransformCoordinates(new Vector3(Math.sign(plane.normal.x), Math.sign(plane.normal.y), 1), Matrix.Invert(original));
    const depth = plane.dotCoordinate(corner);
    if (depth <= 0) return false;
    const w = original.m[11] * corner.z + original.m[15];
    const scale = (2 * w) / depth;
    const values = original.asArray().slice();
    [plane.normal.x, plane.normal.y, plane.normal.z, plane.d].forEach((value, row) => { values[row * 4 + 2] = value * scale - values[row * 4 + 3]; });
    Matrix.FromArrayToRef(values, 0, this.projection);
    return true;
  }
}

export class CaveRenderer {
  /**
   * @param {BABYLON.Scene} scene
   * @param {import('../world/chunkWorld.js').ChunkedWorld} world
   * @param {BABYLON.StandardMaterial} terrainMaterial 地面の材質（入口の穴に使う）
   */
  constructor(scene, world, terrainMaterial) {
    this.scene = scene;
    this.world = world;
    this.terrainMaterial = terrainMaterial;
    this.material = this.unlitMaterial('cave_mat');
    this.material.diffuseTexture = terrainMaterial.diffuseTexture;
    this.capMaterial = this.unlitMaterial('cave_cap_mat');
    // 光を当てない材質では「拡散色＋自分の光」が色になるので、板の色は自分の光の側だけに入れる
    this.capMaterial.diffuseColor = Color3.Black();
    this.capMaterial.emissiveColor = Color3.FromHexString(CAP);
    /** 洞窟のID → { cave, meshes } */
    this.shown = new Map();
    this.cap = null;
    this.view = null;
    this.cutView = new CutView(scene);
    /** 洞窟の光の強さ（0=外、1=中） */
    this.light = 0;
  }

  unlitMaterial(name) {
    const material = new StandardMaterial(name, this.scene);
    material.disableLighting = true;
    material.emissiveColor = Color3.White();
    material.specularColor = Color3.Black();
    material.backFaceCulling = true;
    return material;
  }

  /** 見ている所の近くの洞窟だけ出す */
  update(x, z, distance) {
    const caves = this.world.caves.cavesNear(x, z, distance);
    const wanted = new Set(caves.map((cave) => cave.id));
    for (const [id, entry] of this.shown) {
      if (wanted.has(id)) continue;
      for (const mesh of entry.meshes) mesh.dispose();
      this.shown.delete(id);
    }
    const next = caves.find((cave) => !this.shown.has(cave.id)); // 1回に1つずつ作る
    if (!next) return;
    this.shown.set(next.id, { cave: next, ...this.build(next) });
    if (this.view?.id === next.id) this.hideLooseWalls();
  }

  /** 入口がずれたので、次の update で作り直す */
  clear() {
    for (const entry of this.shown.values()) for (const mesh of entry.meshes) mesh.dispose();
    this.shown.clear();
    this.setView(null);
  }

  build(cave) {
    const inside = new MeshBuilderData();
    const outside = new MeshBuilderData();
    const walls = []; // 岩に接した壁 { x, z: 裏の岩のマス, from, to: inside の三角形の番号の範囲 }
    const upper = new MeshBuilderData(); // 天井から地面までの壁。上を切って見るときだけ出す（ふだんは地面の継ぎ目から透ける）
    const cells = CaveField.cellList(cave);
    const { caves } = this.world;
    const height = (x, z) => this.world.level(x, z);
    const cliff = Color3.FromHexString(this.world.biomes[this.world.mountainsIndex].colors.cliff[0]);
    const rock = [cliff.r, cliff.g, cliff.b];
    for (const [x, z, cell] of cells) {
      const builder = cell.open ? outside : inside;
      const wallColor = cell.open ? rock : WALL;
      const heights = cell.slope < 0 ? [0, 0, 0, 0] : cornerHeights(cell.slope);
      const near = SIDES.map(({ dx, dz }) => caves.cell(x + dx, z + dz));
      const patch = (Math.imul(x, 73856093) ^ Math.imul(z, 19349663)) >>> 30 === 0; // まばらに色の違う床
      const base = cell.open ? rock : patch ? FLOOR : FLOOR_ALT;
      // 床。壁ぎわの角を暗くして、部屋の形を分かりやすくする
      const corners = [[0, 0], [0, 1], [1, 1], [1, 0]];
      const shade = corners.map(([u, v]) => {
        const beside = [near[v ? 1 : 0], near[u ? 3 : 2]].filter((other) => !other).length;
        return 1 - beside * 0.18;
      });
      const uv = corners.flatMap(([u, v]) => [(x + u) / 2, (z + v) / 2]);
      const colors = (color) => shade.flatMap((s) => color.map((c) => c * s));
      builder.quad(corners.flatMap(([u, v], k) => [x + u, cell.floor + heights[k], z + v]), cell.slope < 0 ? [0, 1, 0] : RAMP_NORMALS[cell.slope], colors(base), uv);
      if (!cell.open) builder.quad(corners.flatMap(([u, v]) => [x + u, cell.ceil, z + v]), [0, -1, 0], colors(CEILING), uv);
      const wall = (side, y0, y1, to = builder) => this.wall(to, x, z, SIDES[side], y0, y1, wallColor, cell.floor, heights);
      near.forEach((other, side) => {
        const { dx, dz } = SIDES[side];
        const top = cell.open ? height(x + dx, z + dz) : cell.ceil;
        if (!other) {
          const from = inside.indices.length;
          wall(side, cell.floor, top);
          if (!cell.open) walls.push({ x: x + dx, z: z + dz, from, to: inside.indices.length });
          if (!cell.open) wall(side, cell.ceil, height(x, z), upper);
        } else if (cell.open && other.open) return;
        else if (cell.open) wall(side, other.ceil, top); // 穴から見た、坂の天井の切り口
        else if (!other.open && other.ceil < cell.ceil) wall(side, other.ceil, cell.ceil);
      });
    }
    const upperMesh = upper.toMesh(`${cave.id}_upper`, this.scene, this.material);
    upperMesh?.setEnabled(this.view?.id === cave.id);
    const meshes = [inside.toMesh(`${cave.id}_inside`, this.scene, this.material), outside.toMesh(`${cave.id}_opening`, this.scene, this.terrainMaterial), upperMesh].filter(Boolean);
    if (meshes[0]) meshes[0].receiveShadows = false;
    return { meshes, walls };
  }

  /** 1マスごとに区切った壁（下ほど明るく、岩の層が見えるように） */
  wall(builder, x, z, { normal, a, b }, from, to, color, floor, heights) {
    // 坂では、壁の下の端を床の傾きに合わせる（床の下の壁が、切り口から見えないように）
    const lift = ([u, v]) => heights[[[0, 0], [0, 1], [1, 1], [1, 0]].findIndex((corner) => corner[0] === u && corner[1] === v)];
    for (let y0 = from; y0 < to - 1e-3; y0 += 1) {
      const y1 = Math.min(to, y0 + 1);
      const band = 1 + ((((x * 3 + z * 5 + y0 * 7) % 4) + 4) % 4 - 1.5) * 0.05;
      const tone = (y) => band * (1 - Math.min(0.45, Math.max(0, y - floor) * 0.09));
      const ya = y0 === floor ? Math.min(y1, y0 + lift(a)) : y0;
      const yb = y0 === floor ? Math.min(y1, y0 + lift(b)) : y0;
      const colors = [ya, y1, y1, yb].flatMap((y) => color.map((c) => c * tone(y)));
      const ua = (x + a[0] + z + a[1]) / 2;
      const ub = (x + b[0] + z + b[1]) / 2;
      builder.quad(
        [x + a[0], ya, z + a[1], x + a[0], y1, z + a[1], x + b[0], y1, z + b[1], x + b[0], yb, z + b[1]],
        normal, colors, [ua, ya / 2, ua, y1 / 2, ub, y1 / 2, ub, yb / 2],
      );
    }
  }

  /* ---------------- 離れたカメラで中を見る ---------------- */

  /**
   * 洞窟 cave の中を、高さ y で切って見る。null でやめる
   * @param {object|null} cave
   */
  setView(cave, y = 0) {
    if (this.view && this.view.id !== cave?.id) {
      this.cap?.dispose();
      this.cap = null;
      this.holes = null;
      this.hideLooseWalls();
    }
    if (this.view?.id !== cave?.id) {
      for (const { meshes } of this.shown.values()) for (const mesh of meshes) if (mesh.name.endsWith('_upper')) mesh.setEnabled(mesh.name === `${cave?.id}_upper`);
    }
    this.view = cave;
    this.cutView.y = cave ? y : null;
    if (!cave) return;
    // 板に隠れて手前の床や主人公が見えなくならないよう、カメラの向きに合わせて穴を広げる
    const [ox, oz] = this.holeOffset(y - cave.floorY);
    if (this.cap && (this.capOffset[0] !== ox || this.capOffset[1] !== oz)) {
      this.cap.dispose();
      this.cap = null;
    }
    this.capOffset = [ox, oz];
    if (!this.cap) {
      this.cap = this.buildCap(cave, ox, oz);
      this.hideLooseWalls();
    }
    this.cap.position.y = y - 0.02;
  }

  /** 床から切り口までの高さ height の分、カメラから見て床が板に隠れるずれ [x, z]（1マス単位） */
  holeOffset(height) {
    const direction = this.scene.activeCamera.getForwardRay().direction;
    const flat = Math.hypot(direction.x, direction.z);
    const down = Math.max(1e-3, -direction.y);
    if (flat < 1e-3) return [0, 0];
    const length = Math.min(HOLE_REACH, (height * flat) / down);
    return [Math.round((-direction.x / flat) * length), Math.round((-direction.z / flat) * length)];
  }

  /** 裏の岩が板の穴に入った壁は、1枚だけ宙に立って見え、奥の設備も隠すので出さない。holes が無ければ全部もどす */
  hideLooseWalls() {
    const entry = this.shown.get(this.view?.id);
    const mesh = entry?.meshes.find(({ name }) => name === `${this.view.id}_inside`);
    if (!mesh) return;
    entry.indices ??= mesh.getIndices().slice();
    const indices = entry.indices.slice();
    if (this.holes) for (const { x, z, from, to } of entry.walls) if (this.holes.has(x, z)) indices.fill(0, from, to); // 面積の無い三角形にする
    mesh.setIndices(indices, null, true);
  }

  /** 切り口の板。洞窟のマスと、そこから (ox, oz) までの間に穴をあける */
  buildCap(cave, ox, oz) {
    const x0 = cave.bounds.x0 - HOLE_REACH;
    const z0 = cave.bounds.z0 - HOLE_REACH;
    const x1 = cave.bounds.x1 + HOLE_REACH;
    const z1 = cave.bounds.z1 + HOLE_REACH;
    const width = x1 - x0;
    const holes = new Uint8Array(width * (z1 - z0));
    const steps = Math.max(1, Math.abs(ox), Math.abs(oz));
    for (const [x, z] of CaveField.cellList(cave)) {
      for (let i = 0; i <= steps; i += 1) holes[(z + Math.round((oz * i) / steps) - z0) * width + x + Math.round((ox * i) / steps) - x0] = 1;
    }
    this.holes = { has: (x, z) => Boolean(holes[(z - z0) * width + x - x0]) };
    const builder = new MeshBuilderData();
    const white = new Array(12).fill(1);
    const rect = (ax, az, bx, bz) => builder.quad([ax, 0, az, ax, 0, bz, bx, 0, bz, bx, 0, az], [0, 1, 0], white, new Array(8).fill(0));
    const R = CAP_REACH;
    rect(x0 - R, z0 - R, x1 + R, z0);
    rect(x0 - R, z1, x1 + R, z1 + R);
    rect(x0 - R, z0, x0, z1);
    rect(x1, z0, x1 + R, z1);
    for (let z = z0; z < z1; z += 1) {
      let start = null;
      for (let x = x0; x <= x1; x += 1) {
        const solid = x < x1 && !holes[(z - z0) * width + x - x0];
        if (solid && start === null) start = x;
        if (!solid && start !== null) {
          rect(start, z, x, z + 1);
          start = null;
        }
      }
    }
    const mesh = builder.toMesh('cave_cap', this.scene, this.capMaterial);
    mesh.unfreezeWorldMatrix(); // 高さを動かす
    mesh.receiveShadows = false;
    mesh.alwaysSelectAsActiveMesh = true;
    return mesh;
  }

  /* ---------------- 光 ---------------- */

  /**
   * 中に入ったら、外の昼夜の光を洞窟の光へなめらかに置き換える（毎フレーム、昼夜の光を決めたあとに呼ぶ）
   * @returns {boolean} 光を書き換えたか
   */
  updateLight(inside, deltaSeconds, { hemi, sun, hero, exposure }) {
    const step = deltaSeconds * FADE_PER_SECOND;
    this.light = inside ? Math.min(1, this.light + step) : Math.max(0, this.light - step);
    const t = this.light;
    if (t <= 0) return false;
    const mix = (from, hex) => Color3.Lerp(from, Color3.FromHexString(hex), t);
    const { scene } = this;
    hemi.intensity += (LIGHT.hemi - hemi.intensity) * t;
    hemi.diffuse = mix(hemi.diffuse, LIGHT.diffuse);
    hemi.groundColor = mix(hemi.groundColor, LIGHT.ground);
    sun.intensity *= 1 - t;
    scene.ambientColor = Color3.Lerp(scene.ambientColor, new Color3(...LIGHT.ambient), t);
    const sky = mix(new Color3(scene.clearColor.r, scene.clearColor.g, scene.clearColor.b), LIGHT.fog);
    scene.clearColor = new Color4(sky.r, sky.g, sky.b, 1);
    if (scene.fogMode) scene.fogColor = sky.clone();
    hero?.setFloat?.('uExposure', exposure + (LIGHT.hero - exposure) * t);
    return true;
  }
}
