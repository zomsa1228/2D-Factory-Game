/**
 * hotbar.js
 * ホットバー（仕様8-5）。9枠。
 *
 * - 持ち物（inventory.js）の先頭の9枠がホットバー（2026-12-31 ユーザー決定、仕様 #869）。品物は実際にこの枠に入っていて、何でも入れられる。
 * - 手に持てるのは、使い道のある物（items.json で equip を持つ物）だけ。空の枠・鉱石や部品の枠・「しまう」は素手と同じ。
 * - 拾った物は、使える物はホットバーの空きから、鉱石や部品は上の持ち物の空きから入る（emptyOrder）。
 */
export const HOTBAR_SIZE = 9;

export class Hotbar {
  constructor(gameData, inventory, events) {
    this.data = gameData;
    this.inventory = inventory;
    this.events = events;
    this.selected = -1; // 最初は素手（機械・施設を選べる）
    inventory.emptyOrder = (itemId) => this.emptyOrder(itemId);
  }

  /** 使い道のある物（手に持てる物）か */
  isEquipItem(itemId) {
    return Boolean(this.data.items.get(itemId)?.equip);
  }

  /** 新しく手に入れた物を入れる空き枠の順 */
  emptyOrder(itemId) {
    const indexes = [...this.inventory.slots.keys()];
    const bar = indexes.slice(0, HOTBAR_SIZE);
    const main = indexes.slice(HOTBAR_SIZE);
    const equip = this.data.items.get(itemId)?.equip;
    if (!equip) return [...main, ...bar];
    // 道具は選べる対象が変わるので、今選んでいる空きの枠（素手）は後回しにする
    if (equip.type === 'tool') bar.sort((a, b) => (a === this.selected) - (b === this.selected));
    return [...bar, ...main];
  }

  /** 枠の中身 { item, amount }。空なら null */
  entry(index) {
    const slot = index >= 0 && index < HOTBAR_SIZE ? this.inventory.slots[index] : null;
    return slot ? { item: slot.itemId, amount: slot.amount } : null;
  }

  /** 手に持っている物。使い道の無い物の枠を選んでいる間は素手と同じなので null */
  get selectedEntry() {
    const entry = this.entry(this.selected);
    return entry && this.isEquipItem(entry.item) ? entry : null;
  }

  /** 品物の性能（items.json の equip）。無ければ null */
  equipOf(entry) {
    const equip = entry ? this.data.items.get(entry.item)?.equip ?? null : null;
    // 銃はアタッチメント込みの性能（1.0.0 ガンスミス台）
    return equip && this.gunsmith ? this.gunsmith.apply(entry.item, equip) : equip;
  }

  /** 使える状態か（持っている間だけ） */
  isAvailable(entry) {
    return Boolean(entry) && this.inventory.count(entry.item) > 0;
  }

  nameOf(entry) {
    return entry ? this.data.itemName(entry.item) : '空き枠';
  }

  slotOfItem(itemId) {
    return this.inventory.slots.slice(0, HOTBAR_SIZE).findIndex((slot) => slot?.itemId === itemId);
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

  /** 持っている物を枠 index へ移す（1枠分。元からあった物とは入れ替わる）。持っていなければ false */
  assign(index, itemId) {
    if (index < 0 || index >= HOTBAR_SIZE) return false;
    if (this.inventory.slots[index]?.itemId === itemId) return true;
    return this.inventory.swap(this.inventory.slots.findIndex((slot) => slot?.itemId === itemId), index);
  }

  /** 使った分を減らす。手に持っている枠から先に、足りない分はほかの枠から。減らした数を返す */
  consume(itemId, amount) {
    const taken = this.selected >= 0 ? this.inventory.takeAt(this.selected, itemId, amount) : 0;
    return taken < amount ? taken + this.inventory.remove(itemId, amount - taken) : taken;
  }

  /** 中身は持ち物の枠として保存する（inventoryLayout の先頭9つ） */
  toJSON() {
    return { selected: this.selected, inInventory: true };
  }

  /** 持ち物を読み込んだ後に呼ぶ */
  loadFrom(saved) {
    // 2.114.0 より前のセーブは、枠が品物の種類を指していた。持っている物だけ、同じ番号の枠へ移す
    if (!saved?.inInventory) {
      saved?.slots?.slice(0, HOTBAR_SIZE).forEach((entry, index) => {
        if (entry?.item) this.assign(index, entry.item);
      });
    }
    this.selected = Number.isInteger(saved?.selected) ? saved.selected : -1;
    this.events.emit('hotbar:changed', null);
  }
}
