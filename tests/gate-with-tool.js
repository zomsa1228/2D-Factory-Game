/**
 * gate-with-tool.js — 道具を手に持ったままでも、柵の扉・家の扉を開けられる確認（仕様 #752、2.113.0）。
 * 使い方: python3 -m http.server 8765 を起動してから node tests/gate-with-tool.js（ONLY=PC・スマホ縦・スマホ横・パッド で分けて同時に動かせる）
 */
const { chromium, devices } = require('playwright');
const BASE = process.env.BASE_URL || 'http://localhost:8765/';
let failed = 0;
const check = (name, ok, detail = '') => {
  if (!ok) failed += 1;
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${ok ? '' : ` — ${JSON.stringify(detail)}`}`);
};
const SCREENS = { PC: { viewport: { width: 1280, height: 760 } }, パッド: { viewport: { width: 1280, height: 760 } }, スマホ縦: devices['Pixel 7'], スマホ横: devices['Pixel 7 landscape'] };

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  for (const [name, options] of Object.entries(SCREENS)) {
    if (process.env.ONLY && process.env.ONLY !== name) continue;
    const page = await (await browser.newContext({ ...options, deviceScaleFactor: 1, serviceWorkers: 'block' })).newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await require('./no-talk')(page);
    await page.route('https://fonts.**', (route) => route.abort());
    await page.goto(`${BASE}index.html?title=0&seed=12345&creative=1`);
    await page.waitForFunction(() => window.game?.farm && game.hud && game.player, null, { timeout: 90000 });
    // 平らな空き地に、柵の扉・家の扉・製作機・クワの効く畑を離して置く
    await page.evaluate(() => {
      game.loadGuard.config.sustainSeconds = 1e9;
      const f = game.factory;
      const { position: p } = game.player;
      const flat = (x, z) => {
        const y = f.groundTop(x, z);
        for (let i = 0; i < 18; i += 1) for (let j = 0; j < 10; j += 1) if (f.groundTop(x + i, z + j) !== y || f.grid.get(x + i, z + j) || f.terrain.isLake(x + i, z + j) || f.slopeDirAt(x + i, z + j) >= 0) return false;
        return true;
      };
      let at = null;
      for (let r = 4; r < 250 && !at; r += 1) for (let d = -r; d <= r && !at; d += 1) for (const [dx, dz] of [[d, -r], [d, r], [-r, d], [r, d]]) if (!at && flat(Math.round(p.x) + dx, Math.round(p.z) + dz)) at = { x: Math.round(p.x) + dx, z: Math.round(p.z) + dz };
      const put = (id, x, z) => {
        const result = f.place(id, x, z, 0, null, { free: true, unlockedBy: 'test' });
        if (!result.ok) throw new Error(`${id}: ${result.reason}`);
        return result.building ?? [...f.buildings.values()].pop();
      };
      for (const i of [0, 1, 3, 4]) put('fence', at.x + i, at.z + 4);
      window.gate = put('fence_gate', at.x + 2, at.z + 4);
      const doorId = [...game.data.buildings.values()].find((def) => def.kind === 'wall' && def.gate).id;
      window.door = put(doorId, at.x + 8, at.z + 4);
      window.machine = put('constructor', at.x + 13, at.z + 3);
      window.stand = (building, dz = 1.9) => { p.x = building.x + 0.5; p.z = building.z + dz; p.y = f.groundTop(at.x, at.z); };
      window.hold = (id) => {
        game.targeting.clear();
        if (!id) return game.hotbar.holster();
        if (game.inventory.count(id) < 1) game.inventory.add(id, 1);
        game.hotbar.assign(0, id);
        game.hotbar.select(0);
      };
      window.spot = (building) => {
        const { scene } = game.renderer;
        const engine = scene.getEngine();
        const [w, h] = [engine.getRenderWidth(), engine.getRenderHeight()];
        const v = BABYLON.Vector3.Project(new BABYLON.Vector3(building.x + 0.5, (building.y ?? 0) + 1, building.z + (building === door ? 0 : 0.5)), BABYLON.Matrix.Identity(), scene.getTransformMatrix(), new BABYLON.Viewport(0, 0, w, h));
        return { x: (v.x * game.canvas.clientWidth) / w, y: (v.y * game.canvas.clientHeight) / h };
      };
      window.addPlot = () => put('farmland_2x2', gate.x, gate.z + 1);
    });
    const touch = name.startsWith('スマホ');
    const wait = (ms) => page.waitForTimeout(ms);
    const press = async (which) => {
      const at = await page.evaluate((key) => spot(window[key]), which);
      if (touch) await page.touchscreen.tap(at.x, at.y);
      else await page.mouse.click(at.x, at.y);
      await wait(350);
    };
    const button = async () => {
      if (touch) await page.evaluate(() => game.touchUseDown());
      else if (name === 'パッド') await page.evaluate(() => game.interactButton());
      else await page.keyboard.press('f');
      await wait(350);
    };
    const isOpen = (which) => page.evaluate((key) => Boolean(window[key].open), which);
    if (name === 'パッド') await page.evaluate(() => Object.defineProperty(game.gamepad, 'usingPad', { get: () => true, set() {} }));

    for (const which of ['gate', 'door']) {
      const label = which === 'gate' ? '柵の扉' : '家の扉';
      await page.evaluate((key) => stand(window[key]), which);
      await wait(1200); // カメラが追いつくまで
      for (const id of ['hoe', 'axe', 'pickaxe', 'sickle', 'empty_canister', 'packaged_water', null]) {
        await page.evaluate(([key, item]) => { window[key].open = false; hold(item); }, [which, id]);
        await wait(350);
        if (name !== 'パッド') {
          await press(which);
          check(`${name}: ${id ?? '素手'}で${label}を押すと開く`, await isOpen(which));
          await page.evaluate((key) => { window[key].open = false; game.targeting.clear(); }, which);
          await wait(200);
        }
        // 道具の効く物（草など）が近くにあると道具が先なので、扉を選んでから押す
        await page.evaluate(() => game.targeting.selectNearest());
        await wait(200);
        await button();
        check(`${name}: ${id ?? '素手'}で${label}を選んで、ボタンで開く`, await isOpen(which));
      }
    }

    // 近くに畑があれば、ボタンは畑が先。扉を選ぶか押せば扉
    await page.evaluate(() => { addPlot(); stand(gate); gate.open = false; hold('hoe'); });
    await wait(1200);
    const near = await page.evaluate(() => ({ tool: game.targeting.toolTarget?.action, current: game.targeting.current?.key ?? null, candidates: game.targeting.candidates.length }));
    check(`${name}: 畑が近いと、ボタンの相手は畑`, near.tool === 'till' && !near.current && near.candidates === 1, near);
    await button();
    check(`${name}: ボタンで耕し、扉は動かない`, !(await isOpen('gate')) && (await page.evaluate(() => game.targeting.toolTarget?.action)) !== 'till');

    // 扉のほかの施設は、道具を持っている間は今までどおり選べない
    await page.evaluate(() => { stand(machine, 4.5); hold('hoe'); });
    await wait(1200);
    check(`${name}: クワを持つと製作機は選べない`, (await page.evaluate(() => game.targeting.candidates.length)) === 0);
    if (name !== 'パッド') {
      await press('machine');
      check(`${name}: クワで製作機を押しても開かない`, !(await page.evaluate(() => game.panels.isOpen)));
    }
    await page.evaluate(() => hold(null));
    await wait(300);
    check(`${name}: 素手なら製作機を選べる`, (await page.evaluate(() => game.targeting.candidates.length)) === 1);
    check(`${name}: エラーが出ない`, errors.length === 0, errors);
    await page.context().close();
  }
  await browser.close();
  process.exit(failed ? 1 : 0);
})().catch((error) => { console.error(error); process.exit(1); });
