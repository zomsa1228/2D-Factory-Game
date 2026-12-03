/**
 * manualMining.js
 * 手動採掘（仕様9-4・9-5）。2026-11-27 ユーザー指定で作り直し:
 *
 * - 1回押すと、必ず1個取れる（振り下ろしの間 swingSeconds は次を受け付けない。連打しすぎ防止）。
 * - 一定間隔の「拍」に合わせて押せたら成功。成功するとボーナスでさらに bonusItems 個取れる。
 *   連続成功（コンボ）が comboPerExtraBonus 回ごとにボーナスが1個増える（最大 maxBonusItems 個）。
 * - ずれても1個は取れる。連続成功数は半分（missComboKeepRatio）になる。
 * - テンポは数拍ごとに変化する。純度には依存しない。
 * - 採掘中は対象を変更できない。採掘中もゲーム内時間は進む。
 *   （以前は「押すと採掘速度が上がり、時間で自動的に取れる」方式だった）
 *
 * 時間はシミュレーションのTickで数える（描画FPSに左右されない）。
 * 数値は data/systems/config.json の manualMining（仮値）。
 */
import { createSeededRandom } from '../core/random.js';

export class ManualMining {
  constructor(gameData, inventory, events) {
    this.data = gameData;
    this.config = gameData.config.manualMining;
    this.inventory = inventory;
    this.events = events;
    this.tps = gameData.config.simulation.ticksPerSecond;

    const lowestMiner = gameData.buildings.get('miner');
    /** 手動採掘の上限（毎分） */
    this.maxItemsPerMinute = lowestMiner.baseItemsPerMinute * this.config.maxRatioOfLowestMiner;

    this.random = createSeededRandom(Date.now() & 0xffffffff);
    this.reset();
  }

  reset() {
    this.active = false;
    this.node = null;
    this.combo = 0;
    this.bestCombo = 0;
    this.minedCount = 0;
    this.hits = 0;
    this.attempts = 0;
    this.progress = 0;
    this.elapsedTicks = 0;
    this.nextBeatTick = 0;
    this.beatIntervalTicks = 0;
    this.beatsUntilTempoChange = 0;
    this.lastBeatTick = 0;
    this.beatWasHit = false;
    this.pendingEarlyHit = false;
    this.lastResult = null; // 'hit' | 'miss' | null （UI表示用）
    this.inventoryFull = false;
    this.bonusCount = 0; // ボーナスで取れた数
    this.swingReadyTick = 0; // この Tick から次の1回を受け付ける
  }

  /** 拍に合わせて押せたときのボーナス個数（今の連続成功数で、次に成功したとき） */
  bonusFor(combo) {
    const { bonusItems = 1, comboPerExtraBonus = 5, maxBonusItems = 3 } = this.config;
    return Math.min(maxBonusItems, bonusItems + Math.floor(Math.max(0, combo - 1) / comboPerExtraBonus));
  }

  /** 次に成功したときのボーナス（UI表示用） */
  get nextBonus() {
    return this.bonusFor(this.combo + 1);
  }

  /** 1個取る。持ち物がいっぱいなら false */
  takeOne() {
    const added = this.inventory.add(this.node.resource, 1);
    if (added <= 0) {
      this.inventoryFull = true;
      return false;
    }
    this.inventoryFull = false;
    this.minedCount += 1;
    this.events.emit('mining:mined', { item: this.node.resource });
    if (this.node.tree) {
      // 木は取り尽くすと消える（仮仕様。鉱床は無限）
      this.node.wood -= 1;
      if (this.node.wood <= 0) {
        this.events.emit('tree:depleted', this.node);
        return false;
      }
    }
    return true;
  }

  /** 最近の採掘ペース（毎分。直近 10 秒に取れた数から。UI表示用） */
  get itemsPerMinute() {
    const windowTicks = 10 * this.tps;
    const since = this.elapsedTicks - windowTicks;
    const recent = (this.recentTakes ?? []).filter((tick) => tick > since).length;
    const span = Math.min(windowTicks, Math.max(this.tps, this.elapsedTicks));
    return (recent * 60 * this.tps) / span;
  }

  /**
   * ミスしたときの連続成功数。ゼロに戻さず一部を残し、速度の落ち込みをゆるやかにする（仮調整）。
   * 上限（comboForMaxSpeed）を超えて貯めた分は切り捨ててから掛ける。
   */
  comboAfterMiss() {
    const keep = this.config.missComboKeepRatio ?? 0;
    return Math.floor(Math.min(this.combo, this.config.comboForMaxSpeed) * keep);
  }

  /** 成功率（効率表示） */
  get efficiency() {
    return this.attempts === 0 ? 0 : this.hits / this.attempts;
  }

  /** 次の拍までの割合（0=拍の直後、1=次の拍の瞬間）。リズム表示用 */
  get beatPhase() {
    if (!this.active || this.beatIntervalTicks === 0) return 0;
    const sinceLast = this.elapsedTicks - this.lastBeatTick;
    return Math.min(1, sinceLast / this.beatIntervalTicks);
  }

  get beatIntervalSeconds() {
    return this.beatIntervalTicks / this.tps;
  }

  start(node) {
    this.reset();
    this.active = true;
    this.node = node;
    this.pickNewTempo();
    // 最初の拍は少し待ってから
    this.lastBeatTick = 0;
    this.nextBeatTick = this.beatIntervalTicks;
    this.events.emit('mining:started', node);
  }

  stop() {
    if (!this.active) return;
    const summary = { node: this.node, minedCount: this.minedCount, bestCombo: this.bestCombo };
    this.active = false;
    this.events.emit('mining:stopped', summary);
  }

  pickNewTempo() {
    const { tempoMinSeconds, tempoMaxSeconds, beatsPerTempoChange } = this.config;
    const seconds = tempoMinSeconds + this.random() * (tempoMaxSeconds - tempoMinSeconds);
    this.beatIntervalTicks = Math.round(seconds * this.tps);
    this.beatsUntilTempoChange = beatsPerTempoChange;
  }

  /** プレイヤーが押した（クリック／タップ） */
  press() {
    if (!this.active) return;
    // 振り下ろしの途中は受け付けない（失敗にもしない）
    if (this.elapsedTicks < this.swingReadyTick) return;
    this.swingReadyTick = this.elapsedTicks + Math.round((this.config.swingSeconds ?? 0.4) * this.tps);
    const windowTicks = this.config.hitWindowSeconds * this.tps;
    const toNext = this.nextBeatTick - this.elapsedTicks;
    const fromLast = this.elapsedTicks - this.lastBeatTick;

    // 成功済みの拍の近くでの連打は、失敗にせず無視する（判定をゆるくする）
    const alreadyHit = (toNext <= windowTicks && this.pendingEarlyHit) || (fromLast <= windowTicks && this.beatWasHit);

    this.attempts += 1;
    let hit = false;
    if (alreadyHit) {
      // 同じ拍で2回目: 1個は取れるが、ボーナス・連続成功は数えない
    } else if (toNext <= windowTicks && !this.pendingEarlyHit) {
      // 次の拍の少し前に押した → その拍を先取りで成功にする
      hit = true;
      this.pendingEarlyHit = true;
    } else if (fromLast <= windowTicks && !this.beatWasHit && this.lastBeatTick > 0) {
      // 拍の少し後に押した
      hit = true;
      this.beatWasHit = true;
    }

    let bonus = 0;
    if (hit) {
      this.hits += 1;
      this.combo += 1;
      this.bestCombo = Math.max(this.bestCombo, this.combo);
      this.lastResult = 'hit';
      bonus = this.bonusFor(this.combo);
    } else if (!alreadyHit) {
      this.combo = this.comboAfterMiss();
      this.lastResult = 'miss';
    }
    // 1回押せば必ず1個。拍に合えばボーナス
    let taken = 0;
    this.recentTakes ??= [];
    for (let index = 0; index < 1 + bonus; index += 1) {
      if (!this.takeOne()) break;
      taken += 1;
      this.recentTakes.push(this.elapsedTicks);
    }
    if (taken > 1) this.bonusCount += taken - 1;
    if (this.recentTakes.length > 400) this.recentTakes.splice(0, 200);
    this.events.emit('mining:press', { hit, combo: this.combo, taken, bonus: Math.max(0, taken - 1), repeat: alreadyHit });
  }

  /** 1Tick分進める */
  tick() {
    if (!this.active) return;
    this.elapsedTicks += 1;

    // 拍の到来
    if (this.elapsedTicks >= this.nextBeatTick) {
      this.lastBeatTick = this.nextBeatTick;
      this.beatWasHit = Boolean(this.pendingEarlyHit);
      this.pendingEarlyHit = false;

      this.beatsUntilTempoChange -= 1;
      if (this.beatsUntilTempoChange <= 0) this.pickNewTempo();
      this.nextBeatTick = this.lastBeatTick + this.beatIntervalTicks;
      this.events.emit('mining:beat', null);
    }

    const windowTicks = this.config.hitWindowSeconds * this.tps;
    if (this.lastBeatTick > 0 && !this.beatWasHit && this.elapsedTicks - this.lastBeatTick === Math.ceil(windowTicks) + 1) {
      // 拍を押し逃した
      if (this.combo > 0) this.lastResult = 'miss';
      this.combo = this.comboAfterMiss();
    }
  }
}
