/**
 * spaceElevator.js
 * 軌道エレベーターのランダム納品（エンドコンテンツ。2026-12-03 ユーザー指示、仕様19-5の「完全ランダム・専用アイテムなし・数量もランダム・要求はワールドに保存」）。
 *
 * - チュートリアルを終えると軌道エレベーターが解放される（1.0.0 仕様 5.7。deliveries.json の 0-6 の unlocks）。
 * - エレベーターを建てると、1便ごとに pool から品物（種類数 itemsPerShipment）と数量（min〜max、5単位）をランダムに選んだ要求が出る。
 *   乱数はワールドのシードと便の番号から作るので、同じワールドなら同じ順に出る。出した要求はセーブに保存し、納品が終わるまで変わらない。
 * - 納品はエレベーターを開いて持ち物から行う（要求数量だけ消費、余りは残す）。全部納めるとシャトルが出発し、帰還すると次の要求が出る。
 * - 要求は解放済みの設備で作れる品物だけから選び、数量は便を重ねるほど増える（ramp）。
 * - 送るとチケット（報酬の通貨）がもらえる。チケットは Hub のショップで使う。送った便の数と品物ごとの合計も記録する。
 */
import { createSeededRandom, randomInt } from '../core/random.js';

export const ElevatorState = {
  LOCKED: 'locked', // まだ解放されていない／建てていない
  ACTIVE: 'active', // 要求の納品受付中
  SHUTTLE: 'shuttle', // シャトル往復中
};

export class SpaceElevatorSystem {
  constructor(gameData, inventory, factory, events, seed = 1, roundTripTicks = 600, hub = null) {
    this.hub = hub;
    this.data = gameData;
    this.inventory = inventory;
    this.factory = factory;
    this.events = events;
    this.seed = seed;
    this.config = gameData.phases?.spaceElevator ?? { pool: [], itemsPerShipment: [2, 3] };
    this.tps = gameData.config.simulation.ticksPerSecond;
    this.roundTripTicks = roundTripTicks;
    this.reset();
  }

  reset() {
    this.order = null; // { number, requirements: [{ item, amount }] }
    this.delivered = {};
    this.shuttleTicks = 0;
    this.shipping = false;
    this.shipped = 0; // 送った便の数
    this.totals = {}; // itemId -> これまでに送った合計
  }

  /** 軌道エレベーターが建っているか */
  get built() {
    for (const building of this.factory.buildings.values()) if (building.typeId === 'space_elevator') return true;
    return false;
  }

  get state() {
    if (this.shipping) return ElevatorState.SHUTTLE;
    return this.built ? ElevatorState.ACTIVE : ElevatorState.LOCKED;
  }

  /** 今の便の要求（まだ無ければ作る） */
  get currentOrder() {
    if (!this.order && this.config.pool?.length) this.order = this.generateOrder(this.shipped + 1);
    return this.order;
  }

  /** number 便目の要求をランダムに作る */
  generateOrder(number) {
    const random = createSeededRandom(((this.seed ^ 0xe1e7a7) + Math.imul(number, 2654435761)) >>> 0);
    const [minItems, maxItems] = this.config.itemsPerShipment ?? [2, 3];
    const available = this.config.pool.filter((entry) => this.canProduce(entry.item));
    const pool = available.length >= minItems ? available : [...this.config.pool];
    const ramp = Math.min(1, (this.config.rampStart ?? 1) + number * (this.config.rampPerShipment ?? 0));
    const count = Math.min(pool.length, randomInt(random, minItems, maxItems));
    const requirements = [];
    for (let k = 0; k < count; k += 1) {
      const entry = pool.splice(Math.floor(random() * pool.length), 1)[0];
      const amount = Math.max(5, Math.round((randomInt(random, entry.min, entry.max) * ramp) / 5) * 5);
      requirements.push({ item: entry.item, amount });
    }
    return { number, requirements };
  }

  /** 解放済みの設備（か作業台）で作れる品物か。原料は採掘機が解放済みなら可 */
  canProduce(itemId) {
    const unlocked = this.factory.unlocked;
    const item = this.data.items.get(itemId);
    if (item?.category === 'raw') return unlocked.has('miner');
    for (const recipe of this.data.recipes.values()) {
      if (!recipe.outputs.some((out) => out.item === itemId)) continue;
      if (recipe.building === 'workbench' || unlocked.has(recipe.building)) return true;
    }
    return false;
  }

  /** この便で送るともらえるチケット */
  ticketsFor(order) {
    return (this.config.ticketsBase ?? 2) + (order?.requirements.length ?? 0) * (this.config.ticketsPerKind ?? 1);
  }

  remainingFor(requirement) {
    return Math.max(0, requirement.amount - (this.delivered[requirement.item] ?? 0));
  }

  /** 持ち物から納品できるだけ納品する */
  deliver() {
    const order = this.currentOrder;
    if (this.state !== ElevatorState.ACTIVE || !order) return [];
    const moved = [];
    for (const requirement of order.requirements) {
      const taken = this.inventory.remove(requirement.item, this.remainingFor(requirement));
      if (taken > 0) {
        this.delivered[requirement.item] = (this.delivered[requirement.item] ?? 0) + taken;
        moved.push({ item: requirement.item, amount: taken });
      }
    }
    if (order.requirements.every((req) => this.remainingFor(req) === 0)) {
      this.shipping = true;
      this.shuttleTicks = 0;
      this.events.emit('hub:shuttleLaunched', { title: `軌道エレベーター 第${order.number}便` });
    }
    this.events.emit('hub:changed', null);
    return moved;
  }

  /** シャトルを進める（画面外でも毎Tick） */
  tick() {
    if (!this.shipping) return;
    this.shuttleTicks += 1;
    if (this.shuttleTicks < this.roundTripTicks) return;
    for (const requirement of this.order.requirements) this.totals[requirement.item] = (this.totals[requirement.item] ?? 0) + requirement.amount;
    this.shipped += 1;
    this.hub?.addTickets(this.ticketsFor(this.order), `軌道エレベーター 第${this.order.number}便`);
    this.shipping = false;
    this.shuttleTicks = 0;
    this.delivered = {};
    this.order = null;
    this.events.emit('elevator:shipped', this.shipped);
    this.events.emit('hub:changed', null);
  }

  /** シャトルの往復の進み具合（0〜1）。往復中でなければ null */
  get shuttleProgress() {
    return this.shipping ? this.shuttleTicks / this.roundTripTicks : null;
  }

  get shuttleSecondsLeft() {
    return Math.ceil((this.roundTripTicks - this.shuttleTicks) / this.tps);
  }

  toJSON() {
    return { order: this.order, delivered: this.delivered, shuttleTicks: this.shuttleTicks, shipping: this.shipping, shipped: this.shipped, totals: this.totals };
  }

  loadFrom(saved = {}) {
    this.reset();
    this.order = saved.order ?? null;
    this.delivered = saved.delivered ?? {};
    this.shuttleTicks = saved.shuttleTicks ?? 0;
    this.shipping = Boolean(saved.shipping && this.order);
    this.shipped = saved.shipped ?? 0;
    this.totals = saved.totals ?? {};
  }
}
