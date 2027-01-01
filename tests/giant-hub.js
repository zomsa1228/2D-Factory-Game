// 巨大Hub（2.55.0、仕様 #760）の確認。使い方: python3 -m http.server 8765 を起動してから node tests/giant-hub.js
// Playwright が必要です（npm i playwright）。1つでも失敗したら終了コード 1
const { chromium } = require('playwright');
const BASE = process.env.BASE_URL || 'http://localhost:8765/';

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  let fails = 0;
  const check = (name, ok, extra = '') => { console.log(`${ok ? 'OK  ' : 'FAIL'} ${name} ${ok ? '' : JSON.stringify(extra)}`); if (!ok) fails += 1; };
  const errors = [];
  const open = async (generator = null) => {
    const page = await (await browser.newContext({ viewport: { width: 640, height: 400 }, serviceWorkers: 'block' })).newPage();
    page.on('pageerror', (error) => errors.push(error.message));
    await page.route('https://fonts.**', (route) => route.abort());
    if (generator) await page.route('**/worldSession.js', async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, body: (await response.text()).replace(/settings\.generator \?\? \d+/, `settings.generator ?? ${generator}`) });
    });
    await page.goto(`${BASE}index.html?title=0&seed=12345`);
    await page.waitForFunction(() => window.game?.hud && window.game.player && window.game.bgm, null, { timeout: 90000 });
    return page;
  };

  /* ---------- 設置・施設が増える・撤去・建て直し ---------- */
  const page = await open();
  let r = await page.evaluate(() => {
    const { game } = window;
    const { factory, layout } = game;
    const x = layout.hub.x - 11;
    const z = layout.hub.z - 8;
    const before = factory.checkPlacement('hub_giant', x, z, 0, { ignoreCost: true });
    factory.remove(game.escapePod.id, { force: true });
    const parts = game.inventory.count('hub_parts');
    const rotated = factory.place('hub_giant', x, z, 1);
    const far = factory.checkPlacement('hub_giant', x + 40, z, 0, { ignoreCost: true });
    return { before: before.reason, bad: before.bad.length, parts, ok: rotated.ok, rotation: rotated.building?.rotation, used: game.inventory.count('hub_parts'), far: far.ok, second: factory.checkPlacement('hub_giant', x, z + 30, 0, { ignoreCost: true }).ok };
  });
  check('脱出ポッドが残っていると建てられず、赤いマスが出る', r.before === '赤い所の設備をどかしてください' && r.bad > 0, r);
  check('Hubの部品一式で建つ・向きは固定', r.parts === 1 && r.ok && r.rotation === 0 && r.used === 0, r);
  check('2つ目は建てられない', !r.far && !r.second, r);

  r = await page.evaluate(() => {
    const { game } = window;
    const { hub, factory } = game;
    const { parts } = factory.giantHub;
    const list = [];
    const has = () => ['craft', 'storage', 'delivery', 'notice', 'burner', 'bed', 'terminal', 'equipment', 'dummy', 'gunsmith', 'shop', 'ammo', 'challenge', 'target_7'].filter((key) => parts.has(key)).join();
    list.push(has());
    const tabs = [game.panels.hubTabs().map(([id]) => id).join()];
    for (const task of [...hub.tutorial]) {
      hub.completeTask(task.id);
      game.syncGiantHub();
      list.push(has());
    }
    tabs.push(game.panels.hubTabs().map(([id]) => id).join());
    hub.completeTask('f2_gunsmith'); // ガンスミス台は産業時代の 2-7（2.61.0）
    game.syncGiantHub();
    list.push(has());
    return { list, tabs };
  });
  check('最初は4つの施設だけ', r.list[0] === 'craft,storage,delivery,notice', r);
  check('課題を終えるごとに増える', r.list[1].endsWith('burner') && !r.list[2].includes('bed') && r.list[3].endsWith('terminal') && r.list[4].endsWith('equipment') && r.list[5].endsWith('dummy') && r.list[7].endsWith('dummy,shop,ammo,challenge,target_7') && r.list[8].endsWith('gunsmith,shop,ammo,challenge,target_7'), r);
  check('まだ無い施設のタブは出ない', r.tabs[0] === 'deliver,unlocks,cloud,workbench' && r.tabs[1] === 'deliver,overview,unlocks,cloud,workbench,power,shop', r);

  r = await page.evaluate(() => {
    const { game } = window;
    const { factory, data } = game;
    const { giantHub } = factory;
    const { x, z } = giantHub.core;
    const put = (typeId, dx, dz, rotation = 0) => {
      const result = factory.place(typeId, x + dx, z + dz, rotation, null, { free: true });
      return result.ok ? result.building : null;
    };
    const chest = put('storage_small', 15, 8);
    const far = put('power_pole', 5, 19);
    const pole = put('power_pole', 9, 19);
    const wire = factory.place('power_wire', 0, 0, 0, null, { free: true, ends: [pole.id, far.id] });
    const wire2 = factory.place('power_wire', 0, 0, 0, null, { free: true, ends: [giantHub.parts.get('burner').id, pole.id] });
    const outside = put('smelter', 12, -6);
    const onFacility = factory.checkPlacement('storage_small', x + 1, z + 1, 0, { ignoreCost: true }).ok;
    chest.storage.coal = 30;
    const spots = () => [...factory.buildings.values()].filter((b) => !b.hubId && b.typeId !== 'power_wire').map((b) => `${b.typeId}:${b.x - x}:${b.z - z}:${b.rotation ?? 0}`).sort().join();
    const guests = spots();
    factory.remove(giantHub.parts.get('craft').id); // 部品を1つ壊すと、全体が壊れる
    const left = [...factory.buildings.values()];
    const box = left.find((b) => b.typeId === 'hub_chest');
    const out = { wire: wire.ok || wire.reason, wire2: wire2.ok || wire2.reason, onFacility, gone: !giantHub.core, left: left.map((b) => b.typeId), storage: { ...box?.storage }, boxInside: box ? giantHub.contains(box.x, box.z, { x, z }) : null, record: giantHub.record.length, kit: game.inventory.count('hub_parts') };
    // 素材が無いと戻らない
    out.again = factory.place('hub_giant', x, z, 0).ok;
    out.facilities = giantHub.parts.size;
    out.stay = giantHub.record.length;
    // チェストの素材を持って、Hub の画面から戻す
    for (const [item, amount] of Object.entries(box.storage)) game.inventory.add(item, amount);
    box.storage = {};
    game.panels.hubTab = 'deliver';
    game.panels.open('hub');
    out.ui = game.panels.panel.querySelector('.hub-record')?.innerText ?? '';
    [...game.panels.panel.querySelectorAll('.hub-record button')].find((b) => b.textContent === '元の場所に建てる')?.click();
    game.panels.close();
    out.restored = giantHub.record.length === 0;
    factory.remove(box.id, { force: true, into: {} });
    out.same = spots() === guests;
    out.wires = [...factory.buildings.values()].filter((b) => b.typeId === 'power_wire').length;
    out.powered = factory.power.networkAt([...factory.buildings.values()].find((b) => b.typeId === 'power_pole' && b.x === x + 5))?.buildings.map((b) => b.hubKey ?? b.typeId);
    void outside; void data;
    return out;
  });
  check('空いた床にチェスト・電柱・電線を置ける', r.wire === true && r.wire2 === true && !r.onFacility, r);
  check('部品を1つ壊すとHub全体が壊れ、外の設備は残る', r.gone && r.left.sort().join() === 'hub_chest,smelter', r.left);
  check('チェストに中身が入り、敷地の外にできる', r.storage.coal === 30 && r.boxInside === false, r);
  check('位置を記録し、Hubの部品一式が戻る', r.record === 5 && r.kit === 1, r);
  check('同じ所に建て直すと、施設はそのまま全部建つ', r.again && r.facilities === 101 && r.stay === 5, r);
  check('画面から元の場所に戻せる', r.ui.includes('あと5台') && r.restored && r.same, r);
  check('電線のつながりも戻る', r.wires === 2 && r.powered?.includes('burner'), r);

  /* ---------- 射撃場 ---------- */
  r = await page.evaluate(() => {
    const { game } = window;
    const { x, z } = game.factory.giantHub.core;
    const move = (dx, dz) => { Object.assign(game.player.position, { x: x + dx, z: z + dz }); game.updateRangeAmmo(); };
    const gun = [...game.data.items.values()].find((item) => item.equip?.magazine > 5 && item.equip.ammo);
    game.inventory.add(gun.id, 1);
    game.ammo.set(gun.id, 3);
    move(15, 4);
    const inside = game.rangeAmmo !== null && game.rangeAmmo !== undefined;
    game.spendRound(gun.id, gun.equip);
    const kept = game.ammoLeft(gun.id, gun.equip);
    game.ammo.set(gun.id, gun.equip.magazine); // 弾薬補給で満タンにした
    move(6, -4);
    const back = game.ammoLeft(gun.id, gun.equip);
    game.spendRound(gun.id, gun.equip);
    return { inside, kept, back, outside: game.ammoLeft(gun.id, gun.equip) };
  });
  check('射撃場の中では弾が減らない', r.inside && r.kept === 3, r);
  check('外へ出ると弾が元の数に戻り、外では減る', r.back === 3 && r.outside === 2, r);

  /* ---------- セーブ ---------- */
  r = await page.evaluate(async () => {
    const { game } = window;
    const list = () => [...game.factory.buildings.values()].map((b) => `${b.typeId}:${b.x}:${b.z}:${b.rotation ?? 0}:${b.hubKey ?? ''}`).sort().join();
    const before = list();
    game.factory.giantHub.record = [{ typeId: 'storage_small', x: 15, y: 0, z: 8, rotation: 0 }];
    await game.saveSystem.loadFromText(JSON.stringify(game.saveSystem.serialize()));
    return { same: list() === before, record: window.game.factory.giantHub.record.length, core: Boolean(window.game.factory.giantHub.core), parts: window.game.factory.giantHub.parts.size };
  });
  check('セーブして読み込んでも同じ', r.same && r.record === 1 && r.core && r.parts === 101, r);

  /* ---------- 小さい Hub からの建て替え ---------- */
  const old = await open(8); // 小さい Hub があるのは前のワールドだけなので、前の地形で確かめる
  r = await old.evaluate(() => {
    const { game } = window;
    const { factory, hub, layout } = game;
    factory.remove(game.escapePod.id, { force: true });
    hub.giant = false;
    for (const task of hub.tutorial) hub.completeTask(task.id);
    factory.place('hub', layout.hub.x, layout.hub.z, 0, null, { free: true });
    game.checkHubComplex();
    const complex = factory.buildings.size;
    const smelter = factory.place('smelter', layout.hub.x + 12, layout.hub.z - 5, 0, null, { free: true }).building;
    game.panels.hubTab = 'deliver';
    game.panels.open('hub');
    [...game.panels.panel.querySelectorAll('.hub-record button')][0].click();
    const { hubUpgrade } = game;
    const out = { complex, active: hubUpgrade.active, blockers: hubUpgrade.site.blockers.map((id) => factory.buildings.get(id).typeId), disabled: hubUpgrade.buildButton.disabled, still: game.hubBuilding.typeId };
    factory.remove(smelter.id, { force: true, into: {} });
    hubUpgrade.refresh();
    out.ready = !hubUpgrade.buildButton.disabled;
    const kit = game.inventory.count('hub_parts');
    hubUpgrade.buildButton.click();
    out.type = game.hubBuilding.typeId;
    out.others = [...factory.buildings.values()].filter((b) => !b.hubId).map((b) => b.typeId);
    out.parts = factory.giantHub.parts.size;
    out.kit = game.inventory.count('hub_parts') - kit;
    return out;
  });
  check('重なる設備だけが赤く残り、どかすまで今のHubのまま', r.complex > 40 && r.active && r.blockers.join() === 'smelter' && r.disabled && r.still === 'hub', r);
  check('どかすと建て替えられ、前の複合施設は片付く', r.ready && r.type === 'hub_giant' && r.others.join() === 'hub_giant' && r.parts === 100 && r.kit === 0, r);

  check('ページの例外が出ていない', errors.length === 0, errors);
  await browser.close();
  console.log(fails ? `${fails}件 失敗` : '全部成功');
  process.exit(fails ? 1 : 0);
})();
