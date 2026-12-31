/**
 * combat.js
 * 戦闘・射撃（仕様8-6）のルール側。
 *
 * - 攻撃方向は360度自由。移動方向とは独立。
 * - 単発武器: 押している間に照準を合わせ、離した瞬間に1発。連射武器: 押している間、間隔ごとに発射。
 *   近接武器（短剣・剣）は押した瞬間に振る（仕様は近接の操作を定めていないので仮）。
 * - 弾と矢は Projectiles が銃口から実際に飛ばし、飛んだ先で当たりを決める（仕様 #829）。三人称で「狙った線の上に
 *   相手がいるか」だけは、画面上で重なって見えるか（描画側の screenHitTest、仕様8-6）で決める。
 * - 攻撃できる相手は、練習用の標的（設備 kind: target）・家畜（animals.js）・敵（enemies.js）。
 *   どれも { id, center, radius } の形にそろえ、building / animal / enemy で見分ける。
 * - 攻撃間隔などの時間はシミュレーションのTickで数える。
 */
export class Combat {
  constructor(gameData, factory, player, inventory, events) {
    this.data = gameData;
    this.factory = factory;
    this.player = player;
    this.inventory = inventory;
    this.events = events;
    this.config = gameData.config.combat;
    this.tps = gameData.config.simulation.ticksPerSecond;
    this.readyTick = 0; // この Tick 以降に次の攻撃ができる
    this.down = new Map(); // 倒れている標的 id -> 起き上がる Tick
    this.motion = new WeakMap(); // 動く相手 -> { x, y, z, vx, vy, vz }（弾の先読み用）
  }

  canAct(tick) {
    return tick >= this.readyTick;
  }

  setCooldown(tick, equip) {
    this.readyTick = tick + Math.max(1, Math.round((equip.cooldownSeconds ?? 0.3) * this.tps));
  }

  /** 攻撃できる相手の一覧。canHit があれば、洞窟の岩の向こうなどを除く */
  targets() {
    const list = [];
    for (const building of this.factory.buildings.values()) {
      const def = this.data.buildings.get(building.typeId);
      if (def?.kind !== 'target' || this.down.has(building.id)) continue;
      list.push({ id: building.id, building, center: { x: building.x + 0.5, y: (building.y ?? 0) + 1.36, z: building.z + 0.5 }, radius: 0.48 });
    }
    // 家畜（2026-12-05）。自分で狙って当てる（ロックオンはしない）
    const animals = this.farm?.animals;
    if (animals) {
      for (const animal of animals.list.values()) {
        const size = animals.sizeOf?.(animal) ?? 1;
        list.push({ id: `a:${animal.id}`, animal, center: { x: animal.x, y: (animal.y ?? 0) + 0.6 * size, z: animal.z }, radius: 0.45 * size + 0.1 });
      }
    }
    if (this.enemies) {
      for (const enemy of this.enemies.list.values()) {
        const { height } = this.enemies.types[enemy.type];
        list.push({ id: `e:${enemy.id}`, enemy, center: { x: enemy.x, y: enemy.y + height * 0.5, z: enemy.z }, radius: height * 0.42 });
      }
    }
    return this.canHit ? list.filter((target) => this.canHit(target)) : list;
  }

  maxHp(building) {
    return this.data.buildings.get(building.typeId)?.hp ?? 100;
  }

  damage(target, amount, tick) {
    if (target.animal) {
      const killed = this.farm.animals.damage(target.animal, amount, this.player.position);
      this.events.emit('combat:hit', { target, amount, killed });
      return killed;
    }
    if (target.enemy) {
      const killed = this.enemies.damage(target.enemy, amount);
      this.events.emit('combat:hit', { target, amount, killed });
      return killed;
    }
    const building = target.building;
    if (building.hp === undefined) building.hp = this.maxHp(building);
    building.hp = Math.max(0, building.hp - amount);
    building.lastHitTick = tick;
    const killed = building.hp <= 0;
    if (killed) this.down.set(building.id, tick + Math.round(this.config.targetRespawnSeconds * this.tps));
    this.events.emit('combat:hit', { target, amount, killed });
    return killed;
  }

  /** 近接攻撃（剣・短剣）: 範囲攻撃。届く距離・振りの角度の中の相手すべてに当てる（2026-12-05 ユーザー「剣は範囲」） */
  melee(origin, angle, equip, tick) {
    const half = ((equip.arcDegrees ?? 90) * Math.PI) / 360;
    const hits = [];
    for (const target of this.targets()) {
      const dx = target.center.x - origin.x;
      const dz = target.center.z - origin.z;
      const distance = Math.hypot(dx, dz) - target.radius;
      if (distance > equip.range) continue;
      const diff = Math.abs(normalizeAngle(Math.atan2(dx, dz) - angle));
      if (diff > half && distance > 0.3) continue;
      hits.push(target);
    }
    this.setCooldown(tick, equip);
    for (const target of hits) this.damage(target, equip.damage, tick);
    return hits[0] ?? null;
  }

  /** 槍: 向いた方向へ一直線に突き、最初に当たった1体だけ（2026-12-05 ユーザー「槍は単体」） */
  thrust(origin, angle, equip, tick) {
    const target = this.thrustTarget(origin, angle, equip);
    this.setCooldown(tick, equip);
    if (target) this.damage(target, equip.damage, tick);
    return target;
  }

  /** 向いた方向の一直線（range まで、左右 width）で、最初に当たる1体 */
  thrustTarget(origin, angle, equip) {
    const dirX = Math.sin(angle);
    const dirZ = Math.cos(angle);
    let best = null;
    for (const target of this.targets()) {
      const dx = target.center.x - origin.x;
      const dz = target.center.z - origin.z;
      const along = dx * dirX + dz * dirZ;
      if (along < -target.radius || along > equip.range + target.radius) continue;
      const side = Math.abs(dx * dirZ - dz * dirX);
      if (side > (equip.width ?? 0.4) + target.radius) continue;
      if (!best || along < best.along) best = { target, along };
    }
    return best?.target ?? null;
  }

  /** 回復用の食事を1つ使う */
  eat(itemId, equip, tick, hotbar) {
    if (this.player.health >= this.player.maxHealth) return { ok: false, reason: '体力は満タンです' };
    if (hotbar.consume(itemId, 1) < 1) return { ok: false, reason: 'もう持っていません' };
    this.player.heal(equip.heal ?? 30);
    this.setCooldown(tick, equip);
    return { ok: true };
  }

  /** 相手の動く速さ（毎秒マス） */
  velocityOf(target) {
    const m = this.motion.get(target?.enemy ?? target?.animal);
    return m ? { x: m.vx, y: m.vy, z: m.vz } : { x: 0, y: 0, z: 0 };
  }

  trackMotion(list) {
    for (const body of list.values()) {
      const { x, z } = body;
      const y = body.y ?? 0;
      const m = this.motion.get(body);
      if (!m) {
        this.motion.set(body, { x, y, z, vx: 0, vy: 0, vz: 0 });
        continue;
      }
      m.vx += ((x - m.x) * this.tps - m.vx) * 0.3;
      m.vy += ((y - m.y) * this.tps - m.vy) * 0.3;
      m.vz += ((z - m.z) * this.tps - m.vz) * 0.3;
      m.x = x;
      m.y = y;
      m.z = z;
    }
  }

  tick(tick) {
    if (this.farm?.animals) this.trackMotion(this.farm.animals.list);
    if (this.enemies) this.trackMotion(this.enemies.list);
    for (const [id, upTick] of this.down) {
      if (tick < upTick) continue;
      this.down.delete(id);
      const building = this.factory.buildings.get(id);
      if (building) building.hp = this.maxHp(building);
    }
  }
}

const FLIGHT_STEP = 1 / 60; // 弾の通り道を区切る時間（秒）
const LOST_DISTANCE = 200; // 何にも当たらない弾・矢を消す距離（マス。画面に見えない遠さ。地形がまだ作られていない所でも消す）

/**
 * 飛んでいる弾と矢（仕様 #829）。銃口から出て、重力で落ちながら飛び、地形・建物・相手に当たって止まる。
 * 狙いは、目の線の上の距離 d（見えている物まで。zeroOf が上限）の点を弾が通る向きに自動で合わせる。
 * 射程より先では相手に当たらず、落ちるだけになる。
 */
export class Projectiles {
  constructor(game) {
    this.game = game;
    this.config = game.data.config.combat.ballistics;
    this.list = [];
  }

  /** 自動で狙いを合わせる距離の上限 */
  zeroOf(equip) {
    if (equip.type === 'bow') return this.config.arrow.zero;
    return equip.type === 'shotgun' || equip.laser ? equip.range : equip.range * this.config.zeroRatio;
  }

  speedOf(equip, charge = 1) {
    const { arrow, speeds } = this.config;
    return equip.type === 'bow' ? arrow.min + (arrow.max - arrow.min) * charge : speeds[equip.ammo];
  }

  /** from から出て点 to を通る、低い方の弾道の速度 */
  launch(from, to, speed) {
    const { gravity } = this.config;
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const dz = to.z - from.z;
    const flat = Math.hypot(dx, dz);
    const length = Math.hypot(flat, dy) || 1;
    const v2 = speed * speed;
    const root = v2 * v2 - gravity * (gravity * flat * flat + 2 * dy * v2);
    if (flat < 1e-3 || root < 0) return { x: (dx / length) * speed, y: (dy / length) * speed, z: (dz / length) * speed };
    const angle = Math.atan2(v2 - Math.sqrt(root), gravity * flat);
    const across = (Math.cos(angle) * speed) / flat;
    return { x: dx * across, y: Math.sin(angle) * speed, z: dz * across };
  }

  /**
   * 1回の発射。dirs は弾ごとの向き（ばらつき込み、長さ1）。
   * @param {{ equip, muzzle, eye, dirs, seen: number, lead: object|null, charge?: number, zero?: number }} shot
   *   seen = 狙いの線で見えている物までの距離、lead = 動きを先読みする相手（補助なしは null）、zero = 自動で狙いを合わせる距離の上限
   */
  fire({ equip, muzzle, eye, dirs, seen, lead = null, charge = 1, zero = this.zeroOf(equip) }) {
    const speed = this.speedOf(equip, charge);
    const volley = { equip, left: dirs.length, hit: false };
    const shift = this.game.combat.velocityOf(lead);
    const targets = this.game.combat.targets();
    for (const dir of dirs) {
      // 銃口より手前の物を狙っても、後ろへは飛ばさない
      const along = (muzzle.x - eye.x) * dir.x + (muzzle.y - eye.y) * dir.y + (muzzle.z - eye.z) * dir.z;
      const d = Math.max(Math.min(seen, zero), along + 0.5);
      const seconds = Math.max(0, d - along) / speed;
      const to = { x: eye.x + dir.x * d + shift.x * seconds, y: eye.y + dir.y * d + shift.y * seconds, z: eye.z + dir.z * d + shift.z * seconds };
      const shot = { volley, equip, eye, from: muzzle, at: muzzle, velocity: this.launch(muzzle, to, speed), done: false };
      this.list.push(shot);
      // 目と銃口の間に、もう壁や相手がある
      this.sweep(shot, eye, muzzle, targets);
    }
  }

  /** a から b まで進める。途中で当たれば止める */
  sweep(shot, a, b, targets) {
    const { combat, factory, loop } = this.game;
    const { eye, equip } = shot;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const dz = b.z - a.z;
    const length = Math.hypot(dx, dy, dz);
    if (length < 1e-6) return;
    const reach = factory.shotReach(a, b);
    const point = (t) => ({ x: a.x + dx * t, y: a.y + dy * t, z: a.z + dz * t });
    const flown = (p) => Math.hypot(p.x - eye.x, p.y - eye.y, p.z - eye.z);
    let best = null;
    if (flown(a) <= equip.range) {
      for (const target of targets) {
        const t = sphereEntry(a, dx / length, dy / length, dz / length, target) / length;
        if (t > reach || (best && t >= best.t) || flown(point(t)) > equip.range) continue;
        best = { target, t };
      }
    }
    shot.from = a;
    shot.at = point(best ? best.t : reach);
    if (!best && reach === 1) return;
    shot.done = true;
    const { volley } = shot;
    if (best) {
      volley.hit = true;
      const far = equip.type === 'shotgun' ? flown(shot.at) - (equip.falloffRange ?? 6) : 0;
      const falloff = far <= 0 ? 1 : Math.max(0.3, 1 - far / (equip.range - (equip.falloffRange ?? 6)));
      const killed = combat.damage(best.target, Math.max(1, Math.round(equip.damage * falloff)), loop.tickCount);
      if (killed) targets.splice(targets.indexOf(best.target), 1);
      this.game.renderer.effects.spark(shot.at);
    }
    volley.left -= 1;
    if (volley.left === 0) this.game.events.emit('combat:landed', { equip, hit: volley.hit, at: shot.at });
  }

  /** 毎フレーム: 飛ばして、通った所を描く */
  update(deltaSeconds) {
    if (!this.list.length) return;
    const { effects } = this.game.renderer;
    const { terrain } = this.game.factory;
    const targets = this.game.combat.targets();
    const { gravity } = this.config;
    this.list = this.list.filter((shot) => {
      if (shot.done && shot.drawn) {
        effects.endShot(shot);
        return false;
      }
      const start = shot.at;
      for (let left = deltaSeconds; left > 1e-9 && !shot.done; left -= FLIGHT_STEP) {
        const step = Math.min(left, FLIGHT_STEP);
        const v = shot.velocity;
        const p = shot.at;
        const next = { x: p.x + v.x * step, y: p.y + (v.y - (gravity * step) / 2) * step, z: p.z + v.z * step };
        if (Math.hypot(next.x - shot.eye.x, next.y - shot.eye.y, next.z - shot.eye.z) > LOST_DISTANCE || terrain?.isLoaded?.(next.x, next.z) === false) shot.done = true;
        else this.sweep(shot, p, next, targets);
        v.y -= gravity * step;
      }
      effects.drawShot(shot, shot.done && shot.at === start ? shot.from : start);
      shot.drawn = true;
      return true;
    });
  }
}

/** a から向き (x, y, z) へ進む線が、相手の球に入るまでの距離。当たらなければ Infinity */
export function sphereEntry(a, x, y, z, target) {
  const { center } = target;
  const ox = center.x - a.x;
  const oy = center.y - a.y;
  const oz = center.z - a.z;
  const r = target.radius + 0.06; // 少しだけ甘く（見た目の輪郭と合わせる）
  const along = ox * x + oy * y + oz * z;
  const away = ox * ox + oy * oy + oz * oz;
  if (away <= r * r) return 0;
  const side = away - along * along;
  return along < 0 || side > r * r ? Infinity : along - Math.sqrt(r * r - side);
}

export function normalizeAngle(angle) {
  let a = angle;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}
