// 序盤の鉱石が2つ1組で並ぶことと、遠い資源の距離（仕様 #851）、始まりの場所を特別扱いしない地形と降りる場所（仕様 #849）の確認。使い方: node tests/paired-nodes.mjs
// ブラウザは使いません。1つでも失敗したら終了コード 1
import { readFileSync } from 'node:fs';
import { ChunkedWorld } from '../src/world/chunkWorld.js';
import { makeWorldConfig } from '../src/systems/worldSession.js';

const read = (path) => JSON.parse(readFileSync(new URL(`../${path}`, import.meta.url), 'utf8'));
const base = read('data/systems/config.json').world;
const { biomes } = read('data/world/biomes.json');
const buildings = read('data/buildings/buildings.json').buildings;
const hubSize = (Array.isArray(buildings) ? buildings : Object.values(buildings)).find((def) => def.id === 'hub').size;
const EARLY = ['iron_ore', 'copper_ore', 'limestone', 'coal'];
const RADIUS = 700;

let fails = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${name} ${extra}`);
  if (!ok) fails += 1;
};
const make = (size, seed, generator) => {
  const world = new ChunkedWorld(makeWorldConfig(base, { size, seed, generator }), biomes, hubSize);
  world.ensureNodesAround(world.hubCenter.x, world.hubCenter.z, RADIUS);
  return world;
};
const nodesOf = (world) => [...world.resourceNodes.values()];
/** 隣の相手: 縦か横に、ちょうど2マス空けて並ぶ、同じ資源の鉱床 */
const partners = (node, nodes) => nodes.filter((other) => other !== node && other.resource === node.resource
  && Math.abs(other.x - node.x) + Math.abs(other.z - node.z) === 4 && (other.x === node.x || other.z === node.z));

check('新しいワールドの生成の版は 10', makeWorldConfig(base, { size: 'giant', seed: 1 }).generator === 10);
for (const size of ['huge', 'giant', 'endless']) {
  for (const seed of [1, 12345, 777777, 362632896]) {
    const label = `${size}/${seed}`;
    const world = make(size, seed);
    const nodes = nodesOf(world);
    const early = nodes.filter((node) => EARLY.includes(node.resource));
    const paired = early.filter((node) => partners(node, nodes).length === 1);
    check(`${label}: 組の割合`, paired.length / early.length > 0.9, `${paired.length}/${early.length}`);
    check(`${label}: 1か所に3つ以上つながらない`, early.every((node) => partners(node, nodes).length <= 1));
    check(`${label}: 組は純度と高さが同じ`, paired.every((node) => {
      const [other] = partners(node, nodes);
      return other.purity === node.purity && other.y === node.y;
    }));
    const overlaps = nodes.filter((node, i) => nodes.some((other, j) => j > i && Math.abs(other.x - node.x) < 3 && Math.abs(other.z - node.z) < 3));
    check(`${label}: 鉱床どうしが重ならない・くっつかない`, overlaps.length === 0, overlaps.map((node) => node.id).join(' '));
    check(`${label}: 全部の鉱床が平らな地面にある`, nodes.filter((node) => !node.cave).every((node) => world.nodeSpotOk(node.x, node.z)));
    check(`${label}: ほかの資源は並ばない`, nodes.filter((node) => !EARLY.includes(node.resource)).every((node) => partners(node, nodes).length === 0));
    // 並べる設定だけを外した同じ地形と、同じ範囲で比べる
    const single = new ChunkedWorld({ ...makeWorldConfig(base, { size, seed }), pairedNodes: null }, biomes, hubSize);
    const old = single.nodesAround(world.hubCenter.x, world.hubCenter.z, RADIUS).filter((node) => EARLY.includes(node.resource));
    const now = world.nodesAround(world.hubCenter.x, world.hubCenter.z, RADIUS).filter((node) => EARLY.includes(node.resource));
    check(`${label}: 増え方`, now.length > old.length * 1.7 && now.length < old.length * 2.2, `${old.length} → ${now.length}`);
  }
}
// 遠い資源は、前の生成の4分の3の距離から出る
for (const seed of [1, 12345, 777777]) {
  const now = make('huge', seed);
  const before = make('huge', seed, 5);
  for (const [resource, band] of Object.entries(now.resourceBands)) {
    const old = before.resourceBands[resource];
    check(`距離帯 ${resource}/${seed}`, Math.abs(band.min / old.min - 0.75) < 0.001 && Math.abs(band.max / old.max - 0.75) < 0.001, `${old.min}〜${old.max} → ${band.min}〜${band.max}`);
    const distances = nodesOf(now).filter((node) => node.resource === resource).map((node) => Math.hypot(node.x - now.hubCenter.x, node.z - now.hubCenter.z));
    check(`いちばん近い ${resource}/${seed}`, distances.length > 0 && (resource === 'sulfur' || Math.min(...distances) >= band.min - 2), `${Math.round(Math.min(...distances))} マス`);
  }
}
// 見る順番を変えても同じ鉱床になる
const a = make('endless', 12345);
const b = new ChunkedWorld(makeWorldConfig(base, { size: 'endless', seed: 12345 }), biomes, hubSize);
for (let d = RADIUS; d >= -RADIUS; d -= 32) b.ensureNodesAround(b.hubCenter.x + d, b.hubCenter.z, RADIUS);
const key = (node) => `${node.id}:${node.resource}:${node.purity}:${node.y}`;
const all = new Set(nodesOf(b).map(key));
check('作る順番に関係なく同じ', nodesOf(a).every((node) => all.has(key(node))));

// 降りる場所（#849）: 地形はどこに降りても同じで、選んだバイオームの平らな所に降りる
const near = [];
for (const size of ['huge', 'endless']) {
  for (const seed of [1, 12345, 777777]) {
    const worlds = Object.keys(base.startBiomes).map((startBiome) => new ChunkedWorld(makeWorldConfig(base, { size, seed, startBiome }), biomes, hubSize));
    const terrain = (world) => {
      const cells = [];
      for (let x = -600; x <= 600; x += 40) for (let z = -600; z <= 600; z += 40) {
        const cell = world.computeCell(world.center.x + x, world.center.z + z, { level: 0, biome: 0, lake: 0, height: 0 });
        cells.push(`${cell.level}:${cell.biome}:${cell.lake}`);
      }
      return cells.join();
    };
    check(`${size}/${seed}: どこに降りても地形は同じ`, worlds.every((world) => terrain(world) === terrain(worlds[0])));
    for (const world of worlds) {
      const label = `${size}/${seed}/${world.config.startBiome}`;
      const x0 = world.hub.x - 11;
      const z0 = world.hub.z - 8;
      const cells = [];
      for (let x = x0; x < x0 + 28; x += 1) for (let z = z0; z < z0 + 22; z += 1) cells.push({ ...world.computeCell(x, z), slope: world.slopeDirAt(x, z) });
      check(`${label}: 巨大Hubの敷地が平らで水が無い`, cells.every((cell) => cell.level === cells[0].level && !cell.lake && cell.slope < 0));
      const nodes = world.nodesAround(world.hubCenter.x, world.hubCenter.z, 200);
      check(`${label}: 敷地に鉱床が無い`, !nodes.some((node) => node.x + 2 > x0 && node.x < x0 + 28 && node.z + 2 > z0 && node.z < z0 + 22));
      const middle = biomes[world.computeCell(x0 + 14, z0 + 11).biome].id;
      if (middle !== world.config.startBiome) console.log(`     ${label}: このバイオームに降りられず ${middle} に降りた`);
      check(`${label}: 遠い資源が2か所ずつある`, Object.keys(world.resourceBands).every((resource) => world.fixedNodes.filter((node) => node.resource === resource).length >= (size === 'huge' && resource === 'sulfur' ? 1 : 2))); // 標準（新しく作れない大きさ）は狭く、生成9では硫黄が1か所のことがある
      near.push(Math.max(...EARLY.map((resource) => Math.min(...nodes.filter((node) => node.resource === resource).map((node) => Math.hypot(node.x + 1 - world.hubCenter.x, node.z + 1 - world.hubCenter.z))))));
    }
  }
}
const within = near.filter((distance) => distance <= 81).length;
check('4種の鉱石がほとんどのワールドで80マス以内', within / near.length > 0.7, `${within}/${near.length}、いちばん遠い所 ${Math.round(Math.max(...near))} マス`);
check('知らないバイオームは草原にする', makeWorldConfig(base, { seed: 1, startBiome: 'sea_open' }).startBiome === 'plains');
check('前の版のワールドには始まりのバイオームが無い', makeWorldConfig(base, { seed: 1, generator: 5 }).startBiome === undefined);

console.log(fails ? `${fails} 件失敗` : 'すべて成功');
process.exit(fails ? 1 : 0);
