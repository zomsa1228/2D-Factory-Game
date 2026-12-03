/**
 * vehicleModels.js
 * 車両の固有モデル（仕様17-1）と描画の更新。
 * 規格: ルートは車体の中心・地面の高さ。正面は -Z（設備と同じ）。root.rotation.y = heading + π で進行方向を向く。
 */
import { ModelKit } from './modelKit.js';
import { PALETTE } from './models.js';
import { buildContainerModel } from './storageModels.js';

const { TransformNode, MeshBuilder, StandardMaterial, Color3 } = BABYLON;

function glow(scene, name, hex) {
  const material = new StandardMaterial(name, scene);
  const color = Color3.FromHexString(hex);
  material.diffuseColor = color;
  material.emissiveColor = color;
  material.specularColor = Color3.Black();
  material.disableLighting = true;
  return material;
}

/** トラック（全長約2.8・全幅約1.6）。キャブ＋コンテナを載せる荷台 */
export function buildTruckModel(scene) {
  const root = new TransformNode('truck_root', scene);
  const body = new TransformNode('truck_body', scene);
  body.parent = root;
  const kit = new ModelKit(scene, 'truck');
  // シャシー
  kit.box(PALETTE.frame, 1.3, 0.18, 2.7, 0, 0.32, 0);
  kit.hazardStripe(1.34, 0.08, 0.04, 0, 0.36, 1.36, 'x', 6);
  // キャブ（前 = -Z）
  kit.chamferBox(PALETTE.panel, 1.5, 0.75, 0.9, 0.14, 0, 0.5, -0.88);
  kit.chamferBox(PALETTE.orange, 1.52, 0.2, 0.92, 0.12, 0, 0.5, -0.88);
  kit.box(PALETTE.visor ?? '#2a3440', 1.3, 0.3, 0.04, 0, 0.88, -1.34);
  for (const sx of [-1, 1]) kit.box(PALETTE.visor ?? '#2a3440', 0.04, 0.26, 0.5, sx * 0.76, 0.9, -0.9);
  kit.box(PALETTE.frame, 1.44, 0.08, 0.84, 0, 1.25, -0.88);
  kit.box(PALETTE.frameLight, 1.2, 0.16, 0.08, 0, 0.42, -1.37);
  // 荷台（コンテナの受け）
  kit.box(PALETTE.frameLight, 1.36, 0.08, 1.9, 0, 0.5, 0.42);
  for (const z of [-0.5, 1.34]) kit.box(PALETTE.yellow, 1.36, 0.12, 0.06, 0, 0.58, z);
  // 排気筒
  kit.cylinder(PALETTE.steel, 0.7, 0.08, 0.08, 0.68, 0.7, -0.36, { tessellation: 6 });
  kit.build(body);

  // 車輪（前2・後4）
  const wheels = [];
  const front = [];
  const wheelKit = new ModelKit(scene, 'truck_wheel');
  wheelKit.pipe(PALETTE.rubber, 0.22, 0.5, 0, 0, 0, 'x', { tessellation: 10 });
  wheelKit.pipe(PALETTE.steel, 0.24, 0.24, 0, 0, 0, 'x', { tessellation: 6 });
  const wheelProto = wheelKit.build(null);
  wheelProto.setEnabled(false);
  for (const [x, z] of [[-0.7, -0.9], [0.7, -0.9], [-0.7, 0.55], [0.7, 0.55], [-0.7, 1.05], [0.7, 1.05]]) {
    const pivot = new TransformNode('wheel_pivot', scene);
    pivot.parent = root;
    pivot.position.set(x, 0.25, z);
    const wheel = wheelProto.clone('wheel', pivot);
    wheel.setEnabled(true);
    wheels.push(wheel);
    if (z < 0) front.push(pivot);
  }

  // ライト
  const head = glow(scene, 'truck_head', '#fff2c4');
  const tail = glow(scene, 'truck_tail', '#ff4a3a');
  for (const sx of [-0.5, 0.5]) {
    const light = MeshBuilder.CreateBox('head', { width: 0.24, height: 0.1, depth: 0.03 }, scene);
    light.material = head;
    light.parent = body;
    light.position.set(sx, 0.66, -1.345);
    const back = MeshBuilder.CreateBox('tail', { width: 0.2, height: 0.08, depth: 0.03 }, scene);
    back.material = tail;
    back.parent = body;
    back.position.set(sx * 1.2, 0.46, 1.37);
  }

  // 積み荷のコンテナ（積んだときだけ表示）
  const cargo = buildContainerModel(scene);
  cargo.root.parent = body;
  cargo.root.position.set(0, 0.54, 0.42);
  cargo.root.scaling.set(1.32, 1, 0.96);
  cargo.root.setEnabled(false);

  let spin = 0;
  return {
    root,
    animate(dt, state) {
      spin += (state.speed ?? 0) * dt * 4;
      for (const wheel of wheels) wheel.rotation.x = spin;
      for (const pivot of front) pivot.rotation.y = -(state.steer ?? 0) * 0.45;
      // 加減速とぶつかったときの車体の揺れ
      body.rotation.x = Math.max(-0.05, Math.min(0.05, (state.accel ?? 0) * -0.006));
      body.position.y = state.bumped ? Math.sin(performance.now() / 30) * 0.03 : 0;
      cargo.root.setEnabled(Boolean(state.cargo));
      if (state.cargo) cargo.animate(dt, { fillRatio: state.cargoFill ?? 0 });
      tail.emissiveColor = state.braking ? Color3.FromHexString('#ff5040') : Color3.FromHexString('#7a1a14');
    },
  };
}

export const VEHICLE_MODEL_FACTORIES = {
  truck: buildTruckModel,
};
