// UIの操作確認（PC・スマホ横画面・スマホ縦画面）。使い方: python3 -m http.server 8765 を起動してから node tests/ui-ops.js
// Playwright が必要です（npm i playwright）。1つでも失敗したら終了コード 1
// SCREEN=PC（スマホ横・スマホ縦）で1つの画面だけ試せる。3つを別々に同時に動かすと早い
const { chromium, devices } = require('playwright');
const OUT = process.env.OUT_DIR || '.';
const BASE = process.env.BASE_URL || 'http://localhost:8765/';
/** アイコンの代わりに使ってはいけない記号（DESIGN.md）。×（U+00D7）は「鉄板×2」の掛け算にも使うので、✕（U+2715）と分けて見る */
const GLYPHS = '[⟲⟳♪▲▼▶◀↑↓✕✖✓✔○⚠🔒‹›]|^\\s*[×→←]\\s*$';
const SCREENS = [
  ['PC', { viewport: { width: 1280, height: 760 } }],
  ['スマホ横', { ...devices['iPhone 13 landscape'] }],
  ['スマホ縦', { ...devices['iPhone 13'] }],
];

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
  let fails = 0;
  const check = (name, ok, extra = '') => { console.log(`${ok ? 'OK  ' : 'FAIL'} ${name} ${extra}`); if (!ok) fails++; };

  for (const [name, opts] of SCREENS.filter(([label]) => !process.env.SCREEN || label === process.env.SCREEN)) {
    console.log('--- ' + name);
    const context = await browser.newContext(opts);
    const page = await context.newPage();
    await require('./no-talk')(page);
    page.setDefaultTimeout(15000); // 無いボタンを待って止まらない
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.route('https://fonts.**', (route) => route.abort());
    const tap = async (selector) => {
      const target = page.locator(selector).first();
      if (opts.hasTouch) await target.tap(); else await target.click();
      await page.waitForTimeout(350);
    };
    const shot = (label) => page.screenshot({ path: `${OUT}/ops_${name}_${label}.png` });
    /** 見えているボタンのうち、記号の文字をアイコンの代わりにしているもの */
    const glyphButtons = () => page.evaluate((pattern) => [...document.querySelectorAll('button, [role="button"]')]
      .filter((button) => button.offsetParent && [...button.querySelectorAll('*'), button].some((node) => [...node.childNodes].some((child) => child.nodeType === 3 && new RegExp(pattern, 'u').test(child.data))))
      .map((button) => button.textContent.trim()), GLYPHS);
    const checkGlyphs = async (where) => {
      const found = await glyphButtons();
      check(`${where}: 記号の文字のボタンが無い`, found.length === 0, found.join(','));
    };
    /** 右上の✕がアイコンで、画面の中にある */
    const checkClose = async (where, selector) => {
      const state = await page.evaluate((sel) => {
        const button = [...document.querySelectorAll(sel)].find((node) => node.offsetParent);
        const rect = button?.getBoundingClientRect();
        return { icon: Boolean(button?.querySelector('.icon--x')), inside: Boolean(rect && rect.top >= 0 && rect.right <= innerWidth + 1) };
      }, selector);
      check(`${where}: 右上の✕がアイコン`, state.icon && state.inside, JSON.stringify(state));
    };

    try {
      /* ---------- タイトル ---------- */
      await page.goto(`${BASE}index.html`);
      await page.waitForSelector('.title-screen.is-ready .title-menu__item');
      await page.waitForTimeout(800);
      check('タイトルに英字の大文字だけのラベルが無い', await page.evaluate(() => !/\b[A-Z]{3,}\b/.test(document.querySelector('.title-screen').innerText)));
      await tap('.title-menu__item >> nth=0');
      await checkClose('ニューゲーム', '.title-newgame .ui-close-x');
      await shot('title');

      /* ---------- ゲーム ---------- */
      await page.goto(`${BASE}index.html?creative=1&title=0`);
      await page.waitForFunction(() => window.game?.hud && window.game.loop?.tickCount > 5, null, { timeout: 60000 });
      await page.waitForTimeout(1500);
      // ソフトウェア描画（ヘッドレス）は FPS が 4〜6 しか出ず、負荷の緊急停止が UI 操作を邪魔するため、このテストでは止めない
      await page.evaluate(() => { game.loadGuard.config.sustainSeconds = 1e9; });
      // 着陸シーン・最初の会話・手順の案内が出ていたら閉じる
      for (const selector of ['.landing-skip', '.logi-comms__skip', '.hub-guide__close, .hub-guide .ui-close-x']) {
        const node = page.locator(selector).first();
        if (await node.isVisible().catch(() => false)) await node.dispatchEvent('click');
        await page.waitForTimeout(500);
      }
      await page.evaluate(() => game.logiComms.clear());

      await checkGlyphs('ふだんの画面');
      const overflow = await page.evaluate(() => [...document.querySelectorAll('.hud-menu .btn')].filter((button) => button.offsetParent).filter((button) => { const r = button.getBoundingClientRect(); return r.right > innerWidth + 1 || r.left < -1; }).length);
      check('右上メニューが画面内', overflow === 0);
      const small = await page.evaluate(() => [...document.querySelectorAll('.hud-menu .btn, .hotbar-slot')].filter((button) => button.offsetParent).map((button) => button.getBoundingClientRect()).filter((r) => r.width < 30 || r.height < 30).map((r) => `${Math.round(r.width)}x${Math.round(r.height)}`));
      check('押せる大きさ（30px以上）', small.length === 0, small.join(','));

      /* ---------- 建築 ---------- */
      await tap('.hud-menu button[aria-label="建築"]');
      check('建築モードに入る', await page.evaluate(() => game.buildMode.active));
      await tap('.palette-item:not([disabled]) >> nth=1');
      const selected = await page.evaluate(() => game.buildMode.selectedTypeId);
      check('建築メニューで設備を選べる', Boolean(selected), selected);
      check('建築の操作ボタンが画面内', await page.evaluate(() => { const r = document.querySelector('.palette-tools').getBoundingClientRect(); return r.bottom <= innerHeight + 1 && r.top >= 0; }));
      await checkGlyphs('建築');
      await tap('.palette-tools button[aria-label^="回転"]');
      await tap('.palette-tools button[aria-label="撤去"]');
      check('撤去モード切替', await page.evaluate(() => game.buildMode.removeMode));
      await tap('.palette-tools button[aria-label="撤去"], .palette-tools button[aria-label^="設置"]');
      // 素材が足りない: 薄い文字と点線の枠だけ（#689）
      const lacking = await page.evaluate(() => {
        game.setCreative(false, { silent: true });
        for (const def of game.data.buildings.values()) game.factory.unlocked.add(def.id);
        game.hud.renderBuildPalette();
        const node = document.querySelector('.palette-item.is-short:not(.is-locked)');
        if (!node) return null;
        const style = getComputedStyle(node);
        const probe = document.body.appendChild(document.createElement('i'));
        probe.style.color = 'var(--ink-faint)';
        const faint = getComputedStyle(probe).color;
        probe.remove();
        return { border: style.borderTopStyle, opacity: style.opacity, filter: style.filter, faint: getComputedStyle(node.querySelector('.palette-item__name')).color === faint };
      });
      check('素材不足は薄い文字と点線の枠だけ', lacking?.border === 'dashed' && lacking.opacity === '1' && lacking.filter === 'none' && lacking.faint, JSON.stringify(lacking));
      await shot('build');
      await page.evaluate(() => game.setCreative(true, { silent: true }));
      await tap('.palette-tools button[aria-label="終了"]');
      check('建築モードを終える', await page.evaluate(() => !game.buildMode.active));

      /* ---------- 画面の開け閉め ---------- */
      await tap('.hud-menu button[aria-label="持ち物"]');
      check('持ち物を開く', await page.evaluate(() => game.panels.current?.kind === 'inventory'));
      await checkGlyphs('持ち物');
      await checkClose('持ち物', '.panel__close');
      await tap('.panel__close');
      await page.waitForTimeout(250);
      check('✕で閉じる', await page.evaluate(() => !game.panels.current && document.querySelector('.panel-overlay').hidden));
      await tap('.hud-menu button[aria-label="メニュー"]');
      await tap('.menu-grid .btn:has-text("セーブ")');
      check('セーブを開く', await page.evaluate(() => game.panels.current?.kind === 'save'));
      await tap('.panel__close');
      await tap('.hud-menu button[aria-label="オプション"]');
      check('オプションを開く', await page.evaluate(() => game.panels.current?.kind === 'options'));
      const slider = page.locator('.sound-settings input[type=range]').first();
      await slider.scrollIntoViewIfNeeded();
      check('音量スライダーが見える', await slider.isVisible());
      await tap('.options-tabs [role=tab]:has-text("操作説明")');
      check('操作説明を開く', await page.evaluate(() => game.panels.optionsTab === 'help' && document.querySelector('.options-tabs .is-active').textContent === '操作説明'));
      await tap('.panel__close');
      if (await page.locator('.btn--sound').isVisible()) {
        const before = await page.evaluate(() => game.audio.settings.muted);
        await tap('.btn--sound');
        check('ミュート（アイコンが切り替わる）', await page.evaluate((was) => game.audio.settings.muted !== was && Boolean(document.querySelector(`.btn--sound .icon--volume-${was ? '2' : 'x'}`)), before));
        await tap('.btn--sound');
      }

      /* ---------- Hub・変圧器・中継器 ---------- */
      await page.evaluate(() => { game.panels.hubTab = 'cloud'; game.panels.open('hub'); });
      check('Hub のタブが「クラウド倉庫」', await page.evaluate(() => [...document.querySelectorAll('.panel [role=tab]')].some((tab) => tab.textContent === 'クラウド倉庫')));
      check('Hub のタブが画面内', await page.evaluate(() => [...document.querySelectorAll('.panel .tabs .tab')].every((tab) => { const r = tab.getBoundingClientRect(); return r.right <= innerWidth + 1 && r.left >= -1; })));
      await shot('hub');
      await tap('.panel__close');
      const placed = await page.evaluate(() => {
        const px = Math.floor(game.player.position.x);
        const pz = Math.floor(game.player.position.z);
        const ids = {};
        for (const type of ['transformer', 'repeater']) {
          for (let r = 3; r < 30 && !ids[type]; r += 1) for (let dx = -r; dx <= r && !ids[type]; dx += 1) {
            const result = game.factory.place(type, px + dx, pz + r, 0, null, { y: game.factory.groundLevel(px + dx, pz + r) });
            if (result.ok) ids[type] = result.building.id;
          }
        }
        return ids;
      });
      for (const [type, field, pick, label] of [['transformer', 'mode', 'pulse', '変圧器'], ['repeater', 'delay', 3, '中継器']]) {
        const before = await page.evaluate(([id]) => {
          const building = game.factory.buildings.get(id);
          const target = game.farmBuildingAction(building, game.data.buildings.get(building.typeId));
          game.interact({ kind: 'farmAction', building, ...target });
          return { mode: building.mode, delay: building.delay, open: game.panels.current?.kind === 'machine' };
        }, [placed[type]]);
        check(`${label}: 調べると画面が開き、設定は変わらない`, before.open && (type === 'transformer' ? (before.mode ?? 'on') === 'on' : (before.delay ?? 1) === 1), JSON.stringify(before));
        await tap('.choice-list__item >> nth=2');
        check(`${label}: 選んだ設定になる`, await page.evaluate(([id, key, value]) => game.factory.buildings.get(id)[key] === value && document.querySelectorAll('.choice-list__item.is-selected').length === 1, [placed[type], field, pick]));
        await shot(type);
        await tap('.panel__close');
      }

      /* ---------- 通知 ---------- */
      const toasts = await page.evaluate(() => {
        const played = [];
        const play = game.audio.play;
        game.audio.play = (sound) => played.push(sound);
        game.targeting.candidates = [];
        game.targeting.selectNearest();
        const failed = { tone: document.querySelector('.hud-toasts .toast:last-child').className, sounds: played.splice(0) };
        game.hud.toast('設置しました', 'good');
        const done = { tone: document.querySelector('.hud-toasts .toast:last-child').className, sounds: played.splice(0) };
        const before = document.querySelectorAll('.toast').length;
        game.events.emit('miner:full', { building: { x: 0, z: 0 }, resource: 'iron_ore' });
        const quiet = document.querySelectorAll('.toast').length === before;
        game.audio.play = play;
        return { failed, done, quiet };
      });
      check('できなかった通知は注意の色と音', /toast--warn/.test(toasts.failed.tone) && toasts.failed.sounds.includes('warn'), JSON.stringify(toasts.failed));
      check('できた通知は成功の色と音', /toast--good/.test(toasts.done.tone) && toasts.done.sounds.includes('success'), JSON.stringify(toasts.done));
      check('採掘機の満杯は知らせない', toasts.quiet);

      /* ---------- Logi の会話: スキップは✕と別の形 ---------- */
      await page.evaluate(() => { game.logiComms.clear(); game.logiComms.playDialog([{ speaker: 'logi', text: '確認用のセリフです。' }]); });
      check('Logi の会話の「スキップ」に言葉があり、✕ではない', await page.evaluate(() => { const button = document.querySelector('.logi-comms__skip'); return Boolean(button.offsetParent) && button.textContent === 'スキップ' && !button.querySelector('.icon--x'); }));
      await shot('dialog');
      await tap('.logi-comms__skip');
      check('「スキップ」で会話が終わる', await page.evaluate(() => !game.logiComms.active));

      /* ---------- 緊急停止 ---------- */
      await page.evaluate(() => { game.events.emit('loadGuard:paused', [{ label: 'FPS', value: '5', limit: '10 未満' }]); game.loadGuard.paused = true; });
      await checkClose('緊急停止', '.guard-dialog .ui-close-x');
      await shot('guard');
      await tap('.guard-dialog .ui-close-x');
      check('緊急停止を✕で閉じると再開する', await page.evaluate(() => document.querySelector('.guard-backdrop').hidden && !game.loadGuard.paused));

      await tap('.hotbar-slot >> nth=1');
      check('ホットバー2番を選ぶ', await page.evaluate(() => game.hotbar.selected === 1));
    } catch (error) {
      check('最後まで操作できる', false, error.message.split('\n')[0]);
      await shot('error').catch(() => {});
    }
    check('ページのエラーなし', errors.length === 0, errors.join(' | '));
    await context.close();
  }
  await browser.close();
  console.log(fails ? `${fails}件失敗` : 'すべて成功');
  process.exitCode = fails ? 1 : 0;
})();
