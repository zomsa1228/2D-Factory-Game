// ランプ・炉の光のにじみ（仕様 #673）と、撤去の対象が全体で赤くなること。使い方: python3 -m http.server 8765 を起動してから node tests/lamp-glow.js
// Playwright が必要です。1つでも失敗したら終了コード 1。OUT_DIR を付けると画面も保存する
const { chromium, devices } = require('playwright');
const BASE = process.env.BASE_URL || 'http://localhost:8765/';
const OUT = process.env.OUT_DIR;
let failed = 0;
const check = (name, ok, info = '') => { if (!ok) failed += 1; console.log(`${ok ? 'OK  ' : 'NG  '} ${name} ${ok ? '' : JSON.stringify(info)}`); };

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  for (const [screen, options] of [['PC', { viewport: { width: 900, height: 540 } }], ['スマホ', devices['Pixel 7']]]) {
    const page = await (await browser.newContext({ ...options, serviceWorkers: 'block' })).newPage();
    await require('./no-talk')(page);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route('https://fonts.**', (route) => route.abort());
    await page.goto(`${BASE}index.html?title=0&seed=12345&creative=1&tutorial=0`);
    await page.waitForFunction(() => window.game?.hud && game.player && game.renderer?.impostors?.ready, null, { timeout: 90000 });
    const placed = await page.evaluate(() => {
      const { factory, player, renderer, cameraRig } = game;
      if (game.loadGuard?.config) game.loadGuard.config.sustainSeconds = 1e9;
      game.frameScheduler.stop();
      game.engine.getDeltaTime = () => 50;
      const x = Math.floor(player.position.x);
      const z = Math.floor(player.position.z);
      let y = -Infinity; // 木や坂に当たらないよう、浮かせた床の上に建てる
      for (let i = -10; i < 11; i += 1) for (let j = -10; j < 11; j += 1) y = Math.max(y, factory.groundTop(x + i, z + j));
      y += 6;
      for (let i = -10; i < 11; i += 1) for (let j = -10; j < 11; j += 1) factory.place('foundation', x + i, z + j, 0, null, { free: true, y });
      const put = (id, dx, dz) => { const r = factory.place(id, x + dx, z + dz, 0, null, { free: true, y }); return r.ok ? r.building.id : r.reason; };
      renderer.statusLamps.stateOf = (b, def) => (def.powerMW ? 'run' : null);
      window.T = { x, y, z, maker: put('constructor', -4, 3), seen: put('smelter', 2, 3) };
      player.position.set(x, y, z - 1);
      player.velocity.set(0, 0, 0);
      cameraRig.setDirection(0);
      cameraRig.zoom = cameraRig.targetZoom = 12;
      cameraRig.camera.target.set(x, y, z - 1);
      game.dayClock.minutes = 1380;
      window.step = (n) => { for (let i = 0; i < n; i += 1) game.frame(); };
      step(20);
      return T;
    });
    check(`${screen} 設備を置けた`, /^b/.test(placed.maker) && /^b/.test(placed.seen), placed);
    await page.waitForTimeout(800);
    // にじみ有りと無しで描き、ランプのすぐ外の明るさを比べる
    const measure = () => page.evaluate(async () => {
      const { scene, engine, renderer } = game;
      for (let i = 0; i < 60 && !renderer.glow.isLayerReady?.(); i += 1) { scene.render(); await new Promise((r) => { setTimeout(r, 50); }); }
      for (let i = 0; i < 4; i += 1) { scene.render(); await new Promise((r) => { setTimeout(r, 100); }); }
      const lamp = renderer.statusLamps.lamps.run.mesh;
      const m = lamp.thinInstanceGetWorldMatrices();
      const camera = scene.activeCamera;
      const [w, h] = [engine.getRenderWidth(true), engine.getRenderHeight(true)];
      const at = (p) => BABYLON.Vector3.Project(p, BABYLON.Matrix.Identity(), scene.getTransformMatrix(), camera.viewport.toGlobal(w, h));
      const gl = engine._gl;
      const read = (on) => {
        renderer.glow.isEnabled = on;
        scene.render();
        const all = new Uint8Array(w * h * 4);
        gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, all);
        return all;
      };
      const off = read(false);
      const on = read(true);
      const right = camera.getDirection(BABYLON.Vector3.Right());
      const near = m.map((matrix) => {
        const p = at(matrix.getTranslation().add(right.scale(0.24)));
        const i = (Math.round(h - p.y) * w + Math.round(p.x)) * 4;
        return on[i + 1] - off[i + 1];
      });
      let changed = 0;
      for (let i = 0; i < on.length; i += 4) if (Math.abs(on[i] - off[i]) + Math.abs(on[i + 1] - off[i + 1]) + Math.abs(on[i + 2] - off[i + 2]) > 12) changed += 1;
      return { near, changed: changed / (w * h) };
    });
    const first = await measure();
    check(`${screen} ランプのすぐ外が明るくなる`, first.near.length === 2 && first.near.every((v) => v > 5), first);
    check(`${screen} 画面全体には掛からない`, first.changed > 0 && first.changed < 0.12, first);

    const drawn = await page.evaluate(() => {
      const list = game.renderer.glow.mainTexture.getCustomRenderList(0, game.scene.meshes, game.scene.meshes.length);
      return { hero: list.some((m) => /^HERO/.test(m.name)), tree: list.some((m) => m.metadata?.pickType === 'tree'), count: list.length, all: game.scene.meshes.length };
    });
    check(`${screen} 木と主人公は描き足さない`, !drawn.hero && !drawn.tree && drawn.count < drawn.all, drawn);

    const red = await page.evaluate(() => {
      const { renderer, factory } = game;
      const count = renderer.transportBatch.partsOf(T.maker).length;
      const ok = renderer.showRemoveShape(factory.buildings.get(T.maker));
      return { ok, still: count, copies: renderer.removeShape?.meshes.length };
    });
    check(`${screen} 撤去の対象は、動く部品も動かない部品も赤い`, red.ok && red.still > 0 && red.copies > red.still, red);
    if (OUT) {
      await page.evaluate(() => game.scene.render());
      const url = await page.evaluate(() => { game.scene.render(); return game.engine.getRenderingCanvas().toDataURL('image/png'); });
      require('fs').writeFileSync(`${OUT}/lamp_glow_${screen === 'PC' ? 'pc' : 'phone'}.png`, Buffer.from(url.split(',')[1], 'base64'));
    }
    await page.evaluate(() => game.renderer.clearRemoveShape());

    // スマホで裏に回して戻ったとき（描画の中身が捨てられて作り直される）
    await page.evaluate(() => { window.lose = game.engine._gl.getExtension('WEBGL_lose_context'); lose.loseContext(); });
    await page.waitForTimeout(500);
    await page.evaluate(() => lose.restoreContext());
    await page.waitForFunction(() => !game.engine._contextWasLost && game.renderer.impostors, null, { timeout: 30000 });
    await page.waitForTimeout(1000);
    const again = await measure();
    check(`${screen} 裏に回して戻っても光る`, again.near.length === 2 && again.near.every((v) => v > 5) && again.changed < 0.12, again);
    check(`${screen} エラーなし`, errors.length === 0, errors.slice(0, 3));
    await page.close();
  }
  await browser.close();
  process.exit(failed ? 1 : 0);
})();
