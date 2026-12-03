/**
 * space3d.js
 * 立方体グリッドの3次元占有（仕様3-1・3-2「占有範囲を3D座標で管理」「完全占有・重複禁止」）。
 * 設備・ベルト・パイプなどは占有する (x, y, z) セルをすべてここに登録する。
 * 地面（y=0）の資源鉱床・木・岩は BuildGrid（2次元）で管理し、両方を見て設置可否を決める。
 */
import { cellKey3 } from './directions.js';

export class Space3D {
  constructor() {
    /** "x,y,z" -> 設備ID */
    this.cells = new Map();
  }

  get(x, y, z) {
    return this.cells.get(cellKey3(x, y, z)) ?? null;
  }

  isFree(cells) {
    return cells.every((cell) => !this.cells.has(cellKey3(cell.x, cell.y, cell.z)));
  }

  occupy(cells, id) {
    for (const cell of cells) this.cells.set(cellKey3(cell.x, cell.y, cell.z), id);
  }

  release(cells, id) {
    for (const cell of cells) {
      const key = cellKey3(cell.x, cell.y, cell.z);
      if (this.cells.get(key) === id) this.cells.delete(key);
    }
  }

  clear() {
    this.cells.clear();
  }
}
