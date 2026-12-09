/**
 * inventory.js
 * プレイヤーの持ち物。9×3＝27枠の「枠にアイコンを置く」方式（2026-11-27 ユーザー指定）。
 *
 * - 枠ごとに { itemId, amount } を持つ。1枠の上限はアイテムの stackSize（基本64）。
 * - 拾ったアイテムは、同じアイテムの空きのある枠 → 左上から空いている枠 の順に入る。
 * - 使うときは、後ろの枠（右下）から減らす。空になった枠は空きになる（ほかの枠は動かない）。
 * - 枠どうしの入れ替え（move）ができる。同じアイテムなら上限まで重ねる。
 * - 外からは、これまでと同じ count / add / remove / hasAll / counts で扱える。
 */
export class Inventory {
  /**
   * @param {number} maxStacks 枠数
   * @param {(itemId:string)=>number} stackSizeOf アイテムの1枠の上限
   */
  constructor(maxStacks, stackSizeOf) {
    this.maxStacks = maxStacks;
    this.stackSizeOf = stackSizeOf;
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
    for (let index = 0; index < this.slots.length && left > 0; index += 1) {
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
