/**
 * farmRenderer.js
 * 農場・牧場・信号回路の描画（2026-12-05）。数が多くなるものは thin instance でまとめて描き、
 * 変わったとき（farmWorld の version）だけ作り直す。
 * - 柵の横木（隣の柵・扉とつながる向きにだけ）、銅線（信号が入ると赤く光る）、作物、落とし物の山、水の流れ、家畜。
 */
import { ModelKit } from './modelKit.js';
import { PALETTE } from './models.js';
import { buildItemModel } from './itemModels.js';
import { ANIMALS } from '../systems/animals.js';
import { FOUNDATION_TOP } from './structureModels.js';

const { MeshBuilder, StandardMaterial, Color3, Matrix, Quaternion, Vector3, TransformNode } = BABYLON;

function thin(mesh) {
  mesh.isPickable = false;
  mesh.thinInstanceSetBuffer('matrix', new Float32Array(16), 16, false);
  mesh.thinInstanceCount = 0;
  mesh.isVisible = false;
  return mesh;
}

function fill(mesh, matrices) {
  const buffer = new Float32Array(Math.max(1, matrices.length) * 16);
  matrices.forEach((matrix, index) => matrix.copyToArray(buffer, index * 16));
  mesh.thinInstanceSetBuffer('matrix', buffer, 16, false);
  mesh.thinInstanceCount = matrices.length;
  mesh.isVisible = matrices.length > 0;
}

const at = (x, y, z, sx = 1, sy = 1, sz = 1, yaw = 0) => Matrix.Compose(new Vector3(sx, sy, sz), Quaternion.RotationYawPitchRoll(yaw, 0, 0), new Vector3(x, y, z));

export class FarmRenderer {
  constructor(scene, game) {
    this.scene = scene;
    this.game = game;
    this.seen = { version: -1, wire: -1, pile: -1, animals: -1 };
    // 柵の横木
    const railKit = new ModelKit(scene, 'fence_rail');
    railKit.box('#8a6038', 1, 0.09, 0.07, 0, 0.42, 0);
    railKit.box('#8a6038', 1, 0.09, 0.07, 0, 1.02, 0);
    this.fenceRail = thin(railKit.build(null));
    // 銅線（オフ・オン）
    const wireMat = (hex, glow) => {
      const material = new StandardMaterial(`signal_${hex}`, scene);
      material.diffuseColor = Color3.FromHexString(hex);
      if (glow) material.emissiveColor = Color3.FromHexString(glow);
      material.specularColor = Color3.Black();
      return material;
    };
    this.wireOff = thin(MeshBuilder.CreateBox('signal_off', { width: 1, height: 1, depth: 1 }, scene));
    this.wireOff.material = wireMat('#7a4a2a');
    this.wireOn = thin(MeshBuilder.CreateBox('signal_on', { width: 1, height: 1, depth: 1 }, scene));
    this.wireOn.material = wireMat('#ff4a30', '#c0281a');
    // 水の流れ
    const water = MeshBuilder.CreateBox('farm_water', { width: 1, height: 1, depth: 1 }, scene);
    const waterMat = new StandardMaterial('farm_water_mat', scene);
    waterMat.diffuseColor = Color3.FromHexString('#3d86c6');
    waterMat.emissiveColor = Color3.FromHexString('#0f2f4d');
    waterMat.alpha = 0.7;
    water.material = waterMat;
    this.water = thin(water);
    // 作物（育ち途中は緑の芽を段階で大きく、育ちきると作物ごとの色）
    this.cropMeshes = {};
    const sprout = (name, leaf, height) => {
      const kit = new ModelKit(scene, name);
      for (const [x, z, r] of [[-0.22, -0.2, 0.3], [0.2, -0.15, -0.4], [0, 0.2, 0.1], [-0.2, 0.22, 0.6], [0.22, 0.22, -0.2]]) {
        kit.box(leaf, 0.06, height, 0.06, x, 0, z, { rz: r * 0.4, rx: r * 0.3 });
      }
      return thin(kit.build(null));
    };
    this.cropMeshes.growing = sprout('crop_growing', '#6aa84f', 0.4);
    const wheat = new ModelKit(scene, 'crop_wheat');
    for (let i = 0; i < 9; i += 1) {
      const x = ((i % 3) - 1) * 0.26;
      const z = (Math.floor(i / 3) - 1) * 0.26;
      wheat.box('#c9a645', 0.04, 0.6, 0.04, x, 0, z);
      wheat.box('#e7c65a', 0.08, 0.16, 0.08, x, 0.56, z);
    }
    this.cropMeshes.wheat = thin(wheat.build(null));
    const carrot = new ModelKit(scene, 'crop_carrot');
    for (const [x, z] of [[-0.2, -0.2], [0.2, -0.2], [0, 0.2], [-0.22, 0.2], [0.22, 0.12]]) {
      carrot.cylinder('#ef8a2e', 0.1, 0.12, 0.1, x, 0, z);
      carrot.box('#4f8a3a', 0.05, 0.35, 0.05, x, 0.08, z, { rz: 0.3 });
      carrot.box('#4f8a3a', 0.05, 0.35, 0.05, x, 0.08, z, { rz: -0.3 });
    }
    this.cropMeshes.carrot = thin(carrot.build(null));
    const potato = new ModelKit(scene, 'crop_potato');
    for (const [x, z] of [[-0.2, -0.18], [0.2, -0.2], [0, 0.18], [-0.18, 0.22], [0.2, 0.2]]) {
      potato.blob('#5f8f45', 0.13, x, 0.12, z);
      potato.blob('#c9a061', 0.07, x + 0.05, 0.02, z - 0.06);
    }
    this.cropMeshes.potato = thin(potato.build(null));
    /** 落とし物の山: 品物ごとのモデル */
    this.pileMeshes = new Map();
    /** 家畜: 種類ごとの原型 → 1頭ごとのインスタンス */
    this.animalProtos = new Map();
    this.animalNodes = new Map();
  }

  pileMesh(item) {
    if (!this.pileMeshes.has(item)) {
      const mesh = buildItemModel(this.scene, this.game.data, item);
      this.pileMeshes.set(item, thin(mesh));
    }
    return this.pileMeshes.get(item);
  }

  update(dt) {
    const farm = this.game.farm;
    if (!farm) return;
    if (farm.version !== this.seen.version) {
      this.seen.version = farm.version;
      this.rebuildStatic();
      this.rebuildWires();
    } else if (farm.wireVersion !== this.seen.wire) this.rebuildWires();
    if (farm.pileVersion !== this.seen.pile) this.rebuildPiles();
    this.updateAnimals(dt);
  }

  rebuildStatic() {
    const game = this.game;
    const farm = game.farm;
    const factory = game.factory;
    const fences = new Map();
    for (const building of factory.buildings.values()) {
      const def = game.data.buildings.get(building.typeId);
      if (def?.kind === 'fence') fences.set(`${building.x},${building.z}`, building);
    }
    const rails = [];
    for (const building of fences.values()) {
      for (const [dx, dz] of [[1, 0], [0, 1]]) {
        const other = fences.get(`${building.x + dx},${building.z + dz}`);
        if (!other || other.y !== building.y) continue;
        rails.push(at(building.x + 0.5 + dx / 2, building.y ?? 0, building.z + 0.5 + dz / 2, 1, 1, 1, dz ? Math.PI / 2 : 0));
      }
    }
    fill(this.fenceRail, rails);
    // 作物
    const byMesh = { growing: [], wheat: [], carrot: [], potato: [] };
    for (const [key, entry] of farm.crops) {
      const [x, z] = key.split(',').map(Number);
      const floor = farm.floorAt(x, z);
      const y = (floor?.y ?? 0) + FOUNDATION_TOP;
      if (farm.isMature(entry)) byMesh[entry.crop].push(at(x + 0.5, y, z + 0.5));
      else {
        const s = 0.35 + 0.25 * farm.stageOf(entry);
        byMesh.growing.push(at(x + 0.5, y, z + 0.5, 1, s, 1));
      }
    }
    for (const [name, list] of Object.entries(byMesh)) fill(this.cropMeshes[name], list);
    // 水の流れ
    const waters = [];
    for (const [key, flow] of farm.water) {
      const [x, z] = key.split(',').map(Number);
      waters.push(at(x + 0.5, flow.y + FOUNDATION_TOP + 0.04, z + 0.5, 0.98, 0.05, 0.98));
    }
    fill(this.water, waters);
  }

  rebuildWires() {
    const farm = this.game.farm;
    this.seen.wire = farm.wireVersion;
    const wires = farm.wires ?? new Map();
    const on = [];
    const off = [];
    const linked = (x, z) => wires.has(`${x},${z}`) || this.isCircuitPart(x, z);
    for (const building of wires.values()) {
      const list = (building.signal ?? 0) > 0 ? on : off;
      const y = (building.y ?? 0) + FOUNDATION_TOP + 0.03;
      const cx = building.x + 0.5;
      const cz = building.z + 0.5;
      list.push(at(cx, y, cz, 0.22, 0.05, 0.22));
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        if (!linked(building.x + dx, building.z + dz)) continue;
        list.push(at(cx + dx * 0.25, y, cz + dz * 0.25, dx ? 0.5 : 0.1, 0.04, dz ? 0.5 : 0.1));
      }
    }
    fill(this.wireOn, on);
    fill(this.wireOff, off);
  }

  isCircuitPart(x, z) {
    const factory = this.game.factory;
    const id = factory.grid.get(x, z)?.refId;
    const building = id ? factory.buildings.get(id) : null;
    const kind = building ? this.game.data.buildings.get(building.typeId)?.kind : null;
    return kind === 'transformer' || kind === 'repeater' || kind === 'dispenser' || kind === 'collector';
  }

  rebuildPiles() {
    const farm = this.game.farm;
    this.seen.pile = farm.pileVersion;
    const byItem = new Map();
    for (const [key, pile] of farm.piles) {
      const [x, z] = key.split(',').map(Number);
      const list = byItem.get(pile.item) ?? [];
      const copies = pile.count > 40 ? 3 : pile.count > 12 ? 2 : 1;
      for (let i = 0; i < copies; i += 1) {
        const ox = [0, 0.14, -0.12][i];
        const oz = [0, -0.1, 0.12][i];
        list.push(at(x + 0.5 + ox, (pile.y ?? 0) + FOUNDATION_TOP + i * 0.03, z + 0.5 + oz, 1.5, 1.5, 1.5, (x * 7 + z * 13 + i) % 6));
      }
      byItem.set(pile.item, list);
    }
    for (const [item, mesh] of this.pileMeshes) if (!byItem.has(item)) fill(mesh, []);
    for (const [item, list] of byItem) fill(this.pileMesh(item), list);
  }

  animalProto(type) {
    if (this.animalProtos.has(type)) return this.animalProtos.get(type);
    const scene = this.scene;
    const kit = new ModelKit(scene, `animal_${type}`);
    const colors = {
      cow: { body: '#f2efe8', spot: '#3a302a', head: '#f2efe8', leg: '#2a2622', nose: '#e0a6a0' },
      sheep: { body: '#ecebe6', spot: '#d8d6cf', head: '#3a3532', leg: '#3a3532', nose: '#3a3532' },
      pig: { body: '#eba7a0', spot: '#d98b84', head: '#eba7a0', leg: '#d98b84', nose: '#d07a74' },
      chicken: { body: '#f6f6f2', spot: '#e5e3dd', head: '#f6f6f2', leg: '#e8b33a', nose: '#e8b33a' },
    }[type];
    if (type === 'chicken') {
      kit.box(colors.body, 0.34, 0.3, 0.42, 0, 0.18, 0);
      kit.box(colors.head, 0.22, 0.26, 0.2, 0, 0.42, -0.22);
      kit.box(colors.nose, 0.08, 0.06, 0.1, 0, 0.5, -0.36);
      kit.box('#d33a2c', 0.06, 0.1, 0.12, 0, 0.6, -0.22);
      kit.box(colors.spot, 0.06, 0.2, 0.3, -0.19, 0.24, 0.02);
      kit.box(colors.spot, 0.06, 0.2, 0.3, 0.19, 0.24, 0.02);
      for (const x of [-0.08, 0.08]) kit.box(colors.leg, 0.04, 0.18, 0.04, x, 0, 0);
    } else {
      const s = { cow: [0.7, 0.6, 1.3], sheep: [0.72, 0.6, 1.0], pig: [0.62, 0.48, 1.0] }[type];
      const legH = { cow: 0.5, sheep: 0.38, pig: 0.28 }[type];
      kit.box(colors.body, s[0], s[1], s[2], 0, legH, 0);
      if (type === 'cow') {
        kit.box(colors.spot, s[0] + 0.01, 0.3, 0.4, 0, legH + 0.2, 0.2);
        kit.box(colors.spot, 0.3, 0.3, 0.3, 0.2, legH + 0.25, -0.35);
      }
      kit.box(colors.head, 0.42, 0.42, 0.4, 0, legH + s[1] * 0.55, -s[2] / 2 - 0.15);
      kit.box(colors.nose, 0.3, 0.16, 0.08, 0, legH + s[1] * 0.55, -s[2] / 2 - 0.37);
      if (type === 'cow') for (const x of [-0.22, 0.22]) kit.box('#d8d0b8', 0.06, 0.12, 0.06, x, legH + s[1] * 0.55 + 0.38, -s[2] / 2 - 0.12);
      for (const x of [-s[0] / 2 + 0.12, s[0] / 2 - 0.12]) for (const z of [-s[2] / 2 + 0.14, s[2] / 2 - 0.14]) kit.box(colors.leg, 0.16, legH, 0.16, x, 0, z);
    }
    const mesh = kit.build(null);
    mesh.isVisible = false;
    mesh.isPickable = false;
    this.animalProtos.set(type, mesh);
    return mesh;
  }

  updateAnimals(dt) {
    const animals = this.game.farm.animals;
    const alive = new Set();
    const now = animals.now;
    for (const animal of animals.list.values()) {
      alive.add(animal.id);
      let node = this.animalNodes.get(animal.id);
      if (!node) {
        const instance = this.animalProto(animal.type).createInstance(`animal_${animal.id}`);
        instance.isPickable = false;
        const root = new TransformNode(`animal_root_${animal.id}`, this.scene);
        instance.parent = root;
        node = { root, instance, x: animal.x, z: animal.z, y: animal.y, heading: animal.heading, phase: Math.random() * 6 };
        this.animalNodes.set(animal.id, node);
      }
      const rate = Math.min(1, dt * 12);
      node.x += (animal.x - node.x) * rate;
      node.z += (animal.z - node.z) * rate;
      node.y += (animal.y - node.y) * rate;
      let diff = animal.heading - node.heading;
      diff = Math.atan2(Math.sin(diff), Math.cos(diff));
      node.heading += diff * Math.min(1, dt * 8);
      if (animal.moving) node.phase += dt * (now < animal.fleeUntil ? 18 : 9);
      const size = ANIMALS[animal.type].size;
      const scale = animals.isAdult(animal) ? 1 : 0.55;
      node.root.scaling.setAll(scale);
      node.root.position.set(node.x, node.y + FOUNDATION_TOP * 0 + (animal.moving ? Math.abs(Math.sin(node.phase)) * 0.05 * size : 0), node.z);
      // モデルの正面は -Z。heading は進む向き（+Z 基準）なので半回転
      node.root.rotation.y = node.heading + Math.PI;
      // 当たった直後は少し傾ける
      node.root.rotation.z = now - animal.hitAt < 0.25 ? 0.25 : 0;
    }
    for (const [id, node] of this.animalNodes) {
      if (alive.has(id)) continue;
      node.instance.dispose();
      node.root.dispose();
      this.animalNodes.delete(id);
    }
  }
}

export { PALETTE as FARM_PALETTE };
