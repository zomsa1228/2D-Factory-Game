// 数値エディタ（2.68.0、入口は 2.96.0 からニューゲーム画面だけ）の確認。使い方: python3 -m http.server 8765 を起動してから node tests/tuning-editor.js
// PART=screens（画面だけ）・PART=game（数値のゲームへの反映だけ）・PART=recipes（レシピとフェーズだけ）で分けて試せる
// Playwright が必要です（npm i playwright）。1つでも失敗したら終了コード 1
const { chromium, devices } = require('playwright');
const OUT = process.env.OUT_DIR;
const BASE = process.env.BASE_URL || 'http://localhost:8765/';
const PART = process.env.PART;
const SCREENS = [
  ['pc', { viewport: { width: 1280, height: 760 } }],
  ['phone-landscape', { ...devices['iPhone 13 landscape'], defaultBrowserType: undefined }],
  ['phone-portrait', { ...devices['iPhone 13'], defaultBrowserType: undefined }],
  ['phone-small-landscape', { ...devices['iPhone SE landscape'], defaultBrowserType: undefined }],
  ['phone-small', { ...devices['iPhone SE'], defaultBrowserType: undefined }],
];

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  let fails = 0;
  const check = (name, ok, extra = '') => { console.log(`${ok ? 'OK  ' : 'FAIL'} ${name} ${ok ? '' : extra}`); if (!ok) fails += 1; };
  const errors = [];
  // 変えた値は、作るワールドのセーブに入る。画面で変えた分は、はじめるときに渡る設定から読む
  const saved = (page) => page.evaluate(() => window.titleScreen.tuning);
  const world = async (page, tuning) => {
    await page.evaluate((settings) => sessionStorage.setItem('factory-proto-pending-world', JSON.stringify({ settings })), { size: 'giant', seed: 12345, tutorial: true, tuning });
    await page.goto(`${BASE}index.html`);
    await page.waitForFunction(() => window.game?.hud && window.game.loop?.tickCount > 2);
  };
  const field = (page, label) => page.getByLabel(label, { exact: true });

  const openNewGame = (page) => page.locator('.title-menu__item', { hasText: 'ニューゲーム' }).click();
  const entry = (page) => page.getByRole('button', { name: /^数値エディタ/ });
  const finish = async () => {
    check('エラーが出ない', errors.length === 0, errors.join('\n'));
    await browser.close();
    console.log(fails ? `${fails}件失敗` : '全部通りました');
    process.exit(fails ? 1 : 0);
  };

  for (const [name, options] of PART === 'game' || PART === 'recipes' ? [] : SCREENS) {
    const context = await browser.newContext(options);
    const page = await context.newPage();
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(`${BASE}index.html`);
    await page.locator('.title-menu__item', { hasText: 'オプション' }).click();
    await page.getByRole('tab', { name: 'Mod', exact: true }).click();
    check(`${name}: オプションの Mod には無い`, await entry(page).count() === 0);
    await page.keyboard.press('Escape');
    await page.locator('.options-tabs').waitFor({ state: 'hidden' });
    await openNewGame(page);
    await entry(page).waitFor();
    await page.waitForTimeout(400);
    const fit = await page.evaluate(() => {
      const box = document.querySelector('.title-newgame');
      const outside = [...box.querySelectorAll('button, input')].filter((node) => { const r = node.getBoundingClientRect(); return r.left < 0 || r.right > innerWidth + 1 || r.top < 0 || r.bottom > innerHeight + 1; }).map((node) => node.textContent || node.id);
      return { outside, scroll: box.scrollHeight - box.clientHeight };
    });
    check(`${name}: ニューゲーム画面に全部入る`, !fit.outside.length && fit.scroll <= 1, JSON.stringify(fit));
    if (OUT) await page.screenshot({ path: `${OUT}/${name}-newgame.png` });
    await entry(page).click();
    await page.locator('.tuning__row').first().waitFor();
    for (const tab of ['敵', '自然', '主人公', 'レシピ', 'フェーズ']) {
      await page.getByRole('tab', { name: tab, exact: true }).click();
      if (await page.locator('.tuning summary').count()) await page.locator('.tuning summary').first().click();
      const layout = await page.evaluate(() => {
        const body = document.querySelector('.tuning__body');
        const outside = [...document.querySelectorAll('.tuning .btn, .tuning__input, .tuning__select, .tuning .tab, .tuning .ui-close-x')].filter((node) => { const r = node.getBoundingClientRect(); return r.width && (r.left < 0 || r.right > innerWidth + 1); }).length;
        const clipped = [...document.querySelectorAll('.tuning__foot .btn')].some((node) => node.getBoundingClientRect().bottom > innerHeight + 1);
        return { scrollX: body.scrollWidth - body.clientWidth, outside, clipped, height: body.clientHeight };
      });
      check(`${name}: ${tab}の画面が横にはみ出さない`, layout.scrollX <= 1 && !layout.outside && !layout.clipped && layout.height > 120, JSON.stringify(layout));
      if (OUT) await page.screenshot({ path: `${OUT}/${name}-${tab}.png` });
    }
    await context.close();
  }

  if (PART === 'screens') return finish();
  const context = await browser.newContext({ viewport: { width: 1000, height: 700 } });
  const page = await context.newPage();
  page.setDefaultTimeout(40000);
  page.on('pageerror', (error) => errors.push(error.message));
  const openEditor = async () => {
    await page.goto(`${BASE}index.html`);
    await openNewGame(page);
    await entry(page).click();
    await page.locator('.tuning__row').first().waitFor();
  };
  // レシピとフェーズ（仕様 #844）
  async function recipesAndPhases() {
    const tab = (name) => page.getByRole('tab', { name, exact: true }).click();
    const open = (title) => page.locator('.tuning__entry', { has: page.locator('.tuning__name', { hasText: new RegExp(`^${title}`) }) }).locator('summary').first().click();
    const block = (name) => page.getByRole('group', { name, exact: true });
    const pickItem = (name, at, item) => block(name).getByRole('combobox').nth(at).selectOption(item);
    await openEditor();
    const check1 = await page.evaluate(async () => {
      const { fieldsByPath, stuckSteps, tuningGroups, tuningProblem, tuningSource } = await import('./src/core/tuning.js');
      const load = (path) => fetch(path).then((response) => response.json());
      const [config, biomes, recipes, items, buildings, phases, deliveries] = await Promise.all(['systems/config', 'world/biomes', 'recipes/recipes', 'items/items', 'buildings/buildings', 'phases/phases', 'hub/deliveries'].map((name) => load(`data/${name}.json`)));
      const source = tuningSource({ config, biomes, recipes, items, buildings, phases, deliveries });
      const fields = fieldsByPath(tuningGroups(source));
      return { stuck: stuckSteps(source, {}).length, bad: [...fields.values()].filter((field) => tuningProblem(fields, {}, field.path, field.standard)).map((field) => field.path) };
    });
    check('標準の値は決まりに合い、最後まで進める', check1.stuck === 0 && check1.bad.length === 0, JSON.stringify(check1));

    await tab('レシピ');
    await page.getByLabel('設備', { exact: true }).selectOption('assembler');
    await open('強化鉄板');
    await block('強化鉄板 材料').getByRole('button', { name: '材料の数を減らす' }).first().click();
    check('材料の数を変えられる', (await saved(page))['recipes.reinforced_iron_plate.inputs']?.[0].amount === 5, JSON.stringify(await saved(page)));
    check('入口の数より多い材料は足せない', await page.getByRole('button', { name: '材料を足す' }).count() === 0);
    await pickItem('強化鉄板 材料', 0, 'screw');
    check('同じ品物を2つにすると保存しない', (await saved(page))['recipes.reinforced_iron_plate.inputs'][0].item === 'iron_plate' && await block('強化鉄板 材料').locator('.tuning__error').isVisible());
    await pickItem('強化鉄板 材料', 0, 'copper_ingot');
    await block('強化鉄板 材料').getByRole('button', { name: '外す' }).nth(1).click();
    check('材料を替えて、外せる', JSON.stringify((await saved(page))['recipes.reinforced_iron_plate.inputs']) === '[{"item":"copper_ingot","amount":5}]', JSON.stringify(await saved(page)));
    await block('強化鉄板 材料').getByRole('button', { name: '材料を足す' }).click();
    check('品物を選ぶまでは保存しない', (await saved(page))['recipes.reinforced_iron_plate.inputs'].length === 1);
    await pickItem('強化鉄板 材料', 1, 'coal');
    check('材料を足せる', (await saved(page))['recipes.reinforced_iron_plate.inputs'][1]?.item === 'coal');
    await field(page, '強化鉄板 所要時間').fill('3');
    await field(page, '強化鉄板 所要時間').press('Enter');
    await page.getByLabel('設備', { exact: true }).selectOption('equipment_workshop');
    await open('短剣');
    await field(page, '短剣 手作りの時間').fill('2.2');
    await field(page, '短剣 手作りの時間').press('Enter');
    check('手作りの時間は0.5秒きざみ', !('recipes.craft_dagger.handcraftHammers' in await saved(page)));
    await field(page, '短剣 手作りの時間').fill('2.5');
    await field(page, '短剣 手作りの時間').press('Enter');
    check('装備は4種類まで材料を足せる', await block('短剣 材料').getByRole('button', { name: '材料を足す' }).count() === 1);

    await tab('フェーズ');
    await page.getByRole('combobox', { name: 'フェーズ', exact: true }).selectOption('phase_3');
    await open('3-1');
    await block('3-1 鋳造炉を手に入れる 納品物').getByRole('button', { name: '外す' }).nth(1).click();
    await field(page, '納品物の数').fill('7');
    await field(page, '納品物の数').press('Enter');
    await open('3-3');
    const move = (name) => page.getByLabel(`${name}を解放する課題`, { exact: true });
    check('標準のままなら進めなくなる注意は出ない', await page.getByText('先へ進めなくなります').count() === 0);
    await move('鋳造炉').selectOption('f3_storage');
    check('進めなくなる移し方には注意が出る', await page.getByText('先へ進めなくなります').isVisible());
    check('移した先の課題にも出る', await move('鋳造炉').count() === 2);
    await page.getByRole('button', { name: '鋳造炉を標準に戻す' }).first().click();
    check('戻すと注意が消える', await page.getByText('先へ進めなくなります').count() === 0 && !('unlocks.foundry' in await saved(page)));
    await move('大型倉庫').selectOption('f3_foundry');
    if (OUT) await page.screenshot({ path: `${OUT}/phases.png` });
    const text = await page.evaluate(() => { const box = document.querySelector('.tuning__copy'); navigator.clipboard.writeText = () => Promise.reject(new Error('test')); return box.value; });
    await page.getByRole('button', { name: '変えた値をコピーする' }).click();
    await page.locator('.tuning__copy').waitFor();
    const copied = await page.locator('.tuning__copy').inputValue();
    check('コピーに品物の名前と id が入る', !text && copied.includes('銅インゴット×5、石炭×1 [recipes.reinforced_iron_plate.inputs=copper_ingot:5,coal:1]') && copied.includes('[unlocks.storage_large=f3_foundry]'), copied);

    await world(page, await saved(page));
    const now = await page.evaluate(() => {
      const { data, hub, factory, handcraft } = game;
      const plate = data.recipes.get('reinforced_iron_plate');
      const step = (id) => hub.taskById(id);
      const result = { inputs: plate.inputs, seconds: plate.seconds, dagger: handcraft.durationOf(data.recipes.get('craft_dagger')), need: step('f3_foundry').requirements, opens: step('f3_foundry').unlocks, left: step('f3_storage').unlocks };
      hub.completeTask('f3_foundry');
      result.unlocked = factory.unlocked.has('storage_large') && factory.unlocked.has('foundry');
      // 納品の途中だった課題の納品物が変わっていたら、要らなくなった分は持ち物へ戻る
      const before = game.inventory.count('coal');
      const save = hub.toJSON();
      hub.loadFrom({ ...save, history: [...hub.tutorial.map((task) => task.id)], selectedId: 'f3_foundry', delivered: { coal: 30, reinforced_iron_plate: 9 } });
      result.back = [game.inventory.count('coal') - before, hub.delivered];
      return result;
    });
    check('レシピがゲームに入る', JSON.stringify(now.inputs) === '[{"item":"copper_ingot","amount":5},{"item":"coal","amount":1}]' && now.seconds === 3 && now.dagger === 2.5, JSON.stringify(now));
    check('フェーズがゲームに入り、移した設備が解放される', JSON.stringify(now.need) === '[{"item":"reinforced_iron_plate","amount":7}]' && now.opens.includes('storage_large') && now.left.length === 0 && now.unlocked, JSON.stringify(now));
    check('要らなくなった納品物は戻る', now.back[0] === 30 && JSON.stringify(now.back[1]) === '{"reinforced_iron_plate":7}', JSON.stringify(now.back));
    // 実際に、変えた材料で組立機が作る
    const made = await page.evaluate(() => {
      const { factory } = game;
      const building = { id: 't', typeId: 'assembler', recipeId: 'reinforced_iron_plate', inputs: { copper_ingot: 5, coal: 1 }, output: null, progress: 0, clockSpeed: 1 };
      const powered = factory.needsPowerAndOff;
      factory.needsPowerAndOff = () => false;
      for (let i = 0; i <= 3 * factory.tps; i += 1) factory.tickProcessor(building, game.data.buildings.get('assembler'));
      factory.needsPowerAndOff = powered;
      return building.output;
    });
    check('変えた材料と時間で作れる', made?.item === 'reinforced_iron_plate' && made.amount === 1, JSON.stringify(made));
    await world(page, { 'recipes.reinforced_iron_plate.inputs': [{ item: 'none', amount: 1 }], 'recipes.iron_ingot.inputs': 5, 'unlocks.foundry': 'none', 'steps.f3_foundry.requirements': null });
    check('壊れたレシピ・フェーズの値は無視する', await page.evaluate(() => game.data.recipes.get('reinforced_iron_plate').inputs.length === 2 && game.hub.taskById('f3_foundry').unlocks[0] === 'foundry'));
  }

  if (PART !== 'game') await recipesAndPhases();
  if (PART === 'recipes') return finish();
  await openEditor();
  await page.getByLabel('気づく距離を減らす', { exact: true }).click();
  check('−で1マス減って保存される', (await saved(page))['enemies.noticeRange'] === 11);
  await field(page, '気づく距離 気づく距離').fill('50');
  await field(page, '気づく距離 気づく距離').press('Enter');
  check('大小が逆になる値は保存しない', (await saved(page))['enemies.noticeRange'] === 11 && await page.locator('.tuning__error:visible').count() === 1);
  await field(page, '気づく距離 気づく距離').fill('7');
  await field(page, '気づく距離 気づく距離').press('Enter');
  await page.getByLabel('近づく速さを増やす', { exact: true }).click();
  await page.getByLabel('近づく速さを標準の 3.5 に戻す', { exact: true }).click();
  check('1つだけ標準に戻せる', !('enemies.approachSpeed' in await saved(page)));
  await page.getByRole('tab', { name: '自然' }).click();
  for (const label of ['草原 石', '草原 木', '森林 木']) {
    await field(page, label).fill('0');
    await field(page, label).press('Enter');
  }
  await page.getByRole('tab', { name: '主人公' }).click();
  await field(page, '動く速さ 歩く速さ').fill('6');
  if (OUT) {
    await field(page, '動く速さ ダッシュの速さ').click();
    await page.setViewportSize({ width: 390, height: 664 });
    await page.screenshot({ path: `${OUT}/changed.png` });
    await page.setViewportSize({ width: 1000, height: 700 });
    await field(page, '動く速さ 歩く速さ').fill('6');
  }
  await page.locator('.tuning .ui-close-x').click();
  check('打ちかけの値も、閉じると入る', (await saved(page))['player.walkSpeed'] === 6, JSON.stringify(await saved(page)));
  check('入口に変えた件数が出る', (await entry(page).textContent()).includes('5件'));

  const look = () => page.evaluate(() => {
    const { config, biomes, tuning } = game.data;
    const kinds = {};
    for (const chunk of game.layout.world?.chunks?.values?.() ?? []) for (const { kind, x, z } of chunk.decorations) {
      const key = `${game.layout.terrain.biomeAt(x, z).id}:${kind}`;
      kinds[key] = (kinds[key] ?? 0) + 1;
    }
    return { notice: game.enemies.config.noticeRange, walk: config.player.walkSpeed, plains: biomes.find(({ id }) => id === 'plains').rocks, kinds, tuning, saved: game.saveSystem.serialize().tuning };
  });
  const started = () => page.waitForFunction(() => window.game?.hud && window.game.loop?.tickCount > 2);
  // 画面の「はじめる」から始める
  await page.locator('#title-seed').fill('12345');
  await page.locator('.title-newgame__start').click();
  // 前の確認でセーブが残っていると、上書きを確かめる2回目が要る
  const again = page.locator('.title-newgame__start', { hasText: 'もう一度押すと上書き' });
  if (await again.isVisible()) await again.click();
  await started();
  const tuned = await look();
  check('敵・主人公・自然の値がゲームに入り、セーブに残る', tuned.notice === 7 && tuned.walk === 6 && tuned.plains === 0 && Object.keys(tuned.saved).length === 5, JSON.stringify(tuned));
  check('草原の石が無くなる', !tuned.kinds['plains:rock'], JSON.stringify(tuned.kinds));
  await page.evaluate(() => { game.panels.optionsTab = 'mods'; game.panels.open('options'); });
  check('ゲーム中は開けない', await entry(page).count() === 0 && await page.getByText('数値エディタ').count() === 0);
  const text = await page.evaluate(() => { game.panels.close(); game.saveSystem.saveToBrowser(); return game.saveSystem.exportText(); });
  await page.goto(`${BASE}index.html?title=0`);
  await started();
  check('続きから始めても同じ値', (await look()).notice === 7);

  // 端末で共通だったころの値: そのころのセーブだけに効き、新しいワールドには効かない
  await page.evaluate(() => localStorage.setItem('factory-proto.tuning.v1', JSON.stringify({ 'enemies.noticeRange': 8 })));
  await world(page, undefined);
  const plain = await look();
  check('新しいワールドは標準の値で始まる', plain.notice === 12 && plain.walk === 4.5 && plain.kinds['plains:rock'] > 0 && Object.keys(plain.saved).length === 0, JSON.stringify(plain));
  const load = async (save) => {
    await Promise.all([page.waitForNavigation(), page.evaluate((value) => { game.saveSystem.loadFromText(value); }, save)]);
    await started();
    return look();
  };
  const back = await load(text);
  check('同じ地形でも、値の違うセーブを読むと、そのセーブの値になる', back.notice === 7 && back.walk === 6, JSON.stringify(back));
  const old = JSON.parse(text);
  delete old.tuning;
  const kept = await load(JSON.stringify(old));
  check('前の版のセーブは、端末にあった値のまま', kept.notice === 8 && kept.walk === 4.5 && kept.saved['enemies.noticeRange'] === 8, JSON.stringify(kept));
  await Promise.all([page.waitForNavigation(), page.evaluate(() => { game.resetWorld(); })]);
  await started();
  check('ワールドを最初からにしても、値は残る', (await look()).notice === 8);

  // 小さい固定ワールドは木と石の番号が変わらない
  check('小さい固定ワールドの木と石は変わらない', await page.evaluate(async () => {
    const { loadGameData } = await import('./src/core/dataLoader.js');
    const { generateWorld } = await import('./src/world/worldGenerator.js');
    const { BuildGrid } = await import('./src/world/buildGrid.js');
    const run = async (tuning) => {
      const data = await loadGameData({ tuning });
      const size = 96;
      return JSON.stringify(generateWorld({ ...data.config.world, sizeX: size, sizeZ: size, seed: 7 }, new BuildGrid(size, size), { width: 4, depth: 4 }, data.biomes).decorations);
    };
    return (await run({ 'biomes.plains.rocks': 0, 'biomes.plains.trees': 0 })) === (await run({}));
  }));

  await openEditor();
  await page.getByLabel('気づく距離を減らす', { exact: true }).click();
  await page.getByRole('button', { name: '全部標準に戻す' }).click();
  await page.locator('.guard-dialog').getByRole('button', { name: '標準に戻す' }).click();
  check('全部標準に戻せる', Object.keys(await saved(page)).length === 0);
  await field(page, '気づく距離 気づく距離').fill('8');
  await page.keyboard.press('Escape');
  check('1回目の Esc は欄を確定する', await page.locator('.tuning').count() === 1 && (await saved(page))['enemies.noticeRange'] === 8);
  await page.keyboard.press('Escape');
  check('2回目の Esc でニューゲーム画面に戻る', await page.locator('.tuning').count() === 0 && await entry(page).isVisible());

  // 使えない値が残っていても、その値を無視して始まる
  await world(page, { 'enemies.noticeRange': 'x', 'player.walkSpeed': 9999, 'none.path': 1 });
  const broken = await look();
  check('壊れた値は無視する', broken.notice === 12 && broken.walk === 4.5, JSON.stringify(broken));
  await finish();
})();
