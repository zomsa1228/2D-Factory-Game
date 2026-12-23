/**
 * walls.js
 * 壁（2026-12-05）: グリッドの縁（マスの境目）にだけ付く建材。マスを占有しないので、壁のあるマスにも設備を置ける。
 *
 * - 置き方: rotation が偶数なら「横の線」 z = building.z に沿って x 方向へ span マス、奇数なら「縦の線」 x = building.x に沿って z 方向へ span マス。
 * - 1マス分の縁を「区間」と呼び、キー h:x:z（横の線、x〜x+1） / v:x:z（縦の線、z〜z+1）で高さの範囲 [y0, y1) を持つ。
 * - 人（背の高い壁だけ）・家畜・水・落とし物が縁をまたぐのを止める。低い壁（高さ0.5）は人は乗り越えられる。
 * - 扉（def.gate、1.0.0 段階7c）は開いている間だけ通れる。
 */
export function wallAxis(building) {
  return (building.rotation ?? 0) % 2 === 0 ? 'h' : 'v';
}

/** 壁が占める縁の区間 */
export function wallSegments(def, building) {
  const span = def.span ?? 1;
  const axis = wallAxis(building);
  const list = [];
  for (let i = 0; i < span; i += 1) {
    list.push(axis === 'h' ? { axis, x: building.x + i, z: building.z } : { axis, x: building.x, z: building.z + i });
  }
  return list;
}

/** 描画・プレビュー用の箱（中心と大きさ） */
export function wallBox(def, building) {
  const span = def.span ?? 1;
  const height = def.wallHeight ?? def.size?.height ?? 2;
  const thickness = def.thickness ?? 0.16;
  const y = building.y ?? 0;
  if (wallAxis(building) === 'h') return { cx: building.x + span / 2, cz: building.z, sx: span, sz: thickness, y, height, axis: 'h' };
  return { cx: building.x, cz: building.z + span / 2, sx: thickness, sz: span, y, height, axis: 'v' };
}

/** 縁の区間の両側のマス */
const sideCells = (segment) => (segment.axis === 'h' ? [[segment.x, segment.z - 1], [segment.x, segment.z]] : [[segment.x - 1, segment.z], [segment.x, segment.z]]);

const keyOf = (segment) => `${segment.axis}:${segment.x}:${segment.z}`;

/** 隣り合う2マスの間の縁の区間キー（隣でなければ null） */
export function edgeKeyBetween(ax, az, bx, bz) {
  if (bz === az && bx === ax + 1) return `v:${bx}:${az}`;
  if (bz === az && bx === ax - 1) return `v:${ax}:${az}`;
  if (bx === ax && bz === az + 1) return `h:${ax}:${bz}`;
  if (bx === ax && bz === az - 1) return `h:${ax}:${az}`;
  return null;
}

export class WallSystem {
  constructor(factory) {
    this.factory = factory;
    /** 区間キー → [{ id, y0, y1, low }] */
    this.edges = new Map();
  }

  get data() {
    return this.factory.data;
  }

  clear() {
    this.edges.clear();
  }

  add(def, building) {
    const height = def.wallHeight ?? 2;
    const y0 = building.y ?? 0;
    for (const segment of wallSegments(def, building)) {
      const key = keyOf(segment);
      const list = this.edges.get(key) ?? [];
      list.push({ id: building.id, y0, y1: y0 + height, low: height < 1, door: def.gate ? building : null });
      this.edges.set(key, list);
    }
  }

  remove(def, building) {
    for (const segment of wallSegments(def, building)) {
      const key = keyOf(segment);
      const list = (this.edges.get(key) ?? []).filter((entry) => entry.id !== building.id);
      if (list.length) this.edges.set(key, list);
      else this.edges.delete(key);
    }
  }

  /** 区間に、高さ a〜b と重なる壁があるか（low: 低い壁も数えるか。開いた扉は数えない。closedDoors: 扉は開いていても壁として数える） */
  segmentBlocks(key, a, b, { low = true, closedDoors = false } = {}) {
    const list = this.edges.get(key);
    if (!list) return false;
    return list.some((entry) => (low || !entry.low) && !(entry.door?.open && !closedDoors) && entry.y1 > a + 1e-6 && entry.y0 < b - 1e-6);
  }

  /**
   * 地面の点の近くの縁にある壁を探す（撤去・調べる用。壁はマスを占有しないので、マスからは見つからない。2026-12-17 Issue #34）。
   * 点を含むマスの4辺のうち、maxDistance 以内でいちばん近い辺の壁を返す。同じ辺に積んだ壁は、高さ level を含む物、無ければいちばん上の物（撤去は上から）。
   * @returns {string|null} 壁の設備ID
   */
  wallNear(px, pz, { maxDistance = 0.5, level = null } = {}) {
    const cx = Math.floor(px);
    const cz = Math.floor(pz);
    const sides = [
      { key: `h:${cx}:${cz}`, distance: pz - cz },
      { key: `h:${cx}:${cz + 1}`, distance: cz + 1 - pz },
      { key: `v:${cx}:${cz}`, distance: px - cx },
      { key: `v:${cx + 1}:${cz}`, distance: cx + 1 - px },
    ].sort((a, b) => a.distance - b.distance);
    for (const side of sides) {
      if (side.distance > maxDistance + 1e-6) break;
      const list = this.edges.get(side.key);
      if (!list?.length) continue;
      const atLevel = level === null ? null : list.find((entry) => entry.y0 <= level + 1e-6 && entry.y1 > level + 1e-6);
      const top = list.reduce((best, entry) => (!best || entry.y1 > best.y1 ? entry : best), null);
      return (atLevel ?? top).id;
    }
    return null;
  }

  /** 設備のセルの並びの中を壁が通っているか（隣り合う2マスの境目に壁がある） */
  cutsThrough(cells) {
    if (!this.edges.size || cells.length < 2) return false;
    const own = new Set(cells.map((cell) => `${cell.x},${cell.y},${cell.z}`));
    return cells.some((cell) => [[1, 0], [0, 1]].some(([dx, dz]) => own.has(`${cell.x + dx},${cell.y},${cell.z + dz}`)
      && this.segmentBlocks(edgeKeyBetween(cell.x, cell.z, cell.x + dx, cell.z + dz), cell.y, cell.y + 1, { closedDoors: true })));
  }

  /** 隣のマスへ水・落とし物・家畜が移れないか（高さ y の床の上） */
  blocksFlow(ax, az, bx, bz, y) {
    const key = edgeKeyBetween(ax, az, bx, bz);
    return key ? this.segmentBlocks(key, y, y + 0.4) : false;
  }

  /** 人が縁をまたげないか: 縦の線 x = line（axis 'v'）または横の線 z = line（axis 'h'）、体の範囲 from〜to */
  blocksWalker(axis, line, from, to, feet, step, height) {
    for (let c = Math.floor(from); c <= Math.floor(to - 1e-6); c += 1) {
      const key = axis === 'v' ? `v:${line}:${c}` : `h:${c}:${line}`;
      const list = this.edges.get(key);
      if (!list) continue;
      // 足を上げて越えられる高さ（step）より上まである壁だけが体を止める
      if (list.some((entry) => !entry.door?.open && entry.y1 > feet + step + 0.05 && entry.y0 < feet + height)) return true;
    }
    return false;
  }

  /** 置く高さ: 両側のマスの床の高い方。同じ縁にすでに壁があればその上に積む */
  baseLevel(def, x, z, rotation) {
    const probe = { x, z, rotation };
    let y = -Infinity;
    for (const segment of wallSegments(def, probe)) {
      for (const [cx, cz] of sideCells(segment)) y = Math.max(y, this.factory.groundTop(cx, cz));
    }
    if (!Number.isFinite(y)) y = 0;
    for (let guard = 0; guard < 64; guard += 1) {
      const stacked = wallSegments(def, probe).some((segment) => this.segmentBlocks(keyOf(segment), y, y + 0.01, { closedDoors: true }));
      if (!stacked) break;
      const top = Math.max(...wallSegments(def, probe).flatMap((segment) => (this.edges.get(keyOf(segment)) ?? []).filter((entry) => entry.y0 <= y + 1e-6 && entry.y1 > y).map((entry) => entry.y1)));
      y = top;
    }
    return y;
  }

  checkPlacement(def, x, z, rotation, { ignoreCost = false, y = null } = {}) {
    const factory = this.factory;
    const level = y ?? this.baseLevel(def, x, z, rotation);
    const height = def.wallHeight ?? 2;
    for (const segment of wallSegments(def, { x, z, rotation })) {
      if (!factory.grid.isInside(segment.x, segment.z)) return { ok: false, reason: 'ワールドの外です' };
      if (this.segmentBlocks(keyOf(segment), level, level + height, { closedDoors: true })) return { ok: false, reason: 'ほかの壁と重なっています' };
    }
    const floor = Math.max(...wallSegments(def, { x, z, rotation }).flatMap((segment) => sideCells(segment)).map(([cx, cz]) => factory.groundTop(cx, cz)));
    if (level - floor > factory.buildConfig.maxLevel) return { ok: false, reason: `地面から高さ${factory.buildConfig.maxLevel}より上には置けません` };
    if (!ignoreCost && !factory.creative && !factory.materials.hasAll(def.cost ?? [])) {
      const text = (def.cost ?? []).map((entry) => `${this.data.itemName(entry.item)}×${entry.amount}`).join('、');
      return { ok: false, reason: `素材が足りません（${text}）` };
    }
    return { ok: true, cells: [], y: level };
  }
}
