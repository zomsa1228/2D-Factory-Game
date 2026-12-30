/**
 * dataLoader.js
 * data/ 以下のJSON（アイテム・レシピ・設備・Hub納品・システム設定）を読み込み、
 * ゲーム内で参照しやすい形（IDをキーにしたMap）に整える。
 *
 * データと処理を分離する方針（仕様22-2）に従い、ゲーム内容はすべてJSON側に置く。
 */

const DATA_FILES = {
  items: 'data/items/items.json',
  recipes: 'data/recipes/recipes.json',
  buildings: 'data/buildings/buildings.json',
  deliveries: 'data/hub/deliveries.json',
  config: 'data/systems/config.json',
  biomes: 'data/world/biomes.json',
  phases: 'data/phases/phases.json',
  shop: 'data/hub/shop.json',
  logi: 'data/story/logi.json',
};

import { readInstalledMods, resolveMods, applyMods } from './modLoader.js';
import { applyTuning, readTuning, tuningSource } from './tuning.js';

async function fetchJson(path) {
  const response = await fetch(path);
  if (!response.ok) {
    throw new Error(`データファイルを読み込めませんでした: ${path} (${response.status})`);
  }
  return response.json();
}

/** 配列を id をキーにした Map に変換する（ID重複は後勝ちで警告） */
function indexById(list, label) {
  const map = new Map();
  for (const entry of list) {
    if (map.has(entry.id)) {
      console.warn(`[data] ${label} のIDが重複しています: ${entry.id}`);
    }
    map.set(entry.id, entry);
  }
  return map;
}

/**
 * 全データを読み込んで GameData オブジェクトを返す。
 * @param {{ tuned?: boolean }} [options] tuned: 数値エディタで変えた値を重ねるか（ベンチマークは標準の値で測る）
 * @returns {Promise<GameData>}
 */
export async function loadGameData({ tuned = true } = {}) {
  const [itemsFile, recipesFile, buildingsFile, deliveries, config, biomesFile, phasesFile, shop, logi] = await Promise.all([
    fetchJson(DATA_FILES.items),
    fetchJson(DATA_FILES.recipes),
    fetchJson(DATA_FILES.buildings),
    fetchJson(DATA_FILES.deliveries),
    fetchJson(DATA_FILES.config),
    fetchJson(DATA_FILES.biomes),
    fetchJson(DATA_FILES.phases),
    fetchJson(DATA_FILES.shop).catch(() => ({ items: [] })),
    fetchJson(DATA_FILES.logi).catch(() => ({ intro: [], lines: [] })), // 1.0.0 段階7b: AI Logi の通信
  ]);

  const tuning = tuned ? readTuning() : {};
  applyTuning(tuningSource({ config, biomes: biomesFile, recipes: recipesFile, items: itemsFile, buildings: buildingsFile, phases: phasesFile, deliveries }), tuning);

  // Mod（仕様22-5）: ベースのファイルは書き換えず、読み込んだ配列に足す
  const installedMods = readInstalledMods();
  const { order: modOrder, skipped: skippedMods } = resolveMods(installedMods);
  if (!phasesFile.phases) phasesFile.phases = [];
  const modReports = applyMods({ items: itemsFile.items, recipes: recipesFile.recipes, buildings: buildingsFile.buildings, phases: phasesFile.phases }, modOrder);

  const items = indexById(itemsFile.items, 'アイテム');
  const recipes = indexById(recipesFile.recipes, 'レシピ');
  const buildings = indexById(buildingsFile.buildings, '設備');
  // generatorSameAs: 発電性能（出力・燃料・燃料枠）を別の発電機と同じにする（Hub の発電所 = バイオマス発電機）
  for (const building of buildings.values()) {
    const source = building.generatorSameAs && buildings.get(building.generatorSameAs);
    if (!source) continue;
    building.generatorMW = source.generatorMW;
    building.fuelSlots = source.fuelSlots;
    building.fuels = (source.fuels ?? []).map((fuel) => ({ ...fuel }));
    if (source.fluidFuels) building.fluidFuels = source.fluidFuels.map((fuel) => ({ ...fuel }));
  }

  validateReferences(items, recipes, buildings, deliveries, phasesFile);

  return {
    items,
    itemCategories: itemsFile.categories,
    recipes,
    buildings,
    deliveries,
    config,
    biomes: biomesFile.biomes,
    phases: phasesFile,
    shop,
    story: { logi },
    /** 読み込んだときに重ねた、数値エディタの値 */
    tuning,
    mods: {
      installed: installedMods,
      active: modOrder.map((mod) => ({ id: mod.id, name: mod.name, version: mod.version })),
      skipped: skippedMods,
      reports: modReports,
    },

    /** アイテム表示名（未定義IDならIDをそのまま返す） */
    itemName(itemId) {
      return items.get(itemId)?.name ?? itemId;
    },

    /** スタック上限（0 はスタック不可・液体など） */
    stackSize(itemId) {
      return items.get(itemId)?.stackSize ?? 64;
    },

    /** 指定設備で使えるレシピ一覧 */
    recipesForBuilding(buildingId) {
      return [...recipes.values()].filter((recipe) => recipe.building === buildingId);
    },
  };
}

/** レシピや納品課題が存在しないアイテムを参照していないか確認する */
function validateReferences(items, recipes, buildings, deliveries, phases) {
  const warnMissingItem = (itemId, where) => {
    if (!items.has(itemId)) console.warn(`[data] 未定義のアイテム "${itemId}" (${where})`);
  };

  for (const recipe of recipes.values()) {
    if (recipe.building !== 'workbench' && !buildings.has(recipe.building)) {
      console.warn(`[data] レシピ ${recipe.id} の設備 "${recipe.building}" が未定義です`);
    }
    recipe.inputs.forEach((entry) => warnMissingItem(entry.item, `レシピ ${recipe.id}`));
    recipe.outputs.forEach((entry) => warnMissingItem(entry.item, `レシピ ${recipe.id}`));
  }

  for (const building of buildings.values()) {
    (building.cost ?? []).forEach((entry) => warnMissingItem(entry.item, `設備 ${building.id}`));
  }

  for (const task of deliveries.tutorial ?? []) {
    task.requirements.forEach((entry) => warnMissingItem(entry.item, `納品課題 ${task.id}`));
    (task.unlocks ?? []).forEach((id) => {
      if (!buildings.has(id)) console.warn(`[data] 納品課題 ${task.id} の解放設備 "${id}" が未定義です`);
    });
  }
  for (const entry of phases?.spaceElevator?.pool ?? []) warnMissingItem(entry.item, '軌道エレベーターのランダム納品');
  for (const phase of phases?.phases ?? []) {
    (phase.pool ?? []).forEach((entry) => warnMissingItem(entry.item, `フェーズ ${phase.id}`));
    (Array.isArray(phase.tasks) ? phase.tasks : []).forEach((task) => (task.requirements ?? []).forEach((entry) => warnMissingItem(entry.item, `フェーズ ${phase.id}`)));
    (phase.unlocks ?? []).forEach((id) => {
      if (!buildings.has(id)) console.warn(`[data] フェーズ ${phase.id} の解放設備 "${id}" が未定義です`);
    });
    for (const step of phase.steps ?? []) {
      (step.requirements ?? []).forEach((entry) => warnMissingItem(entry.item, `ステップ ${step.stage}`));
      (step.unlocks ?? []).forEach((id) => {
        if (!buildings.has(id)) console.warn(`[data] ステップ ${step.stage} の解放設備 "${id}" が未定義です`);
      });
    }
  }
}
