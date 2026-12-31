// 画面の中のボタン・入力欄の大きさと改行がそろっているか（2.115.0）。使い方: python3 -m http.server 8765 を起動してから node tests/ui-even.js（ONLY=PC などで1つだけ）
const { chromium, devices } = require('playwright');
const small = (width, height) => ({ viewport: { width, height }, hasTouch: true, isMobile: true, deviceScaleFactor: 1 });
const TARGETS = [['PC', { viewport: { width: 1280, height: 760 } }], ['縦', devices['iPhone 13']], ['横', devices['iPhone 13 landscape']], ['小さい縦', small(320, 568)], ['iPad', devices['iPad Mini']]];
/** 横に並ぶボタン・入力欄で、上端か高さが違う組と、折り返したボタンの文字 */
const uneven = (selector) => {
  const root = document.querySelector(selector);
  const controls = [...root.querySelectorAll('.btn, .tab, .input, .select, .title-size, .title-newgame__seed, .title-newgame__back, .title-newgame__start, .title-load__paste')]
    .filter((node) => node.checkVisibility() && !node.matches('.panel__close, .sound-settings__mute') && !node.closest('.slot-grid'));
  const name = (node) => (node.innerText || node.placeholder || node.className).trim();
  const found = [];
  controls.forEach((first, index) => controls.slice(index + 1).forEach((second) => {
    if (first.parentElement !== second.parentElement && !first.closest('.title-newgame__pair')?.contains(second)) return;
    const [a, b] = [first.getBoundingClientRect(), second.getBoundingClientRect()];
    if (Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) < Math.min(a.height, b.height) * 0.4) return;
    if (Math.abs(a.top - b.top) > 1 || Math.abs(a.height - b.height) > 1) found.push(`${name(first)} ${a.height.toFixed()} / ${name(second)} ${b.height.toFixed()}`);
  }));
  for (const node of root.querySelectorAll('.title-size span, .title-newgame__label, .title-newgame__back span')) {
    if (!node.checkVisibility()) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    const tops = [...range.getClientRects()].map((rect) => rect.top);
    if (Math.max(...tops) - Math.min(...tops) > 8) found.push(`折り返し: ${node.textContent}`);
  }
  // 名前や表示が「…」で切れていない
  for (const node of root.querySelectorAll('.craft-tile__name, .creative-item__name, .drive-bar__info, .fps-editor__group')) {
    if (node.checkVisibility() && (node.scrollWidth > node.clientWidth + 1 || node.scrollHeight > node.clientHeight + 2)) found.push(`切れ: ${node.textContent}`);
  }
  // 同じ役目で並ぶ物は幅がそろう。装備の枠は左右それぞれ縦一列
  for (const group of ['.fuel-buttons .btn', '.challenge-list .btn', '.challenge-levels .btn', '.choice-list__item', '.fps-editor__buttons .btn']) {
    if (group.startsWith('.fps') && (innerWidth > 600 || innerWidth > innerHeight)) continue; // 縦のスマホだけ2列
    const widths = [...root.querySelectorAll(group)].map((node) => node.getBoundingClientRect().width);
    if (widths.length && Math.max(...widths) - Math.min(...widths) > 1) found.push(`幅が違う: ${group}`);
  }
  const boxes = (names) => names.map((slot) => root.querySelector(`.gear-slot--${slot} .gear-slot__box`)?.getBoundingClientRect().left).filter((left) => left !== undefined);
  for (const column of [['head', 'body', 'back'], ['hand', 'parachute', 'foot']]) {
    const lefts = boxes(column);
    if (lefts.length && Math.max(...lefts) - Math.min(...lefts) > 1) found.push(`装備の枠のずれ: ${column}`);
  }
  for (const node of root.querySelectorAll('.phrase, .fps-editor__group')) {
    const range = document.createRange();
    range.selectNodeContents(node);
    const tops = [...range.getClientRects()].map((rect) => rect.top);
    if (node.checkVisibility() && Math.max(...tops) - Math.min(...tops) > 6) found.push(`折り返し: ${node.textContent}`);
  }
  return found;
};
(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  let fails = 0;
  await Promise.all(TARGETS.filter(([name]) => !process.env.ONLY || process.env.ONLY.split(',').includes(name)).map(async ([name, options]) => {
    const page = await (await browser.newContext(options)).newPage();
    page.setDefaultTimeout(60000);
    await page.route('https://fonts.**', (route) => route.abort());
    const check = async (label, selector) => {
      await page.waitForTimeout(250);
      const found = await page.evaluate(uneven, selector);
      if (found.length) fails += 1;
      console.log(`${found.length ? 'FAIL' : 'OK  '} ${name}: ${label} ${found.join(' | ')}`);
    };
    const base = process.env.BASE_URL || 'http://localhost:8765/';
    for (const [index, label, ready] of [[1, 'ニューゲーム', '.title-newgame__start'], [2, 'ロード', '.title-load__paste']]) {
      await page.goto(`${base}index.html`);
      await page.locator(`.title-menu__item:nth-child(${index})`).dispatchEvent('click');
      await page.waitForSelector(ready);
      await page.evaluate(() => document.fonts.ready);
      await check(label, '.title-newgame');
    }
    await page.goto(`${base}index.html?creative=1&title=0&seed=12345`);
    await page.waitForFunction(() => window.game?.hud && game.player && game.loop?.tickCount > 3, null, { timeout: 120000 });
    await page.evaluate(() => { game.loadGuard.config.sustainSeconds = 1e9; game.story.fire = () => {}; game.logiComms.clear(); });
    for (const [kind, label, tab] of [['save', 'セーブ'], ['options', '設定', 'settings'], ['options', '操作設定', 'controls'], ['creative', 'クリエイティブ'], ['map', 'マップ'], ['inventory', '持ち物'], ['hub', '納品'], ['hub', 'クラフトテーブル', 'workbench'], ['hub', 'ショップ', 'shop']]) {
      await page.evaluate(([k, t]) => { if (k === 'options') game.panels.optionsTab = t; if (k === 'hub') game.panels.hubTab = t ?? 'deliver'; game.panels.open(k); }, [kind, tab]);
      await check(label, '.panel');
    }
    for (const [id, label] of [['truck_terminal', 'ターミナルの設定'], ['gun_workbench', 'ガンスミス台'], ['equipment_workshop', '装備製作台'], ['challenge_terminal', 'チャレンジ端末'], ['transformer', '変圧器'], ['coal_generator', '石炭発電機']]) {
      await page.evaluate((type) => {
        const { x, z } = game.player.position;
        for (let d = 6; d < 60; d += 3) for (const [dx, dz] of [[d, 0], [0, d], [-d, 0], [0, -d]]) {
          const placed = game.factory.place(type, Math.floor(x + dx), Math.floor(z + dz), 0, null, { free: true, unlockedBy: 'test' });
          if (placed?.ok) { game.panels.open('machine', placed.building.id); return; }
        }
        throw new Error(`${type} を置けない`);
      }, id);
      await check(label, '.panel');
    }
    await page.evaluate(() => {
      const { x, z } = game.player.position;
      window.car = game.vehicles.spawn('truck', x + 4, z + 4, 0);
      game.panels.open('vehicle', car.id);
    });
    await check('トラック', '.panel');
    await page.evaluate(() => { game.panels.close(); game.enterVehicle(car); });
    await page.waitForSelector('.drive-bar:not([hidden]) .phrase');
    await check('運転の表示', '.drive-bar');
    await page.evaluate(() => game.exitVehicle());
    if (options.hasTouch) {
      await page.evaluate(() => game.touch.openLayoutEditor());
      await check('UI配置の調整', '.fps-editor__bar');
    }
  }));
  await browser.close();
  process.exit(fails ? 1 : 0);
})().catch((error) => { console.error(error); process.exit(1); });
