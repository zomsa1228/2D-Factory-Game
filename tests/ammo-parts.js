/**
 * ammo-parts.js — 2.53.0 のニッケル（1段）・鉛・亜鉛・真鍮・弾の材料の確認。
 * 使い方: リポジトリをルートに http サーバーを立て、`node tests/ammo-parts.js http://localhost:8000/`
 */
const { chromium } = require('playwright');

const URL = process.argv[2] ?? 'http://localhost:8000/';
const AMMO = ['rifle', 'smg', 'handgun', 'shotgun', 'sniper', 'lmg'];
let failed = 0;
const check = (name, ok, detail = '') => {
  if (!ok) failed += 1;
  console.log(`${ok ? 'OK' : 'NG'} ${name}${detail ? ` — ${detail}` : ''}`);
};

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.text().startsWith('[data]')) errors.push(message.text()); });
  await page.goto(`${URL}?seed=4242&title=0`);
  await page.waitForFunction(() => window.game?.farm, null, { timeout: 90000 });
  await page.waitForTimeout(1000);

  // 1. レシピの形
  const data = await page.evaluate((ammo) => {
    const { recipes } = game.data;
    const inputs = (id) => recipes.get(id)?.inputs.map((entry) => entry.item).sort().join('+');
    const list = (id) => game.data.recipesForBuilding(id).map((recipe) => recipe.id);
    return {
      ammo: ammo.map((kind) => [recipes.get(`ammo_${kind}`).building, inputs(`ammo_${kind}`), inputs(`craft_ammo_${kind}`)].join('/')),
      black: `${recipes.get('ammo_blackpowder').building}/${inputs('ammo_blackpowder')}`,
      nickel: `${recipes.get('nickel_ingot').building}/${inputs('nickel_ingot')}`,
      coke: `${recipes.get('nickel_ingot_coke').building}/${inputs('nickel_ingot_coke')}`,
      over: [...recipes.values()].filter((recipe) => recipe.inputs.length > 4).map((recipe) => recipe.id),
      oldInAssembler: list('assembler').filter((id) => id.startsWith('ammo_') && id !== 'ammo_blackpowder'),
      codex: game.codex.lists.items.some((item) => item.id === 'nickel_oxide'),
      raw: [...game.hud.rawTotals([{ item: 'ammo_rifle', amount: 10 }, { item: 'nickel_ingot', amount: 1 }]).keys()].sort(),
    };
  }, AMMO);
  check('無煙火薬の弾6種は、弾頭・薬莢・無煙火薬から製造機と手作りで作る', data.ammo.every((row) => row === 'manufacturer/bullet_tip+cartridge_case+smokeless_powder/bullet_tip+cartridge_case+smokeless_powder'), data.ammo[0]);
  check('黒色火薬弾は前のまま', data.black === 'assembler/black_powder+iron_rod', data.black);
  check('ニッケルは鋳造炉で、鉱石と石炭か石油コークスから', data.nickel === 'foundry/coal+nickel_ore' && data.coke === 'foundry/nickel_ore+petroleum_coke', `${data.nickel} ${data.coke}`);
  check('直接の素材は4つまで', data.over.length === 0, data.over.join());
  check('組立機の一覧に無煙火薬の弾が無く、図鑑に酸化ニッケルが無い', data.oldInAssembler.length === 0 && !data.codex);
  check('原料の計算が鉛鉱石・亜鉛鉱石・硫化ニッケル鉱までたどれる', ['lead_ore', 'zinc_ore', 'nickel_ore'].every((item) => data.raw.includes(item)) && !data.raw.includes('nickel_oxide'), data.raw.join());

  // 2. 1台ずつ動く
  const wrong = await page.evaluate((ammo) => {
    const { factory, data: all } = game;
    const powered = factory.needsPowerAndOff;
    factory.needsPowerAndOff = () => false;
    const bad = [];
    for (const id of ['nickel_ingot', 'nickel_ingot_coke', 'lead_ingot', 'zinc_ingot', 'brass_ingot', 'bullet_tip', 'cartridge_case', ...ammo.map((kind) => `ammo_${kind}`)]) {
      const recipe = all.recipes.get(id);
      const def = all.buildings.get(recipe.building);
      const building = { id: 'test', typeId: def.id, recipeId: id, progress: 0, clockSpeed: 1, inputs: Object.fromEntries(recipe.inputs.map((entry) => [entry.item, entry.amount])) };
      for (let tick = 0; tick < recipe.seconds * factory.tps + 2; tick += 1) factory.tickProcessor(building, def);
      if (building.output?.item !== recipe.outputs[0].item || building.output.amount !== recipe.outputs[0].amount) bad.push(id);
      if (recipe.inputs.length > def.ports.filter((port) => port.io === 'in' && port.kind === 'item').length) bad.push(`${id}: 入口が足りない`);
    }
    factory.needsPowerAndOff = powered;
    return bad;
  }, AMMO);
  check('新しいレシピ13種類が完成品を出す', wrong.length === 0, wrong.join());

  // 3. 鉱床: 鉛と亜鉛は山岳だけ。前からある鉱床（硫化ニッケル鉱も）は動かない
  const nodes = await page.evaluate(async () => {
    const { ChunkedWorld } = await import(new URL('src/world/chunkWorld.js', document.baseURI));
    const world = game.layout.world;
    const make = (seed, generator, drop) => {
      const extraNodes = Object.fromEntries(Object.entries(world.config.extraNodes).filter(([key]) => !drop.includes(key)));
      const made = new ChunkedWorld({ ...world.config, seed, generator, extraNodes }, world.biomes, world.hubSize);
      made.ensureNodesAround(made.hubCenter.x, made.hubCenter.z, 720);
      return { made, keys: [...made.resourceNodes.values()].filter((node) => !['lead_ore', 'zinc_ore'].includes(node.resource)).map((node) => `${node.id}:${node.resource}:${node.purity}`).sort().join() };
    };
    return [[4242, 4], [7, 4], [99, 3], [12345, 2]].map(([seed, generator]) => {
      const before = make(seed, generator, ['lead_ore', 'zinc_ore']);
      const after = make(seed, generator, []);
      const count = (resource) => after.made.extraNodes.filter((node) => node.resource === resource).length;
      return { seed, same: before.keys === after.keys, lead: count('lead_ore'), zinc: count('zinc_ore'), mountain: after.made.extraNodes.every((node) => after.made.biomes[after.made.computeCell(node.x, node.z).biome].id === 'mountains') };
    });
  });
  check('鉛鉱石と亜鉛鉱石が山岳に2か所以上あり、ほかの鉱床は前と同じ', nodes.every((row) => row.same && row.mountain && row.lead >= 2 && row.zinc >= 2), JSON.stringify(nodes));

  // 4. 前のセーブ: 弾の組立機・焙焼炉・高炉・鉱床の上の倉庫が、中身ごと残って動く
  const loaded = await page.evaluate(() => {
    game.setCreative(true, { silent: true });
    const { factory } = game;
    const saved = JSON.parse(game.saveSystem.exportText());
    const wanted = [
      ['assembler', 'ammo_lmg', { smokeless_powder: 4, iron_rod: 4 }, { item: 'ammo_lmg', amount: 20 }],
      ['assembler', 'ammo_blackpowder', { black_powder: 2, iron_rod: 2 }],
      ['roaster', 'nickel_oxide', { nickel_ore: 4 }],
      ['blast_furnace', 'nickel_ingot', { nickel_oxide: 4, petroleum_coke: 2 }],
      ['blast_furnace', 'nickel_ingot_coal', { nickel_oxide: 4, coal: 4 }],
    ];
    const { x: px, z: pz } = game.player.position;
    const spots = [];
    for (let r = 4; r < 90 && spots.length < wanted.length; r += 1) {
      for (let a = 0; a < 16 && spots.length < wanted.length; a += 1) {
        const x = Math.round(px + Math.cos((a * Math.PI) / 8) * r);
        const z = Math.round(pz + Math.sin((a * Math.PI) / 8) * r);
        const y = factory.terrain.level(x, z);
        if (spots.some((spot) => Math.hypot(spot.x - x, spot.z - z) < 7)) continue;
        if (factory.checkPlacement(wanted[spots.length][0], x, z, 0, { y, ignoreCost: true, restoring: true }).ok) spots.push({ x, y, z });
      }
    }
    if (spots.length < wanted.length) return { error: '置く場所がない' };
    wanted.forEach(([typeId, recipeId, inputs, output = null], index) => saved.factory.buildings.push({ id: `b91${index}`, typeId, recipeId, inputs, output, rotation: 0, progress: 0, clockSpeed: 1, ...spots[index] }));
    const node = game.layout.world.extraNodes.find((entry) => entry.resource === 'lead_ore');
    saved.factory.buildings.push({ id: 'b919', typeId: 'storage_small', x: node.x, y: node.y, z: node.z, rotation: 0, storage: { iron_plate: 5, nickel_oxide: 3 } });
    saved.factory.unlocked.push('roaster', 'blast_furnace');
    const load = (value) => { const text = JSON.stringify(value); game.saveSystem.applyChecked(game.saveSystem.parse(text), text, true); };
    load(saved);
    load(JSON.parse(game.saveSystem.exportText())); // 保存して読み直しても同じ
    const powered = factory.needsPowerAndOff;
    factory.needsPowerAndOff = () => false;
    const rows = wanted.map(([typeId], index) => {
      const building = factory.buildings.get(`b91${index}`);
      if (!building) return null;
      for (let tick = 0; tick < 4 * factory.tps * 2 + 6; tick += 1) factory.tickProcessor(building, game.data.buildings.get(typeId));
      return `${building.recipeId}:${building.output?.item}*${building.output?.amount}:${factory.canRemove(building)}:${game.data.recipesForBuilding(typeId, building.recipeId).some((recipe) => recipe.id === building.recipeId)}`;
    });
    factory.needsPowerAndOff = powered;
    // 止まった弾の組立機: 画面が開き、レシピを選ぶと中身が持ち物へ戻る
    const stopped = factory.buildings.get('b910');
    game.panels.openBuilding?.(stopped);
    const kept = { ...stopped.inputs };
    const count = (item) => game.inventory.count(item);
    const before = [count('smokeless_powder'), count('iron_rod'), count('ammo_lmg')];
    const changed = factory.setRecipe(stopped, 'reinforced_iron_plate').ok;
    const back = [count('smokeless_powder'), count('iron_rod'), count('ammo_lmg')].map((amount, index) => amount - before[index]);
    return { rows, kept, changed, back, chest: factory.buildings.get('b919')?.storage, node: factory.resourceNodes.has(node.id) };
  });
  const want = [':ammo_lmg*20', 'ammo_blackpowder:ammo_blackpowder*16', 'nickel_oxide:nickel_oxide*4', 'nickel_ingot_blast:nickel_ingot*4', 'nickel_ingot_coal:nickel_ingot*4'];
  check('前のセーブの焙焼炉・高炉・黒色火薬弾の組立機は動き続け、無煙火薬の弾の組立機は止まる', want.every((row, index) => loaded.rows?.[index] === `${row}:true:${index > 0}`), JSON.stringify(loaded.rows ?? loaded));
  check('止まった組立機の材料と弾が残り、レシピを選ぶと持ち物へ戻る', loaded.changed && loaded.back?.join() === '4,4,20', JSON.stringify([loaded.kept, loaded.back]));
  check('新しい鉱床の上に建っていた倉庫が、酸化ニッケルごと残る', loaded.chest?.nickel_oxide === 3 && loaded.chest.iron_plate === 5 && !loaded.node, JSON.stringify(loaded.chest));

  check('エラーなし', errors.length === 0, errors.slice(0, 3).join(' / '));
  await browser.close();
  process.exit(failed ? 1 : 0);
})();
