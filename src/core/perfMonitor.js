/**
 * perfMonitor.js
 * 負荷監視（仕様24-3）。CPU側で次の値を集める。
 * - FPS / フレーム処理時間
 * - CPU負荷（1フレームの処理時間 ÷ フレーム間隔の目安）
 * - Tick処理時間 / 1フレームあたりTick数 / Tick遅延（処理しきれず捨てたTick。毎秒の増え方も）
 * - GPU処理時間: 取得できる環境（タイマークエリ対応）では実測。できない環境ではフレーム時間から推定。
 * - GPUメモリ使用量: 正確には取れないため、テクスチャの大きさと頂点数・インスタンス数から推定。
 */
export class PerfMonitor {
  constructor(engine, scene, loop) {
    this.engine = engine;
    this.scene = scene;
    this.loop = loop;

    this.frameTimes = [];
    this.frameIntervals = [];
    this.tickTimes = [];
    this.sampleLimit = 60;
    this.gpuMemoryMB = 0;
    this.lastMemoryCheck = 0;
    this.droppedHistory = []; // [{ time, dropped }]

    // GPU処理時間（対応環境のみ）
    this.gpuTimer = null;
    try {
      if (engine.getCaps?.().timerQuery && BABYLON.EngineInstrumentation) {
        this.gpuTimer = new BABYLON.EngineInstrumentation(engine);
        this.gpuTimer.captureGPUFrameTime = true;
      }
    } catch {
      this.gpuTimer = null;
    }
  }

  /** 毎フレーム呼ぶ。frameMs = このフレームの処理時間、intervalMs = 前のフレームからの間隔 */
  recordFrame(frameMs, intervalMs = 16.7) {
    this.frameTimes.push(frameMs);
    this.frameIntervals.push(intervalMs);
    if (this.frameTimes.length > this.sampleLimit) this.frameTimes.shift();
    if (this.frameIntervals.length > this.sampleLimit) this.frameIntervals.shift();

    if (this.loop.lastFrameTickCount > 0) {
      this.tickTimes.push(this.loop.lastTickDurationMs);
      if (this.tickTimes.length > this.sampleLimit) this.tickTimes.shift();
    }
    const now = performance.now();
    this.droppedHistory.push({ time: now, dropped: this.loop.droppedTicks });
    while (this.droppedHistory.length > 2 && now - this.droppedHistory[0].time > 1000) this.droppedHistory.shift();
    if (now - this.lastMemoryCheck > 2000) {
      this.lastMemoryCheck = now;
      this.gpuMemoryMB = this.estimateGpuMemoryMB();
    }
  }

  /** 集めた値を捨てる（画面が裏に回っていた間の間隔を、重さとして数えないため） */
  reset() {
    this.frameTimes.length = 0;
    this.frameIntervals.length = 0;
    this.tickTimes.length = 0;
    this.droppedHistory.length = 0;
    this.engine.performanceMonitor.reset(); // engine.getFps() の平均
  }

  /** GPUメモリの推定（MB）: テクスチャ（ミップ込み）＋頂点データ＋インスタンス行列 */
  estimateGpuMemoryMB() {
    let bytes = 0;
    for (const texture of this.scene.textures) {
      const size = texture.getSize?.();
      if (size?.width) bytes += size.width * size.height * 4 * 1.33;
    }
    for (const mesh of this.scene.meshes) {
      bytes += (mesh.getTotalVertices?.() ?? 0) * 48;
      bytes += (mesh.getTotalIndices?.() ?? 0) * 4;
      if (mesh.thinInstanceCount) bytes += mesh.thinInstanceCount * 64;
    }
    // 画面の描画先（カラー＋深度、影の描画先）
    bytes += this.engine.getRenderWidth() * this.engine.getRenderHeight() * 8;
    return bytes / (1024 * 1024);
  }

  snapshot() {
    const average = (list) => (list.length ? list.reduce((a, b) => a + b, 0) / list.length : 0);
    const renderWidth = this.engine.getRenderWidth();
    const renderHeight = this.engine.getRenderHeight();
    const frameMs = average(this.frameTimes);
    const intervalMs = Math.max(1, average(this.frameIntervals));
    const first = this.droppedHistory[0];
    const last = this.droppedHistory[this.droppedHistory.length - 1];
    const span = first && last ? (last.time - first.time) / 1000 : 0;
    let gpuMs = null;
    let gpuMeasured = false;
    if (this.gpuTimer?.gpuFrameTimeCounter?.lastSecAverage) {
      gpuMs = this.gpuTimer.gpuFrameTimeCounter.lastSecAverage * 1e-6;
      gpuMeasured = true;
    } else {
      // 取得できない環境: フレーム間隔のうちCPUで使っていない時間を、GPU待ちの目安にする
      gpuMs = Math.max(0, intervalMs - frameMs);
    }

    return {
      fps: this.engine.getFps(),
      frameMs,
      intervalMs,
      cpuLoad: Math.min(1, frameMs / intervalMs),
      tickMs: average(this.tickTimes),
      ticksPerFrame: this.loop.lastFrameTickCount,
      droppedTicks: this.loop.droppedTicks,
      tickDelayPerSecond: span > 0.5 ? (last.dropped - first.dropped) / span : 0,
      gpuMs,
      gpuMeasured,
      gpuMemoryMB: this.gpuMemoryMB,
      activeMeshes: this.scene.getActiveMeshes().length,
      activeVertices: this.scene.getActiveIndices ? this.scene.getActiveIndices() : 0,
      renderResolution: `${renderWidth}×${renderHeight}`,
    };
  }
}
