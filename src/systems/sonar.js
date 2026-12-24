/**
 * sonar.js
 * 携帯型ソナー（仕様10）。
 *
 * - 開始時から使える。距離制限なし。調査は単発方式で、再調査は即時可能（前の結果は上書き）。
 * - 遠い資源ほど調査に時間がかかる: 見つかるまでの秒数 = 基本秒 + 距離 × 秒/ブロック（仮値）。
 *   近いものから順に結果に加わる。調査中も移動・採取・建築はふつうにできる。
 * - 結果は調査完了から5分間表示する。位置を恒久的にマップへ記録する機能は持たない。
 * - 検出対象は鉱床・水源・原油源と、山岳の洞窟の中の鉱床（地上からでも映る。2026-12-24 ユーザー決定）。湖・池（地表水）と木は対象外。
 * - 時間はシミュレーションのTickで数える。
 */
export class Sonar {
  constructor(gameData, factory, events) {
    this.config = gameData.config.sonar;
    this.tps = gameData.config.simulation.ticksPerSecond;
    this.factory = factory;
    this.events = events;
    this.reset();
  }

  reset() {
    this.survey = null; // { startTick, endTick, pending: [...] }
    this.results = []; // 見つかった資源
    this.expireTick = null;
    this.target = null;
    this.lastSurvey = null;
  }

  get active() {
    return Boolean(this.survey);
  }

  /** 調査の波がいま届いている半径（ブロック）。調査していなければ null */
  waveRadius(tick) {
    const last = this.lastSurvey;
    if (!last) return null;
    const seconds = (tick - last.startTick) / this.tps - this.config.baseSeconds;
    return Math.max(0, seconds / this.config.secondsPerBlock);
  }

  /** 調査の進み具合（0〜1） */
  progress(tick) {
    if (!this.survey) return null;
    const { startTick, endTick } = this.survey;
    return endTick > startTick ? Math.min(1, (tick - startTick) / (endTick - startTick)) : 1;
  }

  secondsLeftToExpire(tick) {
    return this.expireTick === null ? null : Math.max(0, Math.ceil((this.expireTick - tick) / this.tps));
  }

  /** ワールドにある、ソナーで探せる資源の種類 */
  resourceTypes() {
    const types = new Set();
    // 巨大ワールドは全部の鉱床をまだ作っていないので、バイオームに出る資源の種類を挙げる
    if (this.factory.terrain?.ensureNodesAround) for (const biome of this.factory.terrain.biomes) for (const id of Object.keys(biome.resources ?? {})) types.add(id);
    if (this.factory.terrain?.extraNodes) for (const node of this.factory.terrain.extraNodes) types.add(node.resource); // 後から足した資源（2.43.0）
    for (const node of this.factory.resourceNodes.values()) if (!node.tree) types.add(node.resource);
    return [...types];
  }

  /** 調査を始める（前の結果は消える）。resource を指定すると、その資源だけを探す */
  start(position, tick, resource = null) {
    const entries = [];
    // 巨大ワールド: 届く範囲（maxRange）の鉱床を先に作ってから調べる（チャンクの地形は作らない）
    const world = this.factory.terrain;
    const maxRange = world?.ensureNodesAround ? this.config.maxRange ?? 400 : Infinity;
    if (world?.ensureNodesAround) world.ensureNodesAround(position.x, position.z, maxRange);
    const caveNodes = Number.isFinite(maxRange) ? (world.caves?.cavesNear(position.x, position.z, maxRange) ?? []).flatMap((cave) => cave.nodes) : [];
    for (const node of [...this.factory.resourceNodes.values(), ...caveNodes]) {
      if (node.tree) continue;
      if (resource && node.resource !== resource) continue;
      const x = node.x + 1;
      const z = node.z + 1;
      const distance = Math.hypot(x - position.x, z - position.z);
      if (distance > maxRange) continue;
      const seconds = this.config.baseSeconds + distance * this.config.secondsPerBlock;
      entries.push({ nodeId: node.id, resource: node.resource, purity: node.purity, x, z, y: node.y ?? 0, distance, revealTick: tick + Math.round(seconds * this.tps) });
    }
    entries.sort((a, b) => a.revealTick - b.revealTick);
    const endTick = entries.length ? entries[entries.length - 1].revealTick : tick;
    this.survey = { startTick: tick, endTick, pending: entries, origin: { x: position.x, y: position.y ?? 0, z: position.z } };
    this.results = [];
    this.expireTick = null;
    this.target = resource;
    // 表示側（広がる波）用: 最後の調査の開始位置と時刻。結果を消した後も波の消え際に使う
    this.lastSurvey = { origin: this.survey.origin, startTick: tick, endTick, maxRange: Number.isFinite(maxRange) ? maxRange : Math.max(...entries.map((e) => e.distance), 0) };
    this.events.emit('sonar:changed', null);
  }

  tick(tick) {
    if (this.survey) {
      const pending = this.survey.pending;
      let revealed = 0;
      while (pending.length && pending[0].revealTick <= tick) {
        this.results.push(pending.shift());
        revealed += 1;
      }
      if (!pending.length) {
        this.survey = null;
        this.expireTick = tick + this.config.displaySeconds * this.tps;
        this.events.emit('sonar:completed', this.results.length);
      }
      if (revealed) this.events.emit('sonar:changed', null);
    } else if (this.expireTick !== null && tick >= this.expireTick) {
      this.reset();
      this.events.emit('sonar:changed', null);
    }
  }
}
