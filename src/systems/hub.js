/**
 * hub.js
 * Hubへの納品と技術解放（仕様19-4〜19-7）。
 *
 * - 最初はチュートリアル＝フェーズ0（一本道の6段階 0-1〜0-6。data/hub/deliveries.json）。スキップすると全段階を完了扱いにして一括解放する。
 *   課題に requiresBuilding があれば、その建物を建ててから納品を受け付ける（今は使っている課題なし）。
 * - チュートリアル後はフェーズ（data/phases/phases.json）。課題は固定で、Hub で納品する（軌道エレベーターは不要。2026-12-03 ユーザー指示）。
 *   各フェーズの最後の課題で解放される。
 * - 軌道エレベーターは全フェーズ完了で解放されるランダム納品のエンドコンテンツ（src/systems/spaceElevator.js。this.elevator）。
 * - 納品はプレイヤーのインベントリから直接行う。要求数量だけ消費し、余りは残す（個別納品方式）。
 * - 全て納品するとシャトルが出発。往復時間は固定。往復中も他の操作は通常どおり。
 * - シャトル帰還で解放が適用され、次の課題はプレイヤーが納品画面で選んで開始する。
 * - 過去の課題は履歴として見られるが、再納品はできない。
 */
import { createSeededRandom, randomInt } from '../core/random.js';
import { SpaceElevatorSystem } from './spaceElevator.js';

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
    this.elevator = new SpaceElevatorSystem(gameData, inventory, factory, events, seed, this.roundTripTicks);
    this.reset();
  }

  reset() {
    this.generated = this.buildPhaseTasks();
    this.elevator.reset();
    this.taskIndex = 0;
    this.state = HubState.ACTIVE;
    this.delivered = {}; // itemId -> 納品済み数（現在の課題）
    this.shuttleTicks = 0;
    this.history = []; // 完了した課題ID
    this.tutorialSkipped = false;
  }

  /**
   * チュートリアルの後に続く、フェーズごとの納品課題を並べる。
   * ベースは固定の課題（phases.json の tasks: [{ requirements }]）。Mod が pool で書いたフェーズだけ、ワールドのシードでランダムに作る。
   */
  buildPhaseTasks() {
    const random = createSeededRandom((this.seed ^ 0x5a17) >>> 0);
    const tasks = [];
    this.phases.forEach((phase, phaseIndex) => {
      const list = Array.isArray(phase.tasks) ? phase.tasks : this.randomTaskList(phase, random);
      list.forEach((entry, index) => {
        const last = index === list.length - 1;
        tasks.push({
          id: `${phase.id}_${index + 1}`,
          phase: phaseIndex + 1,
          title: entry.title ?? `フェーズ${phaseIndex + 1}「${phase.name}」 ${index + 1}/${list.length}`,
          description: entry.description ?? (last ? 'このフェーズの最後の納品。シャトルが戻ると新しい技術が解放されます。' : 'Hub から宇宙へ送る物資。'),
          requirements: entry.requirements ?? [],
          unlocks: last ? phase.unlocks ?? [] : [],
          features: last ? phase.features ?? [] : [],
        });
      });
    });
    return tasks;
  }

  /** pool 形式のフェーズ（Mod 用）の課題をランダムに作る（種類数 itemsPerTask・数量 min〜max、5単位） */
  randomTaskList(phase, random) {
    const list = [];
    for (let index = 0; index < (phase.tasks ?? 0); index += 1) {
      const [minItems, maxItems] = phase.itemsPerTask ?? [1, 2];
      const pool = [...(phase.pool ?? [])];
      const count = Math.min(pool.length, randomInt(random, minItems, maxItems));
      const requirements = [];
      for (let k = 0; k < count; k += 1) {
        const entry = pool.splice(Math.floor(random() * pool.length), 1)[0];
        requirements.push({ item: entry.item, amount: Math.max(5, Math.round(randomInt(random, entry.min, entry.max) / 5) * 5) });
      }
      list.push({ requirements });
    }
    return list;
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

  /** フェーズ（1〜）ごとの進み具合 { phase, name, done, total }。チュートリアル中や全完了なら null */
  get phaseProgress() {
    const task = this.state === HubState.AWAITING_SELECTION ? this.tasks[this.taskIndex + 1] : this.currentTask;
    if (!task?.phase) return null;
    const same = this.generated.filter((entry) => entry.phase === task.phase);
    return {
      phase: task.phase,
      name: this.phases[task.phase - 1]?.name ?? '',
      done: same.filter((entry) => this.history.includes(entry.id)).length,
      total: same.length,
    };
  }

  /** 課題が求める建物（requiresBuilding）がなくて納品できないか */
  get blockedByElevator() {
    const task = this.currentTask;
    const required = task?.requiresBuilding;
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
    this.elevator.tick();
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
   * 進行が詰まらないよう、まだ終えていない段階で建てる設備（deliveries.json の builds）の建設コストと同じアイテムを渡す。
   * 持ち物に入りきらない分は Hub の保管（クラウド）へ。戻り値は渡した内容 { granted, toCloud, lost }（スキップできなければ false）。
   */
  skipTutorial() {
    if (!this.inTutorial) return false;
    const grant = this.tutorialSkipGrant();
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
    const result = this.giveItems(grant);
    this.events.emit('hub:changed', null);
    return result;
  }

  /** まだ終えていないチュートリアル段階で建てる設備の建設コストの合計 { itemId: 個数 } */
  tutorialSkipGrant() {
    const total = {};
    for (const task of this.tutorial) {
      if (this.history.includes(task.id)) continue;
      for (const build of task.builds ?? []) {
        const def = this.data.buildings.get(build.building);
        for (const entry of def?.cost ?? []) total[entry.item] = (total[entry.item] ?? 0) + entry.amount * (build.count ?? 1);
      }
    }
    return total;
  }

  /** 持ち物へ入れ、入りきらない分は Hub の保管へ。それでも余れば lost に数える */
  giveItems(counts) {
    const granted = {};
    const toCloud = {};
    const lost = {};
    for (const [item, amount] of Object.entries(counts)) {
      const added = this.inventory.add(item, amount);
      if (added > 0) granted[item] = added;
      let rest = amount - added;
      if (rest > 0 && this.factory.cloud) {
        const stored = this.factory.cloud.add(item, rest);
        if (stored > 0) toCloud[item] = stored;
        rest -= stored;
      }
      if (rest > 0) lost[item] = rest;
    }
    return { granted, toCloud, lost };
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
      tutorialSkipped: this.tutorialSkipped,
      features: [...this.factory.features],
      elevator: this.elevator.toJSON(),
    };
  }

  loadFrom(saved) {
    this.reset();
    // 古いセーブのランダムなフェーズ課題（saved.generated）は使わず、固定の課題に置き換える（課題数は同じ）
    this.taskIndex = saved.taskIndex ?? 0;
    this.state = saved.state ?? HubState.ACTIVE;
    this.delivered = saved.delivered ?? {};
    this.shuttleTicks = saved.shuttleTicks ?? 0;
    this.history = saved.history ?? [];
    this.tutorialSkipped = Boolean(saved.tutorialSkipped);
    this.factory.features = new Set(saved.features ?? []);
    this.elevator.loadFrom(saved.elevator);
    // 解放内容を後から変えた場合でも、済んだ課題の解放を古いセーブに反映する（全フェーズ完了 → 軌道エレベーターなど）
    for (const task of this.tasks) {
      if (this.history.includes(task.id)) this.applyUnlocks(task);
    }
    if (this.taskIndex >= this.tasks.length) this.state = HubState.ALL_DONE;
    this.events.emit('hub:changed', null);
  }
}
