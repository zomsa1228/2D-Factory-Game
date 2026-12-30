/**
 * deathCrate.js
 * 倒れたときの「落とし物ボックス」（2026-12-03 ユーザー指示）。
 *
 * - 倒れたら、持ち物（ホットバーも）と装備枠（バッグ・パラシュート）の中身を全部、その場に置く箱へ移す。プレイヤーは Hub の前で起き上がる。
 * - 箱は倉庫の一種（kind: storage・manualOnly）。ベルトの出入口は無く、手で取り出すだけ。建設メニューには出ず、撤去もできない。
 * - 箱から取り出したバッグ・パラシュートは、装備枠が空いていれば自動で装備し直す。ピッケルなどの道具はホットバーに戻る。
 * - 空になったら箱は消える。何度倒れても、そのたびに新しい箱ができる（前の箱は残る）。
 * - 倒れた場所に置けないとき（設備・坂・水の上など）は、近くの置ける場所を探す。どこにも置けなければ Hub の保管へ入れる。
 * - 持ち運び中のコンテナ（撤去して持っているもの）は箱に入らないので、そのまま持っている。
 */
import { storageOf } from './storage.js';
import { GEAR_SLOTS } from './gear.js';

export const DEATH_CRATE = 'death_crate';
const SEARCH_RADIUS = 6; // 仮値: 置ける場所を探す範囲（ブロック）

export function isDeathCrate(building) {
  return building?.typeId === DEATH_CRATE;
}

export class DeathCrates {
  constructor(game) {
    this.game = game;
  }

  /** ワールドにある落とし物ボックス */
  list() {
    return [...this.game.factory.buildings.values()].filter(isDeathCrate);
  }

  /** プレイヤーにいちばん近い箱 { building, x, y, z, distance } */
  nearest() {
    const position = this.game.player.position;
    let best = null;
    for (const building of this.list()) {
      const x = building.x + 0.5;
      const z = building.z + 0.5;
      const y = (building.y ?? 0) + 1;
      const distance = Math.hypot(x - position.x, z - position.z);
      if (!best || distance < best.distance) best = { building, x, y, z, distance };
    }
    return best;
  }

  /**
   * 倒れたときに呼ぶ（プレイヤーをHubへ移す前）。持ち物と装備を箱へ移す。
   * @returns {{ building: object|null, toHub: boolean, total: number } | null} 何も持っていなければ null
   */
  dropAll() {
    const { inventory, gear, factory } = this.game;
    const contents = {};
    for (const [item, amount] of inventory.counts) if (amount > 0) contents[item] = (contents[item] ?? 0) + amount;
    for (const slot of GEAR_SLOTS) {
      const item = gear.itemIn(slot.id);
      if (item) contents[item] = (contents[item] ?? 0) + 1;
    }
    const total = Object.values(contents).reduce((sum, amount) => sum + amount, 0);
    if (total <= 0) return null;

    const spot = this.findSpot();
    let building = null;
    if (spot) {
      const result = factory.place(DEATH_CRATE, spot.x, spot.z, 0, { y: spot.y, storage: contents });
      if (result?.ok) building = result.building;
    }
    if (!building) {
      // 置ける場所が無い: Hub の保管へ（入りきらない分は失われる。仮仕様）
      for (const [item, amount] of Object.entries(contents)) factory.cloud.add(item, amount);
    }
    inventory.clear();
    for (const slot of GEAR_SLOTS) gear.slots[slot.id] = null;
    gear.syncBag();
    this.game.events.emit('gear:changed', null);
    return { building, toHub: !building, total };
  }

  /** 倒れた場所の近くで、箱を置けるセルと高さ（自分の足元の床に置く） */
  findSpot() {
    const { factory, player } = this.game;
    const px = Math.floor(player.position.x);
    const pz = Math.floor(player.position.z);
    const ref = player.position.y + 0.3;
    // 建設メニューに出ない設備なので、置けるかの確認の間だけ解放済みとして扱う
    const had = factory.unlocked.has(DEATH_CRATE);
    factory.unlocked.add(DEATH_CRATE);
    try {
      for (let radius = 0; radius <= SEARCH_RADIUS; radius += 1) {
        const ring = [];
        for (let dx = -radius; dx <= radius; dx += 1) for (let dz = -radius; dz <= radius; dz += 1) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) === radius) ring.push({ x: px + dx, z: pz + dz, d: dx * dx + dz * dz });
        }
        ring.sort((a, b) => a.d - b.d);
        for (const cell of ring) {
          const y = Math.round(factory.floorBelow(cell.x + 0.5, cell.z + 0.5, radius === 0 ? ref : ref + 1));
          if (Math.abs(y - player.position.y) > 3) continue; // 崖の上・下には置かない（取りに戻れるように）
          if (factory.checkPlacement(DEATH_CRATE, cell.x, cell.z, 0, { ignoreCost: true, y }).ok) return { x: cell.x, z: cell.z, y };
        }
      }
    } finally {
      if (!had) factory.unlocked.delete(DEATH_CRATE);
    }
    return null;
  }

  /** 箱から取り出した後に呼ぶ: バッグ・パラシュートを装備し直し、空になった箱を消す。消したら true */
  afterTake(building) {
    const { gear, inventory } = this.game;
    for (const slot of GEAR_SLOTS) {
      if (gear.has(slot.id)) continue;
      const item = [...inventory.counts.keys()].find((id) => gear.fits(slot.id, id));
      if (item) gear.equip(item);
    }
    const box = storageOf(this.game.factory, building);
    if (box.total() > 0) return false;
    this.remove(building);
    return true;
  }

  /** 箱を消す（撤去と違い、建設コストの返却も音も無い） */
  remove(building) {
    const { factory } = this.game;
    if (!factory.buildings.has(building.id)) return;
    const def = this.game.data.buildings.get(building.typeId);
    factory.releaseCells(def, building);
    factory.dropBuilding(building);
    factory.conveyor.markDirty();
    this.game.events.emit('building:removed', { building, returned: [], replaced: true });
  }
}
