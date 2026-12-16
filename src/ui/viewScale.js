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

/** 外から拡大されているか調べて、縮める割合を返す（1 = 拡大されていない） */
export function detectViewScale() {
  // マウスで操作するPCでは、横に並べた狭い枠で開いていることが多いので触らない
  if (!window.matchMedia?.('(pointer: coarse)').matches) return 1;
  const sw = window.screen?.width || 0;
  const sh = window.screen?.height || 0;
  if (!sw || !sh) return 1;
  const land = window.innerWidth > window.innerHeight;
  const screenW = land ? Math.max(sw, sh) : Math.min(sw, sh);
  const screenH = land ? Math.min(sw, sh) : Math.max(sw, sh);
  const rw = window.innerWidth / screenW;
  const rh = window.innerHeight / screenH;
  // 1.15倍より小さい拡大は打ち消さない
  if (rw > 0.87) return 1;
  // 幅だけ狭い（iPad の画面分割など）のは拡大ではない。拡大なら高さも同じくらい（上のバーの分だけ）縮んでいる
  if (rh > rw + 0.25) return 1;
  return Math.max(0.4, rw);
}

let onChange = null;

/** 拡大の打ち消しを当てる（起動時・画面の大きさが変わったとき） */
export function applyViewScale() {
  const f = detectViewScale();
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
  applyViewScale();
  window.addEventListener('resize', () => applyViewScale());
  window.visualViewport?.addEventListener('resize', () => applyViewScale());
}
