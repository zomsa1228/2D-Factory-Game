// 石除去爆弾と起爆装置の爆薬を、自分の足元に置くこと。
// 使い方: python3 -m http.server 8765 を起動してから node tests/bomb-feet.js
// Playwright が必要です。1つでも失敗したら終了コード 1
const { chromium } = require('playwright');
const BASE = process.env.BASE_URL || 'http://localhost:8765/';

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  let fails = 0;
  const check = (name, ok, extra = '') => { console.log(`${ok ? 'OK  ' : 'FAIL'} ${name} ${ok ? '' : JSON.stringify(extra)}`); if (!ok) fails += 1; };
  const errors = [];
  const page = await (await browser.newContext({ viewport: { width: 960, height: 540 }, serviceWorkers: 'block' })).newPage();
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('https://fonts.**', (route) => route.abort());
  await page.goto(`${BASE}index.html?title=0&seed=12345&tutorial=0`);
  await page.waitForFunction(() => window.game?.hud && window.game.player && window.game.frameScheduler, null, { timeout: 90000 });
  await page.waitForTimeout(3000);
  await page.evaluate(() => {
    const { game } = window;
    if (game.loadGuard?.config) game.loadGuard.config.sustainSeconds = 1e9;
    game.frameScheduler.stop();
    game.engine.getDeltaTime = () => 25;
    game.scene.render = () => {};
    window.step = (n) => { for (let i = 0; i < n; i += 1) game.frame(); };
    window.hold = (id, n = 1) => { if (game.inventory.count(id) < n) game.inventory.add(id, n); game.hotbar.assign(0, id); game.hotbar.select(0); step(4); };
    window.atFeet = (spot) => {
      const p = game.player.position;
      return Boolean(spot) && Math.hypot(spot.x - p.x, spot.z - p.z) < 0.01 && Math.abs(spot.y - game.playerFloor()) < 0.01;
    };
    step(20);
  });

  // 石除去爆弾: 三人称・一人称、「使う」ボタンとクリック
  for (const eye of [false, true]) {
    const name = eye ? '一人称' : '三人称';
    await page.evaluate((on) => { if (game.fpAim.eyeMode !== on) game.fpAim.toggleView(on); step(40); hold('rock_bomb', 5); }, eye);
    const button = await page.evaluate(() => {
      const before = game.inventory.count('rock_bomb');
      game.useItemDown(); game.useButtonUp();
      const bomb = game.rockBombs.bombs.at(-1);
      const p = game.player.position;
      return { count: game.rockBombs.bombs.length, feet: atFeet(bomb), cell: bomb?.cx === Math.floor(p.x) && bomb?.cz === Math.floor(p.z), used: before - game.inventory.count('rock_bomb') };
    });
    check(`石除去爆弾（${name}・ボタン）: 足元に1つ置き、1個減る`, button.count === 1 && button.feet && button.cell && button.used === 1, button);
    const after = await page.evaluate(() => { const hp = game.player.health; step(130); return { left: game.rockBombs.bombs.length, same: hp === (game.player.health) }; });
    check(`石除去爆弾（${name}）: 3秒後に爆発し、置いた自分は傷つかない`, after.left === 0 && after.same, after);

    await page.mouse.move(860, 120);
    await page.mouse.down();
    await page.mouse.up();
    const clicked = await page.evaluate(() => { const list = game.rockBombs.bombs; const r = { count: list.length, feet: atFeet(list[0]) }; game.rockBombs.clear(); return r; });
    check(`石除去爆弾（${name}・クリック）: 足元に1つ置く`, clicked.count === 1 && clicked.feet, clicked);

    // 起爆装置: 画面の端を狙って押しても足元
    await page.evaluate(() => { hold('detonator'); game.detonator.clear(); });
    await page.mouse.move(860, 120);
    await page.mouse.down();
    await page.mouse.up();
    const click = await page.evaluate(() => ({ count: game.detonator.charges.length, feet: atFeet(game.detonator.charges[0]) }));
    check(`起爆装置（${name}・クリック）: カーソルの先ではなく足元に置く`, click.count === 1 && click.feet, click);
    const second = await page.evaluate(() => { game.useItemDown(); game.useButtonUp(); return { count: game.detonator.charges.length, feet: atFeet(game.detonator.charges[1]) }; });
    check(`起爆装置（${name}・ボタン）: 足元に置く`, second.count === 2 && second.feet, second);
    await page.evaluate(() => { game.useItemDown(); });
    await page.waitForTimeout(600);
    const fired = await page.evaluate(() => { step(2); game.useButtonUp(); return game.detonator.charges.length; });
    check(`起爆装置（${name}）: 長押しで全部起爆し、新しく置かない`, fired === 0, fired);
  }

  // 岩の横に立って使うと、岩が消える
  const rock = await page.evaluate(() => {
    const p = game.player.position;
    let best = null;
    for (let dx = -60; dx <= 60; dx += 1) for (let dz = -60; dz <= 60; dz += 1) {
      const x = Math.floor(p.x) + dx; const z = Math.floor(p.z) + dz;
      const id = game.grid.get(x, z)?.refId;
      if (id?.startsWith('rock_') && (!best || Math.hypot(dx, dz) < best.d)) best = { id, x, z, d: Math.hypot(dx, dz) };
    }
    if (!best) return null;
    p.x = best.x + 2.5; p.z = best.z + 0.5; p.y = game.factory.floorBelow(p.x, p.z, 1e3);
    hold('rock_bomb', 1);
    game.useItemDown(); game.useButtonUp();
    step(130);
    return { ...best, gone: game.removedRocks.has(best.id) };
  });
  check('岩のそばに立って使うと、その岩がどく', rock?.gone, rock);
  const line = await page.evaluate(() => {
    if (game.fpAim.eyeMode) game.fpAim.toggleView(false);
    let shown = null;
    const original = game.renderer.effects.showAim;
    game.renderer.effects.showAim = function show(from, ...rest) { shown = from; return original.call(this, from, ...rest); };
    hold('detonator'); step(4);
    game.renderer.effects.showAim = original;
    return shown;
  });
  check('起爆装置を持っても、狙いの線は出ない', line === null, line);
  check('画面のエラーが無い', errors.length === 0, errors);
  await browser.close();
  console.log(fails ? `${fails}件 失敗` : '全部 OK');
  process.exit(fails ? 1 : 0);
})();
