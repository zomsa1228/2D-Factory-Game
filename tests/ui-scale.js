// UIの大きさ・文字の大きさ（2.64.0）の確認。使い方: python3 -m http.server 8765 を起動してから node tests/ui-scale.js
// Playwright が必要です（npm i playwright）。1つでも失敗したら終了コード 1
// SCREEN=PC（スマホ横・スマホ縦）で1つの画面だけ試せる
const { chromium, devices } = require('playwright');
const OUT = process.env.OUT_DIR || '.';
const BASE = process.env.BASE_URL || 'http://localhost:8765/';
const SCREENS = [
  ['PC', { viewport: { width: 1280, height: 760 } }],
  ['スマホ横', { ...devices['iPhone 13 landscape'] }],
  ['スマホ縦', { ...devices['iPhone 13'] }],
];
const SIZES = [[0, 100], [0, 150], [150, 100], [150, 150], [50, 100], [100, 50]]; // [UIの大きさ, 文字の大きさ]

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
  let fails = 0;
  const check = (name, ok, extra = '') => { console.log(`${ok ? 'OK  ' : 'FAIL'} ${name} ${extra}`); if (!ok) fails++; };
  const near = (a, b, tolerance = 0.03) => Math.abs(a / b - 1) < tolerance;

  for (const [name, opts] of SCREENS.filter(([label]) => !process.env.SCREEN || label === process.env.SCREEN)) {
    console.log('--- ' + name);
    const context = await browser.newContext({ ...opts, ...(process.env.SHOTS ? { deviceScaleFactor: 1 } : {}) });
    const page = await context.newPage();
    page.setDefaultTimeout(20000);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.route('https://fonts.**', (route) => route.abort());
    const start = async () => {
      await page.goto(`${BASE}index.html?creative=1&title=0`);
      await page.waitForFunction(() => window.game?.hud && window.game.loop?.tickCount > 5, null, { timeout: 90000 });
      await page.evaluate(() => { game.loadGuard.config.sustainSeconds = 1e9; });
      for (const selector of ['.landing-skip', '.logi-comms__skip', '.hub-guide__close, .hub-guide .ui-close-x']) {
        const node = page.locator(selector).first();
        if (await node.isVisible().catch(() => false)) await node.dispatchEvent('click');
        await page.waitForTimeout(400);
      }
      await page.evaluate(() => game.logiComms.clear());
    };
    /** 画面に見えている大きさ: 文字は font-size × 掛かっている倍率、枠は getBoundingClientRect */
    const measure = () => page.evaluate(() => {
      const f = Number(getComputedStyle(document.documentElement).getPropertyValue('--view-f')) || 1;
      const font = (selector) => { const node = document.querySelector(selector); return node ? parseFloat(getComputedStyle(node).fontSize) * f : null; };
      const icon = document.querySelector('.panel__close .icon').getBoundingClientRect().width;
      return { title: font('.panel__title'), tab: font('.options-tabs .tab'), note: font('.save-note'), body: font('#ui-root'), icon };
    });
    const setSizes = (ui, text) => page.evaluate(([u, t]) => { game.settings.set('uiScale', u); game.settings.set('textScale', t); }, [ui, text]);

    try {
      await start();
      await page.evaluate(() => game.panels.open('options'));
      await page.waitForTimeout(300);
      const base = await measure();
      for (const [ui, text] of SIZES) {
        const at = `UI ${ui || '自動'}・文字 ${text}`;
        await setSizes(ui, text);
        await page.waitForTimeout(400);
        const now = await measure();
        const wantUi = (ui || 100) / 100;
        const wantText = text / 100;
        check(`${at}: 文字は「文字の大きさ」だけで変わる`, ['title', 'tab', 'note', 'body'].every((key) => near(now[key], base[key] * wantText)), JSON.stringify(now));
        check(`${at}: アイコンは「UIの大きさ」だけで変わる`, near(now.icon, base.icon * wantUi, 0.06), `${base.icon} → ${now.icon}`);
        const box = await page.evaluate(() => {
          const panel = document.querySelector('.panel-overlay > .panel');
          panel.scrollTop = 0;
          const r = panel.getBoundingClientRect();
          const close = panel.querySelector('.panel__close').getBoundingClientRect();
          panel.querySelector('.options-apply__btn').scrollIntoView({ block: 'nearest' });
          const apply = panel.querySelector('.options-apply__btn').getBoundingClientRect();
          const inside = (b) => b.left >= -1 && b.top >= -1 && b.right <= innerWidth + 1 && b.bottom <= innerHeight + 1;
          panel.scrollTop = 0;
          return { panel: inside(r), close: inside(close), apply: inside(apply), scrollX: panel.scrollWidth - panel.clientWidth };
        });
        check(`${at}: オプションの✕・適用が画面の中で、横にあふれない`, box.close && box.apply && (ui === 50 || box.scrollX <= 1), JSON.stringify(box));
        await page.evaluate(() => { game.panels.close(); });
        await page.waitForTimeout(250);
        const out = await page.evaluate(() => [...document.querySelectorAll('.hud-menu .btn')].filter((button) => button.offsetParent).filter((button) => { const r = button.getBoundingClientRect(); return r.left < -1 || r.right > innerWidth + 1 || r.top < -1; }).map((button) => button.textContent));
        check(`${at}: 右上メニューが全部画面の中（オプションを押して戻せる）`, out.length === 0, out.join(','));
        const overlap = await page.evaluate(() => {
          const names = ['.fps-stick', '.fps-btn--use', '.fps-btn--jump', '.fps-btn--slide', '.fps-btn--dash', '.fps-btn--sonar', '.fps-dpad', '.fps-btn--view', '.fps-btn--map'];
          const list = names.map((name) => [name, document.querySelector(`.touch-controls ${name}`)]).filter(([, node]) => node?.getClientRects().length).map(([name, node]) => [name, node.getBoundingClientRect()]);
          const hits = [];
          list.forEach(([a, p], i) => list.slice(i + 1).forEach(([b, q]) => {
            // 丸いボタンどうしなので中心の距離で見る（十字キーも外接円で見る）
            const distance = Math.hypot(p.left + p.width / 2 - q.left - q.width / 2, p.top + p.height / 2 - q.top - q.height / 2);
            if (distance < (p.width + q.width) / 2 - 6) hits.push(`${a}と${b}`);
          }));
          return hits;
        });
        if (name !== 'PC') check(`${at}: タッチのボタンが重ならない`, overlap.length === 0, overlap.join(','));
        if (process.env.SHOTS) {
          const shot = (label) => page.screenshot({ path: `${OUT}/scale_${name}_${ui}-${text}_${label}.jpg`, type: 'jpeg', quality: 80 });
          await shot('hud');
          await page.evaluate(() => game.buildMode.enter?.() ?? document.querySelector('.hud-menu button[aria-label="建築"]').click());
          await page.waitForTimeout(400);
          await shot('build');
          await page.evaluate(() => document.querySelector('.palette-tools button[aria-label="終了"]').click());
          await page.evaluate(() => game.panels.open('inventory'));
          await page.waitForTimeout(400);
          await shot('inventory');
          await page.evaluate(() => { game.panels.close(); game.panels.open('options'); const p = document.querySelector('.panel-overlay > .panel'); p.scrollTop = document.querySelector('.ui-scale-setting').offsetTop - 60; });
          await page.waitForTimeout(300);
          await shot('options');
          await page.evaluate(() => { game.panels.close(); });
        }
        await page.evaluate(() => { game.panels.open('options'); });
        await page.waitForTimeout(500);
      }

      /* 設定画面のスライダーと「適用」 */
      await setSizes(0, 100);
      await page.evaluate(() => { game.panels.close(); game.panels.open('options'); });
      const drag = (label, value) => page.evaluate(([l, v]) => {
        const input = document.querySelector(`input[aria-label="${l}"]`);
        input.value = v;
        input.dispatchEvent(new Event('input', { bubbles: true }));
        return [input.min, input.max].join('-');
      }, [label, value]);
      check('文字の大きさは 10〜150%', (await drag('文字の大きさ', 120)) === '10-150');
      check('動かしただけでは変わらない', await page.evaluate(() => game.settings.get('textScale') === 100));
      await page.evaluate(() => document.querySelector('.options-apply__btn').click());
      check('「適用」で文字だけ変わる', await page.evaluate(() => game.settings.get('textScale') === 120 && game.settings.get('uiScale') === 0));
      await page.evaluate(() => [...document.querySelectorAll('.view-scale-guard button')].find((button) => button.textContent === '元に戻す').click());
      check('「元に戻す」で戻る', await page.evaluate(() => game.settings.get('textScale') === 100));
      check('UIの大きさは 10〜150%', (await drag('UIの大きさ', 150)) === '10-150');

      /* 2.63.0 までに UIの大きさ を変えていた保存: 文字の見た目を引き継ぐ */
      await page.evaluate(() => {
        const stored = JSON.parse(localStorage.getItem('factory-proto.settings.v1') ?? '{}');
        delete stored.textScale;
        localStorage.setItem('factory-proto.settings.v1', JSON.stringify({ ...stored, uiScale: 70 }));
      });
      await start();
      check('前の保存（UI 70%）は文字も70%で始まる', await page.evaluate(() => game.settings.get('uiScale') === 70 && game.settings.get('textScale') === 70));
      await page.reload();
      await page.waitForSelector('.view-scale-guard button');
      await page.evaluate(() => document.querySelector('.view-scale-guard button').click());
      check('起動時の「初期設定に戻す」で両方戻る', await page.evaluate(() => { const s = JSON.parse(localStorage.getItem('factory-proto.settings.v1')); return s.uiScale === 0 && s.textScale === 100; }));
      check('ページのエラーが無い', errors.length === 0, errors.join(' / '));
    } catch (error) {
      check(`${name}: 途中で止まらない`, false, error.message);
    }
    await context.close();
  }
  await browser.close();
  process.exit(fails ? 1 : 0);
})();
