/**
 * padGlyphs.js
 * コントローラー（Xbox 配置）のボタン表示（2026-12-02 ユーザー指示: ゲームパッド接続時はUIをコントローラーのボタンに変えて操作を分かりやすく）。
 * キーボードの表示（.kb-only）とコントローラーの表示（.pad-only）を両方作っておき、
 * body.is-pad（gamepad.js が付け外しする）で CSS が切り替える。作り直しは要らない。
 * 記号の文字は使わず、A/B/X/Y・LB などの文字と、十字キー・ビュー・メニュー・スティックは SVG で描く。
 */
import { el } from './dom.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

/** 十字キー（押す向きだけ塗る）・ビュー・メニュー・スティックの SVG */
function svgGlyph(name) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 20 20');
  svg.setAttribute('aria-hidden', 'true');
  const add = (tag, attrs) => {
    const node = document.createElementNS(SVG_NS, tag);
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
    svg.append(node);
    return node;
  };
  if (name.startsWith('DPAD')) {
    // 十字の外形
    add('path', { d: 'M7 1h6v6h6v6h-6v6H7v-6H1V7h6z', class: 'pad-svg__body' });
    const arms = { UP: 'M7 1h6v6H7z', DOWN: 'M7 13h6v6H7z', LEFT: 'M1 7h6v6H1z', RIGHT: 'M13 7h6v6h-6z' };
    const lit = { DPAD_UP: ['UP'], DPAD_DOWN: ['DOWN'], DPAD_LEFT: ['LEFT'], DPAD_RIGHT: ['RIGHT'], DPAD_LR: ['LEFT', 'RIGHT'], DPAD_UD: ['UP', 'DOWN'], DPAD: ['UP', 'DOWN', 'LEFT', 'RIGHT'] }[name] ?? [];
    for (const arm of lit) add('path', { d: arms[arm], class: 'pad-svg__lit' });
  } else if (name === 'VIEW') {
    add('circle', { cx: 10, cy: 10, r: 9, class: 'pad-svg__body' });
    add('rect', { x: 5, y: 6, width: 7, height: 5.5, class: 'pad-svg__line' });
    add('rect', { x: 8, y: 8.5, width: 7, height: 5.5, class: 'pad-svg__line pad-svg__fill' });
  } else if (name === 'MENU') {
    add('circle', { cx: 10, cy: 10, r: 9, class: 'pad-svg__body' });
    for (const y of [6.5, 10, 13.5]) add('path', { d: `M5.5 ${y}h9`, class: 'pad-svg__line' });
  } else if (name === 'LS' || name === 'RS' || name === 'L3' || name === 'R3') {
    add('circle', { cx: 10, cy: 10, r: 9, class: 'pad-svg__body' });
    add('circle', { cx: 10, cy: 10, r: 5.5, class: 'pad-svg__line' });
    const text = add('text', { x: 10, y: 13.2, 'text-anchor': 'middle', class: 'pad-svg__text' });
    text.textContent = name[0];
    if (name.endsWith('3')) add('circle', { cx: 10, cy: 10, r: 8, class: 'pad-svg__ring' });
  }
  return svg;
}

const FACE = new Set(['A', 'B', 'X', 'Y']);
const SHOULDER = new Set(['LB', 'RB', 'LT', 'RT']);
const NAMES = {
  A: 'A ボタン', B: 'B ボタン', X: 'X ボタン', Y: 'Y ボタン', LB: 'LB', RB: 'RB', LT: 'LT', RT: 'RT',
  VIEW: 'ビューボタン', MENU: 'メニューボタン', LS: '左スティック', RS: '右スティック', L3: '左スティック押し込み', R3: '右スティック押し込み',
  DPAD: '十字キー', DPAD_UP: '十字キー上', DPAD_DOWN: '十字キー下', DPAD_LEFT: '十字キー左', DPAD_RIGHT: '十字キー右', DPAD_LR: '十字キー左右', DPAD_UD: '十字キー上下',
};

/** ボタンの名前（説明の文字・通知用） */
export const PAD_WORDS = {
  A: 'A', B: 'B', X: 'X', Y: 'Y', LB: 'LB', RB: 'RB', LT: 'LT', RT: 'RT', L3: '左スティック押し込み', R3: '右スティック押し込み', VIEW: 'ビュー', MENU: 'メニュー(≡)',
  LS: '左スティック', RS: '右スティック', DPAD: '十字キー', DPAD_UP: '十字キー↑', DPAD_DOWN: '十字キー↓', DPAD_LEFT: '十字キー←', DPAD_RIGHT: '十字キー→', DPAD_LR: '十字キー←→', DPAD_UD: '十字キー↑↓',
};

/** 1つのボタンの絵（常に表示。切り替えは呼ぶ側の pad-only で） */
export function padGlyph(name) {
  const kind = FACE.has(name) ? `face pad-glyph--${name.toLowerCase()}` : SHOULDER.has(name) ? 'shoulder' : 'svg';
  const glyph = el('span', { class: `pad-glyph pad-glyph--${kind}`, role: 'img', 'aria-label': NAMES[name] ?? name, title: NAMES[name] ?? name });
  if (kind === 'svg') glyph.append(svgGlyph(name));
  else glyph.textContent = name;
  return glyph;
}

/** コントローラー操作中だけ見えるボタン表示（複数なら並べる）。label を付けると「A 設置」のように並ぶ */
export function padHint(names, label = null, className = '') {
  const list = [].concat(names);
  return el('span', { class: `pad-only pad-hint${className ? ` ${className}` : ''}` }, [
    ...list.map((name) => padGlyph(name)),
    label ? el('span', { class: 'pad-hint__label', text: label }) : null,
  ]);
}

/** キーボードの表示とコントローラーの表示を並べて置く（どちらか片方だけ見える） */
export function keyOrPad(kbNode, padNode) {
  const kb = kbNode instanceof Node ? kbNode : el('span', { text: kbNode });
  kb.classList.add('kb-only');
  padNode.classList.add('pad-only');
  return [kb, padNode];
}

/**
 * 案内文の中にボタンを差し込む。'[A]で設置' → A の絵＋「で設置」。
 * @param {string} text  [A] [LB] [DPAD_LR] などの書式
 */
export function padText(text, tag = 'span', className = '') {
  const parts = String(text).split(/\[([A-Z0-9_]+)\]/);
  return el(tag, { class: className }, parts.map((part, index) => (index % 2 ? padGlyph(part) : part)).filter((part) => part !== ''));
}

/* ------------------------------------------------------------ */
/* 割り当てを変えられる操作の表示（オプション画面で変えたら作り直さずに差し替える）       */
/* ------------------------------------------------------------ */
let resolvePad = (action) => action;
let resolveKey = (action) => action;
let resolveKeys = (action) => [action];

/** 操作名 → ボタン名・キー名 を返す関数を登録する（main.js が GameSettings から渡す） */
export function setBindingResolvers({ pad, key, keys }) {
  if (pad) resolvePad = pad;
  if (key) resolveKey = key;
  if (keys) resolveKeys = keys;
}

/** その操作に今割り当てているキーの名前（全部。無ければ空） */
export function keyNamesFor(action) {
  return resolveKeys(action);
}

/** その操作に今割り当てているボタン名（無ければ null） */
export function padButtonFor(action) {
  return resolvePad(action);
}

/** 操作に割り当てたボタンの表示（pad-only）。割り当てを変えると refreshBindingHints で絵が変わる */
export function padActionHint(action, label = null, className = '') {
  const hint = el('span', { class: `pad-only pad-hint${className ? ` ${className}` : ''}`, dataset: { padAction: action } });
  fillPadAction(hint, label);
  return hint;
}

function fillPadAction(hint, label = hint.querySelector('.pad-hint__label')?.textContent ?? null) {
  const name = resolvePad(hint.dataset.padAction);
  hint.replaceChildren(...[name ? padGlyph(name) : null, label ? el('span', { class: 'pad-hint__label', text: label }) : null].filter(Boolean));
  hint.classList.toggle('is-unbound', !name);
}

/** 操作に割り当てたキーの名前（kb-only などのクラスは呼ぶ側で） */
export function keyActionText(action, className = '', format = (text) => text) {
  const node = el('span', { class: className, dataset: { keyAction: action } });
  node.formatKey = format;
  node.textContent = format(resolveKey(action));
  return node;
}

/** 画面に出ている割り当て表示をすべて今の割り当てに直す（文の中の案内は inputGuide.js の refreshGuides） */
export function refreshBindingHints(root = document) {
  for (const hint of root.querySelectorAll('[data-pad-action]')) fillPadAction(hint);
  for (const node of root.querySelectorAll('[data-key-action]')) node.textContent = (node.formatKey ?? ((text) => text))(resolveKey(node.dataset.keyAction));
}
