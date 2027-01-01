// Hub の周りの曲をやめ、Hub の外ではバイオーム（町があれば町）の曲にする（2.119.0）の確認。使い方: python3 -m http.server 8765 を起動してから node tests/bgm-hub-outside.js
const { chromium } = require('playwright');

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
  let fails = 0;
  const check = (name, ok, extra = '') => { console.log(`${ok ? 'OK  ' : 'FAIL'} ${name} ${extra}`); if (!ok) fails += 1; };
  const page = await (await browser.newContext({ viewport: { width: 640, height: 400 } })).newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('https://fonts.**', (route) => route.abort());
  const url = `${process.env.BASE_URL || 'http://localhost:8765/'}index.html?title=0&seed=12345`;
  await page.goto(url);
  await page.waitForFunction(() => window.game?.bgm && window.game.hud, null, { timeout: 90000 });
  const before = await page.evaluate(() => ({ scene: game.bgm.currentScene().key, radius: game.startArea?.radius }));
  check('Hub の前: 曲は無し、出られない円は48マスのまま', before.scene === 'before_hub' && before.radius === 48, JSON.stringify(before));

  // チュートリアルを飛ばすと、最初から巨大Hubが建っている
  await page.evaluate(() => sessionStorage.setItem('factory-proto-pending-world', JSON.stringify({ settings: { size: 'huge', seed: 12345, tutorial: false } })));
  await page.goto(url.replace('&seed=12345', ''));
  await page.waitForFunction(() => window.game?.bgm && window.game.hud, null, { timeout: 90000 });
  await page.waitForFunction(() => game.hubBuilding, null, { timeout: 30000 });
  await page.mouse.click(320, 5);
  const scenes = await page.evaluate(() => {
    const { bgm, story, hubCenter } = game;
    const at = (dx, biome, town = null) => {
      story.playerPosition = () => ({ x: hubCenter.x + dx, z: hubCenter.z });
      story.currentBiome = () => biome;
      game.areas.townAt = () => town;
      return bgm.currentScene().track;
    };
    return { hub: Boolean(game.hubBuilding), inside: at(0, 'plains'), near: at(20, 'plains'), hills: at(20, 'hills'), town: at(20, 'plains', {}), insideTown: at(0, 'plains', {}), far: at(200, 'forest') };
  });
  const want = { hub: true, inside: 'workshop', near: 'grassland_2', hills: 'overflow', town: 'my_hometown', insideTown: 'workshop', far: 'sweet_dreams' };
  for (const [key, value] of Object.entries(want)) check(`${key}: ${value}`, scenes[key] === value, String(scenes[key]));

  // 実際に中から外へ出ると曲が替わる
  const playing = (name) => page.waitForFunction((n) => game.bgm.nowPlaying === n && game.bgm.decks.some((d) => d.live && !d.audio.paused && d.audio.currentTime > 0.5), name, { timeout: 60000 }).then(() => true, () => false);
  await page.evaluate(() => { game.areas.townAt = () => null; game.story.currentBiome = () => 'plains'; game.story.playerPosition = () => ({ x: game.hubCenter.x, z: game.hubCenter.z }); });
  check('Hub の中で Workshop が鳴る', await playing('Workshop'));
  await page.evaluate(() => { game.story.playerPosition = () => ({ x: game.hubCenter.x + 20, z: game.hubCenter.z }); });
  check('外へ出ると Grassland 2 に替わる', await playing('Grassland 2'));
  check('エラーなし', errors.length === 0, errors.join(' / '));
  await browser.close();
  process.exit(fails ? 1 : 0);
})();
