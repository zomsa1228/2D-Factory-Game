// 一時停止（#734）と電力の画面（#722）。使い方: python3 -m http.server 8765 を起動してから node tests/pause-power.js
const { chromium, devices } = require('playwright');
const OUT = process.env.OUT_DIR || '.';
const ONLY = process.env.ONLY?.split(',');
const TARGETS = [
  ['PC', { viewport: { width: 1280, height: 760 } }],
  ['iPhone13', devices['iPhone 13']], ['iPhone13横', devices['iPhone 13 landscape']],
  ['iPhoneSE', devices['iPhone SE']], ['iPhoneSE横', devices['iPhone SE landscape']],
  ['Pixel7', devices['Pixel 7']], ['Pixel7横', devices['Pixel 7 landscape']],
  ['iPadMini', devices['iPad Mini']], ['iPadMini横', devices['iPad Mini landscape']],
];
(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
  let fails = 0;
  const check = (name, ok, extra = '') => { console.log(`${ok ? 'OK  ' : 'FAIL'} ${name} ${ok ? '' : extra}`); if (!ok) fails += 1; };
  for (const [name, options] of TARGETS.filter(([n]) => !ONLY || ONLY.includes(n))) {
    console.log(`--- ${name}`);
    const context = await browser.newContext(options);
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.route('https://fonts.**', (route) => route.abort());
    await page.goto(`${process.env.BASE_URL || 'http://localhost:8765/'}index.html?title=0&seed=12345&creative=1`);
    await page.waitForFunction(() => window.game?.hud && window.game.player, null, { timeout: 60000 });
    await page.waitForTimeout(2500);
    await page.keyboard.press('Shift');
    const touch = Boolean(options.hasTouch);
    const press = (selector) => (touch ? page.locator(selector).first().tap() : page.locator(selector).first().click());
    const paused = () => page.evaluate(() => game.pause.paused);
    const inside = (selector) => page.evaluate((s) => [...document.querySelectorAll(s)].filter((n) => n.checkVisibility()).every((n) => {
      const r = n.getBoundingClientRect();
      return r.left >= -1 && r.right <= innerWidth + 1 && r.top >= -1 && r.bottom <= innerHeight + 1;
    }), selector);

    // 発電機・電柱・製作機を、離れた2か所に作る
    await page.evaluate(() => {
      if (game.loadGuard?.config) game.loadGuard.config.sustainSeconds = 1e9;
      game.story.fire = () => {}; // Logi の会話の間は時間が止まるので、出さない
      const { factory } = game;
      const put = (type, near) => {
        for (let r = 0; r < 60; r += 1) for (let dx = -r; dx <= r; dx += 1) for (const dz of [-r, r]) {
          const result = factory.place(type, near.x + dx, near.z + dz, 0, null, { free: true });
          if (result?.ok) return result.building;
        }
        throw new Error(`${type} を置けない`);
      };
      window.link = (a, b) => factory.place('power_wire', Math.round(a.x), Math.round(a.z), 0, null, { free: true, ends: [a.id, b.id] });
      const recipe = [...game.data.recipes.values()].find((r) => (r.machine ?? r.building ?? r.madeIn) === 'constructor' || r.machines?.includes('constructor'));
      const grid = (dx) => {
        const near = { x: Math.round(game.player.position.x) + dx, z: Math.round(game.player.position.z) + 8 };
        const generator = put('biomass_burner', near);
        const pole = put('power_pole', { x: generator.x + 3, z: generator.z });
        const maker = put('constructor', { x: generator.x + 6, z: generator.z });
        window.link(generator, pole);
        window.link(pole, maker);
        factory.setRecipe(maker, recipe.id);
        for (const input of recipe.inputs) maker.inputs[input.item] = 5000;
        generator.fuel = { item: 'wood', amount: 60 };
        return { generator, pole, maker };
      };
      window.grids = [grid(-14), grid(14)];
    });
    await page.waitForFunction(() => window.grids[0].maker.running, null, { timeout: 20000 });

    /* ---- 一時停止 ---- */
    const snapshot = () => page.evaluate(() => JSON.stringify([game.loop.tickCount, game.dayClock.minutes, game.player.position.x, window.grids[0].generator.fuelEnergy, window.grids[0].maker.output?.amount]));
    if (touch) {
      await page.evaluate(() => game.panels.open('options'));
      await page.waitForTimeout(300);
      await press('.options-quick .btn:has-text("一時停止")');
    } else await page.keyboard.press('p');
    await page.waitForFunction(() => game.pause.paused, null, { timeout: 5000 }).catch(() => {});
    check('止まる', await paused());
    const before = await snapshot();
    await page.keyboard.down('w');
    await page.waitForTimeout(1200);
    await page.keyboard.up('w');
    check('止めている間は、工場・時刻・主人公が動かない', before === await snapshot(), `${before} ${await snapshot()}`);
    check('一時停止の画面が画面内に収まる', await inside('.pause-dialog, .pause-dialog button'));
    await page.screenshot({ path: `${OUT}/pause_${name}.png` });
    await press('.pause-dialog .btn:has-text("オプションを開く")');
    await page.waitForTimeout(700);
    check('オプションを開いている間は隠れ、止まったまま', await paused() && await page.evaluate(() => game.panels.isOpen && !document.querySelector('.pause-dialog').checkVisibility()));
    await press('.options-quick .btn--primary');
    await page.waitForTimeout(900);
    check('閉じると一時停止の画面に戻る', await paused() && await page.evaluate(() => document.querySelector('.pause-dialog').checkVisibility()));
    await press('.pause-dialog .btn:has-text("セーブする")');
    check('止めたままセーブできる', await page.evaluate(() => document.querySelector('.pause-dialog .save-status').textContent === '保存しました'));
    const until = await page.evaluate(() => { game.reloadState = { item: 'x', until: performance.now() + 5000 }; const left = game.reloadState.until - game.pause.pausedAt; return left; });
    await press('.pause-dialog .btn--primary');
    const left = await page.evaluate(() => { const v = game.reloadState ? game.reloadState.until - performance.now() : null; game.reloadState = null; return v; });
    check('待ち時間が止めていた分ずれる', left === null || Math.abs(left - until) < 1500, `${left} ${until}`);
    await page.waitForTimeout(1500);
    check('再開すると動く', !(await paused()) && before !== await snapshot());
    if (!touch) {
      await page.keyboard.press('p');
      await page.waitForTimeout(500);
      await page.keyboard.press('Escape');
      await page.waitForTimeout(500);
      check('P で止めて Esc で再開（オプションは開かない）', !(await paused()) && await page.evaluate(() => !game.panels.isOpen));
      await press('.btn--pause');
      await page.waitForTimeout(400);
      check('右上のボタンで止まる', await paused());
      await page.keyboard.press('p');
      await page.waitForTimeout(500);
      check('もう一度 P で再開', !(await paused()));
    } else check('スマホの右上のメニューに増えていない', await page.evaluate(() => !document.querySelector('.btn--pause').checkVisibility() && !document.querySelector('.btn--power').checkVisibility()));

    /* ---- 電力の画面 ---- */
    await page.evaluate(() => { for (let i = 0; i < 60 * 60 * 3; i += 1) game.factory.power.tick(); });
    await page.evaluate(() => { const g = window.grids[0].generator; g.fuel = null; g.fuelEnergy = 0; });
    await page.waitForFunction(() => game.factory.power.trippedCount === 1, null, { timeout: 15000 });
    await page.evaluate(() => { for (let i = 0; i < 60 * 40; i += 1) game.factory.power.tick(); });
    if (touch) {
      await page.evaluate(() => game.panels.open('options'));
      await page.waitForTimeout(300);
      await press('.options-quick .btn:has-text("電力")');
    } else await press('.btn--power');
    await page.waitForTimeout(500);
    const view = await page.evaluate(() => ({
      rows: [...document.querySelectorAll('.power-row')].map((n) => n.textContent),
      demand: document.querySelector('.power-chart__demand').getAttribute('d').length,
      stopped: document.querySelector('.power-chart__stopped').getAttribute('d').length,
      restart: document.querySelectorAll('.power-list .btn').length,
      wide: document.querySelector('.panel').scrollWidth - document.querySelector('.panel').clientWidth,
    }));
    check('電力網が2つ並び、止まっている方が先', view.rows.length === 2 && view.rows[0].includes('停止中') && view.rows[1].includes('正常'), JSON.stringify(view));
    check('グラフに線と停止の帯が出る', view.demand > 500 && view.stopped > 50, JSON.stringify(view));
    check('落ちた方だけに再開ボタン', view.restart === 1);
    check('横にはみ出さない', view.wide <= 1, String(view.wide));
    await page.screenshot({ path: `${OUT}/powerview_${name}.png` });
    const box = await page.locator('.power-chart__plot').boundingBox();
    if (touch) await page.touchscreen.tap(box.x + box.width * 0.85, box.y + box.height / 2);
    else await page.mouse.move(box.x + box.width * 0.85, box.y + box.height / 2);
    await page.waitForTimeout(200);
    if (!touch) check('指した時刻の値が出る', await page.evaluate(() => document.querySelector('.power-chart__time').textContent.includes('前')));
    await press('.power-list li:nth-child(2) .power-row');
    await page.waitForTimeout(200);
    check('選ぶとグラフが変わる', await page.evaluate(() => document.querySelector('.power-chart h3').textContent === `電力網${game.factory.power.networkAt(window.grids[1].maker).number}`));
    // つなぐ・切るときの履歴の引き継ぎ
    const inherit = await page.evaluate(() => {
      const { power } = game.factory;
      const [a, b] = window.grids;
      const before = [power.networkAt(a.maker), power.networkAt(b.maker)].map((n) => [n.number, n.history.length]);
      const wire = window.link(a.pole, b.pole);
      const joined = power.networkAt(a.maker);
      const one = [power.list().length, joined.number, joined.history.length];
      game.factory.remove(wire.building.id);
      const after = [power.networkAt(a.maker), power.networkAt(b.maker)].map((n) => [n.number, n.history.length]);
      return { before, one, after };
    });
    check('まとめても分けても、片方が番号と履歴を引き継ぐ', inherit.one[0] === 1 && inherit.one[2] >= 90 && inherit.after.some(([n, l]) => n === inherit.one[1] && l >= 90) && inherit.after[0][0] !== inherit.after[1][0], JSON.stringify(inherit));
    await page.evaluate(() => game.panels.open('machine', window.grids[1].maker.id));
    await page.waitForTimeout(400);
    await press('.power-block .btn:has-text("電力グラフを見る")');
    await page.waitForTimeout(300);
    check('設備の画面から、その電力網のグラフが開く', await page.evaluate(() => document.querySelector('.power-chart h3')?.textContent === `電力網${game.factory.power.networkAt(window.grids[1].maker).number}`));
    check('例外なし', errors.length === 0, errors.join(' / '));
    await context.close();
  }
  await browser.close();
  console.log(fails ? `${fails}件 FAIL` : 'すべて OK');
  process.exit(fails ? 1 : 0);
})();
