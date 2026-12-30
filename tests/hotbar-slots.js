// ホットバーも持ち物の枠（仕様 #869）。使い方: python3 -m http.server 8765 を起動してから node tests/hotbar-slots.js（ONLY=PC などで1つだけ）
const { chromium, devices } = require('playwright');
const TARGETS = [['PC', { viewport: { width: 1366, height: 768 } }], ['pad', { viewport: { width: 1280, height: 720 } }], ['縦', devices['iPhone 13']], ['横', devices['iPhone 13 landscape']]];
(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  let fails = 0;
  for (const [name, options] of TARGETS.filter(([label]) => !process.env.ONLY || process.env.ONLY.split(',').includes(label))) {
    const check = (label, ok, extra = '') => { console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}: ${label} ${ok ? '' : JSON.stringify(extra)}`); if (!ok) fails += 1; };
    const page = await (await browser.newContext(options)).newPage();
    page.setDefaultTimeout(60000);
    page.on('pageerror', (error) => check('エラーが出ない', false, error.message));
    await require('./no-talk')(page);
    await page.route('https://fonts.**', (route) => route.abort());
    if (name === 'pad') await page.addInitScript(() => {
      window.padDown = new Set();
      navigator.getGamepads = () => [{ id: 'Xbox', index: 0, connected: true, mapping: 'standard', timestamp: performance.now(), axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: window.padDown.has(i), touched: false, value: window.padDown.has(i) ? 1 : 0 })) }];
    });
    await page.goto(`${process.env.BASE_URL || 'http://localhost:8765/'}index.html?title=0&seed=12345`);
    await page.waitForFunction(() => window.game?.hud && window.game.player, null, { timeout: 90000 });
    await page.waitForFunction(() => { const box = document.querySelector('.loading'); return !box || getComputedStyle(box).display === 'none'; });
    await page.evaluate(() => {
      game.engine?.setHardwareScalingLevel?.(6);
      game.loadGuard.config.sustainSeconds = 1e9;
      window.put = (layout, selected = -1) => { // { 枠: [品物, 数] }
        game.inventory.slots = Array.from({ length: game.inventory.maxStacks }, (_, i) => (layout[i] ? { itemId: layout[i][0], amount: layout[i][1] } : null));
        game.hotbar.selected = selected;
        game.inventory.notify();
      };
      window.at = (i) => { const s = game.inventory.slots[i]; return s ? `${s.itemId}:${s.amount}` : null; };
    });

    if (name === 'PC') {
      const r = await page.evaluate(() => {
        const out = {};
        const { inventory, hotbar } = game;
        out.size = inventory.maxStacks;
        put({}); inventory.add('iron_ore', 70); inventory.add('sword', 1); inventory.add('seeds', 3);
        out.pickup = [at(9), at(10), at(0), at(1)];
        put({}, 0); inventory.add('pickaxe', 1); out.toolAvoidsHand = [at(0), at(1)];
        put({ 2: ['iron_ore', 5] }); inventory.add('iron_ore', 1); out.merge = at(2);
        put(Object.fromEntries(Array.from({ length: 27 }, (_, i) => [9 + i, ['stone_x', 1]]))); inventory.add('iron_ore', 1); out.overflow = at(0);
        put({ 0: ['iron_ore', 10], 9: ['iron_ore', 4] }); inventory.remove('iron_ore', 6); out.craft = [at(0), at(9)];
        put({ 0: ['seeds', 2], 1: ['seeds', 5], 9: ['seeds', 5] }, 1); hotbar.consume('seeds', 4); out.held = [at(0), at(1), at(9)]; hotbar.consume('seeds', 3); out.heldRest = [at(0), at(1), at(9)];
        put({ 0: ['iron_ore', 5], 1: ['axe', 1] }, 0); out.ore = [hotbar.selectedEntry, hotbar.entry(0)?.item, document.querySelector('.hud-hotbar-label').textContent]; hotbar.select(1); out.axe = hotbar.selectedEntry?.item;
        put({ 3: ['iron_ore', 5], 20: ['iron_ore', 5], 30: ['axe', 1], 31: ['iron_ore', 60] }); inventory.sortBy((a, b) => (a < b ? -1 : 1)); out.sort = [at(3), at(9), at(10), at(11), at(20)];
        // 食べる: 手に持っている枠から減る
        put({ 0: ['baked_potato', 5], 9: ['baked_potato', 5] }, 0); game.player.health = 10; game.combat.readyTick = 0; game.useSelectedTool(); out.eat = [at(0), at(9)];
        // バッグ
        put({ 0: ['bag_x', 1] }); inventory.clear();
        const bag = [...game.data.items.values()].find((i) => i.gearSlot === 'back').id;
        inventory.add(bag, 1); game.gear.equip(bag); out.bag = inventory.maxStacks; game.gear.unequip('back'); out.unbag = inventory.maxStacks;
        // 倒れたとき: 45枠＋装備2つが1つの箱に入る
        inventory.clear(); inventory.add(bag, 1); game.gear.equip(bag);
        const kinds = [...game.data.items.values()].filter((i) => i.stackSize === 64 && !i.gearSlot).slice(0, 45); for (const k of kinds) inventory.add(k.id, 64);
        out.full = inventory.usedStacks();
        const crate = game.deathCrates.dropAll(); out.crate = [crate.toHub, crate.total, Object.values(crate.building?.storage ?? {}).reduce((a, b) => a + b, 0)]; out.after = [inventory.maxStacks, inventory.usedStacks()];
        return out;
      });
      check('合計36枠', r.size === 36, r.size);
      check('鉱石は上の持ち物、武器と種はホットバーへ', r.pickup.join() === 'iron_ore:64,iron_ore:6,sword:1,seeds:3', r.pickup);
      check('素手で選んでいる空きの枠に、道具は入らない', r.toolAvoidsHand.join() === ',pickaxe:1', r.toolAvoidsHand);
      check('同じ物はホットバーの枠にも重なる', r.merge === 'iron_ore:6', r.merge);
      check('上がいっぱいならホットバーへ', r.overflow === 'iron_ore:1', r.overflow);
      check('製作では上の持ち物から先に減る', r.craft.join() === 'iron_ore:8,', r.craft);
      check('手に持っている枠から減る', r.held.join() === 'seeds:2,seeds:1,seeds:5' && r.heldRest.join() === 'seeds:2,,seeds:3', [r.held, r.heldRest]);
      check('鉱石を選んでいる間は素手（名前は出る）', r.ore[0] === null && r.ore[1] === 'iron_ore' && r.ore[2].length > 0 && r.axe === 'axe', r.ore);
      check('整理はホットバーを動かさない', r.sort.join() === 'iron_ore:5,axe:1,iron_ore:64,iron_ore:1,', r.sort);
      check('食べると、手に持っている枠から減る', r.eat.join() === 'baked_potato:4,baked_potato:5', r.eat);
      check('バッグで45枠、外すと36枠', r.bag === 45 && r.unbag === 36, [r.bag, r.unbag]);
      check('倒れたとき、全部が1つの箱に入る', r.full === 45 && !r.crate[0] && r.crate[1] === r.crate[2] && r.after.join() === '36,0', [r.full, r.crate, r.after]);

      // 前のセーブ: 登録していた物を同じ番号へ1枠分だけ移す。今のセーブ: 並びがそのまま戻る
      const save = await page.evaluate(async () => {
        put({}); const base = JSON.parse(game.saveSystem.exportText());
        const old = structuredClone(base);
        old.inventory = { axe: 1, bread: 70, iron_ore: 20, sword: 1 };
        old.inventoryLayout = [['iron_ore', 20], ['axe', 1], ['bread', 64], null, ['bread', 6], ['sword', 1], ...Array(21).fill(null)];
        old.hotbar = { slots: [null, null, { item: 'axe' }, { item: 'bread' }, { item: 'bow' }, null, null, null, null], dismissed: ['sword'], selected: 2 };
        game.applySave(old);
        const a = [at(2), at(3), at(4), at(9), at(11), at(13), at(14), game.hotbar.selectedEntry?.item, game.inventory.count('bread')];
        put({ 0: ['iron_ore', 3], 5: ['sword', 1], 35: ['bread', 2] }, 5);
        const now = JSON.parse(game.saveSystem.exportText()); put({}); game.applySave(now);
        return { a, b: [at(0), at(5), at(35), game.hotbar.selectedEntry?.item, game.inventory.usedStacks()] };
      });
      check('前のセーブの登録が同じ番号に移る', save.a.join() === 'axe:1,bread:64,,iron_ore:20,,bread:6,sword:1,axe,70', save.a);
      check('今のセーブは並びがそのまま戻る', save.b.join() === 'iron_ore:3,sword:1,bread:2,sword,3', save.b);
    }

    await page.evaluate(() => { put({ 0: ['pickaxe', 1], 1: ['axe', 1], 4: ['iron_ore', 12], 9: ['iron_ore', 64], 10: ['wood', 30], 11: ['sword', 1] }, 0); game.panels.open('inventory'); });
    await page.waitForTimeout(600);
    const look = await page.evaluate(() => {
      const grids = [...document.querySelectorAll('.panel .slot-grid--inventory')];
      const rect = (n) => n.getBoundingClientRect();
      return { counts: grids.map((g) => g.children.length), below: rect(grids[1]).top >= rect(grids[0]).bottom, same: Math.abs(rect(grids[0].children[0]).width - rect(grids[1].children[0]).width) < 1, right: rect(grids[1]).right <= innerWidth, list: document.querySelector('.panel .equip-row') === null, text: document.querySelector('.panel').innerText.includes('登録') };
    });
    check('27枠の下にホットバーの9枠が同じ大きさで並ぶ', look.counts.join() === '27,9' && look.below && look.same && look.right, look);
    check('登録の一覧が無い', look.list && !look.text);
    if (process.env.OUT_DIR) await page.screenshot({ path: `${process.env.OUT_DIR}/hotbar-slots-${name}.png` });
    const slot = (i) => page.locator(`[data-xfer="inv:${i}"]`);
    const at = (...list) => page.evaluate((l) => l.map((i) => window.at(i)), list);
    if (name === 'PC') {
      await slot(11).hover(); await page.keyboard.press('Digit1'); await page.waitForTimeout(300);
      check('枠にカーソルを合わせて1: 入れ替わる', (await at(0, 11)).join() === 'sword:1,pickaxe:1', await at(0, 11));
      await page.keyboard.press('Digit6'); await page.waitForTimeout(300);
      check('続けて6: 空きの番号へ動く', (await at(5, 11)).join() === 'pickaxe:1,', await at(5, 11));
      await slot(9).dragTo(slot(8)); await page.waitForTimeout(300);
      check('ドラッグでホットバーへ', (await at(8, 9)).join() === 'iron_ore:64,', await at(8, 9));
      await slot(0).hover(); await page.waitForTimeout(200);
      check('ポップアップに武器の性能が出る', /威力/.test(await page.locator('.item-popup').innerText()));
      await page.evaluate(() => game.panels.close()); await page.waitForTimeout(500);
      check('閉じたあと、選んでいる枠は変わらない', await page.evaluate(() => game.hotbar.selected) === 0, await page.evaluate(() => game.hotbar.selected));
    } else if (name === 'pad') {
      const push = async (button) => { await page.evaluate((b) => window.padDown.add(b), button); await page.waitForTimeout(500); await page.evaluate(() => window.padDown.clear()); await page.waitForTimeout(500); };
      const focus = () => page.evaluate(() => document.querySelector('.pad-focus')?.dataset.xfer ?? null);
      const go = async (key) => { await page.evaluate((k) => game.gamepad.setFocus(document.querySelector(`[data-xfer="${k}"]`), [...document.querySelectorAll(".panel button")]), key); };
      await go('inv:27'); await push(13);
      check('十字キーの下で、上の持ち物からホットバーへ移る', (await focus()) === 'inv:0', await focus());
      await go('inv:10'); await push(0); await go('inv:3'); await push(0);
      check('Aで選んでAで置く', (await at(3, 10)).join() === 'wood:30,', await at(3, 10));
    } else {
      await slot(10).tap(); await page.waitForTimeout(300); await slot(3).tap(); await page.waitForTimeout(300);
      check('押して選び、ホットバーの枠を押すと動く', (await at(3, 10)).join() === 'wood:30,', await at(3, 10));
    }
    // 倉庫の画面にもホットバーが並び、反対側へ送ると拾った時と同じ順に入る
    const box = await page.evaluate(() => {
      put({});
      game.setCreative(true, { silent: true });
      const p = game.player.position; let made = null;
      for (let d = 3; d < 12 && !made?.ok; d += 1) made = game.factory.place('storage', Math.floor(p.x) + d, Math.floor(p.z) + d, 0, { storage: { iron_ore: 10, sword: 1 } });
      if (!made?.ok) return { reason: made?.reason };
      game.panels.open('machine', made.building.id);
      const grids = document.querySelectorAll('.panel .slot-grid--inventory').length;
      const t = game.panels.transfer; const key = (item) => [...t.endpoints].find(([, e]) => e.group !== 'inv' && e.get()?.item === item)[0];
      t.quickMove(key('iron_ore')); t.quickMove(key('sword'));
      return { grids, ore: at(9), sword: at(0) };
    });
    await page.waitForTimeout(400);
    check('倉庫の画面でも同じ', box.grids === 2 && box.ore === 'iron_ore:10' && box.sword === 'sword:1', box);
    if (process.env.OUT_DIR) await page.screenshot({ path: `${process.env.OUT_DIR}/hotbar-box-${name}.png` });
    await page.context().close();
  }
  await browser.close();
  console.log(fails ? `${fails} 件失敗` : '全部OK');
  process.exit(fails ? 1 : 0);
})();
