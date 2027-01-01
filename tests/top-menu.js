// 右上のメニューとメニューの画面（仕様 #845）。使い方: python3 -m http.server 8765 を起動してから node tests/top-menu.js（ONLY=PC などで1つだけ）
const { chromium, devices } = require('playwright');
const small = (width, height) => ({ viewport: { width, height }, hasTouch: true, isMobile: true, deviceScaleFactor: 1 });
const TARGETS = [
  ['PC', { viewport: { width: 1366, height: 768 } }], ['pad', { viewport: { width: 1280, height: 720 } }],
  ['縦', devices['iPhone 13']], ['横', devices['iPhone 13 landscape']], ['小さい縦', small(320, 568)], ['小さい横', small(568, 320)], ['iPad', devices['iPad Mini']],
];
const ITEMS = ['一時停止', 'セーブ', '電力', '図鑑', 'ヒント集', 'クリエイティブ', 'ゲームに戻る'];
(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  let fails = 0;
  await Promise.all(TARGETS.filter(([name]) => !process.env.ONLY || process.env.ONLY.split(',').includes(name)).map(async ([name, options]) => {
    const check = (label, ok, extra = '') => { console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}: ${label} ${ok ? '' : extra}`); if (!ok) fails += 1; };
    const page = await (await browser.newContext(options)).newPage();
    page.setDefaultTimeout(60000);
    page.on('pageerror', (error) => check('エラーが出ない', false, error.message));
    await page.route('https://fonts.**', (route) => route.abort());
    if (name === 'pad') await page.addInitScript(() => {
      window.padDown = new Set();
      const make = () => ({ id: 'Xbox', index: 0, connected: true, mapping: 'standard', timestamp: performance.now(), axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: window.padDown.has(i), touched: false, value: window.padDown.has(i) ? 1 : 0 })) });
      navigator.getGamepads = () => [make()];
    });
    await page.goto(`${process.env.BASE_URL || 'http://localhost:8765/'}index.html?title=0&seed=12345`);
    await page.waitForFunction(() => window.game?.hud && window.game.player, null, { timeout: 90000 });
    await page.evaluate(() => { game.engine?.setHardwareScalingLevel?.(6); game.loadGuard.config.sustainSeconds = 1e9; game.story.fire = () => {}; game.logiComms.clear(); game.logiComms.enqueue = () => {}; game.setCreative(true, { silent: true }); });
    await page.waitForFunction(() => { const box = document.querySelector('.loading'); return !box || getComputedStyle(box).display === 'none'; });
    const kind = () => page.evaluate(() => game.panels.current?.kind ?? null);
    const until = (test, arg) => page.waitForFunction(test, arg, { timeout: 20000 }).then(() => true, () => false);

    if (name === 'pad') {
      const push = async (button) => {
        await page.evaluate((b) => window.padDown.add(b), button);
        await page.waitForTimeout(500);
        await page.evaluate(() => window.padDown.clear());
        await page.waitForTimeout(500);
      };
      const choose = async (selector) => {
        for (let i = 0; i < 12 && !(await page.evaluate((s) => document.activeElement === document.querySelector(s) || document.querySelector(s)?.classList.contains('is-pad-focus'), selector)); i += 1) await push(15);
        await push(0);
      };
      await push(9);
      check('≡ はオプションを開く', await kind() === 'options');
      const quick = await page.evaluate(() => [...document.querySelectorAll('.options-quick .btn')].map((node) => node.innerText.trim()));
      check('オプションの上に メニュー と マップ', quick.some((t) => t.startsWith('メニュー')) && quick.some((t) => t.startsWith('マップ')), quick.join());
      await choose('.options-quick .btn:nth-child(2)');
      check('パッドでメニューを開く', await kind() === 'menu', String(await kind()));
      await choose('.menu-grid .btn:nth-child(2)');
      check('パッドでセーブを開く', await kind() === 'save', String(await kind()));
      await push(1);
      check('B で閉じる', await kind() === null, String(await kind()));
      return;
    }
    const press = (selector) => (options.hasTouch ? page.locator(selector).first().tap() : page.locator(selector).first().click());
    const outside = (selector) => page.evaluate((s) => [...document.querySelectorAll(s)].filter((n) => n.checkVisibility()).filter((n) => {
      const r = n.getBoundingClientRect();
      return r.left < -1 || r.top < -1 || r.right > innerWidth + 1 || r.bottom > innerHeight + 1 || n.scrollWidth > n.clientWidth + 1;
    }).map((n) => n.innerText || n.ariaLabel), selector);
    const labels = await page.evaluate(() => [...document.querySelectorAll('.hud-menu .btn')].filter((n) => n.checkVisibility()).map((n) => n.ariaLabel));
    const want = ['カメラを左に回転', 'カメラを右に回転', ...(options.hasTouch ? [] : ['一人称視点 ⇔ 三人称視点']), '建築', '持ち物', 'マップ', '音を消す', 'メニュー', 'オプション'];
    check('右上のボタンの顔ぶれと並び', labels.join() === want.join(), labels.join());
    check('右上のボタンが画面の中', (await outside('.hud-menu .btn')).length === 0, (await outside('.hud-menu .btn')).join());
    const rows = await page.evaluate(() => new Set([...document.querySelectorAll('.hud-menu .btn')].filter((n) => n.checkVisibility()).map((n) => Math.round(n.getBoundingClientRect().top))).size);
    if (name !== 'iPad') check('1列に収まる', rows === 1, String(rows));

    await press('.btn--menu');
    await page.waitForTimeout(500);
    check('中身は7つ', (await page.evaluate(() => [...document.querySelectorAll('.menu-grid .btn')].map((n) => n.innerText.trim()))).join() === ITEMS.join());
    check('メニューが画面の中・文字が切れない', (await outside('.panel, .menu-grid .btn')).length === 0, (await outside('.panel, .menu-grid .btn')).join());
    if (process.env.OUT_DIR) await page.screenshot({ path: `${process.env.OUT_DIR}/top-menu-${name}.png` });
    check('開いただけでは止まらない', await page.evaluate(() => !game.pause.paused && !game.loop.paused));
    await press('.menu-grid .btn--primary');
    check('ゲームに戻る', await until(() => !game.panels.isOpen && document.querySelector('.panel-overlay').hidden));
    for (const [label, panel] of [['セーブ', 'save'], ['電力', 'power'], ['図鑑', 'codex'], ['ヒント集', 'howto'], ['クリエイティブ', 'creative']]) {
      await press('.btn--menu');
      await press(`.menu-grid .btn:has-text("${label}")`);
      check(`${label}を開く`, await kind() === panel, String(await kind()));
      await press('.panel__close');
      await until(() => document.querySelector('.panel-overlay').hidden);
    }
    await press('.btn--menu');
    await press('.menu-grid .btn:has-text("一時停止")');
    check('一時停止で止まる', await until(() => game.pause.paused && !game.panels.isOpen && document.querySelector('.pause-dialog').checkVisibility()));
    await press('.pause-dialog .btn:has-text("オプションを開く")');
    await press('.options-quick .btn:has-text("メニュー")');
    check('止めている間もメニューを開け、一時停止は押せない', await kind() === 'menu' && await page.evaluate(() => document.querySelector('.menu-grid .btn').disabled));
    await press('.menu-grid .btn--primary');
    check('閉じると一時停止の画面に戻る', await until(() => game.pause.paused && document.querySelector('.pause-dialog').checkVisibility()));
    await press('.pause-dialog .btn--primary');
    await press('.btn--options');
    const quick = await page.evaluate(() => [...document.querySelectorAll('.options-quick .btn')].map((n) => n.innerText.trim()));
    check('オプションの上は3つ', quick.join() === 'ゲームに戻る,メニュー,タイトルに戻る', quick.join());
  }));
  await browser.close();
  console.log(fails ? `${fails} 件失敗` : '全部 OK');
  process.exit(fails ? 1 : 0);
})();
