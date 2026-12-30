// 描画の中身が捨てられて作り直されたあと（スマホで裏に回して戻ったとき）、設備・遠くの木・絵が元どおり出るか（2.91.0）
// 使い方: npx http-server . -p 8765 などで開き、node tests/context-restore.js（BASE_URL で変えられる）
const { chromium } = require('playwright');
const BASE = process.env.BASE_URL || 'http://localhost:8765/';
let failed = 0;
const check = (name, ok, info = '') => { if (!ok) failed += 1; console.log(`${ok ? 'OK  ' : 'NG  '} ${name} ${info}`); };

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await (await browser.newContext({ viewport: { width: 480, height: 270 }, serviceWorkers: 'block' })).newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${BASE}index.html?title=0&seed=12345&creative=1&tutorial=0`);
  await page.waitForFunction(() => window.game?.hud && game.player && game.renderer?.impostors?.ready, null, { timeout: 90000 });
  await page.evaluate(() => {
    const x = Math.floor(game.player.position.x);
    const z = Math.floor(game.player.position.z);
    for (const [id, dx, dz] of [['smelter', -5, -3], ['storage', 4, -4], ['constructor', -5, 2], ['belt_mk1', 2, -3], ['foundation', 6, 2]]) game.factory.place(id, x + dx, z + dz, 0, { ignoreCost: true });
  });
  await page.waitForTimeout(1500);

  // GPU にある中身を読み返す: まとめ描きの置き場所と、手で描いた絵・撮った絵
  const read = () => page.evaluate(async () => {
    const gl = game.engine._gl;
    const matrices = {};
    for (const mesh of game.scene.meshes) {
      const store = mesh._thinInstanceDataStorage;
      if (!mesh.hasThinInstances || !mesh.isVisible) continue;
      const out = new Float32Array(16);
      gl.bindBuffer(gl.ARRAY_BUFFER, store.matrixBuffer.getBuffer().underlyingResource);
      gl.getBufferSubData(gl.ARRAY_BUFFER, 0, out);
      matrices[mesh.uniqueId + mesh.name] = { gpu: out.some((v) => v !== 0), cpu: store.matrixData.subarray(0, 16).some((v) => v !== 0) };
    }
    game.engine.resetTextureCache?.();
    const textures = {};
    for (const texture of game.scene.textures) {
      const name = texture.name;
      if (!(texture instanceof BABYLON.DynamicTexture) && !/^impostor_/.test(name)) continue;
      const px = await texture.readPixels();
      let sum = 0;
      if (px) for (let i = 0; i < px.length; i += 1) sum += px[i];
      textures[texture.uniqueId + name.slice(0, 40)] = sum;
    }
    game.engine.wipeCaches(true);
    return { matrices, textures };
  });

  const before = await read();
  await page.evaluate(() => { window.lose = game.engine._gl.getExtension('WEBGL_lose_context'); lose.loseContext(); });
  await page.waitForTimeout(500);
  await page.evaluate(() => lose.restoreContext());
  await page.waitForFunction(() => !game.engine._contextWasLost && game.renderer.impostors.ready, null, { timeout: 30000 });
  await page.waitForTimeout(2500);
  const after = await read();

  const empty = Object.entries(after.matrices).filter(([, m]) => m.cpu && !m.gpu).map(([k]) => k);
  check('まとめ描きの置き場所が全部残る', Object.keys(after.matrices).length > 10 && empty.length === 0, `${Object.keys(after.matrices).length}束 空:${empty.slice(0, 6)}`);
  const sums = (r) => { const out = {}; for (const [k, v] of Object.entries(r.textures)) { const name = k.replace(/^\d+/, ''); out[name] = Math.max(out[name] ?? 0, v); } return out; };
  const a = sums(before);
  const c = sums(after);
  const lost = Object.keys(a).filter((k) => a[k] > 0 && Math.abs((c[k] ?? 0) - a[k]) > a[k] * 0.02);
  check('手で描いた絵と、遠くの木の写真が残る', Object.keys(a).length > 2 && lost.length === 0, `${Object.keys(a).length}枚 違う:${lost.map((k) => `${k} ${a[k]}→${c[k]}`)}`);
  check('エラーなし', errors.length === 0, errors.slice(0, 3).join(' / '));
  await browser.close();
  process.exit(failed ? 1 : 0);
})();
