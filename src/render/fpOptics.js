/**
 * fpOptics.js — 一人称で覗くサイト（照準器）の作り（2026-12-10 ユーザー「画面全体を覆うのではなくサイトそのものに映す」）。
 *
 * 実物の見え方に合わせて、サイトの絵（sights/*.svg）は画面に貼らず、銃に付いたサイトの中に映す。
 * - ドットサイト・ホロサイト（等倍）: 枠の付いた素通しの窓。窓の向こうはそのまま見え、窓のガラスにレティクル（点・輪）が光る。
 *   本物は光の点が無限遠に見える（目の位置が少しずれても狙った所に乗る）ので、覗いたときは窓の中心を目の前に置く。
 * - スコープ（1.5〜8倍）: 接眼レンズの円の中だけが拡大して見える（まわりは普通の見え方）。拡大の絵は別のカメラで描いて
 *   レンズに映し（ピクチャー・イン・ピクチャー）、その上にレティクル（円の外は黒い縁）を重ねる。アイレリーフの分だけ目から離す。
 * - アイアンサイト: 後ろの照門（ピープの輪・Uの切り欠き・拳銃の溝）と前の照星（柱）を銃の上に立て、柱の先を輪の中心にそろえる。
 *   形は sights/iron-*.svg の絵（輪・切り欠き・柱と耳）に合わせた。
 * どれも銃の座標（m、+Z が銃口）で作り、手前の銃（gunNode）の子にする。部品ごとの item モデル（中の見えない箱）は一人称では隠す。
 */
const { Vector3, MeshBuilder, StandardMaterial, Color3, Texture, TransformNode, FreeCamera, RenderTargetTexture } = BABYLON;

/** スコープの絵の円の半径（1000 四方のうち）。円の外は黒い縁 */
function reticleRadius(path) {
  const m = /zoom-([\d.]+)x/.exec(path ?? '');
  if (m) return { 1.5: 382, 2: 410, 2.5: 437, 3: 465 }[Number(m[1])] ?? 488;
  return /scope4/.test(path ?? '') ? 470 : 480;
}

function mat(scene, name, hex, { alpha = 1, emissive = false, specular = 0.15 } = {}) {
  const m = new StandardMaterial(name, scene);
  const c = Color3.FromHexString(hex);
  m.diffuseColor = c;
  m.specularColor = new Color3(specular, specular, specular);
  if (emissive) {
    m.emissiveColor = c;
    m.disableLighting = true;
  }
  m.alpha = alpha;
  return m;
}

/** SVG を絵にしたテクスチャ（SVG は大きさの指定が無いとそのまま貼れないので、キャンバスに描いてから使う） */
const svgCache = new Map();
function svgTexture(scene, url, size = 1024) {
  const tex = new BABYLON.DynamicTexture(`fp_svg_${url}`, { width: size, height: size }, scene, true);
  tex.hasAlpha = true;
  let text = svgCache.get(url);
  if (!text) {
    text = fetch(url).then((r) => r.text());
    svgCache.set(url, text);
  }
  text.then((svg) => {
    const sized = svg.replace('<svg ', `<svg width="${size}" height="${size}" `);
    const img = new Image();
    img.onload = () => {
      const ctx = tex.getContext();
      ctx.clearRect(0, 0, size, size);
      ctx.drawImage(img, 0, 0, size, size);
      tex.update(false); // 上下をそのまま（true だと絵が上下逆になる）
      URL.revokeObjectURL(img.src);
    };
    img.src = URL.createObjectURL(new Blob([sized], { type: 'image/svg+xml' }));
  }).catch(() => {});
  return tex;
}

/** SVG のレティクルを貼る材質（透けるところは透ける、光って見える） */
function reticleMat(scene, name, url, crop) {
  const m = new StandardMaterial(name, scene);
  const tex = svgTexture(scene, url);
  if (crop) {
    tex.uScale = crop.w;
    tex.vScale = crop.h;
    tex.uOffset = crop.x;
    tex.vOffset = crop.y;
  }
  tex.wrapU = Texture.CLAMP_ADDRESSMODE;
  tex.wrapV = Texture.CLAMP_ADDRESSMODE;
  m.diffuseTexture = tex;
  m.emissiveTexture = tex;
  m.useAlphaFromDiffuseTexture = true;
  m.disableLighting = true;
  m.backFaceCulling = false;
  m.specularColor = Color3.Black();
  return m;
}

/**
 * 一人称のサイトを作る
 * @param {object} o { scene, gunNode, equip（gunsmith.apply 済み）, sightBox（付けたサイトの箱、銃の座標）, points, handgun, mobile }
 * @returns {{ type, eye: Vector3, eyeDistance: number, nodes: TransformNode, update(fp, view, camera), dispose() } | null}
 */
export function buildOptic(o) {
  const { scene, gunNode, equip, sightBox, points, handgun } = o;
  const gunTop = Number.isFinite(o.gunTop) ? o.gunTop : -Infinity;
  if (!equip?.sightType) return null;
  const root = new TransformNode('fp_optic', scene);
  root.parent = gunNode;
  const dark = mat(scene, 'fp_optic_dark', '#24272a', { specular: 0.25 });
  const box = (name, w, h, d, x, y, z, material = dark) => {
    const m = MeshBuilder.CreateBox(name, { width: w, height: h, depth: d }, scene);
    m.material = material;
    m.parent = root;
    m.position.set(x, y, z);
    return m;
  };
  const optic = { type: equip.sightType, root, eye: Vector3.Zero(), eyeDistance: 0.2, update() {}, dispose() { root.dispose(false, true); } };

  if (equip.sightType === 'window' && sightBox) {
    // ---- ドット・ホロ: 素通しの窓 ----
    const holo = /holo/.test(equip.reticle ?? '');
    const w = Math.max(0.03, sightBox.max.x - sightBox.min.x);
    const h = Math.max(0.035, sightBox.max.y - sightBox.min.y);
    const cx = (sightBox.min.x + sightBox.max.x) / 2;
    const zc = (sightBox.min.z + sightBox.max.z) / 2;
    // 窓の下 3 分の 1 くらいに銃の上端が来る高さ（それより低ければ台で持ち上げる）
    const riser = Math.max(0, gunTop - (sightBox.min.y + (sightBox.max.y - sightBox.min.y) * 0.35));
    const base = sightBox.min.y + riser;
    if (riser > 0.002) box('fp_optic_riser', Math.max(0.02, (sightBox.max.x - sightBox.min.x) * 0.6), riser, (sightBox.max.z - sightBox.min.z) * 0.5, (sightBox.min.x + sightBox.max.x) / 2, sightBox.min.y + riser / 2, (sightBox.min.z + sightBox.max.z) / 2);
    const depth = Math.max(0.03, (sightBox.max.z - sightBox.min.z) * (holo ? 0.9 : 0.6));
    const frame = 0.004;
    box('fp_optic_base', w * 0.9, h * 0.22, depth, cx, base + h * 0.11, zc);
    let lensW;
    let lensH;
    let lensY;
    if (holo) {
      // ホロ: 四角い窓（上の覆い・左右の柱）
      lensW = w * 0.92;
      lensH = h * 0.62;
      lensY = base + h * 0.22 + lensH / 2 + frame;
      box('fp_optic_top', lensW + frame * 2, frame * 1.6, depth, cx, lensY + lensH / 2 + frame * 0.8, zc);
      for (const side of [-1, 1]) box('fp_optic_post', frame * 1.6, lensH + frame * 2, depth, cx + side * (lensW / 2 + frame * 0.8), lensY, zc);
    } else {
      // ドット: 丸い筒の窓
      lensW = Math.min(w, h * 0.8) * 0.9;
      lensH = lensW;
      lensY = base + h * 0.22 + lensH / 2 + frame;
      const ring = MeshBuilder.CreateTorus('fp_optic_ring', { diameter: lensW + frame * 1.5, thickness: frame * 1.6, tessellation: 28 }, scene);
      ring.material = dark;
      ring.parent = root;
      ring.rotation.x = Math.PI / 2;
      ring.position.set(cx, lensY, zc);
      ring.scaling.y = 1.6; // 短い筒（前後に少し厚い）
      box('fp_optic_neck', frame * 3, lensH * 0.4, depth * 0.8, cx, base + h * 0.22 + lensH * 0.15, zc);
    }
    // ガラス（わずかに青い）とレティクル（ガラスの上で光る）
    const glass = MeshBuilder.CreatePlane('fp_optic_glass', { width: lensW, height: lensH }, scene);
    glass.material = mat(scene, 'fp_optic_glass_mat', '#9fd6ff', { alpha: 0.12, emissive: true });
    glass.parent = root;
    glass.position.set(cx, lensY, zc + depth * 0.25);
    // 絵の窓の内側だけを貼る（ホロ: 横 0.23〜0.77・縦 0.29〜0.71、ドット: 横 0.29〜0.71）
    const crop = holo ? { x: 0.23, w: 0.54, y: 0.29, h: 0.42 } : { x: 0.29, w: 0.42, y: 0.29, h: 0.42 };
    const reticle = MeshBuilder.CreatePlane('fp_optic_reticle', { width: lensW, height: lensH }, scene);
    reticle.material = reticleMat(scene, 'fp_optic_reticle_mat', equip.reticle, crop);
    reticle.parent = root;
    reticle.position.set(cx, lensY, zc);
    optic.eye = new Vector3(cx, lensY, zc);
    optic.eyeDistance = handgun ? 0.3 : 0.22;
    return optic;
  }

  if (equip.sightType === 'scope' && sightBox) {
    // ---- スコープ: レンズの中だけ拡大（別のカメラで描いてレンズに映す） ----
    const zoom = Math.max(1, equip.zoom ?? 2);
    const small = handgun ? 0.6 : 1;
    const scale = (zoom >= 1.5 ? 0.9 : 0.8) * small;
    const tube = (0.032 + Math.min(8, zoom) * 0.003) * scale;
    const cx = (sightBox.min.x + sightBox.max.x) / 2;
    const cy = sightBox.max.y - (tube * 1.35) / 2;
    const rearZ = sightBox.min.z - 0.0015;
    const r = (tube * 1.35) / 2 * 0.86; // 接眼レンズの半径
    // 接眼部の縁（黒いゴムの見口）
    const cup = MeshBuilder.CreateTorus('fp_scope_cup', { diameter: r * 2 + 0.004, thickness: 0.005, tessellation: 32 }, scene);
    cup.material = mat(scene, 'fp_scope_cup_mat', '#121314');
    cup.parent = root;
    cup.rotation.x = Math.PI / 2;
    cup.position.set(cx, cy, rearZ - 0.002);
    // 拡大の絵
    const size = o.mobile ? 256 : 512;
    // 5つ目の引数 false: 画面の横長の比率ではなく、絵（正方形）の比率で描く（横長のままだと丸いレンズの中で伸び縮みする）
    const rtt = new RenderTargetTexture('fp_scope_rtt', size, scene, false, false);
    const cam = new FreeCamera('fp_scope_cam', Vector3.Zero(), scene);
    cam.parent = scene.activeCamera;
    cam.minZ = 0.3;
    cam.maxZ = scene.activeCamera?.maxZ ?? 2000;
    rtt.activeCamera = cam;
    // renderList は既定で空の配列（＝何も描かない）。null にすると今の画面に映っている物を描く（下で手前の銃だけ外す）
    rtt.renderList = null;
    rtt.clearColor = scene.clearColor;
    // 手前の銃・腕（描画グループ 2）はスコープの中に映さない
    let filtered = [];
    rtt.getCustomRenderList = (layer, list, length) => {
      filtered.length = 0;
      for (let i = 0; i < length; i += 1) {
        const m = list[i];
        if (m && m.renderingGroupId !== 2) filtered.push(m);
      }
      return filtered;
    };
    const lens = MeshBuilder.CreateDisc('fp_scope_lens', { radius: r, tessellation: 40 }, scene);
    const lensMat = new StandardMaterial('fp_scope_lens_mat', scene);
    lensMat.diffuseColor = Color3.Black();
    lensMat.specularColor = Color3.Black();
    lensMat.emissiveTexture = rtt;
    lensMat.disableLighting = true;
    lens.material = lensMat;
    lens.parent = root;
    lens.position.set(cx, cy, rearZ);
    // 別のカメラの絵は上下が逆に貼られるので、円板を横の軸で裏返して正しい向きにする（裏面も描く）
    lens.rotation.x = Math.PI;
    lensMat.backFaceCulling = false;
    // レティクル（円の外は黒い縁 = レンズのまわりの暗い輪）
    const R = reticleRadius(equip.reticle);
    // 絵の円（半径 R/1000）がレンズの円にちょうど重なるよう、円の内側だけを円板に貼る
    const reticle = MeshBuilder.CreateDisc('fp_scope_reticle', { radius: r, tessellation: 40 }, scene);
    const f = R / 500;
    reticle.material = reticleMat(scene, 'fp_scope_reticle_mat', equip.reticle, { x: (1 - f) / 2, w: f, y: (1 - f) / 2, h: f });
    reticle.material.emissiveColor = new Color3(0.85, 0.85, 0.85);
    reticle.parent = root;
    reticle.position.set(cx, cy, rearZ - 0.0008);
    let attached = false;
    const setActive = (on) => {
      if (on === attached) return;
      attached = on;
      const list = scene.customRenderTargets;
      if (on) list.push(rtt);
      else {
        const i = list.indexOf(rtt);
        if (i >= 0) list.splice(i, 1);
      }
    };
    optic.eye = new Vector3(cx, cy, rearZ);
    optic.eyeDistance = 0.085; // アイレリーフ（手前の銃の大きさに合わせた値）
    optic.lens = lens;
    optic.update = (fp, view) => {
      // 覗き始めたらレンズに描く（覗いていない間は描かない＝重くしない）
      const on = fp.active && fp.ads > 0.25;
      setActive(on);
      lens.setEnabled(on);
      if (!on) return;
      // レンズが見えている角度（半径）から、その zoom 倍の視野を別のカメラで描く
      lens.computeWorldMatrix(true);
      const camera = scene.activeCamera;
      const toCam = camera.getViewMatrix();
      const center = Vector3.TransformCoordinates(lens.getAbsolutePosition(), toCam);
      const rim = Vector3.TransformCoordinates(Vector3.TransformCoordinates(new Vector3(r, 0, 0), lens.getWorldMatrix()), toCam);
      const dist = Math.max(0.01, Math.abs(center.z));
      const angle = Math.atan(Vector3.Distance(center, rim) / dist);
      cam.fov = 2 * Math.atan(Math.tan(angle) / zoom);
      cam.rotation.set(0, 0, 0);
    };
    const baseDispose = optic.dispose;
    optic.dispose = () => {
      setActive(false);
      rtt.dispose();
      cam.dispose();
      baseDispose();
    };
    return optic;
  }

  if (equip.sightType === 'iron') {
    // ---- アイアンサイト: 照門（後ろ）と照星（前） ----
    const style = /pistol/.test(equip.reticle ?? '') ? 'pistol' : /notch/.test(equip.reticle ?? '') ? 'notch' : 'aperture';
    const k = handgun ? 0.55 : 1;
    // 照準線は銃の上端より少し上（銃の部品で前の柱が隠れないように）
    const lineY = Math.max(points.rail.y + (handgun ? 0.012 : 0.04), gunTop + (handgun ? 0.004 : 0.01));
    const rearZ = handgun ? points.bolt.z - 0.005 : points.rail.z - 0.05;
    const frontZ = handgun ? points.muzzle.z - 0.012 : Math.max(points.fore.z + 0.08, points.muzzle.z - 0.12);
    const frontBase = handgun ? points.muzzle.y - 0.005 : Math.min(lineY - 0.02, points.muzzle.y + 0.012);
    // 照門
    if (style === 'aperture') {
      // ピープ（輪）: 細い柱の上に輪。輪の中に前の柱の先が見える
      const ring = MeshBuilder.CreateTorus('fp_iron_peep', { diameter: 0.024, thickness: 0.0035, tessellation: 24 }, scene);
      ring.material = dark;
      ring.parent = root;
      ring.rotation.x = Math.PI / 2;
      ring.position.set(0, lineY, rearZ);
      const stem = lineY - 0.012 - points.rail.y;
      box('fp_iron_rear_stem', 0.007, stem, 0.006, 0, points.rail.y + stem / 2, rearZ);
      box('fp_iron_rear_base', 0.026, 0.006, 0.02, 0, points.rail.y + 0.003, rearZ);
    } else {
      // 切り欠き（U字）: 左右の板の間に隙間。板は照準線のすぐ下まで
      const gap = 0.007 * k;
      const wide = 0.03 * k;
      const top = lineY + 0.003 * k;
      const bottom = lineY - 0.01 * k;
      const sideW = (wide - gap) / 2;
      for (const side of [-1, 1]) box('fp_iron_notch', sideW, top - bottom, 0.005, side * (gap / 2 + sideW / 2), (top + bottom) / 2, rearZ);
      box('fp_iron_notch_floor', gap, 0.003 * k, 0.005, 0, lineY - 0.0045 * k, rearZ);
      if (!handgun) box('fp_iron_notch_stem', 0.008, bottom - points.rail.y, 0.006, 0, (bottom + points.rail.y) / 2, rearZ);
      if (style === 'pistol') {
        // 拳銃の照門の白い点（2つ）
        for (const side of [-1, 1]) box('fp_iron_dot', 0.003, 0.003, 0.002, side * (gap / 2 + sideW / 2), lineY - 0.001, rearZ - 0.003, mat(scene, 'fp_iron_dot_mat', '#e8ece6', { emissive: true }));
      }
    }
    // 照星（柱）。ライフルは左右に耳（守り）が付く
    const postH = lineY - frontBase;
    box('fp_iron_post', 0.0026 * (handgun ? 1.4 : 1), postH, 0.004, 0, frontBase + postH / 2, frontZ);
    if (style === 'pistol') box('fp_iron_front_dot', 0.003, 0.003, 0.002, 0, lineY - 0.0018, frontZ - 0.0025, mat(scene, 'fp_iron_dot_mat2', '#e8ece6', { emissive: true }));
    if (!handgun) {
      box('fp_iron_front_base', 0.022, 0.01, 0.02, 0, frontBase, frontZ);
      for (const side of [-1, 1]) {
        const ear = box('fp_iron_wing', 0.003, postH * 0.9, 0.012, side * 0.011, frontBase + postH * 0.45, frontZ);
        ear.rotation.z = side * -0.25;
      }
    }
    optic.eye = new Vector3(0, lineY, rearZ);
    optic.eyeDistance = handgun ? 0.34 : 0.12;
    return optic;
  }
  root.dispose();
  return null;
}
