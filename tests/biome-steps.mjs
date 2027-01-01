// 生成7の地形の確認: 1か所のバイオームの最低の広さ（仕様 #863）、似たバイオームを離す（#864）、低い所から山まで段々に上がる（#865）、傾きで段差の形を分ける（#866）
// 生成10の地形（仕様 #873）: 盆地・扇状地・三角州などのサブバイオーム、山の谷と山すその間欠泉
// 使い方: node tests/biome-steps.mjs（ブラウザは使いません。1つでも失敗したら終了コード 1）
import { readFileSync } from 'node:fs';
import { ChunkedWorld, SUB_BIOME } from '../src/world/chunkWorld.js';
import { makeWorldConfig } from '../src/systems/worldSession.js';

const read = (path) => JSON.parse(readFileSync(new URL(`../${path}`, import.meta.url), 'utf8'));
const base = read('data/systems/config.json').world;
const { biomes } = read('data/world/biomes.json');
const buildings = read('data/buildings/buildings.json').buildings;
const hubSize = (Array.isArray(buildings) ? buildings : Object.values(buildings)).find((def) => def.id === 'hub').size;
const index = (id) => biomes.findIndex((biome) => biome.id === id);
const FIXED = new Set(['sea_shallow', 'sea_open', 'seaside', 'geyser'].map(index));
const WATER = new Set(['sea_shallow', 'sea_open'].map(index));
const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];

let fails = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${name} ${extra}`);
  if (!ok) fails += 1;
};
const make = (seed, generator) => new ChunkedWorld(makeWorldConfig(base, { size: 'giant', seed, generator }), biomes, hubSize);

// 1マスずつ: 狭いバイオームが無い（範囲の端に触れる所は外へ続くので数えない）
for (const seed of [11, 33]) {
  const world = make(seed);
  const N = 512;
  const O = 2300;
  const out = {};
  const kind = new Int8Array(N * N);
  for (let z = 0; z < N; z += 1) for (let x = 0; x < N; x += 1) kind[z * N + x] = world.computeCell(O + x, O + z, out).biome;
  const seen = new Uint8Array(N * N);
  const small = [];
  for (let i = 0; i < N * N; i += 1) {
    if (seen[i] || FIXED.has(kind[i])) continue;
    const list = [i];
    seen[i] = 1;
    let open = false;
    let land = false; // 陸のバイオームに接しているか（海に囲まれた小島は合わせる相手が無い）
    for (const at of list) {
      const x = at % N;
      const z = (at - x) / N;
      for (const [dx, dz] of DIRS) {
        const nx = x + dx;
        const nz = z + dz;
        if (nx < 0 || nz < 0 || nx >= N || nz >= N) { open = true; continue; }
        const next = nz * N + nx;
        if (kind[next] !== kind[i]) { if (!WATER.has(kind[next])) land = true; continue; }
        if (seen[next]) continue;
        seen[next] = 1;
        list.push(next);
      }
    }
    if (!open && land && list.length < base.minBiomeCells) small.push(`${biomes[kind[i]].id}:${list.length}`);
  }
  check(`${seed}: ${base.minBiomeCells} マスより狭いバイオームが無い`, small.length === 0, small.join(' '));
  // 別のワールドで、ばらばらの順に聞いても同じ
  const again = make(seed);
  let bad = 0;
  for (let i = 0; i < 4000; i += 1) {
    const at = (i * 104729) % (N * N);
    if (again.computeCell(O + (at % N), O + Math.floor(at / N), out).biome !== kind[at]) bad += 1;
  }
  check(`${seed}: 聞く順番を変えても同じバイオーム`, bad === 0, `違い ${bad}`);
}

// 8マスおきに広く: 隣り合うバイオームと高さ
const touch = {};
const levels = {};
for (const seed of [11, 22, 44]) {
  const world = make(seed, 9); // 生成10で、山のまわりの台地を減らした
  const N = 360;
  const out = {};
  const kind = [];
  for (let z = 0; z < N; z += 1) for (let x = 0; x < N; x += 1) {
    const cell = world.computeCell(1120 + x * 8, 1120 + z * 8, out);
    kind.push(biomes[cell.biome].id);
    if (!cell.lake) (levels[biomes[cell.biome].id] ??= []).push(cell.level);
  }
  for (let z = 0; z < N - 1; z += 1) for (let x = 0; x < N - 1; x += 1) for (const next of [z * N + x + 1, (z + 1) * N + x]) {
    const a = kind[z * N + x];
    const b = kind[next];
    if (a === b) continue;
    for (const [from, to] of [[a, b], [b, a]]) {
      touch[from] ??= { all: 0 };
      touch[from].all += 1;
      touch[from][to] = (touch[from][to] ?? 0) + 1;
    }
  }
}
const share = (a, b) => (touch[a]?.[b] ?? 0) / touch[a].all;
const percent = (value) => `${Math.round(value * 100)}%`;
check('山岳の隣はほとんど台地', share('mountains', 'plateau') > 0.95, percent(share('mountains', 'plateau')));
check('疎林と森林はほとんど接しない', share('woodland', 'forest') < 0.05, percent(share('woodland', 'forest')));
check('丘陵と草原はあまり接しない', share('hills', 'plains') < 0.15, percent(share('hills', 'plains')));
const middle = (id) => levels[id].sort((a, b) => a - b)[levels[id].length >> 1];
check('草原 → 台地 → 山岳の順に高い', middle('plains') < middle('plateau') && middle('plateau') < middle('mountains'), `${middle('plains')} → ${middle('plateau')} → ${middle('mountains')} 段`);
// 段差の形（仕様 #866）: 1段の段差は、ゆるい所（前後8マスで2段まで）ならほとんど坂、きつい所なら全部段のまま。地面の段は生成7と同じ
{
  const world = make(11, 8); // 生成9は、消えた間欠泉の所だけ段が変わる
  const before = make(11, 7);
  const slopes = world.slopeResolver();
  const out = {};
  const level = (x, z) => world.terrainCell(x, z, out).level;
  const count = { gentle: 0, sloped: 0, steep: 0, steepSloped: 0 };
  let same = true;
  for (let z = 1500; z < 3700; z += 5) for (let x = 1500; x < 3700; x += 5) {
    const here = level(x, z);
    if (out.lake) continue;
    if (before.terrainCell(x, z, {}).level !== here) same = false;
    const up = DIRS.map(([dx, dz]) => level(x + dx, z + dz) - here);
    if (Math.max(...up) !== 1 || up.filter((value) => value === 1).length !== 1) continue;
    const steep = [[4, 0], [0, 4]].some(([dx, dz]) => Math.abs(level(x + dx, z + dz) - level(x - dx, z - dz)) > 2);
    const code = slopes.final(x, z);
    count[steep ? 'steep' : 'gentle'] += 1;
    if (code >= 0 && code < 4) count[steep ? 'steepSloped' : 'sloped'] += 1;
  }
  check('ゆるい所の段差はほとんど坂', count.sloped / count.gentle > 0.9, `${count.sloped}/${count.gentle}`);
  check('きつい所の段差は段のまま', count.steep > 50 && count.steepSloped === 0, `${count.steepSloped}/${count.steep}`);
  check('地面の段は生成7と同じ', same);
}
// 間欠泉は荒地の中だけ（2.120.0、仕様 #863）。ほかの所の高さと水は生成8と同じ。硫黄は2か所残る
for (const seed of [4, 6, 7]) {
  const world = make(seed, 9);
  const before = make(seed, 8);
  const out = {};
  const old = {};
  const geyser = index('geyser');
  const desert = index('desert');
  const count = { kept: 0, gone: 0, added: 0, outside: 0, moved: 0 }; // moved = 前も間欠泉でなかった所で、高さか水が変わった数
  for (let z = 1600; z < 3500; z += 6) for (let x = 1600; x < 3500; x += 6) {
    world.computeCell(x, z, out);
    before.computeCell(x, z, old);
    if (old.biome !== geyser && (out.level !== old.level || out.lake !== old.lake || out.deep !== old.deep)) count.moved += 1;
    if (out.biome === geyser) {
      count[old.biome === geyser ? 'kept' : 'added'] += 1;
      if (world.patches.biomeAt(x, z, world.terrainCell(x, z, {}).biome) !== desert) count.outside += 1;
    } else if (old.biome === geyser) count.gone += 1;
  }
  check(`${seed}: 間欠泉は荒地の中だけ`, count.kept > 0 && count.gone > 0 && count.added === 0 && count.outside === 0, JSON.stringify(count));
  check(`${seed}: ほかの所の高さと水は生成8と同じ`, count.moved === 0);
  const sulfur = world.fixedNodes.filter((node) => node.resource === 'sulfur');
  check(`${seed}: 硫黄が2か所、間欠泉の中にある`, sulfur.length === 2 && sulfur.every((node) => world.computeCell(node.x, node.z, out).biome === geyser));
}
// 生成10（2.122.0、仕様 #873）: 盆地とサブバイオーム。海の形は生成9と同じ
{
  const subs = Object.entries(SUB_BIOME);
  const total = { land: 0, basin: 0, sea: 0, desertGeyser: 0, lowGeyser: 0, highest: 0, oldHighest: 0, basinHigh: 0, deltaHigh: 0 };
  const seen = Object.fromEntries(subs.map(([name]) => [name, 0]));
  for (const seed of [1, 2, 4, 7]) {
    const world = make(seed);
    const before = make(seed, 9);
    const out = {};
    const old = {};
    for (let z = 200; z < 4900; z += 20) for (let x = 200; x < 4900; x += 20) {
      world.computeCell(x, z, out);
      before.computeCell(x, z, old);
      if (WATER.has(out.biome) !== WATER.has(old.biome)) total.sea += 1;
      if (WATER.has(out.biome) || out.lake) continue;
      total.land += 1;
      total.highest = Math.max(total.highest, out.level);
      total.oldHighest = Math.max(total.oldHighest, old.level);
      if (out.biome === index('basin')) { total.basin += 1; if (out.level > 6) total.basinHigh += 1; }
      for (const [name, number] of subs) if (out.sub === number) seen[name] += 1;
      if (out.sub === SUB_BIOME.DELTA && out.level > 1) total.deltaHigh += 1;
      if (out.biome === index('geyser') && world.patches.biomeAt(x, z, world.terrainCell(x, z, {}).biome) === index('desert')) total.desertGeyser += 1;
    }
    const sulfur = world.fixedNodes.filter((node) => node.resource === 'sulfur');
    check(`${seed}: 生成10でも硫黄が2か所、間欠泉の中にある`, sulfur.length === 2 && sulfur.every((node) => world.computeCell(node.x, node.z, out).biome === index('geyser')));
    check(`${seed}: 山岳の鉱石がそろう`, ['nickel_ore', 'lead_ore', 'zinc_ore'].every((resource) => world.extraNodes.some((node) => node.resource === resource)));
  }
  check('サブバイオームが全部出る', Object.values(seen).every((value) => value > 20), JSON.stringify(seen));
  check('盆地は陸の2〜8%', total.basin / total.land > 0.02 && total.basin / total.land < 0.08, percent(total.basin / total.land));
  check('海の形は生成9と同じ', total.sea === 0, `違い ${total.sea}`);
  check('山は前より高くならない', total.highest <= total.oldHighest, `${total.oldHighest} → ${total.highest} 段`);
  check('盆地は低い', total.basinHigh === 0, `${total.basinHigh}`);
  check('三角州は低い（1段まで）', total.deltaHigh === 0, `${total.deltaHigh}`);
  check('間欠泉は荒地に出ない', total.desertGeyser === 0, `${total.desertGeyser}`);
}
check('前の版のワールドは前のまま', make(11, 6).patches === null);

console.log(fails ? `${fails} 件失敗` : 'すべて成功');
process.exit(fails ? 1 : 0);
