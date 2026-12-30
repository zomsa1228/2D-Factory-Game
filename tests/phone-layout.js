// スマホ縦・横の配置（2.85.0、仕様 #700）の確認。使い方: python3 -m http.server 8765 を起動してから node tests/phone-layout.js
// SCREEN=縦（横・小さい縦・小さい横）で1つの画面だけ試せる。Playwright が必要です（npm i playwright）。1つでも失敗したら終了コード 1
const { chromium, devices } = require('playwright');
const BASE = process.env.BASE_URL || 'http://localhost:8765/';
const small = (width, height) => ({ viewport: { width, height }, hasTouch: true, isMobile: true, deviceScaleFactor: 1 });
const SCREENS = [['縦', { ...devices['iPhone 13'] }], ['横', { ...devices['iPhone 13 landscape'] }], ['小さい縦', small(320, 568)], ['小さい横', small(568, 320)], ['SE横', small(667, 375)], ['細い縦', small(360, 640)], ['細い横', small(640, 360)]];

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  let fails = 0;
  await Promise.all(SCREENS.filter(([label]) => !process.env.SCREEN || label === process.env.SCREEN).map(async ([label, options]) => {
    const check = (name, ok, extra = '') => { console.log(`${ok ? 'OK  ' : 'FAIL'} ${label}: ${name} ${extra}`); if (!ok) fails += 1; };
    const page = await (await browser.newContext(options)).newPage();
    page.on('pageerror', (error) => check('エラーが出ない', false, error.message));
    await page.route('https://fonts.**', (route) => route.abort());
    try {
      await page.goto(`${BASE}index.html?title=0&seed=12345`);
      await page.waitForFunction(() => window.game?.hud && window.game.player && window.game.bgm, null, { timeout: 90000 });
      await page.evaluate(() => {
        window.game.loadGuard.config.sustainSeconds = 1e9;
        window.game.setCreative(true, { silent: true });
        window.game.logiComms.clear();
        window.game.logiComms.enqueue = () => {};
      });
      await page.waitForFunction(() => { const box = document.querySelector('.loading'); return !box || getComputedStyle(box).display === 'none'; }, null, { timeout: 40000 });

      const hud = await page.evaluate(() => {
        const text = document.querySelector('.hud-health__text');
        const range = document.createRange();
        range.selectNodeContents(text);
        const hidden = ['スライド', 'ジャンプ', 'ダッシュ', '使う'].filter((name) => {
          const button = document.querySelector(`.touch-controls [aria-label="${name}"]`);
          if (!button) return true;
          const rect = button.getBoundingClientRect();
          return !button.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
        });
        const line = range.getBoundingClientRect();
        const box = document.querySelector('.hud-health').getBoundingClientRect();
        // 行の枠には文字の上下の空きも入るので、文字の大きさと、真ん中からのずれで見る
        const shift = Math.abs((line.top + line.bottom) / 2 - (box.top + box.bottom) / 2);
        return { hidden, over: parseFloat(getComputedStyle(text).fontSize) / 2 + shift - box.height / 2 };
      });
      check('操作ボタンが何にも隠れていない', hud.hidden.length === 0, hud.hidden.join(','));
      check('体力の文字が枠に収まる', hud.over <= 0, `${hud.over}`);

      if (process.env.OUT_DIR) await page.screenshot({ path: `${process.env.OUT_DIR}/layout-hud-${label}.png` });
      await page.evaluate(() => window.game.panels.open('inventory'));
      await page.waitForTimeout(400);
      if (process.env.OUT_DIR) await page.screenshot({ path: `${process.env.OUT_DIR}/layout-${label}.png` });
      const overlaps = await page.evaluate(() => {
        const slots = [...document.querySelectorAll('.gear-slot')].map((node) => ({ name: node.innerText.trim(), rect: node.getBoundingClientRect() }));
        const frame = document.querySelector('.gear-window').getBoundingClientRect();
        const found = [];
        slots.forEach((a, i) => {
          if (a.rect.bottom > frame.bottom + 1 || a.rect.top < frame.top - 1) found.push(`${a.name}が枠の外`);
          for (const b of slots.slice(i + 1)) if (a.rect.left < b.rect.right && b.rect.left < a.rect.right && a.rect.top < b.rect.bottom - 0.5 && b.rect.top < a.rect.bottom - 0.5) found.push(`${a.name}×${b.name}`);
        });
        return found;
      });
      check('装備欄の枠と文字が重ならない', overlaps.length === 0, overlaps.join(','));

      // 開く・閉じる動きが終わって、ボタンの位置が決まるまで待つ
      const settle = () => page.evaluate(() => Promise.all(document.querySelector('.panel-overlay').getAnimations({ subtree: true }).filter((run) => run.effect.getComputedTiming().iterations !== Infinity).map((run) => run.finished.catch(() => {}))));
      await settle();
      // ✕の外側へ、中心から20px ずらしてタッチしても閉じる。ボタンから離れた所では何も起きない
      const close = await page.locator('.panel .panel__close').boundingBox();
      await page.touchscreen.tap(close.x + close.width / 2 - 20, close.y + close.height / 2);
      await page.waitForTimeout(300);
      check('✕のすぐ外を押しても閉じる', await page.evaluate(() => !window.game.panels.isOpen));
      await page.evaluate(() => window.game.panels.open('inventory'));
      await page.waitForTimeout(300);
      await settle();
      await page.touchscreen.tap(close.x + close.width / 2 - 34, close.y + close.height / 2);
      await page.waitForTimeout(300);
      check('✕から離れた所を押しても閉じない', await page.evaluate(() => window.game.panels.isOpen));
      await page.evaluate(() => { window.game.panels.close(); window.game.panels.open('options'); });
      await page.waitForTimeout(300);
      await settle();
      const tab = await page.locator('.panel .tab', { hasText: '操作説明' }).boundingBox();
      await page.touchscreen.tap(tab.x + tab.width / 2, tab.y + tab.height / 2 + 18);
      await page.waitForTimeout(300);
      check('タブのすぐ下を押しても切り替わる', await page.evaluate(() => window.game.panels.optionsTab === 'help'));
      await page.evaluate(() => {
        const { game } = window;
        game.panels.close();
        const at = game.player.position;
        game.enterVehicle(game.vehicles.spawn('explorer', Math.floor(at.x) + 3, Math.floor(at.z) + 3, 0));
      });
      await page.waitForTimeout(500);
      if (process.env.OUT_DIR) await page.screenshot({ path: `${process.env.OUT_DIR}/layout-drive-${label}.png` });
      const covered = await page.evaluate(() => {
        const buttons = [...document.querySelectorAll('.drive-pad__btn, .drive-bar__buttons .btn')].filter((node) => node.offsetParent);
        const names = buttons.filter((button) => {
          const rect = button.getBoundingClientRect();
          // 四隅の少し内側と真ん中が、どれもそのボタンに届く
          return [[0.5, 0.5], [0.15, 0.2], [0.85, 0.2], [0.15, 0.8], [0.85, 0.8]].some(([x, y]) => !button.contains(document.elementFromPoint(rect.x + rect.width * x, rect.y + rect.height * y)));
        }).map((button) => button.innerText.trim() || button.getAttribute('aria-label'));
        return { count: buttons.length, names };
      });
      check('運転中のボタンが何にも隠れていない', covered.count >= 5 && covered.names.length === 0, JSON.stringify(covered));
    } catch (error) {
      check('最後まで動く', false, error.message);
    }
  }));
  await browser.close();
  console.log(fails ? `失敗 ${fails}` : '全部OK');
  process.exit(fails ? 1 : 0);
})();
