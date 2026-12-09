/**
 * story.js
 * 1.0.0 段階7b（仕様1.7・13）: AI「Logi」の通信と、ロアの断片（記録）。
 *
 * - 通信: data/story/logi.json の lines を、出来事（初めて持った品物・設備の解放・課題の納品・初めての夜など）で1回だけ流す。
 *   プレイは止めない（画面下の短い字幕。src/ui/logiComms.js）。流した通信はセーブに残し、記録画面の「通信ログ」で読み返せる。
 * - 記録: data/story/lore.json の records。ワールドのシードから「記録の在りか」を決めて置く（同じシードなら同じ場所）。
 *   近くの在りか（start）、遠い資源の保証された鉱床の近く（resource。資源を探しに行った先で見つかる）、遠い距離帯（band）。
 *   課題の納品で届く記録（task）もある。どれも何もロックしない。
 * - 読み込み・新しいワールドでは、すでに持っている品物・解放済みの設備・今いる距離を「見たこと」にしてから数え始める
 *   （古いセーブで通信が一度にあふれないように）。
 */
import { createSeededRandom } from '../core/random.js';

const SEA_BIOMES = new Set(['sea_shallow', 'sea_open']);
const LOG_LIMIT = 80;

/** 文字列 → 32bit のハッシュ（シードと混ぜて記録ごとの乱数にする） */
function hashString(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export class StorySystem {
  constructor(game) {
    this.game = game;
    const story = game.data.story ?? {};
    this.logi = story.logi ?? { intro: [], lines: [] };
    this.lore = story.lore ?? { chapters: [], records: [] };
    this.speakers = this.logi.speakers ?? {};
    this.recordsById = new Map((this.lore.records ?? []).map((record) => [record.id, record]));
    this.reset();
    this.bindEvents();
  }

  reset() {
    this.seen = new Set(); // 流した通信の id
    this.found = new Map(); // 記録 id → 見つけた時刻（ゲーム内の日）
    this.log = []; // 通信ログ [{ speaker, text }]
    this.items = new Set(); // 持ったことのある品物
    this.unlocks = new Set(); // 見たことのある解放済み設備
    this.biomes = new Set();
    this.placed = new Set();
    this.farthest = 0; // Hub から離れた最大の距離（m）
    this.introDone = false;
    this.primed = false;
    this.wasNight = null;
    this.wasShortage = null;
    this.pollTimer = 0;
    this.sites = null; // 記録の在りか（ワールドごとに作る）
    this.unread = 0; // 記録画面でまだ開いていない新しい記録の数
  }

  /* ---------------- セーブ ---------------- */
  toJSON() {
    return {
      seen: [...this.seen],
      found: Object.fromEntries(this.found),
      log: this.log.slice(-LOG_LIMIT),
      items: [...this.items],
      unlocks: [...this.unlocks],
      biomes: [...this.biomes],
      placed: [...this.placed],
      farthest: Math.round(this.farthest),
      introDone: this.introDone,
      unread: this.unread,
    };
  }

  loadFrom(saved) {
    this.reset();
    if (saved) {
      for (const id of saved.seen ?? []) this.seen.add(id);
      for (const [id, at] of Object.entries(saved.found ?? {})) if (this.recordsById.has(id)) this.found.set(id, at);
      this.log = (saved.log ?? []).slice(-LOG_LIMIT);
      for (const id of saved.items ?? []) this.items.add(id);
      for (const id of saved.unlocks ?? []) this.unlocks.add(id);
      for (const id of saved.biomes ?? []) this.biomes.add(id);
      for (const id of saved.placed ?? []) this.placed.add(id);
      this.farthest = saved.farthest ?? 0;
      // 着陸シーンは新しいワールド（fresh）でだけ。セーブを読み込んだら済んだことにする（途中で保存されたセーブでも通信が止まらないように）
      this.introDone = !saved.fresh;
      this.unread = saved.unread ?? 0;
    } else {
      // 1.0.0 より前のセーブ: 着陸シーンは済んだことにする
      this.introDone = true;
    }
    this.game.logiComms?.clear();
  }

  /* ---------------- 通信 ---------------- */
  speakerOf(id) {
    return this.speakers[id] ?? { name: id, color: '#ffffff' };
  }

  /** 通信を流す（ログにも残す） */
  say(seq, { id = null } = {}) {
    if (!seq?.length) return;
    for (const line of seq) this.log.push({ speaker: line.speaker, text: line.text });
    if (this.log.length > LOG_LIMIT) this.log.splice(0, this.log.length - LOG_LIMIT);
    this.game.logiComms?.enqueue(seq.map((line) => ({ ...line, ...this.speakerOf(line.speaker) })), { id });
  }

  /** 出来事 → 当てはまる通信（まだ流していないもの）を流す */
  fire(type, detail = {}) {
    if (!this.introDone || this.game.benchmarkMode) return;
    for (const line of this.logi.lines ?? []) {
      if (this.seen.has(line.id)) continue;
      const on = line.on ?? {};
      if (on.type !== type) continue;
      if (on.id && on.id !== detail.id) continue;
      if (on.reason && on.reason !== detail.reason) continue;
      if (on.meters && (detail.meters ?? 0) < on.meters) continue;
      this.seen.add(line.id);
      this.say(line.seq ?? (line.text ? [{ speaker: 'logi', text: line.text }] : []), { id: line.id });
    }
  }

  bindEvents() {
    const { events } = this.game;
    events.on('hub:taskCompleted', (task) => {
      if (!task?.id) return;
      this.fire('task', { id: task.id });
      for (const record of this.lore.records ?? []) {
        if (record.source?.type === 'task' && record.source.id === task.id) this.collect(record.id, { quiet: false });
      }
    });
    events.on('hub:shuttleLaunched', () => this.fire('launch'));
    events.on('building:placed', (building) => {
      const typeId = building?.typeId;
      if (!typeId || this.placed.has(typeId) || !this.primed) return;
      this.placed.add(typeId);
      this.fire('placed', { id: typeId });
    });
    events.on('player:damaged', ({ reason } = {}) => {
      if (this.game.player.health <= 0) this.fire('death');
      else this.fire('damage', { reason });
    });
    events.on('miner:full', () => this.fire('minerFull'));
  }

  /** すでにある物を「見たこと」にする（読み込み直後・新しいワールド） */
  prime() {
    const game = this.game;
    for (const id of this.ownedItems()) this.items.add(id);
    for (const id of game.factory.unlocked ?? []) this.unlocks.add(id);
    for (const building of game.factory.buildings.values()) this.placed.add(building.typeId);
    this.farthest = Math.max(this.farthest, this.distanceFromHub());
    const biome = this.currentBiome();
    if (biome && this.introDone) this.biomes.add(biome);
    this.wasNight = game.dayClock?.isNight ?? false;
    this.wasShortage = Boolean(game.sounds?.shortage);
    this.primed = true;
  }

  ownedItems() {
    const ids = new Set();
    const inventory = this.game.inventory;
    for (const slot of inventory.slots ?? []) if (slot?.itemId) ids.add(slot.itemId);
    return ids;
  }

  hubCenter() {
    const hub = this.game.hubBuilding;
    const def = this.game.data.buildings.get('hub');
    if (hub) return { x: hub.x + def.size.width / 2, z: hub.z + def.size.depth / 2 };
    const spawn = this.game.layout.spawn;
    return { x: spawn.x, z: spawn.z };
  }

  playerPosition() {
    const game = this.game;
    return (game.driving && game.vehicles.vehicles.get(game.driving)) || game.player.position;
  }

  distanceFromHub() {
    const center = this.worldCenter();
    const position = this.playerPosition();
    return Math.hypot(position.x - center.x, position.z - center.z);
  }

  currentBiome() {
    const terrain = this.game.factory.terrain;
    if (!terrain?.biomeAt) return null;
    const position = this.playerPosition();
    return terrain.biomeAt(Math.floor(position.x), Math.floor(position.z))?.id ?? null;
  }

  /** 毎フレーム（中で0.5秒ごとに間引く） */
  update(dt) {
    if (this.game.benchmarkMode) return;
    this.pollTimer -= dt;
    if (this.pollTimer > 0) return;
    this.pollTimer = 0.5;
    if (!this.primed) this.prime();
    if (!this.introDone) return;
    const game = this.game;
    for (const id of this.ownedItems()) {
      if (this.items.has(id)) continue;
      this.items.add(id);
      this.fire('item', { id });
    }
    for (const id of game.factory.unlocked ?? []) {
      if (this.unlocks.has(id)) continue;
      this.unlocks.add(id);
      this.fire('unlock', { id });
    }
    const biome = this.currentBiome();
    if (biome && !this.biomes.has(biome)) {
      this.biomes.add(biome);
      this.fire('biome', { id: biome });
    }
    const distance = this.distanceFromHub();
    if (distance > this.farthest + 1) {
      const before = this.farthest;
      this.farthest = distance;
      if (Math.floor(distance) > before) this.fire('distance', { meters: distance });
    }
    const night = game.dayClock?.isNight ?? false;
    if (night && this.wasNight === false) this.fire('night');
    this.wasNight = night;
    const shortage = Boolean(game.sounds?.shortage);
    if (shortage && this.wasShortage === false) this.fire('shortage');
    this.wasShortage = shortage;
  }

  /* ---------------- 記録（ロア） ---------------- */
  chapters() {
    return this.lore.chapters ?? [];
  }

  recordsOf(chapterId) {
    return (this.lore.records ?? []).filter((record) => record.chapter === chapterId);
  }

  isFound(id) {
    return this.found.has(id);
  }

  /** 記録を手に入れる。Logi が一言反応する */
  collect(id, { quiet = false } = {}) {
    const record = this.recordsById.get(id);
    if (!record || this.found.has(id)) return false;
    const clock = this.game.dayClock;
    this.found.set(id, clock ? Math.floor(clock.day ?? 0) + 1 : 1);
    this.unread += 1;
    const chapter = this.chapters().find((entry) => entry.id === record.chapter);
    if (!quiet) {
      this.game.hud?.toast(`記録を手に入れました: ${record.title}（記録画面で読めます）`, 'good');
      if (record.logi) this.say([{ speaker: 'logi', text: record.logi }], { id: `lore:${id}` });
      // 章がそろったら一言
      const list = this.recordsOf(record.chapter);
      if (chapter && list.every((entry) => this.found.has(entry.id))) {
        this.say([{ speaker: 'logi', text: `「${chapter.title}」の記録がそろいました。……読み返しておくことを勧めます。会社は勧めませんが。` }], { id: `chapter:${chapter.id}` });
      }
    }
    this.game.renderer?.loreSites?.markFound(id);
    this.game.events.emit('story:recordFound', { id, record });
    return true;
  }

  /** ワールド座標の中心（Hub が無いときはスポーン） */
  worldCenter() {
    if (this.siteCenter) return this.siteCenter;
    return this.hubCenter();
  }

  /**
   * 記録の在りかをワールドのシードから決める。同じシード・同じワールドなら同じ場所。
   * 戻り値 [{ id, record, x, z, look }]
   */
  computeSites() {
    const game = this.game;
    const layout = game.layout;
    const world = layout.chunked ? layout.world : null;
    // 巨大ワールドは地形を作る前に決めてある（在りかの周りに木・岩を置かないため。generateChunkedWorld の beforeChunks）
    if (world?.loreSites) {
      this.siteCenter = world.loreCenter;
      return world.loreSites.map((site) => ({ ...site, record: this.recordsById.get(site.id) })).filter((site) => site.record);
    }
    const hubDef = game.data.buildings.get('hub');
    const center = layout.hub ? { x: layout.hub.x + hubDef.size.width / 2, z: layout.hub.z + hubDef.size.depth / 2 } : { x: layout.spawn.x, z: layout.spawn.z };
    this.siteCenter = center;
    return computeLoreSites({
      records: this.lore.records ?? [],
      config: game.worldConfig,
      resourceBands: game.data.config.world?.resourceBands,
      center,
      world,
      blocked: (x, z) => Boolean(game.factory.isWaterCell?.(x, z)) || Boolean(game.grid.get(x, z)?.refId),
    }).map((site) => ({ ...site, record: this.recordsById.get(site.id) }));
  }

  /** 記録の在りか（初めて呼んだときに作る） */
  getSites() {
    if (!this.sites) {
      try {
        this.sites = this.computeSites();
      } catch (error) {
        console.warn('[story] 記録の在りかを決められませんでした', error);
        this.sites = [];
      }
    }
    return this.sites;
  }

  /** まだ読んでいない在りか（スキャナー・コンパス用） */
  unreadSites() {
    return this.getSites().filter((site) => !this.found.has(site.id));
  }

  /** ワールドが変わったとき（在りかを作り直す） */
  resetSites() {
    this.sites = null;
    this.siteCenter = null;
  }
}

/**
 * 記録の在りか（ロア）をシードから決める（純粋な計算。地形のチャンクは作らない）。
 * - start / band: 中心から距離帯のどこか。resource: 遠い資源の保証された鉱床（world.fixedNodes）の周り
 * - 小さいワールドは距離帯を外周の内側に縮める。海・湖・深い水には置かない。在りかどうしは24マス以上離す
 * @returns {{ id, x, z, look }[]}
 */
export function computeLoreSites({ records, config, resourceBands = {}, center, world = null, blocked = null }) {
  const endless = Boolean(world?.endless ?? config.endless);
  const sizeX = config.sizeX ?? 64;
  const sizeZ = config.sizeZ ?? 64;
  const limit = endless ? Infinity : Math.min(sizeX, sizeZ) / 2 - 8;
  const scaleBand = ([min, max]) => {
    if (max <= limit) return [min, max];
    const k = Math.max(0.15, limit / max) * 0.95;
    return [Math.max(8, min * k), Math.max(12, max * k)];
  };
  // 有限ワールドの座標は 0..size、無限ワールドは原点まわり
  const inside = (x, z) => endless || (x >= 2 && z >= 2 && x < sizeX - 2 && z < sizeZ - 2);
  const scratch = {};
  const landOk = (x, z) => {
    if (!inside(x, z)) return false;
    if (world) {
      const cell = world.computeCell(x, z, scratch);
      if (cell.lake || cell.deep) return false;
      if (SEA_BIOMES.has(world.biomes?.[cell.biome]?.id)) return false;
      if ((world.fixedNodes ?? []).some((node) => Math.abs(node.x - x) < 4 && Math.abs(node.z - z) < 4)) return false;
      return true;
    }
    return !blocked?.(x, z);
  };
  const sites = [];
  const seed = (config.seed ?? 1) >>> 0;
  for (const record of records) {
    const source = record.source ?? {};
    if (source.type !== 'site') continue;
    const random = createSeededRandom((seed ^ hashString(record.id)) >>> 0);
    let around = center;
    let band = scaleBand(source.band ?? [80, 200]);
    if (source.anchor === 'resource') {
      const resourceBand = world?.resourceBands?.[source.resource];
      const node = (world?.fixedNodes ?? []).find((entry) => entry.resource === source.resource
        && (!resourceBand || Math.hypot(entry.x - center.x, entry.z - center.z) >= resourceBand.min - 1));
      if (node) {
        around = { x: node.x + 1, z: node.z + 1 };
        band = source.offset ?? [10, 22];
      } else {
        band = scaleBand(resourceBands?.[source.resource] ?? source.band ?? [200, 500]);
      }
    }
    let placed = null;
    for (let tries = 0; tries < 120 && !placed; tries += 1) {
      const angle = random() * Math.PI * 2;
      const distance = band[0] + random() * (band[1] - band[0]);
      const x = Math.floor(around.x + Math.cos(angle) * distance);
      const z = Math.floor(around.z + Math.sin(angle) * distance);
      if (!landOk(x, z)) continue;
      if (tries < 90 && sites.some((p) => Math.hypot(p.x - x, p.z - z) < 24)) continue;
      placed = { x, z };
    }
    if (!placed) continue;
    sites.push({ id: record.id, x: placed.x + 0.5, z: placed.z + 0.5, look: record.look ?? 'stone' });
  }
  return sites;
}
