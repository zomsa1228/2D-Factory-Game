/**
 * seeThrough.js
 * カメラと主人公（乗っている間は乗り物）の間にある建物と地形を、画面に見える範囲全部で半透明にする（描画のみ）。
 * 透かすのは、主人公が何かに隠れている間だけ。
 * カメラは建物や地形をよけず、間に入った物の方を透かす。「間」は、主人公より手前で、足元より高い所。
 *
 * - 建物: 1つずつ、まとめ描き（thin instance）から抜き、半透明用のまとめ描きへ移す。
 * - 地形: チャンクは大きな1枚のメッシュなので、画素ごとに分ける。ふつうの地形から「間」を抜き、
 *   同じ形の半透明メッシュで「間」だけを描く。
 */
import { footprintCenter } from '../world/buildGrid.js';
import { edgeKeyBetween, wallBox } from '../systems/walls.js';

const { BaseTexture, MaterialPluginBase, Mesh, InstancedMesh, StandardMaterial, Color3, Frustum, Plane, Vector3, VertexData } = BABYLON;

/** 線を引く体の点: 横（ブロック）と、足元から頭までの割合 */
const BODY_SIDES = [-0.45, 0, 0.45];
const BODY_HEIGHTS = [0.15, 0.6, 1.05];
/** 間にある物を調べる間隔（秒） */
const SCAN_SECONDS = 0.05;
/** 足元の地面を抜かないよう、足元からこの高さより上の地形だけを透かす */
const GROUND_KEEP = 0.3;
/** 床と同じ高さにあるときは透かさない、背の低い設備 */
const LOW_KINDS = new Set(['belt', 'splitter', 'merger', 'pipe', 'rail', 'truck_route', 'signal_wire', 'repeater', 'collector']);
/** 山の断面を敷く範囲の区切り（ブロック。この幅を動くまで作り直さない）と色 */
const SECTION_SNAP = 16;
const SECTION_COLOR = '#4a4640';

/** 半透明用にマテリアルを写す。テクスチャは元の物を使う（canvas で描いたテクスチャは、写すと中身が空になる） */
function cloneMaterial(source) {
  const copy = source.clone(`${source.name}_see_through`);
  for (const [key, value] of Object.entries(source)) {
    if (!(value instanceof BaseTexture) || copy[key] === value) continue;
    copy[key]?.dispose();
    copy[key] = value;
  }
  copy.unfreeze();
  copy.needDepthPrePass = true; // 裏側の面を重ねて描かない
  copy.markAsDirty(BABYLON.Material.TextureDirtyFlag);
  return copy;
}

/** 地形のマテリアルに「主人公より手前の抜き」を足す。ghost: false は「間」以外だけ、true は「間」だけを描く */
class TerrainCutPlugin extends MaterialPluginBase {
  constructor(material, cut, ghost) {
    super(material, 'TerrainCut', 210, { TERRAIN_CUT: false, TERRAIN_CUT_GHOST: false });
    this.cut = cut;
    this.ghost = ghost;
    this._enable(true);
  }

  // コンパイル済みのシェーダーは define の組で使い回されるので、2つの描き方は define で分ける
  prepareDefines(defines) {
    defines.TERRAIN_CUT = true;
    defines.TERRAIN_CUT_GHOST = this.ghost;
  }

  getClassName() { return 'TerrainCutPlugin'; }

  getUniforms() {
    return {
      ubo: [
        { name: 'cutFocus', size: 3, type: 'vec3' },
        { name: 'cutToward', size: 2, type: 'vec2' },
        { name: 'cutShape', size: 3, type: 'vec3' },
      ],
      fragment: 'uniform vec3 cutFocus;\nuniform vec2 cutToward;\nuniform vec3 cutShape;',
    };
  }

  bindForSubMesh(uniformBuffer) {
    const { focus, toward, strength, floor, opacity } = this.cut;
    uniformBuffer.updateFloat3('cutFocus', focus.x, focus.y, focus.z);
    uniformBuffer.updateFloat2('cutToward', toward.x, toward.z);
    uniformBuffer.updateFloat3('cutShape', strength, floor, opacity);
  }

  getCustomCode(shaderType) {
    if (shaderType !== 'fragment') return null;
    return {
      // 「間」なら 1。主人公のすぐ手前の1ブロックで、なめらかに 0 から 1 へ変わる
      CUSTOM_FRAGMENT_DEFINITIONS: `
float terrainCut(vec3 p) {
  if (cutShape.x <= 0.0 || p.y < cutShape.y) return 0.0;
  return smoothstep(0.0, 1.0, dot(p.xz - cutFocus.xz, cutToward));
}`,
      CUSTOM_FRAGMENT_MAIN_BEGIN: `
#ifdef TERRAIN_CUT_GHOST
if (terrainCut(vPositionW) <= 0.0) discard;
#else
if (terrainCut(vPositionW) > 0.0) discard;
#endif`,
      CUSTOM_FRAGMENT_BEFORE_FRAGCOLOR: `
#ifdef TERRAIN_CUT_GHOST
color.a = mix(1.0, cutShape.z, terrainCut(vPositionW) * cutShape.x);
#endif`,
    };
  }
}

/** 半透明用のまとめ描き。元のメッシュと同じ形ごとに1つの束にし、濃さは1つずつ変えられる */
class GhostBatch {
  constructor(scene, shadowGenerator) {
    this.scene = scene;
    this.shadowGenerator = shadowGenerator;
    /** 元のメッシュ → { mesh, parts: Set<{ matrix, ghost }>, dirty } */
    this.groups = new Map();
    /** 元のマテリアル → 半透明用の写し */
    this.materials = new Map();
  }

  materialFor(source) {
    if (!this.materials.has(source)) this.materials.set(source, cloneMaterial(source));
    return this.materials.get(source);
  }

  groupOf(source) {
    let group = this.groups.get(source);
    if (!group) {
      const mesh = new Mesh(`see_through_${source.name}`, this.scene);
      // thin instance の行列は形（geometry）の側に入るので、元と共有せずに写す
      const shape = VertexData.ExtractFromMesh(source, true);
      // 1つずつの濃さは頂点カラーに掛けて渡すので、色の無い形には白を足す（見た目は変わらない）
      shape.colors ??= new Float32Array(source.getTotalVertices() * 4).fill(1);
      shape.applyToMesh(mesh);
      mesh.material = this.materialFor(source.material);
      mesh.hasVertexAlpha = true;
      mesh.isPickable = false; // 選ぶ・撤去の判定は、マス目と元のメッシュで行う
      mesh.receiveShadows = source.receiveShadows;
      mesh.alwaysSelectAsActiveMesh = true;
      mesh.isVisible = false;
      if (this.shadowGenerator.getShadowMap().renderList.includes(source)) this.shadowGenerator.addShadowCaster(mesh, false);
      // 描く前に ready で確かめられるよう、1つ分の入れ物を先に付ける
      mesh.thinInstanceSetBuffer('matrix', new Float32Array(16), 16, false);
      mesh.thinInstanceSetBuffer('color', new Float32Array(4), 4, false);
      group = { mesh, parts: new Set(), dirty: false };
      this.groups.set(source, group);
    }
    return group;
  }

  /** 半透明用のシェーダーの用意ができているか（まだなら用意を始める） */
  ready(sources) {
    return sources.map((source) => this.groupOf(source).mesh.isReady(true)).every(Boolean);
  }

  /** @returns 外すときに remove へ渡す控え */
  add(source, matrix, ghost) {
    const group = this.groupOf(source);
    const part = { group, matrix, ghost };
    group.parts.add(part);
    group.dirty = true;
    return part;
  }

  remove(part) {
    part.group.parts.delete(part);
    part.group.dirty = true;
  }

  flush() {
    for (const group of this.groups.values()) {
      if (!group.dirty) continue;
      group.dirty = false;
      const { mesh, parts } = group;
      mesh.isVisible = parts.size > 0;
      if (!parts.size) continue;
      const matrices = new Float32Array(parts.size * 16);
      const colors = new Float32Array(parts.size * 4).fill(1);
      let i = 0;
      for (const { matrix, ghost } of parts) {
        matrix.copyToArray(matrices, i * 16);
        colors[i * 4 + 3] = ghost.alpha;
        i += 1;
      }
      mesh.thinInstanceSetBuffer('matrix', matrices, 16, false);
      mesh.thinInstanceSetBuffer('color', colors, 4, false);
    }
  }
}

export class SeeThrough {
  /**
   * @param {BABYLON.Scene} scene
   * @param {object} deps { renderer, factory, config: { opacity, fadeSeconds } }
   */
  constructor(scene, { renderer, factory, config }) {
    this.scene = scene;
    this.renderer = renderer;
    this.factory = factory;
    this.config = config;
    /** 設備ID → 透かしている建物 */
    this.ghosts = new Map();
    this.batch = new GhostBatch(scene, renderer.shadowGenerator);
    /** 設備の表示 → 大きさの目安（boundsOf） */
    this.bounds = new WeakMap();
    this.planes = Array.from({ length: 6 }, () => new Plane(0, 0, 0, 0));
    this.blockers = new Set();
    this.scanIn = 0;
    this.terrainBlocked = false;
    this.terrainGhosts = new Map();
    this.cut = { focus: new Vector3(), toward: { x: 0, z: 0 }, strength: 0, floor: 0, opacity: config.opacity };
    const terrain = renderer.terrainStreamer.material;
    this.terrainMaterial = cloneMaterial(terrain);
    this.terrainMaterial.backFaceCulling = false; // カメラが山の中に入ったときも、出口の面を透かして見せる
    this.terrainMaterial.transparencyMode = BABYLON.Material.MATERIAL_ALPHABLEND;
    // 地形は表面だけのメッシュなので、透かすと中が空に見える。足元の高さに、山の断面を岩の色で敷く
    this.section = new Mesh('terrain_section', scene);
    this.section.material = new StandardMaterial('terrain_section', scene);
    this.section.material.diffuseColor = Color3.FromHexString(SECTION_COLOR);
    this.section.material.specularColor = Color3.Black();
    this.section.material.backFaceCulling = false;
    this.section.isPickable = false;
    this.section.setEnabled(false);
    this.sectionKey = '';
    new TerrainCutPlugin(terrain, this.cut, false);
    new TerrainCutPlugin(this.terrainMaterial, this.cut, true);
    // 半透明にした建物の影は、透かす前と同じに落とす
    renderer.shadowGenerator.transparencyShadow = true;
  }

  /**
   * 毎フレーム、カメラと設備の動きを決めた後に呼ぶ
   * @param {{ position: BABYLON.Vector3, height: number, terrain: boolean } | null} subject 見せたい相手（足元の位置と背の高さ、地形も透かすか）。null なら何も透かさない
   */
  update(deltaSeconds, subject) {
    this.camera = this.scene.activeCamera;
    this.camera.getViewMatrix(); // カメラの今の位置を計算させる
    if (subject) {
      const { position } = subject;
      const x = this.camera.globalPosition.x - position.x;
      const z = this.camera.globalPosition.z - position.z;
      const flat = Math.hypot(x, z) || 1;
      this.cut.toward = { x: x / flat, z: z / flat };
      this.cut.focus.copyFrom(position);
      this.cut.floor = position.y + GROUND_KEEP;
    }
    this.scanIn -= deltaSeconds;
    if (!subject) {
      this.blockers.clear();
      this.terrainBlocked = false;
      this.scanIn = 0;
    } else if (this.scanIn <= 0) {
      this.scanIn = SCAN_SECONDS;
      this.scan(subject);
    }
    const step = this.config.fadeSeconds > 0 ? deltaSeconds / this.config.fadeSeconds : 1;
    this.updateBuildings(step);
    this.updateTerrain(step, subject);
  }

  /* ---------------- 間にある物を探す ---------------- */
  scan(subject) {
    const { position, height, terrain } = subject;
    this.blockers.clear();
    this.terrainBlocked = false;
    this.checksTerrain = terrain;
    const { camera } = this;
    const eye = camera.globalPosition;
    const toward = this.cut.toward;
    // 体のどこかが隠れたときだけ透かす。隠れたら、画面に見える「間」を全部
    for (const side of BODY_SIDES) {
      for (const ratio of BODY_HEIGHTS) {
        this.trace(new Vector3(position.x - toward.z * side, position.y + height * ratio, position.z + toward.x * side), eye);
      }
    }
    if (!this.blockers.size && !this.terrainBlocked) return;
    this.addBetween(position);
    this.terrainBlocked = terrain && this.hasHighTerrain(position);
  }

  /** 画面に入っていて、主人公より手前、足元より高い建物を全部足す */
  addBetween(position) {
    const { toward } = this.cut;
    Frustum.GetPlanesToRef(this.camera.getTransformationMatrix(), this.planes);
    for (const [id, entry] of this.renderer.buildingModels) {
      const box = this.boundsOf(id, entry);
      if (!box || box.top <= position.y + GROUND_KEEP || (box.low && box.y <= position.y + GROUND_KEEP)) continue;
      if ((box.x - position.x) * toward.x + (box.z - position.z) * toward.z <= 0) continue;
      const middle = (box.y + box.top) / 2;
      if (this.planes.every(({ normal, d }) => normal.x * box.x + normal.y * middle + normal.z * box.z + d > -box.radius)) this.blockers.add(id);
    }
  }

  /** 設備の真ん中・下と上の高さ・半径。床（巨大Hub の床）と電線は対象にしない */
  boundsOf(id, entry) {
    if (this.bounds.has(entry)) return this.bounds.get(entry);
    const { def } = entry;
    const building = this.factory.buildings.get(id);
    let box = null;
    if (building && !def.core && def.kind !== 'wire') {
      const y = building.y ?? 0;
      let center;
      let size = def.size ?? { width: 1, depth: 1, height: 1 };
      let top = y + (size.height ?? 1);
      if (def.kind === 'wall') {
        const wall = wallBox(def, building);
        center = { x: wall.cx, z: wall.cz };
        top = y + (def.wallHeight ?? 2);
      } else if (def.kind === 'pole') center = building;
      else {
        if (def.kind === 'foundation' || def.kind === 'roof') size = { width: def.tile ?? 1, depth: def.tile ?? 1 };
        if (def.kind === 'foundation' && !def.ramp) top = y;
        center = footprintCenter(building.x, building.z, size, building.rotation ?? 0);
      }
      box = { x: center.x, z: center.z, y, top, radius: Math.hypot(size.width, size.depth, top - y) / 2 + 0.5, low: LOW_KINDS.has(def.kind) };
    }
    this.bounds.set(entry, box);
    return box;
  }

  /** 主人公からカメラまでの間に、足元より高い地形があるか（4ブロックおきに見る） */
  hasHighTerrain(position) {
    const { toward } = this.cut;
    const reach = this.camera.radius;
    for (let ahead = 1; ahead < reach; ahead += 4) {
      for (let side = -reach; side <= reach; side += 4) {
        if (this.factory.terrainSurface(position.x + toward.x * ahead - toward.z * side, position.z + toward.z * ahead + toward.x * side) > position.y + GROUND_KEEP) return true;
      }
    }
    return false;
  }

  /** from から to まで、線の通るマスを順に調べる */
  trace(from, to) {
    const { factory } = this;
    const d = to.subtract(from);
    const cell = { x: Math.floor(from.x), y: Math.floor(from.y), z: Math.floor(from.z) };
    const next = {};
    const delta = {};
    for (const axis of ['x', 'y', 'z']) {
      delta[axis] = d[axis] ? Math.abs(1 / d[axis]) : Infinity;
      const edge = d[axis] > 0 ? cell[axis] + 1 - from[axis] : from[axis] - cell[axis];
      next[axis] = d[axis] ? edge * delta[axis] : Infinity;
    }
    let t = 0;
    while (t < 1) {
      const axis = next.x < next.y ? (next.x < next.z ? 'x' : 'z') : (next.y < next.z ? 'y' : 'z');
      const leave = Math.min(1, next[axis]);
      const y0 = from.y + d.y * t;
      const y1 = from.y + d.y * leave;
      this.addBlocker(factory.space.get(cell.x, cell.y, cell.z));
      for (const roof of factory.roofs.at(cell.x, cell.z)) {
        if (this.renderer.roofs.isHidden(roof.y)) continue; // 屋根の下にいる間に切り取っている屋根は、もう隠していない
        if (roof.y >= Math.min(y0, y1) && roof.y <= Math.max(y0, y1)) this.addBlocker(roof.id);
      }
      if (this.checksTerrain && !this.terrainBlocked) {
        const x = from.x + d.x * leave;
        const z = from.z + d.z * leave;
        this.terrainBlocked = factory.terrainSurface(x, z) > y1;
      }
      if (leave >= 1) return;
      t = leave;
      next[axis] += delta[axis];
      const before = { ...cell };
      cell[axis] += Math.sign(d[axis]);
      if (axis === 'y') continue;
      for (const wall of factory.walls.edges.get(edgeKeyBetween(before.x, before.z, cell.x, cell.z)) ?? []) {
        if (wall.y0 <= y1 && wall.y1 >= y1) this.addBlocker(wall.id);
      }
    }
  }

  addBlocker(id) {
    if (id) this.blockers.add(id);
  }

  /* ---------------- 建物 ---------------- */
  updateBuildings(step) {
    for (const id of this.blockers) if (!this.ghosts.has(id)) this.addGhost(id);
    for (const [id, ghost] of this.ghosts) {
      // 撤去・置き直し・屋根を隠す処理が入ったら、すぐ元の仕組みに返す
      if (this.renderer.buildingModels.get(id) !== ghost.entry || this.isHiddenRoof(ghost.entry, id)) {
        this.removeGhost(id);
        continue;
      }
      const { opacity } = this.config;
      const target = this.blockers.has(id) ? opacity : 1;
      const move = (1 - opacity) * step;
      ghost.alpha = target < ghost.alpha ? Math.max(target, ghost.alpha - move) : Math.min(target, ghost.alpha + move);
      if (ghost.alpha >= 1) {
        this.removeGhost(id);
        continue;
      }
      if (ghost.alpha !== ghost.drawn) for (const part of ghost.parts) part.group.dirty = true;
      for (const mesh of ghost.copies) mesh.visibility = ghost.alpha;
      ghost.drawn = ghost.alpha;
      for (const part of ghost.live) {
        // animate が濃さを変える部品（炉の口の光など）は、その値に掛ける
        if (part.mesh.visibility !== part.shown) part.base = part.mesh.visibility;
        part.shown = part.base * ghost.alpha;
        part.mesh.visibility = part.shown;
        part.shown = part.mesh.visibility;
      }
    }
    this.batch.flush();
    // 抜いた・戻した分を同じフレームで描く（1フレームだけ消えたり、二重に描いたりしないように）
    this.renderer.transportBatch?.flush();
  }

  isHiddenRoof(entry, id) {
    return entry.def.kind === 'roof' && this.renderer.roofs.isHidden(this.factory.buildings.get(id)?.y ?? 0);
  }

  /** その設備が入っているまとめ描き（setHidden と partsOf を持つ） */
  batchOf(def) {
    const { renderer } = this;
    if (def.kind === 'foundation') return renderer.foundations.slots;
    if (def.kind === 'roof') return renderer.roofs.slots;
    if (def.kind === 'pipe') return renderer.pipes.slots;
    return renderer.transportBatch;
  }

  addGhost(id) {
    const { renderer } = this;
    const entry = renderer.buildingModels.get(id);
    if (!entry || this.isHiddenRoof(entry, id)) return;
    const { root } = entry.model;
    if (renderer.popAnims?.has(root)) return; // 置いた演出の間は、形が動いている
    const batch = this.batchOf(entry.def);
    const parts = batch?.partsOf(id) ?? [];
    const children = root.getChildMeshes?.(false) ?? [];
    // 用意ができるまでは元のまま描く（初めて透かすときに、一瞬消えないように）
    const instanced = children.filter((mesh) => mesh instanceof InstancedMesh && mesh.isVisible).map((mesh) => mesh.sourceMesh);
    if (!this.batch.ready([...new Set([...parts.map(({ source }) => source), ...instanced])])) return;
    const ghost = { entry, batch, alpha: 1, drawn: 1, parts: [], copies: [], live: [], replaced: [] };
    for (const { source, matrix } of parts) ghost.parts.push(this.batch.add(source, matrix, ghost));
    for (const mesh of children) {
      if (mesh instanceof InstancedMesh) {
        // インスタンスは1つだけ濃さを変えられないので、写しと入れ替える（動く節の下にある物は、一緒に動くよう1つずつ）
        if (!mesh.isVisible) continue;
        if (mesh.isWorldMatrixFrozen) ghost.parts.push(this.batch.add(mesh.sourceMesh, mesh.getWorldMatrix().clone(), ghost));
        else ghost.copies.push(this.copyMesh(mesh));
        mesh.isVisible = false;
        ghost.replaced.push(mesh);
      } else if (mesh.material) ghost.live.push({ mesh, base: mesh.visibility, shown: mesh.visibility });
    }
    if (!ghost.parts.length && !ghost.copies.length && !ghost.live.length) return;
    batch?.setHidden(id, true);
    this.ghosts.set(id, ghost);
  }

  removeGhost(id) {
    const ghost = this.ghosts.get(id);
    this.ghosts.delete(id);
    ghost.batch?.setHidden(id, false);
    for (const part of ghost.parts) this.batch.remove(part);
    for (const mesh of ghost.copies) {
      this.renderer.shadowGenerator.removeShadowCaster(mesh, false);
      mesh.dispose(false, false);
    }
    for (const mesh of ghost.replaced) if (!mesh.isDisposed()) mesh.isVisible = true;
    for (const part of ghost.live) if (!part.mesh.isDisposed() && part.mesh.visibility === part.shown) part.mesh.visibility = part.base;
  }

  copyMesh(instance) {
    const source = instance.sourceMesh;
    const mesh = new Mesh(`see_through_${source.name}`, this.scene);
    source.geometry.applyToMesh(mesh);
    mesh.material = this.batch.materialFor(source.material);
    mesh.isPickable = false;
    mesh.receiveShadows = source.receiveShadows;
    mesh.parent = instance.parent;
    mesh.position.copyFrom(instance.position);
    mesh.rotation.copyFrom(instance.rotation);
    mesh.rotationQuaternion = instance.rotationQuaternion?.clone() ?? null;
    mesh.scaling.copyFrom(instance.scaling);
    const { shadowGenerator } = this.renderer;
    if (shadowGenerator.getShadowMap().renderList.includes(source)) shadowGenerator.addShadowCaster(mesh, false);
    return mesh;
  }

  /* ---------------- 地形 ---------------- */
  /** 主人公より手前で画面に入る範囲（主人公からの距離） */
  viewReach() {
    return this.camera.radius * 1.1 + 4;
  }

  /** 足元より低くない地形のマス（水面は除く）に、足元の高さの板を敷く。範囲か高さが変わったときだけ作り直す */
  updateSection() {
    const { cut, section, factory } = this;
    section.setEnabled(cut.strength > 0);
    if (cut.strength <= 0) return;
    const y = cut.floor - GROUND_KEEP - 0.02; // 足元と同じ高さの地面とは重ねない
    const reach = this.viewReach();
    const low = (axis) => Math.floor((cut.focus[axis] - reach) / SECTION_SNAP) * SECTION_SNAP;
    const high = (axis) => Math.ceil((cut.focus[axis] + reach) / SECTION_SNAP) * SECTION_SNAP;
    const [x0, x1, z0, z1] = [low('x'), high('x'), low('z'), high('z')];
    const key = [x0, x1, z0, z1, y.toFixed(2)].join(',');
    if (key === this.sectionKey) return;
    this.sectionKey = key;
    const positions = [];
    const indices = [];
    for (let x = x0; x <= x1; x += 1) {
      let from = null; // 続いているマスは1枚の細長い板にまとめる
      for (let z = z0; z <= z1 + 1; z += 1) {
        const inside = z <= z1 && factory.terrainLevel(x, z) + (factory.terrainSlope(x, z) < 0 ? 0 : 1) > y && !factory.isWaterCell(x, z);
        if (inside && from === null) from = z;
        if (inside || from === null) continue;
        const base = positions.length / 3;
        positions.push(x, y, from, x + 1, y, from, x + 1, y, z, x, y, z);
        indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
        from = null;
      }
    }
    section.setEnabled(indices.length > 0);
    if (!indices.length) return;
    const data = new VertexData();
    data.positions = positions;
    data.indices = indices;
    data.normals = positions.map((_, i) => (i % 3 === 1 ? 1 : 0));
    data.applyToMesh(section);
  }

  updateTerrain(step, subject) {
    const { cut } = this;
    // 半透明用のシェーダーの用意ができるまでは、地形を抜き始めない（初めて透かすときに、一瞬穴があかないように）
    const ready = cut.strength > 0 || (this.terrainGhosts.size > 0 && [...this.terrainGhosts.values()].map((copy) => copy.isReady(true)).every(Boolean));
    cut.strength = Math.min(1, Math.max(0, cut.strength + (!this.terrainBlocked ? -step : ready ? step : 0)));
    if (subject && !subject.terrain) cut.strength = 0; // 洞窟に入ったら、フェードを待たずに任せる
    this.updateSection();
    const wanted = new Set();
    if (cut.strength > 0 || this.terrainBlocked) {
      const reach = this.viewReach();
      const [x0, x1, z0, z1] = [cut.focus.x - reach, cut.focus.x + reach, cut.focus.z - reach, cut.focus.z + reach];
      for (const { mesh } of this.renderer.terrainStreamer.near.values()) {
        if (!mesh || mesh.isDisposed()) continue;
        const { minimumWorld: low, maximumWorld: high } = mesh.getBoundingInfo().boundingBox;
        if (low.x < x1 && high.x > x0 && low.z < z1 && high.z > z0) wanted.add(mesh);
      }
    }
    for (const [mesh, copy] of this.terrainGhosts) {
      if (wanted.has(mesh)) continue;
      copy.dispose(false, false);
      this.terrainGhosts.delete(mesh);
    }
    for (const mesh of wanted) {
      if (this.terrainGhosts.has(mesh)) continue;
      const copy = new Mesh('terrain_see_through', this.scene);
      mesh.geometry.applyToMesh(copy);
      copy.material = this.terrainMaterial;
      copy.isPickable = false;
      copy.receiveShadows = true;
      copy.freezeWorldMatrix();
      this.terrainGhosts.set(mesh, copy);
    }
  }
}
