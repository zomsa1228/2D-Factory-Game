/**
 * ghost-switch.js — 建築物を切り替えたとき、前のホログラム（建築プレビュー）が残らない確認。
 * 使い方: python3 -m http.server 8765 を起動してから node tests/ghost-switch.js（OUT_DIR で画像の置き場、ONLY=PC・スマホ縦・スマホ横 で分けて同時に動かせる）
 */
const { chromium, devices } = require('playwright');
const BASE = process.env.BASE_URL || 'http://localhost:8765/';
const OUT = process.env.OUT_DIR || '.';
let failed = 0;
const check = (name, ok, detail = '') => {
  if (!ok) failed += 1;
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${ok ? '' : ` — ${JSON.stringify(detail)}`}`);
};

(async () => {
  const only = process.env.ONLY?.split(',');
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  for (const [name, options] of [['PC', { viewport: { width: 1280, height: 760 } }], ['スマホ縦', devices['Pixel 7']], ['スマホ横', devices['Pixel 7 landscape']]]) {
    if (only && !only.includes(name)) continue;
    const context = await browser.newContext({ ...options, serviceWorkers: 'block' });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await require('./no-talk')(page);
    await page.route('https://fonts.**', (route) => route.abort());
    await page.goto(`${BASE}index.html?title=0&seed=12345&creative=1`);
    await page.waitForFunction(() => window.game?.farm && game.hud && game.player, null, { timeout: 90000 });
    await page.waitForTimeout(1000);
    const result = await page.evaluate((touch) => {
      game.loadGuard.config.sustainSeconds = 1e9;
      const mode = game.buildMode;
      const r = game.renderer;
      mode.enter();
      const x = Math.floor(game.player.position.x) + 4;
      const z = Math.floor(game.player.position.z) + 4;
      const show = (id) => {
        mode.select(id);
        mode.pointerIsTouch = touch;
        mode.cursor = { x, z, y: game.factory.groundTop(x, z), raw: { x: x + 0.5, z: z + 0.5 } };
        mode.refreshPreview();
      };
      const state = () => ({
        model: r.ghostModel?.root?.isEnabled() ? r.ghostModelDef : null,
        box: Boolean(r.ghost?.isVisible),
        front: Boolean(r.ghostArrow?.isVisible),
        line: (r.lineGhostPool ?? []).some((mesh) => mesh.isVisible),
        wire: Boolean(r.wireGhost),
      });
      const ids = [...game.data.buildings.values()].filter((def) => def.category !== 'hidden').map((def) => def.id);
      const placementOf = (id) => game.data.buildings.get(id).placement ?? 'single';
      const bases = ['smelter', 'belt_mk1', 'power_wire', 'foundation_2x2'].filter((id) => game.data.buildings.get(id));
      const bad = [];
      const kinds = new Set();
      const drawn = {};
      for (const id of ids) {
        kinds.add(placementOf(id));
        for (const from of bases) {
          if (from === id) continue;
          // 何も出ていない所から選んだときと、別の物から切り替えたときが同じ見た目になる
          show(id);
          r.hideGhost();
          mode.refreshPreview();
          const alone = JSON.stringify(state());
          show(from);
          if (Object.values(state()).some(Boolean)) drawn[from] = true;
          show(id);
          const after = JSON.stringify(state());
          if (alone !== after) bad.push({ from, id, alone, after });
        }
      }
      // 青い候補マスが出ている間のタッチ（普通のプレビューを出さない所）でも、前の設備が残らない
      show('smelter');
      mode.tailGhostPieces = () => [];
      mode.pointerIsTouch = true;
      mode.selectedTypeId = bases.find((id) => placementOf(id) === 'line');
      mode.refreshPreview();
      const tail = Object.values(state()).some(Boolean);
      delete mode.tailGhostPieces;
      show('smelter');
      return { count: ids.length, bases, drawn: Object.keys(drawn), kinds: [...kinds], bad: bad.length, sample: bad.slice(0, 4), tail };
    }, name !== 'PC');
    console.log(`     ${name}: ${result.count}種類、置き方 ${result.kinds.join('・')}、切り替え元 ${result.bases.join('・')}`);
    check(`${name}: 切り替え元のホログラムが実際に出ている`, result.bases.length === 4 && result.drawn.length === 4, result);
    check(`${name}: どれに切り替えても前のホログラムが残らない`, result.bad === 0, { bad: result.bad, sample: result.sample });
    check(`${name}: ベルトの候補マスが出ている間も残らない`, !result.tail);
    await page.evaluate(() => { game.buildMode.selectedTypeId = 'foundation_2x2'; game.buildMode.refreshPreview(); });
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${OUT}/ghost-switch-${name}.png` });
    check(`${name}: エラーが出ない`, errors.length === 0, errors);
    await context.close();
  }
  await browser.close();
  process.exit(failed ? 1 : 0);
})();
