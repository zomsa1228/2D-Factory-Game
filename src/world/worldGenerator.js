/**
 * worldGenerator.js
 * シード値から地形の高さ・バイオーム・湖・資源鉱床・木・岩の配置を決める（仕様20）。
 *
 * 生成ルール（仕様27「ワールド生成アルゴリズム」「バイオームの種類」は未確定のため仮）:
 * - 温度・湿度・起伏の3つのノイズからバイオームを決める（data/world/biomes.json）。
 * - 山岳は起伏ノイズに応じて1ブロック単位の段（高さ1〜4）になり、段差は崖になる。
 *   地形そのものは編集できない。高さをそろえたい所は土台を置く（仕様3-3・7-4）。
 * - 湿地には湖（地表の水域。建築・通行不可。地下水源とは別物で、ソナーの対象外）ができる。
 * - 鉱床（2×2）はバイオームごとの出やすさで種類を選び、純度は3段階。水源・原油源も同じ。
 * - 木は手作業で木材を取れる（取り尽くすと消える）。岩は障害物。
 * - Hub は中央付近（平地）。周りは平らな草原にして、最初の鉱床と木を近くに置く。
 *
 * 同じシード・同じ設定なら同じワールドになる。
 */
import { createSeededRandom, randomInt } from '../core/random.js';
import { createNoise, hash2, stretch } from '../core/noise.js';
import { CellType, footprintCells } from './buildGrid.js';

const PURITY_TABLE = [
  { purity: 'low', weight: 3 },
  { purity: 'normal', weight: 4 },
  { purity: 'high', weight: 2 },
];

function pickPurity(random) {
  const total = PURITY_TABLE.reduce((sum, entry) => sum + entry.weight, 0);
  let roll = random() * total;
  for (const entry of PURITY_TABLE) {
    roll -= entry.weight;
    if (roll <= 0) return entry.purity;
  }
  return 'normal';
}

function pickWeighted(random, weights) {
  const entries = Object.entries(weights ?? {});
  const total = entries.reduce((sum, [, weight]) => sum + weight, 0);
  if (total <= 0) return null;
  let roll = random() * total;
  for (const [key, weight] of entries) {
    roll -= weight;
    if (roll <= 0) return key;
  }
  return entries[entries.length - 1][0];
}

/** 地形の高さとバイオーム（シミュレーション側。描画とは別） */
export class TerrainMap {
  constructor(sizeX, sizeZ, biomes) {
    this.sizeX = sizeX;
    this.sizeZ = sizeZ;
    this.biomes = biomes;
    this.levels = new Uint8Array(sizeX * sizeZ);
    this.biomeIndex = new Uint8Array(sizeX * sizeZ);
    this.lake = new Uint8Array(sizeX * sizeZ);
  }

  index(x, z) {
    return z * this.sizeX + x;
  }

  inside(x, z) {
    return x >= 0 && z >= 0 && x < this.sizeX && z < this.sizeZ;
  }

  /** セルの地面の高さ（ブロック）。ワールド外は0 */
  level(x, z) {
    return this.inside(x, z) ? this.levels[this.index(x, z)] : 0;
  }

  biomeAt(x, z) {
    return this.biomes[this.inside(x, z) ? this.biomeIndex[this.index(x, z)] : this.biomes.length - 1];
  }

  isLake(x, z) {
    return this.inside(x, z) && this.lake[this.index(x, z)] === 1;
  }
}

function inRange(value, range) {
  return !range || (value >= range[0] && value <= range[1]);
}

/**
 * @param {object} worldConfig data/systems/config.json の world（sizeX/sizeZ/seed を含む）
 * @param {import('./buildGrid.js').BuildGrid} grid 占有を書き込むグリッド
 * @param {object} hubSize Hubのサイズ
 * @param {Array} biomes data/world/biomes.json の biomes
 */
export function generateWorld(worldConfig, grid, hubSize, biomes) {
  const random = createSeededRandom(worldConfig.seed);
  const { sizeX, sizeZ, seed } = worldConfig;
  const borderWidth = 2;
  const terrain = new TerrainMap(sizeX, sizeZ, biomes);

  const hub = {
    x: Math.floor(sizeX / 2 - hubSize.width / 2),
    z: Math.floor(sizeZ / 2 - hubSize.depth / 2),
  };
  const hubCenter = { x: hub.x + hubSize.width / 2, z: hub.z + hubSize.depth / 2 };
  const spawn = { x: hubCenter.x, z: hub.z - 3 };
  const clearRadius = Math.max(hubSize.width, hubSize.depth) / 2 + (worldConfig.startClearRadius ?? 7);

  // ---- バイオームと高さ ----
  const temperatureNoise = createNoise(seed + 101);
  const moistureNoise = createNoise(seed + 202);
  const reliefNoise = createNoise(seed + 303);
  const lakeNoise = createNoise(seed + 404);
  const biomeScale = worldConfig.biomeScale ?? 0.035;
  const reliefScale = worldConfig.reliefScale ?? 0.05;
  const lakeScale = worldConfig.lakeScale ?? 0.11;
  const plainsIndex = Math.max(0, biomes.findIndex((biome) => biome.id === 'plains'));

  for (let z = 0; z < sizeZ; z += 1) {
    for (let x = 0; x < sizeX; x += 1) {
      const index = terrain.index(x, z);
      const startDistance = Math.hypot(x + 0.5 - hubCenter.x, z + 0.5 - hubCenter.z);
      // スタート地点の周りは起伏・湿度を弱めて平らな草原にする
      const startFade = Math.min(1, Math.max(0, (startDistance - clearRadius) / (clearRadius * 1.5)));
      const temperature = stretch(temperatureNoise(x * biomeScale, z * biomeScale));
      const moisture = stretch(moistureNoise(x * biomeScale, z * biomeScale)) * (0.4 + 0.6 * startFade);
      const relief = stretch(reliefNoise(x * reliefScale, z * reliefScale), 1.7) * startFade;
      let biomeIndex = biomes.findIndex((biome) => !biome.special && !biome.minGenerator && inRange(temperature, biome.match?.temperature) && inRange(moisture, biome.match?.moisture) && inRange(relief, biome.match?.relief));
      if (biomeIndex < 0 || startDistance < clearRadius) biomeIndex = plainsIndex;
      const biome = biomes[biomeIndex];
      terrain.biomeIndex[index] = biomeIndex;
      if (biome.maxLevel) {
        const level = Math.floor((relief - biome.levelStart) / biome.levelStep) + 1;
        terrain.levels[index] = Math.max(0, Math.min(biome.maxLevel, level));
      }
      if (biome.lakes && terrain.levels[index] === 0 && lakeNoise(x * lakeScale, z * lakeScale) > biome.lakes) terrain.lake[index] = 1;
    }
  }

  // 外周2セルは通行・建築不可。湖も建築・通行不可
  for (let x = 0; x < sizeX; x += 1) {
    for (let z = 0; z < sizeZ; z += 1) {
      const isBorder = x < borderWidth || z < borderWidth || x >= sizeX - borderWidth || z >= sizeZ - borderWidth;
      if (isBorder) grid.set(x, z, CellType.OBSTACLE, 'border');
      else if (terrain.isLake(x, z)) grid.set(x, z, CellType.OBSTACLE, 'lake');
    }
  }

  const isNearStart = (x, z, margin) =>
    Math.abs(x - hubCenter.x) < hubSize.width / 2 + margin && Math.abs(z - hubCenter.z) < hubSize.depth / 2 + margin;

  // ---- 資源鉱床（2×2） ----
  const resourceNodes = [];
  const spacing = worldConfig.minNodeSpacing ?? 6;
  const tryPlaceNode = (x, z, resource, purity) => {
    if (x < borderWidth + 1 || z < borderWidth + 1 || x > sizeX - borderWidth - 3 || z > sizeZ - borderWidth - 3) return false;
    if (isNearStart(x, z, 2)) return false;
    const cells = footprintCells(x, z, { width: 2, depth: 2 }, 0);
    if (!grid.areCellsFree(cells)) return false;
    const level = terrain.level(x, z);
    if (cells.some((cell) => terrain.level(cell.x, cell.z) !== level)) return false;
    if (resourceNodes.some((node) => Math.hypot(node.x - x, node.z - z) < spacing)) return false;
    const node = { id: `node_${resourceNodes.length + 1}`, resource, purity, x, z, y: level };
    cells.forEach((cell) => grid.set(cell.x, cell.z, CellType.NODE, node.id));
    resourceNodes.push(node);
    return true;
  };

  // 最初の鉱床はスタート地点の近くに必ず置く（鉄は通常純度）
  (worldConfig.starterNodes ?? ['iron_ore']).forEach((resource, order) => {
    for (let tries = 0; tries < 200; tries += 1) {
      const angle = (order / 4) * Math.PI * 2 - Math.PI / 4 + (random() - 0.5) * 0.8;
      const distance = clearRadius + 1 + random() * 5 + order;
      const x = Math.floor(hubCenter.x + Math.cos(angle) * distance) - 1;
      const z = Math.floor(hubCenter.z + Math.sin(angle) * distance) - 1;
      if (tryPlaceNode(x, z, resource, order === 0 ? 'normal' : pickPurity(random))) break;
    }
  });

  // 液体の源など、どのワールドにも最低1つは置くもの
  for (const resource of worldConfig.guaranteedNodes ?? []) {
    for (let tries = 0; tries < 400; tries += 1) {
      const x = randomInt(random, borderWidth + 1, sizeX - borderWidth - 3);
      const z = randomInt(random, borderWidth + 1, sizeZ - borderWidth - 3);
      if (Math.hypot(x - hubCenter.x, z - hubCenter.z) < clearRadius + 6) continue;
      if (tryPlaceNode(x, z, resource, pickPurity(random))) break;
    }
  }

  const area = (sizeX - borderWidth * 2) * (sizeZ - borderWidth * 2);
  const nodeTarget = Math.round((area / 1000) * (worldConfig.nodesPer1000Cells ?? 2.4));
  for (let attempts = 0; attempts < nodeTarget * 40 && resourceNodes.length < nodeTarget; attempts += 1) {
    const x = randomInt(random, borderWidth + 1, sizeX - borderWidth - 3);
    const z = randomInt(random, borderWidth + 1, sizeZ - borderWidth - 3);
    const resource = pickWeighted(random, terrain.biomeAt(x, z).resourcesBefore4 ?? terrain.biomeAt(x, z).resources);
    if (!resource) continue;
    tryPlaceNode(x, z, resource, pickPurity(random));
  }

  // ---- 木と岩（1セルの障害物） ----
  const decorations = [];
  const trees = [];
  const treeWood = worldConfig.treeWood ?? { min: 12, max: 24 };
  const clumpNoise = createNoise(seed + 505);
  const nearNode = (x, z) => resourceNodes.some((node) => x >= node.x - 1 && x <= node.x + 2 && z >= node.z - 1 && z <= node.z + 2);
  const addDecoration = (kind, x, z) => {
    const id = `${kind}_${decorations.length}`;
    grid.set(x, z, CellType.OBSTACLE, id);
    const decoration = { id, kind, biome: terrain.biomeAt(x, z).id, x, z, y: terrain.level(x, z), scale: 0.8 + random() * 0.5, angle: random() * Math.PI * 2 };
    if (kind === 'tree') {
      decoration.wood = randomInt(random, treeWood.min, treeWood.max);
      decoration.initialWood = decoration.wood;
      decoration.resource = 'wood';
      decoration.purity = 'normal';
      decoration.tree = true;
      trees.push(decoration);
    }
    decorations.push(decoration);
  };
  for (let z = borderWidth; z < sizeZ - borderWidth; z += 1) {
    for (let x = borderWidth; x < sizeX - borderWidth; x += 1) {
      if (isNearStart(x, z, 6) || grid.get(x, z) || nearNode(x, z)) continue;
      const biome = terrain.biomeAt(x, z);
      const clump = clumpNoise(x * 0.18, z * 0.18) * 2;
      const roll = random();
      if (roll < (biome.treesLegacy ?? biome.trees ?? 0) * clump) addDecoration('tree', x, z);
      else if (roll > 1 - (biome.rocksLegacy ?? biome.rocks ?? 0)) addDecoration('rock', x, z);
    }
  }
  // チュートリアル用に、スタート地点の近くに木を数本置く
  let starterTrees = 0;
  for (let tries = 0; tries < 300 && starterTrees < 8; tries += 1) {
    const angle = Math.PI * 0.75 + (random() - 0.5) * 1.2;
    const distance = clearRadius + 2 + random() * 6;
    const x = Math.floor(hubCenter.x + Math.cos(angle) * distance);
    const z = Math.floor(hubCenter.z + Math.sin(angle) * distance);
    if (!grid.isInside(x, z) || grid.get(x, z) || nearNode(x, z) || isNearStart(x, z, 3)) continue;
    addDecoration('tree', x, z);
    starterTrees += 1;
  }

  // 摘める草（障害物ではない。乱数の順番を変えないよう、セル座標だけで決める）
  const grasses = [];
  for (let z = borderWidth; z < sizeZ - borderWidth; z += 1) {
    for (let x = borderWidth; x < sizeX - borderWidth; x += 1) {
      if (isNearStart(x, z, 6) || grid.get(x, z) || nearNode(x, z)) continue;
      const grass = grassAt(seed, x, z, terrain.biomeAt(x, z), terrain.level(x, z));
      if (grass) grasses.push(grass);
    }
  }

  return { hub, spawn, resourceNodes, decorations, trees, grasses, borderWidth, terrain };
}

/**
 * 摘める草（2026-12-22 決定、仕様 #679）。採掘モードに入らず、調べるだけで1つ取れる。
 * 生える所はシードとセル座標だけで決まる（チャンクを作り直しても同じ所に生える）。ID は grass_x_z。
 * 生える割合はバイオームごと（biomes.json の grass。仮値）。摘んだ草は木と同じで生え直さない。
 * (x, z) に草が生えていれば返す（障害物・坂の確認は呼ぶ側でする）。
 */
export function grassAt(seed, x, z, biome, y) {
  if (hash2(seed + 909, x, z) >= (biome.grass ?? 0)) return null;
  return {
    id: `grass_${x}_${z}`,
    x,
    z,
    y,
    scale: 0.85 + hash2(seed + 910, x, z) * 0.35,
    angle: hash2(seed + 911, x, z) * Math.PI * 2,
  };
}
