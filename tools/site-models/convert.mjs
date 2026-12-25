// サイト素材（GLB）→ ゲーム用の軽い形式（頂点色＋切り抜き用の小さな地図画像）に変換する
// 使い方: node convert.mjs cfg.json out.js
import fs from 'fs';
import path from 'path';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import sharp from 'sharp';
import { MeshoptSimplifier } from 'meshoptimizer';

const [cfgPath, outPath] = process.argv.slice(2);
const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
await MeshoptSimplifier.ready;

const SLOT = cfg.slot ?? 256;
const GUT = 4;
const docs = new Map();
async function doc(file) { if (!docs.has(file)) docs.set(file, await io.read(file)); return docs.get(file); }

// 画像 → 小さく縮めた RGBA（頂点色の取り出し用）
const smallCache = new Map();
async function small(tex, size) {
  const key = tex; if (smallCache.has(key)) return smallCache.get(key);
  const { data, info } = await sharp(Buffer.from(tex.getImage())).ensureAlpha().resize(size, size, { fit: 'fill' }).raw().toBuffer({ resolveWithObject: true });
  const r = { data, w: info.width, h: info.height }; smallCache.set(key, r); return r;
}
function sample(img, u, v) {
  u = u - Math.floor(u); v = v - Math.floor(v);
  const x = u * img.w - 0.5, y = v * img.h - 0.5;
  const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
  const px = (xx, yy) => { xx = ((xx % img.w) + img.w) % img.w; yy = ((yy % img.h) + img.h) % img.h; const o = (yy * img.w + xx) * 4; return [img.data[o], img.data[o + 1], img.data[o + 2], img.data[o + 3]]; };
  const a = px(x0, y0), b = px(x0 + 1, y0), c = px(x0, y0 + 1), d = px(x0 + 1, y0 + 1);
  return [0, 1, 2, 3].map((k) => (a[k] * (1 - fx) + b[k] * fx) * (1 - fy) + (c[k] * (1 - fx) + d[k] * fx) * fy);
}
const srgb2lin = (c) => Math.pow(c, 2.2);
const lin2srgb = (c) => Math.pow(Math.max(0, Math.min(1, c)), 1 / 2.2);

// 切り抜き画像の置き場（アトラス）
const slots = []; // {tex, key}
function slotFor(tex) {
  let i = slots.findIndex((s) => s.tex === tex);
  if (i < 0) { slots.push({ tex }); i = slots.length - 1; }
  return i;
}
const cols = () => Math.max(1, Math.ceil(Math.sqrt(slots.length)));

function mul(m, p) { return [m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12], m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13], m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14]]; }
function mulN(m, n) { const r = [m[0] * n[0] + m[4] * n[1] + m[8] * n[2], m[1] * n[0] + m[5] * n[1] + m[9] * n[2], m[2] * n[0] + m[6] * n[1] + m[10] * n[2]]; const l = Math.hypot(...r) || 1; return r.map((v) => v / l); }

const models = {};
for (const m of cfg.models) {
  const d = await doc(m.file);
  const P = [], N = [], C = [], UV = [], SLOTI = [], I = [];
  const IO = []; // 不透明部分の三角形（簡略化の対象）
  for (const node of d.getRoot().listNodes()) {
    const mesh = node.getMesh(); if (!mesh) continue;
    const name = node.getName();
    if (!m.nodes.some((p) => (p.endsWith('*') ? name.startsWith(p.slice(0, -1)) : name === p))) continue;
    if (m.exclude && m.exclude.some((p) => name.startsWith(p))) continue;
    const W = node.getWorldMatrix();
    for (const prim of mesh.listPrimitives()) {
      const mat = prim.getMaterial();
      const pos = prim.getAttribute('POSITION'), nrm = prim.getAttribute('NORMAL'), uv = prim.getAttribute('TEXCOORD_0'), vc = prim.getAttribute('COLOR_0');
      const tex = mat?.getBaseColorTexture();
      const fac = mat?.getBaseColorFactor() ?? [1, 1, 1, 1];
      const mask = mat?.getAlphaMode() === 'MASK' || (mat?.getAlphaMode() === 'BLEND' && m.blendAsMask);
      const img = tex ? await small(tex, m.colorRes ?? cfg.colorRes ?? 64) : null;
      const mrTex = mat?.getMetallicRoughnessTexture();
      const mrImg = mrTex ? await small(mrTex, m.colorRes ?? cfg.colorRes ?? 64) : null;
      const metalF = mat?.getMetallicFactor() ?? 0;
      const base = P.length / 3;
      const n = pos.getCount();
      const tint = m.tint?.[mat?.getName()] ?? null;
      for (let k = 0; k < n; k += 1) {
        P.push(...mul(W, pos.getElement(k, [])));
        N.push(...(nrm ? mulN(W, nrm.getElement(k, [])) : [0, 1, 0]));
        const t = uv ? uv.getElement(k, []) : [0, 0];
        let col;
        if (mask && tex) {
          col = m.leafTint ?? [1, 1, 1]; // 葉の色の調整（アトラスの色に掛かる。0〜1）
          UV.push(t[0], t[1]); SLOTI.push(slotFor(tex));
        } else {
          let c = [1, 1, 1];
          if (img) { const s = sample(img, t[0], t[1]); c = [s[0] / 255, s[1] / 255, s[2] / 255].map(srgb2lin); }
          if (vc) { const s = vc.getElement(k, []); c = c.map((v, j) => v * s[j]); }
          // 金属は周りの映り込みで明るく見えるが、頂点色では暗くなるので持ち上げる
          let metal = metalF;
          if (mrImg) metal *= sample(mrImg, t[0], t[1])[2] / 255;
          if (metal > 0.05 && (m.metalLift ?? 0.55) > 0) { const L = m.metalLift ?? 0.55; c = c.map((v) => v * (1 - metal * L) + metal * L * 0.55); }
          col = c.map((v, j) => lin2srgb(v * fac[j] * (tint ? tint[j] : 1) * (m.gain ?? 1)));
          UV.push(-1, -1); SLOTI.push(-1);
        }
        C.push(...col);
      }
      const idx = prim.getIndices();
      const tri = [];
      if (idx) for (let k = 0; k < idx.getCount(); k += 1) tri.push(base + idx.getScalar(k)); else for (let k = 0; k < n; k += 1) tri.push(base + k);
      (mask ? I : IO).push(...tri);
    }
  }
  if (!P.length) throw new Error('no nodes for ' + m.name);
  // 不透明部分を減らす
  let opaque = IO;
  if (m.weld && m.simplify && IO.length) {
    // 面ごとに頂点が分かれたモデル: 位置で溶接してから減らし、面ごとの法線（角ばった陰影）で出し直す
    const key = new Map(); const canon = new Map();
    for (const v of IO) { const k = [0, 1, 2].map((j) => Math.round(P[v * 3 + j] * 2000)).join(','); if (!key.has(k)) key.set(k, v); canon.set(v, key.get(k)); }
    const welded = IO.map((v) => canon.get(v));
    const target = Math.floor((welded.length * m.simplify) / 3) * 3;
    const res = m.sloppy ? [MeshoptSimplifier.simplifySloppy(new Uint32Array(welded), new Float32Array(P), 3, null, target, m.simplifyError ?? 0.02)[0]] : MeshoptSimplifier.simplify(new Uint32Array(welded), new Float32Array(P), 3, target, m.simplifyError ?? 0.02, []);
    const tri = Array.from(res[0]);
    opaque = [];
    for (let k = 0; k < tri.length; k += 3) {
      const a = tri[k], b = tri[k + 1], c = tri[k + 2];
      const pa = [P[a * 3], P[a * 3 + 1], P[a * 3 + 2]], pb = [P[b * 3], P[b * 3 + 1], P[b * 3 + 2]], pc = [P[c * 3], P[c * 3 + 1], P[c * 3 + 2]];
      const u = pb.map((x, j) => x - pa[j]), w = pc.map((x, j) => x - pa[j]);
      let nn = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
      const l = Math.hypot(...nn); if (l < 1e-12) continue;
      nn = nn.map((x) => x / l);
      // 元の法線と逆向きなら（三角形の向きの決まりが逆）合わせる
      const on = [N[a * 3] + N[b * 3] + N[c * 3], N[a * 3 + 1] + N[b * 3 + 1] + N[c * 3 + 1], N[a * 3 + 2] + N[b * 3 + 2] + N[c * 3 + 2]];
      if (nn[0] * on[0] + nn[1] * on[1] + nn[2] * on[2] < 0) nn = nn.map((x) => -x);
      for (const v of [a, b, c]) {
        const id = P.length / 3;
        P.push(P[v * 3], P[v * 3 + 1], P[v * 3 + 2]); N.push(...nn); C.push(C[v * 3], C[v * 3 + 1], C[v * 3 + 2]); UV.push(-1, -1); SLOTI.push(-1);
        opaque.push(id);
      }
    }
  } else if (m.simplify && IO.length) {
    const target = Math.floor((IO.length * m.simplify) / 3) * 3;
    const res = MeshoptSimplifier.simplify(new Uint32Array(IO), new Float32Array(P), 3, target, m.simplifyError ?? 0.02, ['LockBorder']);
    opaque = Array.from(res[0]);
  }
  // 葉・草の板を間引く（つながった三角形のかたまり＝1枚の板。残した板は少し大きくして密度を保つ）
  if (m.cardKeep && m.cardKeep < 1 && I.length) {
    const parent = new Map();
    const find = (x) => { while (parent.get(x) !== x) { parent.set(x, parent.get(parent.get(x))); x = parent.get(x); } return x; };
    for (const v of I) if (!parent.has(v)) parent.set(v, v);
    for (let k = 0; k < I.length; k += 3) { const a = find(I[k]); parent.set(find(I[k + 1]), a); parent.set(find(I[k + 2]), a); }
    const groups = new Map();
    for (let k = 0; k < I.length; k += 3) { const r = find(I[k]); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(k); }
    const keep = []; let gi = 0;
    const grow = Math.min(1.35, 1 / Math.sqrt(m.cardKeep));
    for (const [, tris] of groups) {
      gi += 1;
      const h = ((gi * 2654435761) >>> 0) / 4294967296;
      if (h > m.cardKeep) continue;
      const vs = new Set(); for (const k of tris) { vs.add(I[k]); vs.add(I[k + 1]); vs.add(I[k + 2]); }
      const c = [0, 0, 0]; for (const v of vs) for (let j = 0; j < 3; j += 1) c[j] += P[v * 3 + j] / vs.size;
      for (const v of vs) for (let j = 0; j < 3; j += 1) P[v * 3 + j] = c[j] + (P[v * 3 + j] - c[j]) * grow;
      for (const k of tris) keep.push(I[k], I[k + 1], I[k + 2]);
    }
    console.log(m.name, 'cards', groups.size, '->', keep.length / 3, 'tris');
    I.length = 0; I.push(...keep);
  }
  // 葉の板の法線を「木の中心から外向き」にそろえる（板ごとの向きのままだと裏側が暗くなる）
  if (m.foliageNormals && I.length) {
    const fv = new Set(I);
    let c = [0, 0, 0], k = 0;
    for (const v of fv) { c[0] += P[v * 3]; c[1] += P[v * 3 + 1]; c[2] += P[v * 3 + 2]; k += 1; }
    c = c.map((x) => x / k);
    let my = 1e9, My = -1e9; for (const v of fv) { my = Math.min(my, P[v * 3 + 1]); My = Math.max(My, P[v * 3 + 1]); }
    const hy = (My - my) || 1;
    for (const v of fv) {
      let d = [P[v * 3] - c[0], (P[v * 3 + 1] - c[1]) * 0.6 + hy * 0.25, P[v * 3 + 2] - c[2]];
      const l = Math.hypot(...d) || 1; d = d.map((x) => x / l);
      const o = [N[v * 3], N[v * 3 + 1], N[v * 3 + 2]];
      const b = m.foliageNormals === true ? 0.8 : m.foliageNormals;
      const r = d.map((x, j) => x * b + Math.abs(o[j]) * 0 + o[j] * (1 - b) * Math.sign(o[0] * d[0] + o[1] * d[1] + o[2] * d[2] || 1));
      const rl = Math.hypot(...r) || 1;
      N[v * 3] = r[0] / rl; N[v * 3 + 1] = r[1] / rl; N[v * 3 + 2] = r[2] / rl;
    }
  }
  let all = [...opaque, ...I];
  // 向きを変える（度）。rotX → rotY → rotZ の順。mirrorX で左右反転（三角形の向きも戻す）
  {
    const rad = (d) => ((d ?? 0) * Math.PI) / 180;
    const ax = rad(m.rotX), ay = rad(m.rotY), az = rad(m.rotZ);
    const rot = (x, y, z) => {
      let y1 = y * Math.cos(ax) - z * Math.sin(ax), z1 = y * Math.sin(ax) + z * Math.cos(ax); y = y1; z = z1;
      let x1 = x * Math.cos(ay) + z * Math.sin(ay); z1 = -x * Math.sin(ay) + z * Math.cos(ay); x = x1; z = z1;
      x1 = x * Math.cos(az) - y * Math.sin(az); y1 = x * Math.sin(az) + y * Math.cos(az); x = x1; y = y1;
      if (m.mirrorX) x = -x;
      return [x, y, z];
    };
    // glTF（右手系）→ Babylon（左手系）: Z を反転する（三角形の向きはそのままで表になる。glTF の読み込みと同じ）
    for (let v = 0; v < P.length / 3; v += 1) { P[v * 3 + 2] = -P[v * 3 + 2]; N[v * 3 + 2] = -N[v * 3 + 2]; }
    if (m.rotX || m.rotY || m.rotZ || m.mirrorX) {
      for (let v = 0; v < P.length / 3; v += 1) {
        const a = rot(P[v * 3], P[v * 3 + 1], P[v * 3 + 2]); P[v * 3] = a[0]; P[v * 3 + 1] = a[1]; P[v * 3 + 2] = a[2];
        const b = rot(N[v * 3], N[v * 3 + 1], N[v * 3 + 2]); N[v * 3] = b[0]; N[v * 3 + 1] = b[1]; N[v * 3 + 2] = b[2];
      }
      if (m.mirrorX) for (let k = 0; k < all.length; k += 3) { const t = all[k + 1]; all[k + 1] = all[k + 2]; all[k + 2] = t; }
    }
  }
  // 使う頂点だけ残す
  const remap = new Map(); const order = [];
  for (const v of all) if (!remap.has(v)) { remap.set(v, order.length); order.push(v); }
  // 置き方: 底の中心を原点、高さ（または幅）をそろえる
  let mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9];
  for (const v of order) for (let j = 0; j < 3; j += 1) { mn[j] = Math.min(mn[j], P[v * 3 + j]); mx[j] = Math.max(mx[j], P[v * 3 + j]); }
  const size = [mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]];
  const s = m.fitZ ? (m.fitZ[1] - m.fitZ[0]) / size[2] : m.height ? m.height / size[1] : m.width ? m.width / Math.max(size[0], size[2]) : m.length ? m.length / Math.max(size[0], size[1], size[2]) : (m.scale ?? 1);
  let cx = (mn[0] + mx[0]) / 2, by = m.yCenter !== undefined ? (mn[1] + mx[1]) / 2 - m.yCenter / s : mn[1];
  let cz = m.fitZ ? mn[2] - m.fitZ[0] / s : (mn[2] + mx[2]) / 2;
  if (m.origin) [cx, by, cz] = m.origin; // 置き方を決め打ち（車体と車輪のように、別々のモデルを同じ座標で合わせるとき。Z は反転後の値）
  const cr = 1, sr = 0;
  const out = { p: [], n: [], c: [], u: [], i: all.map((v) => remap.get(v)) };
  for (const v of order) {
    let x = (P[v * 3] - cx) * s, y = (P[v * 3 + 1] - by) * s + (m.lift ?? 0), z = (P[v * 3 + 2] - cz) * s;
    out.p.push(x * cr + z * sr, y, -x * sr + z * cr);
    const nx = N[v * 3], nz = N[v * 3 + 2];
    out.n.push(nx * cr + nz * sr, N[v * 3 + 1], -nx * sr + nz * cr);
    out.c.push(C[v * 3], C[v * 3 + 1], C[v * 3 + 2]);
    out.u.push(UV[v * 2], UV[v * 2 + 1], SLOTI[v]);
  }
  models[m.name] = { ...out, masked: I.length > 0, size: size.map((v) => +(v * s).toFixed(3)), tris: all.length / 3 };
  console.log(m.name, 'tris', all.length / 3, 'verts', order.length, 'size', models[m.name].size.join(' x '));
}

// アトラスを作る
let atlasUrl = null;
const cn = cols();
const inner = SLOT - GUT * 2;
if (slots.length) {
  const rows = Math.ceil(slots.length / cn);
  const W = cn * SLOT, H = rows * SLOT + 8;
  const comps = [];
  for (let k = 0; k < slots.length; k += 1) {
    const buf = await sharp(Buffer.from(slots[k].tex.getImage())).ensureAlpha().resize(inner, inner, { fit: 'fill' }).modulate({ brightness: cfg.atlasGain ?? 1, saturation: cfg.atlasSaturation ?? 1 }).extend({ top: GUT, bottom: GUT, left: GUT, right: GUT, extendWith: 'copy' }).png().toBuffer();
    comps.push({ input: buf, left: (k % cn) * SLOT, top: (k / cn | 0) * SLOT });
  }
  comps.push({ input: { create: { width: W, height: 8, channels: 4, background: { r: 255, g: 255, b: 255, alpha: 1 } } }, left: 0, top: rows * SLOT });
  const png = await sharp({ create: { width: W, height: H, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).composite(comps).png({ compressionLevel: 9, palette: cfg.palette ?? false }).toBuffer();
  const fmt = cfg.atlasFormat ?? 'webp';
  const enc = fmt === 'webp' ? await sharp(png).webp({ quality: 88, alphaQuality: 100 }).toBuffer() : png;
  atlasUrl = `data:image/${fmt};base64,${enc.toString('base64')}`;
  if (process.env.ATLAS_OUT) fs.writeFileSync(process.env.ATLAS_OUT, enc); // 確認用（ゲームでは使わない）
  // UV をアトラスの区画へ
  for (const mo of Object.values(models)) {
    const u = [];
    for (let k = 0; k < mo.u.length; k += 3) {
      const sl = mo.u[k + 2];
      if (sl < 0) { u.push(0.5 / cn * 0 + 2 / W, 1 - (rows * SLOT + 4) / H); continue; }
      const uu = Math.min(1, Math.max(0, mo.u[k])), vv = Math.min(1, Math.max(0, mo.u[k + 1]));
      const px = (sl % cn) * SLOT + GUT + uu * inner, py = (sl / cn | 0) * SLOT + GUT + vv * inner;
      u.push(px / W, 1 - py / H);
    }
    mo.u = u;
  }
} else for (const mo of Object.values(models)) mo.u = null;

// まとめて書き出す（位置は int16、法線は int8、色は uint8、UV は uint16）
const b64 = (ta) => Buffer.from(ta.buffer, ta.byteOffset, ta.byteLength).toString('base64');
const enc = {};
for (const [name, mo] of Object.entries(models)) {
  let r = 0; for (const v of mo.p) r = Math.max(r, Math.abs(v)); const q = r / 32767 || 1;
  enc[name] = {
    q: +q.toPrecision(8),
    p: b64(Int16Array.from(mo.p, (v) => Math.round(v / q))),
    n: b64(Int8Array.from(mo.n, (v) => Math.round(v * 127))),
    c: b64(Uint8Array.from(mo.c, (v) => Math.round(v * 255))),
    u: mo.u ? b64(Uint16Array.from(mo.u, (v) => Math.round(Math.min(1, Math.max(0, v)) * 65535))) : null,
    i: b64(mo.p.length / 3 > 65535 ? Uint32Array.from(mo.i) : Uint16Array.from(mo.i)),
    i32: mo.p.length / 3 > 65535,
    masked: mo.masked,
    size: mo.size,
  };
}
const header = `/* ${cfg.header ?? ''} 自動生成（tools/site-models の変換スクリプト）。手で書き換えない */\n`;
fs.writeFileSync(outPath, header + `export default ${JSON.stringify({ atlas: atlasUrl, models: enc })};\n`);
console.log('wrote', outPath, (fs.statSync(outPath).size / 1024).toFixed(0), 'KB');
