// 画面の中のボタン・入力欄の大きさと改行がそろっているか（2.115.0）。使い方: python3 -m http.server 8765 を起動してから node tests/ui-even.js（ONLY=PC などで1つだけ）
const { chromium, devices } = require('playwright');
const small = (width, height) => ({ viewport: { width, height }, hasTouch: true, isMobile: true, deviceScaleFactor: 1 });
const TARGETS = [['PC', { viewport: { width: 1280, height: 760 } }], ['縦', devices['iPhone 13']], ['横', devices['iPhone 13 landscape']], ['小さい縦', small(320, 568)], ['iPad', devices['iPad Mini']], ['縦・文字拡大', { ...devices['iPhone 13'], textZoom: true }], ['小さい縦・文字拡大', { ...small(320, 568), textZoom: true }]];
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
/** 右上の✕: どの画面でも同じ大きさ・枠の内側の端から同じ間で、文字に重ならない。枠は画面からはみ出さない */
const closeOff = (selector) => {
  const root = document.querySelector(selector);
  const close = root.querySelector('.ui-close-x');
  const frame = close.offsetParent;
  root.scrollTop = 0;
  const [box, outer] = [close.getBoundingClientRect(), frame.getBoundingClientRect()];
  const scale = outer.width / frame.offsetWidth;
  const size = matchMedia('(max-width: 600px), (orientation: landscape) and (max-height: 520px)').matches ? 28 : 36;
  const right = outer.left + (frame.clientLeft + frame.clientWidth) * scale - box.right;
  const top = box.top - outer.top - frame.clientTop * scale;
  const found = [];
  if ([box.width - size, box.height - size, right - 8, top - 8].some((gap) => Math.abs(gap) > 1.2)) found.push(`✕ ${box.width.toFixed(1)}×${box.height.toFixed(1)} 右${right.toFixed(1)} 上${top.toFixed(1)}`);
  if (outer.left < -1 || outer.right > innerWidth + 1) found.push(`はみ出し ${outer.left.toFixed()}〜${outer.right.toFixed()}`);
  for (const node of frame.querySelectorAll('button, input, select, textarea')) {
    const rect = node.getBoundingClientRect();
    if (node !== close && node.checkVisibility() && rect.right > box.left && rect.left < box.right && rect.bottom > box.top + 1 && rect.top < box.bottom - 1) found.push(`✕と重なる枠: ${node.innerText || node.className}`);
  }
  const walker = document.createTreeWalker(frame, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const text = walker.currentNode;
    if (!text.data.trim() || !text.parentElement.checkVisibility() || close.contains(text)) continue;
    const range = document.createRange();
    range.selectNodeContents(text);
    if ([...range.getClientRects()].some((rect) => rect.width > 1 && rect.right > box.left && rect.left < box.right && rect.bottom > box.top && rect.top < box.bottom)) found.push(`✕と重なる: ${text.data}`);
  }
  return found;
};
/** iPhone のアプリで文字サイズ設定が掛かった状態にする（決めた大きさが1.24倍に測られる） */
const zoomText = () => {
  const original = window.getComputedStyle;
  window.getComputedStyle = (node, pseudo) => (node.textContent === 'M' && node.style?.fontSize === '100px' ? { fontSize: '124px' } : original.call(window, node, pseudo));
};
(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  let fails = 0;
  await Promise.all(TARGETS.filter(([name]) => !process.env.ONLY || process.env.ONLY.split(',').includes(name)).map(async ([name, { textZoom, ...options }]) => {
    const page = await (await browser.newContext(options)).newPage();
    page.setDefaultTimeout(60000);
    if (textZoom) await page.addInitScript(zoomText);
    await page.route('https://fonts.**', (route) => route.abort());
    const check = async (label, selector) => {
      await page.waitForTimeout(250);
      const found = await page.evaluate(uneven, selector);
      if (await page.locator(`${selector} .ui-close-x`).count()) found.push(...await page.evaluate(closeOff, selector));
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
    for (const [id, label] of [[null, 'ヒント集'], ['split', 'How To'], ['stuck', '困ったとき']]) {
      await page.evaluate((howto) => game.panels.open('howto', howto), id);
      await check(label, '.panel');
    }
    // 採掘: 数字は1行、枠は画面の中
    await page.evaluate(() => {
      game.panels.close();
      const node = { id: 'x', resource: 'wood', purity: 'normal', tree: true, initialWood: 22, wood: 13, x: 0, z: 0 };
      const dialog = Object.assign(Object.create(game.miningDialog), { game: { data: game.data, mining: { active: true, node, beatPhase: 0.2, itemsPerMinute: 89, combo: 12, minedCount: 109, bonusCount: 44, efficiency: 1, nextBonus: 3, config: {} } } });
      game.miningDialog.show(node);
      dialog.updateFrame();
    });
    await check('採掘', '.mining');
    const lines = await page.evaluate(() => [...document.querySelectorAll('.mining__stats .num, .mining__bonus, .mining__hp-text')].filter((node) => {
      const range = document.createRange();
      range.selectNodeContents(node);
      const tops = [...range.getClientRects()].map((rect) => rect.top);
      return Math.max(...tops) - Math.min(...tops) > 6 || node.scrollWidth > node.clientWidth + 1 && node.clientWidth;
    }).map((node) => node.textContent));
    if (lines.length) { fails += 1; console.log(`FAIL ${name}: 採掘の折り返し ${lines.join(' | ')}`); }
    await page.evaluate(() => game.miningDialog.hide());
    // 確認と一時停止
    await page.evaluate(() => game.pause.pause());
    await check('一時停止', '.pause-dialog');
    await page.evaluate(() => { game.pause.resume(); game.panels.open('inventory'); game.panels.confirm({ title: '持ち物を空にしますか？', text: '元には戻せません。', confirm: '捨てる', onConfirm() {} }); });
    await check('確認', '.confirm-dialog');
    await page.evaluate(() => document.querySelector('.confirm-dialog .ui-close-x').click());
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
