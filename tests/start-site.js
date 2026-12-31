// 始まりのバイオームを選んで降りる（仕様 #849）ことと、ワールド名（仕様 #832）の確認。使い方: python3 -m http.server 8765 を起動してから node tests/start-site.js
// Playwright が必要です（npm i playwright）。1つでも失敗したら終了コード 1
const { chromium } = require('playwright');
const BASE = process.env.BASE_URL || 'http://localhost:8765/';

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  let fails = 0;
  const check = (name, ok, extra = '') => { console.log(`${ok ? 'OK  ' : 'FAIL'} ${name} ${ok ? '' : JSON.stringify(extra)}`); if (!ok) fails += 1; };
  const errors = [];
  const newPage = async (viewport = { width: 640, height: 400 }) => {
    const page = await (await browser.newContext({ viewport, serviceWorkers: 'block' })).newPage();
    page.on('pageerror', (error) => errors.push(error.message));
    await page.route('https://fonts.**', (route) => route.abort());
    return page;
  };
  const ready = (page) => page.waitForFunction(() => window.game?.hud && window.game.player && window.game.frameScheduler, null, { timeout: 90000 });
  const site = (page) => page.evaluate(() => {
    const { game } = window;
    const { hub, world } = game.layout;
    const place = game.factory.checkPlacement('hub_giant', hub.x - 11, hub.z - 8, 0, { ignoreCost: true });
    return {
      hub, chosen: game.worldConfig.startBiome, biome: world.biomeAt(hub.x + 3, hub.z + 3).id, pod: Boolean(game.ensureHubSource()), built: Boolean(game.hubBuilding),
      hubFits: place.ok || game.hubBuilding ? 'OK' : place.reason,
    };
  });

  // どのバイオームでも、脱出ポッドが降りて、その場に巨大Hubが建つ
  const open = async (settings) => {
    const page = await newPage();
    await page.addInitScript((pending) => {
      if (sessionStorage.getItem('test-opened')) return;
      sessionStorage.setItem('test-opened', '1');
      sessionStorage.setItem('factory-proto-pending-world', JSON.stringify(pending));
    }, { settings });
    await page.goto(`${BASE}index.html?title=0`);
    await ready(page);
    return page;
  };
  const biomes = ['plains', 'woodland', 'forest', 'hills', 'desert', 'wetland'];
  for (let i = 0; i < biomes.length; i += 3) {
    await Promise.all(biomes.slice(i, i + 3).map(async (startBiome) => {
      let page = await open({ size: 'huge', seed: 12345, startBiome });
      const result = await site(page);
      check(`${startBiome}: そのバイオームに降りる`, result.chosen === startBiome && result.biome === startBiome, result);
      check(`${startBiome}: 脱出ポッドがあり、巨大Hubが建てられる`, result.pod && result.hubFits === 'OK', result);
      await page.context().close();
      page = await open({ size: 'huge', seed: 12345, startBiome, tutorial: false });
      check(`${startBiome}: チュートリアルなしなら Hub が建っている`, (await site(page)).built);
      if (startBiome === 'wetland') {
        // 別のワールドを開いていても、セーブを読み込むと同じ所に戻る
        const before = await site(page);
        const text = await page.evaluate(() => window.game.saveSystem.exportText());
        check('セーブに始まりのバイオームが入る', JSON.parse(text).world.startBiome === startBiome);
        const other = await open({ size: 'huge', seed: 12345, startBiome: 'plains' });
        await Promise.all([other.waitForNavigation({ timeout: 90000 }), other.evaluate((saved) => { window.game.saveSystem.loadFromText(saved, { force: true }); }, text)]);
        await ready(other);
        const after = await site(other);
        // 廃止した標準（2048）で作ったワールドも、大きさを変えずに開ける。次に作る大きさは通常が選ばれる（仕様 #164）
        const old = await other.evaluate(() => {
          window.game.panels.open('save');
          const select = document.querySelector('#new-world-size');
          return { size: window.game.worldConfig.size, side: window.game.worldConfig.sizeX, options: [...select.options].map((option) => option.value).join(), chosen: select.value };
        });
        check('標準のセーブはそのまま開け、新しく作るのは通常と無限だけ', old.size === 'huge' && old.side === 2048 && old.options === 'giant,endless' && old.chosen === 'giant', old);
        check('読み込むと同じ所に Hub がある', after.built && after.hub.x === before.hub.x && after.hub.z === before.hub.z && after.chosen === startBiome, { before, after });
        await other.context().close();
      }
      await page.context().close();
    }));
  }

  // ニューゲームの画面: 最初は草原。前のセーブの注意が出ていても、はじめるボタンまで画面に入る
  await Promise.all([[1280, 720], [390, 844], [844, 390], [667, 375]].map(async ([width, height]) => {
    const page = await newPage({ width, height });
    await page.goto(`${BASE}index.html`);
    await page.waitForSelector('.title-menu__item', { timeout: 60000 });
    await page.waitForTimeout(2500);
    await page.evaluate(() => [...document.querySelectorAll('.title-menu__item')].find((node) => node.textContent.includes('ニューゲーム')).click());
    await page.waitForSelector('[data-biome]');
    await page.waitForTimeout(500);
    const view = await page.evaluate(() => {
      const first = document.querySelector('[data-biome][aria-pressed="true"]')?.dataset.biome;
      const warning = document.querySelector('.title-newgame__note--warn');
      warning.hidden = false;
      warning.textContent = 'ブラウザ内のセーブ（前回の続き）は新しいワールドで上書きされます。';
      const bottom = document.querySelector('.title-side').getBoundingClientRect().bottom; // ここより下は切れて見えない
      const boxes = [...document.querySelectorAll('[data-biome], #title-world-name, #title-seed, .title-newgame__start')].map((node) => node.getBoundingClientRect());
      document.querySelector('[data-biome="hills"]').click();
      return {
        sizes: [...document.querySelectorAll('[data-size]')].map((node) => node.dataset.size + (node.getAttribute('aria-pressed') === 'true' ? '*' : '')).join(), names: [...document.querySelectorAll('[data-size] .title-size__name')].map((node) => node.textContent).join(),
        first, levels: [...document.querySelectorAll('[data-biome] .title-size__detail')].map((node) => (node.offsetHeight ? node.textContent : '')).join(), count: boxes.length - 3, chosen: [...document.querySelectorAll('[data-biome][aria-pressed="true"]')].map((node) => node.dataset.biome),
        inside: boxes.every((box) => box.top >= 0 && box.bottom <= Math.min(window.innerHeight, bottom) && box.left >= 0 && box.right <= window.innerWidth), size: [...document.querySelectorAll('[data-biome]')].map((node) => node.getBoundingClientRect()).every((box) => box.width >= 44 && box.height >= 44),
      };
    });
    check(`${width}×${height}: 6つから選べて、難しさが出て、最初は草原`, view.count === 6 && view.first === 'plains' && view.levels === 'やさしい,ふつう,ふつう,ふつう,むずかしい,むずかしい' && view.chosen.join() === 'hills', view);
    check(`${width}×${height}: 大きさは通常と無限の2つで、最初は通常`, view.sizes === 'giant*,endless' && view.names === '通常,無限', view);
    check(`${width}×${height}: 全部画面に入り、44px 以上`, view.inside && view.size, view);
    if (width === 1280) {
      await page.fill('#title-seed', '12345');
      await page.fill('#title-world-name', '  丘の　工場<b>1</b>  ');
      await page.click('.title-newgame__start');
      await ready(page);
      check('画面で選んだ丘陵で始まる', (await site(page)).chosen === 'hills');
      // ワールド名（仕様 #832）: セーブに入り、セーブ画面で変えられ、タイトルのロードに出る
      const nameNow = () => page.evaluate(() => JSON.parse(window.game.saveSystem.exportText()).world.name);
      check('付けた名前がセーブに入る', await nameNow() === '丘の 工場<b>1</b>', await nameNow());
      await page.evaluate(() => { window.game.panels.open('save'); });
      await page.waitForSelector('#world-name', { state: 'attached' }); // 着陸シーンの間は画面が隠れている
      check('セーブ画面に名前が出る', await page.inputValue('#world-name') === '丘の 工場<b>1</b>');
      await page.evaluate(() => {
        const input = document.querySelector('#world-name');
        input.value = '北の丘';
        input.dispatchEvent(new Event('change'));
      });
      check('セーブ画面で名前を変えられる', await nameNow() === '北の丘', await nameNow());
      await page.goto(`${BASE}index.html`);
      await page.waitForSelector('.title-menu__item', { timeout: 60000 });
      await page.waitForTimeout(2500);
      await page.evaluate(() => [...document.querySelectorAll('.title-menu__item')].find((node) => node.textContent.includes('ロード')).click());
      await page.waitForSelector('.title-load__item--main');
      const label = await page.textContent('.title-load__item--main .title-load__name');
      check('タイトルのロードに名前が出る', label === '前回の続きから: 北の丘', label);
    }
    await page.context().close();
  }));
  check('エラーが無い', errors.length === 0, errors);
  console.log(fails ? `${fails} 件失敗` : 'すべて成功');
  await browser.close();
  process.exit(fails ? 1 : 0);
})();
