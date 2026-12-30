// Hub の敷地に敵と動物を入れない（2.100.0、仕様 #760・#776）の確認。使い方: python3 -m http.server 8765 を起動してから node tests/hub-mobs.js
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

  const r = await page.evaluate(() => {
    const { game } = window;
    const { factory, layout, enemies, player } = game;
    const { giantHub } = factory;
    const { animals } = game.farm;
    const out = {};
    game.loop.stop?.();
    game.engine.stopRenderLoop();
    game.story.introDone = true;
    const dt = game.tickSeconds;
    const X = layout.hub.x - 11;
    const Z = layout.hub.z - 8;
    const inside = (mob) => mob.x >= X && mob.z >= Z && mob.x < X + 28 && mob.z < Z + 22;
    const count = (list) => [...list.values()].filter(inside).length;
    const run = (seconds, each) => { for (let i = 0; i < Math.round(seconds / dt); i += 1) { game.loop.tickCount += 1; enemies.tick(dt); animals.tick(dt); each?.(); } };
    const { spawnStep } = enemies;
    enemies.spawnStep = () => {};
    enemies.reset();
    animals.reset();
    player.loadFrom({ x: X + 60, y: 0, z: Z + 60, health: 100 });

    // 建てる前から中にいた分は、建てるとすぐ外へ
    factory.remove(game.escapePod.id, { force: true });
    for (const [x, z] of [[15, 20], [25, 2], [25, 18], [5, 10], [12, 14]]) {
      enemies.spawn('wild', X + x + 0.5, Z + z + 0.5);
      animals.spawn('cow', X + x + 0.5, Z + z + 0.5);
    }
    out.before = [count(enemies.list), count(animals.list)];
    out.built = factory.place('hub_giant', X, Z, 0).ok;
    run(dt);
    out.after = [count(enemies.list), count(animals.list), enemies.list.size, animals.list.size];
    const near = (mob) => mob.x >= X + 4 && mob.x < X + 10 && Math.max(Z - mob.z, mob.z - (Z + 22)) < 4;
    out.near = [...animals.list.values(), ...enemies.list.values()].every(near);
    out.stacked = animals.list.size - new Set([...animals.list.values()].map((a) => `${Math.floor(a.x)},${Math.floor(a.z)}`)).size;

    // 出入口の前に置いて5分。1度も入らない
    for (const x of [4, 6, 8]) for (const z of [-2, 23]) for (const type of ['cow', 'sheep', 'pig', 'chicken']) animals.spawn(type, X + x + 0.5, Z + z + 0.5);
    let entered = 0;
    run(300, () => { entered += count(animals.list) + count(enemies.list); });
    out.entered = entered;

    // プレイヤーが出入口の外から押しても、中の人に寄ろうとしても入らない
    animals.reset();
    const cow = animals.spawn('cow', X + 6.5, Z - 0.6);
    player.loadFrom({ x: X + 6.5, y: cow.y, z: Z - 0.9, health: 100 });
    run(3, () => { player.position.z = Math.min(Z - 0.4, player.position.z + dt); entered += count(animals.list); });
    cow.target = { x: X + 6.5, z: Z + 5 };
    run(1);
    out.pushed = inside(cow);

    // 角で親どうしの間が敷地にかかっても、子どもは中に生まれない
    animals.reset();
    const a = animals.spawn('cow', X - 0.2, Z + 0.7);
    const b = animals.spawn('cow', X + 0.7, Z - 0.2);
    a.loveUntil = enemies.now + 30;
    b.loveUntil = enemies.now + 30;
    animals.secondStep(enemies.now);
    out.born = [animals.list.size, count(animals.list)];

    // 工場の範囲を0にしても、Hub には湧かず、入らない
    animals.reset();
    enemies.reset();
    enemies.zone.config = { radius: 0, bridge: 0 };
    enemies.zone.dirty = true;
    enemies.spawnStep = spawnStep;
    const typeAt = enemies.typeAt;
    enemies.typeAt = () => 'wild';
    player.loadFrom({ x: X + 14, y: 0, z: Z - 30, health: 100 });
    let spawned = 0;
    let spawnedInside = 0;
    for (let i = 0; i < 300; i += 1) {
      enemies.list.clear();
      enemies.spawnStep();
      spawned += enemies.list.size;
      spawnedInside += count(enemies.list);
    }
    out.spawn = [spawned, spawnedInside];
    enemies.typeAt = typeAt;
    enemies.spawnStep = () => {};
    enemies.reset();
    const foe = enemies.spawn('wild', X + 6.5, Z - 3.5);
    player.loadFrom({ x: X + 6.5, y: foe.y, z: Z + 5.5, health: 100 });
    entered = 0;
    enemies.hearSound(player.position, 60);
    run(20, () => { entered += count(enemies.list); });
    out.foe = [entered, player.health];

    // 撤去したら入れる
    factory.remove(giantHub.core.id, { force: true });
    out.free = !animals.cellBlocked(X + 6, Z - 1, X + 6, Z, foe.y);
    return out;
  });
  check('建てる前は、中に敵5体と牛5頭がいる', r.before.join() === '5,5', r);
  check('建てるとすぐ、1匹も減らずに全部外へ移る', r.built && r.after.join() === '0,0,5,5', r);
  check('移る先は出入口のすぐ外で、牛は重ならない', r.near && r.stacked === 0, r);
  check('5分たっても、1匹も中に入らない', r.entered === 0, r);
  check('押しても、中へは入らない', r.pushed === false, r);
  check('子どもは中に生まれない', r.born.join() === '3,0', r);
  check('工場の範囲を0にしても、中には湧かない', r.spawn[0] > 100 && r.spawn[1] === 0, r);
  check('工場の範囲を0にしても、敵は中に入らない', r.foe[0] === 0 && r.foe[1] === 100, r);
  check('Hubを撤去したら、跡地には入れる', r.free, r);
  check('エラーが出ない', !errors.length, errors);
  await browser.close();
  process.exit(fails ? 1 : 0);
})();
