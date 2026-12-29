/**
 * spaceElevator.js
 * 軌道エレベーターのランダム納品（エンドコンテンツ。2026-12-03 ユーザー指示、仕様19-5の「完全ランダム・専用アイテムなし・数量もランダム・要求はワールドに保存」）。
 *
 * - チュートリアルを終えると軌道エレベーターが解放される（1.0.0 仕様 5.7。deliveries.json の 0-7 の unlocks）。
 * - エレベーターを建てると、1便ごとに pool から品物（種類数 itemsPerShipment）と数量（min〜max、5単位）をランダムに選んだ要求が出る。
 *   乱数はワールドのシードと便の番号から作るので、同じワールドなら同じ順に出る。出した要求はセーブに保存し、納品が終わるまで変わらない。
 * - 納品はエレベーターを開いて持ち物から行うか、背面の4つの入口へベルトで流し込む（2026-12-25 ユーザー）。
 *   ベルトで届いた品物のうち今の便に要らない分は、中の置き場（building.cargoStore）に貯まり、エレベーターの画面から取り出せる。
 *   貯めた品物は、次の便で要るときに自動で納める。全部そろうと打ち上げボタンが出て、押すと
 *   警告音と秒読みのあと、真ん中のコンテナが真上へ飛んでいく（戻ってこない）。飛び去るとすぐに次の要求が出る（2026-12-25 ユーザー）。
 * - 要求は解放済みの設備で作れる品物だけから選び、数量は便を重ねるほど増える（ramp）。
 * - 送るとチケット（報酬の通貨）がもらえる。チケットは Hub のショップで使う。送った便の数と品物ごとの合計も記録する。
 */
import { createSeededRandom, randomInt } from '../core/random.js';

export const ElevatorState = {
  LOCKED: 'locked', // まだ解放されていない／建てていない
  ACTIVE: 'active', // 要求の納品受付中
  READY: 'ready', // 品物がそろい、打ち上げボタンを待っている
  LAUNCHING: 'launching', // 打ち上げ中
};

/** 打ち上げの段（秒）。警告音と秒読みは Hub と同じ長さ。ロケットへの積み込みの段は無い */
export const ELEVATOR_LAUNCH_STAGES = [
  { id: 'alarm', seconds: 0.8 },
  { id: 'countdown', seconds: 3.0 },
  { id: 'liftoff', seconds: 3.0 },
];

export class SpaceElevatorSystem {
  constructor(gameData, inventory, factory, events, seed = 1, hub = null) {
    this.hub = hub;
    this.data = gameData;
    this.inventory = inventory;
    this.factory = factory;
    this.events = events;
    this.seed = seed;
    this.config = gameData.phases?.spaceElevator ?? { pool: [], itemsPerShipment: [2, 3] };
    this.tps = gameData.config.simulation.ticksPerSecond;
    this.launchTicks = Math.round(ELEVATOR_LAUNCH_STAGES.reduce((sum, stage) => sum + stage.seconds, 0) * this.tps);
    this.reset();
  }

  reset() {
    this.order = null; // { number, requirements: [{ item, amount }] }
    this.delivered = {};
    this.launch = null; // { ticks } 打ち上げ中
    this.shipped = 0; // 送った便の数
    this.totals = {}; // itemId -> これまでに送った合計
  }

  /** 軌道エレベーターが建っているか */
  get built() {
    for (const building of this.factory.buildings.values()) if (building.typeId === 'space_elevator') return true;
    return false;
  }

  get state() {
    if (this.launch) return ElevatorState.LAUNCHING;
    if (!this.built) return ElevatorState.LOCKED;
    return this.orderComplete ? ElevatorState.READY : ElevatorState.ACTIVE;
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
      if (recipe.legacy || !recipe.outputs.some((out) => out.item === itemId)) continue;
      if (recipe.unlockedWith && !unlocked.has(recipe.unlockedWith)) continue;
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

  /** 今の便の品物が全部そろっているか */
  get orderComplete() {
    return Boolean(this.order?.requirements.length) && this.order.requirements.every((req) => this.remainingFor(req) === 0);
  }

  /** 納品した数を1種類だけ決める（納品の枠へ入れた・取り出したとき）。打ち上げ中は変えられない */
  setDelivered(item, amount) {
    const order = this.currentOrder;
    if (this.launch || !order) return;
    const wasComplete = this.orderComplete;
    if (amount > 0) this.delivered[item] = amount;
    else delete this.delivered[item];
    if (!wasComplete && this.orderComplete) this.events.emit('elevator:ready', order);
    this.events.emit('hub:changed', null);
  }

  /** 今の便にまだ足りない品物か（打ち上げ中は受け付けない） */
  needs(item) {
    if (this.launch) return false;
    const requirement = this.currentOrder?.requirements.find((req) => req.item === item);
    return Boolean(requirement) && this.remainingFor(requirement) > 0;
  }

  /** ベルトで届いた1個を納める */
  receive(item) {
    this.setDelivered(item, (this.delivered[item] ?? 0) + 1);
  }

  /** 中に貯めた品物から、今の便に要る分を納める（次の便に移ったとき） */
  deliverFromStore() {
    const building = [...this.factory.buildings.values()].find((entry) => entry.typeId === 'space_elevator');
    if (!building?.cargoStore) return;
    const box = this.factory.cargoBoxOf(building);
    for (const requirement of this.currentOrder?.requirements ?? []) {
      const taken = box.remove(requirement.item, this.remainingFor(requirement));
      if (taken > 0) this.setDelivered(requirement.item, (this.delivered[requirement.item] ?? 0) + taken);
    }
  }

  /** 打ち上げボタンを押せるか（品物がそろっていて、打ち上げ中でない） */
  get canLaunch() {
    return !this.launch && this.orderComplete && this.built;
  }

  /** 打ち上げボタン: 警告音 → 3・2・1 → 発射 */
  pressLaunch() {
    if (!this.canLaunch) return false;
    this.launch = { ticks: 0 };
    this.events.emit('elevator:launchPressed', this.order);
    this.events.emit('hub:changed', null);
    return true;
  }

  /** 打ち上げの今の段 { id, t（段の中の0〜1） }。打ち上げ中でなければ null */
  get launchStage() {
    if (!this.launch) return null;
    let elapsed = this.launch.ticks / this.tps;
    for (const stage of ELEVATOR_LAUNCH_STAGES) {
      if (elapsed < stage.seconds) return { id: stage.id, t: elapsed / stage.seconds };
      elapsed -= stage.seconds;
    }
    return { id: 'liftoff', t: 1 };
  }

  /** 打ち上げを進める（画面外でも毎Tick）。コンテナが飛び去ったら、すぐにチケットを渡して次の便へ移る */
  tick() {
    if (!this.launch) return;
    const before = this.launchStage.id;
    this.launch.ticks += 1;
    const after = this.launchStage.id;
    if (before !== after) this.events.emit('elevator:launchStage', after);
    if (this.launch.ticks < this.launchTicks) return;
    const order = this.order;
    for (const requirement of order.requirements) this.totals[requirement.item] = (this.totals[requirement.item] ?? 0) + requirement.amount;
    this.shipped += 1;
    this.launch = null;
    this.delivered = {};
    this.order = null;
    this.hub?.addTickets(this.ticketsFor(order), `軌道エレベーター 第${order.number}便`);
    this.events.emit('hub:shuttleLaunched', { title: `軌道エレベーター 第${order.number}便` });
    this.events.emit('elevator:shipped', this.shipped);
    this.deliverFromStore();
    this.events.emit('hub:changed', null);
  }

  /** 正面の情報端末に映す内容（2026-12-25）。key が変わったときだけ描き直す */
  get display() {
    const order = this.currentOrder;
    if (!order) return null;
    const stage = this.launchStage;
    const status = stage?.id === 'countdown' ? `発射まで ${Math.max(1, 3 - Math.floor(stage.t * 3))}`
      : stage?.id === 'liftoff' ? '打ち上げ' : stage ? '打ち上げ準備' : this.orderComplete ? '打ち上げできます' : '納品受付中';
    const rows = order.requirements.map((req) => ({ name: this.data.itemName(req.item), have: req.amount - this.remainingFor(req), need: req.amount }));
    return { key: `${order.number}|${status}|${rows.map((row) => row.have).join(';')}`, number: order.number, rows, status, tone: stage ? 'launch' : this.orderComplete ? 'ready' : 'active' };
  }

  /** 画面を作り直すかの判定に使う（ベルトで届いた数・打ち上げの状態が変わると変わる） */
  get signature() {
    return `${this.state}|${this.shipped}|${Object.entries(this.delivered).join(';')}`;
  }

  toJSON() {
    return { order: this.order, delivered: this.delivered, launch: this.launch, shipped: this.shipped, totals: this.totals };
  }

  loadFrom(saved = {}) {
    this.reset();
    this.order = saved.order ?? null;
    this.delivered = saved.delivered ?? {};
    // 2.61 までの「シャトル往復中」の便は、品物がそろった状態（ボタン待ち）として読む
    this.launch = saved.launch && this.order ? { ticks: saved.launch.ticks ?? 0 } : null;
    this.shipped = saved.shipped ?? 0;
    this.totals = saved.totals ?? {};
  }
}
