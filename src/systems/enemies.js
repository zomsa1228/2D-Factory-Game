/**
 * enemies.js
 * 場所ごとの敵（仕様 #774〜#777）。数値は data/systems/config.json の enemies（2026-12-24 ユーザー決定）。
 *
 * - 荒野・間欠泉の敵（hostile）: うろつく → 近づくと寄ってくる → 溜め（床が橙に光る。丸まる）→ 転がって突進 → 離れる → また溜めて突進。
 * - 水辺の獣: 水辺でうろつき、近づくと水と反対の陸へ逃げる。攻撃されると同じ突進で反撃し、counterCharges 回で逃げる。
 * - 追うのをやめたら元の場所（home）へ帰る。やめるのは、離れた・主人公が水に入った・乗り物に乗った・工場の範囲に阻まれたとき。
 * - 工場の範囲（factoryZone.js）には湧かず、入らない。後から設備が建って中に残った敵は外へ出ていく。
 * - 巨大Hubの敷地には、工場の範囲の広さに関係なく入らない。建ったとき中にいた敵は、出入口のすぐ外へ移す。
 * - 洞窟の敵（group: cave）: 開けた空間ごとに決まった数だけ湧く。奥ほど・珍しい鉱石の近くほど強い（level）。
 *   同じ洞窟の中どうしだけで気づき、岩の壁ごしには見えない。洞窟からは出ない。
 * - 音（#817）: ダッシュ・手での採掘や伐採・爆発・銃の音を聞くと、音の場所まで見に来る（水辺の獣は逃げる）。しゃがむと気づかれにくい。
 * - 位置はセーブに残さない。水には入らない（水中に敵はいない）。
 * - 見た目は render/enemyRenderer.js。攻撃を受ける側は combat.targets() の enemy。
 */
import { CaveField } from '../world/caves.js';
import { FactoryZone } from './factoryZone.js';

export const EnemyState = {
  IDLE: 'idle',
  APPROACH: 'approach',
  WINDUP: 'windup',
  CHARGE: 'charge',
  DAZE: 'daze',
  RETREAT: 'retreat',
  FLEE: 'flee',
  RETURN: 'return',
  INVESTIGATE: 'investigate',
  LEAVE_ZONE: 'leaveZone',
};

/** 主人公を襲っている間の状態 */
const FIGHTING = new Set([EnemyState.APPROACH, EnemyState.WINDUP, EnemyState.CHARGE, EnemyState.DAZE, EnemyState.RETREAT]);

const SPAWN_CHECK_SECONDS = 1;
const SPAWN_TRIES = 12;
/** 走る・チェーンソーのように続く音を、敵に聞かせる間隔（秒） */
const SOUND_SECONDS = 0.5;
const DIRECTIONS = Array.from({ length: 16 }, (_, i) => ({ x: Math.sin((i * Math.PI) / 8), z: Math.cos((i * Math.PI) / 8) }));
/** 進めないときに試す、向きのずらし方（ラジアン） */
const DETOURS = [0, 0.5, -0.5, 1, -1, 1.6, -1.6];

const flat = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

export class EnemySystem {
  constructor(game) {
    this.game = game;
    this.config = game.data.config.enemies;
    this.types = this.config.types;
    this.zone = new FactoryZone(game, this.config.zone);
    this.caveZone = new FactoryZone(game, { radius: this.config.zone.caveRadius, bridge: 0 }, true);
    /** id → enemy */
    this.list = new Map();
    this.nextId = 1;
    this.reset();
  }

  get factory() {
    return this.game.factory;
  }

  get now() {
    return this.game.loop.tickCount / this.game.data.config.simulation.ticksPerSecond;
  }

  /** 新しいワールド・読み込み: 全部消して湧き直す */
  reset() {
    this.list.clear();
    /** 倒した敵の枠が空く時刻 [{ group, at }] */
    this.waiting = [];
    /** 洞窟の開けた空間ごとの枠 「洞窟のID:空間の番号」→ [{ enemyId, readyAt }] */
    this.rooms = new Map();
    /** 洞窟の中の道のり（目的地のマス → 距離の関数） */
    this.routes = new Map();
    this.spawnTimer = 0;
    this.soundTimer = 0;
    this.playerSafeUntil = 0;
    this.zone.dirty = true;
    this.caveZone.dirty = true;
  }

  /* ---------------- 湧く ---------------- */

  /** この場所に湧く敵の種類。湧かない所なら null */
  typeAt(x, z) {
    const terrain = this.factory.terrain;
    const biome = terrain?.biomeAt?.(x, z)?.id;
    if (!biome) return null;
    for (const [type, def] of Object.entries(this.types)) {
      if (!def.biomes?.includes(biome)) continue;
      if (def.waterWithin && !this.waterDirection(x, z, def.waterWithin)) continue;
      return type;
    }
    return null;
  }

  /** range マス以内にある、いちばん近い水の方角。無ければ null */
  waterDirection(x, z, range) {
    for (let distance = 1; distance <= range; distance += 1) {
      for (const direction of DIRECTIONS) {
        if (this.factory.isWaterCell(Math.floor(x + direction.x * distance), Math.floor(z + direction.z * distance))) return direction;
      }
    }
    return null;
  }

  /** 洞窟の一覧（洞窟の無いワールドは null） */
  get caves() {
    return this.factory.terrain?.caves ?? null;
  }

  /** 主人公のいる洞窟のID。地上なら null */
  get playerCave() {
    const { x, y, z } = this.game.player.position;
    return this.caves?.caveAt(x, y, z)?.caveId ?? null;
  }

  /** 主人公と同じ側（地上か、同じ洞窟の中か）にいるか */
  sameSide(enemy) {
    return enemy.cave === this.playerCave;
  }

  /** 洞窟の岩にさえぎられずに見通せるか。地上ではいつも true */
  canSee(enemy, point) {
    if (!enemy.cave) return true;
    const from = { x: enemy.x, y: enemy.y + 1, z: enemy.z };
    const dx = point.x - from.x;
    const dz = point.z - from.z;
    const length = Math.hypot(dx, dz);
    return length < 0.5 || this.caves.clearDistance(from, { x: dx / length, y: 0, z: dz / length }, length) >= length;
  }

  /** 工場の範囲か。地上の敵は地上の設備と巨大Hubの敷地、洞窟の敵は洞窟の中の設備の範囲を見る */
  inZone(enemy, x = enemy.x, z = enemy.z) {
    if (enemy.cave) return this.caveZone.contains(x, z);
    return this.factory.giantHub.contains(x, z) || this.zone.contains(x, z);
  }

  canStand(x, z) {
    const { factory } = this;
    const cx = Math.floor(x);
    const cz = Math.floor(z);
    if (!factory.grid.isInside(cx, cz) || factory.isWaterCell(cx, cz)) return false;
    const y = factory.floorBelow(x, z, factory.groundTop(cx, cz) + 0.5);
    return !factory.walkBlocked(cx, cz, y, 0.4, 1.6);
  }

  /** 洞窟の (x, z) での強さ（config の levels の番号）。奥ほど強く、珍しい鉱石の近くはいつもいちばん強い */
  levelAt(def, info) {
    const last = def.levels.length - 1;
    if (info.rareDistance <= def.rareWithin) return last;
    return Math.min(last, Math.floor(info.depth * def.levels.length));
  }

  /** 湧かせる。cave があれば、その洞窟の床に置く */
  spawn(type, x, z, cave = null) {
    const def = this.types[type];
    if (!def) return null;
    const level = cave ? this.levelAt(def, this.caves.caveAt(x, cave.floorY, z)) : 0;
    const { hp, damage, drops } = def.levels ? def.levels[level] : def;
    const id = `e${this.nextId}`;
    this.nextId += 1;
    const cx = Math.floor(x);
    const cz = Math.floor(z);
    const enemy = {
      id,
      type,
      x,
      z,
      y: this.factory.floorBelow(x, z, (cave ? cave.floorY : this.factory.groundTop(cx, cz)) + 0.5),
      cave: cave?.id ?? null,
      level,
      damage,
      drops,
      home: { x, z },
      heading: Math.random() * Math.PI * 2,
      hp,
      state: EnemyState.IDLE,
      until: this.now + Math.random() * 3,
      target: null,
      moving: false,
      speed: 0,
      charges: 0,
      hitAt: -9,
      bornAt: this.now,
    };
    this.list.set(id, enemy);
    return enemy;
  }

  spawnStep() {
    const { player } = this.game;
    const { spawn } = this.config;
    const now = this.now;
    this.waiting = this.waiting.filter((slot) => slot.at > now);
    for (const enemy of this.list.values()) if (flat(enemy, player.position) > spawn.despawn) this.remove(enemy);
    this.caveSpawnStep();
    if (this.playerCave) return; // 地上の敵は、地上にいるときだけ湧く
    const room = {};
    for (const [group, max] of Object.entries(spawn.limits)) {
      const near = [...this.list.values()].filter((enemy) => this.types[enemy.type].group === group && flat(enemy, player.position) <= spawn.range).length;
      room[group] = max - near - this.waiting.filter((slot) => slot.group === group).length;
    }
    for (let i = 0; i < SPAWN_TRIES; i += 1) {
      const angle = Math.random() * Math.PI * 2;
      const distance = spawn.minDistance + Math.random() * (spawn.range - spawn.minDistance);
      const x = Math.floor(player.position.x + Math.sin(angle) * distance) + 0.5;
      const z = Math.floor(player.position.z + Math.cos(angle) * distance) + 0.5;
      const away = flat({ x, z }, player.position);
      if (away < spawn.minDistance || away > spawn.range) continue; // 範囲の外に置くと、数の上限から漏れる
      const type = this.typeAt(Math.floor(x), Math.floor(z));
      if (!type || room[this.types[type].group] <= 0) continue;
      if (this.inZone({ cave: null }, x, z) || !this.canStand(x, z)) continue;
      room[this.types[type].group] -= 1;
      this.spawn(type, x, z);
    }
  }

  /** 洞窟: 開けた空間ごとに、決まった数を湧かせる。見えている所には湧かない */
  caveSpawnStep() {
    const id = this.playerCave;
    if (!id) return;
    const { spawn } = this.config;
    const { position } = this.game.player;
    const cave = this.caves.regionCave(Math.floor(position.x), Math.floor(position.z));
    const [type, def] = Object.entries(this.types).find(([, { group }]) => group === 'cave');
    const { perRoom } = def;
    for (const room of cave.rooms) {
      if (flat(room, position) > spawn.range) continue;
      const key = `${id}:${room.id}`;
      if (!this.rooms.has(key)) {
        const count = perRoom.min + Math.floor(Math.random() * (perRoom.max - perRoom.min + 1));
        this.rooms.set(key, Array.from({ length: count }, () => ({ enemyId: null, readyAt: 0 })));
      }
      for (const slot of this.rooms.get(key)) {
        if (slot.enemyId || slot.readyAt > this.now) continue;
        const angle = Math.random() * Math.PI * 2;
        const reach = Math.sqrt(Math.random()) * (room.r - 1.5);
        const x = Math.floor(room.x + Math.cos(angle) * reach) + 0.5;
        const z = Math.floor(room.z + Math.sin(angle) * reach) + 0.5;
        if (this.caves.caveAt(x, cave.floorY, z)?.roomId !== room.id) continue;
        if (flat({ x, z }, position) < spawn.minDistance && this.canSee({ cave: id, x, y: cave.floorY, z }, position)) continue;
        if (this.caveZone.contains(x, z) || this.factory.walkBlocked(Math.floor(x), Math.floor(z), cave.floorY, 0.4, 1.6)) continue;
        const enemy = this.spawn(type, x, z, cave);
        enemy.slot = slot;
        slot.enemyId = enemy.id;
      }
    }
  }

  /** 遠くへ離れて消える。洞窟の枠はすぐ空く（倒したのではないので待たない） */
  remove(enemy) {
    this.list.delete(enemy.id);
    if (enemy.slot) enemy.slot.enemyId = null;
  }

  /* ---------------- 主人公との関係 ---------------- */

  /** 今、主人公を襲ってよいか */
  get playerExposed() {
    const { game } = this;
    return !game.creative && !game.driving && !game.riding && !game.player.swimming && game.player.health > 0;
  }

  /** 主人公に気づく距離。しゃがんでいる間は短い */
  get noticeRange() {
    return this.game.player.isCrouching ? this.config.crouchNoticeRange : this.config.noticeRange;
  }

  /** 気づいて襲い始められるか（工場の範囲にいる主人公は狙わない） */
  canNotice(enemy, range = this.noticeRange) {
    const { position } = this.game.player;
    return this.playerExposed && this.sameSide(enemy) && flat(enemy, position) <= range && !this.inZone(enemy, position.x, position.z) && this.canSee(enemy, position);
  }

  setState(enemy, state, seconds = 0) {
    enemy.state = state;
    enemy.until = this.now + seconds;
    enemy.target = null;
    enemy.stuckAt = null;
  }

  /** 襲い始める。水辺の獣は反撃のときだけ（charges を数え直す） */
  startFight(enemy) {
    enemy.charges = 0;
    if (!FIGHTING.has(enemy.state)) {
      this.setState(enemy, EnemyState.APPROACH);
      this.game.events.emit('enemy:notice', { enemy });
    }
  }

  /** 音（銃・爆発など）: 聞こえた敵は音の場所へ来る。水辺の獣は逃げる。洞窟の中では、歩いて届く近くの敵にしか聞こえない */
  hearSound(from, range) {
    if (!from || !(range > 0) || this.game.creative) return;
    const x = Math.floor(from.x);
    const z = Math.floor(from.z);
    // 音のした側（地上か、どの洞窟か）。置いた爆弾は、主人公と違う側で爆発することがある
    const cave = from.y == null ? this.playerCave : this.caves?.caveAt(from.x, from.y, from.z)?.caveId ?? null;
    let walkFrom = null;
    for (const enemy of this.list.values()) {
      if (enemy.cave !== cave) continue; // 岩をへだてた地上と洞窟の間では聞こえない
      if (flat(enemy, from) > range || FIGHTING.has(enemy.state) || enemy.state === EnemyState.LEAVE_ZONE) continue;
      if (cave) {
        walkFrom ??= this.caves.distancesTo(this.caves.regionCave(x, z), x, z);
        if (walkFrom(Math.floor(enemy.x), Math.floor(enemy.z)) > this.config.caveHearRange) continue;
      }
      if (this.types[enemy.type].group !== 'water') {
        // 続く音では、進めない時間（stuckAt）を数え直さない
        if (enemy.state !== EnemyState.INVESTIGATE) this.setState(enemy, EnemyState.INVESTIGATE);
        enemy.sound = { x: from.x, z: from.z };
      } else if (enemy.state !== EnemyState.FLEE) this.startFlee(enemy);
    }
  }

  /** 主人公が動いて出す音（kind = config の sounds の名前）。工場の範囲の中では、敵は聞きつけない */
  hearPlayer(kind) {
    if (!this.playerExposed) return;
    const { position } = this.game.player;
    if ((this.playerCave ? this.caveZone : this.zone).contains(position.x, position.z)) return;
    this.hearSound(position, this.config.sounds[kind]);
  }

  /** 爆発の音。工場の範囲の中でも聞こえる */
  hearExplosion(at) {
    this.hearSound(at, this.config.sounds.explosion);
  }

  /** 続く音: チェーンソーと、ダッシュ・スライディングの足音 */
  playerSoundStep() {
    const { player, chainsaw } = this.game;
    if (chainsaw?.running) this.hearPlayer('work');
    else if (player.isSliding || (player.wantsDash && player.horizontalSpeed > player.config.walkSpeed + 0.5)) this.hearPlayer('dash');
  }

  /** ダメージ。倒れたら品物を落とす。戻り値 = 倒したか */
  damage(enemy, amount) {
    const def = this.types[enemy.type];
    enemy.hp -= amount;
    enemy.hitAt = this.now;
    if (enemy.hp <= 0) {
      this.list.delete(enemy.id);
      if (enemy.slot) Object.assign(enemy.slot, { enemyId: null, readyAt: this.now + def.respawnSeconds });
      else this.waiting.push({ group: def.group, at: this.now + this.config.spawn.respawnSeconds });
      for (const { item, min, max } of enemy.drops) {
        const count = min + Math.floor(Math.random() * (max - min + 1));
        this.game.farm.dropItem(Math.floor(enemy.x), Math.floor(enemy.z), item, count, enemy.y);
      }
      this.game.events.emit('enemy:down', { enemy });
      return true;
    }
    if (enemy.state !== EnemyState.LEAVE_ZONE && this.canNotice(enemy, this.config.giveUpRange)) this.startFight(enemy);
    return false;
  }

  /* ---------------- 動く ---------------- */

  cellBlocked(fromX, fromZ, cx, cz, enemy) {
    const { factory } = this;
    const { y } = enemy;
    if (!factory.grid.isInside(cx, cz)) return true;
    if (!enemy.cave && factory.giantHub.contains(cx, cz)) return true; // Hub の中へは、どこからも入れない
    if (enemy.cave ? !this.caves.cell(cx, cz) : factory.isWaterCell(cx, cz)) return true; // 洞窟の敵は洞窟から出ない
    if (factory.walls.blocksFlow(fromX, fromZ, cx, cz, y)) return true;
    const floor = factory.floorBelow(cx + 0.5, cz + 0.5, y + 0.6);
    if (floor > y + 0.55 || floor < y - 1.2) return true;
    if (factory.walkBlocked(cx, cz, floor, 0.4, 1.6)) return true;
    // 外にいる敵は工場の範囲に入らない（中に残った敵は歩いて出られる）
    return this.inZone(enemy, cx + 0.5, cz + 0.5) && !this.inZone(enemy);
  }

  tryMove(enemy, dx, dz) {
    const nx = enemy.x + dx;
    const nz = enemy.z + dz;
    const ox = Math.floor(enemy.x);
    const oz = Math.floor(enemy.z);
    const cx = Math.floor(nx);
    const cz = Math.floor(nz);
    if (cx !== ox && cz !== oz) {
      if (this.cellBlocked(ox, oz, cx, oz, enemy) || this.cellBlocked(cx, oz, cx, cz, enemy)) return false;
    } else if ((cx !== ox || cz !== oz) && this.cellBlocked(ox, oz, cx, cz, enemy)) return false;
    enemy.x = nx;
    enemy.z = nz;
    enemy.y = this.factory.floorBelow(nx, nz, enemy.y + 0.6);
    return true;
  }

  /** 向き angle へ speed で歩く。ふさがっていたら少しずつ向きをずらして回り込む */
  walk(enemy, angle, speed, dt) {
    // 回り込んでいる間は、同じ側へ回り続ける（左右に迷って震えないように）
    const side = enemy.detour ?? 1;
    for (const offset of DETOURS) {
      const a = angle + offset * side;
      if (!this.tryMove(enemy, Math.sin(a) * speed * dt, Math.cos(a) * speed * dt)) continue;
      if (offset) enemy.detour = Math.sign(offset) * side;
      enemy.heading = a;
      enemy.moving = true;
      enemy.speed = speed;
      return true;
    }
    return false;
  }

  /** 目的地へ歩く。着いたら true。3秒近づけなければ 'stuck' */
  walkTo(enemy, point, speed, dt, near = 0.4) {
    const distance = flat(enemy, point);
    if (distance <= near) return true;
    if (!this.canSee(enemy, point)) return this.followRoute(enemy, point, speed, dt);
    this.walk(enemy, Math.atan2(point.x - enemy.x, point.z - enemy.z), speed, dt);
    if (!enemy.stuckAt || distance < enemy.stuckAt.distance - 0.5) enemy.stuckAt = { distance, at: this.now };
    return this.now - enemy.stuckAt.at > 3 ? 'stuck' : false;
  }

  /** 洞窟で、見えない目的地へ通路をたどって歩く。道が無ければ 'stuck' */
  followRoute(enemy, point, speed, dt) {
    const px = Math.floor(point.x);
    const pz = Math.floor(point.z);
    const key = `${px},${pz}`;
    if (!this.routes.has(key)) {
      if (this.routes.size > 12) this.routes.clear();
      this.routes.set(key, this.caves.distancesTo(this.caves.regionCave(px, pz), px, pz));
    }
    const distanceAt = this.routes.get(key);
    const x = Math.floor(enemy.x);
    const z = Math.floor(enemy.z);
    let best = distanceAt(x, z);
    let next = null;
    for (let dx = -1; dx <= 1; dx += 1) {
      for (let dz = -1; dz <= 1; dz += 1) {
        // 斜めは、角の両側があいているときだけ
        if (dx && dz && (distanceAt(x + dx, z) === Infinity || distanceAt(x, z + dz) === Infinity)) continue;
        const distance = distanceAt(x + dx, z + dz);
        if (distance >= best) continue;
        best = distance;
        next = { x: x + dx + 0.5, z: z + dz + 0.5 };
      }
    }
    enemy.stuckAt = null;
    if (!next) return 'stuck';
    this.walk(enemy, Math.atan2(next.x - enemy.x, next.z - enemy.z), speed, dt);
    return false;
  }

  /** 突進で通るマス。向き angle へ、幅 width・長さ length。壁・設備・水・工場の範囲の手前まで */
  chargePath(enemy, angle) {
    const { width, length } = this.config.charge;
    const dirX = Math.sin(angle);
    const dirZ = Math.cos(angle);
    // 実際に進める長さ
    const probe = { x: enemy.x, y: enemy.y, z: enemy.z, cave: enemy.cave };
    const step = 0.25;
    let reach = 0;
    while (reach < length && this.tryMove(probe, dirX * step, dirZ * step)) reach += step;
    // 敵の前から、通る帯に真ん中が入るマス
    const cells = [];
    const half = width / 2;
    const end = Math.min(length, reach + 0.5);
    const pad = length + width;
    for (let cx = Math.floor(enemy.x - pad); cx <= enemy.x + pad; cx += 1) {
      for (let cz = Math.floor(enemy.z - pad); cz <= enemy.z + pad; cz += 1) {
        const dx = cx + 0.5 - enemy.x;
        const dz = cz + 0.5 - enemy.z;
        const along = dx * dirX + dz * dirZ;
        const across = dx * dirZ - dz * dirX;
        if (along < 0 || along > end || Math.abs(across) > half) continue;
        const y = this.factory.floorBelow(cx + 0.5, cz + 0.5, enemy.y + 2);
        if (enemy.cave ? !this.caves.cell(cx, cz) : this.factory.isWaterCell(cx, cz)) continue;
        if (this.factory.walkBlocked(cx, cz, y, 0.4, 1)) continue;
        cells.push({ x: cx, y, z: cz });
      }
    }
    return { reach, cells };
  }

  startWindup(enemy) {
    const { position } = this.game.player;
    const angle = Math.atan2(position.x - enemy.x, position.z - enemy.z);
    const path = this.chargePath(enemy, angle);
    this.setState(enemy, EnemyState.WINDUP, this.config.charge.windupSeconds);
    enemy.heading = angle;
    enemy.charge = { angle, moved: 0, hit: false, ...path };
    this.game.events.emit('enemy:windup', { enemy });
  }

  /** 突進中: 光っている床の上の主人公のところを通ったら当たる */
  chargeStep(enemy, dt) {
    const { charge } = enemy;
    const { speed, knockback, safeSeconds } = this.config.charge;
    const dirX = Math.sin(charge.angle);
    const dirZ = Math.cos(charge.angle);
    const step = Math.min(speed * dt, charge.reach - charge.moved);
    const moved = step > 0 && this.tryMove(enemy, dirX * step, dirZ * step);
    enemy.moving = true;
    enemy.speed = speed;
    if (moved) charge.moved += step;
    const { player } = this.game;
    if (!charge.hit && this.playerExposed && this.now >= this.playerSafeUntil && Math.abs(player.position.y - enemy.y) < 1.4) {
      const along = (player.position.x - enemy.x) * dirX + (player.position.z - enemy.z) * dirZ;
      const cx = Math.floor(player.position.x);
      const cz = Math.floor(player.position.z);
      if (Math.abs(along) < 0.9 && charge.cells.some((cell) => cell.x === cx && cell.z === cz)) {
        charge.hit = true;
        this.playerSafeUntil = this.now + safeSeconds;
        player.knockBack(dirX, dirZ, knockback);
        this.game.events.emit('enemy:hitPlayer', { enemy });
        player.damage(enemy.damage, 'enemy');
      }
    }
    if (moved && charge.moved < charge.reach - 1e-6) return;
    // 突進のあと: 岩の敵は少しのあいだ動けず、それから離れる。水辺の獣は決まった回数で逃げる
    enemy.charges += 1;
    enemy.charge = null;
    const { counterCharges, dazeSeconds } = this.types[enemy.type];
    if (counterCharges && enemy.charges >= counterCharges) this.startFlee(enemy);
    else if (dazeSeconds) this.setState(enemy, EnemyState.DAZE, dazeSeconds);
    else this.setState(enemy, EnemyState.RETREAT, this.config.charge.retreatSeconds);
  }

  /** 逃げる向き: 主人公と水の反対（陸の方） */
  startFlee(enemy) {
    this.setState(enemy, EnemyState.FLEE);
    this.aimFlee(enemy);
  }

  aimFlee(enemy) {
    const { position } = this.game.player;
    const away = flat(enemy, position) || 1;
    let x = (enemy.x - position.x) / away;
    let z = (enemy.z - position.z) / away;
    const water = this.waterDirection(enemy.x, enemy.z, 6);
    if (water) {
      x -= water.x;
      z -= water.z;
    }
    enemy.fleeAngle = Math.atan2(x, z);
    enemy.fleeAimAt = this.now + 0.5;
  }

  /** 洞窟の中で、歩いていちばん近い工場の範囲の外。全部が範囲の中なら null */
  caveExit(enemy) {
    const x = Math.floor(enemy.x);
    const z = Math.floor(enemy.z);
    const cave = this.caves.regionCave(x, z);
    const distanceAt = this.caves.distancesTo(cave, x, z);
    let best = Infinity;
    let exit = null;
    for (const [cx, cz] of CaveField.cellList(cave)) {
      const distance = distanceAt(cx, cz);
      if (distance >= best || this.caveZone.contains(cx + 0.5, cz + 0.5)) continue;
      best = distance;
      exit = { x: cx + 0.5, z: cz + 0.5 };
    }
    return exit;
  }

  /** 工場の範囲の外の、いちばん近い所の向き（地上） */
  exitAngle(enemy) {
    for (let distance = 2; distance <= 96; distance += 2) {
      for (const direction of DIRECTIONS) {
        const x = enemy.x + direction.x * distance;
        const z = enemy.z + direction.z * distance;
        if (!this.inZone(enemy, x, z)) return Math.atan2(direction.x, direction.z);
      }
    }
    return enemy.heading;
  }

  /** 巨大Hubが建って中に残った敵を、出入口のすぐ外へ移す */
  leaveHub(enemy) {
    const { giantHub } = this.factory;
    if (enemy.cave || !giantHub.contains(enemy.x, enemy.z)) return;
    const spot = giantHub.spotOutside(enemy, (x, z) => [...this.list.values()].some((other) => Math.floor(other.x) === x && Math.floor(other.z) === z));
    if (!spot) return;
    Object.assign(enemy, spot, { home: { x: spot.x, z: spot.z }, charge: null });
    this.setState(enemy, EnemyState.IDLE);
  }

  updateEnemy(enemy, dt) {
    this.leaveHub(enemy);
    const def = this.types[enemy.type];
    const { position } = this.game.player;
    const { config, now } = this;
    enemy.moving = false;
    enemy.speed = 0;

    // 設備が建って工場の範囲に入ってしまったら、外へ出る
    const inZone = this.inZone(enemy);
    if (inZone && enemy.state !== EnemyState.LEAVE_ZONE) {
      enemy.charge = null;
      this.setState(enemy, EnemyState.LEAVE_ZONE);
    }
    // 追うのをやめる（硬直の間は動けないので、終わってから）
    if (FIGHTING.has(enemy.state) && enemy.state !== EnemyState.DAZE && (!this.playerExposed || !this.sameSide(enemy) || flat(enemy, position) > config.giveUpRange)) {
      enemy.charge = null;
      this.setState(enemy, EnemyState.RETURN);
    }

    switch (enemy.state) {
      case EnemyState.IDLE:
        if (this.noticeStep(enemy, def)) return;
        this.wander(enemy, dt);
        break;
      case EnemyState.APPROACH: {
        // すぐ近くまで来たら溜める
        const distance = flat(enemy, position);
        if (distance <= config.charge.windupRange && Math.abs(position.y - enemy.y) < 1.4 && this.canSee(enemy, position)) {
          this.startWindup(enemy);
          break;
        }
        const arrived = this.walkTo(enemy, position, config.approachSpeed, dt);
        // 工場の範囲の手前で止まる・回り込めないなら帰る
        if (arrived === 'stuck' || (this.inZone(enemy, position.x, position.z) && this.nearZone(enemy, position))) this.setState(enemy, EnemyState.RETURN);
        break;
      }
      case EnemyState.WINDUP:
        if (now >= enemy.until) {
          enemy.state = EnemyState.CHARGE;
          this.game.events.emit('enemy:charge', { enemy });
        }
        break;
      case EnemyState.CHARGE:
        this.chargeStep(enemy, dt);
        break;
      case EnemyState.DAZE:
        if (now >= enemy.until) this.setState(enemy, EnemyState.RETREAT, config.charge.retreatSeconds);
        break;
      case EnemyState.RETREAT: {
        if (now >= enemy.until) {
          this.setState(enemy, EnemyState.APPROACH);
          break;
        }
        const away = Math.atan2(enemy.x - position.x, enemy.z - position.z);
        // 決まった距離より遠くへは離れず、主人公の方を向いて待つ
        if (flat(enemy, position) < config.charge.retreatRange) this.walk(enemy, away, config.approachSpeed, dt);
        else enemy.heading = away + Math.PI;
        break;
      }
      case EnemyState.FLEE:
        if (flat(enemy, position) > config.giveUpRange || !this.playerExposed) {
          this.setState(enemy, EnemyState.RETURN);
          break;
        }
        if (now >= enemy.fleeAimAt) this.aimFlee(enemy);
        this.walk(enemy, enemy.fleeAngle, def.fleeSpeed, dt);
        break;
      case EnemyState.INVESTIGATE: {
        if (this.canNotice(enemy)) {
          this.startFight(enemy);
          break;
        }
        const arrived = this.walkTo(enemy, enemy.sound, config.approachSpeed, dt, 1.5);
        if (arrived || this.nearZone(enemy, enemy.sound)) this.setState(enemy, EnemyState.RETURN);
        break;
      }
      case EnemyState.RETURN: {
        if (this.noticeStep(enemy, def)) return;
        const arrived = this.walkTo(enemy, enemy.home, config.approachSpeed, dt, 1);
        // 帰り道がふさがれたら（設備が建ったなど）、今いる所を新しい場所にする
        if (arrived === 'stuck') enemy.home = { x: enemy.x, z: enemy.z };
        if (arrived) this.setState(enemy, EnemyState.IDLE, 1 + Math.random() * 3);
        break;
      }
      case EnemyState.LEAVE_ZONE:
        if (!inZone) {
          enemy.home = { x: enemy.x, z: enemy.z };
          enemy.exit = null;
          this.setState(enemy, EnemyState.IDLE, 1);
          break;
        }
        if (enemy.cave) {
          enemy.exit ??= this.caveExit(enemy);
          if (enemy.exit && this.walkTo(enemy, enemy.exit, config.approachSpeed, dt) === 'stuck') enemy.exit = null;
          break;
        }
        if (now >= enemy.until) {
          enemy.exit = this.exitAngle(enemy);
          enemy.until = now + 1;
        }
        this.walk(enemy, enemy.exit, config.approachSpeed, dt);
        break;
      default:
    }
  }

  /** 進む先が工場の範囲で、もう手前まで来ているか */
  nearZone(enemy, point) {
    const angle = Math.atan2(point.x - enemy.x, point.z - enemy.z);
    return this.inZone(enemy, enemy.x + Math.sin(angle) * 2, enemy.z + Math.cos(angle) * 2);
  }

  /** 近づいた主人公に気づく: 敵対する敵は寄ってくる、水辺の獣は逃げる */
  noticeStep(enemy, def) {
    if (def.group !== 'water') {
      if (!this.canNotice(enemy)) return false;
      // 工場の範囲に阻まれて帰るところなら、すぐには振り向かない
      if (enemy.state === EnemyState.RETURN && this.nearZone(enemy, this.game.player.position)) return false;
      this.startFight(enemy);
      return true;
    }
    if (!this.playerExposed || !this.sameSide(enemy) || flat(enemy, this.game.player.position) > this.noticeRange) return false;
    this.startFlee(enemy);
    return true;
  }

  /** うろつく。水辺の獣はときどき水際で水を飲む（drinking） */
  wander(enemy, dt) {
    const { now } = this;
    if (enemy.target) {
      const arrived = this.walkTo(enemy, enemy.target.point, this.config.wanderSpeed, dt);
      if (!arrived) return;
      enemy.drinking = arrived === true && enemy.target.drink;
      if (enemy.drinking) enemy.heading = enemy.target.facing;
      enemy.target = null;
      enemy.stuckAt = null;
      enemy.until = now + 2 + Math.random() * 4 + (enemy.drinking ? 3 : 0);
      return;
    }
    if (now < enemy.until) return;
    enemy.drinking = false;
    const range = this.types[enemy.type].waterWithin;
    if (range && Math.random() < 0.5) {
      const spot = this.shoreSpot(enemy, range + 2);
      if (spot) {
        enemy.target = spot;
        return;
      }
    }
    const angle = Math.random() * Math.PI * 2;
    const distance = 1 + Math.random() * 4;
    enemy.target = { point: { x: enemy.home.x + Math.sin(angle) * distance, z: enemy.home.z + Math.cos(angle) * distance } };
  }

  /** いちばん近い水際（水の1つ手前のマス） */
  shoreSpot(enemy, range) {
    const water = this.waterDirection(enemy.x, enemy.z, range);
    if (!water) return null;
    for (let distance = 0; distance <= range; distance += 0.5) {
      const x = enemy.x + water.x * distance;
      const z = enemy.z + water.z * distance;
      if (this.factory.isWaterCell(Math.floor(x + water.x), Math.floor(z + water.z))) {
        return { point: { x, z }, drink: true, facing: Math.atan2(water.x, water.z) };
      }
    }
    return null;
  }

  /** 敵どうしが重ならないように押し合う */
  separate(dt) {
    const list = [...this.list.values()];
    for (let i = 0; i < list.length; i += 1) {
      for (let j = i + 1; j < list.length; j += 1) {
        const a = list[i];
        const b = list[j];
        const distance = flat(a, b);
        if (a.cave !== b.cave || distance >= 1.6 || distance < 1e-4) continue;
        const push = Math.min(1.6 - distance, 2 * dt) / 2;
        const nx = (a.x - b.x) / distance;
        const nz = (a.z - b.z) / distance;
        if (a.state !== EnemyState.WINDUP && a.state !== EnemyState.CHARGE) this.tryMove(a, nx * push, nz * push);
        if (b.state !== EnemyState.WINDUP && b.state !== EnemyState.CHARGE) this.tryMove(b, -nx * push, -nz * push);
      }
    }
  }

  tick(dt) {
    const { game } = this;
    // 着陸シーンの間は、まだワールドに立っていない
    if (game.benchmarkMode || !game.story.introDone) return;
    this.spawnTimer -= dt;
    if (this.spawnTimer <= 0) {
      this.spawnTimer = SPAWN_CHECK_SECONDS;
      this.spawnStep();
    }
    this.soundTimer -= dt;
    if (this.soundTimer <= 0) {
      this.soundTimer = SOUND_SECONDS;
      this.playerSoundStep();
    }
    for (const enemy of this.list.values()) this.updateEnemy(enemy, dt);
    this.separate(dt);
  }
}
