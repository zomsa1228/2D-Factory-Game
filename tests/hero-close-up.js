// 顔まで寄れるカメラと、持ち物画面の主人公の3D表示。使い方: python3 -m http.server 8765 を起動してから node tests/hero-close-up.js
// Playwright が必要です。1つでも失敗したら終了コード 1
const { chromium } = require('playwright');
const BASE = process.env.BASE_URL || 'http://localhost:8765/';

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  let fails = 0;
  const check = (name, ok, extra = '') => { console.log(`${ok ? 'OK  ' : 'FAIL'} ${name} ${ok ? '' : JSON.stringify(extra)}`); if (!ok) fails += 1; };
  const errors = [];
  const page = await (await browser.newContext({ viewport: { width: 900, height: 600 }, serviceWorkers: 'block' })).newPage();
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('https://fonts.**', (route) => route.abort());
  await page.goto(`${BASE}index.html?title=0&seed=12345&creative=1&tutorial=0`);
  await page.waitForFunction(() => window.game?.hud && window.game.playerModel?.headY && window.game.frameScheduler, null, { timeout: 90000 });

  const cam = await page.evaluate(() => {
    const { game } = window;
    const { cameraRig: rig, player } = game;
    game.loadGuard.config.sustainSeconds = 1e9;
    game.frameScheduler.stop();
    game.engine.getDeltaTime = () => 50;
    game.scene.render = () => {};
    const step = (n) => { for (let i = 0; i < n; i += 1) game.frame(); };
    const out = {};
    const at = (zoom) => { rig.setZoom(zoom); step(60); return { zoom: rig.zoom, lift: rig.closeLift, face: rig.faceness }; };
    out.start = rig.targetZoom === rig.config.zoomDefault;
    out.body = at(rig.config.closeZoom);
    out.near = at(0);
    out.steps = 0;
    rig.setZoom(rig.config.closeZoom);
    while (rig.targetZoom > rig.zoomMinNow() + 0.01 && out.steps < 99) { rig.zoomBy(-1.5); out.steps += 1; }
    step(60);
    Object.defineProperty(player, 'isCrouching', { configurable: true, get: () => true });
    step(60);
    out.crouch = { look: rig.camera.target.y, head: game.playerModel.headY };
    delete player.isCrouching;
    rig.closeUpAllowed = false;
    out.riding = rig.zoomMinNow() === rig.config.zoomDefault;
    rig.closeUpAllowed = true;
    // 走っても画面の中にいる
    const { update } = player;
    player.update = function run(...args) { update.apply(this, args); this.velocity.x = 7.5; this.position.x += 7.5 * 0.05; };
    step(40);
    out.run = Math.hypot(rig.camera.target.x - player.position.x, rig.camera.target.z - player.position.z);
    player.update = update;
    return out;
  });
  check('最初の距離は変わらない', cam.start);
  check('全身が映る距離では、カメラの傾きの分だけ上を見る', Math.abs(cam.body.lift - 0.75) < 0.01 && cam.body.face < 0.01, cam.body);
  check('顔と胸まで寄れる', Math.abs(cam.near.zoom - 0.8) < 0.01 && Math.abs(cam.near.lift - 1.52) < 0.06, cam.near);
  check('ホイールで少しずつ寄る', cam.steps >= 4 && cam.steps < 30, cam.steps);
  check('しゃがんでも顔を見る', Math.abs(cam.crouch.look - cam.crouch.head) < 0.15, cam.crouch);
  check('乗り物では今までの距離まで', cam.riding);
  check('走っても画面から外れない', cam.run < 0.5, cam.run);

  await page.evaluate(() => game.panels.open('inventory'));
  await page.waitForFunction(() => game.panels.heroPreview?.hero?.headY, null, { timeout: 30000 });
  const held = await page.evaluate(async () => {
    const preview = game.panels.heroPreview;
    const { hotbar } = game;
    const frames = (n) => new Promise((resolve) => { const next = () => (n-- > 0 ? requestAnimationFrame(next) : resolve()); next(); });
    hotbar.isAvailable = (entry) => Boolean(entry);
    const out = {};
    const gun = [...game.data.items.values()].find((item) => item.equip?.gunClass).id;
    for (const id of ['pickaxe', 'axe', 'sword', 'hoe', 'spear', 'bow', 'fishing_rod', 'chainsaw', gun, null]) {
      Object.defineProperty(hotbar, 'selectedEntry', { configurable: true, get: () => (id ? { item: id } : null) });
      await frames(4);
      out[id] = [preview.hero.toolName ?? preview.hero.weaponId, preview.hero.weaponInHand || Boolean(preview.hero.toolName)];
    }
    delete hotbar.selectedEntry;
    const light = (scene) => [...new Set(scene.materials.filter((m) => m.shaderPath?.fragment === 'heroSkinToon').map((m) => m._floats.uExposure))].join();
    return { out, scene: BABYLON.EngineStore.LastCreatedScene === game.scene, light: [light(preview.scene), light(game.scene)] };
  });
  for (const [id, [shown, inHand]] of Object.entries(held.out)) check(`手に持つ: ${id}`, id === 'null' ? !shown && !inHand : shown === id && inHand, [shown, inHand]);
  check('明るい塗りは持ち物画面だけ', held.light.join(' ') === '1.12 1.04', held.light);
  check('シーンを省いた呼び出しは、ゲームのシーンのまま', held.scene);

  const box = await page.locator('.gear-window__figure').boundingBox();
  const middle = [box.x + box.width / 2, box.y + box.height / 2];
  await page.mouse.move(...middle);
  await page.mouse.down();
  await page.mouse.move(middle[0] + 60, middle[1], { steps: 4 });
  await page.mouse.up();
  const turned = await page.evaluate(() => { const preview = game.panels.heroPreview; const angle = preview.turn; preview.turn = 0; return angle; });
  check('横になぞると回る', Math.abs(turned - 0.38) > 0.5, turned);
  // 顔の正面の向きを、頭の骨から読む（x が正 = 画面の右、y が正 = 上）
  const headMatrix = async (x, y) => {
    await page.mouse.move(x, y);
    await page.waitForTimeout(1500);
    return page.evaluate(() => new Promise((resolve) => {
      const preview = game.panels.heroPreview;
      preview.stand = function read(rig, seconds) {
        delete preview.stand;
        preview.stand(rig, seconds);
        resolve([...rig.nodes.head.computeWorldMatrix(true).asArray()]);
      };
    }));
  };
  const face = [box.x + box.width / 2, box.y + box.height * 0.14];
  const straight = await headMatrix(...face);
  const right = await headMatrix(face[0] + 300, face[1]);
  const down = await headMatrix(face[0], face[1] + 300);
  const [toRight, toDown] = await page.evaluate(([a, ...others]) => {
    const { Matrix, Vector3 } = BABYLON;
    const front = Vector3.TransformNormal(new Vector3(0, 0, -1), Matrix.Invert(Matrix.FromArray(a)));
    return others.map((m) => Vector3.TransformNormal(front, Matrix.FromArray(m)).asArray());
  }, [straight, right, down]);
  check('顔がカーソルを追う（右・下）', toRight[0] > 0.3 && toDown[1] < -0.2, [toRight, toDown]);
  const same = await page.evaluate(() => { const { canvas } = game.panels.heroPreview; game.panels.close(); game.panels.open('inventory'); return canvas.isConnected && document.querySelectorAll('.gear-window__figure').length === 1; });
  check('開き直しても同じ表示を使う', same);
  check('エラーなし', errors.length === 0, errors);
  await browser.close();
  process.exit(fails ? 1 : 0);
})();
