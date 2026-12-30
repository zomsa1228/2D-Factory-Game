// 手と持ち物の合い方（一人称の指が柄に埋まらない・銃を持つ手の向きと手首・三人称の両手が柄と先台に届く）。
// 使い方: python3 -m http.server 8765 を起動してから node tests/hand-grip.js
// Playwright が必要です。1つでも失敗したら終了コード 1
const { chromium } = require('playwright');
const BASE = process.env.BASE_URL || 'http://localhost:8765/';

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  let fails = 0;
  const check = (name, ok, extra = '') => { console.log(`${ok ? 'OK  ' : 'FAIL'} ${name} ${ok ? '' : JSON.stringify(extra)}`); if (!ok) fails += 1; };
  const errors = [];
  const page = await (await browser.newContext({ viewport: { width: 320, height: 320 }, serviceWorkers: 'block' })).newPage();
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('https://fonts.**', (route) => route.abort());
  await page.goto(`${BASE}index.html?title=0&seed=12345&creative=1&tutorial=0`);
  await page.waitForFunction(() => window.game?.hud && window.game.player && window.game.frameScheduler, null, { timeout: 90000 });
  await page.waitForTimeout(3000);
  await page.keyboard.press('Shift');
  await page.evaluate(() => {
    const { game } = window;
    if (game.loadGuard?.config) game.loadGuard.config.sustainSeconds = 1e9;
    game.frameScheduler.stop();
    game.engine.getDeltaTime = () => 25;
    game.scene.render = () => {};
    window.step = (n = 1) => { for (let i = 0; i < n; i += 1) game.frame(); };
    const nodes = {};
    for (const node of game.playerModel.root.getDescendants(false)) nodes[node.name] ??= node;
    window.at = (name) => { nodes[name].computeWorldMatrix(true); return nodes[name].getAbsolutePosition().clone(); };
    const setWeapon = game.playerModel.setWeapon.bind(game.playerModel);
    game.playerModel.setWeapon = (id, model) => { window.carried = model; setWeapon(id, model); };
    window.hold = (id) => { if (game.inventory.count(id) < 1) game.inventory.add(id, 1); game.hotbar.assign(0, id); game.hotbar.select(0); step(3); };
    window.animate = (n, before) => { for (let i = 0; i < n; i += 1) { before?.(); game.playerModel.animate(0.025, { facing: game.playerModel.root.rotation.y, onGround: true }); } };
    // モデルの点（握り・先台）
    window.modelPoint = (p) => { window.carried.computeWorldMatrix(true); return BABYLON.Vector3.TransformCoordinates(new BABYLON.Vector3(...p), window.carried.getWorldMatrix()); };
  });

  // 一人称の腕: 面が裏返っていない（法線と三角形の表が、普通の形と同じ関係）。左腕は鏡に映しても同じ
  const arms = await page.evaluate(async () => {
    const { FpArm } = await import('./src/render/fpArms.js');
    const outward = (mesh) => {
      const [p, n, ix] = [mesh.getVerticesData('position'), mesh.getVerticesData('normal'), mesh.getIndices()];
      const v = (a, i) => new BABYLON.Vector3(a[i * 3], a[i * 3 + 1], a[i * 3 + 2]);
      let same = 0;
      for (let i = 0; i < ix.length; i += 3) {
        const o = v(p, ix[i]);
        const face = BABYLON.Vector3.Cross(v(p, ix[i + 1]).subtract(o), v(p, ix[i + 2]).subtract(o));
        if (BABYLON.Vector3.Dot(face, v(n, ix[i])) > 0) same += 1;
      }
      return same / (ix.length / 3);
    };
    const ball = BABYLON.MeshBuilder.CreateSphere('ball', {}, game.scene);
    const want = outward(ball);
    ball.dispose();
    const root = new BABYLON.TransformNode('arm_test', game.scene);
    return [1, -1].map((side) => {
      const arm = new FpArm(game.scene, 'arm_test', side, root, 1);
      const out = { off: Math.abs(outward(arm.mesh) - want), triangles: arm.mesh.getTotalIndices() / 3 };
      arm.dispose();
      return out;
    });
  });
  check('一人称の腕の面が裏返っていない', arms.every((a) => a.off < 0.05 && a.triangles > 15000), arms);

  // 三人称: 手首（hand の骨）からこぶしの中心までは約 8.5cm。柄・取っ手がその近くにあるか
  const near = (d) => d > 0.05 && d < 0.115;
  for (const id of ['sword', 'dagger', 'spear', 'hoe', 'sickle']) {
    const d = await page.evaluate(async (item) => {
      const { WEAPON_SPECS } = await import('./src/render/hero/heroWeapons.js');
      hold(item);
      game.playerModel.slash();
      animate(4); // 背中から手へ動く 0.1 秒を待つ
      const out = [];
      for (let i = 0; i < 4; i += 1) { animate(2); out.push(modelPoint(WEAPON_SPECS[item].grip).subtract(at('hand.R')).length()); }
      return out;
    }, id);
    check(`三人称 ${id}: 振っている間、柄が右手の中にある`, d.every(near), d);
  }
  for (const id of ['pickaxe', 'axe']) {
    const d = await page.evaluate((tool) => {
      hold(tool);
      game.playerModel.setTool(tool);
      animate(10);
      game.playerModel.swing(true);
      animate(4);
      const out = [];
      for (let i = 0; i < 10; i += 1) { animate(2); out.push(at('hand.L').subtract(at('hand.R')).length()); }
      game.playerModel.setTool(null);
      return out;
    }, id);
    check(`三人称 ${id}: 振っている間、左手も柄の近くにある`, d.every((x) => x > 0.03 && x < 0.24), d);
  }
  const saw = await page.evaluate(async () => {
    const { WEAPON_SPECS } = await import('./src/render/hero/heroWeapons.js');
    hold('chainsaw');
    animate(20, () => game.playerModel.setSawing(true, true));
    const out = { L: [], R: [] };
    for (let i = 0; i < 10; i += 1) {
      animate(8, () => game.playerModel.setSawing(true, true));
      out.L.push(modelPoint(WEAPON_SPECS.chainsaw.fore).subtract(at('hand.L')).length());
      out.R.push(modelPoint(WEAPON_SPECS.chainsaw.grip).subtract(at('hand.R')).length());
    }
    game.playerModel.setSawing(false, false);
    return out;
  });
  check('三人称 チェーンソー: 左右に振っている間、左手が上の取っ手から離れない', saw.L.every(near), saw.L);
  check('三人称 チェーンソー: 右手が後ろの取っ手にある', saw.R.every(near), saw.R);

  // 一人称: 指の骨と柄の軸の距離が、柄の太さより近くない（埋まらない）・離れすぎない（浮かない）
  await page.evaluate(() => { if (!game.fpAim.viewFirst) game.fpAim.toggleView(); });
  for (const id of ['axe', 'pickaxe', 'hoe', 'sickle', 'spear', 'sword', 'dagger', 'fishing_rod']) {
    const r = await page.evaluate((item) => {
      hold(item);
      step(40);
      const view = game.fpAim.view;
      const { right, around } = view;
      right.skeleton.computeAbsoluteMatrices(true);
      const wrist = right.bones[right.index.Wrist].getAbsoluteMatrix();
      const inv = BABYLON.Matrix.Invert(wrist);
      const out = [];
      for (const finger of ['Index', 'Middle', 'Ring', 'Pinky']) for (const j of [2, 3]) {
        const p = BABYLON.Vector3.TransformCoordinates(right.bones[right.index[`${finger}${j}`]].getAbsoluteMatrix().getTranslation(), inv);
        out.push(Math.hypot(p.y - around.grip.y, p.z - around.grip.z) - around.radius);
      }
      return { out, item: view.itemId };
    }, id);
    check(`一人称 ${id}: 指が柄に沿う`, r.item === id && r.out.every((d) => d > 0.004 && d < 0.03), r);
  }
  // 一人称の振り: 刃の向き（モデルの刃の側）が進む向きを向き、当たりのとき頭が画面の真ん中あたりにある
  for (const [id, hitAt, edge] of [['pickaxe', 0.433, [1, 0, 0]], ['axe', 0.4, [1, 0, 0]], ['hoe', 0.27, [0, -1, 0]], ['sickle', 0.19, [1, 0, 0]]]) {
    const r = await page.evaluate(({ item, time, side }) => {
      hold(item);
      step(40);
      const aim = game.fpAim;
      const camera = game.cameraRig.camera;
      const V = BABYLON.Vector3;
      const mine = item === 'pickaxe' || item === 'axe';
      if (mine) game.events.emit('mining:press', { hit: true });
      else aim.startSlash(item, game.data.items.get(item).equip);
      const look = () => { // 手前の座標（右・上・前）
        const m = aim.view.model.computeWorldMatrix(true).multiply(BABYLON.Matrix.Invert(camera.getWorldMatrix()));
        return { head: V.TransformCoordinates(new V(0, 0, 0.14), m), edge: V.TransformNormal(new V(...side), m).normalize() };
      };
      for (let t = 0; t < time - 0.02; t += 0.005) aim.updateView(0.005);
      const a = look();
      for (let i = 0; i < 4; i += 1) aim.updateView(0.005);
      const b = look();
      const way = b.head.subtract(a.head).normalize();
      return { lead: V.Dot(way, b.edge), x: b.head.x / b.head.z, y: b.head.y / b.head.z };
    }, { item: id, time: hitAt, side: edge });
    check(`一人称 ${id}: 刃から先に当たり、当たる所が見える`, r.lead > 0.5 && Math.abs(r.x) < 0.35 && Math.abs(r.y) < 0.35, r);
  }
  // 弓: 左腕をまっすぐ伸ばして押し、引いた右手の手首も曲がらない
  const bow = await page.evaluate(() => {
    hold('bow');
    game.inventory.add('arrow', 5);
    step(40);
    const view = () => game.fpAim.view;
    const bend = (arm, a, b) => {
      const axis = (name) => BABYLON.Vector3.TransformNormal(BABYLON.Vector3.Forward(), arm.bones[arm.index[name]].getAbsoluteMatrix()).normalize();
      return Math.round(BABYLON.Tools.ToDegrees(Math.acos(Math.min(1, BABYLON.Vector3.Dot(axis(a), axis(b))))));
    };
    const left = () => [bend(view().left, 'Forearm', 'Wrist'), bend(view().left, 'UpperArm', 'Forearm')];
    const out = { idle: left() };
    view().charge = 1;
    view().reach = 1;
    game.fpAim.placeBowArms(view(), 0);
    out.drawn = left();
    out.right = bend(view().right, 'Forearm', 'Wrist');
    return out;
  });
  check('一人称の弓: 左腕がまっすぐ伸び、手首が曲がらない', [...bow.idle, ...bow.drawn, bow.right].every((d) => d < 25), bow);

  // 一人称の銃: 手首が折れない。左手は先台を下から支え、指先が銃口の側・親指が左側を向き、指と手のひらが銃に触れる（仕様 #748）
  for (const [id, kind] of [['gun_m4a1', 'fore'], ['gun_kar98k', 'fore'], ['gun_ak6d', 'fore'], ['gun_thompson', 'post'], ['gun_skorpion', 'short'], ['gun_m1911a3', 'handgun']]) {
    await page.evaluate((item) => hold(item), id);
    await page.waitForFunction((item) => { step(1); return game.gunModels?.template?.(item) || game.fpAim.view?.weaponId === item; }, id, { timeout: 20000, polling: 60 });
    await page.waitForTimeout(1500);
    const r = await page.evaluate((item) => {
      step(30);
      const V = BABYLON.Vector3;
      const view = game.fpAim.view;
      const gun = BABYLON.Matrix.Invert(view.gunNode.computeWorldMatrix(true));
      const bone = (arm, name) => { arm.skeleton.computeAbsoluteMatrices(true); return arm.bones[arm.index[name]].getAbsoluteMatrix(); };
      const inGun = (arm, name) => V.TransformCoordinates(bone(arm, name).getTranslation(), arm.mesh.computeWorldMatrix(true).multiply(gun));
      const axis = (arm, name) => V.TransformNormal(V.Forward(), bone(arm, name)).normalize();
      const wrist = (arm) => Math.round(BABYLON.Tools.ToDegrees(Math.acos(Math.min(1, V.Dot(axis(arm, 'Forearm'), axis(arm, 'Wrist'))))));
      const along = inGun(view.left, 'Middle1').subtract(inGun(view.left, 'Wrist')).normalize();
      return { id: view.weaponId === item, wrist: [wrist(view.right), wrist(view.left)], along: along.asArray(), thumb: inGun(view.left, 'Thumb3').x - inGun(view.left, 'Middle3').x, palm: inGun(view.left, 'Middle1').x, fitted: Boolean(view.fitted) };
    }, id);
    check(`一人称 ${id}: 両手の手首が30度より折れない`, r.id && r.wrist.every((d) => d < 30), r);
    // 縦の前握りは、こぶしの指先が手前へ回り込むので、手のひらが握りの左側にあるかを見る
    if (kind === 'post') check(`一人称 ${id}: 左手が縦の握りを左側から握る`, r.palm < 0, r);
    else check(`一人称 ${id}: 左手の親指が左、ほかの指が右`, r.thumb < 0, r);
    if (kind !== 'short') check(`一人称 ${id}: 左手の指先が銃口の側を向く`, r.along[2] > 0.7, r);
    check(`一人称 ${id}: 先台を支える手は、指を銃の形に合わせる`, r.fitted === (kind === 'fore' || kind === 'short'), r);
  }

  // ドラムマガジン: 弾は銃身と平行に並ぶので、円盤の軸も銃身と平行（左右に広く、前後に薄い）
  for (const id of ['gun_thompson', 'gun_rpk74', 'gun_aa12', 'gun_ppsh41']) {
    await page.evaluate((item) => hold(item), id);
    const size = await (await page.waitForFunction((item) => {
      step(1);
      const view = game.fpAim.view;
      const mag = view?.weaponId === item && view.gunNode.getDescendants(false).find((n) => /_(Magazine|Drum_Mag)$/.test(n.metadata?.gunPartName ?? ''));
      if (!mag) return null;
      const inv = BABYLON.Matrix.Invert(view.gunNode.computeWorldMatrix(true));
      const at = [mag, ...mag.getDescendants(false)].filter((m) => m.getTotalVertices?.() && !/Ammo_Visible/.test(m.name)).flatMap((m) => {
        const M = m.computeWorldMatrix(true).multiply(inv);
        const p = m.getVerticesData('position');
        return Array.from({ length: p.length / 3 }, (_, i) => BABYLON.Vector3.TransformCoordinates(BABYLON.Vector3.FromArray(p, i * 3), M));
      });
      const span = (k) => Math.max(...at.map((p) => p[k])) - Math.min(...at.map((p) => p[k]));
      return { x: span('x'), z: span('z') };
    }, id, { timeout: 20000, polling: 60 })).jsonValue();
    check(`${id}: ドラムの円盤が銃口の側を向く`, size.x > 0.12 && size.z < 0.1, size);
  }

  // 斧はモデルの中心と柄の位置がずれている。手の位置に本当に柄があるか、三角形の断面で確かめる
  for (const id of ['axe', 'pickaxe', 'hoe', 'sickle', 'spear', 'fishing_rod', 'bow']) {
    const off = await page.evaluate(async (item) => {
      const { WEAPON_SPECS } = await import('./src/render/hero/heroWeapons.js');
      const { buildItemModel } = await import('./src/render/itemModels.js');
      const model = buildItemModel(game.scene, game.data, item);
      const [gx, gy, gz] = WEAPON_SPECS[item].grip;
      let best = Infinity;
      for (const mesh of [model, ...model.getChildMeshes(false)]) {
        const p = mesh.getVerticesData?.('position');
        const ix = mesh.getIndices?.();
        if (!p || !ix) continue;
        const w = mesh.computeWorldMatrix(true);
        const v = (i) => BABYLON.Vector3.TransformCoordinates(new BABYLON.Vector3(p[i * 3], p[i * 3 + 1], p[i * 3 + 2]), w);
        for (let i = 0; i < ix.length; i += 3) for (const [a, b] of [[0, 1], [1, 2], [2, 0]]) {
          const A = v(ix[i + a]);
          const B = v(ix[i + b]);
          if ((A.z - gz) * (B.z - gz) >= 0) continue;
          const t = (gz - A.z) / (B.z - A.z);
          best = Math.min(best, Math.hypot(A.x + (B.x - A.x) * t - gx, A.y + (B.y - A.y) * t - gy));
        }
      }
      model.dispose();
      return best;
    }, id);
    check(`${id}: 握る所に柄がある`, off < 0.03, off);
  }
  check('画面のエラーなし', errors.length === 0, errors);
  await browser.close();
  console.log(fails ? `${fails} 件失敗` : 'すべて成功');
  process.exit(fails ? 1 : 0);
})().catch((error) => { console.error(error); process.exit(1); });
