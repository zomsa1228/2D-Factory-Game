/**
 * gameSettings.js
 * オプション画面の設定（2026-12-03 ユーザー指示: 操作ボタン変更・カメラ感度など）。
 * キーボードとコントローラーのボタン割り当て、カメラ感度・反転、負荷表示をブラウザに保存する。
 * localStorage が使えないときは保存せずに動く（その回だけ有効）。
 * 音量は audio.js が別に保存している。
 */

import { isTextScale, isUiScale } from '../ui/viewScale.js';

const STORAGE_KEY = 'factory-proto.settings.v1';
/** キーボードの初期割り当ての版。上がったら保存済みのキー割り当てを初期値に戻す（2026-12-03 ユーザー指示で Q 建築 / E 乗り降り / R リロードに変更） */
const KEYS_VERSION = 2;
const PAD_VERSION = 3; // 2: 調べる A・攻撃/使う RT・ジャンプ X・リロード R3（2026-12-05）。3: ジャンプ A・調べる/リロード X・ダッシュ/スライディング L3・一番近い物 B・殴る R3（2026-12-25）

/** キーボードで変えられる操作（Esc は「戻る・オプション」、1〜9 はホットバーに固定） */
export const KEY_ACTIONS = [
  { id: 'moveUp', label: '前へ移動', group: '移動' },
  { id: 'moveDown', label: '後ろへ移動', group: '移動' },
  { id: 'moveLeft', label: '左へ移動', group: '移動' },
  { id: 'moveRight', label: '右へ移動', group: '移動' },
  { id: 'dash', label: 'ダッシュ', group: '移動' },
  { id: 'jump', label: 'ジャンプ（運転中は強ブレーキ）', group: '移動' },
  { id: 'slide', label: 'スライディング・しゃがむ（建築中はベルトのカーブ）', group: '移動' },
  { id: 'interact', label: '調べる・採掘・実行（家畜に餌・扉の開け閉めも）', group: '行動' },
  { id: 'vehicle', label: '乗り降り', group: '行動' },
  { id: 'sonar', label: 'ソナー（探す資源を選んで調査）', group: '行動' },
  { id: 'reload', label: 'リロード（銃）', group: '行動' },
  { id: 'fireMode', label: '射撃モードの切り替え（単発・バースト・連射）', group: '行動' },
  { id: 'melee', label: '銃で殴る・銃剣で突く（銃剣付きは長押しで突撃）', group: '行動' },
  { id: 'view', label: '一人称視点 ⇔ 三人称視点', group: 'カメラ' },
  { id: 'inventory', label: '持ち物', group: '行動' },
  { id: 'targetLeft', label: '調べる対象（↓）を左の隣へ（マウスは合わせる・クリックでも選べる）', group: '行動' },
  { id: 'targetRight', label: '調べる対象（↓）を右の隣へ', group: '行動' },
  { id: 'build', label: '建築モード', group: '行動' },
  { id: 'map', label: 'マップ', group: '行動' },
  { id: 'zoomIn', label: 'カメラを近づける', group: 'カメラ' },
  { id: 'zoomOut', label: 'カメラを遠ざける', group: 'カメラ' },
  { id: 'rotate', label: '回転', group: '建築' },
  { id: 'remove', label: '撤去モード', group: '建築' },
  { id: 'levelUp', label: '高さを上げる', group: '建築' },
  { id: 'levelDown', label: '高さを下げる', group: '建築' },
  { id: 'liftMode', label: '上下の方式（階段/垂直）', group: '建築' },
  { id: 'pause', label: '一時停止（もう一度押すと再開）', group: 'その他' },
  { id: 'perf', label: '負荷表示', group: 'その他' },
];

export const DEFAULT_KEYS = {
  moveUp: ['KeyW', 'ArrowUp'],
  moveDown: ['KeyS', 'ArrowDown'],
  moveLeft: ['KeyA', 'ArrowLeft'],
  moveRight: ['KeyD', 'ArrowRight'],
  dash: ['ShiftLeft', 'ShiftRight'],
  jump: ['Space'],
  slide: ['KeyC', 'ControlLeft'],
  interact: ['KeyF'],
  vehicle: ['KeyE'],
  // ソナーはアイテムではなく、いつでも使える常備機能（2026-12-03 ユーザー指示）。V は 2026-12-25 に銃剣へ譲った
  sonar: ['KeyN'],
  // V は建築中の「上下の方式」と同じだが、場面が違うので両方に効く
  melee: ['KeyV'],
  reload: ['KeyR'],
  fireMode: ['KeyB'], // 2026-12-25 ユーザー「構えボタンはキーボードにいらない」: 構えるのは右クリックだけ
  view: ['KeyH'], // 一人称視点の切り替え（2026-12-10）
  // 調べる対象の左右切り替え（2026-12-05 ユーザー: パッドと同じ左右を全端末に）。X は建築中の撤去と同じだが場面が違う
  targetLeft: ['KeyZ'],
  targetRight: ['KeyX'],
  build: ['KeyQ'],
  map: ['KeyM'],
  // カメラの 90° 回転はキーに割り当てない（画面右上のボタンだけ。2026-12-03 ユーザー指示）
  rotate: ['KeyR'],
  remove: ['KeyX'],
  levelUp: ['KeyT', 'PageUp'],
  levelDown: ['KeyG', 'PageDown'],
  liftMode: ['KeyV'],
  inventory: ['Tab'],
  zoomIn: ['Equal', 'NumpadAdd'],
  zoomOut: ['Minus', 'NumpadSubtract'],
  pause: ['KeyP'],
  perf: ['F3'],
};

/** 変えられないキー（Esc: 戻る・オプション / 1〜9: ホットバー） */
export const FIXED_KEYS = { cancel: ['Escape'] };
export function isReservedKey(code) {
  return code === 'Escape' || /^Digit[0-9]$/.test(code);
}

/** コントローラーで変えられる操作（探索中）。建築・画面の操作とメニュー（≡）は固定 */
export const PAD_ACTIONS = [
  { id: 'jump', label: 'ジャンプ' },
  { id: 'interact', label: '調べる・採掘・乗る' },
  { id: 'reload', label: 'リロード（銃）' },
  { id: 'melee', label: '銃で殴る・銃剣で突く（銃剣付きは長押しで突撃）' },
  { id: 'build', label: '建築モード' },
  { id: 'dash', label: 'ダッシュ（ダッシュ中にもう一度でスライディング・止まって長押しでしゃがむ）' },
  { id: 'targetNearest', label: '一番近い物を選ぶ（調べる対象）' },
  { id: 'attack', label: '攻撃・使う（ホットバーで選んでいる物で変わる。武器=攻撃、食べ物=食べる、種=蒔く）' },
  { id: 'inventory', label: '持ち物' },
  { id: 'hotbarPrev', label: 'ホットバー 前' },
  { id: 'hotbarNext', label: 'ホットバー 次' },
];

/** ボタン名（padGlyphs の名前と同じ） → standard 配置のボタン番号は gamepad.js の PAD */
export const DEFAULT_PAD = {
  // 2026-12-05 ユーザー「コントローラー 調べる A、攻撃/使う RT」: ジャンプは X、リロードは右スティック押し込みへ
  // 2026-12-25 ユーザー決定: ジャンプは A、調べるは X。銃を持っている間の X は短押しでリロード・長押しで調べる
  jump: ['A'],
  targetNearest: ['B'],
  interact: ['X'],
  reload: ['X'],
  melee: ['R3'],
  build: ['Y'],
  dash: ['L3', 'LT'], // LT は、銃・弓を持っている間は構える（ソナーは十字↓で固定。2026-12-25 ユーザー決定）
  attack: ['RT'],
  inventory: ['VIEW'],
  hotbarPrev: ['LB'],
  hotbarNext: ['RB'],
};
/** 割り当てに使えるボタン（十字キー・メニューは固定） */
export const PAD_BINDABLE = ['A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT', 'L3', 'R3', 'VIEW'];

const SHOW_PERF_VERSION = 1;

/** 一人称の視野角（横、度）の範囲。最大 120 は 2026-12-24 ユーザー指定 */
export const FP_FOV_RANGE = { min: 60, max: 120 };

/** カメラの傾き（%）。0=足元が画面の真ん中、100=いちばん下寄りに映して前を広く見せる */
export const CAMERA_TILT_RANGE = { min: 0, max: 100 };

const DEFAULTS = {
  cameraSensitivity: 1, // マウス
  padCameraSensitivity: 1, // コントローラーの右スティック
  touchCameraSensitivity: 1, // タッチのドラッグ（2.122.2 まではマウスと共通）
  invertX: false,
  invertY: false,
  // 2026-12-04 ユーザー「車に乗ってる時はカメラ追従してくれた方が楽」: 運転中はカメラが車の後ろへ回る
  driveCameraFollow: true,
  // 2026-12-17 ユーザー「F3のやつ最初から表示は違うのでデフォルトはオフに」: 負荷表示（FPS など）は既定で出さない
  showPerf: false,
  // 描画（2026-12-04 ユーザー指示）。オンかつ 240 は従来どおり＝画面のリフレッシュレートに合わせる
  vsync: true,
  fpsLimit: 240, // 60 / 120 / 240（frameScheduler.FPS_LIMITS）
  firstPersonView: false, // 普段の視点を一人称にする（2026-12-10。H キー・目のボタンで切り替え）
  cameraTilt: 50, // カメラの傾き（2027-01-01 ユーザー「近寄ってない時でも」。仕様 #841。「近いときのカメラの高さ」はこれにまとめた）
  fpFov: 72, // 一人称の視野角（横、度。2026-12-24 ユーザー「設定でFPS視点時の視野角を変更できるように」）
  fpMotion: 100, // 一人称のダッシュ・スライディングの揺れ・傾き・視野の広がり（%、0 で止める。2026-12-25 ユーザー「酔わない範囲で」）
  factoryEar: 50, // 三人称で工場の音を聞く位置（%。0 = 主人公、100 = カメラ。2026-12-30 ユーザー「三人称の位置はオプションで変更可能デフォは真ん中」。仕様 #771）
  compactPortrait: true, // スマホ縦画面はコンパクトUI（2026-12-10。src/ui/portraitCompact.js）
  // 整理ボタンの並べ方（2026-12-15 ユーザー: 種類順と名前順の両方を実装し設定で切り替え）。'kind' / 'name'
  sortMode: 'kind',
  // UIの大きさ（2026-12-16 ユーザー「アーティファクトで開くとUIがでかい」）: 0 = 自動（ページの拡大を見つけたら縮め戻す）、10〜150 = その % に固定（2026-12-24 ユーザー「最大150％」）。src/ui/viewScale.js
  uiScale: 0,
  // 文字の大きさ（10〜150%。2026-12-24 ユーザー「UIと文字サイズを個別に」＝UIの大きさとは完全に別々）
  textScale: 100,
  // UIの全体範囲（2026-12-14 ユーザー「iPhoneでUIの全体範囲を調整可能に」）: 画面の端からUIを離す量（px）。
  // 端末の安全領域（ノッチ・角の丸み）に足す。applyUiInsets で --safe-* に当てる
  uiInsetTop: 0,
  uiInsetBottom: 0,
  uiInsetLeft: 0,
  uiInsetRight: 0,
};

/** UIの全体範囲（uiInset*）を CSS の --safe-top などに当てる。全UIはこの変数で画面の端から離している */
export function applyUiInsets(settings) {
  const root = document.documentElement;
  for (const [side, key] of [['top', 'uiInsetTop'], ['bottom', 'uiInsetBottom'], ['left', 'uiInsetLeft'], ['right', 'uiInsetRight']]) {
    const extra = Math.max(0, Math.min(120, Number(settings.get(key)) || 0));
    if (extra) root.style.setProperty(`--safe-${side}`, `calc(env(safe-area-inset-${side}, 0px) + ${extra}px)`);
    else root.style.removeProperty(`--safe-${side}`);
  }
}

const KEY_NAMES = {
  Space: 'Space', Tab: 'Tab', Enter: 'Enter', Backspace: 'BackSpace', Escape: 'Esc',
  ShiftLeft: '左Shift', ShiftRight: '右Shift', ControlLeft: '左Ctrl', ControlRight: '右Ctrl', AltLeft: '左Alt', AltRight: '右Alt',
  MetaLeft: '左⌘', MetaRight: '右⌘', CapsLock: 'CapsLock',
  ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→',
  PageUp: 'PageUp', PageDown: 'PageDown', Home: 'Home', End: 'End', Insert: 'Insert', Delete: 'Delete',
  Equal: '+', Minus: '−', NumpadAdd: 'テンキー+', NumpadSubtract: 'テンキー−', NumpadMultiply: 'テンキー*', NumpadDivide: 'テンキー/', NumpadEnter: 'テンキーEnter', NumpadDecimal: 'テンキー.',
  BracketLeft: '[', BracketRight: ']', Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/', Backslash: '\\', Backquote: '`', IntlRo: 'ろ', IntlYen: '¥',
};

/** KeyboardEvent.code を画面に出す名前にする */
export function keyLabel(code) {
  if (!code) return '—';
  if (KEY_NAMES[code]) return KEY_NAMES[code];
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit\d$/.test(code)) return code.slice(5);
  if (/^Numpad\d$/.test(code)) return `テンキー${code.slice(6)}`;
  return code;
}

function readStored() {
  try {
    return JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? '{}') ?? {};
  } catch {
    return {};
  }
}

function cloneBindings(map) {
  return Object.fromEntries(Object.entries(map).map(([key, list]) => [key, [...list]]));
}

/*
 * 同じキー・ボタンを使ってよい組（場面が違うので重ならない）:
 * - 建築中だけの操作と、探索中の操作（例: R = 建築の回転 / 探索のリロード）
 * - パッドの「調べる」と「リロード」（銃を持っている間だけリロードになる）
 */
const BUILD_ONLY = new Set(KEY_ACTIONS.filter((action) => action.group === '建築').map((action) => action.id));
const SHARED_OK = new Set(['reload']);
function canShare(a, b) {
  if (!a || !b) return false;
  if (BUILD_ONLY.has(a) !== BUILD_ONLY.has(b)) return true;
  return (a === 'reload' && b === 'interact') || (a === 'interact' && b === 'reload');
}

export class GameSettings {
  constructor() {
    const stored = readStored();
    stored.touchCameraSensitivity ??= stored.cameraSensitivity; // マウスと共通だった頃に変えた値を、タッチにも引き継ぐ
    this.values = { ...DEFAULTS };
    for (const key of Object.keys(DEFAULTS)) {
      if (typeof stored[key] === typeof DEFAULTS[key]) this.values[key] = stored[key];
    }
    if (![60, 120, 240].includes(this.values.fpsLimit)) this.values.fpsLimit = DEFAULTS.fpsLimit;
    if (!['kind', 'name'].includes(this.values.sortMode)) this.values.sortMode = DEFAULTS.sortMode;
    if (!isUiScale(this.values.uiScale)) this.values.uiScale = DEFAULTS.uiScale;
    if (!isTextScale(this.values.textScale)) this.values.textScale = DEFAULTS.textScale;
    this.values.fpFov = Math.min(FP_FOV_RANGE.max, Math.max(FP_FOV_RANGE.min, this.values.fpFov));
    this.values.cameraTilt = Math.min(CAMERA_TILT_RANGE.max, Math.max(CAMERA_TILT_RANGE.min, this.values.cameraTilt));
    this.values.fpMotion = Math.min(100, Math.max(0, this.values.fpMotion));
    // 負荷表示の既定がオンだった頃の保存（showPerfVersion なし）は、一度だけオフに戻す（2026-12-17）
    if (stored.showPerfVersion !== SHOW_PERF_VERSION) this.values.showPerf = false;
    this.keys = cloneBindings(DEFAULT_KEYS);
    if (stored.keysVersion !== KEYS_VERSION) delete stored.keys; // 初期割り当てが変わったので保存済みを使わない
    for (const [action, list] of Object.entries(stored.keys ?? {})) {
      if (this.keys[action] && Array.isArray(list)) this.keys[action] = list.filter((code) => typeof code === 'string' && !isReservedKey(code)).slice(0, 2);
    }
    this.pad = cloneBindings(DEFAULT_PAD);
    if (stored.padVersion !== PAD_VERSION) delete stored.pad; // 初期割り当てが変わったので保存済みを使わない
    for (const [action, list] of Object.entries(stored.pad ?? {})) {
      if (this.pad[action] && Array.isArray(list)) this.pad[action] = list.filter((name) => PAD_BINDABLE.includes(name)).slice(0, 2);
    }
    // 2026-12-25: ソナーの初期値が V だった頃の保存は、V を銃剣へ譲って N にする（N を別の操作に使っていれば空ける）
    if (stored.keys && !stored.keys.melee && this.keys.sonar.join() === 'KeyV') {
      this.keys.sonar = Object.values(this.keys).some((list) => list.includes('KeyN')) ? [] : ['KeyN'];
    }
    // 後から増えた操作（保存した割り当てに無いもの）は、ほかの操作で使っているキー・ボタンを初期値から外す
    for (const [map, stored_] of [[this.keys, stored.keys], [this.pad, stored.pad]]) {
      if (!stored_) continue;
      for (const action of Object.keys(map)) {
        if (stored_[action] || SHARED_OK.has(action)) continue;
        map[action] = map[action].filter((code) => !Object.entries(map).some(([other, list]) => other !== action && !canShare(action, other) && list.includes(code)));
      }
    }
    this.listeners = [];
  }

  get(key) {
    return this.values[key];
  }

  set(key, value) {
    this.values[key] = value;
    this.changed();
  }

  onChange(listener) {
    this.listeners.push(listener);
  }

  changed() {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...this.values, keys: this.keys, pad: this.pad, keysVersion: KEYS_VERSION, padVersion: PAD_VERSION, showPerfVersion: SHOW_PERF_VERSION }));
    } catch { /* 保存できない環境ではその回だけ */ }
    for (const listener of this.listeners) listener(this);
  }

  /** キーボードの割り当て（固定の Esc を含む）。InputManager が使う */
  keyBindings() {
    return { ...this.keys, ...FIXED_KEYS };
  }

  /** そのキーを使っている別の操作 */
  keyOwner(code, exceptAction = null) {
    return KEY_ACTIONS.find((action) => action.id !== exceptAction && !canShare(action.id, exceptAction) && this.keys[action.id]?.includes(code)) ?? null;
  }

  /**
   * キーを割り当てる。slot は 0（1つ目）か 1（2つ目）。code が null なら外す。
   * 同じキーを使っていた別の操作からは外す（外した操作を返す）。
   */
  setKey(action, slot, code) {
    const list = [...(this.keys[action] ?? [])];
    let moved = null;
    if (code) {
      const owner = this.keyOwner(code, action);
      if (owner) {
        this.keys[owner.id] = this.keys[owner.id].filter((other) => other !== code);
        moved = owner;
      }
      const existing = list.indexOf(code);
      if (existing >= 0) list.splice(existing, 1);
      list[Math.min(slot, list.length)] = code;
    } else if (slot < list.length) list.splice(slot, 1);
    this.keys[action] = list.filter(Boolean).slice(0, 2);
    this.changed();
    return moved;
  }

  padOwner(name, exceptAction = null) {
    return PAD_ACTIONS.find((action) => action.id !== exceptAction && !canShare(action.id, exceptAction) && this.pad[action.id]?.includes(name)) ?? null;
  }

  setPad(action, slot, name) {
    const list = [...(this.pad[action] ?? [])];
    let moved = null;
    if (name) {
      const owner = this.padOwner(name, action);
      if (owner) {
        this.pad[owner.id] = this.pad[owner.id].filter((other) => other !== name);
        moved = owner;
      }
      const existing = list.indexOf(name);
      if (existing >= 0) list.splice(existing, 1);
      list[Math.min(slot, list.length)] = name;
    } else if (slot < list.length) list.splice(slot, 1);
    this.pad[action] = list.filter(Boolean).slice(0, 2);
    this.changed();
    return moved;
  }

  /** その操作の最初のボタン名（表示用。無ければ null） */
  padButton(action) {
    return this.pad[action]?.[0] ?? null;
  }

  keyName(action) {
    return keyLabel(this.keys[action]?.[0]);
  }

  /** その操作に割り当てたキーの名前を全部（変えられない Esc も） */
  keyNames(action) {
    return (this.keys[action] ?? FIXED_KEYS[action] ?? []).map((code) => keyLabel(code));
  }

  resetKeys() {
    this.keys = cloneBindings(DEFAULT_KEYS);
    this.changed();
  }

  resetPad() {
    this.pad = cloneBindings(DEFAULT_PAD);
    this.changed();
  }

  resetUiInsets() {
    for (const key of ['uiInsetTop', 'uiInsetBottom', 'uiInsetLeft', 'uiInsetRight']) this.values[key] = DEFAULTS[key];
    this.changed();
  }

  resetCamera() {
    for (const key of ['cameraSensitivity', 'padCameraSensitivity', 'touchCameraSensitivity', 'invertX', 'invertY', 'driveCameraFollow', 'cameraTilt', 'fpFov', 'fpMotion']) this.values[key] = DEFAULTS[key];
    this.changed();
  }
}
