/**
 * inputGuide.js
 * 説明文・通知の操作の言葉を、今の入力方法（キーボード・マウス / タッチ / コントローラー）と今の割り当てから作る。
 * 仕様 #693・#694・#696・#702〜#704。キー名・ボタン名・「クリック」「タップ」を文に直接書かず、必ずここを通す
 * （新しい案内・チュートリアルも同じ。data/*.json の説明文にも同じ書式を使える）。
 *
 * 書式:
 *   {interact}              操作の名前。キーボードは今のキー、スマホは画面のボタン名、コントローラーは今のボタンになる
 *   {interact+}             割り当てた全部のキー・ボタン（W/↑ のように並べる）
 *   {drag} {place}          決まった言い回し（WORDS）
 *   <kb>…</kb> <touch>…</touch> <pad>…</pad>   その入力方法のときだけ出す文。<kb|pad>…</kb|pad> のように並べてもよい（入れ子は不可）
 *   [A] [LB] [DPAD_LR]      コントローラーのボタンの絵（文字だけの所では名前）
 *
 * 使い分け:
 *   guide('p', 'クラス', 文)  画面に置く文。入力方法・割り当てが変わると自分で書き直る
 *   guideText(文)            通知・title など、その場かぎりの文字列
 * 文字は必ず textContent で入れる（Mod の説明文も通るため、HTML としては扱わない）
 */
import { el } from './dom.js';
import { padGlyph, padButtonFor, keyNamesFor, PAD_WORDS } from './padGlyphs.js';

/** 今の入力方法: 'pad' / 'touch' / 'kb'。body のクラス（gamepad.js・touchControls.js・titleScreen.js が付け外しする）で決まる */
export function inputMode() {
  const classes = document.body.classList;
  if (classes.contains('is-pad')) return 'pad';
  return classes.contains('is-touch') ? 'touch' : 'kb';
}

/**
 * 操作ごとの、スマホの画面のボタン名と、コントローラーのボタン。
 * pad が '@操作名' ならオプションで変えられる割り当て（gameSettings.js の PAD_ACTIONS）、それ以外は固定のボタン（gamepad.js）。組み合わせは [LB] の書式で文にする。
 * key は、キーボードの操作名が違うときだけ書く
 */
const ACTIONS = {
  interact: { touch: '右下の大きいボタン', pad: '@interact' },
  // 乗る = 調べると同じボタン（スマホは「使う」ボタン）、降りる = 専用。キーボードはどちらも「乗り降り」のキー（#693）
  vehicle: { touch: '右下の大きいボタン', pad: '@interact' },
  exitVehicle: { key: 'vehicle', touch: '「降りる」', pad: 'B' },
  handbrake: { key: 'jump', touch: '「ブレーキ」', pad: 'A' },
  jump: { touch: '「ジャンプ」', pad: '@jump' },
  dash: { touch: '「ダッシュ」', pad: '@dash' },
  slide: { touch: '「スライド」', pad: '@dash' },
  reload: { touch: '「リロード」', pad: '@reload' },
  attack: { mouse: '左クリック', touch: '右下の大きいボタン', pad: '@attack' },
  aim: { touch: '「構える」', pad: 'LT' },
  fireMode: { touch: '「モード」', pad: 'DPAD_RIGHT' },
  view: { touch: '「視点」', pad: '[LB]を押しながら[RS]の上下' },
  melee: { touch: '「殴る」「銃剣」', pad: '@melee' },
  sonar: { touch: '「ソナー」', pad: 'DPAD_DOWN' },
  hotbarNext: { touch: '画面の下の枠', pad: '@hotbarNext' },
  inventory: { touch: '「持ち物」', pad: '@inventory' },
  map: { touch: '「マップ」' },
  build: { touch: '「建築」', pad: '@build' },
  options: { key: 'cancel', touch: '右上の歯車', pad: 'MENU' },
  cancel: { touch: '「取消」', pad: 'B' },
  exitBuild: { key: 'build', touch: '「終了」', pad: 'B' },
  rotate: { touch: '「回転」', pad: 'X' },
  remove: { touch: '「撤去」', pad: 'Y' },
  levelUp: { touch: '「高くする」', pad: 'RT' },
  levelDown: { touch: '「低くする」', pad: 'LT' },
  liftMode: { touch: '「上下」', pad: 'L3' },
  curve: { key: 'slide', touch: '「カーブ」', pad: 'R3' },
  targetNearest: { touch: '十字キーの ↑', pad: '@targetNearest' },
  targetLeft: { touch: '十字キーの ←', pad: 'DPAD_LEFT' },
  targetRight: { touch: '十字キーの →', pad: 'DPAD_RIGHT' },
  hotbarPrev: { touch: 'ホットバー', pad: '@hotbarPrev' },
  hotbarNext: { touch: 'ホットバー', pad: '@hotbarNext' },
  zoomIn: { touch: '2本指で開く', pad: '[LB]を押しながら[RS]の上' },
  zoomOut: { touch: '2本指で閉じる', pad: '[LB]を押しながら[RS]の下' },
  moveUp: { touch: 'スティックの上', pad: 'LS' },
  moveDown: { touch: 'スティックの下', pad: 'LS' },
  moveLeft: { touch: 'スティックの左', pad: 'LS' },
  moveRight: { touch: 'スティックの右', pad: 'LS' },
};

/** 決まった言い回し（同じ操作を別の言葉で書かないように） */
const WORDS = {
  drag: { kb: 'ドラッグ', touch: '長押ししてドラッグ', pad: '[A]で選んで移動' },
  // 建築で場所を決める（スマホは場所を選んでから決定ボタン、コントローラーは照準）
  place: { kb: 'クリックで', touch: 'タップ→決定ボタンで', pad: '照準を合わせて[A]で' },
};

function expandAction(name, all, mode) {
  const action = ACTIONS[name];
  if (!action) return null;
  if (mode === 'touch') return action.touch;
  if (mode === 'pad') {
    const button = action.pad?.startsWith('@') ? padButtonFor(action.pad.slice(1)) : action.pad;
    if (button?.includes('[')) return button; // いくつかのボタンの組み合わせ
    return button ? `[${button}]` : '（ボタン未設定）';
  }
  if (action.mouse) return action.mouse;
  const names = keyNamesFor(action.key ?? name);
  if (!names.length) return '（キー未設定）';
  return all ? names.join('/') : names[0];
}

/** 書式を今の入力方法の文にする。ボタンの絵は [A] の形で残る */
function expand(text, mode) {
  return String(text ?? '')
    .replace(/<((?:kb|touch|pad)(?:\|(?:kb|touch|pad))*)>([\s\S]*?)<\/\1>/g, (_, modes, body) => (modes.split('|').includes(mode) ? body : ''))
    .replace(/\{([A-Za-z]+)(\+?)\}/g, (whole, name, all) => WORDS[name]?.[mode] ?? expandAction(name, Boolean(all), mode) ?? whole);
}

const PAD_TOKEN = /\[([A-Z0-9_]+)\]/;
// キーの名前にも [ ] がある（BracketLeft など）ので、絵にするのは知っているボタン名だけ
const isPadName = (name) => Object.hasOwn(PAD_WORDS, name);

/** 今の入力方法の文字列（通知・title 用。ボタンは名前で書く） */
export function guideText(text, mode = inputMode()) {
  return expand(text, mode).replace(new RegExp(PAD_TOKEN, 'g'), (whole, name) => (isPadName(name) ? `${PAD_WORDS[name]}` : whole));
}

function fill(node) {
  const parts = expand(node.guideText, inputMode()).split(PAD_TOKEN);
  node.replaceChildren(...parts.map((part, index) => (index % 2 ? (isPadName(part) ? padGlyph(part) : `[${part}]`) : part)).filter((part) => part !== ''));
}

/** 画面に置く案内文。入力方法・割り当てが変わったら refreshGuides が書き直す */
export function guide(tag, className, text, attrs = {}) {
  const node = el(tag, { ...attrs, ...(className ? { class: className } : {}) });
  node.dataset.guide = '';
  setGuide(node, text);
  return node;
}

/** 案内文を差し替える（同じ文なら作り直さない） */
export function setGuide(node, text) {
  if (node.guideText === text) return;
  node.guideText = text;
  node.dataset.guide = '';
  fill(node);
}

/** 画面に出ている案内文を全部、今の入力方法・割り当てで書き直す */
export function refreshGuides(root = document) {
  for (const node of root.querySelectorAll('[data-guide]')) if (node.guideText !== undefined) fill(node);
}

const listeners = new Set();
let watching = false;
let lastMode = null;

/** 入力方法が変わったときに呼ぶ関数を登録する（案内文はその前に書き直し済み） */
export function onInputModeChange(listener) {
  listeners.add(listener);
  watchInputMode();
  return () => listeners.delete(listener);
}

/** body のクラスを見て、入力方法が変わったら案内文を書き直す（クラスを変える側は何もしなくてよい） */
export function watchInputMode() {
  if (watching) return;
  watching = true;
  lastMode = inputMode();
  new MutationObserver(() => {
    const mode = inputMode();
    if (mode === lastMode) return;
    lastMode = mode;
    refreshGuides();
    for (const listener of listeners) listener(mode);
  }).observe(document.body, { attributes: true, attributeFilter: ['class'] });
}
