/**
 * geo.js — 体・衣装・小物を作る形状の道具（skills/anime-character/body.md・outfit.md の「断面ロフト」）。
 *
 * 球・円柱の寄せ集めは使わない。胴・腕・脚は「高さごとの断面（スーパー楕円）」を積み重ねたロフトで作り、
 * 衣装は同じ断面を厚み t だけふくらませた殻（shell）、ベルトは断面に沿う帯で作る。
 * 頂点ごとに 色（RGBA、A=影のなりやすさ）・材質の種類（0=服 1=肌 2=髪 3=金属）・輪郭線の太さ を持たせ、
 * 1つの部位（腕・脚など動く単位）をまとめて1メッシュにする。
 *
 * 座標: Y上、正面 = -Z、x+ はキャラの左手側。断面の角度 t は 0=正面、+π/2=キャラの左、π=後ろ。
 */
import { hex, buildMesh, computeOutlineNormals, monotoneSpline, lerp } from './meshUtils.js';

const V3 = () => BABYLON.Vector3;

/** スーパー楕円の断面上の点 [x, z]（w=半幅、f=前の深さ、b=後ろの深さ） */
export function sectionPoint(sec, t) {
  const s = Math.sin(t);
  const c = Math.cos(t);
  const n = sec.n ?? 2.2;
  const x = (sec.cx ?? 0) + sec.w * Math.sign(s) * Math.abs(s) ** (2 / n);
  const k = Math.abs(c) ** (2 / n);
  const z = (sec.cz ?? 0) + (c >= 0 ? -sec.f : sec.b) * k;
  return [x, z];
}

/** 断面の行の表 [{y, w, f, b, cx?, cz?, n?}] を、高さ y でなめらかに補間する関数にする */
export function sectionTable(rows) {
  const ys = rows.map((r) => r.y);
  const keys = ['w', 'f', 'b', 'cx', 'cz'];
  const fn = Object.fromEntries(keys.map((k) => [k, monotoneSpline(ys, rows.map((r) => r[k] ?? 0))]));
  return (y, inflate = 0) => ({ y, w: fn.w(y) + inflate, f: fn.f(y) + inflate, b: fn.b(y) + inflate, cx: fn.cx(y), cz: fn.cz(y), n: 2.2 });
}

export class Geo {
  constructor() {
    this.positions = [];
    this.colors = [];
    this.indices = [];
    this.kinds = [];
    this.ow = [];
    this.sway = [];
  }

  vertex(x, y, z, rgb, a = 0.5, kind = 0, ow = 1, sway = 0) {
    this.positions.push(x, y, z);
    this.colors.push(rgb[0], rgb[1], rgb[2], a);
    this.kinds.push(kind);
    this.ow.push(ow);
    this.sway.push(sway);
    return this.positions.length / 3 - 1;
  }

  /** 格子（rows × cols の頂点番号の表）に面を張る。wrap で列を輪にする。flip で表裏を逆に */
  grid(ids, wrap, flip = false) {
    for (let r = 0; r < ids.length - 1; r += 1) {
      const row = ids[r];
      const next = ids[r + 1];
      const cols = row.length;
      const cc = wrap ? cols : cols - 1;
      for (let c = 0; c < cc; c += 1) {
        const c2 = (c + 1) % cols;
        const a = row[c];
        const b = row[c2];
        const d = next[c];
        const e = next[c2];
        if (flip) this.indices.push(a, b, d, b, e, d);
        else this.indices.push(a, d, b, b, d, e);
      }
    }
  }

  /** 端をふさぐ（中心の1点と輪をつなぐ） */
  fan(center, ring, flip = false) {
    for (let c = 0; c < ring.length; c += 1) {
      const a = ring[c];
      const b = ring[(c + 1) % ring.length];
      if (flip) this.indices.push(center, b, a);
      else this.indices.push(center, a, b);
    }
  }

  /**
   * 縦のロフト（胴・腕・脚）。rows は上から下へ [{y, w, f, b, cx, cz, n, col, a, k, ow, tilt:[tx,tz]}]。
   * 同じ y の行を2つ続けると、そこで色がくっきり変わる（服の境目）。
   * opts: segs（周の分割）、capTop / capBottom（端をふさぐ）、disp(x,y,z,t) → [dx,dy,dz]（局所的なふくらみ）
   */
  loft(rows, opts = {}) {
    const segs = opts.segs ?? 16;
    const ids = [];
    for (const row of rows) {
      const rgb = hex(row.col ?? '#ffffff');
      const line = [];
      for (let j = 0; j < segs; j += 1) {
        const t = (j / segs) * Math.PI * 2;
        let [x, z] = sectionPoint(row, t);
        let y = row.y;
        if (row.tilt) y += row.tilt[0] * x + row.tilt[1] * z;
        if (opts.disp) {
          const d = opts.disp(x, y, z, t);
          x += d[0]; y += d[1]; z += d[2];
        }
        const a = typeof row.a === 'function' ? row.a(t) : row.a ?? 0.5;
        line.push(this.vertex(x, y, z, rgb, a, row.k ?? 0, row.ow ?? 1, row.sway ?? 0));
      }
      ids.push(line);
    }
    this.grid(ids, true, true);
    const capRow = (row, line, flip) => {
      const rgb = hex(row.col ?? '#ffffff');
      const center = this.vertex(row.cx ?? 0, row.y + (opts.capBulge ?? 0) * (flip ? 1 : -1), row.cz ?? 0, rgb, row.a ?? 0.5, row.k ?? 0, row.ow ?? 1);
      this.fan(center, line, flip);
    };
    if (opts.capTop) capRow(rows[0], ids[0], false);
    if (opts.capBottom) capRow(rows[rows.length - 1], ids[ids.length - 1], true);
    return ids;
  }

  /**
   * 厚みのある殻（ジャケット・襟・ひざ当て・ブーツの折り返しなど）。
   * rows は上から下へ断面の行。角度 a0→a1 の範囲だけを作る（前の開いた服）。全周なら a1 = a0 + 2π。
   * thick: 殻の厚み（外側の面から内側へ）。端（すそ・前の開き・上端）にも厚みの面ができる。
   */
  shell(rows, a0, a1, opts = {}) {
    const steps = opts.steps ?? 16;
    const thick = opts.thick ?? 0.006;
    const full = Math.abs(a1 - a0 - Math.PI * 2) < 1e-6;
    const n = full ? steps : steps + 1;
    const ring = (row, inset) => {
      const pts = [];
      for (let j = 0; j < n; j += 1) {
        const t = a0 + ((a1 - a0) * j) / steps;
        const sec = { ...row, w: row.w - inset, f: row.f - inset, b: row.b - inset };
        let [x, z] = sectionPoint(sec, t);
        let y = row.y;
        if (row.tilt) y += row.tilt[0] * x + row.tilt[1] * z;
        if (opts.disp) {
          const d = opts.disp(x, y, z, t);
          x += d[0]; y += d[1]; z += d[2];
        }
        pts.push([x, y, z]);
      }
      return pts;
    };
    // 断面の輪郭: 外側 a0→a1、（開いているなら）内側 a1→a0 で1周
    const ids = [];
    const push = (row, inset, lid) => {
      const rgb = hex(row.col ?? '#3b2723');
      const rgbIn = hex(row.colIn ?? row.col ?? '#3b2723').map((v) => v * 0.8);
      const outer = ring(row, inset - (lid ? thick / 2 : 0));
      const inner = ring(row, inset + (lid ? thick / 2 : thick));
      const line = outer.map(([x, y, z]) => this.vertex(x, y, z, rgb, row.a ?? 0.5, row.k ?? 0, row.ow ?? 1, row.sway ?? 0));
      if (full) {
        ids.push({ outer: line, inner: inner.map(([x, y, z]) => this.vertex(x, y, z, rgbIn, 0.25, row.k ?? 0, 0, row.sway ?? 0)) });
      } else {
        const back = inner.reverse().map(([x, y, z]) => this.vertex(x, y, z, rgbIn, 0.25, row.k ?? 0, 0, row.sway ?? 0));
        ids.push({ loop: [...line, ...back] });
      }
    };
    rows.forEach((row) => push(row, 0, false));
    if (full) {
      this.grid(ids.map((r) => r.outer), true, true);
      this.grid(ids.map((r) => r.inner), true, false);
      // 上端・下端の厚み（外と内をつなぐ）
      for (const r of [0, ids.length - 1]) this.grid(r === 0 ? [ids[r].inner, ids[r].outer] : [ids[r].outer, ids[r].inner], true, true);
    } else {
      const loops = ids.map((r) => r.loop);
      this.grid(loops, true, true);
      // 上端・下端をふさぐ（外側と内側の帯を縫う）
      for (const [r, flip] of [[0, false], [loops.length - 1, true]]) {
        const loop = loops[r];
        const half = loop.length / 2;
        const top = loop.slice(0, half);
        const bottom = loop.slice(half).reverse();
        this.grid([top, bottom], false, flip);
      }
    }
  }

  /** 体の表面に沿う帯（ベルト）。sec(y) → 断面、y の高さで全周（tilt で傾ける） */
  band(secFn, y, height, opts = {}) {
    const inflate = opts.inflate ?? 0.006;
    const tilt = opts.tilt ?? [0, 0];
    const col = opts.col ?? '#2a1b18';
    const mk = (yy, inf) => ({ ...secFn(yy, inf), y: yy, tilt, col, k: opts.k ?? 0, a: opts.a ?? 0.45 });
    this.shell([mk(y + height / 2, inflate), mk(y - height / 2, inflate)], opts.a0 ?? 0, opts.a1 ?? Math.PI * 2, { steps: opts.steps ?? 20, thick: opts.thick ?? 0.006 });
  }

  /** 箱（バックル・ポーチ・金具）。中心 (x,y,z)、ry/rx/rz で回す */
  box(col, w, h, d, x, y, z, opts = {}) {
    const rgb = hex(col);
    const k = opts.k ?? 0;
    const m = BABYLON.Matrix.RotationYawPitchRoll(opts.ry ?? 0, opts.rx ?? 0, opts.rz ?? 0);
    const V = V3();
    const faces = [
      [[1, 0, 0], [0, 1, 0], [0, 0, 1]], [[-1, 0, 0], [0, 1, 0], [0, 0, -1]],
      [[0, 1, 0], [0, 0, 1], [1, 0, 0]], [[0, -1, 0], [0, 0, -1], [1, 0, 0]],
      [[0, 0, 1], [1, 0, 0], [0, 1, 0]], [[0, 0, -1], [-1, 0, 0], [0, 1, 0]],
    ];
    const half = [w / 2, h / 2, d / 2];
    const scale = (v) => [v[0] * half[0], v[1] * half[1], v[2] * half[2]];
    for (const [nrm, u, v] of faces) {
      const c = scale(nrm);
      const uu = scale(u);
      const vv = scale(v);
      const corner = (su, sv) => {
        const p = V.TransformCoordinates(new V(c[0] + uu[0] * su + vv[0] * sv, c[1] + uu[1] * su + vv[1] * sv, c[2] + uu[2] * su + vv[2] * sv), m);
        return this.vertex(p.x + x, p.y + y, p.z + z, rgb, opts.a ?? 0.5, k, opts.ow ?? 1, opts.sway ?? 0);
      };
      const a = corner(-1, -1);
      const b = corner(1, -1);
      const cc = corner(1, 1);
      const d2 = corner(-1, 1);
      this.indices.push(a, cc, b, a, d2, cc);
    }
  }

  /** 点列に沿う管（ひも・持ち手・輪）。radius は数値か (s)=>半径 */
  tube(col, points, radius, opts = {}) {
    const sides = opts.sides ?? 6;
    const rgb = hex(col);
    const V = V3();
    const pts = points.map((p) => (p instanceof V ? p : new V(p[0], p[1], p[2])));
    const closed = opts.closed ?? false;
    const n = pts.length;
    const ids = [];
    let prevN = null;
    for (let i = 0; i < n; i += 1) {
      const s = i / (n - 1);
      const prev = pts[closed ? (i - 1 + n) % n : Math.max(0, i - 1)];
      const next = pts[closed ? (i + 1) % n : Math.min(n - 1, i + 1)];
      const T = next.subtract(prev).normalize();
      let N = prevN ? prevN.subtract(T.scale(V.Dot(prevN, T))) : V.Cross(T, Math.abs(T.y) < 0.9 ? V.Up() : V.Right());
      N.normalize();
      prevN = N;
      const B = V.Cross(T, N);
      const r = typeof radius === 'function' ? radius(s) : radius;
      const flat = opts.flat ?? 1; // 1 未満で平たい帯（N 方向をつぶす）
      const line = [];
      for (let k = 0; k < sides; k += 1) {
        const a = (k / sides) * Math.PI * 2 + (opts.rot ?? 0);
        const p = pts[i].add(N.scale(Math.cos(a) * r * flat)).add(B.scale(Math.sin(a) * r));
        line.push(this.vertex(p.x, p.y, p.z, rgb, opts.a ?? 0.5, opts.k ?? 0, opts.ow ?? 1, opts.sway ? opts.sway(s) : 0));
      }
      ids.push(line);
    }
    if (closed) ids.push(ids[0]);
    this.grid(ids, true, opts.flip ?? false);
    if (!closed && opts.caps !== false) {
      const c0 = pts[0];
      const c1 = pts[n - 1];
      this.fan(this.vertex(c0.x, c0.y, c0.z, rgb, opts.a ?? 0.5, opts.k ?? 0, opts.ow ?? 1), ids[0], !(opts.flip ?? false));
      this.fan(this.vertex(c1.x, c1.y, c1.z, rgb, opts.a ?? 0.5, opts.k ?? 0, opts.ow ?? 1, opts.sway ? opts.sway(1) : 0), ids[n - 1], opts.flip ?? false);
    }
  }

  /** 布（両面で描く1枚の面）。edges は縦の線（上→下の点列）を左から右へ並べたもの */
  cloth(cols, edges, opts = {}) {
    const ids = edges.map((edge, e) => edge.map(([x, y, z], i) => {
      const s = i / (edge.length - 1);
      const rgb = hex(Array.isArray(cols) ? cols[Math.min(cols.length - 1, Math.floor(s * cols.length))] : cols);
      return this.vertex(x, y, z, rgb, opts.a ?? 0.45, opts.k ?? 0, opts.ow ?? 0.8, opts.sway ? opts.sway(s, e / (edges.length - 1)) : 0);
    }));
    // 縦の線どうしを格子に（ids[e][i]）→ 行 i ごとに並べ替える
    const rows = ids[0].map((_, i) => ids.map((edge) => edge[i]));
    this.grid(rows, false, opts.flip ?? false);
  }

  get vertexCount() {
    return this.positions.length / 3;
  }

  /** メッシュにする（輪郭線用の法線も計算）。sway の重みは metadata に入れる */
  build(name, scene) {
    if (!this.indices.length) return null;
    const mesh = buildMesh(name, scene, { positions: this.positions, indices: this.indices, colors: this.colors, outlineWidth: this.ow, kinds: this.kinds });
    computeOutlineNormals(mesh);
    mesh.metadata = { ...(mesh.metadata ?? {}), sway: Float32Array.from(this.sway) };
    return mesh;
  }
}

export { lerp };
