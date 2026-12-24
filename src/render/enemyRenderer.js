/**
 * enemyRenderer.js
 * 敵（systems/enemies.js）の描画。
 *
 * - モデルは 3D Builds 製の GLB（assets/enemies/enemyGlbData.js、データURL）。最初に敵が湧いたときに読み込む。
 *   部品は節（body・head・arm_l など）に分かれていて、歩く・溜める・突進・倒れる動きは節を回して作る。色は頂点の色。
 * - 岩の敵（洞窟・荒地・間欠泉）は、溜めの間に丸まって（節 ball と入れ替わる）、転がって突進する。
 * - 突進の溜めの間、通る範囲の床をマスごとに橙に光らせる（ChargeFloor、仕様 #775）。
 */
import { EnemyState } from '../systems/enemies.js';

const { Color3, DynamicTexture, Mesh, StandardMaterial, TransformNode, VertexData } = BABYLON;

/** 倒れてから消えるまで（秒） */
const FALL_SECONDS = 0.9;
/** 湧いたとき、この秒数で地面から大きくなる */
const RISE_SECONDS = 0.5;
const FLOOR_LIFT = 0.04;
/** 丸まる途中で、体と球が入れ替わる所（0〜1） */
const SWAP_AT = 0.6;
/** 硬直の最後の、起き上がる動きにかける秒数 */
const GET_UP_SECONDS = 0.35;
const TURN = Math.PI * 2;

/** 突進の範囲の床。マスごとの四角を、斜面にも沿うように四隅の高さで作る */
class ChargeFloor {
  constructor(scene) {
    this.scene = scene;
    const size = 64;
    const texture = new DynamicTexture('charge_floor_tex', { width: size, height: size }, scene, true);
    const ctx = texture.getContext();
    ctx.fillStyle = '#b8590f';
    ctx.fillRect(0, 0, size, size);
    ctx.strokeStyle = '#ffc074';
    ctx.lineWidth = 5;
    ctx.strokeRect(3, 3, size - 6, size - 6);
    texture.update(false);
    const material = new StandardMaterial('charge_floor_mat', scene);
    material.emissiveTexture = texture;
    material.diffuseColor = Color3.Black();
    material.specularColor = Color3.Black();
    material.disableLighting = true;
    material.backFaceCulling = false;
    material.zOffset = -2;
    this.material = material;
    /** enemy.id → mesh */
    this.meshes = new Map();
  }

  build(enemy, factory) {
    const positions = [];
    const indices = [];
    const uvs = [];
    const edge = 0.001; // 隣のマスの段を拾わないように、角より少し内側の高さを使う
    for (const cell of enemy.charge.cells) {
      const base = positions.length / 3;
      for (const [dx, dz] of [[0, 0], [1, 0], [1, 1], [0, 1]]) {
        const y = factory.floorBelow(cell.x + (dx ? 1 - edge : edge), cell.z + (dz ? 1 - edge : edge), cell.y + 1.05);
        positions.push(cell.x + dx, y + FLOOR_LIFT, cell.z + dz);
        uvs.push(dx, dz);
      }
      indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
    const data = new VertexData();
    data.positions = positions;
    data.indices = indices;
    data.uvs = uvs;
    const mesh = new Mesh(`charge_floor_${enemy.id}`, this.scene);
    data.applyToMesh(mesh);
    mesh.material = this.material;
    mesh.isPickable = false;
    return mesh;
  }

  update(enemies, factory) {
    for (const [id, mesh] of this.meshes) {
      if (enemies.list.get(id)?.charge === mesh.charge) continue;
      mesh.dispose();
      this.meshes.delete(id);
    }
    for (const enemy of enemies.list.values()) {
      if (!enemy.charge?.cells.length) continue;
      let mesh = this.meshes.get(enemy.id);
      if (!mesh) {
        mesh = this.build(enemy, factory);
        mesh.charge = enemy.charge;
        this.meshes.set(enemy.id, mesh);
      }
      // 溜めが進むほど濃くなり、突進の間はいちばん濃い
      const left = enemy.state === EnemyState.WINDUP ? Math.max(0, enemy.until - enemies.now) / enemies.config.charge.windupSeconds : 0;
      mesh.visibility = 0.9 - 0.4 * left;
    }
  }
}

export class EnemyRenderer {
  constructor(scene, game) {
    this.scene = scene;
    this.game = game;
    /** enemy.id → 見た目の状態 */
    this.nodes = new Map();
    this.falling = [];
    this.containers = null;
    this.loading = null;
    this.floor = new ChargeFloor(scene);
    game.events.on('enemy:down', ({ enemy }) => this.fall(enemy));
    game.events.on('enemy:hitPlayer', ({ enemy }) => {
      game.cameraRig?.shake?.(0.6);
      game.renderer.effects.puffs(enemy.x, enemy.y + 0.6, enemy.z, { count: 8, spread: 1.4 });
    });
  }

  /** 最初に敵が湧いたときに呼ぶ。2回目以降は何もしない */
  load() {
    if (this.loading) return;
    const { scene } = this;
    this.loading = import('../../assets/enemies/enemyGlbData.js').then(async ({ default: files }) => {
      const containers = {};
      await Promise.all(Object.entries(files).map(async ([type, url]) => {
        containers[type] = await BABYLON.SceneLoader.LoadAssetContainerAsync('', url, scene, null, '.glb');
        for (const mesh of containers[type].meshes) if (mesh.material) mesh.material = this.material(mesh.material.name);
      }));
      this.containers = containers;
    }).catch((error) => console.error('敵のモデルを読み込めませんでした', error));
  }

  /** 体は頂点の色、目は光る橙 */
  material(name) {
    this.materials ??= new Map();
    if (!this.materials.has(name)) {
      const material = new StandardMaterial(`enemy_${name}`, this.scene);
      material.specularColor = new Color3(0.04, 0.04, 0.04);
      if (name === 'glow') material.emissiveColor = new Color3(0.85, 0.85, 0.85);
      this.materials.set(name, material);
    }
    return this.materials.get(name);
  }

  create(enemy) {
    const instance = this.containers[enemy.type].instantiateModelsToScene((name) => name, false);
    const root = new TransformNode(`enemy_${enemy.id}`, this.scene);
    const pose = new TransformNode(`enemy_pose_${enemy.id}`, this.scene);
    pose.parent = root;
    const parts = {};
    const shadow = this.game.renderer?.shadowGenerator;
    for (const node of instance.rootNodes) {
      node.parent = pose;
      for (const child of node.getDescendants(false)) {
        if (child.getTotalVertices?.() > 0) {
          child.isPickable = false;
          shadow?.addShadowCaster(child, false);
        }
        // 節は回転を角度で持つ（GLB の読み込みは四元数で作る）
        if (!(child.name in parts)) {
          child.rotationQuaternion = null;
          parts[child.name] = child;
        }
      }
    }
    const rest = Object.fromEntries(Object.entries(parts).map(([name, node]) => [name, node.position.clone()]));
    return { root, pose, parts, rest, type: enemy.type, x: enemy.x, y: enemy.y, z: enemy.z, heading: enemy.heading, phase: Math.random() * 6, life: Math.random() * 20, walk: 0, wind: 0, rush: 0, drink: 0, tuck: 0, roll: 0, puffTimer: 0 };
  }

  fall(enemy) {
    const node = this.nodes.get(enemy.id);
    if (!node) return;
    this.nodes.delete(enemy.id);
    this.falling.push({ node, age: 0 });
    this.game.renderer.effects.puffs(enemy.x, enemy.y + 0.4, enemy.z, { count: 12, spread: 1.6 });
  }

  dispose(node) {
    node.root.dispose(false, false);
  }

  update(dt) {
    const { enemies, factory } = this.game;
    this.floor.update(enemies, factory);
    if (enemies.list.size) this.load();
    if (!this.containers) return;
    for (const enemy of enemies.list.values()) {
      if (!this.nodes.has(enemy.id)) this.nodes.set(enemy.id, this.create(enemy));
      this.pose(this.nodes.get(enemy.id), enemy, dt);
    }
    for (const [id, node] of this.nodes) {
      if (enemies.list.has(id)) continue;
      this.dispose(node);
      this.nodes.delete(id);
    }
    this.falling = this.falling.filter((entry) => {
      entry.age += dt;
      const t = entry.age / FALL_SECONDS;
      if (t >= 1) {
        this.dispose(entry.node);
        return false;
      }
      // 前へ崩れて、地面へ沈む
      const { root, pose } = entry.node;
      pose.rotation.x = Math.min(1, t * 2.2) ** 2 * 1.35;
      root.position.y = entry.node.y - Math.max(0, t - 0.6) * 2.5;
      return true;
    });
  }

  pose(node, enemy, dt) {
    const { enemies } = this.game;
    const now = enemies.now;
    const fast = enemy.state === EnemyState.CHARGE;
    const follow = Math.min(1, dt * (fast ? 24 : 12));
    node.x += (enemy.x - node.x) * follow;
    node.y += (enemy.y - node.y) * follow;
    node.z += (enemy.z - node.z) * follow;
    const turn = enemy.heading - node.heading;
    node.heading += Math.atan2(Math.sin(turn), Math.cos(turn)) * Math.min(1, dt * 10);
    node.life += dt;
    const ease = (key, target, rate) => { node[key] += (target - node[key]) * Math.min(1, dt * rate); };
    ease('walk', enemy.moving ? 1 : 0, 9);
    ease('wind', enemy.state === EnemyState.WINDUP ? 1 : 0, fast ? 20 : 7);
    ease('rush', fast ? 1 : 0, 14);
    ease('drink', enemy.drinking ? 1 : 0, 3);
    // 歩幅が合うように、進んだ距離で脚を振る
    node.phase += enemy.speed * dt * (fast ? 1.9 : 2.6);

    const { root, pose } = node;
    root.position.set(node.x, node.y, node.z);
    root.rotation.y = node.heading;
    root.scaling.setAll(Math.min(1, 0.15 + (now - enemy.bornAt) / RISE_SECONDS));
    pose.rotation.z = now - enemy.hitAt < 0.2 ? 0.16 : 0;
    if (enemies.types[enemy.type].group === 'water') this.poseBeast(node);
    else this.poseRock(node);
    if (node.parts.ball) this.poseBall(node, enemy, dt);

    node.puffTimer -= dt;
    if (node.puffTimer > 0) return;
    const { effects } = this.game.renderer;
    if (fast) {
      node.puffTimer = 0.07;
      effects.puffs(node.x, node.y + 0.15, node.z, { count: 2, spread: 0.7 });
    } else if (enemy.type === 'geyser') {
      // 間欠泉の敵は、背中から湯気が立つ
      node.puffTimer = 0.35;
      effects.puffs(node.x - Math.sin(node.heading) * 0.35, node.y + 1.7, node.z - Math.cos(node.heading) * 0.35, { count: 1, spread: 0.35, rise: 1.3, seconds: 1.5, steam: true });
    } else node.puffTimer = 0.1;
  }

  /** 岩の敵: 前かがみで、大きな腕を振って歩く。溜めでは体を引いて腕を後ろへ */
  poseRock({ parts, rest, pose, phase, life, walk, wind, rush }) {
    const swing = Math.sin(phase) * walk;
    const breathe = Math.sin(life * 1.8);
    const shake = wind * Math.sin(life * 55) * 0.025;
    pose.position.x = shake;
    pose.position.y = Math.abs(Math.cos(phase)) * 0.07 * walk - 0.12 * wind;
    pose.position.z = -0.22 * wind;
    pose.rotation.x = -0.24 * wind + 0.32 * rush + 0.06 * walk;
    parts.body.position.y = rest.body.y + breathe * 0.012;
    parts.body.rotation.y = swing * 0.14;
    parts.head.rotation.x = 0.2 * wind - 0.2 * rush;
    parts.head.rotation.y = (1 - walk) * (1 - wind) * Math.sin(life * 0.6) * 0.25 - swing * 0.1;
    const legs = 0.75 + 0.35 * rush;
    parts.leg_l.rotation.x = swing * legs + 0.2 * wind;
    parts.leg_r.rotation.x = -swing * legs - 0.35 * wind;
    parts.arm_l.rotation.x = -swing * 0.6 + 0.9 * wind + 0.5 * rush + breathe * 0.03;
    parts.arm_r.rotation.x = swing * 0.6 + 0.9 * wind + 0.5 * rush - breathe * 0.03;
  }

  /** 岩の敵: 溜めの間に丸まり、突進では転がる。突進のあとは丸まったまま止まり、硬直の終わりに起き上がる */
  poseBall(node, enemy, dt) {
    const { parts, rest, pose } = node;
    const rolling = enemy.state === EnemyState.CHARGE;
    const dazed = enemy.state === EnemyState.DAZE;
    const lying = dazed && enemy.until - this.game.enemies.now > GET_UP_SECONDS;
    const target = rolling || lying || enemy.state === EnemyState.WINDUP ? 1 : 0;
    node.tuck += Math.sign(target - node.tuck) * Math.min(Math.abs(target - node.tuck), dt * 3);
    const { tuck } = node;
    const isBall = tuck > SWAP_AT;
    parts.ball.setEnabled(isBall);
    for (const name of ['body', 'leg_l', 'leg_r']) {
      const part = parts[name];
      part.setEnabled(!isBall);
      // 手足を球の真ん中へ引き寄せて縮む
      part.scaling.setAll(1 - tuck * 0.45);
      part.position.x = rest[name].x * (1 - tuck * 0.6);
      part.position.y = rest[name].y + (rest.ball.y - rest[name].y) * tuck * 0.6;
    }
    if (!isBall) {
      node.roll = 0;
      return;
    }
    // 溜めの間は後ろへ少し回って力をため、突進では進んだ距離だけ転がる
    // 止まったあとは、揺れ戻りながら顔が前に来る向きで落ち着く
    if (rolling) node.roll += (enemy.speed * dt) / rest.ball.y;
    else if (enemy.state === EnemyState.WINDUP) node.roll -= dt * 1.2;
    else node.roll += (Math.round(node.roll / TURN) * TURN - node.roll) * Math.min(1, dt * 5);
    parts.ball.rotation.x = node.roll;
    parts.ball.scaling.setAll(0.85 + 0.15 * Math.min(1, (tuck - SWAP_AT) / (1 - SWAP_AT)));
    pose.rotation.x = 0;
    pose.position.y = 0;
  }

  /** 水辺の獣: 4本脚。水を飲むときは首を下げ、溜めでは頭を低く構える */
  poseBeast({ parts, pose, phase, life, walk, wind, rush, drink }) {
    const swing = Math.sin(phase * 1.2) * walk;
    pose.position.x = wind * Math.sin(life * 50) * 0.012;
    pose.position.y = Math.abs(Math.sin(phase * 1.2)) * 0.05 * walk - 0.05 * wind;
    pose.position.z = -0.15 * wind;
    pose.rotation.x = 0.1 * wind + 0.07 * Math.sin(phase * 2.4) * rush;
    const legs = 0.5 + 0.35 * rush;
    parts.leg_fl.rotation.x = swing * legs - 0.25 * wind;
    parts.leg_br.rotation.x = swing * legs + 0.2 * wind;
    parts.leg_fr.rotation.x = -swing * legs - 0.25 * wind;
    parts.leg_bl.rotation.x = -swing * legs + 0.2 * wind;
    const sip = drink * Math.sin(life * 5) * 0.04;
    parts.head.rotation.x = drink * 1.25 + sip + wind * 0.5 + rush * 0.4 + Math.sin(phase * 2.4) * 0.05 * walk;
    parts.head.rotation.y = (1 - drink) * (1 - walk) * (1 - wind) * Math.sin(life * 0.7) * 0.3;
    parts.tail.rotation.y = Math.sin(life * (walk > 0.5 ? 7 : 2.5)) * 0.3;
  }
}
