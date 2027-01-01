/**
 * howtoScenes.js
 * ヒント集の「動く How To」20個の図と文（仕様 #796、2027-01-01 ユーザー決定）。
 * 図は 360×210 の SVG を、時間から毎回描く。画面と印は howto.js。
 * 困ったときの2つは答えを選んで進む読み物で、ゲームの状態は見ない（原因を教える画面は付けない: #723）。
 */
export const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
const C = {ground:'#1b2329',low:'#12181c',beltF:'#262e35',edge:'#575c62',lined:'#3f6b7f',line:'#7fd6ff',teal:'#63e3d1',prim:'#f08a2c',ink:'#e3e6e8',dim:'#a7adb2',faint:'#8c9297',raised:'#1f272e',well:'#11161a',warn:'#f2876a',good:'#8fd4a0',make:'#2fa89a',use:'#9a86e8',item:'#c9d2d8',cop:'#d98a55',grn:'#8fd4a0',water:'#4aa3e0',oil:'#b08a4a',gas:'#9a86e8',road:'#30363b',purple:'#b48cf0',soil:'#4a3a2c',wet:'#33291f'};
export const LAMP = {run:'#5fe08a',wait:'#f0a33a',stop:'#ff4a3d',none:'#3f454b'};
const P = (...n) => n.reduce((a, v, i) => (i % 2 ? (a[a.length - 1].y = v) : a.push({ x: v }), a), []);
let clock = 0;
/** ランプの明滅の時計を進める */
export function tickLamps(dt) { clock += dt; }

/* ---------- 道筋・品物・設備 ---------- */
function mkPath(pts) {
  const segs = []; let L = 0;
  for (let i = 1; i < pts.length; i++) { const a = pts[i - 1], b = pts[i], l = Math.hypot(b.x - a.x, b.y - a.y); segs.push({ a, b, l, s: L }); L += l; }
  return { pts, segs, L };
}
function at(p, s) {
  s = Math.max(0, Math.min(p.L, s));
  for (const g of p.segs) if (s <= g.s + g.l) { const t = g.l ? (s - g.s) / g.l : 0; return { x: g.a.x + (g.b.x - g.a.x) * t, y: g.a.y + (g.b.y - g.a.y) * t }; }
  return p.pts[p.pts.length - 1];
}
const box = (x, y, c) => `<rect x="${(x - 4.5).toFixed(1)}" y="${(y - 4.5).toFixed(1)}" width="9" height="9" fill="${c}" stroke="#0b0f12"/>`;
// ベルト。to: 渡す相手（関数。true を返すと渡る）。false なら端で止まる。省くと画面の外へ流れる
class Belt {
  constructor(pts, o = {}) { Object.assign(this, { v: 42, every: 0.5, spawn: true, cols: [C.item], tint: C.lined, to: () => true }, o); this.p = mkPath(pts); this.items = []; this.t = 9; this.off = 0; this.n = 0; }
  push(c) { const l = this.items[this.items.length - 1]; if (l && l.s < 14) return false; this.items.push({ s: 0, c }); return true; }
  update(dt) {
    if (this.spawn) { this.t += dt; if (this.t >= this.every && this.push(this.cols[this.n % this.cols.length])) { this.t = 0; this.n++; } }
    let moved = !this.items.length;
    this.items.forEach((it, i) => { const lim = i ? this.items[i - 1].s - 14 : this.p.L; const n = Math.min(it.s + this.v * dt, Math.max(it.s, lim)); if (n > it.s + 0.01) moved = true; it.s = n; });
    if (this.items.length && this.items[0].s >= this.p.L - 0.01 && this.to && this.to(this.items[0].c, this)) this.items.shift();
    if (moved) this.off += this.v * dt;
  }
  under() {
    let s = '';
    for (const { a, b } of this.p.segs) s += `<rect x="${Math.min(a.x, b.x) - 7}" y="${Math.min(a.y, b.y) - 7}" width="${Math.abs(b.x - a.x) + 14}" height="${Math.abs(b.y - a.y) + 14}" fill="${C.beltF}" stroke="${C.edge}"/>`;
    for (let d = this.off % 14 + 4; d < this.p.L - 3; d += 14) { const q = at(this.p, d), r = at(this.p, d + 1), a = Math.atan2(r.y - q.y, r.x - q.x) * 180 / Math.PI; s += `<path d="M-3 -4L1 0L-3 4" transform="translate(${q.x.toFixed(1)} ${q.y.toFixed(1)}) rotate(${a.toFixed(0)})" stroke="${this.tint}" stroke-width="1.6" fill="none"/>`; }
    return s;
  }
  body() { return this.items.map((i) => { const q = at(this.p, i.s); return box(q.x, q.y, i.c); }).join(''); }
}
// 設備。outs: 完成品を出すベルト。ok: 動いてよいか
class Mach {
  constructor(x, y, w, h, label, o = {}) { Object.assign(this, { x, y, w, h, label, outs: [], cycle: 0.45, busy: false, prog: 0, done: false, idle: 9, lampOn: true, forced: null, color: C.prim, ok: () => true, wants: null }, o); }
  get in() { return (c) => { if (this.busy || this.done || this.forced || !this.ok() || (this.wants && c !== this.wants)) return false; this.busy = true; this.prog = 0; return true; }; }
  update(dt) {
    if (!this.ok()) return;
    if (this.busy) { this.prog += dt / this.cycle; if (this.prog >= 1) { this.busy = false; this.done = true; } }
    if (this.done && this.outs.every((f) => (f.push ? f.push(this.color) : f()))) this.done = false;
    this.idle = this.busy ? 0 : this.idle + dt;
  }
  get lamp() { return this.forced || (!this.ok() || this.done ? 'stop' : this.idle < 1.3 ? 'run' : 'wait'); }
  top() {
    const { x, y, w, h } = this, l = this.lamp, bl = l === 'stop' && !reduce && Math.sin(clock * 5) < 0 ? 0.35 : 1;
    let s = `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${C.raised}" stroke="${C.edge}" stroke-width="1.5"/>` + txt(x + w / 2, y + h / 2 + 4, this.label, C.ink, 'middle');
    if (this.busy) s += `<rect x="${x + 6}" y="${y + h - 8}" width="${((w - 12) * Math.min(1, this.prog)).toFixed(1)}" height="4" fill="${C.line}"/>`;
    if (this.lampOn) s += `<line x1="${x + w - 6}" y1="${y}" x2="${x + w - 6}" y2="${y - 8}" stroke="${C.edge}" stroke-width="2"/><rect x="${x + w - 11}" y="${y - 17}" width="10" height="10" fill="${LAMP[l]}" opacity="${bl}" stroke="#0b0f12"/>`;
    return s;
  }
}
// 分岐機・合流機（1マス）。pick: 品物の色 → 出す先の番号の並び
class Node {
  constructor(x, y, label, outs, o = {}) { Object.assign(this, { x, y, label, outs, buf: null, cur: 0, last: null, wait: 0, pick: null }, o); }
  get in() { return (c, from) => { if (this.buf || (from === this.last && this.wait > 0)) return false; this.buf = c; this.last = from; this.wait = 0.35; return true; }; }
  update(dt) {
    this.wait -= dt; if (!this.buf) return;
    const n = this.outs.length, order = this.pick ? this.pick(this.buf) : this.outs.map((_, i) => (this.cur + i) % n);
    for (const i of order) if (this.outs[i].push(this.buf)) { this.buf = null; this.cur = (i + 1) % n; return; }
  }
  top() { return `<rect x="${this.x - 11}" y="${this.y - 11}" width="22" height="22" fill="${C.raised}" stroke="${C.line}" stroke-width="1.5"/>` + (this.buf ? box(this.x, this.y, this.buf) : '') + (this.label ? txt(...this.label) : ''); }
}
const raw = (layer, fn) => ({ [layer]: fn });
// warm: 図を見せる前に、先に流しておく秒数
function sc(view, parts, over = () => '', still = 8, warm = 3) {
  let t = 0;
  for (let i = 0; i < warm * 20; i++) for (const p of parts) p.update?.(0.05);
  return { view, still, update(dt) { t += dt; for (const p of parts) p.update?.(dt); }, draw: () => ['ground', 'under', 'body', 'top'].map((k) => parts.map((p) => p[k]?.(t) ?? '').join('')).join('') + over(t) };
}

/* ---------- 絵の部品 ---------- */
const wid = (s) => [...s].reduce((n, c) => n + (c.charCodeAt(0) > 255 ? 12 : 7), 0);
// 大きさは CSS（styles/v100.css の .howto-fig__text）。iPhone の文字サイズ設定の打ち消しは viewScale.js
function txt(x, y, s, c = C.dim, a = 'start', z = 12) { return `<text class="howto-fig__text${z > 12 ? ' is-big' : ''}" x="${x}" y="${y}" text-anchor="${a}" fill="${c}">${s}</text>`; }
function tag(x, y, s, tone = 'dim', a = 'start') {
  const c = { warn: C.warn, line: C.line, good: C.good, dim: C.dim }[tone], w = wid(s) + 14, bx = a === 'end' ? x - w : a === 'middle' ? x - w / 2 : x;
  return `<rect x="${bx}" y="${y - 14}" width="${w}" height="20" fill="#11161a" stroke="${c}"/>${txt(bx + 7, y, s, c)}`;
}
const port = (x, y, r, k) => `<path d="M-4 -6L4 0L-4 6Z" transform="translate(${x} ${y}) rotate(${r})" fill="${{ in: C.teal, out: C.prim, car: C.purple }[k]}"/>`;
const mark = (x, y, k) => `<g transform="translate(${x - 9} ${y - 9}) scale(.75)" fill="none" stroke-width="2.6" stroke="${k === 'ok' ? C.good : C.warn}">${{ ok: '<circle cx="12" cy="12" r="10" fill="#11161a"/><path d="m8 12 3 3 5-6"/>', no: '<circle cx="12" cy="12" r="10" fill="#11161a"/><path d="m8 8 8 8M16 8l-8 8"/>', warn: '<path fill="#11161a" d="m21.7 18-8-14a2 2 0 0 0-3.4 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.7-3z"/><path d="M12 9v4M12 17h.01"/>' }[k]}</g>`;
const dash = (x, y, w, h, c = C.line) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="none" stroke="${c}" stroke-width="1.5" stroke-dasharray="4 3"/>`;
const wire = (x1, y1, x2, y2, c = '#d8b45a') => `<path d="M${x1} ${y1}Q${(x1 + x2) / 2} ${Math.max(y1, y2) + 16} ${x2} ${y2}" fill="none" stroke="${c}" stroke-width="2"/>`;
const pole = (x, y) => `<path d="M${x} ${y}V${y - 76}M${x - 11} ${y - 70}H${x + 11}" stroke="#8a7a62" stroke-width="5"/>`;
const pl = (pts) => pts.map((q) => `${q.x.toFixed(1)},${q.y.toFixed(1)}`).join(' ');
// パイプ。frac: 液体が届いている割合、flow: 流れているか
function pipe(pts, color, frac = 1, t = 0, flow = true) {
  const p = mkPath(pts), e = p.L * frac, sub = [pts[0], ...p.segs.filter((g) => g.s + g.l < e).map((g) => g.b), at(p, e)];
  let s = `<polyline points="${pl(pts)}" fill="none" stroke="${C.edge}" stroke-width="14"/><polyline points="${pl(pts)}" fill="none" stroke="${C.well}" stroke-width="10"/>`;
  if (color && frac > 0) s += `<polyline points="${pl(sub)}" fill="none" stroke="${color}" stroke-width="8"/>` + (flow ? `<polyline points="${pl(sub)}" fill="none" stroke="#fff" opacity=".55" stroke-width="2" stroke-dasharray="6 16" stroke-dashoffset="${(-t * 34).toFixed(1)}"/>` : '');
  return s;
}
function tank(x, y, w, h, lv, c, label) { return `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${C.well}" stroke="${lv >= 1 ? C.warn : C.edge}" stroke-width="1.5"/><rect x="${x + 2}" y="${(y + h - 2 - (h - 4) * Math.min(1, lv)).toFixed(1)}" width="${w - 4}" height="${((h - 4) * Math.min(1, lv)).toFixed(1)}" fill="${c}" opacity=".85"/>` + txt(x + w / 2, y + h + 15, label, C.dim, 'middle'); }
function bars(y, rows) { return rows.map(([n, v, c, u = 'MW'], i) => txt(12, y + 11 + i * 22, n) + `<rect x="62" y="${y + i * 22}" width="236" height="13" fill="${C.well}"/><rect x="62" y="${y + i * 22}" width="${(236 * Math.min(1, v / 100)).toFixed(1)}" height="13" fill="${c}"/>` + txt(304, y + 11 + i * 22, `${Math.round(v)}${u}`, C.ink)).join(''); }
const ramp = (t, a, b, v0, v1) => v0 + (v1 - v0) * Math.max(0, Math.min(1, (t - a) / (b - a)));
const banner = (ready, press) => `<rect x="118" y="6" width="234" height="28" fill="#2a1a16" stroke="${C.warn}"/>${txt(128, 25, '電力不足で停止中', C.warn)}<rect x="262" y="${press ? 11 : 10}" width="82" height="20" fill="${ready ? C.prim : C.raised}" stroke="${C.edge}"/>${txt(303, press ? 25 : 24, '再開する', ready ? '#160c03' : C.dim, 'middle')}`;
const fill = (c) => raw('ground', () => `<rect width="360" height="210" fill="${c}"/>`);
const G = fill(C.ground);
const groundSide = raw('ground', () => `<rect y="125" width="205" height="85" fill="${C.ground}"/><rect x="205" y="165" width="155" height="45" fill="${C.low}"/><path d="M0 125H205V165H360" stroke="${C.lined}" stroke-width="2" fill="none"/>${txt(10, 148, '高い段', C.faint)}${txt(308, 190, '低い段', C.faint)}`);
const flat = (y) => raw('ground', () => `<rect y="${y}" width="360" height="${210 - y}" fill="${C.ground}"/><path d="M0 ${y}H360" stroke="${C.lined}" stroke-width="2"/>`);

/* ---------- 運ぶ ---------- */
const hBad = (top, over) => () => sc(top ? '真上から見た図' : '横から見た図', [
  top ? G : groundSide, new Belt(top ? P(0, 105, 196, 105) : P(0, 118, 196, 118), { to: false }),
  new Mach(214, top ? 75 : 115, 86, top ? 60 : 50, '製作機', { forced: 'wait' }), raw('top', () => port(214, top ? 105 : 152, 0, 'in') + port(304, top ? 105 : 152, 0, 'out'))], over);
function hFix() {
  const o = new Belt(P(304, 152, 372, 152), { spawn: false }), m = new Mach(214, 115, 86, 50, '製作機', { outs: [o] });
  return sc('横から見た図', [groundSide, new Belt(P(0, 118, 196, 118, 196, 152, 212, 152), { to: m.in }), o, m], () => dash(184, 108, 24, 54) + tag(178, 98, 'コンベアリフト', 'line', 'end') + tag(257, 192, '動いた', 'good', 'middle'));
}
// ベルト1本と設備1台の直線（上から見た図）
function line1(o = {}) {
  const out = new Belt(P(250, 105, 372, 105), { spawn: false }), m = new Mach(160, 72, 86, 66, o.label ?? '製作機', { outs: [out], ...o.m }), b = new Belt(P(0, 105, 158, 105), { to: m.in, ...o.b });
  return { parts: [G, b, out, m, raw('top', () => port(160, 105, 0, 'in') + port(250, 105, 0, 'out'))], m, b, out };
}
function pair(gap) {
  const out = new Belt(P(gap ? 308 : 264, 105, 372, 105), { spawn: false }), x2 = gap ? 222 : 176;
  const m2 = new Mach(x2, 75, 82, 60, '製作機', { outs: [out], ...(gap === 2 ? {} : { forced: 'wait' }) });
  const mid = new Belt(P(160, 105, 220, 105), { spawn: false, to: m2.in }), stuck = { push: () => false };
  const m1 = new Mach(90, 75, 66, 60, '製錬炉', { outs: [gap === 2 ? mid : stuck], color: C.cop });
  return [G, new Belt(P(0, 105, 88, 105), { to: m1.in }), ...(gap === 2 ? [mid] : []), out, m1, m2, raw('top', () => port(90, 105, 0, 'in') + port(160, 105, 0, 'out') + port(x2, 105, 0, 'in'))];
}
function side(kind) {
  const out = new Belt(P(191, 75, 372, 75), { spawn: false }), m = new Node(180, 75, null, [out]);
  if (kind === 'merge') return sc('真上から見た図', [G, new Belt(P(0, 75, 169, 75), { to: m.in, every: 0.8 }), new Belt(P(180, 214, 180, 86), { to: m.in, every: 0.8, cols: [C.cop] }), out, m], () => tag(198, 52, '合流機', 'line') + mark(214, 120, 'ok'));
  if (kind === 'corner') return sc('真上から見た図', [G, new Belt(P(180, 214, 180, 75, 372, 75), { cols: [C.cop] })], () => dash(168, 63, 24, 24) + tag(160, 79, '後ろが空の角', 'line', 'end') + mark(214, 120, 'ok'));
  return sc('真上から見た図', [G, new Belt(P(0, 75, 372, 75)), new Belt(P(180, 214, 180, 90), { to: false, cols: [C.cop] })], () => mark(206, 100, 'no') + tag(220, 130, '横からは入らない', 'warn'));
}
function split(kind) {
  if (kind === 0) { const o = [P(180, 94, 180, -8), P(191, 105, 372, 105), P(180, 116, 180, 218)].map((p) => new Belt(p, { spawn: false })); const n = new Node(180, 105, null, o); return sc('真上から見た図', [G, new Belt(P(0, 105, 169, 105), { to: n.in, every: 0.34 }), ...o, n], () => tag(160, 76, '分岐機', 'line', 'end') + txt(196, 30, '左') + txt(300, 90, '正面') + txt(196, 190, '右')); }
  if (kind === 1) { const o = new Belt(P(191, 105, 372, 105), { spawn: false }), n = new Node(180, 105, null, [o]); return sc('真上から見た図', [G, new Belt(P(0, 105, 169, 105), { to: n.in, every: 1 }), new Belt(P(180, -8, 180, 94), { to: n.in, every: 1, cols: [C.cop] }), new Belt(P(180, 218, 180, 116), { to: n.in, every: 1, cols: [C.grn] }), o, n], () => tag(160, 76, '合流機', 'line', 'end')); }
  const out = new Belt(P(291, 105, 372, 105), { spawn: false }), j = new Node(280, 105, null, [out]);
  const a = new Belt(P(214, 52, 280, 52, 280, 94), { spawn: false, to: j.in }), b = new Belt(P(214, 158, 280, 158, 280, 116), { spawn: false, to: j.in });
  const m1 = new Mach(136, 30, 76, 44, '製作機', { outs: [a], cycle: 0.9 }), m2 = new Mach(136, 136, 76, 44, '製作機', { outs: [b], cycle: 0.9 });
  const f = [new Belt(P(70, 94, 70, 52, 134, 52), { spawn: false, to: m1.in }), new Belt(P(70, 116, 70, 158, 134, 158), { spawn: false, to: m2.in })], n = new Node(70, 105, null, f);
  return sc('真上から見た図', [G, new Belt(P(0, 105, 59, 105), { to: n.in, every: 0.42 }), ...f, a, b, out, m1, m2, n, j], () => tag(92, 110, '分岐機', 'line') + tag(262, 110, '合流機', 'line', 'end'));
}
function fast(k) {
  const l = line1({ b: k === 2 ? { v: 70, every: 0.36, tint: '#58b4d6' } : { v: 28, every: 1 }, m: { cycle: 0.34 } });
  return sc('真上から見た図', l.parts, (t) => (k === 1 ? (() => { const x = ramp(t, 1.4, 4, 4, 152); return `<rect x="0" y="95" width="${x}" height="20" fill="#58b4d6" opacity=".3"/><circle cx="${x}" cy="105" r="8" fill="none" stroke="${C.line}" stroke-width="2"/>` + tag(14, 150, '上からなぞる', 'line'); })() : tag(14, 150, k ? 'Mk.2　毎分120' : 'Mk.1　毎分60', 'line')) + tag(203, 172, '使う量　毎分100', k === 2 ? 'good' : 'warn', 'middle') + (k === 1 ? '' : tag(203, 198, k ? '足りる' : '足りず、待ち時間が出る', k ? 'good' : 'warn', 'middle')), 8, 8);
}
function sortS(k) {
  if (!k) return sc('真上から見た図', line1({ b: { cols: [C.item, C.item, C.cop], v: 60 }, m: { wants: C.item } }).parts, (t) => t > 3.8 ? mark(146, 135, 'warn') + tag(146, 165, '使わない品物が先頭で止まる', 'warn', 'middle') : '', 8, 0);
  const o = [P(150, 94, 150, 44, 240, 44), P(161, 105, 240, 105), P(150, 116, 150, 168, 240, 168)].map((p) => new Belt(p, { spawn: false }));
  const n = new Node(150, 105, null, o, { pick: (c) => [c === C.item ? 0 : c === C.cop ? 2 : 1] });
  const mk = (y, l) => raw('top', () => `<rect x="242" y="${y}" width="100" height="36" fill="${C.raised}" stroke="${C.edge}"/>${txt(292, y + 22, l, C.ink, 'middle')}`);
  return sc('真上から見た図', [G, new Belt(P(0, 105, 139, 105), { to: n.in, cols: k === 1 ? [C.item, C.cop] : [C.item, C.cop, C.grn] }), ...o, n, mk(26, '製作機'), mk(150, '組立機'), ...(k === 2 ? [mk(87, '倉庫')] : [])],
    () => tag(128, 76, 'スマート分配器', 'line', 'end') + tag(166, 30, '鉄板') + tag(166, 196, '銅板') + tag(166, 90, k === 1 ? '止める' : 'それ以外', k === 1 ? 'dim' : 'line'));
}

/* ---------- 電気 ---------- */
function power(k) {
  const on = (t) => k === 2 && t > 2.4; let T = 0;
  const m = new Mach(270, 110, 74, 50, '製作機', { ok: () => on(T), forced: null });
  const g = new Mach(16, 104, 84, 56, '発電機', { lampOn: false });
  return sc('横から見た図', [flat(160), { update(dt) { T += dt; if (on(T) && !m.busy) m.in(); m.done = false; } }, g, m], (t) => {
    if (!k) return wire(100, 118, 270, 122, C.warn).replace('/>', ' stroke-dasharray="6 5"/>') + mark(185, 130, 'no') + tag(185, 92, '設備どうしは直接つなげない', 'warn', 'middle');
    const a = Math.min(1, Math.max(0, (t - 1.4) / 1)), x0 = k === 1 ? 100 : 185, y0 = k === 1 ? 118 : 90, x1 = k === 1 ? 185 : 270, y1 = k === 1 ? 90 : 122;
    return pole(185, 160) + (k === 2 ? wire(100, 118, 185, 90) : '') + (a > 0 ? wire(x0, y0, x0 + (x1 - x0) * a, y0 + (y1 - y0) * a) : '') + tag(185, 66, k === 1 ? '1本目：発電機から電柱へ' : '2本目：電柱から設備へ', 'line', 'middle') + (on(t) ? tag(307, 190, '動いた', 'good', 'middle') : '');
  }, 8, 0);
}
function trip(k) {
  let T = 0;
  const S = () => (k === 1 ? ramp(T, 1.5, 3.4, 60, 90) : k === 2 ? 90 : 60), D = () => (k ? 75 : ramp(T, 1.4, 3, 40, 75)), on = () => (k === 0 ? D() <= S() : k === 2 && T > 3);
  const o = new Belt(P(244, 82, 372, 82), { spawn: false }), m = new Mach(160, 58, 80, 50, '製作機', { ok: on, outs: [o] });
  return sc('発電と使う量', [G, { update(dt) { T += dt; } }, new Belt(P(0, 82, 158, 82), { to: m.in }), o, m], (t) => bars(140, [['発電', S(), C.make], ['使う量', D(), C.use]]) + (on() ? (k === 2 ? tag(352, 24, '電力網を再開しました', 'good', 'end') : '') : banner(S() > D(), k === 2 && t > 2.5)) + (k === 1 && t > 1.5 ? tag(12, 130, '発電機を増やす', 'line') : ''), k === 2 ? 5 : 8, 0);
}
function batt(k) {
  let T = 0;
  const S = k ? 40 : 90, D = k ? 75 : 50, c = () => (k === 0 ? ramp(T, 0, 6, 20, 90) : k === 1 ? ramp(T, 0, 7, 90, 35) : ramp(T, 0, 3, 25, 0)), on = () => c() > 0;
  const m = new Mach(262, 50, 78, 50, '製作機', { ok: on });
  return sc('横から見た図', [flat(100), { update(dt) { T += dt; if (on() && !m.busy) m.in(); m.done = false; } }, new Mach(20, 50, 78, 50, '発電機', { lampOn: false }), m], () => {
    const y = 52, v = c();
    return `<path d="M98 72H150M210 72H262" stroke="#d8b45a" stroke-width="2"/><rect x="150" y="${y}" width="60" height="48" fill="${C.well}" stroke="${C.edge}" stroke-width="1.5"/><rect x="152" y="${98 - 44 * v / 100}" width="56" height="${44 * v / 100}" fill="${C.prim}" opacity=".8"/>` + txt(180, 80, `${Math.round(v)}%`, C.ink, 'middle') + tag(180, 40, k === 0 ? '貯めている' : on() ? '放電している' : '空になった', on() ? 'line' : 'warn', 'middle') + bars(128, [['発電', S, C.make], ['使う量', D, C.use]]) + txt(180, 190, k ? '発電が足りない' : '発電が余っている', k ? C.warn : C.good, 'middle');
  }, k === 2 ? 5 : 3, 0);
}

/* ---------- 液体と気体 ---------- */
const src = (x, y, c, l) => `<rect x="${x}" y="${y}" width="58" height="36" fill="${C.raised}" stroke="${C.edge}"/><rect x="${x + 4}" y="${y + 28}" width="50" height="4" fill="${c}"/>${txt(x + 29, y + 19, l, C.ink, 'middle')}`;
function pipes(k) {
  return sc('真上から見た図', [G], (t) => {
    if (k === 0) return pipe(P(70, 88, 366, 88), C.water, 1, t) + pipe(P(110, 104, 366, 104), null) + src(12, 70, C.water, '水') + mark(95, 126, 'no') + tag(112, 134, '隣のパイプには流れない', 'warn');
    if (k === 1) { const a = ramp(t, 1.2, 3.4, 0, 1); return pipe(P(180, 88, 180, 196), C.water, a, t) + pipe(P(70, 88, 366, 88), C.water, 1, t) + src(12, 70, C.water, '水') + `<rect x="168" y="76" width="24" height="24" fill="${C.raised}" stroke="${C.line}" stroke-width="2"/><path d="M180 79V97M171 88H189" stroke="${C.water}" stroke-width="6"/>` + tag(180, 62, '十字分岐', 'line', 'middle') + mark(212, 150, 'ok'); }
    const a = ramp(t, 1.2, 3.2, 0, 1); const p = P(190, 88, 190, 150, 280, 150), q = at(mkPath(p), 152 * a);
    return pipe(P(70, 88, 190, 88), C.water, 1, t, a === 1) + (a ? `<polyline points="${pl(p)}" fill="none" stroke="${C.line}" stroke-width="14" opacity=".25"/>` : '') + (a === 1 ? pipe(p, C.water, 1, t) : `<circle cx="${q.x}" cy="${q.y}" r="9" fill="none" stroke="${C.line}" stroke-width="2"/>`) + src(12, 70, C.water, '水') + `<rect x="280" y="130" width="66" height="42" fill="${C.raised}" stroke="${C.edge}"/>${txt(313, 155, '設備', C.ink, 'middle')}` + tag(204, 92, 'パイプの端から引く', 'line');
  });
}
function lift(k) {
  return sc('横から見た図', [raw('ground', () => `<path d="M0 180H210V70H360V210H0Z" fill="${C.ground}"/><path d="M0 180H210V70H360" fill="none" stroke="${C.lined}" stroke-width="2"/>`)], (t) => {
    const on = k === 1 && t > 1.6, a = on ? ramp(t, 1.6, 3.2, 0.62, 1) : 0.62;
    return pipe(P(66, 165, 194, 165, 194, 52, 262, 52), C.water, a, t, on) + src(10, 142, C.water, '水') + `<rect x="262" y="30" width="76" height="40" fill="${C.raised}" stroke="${C.edge}"/>${txt(300, 54, '設備', C.ink, 'middle')}`
      + (k ? `<rect x="116" y="151" width="28" height="28" fill="${C.raised}" stroke="${k === 1 ? C.line : C.warn}" stroke-width="2"/><path d="M125 159L137 165L125 171Z" fill="${k === 1 ? C.line : C.warn}"/>${tag(130, 140, k === 1 ? 'ポンプ' : 'ポンプの電気が無い', k === 1 ? 'line' : 'warn', 'middle')}` : tag(180, 112, 'ここまでしか上がらない', 'warn', 'end')) + (a === 1 ? tag(300, 92, '届いた', 'good', 'middle') : k === 2 ? tag(180, 112, 'また届かない', 'warn', 'end') : '');
  });
}
function mix(k) {
  return sc('真上から見た図', [G], (t) => {
    const two = (y, c, l, a = 1, f = true) => pipe(P(70, y, 366, y), c, a, t, f) + src(12, y - 18, c, l);
    if (k === 2) return two(62, C.water, '水') + two(150, C.oil, '原油') + mark(214, 106, 'ok') + tag(230, 111, '種類ごとに分ける', 'good');
    const a = k ? 1 : ramp(t, 1.6, 2.6, 0, 1), p = k ? ramp(t, 0.6, 2.6, 1, 0) : 1;
    return two(62, C.water, '水') + pipe(P(70, 150, 200, 150), C.oil, p, t, false) + src(12, 132, C.oil, '原油') + (a ? pipe(P(200, 62, 200, 62 + 88 * a), k ? C.water : null, 1, t, false) : '') + (k ? tag(214, 134, '少ない方は消える', 'warn') + tag(214, 96, '多い方だけが残る', 'line') : tag(214, 111, 'つなぐと……', 'warn'));
  });
}
function twoOut(k) {
  let lv = k === 1 ? 0.7 : 0.25;
  const o = new Belt(P(214, 62, 372, 62), { spawn: false });
  const m = new Mach(120, 40, 92, 62, '精製機', { outs: [() => { if ((k !== 2 && lv >= 1) || !o.push(C.prim)) return false; lv += k === 0 ? 0.02 : k === 1 ? 0.12 : 0; return true; }] });
  let wait = 9; const feed = { update(dt) { wait += dt; if (wait > 0.5 && m.in()) wait = 0; } };
  return sc('真上から見た図', [G, feed, o, raw('under', (t) => pipe(P(0, 71, 120, 71), C.oil, 1, t, !(k === 1 && lv >= 1)) + pipe(P(166, 102, 166, 132), C.gas, 1, t, !(k === 1 && lv >= 1)) + (k === 2 ? pipe(P(196, 158, 270, 158), C.gas, 1, t) : '')), m, raw('top', () => port(214, 62, 0, 'out') + tank(136, 132, 60, 50, k === 2 ? 0.45 : lv, C.gas, 'もう片方の出口') + (k === 2 ? `<rect x="270" y="138" width="74" height="40" fill="${C.raised}" stroke="${C.edge}"/>${txt(307, 162, '使う設備', C.ink, 'middle')}` : ''))],
    () => (k === 1 && lv >= 1 ? tag(210, 150, '満杯', 'warn') + tag(224, 92, 'こちらも止まる', 'warn') : k === 2 ? tag(224, 92, '両方とも流れる', 'good') : ''), 5, 0);
}

/* ---------- 畑 ---------- */
const field = (x, y, s, wet, g) => `<rect x="${x}" y="${y}" width="${s}" height="${s}" fill="${wet ? C.wet : C.soil}" stroke="#6a5540"/>` + [[.28, .32], [.72, .32], [.28, .78], [.72, .78]].map(([a, b]) => { const h = 2 + g * s * .24, px = x + a * s, py = y + b * s; return `<path d="M${px} ${py}v${-h}M${px} ${py - h * .4}l${-h * .4} ${-h * .4}M${px} ${py - h * .4}l${h * .4} ${-h * .4}" stroke="${g >= 1 ? '#e2c25a' : '#7fc36a'}" stroke-width="2" fill="none"/>`; }).join('');
function water(k) {
  return sc('真上から見た図', [G], (t) => {
    if (k === 0) { const a = Math.min(1, t / 4.4), b = a / 2; return field(44, 42, 96, false, b) + field(220, 42, 96, true, a) + txt(92, 30, '水なし', C.warn, 'middle') + txt(268, 30, '水あり', C.line, 'middle') + [[44, b, C.warn], [220, a, C.good]].map(([x, v, c]) => `<rect x="${x}" y="152" width="96" height="12" fill="${C.well}"/><rect x="${x}" y="152" width="${96 * v}" height="12" fill="${c}"/>`).join('') + txt(92, 186, '2倍の時間がかかる', C.warn, 'middle') + txt(268, 186, 'ふつうの速さ', C.good, 'middle'); }
    const lv = k === 1 ? 0.9 : t < 2.4 ? ramp(t, 0, 2, 0.35, 0) : ramp(t, 2.6, 3.8, 0, 1), wet = lv > 0.02; let s = '';
    for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) if (i || j) s += field(165 + i * 30, 90 + j * 30, 30, wet, .6);
    return s + `<rect x="166" y="91" width="28" height="28" fill="${C.raised}" stroke="${C.line}"/><rect x="170" y="${115 - 20 * lv}" width="20" height="${20 * lv}" fill="${C.water}"/>` + (k === 1 ? dash(105, 30, 150, 150) + tag(262, 60, '4マスまで', 'line') + tag(262, 110, '水源', 'line') : wet && t > 2.4 ? tag(262, 110, '水パック', 'line') : tag(262, 110, wet ? '減っていく' : '空になった', wet ? 'dim' : 'warn'));
  }, k === 2 ? 5 : 4);
}
function sprink(k) {
  return sc('真上から見た図', [G], (t) => {
    const on = k > 0 || t > 2.8, x0 = 200, y0 = 34, z = 46; let s = '';
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) if (i !== 1 || j !== 1) s += field(x0 + i * z, y0 + j * z, z, on && (k === 2 || i === 1 || j === 1), .6);
    const cx = x0 + z * 1.5, cy = y0 + z * 1.5; s += `<rect x="${cx - 20}" y="${cy - 20}" width="40" height="40" fill="${C.raised}" stroke="${C.line}"/>`;
    if (on) for (let i = 0; i < 8; i++) { if (k !== 2 && i % 2) continue; const a = i * Math.PI / 4, r = 20 + (t * 30 + i * 5) % 34; s += `<circle cx="${(cx + Math.cos(a) * r).toFixed(1)}" cy="${(cy + Math.sin(a) * r).toFixed(1)}" r="3" fill="${C.water}"/>`; }
    const a = k ? 1 : ramp(t, 1.4, 2.8, 0, 1);
    s += pipe(P(0, 103, 70, 103), C.water, 1, t, on) + `<rect x="70" y="90" width="26" height="26" fill="${C.raised}" stroke="${C.edge}"/><circle cx="83" cy="103" r="6" fill="${C.water}"/>` + (a ? `<path d="M83 90Q${83 + (cx - 83) * a / 2} ${40} ${83 + (cx - 83) * a} ${90 + (cy - 90) * a}" fill="none" stroke="#58c0a0" stroke-width="4"/>` : '');
    return s + tag(83, 138, '給水口', 'dim', 'middle') + tag(20, 46, '給水ホース', 'line') + tag(cx, 196, ['スプリンクラー', 'Mk.1：上下左右の4つ', 'Mk.2：斜めも入れて8つ'][k], 'line', 'middle');
  }, 5);
}

/* ---------- 列車とトラック ---------- */
const rail = (y, a = 0, b = 360) => { let s = `<path d="M${a} ${y - 6}H${b}M${a} ${y + 6}H${b}" stroke="#7b838a" stroke-width="2"/>`; for (let x = a + 6; x < b; x += 12) s = `<rect x="${x}" y="${y - 11}" width="4" height="22" fill="#4a4036"/>` + s; return s; };
const road = (y, a = 0, b = 360) => `<rect x="${a}" y="${y - 16}" width="${b - a}" height="32" fill="${C.road}"/><path d="M${a} ${y}H${b}" stroke="#aab0b4" stroke-dasharray="10 10"/>`;
const train = (x, y, c, load = true) => `<rect x="${x - 34}" y="${y - 9}" width="34" height="18" fill="${c}" stroke="#0b0f12"/><path d="M${x} ${y - 9}l8 9l-8 9z" fill="${c}" stroke="#0b0f12"/><rect x="${x - 74}" y="${y - 9}" width="36" height="18" fill="${C.raised}" stroke="${C.edge}"/>` + (load ? cont(x - 56, y) : '');
const cont = (x, y) => `<rect x="${x - 15}" y="${y - 6}" width="30" height="12" fill="#4f8fa8" stroke="#0b0f12"/><path d="M${x - 7} ${y - 6}v12M${x} ${y - 6}v12M${x + 7} ${y - 6}v12" stroke="#2d5a6c"/>`;
const truck = (x, y, load = true, d = 1) => `<g transform="translate(${x} ${y}) scale(${d} 1)"><rect x="-34" y="-9" width="36" height="18" fill="${C.raised}" stroke="${C.edge}"/><rect x="4" y="-8" width="14" height="16" fill="${C.prim}" stroke="#0b0f12"/></g>` + (load ? cont(x - 16 * d, y) : '');
const sig = (x, y, go) => `<path d="M${x} ${y}V${y - 26}" stroke="${C.edge}" stroke-width="3"/><circle cx="${x}" cy="${y - 30}" r="7" fill="${go ? LAMP.run : LAMP.stop}" stroke="#0b0f12"/>`;
const sta = (x, y, w, h, l) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${C.raised}" stroke="${C.edge}"/>${txt(x + w / 2, y + h / 2 + 4, l, C.ink, 'middle')}`;
function signal(k) {
  return sc('真上から見た図', [G, raw('ground', () => rail(110))], (t) => {
    if (k === 0) return train(300, 110, '#6b7f95') + train(60 + (t * 58) % 380, 110, C.prim) + tag(180, 70, 'すり抜けて進む', 'warn', 'middle');
    if (k === 1) return `<rect x="0" y="92" width="176" height="36" fill="${C.teal}" opacity=".16"/><rect x="184" y="92" width="176" height="36" fill="${C.purple}" opacity=".2"/>` + sig(180, 96, true) + tag(180, 50, '信号で区間が分かれる', 'line', 'middle') + txt(88, 150, '区間1', C.teal, 'middle') + txt(272, 150, '区間2', C.purple, 'middle');
    const go = t > 4.2, a = 300 + ramp(t, 2.6, 4.2, 0, 150), b = go ? 150 + (t - 4.2) * 60 : Math.min(150, 40 + t * 60);
    return sig(180, 96, go) + train(a, 110, '#6b7f95') + train(b, 110, C.prim) + tag(180, 50, go ? '空いたので進む' : '手前で待つ', go ? 'good' : 'line', 'middle');
  }, 2.4);
}
function station(k) {
  if (k === 2) return sc('使い分け', [fill(C.well)], () => `<path d="M180 40V190" stroke="${C.edge}"/>` + txt(90, 50, '貨物駅', C.line, 'middle', 15) + txt(270, 50, 'コンテナターミナル', C.line, 'middle', 15) + cont(90, 86) + `<path d="M90 98V118M84 112l6 7l6-7" stroke="${C.prim}" stroke-width="2" fill="none"/>` + [66, 82, 98, 114].map((x) => box(x, 132, C.item)).join('') + cont(270, 86) + `<path d="M270 98V118M264 112l6 7l6-7" stroke="${C.prim}" stroke-width="2" fill="none"/>` + cont(270, 132) + txt(90, 168, '中身を工場で使う', C.ink, 'middle') + txt(270, 168, '箱のまま運び続ける', C.ink, 'middle'));
  if (k === 1) return sc('真上から見た図', [G, raw('ground', () => rail(60) + road(160) + sta(96, 84, 168, 48, ''))], (t) => { const a = ramp(t, 1.4, 2.6, 0, 1), b = ramp(t, 2.8, 4, 0, 1), x = 180, y = 60 + 48 * a + 52 * b; return train(236, 60, C.prim, false) + truck(196, 160, false) + cont(x, y) + tag(180, 196, 'コンテナごと載せ替え', 'line', 'middle') + txt(104, 112, '置き場', C.dim); }, 5);
  const b = new Belt(P(180, 90, 180, 150, 372, 150), { spawn: true, every: 0.5 });
  return sc('真上から見た図', [G, raw('ground', () => rail(60)), b, raw('top', () => sta(120, 78, 120, 34, '貨物駅') + train(236, 60, C.prim) + port(180, 118, 90, 'out'))], () => tag(196, 185, '中身をベルトへ出す', 'line'));
}
function trucks(k) {
  return sc('真上から見た図', [G, raw('ground', () => road(120, k ? 74 : 110, k ? 286 : 250) + road(120, 20, 74) + road(120, 286, 340) + sta(20, 62, 54, 42, 'A') + sta(286, 62, 54, 42, 'B'))], (t) => {
    const T = port(80, 120, 0, 'car') + port(280, 120, 180, 'car');
    if (!k) { const a = ramp(t, 1.4, 3.2, 110, 250); return `<rect x="74" y="104" width="36" height="32" fill="${C.road}"/><rect x="250" y="104" width="36" height="32" fill="${C.road}"/>` + `<circle cx="${a}" cy="120" r="10" fill="none" stroke="${C.line}" stroke-width="2"/>` + T + tag(180, 84, '紫の矢印に道をつなぐ', 'line', 'middle'); }
    if (k === 1) return truck(60, 120, false) + T + `<rect x="92" y="150" width="176" height="44" fill="${C.well}" stroke="${C.line}"/>` + txt(102, 168, '路線', C.line) + (t > 1.2 ? tag(106, 188, 'A') : '') + (t > 2 ? txt(140, 188, '→') + tag(160, 188, 'B') : '') + (t > 3 ? tag(190, 188, 'この路線', 'good') : '') + tag(180, 84, '回る順に並べる', 'line', 'middle');
    const u = (t % 8), f = u < 4, x = f ? 50 + 260 * ramp(u, .8, 3.6, 0, 1) : 310 - 260 * ramp(u, 4.8, 7.6, 0, 1);
    return T + truck(x, 120, u > .5 && u < 4.4, u < 4.4 ? 1 : -1) + tag(180, 84, '自動で回る', 'good', 'middle') + txt(47, 52, '積む', C.dim, 'middle') + txt(313, 52, '降ろす', C.dim, 'middle');
  }, 4);
}

/* ---------- 困ったとき ---------- */
const still1 = (view, lamp, over, o) => () => { const l = line1({ b: { spawn: false }, m: { forced: lamp }, ...o }); return sc(view, l.parts, over); };
const LAMPS = ['green:緑:動いている:run', 'orange:橙:待っている:wait', 'red:赤:止まっている:stop'];
const STUCK = {
  root: { crumb: 'ランプの色', ask: '設備のランプは何色ですか？', text: 'ランプは、設備の正面から見て右の角に立っています。', a: LAMPS, make: still1('ランプを見る', 'none', () => dash(232, 50, 18, 20) + tag(256, 46, 'ここがランプ', 'line')) },
  green: { crumb: '緑', text: '動いています。遅いと感じたら、ベルトが運ぶ量と、設備の画面に出る「毎分」を比べます。', link: 'fast', make: () => fast(0) },
  orange: { crumb: '橙', ask: '設備の画面で、レシピは選んでありますか？', text: '橙は待っている印です。発電機の橙は、使う電気が無いだけなので、そのままでかまいません。', a: ['oRec:選んでいない', 'oMat:選んである'], make: still1('待っている', 'wait', () => tag(203, 168, '待っている', 'warn', 'middle')) },
  oRec: { crumb: 'レシピなし', text: '設備の画面を開いて、作る物を選びます。選ぶまでは、材料が届いても動きません。', make: still1('レシピを選ぶ', 'wait', (t) => `<rect x="118" y="146" width="170" height="52" fill="${C.well}" stroke="${C.line}"/>` + txt(128, 164, '作る物', C.line) + tag(132, 188, '鉄板', t > 2 ? 'good' : 'dim') + tag(196, 188, '鉄のロッド')) },
  oMat: { crumb: 'レシピあり', ask: '入口の前まで、材料が届いていますか？', text: '足りない材料は、設備の画面で分かります。', a: ['oNo:届いていない', 'oYes:届いている'], make: still1('入口の前を見る', 'wait', () => dash(118, 92, 40, 26) + tag(138, 150, 'ここまで来ているか', 'line', 'middle')) },
  oNo: { crumb: '届いていない', text: 'ベルトを入口から逆にたどります。見る所は、向きが逆、途中の切れ目、横から当てたベルト、高さのずれの4つです。', link: 'side', make: () => { const b = new Belt(P(0, 105, 80, 105), { to: false }), c = new Belt(P(106, 105, 156, 105), { spawn: false }); return sc('途中の切れ目', [G, b, c, new Mach(160, 72, 86, 66, '製作機', { forced: 'wait' })], () => dash(88, 91, 11, 28, C.warn) + tag(93, 146, '切れ目', 'warn', 'middle')); } },
  oYes: { crumb: '届いている', text: '入口の前で止まっているなら、高さがずれているか、レシピに使わない品物が先頭に来ています。', link: 'height', make: () => sc('入口の前で止まる', line1({ b: { to: false }, m: { forced: 'wait' } }).parts, () => mark(146, 135, 'warn') + tag(146, 165, '入口の前で止まる', 'warn', 'middle')) },
  red: { crumb: '赤', ask: 'どれに当てはまりますか？', text: '赤は止まっている印です。', a: ['rWire:設備の画面に「電線につながっていません」と出ている', 'rTrip:画面の上に「電力不足で停止中」と出ている', 'rGen:赤いのは発電機', 'rOut:どれでもない'], make: still1('止まっている', 'stop', () => tag(203, 168, '止まっている', 'warn', 'middle')) },
  rWire: { crumb: '電線', text: '近くに電柱を立て、電柱から設備の接続口へ電線を引きます。', link: 'power', make: () => power(2) },
  rTrip: { crumb: '電力不足', text: '電力網ごと止まっています。発電を増やすか、使う量を減らしてから「再開する」を押します。', link: 'trip', make: () => trip(2) },
  rGen: { crumb: '発電機', text: '燃料が切れています。燃料を入れるか、ベルトやパイプで届け続けます。石炭発電機は水も要ります。', make: () => sc('燃料が無い', [G, new Belt(P(0, 105, 138, 105), { spawn: false }), new Mach(140, 72, 96, 66, '発電機', { forced: 'stop' })], () => dash(96, 92, 40, 26, C.warn) + tag(116, 150, '燃料が来ていない', 'warn', 'middle')) },
  rOut: { crumb: '出口', text: '出口が満杯です。設備の画面に、満杯の品名が出ます。行き先を作るか、取り出します。', link: 'twoout', make: () => twoOut(1) },
};
// 乗り物の図。k: 何が原因か
function ride(car, k) {
  return sc('真上から見た図', [G, raw('ground', () => (car ? (k === 'way' ? road(120, 0, 180) + road(120, 226, 360) : road(120)) : k === 'way' ? rail(120, 0, 180) + rail(120, 226, 360) : rail(120)) + sta(262, 56, 84, 42, car ? 'ターミナル' : '駅'))], () => {
    const x = k === 'jam' ? 320 : 130, v = car ? truck(x, 120) : train(x, 120, C.prim);
    return v + ({ fuel: () => `<rect x="60" y="72" width="80" height="12" fill="${C.well}" stroke="${C.warn}"/><rect x="62" y="74" width="5" height="8" fill="${C.warn}"/>` + tag(100, 62, car ? '燃料' : '燃料か電気', 'warn', 'middle'), line: () => `<rect x="52" y="52" width="150" height="40" fill="${C.well}" stroke="${C.warn}"/>` + txt(62, 76, '路線：まだありません', C.warn), way: () => dash(184, 102, 38, 36, C.warn) + tag(203, 166, 'つながっていない', 'warn', 'middle'), sig: () => sig(190, 104, false) + tag(190, 60, 'この先に列車がいる', 'warn', 'middle'), jam: () => cont(304, 46) + tag(250, 172, '置き場に先のコンテナがある', 'warn', 'middle'), turn: () => `<path d="M170 150q34 24 0 36M176 180l-8 7l10 5" fill="none" stroke="${C.warn}" stroke-width="3"/>` + tag(196, 176, '前へは行けない', 'warn'), ask: () => '' }[k])();
  }, 1);
}
const RIDE = {
  root: { crumb: '乗り物', ask: '動かないのは、どちらですか？', text: '自動運転の列車やトラックが、途中で止まったときの見方です。', a: ['t:列車', 'c:トラック'], make: () => ride(false, 'ask') },
  t: { crumb: '列車', ask: '列車の画面に、どんな文が出ていますか？', text: '', a: ['tFuel:燃料がない、電気が届いていない', 'tLine:路線に駅がない、路線が選ばれていない', 'tWay:線路がつながっていません', 'tSig:信号待ち', 'tTurn:折り返しが要ります', 'tJam:詰まり'], make: () => ride(false, 'ask') },
  tFuel: { crumb: '燃料と電気', text: '蒸気機関車は石炭、ディーゼル軌道車は液体燃料を、駅の燃料口か列車の画面から入れます。電気軌道車は、電化線路と、電力網につないだ駅が要ります。', make: () => ride(false, 'fuel') },
  tLine: { crumb: '路線', text: '駅の「路線図」で、停まる駅を順番に足します。そのあと、列車の画面でその路線を選びます。', make: () => ride(false, 'line') },
  tWay: { crumb: '線路', text: '次の駅までの線路を見ます。途中の切れ目や、駅の両端とのつながりを直します。', make: () => ride(false, 'way') },
  tSig: { crumb: '信号待ち', text: '先の区間にいる列車が出るまで待っています。その列車が止まったままなら、先にそちらを直します。', link: 'signal', make: () => ride(false, 'sig') },
  tTurn: { crumb: '折り返し', text: '路線のその駅の下に「スイッチバック」を足します。折り返すには、列車の両端に動力車が要ります。', make: () => ride(false, 'turn') },
  tJam: { crumb: '詰まり', text: '受け取る側にコンテナが残っていて、渡せません。先にあるコンテナを空けると動き出します。', link: 'station', make: () => ride(false, 'jam') },
  c: { crumb: 'トラック', ask: 'トラックの画面に、どんな文が出ていますか？', text: '', a: ['cFuel:燃料切れで止まっています', 'cLine:路線にターミナルがない、路線が選ばれていない', 'cWay:道がつながっていません', 'cJam:詰まり'], make: () => ride(true, 'ask') },
  cFuel: { crumb: '燃料', text: 'トラックの画面か、ターミナルの燃料置き場に燃料を入れます。燃料置き場に入れておくと、止まるたびに自動で給油します。', make: () => ride(true, 'fuel') },
  cLine: { crumb: '路線', text: 'ターミナルの「路線」で、回るターミナルを順番に足します。そのあと、トラックの画面でその路線を選びます。', link: 'truck', make: () => ride(true, 'line') },
  cWay: { crumb: '道', text: '次のターミナルまで、トラック用の道がつながっているかを見ます。塗装の車線は見た目だけで、道にはなりません。', make: () => ride(true, 'way') },
  cJam: { crumb: '詰まり', text: '受け取る側にコンテナが残っていて、渡せません。先にあるコンテナを空けると動き出します。', link: 'station', make: () => ride(true, 'jam') },
};

/* ---------- 20個の一覧: [id, 題名, 印が出るとき, 手順 or 木] ---------- */
const s3 = (fn, ...t) => t.map((text, i) => ({ text, make: () => fn(i) }));
export const GROUPS = [
  ['運ぶ', [
    ['height', '高さをそろえる', '高さのずれの通知が初めて出た', [
      { text: '真上から見ると、ベルトは製作機の入口まで届いて見えます。でも、品物は先で止まっています。', make: hBad(true, () => tag(257, 168, '待っている', 'warn', 'middle')) },
      { text: '横から見ると、ベルトは1段高い所にあります。口の高さがずれています。', make: hBad(false, () => `<path d="M203 118V152" stroke="${C.warn}" stroke-width="2" stroke-dasharray="4 3"/>` + tag(150, 92, '1段ずれている', 'warn', 'middle')) },
      { text: '1〜3段のずれは、置いたときの通知と、設備の画面で知らせます。', make: hBad(false, () => `<rect x="14" y="34" width="332" height="26" fill="#2a1a16" stroke="${C.warn}"/>` + txt(180, 51, '搬入口の前のベルトが1段高く、つながっていません', C.warn, 'middle')) },
      { text: 'コンベアリフトで1段下ろすと、口の高さがそろい、品物が入ります。', make: hFix },
      { text: '同じ段に置き直しても動きます。', make: () => { const l = line1(); return sc('真上から見た図', l.parts, () => tag(203, 168, '同じ段に置いた', 'good', 'middle')); } }]],
    ['belt', '設備どうしはベルトでつなぐ', '設備の出口と入口を直接くっつけた', [
      { text: '設備を隣に並べても、品物は渡りません。前の設備は出口がいっぱいになって止まります。', make: () => sc('真上から見た図', pair(0), () => mark(170, 150, 'no') + tag(186, 156, '直接は渡らない', 'warn')) },
      { text: '間を空けて置きます。', make: () => sc('真上から見た図', pair(1), () => dash(164, 92, 52, 26) + tag(190, 160, '1マス以上空ける', 'line', 'middle')) },
      { text: '橙の搬出口から、青緑の搬入口へベルトを引くと流れます。', make: () => sc('真上から見た図', pair(2), () => tag(128, 168, '搬出口は橙', 'dim', 'middle') + tag(252, 168, '搬入口は青緑', 'dim', 'middle')) }]],
    ['side', 'ベルトは横から合流できない', 'ベルトを別のベルトの横に当てた', [
      { text: '流れているベルトの横にベルトを当てても、品物は入らず、端で止まります。', make: () => side() },
      { text: '合わせたい所に合流機を置くと、両方が1本にまとまります。', make: () => side('merge') },
      { text: '後ろに何もない角だけは、横から入って曲がります。', make: () => side('corner') }]],
    ['split', '分岐機と合流機の使い分け', '分岐機か合流機を初めて置いた', s3(split, '分岐機は、後ろから受け取り、左・正面・右へ均等に分けます。', '合流機は、後ろ・左・右から順番に取り込み、正面へ送ります。', '分岐機で分けて設備を並べ、合流機でまとめると、作る量を増やせます。')],
    ['fast', '運ぶ量を比べて、速いベルトに替える', 'ベルト Mk.2 が解放された', s3(fast, '設備の画面に出る「毎分」と、ベルトが運ぶ量を比べます。Mk.1 は毎分60個です。', '足りないときは、速いベルトで上からなぞります。向きはそのままで置き換わります。', 'Mk.2 は毎分120個です。材料が足りて、設備が休まず動きます。')],
    ['sort', '混ざったベルトを仕分ける', 'スマート分配器を初めて置いた', s3(sortS, '使わない品物が先頭に来ると、そこで止まり、後ろも詰まります。', 'スマート分配器で、出口ごとに通す品物を選びます。', '「それ以外」の出口を1つ作ると、選んでいない品物が来ても詰まりません。')]]],
  ['電気', [
    ['power', '電柱と電線のつなぎ方', '電気の要る設備を初めて置いた', s3(power, '設備どうしは、電線で直接つなげません。', '間に電柱を立て、発電機から電柱へ1本つなぎます。', '電柱から設備へ、もう1本つなぐと電気が届きます。')],
    ['trip', '電力が落ちたときの再開', '電力網が初めて止まった', s3(trip, '使う量が発電を超えると、つながった設備が全部止まります。', '発電を増やすか、使う量を減らします。増やしただけでは、まだ動きません。', '足りてから「再開する」を押すと動きます。足りないと、あと何MW要るかが出ます。')],
    ['battery', '余った電力を貯める', '蓄電所を初めて置いた', s3(batt, '発電が余っている間、蓄電所に電気が貯まります。', '足りなくなると、貯めた電気で補います。', '発電が足りないままだと、いずれ空になって止まります。')]]],
  ['液体と気体', [
    ['pipe', 'パイプは引いた道筋だけつながる', 'パイプを初めて敷いた', s3(pipes, '隣に並べただけのパイプは、つながりません。', '分けたい所に十字分岐を置くと、そこから分かれます。', '延ばすときは、パイプの端か、設備の液体口から引きます。')],
    ['pump', '高い所へはポンプで送る', '高くて液体が届かない所ができた', s3(lift, '液体は、決まった高さまでしか上がりません。', 'パイプの途中にポンプを重ねて置くと、高い所まで届きます。', 'ポンプには電気が要ります。電気が止まると、また届かなくなります。')],
    ['mix', '1本のパイプに2種類は流せない', '2種類目の液体か気体を初めて扱った', s3(mix, '違う液体が入ったパイプどうしをつなぐと、混ざりません。', '多い方だけが残り、少ない方は消えます。', '液体と気体は、種類ごとにパイプを分けます。')],
    ['twoout', '出口が2つある設備は、片方が詰まると止まる', '出口が2つあるレシピを初めて選んだ', s3(twoOut, '精製機などは、2つの物を同時に作ることがあります。', '片方の出口が満杯になると、もう片方も止まります。', '両方に行き先を作ります。使う設備へつなぐと、詰まりません。')]]],
  ['畑', [
    ['water', '水やりで育つ速さが変わる', '種を初めて植えた', s3(water, '水が無くても育ちますが、2倍の時間がかかります。', '水源を置くと、周り4マスまでの畑に水が届きます。', '作物が育つ間に水は減ります。空になったら、水パックを入れます。')],
    ['sprinkler', 'スプリンクラーと給水ホース', 'スプリンクラーを初めて置いた', s3(sprink, '水の入った給水口か水源と、スプリンクラーを給水ホースで結びます。', 'Mk.1 は、上下左右の畑4つに水をまきます。', 'Mk.2 は、斜めも入れて周りの畑8つに水をまきます。')]]],
  ['列車とトラック', [
    ['signal', '信号で列車の間を空ける', '2本目の列車を作った', s3(signal, '信号が無いと、列車どうしはすり抜けて進みます。', '線路の横に信号を置くと、そこで区間が分かれます。', '先の区間に列車がいる間、後ろの列車は手前で待ちます。')],
    ['station', '貨物駅とコンテナターミナルの違い', '貨物駅かコンテナターミナルを初めて置いた', s3(station, '貨物駅は、コンテナの中身をベルトやパイプで出し入れします。', 'コンテナターミナルは、コンテナごと列車とトラックの間で載せ替えます。', '中身を使う所には貨物駅、箱のまま運び続ける所にはコンテナターミナルを置きます。')],
    ['truck', 'トラックを自動で走らせる', 'トラックターミナルを初めて置いた', s3(trucks, 'ターミナルどうしを、トラック用の道でつなぎます。', '路線に回るターミナルを並べ、トラックの画面でその路線を選びます。', '積む所と降ろす所を、自動で回ります。燃料が無いと走りません。')]]],
  ['困ったとき', [
    ['stuck', '設備が動かない', '設備が材料待ちか停止のまま、画面を初めて開いた', STUCK],
    ['ride', '列車やトラックが動かない', '自動運転の列車かトラックが初めて止まった', RIDE]]],
];
export const HOWTOS = Object.fromEntries(GROUPS.flatMap(([, l]) => l).map(([id, title, trig, d]) => [id, { id, title, trig, steps: Array.isArray(d) ? d : null, tree: Array.isArray(d) ? null : d }]));
