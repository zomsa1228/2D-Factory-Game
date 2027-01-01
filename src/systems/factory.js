/**
 * factory.js
 * 設備（建築物）の管理と生産シミュレーション。CPU側・Tick単位で処理する（仕様2-3）。
 *
 * - 設置: グリッドの空き・設置条件（採掘機は鉱床の上）・解放状況・建設コストを確認する
 * - 撤去: 建設コストと設備内のアイテムをインベントリに戻す（仮仕様）
 * - 生産: 画面外かどうかに関係なく、全設備を毎Tick進める（仕様2-5）
 *
 * 電力はプロトタイプ範囲外のため、全設備が電力なしで稼働する（仮）。
 * ベルトもプロトタイプ範囲外のため、設備への投入・取り出しはプレイヤーが手で行う。
 */
import { ROOF_THICKNESS, RoofSystem, WallSystem, sideCells, wallSegments } from './walls.js';
import { CellType, footprintCells } from '../world/buildGrid.js';
import { Space3D } from '../world/space3d.js';
import { buildingCells, worldPorts, portOutsideCell, groundCells, setGroundLevelFunction, terminalTrack, terminalRoad } from './shapes.js';
export { terminalTrack };
import { ConveyorSystem } from './conveyor.js';
import { GIANT_HUB_ID, GiantHub } from './giantHub.js';
import { PowerSystem, vertexKey, connectorPoint, isWireAnchorDef, isHoseAnchorDef, isHoseSourceDef, lineMaxLength, wireLength, wireSag, legacyWireLinks } from './power.js';
import { StorageBox, isStorageDef, storageOf, storageCanAccept, storageNextOutput } from './storage.js';
import { FluidSystem, isFluidItem } from './fluids.js';
import { pipeFrom } from './pipeLinks.js';
import { slopeAlong as shapeAlong, slopeHeight, foundationSlopeCode } from '../world/slopeShape.js';
import { TargetIndex } from './targetIndex.js';
import { CaveField } from '../world/caves.js';
import { CAVE_OPENING } from '../world/chunkWorld.js';

/** 輸送設備（地面に置いても上を歩ける） */
/** 2×2単位の設備（土台など）が覆うマス */
function tileCells(def, x, z) {
  const tile = def?.tile ?? 1;
  const cells = [];
  for (let dx = 0; dx < tile; dx += 1) for (let dz = 0; dz < tile; dz += 1) cells.push({ x: x + dx, z: z + dz });
  return cells;
}

const TRANSPORT_KINDS = new Set(['belt', 'splitter', 'merger', 'pipe', 'pump', 'pipe_junction', 'pole', 'gate', 'rail', 'truck_route']);
/** コンテナ置き場を持つ設備（置き場のコンテナにベルトで詰める・出す） */
const SLOT_KINDS = new Set(['cargo_platform']); // トラックターミナルは 2026-12-05 からコンテナ置き場ではなく荷物置き場（cargoStore）
/** 洞窟の中に置けない設備（2.57.0 ユーザー決定）: Hub、軌道エレベーター、拠点端末、線路と駅、トラックの道と車 */
const CAVE_FORBIDDEN = new Set(['hub', 'space_elevator', 'base_terminal', 'rail', 'rail_signal', 'station', 'train', 'vehicle', 'gate', 'truck_route', 'truck_terminal', 'cargo_platform']);
/** コンテナ置き場を持つ設備（貨物ターミナルは kind station だが containerSlots を持つ） */
const hasSlots = (def) => SLOT_KINDS.has(def.kind) || Boolean(def.containerSlots);

const SHOT_STEP = 0.1; // 弾・矢の通り道を調べる間隔（マス）。屋根の厚み（0.14）より細かくする

/** 坂の区画の中の位置 (fx, fz: 0〜1) で、低い端から高い端へ 0→1 */
export function slopeAlong(dir, fx, fz) {
  return shapeAlong(dir, fx, fz);
}

export class Factory {
  /**
   * @param {object} gameData
   * @param {import('../world/buildGrid.js').BuildGrid} grid
   * @param {import('./inventory.js').Inventory} inventory
   * @param {import('../core/eventBus.js').EventBus} events
   */
  constructor(gameData, grid, inventory, events) {
    this.data = gameData;
    this.grid = grid;
    this.inventory = inventory;
    this.events = events;
    this.tps = gameData.config.simulation.ticksPerSecond;

    /** 設備ID → 設備の状態 */
    this.buildings = new Map();
    this.nextId = 1;

    /** 鉱床ID → 鉱床データ */
    this.resourceNodes = new Map();
    /** 調べる対象の区画と、鉱床 → 採掘機の対応表 */
    this.targetIndex = new TargetIndex(gameData);
    /** 3次元の占有（設備・ベルト・パイプ） */
    this.space = new Space3D();
    this.buildConfig = gameData.config.build;
    /** ベルト・分岐機・合流機 */
    this.conveyor = new ConveyorSystem(this);
    /** 電力（電柱・電線・発電機・蓄電所） */
    this.power = new PowerSystem(this);
    /** 液体（パイプ・ポンプ・タンク） */
    this.fluids = new FluidSystem(this);
    this.walls = new WallSystem(this);
    this.roofs = new RoofSystem(this);
    /** 巨大Hub（1つの設備として、施設をまとめて建てる・壊す） */
    this.giantHub = new GiantHub(this);
    /**
     * マス (x, z) ごとの対応表。洞窟（2.57.0）は同じ (x, z) の地面の下にあるので、地上と洞窟で分けて持つ。
     * 今どちらを見ているかは inLayer で切り替える（ふだんは地上）。下の get poleAt などは、見ている側の表を返す
     */
    this.layers = [false, true].map(() => ({ poleAt: new Map(), foundationAt: new Map(), foundationStacks: new Map(), challengeAreas: new Map() }));
    /** 洞窟の床を見ているか */
    this.cave = false;
    /** 地上を見ていても、入口の穴は底の坂を床とみなすか（ベルト・パイプを坂に敷くとき） */
    this.pit = false;
    /** セル "x,z" → 線路ID */
    this.railAt = new Map();
    /** 幅2の線路（2026-12-05）: 粗い格子 "X,Z"（世界座標 / 2）→ 線路・駅の id */
    this.railAt2 = new Map();
    /** 解放済みの機能（設備以外。例: cloud_storage） */
    this.features = new Set();
    /** クラウドストレージ（Hubのアイテム保管。Hubの位置に依存しない。仕様19-2・19-3） */
    this.cloudCounts = {};
    this.cloud = new StorageBox(this.cloudCounts, gameData.config.hub?.cloudStacks ?? 120, (item) => gameData.stackSize(item));
    /**
     * 建築の素材（2026-12-16 ユーザー決定「建築時はクラウドから消費する」）。持ち物を先に使い、足りない分をクラウドから使う。
     * 建設コストの確認・支払いはすべてこれを通す（inventory は main から後で入るので、使うときに読む）
     */
    const self = this;
    this.materials = {
      count: (item) => (self.inventory?.count(item) ?? 0) + self.cloud.count(item),
      hasAll: (list) => {
        const need = new Map();
        for (const entry of list ?? []) need.set(entry.item, (need.get(entry.item) ?? 0) + entry.amount);
        for (const [item, amount] of need) if (self.materials.count(item) < amount) return false;
        return true;
      },
      remove: (item, amount) => {
        const fromInventory = self.inventory?.remove(item, Math.min(amount, self.inventory?.count(item) ?? 0)) ?? 0;
        const rest = amount - fromInventory;
        return fromInventory + (rest > 0 ? self.cloud.remove(item, rest) : 0);
      },
    };
    /** 地形の高さ（TerrainMap）。main から設定 */
    this.terrain = null;
    setGroundLevelFunction((x, z, y) => (y === undefined ? this.groundLevel(x, z) : this.inLayer(this.isUnderground(x, z, y), () => this.groundLevel(x, z))));
    /** 回収して持ち運び中のコンテナ（中身ごと）: [{ storage }] */
    this.carriedContainers = [];
    /** 直前の撤去が失敗した理由（UI表示用） */
    this.lastRemoveError = null;
    /** 解放済みの設備ID */
    /** クリエイティブモード（動作テスト用）: 全設備解放・建設コスト不要 */
    this.creative = false;
    this.unlocked = new Set([...gameData.buildings.values()].filter((def) => def.unlockedAtStart).map((def) => def.id));
    /** 解放されてから、まだ選んでも置いてもいない設備（建築メニューの「新」の印、#711） */
    this.newUnlocks = new Set();
    events.on('building:placed', (building) => this.newUnlocks.delete(building?.typeId));
  }

  /** @param {Map<string, object>} nodes 鉱床ID → 鉱床（巨大ワールドでは、必要になった所から増える Map） */
  setResourceNodes(nodes) {
    this.resourceNodes = nodes;
    this.targetIndex.resetNodes(nodes.values());
  }

  /* ------------------------------------------------------------ */
  /* 設置と撤去                                                     */
  /* ------------------------------------------------------------ */

  /**
   * 指定位置に設置できるか調べる。
   * @returns {{ ok: boolean, reason?: string, nodeId?: string }}
   */
  /** クラウドストレージの中身を入れ替える（セーブの読み込み・新規ワールド） */
  setCloud(counts) {
    for (const key of Object.keys(this.cloudCounts)) delete this.cloudCounts[key];
    Object.assign(this.cloudCounts, counts);
  }

  /* ---------------- 地上と洞窟の層（2.57.0） ---------------- */

  /** 頂点 → 電柱ID */
  get poleAt() {
    return this.layers[Number(this.cave)].poleAt;
  }

  /** セル "x,z" → 一番上の土台ID（地面の高さ・塗装・撤去に使う） */
  get foundationAt() {
    return this.layers[Number(this.cave)].foundationAt;
  }

  /**
   * セル "x,z" → その列の土台ID（下から順）。2026-12-03 ユーザー指定: 土台は1×1のブロックのように、
   * 宙に浮かせて置け、土台の上に土台を積め、設備や鉱床の上にも浮かせて置ける
   */
  get foundationStacks() {
    return this.layers[Number(this.cave)].foundationStacks;
  }

  /** セル "x,z" → そこを床にしているチャレンジ端末（エリア一体）のID */
  get challengeAreas() {
    return this.layers[Number(this.cave)].challengeAreas;
  }

  /** 洞窟の床（cave = true）か地上（false）を見ている状態で fn を行う。pit は、地上から入口の坂に敷くとき */
  inLayer(cave, fn, pit = false) {
    const before = { cave: this.cave, pit: this.pit };
    if (before.cave === cave && before.pit === pit) return fn();
    this.cave = cave;
    this.pit = pit;
    this.grid.cave = cave;
    try {
      return fn();
    } finally {
      this.cave = before.cave;
      this.pit = before.pit;
      this.grid.cave = before.cave;
    }
  }

  /** マス (x, z) の高さ y が、洞窟（天井のある所か、入口の穴の坂）の中か */
  isUnderground(x, z, y) {
    const cave = this.caveCell(x, z);
    if (!cave) return false;
    return cave.open ? y <= this.terrain.level(x, z) : y < cave.ceil;
  }

  /** 設備が覆うマス（壁は両側、電柱は周りの4マス） */
  columnsOf(def, x, z, rotation) {
    if (def.kind === 'pole') return [[x - 1, z - 1], [x, z - 1], [x - 1, z], [x, z]].map(([cx, cz]) => ({ x: cx, z: cz }));
    if (def.placement === 'edge') return wallSegments(def, { x, z, rotation }).flatMap((segment) => sideCells(segment)).map(([cx, cz]) => ({ x: cx, z: cz }));
    if (def.kind === 'roof' || def.kind === 'foundation' || def.groupOf) return tileCells(def, x, z);
    return def.size ? footprintCells(x, z, def.size, rotation ?? 0) : [{ x, z }];
  }

  /** 設備を置く所は洞窟の中か。高さ y を指定しなければ、今見ている側 */
  layerFor(def, x, z, rotation, y) {
    if (!def || def.kind === 'wire') return false;
    if (y === undefined || y === null) return this.cave;
    const child = def.groupOf ? this.data.buildings.get(def.groupOf) : def;
    const level = child?.kind === 'foundation' ? this.foundationCellY(child, y) : y;
    return this.columnsOf(def, x, z, rotation).some((cell) => this.isUnderground(cell.x, cell.z, level));
  }

  /** 洞窟の中に置けない理由（置けるなら null）。cells は占めるマス */
  caveProblem(def, cells) {
    if (CAVE_FORBIDDEN.has(def.kind)) return `${def.name}は洞窟の中には置けません`;
    const onRamp = def.kind === 'belt' || (def.kind === 'pipe' && !def.junction);
    for (const { x, y, z } of cells) {
      const cave = this.caveCell(x, z);
      if (!cave || y < cave.floor) return '岩の壁や床と重なっています';
      if ((cave.open || cave.slope >= 0) && !onRamp) return '入口の坂には、ベルト・パイプ・電線だけ置けます';
      if (cave.open ? y > this.terrain.level(x, z) : y >= cave.ceil) return cave.open ? '洞窟の入口には置けません' : '洞窟の天井に当たります';
    }
    return null;
  }

  /** 鉱床（地上の物も、洞窟の中の物も）。無ければ null */
  nodeOf(id) {
    return this.resourceNodes.get(id) ?? this.terrain?.caves?.nodeById(id) ?? null;
  }

  /** 地形の段の高さ（土台を除く）。洞窟の層では洞窟の床。岩の中は、いちばん深い床の高さとして扱う（置く判定は caveProblem で止める） */
  terrainLevel(x, z) {
    if (this.cave || this.pit) {
      const cave = this.caveCell(x, z);
      if (cave && (this.cave || cave.open)) return cave.floor;
      if (this.cave) return this.terrain?.caves?.regionCave(x, z)?.floorY ?? this.terrain?.level(x, z) ?? 0;
    }
    return this.terrain?.level(x, z) ?? 0;
  }

  /** セルの地面の高さ。土台があれば土台の上面、なければ地形の段 */
  groundLevel(x, z) {
    const foundationId = this.foundationAt.get(`${x},${z}`);
    if (foundationId) return this.buildings.get(foundationId)?.y ?? 0;
    return this.terrainLevel(x, z);
  }

  /** 地形の斜面の形（slopeShape.js のコード。0〜3 はまっすぐな坂の上る向き、4〜11 は角の坂）。坂でなければ -1（小さいワールドには斜面はない） */
  terrainSlope(x, z) {
    if (this.cave || this.pit) {
      const cave = this.caveCell(x, z);
      if (cave && (this.cave || cave.open)) return cave.slope;
      if (this.cave) return -1;
    }
    return this.terrain?.slopeAt?.(x, z) ?? -1;
  }

  /** 地形の一番高い所（斜面なら上の端 = 段 + 1）。土台の高さを決めるのに使う */
  terrainTop(x, z) {
    return this.terrainLevel(x, z) + (this.terrainSlope(x, z) >= 0 ? 1 : 0);
  }

  /* ---------------- 積み重ねる土台（2026-12-03） ---------------- */
  /** 列 (x, z) の土台（下から順） */
  foundationsAt(x, z) {
    const ids = this.foundationStacks.get(`${x},${z}`);
    return ids ? ids.map((id) => this.buildings.get(id)).filter(Boolean) : [];
  }

  /** 列 (x, z) の土台。地上と洞窟の両方 */
  allFoundationsAt(x, z) {
    const key = `${x},${z}`;
    const list = [];
    for (const { foundationStacks } of this.layers) for (const id of foundationStacks.get(key) ?? []) if (this.buildings.has(id)) list.push(this.buildings.get(id));
    return list;
  }

  /**
   * ブロック類の立方体の段（#740）。ブロック・土台の y は上面の高さなので、立方体はその1つ下の段。
   * 斜めブロック・斜面の y は低い端の高さで、立方体は y の段（1マスの中で y から y+1 まで上がる）
   */
  foundationCellY(def, y) {
    return def.ramp ? y : y - 1;
  }

  /** ブロック類が占める立方体のマス。地面と同じ高さに敷いた床（畑土台、2.11.0 より前のセーブの土台）は厚みが無いので占めない */
  foundationSpaceCells(def, building) {
    const y = this.foundationCellY(def, building.y ?? 0);
    return tileCells(def, building.x, building.z)
      .filter((cell) => y >= this.terrainTop(cell.x, cell.z))
      .map((cell) => ({ x: cell.x, y, z: cell.z }));
  }

  /** 立方体 (x, y, z) にある斜めブロック・斜面（無ければ null） */
  rampAt(x, y, z) {
    return this.allFoundationsAt(x, z).find((building) => (building.y ?? 0) === y && this.data.buildings.get(building.typeId)?.ramp) ?? null;
  }

  /** 立方体のマスがほかの物で埋まっているか。坂に沿う物（線路・道・坂ベルト）は、斜めブロック・斜面と同じマスに乗る */
  cellTaken(cell, followsSlope = false) {
    const id = this.space.get(cell.x, cell.y, cell.z);
    return Boolean(id) && !(followsSlope && this.rampAt(cell.x, cell.y, cell.z)?.id === id);
  }

  addFoundationToColumns(def, building) {
    for (const cell of tileCells(def, building.x, building.z)) {
      const key = `${cell.x},${cell.z}`;
      const ids = this.foundationStacks.get(key) ?? [];
      ids.push(building.id);
      const cellY = (id) => {
        const entry = this.buildings.get(id);
        return entry ? this.foundationCellY(this.data.buildings.get(entry.typeId), entry.y ?? 0) : 0;
      };
      ids.sort((a, b) => cellY(a) - cellY(b));
      this.foundationStacks.set(key, ids);
      this.foundationAt.set(key, ids[ids.length - 1]);
    }
    this.space.occupy(this.foundationSpaceCells(def, building), building.id);
  }

  removeFoundationFromColumns(def, building) {
    for (const cell of tileCells(def, building.x, building.z)) {
      const key = `${cell.x},${cell.z}`;
      const ids = (this.foundationStacks.get(key) ?? []).filter((id) => id !== building.id);
      if (ids.length) {
        this.foundationStacks.set(key, ids);
        this.foundationAt.set(key, ids[ids.length - 1]);
      } else {
        this.foundationStacks.delete(key);
        this.foundationAt.delete(key);
      }
    }
    this.space.release(this.foundationSpaceCells(def, building), building.id);
  }

  /** 地面と同じ高さに敷いた（浮いていない）土台があるか。草を隠すのに使う */
  hasGroundFoundation(x, z) {
    return this.foundationsAt(x, z).some((building) => (building.y ?? 0) <= this.terrainTop(x, z));
  }

  /** 土台の上面の高さ（斜めブロック・斜面なら点 (x, z) での高さ） */
  foundationSurface(building, x, z) {
    const def = this.data.buildings.get(building.typeId);
    const y = building.y ?? 0;
    if (!def?.ramp) return y;
    const tile = def.tile ?? 1;
    const u = Math.min(1, Math.max(0, (x - building.x) / tile));
    const v = Math.min(1, Math.max(0, (z - building.z) / tile));
    return y + slopeHeight(foundationSlopeCode(def, building.rotation ?? 0), u, v);
  }

  /** マス (x, z) の洞窟の形（world/caves.js）。洞窟の無い所・小さいワールドは null */
  caveCell(x, z) {
    return this.terrain?.caves?.cell(x, z) ?? null;
  }

  /** 点が天井のある洞窟の中なら、そのマス。地上なら null */
  caveUnder(x, y, z) {
    return this.terrain?.caves?.cellUnder(x, y, z) ?? null;
  }

  /** 地形だけの表面の高さ（坂の上では小数）。洞窟の入口の穴では、穴の底の坂 */
  terrainSurface(x, z) {
    const cx = Math.floor(x);
    const cz = Math.floor(z);
    const cave = this.caveCell(cx, cz);
    if (cave?.open) return CaveField.floorAt(cave, x, z);
    const level = this.terrainLevel(cx, cz);
    const code = this.terrainSlope(cx, cz);
    return code < 0 ? level : level + slopeHeight(code, x - cx, z - cz);
  }

  /** 人が乗れる（ぶつかる）設備のセルか。ベルト・パイプなどの輸送設備は通り抜けられる。斜めブロック・斜面の坂の部分は表面の高さで扱う */
  isWalkSolid(id, cellY) {
    const building = this.buildings.get(id);
    if (!building) return false;
    const def = this.data.buildings.get(building.typeId);
    if (!def || TRANSPORT_KINDS.has(def.kind) || def.kind === 'wire') return false;
    if (def.kind === 'foundation' && def.ramp && cellY === (building.y ?? 0)) return false;
    // 床と同じ高さの部品（銅線・中継器・回収口）と開いた柵の扉は上を歩ける・通れる
    if (def.kind === 'signal_wire' || def.kind === 'repeater' || def.kind === 'collector') return false;
    if (def.kind === 'fence' && def.gate && building.open) return false;
    return true;
  }

  /**
   * 点 (x, z) で、高さ ref 以下にある一番高い床（地形・土台・設備の上面）。
   * 宙に浮いた土台の下を歩けるよう、人や車は自分の高さから見た床に立つ（groundLevel は列の一番上）
   */
  /**
   * 設備が3Dで占めるセル。道が一体になったターミナル（2026-12-05）の道の2列は除く
   * （除かないとトラックがターミナルの屋根の高さに乗って浮いていた）
   */
  solidCells(def, building) {
    const cells = buildingCells(def, building);
    if (!building.roadBlocks?.length) return cells;
    const inLane = (x, z) => building.roadBlocks.some((b) => x >= b.x && x < b.x + 2 && z >= b.z && z < b.z + 2);
    return cells.filter((cell) => !inLane(cell.x, cell.z));
  }

  floorBelow(x, z, ref) {
    const cx = Math.floor(x);
    const cz = Math.floor(z);
    // 天井より低い所から見れば、洞窟の床（体の高さから見ることもあるので、天井の少し上まで）
    const cave = this.caveCell(cx, cz);
    let best = cave && ref < cave.ceil + 0.5 ? CaveField.floorAt(cave, x, z) : this.terrainSurface(x, z);
    for (const building of this.allFoundationsAt(cx, cz)) {
      const top = this.foundationSurface(building, x, z);
      if (top <= ref + 1e-6 && top > best) best = top;
    }
    for (let c = Math.floor(ref + 1e-6) - 1; c + 1 > best; c -= 1) {
      const id = this.space.get(cx, c, cz);
      if (id && this.isWalkSolid(id, c)) {
        best = c + 1;
        break;
      }
    }
    for (const roof of this.roofs.at(cx, cz)) {
      const top = roof.y + ROOF_THICKNESS;
      if (top <= ref + 1e-6 && top > best) best = top;
    }
    return best;
  }

  /** 列 (cx, cz) で、高さ a〜b の間に人がぶつかる物（土台・設備・屋根）があるか。roofs: false なら屋根は数えない */
  solidInSpan(cx, cz, a, b, { roofs = true } = {}) {
    if (roofs && this.roofs.inSpan(cx, cz, a, b)) return true;
    // 洞窟の天井（地面までの岩）
    if (roofs) {
      const cave = this.caveCell(cx, cz);
      if (cave && !cave.open && b > cave.ceil && a < this.terrainLevel(cx, cz)) return true;
    }
    // 斜めブロック・斜面は、下から当たるときだけふさぐ（上は表面の高さで歩く）
    for (const building of this.allFoundationsAt(cx, cz)) {
      const y = building.y ?? 0;
      if (y > a && y < b && this.data.buildings.get(building.typeId)?.ramp) return true;
    }
    for (let c = Math.floor(a); c < b; c += 1) {
      if (c + 1 <= a) continue;
      const id = this.space.get(cx, c, cz);
      if (id && this.isWalkSolid(id, c)) return true;
    }
    return false;
  }

  /** 点 (x, y, z) が、弾・矢を止める物（地形・洞窟の岩・人がぶつかる設備・屋根）の中か。練習用の標的は当たり判定（combat.js）に任せる */
  blocksShot(x, y, z, hiddenAbove = Infinity) {
    const hidden = y > hiddenAbove; // 切り取って見えない屋根と洞窟の岩（カメラ用）
    if (hidden && this.cave) return false;
    const cx = Math.floor(x);
    const cz = Math.floor(z);
    const cave = this.caveCell(cx, cz);
    if (this.cave && !cave) return true;
    if (cave && !cave.open && (this.cave || y < cave.ceil)) {
      if (y > cave.ceil || y < CaveField.floorAt(cave, x, z)) return true;
    } else if (y < this.terrainSurface(x, z)) return true;
    if (!hidden && this.roofs.inSpan(cx, cz, y, y)) return true;
    const cy = Math.floor(y);
    const ramp = this.rampAt(cx, cy, cz);
    if (ramp && y < this.foundationSurface(ramp, x, z)) return true;
    const id = this.space.get(cx, cy, cz);
    return Boolean(id) && this.isWalkSolid(id, cy) && this.data.buildings.get(this.buildings.get(id).typeId).kind !== 'target';
  }

  /** 点 from から to へまっすぐ進む弾・矢が、止まるまでに進む割合（0〜1）。止まらなければ 1 */
  shotReach(from, to, hiddenAbove) {
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const dz = to.z - from.z;
    const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy, dz) / SHOT_STEP));
    let cx = Math.floor(from.x);
    let cz = Math.floor(from.z);
    for (let i = 1; i <= steps; i += 1) {
      const t = i / steps;
      const x = from.x + dx * t;
      const y = from.y + dy * t;
      const z = from.z + dz * t;
      const nx = Math.floor(x);
      const nz = Math.floor(z);
      // マスの境目に立つ壁（厚みが無いので、またいだときに調べる）
      if (nx !== cx && this.walls.blocksWalker('v', Math.max(nx, cx), z, z + 1e-3, y - 0.05, 0, 0.05)) return (i - 1) / steps;
      if (nz !== cz && this.walls.blocksWalker('h', Math.max(nz, cz), x, x + 1e-3, y - 0.05, 0, 0.05)) return (i - 1) / steps;
      if (this.blocksShot(x, y, z, hiddenAbove)) return (i - 1) / steps;
      cx = nx;
      cz = nz;
    }
    return 1;
  }

  /** 人が足元 feet の高さでセルに入れないか（木・岩・湖・ワールドの端、体に当たる土台・設備） */
  walkBlocked(cx, cz, feet, step, height) {
    if (!this.grid.isInside(cx, cz)) return true;
    const info = this.grid.get(cx, cz);
    const cave = this.caveCell(cx, cz);
    // 洞窟の中では、上の地面の木・岩は関係ない
    if (info?.type === CellType.OBSTACLE && !(cave && (cave.open || feet < cave.ceil))) {
      if (info.refId === 'border') return true;
      // 湖・川・海は泳いで渡れる（2026-12-05 ユーザー。泳ぐ間は半分の速さ）
      if (info.refId === 'lake') return this.solidInSpan(cx, cz, feet + step + 0.1, feet + height);
      // 木・岩は地形の高さにある。上に浮かせた土台の上なら通れる
      const clearance = this.buildConfig.obstacleHeight ?? 2;
      if (feet + step < this.terrainLevel(cx, cz) + clearance) return true;
    }
    // 少し余裕をみる（坂を上って次の坂に入るとき、体の端が先に触れて足元がまだ低いので、下の箱の上面ぎりぎりになる）
    return this.solidInSpan(cx, cz, feet + step + 0.1, feet + height);
  }

  /** 水面のセルか（湖・川・海で、水面に土台を置いていない）。上に浮かせて渡した土台の下は水面のまま */
  isWaterCell(x, z) {
    const info = this.grid.get(x, z);
    if (info?.type !== CellType.OBSTACLE || info.refId !== 'lake') return false;
    const water = this.terrainTop(x, z);
    return !this.foundationsAt(x, z).some((building) => this.foundationCellY(this.data.buildings.get(building.typeId), building.y ?? 0) <= water);
  }

  /**
   * 坂ベルト（2026-12-16）を置けるか: セルが1マスで1段のまっすぐな坂（地形の斜面か 斜めブロック）で、
   * 上りのベルトなら進む向きと上る向きが同じ、下りなら反対
   */
  slopeBeltFits(x, z, rotation, slope) {
    const foundationId = this.foundationAt.get(`${x},${z}`);
    if (foundationId) {
      const def = this.data.buildings.get(this.buildings.get(foundationId)?.typeId);
      if (!def?.ramp || def.ramp !== true || (def.tile ?? 1) !== 1) return false;
    }
    const code = this.slopeDirAt(x, z);
    if (code < 0 || code > 3) return false;
    return slope > 0 ? code === rotation : code === (rotation + 2) % 4;
  }

  /** セルが坂（地形の斜面か斜めブロック・斜面）なら上る向き、そうでなければ -1 */
  slopeDirAt(x, z) {
    const foundationId = this.foundationAt.get(`${x},${z}`);
    if (foundationId) {
      const building = this.buildings.get(foundationId);
      return foundationSlopeCode(this.data.buildings.get(building?.typeId), building?.rotation ?? 0);
    }
    return this.terrainSlope(x, z);
  }

  /**
   * 点 (x, z) の地面の表面の高さ（小数）。坂の上ではなめらかに変わる（人・車が坂を上り下りするのに使う）
   * 斜面は2×2の区画全体で1段、地形の斜面は1セルで1段上がる
   */
  surfaceHeight(x, z) {
    const cx = Math.floor(x);
    const cz = Math.floor(z);
    const foundationId = this.foundationAt.get(`${cx},${cz}`);
    if (!foundationId && this.caveCell(cx, cz)?.open) return this.terrainSurface(x, z);
    if (foundationId) {
      const building = this.buildings.get(foundationId);
      const y = building?.y ?? 0;
      const def = this.data.buildings.get(building?.typeId);
      if (!def?.ramp) return y;
      const tile = def.tile ?? 1;
      const u = Math.min(1, Math.max(0, (x - building.x) / tile));
      const v = Math.min(1, Math.max(0, (z - building.z) / tile));
      return y + slopeHeight(foundationSlopeCode(def, building.rotation ?? 0), u, v);
    }
    const level = this.terrainLevel(cx, cz);
    const code = this.terrainSlope(cx, cz);
    if (code < 0) return level;
    return level + slopeHeight(code, x - cx, z - cz);
  }

  /**
   * セルの地面の一番高い所（土台の上面。斜めブロック・斜面・地形の斜面なら上の端）。
   * 設備はこれより下には置けない（2026-12-03 ユーザー指定: 地形に当たる所は自動で地面の上に乗せる）
   */
  groundTop(x, z) {
    const foundationId = this.foundationAt.get(`${x},${z}`);
    if (foundationId) {
      const building = this.buildings.get(foundationId);
      return (building?.y ?? 0) + (this.data.buildings.get(building?.typeId)?.ramp ? 1 : 0);
    }
    return this.terrainTop(x, z);
  }

  /**
   * 頂点（セルの角）の高さ。周りの4セルの表面の、その角での高さの一番高い所（坂の途中の角でも埋まらない）。
   * 2026-12-03: 電柱が高さ0固定で地面に埋まっていたのを修正
   */
  vertexLevel(x, z) {
    let top = -Infinity;
    for (const [cx, cz] of [[x - 1, z - 1], [x, z - 1], [x - 1, z], [x, z]]) {
      const px = cx === x ? x : x - 1e-4;
      const pz = cz === z ? z : z - 1e-4;
      top = Math.max(top, this.surfaceHeight(px, pz));
    }
    return Math.round(top * 100) / 100;
  }

  /** 設備を置く高さ（占有範囲の地面の一番高い所。低い所は浮かせて置く） */
  baseLevelFor(def, x, z, rotation) {
    let level = this.cave ? -Infinity : 0; // 洞窟の床は 0 より低いことがある
    for (const cell of footprintCells(x, z, def.size, rotation)) level = Math.max(level, this.groundTop(cell.x, cell.z));
    return level;
  }

  /**
   * 上書き設置（2026-12-03 ユーザー指定）: ポンプ・パイプの十字分岐は敷いたパイプの上に、分配器・合流機は敷いたベルトの上に置ける。
   * そのセルのパイプ・ベルトと置き換わる（置き換えた分の素材と中身は返す）。ポンプはパイプの上にしか置けない。
   * @returns {'pipe'|'belt'|null}
   */
  overlayKindOf(def) {
    if (def.overlay) return def.overlay;
    if (def.kind === 'pump') return 'pipe';
    if (def.kind === 'splitter' || def.kind === 'merger') return 'belt';
    return null;
  }

  /**
   * (x, z) にある、上書きできる1マスのパイプ・ベルト。y を指定するとその高さだけ、anyLevel なら列の中で y に近いもの
   */
  overlayTargetAt(def, x, z, y = 0, { anyLevel = false } = {}) {
    const kind = this.overlayKindOf(def);
    if (!kind) return null;
    let best = null;
    // 高さの上限は地形からの高さ（土台の分も少し余分に探す）
    const floor = this.terrainLevel(x, z);
    const levels = anyLevel ? Array.from({ length: this.buildConfig.maxLevel + 5 }, (_, index) => floor + index) : [y];
    for (const level of levels) {
      const id = this.space.get(x, level, z);
      const building = id ? this.buildings.get(id) : null;
      if (!building) continue;
      const targetDef = this.data.buildings.get(building.typeId);
      if (targetDef?.kind !== kind || targetDef.junction || building.x !== x || building.z !== z || (building.y ?? 0) !== level) continue;
      if (building.shape?.lift || building.shape?.ramp || building.shape?.slope) continue;
      if (!best || Math.abs(level - y) < Math.abs((best.y ?? 0) - y)) best = building;
    }
    return best;
  }

  /** (x, y, z) にある、def に置き換えられるベルト・リフト・パイプ・線路（同じ種類で段階が違うもの）。なければ null */
  upgradeTargetAt(def, x, z, y) {
    if (def.kind === 'fence' && def.gate) {
      // 柵の扉は、今ある柵（扉でないもの）の上に置くとその1マスを扉に置き換える
      const id = this.space.get(x, y, z);
      const target = id ? this.buildings.get(id) : null;
      const targetDef = target ? this.data.buildings.get(target.typeId) : null;
      if (!target || target.x !== x || target.z !== z || targetDef?.kind !== 'fence' || targetDef.gate) return null;
      return target;
    }
    if (!['belt', 'pipe', 'rail'].includes(def.kind) || def.junction) return null;
    const id = this.space.get(x, y, z);
    const target = id ? this.buildings.get(id) : null;
    if (!target || target.x !== x || target.z !== z) return null;
    const targetDef = this.data.buildings.get(target.typeId);
    if (!targetDef || targetDef.kind !== def.kind || targetDef.junction) return null;
    if ((targetDef.gauge ?? 1) !== (def.gauge ?? 1) || targetDef.track) return null; // 幅の違う線路・駅の線路は置き換えない
    const newDef = this.upgradeDefFor(def, target);
    if (!newDef || newDef.id === target.typeId) return null;
    return target;
  }

  /** target を def の段階にするときの実際の設備（リフトなら同じ段階のリフト） */
  upgradeDefFor(def, target) {
    const targetDef = this.data.buildings.get(target.typeId);
    if (targetDef?.lift || target.shape?.lift) return this.liftDefFor(def.lift ? this.data.buildings.get(def.beltId) : def);
    return def.lift ? this.data.buildings.get(def.beltId) : def;
  }

  checkUpgrade(def, target, ignoreCost, rotation = null) {
    const newDef = this.upgradeDefFor(def, target);
    if (!ignoreCost && !this.creative) {
      const cost = this.placementCost(newDef, target);
      const refund = this.placementCost(this.data.buildings.get(target.typeId), target);
      const short = cost.filter((entry) => this.materials.count(entry.item) + (refund.find((back) => back.item === entry.item)?.amount ?? 0) < entry.amount);
      if (short.length) return { ok: false, reason: `素材が足りません（${cost.map((entry) => `${this.data.itemName(entry.item)}×${entry.amount}`).join('、')}）` };
    }
    const keepRotation = !(def.kind === 'fence' && def.gate) || rotation == null;
    return { ok: true, cells: [], upgrade: target.id, rotation: keepRotation ? target.rotation : rotation, y: target.y ?? 0 };
  }

  /**
   * 置き換え: 品物・液体・向き・形はそのまま、設備の種類だけ変える。元の素材は持ち物へ（入らない分は Hub の保管へ）返す
   */
  upgradeInPlace(target, def, { free = false, rotation = null } = {}) {
    const oldDef = this.data.buildings.get(target.typeId);
    const newDef = this.upgradeDefFor(def, target);
    if (!free && !this.creative) {
      for (const entry of this.placementCost(oldDef, target)) {
        const added = this.inventory.add(entry.item, entry.amount);
        if (added < entry.amount) this.cloud.add(entry.item, entry.amount - added);
      }
      for (const entry of this.placementCost(newDef, target)) this.materials.remove(entry.item, entry.amount);
    }
    this.events.emit('building:removed', { building: target, returned: {}, replaced: true });
    target.typeId = newDef.id;
    if (newDef.gate && rotation != null) {
      // 扉の向きは柵の並びに合わせる（z 方向に柵が続くなら 1・3、x 方向なら 0・2）
      const isFence = (dx, dz) => {
        const id = this.space.get(target.x + dx, target.y ?? 0, target.z + dz);
        return id && this.data.buildings.get(this.buildings.get(id)?.typeId)?.kind === 'fence';
      };
      const alongZ = isFence(0, 1) || isFence(0, -1), alongX = isFence(1, 0) || isFence(-1, 0);
      if (alongZ && !alongX && rotation % 2 === 0) rotation = (rotation + 1) % 4;
      else if (alongX && !alongZ && rotation % 2 === 1) rotation = (rotation + 3) % 4;
      target.rotation = rotation;
      target.open = false;
    }
    this.events.emit('building:placed', target);
    this.conveyor.markDirty();
    this.fluids?.markDirty?.();
    return { ok: true, building: target, upgraded: true };
  }

  /** 上書き設置の判定。置ける向き（ベルト・パイプの向きに合わせる）を rotation で返す */
  checkOverlay(def, target, rotation, ignoreCost) {
    if (def.kind === 'splitter' || def.kind === 'merger') {
      if (target.curve || target.shape?.curve) return { ok: false, reason: '曲がり角のベルトには置けません' };
      rotation = target.rotation;
    } else if (def.kind === 'pump') {
      if (pipeFrom(target) !== (target.rotation + 2) % 4) return { ok: false, reason: 'パイプの曲がり角には置けません（まっすぐな所に置いてください）' };
      // 流す向きは選べる（パイプの軸に合わない向きなら、パイプの向きにそろえる）
      if (rotation !== target.rotation && rotation !== (target.rotation + 2) % 4) rotation = target.rotation;
    } else {
      rotation = 0;
    }
    const cost = this.placementCost(def, {});
    if (!ignoreCost && !this.creative) {
      // 置き換えるパイプ・ベルトの素材は返ってくるので、それも足して払えるか調べる
      const refund = this.placementCost(this.data.buildings.get(target.typeId), target);
      const short = cost.filter((entry) => this.materials.count(entry.item) + (refund.find((back) => back.item === entry.item)?.amount ?? 0) < entry.amount);
      if (short.length) return { ok: false, reason: `素材が足りません（${cost.map((entry) => `${this.data.itemName(entry.item)}×${entry.amount}`).join('、')}）` };
    }
    return { ok: true, cells: buildingCells(def, { x: target.x, y: target.y ?? 0, z: target.z, rotation }), replace: target.id, rotation, y: target.y ?? 0 };
  }

  checkPlacement(typeId, x, z, rotation, options = {}) {
    const layer = this.layerFor(this.data.buildings.get(typeId), x, z, rotation, options.y);
    return this.inLayer(layer, () => this.checkInLayer(typeId, x, z, rotation, options));
  }

  checkInLayer(typeId, x, z, rotation, { ignoreCost = false, y = 0, shape = null, path = null, ends = null, restoring = false, unlockedBy = null, hubKey = null } = {}) {
    const def = this.data.buildings.get(typeId);
    if (!def) return { ok: false, reason: '未定義の設備です' };
    // 巨大Hubの部品: 場所は本体を建てるときに調べてある
    if (hubKey) return !restoring && this.giantHub.partBlocked(def, { x, y, z, rotation }) ? { ok: false, reason: 'ほかの物と重なっています' } : { ok: true, nodeId: null, cells: [] };
    if (!this.isUnlocked(typeId) && !(unlockedBy && this.isUnlocked(unlockedBy))) return { ok: false, reason: 'まだ解放されていません' };
    if (!restoring) {
      const reason = this.giantHub.floorProblem(def, { x, y: y ?? 0, z, rotation, shape });
      if (reason) return { ok: false, reason };
    }
    if (def.lift && !shape?.lift) return { ok: false, reason: '上げる（下げる）高さを1段以上にしてください' };
    // 上書き設置（ロード時は置き換えない）
    if (!restoring && this.overlayKindOf(def)) {
      const target = this.overlayTargetAt(def, x, z, y);
      if (target) return this.checkOverlay(def, target, rotation, ignoreCost);
      if (def.kind === 'pump') return { ok: false, reason: 'ポンプは敷いたパイプの上に置いてください（まっすぐな所）' };
    }
    // 上位版への置き換え（2026-12-05 ユーザー）: ベルト・リフト・パイプ・線路をなぞると、同じ種類の別の段階に置き換わる
    if (!restoring) {
      const upgrade = this.upgradeTargetAt(def, x, z, y);
      if (upgrade) return this.checkUpgrade(def, upgrade, ignoreCost, rotation);
    }
    if (def.kind === 'wire') return this.checkWireLink(def, ends, ignoreCost);
    if (def.kind === 'hub' && !restoring && this.hubPlaced) return { ok: false, reason: 'Hubはワールドに1つだけです' };
    if (def.id === GIANT_HUB_ID) return this.giantHub.checkPlacement(def, x, z, { ignoreCost, restoring });
    if (!restoring && !def.groupOf) {
      const reason = this.giantHub.reservedProblem(def, { x, y: y ?? this.giantHub.core?.y ?? 0, z, rotation, shape });
      if (reason) return { ok: false, reason };
    }
    if (!restoring && this.isOnFarm(def, { x, y, z, rotation, shape })) return { ok: false, reason: '畑の上には建てられません' };
    if (def.kind === 'pole') return this.checkVertexPlacement(def, x, z, path, ignoreCost);
    if (def.groupOf) return this.checkGroupPlacement(def, x, z, rotation, { ignoreCost, y });
    if (def.kind === 'foundation') return this.checkFoundationPlacement(def, x, z, ignoreCost, y, restoring);
    if (def.kind === 'roof') return this.roofs.checkPlacement(def, x, z, { ignoreCost, y });
    if (def.placement === 'edge') return this.walls.checkPlacement(def, x, z, rotation, { ignoreCost, y, shape });

    if (def.kind === 'space_elevator') {
      for (const other of this.buildings.values()) if (other.typeId === typeId) return { ok: false, reason: `${def.name}はワールドに1つだけです` };
    }
    const cells = buildingCells(def, { x, y, z, rotation, shape });
    if (def.deathCrate && this.fitsInCave(cells)) return { ok: true, nodeId: null, cells };
    const hubArea = def.kind === 'hub' && !restoring ? this.hubArea?.() : null;
    if (this.cave) {
      const reason = this.caveProblem(def, cells);
      if (reason) return { ok: false, reason };
    }
    if (hubArea && cells.some((cell) => Math.hypot(cell.x + 0.5 - hubArea.x, cell.z + 0.5 - hubArea.z) > hubArea.radius)) return { ok: false, reason: '最初のHubは、脱出ポッドの近くに建ててください' };
    if (!cells.every((cell) => this.grid.isInside(cell.x, cell.z))) return { ok: false, reason: 'ワールドの外です' };
    if (!this.cave && cells.some((cell) => cell.y < 0)) return { ok: false, reason: '地面より下には置けません' };
    if (this.roofs.cutsThrough(cells)) return { ok: false, reason: '屋根と重なっています' };
    // 高さの上限は、その場所の床（地形・ブロック類の上面）からの高さ。谷に渡した土台の上にも置ける（#740）
    if (cells.length) {
      const base = Math.min(...cells.map((cell) => cell.y));
      const floor = Math.max(...cells.map((cell) => this.groundLevel(cell.x, cell.z)));
      if (base - floor > this.buildConfig.maxLevel) return { ok: false, reason: `地面から高さ${this.buildConfig.maxLevel}より上には置けません` };
    }

    let nodeId = null;
    // 線路・トラック用の道・車両は坂に沿うので段の高さ、ほかは坂・斜めブロック・斜面の上の端より下に置けない
    // 坂ベルト（2026-12-16）は坂に沿って低い側の段に置く
    const slopeBelt = def.kind === 'belt' && shape?.slope ? this.slopeBeltFits(x, z, rotation, shape.slope) : false;
    if (def.kind === 'belt' && shape?.slope && !slopeBelt) return { ok: false, reason: '坂ベルトは、上る向きの合った坂（地形の斜面・斜めブロック）の上にだけ置けます' };
    const followsSlope = ['rail', 'truck_route', 'vehicle'].includes(def.kind) || slopeBelt;
    for (const cell of cells) {
      const floor = followsSlope ? this.groundLevel(cell.x, cell.z) : this.groundTop(cell.x, cell.z);
      if (cell.y < floor) return { ok: false, reason: '地面より下には置けません' };
    }
    const ground = cells.filter((cell) => cell.y === this.groundLevel(cell.x, cell.z));
    // 坂（地形の斜面・斜めブロック・斜面）の上には、線路・トラック用の道・車両しか置けない
    if (!['rail', 'truck_route', 'vehicle'].includes(def.kind) && !slopeBelt && ground.some((cell) => this.slopeDirAt(cell.x, cell.z) >= 0)) {
      return { ok: false, reason: '坂の上には置けません（土台で平らにしてください）' };
    }
    // 2026-12-03 ユーザー指定: 地面の高さがそろっていなくても、一番高い所に乗せて置ける（低い所は浮く）
    if (def.placement === 'resource_node') {
      if (!ground.length) return { ok: false, reason: '資源鉱床の上に置いてください' };
      // 採掘機: 地面のセルがすべて同じ鉱床である必要がある
      const first = this.grid.get(ground[0].x, ground[0].z);
      const allSameNode = first?.type === CellType.NODE && ground.every((cell) => {
        const info = this.grid.get(cell.x, cell.z);
        return info?.type === CellType.NODE && info.refId === first.refId;
      });
      if (!allSameNode) return { ok: false, reason: def.nodeResources ? '地下水源・原油源の上に置いてください' : '資源鉱床の上に置いてください' };
      const resource = this.nodeOf(first.refId)?.resource;
      if (def.nodeResources ? !def.nodeResources.includes(resource) : isFluidItem(this.data, resource)) {
        return { ok: false, reason: def.nodeResources ? `${def.nodeResources.map((item) => this.data.itemName(item)).join('・')}の源の上に置いてください` : '液体の源には抽出機を置いてください' };
      }
      nodeId = first.refId;
    } else if (def.placement === 'water_surface') {
      // 揚水ポンプ: 池・湖の水面（地面の高さ）に置く。占有する地面のセルがすべて水面である必要がある
      const isWater = (cell) => {
        const info = this.grid.get(cell.x, cell.z);
        return info?.type === CellType.OBSTACLE && info.refId === 'lake';
      };
      if (ground.length !== groundCells(def, { x, y, z, rotation, shape }).length || !ground.every(isWater)) return { ok: false, reason: '池・湖の水面に置いてください' };
    } else if (def.kind === 'vehicle' ? ground.some((cell) => this.grid.get(cell.x, cell.z) && this.grid.get(cell.x, cell.z).type !== CellType.TRANSPORT) : ground.some((cell) => this.grid.get(cell.x, cell.z) && cell.y <= this.terrainTop(cell.x, cell.z))) {
      // 地面の高さでは2次元の占有で重なりを見る。浮かせた土台の上は、下の物とは space（3次元）で見る
      // 車両は道やベルトの上にも置ける
      return { ok: false, reason: cells.some((cell) => this.caveCell(cell.x, cell.z)?.open) ? '洞窟の入口には置けません' : 'ほかの物と重なっています' };
    }
    // 木・岩の上空は obstacleHeight より上なら通せる。外周の丘は不可
    for (const cell of cells) {
      const groundY = this.groundLevel(cell.x, cell.z);
      if (cell.y === groundY) continue;
      const info = this.grid.get(cell.x, cell.z);
      const lowObstacle = info?.refId !== 'lake' && cell.y - groundY < this.buildConfig.obstacleHeight;
      if (info?.type === CellType.OBSTACLE && (info.refId === 'border' || lowObstacle)) {
        return { ok: false, reason: info.refId === CAVE_OPENING ? '洞窟の入口には置けません' : '木や岩、丘と重なっています' };
      }
    }
    if (cells.some((cell) => this.cellTaken(cell, followsSlope))) return { ok: false, reason: 'ほかの物と重なっています' };
    // 壁はマスを占有しないので、設備の中を壁が通る置き方はここで止める（読み込みでは今ある物をそのまま戻す）
    if (!restoring && this.walls.cutsThrough(cells)) return { ok: false, reason: '壁をまたいで置けません' };
    // ロード時は、エリアの中に置いてあった物が先に読み込まれていてもよいので調べない
    if (def.area && !restoring) {
      const reason = this.challengeAreaProblem(def, x, y, z, rotation);
      if (reason) return { ok: false, reason };
    }

    const cost = this.placementCost(def, { shape });
    if (!ignoreCost && !this.creative && !(def.kind === 'container' && this.carriedContainers.length) && !this.materials.hasAll(cost)) {
      const text = cost.map((entry) => `${this.data.itemName(entry.item)}×${entry.amount}`).join('、');
      return { ok: false, reason: `素材が足りません（${text}）` };
    }
    return { ok: true, nodeId, cells };
  }

  /** 落とし物ボックスだけは洞窟の床にも置ける（ほかの建築は、まだ洞窟の中に置けない） */
  fitsInCave(cells) {
    return cells.every((cell) => {
      const cave = this.caveCell(cell.x, cell.z);
      return cave && !cave.open && cave.slope < 0 && cell.y >= cave.floor && cell.y < cave.ceil && !this.space.get(cell.x, cell.y, cell.z);
    }) && cells.some((cell) => cell.y === this.caveCell(cell.x, cell.z).floor);
  }

  /** Hub（どちらの大きさでも）が建っているか */
  get hubPlaced() {
    for (const building of this.buildings.values()) if (this.data.buildings.get(building.typeId)?.kind === 'hub') return true;
    return false;
  }

  /** エリア一体の設備の、エリアのマス */
  areaCells(def, building) {
    return footprintCells(building.x, building.z, def.size, building.rotation);
  }

  /** エリア一体のチャレンジ端末を置けない理由（置けるなら null）。エリア全体が平らで空いている必要がある */
  challengeAreaProblem(def, x, y, z, rotation) {
    for (const cell of footprintCells(x, z, def.size, rotation)) {
      if (!this.grid.isInside(cell.x, cell.z)) return 'ワールドの外です';
      if (this.slopeDirAt(cell.x, cell.z) >= 0 || this.groundLevel(cell.x, cell.z) !== y) return 'エリア全体が平らな所に置いてください（土台で平らにできます）';
      if (this.challengeAreas.has(`${cell.x},${cell.z}`)) return 'ほかのチャレンジ端末のエリアと重なっています';
      const onFoundation = y > this.terrainTop(cell.x, cell.z);
      if (this.grid.get(cell.x, cell.z) && !onFoundation) return 'エリアの中にほかの物があります';
      for (let level = y; level < y + 3; level += 1) if (this.space.get(cell.x, level, cell.z)) return 'エリアの中にほかの物があります';
    }
    return null;
  }

  /**
   * 2×2 の土台・畑土台（2026-12-05）: 置くと 1×1 のハーフ（groupOf）4枚になる。
   * 判定は4マスそれぞれをハーフとして見る。費用は 2×2 の分（ハーフ4枚分）
   */
  groupCells(def, x, z) {
    const tile = def.tile ?? 2;
    const cells = [];
    for (let dx = 0; dx < tile; dx += 1) for (let dz = 0; dz < tile; dz += 1) cells.push({ x: x + dx, z: z + dz });
    return cells;
  }

  checkGroupPlacement(def, x, z, rotation, { ignoreCost = false, y = null } = {}) {
    if (!this.isUnlocked(def.id)) return { ok: false, reason: 'まだ解放されていません' };
    const child = this.data.buildings.get(def.groupOf);
    if (!child) return { ok: false, reason: '未定義の設備です' };
    if (y === null || y === undefined) y = this.groupTop(def, x, z);
    for (const cell of this.groupCells(def, x, z)) {
      const check = child.kind === 'foundation' ? this.checkFoundationPlacement(child, cell.x, cell.z, true, y) : this.checkPlacement(child.id, cell.x, cell.z, rotation, { ignoreCost: true, y, restoring: true });
      if (!check.ok) return check;
    }
    if (!ignoreCost && !this.creative && !this.materials.hasAll(def.cost ?? [])) {
      const text = (def.cost ?? []).map((entry) => `${this.data.itemName(entry.item)}×${entry.amount}`).join('、');
      return { ok: false, reason: `素材が足りません（${text}）` };
    }
    return { ok: true, cells: [] };
  }

  groupTop(def, x, z) {
    return this.foundationGroundY(def, x, z);
  }

  placeGroup(def, x, z, rotation, options = {}) {
    options = { ...options, y: options.y ?? this.groupTop(def, x, z) };
    const check = this.checkGroupPlacement(def, x, z, rotation, { y: options.y });
    if (!check.ok) return check;
    if (!this.creative) for (const entry of def.cost ?? []) this.materials.remove(entry.item, entry.amount);
    let last = null;
    for (const cell of this.groupCells(def, x, z)) {
      const result = this.place(def.groupOf, cell.x, cell.z, rotation, null, { ...options, free: true, unlockedBy: def.id, plot: def.surface === 'farm' ? { x, z } : undefined });
      if (result.ok) last = result.building;
    }
    return last ? { ok: true, building: last } : { ok: false, reason: '置けませんでした' };
  }

  /** ブロック類を地面に置くときの高さ（占める範囲の一番高い地形の上） */
  foundationGroundY(def, x, z) {
    const top = Math.max(...tileCells(def, x, z).map((cell) => this.terrainTop(cell.x, cell.z)));
    return def.ramp || def.surface === 'farm' ? top : top + 1;
  }

  /** ブロック類の設置判定。占める立方体のマスがすべて空いていれば、地面から離れていても置ける（#740） */
  checkFoundationPlacement(def, x, z, ignoreCost, y = null, restoring = false) {
    const level = y ?? this.foundationGroundY(def, x, z);
    for (const cell of tileCells(def, x, z)) {
      const check = this.checkFoundationCell(cell.x, cell.z, level, def, restoring);
      if (!check.ok) return check;
    }
    if (!ignoreCost && !this.creative && !this.materials.hasAll(def.cost ?? [])) return { ok: false, reason: '素材が足りません' };
    return { ok: true, cells: [] };
  }

  /** 1マス分の判定。restoring（読み込み）では、2.11.0 より前に地面と同じ高さに敷いた土台もそのまま戻す */
  checkFoundationCell(x, z, level, def, restoring = false) {
    if (!this.grid.isInside(x, z)) return { ok: false, reason: 'ワールドの外です' };
    const info = this.grid.get(x, z);
    if (info?.type === CellType.OBSTACLE && info.refId === 'border') return { ok: false, reason: 'ワールドの外です' };
    const terrainY = this.terrainTop(x, z);
    const onGround = level <= terrainY;
    const cell = { x, y: this.foundationCellY(def, level), z };
    if (this.cave) {
      // 床と同じ高さに敷く畑は、床の1段下のマスにあるものとして数えている
      const reason = this.caveProblem(def, [{ x, y: Math.max(cell.y, terrainY), z }]);
      if (reason) return { ok: false, reason };
    }
    const flush = !def.ramp && level === terrainY && (def.surface === 'farm' || restoring);
    if (cell.y < terrainY && !flush) return { ok: false, reason: '地面と重なっています。高さを上げてください', buried: true };
    const top = this.buildConfig.blockTop ?? 64;
    if (cell.y + 1 > top) return { ok: false, reason: `高さ${top}より上には置けません` };
    if (info?.type === CellType.OBSTACLE && info.refId !== 'lake' && cell.y < this.terrainLevel(x, z) + (this.buildConfig.obstacleHeight ?? 2)) {
      return { ok: false, reason: info.refId === CAVE_OPENING ? '洞窟の入口には置けません' : '木や岩と重なっています。高さを上げてください' };
    }
    if (info?.type === CellType.NODE && onGround) return { ok: false, reason: '鉱床と重なっています。高さを上げてください' };
    const sameCell = this.foundationsAt(x, z).some((other) => this.foundationCellY(this.data.buildings.get(other.typeId), other.y ?? 0) === cell.y);
    if (sameCell) return { ok: false, reason: 'すでにブロックや土台があります' };
    // 地面に敷く物は、2次元の占有（ターミナルの道など、立方体を占めない物）も見る
    if (onGround && info && info.type !== CellType.OBSTACLE) return { ok: false, reason: 'ほかの物と重なっています' };
    if (!flush && this.cellTaken(cell)) return { ok: false, reason: 'ほかの物と重なっています' };
    return { ok: true };
  }

  /**
   * 土台に道路の塗装をする（pattern が null なら消す）。塗れたら true
   * part: 塗装の区画（tile×tile）の中のどのマスか { dx, dz, tile }。模様はその区画の大きさで描く
   */
  paintFoundation(x, z, pattern, rotation, part = null) {
    const id = this.foundationAt.get(`${x},${z}`);
    const building = id ? this.buildings.get(id) : null;
    if (!building || this.data.buildings.get(building.typeId)?.ramp) return false;
    building.paint = pattern ? { pattern, rotation, ...(part ? { part } : {}) } : null;
    this.events.emit('foundation:painted', building);
    return true;
  }

  /**
   * 設備が、地形から level 段目の高さ（0 = 地面に置いた物の段）にあるか。撤去の高さ切り替え用。
   * 土台は上面の1つ下のブロックの段、壁・電柱は立っている範囲、電線は両端の間の高さで見る
   */
  isAtLevel(building, level) {
    return this.inLayer(Boolean(building.inCave), () => this.isAtLayerLevel(building, level));
  }

  isAtLayerLevel(building, level) {
    const def = this.data.buildings.get(building.typeId);
    const y = building.y ?? 0;
    // 地形の斜面では、坂に沿う物（下の端）と上に乗る物（上の端）のどちらも 0 段目
    const matches = (x, z, from, to) => {
      const top = this.terrainTop(x, z) + level;
      const bottom = level === 0 ? this.terrainLevel(x, z) : top;
      return from <= top + 1e-6 && to > bottom + 1e-6;
    };
    if (def.kind === 'foundation') {
      return tileCells(def, building.x, building.z).some((cell) => {
        const from = Math.max(this.foundationCellY(def, y), this.terrainLevel(cell.x, cell.z)); // 地形と同じ高さに敷いた土台は 0 段目
        return matches(cell.x, cell.z, from, from + 1);
      });
    }
    if (def.kind === 'wall') return wallSegments(def, building).some((segment) => matches(segment.x, segment.z, y, y + (def.wallHeight ?? 2)));
    if (def.kind === 'roof') return RoofSystem.tileCells(def, building).some((cell) => matches(cell.x, cell.z, y, y + ROOF_THICKNESS));
    if (def.kind === 'pole') return matches(building.x, building.z, Math.floor(y), y + 1);
    if (def.kind === 'wire') {
      const heights = (building.path ?? []).map((point) => point.y ?? 0);
      const from = Math.floor(Math.min(...heights));
      return (building.path ?? []).some((point) => matches(Math.floor(point.x), Math.floor(point.z), from, Math.max(...heights) + 1e-3));
    }
    return buildingCells(def, building).some((cell) => matches(cell.x, cell.z, cell.y, cell.y + 1));
  }

  /** マス (x, z) の、上面が高さ y の畑（無ければ null） */
  farmAt(x, z, y) {
    return this.foundationsAt(x, z).find((building) => (building.y ?? 0) === y && this.data.buildings.get(building.typeId)?.surface === 'farm') ?? null;
  }

  /**
   * 畑の上に建てようとしているか（2.75.0）。畑は1つの物として扱い、耕す前でも上には建てられない。
   * 畑より高い所を通す物・屋根と、畑のまわりに立てる柵や電柱は建てられる
   */
  isOnFarm(def, placement) {
    const { x, z } = placement;
    const y = placement.y ?? 0;
    if (def.kind === 'vehicle' || def.kind === 'roof' || def.kind === 'wire' || def.deathCrate) return false;
    if (def.kind === 'foundation') return tileCells(def, x, z).some((cell) => this.farmAt(cell.x, cell.z, this.foundationCellY(def, y)));
    // 縁や角に立つ物は、同じ畑の内側に立つときだけ
    const sameField = (cells, floorOf) => {
      const fields = cells.map((cell) => {
        const farm = this.farmAt(cell.x, cell.z, floorOf(cell));
        return farm ? `${farm.plot?.x ?? farm.id},${farm.plot?.z ?? ''}` : null;
      });
      return Boolean(fields[0]) && fields.every((field) => field === fields[0]);
    };
    if (def.kind === 'pole') return sameField([{ x: x - 1, z: z - 1 }, { x, z: z - 1 }, { x: x - 1, z }, { x, z }], (cell) => this.groundTop(cell.x, cell.z));
    if (def.placement === 'edge') {
      return wallSegments(def, { ...placement, y }).some((segment) => sameField(sideCells(segment).map(([cx, cz]) => ({ x: cx, z: cz })), () => y));
    }
    return buildingCells(def, { ...placement, y }).some((cell) => this.farmAt(cell.x, cell.z, cell.y));
  }

  foundationAtCell(x, z) {
    const id = this.foundationAt.get(`${x},${z}`);
    return id ? this.buildings.get(id) ?? null : null;
  }

  /**
   * 電柱（頂点に立つ）の設置判定（仕様15-1）。設備ブロックの内部（同じ設備のセルに囲まれた頂点）には置けない。
   */
  checkVertexPlacement(def, x, z, path, ignoreCost) {
    const border = this.buildConfig.border ?? 2;
    const inside = (vx, vz) => this.grid.endless || (vx >= border && vz >= border && vx <= this.grid.sizeX - border && vz <= this.grid.sizeZ - border);
    const ownerAt = (cx, cz) => {
      const id = this.space.get(cx, this.groundLevel(cx, cz), cz);
      if (!id) return null;
      const kind = this.data.buildings.get(this.buildings.get(id)?.typeId)?.kind;
      return kind === 'belt' || kind === 'splitter' || kind === 'merger' || kind === 'pipe' ? null : id;
    };
    {
      if (!inside(x, z)) return { ok: false, reason: 'ワールドの外です' };
      if (this.poleAt.has(vertexKey(x, z))) return { ok: false, reason: 'すでに電柱があります' };
      if (this.cave) {
        const reason = this.caveProblem(def, this.columnsOf(def, x, z).map((cell) => ({ ...cell, y: this.groundTop(cell.x, cell.z) })));
        if (reason) return { ok: false, reason };
      }
      const around = [ownerAt(x - 1, z - 1), ownerAt(x, z - 1), ownerAt(x - 1, z), ownerAt(x, z)];
      if (around[0] && around.every((id) => id === around[0])) return { ok: false, reason: '設備の内部には置けません' };
    }
    const cost = this.placementCost(def, { path });
    if (!ignoreCost && !this.creative && !this.materials.hasAll(cost)) {
      const text = cost.map((entry) => `${this.data.itemName(entry.item)}×${entry.amount}`).join('、');
      return { ok: false, reason: `素材が足りません（${text}）` };
    }
    return { ok: true, cells: [] };
  }

  /**
   * 電線の設置判定（2026-12-02 ユーザー指定）。電線は「電柱→電柱」か「電柱→設備の接続口」だけ。
   * 地面には置けない。設備どうしを直接はつなげない。同じ組を2本つながない。長さは config.power.wireMaxLength まで。
   * @param {[string,string]} ends 両端の設備ID
   */
  checkWireLink(def, ends, ignoreCost) {
    if (def.hose) return this.checkHoseLink(def, ends, ignoreCost);
    if (!ends || !ends[0]) return { ok: false, reason: '電柱か設備の接続口（矢印）から引いてください' };
    if (!ends[1]) return { ok: false, reason: '電線は電柱か設備の接続口（矢印）につないでください（地面には置けません）' };
    const [a, b] = ends.map((id) => this.buildings.get(id));
    if (!a || !b) return { ok: false, reason: 'つなぐ先がありません' };
    if (a.id === b.id) return { ok: false, reason: '別の電柱か設備を選んでください' };
    const defA = this.data.buildings.get(a.typeId);
    const defB = this.data.buildings.get(b.typeId);
    if (!isWireAnchorDef(defA) || !isWireAnchorDef(defB)) return { ok: false, reason: '電線は電柱か、電気を使う・作る設備にだけつなげます' };
    if (defA.kind !== 'pole' && defB.kind !== 'pole') return { ok: false, reason: '設備どうしは直接つなげません（間に電柱を立ててください）' };
    for (const other of this.buildings.values()) {
      if (other.ends && other.ends.includes(a.id) && other.ends.includes(b.id)) return { ok: false, reason: 'すでに電線でつながっています' };
    }
    const length = wireLength([connectorPoint(defA, a), connectorPoint(defB, b)]);
    const max = lineMaxLength(def, this.data.config);
    // ロード時（ignoreCost）は長さで弾かない（古いセーブの置き換えで長くなることがある）
    if (!ignoreCost && length > max) return { ok: false, reason: `電線が長すぎます（${Math.round(length)} / 最大 ${max} ブロック）` };
    if (!ignoreCost && (a.inCave || b.inCave) && this.wireHitsRock(connectorPoint(defA, a), connectorPoint(defB, b))) {
      return { ok: false, reason: '電線が岩に当たります。通路や入口の坂を通るように、電柱を立ててつないでください' };
    }
    return this.checkLineCost(def, ignoreCost, length);
  }

  checkLineCost(def, ignoreCost, length) {
    const cost = this.placementCost(def, {});
    if (!ignoreCost && !this.creative && !this.materials.hasAll(cost)) {
      const text = cost.map((entry) => `${this.data.itemName(entry.item)}×${entry.amount}`).join('、');
      return { ok: false, reason: `素材が足りません（${text}）` };
    }
    return { ok: true, cells: [], length };
  }

  /** 給水ホースの設置判定（仕様 #852）。給水口か水源と、スプリンクラーを結ぶ。1つに def.maxLinks 台まで、スプリンクラーは1本だけ */
  checkHoseLink(def, ends, ignoreCost) {
    const target = '給水口か水源かスプリンクラー（矢印）';
    if (!ends?.[0]) return { ok: false, reason: `${target}から引いてください` };
    if (!ends[1]) return { ok: false, reason: `給水ホースは${target}につないでください` };
    const [a, b] = ends.map((id) => this.buildings.get(id));
    if (!a || !b) return { ok: false, reason: 'つなぐ先がありません' };
    const defs = [a, b].map((building) => this.data.buildings.get(building.typeId));
    if (!defs.every(isHoseAnchorDef)) return { ok: false, reason: '給水ホースは給水口・水源・スプリンクラーにだけつなげます' };
    const [source, sprinkler] = isHoseSourceDef(defs[0]) ? [a, b] : [b, a];
    if (isHoseSourceDef(defs[0]) === isHoseSourceDef(defs[1])) return { ok: false, reason: '給水ホースは、給水口か水源と、スプリンクラーを1台ずつ結びます' };
    const used = this.hosesOf(sprinkler.id);
    if (used.some((hose) => hose.ends.includes(source.id))) return { ok: false, reason: 'すでに給水ホースでつながっています' };
    if (used.length) return { ok: false, reason: 'このスプリンクラーは、別の給水口か水源につながっています' };
    if (this.hosesOf(source.id).length >= def.maxLinks) {
      const { name } = this.data.buildings.get(source.typeId);
      return { ok: false, reason: `1つの${name}につなげるのは${def.maxLinks}台までです。${name}を増やしてください` };
    }
    const points = [connectorPoint(defs[0], a), connectorPoint(defs[1], b)];
    const length = wireLength(points);
    const max = lineMaxLength(def, this.data.config);
    if (!ignoreCost && length > max) return { ok: false, reason: `給水ホースが長すぎます（${Math.ceil(length)} / 最大 ${max} マス）` };
    if (!ignoreCost && (a.inCave || b.inCave) && this.wireHitsRock(...points, true)) return { ok: false, reason: '給水ホースが岩に当たります' };
    return this.checkLineCost(def, ignoreCost, length);
  }

  /** 給水口・水源・スプリンクラーにつながっている給水ホース */
  hosesOf(id) {
    return [...this.buildings.values()].filter((building) => building.ends?.includes(id) && this.data.buildings.get(building.typeId)?.hose);
  }

  /** 2点を結ぶ電線が、洞窟のまわりの岩（壁・床・天井・地面の下）を通るか */
  wireHitsRock(a, b, hose = false) {
    const length = wireLength([a, b]);
    const steps = Math.ceil(length * 4);
    const sag = wireSag(Math.hypot(b.x - a.x, b.z - a.z), hose);
    for (let i = 1; i < steps; i += 1) {
      const t = i / steps;
      const x = a.x + (b.x - a.x) * t;
      const y = a.y + (b.y - a.y) * t - sag * 4 * t * (1 - t);
      const z = a.z + (b.z - a.z) * t;
      const cave = this.caveCell(Math.floor(x), Math.floor(z));
      const inside = cave && y >= CaveField.floorAt(cave, x, z) && (cave.open || y < cave.ceil);
      if (!inside && y < this.inLayer(false, () => this.terrainSurface(x, z))) return true;
    }
    return false;
  }

  /** 電線の両端の接続位置（ワールド座標） */
  wirePathOf(ends) {
    return ends.map((id) => {
      const building = this.buildings.get(id);
      const point = connectorPoint(this.data.buildings.get(building.typeId), building);
      return { x: point.x, y: point.y, z: point.z };
    });
  }

  /**
   * 古い電線（境界線に沿う方式）を新しい電線に置き換える（ロード時。素材は使わない）。
   * @returns {number} 置き換えて引いた電線の数
   */
  convertLegacyWires(oldWires) {
    if (!oldWires.length) return 0;
    const links = legacyWireLinks(oldWires, [...this.buildings.values()], this.data);
    let count = 0;
    for (const ends of links) {
      const [a] = this.wirePathOf(ends);
      if (this.place('power_wire', Math.round(a.x), Math.round(a.z), 0, { ends, y: 0, legacy: true })?.ok !== false) count += 1;
    }
    return count;
  }

  /** 建設コスト。ベルト・パイプは占有セル数ぶん（階段・リフトは長さに比例。仮）。電線は1本ごと（ケーブル×1） */
  /**
   * コンベアリフト（2026-12-03 ユーザー「コンベアリフトを実装、Mk1などはベルトと同じ速度」）。
   * ベルトの垂直式（shape.lift）の部分は、同じ段階のコンベアリフト（def.lift、beltId で対応）として置く。
   * @returns {object|null} ベルトの def に対応するリフトの def
   */
  liftDefFor(def) {
    if (def?.kind !== 'belt' || def.lift) return null;
    for (const other of this.data.buildings.values()) if (other.lift && other.beltId === def.id) return other;
    return null;
  }

  placementCost(def, building) {
    // ベルトの垂直式の部分はコンベアリフトの素材
    if (building?.shape?.lift && this.liftDefFor(def)) def = this.liftDefFor(def);
    // 素材を変えた設備（costVersion）: 前の素材で建てた分は、撤去しても前の素材を返す
    const old = building?.costVersion && building.costVersion < (def.costVersion ?? 1);
    const base = (old ? def.previousCost : def.cost) ?? [];
    if (def.kind !== 'belt' && def.kind !== 'pipe') return base;
    const count = buildingCells(def, { x: 0, y: 0, z: 0, rotation: 0, shape: building.shape }).length;
    return base.map((entry) => ({ item: entry.item, amount: entry.amount * count }));
  }

  /**
   * 設備を設置する。
   * @param {object} [restore] ロード時に復元する状態（このときはコストを消費しない）
   */
  place(typeId, x, z, rotation, restore = null, options = {}) {
    const layer = this.layerFor(this.data.buildings.get(typeId), x, z, rotation, restore?.y ?? options.y);
    return this.inLayer(layer, () => this.placeInLayer(typeId, x, z, rotation, restore, options));
  }

  placeInLayer(typeId, x, z, rotation, restore, options) {
    // ベルトの垂直式の部分は、同じ段階のコンベアリフトとして置く（古いセーブのリフト付きベルトも読み込み時にリフトへ）
    const liftDef = (restore?.shape ?? options.shape)?.lift ? this.liftDefFor(this.data.buildings.get(typeId)) : null;
    if (liftDef) typeId = liftDef.id;
    if (!restore && this.data.buildings.get(typeId)?.groupOf) return this.placeGroup(this.data.buildings.get(typeId), x, z, rotation, options);
    const kind = this.data.buildings.get(typeId)?.kind;
    let y = restore?.y ?? options.y;
    // 電柱はいつも頂点の地面の上に立てる（古いセーブで埋まっていた電柱も持ち上げる）
    if (kind === 'pole') y = Math.max(y ?? -Infinity, this.vertexLevel(x, z));
    if (y === undefined) {
      if (kind === 'foundation') y = this.foundationGroundY(this.data.buildings.get(typeId), x, z);
      else if (kind === 'pole') y = this.vertexLevel(x, z);
      else if (kind === 'wire') y = 0; // 電線の高さは両端の接続位置（path）が持つ
      else if (kind === 'wall') y = this.walls.baseLevel(this.data.buildings.get(typeId), x, z, rotation);
      else if (kind === 'roof') y = this.roofs.defaultLevel(RoofSystem.tileCells(this.data.buildings.get(typeId), { x, z }));
      else y = 0;
    }
    const shape = restore?.shape ?? options.shape ?? null;
    const ends = restore?.ends ?? options.ends ?? null;
    let path = restore?.path ?? options.path ?? null;
    const check = this.checkPlacement(typeId, x, z, rotation, { ignoreCost: Boolean(restore) || Boolean(options.free), y, shape, path, ends, restoring: Boolean(restore), unlockedBy: options.unlockedBy, hubKey: restore?.hubKey ?? options.hubKey ?? null });
    if (kind === 'wire' && check.ok) path = this.wirePathOf(ends);
    if (!check.ok && !(restore && check.reason === 'まだ解放されていません')) return check;
    if (check.upgrade) return this.upgradeInPlace(this.buildings.get(check.upgrade), this.data.buildings.get(typeId), { free: Boolean(options.free), rotation: check.rotation });
    if (check.replace) {
      // 上書き設置: そのセルのパイプ・ベルトを外して（素材と中身は返す）、その向き・高さで置く
      const target = this.buildings.get(check.replace);
      if (!target || !this.remove(target.id, { replaced: true })) return { ok: false, reason: '置き換えられませんでした' };
      x = target.x;
      z = target.z;
      y = check.y;
      rotation = check.rotation;
    }

    const def = this.data.buildings.get(typeId);
    if (typeId === GIANT_HUB_ID) {
      rotation = 0;
      if (!restore) {
        y = check.y;
        this.giantHub.clearObstacles?.(x, z, def.size.width, def.size.depth);
      }
    }
    const usesCarried = def.kind === 'container' && this.carriedContainers.length > 0;
    if (!restore && !options.free && !this.creative && !usesCarried) {
      for (const entry of this.placementCost(def, { shape, path })) this.materials.remove(entry.item, entry.amount);
    }

    const id = restore?.id ?? `b${this.nextId}`;
    const numericId = Number(String(id).slice(1));
    if (Number.isFinite(numericId)) this.nextId = Math.max(this.nextId, numericId + 1);

    const building = {
      id,
      typeId,
      x,
      y,
      z,
      rotation,
      shape,
      nodeId: check.nodeId ?? restore?.nodeId ?? null,
      recipeId: restore?.recipeId ?? def.defaultRecipe ?? null,
      input: restore?.input ?? null, // { item, amount }
      output: restore?.output ?? null, // { item, amount }
      progress: restore?.progress ?? 0,
      clockSpeed: restore?.clockSpeed ?? def.defaultClockSpeed ?? 1,
      // 起動にかかる残りTick（採掘機は設置直後に起動時間がある。10秒）
      startupTicks: restore?.startupTicks ?? Math.round((def.startupSeconds ?? 0) * this.tps),
      running: false,
    };
    if (this.cave) building.inCave = true; // 洞窟の中にある（高さから分かるので、セーブには書かない）
    // 巨大Hubの部品（hubId = 本体の設備ID、hubKey = どの部品か）
    if (restore?.hubKey ?? options.hubKey) {
      building.hubId = restore?.hubId ?? options.hubId;
      building.hubKey = restore?.hubKey ?? options.hubKey;
    }
    if (def.kind === 'belt') building.items = restore?.items ?? [];
    if (def.kind === 'wire') {
      building.path = path;
      building.ends = [...ends];
    }
    if (def.kind === 'pole') this.poleAt.set(vertexKey(x, z), id);
    if (def.kind === 'foundation') {
      building.paint = restore?.paint ?? null;
      // 置いたときの大きさ（2026-12-02 に土台を2×2→1×1にした。古いセーブの見分けに使う）
      building.tile = def.tile ?? 1;
      // 畑（2026-12-16）: 畑土台（2×2）から置いた4枚は、左下の角を plot に持つ（2×2 を畑の1マスとして扱う）
      if (def.surface === 'farm') building.plot = restore?.plot ?? options.plot ?? null;
    }
    if (def.kind === 'cloud_io') building.cloudItem = restore?.cloudItem ?? null;
    if (def.kind === 'station') {
      const count = [...this.buildings.values()].filter((entry) => entry.typeId === typeId).length + 1;
      const label = { passenger_station: '旅客駅', passenger_terminal: '旅客ターミナル', freight_terminal: '貨物ターミナル', passenger_station_w: '旅客駅', freight_station: '貨物駅', container_terminal: 'コンテナターミナル', container_terminal_road: 'コンテナターミナル' }[typeId] ?? '駅';
      if (def.gauge === 2) building.stationMode = restore?.stationMode ?? 'unload';
      if (def.gauge === 2) building.fuelFluid = restore?.fuelFluid ?? null;
      if (typeId === 'freight_station') building.cargoIn = restore?.cargoIn ?? {};
      building.stationName = restore?.stationName ?? `${label} ${count}`;
    }
    if (restore?.fluidIn) building.fluidIn = restore.fluidIn;
    if (restore?.fluidOut) building.fluidOut = restore.fluidOut;
    if (restore?.ventGas) building.ventGas = true; // 前のセーブの石油コークス作り（fuelMigration.js の migrateGasRecipes）
    if (restore?.fluidOut2) building.fluidOut2 = restore.fluidOut2; // 2つ目の液体の出口（分解機、2026-12-16）
    if (def.kind === 'processor') {
      // 加工設備の材料置き場: 材料ごとの量 { item: amount }（固体・液体とも。2026-11-27 から複数の材料に対応）
      // 古いセーブの input / fluidIn（材料1つ）はここへ移す
      building.inputs = { ...(restore?.inputs ?? {}) };
      for (const legacy of [restore?.input, restore?.fluidIn]) {
        if (legacy?.item && legacy.amount > 0) building.inputs[legacy.item] = (building.inputs[legacy.item] ?? 0) + legacy.amount;
      }
      building.input = null;
      building.fluidIn = null;
    }
    if (def.kind === 'fluid_tank') building.fluidStore = restore?.fluidStore ?? { item: null, amount: 0 };
    if (hasSlots(def)) {
      building.slots = restore?.slots ?? Array.from({ length: def.containerSlots ?? 2 }, () => null);
      // コンテナターミナルは新しく置くと「載せ替え」（列車⇔トラック、2026-12-05）
      building.platformMode = restore?.platformMode ?? (def.id === 'container_terminal_road' && !restore ? 'relay' : 'unload');
    }
    if (typeId === 'container_loader') {
      const count = [...this.buildings.values()].filter((entry) => entry.typeId === typeId).length + 1;
      building.stationName = restore?.stationName ?? `積み下ろし場 ${count}`;
    }
    if (def.kind === 'truck_terminal' && def.fluidDock) {
      // 液体トラックターミナル（2026-12-16）: 荷物置き場の代わりにタンク。積む=fluidIn（パイプから）、降ろす=fluidOut（パイプへ）
      building.platformMode = restore?.platformMode === 'load' ? 'load' : 'unload';
      const count = [...this.buildings.values()].filter((entry) => entry.typeId === typeId).length + 1;
      building.stationName = restore?.stationName ?? `液体ターミナル ${count}`;
    } else if (def.kind === 'truck_terminal') {
      // 荷物置き場（倉庫と同じ枠の数え方）。止まったトラックの荷台と品物を出し入れする（2026-12-05）
      building.cargoStore = { ...(restore?.cargoStore ?? {}) };
      building.platformMode = restore?.platformMode === 'load' ? 'load' : 'unload';
      // 古いセーブ: コンテナ置き場のコンテナの中身を荷物置き場へ移す（入りきらない分はコンテナのまま持ち運びへ）
      for (const slot of restore?.slots ?? []) {
        if (!slot?.storage) continue;
        const box = new StorageBox(building.cargoStore, def.stacks ?? 48, (item) => this.data.stackSize(item));
        const left = {};
        for (const [item, amount] of Object.entries(slot.storage)) {
          const put = box.add(item, amount);
          if (amount - put > 0) left[item] = amount - put;
        }
        if (Object.keys(left).length) this.carriedContainers.push({ storage: left });
      }
      const count = [...this.buildings.values()].filter((entry) => entry.typeId === typeId).length + 1;
      building.stationName = restore?.stationName ?? `ターミナル ${count}`;
    }
    if (def.kind === 'gate') {
      building.gateRole = restore?.gateRole ?? 'start';
      building.course = restore?.course ?? 1;
      building.order = restore?.order ?? 1;
    }
    if (def.generatorMW || def.kind === 'truck_terminal' || def.fuelSlots) {
      building.fuel = restore?.fuel ?? null;
      building.fuelEnergy = restore?.fuelEnergy ?? 0;
    }
    if (def.kind === 'battery') building.charge = restore?.charge ?? 0;
    if (def.kind === 'space_elevator') building.cargoStore = { ...(restore?.cargoStore ?? {}) }; // 今の便に要らない品物の置き場（2026-12-25）
    // どの素材で建てたか。記録のない前のセーブの分は 1（変える前の素材）
    if (def.costVersion) building.costVersion = restore ? restore.costVersion ?? 1 : def.costVersion;
    if (restore?.tripped) building.tripped = true; // 電力不足で落ちたまま（power.js の restart で戻す）
    // 2026-12-05: 柵の扉・信号回路・投入機・水源の状態
    if (def.gate) building.open = restore?.open ?? false;
    if (def.kind === 'transformer') {
      building.mode = restore?.mode ?? 'on';
      building.pulseSeconds = restore?.pulseSeconds ?? 60;
    }
    if (def.kind === 'repeater') building.delay = restore?.delay ?? 1;
    if (def.kind === 'dispenser') building.held = restore?.held ?? null;
    // ガンスミス台: カスタマイズ中の銃（倉庫と同じで、取り出すまで台に置いたまま。2026-12-23）
    if (def.kind === 'gunsmith') building.benchGun = this.data.items.has(restore?.benchGun) ? restore.benchGun : null;
    if (def.kind === 'water_inlet' || (def.kind === 'water_trough' && !def.sprinkler)) building.fluidStore = restore?.fluidStore ?? { item: null, amount: 0 };
    if (isStorageDef(def)) {
      // コンテナは持ち運び中のものがあれば、その中身ごと置く
      const carried = !restore && def.kind === 'container' ? this.carriedContainers.shift() : null;
      building.storage = { ...(restore?.storage ?? carried?.storage ?? {}) };
      if (def.filterable) {
        building.filter = restore?.filter ?? [];
        building.passThrough = restore?.passThrough ?? true;
      }
      building.outputCursorItem = 0;
    }
    if (def.kind === 'splitter' || def.kind === 'merger') {
      building.buffer = restore?.buffer ?? null;
      building.priorities = restore?.priorities ?? [1, 2, 3];
      if (def.smart) building.filters = restore?.filters ?? ['any', 'any', 'any'];
      building.cursor = 0;
    }

    const cellType = TRANSPORT_KINDS.has(def.kind) ? CellType.TRANSPORT : CellType.BUILDING;
    // 道が一体になったターミナル（2026-12-05）: 道の2列は車が通れるマス（トラック用の道と同じ扱い）
    const road = terminalRoad(def, building);
    const roadCells = new Set();
    if (road) {
      building.roadBlocks = road.cells;
      for (const block of road.cells) for (const [dx, dz] of [[0, 0], [1, 0], [0, 1], [1, 1]]) roadCells.add(`${block.x + dx},${block.z + dz}`);
    }
    // 2次元の占有（歩行・車・鉱床・道の判定）。浮いた土台の上下で同じ列に2つあるときは先に置いた方のまま（重なりは space で見る）
    building.gridCells = [];
    for (const cell of groundCells(def, building)) {
      const current = this.grid.get(cell.x, cell.z);
      if (current?.type === CellType.NODE && def.placement === 'resource_node') {
        this.grid.set(cell.x, cell.z, CellType.BUILDING, id);
      } else if (current?.type === CellType.OBSTACLE && current.refId === 'lake' && def.placement === 'water_surface') {
        this.grid.set(cell.x, cell.z, CellType.BUILDING, id); // 撤去すると水面に戻す（releaseCells）
      } else if (current && current.type !== CellType.NODE && this.buildings.has(current.refId)) {
        continue;
      } else {
        this.grid.set(cell.x, cell.z, roadCells.has(`${cell.x},${cell.z}`) ? CellType.TRANSPORT : cellType, id);
      }
      building.gridCells.push({ x: cell.x, z: cell.z });
    }
    this.space.occupy(this.solidCells(def, building), id);
    // 幅2の線路（2026-12-05）は 2×2 の区画ごとに粗い格子（座標 / 2）の railAt2 に登録する
    if (def.kind === 'rail') {
      if (def.gauge === 2) this.railAt2.set(`${Math.floor(x / 2)},${Math.floor(z / 2)}`, id);
      else this.railAt.set(`${x},${z}`, id);
    }
    // 線路一体型のターミナル: 自分の線路のセルを線路として登録する（隣の線路と自動でつながる）
    const track = terminalTrack(def, building);
    if (track?.gauge === 2) {
      building.trackBlocks = track.cells; // 世界座標の 2×2 区画（描画用）
      building.trackCells2 = track.coarse; // 粗い格子の座標（列車の停車位置）
      for (const cell of track.coarse) this.railAt2.set(`${cell.x},${cell.z}`, id);
    } else if (track) {
      building.trackCells = track.cells;
      for (const cell of track.cells) this.railAt.set(`${cell.x},${cell.z}`, id);
    }
    this.buildings.set(id, building);
    this.targetIndex.addBuilding(building);
    if (def.area) {
      building.area = def.area; // 端末だけだった古いセーブ（area 無し）との見分けにも使う
      for (const cell of footprintCells(x, z, def.size, rotation)) this.challengeAreas.set(`${cell.x},${cell.z}`, id);
    }
    if (def.kind === 'foundation') this.addFoundationToColumns(def, building);
    if (def.kind === 'wall') this.walls.add(def, building);
    if (def.kind === 'roof') this.roofs.add(def, building);
    this.conveyor.markDirty();
    this.power.markDirty();
    this.fluids.markDirty();
    this.events.emit('building:placed', building);
    if (!restore) this.turnBeltEndsToward(def, building);
    if (typeId === GIANT_HUB_ID && !restore) this.giantHub.raise();
    if (def.area && !restore) this.challenge?.ensureBox(building); // 読み込みでは、全部置き終わってから main が置く
    return { ok: true, building };
  }

  /**
   * 先に敷いたベルトの行き止まりが、置いた設備の搬入口の前で横を向いているとき、最後の1枚を搬入口へ向ける（2026-12-23）。
   * 向きが合わないままだと、最後の1枚の上で品物が止まっていた
   */
  turnBeltEndsToward(def, building) {
    if (this.conveyor.isTransport(def) || !def.ports?.some((port) => port.kind === 'item' && port.io !== 'out')) return;
    for (const port of worldPorts(def, building)) {
      if (port.kind !== 'item' || port.io === 'out') continue;
      const cell = portOutsideCell(port);
      const belt = this.buildings.get(this.space.get(cell.x, port.y, cell.z));
      if (!belt || this.data.buildings.get(belt.typeId)?.kind !== 'belt' || belt.shape) continue;
      const toward = (port.side + 2) % 4;
      // まっすぐ向いている物と、搬入口から離れる向きの物はそのまま
      if (belt.rotation === toward || belt.rotation === port.side) continue;
      if (this.conveyor.dirty) this.conveyor.rebuild();
      if (this.conveyor.hasOutputLink(belt)) continue; // 先へ続いているベルト
      if (!(this.conveyor.inLinks.get(belt.id) ?? [])[0]) continue; // 後ろから来ていないベルトは、曲げるとつながりが切れる
      this.events.emit('building:removed', { building: belt, returned: {}, replaced: true });
      belt.rotation = toward;
      this.events.emit('building:placed', belt);
      this.conveyor.markDirty();
    }
  }

  /**
   * 搬出入口・液体口の前が、岩・木・水面・崖でふさがっている口（2026-12-23。置いたときに知らせる）
   * @returns {Array<{ port: object, what: string }>}
   */
  blockedPorts(building) {
    return this.inLayer(Boolean(building.inCave), () => this.blockedPortsInLayer(building));
  }

  blockedPortsInLayer(building) {
    const def = this.data.buildings.get(building.typeId);
    const list = [];
    if (!def?.ports || this.conveyor.isTransport(def) || def.kind === 'pipe' || def.kind === 'pump') return list;
    for (const port of worldPorts(def, building)) {
      if (port.kind !== 'item' && port.kind !== 'fluid') continue;
      const cell = portOutsideCell(port);
      if (this.cave && !this.isUnderground(cell.x, cell.z, port.y)) {
        list.push({ port, what: '岩' });
        continue;
      }
      if (port.y < this.groundTop(cell.x, cell.z)) {
        list.push({ port, what: '崖' });
        continue;
      }
      const info = this.grid.get(cell.x, cell.z);
      if (info?.type !== CellType.OBSTACLE || port.y - this.terrainLevel(cell.x, cell.z) >= (this.buildConfig.obstacleHeight ?? 2)) continue;
      const what = info.refId === 'border' ? 'ワールドの端' : info.refId === 'lake' ? (def.placement === 'water_surface' ? null : '水面') : String(info.refId).startsWith('tree_') ? '木' : '岩';
      if (what) list.push({ port, what });
    }
    return list;
  }

  /** 解放済みか（クリエイティブでは全設備） */
  isUnlocked(typeId) {
    // コンベアリフトは同じ段階のベルトと一緒に使えるようになる（古いセーブでも）
    const def = this.data.buildings.get(typeId);
    const beltId = def?.beltId;
    // unlockedWith: ほかの設備と一緒に使えるようになる（2026-12-16 の鉄道信号＝線路、クラウド投入口・管理端末＝クラウド搬入機・搬出機）
    return this.creative || this.unlocked.has(typeId) || (Boolean(beltId) && this.unlocked.has(beltId)) || (Boolean(def?.unlockedWith) && this.unlocked.has(def.unlockedWith));
  }

  /** 課題の完了で設備を解放し、新しく使えるようになった設備（一緒に解放される物も含む）に印を付ける（#711） */
  unlockAsNew(typeIds) {
    const locked = [...this.data.buildings.values()].filter((def) => def.buildable !== false && !def.legacy && !this.isUnlocked(def.id));
    for (const id of typeIds) this.unlocked.add(id);
    for (const def of locked) if (this.isUnlocked(def.id)) this.newUnlocks.add(def.id);
  }

  /** Hubなど撤去できない設備は false */
  canRemove(building) {
    const def = this.data.buildings.get(building.typeId);
    return def.buildable !== false || Boolean(building.hubId); // 巨大Hubの部品を壊すと、Hub全体の撤去になる
  }

  /**
   * @param {{ replaced?: boolean, force?: boolean, into?: Record<string, number> | null }} [options]
   * replaced = 上書き設置で置き換えた（演出・音を出さない）、into = 中身と素材を持ち物ではなくこの箱（アイテムごとの個数）へ入れる
   */
  remove(buildingId, options = {}) {
    return this.inLayer(Boolean(this.buildings.get(buildingId)?.inCave), () => this.removeInLayer(buildingId, options));
  }

  removeInLayer(buildingId, { replaced = false, force = false, into = null } = {}) {
    const building = this.buildings.get(buildingId);
    if (!building || (!force && !this.canRemove(building))) return false;
    const def = this.data.buildings.get(building.typeId);

    this.lastRemoveError = null;
    // 巨大Hubは1つの設備: どの部品を壊しても全体を撤去する
    if (building.hubId && !force && this.buildings.has(building.hubId)) return this.remove(building.hubId, { replaced, into });
    if (def.id === GIANT_HUB_ID) return this.giantHub.dismantle({ into });
    // 挑戦中のエリアは壊せない（2026-12-23 ユーザー決定）。中に敷いたベルトなどは直せるように撤去できる
    if (!force && this.challenge?.active?.terminalId === buildingId) {
      this.lastRemoveError = 'チャレンジ中のエリアは撤去できません。クリアするか、端末で「やめる」を選んでください';
      return false;
    }
    // チャレンジ端末は、横の取り出し箱も一緒に片付ける
    const returnBox = def.area ? this.challenge?.boxOf(building) : null;
    if (returnBox && !this.inventoryCanHold(returnBox.storage)) {
      this.lastRemoveError = '取り出し箱の中身が持ち物に入りきりません。先に取り出してください';
      return false;
    }
    if (def.kind === 'foundation' && !def.ramp && this.giantHub.supports(building, tileCells(def, building.x, building.z)) && tileCells(def, building.x, building.z).some((cell) => (building.y ?? 0) > this.terrainTop(cell.x, cell.z))) {
      this.lastRemoveError = 'Hubの床を支えています。先にHubを撤去してください';
      return false;
    }
    if (def.kind === 'foundation') {
      // 上に設備が乗っていると撤去しない（設備が宙に浮くため）。ブロック類どうしは、下を外しても上は浮いたまま残る（#740）
      const onTop = tileCells(def, building.x, building.z).some((cell) => {
        // 地面に敷いた土台の上の物は地面に乗っている（斜めブロック・斜面の上の線路・道は、坂と同じマスにある）
        if (!def.ramp && (building.y ?? 0) <= this.terrainTop(cell.x, cell.z)) return false;
        const id = this.space.get(cell.x, building.y ?? 0, cell.z);
        const area = this.buildings.get(this.challengeAreas.get(`${cell.x},${cell.z}`));
        const blocked = Boolean(id) && id !== building.id && this.data.buildings.get(this.buildings.get(id)?.typeId)?.kind !== 'foundation';
        return blocked || (Boolean(area) && !def.ramp && (area.y ?? 0) === (building.y ?? 0));
      });
      if (onTop) {
        this.lastRemoveError = '上に設備があります。先に上の設備を撤去してください';
        return false;
      }
    }
    // コンテナは中身ごと回収して持ち運ぶ（仕様14-2）
    if (def.kind === 'container' && !into) {
      this.carriedContainers.push({ storage: { ...(building.storage ?? {}) } });
      building.storage = {};
    } else if (def.kind === 'storage' || building.cargoStore) {
      // 倉庫・トラックターミナルの中身が持ち物に入りきらないときは撤去しない（中身を失わないため）
      if (!into && !this.inventoryCanHold(building.storage ?? building.cargoStore ?? {})) {
        this.lastRemoveError = '中身が持ち物に入りきりません。先に取り出してください';
        return false;
      }
    }
    if (building.benchGun && !into && !this.inventoryCanHold({ [building.benchGun]: 1 })) {
      this.lastRemoveError = '台に置いた銃が持ち物に入りません。先に取り出してください';
      return false;
    }
    // 中身と建設コストを返却（入りきらない分は失われる。仮仕様）
    const returned = [];
    const giveBack = (item, amount) => {
      if (!item || amount <= 0) return;
      if (into) {
        into[item] = (into[item] ?? 0) + amount;
        return;
      }
      const added = this.inventory.add(item, amount);
      returned.push({ item, amount: added, lost: amount - added });
    };
    giveBack(building.input?.item, building.input?.amount ?? 0);
    for (const [item, amount] of Object.entries(building.inputs ?? {})) if (!isFluidItem(this.data, item)) giveBack(item, Math.floor(amount));
    giveBack(building.output?.item, building.output?.amount ?? 0);
    for (const entry of building.items ?? []) giveBack(entry.item, 1);
    if (building.buffer) giveBack(building.buffer, 1);
    if (building.benchGun) giveBack(building.benchGun, 1);
    giveBack(building.fuel?.item, building.fuel?.amount ?? 0);
    for (const [item, amount] of Object.entries(building.storage ?? {})) giveBack(item, amount);
    for (const [item, amount] of Object.entries(building.cargoStore ?? {})) giveBack(item, amount);
    // プラットフォームに置かれていたコンテナは中身ごと持ち運びに回す
    for (const slot of building.slots ?? []) {
      if (!slot) continue;
      if (into) {
        for (const [item, amount] of Object.entries(slot.storage ?? {})) giveBack(item, amount);
        for (const entry of this.data.buildings.get('container')?.cost ?? []) giveBack(entry.item, entry.amount);
      } else this.carriedContainers.push({ storage: { ...slot.storage } });
    }
    // コンテナ本体は持ち運ぶので建設コストは返さない
    if (def.kind === 'container' && !into) {
      this.releaseCells(def, building);
      this.dropBuilding(building);
      this.events.emit('building:removed', { building, returned, carried: true });
      return true;
    }
    // クリエイティブでは建設コストを払っていないので返さない
    // 巨大Hubの部品は Hubの部品一式の一部なので、部品ごとには返さない
    if (!this.creative && !building.hubId) for (const entry of this.placementCost(def, building)) giveBack(entry.item, entry.amount);
    // 電柱・設備・給水口・水源・スプリンクラーを撤去したら、つながっていた線も外す（素材は返却）
    if (isWireAnchorDef(def) || isHoseAnchorDef(def)) {
      for (const wire of [...this.buildings.values()]) if (wire.ends?.includes(buildingId)) this.remove(wire.id, { into });
    }

    this.releaseCells(def, building);
    this.dropBuilding(building);
    this.conveyor.markDirty();
    this.events.emit('building:removed', { building, returned, replaced });
    if (returnBox) this.remove(returnBox.id, { force: true, replaced: true });
    return true;
  }

  /** 設備一覧と、調べる対象の区画から外す（占有の解除・お知らせは呼ぶ側） */
  dropBuilding(building) {
    this.buildings.delete(building.id);
    this.targetIndex.removeBuilding(building, building.nodeId ? this.nodeOf(building.nodeId) : null);
  }

  /** コンテナを車両・貨車に積むため、中身ごと設備一覧から外す（返却も持ち運びもしない） */
  detachContainer(building) {
    const def = this.data.buildings.get(building.typeId);
    this.releaseCells(def, building);
    this.dropBuilding(building);
    this.events.emit('building:removed', { building, returned: [], loaded: true });
  }

  removeAll() {
    this.carriedContainers = [];
    this.challenge?.forget(); // 全部消すとき（読み込み・新しいワールド）はチャレンジも黙って終わらせる
    for (const building of [...this.buildings.values()]) {
      const def = this.data.buildings.get(building.typeId);
      this.releaseCells(def, building);
      this.dropBuilding(building);
      this.events.emit('building:removed', { building, returned: [] });
    }
  }

  /** 占有を解除。採掘機の下にあった鉱床は元に戻す */
  releaseCells(def, building) {
    this.inLayer(Boolean(building.inCave), () => this.releaseInLayer(def, building));
  }

  releaseInLayer(def, building) {
    if (def?.kind === 'wall') this.walls.remove(def, building);
    if (def?.kind === 'roof') this.roofs.remove(def, building);
    for (const cell of building.gridCells ?? groundCells(def, building)) {
      if (this.grid.get(cell.x, cell.z)?.refId !== building.id) continue;
      if (building.nodeId) this.grid.set(cell.x, cell.z, CellType.NODE, building.nodeId);
      else if (def.placement === 'water_surface') this.grid.set(cell.x, cell.z, CellType.OBSTACLE, 'lake');
      else this.grid.clear(cell.x, cell.z);
    }
    this.space.release(this.solidCells(def, building), building.id);
    if (def.area) {
      for (const cell of footprintCells(building.x, building.z, def.size, building.rotation)) {
        if (this.challengeAreas.get(`${cell.x},${cell.z}`) === building.id) this.challengeAreas.delete(`${cell.x},${cell.z}`);
      }
    }
    // 斜めブロック・斜面に乗っていた線路・道・坂ベルトを外したら、そのマスは坂の物に戻る
    if (TRANSPORT_KINDS.has(def.kind)) {
      for (const cell of this.solidCells(def, building)) {
        const ramp = this.rampAt(cell.x, cell.y, cell.z);
        if (ramp && !this.space.get(cell.x, cell.y, cell.z)) this.space.occupy([cell], ramp.id);
      }
    }
    if (def.kind === 'pole' && this.poleAt.get(vertexKey(building.x, building.z)) === building.id) this.poleAt.delete(vertexKey(building.x, building.z));
    if (def.kind === 'foundation') {
      this.removeFoundationFromColumns(def, building);
    }
    if (def.kind === 'rail' && this.railAt.get(`${building.x},${building.z}`) === building.id) this.railAt.delete(`${building.x},${building.z}`);
    for (const cell of building.trackCells ?? []) if (this.railAt.get(`${cell.x},${cell.z}`) === building.id) this.railAt.delete(`${cell.x},${cell.z}`);
    if (def.kind === 'rail' && def.gauge === 2) {
      const k2 = `${Math.floor(building.x / 2)},${Math.floor(building.z / 2)}`;
      if (this.railAt2.get(k2) === building.id) this.railAt2.delete(k2);
    }
    for (const cell of building.trackCells2 ?? []) if (this.railAt2.get(`${cell.x},${cell.z}`) === building.id) this.railAt2.delete(`${cell.x},${cell.z}`);
    this.conveyor.markDirty();
    this.power.markDirty();
    this.fluids.markDirty();
  }

  /** 中身（{item:個数}）が全部、持ち物に入るか */
  inventoryCanHold(counts) {
    const entries = Object.entries(counts).filter(([, amount]) => amount > 0);
    if (!entries.length) return true;
    return this.inventory.canHoldAll(Object.fromEntries(entries));
  }

  /** 採掘機が既に置かれた鉱床か */
  minerOnNode(nodeId) {
    return this.buildings.get(this.targetIndex.minerByNode.get(nodeId)) ?? null;
  }

  /* ------------------------------------------------------------ */
  /* 生産シミュレーション                                           */
  /* ------------------------------------------------------------ */

  /** 1Tick分、全設備を進める */
  tick() {
    if (this.conveyor.dirty) this.conveyor.rebuild();
    // 電力の判定（前Tickの「動きたい」状態から、ネットワークごとに供給できるか決める）
    this.power.tick();
    this.fluids.tick();
    // 1.0.0 段階6（仕様10.6）: 生産の計算はプレイヤーからの距離で間引く。近く=毎Tick、中=0.1秒ごと、遠く=1秒ごと。
    // 間引いた分はまとめて進めるので、生産量（毎分の数）は変わらない。搬出（ベルトへ渡す）は毎Tick行う
    const tickIndex = (this.tickIndex = (this.tickIndex ?? 0) + 1);
    const refreshTier = tickIndex % 60 === 1;
    const center = this.lodCenter;
    const lod = this.data.config.simulation?.lod ?? {};
    const nearR2 = (lod.near ?? 96) ** 2;
    const midR2 = (lod.mid ?? 256) ** 2;
    for (const building of this.buildings.values()) {
      const def = this.data.buildings.get(building.typeId);
      const producer = def.kind === 'miner' || def.kind === 'fluid_extractor' || def.kind === 'processor';
      if (producer) {
        if (refreshTier || building.simEvery === undefined) {
          if (!center || lod.enabled === false) building.simEvery = 1;
          else {
            const dx = building.x - center.x;
            const dz = building.z - center.z;
            const d2 = dx * dx + dz * dz;
            building.simEvery = d2 < nearR2 ? 1 : d2 < midR2 ? 6 : 60;
          }
          building.simPhase ??= (building.x * 7 + building.z * 13) & 63;
        }
        const every = building.simEvery;
        if (every === 1 || (tickIndex + building.simPhase) % every === 0) {
          if (def.kind === 'miner') this.tickMiner(building, def, every);
          else if (def.kind === 'fluid_extractor') this.tickFluidExtractor(building, def, every);
          else this.tickProcessor(building, def, every);
        }
      } else if (def.kind === 'cloud_io' && def.cloudIo === 'out') this.tickCloudDownloader(building);
      else if (def.kind === 'challenge_emitter') this.challenge?.tickEmitter(building);
      if (building.storage) {
        this.tickStorageOutput(building, def);
        continue;
      }
      if (building.slots && hasSlots(def)) {
        this.tickSlotOutput(building);
        continue;
      }
      if (building.cargoStore) {
        this.tickCargoStoreOutput(building);
        continue;
      }
      // 搬出口にベルトがつながっていれば、完成品を1Tickに1個ずつ送り出す
      if (building.output?.amount > 0 && this.conveyor.hasOutputLink(building)) {
        if (this.conveyor.pushFromMachine(building, building.output.item)) {
          building.output.amount -= 1;
          if (building.output.amount <= 0) building.output = null;
        }
      }
    }
    this.conveyor.tick();
  }

  /** クラウド搬出機: 選んだアイテムをクラウドから1Tickに1個まで送り出す */
  tickCloudDownloader(building) {
    const item = building.cloudItem;
    if (!item || this.cloud.count(item) <= 0 || !this.conveyor.hasOutputLink(building)) return;
    if (this.conveyor.pushFromMachine(building, item)) this.cloud.remove(item, 1);
  }

  /** 倉庫の搬出: 1Tickに1個まで。実際の速さは接続ベルトが受け取れる速さで決まる */
  tickStorageOutput(building, def) {
    if (!this.conveyor.hasOutputLink(building)) return;
    const kinds = Object.keys(building.storage).length;
    for (let attempt = 0; attempt < kinds; attempt += 1) {
      const item = storageNextOutput(building, def);
      if (!item) return;
      building.outputCursorItem = (building.outputCursorItem ?? 0) + 1;
      if (this.conveyor.pushFromMachine(building, item, (route) => this.routeWants(route, item))) {
        storageOf(this, building).remove(item, 1);
        return;
      }
    }
  }

  /**
   * 倉庫の出口の先（ベルトだけでつながった設備）が、この品物を使うか。使わない品物や、設備の置き場とベルトの上の分で
   * もう足りている品物を流すと、ベルトがそれで埋まって止まる（2026-12-23）。分岐機・倉庫などへは何でも送る
   */
  routeWants({ belts, target }, item) {
    const def = target && this.data.buildings.get(target.typeId);
    if (!def) return true;
    if (def.generatorMW) return Boolean(this.power.fuelEnergyOf(def, item));
    if (def.kind !== 'processor' || target.recipeId == null) return true;
    let room = this.inputCapacity(target, item) - (target.inputs?.[item] ?? 0);
    for (const belt of belts) for (const entry of belt.items) if (entry.item === item) room -= 1;
    return room > 0;
  }

  /** 置き場のコンテナ（中身の箱）。コンテナは32スタック */
  slotBoxes(building) {
    const stacks = this.data.buildings.get('container')?.stacks ?? 32;
    return (building.slots ?? []).map((slot) => (slot ? new StorageBox(slot.storage, stacks, (item) => this.data.stackSize(item)) : null));
  }

  /**
   * 置き場の毎Tick処理。
   * 「降ろす」設定: コンテナの中身を搬出口のベルトへ1Tickに1個まで出す。
   * 中身が空になったコンテナは自動で消える（ユーザー指示 2026-11-26）。
   */
  tickSlotOutput(building) {
    this.purgeEmptySlots(building);
    if (building.platformMode !== 'unload' || !this.conveyor.hasOutputLink(building)) return;
    for (const box of this.slotBoxes(building)) {
      if (!box) continue;
      const item = Object.keys(box.counts).find((key) => box.counts[key] > 0);
      if (!item) continue;
      if (this.conveyor.pushFromMachine(building, item)) box.remove(item, 1);
      this.purgeEmptySlots(building);
      return;
    }
  }

  /** トラックターミナルの荷物置き場（{ item: 個数 } を倉庫と同じ枠の数え方で扱う箱） */
  cargoBoxOf(building) {
    const def = this.data.buildings.get(building.typeId);
    building.cargoStore ??= {};
    return new StorageBox(building.cargoStore, def.stacks ?? 48, (item) => this.data.stackSize(item));
  }

  /** トラックターミナルの「降ろす」設定: 荷物置き場の中身を搬出口のベルトへ1Tickに1個まで出す */
  tickCargoStoreOutput(building) {
    if (building.platformMode !== 'unload' || !this.conveyor.hasOutputLink(building)) return;
    const items = Object.keys(building.cargoStore).filter((item) => building.cargoStore[item] > 0);
    if (!items.length) return;
    building.outputCursorItem = ((building.outputCursorItem ?? 0) + 1) % items.length;
    const item = items[building.outputCursorItem];
    if (this.conveyor.pushFromMachine(building, item)) this.cargoBoxOf(building).remove(item, 1);
  }

  /** 中身のないコンテナを置き場から消す */
  purgeEmptySlots(building) {
    let changed = false;
    (building.slots ?? []).forEach((slot, index) => {
      if (slot && !Object.values(slot.storage ?? {}).some((amount) => amount > 0)) {
        building.slots[index] = null;
        changed = true;
      }
    });
    if (changed) this.events.emit('platform:changed', building);
  }

  /** 「積む」設定の置き場で、item を詰められるコンテナ。なければ空いた置き場に新しいコンテナを用意できるか */
  slotTargetFor(building, item) {
    const boxes = this.slotBoxes(building);
    const index = boxes.findIndex((box) => box && box.spaceFor(item) > 0);
    if (index >= 0) return { index, box: boxes[index] };
    const free = boxes.findIndex((box) => !box);
    return free >= 0 ? { index: free, box: null } : null;
  }

  /** ベルトから設備の搬入口へ入れられるか */
  canInsertItem(building, item, slot = null) {
    const def = this.data.buildings.get(building.typeId);
    // 燃料専用の搬入口（トラックターミナル）: 燃料置き場へ入れる。燃料以外は受け取らない
    if (slot !== null && def.ports?.[slot]?.role === 'fuel') return this.fuelPortSpace(building, def, item) > 0;
    // 貨物駅（幅2、2026-12-05）: 「積む」設定のとき、届いた品物を駅に貯めて停車中のコンテナ車へ詰める
    if (def.id === 'freight_station') {
      if (building.stationMode !== 'load' && !this.lines?.wantsLoadAt(building.id)) return false; // 路線の項目が「積み込み」の駅も受け取る
      const stock = building.cargoIn ?? {};
      const stacks = Object.entries(stock).reduce((sum, [id, count]) => sum + Math.ceil(count / this.data.stackSize(id)), 0);
      return stacks < (def.cargoStacks ?? 8) || ((stock[item] ?? 0) % this.data.stackSize(item)) > 0;
    }
    // 軌道エレベーター: 今の便に要る品物は納品へ、ほかは中に貯める。どちらもいっぱいなら受け取らない
    if (def.kind === 'space_elevator') return Boolean(this.elevator) && (this.elevator.needs(item) || this.cargoBoxOf(building).spaceFor(item) > 0);
    // トラックターミナルの「積む」設定: 荷物置き場に貯めて、止まったトラックへ積む
    if (building.cargoStore) return building.platformMode === 'load' && this.cargoBoxOf(building).spaceFor(item) > 0;
    // 三次元チャレンジの投入口（2026-12-16）: チャレンジ中に出ている品物だけ受け取る
    if (def.kind === 'challenge_intake') return this.challenge?.canAccept(building, item) ?? false;
    // 「積む」設定の置き場: 置き場のコンテナに詰める
    if (hasSlots(def)) return building.platformMode === 'load' && Boolean(this.slotTargetFor(building, item));
    if (isStorageDef(def)) return storageCanAccept(this, building, def, item);
    if (def.kind === 'cloud_io') return def.cloudIo === 'in' && this.cloud.spaceFor(item) > 0;
    if (def.kind === 'dispenser') return this.farm?.dispenserCanAccept(building, item) ?? false;
    // Hub にはベルトの搬入口がない（自動納品はしない。2026-12-09 ユーザー）。古いセーブでHubへ向いたベルトは端で止まる
    if (def.generatorMW) {
      if (!this.power.fuelEnergyOf(def, item)) return false;
      if (building.fuel && building.fuel.item !== item) return false;
      return (building.fuel?.amount ?? 0) < this.data.stackSize(item) * (def.fuelSlots ?? 1);
    }
    if (def.kind !== 'processor') return false;
    return (building.inputs?.[item] ?? 0) < this.inputCapacity(building, item);
  }

  /** 燃料専用口から入れられる残り（トラックの燃料の種類だけ。違う燃料が残っていれば 0） */
  fuelPortSpace(building, def, item) {
    // 幅2の駅（2026-12-05）のベルトの燃料口は蒸気機関車の燃料（石炭など）
    const fuels = def.gauge === 2 ? this.data.config.rail?.wide?.steam?.fuels ?? [] : this.data.config.vehicles?.truck?.fuels ?? [];
    if (!fuels.some((entry) => entry.item === item)) return 0;
    if (building.fuel && building.fuel.item !== item) return 0;
    return this.data.stackSize(item) * (def.fuelSlots ?? 1) - (building.fuel?.amount ?? 0);
  }

  insertItem(building, item, slot = null) {
    const def = this.data.buildings.get(building.typeId);
    if (def.kind === 'challenge_intake') {
      this.challenge?.insert(building, item);
      return;
    }
    if (slot !== null && def.ports?.[slot]?.role === 'fuel') {
      building.fuel = { item, amount: (building.fuel?.amount ?? 0) + 1 };
      return;
    }
    if (def.id === 'freight_station') {
      building.cargoIn ??= {};
      building.cargoIn[item] = (building.cargoIn[item] ?? 0) + 1;
      return;
    }
    if (def.kind === 'space_elevator' && this.elevator.needs(item)) {
      this.elevator.receive(item);
      return;
    }
    if (building.cargoStore) {
      this.cargoBoxOf(building).add(item, 1);
      return;
    }
    if (hasSlots(def)) {
      const target = this.slotTargetFor(building, item);
      if (!target) return;
      if (!target.box) {
        // 空いた置き場に新しいコンテナを自動で用意して詰め始める
        building.slots[target.index] = { storage: { [item]: 1 } };
        this.events.emit('platform:changed', building);
        return;
      }
      target.box.add(item, 1);
      return;
    }
    if (isStorageDef(def)) {
      storageOf(this, building).add(item, 1);
      return;
    }
    if (def.kind === 'cloud_io') {
      this.cloud.add(item, 1);
      return;
    }
    if (def.kind === 'dispenser') {
      this.farm?.dispenserInsert(building, item, 1);
      return;
    }
    if (def.generatorMW) {
      building.fuel = { item, amount: (building.fuel?.amount ?? 0) + 1 };
      return;
    }
    if (building.inputs) {
      building.inputs[item] = (building.inputs[item] ?? 0) + 1;
      return;
    }
    building.input = { item, amount: (building.input?.amount ?? 0) + 1 };
  }

  /** 電力が必要な設備で、電力が来ていない（動けない）か */
  needsPowerAndOff(building, def) {
    return Boolean(def.powerMW) && !building.powered;
  }

  /** 採掘機の毎分採掘量 = 純度倍率 × クロック速度 × 基本速度 */
  minerItemsPerMinute(building) {
    const def = this.data.buildings.get(building.typeId);
    const node = this.nodeOf(building.nodeId);
    const purityMultiplier = def.purityMultiplier[node?.purity ?? 'normal'] ?? 1;
    return purityMultiplier * building.clockSpeed * def.baseItemsPerMinute;
  }

  /** 消費電力（MW）= 基本電力 × クロック速度^1.321928。電力システムは未実装のため表示用 */
  powerUsageMW(building) {
    const def = this.data.buildings.get(building.typeId);
    if (def.railPower) return (building.railDemandMW ?? 0) + (def.needsPower ? def.powerMW ?? 0 : 0); // 駅: 線路の列車が使う分（rail.js が毎Tick決める）＋駅そのもの（幅2の駅）
    if (!def.powerMW) return 0;
    return def.powerMW * Math.pow(building.clockSpeed, this.data.config.power.overclockExponent);
  }

  tickMiner(building, def, steps = 1) {
    const node = this.nodeOf(building.nodeId);
    if (!node) return;
    const capacity = this.data.stackSize(node.resource) * (def.outputSlots ?? 1);
    const currentAmount = building.output?.amount ?? 0;

    if (currentAmount >= capacity) {
      building.running = false; // 搬出先が満杯なら停止（仕様12-4と同じ考え方）
      building.wantsPower = false;
      building.blockReason = 'full';
      return;
    }
    building.blockReason = null;
    building.wantsPower = true;
    if (this.needsPowerAndOff(building, def)) {
      building.running = false;
      return;
    }
    if (building.startupTicks > 0) {
      building.startupTicks -= steps; // 起動中は採掘しない
      building.running = false;
      building.starting = true;
      return;
    }
    building.starting = false;
    building.running = true;
    building.progress += (this.minerItemsPerMinute(building) / 60 / this.tps) * steps;
    while (building.progress >= 1 && (building.output?.amount ?? 0) < capacity) {
      building.progress -= 1;
      building.output = { item: node.resource, amount: (building.output?.amount ?? 0) + 1 };
    }
  }

  /** 抽出機・原油抽出機・揚水ポンプ: 源の純度 × クロック × 基本量（m³/分）で排出口に貯める */
  /** 抽出機がくみ上げる源（資源の源、または揚水ポンプの水面 = 決まった液体・純度） */
  extractorSource(building, def = this.data.buildings.get(building.typeId)) {
    if (def?.fixedResource) return { resource: def.fixedResource, purity: def.fixedPurity ?? 'normal' };
    return this.nodeOf(building.nodeId);
  }

  tickFluidExtractor(building, def, steps = 1) {
    const node = this.extractorSource(building, def);
    if (!node) return;
    const capacity = def.fluidCapacity ?? 50;
    const current = building.fluidOut?.amount ?? 0;
    if (current >= capacity) {
      building.running = false;
      building.wantsPower = false;
      building.blockReason = 'full';
      return;
    }
    building.blockReason = null;
    building.wantsPower = true;
    if (this.needsPowerAndOff(building, def)) {
      building.running = false;
      return;
    }
    building.running = true;
    const perSecond = (def.purityMultiplier[node.purity] ?? 1) * building.clockSpeed * this.extractorBaseRate(def, node.resource) / 60;
    building.fluidOut = { item: node.resource, amount: Math.min(capacity, current + (perSecond / this.tps) * steps) };
  }

  extractorFluidPerMinute(building) {
    const def = this.data.buildings.get(building.typeId);
    const node = this.extractorSource(building, def);
    return (def.purityMultiplier?.[node?.purity ?? 'normal'] ?? 1) * building.clockSpeed * this.extractorBaseRate(def, node?.resource);
  }

  /** 抽出機の基本量（m³/分）。抽出機は源の種類ごとに決められる（fluidPerMinuteByResource） */
  extractorBaseRate(def, resource) {
    return def.fluidPerMinuteByResource?.[resource] ?? def.baseFluidPerMinute ?? 0;
  }

  tickProcessor(building, def, steps = 1) {
    const recipe = this.data.recipes.get(building.recipeId);
    if (!recipe) {
      building.running = false;
      building.blockReason = 'idle';
      return;
    }
    // 材料はすべて揃っている必要がある（組立機・製造機・混合機は2〜4種類）。
    // 完成品は固体1つ（ベルト）と液体1つ（パイプ）まで（精製機はベルト1＋液体1を同時に出す）
    const inputs = building.inputs ?? (building.inputs = {});
    const hasInput = recipe.inputs.every((entry) => (inputs[entry.item] ?? 0) >= entry.amount - 1e-6);
    let outputMatches = true;
    let outputHasRoom = true;
    for (const output of recipe.outputs) {
      const fluid = isFluidItem(this.data, output.item);
      if (fluid && this.ventsGas(building, output.item)) continue;
      const buffer = fluid ? building[this.fluidOutKey(recipe, output.item)] : building.output;
      const capacity = fluid ? def.fluidCapacity ?? 50 : this.data.stackSize(output.item) * (def.outputSlots ?? 1);
      if (buffer && buffer.item !== output.item) outputMatches = false;
      if ((buffer?.amount ?? 0) + output.amount > capacity + 1e-6) outputHasRoom = false;
    }

    if (!hasInput || !outputMatches || !outputHasRoom) {
      building.running = false;
      building.wantsPower = false;
      // 状態ランプ用: 出口が詰まっている（赤）か、材料待ち（橙）か
      building.blockReason = !outputMatches || !outputHasRoom ? 'full' : 'input';
      return;
    }
    building.blockReason = null;
    building.wantsPower = true;
    if (this.needsPowerAndOff(building, def)) {
      building.running = false;
      return;
    }

    building.running = true;
    // クロック速度が上がるとレシピ時間が短くなる（時間 ÷ クロック速度）
    building.progress += (building.clockSpeed / (recipe.seconds * this.tps)) * steps;
    if (steps === 1) {
      if (building.progress >= 1) {
        building.progress = 0;
        this.finishCraft(building, recipe, inputs);
      }
      return;
    }
    // まとめて進めたとき: 材料と置き場がある限り何回でも完成させ、端数は次へ持ち越す（毎分の数が毎Tickと同じになる）
    while (building.progress >= 1) {
      if (!this.canCraftAgain(building, def, recipe, inputs)) {
        building.progress = Math.min(building.progress, 1);
        break;
      }
      building.progress -= 1;
      this.finishCraft(building, recipe, inputs);
    }
  }

  /** 満杯で止まっている排出口の品物（「出口が満杯」の表示用） */
  fullOutputs(building) {
    const def = this.data.buildings.get(building.typeId);
    const recipe = this.data.recipes.get(building.recipeId);
    if (!recipe) return building.output ? [building.output.item] : [];
    const full = new Set();
    for (const output of recipe.outputs) {
      const fluid = isFluidItem(this.data, output.item);
      if (fluid && this.ventsGas(building, output.item)) continue;
      const buffer = fluid ? building[this.fluidOutKey(recipe, output.item)] : building.output;
      const capacity = fluid ? def.fluidCapacity ?? 50 : this.data.stackSize(output.item) * (def.outputSlots ?? 1);
      if (buffer && (buffer.item !== output.item || buffer.amount + output.amount > capacity + 1e-6)) full.add(buffer.item);
    }
    return [...full];
  }

  /** 1回分の完成（材料を減らし、完成品を置き場へ） */
  finishCraft(building, recipe, inputs) {
    for (const entry of recipe.inputs) {
      inputs[entry.item] -= entry.amount;
      if (inputs[entry.item] <= 1e-6) delete inputs[entry.item];
    }
    for (const output of recipe.outputs) {
      if (isFluidItem(this.data, output.item)) {
        if (this.ventsGas(building, output.item)) continue;
        const key = this.fluidOutKey(recipe, output.item);
        building[key] = { item: output.item, amount: (building[key]?.amount ?? 0) + output.amount };
      } else building.output = { item: output.item, amount: (building.output?.amount ?? 0) + output.amount };
    }
  }

  /**
   * 液体の完成品の置き場。1つ目の液体は fluidOut、2つ目は fluidOut2（分解機は窒素＋酸素のように液体を2つ出す。2026-12-16）。
   * 2つ目の置き場は、液体口に slot: 2 のある出口からパイプへ出る
   */
  fluidOutKey(recipe, item) {
    const fluids = (recipe?.outputs ?? []).filter((entry) => isFluidItem(this.data, entry.item));
    return fluids.findIndex((entry) => entry.item === item) === 1 ? 'fluidOut2' : 'fluidOut';
  }

  /**
   * 前のセーブで石油コークスを作っていた精製機は、一酸化炭素の出口をパイプで受けるまで外へ逃がす（出口が詰まって工場が止まらないように）。
   * パイプをつないだ後と、レシピを選び直した後は、ふつうの設備と同じ。
   */
  ventsGas(building, item) {
    if (!building.ventGas || !this.data.items.get(item)?.gas) return false;
    const piped = (this.fluids.attachments?.get(building.id) ?? []).some((entry) => entry.port.io === 'out');
    if (piped) building.ventGas = undefined;
    return !piped;
  }

  /** もう1回完成させられるか（材料・完成品の置き場） */
  canCraftAgain(building, def, recipe, inputs) {
    if (!recipe.inputs.every((entry) => (inputs[entry.item] ?? 0) >= entry.amount - 1e-6)) return false;
    for (const output of recipe.outputs) {
      const fluid = isFluidItem(this.data, output.item);
      if (fluid && this.ventsGas(building, output.item)) continue;
      const buffer = fluid ? building[this.fluidOutKey(recipe, output.item)] : building.output;
      const capacity = fluid ? def.fluidCapacity ?? 50 : this.data.stackSize(output.item) * (def.outputSlots ?? 1);
      if (buffer && buffer.item !== output.item) return false;
      if ((buffer?.amount ?? 0) + output.amount > capacity + 1e-6) return false;
    }
    return true;
  }

  /* ------------------------------------------------------------ */
  /* プレイヤーによる投入・取り出し                                   */
  /* ------------------------------------------------------------ */

  /** 設備が受け付ける固体の材料（ベルト・持ち物から入れられるもの） */
  acceptedInputs(building) {
    const recipe = this.data.recipes.get(building.recipeId);
    return (recipe?.inputs ?? []).map((entry) => entry.item).filter((item) => !isFluidItem(this.data, item));
  }

  /** 1つ目の固体の材料（古い呼び出し用） */
  acceptedInput(building) {
    return this.acceptedInputs(building)[0] ?? null;
  }

  /** 材料1種類あたりの置き場の容量。固体はスタック × 投入スロット数、液体は液体容量。レシピの材料でなければ 0 */
  inputCapacity(building, item = this.acceptedInput(building)) {
    const def = this.data.buildings.get(building.typeId);
    const recipe = this.data.recipes.get(building.recipeId);
    if (!item || !recipe?.inputs.some((entry) => entry.item === item)) return 0;
    if (isFluidItem(this.data, item)) return def.fluidCapacity ?? 50;
    return this.data.stackSize(item) * (def.inputSlots ?? 1);
  }

  /** レシピを recipeId に変えると捨てることになる液体（材料に残った分と、新しいレシピで出さない出口の分） */
  fluidLostByRecipe(building, recipeId) {
    if (building.recipeId === recipeId) return [];
    const lost = new Map();
    const add = (item, amount) => { if (amount > 1e-6) lost.set(item, (lost.get(item) ?? 0) + amount); };
    for (const [item, amount] of Object.entries(building.inputs ?? {})) if (isFluidItem(this.data, item)) add(item, amount);
    for (const buffer of this.strandedFluids(building, this.data.recipes.get(recipeId))) add(building[buffer].item, building[buffer].amount);
    return [...lost].map(([item, amount]) => ({ item, amount }));
  }

  /** 液体の出口（fluidOut・fluidOut2）のうち、recipe では出さない液体が残っているもの */
  strandedFluids(building, recipe) {
    return ['fluidOut', 'fluidOut2'].filter((key) => building[key] && !(recipe?.outputs ?? []).some((entry) => entry.item === building[key].item && this.fluidOutKey(recipe, entry.item) === key));
  }

  /**
   * レシピ変更。投入済みの材料と、新しいレシピで作らない完成品はインベントリに戻す。
   * 出口のベルトに残った前の品も、先の設備が受け取らない物は戻す（残ると下流が詰まったままになる。2026-12-23）
   * @returns {{ ok: boolean, reason?: string, returned?: number, back?: Object<string, number> }} returned はベルトから、back は設備の中から持ち物へ戻した物。持ち物に入りきらないときは変えない（中身を失わないため）
   */
  setRecipe(building, recipeId) {
    if (building.recipeId === recipeId) return { ok: true, returned: 0, back: {} };
    const next = this.data.recipes.get(recipeId);
    const oldOutput = building.output && !(next?.outputs ?? []).some((entry) => entry.item === building.output.item) ? building.output : null;
    const back = {};
    for (const [item, amount] of Object.entries(building.inputs ?? {})) if (!isFluidItem(this.data, item)) back[item] = Math.floor(amount);
    if (oldOutput) back[oldOutput.item] = (back[oldOutput.item] ?? 0) + oldOutput.amount;
    if (!this.inventoryCanHold(back)) return { ok: false, reason: '持ち物がいっぱいで、中の品物を戻せません。持ち物を空けてからレシピを変えてください' };
    if (oldOutput) {
      this.inventory.add(oldOutput.item, oldOutput.amount);
      building.output = null;
    }
    if (building.input) {
      const returned = this.inventory.add(building.input.item, building.input.amount);
      building.input.amount -= returned;
      if (building.input.amount <= 0) building.input = null;
    }
    // 材料は持ち物へ戻す（液体は戻せないので捨てる）
    for (const [item, amount] of Object.entries(building.inputs ?? {})) {
      if (!isFluidItem(this.data, item)) this.inventory.add(item, Math.floor(amount));
    }
    if (building.inputs) building.inputs = {};
    building.recipeId = recipeId;
    building.ventGas = undefined;
    building.progress = 0;
    // 新しいレシピで出さない液体が出口に残っていたら捨てる（残ったままだと詰まって止まる。2026-12-16）
    const recipe = this.data.recipes.get(recipeId);
    for (const key of this.strandedFluids(building, recipe)) building[key] = null;
    return { ok: true, returned: this.reclaimStrandedOutput(building, recipe), back };
  }

  /** 出口のベルトに残った、今のレシピで作らない品のうち、先の設備が受け取らない物を持ち物へ戻す（入りきらない分は残す） */
  reclaimStrandedOutput(building, recipe) {
    const made = new Set((recipe?.outputs ?? []).map((entry) => entry.item));
    let returned = 0;
    (this.conveyor.outLinks.get(building.id) ?? []).forEach((link, slot) => {
      if (!link) return;
      const { belts, target } = this.conveyor.routeOf(building, slot);
      const def = target && this.data.buildings.get(target.typeId);
      if (def?.kind !== 'processor') return;
      const accepted = this.acceptedInputs(target);
      for (const belt of belts) {
        const kept = belt.items.filter((entry) => made.has(entry.item) || accepted.includes(entry.item) || this.inventory.add(entry.item, 1) === 0);
        if (kept.length === belt.items.length) continue;
        returned += belt.items.length - kept.length;
        belt.items = kept;
        this.conveyor.wake(belt);
      }
    });
    return returned;
  }

  /* ------------------------------------------------------------ */
  /* セーブ・ロード                                                 */
  /* ------------------------------------------------------------ */
  toJSON() {
    return {
      unlocked: [...this.unlocked],
      newUnlocks: [...this.newUnlocks],
      carriedContainers: this.carriedContainers,
      buildings: [...this.buildings.values()].map((building) => ({
        id: building.id,
        typeId: building.typeId,
        x: building.x,
        y: building.y ?? 0,
        z: building.z,
        rotation: building.rotation,
        shape: building.shape ?? null,
        hubId: building.hubId,
        hubKey: building.hubKey,
        items: building.items,
        buffer: building.buffer,
        priorities: building.priorities,
        filters: building.filters,
        path: building.path,
        ends: building.ends,
        fuel: building.fuel,
        fuelEnergy: building.fuelEnergy,
        charge: building.charge,
        costVersion: building.costVersion,
        tripped: building.tripped || undefined,
        fluidIn: building.fluidIn,
        fluidOut: building.fluidOut,
        fluidOut2: building.fluidOut2 ?? undefined,
        ventGas: building.ventGas ?? undefined,
        fluidStore: building.fluidStore,
        storage: building.storage,
        filter: building.filter,
        passThrough: building.passThrough,
        paint: building.paint,
        tile: building.tile,
        area: building.area,
        plot: building.plot ?? undefined,
        stationName: building.stationName,
        cloudItem: building.cloudItem,
        open: building.open,
        mode: building.mode,
        pulseSeconds: building.pulseSeconds,
        delay: building.delay,
        held: building.held,
        benchGun: building.benchGun ?? undefined,
        slots: building.slots,
        cargoStore: building.cargoStore,
        platformMode: building.platformMode,
        stationMode: building.stationMode,
        fuelFluid: building.fuelFluid,
        cargoIn: building.cargoIn,
        gateRole: building.gateRole,
        course: building.course,
        order: building.order,
        nodeId: building.nodeId,
        recipeId: building.recipeId,
        input: building.input,
        inputs: building.inputs,
        output: building.output,
        progress: building.progress,
        clockSpeed: building.clockSpeed,
        startupTicks: building.startupTicks,
      })),
    };
  }
}
