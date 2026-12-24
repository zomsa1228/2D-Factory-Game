/**
 * thinBatch.js
 * ベルト・分岐機・合流機のまとめ描き（1.0.0 段階6、ユーザーの iPhone でのベンチマーク結果から）。
 *
 * 以前はベルト1本ごとに部品のインスタンス（InstancedMesh）を作っていた。インスタンスは描画回数こそ増えないが、
 * Babylon は毎フレーム1つずつ「画面に入るか・行列・影に入れるか」を調べるため、ベルト2,000本で
 * 調べる物が4,000個を超え、CPU が1フレーム約13ms（うち影の描き込み 6ms・選別 6.5ms）使っていた。
 *
 * ここでは原型の部品ごとに1つの thin instance メッシュを作り、ベルトの位置の行列をまとめて入れる。
 * 調べる物は「原型の部品の数」だけになる。設備の root（TransformNode）は今までどおり残し、
 * 置いたときの演出（落ちて潰れる）・撤去の演出は root の動きを行列に写して見せる。
 * ピックは metadata.instanceIds（何番目 → 設備ID。パイプと同じ方式）で引く。
 */
const { Mesh, Matrix } = BABYLON;

export class ThinBatch {
  /**
   * @param {BABYLON.Scene} scene
   * @param {BABYLON.ShadowGenerator} shadowGenerator
   */
  constructor(scene, shadowGenerator) {
    this.scene = scene;
    this.shadowGenerator = shadowGenerator;
    /** 原型メッシュ → まとめ描きの束 */
    this.groups = new Map();
    /** 設備ID → [{ group, local }]（どの束に何個入れたか） */
    this.byBuilding = new Map();
    this.scratch = new Matrix();
    /** 一時的に描かない設備ID（seeThrough.js が代わりに半透明で描いている） */
    this.hidden = new Set();
  }

  groupOf(proto) {
    let group = this.groups.get(proto);
    if (!group) {
      const mesh = new Mesh(`batch_${proto.name}`, this.scene);
      proto.geometry?.applyToMesh(mesh); // 形は原型と共有（コピーしない）
      mesh.material = proto.material;
      mesh.receiveShadows = true;
      mesh.isPickable = true;
      mesh.alwaysSelectAsActiveMesh = true; // 行列が世界中に散るので、原型の当たり箱で間引かない
      mesh.doNotSyncBoundingInfo = true;
      mesh.thinInstanceEnablePicking = true;
      const ids = [];
      mesh.metadata = { pickType: 'building', instanceIds: ids, batched: true };
      const capacity = 64;
      group = { mesh, ids, owners: [], matrices: new Float32Array(capacity * 16), capacity, count: 0, dirty: true };
      mesh.thinInstanceSetBuffer('matrix', group.matrices, 16, false);
      mesh.thinInstanceCount = 0;
      if (!proto.metadata?.noShadow) this.shadowGenerator?.addShadowCaster(mesh, false);
      this.groups.set(proto, group);
    }
    return group;
  }

  grow(group, need) {
    if (need <= group.capacity) return;
    let capacity = group.capacity;
    while (capacity < need) capacity *= 2;
    const next = new Float32Array(capacity * 16);
    next.set(group.matrices.subarray(0, group.count * 16));
    group.matrices = next;
    group.capacity = capacity;
    group.mesh.thinInstanceSetBuffer('matrix', group.matrices, 16, false);
  }

  /**
   * 設備を足す
   * @param {number|string} buildingId
   * @param {BABYLON.Mesh[]} protos 原型の部品
   * @param {BABYLON.TransformNode} root 設備の root（位置・回転）
   */
  add(buildingId, protos, root) {
    // 原型の親（隠した入れ物）は原点なので、原型の行列＝部品の置き方
    this.addParts(buildingId, protos.filter(Boolean).map((proto) => ({ proto, local: proto.computeWorldMatrix(true).clone() })), root);
  }

  /**
   * 部品ごとに「root から見た置き方」を指定して足す（設備の動かない部品・搬入口の印）
   * @param {{proto: BABYLON.Mesh, local: BABYLON.Matrix}[]} list
   */
  addParts(buildingId, list, root) {
    this.remove(buildingId);
    const parts = [];
    for (const { proto, local } of list) {
      if (!proto?.geometry || !proto.getTotalVertices()) continue;
      const group = this.groupOf(proto);
      this.grow(group, group.count + 1);
      const slot = group.count++;
      group.ids[slot] = buildingId;
      group.boundsDirty = true;
      const part = { group, local, slot };
      group.owners[slot] = part;
      parts.push(part);
    }
    this.byBuilding.set(buildingId, { root, parts });
    this.sync(buildingId, root);
  }

  /** root の今の行列を写す（置いた・撤去の演出中は毎フレーム） */
  sync(buildingId, root) {
    const entry = this.byBuilding.get(buildingId);
    if (!entry || entry.root !== root) return; // 同じIDで置き直した後の、古い root の演出は写さない
    const parts = entry.parts;
    const world = root.computeWorldMatrix(true);
    for (const { group, local, slot } of parts) {
      local.multiplyToRef(world, this.scratch);
      if (this.hidden.has(buildingId)) group.matrices.fill(0, slot * 16, slot * 16 + 16);
      else this.scratch.copyToArray(group.matrices, slot * 16);
      group.dirty = true;
    }
  }

  remove(buildingId, root = null) {
    const entry = this.byBuilding.get(buildingId);
    if (!entry || (root && entry.root !== root)) return;
    // 後ろのスロットから外す（同じ束に何個もあると、前から外すと番号がずれる）
    const parts = [...entry.parts].sort((a, b) => b.slot - a.slot);
    for (const part of parts) {
      const group = part.group;
      const slot = part.slot;
      const last = group.count - 1;
      if (slot !== last) {
        // 最後の1つを空いた所へ移す
        group.matrices.copyWithin(slot * 16, last * 16, last * 16 + 16);
        const moved = group.owners[last];
        group.ids[slot] = group.ids[last];
        group.owners[slot] = moved;
        moved.slot = slot;
      }
      group.ids.length = last;
      group.owners.length = last;
      group.count = last;
      group.dirty = true;
      group.boundsDirty = true;
    }
    this.byBuilding.delete(buildingId);
  }

  has(buildingId) {
    return this.byBuilding.has(buildingId);
  }

  /** この設備だけ、まとめ描きから抜く・戻す */
  setHidden(buildingId, hidden) {
    if (hidden) this.hidden.add(buildingId);
    else this.hidden.delete(buildingId);
    const entry = this.byBuilding.get(buildingId);
    if (entry && !entry.root.isDisposed()) this.sync(buildingId, entry.root);
  }

  /** その設備の部品（形と行列）。撤去の赤い重ね表示と、半透明の表示に使う */
  partsOf(buildingId) {
    const entry = this.byBuilding.get(buildingId);
    if (!entry) return [];
    const world = entry.root.computeWorldMatrix(true);
    return entry.parts.map(({ group, local }) => ({ source: group.mesh, matrix: local.multiply(world) }));
  }

  /** 毎フレーム: 変わった束だけバッファを送る */
  flush() {
    for (const group of this.groups.values()) {
      if (!group.dirty) continue;
      group.dirty = false;
      group.mesh.thinInstanceCount = group.count;
      group.mesh.isVisible = group.count > 0;
      if (group.count > 0) group.mesh.thinInstanceBufferUpdated('matrix');
      // ピックは当たり箱で先にふるい分けるので、数が変わったら全部を含む大きさに直す
      if (group.boundsDirty && group.count > 0) {
        group.boundsDirty = false;
        group.mesh.thinInstanceRefreshBoundingInfo(false);
      }
    }
  }
}

/**
 * 一覧から作り直すまとめ描き（土台・屋根・パイプ）で、どの設備が何番目に入っているかの控え。
 * 設備1つだけを一時的に抜くとき（seeThrough.js）に使う。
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
