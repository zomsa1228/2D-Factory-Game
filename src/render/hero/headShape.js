/**
 * headShape.js — パラメトリックな頭部形状（Face Skill の土台）
 *
 * 考え方: 頭を「高さ y ごとの水平断面（スーパー楕円）」を積み重ねたロフトとして定義する。
 *   - 正面から見た輪郭 = 断面の半幅 w(y)
 *   - 横から見た輪郭   = 断面の前の深さ f(y) と後ろの深さ b(y)
 *   - 顔の平たさ       = 前半分のスーパー楕円の指数 nf(y)（2=楕円、大きいほど前面が平らで角が立つ）
 * これに鼻・口・眼窩などの「局所変位」を足す。同じ関数で表面上の点を求められるので、
 * 目・眉・口・髪を表面に沿わせたり、表面の外へ押し出したり（髪の衝突回避）できる。
 *
 * 単位: あご先 y=0、頭頂 y=1（頭部単位）。正面 = -Z。x+ はキャラの左手側（正面から見て右）。
 */
import { clamp, lerp, smoothstep, gauss2, monotoneSpline } from './meshUtils.js';

/** 標準パラメータ（参照画像: 大人びた女性・アニメ寄りのリアル頭身向け） */
export const DEFAULT_HEAD = {
  faceWidth: 1.0, // 顔全体の横幅倍率
  cheek: 0.5, // 頬のふくらみ 0〜1
  jaw: 0.95, // あごのエラ（y=0.1〜0.3）の幅倍率。小さいほどV字
  chinWidth: 1.0, // あご先の幅倍率
  chinForward: 0.3, // あご先の前への出 0〜1
  cranium: 1.0, // 後頭部の大きさ倍率
  faceFlat: 1.0, // 顔前面の平たさ（0=楕円 1=標準 1.5=かなり平ら）
  forehead: 0.0, // おでこの前への出 -1〜1
  eye: {
    y: 0.43, // 目の中心の高さ
    x: 0.165, // 目の中心の左右位置
    width: 0.152,
    upper: 0.064, // 上まぶたの山の高さ
    lower: 0.032, // 下まぶたの下がり
    tilt: 0.012, // 目じりの上がり
    socket: 1.0, // 眼窩のへこみの深さ倍率
    iris: 1.0, // 虹彩の大きさ倍率
  },
  nose: { y: 0.27, size: 1.0 },
  mouth: { y: 0.165, width: 0.045 },
};

export function mergeParams(base, over) {
  const out = { ...base };
  for (const [k, v] of Object.entries(over ?? {})) {
    out[k] = v && typeof v === 'object' && !Array.isArray(v) ? { ...base[k], ...v } : v;
  }
  return out;
}

// 断面の制御行: [y, 半幅w, 前の深さf, 後ろの深さb]（頭頂の丸みは cap で付ける）
const ROWS = [
  [0.0, 0.0, 0.3, -0.29],
  [0.02, 0.075, 0.305, -0.25],
  [0.05, 0.135, 0.315, -0.21],
  [0.1, 0.205, 0.332, -0.13],
  [0.17, 0.258, 0.35, 0.04],
  [0.26, 0.312, 0.37, 0.21],
  [0.36, 0.348, 0.385, 0.33],
  [0.45, 0.37, 0.395, 0.395],
  [0.55, 0.388, 0.395, 0.425],
  [0.65, 0.394, 0.385, 0.44],
  [0.75, 0.39, 0.365, 0.44],
  [0.85, 0.372, 0.335, 0.42],
  [1.0, 0.33, 0.27, 0.38],
];
const NF_ROWS = [[0, 2.0], [0.15, 2.15], [0.3, 2.5], [0.5, 2.6], [0.7, 2.3], [0.9, 2.0], [1, 2.0]];
const CAP_START = 0.6;

export class HeadShape {
  constructor(params = {}) {
    this.p = mergeParams(DEFAULT_HEAD, params);
    const ys = ROWS.map((r) => r[0]);
    this._w = monotoneSpline(ys, ROWS.map((r) => r[1]));
    this._f = monotoneSpline(ys, ROWS.map((r) => r[2]));
    this._b = monotoneSpline(ys, ROWS.map((r) => r[3]));
    this._nf = monotoneSpline(NF_ROWS.map((r) => r[0]), NF_ROWS.map((r) => r[1]));
    this.neck = { zc: 0.07, rx: 0.13, rz: 0.12, top: 0.3, bottom: -0.55 };
    this.center = new BABYLON.Vector3(0, 0.55, 0.05); // 頭の中心（法線の球化・髪の向きに使う）
  }

  /** 高さ y の断面 { w, f, b, nf, nb } */
  profile(y) {
    const p = this.p;
    const yy = clamp(y, 0, 1);
    let w = this._w(yy) * p.faceWidth;
    let f = this._f(yy);
    let b = this._b(yy) * (yy > 0.3 ? lerp(1, p.cranium, smoothstep(0.3, 0.6, yy)) : 1);
    // あご・エラ・頬
    w *= lerp(p.jaw, 1, smoothstep(0.12, 0.36, yy));
    w *= lerp(p.chinWidth, 1, smoothstep(0.0, 0.14, yy));
    w += p.cheek * 0.022 * Math.exp(-(((yy - 0.3) / 0.075) ** 2));
    f += p.cheek * 0.008 * Math.exp(-(((yy - 0.3) / 0.08) ** 2));
    f += p.chinForward * 0.03 * (1 - smoothstep(0.0, 0.2, yy));
    f += p.forehead * 0.025 * smoothstep(0.55, 0.75, yy) * (1 - smoothstep(0.8, 0.95, yy));
    // 頭頂の丸み（楕円のキャップ）
    if (yy > CAP_START) {
      const k = (yy - CAP_START) / (1 - CAP_START);
      const cap = Math.sqrt(Math.max(0, 1 - k * k));
      w *= cap; f *= cap;
      const kb = Math.max(0, (yy - 0.66) / 0.34);
      b *= Math.sqrt(Math.max(0, 1 - kb * kb));
    }
    const nf = 2 + (this._nf(yy) - 2) * p.faceFlat;
    // 断面の「横の点」の z。あごの下では断面が前に寄るので、横の点も前へずらす（あご下が平らにならないように）
    const zs = Math.min(0, (b - f) / 2 + 0.1);
    return { w, f, b, nf, nb: 2.0, zs };
  }

  /** 断面上の点（t: 0=正面中央、+π/2=キャラの左(x+)、π=後ろ）。変位なし */
  ringPoint(y, t) {
    const { w, f, b, nf, nb, zs } = this.profile(y);
    const s = Math.sin(t);
    const c = Math.cos(t);
    const n = c >= 0 ? nf : nb;
    const x = w * Math.sign(s) * Math.abs(s) ** (2 / n);
    const k = Math.abs(c) ** (2 / n);
    const z = c >= 0 ? zs + (-f - zs) * k : zs + (b - zs) * k;
    return [x, z];
  }

  /** 正面側の表面の z（変位なし）。x が幅の外なら null */
  baseFrontZ(x, y) {
    const { w, f, nf, zs } = this.profile(y);
    if (w <= 1e-5) return -f;
    const r = Math.abs(x) / w;
    if (r >= 1) return null;
    return zs + (-f - zs) * (1 - r ** nf) ** (1 / nf);
  }

  // ---------------- 目の開口部（左右共通。side = +1 / -1） ----------------
  /** 目の局所座標 u（0=目頭 1=目じり）での上下まぶたの y */
  eyeLids(u) {
    const e = this.p.eye;
    const yIn = e.y - 0.006;
    const yOut = e.y + e.tilt;
    const base = lerp(yIn, yOut, u);
    const uc = clamp(u, 0, 1);
    const upper = base + e.upper * Math.sin(Math.PI * uc ** 0.85) ** 0.75;
    const lower = base - e.lower * Math.sin(Math.PI * uc ** 1.1) ** 0.9;
    return { upper, lower };
  }

  eyeU(x, side) {
    const e = this.p.eye;
    const xin = e.x - e.width / 2;
    return (side * x - xin) / e.width;
  }

  eyeX(u, side) {
    const e = this.p.eye;
    return side * (e.x - e.width / 2 + u * e.width);
  }

  /** 目の開口部からの符号付き距離（内側が負）。近似で十分 */
  eyeSD(x, y) {
    const side = x >= 0 ? 1 : -1;
    const e = this.p.eye;
    const u = this.eyeU(x, side);
    const uc = clamp(u, 0, 1);
    const { upper, lower } = this.eyeLids(uc);
    const du = u < 0 ? -u * e.width : u > 1 ? (u - 1) * e.width : 0;
    const dTop = y - upper;
    const dBot = lower - y;
    if (du === 0) {
      const outside = Math.max(dTop, dBot);
      if (outside > 0) return outside;
      return Math.max(dTop, dBot, -Math.min(u, 1 - u) * e.width);
    }
    const mid = (upper + lower) / 2;
    return Math.hypot(du, Math.max(0, Math.abs(y - mid) - (upper - lower) / 2));
  }

  /** 眼窩のへこみ（正で奥へ）。開口部の縁で白目の高さ（SCLERA_EDGE）にそろえる */
  eyeSocket(x, y) {
    const k = this.p.eye.socket;
    const sd = this.eyeSD(x, y);
    const EDGE = SCLERA_EDGE * k;
    let d;
    if (sd <= -0.006) d = 0.03 * k;
    else if (sd <= 0) d = lerp(0.03 * k, EDGE, (sd + 0.006) / 0.006);
    else d = EDGE * (1 - smoothstep(0, 0.045, sd));
    // 目の上（まぶた）は少しふくらみ、目の下はなだらかに
    const e = this.p.eye;
    const ax = Math.abs(x) - e.x;
    d -= 0.006 * gauss2(ax, y - (e.y + e.upper + 0.03), e.width * 0.55, 0.025) * k;
    return d;
  }

  /** 顔の局所変位（正で奥へ、負で手前へ） */
  displace(x, y) {
    const p = this.p;
    const ny = p.nose.y;
    const ns = p.nose.size;
    const my = p.mouth.y;
    const mw = p.mouth.width;
    let d = 0;
    // 鼻: 先端の小さな山＋低い鼻筋＋小鼻。アニメ顔なので高さは控えめ
    d -= 0.03 * ns * gauss2(x, y - ny, 0.021 * ns, 0.028 * ns);
    const bridge = y > ny ? 1 - smoothstep(ny + 0.03, ny + 0.17, y) : Math.exp(-(((y - ny) / 0.02) ** 2));
    d -= 0.013 * ns * Math.exp(-((x / 0.02) ** 2)) * bridge;
    d -= 0.005 * ns * (gauss2(x - 0.022, y - ny + 0.008, 0.012, 0.012) + gauss2(x + 0.022, y - ny + 0.008, 0.012, 0.012));
    d += 0.004 * gauss2(x, y - (ny - 0.035), 0.03, 0.012); // 鼻の下のくぼみ
    // 口: 唇のふくらみと口の線のくぼみ
    d -= 0.006 * gauss2(x, y - (my - 0.014), mw * 1.1, 0.028);
    d -= 0.003 * gauss2(x, y - (my + 0.016), mw, 0.018);
    d += 0.004 * gauss2(x, y - my - 0.006 * (x / mw) ** 2, mw * 1.05, 0.0065);
    // あご先・眉の骨・頬骨
    d -= 0.006 * gauss2(x, y - 0.06, 0.05, 0.04);
    d -= 0.006 * gauss2(Math.abs(x) - 0.16, y - 0.565, 0.1, 0.03);
    d -= 0.004 * gauss2(Math.abs(x) - 0.22, y - 0.33, 0.06, 0.05);
    // 眼窩
    d += this.eyeSocket(x, y);
    return d;
  }

  /** 顔の正面の表面 z（変位込み）。目・眉・口を表面に沿わせるときに使う */
  frontZ(x, y, { socket = true } = {}) {
    const z = this.baseFrontZ(x, y);
    if (z === null) return null;
    return z + (socket ? this.displace(x, y) : this.displace(x, y) - this.eyeSocket(x, y));
  }

  /** 変位なしの面に対する「白目」の z（眼球のふくらみ込み） */
  scleraZ(x, y) {
    const side = x >= 0 ? 1 : -1;
    const u = clamp(this.eyeU(x, side), 0, 1);
    const { upper, lower } = this.eyeLids(u);
    const v = clamp((y - lower) / Math.max(1e-4, upper - lower), 0, 1);
    const bulge = Math.sin(Math.PI * u) * Math.sin(Math.PI * v);
    return this.frontZ(x, y, { socket: false }) + SCLERA_EDGE * this.p.eye.socket - 0.007 * bulge;
  }

  /**
   * 点 p（頭部単位、Vector3）を頭・首の表面＋clearance の外へ押し出す（髪の衝突回避）。
   */
  pushOutside(p, clearance) {
    // 首（円柱）
    const nk = this.neck;
    if (p.y < nk.top) {
      const dx = p.x / (nk.rx + clearance);
      const dz = (p.z - nk.zc) / (nk.rz + clearance);
      const g = Math.hypot(dx, dz);
      if (g < 1 && g > 1e-6) { p.x /= g; p.z = nk.zc + (p.z - nk.zc) / g; }
    }
    if (p.y < 0 || p.y > 1 + clearance) return p;
    const pr = this.profile(Math.min(1, p.y));
    const dz = p.z - pr.zs;
    const front = dz < 0;
    const n = front ? pr.nf : pr.nb;
    const depth = (front ? pr.f + pr.zs : pr.b - pr.zs) + clearance;
    const wid = pr.w + clearance;
    if (depth < 0.02 || wid < 0.02) return p;
    const g = (Math.abs(p.x) / wid) ** n + (Math.abs(dz) / depth) ** n;
    if (g < 1) {
      const s = g > 1e-8 ? g ** (-1 / n) : 1;
      p.x *= s; p.z = pr.zs + dz * s;
    }
    return p;
  }
}

/** 白目の縁の深さ（顔の表面からの奥行き）。眼窩の縁と一致させて「貼り付け」に見えないようにする */
export const SCLERA_EDGE = 0.011;
