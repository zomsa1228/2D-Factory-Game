// 剣の3連続（前へ踏み込む・壁と段の端と相手の手前で止まる）と、種まき・収穫の素手の動き（仕様 #748・#862）。
// 使い方: python3 -m http.server 8765 を起動してから node tests/hero-actions.js
// Playwright が必要です。1つでも失敗したら終了コード 1
const { chromium } = require('playwright');
const BASE = process.env.BASE_URL || 'http://localhost:8765/';

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  let fails = 0;
  const check = (name, ok, extra = '') => { console.log(`${ok ? 'OK  ' : 'FAIL'} ${name} ${JSON.stringify(extra)}`); if (!ok) fails += 1; };
  const errors = [];
  const page = await (await browser.newContext({ viewport: { width: 320, height: 320 }, serviceWorkers: 'block' })).newPage();
  page.on('pageerror', (error) => errors.push(error.message));
  await require('./no-talk')(page);
  await page.route('https://fonts.**', (route) => route.abort());
  await page.goto(`${BASE}index.html?title=0&seed=12345&creative=1&tutorial=0`);
  await page.waitForFunction(() => window.game?.hud && window.game.player && window.game.frameScheduler && window.game.playerModel?._debug?.ready, null, { timeout: 90000 });
  await page.evaluate(() => {
    const { game } = window;
    if (game.loadGuard?.config) game.loadGuard.config.sustainSeconds = 1e9;
    game.frameScheduler.stop();
    game.engine.getDeltaTime = () => 1000 / 60;
    game.scene.render = () => {};
    game.startArea = null;
    game.enemies.spawnStep = () => {};
    game.enemies.reset();
    let clock = performance.now();
    performance.now = () => clock; // 当たる瞬間も、進めたフレームの時刻で数える
    window.frames = (seconds, each) => { for (let i = 0; i < Math.round(seconds * 60); i += 1) { clock += 1000 / 60; game.frame(); each?.(i / 60); } };
    // 平らな床の上に立つ（高さ level の台。x は 0〜30、z は幅 9）
    const { spawn } = game.layout;
    window.base = { x: Math.floor(spawn.x) + 40, z: Math.floor(spawn.z) };
    const flat = { on: true, edge: Infinity, wall: Infinity };
    window.flat = flat;
    const { player } = game;
    player.surfaceAt = (x) => (x > flat.edge ? 40 : 50);
    player.walkBlockedAt = (x) => x >= flat.wall;
    player.edgeBlockedAt = null;
    player.ceilingAt = null;
    window.reset = () => { flat.edge = Infinity; flat.wall = Infinity; player.lunge = null; player.knock = null; player.loadFrom({ x: base.x + 0.5, y: 50, z: base.z + 0.5, health: 100 }); player.swimming = false; frames(1.6); };
    window.hold = (id) => { if (game.inventory.count(id) < 1) game.inventory.add(id, 1); game.hotbar.assign(0, id); game.hotbar.select(0); frames(0.1); };
    window.equip = (id) => game.data.items.get(id).equip;
    window.swing = () => game.attackAt(equip('sword'), { x: game.player.position.x + 5, z: game.player.position.z }); // +X へ
    game.combat.canHit = null;
  });

  // 開けた所での3連続
  const open = await page.evaluate(() => {
    reset(); hold('sword');
    const { player, combat } = game; const o = { clips: [], at: [], hits: [], low: 9, grip: [] };
    const real = combat.melee.bind(combat);
    let since = 0;
    combat.melee = (...a) => { o.hits.push(+since.toFixed(3)); return real(...a); };
    const nodes = game.playerModel._debug.nodes;
    const x0 = player.position.x;
    for (let k = 0; k < 4; k += 1) {
      since = 0; swing(); o.clips.push(game.playerModel.currentSlash().clip);
      frames(0.62, () => { since += 1 / 60; for (const s of ['L', 'R']) o.low = Math.min(o.low, nodes[`foot.${s}`].getAbsolutePosition().y - player.position.y); });
      o.at.push(+(player.position.x - x0).toFixed(3));
    }
    combat.melee = real;
    frames(1.5);
    o.back = game.playerModel.weaponInHand;
    return o;
  });
  check('続けて振ると、3つの振りが順に出て最初へ戻る', open.clips.join() === 'sword_1,sword_2,sword_3,sword_1', open.clips);
  check('3連続で約2.3m前へ進む', Math.abs(open.at[0] - 0.83) < 0.06 && Math.abs(open.at[1] - open.at[0]) < 0.02 && Math.abs(open.at[2] - 2.27) < 0.1, open.at);
  check('押してから当たるまでの速さは前と同じ（0.19〜0.25秒）', open.hits.length === 4 && open.hits.every((t) => t >= 0.18 && t <= 0.26), open.hits);
  check('足が床に埋まらない', open.low > 0.03, open.low);
  check('振り終わると剣は背中へ戻る', open.back === false, open.back);

  const stops = await page.evaluate(() => {
    const { player, enemies } = game; const o = {};
    const combo = () => { for (let k = 0; k < 3; k += 1) { swing(); frames(0.62); } };
    const from = () => player.position.x - base.x - 0.5;
    reset(); flat.wall = base.x + 2; combo(); o.wall = from();
    reset(); flat.edge = base.x + 1.6; combo(); o.edge = { x: from(), y: player.position.y };
    reset(); const e = enemies.spawn('wild', player.position.x + 2, player.position.z); e.y = 50;
    const tick = enemies.tick.bind(enemies); enemies.tick = () => {};
    combo(); o.enemy = { gap: e.x - player.position.x, radius: enemies.types.wild.height * 0.42, left: enemies.list.size }; enemies.tick = tick; enemies.reset();
    reset(); player.moveState = 'crouching'; player.crouchHeld = true; player.startLunge(1, 0, [[0, 0], [0.2, 1]]); player.tick(1 / 60, { x: 0, z: 0 }, false); o.crouch = { x: from(), lunge: player.lunge };
    player.moveState = 'normal'; player.crouchHeld = false;
    return o;
  });
  check('壁の手前で止まる', stops.wall > 0.9 && stops.wall < 1.5, stops.wall);
  check('段の端から落ちない', stops.edge.y === 50 && stops.edge.x < 1.11, stops.edge);
  check('相手の手前で止まり、突き抜けない', stops.enemy.left === 0 || stops.enemy.gap - stops.enemy.radius > 0.5, stops.enemy);
  check('しゃがんでいる間は踏み込まない', stops.crouch.lunge === null && Math.abs(stops.crouch.x) < 0.01, stops.crouch);

  // 種まき・収穫
  const farm = await page.evaluate(() => {
    reset(); const { player, playerModel } = game; const o = {}; const { nodes } = playerModel._debug;
    const hipY = () => nodes.hips.getAbsolutePosition().y - player.position.y;
    const done = []; game.farm.harvestPlot = () => { done.push('harvest'); return {}; };
    const target = { action: 'harvest', kind: 'farmAction', key: 'p', x: base.x, z: base.z, markerPosition: { x: player.position.x + 1, z: player.position.z } };
    hold('hoe'); frames(0.5); const stand = hipY();
    const play = (start) => { let low = 9; let seconds = 0; let hand = false; start(); frames(1.6, () => { low = Math.min(low, hipY()); if (playerModel.acting) seconds += 1 / 60; hand ||= playerModel.weaponInHand; }); return { low: +(stand - low).toFixed(3), seconds: +seconds.toFixed(2), hand, end: +(stand - hipY()).toFixed(3) }; };
    o.harvest = play(() => game.doFarmAction(target)); o.done = done.length; o.facing = Math.abs(Math.sin(player.facingAngle) + 1) < 0.01;
    // クワで振った直後でも、手からしまって摘む
    playerModel.slash(); frames(0.3); o.after = play(() => game.doFarmAction(target)).hand;
    game.seedSpot = () => ({ x: Math.floor(player.position.x) + 1, z: Math.floor(player.position.z) }); game.farm.plant = () => 1; game.farm.plotCells = (x, z) => [{ x, z }];
    o.plant = play(() => game.sowSeed('wheat_seed')); delete game.seedSpot;
    // 途中で歩き出す
    game.doFarmAction(target); frames(0.3); const { tick } = player; player.tick = (dt) => tick.call(player, dt, { x: 1, z: 0 }, false); frames(0.4); o.walk = playerModel.acting; o.moved = player.position.x - base.x - 0.5; player.tick = tick;
    // 耕すのは今までどおりクワを振る
    reset(); hold('hoe'); game.farm.till = () => {}; game.doFarmAction({ ...target, action: 'till' }); frames(0.1); o.till = playerModel.weaponInHand && !playerModel.acting;
    return o;
  });
  check('収穫: 約1.2秒かがんで摘み、クワは背中のまま、立ち姿へ戻る', farm.harvest.low > 0.08 && Math.abs(farm.harvest.seconds - 1.2) < 0.1 && !farm.harvest.hand && Math.abs(farm.harvest.end) < 0.02 && farm.done >= 1 && farm.facing, farm);
  check('クワを振った直後の収穫でも、クワを手に持たない', farm.after === false, farm.after);
  check('種まき: 約1.2秒、膝をついてまく', farm.plant.low > 0.35 && Math.abs(farm.plant.seconds - 1.2) < 0.1 && Math.abs(farm.plant.end) < 0.02, farm.plant);
  check('歩き出すと途中で終わり、すぐ歩ける', farm.walk === null && farm.moved > 0.8, [farm.walk, farm.moved]);
  check('耕すときは今までどおりクワを振る', farm.till, farm.till);

  // 一人称は今までの4つの振りのまま、前へ進まない
  const first = await page.evaluate(() => {
    reset(); hold('sword'); if (!game.fpAim.viewFirst) game.fpAim.toggleView(); frames(1);
    const x = game.player.position.x; const seen = [];
    for (let k = 0; k < 4; k += 1) { game.attackAt(equip('sword'), game.fpAim.groundAim(2.6)); seen.push(game.fpAim.lastSlash?.slash.fp); frames(0.62); }
    return { seen, moved: Math.abs(game.player.position.x - x) };
  });
  check('一人称の剣は今までの4つの振りで、前へ進まない', first.seen.join() === 'toLeft,toRight,down,thrust' && first.moved < 0.01, first);
  check('ページのエラーが無い', errors.length === 0, errors);
  await browser.close();
  console.log(fails ? `${fails} 件失敗` : 'すべて OK');
  process.exit(fails ? 1 : 0);
})();
