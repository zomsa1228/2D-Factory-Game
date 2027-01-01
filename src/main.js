/**
 * main.js
 * ゲーム全体の組み立てとメインループ。
 *
 * 処理の流れ（1描画フレーム）:
 *   1. 入力を読む（UI操作・モード切替など、フレーム単位の処理）
 *   2. 固定Tick（60 TPS）でシミュレーションを必要回数進める … CPU側
 *   3. シミュレーションの状態を3Dモデル・UIに反映して描画する … GPU側
 * 描画が重くなっても 2 のTickの長さは変えない（仕様2-3・2-5・24-1）。
 */
import { FrameScheduler } from './core/frameScheduler.js';
import { tuningOfSave } from './core/tuning.js';
import { loadGameData } from './core/dataLoader.js';
import { generateItemIcons } from './ui/itemIcons.js';
import { FixedStepLoop } from './core/fixedStepLoop.js';
import { EventBus } from './core/eventBus.js';
import { AudioSystem } from './core/audio.js';
import { SoundHooks } from './systems/soundHooks.js';
import { ObjectScanner, Detonator, Chainsaw, RockBombs, cutGrassAround, grassInRange } from './systems/equipmentTools.js';
import { PerfMonitor } from './core/perfMonitor.js';
import { BuildGrid, CellType, footprintCenter, rotatedSize } from './world/buildGrid.js';
import { buildingCells, interactionRect, localToWorldCell } from './systems/shapes.js';
import { dockArrowsAround, trackTerminalArrows, roadTerminalArrows } from './render/vehicleDockArrows.js';
import { generateWorld } from './world/worldGenerator.js';
import { generateChunkedWorld } from './world/chunkWorld.js';
import { WorldRenderer } from './render/worldRenderer.js';
import { CameraRig } from './render/cameraRig.js';
import { InputManager, straightenMove } from './input/inputManager.js';
import { DistanceBlur } from './render/distanceBlur.js';
import { GamepadControls } from './input/gamepad.js';
import { applyUiInsets, GameSettings } from './systems/gameSettings.js';
import { setBindingResolvers, refreshBindingHints } from './ui/padGlyphs.js';
import { guideText, inputMode, refreshGuides, watchInputMode } from './ui/inputGuide.js';
import { Player } from './entities/player.js';
import { Inventory } from './systems/inventory.js';
import { Factory } from './systems/factory.js';
import { ManualMining } from './systems/manualMining.js';
import { HubSystem, buildHubComplex, clearSite } from './systems/hub.js';
import { GIANT_HUB_ID, GIANT_HUB_SIZE } from './systems/giantHub.js';
import { MapPoints } from './systems/mapPoints.js';
import { BuildMemo } from './systems/buildMemo.js';
import { StorySystem } from './systems/story.js';
import { CodexSystem } from './systems/codex.js';
import { LandingScene } from './systems/landingScene.js';
import { HubUpgrade } from './ui/giantHubUi.js';
import { FactoryOverview } from './systems/factoryOverview.js';
import { HowToNotice } from './ui/howto.js';
import { TutorialGuide } from './ui/tutorialGuide.js';
import { buildEscapePodModel } from './render/models.js';
import { PortraitCompact } from './ui/portraitCompact.js';
import { LogiComms } from './ui/logiComms.js';
import { DayClock } from './systems/dayClock.js';
import { DIRS, rotateVector } from './world/directions.js';
import { Handcraft, EQUIPMENT_STATION, GUN_STATION } from './systems/handcraft.js';
import { Gunsmith, firesWhileHeld } from './systems/gunsmith.js';
import { Fishing } from './systems/fishing.js';
import { SaveSystem, toAsciiJson } from './systems/saveSystem.js';
import { storageOf } from './systems/storage.js';
import { VehicleSystem } from './systems/vehicles.js';
import { TimingSystem } from './systems/timing.js';
import { RailSystem } from './systems/rail.js';
import { LineSystem } from './systems/lines.js';
import { BuildMode } from './systems/buildMode.js';
import { HOTBAR_SIZE, Hotbar } from './systems/hotbar.js';
import { Gear } from './systems/gear.js';
import { Sonar } from './systems/sonar.js';
import { Combat, Projectiles, normalizeAngle } from './systems/combat.js';
import { TargetSelector, pickKey, runKey } from './systems/targeting.js';
import { heldEquip, heldToolTarget, pickFilter, selectableGroups, targetGroup, toolGroups } from './systems/handTools.js';
import { EffectsRenderer } from './render/effects.js';
import { buildItemModel } from './render/itemModels.js';
import { FirstPersonAim } from './systems/firstPersonAim.js';
import { LaserSight } from './systems/laserSight.js';
import { GunMelee } from './systems/gunMelee.js';
import { buildWeaponModel, isHeldWeapon, PER_ROUND, weaponModelKey } from './render/weaponModels.js';
import { WorldOverlay } from './ui/worldOverlay.js';
import { LoadGuard } from './systems/loadGuard.js';
import { LoadGuardDialog } from './ui/loadGuardDialog.js';
import { PauseMenu } from './ui/pauseMenu.js';
import { Hud } from './ui/hud.js';
import { Panels } from './ui/panels.js';
import { Ending } from './ui/ending.js';
import { MiningDialog } from './ui/miningDialog.js';
import { TouchControls } from './ui/touchControls.js';
import { TitleScreen, shouldSkipTitle } from './ui/titleScreen.js';
import { Benchmark, BENCHMARK_SEED, BENCHMARK_GENERATOR } from './systems/benchmark.js';
import { saveStore } from './core/saveStore.js';
import { readPendingWorld, clearPendingWorld, browserSaveWorld, makeWorldConfig, reloadIntoWorld, seedFromText, cleanWorldName } from './systems/worldSession.js';
import { migrateLegacyPipes } from './systems/pipeLinks.js';
import { migrateFluidFuels, migrateGasRecipes, migrateOldRecipes } from './systems/fuelMigration.js';
import { FarmWorld, CROPS, PLANTABLE, FERTILIZERS, TRANSFORMER_MODES, repeaterDelayText } from './systems/farmWorld.js';
import { EnemySystem } from './systems/enemies.js';
import { ANIMALS } from './systems/animals.js';
import { wallBox } from './systems/walls.js';
import { SeeThrough } from './render/seeThrough.js';
import { AreaSystem } from './systems/areas.js';
import { BgmSystem } from './systems/bgm.js';
// 調べる対象の優先順位（1.0.0 仕様 7.3）: 施設 > 駅 > 乗り物 > 資源 > 電線などのオブジェクト。小さいほど先
const STATION_KINDS = new Set(['station', 'truck_terminal', 'cargo_platform']);
const OBJECT_KINDS = new Set(['pole', 'pipe', 'pump', 'fence', 'transformer', 'repeater', 'gate', 'collector', 'dispenser']);
function targetRank(candidate) {
  switch (candidate.kind) {
    case 'hub':
      return 1;
    case 'building': {
      if (candidate.run) return 7; // ベルトの一区間は、設備が近くに無いときだけ自動で選ぶ
      const kind = candidate.building ? candidate.def?.kind : null;
      if (STATION_KINDS.has(kind)) return 2;
      if (OBJECT_KINDS.has(kind)) return 5;
      return 1;
    }
    case 'train':
    case 'trainDrive':
    case 'vehicle':
      return 3;
    case 'node':
      return 4;
    case 'farmAction':
      return candidate.building ? 5 : 4;
    case 'grass':
      return 6; // どこにでも生えているので、ほかに何も無いときだけ自動で選ぶ
    default:
      return 4;
  }
}
import { FarmRenderer } from './render/farmRenderer.js';
import { EnemyRenderer } from './render/enemyRenderer.js';
import { migrateSaveVersion } from './systems/migrations07.js';
import { DeathCrates } from './systems/deathCrate.js';
import { CaveExplorer } from './systems/caveExplorer.js';
import { initViewScale, onViewScaleReset, setViewScaleSetting } from './ui/viewScale.js';

// ページが外から拡大されて開かれたら、UIを元の大きさに縮め戻す（2026-12-16）。ほかの resize より先に当てる
initViewScale();

/** Hub の納品の倉庫（ロケットの横のコンテナ）の口。Hub の中心からのずれ（回転0。models.js の hub_crate の位置） */
const HUB_DEPOT = { x: -1.3, y: 0.9, z: -2.05 };
/** 巨大Hub の倉庫: 発射台の東側（発射台の真ん中から） */
const GIANT_HUB_DEPOT = { x: 1.05, y: 0.55, z: 0 };
const PURITY_NAMES = { low: '低純度', normal: '通常純度', high: '高純度' };

/** 1辺のブロック数からサイズ名を引く（古いセーブ用） */
function sizeNameOf(worldBase, side) {
  return Object.entries(worldBase.sizes ?? {}).find(([, entry]) => entry.side === side)?.[0] ?? 'small';
}

/** Hub を建てるまで出られない円の半径（マス） */
const START_AREA_RADIUS = 48;
/** 攻撃ボタンで使う武器の種類（それ以外の装備は「使う」ボタン） */
/** 剣の踏み込みを、相手の体の端からこの距離（マス）で止める */
const LUNGE_GAP = 0.9;
const WEAPON_TYPES = new Set(['melee', 'thrust', 'single', 'shotgun', 'auto', 'bow']);
const FP_TYPES = new Set(['single', 'shotgun', 'auto', 'bow']); // 構え（一人称）で撃てる武器
const isTouchDrag = (event) => event?.pointerType === 'touch';


/** 1.4.1 で見た目の大きさに広げた設備の、それより前の大きさ（古いセーブの置き直し用） */
/**
 * 廃止した設備（2026-12-16 シンク）。古いセーブに建っていれば置かずに、建設コストを持ち物（入りきらなければ Hub の保管）へ返す
 */
const REMOVED_BUILDINGS = {
  sink: { name: 'シンク', cost: [{ item: 'reinforced_iron_plate', amount: 15 }, { item: 'cable', amount: 30 }, { item: 'iron_plate', amount: 40 }] },
};

const OLD_SIZES_123 = {
  smelter: { width: 1, depth: 1 },
  constructor: { width: 1, depth: 1 },
  biomass_burner: { width: 1, depth: 1 },
  cloud_uploader: { width: 1, depth: 1 },
  cloud_downloader: { width: 1, depth: 1 },
  coal_generator: { width: 2, depth: 3 },
  fluid_tank_mk1: { width: 1, depth: 1 },
};
/** 2.8.0（2026-12-16）で大きさを変えた設備の、それより前の大きさ（作業台系は横長3×2、倉庫は2×3・3×4に） */
const OLD_SIZES_270 = {
  equipment_workshop: { width: 2, depth: 3 },
  gun_workbench: { width: 2, depth: 3 },
  // 倉庫は最低2×3、大型倉庫は3×4に
  storage: { width: 1, depth: 2 },
  storage_filter: { width: 1, depth: 2 },
  storage_large: { width: 2, depth: 3 },
};
/** セーブの sizeVersion がこれより小さいとき、その表の設備を置き直す（古い順） */
const RESIZES = [
  { version: 2, sizes: OLD_SIZES_123 },
  { version: 3, sizes: OLD_SIZES_270 },
];
/** セーブの大きさの版から見た、その設備の古い大きさ（変わっていなければ null） */
const oldSizeOf = (typeId, sizeVersion) => RESIZES.find((entry) => sizeVersion < entry.version && Object.hasOwn(entry.sizes, typeId))?.sizes[typeId] ?? null;

class Game {
  /**
   * @param {object} [options] タイトル画面から始めたとき（2026-12-05）: pending = 始めるワールド（{settings, saveText}）、audio = タイトルで作った効果音
   */
  constructor(data, canvas, uiRoot, options = {}) {
    this.data = data;
    this.canvas = canvas;
    this.benchmarkMode = Boolean(options.benchmark); // ベンチマーク（src/systems/benchmark.js）。セーブしない
    // 起動するワールド: タイトルで選んだもの > 切り替え待ち（新規・別シードの読み込み）> ブラウザ内セーブ > 初期設定
    this.pendingWorld = options.pending ?? readPendingWorld();
    clearPendingWorld();
    // 初めて遊ぶとき（セーブも切り替え待ちもない）はシードをランダムに決める（2026-11-30 ユーザー指定「地形生成はランダムでSeed必須」）。
    // URL の ?seed= で決まったシードのワールドも開ける（同じシードなら同じ地形）
    const urlSeed = new URLSearchParams(location.search).get('seed');
    const settings = this.pendingWorld?.settings
      ?? browserSaveWorld()
      ?? { seed: urlSeed !== null ? seedFromText(urlSeed) : seedFromText('') };
    this.worldConfig = makeWorldConfig(data.config.world, settings);
    this.events = new EventBus();
    /** 効果音（素材: 効果音ラボ）。音量・ミュートはセーブ画面から */
    this.audio = options.audio ?? new AudioSystem('sounds/');

    this.setupEngine();

    // ---- ワールド（CPU側のデータ） ----
    this.grid = new BuildGrid(this.worldConfig.sizeX, this.worldConfig.sizeZ);
    const hubDef = data.buildings.get('hub');
    // 巨大ワールド（2026-11-30）はチャンクごとに必要な所だけ作る（chunkWorld.js）。小さいワールドは今までどおり全部作る
    this.layout = this.worldConfig.chunkedWorld
      ? generateChunkedWorld(this.worldConfig, this.grid, hubDef.size, data.biomes)
      : generateWorld(this.worldConfig, this.grid, hubDef.size, data.biomes);
    /** 木ID → 木（{ id, x, z, wood }）。木材は手作業でだけ取れる（仕様9-3）。巨大ワールドでは読み込んだチャンクの木だけ */
    this.trees = new Map(this.layout.trees.map((tree) => [tree.id, tree]));
    /** 取り尽くした木ID */
    this.cutTrees = new Set();
    /** 草ID → 摘める草（読み込んだチャンクの分だけ）と、摘んだ草ID（2026-12-22 決定、仕様 #679） */
    this.grasses = new Map(this.layout.grasses.map((grass) => [grass.id, grass]));
    this.pickedGrass = new Set();
    /** どけた岩ID（ベンチマークのコースを作るときだけ。2026-12-10） */
    this.removedRocks = new Set();
    if (this.layout.chunked) {
      const world = this.layout.world;
      world.cutTrees = this.cutTrees;
      world.removedRocks = this.removedRocks;
    }

    this.inventory = new Inventory(HOTBAR_SIZE + data.config.inventory.playerStackSlots, (itemId) => data.stackSize(itemId), HOTBAR_SIZE);
    this.factory = new Factory(data, this.grid, this.inventory, this.events);
    this.factory.terrain = this.layout.terrain;
    // 調べる対象の区画（targetIndex.js）にも、鉱床・木ができたとき・無くなったときに登録・解除する
    const targetIndex = this.factory.targetIndex;
    if (this.layout.chunked) {
      const world = this.layout.world;
      this.factory.setResourceNodes(this.layout.resourceNodes); // 必要になった所から登録される Map
      world.onNodeAdded = (node) => targetIndex.addNode(node);
      world.onChunkLoaded = (chunk) => {
        for (const tree of chunk.trees) {
          this.trees.set(tree.id, tree);
          targetIndex.addTree(tree);
        }
        for (const node of chunk.caveNodes) targetIndex.addNode(node);
        for (const grass of chunk.grasses) this.grasses.set(grass.id, grass);
      };
      world.onChunkUnloaded = (chunk) => {
        for (const tree of chunk.trees) {
          if (this.trees.get(tree.id) === tree) this.trees.delete(tree.id);
          targetIndex.removeTree(tree);
        }
        for (const node of chunk.caveNodes) targetIndex.delete(`n:${node.id}`);
        for (const grass of chunk.grasses) if (this.grasses.get(grass.id) === grass) this.grasses.delete(grass.id);
      };
      for (const chunk of world.chunks.values()) world.onChunkLoaded(chunk);
    } else {
      this.factory.setResourceNodes(new Map(this.layout.resourceNodes.map((node) => [node.id, node])));
      targetIndex.resetTrees(this.trees.values(), this.cutTrees);
    }
    this.mining = new ManualMining(data, this.inventory, this.events);
    this.hub = new HubSystem(data, this.inventory, this.factory, this.events, this.worldConfig.seed);
    this.mapPoints = new MapPoints(this.events);
    this.caveExplorer = new CaveExplorer(this); // 洞窟（2.57.0）
    this.buildMemo = new BuildMemo(data, this.events); // 建築メモ（2026-12-16）
    this.dayClock = new DayClock(data, this.events); // 昼夜（仕様 13.5）
    this.hub.dayClock = this.dayClock; // ショップの品替え（ゲーム内7日ごと）
    this.handcraft = new Handcraft(data, this.inventory, this.events);
    this.handcraft.isUnlocked = (typeId) => this.factory.isUnlocked(typeId);
    /** 装備製作台での手作り（装備だけ。作業場の画面を開いている間だけ進む） */
    this.equipCraft = new Handcraft(data, this.inventory, this.events, EQUIPMENT_STATION);
    // ガンスミス台（1.0.0）: アタッチメントの手作りと、銃への付け替え
    this.gunCraft = new Handcraft(data, this.inventory, this.events, GUN_STATION);
    // 銃・アタッチメントはフェーズで解放（銃とサイトの置き換え 2026-12-10）。Hub はこの後で作る
    this.gunCraft.recipeAllowed = (recipe) => this.creative || Boolean(this.hub?.phaseReached(recipe.phase));
    // 弾薬はガンスミス台の「弾薬」タブでも作れる（2026-12-23）。レシピは装備製作台と同じ物を使う
    const ammoItems = new Set([...data.items.values()].map((item) => item.equip?.gunClass && item.equip.ammo).filter(Boolean));
    this.gunCraft.alsoMakes = (recipe) => recipe.building === EQUIPMENT_STATION && ammoItems.has(recipe.outputs[0].item);
    this.gunsmith = new Gunsmith(data, this.inventory, this.events);
    this.fishing = new Fishing(this);
    this.player = new Player(data.config.player, this.grid, (x, z) => this.factory.groundLevel(x, z));
    // 宙に浮いた土台の下も歩けるよう、自分の高さから見た床に立つ（2026-12-03）
    this.player.surfaceAt = (x, z, ref = Infinity) => this.factory.floorBelow(x, z, ref);
    this.player.walkBlockedAt = (cx, cz, feet, step, height) => this.factory.walkBlocked(cx, cz, feet, step, height);
    this.player.edgeBlockedAt = (axis, line, from, to, feet, step, height) => this.factory.walls.blocksWalker(axis, line, from, to, feet, step, height);
    this.player.ceilingAt = (cx, cz, a, b) => this.factory.solidInSpan(cx, cz, a, b);
    this.player.onDamage = (amount, reason) => this.onPlayerDamage(amount, reason);
    this.hotbar = new Hotbar(data, this.inventory, this.events);
    this.hotbar.gunsmith = this.gunsmith; // 銃の性能はアタッチメント込みで返す
    /** 装備枠の道具（ピッケル・斧）。2026-12-03 ユーザー指示 */
    this.gear = new Gear(data, this.inventory, this.events);
    // パラシュート（仕様 4-5）: 装備枠に入っていれば空中のジャンプで開く
    this.events.on('gear:changed', () => { this.player.hasParachute = this.gear.has('parachute'); });
    this.player.onParachute = (open) => {
      this.renderer.setParachute(open);
      if (open) this.events.emit('player:parachute', null);
    };
    this.deathCrates = new DeathCrates(this); // 倒れたときの落とし物ボックス（2026-12-03）
    this.sonar = new Sonar(data, this.factory, this.events);
    this.combat = new Combat(data, this.factory, this.player, this.inventory, this.events);
    this.combat.canHit = (target) => this.caveExplorer.canHit(target);
    this.projectiles = new Projectiles(this); // 飛んでいる弾と矢（仕様 #829）
    this.targeting = new TargetSelector(this);
    this.vehicles = new VehicleSystem(this);
    this.timing = new TimingSystem(this);
    this.rail = new RailSystem(this);
    this.farm = new FarmWorld(this); // 農場・牧場・信号回路（2026-12-05）
    this.combat.farm = this.farm;
    this.enemies = new EnemySystem(this); // 場所ごとの敵（2026-12-24 仕様 #774〜#777）
    this.combat.enemies = this.enemies;
    this.factory.farm = this.farm;
    this.lines = new LineSystem(this);
    this.factory.lines = this.lines; // 貨物駅が、路線の「積み込み」でも荷物を受け取るため
    /** 運転中の車両ID（null なら徒歩） */
    this.driving = null;
    /** 乗っている旅客列車のID（2026-12-03） */
    this.riding = null;
    /** 乗っている列車を自分で運転しているか（2026-12-03 ユーザー「列車も手動操作できる」） */
    this.trainDriving = false;
    this.driveControls = { throttle: 0, steer: 0, brake: false };

    // ---- 描画（GPU側） ----
    this.renderer = new WorldRenderer(this.scene, data);
    this.renderer.foundations.isTilled = (x, z) => this.farm.tilled.has(`${x},${z}`);
    this.renderer.isTreeCut = (id) => this.cutTrees.has(id);
    this.renderer.isGrassPicked = (id) => this.pickedGrass.has(id);
    this.renderer.removedRocks = this.removedRocks;
    this.renderer.isCoverBlocked = (x, z) => Boolean(this.grid.get(x, z)) || this.factory.hasGroundFoundation(x, z) || this.factory.challengeAreas.has(`${x},${z}`) || this.factory.giantHub.wasSite(x, z);
    this.renderer.buildTerrain(this.worldConfig, this.layout);
    this.farmRenderer = new FarmRenderer(this.scene, this);
    this.enemyRenderer = new EnemyRenderer(this.scene, this);
    this.playerModel = this.renderer.createPlayer();
    this.cameraRig = new CameraRig(this.scene, this.engine, { ...data.config.camera, maxZ: data.config.rendering.viewDistance });
    this.renderer.setupGlow(this.cameraRig.camera);
    this.renderer.setupHighlight(this.cameraRig.camera);
    if (DistanceBlur.isSupported(this.engine)) {
      const { blurStart, blurEnd } = data.config.rendering;
      const rig = this.cameraRig;
      this.distanceBlur = new DistanceBlur(this.scene, rig.camera, {
        start: blurStart,
        end: blurEnd,
        // 洞窟を切って見る間は、深さの測り方が変わるのでぼかさない
        magnification: () => (this.renderer.caves?.view ? 2 : Math.max(rig.ads ?? 1, rig.fpBlend ? rig.fpZoom ?? 1 : 1)),
        shift: () => rig.distanceShift,
        groundTop: (x, z) => this.factory?.groundTop(x, z) ?? -Infinity,
      });
    }
    // 1.0.0 段階7b: Logi の通信・ロアの記録（story）と、記録の在りかの見た目
    this.story = new StorySystem(this);
    this.codex = new CodexSystem(this); // 図鑑（2026-12-23 #730）
    // 1.0.0 段階7c: エリア判定（家・町・牧場）と BGM
    this.areas = new AreaSystem(this);
    // 1.0.0 段階7d: 打ち上げの瞬間、近くにいれば画面が揺れる
    this.events.on('hub:launchStage', (id) => {
      if (id !== 'liftoff' || !this.hubBuilding) return;
      const p = this.player.position;
      const pad = this.launchPad;
      const d = Math.hypot(p.x - pad.x, p.z - pad.z);
      if (d < 40) this.cameraRig.shake(1.2 * (1 - d / 40) + 0.2);
    });
    this.events.on('elevator:launchStage', (id) => {
      const d = this.distanceToElevator();
      if (id === 'liftoff' && d < 40) this.cameraRig.shake(1.2 * (1 - d / 40) + 0.2);
    });
    this.bgm = new BgmSystem(this);
    // Hub を建てるまでは、脱出ポッドの周りの円の外へ出られず、Hub もその中にだけ建てられる（2026-12-24 ユーザー）
    this.player.areaLimit = () => this.startArea;
    // 剣の踏み込みは、前にいる相手の手前（体の端まで LUNGE_GAP マス）で止める
    this.player.lungeBlocked = (x, z) => this.combat.targets().some(({ center, radius }) => {
      const dx = center.x - this.player.position.x;
      const dz = center.z - this.player.position.z;
      const distance = Math.hypot(dx, dz);
      return Math.abs(center.y - this.player.position.y) < 2.5 && distance - radius < LUNGE_GAP && dx * x + dz * z > distance * 0.5;
    });
    this.player.onAreaLimit = () => {
      const now = performance.now();
      if (now - (this.areaLimitToastAt ?? -Infinity) < 6000) return;
      this.areaLimitToastAt = now;
      this.hud.toast('先にHubを建てよう', 'warn');
    };
    this.factory.hubArea = () => this.startArea;
    this.factory.giantHub.clearObstacles = (x, z, width, depth) => clearSite(this, x, z, width, depth);
    this.events.on('building:placed', (building) => {
      if (this.data.buildings.get(building.typeId).kind === 'hub') this.hubEverBuilt = true;
    });
    this.events.on('building:placed', (building) => {
      this.renderer.addBuilding(building);
      this.renderer.refreshSupportsAround(building);
      // 建築モードでプレイヤーが置いたときだけ演出する（ロードや自動配置では出さない）
      if (this.buildMode?.active) this.renderer.popIn(building, this.data.buildings.get(building.typeId));
    });
    this.events.on('building:removed', ({ building, replaced }) => {
      const byPlayer = Boolean(this.buildMode?.active) && !replaced;
      this.renderer.removeBuilding(building.id, byPlayer);
      this.renderer.refreshSupportsAround(building);
      if (byPlayer) this.renderer.popOut(building, this.data.buildings.get(building.typeId));
    });
    // ベルトのつながりが変わって角（カーブ）になった／戻ったベルトを描き直す
    this.events.on('conveyor:curveChanged', (belts) => {
      for (const belt of belts) {
        if (!this.factory.buildings.has(belt.id)) continue;
        this.renderer.removeBuilding(belt.id);
        this.renderer.addBuilding(belt);
      }
    });
    // 施設どうしの出入口を隣に合わせても受け渡さない（ベルト必須、2026-12-16）。置いたときに案内する
    this.events.on('conveyor:directBlocked', () => {
      this.hud?.toast('設備どうしは直接受け渡しません。出口から入口へベルトでつないでください', 'warn');
    });
    // 供給元のなくなった残液が、別の液体に入れ替わった
    this.events.on('fluids:flushed', ({ item, amount }) => {
      if (amount >= 0.1) this.hud?.toast(`パイプに残っていた${this.data.itemName(item)}（${Math.round(amount * 10) / 10}m³）を流し出しました`);
    });
    this.events.on('foundation:painted', () => this.renderer.foundations.markDirty());
    // 電線・電柱を選んで建築している間は電源口を強く光らせる（2026-12-16）
    this.events.on('build:changed', () => {
      const kind = this.buildMode?.active && !this.buildMode.removeMode ? this.data.buildings.get(this.buildMode.selectedTypeId)?.kind : null;
      this.renderer.setPowerPortHighlight(kind === 'wire' || kind === 'pole');
    });
    this.events.on('train:added', (train) => this.renderer.addTrain(train));
    this.events.on('train:removed', (train) => this.renderer.removeTrain(train.id));
    this.events.on('vehicle:added', (vehicle) => this.renderer.addVehicle(vehicle));
    this.events.on('vehicle:removed', (vehicle) => {
      if (this.driving === vehicle.id) this.exitVehicle();
      this.renderer.removeVehicle(vehicle.id);
    });
    this.renderer.effects = new EffectsRenderer(this.scene, data);
    this.events.on('sonar:changed', () => {
      this.renderer.effects.setSonarResults(this.sonar.results);
      this.overlay?.refreshSonar();
    });
    // 結果の件数と残り時間は画面のソナー表示に出るので、通知は見つからなかったときだけ（通知とソナー表示が重なっていた）
    this.events.on('sonar:completed', (count) => {
      if (!count) this.hud.toast('ソナー調査完了: 資源は見つかりませんでした', 'warn');
    });
    this.events.on('combat:hit', ({ target, amount, killed }) => {
      this.overlay?.showDamage(target.center, amount, killed);
      if (this.fpAim?.eyeMode) this.fpAim.showHit(killed);
    });
    this.renderer.isFloorCell = (x, z) => this.factory.foundationAt.has(`${x},${z}`) || this.factory.giantHub.wasSite(x, z);
    this.renderer.groundLevelAt = (x, z) => this.factory.groundLevel(x, z);
    this.renderer.isUnderground = (x, z, y) => this.factory.isUnderground(x, z, y);
    this.renderer.hubPartList = () => this.factory.giantHub.standingParts();
    this.renderer.terrainTopAt = (x, z) => this.factory.terrainTop(x, z);
    this.renderer.surfaceAt = (x, z) => this.factory.surfaceHeight(x, z);
    // 洞窟の中では、上の山を隠しているので山をよけない
    this.cameraRig.heightAt = (x, z) => (this.caveExplorer.cave ? this.caveExplorer.cave.floorY : this.factory.surfaceHeight(x, z));
    this.cameraRig.reachFrom = (from, to) => this.cameraReach(from, to);
    this.seeThrough = new SeeThrough(this.scene, { renderer: this.renderer, factory: this.factory, config: data.config.camera.seeThrough });
    // マップの目印のうち「光の柱」をフィールドに立てる（1.0.0）
    // アタッチメントを付け替えて弾数が減ったら、はみ出た弾を持ち物へ戻す
    this.events.on('gunsmith:changed', () => {
      for (const [item, loaded] of this.ammo) {
        const base = this.data.items.get(item)?.equip;
        if (!base?.magazine) continue;
        const equip = this.gunsmith.apply(item, base);
        if (loaded <= equip.magazine) continue;
        if (base.ammo && !this.creative) this.inventory.add(base.ammo, loaded - equip.magazine);
        this.ammo.set(item, equip.magazine);
      }
      this.hud?.renderHotbar(); // 弾数と、「モード」「殴る / 銃剣」のボタンの文字も変わる
    });
    this.events.on('mapPoints:changed', (points) => this.renderer.effects?.setBeacons(points, (x, z) => this.factory.surfaceHeight(x, z)));
    this.renderer.floorAt = (x, z, ref) => this.factory.floorBelow(x, z, ref);
    // 高いベルトの柱（1マスおき＋端）を決めるのに使う: そのセルの輸送設備（ベルト・分岐機・合流機）の id
    this.renderer.transportAt = (x, y, z) => {
      const id = this.factory.space.get(x, y, z);
      const kind = id ? this.data.buildings.get(this.factory.buildings.get(id)?.typeId)?.kind : null;
      return kind === 'belt' || kind === 'splitter' || kind === 'merger' ? id : null;
    };
    this.renderer.transportById = (id) => (id ? this.factory.buildings.get(id) ?? null : null);
    this.events.on('tree:depleted', (tree) => this.cutTree(tree.id));

    // ---- 入力・UI ----
    // オプション画面の設定（キー割り当て・カメラ感度など。2026-12-03）
    this.settings = new GameSettings();
    this.input = new InputManager(canvas, this.settings.keyBindings());
    setBindingResolvers({ pad: (action) => this.settings.padButton(action), key: (action) => this.settings.keyName(action), keys: (action) => this.settings.keyNames(action) });
    watchInputMode(); // 入力方法が変わったら案内の言葉を書き直す（#696・#702〜#704）
    this.settings.onChange((settings) => {
      this.input.setKeyBindings(settings.keyBindings());
      this.frameScheduler?.configure({ vsync: settings.get('vsync'), fpsLimit: settings.get('fpsLimit') });
      refreshBindingHints();
      refreshGuides();
      applyUiInsets(settings);
      setViewScaleSetting(settings.get('uiScale'), settings.get('textScale'));
      this.cameraRig.fpFovDegrees = settings.get('fpFov');
      this.cameraRig.tilt = settings.get('cameraTilt') / 100;
    });
    this.cameraRig.tilt = this.settings.get('cameraTilt') / 100; // カメラの傾き（2027-01-01）
    this.cameraRig.fpFovDegrees = this.settings.get('fpFov'); // 一人称の視野角（2026-12-24）
    applyUiInsets(this.settings); // UIの全体範囲（2026-12-16）
    setViewScaleSetting(this.settings.get('uiScale'), this.settings.get('textScale')); // UIの大きさ・文字の大きさ（2026-12-16・2026-12-24）
    onViewScaleReset(() => {
      this.settings.set('uiScale', 0);
      this.settings.set('textScale', 100);
    });
    this.buildMode = new BuildMode(this);
    this.saveSystem = new SaveSystem(this);
    this.touch = new TouchControls(this, uiRoot);
    this.hud = new Hud(this, uiRoot);
    this.hud.refreshMute();
    this.panels = new Panels(this, uiRoot);
    this.hubUpgrade = new HubUpgrade(this); // 小さい Hub から巨大Hubへの建て替え（#760）
    this.overview = new FactoryOverview(this); // 工場を見渡す（#727）
    this.miningDialog = new MiningDialog(this, uiRoot);
    this.logiComms = new LogiComms(this, uiRoot);
    this.tutorialGuide = new TutorialGuide(this, uiRoot); // チュートリアルの案内（#745）
    this.howto = new HowToNotice(this, uiRoot); // ヒント集の印（#796）
    // スマホ縦画面のコンパクトUI（2026-12-10）
    this.portraitCompact = new PortraitCompact(this);
    // 採掘で押したとき: キャラが振り下ろし、画面を揺らして押したことを伝える（成功は強め、ずれは弱め）
    this.events.on('mining:press', () => this.enemies.hearPlayer('work')); // 掘る・切る音で敵が来る（#817）
    this.events.on('mining:press', ({ hit }) => {
      this.playerModel.swing(hit);
      this.fpAim?.playTool('mine', { strong: hit }); // 一人称のツルハシ・斧（2026-12-16）
      this.cameraRig.shake(hit ? 1 : 0.5);
    });
    this.overlay = new WorldOverlay(this, uiRoot);
    // 落とし物を拾ったとき（2026-12-16）: 頭の上に何を拾ったかの表示と、品物がキャラへ吸い込まれる演出
    this.events.on('farm:pickup', ({ item, amount, x, y, z }) => {
      this.overlay.showPickup(item, amount);
      if (x == null) return;
      this.renderer.effects.pickupFly(item, { x, y, z }, () => {
        const player = this.player.position;
        return { x: player.x, y: player.y, z: player.z };
      }, (id) => buildItemModel(this.renderer.scene, this.data, id));
    });
    // 納品した品物が、ロケットの横の倉庫へ入っていく演出（#710）
    this.events.on('hub:delivered', (moved) => this.showDelivery(moved));
    this.sounds = new SoundHooks(this);
    // 弾倉（銃のアイテムID → 残り弾数）とリロード中の状態（2026-12-03）。動きの中の音（ボルト・弾倉）はキャラから届く
    this.ammo = new Map();
    this.reloadState = null;
    this.playerModel.onCue = (name) => this.audio?.play(name);
    this.scanner = new ObjectScanner(this);
    this.detonator = new Detonator(this);
    this.rockBombs = new RockBombs(this); // 石除去爆弾（2026-12-16）
    this.chainsaw = new Chainsaw(this);
    this.bindPointer();

    // ---- シミュレーションループ ----
    const sim = data.config.simulation;
    this.tickSeconds = 1 / sim.ticksPerSecond;
    this.moveDirection = { x: 0, z: 0 };
    this.wantsDash = false;
    this.loop = new FixedStepLoop(sim.ticksPerSecond, sim.maxTicksPerFrame, () => this.simulationTick());
    this.perfMonitor = new PerfMonitor(this.engine, this.scene, this.loop);
    this.loadGuard = new LoadGuard(this);
    this.loadGuardDialog = new LoadGuardDialog(this, uiRoot);
    this.ending = new Ending(this); // 最終納品のあとのエンディング（2026-12-23）
    this.pause = new PauseMenu(this, uiRoot); // 一時停止（#734）
    this.gamepad = new GamepadControls(this, uiRoot); // Xbox 系コントローラー（2026-12-02）
    this.fpAim = new FirstPersonAim(this); // 構え＝一人称視点（2026-12-09）
    this.laserSight = new LaserSight(this);
    this.gunMelee = new GunMelee(this);
    this.renderer.screenRay = (x, y) => this.fpAim.screenRay(x, y); // 一人称の間の地面・物の選択は目からの線で（2026-12-16）

    this.startNewWorld();
    if (this.pendingWorld?.saveText) {
      // 別のワールドのセーブを読み込むために開き直した
      this.openingSave = true; // もうそのワールドで開き直してある。applySave がまた開き直さないように
      try {
        this.saveSystem.loadFromText(this.pendingWorld.saveText, { force: true });
        this.hud.toast('セーブデータを読み込みました', 'good');
      } catch (error) {
        this.hud.toast(error.message, 'warn');
      }
      this.openingSave = false;
    } else if (this.benchmarkMode) {
      // ベンチマーク用のワールド: 前のセーブには触らない
    } else if (this.pendingWorld?.settings) {
      // 新しいワールド。前のワールドのブラウザ内セーブを上書きしておく
      // 「案内なし」: 課題は進めるが、光る印や手順の札を最後まで出さない
      if (this.pendingWorld.settings.guide === false) this.hub.guide.off = true;
      // 「スキップ」（#745・#768）: フェーズ0を終えた状態で、Hub の前から始める
      if (this.pendingWorld.settings.tutorial === false) {
        this.inventory.add('sword', 1); // スキップだけ、剣を最初から持つ（2026-12-31 ユーザー決定）
        this.hub.skipTutorial();
        this.startWithHub();
      }
      this.saveSystem.saveToBrowser();
      const sizeName = this.worldConfig.sizes?.[this.worldConfig.size]?.name ?? '';
      this.hud.toast(`新しいワールドを作りました（${sizeName}・シード ${this.worldConfig.seed}）`, 'good');
    } else {
      this.tryContinueFromBrowserSave();
    }
    // 1.0.0 段階7b: 新しいワールドは着陸シーンから（start() で始める）。それ以外（読み込み・ベンチマーク）は着陸済み
    this.introPending = Boolean(this.pendingWorld?.settings && !this.pendingWorld?.saveText && !this.benchmarkMode && !this.story.introDone);
    if (!this.introPending) this.story.introDone = true;
    // 着陸シーンを通らないワールド（?seed= で開いた・Hub も部品も無い古いセーブ）でも、Hub を建てる手段を残す
    if (!this.introPending && !this.benchmarkMode) this.ensureHubSource();
    // URL に ?creative=1 を付けると最初からクリエイティブモード
    if (new URLSearchParams(location.search).get('creative') === '1') this.setCreative(true, { silent: true });
    this.hud.renderTask();
  }

  setupEngine() {
    // 輪郭のギザギザ取り（MSAA）: WebGL2 では DistanceBlur の描き込み先が持つので、画面側には付けない（二重に掛けると重いだけ）。
    // 第2引数がオプションの antialias を上書きするので、両方に同じ値を入れる
    const antialias = typeof WebGL2RenderingContext === 'undefined';
    const engine = new BABYLON.Engine(this.canvas, antialias, {
      antialias,
      stencil: true, // 選んだ物の縁の光（HighlightLayer）の型抜きに使う
      preserveDrawingBuffer: false,
      adaptToDeviceRatio: false,
    });
    // くっきりした3Dローポリ表示: 端末の画素密度で描画。負荷のため上限を設ける（全端末共通）
    const maxRatio = this.data.config.rendering.maxPixelRatio;
    // 画面サイズ・向き・画素密度が変わったら描画サイズを合わせ直す（2026-12-04 不具合修正: 画面回転や比率変更でゲーム全体が歪む）。
    // iOS などは回転直後の resize イベントの時点でまだ古い大きさを返すことがあるため、
    // 次のフレームと少し後にもう一度合わせ、キャンバス自体の大きさの変化（ResizeObserver）も見る。
    const fitCanvas = () => {
      const scale = 1 / Math.min(window.devicePixelRatio || 1, maxRatio);
      if (Math.abs(engine.getHardwareScalingLevel() - scale) > 1e-6) engine.setHardwareScalingLevel(scale);
      engine.resize();
    };
    let fitFrame = 0;
    const fitTimers = [];
    const scheduleFit = () => {
      cancelAnimationFrame(fitFrame);
      fitTimers.splice(0).forEach(clearTimeout);
      fitFrame = requestAnimationFrame(fitCanvas);
      fitTimers.push(setTimeout(fitCanvas, 250), setTimeout(fitCanvas, 700));
    };
    fitCanvas();
    window.addEventListener('resize', scheduleFit);
    window.addEventListener('orientationchange', scheduleFit);
    window.visualViewport?.addEventListener('resize', scheduleFit);
    screen.orientation?.addEventListener?.('change', scheduleFit);
    if (window.ResizeObserver) new ResizeObserver(scheduleFit).observe(this.canvas);
    this.fitCanvas = fitCanvas;

    const scene = new BABYLON.Scene(engine);
    scene.skipPointerMovePicking = true; // 毎フレームの自動ピッキングを省略（負荷削減）
    // スマホで裏に回すと描画の中身が捨てられ、戻ると Babylon が作り直す。ただし、数を指定して送り直した
    // まとめ描き（設備・照明・遠くの木など）の置き場所は元の値を忘れていて空になるので、もう一度送る
    engine.onContextRestoredObservable.add(() => {
      for (const mesh of scene.meshes) {
        if (!mesh.hasThinInstances) continue;
        for (const kind of ['matrix', ...Object.keys(mesh._userThinInstanceBuffersStorage?.data ?? {})]) mesh.thinInstanceBufferUpdated(kind);
      }
    });
    this.engine = engine;
    this.scene = scene;
  }

  get creative() {
    return this.factory.creative;
  }

  /**
   * クリエイティブモード（動作テスト用）の切り替え。
   * ON: 全設備解放・建設コスト不要（撤去時もコストは戻らない）・作業台は材料不要で即完成・
   *     アイテムを自由に追加・Hub課題を即完了できる。設備の生産そのものは通常どおり材料を使う。
   * 仕様書には無い機能（ユーザー指示 2026-11-26）。
   */
  setCreative(on, { silent = false } = {}) {
    this.factory.creative = on;
    this.handcraft.creative = on;
    this.equipCraft.creative = on;
    this.gunCraft.creative = on;
    this.gunsmith.creative = on;
    document.body.classList.toggle('is-creative', on);
    this.hud?.renderTask();
    this.hud?.renderBuildPalette();
    this.panels?.refresh();
    if (!silent) this.hud.toast(on ? 'クリエイティブモードをONにしました（全解放・資源不要）' : 'クリエイティブモードをOFFにしました', 'good');
  }

  /** Hubを置き、プレイヤーを初期位置へ（新規ワールド） */
  startNewWorld() {
    if (this.driving) this.exitVehicle();
    if (this.riding) this.exitTrain(true);
    this.vehicles.removeAll();
    this.rail.removeAll();
    this.lines.loadFrom([]);
    this.timing.loadFrom({});
    this.factory.removeAll();
    this.factory.unlocked = new Set([...this.data.buildings.values()].filter((def) => def.unlockedAtStart).map((def) => def.id));
    this.factory.newUnlocks.clear();
    // 2026-12-17 ユーザー: 新しいワールドの Hub は最初から建っておらず、着陸した脱出ポッドを壊して出てくる部品で建てる。
    this.hubEverBuilt = false;
    // ポッドは着陸シーンが着地の瞬間に置く（ensureHubSource）。ベンチマークのワールドは今までどおり Hub を建てておく
    if (this.benchmarkMode) this.factory.place('hub', this.layout.hub.x, this.layout.hub.z, 0, null, { free: true });
    this.inventory.loadFrom({});
    for (const entry of this.data.config.startInventory?.items ?? []) this.inventory.add(entry.item, entry.amount);
    this.hub.loadFrom({});
    this.hub.giant = (this.worldConfig.generator ?? 1) >= 5; // 巨大Hub（#760）は、この版から後に作ったワールドで建つ
    this.tutorialGuide?.reset();
    this.mapPoints.loadFrom({});
    this.buildMemo.loadFrom(null);
    this.story?.loadFrom({ fresh: true });
    this.dayClock.loadFrom(null);
    this.respawnBedId = null;
    this.hubComplexBuilt = false;
    this.factory.setCloud({});
    this.handcraft.loadFrom({});
    this.equipCraft.loadFrom({});
    this.gunCraft.loadFrom({});
    this.gunsmith.loadFrom({});
    this.resetActionState();
    this.hotbar.loadFrom({});
    this.gear.loadFrom(null);
    this.loadGuard?.loadFrom({});
    this.player.loadFrom({ x: this.layout.spawn.x, y: this.factory.surfaceHeight(this.layout.spawn.x, this.layout.spawn.z), z: this.layout.spawn.z, facingAngle: 0 });
    this.enemies.reset();
    this.farm.loadFrom(null); // 新しいワールド: 近くに家畜の群れを置く
    this.codex.loadFrom(null);
    this.howto?.loadFrom(null);
    this.restoreTrees([]);
    this.cameraRig.setDirection(0);
    this.cameraRig.camera.target.set(this.player.position.x, 0, this.player.position.z);
  }

  tryContinueFromBrowserSave() {
    if (!this.saveSystem.hasBrowserSave()) return;
    try {
      const report = this.saveSystem.loadFromBrowser({ force: true });
      this.hud.toast('前回の続きから再開しました（ブラウザ内のセーブ）', 'good');
      if (report) this.hud.toast('Modの構成が前回と違うため、見つからない設備・アイテムを取り除きました（詳しくはセーブ画面）', 'warn');
      this.lastCompatibilityReport = report;
    } catch (error) {
      console.warn('[save] 自動読み込みに失敗:', error);
    }
  }

  /** 別のワールド（サイズ・シード）で開き直す。saveText があれば読み込む */
  switchWorld(settings, saveText = null) {
    reloadIntoWorld({ settings, saveText });
  }

  /* ---------------- 木（木材の手採取） ---------------- */
  /** 木を取り尽くした */
  cutTree(treeId) {
    const tree = this.trees.get(treeId);
    if (this.cutTrees.has(treeId)) return;
    if (!tree && !this.layout.chunked) return;
    this.cutTrees.add(treeId); // 巨大ワールドでは、まだ読み込んでいないチャンクの木も ID だけで覚える
    if (!tree) return;
    if (this.grid.get(tree.x, tree.z)?.refId === treeId) this.grid.clear(tree.x, tree.z);
    this.factory.targetIndex.removeTree(tree);
    this.renderer.removeTree(treeId);
    if (this.mining.active && this.mining.node?.id === treeId) this.stopMining();
  }

  /** その草が今取れるか（取っていない・上に設備や土台がない） */
  canPickGrass(grass) {
    return !this.pickedGrass.has(grass.id) && !this.grid.get(grass.x, grass.z) && !this.factory.hasGroundFoundation(grass.x, grass.z) && !this.factory.giantHub.wasSite(grass.x, grass.z);
  }

  /** その草から採れる種。草の場所で決まるので、摘む前の表示と採れる物が必ず同じになる */
  grassItem(grass) {
    const { items } = this.data.config.grass;
    const total = items.reduce((sum, entry) => sum + entry.weight, 0);
    let roll = ((Math.imul(grass.x, 73856093) ^ Math.imul(grass.z, 19349663)) >>> 8) % total;
    for (const entry of items) {
      if (roll < entry.weight) return entry.item;
      roll -= entry.weight;
    }
    return items[0].item;
  }

  /** 草を1つ取る（鎌で1つずつ・チェーンソーでまとめて。採掘モードは要らない）。持ち物に入らなければ取らずに false */
  pickGrass(grass) {
    const item = this.grassItem(grass);
    if (!this.canPickGrass(grass) || this.inventory.add(item, 1) < 1) return false;
    this.pickedGrass.add(grass.id);
    this.renderer.removeGrass(grass);
    this.events.emit('farm:pickup', { item, amount: 1, x: grass.x + 0.5, y: (grass.y ?? 0) + 0.3, z: grass.z + 0.5 });
    return true;
  }

  /** セーブの状態に草を合わせる */
  restoreGrass(list) {
    this.pickedGrass.clear();
    for (const id of list ?? []) this.pickedGrass.add(id);
    this.renderer.refreshDecorations(true);
  }

  /** どけた岩（ベンチマークのコース・石除去爆弾）をどけたままにする */
  restoreRemovedRocks(list) {
    for (const id of list ?? []) {
      const match = /^rock_(-?\d+)_(-?\d+)$/.exec(id);
      // 小さいワールドの岩の ID は通し番号なので、場所は生成時の一覧から探す
      const spot = match ? { x: Number(match[1]), z: Number(match[2]) } : this.layout.decorations?.find((d) => d.id === id) ?? null;
      this.removeRock(id, spot?.x, spot?.z);
    }
  }

  /** 岩を1つどける（石除去爆弾・2026-12-16）。どけた岩はセーブに残る */
  removeRock(id, x, z) {
    this.removedRocks.add(id);
    this.renderer.removeRock?.(id);
    if (x !== undefined && this.grid.get(x, z)?.refId === id) this.grid.clear(x, z);
  }

  /** セーブの状態に木を合わせる（新規ワールドなら全部生えている） */
  restoreTrees(cutList, woodLeft = {}) {
    if (this.layout.chunked) {
      // 巨大ワールド: 切った木・削った木はIDで覚える（チャンクは後から読み込まれる）
      const world = this.layout.world;
      this.cutTrees.clear();
      world.treeWood = new Map(Object.entries(woodLeft).map(([id, wood]) => [id, Number(wood)]));
      for (const tree of this.trees.values()) tree.wood = world.treeWood.get(tree.id) ?? tree.initialWood;
      this.factory.targetIndex.resetTrees(this.trees.values(), this.cutTrees);
      for (const id of cutList) this.cutTree(id);
      this.renderer?.refreshDecorations(true);
      return;
    }
    for (const tree of this.trees.values()) tree.wood = tree.initialWood;
    this.factory.targetIndex.resetTrees(this.trees.values(), this.cutTrees);
    for (const id of cutList) this.cutTree(id);
    for (const [id, wood] of Object.entries(woodLeft)) {
      const tree = this.trees.get(id);
      if (tree) tree.wood = wood;
    }
  }

  /** 削った木の残り（セーブ用） */
  treeWoodState() {
    const state = {};
    if (this.layout.chunked) for (const [id, wood] of this.layout.world.treeWood) if (!this.cutTrees.has(id)) state[id] = wood;
    for (const tree of this.trees.values()) if (tree.wood !== tree.initialWood && !this.cutTrees.has(tree.id)) state[tree.id] = tree.wood;
    return state;
  }

  /* ---------------- 体力 ---------------- */
  /** プレイヤーの足元の床の高さ（宙に浮いた土台の下にいるときは、その下の床） */
  playerFloor() {
    const position = this.player.position;
    return this.factory.floorBelow(position.x, position.z, position.y + 0.3);
  }

  /**
   * 深い水（沖・大河。仕様2.3「深すぎて絶対に泳げず、ダメージを食らう」）: 入っている間ずっと体力が減り、岸へ押し戻される
   */
  updateDeepWater(player, dt) {
    const terrain = this.factory.terrain;
    if (!player.swimming || this.creative || !terrain?.isDeep) {
      this.deepWaterTimer = 0;
      return;
    }
    const x = Math.floor(player.position.x);
    const z = Math.floor(player.position.z);
    if (!terrain.isDeep(x, z)) {
      this.deepWaterTimer = 0;
      return;
    }
    if (!this.deepWaterWarned || performance.now() - this.deepWaterWarned > 6000) {
      this.deepWaterWarned = performance.now();
      this.hud.toast('深すぎて泳げません。岸へ戻ってください', 'warn');
      this.events.emit('player:deepWater', null);
    }
    // 近い浅い水か陸の方へ押し戻す
    let best = null;
    for (let r = 1; r <= 12 && !best; r += 1) {
      for (let dx = -r; dx <= r; dx += 1) for (let dz = -r; dz <= r; dz += 1) {
        if (Math.max(Math.abs(dx), Math.abs(dz)) !== r || terrain.isDeep(x + dx, z + dz)) continue;
        const d = dx * dx + dz * dz;
        if (!best || d < best.d) best = { dx, dz, d };
      }
    }
    if (best) {
      const len = Math.hypot(best.dx, best.dz) || 1;
      player.position.x += (best.dx / len) * 2.4 * dt;
      player.position.z += (best.dz / len) * 2.4 * dt;
    }
    this.deepWaterTimer = (this.deepWaterTimer ?? 0) + dt;
    if (this.deepWaterTimer >= 0.5) {
      this.deepWaterTimer -= 0.5;
      player.damage(this.data.config.player?.deepWaterDamage ?? 5, 'drown');
    }
  }

  onPlayerDamage(amount, reason) {
    this.events.emit('player:damaged', { amount, reason });
    if (reason === 'fall') this.hud.toast(`落下ダメージ −${amount}`, 'warn');
    if (this.player.health > 0) return;
    // 倒れたら、持ち物と装備（ピッケル・斧も）をその場の落とし物ボックスへ入れ、Hubの前に戻る（2026-12-03 ユーザー指示）
    if (this.driving) this.exitVehicle();
    if (this.riding) this.exitTrain(true);
    this.stopMining();
    this.chainsaw?.stop?.();
    this.useHeld = null;
    this.panels.close();
    const dropped = this.deathCrates.dropAll();
    // 2026-12-16: 最後に使ったベッドがあればその横で起きる。無ければ Hub の前
    const bedSpot = this.respawnBedSpot();
    const hub = this.hubBuilding;
    const x = bedSpot ? bedSpot.x : hub ? this.hubEntrance.x : this.layout.spawn.x;
    const z = bedSpot ? bedSpot.z : hub ? hub.z - 2 : this.layout.spawn.z;
    const y = bedSpot ? bedSpot.y : this.factory.groundLevel(Math.floor(x), Math.floor(z));
    this.player.loadFrom({ x, y, z, facingAngle: 0, health: this.player.maxHealth });
    const place = bedSpot ? 'ベッド' : 'Hubの前';
    if (!dropped) this.hud.toast(`倒れたため、${place}に戻りました`, 'warn');
    else if (dropped.toHub) this.hud.toast(`倒れたため、${place}に戻りました。持ち物と装備は近くに置けなかったため、クラウド倉庫に入れました`, 'warn');
    else this.hud.toast(`倒れたため、${place}に戻りました。持ち物と装備は倒れた場所の落とし物ボックスにあります（橙の光の柱が目印）`, 'warn');
  }

  /**
   * ベッドを使う（2026-12-16 仕様: ベッドで復活地点を変える。寝たら朝まで進む）。
   * 復活地点はいつでも変えられる。眠れるのは夜（18:00〜6:00）だけで、眠ると朝6時になる
   */
  useBed(building) {
    this.respawnBedId = building.id;
    if (this.dayClock?.isNight) {
      const clock = this.dayClock;
      if (clock.minutes >= 18 * 60) clock.day += 1;
      clock.minutes = 6 * 60;
      this.events.emit('day:phase', 'day');
      this.player.health = this.player.maxHealth;
      this.hud.toast('朝まで眠りました。このベッドが復活地点です', 'good');
    } else {
      this.hud.toast('このベッドを復活地点にしました（夜に使うと朝まで眠れます）', 'good');
    }
    this.audio?.play?.('toggle');
  }

  /** 復活地点のベッドの横（ベッドが撤去されていれば null） */
  respawnBedSpot() {
    const bed = this.respawnBedId ? this.factory.buildings.get(this.respawnBedId) : null;
    if (!bed || this.data.buildings.get(bed.typeId)?.kind !== 'bed') {
      this.respawnBedId = null;
      return null;
    }
    const def = this.data.buildings.get(bed.typeId);
    const center = footprintCenter(bed.x, bed.z, def.size, bed.rotation);
    // ベッドの横（回転0で東）の地面。壁ぎわなら反対の横。置けなければベッドの上
    const bx = Math.floor(center.x);
    const bz = Math.floor(center.z);
    const walled = (dir) => this.factory.walls.blocksFlow(bx, bz, bx + dir.x, bz + dir.z, bed.y ?? 0);
    const [side = DIRS[(bed.rotation + 1) % 4]] = [DIRS[(bed.rotation + 1) % 4], DIRS[(bed.rotation + 3) % 4]].filter((dir) => !walled(dir));
    const sx = center.x + side.x * 1;
    const sz = center.z + side.z * 1;
    const ref = (bed.y ?? 0) + 1.5;
    const floor = this.factory.floorBelow(sx, sz, ref);
    if (Math.abs(floor - (bed.y ?? 0)) <= 1) return { x: sx, y: floor, z: sz };
    return { x: center.x, y: (bed.y ?? 0) + 0.6, z: center.z };
  }

  resetWorld() {
    // 切った木なども元に戻すため、同じワールド設定で開き直す
    this.switchWorld({ name: this.worldConfig.name, size: this.worldConfig.size, seed: this.worldConfig.seed, generator: this.worldConfig.generator, startBiome: this.worldConfig.startBiome, guide: !this.hub.guide.off, tuning: this.data.tuning });
  }

  /** セーブデータを適用する（saveSystem から呼ばれる） */
  /** 読み込みで置き直せなかった設備の素材を手持ち（入らなければ Hub のクラウド保管）へ返す */
  /**
   * 1.4.1 で広げた設備（古いセーブ）を置き直す。元の占有マスをすべて含む位置を、元の位置から近い順に試す
   * （回転0で正面＝南。元の正面の辺をなるべく動かさない）
   */
  placeWidened(building, refunds, old) {
    const def = this.data.buildings.get(building.typeId);
    if (!def || !old) return false;
    const now = rotatedSize(def.size, building.rotation);
    const was = rotatedSize(old, building.rotation);
    const candidates = [];
    // 元のマスと重なる位置（広がった向きは元のマスを含む位置、縮んだ向きは元の範囲の中）
    for (let dx = Math.min(0, now.width - was.width); dx <= Math.max(0, now.width - was.width); dx += 1) {
      for (let dz = Math.min(0, now.depth - was.depth); dz <= Math.max(0, now.depth - was.depth); dz += 1) candidates.push({ x: building.x - dx, z: building.z - dz });
    }
    // 正面の辺（回転0=南=z の小さい側）が元の位置に近いものから
    const front = [{ x: 0, z: -1 }, { x: -1, z: 0 }, { x: 0, z: 1 }, { x: 1, z: 0 }][building.rotation % 4];
    const frontEdge = (c) => (front.z < 0 ? c.z - building.z : front.z > 0 ? (building.z + was.depth) - (c.z + now.depth) : front.x < 0 ? c.x - building.x : (building.x + was.width) - (c.x + now.width));
    candidates.sort((a, b) => Math.abs(frontEdge(a)) - Math.abs(frontEdge(b)) || Math.abs(a.x - building.x) + Math.abs(a.z - building.z) - (Math.abs(b.x - building.x) + Math.abs(b.z - building.z)));
    const tryAt = (cell) => this.factory.place(building.typeId, cell.x, cell.z, building.rotation, { ...building, x: cell.x, z: cell.z, y: Math.max(building.y ?? 0, this.factory.baseLevelFor(def, cell.x, cell.z, building.rotation)) }).ok;
    // まず「出入口がつながったままになる位置」: 設備のローカルの (0,0)（正面の左の角）を元と同じマスにそろえる。
    // 出入口はどれも元と同じ列にあり、正面の出口は元の位置のまま、後ろの入口は奥へ下がる。
    // 下がった分だけ設備の中に入るベルト・パイプは撤去し、その後ろのベルト・パイプが新しい入口につながる
    const target = localToWorldCell({ size: old }, building, 0, 0);
    const probe = localToWorldCell(def, { x: 0, z: 0, rotation: building.rotation }, 0, 0);
    const anchor = { x: target.x - probe.x, z: target.z - probe.z };
    if (tryAt(anchor) || this.clearAndPlace(def, building, anchor, refunds, tryAt)) return true;
    // そこに入らないとき（横に別の設備がある等）は、元のマスを含むほかの位置へ。出入口がずれるので、つなぎ直しは遊ぶ人がする
    const moved = () => {
      this.widenedMoved = (this.widenedMoved ?? 0) + 1;
      return true;
    };
    for (const cell of candidates) if (tryAt(cell)) return moved();
    for (const cell of candidates) if (this.clearAndPlace(def, building, cell, refunds, tryAt)) return moved();
    return false;
  }

  /** 端末だけだった古いチャレンジ端末を、端末のマスを動かさずに 5×5 のエリア一体で置く。4つの向きのどれでも置けなければ false */
  placeChallengeArea(building) {
    const def = this.data.buildings.get(building.typeId);
    const y = building.y ?? 0;
    for (let turn = 0; turn < 4; turn += 1) {
      const rotation = (building.rotation + turn) % 4;
      const terminal = localToWorldCell(def, { x: 0, z: 0, rotation }, 0, 0);
      const x = building.x - terminal.x;
      const z = building.z - terminal.z;
      if (this.factory.challengeAreaProblem(def, x, y, z, rotation)) continue;
      if (this.factory.place(building.typeId, x, z, rotation, { ...building, x, z, y, rotation }).ok) return true;
    }
    return false;
  }

  /** 置く位置にあるのがベルト・パイプだけなら、それを撤去して置く（返却は refundUnplaced で） */
  clearAndPlace(def, building, cell, refunds, tryAt) {
    const removed = [];
    {
      const y = Math.max(building.y ?? 0, this.factory.baseLevelFor(def, cell.x, cell.z, building.rotation));
      const ids = new Set();
      let other = false; // 木・岩・湖など、撤去できない物がある
      for (const c of buildingCells(def, { x: cell.x, z: cell.z, y, rotation: building.rotation })) {
        const id = this.factory.space.get(c.x, c.y, c.z);
        if (id) ids.add(id);
        const ground = this.grid.get(c.x, c.z);
        if (ground?.refId && this.factory.buildings.has(ground.refId)) ids.add(ground.refId);
        else if (ground && ground.type !== CellType.NODE) other = true;
      }
      const blockers = [...ids].map((id) => this.factory.buildings.get(id)).filter(Boolean);
      if (other || !blockers.length || !blockers.every((b) => ['belt', 'pipe'].includes(this.data.buildings.get(b.typeId)?.kind))) return false;
      // 撤去の返却はこの後の持ち物の読み込みで上書きされるので、返すのは refundUnplaced に任せる
      for (const b of blockers) if (this.factory.remove(b.id)) removed.push(b);
      refunds.push(...removed.splice(0).map((b) => ({ typeId: b.typeId, shape: b.shape, path: b.path, quiet: true })));
      this.widenedRemovedBelts = (this.widenedRemovedBelts ?? 0) + blockers.length;
      return tryAt(cell);
    }
  }

  /** 廃止した設備（REMOVED_BUILDINGS）の建設コストを返す */
  refundRemovedBuildings(list) {
    if (!list.length) return;
    let toCloud = false;
    for (const building of list) {
      for (const entry of REMOVED_BUILDINGS[building.typeId].cost) {
        if (!this.data.items.has(entry.item)) continue;
        const added = this.inventory.add(entry.item, entry.amount);
        if (added < entry.amount) {
          this.factory.cloud.add(entry.item, entry.amount - added);
          toCloud = true;
        }
      }
    }
    const names = [...new Set(list.map((building) => REMOVED_BUILDINGS[building.typeId].name))].join('・');
    this.hud.toast(`${names}は廃止になったので、建っていた${list.length}台を撤去して素材を${toCloud ? '手持ちとクラウド倉庫' : '手持ち'}に戻しました`, 'warn');
  }

  refundUnplaced(list) {
    if (!list.length) return;
    let toCloud = 0;
    for (const building of list) {
      const def = this.data.buildings.get(building.typeId);
      const give = (item, amount) => {
        if (!(amount > 0) || !this.data.items.has(item)) return;
        const added = this.inventory.add(item, amount);
        if (added < amount) {
          this.factory.cloud.add(item, amount - added);
          toCloud += 1;
        }
      };
      for (const entry of this.factory.placementCost(def, { ...building, costVersion: building.costVersion ?? 1 })) give(entry.item, entry.amount);
      // 中身（材料の置き場・出口・燃料・保管）も返す（1.4.1）。液体は品物ではないので返せない
      if (building.benchGun) give(building.benchGun, 1); // ガンスミス台に置いた銃
      for (const field of ['inputs', 'output', 'fuel', 'storage', 'items']) {
        const value = building[field];
        if (value && typeof value === 'object' && !Array.isArray(value)) {
          if (typeof value.item === 'string') give(value.item, value.amount ?? value.count ?? 0);
          else for (const [item, amount] of Object.entries(value)) if (typeof amount === 'number') give(item, amount);
        }
      }
    }
    const shown = list.filter((building) => !building.quiet); // 重なって撤去したベルト・パイプは別のお知らせで伝える
    if (!shown.length) return;
    const names = [...new Set(shown.map((building) => this.data.buildings.get(building.typeId)?.name))].join('・');
    this.hud.toast(`設備の大きさが変わり、置き直せなかった設備（${names} ${shown.length}台）の素材と中身を${toCloud ? '手持ちとクラウド倉庫' : '手持ち'}に戻しました`, 'warn');
  }

  applySave(saved, text = null) {
    const world = saved.world ?? {};
    // 大きさは id で比べる（無限ワールドの大きさ Infinity は JSON では null になる）。id の無い古いセーブは1辺の長さで
    const sameWorld = world.seed === this.worldConfig.seed && (world.size
      ? world.size === this.worldConfig.size
      : (world.sizeX ?? 64) === this.worldConfig.sizeX) && (world.generator ?? 1) === (this.worldConfig.generator ?? 1) && world.startBiome === this.worldConfig.startBiome;
    const sameTuning = JSON.stringify(tuningOfSave(saved)) === JSON.stringify(this.data.tuning);
    const cut = new Set(world.cutTrees ?? []);
    const regrow = !this.layout.chunked && [...this.cutTrees].some((id) => !cut.has(id));
    if ((!sameWorld || !sameTuning || regrow) && !this.openingSave) {
      // 地形・木を作り直し、数値エディタの値を入れ直すため、そのワールドで開き直してから読み込む
      this.switchWorld({ size: world.size ?? sizeNameOf(this.data.config.world, world.sizeX), seed: world.seed, generator: world.generator ?? 1, startBiome: world.startBiome }, text ?? toAsciiJson(saved));
      return;
    }
    this.worldConfig.name = cleanWorldName(world.name);
    this.stopMining();
    if (this.buildMode.active) this.buildMode.exit();
    this.panels.close();
    // 2026-12-03 から燃料は液体。それより前のセーブの「品物の燃料」はパック燃料・発電機のタンクへ直す
    if (migrateFluidFuels(saved, this.data)) this.hud.toast('燃料が液体になりました。持っていた燃料はパック燃料に、燃料発電機の燃料はタンクに移しました', 'info');

    if (this.driving) this.exitVehicle();
    if (this.riding) this.exitTrain(true);
    this.hubEverBuilt = true; // 読み込む Hub が円の外でも断らない（正しい値は下で入れる）
    this.factory.removeAll();
    migrateGasRecipes(saved);
    const stoppedAmmo = migrateOldRecipes(saved);
    if (stoppedAmmo) this.hud.toast(`弾の作り方が変わったため、弾を作っていた組立機${stoppedAmmo}台を止めました。弾は製造機で、弾頭・薬莢・無煙火薬から作ります`, 'warn');
    // 切った木を先に消しておく（木の跡に建てた設備が、まだ立っている木と重なって読み込めなくなるのを防ぐ）
    this.caveExplorer.loadFrom(saved); // 入口を、建物と重ならない所に決める（建物を置く前に）
    this.restoreTrees(saved.world?.cutTrees ?? [], saved.world?.treeWood ?? {});
    this.restoreRemovedRocks(saved.world?.removedRocks);
    this.clearHubSites(saved);
    // 古いセーブにない「最初から解放」の設備も解放しておく
    this.factory.unlocked = new Set([...saved.factory.unlocked, ...[...this.data.buildings.values()].filter((def) => def.unlockedAtStart).map((def) => def.id)]);
    // 「新」の印はセーブに残っている分だけ（2.38.0 より前のセーブには無い）
    this.factory.newUnlocks = new Set((saved.factory.newUnlocks ?? []).filter((id) => this.data.buildings.has(id)));
    const legacyFoundations = [];
    const legacyWires = [];
    const oldChallengeTerminals = [];
    const refunds = [];
    // 1.4.1（2026-12-09）: 製錬炉などを見た目の大きさに広げた。それより前のセーブのこれらの設備は、ほかの設備を
    // 全部置いてから、元のマスを含む位置にずらして置き直す（先に置くと、隣のベルトが重なって消えるため）。
    // その設備につないだ電線も後で置く
    // 2.8.0: 作業台系（3×2）も同じ仕組みで置き直す（RESIZES）
    const sizeVersion = saved.sizeVersion ?? 1;
    const widened = new Map(saved.factory.buildings.filter((b) => oldSizeOf(b.typeId, sizeVersion)).map((b) => [b.id, b]));
    const widenedWires = [];
    const removedBuildings = [];
    for (const building of saved.factory.buildings) {
      if (widened.has(building.id)) continue;
      if (Object.hasOwn(REMOVED_BUILDINGS, building.typeId)) {
        removedBuildings.push(building);
        continue;
      }
      if (widened.size && building.ends?.some((id) => widened.has(id))) {
        widenedWires.push(building);
        continue;
      }
      // 2026-12-02 まで土台は2×2。古いセーブの土台は1×1の4枚に分ける（塗装は区画の模様を保つ）
      if (building.typeId === 'foundation' && building.tile === undefined) {
        legacyFoundations.push(building);
        continue;
      }
      // 2026-12-02 まで電線はセルの境界線に沿って引いていた。両端（ends）の無い古い電線は後で置き換える
      if (building.typeId === 'power_wire' && !building.ends) {
        legacyWires.push(building);
        continue;
      }
      // 端末だけ（1×1）だった古いチャレンジ端末は、ほかの設備を全部置いてから、エリア一体の形で置き直す
      if (building.typeId === 'challenge_terminal' && !building.area) {
        oldChallengeTerminals.push(building);
        continue;
      }
      let placed = this.factory.place(building.typeId, building.x, building.z, building.rotation, building);
      // 2.43.0 で足した鉱床の上に建っていた設備は、鉱床の方をなくして置く
      if (!placed.ok && this.layout.world?.yieldExtraNodes && this.data.buildings.has(building.typeId)
        && this.layout.world.yieldExtraNodes(buildingCells(this.data.buildings.get(building.typeId), building))) {
        placed = this.factory.place(building.typeId, building.x, building.z, building.rotation, building);
      }
      // 2026-12-05 設備の大きさを変えた。新しい大きさで重なって置けなかった設備は素材を返す
      if (!placed.ok && this.data.buildings.has(building.typeId)) refunds.push(building);
    }
    for (const building of widened.values()) {
      if (!this.placeWidened(building, refunds, oldSizeOf(building.typeId, sizeVersion))) refunds.push(building);
    }
    for (const building of oldChallengeTerminals) if (!this.placeChallengeArea(building)) refunds.push(building);
    this.hub.challenge.ensureBoxes();
    if (this.widenedMoved) {
      this.hud.toast(`大きさが変わった設備 ${this.widenedMoved} 台は、隣に物があって元の向きのまま置き直せなかったので、位置をずらしました。出入口のベルト・パイプをつなぎ直してください`, 'warn');
      this.widenedMoved = 0;
    }
    if (this.widenedRemovedBelts) {
      this.hud.toast(`製錬炉などが大きくなったので、設備の中に入ったベルト・パイプ ${this.widenedRemovedBelts} 個を撤去して素材を返しました（その先のベルト・パイプは新しい出入口につながります）`, 'warn');
      this.widenedRemovedBelts = 0;
    }
    for (const building of widenedWires) {
      const placed = this.factory.place(building.typeId, building.x, building.z, building.rotation, building);
      if (!placed.ok && this.data.buildings.has(building.typeId)) refunds.push(building);
    }
    // 2026-12-03 までのパイプは隣どうし全部つながっていた。口のつながり（曲がり・十字分岐）に直す
    if (migrateLegacyPipes(this.factory, this.data)) {
      this.factory.fluids.markDirty();
      this.renderer.pipes.markDirty();
    }
    const convertedWires = this.factory.convertLegacyWires(legacyWires);
    if (legacyWires.length) this.hud.toast(convertedWires ? `古い電線を新しいつなぎ方（電柱→電柱・電柱→設備）に置き換えました（${convertedWires}本）` : '古い電線は新しいつなぎ方に置き換えられなかったため撤去しました', 'warn');
    for (const building of legacyFoundations) {
      for (let dx = 0; dx < 2; dx += 1) {
        for (let dz = 0; dz < 2; dz += 1) {
          const paint = building.paint?.pattern ? { ...building.paint, part: { dx, dz, tile: 2 } } : null;
          this.factory.place('foundation', building.x + dx, building.z + dz, 0, { ...building, id: undefined, x: building.x + dx, z: building.z + dz, paint, tile: 1 });
        }
      }
    }
    if (!saved.cubeVersion) this.restoreRampBases();
    // 設備の読み込み中に移した分（古いトラックターミナルのコンテナであふれた品物など）は残す
    this.factory.carriedContainers = [...(saved.factory.carriedContainers ?? []).map((entry) => ({ storage: { ...(entry.storage ?? {}) } })), ...this.factory.carriedContainers];
    // 家畜の成長・畑などは、読み込むときに今の時刻から数えるので、先に時計を合わせる
    this.loop.tickCount = saved.tick ?? 0;
    this.lines.loadFrom(saved.lines);
    this.vehicles.loadFrom(saved.vehicles);
    this.rail.loadFrom(saved.trains);
    this.timing.loadFrom(saved.timing);
    // バッグを着けたセーブは、増えた枠ごと読み込む（仕様 4-5）
    this.inventory.resize(this.gear.stacksFor(this.gear.fits('back', saved.gear?.back) ? saved.gear.back : null));
    // 2.114.0 より前のセーブの並びには、ホットバーの9枠が無い（この後 hotbar.loadFrom が登録していた物を移す）
    const layout = saved.inventoryLayout;
    this.inventory.loadFrom(saved.inventory, layout && !saved.hotbar?.inInventory ? [...new Array(HOTBAR_SIZE).fill(null), ...layout] : layout);
    this.refundUnplaced(refunds);
    this.refundRemovedBuildings(removedBuildings);
    migrateSaveVersion(saved, this);
    this.hub.loadFrom(saved.hub);
    this.tutorialGuide?.reset();
    this.mapPoints.loadFrom(saved.mapPoints ?? {});
    this.buildMemo.loadFrom(saved.buildMemo ?? null);
    this.story.loadFrom(saved.story ?? null);
    this.areas.reset();
    this.dayClock.loadFrom(saved.dayClock ?? null);
    this.respawnBedId = saved.respawnBedId ?? null; // 2026-12-16: 復活地点のベッド
    this.hubComplexBuilt = Boolean(saved.hubComplexBuilt); // 2026-12-16: Hub の複合施設を建てたか
    this.hubEverBuilt = saved.hubEverBuilt ?? this.guessHubEverBuilt(saved);
    this.factory.setCloud(saved.cloud ?? {});
    this.returnUnusableHubFuel();
    this.handcraft.loadFrom(saved.handcraft);
    this.equipCraft.loadFrom(saved.equipCraft ?? {});
    this.gunCraft.loadFrom(saved.gunCraft ?? {});
    this.gunsmith.loadFrom(saved.gunsmith ?? {});
    this.resetActionState();
    this.hotbar.loadFrom(saved.hotbar ?? {});
    this.gear.loadFrom(saved.gear ?? null);
    this.loadGuard.loadFrom(saved.loadGuard);
    this.chainsaw.loadFrom(saved.chainsaw);
    // 弾倉に入っている弾（銃の置き換えで弾倉が小さくなった銃は、入る数までに減らす）
    this.ammo = new Map(Object.entries(saved.ammo ?? {})
      .filter(([item]) => this.data.items.get(item)?.equip?.magazine)
      .map(([item, count]) => [item, Math.max(0, Math.min(Number(count) || 0, this.data.items.get(item).equip.magazine))]));
    // 旧い銃（コスト制）に付けていたアタッチメントを持ち物へ戻す（gunMigration.js）
    for (const id of saved.gunMigrationReturned ?? []) if (this.data.items.has(id) && this.inventory.add(id, 1) < 1) this.factory.cloud.add(id, 1);
    this.setCreative(Boolean(saved.creative), { silent: true });
    this.restoreTrees([...this.cutTrees], saved.world?.treeWood ?? {}); // Hub の敷地で消した木も含む
    this.restoreRemovedRocks(saved.world?.removedRocks);
    this.restoreGrass(saved.world?.pickedGrass);
    this.player.loadFrom(saved.player);
    this.farm.loadFrom(saved.farm ?? null);
    this.enemies.reset(); // 敵の位置はセーブに残さず、湧き直す
    this.codex.loadFrom(saved.codex ?? null, saved.story ?? null);
    this.howto?.loadFrom(saved.howto ?? null);
    this.moveToolsToHand(saved);
    if (typeof saved.cameraYaw === 'number') this.cameraRig.setView(saved.cameraYaw, saved.cameraPitch);
    else this.cameraRig.setDirection(saved.cameraDirection ?? 0);
    this.cameraRig.camera.target.set(this.player.position.x, 0, this.player.position.z);
    this.clearHubFloor();
    this.hud.renderTask();
  }

  /**
   * 2.28.0 より前のセーブ（#740）: 浮かせた斜めブロック・斜面は、坂の下に1段分の台が付いて2段を占めていた。
   * 坂だけの立方体に直したので、見た目と通れない所が変わらないよう、台のあった所にブロックを置く
   */
  restoreRampBases() {
    for (const building of [...this.factory.buildings.values()]) {
      const def = this.data.buildings.get(building.typeId);
      if (def?.kind !== 'foundation' || !def.ramp) continue;
      const tile = def.tile ?? 1;
      const y = building.y ?? 0;
      for (let dx = 0; dx < tile; dx += 1) {
        for (let dz = 0; dz < tile; dz += 1) {
          const x = building.x + dx;
          const z = building.z + dz;
          // 地面に置いた坂には台が無かった
          if (y > this.factory.terrainTop(x, z)) this.factory.place('foundation', x, z, 0, { y });
        }
      }
    }
  }

  /**
   * 2.36.0 より前のセーブ: 装備枠に入っていたピッケル・斧を持ち物（ホットバー）へ移す。装備枠の仕組みより前のセーブは両方を渡す。
   * 畑のあるセーブには、クワが無いと収穫できなくなるのでクワも渡す（仮）。持ち物に入らなければ Hub の保管へ
   */
  moveToolsToHand(saved) {
    if (saved.farm?.tilled) return;
    const tools = saved.gear ? ['pickaxe', 'axe'].filter((id) => saved.gear[id]) : ['pickaxe', 'axe'];
    if (this.farm.hasFields()) tools.push('hoe');
    let stored = false;
    for (const id of tools) {
      if (this.inventory.count(id) > 0 || this.inventory.add(id, 1) > 0) continue;
      this.factory.cloud.add(id, 1);
      stored = true;
    }
    // 空のスロットを選んでいたセーブは、そこへ道具が入っても手には持たない
    if (tools.includes(this.hotbar.selectedEntry?.item)) this.hotbar.holster();
    if (stored) this.hud.toast('持ち物がいっぱいのため、ピッケルなどの道具を クラウド倉庫に入れました', 'warn');
    else if (tools.some((id) => this.hotbar.slotOfItem(id) < 0)) this.hud.toast('ホットバーに空きがないため、ピッケルなどの道具は持ち物にあります。持ち物画面でホットバーの枠へ動かしてください', 'warn');
  }

  /* ------------------------------------------------------------ */
  /* シミュレーション（1Tick）                                       */
  /* ------------------------------------------------------------ */
  simulationTick() {
    this.vehicles.tick(this.tickSeconds, this.driving, this.driveControls);
    this.rail.tick(this.tickSeconds);
    const driven = this.driving ? this.vehicles.vehicles.get(this.driving) : null;
    if (driven) {
      // 運転中はキャラクターが車両と一緒に動く
      this.player.position.x = driven.x;
      this.player.position.z = driven.z;
    }
    const ridden = this.riding ? this.rail.trains.get(this.riding) : null;
    if (this.riding && !ridden) this.exitTrain(true);
    else if (ridden) {
      // 旅客列車に乗っている間は、キャラクターが客車と一緒に動く
      const pose = this.ridePose(ridden);
      this.player.position.x = pose.x;
      this.player.position.z = pose.z;
    }
    this.player.tick(this.tickSeconds, this.moveDirection, this.wantsDash);
    // 遠くの生産を間引いてまとめて計算する中心（仕様10.6）。2026-12-23 ユーザー指示で、スマホだけでなく全端末で使う
    this.factory.lodCenter = this.player.position;
    this.factory.tick();
    this.farm.tick();
    this.enemies.tick(this.tickSeconds);
    this.mining.tick();
    this.hub.tick();
    this.sonar.tick(this.loop.tickCount);
    this.combat.tick(this.loop.tickCount);
    // 作業台の画面（Hubの作業台タブ・装備製作台）を開いている間だけ、製作ボタンの長押しで手作りが進む
    this.handcraft.tick(this.panels.benchCraft === this.handcraft && (this.isNearHub() || this.isNearCraftTable()));
    this.equipCraft.tick(this.panels.benchCraft === this.equipCraft);
    this.gunCraft.tick(this.panels.benchCraft === this.gunCraft);
    this.saveSystem.tick();
    this.checkHubComplex();
    if (this.loop.tickCount % 30 === 0) this.syncGiantHub();
    this.updateRangeAmmo();
  }

  /** チュートリアルを終えたら（飛ばしたら）Hub の複合施設を建てる（2026-12-16、1回だけ） */
  checkHubComplex() {
    if (this.hubComplexBuilt || this.hubBuilding?.typeId !== 'hub' || (this.hub.growthStage ?? 0) < 3) return;
    this.hubComplexBuilt = true;
    const result = buildHubComplex(this);
    if (!result) return;
    this.hud.toast(result.skipped
      ? `Hub が壁で囲まれた複合施設になりました（ほかの物があった ${result.skipped} か所は建てていません）`
      : 'Hub が壁で囲まれた複合施設になりました。司令部・掲示板・ショップ・クラフトテーブル・射撃演習所があります', 'good');
  }

  /** 巨大Hub（#760）: 課題の進みに合わせて施設を増やし、増えたら知らせる */
  syncGiantHub() {
    const { giantHub } = this.factory;
    if (!giantHub.core) return;
    const names = giantHub.sync();
    const bed = giantHub.parts.get('bed');
    if (bed && !this.factory.buildings.has(this.respawnBedId)) this.respawnBedId = bed.id;
    if (!names.length) return;
    this.hud.toast(`Hubに${names.join('・')}ができました`, 'good');
    // 中に立っていたら外へ出す
    const spot = this.freeSpotNear(this.player.position);
    if (spot) Object.assign(this.player.position, spot);
  }

  /** 巨大Hubを建てた敷地（今の Hub と、撤去した跡地）の木と岩を、設備を置く前に消す。切った木の記録が無いセーブでも生えないように */
  clearHubSites(saved) {
    const { giantHub } = this.factory;
    const { width, depth } = GIANT_HUB_SIZE;
    giantHub.sites.clear();
    for (const site of [...(saved.world?.hubSites ?? []), ...saved.factory.buildings.filter((building) => building.typeId === GIANT_HUB_ID)]) {
      giantHub.addSite(site);
      clearSite(this, site.x, site.z, width, depth, { wood: false });
    }
  }

  /** 前のセーブで Hub の床にあった、今は置けない設備を片付ける（仕様 #831） */
  clearHubFloor() {
    this.syncGiantHub();
    const { count, chest, fluids } = this.factory.giantHub.clearFloor();
    if (!count) return;
    const lost = this.panels.lossText(fluids);
    this.hud.toast(`Hubの床に置けなくなった設備${count}台を片付けました。${chest ? '素材と中身は、Hubの出入口の前のチェストに入っています' : ''}${lost ? `（${lost}は消えました）` : ''}`, 'warn');
  }

  /** 体が設備に埋まっているとき、いちばん近い空いたマスの真ん中。埋まっていなければ null */
  freeSpotNear({ x, y = 0, z }) {
    const { factory } = this;
    const blocked = (cx, cz) => factory.walkBlocked(cx, cz, y, 0.4, 1.6);
    const cx = Math.floor(x);
    const cz = Math.floor(z);
    if (!blocked(cx, cz)) return null;
    for (let r = 1; r <= 12; r += 1) {
      const ring = [];
      for (let dx = -r; dx <= r; dx += 1) for (let dz = -r; dz <= r; dz += 1) if (Math.max(Math.abs(dx), Math.abs(dz)) === r && !blocked(cx + dx, cz + dz)) ring.push({ x: cx + dx + 0.5, z: cz + dz + 0.5 });
      if (ring.length) return ring.sort((a, b) => Math.hypot(a.x - x, a.z - z) - Math.hypot(b.x - x, b.z - z))[0];
    }
    return null;
  }

  /** プレイヤーがクラフトテーブル（2026-12-16）の近くにいるか */
  isNearCraftTable() {
    const position = this.player.position;
    const reach = (this.data.config.player.interactRange ?? 3) + 1;
    for (const building of this.factory.buildings.values()) {
      const def = this.data.buildings.get(building.typeId);
      if (def?.kind !== 'craft_table') continue;
      const size = rotatedSize(def.size, building.rotation);
      const dx = Math.max(building.x - position.x, 0, position.x - (building.x + size.width));
      const dz = Math.max(building.z - position.z, 0, position.z - (building.z + size.depth));
      if (Math.hypot(dx, dz) <= reach) return true;
    }
    return false;
  }

  /** プレイヤーがHub（作業台）の近くにいるか */
  isNearHub() {
    const hubBuilding = this.hubBuilding;
    if (!hubBuilding) return false;
    const def = this.hubDef;
    const position = this.player.position;
    const dx = Math.max(hubBuilding.x - position.x, 0, position.x - (hubBuilding.x + def.size.width));
    const dz = Math.max(hubBuilding.z - position.z, 0, position.z - (hubBuilding.z + def.size.depth));
    return Math.hypot(dx, dz) <= this.data.config.player.interactRange * 1.5;
  }

  /** Hub の発電所はバイオマス発電機と同じ（木材のみ）。古いセーブに残った石炭などは Hub の保管へ戻す */
  returnUnusableHubFuel() {
    const hub = this.hubBuilding;
    const fuel = hub?.fuel;
    if (!fuel?.amount) return;
    const def = this.hubDef;
    if ((def.fuels ?? []).some((entry) => entry.item === fuel.item)) return;
    const toCloud = this.factory.cloud.add(fuel.item, fuel.amount);
    const rest = fuel.amount - toCloud;
    if (rest > 0) this.inventory.add(fuel.item, rest);
    hub.fuel = null;
  }

  /** セーブしてタイトル画面へ戻る（ページを開き直す。?title=0・?seed= は外す） */
  async returnToTitle() {
    try {
      this.saveSystem.saveToBrowser();
      await Promise.race([this.saveSystem.lastWrite?.done, new Promise((resolve) => setTimeout(resolve, 4000))]);
    } catch (error) {
      console.warn('[title] セーブに失敗しました', error);
    }
    const url = new URL(window.location.href);
    url.searchParams.delete('title');
    url.searchParams.delete('seed');
    try {
      window.sessionStorage.removeItem('factory-proto-pending-world');
    } catch {}
    window.location.replace(url.toString());
  }

  /** プレイヤーから Hub の中心までの距離（Hub が無ければ Infinity） */
  /** 弓の引き絞り（0〜1）。押していた時間 / chargeSeconds */
  chargeOf(equip, startedAt) {
    return Math.max(0, Math.min(1, (performance.now() - (startedAt ?? performance.now())) / 1000 / (equip.chargeSeconds ?? 1)));
  }

  /** 弓の飛ぶ距離: 引き絞るほど minRange から range まで伸びる */
  bowRange(equip, charge) {
    const min = equip.minRange ?? equip.range * 0.3;
    return min + (equip.range - min) * charge;
  }

  /**
   * 構える（2026-12-09: 一人称視点。銃・弓）。B キー・スマホのボタンは押すたびに切り替え。
   * 右クリック・パッドの LT は押している間だけ（firstPersonAim.js）
   */
  toggleAim() {
    this.fpAim?.toggle();
  }

  /** 構えている（一人称）か */
  get aiming() {
    return Boolean(this.fpAim?.active);
  }

  /** 構えている間の引き金（左クリック・パッドの RT・スマホの攻撃ボタン）。撃つ向きは画面の中央 */
  fpTriggerDown(touch = false) {
    const entry = this.hotbar.selectedEntry;
    const equip = entry ? this.hotbar.equipOf(entry) : null;
    if (!equip || !this.fpAim?.firing || !this.canUseButtons()) return;
    if (!this.hotbar.isAvailable(entry)) {
      this.hud.toast(`${this.hotbar.nameOf(entry)}を持っていません`, 'warn');
      return;
    }
    // 弓は押している間引き絞って離すと射る。連射の銃は押している間撃ち続ける。ほかの銃は、PC・コントローラーは押した瞬間、
    // スマホは三人称と同じで、押したまま指をずらして狙い、離したときに撃つ（2026-12-25 ユーザー「一人称視点でも実装」）
    this.action = { pointerId: 'fp', point: null, equip, isTouch: false, startedAt: performance.now() };
    if ((equip.type === 'single' || equip.type === 'shotgun') && !firesWhileHeld(equip)) {
      if (touch) {
        this.action.onRelease = entry.item;
        return;
      }
      this.attack(equip, null);
      this.action.fired = true;
    }
  }

  fpTriggerUp() {
    const action = this.action;
    if (!action || action.pointerId !== 'fp') return;
    this.action = null;
    if (action.equip.type === 'bow' && this.fpAim?.firing) { // 構えていない一人称視点でも離すと射る（2.17.3）
      this.bowCharge = this.chargeOf(action.equip, action.startedAt);
      this.attack(action.equip, null);
    }
    // 押している間に画面を開いた・武器を替えたときは撃たない
    if (action.onRelease && this.fpAim?.firing && this.canUseButtons() && this.hotbar.selectedEntry?.item === action.onRelease) this.attack(this.hotbar.equipOf(this.hotbar.selectedEntry), null);
  }

  distanceToHub() {
    const pad = this.launchPad;
    return pad ? Math.hypot(this.player.position.x - pad.x, this.player.position.z - pad.z) : Infinity;
  }

  /** 建っている Hub（巨大Hub なら本体）。無ければ null */
  get hubBuilding() {
    const { giantHub } = this.factory;
    if (giantHub.core) return giantHub.core;
    for (const building of this.factory.buildings.values()) if (building.typeId === 'hub') return building;
    return null;
  }

  /** このワールドで建てる Hub の設備ID。巨大Hub（#760）は新しいワールドと、建て替えたワールドで建つ */
  get hubTypeId() {
    return this.hub?.giant ? GIANT_HUB_ID : 'hub';
  }

  /** 建っている Hub（無ければこれから建てる Hub）の設備データ */
  get hubDef() {
    return this.data.buildings.get(this.hubBuilding?.typeId ?? this.hubTypeId);
  }

  /** Hub の敷地の真ん中。無ければ null */
  get hubCenter() {
    const hub = this.hubBuilding;
    return hub ? footprintCenter(hub.x, hub.z, this.hubDef.size, hub.rotation ?? 0) : null;
  }

  /** 打ち上げロケットのある所の真ん中（小さい Hub では本体の真ん中）。無ければ null */
  get launchPad() {
    const hub = this.hubBuilding;
    if (!hub) return null;
    const rect = interactionRect(this.hubDef, hub);
    return { x: rect.x + rect.width / 2, z: rect.z + rect.depth / 2 };
  }

  /** 軌道エレベーターの真ん中。建っていなければ null */
  get elevatorCenter() {
    for (const building of this.factory.buildings.values()) {
      if (building.typeId === 'space_elevator') return footprintCenter(building.x, building.z, this.data.buildings.get('space_elevator').size, building.rotation ?? 0);
    }
    return null;
  }

  distanceToElevator() {
    const center = this.elevatorCenter;
    return center ? Math.hypot(this.player.position.x - center.x, this.player.position.z - center.z) : Infinity;
  }

  /** Hub の正面（倒れたあとに戻る所の x） */
  get hubEntrance() {
    const hub = this.hubBuilding;
    return { x: hub.x + (hub.typeId === GIANT_HUB_ID ? 7 : this.hubDef.size.width / 2), z: hub.z - 2 };
  }

  /** Hub の発電機: 小さい Hub は本体、巨大Hub は中のバイオマス発電機（まだ無ければ null） */
  get hubGenerator() {
    const { giantHub } = this.factory;
    return giantHub.core ? giantHub.parts.get('burner') ?? null : this.hubBuilding;
  }

  /* ---------------- 射撃場（#760: 中では弾が減らず、外へ持ち出せない） ---------------- */
  /** 射撃場に入ったときの弾倉を覚えておき、出たら戻す */
  updateRangeAmmo() {
    const { x, z } = this.player.position;
    const inside = this.factory.giantHub.inRange(x, z);
    if (inside === Boolean(this.rangeAmmo)) return;
    if (inside) this.rangeAmmo = { magazines: new Map(this.ammo), arrows: false };
    else {
      // 射撃場の中で初めて持った銃は、入る前の弾数が無いので空に戻る
      this.ammo = this.rangeAmmo.magazines;
      this.rangeAmmo = null;
      this.stopReload();
      this.burst = null;
    }
    this.hud.renderHotbar();
  }

  /** 弾薬補給: 手に持っている銃を満タンにする（射撃場の中だけの弾） */
  refillRangeAmmo() {
    this.updateRangeAmmo();
    const entry = this.hotbar.selectedEntry;
    const equip = entry && this.hotbar.isAvailable(entry) ? this.hotbar.equipOf(entry) : null;
    if (!this.rangeAmmo || (!equip?.magazine && equip?.type !== 'bow')) {
      this.hud.toast('銃か弓を手に持ってから使ってください', 'warn');
      return;
    }
    if (equip.type === 'bow') this.rangeAmmo.arrows = true;
    else {
      this.stopReload();
      this.ammo.set(entry.item, equip.magazine);
      this.gunAudio?.cue?.(equip, 'magIn');
    }
    this.hud.toast(`${this.hotbar.nameOf(entry)}に${equip.type === 'bow' ? '矢' : '弾'}を補給しました（射撃場の中だけ）`, 'good');
    this.hud.renderHotbar();
  }

  /** 撃った銃の弾倉を1発減らす。射撃場の中では減らさない */
  spendRound(item, equip) {
    if (!this.rangeAmmo) this.ammo.set(item, this.ammoLeft(item, equip) - 1);
    this.hud.renderHotbar();
  }

  /** 弾（矢）を持っているか。射撃場の中では減らないので、弓は弾薬補給を使えば撃てる */
  hasSpareAmmo(equip) {
    return !equip.ammo || this.creative || this.inventory.count(equip.ammo) > 0 || Boolean(this.rangeAmmo?.arrows && equip.type === 'bow');
  }

  /* ---------------- 脱出ポッド（2026-12-17） ---------------- */
  get escapePod() {
    for (const building of this.factory.buildings.values()) if (building.typeId === 'escape_pod') return building;
    return null;
  }

  /** 脱出ポッドを置く所（Hub を建てる予定の平らな広場の真ん中、ハッチは正面＝spawn の方） */
  escapePodSpot() {
    const hub = this.layout.hub;
    const hubDef = this.data.buildings.get('hub');
    const podDef = this.data.buildings.get('escape_pod');
    return {
      x: hub.x + Math.floor((hubDef.size.width - podDef.size.width) / 2),
      z: hub.z + Math.floor((hubDef.size.depth - podDef.size.depth) / 2),
      rotation: 0,
    };
  }

  /**
   * チュートリアルなし（仕様 #768）: 脱出ポッドが降りるはずだった所に、施設のそろった Hub を建てておき、
   * 着陸シーンも脱出ポッドも Logi の最初の会話も無しで、南の出入口の前から始める。
   * 建てられなければ false（着陸シーンから始まり、自分で Hub を建てる）
   */
  startWithHub() {
    const { hub } = this.layout;
    const { size } = this.data.buildings.get(this.hubTypeId);
    const small = this.data.buildings.get('hub').size;
    const x = hub.x - Math.floor((size.width - small.width) / 2);
    const z = hub.z - Math.floor((size.depth - small.depth) / 2);
    if (!this.factory.place(this.hubTypeId, x, z, 0, null, { free: true }).ok) return false;
    this.syncGiantHub(); // HQ のベッドを復活地点にする
    this.inventory.remove('wood', this.inventory.count('wood')); // Hub の場所の木をどけた分。最初の持ち物に木材は入れない
    // 南の出入口（x 4〜9）の真ん中の前に、Hub を向いて立つ
    const front = { x: x + 7, z: z - 2.5 };
    front.y = this.factory.surfaceHeight(front.x, front.z);
    Object.assign(front, this.freeSpotNear(front));
    this.player.loadFrom({ x: front.x, y: this.factory.surfaceHeight(front.x, front.z), z: front.z, facingAngle: Math.PI });
    this.cameraRig.camera.target.set(this.player.position.x, 0, this.player.position.z);
    this.story.introDone = true;
    this.story.prime();
    return true;
  }

  /** Hub を建てるまで出られない円（脱出ポッドの真ん中から START_AREA_RADIUS 以内）。一度でも Hub を建てたら・クリエイティブでは null */
  get startArea() {
    if (this.hubEverBuilt || this.creative || this.benchmarkMode) return null;
    const pod = this.escapePodSpot();
    const { size } = this.data.buildings.get('escape_pod');
    return { x: pod.x + size.width / 2, z: pod.z + size.depth / 2, radius: START_AREA_RADIUS };
  }

  /** 2.52.0 より前のセーブには Hub を建てたことがあるかの記録が無いので、進み具合から決める（途中の人を閉じ込めないよう、迷うときは建てたことにする） */
  guessHubEverBuilt(saved) {
    if ([...this.factory.buildings.values()].some((building) => building.typeId !== 'escape_pod')) return true;
    if (saved.hub?.history?.length && !saved.hub.tutorialSkipped) return true;
    const spot = this.escapePodSpot();
    return Math.hypot(saved.player.x - spot.x, saved.player.z - spot.z) > START_AREA_RADIUS;
  }

  /**
   * Hub も脱出ポッドも Hubの部品一式も無ければ、脱出ポッドを置く（置けなければ部品一式を持ち物へ）。
   * Hub を建てる手段が無くならないようにする
   */
  ensureHubSource() {
    if (this.hubBuilding || this.escapePod || this.factory.materials.count('hub_parts') > 0) return this.escapePod;
    const spot = this.escapePodSpot();
    const placed = this.factory.place('escape_pod', spot.x, spot.z, spot.rotation, null, { free: true, y: this.factory.groundLevel(spot.x, spot.z) }); // 生成6から、降りる所の高さは0とは限らない
    if (placed?.ok === false || !this.escapePod) this.inventory.add('hub_parts', 1);
    return this.escapePod;
  }

  /**
   * 脱出ポッドを壊す（2026-12-17 ユーザー「1発で破壊できるが消えるエフェクトをゆっくり入れる感じ」）。
   * 1回振ると壊れて Hubの部品一式が出てきて、ポッドはその場で光の粒になりながらゆっくり消える。
   * そのあと Hub を建てる手順は tutorialGuide.js が案内する
   */
  hitEscapePod(building) {
    const def = this.data.buildings.get(building.typeId);
    const center = footprintCenter(building.x, building.z, def.size, building.rotation);
    const player = this.player;
    player.facingAngle = Math.atan2(-(center.x - player.position.x), -(center.z - player.position.z));
    this.playerModel.setTool('pickaxe');
    this.playerModel.swing(true);
    this.fpAim?.playTool('mine', { strong: true });
    clearTimeout(this.podToolTimer);
    this.podSwinging = true;
    this.podToolTimer = setTimeout(() => {
      this.podSwinging = false;
      if (!this.mining.active) this.playerModel.setTool(null);
    }, 700);
    // 撤去と同じく建設コスト（Hubの部品一式）が持ち物に戻る。クリエイティブでも部品は出す
    const had = this.inventory.count('hub_parts');
    const rotation = building.rotation;
    const y = building.y ?? 0;
    if (!this.factory.remove(building.id, { force: true })) return;
    if (this.inventory.count('hub_parts') <= had) this.inventory.add('hub_parts', 1);
    // 同じ形のポッドをその場に出して、ゆっくり消す
    const ghost = buildEscapePodModel(this.renderer.scene, { opened: true, name: 'pod_fade' });
    ghost.root.position.set(center.x, y, center.z);
    ghost.root.rotation.y = (rotation * Math.PI) / 2;
    this.renderer.effects.fadeAway(ghost.root, 2.8, { width: def.size.width * 0.8, depth: def.size.depth * 0.8 });
    const at = { x: center.x, z: center.z };
    this.audio?.play('hit', { at, range: 24 });
    this.audio?.play('powerDown', { at, range: 30 });
    this.cameraRig.shake(1.2);
    this.overlay?.showPickup?.('hub_parts', 1);
    this.hud.renderTask();
    this.targeting?.refresh?.();
  }

  /** 納品の演出（#710）: 品物が主人公の手元から Hub の倉庫（ロケットの横のコンテナ）へ、順に弧を描いて入る */
  showDelivery(moved) {
    const hub = this.hubBuilding;
    if (!hub) return;
    const center = this.launchPad;
    const at = hub.typeId === GIANT_HUB_ID ? GIANT_HUB_DEPOT : HUB_DEPOT;
    const depot = rotateVector(at.x, at.z, hub.rotation);
    const target = { x: center.x + depot.x, y: (hub.y ?? 0) + HUB_DEPOT.y, z: center.z + depot.z };
    const { position } = this.player;
    const from = { x: position.x, y: position.y + 1.1, z: position.z };
    const items = moved.flatMap(({ item, amount }) => Array(Math.min(8, amount)).fill(item));
    items.forEach((item, index) => this.renderer.effects.deliverFly(item, from, target, {
      delay: 0.15 + index * 0.09,
      buildModel: (id) => buildItemModel(this.renderer.scene, this.data, id),
      onArrive: () => this.audio?.play('pickup', { at: target, range: 24 }),
    }));
  }

  /* ------------------------------------------------------------ */
  /* 操作                                                           */
  /* ------------------------------------------------------------ */
  toggleBuildMode() {
    if (this.mining.active) return;
    this.panels.close();
    if (this.buildMode.active) this.buildMode.exit();
    else this.buildMode.enter();
  }

  /** 近くの操作対象を探す（設備・Hub・鉱床）。一番近いもの */
  findInteractionTarget() {
    return this.findInteractionCandidates()[0] ?? null;
  }

  /**
   * 届く範囲の操作対象をすべて、近い順に（ターゲットの切り替え用。2026-12-03）。
   * wanted = 調べる分類。省くとターゲットに選べる施設（道具が効く物は toolGroups を渡す。targeting.js）
   */
  findInteractionCandidates(wanted = selectableGroups(this)) {
    if (!wanted.length) return [];
    const position = this.player.position;
    const range = this.data.config.player.interactRange;
    const miningRange = this.data.config.manualMining.range;
    const list = [];
    // 頼まれた分類だけを調べる。ほかの分類は距離も測らない（handTools.js。2026-12-23）
    const groups = new Set(wanted);
    const consider = (candidate) => {
      if (candidate.distance <= candidate.range && groups.has(targetGroup(candidate)) && this.caveExplorer.canReach(candidate)) list.push(candidate);
    };

    // 動かない物（建物・木・鉱床）は、周りの区画に登録されている分だけ見る（targetIndex.js）。
    // 鉱床の距離は中心から 0.6 引いて測るので、その分だけ広く取る
    const nearby = this.factory.targetIndex.near(position.x, position.z, Math.max(range, miningRange + 0.6));
    for (const { kind, ref: building } of nearby) {
      if (kind !== 'building' || !(groups.has('facility') || groups.has('door'))) continue;
      const def = this.data.buildings.get(building.typeId);
      const rect = interactionRect(def, building);
      // 占有範囲（エリア一体の設備は端末）の長方形までの距離
      const dx = Math.max(rect.x - position.x, 0, position.x - (rect.x + rect.width));
      const dz = Math.max(rect.z - position.z, 0, position.z - (rect.z + rect.depth));
      const center = def.kind === 'wall' ? (({ cx, cz }) => ({ x: cx, z: cz }))(wallBox(def, building)) : { x: rect.x + rect.width / 2, z: rect.z + rect.depth / 2 };
      const farmAction = this.farmBuildingAction(building, def);
      if (farmAction) {
        consider({
          key: `b:${building.id}`,
          kind: 'farmAction',
          building,
          rect,
          ...farmAction,
          distance: Math.hypot(dx, dz),
          range: range * 0.7,
          markerPosition: { x: center.x, y: (building.y ?? 0) + (def.size.height ?? 1) + 0.9, z: center.z },
        });
        continue;
      }
      if (def.kind === 'escape_pod') {
        consider({
          key: `b:${building.id}`,
          kind: 'escapePod',
          building,
          rect,
          def,
          distance: Math.hypot(dx, dz),
          range,
          label: '脱出ポッドを壊す（Hubの部品を取り出す）',
          markerPosition: { x: center.x, y: (building.y ?? 0) + def.size.height + 0.6, z: center.z },
        });
        continue;
      }
      consider({
        key: `b:${building.id}`,
        kind: def.kind === 'hub' ? 'hub' : 'building',
        building,
        rect,
        def,
        distance: Math.hypot(dx, dz),
        range: def.kind === 'hub' ? range : range * 0.7,
        label: def.kind === 'space_elevator' ? '軌道エレベーターの情報端末を開く' : def.kind === 'hub' ? (def.core ? 'ロケット発射台を開く（納品・打ち上げ）' : 'Hubを開く（納品・クラフトテーブル）') : def.rangeSupply ? '弾薬補給を使う' : `${def.name}を開く`,
        markerPosition: { x: center.x, y: (building.y ?? 0) + (def.terminalHeight ?? def.size.height ?? 1) + 0.9, z: center.z },
      });
    }

    // ベルトは一区間で1つ。いちばん近いベルトの上に ↓ を出す（2026-12-25 ユーザー決定）
    const runs = new Set();
    for (const { belt, distance, cell } of groups.has('facility') ? this.factory.targetIndex.beltsNear(position.x, position.z, range * 0.7) : []) {
      const run = this.factory.conveyor.runOf(belt);
      if (runs.has(run)) continue;
      runs.add(run);
      consider({
        key: runKey(run),
        kind: 'building',
        building: belt,
        run,
        rect: { ...cell, width: 1, depth: 1 },
        def: this.data.buildings.get(belt.typeId),
        distance,
        range: range * 0.7,
        label: 'ベルトの一区間を開く',
        markerPosition: { x: cell.x + 0.5, y: (belt.y ?? 0) + 1.5, z: cell.z + 0.5 },
      });
    }

    // 列車: 止まっているときだけ乗れる（客車）・運転できる（機関車）（2026-12-03）
    for (const train of groups.has('facility') ? this.rail.trains.values() : []) {
      if (this.riding || this.driving || (train.speed ?? 0) > 0.3) continue;
      const loco = this.rail.carPose(train, this.rail.cabSlot(train));
      consider({
        key: `td:${train.id}`,
        kind: 'trainDrive',
        train,
        distance: Math.max(0, Math.hypot(loco.x - position.x, loco.z - position.z) - 1),
        range,
        label: `${train.name}を運転する`,
        markerPosition: { x: loco.x, y: (loco.y ?? 0) + 2.4, z: loco.z },
      });
      if (!this.canBoardTrain(train, Infinity)) continue;
      const near = this.trainDistance(train, position);
      consider({
        key: `t:${train.id}`,
        kind: 'train',
        train,
        distance: near.distance,
        range,
        label: `${train.name}に乗る`,
        markerPosition: { x: near.pose.x, y: (near.pose.y ?? 0) + 2.2, z: near.pose.z },
      });
    }

    for (const vehicle of groups.has('facility') ? this.vehicles.vehicles.values() : []) {
      consider({
        key: `v:${vehicle.id}`,
        kind: 'vehicle',
        vehicle,
        distance: Math.max(0, Math.hypot(vehicle.x - position.x, vehicle.z - position.z) - 1.2),
        range,
        label: `${vehicle.name}を運転する`,
        markerPosition: { x: vehicle.x, y: 2.4, z: vehicle.z },
      });
    }

    // 鎌の届く草（鎌は周りの草をまとめて刈る）
    if (groups.has('grass')) for (const grass of grassInRange(this, heldEquip(this))) consider(this.grassTarget(grass));

    // 近くの木（木材は手作業でだけ取れる）
    for (const { kind, ref: tree } of nearby) {
      if (kind !== 'tree' || !groups.has('tree')) continue;
      consider({
        key: `n:${tree.id}`,
        kind: 'node',
        node: tree,
        distance: Math.hypot(tree.x + 0.5 - position.x, tree.z + 0.5 - position.z) - 0.5,
        range: miningRange,
        label: `木材を採取（残り${tree.wood}）`,
        markerPosition: { x: tree.x + 0.5, y: (tree.y ?? 0) + 2.6, z: tree.z + 0.5 },
      });
    }

    // 手で掘れる鉱床（採掘機の下・地下水源・原油源は区画に登録されていない）
    for (const { kind, ref: node } of nearby) {
      if (kind !== 'node' || !groups.has('ore')) continue;
      consider({
        key: `n:${node.id}`,
        kind: 'node',
        node,
        distance: Math.hypot(node.x + 1 - position.x, node.z + 1 - position.z) - 0.6,
        range: miningRange,
        label: `${this.data.itemName(node.resource)}（${PURITY_NAMES[node.purity]}）を採掘`,
        markerPosition: { x: node.x + 1, y: (node.y ?? 0) + 1.4, z: node.z + 1 },
      });
    }
    this.farmCandidates(position, consider, groups);
    for (const candidate of list) candidate.rank = targetRank(candidate);
    return list.sort((a, b) => a.rank - b.rank || a.distance - b.distance);
  }

  /** 草を調べる対象の形にする */
  grassTarget(grass) {
    const position = this.player.position;
    return {
      key: `g:${grass.id}`,
      kind: 'grass',
      grass,
      distance: Math.hypot(grass.x + 0.5 - position.x, grass.z + 0.5 - position.z) - 0.5,
      range: heldEquip(this)?.radius ?? 0,
      label: '周りの草を刈る',
      markerPosition: { x: grass.x + 0.5, y: (grass.y ?? 0) + 1.3, z: grass.z + 0.5 },
    };
  }

  /** 柵の扉・ベッドはその場で使う。変圧器・中継器は画面を開いて設定する（#690） */
  farmBuildingAction(building, def) {
    if (def.kind === 'fence' && def.gate) return { action: 'gate', label: building.open ? '柵の扉を閉める' : '柵の扉を開ける' };
    if (def.kind === 'wall' && def.gate) return { action: 'gate', label: building.open ? '扉を閉める' : '扉を開ける' };
    if (def.kind === 'transformer') return { action: 'open', label: `変圧器を開く（今: ${TRANSFORMER_MODES[building.mode ?? 'on'].name}）` };
    if (def.kind === 'repeater') return { action: 'open', label: `中継器を開く（今: 遅れ${repeaterDelayText(building.delay)}）` };
    // ベッド（2026-12-16）: 使うと復活地点になり、夜なら朝まで眠る
    if (def.kind === 'bed') return { action: 'bed', label: this.dayClock?.isNight ? 'ベッドで眠る（朝まで・復活地点にする）' : 'ベッドを復活地点にする' };
    return null;
  }

  /** 位置から設備の端までの距離（上から見て） */
  distanceTo(building, position) {
    const { width, depth } = this.data.buildings.get(building.typeId).size;
    const dx = Math.max(building.x - position.x, 0, position.x - (building.x + width));
    const dz = Math.max(building.z - position.z, 0, position.z - (building.z + depth));
    return Math.hypot(dx, dz);
  }

  /** 手の届く所に満タンの水源があるか */
  fullTroughNearby() {
    return this.farm.waterSources().some((building) => building.fluidStore.amount >= this.data.buildings.get(building.typeId).fluidCapacity && this.distanceTo(building, this.player.position) <= this.farmReach);
  }

  /** クワが効く畑（耕す・刈る・肥料）と、手に持った餌を食べる家畜（2026-12-05、2026-12-23） */
  farmCandidates(position, consider, groups) {
    const farm = this.farm;
    if (!farm || this.driving || this.riding) return;
    const reach = this.farmReach;
    if (groups.has('farm')) {
      const px = Math.floor(position.x);
      const pz = Math.floor(position.z);
      const seen = new Set();
      for (let x = px - 2; x <= px + 2; x += 1) {
        for (let z = pz - 2; z <= pz + 2; z += 1) {
          const key = farm.plotKey(x, z);
          if (!key || seen.has(key)) continue;
          seen.add(key);
          const target = this.plotTarget(x, z, position, reach);
          if (target) consider(target);
        }
      }
    }
    if (groups.has('lake')) {
      const cell = this.nearestLakeCell(position, reach);
      if (cell) consider({ key: 'lake', kind: 'farmAction', action: 'scoop', x: cell.x, z: cell.z, distance: cell.distance, range: reach, label: '水をくむ', markerPosition: { x: cell.x + 0.5, y: 0.6, z: cell.z + 0.5 } });
    }
    for (const building of groups.has('trough') ? farm.waterSources() : []) {
      const def = this.data.buildings.get(building.typeId);
      if (building.fluidStore.amount >= def.fluidCapacity) continue;
      const { width, depth } = def.size;
      consider({ key: `b:${building.id}`, kind: 'farmAction', action: 'pour', building, distance: this.distanceTo(building, position), range: reach, label: '水源に水を入れる', markerPosition: { x: building.x + width / 2, y: (building.y ?? 0) + 1.2, z: building.z + depth / 2 } });
    }
    for (const animal of groups.has('animal') ? farm.animals.list.values() : []) {
      const distance = Math.max(0, Math.hypot(animal.x - position.x, animal.z - position.z) - 0.5);
      if (distance > reach) continue;
      const def = ANIMALS[animal.type];
      const food = this.hotbar.selectedEntry?.item;
      if (!farm.animals.canFeed(animal, food)) continue;
      consider({ key: `a:${animal.id}`, kind: 'farmAction', action: 'feed', animal, item: food, distance, range: reach, label: `${def.name}に${this.data.itemName(food)}をあげる`, markerPosition: { x: animal.x, y: (animal.y ?? 0) + 1.6 * def.size, z: animal.z } });
    }
  }

  /** 手が届くいちばん近い水面（池・川・海）のマス。無ければ null */
  nearestLakeCell(position, reach) {
    const { terrain } = this.factory;
    if (!terrain?.isLake || this.caveExplorer.cave) return null;
    const r = Math.ceil(reach);
    let best = null;
    for (let x = Math.floor(position.x) - r; x <= Math.floor(position.x) + r; x += 1) {
      for (let z = Math.floor(position.z) - r; z <= Math.floor(position.z) + r; z += 1) {
        const dx = Math.max(x - position.x, 0, position.x - (x + 1));
        const dz = Math.max(z - position.z, 0, position.z - (z + 1));
        const distance = Math.hypot(dx, dz);
        if (distance > reach || (best && distance >= best.distance) || !terrain.isLake(x, z)) continue;
        best = { x, z, distance };
      }
    }
    return best;
  }

  /** 手に持った容器を1個、別の容器に替える（空き容器 → 水パック、水パック → 空き容器）。入りきらなければ false */
  swapContainer(from, to) {
    if (this.creative) return true;
    this.hotbar.consume(from, 1);
    if (this.inventory.add(to, 1) > 0) return true;
    this.inventory.add(from, 1);
    this.hud.toast(`持ち物がいっぱいで、${this.data.itemName(to)}を持てません`, 'warn');
    return false;
  }

  /** 画面の点の先の、畑のマスか家畜の候補のキー（どちらも今の道具・餌が効くときだけ） */
  farmKeyAt(point) {
    const groups = toolGroups(this);
    const forFarm = groups.includes('farm');
    if (!forFarm && !groups.includes('animal')) return null;
    const spot = this.floorPointFrom(point);
    if (!spot) return null;
    if (forFarm) return this.farm?.plotKey(Math.floor(spot.x), Math.floor(spot.z)) ?? null;
    for (const animal of this.farm?.animals.list.values() ?? []) {
      if (Math.hypot(animal.x - spot.x, animal.z - spot.z) < 0.9) return `a:${animal.id}`;
    }
    return null;
  }

  /** 畑に手が届く距離 */
  get farmReach() {
    return this.data.config.player.interactRange * 0.8;
  }

  /**
   * (x, z) を含む畑の1マス（2×2）でクワが今できること。育ちきった作物 → 収穫、耕していない所 → 耕す、
   * 育ち途中で肥料を持っている → 肥料。どれも無ければ null
   */
  plotTarget(x, z, position, reach) {
    const farm = this.farm;
    const cells = farm.plotCells(x, z);
    const cropAt = (cell) => farm.crops.get(`${cell.x},${cell.z}`);
    const make = (action, cell, label) => {
      const xs = cells.map((c) => c.x);
      const zs = cells.map((c) => c.z);
      const [x0, x1, z0, z1] = [Math.min(...xs), Math.max(...xs) + 1, Math.min(...zs), Math.max(...zs) + 1];
      const dx = Math.max(x0 - position.x, 0, position.x - x1);
      const dz = Math.max(z0 - position.z, 0, position.z - z1);
      return {
        key: farm.plotKey(x, z),
        kind: 'farmAction',
        action,
        x: cell.x,
        z: cell.z,
        distance: Math.hypot(dx, dz),
        range: reach,
        label,
        markerPosition: { x: (x0 + x1) / 2, y: (farm.floorAt(x, z)?.y ?? 0) + 1.2, z: (z0 + z1) / 2 },
      };
    };
    const mature = cells.find((cell) => cropAt(cell) && farm.isMature(cropAt(cell)));
    if (mature) return make('harvest', mature, `${CROPS[cropAt(mature).crop].name}を収穫`);
    const raw = cells.find((cell) => farm.canTill(cell.x, cell.z));
    if (raw) return make('till', raw, '畑を耕す');
    const growing = cells.find(cropAt);
    // 肥料は、持ち物にある物のうちまだ効くもの（2026-12-23 肥料2種）
    const item = growing && Object.keys(FERTILIZERS).find((id) => this.inventory.count(id) > 0 && farm.fertilizable(growing.x, growing.z, id).length > 0);
    if (item) return { ...make('fertilize', growing, `${CROPS[cropAt(growing).crop].name}に${this.data.itemName(item)}をまく`), item };
    return null;
  }

  /**
   * 種を蒔く畑のマス。畑はクワでしか選べない（2026-12-23）ので、↓ ではなく
   * マウスで押した所（point）か、足元・目の前の畑に蒔く。耕した空きが無ければ null
   */
  seedSpot(point = null) {
    const farm = this.farm;
    const position = this.player.position;
    const inReach = (x, z) => Math.hypot(x + 0.5 - position.x, z + 0.5 - position.z) - 0.5 <= this.farmReach;
    const aim = point ? this.floorPointFrom(point) : null;
    if (aim) {
      const cell = { x: Math.floor(aim.x), z: Math.floor(aim.z) };
      if (inReach(cell.x, cell.z) && farm.canPlant(cell.x, cell.z)) return cell;
      if (farm.plotKey(cell.x, cell.z)) return null; // 押した畑には蒔けない（遠い・耕していない・植わっている）
    }
    // 向いている方へ1マス先に近い所から
    const angle = this.player.facingAngle;
    const ahead = { x: position.x - Math.sin(angle), z: position.z - Math.cos(angle) };
    let best = null;
    for (let x = Math.floor(position.x) - 2; x <= Math.floor(position.x) + 2; x += 1) {
      for (let z = Math.floor(position.z) - 2; z <= Math.floor(position.z) + 2; z += 1) {
        const distance = Math.hypot(x + 0.5 - ahead.x, z + 0.5 - ahead.z);
        if ((best && distance >= best.distance) || !inReach(x, z) || !farm.canPlant(x, z)) continue;
        best = { x, z, distance };
      }
    }
    return best;
  }

  /** 足元の周り2マスに畑（耕していない畑も含む）があるか */
  farmPlotNearby() {
    const { position } = this.player;
    for (let x = Math.floor(position.x) - 2; x <= Math.floor(position.x) + 2; x += 1) {
      for (let z = Math.floor(position.z) - 2; z <= Math.floor(position.z) + 2; z += 1) if (this.farm.plotKey(x, z)) return true;
    }
    return false;
  }

  /**
   * 手に持った食べ物（人参・ジャガイモ）を、食べずに植えるとき true。食べる操作とぶつからないように、
   * クリックは押したマスが耕した空きの畑のとき、ボタンは足元か目の前がその畑のときだけにする
   */
  canPlantFood(item, point = null) {
    if (!PLANTABLE[item] || this.data.items.get(item)?.equip?.type !== 'food') return false;
    const spot = this.seedSpot(point);
    if (!spot) return false;
    const aim = point ? this.floorPointFrom(point) : null;
    if (aim) return spot.x === Math.floor(aim.x) && spot.z === Math.floor(aim.z);
    const { position, facingAngle } = this.player;
    const ahead = { x: position.x - Math.sin(facingAngle), z: position.z - Math.cos(facingAngle) };
    return Math.hypot(spot.x + 0.5 - ahead.x, spot.z + 0.5 - ahead.z) <= 1.1;
  }

  /** 種を蒔く。畑の1マス（2×2）にまとめて植え、種は植えた数だけ使う（2026-12-16） */
  sowSeed(item, point = null) {
    const spot = this.seedSpot(point);
    if (!spot) {
      // 畑はあるのに蒔けないときだけ理由を出す。近くに畑が無ければ何も出さない（仕様 #833）
      if (this.farmPlotNearby()) this.hud.toast('近くに耕した空きの畑がありません。クワで畑土台を耕してから蒔いてください', 'warn');
      return;
    }
    const planted = this.farm.plant(spot.x, spot.z, item, this.creative ? Infinity : this.inventory.count(item));
    if (planted && !this.creative) this.hotbar.consume(item, planted);
    this.fpAim?.playTool('use');
    if (planted) {
      this.events.emit('farm:planted', { item });
      const cells = this.farm.plotCells(spot.x, spot.z); // 畑（2×2）の真ん中を向く
      this.handWork('plant', cells.reduce((sum, c) => sum + c.x + 0.5, 0) / cells.length, cells.reduce((sum, c) => sum + c.z + 0.5, 0) / cells.length);
    }
  }

  /** 素手の畑仕事（plant = 種まき、harvest = 収穫）の動きを、(x, z) を向いて見せる。三人称だけ */
  handWork(name, x, z) {
    if (this.fpAim?.eyeMode || this.player.horizontalSpeed > 0.3) return;
    this.player.facingAngle = Math.atan2(-(x - this.player.position.x), -(z - this.player.position.z));
    this.playerModel.act?.(name);
  }

  /** 手に持ったクワ・鎌を (x, z) へ向かって1回振る。bare があれば、振る代わりに素手の動きをする（一人称は振る） */
  swingHandTool(x, z, bare = null) {
    const item = this.hotbar.selectedEntry?.item;
    this.player.facingAngle = Math.atan2(-(x - this.player.position.x), -(z - this.player.position.z));
    if (this.fpAim?.eyeMode) this.fpAim.startSlash(item, heldEquip(this));
    else if (bare) this.handWork(bare, x, z);
    else this.playerModel.slash?.();
    this.audio?.play(heldToolTarget(this) === 'farm' ? 'stepSoil' : 'swingDagger', heldToolTarget(this) === 'farm' ? { volume: 0.7, rate: 0.8 } : { volume: 0.5 });
  }

  /** 鎌を1回振って、周りの草をまとめて刈る（2026-12-23 ユーザー指示。範囲はチェーンソーと同じ） */
  swingSickle(toward) {
    this.swingHandTool(toward.x + 0.5, toward.z + 0.5);
    const { grass, grassItems } = cutGrassAround(this, heldEquip(this));
    if (grass) this.hud.toast(this.grassText(grass, grassItems), 'good');
    this.hud.renderHotbar();
  }

  /** 刈った草の数と取れた物の文 */
  grassText(grass, grassItems) {
    return `草を${grass}つ刈りました（${Object.entries(grassItems).map(([item, count]) => `${this.data.itemName(item)}+${count}`).join('・')}）`;
  }

  doFarmAction(target) {
    const farm = this.farm;
    if (targetGroup(target) === 'farm') this.swingHandTool(target.markerPosition.x, target.markerPosition.z, target.action === 'harvest' ? 'harvest' : null);
    if (target.action === 'gate') {
      target.building.open = !target.building.open;
      farm.version += 1;
      farm.waterDirty = true;
      const b = target.building;
      this.audio?.play?.(b.open ? 'doorOpen' : 'doorClose', { at: { x: b.x + 0.5, z: b.z + 0.5 }, range: 30 });
    } else if (target.action === 'open') {
      this.panels.machineSignature = null;
      this.panels.open('machine', target.building.id);
      return;
    } else if (target.action === 'bed') {
      this.useBed(target.building);
    } else if (target.action === 'harvest') {
      const out = farm.harvestPlot(target.x, target.z) ?? {};
      for (const [item, count] of Object.entries(out)) {
        const added = this.inventory.add(item, count);
        if (added < count) farm.dropItem(target.x, target.z, item, count - added);
      }
      this.events.emit('farm:harvest', { x: target.x, z: target.z });
    } else if (target.action === 'till') {
      farm.till(target.x, target.z);
    } else if (target.action === 'fertilize') {
      if (farm.fertilize(target.x, target.z, target.item)) this.hotbar.consume(target.item, 1);
    } else if (target.action === 'feed') {
      if (farm.animals.feed(target.animal, target.item)) this.hotbar.consume(target.item, 1);
      else this.hud.toast('今は食べません', 'warn');
    } else if (target.action === 'scoop') {
      if (this.swapContainer('empty_canister', 'packaged_water')) {
        this.audio?.play('waterDrop');
        this.fpAim?.playTool('use');
        this.hud.toast(this.creative ? '水をくみました' : `水をくみました（水パック ${this.inventory.count('packaged_water')}個）`, 'good');
      }
    } else if (target.action === 'pour') {
      if (this.swapContainer('packaged_water', 'empty_canister')) {
        farm.pourWater(target.building);
        this.audio?.play('waterDrop');
        this.fpAim?.playTool('use');
        const { amount } = target.building.fluidStore;
        const { fluidCapacity } = this.data.buildings.get(target.building.typeId);
        this.hud.toast(amount >= fluidCapacity ? '水源がいっぱいになりました' : `水源に水を入れました（${Math.round((amount / fluidCapacity) * 100)}%）`, 'good');
      }
    }
    this.targeting?.refresh?.();
  }

  interact(target = this.interactionTarget) {
    if (!target) return;
    if (target.kind === 'farmAction') return this.doFarmAction(target);
    if (target.kind === 'escapePod') return this.hitEscapePod(target.building);
    const facility = target.kind === 'building' ? this.data.buildings.get(target.building.typeId) : null;
    if (target.kind === 'hub') this.panels.open('hub');
    else if (facility?.rangeSupply) this.refillRangeAmmo();
    else if (facility?.kind === 'hub_facility') {
      // Hub 複合施設の設備（2026-12-16）: Hub の画面をその施設のタブで開く
      this.panels.hubTab = facility.hubTab;
      this.panels.open('hub');
    } else if (target.kind === 'building') {
      this.panels.machineSignature = null;
      this.panels.open('machine', target.building.id);
      // 2026-12-09 Sonniss: 収納・コンテナを開けたときはふたを開ける音
      if (this.data.buildings.get(target.building.typeId)?.kind === 'storage') this.audio?.play?.('containerOpen', { at: { x: target.building.x + 0.5, z: target.building.z + 0.5 }, range: 20 });
    } else if (target.kind === 'node') this.startMining(target.node);
    else if (target.kind === 'grass') this.swingSickle(target.grass);
    else if (target.kind === 'vehicle') this.enterVehicle(target.vehicle);
    else if (target.kind === 'train') this.boardTrain(target.train);
    else if (target.kind === 'trainDrive') this.driveTrain(target.train);
    else if (target.kind === 'vehiclePanel') this.panels.open('vehicle', target.vehicle.id);
    else if (target.kind === 'trainPanel') this.panels.open('train', target.train.id);
  }

  /* ---------------- 旅客列車の乗り降り（2026-12-03） ---------------- */
  /** プレイヤーから列車のいちばん近い車両までの距離 */
  trainDistance(train, position = this.player.position) {
    let best = null;
    for (let slot = 0; slot <= train.wagons.length; slot += 1) {
      const pose = this.rail.carPose(train, slot);
      const distance = Math.max(0, Math.hypot(pose.x - position.x, pose.z - position.z) - 1);
      if (!best || distance < best.distance) best = { distance, pose, slot };
    }
    return best;
  }

  /** 乗れるか: 旅客列車で、止まっていて、近く（range 以内）にいる */
  canBoardTrain(train, range = this.data.config.player.interactRange * 1.5) {
    if (!train || !train.wagons.some((wagon) => wagon.type === 'coach') || this.driving || this.mining.active) return false; // 客車がある列車だけ乗れる
    if ((train.speed ?? 0) > 0.3) return false;
    return this.trainDistance(train).distance <= range;
  }

  /** 列車を運転する（機関車に乗る）。止まっていて近くにいるとき */
  driveTrain(train) {
    if (!train || this.driving || this.mining.active || (train.speed ?? 0) > 0.3) {
      this.hud.toast('列車は止まっているときに運転できます', 'warn');
      return;
    }
    const cabs = [this.rail.locoSlot(train), this.rail.cabSlot(train)].map((slot) => this.rail.carPose(train, slot));
    if (Math.min(...cabs.map((loco) => Math.hypot(loco.x - this.player.position.x, loco.z - this.player.position.z))) - 1 > this.data.config.player.interactRange * 1.5) {
      this.hud.toast('機関車のそばまで行ってから運転してください', 'warn');
      return;
    }
    this.panels.close();
    this.riding = train.id;
    this.trainDriving = true;
    train.auto = false;
    train.route = null;
    train.control = { throttle: 0, steer: 0, brake: false };
    this.player.movementLocked = true;
    this.playerModel.root.setEnabled(false);
    document.body.classList.add('is-riding', 'is-driving');
    this.touch.resetDrive();
    this.hud.toast(guideText('列車の運転: <kb>{moveUp+} で進む、{moveDown+} でブレーキ（止まってから押すと向きを変える）、分岐は {moveLeft} {moveRight} で選ぶ、</kb><touch>アクセルで進む、ブレーキで止まる（止まってから押すと向きを変える）、分岐は ← → で選ぶ、</touch><pad>[RT]で進む、[LT]でブレーキ（止まってから押すと向きを変える）、分岐は[LS]で選ぶ、</pad>{exitVehicle} で降りる'));
    this.events.emit('ride:changed', train);
  }

  /** 乗っている間の位置（運転中は機関車、乗客は客車の中。客車がなければ先頭車） */
  ridePose(train) {
    if (this.trainDriving) return this.rail.carPose(train, this.rail.cabSlot(train));
    const coach = train.wagons.findIndex((wagon) => wagon.type === 'coach');
    const slot = coach >= 0 ? this.rail.wagonSlot(train, coach) : this.rail.locoSlot(train);
    return this.rail.carPose(train, slot);
  }

  boardTrain(train) {
    if (!this.canBoardTrain(train)) {
      this.hud.toast('客車のある列車に、近くで止まっているときに乗れます', 'warn');
      return;
    }
    this.panels.close();
    this.riding = train.id;
    this.player.movementLocked = true;
    this.playerModel.root.setEnabled(false);
    document.body.classList.add('is-riding');
    this.audio?.play('trainDoor');
    this.hud.toast(guideText(`${train.name}に乗りました。駅に止まったら {exitVehicle} で降ります`));
    this.events.emit('ride:changed', train);
  }

  /** 降りる。走っている間は降りられない（force は撤去・ロードのとき） */
  exitTrain(force = false) {
    const train = this.riding ? this.rail.trains.get(this.riding) : null;
    if (!force && train && (train.speed ?? 0) > 0.3) {
      this.hud.toast('走っている間は降りられません。駅に止まるまで待ってください', 'warn');
      return false;
    }
    if (train && this.trainDriving) {
      train.control = null;
      train.speed = 0;
      train.route = null;
      train.state = 'idle';
    }
    const pose = train ? this.ridePose(train) : null;
    this.riding = null;
    this.trainDriving = false;
    this.player.movementLocked = false;
    this.playerModel.root.setEnabled(true);
    document.body.classList.remove('is-riding', 'is-driving');
    this.touch.resetDrive();
    if (train) {
      // 客車（運転していたら機関車）の横（駅のホームを優先、なければ歩ける方）に降りる
      const fx = Math.sin(pose.heading);
      const fz = Math.cos(pose.heading);
      const spots = [];
      for (const d of [1.4, 2.2, 3]) spots.push([-fz * d, fx * d], [fz * d, -fx * d]);
      const cellOf = (dx, dz) => ({ x: Math.floor(pose.x + dx), z: Math.floor(pose.z + dz) });
      const blocked = (dx, dz) => {
        const c = cellOf(dx, dz);
        return this.grid.isBlockedForWalking(c.x, c.z) || this.rail.isRail(c.x, c.z) || this.rail.isRailWorld(c.x, c.z, 2);
      };
      const station = this.rail.stationAtHead(train);
      const onStation = (dx, dz) => {
        const c = cellOf(dx, dz);
        return Boolean(station) && this.grid.get(c.x, c.z)?.refId === station.id;
      };
      const spot = spots.find(([dx, dz]) => onStation(dx, dz)) ?? spots.find(([dx, dz]) => !blocked(dx, dz)) ?? spots[0];
      this.player.position.x = pose.x + spot[0];
      this.player.position.z = pose.z + spot[1];
      this.audio?.play('trainDoor');
    }
    this.events.emit('ride:changed', null);
    return true;
  }

  /* ---------------- 車両の乗り降り ---------------- */
  enterVehicle(vehicle) {
    if (!vehicle || this.mining.active) return;
    this.panels.close();
    this.vehicles.setAuto(vehicle, false); // 乗ったら自動運転は切る
    this.driving = vehicle.id;
    this.driveControls = { throttle: 0, steer: 0, brake: false };
    this.player.movementLocked = true;
    this.playerModel.root.setEnabled(false);
    document.body.classList.add('is-driving');
    this.touch.resetDrive();
    this.hud.toast(guideText('運転: <kb>アクセル {moveUp+}、ブレーキ {moveDown+}（止まると後退）、ハンドル {moveLeft}・{moveRight}</kb><touch>右下のアクセル・ブレーキ（止まると後退）、左下の ← → でハンドル</touch><pad>アクセル [RT]、ブレーキ [LT]（止まると後退）、ハンドル [LS]</pad>、{exitVehicle} で降りる'));
    this.events.emit('drive:changed', vehicle);
  }

  exitVehicle() {
    const vehicle = this.driving ? this.vehicles.vehicles.get(this.driving) : null;
    this.driving = null;
    this.driveControls = { throttle: 0, steer: 0, brake: false };
    this.player.movementLocked = false;
    this.playerModel.root.setEnabled(true);
    document.body.classList.remove('is-driving');
    this.touch.resetDrive();
    if (vehicle) {
      // 運転席側（左）→ 右 → 後ろ → 前 の順で、降りられる場所を探す
      const fx = Math.sin(vehicle.heading);
      const fz = Math.cos(vehicle.heading);
      const spots = [[-fz * 1.6, fx * 1.6], [fz * 1.6, -fx * 1.6], [-fx * 2.4, -fz * 2.4], [fx * 2.4, fz * 2.4]];
      const spot = spots.find(([dx, dz]) => !this.grid.isBlockedForWalking(Math.floor(vehicle.x + dx), Math.floor(vehicle.z + dz))) ?? spots[0];
      this.player.position.x = vehicle.x + spot[0];
      this.player.position.z = vehicle.z + spot[1];
    }
    this.events.emit('drive:changed', null);
  }

  startMining(node) {
    if (this.mining.active) return;
    this.panels.close();
    if (!node.tree && this.data.items.get(node.resource)?.category === 'fluid') return; // 地下水源・原油源は手で掘れない
    // 鉱石はピッケル、木は斧を手に持っている間だけ（2026-12-23 ユーザー指示。装備枠からホットバーへ移した）
    const target = { kind: 'node', node };
    if (heldToolTarget(this) !== targetGroup(target)) return;
    this.mining.start(node);
    this.player.movementLocked = true;
    // 木は斧、鉱石はツルハシ
    this.playerModel.setTool(node.tree ? 'axe' : 'pickaxe');
    // 鉱床の方を向く
    const half = node.tree ? 0.5 : 1;
    this.player.facingAngle = Math.atan2(-(node.x + half - this.player.position.x), -(node.z + half - this.player.position.z));
    this.miningDialog.show(node);
    this.zoomBeforeMining = this.cameraRig.targetZoom;
    // 採掘開始の短いズーム演出。既定の距離より近くへは、プレイヤーが自分で寄っているときだけ
    const nearest = Math.min(this.zoomBeforeMining, this.cameraRig.config.zoomDefault);
    this.cameraRig.setZoom(Math.max(nearest, this.zoomBeforeMining * 0.62));
    document.body.classList.add('is-mining');
  }

  stopMining() {
    if (!this.mining.active) return;
    const mined = this.mining.minedCount;
    const resource = this.mining.node?.resource;
    this.mining.stop();
    this.playerModel.setTool(null);
    this.player.movementLocked = false;
    this.miningDialog.hide();
    if (this.zoomBeforeMining) this.cameraRig.setZoom(this.zoomBeforeMining);
    document.body.classList.remove('is-mining');
    if (mined > 0) this.hud.toast(`${this.data.itemName(resource)}を${mined}個${resource === 'wood' ? '採取' : '採掘'}しました`, 'good');
  }

  /**
   * カメラの自由回転（ドラッグ）。
   * PC: 右ドラッグ または 中ボタンドラッグ（右クリックだけなら建築モードの撤去）。
   * スマホ: 探索中に画面（スティック以外）を1本指でドラッグ。タップは従来どおり対象を選ぶ。
   * 横方向 = 水平回転、縦方向 = 見下ろし角（建築モードは真上固定なので水平のみ）。
   */
  bindCameraDrag() {
    const DRAG_THRESHOLD_PX = 6; // 仮値: これ以上動いたらドラッグとみなす
    const camera = this.data.config.camera;
    this.input.onPointer('down', (point, event) => {
      if (this.mining.active || this.panels.isOpen) return;
      const isTouch = event.pointerType === 'touch';
      // 銃・弓を持っているときの右ボタンは「構える」（firstPersonAim.js）。カメラは回さない
      if (!isTouch && event.button === 2 && this.fpAim?.canUse()) return;
      const mouseOrbit = !isTouch && (event.button === 1 || event.button === 2);
      // 2026-12-05 ユーザー: 画面タップで使う動作は廃止したので、道具・武器を持っていても1本指ドラッグは常にカメラ
      const touchOrbit = isTouch && (!this.buildMode.active || this.fpAim?.eyeMode); // 一人称視点の建築はなぞりで見回す
      if (!mouseOrbit && !touchOrbit) return;
      if (event.button === 1) event.preventDefault(); // 中ボタンの自動スクロールを止める
      this.cameraDrag = { id: event.pointerId, start: point, last: point, moved: false };
      try { this.canvas.setPointerCapture?.(event.pointerId); } catch { /* カーソル固定中（一人称）は捕まえられない */ }
    });
    this.input.onPointer('move', (point, event) => {
      const drag = this.cameraDrag;
      if (!drag || drag.id !== event.pointerId) return;
      if (this.input.pinching) {
        // 2本指はピンチ（距離の変更）。回転はしない
        drag.moved = true;
        drag.last = point;
        return;
      }
      if (!drag.moved && Math.hypot(point.x - drag.start.x, point.y - drag.start.y) > DRAG_THRESHOLD_PX) drag.moved = true;
      if (drag.moved) {
        // オプションのカメラ感度・反転
        const sensitivity = this.settings.get(isTouchDrag(event) ? 'touchCameraSensitivity' : 'cameraSensitivity');
        const flipX = this.settings.get('invertX') ? -1 : 1;
        const flipY = this.settings.get('invertY') ? -1 : 1;
        // 構えている（一人称）間・一人称視点のなぞり（マウスは右・中ドラッグ）は視点を回す
        if (this.fpAim?.eyeMode) {
          if (isTouchDrag(event)) this.fpAim.lookPixels(point.x - drag.last.x, point.y - drag.last.y);
          else if (document.pointerLockElement !== this.canvas) this.fpAim.lookMousePixels(point.x - drag.last.x, point.y - drag.last.y);
          drag.last = point;
          return;
        }
        this.cameraRig.orbit((point.x - drag.last.x) * camera.dragYawPerPixel * sensitivity * flipX, (point.y - drag.last.y) * camera.dragPitchPerPixel * sensitivity * flipY);
        document.body.classList.add('is-orbiting');
      }
      drag.last = point;
    });
    const end = (point, event) => {
      const drag = this.cameraDrag;
      if (!drag || drag.id !== event.pointerId) return;
      this.pointerWasCameraDrag = drag.moved || this.input.pinching;
      this.cameraDrag = null;
      document.body.classList.remove('is-orbiting');
    };
    this.input.onPointer('up', end);
    this.canvas.addEventListener('pointercancel', (event) => end(null, event));
  }

  bindPointer() {
    this.canvas.addEventListener('pointercancel', (event) => { if (event.pointerType === 'touch' && this.buildMode.active) this.buildMode.abortTouch(); });
    this.bindCameraDrag();
    this.bindActions();
    this.input.onPointer('move', (point, event) => {
      if (this.buildMode.active && event.pointerType !== 'touch') {
        this.buildMode.pointerIsTouch = false;
        this.buildMode.padCell = null; // マウスを動かしたら十字キーのカーソルをやめる
        this.buildMode.onPointerMove(point);
      }
    });
    this.input.onPointer('down', (point, event) => {
      if (!this.buildMode.active) return;
      this.buildMode.pointerIsTouch = event.pointerType === 'touch';
      this.buildMode.padCell = null;
      if (event.pointerType === 'touch') {
        // 2本目の指を置いたら移動・カメラ距離の操作（#744）。1本目の指で始めた設置・なぞりは無かったことにする
        if (this.input.pinching) {
          this.buildMode.abortTouch();
          return;
        }
        this.buildMode.beginTouch(point);
      }
      this.buildMode.onPointerDown(point, event);
    });
    this.input.onPointer('move', (point, event) => {
      // タッチは1本指で置く場所を動かす・なぞって敷く（#744）。2本指は移動とカメラ距離
      if (!this.buildMode.active || event.pointerType !== 'touch' || this.input.pinching) return;
      if (!this.fpAim?.eyeMode) this.buildMode.moveTouch(point);
      else if (this.buildMode.trace) this.buildMode.onPointerMove(point); // 一人称は照準が中央に固定（なぞりは視点の動きで進む）
    });
    this.input.onPointer('up', (point, event) => {
      // 構えている（一人称）間のマウス、銃・弓を持っての右クリックは、調べる・開くのクリックにしない
      if (event.pointerType !== 'touch' && (this.fpAim?.firing || (event.button === 2 && this.fpAim?.canUse()))) return;
      // 2本指の操作の指を離したときは、クリック扱いにしない（決めた始点・置き場所はそのまま残す）
      if (this.input.pinching) {
        if (this.buildMode.active) this.buildMode.abortTouch();
        this.pointerWasCameraDrag = false;
        return;
      }
      // ドラッグでカメラを回した直後の指離し・ボタン離しは、クリック扱いにしない
      if (this.pointerWasCameraDrag) {
        this.pointerWasCameraDrag = false;
        return;
      }
      if (this.buildMode.active) {
        this.buildMode.onPointerUp(point, event);
        return;
      }
      if (this.actionConsumedPointer === event.pointerId) {
        this.actionConsumedPointer = null;
        return;
      }
      if (this.mining.active || this.panels.isOpen) return;
      // 画面上で鉱床・設備を直接選ぶ（採掘対象の手動選択・仕様9-4）
      // 2026-12-05 ユーザー: クリック・タップで直接選んだら、そのまま実行（↓もそこへ移す）
      const target = this.targetAtPointer(point);
      if (!target) return;
      // 1.0.0 E4: 見えている設備を直接タップしたときは、調べるキーより少し遠くまで届く（大きい設備で届かなかった）
      const tapRange = target.kind === 'building' || target.kind === 'hub' ? target.range * 1.6 : target.range;
      if (target.distance > tapRange) {
        this.hud.toast('もっと近づいてください', 'warn');
        return;
      }
      // スマホで手に物を持っているときは選んだままにしない（次に「使う」を押したとき、また開いてしまう）
      const keep = event.pointerType !== 'touch' || !heldEquip(this);
      if (keep && target.key && !heldToolTarget(this) && ['facility', 'door'].includes(targetGroup(target))) this.targeting.lockKey = target.key;
      this.interact(target);
    });
  }

  /* ------------------------------------------------------------ */
  /* ホットバーの道具・装備（ソナー・武器・食事。仕様8-5・8-6・10）     */
  /* ------------------------------------------------------------ */
  /** 画面クリック（タップ）で使う物を選んでいれば、そのスロットの中身（採掘ツールなら null） */
  actionEntry() {
    if (this.buildMode.active || this.driving || this.riding || this.mining.active || this.panels.isOpen) return null;
    return this.hotbar.selectedEntry;
  }

  resetActionState() {
    this.sonar.reset();
    this.renderer.effects.setSonarResults([]);
    this.combat.down.clear();
    this.combat.readyTick = 0; // 前のワールドの時刻が残ると、時計が戻ったセーブでは長い間攻撃できない
    this.pendingStrike = null;
    this.pendingShot = null;
    this.action = null;
  }

  /**
   * 攻撃の操作。PC: 照準はマウスカーソル（移動のWASDとは独立）。スマホ: 攻撃したい方向をタップ。
   * 単発: 押している間に狙い、離すと1発。連射: 押している間撃ち続ける。近接・ソナー・食事: 押した瞬間に使う。
   */
  bindActions() {
    this.input.onPointer('move', (point, event) => {
      if (event.pointerType !== 'touch') this.mousePoint = point;
      if (this.action && this.action.pointerId === event.pointerId) this.action.point = point;
    });
    this.input.onPointer('down', (point, event) => {
      if (this.fpAim?.firing) return; // 一人称で銃・弓を持っている間の引き金は firstPersonAim の mousedown から
      const entry = this.actionEntry();
      if (!entry) return;
      const isTouch = event.pointerType === 'touch';
      // 2026-12-05 ユーザー「画面タップで使うは廃止」: スマホのタップは対象を選ぶだけ（攻撃・使うはボタンで）
      if (isTouch || event.button !== 0) return;
      // 左クリック = 攻撃・使う（2026-12-05 ユーザー「使うと攻撃は統合、選択してるホットバーのアイテムで変える」）
      const equip = this.hotbar.equipOf(entry);
      if (!equip) return;
      // 食べ物・種・ピッケルなどの道具を持っていても、届く物を押したらそちらを優先（離したときに実行）。
      // 何もない所や届かない物を押したら、食べる・蒔く・近くの物に道具を使う
      if (['food', 'seed', 'feed', 'tool'].includes(equip.type)) {
        const pressed = this.targetAtPointer(point);
        const usable = equip.type === 'tool' && this.targeting.toolTarget;
        if (pressed && !(usable && pressed.distance > pressed.range)) return;
      }
      this.actionConsumedPointer = event.pointerId;
      if (!this.hotbar.isAvailable(entry)) {
        this.hud.toast(`${this.hotbar.nameOf(entry)}を持っていません`, 'warn');
        return;
      }
      if (equip.type === 'seed' || this.canPlantFood(entry.item, point)) {
        if (this.canUseButtons()) this.sowSeed(entry.item, point);
        return;
      }
      if (equip.type === 'tool' || equip.type === 'feed') {
        if (this.targeting.toolTarget) this.useItemDown(); // 効く物が近くに無ければ何もしない（案内も出さない）
        return;
      }
      if (equip.type === 'food' || equip.type === 'scanner' || equip.type === 'fishing') {
        this.useSelectedTool();
        return;
      }
      if (equip.type === 'rock_bomb') {
        this.useItemDown();
        return;
      }
      this.action = { pointerId: event.pointerId, point, equip, isTouch, startedAt: performance.now() };
      try { this.canvas.setPointerCapture?.(event.pointerId); } catch { /* カーソル固定中（一人称）は捕まえられない */ }
      if (equip.type === 'melee' || equip.type === 'thrust') this.attack(equip, point);
      if (equip.type === 'chainsaw') this.startChainsaw(equip);
    });
    const release = (point, event) => {
      const action = this.action;
      if (!action || action.pointerId !== event.pointerId) return;
      this.action = null;
      if (action.equip.type === 'chainsaw') this.chainsaw.stop();
      if (action.equip.type === 'bow') {
        this.bowCharge = this.chargeOf(action.equip, action.startedAt);
        this.attack(action.equip, point ?? action.point);
      }
      if (action.equip.type === 'single' || (action.equip.type === 'shotgun' && !firesWhileHeld(action.equip))) this.attack(action.equip, point ?? action.point);
      if (action.equip.type === 'detonator' && !action.fired) {
        this.placeCharge(action.equip);
      }
    };
    this.input.onPointer('up', release);
    this.canvas.addEventListener('pointercancel', (event) => {
      if (this.action?.pointerId === event.pointerId) this.action = null;
    });
  }

  /** ソナー・食事など、押した瞬間に使う物（スマホは選択中のスロットをもう一度タップしても使える） */
  useSelectedTool() {
    const entry = this.hotbar.selectedEntry;
    if (!entry || this.buildMode.active || this.driving || this.mining.active) return;
    const tick = this.loop.tickCount;
    const equip = this.hotbar.equipOf(entry);
    if (equip?.type === 'scanner') {
      this.fpAim?.playTool('use');
      this.panels.open('scanner');
      return;
    }
    if (equip?.type === 'fishing') {
      this.fpAim?.playTool('swing', { strong: false });
      this.fishing.use(equip);
      return;
    }
    if (equip?.type !== 'food') return;
    if (!this.combat.canAct(tick)) return;
    const result = this.combat.eat(entry.item, equip, tick, this.hotbar);
    if (result.ok) this.fpAim?.playTool('eat');
    this.hud.toast(result.ok ? `${this.hotbar.nameOf(entry)}を食べて体力が回復しました` : result.reason, result.ok ? 'good' : 'warn');
  }

  /** ソナー調査を始める（resource が null ならすべての資源）。運転中は車の位置から */
  startSonar(resource) {
    const driven = this.driving ? this.vehicles.vehicles.get(this.driving) : null;
    const origin = driven ? { x: driven.x, y: driven.y ?? 0, z: driven.z } : this.player.position;
    this.sonar.start(origin, this.loop.tickCount, resource);
    const name = resource ? this.data.itemName(resource) : 'すべての資源';
    this.hud.toast(`ソナー調査を開始しました: ${name}（遠いものほど時間がかかります）`, 'good');
  }

  /** 選んでいるチェーンソー（持っていて使えるときだけ。なければ null） */
  selectedChainsaw() {
    const entry = this.hotbar.selectedEntry;
    const equip = entry && this.hotbar.isAvailable(entry) ? this.hotbar.equipOf(entry) : null;
    return equip?.type === 'chainsaw' ? equip : null;
  }

  /** キー・ボタン（action）を押している間だけチェーンソーを回す（調べるキーで木を切るとき） */
  holdChainsawWith(action) {
    const equip = this.selectedChainsaw();
    if (!equip) return;
    this.useHeld = equip;
    this.useHeldAction = action;
    this.startChainsaw(equip);
  }

  /**
   * PC・コントローラーの調べる・攻撃・使うは別のボタン（2026-12-05）。スマホは「使う」1つにまとめた（touchUseDown。2026-12-24）。
   * 調べる = interactButton（鉱石・木の採取、設備・家畜・畑・扉）、攻撃 = attackButtonDown（武器）、使う = useItemDown（食べる・蒔く・道具）
   */
  canUseButtons() {
    return !(this.panels.isOpen || this.buildMode.active || this.driving || this.mining.active || this.loadGuard.paused || this.pause.paused);
  }

  /** 攻撃・使うボタン（スマホの大きいボタン・パッドの RT）: 武器なら攻撃、それ以外は使う（2026-12-05 ユーザー「使うと攻撃は統合」） */
  actionButtonDown(touch = false) {
    const equip = this.hotbar.selectedEntry ? this.hotbar.equipOf(this.hotbar.selectedEntry) : null;
    if (equip && WEAPON_TYPES.has(equip.type)) this.attackButtonDown(touch);
    else this.useItemDown();
  }

  /**
   * 「調べる」ボタン・道具と素手の「使う」ボタン: 選んでいる施設（↓）を開く・乗る。施設は選んだ物だけ。
   * 道具と餌は選ばずに、近くの効く物へそのまま使う（2026-12-23 ユーザー指示）
   */
  interactButton() {
    if (!this.canUseButtons()) return;
    const target = this.interactionTarget ?? this.targeting.toolTarget;
    if (target) {
      this.interact(target);
      if (heldToolTarget(this)) this.targeting.lockKey = null; // 選んだ扉を開けたら、次は手の道具を使えるように
      return;
    }
    // 周りに対象が無いときは何も出さない（仕様 #833）。対象はあるのに使えないときだけ理由を出す
    if (this.targeting.candidates.length) this.hud.toast('右下の十字キーで使う施設を選んでください', 'warn');
    else if (heldToolTarget(this) === 'grass' && grassInRange(this, heldEquip(this), true).length) this.hud.toast('持ち物がいっぱいです', 'warn');
    else if (heldToolTarget(this) === 'trough' && this.fullTroughNearby()) this.hud.toast('水源は満タンです', 'warn');
  }

  /**
   * スマホの「使う」ボタンで開く・乗る施設。素手なら↓の付いた施設。手に物を持っているときは、十字キーで選んだ施設だけにする
   * （一人称は「+」を向けるだけで↓が付くので、撃とうとして施設を開かないように）。無ければ null = 手の物を使う
   */
  buttonTarget() {
    const target = this.interactionTarget;
    if (!target || !this.touch?.enabled || this.gamepad?.usingPad) return null;
    return !heldEquip(this) || this.targeting.lockKey === target.key ? target : null;
  }

  /** スマホの「使う」ボタン。施設を選んでいればそれを開く・乗る、選んでいなければ手の物を使う（2026-12-24 ユーザー「使うボタンに統一」） */
  touchUseDown() {
    const target = this.canUseButtons() ? this.buttonTarget() : null;
    if (!target) {
      this.actionButtonDown(true);
      return;
    }
    this.interact(target);
    if (heldEquip(this)) this.targeting.clear(); // 次に押したときは手の物を使えるように、選ぶのをやめる
  }

  /** 攻撃ボタン（スマホの「攻撃」・パッドの RT）: 持っている武器で攻撃。武器は近くの標的へ自動で狙う */
  attackButtonDown(touch = false) {
    if (!this.canUseButtons()) return;
    const entry = this.hotbar.selectedEntry;
    const equip = entry ? this.hotbar.equipOf(entry) : null;
    if (!equip || !WEAPON_TYPES.has(equip.type)) return;
    if (!this.hotbar.isAvailable(entry)) {
      this.hud.toast(`${this.hotbar.nameOf(entry)}を持っていません`, 'warn');
      return;
    }
    if (this.fpAim?.firing && FP_TYPES.has(equip.type)) this.fpTriggerDown(touch);
    else if (firesWhileHeld(equip)) {
      this.useHeld = equip;
      this.heldAimDir = null;
    }
    else if (equip.type === 'single' || equip.type === 'shotgun' || equip.type === 'bow') this.aimHold = { equip, item: entry.item, dir: null, startedAt: performance.now() };
    else this.attackAt(equip, this.fpAim?.eyeMode ? this.fpAim.groundAim(equip.range) : this.autoAimPoint(equip)); // 一人称視点は向いている方へ
  }

  /** 手に持った餌を今食べる、近くの家畜。facing = 向いている方にいるときだけ（食べる操作とぶつからないように） */
  feedTarget(facing = false) {
    const target = this.targeting.toolTarget;
    if (!target?.animal) return null;
    if (!facing) return target;
    const { position, facingAngle } = this.player;
    const dx = target.animal.x - position.x;
    const dz = target.animal.z - position.z;
    return -dx * Math.sin(facingAngle) - dz * Math.cos(facingAngle) >= Math.hypot(dx, dz) * 0.5 ? target : null;
  }

  /** 使うボタン（スマホの「使う」・キーボードの G・パッドの LT）: 食べる・種を蒔く・スキャナー・起爆装置・チェーンソー */
  useItemDown() {
    if (!this.canUseButtons()) return;
    const entry = this.hotbar.selectedEntry;
    const equip = entry ? this.hotbar.equipOf(entry) : null;
    if (equip && WEAPON_TYPES.has(equip.type)) return;
    // 素手・空きスロット: 選んでいる対象に使う（設備を開く・乗るなど）
    if (!equip) {
      this.interactButton();
      return;
    }
    if (!this.hotbar.isAvailable(entry)) {
      this.hud.toast(`${this.hotbar.nameOf(entry)}を持っていません`, 'warn');
      return;
    }
    if (equip.type === 'fishing') {
      this.useSelectedTool();
      return;
    }
    // ピッケル・斧・クワ・鎌: 近くの効く物に使う（道具を持っている間に選べる施設は扉だけ）
    if (equip.type === 'tool') {
      this.interactButton();
      return;
    }
    // 餌（小麦）: 近くの家畜にあげる
    if (equip.type === 'feed') {
      if (this.feedTarget()) this.interact(this.feedTarget());
      return;
    }
    // 種: 足元・目の前の耕した畑に蒔く。畑が無く、近くに種を食べる家畜がいれば、あげる
    if (equip.type === 'seed') {
      if (!this.seedSpot() && this.feedTarget()) {
        this.interact(this.feedTarget());
        return;
      }
      this.sowSeed(entry.item);
      return;
    }
    // 食べ物: 目の前に、今それを食べる家畜がいればあげる。人参・ジャガイモは、足元か目の前に耕した空きの畑があれば植える。それ以外は食べる
    if (equip.type === 'food') {
      const target = this.feedTarget(true);
      if (target) {
        this.interact(target);
        return;
      }
      if (this.canPlantFood(entry.item)) {
        this.sowSeed(entry.item);
        return;
      }
      this.useSelectedTool();
      return;
    }
    if (equip.type === 'scanner') {
      this.useSelectedTool();
      return;
    }
    if (equip.type === 'rock_bomb') {
      // 石除去爆弾: 足元に置いて、数秒後に爆発（使い切り。2026-12-25 ユーザー「足元に設置したい」）
      if (!this.creative && this.inventory.count(entry.item) <= 0) return;
      if (!this.creative) this.hotbar.consume(entry.item, 1);
      this.rockBombs.place(equip);
      this.fpAim?.playTool('throw');
      this.hud.toast(`石除去爆弾を足元に置きました。${equip.fuseSeconds ?? 3}秒後に爆発します。離れてください`, 'warn');
      this.hud.renderHotbar();
      return;
    }
    if (equip.type === 'detonator') {
      this.useHeld = equip;
      this.useHeldSince = performance.now();
      this.useHeldFired = false;
      return;
    }
    if (equip.type === 'chainsaw') {
      this.useHeld = equip;
      this.startChainsaw(equip);
    }
  }

  /**
   * 単発銃の狙い（2026-12-05 ユーザー）: 押している間、画面上の向き（右=+x・下=+y、長さ1で十分）から撃つ向きを決める。
   * ずらさずに離したら向いている方向へ撃つ。
   */
  setAimHoldScreenDir(sx, sy) {
    if (!this.aimHold && !this.sprayHeld) return;
    if (Math.hypot(sx, sy) < 0.3) return; // ずらしが小さいときは前の向きのまま（指を戻しても向きを保つ）
    const forward = this.cameraRig.groundForward();
    const right = this.cameraRig.groundRight();
    const x = right.x * sx - forward.x * sy;
    const z = right.z * sx - forward.z * sy;
    const length = Math.hypot(x, z) || 1;
    const dir = { x: x / length, z: z / length };
    if (this.aimHold) this.aimHold.dir = dir;
    else this.heldAimDir = dir;
  }

  /** 連射の銃を、三人称で撃ち続けている（押したまま指をずらすと heldAimDir の向きへ撃つ。2026-12-25 ユーザー） */
  get sprayHeld() {
    return firesWhileHeld(this.useHeld) && !this.fpAim?.eyeMode;
  }

  aimHoldDirection() {
    if (this.aimHold?.dir) return this.aimHold.dir;
    const angle = this.player.facingAngle;
    return { x: -Math.sin(angle), z: -Math.cos(angle) };
  }

  useButtonUp() {
    if (this.action?.pointerId === 'fp') this.fpTriggerUp();
    if (this.aimHold) {
      const hold = this.aimHold;
      this.aimHold = null;
      const entry = this.hotbar.selectedEntry;
      if (entry?.item === hold.item && !this.panels.isOpen) {
        const dir = hold.dir ?? this.aimHoldDirection();
        const position = this.player.position;
        if (hold.equip.type === 'bow') this.bowCharge = this.chargeOf(hold.equip, hold.startedAt);
        this.attackAt(hold.equip, { x: position.x + dir.x * hold.equip.range, z: position.z + dir.z * hold.equip.range });
      }
    }
    // 起爆装置: 短く押したら足元に爆薬を置く（長押しは updateActions で起爆済み）
    if (this.useHeld?.type === 'detonator' && !this.useHeldFired) this.placeCharge(this.useHeld);
    if (this.useHeld?.type === 'chainsaw') this.chainsaw.stop();
    this.useHeld = null;
    this.useHeldAction = null;
  }

  /** チェーンソーを動かし始める（押している間だけ回る） */
  startChainsaw(equip) {
    const result = this.chainsaw.start(equip);
    if (result.reason) this.hud.toast(result.reason, 'warn');
    this.hud.renderHotbar();
  }

  /** 毎フレーム: チェーンソーを押している間だけ回し、切り倒した結果を知らせる */
  updateChainsaw(deltaSeconds) {
    // 調べるキー（F・コントローラーの X）で回しているときは、離したら止める
    if (this.useHeldAction && !this.input.isHeld(this.useHeldAction)) this.useButtonUp();
    const entry = this.actionEntry();
    const equip = entry && this.hotbar.isAvailable(entry) ? this.hotbar.equipOf(entry) : null;
    const held = equip?.type === 'chainsaw' && (this.action?.equip === equip || this.useHeld === equip);
    if (!held && this.chainsaw.running) this.chainsaw.stop();
    // 押したまま次の木へ歩いたら、また回し始める（燃料・木がなければ何も言わずに待つ）
    if (held && !this.chainsaw.running && this.chainsaw.hasTargets(equip)
      && (this.chainsaw.fuelMJ > 0 || this.inventory.count(equip.fuel ?? 'solid_biofuel') > 0)) this.chainsaw.start(equip);
    const result = this.chainsaw.update(deltaSeconds);
    this.playerModel.setSawing?.(held, this.chainsaw.running);
    this.audio?.setLoop('chainsawLoop', this.chainsaw.running ? 1 : 0, this.chainsaw.loopRate ?? 1); // 回転の上がり下がりは soundHooks が決める
    // 燃料の残り（%）が変わったらホットバーの表示を直す
    if (equip?.type === 'chainsaw') {
      const shown = this.ammoText(entry);
      if (shown !== this.chainsawShown) { this.chainsawShown = shown; this.hud.renderHotbar(); }
    }
    if (!result) return;
    if (result.empty) this.hud.toast(`${this.data.itemName(equip?.fuel ?? 'solid_biofuel')}が切れました`, 'warn');
    else if (result.trees || result.grass || result.full) {
      const parts = [];
      if (result.trees) parts.push(`木を${result.trees}本切り倒しました（木材+${result.wood}）`);
      else if (result.wood) parts.push(`木材+${result.wood}`);
      if (result.grass) parts.push(this.grassText(result.grass, result.grassItems));
      if (result.full) parts.push('持ち物がいっぱいなので止めました（残りの木はそのままです）');
      this.hud.toast(parts.join('。'), result.full ? 'warn' : 'good');
    }
    this.hud.renderHotbar();
  }

  placeCharge(equip) {
    const result = this.detonator.place(equip);
    if (!result.ok) this.hud.toast(result.reason, 'warn');
    else if (result.count === 1) this.hud.toast(guideText('爆薬を足元に置きました。{attack} の長押しで起爆します'), 'good');
  }

  detonateCharges(equip) {
    const result = this.detonator.detonate(equip, this.loop.tickCount);
    if (!result.ok) {
      this.hud.toast(result.reason, 'warn');
      return;
    }
    const parts = [`爆薬${result.count}個を起爆しました`];
    if (result.trees) parts.push(`木を${result.trees}本倒しました（木材+${result.wood}）`);
    this.hud.toast(parts.join('。'), 'good');
  }

  /** ボタン攻撃の狙い: 射程内でいちばん近い相手。いなければ向いている方向 */
  autoAimPoint(equip) {
    const position = this.player.position;
    let best = null;
    for (const target of this.combat.targets()) {
      const distance = Math.hypot(target.center.x - position.x, target.center.z - position.z);
      if (distance <= equip.range + target.radius && (!best || distance < best.distance)) best = { target, distance };
    }
    if (best) return { x: best.target.center.x, z: best.target.center.z };
    // facingAngle はモデルの向き（正面 = -Z を回したもの）
    const angle = this.player.facingAngle;
    return { x: position.x - Math.sin(angle) * equip.range, z: position.z - Math.cos(angle) * equip.range };
  }

  /** 画面上の点を、照準の高さの水平面上の点にする */
  aimPointFrom(point) {
    if (!point) return null;
    // 空を指しているとき（近いカメラで見上げている間など）は、その方角の遠くを狙う
    const { origin, direction } = this.renderer.pointerRay(point.x, point.y);
    if (direction.y >= 0) return { x: origin.x + direction.x * 1000, z: origin.z + direction.z * 1000 };
    const height = this.playerFloor() + this.data.config.combat.aimHeight;
    const hit = this.renderer.pickPlanePoint(point.x, point.y, height || 0.0001);
    return hit ? { x: hit.x, z: hit.z } : null;
  }

  /** 画面の点の先にある足元の面の点（畑のマスを押したとき。狙いの aimPointFrom は銃の高さなので奥へずれる） */
  floorPointFrom(point) {
    const hit = this.renderer.pickPlanePoint(point.x, point.y, this.playerFloor() || 0.0001);
    return hit ? { x: hit.x, z: hit.z } : null;
  }

  attack(equip, screenPoint) {
    // 一人称（構え・一人称視点）の間は画面の中央へ撃つ・振る。銃の向きは fireShot が目線から決める
    if (this.fpAim?.eyeMode) {
      this.attackAt(equip, this.fpAim.groundAim(equip.range));
      return;
    }
    const aim = this.aimPointFrom(screenPoint);
    if (aim) this.attackAt(equip, aim);
  }

  /** aim（水平面上の点）へ向けて攻撃する */
  attackAt(equip, aim) {
    const tick = this.loop.tickCount;
    if (!this.combat.canAct(tick)) return;
    const position = this.player.position;
    const ground = this.playerFloor();
    const origin = { x: position.x, y: ground + this.data.config.combat.aimHeight, z: position.z };
    let angle = Math.atan2(aim.x - origin.x, aim.z - origin.z);
    this.player.faceTowards(normalizeAngle(angle + Math.PI), this.data.config.combat.facingHoldSeconds);
    if (equip.type === 'melee' || equip.type === 'thrust') {
      // キャラが振りかぶってから刃が通る瞬間（contact）に当たり判定と音を出す（2026-12-03）
      // 一人称の間はキャラが隠れているので、手前の剣・槍がキャラと同じ振り（heroWeapons の SLASHES）をして当たる瞬間を返す（2026-12-16）
      const fpContact = this.fpAim?.eyeMode ? this.fpAim.startSlash(this.hotbar.selectedEntry?.item, equip) : null;
      const delay = fpContact ?? this.playerModel.slash?.() ?? 0;
      const step = fpContact === null ? this.playerModel.currentSlash?.() : null;
      if (step?.clip) {
        this.player.faceTowards(normalizeAngle(angle + Math.PI), step.hold); // 踏み込む間は向きを変えない
        if (step.step) this.player.startLunge(Math.sin(angle), Math.cos(angle), step.step);
      }
      this.combat.setCooldown(tick, equip);
      this.pendingStrike = { equip, angle, due: performance.now() + delay * 1000 };
      if (delay <= 0) this.resolvePendingAttacks();
      return;
    }
    // 銃: リロード中は撃てない（ショットガンは1発でも込めてあれば、込めるのをやめて撃てる）。弾切れなら引き金のカチッという音だけ
    if (this.burst) return; // バーストの途中
    if (this.reloadState) {
      // 1発ずつ込める銃（ショットガン・リボルバー）は、1発でも入っていれば込めるのをやめて撃てる
      if (this.reloadState.perRound && this.ammoLeft(this.reloadState.item, equip) > 0) this.stopReload();
      else return;
    }
    if (equip.type === 'bow' && !this.hasSpareAmmo(equip)) {
      this.combat.setCooldown(tick, { cooldownSeconds: 0.3 });
      if (performance.now() - (this.dryHintAt ?? -1e9) > 3000) {
        this.dryHintAt = performance.now();
        this.hud.toast('矢がありません。装備製作台で作れます（鉄のロッド＋羽根）', 'warn');
      }
      return;
    }
    if (equip.magazine && this.ammoLeft(this.hotbar.selectedEntry?.item, equip) <= 0) {
      // 引き金を引くたびに1回だけ（押しっぱなしで鳴り続けない）
      if (this.dryFired) return;
      this.dryFired = true;
      if (equip.model && this.gunAudio) this.gunAudio.cue(equip, 'dryFire'); else this.audio?.play('dryFire');
      this.combat.setCooldown(tick, { cooldownSeconds: 0.3 });
      if (performance.now() - (this.dryHintAt ?? -1e9) > 3000) {
        this.dryHintAt = performance.now();
        const ammoName = equip.ammo ? this.data.itemName(equip.ammo) : '弾';
        if (!this.hasSpareAmmo(equip)) this.hud.toast(this.rangeAmmo ? '弾薬補給で弾を入れられます' : `${ammoName}がありません。組立機か装備製作台で作れます`, 'warn');
        else this.hud.toast(guideText('弾切れです。{reload} でリロードします'), 'warn');
      }
      return;
    }
    // 銃: 構えが上がりきる前なら、上がった瞬間に撃つ（最大 0.2 秒待つ）
    if (!this.fpAim?.firing && (this.playerModel.aimWeight ?? 1) < 0.8) {
      if (!this.pendingShot) this.pendingShot = { equip, aim, until: performance.now() + 200 };
      return;
    }
    this.fireShot(equip, aim);
  }

  /** 近接攻撃の始まる点（キャラの胸の高さ） */
  combatOrigin() {
    const { x, z } = this.player.position;
    return { x, y: this.playerFloor() + this.data.config.combat.aimHeight, z };
  }

  /** 銃で殴る・銃剣で突く: 狙っている方を向き、delay 秒後に当てる */
  startThrust(equip, delay) {
    const aim = this.fpAim.eyeMode ? this.fpAim.groundAim(equip.range)
      : (inputMode() === 'kb' && this.aimPointFrom(this.mousePoint)) || this.autoAimPoint(equip);
    const { x, z } = this.player.position;
    const angle = Math.atan2(aim.x - x, aim.z - z);
    this.useHeld = null;
    this.aimHold = null;
    this.pendingShot = null;
    this.player.faceTowards(normalizeAngle(angle + Math.PI), this.data.config.combat.facingHoldSeconds);
    this.combat.setCooldown(this.loop.tickCount, equip);
    this.pendingStrike = { equip, angle, due: performance.now() + delay * 1000 };
  }

  /** 振り・射撃の予約を、キャラの動きのタイミングで実行する（毎フレーム） */
  resolvePendingAttacks() {
    const now = performance.now();
    const strike = this.pendingStrike;
    if (strike && now >= strike.due) {
      this.pendingStrike = null;
      const position = this.player.position;
      const ground = this.playerFloor();
      const origin = { x: position.x, y: ground + this.data.config.combat.aimHeight, z: position.z };
      const readyTick = this.combat.readyTick;
      const struck = strike.equip.type === 'thrust'
        ? this.combat.thrust(origin, strike.angle, strike.equip, this.loop.tickCount)
        : this.combat.melee(origin, strike.angle, strike.equip, this.loop.tickCount);
      this.combat.readyTick = readyTick; // 次に振れる時刻は振り始めから数える
      this.events.emit('combat:attack', { equip: strike.equip, origin, hit: Boolean(struck) });
    }
    const shot = this.pendingShot;
    if (shot && ((this.playerModel.aimWeight ?? 1) >= 0.8 || now >= shot.until)) {
      this.pendingShot = null;
      this.fireShot(shot.equip, shot.aim);
    }
  }

  /**
   * 三人称の狙い: 体の胸の高さから angle の向きへの線と、その線の上に見える相手（画面で重なって見えるか。仕様8-6）。
   * 相手がいれば高さをその中心に合わせる。seen は見えている物までの距離
   */
  bodySight(equip, angle) {
    const eye = this.combatOrigin();
    const { range } = equip;
    const end = { x: eye.x + Math.sin(angle) * range, y: eye.y, z: eye.z + Math.cos(angle) * range };
    const hit = this.renderer.effects.screenHitTest(eye, end, this.combat.targets(), this.data.config.combat.hitTolerancePx);
    const to = hit ? hit.target.center : end;
    const seen = Math.hypot(to.x - eye.x, to.y - eye.y, to.z - eye.z) * (hit ? 1 : this.factory.shotReach(eye, end));
    return { eye, target: hit?.target ?? null, seen, ...(hit ? { angle: Math.atan2(to.x - eye.x, to.z - eye.z), pitch: Math.atan2(to.y - eye.y, Math.hypot(to.x - eye.x, to.z - eye.z)) } : { angle, pitch: 0 }) };
  }

  /** 銃・弓を撃つ: 銃口から弾・矢を飛ばす（仕様 #829）。当たりは飛んだ先で決まる（combat.js の Projectiles） */
  fireShot(equip, aim) {
    const tick = this.loop.tickCount;
    const fp = this.fpAim?.firing ? this.fpAim : null;
    const deg = Math.PI / 180;
    let charge = 1;
    if (equip.type === 'bow') {
      // 弓（1.0.0 仕様 7.7）: 引き絞った時間で飛ぶ距離と威力が決まる。矢を1本使う
      charge = this.bowCharge ?? 1;
      this.bowCharge = null;
      equip = { ...equip, range: this.bowRange(equip, charge), damage: Math.max(1, Math.round(equip.damage * (0.4 + 0.6 * charge))) };
      this.takeAmmo(equip, 1);
      this.hud.renderHotbar();
    }
    const pellets = equip.type === 'shotgun' ? equip.pellets ?? 8 : 0;
    let shot;
    if (fp) {
      // 一人称: 目から画面の中央の向きへ狙う。構えているときは精度（ADS）のばらつき、構えずに撃つときは腰だめのばらつき。動いていると広がる
      const moving = this.player.horizontalSpeed > 0.3 ? 1 : 0;
      const spread = fp.active
        ? (equip.spreadAds ?? (equip.spreadDegrees ?? 0) * 0.5) * (1 + moving * (0.5 + (equip.adsMoveSpread ?? 0)))
        : (equip.spreadHip ?? equip.spreadDegrees ?? 0) * (1 + moving * 0.5);
      const sight = fp.hitScan(fp.direction(), equip.range, this.combat.targets());
      const center = fp.spreadOffset(spread);
      shot = {
        eye: fp.eye(),
        muzzle: fp.muzzle(),
        seen: sight.distance,
        lead: inputMode() === 'touch' ? sight.target : null, // 狙いの補助はスマホと三人称だけ
        dirs: pellets
          ? Array.from({ length: pellets }, () => fp.spreadDirection((equip.pelletSpread ?? 10) * 0.5, center))
          : [fp.direction(center.yaw, center.pitch)],
      };
    } else {
      const position = this.player.position;
      let angle = Math.atan2(aim.x - position.x, aim.z - position.z);
      this.player.faceTowards(normalizeAngle(angle + Math.PI), this.data.config.combat.facingHoldSeconds);
      angle += (Math.random() * 2 - 1) * (equip.spreadHip ?? equip.spreadDegrees ?? 0) * (pellets ? 0.5 : 1) * deg;
      const sight = this.bodySight(equip, angle);
      const { eye } = sight;
      const toward = (yaw, pitch) => ({ x: Math.sin(yaw) * Math.cos(pitch), y: Math.sin(pitch), z: Math.cos(yaw) * Math.cos(pitch) });
      const fan = (equip.pelletSpread ?? 10) * deg;
      shot = {
        eye,
        muzzle: this.playerModel.muzzle?.() ?? { x: eye.x + Math.sin(angle) * 0.4, y: eye.y, z: eye.z + Math.cos(angle) * 0.4 },
        seen: sight.seen,
        // 三人称の弓は上へずらして狙えないので、狙った線の上に相手がいれば、その距離まで高さを合わせる（2026-12-30 ユーザー決定）
        ...(equip.type === 'bow' && sight.target ? { zero: sight.seen } : {}),
        lead: sight.target,
        // ショットガンは粒を扇状に撃つ範囲攻撃（2026-12-05 ユーザー「ショットガンは範囲」）
        dirs: pellets
          ? Array.from({ length: pellets }, (_, i) => toward(sight.angle + ((i + 0.5) / pellets - 0.5) * fan + (Math.random() - 0.5) * (fan / pellets), sight.pitch))
          : [toward(sight.angle, sight.pitch)],
      };
    }
    this.combat.setCooldown(tick, equip);
    this.projectiles.fire({ equip, charge, ...shot });
    if (!fp && equip.type !== 'bow') this.renderer.effects.muzzleFlash(shot.muzzle, shot.dirs[0]);
    this.events.emit('combat:attack', { equip, origin: shot.eye });
    const item = this.hotbar.selectedEntry?.item;
    if (fp) fp.kick(equip);
    else {
      this.playerModel.fire?.();
      // ボルトアクションは撃つたびにボルト、ポンプ式はポンプを操作する（音はキャラの動きから）
      if (equip.boltAction || equip.leverAction || equip.pumpAction) this.playerModel.cock?.();
    }
    if (equip.magazine && item) this.spendRound(item, equip);
    if (!fp || equip.type !== 'bow') this.afterShot(equip, pellets ? null : aim);
  }

  /**
   * 撃ったあと（銃とサイトの置き換え 2026-12-10）:
   * - 発砲の音で、気づかれる距離（マズルで変わる。何も付けないと60マス）の中の家畜が逃げ、敵は寄ってくる
   * - バースト（SCR-17）は1回引くと3発。残りの弾はレートの間隔で続けて撃つ
   */
  afterShot(equip, aim) {
    const position = this.player.position;
    this.farm?.animals?.hearShot?.(position, equip.noticeRange ?? 60);
    this.enemies.hearSound(position, equip.noticeRange ?? 60);
    if (equip.fireMode !== 'burst') return;
    if (this.burst?.equip === equip) {
      this.burst.left -= 1;
      if (this.burst.left <= 0) {
        this.burst = null;
        this.combat.setCooldown(this.loop.tickCount, { cooldownSeconds: equip.burstGapSeconds ?? 0.35 });
      } else this.burst.next = performance.now() + equip.cooldownSeconds * 1000;
      return;
    }
    this.burst = { equip, aim, left: (equip.burst ?? 3) - 1, next: performance.now() + equip.cooldownSeconds * 1000 };
  }

  /** バーストの続きの弾（毎フレーム） */
  updateBurst() {
    const burst = this.burst;
    if (!burst) return;
    const entry = this.hotbar.selectedEntry;
    const equip = entry ? this.hotbar.equipOf(entry) : null;
    if (equip !== burst.equip || this.reloadState) { this.burst = null; return; }
    if (performance.now() < burst.next) return;
    if (this.ammoLeft(entry.item, equip) <= 0) {
      this.burst = null;
      this.combat.setCooldown(this.loop.tickCount, { cooldownSeconds: equip.burstGapSeconds ?? 0.35 });
      return;
    }
    this.fireShot(equip, burst.aim ?? this.autoAimPoint(equip));
  }

  /** 手持ちから弾を取る（クリエイティブでは減らない）。取れた数を返す */
  takeAmmo(equip, count) {
    if (!equip.ammo) return count;
    if (this.creative) return count;
    if (this.rangeAmmo) return equip.type === 'bow' ? count : Math.min(count, this.inventory.count(equip.ammo)); // 射撃場の中では減らない
    return this.inventory.remove(equip.ammo, count);
  }

  stopReload() {
    if (!this.reloadState) return;
    this.reloadState = null;
    this.playerModel.reload?.(0);
    this.hud.renderHotbar();
  }

  /** 弾倉の残り（初めて使う銃は満タン） */
  ammoLeft(item, equip) {
    if (!item || !equip?.magazine) return Infinity;
    // 作った直後は空（1.0.0 仕様 6.5: 作成後すぐに弾が込められている仕様を廃止。リロードで込める）
    if (!this.ammo.has(item)) this.ammo.set(item, 0);
    return this.ammo.get(item);
  }

  /** ホットバーの表示用: 「24/30」やリロード中 */
  ammoText(entry) {
    const equip = entry?.item ? this.hotbar.equipOf(entry) : null;
    if (equip?.type === 'chainsaw') {
      const fuel = this.chainsaw.fuelStatus(equip);
      return `燃料${Math.round(fuel.level * 100)}%・予備${fuel.spare}`;
    }
    if (!equip?.magazine) return '';
    if (this.reloadState?.item === entry.item) return 'リロード中';
    return `${this.ammoLeft(entry.item, equip)}/${equip.magazine}`;
  }

  /** いま選んでいる銃がリロードできるか（コントローラーの X をリロードにするかどうか） */
  canReload() {
    if (!this.panels || !this.hotbar) return false; // 起動中（画面の組み立て中）
    const entry = this.actionEntry();
    const equip = entry && this.hotbar.isAvailable(entry) ? this.hotbar.equipOf(entry) : null;
    return Boolean(equip?.magazine);
  }

  /** 持っている銃（射撃モードを切り替えられる物だけ。無ければ null） */
  selectiveGun() {
    if (!this.panels || !this.hotbar) return null; // 起動中（画面の組み立て中）
    const entry = this.actionEntry();
    return entry && this.hotbar.isAvailable(entry) && this.gunsmith.isGun(entry.item) && this.gunsmith.fireModes(entry.item).length > 1 ? entry.item : null;
  }

  /** 射撃モードを切り替える（B・構えている間の十字キー→・スマホの「モード」ボタン。2026-12-25） */
  switchFireMode() {
    const item = this.selectiveGun();
    if (!item) return;
    this.gunsmith.cycleFireMode(item);
    // 押したままでも、前のモードの続きは撃たない
    this.burst = null;
    this.useHeld = null;
    this.aimHold = null;
    this.action = null;
    this.pendingShot = null;
    this.gunAudio?.cue(this.hotbar.equipOf(this.hotbar.selectedEntry), 'hammer');
    this.hud.renderHotbar();
  }

  /** リロード（R・コントローラーの X・スマホのリロードボタン） */
  reloadWeapon() {
    const entry = this.actionEntry();
    const equip = entry && this.hotbar.isAvailable(entry) ? this.hotbar.equipOf(entry) : null;
    if (!equip?.magazine || this.reloadState || this.gunMelee.busy) return;
    if (this.ammoLeft(entry.item, equip) >= equip.magazine) return;
    // 弾は作る（2026-12-05 ユーザー）。手持ちに弾がなければ込められない
    if (!this.hasSpareAmmo(equip)) {
      this.hud.toast(this.rangeAmmo ? '弾薬補給で弾を入れられます' : `${this.data.itemName(equip.ammo)}がありません。組立機か装備製作台で作れます`, 'warn');
      return;
    }
    this.burst = null;
    this.pendingShot = null;
    const style = equip.reloadStyle ?? 'mag';
    const empty = this.ammoLeft(entry.item, equip) <= 0; // 撃ち切った（薬室が空）ときだけ、込めた後に初弾を送る動きをする
    if (PER_ROUND.has(style)) {
      // 1発ずつ込める（銃とサイトの置き換え 2026-12-10）: 構えを解く → 1発ずつ（1発ごとに区切り、途中で撃てる）→ 撃てる状態にする
      //   ポンプ式はポンプを後ろ→前、セミオートはボルトハンドルを引く、リボルバーはシリンダーを振り出して空薬莢を落としてから込め、最後に戻す
      const open = equip.openSeconds ?? 0.3;
      const per = equip.perRoundSeconds ?? 0.5;
      const missing = equip.magazine - this.ammoLeft(entry.item, equip);
      const have = this.creative || !equip.ammo ? missing : Math.min(missing, this.inventory.count(equip.ammo));
      const now = performance.now();
      this.reloadState = { item: entry.item, equip, style, empty, perRound: per, phase: 'open', startedAt: now, rounds: 0, planned: have, until: now + open * 1000 };
      this.playerModel.reload?.(open + per * have + (equip.closeSeconds ?? 0.4), { style, perRound: per, open, count: have });
      this.hud.renderHotbar();
      return;
    }
    // マガジン交換・AK式・ボルト＋マガジン・中折れ: まとめて込める
    const seconds = equip.reloadSeconds ?? 2;
    const now = performance.now();
    this.reloadState = { item: entry.item, equip, style, empty, phase: 'full', startedAt: now, until: now + seconds * 1000 };
    this.playerModel.reload?.(seconds, { style });
    this.hud.renderHotbar();
  }

  /** 毎フレーム: 照準線の表示と、連射 */
  updateActions() {
    const entry = this.actionEntry();
    const equip = entry && this.hotbar.isAvailable(entry) ? this.hotbar.equipOf(entry) : null;
    const weapon = equip && !['food', 'seed', 'scanner', 'chainsaw', 'tool', 'feed'].includes(equip.type) ? equip : null;
    if (!weapon) { this.pendingStrike = null; this.pendingShot = null; }
    // リロード: 終われば満タン。別の物に持ち替えたら取りやめ
    if (this.reloadState) {
      if (entry?.item !== this.reloadState.item) {
        this.reloadState = null;
        this.playerModel.reload?.(0);
        this.hud.renderHotbar();
      } else if (performance.now() >= this.reloadState.until) {
        const state = this.reloadState;
        const left = this.ammoLeft(state.item, state.equip);
        const now = performance.now();
        if (state.perRound) {
          if (state.phase === 'open') {
            // 構えを解いた（リボルバーはシリンダーを振り出して空薬莢を落とした）。ここから1発ずつ
            state.phase = 'round';
            state.phaseAt = now;
            state.until = now + state.perRound * 1000;
            if (state.style === 'cylinder') this.gunAudio?.cue(state.equip, 'magOut');
          } else if (state.phase === 'round') {
            // 1発込めて、まだ入るなら次の1発。入らなければ撃てる状態にする（ポンプ・ボルトハンドル・シリンダーを戻す）
            const got = this.takeAmmo(state.equip, 1);
            if (got > 0) {
              this.ammo.set(state.item, left + 1);
              state.rounds += 1;
              this.gunAudio?.cue(state.equip, 'shellLoad');
            }
            const more = got > 0 && left + 1 < state.equip.magazine && this.hasSpareAmmo(state.equip);
            if (more) state.until = now + state.perRound * 1000;
            else {
              state.phase = 'close';
              state.phaseAt = now;
              state.until = now + (state.equip.closeSeconds ?? 0.4) * 1000;
            }
          } else {
            const chambers = state.empty || !['lever', 'tube_pump', 'tube_semi'].includes(state.style);
            if (chambers) this.gunAudio?.cue(state.equip, state.style === 'cylinder' || state.style === 'gate' ? 'hammer' : state.style === 'lever' ? 'leverCycle' : 'boltRelease');
            this.stopReload();
          }
        } else {
          const got = this.takeAmmo(state.equip, state.equip.magazine - left);
          this.ammo.set(state.item, left + got);
          this.reloadState = null;
        }
        this.hud.renderHotbar();
      }
    }
    if (!this.action && !this.useHeld && !this.burst) this.dryFired = false;
    this.resolvePendingAttacks();
    this.updateBurst();
    // 連射の音は1発ずつ（soundHooks → gunAudio。2026-12-16 以前のループ音は廃止）
    // 銃は押している間・撃つ直前に構える
    const gun = weapon && (weapon.type === 'single' || weapon.type === 'auto' || weapon.type === 'shotgun' || weapon.type === 'bow');
    if (this.aimHold && this.aimHold.equip !== weapon) this.aimHold = null;
    const drawing = weapon?.type === 'bow' ? this.aimHold ?? this.action : null; // 弓は引き絞りに合わせて弦を引く
    this.playerModel.setAiming?.(Boolean(gun && (this.action || this.useHeld || this.pendingShot || this.aimHold)), drawing ? this.chargeOf(weapon, drawing.startedAt) : this.pendingShot ? this.bowCharge ?? 0 : 0);
    if (this.aimHold) {
      // 押している間: 撃つ向きの線を出し、その向きを向く
      const dir = this.aimHoldDirection();
      const position = this.player.position;
      const origin = { x: position.x, y: this.playerFloor() + this.data.config.combat.aimHeight, z: position.z };
      const reach = weapon.type === 'bow' ? this.bowRange(weapon, this.chargeOf(weapon, this.aimHold.startedAt)) : weapon.range;
      this.renderer.effects.showAim(origin, { x: origin.x + dir.x * reach, z: origin.z + dir.z * reach }, true);
      if (this.aimHold.dir) this.player.faceTowards(normalizeAngle(Math.atan2(dir.x, dir.z) + Math.PI), this.data.config.combat.facingHoldSeconds);
      return;
    }
    if (this.sprayHeld && weapon === this.useHeld && this.heldAimDir) {
      // 連射: 指をずらしたら、その向きへ撃ち続ける（ずらすまでは近くの標的へ自動で狙う）
      const { x, z } = this.player.position;
      const aim = { x: x + this.heldAimDir.x * weapon.range, z: z + this.heldAimDir.z * weapon.range };
      this.renderer.effects.showAim({ x, y: this.playerFloor() + this.data.config.combat.aimHeight, z }, aim, true);
      this.player.faceTowards(normalizeAngle(Math.atan2(this.heldAimDir.x, this.heldAimDir.z) + Math.PI), this.data.config.combat.facingHoldSeconds);
      this.attackAt(weapon, aim);
      return;
    }
    const holdSeconds = (equip) => (equip.holdSeconds ?? 0.45) * 1000;
    if (this.useHeld && weapon === this.useHeld && weapon.type === 'detonator') {
      if (!this.useHeldFired && performance.now() - this.useHeldSince >= holdSeconds(weapon)) {
        this.useHeldFired = true;
        this.detonateCharges(weapon);
      }
    } else if (this.useHeld && weapon === this.useHeld) this.attackAt(weapon, this.autoAimPoint(weapon));
    else if (!(this.useHeld?.type === 'chainsaw' && this.useHeld === equip)) this.useHeld = null;
    // 起爆装置をクリック（タップ）で長押ししたとき
    if (this.action?.equip.type === 'detonator' && !this.action.fired && performance.now() - this.action.startedAt >= holdSeconds(this.action.equip)) {
      this.action.fired = true;
      this.detonateCharges(this.action.equip);
    }
    if (!weapon) {
      // チェーンソーは押している間（action）を updateChainsaw が使う
      if (this.action?.equip.type !== 'chainsaw' || this.action.equip !== equip) this.action = null;
      this.renderer.effects.showAim(null);
      return;
    }
    // 起爆装置は足元に置くので、狙いの線は出さない
    if (weapon.type === 'detonator') {
      this.renderer.effects.showAim(null);
      return;
    }
    // 構えている（一人称）間: 狙いの線は出さない（照準は画面の中央）。ライフルは押している間撃ち続ける
    // 一人称視点で銃・弓以外（剣など）を持っているときも、地面の狙いの輪は出さない（向いている方へ振る）
    if (this.fpAim?.eyeMode) {
      this.renderer.effects.showAim(null);
      if (this.fpAim.firing && this.action?.pointerId === 'fp' && firesWhileHeld(weapon)) this.attack(weapon, null);
      return;
    }
    const screenPoint = this.action?.point ?? (this.touch.enabled ? null : this.mousePoint);
    const aim = this.aimPointFrom(screenPoint);
    if (!aim) {
      this.renderer.effects.showAim(null);
      return;
    }
    const position = this.player.position;
    const ground = this.playerFloor();
    const origin = { x: position.x, y: ground + this.data.config.combat.aimHeight, z: position.z };
    const dx = aim.x - origin.x;
    const dz = aim.z - origin.z;
    const length = Math.hypot(dx, dz) || 1;
    const maxReach = weapon.type === 'bow' ? this.bowRange(weapon, this.action ? this.chargeOf(weapon, this.action.startedAt) : 0) : weapon.range;
    const reach = weapon.type === 'bow' ? maxReach : Math.min(length, maxReach);
    this.renderer.effects.showAim(origin, { x: origin.x + (dx / length) * reach, z: origin.z + (dz / length) * reach }, Boolean(this.action));
    // 銃を構えている間は狙う方向を向く
    if (this.action && gun) this.player.faceTowards(normalizeAngle(Math.atan2(dx, dz) + Math.PI), this.data.config.combat.facingHoldSeconds);
    if (this.action && firesWhileHeld(weapon)) this.attack(weapon, this.action.point);
  }

  /** 画面の point にある操作の対象（設備・鉱床・畑のマス・家畜など。なければ null） */
  targetAtPointer(point) {
    const picked = this.renderer.pickObject(point.x, point.y, pickFilter(this)); // 今の道具で選べない物は当たらない
    const candidates = [...this.targeting.candidates, ...this.findInteractionCandidates(toolGroups(this))];
    const key = picked ? pickKey(picked, this.factory) : this.farmKeyAt(point); // 畑のマス・家畜は地面の点から探す
    let target = key ? candidates.find((c) => c.key === key) : null;
    if (!target && picked) target = this.targetFromPick(picked);
    return target;
  }

  targetFromPick(picked) {
    const position = this.player.position;
    if (picked.pickType === 'node') {
      const node = this.factory.resourceNodes.get(picked.nodeId) ?? this.layout.world?.caves?.nodeById(picked.nodeId);
      if (!node || !this.caveExplorer.canReach({ node }) || this.factory.minerOnNode(node.id)) return null;
      if (this.data.items.get(node.resource)?.category === 'fluid') {
        this.hud.toast(`${this.data.itemName(node.resource)}の源です（${node.purity === 'high' ? '高' : node.purity === 'low' ? '低' : '通常'}純度）。${node.resource === 'water' ? '抽出機' : '抽出機か原油抽出機'}を置いてくみ上げます`);
        return null;
      }
      return { kind: 'node', node, distance: Math.hypot(node.x + 1 - position.x, node.z + 1 - position.z) - 0.6, range: this.data.config.manualMining.range };
    }
    if (picked.pickType === 'tree') {
      const tree = this.trees.get(picked.treeId);
      if (!tree || this.cutTrees.has(tree.id)) return null;
      return { kind: 'node', node: tree, distance: Math.hypot(tree.x + 0.5 - position.x, tree.z + 0.5 - position.z) - 0.5, range: this.data.config.manualMining.range };
    }
    if (picked.pickType === 'grass') {
      const grass = this.grasses.get(picked.grassId);
      return grass && this.canPickGrass(grass) ? this.grassTarget(grass) : null;
    }
    if (picked.pickType === 'train') {
      const train = this.rail.trains.get(picked.trainId);
      return train ? { kind: 'trainPanel', train, distance: 0, range: Infinity } : null;
    }
    if (picked.pickType === 'vehicle') {
      const vehicle = this.vehicles.vehicles.get(picked.vehicleId);
      if (!vehicle) return null;
      return { kind: 'vehiclePanel', vehicle, distance: Math.max(0, Math.hypot(vehicle.x - position.x, vehicle.z - position.z) - 1.2), range: this.data.config.player.interactRange * 1.5 };
    }
    if (picked.pickType === 'building') {
      const building = this.factory.buildings.get(picked.buildingId);
      if (!building) return null;
      const def = this.data.buildings.get(building.typeId);
      const rect = interactionRect(def, building);
      const dx = Math.max(rect.x - position.x, 0, position.x - (rect.x + rect.width));
      const dz = Math.max(rect.z - position.z, 0, position.z - (rect.z + rect.depth));
      return { kind: def.kind === 'hub' ? 'hub' : 'building', building, distance: Math.hypot(dx, dz), range: this.data.config.player.interactRange };
    }
    return null;
  }

  /** フレーム単位の入力処理 */
  handleFrameInput(deltaSeconds) {
    const input = this.input;
    this.player.crouchHeld = false; // 歩いて操作している間だけ、下で入れる
    const rig = this.cameraRig;
    this.gamepad?.update(deltaSeconds);

    if (input.wasPressed('perf')) {
      this.hud.showPerf = !this.hud.showPerf;
      this.settings.set('showPerf', this.hud.showPerf);
    }

    // 一時停止（#734）: 止めている間は、画面（オプションなど）を閉じる・再開するだけ
    if (this.pause.paused) {
      this.moveDirection = { x: 0, z: 0 };
      this.wantsDash = false;
      this.driveControls = { throttle: 0, steer: 0, brake: true };
      if (this.touch?.editing) return;
      if (this.panels.isOpen) {
        if (input.wasPressed('cancel')) this.panels.close();
      } else if (input.wasPressed('cancel') || input.wasPressed('pause')) this.pause.resume();
      return;
    }
    if (input.wasPressed('pause') && this.pause.pause()) return;

    // 着陸シーン中（1.0.0 段階7b）: 操作を止める（ハッチから出て歩く動きだけシーンが渡す）
    if (this.landing?.blocksInput) {
      this.moveDirection = { ...this.landing.moveDirection };
      this.wantsDash = false;
      this.driveControls = { throttle: 0, steer: 0, brake: true };
      if (input.wasPressed('cancel')) this.landing.skip();
      return;
    }

    // ベンチマークのコースを歩いている間（2026-12-10）: 手の操作の代わりに、道に沿った向きで主人公を歩かせる
    if (this.benchmark?.walking) {
      this.moveDirection = { ...this.benchmark.moveDirection };
      this.wantsDash = false;
      this.driveControls = { throttle: 0, steer: 0, brake: true };
      return;
    }

    // 緊急停止中（仕様24-4）: ダイアログの操作だけ受け付ける
    if (this.loadGuard.paused) {
      this.moveDirection = { x: 0, z: 0 };
      this.driveControls = { throttle: 0, steer: 0, brake: true };
      return;
    }

    // 工場を見渡している間: 見る場所と距離を変えるだけ（主人公・乗り物は止める）
    if (this.overview.active) {
      this.moveDirection = { x: 0, z: 0 };
      this.wantsDash = false;
      this.driveControls = { throttle: 0, steer: 0, brake: true };
      this.overview.update(deltaSeconds);
      return;
    }

    // 採掘中: Esc で中断、Space でも拍を取れる
    if (this.mining.active) {
      if (input.wasPressed('cancel')) this.stopMining();
      if (input.wasPressed('jump')) this.mining.press();
      this.moveDirection = { x: 0, z: 0 };
      return;
    }

    // パネル表示中
    if (this.panels.isOpen) {
      this.driveControls = { throttle: 0, steer: 0, brake: true };
      if (input.wasPressed('cancel') || input.wasPressed('inventory') && this.panels.current.kind === 'inventory'
        || input.wasPressed('sonar') && this.panels.current.kind === 'sonar'
        || input.wasPressed('map') && this.panels.current.kind === 'map') this.panels.close();
      // 作業台: Space で製作ボタンの押しっぱなしを切り替え
      else if (input.wasPressed('jump') && this.panels.benchCraft) this.panels.benchCraft.toggleHolding();
      this.moveDirection = { x: 0, z: 0 };
      return;
    }

    // マップ（1.0.0）: M キー。開いている間は M でも閉じる（上のパネル表示中の処理）
    if (input.wasPressed('map')) {
      this.panels.open('map');
      this.moveDirection = { x: 0, z: 0 };
      return;
    }
    if (input.wasPressed('view')) this.fpAim?.toggleView(); // 一人称視点 ⇔ 三人称視点（2026-12-10）
    if (input.wasPressed('cameraLeft')) rig.rotate(-1); // 画面右上の回転ボタン（十字キーからは外した。2026-12-05）
    if (input.wasPressed('cameraRight')) rig.rotate(1);
    if (input.wasPressed('zoomIn')) rig.zoomBy(-2);
    if (input.wasPressed('zoomOut')) rig.zoomBy(2);
    const zoomScale = input.consumeZoomScale(); // Ctrl+ホイール・ピンチ
    if (zoomScale !== 1) rig.zoomScale(zoomScale);
    const slide = input.consumeTwoFingerSlide(); // 建築中の移動（スマホ。#744）

    const move = input.moveVector();
    const straight = straightenMove(move); // 歩くときは、スティックの小さな角度のずれを無視する（#741）

    // 旅客列車に乗っている間: 降りる（乗り降りのキー）・持ち物・ソナー・ズームだけ
    if (this.riding) {
      if (input.wasPressed('cancel')) {
        this.panels.open('options');
        return;
      }
      if (input.wasPressed('vehicle')) {
        this.exitTrain();
        return;
      }
      if (input.wasPressed('interact')) this.hud.toast(guideText('{exitVehicle} で降ります'));
      const ridingTrain = this.rail.trains.get(this.riding);
      if (this.trainDriving && ridingTrain) {
        // 列車の手動運転: アクセル W/↑・ブレーキ S/↓（止まっているときに押すと向きを変える）・分岐の選択 A D/← →
        const pad = this.touch.driveInput();
        const gamepad = this.gamepad?.drive ?? { throttle: 0, steer: 0 };
        const forward = (input.isHeld('moveUp') ? 1 : 0) + Math.max(0, pad.throttle) + Math.max(0, gamepad.throttle);
        const back = input.isHeld('moveDown') || pad.throttle < 0 || gamepad.throttle < 0;
        const steer = (input.isHeld('moveRight') ? 1 : 0) - (input.isHeld('moveLeft') ? 1 : 0) + pad.steer + gamepad.steer;
        if (back && !this.trainBackLatch && (ridingTrain.speed ?? 0) < 0.05) {
          if (this.rail.reverseTrain(ridingTrain)) this.hud.toast('列車の向きを変えました', 'good');
          else if (ridingTrain.gauge === 2 && (ridingTrain.speed ?? 0) < 0.05) this.hud.toast('動力車が先頭だけなので後ろへは走れません（最後尾にも動力車をつなぐと双方向に走れます）', 'warn');
        }
        this.trainBackLatch = back;
        ridingTrain.control = { throttle: Math.min(1, forward), steer: Math.max(-1, Math.min(1, steer)), brake: back || input.isHeld('jump') };
        if (forward > 0 && ridingTrain.powerState !== 'on' && performance.now() - (this.fuelWarnAt ?? -1e9) > 4000) {
          this.fuelWarnAt = performance.now();
          this.hud.toast(this.rail.noPowerText(ridingTrain), 'warn');
        }
      }
      if (input.wasPressed('inventory')) this.panels.toggle('inventory');
      if (input.wasPressed('sonar')) this.panels.open('sonar');
      const wheel = input.consumeWheel();
      if (wheel) rig.zoomBy(wheel * 1.5);
      this.moveDirection = { x: 0, z: 0 };
      return;
    }

    // 運転中: 車両専用の操作（キャラクター操作とは別。仕様17-1）
    if (this.driving) {
      // Esc はオプション（2026-12-03 ユーザー指示）。乗るのも降りるのも同じ「乗り降り」のキー（初期は E。#693）
      if (input.wasPressed('cancel')) {
        this.panels.open('options');
        return;
      }
      if (input.wasPressed('vehicle')) {
        this.exitVehicle();
        return;
      }
      if (input.wasPressed('interact')) this.hud.toast(guideText('{exitVehicle} で降ります'));
      if (input.wasPressed('inventory')) this.panels.toggle('inventory');
      if (input.wasPressed('sonar')) this.panels.open('sonar'); // ソナーは運転中も使える
      const wheel = input.consumeWheel();
      if (wheel) rig.zoomBy(wheel * 1.5);
      // アクセル（W/↑・画面のアクセル）、ブレーキ（S/↓・画面のブレーキ。止まると後退）、ハンドル（A/D・←→）。Space は強いブレーキ
      const pad = this.touch.driveInput();
      const gamepad = this.gamepad?.drive ?? { throttle: 0, steer: 0 }; // コントローラー: RT アクセル・LT ブレーキ・左スティック ハンドル
      const clamp = (value) => Math.max(-1, Math.min(1, value));
      const axis = (plus, minus) => (input.isHeld(plus) ? 1 : 0) - (input.isHeld(minus) ? 1 : 0); // 斜め入力でもアクセルを弱めない
      this.driveControls = { throttle: clamp(axis('moveUp', 'moveDown') + pad.throttle + gamepad.throttle), steer: clamp(axis('moveRight', 'moveLeft') + pad.steer + gamepad.steer), brake: input.isHeld('jump') };
      // 燃料切れでアクセルを踏んだら、どうすればよいかを知らせる（何度も出さない）
      const vehicle = this.vehicles.vehicles.get(this.driving);
      if (vehicle?.outOfFuel && this.driveControls.throttle !== 0 && performance.now() - (this.fuelWarnAt ?? -1e9) > 4000) {
        this.fuelWarnAt = performance.now();
        this.hud.toast('燃料がありません。積み荷の画面で燃料を入れるか、トラックターミナルの横に止めて給油してください', 'warn');
        this.audio?.play('error');
      }
      this.moveDirection = { x: 0, z: 0 };
      return;
    }

    // 建築モード
    if (this.buildMode.active) {
      if (input.wasPressed('cancel') && this.buildMode.cancelLine()) return;
      if (input.wasPressed('build') || input.wasPressed('cancel')) {
        this.buildMode.exit();
        return;
      }
      if (input.wasPressed('rotate')) this.buildMode.rotate();
      if (input.wasPressed('remove')) this.buildMode.toggleRemoveMode();
      if (input.wasPressed('levelUp')) this.buildMode.changeLevel(1);
      if (input.wasPressed('levelDown')) this.buildMode.changeLevel(-1);
      if (input.wasPressed('liftMode')) this.buildMode.toggleLiftMode();
      if (input.wasPressed('slide')) this.buildMode.cycleCurveMode(); // C: ベルトのカーブ（建築中はスライドしない）
      const digit = input.consumeDigit();
      if (digit > 0) {
        const def = this.buildMode.typesInCategory()[digit - 1];
        if (def && this.factory.isUnlocked(def.id)) this.buildMode.select(def.id);
      }
      const wheel = input.consumeWheel();
      if (wheel) rig.zoomBy(wheel * 1.5);
      if (this.fpAim?.eyeMode) {
        // 一人称視点の建築（2026-12-16）: 見る場所は動かさず、キャラが歩く（置き場所は画面の中央）
        this.buildMode.focus.copyFrom(this.player.position);
        this.buildMode.updateFrame(deltaSeconds, { x: 0, y: 0 });
        const forward = rig.groundForward();
        const right = rig.groundRight();
        // スマホは2本指を置いた所からずらした向きへ歩く（建築中はスティックを出さない。#744）
        const stick = input.twoFingerStick();
        const walk = stick ? straightenMove(stick) : straight;
        this.moveDirection = { x: forward.x * walk.y + right.x * walk.x, z: forward.z * walk.y + right.z * walk.x };
        return;
      }
      this.buildMode.slideView(slide);
      this.buildMode.updateFrame(deltaSeconds, move);
      this.moveDirection = { x: 0, z: 0 };
      return;
    }

    // 通常プレイ: Esc でオプションを開く（2026-12-03 ユーザー指示）
    if (input.wasPressed('cancel')) {
      this.panels.open('options');
      return;
    }
    if (input.wasPressed('build')) {
      this.toggleBuildMode();
      return;
    }
    if (input.wasPressed('inventory')) this.panels.toggle('inventory');
    // ソナー: アイテムではなく、いつでも使える常備機能（2026-12-03 ユーザー指示。N・コントローラー・スマホのソナーボタン）
    if (input.wasPressed('sonar')) {
      this.panels.open('sonar');
      return;
    }
    // 乗り降り（E）と調べる・実行（F）は別のキー（2026-12-03 ユーザー指示）
    const target = this.interactionTarget;
    const rideKinds = ['vehicle', 'train', 'trainDrive'];
    if (input.wasPressed('vehicle') && rideKinds.includes(target?.kind)) this.interact();
    else if (input.wasPressed('interact')) {
      if (rideKinds.includes(target?.kind) && !input.wasPressed('vehicle')) this.hud.toast(guideText('{vehicle} で乗ります'));
      // チェーンソーを持っていて、選んでいる施設が無ければ、押している間チェーンソーで周りをまとめて切る
      else if (!target && this.selectedChainsaw()) this.holdChainsawWith('interact');
      else this.interactButton();
    }
    if (input.wasPressed('reload')) this.reloadWeapon();
    if (input.wasPressed('fireMode')) this.switchFireMode();
    // ターゲットの切り替え（キー・コントローラーの切り替えボタン・スマホの切替ボタン。←→ は画面の左右の隣へ）
    if (input.wasPressed('targetNearest')) this.targeting.selectNearest();
    if (input.wasPressed('targetClear')) this.targeting.clear();
    if (input.wasPressed('targetLeft')) this.targeting.cycle(-1);
    if (input.wasPressed('targetRight')) this.targeting.cycle(1);
    if (input.wasPressed('jump')) this.player.queuedJump = true;
    if (input.wasPressed('slide')) this.player.queuedSlide = true;
    // しゃがみ（#739）は押している間。Ctrl は、しゃがんで前へ歩くとブラウザの Ctrl+W（タブを閉じる）になるので使わない
    this.player.crouchHeld = input.isHeld('slide', { ignoreControl: true });

    // ホイールはカメラ距離（2026-12-03 ユーザー指示。ホットバーは1〜9）。近づける限界は cameraRig 側
    const wheel = input.consumeWheel();
    if (wheel) rig.zoomBy(wheel * 1.5);
    const digit = input.consumeDigit();
    if (digit === 0) this.hotbar.holster();
    else if (digit) this.hud.selectSlot(digit - 1);

    // 画面基準の入力 → ワールド方向（カメラの向きに合わせる）
    const forward = rig.groundForward();
    const right = rig.groundRight();
    this.moveDirection = {
      x: forward.x * straight.y + right.x * straight.x,
      z: forward.z * straight.y + right.z * straight.x,
    };
    // ダッシュは押すたびに切り替え（2026-11-27 ユーザー指定）。止まると解除する
    // 止まっているときに押したら、動き出すまでオンのまま待つ
    if (input.wasPressed('dash')) {
      this.dashOn = !this.dashOn;
      this.dashHasMoved = false;
    }
    const moving = Math.abs(move.x) > 0.05 || Math.abs(move.y) > 0.05;
    const now = performance.now();
    if (moving) {
      this.dashMovedAt = now;
      this.dashHasMoved = true;
    }
    if (this.dashOn && this.dashHasMoved && now - this.dashMovedAt > 350) this.dashOn = false;
    if (this.fpAim?.active) this.dashOn = false; // 構えている間はダッシュしない
    const charge = this.gunMelee.steer(forward, this.moveDirection); // 銃剣突撃の間は勝手に走る
    if (charge) this.moveDirection = charge;
    this.wantsDash = Boolean(this.dashOn || charge);
    this.touch?.setDashActive?.(this.wantsDash);
  }

  /* ------------------------------------------------------------ */
  /* メインループ                                                    */
  /* ------------------------------------------------------------ */
  /** 近いときのカメラが、from から to へさえぎられずに進める割合。切り取って見えない屋根と洞窟の岩は通す */
  cameraReach(from, to) {
    const { factory, caveExplorer } = this;
    const inside = Boolean(caveExplorer?.cave);
    const hiddenAbove = inside ? caveExplorer.cutY : this.roofHideAbove;
    return factory.inLayer(inside, () => factory.shotReach(from, to, hiddenAbove));
  }

  /** 建物や地形に隠れないようにする相手。一人称・建築・見渡し・着陸の間と、カメラが物の手前で止まる近い距離では無し */
  seeThroughSubject() {
    if (this.cameraRig.mode !== 'play' || this.cameraRig.fpBlend || this.cameraRig.near >= 1 || this.landing?.blocksInput) return null;
    const riddenTrain = this.riding ? this.rail.trains.get(this.riding) : null;
    const ride = riddenTrain ? this.ridePose(riddenTrain) : this.driving ? this.vehicles.vehicles.get(this.driving) : null;
    const position = ride ? new BABYLON.Vector3(ride.x, ride.y ?? 0, ride.z) : this.player.position;
    // 洞窟の中では、頭より上の山を隠す処理（caveExplorer）に任せる
    return { position, height: this.player.bodyHeight, terrain: !this.caveExplorer.cave };
  }

  /** 屋根の下にいる間は、頭より上の屋根を全部隠す（2026-12-24 ユーザー指定、#760・#762） */
  updateRoofs() {
    const { position, bodyHeight } = this.player;
    const head = position.y + bodyHeight - 0.05;
    const inside = this.factory.roofs.covers(Math.floor(position.x), Math.floor(position.z), head);
    this.roofHideAbove = this.buildMode.roofCut ?? (inside ? head : Infinity);
    this.renderer.roofs.setHideAbove(this.roofHideAbove);
  }

  /**
   * 起動時: 見ている所の周りの地形を作り終えるまで、少しずつ進めて進み具合を返す（読み込みバー用）
   * @param {(ratio:number, message:string)=>void} onProgress ratio は 0〜1
   */
  async prepareWorld(onProgress) {
    const nextFrame = () => new Promise((resolve) => requestAnimationFrame(() => resolve()));
    const target = this.cameraRig.camera.target;
    target.set(this.player.position.x, this.playerFloor(), this.player.position.z);
    this.cameraRig.follow(target.clone());
    this.cameraRig.update(0);
    const streamer = this.renderer.terrainStreamer;
    this.renderer.updateStreaming(this.cameraRig.camera, 0);
    const total = Math.max(1, streamer.plannedJobs ?? streamer.pending);
    while (streamer.pending > 0) {
      streamer.update(streamer.center.x, streamer.center.z, 40);
      onProgress(1 - streamer.pending / total, `地形をつくっています（${total - streamer.pending}/${total}）`);
      await nextFrame();
    }
    onProgress(1, '木・岩・鉱床を置いています…');
    await nextFrame();
    this.renderer.refreshDecorations(true);
    streamer.updateShadowCasters();
  }

  start() {
    // 垂直同期・FPS上限はオプションで切り替える（2026-12-04。src/core/frameScheduler.js）
    this.frameScheduler = new FrameScheduler(this.engine, () => this.frame());
    this.frameScheduler.configure({ vsync: this.settings.get('vsync'), fpsLimit: this.settings.get('fpsLimit') });
    this.frameScheduler.start();
    // 1.0.0 段階7b: 新しいワールドは着陸シーンから
    if (this.introPending) {
      this.introPending = false;
      this.landing = new LandingScene(this).start();
    }
    // 1.0.0 段階6（仕様10.7）: 遠くの工場の計算を間引いていることを最初に知らせる
    setTimeout(() => this.hud?.toast('遠くの工場の計算は、間引いてまとめて行います（生産量は変わりません）'), 2500);
    // 2026-12-08: タブを切り替える・アプリを閉じるときにも保存する（自動保存の間に閉じても進みが消えないように）。
    // 前の保存から20秒以上たっているときだけ
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'hidden') return;
      const last = this.saveSystem.lastSavedAt?.getTime() ?? 0;
      if (Date.now() - last >= 20000 && this.saveSystem.saveToBrowser()) this.saveSystem.ticksSinceAutosave = 0;
    });
  }

  frame() {
    const frameStart = performance.now();
    // 念のため: 描画サイズが画面の大きさとずれていたら合わせる（イベントを取りこぼした端末向け。30フレームに1回だけ見る）
    if ((this.sizeCheckFrame = ((this.sizeCheckFrame ?? 0) + 1) % 30) === 0) {
      const scale = this.engine.getHardwareScalingLevel();
      const w = Math.floor(this.canvas.clientWidth / scale);
      const h = Math.floor(this.canvas.clientHeight / scale);
      if (w > 0 && h > 0 && (Math.abs(this.canvas.width - w) > 1 || Math.abs(this.canvas.height - h) > 1)) this.fitCanvas?.();
    }
    // タブが裏に回って戻ったときなどの極端な値を抑える
    const deltaMs = Math.min(this.engine.getDeltaTime(), 1000);
    const deltaSeconds = deltaMs / 1000;

    this.handleFrameInput(deltaSeconds);
    if (this.pause.paused) {
      // 一時停止中（#734）: 時間を進めず、止まった景色と画面だけを描く
      this.pause.update();
      this.farmRenderer.updateSpray(0); // 粒は描くたびに動くので、止める
      this.bgm.update(deltaSeconds);
      this.panels.updateFrame();
      this.tutorialGuide.update(); // 止めたまま開いた画面（マップなど）の上に、案内の札が残らないようにする
      this.scene.render();
      this.input.endFrame();
      this.perfMonitor.recordFrame(performance.now() - frameStart, deltaMs);
      return;
    }
    this.loop.advance(deltaMs);
    this.benchmark?.frame(deltaSeconds); // ベンチマーク中: コースの道を歩かせて数値を取る
    this.landing?.update(deltaSeconds);
    this.story.update(deltaSeconds);
    this.codex.update(deltaSeconds);
    this.areas.update(deltaSeconds);
    this.bgm.update(deltaSeconds);
    this.logiComms.update(deltaSeconds);

    // ---- 描画への反映 ----
    const player = this.player;
    this.playerModel.root.position.copyFrom(player.position);
    // 泳ぐ（2026-12-05）: 水面のセルにいて地面の高さなら、体を水に沈めて半分の速さ
    player.swimming = player.onGround && player.position.y < 0.05 && this.factory.isWaterCell(Math.floor(player.position.x), Math.floor(player.position.z));
    if (player.swimming) this.playerModel.root.position.y -= 1.05;
    this.updateDeepWater(player, deltaSeconds);
    // 選んでいる道具・武器を持つ（採掘中は startMining が鉱石=ツルハシ・木=斧を持たせる）
    if (!this.mining.active && !this.podSwinging) {
      const selected = this.hotbar.selectedEntry;
      // 選んでいる装備は背中に背負い、使うときだけ手に持つ（2026-12-24 ユーザー指示。ピッケル・斧・クワ・鎌も）。
      // 一人称では体を隠し、手前の持ち物（fpToolView・firstPersonAim）をずっと手に持って見せる
      if (this.playerModel.toolName) this.playerModel.setTool(null);
      const weaponId = !this.fpAim?.bodyHidden && this.hotbar.isAvailable(selected) && isHeldWeapon(this, selected.item) ? selected.item : null;
      // 銃は GLB の読み込み・アタッチメントの付け替えでも作り直す（2026-12-10）
      const weaponKey = weaponModelKey(this, weaponId);
      if (this.playerModel.setWeapon && (this.playerModel.weaponId !== weaponId || this.heroWeaponKey !== weaponKey)) {
        this.heroWeaponKey = weaponKey;
        this.playerModel.setWeapon(weaponId, weaponId ? buildWeaponModel(this, weaponId) : null);
      }
    }
    this.playerModel.animate(deltaSeconds, { horizontalSpeed: player.horizontalSpeed, isSliding: player.isSliding, isCrouching: player.isCrouching, onGround: player.onGround, verticalSpeed: player.velocity.y, facing: player.facingAngle, swimming: Boolean(player.swimming), crawl: Boolean(player.swimming && player.wantsDash), onStep: this.driving || player.swimming ? null : (run) => this.sounds.footstep(run), onLand: (strength) => this.sounds.land(strength) });
    this.sounds.update(deltaSeconds);
    this.detonator.update(deltaSeconds);
    this.rockBombs.update(deltaSeconds);
    this.projectiles.update(deltaSeconds);
    this.updateChainsaw(deltaSeconds);
    const scannerEquip = this.data.items.get('object_scanner')?.equip;
    this.scanner.update(deltaSeconds, scannerEquip?.range ?? 120);

    const driven = this.driving ? this.vehicles.vehicles.get(this.driving) : null;
    const riddenTrain = this.riding ? this.rail.trains.get(this.riding) : null;
    const landingTarget = this.landing?.cameraTarget();
    if (landingTarget) {
      this.cameraRig.follow(landingTarget);
    } else if (this.overview.active) {
      this.cameraRig.follow(this.overview.target);
    } else if (riddenTrain) {
      const pose = this.ridePose(riddenTrain);
      this.cameraRig.follow(new BABYLON.Vector3(pose.x, pose.y ?? 0, pose.z));
    } else if (driven) {
      // 少し先を見るカメラ（速いほど進行方向を広く映す）
      const lead = 0.35;
      this.cameraRig.follow(new BABYLON.Vector3(driven.x + driven.vx * lead, driven.y ?? 0, driven.z + driven.vz * lead));
      // 運転中はカメラを車の後ろへ回す（2026-12-04 ユーザー指示。オプションで切れる）
      if (this.settings.get('driveCameraFollow') && !this.fpAim?.eyeMode) this.cameraRig.followHeading(driven.heading ?? 0, driven.speed ?? 0, deltaSeconds);
    } else if (!this.buildMode.active) {
      // 進む方向を少し広く映す（先読み）。急に向きを変えても画面が跳ねないよう、先読み量もなめらかに追う
      const leadRate = 1 - Math.exp(-deltaSeconds * 3);
      this.cameraLead ??= { x: 0, z: 0 };
      // 構えている間は、狙う方向（画面の上）の先を映す
      let aimLeadX = 0;
      let aimLeadZ = 0;
      // 1.0.0 E8: 止まったとき・向きを変えたときに先読みが残って画面が行き過ぎて戻っていた。
      // 先読みを小さめにし、縮むとき（止まる・切り返す）は速く戻す
      const lead = 0.16 * (1 - Math.max(this.cameraRig.faceness, this.cameraRig.near)); // 近いときは先読みしない（主人公が画面から外れる）
      const wantX = player.velocity.x * lead + aimLeadX;
      const wantZ = player.velocity.z * lead + aimLeadZ;
      const shrinking = Math.hypot(wantX, wantZ) < Math.hypot(this.cameraLead.x, this.cameraLead.z) - 0.05
        || wantX * this.cameraLead.x + wantZ * this.cameraLead.z < 0;
      const rate = shrinking ? 1 - Math.exp(-deltaSeconds * 8) : leadRate;
      this.cameraLead.x += (wantX - this.cameraLead.x) * rate;
      this.cameraLead.z += (wantZ - this.cameraLead.z) * rate;
      this.cameraRig.follow(new BABYLON.Vector3(player.position.x + this.cameraLead.x, this.playerFloor(), player.position.z + this.cameraLead.z));
    }
    this.cameraRig.closeUpAllowed = !landingTarget && !riddenTrain && !driven;
    this.cameraRig.headHeight = (this.playerModel.headY ?? player.position.y + 1.45) - player.position.y;
    this.updateRoofs();
    this.caveExplorer.update();
    this.hubUpgrade.update(deltaSeconds);
    this.fpAim.update(deltaSeconds); // 構え（一人称）: カメラの目の位置・手前の武器・照準
    this.cameraRig.update(deltaSeconds);
    this.renderer.shiftFog(this.cameraRig.distanceShift);

    this.renderer.update(deltaSeconds, (buildingId) => {
      const building = this.factory.buildings.get(buildingId);
      if (building && building === this.hubBuilding) return { shuttleProgress: this.hub.shuttleProgress, launchStage: this.hub.launchStage, ready: this.hub.state === 'ready', filled: Object.keys(this.hub.delivered).length > 0, generating: building.generating ?? 0, powered: Boolean(this.factory.giantHub.parts.get('burner')), roundTripSeconds: this.hub.roundTripTicks / this.hub.tps, growth: this.hub.growthStage };
      if (building?.typeId === 'space_elevator') return { launchStage: this.hub.elevator.launchStage, display: this.hub.elevator.display };
      if (building?.typeId === 'target_dummy') return { down: this.combat.down.has(buildingId), hitAge: building.lastHitTick === undefined ? 9 : (this.loop.tickCount - building.lastHitTick) / 60 };
      const def = building ? this.data.buildings.get(building.typeId) : null;
      return {
        running: building?.running ?? false,
        generating: building?.generating ?? 0,
        chargeRatio: def?.capacityMWh ? (building.charge ?? 0) / (def.capacityMWh * 3600) : 0,
        // トラックターミナルの荷物置き場も fillRatio で渡す（まとめ描きの判定が fillRatio で動く部品を見分けるため）
        fillRatio: building?.storage ? storageOf(this.factory, building).usedStacks() / (def.stacks ?? 1) : building?.cargoStore ? this.factory.cargoBoxOf(building).usedStacks() / (def.stacks ?? 48) : def?.fluidDock ? ((building.fluidIn?.amount ?? 0) + (building.fluidOut?.amount ?? 0)) / (def.fluidCapacity ?? 1200) : 0,
        gateRole: building?.gateRole,
        railAspect: building?.railAspect ?? null,
        open: building?.open ?? false,
        signal: building?.signal ?? 0,
        water: def?.kind === 'water_trough' ? this.farm.hasWater(building) : building?.fluidStore?.amount > 0,
        slots: building?.slots,
        fluidRatio: building?.fluidStore ? building.fluidStore.amount / (def.fluidCapacity ?? 1) : 0,
        fluidColor: building?.fluidStore?.item ? this.data.items.get(building.fluidStore.item)?.color : null,
      };
    }, this.factory.conveyor, this.factory.buildings.values());
    this.seeThrough.update(deltaSeconds, this.seeThroughSubject());
    this.farmRenderer.update(deltaSeconds);
    this.enemyRenderer.update(deltaSeconds);
    this.renderer.updateTrains(deltaSeconds, this.rail);
    this.renderer.updateVehicles(deltaSeconds, this.driving, this.driveControls.brake || (this.driveControls.throttle < 0 && (driven?.speed ?? 0) > 0.2));
    this.renderer.updateNoPowerMarkers(this.factory.buildings.values());
    this.renderer.statusLamps.update(deltaSeconds, this.factory.buildings.values());
    // トラックの停車位置の斜線（0.5秒ごとに作り直す）
    this.stopMarkTimer = (this.stopMarkTimer ?? 0) - deltaSeconds;
    if (this.stopMarkTimer <= 0) {
      this.stopMarkTimer = 0.5;
      const tiles = [];
      for (const building of this.factory.buildings.values()) {
        if (this.data.buildings.get(building.typeId)?.kind !== 'truck_terminal') continue;
        for (const tile of this.vehicles.terminalStops(building)) {
          tiles.push({ x: tile.x, z: tile.z, y: this.factory.groundLevel(tile.x, tile.z) });
        }
      }
      this.renderer.stopMarkings.update(tiles, this.vehicles.routeTile);
      this.updateVehicleDockArrows();
    }
    this.renderer.vehicleDockArrows.animate();
    this.gunMelee.update(deltaSeconds, this.input.isHeld('melee'), this.input.wasPressed('melee'));
    this.updateActions();
    this.laserSight.update();
    this.fishing.update();
    this.playerModel.setUsing?.(Boolean(this.fishing.state));
    this.dayClock.update(deltaSeconds);
    this.renderer.applyDaylight(this.dayClock.sunElevation(), this.dayClock.fraction, this.data.config.dayNight?.nightLight);
    this.caveExplorer.updateView(deltaSeconds);
    this.renderer.effects.update(deltaSeconds);
    this.overlay.update(deltaSeconds);

    // 使うボタンで採掘・画面を開いたら、押した表示を残さない（ボタンが隠れて指離しが届かないため）
    if ((this.mining.active || this.panels.isOpen || this.buildMode.active || this.driving) && this.touch?.attackButton?.classList.contains('is-pressed')) this.touch.releaseUseButton?.();
    // ターゲット（↓）: 調べる・開く対象。マウスは合わせたもの、スマホ・コントローラーは切り替えで選んだもの（2026-12-03）
    this.targeting.update();
    const busy = this.buildMode.active || this.mining.active || this.driving || this.overview.active;
    this.interactionTarget = busy ? null : this.targeting.current;
    this.renderer.showTargetMarker(this.landing?.blocksInput ? null : this.interactionTarget?.markerPosition ?? null, 'interact', this.interactionTarget?.run ? this.interactionTarget.key : null);

    this.hud.updateFrame();
    this.panels.updateFrame();
    this.ending.update(deltaSeconds);
    this.miningDialog.updateFrame();
    this.tutorialGuide.update();
    this.howto.update(deltaSeconds);

    this.scene.render();
    this.input.endFrame();
    const workMs = performance.now() - frameStart;
    this.perfMonitor.recordFrame(workMs, deltaMs);
    this.loadGuard.update(workMs);
  }

  /**
   * 乗り物の出入口の紫の矢印（2026-12-03）。トラックターミナルは横のトラック用の道、
   * 駅・貨物プラットフォームは横の線路に、設備へ向かう矢印を出す。道・線路がまだ無い設備は建築中だけ全部の面に薄く出す。
   */
  updateVehicleDockArrows() {
    const dock = [];
    const hint = [];
    const showHint = Boolean(this.buildMode?.active);
    const groundY = (x, z) => this.factory.groundLevel(x, z);
    for (const building of this.factory.buildings.values()) {
      const def = this.data.buildings.get(building.typeId);
      if (!def || !['truck_terminal', 'station', 'cargo_platform'].includes(def.kind)) continue;
      // 道が一体になったターミナル（2026-12-05）: 道の両端の外側に、ターミナルへ入る向きの矢印。道がつながっている端は濃く
      if (def.roadLane) {
        for (const arrow of roadTerminalArrows(def, building, groundY)) {
          if (this.vehicles.routeAt(arrow.cell.x, arrow.cell.z)) dock.push(arrow);
          else if (showHint) hint.push(arrow);
        }
        if (!def.track) continue;
      }
      if (def.track) {
        // 線路一体型のターミナル（2026-12-03）: 線路の両端の外側に、ターミナルへ入る向きの矢印（ベルトの出入口と同じ考え方）。
        // 線路がつながっている端は濃く、まだの端は建築中だけ薄く。貨物ターミナルは東側にコンテナトラックの停車位置の矢印
        const arrows = trackTerminalArrows(def, building, groundY);
        for (const arrow of arrows.ends) {
          if (this.rail.isRailWorld(arrow.cell.x, arrow.cell.z, arrow.gauge ?? 1)) dock.push(arrow);
          else if (showHint) hint.push(arrow);
        }
        dock.push(...arrows.bay);
        continue;
      }
      const size = rotatedSize(def.size, building.rotation);
      const rect = { x: building.x, z: building.z, width: size.width, depth: size.depth, y: building.y ?? groundY(building.x, building.z), lift: def.kind === 'truck_terminal' ? 0 : 0.26 };
      const isDock = def.kind === 'truck_terminal'
        ? (x, z) => Boolean(this.vehicles.routeAt(x, z))
        : (x, z) => this.rail.isRail(x, z);
      const arrows = dockArrowsAround(rect, isDock, groundY);
      if (arrows.length) dock.push(...arrows);
      else if (showHint) hint.push(...dockArrowsAround(rect));
    }
    this.renderer.vehicleDockArrows.update(dock, hint);
  }
}

/* ---------------- 起動 ---------------- */
/**
 * タイトル画面（2026-12-05 ユーザー「とりあえずタイトルだけ出して、ゲーム開始時にロード入る感じで」）。
 * ページを開いたらタイトルだけを出し、ニューゲーム・ロードで始めたときに読み込み画面を出してワールドを作る。
 * ゲーム内で新規作成・別ワールドの読み込みをして開き直したとき・?seed=・?title=0 はタイトルを出さずにすぐ読み込む。
 */
function launch() {
  document.documentElement.lang = 'ja'; // 語の区切りでの折り返し（word-break: auto-phrase）は日本語の指定が要る（2.115.0）
  saveStore.init(); // ブラウザ内セーブ（この端末・クラウド）を先に読み始める（2026-12-08）
  if (new URLSearchParams(location.search).get('benchmark') === '1') {
    boot({ kind: 'benchmark' });
    return;
  }
  if (shouldSkipTitle(readPendingWorld())) {
    boot();
    return;
  }
  const loading = document.getElementById('loading');
  if (loading) loading.hidden = true;
  const title = new TitleScreen(document.body, {
    onStart: (start) => {
      if (loading) loading.hidden = false;
      title.close();
      boot(start, title.audio);
    },
  });
  window.titleScreen = title; // デバッグ・試験用
}

/** これから始めるワールドの、数値エディタで変えた値（ワールドごと。セーブに入っている） */
function worldTuning(start) {
  if (start?.kind === 'benchmark') return {}; // 標準の値で測る
  const pending = start?.kind === 'new' || start?.kind === 'load' ? start : readPendingWorld();
  const text = pending ? pending.saveText : saveStore.get();
  if (!text) return pending?.settings?.tuning ?? {};
  try {
    return tuningOfSave(JSON.parse(text));
  } catch {
    return {}; // 読めないセーブの知らせは、読み込むときに出る
  }
}

/**
 * ゲームを読み込んで始める。
 * @param {null|{kind:'new', settings:object}|{kind:'continue'}|{kind:'load', saveText:string}} start タイトルで選んだ始め方
 * @param {AudioSystem} [audio] タイトルで作った効果音（作り直さずに使う）
 */
async function boot(start = null, audio = null) {
  const bootStart = performance.now();
  const loading = document.getElementById('loading');
  // 読み込みバー: 段階ごとに全体のどこからどこまでかを決めて進める
  const fill = loading?.querySelector('[data-fill]');
  const bar = loading?.querySelector('[data-bar]');
  const percent = loading?.querySelector('[data-percent]');
  const message = loading?.querySelector('[data-message]');
  let shown = 0;
  const setProgress = (ratio, text) => {
    shown = Math.max(shown, Math.min(1, ratio));
    const value = Math.round(shown * 100);
    if (fill) fill.style.transform = `scaleX(${shown})`;
    bar?.setAttribute('aria-valuenow', String(value));
    if (percent) percent.textContent = `${value}%`;
    if (text && message) message.textContent = text;
  };
  const stage = (from, to) => (ratio, text) => setProgress(from + (to - from) * ratio, text);
  const paint = () => new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));
  try {
    if (typeof BABYLON === 'undefined') throw new Error('Babylon.js を読み込めませんでした。ネットワーク接続を確認してください。');
    setProgress(0.02, 'データを読み込んでいます…');
    await saveStore.init(); // 数値エディタの値はセーブにあるので、先に読む
    const data = await loadGameData({ tuning: worldTuning(start) });
    setProgress(0.1, 'アイテムを準備しています…');
    await paint();
    await generateItemIcons(data);
    setProgress(0.2, 'ワールドを生成しています…');
    await paint();
    // タイトルで選んだ始め方 → 始めるワールド。ロードはセーブのワールド（大きさ・シード・地形の版）で作ってから読み込む
    let pending = null;
    const benchmark = start?.kind === 'benchmark';
    if (benchmark) pending = { settings: { size: 'giant', seed: BENCHMARK_SEED, generator: BENCHMARK_GENERATOR } };
    else if (start?.kind === 'new') pending = { settings: start.settings };
    else if (start?.kind === 'load') {
      const world = JSON.parse(start.saveText)?.world ?? {};
      pending = { settings: { size: world.size ?? sizeNameOf(data.config.world, world.sizeX), seed: world.seed, generator: world.generator ?? 1, startBiome: world.startBiome }, saveText: start.saveText };
    }
    const game = new Game(data, document.getElementById('game-canvas'), document.getElementById('ui-root'), { pending, audio, benchmark });
    window.game = game; // デバッグ用（ブラウザのコンソールから参照できる）
    const seedText = `シード ${game.worldConfig.seed}`;
    setProgress(0.35, `地形をつくっています…（${seedText}）`);
    await paint();
    const worldStage = stage(0.35, 0.97);
    const worldGenStart = performance.now();
    await game.prepareWorld((ratio, text) => worldStage(ratio, text ? `${text}（${seedText}）` : text));
    const worldGenMs = performance.now() - worldGenStart;
    setProgress(1, '完了');
    game.start();
    if (benchmark) {
      const loadMs = performance.now() - bootStart;
      setTimeout(() => new Benchmark(game, { worldGenMs, loadMs }).run().catch((error) => console.error('[benchmark]', error)), 400);
    }
    await paint();
    loading?.classList.add('is-done');
    setTimeout(() => loading?.remove(), 350);
  } catch (error) {
    console.error(error);
    if (loading) {
      loading.classList.add('is-error');
      loading.querySelector('[data-message]').textContent = `起動できませんでした: ${error.message}`;
    }
  }
}

launch();
