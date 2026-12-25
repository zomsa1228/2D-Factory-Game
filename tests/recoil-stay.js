// 反動で上がった視点が、撃ち終わっても自動で戻らないこと。
// 使い方: python3 -m http.server 8765 を起動してから node tests/recoil-stay.js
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
  await page.goto(`${BASE}index.html?title=0&seed=12345&creative=1&tutorial=0`);
  await page.waitForFunction(() => window.game?.hud && window.game.player && window.game.frameScheduler, null, { timeout: 90000 });
  await page.waitForTimeout(3000);
  await page.evaluate(() => {
    const { game } = window;
    if (game.loadGuard?.config) game.loadGuard.config.sustainSeconds = 1e9;
    game.frameScheduler.stop();
    game.engine.getDeltaTime = () => 25;
    game.scene.render = () => {};
    window.step = (n) => { for (let i = 0; i < n; i += 1) game.frame(); };
    game.fpAim.toggleView(true);
    step(40);
  });
  const deg = (rad) => (rad * 180) / Math.PI;
  const look = () => page.evaluate(() => ({ pitch: game.fpAim.pitch, yaw: game.cameraRig.yaw }));
  // 撃ち終わってから、実時間で0.4秒以上・ゲームの中で3秒待つ
  const wait = async () => { await page.waitForTimeout(400); await page.evaluate(() => step(120)); };
  // shots 発撃つ。pull = 撃ったあと自分で照準を下げる量（度）
  const fire = async ({ id, aim, shots, pull = 0 }) => {
    const vertical = await page.evaluate(({ id, aim }) => {
      if (game.inventory.count(id) < 1) game.inventory.add(id, 1);
      game.hotbar.assign(0, id);
      game.hotbar.select(0);
      game.fpAim.toggled = aim;
      step(40);
      game.fpAim.pitch = 0;
      return game.hotbar.equipOf(game.hotbar.selectedEntry).recoil?.vertical ?? 0.3;
    }, { id, aim });
    const start = await look();
    await page.evaluate(({ shots, pull }) => {
      const equip = game.hotbar.equipOf(game.hotbar.selectedEntry);
      for (let i = 0; i < shots; i += 1) { game.fireShot(equip, null); step(4); }
      if (pull) game.fpAim.look(0, (-pull * Math.PI) / 180);
    }, { shots, pull });
    const shot = await look();
    await wait();
    const end = await look();
    return { active: await page.evaluate(() => game.fpAim.active), expected: vertical * shots - pull, start: deg(start.pitch), shot: deg(shot.pitch), end: deg(end.pitch), turned: deg(end.yaw - shot.yaw) };
  };
  const stays = (r) => Math.abs(r.shot - r.start - r.expected) < 0.02 && Math.abs(r.end - r.shot) < 0.001 && Math.abs(r.turned) < 0.001;

  for (const [name, options] of [
    ['構えて1発', { id: 'gun_desert_eagle', aim: true, shots: 1 }],
    ['構えて10連射', { id: 'gun_ak6d', aim: true, shots: 10 }],
    ['構えずに5連射', { id: 'gun_ak6d', aim: false, shots: 5 }],
    ['弓', { id: 'bow', aim: true, shots: 1 }],
  ]) {
    const r = await fire(options);
    check(`${name}: 反動の分だけ上がり、そのまま戻らない`, r.active === options.aim && stays(r), r);
  }
  const pulled = await fire({ id: 'gun_ak6d', aim: true, shots: 10, pull: 8.5 });
  check('自分で下げて抑えたら、撃ち終わっても狙いより下がらない', stays(pulled) && Math.abs(pulled.end) < 0.02, pulled);

  // 「反動の戻り向上」の代わりに、反動軽減を5%ずつ足した
  const cuts = await page.evaluate(() => {
    const id = 'gun_ak6d';
    const base = game.data.items.get(id).equip;
    return ['muzzle_light', 'muzzle_long', 'muzzle_composite', 'muzzle_compensator'].map((part) => Math.round((1 - game.gunsmith.apply(id, base, { muzzle: [part] }).recoil.vertical / base.recoil.vertical) * 100));
  });
  check('反動軽減は 軽量10・ロング10・複合20・コンペンセイター15%', JSON.stringify(cuts) === '[10,10,20,15]', cuts);
  check('エラーが出ない', errors.length === 0, errors);
  await browser.close();
  process.exit(fails ? 1 : 0);
})();
