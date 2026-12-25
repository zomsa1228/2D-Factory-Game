// 洞窟の敵（仕様 #774〜#778）の確認。使い方: python3 -m http.server 8765 を起動してから node tests/enemies-cave.js
// Playwright が必要です（npm i playwright）。1つでも失敗したら終了コード 1。SHOTS=フォルダ で画面の絵も残す
const { chromium } = require('playwright');
const BASE = process.env.BASE_URL || 'http://localhost:8765/';
const SHOTS = process.env.SHOTS;

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  let fails = 0;
  const check = (name, ok, extra = '') => { console.log(`${ok ? 'OK  ' : 'FAIL'} ${name} ${ok ? '' : JSON.stringify(extra)}`); if (!ok) fails += 1; };
  const errors = [];
  const page = await (await browser.newContext({ viewport: { width: 900, height: 560 }, serviceWorkers: 'block' })).newPage();
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('https://fonts.**', (route) => route.abort());
  await page.addInitScript(() => sessionStorage.setItem('factory-proto-pending-world', JSON.stringify({ settings: { size: 'huge', seed: 12345, tutorial: false } })));
  await page.goto(`${BASE}index.html?title=0`);
  await page.waitForFunction(() => window.game?.hud && window.game.player && window.game.frameScheduler, null, { timeout: 90000 });
  await page.waitForTimeout(1000);

  const result = await page.evaluate(() => {
    const { game } = window;
    const { enemies, player, factory } = game;
    const { caves } = game.layout.world;
    const out = {};
    game.loop.stop?.();
    game.engine.stopRenderLoop();
    game.story.introDone = true;
    const dt = game.tickSeconds;
    const seconds = (s, each) => { for (let i = 0; i < Math.round(s / dt); i += 1) { game.loop.tickCount += 1; player.tick(dt, { x: 0, z: 0 }, false); game.caveExplorer.update(); enemies.tick(dt); each?.(); } };
    const { x: hx, z: hz } = game.layout.world.hubCenter;
    const [cave] = caves.cavesNear(hx, hz, 900).sort((a, b) => Math.hypot(a.entrance.x - hx, a.entrance.z - hz) - Math.hypot(b.entrance.x - hx, b.entrance.z - hz));
    const put = (x, z, y = cave.floorY) => { player.loadFrom({ x, y, z, health: 100 }); game.caveExplorer.update(); };
    const byDepth = [...cave.rooms].sort((a, b) => a.distance - b.distance);

    // 地上では洞窟の敵は湧かない
    const room = byDepth[0];
    enemies.reset();
    put(room.x + 0.5, room.z + 0.5, factory.terrainTop(room.x, room.z));
    for (let i = 0; i < 30; i += 1) enemies.spawnStep();
    out.above = [...enemies.list.values()].filter((e) => e.type === 'cave').length;

    // 空間ごとに1〜3体、通路には湧かない。いる部屋の見える所には湧かない
    const levels = new Set();
    for (const at of byDepth) {
      put(at.x + 0.5, at.z + 0.5);
      for (let i = 0; i < 30; i += 1) enemies.spawnStep();
      for (const { level } of enemies.list.values()) levels.add(level);
    }
    const infos = [...enemies.list.values()].map((e) => ({ e, info: caves.caveAt(e.x, e.y, e.z) }));
    const last = byDepth.at(-1);
    // 24〜48マスの所の空間は、枠が全部うまっている
    out.filled = cave.rooms.filter((r) => { const d = Math.hypot(r.x - last.x, r.z - last.z); return d > 36 && d <= 47; }).every((r) => enemies.rooms.get(`${cave.id}:${r.id}`)?.every((slot) => slot.enemyId));
    out.rooms = [...enemies.rooms].map(([, slots]) => slots.length);
    out.inRooms = infos.every(({ e, info }) => info && info.roomId !== null && e.y === cave.floorY);
    out.surface = infos.filter(({ e }) => !e.cave).length;
    out.level = infos.every(({ e, info }) => {
      const want = info.rareDistance <= 10 ? 2 : Math.min(2, Math.floor(info.depth * 3));
      return e.level === want && e.hp === [100, 180, 300][want] && e.damage === [20, 30, 40][want] && e.drops[0].min === want + 1;
    });
    out.levels = [...levels].sort();

    // 気づく → 丸まって突進 → 当たる
    enemies.spawnStep = () => {};
    const only = (x, z) => { enemies.list.clear(); const e = enemies.spawn('cave', x, z, cave); e.until = enemies.now + 999; return e; };
    const deep = byDepth.at(-1);
    put(deep.x + 0.5 - 3, deep.z + 0.5);
    let e = only(deep.x + 0.5 + 3, deep.z + 0.5);
    const states = [];
    let cells = 0;
    seconds(5.5, () => { if (states.at(-1) !== e.state) states.push(e.state); if (e.charge) cells = Math.max(cells, e.charge.cells.length); });
    out.fight = { states, cells, health: player.health, level: e.level };
    const p = player.position;
    out.stillIn = Boolean(caves.caveAt(p.x, p.y, p.z));

    // 地上の主人公・岩の向こうの主人公には気づかない
    e = only(deep.x + 0.5, deep.z + 0.5);
    put(deep.x + 0.5, deep.z + 0.5, factory.terrainTop(deep.x, deep.z));
    seconds(1);
    out.roof = e.state;
    out.hitFromAbove = game.combat.targets().some((t) => t.enemy);
    let wall = null;
    for (const [key] of cave.cells) {
      const x = Math.round(key / 67108864);
      const z = key - x * 67108864;
      const d = Math.hypot(x - deep.x, z - deep.z);
      if (d < 11.5 && !enemies.canSee({ cave: cave.id, x: x + 0.5, y: cave.floorY, z: z + 0.5 }, { x: deep.x + 0.5, z: deep.z + 0.5 })) { wall = [x + 0.5, z + 0.5]; break; }
    }
    if (wall) {
      put(...wall);
      e = only(deep.x + 0.5, deep.z + 0.5);
      seconds(1);
      out.wall = e.state;
    }

    // 銃の音: 歩いて16マスまでの敵だけが、通路をたどって来る。帰り道もたどる
    const to = byDepth.at(-2);
    const sound = { x: to.x + 0.5, z: to.z + 0.5 };
    const walkFrom = caves.distancesTo(cave, to.x, to.z);
    const spotAt = (min, max) => {
      for (const [x, z] of cave.cells.keys().map((key) => [Math.round(key / 67108864), key - Math.round(key / 67108864) * 67108864])) {
        const around = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]].map(([dx, dz]) => walkFrom(x + dx, z + dz));
        if (around[0] >= min && around[0] <= max && around.every(Number.isFinite)) return { x, z };
      }
      return null;
    };
    const farSpot = spotAt(17.5, 19);
    e = only(farSpot.x + 0.5, farSpot.z + 0.5);
    put(sound.x, sound.z);
    game.factory.creative = false;
    enemies.hearSound(sound, 400);
    out.tooFar = e.state;
    const from = spotAt(14, 15.9);
    e = only(from.x + 0.5, from.z + 0.5);
    enemies.hearSound(sound, 10);
    out.quiet = e.state;
    enemies.hearSound(sound, 400);
    out.heard = e.state;
    let near = Infinity;
    seconds(60, () => { player.health = 100; near = Math.min(near, Math.hypot(e.x - to.x, e.z - to.z)); });
    out.near = near;
    out.inCave = Boolean(caves.caveAt(e.x, e.y, e.z));
    // 主人公が地上へ出ると帰る
    put(cave.entrance.x + 0.5, cave.entrance.z + 0.5, 60);
    seconds(80);
    out.back = [Math.hypot(e.x - from.x - 0.5, e.z - from.z - 0.5) < 8, e.state];

    // 倒すと核を落とし、5分待つ
    delete enemies.spawnStep;
    enemies.reset();
    put(to.x + 0.5, to.z + 0.5);
    for (let i = 0; i < 30; i += 1) enemies.spawnStep();
    e = [...enemies.list.values()].find((entry) => entry.slot);
    const { slot, level } = e;
    enemies.damage(e, 999);
    out.drop = [[...game.farm.piles.values()].filter((pile) => pile.item === 'moss_core').map((pile) => [pile.count, pile.y]), level + 1, cave.floorY];
    out.wait = slot.readyAt - enemies.now;
    out.codex = game.codex.lists.creatures.map((c) => c.id).includes('cave');
    // 遠くへ離れて消えた敵の枠は、すぐ空く
    const other = [...enemies.list.values()].find((entry) => entry.slot);
    if (other) { enemies.remove(other); out.freed = other.slot.enemyId === null && other.slot.readyAt === 0; } else out.freed = true;
    // 洞窟の中の設備から12マスには湧かず、残った敵は外へ出る。真上の地上は範囲にならない
    enemies.spawnStep = () => {};
    e = only(from.x + 0.5, from.z + 0.5);
    put(cave.entrance.x + 0.5, cave.entrance.z + 0.5, 60);
    const fake = { id: 'zone-test', typeId: 'storage_small', x: from.x, y: cave.floorY, z: from.z, rotation: 0 };
    factory.buildings.set(fake.id, fake);
    enemies.zone.dirty = true;
    enemies.caveZone.dirty = true;
    out.zone = [enemies.caveZone.contains(from.x + 10, from.z), enemies.caveZone.contains(from.x + 17, from.z), enemies.zone.contains(from.x, from.z)];
    seconds(1);
    out.leaving = e.state;
    seconds(20);
    out.leftZone = !enemies.caveZone.contains(e.x, e.z) && Boolean(caves.caveAt(e.x, e.y, e.z));
    factory.buildings.delete(fake.id);
    enemies.caveZone.dirty = true;
    window.cave = cave;
    window.deep = deep;
    return out;
  });
  check('地上にいる間は湧かない', result.above === 0, result.above);
  check('空間ごとに1〜3体', result.rooms.length >= 6 && result.rooms.every((n) => n >= 1 && n <= 3) && result.filled, [result.rooms, result.filled]);
  check('通路には湧かない', result.inRooms && result.surface === 0, result);
  check('奥ほど・珍しい鉱石の近くほど強い', result.level && result.levels.length >= 2, result.levels);
  check('溜め → 突進 → 硬直 → 離れる、床が光る', result.fight.states.join().includes('windup,charge,daze,retreat') && result.fight.cells >= 6, result.fight);
  check('当たると強さどおりに減る', result.fight.health === 100 - [20, 30, 40][result.fight.level], result.fight);
  check('突き飛ばされても岩の中へ入らない', result.stillIn);
  check('真上の地上にいる主人公には気づかず、攻撃も届かない', result.roof === 'idle' && !result.hitFromAbove, [result.roof, result.hitFromAbove]);
  check('岩の壁ごしには気づかない', result.wall === undefined || result.wall === 'idle', result.wall);
  check('銃の音の場所へ、通路をたどって来る', result.heard === 'investigate' && result.near < 9 && result.inCave, [result.heard, result.near, result.inCave]);
  check('歩いて16マスより遠い敵と、サプレッサーの届く距離の外の敵には、銃の音が聞こえない', result.tooFar === 'idle' && result.quiet === 'idle', [result.tooFar, result.quiet]);
  check('主人公が外へ出ると、元の場所へ帰る', result.back[0], result.back);
  check('倒すと苔むした岩核を洞窟の床に落とし、5分待つ', result.drop[0].length === 1 && result.drop[0][0][0] === result.drop[1] && result.drop[0][0][1] === result.drop[2] && Math.abs(result.wait - 300) < 1, [result.drop, result.wait]);
  check('離れて消えた敵は、待たずに戻る', result.freed);
  check('洞窟の中の工場の範囲は12マス、地上とは別', result.zone.join() === 'true,false,false', result.zone);
  check('範囲の中に残った敵は、洞窟の中で外へ出る', result.leaving === 'leaveZone' && result.leftZone, [result.leaving, result.leftZone]);
  check('図鑑に載る', result.codex);
  check('エラーなし', errors.length === 0, errors);

  if (SHOTS) {
    for (const [name, until] of [['approach', 0.1], ['windup', 0.9], ['charge', 0.35]]) {
      await page.evaluate(async ([step, secs]) => {
        const { game, cave, deep } = window;
        const { enemies, player } = game;
        if (step === 'approach') {
          enemies.spawnStep = () => {};
          enemies.list.clear();
          player.loadFrom({ x: deep.x - 2.5, y: cave.floorY, z: deep.z + 0.5, health: 100 });
          window.foe = enemies.spawn('cave', deep.x + 3.5, deep.z + 2.5, cave);
          for (let i = 0; i < 90; i += 1) { game.loop.tickCount += 1; }
          game.enemyRenderer.load();
          await game.enemyRenderer.loading;
          await game.renderer.scene.whenReadyAsync();
        }
        for (let i = 0; i < Math.round(secs / game.tickSeconds); i += 1) { game.loop.tickCount += 1; enemies.tick(game.tickSeconds); game.enemyRenderer.update(game.tickSeconds); }
        for (let i = 0; i < 30; i += 1) { game.frame?.(1 / 30); }
        game.renderer.scene.render();
      }, [name, until]);
      await page.screenshot({ path: `${SHOTS}/cave-enemy-${name}.png` });
    }
  }
  await browser.close();
  process.exit(fails ? 1 : 0);
})();
