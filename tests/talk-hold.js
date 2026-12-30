// 2.102.0 会話の間は時間と操作を止め、画面のどこを押しても次へ進む。使い方: python3 -m http.server 8765 を起動してから node tests/talk-hold.js
const { chromium, devices } = require('playwright');
const OUT = process.env.OUT_DIR || '.';
const BASE = process.env.BASE_URL || 'http://localhost:8765/';
const TARGETS = [
  ['PC', { viewport: { width: 1280, height: 760 } }],
  ['スマホ縦', devices['iPhone 13']],
  ['スマホ横', devices['iPhone 13 landscape']],
];
(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  let fails = 0;
  const run = async ([label, options]) => {
    const check = (name, ok, extra = '') => { console.log(`${ok ? 'OK  ' : 'FAIL'} ${label}: ${name} ${ok ? '' : JSON.stringify(extra)}`); if (!ok) fails += 1; };
    const page = await (await browser.newContext(options)).newPage();
    page.on('pageerror', (error) => check('エラーが出ない', false, error.message));
    await page.route('https://fonts.**', (route) => route.abort());
    await page.goto(`${BASE}index.html?title=0&seed=12345&creative=1`);
    await page.waitForFunction(() => window.game?.hud && game.player && game.loop.tickCount > 5, null, { timeout: 120000 });
    await page.evaluate(() => {
      game.loadGuard.config.sustainSeconds = 1e9;
      game.story.fire = () => {}; // ほかの出来事の会話を混ぜない
      game.landing?.skip?.();
      game.logiComms.clear();
      window.ups = 0;
      game.useItemDown = () => { window.ups += 1; };
      window.talk = (count) => game.logiComms.enqueue(Array.from({ length: count }, (_, i) => ({ speaker: 'logi', name: 'Logi', text: `${i + 1}つめの確認用のお知らせです。工場も敵も止まっています。${i ? '長い文です。'.repeat(40) : ''}` })));
    });
    const touch = Boolean(options.hasTouch);
    const press = (x, y) => (touch ? page.touchscreen.tap(x, y) : page.mouse.click(x, y));
    const now = () => page.evaluate(() => ({ tick: game.loop.tickCount, x: game.player.position.x, z: game.player.position.z, minutes: game.dayClock.minutes, line: game.logiComms.current?.line.text[0] ?? null, all: game.logiComms.current ? game.logiComms.current.shown === game.logiComms.current.line.text.length : null, holding: game.logiComms.holding, ups: window.ups, panel: game.panels.isOpen, build: game.buildMode.active }));
    const holding = (on) => page.waitForFunction((want) => game.logiComms.holding === want, on, { timeout: 20000 });
    const { width, height } = page.viewportSize();
    const corner = [width * 0.5, height * 0.4]; // 脱出ポッドの上

    await page.evaluate(() => talk(2));
    await holding(true);
    const before = await now();
    if (!touch) await page.keyboard.down('w');
    await page.waitForTimeout(6000); // 前は数秒で自動で進んだ
    const after = await now();
    check('時間・主人公・時刻が止まり、自動では進まない', after.tick === before.tick && after.x === before.x && after.z === before.z && after.minutes === before.minutes && after.line === '1' && after.all, { before, after });
    check('進め方の案内が見える', await page.locator('.logi-comms__hint').isVisible());
    const box = await page.locator('.logi-comms__card').boundingBox();
    check('会話の札が画面に収まる', box.x >= 0 && box.x + box.width <= width && box.y >= 0 && box.y + box.height <= height, box);
    await page.screenshot({ path: `${OUT}/talk-${label}.png` });
    if (!touch) {
      for (const key of ['b', 'i', 'p', 'm']) await page.keyboard.press(key);
      await page.waitForTimeout(300);
      const keys = await now();
      check('ほかのキーは効かない', !keys.panel && !keys.build && keys.line === '1' && keys.holding && !(await page.evaluate(() => game.pause.paused)), keys);
      await page.keyboard.up('w');
    }
    await press(...corner);
    const outside = await now();
    check('枠の外を押すと次の会話へ進み、そこにある設備は開かない', outside.line === '2' && !outside.panel, outside);
    // 画面のボタンの上を押しても、ボタンは動かずに会話が進む。最後の1回の click もボタンに届かない
    const button = await page.evaluate(() => {
      const nodes = [...document.querySelectorAll('#ui-root button:not(.logi-comms__skip)')];
      const node = nodes.find((n) => { const r = n.getBoundingClientRect(); return r.width && n.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)); });
      window.pressed = 0;
      for (const type of ['pointerdown', 'click']) node.addEventListener(type, () => { window.pressed += 1; });
      const r = node.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2, label: node.textContent || node.ariaLabel };
    });
    await press(button.x, button.y);
    const full = await now();
    check('1回目で全文が出る', full.line === '2' && full.all, full);
    await press(button.x, button.y);
    await holding(false);
    const ended = await now();
    check('最後まで読むと終わり、下のボタンや攻撃は動かない', ended.line === null && ended.ups === 0 && !ended.panel && (await page.evaluate(() => window.pressed)) === 0, { ended, button });
    await page.waitForFunction((tick) => game.loop.tickCount > tick, ended.tick, { timeout: 20000 });
    await press(button.x, button.y);
    check('終わった後はボタンが押せる', (await page.evaluate(() => window.pressed)) > 0, button);
    await page.evaluate(() => { game.panels.close(); });

    // 画面を開いている間は待ち、閉じたら出る
    await page.evaluate(() => { game.panels.open('options'); talk(1); });
    await page.waitForTimeout(800);
    const waiting = await now();
    check('画面を開いている間は出さずに待つ', !waiting.holding && waiting.line === '1' && !(await page.locator('.logi-comms').isVisible()), waiting);
    await page.evaluate(() => game.panels.close());
    await holding(true);
    check('画面を閉じたら出る', await page.locator('.logi-comms').isVisible());
    await page.evaluate(() => game.logiComms.advance());
    await page.evaluate(() => game.logiComms.advance());
    await holding(false);

    if (!touch) {
      // 一人称: クリックで会話だけが進み、撃たない・見回さない
      await page.evaluate(() => { game.fpAim.canUse = () => true; window.fired = 0; game.fpTriggerDown = () => { window.fired += 1; }; Object.defineProperty(game.fpAim, 'firing', { get: () => true }); talk(1); });
      await holding(true);
      await page.waitForFunction(() => game.logiComms.current.shown === game.logiComms.current.line.text.length);
      await page.mouse.click(...corner);
      await holding(false);
      check('会話を進めるクリックで銃を撃たない', (await page.evaluate(() => window.fired)) === 0);
      await page.evaluate(() => talk(1));
      await holding(true);
      for (let i = 0; i < 2; i += 1) await page.keyboard.press('Enter');
      await holding(false);
      check('Enter でも進む', true);
      // コントローラーの A
      await page.evaluate(() => {
        window.pad = { id: 'Xbox', index: 0, connected: true, mapping: 'standard', axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })) };
        navigator.getGamepads = () => [window.pad];
        window.dispatchEvent(Object.assign(new Event('gamepadconnected'), { gamepad: window.pad }));
        talk(1);
      });
      await holding(true);
      for (let i = 0; i < 4 && (await now()).holding; i += 1) {
        await page.evaluate(() => { pad.buttons[0] = { pressed: true, value: 1 }; });
        await page.waitForTimeout(500);
        await page.evaluate(() => { pad.buttons[0] = { pressed: false, value: 0 }; });
        await page.waitForTimeout(500);
      }
      check('コントローラーの A でも進む', !(await now()).holding, await now());
    }
    await page.close();
  };
  await Promise.all(TARGETS.map((target) => run(target).catch((error) => { fails += 1; console.log('FAIL', target[0], error.message); })));
  await browser.close();
  console.log(fails ? `失敗 ${fails}` : '全部OK');
  process.exit(fails ? 1 : 0);
})();
