/*
 * 効果音（Web Audio API）
 *
 * 素材: 効果音ラボ（https://soundeffect-lab.info/）と Sonniss #GameAudioGDC 2026（sn- で始まるファイル）。sounds/ に短く切り出して入れている。
 * 出典と利用規約のメモは README の「効果音のクレジット」を参照。
 *
 * - 系統（バス）: master → sfx（採掘・建築・足音など）/ ui（ボタン・パネル）/ machine（機械・車両のループ）/ ambient（風・波・鳥や虫などのループ）
 * - 音量とミュートはブラウザに保存する（localStorage が使えないときは保存せずに動く）
 * - ブラウザの決まりで、最初のクリックかキー入力までは音を鳴らせない。そのときに準備する
 *   （タイトルが出たら起動の音を1回鳴らす。止められた端末では最初の操作の中で鳴らす＝playStartup。2026-12-17）
 * - 同じ音を短い間隔で何度も鳴らさない（minGap）。毎回少しだけ高さと大きさを変えて単調さを減らす
 */

const STORAGE_KEY = 'factory-proto-audio';

/** 音の名前 → ファイルと鳴らし方 */
const SOUNDS = {
  // 採掘
  pick: { files: ['pick1', 'pick2'], bus: 'sfx', volume: 0.75, pitch: 0.08 },
  axe: { files: ['axe1', 'axe2'], bus: 'sfx', volume: 0.8, pitch: 0.08 },
  miss: { files: ['swing'], bus: 'sfx', volume: 0.45, pitch: 0.1 },
  hit: { files: ['sn-hit'], bus: 'sfx', volume: 0.6, pitch: 0.1 },
  // 建築
  place: { files: ['place1', 'place2'], bus: 'sfx', volume: 0.55, pitch: 0.1, minGap: 0.05 },
  remove: { files: ['sn-remove'], bus: 'sfx', volume: 0.45, pitch: 0.08, minGap: 0.08 },
  // 移動
  stepSoil: { files: ['step-soil1', 'step-soil2', 'step-soil3', 'step-soil4'], bus: 'sfx', volume: 0.35, pitch: 0.1, minGap: 0.12 },
  stepMetal: { files: ['step-metal1', 'step-metal2', 'step-metal3', 'step-metal4'], bus: 'sfx', volume: 0.45, pitch: 0.1, minGap: 0.12 },
  jump: { files: ['jump1', 'jump2'], bus: 'sfx', volume: 0.35, pitch: 0.05 },
  sliding: { files: ['sliding'], bus: 'sfx', volume: 0.5, pitch: 0.05 },
  land: { files: ['land'], bus: 'sfx', volume: 0.5, pitch: 0.08 },
  // 道具・車両
  sonar: { files: ['sonar'], bus: 'sfx', volume: 0.5 },
  chargeSet: { files: ['charge-set'], bus: 'sfx', volume: 0.5, pitch: 0.05 },
  explosion: { files: ['sn-explosion'], bus: 'sfx', volume: 0.8, pitch: 0.08, minGap: 0.06 },
  container: { files: ['sn-container'], bus: 'sfx', volume: 0.6, pitch: 0.05 },
  truckStart: { files: ['truck-start'], bus: 'sfx', volume: 0.55 },
  trainHorn: { files: ['train-horn'], bus: 'sfx', volume: 0.6 },
  trainBrake: { files: ['train-brake'], bus: 'sfx', volume: 0.45 },
  // UI
  click: { files: ['sn-ui-click'], bus: 'ui', volume: 0.45, pitch: 0.04, minGap: 0.04 },
  hover: { files: ['ui-hover'], bus: 'ui', volume: 0.2, minGap: 0.06 },
  open: { files: ['sn-ui-open'], bus: 'ui', volume: 0.45 },
  close: { files: ['sn-ui-close'], bus: 'ui', volume: 0.5 },
  build: { files: ['sn-ui-build'], bus: 'ui', volume: 0.4 },
  error: { files: ['sn-ui-error'], bus: 'ui', volume: 0.35, minGap: 0.25 },
  success: { files: ['sn-ui-success'], bus: 'ui', volume: 0.35, minGap: 0.5 },
  // UI（追加分）
  rotate: { files: ['sn-ui-rotate'], bus: 'ui', volume: 0.45, pitch: 0.05, minGap: 0.06 },
  select: { files: ['sn-ui-select'], bus: 'ui', volume: 0.4, pitch: 0.03, minGap: 0.05 },
  mode: { files: ['sn-ui-mode'], bus: 'ui', volume: 0.4, minGap: 0.1 },
  save: { files: ['sn-ui-save'], bus: 'ui', volume: 0.35, minGap: 1 },
  alarm: { files: ['sn-alarm'], bus: 'ui', volume: 0.45, minGap: 2 },
  // 手作業・入手
  craft: { files: ['sn-craft'], bus: 'sfx', volume: 0.45, pitch: 0.04, minGap: 0.15 },
  pickup: { files: ['sn-pickup'], bus: 'sfx', volume: 0.35, pitch: 0.06, minGap: 0.08 },
  treeFall: { files: ['tree-fall'], bus: 'sfx', volume: 0.6, pitch: 0.06 },
  sonarDone: { files: ['sonar-done'], bus: 'sfx', volume: 0.45 },
  // 建築・設備
  placeHeavy: { files: ['sn-place-heavy'], bus: 'sfx', volume: 0.5, pitch: 0.08, minGap: 0.08 },
  machineStart: { files: ['sn-machine-start'], bus: 'sfx', volume: 0.35, pitch: 0.05, minGap: 0.3 },
  launch: { files: ['sn-launch'], bus: 'sfx', volume: 0.6 },
  // 打ち上げの演出（1.0.0 仕様 5.5。要所の音だけ: 警告・ロック・扉・ロケット）
  hubLock: { files: ['sn-hub-lock'], bus: 'sfx', volume: 0.55 },
  hubDoor: { files: ['sn-door-close'], bus: 'sfx', volume: 0.5 },
  hubCount: { files: ['sn-count-beep'], bus: 'ui', volume: 0.5, minGap: 0.5 },
  hubThruster: { files: ['train-steam'], bus: 'sfx', volume: 0.5 },
  hubTouchdown: { files: ['sn-boom-touchdown'], bus: 'sfx', volume: 0.6 },
  commsBeep: { files: ['sn-ui-comms'], bus: 'ui', volume: 0.28, pitch: 0.02, minGap: 0.3 }, // 1.0.0 段階7b: Logi の通信が来た
  // 車両（追加分）
  truckStop: { files: ['truck-stop'], bus: 'sfx', volume: 0.45 },
  carDoor: { files: ['sn-car-door'], bus: 'sfx', volume: 0.5, pitch: 0.05 },
  trainDoor: { files: ['train-door'], bus: 'sfx', volume: 0.4 },
  refuel: { files: ['refuel'], bus: 'sfx', volume: 0.4, pitch: 0.05, minGap: 0.5 },
  // 武器・ダメージ
  // 剣・短剣（効果音ラボ「戦闘[1]」の素材そのまま: 剣で斬る2・ナイフで切る・剣の素振り2/3。2026-12-03）
  swingSword: { files: ['sn-swing-sword'], bus: 'sfx', volume: 0.55, pitch: 0.06, minGap: 0.1 },
  swingDagger: { files: ['sword-gesture3'], bus: 'sfx', volume: 0.5, pitch: 0.08, minGap: 0.08 },
  slashSword: { files: ['sn-slash-sword'], bus: 'sfx', volume: 0.6, pitch: 0.05, minGap: 0.1 },
  slashDagger: { files: ['knife-slash-1'], bus: 'sfx', volume: 0.55, pitch: 0.07, minGap: 0.08 },
  // 銃（「戦闘[2]」の素材そのまま: ボルトアクションライフル=狙撃銃発射＋狙撃銃のボルトアクション、リロード=サブマシンガンの弾倉・ボルトリリース）
  boltAction: { files: ['sniperrifle-boltaction1'], bus: 'sfx', volume: 0.55, pitch: 0.03, minGap: 0.3 },
  magOut: { files: ['machinegun-magazine-remove1'], bus: 'sfx', volume: 0.55, pitch: 0.03, minGap: 0.3 },
  magIn: { files: ['machinegun-magazine-set1'], bus: 'sfx', volume: 0.6, pitch: 0.03, minGap: 0.3 },
  boltRelease: { files: ['machinegun-slide1'], bus: 'sfx', volume: 0.55, pitch: 0.03, minGap: 0.3 },
  // ショットガン・槍（2026-12-05、「戦闘[1][2]」: ショットガン発射・ポンプアクション1・弾倉に弾を込める（1個分を切り出し）・ナイフで突き刺す3）
  shotgunPump: { files: ['shotgun-pump'], bus: 'sfx', volume: 0.55, pitch: 0.03, minGap: 0.2 },
  shellLoad: { files: ['shell-load'], bus: 'sfx', volume: 0.6, pitch: 0.05, minGap: 0.1 },
  // ボルトアクションライフルのクリップ装填（2026-12-05）: 「弾倉に弾を込める」の頭1.75秒を2倍速にして、5発を一気に押し込む音にしたもの
  clipLoad: { files: ['clip-load'], bus: 'sfx', volume: 0.65, pitch: 0.03, minGap: 0.2 },
  spearStab: { files: ['sn-spear1', 'sn-spear2'], bus: 'sfx', volume: 0.6, pitch: 0.05, minGap: 0.1 },
  dryFire: { files: ['handgun-out-bullets1'], bus: 'sfx', volume: 0.5, pitch: 0.04, minGap: 0.25 },
  // チェーンソー（「機械」のチェーンソーの起動・チェーンソーで木を切る2。2026-12-03）。起動は頭の無音を切っただけ、
  // 切る音は鳴り続ける部分 2.6 秒をつなぎ目なしのループ（WAV）にしたもの。押している間だけ鳴らす
  chainsawStart: { files: ['chainsaw-start'], bus: 'sfx', volume: 0.5, minGap: 0.4 },
  chainsawLoop: { files: ['chainsaw-loop.wav'], bus: 'sfx', volume: 0.42, loop: true, fade: 0.08 },
  ricochet: { files: ['ricochet'], bus: 'sfx', volume: 0.35, pitch: 0.1, minGap: 0.3 },
  targetDown: { files: ['sn-target-down'], bus: 'sfx', volume: 0.6, pitch: 0.05, minGap: 0.2 },
  hurt: { files: ['hurt'], bus: 'sfx', volume: 0.7, pitch: 0.06, minGap: 0.15 },
  // 敵（2026-12-24 仕様 #774）
  enemyWindup: { files: ['enemy-windup'], bus: 'sfx', volume: 0.7, pitch: 0.06, minGap: 0.1 },
  enemyCharge: { files: ['enemy-charge'], bus: 'sfx', volume: 0.75, pitch: 0.06, minGap: 0.1 },
  enemyHit: { files: ['enemy-hit'], bus: 'sfx', volume: 0.8, pitch: 0.05, minGap: 0.1 },
  enemyDown: { files: ['enemy-down'], bus: 'sfx', volume: 0.7, pitch: 0.06, minGap: 0.1 },
  beastCharge: { files: ['enemy-beast-charge'], bus: 'sfx', volume: 0.7, pitch: 0.05, minGap: 0.1 },
  beastDown: { files: ['enemy-beast-down'], bus: 'sfx', volume: 0.7, pitch: 0.05, minGap: 0.1 },
  hurtFall: { files: ['hurt-fall'], bus: 'sfx', volume: 0.75, pitch: 0.05, minGap: 0.2 },
  // 車（systems/vehicleFx.js）: ドア → セル → エンジン、ギア、後退ブザー、ブレーキ、衝突
  carDoorOpen: { files: ['sn-car-door-open'], bus: 'sfx', volume: 0.5, pitch: 0.04 },
  engineStart: { files: ['car-engine-start'], bus: 'sfx', volume: 0.6 },
  carGear: { files: ['sn-car-gear'], bus: 'sfx', volume: 0.45, pitch: 0.05, minGap: 0.4 },
  reverseBeep: { files: ['reverse-beep'], bus: 'sfx', volume: 0.32 },
  carSkid: { files: ['sn-car-skid'], bus: 'sfx', volume: 0.45, pitch: 0.05, minGap: 1 },
  carBrake: { files: ['sn-car-brake'], bus: 'sfx', volume: 0.4, pitch: 0.06, minGap: 0.8 },
  carBump: { files: ['car-bump'], bus: 'sfx', volume: 0.6, pitch: 0.06, minGap: 0.4 },
  // 列車・電力
  trainStart: { files: ['train-start'], bus: 'sfx', volume: 0.45 },
  trainSteam: { files: ['train-steam'], bus: 'sfx', volume: 0.4 },
  powerDown: { files: ['sn-power-down'], bus: 'sfx', volume: 0.5, minGap: 2 },
  powerUp: { files: ['sn-power-up'], bus: 'sfx', volume: 0.4, minGap: 2 },
  // チェーンソー（追加分）: 木を切り倒す瞬間、止めたときの回転が落ちる音
  chainsawBite: { files: ['chainsaw-bite'], bus: 'sfx', volume: 0.45, pitch: 0.04, minGap: 0.5 },
  chainsawStop: { files: ['chainsaw-stop'], bus: 'sfx', volume: 0.4, minGap: 0.3 },
  // ループ（機械・車両）。loopPad: ファイルの前後に付けた「つなぎ」の秒数（MP3の前後の無音で途切れないように）
  machine: { files: ['machine-loop'], bus: 'machine', volume: 0.35, loop: true, loopPad: 0.1 },
  truck: { files: ['sn-loop-truck'], bus: 'machine', volume: 0.45, loop: true, loopPad: 0.1 },
  carIdle: { files: ['car-idle-loop'], bus: 'machine', volume: 0.45, loop: true, loopPad: 0.1 },
  carDrive: { files: ['truck-loop'], bus: 'machine', volume: 0.5, loop: true, loopPad: 0.1 },
  train: { files: ['train-loop'], bus: 'machine', volume: 0.5, loop: true, loopPad: 0.1 },
  production: { files: ['sn-loop-production'], bus: 'machine', volume: 0.5, loop: true, loopPad: 0.1 },
  miner: { files: ['loop-miner'], bus: 'machine', volume: 0.45, loop: true, loopPad: 0.1 },
  generator: { files: ['sn-loop-generator'], bus: 'machine', volume: 0.45, loop: true, loopPad: 0.1 },
  fluid: { files: ['loop-fluid'], bus: 'machine', volume: 0.4, loop: true, loopPad: 0.1 },
  belt: { files: ['loop-belt'], bus: 'machine', volume: 0.35, loop: true, loopPad: 0.1 },
  // 2026-12-09 Sonniss #GameAudioGDC 2026 から追加した音（README「効果音のクレジット」）
  hubAlarm: { files: ['sn-hub-alarm'], bus: 'ui', volume: 0.45, minGap: 2 },
  boomLiftoff: { files: ['sn-boom-liftoff'], bus: 'sfx', volume: 0.7 },
  warn: { files: ['sn-ui-warn'], bus: 'ui', volume: 0.35, minGap: 0.3 },
  marker: { files: ['sn-ui-marker'], bus: 'ui', volume: 0.35, minGap: 0.3 },
  taskDone: { files: ['sn-task-done'], bus: 'ui', volume: 0.5, minGap: 1 },
  hubReady: { files: ['sn-hub-ready'], bus: 'ui', volume: 0.45, minGap: 1 },
  celebrate: { files: ['sn-celebrate'], bus: 'ui', volume: 0.5, minGap: 2 },
  welcome: { files: ['sn-welcome'], bus: 'ui', volume: 0.45, minGap: 2 },
  shopBuy: { files: ['sn-shop-buy'], bus: 'ui', volume: 0.45, minGap: 0.2 },
  tickets: { files: ['sn-tickets'], bus: 'ui', volume: 0.45, minGap: 0.5 },
  glitch: { files: ['sn-glitch'], bus: 'ui', volume: 0.35, minGap: 2 },
  doorOpen: { files: ['sn-door-open'], bus: 'sfx', volume: 0.55, pitch: 0.05, minGap: 0.2 },
  doorClose: { files: ['sn-door-close'], bus: 'sfx', volume: 0.55, pitch: 0.05, minGap: 0.2 },
  containerOpen: { files: ['sn-container-open'], bus: 'sfx', volume: 0.45, pitch: 0.05, minGap: 0.3 },
  toggle: { files: ['sn-switch'], bus: 'sfx', volume: 0.55, pitch: 0.05, minGap: 0.1 },
  wireConnect: { files: ['sn-wire'], bus: 'sfx', volume: 0.35, pitch: 0.1, minGap: 0.1 },
  crane: { files: ['sn-crane'], bus: 'sfx', volume: 0.45 },
  carKey: { files: ['sn-car-key'], bus: 'sfx', volume: 0.5 },
  trainPass: { files: ['sn-train-pass'], bus: 'sfx', volume: 0.6, minGap: 6 },
  truckPass: { files: ['sn-truck-pass'], bus: 'sfx', volume: 0.5, minGap: 4 },
  arrowHit: { files: ['sn-arrow-hit'], bus: 'sfx', volume: 0.5, pitch: 0.08, minGap: 0.1 },
  whip: { files: ['sn-whip'], bus: 'sfx', volume: 0.45, pitch: 0.08, minGap: 0.2 },
  strap: { files: ['sn-strap'], bus: 'sfx', volume: 0.5, pitch: 0.06, minGap: 0.2 },
  attach: { files: ['sn-attach'], bus: 'sfx', volume: 0.5, minGap: 0.3 },
  waterDrop: { files: ['sn-water-drop'], bus: 'sfx', volume: 0.45, pitch: 0.08, minGap: 0.3 },
  waterDeep: { files: ['sn-water-deep'], bus: 'sfx', volume: 0.5, pitch: 0.05, minGap: 1 },
  fire: { files: ['sn-loop-fire'], bus: 'machine', volume: 0.45, loop: true, loopPad: 0.1 },
  electric: { files: ['sn-loop-electric'], bus: 'machine', volume: 0.3, loop: true, loopPad: 0.1 },
  // 1.0.0 段階7c: 山岳の風・沖の波（BGMの代わりに鳴る環境音。systems/bgm.js）
  wind: { files: ['sn-loop-wind'], bus: 'ambient', volume: 0.55, loop: true, loopPad: 0.1, fade: 1.2 },
  waves: { files: ['loop-waves'], bus: 'ambient', volume: 0.55, loop: true, loopPad: 0.1, fade: 1.2 },
  // バイオーム別の環境音（2.52.0。どこで鳴らすかは systems/bgm.js）。音の大きさは全部同じにそろえてある
  birds: { files: ['loop-birds'], bus: 'ambient', volume: 0.45, loop: true, loopPad: 0.1, fade: 1.2 },
  insects: { files: ['loop-insects'], bus: 'ambient', volume: 0.45, loop: true, loopPad: 0.1, fade: 1.2 },
  springBirds: { files: ['loop-spring-birds'], bus: 'ambient', volume: 0.45, loop: true, loopPad: 0.1, fade: 1.2 },
  owl: { files: ['loop-owl'], bus: 'ambient', volume: 0.45, loop: true, loopPad: 0.1, fade: 1.2 },
  grass: { files: ['loop-grass'], bus: 'ambient', volume: 0.45, loop: true, loopPad: 0.1, fade: 1.2 },
  pond: { files: ['loop-pond'], bus: 'ambient', volume: 0.45, loop: true, loopPad: 0.1, fade: 1.2 },
  frogs: { files: ['loop-frogs'], bus: 'ambient', volume: 0.45, loop: true, loopPad: 0.1, fade: 1.2 },
  seagull: { files: ['loop-seagull'], bus: 'ambient', volume: 0.45, loop: true, loopPad: 0.1, fade: 1.2 },
  calmSea: { files: ['loop-calm-sea'], bus: 'ambient', volume: 0.45, loop: true, loopPad: 0.1, fade: 1.2 },
  desertWind: { files: ['loop-desert-wind'], bus: 'ambient', volume: 0.45, loop: true, loopPad: 0.1, fade: 1.2 },
};

const DEFAULTS = { master: 0.8, music: 0.5, sfx: 0.9, ui: 0.8, machine: 0.6, ambient: 0.6, muted: false, mutedBuses: {} };
const BUS_IDS = ['music', 'sfx', 'ui', 'machine', 'ambient'];

export const AUDIO_BUSES = [
  { id: 'master', label: '全体' },
  { id: 'music', label: 'BGM' },
  { id: 'sfx', label: '効果音' },
  { id: 'ui', label: 'UI' },
  { id: 'machine', label: '機械' },
  { id: 'ambient', label: '環境音' },
];

export class AudioSystem {
  constructor(basePath = 'sounds/') {
    this.basePath = basePath;
    this.settings = { ...DEFAULTS, ...this.readSettings() };
    this.ctx = null;
    this.buses = {};
    /** ファイル名 → AudioBuffer（読み込み中は Promise） */
    this.buffers = new Map();
    this.lastPlayed = new Map();
    /** ループ名 → { source, gain, target } */
    this.loops = new Map();
    /** 聞いている位置と、画面の右方向（左右の振り分けに使う） */
    this.listener = { x: 0, z: 0, rightX: 1, rightZ: 0 };
    this.unlock = this.unlock.bind(this);
    for (const type of ['pointerdown', 'keydown', 'touchend', 'click']) window.addEventListener(type, this.unlock, { capture: true, passive: true });
    // タブを裏に回したら止める（スマホの電池のため）。戻ったら再開
    document.addEventListener('visibilitychange', () => {
      if (!this.ctx) return;
      if (document.hidden) this.ctx.suspend().catch(() => {});
      else this.ctx.resume().catch(() => {});
    });
  }

  readSettings() {
    try {
      const saved = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? '{}') ?? {};
      // 機械と環境音が1つだったころの保存: 音量とミュートを機械にも引き継ぐ
      if (saved.machine === undefined && saved.ambient !== undefined) {
        saved.machine = saved.ambient;
        if (saved.mutedBuses?.ambient) saved.mutedBuses = { ...saved.mutedBuses, machine: true };
      }
      return saved;
    } catch {
      return {};
    }
  }

  saveSettings() {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(this.settings));
    } catch {
      /* 保存できない環境（プライベートウィンドウなど）では、この回だけの設定になる */
    }
  }

  /**
   * 音の部品（AudioContext）を作り、よく使う音を読み始める。操作の前に呼んでもよい（そのときは止まった状態で作られ、unlock で動き出す）
   * @returns {boolean} 作れたか
   */
  ensureContext() {
    if (this.ctx) return true;
    const Ctx = window.AudioContext ?? window.webkitAudioContext;
    if (!Ctx) return false;
    // iPhone: マナーモード（消音スイッチ）でも鳴るようにする（iOS 17 以降。2026-12-17 起動時に音が出ない端末の対策）
    try {
      if (navigator.audioSession) navigator.audioSession.type = 'playback';
    } catch {
      /* 対応していない */
    }
    try {
      this.ctx = new Ctx();
    } catch {
      return false;
    }
    const master = this.ctx.createGain();
    master.connect(this.ctx.destination);
    this.buses.master = master;
    for (const id of BUS_IDS) {
      const gain = this.ctx.createGain();
      gain.connect(master);
      this.buses[id] = gain;
    }
    this.applyVolumes();
    // よく使う短い音は先に読んでおく（初回の遅れを減らす）
    // ループ音は鳴らすときに読む（スマホのメモリを使いすぎないように）
    for (const sound of Object.values(SOUNDS)) if (!sound.loop || sound.fromStart) for (const file of sound.files) this.load(file);
    return true;
  }

  /** 最初の操作で音の準備をする（ブラウザの自動再生の決まりのため）。クリック・タップ・キーの中で呼ばれる */
  unlock() {
    if (!this.ensureContext()) return;
    this.unlocked = true;
    // 起動の音がまだ鳴っていなければ、この操作の中で鳴らす（操作の中で実際に音を鳴らさないと音が出ない端末がある）
    this.tryStartupSound();
    if (this.ctx.state !== 'running') {
      this.ctx.resume().catch(() => {});
      // 古い iOS Safari は、操作の中で何か1つ鳴らさないと音が出ないことがある（無音を一瞬だけ鳴らす）
      try {
        const silent = this.ctx.createBufferSource();
        silent.buffer = this.ctx.createBuffer(1, 1, 22050);
        silent.connect(this.ctx.destination);
        silent.start(0);
      } catch {
        /* 鳴らせなくても続ける */
      }
    }
  }

  /**
   * 起動の音（タイトルが出た瞬間に1回だけ。2026-12-17 ユーザー「起動時に一回効果音ならそう。そうしないと音が出ないデバイスがある」）
   * - 自動再生が許されている端末では、その場で鳴る
   * - 許されていない端末（多くのスマホ・初めて開いたブラウザ）では、最初のタップ・クリック・キーの中で鳴らす
   * - HTML の audio 要素で鳴らす: Web Audio より自動再生の扱いがゆるく、iPhone ではこれを1回鳴らすと
   *   マナーモードでも Web Audio の音が出るようになる
   * @param {string} name SOUNDS の名前
   */
  playStartup(name) {
    if (this.startup || !SOUNDS[name]) return;
    this.startup = { name, done: false, element: null };
    this.ensureContext(); // 止まった状態で作って、よく使う音を先に読んでおく（最初のクリック音が抜けないように）
    this.tryStartupSound();
  }

  tryStartupSound() {
    const startup = this.startup;
    if (!startup || startup.done) return;
    const sound = SOUNDS[startup.name];
    const s = this.settings;
    const volume = s.muted || s.mutedBuses?.[sound.bus] ? 0 : sound.volume * (s.master ?? 1) * (s[sound.bus] ?? DEFAULTS[sound.bus] ?? 1);
    if (volume <= 0.001) {
      startup.done = true; // ミュート中は鳴らさない
      return;
    }
    if (!startup.element) {
      try {
        const file = sound.files[0];
        startup.element = new Audio(`${this.basePath}${file}${file.includes('.') ? '' : '.mp3'}`);
        startup.element.preload = 'auto';
        startup.element.setAttribute('playsinline', '');
      } catch {
        startup.done = true;
        return;
      }
    }
    const element = startup.element;
    element.volume = Math.min(1, volume);
    if (!element.paused) return; // もう鳴っている
    let result;
    try {
      result = element.play();
    } catch {
      return; // 次の操作でもう一度
    }
    if (result?.then) result.then(() => { startup.done = true; }, () => { /* 自動再生が止められた: 最初の操作でもう一度 */ });
    else startup.done = true;
  }

  /** 今すぐ音を出してよいか。操作のあとでまだ動き出していない（resume の途中）ときも鳴らす（最初のクリック音が抜けないように） */
  canPlay() {
    const ctx = this.ctx;
    if (!ctx || ctx.state === 'closed') return false;
    if (ctx.state === 'running') return true;
    if (!this.unlocked || document.hidden) return false;
    ctx.resume().catch(() => {});
    return true;
  }

  /** 一時停止（#734）の間、ゲームの中の音（効果音・機械・環境）を消す。画面の操作の音と曲は残す */
  setWorldPaused(paused) {
    this.worldPaused = paused;
    this.applyVolumes();
  }

  applyVolumes() {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const s = this.settings;
    this.buses.master.gain.setTargetAtTime(s.muted ? 0 : s.master, now, 0.03);
    for (const id of BUS_IDS) this.buses[id].gain.setTargetAtTime(s.mutedBuses?.[id] || (this.worldPaused && id !== 'ui' && id !== 'music') ? 0 : s[id] ?? DEFAULTS[id], now, 0.03);
  }

  /** 項目ごとのミュート（2026-12-14 ユーザー）。'master' は全体のミュート（settings.muted）と同じ */
  isBusMuted(bus) {
    return bus === 'master' ? Boolean(this.settings.muted) : Boolean(this.settings.mutedBuses?.[bus]);
  }

  setBusMuted(bus, muted) {
    if (bus === 'master') {
      this.setMuted(muted);
      return;
    }
    this.settings.mutedBuses = { ...(this.settings.mutedBuses ?? {}), [bus]: Boolean(muted) };
    this.applyVolumes();
    this.saveSettings();
  }

  setVolume(bus, value) {
    this.settings[bus] = Math.max(0, Math.min(1, value));
    this.applyVolumes();
    this.saveSettings();
  }

  setMuted(muted) {
    this.settings.muted = Boolean(muted);
    this.applyVolumes();
    this.saveSettings();
  }

  toggleMute() {
    this.setMuted(!this.settings.muted);
    return this.settings.muted;
  }

  load(file) {
    if (this.buffers.has(file)) return this.buffers.get(file);
    const promise = fetch(/^(blob|data):/.test(file) ? file : `${this.basePath}${file}${file.includes('.') ? '' : '.mp3'}`)
      .then((response) => {
        if (!response.ok) throw new Error(`${file}: ${response.status}`);
        return response.arrayBuffer();
      })
      .then((data) => new Promise((resolve, reject) => this.ctx.decodeAudioData(data, resolve, reject)))
      .then((buffer) => {
        this.buffers.set(file, buffer);
        return buffer;
      })
      .catch((error) => {
        console.warn('効果音を読み込めませんでした', error);
        this.buffers.set(file, null);
        return null;
      });
    this.buffers.set(file, promise);
    return promise;
  }

  /**
   * 音を足す（銃ごとの発砲音・操作音など、表に無い音を後から登録する）。同じ名前は上書き
   * @param {string} name
   * @param {{ files: string[], bus?: string, volume?: number, pitch?: number, minGap?: number }} sound
   */
  define(name, sound) {
    SOUNDS[name] = { bus: 'sfx', volume: 0.6, ...sound };
    if (this.ctx) for (const file of SOUNDS[name].files) this.load(file);
  }

  has(name) {
    return Boolean(SOUNDS[name]);
  }

  /** 読み込み済みならその場で返す（まだなら null） */
  ready(file) {
    const buffer = this.buffers.get(file);
    return buffer instanceof AudioBuffer ? buffer : null;
  }

  /** names のどれかが、いまから seconds 秒以内に鳴ったか */
  playedWithin(names, seconds) {
    const now = this.ctx?.currentTime;
    return now !== undefined && names.some((name) => now - (this.lastPlayed.get(name) ?? -Infinity) < seconds);
  }

  /**
   * 音を1回鳴らす
   * @param {string} name SOUNDS の名前
   * @param {{ volume?: number, rate?: number, at?: {x:number,z:number}, bus?: string }} options at を渡すとプレイヤーからの距離で小さくなる。bus を渡すとその系統の音量で鳴らす（音量の確認音）
   */
  play(name, options = {}) {
    const sound = SOUNDS[name];
    if (!sound || !this.canPlay() || this.settings.muted) return;
    const now = this.ctx.currentTime;
    const gap = sound.minGap ?? 0.03;
    if (now - (this.lastPlayed.get(name) ?? -Infinity) < gap) return;
    let volume = sound.volume * (options.volume ?? 1);
    if (options.at) {
      volume *= this.falloff(options.at, options.range ?? 26);
      if (volume < 0.02) return;
    }
    const file = sound.files[Math.floor(Math.random() * sound.files.length)];
    const buffer = this.ready(file);
    if (!buffer) {
      this.load(file);
      return;
    }
    this.lastPlayed.set(name, now);
    const source = this.ctx.createBufferSource();
    source.buffer = buffer;
    const spread = sound.pitch ?? 0;
    source.playbackRate.value = (options.rate ?? 1) * (1 + (Math.random() * 2 - 1) * spread);
    const gain = this.ctx.createGain();
    gain.gain.value = volume * (1 - Math.random() * 0.12);
    source.connect(gain);
    const panner = options.at ? this.makePanner(this.panOf(options.at)) : null;
    const bus = this.buses[options.bus ?? sound.bus];
    if (panner) gain.connect(panner).connect(bus);
    else gain.connect(bus);
    source.start();
    return { source, gain };
  }

  /** play() で鳴らした音を、途中でなめらかに止める */
  fadeOut(playing, seconds = 0.12) {
    if (!playing) return;
    const now = this.ctx.currentTime;
    playing.gain.gain.setTargetAtTime(0, now, seconds / 3);
    playing.source.stop(now + seconds * 2);
  }

  /** 左右の振り分け（-1 = 左、1 = 右）。StereoPanner がない古いブラウザでは使わない */
  makePanner(pan) {
    if (!this.ctx.createStereoPanner) return null;
    const panner = this.ctx.createStereoPanner();
    panner.pan.value = Math.max(-1, Math.min(1, pan));
    return panner;
  }

  /** 音の出どころが画面のどちら側か（-1〜1）。すぐ近くの音はほぼ真ん中 */
  panOf(at) {
    const dx = at.x - this.listener.x;
    const dz = at.z - this.listener.z;
    const distance = Math.hypot(dx, dz);
    if (distance < 0.5) return 0;
    const side = (dx * this.listener.rightX + dz * this.listener.rightZ) / distance;
    return side * Math.min(1, distance / 6) * 0.8;
  }

  /** プレイヤーからの距離による音の小ささ（近いほど1） */
  falloff(at, range) {
    const distance = Math.hypot(at.x - this.listener.x, at.z - this.listener.z);
    const t = Math.max(0, 1 - distance / range);
    return t * t;
  }

  /**
   * ループ音の大きさを目標値へなめらかに寄せる（0 で止まる）
   * @param {number} pan 左右の振り分け（-1〜1）
   */
  setLoop(name, level, rate = 1, pan = 0) {
    const sound = SOUNDS[name];
    if (!sound || !this.canPlay()) return;
    let loop = this.loops.get(name);
    if (!loop && level > 0.01) {
      const buffer = this.ready(sound.files[0]);
      if (!buffer) {
        this.load(sound.files[0]);
        return;
      }
      const source = this.ctx.createBufferSource();
      source.buffer = buffer;
      source.loop = true;
      const pad = sound.loopPad ?? 0;
      if (pad > 0 && buffer.duration > pad * 4) {
        source.loopStart = pad;
        source.loopEnd = buffer.duration - pad;
      }
      const gain = this.ctx.createGain();
      gain.gain.value = 0;
      const panner = this.makePanner(pan);
      source.connect(gain);
      if (panner) gain.connect(panner).connect(this.buses[sound.bus]);
      else gain.connect(this.buses[sound.bus]);
      // 毎回ちがう場所から鳴らし始めて、同じ始まり方にならないようにする
      const start = sound.fromStart ? pad : pad + Math.random() * Math.max(0.01, buffer.duration - pad * 2);
      source.start(0, start);
      loop = { source, gain, panner, level: 0 };
      this.loops.set(name, loop);
    }
    if (!loop) return;
    const now = this.ctx.currentTime;
    loop.gain.gain.setTargetAtTime(Math.max(0, level) * sound.volume, now, sound.fade ?? 0.25);
    loop.source.playbackRate.setTargetAtTime(rate, now, 0.3);
    loop.panner?.pan.setTargetAtTime(Math.max(-1, Math.min(1, pan)), now, 0.3);
    loop.level = level;
    if (level <= 0.01) {
      // 十分小さくなったら止める
      if (!loop.stopTimer) {
        loop.stopTimer = setTimeout(() => {
          loop.stopTimer = null;
          if (this.loops.get(name) === loop && loop.level <= 0.01) {
            try {
              loop.source.stop();
            } catch {
              /* すでに止まっている */
            }
            loop.source.disconnect();
            this.loops.delete(name);
          }
        }, 1500);
      }
    } else if (loop.stopTimer) {
      clearTimeout(loop.stopTimer);
      loop.stopTimer = null;
    }
  }
}
