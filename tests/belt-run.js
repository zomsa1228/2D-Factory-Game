// ベルトの一区間（conveyor.runOf）。使い方: python3 -m http.server 8765 を起動してから node tests/belt-run.js
const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  let fails = 0;
  const check = (name, ok, extra = '') => { console.log(`${ok ? 'OK  ' : 'FAIL'} ${name} ${extra}`); if (!ok) fails += 1; };
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('https://fonts.**', (route) => route.abort());
  await page.goto(`${process.env.BASE_URL || 'http://localhost:8765/'}index.html?title=0&seed=12345&creative=1`);
  await page.waitForFunction(() => window.game?.hud && window.game.player, null, { timeout: 60000 });
  const result = await page.evaluate(async () => {
    const { ConveyorSystem } = await import('./src/systems/conveyor.js');
    // 地形に左右されないよう、設備の一覧だけを差し替えて同じ仕組みを動かす
    const make = (list) => {
      const buildings = new Map(list.map(([id, typeId, x, z, rotation, shape]) => [id, { id, typeId, x, y: 0, z, rotation, shape, items: [] }]));
      const system = new ConveyorSystem({ data: game.data, tps: game.factory.tps, buildings, events: null });
      return (id) => system.runOf(buildings.get(id)).belts.map((b) => b.id).join('');
    };
    const { DIRS } = await import('./src/world/directions.js');
    const belt = [...game.data.buildings.values()].find((d) => d.kind === 'belt').id;
    const splitter = [...game.data.buildings.values()].find((d) => d.kind === 'splitter').id;
    const at = (n, d = DIRS[0]) => [100 + d.x * n, 100 + d.z * n];
    const turn = DIRS[1];
    const [cx, cz] = at(2);
    // a → b → c（角）→ d
    const corner = make([['a', belt, ...at(0), 0], ['b', belt, ...at(1), 0], ['c', belt, cx, cz, 1], ['d', belt, cx + turn.x, cz + turn.z, 1]]);
    // a → b → 分岐機 → c → d
    const split = make([['a', belt, ...at(0), 0], ['b', belt, ...at(1), 0], ['s', splitter, ...at(2), 0], ['c', belt, ...at(3), 0], ['d', belt, ...at(4), 0]]);
    // a → b → c に、横から x を突き当てる（流れ込まない）
    const [bx, bz] = at(1);
    const side = make([['a', belt, ...at(0), 0], ['b', belt, bx, bz, 0], ['c', belt, ...at(2), 0], ['x', belt, bx - turn.x, bz - turn.z, 1]]);
    // 2×2 の輪
    const loop = make([0, 1, 2, 3].reduce((list, r) => { const last = list[list.length - 1]; const [x, z] = last ? [last[2] + DIRS[last[4]].x, last[3] + DIRS[last[4]].z] : [100, 100]; list.push(['abcd'[r], belt, x, z, (r + 1) % 4]); return list; }, []));
    return { corner: ['a', 'c', 'd'].map(corner), split: ['a', 'b', 'c', 'd'].map(split), side: ['a', 'b', 'c', 'x'].map(side), loop: ['a', 'c'].map(loop) };
  });
  const same = (name, got, want) => check(name, JSON.stringify(got) === JSON.stringify(want), JSON.stringify(got));
  same('角は同じ区間', result.corner, ['abcd', 'abcd', 'abcd']);
  same('分岐機で区切る', result.split, ['ab', 'ab', 'cd', 'cd']);
  same('横から突き当てたベルトは別の区間', result.side, ['abc', 'abc', 'abc', 'x']);
  check('輪でも止まらず一周分', result.loop[0].length === 4 && result.loop[0] === result.loop[1], JSON.stringify(result.loop));
  check('エラーなし', errors.length === 0, errors.join(' / '));
  await browser.close();
  process.exit(fails ? 1 : 0);
})();
