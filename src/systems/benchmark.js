/**
 * benchmark.js
 * ベンチマークモード（1.0.0 仕様 11章）。
 * タイトルの「ベンチマーク」から、決まったシード・地形の版で専用のワールドを作り、
 * 段階ごとに中身を増やしながら主人公を自動でまっすぐ歩かせて、負荷の数値を集める。
 *
 * 段階: 何もない → ベルト多数 → 設備＋ベルト → 線路＋トラック（前の段階の物は残して積み上げる）
 * 測る値: 通信速度・読み込み時間・CPU・GPU ms・メモリ・FPS（垂直同期オフ）・TPS・
 *         フレーム時間の平均と 1% Low・描画回数とポリゴン数・1tick の計算時間・ワールド生成時間・ゴールまでの時間
 * 規模: ベルト上の品物・設備・ベルト・線路・列車・車両
 * 重すぎる（2秒の平均フレーム時間が 150ms 超）か ✕ で中止したときは、そこまでの規模だけを残す。
 * 結果は グラフ＋テキスト（保存・コピー）。ベンチマーク中はセーブしない（今のセーブを上書きしない）。
 */
import { el } from '../ui/dom.js';

export const BENCHMARK_SEED = 20261207;
export const BENCHMARK_GENERATOR = 3;

const WALK_DISTANCE = 80; // m
const WALK_SPEED = 6; // m/秒（ゴールの目安 13.3 秒）
const SETTLE_SECONDS = 2; // 置いてから測り始めるまで（地形の読み込み・形の作成を待つ）
const FORCE_STOP_MS = 150; // 2秒の平均フレーム時間がこれを超えたら中止
const STAGE_TIMEOUT = 60; // 1段階の上限（秒）

const STAGES = [
  { id: 'empty', label: '何もない', build: () => {} },
  { id: 'belts', label: 'ベルト多数', build: (bench) => bench.buildBelts() },
  { id: 'factory', label: '設備＋ベルト', build: (bench) => bench.buildFactory() },
  { id: 'rail', label: '線路＋トラック', build: (bench) => bench.buildRail() },
];

const round = (value, digits = 1) => (Number.isFinite(value) ? Number(value.toFixed(digits)) : null);
const average = (list) => (list.length ? list.reduce((a, b) => a + b, 0) / list.length : 0);
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export class Benchmark {
  /**
   * @param {object} game
   * @param {{ worldGenMs:number, loadMs:number }} timings 起動時に測った時間
   */
  constructor(game, timings) {
    this.game = game;
    this.timings = timings;
    this.result = {
      startedAt: new Date().toISOString(),
      device: this.deviceInfo(),
      worldGenMs: timings.worldGenMs,
      loadMs: timings.loadMs,
      network: null,
      stages: [],
      stopped: null,
    };
    this.aborted = false;
    // 確認用: ?benchStop=ミリ秒 で中止の基準を変えられる
    this.forceStopMs = Number(new URLSearchParams(location.search).get('benchStop')) || FORCE_STOP_MS;
    this.walk = null;
    this.samples = [];
  }

  deviceInfo() {
    const nav = typeof navigator !== 'undefined' ? navigator : {};
    let gpu = '';
    try {
      const gl = this.game.engine._gl;
      const ext = gl?.getExtension('WEBGL_debug_renderer_info');
      gpu = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : this.game.engine.getGlInfo?.().renderer ?? '';
    } catch { /* 取れない環境 */ }
    return {
      userAgent: nav.userAgent ?? '',
      cores: nav.hardwareConcurrency ?? null,
      deviceMemoryGB: nav.deviceMemory ?? null,
      gpu,
      screen: `${Math.round(window.innerWidth)}×${Math.round(window.innerHeight)} @${window.devicePixelRatio ?? 1}x`,
      render: `${this.game.engine.getRenderWidth()}×${this.game.engine.getRenderHeight()}`,
      touch: document.body.classList.contains('is-touch'),
    };
  }

  /* ---------------- 実行 ---------------- */
  async run() {
    const game = this.game;
    game.benchmarkMode = true;
    game.benchmark = this;
    game.setCreative(true, { silent: true });
    if (game.loadGuard) game.loadGuard.suppressed = true; // 重さの自動一時停止は止める（測るのが目的）
    game.factory.lodCenter = game.player.position;
    this.prevFrame = { vsync: game.frameScheduler.vsync, fpsLimit: game.frameScheduler.fpsLimit };
    game.frameScheduler.configure({ vsync: false, fpsLimit: 'uncapped' });
    try {
      this.instrument = new BABYLON.SceneInstrumentation(game.scene);
      this.instrument.captureFrameTime = false;
    } catch { this.instrument = null; }
    this.origin = { x: game.player.position.x, z: game.player.position.z };
    this.showOverlay();

    this.setStatus('通信速度を測っています…');
    this.result.network = await this.measureNetwork();

    for (const stage of STAGES) {
      if (this.aborted || this.result.stopped) break;
      await this.runStage(stage);
    }
    this.finish();
  }

  async measureNetwork() {
    const url = `vendor/babylonjs/babylon.js?bench=${Date.now()}`;
    try {
      const start = performance.now();
      const response = await fetch(url, { cache: 'no-store' });
      const buffer = await response.arrayBuffer();
      const seconds = Math.max(0.001, (performance.now() - start) / 1000);
      const bytes = buffer.byteLength;
      return { bytes, ms: round(seconds * 1000, 0), mbps: round((bytes * 8) / seconds / 1e6, 1) };
    } catch (error) {
      return { error: String(error?.message ?? error) };
    }
  }

  async runStage(stage) {
    const game = this.game;
    this.stage = stage;
    this.setStatus(`${stage.label}: 準備しています…`);
    // 歩き始めの位置へ戻す
    this.placePlayer(this.origin.x - WALK_DISTANCE / 2);
    await wait(50);
    const buildStart = performance.now();
    try {
      stage.build(this);
    } catch (error) {
      console.warn('[benchmark] 段階の準備', stage.id, error);
    }
    game.factory.conveyor.rebuild?.();
    const buildMs = performance.now() - buildStart;
    this.setStatus(`${stage.label}: 読み込みを待っています…`);
    await this.settle(SETTLE_SECONDS);
    if (this.aborted) return;

    this.samples = [];
    this.tickCount = 0;
    this.lastLoopTicks = game.loop?.droppedTicks ?? 0;
    this.walk = { x: this.origin.x - WALK_DISTANCE / 2, goal: this.origin.x + WALK_DISTANCE / 2, start: performance.now(), done: false };
    this.setStatus(`${stage.label}: 歩いています…`);
    const finished = await new Promise((resolve) => { this.walkResolve = resolve; });
    const walk = this.walk;
    this.walk = null;
    const record = this.summarize(stage, buildMs, walk, finished);
    this.result.stages.push(record);
    this.updateOverlayTable();
  }

  /** 置いてから少し待つ（その間も描画は回る） */
  async settle(seconds) {
    const end = performance.now() + seconds * 1000;
    while (performance.now() < end && !this.aborted) await wait(100);
  }

  placePlayer(x) {
    const game = this.game;
    const z = this.origin.z;
    const y = game.factory.surfaceHeight?.(x, z) ?? game.player.position.y;
    game.player.loadFrom({ x, y, z, facingAngle: Math.PI / 2, health: game.player.health });
    game.moveDirection = { x: 0, z: 0 };
  }

  /** 毎フレーム（main.js の frame から）: 自動で歩かせて数値を取る */
  frame(deltaSeconds) {
    const walk = this.walk;
    if (!walk || walk.done) return;
    const game = this.game;
    const snap = game.perfMonitor.snapshot();
    const now = performance.now();
    const interval = this.lastFrameAt ? now - this.lastFrameAt : snap.intervalMs;
    this.lastFrameAt = now;
    this.tickCount += game.loop?.lastFrameTickCount ?? 0;
    const drawCalls = this.instrument?.drawCallsCounter?.lastSecAverage || this.instrument?.drawCallsCounter?.current || null;
    this.samples.push({
      t: (now - walk.start) / 1000,
      interval,
      frameMs: snap.frameMs,
      cpu: snap.cpuLoad,
      gpuMs: snap.gpuMs,
      gpuMeasured: snap.gpuMeasured,
      tickMs: snap.tickMs,
      drawCalls,
      polygons: Math.round((snap.activeVertices ?? 0) / 3),
      meshes: snap.activeMeshes,
    });
    // 進める（1フレームの上限 0.1 秒: 重いとゴールが遅れる）
    walk.x = Math.min(walk.goal, walk.x + WALK_SPEED * Math.min(0.1, deltaSeconds));
    this.placePlayer(walk.x);
    game.player.facingAngle = Math.PI / 2;
    const elapsed = (now - walk.start) / 1000;
    const recent = this.samples.filter((sample) => sample.t > elapsed - 2);
    if (elapsed > 3 && average(recent.map((sample) => sample.interval)) > this.forceStopMs) {
      walk.done = true;
      this.result.stopped = { reason: 'heavy', stage: this.stage.id, scale: this.scale() };
      this.walkResolve?.(false);
      return;
    }
    if (walk.x >= walk.goal || elapsed > STAGE_TIMEOUT) {
      walk.done = true;
      walk.goalSeconds = elapsed;
      this.walkResolve?.(walk.x >= walk.goal);
    }
  }

  summarize(stage, buildMs, walk, finished) {
    const samples = this.samples.slice(2); // 歩き始めの2フレームは除く
    const intervals = samples.map((sample) => sample.interval).sort((a, b) => a - b);
    const avgInterval = average(intervals);
    const p99 = intervals.length ? intervals[Math.min(intervals.length - 1, Math.floor(intervals.length * 0.99))] : 0;
    const seconds = samples.length ? samples[samples.length - 1].t - samples[0].t : 0;
    const memory = performance.memory ? performance.memory.usedJSHeapSize / (1024 * 1024) : null;
    const calls = samples.map((sample) => sample.drawCalls).filter((value) => value != null);
    return {
      id: stage.id,
      label: stage.label,
      finished,
      buildMs: round(buildMs, 0),
      goalSeconds: finished ? round(walk.goalSeconds, 2) : null,
      fps: round(avgInterval > 0 ? 1000 / avgInterval : 0, 1),
      frameTimeMs: round(avgInterval, 2),
      low1Fps: round(p99 > 0 ? 1000 / p99 : 0, 1),
      cpuPercent: round(average(samples.map((sample) => sample.cpu)) * 100, 0),
      cpuFrameMs: round(average(samples.map((sample) => sample.frameMs)), 2),
      gpuMs: round(average(samples.map((sample) => sample.gpuMs)), 2),
      gpuMeasured: samples.some((sample) => sample.gpuMeasured),
      tps: round(seconds > 0 ? this.tickCount / seconds : 0, 1),
      tickMs: round(average(samples.map((sample) => sample.tickMs)), 3),
      drawCalls: calls.length ? Math.round(average(calls)) : null,
      polygons: Math.round(average(samples.map((sample) => sample.polygons))),
      activeMeshes: Math.round(average(samples.map((sample) => sample.meshes))),
      jsHeapMB: round(memory, 0),
      gpuMemoryMB: round(this.game.perfMonitor.gpuMemoryMB ?? this.game.perfMonitor.estimateGpuMemoryMB?.(), 0),
      scale: this.scale(),
      series: samples.filter((_, index) => index % 3 === 0).map((sample) => [round(sample.t, 2), round(sample.interval, 1)]),
    };
  }

  /** 今の規模（ベルト上の品物・設備・ベルト・線路・列車・車両） */
  scale() {
    const factory = this.game.factory;
    let beltItems = 0;
    let belts = 0;
    let machines = 0;
    let rails = 0;
    for (const building of factory.buildings.values()) {
      const def = this.game.data.buildings.get(building.typeId);
      if (!def) continue;
      if (def.kind === 'belt') {
        belts++;
        beltItems += building.items?.length ?? 0;
      } else if (def.kind === 'rail') rails++;
      else if (def.kind !== 'hub' && def.kind !== 'foundation') machines++;
    }
    return { beltItems, belts, machines, rails, trains: this.game.rail?.trains?.size ?? 0, vehicles: this.game.vehicles?.vehicles?.size ?? 0 };
  }

  /* ---------------- 段階の中身 ---------------- */
  place(typeId, x, z, rotation) {
    const result = this.game.factory.place(typeId, x, z, rotation);
    return result && result.ok !== false ? result : null;
  }

  /** ベルトの輪を何本も並べ、品物を載せる（歩く道の北側） */
  buildBelts() {
    const factory = this.game.factory;
    factory.unlocked?.add('belt_mk1');
    const x0 = Math.round(this.origin.x - WALK_DISTANCE / 2);
    const x1 = Math.round(this.origin.x + WALK_DISTANCE / 2);
    const zStart = Math.round(this.origin.z) + 6;
    const loops = 14;
    for (let i = 0; i < loops; i++) {
      const z = zStart + i * 3;
      for (let x = x0; x <= x1; x++) this.place('belt_mk1', x, z, x === x1 ? 2 : 3);
      for (let x = x1; x >= x0; x--) this.place('belt_mk1', x, z + 1, x === x0 ? 0 : 1);
    }
    factory.conveyor.rebuild?.();
    const item = this.game.data.items.has('iron_plate') ? 'iron_plate' : 'iron_ore';
    for (const building of factory.buildings.values()) {
      if (building.typeId !== 'belt_mk1') continue;
      building.items = [{ item, pos: 0.05 }, { item, pos: 0.55 }];
      factory.conveyor.wake?.(building);
    }
  }

  /** 精錬炉を並べて鉱石を入れる（歩く道の南側）。前の段階のベルトはそのまま */
  buildFactory() {
    const factory = this.game.factory;
    for (const id of ['smelter', 'constructor']) factory.unlocked?.add(id);
    const x0 = Math.round(this.origin.x - WALK_DISTANCE / 2);
    const zStart = Math.round(this.origin.z) - 6;
    const rows = 10;
    const cols = 20;
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        const x = x0 + col * 4;
        const z = zStart - row * 3;
        const placed = this.place('smelter', x, z, 0);
        const building = placed?.building ?? [...factory.buildings.values()].find((b) => b.typeId === 'smelter' && b.x === x && b.z === z);
        if (!building) continue;
        factory.setRecipe?.(building, 'iron_ingot');
        for (let n = 0; n < 60; n++) if (!factory.insertItem(building, 'iron_ore')) break;
        // 横に短いベルト（出口の向きに関係なく、ベルトの数と描画を増やす）
        for (let k = 1; k <= 2; k++) this.place('belt_mk1', x + k, z, 3);
      }
    }
  }

  /** 幅2の線路を2本と列車・トラックを並べる（さらに南側） */
  buildRail() {
    const factory = this.game.factory;
    for (const id of ['wide_rail', 'truck']) factory.unlocked?.add(id);
    const x0 = Math.round((this.origin.x - WALK_DISTANCE / 2 - 10) / 2) * 2;
    const x1 = Math.round((this.origin.x + WALK_DISTANCE / 2 + 10) / 2) * 2;
    const lines = [Math.round((this.origin.z - 40) / 2) * 2, Math.round((this.origin.z - 46) / 2) * 2];
    for (const z of lines) for (let x = x0; x <= x1; x += 2) this.place('wide_rail', x, z, 0);
    const rail = this.game.rail;
    for (const z of lines) {
      for (let i = 0; i < 3; i++) {
        try {
          rail?.spawn(Math.floor((x0 + 8 + i * 30) / 2), Math.floor(z / 2), null, null, { gauge: 2, power: 'diesel' });
        } catch (error) { console.warn('[benchmark] 列車', error); }
      }
    }
    const vehicles = this.game.vehicles;
    const zTruck = Math.round(this.origin.z) - 52;
    for (let row = 0; row < 3; row++) {
      for (let i = 0; i < 12; i++) {
        try {
          vehicles?.spawn('truck', x0 + 4 + i * 7, zTruck - row * 5, 0);
        } catch (error) { console.warn('[benchmark] トラック', error); }
      }
    }
  }

  /* ---------------- 画面 ---------------- */
  showOverlay() {
    this.statusText = el('div', { class: 'bench-hud__status', text: '準備しています…' });
    this.tableBody = el('tbody');
    this.overlay = el('div', { class: 'bench-hud', role: 'status' }, [
      el('button', { class: 'ui-close-x', type: 'button', title: 'ベンチマークを中止', 'aria-label': 'ベンチマークを中止', text: '✕', onclick: () => this.abort() }),
      el('div', { class: 'bench-hud__title', text: 'ベンチマーク' }),
      this.statusText,
      el('table', { class: 'bench-table bench-table--mini' }, [
        el('thead', {}, [el('tr', {}, ['段階', 'FPS', '1%Low', 'ゴール'].map((text) => el('th', { text })))]),
        this.tableBody,
      ]),
    ]);
    document.body.append(this.overlay);
  }

  setStatus(text) {
    if (this.statusText) this.statusText.textContent = text;
  }

  updateOverlayTable() {
    this.tableBody?.replaceChildren(...this.result.stages.map((stage) => el('tr', {}, [
      el('td', { text: stage.label }),
      el('td', { text: String(stage.fps) }),
      el('td', { text: String(stage.low1Fps) }),
      el('td', { text: stage.goalSeconds != null ? `${stage.goalSeconds}秒` : '—' }),
    ])));
  }

  abort() {
    if (this.aborted || this.finished) return;
    this.aborted = true;
    this.result.stopped = { reason: 'user', stage: this.stage?.id ?? null, scale: this.scale() };
    if (this.walk) this.walk.done = true;
    this.walkResolve?.(false);
  }

  finish() {
    if (this.finished) return;
    this.finished = true;
    const game = this.game;
    game.frameScheduler.configure(this.prevFrame);
    this.instrument?.dispose?.();
    this.overlay?.remove();
    this.result.finishedAt = new Date().toISOString();
    this.showResults();
  }

  /** 結果: 段階ごとの表・グラフ・テキスト保存 */
  showResults() {
    const result = this.result;
    const text = this.toText();
    const notice = el('p', { class: 'bench-result__notice' });
    const stopped = result.stopped
      ? el('p', { class: 'bench-result__stopped', text: result.stopped.reason === 'heavy'
        ? `重すぎるため「${STAGES.find((stage) => stage.id === result.stopped.stage)?.label ?? ''}」で中止しました。その時点の規模: ${this.scaleText(result.stopped.scale)}`
        : `途中で中止しました。その時点の規模: ${this.scaleText(result.stopped.scale)}` })
      : null;
    const rows = [
      ['FPS（平均）', (s) => s.fps],
      ['1% Low FPS', (s) => s.low1Fps],
      ['フレーム時間 ms', (s) => s.frameTimeMs],
      ['CPU 使用 %', (s) => s.cpuPercent],
      ['CPU ms/フレーム', (s) => s.cpuFrameMs],
      ['GPU ms', (s) => (s.gpuMs == null ? '—' : `${s.gpuMs}${s.gpuMeasured ? '' : '*'}`)],
      ['TPS', (s) => s.tps],
      ['計算 ms/tick', (s) => s.tickMs],
      ['描画回数', (s) => s.drawCalls ?? '—'],
      ['ポリゴン', (s) => s.polygons.toLocaleString()],
      ['メモリ（JS）MB', (s) => s.jsHeapMB ?? '—'],
      ['GPUメモリ目安 MB', (s) => s.gpuMemoryMB ?? '—'],
      ['ゴールまで 秒', (s) => s.goalSeconds ?? '—'],
      ['ベルト上の品物', (s) => s.scale.beltItems.toLocaleString()],
      ['ベルト', (s) => s.scale.belts.toLocaleString()],
      ['設備', (s) => s.scale.machines.toLocaleString()],
      ['線路', (s) => s.scale.rails.toLocaleString()],
      ['列車・車両', (s) => `${s.scale.trains}・${s.scale.vehicles}`],
    ];
    const table = el('table', { class: 'bench-table' }, [
      el('thead', {}, [el('tr', {}, [el('th', { text: '' }), ...result.stages.map((stage) => el('th', { text: stage.label }))])]),
      el('tbody', {}, rows.map(([label, get]) => el('tr', {}, [el('th', { text: label }), ...result.stages.map((stage) => el('td', { text: String(get(stage)) }))]))),
    ]);
    const common = el('dl', { class: 'bench-common' }, [
      ['通信速度', result.network?.mbps != null ? `${result.network.mbps} Mbps（${(result.network.bytes / 1e6).toFixed(1)}MB を ${result.network.ms}ms）` : '測れませんでした'],
      ['読み込み時間', `${(result.loadMs / 1000).toFixed(1)} 秒`],
      ['ワールド生成', `${(result.worldGenMs / 1000).toFixed(1)} 秒`],
      ['GPU', result.device.gpu || '不明'],
      ['描画解像度', result.device.render],
    ].flatMap(([key, value]) => [el('dt', { text: key }), el('dd', { text: value })]));

    const close = () => {
      this.resultRoot?.remove();
      this.game.benchmarkMode = false;
      // ベンチマーク用のワールドは捨ててタイトルへ（ページを開き直す）
      location.reload();
    };
    this.resultRoot = el('div', { class: 'bench-result', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'ベンチマークの結果' }, [
      el('div', { class: 'bench-result__panel' }, [
        el('button', { class: 'ui-close-x', type: 'button', 'aria-label': '閉じてタイトルへ', title: '閉じてタイトルへ', text: '✕', onclick: close }),
        el('h2', { class: 'bench-result__title', text: 'ベンチマークの結果' }),
        stopped,
        common,
        this.chart(),
        el('div', { class: 'bench-table-wrap' }, [table]),
        el('p', { class: 'bench-result__note', text: '* が付いた GPU ms は、この端末では測れないため「フレーム間隔のうち CPU で使っていない時間」を目安にしています。FPS は垂直同期オフ・上限なしで測っています。' }),
        el('div', { class: 'bench-result__actions' }, [
          el('button', { class: 'btn btn--primary', type: 'button', text: 'テキストで保存', onclick: async () => {
            const outcome = await this.game.saveSystem.download(text, `logistories-benchmark-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '')}.txt`);
            notice.textContent = outcome === 'saved' ? '保存しました' : outcome === 'declined' ? '保存をやめました' : '保存できませんでした。「コピー」を使ってください';
          } }),
          el('button', { class: 'btn', type: 'button', text: 'コピー', onclick: async () => {
            try {
              await navigator.clipboard.writeText(text);
              notice.textContent = 'コピーしました';
            } catch {
              notice.textContent = 'コピーできませんでした。下の文字を選んでコピーしてください';
              textBox.hidden = false;
              textBox.select();
            }
          } }),
          el('button', { class: 'btn', type: 'button', text: 'タイトルへ', onclick: close }),
        ]),
        notice,
      ]),
    ]);
    const textBox = el('textarea', { class: 'bench-result__text', readonly: true, hidden: true });
    textBox.value = text;
    this.resultRoot.firstChild.append(textBox);
    document.body.append(this.resultRoot);
    window.__benchmarkResult = result; // 確認用
  }

  scaleText(scale) {
    if (!scale) return '';
    return `ベルト上の品物 ${scale.beltItems}・ベルト ${scale.belts}・設備 ${scale.machines}・線路 ${scale.rails}・列車 ${scale.trains}・車両 ${scale.vehicles}`;
  }

  /** フレーム時間のグラフ（段階ごとに色分け、横に並べる） */
  chart() {
    const stages = this.result.stages;
    if (!stages.length) return el('p', { text: 'グラフにできる値がありません。' });
    const width = 640;
    const height = 180;
    const pad = { left: 40, right: 8, top: 10, bottom: 26 };
    const all = stages.flatMap((stage) => stage.series.map(([, ms]) => ms ?? 0)).sort((a, b) => a - b);
    const maxMs = Math.max(40, all.length ? all[Math.floor(all.length * 0.98)] * 1.15 : 40);
    const yMax = Math.ceil(maxMs / 10) * 10;
    const slot = (width - pad.left - pad.right) / stages.length;
    const colors = ['#7fb8d9', '#f2a33a', '#9ccf7a', '#d98aa4'];
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
    svg.setAttribute('class', 'bench-chart');
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', '段階ごとのフレーム時間（ms）');
    const add = (tag, attrs, textContent) => {
      const node = document.createElementNS(ns, tag);
      for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
      if (textContent != null) node.textContent = textContent;
      svg.append(node);
      return node;
    };
    const yOf = (ms) => pad.top + (1 - Math.min(ms, yMax) / yMax) * (height - pad.top - pad.bottom);
    for (const ms of [0, yMax / 2, yMax]) {
      add('line', { x1: pad.left, x2: width - pad.right, y1: yOf(ms), y2: yOf(ms), class: 'bench-chart__grid' });
      add('text', { x: pad.left - 4, y: yOf(ms) + 3, 'text-anchor': 'end', class: 'bench-chart__label' }, `${Math.round(ms)}`);
    }
    for (const ms of [16.7, 33.3]) {
      if (ms < yMax) add('line', { x1: pad.left, x2: width - pad.right, y1: yOf(ms), y2: yOf(ms), class: 'bench-chart__ref' });
    }
    stages.forEach((stage, index) => {
      const x0 = pad.left + index * slot;
      const series = stage.series;
      const tMax = Math.max(1, series.length ? series[series.length - 1][0] : 1);
      const points = series.map(([t, ms]) => `${(x0 + 4 + (t / tMax) * (slot - 8)).toFixed(1)},${yOf(ms ?? 0).toFixed(1)}`).join(' ');
      if (points) add('polyline', { points, fill: 'none', stroke: colors[index % colors.length], 'stroke-width': 1.5 });
      add('text', { x: x0 + slot / 2, y: height - 8, 'text-anchor': 'middle', class: 'bench-chart__label' }, stage.label);
      if (index > 0) add('line', { x1: x0, x2: x0, y1: pad.top, y2: height - pad.bottom, class: 'bench-chart__grid' });
    });
    add('text', { x: pad.left + 2, y: pad.top + 9, class: 'bench-chart__label' }, 'フレーム時間 ms（点線: 60/30 FPS）');
    return el('figure', { class: 'bench-chart-wrap' }, [svg]);
  }

  /** テキストファイルの中身 */
  toText() {
    const r = this.result;
    const lines = [];
    lines.push('Logistories ベンチマーク結果');
    lines.push(`日時: ${r.startedAt}`);
    lines.push(`シード: ${BENCHMARK_SEED}（地形の版 ${BENCHMARK_GENERATOR}）`);
    lines.push(`端末: ${r.device.userAgent}`);
    lines.push(`CPUコア: ${r.device.cores ?? '不明'}  メモリ: ${r.device.deviceMemoryGB ?? '不明'}GB  GPU: ${r.device.gpu || '不明'}`);
    lines.push(`画面: ${r.device.screen}  描画解像度: ${r.device.render}  タッチ: ${r.device.touch ? 'あり' : 'なし'}`);
    lines.push('');
    lines.push(`通信速度: ${r.network?.mbps != null ? `${r.network.mbps} Mbps（${r.network.bytes} バイト / ${r.network.ms} ms）` : `測れませんでした ${r.network?.error ?? ''}`}`);
    lines.push(`読み込み時間: ${(r.loadMs / 1000).toFixed(2)} 秒`);
    lines.push(`ワールド生成時間: ${(r.worldGenMs / 1000).toFixed(2)} 秒`);
    if (r.stopped) lines.push(`中止: ${r.stopped.reason === 'heavy' ? '重すぎるため' : '途中で中止'}（段階 ${r.stopped.stage}） 規模: ${this.scaleText(r.stopped.scale)}`);
    lines.push('');
    for (const s of r.stages) {
      lines.push(`[${s.label}]${s.finished ? '' : '（ゴール前に終了）'}`);
      lines.push(`  FPS 平均 ${s.fps} / 1% Low ${s.low1Fps} / フレーム時間 ${s.frameTimeMs} ms`);
      lines.push(`  CPU ${s.cpuPercent}%（${s.cpuFrameMs} ms/フレーム） / GPU ${s.gpuMs ?? '—'} ms${s.gpuMeasured ? '' : '（目安）'}`);
      lines.push(`  TPS ${s.tps} / 計算 ${s.tickMs} ms/tick`);
      lines.push(`  描画回数 ${s.drawCalls ?? '—'} / ポリゴン ${s.polygons} / 描いた物 ${s.activeMeshes}`);
      lines.push(`  メモリ JS ${s.jsHeapMB ?? '—'} MB / GPU目安 ${s.gpuMemoryMB ?? '—'} MB`);
      lines.push(`  ゴールまで ${s.goalSeconds ?? '—'} 秒（目安 ${(WALK_DISTANCE / WALK_SPEED).toFixed(1)} 秒） / 準備 ${s.buildMs} ms`);
      lines.push(`  規模: ${this.scaleText(s.scale)}`);
    }
    lines.push('');
    lines.push('* FPS は垂直同期オフ・上限なしで測定。GPU ms（目安）は測れない端末での推定値。');
    return lines.join('\n');
  }
}
