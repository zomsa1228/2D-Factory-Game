/**
 * modelInstancing.js
 * 設備のまとめ描き（2026-12-03 FPS改善）。
 *
 * 設備モデルは置くたびに部品のメッシュを新しく作るため、設備の数 × 部品の数だけ描画（ドローコール）が増えていた
 * （精錬機1台で15回。500建物で1,000回超）。そこで、同じ種類の設備の「動かない部品」は共通の原型メッシュの
 * インスタンスに置き換え、種類ごと・部品ごとに1回でまとめて描く。
 *
 * - 動く部品・明るさが変わる部品（animate で位置・回転・大きさ・表示・マテリアルが変わるもの）と、
 *   設備ごとに別のマテリアルを持つ部品は、今までどおり個別のメッシュのまま残す。
 * - どの部品が動くかは、モデルの種類ごとに最初の1回だけ、試しに2つ作って animate を色々な状態で呼んで調べる。
 * - 原型は見えない場所（templates ノードの下）に残し、設備を撤去しても消さない。
 */
const { TransformNode, InstancedMesh, Mesh } = BABYLON;

/** animate を試す状態（動作中・停止中など。どの設備の animate も受け取れる値をそろえる） */
const PROBE_STATES = [
  { running: true, generating: 1, chargeRatio: 0.5, fillRatio: 0.5, slots: [], fluidRatio: 0.5, fluidColor: '#3a8fd0', shuttleProgress: 0.5, down: true, hitAge: 0.05 },
  { running: false, generating: 0, chargeRatio: 0, fillRatio: 0, slots: [], fluidRatio: 0, fluidColor: null, shuttleProgress: 0, down: false, hitAge: 9 },
  { running: true, generating: 0.6, chargeRatio: 1, fillRatio: 1, slots: [], fluidRatio: 1, fluidColor: '#c08a2a', shuttleProgress: 0.9, down: false, hitAge: 0.5 },
];

function snapshot(mesh) {
  const q = mesh.rotationQuaternion;
  return [
    mesh.position.x, mesh.position.y, mesh.position.z,
    mesh.rotation.x, mesh.rotation.y, mesh.rotation.z,
    q ? q.x : 0, q ? q.y : 0, q ? q.z : 0, q ? q.w : 1,
    mesh.scaling.x, mesh.scaling.y, mesh.scaling.z,
    mesh.isVisible ? 1 : 0, mesh.isEnabled(false) ? 1 : 0, mesh.visibility,
    mesh.material?.uniqueId ?? -1, mesh.parent?.uniqueId ?? -1,
  ].join(',');
}

/** 部品を束ねる節（メッシュではない TransformNode）。並び順はモデルを作るたびに同じ */
function plainNodes(root) {
  return root.getDescendants(false).filter((node) => node instanceof TransformNode && !(node instanceof Mesh));
}

function nodeSnapshot(node) {
  const q = node.rotationQuaternion;
  return [
    node.position.x, node.position.y, node.position.z,
    node.rotation.x, node.rotation.y, node.rotation.z,
    q ? q.x : 0, q ? q.y : 0, q ? q.z : 0, q ? q.w : 1,
    node.scaling.x, node.scaling.y, node.scaling.z,
    node.isEnabled(false) ? 1 : 0,
  ].join(',');
}

/** インスタンスにできる普通のメッシュか（インスタンス・骨・頂点なしは対象外） */
function isPlainMesh(mesh) {
  return mesh instanceof Mesh && !(mesh instanceof InstancedMesh) && !mesh.skeleton && !mesh.morphTargetManager
    && !mesh.hasThinInstances && mesh.getTotalVertices() > 0 && Boolean(mesh.material);
}

export class ModelInstancer {
  constructor(scene) {
    this.scene = scene;
    this.templatesRoot = new TransformNode('building_templates', scene);
    this.templatesRoot.position.set(0, -1000, 0);
    /** モデルの種類 → { templates: (Mesh|null)[] } または null（まとめ描きしない） */
    this.kinds = new Map();
  }

  /**
   * モデルの種類ごとに、動かない部品を調べて原型を作る
   * @param {string} key モデルの種類
   * @param {() => {root, animate?}} build 新しいモデルを作る関数
   */
  prepare(key, build) {
    if (this.kinds.has(key)) return this.kinds.get(key);
    let info = null;
    let a = null;
    let b = null;
    try {
      a = build();
      b = build();
      const listA = a.root.getChildMeshes(false);
      const listB = b.root.getChildMeshes(false);
      if (listA.length === listB.length && listA.length > 0) {
        const dynamic = new Array(listA.length).fill(false);
        for (let i = 0; i < listA.length; i += 1) {
          const ma = listA[i];
          const mb = listB[i];
          // 同じ形・共通のマテリアルでなければ個別のまま
          if (!isPlainMesh(ma) || !isPlainMesh(mb) || ma.getTotalVertices() !== mb.getTotalVertices() || ma.material !== mb.material) dynamic[i] = true;
          if (ma.getChildMeshes(true).length) dynamic[i] = true; // 子を持つ部品（動く部品の親など）は個別のまま
        }
        // animate で変わる部品を調べる。部品を束ねる節（Hub のシャトル・レーダーなど）が動くかも調べ、
        // 動く節は freezeStatic で固定しないよう印を付ける（2026-12-05: 固定されてシャトルが飛ばなかった）
        const nodesA = plainNodes(a.root);
        const movingNodes = new Array(nodesA.length).fill(false);
        if (a.animate) {
          const before = listA.map(snapshot);
          const nodesBefore = nodesA.map(nodeSnapshot);
          for (const state of PROBE_STATES) {
            for (let step = 0; step < 4; step += 1) {
              a.animate(0.07, { ...state });
              listA.forEach((mesh, i) => {
                if (snapshot(mesh) !== before[i]) dynamic[i] = true;
              });
              nodesA.forEach((node, i) => {
                if (nodeSnapshot(node) !== nodesBefore[i]) movingNodes[i] = true;
              });
            }
          }
        }
        const animatedNodes = movingNodes.flatMap((moving, i) => (moving ? [i] : []));
        if (animatedNodes.length) info = { templates: null, animatedNodes, nodeCount: nodesA.length };
        if (dynamic.some((value) => !value)) {
          const templates = listB.map((mesh, i) => {
            if (dynamic[i]) return null;
            const template = mesh;
            template.setParent(null);
            template.parent = this.templatesRoot;
            template.position.set(0, 0, 0);
            template.rotation.set(0, 0, 0);
            template.rotationQuaternion = null;
            template.scaling.set(1, 1, 1);
            template.isPickable = false;
            template.receiveShadows = true;
            template.isVisible = false;
            template.metadata = { ...(template.metadata ?? {}), template: true };
            return template;
          });
          info = { ...(info ?? {}), templates };
        }
      }
    } catch (error) {
      console.warn('[instancing] まとめ描きできないモデル', key, error);
      info = null;
    }
    a?.root.dispose(false, false);
    b?.root.dispose(false, false); // 原型にしたメッシュは templatesRoot に移してあるので消えない
    this.kinds.set(key, info);
    return info;
  }

  /**
   * 作ったモデルの動かない部品を、原型のインスタンスに置き換える
   * @returns {number} 置き換えた部品の数
   */
  apply(key, model, { batch = false } = {}) {
    const info = this.kinds.get(key);
    if (!info) return 0;
    if (info.animatedNodes) {
      const nodes = plainNodes(model.root);
      if (nodes.length === info.nodeCount) {
        for (const i of info.animatedNodes) nodes[i].metadata = { ...(nodes[i].metadata ?? {}), animated: true };
      }
    }
    if (!info.templates) return 0;
    const list = model.root.getChildMeshes(false);
    if (list.length !== info.templates.length) return 0;
    let replaced = 0;
    // 1.0.0 段階6: batch のときは、動く節の下にない部品を thin instance のまとめ描き用に渡す（model.batchParts）。
    // 置き方は root から見た行列。インスタンスも作らない（毎フレーム調べる物を減らす）
    const root = model.root;
    const underAnimated = (node) => { for (let n = node.parent; n && n !== root; n = n.parent) if (n.metadata?.animated) return true; return false; };
    let rootInverse = null;
    for (let i = 0; i < list.length; i += 1) {
      const template = info.templates[i];
      const mesh = list[i];
      if (!template || template.isDisposed() || mesh.getTotalVertices() !== template.getTotalVertices()) continue;
      if (batch && !underAnimated(mesh)) {
        rootInverse ??= root.computeWorldMatrix(true).clone().invert();
        const local = mesh.computeWorldMatrix(true).multiply(rootInverse);
        (model.batchParts ??= []).push({ proto: template, local });
        mesh.dispose(false, false);
        replaced += 1;
        continue;
      }
      const instance = template.createInstance(mesh.name);
      instance.parent = mesh.parent;
      instance.position.copyFrom(mesh.position);
      instance.rotation.copyFrom(mesh.rotation);
      if (mesh.rotationQuaternion) instance.rotationQuaternion = mesh.rotationQuaternion.clone();
      instance.scaling.copyFrom(mesh.scaling);
      instance.metadata = mesh.metadata;
      instance.isPickable = mesh.isPickable;
      instance.isVisible = true;
      mesh.dispose(false, false);
      replaced += 1;
    }
    return replaced;
  }
}

/**
 * 動かない設備の位置の計算を止める（毎フレームの行列計算を省く。2026-12-03 FPS改善）。
 * 固定するのは節（TransformNode）と原型のインスタンスだけ。animate で動く個別のメッシュは固定しない
 * （親の節が固定されていても、子の動きはそのまま反映される）。
 */
export function freezeStatic(root) {
  if (!root?.freezeWorldMatrix) return;
  root.computeWorldMatrix(true);
  root.freezeWorldMatrix();
  // metadata.animated の節（扉の蝶番など、animate で回す節）とその下は固定しない
  const moving = (node) => { for (let n = node; n && n !== root; n = n.parent) if (n.metadata?.animated) return true; return false; };
  for (const node of root.getDescendants(false)) {
    if (moving(node)) continue;
    if (node instanceof InstancedMesh || (node instanceof TransformNode && !(node instanceof Mesh))) {
      node.computeWorldMatrix(true);
      node.freezeWorldMatrix();
      if (node instanceof InstancedMesh) node.doNotSyncBoundingInfo = true; // 動かないので当たり箱の更新も省く
    }
  }
}

/** 演出（置く・撤去）で動かす前に固定を外す */
export function unfreezeStatic(root) {
  if (!root?.unfreezeWorldMatrix) return;
  root.unfreezeWorldMatrix();
  for (const node of root.getDescendants(false)) {
    if (node.isWorldMatrixFrozen) node.unfreezeWorldMatrix();
    if (node instanceof InstancedMesh) node.doNotSyncBoundingInfo = false;
  }
}

/**
 * 木・岩・草花のフラスタムカリング（2026-12-03）。
 * thin instance は1つのメッシュに全部の行列を入れるため、当たり箱が画面に入れば画面外の分まで全部描いていた
 * （何もない所でも岩3,750個・木2,000本など）。そこで、カメラが動いたときに CPU で1本ずつ視錐台と比べ、
 * 画面に入るものだけを行列のバッファの前に詰めて、その数だけ描く。描画の回数は増えない。
 * 影も同じバッファで描くので、画面のすぐ外で影だけ画面に入るものが消えないよう、判定の半径に余裕を足す。
 *
 * 番号（index）は「全部の中の番号」のまま使える（木を切る・草花を隠すときの番号は変わらない）。
 * ピック用の metadata.treeIds は、描いている順に並べ直したものを毎回作る。
 */
export class CulledThinInstances {
  /**
   * @param {BABYLON.Mesh} mesh 原型（thin instance を持つメッシュ）
   * @param {number} radius 1本の大きさの目安（ブロック）。拡大率を掛けて使う
   */
  constructor(mesh, radius) {
    this.mesh = mesh;
    this.radius = radius;
    this.count = 0;
    this.matrices = new Float32Array(16);
    this.spheres = new Float32Array(4);
    this.hidden = new Uint8Array(1);
    this.ids = [];
    this.buffer = new Float32Array(16);
    this.dirty = true;
  }

  /** 全部の行列を入れ替える（values は 16 個ずつ、ids はピック用の木の番号など） */
  setAll(values, count, ids = null) {
    this.count = count;
    this.matrices = new Float32Array(Math.max(1, count) * 16);
    this.matrices.set(values.length > count * 16 ? values.slice(0, count * 16) : values);
    this.spheres = new Float32Array(Math.max(1, count) * 4);
    for (let i = 0; i < count; i += 1) {
      const m = i * 16;
      // 拡大率は行列の1列目の長さ（ヨー回転＋一様拡大）
      const scale = Math.hypot(this.matrices[m], this.matrices[m + 1], this.matrices[m + 2]);
      this.spheres[i * 4] = this.matrices[m + 12];
      this.spheres[i * 4 + 1] = this.matrices[m + 13] + this.radius * scale * 0.5;
      this.spheres[i * 4 + 2] = this.matrices[m + 14];
      this.spheres[i * 4 + 3] = this.radius * scale;
    }
    this.hidden = new Uint8Array(Math.max(1, count));
    this.ids = ids ?? [];
    this.buffer = new Float32Array(Math.max(1, count) * 16);
    // 当たり箱は全部を含む大きさにしておく（メッシュ単位のカリング用）
    this.buffer.set(this.matrices);
    this.mesh.thinInstanceSetBuffer('matrix', this.buffer, 16, false);
    this.mesh.thinInstanceCount = count;
    this.mesh.thinInstanceRefreshBoundingInfo(false);
    this.dirty = true;
  }

  setHidden(index, hidden) {
    if (index < 0 || index >= this.count) return;
    this.hidden[index] = hidden ? 1 : 0;
    this.dirty = true;
  }

  /**
   * 画面に入るものだけを詰める
   * @param {BABYLON.Plane[]} planes 視錐台の6面
   * @param {number} margin 判定の半径に足す余裕（ブロック。影の分）
   * @param {object|null} far 遠いものをインポスターに回すとき { sink: ImpostorSystem, proto, x, z（見ている点）, near2（3Dで描く距離の2乗）, occluded(x, top, z)（地形に隠れているか） }
   */
  cull(planes, margin, far = null) {
    const mesh = this.mesh;
    let visible = 0;
    // 遠いものはインポスター（板）へ回す（2026-12-04）。far = { sink, proto, x, z, near2 }
    const sink = far && far.sink?.ready && far.proto >= 0 ? far.sink : null;
    const visibleIds = this.ids.length ? [] : null;
    for (let i = 0; i < this.count; i += 1) {
      if (this.hidden[i]) continue;
      const x = this.spheres[i * 4];
      const y = this.spheres[i * 4 + 1];
      const z = this.spheres[i * 4 + 2];
      const r = this.spheres[i * 4 + 3] + margin;
      let inside = true;
      for (let p = 0; p < 6; p += 1) {
        const plane = planes[p];
        if (plane.normal.x * x + plane.normal.y * y + plane.normal.z * z + plane.d < -r) {
          inside = false;
          break;
        }
      }
      if (!inside) continue;
      if (sink) {
        const dx = x - far.x;
        const dz = z - far.z;
        if (dx * dx + dz * dz > far.near2) {
          // 地形の陰に隠れているものは描かない（てっぺん = 中心 + 半径）
          if (!(far.occluded && far.occluded(x, y + this.spheres[i * 4 + 3], z))) sink.push(far.proto, this.matrices, i * 16);
          continue;
        }
      }
      this.buffer.set(this.matrices.subarray(i * 16, i * 16 + 16), visible * 16);
      if (visibleIds) visibleIds.push(this.ids[i]);
      visible += 1;
    }
    mesh.thinInstanceCount = visible;
    mesh.isVisible = visible > 0;
    if (visible > 0) mesh.thinInstanceBufferUpdated('matrix');
    if (visibleIds && mesh.metadata) mesh.metadata.treeIds = visibleIds;
    this.dirty = false;
    return visible;
  }
}
