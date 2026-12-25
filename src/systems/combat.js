/**
 * combat.js
 * 戦闘・射撃（仕様8-6）のルール側。
 *
 * - 攻撃方向は360度自由。移動方向とは独立。
 * - 単発武器: 押している間に照準を合わせ、離した瞬間に1発。連射武器: 押している間、間隔ごとに発射。
 *   近接武器（短剣・剣）は押した瞬間に振る（仕様は近接の操作を定めていないので仮）。
 * - 射撃の命中は「画面上で当たって見えるか」を優先する（仕様8-6）。判定そのものは描画側の
 *   screenHitTest（弾の線分と標的を画面に投影して比べる）に任せ、ここではダメージと再出現を扱う。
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
  eat(itemId, equip, tick) {
    if (this.player.health >= this.player.maxHealth) return { ok: false, reason: '体力は満タンです' };
    if (this.inventory.remove(itemId, 1) < 1) return { ok: false, reason: 'もう持っていません' };
    this.player.heal(equip.heal ?? 30);
    this.setCooldown(tick, equip);
    return { ok: true };
  }

  tick(tick) {
    for (const [id, upTick] of this.down) {
      if (tick < upTick) continue;
      this.down.delete(id);
      const building = this.factory.buildings.get(id);
      if (building) building.hp = this.maxHp(building);
    }
  }
}

export function normalizeAngle(angle) {
  let a = angle;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}
