// 2.82.0（仕様 #843・#833・#846・#773）の確認。使い方: python3 -m http.server 8765 を起動してから node tests/planned-2820.js
// Playwright が必要です（npm i playwright）。1つでも失敗したら終了コード 1
const { chromium, devices } = require('playwright');
const OUT = process.env.OUT_DIR || '.';
const BASE = process.env.BASE_URL || 'http://localhost:8765/';

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  let fails = 0;
  const check = (name, ok, extra = '') => { console.log(`${ok ? 'OK  ' : 'FAIL'} ${name} ${extra}`); if (!ok) fails += 1; };
  const open = async (options) => {
    const page = await (await browser.newContext(options)).newPage();
    page.on('pageerror', (error) => check('エラーが出ない', false, error.message));
    await page.route('https://fonts.**', (route) => route.abort());
    await page.goto(`${BASE}index.html?title=0&seed=12345`);
    await page.waitForFunction(() => window.game?.hud && window.game.player && window.game.bgm, null, { timeout: 90000 });
    await page.evaluate(() => {
      window.game.setCreative(true, { silent: true });
      window.game.loadGuard.config.sustainSeconds = 1e9; // 確認する機械が遅くても緊急停止を出さない
    });
    return page;
  };

  const pc = async () => {
    const page = await open({ viewport: { width: 1000, height: 640 } });
    const result = await page.evaluate(() => {
      const { game } = window;
      const out = { silent: {}, spoken: {} };
      const toasts = [];
      game.hud.toast = (text) => toasts.push(String(text));
      const take = (run) => { toasts.length = 0; run(); return [...toasts]; };
      out.wheat = game.data.phases.phases.flatMap((phase) => phase.steps).find((step) => step.id === 'f1_wheat').requirements;

      // 木・草・鉱石・畑・家畜・水が周りに無い所をまねる（どの探し方も空にする）
      const { x, z } = game.player.position;
      const near = (thing) => Math.hypot(thing.x - x, thing.z - z) < 30;
      for (const list of [game.trees, game.grasses]) for (const [id, thing] of [...list]) if (near(thing)) list.delete(id);
      const equipOf = (item) => game.data.items.get(item).equip;
      const use = (item) => take(() => {
        const entry = { item };
        Object.defineProperty(game.hotbar, 'selectedEntry', { configurable: true, get: () => (item ? entry : null) });
        game.hotbar.isAvailable = () => true;
        Object.defineProperty(game.targeting, 'toolTarget', { configurable: true, get: () => null, set: () => {} });
        game.targeting.candidates = [];
        game.targeting.current = null;
        game.useItemDown();
        game.useButtonUp();
      });
      const items = [...game.data.items.values()].filter((item) => item.equip);
      const first = (test) => items.find((item) => test(item.equip))?.id;
      out.silent = {
        素手: use(null),
        斧: use(first((e) => e.type === 'tool' && e.target === 'tree')),
        ピッケル: use(first((e) => e.type === 'tool' && e.target === 'ore')),
        クワ: use(first((e) => e.type === 'tool' && e.target === 'farm')),
        鎌: use(first((e) => e.type === 'tool' && e.target === 'grass')),
        空き容器: use('empty_canister'),
        水パック: use('packaged_water'),
        種: use('seeds'),
        餌: use(first((e) => e.type === 'feed')),
        釣り竿: use(first((e) => e.type === 'fishing')),
        チェーンソー: use(first((e) => e.type === 'chainsaw')),
      };
      const bomb = first((e) => e.type === 'rockBomb') ?? items.find((item) => item.equip.stonePerRock)?.id;
      const system = Object.values(game).find((value) => value?.explode && value?.bombs);
      const at = game.player.position;
      const cellsInRadius = system.constructor.cellsInRadius;
      system.constructor.cellsInRadius = () => [];
      out.silent.石除去爆弾 = take(() => system.explode({ x: at.x, y: at.y, z: at.z, cx: Math.floor(at.x), cz: Math.floor(at.z), equip: equipOf(bomb) ?? { radius: 5 }, visual: { dispose() {} } }));
      system.constructor.cellsInRadius = cellsInRadius;

      // 対象はあるのに使えないときは、理由を出す
      const gx = Math.floor(at.x);
      const gz = Math.floor(at.z);
      const grass = { id: `grass_${gx}_${gz}`, x: gx, z: gz };
      game.grasses.set(grass.id, grass);
      game.canPickGrass = (entry) => entry.id === grass.id;
      const { spaceFor } = game.inventory;
      game.inventory.spaceFor = () => 0;
      out.spoken.満杯で刈れない = use(first((e) => e.type === 'tool' && e.target === 'grass'));
      game.inventory.spaceFor = spaceFor;
      const source = [...game.data.buildings.values()].find((def) => def.kind === 'water_trough');
      game.farm.waterSources = () => [{ id: 'test', typeId: source.id, x: at.x + 1, z: at.z, y: 0, fluidStore: { item: 'water', amount: source.fluidCapacity } }];
      out.spoken.満タンの水源 = use('packaged_water');
      game.farm.plotKey = () => 'c:0,0';
      game.farm.canPlant = () => false;
      out.spoken.耕していない畑 = use('seeds');
      return out;
    });
    check('#843 小麦の納品は10個', result.wheat.length === 1 && result.wheat[0].item === 'wheat' && result.wheat[0].amount === 10, JSON.stringify(result.wheat));
    for (const [name, toasts] of Object.entries(result.silent)) check(`#833 対象が無いとき何も出ない: ${name}`, toasts.length === 0, toasts.join(' / '));
    for (const [name, toasts] of Object.entries(result.spoken)) check(`#833 理由は出る: ${name}`, toasts.length === 1, toasts.join(' / '));

    const sheens = await page.evaluate(() => window.game.renderer.scene.meshes.filter((mesh) => mesh.name === 'fluid_sheen').map((mesh) => {
      const data = mesh.getVerticesData('position');
      let radius = 0;
      for (let i = 0; i < data.length; i += 3) radius = Math.max(radius, Math.hypot(data[i], data[i + 1], data[i + 2]));
      mesh.computeWorldMatrix(true);
      const box = mesh.getBoundingInfo().boundingBox;
      return { radius, flat: box.maximumWorld.y - box.minimumWorld.y < 0.01, up: mesh.getDirection(new BABYLON.Vector3(0, 0, -1)).y };
    }));
    // 9角形の水面（上の直径1.4）の、いちばん内側の半径
    const inner = 0.7 * Math.cos(Math.PI / 9);
    check('#846 つやが丸い水面からはみ出さず、上を向いて寝ている', sheens.length > 0 && sheens.every((s) => s.radius <= inner && s.flat && s.up > 0.99), JSON.stringify(sheens[0]));
  };

  const phone = async (label, device) => {
    const page = await open({ ...devices[device] });
    await page.evaluate(() => {
      const { game } = window;
      const comms = game.logiComms;
      window.testComms = comms;
      comms.update = () => {}; // 時間では進めない（タッチだけで進むかを見る）
      comms.clear();
      comms.enqueue([{ speaker: 'logi', text: 'ひとつめのお知らせです。' }, { speaker: 'logi', text: 'ふたつめのお知らせです。' }]);
    });
    await page.waitForTimeout(400);
    await page.waitForFunction(() => { const box = document.querySelector('.loading'); return !box || getComputedStyle(box).display === 'none'; }, null, { timeout: 40000 });
    const card = page.locator('.logi-comms__card');
    await page.screenshot({ path: `${OUT}/talk-${label}.png` });
    const texts = [];
    for (let i = 0; i < 3; i += 1) {
      const box = await card.boundingBox();
      await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
      texts.push(await page.evaluate(() => window.testComms.current?.line.text ?? null));
    }
    check(`#773 ${label}: タッチで全文→次→次と進む`, JSON.stringify(texts) === JSON.stringify(['ひとつめのお知らせです。', 'ふたつめのお知らせです。', 'ふたつめのお知らせです。']), JSON.stringify(texts));
    // 長い会話の札がスライドのボタンに重なっても、ボタンが押せて、会話は進まない
    await page.evaluate(() => {
      window.testComms.clear();
      window.testComms.enqueue([{ speaker: 'logi', text: '長めのお知らせです。'.repeat(6) }]);
      const button = window.game.touchControls?.slideButton ?? document.querySelector('[aria-label="スライド"]');
      window.slidePressed = 0;
      button.addEventListener('pointerdown', () => { window.slidePressed += 1; });
    });
    const slide = await page.locator('[aria-label="スライド"]').boundingBox();
    const under = await card.boundingBox();
    const y = Math.max(slide.y + slide.height / 2, under.y + 4);
    await page.touchscreen.tap(slide.x + slide.width / 2, y);
    const pressed = await page.evaluate(() => ({ pressed: window.slidePressed, shown: window.testComms.current?.shown }));
    check(`#773 ${label}: 会話の札の下のボタンが押せる`, pressed.pressed === 1 && pressed.shown === 0, JSON.stringify(pressed));
  };

  await Promise.all([pc(), phone('スマホ横', 'iPhone 13 landscape'), phone('スマホ縦', 'iPhone 13')].map((job) => job.catch((error) => check('最後まで動く', false, error.message))));
  await browser.close();
  console.log(fails ? `失敗 ${fails}` : '全部OK');
  process.exit(fails ? 1 : 0);
})();
