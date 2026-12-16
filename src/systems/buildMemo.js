/**
 * buildMemo.js
 * 建築メモ（2026-12-12 ユーザー「建築したいものをメモして、必要な素材の合計を出す」）。
 *
 * - 建築メニューで設備をメモに足す（同じ設備は個数が増える）。
 * - 素材ごとに「必要合計／持っている数」を出し、足りない素材は赤（2026-12-16 ユーザー決定）。
 * - 設備を置いてもメモは減らない。メモの −／✕ で手で消す（2026-12-16 ユーザー決定）。
 * - ワールドのセーブに入る（buildMemo）。
 */
export class BuildMemo {
  constructor(data, events) {
    this.data = data;
    this.events = events;
    /** @type {Map<string, number>} 設備ID → 個数（足した順） */
    this.entries = new Map();
    /** 画面のメモをたたんでいるか */
    this.folded = false;
  }

  get size() {
    return this.entries.size;
  }

  changed() {
    this.events.emit('buildMemo:changed', this);
  }

  /** 設備をメモに足す（個数 +amount） */
  add(typeId, amount = 1) {
    if (!this.data.buildings.has(typeId)) return;
    this.entries.set(typeId, Math.min(999, (this.entries.get(typeId) ?? 0) + amount));
    this.changed();
  }

  /** 個数を決める。0 以下なら消す */
  setCount(typeId, count) {
    if (count <= 0) this.entries.delete(typeId);
    else this.entries.set(typeId, Math.min(999, Math.round(count)));
    this.changed();
  }

  remove(typeId) {
    this.entries.delete(typeId);
    this.changed();
  }

  clear() {
    this.entries.clear();
    this.changed();
  }

  setFolded(folded) {
    this.folded = Boolean(folded);
    this.changed();
  }

  /**
   * 素材の合計（設備の建築費 × 個数）。素材の順は最初に出てきた順
   * @returns {Map<string, number>} アイテムID → 必要な数
   */
  totals() {
    const totals = new Map();
    for (const [typeId, count] of this.entries) {
      const def = this.data.buildings.get(typeId);
      for (const entry of def?.cost ?? []) totals.set(entry.item, (totals.get(entry.item) ?? 0) + entry.amount * count);
    }
    return totals;
  }

  toJSON() {
    return { entries: [...this.entries], folded: this.folded };
  }

  loadFrom(saved) {
    this.entries.clear();
    for (const [typeId, count] of saved?.entries ?? []) {
      if (this.data.buildings.has(typeId) && count > 0) this.entries.set(typeId, Math.min(999, Math.round(count)));
    }
    this.folded = Boolean(saved?.folded);
    this.changed();
  }
}
