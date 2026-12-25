/**
 * hotbar.js
 * ホットバー（仕様8-5）の中身。9スロット。
 *
 * - ソナーは N キーでいつでも使える常備機能（2026-12-03）。固定のスロットは無く、1〜9番すべてに装備（武器・回復用の食事など）を登録できる。
 *   2026-12-23 ユーザー指示でピッケル・斧は装備枠からここ（手）へ移した。手に持っている物で選べる対象が変わる（handTools.js）。
 *   何も無いスロットと「しまう」は素手。登録できる範囲は仕様で未確定のため、
 *   items.json で equip を持つアイテムだけを対象にする（仮）。
 * - 装備を初めて手に入れたら空きスロットへ自動で入れる。プレイヤーが外したものは自動では戻さない。
 * - スロットはアイテムの「種類」を指す。持っていない間はスロットを暗く表示し、使えない。
 */
export const HOTBAR_SIZE = 9;

/** 固定スロットの道具（2026-12-03 から無し。Mod などで config.hotbar.fixed を足したときのための名前表） */
export const TOOLS = {};

export class Hotbar {
  constructor(gameData, inventory, events) {
    this.data = gameData;
    this.inventory = inventory;
    this.events = events;
    this.fixed = (gameData.config.hotbar?.fixed ?? []).filter((tool) => TOOLS[tool]);
    this.reset();
    inventory.onChange(() => this.autoAssign());
  }

  reset() {
    this.slots = Array.from({ length: HOTBAR_SIZE }, (_, index) => (this.fixed[index] ? { tool: this.fixed[index] } : null));
    this.dismissed = new Set();
    this.selected = -1; // 最初は素手（機械・施設を選べる）
  }

  /** 装備として登録できるアイテムか */
  isEquipItem(itemId) {
    return Boolean(this.data.items.get(itemId)?.equip);
  }

  isFixed(index) {
    return index < this.fixed.length;
  }

  entry(index) {
    return this.slots[index] ?? null;
  }

  get selectedEntry() {
    return this.entry(this.selected);
  }

  /** スロットの装備の性能（items.json の equip）。道具なら null */
  equipOf(entry) {
    const equip = entry?.item ? this.data.items.get(entry.item)?.equip ?? null : null;
    // 銃はアタッチメント込みの性能（1.0.0 ガンスミス台）
    return equip && this.gunsmith ? this.gunsmith.apply(entry.item, equip) : equip;
  }

  /** 使える状態か（装備は持っている間だけ） */
  isAvailable(entry) {
    if (!entry) return false;
    if (entry.tool) return true;
    return this.inventory.count(entry.item) > 0;
  }

  nameOf(entry) {
    if (!entry) return '空きスロット';
    return entry.tool ? TOOLS[entry.tool]?.name ?? entry.tool : this.data.itemName(entry.item);
  }

  shortOf(entry) {
    if (!entry) return '';
    return entry.tool ? TOOLS[entry.tool]?.short ?? '?' : this.data.itemName(entry.item).slice(0, 1);
  }

  slotOfItem(itemId) {
    return this.slots.findIndex((entry) => entry?.item === itemId);
  }

  select(index) {
    this.selected = (index + HOTBAR_SIZE) % HOTBAR_SIZE;
    this.events.emit('hotbar:changed', null);
  }

  /** 隣へ持ち替える（コントローラー）。端の先は素手 */
  cycle(dir) {
    this.selected = ((this.selected + 1 + dir + HOTBAR_SIZE + 1) % (HOTBAR_SIZE + 1)) - 1;
    this.events.emit('hotbar:changed', null);
  }

  /** しまう（1.0.0 仕様 6.5）: 何も手に持っていない状態にする（selected = -1）。もう一度でも素手のまま */
  holster() {
    this.selected = -1;
    this.events.emit('hotbar:changed', null);
  }

  get holstered() {
    return this.selected < 0;
  }

  /** 新しく手に入れた装備を空きスロットへ入れる */
  autoAssign() {
    let changed = false;
    for (const [itemId, amount] of this.inventory.counts) {
      if (amount <= 0 || !this.isEquipItem(itemId) || this.dismissed.has(itemId) || this.slotOfItem(itemId) >= 0) continue;
      const isFree = (entry, index) => !entry && !this.isFixed(index);
      // 道具は選べる対象が変わるので、今選んでいる空きスロット（素手）は避けて入れる
      const tool = this.data.items.get(itemId).equip.type === 'tool';
      let free = tool ? this.slots.findIndex((entry, index) => isFree(entry, index) && index !== this.selected) : -1;
      if (free < 0) free = this.slots.findIndex(isFree);
      if (free < 0) break;
      this.slots[free] = { item: itemId };
      changed = true;
    }
    if (changed) this.events.emit('hotbar:changed', null);
  }

  /** スロットへ登録する（同じアイテムが他のスロットにあれば移す） */
  assign(index, itemId) {
    if (this.isFixed(index) || index < 0 || index >= HOTBAR_SIZE || !this.isEquipItem(itemId)) return false;
    const previous = this.slotOfItem(itemId);
    if (previous >= 0) this.slots[previous] = null;
    this.slots[index] = { item: itemId };
    this.dismissed.delete(itemId);
    this.events.emit('hotbar:changed', null);
    return true;
  }

  clear(index) {
    const entry = this.slots[index];
    if (!entry || this.isFixed(index)) return;
    if (entry.item) this.dismissed.add(entry.item);
    this.slots[index] = null;
    this.events.emit('hotbar:changed', null);
  }

  toJSON() {
    return { slots: this.slots, dismissed: [...this.dismissed], selected: this.selected };
  }

  loadFrom(saved) {
    this.reset();
    if (saved?.slots) {
      saved.slots.slice(0, HOTBAR_SIZE).forEach((entry, index) => {
        if (this.isFixed(index)) return;
        this.slots[index] = entry?.item && this.isEquipItem(entry.item) ? { item: entry.item } : null;
      });
    }
    this.dismissed = new Set(saved?.dismissed ?? []);
    this.selected = Number.isInteger(saved?.selected) ? saved.selected : -1;
    this.autoAssign();
    this.events.emit('hotbar:changed', null);
  }
}
