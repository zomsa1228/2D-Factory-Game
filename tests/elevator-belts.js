/**
 * elevator-belts.js — 2.62.0 の軌道エレベーター（背面のベルト入口・貯める場所・ボタンで打ち上げ）の確認。
 * 使い方: リポジトリをルートに http サーバーを立て、`node tests/elevator-belts.js http://localhost:8000/ [画像を置くフォルダ]`
 */
const { chromium } = require('playwright');

const URL = process.argv[2] ?? 'http://localhost:8000/';
const SHOTS = process.argv[3];
let failed = 0;
const check = (name, ok, detail = '') => {
  if (!ok) failed += 1;
  console.log(`${ok ? 'OK' : 'NG'} ${name}${ok ? '' : ` — ${JSON.stringify(detail)}`}`);
};

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
  await require('./no-talk')(page);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`${URL}?seed=4242&title=0`);
  await page.waitForFunction(() => window.game?.farm, null, { timeout: 90000 });
  await page.waitForTimeout(1000);

  // 1. 建てて、背面の4つの入口へベルトを1本ずつつなぐ
  const built = await page.evaluate(() => {
    const { factory, player, hub } = game;
    hub.skipTutorial();
    let spot = null;
    for (let r = 6; r < 80 && !spot; r += 1) for (let a = 0; a < 24 && !spot; a += 1) {
      const x = Math.round(player.position.x + Math.cos((a * Math.PI) / 12) * r);
      const z = Math.round(player.position.z + Math.sin((a * Math.PI) / 12) * r);
      const y = factory.terrain.level(x, z);
      const flat = [...Array(5).keys()].every((dx) => [...Array(8).keys()].every((dz) => factory.terrain.level(x + dx, z + dz) === y && factory.checkPlacement('belt_mk1', x + dx, z + dz, 0, { y, ignoreCost: true }).ok));
      if (flat && factory.checkPlacement('space_elevator', x, z, 0, { y, ignoreCost: true }).ok) spot = { x, y, z };
    }
    if (!spot) return { spot };
    const items = game.data.buildings.get('space_elevator').cost;
    for (const { item, amount } of items) game.inventory.add(item, amount);
    game.inventory.add('iron_plate', 100);
    const placed = factory.place('space_elevator', spot.x, spot.z, 0, null, { y: spot.y });
    const elevator = [...factory.buildings.values()].find((entry) => entry.typeId === 'space_elevator');
    const belts = [0, 1, 3, 4].map((dx) => {
      const result = factory.place('belt_mk1', spot.x + dx, spot.z + 5, 0, null, { y: spot.y });
      return [...factory.buildings.values()].find((entry) => entry.typeId === 'belt_mk1' && entry.x === spot.x + dx && entry.z === spot.z + 5)?.id ?? result;
    });
    factory.conveyor.rebuild();
    window.T = { elevator, belts, spot };
    return { spot, placed: placed.ok, belts, linked: belts.map((id) => factory.conveyor.outLinks.get(id)?.[0]?.building.id === elevator.id) };
  });
  check('背面の4つの入口にベルトがつながる', built.placed && built.linked?.every(Boolean), built);

  // 2. 要る品物は納品へ、要らない品物は中へ
  const flow = await page.evaluate(() => {
    const { hub, factory } = game;
    const { elevator, belts } = T;
    const order = hub.elevator.currentOrder;
    const want = order.requirements[0].item;
    const other = ['coal', 'iron_ore', 'copper_ore', 'stone'].find((item) => game.data.items.has(item) && !order.requirements.some((req) => req.item === item));
    const run = (ticks) => { for (let i = 0; i < ticks; i += 1) factory.conveyor.tick(); };
    for (const id of belts) factory.buildings.get(id).items = [{ item: want, pos: 0.5 }];
    run(240);
    const delivered = hub.elevator.delivered[want];
    for (const id of belts) factory.buildings.get(id).items = [{ item: other, pos: 0.5 }];
    run(240);
    const stored = elevator.cargoStore[other];
    // 満杯なら、要らない品物はベルトで止まり、要る品物は入る
    const keep = { ...elevator.cargoStore };
    elevator.cargoStore = { [other]: game.data.stackSize(other) * 24 };
    const full = [factory.canInsertItem(elevator, other, 0), factory.canInsertItem(elevator, want, 0)];
    elevator.cargoStore = keep;
    return { want, other, delivered, stored, full, auto: hub.elevator.state };
  });
  check('4本のベルトから、今の便に要る品物が納まる', flow.delivered === 4, flow);
  check('要らない品物は中に貯まる', flow.stored === 4, flow);
  check('中が24スタックで満杯なら要らない品物だけ止まる', flow.full[0] === false && flow.full[1] === true, flow);

  // 正面の情報端末の前でだけ調べられ、開ける
  const near = await page.evaluate(() => {
    const at = (dx, dz) => {
      game.player.position.x = T.spot.x + dx;
      game.player.position.z = T.spot.z + dz;
      return game.findInteractionCandidates().filter((entry) => entry.building?.id === T.elevator.id).map((entry) => entry.label);
    };
    const sides = { back: at(2.5, 5.5), left: at(-0.5, 3.5), right: at(5.5, 3.5) };
    sides.front = at(2.5, -0.8);
    game.interact(game.findInteractionCandidates().find((entry) => entry.building?.id === T.elevator.id));
    return { ...sides, opened: game.panels.current?.kind === 'machine' && game.panels.current.context === T.elevator.id };
  });
  check('正面の情報端末の前でだけ開ける', near.front[0] === '軌道エレベーターの情報端末を開く' && near.opened && !near.back.length && !near.left.length && !near.right.length, near);

  // 端末の画面に、便の番号と納品数が映る
  const display = await page.evaluate(() => ({ ...game.hub.elevator.display }));
  check('端末に便の番号と納品数を映す', display.number === 1 && display.rows.some((row) => row.have === 4) && display.status === '納品受付中', display);

  // 3. 画面から取り出せる
  await page.evaluate(() => game.panels.open('machine', T.elevator.id));
  await page.waitForTimeout(500);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/panel.png` });
  const taken = await page.evaluate((item) => {
    const before = game.inventory.count(item);
    const title = [...document.querySelectorAll('.xfer-inv-title')].find((node) => node.textContent.includes('中に貯めた品物'));
    title.closest('.xfer-inv-head').querySelector('.xfer-box-tools button').click();
    return { got: game.inventory.count(item) - before, left: T.elevator.cargoStore[item] ?? 0 };
  }, flow.other);
  check('画面から持ち物へ取り出せる', taken.got === 4 && taken.left === 0, taken);

  // 4. そろっても自動では出発せず、ボタンを押すと打ち上がる
  const ready = await page.evaluate(() => {
    const { elevator } = game.hub;
    const next = elevator.generateOrder(elevator.shipped + 2).requirements[0];
    T.elevator.cargoStore = { [next.item]: 7 }; // 次の便で要る品物
    T.next = next;
    for (const req of elevator.currentOrder.requirements) elevator.setDelivered(req.item, req.amount);
    for (let i = 0; i < 900; i += 1) elevator.tick();
    return { state: elevator.state, shipped: elevator.shipped };
  });
  check('そろっても、押すまで打ち上がらない', ready.state === 'ready' && ready.shipped === 0, ready);
  await page.waitForTimeout(300);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/ready.png` });
  await page.evaluate(() => {
    game.panels.close();
    const center = game.elevatorCenter;
    game.player.position.x = center.x;
    game.player.position.z = center.z - 6;
  });
  await page.waitForFunction(() => game.hud.launchButton && !game.hud.launchButton.hidden, null, { timeout: 20000 }).catch(() => {});
  const button = await page.evaluate(() => ({ shown: !game.hud.launchButton.hidden, target: game.hud.launchTarget === game.hub.elevator }));
  check('近くにいると打ち上げボタンが出る', button.shown && button.target, button);
  const launch = await page.evaluate(() => {
    const { elevator } = game.hub;
    const tickets = game.hub.tickets;
    const expected = elevator.ticketsFor(elevator.order);
    game.hud.launchButton.click();
    const pressed = elevator.state;
    // セーブの往復（打ち上げ中）
    const saved = JSON.parse(JSON.stringify(elevator.toJSON()));
    const stages = [];
    let ticks = 0;
    while (elevator.launch && ticks < 2000) {
      const { id } = elevator.launchStage;
      if (stages.at(-1) !== id) stages.push(id);
      elevator.tick();
      ticks += 1;
    }
    return { pressed, saved: saved.launch, stages, seconds: ticks / elevator.tps, tickets: game.hub.tickets - tickets, expected, number: elevator.order?.number, delivered: elevator.delivered[T.next.item], need: T.next.amount, left: T.elevator.cargoStore[T.next.item] ?? 0 };
  });
  check('ボタンで打ち上げ（警告音→秒読み→発射）', launch.pressed === 'launching' && launch.stages.join() === 'alarm,countdown,liftoff' && Boolean(launch.saved), launch);
  check('飛び去ったらすぐチケットと次の便', launch.tickets === launch.expected && launch.number === 2, launch);
  check('貯めた品物が次の便に自動で納まる', launch.delivered === Math.min(7, launch.need) && launch.left === 7 - launch.delivered, launch);

  // 5. 見た目: コンテナは真上へ上がって戻らない
  const heights = await page.evaluate(async () => {
    const mesh = game.scene.meshes.find((entry) => entry.name.startsWith('elevator_cargo') && entry.isEnabled() && entry.getAbsolutePosition().y > -50 && Math.abs(entry.getAbsolutePosition().x - game.elevatorCenter.x) < 1);
    const { elevator } = game.hub;
    for (const req of elevator.currentOrder.requirements) elevator.setDelivered(req.item, req.amount);
    elevator.pressLaunch();
    window.cargo = mesh ?? null;
    return { found: Boolean(mesh), name: mesh?.name };
  });
  check('コンテナの見た目が見つかる', heights.found, heights);
  const ys = [];
  for (const [seconds, name] of [[0.1, 'alarm'], [3.0, 'countdown'], [4.4, 'lift1'], [4.9, 'lift2'], [6.7, 'gone']]) {
    ys.push(await page.evaluate(async (s) => {
      const { elevator } = game.hub;
      const tick = elevator.tick;
      elevator.tick = () => {};
      elevator.launch.ticks = Math.round(s * elevator.tps);
      await new Promise((resolve) => setTimeout(resolve, 900));
      const pos = window.cargo?.getAbsolutePosition();
      elevator.tick = tick;
      // 見えているかだけでなく、コンテナのすぐ下に付いてきているかも見る
      const jet = game.scene.meshes.some((entry) => entry.name === 'elevator_jet' && entry.isVisible && Math.abs(pos.y - entry.getAbsolutePosition().y) < 1);
      return pos ? [...[pos.x, pos.y, pos.z].map((v) => Math.round(v * 10) / 10), jet] : null;
    }, seconds));
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` });
  }
  check('ジェットは飛んでいる間だけ噴く', ys.map((entry) => entry?.[3]).join() === 'false,false,true,true,true', ys);
  check('真上へ上がり続ける', ys.every(Boolean) && ys[2][1] > ys[1][1] && ys[3][1] > ys[2][1] && ys[4][1] > ys[0][1] + 60 && Math.abs(ys[4][0] - ys[0][0]) < 0.1, ys);

  // 6. セーブに貯めた品物が残る
  const save = await page.evaluate(() => {
    T.elevator.cargoStore = { coal: 5 };
    const text = game.saveSystem.exportText();
    return JSON.parse(text).factory.buildings.some((entry) => entry.typeId === 'space_elevator' && entry.cargoStore?.coal === 5);
  });
  check('貯めた品物がセーブに残る', save);
  check('画面のエラーなし', errors.length === 0, errors);
  await browser.close();
  console.log(failed ? `${failed}件 失敗` : 'すべてOK');
  process.exit(failed ? 1 : 0);
})();
