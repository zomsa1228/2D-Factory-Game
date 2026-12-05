// UIの操作確認（PC・スマホ横画面・スマホ縦画面）。使い方: python3 -m http.server 8765 を起動してから node tests/ui-ops.js
// Playwright が必要です（npm i playwright）
const { chromium, devices } = require('playwright');
const OUT = process.env.OUT_DIR || '.';
const BABYLON_JS = process.env.BABYLON_JS; // ネットワークが無い環境では babylon.js のローカルのパスを渡す
(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
  let fails = 0;
  const check = (name, ok, extra = '') => { console.log(`${ok ? 'OK  ' : 'FAIL'} ${name} ${extra}`); if (!ok) fails++; };
  for (const [name, opts] of [['PC', { viewport: { width: 1280, height: 760 } }], ['スマホ横', { ...devices['iPhone 13 landscape'] }], ['スマホ縦', { ...devices['iPhone 13'] }]]) {
    console.log('--- ' + name);
    const page = await (await browser.newContext(opts)).newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    // BABYLON_LOADERS_JS: babylonjs.loaders.min.js のローカルのパス（主人公の GLB 読み込み用）
    if (BABYLON_JS) await page.route('https://cdn.jsdelivr.net/**', r => r.fulfill({ path: r.request().url().includes('loaders') ? process.env.BABYLON_LOADERS_JS : BABYLON_JS, contentType: 'application/javascript' }));
    await page.route('https://fonts.**', r => r.abort());
    await page.goto((process.env.BASE_URL || 'http://localhost:8765/') + 'index.html?creative=1&title=0');
    await page.waitForTimeout(5500);
    // ソフトウェア描画（ヘッドレス）は FPS が 4〜6 しか出ず、負荷の緊急停止が UI 操作を邪魔するため、このテストでは止めない
    await page.evaluate(() => { if (game.loadGuard?.config) game.loadGuard.config.sustainSeconds = 1e9; });
    const tap = async (sel) => { const l = page.locator(sel).first(); if (opts.hasTouch) await l.tap(); else await l.click(); await page.waitForTimeout(350); };
    // すべてのボタンがアイコン（svg）を持ち、記号の文字を使っていない
    const glyphs = await page.evaluate(() => [...document.querySelectorAll('button')].filter(b => b.offsetParent && /[⟲⟳♪▲▼×↑↓]/.test(b.textContent)).map(b => b.textContent));
    check('記号の文字のボタンが無い', glyphs.length === 0, glyphs.join(','));
    // 画面からはみ出すボタンが無い
    const overflow = await page.evaluate(() => [...document.querySelectorAll('.hud-menu .btn')].filter(b => { const r = b.getBoundingClientRect(); return r.right > innerWidth + 1 || r.left < -1; }).length);
    check('右上メニューが画面内', overflow === 0);
    const small = await page.evaluate(() => [...document.querySelectorAll('.hud-menu .btn, .hotbar-slot')].map(b => b.getBoundingClientRect()).filter(r => r.width < 30 || r.height < 30).length);
    check('押せる大きさ（30px以上）', small === 0);
    await tap('button[aria-label="建築"]');
    check('建築モードに入る', await page.evaluate(() => game.buildMode.active));
    await tap('.palette-item:not([disabled]) >> nth=1');
    const sel = await page.evaluate(() => game.buildMode.selectedTypeId);
    check('建築メニューで設備を選べる', Boolean(sel), sel);
    const toolsVisible = await page.evaluate(() => { const r = document.querySelector('.palette-tools').getBoundingClientRect(); return r.bottom <= innerHeight + 1 && r.top >= 0; });
    check('建築の操作ボタンが画面内', toolsVisible);
    await tap('button[aria-label="回転"]');
    await tap('button[aria-label="撤去"]');
    check('撤去モード切替', await page.evaluate(() => game.buildMode.removeMode));
    await page.screenshot({ path: `${OUT}/ops_${name}_build.png` });
    await tap('button[aria-label="終了"]');
    check('建築モードを終える', await page.evaluate(() => !game.buildMode.active));
    await tap('button[aria-label="持ち物"]');
    check('持ち物を開く', await page.evaluate(() => game.panels.current?.kind === 'inventory'));
    await tap('button[aria-label="閉じる"]');
    await page.waitForTimeout(250);
    check('×アイコンで閉じる', await page.evaluate(() => !game.panels.current && document.querySelector('.panel-overlay').hidden));
    await tap('button[aria-label="セーブ"]');
    const slider = page.locator('.sound-settings input[type=range]').first();
    check('音量スライダーが見える', await slider.isVisible());
    await tap('button[aria-label="閉じる"]');
    await tap('.btn--sound');
    check('ミュート（アイコンが切り替わる）', await page.evaluate(() => game.audio.settings.muted && !!document.querySelector('.btn--sound .icon--volume-x')));
    await tap('.btn--sound');
    await tap('button[aria-label="操作"]');
    check('操作説明を開く', await page.evaluate(() => game.panels.current?.kind === 'help'));
    await tap('button[aria-label="閉じる"]');
    await tap('button[aria-label="カメラを右に回転"]');
    check('ホットバー2番（ソナー）を選ぶ', await (async () => { await tap('.hotbar-slot >> nth=1'); return page.evaluate(() => game.hotbar.selected === 1); })());
    check('ページのエラーなし', errors.length === 0, errors.join(' | '));
    await page.close();
  }
  await browser.close();
  console.log(fails ? `${fails}件失敗` : 'すべて成功');
})();
