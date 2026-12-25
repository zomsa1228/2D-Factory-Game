// 数値エディタ（2.68.0、入口は 2.69.2 からオプションの Mod）の確認。使い方: python3 -m http.server 8765 を起動してから node tests/tuning-editor.js
// PART=screens（画面だけ）・PART=game（ゲームへの反映だけ）で分けて試せる
// Playwright が必要です（npm i playwright）。1つでも失敗したら終了コード 1
const { chromium, devices } = require('playwright');
const OUT = process.env.OUT_DIR;
const BASE = process.env.BASE_URL || 'http://localhost:8765/';
const PART = process.env.PART;
const SCREENS = [
  ['pc', { viewport: { width: 1280, height: 760 } }],
  ['phone-landscape', { ...devices['iPhone 13 landscape'], defaultBrowserType: undefined }],
  ['phone-portrait', { ...devices['iPhone 13'], defaultBrowserType: undefined }],
  ['phone-small-landscape', { ...devices['iPhone SE landscape'], defaultBrowserType: undefined }],
  ['phone-small', { ...devices['iPhone SE'], defaultBrowserType: undefined }],
];

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  let fails = 0;
  const check = (name, ok, extra = '') => { console.log(`${ok ? 'OK  ' : 'FAIL'} ${name} ${ok ? '' : extra}`); if (!ok) fails += 1; };
  const errors = [];
  const saved = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('factory-proto.tuning.v1') ?? '{}'));
  const field = (page, label) => page.getByLabel(label, { exact: true });

  const openMods = async (page) => {
    await page.locator('.title-menu__item', { hasText: 'オプション' }).click();
    await page.getByRole('tab', { name: 'Mod', exact: true }).click();
  };
  const finish = async () => {
    check('エラーが出ない', errors.length === 0, errors.join('\n'));
    await browser.close();
    console.log(fails ? `${fails}件失敗` : '全部通りました');
    process.exit(fails ? 1 : 0);
  };

  for (const [name, options] of PART === 'game' ? [] : SCREENS) {
    const context = await browser.newContext(options);
    const page = await context.newPage();
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(`${BASE}index.html`);
    await openMods(page);
    check(`${name}: タイトルのメニューには無い`, await page.locator('.title-menu__item', { hasText: '数値エディタ' }).count() === 0);
    await page.waitForTimeout(300);
    const tabs = await page.evaluate(() => [...document.querySelectorAll('.options-tabs .tab, .tuning-entry .btn')].every((node) => { const r = node.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth; }));
    check(`${name}: オプションのタブと入口が横にはみ出さない`, tabs);
    if (OUT) await page.screenshot({ path: `${OUT}/${name}-mods.png` });
    await page.getByRole('button', { name: '数値エディタを開く' }).click();
    await page.locator('.tuning__row').first().waitFor();
    for (const tab of ['敵', '自然', '主人公']) {
      await page.getByRole('tab', { name: tab, exact: true }).click();
      const layout = await page.evaluate(() => {
        const body = document.querySelector('.tuning__body');
        const outside = [...document.querySelectorAll('.tuning .btn, .tuning__input, .tuning .tab, .tuning .ui-close-x')].filter((node) => { const r = node.getBoundingClientRect(); return r.width && (r.left < 0 || r.right > innerWidth + 1); }).length;
        const clipped = [...document.querySelectorAll('.tuning__foot .btn')].some((node) => node.getBoundingClientRect().bottom > innerHeight + 1);
        return { scrollX: body.scrollWidth - body.clientWidth, outside, clipped, height: body.clientHeight };
      });
      check(`${name}: ${tab}の画面が横にはみ出さない`, layout.scrollX <= 1 && !layout.outside && !layout.clipped && layout.height > 120, JSON.stringify(layout));
      if (OUT) await page.screenshot({ path: `${OUT}/${name}-${tab}.png` });
    }
    await context.close();
  }

  if (PART === 'screens') return finish();
  const context = await browser.newContext({ viewport: { width: 1000, height: 700 } });
  const page = await context.newPage();
  page.setDefaultTimeout(90000);
  page.on('pageerror', (error) => errors.push(error.message));
  const openEditor = async () => {
    await page.goto(`${BASE}index.html`);
    await openMods(page);
    await page.getByRole('button', { name: '数値エディタを開く' }).click();
    await page.locator('.tuning__row').first().waitFor();
  };
  await openEditor();
  await page.getByLabel('気づく距離を減らす', { exact: true }).click();
  check('−で1マス減って保存される', (await saved(page))['enemies.noticeRange'] === 11);
  await field(page, '気づく距離 気づく距離').fill('50');
  await field(page, '気づく距離 気づく距離').press('Enter');
  check('大小が逆になる値は保存しない', (await saved(page))['enemies.noticeRange'] === 11 && await page.locator('.tuning__error:visible').count() === 1);
  await field(page, '気づく距離 気づく距離').fill('7');
  await field(page, '気づく距離 気づく距離').press('Enter');
  await page.getByLabel('近づく速さを増やす', { exact: true }).click();
  await page.getByLabel('近づく速さを標準の 3.5 に戻す', { exact: true }).click();
  check('1つだけ標準に戻せる', !('enemies.approachSpeed' in await saved(page)));
  await page.getByRole('tab', { name: '自然' }).click();
  for (const label of ['草原 石', '草原 木', '森林 木']) {
    await field(page, label).fill('0');
    await field(page, label).press('Enter');
  }
  await page.getByRole('tab', { name: '主人公' }).click();
  await field(page, '動く速さ 歩く速さ').fill('6');
  if (OUT) {
    await field(page, '動く速さ ダッシュの速さ').click();
    await page.setViewportSize({ width: 390, height: 664 });
    await page.screenshot({ path: `${OUT}/changed.png` });
    await page.setViewportSize({ width: 1000, height: 700 });
    await field(page, '動く速さ 歩く速さ').fill('6');
  }
  await page.locator('.tuning .ui-close-x').click();
  check('打ちかけの値も、閉じると保存される', (await saved(page))['player.walkSpeed'] === 6, JSON.stringify(await saved(page)));
  check('Modタブに変えた件数が出る', (await page.locator('.tuning-entry').textContent()).includes('5件'));

  const play = async (query = '') => {
    await page.goto(`${BASE}index.html?title=0&creative=1&seed=12345${query}`);
    await page.waitForFunction(() => window.game?.hud && window.game.loop?.tickCount > 2);
    return page.evaluate(() => {
      const { config, biomes } = game.data;
      const kinds = {};
      for (const chunk of game.layout.world?.chunks?.values?.() ?? []) for (const { kind, x, z } of chunk.decorations) {
        const key = `${game.layout.terrain.biomeAt(x, z).id}:${kind}`;
        kinds[key] = (kinds[key] ?? 0) + 1;
      }
      return { notice: game.enemies.config.noticeRange, walk: config.player.walkSpeed, plains: biomes.find(({ id }) => id === 'plains').rocks, kinds };
    });
  };
  const tuned = await play();
  check('敵・主人公・自然の値がゲームに入る', tuned.notice === 7 && tuned.walk === 6 && tuned.plains === 0, JSON.stringify(tuned));
  check('草原の石が無くなる', !tuned.kinds['plains:rock'], JSON.stringify(tuned.kinds));

  // 小さい固定ワールドは木と石の番号が変わらない
  const legacy = () => page.evaluate(async () => {
    const { loadGameData } = await import('./src/core/dataLoader.js');
    const { generateWorld } = await import('./src/world/worldGenerator.js');
    const { BuildGrid } = await import('./src/world/buildGrid.js');
    const run = async (options) => {
      const data = await loadGameData(options);
      const size = 96;
      return JSON.stringify(generateWorld({ ...data.config.world, sizeX: size, sizeZ: size, seed: 7 }, new BuildGrid(size, size), { width: 4, depth: 4 }, data.biomes).decorations);
    };
    return (await run({ tuned: true })) === (await run({ tuned: false }));
  });
  check('小さい固定ワールドの木と石は変わらない', await legacy());

  await openEditor();
  await page.getByRole('button', { name: '全部標準に戻す' }).click();
  await page.locator('.guard-dialog').getByRole('button', { name: '標準に戻す' }).click();
  check('全部標準に戻せる', Object.keys(await saved(page)).length === 0);
  await page.keyboard.press('Escape');
  check('Esc はエディタだけを閉じる', await page.locator('.tuning').count() === 0 && await page.locator('.tuning-entry').isVisible());
  const plain = await play();
  check('戻すと標準の値で始まる', plain.notice === 12 && plain.walk === 4.5 && plain.kinds['plains:rock'] > 0, JSON.stringify(plain));
  // ゲーム中のオプションからも開ける。変えるまでは「再読み込みして反映」を出さない
  const entry = page.locator('.tuning-entry');
  await page.evaluate(() => { game.panels.optionsTab = 'mods'; game.panels.open('options'); });
  check('変えていなければ再読み込みを出さない', await entry.getByRole('button', { name: '再読み込みして反映' }).count() === 0);
  await entry.getByRole('button', { name: '数値エディタを開く' }).click();
  await field(page, '気づく距離 気づく距離').fill('8');
  if (OUT) await page.screenshot({ path: `${OUT}/in-game.png` });
  await page.keyboard.press('Escape');
  check('ゲーム中: 1回目の Esc は欄を確定する', await page.locator('.tuning').count() === 1 && (await saved(page))['enemies.noticeRange'] === 8);
  await page.keyboard.press('Escape');
  check('ゲーム中: 2回目の Esc でオプションに戻る', await page.locator('.tuning').count() === 0 && await page.evaluate(() => game.panels.isOpen));
  if (OUT) await page.screenshot({ path: `${OUT}/in-game-mods.png` });
  await Promise.all([page.waitForNavigation(), entry.getByRole('button', { name: '再読み込みして反映' }).click()]);
  await page.waitForFunction(() => window.game?.hud && window.game.loop?.tickCount > 2);
  check('再読み込みで値が入る', await page.evaluate(() => game.enemies.config.noticeRange) === 8);

  // 使えない値が残っていても、その値を無視して始まる
  await page.evaluate(() => localStorage.setItem('factory-proto.tuning.v1', JSON.stringify({ 'enemies.noticeRange': 'x', 'player.walkSpeed': 9999, 'none.path': 1 })));
  const broken = await play();
  check('壊れた値は無視する', broken.notice === 12 && broken.walk === 4.5, JSON.stringify(broken));
  await finish();
})();
