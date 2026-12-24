/**
 * seeThrough.js
 * カメラと主人公（乗っている間は乗り物）の間にある建物と地形を半透明にする（描画のみ）。
 * カメラは建物や地形をよけず、間に入った物の方を透かす。
 *
 * - 建物: 主人公の体の数か所からカメラへ線を引き、通るマスの設備・壁・屋根を1つずつ透かす。
 *   設備はまとめ描き（thin instance）なので、透かす物だけをまとめ描きから抜き、同じ形の半透明メッシュを代わりに出す。
 *   線はメッシュではなくマス目で調べる（設備が何千あっても、調べるのは線が通るマスだけ）。
 * - 地形: チャンク（大きな1枚のメッシュ）なので、主人公の周りだけを透かす。ふつうの地形からその範囲を抜き、
 *   同じ形の半透明メッシュで範囲の中だけを描く。
 */
import { edgeKeyBetween } from '../systems/walls.js';

const { BaseTexture, MaterialPluginBase, Mesh, InstancedMesh, Quaternion, StandardMaterial, Color3, Vector3, VertexData } = BABYLON;

/** 線を引く体の点: 横（ブロック）と、足元から頭までの割合 */
const BODY_SIDES = [-0.45, 0, 0.45];
const BODY_HEIGHTS = [0.15, 0.6, 1.05];
/** 間にある物を調べる間隔（秒） */
const SCAN_SECONDS = 0.05;
/** 足元の地面を抜かないよう、足元からこの高さより上の地形だけを透かす */
const GROUND_KEEP = 0.3;
/** 山の中の断面を敷く範囲（主人公とカメラを囲む四角からの余白、ブロック）と色 */
const SECTION_MARGIN = 12;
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

/** 地形のマテリアルに「主人公の周りの抜き」を足す。ghost: false は範囲の外だけ、true は範囲の中だけを描く */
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
        { name: 'cutCamera', size: 3, type: 'vec3' },
        { name: 'cutShape', size: 4, type: 'vec4' },
      ],
      fragment: 'uniform vec3 cutFocus;\nuniform vec3 cutCamera;\nuniform vec4 cutShape;',
    };
  }

  bindForSubMesh(uniformBuffer) {
    const { focus, camera, radius, strength, floor, opacity } = this.cut;
    uniformBuffer.updateFloat3('cutFocus', focus.x, focus.y, focus.z);
    uniformBuffer.updateFloat3('cutCamera', camera.x, camera.y, camera.z);
    uniformBuffer.updateFloat4('cutShape', radius, strength, floor, opacity);
  }

  getCustomCode(shaderType) {
    if (shaderType !== 'fragment') return null;
    return {
      // 主人公とカメラを結ぶ線からの近さ（0〜1）。カメラに近いほど細くし、画面ではどこも同じ大きさの円にする
      CUSTOM_FRAGMENT_DEFINITIONS: `
float terrainCut(vec3 p) {
  vec3 axis = cutCamera - cutFocus;
  float t = dot(p - cutFocus, axis) / dot(axis, axis);
  if (cutShape.y <= 0.0 || t <= 0.0 || t >= 1.0 || p.y < cutShape.z) return 0.0;
  float r = cutShape.x * (1.0 - t);
  return 1.0 - smoothstep(r * 0.7, r, length(p - cutFocus - axis * t));
}`,
      CUSTOM_FRAGMENT_MAIN_BEGIN: `
#ifdef TERRAIN_CUT_GHOST
if (terrainCut(vPositionW) <= 0.0) discard;
#else
if (terrainCut(vPositionW) > 0.0) discard;
#endif`,
      CUSTOM_FRAGMENT_BEFORE_FRAGCOLOR: `
#ifdef TERRAIN_CUT_GHOST
color.a = mix(1.0, cutShape.w, terrainCut(vPositionW) * cutShape.y);
#endif`,
    };
  }
}

export class SeeThrough {
  /**
   * @param {BABYLON.Scene} scene
   * @param {object} deps { renderer, factory, config: { opacity, fadeSeconds, terrainRadius } }
   */
  constructor(scene, { renderer, factory, config }) {
    this.scene = scene;
    this.renderer = renderer;
    this.factory = factory;
    this.config = config;
    /** 設備ID → 透かしている建物 */
    this.ghosts = new Map();
    /** 元のマテリアル → 半透明用の写し */
    this.materials = new Map();
    this.blockers = new Set();
    this.scanIn = 0;
    this.terrainBlocked = false;
    this.terrainGhosts = new Map();
    this.cut = { focus: new Vector3(), camera: new Vector3(), radius: config.terrainRadius, strength: 0, floor: 0, opacity: config.opacity };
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
    this.scene.activeCamera.getViewMatrix(); // カメラの今の位置を計算させる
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
  scan({ position, height, terrain }) {
    this.blockers.clear();
    this.terrainBlocked = false;
    this.checksTerrain = terrain;
    const eye = this.scene.activeCamera.globalPosition;
    const dx = eye.x - position.x;
    const dz = eye.z - position.z;
    const flat = Math.hypot(dx, dz) || 1;
    for (const side of BODY_SIDES) {
      for (const ratio of BODY_HEIGHTS) {
        const from = new Vector3(position.x - (dz / flat) * side, position.y + height * ratio, position.z + (dx / flat) * side);
        this.trace(from, eye);
      }
    }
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
      for (const mesh of ghost.copies) mesh.visibility = ghost.alpha;
      for (const part of ghost.live) {
        // animate が濃さを変える部品（炉の口の光など）は、その値に掛ける
        if (part.mesh.visibility !== part.shown) part.base = part.mesh.visibility;
        part.shown = part.base * ghost.alpha;
        part.mesh.visibility = part.shown;
        part.shown = part.mesh.visibility;
      }
    }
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
    const ghost = { entry, batch, alpha: 1, copies: [], live: [], replaced: [] };
    for (const { source, matrix } of batch?.partsOf(id) ?? []) ghost.copies.push(this.copyMesh(source, matrix));
    for (const mesh of root.getChildMeshes?.(false) ?? []) {
      if (mesh instanceof InstancedMesh) {
        // インスタンスは1つだけ濃さを変えられないので、写しと入れ替える
        if (!mesh.isVisible) continue;
        const copy = this.copyMesh(mesh.sourceMesh, null);
        copy.parent = mesh.parent;
        copy.position.copyFrom(mesh.position);
        copy.rotation.copyFrom(mesh.rotation);
        copy.rotationQuaternion = mesh.rotationQuaternion?.clone() ?? null;
        copy.scaling.copyFrom(mesh.scaling);
        mesh.isVisible = false;
        ghost.replaced.push(mesh);
        ghost.copies.push(copy);
      } else if (mesh.material) ghost.live.push({ mesh, base: mesh.visibility, shown: mesh.visibility });
    }
    if (!ghost.copies.length && !ghost.live.length) return;
    batch?.setHidden(id, true);
    this.ghosts.set(id, ghost);
  }

  removeGhost(id) {
    const ghost = this.ghosts.get(id);
    this.ghosts.delete(id);
    ghost.batch?.setHidden(id, false);
    for (const mesh of ghost.copies) {
      this.renderer.shadowGenerator.removeShadowCaster(mesh, false);
      mesh.dispose(false, false);
    }
    for (const mesh of ghost.replaced) if (!mesh.isDisposed()) mesh.isVisible = true;
    for (const part of ghost.live) if (!part.mesh.isDisposed() && part.mesh.visibility === part.shown) part.mesh.visibility = part.base;
  }

  copyMesh(source, matrix) {
    const mesh = new Mesh(`see_through_${source.name}`, this.scene);
    source.geometry.applyToMesh(mesh); // 形は元と共有する
    mesh.material = this.materialFor(source.material);
    mesh.isPickable = false; // 選ぶ・撤去の判定は、マス目と元のメッシュで行う
    mesh.receiveShadows = source.receiveShadows;
    if (matrix) {
      mesh.rotationQuaternion = new Quaternion();
      matrix.decompose(mesh.scaling, mesh.rotationQuaternion, mesh.position);
      mesh.freezeWorldMatrix();
    }
    const { shadowGenerator } = this.renderer;
    if (shadowGenerator.getShadowMap().renderList.includes(source)) shadowGenerator.addShadowCaster(mesh, false);
    return mesh;
  }

  materialFor(source) {
    let material = this.materials.get(source);
    if (!material) {
      material = cloneMaterial(source);
      this.materials.set(source, material);
    }
    return material;
  }

  /* ---------------- 地形 ---------------- */
  /** 足元より低くない地形のマス（水面は除く）に、足元の高さの板を敷く。主人公かカメラのマスが変わったときだけ作り直す */
  updateSection() {
    const { cut, section, factory } = this;
    section.setEnabled(cut.strength > 0);
    if (cut.strength <= 0) return;
    const y = cut.floor - GROUND_KEEP - 0.02; // 足元と同じ高さの地面とは重ねない
    const low = (axis) => Math.floor(Math.min(cut.focus[axis], cut.camera[axis])) - SECTION_MARGIN;
    const high = (axis) => Math.floor(Math.max(cut.focus[axis], cut.camera[axis])) + SECTION_MARGIN;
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
    if (subject) {
      const { position, height } = subject;
      cut.focus.set(position.x, position.y + height * 0.6, position.z);
      cut.floor = position.y + GROUND_KEEP;
    }
    cut.camera.copyFrom(this.scene.activeCamera.globalPosition);
    cut.strength = Math.min(1, Math.max(0, cut.strength + (this.terrainBlocked ? step : -step)));
    if (subject && !subject.terrain) cut.strength = 0; // 洞窟に入ったら、フェードを待たずに任せる
    this.updateSection();
    const wanted = new Set();
    if (cut.strength > 0) {
      const margin = cut.radius;
      const [x0, x1] = [Math.min(cut.focus.x, cut.camera.x) - margin, Math.max(cut.focus.x, cut.camera.x) + margin];
      const [z0, z1] = [Math.min(cut.focus.z, cut.camera.z) - margin, Math.max(cut.focus.z, cut.camera.z) + margin];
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
