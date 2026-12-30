// 弾と矢が銃口から実際に飛び、落ち、壁で止まること（仕様 #829）。
// 使い方: python3 -m http.server 8765 を起動してから node tests/ballistics.js
// Playwright が必要です。1つでも失敗したら終了コード 1
const { chromium } = require('playwright');
const BASE = process.env.BASE_URL || 'http://localhost:8765/';

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  let fails = 0;
  const check = (name, ok, extra = '') => { console.log(`${ok ? 'OK  ' : 'FAIL'} ${name} ${JSON.stringify(extra)}`); if (!ok) fails += 1; };
  const errors = [];
  const page = await (await browser.newContext({ viewport: { width: 640, height: 360 }, serviceWorkers: 'block' })).newPage();
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('https://fonts.**', (route) => route.abort());
  await page.goto(`${BASE}index.html?title=0&seed=12345&creative=1&tutorial=0`);
  await page.waitForFunction(() => window.game?.hud && window.game.player && window.game.frameScheduler, null, { timeout: 90000 });
  await page.waitForTimeout(2000);
  await page.evaluate(() => {
    const { game } = window;
    if (game.loadGuard?.config) game.loadGuard.config.sustainSeconds = 1e9;
    game.frameScheduler.stop();
    game.engine.getDeltaTime = () => 1000 / 60;
    game.scene.render = () => {};
    window.step = (n) => { for (let i = 0; i < n; i += 1) game.frame(); };
    // 弾だけを調べる広い場所: 地面は高さ0の平ら。相手と壁は下の arena で置く
    const { factory, combat, projectiles } = game;
    const ground = { blocks: factory.blocksShot, targets: combat.targets.bind(combat), damage: combat.damage.bind(combat) };
    window.arena = (targets, block = null) => {
      combat.targets = () => targets.filter((t) => !t.dead);
      window.hits = [];
      combat.damage = (target, amount) => { window.hits.push({ id: target.id, amount, at: { ...target.center } }); return false; };
      factory.shotReach = Object.getPrototypeOf(factory).shotReach;
      factory.walls.blocksWalker = () => false;
      factory.terrain.isLoaded = () => true;
      factory.blocksShot = (x, y, z) => y < 0 || Boolean(block?.(x, y, z));
    };
    window.real = () => { delete factory.blocksShot; delete factory.terrain.isLoaded; delete factory.walls.blocksWalker; combat.targets = ground.targets; combat.damage = ground.damage; };
    // 目の高さ10、銃口は目の5cm下・0.8マス先
    window.shoot = (id, { up = 0, seen = 1e9, charge = 1, range = null, lead = null, laser = false, dt = 1 / 60, high = 10 } = {}) => {
      const equip = { ...game.data.items.get(id).equip, ...(range ? { range } : {}), ...(laser ? { laser: '#ff0000' } : {}) };
      const eye = { x: 0.5, y: high, z: 0.5 };
      projectiles.fire({ equip, eye, muzzle: { x: 0.5, y: high - 0.05, z: 1.3 }, dirs: [{ x: 0, y: Math.sin(up), z: Math.cos(up) }], seen, lead, charge });
      const shot = projectiles.list.at(-1);
      const path = [{ ...shot.at }];
      let seconds = 0;
      while (!shot.done && seconds < 20) { projectiles.update(dt); seconds += dt; path.push({ ...shot.at }); }
      projectiles.update(dt);
      projectiles.update(dt);
      const yAt = (z) => { const i = path.findIndex((p) => p.z - 0.5 >= z); if (i < 1) return null; const [a, b] = [path[i - 1], path[i]]; const t = (z + 0.5 - a.z) / (b.z - a.z); return a.y + (b.y - a.y) * t; };
      return { range: equip.range, end: path.at(-1), seconds, start: path[0], drops: Object.fromEntries([10, 20, 30, equip.range * 0.6, equip.range].map((d) => [d, yAt(d) === null ? null : 10 - yAt(d)])), left: projectiles.list.length };
    };
  });
  const run = (fn, arg) => page.evaluate(fn, arg);

  // 仕様の表: 弾ごとの、射程の端での落ち方（自動で合う距離では 0）
  const guns = await run(() => {
    arena([]);
    const best = new Map();
    for (const item of game.data.items.values()) {
      const { equip } = item;
      if (item.id.startsWith('gun_') && equip?.ammo && equip.type !== 'shotgun') best.set(`${equip.ammo}:${equip.range}`, item.id);
    }
    return [...best].map(([key, id]) => ({ key, ...shoot(id) }));
  });
  const cm = (key, d) => Math.round(d * 100);
  const table = Object.fromEntries(guns.map((g) => [g.key, { zero: cm(g.key, g.drops[g.range * 0.6]), end: cm(g.key, g.drops[g.range]) }]));
  check('自動で合う距離（射程の6割）では狙いどおり', Object.values(table).every((v) => Math.abs(v.zero) <= 1), table);
  const wanted = { 'ammo_handgun:26': 6, 'ammo_smg:24': 5, 'ammo_rifle:38': 6, 'ammo_lmg:40': 7, 'ammo_sniper:80': 14, 'ammo_blackpowder:70': 57 };
  check('射程の端で、仕様の表のとおり落ちる（銃口の高さの分 ±4cm）', Object.entries(wanted).every(([key, v]) => Math.abs(table[key]?.end - v) <= 4), wanted);
  const fallen = await run(() => ['bow'].concat([...game.data.items.values()].filter((i) => i.id.startsWith('gun_') && i.equip?.ammo).map((i) => i.id)).map((id) => ({ id, ...shoot(id, { high: 1.5 }) })));
  check('立って水平に撃つと、消えずに落ちて地面で終わる', fallen.every((g) => g.end.y < 0.2 && g.end.z > g.range * 0.9 && g.left === 0), fallen.slice(0, 3).map((g) => [g.id, g.end]));

  const bow = await run(() => ({ full: shoot('bow'), weak: shoot('bow', { charge: 0, range: 8 }) }));
  check('矢: 10マスで狙いどおり、20マスで約60cm、30マスで約1.8m落ちる', Math.abs(bow.full.drops[10]) < 0.02 && Math.abs(bow.full.drops[20] - 0.6) < 0.08 && Math.abs(bow.full.drops[30] - 1.8) < 0.12, bow.full.drops);
  check('矢: 引きが浅いと遅い', bow.weak.end.z < bow.full.end.z * 0.6, [bow.weak.end.z, bow.full.end.z]);

  const facts = await run(() => {
    const rifle = [...game.data.items.values()].find((i) => i.equip?.ammo === 'ammo_rifle' && i.equip.range === 30).id;
    const at = (z, y = 10, radius = 0.45) => ({ id: `t${z}`, center: { x: 0.5, y, z: z + 0.5 }, radius });
    const out = {};
    const hit = (name, targets, options, block, id = rifle) => { arena(targets, block); out[name] = { ...shoot(id, options), hits: window.hits.length }; };
    hit('near', [at(1.2)], { seen: 0.8 });
    hit('mid', [at(15)], { seen: 14.5 });
    hit('beyond', [at(33, 10, 0.6)], {});
    hit('beyondLow', [at(60, 7, 3)], {});
    hit('wall', [at(15)], { seen: 15 }, (x, y, z) => z > 8 && z < 8.15);
    hit('wallMuzzle', [at(15)], { seen: 0.5 }, (x, y, z) => z > 1 && z < 1.2);
    hit('small', [at(29, 10 - 0.0, 0.0)], { up: 0 });
    hit('slow', [at(15)], { seen: 14.5, dt: 0.1 });
    // 射程の端の小さい的: 真っすぐ狙うと下へ外れ、上へずらすと当たる（矢）
    hit('arrowStraight', [at(25, 10, 0.4)], {}, null, 'bow');
    hit('arrowUp', [at(25, 10, 0.4)], { up: Math.atan2(1.15, 25) }, null, 'bow');
    // レーザーは射程いっぱいまで合わせる
    hit('laser', [], { laser: true });
    // 横へ動く相手: 先読みがあれば当たり、無ければ外れる
    for (const lead of [true, false]) {
      const enemy = {};
      const moving = { id: 'm', enemy, center: { x: 0.5, y: 10, z: 10.5 }, radius: 0.4 };
      arena([moving]);
      game.combat.motion.set(enemy, { x: 0, y: 0, z: 0, vx: 4, vy: 0, vz: 0 });
      const update = game.projectiles.update;
      game.projectiles.update = function (dt) { moving.center.x += 4 * dt; update.call(this, dt); };
      out[lead ? 'lead' : 'noLead'] = { ...shoot('bow', { seen: 10, lead: lead ? moving : null }), hits: window.hits.length };
      delete game.projectiles.update;
    }
    return out;
  });
  const n = (key) => facts[key].hits;
  check('目の前の相手・15マス先の相手に当たる', n('near') === 1 && n('mid') === 1, [facts.near.end, facts.mid.end]);
  check('当たるまで時間がかかる', facts.mid.seconds > 0.05, facts.mid.seconds);
  check('射程の先の相手には当たらない', n('beyond') === 0 && n('beyondLow') === 0);
  check('壁で止まる・銃口が壁の向こうに出ていても抜けない', n('wall') === 0 && facts.wall.end.z < 8.1 && n('wallMuzzle') === 0 && facts.wallMuzzle.end.z < 1.1, [facts.wall.end, facts.wallMuzzle.end]);
  check('動きが重い（1秒10コマ）ときも当たる', n('slow') === 1);
  check('遠い相手: 矢は真っすぐだと下へ外れ、上へずらすと当たる', n('arrowStraight') === 0 && n('arrowUp') === 1);
  check('レーザー付きは射程の端でも光の所', Math.abs(facts.laser.drops[30]) < 0.01, facts.laser.drops);
  check('先読みがあれば、横へ動く相手に当たる', n('lead') === 1 && n('noLead') === 0, [facts.lead.end, facts.noLead.end]);

  // 本物の建物・壁・標的で、一人称・三人称から撃つ
  const world = await run(() => {
    real();
    const { factory, player } = game;
    const out = {};
    const spot = (() => {
      for (let r = 4; r < 60; r += 2) for (const [sx, sz] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) {
        const x = Math.floor(player.position.x) + sx * r; const z = Math.floor(player.position.z) + sz * r;
        let ok = true;
        for (let i = -1; i < 14 && ok; i += 1) for (let j = -2; j < 3 && ok; j += 1) ok = factory.groundTop(x + j, z + i) === factory.groundTop(x, z) && factory.terrainSlope(x + j, z + i) < 0 && !factory.space.get(x + j, factory.groundTop(x, z), z + i) && !factory.walkBlocked(x + j, z + i, factory.groundTop(x, z), 0.4, 1.6);
        if (ok) return { x, z, y: factory.groundTop(x, z) };
      }
      return null;
    })();
    if (!spot) return { spot };
    const place = (id, x, z) => factory.place(id, x, z, 0, { ignoreCost: true });
    const put = place('target_dummy', spot.x, spot.z + 10);
    out.placed = put?.ok;
    const dummy = [...factory.buildings.values()].find((b) => b.typeId === 'target_dummy' && b.x === spot.x && b.z === spot.z + 10);
    player.position.set(spot.x + 0.5, spot.y, spot.z + 0.5);
    const id = [...game.data.items.values()].find((i) => i.id.startsWith('gun_') && i.equip?.ammo === 'ammo_rifle').id;
    const events = [];
    game.events.on('combat:landed', (e) => events.push(e.hit));
    const take = (item) => { game.inventory.add(item, 1); game.hotbar.assign(0, item); game.hotbar.select(0); step(40); const e = { ...game.hotbar.equipOf(game.hotbar.selectedEntry), spreadHip: 0, spreadAds: 0, spreadDegrees: 0 }; game.ammo.set(item, e.magazine ?? 0); return e; };
    const aim = { x: spot.x + 0.5, z: spot.z + 10.5 };
    const shootAt = (equip) => { dummy.hp = 100000; step(20); const hp = dummy.hp; game.fireShot(equip, aim); step(60); return hp - dummy.hp; };
    for (const [name, item] of [['gun', id], ['bow', 'bow'], ['shotgun', [...game.data.items.values()].find((i) => i.equip?.type === 'shotgun').id]]) {
      const equip = take(item);
      out[`${name}3`] = shootAt(equip);
      game.fpAim.toggleView(true);
      game.cameraRig.yaw = 0;
      step(40);
      const eye = game.fpAim.eye();
      game.cameraRig.camera.alpha -= Math.atan2(aim.x - eye.x, aim.z - eye.z) - game.cameraRig.yaw;
      step(1);
      const e = game.fpAim.eye();
      game.fpAim.pitch = Math.atan2(spot.y + 1.36 - e.y, 10);
      out[`${name}Yaw`] = game.cameraRig.yaw;
      out[`${name}1`] = shootAt(equip);
      game.fpAim.toggleView(false);
      step(40);
    }
    // 三人称の弓: 遠くの相手（宙に浮かべた的）には高さが合う。相手がいない向きは今までどおり10マスに合わせる
    {
      const bow = take('bow');
      const { fire } = game.projectiles;
      let sent = null;
      game.projectiles.fire = function (shot) { sent = shot; fire.call(this, shot); };
      const p = player.position;
      const floating = (d) => ({ id: 'far', center: { x: p.x, y: p.y + 7, z: p.z + d }, radius: 0.45 });
      const { targets, damage } = game.combat;
      out.farBow = [15, 20, 25, 28].map((d) => {
        let hits = 0;
        const target = floating(d);
        const origin = game.combatOrigin;
        game.combatOrigin = () => ({ x: p.x, y: p.y + 7, z: p.z }); // 地面の起伏に当たらない高さで撃つ
        const muzzle = game.playerModel.muzzle;
        game.playerModel.muzzle = () => ({ x: p.x, y: p.y + 6.9, z: p.z + 0.5 });
        game.combat.targets = () => [target];
        game.combat.damage = () => { hits += 1; return false; };
        const screen = game.renderer.effects.screenHitTest;
        game.renderer.effects.screenHitTest = () => ({ target }); // 画面の外でも、線の上にいることにする
        game.bowCharge = 1;
        game.fireShot(bow, { x: p.x, z: p.z + d });
        const { zero } = sent;
        step(90);
        game.renderer.effects.screenHitTest = screen;
        game.combat.targets = () => [];
        game.bowCharge = 1;
        game.fireShot(bow, { x: p.x, z: p.z + d });
        const none = sent.zero;
        step(90);
        Object.assign(game.combat, { targets, damage });
        game.combatOrigin = origin;
        game.playerModel.muzzle = muzzle;
        return { d, hits, zero, none };
      });
      game.projectiles.fire = fire;
    }
    // 間に設備を置くと止まる
    const wall = place('storage', spot.x - 1, spot.z + 5);
    out.wallPlaced = wall.ok;
    const equip = take(id);
    out.blocked = shootAt(equip);
    out.reach = factory.shotReach({ x: spot.x + 0.5, y: spot.y + 0.5, z: spot.z + 0.5 }, { x: spot.x + 0.5, y: spot.y + 0.5, z: spot.z + 9.5 });
    out.events = events;
    // スナイパーの射程（80マス）の先まで、地形ができている
    out.loaded = Math.min(...Array.from({ length: 16 }, (_, i) => { let r = 0; while (r < 200 && factory.terrain.isLoaded(player.position.x + Math.sin(i * Math.PI / 8) * r, player.position.z + Math.cos(i * Math.PI / 8) * r)) r += 4; return r; }));
    return out;
  });
  check('三人称で標的に当たる（銃・弓・ショットガン）', world.gun3 > 0 && world.bow3 > 0 && world.shotgun3 > 0, world);
  check('三人称の弓: 遠くの相手にも当たり、相手がいなければ高さを合わせない', world.farBow.every((r) => r.hits === 1 && Math.abs(r.zero - r.d) < 0.5 && r.none === undefined), world.farBow);
  check('一人称で標的に当たる（銃・弓・ショットガン）', world.gun1 > 0 && world.bow1 > 0 && world.shotgun1 > 0);
  check('間に設備を置くと当たらない', world.blocked === 0 && world.reach < 0.7, [world.wallPlaced, world.reach]);

  check('射程の先まで地形ができている', world.loaded > 85, world.loaded);

  // CPU=4 などで、遅い端末のまねをして測る
  if (process.env.CPU) await (await page.context().newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: Number(process.env.CPU) });
  const cost = await run(() => {
    // 重さ: LMG の連射と散弾が重なって飛んでいるときの、1コマの計算時間
    const lmg = [...game.data.items.values()].find((i) => i.equip?.ammo === 'ammo_lmg').equip;
    const { x, y, z } = game.player.position;
    const eye = { x, y: y + 30, z };
    const times = [];
    for (let i = 0; i < 300; i += 1) {
      if (i % 4 === 0) game.projectiles.fire({ equip: lmg, eye, muzzle: { x, y: y + 30, z: z + 0.8 }, dirs: Array.from({ length: 2 }, (_, k) => ({ x: Math.sin(i + k), y: 0, z: Math.cos(i + k) })), seen: 1e9 });
      const t = performance.now(); game.projectiles.update(1 / 60); times.push(performance.now() - t);
    }
    times.sort((a, b) => a - b);
    return { flying: game.projectiles.list.length, median: times[150], p95: times[285], max: times[299] };
  });
  check('計算は1コマ 2ms 以内（95%）', cost.p95 < 2 * (process.env.CPU ?? 1), cost);
  check('エラーが出ない', errors.length === 0, errors);
  await browser.close();
  process.exit(fails ? 1 : 0);
})();
