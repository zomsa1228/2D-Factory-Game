// 山岳の洞窟（2.57.0、仕様 #778）の確認。使い方: python3 -m http.server 8765 を起動してから node tests/caves.js
// Playwright が必要です（npm i playwright）。1つでも失敗したら終了コード 1。SHOTS=フォルダ で画面の絵も残す
const { chromium } = require('playwright');
const BASE = process.env.BASE_URL || 'http://localhost:8765/';
const SHOTS = process.env.SHOTS;

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  let fails = 0;
  const check = (name, ok, extra = '') => { console.log(`${ok ? 'OK  ' : 'FAIL'} ${name} ${ok ? '' : JSON.stringify(extra)}`); if (!ok) fails += 1; };
  const errors = [];
  const open = async (pending) => {
    const page = await (await browser.newContext({ viewport: { width: 900, height: 560 }, serviceWorkers: 'block' })).newPage();
    await require('./no-talk')(page);
    page.on('pageerror', (error) => errors.push(error.message));
    await page.route('https://fonts.**', (route) => route.abort());
    await page.addInitScript((value) => {
      if (sessionStorage.getItem('test-opened')) return;
      sessionStorage.setItem('test-opened', '1');
      sessionStorage.setItem('factory-proto-pending-world', JSON.stringify(value));
    }, pending);
    await page.goto(`${BASE}index.html?title=0`);
    await page.waitForFunction(() => window.game?.hud && window.game.player && window.game.frameScheduler, null, { timeout: 90000 });
    await page.waitForTimeout(1500);
    return page;
  };
  const shot = async (page, name) => {
    if (!SHOTS) return;
    await page.waitForTimeout(1800);
    await page.screenshot({ path: `${SHOTS}/${name}.png` });
  };
  /** いちばん近い洞窟の入口の前に立つ */
  const goToEntrance = (page) => page.evaluate(() => {
    const { game } = window;
    const { x, z } = game.layout.world.hubCenter;
    const [cave] = game.layout.world.caves.cavesNear(x, z, 900).sort((a, b) => Math.hypot(a.entrance.x - x, a.entrance.z - z) - Math.hypot(b.entrance.x - x, b.entrance.z - z));
    window.cave = cave;
    const [dx, dz] = [[0, -1], [-1, 0], [0, 1], [1, 0]][cave.entrance.dir];
    game.player.loadFrom({ x: cave.entrance.x + 0.5 + dx, y: cave.entrance.y, z: cave.entrance.z + 0.5 + dz, health: 100 });
    return { id: cave.id, rooms: cave.rooms.length, nodes: cave.nodes.map(({ resource, purity, rare }) => ({ resource, purity, rare })), floorY: cave.floorY, entrance: cave.entrance };
  });
  /** 実際の移動処理で、洞窟のマスをたどって目的のマスまで歩く（to: 'in' 奥の部屋へ、'out' 入口の外へ） */
  const walk = (page, to) => page.evaluate((way) => {
    const { game, cave } = window;
    const { player } = game;
    const key = (x, z) => x * 67108864 + z;
    const deepest = [...cave.rooms].sort((a, b) => b.distance - a.distance)[0];
    const [dx, dz] = [[0, -1], [-1, 0], [0, 1], [1, 0]][cave.entrance.dir];
    const start = [cave.entrance.x - dx, cave.entrance.z - dz];
    // 奥の部屋から入口へ、距離の小さい方へたどった道
    const path = [[deepest.x, deepest.z]];
    for (let guard = 0; guard < 900; guard += 1) {
      const [x, z] = path[path.length - 1];
      if (x === start[0] && z === start[1]) break;
      let best = null;
      for (const [ax, az] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const d = cave.distances.get(key(x + ax, z + az));
        if (d !== undefined && (!best || d < best.d)) best = { d, at: [x + ax, z + az] };
      }
      path.push(best.at);
    }
    path.push([cave.entrance.x + dx, cave.entrance.z + dz]);
    if (way === 'in') path.reverse();
    let ticks = 0;
    let minY = Infinity;
    for (const [x, z] of path) {
      for (let t = 0; t < 120; t += 1) {
        const mx = x + 0.5 - player.position.x;
        const mz = z + 0.5 - player.position.z;
        const length = Math.hypot(mx, mz);
        if (length < 0.3) break;
        player.tick(1 / 60, { x: mx / length, z: mz / length }, false);
        ticks += 1;
        minY = Math.min(minY, player.position.y);
        if (t === 119) return { stuck: [x, z], y: player.position.y, at: [player.position.x, player.position.z] };
      }
    }
    return { ticks, y: player.position.y, minY, health: player.health, steps: path.length };
  }, to);
  const inCave = (page) => page.evaluate(() => ({ cave: window.game.caveExplorer.cave?.id ?? null, clip: window.game.renderer.caves.cutView.y !== null, light: window.game.renderer.caves.light }));

  const page = await open({ settings: { size: 'huge', seed: 12345, tutorial: false } });
  const info = await goToEntrance(page);
  check('空間は6〜8、鉱石は4〜6か所', info.rooms >= 6 && info.rooms <= 8 && info.nodes.length >= 4 && info.nodes.length <= 6, info);
  const rare = info.nodes.filter((node) => node.rare);
  check('珍しい鉱石が1〜2か所、純度は高', rare.length >= 1 && rare.length <= 2 && rare.every((node) => node.purity === 'high'), rare);
  check('近づくと入口が見つかる', await page.waitForFunction(() => window.game.caveExplorer.found.has(window.cave.id), null, { timeout: 15000 }).then(() => true, () => false));
  check('入口の前はまだ外', !(await inCave(page)).cave);
  await shot(page, '1-entrance');
  const sonar = await page.evaluate(() => {
    const { game, cave } = window;
    const time = performance.now();
    game.sonar.start(game.player.position, game.loop.tickCount);
    const ms = performance.now() - time;
    const ids = game.sonar.survey.pending.map((entry) => entry.nodeId);
    const one = cave.nodes[0];
    game.sonar.start(game.player.position, game.loop.tickCount, one.resource);
    const only = game.sonar.survey.pending;
    game.sonar.reset();
    return { ms, all: cave.nodes.every((node) => ids.includes(node.id)), surface: ids.some((id) => !id.startsWith('cave_')), twice: ids.length - new Set(ids).size, only: only.some((entry) => entry.nodeId === one.id && entry.y === one.y) && only.every((entry) => entry.resource === one.resource) };
  });
  console.log(`     ソナーを始める処理 ${Math.round(sonar.ms)}ms`);
  check('地上のソナーに、洞窟の中の鉱石が映る', sonar.all && sonar.surface && !sonar.twice && sonar.only, sonar);
  const shaderCount = () => page.evaluate(() => Object.keys(window.game.engine._compiledEffects).length);
  const shaders = await shaderCount();
  const way = await walk(page, 'in');
  check('奥の空間まで歩ける（落下ダメージなし）', !way.stuck && Math.abs(way.y - info.floorY) < 0.05 && way.health === 100, way);
  // 光はなめらかに変わるので、変わり終わるまで待つ（遅い機械でも同じ結果になるように）
  await page.waitForFunction(() => window.game.renderer.caves.light === 1, null, { timeout: 15000 }).catch(() => {});
  const inside = await inCave(page);
  // 切り始めにシェーダーを作り直すと、入った瞬間に画面が固まる
  const added = await shaderCount() - shaders;
  check('入った瞬間に、シェーダーを作り直さない', added <= 2, added);
  check('離れたカメラでは、上の山を隠す', inside.cave === info.id && inside.clip && inside.light === 1, inside);
  await shot(page, '2-deep-room');

  const walls = await page.evaluate(() => {
    const { game, cave } = window;
    const { player } = game;
    const keep = { ...player.toJSON() };
    const out = [];
    // 中の床の全部のマスから四方へ体を押しつけて、岩の中へ抜けないか
    for (const room of cave.rooms) {
      for (let i = 0; i < 24; i += 1) {
        const angle = (i / 24) * Math.PI * 2;
        player.loadFrom({ x: room.x + 0.5, y: cave.floorY, z: room.z + 0.5, health: 100 });
        for (let t = 0; t < 200; t += 1) {
          if (t % 40 === 0) player.queuedJump = true;
          player.tick(1 / 60, { x: Math.cos(angle), z: Math.sin(angle) }, true);
          if (game.layout.world.caves.isOpening(Math.floor(player.position.x), Math.floor(player.position.z))) break; // 入口から出た
        }
        const at = game.layout.world.caves.caveAt(player.position.x, player.position.y, player.position.z);
        if (!at) out.push([room.id, i, player.position.x, player.position.y, player.position.z, cave.entrance.x, cave.entrance.z]);
      }
    }
    player.loadFrom(keep);
    return out;
  });
  check('壁と天井を抜けない', walls.length === 0, walls);

  const above = await page.evaluate(() => {
    const { game, cave } = window;
    const { player, factory } = game;
    const keep = { ...player.toJSON() };
    const room = cave.rooms[0];
    const top = factory.terrainTop(room.x, room.z);
    player.loadFrom({ x: room.x + 0.5, y: top, z: room.z + 0.5, health: 100 });
    for (let t = 0; t < 60; t += 1) player.tick(1 / 60, { x: 0, z: 0 }, false);
    const y = player.position.y;
    player.loadFrom(keep);
    return { y, top: factory.floorBelow(room.x + 0.5, room.z + 0.5, top + 1) };
  });
  check('洞窟の上の山は、今までどおり立てる', Math.abs(above.y - above.top) < 0.01, above);

  const mining = await page.evaluate(() => {
    const { game, cave } = window;
    const node = cave.nodes.find((entry) => entry.rare);
    game.player.loadFrom({ x: node.x - 0.6, y: cave.floorY, z: node.z + 1, health: 100 });
    game.caveExplorer.update();
    const near = game.findInteractionCandidates(['ore']).map((entry) => entry.node.id);
    game.inventory.add('pickaxe', 1);
    game.mining.start(node);
    const before = game.inventory.count(node.resource);
    game.mining.press();
    const mined = game.inventory.count(node.resource) - before;
    game.mining.stop();
    // 真上の山からは掘れない
    game.player.loadFrom({ x: node.x + 1, y: game.factory.terrainTop(node.x, node.z), z: node.z + 1, health: 100 });
    game.caveExplorer.update();
    const fromAbove = game.findInteractionCandidates(['ore']).some((entry) => entry.node.id === node.id);
    game.player.loadFrom({ x: node.x - 0.6, y: cave.floorY, z: node.z + 1, health: 100 });
    game.caveExplorer.update();
    game.toggleBuildMode();
    const building = game.buildMode.active;
    game.buildMode.exit();
    return { near: near.includes(node.id), mined, fromAbove, building };
  });
  check('中の鉱石を手で掘れる', mining.near && mining.mined >= 1, mining);
  check('上の山からは掘れない', !mining.fromAbove, mining);
  check('中でも建築モードになる', mining.building, mining);
  await shot(page, '3-ore');

  await page.evaluate(() => window.game.fpAim.toggleView?.());
  await page.waitForTimeout(1200);
  const eye = await page.evaluate(() => ({ eye: window.game.fpAim.eyeMode, clip: window.game.renderer.caves.cutView.y !== null }));
  check('一人称では天井を隠さない', eye.eye && !eye.clip, eye);
  await shot(page, '4-first-person');
  await page.evaluate(() => window.game.fpAim.toggleView?.());

  const shots = await page.evaluate(() => {
    const { game, cave } = window;
    const room = cave.rooms[0];
    game.player.loadFrom({ x: room.x + 0.5, y: cave.floorY, z: room.z + 0.5, health: 100 });
    game.caveExplorer.update();
    const at = (x, y, z) => ({ center: { x, y, z }, radius: 0.4 });
    // いちばん遠い空間（最後の空間は、洞窟によっては最初の空間からまっすぐ見える所にある）
    const other = cave.rooms.reduce((far, entry) => (Math.hypot(entry.x - room.x, entry.z - room.z) > Math.hypot(far.x - room.x, far.z - room.z) ? entry : far));
    const origin = { x: room.x + 0.5, y: cave.floorY + 1, z: room.z + 0.5 };
    const seen = {
      same: game.caveExplorer.canHit(at(room.x + 3.5, cave.floorY + 0.8, room.z + 0.5)),
      above: game.caveExplorer.canHit(at(room.x + 0.5, game.factory.terrainTop(room.x, room.z) + 0.6, room.z + 0.5)),
      far: game.caveExplorer.canHit(at(other.x + 0.5, cave.floorY + 0.8, other.z + 0.5)),
      up: game.layout.world.caves.clearDistance(origin, { x: 0, y: 1, z: 0 }, 50),
    };
    game.player.loadFrom({ x: room.x + 0.5, y: game.factory.terrainTop(room.x, room.z), z: room.z + 0.5, health: 100 });
    game.caveExplorer.update();
    seen.below = game.caveExplorer.canHit(at(room.x + 0.5, cave.floorY + 0.8, room.z + 0.5));
    game.player.loadFrom({ x: room.x + 0.5, y: cave.floorY, z: room.z + 0.5, health: 100 });
    game.caveExplorer.update();
    return seen;
  });
  check('攻撃は同じ空間の相手にだけ届き、弾は岩で止まる', shots.same && !shots.above && !shots.far && !shots.below && shots.up <= 5, shots);

  const crate = await page.evaluate(() => {
    const { game, cave } = window;
    game.inventory.add('iron_plate', 5);
    const { building, toHub } = game.deathCrates.dropAll();
    return { y: building?.y, floorY: cave.floorY, toHub, open: game.findInteractionCandidates(['facility']).some((entry) => entry.building?.id === building?.id) };
  });
  check('倒れたら、箱が洞窟の床に残って開ける', !crate.toHub && crate.y === crate.floorY && crate.open, crate);

  // セーブして開き直す
  const saved = await page.evaluate(() => window.game.saveSystem.exportText());
  const again = await open({ settings: { size: 'huge', seed: 12345, tutorial: false }, saveText: saved });
  const restored = await again.evaluate((id) => {
    const { game } = window;
    const crateLeft = [...game.factory.buildings.values()].find((building) => building.typeId === 'death_crate');
    return { cave: game.caveExplorer.cave?.id, found: game.caveExplorer.found.has(id), crateY: crateLeft?.y, y: game.player.position.y };
  }, info.id);
  check('セーブを読み込んでも、同じ洞窟の中に戻る', restored.cave === info.id && restored.found && restored.crateY === info.floorY && restored.y === info.floorY, restored);

  const back = await again.evaluate(() => {
    const { game } = window;
    window.cave = game.caveExplorer.cave;
    const deepest = [...window.cave.rooms].sort((a, b) => b.distance - a.distance)[0];
    game.player.loadFrom({ x: deepest.x + 0.5, y: window.cave.floorY, z: deepest.z + 0.5, health: 100 });
  }).then(() => walk(again, 'out'));
  check('歩いて外へ出られる', !back.stuck && back.y === info.entrance.y, back);
  await again.waitForFunction(() => window.game.renderer.caves.light === 0, null, { timeout: 15000 }).catch(() => {});
  const outside = await inCave(again);
  check('外へ出ると、山と光が元に戻る', !outside.cave && !outside.clip && outside.light === 0, outside);

  // 入口の場所に建物のある古いセーブ（2.56.0 まで。入口の記録が無い）
  const old = JSON.parse(saved);
  delete old.world.foundCaves;
  delete old.world.cavesSettled;
  old.world.generator = 5;
  old.factory.buildings = old.factory.buildings.filter((building) => building.typeId !== 'death_crate');
  const { x, y, z } = info.entrance;
  old.factory.buildings.push({ id: 'old_box', typeId: 'foundation', x, z, y: y + 1, rotation: 0, tile: 1 });
  old.player = { ...old.player, x: x + 3, y: y + 2, z: z + 3 };
  const moved = await open({ settings: { size: 'huge', seed: 12345, tutorial: false }, saveText: JSON.stringify(old) });
  const shifted = await moved.evaluate(({ id, at }) => {
    const { game } = window;
    const cave = game.layout.world.caves.regionCave(at.x, at.z);
    const kept = [...game.factory.buildings.values()].some((building) => building.typeId === 'foundation' && building.x === at.x && building.z === at.z);
    const state = { same: cave.id === id, entrance: cave.entrance, kept, saved: game.saveSystem.serialize().world.caveEntrances, hole: game.layout.world.staticAt(cave.entrance.x, cave.entrance.z)?.refId };
    const [dx, dz] = [[0, -1], [-1, 0], [0, 1], [1, 0]][cave.entrance.dir];
    state.opening = game.layout.world.staticAt(cave.entrance.x - dx, cave.entrance.z - dz)?.refId;
    state.place = game.factory.checkPlacement('storage_container', cave.entrance.x - dx, cave.entrance.z - dz, 0, { ignoreCost: true }).ok;
    return state;
  }, { id: info.id, at: { x, z } });
  check('建物があれば残し、入口をずらす', shifted.same && shifted.kept && (shifted.entrance.x !== x || shifted.entrance.z !== z) && shifted.saved?.[info.id] > 0, shifted);
  check('入口の穴には建てられない', shifted.opening === 'cave' && !shifted.place, shifted);

  check('エラーなし', errors.length === 0, errors);
  await browser.close();
  console.log(fails ? `${fails} 件失敗` : 'すべて成功');
  process.exit(fails ? 1 : 0);
})();
