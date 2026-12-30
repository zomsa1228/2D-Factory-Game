// 電力不足で止まったときの通知と画面の表示と再開ボタン（#707・#672）。使い方: python3 -m http.server 8765 を起動してから node tests/power-alert.js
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
  const check = (name, ok, extra = '') => { console.log(`${ok ? 'OK  ' : 'FAIL'} ${name} ${extra}`); if (!ok) fails += 1; };
  for (const [name, options] of TARGETS.filter(([n]) => !ONLY || ONLY.includes(n))) {
    console.log(`--- ${name}`);
    const context = await browser.newContext(options);
    const page = await context.newPage();
    await require('./no-talk')(page);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.route('https://fonts.**', (route) => route.abort());
    await page.goto(`${process.env.BASE_URL || 'http://localhost:8765/'}index.html?title=0&seed=12345&creative=1`);
    await page.waitForFunction(() => window.game?.hud && window.game.player, null, { timeout: 60000 });
    await page.waitForTimeout(3000);
    await page.keyboard.press('Shift'); // 最初の操作で音が使えるようになる
    await page.waitForTimeout(500);
    // 発電機1台・電柱・製作機を、離れた2か所に作る。燃料は入れない
    const setup = await page.evaluate(() => {
      if (game.loadGuard?.config) game.loadGuard.config.sustainSeconds = 1e9;
      window.toasts = [];
      window.sounds = [];
      const toast = game.hud.toast.bind(game.hud);
      game.hud.toast = (...args) => { window.toasts.push(args[0]); toast(...args); };
      const play = game.audio.play.bind(game.audio);
      game.audio.play = (id, ...rest) => { window.sounds.push(id); return play(id, ...rest); };
      const { factory } = game;
      const put = (type, near, extra) => {
        for (let r = 0; r < 60; r += 1) for (let dx = -r; dx <= r; dx += 1) for (const dz of [-r, r]) {
          const result = factory.place(type, near.x + dx, near.z + dz, 0, null, { free: true, ...extra });
          if (result?.ok) return result.building;
        }
        throw new Error(`${type} を置けない`);
      };
      const link = (a, b) => factory.place('power_wire', Math.round(a.x), Math.round(a.z), 0, null, { free: true, ends: [a.id, b.id] });
      const grid = (dx) => {
        const near = { x: Math.round(game.player.position.x) + dx, z: Math.round(game.player.position.z) + 8 };
        const generator = put('biomass_burner', near);
        const pole = put('power_pole', { x: generator.x + 3, z: generator.z });
        const maker = put('constructor', { x: generator.x + 6, z: generator.z });
        const links = [link(generator, pole), link(pole, maker)].map((r) => r?.ok);
        return { generator, maker, links };
      };
      window.grids = [grid(-14), grid(14)];
      return window.grids.map((g) => g.links);
    });
    check('電力網を2つ作れた', setup.flat().every(Boolean), JSON.stringify(setup));
    const state = () => page.evaluate(() => {
      const node = document.querySelector('.power-alert');
      const r = node.getBoundingClientRect();
      return { shown: !node.hidden && r.width > 0, text: node.textContent, inside: r.left >= 0 && r.right <= innerWidth && r.top >= 0, stopped: game.factory.power.stoppedNetworks, toasts: window.toasts.filter((t) => t.includes('電力不足')).length };
    });
    const work = (count) => page.evaluate((n) => {
      window.grids.slice(0, n).forEach(({ maker }) => {
        const recipe = [...game.data.recipes.values()].find((r) => (r.machine ?? r.building ?? r.madeIn) === 'constructor' || r.machines?.includes('constructor'));
        game.factory.setRecipe(maker, recipe.id);
        for (const input of recipe.inputs) maker.inputs[input.item] = 50;
      });
    }, count);
    let now = await state();
    check('材料が無くて動かない間は出ない', !now.shown && now.stopped === 0, JSON.stringify(now));
    const fuel = (amount) => page.evaluate((n) => window.grids.forEach(({ generator }) => {
      generator.fuel = n ? { item: 'wood', amount: n } : null;
      if (!n) generator.fuelEnergy = 0;
    }), amount);
    const until = (test) => page.waitForFunction(test, null, { timeout: 15000 }).catch(() => {});
    const press = (selector) => (options.hasTouch ? page.locator(selector).first().tap() : page.locator(selector).first().click());
    const restartShown = () => page.evaluate(() => Boolean(document.querySelector('.power-alert__restart')?.checkVisibility()));
    await work(1);
    await until(() => !document.querySelector('.power-alert').hidden);
    now = await state();
    check('燃料が無いと表示と通知が出る', now.shown && now.toasts === 1, JSON.stringify(now));
    check('まだ動いたことが無い電力網には再開ボタンを出さない', !(await restartShown()));
    await fuel(50);
    await until(() => document.querySelector('.power-alert').hidden);
    check('初めての発電はそのまま動く', !(await state()).shown);
    await fuel(0);
    await until(() => game.factory.power.trippedCount === 1 && !document.querySelector('.power-alert').hidden);
    now = await state();
    check('動いていた電力網が落ちたら表示・通知・再開ボタン', now.shown && now.inside && now.toasts === 2 && await restartShown(), JSON.stringify(now));
    await page.waitForTimeout(700);
    // 重なり: 課題・右上のメニュー・コンパス・時計・通知
    const overlaps = () => page.evaluate(() => {
      const a = document.querySelector('.power-alert').getBoundingClientRect();
      return ['.hud-task', '.hud-menu .btn', '.compass-bar', '.hud-clock--mobile', '.hud-topright__row', '.hud-toasts', '.build-palette', '.build-camera', '.hud-prompt', '.sonar-status', '.shuttle-banner', '.logi-comms__card', '.fps-btn'].filter((s) => [...document.querySelectorAll(s)].some((n) => {
        if (!n.checkVisibility()) return false;
        const b = n.getBoundingClientRect();
        return b.width && b.left < a.right - 1 && b.right > a.left + 1 && b.top < a.bottom - 1 && b.bottom > a.top + 1;
      }));
    });
    await page.evaluate(() => game.hud.toast('通知の位置の確認'));
    await page.waitForTimeout(400);
    let hit = await overlaps();
    check('ほかの表示と重ならない', hit.length === 0, hit.join(' '));
    await page.screenshot({ path: `${OUT}/power_${name}.png` });
    await page.evaluate(() => game.toggleBuildMode());
    await page.waitForTimeout(900);
    hit = await overlaps();
    check('建築中も重ならない', hit.length === 0, hit.join(' '));
    await page.screenshot({ path: `${OUT}/power_${name}_build.png` });
    await page.evaluate(() => game.toggleBuildMode());
    await press('.power-alert__restart');
    await page.waitForTimeout(300);
    check('電力が足りないと再開しない', await page.evaluate(() => game.factory.power.trippedCount === 1 && window.toasts.at(-1).includes('再開できません')));
    await fuel(50);
    await page.waitForTimeout(1500);
    check('燃料を足しても自動では再開しない', await page.evaluate(() => game.factory.power.trippedCount === 1 && !window.grids[0].maker.powered && window.grids[0].generator.fuel.amount === 50));
    check('落ちた印がセーブに残る', await page.evaluate(() => game.factory.toJSON().buildings.filter((b) => b.tripped).length === 2));
    await press('.power-alert__restart');
    await until(() => document.querySelector('.power-alert').hidden);
    check('押すと再開する', await page.evaluate(() => window.grids[0].maker.powered && game.factory.power.trippedCount === 0));
    await work(2);
    await until(() => window.grids[1].maker.energized && window.grids[1].maker.running);
    await fuel(0);
    await until(() => game.factory.power.trippedCount === 2 && game.hud.powerStopped === 2);
    now = await state();
    check('2つ落ちたら数が出る', now.text.includes('2か所'), JSON.stringify(now));
    await fuel(50);
    await press('.power-alert__restart');
    await page.waitForTimeout(500);
    const rows = await page.locator('.power-restart li').count();
    check('2つ以上なら選ぶ画面が開く', rows === 2, String(rows));
    await page.screenshot({ path: `${OUT}/power_${name}_list.png` });
    await press('.power-restart .btn');
    await until(() => game.factory.power.trippedCount === 1);
    check('選んだ電力網だけ再開する', await page.evaluate(() => game.factory.power.trippedCount === 1));
    await page.evaluate(() => game.panels.open('machine', window.grids.find((g) => g.maker.tripped).maker.id));
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${OUT}/power_${name}_machine.png` });
    await press('.power-stopped .btn');
    await until(() => document.querySelector('.power-alert').hidden);
    check('設備の画面からも再開できる', await page.evaluate(() => game.factory.power.trippedCount === 0));
    await page.waitForTimeout(900);
    const sounds = await page.evaluate(() => window.sounds.filter((s) => ['alarm', 'powerDown', 'powerUp'].includes(s)).join());
    check('音（警報→落ちる音→入る音）', sounds === Array(3).fill('alarm,powerDown,powerUp').join(), sounds);
    check('例外なし', errors.length === 0, errors.join(' / '));
    await context.close();
  }
  await browser.close();
  console.log(fails ? `${fails}件 FAIL` : 'すべて OK');
  process.exit(fails ? 1 : 0);
})();
