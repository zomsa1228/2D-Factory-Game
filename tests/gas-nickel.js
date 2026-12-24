/**
 * gas-nickel.js — 2.43.0 の気体とニッケルの確認。
 * 使い方: リポジトリをルートに http サーバーを立て、`node tests/gas-nickel.js http://localhost:8000/`
 */
const { chromium } = require('playwright');

const URL = process.argv[2] ?? 'http://localhost:8000/';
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
  await page.goto(`${URL}?seed=4242&title=0`);
  await page.waitForFunction(() => window.game?.farm, null, { timeout: 90000 });
  await page.waitForTimeout(1000);

  // 1. データのつじつま
  const data = await page.evaluate(() => {
    const { recipes, buildings, items } = game.data;
    const bad = [];
    for (const recipe of recipes.values()) {
      const def = buildings.get(recipe.building);
      if (!def?.ports || recipe.legacy) continue;
      const fluid = (entry) => items.get(entry.item)?.category === 'fluid';
      for (const [list, io] of [[recipe.inputs, 'in'], [recipe.outputs, 'out']]) {
        for (const [kind, count] of [['fluid', list.filter(fluid).length], ['item', list.filter((entry) => !fluid(entry)).length]]) {
          if (count > def.ports.filter((port) => port.kind === kind && port.io === io).length) bad.push(`${recipe.id}:${io}:${kind}`);
        }
        for (const entry of list) if (fluid(entry) && entry.amount > (def.fluidCapacity ?? 50)) bad.push(`${recipe.id}:${entry.item} が置き場より多い`);
      }
    }
    return { bad, menu: game.buildMode.buildableTypes().some((def) => ['synthesizer', 'roaster', 'blast_furnace'].includes(def.id)) };
  });
  check('材料と完成品の数が、設備の出入口と置き場に収まる', data.bad.length === 0, data.bad.join(', '));
  check('合成機・焙焼炉・高炉は建築メニューに出ない', !data.menu);

  // 2. 新しいレシピが1台ずつ動く（電気と材料はその場で与える）
  const made = await page.evaluate(() => {
    game.setCreative(true, { silent: true });
    const { factory, data } = game;
    const ids = ['ammonia', 'split_water', 'split_air_co2', 'split_ammonia', 'split_ammonia_pure', 'ozone', 'nickel_ingot', 'pure_nickel', 'refine_coke',
      'urea_fertilizer', 'urea_fertilizer_yield', 'semiconductor_ozone', 'fuel_cell', 'nimh_battery', 'nimh_battery_pure', 'pack_ozone', 'pack_carbon_monoxide', 'unpack_carbon_dioxide'];
    const result = {};
    for (const id of ids) {
      const recipe = data.recipes.get(id);
      const def = data.buildings.get(recipe.building);
      const building = { id: 'test', typeId: def.id, recipeId: id, progress: 0, clockSpeed: 1, inputs: Object.fromEntries(recipe.inputs.map((entry) => [entry.item, entry.amount])) };
      const powered = factory.needsPowerAndOff;
      factory.needsPowerAndOff = () => false;
      for (let tick = 0; tick < recipe.seconds * factory.tps + 2; tick += 1) factory.tickProcessor(building, def);
      factory.needsPowerAndOff = powered;
      const out = [building.output, building.fluidOut, building.fluidOut2].filter(Boolean).map((entry) => `${entry.item}*${entry.amount}`).sort().join('+');
      const want = recipe.outputs.map((entry) => `${entry.item}*${entry.amount}`).sort().join('+');
      result[id] = out === want ? true : `${out} / ${want}`;
    }
    return result;
  });
  const wrong = Object.entries(made).filter(([, ok]) => ok !== true);
  check(`新しいレシピ ${Object.keys(made).length} 種類が完成品を出す`, wrong.length === 0, JSON.stringify(wrong));

  // 3. 鉱床: 後から足しても、ほかの鉱床は動かない
  const nodes = await page.evaluate(async () => {
    const { ChunkedWorld } = await import(new URL('src/world/chunkWorld.js', document.baseURI));
    const world = game.layout.world;
    const list = (extra, seed, generator) => {
      const config = { ...world.config, seed, generator };
      if (!extra) delete config.extraNodes;
      const made2 = new ChunkedWorld(config, world.biomes, world.hubSize);
      made2.ensureNodesAround(made2.hubCenter.x, made2.hubCenter.z, 720);
      return { all: [...made2.resourceNodes.values()], extra: made2.extraNodes, mountain: made2.extraNodes.every((node) => made2.biomes[made2.computeCell(node.x, node.z).biome].id === 'mountains') };
    };
    const rows = [];
    for (const [seed, generator] of [[4242, 4], [7, 4], [99, 3], [12345, 2]]) {
      const before = list(false, seed, generator).all.map((node) => `${node.id}:${node.resource}:${node.purity}`).sort().join();
      const after = list(true, seed, generator);
      rows.push({ seed, generator, same: before === after.all.filter((node) => !node.extra).map((node) => `${node.id}:${node.resource}:${node.purity}`).sort().join(), count: after.extra.length, mountain: after.mountain });
    }
    return rows;
  });
  check('硫化ニッケル鉱が山岳に2か所以上あり、ほかの鉱床は前と同じ', nodes.every((row) => row.same && row.mountain && row.count >= 2), JSON.stringify(nodes));

  // 4. 前のセーブ: 合成機・石油コークス・鉱床の上に建っていた設備
  const save = await page.evaluate(() => {
    const { factory } = game;
    const node = game.layout.world.extraNodes[0];
    const saved = JSON.parse(game.saveSystem.exportText());
    delete saved.gasVersion;
    // 平らな場所を探して置く
    const spots = [];
    const { x: px, z: pz } = game.player.position;
    for (let r = 4; r < 60 && spots.length < 2; r += 1) {
      for (let a = 0; a < 16 && spots.length < 2; a += 1) {
        const x = Math.round(px + Math.cos((a * Math.PI) / 8) * r);
        const z = Math.round(pz + Math.sin((a * Math.PI) / 8) * r);
        const y = factory.terrain.level(x, z);
        const type = spots.length ? 'refinery' : 'synthesizer';
        if (spots.some((spot) => Math.hypot(spot.x - x, spot.z - z) < 8)) continue;
        if (factory.checkPlacement(type, x, z, 0, { y, ignoreCost: true, restoring: true }).ok) spots.push({ x, y, z, type });
      }
    }
    const [synth, coke] = spots;
    const common = { rotation: 0, progress: 0, clockSpeed: 1 };
    saved.factory.buildings.push(
      { ...common, id: 'b9001', typeId: 'synthesizer', x: synth.x, y: synth.y, z: synth.z, recipeId: 'ammonia', inputs: { nitrogen: 20, hydrogen: 40 }, fluidOut: { item: 'ammonia', amount: 7 } },
      { ...common, id: 'b9002', typeId: 'refinery', x: coke.x, y: coke.y, z: coke.z, recipeId: 'refine_coke', inputs: { heavy_oil_residue: 50 } },
      { ...common, id: 'b9003', typeId: 'storage_small', x: node.x, y: node.y, z: node.z, storage: { iron_plate: 5 } },
    );
    return { text: JSON.stringify(saved), nodeId: node.id };
  });
  const loaded = await page.evaluate(({ text, nodeId }) => {
    game.saveSystem.applyChecked(game.saveSystem.parse(text), text, true);
    const { factory, data } = game;
    const synth = factory.buildings.get('b9001');
    const coke = factory.buildings.get('b9002');
    const chest = factory.buildings.get('b9003');
    const run = (building, ticks) => {
      const powered = factory.needsPowerAndOff;
      factory.needsPowerAndOff = () => false;
      for (let tick = 0; tick < ticks; tick += 1) factory.tickProcessor(building, data.buildings.get(building.typeId));
      factory.needsPowerAndOff = powered;
    };
    if (synth) run(synth, 130);
    // 一酸化炭素の置き場（50）を超える回数まで、石油コークスを取り出しながら動かす
    let taken = 0;
    for (let i = 0; coke && i < 16; i += 1) {
      coke.inputs.heavy_oil_residue = 50;
      run(coke, 60 * 6 + 2);
      taken += coke.output?.amount ?? 0;
      coke.output = null;
    }
    const again = JSON.parse(game.saveSystem.exportText());
    const row = again.factory.buildings.find((entry) => entry.id === 'b9002');
    return {
      synth: synth && { recipe: synth.recipeId, out: synth.fluidOut?.amount, removable: factory.canRemove(synth) },
      coke: coke && { out: taken, gas: coke.fluidOut ?? null, saved: row?.ventGas },
      chest: chest?.storage?.iron_plate,
      node: factory.resourceNodes.has(nodeId),
      version: again.gasVersion,
    };
  }, save);
  check('前のセーブの合成機が、中身ごと残って動き、撤去もできる', loaded.synth?.recipe === 'ammonia_synthesizer' && loaded.synth.out >= 11 && loaded.synth.removable, JSON.stringify(loaded.synth));
  check('前のセーブの石油コークス作りが、一酸化炭素で詰まらない', loaded.coke?.out >= 180 && !loaded.coke.gas && loaded.coke.saved === true && loaded.version === 2, JSON.stringify(loaded.coke));
  check('新しい鉱床の上に建っていた設備が、中身ごと残る', loaded.chest === 5 && !loaded.node, JSON.stringify({ chest: loaded.chest, node: loaded.node }));

  check('エラーなし', errors.length === 0, errors.slice(0, 3).join(' / '));
  await browser.close();
  process.exit(failed ? 1 : 0);
})();
