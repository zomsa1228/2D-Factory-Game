/**
 * hair.js — Hair Skill: 断面と厚みを持つ「毛束」メッシュと、髪型（ウェーブボブ＋編み込み）の生成。
 *
 * 毛束 = ガイド曲線（頭の表面＋すき間 clearance の外を通る）に沿って、平たいレンズ形の断面を流したもの。
 *   - 幅 width、厚さ thick、根元の細さ rootScale、毛先の細り tipStart/tipPow、ねじれ twist、ウェーブ wave
 * すべての毛束を1つのメッシュに結合する（ドローコール1）。
 *
 * ゲーム用の変更（2026-11-28）: 軽量化（samples/sides/本数/キャップの分割を指定可能）と、
 * 揺れ用の頂点ごとの重み（根元0→毛先1）と房のグループ（0=固定 1=後ろ 2=キャラの左 3=右 4=前髪）を返す。
 */
import {
  clamp, lerp, smoothstep, hex, mixRGB, catmullRomPath, buildMesh, computeOutlineNormals,
} from './meshUtils.js';

const V3 = () => BABYLON.Vector3;

export const DEFAULT_HAIR = {
  colors: { base: '#a8938f', light: '#cdbab4', dark: '#76646a', inner: '#5f5058' },
  length: -0.05, // 後ろ髪の毛先の高さ（あご=0）
  sideLength: 0.03, // 横の毛先の高さ
  bangsLength: 0.52, // 前髪の毛先の高さ
  partAngle: -0.38, // 分け目の位置（0=正面中央、負=キャラの右）
  volume: 1.0, // ふくらみ倍率
  wave: 1.0, // ウェーブの強さ
  backCount: 30,
  innerCount: 16,
  bangsCount: 13,
  braid: true, // キャラの右側（-X）に編み込み
  seed: 7,
  // 軽量化（ゲーム用）: 毛束の分割・断面の角数・キャップの分割・編み込みの房の数
  samples: 24,
  sides: 8,
  capRows: 36,
  capSegs: 64,
  braidLobes: 22,
  braidSamples: 9,
  braidSides: 8,
};

/** 頭の周りの角度から房のグループ（揺れ方）を決める（t: 0=正面、+π/2=キャラの左） */
function groupOf(t) {
  const a = Math.atan2(Math.sin(t), Math.cos(t));
  if (Math.abs(a) > 2.25) return 1;
  return a > 0 ? 2 : 3;
}

function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

/** 頭の表面を clearance だけふくらませた面上の点（t: 0=正面、+π/2=キャラの左） */
export function scalpPoint(shape, t, y, c) {
  const pr = shape.profile(y);
  const s = Math.sin(t);
  const co = Math.cos(t);
  const n = co >= 0 ? pr.nf : pr.nb;
  const x = (pr.w + c) * Math.sign(s) * Math.abs(s) ** (2 / n);
  const k = Math.abs(co) ** (2 / n);
  const z = co >= 0 ? pr.zs + (-(pr.f + c) - pr.zs) * k : pr.zs + (pr.b + c - pr.zs) * k;
  return new (V3())(x, y + c * smoothstep(0.6, 1.0, y) * 1.1, z);
}

/**
 * 毛束1本を配列に追加する。
 * @param {object} acc { positions, colors, indices, ow }
 * @param {BABYLON.Vector3[]} guide 制御点（根元→毛先）
 */
export function addStrand(acc, shape, guide, o) {
  const {
    width = 0.1, thick = 0.03, rootScale = 0.75, tipStart = 0.55, tipPow = 1.2, twist = 0, sides = 8,
    samples = 24, clearance = 0.03, colRoot, colMid, colTip, wave = 0, wavePhase = 0, waves = 1.5,
    innerShade = 0.35, alpha = 0.5, group = 1,
  } = o;
  const V = V3();
  const path = catmullRomPath(guide, samples);
  // 衝突回避（頭・首の外へ）
  for (const p of path) shape.pushOutside(p, clearance);
  const n = path.length;
  const base = acc.positions.length / 3;
  let prevB = null;
  for (let i = 0; i < n; i += 1) {
    const s = i / (n - 1);
    const p = path[i];
    const T = path[Math.min(n - 1, i + 1)].subtract(path[Math.max(0, i - 1)]).normalize();
    // 外向き: 頭の軸から離れる向き
    const out = new V(p.x, p.y > 0.55 ? (p.y - 0.55) * 0.8 : 0, p.z - 0.05).normalize();
    let B = V.Cross(out, T).normalize();
    if (B.lengthSquared() < 1e-6) B = prevB ?? new V(1, 0, 0);
    if (prevB && V.Dot(B, prevB) < 0) B.scaleInPlace(-1);
    prevB = B;
    let N = V.Cross(T, B).normalize();
    if (V.Dot(N, out) < 0) N.scaleInPlace(-1);
    // ねじれ
    const tw = twist * s;
    const Bt = B.scale(Math.cos(tw)).add(N.scale(Math.sin(tw)));
    const Nt = N.scale(Math.cos(tw)).subtract(B.scale(Math.sin(tw)));
    // ウェーブ（横方向のうねり。毛先ほど大きい）
    const wv = wave * 0.014 * Math.sin((s * waves + wavePhase) * Math.PI * 2) * smoothstep(0.15, 0.6, s);
    const c = p.add(Bt.scale(wv));
    // 幅・厚さの変化
    const rootF = lerp(rootScale, 1, smoothstep(0, 0.18, s));
    const tipF = s < tipStart ? 1 : (1 - (s - tipStart) / (1 - tipStart)) ** tipPow;
    const hw = (width / 2) * rootF * tipF;
    const ht = (thick / 2) * rootF * Math.max(tipF, 0.15) * (i === n - 1 ? 0 : 1);
    const col = s < 0.5 ? mixRGB(colRoot, colMid, s / 0.5) : mixRGB(colMid, colTip, (s - 0.5) / 0.5);
    for (let k = 0; k < sides; k += 1) {
      const a = (k / sides) * Math.PI * 2;
      const sa = Math.sin(a);
      const lx = Math.cos(a) * hw;
      const ly = sa * ht * (sa > 0 ? 1 : 0.55); // 外側を丸く、内側は平たく
      const q = c.add(Bt.scale(lx)).add(Nt.scale(ly));
      acc.positions.push(q.x, q.y, q.z);
      const shade = sa < 0 ? innerShade : 0;
      const cc = mixRGB(col, [col[0] * 0.6, col[1] * 0.55, col[2] * 0.62], shade);
      acc.colors.push(cc[0], cc[1], cc[2], sa < -0.3 ? alpha * 0.4 : alpha);
      acc.ow.push(1);
      acc.sway?.push(s ** 1.6);
      acc.group?.push(group);
    }
  }
  for (let i = 0; i < n - 1; i += 1) {
    for (let k = 0; k < sides; k += 1) {
      const a = base + i * sides + k;
      const b = base + i * sides + ((k + 1) % sides);
      const c = a + sides;
      const d = b + sides;
      acc.indices.push(a, b, c, b, d, c);
    }
  }
  // 根元のふた
  const center = acc.positions.length / 3;
  const p0 = path[0];
  acc.positions.push(p0.x, p0.y, p0.z);
  acc.colors.push(colRoot[0], colRoot[1], colRoot[2], alpha);
  acc.ow.push(1);
  acc.sway?.push(0);
  acc.group?.push(group);
  for (let k = 0; k < sides; k += 1) acc.indices.push(center, base + ((k + 1) % sides), base + k);
}

/** 頭皮キャップ（毛束のすき間から地肌が見えないように）。生え際より上だけ */
function addCap(acc, shape, c, color, rows = 36, segs = 64) {
  const base = acc.positions.length / 3;
  for (let r = 0; r < rows; r += 1) {
    const v = r / (rows - 1);
    for (let j = 0; j < segs; j += 1) {
      const t = (j / segs) * Math.PI * 2;
      const front = Math.cos(t);
      const hairline = lerp(0.2, 0.72, smoothstep(-0.3, 0.9, front)); // 前は高く、後ろは低い
      const y = lerp(1.0, hairline, v);
      const p = scalpPoint(shape, t, y, c);
      acc.positions.push(p.x, p.y, p.z);
      acc.colors.push(color[0], color[1], color[2], 0.3);
      acc.ow.push(0.6);
      acc.sway?.push(0);
      acc.group?.push(0);
    }
  }
  for (let r = 0; r < rows - 1; r += 1) {
    for (let j = 0; j < segs; j += 1) {
      const a = base + r * segs + j;
      const b = base + r * segs + ((j + 1) % segs);
      acc.indices.push(a, b, a + segs, b, b + segs, a + segs);
    }
  }
}

/** ボブの毛束のガイド: 頭頂の根元 → 頭の丸みに沿う → 耳の高さで最もふくらむ → 毛先は内へ入り、先だけ少し外へ跳ねる */
function bobGuide(shape, t, rootY, tipY, c, volume, flick) {
  const V = V3();
  const pts = [];
  for (const y of [rootY, 0.8, 0.64, 0.5]) pts.push(scalpPoint(shape, t, y, c * (y < 0.75 ? 1 + 0.9 * (0.75 - y) : 1) * volume));
  const last = pts[pts.length - 1];
  const dir = new V(last.x, 0, last.z - 0.04).normalize();
  const span = 0.5 - tipY;
  const p1 = last.add(dir.scale(0.03 * volume)).add(new V(0, -span * 0.38, 0));
  const p2 = last.add(dir.scale(0.012 * volume)).add(new V(0, -span * 0.78, 0));
  const p3 = last.add(dir.scale((-0.012 + 0.035 * flick) * volume)).add(new V(0, -span, 0));
  pts.push(p1, p2, p3);
  return pts;
}

export function buildHair(scene, shape, params = {}) {
  const P = { ...DEFAULT_HAIR, ...params, colors: { ...DEFAULT_HAIR.colors, ...(params.colors ?? {}) } };
  const V = V3();
  const R = rng(P.seed);
  const C = { base: hex(P.colors.base), light: hex(P.colors.light), dark: hex(P.colors.dark), inner: hex(P.colors.inner) };
  const acc = { positions: [], colors: [], indices: [], ow: [], sway: [], group: [] };
  const LOD = { samples: P.samples, sides: P.sides };

  addCap(acc, shape, 0.016, C.dark, P.capRows, P.capSegs);

  // 内側の層（すき間埋め・暗い色）
  for (let i = 0; i < P.innerCount; i += 1) {
    const t = Math.PI * 0.42 + (i / (P.innerCount - 1)) * Math.PI * 1.16;
    const tip = lerp(P.sideLength + 0.02, P.length + 0.03, Math.abs(Math.cos(t * 0.5 - Math.PI * 0.5)) ** 0.5);
    addStrand(acc, shape, bobGuide(shape, t, 0.9, tip, 0.028, P.volume * 0.9, 0.2), {
      width: 0.15, thick: 0.04, clearance: 0.024, colRoot: C.inner, colMid: C.dark, colTip: C.dark,
      tipStart: 0.7, tipPow: 0.9, wave: P.wave * 0.5, wavePhase: R(), alpha: 0.3, group: groupOf(t), ...LOD,
    });
  }

  // 外側の後ろ髪・横髪（ボブ）
  for (let i = 0; i < P.backCount; i += 1) {
    const u = i / (P.backCount - 1);
    const t = Math.PI * 0.36 + u * Math.PI * 1.28 + (R() - 0.5) * 0.06;
    const backness = Math.abs(Math.cos(t * 0.5 - Math.PI * 0.5)); // 0=横, 1=真後ろ
    const tip = lerp(P.sideLength, P.length, backness ** 0.6) + (R() - 0.5) * 0.05;
    const colMid = mixRGB(C.base, C.light, R() * 0.3);
    addStrand(acc, shape, bobGuide(shape, t, 0.93 - R() * 0.03, tip, 0.042, P.volume, 0.6 + R() * 0.5), {
      width: 0.1 + R() * 0.03, thick: 0.05, clearance: 0.04 + R() * 0.006,
      colRoot: C.dark, colMid, colTip: C.light, tipStart: 0.6, tipPow: 1.1,
      twist: (R() - 0.5) * 0.6, wave: P.wave, wavePhase: R(), waves: 1.3, group: groupOf(t), ...LOD,
    });
  }

  // 顔まわりの横髪（もみあげ）: 頬に沿って下り、毛先があごへ向く
  for (const side of [1, -1]) {
    for (let k = 0; k < 2; k += 1) {
      const t = side * (1.05 + k * 0.22);
      const root = scalpPoint(shape, t, 0.86, 0.035);
      const temple = scalpPoint(shape, t * 0.98, 0.62, 0.04);
      const cheek = scalpPoint(shape, t * 0.93, 0.36, 0.05);
      const jaw = scalpPoint(shape, t * 0.9, 0.18, 0.06);
      const tip = new V(jaw.x * 0.92, P.sideLength + 0.02 + k * 0.03, jaw.z - 0.03);
      addStrand(acc, shape, [root, temple, cheek, jaw, tip], {
        width: 0.085 - k * 0.01, thick: 0.026, clearance: 0.045, colRoot: C.dark, colMid: C.base, colTip: C.light,
        tipStart: 0.5, tipPow: 1.3, twist: side * 0.5, wave: P.wave * 0.7, wavePhase: R(), waves: 1.2, group: side > 0 ? 2 : 3, ...LOD,
      });
    }
  }

  // 前髪: 分け目から反対側へ流す。目にかかる位置はやや長く
  for (let i = 0; i < P.bangsCount; i += 1) {
    const u = i / (P.bangsCount - 1);
    const tRoot = lerp(P.partAngle - 0.05, P.partAngle + 0.55, u) + (R() - 0.5) * 0.05;
    const xTip = lerp(-0.33, 0.35, u) + (R() - 0.5) * 0.02;
    const yTip = P.bangsLength + 0.06 * Math.abs(u - 0.62) - 0.03 * Math.exp(-(((u - 0.78) / 0.12) ** 2)) + (R() - 0.5) * 0.02;
    const root = scalpPoint(shape, tRoot * 0.6, 0.97, 0.03);
    const mid = scalpPoint(shape, lerp(tRoot, Math.atan2(xTip, 0.4), 0.5), 0.84, 0.04);
    const fore = new V(lerp(root.x, xTip, 0.8), 0.68, (shape.frontZ(lerp(root.x, xTip, 0.8), 0.68) ?? -0.4) - 0.045);
    const tipZ = (shape.frontZ(xTip, yTip) ?? -0.38) - 0.035;
    const tip = new V(xTip, yTip, tipZ);
    addStrand(acc, shape, [root, mid, fore, tip], {
      width: 0.095 + R() * 0.025, thick: 0.026, clearance: 0.033 + R() * 0.008, rootScale: 0.6,
      colRoot: C.dark, colMid: mixRGB(C.base, C.light, 0.2), colTip: C.light, tipStart: 0.45, tipPow: 1.35,
      twist: (R() - 0.5) * 0.4, wave: P.wave * 0.4, wavePhase: R(), waves: 1.0, group: 4, ...LOD,
    });
  }

  // 編み込み（キャラの右側のこめかみ → 耳の上 → 後ろ）: 左右交互に傾いた小さな房を並べる
  if (P.braid) {
    const guide = [
      scalpPoint(shape, -0.85, 0.8, 0.05), scalpPoint(shape, -1.25, 0.74, 0.055),
      scalpPoint(shape, -1.75, 0.69, 0.055), scalpPoint(shape, -2.3, 0.64, 0.05), scalpPoint(shape, -2.75, 0.6, 0.045),
    ];
    const path = catmullRomPath(guide, 80);
    const lobes = P.braidLobes;
    for (let i = 0; i < lobes; i += 1) {
      const s = (i + 0.5) / lobes;
      const k = Math.min(path.length - 2, Math.floor(s * (path.length - 1)));
      const p = path[k];
      const T = path[k + 1].subtract(p).normalize();
      const out = new V(p.x, (p.y - 0.55) * 0.8, p.z - 0.05).normalize();
      const B = V.Cross(out, T).normalize();
      const sideSign = i % 2 ? 1 : -1;
      const len = 0.078 * (1 - s * 0.2) * (22 / lobes) ** 0.8;
      const dir = T.add(B.scale(sideSign * 0.75)).normalize();
      const a = p.subtract(dir.scale(len * 0.5)).add(B.scale(-sideSign * 0.008));
      const b = p.add(dir.scale(len * 0.5)).add(B.scale(sideSign * 0.008));
      const m = V.Lerp(a, b, 0.5).add(out.scale(0.008));
      const col = mixRGB(C.base, C.light, 0.25);
      addStrand(acc, shape, [a, m, b], {
        width: 0.05 * (1 - s * 0.2) * (22 / lobes) ** 0.5, thick: 0.032, clearance: 0.052, rootScale: 0.55, samples: P.braidSamples, sides: P.braidSides, group: 0,
        colRoot: C.dark, colMid: col, colTip: C.base, tipStart: 0.5, tipPow: 0.8,
      });
    }
  }

  const mesh = buildMesh('hair', scene, { positions: acc.positions, indices: acc.indices, colors: acc.colors, outlineWidth: acc.ow, kind: 2 });
  computeOutlineNormals(mesh);
  mesh.metadata = { ...(mesh.metadata ?? {}), sway: Float32Array.from(acc.sway), swayGroup: Uint8Array.from(acc.group) };
  return mesh;
}
