/**
 * storage.js
 * 倉庫とコンテナ（仕様13・14）。
 *
 * - 中身は スタック管理（13-2）。アイテムごとの合計数を持ち、使用スタック枠数は計算で求める。
 *   枠数は倉庫の種類ごとに固定（小型24・通常48・大型64）。アップグレードはない。
 * - チェスト（旧 小型倉庫）は手動のみ。通常・大型倉庫はベルトで自動搬入・自動搬出する（13-3）。
 *   満杯になると搬入が止まり、上流のベルトも詰まる。搬出速度は接続ベルトの速度に従う。
 * - 仕分け倉庫は「保管対象（入れてよいアイテム）」と「通過可否（搬出口から送り出すか）」を設定できる。
 * - コンテナは独立したインベントリを持つ移動可能な倉庫（14）。回収すると中身ごと持ち運び、
 *   別の場所に置けばそのまま倉庫として使える。トラック・列車への積載は輸送機関の実装で扱う。
 */

/** 中身（{ item: 個数 }）を扱う小さな箱。building.storage をそのまま操作する */
export class StorageBox {
  constructor(counts, stacks, stackSizeOf) {
    this.counts = counts;
    this.stacks = stacks;
    this.stackSizeOf = stackSizeOf;
  }

  count(item) {
    return this.counts[item] ?? 0;
  }

  stacksFor(item, amount) {
    const size = this.stackSizeOf(item);
    if (size <= 0) return Infinity;
    return Math.ceil(amount / size);
  }

  usedStacks() {
    let total = 0;
    for (const [item, amount] of Object.entries(this.counts)) total += this.stacksFor(item, amount);
    return total;
  }

  spaceFor(item) {
    const size = this.stackSizeOf(item);
    if (size <= 0) return 0;
    const current = this.count(item);
    const otherStacks = this.usedStacks() - this.stacksFor(item, current);
    return Math.max(0, (this.stacks - otherStacks) * size - current);
  }

  add(item, amount) {
    const added = Math.min(amount, this.spaceFor(item));
    if (added > 0) this.counts[item] = this.count(item) + added;
    return Math.max(0, added);
  }

  remove(item, amount) {
    const removed = Math.min(amount, this.count(item));
    if (removed <= 0) return 0;
    const left = this.count(item) - removed;
    if (left > 0) this.counts[item] = left;
    else delete this.counts[item];
    return removed;
  }

  total() {
    return Object.values(this.counts).reduce((sum, amount) => sum + amount, 0);
  }
}

/**
 * 箱の中身（{ item: 個数 }）を並べ替える（整理ボタン、2026-12-16）。箱は種類ごとの合計で持つので、
 * 同じアイテムは元からまとまっている。表示の順（キーの順）だけを compare の順に入れ直す（同じオブジェクトのまま）
 */
export function sortCounts(counts, compare) {
  const entries = Object.entries(counts).sort(([a], [b]) => compare(a, b));
  for (const [item] of entries) delete counts[item];
  for (const [item, amount] of entries) counts[item] = amount;
}

export function isStorageDef(def) {
  return def?.kind === 'storage' || def?.kind === 'container';
}

/** 設備の中身を StorageBox で包む（必要なら初期化） */
export function storageOf(factory, building) {
  const def = factory.data.buildings.get(building.typeId);
  if (!building.storage) building.storage = {};
  return new StorageBox(building.storage, def.stacks ?? 24, (item) => factory.data.stackSize(item));
}

/** ベルトから受け取れるか（チェストは手動のみ。仕分け倉庫は保管対象だけ） */
export function storageCanAccept(factory, building, def, item) {
  if (def.manualOnly) return false;
  if (def.filterable && building.filter?.length && !building.filter.includes(item)) return false;
  return storageOf(factory, building).spaceFor(item) > 0;
}

/** 搬出口から次に送り出すアイテム（アイテムの種類を順番に回す） */
export function storageNextOutput(building, def) {
  if (def.manualOnly) return null;
  if (def.filterable && building.passThrough === false) return null;
  const items = Object.keys(building.storage ?? {}).filter((item) => building.storage[item] > 0);
  if (!items.length) return null;
  const index = (building.outputCursorItem ?? 0) % items.length;
  return items[index];
}
