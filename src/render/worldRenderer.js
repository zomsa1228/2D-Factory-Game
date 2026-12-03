/**
 * worldRenderer.js
 * ワールドの描画（GPU側の担当）。シミュレーションの状態を読み取って3Dモデルに反映する。
 * ここではゲームのルールを変更しない（仕様2-3・24-1）。
 *
 * 描画軽量化（仕様24-2）としてプロトタイプで行うこと:
 * - 設備モデルは部品を1メッシュに結合（modelKit.js）、色は頂点カラーで共通マテリアル1つ
 * - 木・岩はインスタンス、草花は thin instance（同じ形状の共有）
 * - 地形は1メッシュ
 * - 描画解像度（main.js の setHardwareScalingLevel、画素密度に上限あり）
 *
 * 見た目（仕様6）: 暖かい日差しと青みの環境光、硬めの影、軽いコントラストと周辺減光。
 * ライティング・影の方式は仕様27で未確定のため、ここでの設定はすべて仮。
 */
import { MaterialLibrary } from './primitives.js';
import { BUILDING_MODEL_FACTORIES, buildDecorationPrototypes, buildOreNodeModel, buildPlayerModel } from './models.js';
import { vertexColorMaterial } from './modelKit.js';
import { TerrainStreamer, createHeightFunction, createNoise, CHUNK_CELLS, LAKE_DEPTH } from './terrain.js';
import { createSeededRandom } from '../core/random.js';
import { footprintCells, footprintCenter, rotatedSize, BuildGrid } from '../world/buildGrid.js';
import { TransportModels, BeltItemRenderer } from './transportModels.js';
import { POWER_MODEL_FACTORIES, buildWireModel, buildNoPowerMarker, buildPowerConnectorModel, wireCurve } from './powerModels.js';
import { connectorPoint, isPowerDef } from '../systems/power.js';
import { STORAGE_MODEL_FACTORIES } from './storageModels.js';
import { slopeArrow, slopeCode, slopeHeight } from '../world/slopeShape.js';
import { FoundationRenderer, STRUCTURE_MODEL_FACTORIES, buildGenericModel } from './structureModels.js';
import { VEHICLE_MODEL_FACTORIES } from './vehicleModels.js';
import { RailRenderer, createRoadRenderer, RAIL_MODEL_FACTORIES, buildLocomotiveModel, buildWagonModel, buildPassengerLocoModel, buildCoachModel } from './railModels.js';
import { FLUID_MODEL_FACTORIES, buildFluidSourceModel } from './fluidModels.js';
import { PipeRenderer } from './pipeModels.js';
import { PRODUCTION_MODEL_FACTORIES } from './productionModels.js';
import { shapeKind, worldPorts, groundCells, buildingCells, portOutsideCell, itemEnds } from '../systems/shapes.js';
import { DIRS } from '../world/directions.js';
import { StatusLamps, StopMarkings } from './statusLamps.js';
import { VehicleDockArrows, dockArrowsAround, trackTerminalArrows } from './vehicleDockArrows.js';
import { ModelInstancer, freezeStatic, unfreezeStatic, CulledThinInstances } from './modelInstancing.js';

const { Color3, Color4, Vector3, HemisphericLight, DirectionalLight, ShadowGenerator, MeshBuilder, Matrix, Quaternion, StandardMaterial, ColorCurves, TransformNode, Mesh } = BABYLON;

/** 拡大 scale・Y軸回転 angle・位置 (x,y,z) の行列を values[offset..] に書く（Matrix.Compose と同じ並び。木・草を大量に並べる用） */
function writeYawMatrix(values, offset, x, y, z, scale, angle) {
  const c = Math.cos(angle) * scale;
  const s = Math.sin(angle) * scale;
  values[offset] = c; values[offset + 1] = 0; values[offset + 2] = -s; values[offset + 3] = 0;
  values[offset + 4] = 0; values[offset + 5] = scale; values[offset + 6] = 0; values[offset + 7] = 0;
  values[offset + 8] = s; values[offset + 9] = 0; values[offset + 10] = c; values[offset + 11] = 0;
  values[offset + 12] = x; values[offset + 13] = y; values[offset + 14] = z; values[offset + 15] = 1;
}

/** ワールドの向きベクトルを、回転 r の設備のローカル座標へ戻す */
function rotateToLocal(x, z, rotation) {
  let vx = x;
  let vz = z;
  for (let i = 0; i < ((4 - (rotation % 4)) % 4); i += 1) {
    const nx = vz;
    const nz = -vx;
    vx = nx;
    vz = nz;
  }
  return { x: vx, z: vz };
}

export class WorldRenderer {
  constructor(scene, gameData) {
    this.scene = scene;
    this.data = gameData;
    this.materials = new MaterialLibrary(scene);

    /** 設備ID → { model, def } */
    this.buildingModels = new Map();
    /** 鉱床ID → model */
    this.nodeModels = new Map();
    /** セル → そのセルに生えている草花（設備を置いたら隠す） */
    this.groundCoverByCell = new Map();

    this.setupEnvironment();
    // 同じ種類の設備の動かない部品を1回でまとめて描く（2026-12-03 FPS改善）
    this.instancer = new ModelInstancer(scene);
    this.transportModels = new TransportModels(scene, gameData, this.shadowGenerator);
    this.beltItems = new BeltItemRenderer(scene, gameData, gameData.config.rendering.maxBeltItemsDrawn ?? 6000);
    this.foundations = new FoundationRenderer(scene);
    this.foundations.defOf = (typeId) => gameData.buildings.get(typeId);
    this.rails = new RailRenderer(scene);
    this.roads = createRoadRenderer(scene);
    this.pipes = new PipeRenderer(scene, gameData);
    /** 列車ID → { cars: [model], train } */
    this.trainModels = new Map();
    /** 車両ID → { model, vehicle } */
    this.vehicleModels = new Map();
    /** 土台がある（草花を隠したままにする）セルか。main から設定 */
    this.isFloorCell = () => false;
    /** セルの地面の高さ（地形＋土台）。main から設定 */
    this.groundLevelAt = () => 0;
    /** 点の地面の表面の高さ（坂では小数）。main から設定 */
    this.surfaceAt = (x, z) => this.groundLevelAt(Math.floor(x), Math.floor(z));
    /** 木のID → インスタンス */
    this.treeInstances = new Map();
    /** 切り倒した木か（main から設定） */
    this.isTreeCut = () => false;
    /** 草花を生やさないセルか（設備・木・岩・鉱床がある。main から設定） */
    this.isCoverBlocked = () => false;
    this.noPowerMarker = buildNoPowerMarker(scene);
    this.noPowerMarker.setEnabled(true);
    this.noPowerMarker.thinInstanceSetBuffer('matrix', new Float32Array(16), 16, false);
    this.noPowerMarker.thinInstanceCount = 0;
    this.statusLamps = new StatusLamps(scene, gameData);
    this.stopMarkings = new StopMarkings(scene);
    this.vehicleDockArrows = new VehicleDockArrows(scene);
  }

  /* ---------------- 環境（空・光・影・色調） ---------------- */
  setupEnvironment() {
    const scene = this.scene;
    scene.clearColor = Color4.FromHexString('#b4c6cfff');
    scene.ambientColor = new Color3(0.25, 0.27, 0.3);

    // 空からの青みのある環境光と、地面からの暖かい照り返し
    const hemi = new HemisphericLight('sky_light', new Vector3(0, 1, 0), scene);
    hemi.intensity = 0.7;
    hemi.diffuse = Color3.FromHexString('#d8e4ee');
    hemi.groundColor = Color3.FromHexString('#7d6a55');
    hemi.specular = Color3.Black();

    // 暖色の太陽。南東の上空から差し、南（手前）向きの面が明るくなる
    const sun = new DirectionalLight('sun_light', new Vector3(0.45, -1, 0.7), scene);
    sun.position = new Vector3(10, 60, -40);
    sun.intensity = 1.1;
    sun.diffuse = Color3.FromHexString('#fff6e8');
    sun.specular = Color3.FromHexString('#fff0d4');

    // 影: 輪郭がくっきりしつつ、ギザギザしないPCF（仮: 品質は中）
    // 影の画像の大きさ: スマホは 1024（2026-12-03 FPS改善。config.rendering.shadowMapSize / shadowMapSizeMobile）
    const isMobileDevice = Boolean(window.matchMedia?.('(pointer: coarse)').matches);
    const shadowMapSize = (isMobileDevice ? this.data.config.rendering?.shadowMapSizeMobile : this.data.config.rendering?.shadowMapSize) ?? 2048;
    this.shadowGenerator = new ShadowGenerator(shadowMapSize, sun);
    this.shadowGenerator.usePercentageCloserFiltering = true;
    this.shadowGenerator.filteringQuality = ShadowGenerator.QUALITY_MEDIUM;
    this.shadowGenerator.bias = 0.0012;
    this.shadowGenerator.normalBias = 0.015;
    this.shadowGenerator.setDarkness(0.35);
    // 影はカメラの見ている所の周り（一定の大きさ）だけに付ける。太陽の位置は updateStreaming で追従させる
    const isMobile = Boolean(window.matchMedia?.('(pointer: coarse)').matches);
    sun.autoUpdateExtends = false;
    sun.shadowFrustumSize = (isMobile ? this.data.config.rendering?.shadowSizeMobile : this.data.config.rendering?.shadowSize) ?? 110;
    sun.shadowMinZ = 1;
    sun.shadowMaxZ = 320;
    this.sun = sun;

    // 色調: 少し強いコントラストと彩度、周辺を少し暗く
    const imageProcessing = scene.imageProcessingConfiguration;
    imageProcessing.contrast = 1.12;
    imageProcessing.exposure = 1.04;
    imageProcessing.colorCurvesEnabled = true;
    const curves = new ColorCurves();
    curves.globalSaturation = -12;
    curves.shadowsHue = 220;
    curves.shadowsDensity = 12;
    curves.shadowsSaturation = 20;
    imageProcessing.colorCurves = curves;
    imageProcessing.vignetteEnabled = true;
    imageProcessing.vignetteWeight = 1.6;
    imageProcessing.vignetteStretch = 0.4;
    imageProcessing.vignetteColor = new Color4(0.1, 0.12, 0.16, 0);
  }

  /** モデル内のメッシュを影を落とす物として登録する */
  addShadowCaster(node) {
    const meshes = node.getChildMeshes ? node.getChildMeshes(false) : [];
    for (const mesh of meshes) {
      if (mesh.metadata?.noShadow) continue;
      this.shadowGenerator.addShadowCaster(mesh, false);
    }
  }

  /* ---------------- 地形 ---------------- */
  buildTerrain(worldConfig, worldLayout) {
    const scene = this.scene;
    const { sizeX, sizeZ } = worldConfig;
    const border = worldLayout.borderWidth;
    const hubDef = this.data.buildings.get('hub');
    const hubCenter = footprintCenter(worldLayout.hub.x, worldLayout.hub.z, hubDef.size, 0);
    const rendering = this.data.config.rendering ?? {};
    const mobile = Boolean(window.matchMedia?.('(pointer: coarse)').matches);
    const pick = (key, fallback) => (mobile ? rendering[`${key}Mobile`] : undefined) ?? rendering[key] ?? fallback;

    this.worldConfig = worldConfig;
    this.worldLayout = worldLayout;
    this.chunkedWorld = worldLayout.chunked ? worldLayout.world : null;
    this.terrainMap = worldLayout.terrain ?? null;
    this.foundations.terrainLevelAt = (x, z) => this.terrainMap?.level(x, z) ?? 0;
    this.heightAt = createHeightFunction(worldConfig, border);
    this.hubCenter = hubCenter;
    this.terrainSource = this.createTerrainSource(worldConfig, worldLayout, hubCenter);
    this.terrainStreamer = new TerrainStreamer(scene, this.terrainSource, {
      nearDistance: pick('terrainNearDistance', 170),
      farDistance: pick('terrainFarDistance', 620),
      farStep: pick('terrainFarStep', 4),
      shadowGenerator: this.shadowGenerator,
      shadowDistance: pick('terrainShadowDistance', 70),
    });
    this.decorationDistance = pick('decorationDistance', 130);
    this.groundCoverDistance = pick('groundCoverDistance', 80);
    this.setupFog(this.terrainStreamer.farDistance, rendering);

    // 建築用の不可視の地面（ポインター位置からセルを求めるための当たり判定）
    // 無限ワールド（大きさ Infinity）は、見ている所に付いて動く広い板にする（updateStreaming で動かす）
    this.pickGroundFollows = !Number.isFinite(sizeX) || !Number.isFinite(sizeZ);
    const pickWidth = this.pickGroundFollows ? 4000 : sizeX + 400;
    const pickDepth = this.pickGroundFollows ? 4000 : sizeZ + 400;
    this.pickGround = MeshBuilder.CreateGround('pick_ground', { width: pickWidth, height: pickDepth }, scene);
    if (this.pickGroundFollows) this.pickGround.position.set(hubCenter.x, 0, hubCenter.z);
    else this.pickGround.position.set(sizeX / 2, 0, sizeZ / 2);
    this.pickGround.isVisible = false;
    this.pickGround.isPickable = true;

    this.decorationPrototypes = buildDecorationPrototypes(scene);
    this.gridBorder = border;
    this.gridSize = { x: sizeX, z: sizeZ };
    this.gridLines = null;
    this.gridVisible = false;

    // 小さいワールドは、生成済みの木・岩・鉱床をチャンクごとに分けておく
    this.legacyBuckets = null;
    if (!worldLayout.chunked) {
      const buckets = new Map();
      const add = (kind, item, x, z) => {
        const key = TerrainStreamer.key(Math.floor(x / CHUNK_CELLS), Math.floor(z / CHUNK_CELLS));
        if (!buckets.has(key)) buckets.set(key, { decorations: [], nodes: [] });
        buckets.get(key)[kind].push(item);
      };
      for (const decoration of worldLayout.decorations) add('decorations', decoration, decoration.x, decoration.z);
      for (const node of worldLayout.resourceNodes) add('nodes', node, node.x, node.z);
      this.legacyBuckets = buckets;
      this.hillForest = this.createHillForest(worldConfig);
    } else {
      this.hillForest = [];
    }
    for (const variants of [this.decorationPrototypes.tree, this.decorationPrototypes.rock]) {
      for (const mesh of variants) {
        mesh.receiveShadows = true;
        mesh.thinInstanceSetBuffer('matrix', new Float32Array(16), 16, false);
        mesh.thinInstanceCount = 0;
        // 岩は小さく数が多い（数千個）ので影を落とさない（2026-12-03 FPS改善。影の描画が約半分になる）
        if (variants !== this.decorationPrototypes.rock) this.shadowGenerator.addShadowCaster(mesh, false);
      }
    }
    this.groundCoverMeshes = [...this.decorationPrototypes.grass, ...this.decorationPrototypes.flower];
    // 画面に入る木・岩・草花だけを描く（フラスタムカリング。2026-12-03）。半径は1本の大きさの目安
    this.culledDecorations = new Map();
    const cullRadius = [[this.decorationPrototypes.tree, 1.6], [this.decorationPrototypes.rock, 0.7], [this.decorationPrototypes.grass, 0.35], [this.decorationPrototypes.flower, 0.35]];
    for (const [meshes, radius] of cullRadius) for (const mesh of meshes) this.culledDecorations.set(mesh, new CulledThinInstances(mesh, radius));
    this.cullFrame = 0;
    this.lastCullMatrix = null;

    this.streamCenter = { x: hubCenter.x, z: hubCenter.z };
    // 起動時の地形づくりは main の prepareWorld で少しずつ行う（読み込みバーを進めるため）。ここでは計画だけ
    this.terrainStreamer.update(hubCenter.x, hubCenter.z, 0);
  }

  /** 地形メッシュ（terrain.js）に渡す、ワールドの種類に依らない問い合わせ */
  createTerrainSource(worldConfig, worldLayout, hubCenter) {
    const border = worldLayout.borderWidth;
    const { sizeX, sizeZ } = worldConfig;
    const heightAt = this.heightAt;
    const terrain = worldLayout.terrain;
    const world = worldLayout.chunked ? worldLayout.world : null;
    const patchNoise = createNoise(worldConfig.seed + 21);
    const inner = (x, z) => x >= border && z >= border && x < sizeX - border && z < sizeZ - border;
    const hill = (x, z) => heightAt(x + 0.5, z + 0.5);
    const scratch = { level: 0, biome: 0, lake: 0, height: 0 };
    const topAt = (x, z) => {
      if (!inner(x, z)) return hill(x, z);
      if (!terrain) return 0;
      return terrain.isLake(x, z) ? -LAKE_DEPTH : terrain.level(x, z);
    };
    const biomeAt = (x, z) => {
      if (!terrain || !terrain.inside(x, z)) return 0;
      return world ? world.biomeIndexAt(x, z) : terrain.biomeIndex[terrain.index(x, z)];
    };
    return {
      sizeX,
      sizeZ,
      border,
      hubCenter,
      biomes: this.data.biomes ?? terrain?.biomes ?? [],
      plainsIndex: Math.max(0, (this.data.biomes ?? []).findIndex((biome) => biome.id === 'plains')),
      topAt,
      biomeAt,
      // 遠景はチャンクを作らずに、生成の式から直接求める（巨大ワールド）
      fastTopAt: world
        ? (x, z) => {
          if (!inner(x, z)) return hill(x, z);
          world.computeCell(x, z, scratch);
          return scratch.lake ? -LAKE_DEPTH : scratch.level;
        }
        : topAt,
      fastBiomeAt: world ? (x, z) => (world.inside(x, z) ? world.computeCell(x, z, scratch).biome : 0) : biomeAt,
      // 斜面（巨大ワールドだけ）。上る向き 0〜3、なければ -1
      slopeAt: world ? (x, z) => (inner(x, z) ? world.slopeAt(x, z) : -1) : null,
      fastSlopeAt: world ? (x, z) => (inner(x, z) ? world.slopeDirAt(x, z) : -1) : null,
      patch: (x, z) => patchNoise(x * 0.09, z * 0.09),
    };
  }

  /** 遠景を霧で溶かす（遠さが分かり、地形の切れ目も見えない） */
  setupFog(farDistance, rendering) {
    const scene = this.scene;
    scene.fogMode = BABYLON.Scene.FOGMODE_LINEAR;
    const clear = scene.clearColor;
    scene.fogColor = new Color3(clear.r, clear.g, clear.b);
    scene.fogStart = rendering.fogStart ?? farDistance * 0.35;
    scene.fogEnd = rendering.fogEnd ?? farDistance * 0.92;
  }

  /**
   * カメラが見ている所に合わせて、地形・木・岩・鉱床・草を出し入れする（毎フレーム）
   * @param {BABYLON.Camera} camera
   */
  updateStreaming(camera, deltaSeconds) {
    if (!this.terrainStreamer || !camera) return;
    const target = camera.target ?? camera.getTarget?.();
    if (!target) return;
    // 画面の奥の方が広く映るので、見ている点より少し奥を中心にする
    const fx = target.x - camera.position.x;
    const fz = target.z - camera.position.z;
    const length = Math.hypot(fx, fz);
    const ahead = length > 0.01 ? Math.min(60, (camera.radius ?? 40) * 0.9) : 0;
    const cx = target.x + (length > 0.01 ? (fx / length) * ahead : 0);
    const cz = target.z + (length > 0.01 ? (fz / length) * ahead : 0);
    this.streamCenter.x = cx;
    this.streamCenter.z = cz;
    if (this.pickGroundFollows) {
      // 板の端に近づいたら付け直す（毎フレーム動かすと当たり判定の作り直しが増える）
      const ground = this.pickGround.position;
      if (Math.abs(ground.x - cx) > 800 || Math.abs(ground.z - cz) > 800) ground.set(Math.round(cx), 0, Math.round(cz));
    }
    this.terrainStreamer.update(cx, cz, this.streamBudgetMs ?? 4);
    this.decorationTimer = (this.decorationTimer ?? 0) - deltaSeconds;
    if (this.decorationTimer <= 0) {
      this.decorationTimer = 0.3;
      this.terrainStreamer.updateShadowCasters();
      this.refreshDecorations(false);
    }
    this.cullDecorations();
    // 影は見ている所の周りだけ（広いワールドでも影の細かさを保つ）
    if (this.sun) {
      const dir = this.sun.direction;
      this.sun.position.set(target.x - dir.x * 120, target.y - dir.y * 120, target.z - dir.z * 120);
    }
  }

  /**
   * 木・岩・草花のうち画面に入るものを選び直す（フラスタムカリング。2026-12-03）。
   * カメラが動いたとき（動き続けている間は3フレームに1回）と、木を切る・草花を隠したときだけ行う
   */
  cullDecorations() {
    if (!this.culledDecorations) return;
    this.cullFrame += 1;
    const transform = this.scene.getTransformMatrix();
    const m = transform.m;
    let moved = !this.lastCullMatrix;
    if (!moved) for (let i = 0; i < 16; i += 1) if (Math.abs(m[i] - this.lastCullMatrix[i]) > 1e-4) { moved = true; break; }
    let dirty = false;
    for (const culled of this.culledDecorations.values()) if (culled.dirty) { dirty = true; break; }
    if (!dirty && (!moved || (this.lastCullMatrix && this.cullFrame % 3 !== 0))) return;
    this.lastCullMatrix = Float32Array.from(m);
    const planes = BABYLON.Frustum.GetPlanes(transform);
    // 余裕: 3フレーム分のカメラの動きと、画面のすぐ外から落ちる影
    for (const culled of this.culledDecorations.values()) culled.cull(planes, 6);
  }

  /** ワールドの中のチャンクのうち、中心から distance 以内のもの */
  worldChunksWithin(distance) {
    const list = this.terrainStreamer.chunksWithin(this.streamCenter.x, this.streamCenter.z, distance);
    if (this.chunkedWorld?.endless) return list; // 無限ワールドは負の番号のチャンクも中
    const maxX = Math.ceil(this.gridSize.x / CHUNK_CELLS);
    const maxZ = Math.ceil(this.gridSize.z / CHUNK_CELLS);
    return list.filter((c) => c.cx >= 0 && c.cz >= 0 && c.cx < maxX && c.cz < maxZ);
  }

  chunkContent(cx, cz) {
    if (this.chunkedWorld) {
      const chunk = this.chunkedWorld.chunk(cx, cz);
      return { decorations: chunk?.decorations ?? [], nodes: chunk?.nodes ?? [] };
    }
    return this.legacyBuckets.get(TerrainStreamer.key(cx, cz)) ?? { decorations: [], nodes: [] };
  }

  /**
   * 木・岩（障害物セル）・鉱床・草花を、見ている所の周りのチャンクだけ出す。
   * 木と岩は形ごとに thin instance でまとめて描く（仕様24-2）。木は画面上から選べる（木材の手採取）。
   */
  refreshDecorations(force = false) {
    const chunks = this.worldChunksWithin(this.decorationDistance);
    const signature = chunks.map((c) => TerrainStreamer.key(c.cx, c.cz)).sort().join('|');
    if (!force && signature === this.decorationSignature) return;
    this.decorationSignature = signature;
    const prototypes = this.decorationPrototypes;
    const entries = new Map();
    const entryOf = (mesh) => {
      if (!entries.has(mesh)) entries.set(mesh, { values: [], treeIds: [] });
      return entries.get(mesh);
    };
    const push = (mesh, x, y, z, scale, angle, treeId) => {
      const entry = entryOf(mesh);
      writeYawMatrix(entry.values, entry.treeIds.length * 16, x, y, z, scale, angle);
      entry.treeIds.push(treeId);
      return entry.treeIds.length - 1;
    };
    this.treeInstances = new Map();
    const shownNodes = new Set();
    for (const c of chunks) {
      const content = this.chunkContent(c.cx, c.cz);
      for (const decoration of content.decorations) {
        if (decoration.kind === 'tree' && this.isTreeCut(decoration.id)) continue;
        const variants = prototypes[decoration.kind];
        const variant = variants[(((decoration.x * 7 + decoration.z * 13) % variants.length) + variants.length) % variants.length]; // 負の座標でも 0 以上
        const index = push(variant, decoration.x + 0.5, decoration.y ?? 0, decoration.z + 0.5, decoration.scale, decoration.angle, decoration.kind === 'tree' ? decoration.id : null);
        if (decoration.kind === 'tree') this.treeInstances.set(decoration.id, { mesh: variant, index });
      }
      for (const node of content.nodes) {
        shownNodes.add(node.id);
        if (!this.nodeModels.has(node.id)) this.addResourceNodeModel(node);
      }
    }
    for (const tree of this.hillForest) push(tree.mesh, tree.x, tree.y, tree.z, tree.scale, tree.angle, null);
    for (const mesh of [...prototypes.tree, ...prototypes.rock]) {
      const entry = entries.get(mesh) ?? { values: [], treeIds: [] };
      const count = entry.treeIds.length;
      const pickable = entry.treeIds.some(Boolean);
      mesh.isPickable = pickable;
      if (pickable) {
        mesh.thinInstanceEnablePicking = true;
        mesh.metadata = { ...(mesh.metadata ?? {}), pickType: 'tree', treeIds: entry.treeIds };
      }
      // 全部の行列を渡し、画面に入るものだけを描く（treeIds は描く順に並べ直される）
      this.culledDecorations.get(mesh).setAll(entry.values, count, pickable ? entry.treeIds : null);
      mesh.isVisible = count > 0;
    }
    this.lastCullMatrix = null; // 次のフレームで選び直す
    // 鉱床のモデル: 遠くのものは隠す（作ったモデルは使い回す）。
    // 無限ワールドではどこまでも増えていくので、隠したモデルが多くなったら捨てる（近づけばまた作る）
    const pruneHidden = this.chunkedWorld?.endless && this.nodeModels.size > shownNodes.size + 160;
    for (const [id, model] of this.nodeModels) {
      if (shownNodes.has(id)) model.root.setEnabled(true);
      else if (pruneHidden) {
        model.root.dispose(false, false); // 材質は他の鉱床と共有なので残す
        this.nodeModels.delete(id);
      } else model.root.setEnabled(false);
    }
    this.refreshGroundCover();
  }

  /** 草むらと花（thin instance）。チャンクごとに同じ乱数で生やし、設備や土台のあるセルには出さない */
  refreshGroundCover() {
    const chunks = this.worldChunksWithin(this.groundCoverDistance);
    const border = this.gridBorder;
    const groups = [
      ...this.decorationPrototypes.grass.map((mesh) => ({ mesh, count: 138 })),
      ...this.decorationPrototypes.flower.map((mesh) => ({ mesh, count: 12 })),
    ];
    this.groundCoverByCell = new Map();
    const matrices = new Map(groups.map((group) => [group.mesh, { values: [], count: 0 }]));
    for (const c of chunks) {
      const random = createSeededRandom((this.worldConfig.seed + 77 + c.cx * 7919 + c.cz * 104729) >>> 0);
      for (const group of groups) {
        const list = matrices.get(group.mesh);
        for (let n = 0; n < group.count; n += 1) {
          const x = c.cx * CHUNK_CELLS + random() * CHUNK_CELLS;
          const z = c.cz * CHUNK_CELLS + random() * CHUNK_CELLS;
          const scale = 0.7 + random() * 0.8;
          const angle = random() * 6.28;
          const cellX = Math.floor(x);
          const cellZ = Math.floor(z);
          if (cellX < border || cellZ < border || cellX >= this.gridSize.x - border || cellZ >= this.gridSize.z - border) continue;
          if (this.isCoverBlocked(cellX, cellZ)) continue;
          if (Math.hypot(x - this.hubCenter.x, z - this.hubCenter.z) < 5) continue;
          if (this.terrainMap?.isLake(cellX, cellZ)) continue;
          let groundY = this.terrainMap?.level(cellX, cellZ) ?? 0;
          // 坂の上の草は坂の面に沿わせる
          const slope = this.terrainMap?.slopeAt?.(cellX, cellZ) ?? -1;
          if (slope >= 0) groundY += slopeHeight(slope, x - cellX, z - cellZ);
          writeYawMatrix(list.values, list.count * 16, x, groundY, z, scale, angle);
          const cellKey = BuildGrid.key(cellX, cellZ);
          if (!this.groundCoverByCell.has(cellKey)) this.groundCoverByCell.set(cellKey, []);
          this.groundCoverByCell.get(cellKey).push({ mesh: group.mesh, index: list.count, values: list.values, offset: list.count * 16 });
          list.count += 1;
        }
      }
    }
    for (const group of groups) {
      const list = matrices.get(group.mesh);
      this.culledDecorations.get(group.mesh).setAll(list.values, list.count);
      group.mesh.isVisible = list.count > 0;
    }
    this.lastCullMatrix = null;
  }

  /** ワールド外周の丘の上にも木を生やす（見た目だけ・小さいワールドのみ） */
  createHillForest(worldConfig) {
    const random = createSeededRandom(worldConfig.seed + 55);
    const trees = this.decorationPrototypes.tree;
    const extra = 18;
    const list = [];
    const target = Math.round(170 * Math.max(1, worldConfig.sizeX / 64));
    for (let tries = 0; tries < target * 6 && list.length < target; tries += 1) {
      const x = -extra + random() * (worldConfig.sizeX + extra * 2);
      const z = -extra + random() * (worldConfig.sizeZ + extra * 2);
      const height = this.heightAt(Math.floor(x) + 0.5, Math.floor(z) + 0.5);
      if (height < 0.6) continue; // 平地には置かない（建築範囲を空けておく）
      const mesh = trees[Math.floor(random() * trees.length)];
      list.push({ mesh, x, y: height - 0.05, z, scale: 0.8 + random() * 0.7, angle: random() * Math.PI * 2 });
    }
    return list;
  }

  /** 取り尽くした木を消す */
  removeTree(treeId) {
    const entry = this.treeInstances.get(treeId);
    if (!entry) return;
    this.culledDecorations.get(entry.mesh)?.setHidden(entry.index, true);
    this.treeInstances.delete(treeId);
  }

  /** 設備の置かれたセルの草花を隠す／戻す */
  setGroundCoverHidden(cells, hidden) {
    for (const cell of cells) {
      for (const entry of this.groundCoverByCell.get(BuildGrid.key(cell.x, cell.z)) ?? []) {
        this.culledDecorations?.get(entry.mesh)?.setHidden(entry.index, hidden);
      }
    }
  }

  addResourceNodeModel(node) {
    const random = createSeededRandom(node.x * 1000 + node.z);
    const model = node.resource === 'water' || node.resource === 'crude_oil'
      ? buildFluidSourceModel(this.scene, node.resource, node.purity, random)
      : buildOreNodeModel(this.scene, node.purity, random, node.resource);
    model.root.position.set(node.x + 1, node.y ?? 0, node.z + 1);
    for (const mesh of model.root.getChildMeshes()) {
      mesh.metadata = { pickType: 'node', nodeId: node.id };
      mesh.isPickable = true;
      mesh.receiveShadows = true;
    }
    this.addShadowCaster(model.root);
    this.nodeModels.set(node.id, model);
  }

  /**
   * 建築モードで表示するグリッド線。広いワールドでも軽いように、カーソルの周りだけ地面の高さに合わせて描く。
   * @param {number} centerX 中心セル
   * @param {number} centerZ
   * @param {number} offset 地面からの高さ（輸送設備の高さ指定）
   */
  updateGridPatch(centerX, centerZ, offset = 0) {
    const key = `${centerX},${centerZ},${offset}`;
    if (this.gridKey === key && this.gridLines) return;
    this.gridKey = key;
    this.gridLines?.dispose();
    const radius = 12;
    const border = this.gridBorder;
    const lines = [];
    const level = (x, z) => this.groundLevelAt(x, z) + offset + 0.03;
    for (let x = Math.max(border, centerX - radius); x < Math.min(this.gridSize.x - border, centerX + radius); x += 1) {
      for (let z = Math.max(border, centerZ - radius); z < Math.min(this.gridSize.z - border, centerZ + radius); z += 1) {
        if (this.terrainMap?.isLake(x, z)) continue;
        const y = level(x, z);
        lines.push([new Vector3(x, y, z), new Vector3(x + 1, y, z)]);
        lines.push([new Vector3(x, y, z), new Vector3(x, y, z + 1)]);
      }
    }
    if (!lines.length) {
      this.gridLines = null;
      return;
    }
    this.gridLines = MeshBuilder.CreateLineSystem('grid_lines', { lines }, this.scene);
    this.gridLines.color = new Color3(0.36, 0.55, 0.6);
    this.gridLines.alpha = 0.28;
    this.gridLines.isPickable = false;
    this.gridLines.isVisible = this.gridVisible;
  }

  setGridVisible(visible) {
    this.gridVisible = visible;
    if (this.gridLines) this.gridLines.isVisible = visible;
  }

  /* ---------------- プレイヤー ---------------- */
  createPlayer() {
    // 主人公は GLB を非同期で読み込む。読み込み後に影を登録する
    this.playerModel = buildPlayerModel(this.scene, {
      onReady: (meshes) => { for (const mesh of meshes) this.shadowGenerator.addShadowCaster(mesh, false); },
    });
    for (const mesh of this.playerModel.root.getChildMeshes()) mesh.isPickable = false;
    return this.playerModel;
  }

  /* ---------------- 設備 ---------------- */
  addBuilding(building) {
    const def = this.data.buildings.get(building.typeId);
    if (def.kind === 'belt' || def.kind === 'splitter' || def.kind === 'merger') {
      this.addTransportBuilding(building, def);
      return;
    }
    if (def.kind === 'pipe') {
      this.pipes.markDirty();
      const cells = groundCells(def, building);
      this.setGroundCoverHidden(cells, true);
      this.buildingModels.set(building.id, { model: { root: { dispose: () => this.pipes.markDirty() } }, def, cells });
      return;
    }
    if (def.kind === 'rail') {
      this.rails.markDirty();
      const cells = [{ x: building.x, z: building.z }];
      this.setGroundCoverHidden(cells, true);
      this.buildingModels.set(building.id, { model: { root: { dispose: () => this.rails.markDirty() } }, def, cells });
      return;
    }
    if (def.kind === 'truck_route') {
      this.roads.markDirty();
      const cells = [{ x: building.x, z: building.z }];
      this.setGroundCoverHidden(cells, true);
      this.buildingModels.set(building.id, { model: { root: { dispose: () => this.roads.markDirty() } }, def, cells });
      return;
    }
    if (def.kind === 'foundation') {
      this.foundations.markDirty();
      const cells = [{ x: building.x, z: building.z }];
      this.setGroundCoverHidden(cells, true);
      this.buildingModels.set(building.id, { model: { root: { dispose: () => this.foundations.markDirty() } }, def, cells, floor: true });
      return;
    }
    if (def.kind === 'wire') {
      const model = buildWireModel(this.scene, building.path ?? []);
      this.finishVertexModel(model, building);
      return;
    }
    const factory = BUILDING_MODEL_FACTORIES[def.model] ?? POWER_MODEL_FACTORIES[def.model] ?? STORAGE_MODEL_FACTORIES[def.model] ?? STRUCTURE_MODEL_FACTORIES[def.model] ?? RAIL_MODEL_FACTORIES[def.model] ?? FLUID_MODEL_FACTORIES[def.model] ?? PRODUCTION_MODEL_FACTORIES[def.model];
    const buildModel = () => (factory ? factory(this.scene) : buildGenericModel(this.scene, def));
    const model = buildModel();
    // 動かない部品は種類ごとの原型のインスタンスにして、まとめて描く
    const instanceKey = factory ? `model:${def.model}` : `generic:${def.id}`;
    this.instancer.prepare(instanceKey, buildModel);
    this.instancer.apply(instanceKey, model);
    if (def.kind === 'pole') {
      model.root.position.set(building.x, building.y ?? 0, building.z);
      this.finishVertexModel(model, building);
      return;
    }
    const center = footprintCenter(building.x, building.z, def.size, building.rotation);
    model.root.position.set(center.x, 0, center.z);
    model.root.rotation.y = (building.rotation * Math.PI) / 2;
    this.fitModelToSize(model, def);

    for (const mesh of model.root.getChildMeshes()) {
      mesh.metadata = { ...(mesh.metadata ?? {}), pickType: 'building', buildingId: building.id };
      mesh.receiveShadows = true;
    }
    model.root.position.y = building.y ?? 0;
    this.addShadowCaster(model.root);
    this.addPortMarkers(model.root, def, building);
    if (isPowerDef(def)) this.addPowerConnector(model.root, def, building);
    const cells = groundCells(def, building);
    this.buildingModels.set(building.id, { model, def, cells });
    this.setGroundCoverHidden(cells, true);
    freezeStatic(model.root);
    if (def.track) this.rails.markDirty(); // 線路一体型のターミナル: 自分の線路と隣の線路のつながりを描き直す
  }

  /**
   * 設備の大きさを入出力の数に合わせて小さくした（2026-11-27）。モデルは元の大きさ（def.modelSize）で
   * 作ってあるので、中身を1つの節にまとめて床の大きさに合わせて縮める。高さは横の縮みの大きい方に合わせる。
   * root.scaling は置いたときの演出で使うので、縮めるのは子の節。
   */
  fitModelToSize(model, def) {
    const from = def.modelSize;
    if (!from) return;
    const sx = def.size.width / from.width;
    const sz = def.size.depth / from.depth;
    const sy = Math.min(1, Math.max(sx, sz, 0.45));
    const body = new TransformNode(`${def.id}_body`, this.scene);
    for (const child of model.root.getChildren()) child.parent = body;
    body.parent = model.root;
    body.scaling.set(sx, sy, sz);
  }

  /** 電柱・電線（セルを占有しない）のモデルを登録する */
  finishVertexModel(model, building) {
    for (const mesh of model.root.getChildMeshes()) {
      mesh.metadata = { ...(mesh.metadata ?? {}), pickType: 'building', buildingId: building.id };
      mesh.receiveShadows = true;
    }
    this.addShadowCaster(model.root);
    this.buildingModels.set(building.id, { model, def: this.data.buildings.get(building.typeId), cells: [] });
    freezeStatic(model.root);
  }

  /**
   * 電線のプレビュー。from→to のたるんだ線と、両端の印。to が無ければ from の印だけ。
   * @param {{x,y,z}|null} from 始点（電柱・接続口）
   * @param {{x,y,z}|null} to 終点（つなぐ先。つなぐ先が無ければ地面のカーソル位置）
   */
  showWireGhost(from, to, isValid) {
    this.hideGhost();
    this.wireGhost?.dispose();
    this.wireGhost = null;
    const material = isValid ? this.materials.get('#58d68d', { emissive: '#1d6b3d', alpha: 0.8 }) : this.materials.get('#e05a4f', { emissive: '#6b1d1d', alpha: 0.8 });
    const parts = [];
    if (from && to && Math.hypot(to.x - from.x, to.z - from.z) > 0.05) {
      parts.push(MeshBuilder.CreateTube('wire_ghost_cable', { path: wireCurve(from, to), radius: 0.06, tessellation: 6 }, this.scene));
    }
    for (const point of [from, to]) {
      if (!point) continue;
      const ring = MeshBuilder.CreateSphere('wire_ghost_end', { diameter: 0.28, segments: 6 }, this.scene);
      ring.position.set(point.x, point.y, point.z);
      parts.push(ring);
    }
    if (!parts.length) return;
    this.wireGhost = parts.length > 1 ? Mesh.MergeMeshes(parts, true) : parts[0];
    this.wireGhost.material = material;
    this.wireGhost.isPickable = false;
  }

  /** 電力が来ていない設備の上に赤い稲妻を出す */
  updateNoPowerMarkers(buildings) {
    this.animateWireAnchors();
    const matrices = [];
    const bob = Math.sin(performance.now() / 300) * 0.08;
    for (const building of buildings) {
      const def = this.data.buildings.get(building.typeId);
      if (!def.powerMW || building.powered || !building.wantsPower) continue;
      const center = footprintCenter(building.x, building.z, def.size, building.rotation);
      matrices.push(center.x, (building.y ?? 0) + (def.size.height ?? 1) + 0.7 + bob, center.z);
    }
    const count = matrices.length / 3;
    if (count > (this.noPowerCapacity ?? 0)) {
      this.noPowerCapacity = Math.max(16, count * 2);
      this.noPowerBuffer = new Float32Array(this.noPowerCapacity * 16);
      this.noPowerMarker.thinInstanceSetBuffer('matrix', this.noPowerBuffer, 16, false);
    }
    const buffer = this.noPowerBuffer;
    const yaw = performance.now() / 500;
    const c = Math.cos(yaw);
    const sn = Math.sin(yaw);
    for (let i = 0; i < count; i += 1) {
      const o = i * 16;
      buffer.set([c, 0, -sn, 0, 0, 1, 0, 0, sn, 0, c, 0, matrices[i * 3], matrices[i * 3 + 1], matrices[i * 3 + 2], 1], o);
    }
    this.noPowerMarker.thinInstanceCount = count;
    if (count) this.noPowerMarker.thinInstanceBufferUpdated('matrix');
  }

  /** 電線の接続口を設備の背面の壁に付ける（power.connectorPoint と同じ位置） */
  addPowerConnector(root, def, building) {
    if (!this.powerConnectorPrototype) {
      const { root: proto } = buildPowerConnectorModel(this.scene);
      this.powerConnectorPrototype = proto.getChildMeshes()[0] ?? null;
      if (this.powerConnectorPrototype) {
        this.powerConnectorPrototype.parent = null;
        this.powerConnectorPrototype.isVisible = false;
        this.powerConnectorPrototype.isPickable = false;
      }
      proto.dispose();
    }
    if (!this.powerConnectorPrototype) return;
    const center = footprintCenter(building.x, building.z, def.size, building.rotation);
    const point = connectorPoint(def, building);
    const marker = this.powerConnectorPrototype.createInstance('power_connector_i');
    marker.parent = root;
    const local = rotateToLocal(point.x - center.x, point.z - center.z, building.rotation);
    marker.position.set(local.x, point.y - (building.y ?? 0), local.z);
    marker.rotation.y = ((point.side - building.rotation) * Math.PI) / 2;
    marker.metadata = { pickType: 'building', buildingId: building.id };
  }

  /**
   * 電線を引くモードで、電線をつなげる所（設備の接続口・電柱）の上に下向きの矢印を出す。
   * @param {Array<{x,y,z,kind}>|null} points kind: 'machine'（設備の接続口）/ 'pole'
   */
  showWireAnchors(points) {
    if (!this.wireAnchorArrows) {
      const make = (name, hex, emissive, scale) => {
        const shaft = MeshBuilder.CreateCylinder(`${name}_shaft`, { height: 0.32, diameter: 0.1, tessellation: 6 }, this.scene);
        shaft.position.y = 0.42;
        const head = MeshBuilder.CreateCylinder(`${name}_head`, { height: 0.26, diameterTop: 0.34, diameterBottom: 0, tessellation: 6 }, this.scene);
        head.position.y = 0.13;
        const mesh = Mesh.MergeMeshes([shaft, head], true);
        mesh.name = name;
        mesh.arrowScale = scale;
        mesh.material = this.materials.get(hex, { emissive, alpha: 0.95 });
        mesh.isPickable = false;
        mesh.metadata = { noShadow: true };
        mesh.thinInstanceSetBuffer('matrix', new Float32Array(16), 16, false);
        mesh.thinInstanceCount = 0;
        return mesh;
      };
      this.wireAnchorArrows = {
        machine: make('wire_anchor_machine', '#ffd34d', '#b8860b', 1.6),
        pole: make('wire_anchor_pole', '#7fd6ff', '#2d7fa8', 1.1),
      };
    }
    this.wireAnchorPoints = points;
    for (const [kind, mesh] of Object.entries(this.wireAnchorArrows)) {
      const list = (points ?? []).filter((point) => point.kind === kind);
      mesh.wireAnchorList = list;
      mesh.isVisible = list.length > 0;
      if (!list.length) mesh.thinInstanceCount = 0;
    }
    this.animateWireAnchors();
  }

  /** 矢印を上下に揺らす（毎フレーム） */
  animateWireAnchors() {
    if (!this.wireAnchorArrows || !this.wireAnchorPoints?.length) return;
    const bob = 0.18 + Math.sin(performance.now() / 260) * 0.08;
    for (const mesh of Object.values(this.wireAnchorArrows)) {
      const list = mesh.wireAnchorList ?? [];
      if (!list.length) continue;
      const scale = mesh.arrowScale ?? 1;
      const matrices = new Float32Array(list.length * 16);
      list.forEach((point, index) => {
        const o = index * 16;
        matrices[o] = scale; matrices[o + 5] = scale; matrices[o + 10] = scale; matrices[o + 15] = 1;
        matrices[o + 12] = point.x; matrices[o + 13] = point.y + bob; matrices[o + 14] = point.z;
      });
      mesh.thinInstanceSetBuffer('matrix', matrices, 16, false);
      mesh.thinInstanceCount = list.length;
    }
  }

  /** 搬入口（青緑）・搬出口（橙）の枠と矢印を設備の外壁に付ける */
  addPortMarkers(root, def, building) {
    if (!def.ports?.length) return;
    const center = footprintCenter(building.x, building.z, def.size, building.rotation);
    for (const port of worldPorts(def, building)) {
      const prototype = this.transportModels.portMarker(port.kind === 'fluid' ? 'fluid' : port.role === 'fuel' ? 'fuel' : port.io === 'in' ? 'in' : 'out');
      const marker = prototype.createInstance('port_marker');
      marker.parent = root;
      // ポートのセルの外側の面に置く（ワールド→ルートのローカルへ）
      const wx = port.x + 0.5 + DIRS[port.side].x * 0.5;
      const wz = port.z + 0.5 + DIRS[port.side].z * 0.5;
      const local = rotateToLocal(wx - center.x, wz - center.z, building.rotation);
      marker.position.set(local.x, (port.y - (building.y ?? 0)) + 0.02, local.z);
      // マーカーの正面(-Z)をポートの外向きに合わせる（ローカル座標での回転）
      marker.rotation.y = ((port.side - building.rotation) * Math.PI) / 2;
      marker.isPickable = false;
    }
  }

  /** ベルト・分岐機・合流機（インスタンスで描画） */
  addTransportBuilding(building, def) {
    const models = this.transportModels;
    const root = new TransformNode(`transport_${building.id}`, this.scene);
    root.position.set(building.x + 0.5, building.y ?? 0, building.z + 0.5);
    root.rotation.y = (building.rotation * Math.PI) / 2;
    const metadata = { pickType: 'building', buildingId: building.id };
    let meshes;
    if (def.kind === 'belt') {
      const kind = shapeKind(building);
      if (kind === 'ramp') meshes = models.rampBelt(def, building.shape.ramp);
      else if (kind === 'lift') meshes = models.liftBelt(def, building.shape.lift);
      else if (building.curve) meshes = models.curvedBelt(def, building.curve);
      else meshes = models.flatBelt(def);
    } else {
      meshes = models.splitterOrMerger(def);
    }
    models.instantiate(meshes, root, metadata);

    // 高い位置にあるものは支柱で支える（見た目だけ）
    const cells = buildingCells(def, building);
    const lowest = Math.min(...cells.map((cell) => cell.y));
    if (lowest >= 1 && shapeKind(building) !== 'lift') {
      const support = models.support().createInstance('support_i');
      support.parent = root;
      support.position.set(0, -(building.y ?? 0), 0);
      // 原型の柱は高さ1。占有の一番低いセルの底まで伸ばす
      support.scaling.y = Math.max(0.2, lowest);
      support.isPickable = false;
      this.shadowGenerator.addShadowCaster(support, false);
    }
    const ground = groundCells(def, building);
    this.buildingModels.set(building.id, { model: { root }, def, cells: ground });
    this.setGroundCoverHidden(ground, true);
    freezeStatic(root);
  }

  setPortMarkersVisible(visible) {
    this.portMarkersVisible = visible;
  }

  /** 建築中の高さ（グリッド線をその高さに上げる。null で地面） */
  setBuildLevel(level) {
    this.buildLevelOffset = level ?? 0;
  }

  /**
   * 置いた直後の演出: 少し上から落ちてきて、着地で軽くつぶれて戻る（easeOut＋スクワッシュ）。
   * 足元には枠の広がりと砂ぼこり。プレイヤーが置いたときだけ呼ぶ（ロード時は呼ばない）。
   */
  popIn(building, def) {
    const center = footprintCenter(building.x, building.z, def.size, building.rotation);
    const size = rotatedSize(def.size, building.rotation);
    // 一度にたくさん置いたとき（範囲・線）は演出の数を抑える
    this.burstBudget = (this.burstBudget ?? 12) - 1;
    if (this.burstBudget >= 0) this.effects?.placeBurst(center.x, building.y ?? 0, center.z, size.width, size.depth);
    const entry = this.buildingModels.get(building.id);
    const root = entry?.model?.root;
    if (!(root instanceof BABYLON.TransformNode)) return;
    this.popAnims ??= new Map();
    unfreezeStatic(root);
    this.popAnims.set(root, { age: 0, baseY: root.position.y });
  }

  /** 撤去の演出: 縮みながら沈んで消える */
  popOut(building, def) {
    const center = footprintCenter(building.x, building.z, def.size, building.rotation);
    const size = rotatedSize(def.size, building.rotation);
    this.burstBudget = (this.burstBudget ?? 12) - 1;
    if (this.burstBudget >= 0) this.effects?.placeBurst(center.x, building.y ?? 0, center.z, size.width, size.depth, true);
  }

  updatePopAnims(deltaSeconds) {
    this.burstBudget = 12;
    if (this.popAnims?.size) {
      for (const [root, anim] of this.popAnims) {
        anim.age += deltaSeconds;
        if (root.isDisposed()) {
          this.popAnims.delete(root);
          continue;
        }
        const t = Math.min(1, anim.age / 0.36);
        const fall = Math.min(1, t / 0.45);
        const drop = (1 - fall) ** 2 * 0.7; // 加速しながら落ちる
        const after = Math.max(0, (t - 0.45) / 0.55);
        const squash = after > 0 ? Math.sin(after * Math.PI) * (1 - after) * 0.16 : 0;
        root.position.y = anim.baseY + drop;
        root.scaling.set(1 + squash * 0.5, 1 - squash, 1 + squash * 0.5);
        if (t >= 1) {
          root.position.y = anim.baseY;
          root.scaling.set(1, 1, 1);
          this.popAnims.delete(root);
          freezeStatic(root);
        }
      }
    }
    if (this.dying?.length) {
      for (let index = this.dying.length - 1; index >= 0; index -= 1) {
        const item = this.dying[index];
        item.age += deltaSeconds;
        const t = Math.min(1, item.age / 0.18);
        const ease = t * t;
        item.root.scaling.set(1 - ease * 0.35, 1 - ease * 0.9, 1 - ease * 0.35);
        if (t >= 1) {
          item.root.dispose(false, false);
          this.dying.splice(index, 1);
        }
      }
    }
  }

  removeBuilding(buildingId, animate = false) {
    const entry = this.buildingModels.get(buildingId);
    if (!entry) return;
    if (animate && entry.model.root instanceof BABYLON.TransformNode) {
      // 縮めてから消す（当たり判定から外すため、すぐに選べないようにする）
      for (const mesh of entry.model.root.getChildMeshes()) mesh.isPickable = false;
      unfreezeStatic(entry.model.root);
      this.dying ??= [];
      this.dying.push({ root: entry.model.root, age: 0 });
    } else entry.model.root.dispose(false, false);
    this.buildingModels.delete(buildingId);
    if (entry.def?.track) this.rails.markDirty();
    if (entry.cells) {
      // 土台が残っているセルの草花は隠したまま
      const cells = entry.floor ? entry.cells : entry.cells.filter((cell) => !this.isFloorCell(cell.x, cell.z));
      this.setGroundCoverHidden(cells, false);
    }
  }

  /* ---------------- 列車 ---------------- */
  addTrain(train) {
    const passenger = train.kind === 'passenger'; // 旅客列車は旅客用の先頭車
    // 編成（2026-12-03）: 車両ごとに貨車（コンテナ）か客車か
    const cars = [(passenger ? buildPassengerLocoModel : buildLocomotiveModel)(this.scene), ...train.wagons.map((wagon) => (wagon.type === 'power' ? (passenger ? buildPassengerLocoModel : buildLocomotiveModel) : wagon.type === 'coach' ? buildCoachModel : buildWagonModel)(this.scene))];
    for (const car of cars) {
      for (const mesh of car.root.getChildMeshes()) {
        mesh.metadata = { ...(mesh.metadata ?? {}), pickType: 'train', trainId: train.id };
        mesh.receiveShadows = true;
      }
      this.addShadowCaster(car.root);
    }
    this.trainModels.set(train.id, { cars, train, signature: train.wagons.map((wagon) => wagon.type).join(',') });
  }

  removeTrain(trainId) {
    const entry = this.trainModels.get(trainId);
    if (!entry) return;
    for (const car of entry.cars) car.root.dispose(false, false);
    this.trainModels.delete(trainId);
  }

  updateTrains(deltaSeconds, rail) {
    for (const entry of [...this.trainModels.values()]) {
      const { train } = entry;
      // 貨車の数が変わったら作り直す
      if (entry.cars.length !== train.wagons.length + 1 || entry.signature !== train.wagons.map((wagon) => wagon.type).join(',')) {
        this.removeTrain(train.id);
        this.addTrain(train);
        continue;
      }
      entry.cars.forEach((car, index) => {
        // index 0 = 機関車、1.. = 貨車。折り返し後は機関車が最後尾（推進運転）で、向きも逆
        const slot = index === 0 ? rail.locoSlot(train) : rail.wagonSlot(train, index - 1);
        const pose = rail.carPose(train, slot);
        car.root.position.set(pose.x, (pose.y ?? 0) + 0.12, pose.z);
        // 後ろの動力車（気動車）は機関車と反対の外向き
        const flip = index === 0 ? train.reversed : train.wagons[index - 1].type === 'power' && !train.reversed;
        car.root.rotation.y = pose.heading + Math.PI + (flip ? Math.PI : 0);
        car.root.rotation.x = (pose.pitch ?? 0) * (flip ? -1 : 1); // 斜面では前後に傾く
        car.animate?.(deltaSeconds, { cargo: index > 0 ? train.wagons[index - 1].cargo : null });
      });
    }
  }

  /* ---------------- 車両 ---------------- */
  addVehicle(vehicle) {
    const factory = VEHICLE_MODEL_FACTORIES[vehicle.model] ?? VEHICLE_MODEL_FACTORIES.truck;
    const model = factory(this.scene);
    model.root.scaling.setAll(vehicle.modelScale ?? 1); // トラックは長さ2ブロック（モデルを縮める）
    for (const mesh of model.root.getChildMeshes()) {
      mesh.metadata = { ...(mesh.metadata ?? {}), pickType: 'vehicle', vehicleId: vehicle.id };
      mesh.receiveShadows = true;
    }
    this.addShadowCaster(model.root);
    this.vehicleModels.set(vehicle.id, { model, vehicle, lastSpeed: 0 });
  }

  removeVehicle(vehicleId) {
    const entry = this.vehicleModels.get(vehicleId);
    if (!entry) return;
    entry.model.root.dispose(false, false);
    this.vehicleModels.delete(vehicleId);
  }

  updateVehicles(deltaSeconds, drivenId, braking) {
    for (const entry of this.vehicleModels.values()) {
      const { vehicle, model } = entry;
      // 段差は斜面として走る: 車体の前後の地面の高さから、高さと前後の傾きを決めてなめらかに追う
      const fx = Math.sin(vehicle.heading);
      const fz = Math.cos(vehicle.heading);
      const half = 0.8;
      // 宙に浮いた土台の下を走るときは、車の高さから見た床で傾ける
      const floor = (x, z) => (this.floorAt ? this.floorAt(x, z, (vehicle.y ?? 0) + 1.05) : this.surfaceAt(x, z));
      const front = floor(vehicle.x + fx * half, vehicle.z + fz * half);
      const back = floor(vehicle.x - fx * half, vehicle.z - fz * half);
      const center = vehicle.y ?? 0;
      const targetY = Math.abs(front - back) <= 1.01 ? (front + back) / 2 : center;
      const targetPitch = Math.abs(front - back) <= 1.01 ? Math.atan2(front - back, half * 2) : 0;
      const rate = Math.min(1, deltaSeconds * 10);
      entry.visualY = entry.visualY === undefined ? targetY : entry.visualY + (targetY - entry.visualY) * rate;
      entry.pitch = (entry.pitch ?? 0) + (targetPitch - (entry.pitch ?? 0)) * rate;
      model.root.position.set(vehicle.x, entry.visualY, vehicle.z);
      model.root.rotation.y = vehicle.heading + Math.PI;
      model.root.rotation.x = entry.pitch;
      const speed = vehicle.speed ?? 0;
      const accel = deltaSeconds > 0 ? (speed - entry.lastSpeed) / deltaSeconds : 0;
      entry.lastSpeed = speed;
      model.animate(deltaSeconds, {
        speed,
        steer: vehicle.steer,
        accel,
        bumped: vehicle.bumped > 0,
        cargo: Boolean(vehicle.cargo),
        braking: vehicle.id === drivenId ? braking : speed === 0,
      });
    }
  }

  /* ---------------- 設置プレビュー（ゴースト） ---------------- */
  showGhost(def, x, z, rotation, isValid, y = 0) {
    this.hideLineGhost();
    if (this.wireGhost) {
      this.wireGhost.dispose();
      this.wireGhost = null;
    }
    if (!this.ghost) {
      this.ghost = MeshBuilder.CreateBox('ghost', { size: 1 }, this.scene);
      this.ghost.isPickable = false;
      this.ghostValidMat = this.materials.get('#58d68d', { emissive: '#1d6b3d', alpha: 0.45 });
      this.ghostInvalidMat = this.materials.get('#e05a4f', { emissive: '#6b1d1d', alpha: 0.45 });
      // 正面（搬出側）を示す白い帯
      this.ghostArrow = MeshBuilder.CreateBox('ghost_front', { size: 1 }, this.scene);
      this.ghostArrow.material = this.materials.get('#ffffff', { emissive: '#ffffff', alpha: 0.85 });
      this.ghostArrow.isPickable = false;
    }
    const size = rotatedSize(def.size, rotation);
    const center = footprintCenter(x, z, def.size, rotation);
    const height = def.size.height ?? 1;
    this.ghost.scaling.set(size.width - 0.04, height, size.depth - 0.04);
    this.ghost.position.set(center.x, y + height / 2, center.z);
    this.ghost.material = isValid ? this.ghostValidMat : this.ghostInvalidMat;
    this.ghost.isVisible = true;

    // 正面方向（回転0で南 = -Z）。rotation.y = θ のとき、ローカル -Z は (-sinθ, 0, -cosθ)
    const frontAngle = (rotation * Math.PI) / 2;
    const frontX = Math.round(-Math.sin(frontAngle));
    const frontZ = Math.round(-Math.cos(frontAngle));
    const alongX = frontX !== 0;
    this.ghostArrow.scaling.set(alongX ? 0.15 : size.width - 0.2, 0.08, alongX ? size.depth - 0.2 : 0.15);
    this.ghostArrow.position.set(
      center.x + frontX * (size.width / 2 + 0.15),
      y + 0.05,
      center.z + frontZ * (size.depth / 2 + 0.15),
    );
    this.ghostArrow.isVisible = true;
    this.showGhostPorts(def, x, z, rotation, y);
  }

  /**
   * 設置プレビューの搬入・搬出の矢印。地面に大きな平たい矢印を置く。
   * 搬入口 = 青緑で設備に向かう矢印、搬出口 = 橙で外へ向かう矢印、液体口 = 青（出入り両方は菱形）。
   */
  showGhostPorts(def, x, z, rotation, y) {
    this.ghostPortPool = this.ghostPortPool ?? [];
    this.hideGhostPorts();
    let ports = def.ports ? worldPorts(def, { x, z, rotation, y }) : [];
    if (def.kind === 'splitter' || def.kind === 'merger') {
      // 分岐機・合流機は JSON にポートが無いので、実際の接続（shapes.itemEnds）から矢印を出す
      // 入口の dir は「入ってくるアイテムの進む向き」なので、口のある面はその反対側
      const ends = itemEnds(def, { x, z, rotation, y });
      ports = [
        ...ends.inputs.map((end) => ({ kind: 'item', io: 'in', x: end.x, y: end.y, z: end.z, side: (end.dir + 2) % 4 })),
        ...ends.outputs.map((end) => ({ kind: 'item', io: 'out', x: end.x, y: end.y, z: end.z, side: end.dir })),
      ];
    }
    // 乗り物の出入口（紫の二重矢印）: トラックターミナル・駅・貨物プラットフォームはどの面でも受け付ける
    if (def.track) {
      const arrows = trackTerminalArrows(def, { x, z, rotation, y: y ?? 0 });
      this.vehicleDockArrows.showGhost([...arrows.ends, ...arrows.bay]);
    } else if (VEHICLE_DOCK_KINDS.has(def.kind)) {
      const size = rotatedSize(def.size, rotation);
      this.vehicleDockArrows.showGhost(dockArrowsAround({ x, z, width: size.width, depth: size.depth, y: y ?? 0 }));
    }
    ports.forEach((port, index) => {
      let mesh = this.ghostPortPool[index];
      if (!mesh) {
        mesh = buildFlatArrow(this.scene);
        this.ghostPortPool.push(mesh);
      }
      const both = port.io === 'both';
      const color = port.kind === 'fluid' ? '#5fb4ff' : port.role === 'fuel' ? '#e2a23b' : port.io === 'in' ? '#4fd1b8' : '#f08a2c';
      this.ghostPortMaterials = this.ghostPortMaterials ?? new Map();
      if (!this.ghostPortMaterials.has(color)) {
        const material = new StandardMaterial(`ghost_port_${color}`, this.scene);
        material.emissiveColor = Color3.FromHexString(color);
        material.diffuseColor = Color3.Black();
        material.disableLighting = true;
        material.backFaceCulling = false;
        material.alpha = 0.92;
        this.ghostPortMaterials.set(color, material);
      }
      mesh.material = this.ghostPortMaterials.get(color);
      const outside = portOutsideCell(port);
      const dir = DIRS[port.side];
      // ポートのセルと外側のセルの境目より少し外
      mesh.position.set(outside.x + 0.5 - dir.x * 0.2, (port.y ?? 0) + 0.12, outside.z + 0.5 - dir.z * 0.2);
      const inward = port.io === 'in';
      mesh.rotation.y = ((inward ? port.side + 2 : port.side) * Math.PI) / 2;
      mesh.scaling.set(both ? 0.7 : 1, 1, both ? 0.7 : 1);
      mesh.isVisible = true;
    });
  }

  hideGhostPorts() {
    for (const mesh of this.ghostPortPool ?? []) mesh.isVisible = false;
    this.vehicleDockArrows?.hideGhost();
  }

  /** 線を引く設備のプレビュー（セルごとの半透明の箱と進行方向の矢印） */
  showLineGhost(pieces, isValid, started, { arrows = true, flat = false, corner = false } = {}) {
    this.hideGhostPorts();
    if (this.ghost) {
      this.ghost.isVisible = false;
      this.ghostArrow.isVisible = false;
    }
    if (!this.lineGhostPool) {
      this.lineGhostPool = [];
      this.lineGhostArrows = [];
      this.lineGhostValid = this.materials.get('#58d68d', { emissive: '#1d6b3d', alpha: 0.4 });
      this.lineGhostInvalid = this.materials.get('#e05a4f', { emissive: '#6b1d1d', alpha: 0.4 });
      // 矢印は平たい板なので裏表とも描く（上から見て必ず見える）
      const arrowMat = new StandardMaterial('line_ghost_arrow_mat', this.scene);
      arrowMat.emissiveColor = Color3.White();
      arrowMat.diffuseColor = Color3.Black();
      arrowMat.disableLighting = true;
      arrowMat.backFaceCulling = false;
      arrowMat.alpha = 0.95;
      this.lineGhostArrowMat = arrowMat;
    }
    let boxIndex = 0;
    let arrowIndex = 0;
    const nextBox = () => {
      if (!this.lineGhostPool[boxIndex]) {
        const box = MeshBuilder.CreateBox('line_ghost', { width: 0.9, height: 0.34, depth: 0.9 }, this.scene);
        box.isPickable = false;
        this.lineGhostPool.push(box);
      }
      return this.lineGhostPool[boxIndex++];
    };
    // 進行方向の矢印は「↓」の形（軸＋先端）。曲がり角は曲がった矢印。種類ごとに使い回す
    this.lineGhostArrowPools ??= { straight: [], 1: [], 2: [] };
    const used = { straight: 0, 1: 0, 2: 0 };
    const nextArrow = (kind) => {
      const pool = this.lineGhostArrowPools[kind];
      if (!pool[used[kind]]) {
        const arrow = kind === 'straight' ? buildFlatArrow(this.scene) : buildTurnArrow(this.scene, kind);
        arrow.material = this.lineGhostArrowMat;
        pool.push(arrow);
        this.lineGhostArrows.push(arrow);
      }
      arrowIndex += 1;
      return pool[used[kind]++];
    };
    for (const piece of pieces) {
      const material = isValid && piece.ok !== false ? this.lineGhostValid : this.lineGhostInvalid;
      for (const cell of piece.cells) {
        const box = nextBox();
        box.material = material;
        let lift = 0;
        if (piece.shape?.ramp) {
          // 坂: セルごとに少しずつ高さを変えて見せる
          const along = Math.abs(cell.x - piece.x) + Math.abs(cell.z - piece.z);
          lift = piece.shape.ramp > 0 ? (along + 0.5) / 3 : 1 - (along + 0.5) / 3;
        }
        box.position.set(cell.x + 0.5, cell.y + 0.17 + (piece.shape?.ramp ? lift : 0), cell.z + 0.5);
        box.scaling.y = flat ? 0.3 : 1;
        if (flat) box.position.y = cell.y + 0.05;
        box.isVisible = true;
      }
      if (!arrows) continue;
      const turnSide = piece.shape?.curve ?? piece.turn ?? 0;
      const arrow = nextArrow(turnSide && !corner ? turnSide : 'straight');
      // 角の坂は、上る2つの向きの間（高い角の方）を指す
      const d = corner ? slopeArrow(slopeCode('outer', piece.rotation)) : DIRS[piece.rotation];
      const topY = piece.shape?.lift ? piece.y + piece.shape.lift : piece.y;
      const span = Math.sqrt(piece.cells?.length || 1);
      arrow.position.set(piece.x + span / 2, topY + 0.4, piece.z + span / 2);
      // 角の坂は斜めを指すので長めにする
      arrow.scaling.set(span, 1, corner ? span * 1.25 : span);
      // 矢印の先端（ローカル -Z）を進行方向へ向ける
      arrow.rotation.set(0, Math.atan2(-d.x, -d.z), 0);
      arrow.isVisible = true;
    }
    for (let i = boxIndex; i < this.lineGhostPool.length; i += 1) this.lineGhostPool[i].isVisible = false;
    for (const kind of Object.keys(used)) {
      const pool = this.lineGhostArrowPools[kind];
      for (let i = used[kind]; i < pool.length; i += 1) pool[i].isVisible = false;
    }
  }

  hideLineGhost() {
    for (const mesh of this.lineGhostPool ?? []) mesh.isVisible = false;
    for (const mesh of this.lineGhostArrows ?? []) mesh.isVisible = false;
  }

  hideGhost() {
    this.hideLineGhost();
    if (this.wireGhost) {
      this.wireGhost.dispose();
      this.wireGhost = null;
    }
    if (this.ghost) {
      this.ghost.isVisible = false;
      this.ghostArrow.isVisible = false;
    }
    this.hideGhostPorts();
  }

  /** 撤去モードで対象設備を赤く示す枠 */
  showRemoveHighlight(building) {
    if (!this.removeBox) {
      this.removeBox = MeshBuilder.CreateBox('remove_box', { size: 1 }, this.scene);
      this.removeBox.material = this.materials.get('#e05a4f', { emissive: '#7a1d1d', alpha: 0.35 });
      this.removeBox.isPickable = false;
    }
    if (!building) {
      this.removeBox.isVisible = false;
      return;
    }
    const def = this.data.buildings.get(building.typeId);
    // 占有セルを囲む箱（電柱・電線はその位置に細い箱）
    let cells = buildingCells(def, building);
    if (def.kind === 'pole') cells = [{ x: building.x - 0.5, y: building.y ?? 0, z: building.z - 0.5 }];
    if (def.kind === 'foundation') cells = [{ x: building.x, y: (building.y ?? 0) - 0.85, z: building.z }];
    if (def.kind === 'wire') {
      // 両端の接続位置を囲む細い箱（たるみの分だけ下に広げる）
      const xs = building.path.map((p) => p.x);
      const zs = building.path.map((p) => p.z);
      const ys = building.path.map((p) => p.y ?? 0);
      cells = [{ x: Math.min(...xs) - 0.6, y: Math.min(...ys) - 1.4, z: Math.min(...zs) - 0.6 }, { x: Math.max(...xs) - 0.4, y: Math.max(...ys) - 0.8, z: Math.max(...zs) - 0.4 }];
    }
    const min = { x: Infinity, y: Infinity, z: Infinity };
    const max = { x: -Infinity, y: -Infinity, z: -Infinity };
    for (const cell of cells) {
      min.x = Math.min(min.x, cell.x); min.y = Math.min(min.y, cell.y); min.z = Math.min(min.z, cell.z);
      max.x = Math.max(max.x, cell.x + 1); max.y = Math.max(max.y, cell.y + 1); max.z = Math.max(max.z, cell.z + 1);
    }
    const height = def.kind === 'belt' || def.kind === 'splitter' || def.kind === 'merger' ? (max.y - min.y) * 0.8 : max.y - min.y + 0.2;
    this.removeBox.scaling.set(max.x - min.x + 0.1, height, max.z - min.z + 0.1);
    this.removeBox.position.set((min.x + max.x) / 2, min.y + height / 2, (min.z + max.z) / 2);
    this.removeBox.isVisible = true;
  }

  /** 操作対象（近くの設備・鉱床）を示すマーカー */
  showInteractMarker(position) {
    this.showTargetMarker(position, 'interact');
  }

  /**
   * ターゲットの頭上の ↓（2026-12-03 ユーザー指示）。軸＋四角すいの先端を下へ向け、ゆっくり回して上下に揺らす。
   * kind: 'attack'（攻撃する相手・赤橙）/ 'interact'（調べる対象・黄）。設備の陰でも見えるよう手前に描く
   */
  showTargetMarker(position, kind = 'interact') {
    if (!this.targetMarker) {
      const shaft = MeshBuilder.CreateBox('target_marker_shaft', { width: 0.13, depth: 0.13, height: 0.3 }, this.scene);
      shaft.position.y = 0.3;
      const head = MeshBuilder.CreateCylinder('target_marker_head', { height: 0.3, diameterTop: 0.46, diameterBottom: 0, tessellation: 4 }, this.scene);
      head.position.y = 0;
      head.rotation.y = Math.PI / 4;
      const marker = Mesh.MergeMeshes([shaft, head], true, true);
      marker.name = 'target_marker';
      marker.isPickable = false;
      marker.renderingGroupId = 1;
      // 黒い縁取りで、明るい地面でも読めるようにする
      marker.renderOutline = true;
      marker.outlineColor = new Color3(0.08, 0.09, 0.1);
      marker.outlineWidth = 0.025;
      this.targetMarker = marker;
      this.targetMarkerMaterials = {
        interact: this.materials.get('#ffd166', { emissive: '#b07a10' }),
        attack: this.materials.get('#ff6a3d', { emissive: '#b8321a' }),
      };
    }
    const marker = this.targetMarker;
    if (!position) {
      marker.isVisible = false;
      this.targetMarkerKey = null;
      return;
    }
    marker.isVisible = true;
    marker.material = this.targetMarkerMaterials[kind] ?? this.targetMarkerMaterials.interact;
    // 切り替えた瞬間は少し大きくして、どれに移ったか分かるようにする
    const key = `${position.x.toFixed(2)},${position.z.toFixed(2)}`;
    if (key !== this.targetMarkerKey) {
      this.targetMarkerKey = key;
      this.targetMarkerPop = performance.now();
    }
    const pop = Math.max(0, 1 - (performance.now() - this.targetMarkerPop) / 220);
    const scale = 1.25 + pop * 0.5;
    marker.scaling.set(scale, scale, scale);
    const bob = Math.sin(performance.now() / 220) * 0.1;
    marker.position.set(position.x, position.y + 0.15 + bob, position.z);
    marker.rotation.y += 0.025;
  }

  /* ---------------- 毎フレームの更新 ---------------- */
  /**
   * @param {number} deltaSeconds
   * @param {(buildingId:string)=>object} getBuildingVisualState 設備ごとの描画用状態
   */
  update(deltaSeconds, getBuildingVisualState, conveyor, buildings = null) {
    this.updateStreaming(this.scene.activeCamera, deltaSeconds);
    this.updatePopAnims(deltaSeconds);
    if (buildings) {
      const list = [...buildings];
      this.foundations.rebuild(list);
      this.rails.rebuild(list);
      this.roads.rebuild(list);
      this.pipes.rebuild(list);
    }
    if (conveyor) {
      this.transportModels.update(deltaSeconds, conveyor.spacing);
      this.beltItems.update(conveyor);
    }
    for (const [buildingId, entry] of this.buildingModels) {
      entry.model.animate?.(deltaSeconds, getBuildingVisualState(buildingId));
    }
  }

  /** スクリーン座標から地面上の点を求める */
  pickGroundPoint(screenX, screenY) {
    const hit = this.scene.pick(screenX, screenY, (mesh) => mesh === this.pickGround);
    return hit?.hit ? hit.pickedPoint : null;
  }

  /**
   * スクリーン座標から、地面（地形の段・土台）から offset だけ上の点を求める。
   * 地面の高さはセルごとに違うので、平面との交点 → そのセルの高さ で数回たどる。
   */
  pickTerrainPoint(screenX, screenY, offset = 0) {
    let height = offset;
    let point = null;
    for (let i = 0; i < 3; i += 1) {
      point = this.pickPlanePoint(screenX, screenY, height);
      if (!point) return null;
      const next = this.groundLevelAt(Math.floor(point.x), Math.floor(point.z)) + offset;
      if (next === height) break;
      height = next;
    }
    return point;
  }

  /** スクリーン座標から、高さ height の水平面上の点を求める（建築中の高さ指定用） */
  pickPlanePoint(screenX, screenY, height) {
    if (!height) return this.pickGroundPoint(screenX, screenY);
    const ray = this.scene.createPickingRay(screenX, screenY, Matrix.Identity(), this.scene.activeCamera);
    if (Math.abs(ray.direction.y) < 1e-6) return null;
    const t = (height - ray.origin.y) / ray.direction.y;
    if (t < 0) return null;
    return ray.origin.add(ray.direction.scale(t));
  }

  /** スクリーン座標にある鉱床や設備を探す */
  pickObject(screenX, screenY) {
    const hit = this.scene.pick(screenX, screenY, (mesh) => mesh.isPickable && mesh.metadata?.pickType);
    if (!hit?.hit) return null;
    const metadata = hit.pickedMesh.metadata;
    if (metadata.treeIds) {
      const treeId = metadata.treeIds[hit.thinInstanceIndex];
      return treeId ? { pickType: 'tree', treeId } : null;
    }
    // thin instance でまとめて描いたもの（パイプ）は、何番目かから設備IDを引く
    if (metadata.instanceIds) {
      const buildingId = metadata.instanceIds[hit.thinInstanceIndex];
      return buildingId ? { pickType: 'building', buildingId } : null;
    }
    return metadata;
  }
}

/**
 * 地面に置く曲がった矢印（ベルトの角のプレビュー）。回転0で正面 = -Z へ出る。
 * side 1 = 左折（+X 側から -X 向きに入って -Z へ）、2 = 右折（-X 側から入る）。conveyor.pointOnBelt のカーブと同じ円弧
 */
function buildTurnArrow(scene, side) {
  const ex = side === 1 ? -1 : 1; // 入ってくる向き (ex, 0)
  const px = -ex * 0.5; // 円弧の中心（セルの角）
  const pz = -0.5;
  const at = (angle, r) => [px + ex * Math.sin(angle) * r, 0, pz + Math.cos(angle) * r];
  const positions = [];
  const indices = [];
  const steps = 8;
  const end = Math.PI / 2 * 0.55; // 軸はここまで、その先は先端の三角形
  for (let i = 0; i <= steps; i += 1) {
    const angle = (i / steps) * end;
    positions.push(...at(angle, 0.38), ...at(angle, 0.62));
    if (i < steps) {
      const k = i * 2;
      indices.push(k, k + 1, k + 3, k, k + 3, k + 2);
    }
  }
  // 先端: 円弧の終わりで幅を広げ、出口（-Z の辺の中央より少し手前）を指す
  const base = positions.length / 3;
  positions.push(...at(end, 0.2), ...at(end, 0.8), px + ex * 0.5, 0, -0.46);
  indices.push(base, base + 1, base + 2);
  const normals = [];
  BABYLON.VertexData.ComputeNormals(positions, indices, normals);
  const data = new BABYLON.VertexData();
  data.positions = positions;
  data.indices = indices;
  data.normals = normals;
  const mesh = new Mesh(`ghost_turn_arrow_${side}`, scene);
  data.applyToMesh(mesh);
  mesh.isPickable = false;
  mesh.renderingGroupId = 1;
  return mesh;
}

/** 地面に置く平たい矢印（先端がローカル -Z）。設置プレビューの搬入出口の表示用 */
/** 乗り物が出入りする設備の kind（出入口の紫の矢印を出す） */
export const VEHICLE_DOCK_KINDS = new Set(['truck_terminal', 'station', 'cargo_platform']);

function buildFlatArrow(scene) {
  const positions = [
    // 先端の三角形
    0, 0, -0.42, -0.3, 0, -0.08, 0.3, 0, -0.08,
    // 軸
    -0.11, 0, -0.08, 0.11, 0, -0.08, 0.11, 0, 0.34,
    -0.11, 0, -0.08, 0.11, 0, 0.34, -0.11, 0, 0.34,
  ];
  const indices = [0, 1, 2, 3, 4, 5, 6, 7, 8];
  const normals = [];
  BABYLON.VertexData.ComputeNormals(positions, indices, normals);
  const data = new BABYLON.VertexData();
  data.positions = positions;
  data.indices = indices;
  data.normals = normals;
  const mesh = new Mesh('ghost_port_arrow', scene);
  data.applyToMesh(mesh);
  mesh.isPickable = false;
  mesh.renderingGroupId = 1;
  return mesh;
}
