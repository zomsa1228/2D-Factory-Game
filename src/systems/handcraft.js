/**
 * handcraft.js
 * Hub内蔵の作業台での手作り（仕様19-1）。設備がなくても初期アイテムを作れるようにする。
 *
 * 作業台の操作:
 * - レシピを選び、「製作」ボタンを押している間だけ製作が進む（離すと止まる。途中の進み具合は残る）。
 *   PC は Space（または右クリック）で押しっぱなしを切り替え、もう一度押すと止まる。
 *   ボタンを短く押す（タップ・パッドのX/RT短押し）と同じく押しっぱなしの切り替えになる（2026-12-03 ユーザー指示）。
 * - 1個の所要時間 = ハンマー数 × 0.25秒。進捗バーはハンマー数で区切って表示する。
 * - 材料は1個完成した瞬間に使う（止めても材料は減らない）。材料が尽きたら自動で止まる。
 * - 押し続けるとボタンが赤く光る（見た目だけ）。
 * - 時間はシミュレーションのTickで数える。
 */
/** 装備を作る設備の種類。Hub の作業台ではこの設備のレシピを出さない */
export const EQUIPMENT_STATION = 'equipment_workshop';
/** ガンスミス台（アタッチメントを作る。1.0.0） */
export const GUN_STATION = 'gun_workbench';

export class Handcraft {
  /**
   * @param {string|null} station null = Hub の作業台（装備以外）。'equipment_workshop' = 装備製作台（装備だけ）
   */
  constructor(gameData, inventory, events, station = null) {
    this.station = station;
    this.data = gameData;
    this.inventory = inventory;
    this.events = events;
    this.tps = gameData.config.simulation.ticksPerSecond;

    /** 選んでいるレシピ */
    this.selectedId = null;
    /** 製作ボタンを押しているか */
    this.holding = false;
    this.progress = 0; // 0〜1（いま作っている1個）
    /** 押し続けている秒数（ボタンが赤く光る演出用） */
    this.holdSeconds = 0;
    /** 作業台を操作中か（パネルを開いて近くにいる） */
    this.paused = true;
    this.blockedReason = null;
    /** クリエイティブモード: 材料不要・即完成 */
    this.creative = false;
    /** レシピの phase（解放フェーズ）を見て作れるか決める関数。null なら全部（ガンスミス台の銃・アタッチメント、2026-12-10） */
    this.recipeAllowed = null;
    /** recipe.unlockedWith の設備が解放済みか（空き容器の手作り＝水源と一緒。仕様 #853） */
    this.isUnlocked = () => true;
    /** ほかの台のレシピのうち、この台でも作れる物を決める関数（ガンスミス台の弾薬、2026-12-23） */
    this.alsoMakes = null;
  }

  recipes() {
    return [...this.data.recipes.values()].filter((recipe) => recipe.handcraftHammers > 0
      && (this.station ? recipe.building === this.station || Boolean(this.alsoMakes?.(recipe)) : recipe.building !== EQUIPMENT_STATION && recipe.building !== GUN_STATION)
      && (!recipe.phase || !this.recipeAllowed || this.recipeAllowed(recipe))
      && (!recipe.unlockedWith || this.isUnlocked(recipe.unlockedWith)));
  }

  /** フェーズでまだ解放されていないレシピ（ガンスミス台の「フェーズNで解放」の表示用） */
  lockedRecipes() {
    if (!this.recipeAllowed || !this.station) return [];
    return [...this.data.recipes.values()].filter((recipe) => recipe.handcraftHammers > 0 && recipe.building === this.station
      && recipe.phase && !this.recipeAllowed(recipe));
  }

  /** 手作り1回の秒数 = ハンマー数 × 1ハンマーの秒数（クリエイティブは0.1秒） */
  durationOf(recipe) {
    if (this.creative) return Math.min(0.1, recipe.handcraftHammers * this.data.config.handcraft.secondsPerHammer);
    return recipe.handcraftHammers * this.data.config.handcraft.secondsPerHammer;
  }

  get selected() {
    const recipe = this.selectedId ? this.data.recipes.get(this.selectedId) : null;
    return recipe && this.recipes().includes(recipe) ? recipe : null;
  }

  /** あと何個作れるか（材料から計算） */
  craftableCount(recipe) {
    if (this.creative) return 99;
    return Math.min(...recipe.inputs.map((input) => Math.floor(this.inventory.count(input.item) / input.amount)));
  }

  /** いま押せるか（レシピを選んでいて材料がある） */
  get canCraft() {
    const recipe = this.selected;
    return Boolean(recipe) && this.craftableCount(recipe) > 0;
  }

  select(recipeId) {
    if (this.selectedId === recipeId) return;
    this.selectedId = recipeId;
    this.progress = 0;
    this.blockedReason = null;
    this.setHolding(false);
    this.events.emit('craft:changed', null);
  }

  setHolding(on) {
    const next = Boolean(on) && this.canCraft;
    if (next === this.holding) return;
    this.holding = next;
    if (!next) this.holdSeconds = 0;
    this.events.emit('craft:holding', this);
  }

  toggleHolding() {
    this.setHolding(!this.holding);
  }

  /**
   * 製作ボタン（マウス・タッチ・パッドのX/RT）を押した。押している間は製作する。
   * 離したとき: 短く押しただけなら押しっぱなし（連続製作）に切り替え、連続製作中に押したら止める。長押しは離すと止まる。
   */
  /** @param {number} [at] 押した時刻（event.timeStamp。描画が重くても実際の押下時間で判定する） */
  pressStart(at = performance.now()) {
    this.pressLatched = this.holding;
    this.pressAt = at;
    this.setHolding(true);
  }

  pressEnd(at = performance.now()) {
    if (this.pressAt == null) return;
    const short = at - this.pressAt < this.data.config.handcraft.tapSeconds * 1000;
    this.pressAt = null;
    if (this.pressLatched || !short) this.setHolding(false);
  }

  /**
   * 1Tick分進める
   * @param {boolean} atWorkbench プレイヤーが作業台を操作中か
   */
  tick(atWorkbench) {
    this.paused = !atWorkbench || !this.holding;
    if (!atWorkbench && this.holding) this.setHolding(false);
    if (this.paused) return;
    const recipe = this.selected;
    if (!recipe || !this.canCraft) {
      this.setHolding(false);
      return;
    }
    this.holdSeconds += 1 / this.tps;
    // 1.0.0 E7: 進み具合は tick の整数で数える（小数の足し算の誤差で1個あたり1tick余計にかかり、
    // 長押しの時間と作れる数がずれていた）。1個 = round(製作時間 × TPS) tick ちょうど
    const totalTicks = Math.max(1, Math.round(this.durationOf(recipe) * this.tps));
    const doneTicks = Math.min(totalTicks, Math.round(this.progress * totalTicks) + 1);
    this.progress = doneTicks / totalTicks;
    if (doneTicks < totalTicks) return;

    // 完成: 材料を使い、完成品を持ち物へ（入らなければ止める）
    const output = recipe.outputs[0];
    if (this.inventory.spaceFor(output.item) < output.amount) {
      this.blockedReason = '持ち物がいっぱいです';
      this.setHolding(false);
      this.events.emit('craft:changed', { full: recipe });
      return;
    }
    if (!this.creative) for (const input of recipe.inputs) this.inventory.remove(input.item, input.amount);
    this.inventory.add(output.item, output.amount);
    this.progress = 0;
    this.blockedReason = null;
    if (!this.canCraft) this.setHolding(false);
    this.events.emit('craft:changed', { crafted: recipe });
  }

  toJSON() {
    return { selectedId: this.selectedId, progress: this.progress };
  }

  loadFrom(saved) {
    // 存在しないレシピ（古いセーブ）は捨てる。旧形式（予約キュー）は先頭のレシピを選んだ状態にする
    const allowed = new Set(this.recipes().map((recipe) => recipe.id));
    const id = saved?.selectedId ?? saved?.queue?.[0]?.recipeId ?? null;
    this.selectedId = allowed.has(id) ? id : null;
    this.progress = this.selectedId ? Math.min(0.99, saved?.progress ?? 0) : 0;
    // 旧形式で製作途中の1個の材料を使っていたら返す（新形式は完成時に使う）
    const oldRecipe = saved?.materialsTaken && saved.queue?.[0] ? this.data.recipes.get(saved.queue[0].recipeId) : null;
    if (oldRecipe) for (const input of oldRecipe.inputs) this.inventory.add(input.item, input.amount);
    this.holding = false;
    this.holdSeconds = 0;
    this.events.emit('craft:changed', null);
  }
}
