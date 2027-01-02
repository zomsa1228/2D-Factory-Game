// 間欠泉の BGM を、その土地のメインのバイオームで決める（2.125.0）の確認。使い方: python3 -m http.server 8765 を起動してから node tests/bgm-main-biome.js
const { chromium } = require('playwright');

const TRACKS = { plains: 'grassland_2', hills: 'overflow', plateau: 'reaction', basin: 'overflow', desert: 'investment', forest: 'sweet_dreams', woodland: 'sweet_dreams', wetland: 'call_me_again', seaside: 'access', mountains: 'destiny' };

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
  let fails = 0;
  const check = (name, ok, extra = '') => { console.log(`${ok ? 'OK  ' : 'FAIL'} ${name} ${extra}`); if (!ok) fails += 1; };
  await Promise.all([undefined, 9, 8].map(async (generator) => {
    const label = `生成${generator ?? '（今）'}`;
    const page = await (await browser.newContext({ viewport: { width: 640, height: 400 } })).newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.route('https://fonts.**', (route) => route.abort());
    const url = `${process.env.BASE_URL || 'http://localhost:8765/'}index.html?title=0`;
    await page.goto(url);
    await page.evaluate((g) => sessionStorage.setItem('factory-proto-pending-world', JSON.stringify({ settings: { size: 'giant', seed: 12345, tutorial: false, ...(g && { generator: g }) } })), generator);
    await page.goto(url);
    await page.waitForFunction(() => window.game?.bgm && window.game.hubBuilding, null, { timeout: 90000 });
    await page.mouse.click(320, 5);
    const result = await page.evaluate(() => {
      const { bgm, story, factory: { terrain } } = game;
      const real = story.playerPosition;
      game.areas.townAt = () => null;
      const found = {};
      const same = [];
      let count = 0;
      const cell = {};
      for (let z = 8; z < terrain.sizeZ; z += 48) {
        for (let x = 8; x < terrain.sizeX; x += 48) {
          const id = terrain.biomes[terrain.computeCell(x, z, cell).biome].id;
          const geyser = id === 'geyser';
          if (!geyser && (x + z) % 480 !== 16) continue;
          if (geyser && (count += 1) > 60) continue;
          const main = terrain.mainBiomeAt(x, z).id;
          if (!geyser) { same.push(main === id); continue; }
          story.playerPosition = () => ({ x: x + 0.5, z: z + 0.5 });
          const scene = bgm.currentScene();
          found[main] ??= { x, z, track: scene.track, ambient: Object.keys(scene.ambient).join(), name: story.currentBiome() };
        }
      }
      story.playerPosition = real;
      return { generator: terrain.generator, found, same: same.length > 0 && same.every(Boolean) };
    });
    const found = Object.entries(result.found);
    check(`${label}: 生成の版は ${result.generator}`, !generator || result.generator === generator);
    check(`${label}: 間欠泉が見つかる`, found.length > 0, found.map(([id]) => id).join(' '));
    for (const [id, at] of found) check(`${label}: ${id} の中の間欠泉は ${TRACKS[id]}、環境音は弱い風、名前は間欠泉のまま`, Boolean(TRACKS[id]) && at.track === TRACKS[id] && at.ambient === 'wind' && at.name === 'geyser', JSON.stringify(at));
    check(`${label}: 間欠泉の外は今までと同じバイオーム`, result.same);
    if (generator === 9) check(`${label}: 荒地の中だけ`, found.every(([id]) => id === 'desert'));
    if (!generator) {
      check(`${label}: 荒地の曲は流れない`, !result.found.desert);
      const spot = result.found.mountains;
      await page.evaluate(({ x, z }) => { game.story.playerPosition = () => ({ x: x + 0.5, z: z + 0.5 }); }, spot);
      const playing = await page.waitForFunction(() => game.bgm.nowPlaying === 'Destiny' && game.bgm.decks.some((d) => d.live && !d.audio.paused && d.audio.currentTime > 0.5), null, { timeout: 60000 }).then(() => true, () => false);
      check(`${label}: 山の間欠泉で Destiny が鳴る`, playing);
    }
    check(`${label}: エラーなし`, errors.length === 0, errors.join(' / '));
  }));
  await browser.close();
  process.exit(fails ? 1 : 0);
})();
