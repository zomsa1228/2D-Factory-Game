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
  if (!found.length) return 1;
  return Math.max(0.4, Math.min(...found));
}

let manual = 0; // オプションの「UIの大きさ」（%）。0 = 自動

/** オプションの「UIの大きさ」を当てる（0 = 自動、10〜200 = その大きさに固定） */
export function setViewScaleSetting(percent) {
  manual = Number(percent) || 0;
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
  const sample = 'MMMMMMMMMM';
  const span = document.createElement('span');
  span.textContent = sample;
  span.setAttribute('aria-hidden', 'true');
  span.style.cssText = 'position:absolute;left:-9999px;top:0;font:100px/1 monospace;white-space:nowrap;visibility:hidden;pointer-events:none';
  document.body.append(span);
  const dom = span.offsetWidth; // 縮めた body の transform に左右されない
  span.remove();
  const ctx = document.createElement('canvas').getContext('2d');
  if (!ctx) return 1;
  ctx.font = '100px monospace';
  const ref = ctx.measureText(sample).width;
  return ref > 0 && dom > 0 ? dom / ref : 1;
}

function setTextAdjust(value) {
  const style = document.documentElement.style;
  style.setProperty('-webkit-text-size-adjust', value);
  style.setProperty('text-size-adjust', value);
}

/** 文字だけの拡大を見つけて打ち消す */
export function applyTextZoomFix() {
  setTextAdjust('100%');
  const k = measureTextZoom();
  textZoom.k = k;
  textZoom.after = k;
  if (k > 1.1 || k < 0.9) {
    setTextAdjust(`${Math.round(100 / k)}%`);
    textZoom.after = measureTextZoom();
    // 打ち消せない環境（値が効かない・逆に効く）なら元に戻す
    if (Math.abs(textZoom.after - 1) > Math.abs(k - 1)) {
      setTextAdjust('100%');
      textZoom.after = k;
    }
  } else {
    document.documentElement.style.removeProperty('-webkit-text-size-adjust');
    document.documentElement.style.removeProperty('text-size-adjust');
  }
  return textZoom;
}

let onChange = null;

/** 拡大の打ち消しを当てる（起動時・画面の大きさが変わったとき） */
export function applyViewScale() {
  const f = manual >= 10 && manual <= 200 ? manual / 100 : detectViewScale();
  const root = document.documentElement;
  const changed = f !== viewScale.f;
  viewScale.f = f;
  root.classList.toggle('is-view-scaled', f !== 1);
  if (f === 1) {
    for (const name of ['--view-f', '--view-w', '--view-h', '--vw', '--vh']) root.style.removeProperty(name);
  } else {
    root.style.setProperty('--view-f', String(f));
    root.style.setProperty('--view-w', `${window.innerWidth}px`);
    root.style.setProperty('--view-h', `${window.innerHeight}px`);
    root.style.setProperty('--vw', `${window.innerWidth / 100 / f}px`);
    root.style.setProperty('--vh', `${window.innerHeight / 100 / f}px`);
  }
  if (changed) onChange?.(f);
  return f;
}

/** 起動時に一度呼ぶ。画面の向き・大きさが変わったら当て直す */
export function initViewScale(changed) {
  onChange = changed ?? null;
  // タイトル画面（ゲームの設定を読む前）から「UIの大きさ」を効かせる（2026-12-16 ユーザー「タイトルよ問題になってるの?」）
  try {
    const stored = JSON.parse(window.localStorage.getItem('factory-proto.settings.v1') ?? '{}');
    if (typeof stored?.uiScale === 'number') manual = stored.uiScale;
  } catch {
    // 読めないときは自動のまま
  }
  applyTextZoomFix();
  applyViewScale();
  window.addEventListener('resize', () => applyViewScale());
  window.visualViewport?.addEventListener('resize', () => applyViewScale());
  // 向きを変えたとき・フォントを読み終えたときに測り直す
  window.addEventListener('orientationchange', () => setTimeout(applyTextZoomFix, 300));
  document.fonts?.ready?.then(() => applyTextZoomFix());
}
