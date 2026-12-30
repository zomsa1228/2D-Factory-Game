// 銃の扱い（2026-12-25）: 枠・射撃モード・レーザー・殴る・銃剣・コントローラーの割り当て・前のセーブの引き継ぎの確認。
// 使い方: python3 -m http.server 8765 を起動してから node tests/gun-handling.js
// Playwright が必要です。1つでも失敗したら終了コード 1
const { chromium } = require('playwright');
const BASE = process.env.BASE_URL || 'http://localhost:8765/';

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  let fails = 0;
  const check = (name, ok, extra = '') => { console.log(`${ok ? 'OK  ' : 'FAIL'} ${name} ${ok ? '' : JSON.stringify(extra)}`); if (!ok) fails += 1; };
  const errors = [];
  const page = await (await browser.newContext({ viewport: { width: 640, height: 400 }, serviceWorkers: 'block' })).newPage();
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('https://fonts.**', (route) => route.abort());
  await page.addInitScript(() => {
    // 前の初期値（ソナー V）で保存してある設定から始める
    localStorage.setItem('factory-proto.settings.v1', JSON.stringify({ keysVersion: 2, keys: { sonar: ['KeyV'], reload: ['KeyR'] }, padVersion: 2, pad: { jump: ['X'], reload: ['R3'] } }));
    window.pad = { connected: true, index: 0, mapping: 'standard', axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })) };
    navigator.getGamepads = () => (window.padOn ? [window.pad] : []);
  });
  await page.goto(`${BASE}index.html?title=0&seed=12345&creative=1&tutorial=0`);
  await page.waitForFunction(() => window.game?.hud && window.game.player && window.game.frameScheduler, null, { timeout: 90000 });
  await page.waitForTimeout(3000);
  const r = await page.evaluate(async () => {
    const { game } = window;
    const { gunsmith, gunMelee, player, input, combat, fpAim, cameraRig } = game;
    if (game.loadGuard?.config) game.loadGuard.config.sustainSeconds = 1e9;
    game.frameScheduler.stop();
    game.engine.getDeltaTime = () => 25;
    game.scene.render = () => {};
    // 予約した当たりは実時間で待つので、時計もコマに合わせて進める
    let clock = performance.now();
    performance.now = () => clock;
    const step = (n = 1) => { for (let i = 0; i < n; i += 1) { clock += 25; game.frame(); } };
    const hold = (id) => { if (game.inventory.count(id) < 1) game.inventory.add(id, 1); game.hotbar.assign(0, id); game.hotbar.select(0); step(4); };
    const out = {};
    const { data } = game;

    // 枠
    const guns = gunsmith.guns();
    out.laserSlot = data.items.get('under_laser').attachment.slot;
    out.greenSlot = data.items.get('under_laser_green').attachment.slot;
    out.irons = [...data.items.keys()].filter((id) => id.startsWith('sight_iron'));
    out.noRail = gunsmith.check('gun_kar98k', 'under_laser');
    out.m4 = ['under_laser', 'barrel_bayonet'].map((id) => gunsmith.attach('gun_m4a1', id).ok);
    out.color = [gunsmith.apply('gun_m4a1', data.items.get('gun_m4a1').equip).laser];
    gunsmith.attach('gun_m4a1', 'under_laser_green');
    out.color.push(gunsmith.apply('gun_m4a1', data.items.get('gun_m4a1').equip).laser);
    out.sides = gunsmith.installed('gun_m4a1', 'side');
    out.spread = (({ spreadHip, spreadAds }) => ({ spreadHip, spreadAds }))(gunsmith.apply('gun_m4a1', data.items.get('gun_m4a1').equip));
    out.badModes = guns.filter((gun) => !gunsmith.fireModes(gun.id).includes(gun.equip.fireMode ?? 'single')).map((gun) => gun.id);

    // 前のセーブ
    const { migrateGunIds } = await import('./src/systems/gunMigration.js');
    const old = migrateGunIds({ gunsVersion: 3, inventory: { slots: [{ item: 'sight_iron_notch', count: 2 }] }, gunsmith: { version: 3, loadouts: { gun_m4a1: { sight: ['sight_iron_aperture'], underbarrel: ['under_laser', 'grip_alloy_vertical'] } } } });
    out.migrated = { loadout: old.gunsmith.loadouts.gun_m4a1, returned: old.gunMigrationReturned, item: old.inventory.slots[0], version: old.gunsVersion };
    out.keys = { sonar: game.settings.keys.sonar, melee: game.settings.keys.melee, fireMode: game.settings.keys.fireMode };

    // 射撃モード: B で切り替え
    const key = (code, down) => window.dispatchEvent(new KeyboardEvent(down ? 'keydown' : 'keyup', { code, key: code, bubbles: true }));
    hold('gun_m4a1');
    const modes = [gunsmith.fireMode('gun_m4a1')];
    for (let i = 0; i < gunsmith.fireModes('gun_m4a1').length; i += 1) { key('KeyB', true); step(1); key('KeyB', false); step(1); modes.push(gunsmith.fireMode('gun_m4a1')); }
    out.modes = { list: gunsmith.fireModes('gun_m4a1'), modes };

    // 一人称で、着陸した所から離れる向き（何も無い側）を向く
    fpAim.toggleView(true);
    cameraRig.yaw += Math.PI;
    if ('targetYaw' in cameraRig) cameraRig.targetYaw = cameraRig.yaw;
    step(60);
    out.laserShown = Boolean(game.laserSight.shown);

    // 走る確認のじゃまになる木・段・着陸した所の円を無くす
    player.isBlocked = () => false;
    player.keepInArea = () => {};
    player.edgeBlockedAt = null;
    // 的を1つだけ、向いている方の away マス先に置く
    let target;
    const forward = () => cameraRig.groundForward();
    const put = (away) => {
      const f = forward();
      target = { id: 't', building: { id: -1, typeId: 'none', hp: 100000 }, center: { x: player.position.x + f.x * away, y: player.position.y + 1, z: player.position.z + f.z * away }, radius: 0.48 };
    };
    combat.targets = () => [target];
    const damage = (fn) => { const before = target.building.hp; fn(); return before - target.building.hp; };
    const tap = () => { key('KeyV', true); step(1); key('KeyV', false); step(40); };
    put(1.8);
    out.stab = damage(tap);
    put(5);
    out.stabFar = damage(tap);
    // 長押し: 10マス先まで走って当たる。一番速いときの速さも見る
    put(10);
    let top = 0;
    out.charge = damage(() => { key('KeyV', true); for (let i = 0; i < 100; i += 1) { step(1); top = Math.max(top, player.horizontalSpeed); } key('KeyV', false); step(10); });
    out.top = top / player.config.dashSpeed;
    out.afterSpeed = player.chargeScale;
    // 続けて長押ししても、休みの間は突きになる
    gunMelee.rest = 3; put(1.8);
    out.restHold = damage(() => { key('KeyV', true); step(40); key('KeyV', false); step(10); });
    // 当たる相手がいなければ3秒で終わる
    gunMelee.rest = 0; put(500); step(20);
    key('KeyV', true); step(12); let chargeFrames = 0;
    for (let i = 0; i < 200 && gunMelee.charge; i += 1) { step(1); chargeFrames += 1; }
    key('KeyV', false); step(5);
    out.chargeSeconds = (chargeFrames + 2) * 0.025;

    // 殴る（銃剣なし・拳銃でも）
    gunsmith.detach('gun_m4a1', 'barrel', 'barrel_bayonet'); step(30);
    put(1.8); out.bash = damage(tap);
    put(3.5); out.bashFar = damage(tap);
    hold('gun_m1911a3'); step(30); put(1.8); out.pistolBash = damage(tap);
    hold('sword'); step(10); put(1.8); out.swordV = damage(tap);

    // コントローラー
    window.padOn = true;
    const { PAD } = await import('./src/input/gamepad.js');
    const press = (name, down) => { const b = window.pad.buttons[PAD[name]]; b.pressed = down; b.value = down ? 1 : 0; };
    const seen = [];
    const original = input.pressTouchAction.bind(input);
    input.pressTouchAction = (action) => { seen.push(action); original(action); };
    const actions = (fn) => { seen.length = 0; fn(); step(2); if (game.panels.isOpen) game.panels.close(); step(2); return [...new Set(seen)]; };
    const padTap = (name) => () => { press(name, true); step(1); press(name, false); step(1); };
    // 一人称の単発: スマホの「射撃」は離したときに撃つ、PC・コントローラーは押した瞬間、連射は押している間
    const shots = (item, down, between = () => {}) => {
      hold(item); if (!fpAim.viewOn) fpAim.toggleView(true); step(60);
      const log = []; const { attackAt } = game;
      game.attackAt = () => log.push(1);
      down(); step(6); const pressed = log.length;
      between(); game.useButtonUp(); step(6);
      game.attackAt = attackAt;
      return [pressed, log.length];
    };
    out.release = {
      touch: shots('gun_desert_eagle', () => game.touchUseDown()),
      pump: shots('gun_m37a1', () => game.touchUseDown()),
      pad: shots('gun_desert_eagle', () => game.actionButtonDown()),
      auto: shots('gun_m4a1', () => game.touchUseDown()),
      swapped: shots('gun_desert_eagle', () => game.touchUseDown(), () => { hold('gun_m37a1'); }),
    };
    fpAim.toggleView(false); step(40);
    // 三人称の連射: 指をずらした向きへ撃つ。ずらす前は自動、離すと終わり、次に押したときは前の向きを引きずらない
    out.spray = ['gun_m4a1', 'gun_aa12'].map((item) => {
      hold(item); step(20);
      const angles = []; const { attackAt } = game;
      game.attackAt = (equip, aim) => angles.push(Math.atan2(aim.x - player.position.x, aim.z - player.position.z));
      game.touchUseDown(); step(2); const auto = angles.length;
      const turned = [[1, 0], [0, 1], [-1, 0]].map(([x, y]) => { game.setAimHoldScreenDir(x, y); step(6); return angles.at(-1); });
      const facing = Math.cos(player.facingAngle - Math.PI - turned[2]);
      game.useButtonUp(); const n = angles.length; step(4); const stopped = angles.length === n;
      game.touchUseDown(); const reset = game.heldAimDir === null; game.useButtonUp();
      game.attackAt = attackAt;
      const gap = (a, b) => Math.cos(a - b);
      return { item, auto, quarter: gap(turned[0], turned[1]), half: gap(turned[0], turned[2]), facing, stopped, reset };
    });
    // 専用の台座の銃は決まった1つを付けるか外すかだけ、レールの銃は自由に選べる
    out.fixed = {
      other: gunsmith.check('gun_vss', 'sight_reddot_dot'),
      attach: gunsmith.attach('gun_vss', 'scope_4x_cross').ok,
      zoom: gunsmith.apply('gun_vss', game.data.items.get('gun_vss').equip).zoom,
      detach: gunsmith.detach('gun_vss', 'sight', 'scope_4x_cross'),
      rail: gunsmith.check('gun_scar_l', 'sight_reddot_dot').ok && gunsmith.check('gun_scar_l', 'scope_4x_cross').ok && gunsmith.check('gun_aa12', 'sight_reddot_dot').ok,
      bad: gunsmith.guns().filter((g) => g.equip.fixedSight && !(g.equip.slots.sight === 1 && gunsmith.fits(g.id, g.equip.fixedSight).ok)).map((g) => g.id),
      list: gunsmith.guns().filter((g) => g.equip.fixedSight).length,
      scr17: gunsmith.fireModes('gun_scr17').join(),
    };
    const saved = gunsmith.toJSON();
    const had = game.inventory.count('sight_reddot_dot');
    const { creative } = gunsmith;
    gunsmith.creative = false;
    gunsmith.loadFrom({ ...saved, loadouts: { gun_g3a3: { sight: ['sight_reddot_dot'] } }, modes: { gun_scr17: 'burst' } });
    out.fixed.returned = [gunsmith.installed('gun_g3a3', 'sight').length, game.inventory.count('sight_reddot_dot') - had, gunsmith.fireMode('gun_scr17')];
    gunsmith.creative = creative;
    gunsmith.loadFrom(saved);
    game.hotbar.holster(); step(3);
    out.pad = { A: actions(padTap('A')), B: actions(padTap('B')), X: actions(padTap('X')), down: actions(padTap('DOWN')) };
    hold('gun_m4a1');
    out.pad.gunX = actions(padTap('X'));
    out.pad.gunXHold = actions(() => { press('X', true); step(20); press('X', false); step(1); });
    out.pad.R3 = actions(padTap('R3'));
    out.pad.ltRight = actions(() => { press('LT', true); step(2); padTap('RIGHT')(); press('LT', false); });
    // 左スティック押し込み: ダッシュ → 走っている間にもう一度でスライディング。止まって長押しでしゃがむ
    game.dashOn = false; step(40);
    window.pad.axes[1] = -1;
    out.pad.L3 = actions(padTap('L3')); step(20);
    out.dashing = player.horizontalSpeed;
    out.pad.L3again = actions(padTap('L3')); out.sliding = player.isSliding;
    window.pad.axes[1] = 0; step(80);
    press('L3', true); step(20); out.crouch = player.isCrouching; out.dashOff = !game.dashOn; press('L3', false); step(5); out.stood = !player.isCrouching;
    // LB＋右スティック: 距離。LB だけならホットバーの前の枠
    const slot = () => game.hotbar.selected;
    fpAim.toggleView(false); step(20);
    const z0 = cameraRig.targetZoom; const s0 = slot();
    press('LB', true); step(1); window.pad.axes[3] = 1; step(10); const zOut = cameraRig.targetZoom; window.pad.axes[3] = -1;
    // 顔に近いほど寄りがゆっくりになるので、いちばん近くに着くまで倒し続ける（15秒で着かなければ失敗）
    let zoomSteps = 0;
    while (cameraRig.targetZoom > cameraRig.zoomMinNow() + 0.01 && zoomSteps < 600) { step(1); zoomSteps += 1; }
    out.zoom = { out: zOut > z0, in: cameraRig.targetZoom <= cameraRig.zoomMinNow() + 0.01, first: fpAim.viewOn, steps: zoomSteps };
    window.pad.axes[3] = 0; step(2); window.pad.axes[3] = -1; step(2); out.zoom.first2 = fpAim.viewOn;
    window.pad.axes[3] = 0; step(2); window.pad.axes[3] = 1; step(2); out.zoom.back = !fpAim.viewOn;
    window.pad.axes[3] = 0; press('LB', false); step(2);
    out.zoom.slotKept = slot() === s0;
    padTap('LB')(); out.zoom.slotMoved = slot() !== s0;
    return out;
  });
  check('レーザーはサイドの枠', r.laserSlot === 'side' && r.greenSlot === 'side', r);
  check('アイアンサイトの部品は無い', r.irons.length === 0, r.irons);
  check('レールの無い銃にレーザーは付かない', !r.noRail.ok, r.noRail);
  check('M4A1 にレーザーと銃剣が付く', r.m4.every(Boolean), r.m4);
  check('赤と緑は色が違い、付け替わる', r.color[0] && r.color[1] && r.color[0] !== r.color[1] && r.sides.join() === 'under_laser_green', [r.color, r.sides]);
  check('レーザー付きは弾がばらつかない', r.spread.spreadHip === 0 && r.spread.spreadAds === 0, r.spread);
  check('専用の台座: 決まったサイトだけ付け外しできる', !r.fixed.other.ok && r.fixed.other.reason.includes('だけ') && r.fixed.attach && r.fixed.zoom === 4 && r.fixed.detach && r.fixed.bad.length === 0 && r.fixed.list === 7, r.fixed);
  check('レールの銃はサイトを選べる、SCR-17 は単発・連射', r.fixed.rail && r.fixed.scr17 === 'single,auto', r.fixed);
  check('前のセーブ: 付かなくなったサイトは持ち物へ、無くなった撃ち方は初めへ', r.fixed.returned.join() === '0,1,single', r.fixed.returned);
  check('スマホの一人称の単発は離したときに1回撃つ', r.release.touch.join() === '0,1' && r.release.pump.join() === '0,1', r.release);
  check('PC・コントローラーは押した瞬間、連射は押している間', r.release.pad.join() === '1,1' && r.release.auto[0] > 0, r.release);
  check('押している間に武器を替えたら撃たない', r.release.swapped.join() === '0,0', r.release);
  check('三人称の連射は、指をずらした向きへ撃ち続ける', r.spray.every((s) => s.auto > 0 && Math.abs(s.quarter) < 0.01 && s.half < -0.99 && s.facing > 0.9 && s.stopped && s.reset), r.spray);
  check('どの銃も、初めの射撃モードを選べる', r.badModes.length === 0, r.badModes);
  check('前のセーブ: レーザーはサイドへ、照準の部品は鉄板へ', r.migrated.version === 4 && r.migrated.loadout.side?.join() === 'under_laser' && r.migrated.loadout.underbarrel?.join() === 'grip_alloy_vertical' && !r.migrated.loadout.sight && r.migrated.returned.join() === 'iron_plate' && r.migrated.item.item === 'iron_plate', r.migrated);
  check('前のキー設定: ソナーは N、V は殴る、B は射撃モード', r.keys.sonar.join() === 'KeyN' && r.keys.melee.join() === 'KeyV' && r.keys.fireMode.join() === 'KeyB', r.keys);
  check('B で射撃モードが一周する', r.modes.list.length > 1 && new Set(r.modes.modes).size === r.modes.list.length && r.modes.modes[0] === r.modes.modes.at(-1), r.modes);
  check('構えていなくてもレーザーが出る', r.laserShown, r.laserShown);
  check('銃剣の突きは28', r.stab === 28, r.stab);
  check('5マス先には届かない', r.stabFar === 0, r.stabFar);
  check('長押しの突撃は56', r.charge === 56, r.charge);
  check('突撃はダッシュの1.2倍', Math.abs(r.top - 1.2) < 0.03, r.top);
  check('突撃のあと、速さは元に戻る', r.afterSpeed === 1, r.afterSpeed);
  check('休みの間の長押しは突き', r.restHold === 28, r.restHold);
  check('突撃は3秒で終わる', Math.abs(r.chargeSeconds - 3) < 0.15, r.chargeSeconds);
  check('銃剣なしは10で殴る', r.bash === 10 && r.pistolBash === 10, [r.bash, r.pistolBash]);
  check('殴るのは近くだけ', r.bashFar === 0, r.bashFar);
  check('銃を持っていなければ V は何もしない', r.swordV === 0, r.swordV);
  check('パッド: A ジャンプ・B 一番近い物・X 調べる・↓ ソナー', r.pad.A.includes('jump') && r.pad.B.includes('targetNearest') && !r.pad.B.includes('slide') && r.pad.X.includes('interact') && r.pad.down.includes('sonar'), r.pad);
  check('パッド: 銃を持つ間の X は短押しリロード・長押しで調べる', r.pad.gunX.join() === 'reload' && r.pad.gunXHold.includes('interact') && !r.pad.gunXHold.includes('reload'), r.pad);
  check('パッド: R3 で殴る、LT＋→ で射撃モード', r.pad.R3.includes('melee') && r.pad.ltRight.includes('fireMode'), r.pad);
  check('パッド: 左スティック押し込みでダッシュ、もう一度でスライディング', r.pad.L3.includes('dash') && r.dashing > 6 && r.pad.L3again.includes('slide') && r.sliding, r);
  check('パッド: 止まって長押しでしゃがみ、離すと立つ', r.crouch && r.dashOff && r.stood, [r.crouch, r.dashOff, r.stood]);
  check('パッド: LB＋右スティックで距離、近づききると一人称、下で戻る', r.zoom.out && r.zoom.in && !r.zoom.first && r.zoom.first2 && r.zoom.back, r.zoom);
  check('パッド: LB だけならホットバーが動く', r.zoom.slotKept && r.zoom.slotMoved, r.zoom);
  check('エラーなし', errors.length === 0, errors);
  await browser.close();
  process.exit(fails ? 1 : 0);
})();
