/**
 * ascii-save.js — セーブのJSONがASCIIだけになっているか（2.65.0）の確認。
 * 使い方: リポジトリをルートに http サーバーを立て、`node tests/ascii-save.js http://localhost:8000/`
 */
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const URL = process.argv[2] ?? 'http://localhost:8000/';
const ASCII = /^[\x00-\x7e]*$/;
const NAME = '鉄の駅「北」😀';
let failed = 0;
const check = (name, ok, detail = '') => {
  if (!ok) failed += 1;
  console.log(`${ok ? 'OK' : 'NG'} ${name}${ok ? '' : ` — ${JSON.stringify(detail)}`}`);
};
const ready = (page) => page.waitForFunction(() => window.game?.farm && window.game.hud, null, { timeout: 90000 });

(async () => {
  // 1. 同梱のテスト用セーブ（index.json はセーブではなく画面に出す一覧）
  const dir = path.join(__dirname, '../data/test-saves');
  const bad = fs.readdirSync(dir).filter((file) => file !== 'index.json' && !ASCII.test(fs.readFileSync(path.join(dir, file), 'utf8')));
  check('同梱のテスト用セーブがASCIIだけ', bad.length === 0, bad);

  const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] });
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, serviceWorkers: 'block' });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`${URL}?seed=4242&title=0`);
  await ready(page);

  // 2. 書き出し・ブラウザ内保存がASCIIだけで、日本語と絵文字が元に戻る
  const out = await page.evaluate(async (name) => {
    const { saveHeadline } = await import('./src/systems/saveSystem.js');
    const { saveStore } = await import('./src/core/saveStore.js');
    const system = game.saveSystem;
    const original = system.serialize.bind(system);
    system.serialize = () => ({ ...original(), asciiTest: name });
    system.saveToBrowser();
    const stored = localStorage.getItem(saveStore.key);
    const exported = system.exportText();
    system.serialize = original;
    return { stored, exported, headline: saveHeadline(stored), headlineExport: saveHeadline(exported), summary: game.hub.progressSummary() };
  }, NAME);
  check('書き出したJSONがASCIIだけ', ASCII.test(out.exported));
  check('ブラウザ内のセーブがASCIIだけ', ASCII.test(out.stored));
  check('日本語と絵文字が元に戻る', JSON.parse(out.exported).asciiTest === NAME && JSON.parse(out.stored).asciiTest === NAME);
  check('保存日時と進行度を先頭から読める', out.headline.savedAt && out.headline.progress?.text === out.summary.text && out.headlineExport.progress?.text === out.summary.text, out.headline);

  // 3. いちばん長くなる進行度でも先頭から読める
  const long = await page.evaluate(async () => {
    const { saveHeadline, toAsciiJson } = await import('./src/systems/saveSystem.js');
    const longest = game.hub.phases.map((phase) => `フェーズ${phase.number}「${phase.name}」 10/10`).sort((a, b) => b.length - a.length)[0];
    const save = { ...game.saveSystem.serialize(), progress: { text: longest, done: 100, total: 100, percent: 100 } };
    return { longest, read: saveHeadline(toAsciiJson(save, 2)).progress?.text };
  });
  check('長い進行度も読める', long.read === long.longest, long);

  // 4. 日本語がそのまま入った前のセーブと、ASCIIのセーブの両方を読み込める
  const loaded = await page.evaluate((text) => {
    const saved = JSON.parse(text);
    saved.inventory = { iron_ore: 7 };
    game.saveSystem.loadFromText(JSON.stringify(saved));
    const raw = game.inventory.toJSON().iron_ore;
    saved.inventory = { iron_ore: 9 };
    game.saveSystem.loadFromText(text.replace(/"inventory": \{[^}]*\}/, '"inventory": {"iron_ore": 9}'));
    return { raw, ascii: game.inventory.toJSON().iron_ore };
  }, out.exported);
  check('前の形のセーブもASCIIのセーブも読み込める', loaded.raw === 7 && loaded.ascii === 9, loaded);

  // 5. 開き直して、ブラウザ内のセーブから続きを始められる
  await page.evaluate(() => game.saveSystem.saveToBrowser());
  await page.goto(URL);
  await page.locator('.title-menu__item', { hasText: 'ロード' }).click();
  const main = page.locator('.title-load__item--main');
  await main.waitFor();
  check('ロード画面に進行度が日本語で出る', (await main.innerText()).includes(out.summary.text) && !(await main.isDisabled()), await main.innerText());

  // 6. 日本語がそのまま入った今までのセーブは、開いたときに書き直す。壊れたものには触らない
  const raw = JSON.stringify({ ...JSON.parse(out.stored), asciiTest: NAME });
  const broken = '{"format":"こわれた';
  const convert = async (current, old) => {
    await page.evaluate(([a, b]) => { localStorage.setItem('factory-proto-world-2', a); localStorage.setItem('factory-proto-world', b); }, [current, old]);
    await page.goto(URL);
    await page.locator('.title-menu__item', { hasText: 'ロード' }).waitFor();
    return page.evaluate(() => [localStorage.getItem('factory-proto-world-2'), localStorage.getItem('factory-proto-world')]);
  };
  const [now, before] = await convert(raw, raw);
  check('今までのセーブがASCIIに変わり、中身は同じ', !ASCII.test(raw) && ASCII.test(now) && JSON.stringify(JSON.parse(now)) === raw);
  check('2.60 までのセーブもASCIIに変わり、中身は同じ', ASCII.test(before) && JSON.stringify(JSON.parse(before)) === raw);
  const [keptNow, keptBefore] = await convert(raw, broken);
  check('壊れたセーブは元のまま残す', ASCII.test(keptNow) && keptBefore === broken);

  check('画面のエラーなし', errors.length === 0, errors);
  await browser.close();
  console.log(failed ? `${failed} 件の失敗` : 'すべてOK');
  process.exit(failed ? 1 : 0);
})();
