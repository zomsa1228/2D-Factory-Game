// 弾と矢の残像・風切り音と、一人称の銃口の光が照準を隠さないこと
// 使い方: python3 -m http.server 8765 を起動してから node tests/shot-trail.js
// Playwright が必要です。1つでも失敗したら終了コード 1
const { chromium } = require('playwright');
const BASE = process.env.BASE_URL || 'http://localhost:8765/';

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  let fails = 0;
  const check = (name, ok, extra = '') => { console.log(`${ok ? 'OK  ' : 'FAIL'} ${name} ${JSON.stringify(extra)}`); if (!ok) fails += 1; };
  const errors = [];
  const page = await (await browser.newContext({ viewport: { width: 640, height: 360 }, serviceWorkers: 'block' })).newPage();
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('https://fonts.**', (route) => route.abort());
  await page.goto(`${BASE}index.html?title=0&seed=12345&creative=1&tutorial=0`);
  await page.waitForFunction(() => window.game?.hud && window.game.player && window.game.frameScheduler && window.game.renderer.impostors?.ready, null, { timeout: 90000 });
  await page.waitForTimeout(1000);
  const result = await page.evaluate(async () => {
    const { game } = window;
    const { effects } = game.renderer;
    game.loadGuard.config.sustainSeconds = 1e9;
    game.frameScheduler.stop();
    game.engine.getDeltaTime = () => 1000 / 60;
    game.dayClock.minutes = 720;
    const render = game.scene.render.bind(game.scene);
    game.scene.render = () => {};
    const step = (n) => { for (let i = 0; i < n; i += 1) game.frame(); };
    const streaks = () => game.scene.meshes.filter((mesh) => mesh.name === 'shot_streak').length;
    const played = [];
    const play = game.audio.play.bind(game.audio);
    game.audio.play = (name, options) => { played.push(name); return play(name, options); };
    const pixels = async () => { render(); const gl = game.engine._gl; const w = game.engine.getRenderWidth(); const h = game.engine.getRenderHeight(); const data = new Uint8Array(w * h * 4); gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, data); return { w, h, data }; };
    // 画面中央の周り（高さの1割の四角）で、大きく色が変わった画素の割合
    const changed = (a, b) => {
      const half = Math.round(a.h * 0.1);
      let count = 0;
      for (let y = -half; y < half; y += 1) for (let x = -half; x < half; x += 1) {
        const i = ((a.h / 2 + y) * a.w + a.w / 2 + x) * 4;
        if (Math.abs(a.data[i] - b.data[i]) + Math.abs(a.data[i + 1] - b.data[i + 1]) + Math.abs(a.data[i + 2] - b.data[i + 2]) > 90) count += 1;
      }
      return count / (4 * half * half);
    };
    game.player.position.x += 9;
    const out = { ready: Object.entries(effects.streaks).map(([name, mesh]) => [name, mesh.material.isReady(mesh, true)]) };
    const items = [...game.data.items.values()];
    const shotgun = items.find((item) => item.equip?.type === 'shotgun').id;
    for (const id of ['bow', 'gun_ak6d', shotgun]) {
      game.inventory.add(id, 1);
      game.hotbar.assign(0, id);
      game.hotbar.select(0);
      step(30);
      const equip = game.hotbar.equipOf(game.hotbar.selectedEntry);
      const fire = () => { game.ammo.set(id, 30); game.combat.readyTick = 0; game.bowCharge = 1; game.fireShot(equip, { x: game.player.position.x + 9, z: game.player.position.z + 5 }); };
      played.length = 0;
      fire();
      step(4);
      const row = { sounds: [...new Set(played)], trails: effects.trails.length, shown: effects.trails.filter((trail) => trail.streak.isEnabled() && trail.haze.isEnabled()).length };
      step(400);
      row.left = [effects.trails.length, streaks()];
      out[id] = row;
      if (id !== 'gun_ak6d') continue;
      game.fpAim.toggleView(true);
      game.fpAim.setHeld('mouse', true);
      for (let i = 0; i < 40; i += 1) { step(2); await new Promise((resolve) => { setTimeout(resolve, 20); }); }
      game.fpAim.kick = ((kick) => (used) => { const { pitch } = game.fpAim; kick(used); game.fpAim.pitch = pitch; game.fpAim.kickAmount = 0; })(game.fpAim.kick.bind(game.fpAim));
      fire(); step(1); render();
      await new Promise((resolve) => { setTimeout(resolve, 500); });
      step(60);
      const before = await pixels();
      fire();
      out.aim = [];
      for (let i = 0; i < 3; i += 1) { step(1); out.aim.push(Number(changed(before, await pixels()).toFixed(3))); }
      out.active = game.fpAim.active;
      game.fpAim.setHeld('mouse', false);
      game.fpAim.toggleView(false);
      step(60);
    }
    return out;
  });
  check('残像の素材は1発目から描ける', result.ready.every(([, ready]) => ready), result.ready);
  const { bow, gun_ak6d: rifle, ready, aim, active, ...rest } = result;
  const shotgun = Object.values(rest)[0];
  check('矢に尾と風の跡が付き、放つ音が鳴る', bow.trails === 1 && bow.shown === 1 && bow.sounds.includes('arrowRelease') && !bow.sounds.includes('shotWhoosh'), bow);
  check('弾に尾と風の跡が付き、風切り音が鳴る', rifle.trails === 1 && rifle.shown === 1 && rifle.sounds.includes('shotWhoosh'), rifle);
  check('散弾は粒の数だけ付く', shotgun.trails > 1 && shotgun.shown === shotgun.trails, shotgun);
  check('消えたあとに何も残らない', [bow, rifle, shotgun].every((row) => row.left[0] === 0 && row.left[1] === 0), [bow.left, rifle.left, shotgun.left]);
  check('一人称で構えて撃っても、照準の周りが隠れない', active && aim.every((ratio) => ratio < 0.15), { active, aim });
  check('エラーなし', errors.length === 0, errors);
  await browser.close();
  process.exit(fails ? 1 : 0);
})();
