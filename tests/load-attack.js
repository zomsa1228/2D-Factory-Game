// 長く遊んだあと、同じワールドの時刻が前のセーブを読み込んでも、すぐ攻撃できる。家畜の成長の残り時間も変わらない。
// 使い方: python3 -m http.server 8765 を起動してから node tests/load-attack.js
// Playwright が必要です。1つでも失敗したら終了コード 1
const { chromium } = require('playwright');
const BASE = process.env.BASE_URL || 'http://localhost:8765/';

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  let fails = 0;
  const check = (name, ok, extra) => { console.log(`${ok ? 'OK  ' : 'FAIL'} ${name} ${JSON.stringify(extra)}`); if (!ok) fails += 1; };
  const page = await (await browser.newContext({ viewport: { width: 640, height: 360 }, serviceWorkers: 'block' })).newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('https://fonts.**', (route) => route.abort());
  await page.goto(`${BASE}index.html?title=0&seed=12345&tutorial=0`);
  await page.waitForFunction(() => window.game?.hud && window.game.player && window.game.frameScheduler, null, { timeout: 90000 });
  await page.waitForTimeout(2000);
  const out = await page.evaluate(() => {
    const { game } = window;
    game.frameScheduler.stop();
    const attack = (item) => {
      if (game.inventory.count(item) < 1) game.inventory.add(item, 1);
      game.hotbar.assign(0, item); game.hotbar.select(0);
      const equip = game.hotbar.equipOf(game.hotbar.selectedEntry);
      let count = 0;
      const set = game.combat.setCooldown;
      game.combat.setCooldown = function counted(...args) { count += 1; return set.apply(this, args); };
      const { x, z } = game.player.position;
      game.attackAt(equip, { x: x + 3, z });
      game.combat.setCooldown = set;
      return count;
    };
    const { x, z } = game.player.position;
    game.loop.tickCount = 600;
    const animal = game.farm.animals.spawn('cow', x + 3, z + 3, { adult: false });
    const left = (a) => a.grownAt - game.farm.animals.now;
    const before = left(animal);
    const text = game.saveSystem.exportText();
    game.loop.tickCount = 500000;
    const first = attack('sword');
    game.saveSystem.loadFromText(text, { force: true });
    const tick = game.loop.tickCount;
    const loaded = [...game.farm.animals.list.values()].sort((a, b) => b.grownAt - a.grownAt)[0];
    return { first, tick, sword: attack('sword'), before, after: loaded ? left(loaded) : null };
  });
  check('読み込む前に剣で攻撃できる', out.first > 0, out.first);
  check('時計がセーブの時刻に戻る', out.tick === 600, out.tick);
  check('読み込んだ直後に剣で攻撃できる', out.sword > 0, out.sword);
  check('家畜が育つまでの残り時間が変わらない', out.before > 0 && Math.abs(out.after - out.before) < 2, [out.before, out.after]);
  check('ページのエラーが無い', errors.length === 0, errors);
  await browser.close();
  console.log(fails ? `${fails} 件失敗` : 'すべて OK');
  process.exit(fails ? 1 : 0);
})();
