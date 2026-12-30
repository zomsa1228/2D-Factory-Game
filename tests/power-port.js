// 電線の接続口が、全設備で本体の面に付き、ベルト・液体の口と重ならないこと。使い方: python3 -m http.server 8765 を起動してから node tests/power-port.js
// Playwright が必要です。1つでも失敗したら終了コード 1
const { chromium } = require('playwright');
const BASE = process.env.BASE_URL || 'http://localhost:8765/';
let failed = 0;
const check = (name, ok, info = '') => { if (!ok) failed += 1; console.log(`${ok ? 'OK  ' : 'NG  '} ${name} ${ok ? '' : JSON.stringify(info)}`); };

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await (await browser.newContext({ viewport: { width: 640, height: 400 }, serviceWorkers: 'block' })).newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('https://fonts.**', (route) => route.abort());
  await page.goto(`${BASE}index.html?title=0&seed=12345&creative=1&tutorial=0`);
  await page.waitForFunction(() => window.game?.hud && game.player && game.renderer?.impostors?.ready, null, { timeout: 90000 });
  const result = await page.evaluate(async () => {
    const { connectorPoint, isPowerDef } = await import('./src/systems/power.js');
    const { buildGenericModel } = await import('./src/render/models.js');
    const { worldPorts } = await import('./src/systems/shapes.js');
    const { buildPowerConnectorModel } = await import('./src/render/powerModels.js');
    const { DIRS } = await import('./src/world/directions.js');
    const V = BABYLON.Vector3;
    const { factory, renderer, scene, player, data } = game;
    game.frameScheduler.stop();
    const out = { machines: [] };

    // 光る枠が受け口の本体を囲んでいる
    const { root } = buildPowerConnectorModel(scene);
    const span = (glowing) => {
      const boxes = root.getChildMeshes().filter((m) => (m.name === 'glow') === glowing).map((m) => { m.computeWorldMatrix(true); return m.getBoundingInfo().boundingBox; });
      return [Math.min(...boxes.map((b) => b.minimumWorld.y)), Math.max(...boxes.map((b) => b.maximumWorld.y))];
    };
    out.frame = span(true);
    out.body = span(false);
    root.dispose();

    for (const def of data.buildings.values()) {
      if (!isPowerDef(def)) continue;
      const make = renderer.modelFactoryFor(def);
      const model = make ? make(scene) : buildGenericModel(scene, def);
      renderer.fitModelToSize(model, def);
      const at = { x: 0, y: 0, z: 0, rotation: 0 };
      const point = connectorPoint(def, at);
      const dir = DIRS[point.side];
      const inward = new V(-dir.x, 0, -dir.z);
      const across = new V(-dir.z, 0, dir.x);
      const center = new V(def.size.width / 2, 0, def.size.depth / 2);
      const meshes = model.root.getChildMeshes().filter((m) => m.getTotalVertices() && m.isVisible && m.visibility > 0);
      model.root.position.copyFrom(center);
      for (const mesh of meshes) mesh.computeWorldMatrix(true);
      // 接続口の外から本体へ向けて線を飛ばし、碍子の先（面から 0.12）が本体に付いているか測る
      const gaps = [];
      for (const [u, v] of [[0, 0], [0.05, 0.08], [-0.05, 0.08], [0.05, -0.08], [-0.05, -0.08]]) {
        const start = new V(point.x, point.y + v, point.z).add(across.scale(u)).subtract(inward.scale(4));
        const ray = new BABYLON.Ray(start, inward, 12);
        let near = Infinity;
        for (const mesh of meshes) { const hit = ray.intersectsMesh(mesh, false); if (hit.hit) near = Math.min(near, hit.distance); }
        gaps.push(Math.round((near - 4 - 0.12) * 100) / 100);
      }
      // ベルトの口（幅 0.98・高さ 1.13・奥行き 0.5）と液体の口（幅 0.46・高さ 0.74）を避けている
      const inset = Math.abs(dir.x ? point.x - center.x : point.z - center.z) - (dir.x ? def.size.width : def.size.depth) / 2;
      const hits = (def.ports?.length ? worldPorts(def, at).filter((p) => p.side === point.side).filter((p) => {
        const side = Math.abs(dir.x ? p.z + 0.5 - point.z : p.x + 0.5 - point.x);
        const item = p.kind !== 'fluid';
        return side < (item ? 0.49 : 0.23) + 0.19 && point.y - 0.235 < (item ? 1.13 : 0.74) && inset > -0.62;
      }) : []).length;
      // 向きを変えても、本体と一緒に回る
      let turned = 0;
      for (let rotation = 0; rotation < 4; rotation += 1) {
        const p = connectorPoint(def, { ...at, rotation });
        const swap = rotation % 2;
        const c = new V((swap ? def.size.depth : def.size.width) / 2, 0, (swap ? def.size.width : def.size.depth) / 2);
        const want = V.TransformCoordinates(new V(point.x, point.y, point.z).subtract(center), BABYLON.Matrix.RotationY((rotation * Math.PI) / 2)).add(c);
        turned = Math.max(turned, V.Distance(want, new V(p.x, p.y, p.z)));
      }
      out.machines.push({ id: def.id, name: def.name, own: Boolean(def.powerPort), gaps, hits, turned });
      model.root.dispose();
    }

    // 電線の端が接続口に来る
    const x = Math.floor(player.position.x);
    const z = Math.floor(player.position.z);
    let y = -Infinity;
    for (let i = -8; i < 9; i += 1) for (let j = -8; j < 9; j += 1) y = Math.max(y, factory.groundTop(x + i, z + j));
    y += 6;
    for (let i = -8; i < 9; i += 1) for (let j = -8; j < 9; j += 1) factory.place('foundation', x + i, z + j, 0, null, { free: true, y });
    const machine = factory.place('smelter', x, z, 1, null, { free: true, y });
    const pole = factory.place('power_pole', x + 5, z + 5, 0, null, { free: true, y });
    const wireId = [...data.buildings.values()].find((d) => d.kind === 'wire' && !d.hose).id;
    const wire = machine.ok && pole.ok ? factory.place(wireId, 0, 0, 0, null, { free: true, ends: [pole.building.id, machine.building.id] }) : null;
    const want = machine.ok ? connectorPoint(data.buildings.get('smelter'), machine.building) : null;
    const end = wire?.building?.path?.[1];
    out.wire = end ? Math.hypot(end.x - want.x, end.y - want.y, end.z - want.z) : [machine.reason, pole.reason, wire?.reason];
    return out;
  });
  check('光る枠が受け口を囲む', result.frame[0] <= result.body[0] && result.frame[1] >= result.body[1] && Math.abs(result.frame[0] + result.frame[1] - result.body[0] - result.body[1]) < 0.02, [result.frame, result.body]);
  for (const m of result.machines) {
    check(`${m.name}（${m.id}）: 本体に付き、口と重ならず、向きどおりに回る`, m.own && m.gaps.every((g) => Math.abs(g) <= 0.06) && !m.hits && m.turned < 0.001, m);
  }
  check('電線の端が接続口に来る', result.wire === 0 || result.wire < 0.001, result.wire);
  check('エラーなし', !errors.length, errors);
  await browser.close();
  process.exit(failed ? 1 : 0);
})();
