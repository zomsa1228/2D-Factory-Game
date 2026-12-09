/**
 * frameScheduler.js
 * 描画ループ（2026-12-04 ユーザー指示「オプションで垂直同期オンオフ・FPS 60/120/240」）。
 *
 * Babylon の engine.runRenderLoop は requestAnimationFrame 固定で、画面のリフレッシュレートに必ずそろう。
 * ここでは自前でフレームを回し、2つの方式を切り替える。
 * - 垂直同期オン: requestAnimationFrame で回し、FPS 上限を超えるフレームは間引く。
 *   リフレッシュレート（60Hz の画面なら 60）より上は出ない。
 * - 垂直同期オフ: requestAnimationFrame を使わず、タイマー（setTimeout と MessageChannel）で上限の間隔ごとに回す。
 *   ゲームの計算と描画はリフレッシュレートを超えて回るが、ブラウザは画面の更新に合わせて最新の1枚だけを表示する
 *   （ブラウザの仕様でティアリングは出ない・画面に映る枚数は増えない。操作から表示までの遅れが少し縮む）。
 * どちらも タブが裏に回っている間は描画しない（requestAnimationFrame と同じ動き）。
 */

export const FPS_LIMITS = [60, 120, 240];

export class FrameScheduler {
  /**
   * @param {BABYLON.Engine} engine
   * @param {() => void} renderFrame 1フレーム分の処理（scene.render まで）
   */
  constructor(engine, renderFrame) {
    this.engine = engine;
    this.renderFrame = renderFrame;
    this.vsync = true;
    this.fpsLimit = 240;
    this.running = false;
    this.generation = 0; // 方式を切り替えたら古い予約を無視する
    this.accumulator = 0;
    this.lastStamp = 0;
    this.due = 0;
    this.channel = typeof MessageChannel !== 'undefined' ? new MessageChannel() : null;
    if (this.channel) this.channel.port1.onmessage = (event) => this.timerTick(event.data);
  }

  /** 方式と上限を変える（動いている途中でもよい） */
  configure({ vsync = this.vsync, fpsLimit = this.fpsLimit } = {}) {
    // 'uncapped' はベンチマーク専用（垂直同期オフで上限なし。1ms 間隔＝実質無制限）
    const limit = fpsLimit === 'uncapped' ? 1000 : FPS_LIMITS.includes(Number(fpsLimit)) ? Number(fpsLimit) : 240;
    if (vsync === this.vsync && limit === this.fpsLimit) return;
    this.vsync = Boolean(vsync);
    this.fpsLimit = limit;
    if (this.running) this.restart();
  }

  get interval() {
    return 1000 / this.fpsLimit;
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.restart();
  }

  stop() {
    this.running = false;
    this.generation++;
  }

  restart() {
    const gen = ++this.generation;
    this.accumulator = 0;
    this.lastStamp = 0;
    this.due = performance.now();
    if (this.vsync) requestAnimationFrame((stamp) => this.rafTick(gen, stamp));
    else this.timerTick(gen);
  }

  /** 1フレーム描く（Babylon の runRenderLoop と同じく beginFrame / endFrame で挟む） */
  draw() {
    const engine = this.engine;
    if (engine.isDisposed || engine._contextWasLost) return;
    engine.beginFrame();
    try {
      this.renderFrame();
    } finally {
      engine.endFrame();
    }
  }

  // ---- 垂直同期オン: requestAnimationFrame ＋ 間引き ----
  rafTick(gen, stamp) {
    if (gen !== this.generation || !this.running) return;
    requestAnimationFrame((next) => this.rafTick(gen, next));
    const elapsed = this.lastStamp ? stamp - this.lastStamp : this.interval;
    this.lastStamp = stamp;
    this.accumulator += elapsed;
    // 画面の更新間隔のゆらぎで 60Hz に 60 上限が間引かれないよう、間隔の2割手前から描く。
    // 余った時間は持ち越すので、平均は上限どおりになる
    if (this.accumulator < this.interval * 0.8) return;
    this.accumulator -= this.interval;
    if (this.accumulator > this.interval) this.accumulator = this.interval * 0.5; // 大きく遅れた分は取り戻さない
    if (this.accumulator < -this.interval) this.accumulator = 0;
    this.draw();
  }

  // ---- 垂直同期オフ: タイマーで上限の間隔ごと ----
  timerTick(gen) {
    if (gen !== this.generation || !this.running) return;
    if (typeof document !== 'undefined' && document.hidden) {
      // 裏のタブでは描かない（戻るまで様子を見る）
      setTimeout(() => this.timerTick(gen), 250);
      this.due = 0;
      return;
    }
    const now = performance.now();
    if (!this.due) this.due = now;
    const wait = this.due - now;
    if (wait > 2) {
      // setTimeout は数 ms ずれるので、少し手前で起きて残りは MessageChannel で詰める
      setTimeout(() => this.timerTick(gen), wait - 1.5);
      return;
    }
    if (wait > 0.1) {
      this.post(gen);
      return;
    }
    this.draw();
    // 次の予定。遅れが1フレーム分を超えたら今から数え直す
    this.due += this.interval;
    const after = performance.now();
    if (this.due < after - this.interval) this.due = after;
    this.post(gen);
  }

  /** すぐ次のタスクで呼ぶ（setTimeout(0) の 4ms 下限を避ける） */
  post(gen) {
    if (this.channel) this.channel.port2.postMessage(gen);
    else setTimeout(() => this.timerTick(gen), 0);
  }
}
