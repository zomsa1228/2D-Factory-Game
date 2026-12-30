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
import { placeWeight } from '../systems/soundHooks.js';
import { FARM_MODEL_FACTORIES } from './farmModels.js';
import { GIANT_HUB_MODEL_FACTORIES, buildGiantHubPreview } from './giantHubModels.js';
import { GIANT_HUB_ID } from '../systems/giantHub.js';
import { ROOF_THICKNESS, wallBox } from '../systems/walls.js';
import { MaterialLibrary } from './primitives.js';
import { BUILDING_MODEL_FACTORIES, buildDecorationPrototypes, buildOreNodeModel, buildPlayerModel } from './models.js';
import { vertexColorMaterial } from './modelKit.js';
import { TerrainStreamer, createHeightFunction, createNoise, CHUNK_CELLS, LAKE_DEPTH } from './terrain.js';
import { CHUNK as CHUNK_SIZE } from '../world/chunkWorld.js';
import { createSeededRandom } from '../core/random.js';
import { footprintCells, footprintCenter, rotatedSize, BuildGrid } from '../world/buildGrid.js';
import { TransportModels, BeltItemRenderer } from './transportModels.js';
import { ThinBatch } from './thinBatch.js';
import { POWER_MODEL_FACTORIES, buildWireModel, buildNoPowerMarker, buildPowerConnectorModel, setPowerPortHighlight, wireCurve } from './powerModels.js';
import { connectorPoint, isPowerDef } from '../systems/power.js';
import { STORAGE_MODEL_FACTORIES } from './storageModels.js';
import { slopeArrow, slopeCode, slopeHeight } from '../world/slopeShape.js';
import { FoundationRenderer, RoofRenderer, STRUCTURE_MODEL_FACTORIES, buildGenericModel } from './structureModels.js';
import { VEHICLE_MODEL_FACTORIES } from './vehicleModels.js';
import { RailRenderer, createRoadRenderer, RAIL_MODEL_FACTORIES, buildLocomotiveModel, buildWagonModel, buildPassengerLocoModel, buildCoachModel, WIDE_TRAIN_MODELS, WIDE_WIRE_HEIGHT } from './railModels.js';
import { FLUID_MODEL_FACTORIES, buildFluidSourceModel } from './fluidModels.js';
import { GAS_MODEL_FACTORIES } from './gasModels.js';
import { PipeRenderer } from './pipeModels.js';
import { PRODUCTION_MODEL_FACTORIES } from './productionModels.js';
import { separateCoplanarFaces } from './coplanarFix.js';
import { carvePortHoles, hasBeltPorts, holeHeight, modelScale } from './portHoles.js';
import { CaveRenderer } from './caveRenderer.js';
import { shapeKind, worldPorts, groundCells, coveredCells, buildingCells, portOutsideCell, itemEnds } from '../systems/shapes.js';
import { DIRS } from '../world/directions.js';
import { StatusLamps, StopMarkings } from './statusLamps.js';
import { VehicleDockArrows, dockArrowsAround, trackTerminalArrows } from './vehicleDockArrows.js';
import { ModelInstancer, freezeStatic, unfreezeStatic, CulledThinInstances } from './modelInstancing.js';
import { ImpostorSystem } from './impostors.js';


/** 列車の1両を作り、ぴったり重なった面を離す（2026-12-10 ちらつき対策）。同じ作り方の車両は計算を使い回す */
const trainCarIds = new Map();
function trainCar(build, scene) {
  const car = build(scene);
  if (!trainCarIds.has(build)) trainCarIds.set(build, `train:${trainCarIds.size}:${build.name}`);
  separateCoplanarFaces(car?.root, trainCarIds.get(build));
  return car;
}
const { Color3, Color4, Vector3, HemisphericLight, DirectionalLight, ShadowGenerator, CascadedShadowGenerator, BoundingInfo, Frustum, MeshBuilder, Matrix, Quaternion, StandardMaterial, ColorCurves, TransformNode, Mesh } = BABYLON;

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

/** 実物の形のプレビューを作らず、箱で示す種類（乗り物・列車は別の仕組みで描くため） */
const GHOST_BOX_KINDS = new Set(['vehicle', 'train', 'locomotive', 'wagon']);
const GHOST_VALID_TINT = new BABYLON.Color3(0.35, 0.85, 0.55);
const HOLOGRAM_TINT = new BABYLON.Color3(0.35, 0.85, 1);
const GHOST_INVALID_TINT = new BABYLON.Color3(0.9, 0.3, 0.27);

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
    this.roofs = new RoofRenderer(scene, this.shadowGenerator);
    this.roofs.defOf = this.foundations.defOf;
    this.rails = new RailRenderer(scene);
    // 幅2の線路（2026-12-05）: 2×2単位で同じ仕組みで描く
    this.wideRails = new RailRenderer(scene, { typeId: 'wide_rail', tile: 2, electricType: 'electric_wide_rail', trackKey: 'trackBlocks', wireHeight: WIDE_WIRE_HEIGHT });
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
    /** マス (x, z) の高さ y が洞窟の中か（main.js が factory.isUnderground を渡す） */
    this.isUnderground = () => false;
    /** 点の地面の表面の高さ（坂では小数）。main から設定 */
    this.surfaceAt = (x, z) => this.groundLevelAt(Math.floor(x), Math.floor(z));
    /** 木のID → インスタンス */
    this.treeInstances = new Map();
    /** 切り倒した木か（main から設定） */
    this.isTreeCut = () => false;
    /** 摘んだ草か（main から設定） */
    this.isGrassPicked = () => false;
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
    this.hemi = hemi;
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

    // 影: 輪郭がくっきりしつつ、ギザギザしないPCF
    const rendering = this.data.config.rendering;
    const cascaded = CascadedShadowGenerator.IsSupported; // WebGL2 が無い端末は、段に分けない影のまま
    this.shadowGenerator = cascaded ? new CascadedShadowGenerator(rendering.shadowMapSize, sun) : new ShadowGenerator(rendering.shadowMapSize, sun);
    this.shadowGenerator.usePercentageCloserFiltering = true;
    this.shadowGenerator.filteringQuality = cascaded ? ShadowGenerator.QUALITY_LOW : ShadowGenerator.QUALITY_MEDIUM;
    this.shadowGenerator.bias = 0.0012;
    this.shadowGenerator.normalBias = 0.015;
    this.shadowGenerator.setDarkness(0.35);
    // 影はカメラの見ている所の周り（一定の大きさ）だけに付ける。太陽の位置は updateStreaming で追従させる
    sun.autoUpdateExtends = false;
    sun.shadowFrustumSize = rendering.shadowSize;
    sun.shadowMinZ = 1;
    sun.shadowMaxZ = 320;
    this.sun = sun;
    if (cascaded) this.setupCascades(rendering.shadowViewDistance);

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

  /**
   * カメラの近くと遠くの2段に分けた影（Babylon.js の CascadedShadowGenerator、仕様 #673）。近くの影の形がはっきりする。
   * 標準のままだと、どの段にも影を落とす物を全部描くので、段の範囲に入る物だけを、2回に1回描いて軽くする
   */
  setupCascades(viewDistance) {
    const shadows = this.shadowGenerator;
    shadows.numCascades = 2;
    shadows.lambda = 0.7;
    shadows.stabilizeCascades = true;
    shadows.cascadeBlendPercentage = 0;
    shadows.shadowMaxZ = viewDistance;
    // まとめ描き（thin instance）は当たり箱が合わないので、影を落とす物の範囲は followShadows で渡す
    shadows.freezeShadowCastersBoundingInfo = true;
    shadows.shadowCastersBoundingInfo = new BoundingInfo(new Vector3(-1, -1, -1), new Vector3(1, 1, 1));
    const map = shadows.getShadowMap();
    map.refreshRate = 2;
    map.getCustomRenderList = (layer, list, length) => {
      const planes = Frustum.GetPlanes(shadows.getCascadeTransformMatrix(layer));
      // 光の向き（手前と奥）では外さない。範囲の手前にある物の影も届くため
      planes[0] = planes[2];
      planes[1] = planes[3];
      return list.slice(0, length).filter((mesh) => mesh.hasThinInstances || mesh.getBoundingInfo().isInFrustum(planes));
    };
  }

  /** 影の範囲を、カメラの見ている所に付いて動かす */
  followShadows(camera, target) {
    const dir = this.sun.direction;
    this.sun.position.set(target.x - dir.x * 120, target.y - dir.y * 120, target.z - dir.z * 120);
    const shadows = this.shadowGenerator;
    if (!shadows.shadowCastersBoundingInfo) return;
    shadows.shadowCastersBoundingInfo.reConstruct(new Vector3(target.x - 150, target.y - 40, target.z - 150), new Vector3(target.x + 150, target.y + 60, target.z + 150));
    // 工場の見渡しでカメラを大きく引いたときは、影を付ける奥行きも見ている所まで遠ざける
    const { shadowViewDistance } = this.data.config.rendering;
    const start = Math.max(0, (camera.radius ?? 0) - shadowViewDistance / 2);
    const range = camera.maxZ - camera.minZ;
    const from = Math.min(0.9, start / range);
    if (from !== shadows.minDistance || range !== this.shadowRange) {
      this.shadowRange = range;
      shadows.shadowMaxZ = camera.maxZ;
      shadows.setMinMaxDistance(from, Math.min(1, (start + shadowViewDistance - camera.minZ) / range));
      shadows.splitFrustum();
    }
  }

  /**
   * 撤去で選んだ物の縁を光らせる（Babylon.js の HighlightLayer、仕様 #673）。
   * 標準のままだと景色を全部もう一度描くので、選んだ物だけを描く。選んだ物は手前のグループなので、隠す物は要らない
   */
  setupHighlight(camera) {
    const highlight = new BABYLON.HighlightLayer('remove_highlight', this.scene, { mainTextureRatio: 0.5, blurHorizontalSize: 0.6, blurVerticalSize: 0.6, camera });
    highlight.innerGlow = false;
    highlight.mainTexture.getCustomRenderList = () => this.removeShape?.meshes ?? [];
    // 型抜き（stencil）が要るのは手前のグループだけ。景色を描く間は切って軽くする
    const engine = this.scene.getEngine();
    this.scene.onBeforeRenderingGroupObservable.add(({ renderingManager, renderingGroupId }) => {
      if (highlight.shouldRender() && renderingManager === this.scene.renderingManager) engine.setStencilBuffer(renderingGroupId > 0);
    });
    this.highlight = highlight;
  }

  /**
   * ランプ・炉・画面の光を周りへにじませる（Babylon.js の GlowLayer、仕様 #673）。
   * 標準のままだと景色を全部もう一度描くので、光る物と、光を隠す大きな物（設備・地形・洞窟）だけを描いて軽くする。
   * 手前に重ねるグループ（目印・一人称の手）は、にじみの後に描く
   */
  setupGlow(camera) {
    const glow = new BABYLON.GlowLayer('lamp_glow', this.scene, { mainTextureRatio: 0.25, blurKernelSize: 16, camera, renderingGroupId: 0 });
    glow.intensity = 0.8;
    const isLit = ({ material, renderingGroupId }) => {
      const color = material?.emissiveColor;
      return Boolean(color && material.disableLighting && material.alpha === 1 && !renderingGroupId)
        && !material.name.startsWith('cave_') // 洞窟の岩は、光ではなく焼き込んだ明るさ
        && Math.max(color.r, color.g, color.b) > 0.5;
    };
    const hidesLight = (mesh) => !mesh.renderingGroupId && (mesh.metadata?.pickType === 'building' || /^(terrain|cave)/.test(mesh.name));
    glow.customEmissiveTextureSelector = () => null;
    glow.customEmissiveColorSelector = (mesh, subMesh, material, result) => {
      if (isLit(mesh)) result.set(material.emissiveColor.r, material.emissiveColor.g, material.emissiveColor.b, 1);
      else result.set(0, 0, 0, 1);
    };
    glow.mainTexture.getCustomRenderList = (layer, list, length) => list.slice(0, length).filter((mesh) => isLit(mesh) || hidesLight(mesh));
    this.glow = glow;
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
    const { rendering } = this.data.config;

    this.worldConfig = worldConfig;
    this.worldLayout = worldLayout;
    this.chunkedWorld = worldLayout.chunked ? worldLayout.world : null;
    this.terrainMap = worldLayout.terrain ?? null;
    this.foundations.terrainLevelAt = (x, z) => this.terrainMap?.level(x, z) ?? 0;
    this.heightAt = createHeightFunction(worldConfig, border);
    this.hubCenter = hubCenter;
    this.terrainSource = this.createTerrainSource(worldConfig, worldLayout, hubCenter);
    this.terrainStreamer = new TerrainStreamer(scene, this.terrainSource, {
      nearDistance: rendering.terrainNearDistance,
      farDistance: rendering.terrainFarDistance,
      farStep: rendering.terrainFarStep,
      shadowGenerator: this.shadowGenerator,
      shadowDistance: rendering.terrainShadowDistance,
    });
    this.caves = this.chunkedWorld ? new CaveRenderer(scene, this.chunkedWorld, this.terrainStreamer.material) : null;
    this.decorationDistance = rendering.decorationDistance;
    this.groundCoverDistance = rendering.groundCoverDistance;
    this.setupFog(rendering);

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
        if (!buckets.has(key)) buckets.set(key, { decorations: [], nodes: [], grasses: [] });
        buckets.get(key)[kind].push(item);
      };
      for (const decoration of worldLayout.decorations) add('decorations', decoration, decoration.x, decoration.z);
      for (const node of worldLayout.resourceNodes) add('nodes', node, node.x, node.z);
      for (const grass of worldLayout.grasses) add('grasses', grass, grass.x, grass.z);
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
    const cullRadius = [[this.decorationPrototypes.tree, 1.6], [this.decorationPrototypes.rock, 0.7], [this.decorationPrototypes.grass, 0.35], [this.decorationPrototypes.flower, 0.35], [this.decorationPrototypes.pickGrass, 0.6]];
    for (const [meshes, radius] of cullRadius) for (const mesh of meshes) this.culledDecorations.set(mesh, new CulledThinInstances(mesh, radius));
    this.cullFrame = 0;
    this.lastCullMatrix = null;
    this.setupImpostors(rendering);
    // 遠くの資源の写真は一度だけ撮ったもの。描画の中身が捨てられて作り直されたら（スマホで裏に回して戻ったとき）撮り直す
    scene.getEngine().onContextRestoredObservable.add(() => {
      const { mesh, material, albedo, normal } = this.impostors;
      this.setupImpostors(rendering);
      for (const old of [mesh, material, albedo, normal]) old.dispose();
    });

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
          world.terrainCell(x, z, scratch);
          return scratch.lake ? -LAKE_DEPTH : scratch.level;
        }
        : topAt,
      fastBiomeAt: world ? (x, z) => (world.inside(x, z) ? world.computeCell(x, z, scratch).biome : 0) : biomeAt,
      // 斜面（巨大ワールドだけ）。上る向き 0〜3、なければ -1
      slopeAt: world ? (x, z) => (inner(x, z) ? world.slopeAt(x, z) : -1) : null,
      isDeep: world ? (x, z) => inner(x, z) && world.isDeep(x, z) : null, // 泳げない深い水（水面を暗く塗る）
      fastSlopeAt: world ? (x, z) => (inner(x, z) ? world.slopeDirAt(x, z) : -1) : null,
      isCaveOpening: world ? (x, z) => world.caves.isOpening(x, z) : null,
      skirtBottom: world ? (x, z, size) => world.caves.skirtBottom(x, z, size) : null,
      patch: (x, z) => patchNoise(x * 0.09, z * 0.09),
    };
  }

  /**
   * 昼夜の光（1.0.0 仕様 13.5）。elevation = 太陽の高さ（-1〜1）、fraction = 1日の位置（0〜1）。
   * 夜は月明かりの青い光にして、真っ暗にはしない（nightLight が明るさの下限）。
   * 0.5 分ぶん以上変わったときだけ書き換える（毎フレームは計算しない）。
   */
  applyDaylight(elevation, fraction, nightLight = 0.32, force = false) {
    if (!this.hemi || !this.sun) return;
    if (!force && this.lastDaylight !== undefined && Math.abs(this.lastDaylight - fraction) < 0.5 / 1440) return;
    this.lastDaylight = fraction;
    const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
    const day = smooth(-0.12, 0.22, elevation);
    const dusk = Math.max(0, 1 - Math.abs(elevation) / 0.28) * 0.85;
    const hex = (h) => Color3.FromHexString(h);
    const mix = (a, b, t) => Color3.Lerp(a, b, t);
    // 夜の色（2026-12-16 ユーザー決定「夜は明るくする」で、空・地面・環境光の夜の色を明るめにした）
    const C = this.daylightColors ??= {
      skyDay: hex('#b4c6cf'), skyDusk: hex('#d9a288'), skyNight: hex('#33445f'),
      hemiDay: hex('#d8e4ee'), hemiNight: hex('#93a6cf'),
      groundDay: hex('#7d6a55'), groundNight: hex('#454857'),
      sunDay: hex('#fff6e8'), sunDusk: hex('#ffb07a'), moon: hex('#bccbec'),
      ambDay: new Color3(0.25, 0.27, 0.3), ambNight: new Color3(0.19, 0.21, 0.27),
    };
    const light = nightLight + (1 - nightLight) * day;
    let sky = mix(C.skyNight, C.skyDay, day);
    sky = mix(sky, C.skyDusk, dusk * 0.7);
    this.scene.clearColor = new Color4(sky.r, sky.g, sky.b, 1);
    if (this.scene.fogMode) this.scene.fogColor = sky.clone();
    this.hemi.intensity = 0.7 * (0.55 + 0.45 * light);
    this.hemi.diffuse = mix(C.hemiNight, C.hemiDay, day);
    this.hemi.groundColor = mix(C.groundNight, C.groundDay, day);
    this.scene.ambientColor = Color3.Lerp(C.ambNight, C.ambDay, day);
    // 昼は太陽、夜は月（同じ光を使い回す）。影の向きは空を東から西へゆっくり回る
    const sunUp = elevation > -0.05;
    this.sun.intensity = sunUp ? 1.1 * Math.max(0.15, day) : Math.max(0.32, 0.85 * nightLight); // 月の光も夜の明るさに合わせる
    this.sun.diffuse = sunUp ? mix(C.sunDay, C.sunDusk, dusk) : C.moon.clone();
    const arc = ((sunUp ? fraction : (fraction + 0.5) % 1) - 0.5) * Math.PI * 0.9;
    const bx = 0.45;
    const bz = 0.7;
    this.sun.direction.set(bx * Math.cos(arc) - bz * Math.sin(arc), -1, bx * Math.sin(arc) + bz * Math.cos(arc));
    this.shadowGenerator?.setDarkness(sunUp ? 0.35 + (1 - day) * 0.3 : 0.7);
    // 主人公のトゥーン材質は独自の光なので、明るさだけ合わせる
    const toon = this.scene.getMaterialByName?.('hero_toon');
    this.heroExposure = 1.04 * (0.5 + 0.5 * light);
    if (toon?.setFloat) toon.setFloat('uExposure', this.heroExposure);
  }

  /** 遠景を霧で溶かす（遠さが分かり、短くした描画距離の端も見えない） */
  setupFog(rendering) {
    const scene = this.scene;
    scene.fogMode = BABYLON.Scene.FOGMODE_LINEAR;
    const clear = scene.clearColor;
    scene.fogColor = new Color3(clear.r, clear.g, clear.b);
    this.shiftFog(0);
  }

  /** 霧の始まりと終わりを、カメラを引いたぶん遠ざける（工場の見渡し） */
  shiftFog(distance) {
    const { fogStart, fogEnd } = this.data.config.rendering;
    this.scene.fogStart = fogStart + distance;
    this.scene.fogEnd = fogEnd + distance;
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
      this.caves?.update(cx, cz, this.decorationDistance);
    }
    this.cullDecorations();
    // 影は見ている所の周りだけ（広いワールドでも影の細かさを保つ）
    if (this.sun) this.followShadows(camera, target);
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
    // 遠いもの（見ている点から impostorNearDistance より先）はインポスターへ
    const impostors = this.impostors?.ready ? this.impostors : null;
    const camera = this.scene.activeCamera;
    const target = camera?.target ?? this.streamCenter;
    // 地形の陰に隠れた遠くの物は描かない（影の範囲の外＝インポスターになる物だけ。近くは影や選択に関わるので対象外）
    const occluded = camera ? (this.buildHorizon(camera.globalPosition), this.horizonTest ?? (this.horizonTest = (x, top, z) => this.isHiddenByTerrain(x, top, z))) : null;
    if (impostors) impostors.begin();
    else if (this.impostors) this.impostors.mesh.isVisible = false;
    // 余裕: 3フレーム分のカメラの動きと、画面のすぐ外から落ちる影
    for (const [mesh, culled] of this.culledDecorations) {
      const proto = impostors ? (this.decorationProtoIndex.get(mesh) ?? -1) : -1;
      culled.cull(planes, 6, proto >= 0 ? { sink: impostors, proto, x: target.x, z: target.z, near2: this.impostorNear2, occluded } : null);
    }
    // 鉱床: 遠いものは3Dモデルを止めて板で描く（採掘などの計算はモデルと関係なく続く）
    for (const entry of this.shownNodeEntries ?? []) {
      const { model, proto, x, y, z } = entry;
      let far = false;
      if (impostors && proto >= 0) {
        const dx = x - target.x;
        const dz = z - target.z;
        far = dx * dx + dz * dz > this.impostorNear2;
      }
      if (far) {
        let inside = true;
        for (let p = 0; p < 6; p += 1) {
          const plane = planes[p];
          if (plane.normal.x * x + plane.normal.y * (y + 0.5) + plane.normal.z * z + plane.d < -2) { inside = false; break; }
        }
        if (inside && !(occluded && occluded(x, y + 1.2, z))) impostors.pushAt(proto, x, y, z);
      }
      if (entry.far !== far) {
        entry.far = far;
        model.root.setEnabled(!far);
      }
    }
    if (impostors) impostors.end();
  }

  /**
   * 遠くの資源（木・岩・鉱床・液体の湧き出し口）を八面体インポスターで描く準備（2026-12-04）。
   * 描画範囲は変えず、見ている点から impostorNearDistance より遠いものを板に差し替える。
   * 影の範囲（shadowSize の半分）より外だけにして、影の見た目は変えない。設備には使わない（ユーザー指示）。
   */
  setupImpostors(rendering) {
    const near = rendering.impostorNearDistance;
    this.impostorNear2 = near * near;
    this.impostors = null;
    this.nodeImpostorProto = new Map();
    // 軽量化は常に有効（オプションで選ばせない：2026-12-04 ユーザー指示）
    const prototypes = this.decorationPrototypes;
    const sources = [];
    for (const mesh of [...prototypes.tree, ...prototypes.rock]) sources.push({ key: mesh.name, mesh });
    // 鉱床は資源ごとに1つの見本（純度「普通」・決まった乱数）を撮る。遠くでは見本の形で描く
    const temporary = [];
    for (const resource of ['iron_ore', 'copper_ore', 'coal', 'limestone', 'sulfur', 'bauxite', 'water', 'crude_oil', 'geyser', 'quartz', 'nickel_ore', 'lead_ore', 'zinc_ore']) {
      const random = createSeededRandom(4242);
      const model = resource === 'water' || resource === 'crude_oil' || resource === 'geyser'
        ? buildFluidSourceModel(this.scene, resource, 'normal', random)
        : buildOreNodeModel(this.scene, 'normal', random, resource);
      const mesh = model.root.getChildMeshes().find((m) => m.getTotalVertices() > 0 && !m.metadata?.noShadow);
      if (mesh) {
        mesh.setEnabled(false);
        sources.push({ key: `node:${resource}`, mesh });
      }
      temporary.push(model.root);
    }
    this.impostors = new ImpostorSystem(this.scene, sources, { frameSize: rendering.impostorFrameSize });
    this.decorationProtoIndex = new Map();
    for (const mesh of [...prototypes.tree, ...prototypes.rock]) this.decorationProtoIndex.set(mesh, this.impostors.protoIndex(mesh.name));
    this.impostors.onReady = () => {
      for (const root of temporary) root.dispose(false, false); // 材質は共有なので残す
      this.lastCullMatrix = null; // 撮れたら選び直す
    };
  }

  /**
   * 地形の陰に隠れた遠くの資源を描かないための「地平線の表」（2026-12-04）。
   * カメラの周りを方位 256 本に分け、各方位で 2 ブロックごとに「そこまでの地形の一番高い見上げ角（傾き）」を記録する。
   * 物のてっぺんの傾きがその手前の地平線より低ければ、地形に隠れていて見えない。隣の方位も見て、少しでも見える物は残す。
   * 判定は1本あたり表を1回引くだけ。表はカメラが動いたときだけ作り直す。描画だけを省き、ゲームの計算には関係しない。
   */
  buildHorizon(camPos) {
    const BINS = 256;
    const STEP = 2;
    const maxDistance = this.decorationDistance + 60; // カメラは見ている点より手前にあるので余裕を足す
    const steps = Math.ceil(maxDistance / STEP);
    if (!this.horizon || this.horizon.steps !== steps) this.horizon = { bins: BINS, step: STEP, steps, table: new Float32Array(BINS * steps), x: NaN, y: NaN, z: NaN };
    const h = this.horizon;
    if (Math.abs(h.x - camPos.x) < 0.25 && Math.abs(h.y - camPos.y) < 0.25 && Math.abs(h.z - camPos.z) < 0.25) return h;
    h.x = camPos.x; h.y = camPos.y; h.z = camPos.z;
    const sample = this.occlusionSampler ?? (this.occlusionSampler = this.makeOcclusionSampler());
    const table = h.table;
    for (let b = 0; b < BINS; b += 1) {
      const angle = (b / BINS) * Math.PI * 2;
      const dx = Math.cos(angle);
      const dz = Math.sin(angle);
      let best = -Infinity;
      for (let k = 0; k < steps; k += 1) {
        const d = (k + 1) * STEP;
        const ground = sample(camPos.x + dx * d, camPos.z + dz * d);
        const slope = (ground - camPos.y) / d;
        if (slope > best) best = slope;
        table[b * steps + k] = best;
      }
    }
    return h;
  }

  /** 地形の高さ（地平線の表づくり用）。まだ作られていないチャンクは「隠さない」扱い */
  makeOcclusionSampler() {
    const source = this.terrainSource;
    const world = this.chunkedWorld;
    if (!world) return (x, z) => source.topAt(Math.floor(x), Math.floor(z));
    const { border, sizeX, sizeZ } = source;
    let lastKey = NaN;
    let lastChunk = null;
    return (fx, fz) => {
      const x = Math.floor(fx);
      const z = Math.floor(fz);
      if (x < border || z < border || x >= sizeX - border || z >= sizeZ - border) return source.topAt(x, z);
      const key = world.chunkKey(Math.floor(x / CHUNK_SIZE), Math.floor(z / CHUNK_SIZE));
      if (key !== lastKey) {
        lastKey = key;
        lastChunk = world.chunks.get(key) ?? null;
      }
      if (!lastChunk) return -Infinity;
      const index = (z & (CHUNK_SIZE - 1)) * CHUNK_SIZE + (x & (CHUNK_SIZE - 1));
      return lastChunk.lake[index] === 1 ? -LAKE_DEPTH : lastChunk.levels[index];
    };
  }

  /** 地形に隠れているか（top は物のてっぺんの高さ） */
  isHiddenByTerrain(x, top, z) {
    const h = this.horizon;
    const dx = x - h.x;
    const dz = z - h.z;
    const d = Math.sqrt(dx * dx + dz * dz);
    // 物の足元の 3 ブロックは見ない（立っている段そのもので隠さない）
    const k = Math.floor((d - 3) / h.step) - 1;
    if (k < 0) return false;
    const kk = Math.min(k, h.steps - 1);
    let bin = Math.floor(((Math.atan2(dz, dx) / (Math.PI * 2)) + 1) * h.bins) % h.bins;
    const base = kk;
    const t = h.table;
    const n = h.bins;
    const steps = h.steps;
    const horizon = Math.min(t[bin * steps + base], t[((bin + 1) % n) * steps + base], t[((bin + n - 1) % n) * steps + base]);
    return (top + 0.3 - h.y) / d < horizon;
  }

  /** 鉱床の見本の番号（無い資源は -1 = いつも3D） */
  nodeProto(resource) {
    if (!this.impostors) return -1;
    if (!this.nodeImpostorProto.has(resource)) this.nodeImpostorProto.set(resource, this.impostors.protoIndex(`node:${resource}`));
    return this.nodeImpostorProto.get(resource);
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
      return { decorations: chunk?.decorations ?? [], nodes: chunk ? [...chunk.nodes, ...chunk.caveNodes] : [], grasses: chunk?.grasses ?? [] };
    }
    return this.legacyBuckets.get(TerrainStreamer.key(cx, cz)) ?? { decorations: [], nodes: [], grasses: [] };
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
    this.rockInstances = new Map();
    const shownNodes = new Set();
    for (const c of chunks) {
      const content = this.chunkContent(c.cx, c.cz);
      for (const decoration of content.decorations) {
        if (decoration.kind === 'tree' && this.isTreeCut(decoration.id)) continue;
        if (decoration.kind !== 'tree' && this.removedRocks?.has(decoration.id)) continue; // ベンチマークの道を通すためにどけた岩
        const variants = this.decorationVariants(decoration);
        const variant = variants[(((decoration.x * 7 + decoration.z * 13) % variants.length) + variants.length) % variants.length]; // 負の座標でも 0 以上
        const index = push(variant, decoration.x + 0.5, decoration.y ?? 0, decoration.z + 0.5, decoration.scale, decoration.angle, decoration.kind === 'tree' ? decoration.id : null);
        if (decoration.kind === 'tree') this.treeInstances.set(decoration.id, { mesh: variant, index });
        else this.rockInstances.set(decoration.id, { mesh: variant, index });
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
    this.shownNodeEntries = [];
    for (const [id, model] of this.nodeModels) {
      if (shownNodes.has(id)) {
        model.root.setEnabled(true);
        const p = model.root.position;
        this.shownNodeEntries.push({ model, proto: id.startsWith('cave_') ? -1 : this.nodeProto(model.resource), x: p.x, y: p.y, z: p.z, far: false });
      }
      else if (pruneHidden) {
        model.root.dispose(false, false); // 材質は他の鉱床と共有なので残す
        this.nodeModels.delete(id);
      } else model.root.setEnabled(false);
    }
    this.refreshGroundCover();
  }

  /** その木・岩に使う形の候補。バイオームごとに biomes.json の treeModels / rockModels で決める */
  decorationVariants({ kind, biome }) {
    this.biomeVariants ??= new Map();
    const key = `${kind}:${biome}`;
    if (!this.biomeVariants.has(key)) {
      const all = this.decorationPrototypes[kind];
      const biomes = this.data.biomes ?? [];
      const namesOf = (id) => biomes.find((entry) => entry.id === id)?.[kind === 'tree' ? 'treeModels' : 'rockModels'] ?? [];
      // 木の無いバイオーム（間欠泉）に木が生えたとき（スタート地点の林など）は草原の木にする
      const names = namesOf(biome).length ? namesOf(biome) : namesOf('plains');
      const picked = names.map((name) => all.find((mesh) => mesh.name === name)).filter(Boolean);
      this.biomeVariants.set(key, picked.length ? picked : all);
    }
    return this.biomeVariants.get(key);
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
          if (this.terrainMap?.isLake(cellX, cellZ) || this.chunkedWorld?.caves.isOpening(cellX, cellZ)) continue;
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
    this.refreshPickGrass(chunks);
    this.lastCullMatrix = null;
  }

  /** 摘める草。設備のあるセルの分は、飾りの草と同じく隠すだけにする（撤去すると戻る） */
  refreshPickGrass(chunks) {
    const mesh = this.decorationPrototypes.pickGrass[0];
    const values = [];
    const ids = [];
    const blocked = [];
    for (const c of chunks) {
      for (const grass of this.chunkContent(c.cx, c.cz).grasses) {
        if (this.isGrassPicked(grass.id)) continue;
        const index = ids.length;
        writeYawMatrix(values, index * 16, grass.x + 0.5, grass.y ?? 0, grass.z + 0.5, grass.scale, grass.angle);
        ids.push(grass.id);
        const cellKey = BuildGrid.key(grass.x, grass.z);
        if (!this.groundCoverByCell.has(cellKey)) this.groundCoverByCell.set(cellKey, []);
        this.groundCoverByCell.get(cellKey).push({ mesh, index, grassId: grass.id });
        if (this.isCoverBlocked(grass.x, grass.z)) blocked.push(index);
      }
    }
    mesh.isPickable = ids.length > 0;
    mesh.thinInstanceEnablePicking = true;
    mesh.metadata = { ...(mesh.metadata ?? {}), pickType: 'grass', treeIds: ids };
    const culled = this.culledDecorations.get(mesh);
    culled.setAll(values, ids.length, ids);
    for (const index of blocked) culled.setHidden(index, true);
    mesh.isVisible = ids.length > 0;
  }

  /** 摘んだ草を消す */
  removeGrass(grass) {
    const list = this.groundCoverByCell.get(BuildGrid.key(grass.x, grass.z));
    const at = list?.findIndex((entry) => entry.grassId === grass.id) ?? -1;
    if (at < 0) return;
    const [entry] = list.splice(at, 1);
    this.culledDecorations.get(entry.mesh)?.setHidden(entry.index, true);
  }

  /** ワールド外周の丘の上にも木を生やす（見た目だけ・小さいワールドのみ） */
  createHillForest(worldConfig) {
    const random = createSeededRandom(worldConfig.seed + 55);
    const trees = this.decorationVariants({ kind: 'tree', biome: 'plains' });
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

  /** 岩をどける（ベンチマークのコースを作るときだけ使う。ふつうの遊びでは岩は消えない） */
  removeRock(rockId) {
    (this.removedRocks ??= new Set()).add(rockId); // main.js が Game の removedRocks を渡している
    const entry = this.rockInstances?.get(rockId);
    if (!entry) return;
    this.culledDecorations.get(entry.mesh)?.setHidden(entry.index, true);
    this.rockInstances.delete(rockId);
  }

  /** 設備の置かれたセルの草花を隠す／戻す */
  setGroundCoverHidden(cells, hidden) {
    for (const cell of cells) {
      if (cell.y !== undefined && this.isUnderground(cell.x, cell.z, cell.y)) continue; // 洞窟の中の物の真上の草は、そのまま
      for (const entry of this.groundCoverByCell.get(BuildGrid.key(cell.x, cell.z)) ?? []) {
        this.culledDecorations?.get(entry.mesh)?.setHidden(entry.index, hidden);
      }
    }
  }

  addResourceNodeModel(node) {
    const random = createSeededRandom(node.x * 1000 + node.z);
    const model = node.resource === 'water' || node.resource === 'crude_oil' || node.resource === 'geyser'
      ? buildFluidSourceModel(this.scene, node.resource, node.purity, random)
      : buildOreNodeModel(this.scene, node.purity, random, node.resource);
    model.root.position.set(node.x + 1, node.y ?? 0, node.z + 1);
    model.resource = node.resource;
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
   * @param {((x: number, z: number) => number)|null} groundAt 地面の高さの代わりに使う高さ（撤去の高さ切り替えは土台を除いた地形から数える）
   */
  updateGridPatch(centerX, centerZ, offset = 0, groundAt = null) {
    const key = `${centerX},${centerZ},${offset},${(groundAt ?? this.groundLevelAt)(centerX, centerZ)}`;
    if (this.gridKey === key && this.gridLines) return;
    this.gridKey = key;
    this.gridLines?.dispose();
    const radius = 12;
    const border = this.gridBorder;
    const lines = [];
    const level = (x, z) => (groundAt ? groundAt(x, z) : this.groundLevelAt(x, z)) + offset + 0.03;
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

  /**
   * 建築モードの見た目（1.0.0）: プレイヤーを隠し、いた場所に光る球のマーカーを出す。
   * position が null なら元に戻す。
   */
  setBuildView(position) {
    const on = Boolean(position);
    const root = this.playerModel?.root;
    if (root) {
      // 乗り物に乗っていて元から隠れているときは、戻すときも隠したまま
      if (on && !this.buildViewOn) this.playerWasEnabled = root.isEnabled();
      root.setEnabled(on ? false : this.playerWasEnabled ?? true);
    }
    this.buildViewOn = on;
    if (!this.buildMarker) {
      const marker = BABYLON.MeshBuilder.CreateSphere('build_player_marker', { diameter: 0.7, segments: 12 }, this.scene);
      const material = new BABYLON.StandardMaterial('build_player_marker_mat', this.scene);
      material.diffuseColor = BABYLON.Color3.FromHexString('#63e3d1');
      material.emissiveColor = BABYLON.Color3.FromHexString('#3fb8a8');
      material.specularColor = BABYLON.Color3.Black();
      material.alpha = 0.85;
      marker.material = material;
      marker.isPickable = false;
      marker.metadata = { noShadow: true };
      this.buildMarker = marker;
    }
    this.buildMarker.setEnabled(on);
    if (on) {
      this.buildMarkerBase = position.y;
      this.buildMarker.position.set(position.x, position.y + 0.9, position.z);
    }
  }

  /** 建築モードの縦スライス: y より上を描かない（null で解除）。透視ではなく「その層の全体が見える」切り方 */
  setSlice(y) {
    this.sliceY = y;
    this.scene.clipPlane = y === null || y === undefined ? null : new BABYLON.Plane(0, 1, 0, -y);
  }

  /**
   * 洞窟の中を見る（2.57.0）。cave=主人公のいる洞窟（外なら null）、cutY=離れたカメラで切る高さ（一人称なら null）。
   * 昼夜の光（applyDaylight）を決めたあとに、毎フレーム呼ぶ
   */
  updateCave(cave, cutY, deltaSeconds) {
    if (!this.caves) return;
    const cut = cave && cutY !== null;
    this.caves.setView(cut ? cave : null, cutY ?? 0);
    if (!cave && this.caves.light <= 0) return;
    const hero = this.scene.getMaterialByName?.('hero_toon');
    this.caves.updateLight(Boolean(cave), deltaSeconds, { hemi: this.hemi, sun: this.sun, hero, exposure: this.heroExposure ?? 1 });
    this.lastDaylight = undefined; // 次のフレームで、昼夜の光から決め直す
  }

  /** 屋根の一覧 [{ id, y }] のうち、今見えているいちばん上の物（無ければ null） */
  visibleRoofAt(list) {
    return list.filter((roof) => !this.roofs.isHidden(roof.y)).sort((a, b) => b.y - a.y)[0] ?? null;
  }

  /** 毎フレーム: マーカーをゆっくり上下させる */
  animateBuildMarker(deltaSeconds) {
    const marker = this.buildMarker;
    if (!marker || !marker.isEnabled()) return;
    this.buildMarkerPhase = (this.buildMarkerPhase ?? 0) + deltaSeconds * 2.4;
    marker.position.y = this.buildMarkerBase + 0.9 + Math.sin(this.buildMarkerPhase) * 0.12;
  }

  /** パラシュートの傘（仕様 4-5）。プレイヤーの頭上に出す */
  setParachute(open) {
    const root = this.playerModel?.root;
    if (!root) return;
    if (!this.parachuteMesh) {
      const canopy = BABYLON.MeshBuilder.CreateSphere('parachute_canopy', { diameter: 3.2, segments: 10, slice: 0.5, sideOrientation: BABYLON.Mesh.DOUBLESIDE }, this.scene);
      canopy.scaling.y = 0.45;
      const material = new BABYLON.StandardMaterial('parachute_mat', this.scene);
      material.diffuseColor = BABYLON.Color3.FromHexString('#d86a3a');
      material.emissiveColor = BABYLON.Color3.FromHexString('#3a1a0c');
      material.specularColor = BABYLON.Color3.Black();
      canopy.material = material;
      canopy.isPickable = false;
      const lines = [];
      for (let i = 0; i < 6; i += 1) {
        const a = (i / 6) * Math.PI * 2;
        lines.push([new BABYLON.Vector3(Math.cos(a) * 1.55, 0, Math.sin(a) * 1.55), new BABYLON.Vector3(0, -1.6, 0)]);
      }
      const cords = BABYLON.MeshBuilder.CreateLineSystem('parachute_cords', { lines }, this.scene);
      cords.color = BABYLON.Color3.FromHexString('#2a2a2a');
      cords.isPickable = false;
      const holder = new BABYLON.TransformNode('parachute_root', this.scene);
      canopy.parent = holder;
      cords.parent = holder;
      this.parachuteMesh = holder;
    }
    this.parachuteMesh.parent = root;
    this.parachuteMesh.position.set(0, 3.3, 0);
    this.parachuteMesh.setEnabled(Boolean(open));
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
      const rails = def.gauge === 2 ? this.wideRails : this.rails;
      rails.markDirty();
      const cells = def.gauge === 2 ? groundCells(def, building) : [{ x: building.x, z: building.z }];
      this.setGroundCoverHidden(cells, true);
      this.buildingModels.set(building.id, { model: { root: { dispose: () => rails.markDirty() } }, def, cells });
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
    if (def.kind === 'signal_wire') {
      // 銅線は farmRenderer が線でまとめて描く
      const cells = [{ x: building.x, z: building.z }];
      this.setGroundCoverHidden(cells, true);
      this.buildingModels.set(building.id, { model: { root: { dispose: () => {} } }, def, cells });
      return;
    }
    if (def.kind === 'roof') {
      this.roofs.markDirty();
      this.buildingModels.set(building.id, { model: { root: { dispose: () => this.roofs.markDirty() } }, def, cells: [] });
      return;
    }
    if (def.kind === 'wire') {
      const model = buildWireModel(this.scene, building.path ?? [], def.hose);
      this.finishVertexModel(model, building);
      return;
    }
    const factory = this.modelFactoryFor(def);
    // ベルトの口の穴は設備ごとに場所が違うので、穴のある設備は同じモデルでも原型を分ける
    const instanceKey = factory ? `model:${def.model}${hasBeltPorts(def) ? `:${def.id}` : ''}` : `generic:${def.id}`;
    // ぴったり重なった面は作った時点で離しておく（2026-12-10 ちらつき対策、coplanarFix.js）
    const buildModel = () => {
      const built = factory ? factory(this.scene) : buildGenericModel(this.scene, def);
      separateCoplanarFaces(built?.root, instanceKey);
      carvePortHoles(built?.root, def);
      return built;
    };
    const model = buildModel();
    // 動かない部品は種類ごとの原型のインスタンスにして、まとめて描く
    this.instancer.prepare(instanceKey, buildModel);
    const batchStatic = this.data.config.rendering?.batchBuildings !== false;
    this.instancer.apply(instanceKey, model, { batch: batchStatic });
    if (def.kind === 'pole') {
      model.root.position.set(building.x, building.y ?? 0, building.z);
      this.finishVertexModel(model, building);
      return;
    }
    const center = footprintCenter(building.x, building.z, def.size, building.rotation);
    model.root.position.set(center.x, 0, center.z);
    model.root.rotation.y = (building.rotation * Math.PI) / 2;
    if (def.kind === 'wall') {
      // 壁はグリッドの縁に沿って置く（X 方向に作ったモデルを縦の線では 90° 回す）
      const box = wallBox(def, building);
      model.root.position.set(box.cx, 0, box.cz);
      model.root.rotation.y = box.axis === 'h' ? 0 : Math.PI / 2;
    }
    this.fitModelToSize(model, def);

    for (const mesh of model.root.getChildMeshes()) {
      mesh.metadata = { ...(mesh.metadata ?? {}), pickType: 'building', buildingId: building.id };
      mesh.receiveShadows = true;
    }
    model.root.position.y = building.y ?? 0;
    this.addShadowCaster(model.root);
    const batchList = batchStatic ? (model.batchParts ??= []) : null;
    this.addPortMarkers(model.root, def, building, batchList);
    if (isPowerDef(def)) this.addPowerConnector(model.root, def, building, batchList);
    const cells = coveredCells(def, building);
    this.buildingModels.set(building.id, { model, def, cells });
    this.setGroundCoverHidden(cells, true);
    freezeStatic(model.root);
    this.registerBatch(building.id, model);
    if (def.track) (def.gauge === 2 ? this.wideRails : this.rails).markDirty(); // 線路一体型のターミナル: 自分の線路と隣の線路のつながりを描き直す
    if (def.roadLane) this.roads.markDirty(); // 道が一体になったターミナル（2026-12-05）
  }

  /** 設備の固有モデルを作る関数（無ければ null で、汎用の箱モデルになる） */
  modelFactoryFor(def) {
    // Object.hasOwn: モデル名 "constructor"（製作機）が Object.prototype.constructor に当たらないように
    const own = (table) => (Object.hasOwn(table, def.model) ? table[def.model] : undefined);
    return own(GIANT_HUB_MODEL_FACTORIES) ?? own(FARM_MODEL_FACTORIES) ?? own(BUILDING_MODEL_FACTORIES) ?? own(POWER_MODEL_FACTORIES) ?? own(STORAGE_MODEL_FACTORIES) ?? own(STRUCTURE_MODEL_FACTORIES) ?? own(RAIL_MODEL_FACTORIES) ?? own(FLUID_MODEL_FACTORIES) ?? own(GAS_MODEL_FACTORIES) ?? own(PRODUCTION_MODEL_FACTORIES) ?? null;
  }

  /** プレビューに使うモデル。巨大Hubは中の施設まで建った形で見せる */
  previewModel(def, parts = undefined) {
    if (def.id === GIANT_HUB_ID) return buildGiantHubPreview(this.scene, this.data, (part) => this.previewModel(part), parts);
    const factory = this.modelFactoryFor(def);
    const model = factory ? factory(this.scene) : buildGenericModel(this.scene, def);
    carvePortHoles(model?.root, def);
    return model;
  }

  /**
   * 建築プレビューの実物の形（2026-12-16 仕様「建築プレビューは実物の形で出す」）。
   * 設備の本物のモデルを半透明にし、置ける＝緑・置けない＝赤の色を薄く重ねる。種類ごとに1つ作って使い回す
   */
  ghostModelFor(def) {
    if (this.ghostModelDef === def.id) return this.ghostModel;
    this.disposeGhostModel();
    let model = null;
    try {
      model = this.previewModel(def);
    } catch {
      model = null;
    }
    if (!model?.root) return null;
    this.fitModelToSize(model, def);
    for (const mesh of model.root.getChildMeshes()) {
      mesh.isPickable = false;
      mesh.visibility = 0.6;
      mesh.renderOverlay = true;
      mesh.overlayAlpha = 0.3;
      mesh.alwaysSelectAsActiveMesh = true;
    }
    this.ghostModel = model;
    this.ghostModelDef = def.id;
    return model;
  }

  /**
   * チュートリアルのホログラム（#745）: 置く場所と向きを、設備の実物の形の水色の影と、足元の矢印で示す。
   * spec: { typeId, x, z, y, rotation } か { belt: [{ x, z, y, dir }] }。null で消す
   */
  showHologram(spec) {
    const key = spec ? JSON.stringify(spec) : '';
    if (key === this.hologramKey) return;
    this.hologramKey = key;
    this.hologram?.dispose(false, false);
    this.hologram = null;
    if (!spec) return;
    const root = new TransformNode('tutorial_hologram', this.scene);
    this.hologram = root;
    this.hologramArrowMat ??= Object.assign(new StandardMaterial('hologram_arrow_mat', this.scene), {
      emissiveColor: HOLOGRAM_TINT, diffuseColor: Color3.Black(), disableLighting: true, backFaceCulling: false, alpha: 0.95,
    });
    const arrow = (x, y, z, dir, scale = 1) => {
      const mesh = buildFlatArrow(this.scene); // 回転0で南（-Z）向き
      mesh.material = this.hologramArrowMat;
      mesh.position.set(x, y, z);
      mesh.rotation.y = (dir * Math.PI) / 2;
      mesh.scaling.setAll(scale);
      mesh.parent = root;
    };
    if (spec.belt) {
      for (const cell of spec.belt) arrow(cell.x + 0.5, cell.y + 0.08, cell.z + 0.5, cell.dir, 1.15);
      return;
    }
    const def = this.data.buildings.get(spec.typeId);
    const model = this.previewModel(def);
    this.fitModelToSize(model, def);
    for (const mesh of model.root.getChildMeshes()) {
      mesh.isPickable = false;
      mesh.visibility = 0.42;
      mesh.renderOverlay = true;
      mesh.overlayColor = HOLOGRAM_TINT;
      mesh.overlayAlpha = 0.55;
    }
    const pole = def.kind === 'pole';
    const center = pole ? { x: spec.x, z: spec.z } : footprintCenter(spec.x, spec.z, def.size, spec.rotation);
    model.root.position.set(center.x, spec.y, center.z);
    model.root.rotation.y = (spec.rotation * Math.PI) / 2;
    model.root.parent = root;
    if (pole) return;
    // 足元の枠と、正面を示す矢印
    const size = rotatedSize(def.size, spec.rotation);
    const w = size.width / 2;
    const d = size.depth / 2;
    const y = spec.y + 0.06;
    const corners = [[-w, -d], [w, -d], [w, d], [-w, d], [-w, -d]].map(([dx, dz]) => new Vector3(center.x + dx, y, center.z + dz));
    const frame = MeshBuilder.CreateTube('hologram_frame', { path: corners, radius: 0.05, tessellation: 4 }, this.scene);
    frame.material = this.hologramArrowMat;
    frame.isPickable = false;
    frame.parent = root;
    const front = DIRS[spec.rotation];
    arrow(center.x + front.x * (w + 0.6), y, center.z + front.z * (d + 0.6), spec.rotation, 1.6);
  }

  disposeGhostModel() {
    this.ghostModel?.root?.dispose(false, false);
    this.ghostModel = null;
    this.ghostModelDef = null;
  }

  setGhostModelVisible(visible) {
    if (this.ghostModel?.root) this.ghostModel.root.setEnabled(visible);
  }

  /**
   * 設備の大きさを入出力の数に合わせて小さくした（2026-11-27）。モデルは元の大きさ（def.modelSize）で
   * 作ってあるので、中身を1つの節にまとめて床の大きさに合わせて縮める。高さは横の縮みの大きい方に合わせる。
   * root.scaling は置いたときの演出で使うので、縮めるのは子の節。
   */
  fitModelToSize(model, def) {
    if (!def.modelSize) return;
    const { x: sx, y: sy, z: sz } = modelScale(def);
    const body = new TransformNode(`${def.id}_body`, this.scene);
    for (const child of model.root.getChildren()) child.parent = body;
    body.parent = model.root;
    body.scaling.set(sx, sy, sz);
    // まとめ描き（thin instance）へ渡す部品の行列は instancer.apply の時点（縮める前）に root から見た置き方で作ってある。
    // ここで同じ縮みを掛けないと、動かない部品だけ元の大きさ（modelSize）のまま描かれ、見た目が判定の枠からはみ出す（1.2.1）
    if (model.batchParts?.length) {
      const scale = Matrix.Scaling(sx, sy, sz);
      for (const part of model.batchParts) part.local = part.local.multiply(scale);
    }
  }

  /** 動かない部品・搬入口の印を thin instance のまとめ描きに入れる（1.0.0 段階6） */
  registerBatch(buildingId, model) {
    if (!model.batchParts?.length) return;
    this.transportBatch ??= new ThinBatch(this.scene, this.shadowGenerator);
    model.root.computeWorldMatrix(true);
    this.transportBatch.addParts(buildingId, model.batchParts, model.root);
    model.root.metadata = { ...(model.root.metadata ?? {}), batchedId: buildingId };
    model.batchParts = null;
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
    this.registerBatch(building.id, model);
  }

  /**
   * 電線のプレビュー。from→to のたるんだ線と、両端の印。to が無ければ from の印だけ。
   * @param {{x,y,z}|null} from 始点（電柱・接続口）
   * @param {{x,y,z}|null} to 終点（つなぐ先。つなぐ先が無ければ地面のカーソル位置）
   */
  showWireGhost(from, to, isValid, hose = false) {
    this.hideGhost();
    this.wireGhost?.dispose();
    this.wireGhost = null;
    const material = isValid ? this.materials.get('#58d68d', { emissive: '#1d6b3d', alpha: 0.8 }) : this.materials.get('#e05a4f', { emissive: '#6b1d1d', alpha: 0.8 });
    const parts = [];
    if (from && to && Math.hypot(to.x - from.x, to.z - from.z) > 0.05) {
      parts.push(MeshBuilder.CreateTube('wire_ghost_cable', { path: wireCurve(from, to, hose), radius: 0.06, tessellation: 6 }, this.scene));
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
  addPowerConnector(root, def, building, batchList = null) {
    if (!this.powerConnectorPrototypes) {
      // 本体（まとめた1つのメッシュ）と光る枠（2026-12-16）の部品を原型にする
      const { root: proto } = buildPowerConnectorModel(this.scene);
      this.powerConnectorPrototypes = proto.getChildMeshes();
      for (const mesh of this.powerConnectorPrototypes) {
        mesh.parent = null;
        mesh.isVisible = false;
        mesh.isPickable = false;
      }
      proto.dispose();
    }
    if (!this.powerConnectorPrototypes.length) return;
    const center = footprintCenter(building.x, building.z, def.size, building.rotation);
    const point = connectorPoint(def, building);
    const local = rotateToLocal(point.x - center.x, point.z - center.z, building.rotation);
    const ly = point.y - (building.y ?? 0);
    const ry = ((point.side - building.rotation) * Math.PI) / 2;
    for (const proto of this.powerConnectorPrototypes) {
      if (batchList) {
        // まとめ描き（1.0.0 段階6）
        batchList.push({ proto, local: proto.computeWorldMatrix(true).multiply(BABYLON.Matrix.RotationY(ry)).multiply(BABYLON.Matrix.Translation(local.x, ly, local.z)) });
        continue;
      }
      const holder = new TransformNode('power_connector', this.scene);
      holder.parent = root;
      holder.position.set(local.x, ly, local.z);
      holder.rotation.y = ry;
      const marker = proto.createInstance('power_connector_i');
      marker.parent = holder;
      marker.position.copyFrom(proto.position);
      marker.metadata = { pickType: 'building', buildingId: building.id };
    }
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
        // 始点から電線が届かない所（2026-12-16）
        far: make('wire_anchor_far', '#e05a4f', '#6b1d1d', 1.1),
        // 外から選ぶ、洞窟の中のつなげる所。地面に隠れずに見える（2.57.0）
        cave: make('wire_anchor_cave', '#7fd6ff', '#2d7fa8', 1.1),
      };
      const { cave } = this.wireAnchorArrows;
      cave.material = cave.material.clone('wire_anchor_cave_mat');
      cave.material.depthFunction = BABYLON.Constants.ALWAYS;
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

  /**
   * 電線の届く範囲（2026-12-16 ユーザー決定「届く範囲の色表示」）。始点を中心に、電線の最大の長さの輪を緑で出す。
   * range = { x, y, z, radius } / null で隠す。輪は始点の高さに水平に置く（地形の起伏は見ない）
   */
  showWireRange(range) {
    if (!range) {
      if (this.wireRangeRing) this.wireRangeRing.isVisible = false;
      return;
    }
    if (!this.wireRangeRing || this.wireRangeRadius !== range.radius) {
      this.wireRangeRing?.dispose();
      const ring = MeshBuilder.CreateTorus('wire_range_ring', { diameter: range.radius * 2, thickness: 0.35, tessellation: 128 }, this.scene);
      ring.material = this.materials.get('#58d68d', { emissive: '#2f9a5d', alpha: 0.75 });
      ring.isPickable = false;
      ring.metadata = { noShadow: true };
      this.wireRangeRing = ring;
      this.wireRangeRadius = range.radius;
    }
    this.wireRangeRing.position.set(range.x, range.y, range.z);
    this.wireRangeRing.isVisible = true;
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

  /** 搬入口（青緑）・搬出口（橙）の穴の枠と矢印を付ける。穴は portHoles.js がモデルに開けてある */
  addPortMarkers(root, def, building, batchList = null) {
    if (!def.ports?.length) return;
    const center = footprintCenter(building.x, building.z, def.size, building.rotation);
    for (const port of worldPorts(def, building)) {
      const prototype = this.transportModels.portMarker(port.kind === 'fluid' ? 'fluid' : port.role === 'fuel' ? 'fuel' : port.io === 'in' ? 'in' : 'out', holeHeight(def));
      // ポートのセルの外側の面に置く（ワールド→ルートのローカルへ）
      const wx = port.x + 0.5 + DIRS[port.side].x * 0.5;
      const wz = port.z + 0.5 + DIRS[port.side].z * 0.5;
      const local = rotateToLocal(wx - center.x, wz - center.z, building.rotation);
      const ly = (port.y - (building.y ?? 0)) + 0.02;
      // マーカーの正面(-Z)をポートの外向きに合わせる（ローカル座標での回転）
      const ry = ((port.side - building.rotation) * Math.PI) / 2;
      if (batchList) {
        // まとめ描き: root の子として置いたのと同じ行列（原型の置き方 × 回転 × 位置）
        const m = prototype.computeWorldMatrix(true).multiply(BABYLON.Matrix.RotationY(ry)).multiply(BABYLON.Matrix.Translation(local.x, ly, local.z));
        batchList.push({ proto: prototype, local: m });
        continue;
      }
      const marker = prototype.createInstance('port_marker');
      marker.parent = root;
      marker.position.set(local.x, ly, local.z);
      marker.rotation.y = ry;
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
      else if (kind === 'slope') meshes = models.slopeBelt(def, building.shape.slope);
      else if (kind === 'lift') meshes = models.liftBelt(def, building.shape.lift);
      else if (building.curve) meshes = models.curvedBelt(def, building.curve);
      else meshes = models.flatBelt(def);
    } else {
      meshes = models.splitterOrMerger(def);
    }
    // 1.0.0 段階6: thin instance にまとめて描く（ベルト1本ずつのインスタンスは CPU が重かった）。設定で切れる
    const batched = this.data.config.rendering?.batchTransport !== false;
    if (batched) {
      this.transportBatch ??= new ThinBatch(this.scene, this.shadowGenerator);
      root.computeWorldMatrix(true);
      this.transportBatch.add(building.id, meshes, root);
      root.metadata = { batchedId: building.id };
    } else models.instantiate(meshes, root, metadata);

    // 高い位置にあるものは支柱で支える（見た目だけ）
    // 2026-12-16: 柱は1マスおき（マス目の市松）と、列の端にだけ立てる。柱は下の床（地形・土台・設備の上面）から立て、土台を突き抜けない
    const cells = buildingCells(def, building);
    const lowest = Math.min(...cells.map((cell) => cell.y));
    if (lowest >= 1 && shapeKind(building) !== 'lift' && this.needsSupport(building, def)) {
      const floor = this.floorAt ? this.floorAt(building.x + 0.5, building.z + 0.5, lowest) : 0;
      const height = lowest - floor;
      if (height > 0.05) {
        const support = models.support().createInstance('support_i');
        support.parent = root;
        support.position.set(0, floor - (building.y ?? 0), 0);
        // 原型の柱は高さ1。下の床から占有の一番低いセルの底まで伸ばす
        support.scaling.y = Math.max(0.2, height);
        support.isPickable = false;
        this.shadowGenerator.addShadowCaster(support, false);
      }
    }
    const ground = def.core ? coveredCells(def, building) : groundCells(def, building); // 巨大Hubは床の全部
    this.buildingModels.set(building.id, { model: { root }, def, cells: ground });
    this.setGroundCoverHidden(ground, true);
    freezeStatic(root);
  }

  /**
   * 高いベルトに柱を立てるか（2026-12-16 仕様: 柱は1マスおき＋端）。
   * 坂（階段式）・分岐機・合流機はいつも立てる。まっすぐなベルトは x+z が偶数のマスと、前か後ろが同じ高さの輸送設備につながっていない端
   */
  needsSupport(building, def) {
    if (def.kind !== 'belt' || shapeKind(building) === 'ramp') return true;
    if (shapeKind(building) === 'slope') return false; // 坂ベルトは坂の上にあり、柱は要らない
    if (((building.x + building.z) & 1) === 0) return true;
    if (!this.transportAt) return true;
    const y = building.y ?? 0;
    const front = DIRS[building.rotation];
    // 角のベルト（curve 1 / 2）は横から入る。出口はいつも正面
    const back = DIRS[(building.rotation + (building.curve ? (building.curve === 1 ? 1 : 3) : 2)) % 4];
    const fx = building.x + front.x;
    const fz = building.z + front.z;
    return !this.transportAt(fx, y, fz) || !this.transportAt(building.x + back.x, y, building.z + back.z);
  }

  /** (x, z) の周りの高いベルトを描き直す（端かどうかで柱が変わるため） */
  refreshSupportsAround(building) {
    if (!this.transportAt || !this.transportById) return;
    const y = building.y ?? 0;
    for (const d of DIRS) {
      const other = this.transportById(this.transportAt(building.x + d.x, y, building.z + d.z));
      if (!other || other.id === building.id || (other.y ?? 0) < 1) continue;
      if (!this.buildingModels.has(other.id)) continue;
      this.removeBuilding(other.id);
      this.addBuilding(other);
    }
  }

  /** 電源口を強く光らせるか（電線・電柱を選んで建築している間） */
  setPowerPortHighlight(on) {
    if (this.powerPortHighlight === on) return;
    this.powerPortHighlight = on;
    setPowerPortHighlight(this.scene, on);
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
    const weight = placeWeight(def);
    const feel = { light: [0.12, 0.1, 0.34, 0.45], medium: [0.16, 0.16, 0.42, 0.7], heavy: [0.2, 0.2, 0.5, 0.9], huge: [0.24, 0.24, 0.6, 1.1] }[weight];
    this.popAnims.set(root, { age: 0, baseY: root.position.y, strength: feel[0], fall: feel[1], settle: feel[2], height: feel[3] });
  }

  /** 撤去の演出: 縮みながら沈んで消える */
  popOut(building, def) {
    const center = footprintCenter(building.x, building.z, def.size, building.rotation);
    const size = rotatedSize(def.size, building.rotation);
    this.burstBudget = (this.burstBudget ?? 12) - 1;
    if (this.burstBudget >= 0) this.effects?.placeBurst(center.x, building.y ?? 0, center.z, size.width, size.depth, true);
  }

  /** 設置プレビューの吸着の動き（毎フレーム） */
  updateGhostSnap(deltaSeconds) {
    if (!this.ghost?.isVisible || !this.ghostBase || this.ghostSnapAge === undefined || this.ghostSnapAge > 0.2) return;
    this.ghostSnapAge += deltaSeconds;
    const t = Math.min(1, this.ghostSnapAge / 0.16);
    const k = 0.07 * Math.sin(t * Math.PI);
    const base = this.ghostBase;
    this.ghost.scaling.set(base.sx * (1 + k), base.sy * (1 - k * 0.6), base.sz * (1 + k));
    this.ghost.position.y = base.y + (base.sy * (1 - k * 0.6)) / 2;
    if (this.ghostModel?.root?.isEnabled()) this.ghostModel.root.scaling.set(1 + k, 1 - k * 0.6, 1 + k);
  }

  updatePopAnims(deltaSeconds) {
    this.updateGhostSnap(deltaSeconds);
    this.burstBudget = 12;
    if (this.popAnims?.size) {
      for (const [root, anim] of this.popAnims) {
        anim.age += deltaSeconds;
        if (root.isDisposed()) {
          this.popAnims.delete(root);
          continue;
        }
        // 1.0.0 段階7c（E19）: 落ちてきて着地で潰れ、少し伸びて行き過ぎてから収まる（減衰するばね）。重い物ほど深く・ゆっくり
        const fallTime = anim.fall ?? 0.16;
        const total = fallTime + (anim.settle ?? 0.42);
        const t = Math.min(1, anim.age / total);
        const fall = Math.min(1, anim.age / fallTime);
        const drop = (1 - fall) ** 2 * (anim.height ?? 0.7); // 加速しながら落ちる
        const after = Math.max(0, anim.age - fallTime);
        const squash = after > 0 ? (anim.strength ?? 0.16) * Math.exp(-after * 9) * Math.cos(after * 26) : 0;
        root.position.y = anim.baseY + drop;
        root.scaling.set(1 + squash * 0.5, 1 - squash, 1 + squash * 0.5);
        if (t >= 1) {
          root.position.y = anim.baseY;
          root.scaling.set(1, 1, 1);
          this.popAnims.delete(root);
          freezeStatic(root);
        }
        if (root.metadata?.batchedId != null) this.transportBatch?.sync(root.metadata.batchedId, root);
      }
    }
    if (this.dying?.length) {
      for (let index = this.dying.length - 1; index >= 0; index -= 1) {
        const item = this.dying[index];
        item.age += deltaSeconds;
        const t = Math.min(1, item.age / 0.18);
        const ease = t * t;
        item.root.scaling.set(1 - ease * 0.35, 1 - ease * 0.9, 1 - ease * 0.35);
        const batchedId = item.root.metadata?.batchedId;
        if (batchedId != null) this.transportBatch?.sync(batchedId, item.root);
        if (t >= 1) {
          if (batchedId != null) this.transportBatch?.remove(batchedId, item.root);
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
    } else {
      entry.model.root.dispose(false, false);
      this.transportBatch?.remove(buildingId);
    }
    this.buildingModels.delete(buildingId);
    if (entry.def?.track) (entry.def.gauge === 2 ? this.wideRails : this.rails).markDirty();
    if (entry.def?.roadLane) this.roads.markDirty();
    if (entry.cells) {
      // 土台が残っているセルの草花は隠したまま
      const cells = entry.floor ? entry.cells : entry.cells.filter((cell) => !this.isFloorCell(cell.x, cell.z));
      this.setGroundCoverHidden(cells, false);
    }
  }

  /* ---------------- 列車 ---------------- */
  addTrain(train) {
    if (train.gauge === 2) return this.addWideTrain(train);
    const passenger = train.kind === 'passenger'; // 旅客列車は旅客用の先頭車
    // 編成（2026-12-03）: 車両ごとに貨車（コンテナ）か客車か
    const cars = [trainCar(passenger ? buildPassengerLocoModel : buildLocomotiveModel, this.scene), ...train.wagons.map((wagon) => trainCar(wagon.type === 'power' ? (passenger ? buildPassengerLocoModel : buildLocomotiveModel) : wagon.type === 'coach' ? buildCoachModel : buildWagonModel, this.scene))];
    for (const car of cars) {
      for (const mesh of car.root.getChildMeshes()) {
        mesh.metadata = { ...(mesh.metadata ?? {}), pickType: 'train', trainId: train.id };
        mesh.receiveShadows = true;
      }
      this.addShadowCaster(car.root);
    }
    this.trainModels.set(train.id, { cars, train, signature: train.wagons.map((wagon) => wagon.type).join(',') });
  }

  /** 幅2の列車（2026-12-05）: 先頭車は動力ごと、後ろは車両の種類ごとのモデル */
  addWideTrain(train) {
    const lead = WIDE_TRAIN_MODELS[train.power] ?? WIDE_TRAIN_MODELS.diesel;
    // 最後尾の動力車は先頭車と同じモデル（向きは updateTrains で外向きに回す）
    const cars = [trainCar(lead, this.scene), ...train.wagons.map((wagon) => trainCar(wagon.type === 'power' ? lead : WIDE_TRAIN_MODELS[wagon.type] ?? WIDE_TRAIN_MODELS.container, this.scene))];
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
        car.animate?.(deltaSeconds, { speed: (train.speed ?? 0) * (flip ? -1 : 1), cargo: index > 0 ? train.wagons[index - 1].cargo : null, wagon: index > 0 ? train.wagons[index - 1] : null, powered: (index === 0 || train.wagons[index - 1].type === 'power') && train.powerSource === 'electric' });
      });
    }
  }

  /* ---------------- 車両 ---------------- */
  addVehicle(vehicle) {
    const factory = VEHICLE_MODEL_FACTORIES[vehicle.model] ?? VEHICLE_MODEL_FACTORIES.truck;
    const model = factory(this.scene);
    separateCoplanarFaces(model.root, `vehicle:${vehicle.model}`);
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
      // 石を乗り越えている探索車は、石の高さだけ車体を持ち上げる
      const targetY = (Math.abs(front - back) <= 1.01 ? (front + back) / 2 : center) + (vehicle.rockLift ?? 0);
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
        rock: vehicle.rockLift ?? 0,
        bumped: vehicle.bumped > 0,
        cargo: Boolean(vehicle.cargo) || Object.keys(vehicle.storage ?? {}).length > 0,
        cargoFill: vehicle.cargoFillRatio ?? 0,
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
    if (def.kind === 'wall') {
      const box = wallBox(def, { x, z, rotation, y });
      this.ghost.scaling.set(box.sx, box.height, box.sz);
      this.ghost.position.set(box.cx, y + box.height / 2, box.cz);
      this.ghost.material = isValid ? this.ghostValidMat : this.ghostInvalidMat;
      this.ghost.isVisible = true;
      this.ghostArrow.isVisible = false;
      this.setGhostModelVisible(false);
      this.showGhostPorts({ ...def, ports: [] }, x, z, rotation, y);
      return;
    }
    const size = rotatedSize(def.size, rotation);
    const center = footprintCenter(x, z, def.size, rotation);
    const height = def.size.height ?? 1;
    // 1.0.0 段階7c（E19）: プレビューが次のマスへ吸着した瞬間に、少しふくらんで戻る（動きは updateGhostSnap）
    const cellKey = `${def.id},${x},${z},${rotation},${y}`;
    if (cellKey !== this.ghostCellKey) {
      this.ghostCellKey = cellKey;
      this.ghostSnapAge = 0;
    }
    this.ghostBase = { sx: size.width - 0.04, sy: height, sz: size.depth - 0.04, y };
    this.ghost.scaling.set(this.ghostBase.sx, height, this.ghostBase.sz);
    this.ghost.position.set(center.x, y + height / 2, center.z);
    this.updateGhostSnap(0);
    this.ghost.material = isValid ? this.ghostValidMat : this.ghostInvalidMat;
    // 実物の形のプレビュー（乗り物・列車などモデルを作れないものは今までどおりの箱）
    const real = GHOST_BOX_KINDS.has(def.kind) ? null : this.ghostModelFor(def);
    if (real) {
      real.root.position.set(center.x, y, center.z);
      real.root.rotation.y = (rotation * Math.PI) / 2;
      const tint = isValid ? GHOST_VALID_TINT : GHOST_INVALID_TINT;
      for (const mesh of real.root.getChildMeshes()) mesh.overlayColor = tint;
      this.setGhostModelVisible(true);
      // 箱は足元の薄い枠だけにして、形は実物で見せる
      this.ghostBase.sy = 0.06;
      this.ghost.scaling.y = 0.06;
      this.ghost.position.y = y + 0.03;
    } else {
      this.setGhostModelVisible(false);
    }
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
  showLineGhost(pieces, isValid, started, { arrows = true, flat = false, corner = false, cube = null } = {}) {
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
        } else if (piece.shape?.slope) lift = 0.5; // 坂ベルト: 坂の真ん中の高さ
        box.position.set(cell.x + 0.5, cell.y + 0.17 + lift, cell.z + 0.5);
        box.scaling.y = flat ? 0.3 : 1;
        if (flat) box.position.y = cell.y + 0.05;
        if (cube) {
          // ブロック類は、判定に使う立方体のマスをそのまま見せる（ブロック・土台は上面の下、斜めブロック・斜面は低い端の上）
          box.scaling.y = 0.96 / 0.34;
          box.position.y = cell.y + (cube === 'ramp' ? 0.5 : -0.5);
          // 地面に埋まるマスは見えないので、地面の上に赤い板で示す
          if (piece.buried) {
            box.scaling.y = 0.3;
            box.position.y = this.terrainTopAt(cell.x, cell.z) + 0.1;
          }
        }
        box.isVisible = true;
      }
      if (!arrows) continue;
      const turnSide = piece.shape?.curve ?? piece.turn ?? 0;
      const arrow = nextArrow(turnSide && !corner ? turnSide : 'straight');
      // 角の坂は、上る2つの向きの間（高い角の方）を指す
      const d = corner ? slopeArrow(slopeCode('outer', piece.rotation)) : DIRS[piece.rotation];
      const topY = piece.shape?.lift ? piece.y + piece.shape.lift : piece.y;
      const span = Math.sqrt(piece.cells?.length || 1);
      arrow.position.set(piece.x + span / 2, topY + (cube === 'ramp' ? 1.1 : 0.4), piece.z + span / 2);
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

  /**
   * ベルトを伸ばせる方向の候補マス（青い平たいマス＋進む向きの矢印。2026-12-11 ユーザーの参考画像）。
   * 普通の設置プレビューと同時に出せるよう、別の使い回し置き場を持つ。
   * @param {Array<{x,y,z,rotation}>|null} pieces
   */
  showExtendCandidates(pieces) {
    this.extendPool ??= { tiles: [], arrows: [] };
    const pool = this.extendPool;
    if (!pool.tileMat) {
      const tileMat = new StandardMaterial('extend_tile_mat', this.scene);
      tileMat.emissiveColor = Color3.FromHexString('#2f55ff');
      tileMat.diffuseColor = Color3.Black();
      tileMat.disableLighting = true;
      tileMat.alpha = 0.6;
      pool.tileMat = tileMat;
      const arrowMat = new StandardMaterial('extend_arrow_mat', this.scene);
      arrowMat.emissiveColor = Color3.FromHexString('#0f1f8a');
      arrowMat.diffuseColor = Color3.Black();
      arrowMat.disableLighting = true;
      arrowMat.backFaceCulling = false;
      arrowMat.alpha = 0.95;
      pool.arrowMat = arrowMat;
    }
    const list = pieces ?? [];
    list.forEach((piece, index) => {
      if (!pool.tiles[index]) {
        const tile = MeshBuilder.CreateBox('extend_tile', { width: 0.92, height: 0.06, depth: 0.92 }, this.scene);
        tile.isPickable = false;
        tile.material = pool.tileMat;
        pool.tiles.push(tile);
        const arrow = buildFlatArrow(this.scene);
        arrow.material = pool.arrowMat;
        arrow.isPickable = false;
        pool.arrows.push(arrow);
      }
      const tile = pool.tiles[index];
      const arrow = pool.arrows[index];
      const d = DIRS[piece.rotation];
      tile.position.set(piece.x + 0.5, piece.y + 0.06, piece.z + 0.5);
      tile.isVisible = true;
      arrow.position.set(piece.x + 0.5, piece.y + 0.11, piece.z + 0.5);
      arrow.scaling.set(0.6, 1, 0.6);
      arrow.rotation.set(0, Math.atan2(-d.x, -d.z), 0);
      arrow.isVisible = true;
    });
    for (let i = list.length; i < pool.tiles.length; i += 1) {
      pool.tiles[i].isVisible = false;
      pool.arrows[i].isVisible = false;
    }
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
    this.setGhostModelVisible(false);
    this.hideGhostPorts();
  }

  /** 撤去モードで対象設備を赤く示す枠 */
  /** 建てられないマスの赤い印。cells = [{ x, z }]、y = 床の高さ。null で消す */
  showBadCells(cells, y = 0, slot = 'badCells', height = 0.06) {
    if (!cells?.length) {
      if (this[slot]) this[slot].isVisible = false;
      return;
    }
    if (!this[slot]) {
      const mesh = MeshBuilder.CreateBox('bad_cells', { width: 0.94, height, depth: 0.94 }, this.scene);
      mesh.material = this.materials.get('#ff4a3a', { emissive: '#c22a1f', alpha: height > 1 ? 0.35 : 0.6 });
      mesh.isPickable = false;
      mesh.alwaysSelectAsActiveMesh = true;
      this[slot] = mesh;
    }
    const matrices = new Float32Array(cells.length * 16);
    cells.forEach(({ x, z }, index) => Matrix.Translation(x + 0.5, Math.max(y, this.groundLevelAt(x, z)) + 0.09 + height / 2, z + 0.5).copyToArray(matrices, index * 16));
    this[slot].thinInstanceSetBuffer('matrix', matrices, 16, false);
    this[slot].isVisible = true;
  }

  /** 建て替えの範囲: 巨大Hubの完成した形の影と、どかす必要のあるマス。plan = { x, z, y, bad }、null で消す */
  showHubPlan(plan) {
    this.showBadCells(plan?.bad, plan?.y, 'hubPlanCells', 2.4); // 設備に隠れないよう、柱の形で示す
    if (!plan) {
      this.hubPlan?.dispose(false, false);
      this.hubPlan = null;
      return;
    }
    const def = this.data.buildings.get(GIANT_HUB_ID);
    if (!this.hubPlan) {
      const { root } = this.previewModel(def);
      for (const mesh of root.getChildMeshes()) {
        mesh.isPickable = false;
        mesh.visibility = 0.35;
        mesh.renderOverlay = true;
        mesh.overlayColor = HOLOGRAM_TINT;
        mesh.overlayAlpha = 0.4;
      }
      this.hubPlan = root;
    }
    const center = footprintCenter(plan.x, plan.z, def.size, 0);
    this.hubPlan.position.set(center.x, plan.y + 0.03, center.z);
  }

  /** 撤去で選んだ巨大Hubの全体の形（今建っている施設だけ）。core = 本体のモデルの記録、null で消す */
  showHubRemoveShape(core) {
    const parts = core ? this.hubPartList() : [];
    const key = core ? `${core.model.root.uniqueId}:${parts.length}` : null;
    if (this.hubRemoveKey === key) return;
    this.hubRemoveKey = key;
    this.hubRemoveShape?.dispose(false, false);
    this.hubRemoveShape = null;
    if (!core) return;
    const { root } = this.previewModel(core.def, parts);
    root.position.copyFrom(core.model.root.position);
    root.position.y += 0.02;
    this.hubRemoveMaterial ??= this.materials.get('#e05a4f', { emissive: '#7a1d1d', alpha: 0.4 });
    for (const mesh of root.getChildMeshes()) {
      mesh.isPickable = false;
      mesh.material = this.hubRemoveMaterial;
    }
    this.hubRemoveShape = root;
  }

  showRemoveHighlight(building) {
    if (!this.removeBox) {
      this.removeBox = MeshBuilder.CreateBox('remove_box', { size: 1 }, this.scene);
      this.removeBox.material = this.materials.get('#e05a4f', { emissive: '#7a1d1d', alpha: 0.35 });
      this.removeBox.isPickable = false;
    }
    // 巨大Hubはどこを選んでも、全体を赤く示す
    const core = building?.hubId ? this.buildingModels.get(building.hubId) : building?.typeId === GIANT_HUB_ID ? this.buildingModels.get(building.id) : null;
    this.showHubRemoveShape(core);
    if (!building || core) {
      this.removeBox.isVisible = false;
      this.clearRemoveShape();
      return;
    }
    // 2026-12-05 ユーザー「電線とか縁にある物を選んだときの赤枠を施設のみに」:
    // マスを囲む箱ではなく、選んだ設備のモデルそのものに赤い膜と縁取りを重ねる。
    // モデルの形が取れない物（線路・道・土台＝thin instance でまとめ描き）だけ従来の箱で示す。
    if (this.showRemoveShape(building)) {
      this.removeBox.isVisible = false;
      return;
    }
    this.clearRemoveShape();
    const def = this.data.buildings.get(building.typeId);
    // 占有セルを囲む箱（電柱・電線はその位置に細い箱）
    let cells = buildingCells(def, building);
    if (def.kind === 'pole') cells = [{ x: building.x - 0.5, y: building.y ?? 0, z: building.z - 0.5 }];
    if (def.kind === 'foundation' || def.kind === 'roof') {
      const t = def.tile ?? 1;
      const y = (building.y ?? 0) - (def.ramp || def.kind === 'roof' ? 0 : 1);
      cells = [{ x: building.x, y, z: building.z }, { x: building.x + t - 1, y, z: building.z + t - 1 }];
    }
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
    const height = def.kind === 'signal_wire' ? 0.3 : def.kind === 'roof' ? ROOF_THICKNESS + 0.1 : def.kind === 'belt' || def.kind === 'splitter' || def.kind === 'merger' ? (max.y - min.y) * 0.8 : max.y - min.y + 0.2;
    this.removeBox.scaling.set(max.x - min.x + 0.1, height, max.z - min.z + 0.1);
    this.removeBox.position.set((min.x + max.x) / 2, min.y + height / 2, (min.z + max.z) / 2);
    this.removeBox.isVisible = true;
  }

  /**
   * 撤去対象のモデルの形だけを赤く示す。部品ごとに同じ形（形状は共有）の写しを同じ位置に重ね、
   * 半透明の赤と、縁の赤い光（setupHighlight）で描く。描けたら true。
   */
  showRemoveShape(building) {
    const entry = this.buildingModels.get(building.id);
    if (!entry) return false;
    // 同じ設備・同じモデルのままなら作り直さない（毎フレーム呼ばれる）
    if (this.removeShape && this.removeShape.id === building.id && this.removeShape.model === entry.model) return true;
    this.clearRemoveShape();
    const parts = []; // { source: Mesh, matrix: Matrix }
    const root = entry.model?.root;
    if (root?.getChildMeshes) {
      for (const mesh of root.getChildMeshes(false)) {
        if (!mesh.isEnabled() || !mesh.isVisible || mesh.visibility <= 0) continue;
        const source = mesh.sourceMesh ?? mesh;
        if (!source.geometry || !source.getTotalVertices() || source.hasThinInstances) continue;
        parts.push({ source, matrix: mesh.computeWorldMatrix(true).clone() });
      }
    }
    if (this.transportBatch?.has(building.id)) parts.push(...this.transportBatch.partsOf(building.id));
    // パイプは thin instance でまとめ描きしている。何番目かを設備IDから探して、その行列で重ねる
    if (!parts.length && entry.def?.kind === 'pipe') {
      for (const mesh of this.scene.meshes) {
        const ids = mesh.metadata?.pickType === 'pipe' ? mesh.metadata.instanceIds : null;
        if (!ids?.length || !mesh.geometry) continue;
        const world = mesh.computeWorldMatrix(true);
        const matrices = mesh.thinInstanceGetWorldMatrices();
        ids.forEach((id, index) => {
          if (id === building.id && matrices[index]) parts.push({ source: mesh, matrix: matrices[index].multiply(world) });
        });
      }
    }
    if (!parts.length) return false;
    if (!this.removeShapeMaterial) {
      const material = new StandardMaterial('remove_shape_mat', this.scene);
      material.diffuseColor = Color3.FromHexString('#e05a4f');
      material.emissiveColor = Color3.FromHexString('#a3261f');
      material.specularColor = Color3.Black();
      material.alpha = 0.45;
      material.zOffset = -2; // 元のモデルと同じ面に重ねても、ちらつかず手前に出す
      material.backFaceCulling = true;
      this.removeShapeMaterial = material;
    }
    const meshes = parts.map(({ source, matrix }, index) => {
      const mesh = new Mesh(`remove_shape_${index}`, this.scene);
      source.geometry.applyToMesh(mesh); // 形状は元と共有（コピーしない）
      mesh.material = this.removeShapeMaterial;
      mesh.isPickable = false;
      mesh.metadata = { noShadow: true };
      mesh.renderingGroupId = 1; // 他の設備や地形に隠れても見えるよう手前に描く
      this.highlight?.addMesh(mesh, new Color3(1, 0.22, 0.18));
      const scaling = new Vector3();
      const rotation = new Quaternion();
      const position = new Vector3();
      matrix.decompose(scaling, rotation, position);
      mesh.scaling.copyFrom(scaling);
      mesh.rotationQuaternion = rotation;
      mesh.position.copyFrom(position);
      mesh.freezeWorldMatrix();
      return mesh;
    });
    this.removeShape = { id: building.id, model: entry.model, meshes };
    return true;
  }

  clearRemoveShape() {
    if (!this.removeShape) return;
    for (const mesh of this.removeShape.meshes) mesh.dispose(false, false);
    this.removeShape = null;
  }

  /** 操作対象（近くの設備・鉱床）を示すマーカー */
  showInteractMarker(position) {
    this.showTargetMarker(position, 'interact');
  }

  /**
   * ターゲットの頭上の ↓（2026-12-03 ユーザー指示）。軸＋四角すいの先端を下へ向け、ゆっくり回して上下に揺らす。
   * kind: 'attack'（攻撃する相手・赤橙）/ 'interact'（調べる対象・黄）。targetKey: 同じ相手のまま場所が動く物（ベルトの一区間）のキー。設備の陰でも見えるよう手前に描く
   */
  showTargetMarker(position, kind = 'interact', targetKey = null) {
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
    const key = targetKey ?? `${position.x.toFixed(2)},${position.z.toFixed(2)}`;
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
    this.transportBatch?.flush();
    this.animateBuildMarker(deltaSeconds);
    if (buildings) {
      const list = [...buildings];
      this.foundations.rebuild(list);
      this.roofs.rebuild(list);
      this.rails.rebuild(list);
      this.wideRails.rebuild(list);
      this.roads.rebuild(list);
      this.pipes.rebuild(list);
    }
    // 1.0.0 段階6: ベルトの品物と設備の動きは、見ている所の近くだけ（遠くは描かない・止める。シミュレーションは変わらない）
    const camera = this.scene.activeCamera;
    const center = camera?.target ?? camera?.getTarget?.() ?? null;
    const { beltItemRadius: itemRadius, animateRadius: animRadius } = this.data.config.rendering;
    if (conveyor) {
      this.transportModels.update(deltaSeconds, conveyor.spacing);
      const r2 = itemRadius * itemRadius;
      this.beltItems.update(conveyor, center ? (building) => {
        const dx = building.x + 0.5 - center.x;
        const dz = building.z + 0.5 - center.z;
        return dx * dx + dz * dz < r2;
      } : null);
    }
    const a2 = animRadius * animRadius;
    const puffs = this.scene.__puffField;
    puffs?.begin();
    for (const [buildingId, entry] of this.buildingModels) {
      if (!entry.model.animate) continue;
      if (center) {
        const p = entry.model.root?.position;
        if (p) {
          const dx = p.x - center.x;
          const dz = p.z - center.z;
          if (dx * dx + dz * dz > a2) continue;
        }
      }
      const state = getBuildingVisualState(buildingId);
      let dt = deltaSeconds;
      if (typeof state.running === 'boolean') {
        // 1.0.0 段階7d: 動き出しはゆっくり回り始め、止まるときは惰性で回ってから止まる（動く部品の速さを時間で寄せる）
        const want = state.running ? 1 : 0;
        entry.spin = entry.spin === undefined ? want : entry.spin + (want - entry.spin) * (1 - Math.exp(-deltaSeconds * (want ? 2.2 : 1.6)));
        state.running = state.running || entry.spin > 0.12;
        dt = deltaSeconds * (state.running ? Math.max(0.05, entry.spin) : 1);
      }
      entry.model.animate(dt, state);
    }
    puffs?.end();
  }

  /** スクリーン座標から地面上の点を求める */
  pickGroundPoint(screenX, screenY) {
    // 一人称（構え・一人称視点）の間は目からの線で選ぶ（カメラはフレームの途中で三人称の値に戻っていることがある。2026-12-16）
    const ray = this.screenRay?.(screenX, screenY);
    if (ray) {
      const hit = this.scene.pickWithRay(ray, (mesh) => mesh === this.pickGround);
      return hit?.hit ? hit.pickedPoint : null;
    }
    const hit = this.scene.pick(screenX, screenY, (mesh) => mesh === this.pickGround);
    return hit?.hit ? hit.pickedPoint : null;
  }

  /**
   * スクリーン座標から、地面（地形の段・土台）から offset だけ上の点を求める。
   * 地面の高さはセルごとに違うので、平面との交点 → そのセルの高さ で数回たどる。
   */
  pickTerrainPoint(screenX, screenY, offset = 0, groundAt = null) {
    let height = offset;
    let point = null;
    for (let i = 0; i < 3; i += 1) {
      point = this.pickPlanePoint(screenX, screenY, height);
      if (!point) return null;
      const next = (groundAt ?? this.groundLevelAt)(Math.floor(point.x), Math.floor(point.z)) + offset;
      if (next === height) break;
      height = next;
    }
    return point;
  }

  /** スクリーン座標から、高さ height の水平面上の点を求める（建築中の高さ指定用） */
  pickPlanePoint(screenX, screenY, height) {
    if (!height) return this.pickGroundPoint(screenX, screenY);
    const ray = this.screenRay?.(screenX, screenY) ?? this.scene.createPickingRay(screenX, screenY, Matrix.Identity(), this.scene.activeCamera);
    if (Math.abs(ray.direction.y) < 1e-6) return null;
    const t = (height - ray.origin.y) / ray.direction.y;
    if (t < 0) return null;
    return ray.origin.add(ray.direction.scale(t));
  }

  /** スクリーン座標にある鉱床や設備を探す */
  pickObject(screenX, screenY, accepts = null) {
    const ray = this.screenRay?.(screenX, screenY);
    const pickable = (mesh) => mesh.isPickable && mesh.metadata?.pickType && (!accepts || accepts(mesh.metadata.pickType, mesh.metadata));
    const hit = ray ? this.scene.pickWithRay(ray, pickable) : this.scene.pick(screenX, screenY, pickable);
    return this.pickedInfo(hit);
  }

  /** スクリーン座標の線上にある物を、手前から順に全部返す（手前の物に隠れた物も含む。撤去の高さ切り替え用） */
  pickObjects(screenX, screenY) {
    const ray = this.screenRay?.(screenX, screenY) ?? this.scene.createPickingRay(screenX, screenY, Matrix.Identity(), this.scene.activeCamera);
    const hits = this.scene.multiPickWithRay(ray, (mesh) => mesh.isPickable && mesh.metadata?.pickType) ?? [];
    return hits.sort((a, b) => a.distance - b.distance).map((hit) => this.pickedInfo(hit)).filter(Boolean);
  }

  /** 選んだ列車・車両の今の位置（列車は車両ごと） */
  movingPositions(picked) {
    if (picked.pickType === 'train') return (this.trainModels.get(picked.trainId)?.cars ?? []).map((car) => car.root.position);
    const vehicle = this.vehicleModels.get(picked.vehicleId);
    return vehicle ? [vehicle.model.root.position] : [];
  }

  /** 当たった場所の情報 { pickType, buildingId など } */
  pickedInfo(hit) {
    if (!hit?.hit) return null;
    const metadata = hit.pickedMesh.metadata;
    if (metadata.treeIds) {
      const treeId = metadata.treeIds[hit.thinInstanceIndex];
      if (metadata.pickType === 'grass') return treeId ? { pickType: 'grass', grassId: treeId } : null;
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
