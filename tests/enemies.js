// 場所ごとの敵（仕様 #774〜#777）の確認。使い方: python3 -m http.server 8765 を起動してから node tests/enemies.js
// Playwright が必要です（npm i playwright）。1つでも失敗したら終了コード 1
const { chromium } = require('playwright');
const BASE = process.env.BASE_URL || 'http://localhost:8765/';

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  let fails = 0;
  const check = (name, ok, extra = '') => { console.log(`${ok ? 'OK  ' : 'FAIL'} ${name} ${ok ? '' : extra}`); if (!ok) fails += 1; };
  const page = await (await browser.newContext({ viewport: { width: 640, height: 400 } })).newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('https://fonts.**', (route) => route.abort());
  await page.goto(`${BASE}index.html?title=0&seed=12345&creative=1`);
  await page.waitForFunction(() => window.game?.hud && window.game.player && window.game.bgm, null, { timeout: 90000 });

  const result = await page.evaluate(() => {
    const { game } = window;
    const { enemies, player, factory } = game;
    const out = {};
    game.loop.stop?.();
    game.engine.stopRenderLoop();
    game.hubEverBuilt = true;
    game.setCreative(false, { silent: true });
    game.story.introDone = true;
    const dt = game.tickSeconds;
    const seconds = (s, each) => { for (let i = 0; i < Math.round(s / dt); i += 1) { game.loop.tickCount += 1; player.tick(dt, { x: 0, z: 0 }, false); enemies.tick(dt); each?.(); } };
    const put = (x, z) => { player.loadFrom({ x, y: factory.groundLevel(Math.floor(x), Math.floor(z)), z, health: 100 }); player.swimming = false; };
    /** 西へ long-2・東へ long、南北へ side マスが平らで、敵が立てる場所を探す */
    const flatSpot = (type, long, side) => {
      const { spawn } = game.layout;
      for (let ring = 32; ring < 900; ring += 12) {
        const count = Math.ceil(ring / 3);
        for (let i = 0; i < count; i += 1) {
          const x = Math.floor(spawn.x + Math.cos((i / count) * Math.PI * 2) * ring) + 0.5;
          const z = Math.floor(spawn.z + Math.sin((i / count) * Math.PI * 2) * ring) + 0.5;
          if (enemies.typeAt(Math.floor(x), Math.floor(z)) !== type) continue;
          const y = factory.groundLevel(Math.floor(x), Math.floor(z));
          let ok = true;
          for (let dx = Math.min(-2, 2 - long); ok && dx <= long; dx += 1) for (let dz = -side; ok && dz <= side; dz += 1) ok = !factory.isWaterCell(Math.floor(x + dx), Math.floor(z + dz)) && factory.groundLevel(Math.floor(x + dx), Math.floor(z + dz)) === y;
          if (!ok) continue;
          // じゃまな木・岩は取り除く
          for (let dx = -14; dx <= 14; dx += 1) {
            for (let dz = -6; dz <= 6; dz += 1) {
              const { refId } = factory.grid.get(Math.floor(x + dx), Math.floor(z + dz)) ?? {};
              if (refId && refId !== 'lake') game.removedRocks.add(refId);
            }
          }
          return { x, z };
        }
      }
      return null;
    };
    const only = (type, x, z) => { enemies.reset(); enemies.spawnStep = () => {}; const e = enemies.spawn(type, x, z); e.until = enemies.now + 999; return e; };
    const wildSpawn = enemies.spawnStep;

    // 湧き方
    const wild = flatSpot('wild', 8, 3);
    out.wild = wild;
    put(wild.x, wild.z);
    for (let i = 0; i < 40; i += 1) enemies.spawnStep();
    const list = [...enemies.list.values()];
    out.spawned = list.map((e) => ({ type: e.type, d: Math.hypot(e.x - wild.x, e.z - wild.z), biome: factory.terrain.biomeAt(Math.floor(e.x), Math.floor(e.z)).id }));

    // 気づく・溜める・当たる・突き飛ばす
    let e = only('wild', wild.x + 13.5, wild.z);
    put(wild.x, wild.z);
    seconds(1);
    out.far = e.state;
    e = only('wild', wild.x + 7.5, wild.z);
    const states = [];
    let cells = null;
    let hitAt = null;
    seconds(4, () => {
      if (states.at(-1) !== e.state) states.push(e.state);
      if (e.state === 'windup') cells ??= e.charge.cells;
      if (player.health < 100 && hitAt === null) hitAt = player.position.x;
    });
    out.states = states;
    out.cells = cells?.length;
    out.health = player.health;
    out.pushed = Math.hypot(player.position.x - wild.x, player.position.z - wild.z);

    // 突進のあとの硬直: その場から動かない。水辺の獣には無い
    e = only('wild', wild.x + 6.5, wild.z);
    put(wild.x, wild.z);
    let dazed = 0;
    const spots = new Set();
    seconds(4, () => {
      if (e.state !== 'daze') return;
      dazed += dt;
      spots.add(`${e.x},${e.z}`);
    });
    out.daze = [dazed, spots.size, enemies.types.waterside.dazeSeconds ?? null];

    // 横へよければ当たらない
    e = only('wild', wild.x + 6.5, wild.z);
    put(wild.x, wild.z);
    seconds(4, () => { if (e.state === 'windup') player.position.z = wild.z + 2.6; });
    out.dodged = player.health;

    // 離れる・水・乗り物・クリエイティブで追うのをやめる
    const quits = {};
    for (const [name, act, undo] of [
      ['far', () => { player.position.x -= 40; }, () => {}],
      ['water', () => { player.swimming = true; }, () => { player.swimming = false; }],
      ['drive', () => { game.driving = 'x'; }, () => { game.driving = null; }],
      ['creative', () => { game.factory.creative = true; }, () => { game.factory.creative = false; }],
    ]) {
      e = only('wild', wild.x + 11, wild.z);
      put(wild.x, wild.z);
      seconds(0.4);
      const before = e.state;
      act();
      enemies.tick(dt);
      quits[name] = `${before}>${e.state}`;
      undo();
    }
    out.quits = quits;

    // 銃の音
    e = only('wild', wild.x + 7, wild.z);
    put(wild.x - 30, wild.z);
    enemies.hearShot({ x: wild.x - 6, z: wild.z }, 60);
    out.shot = e.state;
    seconds(3);
    out.shotX = e.x - wild.x;

    // 倒すと落とす・90秒の枠
    e = only('wild', wild.x, wild.z);
    out.targets = game.combat.targets().filter((t) => t.enemy).length;
    const target = game.combat.targets().find((t) => t.enemy);
    out.killed = [game.combat.damage(target, 60, 0), game.combat.damage(target, 60, 0)];
    out.drop = [...game.farm.piles.values()].filter((p) => p.item === 'dry_core').map((p) => p.count);
    out.wait = enemies.waiting[0].at - enemies.now;

    // 工場の範囲
    game.factory.creative = true;
    const a = factory.place('storage_small', Math.floor(wild.x), Math.floor(wild.z), 0, null, { free: true, y: factory.groundTop(Math.floor(wild.x), Math.floor(wild.z)) });
    game.factory.creative = false;
    const zone = (dx) => enemies.zone.contains(wild.x + dx, wild.z);
    out.zone = [a?.ok === false ? a.reason : true, zone(0), zone(22), zone(-30)];
    e = only('wild', wild.x + 5, wild.z);
    put(wild.x + 200, wild.z);
    seconds(12);
    out.left = [enemies.zone.contains(e.x, e.z), e.state];
    // 範囲の中の主人公は狙わず、入らない
    put(wild.x + 20, wild.z);
    let entered = false;
    seconds(6, () => { entered ||= enemies.zone.contains(e.x, e.z); });
    out.inside = [entered, e.state, player.health];
    // 2つの設備の間
    const rects = enemies.zone;
    enemies.zone.contains(0, 0);
    rects.rects = new Map([['a', { x0: 0, z0: 0, x1: 2, z1: 2 }], ['b', { x0: 64, z0: 0, x1: 66, z1: 2 }]]);
    rects.answers.clear();
    out.bridge = [rects.contains(33, 1), rects.contains(33, 20), rects.contains(33, 30)];
    rects.rects.set('b', { x0: 70, z0: 0, x1: 72, z1: 2 });
    rects.answers.clear();
    out.noBridge = rects.contains(36, 1);
    rects.dirty = true;

    // 水辺の獣: 逃げる → 攻撃すると反撃 → 3回で逃げる → 帰る
    const shore = flatSpot('waterside', 4, 1);
    out.shore = Boolean(shore);
    if (shore) {
      e = only('waterside', shore.x, shore.z);
      put(shore.x + 40, shore.z);
      seconds(1);
      out.calm = e.state;
      put(shore.x + 2, shore.z);
      seconds(0.1);
      out.flee = e.state;
      enemies.damage(e, 1);
      out.counter = e.state;
      let max = 0;
      seconds(30, () => { player.health = 100; max = Math.max(max, e.charges); player.position.x = e.x + 3; player.position.z = e.z; });
      out.afterCounter = [max, e.state];
      put(shore.x + 300, shore.z);
      seconds(25);
      out.home = [Math.hypot(e.x - e.home.x, e.z - e.home.z) < 7, e.state];
    }
    enemies.spawnStep = wildSpawn;
    delete enemies.spawnStep;
    const saved = JSON.stringify(game.saveSystem.serialize());
    out.saved = saved.includes('"enemies"');
    out.codex = game.codex.lists.creatures.map((c) => c.id);
    return out;
  });
  const hostile = result.spawned.filter((e) => e.type !== 'waterside');
  check('荒地で敵が3体まで湧く', hostile.length === 3, JSON.stringify(result.spawned));
  check('24〜48マス離れた決まった土地にだけ湧く', result.spawned.every((e) => e.d >= 24 && e.d <= 49 && ['desert', 'geyser', 'wetland', 'seaside'].includes(e.biome)));
  check('12マスより遠ければ気づかない', result.far === 'idle', result.far);
  check('寄る → 溜める → 突進 → 硬直 → 離れる', result.states.join().includes('windup,charge,daze,retreat'), result.states.join());
  check('硬直は1.5秒で、その場から動かない（水辺の獣は無し）', Math.abs(result.daze[0] - 1.5) < 0.15 && result.daze[1] === 1 && result.daze[2] === null, result.daze);
  check('光る床は幅2×長さ8マスくらい', result.cells >= 14 && result.cells <= 20, result.cells);
  check('当たると20減る', result.health === 80, result.health);
  check('3マス突き飛ばされる', Math.abs(result.pushed - 3) < 0.15, result.pushed);
  check('光った床から出れば当たらない', result.dodged === 100, result.dodged);
  check('離れる・水・乗り物・クリエイティブで追うのをやめる', Object.values(result.quits).every((s) => /^(approach|windup)>return$/.test(s)), JSON.stringify(result.quits));
  check('銃の音の場所へ来る', result.shot === 'investigate' && result.shotX < -2, `${result.shot} ${result.shotX}`);
  check('攻撃できて、倒すと素材を落とし、90秒待つ', result.targets === 1 && result.killed.join() === 'false,true' && result.drop.join() === '1' && Math.abs(result.wait - 90) < 1, JSON.stringify(result));
  check('設備から24マスが工場の範囲', result.zone.join() === 'true,true,true,false', result.zone.join());
  check('範囲の中に残った敵は外へ出る', result.left[0] === false, result.left.join());
  check('範囲の中の主人公は襲わず、入らない', result.inside[0] === false && result.inside[2] === 100, result.inside.join());
  check('64マス以内の設備の間も範囲、離れていれば範囲外', result.bridge.join() === 'true,true,false' && !result.noBridge, `${result.bridge} ${result.noBridge}`);
  check('水辺の獣: 近づくと逃げ、攻撃すると反撃、3回で逃げ、元の場所へ帰る', result.shore && result.calm === 'idle' && result.flee === 'flee' && result.counter === 'approach' && result.afterCounter[0] >= 3 && result.home[0], JSON.stringify([result.shore, result.calm, result.flee, result.counter, result.afterCounter, result.home]));
  check('敵の位置はセーブに入らない', !result.saved);
  check('図鑑に載る', ['wild', 'geyser', 'waterside'].every((id) => result.codex.includes(id)));
  check('エラーなし', errors.length === 0, errors.join(' / '));
  await browser.close();
  process.exit(fails ? 1 : 0);
})();
