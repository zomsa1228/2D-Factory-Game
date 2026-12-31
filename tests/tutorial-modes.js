// ニューゲームの「チュートリアル」3つ（案内あり／案内なし／スキップ）の確認。使い方: python3 -m http.server 8765 を起動してから node tests/tutorial-modes.js
const { chromium, devices } = require('playwright');
const BASE = process.env.BASE_URL || 'http://localhost:8765/';
const TARGETS = [['PC', { viewport: { width: 1280, height: 760 } }], ['縦', devices['iPhone 13']], ['横', devices['iPhone 13 landscape']]];

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  let fails = 0;
  const check = (name, ok, extra = '') => { console.log(`${ok ? 'OK  ' : 'FAIL'} ${name} ${ok ? '' : JSON.stringify(extra)}`); if (!ok) fails += 1; };
  const errors = [];
  const ready = async (page) => {
    await page.waitForFunction(() => window.game?.hud && window.game.player && window.game.loop?.tickCount > 3, null, { timeout: 120000 });
    await page.evaluate(() => { game.loadGuard.config.sustainSeconds = 1e9; });
  };
  const start = async (mode, options) => {
    const page = await (await browser.newContext({ ...options, serviceWorkers: 'block' })).newPage();
    page.on('pageerror', (error) => errors.push(error.message));
    await page.route('https://fonts.**', (route) => route.abort());
    await page.goto(`${BASE}index.html`);
    await page.locator('.title-menu__item:nth-child(1)').dispatchEvent('click');
    await page.waitForSelector('.title-newgame__start');
    const names = await page.locator('[data-tutorial] .title-size__name').allTextContents();
    check(`${mode}: 3つが順に並ぶ`, names.join() === '案内あり,案内なし,スキップ', names);
    await page.locator('#title-seed').fill('12345');
    await page.locator(`[data-tutorial="${mode}"]`).click();
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/title-${mode}.png` });
    await page.locator('.title-newgame__start').click();
    await ready(page);
    return page;
  };
  /** 着陸シーンを終え、案内が出る状態（Hub を建てる前と、0-1 の間）を順に見る */
  const lesson = (page) => page.evaluate(async () => {
    const wait = (ms) => new Promise((done) => { setTimeout(done, ms); });
    const seen = () => ({
      card: !game.tutorialGuide.root.hidden,
      marker: !game.tutorialGuide.marker.hidden,
      lit: game.tutorialGuide.lit.size,
      reopen: Boolean(document.querySelector('.hud-task__guide')),
      task: document.querySelector('.hud-task__title')?.textContent ?? '',
      done: game.hub.history.length,
      inTutorial: game.hub.inTutorial,
    });
    game.landing?.skip?.();
    game.landing = null;
    game.introPending = false;
    game.story.fire = () => {};
    game.logiComms.clear();
    game.ensureHubSource();
    await wait(1200);
    const before = seen();
    game.startWithHub();
    game.hud.renderTask();
    await wait(1200);
    return { before, after: seen() };
  });

  const only = process.env.ONLY; // ONLY=スキップ などで1つだけ
  await Promise.all(TARGETS.filter(([name]) => !only || only === name).map(async ([name, options]) => {
    const page = await start('plain', options);
    const begin = await page.evaluate(() => ({ landing: Boolean(game.landing || game.introPending), core: Boolean(game.factory.giantHub.core), wood: game.inventory.count('wood'), sword: game.inventory.count('sword') }));
    check(`${name}・案内なし: 木材も剣も持たずに始まる`, !begin.wood && !begin.sword, begin);
    check(`${name}・案内なし: 着陸から始まり、Hub は無い`, begin.landing && !begin.core, begin);
    const s = await lesson(page);
    for (const [label, at] of [['Hub の前', s.before], ['0-1', s.after]]) {
      check(`${name}・案内なし・${label}: 札・光る印・「手順を見る」が無く、課題は出る`, !at.card && !at.marker && !at.lit && !at.reopen && at.task && at.inTutorial && !at.done, at);
    }
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/plain-${name}.png` });
    if (name !== 'PC') { await page.context().close(); return; }
    await page.evaluate(() => { game.story.introDone = true; game.saveSystem.saveToBrowser(); });
    await page.goto(`${BASE}index.html?title=0`);
    await ready(page);
    const again = await page.evaluate(async () => {
      await new Promise((done) => { setTimeout(done, 1200); });
      return { off: game.hub.guide.off, card: !game.tutorialGuide.root.hidden, reopen: Boolean(document.querySelector('.hud-task__guide')), inTutorial: game.hub.inTutorial };
    });
    check('案内なし: 保存して開き直しても案内が出ない', again.off && !again.card && !again.reopen && again.inTutorial, again);
    await page.evaluate(() => game.panels.open('save'));
    const options2 = await page.locator('#new-world-tutorial option').allTextContents();
    check('ゲーム中の「新しいワールド」も同じ3つ', options2.join() === '案内あり（課題と案内）,案内なし（課題だけ）,スキップ（Hub完成から）', options2);
    await page.context().close();
  }));

  if (!only || only === '案内あり') {
    const page = await start('guided', TARGETS[0][1]);
    const held = await page.evaluate(() => game.inventory.count('wood') + game.inventory.count('sword'));
    check('案内あり: 木材も剣も持たずに始まる', held === 0, held);
    const guided = await lesson(page);
    check('案内あり: 今までどおり案内の札が出る', guided.before.card && guided.after.card && guided.after.inTutorial, guided);
    await page.context().close();
  }
  if (!only || only === 'スキップ') {
    const skip = await start('skip', TARGETS[0][1]);
    const skipped = await skip.evaluate(() => ({ core: Boolean(game.factory.giantHub.core), landing: Boolean(game.landing), inTutorial: game.hub.inTutorial, card: !game.tutorialGuide.root.hidden, sword: game.inventory.count('sword'), wood: game.inventory.count('wood') }));
    check('スキップ: Hub があり、課題は終えた扱い', skipped.core && !skipped.landing && !skipped.inTutorial && !skipped.card, skipped);
    check('スキップ: 剣を1本持ち、木材は無い', skipped.sword === 1 && skipped.wood === 0, skipped);
  }
  check('エラーが出ない', !errors.length, errors);
  await browser.close();
  process.exit(fails ? 1 : 0);
})();
