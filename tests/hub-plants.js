// Hub の敷地の草木（2.97.0、仕様 #760）の確認。使い方: python3 -m http.server 8765 を起動してから node tests/hub-plants.js
// Playwright が必要です（npm i playwright）。1つでも失敗したら終了コード 1
const { chromium } = require('playwright');
const BASE = process.env.BASE_URL || 'http://localhost:8765/';

/** 敷地に残っている木・岩（マス）と、摘める草、描かれている草木の数 */
const count = ([x0, z0]) => {
  const { game } = window;
  const inside = (x, z) => x >= x0 && z >= z0 && x < x0 + 28 && z < z0 + 22;
  let solid = 0;
  for (let x = x0; x < x0 + 28; x += 1) for (let z = z0; z < z0 + 22; z += 1) if (/^(tree|rock)_/.test(game.grid.get(x, z)?.refId ?? '')) solid += 1;
  const trees = [...game.trees.values()].filter((tree) => inside(tree.x, tree.z) && !game.cutTrees.has(tree.id)).length;
  const grass = [...game.grasses.values()].filter((entry) => inside(entry.x, entry.z) && game.canPickGrass(entry)).length;
  let drawn = 0;
  for (const mesh of Object.values(game.renderer.decorationPrototypes).flat()) {
    const storage = mesh._thinInstanceDataStorage;
    const data = storage?.matrixData;
    if (!data) continue;
    for (let i = 0; i < storage.instancesCount; i += 1) if (Math.hypot(data[i * 16], data[i * 16 + 1], data[i * 16 + 2]) > 0.01 && inside(data[i * 16 + 12], data[i * 16 + 14])) drawn += 1;
  }
  return { solid, trees, grass, drawn };
};

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  let fails = 0;
  const check = (name, ok, extra = '') => { console.log(`${ok ? 'OK  ' : 'FAIL'} ${name} ${ok ? '' : JSON.stringify(extra)}`); if (!ok) fails += 1; };
  const errors = [];
  const open = async () => {
    const page = await (await browser.newContext({ viewport: { width: 640, height: 400 }, serviceWorkers: 'block' })).newPage();
    await require('./no-talk')(page);
    page.on('pageerror', (error) => errors.push(error.message));
    await page.route('https://fonts.**', (route) => route.abort());
    await page.goto(`${BASE}index.html?title=0&seed=12345`);
    await page.waitForFunction(() => window.game?.hud && window.game.player && window.game.bgm, null, { timeout: 90000 });
    await page.waitForTimeout(1000);
    return page;
  };
  const none = (r) => !r.solid && !r.trees && !r.grass && !r.drawn;
  const [page, fresh, fresh2] = await Promise.all([open(), open(), open()]);

  const site = await page.evaluate(() => [window.game.layout.hub.x - 11, window.game.layout.hub.z - 8]);
  let r = await page.evaluate(count, site);
  check('建てる前の敷地には草木がある', r.solid > 0 && r.grass > 0 && r.drawn > 0, r);
  await page.evaluate(([x, z]) => {
    const { game } = window;
    game.factory.remove(game.escapePod.id, { force: true });
    game.factory.place('hub_giant', x, z, 0);
  }, site);
  await page.waitForTimeout(800);
  r = await page.evaluate(count, site);
  check('Hubを建てると草木が消える', none(r), r);
  const saved = await page.evaluate(() => JSON.stringify(window.game.saveSystem.serialize()));

  await page.evaluate(() => { window.game.factory.remove(window.game.factory.giantHub.core.id, { force: true }); window.game.renderer.refreshDecorations(true); });
  await page.waitForTimeout(500);
  r = await page.evaluate(count, site);
  check('撤去しても草木は生えない', none(r), r);
  const removed = await page.evaluate(() => JSON.stringify(window.game.saveSystem.serialize()));

  // 切った木・どけた岩・敷地の記録が無いセーブ（渡しているテスト用セーブと同じ形）
  const bare = JSON.parse(saved);
  bare.world.cutTrees = [];
  delete bare.world.removedRocks;
  delete bare.world.hubSites;
  const wood = await fresh.evaluate(async (text) => {
    await window.game.saveSystem.loadFromText(text);
    return window.game.inventory.count('wood');
  }, JSON.stringify(bare));
  await fresh.waitForTimeout(800);
  r = await fresh.evaluate(count, site);
  check('記録の無いセーブを読み込んでも、Hubの中に草木が無い', none(r), r);
  const before = await page.evaluate((text) => JSON.parse(text).inventory, saved);
  check('読み込みで木材は増えない', wood === (JSON.stringify(before).match(/"wood":(\d+)/)?.[1] | 0), { wood });
  r = await fresh.evaluate(() => { const { world } = window.game.saveSystem.serialize(); return { cut: world.cutTrees.length, rocks: world.removedRocks?.length ?? 0, sites: world.hubSites }; });
  check('消したことがセーブに残る', r.cut > 0 && r.rocks > 0 && r.sites.length === 1, r);
  await fresh.evaluate(([x]) => { const { game } = window; game.player.position.x = x + 400; game.cameraRig.camera.target.x = x + 400; }, site);
  await fresh.waitForTimeout(2000);
  await fresh.evaluate(([x, z]) => { const { game } = window; Object.assign(game.player.position, { x: x + 7, z: z + 7 }); game.cameraRig.camera.target.x = x + 7; game.cameraRig.camera.target.z = z + 7; }, site);
  await fresh.waitForTimeout(2000);
  r = await fresh.evaluate(count, site);
  check('遠くへ行って戻っても生えない', none(r), r);

  await fresh2.evaluate((text) => window.game.saveSystem.loadFromText(text), removed);
  await fresh2.waitForTimeout(800);
  r = await fresh2.evaluate(count, site);
  check('撤去したあとのセーブを読み込んでも生えない', none(r) && await fresh2.evaluate(() => !window.game.factory.giantHub.core), r);
  r = await fresh2.evaluate(([x, z]) => {
    const { game } = window;
    return [...game.trees.values()].filter((tree) => Math.abs(tree.x - x) < 60 && Math.abs(tree.z - z) < 60 && !game.cutTrees.has(tree.id)).length;
  }, site);
  check('敷地の外の木は残る', r > 0, r);

  check('ページのエラーなし', !errors.length, errors);
  await browser.close();
  process.exit(fails ? 1 : 0);
})();
