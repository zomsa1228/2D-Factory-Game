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
export const sideCells = (segment) => (segment.axis === 'h' ? [[segment.x, segment.z - 1], [segment.x, segment.z]] : [[segment.x - 1, segment.z], [segment.x, segment.z]]);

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
      if (factory.cave) {
        // 岩の壁ぎわにも立てられるよう、両側のうち洞窟のマスだけを見る
        const cells = sideCells(segment).filter(([cx, cz]) => factory.caveCell(cx, cz)).flatMap(([cx, cz]) => [level, level + Math.ceil(height) - 1].map((cy) => ({ x: cx, y: cy, z: cz })));
        const reason = factory.caveProblem(def, cells);
        if (reason) return { ok: false, reason };
      }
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

/** 屋根の板の厚み（上に人が乗れる） */
export const ROOF_THICKNESS = 0.14;

/**
 * 屋根（2.48.0、#762）: 壁の上に渡す薄い板。y は板の下の面の高さ（高さ2の壁なら、床 + 2）。
 * 壁と同じくマスを占有しないので、下にも設備を置ける。人は下を歩け、上にも乗れる。
 */
export class RoofSystem {
  constructor(factory) {
    this.factory = factory;
    /** マス "x,z" → [{ id, y }] */
    this.cells = new Map();
  }

  /** 屋根1枚が覆うマス */
  static tileCells(def, building) {
    const tile = def.tile ?? 1;
    const cells = [];
    for (let dx = 0; dx < tile; dx += 1) for (let dz = 0; dz < tile; dz += 1) cells.push({ x: building.x + dx, z: building.z + dz });
    return cells;
  }

  at(x, z) {
    return this.cells.get(`${x},${z}`) ?? [];
  }

  add(def, building) {
    for (const { x, z } of RoofSystem.tileCells(def, building)) {
      const key = `${x},${z}`;
      this.cells.set(key, [...(this.cells.get(key) ?? []), { id: building.id, y: building.y ?? 0 }]);
    }
  }

  remove(def, building) {
    for (const { x, z } of RoofSystem.tileCells(def, building)) {
      const key = `${x},${z}`;
      const list = (this.cells.get(key) ?? []).filter((entry) => entry.id !== building.id);
      if (list.length) this.cells.set(key, list);
      else this.cells.delete(key);
    }
  }

  /** マス (x, z) の高さ a〜b に屋根の板があるか */
  inSpan(x, z, a, b) {
    return this.at(x, z).some((entry) => entry.y < b && entry.y + ROOF_THICKNESS > a);
  }

  /** マス (x, z) の、高さ y より上に屋根があるか */
  covers(x, z, y) {
    return this.at(x, z).some((entry) => entry.y >= y);
  }

  /** 縦に続く設備のマスを、屋根の板が横切るか */
  cutsThrough(cells) {
    if (!this.cells.size) return false;
    const own = new Set(cells.map((cell) => `${cell.x},${cell.y},${cell.z}`));
    return cells.some((cell) => own.has(`${cell.x},${cell.y - 1},${cell.z}`) && this.at(cell.x, cell.z).some((entry) => entry.y === cell.y));
  }

  /**
   * 屋根をのせる高さ: まわりの壁のいちばん上。壁が無ければ、隣の屋根と同じ高さ。どちらも無ければ null。
   * 低い壁（柵のような物）の上にはのせない
   */
  restingLevel(cells) {
    const { walls } = this.factory;
    const wallTops = [];
    const roofs = [];
    for (const { x, z } of cells) {
      for (const key of [`h:${x}:${z}`, `h:${x}:${z + 1}`, `v:${x}:${z}`, `v:${x + 1}:${z}`]) {
        for (const wall of walls.edges.get(key) ?? []) if (!wall.low) wallTops.push(Math.ceil(wall.y1));
      }
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) for (const roof of this.at(x + dx, z + dz)) roofs.push(roof.y);
    }
    const list = wallTops.length ? wallTops : roofs;
    return list.length ? Math.max(...list) : null;
  }

  checkPlacement(def, x, z, { ignoreCost = false, y = null } = {}) {
    const factory = this.factory;
    const cells = RoofSystem.tileCells(def, { x, z });
    const level = y ?? this.defaultLevel(cells);
    const top = factory.buildConfig.blockTop ?? 64;
    if (level > top) return { ok: false, reason: `高さ${top}より上には置けません` };
    for (const cell of cells) {
      if (!factory.grid.isInside(cell.x, cell.z)) return { ok: false, reason: 'ワールドの外です' };
      if (factory.cave) {
        const reason = factory.caveProblem(def, [{ ...cell, y: level }]);
        if (reason) return { ok: false, reason };
      }
      if (level <= factory.terrainTop(cell.x, cell.z)) return { ok: false, reason: '地面と重なっています。高さを上げてください' };
      if (this.at(cell.x, cell.z).some((entry) => entry.y === level)) return { ok: false, reason: 'すでに屋根があります' };
      // 上下のマスを同じ設備が占めていれば、板がその設備を横切る
      const id = factory.space.get(cell.x, level, cell.z);
      if (id && factory.space.get(cell.x, level - 1, cell.z) === id) return { ok: false, reason: '背の高い設備と重なっています。高さを上げてください' };
    }
    if (!ignoreCost && !factory.creative && !factory.materials.hasAll(def.cost ?? [])) return { ok: false, reason: '素材が足りません' };
    return { ok: true, cells: [], y: level };
  }

  /** 高さを指定しないときの高さ。壁も隣の屋根も無ければ、床から壁1枚分（高さ2）の所 */
  defaultLevel(cells) {
    return this.restingLevel(cells) ?? Math.max(...cells.map((cell) => this.factory.groundTop(cell.x, cell.z))) + 2;
  }
}
