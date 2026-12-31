// 方位バーの印の箱が、中の絵と文字を全部含む（はみ出すと Safari 系で残像になる、2.118.3）。使い方: python3 -m http.server 8765 を起動してから node tests/compass-marker.js
const { chromium, devices } = require('playwright');
const OUT = process.env.OUT_DIR;
const SCREENS = [['PC', { viewport: { width: 1280, height: 720 } }], ['スマホ横', devices['iPhone 13 landscape']], ['スマホ縦', devices['iPhone 13']]];
(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  let fails = 0;
  await Promise.all(SCREENS.map(async ([screen, options]) => {
    const check = (name, ok, extra = '') => { console.log(`${ok ? 'OK  ' : 'FAIL'} ${screen}: ${name} ${ok ? '' : extra}`); if (!ok) fails += 1; };
    const page = await (await browser.newContext(options)).newPage();
    await require('./no-talk')(page);
    page.on('pageerror', (error) => check('エラーが出ない', false, error.message));
    await page.route('https://fonts.**', (route) => route.abort());
    await page.goto(`${process.env.BASE_URL || 'http://localhost:8765/'}index.html?creative=1&title=0&seed=12345`);
    await page.waitForFunction(() => window.game?.hud?.compassBar && game.loop?.tickCount > 5, null, { timeout: 120000 });
    const got = await page.evaluate(() => {
      game.loadGuard.config.sustainSeconds = 1e9;
      const bar = game.hud.compassBar;
      const p = game.player.position;
      const yaw = game.cameraRig.yaw;
      // Hub と目印を、向いている方の少し左右と、帯の外（端に止まる）に置く
      const at = (turn, far) => ({ x: p.x + Math.sin(yaw + turn) * far, z: p.z + Math.cos(yaw + turn) * far });
      bar.hubPosition = () => at(-0.3, 3);
      game.mapPoints.points.push({ id: 9001, name: 'a', color: '#63e3d1', mode: 'compass', ...at(0.4, 2500) }, { id: 9002, name: 'b', color: '#63e3d1', mode: 'compass', ...at(2, 40) });
      bar.update();
      const frame = bar.node.getBoundingClientRect();
      return { hidden: bar.node.hidden, marks: ['hub', 'p9001', 'p9002'].map((key, i) => {
        const { node } = bar.markers.get(key);
        const box = node.getBoundingClientRect();
        const inside = [...node.children].every((child) => { const r = child.getBoundingClientRect(); return r.width > 0 && r.left >= box.left - 0.1 && r.right <= box.right + 0.1; });
        const t = Math.max(-0.5, Math.min(0.5, [-0.3, 0.4, 2][i] / (Math.PI * 0.75)));
        return { key, inside, off: (box.left + box.right) / 2 - (frame.left + (t + 0.5) * frame.width) };
      }) };
    });
    check('方位バーが出ている', !got.hidden);
    for (const mark of got.marks) {
      check(`${mark.key}: 絵と文字が箱の中`, mark.inside);
      check(`${mark.key}: 方位の位置が中心`, Math.abs(mark.off) < 1.5, `${mark.off}`);
    }
    if (OUT) await page.locator('.compass-bar').screenshot({ path: `${OUT}/${screen}.png`, timeout: 60000 });
  }));
  await browser.close();
  process.exit(fails ? 1 : 0);
})();
