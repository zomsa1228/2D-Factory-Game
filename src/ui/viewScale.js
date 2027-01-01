/**
 * ページの拡大を打ち消す（2026-12-16 ユーザー「アーティファクトで直接開くとUIがでかい」）
 *
 * iPhone の Claude アプリでアーティファクトを開くと、ページ全体が約1.5倍に拡大されて表示されることがある
 * （画面の幅 390px に対して、ページの幅 innerWidth が 260px ほどしかない）。
 * そのときは body を f 倍（f = innerWidth / 画面の幅）に縮め、UIを元の大きさで出す。
 *  - 3D画面（#game-canvas）だけは逆向きに 1/f 倍して、見た目の大きさ・タップ位置をそのままにする
 *  - CSS の vw / vh は var(--vw) / var(--vh) で書く（縮めた中では 1vw が小さくなるため、ここで px を入れる）
 *  - JS で clientX や getBoundingClientRect（見た目の px）から UI の位置（style の px）を作るところは toUi() で割る
 */
export const viewScale = { f: 1 };

/** 見た目の px（clientX・getBoundingClientRect・3D画面の座標）を、UI の style に書く px に直す */
export function toUi(px) {
  return px / viewScale.f;
}

/** UI の座標で見た画面の幅・高さ */
export function uiWidth() {
  return window.innerWidth / viewScale.f;
}
export function uiHeight() {
  return window.innerHeight / viewScale.f;
}

/** getBoundingClientRect を UI の座標に直したもの */
export function toUiRect(rect) {
  if (!rect || viewScale.f === 1) return rect;
  const f = viewScale.f;
  const left = rect.left / f;
  const top = rect.top / f;
  const width = rect.width / f;
  const height = rect.height / f;
  return { left, top, width, height, right: left + width, bottom: top + height, x: left, y: top };
}

/** iPhone・iPad か（Mac のふりをする iPad も含む） */
function isIOS() {
  const ua = navigator.userAgent || '';
  return /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
}

/** いま測れる値（オプションの「UIの大きさ」に出して、うまく行かないときに教えてもらう） */
export function viewMetrics() {
  return {
    innerWidth: window.innerWidth,
    innerHeight: window.innerHeight,
    screenWidth: window.screen?.width || 0,
    screenHeight: window.screen?.height || 0,
    dpr: window.devicePixelRatio || 1,
    coarse: Boolean(window.matchMedia?.('(pointer: coarse)').matches),
    ios: isIOS(),
  };
}

/** 外から拡大されているか調べて、縮める割合を返す（1 = 拡大されていない） */
export function detectViewScale() {
  const m = viewMetrics();
  // マウスで操作するPCでは、横に並べた狭い枠で開いていることが多いので触らない
  if (!m.coarse && !m.ios) return 1;
  const found = [];
  // ① 画面の幅に対してページの幅が狭い（拡大されると innerWidth だけ小さくなる）
  if (m.screenWidth && m.screenHeight) {
    const land = m.innerWidth > m.innerHeight;
    const screenW = land ? Math.max(m.screenWidth, m.screenHeight) : Math.min(m.screenWidth, m.screenHeight);
    const screenH = land ? Math.min(m.screenWidth, m.screenHeight) : Math.max(m.screenWidth, m.screenHeight);
    const rw = m.innerWidth / screenW;
    const rh = m.innerHeight / screenH;
    // 幅だけ狭い（iPad の画面分割など）のは拡大ではない。拡大なら高さも同じくらい（上のバーの分だけ）縮んでいる
    if (rw < 0.87 && rh <= rw + 0.25) found.push(rw);
  }
  // ② iPhone・iPad の画素の比は 2 か 3。拡大されるとこれが 4.5 などに増える（画面の幅も一緒に縮む場合はこちらで分かる）
  if (m.ios && m.dpr > 1) {
    const base = m.dpr >= 2.99 ? 3 : m.dpr >= 1.99 ? 2 : 1;
    const r = base / m.dpr;
    if (r < 0.87) found.push(r);
  }
  // 1.15倍より小さい拡大は打ち消さない
  const f = found.length ? Math.max(0.4, Math.min(...found)) : 1;
  return matchOrientations(f, m);
}

/*
 * 縦と横で大きさを揃える（2026-12-17 ユーザー「横画面の時と縦幅が同じになるように全調整してくれ。文字サイズも」）:
 * 同じスマホでも、縦と横で見つかる拡大の割合が違うことがある（横だけ見つかって縮み、縦は大きいまま、など）。
 * 向きごとに見つけた割合を覚えておき、もう一方の向きで小さく（縮めて）出していたら、こちらもその大きさに合わせる。
 * スマホ（画面の短い辺が520px以下）だけ。覚える場所は localStorage（画面の大きさごと）
 */
const ORIENT_KEY = 'factory-proto.view-scale-by-orientation.v1';
function matchOrientations(f, m) {
  if (!m.screenWidth || !m.screenHeight || Math.min(m.screenWidth, m.screenHeight) > 520) return f;
  const land = m.innerWidth > m.innerHeight;
  const key = `${Math.min(m.screenWidth, m.screenHeight)}x${Math.max(m.screenWidth, m.screenHeight)}`;
  let stored = {};
  try {
    stored = JSON.parse(window.localStorage.getItem(ORIENT_KEY) ?? '{}') ?? {};
  } catch {
    stored = {};
  }
  const entry = stored[key] ?? {};
  const mine = land ? 'land' : 'port';
  const other = land ? 'port' : 'land';
  if (entry[mine] !== f) {
    entry[mine] = f;
    stored[key] = entry;
    try {
      window.localStorage.setItem(ORIENT_KEY, JSON.stringify(stored));
    } catch {
      // 覚えられなくても、この向きの割合はそのまま使う
    }
  }
  const otherF = Number(entry[other]);
  return otherF > 0 && otherF < f ? Math.max(0.4, otherF) : f;
}

/** 「UIの大きさ」「文字の大きさ」で選べる範囲（%。2026-12-24 ユーザー「最大150％」、文字の下限も10%） */
export const SCALE_MIN = 10;
export const SCALE_MAX = 150;
const inScaleRange = (value) => typeof value === 'number' && value >= SCALE_MIN && value <= SCALE_MAX;
/** 「UIの大きさ」に入れてよい値か（0 = 自動） */
export const isUiScale = (value) => value === 0 || inScaleRange(value);
/** 「文字の大きさ」に入れてよい値か */
export const isTextScale = inScaleRange;

let manual = 0; // オプションの「UIの大きさ」（%）。0 = 自動
let textPercent = 100; // オプションの「文字の大きさ」（%）

/**
 * オプションの「UIの大きさ」（0 = 自動、10〜150 = その大きさに固定）と「文字の大きさ」（10〜150）を当てる。
 * 2つは完全に別々（2026-12-24 ユーザー決定）: UIの大きさを変えても文字は変わらず、文字の大きさを変えても枠・ボタン・アイコンは変わらない
 */
export function setViewScaleSetting(percent, text = textPercent) {
  manual = isUiScale(percent) ? percent : 0;
  textPercent = isTextScale(text) ? text : 100;
  applyViewScale();
}

/** 自動で見つけた割合（オプションの説明用） */
export function autoViewScale() {
  return detectViewScale();
}

/*
 * 文字だけの拡大（2026-12-16）: iPhone の Claude アプリでは、ページの幅はそのままで文字だけ約1.5倍になることがある
 * （「さらに大きな文字」などの文字サイズの設定がページにも掛かる）。枠は同じ大きさのまま文字があふれて、UIが大きく見える。
 * 同じ文字列を「ページの文字」と「canvas の文字」（こちらは拡大されない）で測って倍率 k を出し、
 * text-size-adjust を 100/k % にして打ち消す。打ち消せたかはもう一度測って確かめる
 */
export const textZoom = { k: 1, after: 1 };

function measureTextZoom() {
  if (!document.body) return 1;
  // 2026-12-17 iPhone 実機のデバッグタブ: 100px と決めた字が 124px になっていた（アプリの文字サイズ設定がページ全体に 1.24倍で掛かる）。
  // 決めた大きさと、計算された大きさ（getComputedStyle）を比べるのが確実
  const span = document.createElement('span');
  span.textContent = 'M';
  span.setAttribute('aria-hidden', 'true');
  span.style.cssText = 'position:absolute;left:-9999px;top:0;font-size:100px;line-height:1;visibility:hidden;pointer-events:none';
  document.body.append(span);
  const computed = parseFloat(getComputedStyle(span).fontSize) || 100;
  span.remove();
  return computed / 100;
}

/**
 * 文字だけの拡大を測る（表示用だけ。text-size-adjust は変えない）。
 * 2026-12-17 ユーザーのiPhoneのスクショ: ボタン・ラベルなど「親から文字の大きさを受け継ぐ」文字だけが約2倍になり、左がはみ出していた。
 * 原因と見ているのは 2.13.1 の打ち消し（実機未確認）: iPhone では DOM と canvas の monospace が別の字体になり、倍率を 1 未満と誤って測って
 * text-size-adjust を 100% より大きく（例 180%）していた。iOS ではこの値が受け継いだ文字だけに掛かるので、文字が大きくなっていた。
 * text-size-adjust は CSS（compact.css）の 100% のまま触らない。測った値はオプションの説明に出すだけ
 */
export function applyTextZoomFix() {
  const style = document.documentElement.style;
  style.removeProperty('-webkit-text-size-adjust');
  style.removeProperty('text-size-adjust');
  const k = measureTextZoom();
  const changed = Math.abs(k - textZoom.k) > 0.01;
  textZoom.k = k;
  textZoom.after = k;
  document.documentElement.classList.toggle('is-text-zoomed', isTextZoomed());
  applyTextScale();
  if (changed && started) applyViewScale();
  return textZoom;
}

/*
 * 文字の大きさの打ち消し（2026-12-17 iPhone 実機のデバッグタブ・タイトルのスクショ）:
 * Claude アプリの文字サイズ設定で、決めた文字の大きさがすべて k 倍（1.24倍）になる（枠の px は変わらない）。
 * text-size-adjust は効かず、UI全体を縮めると枠まで縮んで文字があふれる（ロゴが切れる・「ニューゲーム」が折り返す）。
 * そこで、読み込んだ CSS の font-size（px・vw・rem・var・calc など、親に対する割合でないもの）をすべて「元の値 / k」に書き換える。
 * アプリが k 倍するので、出る大きさは決めた大きさに戻る。元の値は覚えておき、k が変わったら付け直す。
 *
 * オプションの「文字の大きさ」も同じ仕組みで当てる（2026-12-24）。UI全体は body ごと f 倍しているので、
 * 文字には f を打ち消す分も掛けて、UIの大きさが文字に響かないようにする
 */
const fontOriginals = new Map(); // CSSStyleDeclaration → { value, priority, art, touch }
let fontFactor = 1;
let artFactor = 1;
let touchFactor = 1;
/** 文字でも絵として扱うもの（題字・ボタンの絵の中の字・How To の図の中の字）。枠と一緒に「UIの大きさ」で変わり、「文字の大きさ」では変えない */
const ART_TEXT = /\.title-brand__name|\.pad-svg__text|\.howto-fig__text/;
/** 操作ボタンの中の文字（入れ物が縮む分を打ち消す） */
const TOUCH_TEXT = /\.(fps-btn|fps-dpad|fps-stick|drive-pad)/;
const RELATIVE_FONT = /(^|[^r])em\b|%|^(inherit|initial|unset|revert|smaller|larger)$/;
const ABSOLUTE_FONT = /px|vw|vh|vmin|vmax|rem|var\(|pt\b/;
function eachStyleRule(rules, visit) {
  for (const rule of rules) {
    if (rule.style) visit(rule.style, rule.selectorText ?? '');
    if (rule.cssRules) eachStyleRule(rule.cssRules, visit);
  }
}
/** font-size の決めた値。`font: 12px/1 var(--font-mono)` のように var() 入りの省略形は、大きさだけを取り出す */
function declaredFontSize(style) {
  const value = style.getPropertyValue('font-size').trim();
  if (value) return { value, priority: style.getPropertyPriority('font-size') };
  const size = /(?:^|\s)([\d.]+(?:px|rem))(?=[\s/])/.exec(style.getPropertyValue('font'))?.[1];
  return size ? { value: size, priority: style.getPropertyPriority('font') } : null;
}

/** 枠の倍率に対する文字の倍率（canvas に描く文字の大きさにも掛ける） */
export function textFactor() {
  return (textPercent / 100) * (textBase / viewScale.f);
}

/** これより大きい UI では、PC のコンパスを短くする（portrait-compact.css の is-ui-large） */
const LARGE_UI = 1.25;

/**
 * スマホの操作ボタン（スティック・ジャンプなど）の大きさの上限。これより大きいと画面に並びきらず、ボタンどうしが重なって押せない。
 * 縦画面は120%、横画面は高さが足りないので100%まで。超える分は、入れ物（.touch-controls）ごと縮める。1つずつの大きさは「UI配置を調整する」で変えられる
 */
let touchScale = 1;
const TOUCH_MAX = [['(orientation: portrait) and (max-width: 600px)', 1.2], ['(orientation: landscape) and (max-height: 520px)', 1]];

/** 見た目の px を、操作ボタンの入れ物の中の px に直す */
export function toTouch(px) {
  return toUi(px) / touchScale;
}

/**
 * 文字サイズ設定が掛かった iPhone のアプリでは、大きさを決めた要素は決めたとおりに出るのに、親から受け継ぐ要素（<dd> の中の <span> など）だけが
 * 約1.7倍になる（2026-12-31 ユーザーのスクショ: 採掘の「毎分89個」）。そこで、決めた大きさを --fs にも入れ、
 * 大きさを決めていない要素にも var(--fs) で同じ値を直接決める。大きさは変わらず、「受け継ぐ文字」だけが無くなる
 */
let leafSizes = null;
function declareLeafSizes() {
  leafSizes = document.createElement('style');
  leafSizes.textContent = ':where(body *:not(svg *)) { font-size: var(--fs); } :where(body *)::before, :where(body *)::after { font-size: var(--fs); }';
  document.head.prepend(leafSizes); // どの指定よりも弱く
}

/** 読み込んだ CSS の文字の大きさに、「文字の大きさ」の設定と拡大の打ち消しを当てる */
function applyTextScale() {
  const k = isTextZoomed() ? textZoom.k : 1;
  const text = textFactor() / k;
  // 文字に合わせて伸ばす枠（体力の帯など）は CSS の --text-f（枠に対する文字の倍率）で計算する
  const root = document.documentElement;
  if (Math.abs(textFactor() - 1) < 0.002) root.style.removeProperty('--text-f');
  else root.style.setProperty('--text-f', textFactor().toFixed(4));
  const art = 1 / k;
  const touch = text / touchScale;
  const zoomed = isTextZoomed() && !leafSizes;
  if (zoomed) declareLeafSizes();
  if (!zoomed && Math.abs(text - fontFactor) < 0.002 && Math.abs(art - artFactor) < 0.002 && Math.abs(touch - touchFactor) < 0.002) return;
  fontFactor = text;
  artFactor = art;
  touchFactor = touch;
  for (const sheet of document.styleSheets) {
    let rules;
    try {
      rules = sheet.cssRules;
    } catch {
      continue; // 別の場所の CSS は読めない
    }
    eachStyleRule(rules, (style, selector) => {
      let original = fontOriginals.get(style);
      if (!original) {
        const declared = declaredFontSize(style);
        if (leafSizes && declared?.value === 'inherit') { // 親の大きさを使う指定も、受け継がずに同じ値を直接書く
          style.setProperty('--fs', 'inherit');
          style.setProperty('font-size', 'var(--fs)', declared.priority);
          return;
        }
        if (!declared || RELATIVE_FONT.test(declared.value) || !ABSOLUTE_FONT.test(declared.value)) return;
        original = { ...declared, art: ART_TEXT.test(selector), touch: TOUCH_TEXT.test(selector) };
        fontOriginals.set(style, original);
      }
      const factor = original.art ? art : original.touch ? touch : text;
      const size = factor === 1 ? original.value : `calc((${original.value}) * ${factor.toFixed(4)})`;
      style.setProperty('font-size', size, original.priority);
      if (leafSizes) style.setProperty('--fs', size, original.priority);
    });
  }
}

let onChange = null;
let textBase = 1; // 文字を合わせる割合（ページの拡大を打ち消す分）
let started = false;

/** アプリの文字サイズ設定で、ページの文字が全体に大きく（1.1倍より上）なっているか */
function isTextZoomed() {
  return textZoom.k > 1.1;
}

/** 拡大の打ち消しを当てる（起動時・画面の大きさが変わったとき） */
export function applyViewScale() {
  // 文字だけ大きくなっている分（textZoom.k）は applyTextScale が CSS の文字の大きさを 1/k にして打ち消す（枠は縮めない）
  // 文字は「UIの大きさ」を手で変えても変えず、ページの拡大を打ち消す分（自動の割合）だけに合わせる
  textBase = detectViewScale();
  const f = manual ? manual / 100 : textBase;
  const root = document.documentElement;
  const changed = f !== viewScale.f;
  viewScale.f = f;
  root.classList.toggle('is-view-scaled', f !== 1);
  root.classList.toggle('is-ui-large', f >= LARGE_UI);
  root.classList.toggle('is-size-up', f * textFactor() > 1.02 || f > 1.02); // 上のメニューを折り返してよい印
  const touchMax = TOUCH_MAX.find(([query]) => window.matchMedia?.(query).matches)?.[1] ?? Infinity;
  touchScale = f > touchMax ? touchMax / f : 1;
  if (touchScale === 1) root.style.removeProperty('--touch-s');
  else root.style.setProperty('--touch-s', String(touchScale));
  if (f === 1) {
    for (const name of ['--view-f', '--view-w', '--view-h', '--vw', '--vh']) root.style.removeProperty(name);
  } else {
    root.style.setProperty('--view-f', String(f));
    root.style.setProperty('--view-w', `${window.innerWidth}px`);
    root.style.setProperty('--view-h', `${window.innerHeight}px`);
    root.style.setProperty('--vw', `${window.innerWidth / 100 / f}px`);
    root.style.setProperty('--vh', `${window.innerHeight / 100 / f}px`);
  }
  applyTextScale();
  if (changed) onChange?.(f);
  return f;
}

/*
 * 戻せなくならないための仕組み（2026-12-16 ユーザー「アーティファクトが開かない」）:
 * 大きすぎ・小さすぎにするとボタンが押せなくなるので、
 *  - 「適用」のあとは確かめる帯を出し、「このままにする」を押さなければ10秒で元に戻す（confirmViewScale）
 *  - 起動したとき大きさを変えていれば、しばらく「初期設定に戻す」帯を出す（showStartupReset）
 * 帯は body の外（html の直下）に置くので、UIの大きさに関係なくいつも普通の大きさで出る
 */
const GUARD_STYLE = 'position:fixed;left:50%;top:calc(env(safe-area-inset-top,0px) + 10px);transform:translateX(-50%);z-index:2147483000;'
  + 'display:flex;align-items:center;gap:8px;flex-wrap:wrap;justify-content:center;max-width:calc(100vw - 20px);box-sizing:border-box;'
  + 'padding:8px 10px;background:rgba(14,20,24,0.94);color:#e3e6e8;border:1px solid #f0a040;font:13px/1.4 sans-serif;'
  + 'box-shadow:0 4px 18px rgba(0,0,0,0.5);';
const BUTTON_STYLE = 'font:600 13px/1 sans-serif;padding:8px 12px;min-height:34px;border:1px solid #f0a040;background:#f0a040;color:#151b20;cursor:pointer;';
const BUTTON2_STYLE = 'font:600 13px/1 sans-serif;padding:8px 12px;min-height:34px;border:1px solid #9aa3a9;background:transparent;color:#e3e6e8;cursor:pointer;';

let guard = null;
function removeGuard() {
  if (guard?.timer) clearInterval(guard.timer);
  guard?.node.remove();
  guard = null;
}

function guardBar(text, buttons) {
  removeGuard();
  const node = document.createElement('div');
  node.setAttribute('role', 'alertdialog');
  node.setAttribute('aria-modal', 'false');
  node.className = 'view-scale-guard';
  node.style.cssText = GUARD_STYLE;
  const label = document.createElement('span');
  label.textContent = text;
  node.append(label);
  for (const [caption, primary, onclick] of buttons) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = caption;
    button.style.cssText = primary ? BUTTON_STYLE : BUTTON2_STYLE;
    button.addEventListener('click', (event) => {
      event.stopPropagation();
      onclick();
    });
    node.append(button);
  }
  document.documentElement.append(node);
  guard = { node, label, timer: null };
  return guard;
}

/** 帯に出す、いまの大きさ */
const scaleText = (ui, text) => `UIの大きさ ${ui === 0 ? '自動' : `${ui}%`}・文字の大きさ ${text}%`;

/** 「適用」のあと: 「このままにする」を押さなければ seconds 秒で revert() を呼ぶ */
export function confirmViewScale({ ui, text }, revert, seconds = 10) {
  let left = seconds;
  const message = () => `${scaleText(ui, text)}にしました。このままにしますか？（${left}秒で元に戻ります）`;
  const bar = guardBar(message(), [
    ['このままにする', true, () => removeGuard()],
    ['元に戻す', false, () => { removeGuard(); revert(); }],
  ]);
  bar.timer = setInterval(() => {
    left -= 1;
    if (left <= 0) {
      removeGuard();
      revert();
      return;
    }
    bar.label.textContent = message();
  }, 1000);
}

/** 起動したとき、大きさを手で変えていれば「初期設定に戻す」帯を少しのあいだ出す */
function showStartupReset() {
  if (!manual && textPercent === 100) return;
  let left = 12;
  const message = () => `${scaleText(manual, textPercent)}（大きさを変えています）`;
  const bar = guardBar(message(), [
    ['初期設定に戻す', true, () => {
      removeGuard();
      writeStoredScale({ uiScale: 0, textScale: 100 });
      setViewScaleSetting(0, 100);
      onReset?.();
    }],
    ['閉じる', false, () => removeGuard()],
  ]);
  bar.timer = setInterval(() => {
    left -= 1;
    if (left <= 0) removeGuard();
  }, 1000);
}

const SETTINGS_KEY = 'factory-proto.settings.v1';
function writeStoredScale(values) {
  try {
    const stored = JSON.parse(window.localStorage.getItem(SETTINGS_KEY) ?? '{}') ?? {};
    Object.assign(stored, values);
    window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(stored));
  } catch {
    // 保存できなくても、この回は自動に戻っている
  }
}

let onReset = null;
/** 起動時の「初期設定に戻す」で、ゲームの設定（GameSettings）にも初期値を入れてもらう */
export function onViewScaleReset(callback) {
  onReset = callback;
}

/** 起動時に一度呼ぶ。画面の向き・大きさが変わったら当て直す */
export function initViewScale(changed) {
  onChange = changed ?? null;
  // タイトル画面（ゲームの設定を読む前）から「UIの大きさ」を効かせる（2026-12-16 ユーザー「タイトルよ問題になってるの?」）
  try {
    const stored = JSON.parse(window.localStorage.getItem(SETTINGS_KEY) ?? '{}');
    if (isUiScale(stored?.uiScale)) manual = stored.uiScale;
    if (isTextScale(stored?.textScale)) {
      textPercent = stored.textScale;
    } else if (manual) {
      // 2.63.0 までは「UIの大きさ」で文字も一緒に変わっていた。変えていた人の文字の見た目が急に変わらないよう、同じ大きさを引き継ぐ
      textPercent = Math.min(SCALE_MAX, Math.max(SCALE_MIN, Math.round(manual / detectViewScale() / 5) * 5));
      writeStoredScale({ textScale: textPercent });
    }
  } catch {
    // 読めないときは自動のまま
  }
  showStartupReset();
  applyTextZoomFix();
  started = true;
  applyViewScale();
  window.addEventListener('resize', () => applyViewScale());
  window.visualViewport?.addEventListener('resize', () => applyViewScale());
  // 向きを変えたとき・フォントを読み終えたときに測り直す
  window.addEventListener('orientationchange', () => setTimeout(applyTextZoomFix, 300));
  document.fonts?.ready?.then(() => applyTextZoomFix());
}
