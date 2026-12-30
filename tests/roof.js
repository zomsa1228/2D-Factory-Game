// 屋根（#762）。使い方: python3 -m http.server 8765 を起動してから node tests/roof.js
const { chromium, devices } = require('playwright');
const OUT = process.env.OUT_DIR || '.';
const TARGETS = [['PC', { viewport: { width: 1280, height: 760 } }], ['iPhone13横', devices['iPhone 13 landscape']], ['iPhone13', devices['iPhone 13']]];
(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
  let fails = 0;
  const check = (name, ok, extra = '') => { console.log(`${ok ? 'OK  ' : 'FAIL'} ${name} ${ok ? '' : JSON.stringify(extra)}`); if (!ok) fails += 1; };
  for (const [name, options] of TARGETS.filter(([n]) => !process.env.ONLY || process.env.ONLY.split(',').includes(n))) {
    console.log(`--- ${name}`);
    const context = await browser.newContext(options);
    const page = await context.newPage();
    await require('./no-talk')(page);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.route('https://fonts.**', (route) => route.abort());
    await page.goto(`${process.env.BASE_URL || 'http://localhost:8765/'}index.html?title=0&seed=12345&creative=1`);
    await page.waitForFunction(() => window.game?.hud && window.game.player, null, { timeout: 60000 });
    await page.waitForTimeout(2500);
    await page.keyboard.press('Shift');

    // 平らにした床の上に、6×6の家（壁と扉）を建てる
    const house = await page.evaluate(() => {
      if (game.loadGuard?.config) game.loadGuard.config.sustainSeconds = 1e9;
      const { factory, player } = game;
      const x = Math.floor(player.position.x / 2) * 2 + 4;
      const z = Math.floor(player.position.z / 2) * 2 + 4;
      let top = -Infinity;
      for (let i = -4; i < 12; i += 1) for (let j = -4; j < 12; j += 1) top = Math.max(top, factory.groundTop(x + i, z + j));
      const floor = top + 4; // 木や岩より上
      for (let i = -4; i < 12; i += 1) for (let j = -4; j < 12; j += 1) factory.place('foundation', x + i, z + j, 0, null, { free: true, y: floor });
      for (let i = 0; i < 6; i += 2) {
        factory.place('wall', x + i, z, 0, null, { free: true });
        factory.place('wall', x, z + i, 1, null, { free: true });
        factory.place('wall', x + 6, z + i, 1, null, { free: true });
        if (i !== 2) factory.place('wall', x + i, z + 6, 0, null, { free: true });
      }
      window.go = (px, pz, py = floor) => { player.position.set(px, py, pz); player.velocity.set(0, 0, 0); player.peakY = py; };
      window.step = (n = 60) => { for (let i = 0; i < n; i += 1) player.tick(1 / 60, { x: 0, z: 0 }, false); };
      window.go(x + 3, z + 9);
      return { x, z, floor };
    });
    const { x, z, floor } = house;

    // 建築メニューから選び、2点を決めて置く
    const placed = await page.evaluate(({ x, z }) => {
      const build = game.buildMode;
      build.enter();
      build.select('roof');
      const at = (px, pz) => { build.cursor = build.cursorFromGround({ x: px, y: 0, z: pz }); };
      at(x + 0.5, z + 0.5);
      build.confirmArea(build.selectedDef);
      at(x + 5.5, z + 5.5);
      build.refreshPreview();
      const ok = build.lastCheck.ok;
      build.confirmArea(build.selectedDef);
      const roofs = [...game.factory.buildings.values()].filter((b) => b.typeId === 'roof');
      return { ok, count: roofs.length, ys: [...new Set(roofs.map((b) => b.y))], group: build.typesInCategory('structure').map((d) => d.id) };
    }, house);
    check('6×6の家に、2×2の屋根が9枚のる', placed.ok && placed.count === 9, placed);
    check('壁の上の高さにそろう', placed.ys.length === 1 && placed.ys[0] === floor + 2, placed);
    check('建築メニューの土台・壁に出る', placed.group.includes('roof') && placed.group.includes('roof_half'), placed);
    await page.waitForTimeout(700);
    await page.screenshot({ path: `${OUT}/roof_${name}_build.png` });
    await page.evaluate(() => game.buildMode.exit());
    await page.waitForTimeout(700);

    const shown = () => page.evaluate(() => [...game.renderer.roofs.layers.values()].some((mesh) => mesh.isEnabled()));
    check('外にいる間は屋根が見える', await shown());
    await page.screenshot({ path: `${OUT}/roof_${name}_outside.png` });
    await page.evaluate(({ x, z }) => window.go(x + 3, z + 3), house);
    await page.waitForTimeout(1200);
    check('屋根の下に入ると屋根が消える', !(await shown()));
    await page.screenshot({ path: `${OUT}/roof_${name}_inside.png` });

    const physics = await page.evaluate(({ x, z, floor }) => {
      const { factory, player } = game;
      const result = {};
      window.go(x + 3, z + 3);
      window.step(30);
      result.under = player.position.y;
      player.queuedJump = true;
      let high = 0;
      for (let i = 0; i < 60; i += 1) { player.tick(1 / 60, { x: 0, z: 0 }, false); high = Math.max(high, player.position.y + player.bodyHeight); }
      result.head = high;
      result.machine = factory.place('constructor', x + 1, z + 1, 0, null, { free: true, y: floor }).ok;
      const tall = [...game.data.buildings.values()].find((d) => (d.size?.height ?? 0) >= 3 && d.kind === 'generator' && d.size.width <= 4 && d.size.depth <= 4);
      result.tall = factory.checkPlacement(tall.id, x + 1, z + 1, 0, { ignoreCost: true, y: floor }).ok;
      window.go(x + 3, z + 3, floor + 3);
      window.step(120);
      result.onTop = player.position.y;
      return result;
    }, house);
    check('屋根の下では床に立つ', Math.abs(physics.under - floor) < 0.01, physics);
    check('ジャンプすると屋根で止まる', physics.head <= floor + 2.001, physics);
    check('屋根の下に設備を置ける', physics.machine, physics);
    check('屋根より背の高い設備は置けない', !physics.tall, physics);
    check('屋根の上に乗れる', Math.abs(physics.onTop - floor - 2.14) < 0.01, physics);
    await page.waitForTimeout(500);
    check('屋根の上にいる間は足元の屋根が見える', await shown());

    // セーブして読み込む
    const saved = await page.evaluate(() => {
      const text = game.saveSystem.exportText();
      const list = () => [...game.factory.buildings.values()].filter((b) => b.typeId === 'roof').map((b) => `${b.x},${b.y},${b.z}`).sort().join(' ');
      return { text, before: list() };
    });
    const after = await page.evaluate((text) => {
      const data = JSON.parse(text);
      game.applySave(data);
      return [...game.factory.buildings.values()].filter((b) => b.typeId === 'roof').map((b) => `${b.x},${b.y},${b.z}`).sort().join(' ');
    }, saved.text).catch((error) => String(error));
    check('セーブを読み込んでも屋根が戻る', after === saved.before && after.length > 0, after);

    // 撤去（外から指して）と素材の返却
    const removed = await page.evaluate(({ x, z }) => {
      const { factory, buildMode } = game;
      window.go(x + 3, z + 9);
      game.updateRoofs();
      buildMode.enter();
      buildMode.toggleRemoveMode();
      buildMode.lastPointer = null;
      buildMode.cursor = buildMode.cursorFromGround({ x: x + 0.5, y: 0, z: z + 0.5 });
      const target = buildMode.buildingAtCursor();
      const ok = target?.typeId === 'roof' && factory.remove(target.id);
      const free = factory.roofs.at(x, z).length === 0;
      // 撤去の高さ: 屋根の段だけ
      buildMode.changeLevel(1);
      const level = factory.buildings.get(factory.roofs.at(x + 2, z)[0].id);
      const at = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].filter((n) => factory.isAtLevel(level, n));
      buildMode.exit();
      return { ok, free, at };
    }, house);
    check('屋根を撤去できる', removed.ok && removed.free, removed);
    check('撤去の高さで屋根の段を選べる', removed.at.length === 1, removed);
    check('エラーが出ていない', errors.length === 0, errors);
    await context.close();
  }
  await browser.close();
  console.log(fails ? `失敗 ${fails}` : '全部OK');
  process.exit(fails ? 1 : 0);
})();
