// 通しプレイで見つかった不具合の修正の確認（2.75.0）。使い方: python3 -m http.server 8765 を起動してから node tests/playthrough-fixes.js
// Playwright が必要です（npm i playwright）。1つでも失敗したら終了コード 1
const { chromium } = require('playwright');
const OUT = process.env.OUT_DIR || '';
const BASE = process.env.BASE_URL || 'http://localhost:8765/';

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  let fails = 0;
  const check = (name, ok, extra = '') => { console.log(`${ok ? 'OK  ' : 'FAIL'} ${name} ${extra}`); if (!ok) fails += 1; };
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 760 }, serviceWorkers: 'block' })).newPage();
  await require('./no-talk')(page);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('https://fonts.**', (route) => route.abort());
  await page.goto(`${BASE}index.html?title=0&seed=12345&creative=1`);
  await page.waitForFunction(() => window.game?.hud && window.game.player, null, { timeout: 90000 });
  await page.waitForTimeout(2000);
  const shot = async (name) => { if (OUT) await page.screenshot({ path: `${OUT}/${name}.png` }); };

  await page.evaluate(() => {
    game.loop.paused = true; // 手で進める
    game.loadGuard.config.sustainSeconds = 1e9;
    window.toasts = [];
    const toast = game.hud.toast.bind(game.hud);
    game.hud.toast = (...args) => { toasts.push(args[0]); toast(...args); };
    const f = game.factory;
    window.f = f;
    const px = Math.round(game.player.position.x);
    const pz = Math.round(game.player.position.z);
    const used = [];
    // 平らで空いた w×d の場所
    window.area = (w, d) => {
      for (let r = 6; r < 220; r += 2) for (let dx = -r; dx <= r; dx += 2) for (let dz = -r; dz <= r; dz += (Math.abs(dx) === r ? 2 : 2 * r)) {
        const x = px + dx;
        const z = pz + dz;
        if (used.some((u) => x < u.x + u.w + 2 && x + w + 2 > u.x && z < u.z + u.d + 2 && z + d + 2 > u.z)) continue;
        const y = f.groundTop(x, z);
        let ok = true;
        for (let i = 0; i < w && ok; i += 1) for (let j = 0; j < d && ok; j += 1) ok = f.groundTop(x + i, z + j) === y && !f.grid.get(x + i, z + j) && f.slopeDirAt(x + i, z + j) < 0;
        if (ok) { used.push({ x, z, w, d }); return { x, z, y }; }
      }
      throw new Error('平らな場所がない');
    };
    window.put = (id, x, z, rotation, y, shape) => {
      const result = f.place(id, x, z, rotation, null, { free: true, y, shape });
      if (!result.ok) throw new Error(`${id}: ${result.reason}`);
      return result.building;
    };
    window.tick = (n) => { for (let i = 0; i < n; i += 1) f.tick(); };
    window.panelText = () => document.querySelector('.panel').innerText;
  });

  // 段差の警告: 製作機の搬入口の前のベルトを、口の高さから dy 段ずらす
  for (const [dy, word] of [[1, '1段高く'], [2, '2段高く'], [0, null], [4, null]]) {
    const result = await page.evaluate((offset) => {
      const a = area(10, 12);
      const m = put('constructor', a.x + 4, a.z + 3, 0, a.y);
      const def = f.data.buildings.get('constructor');
      const port = def.ports.find((entry) => entry.kind === 'item' && entry.io === 'in');
      // 搬入口は背面（z+ 側）。ベルトは南（z-）へ流して口に向ける
      const x = m.x + port.x;
      const z = m.z + def.size.depth;
      const belts = [1, 0].map((i) => put('belt_mk1', x, z + i, 0, a.y + offset));
      toasts.length = 0;
      game.buildMode.warnLevelGaps(belts);
      const toast = [...toasts];
      toasts.length = 0;
      game.buildMode.warnLevelGaps([m]);
      game.panels.open('machine', m.id);
      const panel = panelText();
      game.panels.close();
      return { toast, fromMachine: [...toasts], panel: panel.match(/[^\n]*つながっていません[^\n]*/g) ?? [], linked: Boolean(f.conveyor.inLinks.get(m.id)?.some(Boolean)) };
    }, dy);
    if (word) check(`段差${dy}: 通知と設備の画面に出る`, result.toast.length === 1 && result.toast[0].includes(word) && result.fromMachine.length === 1 && result.panel.some((line) => line.includes(word)), JSON.stringify(result));
    else check(`段差${dy}: 知らせない`, !result.toast.length && !result.panel.some((line) => line.includes('ベルト')) && result.linked === (dy === 0), JSON.stringify(result));
  }

  // 畑の上には建てられない
  const farm = await page.evaluate(() => {
    const a = area(12, 12);
    const x = a.x + 4;
    const z = a.z + 4;
    put('farmland_2x2', x, z, 0, a.y);
    const y = f.farmAt(x, z, a.y) ? a.y : null;
    const can = (id, cx, cz, level, extra = {}) => { const r = f.checkPlacement(id, cx, cz, 0, { ignoreCost: true, y: level, ...extra }); return r.ok ? 'ok' : r.reason; };
    const out = {
      y,
      smelter: can('smelter', x, z, a.y),
      smelterEdge: can('smelter', x - 1, z, a.y),
      belt: can('belt_mk1', x, z, a.y),
      block: can('foundation', x, z, a.y + 1),
      poleInside: can('power_pole', x + 1, z + 1, a.y),
      wallInside: can('wall_half', x, z + 1, a.y),
      beltAbove: can('belt_mk1', x, z, a.y + 2),
      poleCorner: can('power_pole', x, z, a.y),
      beside: can('smelter', x + 2, z, a.y),
      wallAround: can('wall_half', x, z, a.y),
      pipe: can('pipe_mk1', x, z, a.y),
      sprinkler: can('sprinkler_mk1', x, z, a.y),
      nextFarm: can('farmland_2x2', x, z + 2, a.y),
    };
    out.restore = f.checkPlacement('smelter', x, z, 0, { ignoreCost: true, y: a.y, restoring: true }).ok; // 前から畑の上にある設備は残る
    out.wheat = f.data.items.has('wheat_seeds');
    game.farm.tilled.add(`${x},${z}`);
    return out;
  });
  const NG = '畑の上には建てられません';
  for (const key of ['smelter', 'smelterEdge', 'sprinkler', 'pipe', 'belt', 'block', 'poleInside', 'wallInside']) check(`畑の上: ${key} は建てられない`, farm[key] === NG, farm[key]);
  for (const key of ['beltAbove', 'poleCorner', 'beside', 'wallAround', 'nextFarm']) check(`畑のまわり・上空: ${key} は建てられる`, farm[key] === 'ok', farm[key]);
  check('前から畑の上にある設備は、読み込みで残る', farm.restore === true);

  // 電力を再開できない理由
  const power = await page.evaluate(() => {
    const a = area(20, 8);
    const g = put('biomass_burner', a.x + 1, a.z + 2, 0, a.y);
    const pole = put('power_pole', a.x + 6, a.z + 1, 0, a.y);
    const machines = [0, 1, 2].map((i) => put('constructor', a.x + 7 + i * 3, a.z + 2, 0, a.y));
    for (const building of [g, ...machines]) {
      const result = f.place('power_wire', building.x, building.z, 0, null, { free: true, ends: [pole.id, building.id] });
      if (!result.ok) throw new Error(result.reason);
    }
    g.fuel = { item: 'wood', amount: 100 };
    machines.forEach((m, i) => { m.recipeId = 'iron_plate'; m.inputs = i ? {} : { iron_ingot: 60 }; });
    tick(30);
    for (const m of machines) { m.clockSpeed = 2.5; m.inputs = { iron_ingot: 60 }; }
    tick(60);
    toasts.length = 0;
    game.hud.pressRestartPower();
    game.panels.open('machine', machines[0].id);
    const out = { toast: toasts[0], panel: panelText().match(/再開できません[^\n]*/)?.[0] };
    game.panels.close();
    for (const m of machines) m.clockSpeed = 1;
    machines[1].inputs = {};
    machines[2].inputs = {};
    tick(120);
    toasts.length = 0;
    game.panels.open('machine', machines[0].id);
    out.enough = panelText().match(/再開できません[^\n]*/)?.[0] ?? null;
    game.panels.close();
    game.hud.pressRestartPower();
    out.restarted = toasts[0];
    return out;
  });
  check('再開できない理由にMWが出る', /^再開できません。あと\d+\.\d MW足りません（消費 \d+\.\d \/ 発電 \d+\.\d MW）$/.test(power.toast) && power.panel === power.toast, JSON.stringify(power));
  check('電力が足りれば理由を出さず、再開できる', power.enough === null && power.restarted === '電力網を再開しました', JSON.stringify(power));

  // 副産物が満杯
  const full = await page.evaluate(() => {
    const recipe = [...f.data.recipes.values()].find((r) => r.outputs.length > 1 && r.outputs.some((e) => f.data.items.get(e.item).category === 'fluid') && r.outputs.every((e) => !f.ventsGas({ typeId: r.building ?? r.machine }, e.item)));
    const a = area(12, 12);
    const m = put(recipe.building ?? recipe.machine, a.x + 3, a.z + 3, 0, a.y);
    m.recipeId = recipe.id;
    m.inputs = Object.fromEntries(recipe.inputs.map((e) => [e.item, e.amount]));
    const fluid = recipe.outputs.find((e) => f.data.items.get(e.item).category === 'fluid');
    m[f.fluidOutKey(recipe, fluid.item)] = { item: fluid.item, amount: 50 };
    tick(10);
    game.panels.open('machine', m.id);
    const text = document.querySelector('.progress__label').textContent;
    game.panels.close();
    return { recipe: recipe.id, text, name: f.data.itemName(fluid.item) };
  });
  check('満杯の品名が出る', full.text === `停止中（${full.name}が満杯）`, JSON.stringify(full));

  // パイプ: 口の先に設備があっても、口からすぐ横へ曲げて引ける
  const pipe = await page.evaluate(() => {
    const a = area(16, 16);
    const bm = game.buildMode;
    put('refinery', a.x + 6, a.z + 10, 0, a.y);
    bm.select('pipe_mk1');
    let start = null;
    for (let x = a.x; x < a.x + 16 && !start; x += 1) for (let z = a.z; z < a.z + 10 && !start; z += 1) {
      const cell = bm.snapToItemPort({ x, z, y: a.y }, { x: x + 0.5, z: z + 0.5 }, 'fluid');
      if (cell.snapped === 'port' && cell.dir === 0) start = { x: cell.x, z: cell.z, y: cell.y, dir: cell.dir };
    }
    put('smelter', start.x, start.z - 3, 0, a.y); // 口の2マス先
    bm.lineStart = start;
    bm.cursor = { x: start.x - 3, z: start.z - 5, y: a.y };
    const plan = bm.computeLinePlan();
    const out = { ok: plan.ok, reason: plan.reason, first: plan.pieces[0] && [plan.pieces[0].shape.from, plan.pieces[0].rotation], n: plan.pieces.length };
    bm.lineStart = null;
    bm.exit();
    return out;
  });
  check('パイプは口からすぐ曲がって、設備をよけて引ける', pipe.ok && pipe.first[0] === 2 && pipe.first[1] === 1, JSON.stringify(pipe));

  // Hub の画面: タブを替えても、タブの位置が動かない
  await page.evaluate(() => game.panels.open('hub'));
  await page.waitForTimeout(1000); // 開く動きが終わるまで待つ
  const tops = await page.evaluate(() => {
    const out = {};
    for (const [id] of game.panels.hubTabs()) {
      game.panels.hubTab = id;
      game.panels.render();
      out[id] = Math.round(document.querySelector('.hub-tabs').getBoundingClientRect().top);
    }
    return out;
  });
  check('Hub のタブの位置が動かない', new Set(Object.values(tops)).size === 1, JSON.stringify(tops));
  await shot('hub');

  // クラウド倉庫・倉庫の品名
  const names = await page.evaluate(() => {
    game.panels.close();
    const a = area(8, 8);
    const box = put('storage', a.x + 2, a.z + 2, 0, a.y);
    box.storage = { iron_plate: 200, copper_wire: 50, wire: 30, iron_rod: 12, limestone: 90, smokeless_powder: 8 };
    for (const id of Object.keys(box.storage)) if (!f.data.items.has(id)) delete box.storage[id];
    game.panels.open('machine', box.id);
    const slots = [...document.querySelectorAll('.slot-grid--storage .xfer-slot:not(.slot--empty)')];
    return { n: slots.length, names: slots.map((s) => s.querySelector('.slot__name')?.textContent), over: slots.filter((s) => s.scrollWidth > s.clientWidth + 1).length };
  });
  check('倉庫の枠に品名が出る', names.n > 0 && names.names.every(Boolean) && !names.over, JSON.stringify(names));
  await shot('storage');

  // 品物のポップアップ: カーソルを合わせると品名・分類・説明、離すと消える
  const popup = () => page.evaluate(() => {
    const node = document.querySelector('.item-popup');
    const rect = node.getBoundingClientRect();
    return { shown: !node.hidden, text: node.innerText, inside: rect.left >= 0 && rect.top >= 0 && rect.right <= innerWidth && rect.bottom <= innerHeight };
  });
  const slotOf = (item) => page.locator(`.slot-grid--storage [data-item="${item}"]`).first().locator('xpath=ancestor::button');
  await slotOf('limestone').hover();
  let tip = await popup();
  check('ポップアップ: 説明の無い品は品名と分類', tip.shown && tip.inside && /^石灰岩/.test(tip.text), JSON.stringify(tip));
  await slotOf('smokeless_powder').hover();
  tip = await popup();
  check('ポップアップ: 品名・分類・説明', tip.shown && tip.inside && /^無煙火薬[\s\S]+\n[\s\S]+/.test(tip.text), JSON.stringify(tip));
  await shot('popup');
  await page.mouse.move(5, 400);
  check('ポップアップ: 離すと消える', !(await popup()).shown);
  await slotOf('smokeless_powder').click();
  check('ポップアップ: 押して選ぶと出る', (await popup()).shown);
  await page.evaluate(() => game.panels.close());
  check('ポップアップ: 画面を閉じると消える', !(await popup()).shown);

  // 木の間隔: 生成の版 6 では、木の隣（斜めも）に木も岩も無い。残る木の位置と岩は、間隔を空けないときと同じ
  const trees = await page.evaluate(async () => {
    const live = game.renderer.chunkedWorld;
    const make = (generator) => new live.constructor({ ...game.worldConfig, generator }, game.data.biomes, live.hubSize);
    const read = (world) => {
      const cells = new Map();
      const cx = Math.floor(world.hubCenter.x / 64);
      const cz = Math.floor(world.hubCenter.z / 64);
      for (let i = -3; i < 3; i += 1) for (let j = -3; j < 3; j += 1) for (const d of world.chunk(cx + i, cz + j).decorations) cells.set(`${d.x},${d.z}`, d);
      return cells;
    };
    const started = performance.now();
    const dense = make(6);
    dense.spacedTrees = () => () => true;
    const before = read(dense);
    const middle = performance.now();
    const after = read(make(6));
    const touching = [...after.values()].filter((d) => d.kind === 'tree' && [-1, 0, 1].some((dx) => [-1, 0, 1].some((dz) => (dx || dz) && after.has(`${d.x + dx},${d.z + dz}`)))).length;
    const { hubCenter } = live;
    const near = (cells) => [...cells.values()].filter((d) => d.kind === 'tree' && Math.hypot(d.x - hubCenter.x, d.z - hubCenter.z) < 45);
    const count = (cells, kind) => [...cells.values()].filter((d) => d.kind === kind).length;
    return {
      touching,
      moved: [...after].filter(([key, d]) => before.get(key)?.kind !== d.kind).length,
      trees: [count(before, 'tree'), count(after, 'tree')],
      rocks: [count(before, 'rock'), count(after, 'rock')],
      near: [near(before).length, near(after).length],
      nearWood: [near(before), near(after)].map((list) => list.reduce((sum, d) => sum + d.wood, 0)),
      ms: [Math.round(middle - started), Math.round(performance.now() - middle)],
    };
  });
  check('版6: 木の隣に木も岩も無い', trees.touching === 0 && trees.moved === 0 && trees.rocks[0] === trees.rocks[1] && trees.trees[1] > 0, JSON.stringify(trees));

  // チュートリアルの案内: 燃料切れなどで前の目標に戻っても、数は減らない。段階が変われば数え直す
  const counts = await page.evaluate(() => {
    game.panels.close();
    const guide = game.tutorialGuide;
    const goals = ['a', 'b', 'c', 'd', 'e'].map((label) => ({ label }));
    const at = (stage, index) => { guide.show({ stage, goals }, index, { text: label }); return guide.count.textContent; };
    const label = 'テスト';
    const list = [at('T-1', 0), at('T-1', 3), at('T-1', 1), at('T-2', 0)];
    guide.clear();
    return list;
  });
  check('案内の数が戻らない', counts.join() === '1 / 5,4 / 5,4 / 5,1 / 5', counts.join());

  check('ページのエラーがない', !errors.length, errors.join(' / '));
  await browser.close();
  process.exit(fails ? 1 : 0);
})();
