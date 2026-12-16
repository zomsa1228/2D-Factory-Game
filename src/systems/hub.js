/**
 * hub.js
 * Hubへの納品と技術解放（1.0.0 仕様書 第3章・第5章、2026-12-09 作り替え）。
 *
 * - 最初はチュートリアル＝フェーズ0（一本道の6段階 0-1〜0-6。data/hub/deliveries.json）。解放は段階を終えたとき。
 * - フェーズ1からは選択式（data/phases/phases.json）。各フェーズに複数のステップがあり、好きな順に選んで進める。
 *   ステップを選んだ時点でそのステップの解放（unlocks・features）が使えるようになる（解放はステップ単位）。
 *   前のフェーズのステップを全部終えると次のフェーズが選べる。農業（independent）はチュートリアル後いつでも選べる。
 * - 納品先はロケットの横の倉庫（this.delivered）。持ち物から手で入れる（Hub へのベルトの自動納品はしない。2026-12-09 ユーザー）。
 *   揃うと「打ち上げ」ボタンが出て、プレイヤーが押すと打ち上げの演出（launchSeconds）→シャトル往復（shuttleRoundTipSeconds）。
 * - シャトルが飛んでいる間に次のステップを選んで倉庫へ入れておける（打ち上げはシャトルが戻ってから）。
 * - ポイント課題（sinkPoints）: 課題を選んでいる間にシンクへ投入した品物のポイントが目標に届くと達成（旧レート課題の置きかえ、2026-12-09）。
 * - チケット: 軌道エレベーターの便とシンクで手に入り、ショップ（data/hub/shop.json）で使う。
 */
import { SpaceElevatorSystem } from './spaceElevator.js';

export const HubState = {
  ACTIVE: 'active', // 課題を選んで納品受付中
  READY: 'ready', // 納品が揃った（打ち上げボタン待ち）
  LAUNCHING: 'launching', // 打ち上げの演出中
  SHUTTLE: 'shuttle', // シャトル往復中で、次の課題をまだ選んでいない
  AWAITING_SELECTION: 'awaiting_selection', // 次の課題の選択待ち
  ALL_DONE: 'all_done', // 用意された課題をすべて完了
};

/** 打ち上げの演出の段（秒）。音と見た目は soundHooks.js / models.js が launch.stage を見て合わせる */
export const LAUNCH_STAGES = [
  { id: 'alarm', seconds: 0.8 }, // ボタン → 警告音
  { id: 'close', seconds: 0.8 }, // コンテナが閉まる
  { id: 'convey', seconds: 1.6 }, // ベルトが動いてコンテナがロケットへ
  { id: 'lock', seconds: 0.6 }, // ロック
  { id: 'door', seconds: 0.8 }, // 扉が閉まる（警告音は止まる）
  { id: 'countdown', seconds: 3.0 }, // 3・2・1
  { id: 'liftoff', seconds: 3.0 }, // 再び警告音。煙を出してゆっくり上昇しつつ加速
];
export const LAUNCH_SECONDS = LAUNCH_STAGES.reduce((sum, stage) => sum + stage.seconds, 0);

/** 古いセーブ（0.8 までの固定課題 phase_N_M）の完了を、新しいフェーズの完了に読み替える */
const OLD_PHASE_MAP = { phase_1: ['phase_1', 'farm'], phase_2: ['phase_2'], phase_3: ['phase_3', 'phase_4'], phase_4: ['phase_5'], phase_5: ['phase_6'] };

export class HubSystem {
  constructor(gameData, inventory, factory, events, seed = 1) {
    this.data = gameData;
    this.inventory = inventory;
    this.factory = factory;
    this.events = events;
    this.seed = seed;
    this.tutorial = (gameData.deliveries.tutorial ?? []).map((task) => ({ ...task, tutorial: true }));
    this.phases = this.buildPhases(gameData.phases?.phases ?? []);
    this.tps = gameData.config.simulation.ticksPerSecond;
    this.roundTripTicks = gameData.deliveries.shuttleRoundTripSeconds * this.tps;
    this.launchTicks = Math.round(LAUNCH_SECONDS * this.tps);
    this.elevator = new SpaceElevatorSystem(gameData, inventory, factory, events, seed, this.roundTripTicks, this);
    this.shop = gameData.shop?.items ?? [];
    this.reset();
  }

  /** phases.json（と Mod のフェーズ）をステップの一覧に。Mod の tasks 形式は1フェーズ＝順番のステップとして扱う */
  buildPhases(list) {
    let number = 0;
    return list.map((phase) => {
      if (!phase.independent) number += 1;
      const steps = Array.isArray(phase.steps)
        ? phase.steps
        : (Array.isArray(phase.tasks) ? phase.tasks : []).map((entry, index, all) => ({
          id: `${phase.id}_${index + 1}`,
          stage: `${phase.number ?? number}-${index + 1}`,
          title: entry.title ?? `${phase.name} ${index + 1}/${all.length}`,
          description: entry.description ?? '',
          requirements: entry.requirements ?? [],
          unlocks: index === all.length - 1 ? phase.unlocks ?? [] : [],
          features: index === all.length - 1 ? phase.features ?? [] : [],
        }));
      return {
        ...phase,
        number: phase.number ?? number,
        steps: steps.map((step) => ({ ...step, phaseId: phase.id, phaseName: phase.name, phaseNumber: phase.number ?? number })),
      };
    });
  }

  reset() {
    this.elevator.reset();
    this.selectedId = this.tutorial[0]?.id ?? null; // 今選んでいる課題（倉庫へ入れる先）
    this.delivered = {}; // 選んでいる課題の倉庫の中身 itemId -> 個数
    this.launch = null; // { taskId, ticks } 打ち上げの演出中
    this.shuttle = null; // { taskId, ticks } シャトル往復中（帰還で完了）
    this.history = []; // 完了した課題ID
    this.started = []; // 選んだことのあるステップ（解放済み）
    this.tutorialSkipped = false;
    this.tickets = 0;
    this.ticketsEarned = 0;
    this.sinkProgress = 0; // ポイント課題: 選んでからシンクで貯めたポイント
    this.tickCount = 0;
  }

  /** すべての課題（チュートリアル＋全ステップ） */
  get tasks() {
    return [...this.tutorial, ...this.phases.flatMap((phase) => phase.steps)];
  }

  taskById(id) {
    return this.tasks.find((task) => task.id === id) ?? null;
  }

  get currentTask() {
    return this.selectedId ? this.taskById(this.selectedId) : null;
  }

  get inTutorial() {
    return !this.tutorial.every((task) => this.history.includes(task.id) || this.shuttle?.taskId === task.id || this.launch?.taskId === task.id);
  }

  get tutorialDone() {
    return this.tutorial.every((task) => this.history.includes(task.id));
  }

  /**
   * Hub の育ち具合（1.0.0 仕様5.2）。0=最初、1=発電所（0-1 の後）、2=本棟の増築（0-4 の後）、3=通信アンテナ（チュートリアル終了・飛ばした）
   * 見た目と、発電所タブを出すかに使う
   */
  get growthStage() {
    if (this.tutorialSkipped || this.tutorialDone) return 3;
    const index = this.tutorialIndex;
    return index >= 4 ? 2 : index >= 1 ? 1 : 0;
  }

  /** チュートリアルの何段目か（0始まり）。終わっていれば tutorial.length */
  get tutorialIndex() {
    const index = this.tutorial.findIndex((task) => !this.history.includes(task.id));
    return index < 0 ? this.tutorial.length : index;
  }

  isDone(id) {
    return this.history.includes(id);
  }

  /** フェーズが選べるか（前のフェーズを全部終えている。農業はチュートリアル後いつでも） */
  phaseOpen(phase) {
    if (!this.tutorialDone) return false;
    if (phase.independent) return true;
    const main = this.phases.filter((entry) => !entry.independent);
    const index = main.indexOf(phase);
    if (index <= 0) return true;
    return main[index - 1].steps.every((step) => this.isDone(step.id));
  }

  /**
   * フェーズ番号（1〜6）まで進んだか（そのフェーズが選べるようになった）。ガンスミス台の銃・アタッチメントの解放に使う（2026-12-10）
   */
  phaseReached(number) {
    if (!number || number < 1) return true;
    const main = this.phases.filter((entry) => !entry.independent);
    const phase = main[number - 1];
    return phase ? this.phaseOpen(phase) : this.tutorialDone;
  }

  /** 今選べるフェーズ（終えたフェーズは除く） */
  get openPhases() {
    return this.phases.filter((phase) => this.phaseOpen(phase) && phase.steps.some((step) => !this.isDone(step.id)));
  }

  /** フェーズ（1〜）ごとの進み具合 { phase, name, done, total }。チュートリアル中なら null */
  get phaseProgress() {
    const task = this.currentTask;
    if (!task?.phaseId) return null;
    const phase = this.phases.find((entry) => entry.id === task.phaseId);
    return { phase: phase.number, name: phase.name, done: phase.steps.filter((step) => this.isDone(step.id)).length, total: phase.steps.length };
  }

  get state() {
    if (this.launch) return HubState.LAUNCHING;
    const task = this.currentTask;
    if (task && !this.isDone(task.id) && this.shuttle?.taskId !== task.id) return this.isTaskComplete() ? HubState.READY : HubState.ACTIVE;
    if (this.shuttle) return HubState.SHUTTLE;
    return this.allDone ? HubState.ALL_DONE : HubState.AWAITING_SELECTION;
  }

  get allDone() {
    return this.tasks.every((task) => this.isDone(task.id));
  }

  /** 互換用: 課題が求める建物がなくて納品できないか（今は使っている課題なし） */
  get blockedByElevator() {
    return false;
  }

  /** シャトルの往復の進み具合（0〜1）。往復中でなければ null */
  get shuttleProgress() {
    return this.shuttle ? this.shuttle.ticks / this.roundTripTicks : null;
  }

  get shuttleSecondsLeft() {
    return this.shuttle ? Math.ceil((this.roundTripTicks - this.shuttle.ticks) / this.tps) : 0;
  }

  /** 打ち上げの演出の今の段 { id, t（段の中の0〜1）, elapsed（秒） }。演出中でなければ null */
  get launchStage() {
    if (!this.launch) return null;
    let elapsed = this.launch.ticks / this.tps;
    const total = elapsed;
    for (const stage of LAUNCH_STAGES) {
      if (elapsed < stage.seconds) return { id: stage.id, t: elapsed / stage.seconds, elapsed: total };
      elapsed -= stage.seconds;
    }
    return { id: 'liftoff', t: 1, elapsed: total };
  }

  remainingFor(requirement) {
    return Math.max(0, requirement.amount - (this.delivered[requirement.item] ?? 0));
  }

  isTaskComplete(task = this.currentTask) {
    if (!task) return false;
    if (task.sinkPoints) return this.sinkProgress >= task.sinkPoints;
    return task.requirements.every((req) => this.remainingFor(req) === 0);
  }

  /** シンクに入った品物のポイント（sink.js から）。ポイント課題を選んで受付中なら貯める */
  addSinkPoints(points) {
    const task = this.currentTask;
    if (!task?.sinkPoints || this.state !== HubState.ACTIVE || points <= 0) return;
    this.sinkProgress = Math.min(task.sinkPoints, this.sinkProgress + points);
    if (this.isTaskComplete()) this.events.emit('hub:ready', task);
    this.events.emit('hub:changed', null);
  }

  /**
   * 課題を選ぶ（フェーズのステップ）。選んだ時点で解放が効く。倉庫の中身は課題ごとに分けず、選び直すと持ち物へ戻す。
   * @returns {boolean}
   */
  select(taskId) {
    const task = this.taskById(taskId);
    if (!task || this.isDone(task.id) || this.shuttle?.taskId === task.id || this.launch) return false;
    if (task.tutorial) {
      if (this.tutorial[this.tutorialIndex]?.id !== task.id) return false;
    } else {
      const phase = this.phases.find((entry) => entry.id === task.phaseId);
      if (!phase || !this.phaseOpen(phase)) return false;
    }
    if (this.selectedId !== task.id) {
      this.returnDelivered();
      this.sinkProgress = 0;
    }
    this.selectedId = task.id;
    if (!task.tutorial) {
      if (!this.started.includes(task.id)) this.started.push(task.id);
      this.applyUnlocks(task);
    }
    this.events.emit('hub:changed', null);
    return true;
  }

  /** 倉庫に入れていた物を持ち物へ戻す（入りきらなければ Hub の保管へ） */
  returnDelivered() {
    const counts = this.delivered;
    this.delivered = {};
    if (Object.keys(counts).length) this.giveItems(counts);
  }

  /** インベントリから納品できるだけ倉庫へ入れる */
  deliver() {
    const task = this.currentTask;
    if (!task || task.sinkPoints || this.state !== HubState.ACTIVE) return [];
    const moved = [];
    for (const requirement of task.requirements) {
      const taken = this.inventory.remove(requirement.item, this.remainingFor(requirement));
      if (taken > 0) {
        this.delivered[requirement.item] = (this.delivered[requirement.item] ?? 0) + taken;
        moved.push({ item: requirement.item, amount: taken });
      }
    }
    if (moved.length && this.isTaskComplete()) this.events.emit('hub:ready', task);
    this.events.emit('hub:changed', null);
    return moved;
  }

  /** 打ち上げボタン（倉庫が揃っていて、シャトルが発射台にいるとき） */
  get canLaunch() {
    return this.state === HubState.READY && !this.shuttle && !this.launch;
  }

  pressLaunch() {
    if (!this.canLaunch) return false;
    this.launch = { taskId: this.selectedId, ticks: 0 };
    this.events.emit('hub:launchPressed', this.currentTask);
    this.events.emit('hub:changed', null);
    return true;
  }

  /** シャトルの往復を進める（画面外でも毎Tick進む） */
  tick() {
    this.tickCount += 1;
    this.elevator.tick();
    if (this.launch) {
      const before = this.launchStage?.id;
      this.launch.ticks += 1;
      const after = this.launchStage?.id;
      if (before !== after) this.events.emit('hub:launchStage', after);
      if (this.launch.ticks >= this.launchTicks) {
        const taskId = this.launch.taskId;
        this.launch = null;
        this.shuttle = { taskId, ticks: 0 };
        if (this.selectedId === taskId) {
          this.delivered = {};
          this.sinkProgress = 0;
          this.selectedId = this.autoNextId(taskId);
        }
        this.events.emit('hub:shuttleLaunched', this.taskById(taskId));
        this.events.emit('hub:changed', null);
      }
    }
    if (!this.shuttle) return;
    this.shuttle.ticks += 1;
    if (this.shuttle.ticks === this.roundTripTicks - Math.round(4 * this.tps)) this.events.emit('hub:shuttleLanding', null);
    if (this.shuttle.ticks >= this.roundTripTicks) this.completeTask(this.shuttle.taskId);
  }

  /** チュートリアルは次の段を自動で選ぶ。フェーズは選ばない（番号で選ぶ） */
  autoNextId(taskId) {
    const index = this.tutorial.findIndex((task) => task.id === taskId);
    if (index >= 0 && index + 1 < this.tutorial.length) return this.tutorial[index + 1].id;
    return null;
  }

  applyUnlocks(task) {
    for (const buildingId of task.unlocks ?? []) this.factory.unlocked.add(buildingId);
    for (const feature of task.features ?? []) this.factory.features.add(feature);
  }

  completeTask(taskId) {
    const task = this.taskById(taskId);
    this.shuttle = null;
    if (!task) return;
    this.applyUnlocks(task);
    if (!this.history.includes(task.id)) this.history.push(task.id);
    this.events.emit('hub:taskCompleted', task);
    this.events.emit('hub:changed', null);
  }

  /**
   * チュートリアルをスキップ（仕様19-7）: フェーズ0の全段階を完了扱いにし、関連設備・機能を一括解放する。
   * 進行が詰まらないよう、まだ終えていない段階で建てる設備（deliveries.json の builds）の建設コストと同じアイテムを渡す。
   * 持ち物に入りきらない分は Hub の保管（クラウド）へ。戻り値は渡した内容 { granted, toCloud, lost }（スキップできなければ false）。
   */
  skipTutorial() {
    if (!this.inTutorial) return false;
    const grant = this.tutorialSkipGrant();
    if (this.launch && this.taskById(this.launch.taskId)?.tutorial) this.launch = null;
    if (this.shuttle && this.taskById(this.shuttle.taskId)?.tutorial) this.shuttle = null;
    this.returnDelivered();
    for (const task of this.tutorial) {
      this.applyUnlocks(task);
      if (!this.history.includes(task.id)) this.history.push(task.id);
    }
    this.selectedId = null;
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

  /* ---------- チケット・ショップ ---------- */
  addTickets(count, reason = '') {
    if (count <= 0) return;
    this.tickets += count;
    this.ticketsEarned += count;
    this.events.emit('hub:tickets', { count, reason });
    this.events.emit('hub:changed', null);
  }

  /** ショップで買う。品物は持ち物へ（入りきらなければ Hub の保管へ） */
  buy(entryId) {
    const entry = this.shop.find((item) => item.id === entryId);
    if (!entry) return { ok: false, reason: '品物がありません' };
    if (this.tickets < entry.price) return { ok: false, reason: 'チケットが足りません' };
    this.tickets -= entry.price;
    const counts = {};
    for (const give of entry.items) counts[give.item] = (counts[give.item] ?? 0) + give.amount;
    const result = this.giveItems(counts);
    this.events.emit('hub:changed', null);
    return { ok: true, ...result };
  }

  /**
   * クリエイティブ用: 今の課題を即完了（アイテムは消費しない）。何も選んでいなければ次に選べる課題を選んでから。
   */
  completeInstantly() {
    if (!this.currentTask || this.isDone(this.selectedId)) {
      const next = this.tutorial[this.tutorialIndex] ?? this.openPhases.flatMap((phase) => phase.steps).find((step) => !this.isDone(step.id));
      if (!next) return false;
      this.select(next.id);
    }
    const task = this.currentTask;
    if (!task) return false;
    if (this.launch?.taskId === task.id) this.launch = null;
    if (this.shuttle?.taskId === task.id) this.shuttle = null;
    this.delivered = {};
    this.sinkProgress = 0;
    this.selectedId = this.autoNextId(task.id);
    this.completeTask(task.id);
    return true;
  }

  /** 互換用（古いUI）: 次の課題を選ぶ */
  startNextTask() {
    const next = this.tutorial[this.tutorialIndex] ?? this.openPhases.flatMap((phase) => phase.steps).find((step) => !this.isDone(step.id));
    if (next) this.select(next.id);
  }

  toJSON() {
    return {
      version: 2,
      selectedId: this.selectedId,
      delivered: this.delivered,
      sinkProgress: this.sinkProgress,
      launch: this.launch,
      shuttle: this.shuttle,
      history: this.history,
      started: this.started,
      tutorialSkipped: this.tutorialSkipped,
      tickets: this.tickets,
      ticketsEarned: this.ticketsEarned,
      features: [...this.factory.features],
      elevator: this.elevator.toJSON(),
    };
  }

  loadFrom(saved = {}) {
    this.reset();
    this.factory.features = new Set(saved.features ?? []);
    this.elevator.loadFrom(saved.elevator);
    this.tutorialSkipped = Boolean(saved.tutorialSkipped);
    this.tickets = saved.tickets ?? 0;
    this.ticketsEarned = saved.ticketsEarned ?? this.tickets;
    if (saved.version === 2) {
      this.history = (saved.history ?? []).filter((id) => this.taskById(id));
      this.started = saved.started ?? [];
      this.selectedId = saved.selectedId ?? null;
      this.delivered = saved.delivered ?? {};
      this.launch = saved.launch ?? null;
      this.shuttle = saved.shuttle ?? null;
      this.sinkProgress = this.currentTask?.sinkPoints ? Math.min(this.currentTask.sinkPoints, saved.sinkProgress ?? 0) : 0;
    } else if (saved.history || saved.taskIndex !== undefined) {
      this.migrateOld(saved);
    }
    // 済んだ課題・選んだステップの解放を反映する（解放内容を後から変えた場合も）
    for (const task of this.tasks) {
      if (this.history.includes(task.id) || this.started.includes(task.id)) this.applyUnlocks(task);
    }
    if (this.selectedId && (this.isDone(this.selectedId) || !this.taskById(this.selectedId))) this.selectedId = null;
    if (!this.selectedId && this.inTutorial) this.selectedId = this.tutorial[this.tutorialIndex]?.id ?? null;
    this.events.emit('hub:changed', null);
  }

  /**
   * 0.8 までのセーブ: チュートリアルは同じ id の段階を完了扱い、フェーズは終えたフェーズを新しいフェーズの完了に読み替える。
   * 途中まで納品していた分は持ち物へ戻す。
   */
  migrateOld(saved) {
    const oldHistory = saved.history ?? [];
    for (const task of this.tutorial) if (oldHistory.includes(task.id)) this.history.push(task.id);
    // 古いチュートリアルを全部終えていれば新しいチュートリアルも完了
    if (oldHistory.includes('phase0_6') || saved.tutorialSkipped) for (const task of this.tutorial) if (!this.history.includes(task.id)) this.history.push(task.id);
    const oldPhases = this.data.phases?.oldPhaseTaskCounts ?? { phase_1: 3, phase_2: 3, phase_3: 3, phase_4: 3, phase_5: 5 };
    for (const [oldId, count] of Object.entries(oldPhases)) {
      if (!oldHistory.includes(`${oldId}_${count}`)) continue;
      for (const newId of OLD_PHASE_MAP[oldId] ?? []) {
        const phase = this.phases.find((entry) => entry.id === newId);
        for (const step of phase?.steps ?? []) if (!this.history.includes(step.id)) this.history.push(step.id);
      }
    }
    if (saved.delivered && Object.keys(saved.delivered).length) this.giveItems(saved.delivered);
  }
}

// ==== Hub 複合施設（旧 hubComplex.js）====
/**
 * hubComplex.js
 * Hub の複合施設（2026-12-16 仕様「Hub は壁で囲った HQ のような複合施設にする」「チュートリアルをクリアすると完成」）。
 * 配置はユーザーの配置図v2の説明（上辺にクラフトテーブル・発電・装備製作台・ガンスミス台、左に司令部（PC・ベッド・Logi）、
 * 中央に掲示板とショップ、下辺に倉庫・ロケット（Hub 本体）と出入り口、右に分厚い壁で区切った射撃演習所）に合わせて Claude が決めた。
 *
 * - 敷地は 15×15。Hub 本体（5×5、ロケットと納品の倉庫）は下辺の真ん中で、外壁の一部になる。出入り口は下辺の右（幅3）。
 * - 中の施設は普通の設備として置く（Hub の機能を開く設備は def.hubPart）。撤去もできる。ほかの物がある所はとばす（古いセーブで工場がある場合）。
 * - チュートリアルを終えた（飛ばした）とき1回だけ建てる（セーブの hubComplexBuilt）。
 *
 * 敷地の座標: 左下（南西）の角が (0, 0)。x は東、z は北。Hub 本体は x 5〜9、z 0〜4。
 */
export const HUB_COMPLEX_SIZE = 15;
/** Hub 本体の敷地内の位置（左下の角） */
const HUB_AT = { x: 5, z: 0 };

/** 設備: [設備ID, x, z, 向き]。向き 0 = 正面が南 */
const FACILITIES = [
  // 上辺: クラフトテーブル・発電所・装備製作台・ガンスミス台（3×2、正面は南＝中庭へ）
  ['craft_table', 0, 13, 0],
  ['hub_power_station', 4, 13, 0],
  ['equipment_workshop', 8, 13, 0],
  ['gun_workbench', 12, 13, 0],
  // 左: 司令部（PC と Logi の通信台、ベッド）。正面は東（中庭へ）
  ['hub_hq', 0, 6, 1],
  ['bed', 0, 4, 0],
  // 中央: 掲示板とショップ
  ['hub_board', 5, 8, 0],
  ['hub_shop', 8, 7, 0],
  // 右: 射撃演習所の的（東の壁ぎわ）
  ['target_dummy', 14, 5, 1],
  ['target_dummy', 14, 7, 1],
  ['target_dummy', 14, 9, 1],
];

/** 壁: [設備ID, x, z, 向き]。向き 0 = 横の線 z に沿って東へ、1 = 縦の線 x に沿って北へ */
function walls() {
  const list = [];
  const N = HUB_COMPLEX_SIZE;
  const line = (axis, fixed, from, to, skip = () => false) => {
    let i = from;
    while (i < to) {
      if (skip(i)) {
        i += 1;
        continue;
      }
      const two = i + 1 < to && !skip(i + 1);
      const id = two ? 'wall' : 'wall_half';
      list.push(axis === 'h' ? [id, i, fixed, 0] : [id, fixed, i, 1]);
      i += two ? 2 : 1;
    }
  };
  // 外壁。下辺は Hub 本体（x 5〜9）と出入り口（x 11〜13）を空ける
  line('h', 0, 0, N, (x) => (x >= HUB_AT.x && x < HUB_AT.x + 5) || (x >= 11 && x <= 13));
  line('h', N, 0, N);
  line('v', 0, 0, N);
  line('v', N, 0, N);
  // 司令部の仕切り（x = 4 の線、z 3〜10）。扉は z 7
  line('v', 4, 3, 11, (z) => z === 7);
  line('h', 11, 0, 4);
  line('h', 3, 0, 4);
  // 射撃演習所の仕切りの北の端（z = 12 の線、x 11〜14）
  line('h', 12, 11, N);
  return list;
}
const DOORS = [['door', 4, 7, 1]];
/** 射撃演習所の分厚い壁（x = 11 の線、z 4〜11）。南側（z 3）が入り口 */
const THICK = [['wall_thick', 11, 4, 1], ['wall_thick', 11, 6, 1], ['wall_thick', 11, 8, 1], ['wall_thick', 11, 10, 1]];

/**
 * Hub 本体の位置から複合施設を建てる。置けた数と、ほかの物があって置けなかった数を返す
 * @param {object} game
 */
export function buildHubComplex(game) {
  const hub = game.hubBuilding;
  if (!hub) return null;
  const factory = game.factory;
  const ox = hub.x - HUB_AT.x;
  const oz = hub.z - HUB_AT.z;
  let placed = 0;
  let skipped = 0;
  let bedId = null;
  const put = ([typeId, x, z, rotation], extra = {}) => {
    if (!game.data.buildings.has(typeId)) return;
    const result = factory.place(typeId, ox + x, oz + z, rotation, null, { free: true, ...extra });
    if (result.ok) {
      placed += 1;
      if (typeId === 'bed') bedId = result.building.id;
    } else skipped += 1;
  };
  // 敷地の中の木と岩は先にどける（木材は持ち物へ）
  for (let x = 0; x < HUB_COMPLEX_SIZE; x += 1) {
    for (let z = 0; z < HUB_COMPLEX_SIZE; z += 1) {
      const id = game.grid.get(ox + x, oz + z)?.refId;
      if (!id) continue;
      if (id.startsWith('tree_') && !game.cutTrees.has(id)) {
        const wood = game.trees.get(id)?.wood ?? 0;
        if (wood > 0) game.inventory.add('wood', wood);
        game.cutTree(id);
      } else if (id.startsWith('rock_')) game.removeRock(id, ox + x, oz + z);
    }
  }
  for (const entry of FACILITIES) put(entry);
  for (const entry of [...walls(), ...DOORS]) put(entry);
  for (const entry of THICK) put(entry);
  // 司令部のベッドを最初の復活地点に（自分で選んだベッドがあればそのまま）
  if (bedId && !game.respawnBedId) game.respawnBedId = bedId;
  return { placed, skipped };
}
