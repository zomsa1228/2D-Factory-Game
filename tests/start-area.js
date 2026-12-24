// Hub を建てるまで円の外へ出られない（2.52.0）の確認。使い方: python3 -m http.server 8765 を起動してから node tests/start-area.js
// Playwright が必要です（npm i playwright）。1つでも失敗したら終了コード 1
const { chromium } = require('playwright');
const BASE = process.env.BASE_URL || 'http://localhost:8765/';

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  let fails = 0;
  const check = (name, ok, extra = '') => { console.log(`${ok ? 'OK  ' : 'FAIL'} ${name} ${extra}`); if (!ok) fails += 1; };
  const page = await (await browser.newContext({ viewport: { width: 640, height: 400 } })).newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('https://fonts.**', (route) => route.abort());
  const open = async (query) => {
    await page.goto(`${BASE}index.html?title=0${query}`);
    await page.waitForFunction(() => window.game?.hud && window.game.player && window.game.bgm, null, { timeout: 90000 });
    await page.waitForTimeout(800);
  };
  /** 円の端の少し内側から外へ、実際の移動処理で 3 秒分歩く。16 方向（水や段で進めない向きもある） */
  const walkOut = () => page.evaluate(() => {
    const { game } = window;
    const { player, layout, data } = game;
    const area = game.startArea ?? { x: layout.hub.x + data.buildings.get('hub').size.width / 2, z: layout.hub.z + data.buildings.get('hub').size.depth / 2, radius: 48 };
    let farthest = 0;
    for (let i = 0; i < 16; i += 1) {
      const angle = (i / 16) * Math.PI * 2;
      const direction = { x: Math.cos(angle), z: Math.sin(angle) };
      const x = area.x + direction.x * 45;
      const z = area.z + direction.z * 45;
      player.loadFrom({ x, y: game.factory.groundLevel(Math.floor(x), Math.floor(z)), z, health: player.maxHealth });
      for (let t = 0; t < 180; t += 1) {
        if (t % 40 === 0) player.queuedJump = true;
        player.tick(1 / 60, direction, true);
        farthest = Math.max(farthest, Math.hypot(player.position.x - area.x, player.position.z - area.z));
      }
    }
    return { farthest, toasts: [...document.querySelectorAll('.toast')].map((node) => node.textContent) };
  });
  const canPlaceHub = (distance) => page.evaluate((d) => {
    const { hub } = window.game.layout;
    const results = [];
    for (const [dx, dz] of [[d, 0], [-d, 0], [0, d], [0, -d]]) results.push(window.game.factory.checkPlacement('hub', hub.x + dx, hub.z + dz, 0, { ignoreCost: true }).reason ?? 'OK');
    return results;
  }, distance);
  const near = '最初のHubは、脱出ポッドの近くに建ててください';

  await open('&seed=12345');
  let result = await walkOut();
  check('Hub の前: 円の端で止まる', result.farthest > 47.9 && result.farthest <= 48.001, `${result.farthest}`);
  check('「先にHubを建てよう」が1つだけ出る', result.toasts.filter((text) => text.includes('先にHubを建てよう')).length === 1, result.toasts.join(' / '));
  check('円の外には Hub を置けない', (await canPlaceHub(50)).every((reason) => reason === near));
  check('円の中では断られない', !(await canPlaceHub(20)).includes(near));
  // 端に沿って歩ける
  const along = await page.evaluate(() => {
    const { game } = window;
    const area = game.startArea;
    let best = 0;
    for (let i = 0; i < 16; i += 1) {
      const a = (i / 16) * Math.PI * 2;
      const x = area.x + Math.cos(a) * 47.99;
      const z = area.z + Math.sin(a) * 47.99;
      game.player.loadFrom({ x, y: game.factory.groundLevel(Math.floor(x), Math.floor(z)), z, health: 100 });
      for (let t = 0; t < 60; t += 1) game.player.tick(1 / 60, { x: Math.cos(a + 0.9), z: Math.sin(a + 0.9) }, false);
      best = Math.max(best, Math.hypot(game.player.position.x - x, game.player.position.z - z));
    }
    return best;
  });
  check('端に沿って歩ける', along > 1.5, `${along.toFixed(2)} マス`);

  await page.evaluate(() => window.game.setCreative(true, { silent: true }));
  result = await walkOut();
  check('クリエイティブ: 制限なし', result.farthest > 50, `${result.farthest}`);
  await page.evaluate(() => window.game.setCreative(false, { silent: true }));

  await page.evaluate(() => {
    const { game } = window;
    const { x, z } = game.layout.spawn;
    game.player.loadFrom({ x, y: game.factory.groundLevel(Math.floor(x), Math.floor(z)), z, health: 100 });
    game.saveSystem.saveToBrowser();
  });
  await open('');
  check('保存して開き直しても、建てる前なら制限がある', await page.evaluate(() => Boolean(window.game.startArea) && !window.game.hubBuilding));

  await page.evaluate(() => {
    const { game } = window;
    if (game.escapePod) game.factory.remove(game.escapePod.id, { force: true });
    game.factory.place('hub', game.layout.hub.x, game.layout.hub.z, 0, null, { free: true });
  });
  result = await walkOut();
  check('Hub の後: 外へ出られる', result.farthest > 50, `${result.farthest}`);
  await page.evaluate(() => {
    window.game.factory.remove(window.game.hubBuilding.id, { force: true });
    window.game.saveSystem.saveToBrowser();
  });
  await open('');
  check('Hub を撤去して開き直しても、制限は戻らない', await page.evaluate(() => !window.game.hubBuilding && window.game.startArea === null));
  // 円の外に Hub がある、前の版のセーブ
  const far = await page.evaluate(() => {
    const { game } = window;
    const { hub } = game.layout;
    for (let d = 55; d < 140; d += 1) for (const [dx, dz] of [[d, 0], [-d, 0], [0, d], [0, -d]]) {
      if (game.factory.place('hub', hub.x + dx, hub.z + dz, 0, null, { free: true })?.ok === false || !game.hubBuilding) continue;
      const saved = game.saveSystem.serialize();
      delete saved.hubEverBuilt;
      game.hubEverBuilt = false;
      game.applySave(saved);
      return { d, hub: Boolean(game.hubBuilding), free: game.startArea === null };
    }
    return null;
  });
  check('前の版のセーブ: 円の外の Hub も残る', Boolean(far?.hub && far.free), JSON.stringify(far));
  // 記録の無い前の版のセーブ
  const guess = await page.evaluate(() => {
    const { game } = window;
    const p = game.layout.spawn;
    for (const building of [...game.factory.buildings.values()]) if (building.typeId !== 'escape_pod') game.factory.remove(building.id, { force: true });
    const of = (hub, player) => game.guessHubEverBuilt({ hub, player });
    return [of({ history: [] }, p), of({ history: ['phase0_1'] }, p), of({ history: ['phase0_1'], tutorialSkipped: true }, p), of({ history: [] }, { x: p.x + 200, z: p.z })].join();
  });
  check('前の版のセーブ: 建てる前だけ制限する', guess === 'false,true,false,true', guess);
  check('エラーなし', errors.length === 0, errors.join(' / '));
  await browser.close();
  process.exit(fails ? 1 : 0);
})();
