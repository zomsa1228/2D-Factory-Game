/**
 * railModels.js
 * 線路（隣の線路に合わせて形が変わる）、貨物駅、貨物プラットフォーム、機関車、貨車のモデル。
 * 線路は大量に敷かれるので thin instance でまとめて描く。
 * 規格: 設備のルートは占有範囲の中心・地面。正面は -Z。車両は root.rotation.y = heading + π。
 */
import { ModelKit } from './modelKit.js';
import { PALETTE } from './models.js';
import { buildContainerModel } from './storageModels.js';
import { buildSiteModel } from './siteModels.js';
import LOGI_VEHICLES from '../../assets/vehicles/logiVehicleData.js';
import { RAIL_DIRS, railConnected, railSlope } from '../world/railSlope.js';
import { buildRailCurves, curvePoint, CURVE_RADIUS } from '../world/railCurves.js';

const { TransformNode, MeshBuilder, StandardMaterial, Color3, Matrix, Quaternion, Vector3 } = BABYLON;

/** 中心から1方向（-Z 側の辺）へ伸びる「半分の線路」。向きを回して組み合わせる */
function buildHalfRail(scene) {
  const kit = new ModelKit(scene, 'rail_half');
  kit.box('#6a5a48', 0.34, 0.05, 0.5, 0, 0, -0.25); // バラスト（砂利）
  for (const z of [-0.12, -0.38]) kit.box('#4a3a2c', 0.86, 0.06, 0.12, 0, 0.04, z); // 枕木
  for (const x of [-0.22, 0.22]) kit.box(PALETTE.steel, 0.06, 0.08, 0.5, x, 0.1, -0.25); // レール
  return kit.build(null);
}

/** 電化線路の架線（中心から -Z 側へ半分）。レールの上の高さ2.1に張る */
function buildHalfCatenary(scene, height = 2.1) {
  const kit = new ModelKit(scene, 'rail_catenary');
  kit.box('#2a2c2e', 0.03, 0.03, 0.5, 0, height, -0.25); // 架線
  kit.box('#2a2c2e', 0.02, 0.02, 0.5, 0, height + 0.22, -0.25); // 吊り線
  return kit.build(null);
}

/** 架線柱（線路の横に立つ柱と腕） */
function buildCatenaryPole(scene, height = 2.1) {
  // 架線の高さ height に合わせて柱と腕を伸ばす（幅2の線路は車両が高いので 3.35。2026-12-05）
  const top = height + 0.4;
  const kit = new ModelKit(scene, 'rail_catenary_pole');
  kit.box(PALETTE.steel, 0.1, top, 0.1, 0.62, 0, 0);
  kit.box(PALETTE.steel, 0.72, 0.06, 0.06, 0.28, height + 0.28, 0);
  kit.box(PALETTE.steel, 0.02, 0.22, 0.02, 0, height + 0.06, 0);
  kit.box(PALETTE.yellow, 0.12, 0.12, 0.12, 0.62, top, 0);
  return kit.build(null);
}

function buildRailHub(scene) {
  const kit = new ModelKit(scene, 'rail_hub');
  kit.box('#6a5a48', 0.62, 0.05, 0.62, 0, 0, 0);
  kit.box('#4a3a2c', 0.86, 0.06, 0.12, 0, 0.04, 0);
  return kit.build(null);
}

/** トラック用の道の「半分」: アスファルトに白い縁線と黄色の中央破線 */
function buildHalfRoad(scene) {
  const kit = new ModelKit(scene, 'road_half');
  kit.box('#3a3d40', 0.9, 0.06, 0.5, 0, 0, -0.25);
  for (const x of [-0.42, 0.42]) kit.box('#c9c4b6', 0.025, 0.012, 0.5, x, 0.06, -0.25); // 縁線
  kit.box(PALETTE.yellow, 0.03, 0.012, 0.18, 0, 0.06, -0.32); // 中央の破線
  kit.box(PALETTE.yellow, 0.03, 0.012, 0.12, 0, 0.06, -0.06);
  for (const x of [-0.475, 0.475]) kit.box(PALETTE.frame, 0.05, 0.08, 0.5, x, 0, -0.25); // 縁石
  return kit.build(null);
}

function buildRoadHub(scene) {
  const kit = new ModelKit(scene, 'road_hub');
  kit.box('#3a3d40', 0.9, 0.061, 0.9, 0, 0, 0);
  return kit.build(null);
}

/** 線路をまとめて描く（トラック用の道も同じ仕組みで描く） */
export class RailRenderer {
  constructor(scene, options = {}) {
    this.scene = scene;
    this.dirty = true;
    this.typeId = options.typeId ?? 'rail';
    /** 1区画の大きさ（トラック用の道は2×2） */
    this.tile = options.tile ?? 1;
    this.half = (options.half ?? buildHalfRail)(scene);
    this.hub = (options.hub ?? buildRailHub)(scene);
    const rail = (options.typeId ?? 'rail') === 'rail';
    /** 電化線路の種類（架線を張る）と、線路一体型の駅の線路の持ち方（幅1は trackCells、幅2は trackBlocks） */
    this.electricType = options.electricType ?? (rail ? 'electric_rail' : null);
    this.trackKey = options.trackKey ?? (rail ? 'trackCells' : null);
    const electric = Boolean(this.electricType);
    const wireHeight = options.wireHeight ?? 2.1;
    this.wire = electric ? buildHalfCatenary(scene, wireHeight) : null;
    this.pole = electric ? buildCatenaryPole(scene, wireHeight) : null;
    for (const mesh of [this.half, this.hub, this.wire, this.pole].filter(Boolean)) {
      mesh.isPickable = false;
      mesh.receiveShadows = true;
      mesh.thinInstanceSetBuffer('matrix', new Float32Array(16), 16, false);
      mesh.thinInstanceCount = 0;
      mesh.isVisible = false;
    }
  }

  markDirty() {
    this.dirty = true;
  }

  rebuild(buildings) {
    if (!this.dirty) return;
    this.dirty = false;
    /** "x,z" → 線路の高さ */
    const cells = new Map();
    const list = [];
    /** ふつうの線路のセル（ターミナルの線路はカーブにしない） */
    const plain = new Set();
    /** 電化線路のセル（架線を張る） */
    const electric = new Set();
    for (const building of buildings) {
      // 電化線路（2026-12-03）はふつうの線路と同じに描き、上に架線を張る
      if (this.electricType && building.typeId === this.electricType) {
        cells.set(`${building.x},${building.z}`, building.y ?? 0);
        plain.add(`${building.x},${building.z}`);
        electric.add(`${building.x},${building.z}`);
        list.push(building);
        continue;
      }
      if (building.typeId !== this.typeId) {
        // 線路一体型のターミナルの線路（2026-12-03）: ふつうの線路と同じように描き、隣の線路ともつなげる
        if (this.trackKey && building[this.trackKey]) {
          for (const cell of building[this.trackKey]) {
            cells.set(`${cell.x},${cell.z}`, building.y ?? 0);
            list.push({ x: cell.x, z: cell.z, y: building.y ?? 0, rotation: building.rotation });
          }
        }
        continue;
      }
      cells.set(`${building.x},${building.z}`, building.y ?? 0);
      plain.add(`${building.x},${building.z}`);
      list.push(building);
    }
    const levelAt = (x, z) => cells.get(`${x},${z}`);
    // 4×4のカーブ（railCurves.js。列車の動きも rail.js で同じカーブを使う）
    const curves = this.typeId === 'rail' && this.tile === 1
      ? buildRailCurves(list.map((rail) => ({ x: rail.x, z: rail.z })), {
        levelAt,
        eligible: (x, z) => plain.has(`${x},${z}`),
        connected: (ax, az, bx, bz) => railConnected(levelAt, ax, az, bx, bz, 1),
      })
      : new Map();
    const halves = [];
    const hubs = [];
    // 方向: 0 = -Z, 1 = -X, 2 = +Z, 3 = +X（設備の回転と同じ規格）
    const t = this.tile;
    const scale = new Vector3(t, 1, t);
    // 斜面: 区画の半分（水平 t/2）で 0.5 段上がる。長さを伸ばして傾ける
    const slopePitch = Math.atan2(1, t);
    const slopeScale = new Vector3(t, 1, t * (Math.hypot(t / 2, 0.5) / (t / 2)));
    const wires = [];
    const poles = [];
    const drawn = new Set();
    for (const curve of curves.values()) {
      if (drawn.has(curve)) continue;
      drawn.add(curve);
      // カーブの7マスがすべて電化線路なら、カーブにも架線を張る
      const wired = [...curves].filter(([, c]) => c === curve).every(([k]) => electric.has(k));
      // 円弧を短い直線に分けて、半分の線路を伸ばして並べる
      const steps = 14;
      const total = CURVE_RADIUS * 2;
      for (let i = 0; i < steps; i += 1) {
        const p = curvePoint(curve, (total * i) / steps);
        const q = curvePoint(curve, (total * (i + 1)) / steps);
        const dx = p.x - q.x;
        const dz = p.z - q.z;
        const length = Math.hypot(dx, dz);
        const m = Matrix.Compose(new Vector3(1, 1, (length / 0.5) * 1.04), Quaternion.RotationYawPitchRoll(Math.atan2(-dx, -dz), 0, 0), new Vector3(q.x, curve.y, q.z));
        halves.push(m);
        if (wired) {
          wires.push(m);
          if (i % 5 === 0) poles.push(Matrix.Compose(new Vector3(1, 1, 1), Quaternion.RotationYawPitchRoll(Math.atan2(-dx, -dz), 0, 0), new Vector3(q.x, curve.y, q.z)));
        }
      }
    }
    for (const rail of list) {
      if (curves.has(`${rail.x},${rail.z}`)) continue;
      const y = rail.y ?? 0;
      const slope = railSlope(levelAt, rail.x, rail.z, t);
      const center = new Vector3(rail.x + t / 2, y + (slope >= 0 ? 0.5 : 0), rail.z + t / 2);
      const wired = electric.has(`${rail.x},${rail.z}`);
      if (slope >= 0) {
        // 斜面はまっすぐ: 上る向き（上り）と反対（下り）の半分を傾けて描く
        const up = Matrix.Compose(slopeScale, Quaternion.RotationYawPitchRoll((slope * Math.PI) / 2, slopePitch, 0), center);
        const down = Matrix.Compose(slopeScale, Quaternion.RotationYawPitchRoll((((slope + 2) % 4) * Math.PI) / 2, -slopePitch, 0), center);
        halves.push(up, down);
        if (wired) wires.push(up, down);
        continue;
      }
      let connected = RAIL_DIRS.map(([dx, dz]) => railConnected(levelAt, rail.x, rail.z, rail.x + dx * t, rail.z + dz * t, t));
      // つながりが1方向以下なら、置いた向きの直線として描く
      if (connected.filter(Boolean).length <= 1) {
        const axis = rail.rotation % 2;
        connected = connected.map((value, index) => value || index % 2 === axis);
      }
      connected.forEach((on, index) => {
        if (!on) return;
        const m = Matrix.Compose(scale, Quaternion.RotationYawPitchRoll((index * Math.PI) / 2, 0, 0), center);
        halves.push(m);
        if (wired) wires.push(m);
      });
      // 架線柱は3マスおき（まっすぐな所だけ。線路の向きに合わせて横に立てる）
      const alongX = connected[1] || connected[3];
      const alongZ = connected[0] || connected[2];
      const mod3 = (v) => ((v % 3) + 3) % 3;
      if (wired && alongX !== alongZ && mod3((alongX ? rail.x : rail.z) / t) === 0) {
        poles.push(Matrix.Compose(new Vector3(t, 1, 1), Quaternion.RotationYawPitchRoll(alongX ? Math.PI / 2 : 0, 0, 0), center));
      }
      hubs.push(Matrix.Compose(scale, Quaternion.Identity(), center));
    }
    fill(this.half, halves);
    fill(this.hub, hubs);
    if (this.wire) fill(this.wire, wires);
    if (this.pole) fill(this.pole, poles);
  }
}

function fill(mesh, matrices) {
  const buffer = new Float32Array(Math.max(1, matrices.length) * 16);
  matrices.forEach((matrix, index) => matrix.copyToArray(buffer, index * 16));
  mesh.thinInstanceSetBuffer('matrix', buffer, 16, false);
  mesh.thinInstanceCount = matrices.length;
  mesh.isVisible = matrices.length > 0;
  mesh.thinInstanceRefreshBoundingInfo(false);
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

function glowBox(scene, material, w, h, d, x, y, z, parent) {
  const mesh = MeshBuilder.CreateBox('glow', { width: w, height: h, depth: d }, scene);
  mesh.material = material;
  mesh.position.set(x, y + h / 2, z);
  mesh.parent = parent;
  mesh.metadata = { noShadow: true };
  return mesh;
}

/** 貨物駅（2×4）。ホームと屋根、駅名の表示板 */
export function buildStationModel(scene) {
  const root = new TransformNode('station_root', scene);
  const kit = new ModelKit(scene, 'station');
  kit.chamferBox(PALETTE.concreteDark, 1.96, 0.3, 3.96, 0.12, 0, 0, 0);
  kit.box(PALETTE.concrete, 1.9, 0.06, 3.9, 0, 0.3, 0);
  kit.hazardStripe(3.8, 0.04, 0.1, -0.92, 0.36, 0, 'z', 12);
  // 柱と屋根
  for (const z of [-1.6, 0, 1.6]) kit.box(PALETTE.frame, 0.14, 1.9, 0.14, 0.6, 0.36, z);
  kit.box(PALETTE.panel, 1.7, 0.12, 3.9, 0.1, 2.2, 0);
  kit.box(PALETTE.frame, 1.74, 0.08, 3.94, 0.1, 2.14, 0);
  kit.box(PALETTE.orange, 0.06, 0.16, 3.94, -0.78, 2.12, 0);
  // 駅舎（奥側）
  kit.chamferBox(PALETTE.panel, 0.7, 1.2, 1.4, 0.12, 0.5, 0.36, 0.8);
  kit.vent(PALETTE.rubber, 0.5, 0.4, 0.14, 0.9, 0.09, 3);
  // 表示板
  kit.box(PALETTE.frame, 0.1, 0.5, 1.2, -0.2, 1.64, 0); // 2026-12-17: 支えが無く宙に浮いていた → 屋根から吊る
  kit.build(root);
  const sign = glow(scene, 'station_sign', '#63e3d1');
  glowBox(scene, sign, 0.02, 0.08, 1.0, -0.26, 1.84, 0, root);
  return { root };
}

/** トラック用の道 */
export function createRoadRenderer(scene) {
  // 道が一体になったターミナル（roadBlocks、2026-12-05）の中の道も、ふつうの道と同じに描いて隣の道とつなげる
  return new RailRenderer(scene, { typeId: 'truck_route', half: buildHalfRoad, hub: buildRoadHub, tile: 2, trackKey: 'roadBlocks' });
}

/** トラックターミナル（2×3）。プラットフォームと同じ台に、屋根付きの荷さばき場と青緑の標識 */
export function buildTerminalModel(scene) {
  // 2026-12-05: トラックターミナルはコンテナではなく荷物置き場。木箱の山を埋まり具合に応じて見せる
  const model = buildPlatformModel(scene, { crane: false, crates: true });
  const kit = new ModelKit(scene, 'terminal');
  for (const z of [-1.35, 1.35]) kit.box(PALETTE.frame, 0.12, 1.9, 0.12, 0.85, 0.36, z);
  kit.box(PALETTE.panel, 1.9, 0.1, 2.96, 0, 2.26, 0);
  kit.box(PALETTE.orange, 1.94, 0.12, 0.06, 0, 2.2, -1.48);
  kit.box(PALETTE.orange, 1.94, 0.12, 0.06, 0, 2.2, 1.48);
  kit.hazardStripe(2.9, 0.12, 0.06, -0.95, 2.2, 0, 'z', 10);
  kit.chamferBox(PALETTE.panel, 0.5, 1.0, 0.7, 0.1, 0.65, 0.36, 1.05);
  kit.box('#2a3440', 0.04, 0.3, 0.5, 0.39, 0.9, 1.05);
  kit.build(model.root);
  const sign = glow(scene, 'terminal_sign', '#63e3d1');
  glowBox(scene, sign, 0.02, 0.12, 0.9, -0.97, 2.08, 0, model.root); // 2026-12-17: 屋根の縁から 18cm 下に浮いていた
  return model;
}

/** 貨物プラットフォーム（2×3）。コンテナを2個置ける台とクレーン */
export function buildPlatformModel(scene, options = {}) {
  const root = new TransformNode('platform_root', scene);
  const kit = new ModelKit(scene, 'platform');
  kit.chamferBox(PALETTE.concreteDark, 1.96, 0.36, 2.96, 0.12, 0, 0, 0);
  kit.box(PALETTE.frameLight, 1.8, 0.04, 2.8, 0, 0.36, 0);
  kit.hazardStripe(2.8, 0.04, 0.1, -0.92, 0.4, 0, 'z', 10);
  // 門型クレーン
  if (options.crane !== false) for (const z of [-1.35, 1.35]) {
    kit.box(PALETTE.yellow, 0.14, 2.1, 0.14, 0.85, 0.36, z);
    kit.box(PALETTE.yellow, 0.14, 2.1, 0.14, -0.85, 0.36, z);
  }
  if (options.crane !== false) {
    kit.box(PALETTE.yellow, 1.84, 0.16, 0.16, 0, 2.46, -1.35);
    kit.box(PALETTE.yellow, 1.84, 0.16, 0.16, 0, 2.46, 1.35);
    kit.box(PALETTE.frame, 0.5, 0.3, 2.9, -0.4, 2.16, 0);
  }
  kit.build(root);
  if (options.crates) {
    const crateKit = new ModelKit(scene, 'terminal_crate');
    crateKit.chamferBox('#8a6a44', 0.5, 0.4, 0.5, 0.04, 0, 0, 0);
    crateKit.box('#5a4430', 0.52, 0.05, 0.52, 0, 0.18, 0);
    const proto = crateKit.build(null);
    proto.setEnabled(false);
    const crates = [];
    for (const [x, y, z] of [[0.2, 0, -0.9], [0.2, 0, -0.3], [0.2, 0, 0.3], [0.2, 0, 0.9], [-0.35, 0, -0.6], [-0.35, 0, 0.6], [0.2, 0.41, -0.6], [0.2, 0.41, 0.6]]) {
      const crate = proto.clone('crate', root);
      crate.position.set(x, 0.4 + y, z);
      crate.setEnabled(false);
      crates.push(crate);
    }
    return {
      root,
      animate(dt, state) {
        const fill = state.fillRatio ?? 0;
        const shown = fill > 0 ? Math.max(1, Math.ceil(fill * crates.length)) : 0;
        crates.forEach((crate, index) => crate.setEnabled(index < shown));
      },
    };
  }
  const slots = [];
  for (const z of [-0.72, 0.72]) {
    const container = buildContainerModel(scene);
    container.root.parent = root;
    container.root.position.set(0.2, 0.4, z);
    container.root.rotation.y = Math.PI / 2;
    container.root.scaling.set(1, 1, 0.9);
    container.root.setEnabled(false);
    slots.push(container);
  }
  return {
    root,
    animate(dt, state) {
      slots.forEach((slot, index) => {
        const filled = Boolean(state.slots?.[index]);
        slot.root.setEnabled(filled);
      });
    },
  };
}

/** 機関車（長さ約2） */
export function buildLocomotiveModel(scene) {
  const root = new TransformNode('loco_root', scene);
  const kit = new ModelKit(scene, 'loco');
  kit.box(PALETTE.frame, 0.9, 0.24, 1.9, 0, 0.16, 0);
  for (const z of [-0.6, 0.6]) for (const x of [-0.36, 0.36]) kit.pipe(PALETTE.rubber, 0.1, 0.32, x, 0.16, z, 'x', { tessellation: 8 });
  kit.chamferBox(PALETTE.orange, 0.86, 0.7, 1.2, 0.14, 0, 0.4, 0.3);
  kit.chamferBox(PALETTE.panel, 0.9, 0.95, 0.6, 0.12, 0, 0.4, -0.55);
  kit.box('#2a3440', 0.8, 0.26, 0.04, 0, 0.98, -0.86);
  kit.box(PALETTE.frame, 0.92, 0.08, 0.64, 0, 1.35, -0.55);
  kit.hazardStripe(0.9, 0.12, 0.05, 0, 0.42, -0.88, 'x', 6);
  kit.cylinder(PALETTE.steel, 0.3, 0.16, 0.14, 0.2, 1.1, 0.5, { tessellation: 6 });
  kit.vent(PALETTE.rubber, 0.6, 0.4, 0, 0.6, 0.91, 3);
  kit.build(root);
  const light = glow(scene, 'loco_light', '#fff2c4');
  glowBox(scene, light, 0.5, 0.08, 0.02, 0, 0.62, -0.87, root);
  return { root };
}

/** 貨車（コンテナ1個用のフラットカー） */
export function buildWagonModel(scene) {
  const root = new TransformNode('wagon_root', scene);
  const kit = new ModelKit(scene, 'wagon');
  kit.box(PALETTE.frame, 0.86, 0.14, 1.9, 0, 0.2, 0);
  kit.box(PALETTE.frameLight, 0.9, 0.06, 1.94, 0, 0.34, 0);
  for (const z of [-0.6, 0.6]) for (const x of [-0.36, 0.36]) kit.pipe(PALETTE.rubber, 0.1, 0.32, x, 0.16, z, 'x', { tessellation: 8 });
  for (const z of [-0.95, 0.95]) kit.box(PALETTE.yellow, 0.9, 0.08, 0.05, 0, 0.38, z);
  kit.box(PALETTE.steel, 0.12, 0.08, 0.2, 0, 0.2, -1.04);
  kit.build(root);
  const container = buildContainerModel(scene);
  container.root.parent = root;
  container.root.position.set(0, 0.4, 0);
  container.root.scaling.set(0.92, 1, 0.98);
  container.root.setEnabled(false);
  return {
    root,
    animate(dt, state) {
      container.root.setEnabled(Boolean(state.cargo));
    },
  };
}

/** 旅客駅（2×4）。低いホームに屋根・ベンチ・発光する案内板。奥の端に燃料置き場のタンク（2026-12-03） */
export function buildPassengerStationModel(scene) {
  const root = new TransformNode('pstation_root', scene);
  const kit = new ModelKit(scene, 'pstation');
  kit.chamferBox(PALETTE.concreteDark, 1.96, 0.36, 3.96, 0.12, 0, 0, 0);
  kit.box(PALETTE.panel, 1.9, 0.06, 3.9, 0, 0.36, 0);
  // ホームの縁（線路側 = -X の点字ブロック風の黄色帯）
  kit.box(PALETTE.yellow, 0.14, 0.03, 3.86, -0.86, 0.42, 0);
  kit.hazardStripe(3.8, 0.06, 0.04, -0.96, 0.3, 0, 'z', 14);
  // 片持ちの屋根（柱は奥側）
  for (const z of [-1.5, -0.3, 0.9]) {
    kit.box(PALETTE.frame, 0.12, 1.86, 0.12, 0.7, 0.42, z);
    kit.box(PALETTE.frame, 1.3, 0.08, 0.1, 0.1, 2.2, z, { rz: 0.08 });
  }
  kit.box(PALETTE.panelShade, 1.6, 0.08, 3.4, 0.1, 2.28, -0.3);
  kit.box(PALETTE.orange, 0.06, 0.14, 3.44, -0.72, 2.24, -0.3);
  // ベンチ
  for (const z of [-1.0, 0.3]) {
    kit.box(PALETTE.frameLight, 0.36, 0.06, 0.8, 0.45, 0.66, z);
    kit.box(PALETTE.frameLight, 0.06, 0.3, 0.8, 0.62, 0.72, z);
    for (const dz of [-0.32, 0.32]) kit.box(PALETTE.frame, 0.3, 0.24, 0.05, 0.45, 0.42, z + dz);
  }
  // 案内板の支柱
  kit.box(PALETTE.frame, 0.08, 1.2, 0.08, -0.3, 0.42, -0.3);
  kit.box(PALETTE.frame, 0.12, 0.34, 1.0, -0.3, 1.62, -0.3);
  // 燃料置き場（奥の端、黄黒のタンク）
  kit.cylinder(PALETTE.yellow, 0.8, 0.62, 0.62, 0.35, 0.42, 1.55, { tessellation: 10 });
  kit.hazardStripe(0.64, 0.1, 0.04, 0.35, 0.9, 1.24, 'x', 4);
  kit.cylinder(PALETTE.steel, 0.12, 0.2, 0.2, 0.35, 1.22, 1.55, { tessellation: 8 });
  kit.pipe(PALETTE.frame, 0.6, 0.08, -0.1, 0.6, 1.55, 'x');
  kit.build(root);
  const sign = glow(scene, 'pstation_sign', '#63e3d1');
  glowBox(scene, sign, 0.02, 0.18, 0.86, -0.37, 1.7, -0.3, root);
  glowBox(scene, sign, 0.02, 0.18, 0.86, -0.23, 1.7, -0.3, root);
  const lamp = glow(scene, 'pstation_lamp', '#fff2c4');
  glowBox(scene, lamp, 0.06, 0.03, 3.2, -0.62, 2.25, -0.3, root); // 2026-12-17: 屋根の下に浮いていた
  return { root };
}

/** 旅客列車の先頭車（流線形の運転台。長さ約2） */
export function buildPassengerLocoModel(scene) {
  const root = new TransformNode('ploco_root', scene);
  const kit = new ModelKit(scene, 'ploco');
  kit.box(PALETTE.frame, 0.86, 0.18, 1.9, 0, 0.16, 0);
  for (const z of [-0.6, 0.6]) for (const x of [-0.36, 0.36]) kit.pipe(PALETTE.rubber, 0.1, 0.32, x, 0.16, z, 'x', { tessellation: 8 });
  // 車体（白）と窓帯（濃い色）、裾の橙の帯
  kit.chamferBox(PALETTE.panel, 0.9, 0.9, 1.5, 0.16, 0, 0.34, 0.2);
  kit.box(PALETTE.orange, 0.92, 0.1, 1.5, 0, 0.4, 0.2);
  kit.box(PALETTE.visor, 0.92, 0.24, 1.2, 0, 0.82, 0.32);
  // 斜めに傾いた運転台の鼻（前 = -Z）
  kit.chamferBox(PALETTE.panel, 0.86, 0.5, 0.42, 0.14, 0, 0.34, -0.72);
  kit.box(PALETTE.panel, 0.84, 0.08, 0.5, 0, 0.84, -0.66, { rx: -0.55 });
  kit.box(PALETTE.visor, 0.7, 0.3, 0.04, 0, 0.86, -0.5, { rx: -0.55 });
  kit.hazardStripe(0.86, 0.1, 0.04, 0, 0.36, -0.94, 'x', 6);
  // 屋根の機器（燃料で走るエンジンの排気・ラジエーター）
  kit.box(PALETTE.frameLight, 0.6, 0.06, 1.3, 0, 1.24, 0.25);
  // 2026-12-17: 屋根の上に薄い板が宙に浮いていた（vent は壁用）→ 屋根に乗ったラジエーターの箱
  kit.box(PALETTE.rubber, 0.5, 0.1, 0.3, 0, 1.3, 0.75);
  for (const dz of [-0.1, 0, 0.1]) kit.box(PALETTE.frameLight, 0.5, 0.02, 0.03, 0, 1.4, 0.75 + dz);
  kit.cylinder(PALETTE.steel, 0.2, 0.12, 0.1, 0.24, 1.3, 0.6, { tessellation: 6 });
  kit.build(root);
  const light = glow(scene, 'ploco_light', '#fff2c4');
  glowBox(scene, light, 0.16, 0.06, 0.02, -0.26, 0.6, -0.94, root); // 2026-12-17: 鼻先から 1cm 浮いていた
  glowBox(scene, light, 0.16, 0.06, 0.02, 0.26, 0.6, -0.94, root);
  const sign = glow(scene, 'ploco_sign', '#63e3d1');
  glowBox(scene, sign, 0.4, 0.06, 0.02, 0, 1.06, -0.55, root);
  return { root };
}

/** 客車（窓が並ぶ。夜は窓が光る） */
export function buildCoachModel(scene) {
  const root = new TransformNode('coach_root', scene);
  const kit = new ModelKit(scene, 'coach');
  kit.box(PALETTE.frame, 0.86, 0.18, 1.94, 0, 0.16, 0);
  for (const z of [-0.6, 0.6]) for (const x of [-0.36, 0.36]) kit.pipe(PALETTE.rubber, 0.1, 0.32, x, 0.16, z, 'x', { tessellation: 8 });
  kit.chamferBox(PALETTE.panel, 0.9, 0.9, 1.9, 0.14, 0, 0.34, 0);
  kit.box(PALETTE.orange, 0.92, 0.1, 1.9, 0, 0.4, 0);
  // 扉（両側の中央）
  for (const sx of [-0.455, 0.455]) kit.box(PALETTE.panelShade, 0.02, 0.62, 0.34, sx, 0.52, 0);
  kit.box(PALETTE.frameLight, 0.7, 0.06, 1.8, 0, 1.24, 0);
  kit.box(PALETTE.steel, 0.12, 0.08, 0.2, 0, 0.2, -1.04);
  kit.build(root);
  const windows = glow(scene, 'coach_window', '#ffe2a6');
  for (const sx of [-0.456, 0.456]) for (const z of [-0.62, 0.62]) glowBox(scene, windows, 0.02, 0.22, 0.5, sx, 0.82, z, root);
  return { root };
}

/**
 * 貨物ターミナル（3×6、線路一体型。2026-12-03）。西の1列（x -1.5〜-0.5）は線路（RailRenderer が描く）。
 * 中央〜東は荷さばきのホームでコンテナ置き場2つ、線路をまたぐ門型クレーン、東の端はコンテナトラックの停車枠（白い斜線）
 */
export function buildFreightTerminalModel(scene) {
  const root = new TransformNode('fterm_root', scene);
  const kit = new ModelKit(scene, 'fterm');
  // ホーム（線路の東）
  kit.chamferBox(PALETTE.concreteDark, 2.0, 0.42, 5.96, 0.12, 0.5, 0, 0);
  kit.box(PALETTE.frameLight, 1.9, 0.04, 5.86, 0.5, 0.42, 0);
  kit.hazardStripe(5.8, 0.04, 0.1, -0.42, 0.46, 0, 'z', 16);
  // 線路の下の土台（線路のバラストより少し下）
  kit.box(PALETTE.concrete, 1.0, 0.02, 5.96, -1.0, 0, 0);
  // 門型クレーン2基（線路からホームまでまたぐ）
  for (const z of [-1.7, 1.7]) {
    for (const x of [-1.4, 1.4]) kit.box(PALETTE.yellow, 0.14, 2.3, 0.14, x, 0, z);
    kit.box(PALETTE.yellow, 3.0, 0.18, 0.18, 0, 2.3, z);
    kit.box(PALETTE.frame, 0.5, 0.3, 0.5, -0.2, 2.0, z);
    kit.box(PALETTE.steel, 0.04, 0.5, 0.04, -0.2, 1.5, z);
  }
  // 東の端: コンテナトラックの停車枠を示す黄色い車止め
  for (const z of [-2.6, 2.6]) kit.box(PALETTE.yellow, 0.1, 0.3, 0.3, 1.45, 0.42, z);
  // 管理小屋と表示板
  kit.chamferBox(PALETTE.panel, 0.7, 0.9, 0.9, 0.1, 1.0, 0.46, 0);
  kit.box('#2a3440', 0.04, 0.26, 0.6, 0.63, 0.86, 0);
  kit.build(root);
  const sign = glow(scene, 'fterm_sign', '#63e3d1');
  glowBox(scene, sign, 0.02, 0.12, 0.7, 0.64, 1.2, 0, root); // 2026-12-17: 小屋の壁から 2cm 浮いていた
  const slots = [];
  for (const z of [-1.5, 1.5]) {
    const container = buildContainerModel(scene);
    container.root.parent = root;
    container.root.position.set(0.3, 0.46, z);
    container.root.scaling.set(1, 1, 1.1);
    container.root.setEnabled(false);
    slots.push(container);
  }
  return {
    root,
    animate(dt, state) {
      slots.forEach((slot, index) => slot.root.setEnabled(Boolean(state.slots?.[index])));
    },
  };
}

/** 旅客ターミナル（3×6、線路一体型）。西の1列は線路。ホームに屋根・ベンチ・案内板、北の端に燃料置き場 */
export function buildPassengerTerminalModel(scene) {
  const root = new TransformNode('pterm_root', scene);
  const kit = new ModelKit(scene, 'pterm');
  kit.chamferBox(PALETTE.concreteDark, 2.0, 0.42, 5.96, 0.12, 0.5, 0, 0);
  kit.box(PALETTE.panel, 1.9, 0.06, 5.86, 0.5, 0.42, 0);
  kit.box(PALETTE.yellow, 0.14, 0.03, 5.8, -0.36, 0.48, 0);
  kit.hazardStripe(5.8, 0.06, 0.04, -0.48, 0.34, 0, 'z', 18);
  kit.box(PALETTE.concrete, 1.0, 0.02, 5.96, -1.0, 0, 0);
  for (const z of [-2.2, -0.7, 0.8]) {
    kit.box(PALETTE.frame, 0.12, 1.86, 0.12, 1.2, 0.48, z);
    kit.box(PALETTE.frame, 1.7, 0.08, 0.1, 0.45, 2.28, z, { rz: 0.08 });
  }
  kit.box(PALETTE.panelShade, 2.0, 0.08, 4.4, 0.4, 2.36, -0.7);
  kit.box(PALETTE.orange, 0.06, 0.14, 4.44, -0.6, 2.32, -0.7);
  for (const z of [-1.6, 0.0]) {
    kit.box(PALETTE.frameLight, 0.36, 0.06, 0.9, 0.95, 0.72, z);
    kit.box(PALETTE.frameLight, 0.06, 0.3, 0.9, 1.12, 0.78, z);
    for (const dz of [-0.36, 0.36]) kit.box(PALETTE.frame, 0.3, 0.24, 0.05, 0.95, 0.48, z + dz);
  }
  kit.box(PALETTE.frame, 0.08, 1.2, 0.08, 0.2, 0.48, -0.7);
  kit.box(PALETTE.frame, 0.12, 0.34, 1.0, 0.2, 1.68, -0.7);
  // 燃料置き場（北の端、黄黒のタンク）
  kit.cylinder(PALETTE.yellow, 0.8, 0.62, 0.62, 0.8, 0.48, 2.35, { tessellation: 10 });
  kit.hazardStripe(0.64, 0.1, 0.04, 0.8, 0.96, 2.04, 'x', 4);
  kit.cylinder(PALETTE.steel, 0.12, 0.2, 0.2, 0.8, 1.28, 2.35, { tessellation: 8 });
  kit.build(root);
  const sign = glow(scene, 'pterm_sign', '#63e3d1');
  glowBox(scene, sign, 0.02, 0.18, 0.86, 0.13, 1.76, -0.7, root);
  glowBox(scene, sign, 0.02, 0.18, 0.86, 0.27, 1.76, -0.7, root);
  const lamp = glow(scene, 'pterm_lamp', '#fff2c4');
  glowBox(scene, lamp, 0.06, 0.03, 4.0, -0.5, 2.33, -0.7, root); // 2026-12-17: 屋根の下に浮いていた
  return { root };
}


/* ---------------- 幅2の鉄道（2026-12-05） ---------------- */

/**
 * 幅2の線路が一体になった駅（4×8）。ローカルの西2列（x -2〜0）が線路（RailRenderer が描く）、東2列がホーム。
 * 旧ターミナル（3×6、線路1列）のモデルを東へずらし、長さを8に伸ばして使う
 */
function wideStation(base, name) {
  return (scene) => {
    const root = new TransformNode(`${name}_root`, scene);
    const inner = base(scene);
    inner.root.parent = root;
    inner.root.position.x = 0.5;
    inner.root.scaling.z = 8 / 6;
    // 線路の下の土台と、奥の端の燃料口（黄黒の柱）
    const kit = new ModelKit(scene, name);
    kit.box(PALETTE.concrete, 2.0, 0.02, 7.96, -1.0, 0, 0);
    kit.box(PALETTE.yellow, 0.5, 1.2, 0.5, 1.3, 0.42, 3.5);
    kit.hazardStripe(0.52, 0.1, 0.04, 1.3, 1.3, 3.24, 'x', 4);
    kit.build(root);
    return { root, animate: inner.animate };
  };
}

const WIDE = 2;

/** 台車（車輪4組）。長さ4の車両の下回り */
function wideUnderframe(kit, color = PALETTE.frame) {
  kit.box(color, 1.76, 0.3, 3.86, 0, 0.3, 0);
  for (const z of [-1.3, -0.8, 0.8, 1.3]) for (const x of [-0.72, 0.72]) kit.pipe(PALETTE.rubber, 0.12, 0.6, x, 0.3, z, 'x', { tessellation: 10 });
  kit.box(PALETTE.steel, 0.24, 0.16, 0.3, 0, 0.36, -2.06);
  kit.box(PALETTE.steel, 0.24, 0.16, 0.3, 0, 0.36, 2.06);
}

/**
 * 現代のディーゼル機関車風の動力車（幅2・長さ4、2026-12-05 ユーザー「汽車じゃなくて現代のディーゼル風に」）。
 * 前（-Z）に短いノーズと箱形の運転台、後ろに長いボンネット（側面のグリル・屋根の冷却ファン・排気口）、
 * 両側の手すりつき通路、床下の燃料タンク
 */
function buildModernLocoModel(scene, name, colors) {
  const root = new TransformNode(`${name}_root`, scene);
  const kit = new ModelKit(scene, name);
  const body = colors.body;
  const accent = colors.accent;
  const glass = '#24303b';
  wideUnderframe(kit);
  // 床下の燃料タンクと前後の排障器
  kit.chamferBox('#2a2d31', 1.3, 0.3, 1.1, 0.12, 0, 0.18, 0);
  kit.box(PALETTE.frame, 1.7, 0.2, 0.12, 0, 0.38, -2.0);
  kit.box(PALETTE.frame, 1.7, 0.2, 0.12, 0, 0.38, 2.0);
  // 通路の床
  kit.box(PALETTE.frameLight, 1.84, 0.04, 3.9, 0, 0.6, 0);
  // 短いノーズ（運転台の前）
  kit.chamferBox(body, 1.5, 0.72, 0.42, 0.12, 0, 0.64, -1.72);
  kit.box(accent, 1.56, 0.16, 0.46, 0, 0.98, -1.72);
  // 運転台
  kit.chamferBox(body, 1.76, 1.55, 0.92, 0.1, 0, 0.64, -1.05);
  kit.box(accent, 1.82, 0.16, 0.96, 0, 0.98, -1.05);
  for (const x of [-0.4, 0.4]) kit.box(glass, 0.68, 0.42, 0.04, x, 1.62, -1.52);
  for (const x of [-0.885, 0.885]) kit.box(glass, 0.04, 0.38, 0.56, x, 1.62, -1.02);
  kit.box(PALETTE.frame, 1.84, 0.1, 1.0, 0, 2.19, -1.05);
  kit.cylinder(PALETTE.steel, 0.12, 0.08, 0.06, 0.4, 2.29, -1.2, { tessellation: 6 }); // 警笛
  // 長いボンネット
  kit.chamferBox(body, 1.36, 1.25, 2.5, 0.14, 0, 0.64, 0.68);
  kit.box(accent, 1.42, 0.16, 2.54, 0, 0.98, 0.68);
  for (const sx of [-1, 1]) {
    for (let i = 0; i < 4; i += 1) kit.box(PALETTE.rubber, 0.03, 0.05, 1.0, sx * 0.685, 1.2 + i * 0.13, 0.4);
    kit.box(PALETTE.frame, 0.03, 0.62, 0.04, sx * 0.685, 1.15, 1.2); // 点検扉の継ぎ目
  }
  kit.vent(PALETTE.rubber, 1.0, 0.7, 0, 1.0, 1.94, 5); // 後ろのラジエーター
  // 屋根: 排気口と冷却ファン2基
  kit.box('#1c1c1c', 0.2, 0.14, 0.3, 0, 1.89, -0.1);
  for (const z of [0.95, 1.5]) {
    kit.cylinder(PALETTE.steel, 0.04, 0.56, 0.56, 0, 1.89, z, { tessellation: 12 });
    kit.cylinder(PALETTE.rubber, 0.05, 0.48, 0.48, 0, 1.92, z, { tessellation: 12 });
  }
  // 手すり（両側の通路と前の端）
  for (const x of [-0.86, 0.86]) kit.railing(PALETTE.yellow, 2.5, x, 0.64, 0.68, 'z', 4);
  kit.railing(PALETTE.yellow, 1.5, 0, 0.64, -1.97, 'x', 3);
  // 前の黄黒の警戒帯
  kit.hazardStripe(1.5, 0.18, 0.04, 0, 0.66, -1.95, 'x', 8);
  kit.build(root);
  const light = glow(scene, `${name}_light`, '#fff2c4');
  for (const x of [-0.42, 0.42]) glowBox(scene, light, 0.18, 0.12, 0.02, x, 1.18, -1.94, root);
  glowBox(scene, light, 0.36, 0.08, 0.02, 0, 2.02, -1.52, root);
  return { root };
}

const LOCO_DRIVER_RADIUS = 0.39;
const LOCO_SMALL_RADIUS = 0.23;
const LOCO_CRANK = 0.16;

/**
 * 蒸気機関車（power 'steam'、仕様 #666「汽車・ディーゼル・電車で分ける」）。幅2・長さ4。
 * 前から煙室と煙突、ボイラー、両わきの水タンク、運転台。動輪3組は連結棒でつながり、走ると一緒に動く。
 * 形は tools/vehicle-models の自作モデル
 */
export function buildSteamLocoModel(scene) {
  const root = new TransformNode('steam_root', scene);
  buildSiteModel(scene, LOGI_VEHICLES, 'loco_body').parent = root;
  const wheels = [];
  const mount = (name, radius, spots) => {
    const proto = buildSiteModel(scene, LOGI_VEHICLES, name);
    for (const z of spots) for (const side of [-1, 1]) {
      const wheel = proto.clone(name, root);
      wheel.position.set(side * 0.72, radius, z);
      if (side < 0) wheel.rotation.y = Math.PI; // +X が外側のモデルなので、左は半回転（回す向きも逆）
      wheels.push({ wheel, radius, sign: side < 0 ? 1 : -1 });
    }
    proto.dispose();
  };
  mount('loco_driver', LOCO_DRIVER_RADIUS, [-0.58, 0.2, 0.98]);
  mount('loco_small', LOCO_SMALL_RADIUS, [-1.34, 1.6]);
  const rods = [-0.85, 0.85].map((x) => {
    const rod = buildSiteModel(scene, LOGI_VEHICLES, 'loco_rod');
    rod.parent = root;
    rod.position.x = x;
    return rod;
  });
  const light = glow(scene, 'steam_light', '#fff2c4');
  glowBox(scene, light, 0.13, 0.13, 0.02, 0, 2.015, -1.885, root);
  let distance = 0;
  const pose = () => {
    for (const { wheel, radius, sign } of wheels) wheel.rotation.x = (distance / radius) * sign;
    const angle = -distance / LOCO_DRIVER_RADIUS;
    for (const rod of rods) rod.position.set(rod.position.x, LOCO_DRIVER_RADIUS - Math.cos(angle) * LOCO_CRANK, 0.2 - Math.sin(angle) * LOCO_CRANK);
  };
  pose();
  return {
    root,
    animate(dt, state) {
      if (!state.speed) return;
      distance += state.speed * dt;
      pose();
    },
  };
}

/** ディーゼル機関車（黄色に濃い灰色の帯） */
export function buildDieselLocoModel(scene) {
  return buildModernLocoModel(scene, 'diesel', { body: PALETTE.yellow, accent: '#2f3438' });
}

/** 架線の高さ（幅2の線路の架線。worldRenderer の wideRails と同じ）と、車両を置く高さの上げ幅（updateTrains の +0.12） */
export const WIDE_WIRE_HEIGHT = 3.35;
const CAR_LIFT = 0.12;

/**
 * 電気機関車（幅2・長さ4）: 流線形の車体と屋根のパンタグラフ。
 * パンタグラフは電化区間で電気を受けているときに上がって架線に触れ、それ以外は畳む（2026-12-05 ユーザー指定）
 */
export function buildElectricLocoModel(scene) {
  const root = new TransformNode('electric_root', scene);
  const inner = buildPassengerLocoModel(scene);
  inner.root.parent = root;
  inner.root.scaling.setAll(WIDE);
  const kit = new ModelKit(scene, 'electric');
  kit.box('#2b4a6a', 1.84, 0.16, 3.0, 0, 0.98, 0.4);
  const base = 2.62; // 屋根の上の台
  const zc = 0.5;
  kit.box(PALETTE.frame, 0.7, 0.1, 0.6, 0, base - 0.1, zc);
  for (const x of [-0.25, 0.25]) kit.box(PALETTE.frameLight, 0.08, 0.12, 0.08, x, base - 0.12, zc - 0.25);
  kit.build(root);
  // 動く部分: 下の腕・上の腕（左右2組）と集電舟
  const mat = new StandardMaterial('panto_mat', scene);
  mat.diffuseColor = Color3.FromHexString('#8e979c');
  mat.specularColor = Color3.Black();
  const arm = (name) => {
    const mesh = MeshBuilder.CreateBox(name, { width: 0.05, height: 1, depth: 0.05 }, scene);
    mesh.material = mat;
    mesh.parent = root;
    return mesh;
  };
  const arms = [-0.22, 0.22].map((x) => ({ x, lower: arm('panto_lower'), upper: arm('panto_upper') }));
  const shoe = MeshBuilder.CreateBox('panto_shoe', { width: 1.0, height: 0.05, depth: 0.1 }, scene);
  shoe.material = mat;
  shoe.parent = root;
  const L = 0.42;
  let top = base + 0.16;
  const pose = (h) => {
    const half = Math.max(0.02, (h - base) / 2);
    const k = Math.sqrt(Math.max(0, L * L - half * half));
    const angle = Math.atan2(k, half);
    for (const a of arms) {
      a.lower.scaling.y = L; a.upper.scaling.y = L;
      a.lower.position.set(a.x, base + half / 2, zc + k / 2);
      a.lower.rotation.x = angle;
      a.upper.position.set(a.x, base + half * 1.5, zc + k / 2);
      a.upper.rotation.x = -angle;
    }
    shoe.position.set(0, h + 0.025, zc);
  };
  pose(top);
  return {
    root,
    animate(dt, state) {
      // 上げたときは集電舟の上面が架線の下面に触れる高さ（車両は線路面 + CAR_LIFT に置かれる）
      const raised = WIDE_WIRE_HEIGHT - CAR_LIFT - 0.035; // 架線の下面へ少しだけ押し当てる
      const target = state.powered ? raised : base + 0.16;
      top += (target - top) * (1 - Math.exp(-4 * dt));
      pose(top);
    },
  };
}

/** コンテナ車（幅2・長さ4）: コンテナを2個（前と後ろに）載せる */
export function buildWideContainerWagonModel(scene) {
  const root = new TransformNode('wcar_root', scene);
  const kit = new ModelKit(scene, 'wcar');
  wideUnderframe(kit);
  kit.box(PALETTE.frameLight, 1.86, 0.08, 3.9, 0, 0.6, 0);
  for (const z of [-1.92, 0, 1.92]) kit.box(PALETTE.yellow, 1.86, 0.14, 0.08, 0, 0.66, z);
  kit.build(root);
  const boxes = [-0.98, 0.98].map((z) => {
    const container = buildContainerModel(scene);
    container.root.parent = root;
    container.root.position.set(0, 0.68, z);
    container.root.scaling.set(1.9, 1.5, 0.96);
    container.root.setEnabled(false);
    return container;
  });
  return {
    root,
    animate(dt, state) {
      boxes[0].root.setEnabled(Boolean(state.wagon?.cargo));
      boxes[1].root.setEnabled(Boolean(state.wagon?.cargo2));
    },
  };
}

/** タンク車（幅2・長さ4）: 横倒しの円筒タンク */
export function buildTankWagonModel(scene) {
  const root = new TransformNode('tank_root', scene);
  const kit = new ModelKit(scene, 'tank');
  wideUnderframe(kit);
  // 2026-12-17: タンクが台枠から 5cm 浮いていた → 台枠に載る高さ
  kit.pipe('#9aa3a8', 3.6, 1.5, 0, 1.35, 0, 'z', { tessellation: 16 });
  kit.box(PALETTE.frame, 0.5, 0.2, 0.5, 0, 2.08, 0);
  kit.pipe(PALETTE.yellow, 0.1, 1.56, 0, 1.35, -1.2, 'z', { tessellation: 16 });
  kit.pipe(PALETTE.yellow, 0.1, 1.56, 0, 1.35, 1.2, 'z', { tessellation: 16 });
  kit.build(root);
  return { root };
}

/** 客車（幅2・長さ4） */
export function buildWideCoachModel(scene) {
  const root = new TransformNode('wcoach_root', scene);
  const inner = buildCoachModel(scene);
  inner.root.parent = root;
  inner.root.scaling.setAll(WIDE);
  return { root };
}

export const WIDE_TRAIN_MODELS = {
  steam: buildSteamLocoModel,
  diesel: buildDieselLocoModel,
  electric: buildElectricLocoModel,
  container: buildWideContainerWagonModel,
  tank: buildTankWagonModel,
  coach: buildWideCoachModel,
};

export const RAIL_MODEL_FACTORIES = {
  passenger_station_w: wideStation(buildPassengerTerminalModel, 'wpst'),
  freight_station: wideStation(buildFreightTerminalModel, 'wfst'),
  container_terminal: wideStation(buildFreightTerminalModel, 'wct'),
  // 道が一体になったコンテナターミナル（6×8、2026-12-05）: 西から線路2列・コンテナ置き場2列・道2列
  container_terminal_road: (scene) => {
    const root = new TransformNode('wctr_root', scene);
    const inner = wideStation(buildFreightTerminalModel, 'wctr')(scene);
    inner.root.parent = root;
    inner.root.position.x = -1;
    const kit = new ModelKit(scene, 'wctr');
    kit.box(PALETTE.yellow, 0.06, 0.05, 7.96, 0.97, 0, 0);
    kit.build(root);
    return { root, animate: inner.animate };
  },
  freight_terminal: buildFreightTerminalModel,
  passenger_terminal: buildPassengerTerminalModel,
  train_station: buildStationModel,
  passenger_station: buildPassengerStationModel,
  cargo_platform: buildPlatformModel,
  truck_terminal: buildTerminalModel,
  // コンテナ積み下ろし場（4×4、仕様 #665）: 西の2列は道、東の2列がクレーンつきのコンテナ置き場
  container_loader: (scene) => {
    const root = new TransformNode('container_loader_root', scene);
    const inner = buildPlatformModel(scene);
    inner.root.parent = root;
    inner.root.position.x = 1;
    inner.root.scaling.z = 4 / 3;
    const kit = new ModelKit(scene, 'container_loader');
    kit.box(PALETTE.yellow, 0.06, 0.05, 3.96, -0.03, 0, 0); // 道と置き場の境の縁石
    kit.build(root);
    return { root, animate: inner.animate };
  },
  // 道が一体になったトラックターミナル（4×4、2026-12-05）: 西の2列は道（道と同じ描き方）、東の2列が荷物置き場
  road_terminal: (scene) => {
    const root = new TransformNode('road_terminal_root', scene);
    const inner = buildTerminalModel(scene);
    inner.root.parent = root;
    inner.root.position.x = 1;
    inner.root.scaling.z = 4 / 3;
    const kit = new ModelKit(scene, 'road_terminal');
    kit.box(PALETTE.yellow, 0.06, 0.05, 3.96, -0.03, 0, 0); // 道と荷物置き場の境の縁石
    kit.build(root);
    return { root, animate: inner.animate };
  },
};
