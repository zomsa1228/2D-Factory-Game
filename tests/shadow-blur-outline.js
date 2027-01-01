// 2段の影・遠くのぼかし・撤去の縁の光（仕様 #673）。使い方: python3 -m http.server 8765 を起動してから node tests/shadow-blur-outline.js
// Playwright が必要です。1つでも失敗したら終了コード 1。OUT_DIR を付けると画面も保存する。SCREEN=PC / スマホ で片方だけ
const { chromium, devices } = require('playwright');
const BASE = process.env.BASE_URL || 'http://localhost:8765/';
const OUT = process.env.OUT_DIR;
let failed = 0;
const check = (name, ok, info = '') => { if (!ok) failed += 1; console.log(`${ok ? 'OK  ' : 'NG  '} ${name} ${ok ? '' : JSON.stringify(info)}`); };

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const screens = [['PC', { viewport: { width: 900, height: 540 } }], ['スマホ', devices['Pixel 7']]];
  await Promise.all(screens.filter(([name]) => !process.env.SCREEN || process.env.SCREEN === name).map(async ([screen, options]) => {
    const page = await (await browser.newContext({ ...options, serviceWorkers: 'block' })).newPage();
    await require('./no-talk')(page);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error' && /BJS|shader|WebGL/i.test(m.text())) errors.push(m.text().slice(0, 300)); });
    await page.route('https://fonts.**', (route) => route.abort());
    // 決まった場所の地形を使うので、前の地形（生成5）のワールドで確かめる
    await page.route('**/worldSession.js', async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, body: (await response.text()).replace(/settings\.generator \?\? \d+/, 'settings.generator ?? 5') });
    });
    await page.goto(`${BASE}index.html?title=0&seed=12345&creative=1&tutorial=0`);
    await page.waitForFunction(() => window.game?.hud && game.player && game.renderer?.impostors?.ready, null, { timeout: 120000 });
    const maker = await page.evaluate(() => {
      const { factory, player, cameraRig, engine, scene } = game;
      if (game.loadGuard?.config) game.loadGuard.config.sustainSeconds = 1e9;
      game.frameScheduler.stop();
      engine.getDeltaTime = () => 50;
      const render = scene.render.bind(scene); // 進めるだけのときは描かない
      scene.render = () => {};
      window.step = (n) => { for (let i = 0; i < n; i += 1) game.frame(); };
      window.draw = async (n = 4) => { for (let i = 0; i < n; i += 1) { render(); await new Promise((r) => { setTimeout(r, 40); }); } };
      const [w, h] = [engine.getRenderWidth(true), engine.getRenderHeight(true)];
      window.pixels = () => { render(); render(); const all = new Uint8Array(w * h * 4); engine._gl.readPixels(0, 0, w, h, engine._gl.RGBA, engine._gl.UNSIGNED_BYTE, all); return all; };
      // 変わった画素の割合を、画面の上3分の1と下3分の1に分けて数える
      window.diff = (a, b, limit = 12) => {
        const count = (from, to) => { let n = 0; for (let i = from * w * 4; i < to * w * 4; i += 4) if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > limit) n += 1; return n / ((to - from) * w); };
        const third = Math.floor(h / 3);
        return { all: count(0, h), top: count(h - third, h), bottom: count(0, third) };
      };
      const x = Math.floor(player.position.x);
      const z = Math.floor(player.position.z);
      let y = -Infinity; // 木や坂に当たらないよう、浮かせた床の上に建てる
      for (let i = -10; i < 11; i += 1) for (let j = -10; j < 11; j += 1) y = Math.max(y, factory.groundTop(x + i, z + j));
      y += 6;
      for (let i = -10; i < 11; i += 1) for (let j = -10; j < 11; j += 1) factory.place('foundation', x + i, z + j, 0, null, { free: true, y });
      const put = factory.place('constructor', x - 1, z + 3, 0, null, { free: true, y });
      player.position.set(x, y, z - 1);
      player.velocity.set(0, 0, 0);
      cameraRig.setDirection(0);
      cameraRig.zoom = cameraRig.targetZoom = 12;
      cameraRig.camera.target.set(x, y, z - 1);
      game.dayClock.minutes = 600;
      step(20);
      window.T = { maker: put.building?.id };
      return put.reason ?? 'ok';
    });
    check(`${screen} 設備を置けた`, maker === 'ok', maker);
    const save = async (name) => {
      if (!OUT) return;
      const url = await page.evaluate(() => { pixels(); return game.engine.getRenderingCanvas().toDataURL('image/png'); });
      require('fs').writeFileSync(`${OUT}/${name}_${screen === 'PC' ? 'pc' : 'phone'}.png`, Buffer.from(url.split(',')[1], 'base64'));
    };

    const shadowDiff = () => page.evaluate(async () => {
      await draw();
      const shadows = game.renderer.shadowGenerator;
      const darkness = shadows.getDarkness();
      const on = pixels();
      shadows.setDarkness(1); // 1 = 影を濃くしない（影なしと同じ見た目）
      const off = pixels();
      shadows.setDarkness(darkness);
      return diff(on, off);
    });
    const shade = await shadowDiff();
    check(`${screen} 影が付く`, shade.all > 0.005 && shade.all < 0.5, shade);
    const lists = await page.evaluate(() => {
      const map = game.renderer.shadowGenerator.getShadowMap();
      return { all: map.renderList.length, layers: [0, 1].map((layer) => map.getCustomRenderList(layer, map.renderList, map.renderList.length).length), rate: map.refreshRate };
    });
    check(`${screen} 影は範囲に入る物だけを描く`, lists.layers[0] > 0 && lists.layers[0] < lists.all, lists);
    await save('shadow');

    // 撤去の縁の光
    const outline = await page.evaluate(async () => {
      const { renderer, factory, cameraRig } = game;
      const { highlight } = renderer;
      const before = highlight.shouldRender();
      renderer.clearRemoveShape = ((clear) => () => { if (!window.keep) clear(); })(renderer.clearRemoveShape.bind(renderer));
      renderer.showRemoveShape(factory.buildings.get(T.maker));
      window.keep = true;
      const ring = async () => { await draw(6); const on = pixels(); highlight.isEnabled = false; const off = pixels(); highlight.isEnabled = true; return diff(on, off).all; };
      const first = await ring();
      const drawn = highlight.mainTexture.getCustomRenderList().length;
      cameraRig.setDirection(1); // 向きを変えても、前の型抜きが残らない
      step(30);
      const turned = await ring();
      return { before, during: highlight.shouldRender(), first, turned, drawn };
    });
    check(`${screen} 選んだ物の縁だけが光る`, !outline.before && outline.during && outline.drawn > 0 && outline.first > 0.0005 && outline.first < 0.1 && outline.turned > 0.0005 && outline.turned < 0.1, outline);
    await save('outline');
    const cleared = await page.evaluate(() => { window.keep = false; game.renderer.clearRemoveShape(); return game.renderer.highlight.shouldRender(); });
    check(`${screen} 選ぶのをやめたら描かない`, !cleared, cleared);

    // 遠くのぼかし
    const blurDiff = (pitch) => page.evaluate(async (degrees) => {
      const { cameraRig, distanceBlur } = game;
      cameraRig.setDirection(0);
      cameraRig.basePitch = () => degrees;
      step(60);
      await draw(4);
      const { blurring } = distanceBlur;
      const on = pixels();
      const { magnification } = distanceBlur.options;
      distanceBlur.options.magnification = () => 2;
      await draw(2);
      const off = pixels();
      const stopped = !distanceBlur.blurring;
      distanceBlur.options.magnification = magnification;
      await draw(2);
      return { blurring, stopped, ...diff(on, off, 6) };
    }, pitch);
    const level = await blurDiff(8);
    check(`${screen} 遠くが映ると、遠くだけぼける`, level.blurring && level.stopped && level.all > 0.002 && level.bottom < 0.002, level);
    await save('blur');
    const down = await blurDiff(70);
    check(`${screen} 見下ろすと、ぼかしを外す`, !down.blurring && down.all < 0.002, down);

    // 工場の見渡し（カメラを大きく引く）
    const wide = await page.evaluate(async () => {
      delete game.cameraRig.basePitch;
      game.cameraRig.startOverview();
      game.cameraRig.setOverviewRadius(120);
      step(80);
      return { mode: game.cameraRig.mode, radius: game.cameraRig.camera.radius };
    });
    if (wide.mode === 'overview') {
      const s = await shadowDiff();
      check(`${screen} 工場の見渡しでも影が付く`, s.all > 0.001, { ...wide, ...s });
      await save('overview');
    } else check(`${screen} 工場の見渡しに入れる`, false, wide);

    // スマホで裏に回して戻ったとき（描画の中身が捨てられて作り直される）
    await page.evaluate(() => { window.lose = game.engine._gl.getExtension('WEBGL_lose_context'); lose.loseContext(); });
    await page.waitForTimeout(500);
    await page.evaluate(() => lose.restoreContext());
    await page.waitForFunction(() => !game.engine._contextWasLost && game.renderer.impostors, null, { timeout: 30000 });
    await page.waitForTimeout(1000);
    const again = await shadowDiff();
    check(`${screen} 裏に回して戻っても影が付く`, again.all > 0.001, again);
    check(`${screen} エラーなし`, errors.length === 0, errors.slice(0, 3));
    await page.close();
  }));
  await browser.close();
  process.exit(failed ? 1 : 0);
})();
