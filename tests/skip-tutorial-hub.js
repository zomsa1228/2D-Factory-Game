// チュートリアル「なし」で最初から Hub が建っている（2.56.0、仕様 #768）の確認。使い方: python3 -m http.server 8765 を起動してから node tests/skip-tutorial-hub.js
// Playwright が必要です（npm i playwright）。1つでも失敗したら終了コード 1
const { chromium } = require('playwright');
const BASE = process.env.BASE_URL || 'http://localhost:8765/';
/** 地形の違うワールドでも建つか */
const WORLDS = [['huge', 12345], ['huge', 7], ['endless', 12345], ['endless', 99]];

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  let fails = 0;
  const check = (name, ok, extra = '') => { console.log(`${ok ? 'OK  ' : 'FAIL'} ${name} ${ok ? '' : JSON.stringify(extra)}`); if (!ok) fails += 1; };
  const errors = [];
  const open = async (settings) => {
    const page = await (await browser.newContext({ viewport: { width: 640, height: 400 }, serviceWorkers: 'block' })).newPage();
    page.on('pageerror', (error) => errors.push(error.message));
    await page.route('https://fonts.**', (route) => route.abort());
    await page.addInitScript((pending) => {
      if (sessionStorage.getItem('test-opened')) return;
      sessionStorage.setItem('test-opened', '1');
      sessionStorage.setItem('factory-proto-pending-world', JSON.stringify(pending));
    }, { settings });
    await page.goto(`${BASE}index.html?title=0`);
    await page.waitForFunction(() => window.game?.hud && window.game.player && window.game.frameScheduler, null, { timeout: 90000 });
    await page.waitForTimeout(1500);
    return page;
  };
  const state = (page) => page.evaluate(() => {
    const { game } = window;
    const { giantHub } = game.factory;
    const { core } = giantHub;
    const { position, facingAngle } = game.player;
    return {
      size: game.worldConfig.size,
      seed: game.worldConfig.seed,
      core: core && { x: core.x - game.layout.hub.x, z: core.z - game.layout.hub.z },
      parts: giantHub.parts.size,
      due: giantHub.duePartList().length,
      keys: ['burner', 'bed', 'terminal', 'equipment', 'dummy', 'gunsmith', 'shop', 'ammo', 'challenge', 'target_7'].filter((key) => !giantHub.parts.has(key)),
      pod: Boolean(game.escapePod),
      hubParts: game.inventory.count('hub_parts'),
      landing: Boolean(game.landing),
      from: core && { x: position.x - core.x, z: position.z - core.z },
      facingAngle,
      stuck: Boolean(game.freeSpotNear(position)),
      area: game.startArea,
      track: game.bgm.currentScene()?.track ?? null,
      said: game.story.log.map((entry) => entry.text),
      bed: game.respawnBedId === giantHub.parts.get('bed')?.id,
      skipped: game.hub.tutorialSkipped,
      guide: !game.tutorialGuide.root.hidden,
    };
  });

  let page = null;
  const checkWorld = async ([size, seed], index) => {
    const opened = await open({ size, seed, tutorial: false });
    if (index === 0) page = opened;
    const s = await state(opened);
    const at = `${s.size}・シード ${s.seed}`;
    check(`${at}: ポッドの予定地に Hub が建ち、施設が全部ある`, s.core?.x === -11 && s.core.z === -8 && s.parts === s.due && !s.keys.length, s);
    check(`${at}: 着陸シーン・ポッド・部品一式・Logi の着陸の会話が無い`, !s.landing && !s.pod && s.hubParts === 0 && !s.said.some((text) => text.includes('ポッド')), s);
    check(`${at}: 南の出入口の前に、Hub を向いて立つ`, s.from && s.from.x > 4 && s.from.x < 10 && s.from.z < 0 && s.from.z > -5 && Math.abs(s.facingAngle - Math.PI) < 0.01 && !s.stuck, s);
    check(`${at}: 範囲の制限が無く、曲が流れる`, s.area === null && Boolean(s.track), s);
    check(`${at}: 課題は終えた扱いで案内が出ず、復活地点は HQ のベッド`, s.skipped && !s.guide && s.bed, s);
    if (index !== 0) await opened.context().close();
  };
  // 2つずつ並べて開く
  for (let i = 0; i < WORLDS.length; i += 2) await Promise.all([0, 1].map((k) => checkWorld(WORLDS[i + k], i + k)));

  // 出入口から中へ歩いて入れる
  const entered = await page.evaluate(() => {
    const { player, factory } = window.game;
    for (let t = 0; t < 120; t += 1) player.tick(1 / 60, { x: 0, z: 1 }, false);
    return player.position.z - factory.giantHub.core.z;
  });
  check('南の出入口から歩いて中へ入れる', entered > 1, entered);
  if (process.env.SHOT) {
    const shot = await open({ size: 'huge', seed: 12345, tutorial: false });
    await shot.setViewportSize({ width: 1280, height: 720 });
    await shot.waitForTimeout(3000);
    await shot.screenshot({ path: process.env.SHOT });
    await shot.context().close();
  }

  // 保存して開き直しても同じ
  await page.evaluate(() => window.game.saveSystem.saveToBrowser());
  await page.reload();
  await page.waitForFunction(() => window.game?.hud && window.game.player && window.game.frameScheduler, null, { timeout: 90000 });
  await page.waitForTimeout(1500);
  const again = await state(page);
  check('開き直しても Hub があり、ポッドも着陸シーンも出ない', again.core && again.parts === again.due && !again.pod && !again.landing && again.area === null, again);

  // チュートリアル「あり」は今までどおり
  const normal = await state(await open({ size: 'huge', seed: 12345, tutorial: true }));
  check('チュートリアル「あり」は着陸シーンから始まり、Hub は無い', normal.landing && !normal.core && normal.area, normal);
  check('エラーが出ない', !errors.length, errors);
  await browser.close();
  process.exit(fails ? 1 : 0);
})();
