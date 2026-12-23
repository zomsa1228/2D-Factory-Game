/**
 * gear.js
 * 装備枠に入れて身に着ける物（バッグ・パラシュート）。
 *
 * - 装備枠は持ち物（Inventory）とは別に数える。外すと持ち物へ戻り、持ち物から枠へ入れ直せる。
 * - ピッケル・斧は 2026-12-23 のユーザー指示で装備枠から手（ホットバー）へ移した（handTools.js）。
 */
export const GEAR_SLOTS = [
  // 1.0.0 仕様 4-5（2026-12-08）
  { id: 'back', label: 'バッグ', icon: 'backpack', use: '持ち物が9枠増える' },
  { id: 'parachute', label: 'パラシュート', icon: 'umbrella', use: '空中でジャンプして開く' },
];

/** バッグで増える枠数（アイテムの extraSlots、無ければ 9） */
export const BAG_EXTRA_SLOTS = 9;

export class Gear {
  constructor(gameData, inventory, events) {
    this.data = gameData;
    this.inventory = inventory;
    this.events = events;
    this.slots = {};
    this.baseStacks = inventory.maxStacks;
    this.reset();
  }

  /** 今の装備で持ち物が何枠になるか */
  stacksFor(backItem) {
    if (!backItem) return this.baseStacks;
    return this.baseStacks + (this.data.items.get(backItem)?.extraSlots ?? BAG_EXTRA_SLOTS);
  }

  /** 持ち物の枠数をバッグに合わせる（倒れて装備が箱へ移ったときなど） */
  syncBag() {
    if (!this.inventory.resize(this.stacksFor(this.slots.back))) {
      // 減らせない（ふつうは空にした後に呼ぶので起きない）: 枠は残したままにする
    }
  }

  /** 初期状態（何も着けていない） */
  reset() {
    this.slots = Object.fromEntries(GEAR_SLOTS.map((slot) => [slot.id, null]));
  }

  /** その枠に入れられるアイテムか */
  fits(slotId, itemId) {
    return Boolean(itemId) && this.data.items.get(itemId)?.gearSlot === slotId;
  }

  /** アイテムが入る枠（装備できない物は null） */
  slotFor(itemId) {
    const slotId = this.data.items.get(itemId)?.gearSlot;
    return GEAR_SLOTS.some((slot) => slot.id === slotId) ? slotId : null;
  }

  /** 装備しているか（slotId = 'back' | 'parachute'） */
  has(slotId) {
    return Boolean(this.slots[slotId]);
  }

  itemIn(slotId) {
    return this.slots[slotId] ?? null;
  }

  /** 持ち物から装備する。枠に別の物があれば持ち物へ戻して入れ替える */
  equip(itemId) {
    const slotId = this.slotFor(itemId);
    if (!slotId) return { ok: false, reason: 'この枠には装備できません' };
    if (this.inventory.count(itemId) <= 0) return { ok: false, reason: `${this.data.itemName(itemId)}を持っていません` };
    const previous = this.slots[slotId];
    this.inventory.remove(itemId, 1);
    if (slotId === 'back') this.inventory.resize(Math.max(this.inventory.maxStacks, this.stacksFor(itemId)));
    if (previous) this.inventory.add(previous, 1);
    this.slots[slotId] = itemId;
    this.events.emit('gear:changed', slotId);
    return { ok: true, slotId };
  }

  /** 外して持ち物へ戻す（持ち物がいっぱいなら外さない） */
  unequip(slotId) {
    const itemId = this.slots[slotId];
    if (!itemId) return { ok: false, reason: '何も装備していません' };
    if (slotId === 'back') {
      const before = this.inventory.maxStacks;
      if (!this.inventory.resize(this.baseStacks)) return { ok: false, reason: '持ち物が多すぎてバッグを外せません' };
      if (this.inventory.spaceFor(itemId) < 1) {
        this.inventory.resize(before);
        return { ok: false, reason: '持ち物がいっぱいで外せません' };
      }
    } else if (this.inventory.spaceFor(itemId) < 1) return { ok: false, reason: '持ち物がいっぱいで外せません' };
    this.inventory.add(itemId, 1);
    this.slots[slotId] = null;
    this.events.emit('gear:changed', slotId);
    return { ok: true, itemId };
  }

  toJSON() {
    return { ...this.slots };
  }

  /** 古いセーブに残っているピッケル・斧の枠は main.moveToolsToHand が持ち物へ移す */
  loadFrom(saved) {
    this.reset();
    for (const slot of GEAR_SLOTS) if (this.fits(slot.id, saved?.[slot.id])) this.slots[slot.id] = saved[slot.id];
    this.syncBag();
    this.events.emit('gear:changed', null);
  }
}
