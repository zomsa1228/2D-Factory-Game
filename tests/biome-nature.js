// バイオームごとの木と岩（2.66.0）。使い方: python3 -m http.server 8765 を起動してから node tests/biome-nature.js
// Playwright が必要です。1つでも失敗したら終了コード 1
const { chromium } = require('playwright');
const BASE = process.env.BASE_URL || 'http://localhost:8765/';

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  let fails = 0;
  const check = (name, ok, extra = '') => { console.log(`${ok ? 'OK  ' : 'FAIL'} ${name} ${ok ? '' : JSON.stringify(extra)}`); if (!ok) fails += 1; };
  const errors = [];
  const page = await (await browser.newContext({ viewport: { width: 640, height: 400 }, serviceWorkers: 'block' })).newPage();
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('https://fonts.**', (route) => route.abort());
  await page.goto(`${BASE}index.html?title=0&seed=12345&creative=1&tutorial=0`);
  await page.waitForFunction(() => window.game?.hud && window.game.player && window.game.frameScheduler, null, { timeout: 90000 });
  await page.waitForTimeout(1500);

  const result = await page.evaluate(async () => {
    const { game } = window;
    game.frameScheduler.stop();
    const { renderer } = game;
    const { biomes } = renderer.data;
    const names = new Set([...renderer.decorationPrototypes.tree, ...renderer.decorationPrototypes.rock].map((mesh) => mesh.name));
    const missing = biomes.flatMap((biome) => [...(biome.treeModels ?? []), ...(biome.rockModels ?? [])]).filter((name) => !names.has(name));
    const without = biomes.filter((biome) => (biome.trees > 0 && !biome.treeModels?.length) || (biome.rocks > 0 && !biome.rockModels?.length)).map((biome) => biome.id);
    const used = new Set(biomes.flatMap((biome) => [...(biome.treeModels ?? []), ...(biome.rockModels ?? [])]));
    // 画面に出ている木・岩が、立っている場所のバイオームの形になっているか
    const wrong = [];
    let shown = 0;
    const world = renderer.chunkedWorld;
    for (const [map, key] of [[renderer.treeInstances, 'treeModels'], [renderer.rockInstances, 'rockModels']]) {
      for (const [id, entry] of map) {
        const [, x, z] = /_(-?\d+)_(-?\d+)$/.exec(id).map(Number);
        const allowed = biomes[world.biomeIndexAt(x, z)][key];
        if (!allowed?.length) continue;
        shown += 1;
        if (!allowed.includes(entry.mesh.name)) wrong.push(`${id}:${entry.mesh.name}`);
      }
    }
    // 小さい固定ワールド: 岩の割合を変えても、木の番号と場所は変わらない（古いセーブの切った木を守る）
    const { generateWorld } = await import(new URL('src/world/worldGenerator.js', location.href));
    const { BuildGrid } = await import(new URL('src/world/buildGrid.js', location.href));
    const small = (list) => {
      const config = { ...game.worldConfig, sizeX: 96, sizeZ: 96, seed: 777 };
      return generateWorld(config, new BuildGrid(96, 96), { width: 4, depth: 4 }, list).decorations.map((d) => `${d.id}:${d.x},${d.z}`).join('|');
    };
    const before = small(biomes.map(({ rocksLegacy, ...biome }) => ({ ...biome, rocks: rocksLegacy ?? biome.rocks })));
    const after = small(biomes);
    return { missing, without, unused: [...names].filter((name) => !used.has(name)), wrong: wrong.slice(0, 5), shown, impostors: renderer.impostors.protos.length, blocks: renderer.impostors.blocksPerSide, legacySame: before === after, legacyCount: after.split('|').length };
  });
  check('biomes.json の形の名前が全部ある', result.missing.length === 0, result.missing);
  check('木・岩の生えるバイオームに形の指定がある', result.without.length === 0, result.without);
  check('使わない形が残っていない', result.unused.length === 0, result.unused);
  check('出ている木・岩がバイオームの形', result.shown > 50 && result.wrong.length === 0, result);
  check('遠くの絵の種類が 6×6 に収まる', result.blocks <= 6, result.impostors);
  check('小さい固定ワールドの木の番号が変わらない', result.legacySame && result.legacyCount > 50, result.legacyCount);
  check('エラーなし', errors.length === 0, errors);
  await browser.close();
  process.exit(fails ? 1 : 0);
})();
