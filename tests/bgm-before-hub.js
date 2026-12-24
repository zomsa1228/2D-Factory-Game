// Hub を建てるまで BGM を流さない（2.52.0）の確認。使い方: python3 -m http.server 8765 を起動してから node tests/bgm-before-hub.js
// Playwright が必要です（npm i playwright）。1つでも失敗したら終了コード 1
const { chromium } = require('playwright');

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
  let fails = 0;
  const check = (name, ok, extra = '') => { console.log(`${ok ? 'OK  ' : 'FAIL'} ${name} ${extra}`); if (!ok) fails += 1; };
  const page = await (await browser.newContext({ viewport: { width: 640, height: 400 } })).newPage();
  const errors = [];
  const music = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('request', (request) => { if (/\/music\//.test(request.url())) music.push(request.url()); });
  await page.route('https://fonts.**', (route) => route.abort());
  const open = async () => {
    await page.waitForFunction(() => window.game?.bgm && window.game.hud, null, { timeout: 90000 });
    await page.mouse.click(320, 5); // 音の準備（最初の操作）
    await page.evaluate(() => {
      const { audio } = window.game;
      window.meters = Object.fromEntries(['music', 'ambient'].map((id) => {
        const meter = audio.ctx.createAnalyser();
        audio.buses[id].connect(meter);
        return [id, meter];
      }));
    });
  };
  /** 秒数のあいだに実際に出た音の最大（系統ごと）と、鳴っている環境音 */
  const listen = (seconds) => page.evaluate(async (wait) => {
    const peak = { music: 0, ambient: 0 };
    const end = performance.now() + wait * 1000;
    while (performance.now() < end) {
      for (const id of Object.keys(peak)) {
        const data = new Float32Array(window.meters[id].fftSize);
        window.meters[id].getFloatTimeDomainData(data);
        for (const v of data) peak[id] = Math.max(peak[id], Math.abs(v));
      }
      await new Promise((resolve) => setTimeout(resolve, 40));
    }
    const { bgm, audio } = window.game;
    const loops = [...audio.loops].filter(([name, loop]) => ['wind', 'birds', 'waves'].includes(name) && loop.level > 0.01).map(([name]) => name).sort();
    return { ...peak, scene: bgm.sceneKey, playing: bgm.nowPlaying, loops: loops.join('+') };
  }, seconds);
  const show = (state) => JSON.stringify(state);

  await page.goto(`${process.env.BASE_URL || 'http://localhost:8765/'}index.html?title=0&seed=12345`);
  await open();
  let state = await listen(9);
  check('Hub の前: 曲は鳴らない', state.scene === 'before_hub' && !state.playing && state.music === 0 && music.length === 0, show(state));
  check('Hub の前: 風と鳥が鳴る', state.loops === 'birds+wind' && state.ambient > 0.01);

  await page.evaluate(() => { window.game.dayClock.minutes = 22 * 60; });
  state = await listen(5);
  check('夜: 風だけ', state.loops === 'wind' && state.music === 0, show(state));
  await page.evaluate(() => { window.game.dayClock.minutes = 9 * 60; });

  const placed = await page.evaluate(() => {
    const { game } = window;
    const pod = game.escapePod;
    if (pod) game.factory.remove(pod.id, { force: true });
    const { hub } = game.layout;
    return game.factory.place('hub', hub.x, hub.z, 0, null, { free: true })?.ok !== false && Boolean(game.hubBuilding);
  });
  check('Hub を建てる', placed);
  state = await listen(8);
  check('Hub の後: 曲が流れ、鳥は止まる', Boolean(state.playing) && state.music > 0.01 && state.loops === '', show(state));

  await page.evaluate(() => window.game.factory.remove(window.game.hubBuilding.id, { force: true }));
  state = await listen(6);
  check('Hub を撤去しても曲は続く', Boolean(state.playing) && state.music > 0.01, show(state));

  const saved = await page.evaluate(() => {
    const { game } = window;
    const { hub } = game.layout;
    game.factory.place('hub', hub.x, hub.z, 0, null, { free: true });
    return Boolean(game.hubBuilding) && game.saveSystem.saveToBrowser();
  });
  check('保存', Boolean(saved));
  await page.goto(`${process.env.BASE_URL || 'http://localhost:8765/'}index.html?title=0`);
  await open();
  state = await listen(9);
  check('Hub のあるセーブ: 初めから曲が流れる', (await page.evaluate(() => Boolean(window.game.hubBuilding))) && Boolean(state.playing) && state.music > 0.01, show(state));
  check('エラーなし', errors.length === 0, errors.join(' / '));
  await browser.close();
  process.exit(fails ? 1 : 0);
})();
