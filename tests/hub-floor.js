// Hubの床に置ける物（2.74.0、仕様 #831）の確認。使い方: python3 -m http.server 8765 を起動してから node tests/hub-floor.js
// Playwright が必要です（npm i playwright）。1つでも失敗したら終了コード 1
const { chromium } = require('playwright');
const BASE = process.env.BASE_URL || 'http://localhost:8765/';

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  let fails = 0;
  const check = (name, ok, extra = '') => { console.log(`${ok ? 'OK  ' : 'FAIL'} ${name} ${ok ? '' : JSON.stringify(extra)}`); if (!ok) fails += 1; };
  const errors = [];
  const page = await (await browser.newContext({ viewport: { width: 640, height: 400 }, serviceWorkers: 'block' })).newPage();
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('https://fonts.**', (route) => route.abort());
  await page.goto(`${BASE}index.html?title=0&seed=12345`);
  await page.waitForFunction(() => window.game?.hud && window.game.player && window.game.bgm, null, { timeout: 90000 });

  /* ---------- 置ける物・置けない物 ---------- */
  let r = await page.evaluate(() => {
    const { game } = window;
    const { factory, layout, hub, data } = game;
    factory.remove(game.escapePod.id, { force: true });
    factory.place('hub_giant', layout.hub.x - 11, layout.hub.z - 8, 0);
    for (const task of hub.tutorial) hub.completeTask(task.id);
    game.syncGiantHub();
    for (const def of data.buildings.values()) factory.unlocked.add(def.id);
    const { giantHub } = factory;
    const { x, z } = giantHub.core;
    const y = giantHub.core.y ?? 0;
    const reason = (typeId, dx, dz, rotation = 0, options = {}) => factory.checkPlacement(typeId, x + dx, z + dz, rotation, { ignoreCost: true, y, ...options });
    const blocked = [];
    const allowed = [];
    for (const def of data.buildings.values()) {
      if (def.buildable === false || def.kind === 'hub' || def.id === 'escape_pod' || def.kind === 'wire') continue;
      const check = reason(def.id, 13, 14, 0, def.lift ? { shape: { lift: 2 } } : {});
      (check.reason?.startsWith('Hubの床には置けません') ? blocked : allowed).push(def.id);
    }
    const line = [reason('storage_small', 13, 14).ok, reason('craft_table', 13, 14).ok, reason('bed', 13, 14).ok, reason('power_pole', 14, 15).ok, reason('wall', 13, 16).ok, reason('fence', 13, 16).ok];
    const straddle = reason('smelter', 6, -1).reason;
    const outside = factory.checkPlacement('smelter', x + 6, z - 4, 0, { ignoreCost: true, y: factory.groundTop(x + 6, z - 4) });
    const area = reason('belt_mk1', 22, 17).ok && reason('smelter', 22, 17).ok;
    const edge = reason('smelter', 18, 17).ok;
    const high = [reason('belt_mk1', 13, 14, 0, { y: y + 4 }).reason, reason('belt_mk1', 13, 14, 0, { y: y + 5 }).reason];
    return { blocked, allowed, line, straddle, outside: outside.ok || outside.reason, area, edge, high };
  });
  const expected = ['bed', 'cloud_terminal', 'craft_table', 'door', 'equipment_workshop', 'fence', 'fence_gate', 'foundation', 'foundation_2x2', 'gun_workbench', 'hub_chest', 'paint_arrow', 'paint_asphalt', 'paint_erase', 'paint_goal', 'paint_lane', 'paint_line_white', 'paint_line_yellow', 'paint_parking', 'paint_start', 'paint_stop', 'power_pole', 'ramp_corner_inner', 'ramp_corner_outer', 'ramp_foundation', 'ramp_foundation_1', 'roof', 'roof_half', 'storage_small', 'target_dummy', 'wall', 'wall_half', 'wall_low', 'wall_low_half', 'wall_thick'];
  check('置けるのは決めた一覧だけ', r.allowed.sort().join() === expected.join(), { extra: r.allowed.filter((id) => !expected.includes(id)), missing: expected.filter((id) => !r.allowed.includes(id)) });
  check('チェスト・作業台・ベッド・電柱・壁・柵は実際に置ける', r.line.every(Boolean), r.line);
  check('出入口にまたがる設備は置けず、外には置ける', r.straddle?.startsWith('Hubの床には') && r.outside === true, r);
  check('チャレンジエリアの中は置け、はみ出すと置けない', r.area && !r.edge, r);
  check('Hubの上の高い所は、床と見なさない', r.high[0]?.startsWith('Hubの床には') && !r.high[1]?.startsWith('Hubの床には'), r.high);

  /* ---------- 前のセーブの片付け ---------- */
  r = await page.evaluate(async () => {
    const { game } = window;
    const { factory } = game;
    const { giantHub } = factory;
    const { x, z } = giantHub.core;
    const y = giantHub.core.y ?? 0;
    // 前の版で置いた形にする（読み込みと同じく、置ける場所かは調べない）
    let n = 0;
    const old = (typeId, dx, dz, extra = {}) => {
      n += 1;
      const result = factory.place(typeId, x + dx, z + dz, 0, { id: `old_${n}`, typeId, x: x + dx, y, z: z + dz, rotation: 0, ...extra });
      return result.building ?? null;
    };
    const made = [
      old('storage', 13, 14, { storage: { coal: 700 } }),
      old('belt_mk1', 16, 14, { items: [{ item: 'iron_ore', progress: 0.5 }] }),
      old('smelter', 16, 16),
      old('storage_small', 13, 19, { storage: { wood: 5 } }),
      old('belt_mk1', 22, 17),
      old('farmland', 5, 1),
      old('power_pole', 15, 18),
    ];
    factory.place('power_wire', 0, 0, 0, null, { free: true, ends: [made[6].id, made[2].id] });
    const outside = factory.place('smelter', x + 6, z - 6, 0, null, { free: true, y: factory.groundTop(x + 6, z - 6) }).ok;
    giantHub.record = [
      { typeId: 'smelter', x: 13, y: 0, z: 14, rotation: 0 },
      { typeId: 'power_pole', x: 13, y: 0, z: 13, rotation: 0 },
      { typeId: 'belt_mk1', x: 23, y: 0, z: 17, rotation: 0 },
      { typeId: 'power_pole', x: 17, y: 0, z: 13, rotation: 0 },
      { typeId: 'power_wire', ends: [{ entry: 0 }, { entry: 1 }] },
      { typeId: 'power_wire', ends: [{ entry: 1 }, { entry: 3 }] },
    ];
    const text = JSON.stringify(game.saveSystem.serialize());
    const toasts = [];
    const { toast } = game.hud;
    game.hud.toast = function record(message, ...rest) { toasts.push(message); return toast.call(this, message, ...rest); };
    const load = async (saved) => { await game.saveSystem.loadFromText(saved); };
    const inside = () => [...factory.buildings.values()].filter((b) => !b.hubId && b.typeId !== 'power_wire' && giantHub.core && b.id !== giantHub.core.id && giantHub.contains(b.x, b.z)).map((b) => b.typeId).sort().join();
    await load(text);
    const chests = [...factory.buildings.values()].filter((b) => b.typeId === 'hub_chest');
    const first = { inside: inside(), chests: chests.length, storage: { ...chests[0]?.storage }, chestInside: chests[0] ? giantHub.contains(chests[0].x, chests[0].z) : null, wires: [...factory.buildings.values()].filter((b) => b.typeId === 'power_wire').length, parts: giantHub.parts.size, smelters: [...factory.buildings.values()].filter((b) => b.typeId === 'smelter').length, wood: [...factory.buildings.values()].find((b) => b.typeId === 'storage_small')?.storage.wood, record: structuredClone(giantHub.record), toast: toasts.find((t) => t.includes('片付けました')) };
    toasts.length = 0;
    await load(JSON.stringify(game.saveSystem.serialize()));
    return { made: made.map(Boolean), outside, first, again: { inside: inside(), chests: [...factory.buildings.values()].filter((b) => b.typeId === 'hub_chest').length, toast: toasts.some((t) => t.includes('片付けました')) } };
  });
  check('前のセーブの形を作れた', r.made.every(Boolean) && r.outside, r);
  check('置けない設備だけが消え、チェスト・電柱・チャレンジエリアのベルトは残る', r.first.inside === 'belt_mk1,power_pole,storage_small' && r.first.wood === 5, r.first);
  check('外の設備と、Hubの施設は残る', r.first.smelters === 1 && r.first.parts >= 100, r.first);
  check('素材と中身は、Hubの外のチェスト1つに入る', r.first.chests === 1 && r.first.chestInside === false && r.first.storage.coal === 700 && r.first.storage.iron_ore >= 1 && Object.keys(r.first.storage).length > 2, r.first);
  check('消えた設備の電線も外れる', r.first.wires === 0, r.first);
  check('片付けたことを知らせる', r.first.toast?.includes('設備4台'), r.first.toast);
  check('建て直しの記録からも外れ、電線の番号がずれない', JSON.stringify(r.first.record.map((e) => e.typeId)) === '["power_pole","belt_mk1","power_pole","power_wire"]' && JSON.stringify(r.first.record[3].ends) === '[{"entry":0},{"entry":2}]', r.first.record);
  check('もう一度読み込んでも変わらない', r.again.inside === r.first.inside && r.again.chests === 1 && !r.again.toast, r.again);

  check('ページの例外が出ていない', errors.length === 0, errors);
  await browser.close();
  process.exit(fails ? 1 : 0);
})();
