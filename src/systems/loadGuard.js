/**
 * loadGuard.js
 * 緊急停止（仕様24-4）。
 *
 * - 負荷監視の値（perfMonitor）を1秒ごとに見て、しきい値を超えた状態が続いたらゲームを一時停止し、中央にダイアログを出す。
 * - 画面が裏に回っていた間・ほかの画面を操作している間にブラウザが描画の回数を減らした分は、負荷として数えない（仕様データ #678）。
 * - 「再開」はそのまま続ける（監視も続け、重いままならまた止まる）。
 * - 負荷を無視して再開するときは、正常動作・安定動作・データの完全な保全を保証しないことへの同意を求める（再確認）。
 * - 「警告を止めて再開」も選べる。警告停止は現在のワールドだけが対象（ワールドのセーブに入れる）。
 * - 警告停止中も負荷監視は続ける（負荷表示に出し続ける）。
 * - 描画の負荷でゲームのルールは変えない（仕様24-1）。止めるのは時間の進みだけ。
 */
// needsFocus: フレームの間隔で決まる値。ほかのウィンドウを操作している間はブラウザが間隔を広げるので判定しない
const METRICS = [
  { key: 'fps', label: 'FPS', threshold: 'fpsBelow', below: true, needsFocus: true, format: (v) => v.toFixed(0) },
  { key: 'frameMs', label: 'フレーム処理時間', threshold: 'frameMsAbove', format: (v) => `${v.toFixed(0)}ms` },
  { key: 'cpuLoad', label: 'CPU負荷', threshold: 'cpuLoadAbove', format: (v) => `${Math.round(v * 100)}%` },
  { key: 'tickMs', label: 'Tick処理時間', threshold: 'tickMsAbove', format: (v) => `${v.toFixed(1)}ms` },
  { key: 'tickDelayPerSecond', label: 'Tick遅延', threshold: 'tickDelayPerSecondAbove', needsFocus: true, format: (v) => `毎秒${v.toFixed(0)}Tick` },
  { key: 'gpuMs', label: 'GPU処理時間', threshold: 'gpuFrameMsAbove', format: (v) => `${v.toFixed(0)}ms` },
  { key: 'gpuMemoryMB', label: 'GPUメモリ（推定）', threshold: 'gpuMemoryMBAbove', format: (v) => `${v.toFixed(0)}MB` },
];

// これより長くフレームが来ず、その間ほとんど処理もしていなければ、端末のスリープなどで止まっていたとみなす
const SUSPENDED_GAP_MS = 5000;

export class LoadGuard {
  constructor(game) {
    this.game = game;
    this.config = game.data.config.loadGuard;
    this.suppressed = false; // このワールドで警告を止めている
    this.paused = false;
    this.overSince = new Map(); // metric key -> 超え始めた時刻(ms)
    this.lastCheck = 0;
    this.graceUntil = performance.now() + this.config.graceSeconds * 1000; // 起動直後の読み込み中は判定しない
    this.reasons = [];
    this.lastFrameAt = null;
    // 裏に回った・戻ったとき: それまでの値を捨てて、戻ってから測り直す
    document.addEventListener('visibilitychange', () => this.restartMeasuring());
  }

  /** 負荷の値と「超え続けている時間」を捨てて、今から測り直す */
  restartMeasuring() {
    this.game.perfMonitor?.reset();
    this.overSince.clear();
    this.dangerous = [];
  }

  /** 毎フレーム呼ぶ。1秒ごとに判定する。workMs = このフレームの処理時間 */
  update(workMs = 0, now = performance.now()) {
    const gap = this.lastFrameAt === null ? 0 : now - this.lastFrameAt;
    this.lastFrameAt = now;
    if (gap > SUSPENDED_GAP_MS && workMs < gap / 2) {
      this.restartMeasuring();
      return;
    }
    if (now - this.lastCheck < 1000) return;
    this.lastCheck = now;
    const stats = this.game.perfMonitor.snapshot();
    this.lastStats = stats;
    const thresholds = this.config.thresholds;
    const dangerous = [];
    const focused = document.hasFocus();
    for (const metric of METRICS) {
      const value = stats[metric.key];
      const limit = thresholds[metric.threshold];
      if (value === null || value === undefined || limit === undefined) continue;
      // GPU処理時間は、実測できない環境ではフレーム時間からの推定なので判定に使わない
      if (metric.key === 'gpuMs' && !stats.gpuMeasured) continue;
      const over = (focused || !metric.needsFocus) && (metric.below ? value < limit : value > limit);
      if (!over) {
        this.overSince.delete(metric.key);
        continue;
      }
      if (!this.overSince.has(metric.key)) this.overSince.set(metric.key, now);
      if (now - this.overSince.get(metric.key) >= this.config.sustainSeconds * 1000) dangerous.push({ ...metric, value, limit });
    }
    this.dangerous = dangerous;
    if (!dangerous.length || this.paused || this.suppressed || now < this.graceUntil || this.game.loop.paused) return;
    this.trigger(dangerous.map((metric) => ({ label: metric.label, value: metric.format(metric.value), limit: `${metric.below ? '下限' : '上限'} ${metric.format(metric.limit)}` })));
  }

  /** 緊急一時停止 */
  trigger(reasons) {
    this.paused = true;
    this.reasons = reasons;
    this.game.loop.paused = true;
    this.game.events.emit('loadGuard:paused', reasons);
  }

  /** 再開。しばらく（graceSeconds）は判定せず、その後も重ければまた止める。suppress なら（同意を得たあとに呼ぶ）、このワールドでは以後警告しない */
  resume({ suppress = false } = {}) {
    this.paused = false;
    if (suppress) this.suppressed = true;
    this.overSince.clear();
    this.graceUntil = performance.now() + this.config.graceSeconds * 1000;
    this.game.loop.paused = false;
    this.game.loop.accumulatedMs = 0;
    this.game.events.emit('loadGuard:resumed', { suppress });
  }

  /** 警告停止をやめる（このワールドで再び警告する） */
  unsuppress() {
    this.suppressed = false;
    this.overSince.clear();
  }

  toJSON() {
    return { suppressed: this.suppressed };
  }

  loadFrom(saved) {
    this.suppressed = Boolean(saved?.suppressed);
    this.overSince.clear();
  }
}
