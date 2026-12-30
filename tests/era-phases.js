/**
 * era-phases.js — 時代ごとのフェーズ（2.61.0、仕様 #781 #782）の確認。
 * 使い方: リポジトリをルートに http サーバーを立て、`node tests/era-phases.js http://localhost:8000/`
 */
const { chromium } = require('playwright');

const URL = process.argv[2] ?? 'http://localhost:8000/';
let failed = 0;
const check = (name, ok, detail = '') => {
  if (!ok) failed += 1;
  console.log(`${ok ? 'OK' : 'NG'} ${name}${ok ? '' : ` — ${JSON.stringify(detail)}`}`);
};
const ready = (page) => page.waitForFunction(() => window.game?.farm && window.game.hud, null, { timeout: 90000 });
const OLD_SAVE = JSON.stringify({ format: 'factory-prototype-world', version: 1, savedAt: '2026-12-24T00:00:00.000Z', world: { seed: 1, size: 'huge' }, hub: { version: 3, history: ['phase0_6'] } });

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] });
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, serviceWorkers: 'block' });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));

  // 1. 前の版のセーブ: 続きから始められず、理由が出る。データは消えない
  await page.addInitScript((text) => { if (!localStorage.getItem('factory-proto-world')) localStorage.setItem('factory-proto-world', text); }, OLD_SAVE);
  await page.goto(URL);
  await page.locator('.title-menu__item', { hasText: 'ロード' }).click();
  const main = page.locator('.title-load__item--main');
  await main.waitFor();
  check('前の版のセーブの続きは押せず、理由が出る', (await main.isDisabled()) && (await main.innerText()).includes('引き継げません'), await main.innerText());
  await page.locator('.title-load__paste').fill(OLD_SAVE);
  await page.getByText('貼り付けから読み込む').click();
  check('前の版のセーブを貼り付けても始まらず、理由が出る', (await page.locator('.title-newgame__note--warn').innerText()).includes('引き継げません'));

  await page.goto(`${URL}?seed=4242&title=0`);
  await ready(page);
  await page.waitForTimeout(1000);
  const old = await page.evaluate((text) => {
    let message = null;
    try { game.saveSystem.loadFromText(text); } catch (error) { message = error.message; }
    game.saveSystem.saveToBrowser();
    return { message, kept: localStorage.getItem('factory-proto-world') === text, wrote: Boolean(localStorage.getItem('factory-proto-world-2')) };
  }, OLD_SAVE);
  check('ゲームの中でも前の版のセーブは読めない', old.message?.includes('引き継げません'), old);
  check('新しいセーブを書いても、前の版のセーブは残る', old.kept && old.wrote, old);

  // 2. 全50段階を順番に進める
  const run = await page.evaluate(() => {
    const { hub, factory, data } = game;
    const log = { order: [], early: [], locked: [], missing: [], text: [] };
    for (const phase of hub.phases) for (const step of phase.steps) for (const id of [...step.unlocks]) if (!data.buildings.has(id)) log.missing.push(id);
    log.text.push(hub.progressSummary().text);
    for (const task of hub.tutorial) hub.completeTask(task.id);
    log.gunsmithEarly = factory.unlocked.has('gun_workbench');
    log.guns = factory.giantHub.isDone('f2_gunsmith');
    hub.phases.forEach((phase, index) => {
      const open = hub.phases.filter((entry) => hub.phaseOpen(entry)).length;
      if (open !== index + 1) log.early.push([phase.id, open]);
      log.text.push(hub.progressSummary().text);
      const left = [...phase.steps];
      while (left.length) {
        const at = left.findIndex((step) => hub.canSelect(step));
        if (at < 0) { log.locked.push(left.map((step) => step.id)); break; }
        const [step] = left.splice(at, 1);
        hub.select(step.id);
        for (const need of step.requirements) hub.setDelivered(need.item, need.amount);
        hub.pressLaunch();
        for (let i = 0; i < 20000 && !hub.isDone(step.id); i += 1) hub.tick();
        if (!hub.isDone(step.id)) log.locked.push(step.id);
        log.order.push(step.stage);
        if (step.id === 'f8_final') log.clearedAtFinal = hub.cleared;
      }
    });
    log.text.push(hub.progressSummary().text);
    log.total = hub.tasks.length;
    log.allDone = hub.allDone;
    log.cloud = factory.features.has('cloud_storage');
    log.unlock = hub.unlockProgress();
    // 作れない設備が残っていないか（最初から使える・ほかの設備と一緒に解放・建築メニューに出ない物は除く）
    log.never = [...data.buildings.values()].filter((def) => !def.legacy && def.buildable !== false && !def.hubPart && !factory.unlocked.has(def.id) && !(def.unlockedWith && factory.unlocked.has(def.unlockedWith))).map((def) => def.id);
    return log;
  });
  check('全部で50段階', run.total === 50, run.total);
  check('時代は1つずつ開き、農業時代を終えるまで産業時代は開かない', !run.early.length, run.early);
  check('どの課題も順番に選んで終えられる', !run.locked.length && run.order.length === 43 && run.allDone, run);
  check('解放する設備がすべてある', !run.missing.length, run.missing);
  check('ガンスミス台は黎明時代では解放されない', !run.gunsmithEarly && !run.guns, run);
  check('8-8 でクリア扱いになる', run.clearedAtFinal === true, run.clearedAtFinal);
  check('9-1 でクラウド倉庫がどこからでも使える', run.cloud);
  check('解放が100%になり、解放されない設備が無い', run.unlock.percent === 100 && !run.never.length, [run.unlock.percent, run.never]);
  check('進み具合に時代の名前が出る', run.text[1] === 'フェーズ1「農業時代」 0/5' && run.text.at(-2) === 'フェーズ9「通信時代」 0/3', run.text);

  // 3. 保存して読み直しても進みが同じ
  const again = await page.evaluate(() => {
    const before = game.hub.history.length;
    game.saveSystem.loadFromText(game.saveSystem.exportText());
    return [before, game.hub.history.length, game.hub.allDone];
  });
  check('保存して読み直しても、終えた課題が残る', again[0] === again[1] && again[2], again);

  // 4. ランダム課題は軌道エレベーターの画面に出る
  const random = await page.evaluate(() => {
    const { panels, hub } = game;
    panels.hubTab = 'deliver';
    const hubHtml = panels.renderHub().filter(Boolean).map((node) => node.outerHTML ?? '').join('');
    const { factory, player } = game;
    let tower = null;
    for (let r = 12; r < 90 && !tower; r += 3) for (let a = 0; a < 16 && !tower; a += 1) {
      const x = Math.round(player.position.x + Math.cos((a * Math.PI) / 8) * r);
      const z = Math.round(player.position.z + Math.sin((a * Math.PI) / 8) * r);
      const placed = factory.place('space_elevator', x, z, 0, null, { free: true });
      if (placed.ok) tower = placed.building;
    }
    panels.open('machine', tower.id);
    const section = panels.panel.querySelector('.random-task');
    const { item, amount, tickets } = hub.randomTask.current;
    const before = hub.tickets;
    hub.randomTask.setDelivered(amount);
    return { hub: hubHtml.includes('random-task'), elevator: Boolean(section), got: hub.tickets - before, tickets, item };
  });
  check('ランダム課題は Hub に出ず、軌道エレベーターの画面に出る', !random.hub && random.elevator, random);
  check('ランダム課題を納めるとチケットがもらえる', random.got === random.tickets, random);

  const renders = await page.evaluate(async () => {
    const { panels } = game;
    await new Promise((resolve) => setTimeout(resolve, 1500)); // 納めた直後の作り直しを待つ
    const original = panels.render;
    let count = 0;
    panels.render = function render(...args) { count += 1; return original.apply(this, args); };
    await new Promise((resolve) => setTimeout(resolve, 2000));
    panels.render = original;
    return count;
  });
  check('何も変わらない間は、エレベーターの画面を作り直し続けない', renders < 3, renders);

  // ネジの手作りは4工程・毎分120個（2.95.0）。手作りもできる製作機の品物は、製作機1台で手作りの0.75倍の速さ（2.96.1）。納品の個数を減らす前に多く納めたセーブも打ち上げられる（2.79.0）
  const tuned = await page.evaluate(() => {
    const { hub, handcraft, data, inventory } = game;
    const state = handcraft.toJSON();
    inventory.add('iron_rod', 50);
    handcraft.select('screw');
    handcraft.setHolding(true);
    const before = inventory.count('screw');
    for (let i = 0; i < 60 * data.config.simulation.ticksPerSecond; i += 1) handcraft.tick(true);
    const made = inventory.count('screw') - before;
    handcraft.loadFrom(state);
    const saved = JSON.parse(game.saveSystem.exportText());
    saved.hub.history = saved.hub.history.filter((entry) => (entry.id ?? entry) !== 'f8_motor');
    game.saveSystem.loadFromText(JSON.stringify(saved));
    hub.select('f8_motor');
    hub.setDelivered('motor', 60);
    hub.setDelivered('rotor', 200);
    hub.pressLaunch();
    for (let i = 0; i < 20000 && !hub.isDone('f8_motor'); i += 1) hub.tick();
    // 1分動かしたときの完成回数で確かめる（電気と材料はその場で与える）
    const { factory } = game;
    const def = data.buildings.get('constructor');
    const powered = factory.needsPowerAndOff;
    factory.needsPowerAndOff = () => false;
    const speeds = [...data.recipes.values()].filter((recipe) => recipe.building === 'constructor' && recipe.handcraftHammers && !recipe.legacy).map((recipe) => {
      const building = { id: 'test', typeId: def.id, recipeId: recipe.id, progress: 0, clockSpeed: 1, inputs: {} };
      let crafts = 0;
      for (let i = 0; i < 60 * factory.tps; i += 1) {
        for (const { item, amount } of recipe.inputs) building.inputs[item] = amount;
        building.output = null;
        factory.tickProcessor(building, def);
        if (building.output) crafts += 1;
      }
      return { id: recipe.id, crafts, want: (60 * 0.75) / (recipe.handcraftHammers * data.config.handcraft.secondsPerHammer) };
    });
    factory.needsPowerAndOff = powered;
    return { made, speeds, done: hub.isDone('f8_motor') };
  });
  check('ネジの手作りは4工程で毎分120個', tuned.made === 120, tuned.made);
  check('手作りもできる品物14種類は、製作機1台で手作りの0.75倍', tuned.speeds.length === 14 && tuned.speeds.every(({ crafts, want }) => Math.abs(crafts - want) <= 1), JSON.stringify(tuned.speeds));
  check('前の個数まで納めたセーブも、減らした後に打ち上げられる', tuned.done, tuned);

  // 5. 同梱のテスト用セーブ: 農業時代の終わりから産業時代へ
  await page.goto(URL);
  const saveText = await page.evaluate(() => fetch('data/test-saves/phase-unlock-test.json').then((response) => response.text()));
  await page.locator('.title-menu__item', { hasText: 'ロード' }).click();
  await page.locator('.title-load__paste').fill(saveText);
  await page.getByText('貼り付けから読み込む').click();
  await ready(page);
  await page.waitForTimeout(1500);
  const save = await page.evaluate(() => {
    const { hub } = game;
    const open = () => hub.phases.filter((phase) => hub.phaseOpen(phase)).map((phase) => phase.name);
    const first = open();
    const selected = hub.selectedId;
    hub.deliver();
    hub.pressLaunch();
    for (let i = 0; i < 20000 && !hub.isDone('f1_fertilizer'); i += 1) hub.tick();
    game.panels.open('hub');
    return { first, selected, then: open() };
  });
  check('テスト用セーブ: 1-5 を納めると産業時代が開く', String(save.first) === '農業時代' && save.selected === 'f1_fertilizer' && String(save.then) === '農業時代,産業時代', save);
  if (process.env.SHOT) { await page.waitForTimeout(800); await page.screenshot({ path: process.env.SHOT }); }
  check('エラーなし', errors.length === 0, errors);
  await browser.close();
  console.log(failed ? `${failed} 件失敗` : 'すべて成功');
  process.exit(failed ? 1 : 0);
})();
