// 序盤の鉱石が2つ1組で並ぶことと、遠い資源の距離（2.76.0、仕様 #850）の確認。使い方: node tests/paired-nodes.mjs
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

check('新しいワールドの生成の版は 6', makeWorldConfig(base, { size: 'giant', seed: 1 }).generator === 6);
for (const size of Object.keys(base.sizes)) {
  for (const seed of [1, 12345, 777777, 362632896]) {
    const label = `${size}/${seed}`;
    const world = make(size, seed);
    const nodes = nodesOf(world);
    const early = nodes.filter((node) => EARLY.includes(node.resource));
    const near = world.fixedNodes.filter((node) => EARLY.includes(node.resource));
    check(`${label}: Hub の近くに4種が2つずつ`, EARLY.every((resource) => {
      const pair = near.filter((node) => node.resource === resource);
      return pair.length === 2 && partners(pair[0], pair).length === 1;
    }), near.map((node) => `${node.resource}(${node.x},${node.z})`).join(' '));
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
    const old = nodesOf(make(size, seed, 5)).filter((node) => EARLY.includes(node.resource));
    // 狭いワールドは数が少なく、1か所の違いで割合が大きく動くので、50か所以上あるときだけ見る
    if (old.length >= 50) check(`${label}: 増え方`, early.length > old.length * 1.7 && early.length < old.length * 2.2, `${old.length} → ${early.length}`);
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

console.log(fails ? `${fails} 件失敗` : 'すべて成功');
process.exit(fails ? 1 : 0);
