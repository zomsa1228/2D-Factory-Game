// 一人称の視野角の設定（オプション → 設定 → カメラ）。
// 使い方: python3 -m http.server 8765 を起動してから node tests/fp-fov.js
// Playwright が必要です。1つでも失敗したら終了コード 1。SHOTS=フォルダ を付けると画面も保存する
const { chromium } = require('playwright');
const BASE = process.env.BASE_URL || 'http://localhost:8765/';
const SHOTS = process.env.SHOTS;

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  let fails = 0;
  const check = (name, ok, extra = '') => { console.log(`${ok ? 'OK  ' : 'FAIL'} ${name} ${ok ? '' : JSON.stringify(extra)}`); if (!ok) fails += 1; };
  const errors = [];
  const page = await (await browser.newContext({ viewport: { width: 960, height: 540 }, serviceWorkers: 'block' })).newPage();
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('https://fonts.**', (route) => route.abort());
  const open = async () => {
    await page.goto(`${BASE}index.html?title=0&seed=12345&creative=1&tutorial=0`);
    await page.waitForFunction(() => window.game?.hud && window.game.player && window.game.frameScheduler, null, { timeout: 90000 });
    await page.waitForTimeout(3000);
    await page.keyboard.press('Shift');
    await page.evaluate(() => {
      const { game } = window;
      if (game.loadGuard?.config) game.loadGuard.config.sustainSeconds = 1e9;
      game.frameScheduler.stop();
      game.engine.getDeltaTime = () => 25;
      const render = game.scene.render.bind(game.scene);
      game.scene.render = () => {};
      window.step = (n = 1) => { for (let i = 0; i < n; i += 1) game.frame(); };
      window.draw = () => { game.scene.render = render; game.frame(); game.scene.render = () => {}; };
      // 実際のカメラの画角（度）と、画面の端を選ぶ線の角度が合っているか
      window.view = () => {
        const camera = game.cameraRig.camera;
        const aspect = game.engine.getRenderWidth() / game.engine.getRenderHeight();
        const deg = (rad) => (rad * 180) / Math.PI;
        const horizontal = deg(2 * Math.atan(Math.tan(camera.fov / 2) * aspect));
        const w = game.canvas.clientWidth;
        const h = game.canvas.clientHeight;
        const a = game.fpAim.screenRay(0, h / 2).direction;
        const b = game.fpAim.screenRay(w, h / 2).direction;
        return { horizontal, vertical: deg(camera.fov), ray: deg(Math.acos(BABYLON.Vector3.Dot(a, b))) };
      };
    });
  };
  const shot = async (name) => { if (SHOTS) { await page.evaluate(() => draw()); await page.screenshot({ path: `${SHOTS}/${name}.png` }); } };
  const close = (a, b) => Math.abs(a - b) < 0.6;
  await open();

  const tpFov = await page.evaluate(() => game.cameraRig.camera.fov);
  await page.evaluate(() => { game.panels.open('options'); });
  const slider = page.locator('input[type="range"][aria-label="一人称の視野角"]');
  check('スライダーの範囲は 60〜120、初期値は 72', JSON.stringify(await slider.evaluate((e) => [e.min, e.max, e.value])) === '["60","120","72"]');
  if (SHOTS) await slider.scrollIntoViewIfNeeded();
  await shot('options-pc');
  const setFov = (value) => page.evaluate((v) => {
    if (!document.querySelector('input[aria-label="一人称の視野角"]')) game.panels.open('options');
    const input = document.querySelector('input[aria-label="一人称の視野角"]');
    input.value = String(v);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    const text = input.nextElementSibling.textContent;
    game.panels.close();
    step(60);
    return text;
  }, value);

  await setFov(120);
  check('三人称の画角は変わらない', Math.abs((await page.evaluate(() => game.cameraRig.camera.fov)) - tpFov) < 1e-6);
  await page.evaluate(() => { game.fpAim.toggleView(true); game.inventory.add('pickaxe', 1); game.hotbar.assign(0, 'pickaxe'); game.hotbar.select(0); step(60); });
  for (const fov of [60, 72, 120]) {
    const text = await setFov(fov);
    const v = await page.evaluate(() => view());
    check(`横長の画面で ${fov}°`, text === `${fov}°` && close(v.horizontal, fov) && close(v.ray, fov), { text, ...v });
    await shot(`pc-${fov}`);
  }

  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => { game.engine.resize(); step(5); });
  const tall = [];
  for (const fov of [60, 72, 96, 120]) {
    await setFov(fov);
    tall.push(await page.evaluate(() => view()));
    await shot(`phone-${fov}`);
  }
  check('縦長の画面: 初期値は今までと同じ縦 95°', close(tall[1].vertical, 95), tall);
  check('縦長の画面でも、設定を上げるほど広がる', tall.every((v, i) => i === 0 || v.horizontal > tall[i - 1].horizontal + 2), tall);
  check('縦長の画面でも、画面の点を通る線がカメラと合う', tall.every((v) => close(v.horizontal, v.ray)), tall);
  // 腕の肩側の端が、画面の途中で切れて見えない（2.71.3）
  await setFov(72);
  const sleeves = [];
  for (const item of ['gun_m4a1', 'gun_desert_eagle']) {
    await page.evaluate((id) => { game.inventory.add(id, 1); game.hotbar.slots[0] = { item: id }; game.hotbar.select(1); step(2); game.hotbar.select(0); if (!game.fpAim.viewOn) game.fpAim.toggleView(true); step(5); }, item);
    await page.waitForFunction((id) => { step(1); return game.fpAim.view?.isGun && game.fpAim.view.weaponId === id; }, item, { timeout: 60000 });
    for (const aiming of [false, true]) {
      sleeves.push(...await page.evaluate(([id, on]) => {
        game.fpAim.toggled = on; step(50);
        const { camera } = game.cameraRig;
        const tan = Math.tan(camera.fov / 2);
        const aspect = game.engine.getRenderWidth() / game.engine.getRenderHeight();
        return ['left', 'right'].map((side) => {
          const arm = game.fpAim.view[side];
          const toView = arm.bones[0].getLocalMatrix().multiply(arm.mesh.computeWorldMatrix(true)).multiply(camera.getViewMatrix(true));
          const p = BABYLON.Vector3.TransformCoordinates(arm.sleeveEnd.position, toView);
          return { id, on, side, shown: p.z > 0 && Math.abs(p.x) < p.z * tan * aspect && Math.abs(p.y) < p.z * tan };
        });
      }, [item, aiming]));
    }
    await shot(`phone-arms-${item}`);
  }
  await page.evaluate(() => { game.fpAim.toggled = false; game.fpAim.toggleView(false); step(40); });
  await setFov(120);
  check('縦長の画面で、腕の端が画面の中に見えない', sleeves.length === 8 && sleeves.every((s) => !s.shown), sleeves.filter((s) => s.shown));
  if (SHOTS) {
    await page.evaluate(() => { game.panels.open('options'); });
    await slider.scrollIntoViewIfNeeded();
    await shot('options-phone');
    await page.evaluate(() => { game.panels.close(); });
  }

  await page.setViewportSize({ width: 960, height: 540 });
  await open();
  check('読み込み直しても 120° のまま', (await page.evaluate(() => game.cameraRig.fpFovDegrees)) === 120);
  await page.evaluate(() => game.settings.resetCamera());
  check('「カメラを初期設定に戻す」で 72° に戻る', (await page.evaluate(() => game.cameraRig.fpFovDegrees)) === 72);
  check('エラーが出ない', errors.length === 0, errors);
  await browser.close();
  process.exit(fails ? 1 : 0);
})();
