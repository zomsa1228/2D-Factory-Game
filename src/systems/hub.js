/**
 * hub.js
 * Hubへの納品と技術解放（仕様19-4〜19-7）。
 *
 * - 最初はチュートリアル＝フェーズ0（一本道の6段階 0-1〜0-6。data/hub/deliveries.json）。スキップすると全段階を完了扱いにして一括解放する。
 *   課題に requiresBuilding があれば、その建物（0-6 は軌道エレベーター）を建ててから納品を受け付ける。
 * - チュートリアル後はフェーズ（data/phases/phases.json）。納品要求はフェーズの候補から完全ランダムに選び、
 *   種類数・数量もランダム。一度生成した要求はワールドのセーブに保存する。
 *   フェーズの納品は軌道エレベーターを建ててから受け付ける（仮仕様）。各フェーズの最後の課題で解放される。
 * - 納品はプレイヤーのインベントリから直接行う。要求数量だけ消費し、余りは残す（個別納品方式）。
 * - 全て納品するとシャトルが出発。往復時間は固定。往復中も他の操作は通常どおり。
 * - シャトル帰還で解放が適用され、次の課題はプレイヤーが納品画面で選んで開始する。
 * - 過去の課題は履歴として見られるが、再納品はできない。
 */
import { createSeededRandom, randomInt } from '../core/random.js';

export const HubState = {
  ACTIVE: 'active', // 課題の納品受付中
  SHUTTLE: 'shuttle', // シャトル往復中
  AWAITING_SELECTION: 'awaiting_selection', // 帰還済み。次の課題の選択待ち
  ALL_DONE: 'all_done', // 用意された課題をすべて完了
};

export class HubSystem {
  constructor(gameData, inventory, factory, events, seed = 1) {
    this.data = gameData;
    this.inventory = inventory;
    this.factory = factory;
    this.events = events;
    this.seed = seed;
    this.tutorial = gameData.deliveries.tutorial ?? gameData.deliveries.tasks ?? [];
    this.phases = gameData.phases?.phases ?? [];
    this.tps = gameData.config.simulation.ticksPerSecond;
    this.roundTripTicks = gameData.deliveries.shuttleRoundTripSeconds * this.tps;
    this.reset();
  }

  reset() {
    this.generated = this.generatePhaseTasks(this.seed);
    this.taskIndex = 0;
    this.state = HubState.ACTIVE;
    this.delivered = {}; // itemId -> 納品済み数（現在の課題）
    this.shuttleTicks = 0;
    this.history = []; // 完了した課題ID
    this.tutorialSkipped = false;
  }

  /** チュートリアルの後に続く、フェーズごとのランダムな納品課題を作る */
  generatePhaseTasks(seed) {
    const random = createSeededRandom((seed ^ 0x5a17) >>> 0);
    const tasks = [];
    this.phases.forEach((phase, phaseIndex) => {
      for (let index = 0; index < phase.tasks; index += 1) {
        const [minItems, maxItems] = phase.itemsPerTask ?? [1, 2];
        const count = Math.min(phase.pool.length, randomInt(random, minItems, maxItems));
        const pool = [...phase.pool];
        const requirements = [];
        for (let k = 0; k < count; k += 1) {
          const entry = pool.splice(Math.floor(random() * pool.length), 1)[0];
          // 数量は5単位で丸める
          const amount = Math.max(5, Math.round(randomInt(random, entry.min, entry.max) / 5) * 5);
          requirements.push({ item: entry.item, amount });
        }
        const last = index === phase.tasks - 1;
        tasks.push({
          id: `${phase.id}_${index + 1}`,
          phase: phaseIndex + 1,
          title: `フェーズ${phaseIndex + 1}「${phase.name}」 ${index + 1}/${phase.tasks}`,
          description: last ? 'このフェーズの最後の納品。シャトルが戻ると新しい技術が解放されます。' : '軌道エレベーターから宇宙へ送る物資。',
          requirements,
          unlocks: last ? phase.unlocks ?? [] : [],
          features: last ? phase.features ?? [] : [],
        });
      }
    });
    return tasks;
  }

  get tasks() {
    return [...this.tutorial, ...this.generated];
  }

  get currentTask() {
    return this.tasks[this.taskIndex] ?? null;
  }

  get inTutorial() {
    return this.state !== HubState.ALL_DONE && !this.tutorial.every((task) => this.history.includes(task.id));
  }

  /** フェーズの納品に必要な建物（軌道エレベーター）がなくて納品できないか */
  get blockedByElevator() {
    const task = this.currentTask;
    const required = task?.requiresBuilding ?? (task?.phase ? this.data.phases?.requiresBuilding : null);
    if (!required) return false;
    for (const building of this.factory.buildings.values()) if (building.typeId === required) return false;
    return true;
  }

  /** シャトルの往復の進み具合（0〜1）。往復中でなければ null */
  get shuttleProgress() {
    return this.state === HubState.SHUTTLE ? this.shuttleTicks / this.roundTripTicks : null;
  }

  get shuttleSecondsLeft() {
    return Math.ceil((this.roundTripTicks - this.shuttleTicks) / this.tps);
  }

  remainingFor(requirement) {
    return Math.max(0, requirement.amount - (this.delivered[requirement.item] ?? 0));
  }

  isTaskComplete() {
    return this.currentTask?.requirements.every((req) => this.remainingFor(req) === 0) ?? false;
  }

  /** インベントリから納品できるだけ納品する */
  deliver() {
    if (this.state !== HubState.ACTIVE || !this.currentTask || this.blockedByElevator) return [];
    const moved = [];
    for (const requirement of this.currentTask.requirements) {
      const need = this.remainingFor(requirement);
      const taken = this.inventory.remove(requirement.item, need);
      if (taken > 0) {
        this.delivered[requirement.item] = (this.delivered[requirement.item] ?? 0) + taken;
        moved.push({ item: requirement.item, amount: taken });
      }
    }
    if (this.isTaskComplete()) {
      this.state = HubState.SHUTTLE;
      this.shuttleTicks = 0;
      this.events.emit('hub:shuttleLaunched', this.currentTask);
    }
    this.events.emit('hub:changed', null);
    return moved;
  }

  /** シャトルの往復を進める（画面外でも毎Tick進む） */
  tick() {
    if (this.state !== HubState.SHUTTLE) return;
    this.shuttleTicks += 1;
    if (this.shuttleTicks >= this.roundTripTicks) this.completeTask();
  }

  applyUnlocks(task) {
    for (const buildingId of task.unlocks ?? []) this.factory.unlocked.add(buildingId);
    for (const feature of task.features ?? []) this.factory.features.add(feature);
  }

  completeTask() {
    const task = this.currentTask;
    this.applyUnlocks(task);
    this.history.push(task.id);
    this.delivered = {};
    this.state = this.taskIndex + 1 < this.tasks.length ? HubState.AWAITING_SELECTION : HubState.ALL_DONE;
    this.events.emit('hub:taskCompleted', task);
    this.events.emit('hub:changed', null);
  }

  /**
   * チュートリアルをスキップ（仕様19-7）: フェーズ0の全段階を完了扱いにし、関連設備・機能を一括解放する。
   * 次のフェーズ課題は通常どおり納品画面で選んで始める。
   */
  skipTutorial() {
    if (!this.inTutorial) return false;
    for (let index = this.taskIndex; index < this.tutorial.length; index += 1) {
      const task = this.tutorial[index];
      this.applyUnlocks(task);
      if (!this.history.includes(task.id)) this.history.push(task.id);
    }
    this.taskIndex = this.tutorial.length - 1;
    this.delivered = {};
    this.shuttleTicks = 0;
    this.state = this.tasks.length > this.tutorial.length ? HubState.AWAITING_SELECTION : HubState.ALL_DONE;
    this.tutorialSkipped = true;
    this.events.emit('hub:changed', null);
    return true;
  }

  /**
   * クリエイティブ用: 現在の課題を納品済みにしてシャトルを即帰還させる（アイテムは消費しない）。
   * 次の課題の選択待ちなら、次の課題を開始してから完了させる。
   */
  completeInstantly() {
    if (this.state === HubState.AWAITING_SELECTION) this.startNextTask();
    if (this.state === HubState.ALL_DONE || !this.currentTask) return false;
    for (const requirement of this.currentTask.requirements) this.delivered[requirement.item] = requirement.amount;
    this.completeTask();
    return true;
  }

  /** 次の課題を開始する（プレイヤーが選択） */
  startNextTask() {
    if (this.state !== HubState.AWAITING_SELECTION) return;
    this.taskIndex += 1;
    this.state = HubState.ACTIVE;
    this.events.emit('hub:changed', null);
  }

  toJSON() {
    return {
      taskIndex: this.taskIndex,
      state: this.state,
      delivered: this.delivered,
      shuttleTicks: this.shuttleTicks,
      history: this.history,
      generated: this.generated,
      tutorialSkipped: this.tutorialSkipped,
      features: [...this.factory.features],
    };
  }

  loadFrom(saved) {
    this.reset();
    if (Array.isArray(saved.generated) && saved.generated.length) this.generated = saved.generated;
    this.taskIndex = saved.taskIndex ?? 0;
    this.state = saved.state ?? HubState.ACTIVE;
    this.delivered = saved.delivered ?? {};
    this.shuttleTicks = saved.shuttleTicks ?? 0;
    this.history = saved.history ?? [];
    this.tutorialSkipped = Boolean(saved.tutorialSkipped);
    this.factory.features = new Set(saved.features ?? []);
    // 解放内容を後から変えた場合でも、済んだチュートリアル段階の解放を古いセーブに反映する
    for (const task of this.tutorial) {
      if (this.history.includes(task.id)) this.applyUnlocks(task);
    }
    if (this.taskIndex >= this.tasks.length) this.state = HubState.ALL_DONE;
    this.events.emit('hub:changed', null);
  }
}
