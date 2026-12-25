// 一人称のダッシュ・しゃがみ・スライディングのカメラの動き。
// 使い方: python3 -m http.server 8765 を起動してから node tests/fp-motion.js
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
  await page.goto(`${BASE}index.html?title=0&seed=12345&creative=1&tutorial=0`);
  await page.waitForFunction(() => window.game?.hud && window.game.player && window.game.frameScheduler, null, { timeout: 90000 });
  await page.waitForTimeout(3000);
  await page.evaluate(() => {
    const { game } = window;
    if (game.loadGuard?.config) game.loadGuard.config.sustainSeconds = 1e9;
    game.frameScheduler.stop();
    game.engine.getDeltaTime = () => 25;
    const render = game.scene.render.bind(game.scene);
    game.scene.render = () => {};
    window.draw = () => { game.scene.render = render; game.frame(); game.scene.render = () => {}; };
    const deg = (rad) => (rad * 180) / Math.PI;
    window.look = () => {
      const { camera } = game.cameraRig;
      const world = camera.getWorldMatrix();
      const right = BABYLON.Vector3.TransformNormal(BABYLON.Vector3.Right(), world);
      const aspect = game.engine.getRenderWidth() / game.engine.getRenderHeight();
      return {
        state: game.player.moveState,
        eye: game.fpAim.eye().y - game.player.position.y,
        camera: BABYLON.Vector3.Distance(camera.globalPosition, game.fpAim.eye()),
        roll: deg(Math.asin(right.y)),
        fov: deg(2 * Math.atan(Math.tan(camera.fov / 2) * aspect)),
      };
    };
    // n フレーム進めて、毎フレームのカメラを返す
    window.film = (n) => Array.from({ length: n }, () => { game.frame(); return look(); });
    window.reset = () => {
      Object.assign(game.player.position, window.start);
      game.player.velocity.set(0, 0, 0);
      game.dashOn = false;
      film(20);
    };
    game.fpAim.toggleView(true);
    film(40);
  });
  // 何にもぶつからずに 14 マス走れる場所と向きを探す
  const lane = await page.evaluate(() => {
    const { player, cameraRig } = game;
    const home = { x: player.position.x, z: player.position.z };
    for (let turn = 0; turn < 16; turn += 1) {
      const yaw = (turn * Math.PI) / 8;
      for (const back of [0, 5, 10]) {
        const from = { x: home.x - Math.sin(yaw) * back, y: 0, z: home.z - Math.cos(yaw) * back };
        Object.assign(player.position, from);
        player.velocity.set(0, 0, 0);
        const dir = { x: Math.sin(yaw), z: Math.cos(yaw) };
        let clear = true;
        for (let i = 0; i < 130; i += 1) {
          player.tick(1 / 60, dir, true);
          if (i > 30 && player.horizontalSpeed < player.config.dashSpeed - 0.1) clear = false;
        }
        const far = Math.hypot(player.position.x - from.x, player.position.z - from.z);
        if (clear && far > 14 && player.onGround && Math.abs(player.position.y - from.y) < 0.01) {
          window.start = from;
          cameraRig.camera.alpha = -Math.PI / 2 - yaw;
          return { turn, back };
        }
      }
    }
    return null;
  });
  if (!lane) throw new Error('走れる場所が見つからない');
  const film = (n) => page.evaluate((count) => window.film(count), n);
  const reset = () => page.evaluate(() => window.reset());
  const shot = async (name) => { if (SHOTS) { await page.evaluate(() => draw()); await page.screenshot({ path: `${SHOTS}/${name}.png` }); } };
  const last = (list) => list[list.length - 1];
  const range = (list, key) => Math.max(...list.map((v) => v[key])) - Math.min(...list.map((v) => v[key]));
  const biggestStep = (list, key) => Math.max(...list.slice(1).map((v, i) => Math.abs(v[key] - list[i][key])));
  const near = (a, b, d = 0.01) => Math.abs(a - b) <= d;
  // キーを押して動く。dash は押すたびに切り替わる
  const run = async (n) => { await page.keyboard.down('w'); await page.keyboard.press('Shift'); return film(n); };
  const stop = async () => { await page.keyboard.up('w'); return film(40); };

  await reset();
  const still = await film(10);
  check('止まっている間は動かない', range(still, 'eye') < 1e-6 && near(last(still).eye, 1.55) && near(last(still).fov, 72, 0.05), last(still));

  await page.keyboard.down('w');
  const walk = await film(40);
  await page.keyboard.up('w');
  check('歩きは今までと同じ（揺れない・視野も同じ）', range(walk, 'eye') < 1e-6 && range(walk, 'fov') < 0.05, last(walk));

  await reset();
  const dash = await run(40);
  await shot('dash');
  const steady = dash.slice(15);
  check('ダッシュ: 上下 2cm の揺れ', near(range(steady, 'eye'), 0.02, 0.002), range(steady, 'eye'));
  check('ダッシュ: 視野が +5°、傾かない', near(last(dash).fov, 77, 0.05) && near(last(dash).roll, 0), last(dash));
  check('ダッシュ: 視野が急に変わらない', biggestStep(dash, 'fov') < 1, biggestStep(dash, 'fov'));

  await page.keyboard.press(' ');
  const jump = await film(16);
  check('ダッシュ中に跳んでも視野はそのまま', jump.every((v) => near(v.fov, 77, 0.05)), jump.map((v) => v.fov));
  const afterDash = await stop();
  check('止まると元に戻る', near(last(afterDash).eye, 1.55) && near(last(afterDash).fov, 72, 0.05), last(afterDash));

  await reset();
  await run(12);
  await page.keyboard.press('c');
  const slide = await film(14);
  await shot('slide');
  const low = last(slide);
  const aim = await page.evaluate(() => {
    // 画面の隅を通る線が、傾いたカメラの実際の線と合うか
    const w = game.canvas.clientWidth;
    const h = game.canvas.clientHeight;
    const a = game.fpAim.screenRay(w * 0.1, h * 0.2).direction;
    const b = game.scene.createPickingRay(w * 0.1, h * 0.2, BABYLON.Matrix.Identity(), game.cameraRig.camera).direction;
    return BABYLON.Vector3.Dot(a, b.normalize());
  });
  check('スライディング: 75cm 下がり、3° 傾き、視野 +5°', low.state === 'sliding' && near(low.eye, 0.8) && near(Math.abs(low.roll), 3, 0.05) && near(low.fov, 77, 0.05), low);
  check('スライディング: 急に動かない', biggestStep(slide, 'eye') < 0.13 && biggestStep(slide, 'roll') < 0.6, slide);
  check('カメラと狙いの目の位置が同じ', slide.every((v) => v.camera < 0.001), slide.map((v) => v.camera));
  check('傾いていても、画面の点を通る線がカメラと合う', aim > 0.99999, aim);
  const afterSlide = await stop();
  check('滑り終わると水平に戻る', near(last(afterSlide).roll, 0) && near(last(afterSlide).eye, 1.55), last(afterSlide));

  await reset();
  await page.keyboard.down('c');
  const crouch = await film(20);
  await shot('crouch');
  check('しゃがみ: 約0.25秒で 75cm 下がるだけ', last(crouch).state === 'crouching' && near(last(crouch).eye, 0.8) && !near(crouch[4].eye, 0.8, 0.1) && near(crouch[12].eye, 0.8) && near(last(crouch).roll, 0) && near(last(crouch).fov, 72, 0.05), crouch.map((v) => v.eye));
  await page.keyboard.up('c');
  check('立つと戻る', near(last(await film(20)).eye, 1.55));

  // 構えている間
  await page.evaluate(() => { const id = [...game.data.items.values()].find((i) => i.equip?.gunClass).id; game.inventory.add(id, 1); game.hotbar.assign(0, id); game.hotbar.select(0); film(20); });
  await reset();
  await run(12);
  await page.keyboard.press('c');
  await film(2);
  await page.evaluate(() => { game.fpAim.toggled = true; });
  const aimed = await film(12);
  check('構えている間は傾かない', await page.evaluate(() => game.fpAim.active) && near(last(aimed).roll, 0), last(aimed));
  await page.evaluate(() => { game.fpAim.toggled = false; });
  await stop();

  // 設定
  await page.evaluate(() => { game.panels.open('options'); });
  const slider = page.locator('input[type="range"][aria-label="一人称の揺れと傾き"]');
  check('設定は 0〜100%、初期値 100', JSON.stringify(await slider.evaluate((e) => [e.min, e.max, e.value])) === '["0","100","100"]');
  if (SHOTS) { await slider.scrollIntoViewIfNeeded(); await shot('options'); }
  await slider.evaluate((e) => { e.value = '0'; e.dispatchEvent(new Event('input', { bubbles: true })); });
  await page.evaluate(() => { game.panels.close(); });
  await reset();
  const dash0 = await run(30);
  await page.keyboard.press('c');
  const slide0 = await film(14);
  check('0% なら、揺れ・傾き・視野の変化なし。高さだけ下がる', range(dash0, 'eye') < 1e-6 && range([...dash0, ...slide0], 'fov') < 0.05 && range(slide0, 'roll') < 0.01 && near(last(slide0).eye, 0.8), last(slide0));
  await stop();
  await page.evaluate(() => { game.settings.resetCamera(); game.settings.set('fpFov', 120); });
  await reset();
  check('視野角 120° の設定では、走っても 120° を超えない', near(last(await run(30)).fov, 120, 0.05));
  await stop();

  // 傾いている途中で三人称へ
  await reset();
  await run(12);
  await page.keyboard.press('c');
  await film(10);
  await page.evaluate(() => { game.fpAim.toggleView(false); });
  const third = await film(30);
  check('三人称では傾かない', near(last(third).roll, 0, 1e-6), last(third));
  await page.keyboard.up('w');

  check('エラーが出ない', errors.length === 0, errors);
  await browser.close();
  process.exit(fails ? 1 : 0);
})();
