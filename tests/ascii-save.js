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
    const { progressText } = await import('./src/systems/hub.js');
    const { saveStore } = await import('./src/core/saveStore.js');
    const system = game.saveSystem;
    const original = system.serialize.bind(system);
    system.serialize = () => ({ ...original(), asciiTest: name });
    system.saveToBrowser();
    const stored = localStorage.getItem(saveStore.key);
    const exported = system.exportText();
    system.serialize = original;
    const headline = saveHeadline(stored);
    const read = [headline, saveHeadline(exported)].map((entry) => progressText(entry.progress, game.hub.phases));
    return { stored, exported, headline, read, summary: game.hub.progressSummary() };
  }, NAME);
  check('書き出したJSONがASCIIだけ', ASCII.test(out.exported));
  check('ブラウザ内のセーブがASCIIだけ', ASCII.test(out.stored));
  check('日本語と絵文字が元に戻る', JSON.parse(out.exported).asciiTest === NAME && JSON.parse(out.stored).asciiTest === NAME);
  check('保存日時と進行度を先頭から読める', out.headline.savedAt && out.read.every((text) => text && text === out.summary.text), out.read);
  check('セーブの進行度は番号だけで、文が入っていない', Object.values(JSON.parse(out.stored).progress).every((value) => typeof value === 'number') && out.headline.progress.phaseId === 0, out.headline.progress);

  // 3. 進行度の文は番号から作る。文が入った 2.64.0 までのセーブも先頭から読める
  const long = await page.evaluate(async () => {
    const { saveHeadline, toAsciiJson } = await import('./src/systems/saveSystem.js');
    const longest = game.hub.phases.map((phase) => `フェーズ${phase.number}「${phase.name}」 10/10`).sort((a, b) => b.length - a.length)[0];
    const save = { ...game.saveSystem.serialize(), progress: { text: longest, done: 100, total: 100, percent: 100 } };
    const { progressText } = await import('./src/systems/hub.js');
    const { phases } = game.hub;
    const base = { done: 9, total: 57, percent: 15 };
    const texts = [{ phaseId: 0, step: 0, steps: 7 }, { phaseId: 1, step: 2, steps: 5 }, { phaseId: 99, step: 1, steps: 3 }, { phaseId: 9, step: 3, steps: 3 }, { phaseId: 9, step: 3, steps: 3, done: 57 }].map((entry) => progressText({ ...base, ...entry }, phases));
    // 全部終えたとき
    const { hub } = game;
    const history = hub.history;
    hub.history = hub.tasks.map((task) => task.id);
    const finished = hub.progressSummary();
    hub.history = history;
    return { finished, longest, read: progressText(saveHeadline(toAsciiJson(save, 2)).progress, phases), texts };
  });
  check('文が入った前のセーブの進行度も読める', long.read === long.longest, long);
  check('全部終えたら最後のフェーズの番号になる', long.finished.phaseId === 9 && long.finished.step === long.finished.steps && long.finished.percent === 100 && long.finished.text === 'すべてのフェーズを完了', long.finished);
  check('番号からフェーズの名前が出る', JSON.stringify(long.texts) === JSON.stringify(['チュートリアル 1/7', 'フェーズ1「農業時代」 2/5', 'フェーズ 1/3', '最終納品を完了', 'すべてのフェーズを完了']), long.texts);

  // 途中にフェーズを足しても、前のセーブは同じフェーズ・同じ課題を指す
  const inserted = await page.evaluate(async () => {
    const { progressText } = await import('./src/systems/hub.js');
    const { hub } = game;
    const saved = hub.toJSON();
    const phases = hub.phases;
    const doneBefore = (id) => phases.slice(0, phases.findIndex((phase) => phase.id === id)).flatMap((phase) => phase.steps.map((step) => step.id));
    // 鉄鋼時代（phase_3）の1つ目まで終えたセーブ
    hub.loadFrom({ ...saved, history: [...hub.tutorial.map((task) => task.id), ...doneBefore('phase_3'), phases[2].steps[0].id] });
    const progress = hub.progressNumbers();
    const old = { ...hub.toJSON() };
    const before = progressText(progress, phases);
    // 2番目と3番目の間に新しいフェーズ（id は phase_10）を足し、並び順の番号だけ振り直す
    const list = game.data.phases.phases.map((phase) => ({ ...phase }));
    list.splice(2, 0, { id: 'phase_10', name: '新しい時代', steps: [{ ...phases[0].steps[0], id: 'f10_new', requires: [] }] });
    list.forEach((phase, index) => { phase.number = index + 1; });
    hub.phases = hub.buildPhases(list);
    hub.loadFrom(old);
    const result = { before, after: progressText(progress, hub.phases), kept: old.history.every((id) => hub.isDone(id)), now: hub.progressNumbers().phaseId, reached2: hub.phaseReached(2), reached10: hub.phaseReached(10) };
    hub.phases = phases;
    hub.loadFrom(saved);
    return result;
  });
  check('途中にフェーズが増えても、前のセーブは同じフェーズを指し、終えた課題も残る', inserted.before === 'フェーズ3「鉄鋼時代」 1/3' && inserted.after === 'フェーズ4「鉄鋼時代」 1/3' && inserted.kept && inserted.now === 10 && inserted.reached2 && inserted.reached10, inserted);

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
