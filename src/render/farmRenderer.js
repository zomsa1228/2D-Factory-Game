/**
 * farmRenderer.js
 * 農場・牧場・信号回路の描画（2026-12-05）。数が多くなるものは thin instance でまとめて描き、
 * 変わったとき（farmWorld の version）だけ作り直す。
 * - 柵の横木（隣の柵・扉とつながる向きにだけ）、銅線（信号が入ると赤く光る）、作物、落とし物の山、水の流れ、家畜。
 * - 家畜は GLB（animalGlb.js、Poly Pizza のローポリ動物）。読み込むまでと読み込めなかったときは手作りモデル。
 */
import { ModelKit } from './modelKit.js';
import { PALETTE } from './models.js';
import { buildItemModel } from './itemModels.js';
import { SPRINKLER_PLOTS } from '../systems/farmWorld.js';
import { ANIMALS } from '../systems/animals.js';
import { FOUNDATION_TOP } from './structureModels.js';
import { AnimalGlbLibrary } from './animalGlb.js';

const { MeshBuilder, StandardMaterial, Color3, Matrix, Quaternion, Vector3, TransformNode, ParticleSystem, PointParticleEmitter, DynamicTexture, Color4 } = BABYLON;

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
    const cotton = new ModelKit(scene, 'crop_cotton');
    for (const [x, z, h] of [[-0.22, -0.2, 0.5], [0.2, -0.22, 0.44], [0, 0.02, 0.56], [-0.2, 0.22, 0.46], [0.22, 0.2, 0.52]]) {
      cotton.box('#7a5a3a', 0.04, h, 0.04, x, 0, z);
      cotton.blob('#5f8a45', 0.1, x, h * 0.45, z, { subdivisions: 0, sy: 0.7 });
      for (const [dx, dy, dz] of [[0, 0.02, 0], [0.09, -0.12, 0.03], [-0.08, -0.16, -0.04]]) cotton.blob('#f4f1e8', 0.065, x + dx, h + dy, z + dz, { subdivisions: 1 });
    }
    this.cropMeshes.cotton = thin(cotton.build(null));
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
    this.animalGlb = new AnimalGlbLibrary(scene);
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
    this.updateSpray(dt);
  }

  /** スプリンクラーの水しぶき: 近くで動いている全部を1つの ParticleSystem で描き、水が届く畑の上だけに落とす */
  updateSpray(dt) {
    const { farm, data, player } = this.game;
    const { radius, perPlot, max } = data.config.rendering.sprinklerSpray;
    const plots = [];
    for (const building of farm.troughs ?? []) {
      const kind = data.buildings.get(building.typeId).sprinkler;
      if (!kind || Math.hypot(building.x + 1 - player.position.x, building.z + 1 - player.position.z) > radius || !farm.hasWater(building)) continue;
      for (const [px, pz] of SPRINKLER_PLOTS[kind]) plots.push({ building, x: building.x + px * 2, z: building.z + pz * 2 });
    }
    this.sprayPlots = plots;
    if (!this.spray && !plots.length) return;
    this.spray ??= this.createSpray(max);
    for (const system of this.spray) {
      system.emitRate = Math.min(max, plots.length * perPlot); // 粒の寿命は1秒以下なので、出ている数は max を超えない
      system.updateSpeed = dt > 0 ? 1 / 60 : 0; // 1 = 1秒。一時停止中は粒も止める
    }
  }

  /** [飛ぶ水滴, 畑に落ちたしずく]。どちらも sprayPlots の畑の上にだけ出る */
  createSpray(max) {
    const texture = new DynamicTexture('sprinkler_drop', 32, this.scene, false);
    const context = texture.getContext();
    const shade = context.createRadialGradient(16, 16, 0, 16, 16, 16);
    shade.addColorStop(0, 'rgba(255,255,255,1)');
    shade.addColorStop(0.5, 'rgba(255,255,255,0.85)');
    shade.addColorStop(1, 'rgba(255,255,255,0)');
    context.fillStyle = shade;
    context.fillRect(0, 0, 32, 32);
    texture.update();
    texture.hasAlpha = true;
    const target = { x: 0, z: 0, plot: null };
    const aim = () => {
      target.plot = this.sprayPlots[Math.floor(Math.random() * this.sprayPlots.length)];
      target.x = target.plot.x + Math.random() * 2;
      target.z = target.plot.z + Math.random() * 2;
    };
    const system = (name, gravity, [minLife, maxLife], [minSize, maxSize], startPosition, startDirection) => {
      const particles = new ParticleSystem(name, max, this.scene);
      particles.particleTexture = texture;
      particles.emitter = Vector3.Zero();
      particles.blendMode = ParticleSystem.BLENDMODE_STANDARD;
      particles.color1 = new Color4(0.86, 0.95, 1, 0.9);
      particles.color2 = new Color4(0.6, 0.82, 0.97, 0.8);
      particles.colorDead = new Color4(0.7, 0.88, 1, 0.5);
      particles.minLifeTime = minLife;
      particles.maxLifeTime = maxLife;
      particles.minSize = minSize;
      particles.maxSize = maxSize;
      particles.minEmitPower = particles.maxEmitPower = 1;
      particles.gravity = new Vector3(0, -gravity, 0);
      // particles.startDirectionFunction への直接の代入は、同梱の 8.40.0 では粒が動かなくなるので、emitter type の側に書く
      const emitter = new PointParticleEmitter();
      emitter.startPositionFunction = (_world, position) => { aim(); startPosition(position); };
      emitter.startDirectionFunction = (_world, direction, particle) => startDirection(direction, particle.position, particle.lifeTime);
      particles.particleEmitterType = emitter;
      particles.start();
      return particles;
    };
    // 落ちる場所を先に決め、寿命の終わりにちょうどそこへ着く向きと速さで飛ばす
    const gravity = 7;
    const drops = system('sprinkler_drops', gravity, [0.55, 0.8], [0.05, 0.1], (position) => {
      const x = target.plot.building.x + 1;
      const z = target.plot.building.z + 1;
      const length = Math.hypot(target.x - x, target.z - z);
      position.set(x + (target.x - x) / length * 0.35, target.plot.building.y + 0.78, z + (target.z - z) / length * 0.35);
    }, (direction, from, time) => {
      const fall = target.plot.building.y + FOUNDATION_TOP - from.y;
      direction.set((target.x - from.x) / time, fall / time + gravity * time / 2, (target.z - from.z) / time);
    });
    drops.billboardMode = ParticleSystem.BILLBOARDMODE_STRETCHED; // 飛ぶ向きに伸びた水滴
    drops.minScaleY = 2;
    drops.maxScaleY = 3.5;
    const splash = system('sprinkler_splash', gravity, [0.2, 0.35], [0.05, 0.1], (position) => position.set(target.x, target.plot.building.y + FOUNDATION_TOP + 0.03, target.z), (direction) => direction.set((Math.random() - 0.5) * 0.8, 1, (Math.random() - 0.5) * 0.8));
    return [drops, splash];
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
    const byMesh = Object.fromEntries(Object.keys(this.cropMeshes).map((name) => [name, []]));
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
    const on = [];
    const off = [];
    for (const building of [...(farm.wires?.values() ?? [])].flat()) {
      const list = (building.signal ?? 0) > 0 ? on : off;
      const y = (building.y ?? 0) + FOUNDATION_TOP + 0.03;
      const cx = building.x + 0.5;
      const cz = building.z + 0.5;
      list.push(at(cx, y, cz, 0.22, 0.05, 0.22));
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const others = farm.wiresAt(building.x + dx, building.z + dz, building.y);
        if (!others.length && !this.takesSignal(building.x + dx, building.z + dz, building)) continue;
        list.push(at(cx + dx * 0.25, y, cz + dz * 0.25, dx ? 0.5 : 0.1, 0.04, dz ? 0.5 : 0.1));
        // 段差: 高い方の銅線から、低い方の銅線まで縦の線を下ろす
        const drop = Math.max(0, ...others.map((other) => (building.y ?? 0) - (other.y ?? 0)));
        if (drop > 0) list.push(at(cx + dx * 0.52, y - drop / 2, cz + dz * 0.52, dx ? 0.04 : 0.1, drop + 0.04, dz ? 0.04 : 0.1));
      }
    }
    fill(this.wireOn, on);
    fill(this.wireOff, off);
  }

  /** そのマスの部品が、この銅線と信号をやり取りするか（変圧器は正面だけ、中継器は正面と後ろだけ、投入機・回収口はどの面でも） */
  takesSignal(x, z, wire) {
    const { factory, farm, data } = this.game;
    const part = factory.buildings.get(factory.grid.get(x, z)?.refId);
    const kind = part && data.buildings.get(part.typeId)?.kind;
    if (Math.abs((part?.y ?? 0) - (wire.y ?? 0)) > 1) return false;
    if (kind === 'dispenser' || kind === 'collector') return true;
    const at = (cell) => cell.x === wire.x && cell.z === wire.z;
    if (kind === 'transformer') return at(farm.frontCell(part));
    return kind === 'repeater' && (at(farm.frontCell(part)) || at(farm.backCell(part)));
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

  /**
   * 家畜のモデル（1.0.0 段階7d・E9: 箱の積み重ねから、丸みのあるローポリに作り直し）。
   * 体・頭・脚・しっぽを別の部品にして、歩くと脚が交互に振れ、止まると草をはむように頭を下げる。
   * 部品ごとに1つの元メッシュを作り、各頭はそのインスタンスを並べる（頭数が増えても描画が軽い）。
   * 座標: 正面は -Z、底面 y=0。部品の原点は回す軸（脚 = 付け根、頭 = 首、しっぽ = 付け根）。
   */
  animalProto(type) {
    if (this.animalProtos.has(type)) return this.animalProtos.get(type);
    const scene = this.scene;
    const C = {
      cow: { body: '#f2efe8', spot: '#3a302a', head: '#f2efe8', leg: '#efe9df', hoof: '#2a2622', nose: '#e8b0a8', horn: '#e2d7bd' },
      sheep: { body: '#efeee8', spot: '#dedcd4', head: '#3a3532', leg: '#3a3532', hoof: '#221f1d', nose: '#2c2826' },
      pig: { body: '#eeaca4', spot: '#e09a92', head: '#eeaca4', leg: '#e6a097', hoof: '#a8665f', nose: '#d9827a' },
      chicken: { body: '#f7f6f1', spot: '#e4e1d8', head: '#f7f6f1', leg: '#e8b33a', hoof: '#e8b33a', nose: '#e8a83a' },
    }[type];
    const part = (name, build) => {
      const kit = new ModelKit(scene, `animal_${type}_${name}`);
      build(kit);
      const mesh = kit.build(null);
      mesh.isVisible = false;
      mesh.isPickable = false;
      return mesh;
    };
    const eye = (k, x, y, z, r = 0.035) => {
      k.blob('#ffffff', r * 1.25, x, y, z, { subdivisions: 1 });
      k.blob('#141414', r, x * 1.08, y, z - r * 0.5, { subdivisions: 1 });
    };
    let proto;
    if (type === 'chicken') {
      proto = {
        legH: 0.18,
        body: part('body', (k) => {
          k.blob(C.body, 0.2, 0, 0.21, 0.02, { subdivisions: 2, sx: 0.95, sy: 0.9, sz: 1.15 });
          for (const x of [-1, 1]) k.blob(C.spot, 0.12, x * 0.17, 0.22, 0.05, { subdivisions: 1, sx: 0.35, sy: 0.75, sz: 1.2 });
          k.blob(C.spot, 0.11, 0, 0.3, 0.2, { subdivisions: 1, sx: 0.7, sy: 1.1, sz: 0.6, rx: -0.5 });
        }),
        head: part('head', (k) => {
          k.blob(C.head, 0.11, 0, 0.1, -0.03, { subdivisions: 2, sy: 1.1 });
          k.cylinder(C.nose, 0.07, 0.06, 0.0, 0, 0.08, -0.13, { tessellation: 4, rx: -Math.PI / 2 });
          k.blob('#d33a2c', 0.045, 0, 0.21, -0.03, { subdivisions: 1, sx: 0.5, sz: 1.3 });
          k.blob('#d33a2c', 0.03, 0, 0.02, -0.11, { subdivisions: 1, sx: 0.6, sy: 1.3 });
          for (const x of [-0.07, 0.07]) eye(k, x, 0.13, -0.07, 0.02);
        }),
        headAt: [0, 0.36, -0.17],
        legs: [-0.07, 0.07].map((x) => ({ at: [x, 0.18, 0.02] })),
        leg: part('leg', (k) => {
          k.cylinder(C.leg, 0.18, 0.03, 0.035, 0, -0.18, 0, { tessellation: 5 });
          k.box(C.leg, 0.08, 0.015, 0.09, 0, -0.18, -0.02);
        }),
        tail: part('tail', (k) => k.blob(C.body, 0.08, 0, 0.06, 0.04, { subdivisions: 1, sx: 0.4, sy: 1.2, sz: 0.8, rx: 0.4 })),
        tailAt: [0, 0.3, 0.2],
      };
    } else {
      const s = { cow: [0.72, 0.62, 1.3], sheep: [0.78, 0.66, 1.0], pig: [0.64, 0.52, 1.0] }[type];
      const legH = { cow: 0.5, sheep: 0.36, pig: 0.26 }[type];
      const legW = { cow: 0.15, sheep: 0.11, pig: 0.13 }[type];
      const headR = { cow: 0.24, sheep: 0.19, pig: 0.23 }[type];
      proto = {
        legH,
        body: part('body', (k) => {
          const cy = legH + s[1] / 2;
          if (type === 'sheep') {
            // もこもこの毛: 小さな玉を重ねる
            k.blob(C.body, 0.5, 0, cy, 0, { subdivisions: 2, sx: s[0], sy: s[1], sz: s[2] });
            for (let i = 0; i < 10; i += 1) {
              const a = i * 2.39;
              k.blob(i % 2 ? C.spot : C.body, 0.16, Math.cos(a) * s[0] * 0.4, cy + 0.12 + Math.sin(i * 1.7) * 0.1, Math.sin(a) * s[2] * 0.38, { subdivisions: 1 });
            }
          } else {
            k.blob(C.body, 0.5, 0, cy, 0, { subdivisions: 2, sx: s[0], sy: s[1], sz: s[2] });
            if (type === 'cow') {
              k.blob(C.spot, 0.2, s[0] * 0.33, cy + 0.08, 0.2, { subdivisions: 1, sx: 0.5, sy: 1.0, sz: 1.3 });
              k.blob(C.spot, 0.17, -s[0] * 0.34, cy + 0.02, -0.25, { subdivisions: 1, sx: 0.45, sy: 1.0, sz: 1.2 });
              k.blob(C.spot, 0.14, 0, cy + s[1] * 0.42, 0.35, { subdivisions: 1, sx: 1.2, sy: 0.4, sz: 1.0 });
              k.blob('#f0c4bc', 0.1, 0, legH + 0.02, 0.3, { subdivisions: 1, sx: 1.2, sy: 0.6 }); // 乳
            }
          }
        }),
        head: part('head', (k) => {
          const r = headR;
          k.blob(C.head, r, 0, 0, -r * 0.4, { subdivisions: 2, sx: 0.95, sy: 0.95, sz: 1.15 });
          if (type === 'pig') {
            k.cylinder(C.nose, 0.08, r * 0.9, r * 0.9, 0, 0, -r * 1.35, { tessellation: 10, rx: Math.PI / 2 });
            for (const x of [-0.04, 0.04]) k.blob('#7a3f3a', 0.022, x, 0.0, -r * 1.75, { subdivisions: 0 });
            for (const x of [-1, 1]) k.blob(C.spot, 0.09, x * r * 0.62, r * 0.75, -r * 0.2, { subdivisions: 1, sx: 0.8, sy: 0.25, sz: 1.0, rz: x * 0.5, rx: -0.6 });
          } else {
            k.blob(C.nose, r * 0.62, 0, -r * 0.3, -r * 1.05, { subdivisions: 1, sx: 1.2, sy: 0.75, sz: 0.9 });
            for (const x of [-0.05, 0.05]) k.blob('#3a2a28', 0.02, x * (r / 0.2), -r * 0.25, -r * 1.55, { subdivisions: 0 });
            for (const x of [-1, 1]) k.blob(type === 'sheep' ? C.head : C.body, 0.08, x * r * 1.05, r * 0.25, -r * 0.1, { subdivisions: 1, sx: 1.4, sy: 0.4, sz: 0.7, rz: x * -0.3 });
            if (type === 'cow') for (const x of [-1, 1]) k.cylinder(C.horn, 0.16, 0.06, 0.02, x * r * 0.6, r * 0.7, -r * 0.1, { tessellation: 6, rz: x * -0.7 });
            if (type === 'sheep') k.blob(C.body, r * 0.75, 0, r * 0.75, -r * 0.1, { subdivisions: 1, sx: 1.2, sy: 0.6, sz: 1.0 }); // 頭の毛
          }
          for (const x of [-1, 1]) eye(k, x * r * 0.52, r * 0.28, -r * 1.0, r * 0.16);
        }),
        headAt: [0, legH + s[1] * 0.78, -s[2] / 2 + 0.05],
        // 脚の付け根は体（楕円）の中に埋める。体の下の面は端ほど上がるので、内側に寄せる
        legs: [-1, 1].flatMap((x) => [-1, 1].map((z) => ({ at: [x * s[0] * 0.27, legH + s[1] * 0.3, z * s[2] * 0.3], back: z > 0 }))),
        leg: part('leg', (k) => {
          const len = legH + s[1] * 0.3;
          k.cylinder(C.leg, len, legW * 0.85, legW * 1.1, 0, -len, 0, { tessellation: 7 });
          k.cylinder(C.hoof, 0.07, legW * 0.95, legW * 0.85, 0, -len, 0, { tessellation: 7 });
        }),
        tail: part('tail', (k) => {
          if (type === 'pig') {
            k.pipe(C.spot, 0.08, 0.03, 0, 0.0, 0.04, 'z');
            k.blob(C.spot, 0.03, 0, 0.03, 0.08, { subdivisions: 1 });
          }
          else if (type === 'sheep') k.blob(C.body, 0.1, 0, -0.02, 0.05, { subdivisions: 1 });
          else {
            k.cylinder(C.body, 0.42, 0.03, 0.035, 0, -0.42, 0, { tessellation: 5 });
            k.blob(C.spot, 0.05, 0, -0.45, 0, { subdivisions: 1, sy: 1.5 });
          }
        }),
        tailAt: [0, legH + s[1] * 0.75, s[2] / 2 - 0.02],
      };
    }
    this.animalProtos.set(type, proto);
    return proto;
  }

  /** 1頭分の部品を組む（部品ごとにインスタンス、回す軸ごとに TransformNode） */
  makeAnimalNode(animal) {
    const base = { x: animal.x, z: animal.z, y: animal.y, heading: animal.heading, phase: Math.random() * 6, life: Math.random() * 100, graze: 0, walk: 0 };
    if (this.animalGlb.has(animal.type)) {
      const shadow = this.game.renderer?.shadowGenerator;
      const glb = this.animalGlb.create(animal.type, animal.id, (meshes) => { if (shadow) for (const m of meshes) shadow.addShadowCaster(m, false); });
      return { ...base, glb, root: glb.root };
    }
    const proto = this.animalProto(animal.type);
    const scene = this.scene;
    const root = new TransformNode(`animal_root_${animal.id}`, scene);
    const instances = [];
    const add = (mesh, parent, name) => {
      const instance = mesh.createInstance(`animal_${animal.id}_${name}`);
      instance.isPickable = false;
      instance.parent = parent;
      instances.push(instance);
      return instance;
    };
    const pivot = (name, at) => {
      const node = new TransformNode(`animal_${animal.id}_${name}`, scene);
      node.parent = root;
      node.position.set(at[0], at[1], at[2]);
      return node;
    };
    // 体は脚の付け根を中心に少し上下・前後に揺らすので、体用の節を挟む
    const body = pivot('body', [0, 0, 0]);
    add(proto.body, body, 'body');
    const head = pivot('head', proto.headAt);
    head.parent = body;
    add(proto.head, head, 'head');
    const tail = pivot('tail', proto.tailAt);
    tail.parent = body;
    add(proto.tail, tail, 'tail');
    const legs = proto.legs.map((leg, i) => {
      const node = pivot(`leg${i}`, leg.at);
      add(proto.leg, node, `leg${i}`);
      return { node, back: leg.back, side: leg.at[0] < 0 ? -1 : 1 };
    });
    return { ...base, root, body, head, tail, legs, instances };
  }

  updateAnimals(dt) {
    const animals = this.game.farm.animals;
    const alive = new Set();
    const now = animals.now;
    if (animals.list.size && !this.animalGlb.loading) this.animalGlb.load();
    // GLB が読み終わったら、手作りモデルで出していた分を作り直す
    if (this.animalGlb.ready && !this.glbSwapped) {
      this.glbSwapped = true;
      for (const node of this.animalNodes.values()) this.disposeAnimalNode(node);
      this.animalNodes.clear();
    }
    for (const animal of animals.list.values()) {
      alive.add(animal.id);
      let node = this.animalNodes.get(animal.id);
      if (!node) {
        node = this.makeAnimalNode(animal);
        this.animalNodes.set(animal.id, node);
      }
      const rate = Math.min(1, dt * 12);
      node.x += (animal.x - node.x) * rate;
      node.z += (animal.z - node.z) * rate;
      node.y += (animal.y - node.y) * rate;
      let diff = animal.heading - node.heading;
      diff = Math.atan2(Math.sin(diff), Math.cos(diff));
      node.heading += diff * Math.min(1, dt * 8);
      const fleeing = now < animal.fleeUntil;
      if (animal.moving) node.phase += dt * (fleeing ? 16 : 8);
      node.life += dt;
      // 歩きの強さ（止まるときは脚がすっと戻る）
      node.walk += ((animal.moving ? 1 : 0) - node.walk) * Math.min(1, dt * 8);
      const size = ANIMALS[animal.type].size;
      const scale = animals.isAdult(animal) ? 1 : 0.55;
      const chicken = animal.type === 'chicken';
      node.root.scaling.setAll(scale);
      node.root.position.set(node.x, node.y, node.z);
      if (node.glb) {
        // glTF の正面は +Z（heading と同じ向き）
        node.root.rotation.y = node.heading;
        // 当たった直後は少し傾ける（ひるみ）
        node.root.rotation.z = now - animal.hitAt < 0.25 ? 0.25 : 0;
        // 止まっている間は時々草を食べる（鶏はつつく）
        const cycle = (node.life + node.phase * 0.1) % (chicken ? 3.5 : 9);
        const wantGraze = !animal.moving && !fleeing && (chicken ? cycle > 2.2 : cycle > 4.5);
        node.graze += ((wantGraze ? 1 : 0) - node.graze) * Math.min(1, dt * (chicken ? 8 : 2.5));
        node.glb.update(dt, { moving: animal.moving, fleeing, graze: node.graze, walk: node.walk, life: node.life, phase: node.phase });
        continue;
      }
      // モデルの正面は -Z。heading は進む向き（+Z 基準）なので半回転
      node.root.rotation.y = node.heading + Math.PI;
      // 当たった直後は少し傾ける（ひるみ）
      node.root.rotation.z = now - animal.hitAt < 0.25 ? 0.25 : 0;
      const swing = Math.sin(node.phase) * node.walk * (fleeing ? 0.75 : 0.5);
      // 脚: 対角の脚が同じ向きに振れる（ニワトリは左右交互）
      for (const leg of node.legs) {
        const sign = chicken ? leg.side : (leg.back ? 1 : -1) * leg.side;
        leg.node.rotation.x = swing * sign * (chicken ? 1.3 : 1);
      }
      // 体: 一歩ごとに小さく弾む。止まっている間はゆっくり呼吸
      const bob = Math.abs(Math.sin(node.phase)) * 0.045 * size * node.walk;
      const breathe = Math.sin(node.life * 2.2) * 0.012 * (1 - node.walk);
      node.body.position.y = bob;
      node.body.scaling.set(1 + breathe, 1 - breathe * 0.5, 1 + breathe);
      // 頭: 止まっているときは時々草をはむ（ニワトリはつつく）。歩くときは前後に揺れる
      const cycle = (node.life + node.phase * 0.1) % (chicken ? 3.5 : 9);
      const wantGraze = !animal.moving && !fleeing && (chicken ? cycle > 2.6 : cycle > 5);
      node.graze += ((wantGraze ? 1 : 0) - node.graze) * Math.min(1, dt * (chicken ? 10 : 3));
      const peck = chicken && wantGraze ? Math.max(0, Math.sin(node.life * 14)) * 0.4 : 0;
      const chew = !chicken && wantGraze ? Math.sin(node.life * 7) * 0.05 : 0;
      node.head.rotation.x = node.graze * (chicken ? 0.9 : 0.75) + peck + chew + Math.sin(node.phase * 2) * 0.06 * node.walk;
      node.head.rotation.y = (1 - node.graze) * Math.sin(node.life * 0.7 + node.phase) * 0.18 * (1 - node.walk);
      // しっぽ: いつもゆらゆら、歩くと速く
      node.tail.rotation.z = Math.sin(node.life * (animal.moving ? 9 : 3)) * (animal.type === 'cow' ? 0.35 : 0.2);
    }
    for (const [id, node] of this.animalNodes) {
      if (alive.has(id)) continue;
      this.disposeAnimalNode(node);
      this.animalNodes.delete(id);
    }
  }

  disposeAnimalNode(node) {
    if (node.glb) {
      node.glb.dispose();
      return;
    }
    for (const instance of node.instances) instance.dispose();
    node.root.dispose();
  }
}

export { PALETTE as FARM_PALETTE };
