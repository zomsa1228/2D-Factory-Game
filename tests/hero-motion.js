// 主人公の動き（2.86.0）: 靴底が床に埋まらない・手が腰や胴に入らない・しゃがみが低い隙間に収まる・ひざが床に入らない。
// 使い方: python3 -m http.server 8765 を起動してから node tests/hero-motion.js
// Playwright が必要です。1つでも失敗したら終了コード 1
const { chromium } = require('playwright');
const BASE = process.env.BASE_URL || 'http://localhost:8765/';

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  let fails = 0;
  const check = (name, ok, extra) => { console.log(`${ok ? 'OK  ' : 'FAIL'} ${name} ${JSON.stringify(extra)}`); if (!ok) fails += 1; };
  const page = await browser.newPage({ viewport: { width: 64, height: 64 } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`${BASE}tools/hero-view.html?t=0`);
  await page.waitForFunction(() => window.heroReady, null, { timeout: 60000 });
  const out = await page.evaluate(() => {
    const { hero, heroState, advance } = window;
    const bones = BABYLON.EngineStore.LastCreatedScene.skeletons.find((k) => k.bones.length >= 28).bones;
    const node = Object.fromEntries(bones.map((b) => [b.name, b.getTransformNode()]));
    const world = (name) => { const c = []; for (let k = node[name]; k; k = k.parent) c.unshift(k); c.forEach((k) => k.computeWorldMatrix(true)); return node[name].getWorldMatrix().clone(); };
    const { TransformCoordinates } = BABYLON.Vector3;
    // 休みの姿勢の体の座標（+X が左、-Z が正面）で点を決め、骨に付けて動かす
    const attach = (bone, x, y, z) => {
      const rest = bones.find((b) => b.name === bone).getAbsoluteInverseBindMatrix();
      return { bone, p: TransformCoordinates(new BABYLON.Vector3(x, y, z), rest) };
    };
    const where = (q) => TransformCoordinates(q.p, world(q.bone));
    const probe = attach('head', 0, 1.7, 0);
    if (Math.abs(where(probe).y - 1.7) > 0.2) throw new Error(`座標の向きが違う ${where(probe)}`);
    // 靴底の点（GLB の座標は +Z が正面）
    const soles = [1, -1].flatMap((s) => { const e = s > 0 ? 'L' : 'R'; return [[0.125, -0.11], [0.195, -0.11], [0.108, 0.1], [0.234, 0.1]].map(([x, z]) => attach(`foot.${e}`, x * s, 0, z)).concat([[0.114, 0.15], [0.23, 0.15], [0.177, 0.175]].map(([x, z]) => attach(`toe.${e}`, x * s, 0, z))); });
    const fists = [1, -1].map((s) => attach(s > 0 ? 'hand.L' : 'hand.R', 0.265 * s, 0.892, 0.058));
    const top = attach('head', 0, 1.7, -0.02);
    const measure = (state, seconds, frames, dt, before) => {
      Object.assign(heroState, { horizontalSpeed: 0, verticalSpeed: 0, isSliding: false, isCrouching: false, swimming: false, onGround: true }, state);
      before?.(); if (seconds) advance(seconds);
      const r = { sole: 9, soleTop: -9, hand: 9, handY: 9, head: 0, knee: 9 };
      for (let i = 0; i < frames; i += 1) {
        advance(dt);
        const y = Math.min(...soles.map((q) => where(q).y));
        r.sole = Math.min(r.sole, y); r.soleTop = Math.max(r.soleTop, y);
        const hips = world('hips').getTranslation();
        for (const f of fists) {
          const p = where(f); r.handY = Math.min(r.handY, p.y);
          // 腰の高さで、こぶしの中心が体の芯（横20cm・前後15cmの楕円）に入っていないか。1未満なら入っている
          if (Math.abs(p.y - hips.y) < 0.1) r.hand = Math.min(r.hand, Math.hypot((p.x - hips.x) / 0.2, (p.z - hips.z) / 0.15));
        }
        r.head = Math.max(r.head, where(top).y);
        r.knee = Math.min(r.knee, world('shin.L').getTranslation().y, world('shin.R').getTranslation().y);
      }
      for (const k of Object.keys(r)) r[k] = +r[k].toFixed(3);
      return r;
    };
    hero.setLook(0, 0);
    const o = {};
    o['立ち'] = measure({}, 2, 8, 0.4);
    o['歩き'] = measure({ horizontalSpeed: 1.4 }, 1.5, 24, 0.06);
    o['小走り'] = measure({ horizontalSpeed: 3 }, 1.5, 24, 0.045);
    o['走り'] = measure({ horizontalSpeed: 4.5 }, 1.5, 24, 0.04);
    o['ダッシュ'] = measure({ horizontalSpeed: 7.5 }, 1.5, 24, 0.034);
    o['しゃがみ'] = measure({ isCrouching: true }, 1.5, 8, 0.3);
    o['しゃがみ歩き'] = measure({ isCrouching: true, horizontalSpeed: 1.5 }, 1.5, 24, 0.06);
    o['スライディング'] = measure({ isSliding: true, horizontalSpeed: 8 }, 1, 3, 0.05);
    measure({}, 1.5, 1, 0.05);
    measure({ onGround: false, verticalSpeed: -8 }, 0.6, 1, 0.05);
    o['着地'] = measure({}, 0, 14, 0.05);
    measure({}, 1.5, 1, 0.05);
    for (const [name, tool] of [['ピッケル', 'pickaxe'], ['斧', 'axe']]) o[name] = measure({}, 0, 16, 0.06, () => { hero.setTool(tool); advance(1); hero.swing(true); });
    return o;
  });
  for (const [name, r] of Object.entries(out)) {
    check(`${name}: 靴底が床に埋まらず、浮かない`, r.sole > -0.012 && (/走|ダッシュ|歩き|斧/.test(name) || r.soleTop < 0.02), [r.sole, r.soleTop]);
    if (!/ピッケル|斧|しゃがみ|スライ/.test(name)) check(`${name}: 手が腰に入らない`, r.hand >= 1, r.hand);
    check(`${name}: 手とひざが床に入らない`, r.handY > 0.08 && r.knee > 0.1, [r.handY, r.knee]);
  }
  check('しゃがみは高さ1マスの隙間に収まる', out['しゃがみ'].head < 1 && out['しゃがみ歩き'].head < 1, [out['しゃがみ'].head, out['しゃがみ歩き'].head]);
  check('ページのエラーが無い', errors.length === 0, errors);
  await browser.close();
  console.log(fails ? `${fails} 件失敗` : 'すべて OK');
  process.exit(fails ? 1 : 0);
})();
