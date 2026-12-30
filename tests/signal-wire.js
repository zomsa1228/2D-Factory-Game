/**
 * signal-wire.js — 銅線を床に線を引くように敷く確認（なぞる・枝分かれ・段差・部品とのつながり・柵）。
 * 使い方: python3 -m http.server 8765 を起動してから node tests/signal-wire.js（OUT_DIR で画像の置き場、ONLY=PC・スマホ縦・スマホ横・パッド で分けて同時に動かせる）
 */
const { chromium, devices } = require('playwright');
const BASE = process.env.BASE_URL || 'http://localhost:8765/';
const OUT = process.env.OUT_DIR || '.';
let failed = 0;
const check = (name, ok, detail = '') => {
  if (!ok) failed += 1;
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${ok ? '' : ` — ${JSON.stringify(detail)}`}`);
};

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const errors = [];
  const open = async (options) => {
    const context = await browser.newContext({ ...options, serviceWorkers: 'block' });
    const page = await context.newPage();
    await require('./no-talk')(page);
    page.on('pageerror', (error) => errors.push(error.message));
    await page.route('https://fonts.**', (route) => route.abort());
    // 決まった場所の地形を使うので、前の地形（生成5）のワールドで確かめる
    await page.route('**/worldSession.js', async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, body: (await response.text()).replace('settings.generator ?? 7', 'settings.generator ?? 5') });
    });
    await page.goto(`${BASE}index.html?title=0&seed=12345&creative=1`);
    await page.waitForFunction(() => window.game?.farm && game.hud && game.player, null, { timeout: 90000 });
    await page.waitForTimeout(1000);
    // 平らな空き地 14×10。変圧器（正面は手前）と投入機を置き、建築モードで真ん中を見る
    const area = await page.evaluate(() => {
      game.loadGuard.config.sustainSeconds = 1e9;
      const f = game.factory;
      const p = game.player.position;
      const flat = (x, z) => {
        const y = f.groundTop(x, z);
        for (let i = 0; i < 14; i += 1) for (let j = 0; j < 10; j += 1) if (f.groundTop(x + i, z + j) !== y || f.grid.get(x + i, z + j) || f.terrain.isLake(x + i, z + j) || f.slopeDirAt(x + i, z + j) >= 0) return false;
        return true;
      };
      let at = null;
      for (let r = 4; r < 200 && !at; r += 1) for (let d = -r; d <= r && !at; d += 1) for (const [x, z] of [[d, -r], [d, r], [-r, d], [r, d]]) if (!at && flat(Math.round(p.x) + x, Math.round(p.z) + z)) at = { x: Math.round(p.x) + x, z: Math.round(p.z) + z };
      window.put = (id, x, z, rotation = 0, extra = {}) => {
        const result = f.place(id, x, z, rotation, null, { free: true, unlockedBy: 'test', ...extra });
        if (!result.ok) throw new Error(`${id}: ${result.reason}`);
        return result.building ?? [...f.buildings.values()].pop();
      };
      at.y = f.groundTop(at.x, at.z);
      const transformer = put('transformer', at.x + 1, at.z + 6, 0);
      Object.defineProperty(transformer, 'powered', { get: () => true, set() {} });
      const front = game.farm.frontCell(transformer);
      at.front = { x: front.x, z: front.z };
      at.dispenser = put('dispenser', front.x + 5, front.z).id;
      window.wires = (id = 'signal_wire') => [...f.buildings.values()].filter((b) => b.typeId === id);
      window.at = at;
      return at;
    });
    const aim = (id, x, z) => page.evaluate(([typeId, fx, fz]) => {
      const mode = game.buildMode;
      if (!mode.active) mode.enter();
      mode.select(typeId);
      mode.focus.x = fx;
      mode.focus.z = fz;
    }, [id, x, z]).then(() => page.waitForFunction(() => {
      // 建築モードのカメラが止まるまで待つ
      const now = game.renderer.scene.getTransformMatrix().toArray().map((v) => v.toFixed(4)).join();
      const same = window.lastView === now;
      window.lastView = now;
      return same;
    }, null, { polling: 400, timeout: 20000 }));
    /** マスの真ん中の画面の位置 */
    const spot = (x, z, y = area.y) => page.evaluate(([cx, cy, cz]) => {
      const { scene } = game.renderer;
      const engine = scene.getEngine();
      const w = engine.getRenderWidth();
      const h = engine.getRenderHeight();
      const v = BABYLON.Vector3.Project(new BABYLON.Vector3(cx + 0.5, cy, cz + 0.5), BABYLON.Matrix.Identity(), scene.getTransformMatrix(), scene.activeCamera.viewport.toGlobal(w, h));
      return { x: (v.x * innerWidth) / w, y: (v.y * innerHeight) / h };
    }, [x, y, z]);
    return { page, area, aim, spot };
  };
  const only = process.env.ONLY?.split(',');
  const want = (name) => !only || only.includes(name);
  const signals = (page) => page.evaluate(() => wires().map((b) => [b.x, b.z, b.signal]));

  if (want('PC')) {
    const { page, area, aim, spot } = await open({ viewport: { width: 1280, height: 760 } });
    const { front } = area;
    const drag = async (cells) => {
      const points = [];
      for (const [x, z] of cells) points.push(await spot(x, z));
      await page.mouse.move(points[0].x, points[0].y);
      await page.mouse.down();
      for (const point of points.slice(1)) await page.mouse.move(point.x, point.y, { steps: 8 });
    };
    await aim('signal_wire', front.x + 3, front.z);
    // 変圧器から投入機まで、途中で曲げずになぞる。両端は部品の上
    await drag([[front.x, front.z + 1], [front.x, front.z], [front.x + 5, front.z]]);
    await page.waitForTimeout(200);
    await page.screenshot({ path: `${OUT}/wire-drag.png` });
    await page.mouse.up();
    await page.waitForTimeout(600);
    let list = await signals(page);
    check('変圧器から投入機まで、なぞった5マスが敷ける', list.length === 5 && list.every(([, z]) => z === front.z), list);
    check('信号が1マスごとに1減って届く', list.map(([, , s]) => s).sort((a, b) => b - a).join() === '15,14,13,12,11', list);
    check('投入機に信号が入る', await page.evaluate((id) => game.factory.buildings.get(id).signal === 15, area.dispenser));
    // 敷いた銅線の途中から枝分かれ（曲がり角つき）
    await drag([[front.x + 2, front.z], [front.x + 2, front.z - 2], [front.x + 4, front.z - 2]]);
    await page.mouse.up();
    await page.waitForTimeout(600);
    list = await signals(page);
    check('敷いた銅線の途中から、曲がりながら枝分かれできる', list.length === 9 && list.every(([, , s]) => s > 0), list);
    // 始点→終点のクリックでも敷ける
    for (const [x, z] of [[front.x + 7, front.z - 2], [front.x + 9, front.z]]) {
      const point = await spot(x, z);
      await page.mouse.click(point.x, point.y);
      await page.waitForTimeout(200);
    }
    check('始点と終点のクリックでも敷ける', (await signals(page)).length === 14, await signals(page));
    check('つながっていない銅線には信号が無い', (await signals(page)).filter(([, , s]) => s === 0).length === 5);
    // 敷いてある所だけをなぞっても、増えない
    await drag([[front.x + 1, front.z], [front.x + 3, front.z]]);
    await page.mouse.up();
    await page.waitForTimeout(300);
    check('敷いてある所をなぞっても増えない', (await signals(page)).length === 14);
    check('銅線に箱のモデルを立てない', await page.evaluate(() => wires().every((b) => !game.renderer.buildingModels.get(b.id).model.root.getChildMeshes)));
    // 右クリックで1マス撤去
    const cut = await spot(front.x + 1, front.z);
    await page.mouse.click(cut.x, cut.y, { button: 'right' });
    await page.waitForTimeout(500);
    list = await signals(page);
    check('1マス撤去すると、その先の信号が切れる', list.length === 13 && list.filter(([, , s]) => s > 0).length === 1, list);
    await drag([[front.x, front.z], [front.x + 2, front.z]]);
    await page.mouse.up();
    // 段差: ブロックの上へなぞって上がる
    await page.evaluate((a) => put('foundation_2x2', Math.ceil((a.front.x + 6) / 2) * 2, Math.ceil((a.front.z + 1) / 2) * 2), area).catch((error) => check('ブロックを置く', false, error.message));
    const block = await page.evaluate(() => { const b = [...game.factory.buildings.values()].pop(); return { x: b.x, z: b.z, top: game.factory.groundTop(b.x, b.z) }; });
    const before = (await signals(page)).length;
    const from = await spot(block.x - 2, block.z);
    const to = await spot(block.x + 1, block.z, block.top);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 12 });
    await page.waitForTimeout(200); await page.screenshot({ path: `${OUT}/wire-step.png` }); 
    await page.mouse.up();
    await page.waitForTimeout(500);
    const step = await page.evaluate((b) => wires().filter((w) => w.z === b.z && w.x >= b.x - 2 && w.x <= b.x + 1).map((w) => w.y), block);
    check('段差の上まで床に沿って敷ける', step.length === 4 && new Set(step).size === 2 && (await signals(page)).length > before, { step, block });
    await page.evaluate((a) => { game.buildMode.exit(); game.player.position.x = a.front.x + 4; game.player.position.z = a.front.z + 3; }, area);
    await page.waitForTimeout(1500);
    await page.screenshot({ path: `${OUT}/wire-done.png` });
    // 素材: 1マスでワイヤー1本。前の素材で敷いた分は、前の素材が戻る
    const cost = await page.evaluate(() => {
      const f = game.factory;
      const def = game.data.buildings.get('signal_wire');
      const text = (building) => f.placementCost(def, building).map((entry) => `${entry.item}${entry.amount}`).join();
      return [text(wires()[0]), text({ costVersion: 1 })];
    });
    check('1マスでワイヤー1本、前に敷いた分は前の素材が戻る', cost.join('/') === 'wire1/wire1,silica1', cost);
    // 高さの決まり: 1段の差まではつながり、2段の差ではつながらない。上の階の銅線と混ざらない
    const heights = await page.evaluate(async (a) => {
      const row = a.front.z + 3;
      const x0 = a.front.x + 3;
      const out = [];
      for (const rise of [1, 2]) {
        const z = row + rise * 3 - 3;
        const low = put('signal_wire', x0, z);
        const high = put('signal_wire', x0 + 1, z, 0, { y: low.y + rise });
        const under = put('signal_wire', x0 + 1, z, 0, { y: low.y });
        out.push({ low, high, under });
      }
      await new Promise((done) => setTimeout(done, 400));
      return { wiresAt: out.map((o) => game.farm.wiresAt(o.high.x, o.high.z, o.low.y).map((w) => w.y - o.low.y)) };
    }, area).catch((error) => ({ error: error.message }));
    check('1段の差まではつながり、2段の差ではつながらない', JSON.stringify(heights.wiresAt?.map((list) => list.sort())) === '[[0,1],[0]]', heights);
    // 柵も同じ操作で敷ける
    await aim('fence', front.x + 3, front.z);
    await drag([[front.x, front.z + 4], [front.x + 5, front.z + 4]]);
    await page.waitForTimeout(200); await page.screenshot({ path: `${OUT}/wire-fence.png` }); 
    await page.mouse.up();
    await page.waitForTimeout(400);
    check('柵もなぞって敷ける', (await page.evaluate(() => wires('fence').length)) === 6, await page.evaluate(() => wires('fence').length));
    await page.context().close();
  }

  for (const [name, device] of [['スマホ縦', 'Pixel 7'], ['スマホ横', 'Pixel 7 landscape']]) {
    if (!want(name)) continue;
    const { page, area, aim, spot } = await open(devices[device]);
    const { front } = area;
    await aim('signal_wire', front.x + 2, front.z);
    const from = await spot(front.x + 1, front.z);
    const to = await spot(front.x + 3, front.z);
    const client = await page.context().newCDPSession(page);
    const touch = (type, x, y) => client.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
    await touch('touchStart', from.x, from.y);
    for (let i = 1; i <= 12; i += 1) await touch('touchMove', from.x + ((to.x - from.x) * i) / 12, from.y + ((to.y - from.y) * i) / 12);
    await page.waitForTimeout(200);
    await page.screenshot({ path: `${OUT}/wire-${device.replace(/ /g, '-')}.png` });
    await touch('touchEnd');
    await page.waitForTimeout(600);
    const list = await signals(page);
    check(`${name}: 1本指でなぞって3マス敷ける`, list.length === 3, { list, from, to });
    await page.context().close();
  }

  if (want('パッド')) {
    const { page, area, aim } = await open({ viewport: { width: 1280, height: 760 } });
    const { front } = area;
    await aim('signal_wire', front.x + 1, front.z);
    // A を押したまま照準（画面の中央）を動かす。gamepad.js と同じ呼び方
    await page.evaluate(async (a) => {
      const { buildMode } = game;
      const rect = game.canvas.getBoundingClientRect();
      const center = { x: rect.width / 2, y: rect.height / 2 };
      const event = { pointerId: 'gamepad', pointerType: 'gamepad', button: 0 };
      buildMode.onPointerMove(center);
      buildMode.onPointerDown(center, event);
      for (let i = 0; i < 12; i += 1) {
        buildMode.focus.x = a.front.x + 1 + i * 0.25;
        await new Promise((done) => setTimeout(done, 80));
        buildMode.onPointerMove(center);
      }
      buildMode.onPointerUp(center, event);
    }, area);
    await page.waitForTimeout(500);
    const list = await signals(page);
    check('パッド: 押したまま動かすと、なぞって敷ける', list.length >= 3 && new Set(list.map(([, z]) => z)).size === 1, list);
    await page.context().close();
  }

  check('エラーが出ない', errors.length === 0, errors);
  await browser.close();
  process.exit(failed ? 1 : 0);
})().catch((error) => { console.error(error); process.exit(1); });
