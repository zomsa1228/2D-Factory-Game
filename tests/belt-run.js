// ベルトの一区間（conveyor.runOf）。使い方: python3 -m http.server 8765 を起動してから node tests/belt-run.js
const { chromium, devices } = require('playwright');
const OUT = process.env.OUT_DIR || '.';
(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  let fails = 0;
  const check = (name, ok, extra = '') => { console.log(`${ok ? 'OK  ' : 'FAIL'} ${name} ${extra}`); if (!ok) fails += 1; };
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('https://fonts.**', (route) => route.abort());
  await page.goto(`${process.env.BASE_URL || 'http://localhost:8765/'}index.html?title=0&seed=12345&creative=1`);
  await page.waitForFunction(() => window.game?.hud && window.game.player, null, { timeout: 60000 });
  const result = await page.evaluate(async () => {
    const { ConveyorSystem } = await import('./src/systems/conveyor.js');
    // 地形に左右されないよう、設備の一覧だけを差し替えて同じ仕組みを動かす
    const make = (list) => {
      const buildings = new Map(list.map(([id, typeId, x, z, rotation, shape]) => [id, { id, typeId, x, y: 0, z, rotation, shape, items: [] }]));
      const system = new ConveyorSystem({ data: game.data, tps: game.factory.tps, buildings, events: null });
      return (id) => system.runOf(buildings.get(id)).belts.map((b) => b.id).join('');
    };
    const { DIRS } = await import('./src/world/directions.js');
    const belt = [...game.data.buildings.values()].find((d) => d.kind === 'belt').id;
    const splitter = [...game.data.buildings.values()].find((d) => d.kind === 'splitter').id;
    const at = (n, d = DIRS[0]) => [100 + d.x * n, 100 + d.z * n];
    const turn = DIRS[1];
    const [cx, cz] = at(2);
    // a → b → c（角）→ d
    const corner = make([['a', belt, ...at(0), 0], ['b', belt, ...at(1), 0], ['c', belt, cx, cz, 1], ['d', belt, cx + turn.x, cz + turn.z, 1]]);
    // a → b → 分岐機 → c → d
    const split = make([['a', belt, ...at(0), 0], ['b', belt, ...at(1), 0], ['s', splitter, ...at(2), 0], ['c', belt, ...at(3), 0], ['d', belt, ...at(4), 0]]);
    // a → b → c に、横から x を突き当てる（流れ込まない）
    const [bx, bz] = at(1);
    const side = make([['a', belt, ...at(0), 0], ['b', belt, bx, bz, 0], ['c', belt, ...at(2), 0], ['x', belt, bx - turn.x, bz - turn.z, 1]]);
    // 2×2 の輪
    const loop = make([0, 1, 2, 3].reduce((list, r) => { const last = list[list.length - 1]; const [x, z] = last ? [last[2] + DIRS[last[4]].x, last[3] + DIRS[last[4]].z] : [100, 100]; list.push(['abcd'[r], belt, x, z, (r + 1) % 4]); return list; }, []));
    return { corner: ['a', 'c', 'd'].map(corner), split: ['a', 'b', 'c', 'd'].map(split), side: ['a', 'b', 'c', 'x'].map(side), loop: ['a', 'c'].map(loop) };
  });
  const same = (name, got, want) => check(name, JSON.stringify(got) === JSON.stringify(want), JSON.stringify(got));
  same('角は同じ区間', result.corner, ['abcd', 'abcd', 'abcd']);
  same('分岐機で区切る', result.split, ['ab', 'ab', 'cd', 'cd']);
  same('横から突き当てたベルトは別の区間', result.side, ['abc', 'abc', 'abc', 'x']);
  check('輪でも止まらず一周分', result.loop[0].length === 4 && result.loop[0] === result.loop[1], JSON.stringify(result.loop));
  check('エラーなし', errors.length === 0, errors.join(' / '));
  await page.close();

  const only = process.env.ONLY?.split(',');
  for (const [name, options] of [['PC', { viewport: { width: 1280, height: 760 } }], ['スマホ縦', devices['iPhone 13']], ['スマホ横', devices['iPhone 13 landscape']]].filter(([n]) => !only || only.includes(n))) {
    console.log(`--- ${name}`);
    const context = await browser.newContext(options);
    const tab = await context.newPage();
    const tabErrors = [];
    tab.on('pageerror', (error) => tabErrors.push(error.message));
    await tab.route('https://fonts.**', (route) => route.abort());
    await tab.goto(`${process.env.BASE_URL || 'http://localhost:8765/'}index.html?title=0&seed=12345&creative=1`);
    await tab.waitForFunction(() => window.game?.hud && window.game.player, null, { timeout: 60000 });
    await tab.waitForTimeout(1500);
    // 倉庫 → ベルト10本 → 倉庫。鉄鉱石と銅鉱石を混ぜて流す
    const built = await tab.evaluate(() => {
      if (game.loadGuard?.config) game.loadGuard.config.sustainSeconds = 1e9;
      const { factory, player } = game;
      const start = { x: Math.round(player.position.x), z: Math.round(player.position.z) };
      const removeAll = (list) => list.forEach((b) => factory.remove(b.id, { force: true }));
      for (let r = 12; r < 60; r += 1) for (const dx of [-r, 0, r]) for (const dz of [-r, 0, r]) {
        const placed = [];
        let ok = true;
        for (let i = 0; i < 10 && ok; i += 1) {
          const result = factory.place('belt_mk1', start.x + dx + i, start.z + dz, 1, null, { free: true });
          ok = Boolean(result?.ok);
          if (ok) placed.push(result.building);
        }
        const same = placed.every((b) => b.y === placed[0].y);
        if (ok && same && factory.conveyor.runOf(placed[0]).belts.length === 10) {
          window.line = placed;
          return { n: placed.length };
        }
        removeAll(placed);
      }
      return { n: 0 };
    });
    check('ベルト10本を置けた', built.n === 10);
    if (built.n !== 10) { await context.close(); continue; }
    const flow = await tab.evaluate(() => {
      const { conveyor } = game.factory;
      const run = conveyor.runOf(line[0]);
      const first = run.belts[0];
      const last = run.belts[9];
      const before = conveyor.flowPerMinute(run);
      conveyor.flows.get(last.id).since = conveyor.now;
      const early = conveyor.flowPerMinute(run);
      // 毎秒0.5個（毎分30個）を入れ、出口は1個ずつ合流機が取る動きと同じに抜く
      const run1 = (seconds) => {
        for (let t = 0; t < seconds * conveyor.tps; t += 1) {
          if (t % (2 * conveyor.tps) === 0) first.items.push({ item: (t / conveyor.tps) % 4 ? 'iron_ore' : 'copper_ore', pos: 0 });
          conveyor.tick();
          if (last.items[0]?.pos >= 1 - 1e-9) { last.items.shift(); conveyor.countOut(last); }
          last.sleeping = false;
        }
      };
      run1(90);
      const steady = conveyor.flowPerMinute(run);
      const items = run.belts.reduce((n, b) => n + b.items.length, 0);
      // 出口が詰まると、1分で0になる
      for (let t = 0; t < 61 * conveyor.tps; t += 1) conveyor.tick();
      return { early, steady, items, stopped: conveyor.flowPerMinute(run) };
    });
    check('測り始めは「計測中」', flow.early === null);
    check('毎分30個を実測できる', Math.abs(flow.steady - 30) <= 1, JSON.stringify(flow));
    check('詰まって1分たつと0', flow.stopped === 0);

    // ターゲット: 一区間で1つ。設備が近くにあれば設備を先に選ぶ
    await tab.evaluate(() => {
      const b = line[5];
      game.player.position.x = b.x + 0.5;
      game.player.position.z = b.z + 2;
      
    });
    await tab.waitForTimeout(800);
    if (options.isMobile) await tab.evaluate(() => game.targeting.selectNearest());
    await tab.waitForTimeout(400);
    const target = await tab.evaluate(() => ({ runs: game.targeting.candidates.filter((c) => c.run).length, all: game.targeting.candidates.length, label: game.interactionTarget?.label, marker: game.renderer.targetMarker?.isVisible }));
    check('一区間に対象は1つだけで、↓が出る', target.runs === 1 && target.label === 'ベルトの一区間を開く' && target.marker, JSON.stringify(target));
    await tab.screenshot({ path: `${OUT}/belt-run-target-${name}.png` });
    const first = await tab.evaluate(() => {
      const { factory } = game;
      let box = null;
      const b = line[5];
      const p = game.player.position;
      for (const dz of [-2, -3, 3]) for (let dx = -3; dx <= 3 && !box; dx += 1) {
        const result = factory.place('power_pole', b.x + dx, b.z + dz, 0, null, { free: true });
        if (result?.ok) box = result.building;
      }
      p.z = b.z + (box.z > b.z ? 1.5 : -0.5);
      p.x = box.x + 0.5;
      const list = game.findInteractionCandidates();
      factory.remove(box.id, { force: true });
      p.x = b.x + 0.5;
      p.z = b.z + 2;
      return list.map((c) => (c.run ? 'belt' : c.def?.kind));
    });
    check('設備があれば設備が先', first.length >= 2 && first[0] !== 'belt' && first.includes('belt'), JSON.stringify(first));

    // 画面と回収
    await tab.evaluate(() => { game.pause.paused = game.pause.paused; game.interact(game.findInteractionCandidates().find((c) => c.run)); });
    await tab.waitForTimeout(700);
    await tab.screenshot({ path: `${OUT}/belt-run-panel-${name}.png` });
    const count = () => tab.evaluate(() => { const run = game.factory.conveyor.runOf(line[0]); const n = {}; for (const b of run.belts) for (const e of b.items) n[e.item] = (n[e.item] ?? 0) + 1; return n; });
    const before = await count();
    const shown = await tab.evaluate(() => ({ rows: [...document.querySelectorAll('.belt-items li')].map((li) => li.innerText.replace(/\s+/g, ' ')), text: document.querySelector('.machine-flow').innerText.replace(/\s+/g, ' ') }));
    check('品物と数が出る', shown.rows.length === 2, JSON.stringify(shown));
    check('上限は出さない', !/上限|搬送量|ブロック/.test(shown.text));
    const fits = await tab.evaluate(() => [...document.querySelectorAll('.belt-items .btn')].every((b) => { const r = b.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight; }));
    check('ボタンが画面内にある', fits);
    const have = (item) => tab.evaluate((id) => game.inventory.count(id), item);
    const [iron, copper] = [await have('iron_ore'), await have('copper_ore')];
    await tab.locator('.belt-items li', { hasText: '鉄鉱石' }).getByRole('button').click();
    await tab.waitForTimeout(300);
    const mid = await count();
    check('鉄鉱石だけ取り出す', !mid.iron_ore && mid.copper_ore === before.copper_ore && (await have('iron_ore')) - iron === before.iron_ore, JSON.stringify({ before, mid }));
    await tab.getByRole('button', { name: '全部取り出す' }).click();
    await tab.waitForTimeout(300);
    check('全部取り出す', Object.keys(await count()).length === 0 && (await have('copper_ore')) - copper === before.copper_ore);
    check('エラーなし', tabErrors.length === 0, tabErrors.join(' / '));
    await context.close();
  }
  await browser.close();
  process.exit(fails ? 1 : 0);
})();
