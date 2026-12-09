/**
 * sink.js
 * シンク（余剰品の処分。1.0.0 仕様 5.8、2026-12-09）。
 *
 * - 投入した品物は消え、品物ごとのポイントが累計にたまる。累計が閾値を超えるたびにチケットを1枚出す。
 * - 閾値はチケットを出すごとに thresholdGrowth 倍に上がる（安物の大量投入は頭打ちになり、価値の高い物を流す動機になる）。
 * - ポイントはレシピから自動で計算する（data/hub/shop.json の sink。原料 rawPoints、加工品は材料の合計×valueMultiplier＋秒数×pointsPerSecond を個数で割る）。
 *   overrides で個別に上書き。装備や液体は投入できない。
 */
export class SinkSystem {
  constructor(gameData, hub, events) {
    this.data = gameData;
    this.hub = hub;
    this.events = events;
    this.config = { rawPoints: 1, valueMultiplier: 1.3, pointsPerSecond: 0.2, threshold: 300, thresholdGrowth: 1.15, overrides: {}, ...(gameData.shop?.sink ?? {}) };
    this.points = new Map();
    this.reset();
  }

  reset() {
    this.total = 0; // 今の閾値へ向けてたまったポイント
    this.lifetime = 0;
    this.issued = 0; // 出したチケットの数
  }

  /** 次のチケットまでの閾値 */
  get threshold() {
    return Math.round(this.config.threshold * this.config.thresholdGrowth ** this.issued);
  }

  /** 品物1個のポイント（レシピから自動計算、overrides 優先） */
  pointsOf(itemId, seen = new Set()) {
    if (this.config.overrides[itemId] !== undefined) return this.config.overrides[itemId];
    if (this.points.has(itemId)) return this.points.get(itemId);
    if (seen.has(itemId)) return this.config.rawPoints;
    seen.add(itemId);
    let best = null;
    for (const recipe of this.data.recipes.values()) {
      const out = recipe.outputs.find((entry) => entry.item === itemId);
      if (!out || recipe.id.startsWith('unpack_')) continue;
      let sum = 0;
      for (const input of recipe.inputs) sum += this.pointsOf(input.item, seen) * input.amount;
      const value = (sum * this.config.valueMultiplier + recipe.seconds * this.config.pointsPerSecond) / out.amount;
      if (best === null || value < best) best = value;
    }
    seen.delete(itemId);
    const points = Math.max(1, Math.round(best ?? this.config.rawPoints));
    this.points.set(itemId, points);
    return points;
  }

  canAccept(itemId) {
    const item = this.data.items.get(itemId);
    if (!item) return false;
    return item.category !== 'fluid' && item.category !== 'equipment';
  }

  /** 投入。チケットが出たら hub に足す */
  insert(itemId, amount = 1) {
    if (!this.canAccept(itemId) || amount <= 0) return 0;
    const add = this.pointsOf(itemId) * amount;
    this.total += add;
    this.lifetime += add;
    let tickets = 0;
    while (this.total >= this.threshold) {
      this.total -= this.threshold;
      this.issued += 1;
      tickets += 1;
    }
    if (tickets) this.hub?.addTickets(tickets, 'シンク');
    this.hub?.addSinkPoints?.(add); // ポイント課題（フェーズ6-3 など）
    this.events?.emit('sink:changed', null);
    return amount;
  }

  toJSON() {
    return { total: this.total, lifetime: this.lifetime, issued: this.issued };
  }

  loadFrom(saved = {}) {
    this.reset();
    this.total = saved.total ?? 0;
    this.lifetime = saved.lifetime ?? 0;
    this.issued = saved.issued ?? 0;
  }
}
