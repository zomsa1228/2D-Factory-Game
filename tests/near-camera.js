// 近いときのカメラ（傾き・見上げる・建物の手前で止まる）。使い方: python3 -m http.server 8765 を起動してから node tests/near-camera.js
// Playwright が必要です。1つでも失敗したら終了コード 1。OUT_DIR を付けると画面も保存する
const { chromium } = require('playwright');
const BASE = process.env.BASE_URL || 'http://localhost:8765/';
const OUT = process.env.OUT_DIR;

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  let fails = 0;
  const check = (name, ok, extra = '') => { console.log(`${ok ? 'OK  ' : 'FAIL'} ${name} ${ok ? '' : JSON.stringify(extra)}`); if (!ok) fails += 1; };
  const errors = [];
  const page = await (await browser.newContext({ viewport: { width: 900, height: 520 }, serviceWorkers: 'block' })).newPage();
  await require('./no-talk')(page);
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('https://fonts.**', (route) => route.abort());
  await page.goto(`${BASE}index.html?title=0&seed=12345&creative=1&tutorial=0`);
  await page.waitForFunction(() => window.game?.hud && window.game.playerModel?.headY && window.game.frameScheduler, null, { timeout: 90000 });
  const base = await page.evaluate(() => {
    const { game } = window;
    const { factory, player, cameraRig: rig } = game;
    game.loadGuard.config.sustainSeconds = 1e9;
    game.frameScheduler.stop();
    game.engine.getDeltaTime = () => 50;
    const render = game.scene.render.bind(game.scene);
    game.scene.render = () => {};
    window.step = (n = 60) => { for (let i = 0; i < n; i += 1) game.frame(); };
    window.draw = () => { game.scene.render = render; window.step(4); game.scene.render = () => {}; };
    const clear = (cx, cz) => { for (let i = -1; i < 20; i += 1) for (let j = -1; j < 8; j += 1) if (factory.grid.get(cx + i, cz + j)) return false; return true; };
    let x = Math.floor(player.position.x) + 40;
    let z = Math.floor(player.position.z) + 6;
    for (let n = 0; n < 4000 && !clear(x, z); n += 1) { x += 3; if (n % 60 === 59) { x -= 180; z += 5; } }
    let top = -Infinity;
    for (let i = -6; i < 16; i += 1) for (let j = -14; j < 12; j += 1) top = Math.max(top, factory.groundTop(x + i, z + j));
    const y = top + 1;
    for (let i = -6; i < 16; i += 1) for (let j = -14; j < 12; j += 1) factory.place('foundation', x + i, z + j, 0, null, { free: true, y });
    for (const dx of [-3, 0, 3, 6]) factory.place('coal_generator', x + dx, z, 0, null, { free: true, y });
    window.look = (pz, zoom, pitch = 34) => {
      player.position.set(x + 1.5, y, pz);
      player.velocity.set(0, 0, 0);
      player.peakY = y;
      rig.setDirection(0);
      rig.pitchDegrees = pitch;
      rig.applyZoom(zoom);
      player.faceTowards(rig.yaw + Math.PI, 99);
      window.step();
      const { camera } = rig;
      return { radius: camera.radius, pitch: 90 - (camera.beta * 180) / Math.PI, lift: rig.closeLift, near: rig.near, hidden: !game.playerModel.root.isEnabled(), ghosts: game.seeThrough.ghosts.size, z: camera.globalPosition.z };
    };
    return { x, y, z };
  });
  const look = (...args) => page.evaluate((a) => window.look(...a), args);
  const shot = async (name) => { if (OUT) { await page.evaluate(() => draw()); await page.screenshot({ path: `${OUT}/near-${name}.png` }); } };
  const same = (a, b, e = 0.02) => Math.abs(a - b) < e;
  const open = base.z - 8;
  const behind = base.z + 5.5; // すぐ後ろ（カメラ側）に発電機

  /* 傾きの設定 */
  check('最初の傾きは50', await page.evaluate(() => game.settings.get('cameraTilt') === 50 && game.cameraRig.tilt === 0.5));
  const first = await look(open, 17);
  await shot('far');
  await page.evaluate(() => game.settings.set('cameraTilt', 100));
  const raised = await look(open, 3);
  await shot('open');
  await page.evaluate(() => game.settings.set('cameraTilt', 0));
  const flat = await look(open, 3);
  const farFlat = await look(open, 17);
  const faceFlat = await look(open, 0.8);
  await page.evaluate(() => game.settings.set('cameraTilt', 100));
  const farRaised = await look(open, 17);
  const faceRaised = await look(open, 0.8);
  check('高さだけ上がり、距離と角度は同じ', same(raised.lift, 1.5) && same(flat.lift, 0) && same(raised.radius, flat.radius) && same(raised.pitch, flat.pitch), [raised, flat]);
  check('始まりの距離でも傾き、顔まで寄ったときは変わらない', same(farFlat.lift, 0) && same(farRaised.lift, 4.25) && same(first.lift, 2.125) && same(farRaised.radius, farFlat.radius) && same(farRaised.pitch, farFlat.pitch) && same(faceRaised.lift, faceFlat.lift), [farRaised, farFlat, faceRaised, faceFlat]);
  const build = await page.evaluate(() => { game.cameraRig.setMode('build'); step(); const lift = game.cameraRig.closeLift; game.cameraRig.setMode('play'); step(); return lift; });
  check('建築モードでは傾けない', build === 0, build);
  await page.evaluate(() => game.panels.open('options'));
  const slider = page.locator('input[type="range"][aria-label="カメラの注視角度設定"]');
  check('オプションで変えられる', JSON.stringify(await slider.evaluate((e) => [e.min, e.max, e.step, e.value])) === '["0","100","5","100"]');
  const order = await slider.evaluate((e) => [...e.closest('.save-section').querySelectorAll('input[type="range"]')].slice(0, 4).map((i) => i.getAttribute('aria-label')));
  check('カメラの設定が決めた順に並ぶ', order.join() === 'カメラ感度（マウス）,カメラ感度（スティック）,カメラ感度（タッチ）,カメラの注視角度設定', order);
  if (OUT) { await slider.scrollIntoViewIfNeeded(); await shot('options'); }
  // つまみを1つずつ動かして、数値の表示と設定の両方が変わるか（2.122.1: 表示の計算で止まり、どちらも変わらなかった）。UIと文字の大きさは「適用」で当てるので除く
  const moved = await page.evaluate(() => [...document.querySelectorAll('.options-row input[type="range"]')].filter((e) => e.offsetParent && !e.closest('.ui-scale-setting')).map((e) => {
    const text = () => e.parentElement.querySelector('.options-value')?.textContent;
    const before = { text: text(), values: JSON.stringify(game.settings.values), value: e.value };
    const send = (value) => { e.value = value; e.dispatchEvent(new Event('input', { bubbles: true })); };
    send(Number(e.value) === Number(e.max) ? e.min : e.max);
    const ok = text() !== before.text && JSON.stringify(game.settings.values) !== before.values;
    send(before.value);
    return { label: e.getAttribute('aria-label'), ok, back: text() === before.text };
  }));
  console.log(moved.map((m) => `     ${m.ok && m.back ? 'ok' : 'NG'} ${m.label}`).join('\n'));
  check('オプションのつまみを動かすと、数値の表示と設定が変わる', moved.some((m) => m.label === 'カメラの注視角度設定') && moved.every((m) => m.ok && m.back), moved);
  await slider.focus();
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  check('2目盛り下げると表示も設定も 90 になる', await slider.evaluate((e) => e.parentElement.querySelector('.options-value').textContent === '90' && game.settings.get('cameraTilt') === 90));
  await page.evaluate(() => game.panels.close());
  const lowered = await look(open, 3);
  check('変えた傾きがカメラに効く', same(lowered.lift, 1.35), [lowered, flat]);
  await page.evaluate(() => game.settings.set('cameraTilt', 100));

  // 感度はマウスとタッチで別々に効く
  const turned = await page.evaluate(() => {
    const { canvas, settings, cameraRig } = game;
    const drag = (pointerType) => {
      const send = (type, x) => canvas.dispatchEvent(new PointerEvent(type, { pointerId: 9, pointerType, button: type === 'pointermove' ? -1 : pointerType === 'touch' ? 0 : 2, buttons: 1, clientX: x, clientY: 260, bubbles: true }));
      const before = cameraRig.yaw;
      send('pointerdown', 400); send('pointermove', 420); send('pointermove', 440); send('pointerup', 440);
      return Math.abs(cameraRig.yaw - before);
    };
    const all = () => [drag('mouse'), drag('touch')];
    const base = all();
    settings.set('touchCameraSensitivity', 2);
    const touch = all();
    settings.set('touchCameraSensitivity', 1);
    return { base, touch };
  });
  check('タッチの感度はタッチだけに効く', turned.base[0] > 0 && same(turned.touch[0], turned.base[0], 1e-6) && same(turned.touch[1], turned.base[1] * 2, 1e-6), turned);

  /* 見上げる */
  const config = await page.evaluate(() => game.data.config.camera);
  const up = await page.evaluate((z) => { window.look(z, 3); game.cameraRig.orbit(0, -200); window.step(); return window.look(z, 3, game.cameraRig.pitchDegrees); }, open);
  check('近いときは見上げられる', same(up.pitch, config.nearPitchMin, 0.1), up);
  await shot('up');
  // 傾き0: 立っている地面で止まらず、見上げても潜らない（主人公が消えない）
  await page.evaluate(() => game.settings.set('cameraTilt', 0));
  const feet = { level: await look(open, 3), mid: await look(open, 3, 0), up: await look(open, 3, -20), wide: await look(open, 5.9) };
  check('傾きが0でも、地面で止まらない', Object.values(feet).every((v) => !v.hidden) && same(feet.level.radius, flat.radius) && same(feet.mid.radius, flat.radius), feet);
  await look(open, 3);
  await shot('feet');
  await look(open, 3, -20);
  await shot('feet-up');
  await page.evaluate(() => game.settings.set('cameraTilt', 100));
  await look(open, 3);
  const aim = await page.evaluate(() => { const p = game.player.position; const a = game.aimPointFrom({ x: 450, y: 20 }); return a && { dx: a.x - p.x, dz: a.z - p.z }; });
  check('空を指しても、その方角を狙える', aim && aim.dz > 100 && Math.abs(aim.dx) < 20, aim);
  const back = await look(open, 17, -60);
  check('離れると、今までの角度の下限に戻る', same(back.pitch, config.pitchMin, 0.1), back);

  /* 建物の手前で止まる */
  const near = await look(behind, 5);
  check('近いときは、後ろの建物の手前で止まり、透かさない', near.radius < 5 && near.ghosts === 0 && near.near === 1, near);
  await shot('stop');
  const hug = await look(behind - 1, 3);
  check('背中がふさがっているときは、主人公を隠して前を見せる', hug.hidden && hug.radius < 0.85, hug);
  const clearAgain = await look(open, 3);
  check('広い所へ出ると、元の距離に戻り、主人公が見える', same(clearAgain.radius, flat.radius, 0.05) && !clearAgain.hidden, clearAgain);
  const far = await look(behind, 9);
  check('離れているときは、今までどおり透かす', far.near === 0 && far.ghosts > 0 && far.radius > 10, far);
  check('エラーなし', errors.length === 0, errors);
  await browser.close();
  process.exit(fails ? 1 : 0);
})();
