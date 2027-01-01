// カメラと主人公の間にある建物・地形を透かす。使い方: python3 -m http.server 8765 を起動してから node tests/see-through.js
// Playwright が必要です。1つでも失敗したら終了コード 1。OUT_DIR を付けると画面も保存する
const { chromium } = require('playwright');
const BASE = process.env.BASE_URL || 'http://localhost:8765/';
const OUT = process.env.OUT_DIR;

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  let fails = 0;
  const check = (name, ok, extra = '') => { console.log(`${ok ? 'OK  ' : 'FAIL'} ${name} ${ok ? '' : JSON.stringify(extra)}`); if (!ok) fails += 1; };
  const errors = [];
  const page = await (await browser.newContext({ viewport: { width: 900, height: 540 }, serviceWorkers: 'block' })).newPage();
  await require('./no-talk')(page);
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('https://fonts.**', (route) => route.abort());
  // 決まった場所の地形を使うので、前の地形（生成5）のワールドで確かめる
  await page.route('**/worldSession.js', async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, body: (await response.text()).replace(/settings\.generator \?\? \d+/, 'settings.generator ?? 5') });
  });
  await page.goto(`${BASE}index.html?title=0&seed=12345&creative=1&tutorial=0`);
  await page.waitForFunction(() => window.game?.hud && window.game.player && window.game.frameScheduler, null, { timeout: 90000 });
  await page.waitForTimeout(1500);
  await page.keyboard.press('Shift');

  const base = await page.evaluate(() => {
    const { game } = window;
    const { factory, player, seeThrough, cameraRig } = game;
    if (game.loadGuard?.config) game.loadGuard.config.sustainSeconds = 1e9;
    game.frameScheduler.stop(); // 描くのは下の step だけにして、時間を決まった幅で進める
    game.engine.getDeltaTime = () => 50;
    // 絵は保存するときだけ描く（ソフトウェア描画は遅い）
    const render = game.scene.render.bind(game.scene);
    window.draw = (n = 3) => { game.scene.render = render; window.step(n); game.scene.render = () => {}; };
    game.scene.render = () => {};
    // 木や岩の無い所を探す（浮かせた床の上でも、下に木があると背の高い設備を置けない）
    const clear = (cx, cz) => { for (let i = -1; i < 20; i += 1) for (let j = -1; j < 8; j += 1) if (factory.grid.get(cx + i, cz + j)) return false; return true; };
    let x = Math.floor(player.position.x) + 40;
    let z = Math.floor(player.position.z) + 6;
    for (let n = 0; n < 4000 && !clear(x, z); n += 1) { x += 3; if (n % 60 === 59) { x -= 180; z += 5; } }
    let top = -Infinity;
    for (let i = -4; i < 26; i += 1) for (let j = -14; j < 10; j += 1) top = Math.max(top, factory.groundTop(x + i, z + j));
    const y = top + 4;
    for (let i = -4; i < 26; i += 1) for (let j = -14; j < 10; j += 1) factory.place('foundation', x + i, z + j, 0, null, { free: true, y });
    window.step = (n = 20) => { for (let i = 0; i < n; i += 1) game.frame(); };
    window.go = (px, py, pz, { dir = 0, zoom = 14 } = {}) => {
      player.position.set(px, py, pz);
      player.velocity.set(0, 0, 0);
      player.peakY = py;
      cameraRig.setDirection(dir);
      cameraRig.zoom = zoom;
      cameraRig.targetZoom = zoom;
      cameraRig.camera.target.set(px, py, pz);
      window.step();
    };
    window.kinds = () => [...seeThrough.ghosts.values()].map((ghost) => ghost.entry.def.id).sort();
    window.put = (id, dx, dz, r = 0, options = {}) => {
      const result = factory.place(id, x + dx, z + dz, r, null, { free: true, y, ...options });
      return result.ok ? result.building.id : result.reason;
    };
    return { x, y, z, opacity: seeThrough.config.opacity };
  });
  const shot = async (name) => {
    if (!OUT) return;
    await page.evaluate(() => window.draw());
    await page.waitForTimeout(500);
    const url = await page.evaluate(() => { window.draw(1); return game.engine.getRenderingCanvas().toDataURL('image/jpeg', 0.9); });
    require('fs').writeFileSync(`${OUT}/see_${name}.jpg`, Buffer.from(url.split(',')[1], 'base64'));
  };
  const run = (fn, arg = base) => page.evaluate(fn, arg);

  /* ---------- 初めて透かすとき ---------- */
  // 半透明用の用意ができるまでは元のまま描く。ここで使う種類の用意を済ませるので、後の確認は待たずに進められる
  let r = await run(async ({ x, y, z }) => {
    const { factory, renderer } = game;
    const out = {};
    for (const [id, dy, dz] of [['coal_generator', 0, 4.7], ['foundation', 3, 1.8], ['pipe_mk1', 1, 1.8], ['belt_mk1', 1, 1.8]]) {
      const before = new Set(factory.buildings.keys());
      if (id === 'coal_generator') window.put(id, 0, 0);
      else for (let i = 0; i < 5; i += 1) factory.place(id, x + i, z, 1, null, { free: true, y: y + dy });
      const added = [...factory.buildings.keys()].filter((key) => !before.has(key));
      let gap = false;
      for (let i = 0; i < 200 && !window.kinds().includes(id); i += 1) {
        window.go(x + (id === 'coal_generator' ? 1.5 : 2.5), y, z + dz);
        for (const { mesh } of game.seeThrough.batch.groups.values()) if (mesh.isVisible && !mesh.isReady(true)) gap = true;
        await new Promise((resolve) => { setTimeout(resolve, 30); });
      }
      out[id] = { shown: window.kinds().includes(id), gap };
      for (const key of added) factory.remove(key, { force: true });
      window.step();
    }
    return { out, hidden: renderer.transportBatch.hidden.size };
  });
  check('初めて透かすときも、用意ができてから切り替わる', Object.values(r.out).every(({ shown, gap }) => shown && !gap) && r.hidden === 0, r);

  /* ---------- 設備 ---------- */
  r = await run(({ x, y, z }) => {
    const id = window.put('coal_generator', 0, 0);
    window.step();
    const batch = game.renderer.transportBatch;
    const drawn = () => batch.byBuilding.get(id).parts.every(({ group, slot }) => group.matrices[slot * 16 + 15] === 1);
    window.go(x + 12, y, z + 4.7);
    const away = { kinds: window.kinds(), drawn: drawn() };
    window.go(x + 1.5, y, z + 4.7);
    const ghost = game.seeThrough.ghosts.get(id);
    const behind = { kinds: window.kinds(), drawn: drawn(), alpha: ghost?.alpha, copies: ghost?.parts.length, live: ghost?.live.length, pitch: 90 - (game.cameraRig.camera.beta * 180) / Math.PI, want: game.cameraRig.basePitch() };
    window.go(x + 1.5, y, z - 2);
    const front = window.kinds();
    window.go(x + 1.5, y, z + 4.7, { dir: 2 });
    const turned = { kinds: window.kinds(), drawn: drawn(), left: game.scene.meshes.filter((mesh) => mesh.name.startsWith('see_through_') && mesh.isVisible).length };
    window.go(x + 1.5, y, z + 4.7);
    window.generator = id;
    return { away, behind, front, turned };
  });
  check('離れていれば透けない', r.away.kinds.length === 0 && r.away.drawn, r);
  check('設備の裏に立つと、その設備だけが決めた濃さになる', r.behind.kinds.join() === 'coal_generator' && !r.behind.drawn && Math.abs(r.behind.alpha - base.opacity) < 1e-6 && r.behind.copies > 0, r);
  check('カメラの角度は変わらない', Math.abs(r.behind.pitch - r.behind.want) < 0.01, r.behind);
  check('設備の手前では透けない', r.front.length === 0, r);
  check('カメラを回すと元に戻り、写しも残らない', r.turned.kinds.length === 0 && r.turned.drawn && r.turned.left === 0, r);
  await shot('generator');

  r = await run(() => {
    const before = window.kinds();
    game.factory.remove(window.generator, { force: true });
    window.step();
    return { before, after: window.kinds(), hidden: game.renderer.transportBatch.hidden.size, left: game.scene.meshes.filter((mesh) => mesh.name.startsWith('see_through_') && mesh.isVisible).length };
  });
  check('透けている間に撤去しても、何も残らない', r.before.length === 1 && r.after.length === 0 && r.hidden === 0 && r.left === 0, r);

  /* ---------- 壁・屋根・高い土台・パイプ・ベルト ---------- */
  r = await run(({ x, y, z }) => {
    const { factory } = game;
    for (let i = 0; i < 6; i += 2) {
      window.put('wall', i, 0);
      window.put('wall', 0, i, 1);
      window.put('wall', 6, i, 1);
      window.put('wall', i, 6);
    }
    for (let i = 0; i < 6; i += 2) for (let j = 0; j < 6; j += 2) factory.place('roof', x + i, z + j, 0, null, { free: true });
    window.go(x + 3, y, z + 6.6);
    const outside = window.kinds();
    window.step(1);
    // 透けている間に別の屋根を置く（まとめ描きの作り直し）
    factory.place('roof', x + 12, z + 1, 0, null, { free: true, y: y + 4 });
    window.step(3);
    const slots = game.renderer.roofs.slots;
    const kept = [...slots.hidden].every((id) => slots.byId.get(id).every((part) => part.buffer[part.slot * 16 + 15] === 0)) && slots.hidden.size > 0;
    window.go(x + 3, y, z + 3);
    const inside = window.kinds();
    window.go(x + 3, y, z - 3); // 家の手前の床の上
    return { outside, kept, inside, hidden: slots.hidden.size };
  });
  check('家の裏では、間の壁と屋根が透ける', r.outside.includes('wall') && r.outside.includes('roof'), r);
  check('まとめ描きを作り直しても、透けたまま', r.kept, r);
  check('家の中では、屋根は切り取る処理に任せ、ほかの物も透かさない', r.inside.length === 0, r);
  check('離れると元に戻る', r.hidden === 0, r);

  r = await run(({ x, y, z }) => {
    const { factory } = game;
    const put = (id, dy) => { for (let i = 0; i < 5; i += 1) factory.place(id, x + 14 + i, z, 1, null, { free: true, y: y + dy }); };
    const seen = {};
    for (const [id, dy] of [['foundation', 3], ['pipe_mk1', 1], ['belt_mk1', 1]]) {
      const before = new Set(factory.buildings.keys());
      put(id, dy);
      window.go(x + 16.5, y, z + 1.8);
      seen[id] = [window.kinds().includes(id), factory.buildings.size - before.size];
      for (const key of [...factory.buildings.keys()]) if (!before.has(key)) factory.remove(key, { force: true });
      window.step();
    }
    return { seen, left: window.kinds(), ids: [...game.data.buildings.keys()].filter((id) => /belt|conveyor|pipe/.test(id)) };
  });
  check('高い土台・パイプ・ベルトも透ける', Object.values(r.seen).every((value) => value[0] === true) && r.left.length === 0, r);

  /* ---------- 透かさない場面 ---------- */
  r = await run(({ x, y, z }) => {
    window.go(x + 3, y, z + 6.6);
    const play = window.kinds().length;
    game.buildMode.enter();
    window.step();
    const build = window.kinds().length;
    game.buildMode.exit();
    window.step();
    const again = window.kinds().length;
    const cost = [];
    for (let i = 0; i < 200; i += 1) {
      const start = performance.now();
      game.seeThrough.scan({ position: game.player.position, height: game.player.bodyHeight, terrain: true });
      cost.push(performance.now() - start);
    }
    return { play, build, again, scanMs: cost.sort((a, b) => a - b)[100] };
  });
  check('建築モードでは透けず、戻ると透ける', r.play > 0 && r.build === 0 && r.again > 0, r);
  check('間にある物を探す時間が短い（中央値 1ms 未満）', r.scanMs < 1, r);

  /* ---------- 地形 ---------- */
  r = await run(async () => {
    const { factory, seeThrough, cameraRig } = game;
    // シード 12345 の、北側が高さ7以上の崖になっている所
    const spot = { x: 2560.5, y: factory.terrainSurface(2560.5, 2772.5), z: 2772.5, dir: 2 };
    if (factory.terrainSurface(spot.x, spot.z + 6) < spot.y + 5) throw new Error('崖の場所が変わった');
    window.go(spot.x, spot.y, spot.z, spot);
    for (let i = 0; i < 200 && (i < 40 || seeThrough.cut.strength < 1); i += 1) { // 周りの地形と、半透明用の用意が済むまで
      window.step(1);
      await new Promise((resolve) => { setTimeout(resolve, 20); });
    }
    const behind = { strength: seeThrough.cut.strength, copies: seeThrough.terrainGhosts.size, pitch: 90 - (cameraRig.camera.beta * 180) / Math.PI };
    return { spot, behind, want: cameraRig.basePitch() };
  });
  check('崖の裏では地形が透け、カメラの角度は変わらない', r.behind.strength === 1 && r.behind.copies > 0 && Math.abs(r.behind.pitch - r.want) < 0.01, r);
  await shot('cliff');
  r = await run(({ x, y, z }) => {
    window.go(x + 20, y, z);
    return { strength: game.seeThrough.cut.strength, copies: game.seeThrough.terrainGhosts.size, section: game.seeThrough.section.isEnabled() };
  });
  check('離れると地形も元に戻る', r.strength === 0 && r.copies === 0 && !r.section, r);

  /* ---------- 乗り物 ---------- */
  r = await run(({ x, y, z }) => {
    const id = window.put('coal_generator', 14, 0);
    const car = game.vehicles.spawn('explorer', x + 15, z + 5, 0);
    Object.assign(car, { x: x + 15.5, y, z: z + 5 });
    window.go(x + 15.5, y, z + 5);
    game.enterVehicle(car);
    window.step(10);
    const driving = { on: game.driving === car.id, kinds: window.kinds() };
    game.exitVehicle();
    game.factory.remove(id, { force: true });
    window.step();
    return driving;
  });
  check('乗り物に乗っている間も、間の設備が透ける', r.on && r.kinds.includes('coal_generator'), r);

  /* ---------- 巨大Hub ---------- */
  r = await run(() => {
    const { factory, layout } = game;
    factory.remove(game.escapePod.id, { force: true });
    const result = factory.place('hub_giant', layout.hub.x - 11, layout.hub.z - 8, 0, null, { free: true });
    for (const task of [...game.hub.tutorial]) game.hub.completeTask(task.id);
    game.syncGiantHub();
    const { core } = factory.giantHub;
    if (!core) return { reason: result.reason };
    window.hubAt = (dx, dz) => { window.go(core.x + dx, core.y ?? 0, core.z + dz); return window.kinds(); };
    return { inside: window.hubAt(14, 8) };
  });
  check('巨大Hub の中の開けた所では、何も透けない', r.inside?.length === 0, r);
  await shot('hub_inside');
  r = await run(() => window.hubAt(20, 22.5));
  check('巨大Hub の壁の外では、間の壁と中の物がまとめて透ける', r.includes('wall') && r.includes('hub_challenge'), r);
  await shot('hub_north');

  check('ページのエラーが無い', errors.length === 0, errors);
  await browser.close();
  console.log(fails ? `失敗 ${fails} 件` : 'すべて成功');
  process.exit(fails ? 1 : 0);
})();
