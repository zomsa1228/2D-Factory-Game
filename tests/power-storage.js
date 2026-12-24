/**
 * power-storage.js — 2.54.0 の蓄電所 Mk.1 の確認。
 * 使い方: リポジトリをルートに http サーバーを立て、`node tests/power-storage.js http://localhost:8000/`
 */
const { chromium } = require('playwright');

const URL = process.argv[2] ?? 'http://localhost:8000/';
let failed = 0;
const check = (name, ok, detail = '') => {
  if (!ok) failed += 1;
  console.log(`${ok ? 'OK' : 'NG'} ${name}${ok ? '' : ` — ${JSON.stringify(detail)}`}`);
};

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`${URL}?seed=4242&title=0`);
  await page.waitForFunction(() => window.game?.farm, null, { timeout: 90000 });
  await page.waitForTimeout(1000);

  // 1. 解放の時期: チュートリアルを終えても建てられず、4-2 を終えると建てられる
  const unlock = await page.evaluate(() => {
    const { hub, factory, data } = game;
    const saved = JSON.parse(game.saveSystem.exportText());
    hub.skipTutorial();
    const afterTutorial = factory.isUnlocked('battery');
    hub.completeTask('pg_cylinder');
    return { afterTutorial, afterGas: factory.isUnlocked('battery'), isNew: factory.newUnlocks.has('battery'), name: data.buildings.get('battery').name, saved: Boolean(saved) };
  });
  check('チュートリアルの後はまだ建てられない', !unlock.afterTutorial, unlock);
  check('4-2 を終えると、新しく建てられる', unlock.afterGas && unlock.isNew && unlock.name === '蓄電所 Mk.1', unlock);

  // 2. 新しく建てて撤去: 新しい材料を使い、同じ材料が返る
  const fresh = await page.evaluate(() => {
    const { factory, inventory, player } = game;
    const count = () => ['nimh_battery', 'steel_beam', 'iron_plate', 'iron_rod'].map((item) => inventory.count(item));
    let spot = null;
    for (let r = 4; r < 60 && !spot; r += 1) for (let a = 0; a < 16 && !spot; a += 1) {
      const x = Math.round(player.position.x + Math.cos((a * Math.PI) / 8) * r);
      const z = Math.round(player.position.z + Math.sin((a * Math.PI) / 8) * r);
      const y = factory.terrain.level(x, z);
      if (factory.checkPlacement('battery', x, z, 0, { y, ignoreCost: true }).ok) spot = { x, y, z };
    }
    const poor = factory.place('battery', spot.x, spot.z, 0, null, { y: spot.y });
    inventory.add('nimh_battery', 10);
    inventory.add('steel_beam', 10);
    const before = count();
    const placed = factory.place('battery', spot.x, spot.z, 0, null, { y: spot.y });
    const built = count();
    const id = [...factory.buildings.values()].find((entry) => entry.typeId === 'battery')?.id;
    const text = game.saveSystem.exportText();
    factory.remove(id);
    return { spot, poor: poor.ok, placed: placed.ok, before, built, after: count(), text };
  });
  check('材料がないと建てられない', fresh.poor === false, fresh.poor);
  check('ニッケル水素電池10と鋼梁10で建つ', fresh.placed && fresh.before[0] - fresh.built[0] === 10 && fresh.before[1] - fresh.built[1] === 10, fresh.built);
  check('撤去すると同じ材料が返る', String(fresh.after) === String(fresh.before), fresh.after);

  // 3. セーブ: 前に建てた分は残り、撤去すると鉄が返る。保存し直しても変わらない
  const old = await page.evaluate(({ text }) => {
    const items = ['nimh_battery', 'steel_beam', 'iron_plate', 'iron_rod'];
    const load = (saved) => {
      const json = JSON.stringify(saved);
      game.saveSystem.applyChecked(game.saveSystem.parse(json), json, true);
      return [...game.factory.buildings.values()].find((entry) => entry.typeId === 'battery');
    };
    const refund = (building) => {
      const before = items.map((item) => game.inventory.count(item));
      game.factory.remove(building.id);
      return items.map((item, index) => game.inventory.count(item) - before[index]);
    };
    const kept = refund(load(JSON.parse(text)));
    // 2.51 までのセーブ: 解放済み・4-2 は未完了・記録（costVersion）なし・電気が貯まっている
    const saved = JSON.parse(text);
    saved.hub.history = saved.hub.history.filter((id) => id !== 'pg_cylinder');
    const row = saved.factory.buildings.find((entry) => entry.typeId === 'battery');
    delete row.costVersion;
    row.charge = 36000;
    const first = load(saved);
    const charge = first?.charge;
    const unlocked = game.factory.isUnlocked('battery');
    const again = load(JSON.parse(game.saveSystem.exportText()));
    const back = refund(again);
    // 2.7 までのセーブ（version 2）: 蓄電所が解放済みでも 4-2 は終わった扱いにならない
    const v2 = JSON.parse(text);
    v2.hub = { ...v2.hub, version: 2, history: ['phase0_6', 'step_1_1'], started: [] };
    v2.factory.unlocked = ['battery'];
    const step = game.hub.taskById('pg_cylinder');
    const unlocks = step.unlocks;
    step.unlocks = ['battery']; // 報酬が蓄電所だけになっても
    load(v2);
    const falseDone = game.hub.isDone('pg_cylinder');
    step.unlocks = unlocks;
    return { kept, charge, unlocked, back, falseDone };
  }, fresh);
  check('新しい材料で建てた分は、読み込み後も新しい材料が返る', String(old.kept) === '10,10,0,0', old.kept);
  check('前のセーブの蓄電所と電気が残る', old.charge === 36000, old.charge);
  check('前のセーブで解放済みなら、そのまま建てられる', old.unlocked);
  check('前の材料で建てた分は、保存し直しても鉄板20とロッド10が返る', String(old.back) === '0,0,20,10', old.back);
  check('2.7 までのセーブで、4-2 が勝手に完了しない', !old.falseDone);
  check('エラーなし', errors.length === 0, errors);
  await browser.close();
  console.log(failed ? `${failed} 件失敗` : 'すべて成功');
  process.exit(failed ? 1 : 0);
})();
