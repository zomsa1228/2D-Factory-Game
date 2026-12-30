/**
 * inventory.js
 * プレイヤーの持ち物。「枠にアイコンを置く」方式（2026-11-27 ユーザー指定）。
 * 先頭の9枠がホットバー（hotbar.js）、その後ろに 9×3＝27枠（2026-12-31 ユーザー決定、仕様 #869）。
 *
 * - 枠ごとに { itemId, amount } を持つ。1枠の上限はアイテムの stackSize（基本64）。
 * - 拾ったアイテムは、同じアイテムの空きのある枠 → 空いている枠（emptyOrder の順）に入る。
 * - 使うときは、後ろの枠（右下）から減らす。ホットバーは最後。空になった枠は空きになる（ほかの枠は動かない）。
 * - 枠どうしの入れ替え（move）ができる。同じアイテムなら上限まで重ねる。
 * - 外からは、これまでと同じ count / add / remove / hasAll / counts で扱える。
 * - 整理ボタン（sortBy）と半分に分ける（splitHalf）は 2026-12-16。
 */

/**
 * 整理の並べ方（2026-12-15 ユーザー: 種類順と名前順の両方。オプションで切り替え）
 * - 'kind': items.json の categories の順（原料→インゴット→部品…）、同じ種類の中は items.json の順
 * - 'name': 名前順（日本語の照合順。漢字は読みではなく文字の順）
 * @returns {(a:string, b:string)=>number}
 */
export function itemSortCompare(data, mode = 'kind') {
  if (mode === 'name') {
    const collator = new Intl.Collator('ja');
    return (a, b) => collator.compare(data.itemName(a), data.itemName(b)) || (a < b ? -1 : 1);
  }
  const itemOrder = new Map([...data.items.keys()].map((id, i) => [id, i]));
  const categoryOrder = new Map((data.itemCategories ?? []).map((category, i) => [category.id ?? category, i]));
  const categoryOf = (id) => categoryOrder.get(data.items.get(id)?.category) ?? 999;
  return (a, b) => categoryOf(a) - categoryOf(b) || (itemOrder.get(a) ?? 1e9) - (itemOrder.get(b) ?? 1e9);
}
export class Inventory {
  /**
   * @param {number} maxStacks 枠数
   * @param {(itemId:string)=>number} stackSizeOf アイテムの1枠の上限
   * @param {number} hotbarSize 先頭の何枠がホットバーか（整理で動かさない）
   */
  constructor(maxStacks, stackSizeOf, hotbarSize = 0) {
    this.maxStacks = maxStacks;
    this.stackSizeOf = stackSizeOf;
    this.hotbarSize = hotbarSize;
    /** 品物を入れる空き枠の順（Hotbar が決める） */
    this.emptyOrder = () => [...this.slots.keys()];
    /** @type {Array<{itemId:string, amount:number}|null>} */
    this.slots = new Array(maxStacks).fill(null);
    this.listeners = new Set();
  }

  onChange(handler) {
    this.listeners.add(handler);
  }

  notify() {
    for (const handler of this.listeners) handler(this);
  }

  /** アイテムごとの合計（枠の順。読み取り専用として使う） */
  get counts() {
    const counts = new Map();
    for (const slot of this.slots) if (slot) counts.set(slot.itemId, (counts.get(slot.itemId) ?? 0) + slot.amount);
    return counts;
  }

  count(itemId) {
    let total = 0;
    for (const slot of this.slots) if (slot?.itemId === itemId) total += slot.amount;
    return total;
  }

  usedStacks() {
    return this.slots.filter(Boolean).length;
  }

  /** あと何個入れられるか */
  spaceFor(itemId) {
    const stackSize = this.stackSizeOf(itemId);
    if (stackSize <= 0) return 0; // 液体などは持てない
    let space = 0;
    for (const slot of this.slots) {
      if (!slot) space += stackSize;
      else if (slot.itemId === itemId) space += Math.max(0, stackSize - slot.amount);
    }
    return space;
  }

  /** 入るだけ追加し、実際に追加した数を返す */
  add(itemId, amount) {
    const stackSize = this.stackSizeOf(itemId);
    if (stackSize <= 0 || amount <= 0) return 0;
    let left = amount;
    for (const slot of this.slots) {
      if (left <= 0) break;
      if (slot?.itemId !== itemId || slot.amount >= stackSize) continue;
      const put = Math.min(left, stackSize - slot.amount);
      slot.amount += put;
      left -= put;
    }
    for (const index of left > 0 ? this.emptyOrder(itemId) : []) {
      if (left <= 0) break;
      if (this.slots[index]) continue;
      const put = Math.min(left, stackSize);
      this.slots[index] = { itemId, amount: put };
      left -= put;
    }
    const added = amount - left;
    if (added > 0) this.notify();
    return added;
  }

  /** 取り出せるだけ取り出し、実際の数を返す（後ろの枠から減らす） */
  remove(itemId, amount) {
    let left = amount;
    for (let index = this.slots.length - 1; index >= 0 && left > 0; index -= 1) {
      const slot = this.slots[index];
      if (slot?.itemId !== itemId) continue;
      const take = Math.min(left, slot.amount);
      slot.amount -= take;
      left -= take;
      if (slot.amount <= 0) this.slots[index] = null;
    }
    const removed = amount - left;
    if (removed > 0) this.notify();
    return removed;
  }

  /** {item:個数} がまとめて全部入るか（いまの枠の並びのまま試す） */
  canHoldAll(counts) {
    const trial = new Inventory(this.maxStacks, this.stackSizeOf);
    trial.slots = this.slots.map((slot) => (slot ? { ...slot } : null));
    return Object.entries(counts).every(([itemId, amount]) => trial.add(itemId, amount) === amount);
  }

  hasAll(requirements) {
    return requirements.every((entry) => this.count(entry.item) >= entry.amount);
  }

  /**
   * 枠 from の中身を枠 to へ動かす。to が空なら移動、同じアイテムなら上限まで重ね、違うアイテムなら入れ替える
   */
  move(from, to) {
    if (from === to || !this.slots[from]) return false;
    const source = this.slots[from];
    const target = this.slots[to];
    if (!target) {
      this.slots[to] = source;
      this.slots[from] = null;
    } else if (target.itemId === source.itemId) {
      const room = Math.max(0, this.stackSizeOf(target.itemId) - target.amount);
      const put = Math.min(room, source.amount);
      target.amount += put;
      source.amount -= put;
      if (source.amount <= 0) this.slots[from] = null;
      // 重ねきれなかったら入れ替えと同じ見た目になるよう、そのまま残す
    } else {
      this.slots[to] = source;
      this.slots[from] = target;
    }
    this.notify();
    return true;
  }

  /** 枠 a と b の中身を入れ替える（空き枠とも） */
  swap(a, b) {
    if (a === b || !(a in this.slots) || !(b in this.slots) || (!this.slots[a] && !this.slots[b])) return false;
    [this.slots[a], this.slots[b]] = [this.slots[b], this.slots[a]];
    this.notify();
    return true;
  }

  /** 枠 index に入れる（空きか同じアイテムなら）。入りきらない分はほかの枠へ。入れた数を返す */
  putAt(index, itemId, amount) {
    const stackSize = this.stackSizeOf(itemId);
    if (stackSize <= 0 || amount <= 0) return 0;
    const slot = this.slots[index];
    let put = 0;
    if (!slot) {
      put = Math.min(amount, stackSize);
      this.slots[index] = { itemId, amount: put };
    } else if (slot.itemId === itemId) {
      put = Math.min(amount, Math.max(0, stackSize - slot.amount));
      slot.amount += put;
    }
    const rest = amount - put;
    const more = rest > 0 ? this.add(itemId, rest) : 0;
    if (put > 0 && more === 0) this.notify();
    return put + more;
  }

  /** 枠 index から取り出す（その枠のアイテムだけ）。取り出した数を返す */
  takeAt(index, itemId, amount) {
    const slot = this.slots[index];
    if (!slot || slot.itemId !== itemId || amount <= 0) return 0;
    const taken = Math.min(amount, slot.amount);
    slot.amount -= taken;
    if (slot.amount <= 0) this.slots[index] = null;
    if (taken > 0) this.notify();
    return taken;
  }

  /**
   * 枠 from から枠 to へ amount 個動かす（スタック分割）。全部なら move と同じ（違うアイテムは入れ替え）。
   * 一部だけのときは、to が空か同じアイテムのときだけ動かす。動かした数を返す
   */
  moveAmount(from, to, amount) {
    const source = this.slots[from];
    if (from === to || !source) return 0;
    if (amount >= source.amount) {
      const before = source.amount;
      const target = this.slots[to];
      if (target && target.itemId === source.itemId) {
        const room = Math.max(0, this.stackSizeOf(target.itemId) - target.amount);
        if (room <= 0) return 0;
      }
      this.move(from, to);
      const after = this.slots[from]?.itemId === source.itemId ? this.slots[from].amount : 0;
      return target && target.itemId !== source.itemId ? before : before - after;
    }
    const target = this.slots[to];
    let put = 0;
    if (!target) {
      put = amount;
      this.slots[to] = { itemId: source.itemId, amount: put };
    } else if (target.itemId === source.itemId) {
      put = Math.min(amount, Math.max(0, this.stackSizeOf(target.itemId) - target.amount));
      target.amount += put;
    } else return 0;
    source.amount -= put;
    if (source.amount <= 0) this.slots[from] = null;
    if (put > 0) this.notify();
    return put;
  }

  /**
   * 整理（2026-12-12/12-15 ユーザー）: 同じアイテムをまとめ、order の順に並べて、空き枠を詰める。ホットバーは動かさない。
   * @param {(a:string, b:string)=>number} compare アイテムIDの並べ方
   */
  sortBy(compare) {
    const totals = new Map();
    for (const slot of this.slots.slice(this.hotbarSize)) if (slot) totals.set(slot.itemId, (totals.get(slot.itemId) ?? 0) + slot.amount);
    const items = [...totals.keys()].sort(compare);
    const slots = [...this.slots.slice(0, this.hotbarSize), ...new Array(this.maxStacks - this.hotbarSize).fill(null)];
    let index = this.hotbarSize;
    for (const itemId of items) {
      const stackSize = Math.max(1, this.stackSizeOf(itemId));
      let left = totals.get(itemId);
      while (left > 0 && index < slots.length) {
        const put = Math.min(left, stackSize);
        slots[index] = { itemId, amount: put };
        index += 1;
        left -= put;
      }
    }
    this.slots = slots;
    this.notify();
  }

  /**
   * 半分に分ける（2026-12-15 ユーザー「アイテムは半分に分けるボタンで分ける」）: 枠の半分（切り捨て）を空き枠へ。
   * @returns {number|null} 分けた先の枠（分けられなければ null）
   */
  splitHalf(index) {
    const slot = this.slots[index];
    if (!slot || slot.amount < 2) return null;
    // 上の持ち物の空きから使い、無ければホットバーの空きへ
    let to = this.slots.indexOf(null, this.hotbarSize);
    if (to < 0) to = this.slots.indexOf(null);
    if (to < 0) return null;
    const half = Math.floor(slot.amount / 2);
    slot.amount -= half;
    this.slots[to] = { itemId: slot.itemId, amount: half };
    this.notify();
    return to;
  }

  /** 枠の一覧（UI 表示用。空き枠は null） */
  toStacks() {
    return this.slots.map((slot) => (slot ? { ...slot } : null));
  }

  /** 中身をすべて捨てる */
  clear() {
    this.slots = new Array(this.maxStacks).fill(null);
    this.notify();
  }

  /** セーブ: 合計（古い形式と互換）。並びは layoutJSON に別に入れる */
  toJSON() {
    return Object.fromEntries(this.counts);
  }

  /**
   * 枠数を変える（バッグの着け外し。仕様 4-5）。
   * 減らすときは、はみ出す枠の中身を前の空き枠へ詰め直す。入りきらなければ何も変えずに false。
   */
  resize(count) {
    count = Math.max(1, Math.floor(count));
    if (count === this.maxStacks) return true;
    if (count > this.maxStacks) {
      this.slots.length = count;
      this.slots.fill(null, this.maxStacks);
      this.maxStacks = count;
      this.notify();
      return true;
    }
    const extra = this.slots.slice(count).filter(Boolean);
    const trial = new Inventory(count, this.stackSizeOf);
    trial.slots = this.slots.slice(0, count).map((slot) => (slot ? { ...slot } : null));
    for (const slot of extra) {
      if (trial.spaceFor(slot.itemId) < slot.amount) return false;
      trial.add(slot.itemId, slot.amount);
    }
    this.slots = trial.slots;
    this.maxStacks = count;
    this.notify();
    return true;
  }

  layoutJSON() {
    return this.slots.map((slot) => (slot ? [slot.itemId, slot.amount] : null));
  }

  /**
   * @param {Record<string, number>} saved アイテムごとの合計
   * @param {Array|null} layout 枠の並び（無ければ合計から詰めて置く）
   */
  loadFrom(saved, layout = null) {
    this.slots = new Array(this.maxStacks).fill(null);
    const totals = new Map(Object.entries(saved ?? {}).filter(([, amount]) => amount > 0));
    // 並びが保存されていれば、その位置に戻す（合計と食い違う分は捨てる・足す）
    if (Array.isArray(layout)) {
      layout.slice(0, this.maxStacks).forEach((entry, index) => {
        if (!entry) return;
        const [itemId, amount] = entry;
        const left = totals.get(itemId) ?? 0;
        const stackSize = this.stackSizeOf(itemId);
        const put = Math.min(amount, left, stackSize > 0 ? stackSize : 0);
        if (put <= 0) return;
        this.slots[index] = { itemId, amount: put };
        totals.set(itemId, left - put);
      });
    }
    for (const [itemId, amount] of totals) if (amount > 0) this.add(itemId, amount);
    this.notify();
  }
}
