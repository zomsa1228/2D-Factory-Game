// スライディングの効果音。
// 使い方: python3 -m http.server 8765 を起動してから node tests/sliding-sound.js
// Playwright が必要です。1つでも失敗したら終了コード 1
const { chromium } = require('playwright');
const BASE = process.env.BASE_URL || 'http://localhost:8765/';

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
  let fails = 0;
  const check = (name, ok, extra = '') => { console.log(`${ok ? 'OK  ' : 'FAIL'} ${name} ${ok ? '' : JSON.stringify(extra)}`); if (!ok) fails += 1; };
  const errors = [];
  const page = await (await browser.newContext({ viewport: { width: 640, height: 360 }, serviceWorkers: 'block' })).newPage();
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('https://fonts.**', (route) => route.abort());
  await page.goto(`${BASE}index.html?title=0&seed=12345&creative=1&tutorial=0`);
  await page.waitForFunction(() => window.game?.hud && window.game.player && window.game.frameScheduler, null, { timeout: 90000 });
  await page.mouse.click(320, 180);
  await page.waitForFunction(() => game.audio.ctx?.state === 'running' && game.audio.ready('sliding'), null, { timeout: 20000 });
  const run = (jumpAt) => page.evaluate(async (at) => {
    const { game } = window;
    if (game.loadGuard?.config) game.loadGuard.config.sustainSeconds = 1e9;
    game.frameScheduler.stop();
    game.engine.getDeltaTime = () => 25;
    game.scene.render = () => {};
    const { audio, player } = game;
    const log = [];
    const { play, fadeOut } = audio;
    audio.play = function wrapped(name, options) { const made = play.call(this, name, options); log.push([name, player.moveState, Boolean(made)]); return made; };
    audio.fadeOut = function wrapped(...args) { log.push(['fadeOut', player.moveState, Boolean(args[0])]); return fadeOut.apply(this, args); };
    game.frame();
    player.velocity.set(7, 0, 0);
    game.moveDirection = { x: 1, z: 0 };
    const tick = player.tick.bind(player);
    player.tick = (dt) => tick(dt, { x: 1, z: 0 }, true); // 走り続ける入力
    for (let i = 0; i < 12; i += 1) game.frame();
    const before = log.length;
    player.queuedSlide = true;
    let frames = 0;
    for (let i = 0; i < 60; i += 1) {
      if (i === at) player.queuedJump = true;
      game.frame();
      if (player.isSliding) frames += 1;
    }
    delete player.tick;
    audio.play = play;
    audio.fadeOut = fadeOut;
    for (let i = 0; i < 40; i += 1) game.frame();
    return { frames, before: log.slice(0, before), after: log.slice(before) };
  }, jumpAt);
  const count = (list, name) => list.filter((entry) => entry[0] === name).length;

  const full = await run(-1);
  check('滑り始めに1回だけ鳴る', count(full.after, 'sliding') === 1 && full.after.find((e) => e[0] === 'sliding')[2] && count(full.before, 'sliding') === 0, full);
  check('滑っている間は足音が鳴らない', full.frames > 3 && !full.after.some((e) => e[0].startsWith('step') && e[1] === 'sliding'), full);
  check('滑り終わると音を止める', count(full.after, 'fadeOut') === 1 && full.after.find((e) => e[0] === 'fadeOut')[2], full);
  check('滑り終わったあとは足音が戻る', full.after.some((e) => e[0].startsWith('step')), full);
  const jump = await run(4);
  check('途中で跳んだら、そこで止める', jump.frames <= 5 && count(jump.after, 'sliding') === 1 && count(jump.after, 'fadeOut') === 1, jump);
  check('エラーが出ない', errors.length === 0, errors);
  await browser.close();
  process.exit(fails ? 1 : 0);
})();
