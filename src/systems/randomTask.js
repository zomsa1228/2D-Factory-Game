/**
 * randomTask.js
 * ランダムタスク（2026-12-16 ユーザー決定。シンク廃止の代わりのチケット稼ぎの1つ）。
 *
 * - チュートリアルを終えると、Hub の「納品」に1件だけ出る（同時に1件）。
 * - 中身は解放済みの設備で作れる製品（phases.json の randomTask.pool から）を1種類、数量は min〜max（5単位）。
 * - 持ち物から納品すると、その場でチケット（品物ごとの tickets、既定 ticketsBase）がもらえ、次のタスクが出る。シャトルは使わない。
 * - 引き直しは無料。ただし rerollSeconds 秒（ゲーム内の時間）に1回まで。
 * - 乱数はワールドのシードと通し番号（納品・引き直しのたびに1増える）から作るので、同じワールドなら同じ順に出る。
 * - 数値は仮値（Claude判断 2026-12-16）。
 */
import { createSeededRandom, randomInt } from '../core/random.js';

export class RandomTaskSystem {
  constructor(gameData, inventory, factory, events, seed = 1, hub = null) {
    this.data = gameData;
    this.inventory = inventory;
    this.factory = factory;
    this.events = events;
    this.seed = seed;
    this.hub = hub;
    this.config = { pool: [], ticketsBase: 1, rerollSeconds: 30, ...(gameData.phases?.randomTask ?? {}) };
    this.tps = gameData.config.simulation.ticksPerSecond;
    this.reset();
  }

  reset() {
    this.task = null; // { serial, item, amount, tickets }
    this.delivered = 0;
    this.serial = 0; // 作ったタスクの通し番号
    this.completed = 0; // 納品したタスクの数
    this.rerollTicks = 0; // 次に引き直せるまでの残りTick
  }

  /** ランダムタスクが出ているか（チュートリアル後） */
  get available() {
    return Boolean(this.hub?.tutorialDone) && this.config.pool.length > 0;
  }

  /** 今のタスク（まだ無ければ作る）。出せる品物が無ければ null */
  get current() {
    if (!this.available) return null;
    if (!this.task) this.task = this.generate();
    return this.task;
  }

  /** 作れる品物から1つ選んでタスクを作る */
  generate() {
    const memo = new Map();
    const pool = this.config.pool.filter((entry) => this.data.items.has(entry.item) && this.canMake(entry.item, memo));
    if (!pool.length) return null;
    this.serial += 1;
    const random = createSeededRandom(((this.seed ^ 0x7a5c3d) + Math.imul(this.serial, 2246822519)) >>> 0);
    let entry = pool[Math.floor(random() * pool.length)];
    // 引き直しで同じ品物が続かないようにする（候補が2つ以上あるとき）
    if (this.task && entry.item === this.task.item && pool.length > 1) entry = pool[(pool.indexOf(entry) + 1 + Math.floor(random() * (pool.length - 1))) % pool.length];
    const amount = Math.max(5, Math.round(randomInt(random, entry.min, entry.max) / 5) * 5);
    return { serial: this.serial, item: entry.item, amount, tickets: entry.tickets ?? this.config.ticketsBase ?? 1 };
  }

  /**
   * 今解放されている設備（と Hub の作業台）だけで、材料までさかのぼって作れるか。原料は採掘できる（採掘機が解放済みか手掘り）ものとする。
   * 採取・釣り・家畜など設備の無い入手（レシピの無い品物）は作れる扱い
   */
  canMake(itemId, memo = new Map(), depth = 0) {
    if (memo.has(itemId)) return memo.get(itemId);
    if (depth > 12) return false;
    memo.set(itemId, false); // 循環するレシピは作れない扱いで止める
    const unlocked = this.factory.unlocked;
    const recipes = [...this.data.recipes.values()].filter((recipe) => recipe.outputs.some((out) => out.item === itemId) && !recipe.id.startsWith('unpack_'));
    let ok = recipes.length === 0;
    for (const recipe of recipes) {
      if (!(recipe.building === 'workbench' || unlocked.has(recipe.building))) continue;
      if ((recipe.inputs ?? []).every((input) => this.canMake(input.item, memo, depth + 1))) {
        ok = true;
        break;
      }
    }
    memo.set(itemId, ok);
    return ok;
  }

  get remaining() {
    return this.task ? Math.max(0, this.task.amount - this.delivered) : 0;
  }

  get canReroll() {
    return Boolean(this.current) && this.rerollTicks <= 0;
  }

  get rerollSecondsLeft() {
    return Math.ceil(this.rerollTicks / this.tps);
  }

  /** 引き直す（無料、rerollSeconds に1回）。入れていた分は持ち物へ戻す */
  reroll() {
    if (!this.canReroll) return false;
    if (this.delivered > 0) this.hub?.giveItems({ [this.task.item]: this.delivered });
    this.delivered = 0;
    this.task = this.generate();
    this.rerollTicks = Math.round((this.config.rerollSeconds ?? 30) * this.tps);
    this.events.emit('hub:changed', null);
    return true;
  }

  /** 持ち物から納品できるだけ納品する。揃ったらチケットを渡して次のタスクを出す。戻り値は入れた数 */
  deliver() {
    const task = this.current;
    if (!task) return 0;
    const taken = this.inventory.remove(task.item, this.remaining);
    if (taken <= 0) return 0;
    this.delivered += taken;
    if (this.remaining === 0) {
      this.completed += 1;
      const name = this.data.itemName ? this.data.itemName(task.item) : task.item;
      this.task = null;
      this.delivered = 0;
      this.hub?.addTickets(task.tickets, `ランダムタスク ${name}×${task.amount}`);
      this.events.emit('randomTask:completed', task);
    }
    this.events.emit('hub:changed', null);
    return taken;
  }

  tick() {
    if (this.rerollTicks > 0) this.rerollTicks -= 1;
  }

  /** 画面の作り直しが要るかを見るための文字列 */
  get signature() {
    return `${this.task?.serial ?? 0}|${this.delivered}|${this.rerollTicks > 0 ? this.rerollSecondsLeft : 0}`;
  }

  toJSON() {
    return { task: this.task, delivered: this.delivered, serial: this.serial, completed: this.completed, rerollTicks: this.rerollTicks };
  }

  loadFrom(saved = {}) {
    this.reset();
    if (!saved) return;
    this.task = saved.task && this.data.items.has(saved.task.item) ? saved.task : null;
    this.delivered = this.task ? Math.min(saved.delivered ?? 0, this.task.amount) : 0;
    this.serial = saved.serial ?? 0;
    this.completed = saved.completed ?? 0;
    this.rerollTicks = Math.max(0, saved.rerollTicks ?? 0);
  }
}
