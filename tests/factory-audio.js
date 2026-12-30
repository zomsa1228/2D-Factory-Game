// 工場の機械の音が、置いた場所から鳴ること（仕様 #771・#797）。使い方: python3 -m http.server 8765 を起動してから node tests/factory-audio.js
// Playwright が必要です。1つでも失敗したら終了コード 1。OUT_DIR を付けるとオプション画面も保存する
const { chromium, devices } = require('playwright');
const BASE = process.env.BASE_URL || 'http://localhost:8765/';
const OUT = process.env.OUT_DIR;
let failed = 0;
const check = (name, ok, info = '') => { if (!ok) failed += 1; console.log(`${ok ? 'OK  ' : 'NG  '} ${name} ${ok ? '' : JSON.stringify(info)}`); };

async function run(browser, screen, options, limit) {
  const page = await (await browser.newContext({ ...options, serviceWorkers: 'block' })).newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (/工場の音|効果音を読み込めません/.test(m.text())) errors.push(m.text()); });
  await page.route('https://fonts.**', (route) => route.abort());
  await page.goto(`${BASE}index.html?title=0&seed=12345&creative=1&tutorial=0`);
  await page.waitForFunction(() => window.game?.hud && game.player && game.sounds && game.frameScheduler, null, { timeout: 90000 });
  await page.evaluate(() => {
    if (game.loadGuard?.config) game.loadGuard.config.sustainSeconds = 1e9;
    game.frameScheduler.stop(); // 設備の動きは手で決めるので、ゲームは止めておく
    game.audio.ensureContext();
    game.audio.unlock();
  });
  await page.waitForFunction(() => game.audio.ctx.state === 'running', null, { timeout: 20000 });
  await page.evaluate(() => {
    const { player, factory, sounds, overview, cameraRig, audio, settings } = game;
    const fa = sounds.factoryAudio;
    window.fa = fa;
    // 本物の設備の代わりに、動いている設備を好きな場所に置く
    const real = factory.buildings;
    window.P = { x: player.position.x, y: player.position.y, z: player.position.z };
    const size = (id) => game.data.buildings.get(id).size;
    window.put = (id, dx, dz, extra = {}) => ({ typeId: id, rotation: 0, running: true, generating: 1, x: P.x + dx - size(id).width / 2, y: P.y + 1.5 - size(id).height / 2, z: P.z + dz - size(id).depth / 2, ...extra });
    window.scene = (list) => { factory.buildings = new Map(list.map((b, i) => [i, b])); sounds.updateListener(); sounds.scanMachines(); };
    window.restore = () => { factory.buildings = real; };
    window.wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
    cameraRig.camera.computeWorldMatrix(true);
    settings.set('factoryEar', 0);
    audio.setVolume('master', 1);
    audio.setVolume('machine', 1);
    // 最後の出口を測る
    const split = audio.ctx.createChannelSplitter(2);
    window.meters = [0, 1].map((ch) => { const a = audio.ctx.createAnalyser(); a.fftSize = 32768; split.connect(a, ch); return a; });
    window.tap = () => fa.engine._mainOut._inNode.connect(split);
    window.level = () => meters.map((m) => { const d = new Float32Array(m.fftSize); m.getFloatTimeDomainData(d); return Math.sqrt(d.reduce((s, v) => s + v * v, 0) / d.length); });
  });

  await page.evaluate(() => scene([put('smelter', 3, 0)]));
  await page.waitForFunction(() => fa.engine, null, { timeout: 30000 });
  check(`${screen} 音は1本のファイルから読める`, await page.evaluate(() => fa.buffers.machines?.duration > 130 && Boolean(fa.buffers.belt)));

  const sides = await page.evaluate(async () => {
    tap();
    const cam = game.cameraRig.camera;
    const f = cam.getForwardRay(1).direction;
    const n = Math.hypot(f.x, f.z);
    const [fx, fz] = [f.x / n, f.z / n]; // 画面の奥。右は (fz, -fx)
    const out = {};
    for (const [name, r, d] of [['right', 6, 0], ['left', -6, 0], ['front', 0, 6], ['back', 0, -6]]) {
      scene([]);
      await wait(500);
      scene([put('foundry', fz * r + fx * d, -fx * r + fz * d)]);
      await wait(1500);
      out[name] = level();
    }
    // 右が本当に画面の右か（カメラの右方向と比べる）
    const right = cam.getDirection(BABYLON.Axis.X);
    out.agree = right.x * fz + right.z * -fx;
    return out;
  });
  check(`${screen} 画面の右の機械は右から、左の機械は左から鳴る`, sides.agree > 0.9 && sides.right[1] > sides.right[0] * 1.3 && sides.left[0] > sides.left[1] * 1.3, sides);
  check(`${screen} 手前と奥の機械は左右の真ん中から鳴る`, [sides.front, sides.back].every(([l, r]) => l > 0.001 && Math.abs(l - r) < l * 0.35), sides);

  const rules = await page.evaluate(async () => {
    const out = {};
    const names = () => [...fa.voices.keys()].map((b) => b.typeId).sort();
    scene([put('miner', 17, 0), put('smelter', 19, 0), put('constructor', 5, 0, { running: false }), put('coal_generator', 5, 5, { generating: 0 }), put('coal_generator', -5, 5), put('foundation', 1, 1)]);
    out.range = names();
    const all = [...game.data.buildings.values()].filter((d) => ['miner', 'processor', 'fluid_extractor', 'pump', 'generator'].includes(d.kind));
    const { loopOf } = await import('./src/systems/factoryAudio.js');
    out.noSound = all.filter((d) => !loopOf(d)).map((d) => d.id);
    out.kinds = new Set(all.map(loopOf)).size;
    // 近い順
    const many = Array.from({ length: 40 }, (_, i) => put('miner', 1 + i * 0.4, 0));
    scene([...many].reverse());
    await wait(900);
    out.count = fa.voices.size;
    out.near = many.slice(0, fa.voices.size).every((b) => fa.voices.has(b));
    const peak = level();
    out.crowd = peak;
    // 同じ距離の設備が並んでも入れ替わらない
    const before = [...fa.voices.values()];
    P.x += 0.3;
    scene([...many].reverse());
    P.x -= 0.3;
    out.stable = before.every((v) => [...fa.voices.values()].includes(v));
    // ベルトは何本でも1つ
    const BELT = [...game.data.buildings.values()].find((d) => d.kind === 'belt').id;
    scene(Array.from({ length: 30 }, (_, i) => ({ typeId: BELT, x: P.x + (i % 6), y: P.y, z: P.z + Math.floor(i / 6), items: [1] })));
    await wait(900);
    out.belts = [fa.voices.size, Boolean(fa.belt?.sound), level()[0] > 0.0005];
    scene([{ typeId: BELT, x: P.x + 11, y: P.y, z: P.z, items: [1] }, { typeId: BELT, x: P.x + 1, y: P.y, z: P.z, items: [] }]);
    out.beltOff = fa.belt === null;
    // ミュート・一時停止で消える
    scene([put('smelter', 3, 0)]);
    await wait(1000);
    const loud = level()[0];
    game.audio.setWorldPaused(true);
    await wait(1200);
    const paused = level()[0];
    game.audio.setWorldPaused(false);
    game.audio.setBusMuted('machine', true);
    await wait(1200);
    out.mute = [loud, paused, level()[0]];
    game.audio.setBusMuted('machine', false);
    scene([]);
    await wait(1200);
    out.stopped = [fa.voices.size, level()[0]];
    return out;
  });
  check(`${screen} 18マスより遠い機械と、止まっている機械は鳴らない`, JSON.stringify(rules.range) === '["coal_generator","miner"]', rules.range);
  check(`${screen} 動く設備は全部に音があり、22種類とも別の音`, rules.noSound.length === 0 && rules.kinds === 22, rules);
  check(`${screen} 近い順に${limit}台まで`, rules.count === limit && rules.near, [rules.count, rules.near]);
  check(`${screen} ${limit}台がすぐ近くで鳴っても割れない大きさ`, Math.max(...rules.crowd) < 0.35, rules.crowd);
  check(`${screen} 少し動いただけでは鳴る機械が入れ替わらない`, rules.stable);
  check(`${screen} ベルトは何本でも1つの音、10マスより遠い・空のベルトは鳴らない`, rules.belts[0] === 0 && rules.belts[1] && rules.belts[2] && rules.beltOff, rules.belts);
  check(`${screen} 一時停止とミュートで消える`, rules.mute[0] > 0.002 && rules.mute[1] < 1e-4 && rules.mute[2] < 1e-4, rules.mute);
  check(`${screen} 機械が止まると音も消える`, rules.stopped[0] === 0 && rules.stopped[1] < 1e-4, rules.stopped);

  const ear = await page.evaluate(() => {
    const { sounds, settings, player, cameraRig, overview, fpAim } = game;
    const camera = cameraRig.camera.globalPosition;
    const at = (value) => { settings.set('factoryEar', value); sounds.updateListener(); return fa.ear.clone(); };
    const hero = new BABYLON.Vector3(player.position.x, player.position.y + 1.5, player.position.z);
    const d = (a, b) => BABYLON.Vector3.Distance(a, b);
    const out = { hero: d(at(0), hero), camera: d(at(100), camera), middle: d(at(50), BABYLON.Vector3.Center(hero, camera)) };
    overview.active = true;
    sounds.updateListener();
    out.overview = d(fa.ear, hero);
    overview.active = false;
    const was = fpAim.viewOn;
    Object.defineProperty(fpAim, 'eyeMode', { configurable: true, get: () => true });
    at(0);
    out.first = d(fa.ear, camera);
    delete fpAim.eyeMode;
    localStorage.removeItem('factory-proto.settings.v1');
    settings.values.factoryEar = 50;
    restore();
    return { ...out, was };
  });
  check(`${screen} 聞く位置: 0%=主人公、50%=真ん中、100%=カメラ、一人称=カメラ、見渡し=主人公`, Object.entries(ear).every(([k, v]) => k === 'was' || v < 0.01), ear);

  await page.evaluate(() => { game.frameScheduler.start?.(); game.panels.open('options'); });
  const slider = page.getByLabel('三人称で音を聞く位置（主人公〜カメラ）').first();
  await slider.scrollIntoViewIfNeeded();
  check(`${screen} オプションの調整バーは最初は50%`, (await slider.inputValue()) === '50');
  const box = await page.locator('.options-row', { hasText: '三人称で音を聞く位置' }).evaluate((row) => { const r = row.getBoundingClientRect(); return [r.left >= 0, r.right <= innerWidth + 0.5, row.scrollWidth <= row.clientWidth + 1]; });
  check(`${screen} 調整バーが画面からはみ出さない`, box.every(Boolean), box);
  if (OUT) await page.screenshot({ path: `${OUT}/factory-audio-${screen}.png` });
  await slider.fill('20');
  check(`${screen} 調整バーを動かすと保存される`, await page.evaluate(() => game.settings.get('factoryEar') === 20));
  check(`${screen} エラーが出ない`, errors.length === 0, errors);
  await page.close();
}

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
  await Promise.all([
    run(browser, 'PC', { viewport: { width: 900, height: 540 } }, 16),
    run(browser, 'スマホ縦', devices['Pixel 7'], 8),
    run(browser, 'スマホ横', devices['Pixel 7 landscape'], 8),
  ]);
  await browser.close();
  console.log(failed ? `${failed}件失敗` : '全部成功');
  process.exit(failed ? 1 : 0);
})();
