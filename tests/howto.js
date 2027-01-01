// ヒント集と How To の印（仕様 #796）。使い方: python3 -m http.server 8765 を起動してから node tests/howto.js（ONLY=PC などで1つだけ、OUT_DIR で画像）
const { chromium, devices } = require('playwright');
const small = (width, height) => ({ viewport: { width, height }, hasTouch: true, isMobile: true, deviceScaleFactor: 1 });
const TARGETS = [['PC', { viewport: { width: 1280, height: 760 } }], ['縦', devices['iPhone 13']], ['横', devices['iPhone 13 landscape']], ['小さい縦', small(320, 568)], ['小さい横', small(568, 320)], ['iPad', devices['iPad Mini']], ['縦・文字拡大', { ...devices['iPhone 13'], textZoom: true }]];
const zoomText = () => {
  const original = window.getComputedStyle;
  window.getComputedStyle = (node, pseudo) => (node.textContent === 'M' && node.style?.fontSize === '100px' ? { fontSize: '124px' } : original.call(window, node, pseudo));
};
/** 右上の✕がほかの画面と同じ大きさ・位置で、何にも重ならない。中身が枠と画面からはみ出さない */
const off = (selector) => {
  const root = document.querySelector(selector);
  const box = root.getBoundingClientRect();
  const close = root.querySelector('.ui-close-x').getBoundingClientRect();
  const scale = box.width / root.offsetWidth;
  const size = matchMedia('(max-width: 600px), (orientation: landscape) and (max-height: 520px)').matches ? 28 : 36;
  const found = [];
  const gaps = [close.width - size, close.height - size, box.left + (root.clientLeft + root.clientWidth) * scale - close.right - 8, close.top - box.top - root.clientTop * scale - 8];
  if (gaps.some((gap) => Math.abs(gap) > 1.2)) found.push(`✕のずれ ${gaps.map((gap) => gap.toFixed(1))}`);
  if (box.left < -1 || box.right > innerWidth + 1 || box.top < -1 || box.bottom > innerHeight + 1) found.push('画面からはみ出し');
  if (root.scrollWidth > root.clientWidth + 1) found.push(`横にはみ出し ${root.scrollWidth - root.clientWidth}`);
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const text = walker.currentNode;
    if (!text.data.trim() || !text.parentElement.checkVisibility()) continue;
    const range = document.createRange();
    range.selectNodeContents(text);
    for (const r of range.getClientRects()) {
      if (r.right > close.left && r.left < close.right && r.bottom > close.top && r.top < close.bottom) found.push(`✕と重なる: ${text.data}`);
      if (r.right > box.right + 1 || r.left < box.left - 1) found.push(`枠の外: ${text.data}`);
    }
  }
  for (const node of root.querySelectorAll('.btn')) if (node.checkVisibility() && (node.scrollWidth > node.clientWidth + 1 || node.scrollHeight > node.clientHeight + 1)) found.push(`切れ: ${node.innerText}`);
  // 図の中の字が、図と札からはみ出さない
  const figure = root.querySelector('.howto-fig svg');
  if (figure?.checkVisibility()) {
    const area = figure.getBoundingClientRect();
    for (const text of figure.querySelectorAll('text')) {
      const r = text.getBoundingClientRect();
      if (r.left < area.left - 1 || r.right > area.right + 1 || r.bottom > area.bottom + 2) found.push(`図の外: ${text.textContent}`);
      const plate = text.previousElementSibling;
      if (plate?.tagName === 'rect' && plate.getAttribute('fill') === '#11161a' && plate.getAttribute('height') === '20' && r.right > plate.getBoundingClientRect().right + 1) found.push(`札の外: ${text.textContent}`);
    }
  }
  return [...new Set(found)];
};
/** 印が、押せる物やほかの表示に重ならない */
const overlap = () => {
  const mark = document.querySelector('.howto-mark').getBoundingClientRect();
  return [...document.querySelectorAll('#ui-root button, .hud-task, .tutorial-guide, .toast, .power-alert, .compass-bar, .hud-clock--mobile, .hud-health, .logi-comms__card, .build-palette, .sonar-status')]
    .filter((node) => !node.closest('.howto-mark') && node.checkVisibility({ visibilityProperty: true, opacityProperty: true }))
    .filter((node) => { const r = node.getBoundingClientRect(); return r.width && r.left < mark.right - 1 && r.right > mark.left + 1 && r.top < mark.bottom - 1 && r.bottom > mark.top + 1; })
    .map((node) => `${node.getAttribute('aria-label') || node.innerText?.slice(0, 12) || ''}.${node.className}`);
};
(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  let fails = 0;
  await Promise.all(TARGETS.filter(([name]) => !process.env.ONLY || process.env.ONLY.split(',').includes(name)).map(async ([name, { textZoom, ...options }]) => {
    const check = (label, ok, extra = '') => { console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}: ${label} ${ok ? '' : extra}`); if (!ok) fails += 1; };
    const none = (label, list) => check(label, !list.length, list.join(' | '));
    const page = await (await browser.newContext(options)).newPage();
    page.setDefaultTimeout(60000);
    await require('./no-talk')(page);
    if (textZoom) await page.addInitScript(zoomText);
    page.on('pageerror', (error) => check('エラーが出ない', false, error.message));
    await page.route('https://fonts.**', (route) => route.abort());
    const shot = async (label) => { if (process.env.OUT_DIR) await page.screenshot({ path: `${process.env.OUT_DIR}/howto-${name}-${label}.png` }); };
    const press = (selector) => (options.hasTouch ? page.locator(selector).first().tap() : page.locator(selector).first().click());
    await page.goto(`${process.env.BASE_URL || 'http://localhost:8765/'}index.html?title=0&seed=12345&creative=1`);
    await page.waitForFunction(() => window.game?.howto && game.player && game.loop.tickCount > 3, null, { timeout: 120000 });
    await page.evaluate(() => { game.engine.setHardwareScalingLevel(6); game.loadGuard.config.sustainSeconds = 1e9; });
    await page.waitForFunction(() => game.howto.quiet <= 0);

    // 置いた物で印が出る。1つずつで、同じ印は2度出ない
    await page.evaluate(() => {
      window.put = (type) => {
        const { x, z } = game.player.position;
        for (let d = 4; d < 70; d += 1) for (const [dx, dz] of [[d, 0], [0, d], [-d, 0], [0, -d], [d, d], [-d, d]]) {
          const placed = game.factory.place(type, Math.floor(x + dx), Math.floor(z + dz), 0, null, { free: true, unlockedBy: 'test' });
          if (placed?.ok) return placed.building;
        }
        throw new Error(`${type} を置けない`);
      };
      put('splitter'); put('merger'); put('pipe_mk1');
    });
    await page.waitForFunction(() => !document.querySelector('.howto-mark').hidden);
    check('印は1つずつ、置いた順', await page.evaluate(() => game.howto.queue.join() === 'split,pipe' && document.querySelector('.howto-mark__text').textContent === 'How To：分岐機と合流機の使い分け'));
    none('印の✕の位置', await page.evaluate(off, '.howto-mark'));
    none('印が何にも重ならない', await page.evaluate(overlap));
    await shot('印');
    await page.evaluate(() => {
      const wait = window.setTimeout;
      window.setTimeout = (run, ms, ...rest) => wait(run, ms > 1500 ? 1e8 : ms, ...rest);
      game.hud.toast('自動保存しました');
      game.hud.toast('製作機の搬入口の前のベルトが1段高く、つながっていません', 'warn');
      window.setTimeout = wait;
      game.howto.queue = ['twoout']; // いちばん長い題名
      game.factory.power.stoppedNetworks = 1;
      game.hud.powerAlert.hidden = false;
      game.hud.powerAlert.classList.add('can-restart');
      document.body.classList.add('is-power-out');
      game.hud.updatePowerAlert = () => {};
      game.howto.place();
    });
    await page.waitForTimeout(400);
    none('長い題名・通知・電力不足と重ならない', [...await page.evaluate(off, '.howto-mark'), ...await page.evaluate(overlap)]);
    await shot('印と通知');
    await page.evaluate(() => {
      document.querySelectorAll('.toast').forEach((node) => { node.hidden = true; });
      game.hud.powerAlert.hidden = true;
      document.body.classList.remove('is-power-out');
      game.howto.queue = ['split', 'pipe'];
      game.toggleBuildMode();
      game.howto.place();
    });
    await page.waitForTimeout(600);
    none('建築中も重ならない', await page.evaluate(overlap));
    await shot('印と建築');
    await page.evaluate(() => game.buildMode.exit());

    // 押すと開き、ゲームは止まらない
    await page.evaluate(() => game.howto.place());
    await press('.howto-mark__open');
    check('印からその How To が開く', await page.evaluate(() => game.panels.current?.kind === 'howto' && document.querySelector('.howto__title').checkVisibility() && document.querySelector('.howto__title').textContent === '分岐機と合流機の使い分け'));
    const tick = await page.evaluate(() => game.loop.tickCount);
    check('開いている間もゲームが動く', await page.waitForFunction((before) => game.loop.tickCount > before, tick, { timeout: 20000 }).then(() => true, () => false));
    await page.waitForTimeout(500);
    none('中身の✕と文字', await page.evaluate(off, '.panel'));
    await shot('中身');
    const svg = await page.evaluate(() => document.querySelector('.howto-fig svg').innerHTML);
    await page.waitForTimeout(600);
    check('図が動く', svg !== await page.evaluate(() => document.querySelector('.howto-fig svg').innerHTML));
    await press('.howto__player .btn:nth-child(3)');
    check('次へで進む', await page.evaluate(() => document.querySelectorAll('.howto__step')[1].hasAttribute('aria-current')));
    // 全部の How To・手順・答えで、文字がはみ出さない
    const every = await page.evaluate((source) => {
      const offOf = eval(source);
      const book = game.panels.howtoBook;
      const found = [];
      let seen = 0;
      const look = (label) => { for (let i = 0; i < 60; i += 1) book.scene.update(0.08); book.previous = null; book.draw(); seen += 1; found.push(...offOf('.panel').map((text) => `${label} ${text}`)); };
      for (const row of [...book.rows]) {
        book.pick(row.howto);
        if (book.howto.steps) book.howto.steps.forEach((_, index) => { book.go(index); look(`${row.howto}${index + 1}`); });
        else for (const key of Object.keys(book.howto.tree)) { book.path = key === 'root' ? ['root'] : ['root', key]; book.refresh(); look(`${row.howto}/${key}`); }
      }
      game.howto.queue = ['pipe']; // 全部読んで消えた印を戻す
      return { found, seen };
    }, `(${off.toString()})`);
    check(`全部の図と文（${every.seen}枚）`, every.seen === 81 && !every.found.length, every.found.slice(0, 12).join(' | '));
    // 困ったとき
    await page.evaluate(() => game.panels.howtoBook.pick('stuck'));
    await page.waitForTimeout(200);
    await shot('困ったとき');
    await press('.howto__answer:nth-child(2)');
    await press('.howto__answer:nth-child(2)');
    await press('.howto__answer:nth-child(1)');
    await press('.howto__player .btn--primary');
    check('答えから関係する How To へ進める', await page.evaluate(() => document.querySelector('.howto__title').textContent === 'ベルトは横から合流できない'));
    if (await page.evaluate(() => innerWidth <= 900)) {
      await press('.howto__back');
      check('一覧に戻る', await page.evaluate(() => document.querySelector('.howto__list').checkVisibility() && !document.querySelector('.howto__view').checkVisibility()));
      none('一覧の✕と文字', await page.evaluate(off, '.panel'));
      await shot('一覧');
    }
    await press('.panel__close');
    await page.waitForFunction(() => document.querySelector('.panel-overlay').hidden);
    await page.evaluate(() => game.howto.place());
    check('読んだ印は消え、次の印が出る', await page.evaluate(() => document.querySelector('.howto-mark__text').textContent === 'How To：パイプは引いた道筋だけつながる'));
    if (await page.evaluate(() => !document.querySelector('.howto-mark').hidden)) await press('.howto-mark .ui-close-x');
    await page.evaluate(() => put('splitter'));
    await page.waitForTimeout(700);
    check('✕で消え、同じ印は2度出ない', await page.evaluate(() => document.querySelector('.howto-mark').hidden && !game.howto.queue.length));

    if (name === 'PC') {
      // ゲームの中の出来事から出る印
      const fired = await page.evaluate(() => {
        const { events, data, howto } = game;
        const result = {};
        const after = (id, run) => { howto.seen.delete(id); howto.queue = []; run(); result[id] = howto.queue.includes(id); };
        const two = [...data.recipes.values()].find((recipe) => recipe.outputs?.length > 1);
        after('sort', () => put('splitter_smart'));
        after('battery', () => put('battery'));
        after('sprinkler', () => put('sprinkler_mk1'));
        after('station', () => put('freight_station'));
        after('truck', () => put('road_terminal'));
        after('power', () => put('constructor'));
        after('twoout', () => { const machine = put(two.building); game.panels.open('machine', machine.id); events.emit('factory:recipeChosen', two); });
        after('fast', () => events.emit('hub:taskCompleted', { title: 'x', unlocks: ['belt_mk2'] }));
        after('mix', () => { for (const item of [...data.items.values()].filter((entry) => entry.category === 'fluid').slice(0, 2)) game.codex.findItem(item.id); });
        after('trip', () => { game.factory.power.stoppedNetworks = 1; howto.poll(); });
        after('ride', () => { const car = game.vehicles.spawn('truck', game.player.position.x + 3, game.player.position.z + 3, 0); Object.assign(car, { auto: true, lineId: 'x', speed: 0, status: '燃料切れで止まっています' }); howto.poll(); car.auto = false; });
        game.panels.close();
        return result;
      });
      none('出来事ごとの印', Object.entries(fired).filter(([, ok]) => !ok).map(([id]) => id));
      // ベルト: 横から当てる・段ちがい
      const belts = await page.evaluate(() => {
        const { howto, factory } = game;
        for (const id of ['side', 'belt']) howto.seen.delete(id);
        howto.queue = [];
        const px = Math.floor(game.player.position.x);
        const pz = Math.floor(game.player.position.z);
        const at = (type, x, z, rotation) => factory.place(type, x, z, rotation, null, { free: true, unlockedBy: 'test' }).ok;
        for (let d = 8; d < 90; d += 2) {
          const [x, z] = [px + (d % 40) - 20, pz - Math.floor(d / 2) - 4];
          const cells = [[x, z, 1], [x + 1, z, 1], [x + 2, z, 1]];
          if (!cells.every(([cx, cz]) => factory.checkPlacement('belt_mk1', cx, cz, 1, { ignoreCost: true }).ok)) continue;
          cells.forEach((cell) => at('belt_mk1', ...cell));
          factory.conveyor.rebuild();
          const before = howto.queue.includes('side');
          for (const rotation of [0, 2]) { if (at('belt_mk1', x + 1, rotation === 0 ? z + 1 : z - 1, rotation)) factory.conveyor.rebuild(); }
          return { before, after: howto.queue.includes('side') };
        }
        return null;
      });
      check('横から当てたベルトで出る', belts && !belts.before && belts.after, JSON.stringify(belts));
      // セーブに残る・案内なしでは出ない
      check('セーブに残る', await page.evaluate(() => { const saved = JSON.parse(game.saveSystem.exportText()); return saved.howto?.seen.includes('split') && saved.howto.queue.includes('side'); }));
      check('「案内なし」のワールドでは出ない', await page.evaluate(() => { game.hub.guide.off = true; game.howto.seen.clear(); game.howto.queue = []; put('splitter'); game.howto.place(); return !game.howto.queue.length && document.querySelector('.howto-mark').hidden; }));
    }
  }));
  await browser.close();
  console.log(fails ? `${fails} 件失敗` : '全部 OK');
  process.exit(fails ? 1 : 0);
})();
