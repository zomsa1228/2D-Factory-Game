/**
 * vehicleModels.js
 * 車両の固有モデル（仕様17-1）と描画の更新。
 * 規格: ルートは車体の中心・地面の高さ。正面は -Z（設備と同じ）。root.rotation.y = heading + π で進行方向を向く。
 */
import { ModelKit } from './modelKit.js';
import { PALETTE } from './models.js';
import { buildContainerModel } from './storageModels.js';
import { buildSiteModel } from './siteModels.js';
import LOGI_VEHICLES from '../../assets/vehicles/logiVehicleData.js';

const { TransformNode, MeshBuilder, StandardMaterial, Color3, VertexBuffer } = BABYLON;

/**
 * 1.0.0 段階7d: サスペンションのばね。加減速で前後に、曲がると外へ傾き、少し行き過ぎてから収まる（減衰不足のばね）
 * @returns {(dt:number, state:object) => {pitch:number, roll:number}}
 */
function makeSuspension(pitchGain, maxPitch, rollGain, maxRoll, stiffness = 90, damping = 9) {
  const s = { pitch: 0, pv: 0, roll: 0, rv: 0 };
  const clampTo = (v, m) => Math.max(-m, Math.min(m, v));
  return (dt, state) => {
    const d = Math.min(0.05, dt);
    const speed = Math.abs(state.speed ?? 0);
    const pitchTarget = clampTo((state.accel ?? 0) * -pitchGain, maxPitch);
    const rollTarget = clampTo((state.steer ?? 0) * Math.min(1, speed / 18) * rollGain, maxRoll);
    s.pv += ((pitchTarget - s.pitch) * stiffness - s.pv * damping) * d;
    s.pitch += s.pv * d;
    s.rv += ((rollTarget - s.roll) * stiffness * 0.8 - s.rv * damping) * d;
    s.roll += s.rv * d;
    return s;
  };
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

/** 頂点色の白い部品（キャブ）を、種類ごとの色に塗る */
function paint(mesh, hex) {
  const color = Color3.FromHexString(hex);
  const colors = mesh.getVerticesData(VertexBuffer.ColorKind);
  for (let i = 0; i < colors.length; i += 4) { colors[i] = color.r; colors[i + 1] = color.g; colors[i + 2] = color.b; }
  mesh.setVerticesData(VertexBuffer.ColorKind, colors);
  return mesh;
}

/**
 * 車輪を付ける。モデルは +X が外側なので、左の車輪は半回転させて使う（その分、回す向きも逆にする）
 * @returns {{pivot: TransformNode, wheel: Mesh, sign: number}[]}
 */
function mountWheels(scene, name, spots, y, parent) {
  const proto = buildSiteModel(scene, LOGI_VEHICLES, name);
  const mounted = spots.map(([x, z]) => {
    const pivot = new TransformNode('wheel_pivot', scene);
    pivot.parent = parent;
    pivot.position.set(x, y, z);
    const wheel = proto.clone('wheel', pivot);
    if (x < 0) wheel.rotation.y = Math.PI;
    return { pivot, wheel, sign: x < 0 ? 1 : -1 };
  });
  proto.dispose();
  return mounted;
}

const TRUCK_WHEEL_RADIUS = 0.21;
const TRUCK_SCALE = 0.75; // 車輪の回る速さ用の、だいたいの縮め率（config の modelScale）

/**
 * トラック（全長約2.9・全幅約1.5）。工場の輸送に使う、運転台が高い大型の平ボディ車（前1軸・後ろ2軸）。
 * 仕様 #663「軽トラやピックアップに見えるのは嫌」→ tools/vehicle-models の自作モデル。
 * itemBed = あおり付きの荷台、それ以外はコンテナを受ける骨組み。tankBed = その上に横倒しのタンク
 */
export function buildTruckModel(scene, options = {}) {
  const root = new TransformNode('truck_root', scene);
  const body = new TransformNode('truck_body', scene);
  body.parent = root;
  buildSiteModel(scene, LOGI_VEHICLES, 'truck_chassis').parent = body;
  paint(buildSiteModel(scene, LOGI_VEHICLES, 'truck_cab'), options.accent ?? PALETTE.orange).parent = body;
  buildSiteModel(scene, LOGI_VEHICLES, options.itemBed ? 'truck_bed' : 'truck_skeletal').parent = body;
  // 液体輸送トラック（2026-12-16）: 荷台に横倒しのタンク。帯と警告板、後ろの弁（素材の車体にも載せるので別キット）
  if (options.tankBed) {
    const tk = new ModelKit(scene, 'truck_tank');
    for (const z of [-0.3, 1.14]) tk.box(PALETTE.frame, 1.1, 0.22, 0.14, 0, 0.56, z);
    tk.pipe(PALETTE.panel, 1.86, 1.06, 0, 1.16, 0.42, 'z', { tessellation: 12 });
    for (const z of [-0.5, 1.34]) tk.pipe(PALETTE.frameLight, 0.06, 1.1, 0, 1.16, z, 'z', { tessellation: 12 });
    for (const z of [0.12, 0.72]) tk.pipe(options.accent ?? PALETTE.orange, 0.08, 1.1, 0, 1.16, z, 'z', { tessellation: 12 });
    tk.box(PALETTE.frameLight, 0.5, 0.06, 1.4, 0, 1.68, 0.42);
    tk.box('#d8c04a', 0.04, 0.3, 0.3, 0.55, 1.02, 0.42, { rz: 0 });
    tk.box('#d8c04a', 0.04, 0.3, 0.3, -0.55, 1.02, 0.42);
    tk.pipe(PALETTE.steel, 0.2, 0.14, 0, 0.72, 1.45, 'z', { tessellation: 6 });
    tk.build(body);
  }

  // 車輪（前2・後ろは2軸のダブルタイヤ）
  const front = mountWheels(scene, 'truck_wheel', [[-0.62, -1.0], [0.62, -1.0]], TRUCK_WHEEL_RADIUS, root);
  const wheels = [...front, ...mountWheels(scene, 'truck_wheel_dual', [[-0.63, 0.6], [0.63, 0.6], [-0.63, 1.06], [0.63, 1.06]], TRUCK_WHEEL_RADIUS, root)];

  // ライト（前はバンパーの中、後ろは荷台の下の板）
  const head = glow(scene, 'truck_head', '#fff2c4');
  const tail = glow(scene, 'truck_tail', '#ff4a3a');
  for (const side of [-1, 1]) {
    const light = MeshBuilder.CreateBox('head', { width: 0.2, height: 0.08, depth: 0.03 }, scene);
    light.material = head;
    light.parent = body;
    light.position.set(side * 0.51, 0.31, -1.46);
    const back = MeshBuilder.CreateBox('tail', { width: 0.2, height: 0.07, depth: 0.03 }, scene);
    back.material = tail;
    back.parent = body;
    back.position.set(side * 0.54, 0.39, 1.4);
  }

  // 積み荷のコンテナ（積んだときだけ表示）。荷台のトラックは品物の木箱を埋まり具合に応じて並べる
  const cargo = options.itemBed ? null : buildContainerModel(scene);
  if (cargo) {
    cargo.root.parent = body;
    cargo.root.position.set(0, 0.54, 0.42);
    cargo.root.scaling.set(1.32, 1, 0.96);
    cargo.root.setEnabled(false);
  }
  const crates = [];
  if (options.itemBed) {
    const crateKit = new ModelKit(scene, 'truck_crate');
    crateKit.chamferBox('#8a6a44', 0.5, 0.36, 0.5, 0.04, 0, 0, 0);
    crateKit.box('#5a4430', 0.52, 0.05, 0.52, 0, 0.16, 0);
    crateKit.box('#5a4430', 0.05, 0.37, 0.52, 0, 0, 0);
    const crateProto = crateKit.build(null);
    crateProto.setEnabled(false);
    // 下段6個→上段2個の順に積む
    const spots = [[-0.3, -0.18], [0.3, -0.18], [-0.3, 0.42], [0.3, 0.42], [-0.3, 1.02], [0.3, 1.02], [-0.3, 0.42, 1], [0.3, 0.72, 1]];
    for (const [x, z, up] of spots) {
      const crate = crateProto.clone('crate', body);
      crate.position.set(x, 0.54 + (up ? 0.37 : 0), z);
      crate.setEnabled(false);
      crates.push(crate);
    }
  }

  // 排気筒の先（排気の煙を出す位置。systems/vehicleFx.js が使う）
  const exhaust = new TransformNode('truck_exhaust', scene);
  exhaust.parent = body;
  exhaust.position.set(0.7, 1.84, -0.545); // 運転台の後ろに立てた排気筒の先
  const headOn = Color3.FromHexString('#fff2c4');
  const headOff = Color3.FromHexString('#4a4536');

  let spin = 0;
  /** 演出（systems/vehicleFx.js が書き換える）: shake = エンジンの振動の強さ、lights = ヘッドライト 0〜1（null なら常に点灯） */
  const fx = { shake: 0, lights: null };
  const suspension = makeSuspension(0.006, 0.06, 0.05, 0.05);
  return {
    root,
    exhaust,
    fx,
    animate(dt, state) {
      spin = (spin + ((state.speed ?? 0) * dt) / (TRUCK_WHEEL_RADIUS * TRUCK_SCALE)) % (Math.PI * 2);
      for (const { wheel, sign } of wheels) wheel.rotation.x = spin * sign;
      for (const { pivot } of front) pivot.rotation.y = -(state.steer ?? 0) * 0.45;
      // 加減速とぶつかったときの車体の揺れ
      const sus = suspension(dt, state);
      body.rotation.x = sus.pitch;
      body.position.y = state.bumped ? Math.sin(performance.now() / 30) * 0.03 : 0;
      // エンジンの振動（始動中は強く、アイドリング中は細かく）
      if (fx.shake > 0) {
        const t = performance.now();
        body.position.y += Math.sin(t / 19) * 0.012 * fx.shake;
        body.rotation.z = sus.roll + Math.sin(t / 27) * 0.008 * fx.shake;
      } else body.rotation.z = sus.roll;
      if (fx.lights !== null) head.emissiveColor = Color3.Lerp(headOff, headOn, fx.lights);
      if (cargo) {
        cargo.root.setEnabled(Boolean(state.cargo));
        if (state.cargo) cargo.animate(dt, { fillRatio: state.cargoFill ?? 0 });
      }
      if (crates.length) {
        const shown = state.cargo ? Math.max(1, Math.ceil((state.cargoFill ?? 0) * crates.length)) : 0;
        crates.forEach((crate, index) => crate.setEnabled(index < shown));
      }
      tail.emissiveColor = state.braking ? Color3.FromHexString('#ff5040') : Color3.FromHexString('#7a1a14');
    },
  };
}

/**
 * 乗用車（移動用の速い車。全長約2.5・全幅約1.6、modelScale で縮める）。
 * 低い車体に太いオフロードタイヤ、パイプのロールケージ、屋根のライトバー。荷台はない（2026-12-03）
 */
export function buildExplorerModel(scene) {
  const root = new TransformNode('explorer_root', scene);
  const body = new TransformNode('explorer_body', scene);
  body.parent = root;
  const kit = new ModelKit(scene, 'explorer');
  // シャシーと床
  kit.box(PALETTE.frame, 1.1, 0.16, 2.4, 0, 0.34, 0);
  kit.hazardStripe(1.12, 0.07, 0.04, 0, 0.38, 1.21, 'x', 6);
  // 車体（前のボンネットは低く、後ろはエンジン）
  kit.chamferBox(PALETTE.orange, 1.26, 0.3, 0.9, 0.16, 0, 0.48, -0.72);
  kit.box(PALETTE.orange, 1.24, 0.06, 0.7, 0, 0.78, -0.82, { rx: 0.12 });
  kit.chamferBox(PALETTE.panel, 1.2, 0.36, 0.7, 0.12, 0, 0.48, 0.78);
  kit.vent(PALETTE.rubber, 0.8, 0.24, 0, 0.54, 1.14, 3);
  // 座席（2人乗り）
  for (const sx of [-0.28, 0.28]) {
    kit.box(PALETTE.rubber, 0.4, 0.12, 0.4, sx, 0.5, 0.08);
    kit.box(PALETTE.rubber, 0.4, 0.42, 0.1, sx, 0.5, 0.3, { rx: -0.15 });
  }
  // ロールケージ（ガンメタルのパイプ）
  for (const sx of [-0.55, 0.55]) {
    kit.box(PALETTE.frameLight, 0.07, 0.86, 0.07, sx, 0.48, 0.42);
    kit.box(PALETTE.frameLight, 0.07, 0.78, 0.07, sx, 0.62, -0.28, { rx: -0.42 });
    kit.box(PALETTE.frameLight, 0.07, 0.07, 0.72, sx, 1.32, 0.06);
  }
  kit.box(PALETTE.frameLight, 1.17, 0.07, 0.07, 0, 1.32, 0.42);
  kit.box(PALETTE.frameLight, 1.17, 0.07, 0.07, 0, 1.32, -0.3);
  kit.box(PALETTE.yellow, 1.0, 0.03, 0.62, 0, 1.36, 0.06);
  // 屋根のライトバーと前のバンパー（ブルバー）
  kit.box(PALETTE.frame, 0.9, 0.1, 0.1, 0, 1.39, -0.28);
  kit.box(PALETTE.frame, 1.0, 0.1, 0.08, 0, 0.4, -1.2);
  for (const sx of [-0.32, 0.32]) kit.box(PALETTE.frame, 0.08, 0.34, 0.08, sx, 0.4, -1.2);
  kit.box(PALETTE.frame, 0.72, 0.07, 0.07, 0, 0.7, -1.2);
  // 後ろのマフラー（2本）とスペアタイヤ
  for (const sx of [-0.3, 0.3]) kit.pipe(PALETTE.steel, 0.3, 0.1, sx, 0.46, 1.28, 'z', { tessellation: 8 });
  kit.pipe(PALETTE.rubber, 0.18, 0.5, 0, 1.02, 0.98, 'z', { tessellation: 10 });
  kit.build(body);

  // 太いタイヤ（4本、外に張り出す）
  const wheels = [];
  const front = [];
  const wheelKit = new ModelKit(scene, 'explorer_wheel');
  wheelKit.pipe(PALETTE.rubber, 0.3, 0.62, 0, 0, 0, 'x', { tessellation: 10 });
  wheelKit.pipe(PALETTE.yellow, 0.32, 0.26, 0, 0, 0, 'x', { tessellation: 6 });
  const wheelProto = wheelKit.build(null);
  wheelProto.setEnabled(false);
  for (const [x, z] of [[-0.72, -0.78], [0.72, -0.78], [-0.72, 0.8], [0.72, 0.8]]) {
    const pivot = new TransformNode('wheel_pivot', scene);
    pivot.parent = root;
    pivot.position.set(x, 0.31, z);
    const wheel = wheelProto.clone('wheel', pivot);
    wheel.setEnabled(true);
    wheels.push(wheel);
    if (z < 0) front.push(pivot);
  }

  const head = glow(scene, 'explorer_head', '#fff2c4');
  const tail = glow(scene, 'explorer_tail', '#ff4a3a');
  for (const sx of [-0.45, 0.45]) {
    const light = MeshBuilder.CreateBox('head', { width: 0.2, height: 0.1, depth: 0.03 }, scene);
    light.material = head;
    light.parent = body;
    light.position.set(sx, 0.66, -1.18);
    const back = MeshBuilder.CreateBox('tail', { width: 0.16, height: 0.08, depth: 0.03 }, scene);
    back.material = tail;
    back.parent = body;
    back.position.set(sx * 1.2, 0.62, 1.14);
  }
  // 屋根のライトバー（4灯）
  for (const sx of [-0.3, -0.1, 0.1, 0.3]) {
    const light = MeshBuilder.CreateBox('roof_light', { width: 0.14, height: 0.07, depth: 0.03 }, scene);
    light.material = head;
    light.parent = body;
    light.position.set(sx, 1.44, -0.34);
  }

  const exhaust = new TransformNode('explorer_exhaust', scene);
  exhaust.parent = body;
  exhaust.position.set(0.3, 0.46, 1.42);
  const headOn = Color3.FromHexString('#fff2c4');
  const headOff = Color3.FromHexString('#4a4536');
  let spin = 0;
  const fx = { shake: 0, lights: null };
  const suspension = makeSuspension(0.008, 0.09, 0.06, 0.06, 70, 7);
  return {
    root,
    exhaust,
    fx,
    animate(dt, state) {
      spin += (state.speed ?? 0) * dt * 3.4;
      for (const wheel of wheels) wheel.rotation.x = spin;
      for (const pivot of front) pivot.rotation.y = -(state.steer ?? 0) * 0.5;
      // サスペンションが柔らかいので、加減速で大きめに前後へ傾く
      const sus = suspension(dt, state);
      body.rotation.x = sus.pitch;
      body.position.y = state.bumped ? Math.sin(performance.now() / 30) * 0.04 : 0;
      if (fx.shake > 0) {
        const t = performance.now();
        body.position.y += Math.sin(t / 17) * 0.014 * fx.shake;
        body.rotation.z = sus.roll + Math.sin(t / 23) * 0.01 * fx.shake;
      } else body.rotation.z = sus.roll; // 曲がるとき外へ傾く
      if (fx.lights !== null) head.emissiveColor = Color3.Lerp(headOff, headOn, fx.lights);
      tail.emissiveColor = state.braking ? Color3.FromHexString('#ff5040') : Color3.FromHexString('#7a1a14');
    },
  };
}

const OFFROAD_WHEEL_RADIUS = 0.37;
const OFFROAD_SCALE = 0.72;
const OFFROAD_AXLES = [-0.86, 0.86]; // 前・後ろの車軸の位置
const SPRING_LENGTH = 0.42;

/**
 * 探索車（仕様 #664: サスペンションが効いた、石ぐらいなら乗り越えるオフロード車）。
 * 前後の車軸が別々に動く。石の上では車軸が左右に傾いて上下し、黄色いコイルばねが伸び縮みして、車体は遅れてゆっくり付いていく
 */
export function buildOffroadExplorerModel(scene) {
  const root = new TransformNode('offroad_root', scene);
  const body = new TransformNode('offroad_body', scene);
  body.parent = root;
  buildSiteModel(scene, LOGI_VEHICLES, 'offroad_body').parent = body;

  const axles = OFFROAD_AXLES.map((z, index) => {
    const node = new TransformNode('offroad_axle', scene);
    node.parent = root;
    node.position.set(0, OFFROAD_WHEEL_RADIUS, z);
    buildSiteModel(scene, LOGI_VEHICLES, 'offroad_axle').parent = node;
    const springs = [-0.46, 0.46].map((x) => {
      const spring = buildSiteModel(scene, LOGI_VEHICLES, 'offroad_spring');
      spring.parent = node;
      spring.position.set(x, 0.09, 0);
      return { spring, x };
    });
    const wheels = mountWheels(scene, 'offroad_wheel', [[-0.7, 0], [0.7, 0]], 0, node);
    return { node, springs, wheels, steer: index === 0, lift: 0, liftV: 0, tilt: 0, tiltV: 0 };
  });

  const head = glow(scene, 'offroad_head', '#fff2c4');
  const tail = glow(scene, 'offroad_tail', '#ff4a3a');
  const lamp = (material, w, h, x, y, z) => {
    const mesh = MeshBuilder.CreateBox('lamp', { width: w, height: h, depth: 0.03 }, scene);
    mesh.material = material;
    mesh.parent = body;
    mesh.position.set(x, y, z);
  };
  for (const side of [-1, 1]) {
    lamp(head, 0.13, 0.13, side * 0.43, 0.85, -1.225);
    lamp(tail, 0.1, 0.18, side * 0.5, 0.9, 1.185);
  }
  for (const x of [-0.33, -0.11, 0.11, 0.33]) lamp(head, 0.16, 0.06, x, 1.585, -0.24); // 屋根のライトバー

  const exhaust = new TransformNode('offroad_exhaust', scene);
  exhaust.parent = body;
  exhaust.position.set(0.35, 0.58, 1.26);
  const headOn = Color3.FromHexString('#fff2c4');
  const headOff = Color3.FromHexString('#4a4536');
  let spin = 0;
  let travel = 0; // 走った距離（でこぼこの当たり方を決める）
  let sink = 0; let sinkV = 0; // 車体の沈み込み
  const fx = { shake: 0, lights: null };
  const suspension = makeSuspension(0.012, 0.13, 0.09, 0.1, 46, 5); // 乗用車より柔らかい
  return {
    root,
    exhaust,
    fx,
    animate(dt, state) {
      const speed = state.speed ?? 0;
      const step = Math.min(0.05, dt);
      spin = (spin + (speed * dt) / (OFFROAD_WHEEL_RADIUS * OFFROAD_SCALE)) % (Math.PI * 2);
      travel += Math.abs(speed) * dt;
      const rough = Math.min(1, (state.rock ?? 0) * 4);
      axles.forEach((axle, index) => {
        const phase = travel * 3.1 + index * 2.2;
        const liftTo = rough * 0.07 * Math.sin(phase) + (state.bumped ? 0.05 : 0);
        const tiltTo = rough * 0.13 * Math.sin(phase * 0.7 + 1);
        axle.liftV += ((liftTo - axle.lift) * 160 - axle.liftV * 14) * step;
        axle.lift += axle.liftV * step;
        axle.tiltV += ((tiltTo - axle.tilt) * 160 - axle.tiltV * 14) * step;
        axle.tilt += axle.tiltV * step;
        axle.node.position.y = OFFROAD_WHEEL_RADIUS + axle.lift;
        axle.node.rotation.z = axle.tilt;
        for (const { wheel, sign, pivot } of axle.wheels) {
          wheel.rotation.x = spin * sign;
          if (axle.steer) pivot.rotation.y = -(state.steer ?? 0) * 0.5;
        }
      });
      // 車体は車軸の平均に、柔らかく遅れて付いていく
      const average = (axles[0].lift + axles[1].lift) / 2;
      sinkV += ((average * 0.5 - sink) * 40 - sinkV * 5) * step;
      sink += sinkV * step;
      const sus = suspension(dt, state);
      body.rotation.x = sus.pitch;
      body.rotation.z = sus.roll;
      body.position.y = sink;
      if (fx.shake > 0) {
        const t = performance.now();
        body.position.y += Math.sin(t / 17) * 0.012 * fx.shake;
        body.rotation.z += Math.sin(t / 23) * 0.008 * fx.shake;
      }
      // ばねは、車軸と車体のすき間に合わせて伸び縮みする
      axles.forEach((axle, index) => {
        for (const { spring, x } of axle.springs) {
          const top = body.position.y - OFFROAD_AXLES[index] * body.rotation.x + x * body.rotation.z;
          const bottom = axle.lift + x * axle.tilt;
          spring.scaling.y = Math.max(0.55, Math.min(1.4, 1 + (top - bottom) / SPRING_LENGTH));
        }
      });
      if (fx.lights !== null) head.emissiveColor = Color3.Lerp(headOff, headOn, fx.lights);
      tail.emissiveColor = state.braking ? Color3.FromHexString('#ff5040') : Color3.FromHexString('#7a1a14');
    },
  };
}

export const VEHICLE_MODEL_FACTORIES = {
  truck: (scene) => buildTruckModel(scene, { itemBed: true }),
  // コンテナトラック（2026-12-03）: 黄色の帯。荷台はコンテナ専用（模型は同じ形で、コンテナを載せると見える）
  container_truck: (scene) => buildTruckModel(scene, { accent: PALETTE.yellow }),
  explorer: buildExplorerModel,
  offroad_explorer: buildOffroadExplorerModel,
  // 液体輸送トラック（2026-12-16）: 水色の帯と荷台のタンク
  tanker_truck: (scene) => buildTruckModel(scene, { accent: '#4aa8c8', tankBed: true }),
};
