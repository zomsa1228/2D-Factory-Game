/**
 * buildGrid.js
 * 建築用グリッド（立方体1ブロック = 1セル）の占有管理（仕様3-1・3-2）。
 *
 * 座標の決まり（プロトタイプでの仮規格。仕様27「寸法・原点・ピボット規格」は未確定）:
 * - X = 東方向、Z = 北方向、Y = 上方向。1ブロック = 1.0 ワールド単位。
 * - セル (x, z) はワールド座標 x〜x+1, z〜z+1 の範囲を表す。中心は (x+0.5, z+0.5)。
 * - 設備の位置は「占有範囲の最小角セル（南西角）」で表す。
 * - 回転は 0〜3（90度単位、時計回り）。奇数回転では幅と奥行きが入れ替わる。
 *
 * ここでは地面（y=0）の状態（鉱床・木・岩・地面に置いた設備）を2次元で管理する。
 * 高さ方向を含む設備どうしの占有は world/space3d.js（3次元）で管理する。
 */

/** 占有の種類 */
export const CellType = {
  BUILDING: 'building', // 設備（完全占有・重複不可）
  NODE: 'node', // 資源鉱床（採掘機のみ設置可、歩行可）
  OBSTACLE: 'obstacle', // 木・岩など（設置不可、歩行不可）
  TRANSPORT: 'transport', // 地面に置いたベルト・パイプ・分岐機など（設置不可、上を歩ける）
};

/** 回転を考慮した占有サイズ */
export function rotatedSize(size, rotation) {
  const isSideways = rotation % 2 === 1;
  return {
    width: isSideways ? size.depth : size.width,
    depth: isSideways ? size.width : size.depth,
  };
}

/** 占有するセル一覧を返す */
export function footprintCells(originX, originZ, size, rotation) {
  const { width, depth } = rotatedSize(size, rotation);
  const cells = [];
  for (let dx = 0; dx < width; dx += 1) {
    for (let dz = 0; dz < depth; dz += 1) {
      cells.push({ x: originX + dx, z: originZ + dz });
    }
  }
  return cells;
}

/** 占有範囲の中心のワールド座標（モデルの配置位置） */
export function footprintCenter(originX, originZ, size, rotation) {
  const { width, depth } = rotatedSize(size, rotation);
  return { x: originX + width / 2, z: originZ + depth / 2 };
}

export class BuildGrid {
  constructor(sizeX, sizeZ) {
    this.sizeX = sizeX;
    this.sizeZ = sizeZ;
    /** 無限ワールド（大きさ Infinity）。どこでもワールドの中（負の座標も） */
    this.endless = !Number.isFinite(sizeX) || !Number.isFinite(sizeZ);
    /** "x,z" -> { type, refId }（プレイヤーが置いた物。小さいワールドでは生成時の木・岩・鉱床もここ） */
    this.cells = new Map();
    /**
     * 巨大ワールド（chunkWorld.js）では、地面に最初からある物（外周・湖・鉱床・木・岩）をチャンクから引く。
     * (x, z) => { type, refId } | null。cells に値があればそちらが優先
     */
    this.staticSource = null;
    /** 洞窟の床の占有（2.57.0）。上の地面とは別に持ち、cave が true の間は get・set・clear がこちらを見る（factory.inLayer） */
    this.caveCells = new Map();
    this.caveSource = null;
    this.cave = false;
  }

  static key(x, z) {
    return `${x},${z}`;
  }

  isInside(x, z) {
    if (this.endless) return true;
    return x >= 0 && z >= 0 && x < this.sizeX && z < this.sizeZ;
  }

  get(x, z) {
    const cell = (this.cave ? this.caveCells : this.cells).get(BuildGrid.key(x, z));
    if (cell) return cell;
    const source = this.cave ? this.caveSource : this.staticSource;
    return source ? source(x, z) : null;
  }

  set(x, z, type, refId) {
    (this.cave ? this.caveCells : this.cells).set(BuildGrid.key(x, z), { type, refId });
  }

  clear(x, z) {
    (this.cave ? this.caveCells : this.cells).delete(BuildGrid.key(x, z));
  }

  /** 全セルが空いているか */
  areCellsFree(cells) {
    return cells.every((cell) => this.isInside(cell.x, cell.z) && !this.get(cell.x, cell.z));
  }

  /** プレイヤーが通れないセルか（設備・障害物・ワールド外） */
  isBlockedForWalking(x, z) {
    if (!this.isInside(x, z)) return true;
    const cell = this.get(x, z);
    return cell !== null && cell.type !== CellType.NODE && cell.type !== CellType.TRANSPORT;
  }
}
