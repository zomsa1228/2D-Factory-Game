/**
 * face.js — Face Skill: 頭部メッシュ（顔の曲面）・目・眉・口・耳・首を JavaScript だけで生成する。
 * すべて HeadShape の同じ関数から作るので、目・眉・口が顔の曲面にぴったり沿い、眼窩に目が収まる。
 */
import { HeadShape, SCLERA_EDGE } from './headShape.js';
import {
  clamp, lerp, smoothstep, gauss2, hex, mixRGB, gridIndices, buildMesh, computeOutlineNormals, sphereizeNormals,
} from './meshUtils.js';

/** 分割数（ゲームでは小さくして軽くする。頭部デモの値が初期値） */
export const FACE_LOD = { eyeU: 26, eyeV: 12, irisR: 12, irisS: 40, lash: 46, lowerLash: 24, crease: 24, brow: 28, mouth: 30, neckRows: 14, neckSegs: 36 };

export const DEFAULT_FACE_COLORS = {
  skin: '#f7ded3',
  blush: '#f2a9a4',
  lip: '#e9a8a0',
  sclera: '#f6f4f8',
  scleraShade: '#c8bfd8',
  irisTop: '#3a2763',
  irisBottom: '#b49be6',
  irisRing: '#24183f',
  pupil: '#170f2a',
  lash: '#2a1b20',
  lowerLash: '#7a5258',
  crease: '#c99088',
  brow: '#7d6567',
  mouth: '#8c4650',
  lipShine: '#e6b0a8',
};

/** 目の周りの「肌」の z（眼窩の深い穴は含めず、縁の高さまで） */
function skinZ(shape, x, y) {
  const z = shape.frontZ(x, y, { socket: false });
  if (z === null) return null;
  return z + Math.min(shape.eyeSocket(x, y), SCLERA_EDGE * shape.p.eye.socket);
}

/**
 * 頭部（顔の曲面＋頭蓋）のメッシュ。
 * rings × segs の格子。行は輪郭の弧長で等間隔、列は顔の正面ほど細かくなるよう配置する。
 */
export function buildHeadMesh(scene, shape, { rings = 110, segs = 104, colors = DEFAULT_FACE_COLORS } = {}) {
  // 1) 行（高さ）を輪郭の弧長で等間隔にとる
  const fine = 600;
  const ys = [];
  const cum = [0];
  let prev = shape.profile(0);
  for (let i = 0; i <= fine; i += 1) {
    const y = i / fine;
    const pr = shape.profile(y);
    if (i > 0) {
      const dy = 1 / fine;
      const dm = Math.max(Math.abs(pr.w - prev.w), Math.abs(pr.f - prev.f), Math.abs(pr.b - prev.b));
      cum.push(cum[cum.length - 1] + Math.hypot(dy, dm));
    }
    ys.push(y);
    prev = pr;
  }
  const total = cum[cum.length - 1];
  const ringY = [];
  for (let r = 0; r < rings; r += 1) {
    const target = (r / (rings - 1)) * total;
    let k = 0;
    while (k < cum.length - 2 && cum[k + 1] < target) k += 1;
    const t = (target - cum[k]) / Math.max(1e-9, cum[k + 1] - cum[k]);
    ringY.push(lerp(ys[k], ys[k + 1], clamp(t, 0, 1)));
  }

  // 2) 頂点
  const skin = hex(colors.skin);
  const blush = hex(colors.blush);
  const lip = hex(colors.lip);
  const positions = [];
  const cols = [];
  const ow = [];
  const p = shape.p;
  for (let r = 0; r < rings; r += 1) {
    const y = ringY[r];
    for (let j = 0; j < segs; j += 1) {
      const u = (j / segs) * Math.PI * 2;
      const t = u - 0.42 * Math.sin(u); // 正面（u=0）付近に列を集める
      let [x, z] = shape.ringPoint(y, t);
      const c = Math.cos(t);
      const fm = smoothstep(0.15, 0.5, c);
      if (fm > 0) z += shape.displace(x, y) * fm;
      positions.push(x, y, z);

      // 色: 肌＋頬の赤み＋唇＋鼻の下の影
      let col = skin;
      const ax = Math.abs(x);
      const bl = 0.38 * gauss2(ax - 0.2, y - 0.315, 0.05, 0.035) * fm;
      col = mixRGB(col, blush, bl);
      col = mixRGB(col, lip, 0.55 * gauss2(x, y - (p.mouth.y - 0.012), p.mouth.width * 0.9, 0.014) * fm);
      col = mixRGB(col, [0.86, 0.66, 0.62], 0.5 * gauss2(x, y - (p.nose.y - 0.03), 0.012, 0.008) * fm);
      // A: 影のなりやすさ。顔の正面は影になりにくく、おでこ（前髪の下）と首の付け根は常に影
      let a = 0.5;
      a = lerp(a, 0.72, fm * smoothstep(0.04, 0.12, y) * (1 - smoothstep(0.58, 0.64, y)));
      a = lerp(a, 0.04, fm * smoothstep(0.6, 0.68, y));
      a = lerp(a, 0.15, (1 - smoothstep(0.02, 0.1, y)) * (1 - fm));
      cols.push(col[0], col[1], col[2], a);
      // アウトラインの太さ: 目の穴・鼻の周りは細く
      const sd = shape.eyeSD(x, y);
      let w = 1;
      if (fm > 0.5) w *= smoothstep(0.0, 0.02, sd);
      ow.push(w);
    }
  }
  // 3) 面（列方向は輪）。最初と最後の行は1点に縮むが、そのままで問題ない
  const indices = gridIndices(rings, segs, true);
  const mesh = buildMesh('head', scene, { positions, indices, colors: cols, outlineWidth: ow, flip: true, kind: 1 });
  computeOutlineNormals(mesh);
  // 4) 顔の法線を球に寄せる（陰影を大きな塊にする）。鼻筋は少し残す
  sphereizeNormals(mesh, new BABYLON.Vector3(0, 0.42, 0.08), new BABYLON.Vector3(0.42, 0.5, 0.46), (x, y, z) => {
    if (z > 0.05) return 0;
    const front = smoothstep(0.05, -0.2, z);
    return 0.72 * front * smoothstep(0.0, 0.1, y) * (1 - smoothstep(0.7, 0.85, y));
  });
  return mesh;
}

// ------------------------------------------------------------ 目
/**
 * 目（片側）: 白目 → 虹彩・瞳孔 → ハイライト → 上まつげ（厚みのある帯）→ 下まつげ → 二重の線。
 * 戻り値は { sclera, iris, highlight, lids }（それぞれ別メッシュ。描画順は zOffset で制御）
 */
export function buildEye(scene, shape, side, colors = DEFAULT_FACE_COLORS) {
  const e = shape.p.eye;
  const name = side > 0 ? 'L' : 'R';
  // 白目
  const U = FACE_LOD.eyeU;
  const V = FACE_LOD.eyeV;
  const sp = [];
  const sc = [];
  const sclera = hex(colors.sclera);
  const shade = hex(colors.scleraShade);
  for (let i = 0; i <= V; i += 1) {
    for (let j = 0; j <= U; j += 1) {
      const u = j / U;
      const v = i / V;
      const { upper, lower } = shape.eyeLids(u);
      const x = shape.eyeX(u, side);
      const y = lerp(lower, upper, v);
      sp.push(x, y, shape.scleraZ(x, y));
      const c = mixRGB(sclera, shade, smoothstep(0.55, 1.0, v) * 0.85 + (1 - Math.sin(Math.PI * u)) * 0.25);
      sc.push(c[0], c[1], c[2], 1);
    }
  }
  const scleraMesh = buildMesh(`eye_sclera_${name}`, scene, {
    positions: sp, indices: gridIndices(V + 1, U + 1), colors: sc, flip: side < 0,
  });

  // 虹彩・瞳孔（楕円の極座標格子を目の開口部の中へクランプ）
  const cx = shape.eyeX(0.5, side);
  const cy = e.y + e.tilt * 0.5 - 0.006;
  const rx = 0.041 * e.iris;
  const ry = 0.053 * e.iris;
  const R = FACE_LOD.irisR;
  const S = FACE_LOD.irisS;
  const ip = [];
  const ic = [];
  const top = hex(colors.irisTop);
  const bottom = hex(colors.irisBottom);
  const ring = hex(colors.irisRing);
  const pupil = hex(colors.pupil);
  const clampToEye = (x, y, inset) => {
    const u = clamp(shape.eyeU(x, side), 0.02, 0.98);
    const xx = shape.eyeX(u, side);
    const { upper, lower } = shape.eyeLids(u);
    return [xx, clamp(y, lower + inset, upper - inset)];
  };
  for (let i = 0; i <= R; i += 1) {
    const r = i / R;
    for (let j = 0; j < S; j += 1) {
      const a = (j / S) * Math.PI * 2;
      const [x, y] = clampToEye(cx + Math.cos(a) * rx * r, cy + Math.sin(a) * ry * r, 0.0015);
      ip.push(x, y, shape.scleraZ(x, y) - 0.0012);
      const tv = clamp((y - (cy - ry)) / (2 * ry), 0, 1);
      let c = mixRGB(bottom, top, tv ** 1.1);
      c = mixRGB(c, [0.85, 0.78, 1.0], 0.35 * smoothstep(0.45, 0.75, r) * (1 - smoothstep(0.0, 0.45, tv)));
      c = mixRGB(c, ring, smoothstep(0.8, 0.97, r));
      c = mixRGB(c, pupil, 1 - smoothstep(0.3, 0.38, r * (1 + 0.15 * (1 - tv))));
      const { upper } = shape.eyeLids(clamp(shape.eyeU(x, side), 0, 1));
      c = mixRGB(c, [0.08, 0.05, 0.12], 0.55 * (1 - smoothstep(0.004, 0.02, upper - y))); // まつげの影
      ic.push(c[0], c[1], c[2], 1);
    }
  }
  const iIdx = [];
  for (let i = 0; i < R; i += 1) {
    for (let j = 0; j < S; j += 1) {
      const a = i * S + j;
      const b = i * S + ((j + 1) % S);
      const c = (i + 1) * S + j;
      const d = (i + 1) * S + ((j + 1) % S);
      iIdx.push(a, b, c, b, d, c);
    }
  }
  const irisMesh = buildMesh(`eye_iris_${name}`, scene, { positions: ip, indices: iIdx, colors: ic, flip: side < 0 });

  // ハイライト（光は画面の左上から、両目とも同じ向き。左右反転しない）
  const hp = [];
  const hc = [];
  const hi = [];
  const disc = (x0, y0, r0, ratio) => {
    const base = hp.length / 3;
    const [x1, y1] = clampToEye(x0, y0, 0.004);
    hp.push(x1, y1, shape.scleraZ(x1, y1) - 0.003);
    hc.push(1, 1, 1, 1);
    for (let j = 0; j < 14; j += 1) {
      const a = (j / 14) * Math.PI * 2;
      const [x, y] = clampToEye(x1 + Math.cos(a) * r0, y1 + Math.sin(a) * r0 * ratio, 0.002);
      hp.push(x, y, shape.scleraZ(x, y) - 0.003);
      hc.push(1, 1, 1, 1);
    }
    for (let j = 0; j < 14; j += 1) hi.push(base, base + 1 + ((j + 1) % 14), base + 1 + j);
  };
  disc(cx - 0.011, cy + 0.02, 0.0105, 1.15);
  disc(cx + 0.013, cy - 0.022, 0.0055, 1.0);
  const highlight = buildMesh(`eye_highlight_${name}`, scene, { positions: hp, indices: hi, colors: hc });

  // まぶた・まつげ（帯。厚みを持たせ、表面から少し浮かせる）
  const lp = [];
  const lc = [];
  const li = [];
  const strip = (count, sample, hexColor, lift) => {
    const base = lp.length / 3;
    const col = hex(hexColor);
    for (let k = 0; k <= count; k += 1) {
      const { x, y0, th } = sample(k / count);
      const rows = [[y0, 0.2], [y0 + th * 0.55, 1.0], [y0 + th, 0.25]];
      for (const [y, h] of rows) {
        const z = skinZ(shape, x, y) ?? shape.scleraZ(x, y);
        lp.push(x, y, Math.min(z, shape.scleraZ(x, Math.min(y, shape.eyeLids(clamp(shape.eyeU(x, side), 0, 1)).upper))) - lift * h - 0.0008);
        lc.push(col[0], col[1], col[2], 1);
      }
    }
    for (let k = 0; k < count; k += 1) {
      for (let r = 0; r < 2; r += 1) {
        const a = base + k * 3 + r;
        const b = a + 3;
        if (side > 0) li.push(a, a + 1, b, b, a + 1, b + 1);
        else li.push(a, b, a + 1, b, b + 1, a + 1);
      }
    }
  };
  // 上まつげ: 目じりへ太く、最後は外下へ跳ねる
  strip(FACE_LOD.lash, (s) => {
    const u = lerp(-0.03, 1.12, s);
    const uc = Math.min(u, 1);
    const { upper } = shape.eyeLids(clamp(uc, 0, 1));
    let x = shape.eyeX(u, side);
    let y0 = upper - 0.004;
    if (u > 1) y0 = shape.eyeLids(1).upper - 0.004 - (u - 1) * 0.12;
    const th = 0.0055 + 0.011 * smoothstep(0.05, 0.75, u) * (1 - smoothstep(0.95, 1.12, u)) + 0.0015;
    return { x, y0, th };
  }, colors.lash, 0.0045);
  // 下まつげ（目じり側だけ）
  strip(FACE_LOD.lowerLash, (s) => {
    const u = lerp(0.3, 1.0, s);
    const { lower } = shape.eyeLids(u);
    return { x: shape.eyeX(u, side), y0: lower - 0.0012, th: 0.0028 * Math.sin(Math.PI * s) + 0.0006 };
  }, colors.lowerLash, 0.0015);
  // 二重の線
  strip(FACE_LOD.crease, (s) => {
    const u = lerp(0.22, 0.95, s);
    const { upper } = shape.eyeLids(u);
    return { x: shape.eyeX(u, side), y0: upper + 0.016 + 0.004 * Math.sin(Math.PI * s), th: 0.0022 * Math.sin(Math.PI * s) + 0.0004 };
  }, colors.crease, 0.0008);
  const lids = buildMesh(`eye_lids_${name}`, scene, { positions: lp, indices: li, colors: lc });
  return { sclera: scleraMesh, iris: irisMesh, highlight, lids };
}

// ------------------------------------------------------------ 眉・口（顔に沿った細い帯）
function surfaceStrip(name, scene, shape, count, sample, hexColor, lift = 0.0015) {
  const pos = [];
  const col = [];
  const idx = [];
  const c = hex(hexColor);
  for (let k = 0; k <= count; k += 1) {
    const { x, y, th } = sample(k / count);
    for (const [dy, h] of [[-th / 2, 0.3], [0, 1], [th / 2, 0.3]]) {
      pos.push(x, y + dy, (skinZ(shape, x, y + dy) ?? 0) - lift * h - 0.0006);
      col.push(c[0], c[1], c[2], 1);
    }
  }
  for (let k = 0; k < count; k += 1) {
    for (let r = 0; r < 2; r += 1) {
      const a = k * 3 + r;
      idx.push(a, a + 1, a + 3, a + 3, a + 1, a + 4);
    }
  }
  return buildMesh(name, scene, { positions: pos, indices: idx, colors: col });
}

export function buildBrows(scene, shape, colors = DEFAULT_FACE_COLORS) {
  const e = shape.p.eye;
  const make = (side) => surfaceStrip(`brow_${side > 0 ? 'L' : 'R'}`, scene, shape, FACE_LOD.brow, (t) => ({
    x: side * lerp(e.x - e.width * 0.5, e.x + e.width * 0.68, t),
    y: e.y + e.upper + 0.06 + 0.016 * Math.sin(Math.PI * t * 0.85) - 0.012 * t,
    th: 0.0085 * (1 - t) ** 0.6 + 0.0015,
  }), colors.brow, 0.0012);
  return [make(1), make(-1)];
}

export function buildMouth(scene, shape, colors = DEFAULT_FACE_COLORS) {
  const m = shape.p.mouth;
  const line = surfaceStrip('mouth', scene, shape, FACE_LOD.mouth, (t) => {
    const x = lerp(-m.width, m.width, t);
    return { x, y: m.y + 0.005 * (x / m.width) ** 2, th: 0.0034 * (1 - Math.abs(2 * t - 1) ** 4) + 0.0007 };
  }, colors.mouth, 0.001);
  const shine = surfaceStrip('lip_shine', scene, shape, 12, (t) => ({
    x: lerp(-0.014, 0.014, t), y: m.y - 0.021, th: 0.0019 * Math.sin(Math.PI * t) + 0.0003,
  }), colors.lipShine, 0.0008);
  return [line, shine];
}

// ------------------------------------------------------------ 耳・首
export function buildEars(scene, shape, colors = DEFAULT_FACE_COLORS) {
  const make = (side) => {
    const A = 28;
    const Rr = 8;
    const pos = [];
    const col = [];
    const skin = hex(colors.skin);
    const inner = mixRGB(skin, [0.85, 0.6, 0.58], 0.5);
    const cyE = 0.43;
    const pr = shape.profile(cyE);
    const x0 = pr.w - 0.012;
    for (let i = 0; i <= Rr; i += 1) {
      const r = i / Rr;
      for (let j = 0; j < A; j += 1) {
        const a = (j / A) * Math.PI * 2;
        let ly = Math.sin(a) * 0.072 * r;
        let lz = Math.cos(a) * 0.036 * r * (Math.sin(a) > 0 ? 1.15 : 0.85);
        const tilt = 0.28; // 上が後ろへ傾く
        const y = cyE + ly * Math.cos(tilt) - lz * Math.sin(tilt);
        const z = 0.035 + lz * Math.cos(tilt) + ly * Math.sin(tilt);
        const bulge = 0.016 * Math.sqrt(Math.max(0, 1 - r * r)) + 0.007 * Math.exp(-(((r - 0.86) / 0.1) ** 2)) - 0.006 * Math.exp(-(((r - 0.45) / 0.2) ** 2));
        pos.push(side * (x0 + bulge), y, z);
        const c = mixRGB(skin, inner, Math.exp(-(((r - 0.45) / 0.25) ** 2)) * 0.8);
        col.push(c[0], c[1], c[2], 0.45);
      }
    }
    const idx = [];
    for (let i = 0; i < Rr; i += 1) {
      for (let j = 0; j < A; j += 1) {
        const a = i * A + j;
        const b = i * A + ((j + 1) % A);
        const c = (i + 1) * A + j;
        const d = (i + 1) * A + ((j + 1) % A);
        if (side > 0) idx.push(a, c, b, b, c, d); else idx.push(a, b, c, b, d, c);
      }
    }
    const m = buildMesh(`ear_${side > 0 ? 'L' : 'R'}`, scene, { positions: pos, indices: idx, colors: col, kind: 1 });
    computeOutlineNormals(m);
    return m;
  };
  return [make(1), make(-1)];
}

export function buildNeck(scene, shape, colors = DEFAULT_FACE_COLORS) {
  const nk = shape.neck;
  const rows = FACE_LOD.neckRows;
  const segs = FACE_LOD.neckSegs;
  const pos = [];
  const col = [];
  const skin = hex(colors.skin);
  for (let r = 0; r < rows; r += 1) {
    const y = lerp(nk.bottom, nk.top, r / (rows - 1));
    const widen = 1 + 0.18 * (1 - smoothstep(nk.bottom, nk.bottom + 0.25, y));
    for (let j = 0; j < segs; j += 1) {
      const a = (j / segs) * Math.PI * 2;
      const x = Math.sin(a) * nk.rx * widen;
      const z = nk.zc - Math.cos(a) * nk.rz;
      pos.push(x, y, z);
      // あごの下は常に影（アニメの首の影）
      const frontness = Math.max(0, Math.cos(a));
      const a2 = lerp(0.5, 0.0, smoothstep(-0.12, -0.02, y) * (0.4 + 0.6 * frontness));
      col.push(skin[0], skin[1], skin[2], a2);
    }
  }
  const m = buildMesh('neck', scene, { positions: pos, indices: gridIndices(rows, segs, true), colors: col, flip: true, kind: 1 });
  computeOutlineNormals(m);
  return m;
}

/** 顔一式（頭・目・眉・口・耳・首）。HeadShape も返す */
export function buildFace(scene, params = {}, opts = {}) {
  const shape = params instanceof HeadShape ? params : new HeadShape(params);
  const colors = { ...DEFAULT_FACE_COLORS, ...(opts.colors ?? {}) };
  const head = buildHeadMesh(scene, shape, { ...opts, colors });
  const eyes = [buildEye(scene, shape, 1, colors), buildEye(scene, shape, -1, colors)];
  const brows = buildBrows(scene, shape, colors);
  const mouth = buildMouth(scene, shape, colors);
  const ears = buildEars(scene, shape, colors);
  const neck = buildNeck(scene, shape, colors);
  return { shape, head, eyes, brows, mouth, ears, neck };
}
