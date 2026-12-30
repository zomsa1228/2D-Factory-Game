// 洞窟の中の建築（2.57.0、仕様 #778）の確認。使い方: python3 -m http.server 8765 を起動してから node tests/cave-building.js
// Playwright が必要です（npm i playwright）。1つでも失敗したら終了コード 1。
// SHOTS=フォルダ で画面の絵、SAVE=ファイル でできあがった工場のセーブも残す
const { chromium } = require('playwright');
const fs = require('fs');
const BASE = process.env.BASE_URL || 'http://localhost:8765/';
const { SHOTS, SAVE } = process.env;

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  let fails = 0;
  const check = (name, ok, extra = '') => { console.log(`${ok ? 'OK  ' : 'FAIL'} ${name} ${ok ? '' : JSON.stringify(extra)}`); if (!ok) fails += 1; };
  const errors = [];
  const page = await (await browser.newContext({ viewport: { width: 700, height: 440 }, serviceWorkers: 'block' })).newPage();
  await require('./no-talk')(page);
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('https://fonts.**', (route) => route.abort());
  await page.addInitScript(() => {
    if (sessionStorage.getItem('test-opened')) return;
    sessionStorage.setItem('test-opened', '1');
    sessionStorage.setItem('factory-proto-pending-world', JSON.stringify({ settings: { size: 'huge', seed: 12345, generator: 5, tutorial: false } }));
  });
  await page.goto(`${BASE}index.html?title=0`);
  const ready = () => page.waitForFunction(() => window.game?.hud && window.game.player && window.game.frameScheduler, null, { timeout: 90000 });
  await ready();
  await page.waitForTimeout(1500);

  // 道具: 入口の近くの洞窟、主人公を立たせる、床をたどる道、ベルトの道筋
  const helpers = () => {
    const { game } = window;
    const { factory } = game;
    const field = game.layout.world.caves;
    const { x, z } = game.layout.world.hubCenter;
    const [cave] = field.cavesNear(x, z, 900).sort((a, b) => Math.hypot(a.entrance.x - x, a.entrance.z - z) - Math.hypot(b.entrance.x - x, b.entrance.z - z));
    const DIRS = [[0, -1], [-1, 0], [0, 1], [1, 0]]; // 向き 0〜3（南・西・北・東）
    const out = [[0, -1], [-1, 0], [0, 1], [1, 0]][cave.entrance.dir];
    const outDir = DIRS.findIndex(([dx, dz]) => dx === out[0] && dz === out[1]);
    const stand = (px, pz) => {
      const cell = field.cell(px, pz);
      game.player.loadFrom({ x: px + 0.5, y: cell ? cell.floor : game.layout.world.level(px, pz), z: pz + 0.5, health: 100 });
      game.caveExplorer.update();
    };
    const levelOf = (px, pz) => field.cell(px, pz) ?? { floor: game.layout.world.level(px, pz), slope: -1, outside: true };
    /** (from) から入口の外 steps マス先まで、空いた床をたどる道。坂では横へ動かない */
    const pathOut = (from, steps = 5, across = null) => {
      const goal = (c) => !field.cell(c.x, c.z) && (c.x - cave.entrance.x) * out[0] + (c.z - cave.entrance.z) * out[1] >= steps
        && (across === null || (c.x - cave.entrance.x) * out[1] + (c.z - cave.entrance.z) * out[0] === across);
      const key = (c) => `${c.x},${c.z}`;
      const seen = new Map([[key(from), null]]);
      const queue = [from];
      while (queue.length) {
        const c = queue.shift();
        if (goal(c)) {
          const list = [];
          for (let at = c; at; at = seen.get(key(at))) list.unshift(at);
          return list;
        }
        const here = levelOf(c.x, c.z);
        DIRS.forEach(([dx, dz], dir) => {
          const n = { x: c.x + dx, z: c.z + dz };
          if (seen.has(key(n))) return;
          const next = field.cell(n.x, n.z);
          const outside = !next && Boolean(here.outside || here.open);
          if (!next && !outside) return;
          if ((here.slope >= 0 || (next?.slope ?? -1) >= 0) && dir % 2 !== outDir % 2) return;
          if (outside && (factory.grid.get(n.x, n.z) || factory.terrainSlope(n.x, n.z) >= 0 || (here.open && dir !== outDir))) return;
          if (field.nodeAt(n.x, n.z) || [0, 1, 2].some((up) => factory.space.get(n.x, levelOf(n.x, n.z).floor + up, n.z))) return;
          seen.set(key(n), c);
          queue.push(n);
        });
      }
      return null;
    };
    /** 建築画面と同じ計算（piecesOnGround・checkPieces）でベルトを敷く。中のマスは中から、外のマスは外から */
    const layBelt = (path, type = 'belt_mk1') => {
      const { buildMode } = game;
      if (path.length < 2) return [`道が短すぎます: ${JSON.stringify(path)}`];
      const dirs = path.map((c, i) => {
        const a = path[i + 1] ? c : path[i - 1];
        const b = path[i + 1] ?? c;
        return DIRS.findIndex(([dx, dz]) => dx === Math.sign(b.x - a.x) && dz === Math.sign(b.z - a.z));
      });
      const split = path.findIndex((c) => !field.cell(c.x, c.z));
      const parts = [[0, split < 0 ? path.length : split, true], [split < 0 ? path.length : split, path.length, false]];
      const bad = [];
      for (const [from, to, inside] of parts) {
        if (to <= from) continue;
        const cells = path.slice(from, to);
        stand(inside ? path[0].x : path[path.length - 1].x, inside ? path[0].z : path[path.length - 1].z);
        if (!buildMode.active) buildMode.enter();
        buildMode.select(type);
        const plan = buildMode.inLayer(() => {
          const pieces = buildMode.piecesOnGround(cells, dirs.slice(from, to), cells.map(() => -Infinity));
          buildMode.assignPipeLinks(buildMode.selectedDef, pieces);
          return buildMode.checkPieces(buildMode.selectedDef, pieces);
        });
        if (!plan.ok) bad.push(plan.reason);
        for (const piece of plan.pieces) {
          const result = factory.place(type, piece.x, piece.z, piece.rotation, null, { y: piece.y, shape: piece.shape });
          if (!result.ok) bad.push(`${piece.x},${piece.y},${piece.z}: ${result.reason}`);
        }
        buildMode.exit();
      }
      return bad;
    };
    const run = (seconds) => { for (let i = 0; i < seconds * factory.tps; i += 1) factory.tick(); };
    window.T = { game, factory, field, cave, DIRS, out, outDir, stand, levelOf, pathOut, layBelt, run };
  };
  await page.evaluate(async (url) => { window.SHAPES = await import(url); }, `${BASE}src/systems/shapes.js`);
  await page.evaluate(helpers);

  /* ---------------- 建築画面と、置ける物・置けない物 ---------------- */
  const mode = await page.evaluate(() => {
    const { game, factory, cave, stand, levelOf } = window.T;
    factory.creative = true;
    const room = cave.rooms[0];
    stand(room.x, room.z);
    game.toggleBuildMode();
    const { buildMode } = game;
    const active = buildMode.active;
    buildMode.select('constructor');
    const cursor = buildMode.cursorFromGround({ x: room.x + 0.5, y: cave.floorY, z: room.z + 0.5 });
    const check = (type, x = room.x - 1, z = room.z - 1, y = cave.floorY) => factory.checkPlacement(type, x, z, 0, { y });
    const forbidden = ['hub_large', 'space_elevator', 'base_terminal', 'rail', 'truck_route', 'truck', 'freight_station', 'truck_terminal'].filter((id) => game.data.buildings.has(id));
    const reasons = Object.fromEntries(forbidden.map((id) => [id, check(id)]));
    const ramp = [...cave.cells].map(([key, cell]) => ({ x: Math.round(key / 67108864), z: key - Math.round(key / 67108864) * 67108864, cell })).filter((entry) => entry.cell.slope >= 0);
    const middle = ramp.find((entry) => !entry.cell.open) ?? ramp[0];
    const corridor = [...cave.cells].map(([key, cell]) => ({ x: Math.round(key / 67108864), z: key - Math.round(key / 67108864) * 67108864, cell })).find((entry) => entry.cell.room === null && entry.cell.slope < 0 && !entry.cell.open);
    const tall = (y, spot) => factory.checkPlacement('storage_small', spot.x, spot.z, 0, { y });
    const rock = [cave.bounds.x0, cave.bounds.z0];
    const result = {
      active,
      cursorY: cursor.y,
      floorY: cave.floorY,
      machine: check('constructor'),
      wall: check('wall'),
      block: check('foundation', room.x, room.z, cave.floorY + 1),
      forbidden: reasons,
      onRamp: { storage: factory.checkPlacement('storage_small', middle.x, middle.z, 0, { y: middle.cell.floor }), block: factory.checkPlacement('foundation', middle.x, middle.z, 0, { y: middle.cell.floor + 1 }), pole: factory.checkPlacement('power_pole', middle.x, middle.z, 0, { y: middle.cell.floor }) },
      ceiling: { under: tall(corridor.cell.ceil - 1, corridor), over: tall(corridor.cell.ceil, corridor), blockOver: factory.checkPlacement('foundation', corridor.x, corridor.z, 0, { y: corridor.cell.ceil + 1 }) },
      rock: factory.checkPlacement('storage_small', ...rock, 0, { y: cave.floorY }),
      surface: levelOf(room.x, room.z).floor,
    };
    buildMode.exit();
    return result;
  });
  check('中で建築モードになり、床の高さに置く所が出る', mode.active && mode.cursorY === mode.floorY, mode);
  check('設備・壁・ブロックを床に置ける', mode.machine.ok && mode.wall.ok && mode.block.ok, mode);
  check('Hub・軌道エレベーター・拠点端末・線路・トラックは置けない', Object.keys(mode.forbidden).length >= 5 && Object.values(mode.forbidden).every((entry) => !entry.ok && entry.reason.includes('洞窟の中には置けません')), mode.forbidden);
  check('入口の坂に、倉庫・ブロック・電柱は置けない', Object.values(mode.onRamp).every((entry) => !entry.ok), mode.onRamp);
  check('天井の下までしか置けない', mode.ceiling.under.ok && !mode.ceiling.over.ok && !mode.ceiling.blockOver.ok, mode.ceiling);
  check('岩の中には置けない', !mode.rock.ok, mode.rock);

  /* ---------------- 流れ1: 採掘機 → ベルト → 坂 → 外 ／ 流れ2: 採掘機 → 製錬炉 → ベルト → 外 ---------------- */
  const flow = await page.evaluate(() => {
    const { game, factory, field, cave, DIRS, out, outDir, stand, levelOf, pathOut, layBelt, run } = window.T;
    const log = [];
    const smeltable = ['iron_ore', 'copper_ore'];
    const near = [...cave.nodes].sort((a, b) => cave.distances.get(a.x * 67108864 + a.z) - cave.distances.get(b.x * 67108864 + b.z));
    const nodes = near.filter((node) => smeltable.includes(node.resource));
    const spare = near.filter((node) => !nodes.includes(node));
    const [first, second] = [...nodes, ...spare].length > 1 ? [spare[0] ?? nodes[1], nodes[0]] : [nodes[0], nodes[0]];
    const place = (type, x, z, rotation, options) => {
      const result = factory.place(type, x, z, rotation, null, options);
      if (!result.ok) log.push(`${type} ${x},${z}: ${result.reason}`);
      return result.building;
    };
    /** 搬出口の前から外まで道が通る向きで採掘機を置く */
    const miner = (node) => {
      for (let rotation = 0; rotation < 4; rotation += 1) {
        const result = factory.checkPlacement('miner', node.x, node.z, rotation, { y: cave.floorY });
        if (!result.ok) { log.push(`miner: ${result.reason}`); return null; }
        const building = place('miner', node.x, node.z, rotation, { y: cave.floorY });
        const blocked = factory.blockedPorts(building);
        const next = outCell(building);
        const ahead = [0, 1, 2, 3].every((n) => field.cell(next.x + Math.sign(next.x - node.x - 0.5) * n * (next.z === node.z || next.z === node.z + 1 ? 1 : 0), next.z + Math.sign(next.z - node.z - 0.5) * n * (next.x === node.x || next.x === node.x + 1 ? 1 : 0)));
        if (!blocked.length && ahead && pathOut(next)) return building;
        factory.remove(building.id);
      }
      return null;
    };
    const { worldPorts, portOutsideCell } = window.SHAPES;
    const chests = [];
    /** 外の倉庫を先に置いて、そこまでの道を返す */
    const pathToBox = (from) => {
      for (let steps = 4; steps <= 24; steps += 1) {
        for (const across of [0, 2, -2, 4, -4, 6, -6, 9, -9]) {
          const path = pathOut(from, steps, across);
          if (path && outside(path)) return path;
        }
      }
      log.push('外に倉庫を置けません');
      return pathOut(from);
    };
    const outside = (path) => {
      const end = path[path.length - 1];
      const before = path[path.length - 2];
      const def = game.data.buildings.get('storage');
      const toward = DIRS.findIndex(([dx, dz]) => dx === end.x - before.x && dz === end.z - before.z);
      const y = factory.groundTop(end.x, end.z);
      let box = null;
      for (let rotation = 0; rotation < 4; rotation += 1) {
        for (let dx = -3; dx <= 3; dx += 1) {
          for (let dz = -3; dz <= 3 && !box; dz += 1) {
            const probe = { x: end.x + dx, y, z: end.z + dz, rotation };
            const fits = worldPorts(def, probe).some((p) => p.kind === 'item' && p.io === 'in' && portOutsideCell(p).x === end.x && portOutsideCell(p).z === end.z && (p.side + 2) % 4 === toward);
            const covers = path.some((c) => c.x >= probe.x && c.x < probe.x + (rotation % 2 ? 3 : 2) && c.z >= probe.z && c.z < probe.z + (rotation % 2 ? 2 : 3));
            if (fits && !covers && factory.checkPlacement('storage', probe.x, probe.z, rotation, { y }).ok) box = place('storage', probe.x, probe.z, rotation, { y });
          }
        }
      }
      if (box) chests.push(box.id);
      return box;
    };
    const outCell = (building) => { const { x, z } = portOutsideCell(worldPorts(game.data.buildings.get(building.typeId), building).find((p) => p.kind === 'item' && p.io === 'out')); return { x, z }; };

    const one = miner(first);
    one.startupTicks = 0;

    const two = miner(second);
    two.startupTicks = 0;
    // 採掘機の搬出口の先に2マスのベルト、その先に製錬炉
    const start = outCell(two);
    const dirTwo = DIRS.findIndex(([dx, dz]) => { const c = outCell(two); return !factory.space.get(c.x, cave.floorY, c.z) && factory.space.get(c.x - dx, cave.floorY, c.z - dz) === two.id; });
    const [sx, sz] = DIRS[dirTwo];
    place('belt_mk1', start.x, start.z, dirTwo, { y: cave.floorY });
    let furnace = null;
    const tried = [];
    for (let rotation = 0; rotation < 4 && !furnace; rotation += 1) {
      for (let ox = -2; ox <= 1 && !furnace; ox += 1) {
        for (let oz = -2; oz <= 1 && !furnace; oz += 1) {
          const probe = { typeId: 'smelter', x: start.x + sx + ox, z: start.z + sz + oz, y: cave.floorY, rotation };
          const input = worldPorts(game.data.buildings.get('smelter'), probe).find((p) => p.kind === 'item' && p.io === 'in');
          const cell = portOutsideCell(input);
          if (cell.x !== start.x || cell.z !== start.z || (input.side + 2) % 4 !== dirTwo) continue;
          const spot = factory.checkPlacement('smelter', probe.x, probe.z, rotation, { y: cave.floorY });
          if (!spot.ok) tried.push(spot.reason);
          if (!spot.ok) continue;
          furnace = place('smelter', probe.x, probe.z, rotation, { y: cave.floorY });
        }
      }
    }
    if (!furnace) throw new Error(`製錬炉を置けません: ${JSON.stringify({ tried, dirTwo, start, log })}`);
    factory.setRecipe(furnace, second.resource === 'copper_ore' ? 'copper_ingot' : 'iron_ingot');
    const pathTwo = pathToBox(outCell(furnace));
    if (!pathTwo) log.push('2本目の道がありません');
    log.push(...layBelt(pathTwo));

    const pathOne = pathToBox(outCell(one));
    log.push(...layBelt(pathOne));

    // 電気: 外の発電機から、入口を通して電柱と電線で中へ
    const free = (x, z) => [[x - 1, z - 1], [x, z - 1], [x - 1, z], [x, z]].every(([cx, cz]) => !factory.space.get(cx, levelOf(cx, cz).floor, cz));
    const side = [out[1], out[0]];
    const top = { x: cave.entrance.x + out[0] * 3 + side[0] * 5, z: cave.entrance.z + out[1] * 3 + side[1] * 5 };
    let generator = null;
    for (let i = 0; i < 12 && !generator; i += 1) {
      const gx = top.x + side[0] * i + out[0] * 3;
      const gz = top.z + side[1] * i + out[1] * 3;
      const y = factory.baseLevelFor(game.data.buildings.get('biomass_burner'), gx, gz, 0);
      if (factory.checkPlacement('biomass_burner', gx, gz, 0, { y }).ok) generator = place('biomass_burner', gx, gz, 0, { y });
    }
    generator.fuelEnergy = 1e9;
    const poles = [];
    const addPole = (x, z, inside) => {
      const y = factory.inLayer(inside, () => factory.vertexLevel(x, z));
      const result = factory.checkPlacement('power_pole', x, z, 0, { y });
      return result.ok ? place('power_pole', x, z, 0, { y }) : null;
    };
    const wire = (a, b) => factory.place('power_wire', 0, 0, 0, null, { ends: [a.id, b.id] });
    // 坂の上の外側（人の通る所の脇）
    let last = null;
    for (let i = 0; i < 49 && !last; i += 1) {
      const [forward, across] = [1 + Math.floor(i / 7), [0, 1, -1, 2, -2, 3, -3][i % 7]];
      last ??= addPole(cave.entrance.x + out[0] * forward + side[0] * across, cave.entrance.z + out[1] * forward + side[1] * across, false);
    }
    poles.push(last);
    const link = wire(generator, last);
    if (!link.ok) log.push(`発電機の電線: ${link.reason}`);
    // 中は、道の順に、いちばん遠くまで岩に当たらずに届く所へ立てていく
    const walkIn = [...pathTwo].reverse().filter((c) => field.cell(c.x, c.z) && field.cell(c.x, c.z).slope < 0);
    const targets = [two, furnace];
    let rockReason = null;
    let at = 0;
    while (at < walkIn.length - 1 && poles.length < 40) {
      let placed = null;
      for (let i = walkIn.length - 1; i > at && !placed; i -= 1) {
        for (const [dx, dz] of [[2, 0], [-1, 0], [0, 2], [0, -1], [2, 2], [-1, -1]]) {
          const spot = { x: walkIn[i].x + dx, z: walkIn[i].z + dz };
          if (!free(spot.x, spot.z)) continue;
          const pole = addPole(spot.x, spot.z, true);
          if (!pole) continue;
          const joined = wire(last, pole);
          if (joined.ok) { placed = { pole, i }; break; }
          if (joined.reason?.includes('岩')) rockReason = joined.reason;
          factory.remove(pole.id);
        }
      }
      if (!placed) break; // 残りは connect が続きを立てる
      last = placed.pole;
      poles.push(last);
      at = placed.i;
      if (targets.every((target) => factory.checkPlacement('power_wire', 0, 0, 0, { ends: [last.id, target.id] }).ok)) break;
    }
    // 残りの設備は、近い電柱からつなぐ。届かなければ、設備の近くに電柱を足す
    const connect = (target) => {
      for (const pole of [...poles].reverse()) if (wire(pole, target).ok) return true;
      const route = pathOut({ x: target.x + 2, z: target.z }, 1) ?? pathOut({ x: target.x - 1, z: target.z }, 1) ?? pathOne;
      const reach = [];
      for (const c of route) for (const [dx, dz] of [[0, 0], [1, 1], [2, 0], [0, 2], [-1, 0], [0, -1]]) reach.push([c.x + dx, c.z + dz]);
      for (let depth = 0; depth < 12; depth += 1) {
        for (const [x, z] of reach) {
          if (!field.cell(x, z) || !free(x, z)) continue;
          const pole = addPole(x, z, true);
          if (!pole) continue;
          const from = [...poles].reverse().find((other) => factory.checkPlacement('power_wire', 0, 0, 0, { ends: [other.id, pole.id] }).ok);
          if (from && (factory.checkPlacement('power_wire', 0, 0, 0, { ends: [pole.id, target.id] }).ok)) {
            wire(from, pole);
            poles.push(pole);
            return wire(pole, target).ok;
          }
          factory.remove(pole.id);
        }
        // もう1本先まで伸ばす: 今の電柱から届く、設備にいちばん近い所
        let best = null;
        for (const [x, z] of reach) {
          if (!field.cell(x, z) || !free(x, z)) continue;
          const distance = Math.hypot(x - target.x, z - target.z);
          if (best && distance >= best.distance) continue;
          const pole = addPole(x, z, true);
          if (!pole) continue;
          const from = [...poles].reverse().find((other) => factory.checkPlacement('power_wire', 0, 0, 0, { ends: [other.id, pole.id] }).ok);
          factory.remove(pole.id);
          if (from) best = { x, z, distance, from };
        }
        if (!best) return false;
        const pole = addPole(best.x, best.z, true);
        wire(best.from, pole);
        poles.push(pole);
      }
      return false;
    };
    for (const target of [two, furnace, one]) if (!connect(target)) log.push(`${target.typeId} に電線が届きません`);
    factory.creative = false; // クリエイティブでは電気が要らないので、止めてから動かす
    run(Math.max(pathOne.length, pathTwo.length) * 2 + 60);
    window.F = { one: one.id, two: two.id, furnace: furnace.id, chests, link: null, pathOne, pathTwo };
    const slopes = [...factory.buildings.values()].filter((b) => b.shape?.slope).length;
    const lifts = [...factory.buildings.values()].filter((b) => b.shape?.lift).length;
    return { log, first: first.resource, second: second.resource, lengths: [pathOne.length, pathTwo.length], slopes, lifts, poles: poles.length, rockReason, boxes: chests.map((id) => factory.buildings.get(id).storage), powered: [one, two, furnace].map((b) => b.powered) };
  }).catch((error) => ({ log: [error.message], boxes: [{}, {}], powered: [] }));
  console.log(`     ${flow.first} ${flow.lengths?.[0]}マス、${flow.second} ${flow.lengths?.[1]}マス、坂ベルト ${flow.slopes}、リフト ${flow.lifts}、電柱 ${flow.poles}`);
  check('設備・ベルト・電線を全部置けた', !flow.log.length, flow.log);
  check('外の発電機から、入口を通して中の設備に電気が届く', flow.powered.length === 3 && flow.powered.every(Boolean), flow.powered);
  check('坂はリフトなしの坂ベルトで上る', flow.slopes >= 2 && flow.lifts === 0, flow);
  check('流れ1: 掘った鉱石が外の倉庫へ届く', (flow.boxes[1]?.[flow.first] ?? 0) > 0, flow.boxes);
  check('流れ2: 中で溶かしたインゴットが外の倉庫へ届く', Object.entries(flow.boxes[0] ?? {}).some(([item, amount]) => item.endsWith('_ingot') && amount > 0), flow.boxes);

  /* ---------------- 建築画面を、画面の操作で使う ---------------- */
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.evaluate(() => {
    const { game, factory, cave, stand } = window.T;
    factory.creative = true;
    // 何も建っていない鉱石のそばに立つ
    const south = (entry) => game.layout.world.caves.cell(entry.x, entry.z - 3); // 画面の上の方（メニューに隠れない所）に鉱石が来るように、南に立つ
    const node = cave.nodes.find((entry) => !factory.minerOnNode(entry.id) && south(entry));
    window.N = node;
    const spot = { x: node.x, z: node.z - 3 };
    stand(spot.x, spot.z);
    game.hud.toast = () => {};
    game.toggleBuildMode();
  });
  await page.waitForTimeout(1500);
  const pointOf = (x, y, z) => page.evaluate(([px, py, pz]) => {
    const { game } = window;
    const at = game.renderer.effects.project({ x: px, y: py, z: pz });
    const rect = game.canvas.getBoundingClientRect();
    return { x: at.x + rect.left, y: at.y + rect.top };
  }, [x, y, z]);
  const node = await page.evaluate(() => ({ ...window.N, floorY: window.cave?.floorY ?? window.T.cave.floorY }));
  await page.evaluate(() => window.game.buildMode.select('miner'));
  const target = await pointOf(node.x + 1, node.floorY, node.z + 1);
  await page.mouse.move(target.x, target.y);
  await page.waitForTimeout(300);
  const ghost = await page.evaluate(() => ({ cursor: window.game.buildMode.cursor && { ...window.game.buildMode.cursor, raw: null }, check: window.game.buildMode.lastCheck }));
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/b1-miner.png` });
  await page.mouse.click(target.x, target.y);
  await page.waitForTimeout(300);
  const mined = await page.evaluate(() => ({ miner: window.game.factory.minerOnNode(window.N.id)?.y ?? null, floorY: window.T.cave.floorY }));
  check('建築画面で鉱石を押すと、採掘機が吸い付いて置ける', ghost.cursor?.snapped === 'node' && mined.miner === mined.floorY, { ghost, mined });
  await page.evaluate(() => window.game.buildMode.toggleRemoveMode());
  const body = await pointOf(node.x + 1, node.floorY + 1, node.z + 1);
  await page.mouse.move(body.x, body.y);
  await page.waitForTimeout(200);
  await page.mouse.click(body.x, body.y);
  await page.waitForTimeout(500);
  const gone = await page.evaluate(() => {
    const { factory, cave } = window.T;
    return { miner: Boolean(factory.minerOnNode(window.N.id)), again: factory.checkPlacement('miner', window.N.x, window.N.z, 0, { y: cave.floorY }) };
  });
  check('撤去すると、鉱石が元に戻ってまた置ける', !gone.miner && gone.again.ok, gone);
  await page.evaluate(() => window.game.buildMode.exit());

  /* ---------------- 岩・地上との関係 ---------------- */
  const around = await page.evaluate(() => {
    const { game, factory, field, cave, stand, levelOf } = window.T;
    const { world } = game.layout;
    // 岩をはさんだ2つの空間に電柱を立てて、直接つなぐ
    const [a, b] = cave.rooms;
    const pole = (room) => { for (let d = 0; d < 6; d += 1) { const r = factory.place('power_pole', room.x + d, room.z, 0, null, { y: cave.floorY }); if (r.ok) return r.building; } return null; };
    const rock = (() => {
      for (const from of cave.rooms) for (const to of cave.rooms) {
        const far = Math.hypot(from.x - to.x, from.z - to.z);
        if (from === to || far > 90) continue;
        const [p, q] = [pole(from), pole(to)];
        const result = p && q ? factory.checkPlacement('power_wire', 0, 0, 0, { ends: [p.id, q.id] }) : null;
        for (const entry of [p, q]) if (entry) factory.remove(entry.id);
        if (result && !result.ok) return result.reason;
      }
      return null;
    })();
    // 洞窟の真上の山に、今までどおり置ける
    let above = null;
    for (const { x, z } of cave.rooms.flatMap((room) => [-4, -2, 0, 2, 4].map((d) => ({ x: room.x + d, z: room.z })))) {
      const y = world.level(x, z);
      const check = factory.checkPlacement('storage_small', x, z, 0, { y });
      if (!check.ok) continue;
      const top = factory.place('storage_small', x, z, 0, null, { y }).building;
      const under = factory.checkPlacement('storage_small', x, z, 0, { y: cave.floorY });
      const both = under.ok ? factory.place('storage_small', x, z, 0, null, { y: cave.floorY }).building : null;
      above = { y, inCave: Boolean(top.inCave), under: under.ok, grid: factory.grid.get(x, z)?.refId === top.id, caveGrid: factory.inLayer(true, () => factory.grid.get(x, z)?.refId === both?.id), ground: factory.groundLevel(x, z) === y };
      factory.remove(top.id);
      above.kept = Boolean(both) && factory.buildings.has(both.id) && !factory.grid.get(x, z);
      if (both) factory.remove(both.id);
      if (above.under) break;
    }
    // パイプも坂を通る
    const pipes = (() => {
      const [ox, oz] = window.T.out;
      const side = [oz, ox];
      const columns = [-1, 0, 1].map((k) => [cave.entrance.x + side[0] * k, cave.entrance.z + side[1] * k]);
      // 坂の3列のうち、ベルトの通っていない列
      const lines = columns.map(([x, z]) => Array.from({ length: 12 }, (_, n) => ({ x: x - ox * n, z: z - oz * n })).filter((c) => field.cell(c.x, c.z)?.slope >= 0));
      const inside = lines.find((line) => line.length && line.every((c) => !factory.space.get(c.x, field.cell(c.x, c.z).floor, c.z)));
      if (!inside) return { none: true };
      stand(inside[inside.length - 1].x, inside[inside.length - 1].z);
      const bad = window.T.layBelt(inside, 'pipe_mk1');
      return { bad, count: inside.length };
    })();
    // 地上から見ても、入口の穴には設備を置けない
    const pit = [...cave.cells].map(([key, cell]) => { const x = Math.round(key / 67108864); return { x, z: key - x * 67108864, cell }; }).filter((entry) => entry.cell.open);
    const overPit = pit.map((c) => factory.checkPlacement('storage_small', c.x, c.z, 0, { y: world.level(c.x, c.z) }).ok || factory.checkPlacement('storage_small', c.x, c.z, 0, { y: c.cell.floor }).ok);
    return { rock, above, pipes, overPit: overPit.some(Boolean), a: a.id, b: b.id, level: levelOf(a.x, a.z).floor };
  });
  check('電線は岩を突き抜けてつなげない', around.rock?.includes('岩'), around.rock);
  check('真上の山には今までどおり置け、下の洞窟の物とは別になる', around.above && !around.above.inCave && around.above.under && around.above.grid && around.above.caveGrid && around.above.ground && around.above.kept, around.above);
  check('パイプも入口の坂を通せる', around.pipes && !around.pipes.none && !around.pipes.bad.length, around.pipes);
  check('入口の穴に、ベルト・パイプ以外は置けない', !around.overPit, around);

  /* ---------------- セーブと読み込み ---------------- */
  const before = await page.evaluate(() => {
    const { game, factory, cave, stand } = window.T;
    factory.creative = false;
    stand(window.F.pathTwo[0].x, window.F.pathTwo[0].z);
    const text = game.saveSystem.exportText();
    window.localStorage.setItem('cave-building-ids', JSON.stringify(window.F.chests));
    return { text, count: factory.buildings.size, inCave: [...factory.buildings.values()].filter((entry) => entry.inCave).length, entrance: cave.entrance, stored: factory.buildings.get(window.F.chests[0]).storage };
  });
  if (SAVE) fs.writeFileSync(SAVE, before.text);
  await page.evaluate(async (text) => { window.name = 'reloading'; window.game.switchWorld({ size: 'huge', seed: 12345, generator: 5, tutorial: false }, text); }, before.text).catch(() => {});
  await page.waitForLoadState('load');
  await page.waitForTimeout(2500);
  await ready();
  await page.evaluate(async (url) => { window.SHAPES = await import(url); }, `${BASE}src/systems/shapes.js`);
  await page.evaluate(helpers);
  const after = await page.evaluate(() => {
    const { factory, cave, run } = window.T;
    const chest = factory.buildings.get(JSON.parse(window.localStorage.getItem('cave-building-ids'))[0]);
    const total = () => Object.values(chest?.storage ?? {}).reduce((sum, amount) => sum + amount, 0);
    const start = total();
    for (const building of factory.buildings.values()) if (building.typeId === 'biomass_burner') building.fuelEnergy = 1e9;
    run(20);
    return { count: factory.buildings.size, inCave: [...factory.buildings.values()].filter((entry) => entry.inCave).length, entrance: cave.entrance, gained: total() - start };
  });
  check('読み込んでも、洞窟の中の工場がそのまま残る', after.count === before.count && after.inCave === before.inCave && JSON.stringify(after.entrance) === JSON.stringify(before.entrance), { before: { ...before, text: null }, after });
  check('読み込んだあとも、外の倉庫へ届き続ける', after.gained > 0, after);

  await browser.close();
  check('エラーなし', !errors.length, errors);
  console.log(fails ? `${fails} 件失敗` : 'すべて成功');
  process.exit(fails ? 1 : 0);
})();
