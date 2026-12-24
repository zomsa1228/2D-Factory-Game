/**
 * slotIndex.js
 * まとめ描き（thin instance）の中で、どの設備が何番目に入っているかの控え。
 * 設備1つだけを、まとめ描きから一時的に抜くとき（seeThrough.js）に使う。
 */
export class SlotIndex {
  constructor() {
    /** 設備ID → [{ mesh, buffer, slot, matrix }] */
    this.byId = new Map();
    /** 抜いている設備ID。まとめ描きを作り直しても、抜いたままにする */
    this.hidden = new Set();
  }

  /** 作り直す前に呼ぶ */
  clear() {
    this.byId.clear();
  }

  /** entries（{ id, matrix }）を順に入れた buffer を覚える */
  record(mesh, buffer, entries) {
    let changed = false;
    entries.forEach(({ id, matrix }, slot) => {
      const part = { mesh, buffer, slot, matrix };
      const list = this.byId.get(id);
      if (list) list.push(part);
      else this.byId.set(id, [part]);
      if (this.hidden.has(id)) {
        SlotIndex.write(part, true);
        changed = true;
      }
    });
    if (changed) mesh.thinInstanceBufferUpdated('matrix');
  }

  static write({ buffer, slot, matrix }, hidden) {
    if (hidden) buffer.fill(0, slot * 16, slot * 16 + 16);
    else matrix.copyToArray(buffer, slot * 16);
  }

  setHidden(id, hidden) {
    if (hidden) this.hidden.add(id);
    else this.hidden.delete(id);
    const parts = this.byId.get(id) ?? [];
    for (const part of parts) SlotIndex.write(part, hidden);
    for (const mesh of new Set(parts.map((part) => part.mesh))) mesh.thinInstanceBufferUpdated('matrix');
  }

  /** @returns {{ source: BABYLON.Mesh, matrix: BABYLON.Matrix }[]} */
  partsOf(id) {
    return (this.byId.get(id) ?? []).map(({ mesh, matrix }) => ({ source: mesh, matrix }));
  }
}
