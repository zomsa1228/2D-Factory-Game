// 草原は Grassland 2、丘陵は Overflow が流れる（2.78.0）の確認。使い方: python3 -m http.server 8765 を起動してから node tests/bgm-plains.js
const { chromium } = require('playwright');

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
  const page = await (await browser.newContext({ viewport: { width: 640, height: 400 } })).newPage();
  let fails = 0;
  const check = (name, ok, extra = '') => { console.log(`${ok ? 'OK  ' : 'FAIL'} ${name} ${extra}`); if (!ok) fails += 1; };
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('https://fonts.**', (route) => route.abort());
  await page.goto(`${process.env.BASE_URL || 'http://localhost:8765/'}index.html?title=0&seed=12345`);
  await page.waitForFunction(() => window.game?.bgm && window.game.hud, null, { timeout: 90000 });
  await page.mouse.click(320, 5);
  await page.evaluate(() => { window.game.bgm.hubSeen = true; });
  for (const [biome, name] of [['plains', 'Grassland 2'], ['hills', 'Overflow'], ['plains', 'Grassland 2']]) {
    await page.evaluate((id) => { window.game.story.currentBiome = () => id; }, biome);
    const ok = await page.waitForFunction((want) => {
      const { bgm } = window.game;
      const deck = bgm.decks.find((d) => d.live);
      return bgm.nowPlaying === want && deck.gain.gain.value > 0.6 && !deck.audio.paused && deck.audio.currentTime > 1;
    }, name, { timeout: 30000 }).then(() => true, () => false);
    const state = await page.evaluate(() => { const { bgm } = window.game; const d = bgm.decks.find((x) => x.live); return { playing: bgm.nowPlaying, seconds: d?.audio.duration, loop: d?.audio.loop, sources: Object.fromEntries(bgm.sources) }; });
    check(`${biome}: ${name}`, ok && Object.values(state.sources).every((s) => s === 'zs'), JSON.stringify(state));
  }
  check('エラーなし', errors.length === 0, errors.join(' / '));
  await browser.close();
  process.exit(fails ? 1 : 0);
})();
