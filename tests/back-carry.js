// 装備を背中に背負い、使うときだけ手に持つ。使い方: python3 -m http.server 8765 を起動してから node tests/back-carry.js
// Playwright が必要です。1つでも失敗したら終了コード 1。OUT_DIR を付けると画面も保存する
const { chromium } = require('playwright');
const BASE = process.env.BASE_URL || 'http://localhost:8765/';
const OUT = process.env.OUT_DIR;

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  let fails = 0;
  const check = (name, ok, extra = '') => { console.log(`${ok ? 'OK  ' : 'FAIL'} ${name} ${ok ? '' : JSON.stringify(extra)}`); if (!ok) fails += 1; };
  const errors = [];
  const page = await (await browser.newContext({ viewport: { width: 520, height: 560 }, serviceWorkers: 'block' })).newPage();
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('https://fonts.**', (route) => route.abort());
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
    const nodes = {};
    for (const node of game.playerModel.root.getDescendants(false)) nodes[node.name] ??= node;
    const at = (name) => { nodes[name].computeWorldMatrix(true); return nodes[name].getAbsolutePosition(); };
    // 持ち物のモデルは主人公の子ではないので、位置は setWeapon に渡ったモデルから読む
    const setWeapon = game.playerModel.setWeapon.bind(game.playerModel);
    game.playerModel.setWeapon = (id, mesh) => { window.carried = mesh; setWeapon(id, mesh); };
    window.hold = (id) => {
      if (game.inventory.count(id) < 1) game.inventory.add(id, 1);
      game.hotbar.assign(0, id);
      game.hotbar.select(0);
      window.step(3);
    };
    const tools = game.scene.meshes.filter((mesh) => /pickaxe|axe/i.test(mesh.name) && /TOOL/i.test(mesh.name));
    window.state = () => {
      const mesh = window.carried;
      const live = Boolean(mesh && !mesh.isDisposed());
      const near = (name) => (live ? Math.hypot(...['x', 'y', 'z'].map((k) => mesh.position[k] - at(name)[k])) : null);
      const chest = at('upper_chest');
      return { id: game.playerModel.weaponId, tool: game.playerModel.toolName, live, chest: near('upper_chest'), right: near('hand.R'), left: near('hand.L'), held: game.playerModel.weaponInHand, handTool: tools.some((t) => t.isEnabled(false)) };
    };
    window.shot = async (yaw = 0.5) => {
      const root = game.playerModel.root;
      const f = root.rotation.y + yaw;
      const camera = window.testCamera ??= new BABYLON.FreeCamera('test', BABYLON.Vector3.Zero(), game.scene);
      camera.position = root.position.add(new BABYLON.Vector3(Math.sin(f) * 2.6, 1.5, Math.cos(f) * 2.6));
      camera.fov = 0.8; camera.minZ = 0.1;
      camera.setTarget(root.position.add(new BABYLON.Vector3(0, 1, 0)));
      const old = game.scene.activeCamera; const list = game.scene.activeCameras;
      const draw = () => { game.scene.activeCameras = null; game.scene.activeCamera = camera; render(); render(); const url = game.engine.getRenderingCanvas().toDataURL('image/png'); game.scene.activeCamera = old; game.scene.activeCameras = list; return url; };
      draw();
      await new Promise((done) => { setTimeout(done, 700); });
      return draw();
    };
  });
  const state = () => page.evaluate(() => window.state());
  const step = (n) => page.evaluate((count) => window.step(count), n);
  const shot = async (name, yaw) => {
    if (!OUT) return;
    const url = await page.evaluate((y) => window.shot(y), yaw);
    require('fs').writeFileSync(`${OUT}/${name}.png`, Buffer.from(url.split(',')[1], 'base64'));
  };
  const onBack = (s) => s.live && !s.held && s.chest < 0.9;

  for (const id of ['pickaxe', 'axe', 'hoe', 'sickle', 'sword', 'spear', 'chainsaw', 'gun_mosin', 'bow', 'fishing_rod']) {
    await page.evaluate((item) => window.hold(item), id);
    const s = await state();
    check(`${id}: 選んだだけなら背中`, s.id === id && onBack(s) && !s.tool && !s.handTool, s);
    await shot(`back-${id}`);
  }

  // クワ・鎌: 振る間だけ手、終わると背中
  for (const id of ['hoe', 'sickle']) {
    await page.evaluate((item) => { window.hold(item); game.playerModel.slash(); }, id);
    await step(1);
    const mid = await state();
    await step(6);
    const s = await state();
    check(`${id}: 取り出す途中は背中と手の間`, mid.held && mid.chest < s.chest, { mid, s });
    check(`${id}: 振る間は手`, s.held && s.right < 0.6, s);
    await shot(`use-${id}`, 2.4);
    await step(60);
    check(`${id}: 振り終えると背中`, onBack(await state()), await state());
  }

  // ピッケル・斧: 採掘の間だけ手（0.1秒で背中から動く）
  for (const id of ['pickaxe', 'axe']) {
    await page.evaluate((item) => {
      window.hold(item);
      const { x, z } = game.player.position;
      const nodes = item === 'axe' ? [...game.trees.values()] : [...game.factory.resourceNodes.values()].filter((n) => game.data.items.get(n.resource)?.category !== 'fluid');
      nodes.sort((a, b) => Math.hypot(a.x - x, a.z - z) - Math.hypot(b.x - x, b.z - z));
      game.startMining(nodes[0]);
    }, id);
    await step(1);
    const a = await state();
    await step(6);
    const b = await state();
    check(`${id}: 採掘の始めは背中から手へ動く`, a.live && a.tool === id && !a.handTool, a);
    check(`${id}: 採掘中は手`, b.tool === id && b.handTool && !b.live, b);
    await shot(`use-${id}`, 2.4);
    await page.evaluate(() => { game.stopMining(); window.step(3); });
    check(`${id}: 採掘が終わると背中`, onBack(await state()) && !(await state()).handTool, await state());
  }

  // 弓: 引く間は左手、放ってしばらくすると背中
  await page.evaluate(() => { window.hold('bow'); game.inventory.add('arrow', 20); game.aimHold = { equip: game.hotbar.equipOf(game.hotbar.selectedEntry), item: 'bow', dir: null, startedAt: performance.now() - 5000 }; });
  await step(14);
  let s = await state();
  check('弓: 引く間は左手', s.held && s.left < 0.35, s);
  await shot('use-bow', 2.4);
  await shot('use-bow-side', 1.2);
  await page.evaluate(() => { game.aimHold = null; game.playerModel.fire(); });
  await step(80);
  check('弓: 使い終わると背中', onBack(await state()), await state());

  // 釣り竿: 浮きを投げてから引くまで手
  await page.evaluate(() => { window.hold('fishing_rod'); const p = game.player.position; game.fishing.state = { x: p.x + 2, z: p.z, y: 0, phase: 'wait', until: 1e9, biteUntil: 0 }; game.fishing.showBobber(true); });
  await step(12);
  s = await state();
  check('釣り竿: 釣る間は手', s.held && s.right < 0.8, s);
  await shot('use-fishing_rod', 2.0);
  await page.evaluate(() => game.fishing.reelIn());
  await step(40);
  check('釣り竿: 引くと背中', onBack(await state()), await state());

  // 一人称: ずっと手に持つ（手前の持ち物が出たまま、体は隠れる）
  for (const id of ['pickaxe', 'sickle', 'sword', 'bow', 'fishing_rod', 'gun_mosin']) {
    await page.evaluate((item) => { window.hold(item); if (!game.fpAim.viewFirst) game.fpAim.toggleView(); window.step(60); }, id);
    const fp = await page.evaluate(() => ({ body: game.fpAim.bodyHidden, view: Boolean(game.fpAim.view), id: game.fpAim.view?.weaponId ?? game.fpAim.view?.itemId }));
    check(`${id}: 一人称では使わなくても手に持つ`, fp.body && fp.view && (fp.id === undefined || fp.id === id), fp);
  }
  check('エラーなし', errors.length === 0, errors);
  await browser.close();
  process.exit(fails ? 1 : 0);
})();
