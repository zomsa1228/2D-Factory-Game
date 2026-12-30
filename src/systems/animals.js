/**
 * animals.js
 * 家畜（2026-12-05）。名前と見た目は仮（あとでこの世界の生き物に差し替える）。
 *
 * - 2頭がそれぞれ好きな作物を食べると子どもが1頭生まれる。食べた親は5分（仮）たつまで次の繁殖ができない。
 *   子どもは20分（仮）で大人になる。近く（8マス以内）に同じ家畜が8頭以上いると増えない（柵の広さの工夫どころ）。
 * - 攻撃で倒すと品物を落とす（地面の落とし物の山）。子どもは何も落とさない。
 * - ダメージを受けると、攻撃された向きと反対へ2秒ほど走って逃げ、そのあと普段の歩き方に戻る。反撃はしない。
 * - 柵・壁・設備は越えない。柵の扉が開いていても自分からは出ない。プレイヤーが体で押すと動く（開いた扉も通れる）。
 * - 巨大Hubの敷地には、押しても入らない。中にいたら出入口のすぐ外へ移る（giantHub.js）。
 * - 鶏は生きている間、5〜10分ごとに卵を1つ落とす。
 */
const cellKey = (x, z) => `${x},${z}`;

export const ANIMALS = {
  cow: { name: '牛', food: ['wheat'], hp: 40, drops: [['raw_meat', 1, 3], ['leather', 0, 2]], speed: 0.9, size: 1 },
  sheep: { name: '羊', food: ['wheat'], hp: 40, drops: [['raw_meat', 1, 2], ['wool', 1, 1]], speed: 0.9, size: 0.85 },
  pig: { name: '豚', food: ['carrot', 'potato'], hp: 40, drops: [['raw_meat', 1, 3]], speed: 0.9, size: 0.8 },
  chicken: { name: '鶏', food: ['seeds'], hp: 16, drops: [['raw_meat', 1, 1], ['feather', 0, 2]], speed: 1.1, size: 0.45, eggs: true },
};

const BREED_COOLDOWN = 300;
const GROW_SECONDS = 1200;
const LOVE_SECONDS = 30;
const HERD_LIMIT = 8;

/** 家畜の餌になる物か */
export function isFeed(item) {
  return Object.values(ANIMALS).some((def) => def.food.includes(item));
}

export class AnimalSystem {
  constructor(game, farm) {
    this.game = game;
    this.farm = farm;
    /** id → animal */
    this.list = new Map();
    this.nextId = 1;
    this.version = 0;
    this.timer = 0;
  }

  get factory() {
    return this.game.factory;
  }

  get now() {
    return this.game.loop.tickCount / this.game.data.config.simulation.ticksPerSecond;
  }

  reset() {
    this.list.clear();
    this.nextId = 1;
    this.version += 1;
  }

  spawn(type, x, z, { adult = true } = {}) {
    const def = ANIMALS[type];
    if (!def) return null;
    const id = `a${this.nextId}`;
    this.nextId += 1;
    const animal = {
      id,
      type,
      x,
      z,
      y: this.factory.floorBelow(x, z, this.factory.groundTop(Math.floor(x), Math.floor(z)) + 0.5),
      heading: Math.random() * Math.PI * 2,
      hp: def.hp,
      grownAt: adult ? 0 : this.now + GROW_SECONDS,
      breedReadyAt: 0,
      loveUntil: 0,
      fleeUntil: 0,
      flee: null,
      target: null,
      idleUntil: this.now + Math.random() * 3,
      nextEggAt: def.eggs ? this.now + 300 + Math.random() * 300 : 0,
      hitAt: -9,
    };
    this.list.set(id, animal);
    this.version += 1;
    return animal;
  }

  /** 見た目の大きさ（子どもは小さい） */
  sizeOf(animal) {
    return ANIMALS[animal.type].size * (this.isAdult(animal) ? 1 : 0.6);
  }

  isAdult(animal) {
    return this.now >= (animal.grownAt ?? 0);
  }

  /** 家畜が自分で入れないマス（柵・扉・設備・水・ワールドの外・高い段）。pushed は押されたとき（開いた扉は通れる） */
  cellBlocked(fromX, fromZ, cx, cz, y, pushed = false) {
    const factory = this.factory;
    if (!factory.grid.isInside(cx, cz)) return true;
    if (factory.giantHub.bansMob(cx, cz, y)) return true; // Hub の中へは、押されても入らない
    if (factory.walls.blocksFlow(fromX, fromZ, cx, cz, y)) return true;
    const floor = factory.floorBelow(cx + 0.5, cz + 0.5, y + 0.6);
    if (floor > y + 0.55 || floor < y - 1.2) return true;
    if (factory.walkBlocked(cx, cz, floor, 0.4, 1.0)) {
      if (!pushed) return true;
      const id = factory.space.get(cx, Math.floor(floor), cz);
      const building = id ? factory.buildings.get(id) : null;
      const def = building ? this.game.data.buildings.get(building.typeId) : null;
      if (!(def?.gate && building.open)) return true;
    }
    if (!pushed) {
      // 自分からは柵の扉のマスに入らない（開いていても）
      const id = factory.space.get(cx, Math.floor(floor), cz);
      const building = id ? factory.buildings.get(id) : null;
      if (building && this.game.data.buildings.get(building.typeId)?.kind === 'fence') return true;
    }
    return false;
  }

  /** (dx, dz) だけ動こうとする。壁や柵で止まる */
  tryMove(animal, dx, dz, pushed = false) {
    const nx = animal.x + dx;
    const nz = animal.z + dz;
    const ox = Math.floor(animal.x);
    const oz = Math.floor(animal.z);
    const cx = Math.floor(nx);
    const cz = Math.floor(nz);
    if (cx !== ox || cz !== oz) {
      // 斜めにまたぐときは、x と z を1つずつ確かめる
      if (cx !== ox && cz !== oz) {
        if (this.cellBlocked(ox, oz, cx, oz, animal.y, pushed) || this.cellBlocked(cx, oz, cx, cz, animal.y, pushed)) return false;
      } else if (this.cellBlocked(ox, oz, cx, cz, animal.y, pushed)) return false;
    }
    animal.x = nx;
    animal.z = nz;
    animal.y = this.factory.floorBelow(nx, nz, animal.y + 0.6);
    return true;
  }

  animalInCell(x, z) {
    for (const animal of this.list.values()) if (Math.floor(animal.x) === x && Math.floor(animal.z) === z) return animal;
    return null;
  }

  /** 餌をやる。食べたら true */
  /** 今その餌を食べるか（子はいつでも、大人は繁殖の合間だけ） */
  canFeed(animal, item) {
    if (!ANIMALS[animal.type].food.includes(item)) return false;
    return !this.isAdult(animal) || (this.now >= animal.breedReadyAt && this.now >= animal.loveUntil);
  }

  feed(animal, item) {
    if (!this.canFeed(animal, item)) return false;
    const now = this.now;
    if (!this.isAdult(animal)) {
      animal.grownAt = Math.max(now, animal.grownAt - GROW_SECONDS * 0.1);
      animal.fedAt = now;
      this.version += 1;
      return true;
    }
    animal.loveUntil = now + LOVE_SECONDS;
    animal.fedAt = now;
    this.version += 1;
    this.game.events.emit('farm:feed', { animal });
    return true;
  }

  /**
   * 発砲の音（銃とサイトの置き換え 2026-12-10）: 気づかれる距離（マス）の中の家畜は音から離れるように逃げる。
   * 距離はマズルのアタッチメントで変わる（何も付けないと60、サプレッサーで短くなる）
   */
  hearShot(from, range) {
    if (!from || !(range > 0)) return 0;
    let count = 0;
    for (const animal of this.list.values()) {
      const dx = animal.x - from.x;
      const dz = animal.z - from.z;
      const distance = Math.hypot(dx, dz);
      if (distance > range) continue;
      const length = distance || 1;
      animal.flee = { x: dx / length, z: dz / length };
      animal.fleeUntil = Math.max(animal.fleeUntil ?? 0, this.now + 1.5 + (1 - distance / range) * 1.5);
      animal.target = null;
      count += 1;
    }
    return count;
  }

  /** ダメージ。倒れたら品物を落とす */
  damage(animal, amount, from) {
    animal.hp -= amount;
    animal.hitAt = this.now;
    const dx = animal.x - (from?.x ?? animal.x);
    const dz = animal.z - (from?.z ?? animal.z + 1);
    const length = Math.hypot(dx, dz) || 1;
    animal.flee = { x: dx / length, z: dz / length };
    animal.fleeUntil = this.now + 2;
    animal.target = null;
    if (animal.hp > 0) return false;
    this.list.delete(animal.id);
    this.version += 1;
    if (this.isAdult(animal)) {
      const cx = Math.floor(animal.x);
      const cz = Math.floor(animal.z);
      for (const [item, min, max] of ANIMALS[animal.type].drops) {
        const count = min + Math.floor(Math.random() * (max - min + 1));
        if (count > 0) this.farm.dropItem(cx, cz, item, count, animal.y);
      }
    }
    this.game.events.emit('farm:animalDown', { animal });
    return true;
  }

  /** 巨大Hubの中にいたら、出入口のすぐ外へ移す（建てたとき・前のセーブ） */
  leaveHub(animal) {
    const { giantHub } = this.factory;
    if (!giantHub.bansMob(animal.x, animal.z, animal.y)) return;
    const spot = giantHub.spotOutside(animal, (x, z) => this.animalInCell(x, z));
    if (spot) Object.assign(animal, spot, { target: null, fleeUntil: 0 });
  }

  tick(dt) {
    if (!this.list.size) return;
    const now = this.now;
    const player = this.game.player.position;
    for (const animal of this.list.values()) {
      this.leaveHub(animal);
      const def = ANIMALS[animal.type];
      let vx = 0;
      let vz = 0;
      if (now < animal.fleeUntil && animal.flee) {
        // 逃げる。壁・柵に当たったら沿って逃げる（向きを90°ずつ変える）
        const speed = 3.2;
        if (!this.tryMove(animal, animal.flee.x * speed * dt, animal.flee.z * speed * dt)) {
          const alt = [{ x: -animal.flee.z, z: animal.flee.x }, { x: animal.flee.z, z: -animal.flee.x }];
          const pick = alt.find((dir) => this.tryMove(animal, dir.x * speed * dt, dir.z * speed * dt));
          if (pick) animal.flee = pick;
        }
        animal.heading = Math.atan2(animal.flee.x, animal.flee.z);
        animal.moving = true;
        continue;
      }
      // 繁殖の相手へ寄る
      if (now < animal.loveUntil) {
        const partner = this.partnerOf(animal);
        if (partner) animal.target = { x: partner.x, z: partner.z };
      }
      if (!animal.target && now >= animal.idleUntil) {
        const angle = Math.random() * Math.PI * 2;
        const distance = 1 + Math.random() * 3;
        animal.target = { x: animal.x + Math.sin(angle) * distance, z: animal.z + Math.cos(angle) * distance };
      }
      animal.moving = false;
      if (animal.target) {
        const dx = animal.target.x - animal.x;
        const dz = animal.target.z - animal.z;
        const length = Math.hypot(dx, dz);
        if (length < 0.2) {
          animal.target = null;
          animal.idleUntil = now + 2 + Math.random() * 5;
        } else {
          const speed = def.speed * (this.isAdult(animal) ? 1 : 1.2);
          vx = (dx / length) * speed * dt;
          vz = (dz / length) * speed * dt;
          if (this.tryMove(animal, vx, vz)) {
            animal.heading = Math.atan2(dx, dz);
            animal.moving = true;
          } else {
            animal.target = null;
            animal.idleUntil = now + 1 + Math.random() * 2;
          }
        }
      }
      // プレイヤーが体で押す
      const px = animal.x - player.x;
      const pz = animal.z - player.z;
      const reach = 0.35 + 0.4 * def.size;
      const distance = Math.hypot(px, pz);
      if (distance < reach && Math.abs(animal.y - player.y) < 1) {
        const push = reach - distance;
        const nx = distance > 1e-4 ? px / distance : 1;
        const nz = distance > 1e-4 ? pz / distance : 0;
        this.tryMove(animal, nx * push, nz * push, true);
      }
    }
    this.timer += dt;
    if (this.timer >= 1) {
      this.timer -= 1;
      this.secondStep(now);
    }
  }

  partnerOf(animal) {
    let best = null;
    for (const other of this.list.values()) {
      if (other === animal || other.type !== animal.type || this.now >= other.loveUntil || !this.isAdult(other)) continue;
      const distance = Math.hypot(other.x - animal.x, other.z - animal.z);
      if (distance < 8 && (!best || distance < best.distance)) best = { other, distance };
    }
    return best?.other ?? null;
  }

  secondStep(now) {
    for (const animal of this.list.values()) {
      if (!this.isAdult(animal)) continue;
      if (ANIMALS[animal.type].eggs && now >= animal.nextEggAt) {
        animal.nextEggAt = now + 300 + Math.random() * 300;
        this.farm.dropItem(Math.floor(animal.x), Math.floor(animal.z), 'egg', 1, animal.y);
      }
      if (now >= animal.loveUntil) continue;
      const partner = this.partnerOf(animal);
      if (!partner || Math.hypot(partner.x - animal.x, partner.z - animal.z) > 1.6) continue;
      const crowd = [...this.list.values()].filter((other) => other.type === animal.type && Math.hypot(other.x - animal.x, other.z - animal.z) <= 8).length;
      if (crowd >= HERD_LIMIT) continue;
      for (const parent of [animal, partner]) {
        parent.loveUntil = 0;
        parent.breedReadyAt = now + BREED_COOLDOWN;
      }
      // 親の間が Hub の角にかかるときは、子どもは親のいる所に生まれる
      const middle = { x: (animal.x + partner.x) / 2, z: (animal.z + partner.z) / 2 };
      const { x, z } = this.factory.giantHub.bansMob(middle.x, middle.z, animal.y) ? animal : middle;
      this.spawn(animal.type, x, z, { adult: false });
      this.game.events.emit('farm:breed', { animal });
    }
  }

  /** 新しいワールド（と農場より前のセーブ）: 近くの開けた所に家畜の群れを置く */
  spawnInitialHerds(center, random = Math.random) {
    const factory = this.factory;
    const types = ['cow', 'sheep', 'pig', 'chicken'];
    let made = 0;
    for (let attempt = 0; attempt < 80 && made < 4; attempt += 1) {
      const angle = random() * Math.PI * 2;
      const distance = 14 + random() * 26;
      const x = Math.floor(center.x + Math.sin(angle) * distance);
      const z = Math.floor(center.z + Math.cos(angle) * distance);
      const free = (cx, cz) => factory.grid.isInside(cx, cz) && !factory.giantHub.contains(cx, cz) && !factory.grid.get(cx, cz) && factory.slopeDirAt(cx, cz) < 0;
      let ok = true;
      for (let dx = -1; dx <= 1 && ok; dx += 1) for (let dz = -1; dz <= 1 && ok; dz += 1) ok = free(x + dx, z + dz);
      if (!ok) continue;
      const type = types[made % types.length];
      const count = 3 + Math.floor(random() * 2);
      for (let i = 0; i < count; i += 1) this.spawn(type, x + 0.5 + (random() - 0.5) * 2, z + 0.5 + (random() - 0.5) * 2);
      made += 1;
    }
  }

  toJSON() {
    const now = this.now;
    return [...this.list.values()].map((a) => ({
      type: a.type, x: +a.x.toFixed(2), z: +a.z.toFixed(2), y: a.y, hp: a.hp, heading: +a.heading.toFixed(2),
      grow: Math.max(0, Math.round(a.grownAt - now)), breed: Math.max(0, Math.round(a.breedReadyAt - now)),
      egg: a.nextEggAt ? Math.max(0, Math.round(a.nextEggAt - now)) : 0,
    }));
  }

  loadFrom(list) {
    this.reset();
    const now = this.now;
    for (const entry of list) {
      const animal = this.spawn(entry.type, entry.x, entry.z, { adult: true });
      if (!animal) continue;
      animal.hp = entry.hp ?? animal.hp;
      animal.heading = entry.heading ?? 0;
      if (typeof entry.y === 'number') animal.y = entry.y;
      animal.grownAt = entry.grow ? now + entry.grow : 0;
      animal.breedReadyAt = entry.breed ? now + entry.breed : 0;
      if (entry.egg) animal.nextEggAt = now + entry.egg;
    }
  }
}

export { cellKey as animalCellKey };
