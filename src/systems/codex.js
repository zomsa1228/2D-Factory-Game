/**
 * codex.js
 * 図鑑の記録（2026-12-23 ユーザー決定 仕様 #730）: アイテム・施設・生き物・土地を、見つけた物から埋める。
 *
 * 「見つけた」と数える条件（仮。仕様では条件が決まっていない）:
 * - アイテム: 持ち物・箱・設備の中身・パイプに一度でも入った
 * - 施設: 一度でも置いた（乗り物・車両は出した、Hub の複合施設は建った）
 * - 生き物: 近くで見た（魚は釣った）
 * - 土地: その土地に立った
 *
 * 建っている設備は少しずつ順番に見て回る（1回に SCAN_BUILDINGS 棟まで。大きな工場でも重くならないように）。
 */
import { GIANT_HUB_ID } from './giantHub.js';
import { ANIMALS } from './animals.js';

const POLL_SECONDS = 0.5;
const SCAN_BUILDINGS = 300;
/** 生き物を「見た」とする距離（マス。仮） */
const SIGHT_RANGE = 12;

/** 図鑑のページ。順番は画面のタブの順 */
export const CODEX_KINDS = [
  { id: 'items', name: 'アイテム' },
  { id: 'buildings', name: '施設' },
  { id: 'creatures', name: '生き物' },
  { id: 'lands', name: '土地' },
];

/** 手に入らないアイテム（地熱発電所を置く場所の印で、品物ではない） */
const NOT_ITEMS = new Set(['geyser']);
/** 設備の中で { item, amount } を持つ所 */
const SLOT_FIELDS = ['input', 'output', 'fluidIn', 'fluidIn2', 'fluidOut', 'fluidOut2', 'fluidStore', 'fuel', 'fuelFluid'];

/** 達成率（0〜100の整数。全部そろうまで100にしない） */
export function percentOf(done, total) {
  return total ? Math.floor((done / total) * 100) : 0;
}

/** 図鑑に載せる施設か（古い版の設備・塗装・一時的に現れる物は載せない） */
function isCodexBuilding(def) {
  if (def.id === 'hub') return false; // 小さい Hub は、図鑑では今の Hub（hub_giant）と同じ物
  if (def.legacy || def.kind === 'paint' || def.placement === 'paint') return false;
  return def.buildable !== false || Boolean(def.hubPart);
}

export class CodexSystem {
  constructor(game) {
    this.game = game;
    this.lists = this.buildLists();
    this.known = Object.fromEntries(CODEX_KINDS.map(({ id }) => [id, new Set(this.lists[id].map((entry) => entry.id))]));
    /** まとめ置きの設備（1枚ずつ置かれる設備ID → 図鑑に載せる設備ID） */
    this.groups = new Map();
    for (const def of game.data.buildings.values()) if (def.groupOf) this.groups.set(def.groupOf, def.id);
    this.groups.set('hub', GIANT_HUB_ID);
    this.reset();
    const { events } = game;
    events.on('building:placed', (building) => this.findBuilding(building?.typeId));
    events.on('vehicle:added', (vehicle) => this.findBuilding(vehicle?.typeId));
    events.on('train:added', (train) => this.findTrain(train));
    events.on('train:changed', (train) => this.findTrain(train));
  }

  /** 載せる物の一覧（データから作るので、アイテムや設備が増えれば図鑑も増える） */
  buildLists() {
    const { data, worldConfig } = this.game;
    const generator = worldConfig.generator ?? 1;
    return {
      items: [...data.items.values()].filter((item) => !item.legacy && !NOT_ITEMS.has(item.id)),
      buildings: [...data.buildings.values()].filter(isCodexBuilding),
      creatures: [
        ...Object.entries(ANIMALS).map(([id, def]) => ({ id, ...def })),
        ...Object.entries(data.config.enemies.types).map(([id, def]) => ({ id, name: def.name })),
        ...(data.items.has('fish') ? [{ id: 'fish', name: data.itemName('fish') }] : []),
      ],
      // 新しい作り方のワールドにしか出ない土地は、古いワールドでは数えない
      lands: (data.biomes ?? []).filter((biome) => (biome.minGenerator ?? 0) <= generator),
    };
  }

  reset() {
    this.found = Object.fromEntries(CODEX_KINDS.map(({ id }) => [id, new Set()]));
    this.pollTimer = 0;
    this.scanIds = [];
  }

  /* ---------------- セーブ ---------------- */
  toJSON() {
    return Object.fromEntries(CODEX_KINDS.map(({ id }) => [id, [...this.found[id]]]));
  }

  /**
   * @param {object|null} saved この仕組みの保存（無い古いセーブは null）
   * @param {object|null} story 通信の記録。図鑑より前から、持った品物・置いた設備・訪れた土地を覚えている
   */
  loadFrom(saved, story = null) {
    this.reset();
    for (const { id } of CODEX_KINDS) for (const entry of saved?.[id] ?? []) this.find(id, entry);
    if (!saved && story) {
      for (const id of story.items ?? []) this.findItem(id);
      for (const id of story.placed ?? []) this.findBuilding(id);
      for (const id of story.biomes ?? []) this.find('lands', id);
    }
    // 建っている物は読み込みの途中で置かれているので、数え直す
    for (const building of this.game.factory.buildings.values()) this.findBuilding(building.typeId);
    for (const vehicle of this.game.vehicles.vehicles.values()) this.findBuilding(vehicle.typeId);
    for (const train of this.game.rail.trains.values()) this.findTrain(train);
  }

  /* ---------------- 見つける ---------------- */
  has(kind, id) {
    return this.found[kind].has(id);
  }

  find(kind, id) {
    if (this.found[kind].has(id) || !this.known[kind].has(id)) return;
    this.found[kind].add(id);
    this.game.events.emit('codex:found', { kind, id });
  }

  findItem(id) {
    this.find('items', id);
    if (id === 'fish') this.find('creatures', 'fish');
  }

  findBuilding(typeId) {
    if (!typeId) return;
    this.find('buildings', typeId);
    if (this.groups.has(typeId)) this.find('buildings', this.groups.get(typeId));
  }

  /** 列車は動力車（power: steam など）とつないだ車両の種類で数える */
  findTrain(train) {
    if (!train || train.gauge !== 2) return;
    for (const def of this.lists.buildings) {
      if (def.lead && def.power === train.power) this.find('buildings', def.id);
      else if (def.wagonType && train.wagons.some((wagon) => wagon.type === def.wagonType)) this.find('buildings', def.id);
    }
  }

  /* ---------------- 数える ---------------- */
  /** @param {string|null} kind ページ。null なら図鑑全体 */
  progress(kind = null) {
    const kinds = kind ? [kind] : CODEX_KINDS.map((entry) => entry.id);
    const done = kinds.reduce((sum, id) => sum + this.found[id].size, 0);
    const total = kinds.reduce((sum, id) => sum + this.lists[id].length, 0);
    return { done, total, percent: percentOf(done, total) };
  }

  /* ---------------- 見て回る ---------------- */
  update(dt) {
    const game = this.game;
    if (game.benchmarkMode) return;
    this.pollTimer -= dt;
    if (this.pollTimer > 0) return;
    this.pollTimer = POLL_SECONDS;
    for (const slot of game.inventory.slots) if (slot) this.findItem(slot.itemId);
    for (const item of Object.values(game.gear.slots)) if (item) this.findItem(item);
    for (const [item, amount] of Object.entries(game.factory.cloudCounts ?? {})) if (amount > 0) this.findItem(item);
    for (const network of game.factory.fluids.networks.values()) if (network.fluid) this.findItem(network.fluid);
    this.scanBuildings();
    this.lookAround();
  }

  scanBuildings() {
    const { buildings } = this.game.factory;
    if (!this.scanIds.length) this.scanIds = [...buildings.keys()];
    for (const id of this.scanIds.splice(-SCAN_BUILDINGS)) {
      const building = buildings.get(id);
      if (!building) continue;
      for (const field of SLOT_FIELDS) if (building[field]?.amount > 0) this.findItem(building[field].item);
      for (const counts of [building.storage, building.inputs]) for (const [item, amount] of Object.entries(counts ?? {})) if (amount > 0) this.findItem(item);
    }
  }

  lookAround() {
    const game = this.game;
    // 着陸シーンの間は、まだその土地に立っていない
    if (!game.story.introDone) return;
    const land = game.story.currentBiome();
    if (land) this.find('lands', land);
    const { x, z } = game.story.playerPosition();
    for (const animal of [...game.farm.animals.list.values(), ...game.enemies.list.values()]) {
      if (!this.found.creatures.has(animal.type) && Math.hypot(animal.x - x, animal.z - z) <= SIGHT_RANGE) this.find('creatures', animal.type);
    }
  }
}
