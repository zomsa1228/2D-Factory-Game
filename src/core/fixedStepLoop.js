/**
 * fixedStepLoop.js
 * 描画FPSとは独立した固定Tick（基本60 TPS）でゲームシミュレーションを進める（仕様2-5）。
 *
 * 描画フレームごとに経過時間を積み上げ、1Tick分（約16.67ms）たまるごとに onTick を呼ぶ。
 * 描画が重くなってもTickの長さ自体は変えない（仕様2-3・24-1）。
 * 1フレームで処理するTick数には上限を設け、超過分は「Tick遅延」として記録する。
 */
export class FixedStepLoop {
  /**
   * @param {number} ticksPerSecond 1秒あたりのTick数
   * @param {number} maxTicksPerFrame 1フレームで処理する最大Tick数
   * @param {(tickIndex:number)=>void} onTick 1Tickごとに呼ばれる処理
   */
  constructor(ticksPerSecond, maxTicksPerFrame, onTick) {
    this.ticksPerSecond = ticksPerSecond;
    this.tickMs = 1000 / ticksPerSecond;
    this.maxTicksPerFrame = maxTicksPerFrame;
    this.onTick = onTick;

    this.accumulatedMs = 0;
    this.tickCount = 0;
    this.paused = false;

    // 負荷監視用の値
    this.lastFrameTickCount = 0;
    this.lastTickDurationMs = 0;
    this.droppedTicks = 0;
  }

  /** 描画フレームごとに呼ぶ。経過時間に応じた回数だけTickを進める */
  advance(frameDeltaMs) {
    if (this.paused) {
      this.lastFrameTickCount = 0;
      return 0;
    }

    this.accumulatedMs += frameDeltaMs;

    let ticksThisFrame = 0;
    const startTime = performance.now();

    while (this.accumulatedMs >= this.tickMs && ticksThisFrame < this.maxTicksPerFrame) {
      this.onTick(this.tickCount);
      this.tickCount += 1;
      this.accumulatedMs -= this.tickMs;
      ticksThisFrame += 1;
    }

    // 上限を超えて処理しきれなかった分は破棄して遅延として記録する
    if (this.accumulatedMs >= this.tickMs) {
      const skipped = Math.floor(this.accumulatedMs / this.tickMs);
      this.droppedTicks += skipped;
      this.accumulatedMs -= skipped * this.tickMs;
    }

    const elapsed = performance.now() - startTime;
    this.lastFrameTickCount = ticksThisFrame;
    this.lastTickDurationMs = ticksThisFrame > 0 ? elapsed / ticksThisFrame : 0;
    return ticksThisFrame;
  }

  /** 直前のTickから次のTickまでの補間率（0〜1）。描画の滑らかさに使う */
  get interpolationAlpha() {
    return this.accumulatedMs / this.tickMs;
  }
}
