// 設備のベルトの出入口が、高さ1ブロックの穴になっていること（2.99.0）。使い方: python3 -m http.server 8765 を起動してから node tests/port-holes.js
// Playwright が必要です。1つでも失敗したら終了コード 1。OUT_DIR を付けると画面も保存する
const { chromium, devices } = require('playwright');
const BASE = process.env.BASE_URL || 'http://localhost:8765/';
const OUT = process.env.OUT_DIR;
let failed = 0;
const check = (name, ok, info = '') => { if (!ok) failed += 1; console.log(`${ok ? 'OK  ' : 'NG  '} ${name} ${ok ? '' : JSON.stringify(info)}`); };

const run = async (browser, screen, options) => {
  const page = await (await browser.newContext({ ...options, serviceWorkers: 'block' })).newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('https://fonts.**', (route) => route.abort());
  // 決まった場所の地形を使うので、前の地形（生成5）のワールドで確かめる
  await page.route('**/worldSession.js', async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, body: (await response.text()).replace(/settings\.generator \?\? \d+/, 'settings.generator ?? 5') });
  });
  await page.goto(`${BASE}index.html?title=0&seed=12345&creative=1&tutorial=0`);
  await page.waitForFunction(() => window.game?.hud && game.player && game.renderer?.impostors?.ready, null, { timeout: 90000 });

  // 1. どの設備も、口の範囲（高さ1ブロック、低い設備は0.84）に本体の三角形が残っていない
  const holes = await page.evaluate(async () => {
    const { hasBeltPorts, holeHeight, modelScale } = await import('./src/render/portHoles.js');
    const { worldPorts } = await import('./src/systems/shapes.js');
    const { DIRS } = await import('./src/world/directions.js');
    const { renderer, data } = game;
    game.loadGuard.config.sustainSeconds = 1e9;
    game.frameScheduler.stop();
    // 本体の三角形を口の範囲で切り、範囲の中に残る面積を足す
    const blocked = (root, def, port) => {
      const { x: dx, z: dz } = DIRS[port.side];
      const face = [port.x + 0.5 - def.size.width / 2 + dx * 0.5, port.z + 0.5 - def.size.depth / 2 + dz * 0.5];
      const span = (at, dir) => (dir ? [Math.min(at, at - dir * 0.49), Math.max(at, at - dir * 0.49)] : [at - 0.41, at + 0.41]);
      const box = [span(face[0], dx), [port.y + 0.04, port.y + holeHeight(def) - 0.01], span(face[1], dz)];
      const { x, y, z } = modelScale(def);
      const scale = BABYLON.Matrix.Scaling(x, y, z);
      let area = 0;
      for (const mesh of root.getChildMeshes(false)) {
        const indices = mesh.getIndices();
        if (!indices?.length) continue;
        const world = mesh.computeWorldMatrix(true).multiply(scale);
        const positions = mesh.getVerticesData('position');
        const point = (i) => BABYLON.Vector3.TransformCoordinates(BABYLON.Vector3.FromArray(positions, i * 3), world).asArray();
        for (let i = 0; i < indices.length; i += 3) {
          let shape = [point(indices[i]), point(indices[i + 1]), point(indices[i + 2])];
          box.forEach((range, axis) => range.forEach((at, end) => {
            const sign = end ? 1 : -1;
            shape = shape.flatMap((u, k) => {
              const v = shape[(k + 1) % shape.length];
              const [du, dv] = [(u[axis] - at) * sign, (v[axis] - at) * sign];
              const cut = du > 0 !== dv > 0 ? [u.map((value, n) => value + (v[n] - value) * (du / (du - dv)))] : [];
              return du > 0 ? cut : [u, ...cut];
            });
          }));
          for (let k = 1; k + 1 < shape.length; k += 1) {
            const [p, q, r] = [shape[0], shape[k], shape[k + 1]].map((entry) => BABYLON.Vector3.FromArray(entry));
            area += BABYLON.Vector3.Cross(q.subtract(p), r.subtract(p)).length() / 2;
          }
        }
      }
      return area > 1e-4;
    };
    const result = { count: 0, low: [], bad: [], before: 0 };
    for (const def of data.buildings.values()) {
      if (!hasBeltPorts(def)) continue;
      result.count += 1;
      if (holeHeight(def) < 1) result.low.push(def.id);
      const factory = renderer.modelFactoryFor(def);
      const plain = factory?.(renderer.scene);
      const model = renderer.previewModel(def);
      for (const port of worldPorts(def, { x: 0, z: 0, y: 0, rotation: 0 }).filter((entry) => entry.kind === 'item')) {
        if (plain && blocked(plain.root, def, port)) result.before += 1;
        if (blocked(model.root, def, port)) result.bad.push(`${def.id}:${port.index}`);
      }
      plain?.root.dispose();
      model.root.dispose();
    }
    return result;
  });
  check(`${screen} 切り抜く前は、ふさがっている口がある`, holes.before > 10, holes);
  check(`${screen} ベルトの口がある設備の全部で、穴が開いている（${holes.count}種類）`, holes.count > 30 && holes.bad.length === 0, holes.bad);
  check(`${screen} 穴が1ブロックより低いのは、低い設備だけ`, holes.low.every((id) => ['container', 'cargo_platform', 'truck_terminal', 'road_terminal', 'tanker_terminal', 'collector', 'dispenser'].includes(id)), holes.low);

  // 2. 4つの向きのどれでも、ベルトがつながって品物が通る
  const flow = await page.evaluate(() => {
    const { factory, player } = game;
    const [px, pz] = [Math.floor(player.position.x), Math.floor(player.position.z)];
    let y = -Infinity;
    for (let i = -14; i < 15; i += 1) for (let j = -10; j < 11; j += 1) y = Math.max(y, factory.groundTop(px + i, pz + j));
    y += 6;
    for (let i = -14; i < 15; i += 1) for (let j = -10; j < 11; j += 1) factory.place('foundation', px + i, pz + j, 0, null, { free: true, y });
    const put = (id, x, z, rotation) => { const r = factory.place(id, x, z, rotation, null, { free: true, y }); return r.ok ? r.building : null; };
    const out = [];
    [[-10, 0], [-4, 0], [3, 0], [9, 0]].forEach(([dx, dz], rotation) => {
      const store = put('storage', px + dx, pz + dz, rotation);
      out.push({ rotation, store: store?.id });
    });
    window.T = { y, px, pz, put };
    return out;
  });
  const linked = await page.evaluate(async (stores) => {
    const { worldPorts, portOutsideCell } = await import('./src/systems/shapes.js');
    const { factory, data } = game;
    const result = [];
    for (const { store, rotation } of stores) {
      const building = factory.buildings.get(store);
      const ports = worldPorts(data.buildings.get('storage'), building);
      const input = portOutsideCell(ports.find((port) => port.io === 'in'));
      const output = portOutsideCell(ports.find((port) => port.io === 'out'));
      const a = T.put('belt_mk1', input.x, input.z, rotation);
      const b = T.put('belt_mk1', output.x, output.z, rotation);
      factory.conveyor.rebuild();
      a.items = [{ item: 'iron_plate', pos: 0.5 }];
      for (let i = 0; i < 600; i += 1) factory.conveyor.tick();
      result.push({ rotation, into: factory.conveyor.outLinks.get(a.id)?.[0]?.building.id === store, out: a.items.length === 0, b: Boolean(b) });
    }
    return result;
  }, flow);
  check(`${screen} 4つの向きのどれでも、穴の前のベルトから品物が入る`, linked.length === 4 && linked.every((entry) => entry.into && entry.out && entry.b), linked);

  if (OUT) {
    await page.evaluate(() => {
      const { cameraRig, player } = game;
      player.position.set(T.px, T.y, T.pz - 3);
      cameraRig.setDirection(0);
      cameraRig.zoom = cameraRig.targetZoom = 14;
      cameraRig.camera.target.set(T.px, T.y, T.pz);
      game.engine.getDeltaTime = () => 50;
      for (let i = 0; i < 20; i += 1) game.frame();
    });
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${OUT}/port-holes-${screen}.png` });
  }
  // 3. どの口も設備の外を向いている。ターミナルの燃料の口は、ベルトから燃料だけを受け取り、前のセーブで口の前に物があっても消えない
  const fuel = await page.evaluate(async () => {
    const { worldPorts, portOutsideCell } = await import('./src/systems/shapes.js');
    const { factory, data, saveSystem } = game;
    const inward = [];
    for (const def of data.buildings.values()) {
      for (const port of worldPorts(def, { x: 0, z: 0, y: 0, rotation: 0 })) {
        const cell = portOutsideCell(port);
        if (cell.x >= 0 && cell.x < def.size.width && cell.z >= 0 && cell.z < def.size.depth) inward.push(`${def.id}:${port.index}`);
      }
    }
    const item = data.config.vehicles.truck.fuels[0].item;
    const terminals = [];
    let blocker = null;
    [['road_terminal', 0], ['road_terminal', 1], ['tanker_terminal', 2], ['tanker_terminal', 3]].forEach(([id, rotation], i) => {
      const y = T.y + 6;
      const [x, z] = [T.px - 10 + (i % 2) * 11, T.pz - 8 + Math.floor(i / 2) * 9];
      for (let dx = -2; dx < 7; dx += 1) for (let dz = -2; dz < 7; dz += 1) factory.place('foundation', x + dx, z + dz, 0, null, { free: true, y });
      const terminal = factory.place(id, x, z, rotation, null, { free: true, y }).building;
      const port = worldPorts(data.buildings.get(id), terminal).find((entry) => entry.role === 'fuel');
      const cell = portOutsideCell(port);
      const belt = [0, 1, 2, 3].map((turn) => {
        const placed = factory.place('belt_mk1', cell.x, cell.z, turn, null, { free: true, y }).building;
        factory.conveyor.rebuild();
        if (placed && factory.conveyor.outLinks.get(placed.id)?.[0]?.building.id === terminal.id) return placed;
        if (placed) factory.remove(placed.id);
        return null;
      }).find(Boolean);
      if (!belt) { terminals.push({ id, rotation, belt: false }); return; }
      const send = (what) => {
        belt.items = [{ item: what, pos: 0.5 }];
        for (let k = 0; k < 300; k += 1) factory.conveyor.tick();
        return belt.items.length === 0;
      };
      terminals.push({ id, rotation, belt: true, fuel: send(item), amount: terminal.fuel?.amount, other: send('iron_plate') });
      belt.items = [];
      if (i === 0) {
        factory.remove(belt.id);
        blocker = factory.place('wall', cell.x, cell.z, 0, null, { free: true, y }).building?.id ?? factory.place('storage', cell.x, cell.z, 0, null, { free: true, y }).building?.id;
      }
    });
    // 貨物駅の液体の口: まわりと中のどこかにパイプを置いて、荷物用の入口と出口につながり、液体が通るか
    const stations = [0, 1, 2, 3].map((rotation) => {
      const y = T.y + 20 + rotation * 6;
      // 外周の丘の上には置けないので、丘の無い8×8を探す
      const spots = Array.from({ length: 121 }, (_, i) => [T.px - 24 + (i % 11) * 4, T.pz - 24 + Math.floor(i / 11) * 4]);
      const [x, z] = spots.find(([sx, sz]) => Array.from({ length: 64 }, (_, i) => factory.grid.get(sx + (i % 8), sz + Math.floor(i / 8))?.refId).every((id) => id !== 'border'));
      for (let dx = -9; dx < 10; dx += 1) for (let dz = -9; dz < 10; dz += 1) factory.place('foundation', x + dx, z + dz, 0, null, { free: true, y });
      const station = factory.place('freight_station', x, z, rotation, null, { free: true, y }).building;
      if (!station) return { rotation, placed: factory.checkPlacement('freight_station', x, z, rotation, { y, ignoreCost: true }).reason };
      const pipes = {};
      for (let dx = -9; dx < 10; dx += 1) for (let dz = -9; dz < 10; dz += 1) for (const turn of [0, 1]) {
        const pipe = factory.place('pipe_mk1', x + dx, z + dz, turn, null, { free: true, y }).building;
        if (!pipe) continue;
        factory.fluids.dirty = true;
        factory.fluids.rebuild();
        const hit = (factory.fluids.attachments.get(station.id) ?? []).find((entry) => entry.port.role !== 'fuel' && entry.network.cells.some((cell) => cell.buildingId === pipe.id) && !pipes[entry.port.io]);
        if (hit) { pipes[hit.port.io] = pipe.id; break; }
        factory.remove(pipe.id);
      }
      const network = (io) => { factory.fluids.dirty = true; factory.fluids.rebuild(); return factory.fluids.attachments.get(station.id).find((entry) => entry.port.role !== 'fuel' && entry.port.io === io)?.network; };
      station.stationMode = 'load';
      const into = network('in');
      if (into) Object.assign(into, { fluid: 'water', amount: into.capacity });
      for (let i = 0; i < 30; i += 1) factory.fluids.tick();
      const got = station.fluidIn?.amount ?? 0;
      station.fluidOut = { item: 'water', amount: 50 };
      for (let i = 0; i < 30; i += 1) factory.fluids.tick();
      return { rotation, placed: true, in: Boolean(pipes.in), out: Boolean(pipes.out), got, sent: 50 - (station.fluidOut?.amount ?? 0) };
    });
    const ids = [...factory.buildings.keys()].sort();
    const loaded = saveSystem.loadFromText(saveSystem.exportText(), { force: true });
    const after = [...game.factory.buildings.keys()].sort();
    return { inward, terminals, stations, blocker, loaded, kept: after.join() === ids.join(), counts: [ids.length, after.length] };
  });
  check(`${screen} どの口も設備の外を向いている`, fuel.inward.length === 0, fuel.inward);
  check(`${screen} ターミナルの燃料の口に、ベルトから燃料だけが入る`, fuel.terminals.length === 4 && fuel.terminals.every((entry) => entry.belt && entry.fuel && entry.amount === 1 && !entry.other), fuel.terminals);
  check(`${screen} 貨物駅の液体の入口と出口に、パイプがつながって液体が通る`, fuel.stations.length === 4 && fuel.stations.every((entry) => entry.in && entry.out && entry.got > 0 && entry.sent > 0), fuel.stations);
  check(`${screen} 口の前に物があるセーブを読み込んでも、何も消えない`, Boolean(fuel.blocker) && fuel.kept, fuel);

  check(`${screen} エラーが出ない`, errors.length === 0, errors);
  await page.close();
};

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  await Promise.all([
    run(browser, 'PC', { viewport: { width: 1000, height: 600 } }),
    run(browser, 'スマホ縦', devices['Pixel 7']),
    run(browser, 'スマホ横', devices['Pixel 7 landscape']),
  ]);
  await browser.close();
  process.exit(failed ? 1 : 0);
})();
