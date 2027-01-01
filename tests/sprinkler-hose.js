/**
 * sprinkler-hose.js — 給水口・給水ホース・水源・水パック・水しぶき（仕様 #852 #853）の確認。
 * 使い方: python3 -m http.server 8765 を起動してから node tests/sprinkler-hose.js（OUT_DIR で画像の置き場、ONLY=つなぎ方・水源と水しぶき・解放と水源・PC・スマホ縦・スマホ横 で分けて同時に動かせる）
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
  const open = async (options, query) => {
    const context = await browser.newContext({ ...options, serviceWorkers: 'block' });
    const page = await context.newPage();
    await require('./no-talk')(page);
    page.on('pageerror', (error) => errors.push(error.message));
    await page.route('https://fonts.**', (route) => route.abort());
    // 決まった場所の地形を使うので、前の地形（生成5）のワールドで確かめる
    await page.route('**/worldSession.js', async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, body: (await response.text()).replace(/settings\.generator \?\? \d+/, 'settings.generator ?? 5') });
    });
    await page.goto(`${BASE}index.html?title=0&seed=12345${query}`);
    await page.waitForFunction(() => window.game?.farm && game.hud && game.player, null, { timeout: 90000 });
    await page.waitForTimeout(1200);
    await page.evaluate(() => {
      if (game.loadGuard?.config) game.loadGuard.config.sustainSeconds = 1e9;
      const f = game.factory;
      const used = [];
      /** 高さのそろった空き地 */
      window.area = (w, d) => {
        const p = game.player.position;
        for (let r = 6; r < 220; r += 2) for (let dx = -r; dx <= r; dx += 2) for (let dz = -r; dz <= r; dz += (Math.abs(dx) === r ? 2 : 2 * r)) {
          const x = Math.round(p.x) + dx;
          const z = Math.round(p.z) + dz;
          if (used.some((u) => x < u.x + u.w + 2 && x + w + 2 > u.x && z < u.z + u.d + 2 && z + d + 2 > u.z)) continue;
          const y = f.groundTop(x, z);
          let ok = true;
          for (let i = 0; i < w && ok; i += 1) for (let j = 0; j < d && ok; j += 1) ok = f.groundTop(x + i, z + j) === y && !f.grid.get(x + i, z + j) && !f.terrain.isLake(x + i, z + j) && f.slopeDirAt(x + i, z + j) < 0;
          if (ok) { used.push({ x, z, w, d }); return { x, z, y }; }
        }
        throw new Error('空き地が無い');
      };
      window.put = (id, x, z, rotation = 0, extra = {}) => {
        const result = f.place(id, x, z, rotation, null, { free: true, unlockedBy: 'test', ...extra });
        if (!result.ok) throw new Error(`${id}: ${result.reason}`);
        return result.building ?? [...f.buildings.values()].pop();
      };
      window.link = (a, b, dry = false) => (dry ? f.checkPlacement('water_hose', 0, 0, 0, { ends: [a.id, b.id] }) : f.place('water_hose', 0, 0, 0, null, { ends: [a.id, b.id] }));
      window.wait = (ms) => new Promise((done) => setTimeout(done, ms));
    });
    return page;
  };

  const only = process.env.ONLY?.split(',');
  const want = (name) => !only || only.includes(name);
  const pc = { viewport: { width: 1280, height: 760 } };
  let page;

  // 1. つなぎ方の決まりと、水の届き方
  if (want('つなぎ方')) {
  page = await open(pc, '&creative=1');
  const hose = await page.evaluate(async () => {
    const f = game.factory;
    const a = area(14, 9);
    const inlet = put('water_inlet', a.x, a.z);
    const mk1 = put('sprinkler_mk1', a.x + 4, a.z + 4);
    for (let i = 0; i < 3; i += 1) for (let k = 0; k < 3; k += 1) if (i !== 1 || k !== 1) put('farmland_2x2', a.x + 2 + i * 2, a.z + 2 + k * 2);
    const out = {};
    const cells = { side: [a.x + 2, a.z + 4], corner: [a.x + 2, a.z + 2] };
    const wet = () => ({ side: game.farm.hydrated(...cells.side), corner: game.farm.hydrated(...cells.corner) });
    inlet.fluidStore = { item: 'water', amount: 50 };
    out.unlinked = wet();
    out.toSelf = link(inlet, inlet, true).reason;
    out.link = link(mk1, inlet); // どちらの端から引いてもよい
    out.linked = wet();
    out.twice = link(inlet, mk1, true).reason;
    inlet.fluidStore.amount = 0;
    out.dry = wet();
    inlet.fluidStore.amount = 50;
    const other = put('water_inlet', a.x + 1, a.z);
    out.secondInlet = link(other, mk1, true).reason;
    const pole = put('power_pole', a.x + 1, a.z + 8);
    out.pole = link(inlet, pole, true).reason;
    out.wireToInlet = f.checkPlacement('power_wire', 0, 0, 0, { ends: [pole.id, inlet.id] }).reason;
    // 給水口から決まった長さの所に置けるスプリンクラー（まわりの地形に合わせて探す）
    const { connectorPoint, wireLength } = await import('./src/systems/power.js');
    const from = connectorPoint(f.data.buildings.get('water_inlet'), inlet);
    const at = (min, max) => {
      const def = f.data.buildings.get('sprinkler_mk1');
      for (let x = a.x - 32; x <= a.x + 32; x += 1) for (let z = a.z - 32; z <= a.z + 32; z += 1) {
        const y = f.groundLevel(x, z);
        const length = wireLength([from, connectorPoint(def, { x, y, z, rotation: 0 })]);
        if (length > min && length <= max && f.checkPlacement('sprinkler_mk1', x, z, 0, { y }).ok) return put('sprinkler_mk1', x, z, 0, { y });
      }
      throw new Error('置ける所が無い');
    };
    const near = at(23, 24);
    const far = at(24, 25);
    out.near = link(inlet, near, true);
    out.far = link(inlet, far, true).reason;
    const more = [];
    for (let i = 0; i < 8; i += 1) more.push(put('sprinkler_mk2', a.x + 10 + (i % 2) * 2, a.z + 1 + Math.floor(i / 2) * 2));
    out.eight = more.map((s) => link(inlet, s).ok);
    out.ninth = link(inlet, more[7], true).reason;
    out.noPower = (f.power.rebuild(), f.power.networks.size);
    // セーブして読み直す
    const text = JSON.stringify(game.saveSystem.serialize());
    out.saved = f.hosesOf(inlet.id).length;
    out.textHasHose = text.includes('water_hose');
    game.saveSystem.loadFromText(text);
    await wait(500);
    out.loaded = game.factory.hosesOf(inlet.id).length;
    out.loadedWet = game.farm.hydrated(...cells.side);
    // 撤去すると、つながっていた線も外れる
    game.factory.remove(mk1.id);
    out.afterSprinkler = game.factory.hosesOf(inlet.id).length;
    game.factory.remove(inlet.id);
    out.afterInlet = [...game.factory.buildings.values()].filter((b) => b.typeId === 'water_hose').length;
    return out;
  });
  check('つなぐ前は水が届かない', !hose.unlinked.side, hose.unlinked);
  check('つなぐと上下左右だけに届く（Mk.1）', hose.link.ok && hose.linked.side && !hose.linked.corner, hose);
  check('給水口が空なら届かない', !hose.dry.side, hose.dry);
  check('同じ組・2つ目の給水口・電柱とはつなげない', [hose.toSelf, hose.twice, hose.secondInlet, hose.pole, hose.wireToInlet].every(Boolean), hose);
  check('24マスまで', hose.near.ok && /長すぎます/.test(hose.far), [hose.near, hose.far]);
  check('8台まで', hose.eight.slice(0, 7).every(Boolean) && !hose.eight[7] && /8台まで/.test(hose.ninth), [hose.eight, hose.ninth]);
  check('給水ホースは電力網を作らない', hose.noPower === 0, hose.noPower);
  check('セーブと読み込みで残る', hose.textHasHose && hose.saved === 8 && hose.loaded === 8 && hose.loadedWet, hose);
  check('撤去すると線も外れる', hose.afterSprinkler === 7 && hose.afterInlet === 0, hose);

  // 2. パイプから給水口へ水が入る
  const pipe = await page.evaluate(async () => {
    const f = game.factory;
    const a = area(8, 12);
    const inlet = put('water_inlet', a.x + 2, a.z + 2);
    const tank = put('fluid_tank_mk1', a.x + 1, a.z + 6);
    tank.fluidStore = { item: 'water', amount: 200 };
    const { worldPorts } = await import('./src/systems/shapes.js').then((m) => (m.worldPorts ? m : import('./src/systems/ports.js')));
    const outside = (b, port) => ({ x: port.x + [0, -1, 0, 1][port.side], z: port.z + [-1, 0, 1, 0][port.side] });
    const def = f.data.buildings.get('water_inlet');
    const port = worldPorts(def, inlet)[0];
    // 給水口の後ろへ、中身の入ったパイプを1本置いて、口がつながるかだけを見る
    const at = outside(inlet, port);
    put('pipe_mk1', at.x, at.z, 0, { y: a.y });
    f.fluids.rebuild();
    const list = f.fluids.attachments.get(inlet.id);
    if (list?.[0]) { list[0].network.fluid = 'water'; list[0].network.amount = list[0].network.capacity; }
    await wait(1500);
    return { ports: list?.length ?? 0, amount: inlet.fluidStore.amount, noPort: [...f.data.buildings.values()].filter((d) => d.kind === 'water_trough' && d.ports).map((d) => d.id) };
  });
  check('パイプの水が給水口に入る', pipe.ports === 1 && pipe.amount > 0, pipe);
  check('スプリンクラーと水源にパイプの口は無い', pipe.noPort.length === 0, pipe.noPort);
  await page.context().close();

  }

  // 2b. 水源からのホース（減る速さは台数で変わらない）と、水が届く畑の上だけに落ちる水しぶき
  if (want('水源と水しぶき')) {
  page = await open(pc, '&creative=1');
  const spray = await page.evaluate(async () => {
    const f = game.factory;
    const { farm } = game;
    const a = area(24, 8);
    const source = put('water_trough', a.x, a.z + 3);
    const cross = put('sprinkler_mk1', a.x + 11, a.z + 3);
    const ring = put('sprinkler_mk2', a.x + 19, a.z + 3);
    const inlet = put('water_inlet', a.x + 5, a.z);
    const out = { inletToSource: link(inlet, source, true).reason, sprinklers: link(cross, ring, true).reason };
    out.links = [link(source, cross).ok, link(ring, source).ok];
    out.second = link(inlet, cross, true).reason;
    source.fluidStore = { item: 'water', amount: 200 };
    farm.drinkStep(300);
    out.idle = source.fluidStore.amount;
    const crop = (x, z) => farm.crops.set(`${x},${z}`, { crop: 'wheat', growth: 0 });
    crop(cross.x - 2, cross.z - 2); // Mk.1 の水が届かない角
    farm.drinkStep(300);
    out.corner = source.fluidStore.amount;
    crop(cross.x - 2, cross.z);
    farm.drinkStep(150);
    out.one = source.fluidStore.amount;
    crop(ring.x + 2, ring.z + 2);
    farm.drinkStep(150);
    out.two = source.fluidStore.amount;
    farm.crops.clear();
    game.player.position.x = a.x + 14; game.player.position.z = a.z + 1; game.player.position.y = a.y;
    const { SPRINKLER_PLOTS } = await import('./src/systems/farmWorld.js');
    await wait(2500);
    const [drops, splash] = game.farmRenderer.spray;
    const covered = (x, z) => [[cross, 'cross'], [ring, 'ring']].some(([b, kind]) => SPRINKLER_PLOTS[kind].some(([px, pz]) => x >= b.x + px * 2 - 0.05 && x <= b.x + px * 2 + 2.05 && z >= b.z + pz * 2 - 0.05 && z <= b.z + pz * 2 + 2.05));
    for (const system of [drops, splash]) for (let i = 0; i < 90; i += 1) system.animate(true);
    const landed = drops.particles.map((q) => { const left = q.lifeTime - q.age; return covered(q.position.x + q.direction.x * left, q.position.z + q.direction.z * left); });
    out.drops = [landed.length, landed.filter(Boolean).length];
    out.splash = splash.particles.length;
    out.plots = game.farmRenderer.sprayPlots.length;
    game.pause.toggle?.();
    out.paused = game.pause.paused;
    await wait(1200);
    out.pausedSpeed = drops.updateSpeed;
    game.pause.toggle?.();
    source.fluidStore.amount = 0;
    await wait(1500);
    out.dryRate = [drops.emitRate, splash.emitRate, game.farm.hasWater(cross)];
    const text = JSON.stringify(game.saveSystem.serialize());
    game.saveSystem.loadFromText(text);
    await wait(500);
    out.loaded = game.factory.hosesOf(source.id).length;
    game.factory.remove(source.id);
    out.removed = game.factory.hosesOf(cross.id).length;
    return out;
  });
  check('水源からスプリンクラーへつながる。水源と給水口・スプリンクラーどうし・2本目はつながらない', spray.links.every(Boolean) && spray.inletToSource && spray.sprinklers && spray.second, spray);
  check('つないだ畑で育っている間だけ減り、2台でも同じ速さ', spray.idle === 200 && spray.corner === 200 && Math.abs(spray.one - 150) < 0.01 && Math.abs(spray.two - 100) < 0.01, spray);
  check('水しぶきは、水が届く畑の上だけに落ちる', spray.plots === 12 && spray.drops[0] > 100 && spray.drops[0] === spray.drops[1] && spray.splash > 50, spray);
  check('一時停止で止まり、空になると出ない', spray.paused && spray.pausedSpeed === 0 && spray.dryRate[0] === 0 && spray.dryRate[1] === 0 && !spray.dryRate[2], spray);
  check('水源のホースもセーブに残り、撤去で外れる', spray.loaded === 2 && spray.removed === 0, spray);
  await page.context().close();
  }

  // 3. 解放の時期と、空き容器の手作り
  if (want('解放と水源')) {
  page = await open(pc, '');
  const unlock = await page.evaluate(() => {
    const ids = ['water_trough', 'fence', 'sprinkler_mk1', 'water_inlet', 'water_hose', 'sprinkler_mk2'];
    const { hub, factory } = game;
    const canCan = () => game.handcraft.recipes().some((r) => r.id === 'empty_canister_hand');
    for (const task of hub.tutorial) hub.completeTask(task.id);
    const at = {};
    const first = canCan();
    let hand = null;
    for (const phase of hub.phases.slice(0, 4)) for (const step of phase.steps) {
      hub.completeTask(step.id);
      for (const id of ids) if (!at[id] && factory.isUnlocked(id)) at[id] = step.stage;
      if (!hand && canCan()) hand = step.stage;
    }
    return { at, first, hand, machine: game.data.recipesForBuilding('constructor').some((r) => r.id === 'empty_canister_hand') };
  });
  check('解放の時期', JSON.stringify(unlock.at) === JSON.stringify({ water_trough: '1-1', fence: '1-2', sprinkler_mk1: '2-5', water_inlet: '2-5', water_hose: '2-5', sprinkler_mk2: '3-2' }), unlock);
  check('空き容器の手作りは 1-1 から、手作りだけ', !unlock.first && unlock.hand === '1-1' && !unlock.machine, unlock);

  // 4. くむ → 水源に入れる → 減る
  const water = await page.evaluate(async () => {
    const f = game.factory;
    const p = game.player.position;
    let shore = null;
    for (let r = 2; r < 200 && !shore; r += 1) for (let i = -r; i <= r && !shore; i += 1) for (const [x, z] of [[i, -r], [i, r], [-r, i], [r, i]]) {
      const [cx, cz] = [Math.floor(p.x) + x, Math.floor(p.z) + z];
      if (!f.terrain.isLake(cx, cz)) continue;
      const side = [[1, 0], [-1, 0], [0, 1], [0, -1]].find(([sx, sz]) => !f.terrain.isLake(cx + sx, cz + sz) && !f.terrain.isLake(cx + 2 * sx, cz + 2 * sz));
      if (side) { shore = [cx + side[0] + 0.5, cz + side[1] + 0.5]; break; }
    }
    const stand = (x, z) => { p.x = x; p.z = z; p.y = f.groundLevel(Math.floor(x), Math.floor(z)); };
    const hold = async (item) => { game.hotbar.selected = game.hotbar.slotOfItem(item); await wait(400); };
    const inv = () => [game.inventory.count('empty_canister'), game.inventory.count('packaged_water')];
    const home = area(12, 12);
    game.inventory.add('empty_canister', 5);
    game.inventory.add('limestone', 4);
    const out = { shore };
    await hold('empty_canister');
    stand(home.x, home.z);
    await wait(400);
    game.useItemDown();
    out.away = inv();
    stand(...shore);
    await wait(500);
    out.verb = game.hud.buttonLabels().attack;
    for (let i = 0; i < 5; i += 1) game.useItemDown();
    out.scooped = inv();
    const source = put('water_trough', home.x + 4, home.z + 4);
    put('farmland_2x2', home.x + 2, home.z + 4);
    stand(home.x + 5, home.z + 2.5);
    await hold('packaged_water');
    out.pourVerb = game.hud.buttonLabels().attack;
    const levels = [];
    for (let i = 0; i < 5; i += 1) { game.useItemDown(); await wait(150); levels.push(source.fluidStore.amount); }
    out.levels = levels;
    out.poured = inv();
    const farm = game.farm;
    farm.drinkStep(10);
    out.idle = source.fluidStore.amount;
    const cell = `${home.x + 2},${home.z + 4}`;
    farm.crops.set(cell, { crop: 'wheat', growth: 0 });
    farm.drinkStep(300);
    out.half = source.fluidStore.amount;
    out.wet = farm.hydrated(home.x + 2, home.z + 4);
    farm.drinkStep(300);
    out.empty = source.fluidStore.amount;
    out.dry = farm.hydrated(home.x + 2, home.z + 4);
    farm.crops.get(cell).growth = farm.config.growSeconds;
    source.fluidStore.amount = 100;
    farm.drinkStep(100);
    out.mature = source.fluidStore.amount;
    return out;
  });
  check('水辺でないとくめない', water.away[0] === 5 && water.away[1] === 0, water);
  check('空き容器が水パックになる', water.verb.text === 'くむ' && water.verb.ready && water.scooped[0] === 0 && water.scooped[1] === 5, water);
  check('4個で満タンになり、5個目は減らない。空き容器は戻る', JSON.stringify(water.levels) === '[50,100,150,200,200]' && water.poured[0] === 4 && water.poured[1] === 1 && water.pourVerb.text === '入れる', water);
  check('作物が育っている間だけ減り、10分で空になる', water.idle === 200 && Math.abs(water.half - 100) < 0.01 && water.wet && water.empty === 0 && !water.dry && water.mature === 100, water);
  await page.context().close();

  }

  // 5. 画面からつなぐ（PC・スマホ縦・スマホ横）
  for (const [name, options] of [['PC', pc], ['スマホ縦', devices['iPhone 13']], ['スマホ横', devices['iPhone 13 landscape']]].filter(([n]) => want(n))) {
    page = await open(options, '&creative=1');
    const ids = await page.evaluate((side) => {
      const a = area(14, 12);
      const inlet = put('water_inlet', a.x + 1, a.z + 5);
      inlet.fluidStore = { item: 'water', amount: 100 };
      const sprinkler = put('sprinkler_mk1', a.x + 6, a.z + 5);
      for (let i = 0; i < 3; i += 1) for (let k = 0; k < 3; k += 1) if (i !== 1 || k !== 1) {
        put('farmland_2x2', a.x + 4 + i * 2, a.z + 3 + k * 2);
        for (let q = 0; q < 4; q += 1) game.farm.crops.set(`${a.x + 4 + i * 2 + (q % 2)},${a.z + 3 + k * 2 + (q >> 1)}`, { crop: 'wheat', growth: 200 });
      }
      const source = put('water_trough', a.x + 1, a.z + 2);
      source.fluidStore = { item: 'water', amount: 100 };
      game.farm.version += 1;
      const p = game.player.position;
      p.x = a.x + side; p.z = a.z + 3.8; p.y = a.y;
      game.buildMode.enter();
      game.buildMode.select('water_hose');
      return { inlet: inlet.id, sprinkler: sprinkler.id, source: source.id };
    }, name === 'スマホ横' ? 9.8 : 3.5); // 横画面は右半分が建築メニューなので、左半分に見えるようにする
    await page.waitForTimeout(1500);
    const press = async (id) => {
      const at = await page.evaluate(async (target) => {
        const { connectorPoint } = await import('./src/systems/power.js');
        const b = game.factory.buildings.get(target);
        const s = game.renderer.effects.project(connectorPoint(game.data.buildings.get(b.typeId), b));
        const rect = game.canvas.getBoundingClientRect();
        return { x: s.x + rect.left, y: s.y + rect.top };
      }, id);
      if (options.hasTouch) { await page.touchscreen.tap(at.x, at.y); await page.waitForTimeout(300); await page.locator('.build-palette .btn--primary').first().tap(); } else { await page.mouse.move(at.x, at.y); await page.waitForTimeout(200); await page.mouse.click(at.x, at.y); }
      await page.waitForTimeout(700);
      return at;
    };
    await press(ids.source);
    await page.screenshot({ path: `${OUT}/hose_${name}_0.png` });
    await press(ids.sprinkler);
    const fromSource = await page.evaluate(({ source }) => { const hoses = game.factory.hosesOf(source); for (const hose of hoses) game.factory.remove(hose.id); return hoses.length; }, ids);
    check(`${name}: 水源 → スプリンクラーを画面で選んでつなぐ`, fromSource === 1, { fromSource, last: await page.evaluate(() => [game.buildMode.lastCheck, game.buildMode.lineStart]) });
    const first = await press(ids.inlet);
    const started = await page.evaluate(() => game.buildMode.lineStart?.anchorId ?? null);
    await page.screenshot({ path: `${OUT}/hose_${name}_1.png` });
    const second = await press(ids.sprinkler);
    let made = await page.evaluate((id) => game.factory.hosesOf(id).length, ids.inlet);
    await page.screenshot({ path: `${OUT}/hose_${name}_2.png` });
    check(`${name}: 給水口 → スプリンクラーを画面で選んでつなぐ`, made === 1, { first, started, second, made, cursor: await page.evaluate(() => game.buildMode.lastCheck) });
    await page.evaluate(() => game.buildMode.exit?.());
    for (const key of ['inlet', 'sprinkler', 'source']) {
      const text = await page.evaluate(async (id) => { game.panels.machineSignature = null; game.panels.open('machine', id); await wait(400); return document.querySelector('.panel')?.innerText ?? ''; }, ids[key]);
      check(`${name}: ${key} の画面`, { inlet: /1 \/ 8 台/, sprinkler: /水をまいています/, source: /約5分/ }[key].test(text), text);
      await page.screenshot({ path: `${OUT}/hose_${name}_${key}.png` });
    }
    await page.evaluate(() => game.panels.close());
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${OUT}/hose_${name}_3.png` });
    await page.context().close();
  }
  check('エラーなし', errors.length === 0, errors);
  await browser.close();
  process.exit(failed ? 1 : 0);
})();
