// 主人公の目（2.118.4）: 横顔でも瞳が傾かない・まばたきで瞳と白目がまぶたの前に出ない・まばたきで瞳がつぶれない。
// 使い方: python3 -m http.server 8765 を起動してから node tests/hero-eyes.js
// Playwright が必要です。1つでも失敗したら終了コード 1
const { chromium } = require('playwright');
const BASE = process.env.BASE_URL || 'http://localhost:8765/';

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  let fails = 0;
  const check = (name, ok, extra) => { console.log(`${ok ? 'OK  ' : 'FAIL'} ${name} ${JSON.stringify(extra)}`); if (!ok) fails += 1; };
  const page = await browser.newPage({ viewport: { width: 500, height: 500 } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`${BASE}tools/hero-view.html?t=0`);
  await page.waitForFunction(() => window.heroReady, null, { timeout: 60000 });
  const out = await page.evaluate(async () => {
    const scene = BABYLON.EngineStore.LastCreatedScene;
    const { Vector3 } = BABYLON;
    window.advance(1.5); scene.render(); scene.render();
    const eyes = scene.meshes.find((m) => m.name === 'HERO_eyes');
    const lid = eyes.morphTargetManager.getTarget(0);
    // 休みの姿勢の点（GLB の座標: +Z が正面、+X が本人の左）が、今どこにあるか。頭の頂点から向きを出す
    const raw = eyes.getPositionData(false, false); const pos = eyes.getPositionData(true, false); const W = eyes.getWorldMatrix();
    const mean = (a, f) => { const s = [0, 0, 0]; let n = 0; for (let i = 0; i < raw.length; i += 3) if (f(raw[i], raw[i + 1])) { n += 1; for (let k = 0; k < 3; k += 1) s[k] += a[i + k]; } return Vector3.TransformCoordinates(new Vector3(...s.map((v) => v / n)), a === pos ? W : BABYLON.Matrix.Identity()); };
    const L = mean(pos, (x, y) => x > 0.02 && y < 1.605); const R = mean(pos, (x, y) => x < -0.02 && y < 1.605);
    const mouth = mean(pos, (x, y) => y < 1.53); const mid = L.add(R).scale(0.5);
    const X = L.subtract(R).normalize(); let V = mid.subtract(mouth); V = V.subtract(X.scale(Vector3.Dot(V, X))).normalize();
    // 目と口は前後にもずれているので、休みの姿勢での角度だけ戻して、頭の上と前の向きにする
    const eye0 = mean(raw, (x, y) => Math.abs(x) > 0.02 && y < 1.605); const mouth0 = mean(raw, (x, y) => y < 1.53);
    const lean = Math.atan2(eye0.z - mouth0.z, eye0.y - mouth0.y); const neck = scene.skeletons[0].bones.find((b) => b.name === 'neck').getTransformNode().getAbsolutePosition();
    let G = Vector3.Cross(X, V); if (Vector3.Dot(G, mid.subtract(neck)) < 0) G = G.scale(-1);
    const U = V.scale(Math.cos(lean)).subtract(G.scale(Math.sin(lean))); const F = V.scale(Math.sin(lean)).add(G.scale(Math.cos(lean)));
    const cam = new BABYLON.FreeCamera('eye', Vector3.Zero(), scene); cam.minZ = 0.02; cam.fov = 0.05; scene.activeCamera = cam;
    for (const m of scene.meshes) if (m.name.startsWith('HERO_hair') || m.name === 'g') m.setEnabled(false);
    // 瞳の頂点（本人の左目の茶色）。まばたきで動くのはまぶたとまつ毛だけ
    const to = lid.getPositions(); const col = eyes.getVerticesData(BABYLON.VertexBuffer.ColorKind); const cs = col.length / (raw.length / 3);
    const iris = []; let moved = 0;
    for (let i = 0; i < raw.length / 3; i += 1) {
      const s = [0, 1, 2].map((k) => 255 * col[i * cs + k] ** (1 / 2.2)); const [x, y] = [raw[i * 3], raw[i * 3 + 1]];
      if (s[0] > 60 && s[0] < 195 && s[0] - s[2] > 15 && Math.hypot(x - 0.04, (y - 1.5815) * 1.05) < 0.0125) { iris.push(i); if (Math.hypot(to[i * 3] - x, to[i * 3 + 1] - y) > 1e-4) moved += 1; }
    }
    const center = iris.reduce((s, i) => s.add(new Vector3(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2])), Vector3.Zero()).scale(1 / iris.length);
    const C = Vector3.TransformCoordinates(center, W);
    const shot = (yaw, blink) => {
      const a = yaw * Math.PI / 180; const D = F.scale(Math.cos(a)).add(X.scale(Math.sin(a)));
      cam.position = C.add(D.scale(1.5)); cam.upVector = U.clone(); cam.setTarget(C); lid.influence = blink; scene.render(); scene.render();
      const c = document.createElement('canvas'); c.width = 500; c.height = 500; const g = c.getContext('2d'); g.drawImage(document.getElementById('c'), 0, 0, 500, 500);
      // 瞳のまん中から上（閉じたときは、まぶたの肌とまつ毛だけが見える所）
      const w = yaw === 90 ? 10 : 40; const d = g.getImageData(250 - w, 190, w * 2, 70).data; let eye = 0;
      for (let i = 0; i < d.length; i += 4) if (!(d[i] < 80 || (d[i] > 235 && d[i + 1] > 200 && d[i + 1] < d[i] - 8))) eye += 1; // まつ毛でも肌でもない
      return +(eye / (d.length / 4)).toFixed(3);
    };
    // 瞳の面の前後の傾き（奥行きを 横・縦 の1次式に当てはめた、縦の傾き）。横顔ではこの角度だけ瞳が傾いて見える
    let [xx, yy, xy, xf, yf] = [0, 0, 0, 0, 0];
    for (const i of iris) { const q = Vector3.TransformCoordinates(new Vector3(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]), W).subtract(C); const [x, y, f] = [X, U, F].map((k) => Vector3.Dot(q, k)); xx += x * x; yy += y * y; xy += x * y; xf += x * f; yf += y * f; }
    const tilt = +(Math.atan((yf * xx - xf * xy) / (xx * yy - xy * xy)) * 180 / Math.PI).toFixed(1);
    const o = { iris: iris.length, moved, tilt };
    for (const [y, b] of [[0, 0], [0, 1], [40, 0], [40, 1], [90, 0], [90, 1]]) o[`${y}_${b}`] = shot(y, b);
    return o;
  });
  console.log(JSON.stringify(out));
  check('横顔で瞳が傾かない（5度まで）', Math.abs(out.tilt) < 5, out.tilt);
  for (const y of [0, 40, 90]) check(`閉じたら目の中が見えない（${y}度）`, out[`${y}_0`] > 0.1 && out[`${y}_1`] < 0.03, [out[`${y}_0`], out[`${y}_1`]]);
  check('まばたきで瞳の形は変わらない', out.iris > 300 && out.moved === 0, [out.iris, out.moved]);
  check('エラーなし', errors.length === 0, errors);
  await browser.close();
  process.exit(fails ? 1 : 0);
})();
