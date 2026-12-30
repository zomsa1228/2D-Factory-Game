// 流れ始めた BGM の曲名が右端の上寄りに5秒出る（2.110.0、仕様 #868）の確認。使い方: python3 -m http.server 8765 を起動してから node tests/bgm-title.js
// SCREEN=PC|スマホ横|スマホ縦 で1つの画面だけ試せる
const { chromium, devices } = require('playwright');
const OUT = process.env.OUT_DIR;
const SCREENS = [['PC', { viewport: { width: 1280, height: 720 } }], ['スマホ横', devices['iPhone 13 landscape']], ['スマホ縦', devices['iPhone 13']]];

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
  let fails = 0;
  // 秒数を測るので、画面は1つずつ動かす（同時だと描画の重さで5秒の計りが遅れる）
  for (const [screen, options] of SCREENS.filter(([name]) => !process.env.SCREEN || name === process.env.SCREEN)) {
    const check = (name, ok, extra = '') => { console.log(`${ok ? 'OK  ' : 'FAIL'} ${screen}: ${name} ${extra}`); if (!ok) fails += 1; };
    const page = await (await browser.newContext(options)).newPage();
    await require('./no-talk')(page);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    if (OUT) await page.addInitScript(() => { window.OUT_SHOTS = true; });
    await page.route('https://fonts.**', (route) => route.abort());
    await page.goto(`${process.env.BASE_URL || 'http://localhost:8765/'}index.html?creative=1&title=0&seed=12345`);
    await page.waitForFunction(() => window.game?.hud && window.game.loop?.tickCount > 5, null, { timeout: 120000 });
    await page.evaluate(() => {
      game.loadGuard.config.sustainSeconds = 1e9;
      // 描画を粗くして、ソフトウェア描画の遅さで秒数がずれないようにする
      BABYLON.EngineStore.LastCreatedEngine.setHardwareScalingLevel(window.OUT_SHOTS ? 1 : 8);
      window.shown = [];
      const node = document.querySelector('.bgm-title');
      new MutationObserver(() => window.shown.push({ at: performance.now(), hidden: node.hidden, name: node.textContent })).observe(node, { attributes: true, attributeFilter: ['hidden'] });
    });
    for (const selector of ['.landing-skip', '.logi-comms__skip', '.hub-guide__close, .hub-guide .ui-close-x']) {
      const node = page.locator(selector).first();
      if (await node.isVisible().catch(() => false)) await node.dispatchEvent('click');
      await page.waitForTimeout(400);
    }
    // 画面の操作に当たらない所を押して音を出せるようにする
    await page.keyboard.press('F9');
    check('Hub を建てる前は出ない', await page.evaluate(() => document.querySelector('.bgm-title').hidden && !window.shown.length));

    /** 曲名と通知の、出てくる動きが終わるまで待つ */
    const settled = () => page.evaluate(() => Promise.all([...document.querySelectorAll('.toast')].flatMap((node) => node.getAnimations()).map((a) => a.finished.catch(() => {}))).then(() => {}));
    const play = (biome) => page.evaluate((id) => { game.bgm.hubSeen = true; game.story.currentBiome = () => id; }, biome);
    const visible = (name) => page.waitForFunction((want) => { const node = document.querySelector('.bgm-title'); return !node.hidden && node.textContent.trim() === want; }, name, { timeout: 40000, polling: 100 }).then(() => true, () => false);
    await play('plains');
    check('曲が始まると曲名が出る', await visible('Grassland 2'));
    await settled();
    /** 画面の中にあり、右寄りで、ほかの見えている表示やボタンに重ならない */
    const place = () => page.evaluate(() => {
      const box = document.querySelector('.bgm-title').getBoundingClientRect();
      const hits = [...document.querySelectorAll('.hud-menu .btn, .touch-btn, .touch-controls button, .hud-task, .hud-clock, .build-palette, .hud-toasts .toast:not(.bgm-title), .compass-bar')]
        .filter((node) => node.checkVisibility({ visibilityProperty: true })).filter((node) => { const r = node.getBoundingClientRect(); return r.width && r.left < box.right - 1 && r.right > box.left + 1 && r.top < box.bottom - 1 && r.bottom > box.top + 1; }).map((node) => node.className);
      return { left: Math.round(box.left), top: Math.round(box.top), right: Math.round(box.right), bottom: Math.round(box.bottom), w: innerWidth, h: innerHeight, hits };
    });
    let at = await place();
    check('右端の上寄りで、ほかの表示に重ならない', at.right <= at.w && at.left > at.w / 2 && at.bottom < at.h / 2 && !at.hits.length, JSON.stringify(at));
    if (OUT) await page.screenshot({ path: `${OUT}/bgm-title_${screen}.png` });
    await page.waitForFunction(() => document.querySelector('.bgm-title').hidden, null, { timeout: 15000 });
    const seconds = await page.evaluate(() => (window.shown.at(-1).at - window.shown.at(-2).at) / 1000);
    check('約5秒で消える', seconds > 4.9 && seconds < 7, seconds.toFixed(1));

    // 同じ曲の繰り返しでは出ない
    const before = await page.evaluate(() => { const deck = game.bgm.decks.find((d) => d.live); deck.audio.currentTime = deck.audio.duration - 0.3; return window.shown.length; });
    await page.waitForFunction(() => { const t = game.bgm.decks.find((d) => d.live).audio.currentTime; return t > 0.5 && t < 20; }, null, { timeout: 20000 });
    check('同じ曲の繰り返しでは出ない', await page.evaluate((n) => window.shown.length === n, before));

    // 建築中に、いちばん長い曲名へ替わったとき。通知と同時でも重ならない
    await page.evaluate(() => { game.buildMode.enter(); });
    await play('wetland');
    check('曲が替わると、その曲名が出る（建築中）', await visible('Call Me Again'), String(await page.evaluate(() => game.buildMode.active)));
    await page.evaluate(() => game.hud.toast('保存しました'));
    await settled();
    at = await place();
    check('建築中も、ほかの表示に重ならない', at.right <= at.w && at.left >= 0 && !at.hits.length, JSON.stringify(at));
    if (OUT) await page.screenshot({ path: `${OUT}/bgm-title_${screen}_build.png` });

    // 聞こえない設定の間は出さない
    const quiet = await page.evaluate(async () => {
      const result = [];
      const node = document.querySelector('.bgm-title');
      const { audio, hud } = game;
      const attempt = () => { node.hidden = true; hud.showBgmTitle('Overflow'); result.push(node.hidden); };
      audio.setBusMuted('music', true); attempt(); audio.setBusMuted('music', false);
      audio.setMuted(true); attempt(); audio.setMuted(false);
      const volume = audio.settings.music;
      audio.setVolume('music', 0); attempt(); audio.setVolume('music', volume);
      attempt();
      return result;
    });
    check('ミュート・音量0では出ず、戻すと出る', JSON.stringify(quiet) === '[true,true,true,false]', JSON.stringify(quiet));
    check('エラーなし', errors.length === 0, errors.join(' / '));
    await page.close();
  }
  await browser.close();
  process.exit(fails ? 1 : 0);
})();
