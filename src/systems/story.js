/**
 * story.js
 * 1.0.0 段階7b（仕様1.7）: AI「Logi」の通信。
 * data/story/logi.json の lines を、出来事（初めて持った品物・設備の解放・課題の納品・初めての夜など）で1回だけ流す。
 * プレイは止めない（画面下の短い字幕。src/ui/logiComms.js）。流した通信はセーブに残す。
 * 読み込み・新しいワールドでは、すでに持っている品物・解放済みの設備・今いる距離を「見たこと」にしてから数え始める
 * （古いセーブで通信が一度にあふれないように）。
 * 2026-12-09 ユーザー「ロアは入れないで」: ロアの記録（在りか・記録画面）は外した。
 */
const LOG_LIMIT = 80;

export class StorySystem {
  constructor(game) {
    this.game = game;
    const story = game.data.story ?? {};
    this.logi = story.logi ?? { intro: [], lines: [] };
    this.speakers = this.logi.speakers ?? {};
    this.reset();
    this.bindEvents();
  }

  reset() {
    this.seen = new Set(); // 流した通信の id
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
  }

  /* ---------------- セーブ ---------------- */
  toJSON() {
    return {
      seen: [...this.seen],
      log: this.log.slice(-LOG_LIMIT),
      items: [...this.items],
      unlocks: [...this.unlocks],
      biomes: [...this.biomes],
      placed: [...this.placed],
      farthest: Math.round(this.farthest),
      introDone: this.introDone,
    };
  }

  loadFrom(saved) {
    this.reset();
    if (saved) {
      for (const id of saved.seen ?? []) this.seen.add(id);
      this.log = (saved.log ?? []).slice(-LOG_LIMIT);
      for (const id of saved.items ?? []) this.items.add(id);
      for (const id of saved.unlocks ?? []) this.unlocks.add(id);
      for (const id of saved.biomes ?? []) this.biomes.add(id);
      for (const id of saved.placed ?? []) this.placed.add(id);
      this.farthest = saved.farthest ?? 0;
      // 着陸シーンは新しいワールド（fresh）でだけ。セーブを読み込んだら済んだことにする（途中で保存されたセーブでも通信が止まらないように）
      this.introDone = !saved.fresh;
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
      // フェーズのステップは好きな順に終えるので、フェーズを全部終えたときは 'phase'（2026-12-16）
      const phase = task.phaseId ? this.game.hub.phases.find((entry) => entry.id === task.phaseId) : null;
      if (phase && phase.steps.every((step) => this.game.hub.isDone(step.id))) this.fire('phase', { id: phase.id });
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
    this.wasShortage = game.factory.power.stoppedNetworks > 0;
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
    const center = this.hubCenter();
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
    const shortage = game.factory.power.stoppedNetworks > 0;
    if (shortage && this.wasShortage === false) this.fire('shortage');
    this.wasShortage = shortage;
  }
}
