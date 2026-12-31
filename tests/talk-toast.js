// 2.116.0 ふだんのセリフは、右上のトースト。遊びを止めず、読む時間がたつと消える。使い方: python3 -m http.server 8765 を起動してから node tests/talk-toast.js
const { chromium, devices } = require('playwright');
const OUT = process.env.OUT_DIR || '.';
const BASE = process.env.BASE_URL || 'http://localhost:8765/';
const TARGETS = [
  ['PC', { viewport: { width: 1280, height: 720 } }],
  ['スマホ縦', devices['iPhone 13']],
  ['スマホ横', devices['iPhone 13 landscape']],
  ['小さい縦', devices['iPhone SE']],
  ['小さい横', devices['iPhone SE landscape']],
  ['タブレット縦', devices['iPad Mini']],
];
const LINE = '鉄鉱石を手に入れましたね。鉱石はこのままでは使えないので、精錬してください。手作業で精錬して事故っても、労災は出ません。';
(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  let fails = 0;
  const run = async ([label, options]) => {
    const check = (name, ok, extra = '') => { console.log(`${ok ? 'OK  ' : 'FAIL'} ${label}: ${name} ${ok ? '' : JSON.stringify(extra)}`); if (!ok) fails += 1; };
    const context = await browser.newContext(options);
    const page = await context.newPage();
    await require('./no-talk')(page);
    page.on('pageerror', (error) => check('エラーが出ない', false, error.message));
    await page.route('https://fonts.**', (route) => route.abort());
    await page.goto(`${BASE}index.html?title=0&seed=12345&creative=1`);
    await page.waitForFunction(() => window.game?.hud && game.player && game.loop.tickCount > 5, null, { timeout: 120000 });
    await page.evaluate((line) => {
      game.loadGuard.config.sustainSeconds = 1e9;
      game.logiComms.clear();
      window.opened = 0;
      window.talk = (count) => game.logiComms.enqueue(Array.from({ length: count }, () => ({ speaker: 'logi', name: 'Logi', text: line })));
    }, LINE);
    const touch = Boolean(options.hasTouch);
    const state = () => page.evaluate(() => ({ tick: game.loop.tickCount, left: game.logiComms.queue.length + (game.logiComms.current ? 1 : 0), panel: game.panels.isOpen }));

    // 出ている間も時間が進み、ほかの表示と重ならない
    const overlaps = () => page.evaluate(() => {
      const card = game.logiComms.card.getBoundingClientRect();
      const hit = [];
      const blocked = [];
      for (const node of document.querySelectorAll('#ui-root button, .hud-task, .compass-bar, .toast, .hud-health, .hud-hotbar, .hud-clock--mobile, .build-palette, .tutorial-guide, .power-alert')) {
        if (node.closest('.logi-comms') || !node.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue;
        const r = node.getBoundingClientRect();
        if (r.width && r.left < card.right - 1 && r.right > card.left + 1 && r.top < card.bottom - 1 && r.bottom > card.top + 1) {
          hit.push(node.getAttribute('aria-label') || node.className);
          const x = (Math.max(r.left, card.left) + Math.min(r.right, card.right)) / 2;
          const y = (Math.max(r.top, card.top) + Math.min(r.bottom, card.bottom)) / 2;
          if (node.tagName === 'BUTTON' && document.elementFromPoint(x, y)?.closest('.logi-comms')) blocked.push(hit.at(-1));
        }
      }
      return { hit, blocked, card: [card.x, card.y, card.width, card.height].map(Math.round), inside: card.width > 100 && card.left >= 0 && card.top >= 0 && card.right <= innerWidth && card.bottom <= innerHeight };
    });
    // full: 何にも重ならないこと。そうでない所（とても小さい画面、通知がいくつも出たとき）は、かかったボタンがそのまま押せること
    const scene = async (name, setup, full = !label.startsWith('小さい')) => {
      await page.evaluate(setup);
      await page.evaluate(() => { game.logiComms.clear(); talk(1); });
      await page.waitForFunction(() => game.logiComms.card.checkVisibility() && game.logiComms.current?.shown > 0, null, { timeout: 20000 });
      await page.evaluate(() => { const now = game.logiComms.current; if (now.shown < now.line.text.length) game.logiComms.advance(); now.hold = -600; });
      await page.waitForTimeout(500);
      const result = await overlaps();
      check(`${name}: 画面に収まり、${full ? '何にも重ならない' : 'かかったボタンも押せる'}`, result.inside && !(full ? result.hit : result.blocked).length, result);
      if (!full && result.hit.length) console.log(`     ${label} ${name}: かかった物 ${result.hit.join('、')}`);
      await page.screenshot({ path: `${OUT}/toast-${label}-${name}.png` });
    };
    await scene('ふだん', () => {});
    const before = await state();
    await page.waitForFunction((tick) => game.loop.tickCount > tick, before.tick, { timeout: 20000 });
    check('出ている間もゲームが動く', true);
    await scene('通知と曲名', () => {
      const wait = window.setTimeout;
      window.setTimeout = (run, ms, ...rest) => wait(run, ms > 1500 ? 1e8 : ms, ...rest); // 通知を消さずに測る
      game.hud.showBgmTitle('Grassland 2');
      game.hud.toast('自動保存しました');
      window.setTimeout = wait;
    });
    await scene('通知がいくつも', () => {
      const wait = window.setTimeout;
      window.setTimeout = (run, ms, ...rest) => wait(run, ms > 1500 ? 1e8 : ms, ...rest);
      game.hud.toast('電力不足で電力網が止まりました。つながっている設備は動きません', 'warn', { quiet: true });
      window.setTimeout = wait;
    }, false);
    await scene('建築中', () => { document.querySelectorAll('.toast:not(.bgm-title)').forEach((node) => node.remove()); game.buildMode.enter?.(); if (!game.buildMode.active) game.toggleBuildMode?.(); });
    check('建築モードに入れている', await page.evaluate(() => game.buildMode.active));
    await page.evaluate(() => { game.buildMode.exit(); game.logiComms.clear(); });

    // 札を押すと 全文 → 次 → 終わり。離したことが下のゲーム画面に伝わらない
    await page.evaluate(() => {
      for (const type of ['pointerdown', 'pointerup', 'click']) game.canvas.addEventListener(type, () => { window.opened += 1; });
      talk(1);
      game.logiComms.current.hold = -600; // 押す前に、時間で消えないように
    });
    await page.waitForFunction(() => game.logiComms.current?.shown > 0, null, { timeout: 20000 });
    for (let i = 0; i < 3 && (await state()).left; i += 1) {
      const box = await page.locator('.logi-comms__card').boundingBox();
      if (!box) break;
      const at = [box.x + box.width / 2, box.y + box.height / 2];
      if (touch) await page.touchscreen.tap(...at); else await page.mouse.click(...at);
    }
    const pressed = await state();
    check('札を押すと早送りして消え、下の設備は開かない', pressed.left === 0 && !pressed.panel && (await page.evaluate(() => window.opened)) === 0, pressed);

    // 自動で消え、続くセリフは1つずつ出る
    await page.evaluate(() => { talk(2); });
    await page.waitForFunction(() => game.logiComms.queue.length === 0 && game.logiComms.current, null, { timeout: 40000 });
    await page.waitForFunction(() => !game.logiComms.current && !game.logiComms.card.checkVisibility(), null, { timeout: 40000 });
    check('何もしなくても、1つずつ出て消える', true);

    // 画面を開いている間は待つ
    await page.evaluate(() => { game.panels.open('options'); talk(1); });
    await page.waitForTimeout(700);
    check('画面を開いている間は出さずに待つ', !(await page.locator('.logi-comms__card').isVisible()));
    await page.evaluate(() => game.panels.close());
    await page.waitForFunction(() => game.logiComms.card.checkVisibility(), null, { timeout: 20000 });
    await page.evaluate(() => game.logiComms.clear());

    // 着陸シーンの会話は、今までどおり下に出て、画面のどこを押しても進む
    await page.evaluate(() => { game.logiComms.playDialog([{ speaker: 'logi', name: 'Logi', text: 'あ' }, { speaker: 'logi', name: 'Logi', text: 'い' }]); });
    await page.waitForFunction(() => game.logiComms.current?.shown === 1, null, { timeout: 20000 });
    const { width, height } = page.viewportSize();
    const box = await page.locator('.logi-comms__card').boundingBox();
    if (touch) await page.touchscreen.tap(width / 2, height * 0.4); else await page.mouse.click(width / 2, height * 0.4);
    const dialog = await page.evaluate(() => game.logiComms.current?.line.text);
    check('着陸シーンの会話は下に出て、枠の外を押しても進む', box.y > height / 2 && dialog === 'い', { box, dialog });
    await context.close();
  };
  const jobs = TARGETS.filter(([label]) => !process.env.SCREEN || label === process.env.SCREEN);
  const worker = async () => { while (jobs.length) { const job = jobs.shift(); await run(job).catch((error) => { fails += 1; console.log('FAIL', job[0], error.message); }); } };
  await Promise.all([worker(), worker(), worker()]);
  await browser.close();
  console.log(fails ? `失敗 ${fails}` : '全部OK');
  process.exit(fails ? 1 : 0);
})();
