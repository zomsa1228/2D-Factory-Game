/**
 * caves.js
 * 山岳の洞窟（2.57.0、仕様 #778）。シードから決まる純粋な計算で、地形の高さは変えない。
 *
 * - 地形は1マスに高さが1つなので、洞窟は「山の下にもう1層ある床と天井」としてマスごとに持つ。
 * - ワールドを REGION×REGION マスの区画に分け、1区画に最大1つ。洞窟は入口も含めて区画からはみ出さない。
 * - 形: 開けた空間（room）を通路でつなぐ。分かれ道は2か所以上。床は floorY で平ら。
 * - 入口: 幅3マスの下り坂。天井を張れる深さになるまでの数マスだけ、地面に穴があく（open のマス）。
 * - 今のセーブで入口の場所に建物があるときは、次の候補へずらす（entranceIndex。セーブに残す）。
 */
import { hash2 } from '../core/noise.js';
import { slopeHeight } from './slopeShape.js';

export const CAVE_REGION = 256;
const SPAN = 130; // 開けた空間を置く範囲の1辺
const ROOM_MIN = 6;
const ROOM_MAX = 8;
const CORRIDOR_HALF = 3; // 通路の幅6
const CORRIDOR_HEIGHT = 4;
const ROOM_HEIGHT = 5;
const COVER = 7; // 床から、いちばん低い地面まで
const ENTRANCE_HALF = 1; // 入口の幅3
const SKIRT_BOTTOM = -1.5; // 洞窟の無い所で、地形の縁の壁を垂らす深さ
const RAMP_HEADROOM = 3;
const HUB_CLEARANCE = 80; // 入口を最初の場所から離す（Hub を置ける円 48 ＋ 巨大Hubの対角）
const TRIES = 14;
const MAX_ENTRANCES = 16;
/** 近くの敵が強くなる、珍しい鉱石 */
export const RARE_ORES = ['nickel_ore', 'lead_ore', 'zinc_ore', 'bauxite'];
/** 坂の上る向き（directions.js・slopeShape.js と同じ） */
const DIRS = [[0, -1], [-1, 0], [0, 1], [1, 0]];

const keyOf = (x, z) => x * 67108864 + z;
const fromKey = (key) => {
  const x = Math.round(key / 67108864);
  return [x, key - x * 67108864];
};

/** 2本の線分が交わるか */
function crosses(a, b, c, d) {
  const side = (p, q, r) => (q.x - p.x) * (r.z - p.z) - (q.z - p.z) * (r.x - p.x);
  return side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0;
}

export class CaveField {
  /** @param {import('./chunkWorld.js').ChunkedWorld} world */
  constructor(world) {
    this.world = world;
    /** 山岳がまとまって出る生成3から */
    this.enabled = world.generator >= 3 && world.mountainsIndex >= 0;
    /** 区画のキー → 洞窟（無い区画は null） */
    this.regions = new Map();
    /** 洞窟のID → 入口の候補の番号（0 以外だけ） */
    this.entranceIndex = new Map();
  }

  /* ---------------- 問い合わせ ---------------- */

  /** マス (x, z) の区画の洞窟。無ければ null */
  regionCave(x, z) {
    return this.caveOfRegion(Math.floor(x / CAVE_REGION), Math.floor(z / CAVE_REGION));
  }

  /** 区画 (rx, rz) の洞窟（無ければ作る）。洞窟の無い区画は null */
  caveOfRegion(rx, rz) {
    if (!this.enabled) return null;
    const key = keyOf(rx, rz);
    let cave = this.regions.get(key);
    if (cave === undefined) {
      cave = this.generate(rx, rz);
      this.regions.set(key, cave);
    }
    return cave;
  }

  /**
   * マス (x, z) の洞窟の形。洞窟の無いマスは null
   * @returns {{floor:number, ceil:number, slope:number, open:boolean, room:?number}|null}
   *   floor=床（坂なら低い端）、slope=坂の上る向き（平らなら -1）、open=天井が無い入口の穴
   */
  cell(x, z) {
    return this.regionCave(x, z)?.cells.get(keyOf(x, z)) ?? null;
  }

  /** 入口の穴のマスか（地面が無い） */
  isOpening(x, z) {
    return this.cell(x, z)?.open === true;
  }

  /**
   * 地形の区画の縁から下へ垂らす壁を、どこで止めるか（洞窟の中へ突き出さないように、天井の少し上）。
   * まだ作っていない区画は調べない（遠くの地形を描くだけで洞窟を作らないため）
   * @param {number} size 地形のブロックの幅
   */
  skirtBottom(x, z, size) {
    let bottom = SKIRT_BOTTOM;
    for (let cz = z - 1; cz <= z + size; cz += 1) {
      for (let cx = x - 1; cx <= x + size; cx += 1) {
        const cell = this.regions.get(keyOf(Math.floor(cx / CAVE_REGION), Math.floor(cz / CAVE_REGION)))?.cells.get(keyOf(cx, cz));
        if (cell && !cell.open) bottom = Math.max(bottom, cell.ceil + 0.05);
      }
    }
    return bottom;
  }

  /** 点 (x, z) の洞窟の床の高さ（坂の上では小数）。cell は cell(⌊x⌋, ⌊z⌋) */
  static floorAt(cell, x, z) {
    return cell.slope < 0 ? cell.floor : cell.floor + slopeHeight(cell.slope, x - Math.floor(x), z - Math.floor(z));
  }

  /** 点 (x, y, z) が天井のある洞窟の中なら、そのマス。地上や入口の穴なら null */
  cellUnder(x, y, z) {
    const cell = this.cell(Math.floor(x), Math.floor(z));
    return cell && !cell.open && y < cell.ceil ? cell : null;
  }

  /**
   * 洞窟の中の点 origin から向き dir（長さ1）へ、岩に当たらずに進める距離。range まで当たらなければ range
   * （銃・弓の弾を壁・天井・床で止める。見通しの判定にも使える）
   */
  clearDistance(origin, dir, range) {
    for (let t = 0.25; t < range; t += 0.25) {
      const x = origin.x + dir.x * t;
      const y = origin.y + dir.y * t;
      const z = origin.z + dir.z * t;
      const cell = this.cell(Math.floor(x), Math.floor(z));
      if (!cell || y < CaveField.floorAt(cell, x, z) || (!cell.open && y > cell.ceil)) return t;
    }
    return range;
  }

  /**
   * 洞窟の中の点の情報（敵の強さなどに使う）。洞窟の外は null
   * distance=入口から歩く距離、depth=それをいちばん奥で割った 0〜1、rareDistance=いちばん近い珍しい鉱石まで歩く距離
   */
  caveAt(x, y, z) {
    const cx = Math.floor(x);
    const cz = Math.floor(z);
    const cell = this.cell(cx, cz);
    if (!cell || (!cell.open && y >= cell.ceil)) return null;
    const cave = this.regionCave(cx, cz);
    const distance = cave.distances.get(keyOf(cx, cz)) ?? 0;
    return {
      caveId: cave.id,
      roomId: cell.room,
      distance,
      depth: Math.min(1, distance / cave.farthest),
      rareDistance: cave.rareDistances.get(keyOf(cx, cz)) ?? Infinity,
    };
  }

  /** 洞窟 cave の中で、マス (x, z) まで歩く距離を返す関数。歩いて行けないマスは Infinity */
  distancesTo(cave, x, z) {
    const start = keyOf(x, z);
    const distances = cave.cells.has(start) ? this.walkDistances(cave, [start]) : new Map();
    return (cx, cz) => distances.get(keyOf(cx, cz)) ?? Infinity;
  }

  /** 点から radius マス以内に届く洞窟の一覧 */
  cavesNear(x, z, radius) {
    const list = [];
    if (!this.enabled) return list;
    const r0x = Math.floor((x - radius) / CAVE_REGION);
    const r1x = Math.floor((x + radius) / CAVE_REGION);
    const r0z = Math.floor((z - radius) / CAVE_REGION);
    const r1z = Math.floor((z + radius) / CAVE_REGION);
    for (let rx = r0x; rx <= r1x; rx += 1) {
      for (let rz = r0z; rz <= r1z; rz += 1) {
        const cave = this.regionCave(rx * CAVE_REGION, rz * CAVE_REGION);
        if (!cave) continue;
        const { x0, z0, x1, z1 } = cave.bounds;
        if (Math.hypot(Math.max(x0 - x, 0, x - x1), Math.max(z0 - z, 0, z - z1)) <= radius) list.push(cave);
      }
    }
    return list;
  }

  /** マス (x, z) にある洞窟の鉱床（2×2マス）。無ければ null */
  nodeAt(x, z) {
    return this.regionCave(x, z)?.nodes.find((node) => x >= node.x && x < node.x + 2 && z >= node.z && z < node.z + 2) ?? null;
  }

  /** 洞窟の鉱床（IDから） */
  nodeById(id) {
    const match = /^cave_node_(-?\d+)_(-?\d+)$/.exec(id ?? '');
    return match ? this.regionCave(Number(match[1]), Number(match[2]))?.nodes.find((node) => node.id === id) ?? null : null;
  }

  /** 矩形に掛かる洞窟の鉱床（左上のマスで見る） */
  nodesIn(x0, z0, size) {
    return this.cavesNear(x0 + size / 2, z0 + size / 2, size)
      .flatMap((cave) => cave.nodes)
      .filter((node) => node.x >= x0 && node.x < x0 + size && node.z >= z0 && node.z < z0 + size);
  }

  /** 入口の穴のマス [x, z] の一覧 */
  openingCells(cave) {
    return [...cave.cells].filter(([, cell]) => cell.open).map(([key]) => fromKey(key));
  }

  /** 洞窟のマスの一覧 [x, z, マス] */
  static cellList(cave) {
    return [...cave.cells].map(([key, cell]) => [...fromKey(key), cell]);
  }

  /** 入口の周り（穴とその縁）のマスか。木・岩・草を置かない */
  isEntranceArea(x, z) {
    return this.regionCave(x, z)?.apron.has(keyOf(x, z)) ?? false;
  }

  /* ---------------- セーブ ---------------- */

  toJSON() {
    return Object.fromEntries(this.entranceIndex);
  }

  /**
   * セーブに合わせて入口を決め直す。建物のあるマス（occupied: 座標の一覧）と入口が重なる洞窟は、次の候補へずらす
   * @returns {Array<{x:number,z:number}>} 入口が変わって、地形を作り直すマス
   */
  applySaved(saved, occupied = []) {
    if (!this.enabled) return [];
    const taken = new Set();
    const touched = new Map();
    for (const { x, z } of occupied) {
      taken.add(keyOf(x, z));
      const region = keyOf(Math.floor(x / CAVE_REGION), Math.floor(z / CAVE_REGION));
      if (!touched.has(region)) touched.set(region, { x, z });
    }
    const wanted = new Map(Object.entries(saved ?? {}).filter(([, index]) => Number.isInteger(index) && index > 0));
    const changed = [];
    const use = (cave, index) => {
      if (cave.entranceChoice === index) return;
      changed.push(...[...cave.apron].map(fromKey));
      this.openEntrance(cave, index);
      changed.push(...[...cave.apron].map(fromKey));
    };
    // 前に開いていたワールドでずらした分も含めて、セーブのとおりに戻す
    this.entranceIndex = wanted;
    for (const cave of this.regions.values()) if (cave) use(cave, Math.min(wanted.get(cave.id) ?? 0, cave.entrances.length - 1));
    for (const { x, z } of touched.values()) {
      const cave = this.regionCave(x, z);
      if (!cave) continue;
      const free = (index) => ![...this.entranceCells(cave, cave.entrances[index]).apron].some((key) => taken.has(key));
      if (free(cave.entranceChoice)) continue;
      const next = cave.entrances.findIndex((_, index) => free(index));
      if (next < 0) continue; // どの候補も建物と重なる（建物は洞窟の入口に置けないので、読み込みで素材を返す）
      use(cave, next);
      this.entranceIndex.set(cave.id, next);
    }
    return changed.map(([x, z]) => ({ x, z }));
  }

  /* ---------------- 生成 ---------------- */

  generate(rx, rz) {
    const { world } = this;
    const x0 = rx * CAVE_REGION;
    const z0 = rz * CAVE_REGION;
    if (!world.endless && (x0 < 0 || z0 < 0 || x0 >= world.sizeX || z0 >= world.sizeZ)) return null;
    const out = { level: 0, biome: 0, lake: 0, height: 0 };
    const memo = new Map();
    /** 山岳の地面の段。山岳でない・水・ワールドの端なら -1 */
    const ground = (x, z) => {
      const key = keyOf(x, z);
      let level = memo.get(key);
      if (level === undefined) {
        level = -1;
        if (world.inside(x, z) && !world.isBorder(x, z)) {
          world.computeCell(x, z, out);
          if (out.biome === world.mountainsIndex && !out.lake) level = out.level;
        }
        memo.set(key, level);
      }
      return level;
    };
    // 山岳の無い区画は、粗く見てすぐ終える
    let mountains = 0;
    for (let i = 8; i < CAVE_REGION; i += 16) for (let j = 8; j < CAVE_REGION; j += 16) if (ground(x0 + i, z0 + j) >= 0) mountains += 1;
    if (mountains < 16) return null;
    for (let attempt = 0; attempt < TRIES; attempt += 1) {
      const cave = this.tryGenerate(rx, rz, attempt, ground);
      if (cave) return cave;
    }
    return null;
  }

  tryGenerate(rx, rz, attempt, ground) {
    const seed = this.world.seed + 7700 + attempt * 101;
    const roll = (n) => hash2(seed + n, rx, rz);
    const room = CAVE_REGION - SPAN - 8;
    const ox = rx * CAVE_REGION + 4 + Math.floor(roll(1) * room);
    const oz = rz * CAVE_REGION + 4 + Math.floor(roll(2) * room);
    const solid = (x, z, r) => {
      for (let dx = -r; dx <= r; dx += 3) for (let dz = -r; dz <= r; dz += 3) if (ground(x + dx, z + dz) < 0) return false;
      return true;
    };

    // 開けた空間
    const wanted = ROOM_MIN + Math.floor(roll(3) * (ROOM_MAX - ROOM_MIN + 1));
    const rooms = [];
    for (let t = 0; t < 160 && rooms.length < wanted; t += 1) {
      const x = ox + 14 + Math.floor(roll(10 + t * 3) * (SPAN - 28));
      const z = oz + 14 + Math.floor(roll(11 + t * 3) * (SPAN - 28));
      const r = 7.5 + roll(12 + t * 3) * 3;
      if (rooms.every((other) => Math.hypot(other.x - x, other.z - z) > other.r + r + 7) && solid(x, z, Math.ceil(r) + 2)) rooms.push({ id: rooms.length, x, z, r });
    }
    if (rooms.length < ROOM_MIN) return null;
    const edges = this.connectRooms(rooms, seed, solid);
    if (!edges) return null;

    // マスにする
    const cells = new Map();
    const put = (x, z, roomId) => {
      const key = keyOf(x, z);
      if (roomId === null && cells.has(key)) return;
      cells.set(key, { floor: 0, ceil: 0, slope: -1, open: false, room: roomId });
    };
    for (const { path } of edges) {
      for (let k = 0; k + 1 < path.length; k += 1) {
        const a = path[k];
        const b = path[k + 1];
        const steps = Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) * 2);
        for (let s = 0; s <= steps; s += 1) {
          const px = a.x + ((b.x - a.x) * s) / steps;
          const pz = a.z + ((b.z - a.z) * s) / steps;
          for (let x = Math.floor(px - CORRIDOR_HALF); x <= px + CORRIDOR_HALF; x += 1) {
            for (let z = Math.floor(pz - CORRIDOR_HALF); z <= pz + CORRIDOR_HALF; z += 1) {
              if (Math.hypot(x + 0.5 - px, z + 0.5 - pz) <= CORRIDOR_HALF) put(x, z, null);
            }
          }
        }
      }
    }
    for (const { id, x: cx, z: cz, r } of rooms) {
      const phase = roll(700 + id) * Math.PI * 2;
      for (let x = Math.floor(cx - r - 1); x <= cx + r + 1; x += 1) {
        for (let z = Math.floor(cz - r - 1); z <= cz + r + 1; z += 1) {
          const angle = Math.atan2(z + 0.5 - cz, x + 0.5 - cx);
          const edge = r + Math.sin(angle * 3 + phase) * 0.5 + Math.sin(angle * 5 - phase) * 0.4;
          if (Math.hypot(x + 0.5 - cx, z + 0.5 - cz) <= Math.min(11, Math.max(7, edge))) put(x, z, id);
        }
      }
    }
    // 床の高さ: いちばん低い地面から COVER だけ下
    let lowest = Infinity;
    for (const key of cells.keys()) {
      const [x, z] = fromKey(key);
      for (const [dx, dz] of [[0, 0], ...DIRS]) {
        const level = ground(x + dx, z + dz);
        if (level < 0) return null;
        lowest = Math.min(lowest, level);
      }
    }
    const floorY = lowest - COVER;
    for (const cell of cells.values()) {
      cell.floor = floorY;
      cell.ceil = floorY + (cell.room === null ? CORRIDOR_HEIGHT : ROOM_HEIGHT);
    }

    const cave = { id: `cave_${rx}_${rz}`, rx, rz, floorY, rooms, edges: edges.map(({ a, b }) => [a, b]), baseCells: cells };
    cave.entrances = this.findEntrances(cave, ground);
    if (!cave.entrances.length) return null;
    this.openEntrance(cave, Math.min(this.entranceIndex.get(cave.id) ?? 0, cave.entrances.length - 1));
    return cave;
  }

  /** 開けた空間を通路でつなぐ。全部つながり、分かれ道が2か所以上できなければ null */
  connectRooms(rooms, seed, solid) {
    const list = [];
    for (const a of rooms) {
      for (const b of rooms) {
        if (b.id <= a.id) continue;
        const length = Math.hypot(b.x - a.x, b.z - a.z);
        // まっすぐにならないよう、真ん中を少し横へずらす
        const bend = (hash2(seed + 900, a.x + b.z, a.z + b.x) - 0.5) * Math.min(14, length * 0.3);
        const middle = { x: (a.x + b.x) / 2 - ((b.z - a.z) / length) * bend, z: (a.z + b.z) / 2 + ((b.x - a.x) / length) * bend };
        list.push({ a: a.id, b: b.id, length, path: [a, middle, b] });
      }
    }
    list.sort((p, q) => p.length - q.length);
    const clear = (edge, chosen) => {
      for (let k = 0; k < 2; k += 1) {
        const p = edge.path[k];
        const q = edge.path[k + 1];
        const steps = Math.ceil(edge.length / 6);
        for (let s = 0; s <= steps; s += 1) {
          const x = Math.round(p.x + ((q.x - p.x) * s) / steps);
          const z = Math.round(p.z + ((q.z - p.z) * s) / steps);
          if (!solid(x, z, 5)) return false;
          if (rooms.some((room) => room.id !== edge.a && room.id !== edge.b && Math.hypot(room.x - x, room.z - z) < room.r + CORRIDOR_HALF + 3)) return false;
        }
        for (const other of chosen) for (let m = 0; m < 2; m += 1) if (crosses(p, q, other.path[m], other.path[m + 1])) return false;
      }
      return true;
    };
    const group = rooms.map((room) => room.id);
    const degree = rooms.map(() => 0);
    const chosen = [];
    const add = (edge) => {
      chosen.push(edge);
      degree[edge.a] += 1;
      degree[edge.b] += 1;
    };
    for (const edge of list) {
      if (group[edge.a] === group[edge.b] || !clear(edge, chosen)) continue;
      const from = group[edge.b];
      const to = group[edge.a];
      group.forEach((value, index) => { if (value === from) group[index] = to; });
      add(edge);
    }
    if (chosen.length !== rooms.length - 1) return null;
    const forks = () => degree.filter((count) => count >= 3).length;
    // 分かれ道が足りなければ、近い空間どうしをもう少しつなぐ
    for (const edge of list) {
      if (forks() >= 2 && chosen.length >= rooms.length) break;
      if (chosen.length >= rooms.length + 2) break;
      if (!chosen.includes(edge) && edge.length < 70 && clear(edge, chosen)) add(edge);
    }
    return forks() >= 2 ? chosen : null;
  }

  /** 入口の候補（よい順）。{ room, dir（坂の上る向き）, x, z（坂を上りきった地面のマス）, y, from（部屋の中心からの距離） } */
  findEntrances(cave, ground) {
    const { world } = this;
    const { floorY, rooms, baseCells } = cave;
    const regionX = cave.rx * CAVE_REGION;
    const regionZ = cave.rz * CAVE_REGION;
    const found = [];
    for (const room of rooms) {
      for (let dir = 0; dir < 4; dir += 1) {
        const [dx, dz] = DIRS[dir];
        for (const side of [0, -4, 4]) {
          const at = (d, w) => [room.x + dx * d + dz * (side + w), room.z + dz * d + dx * (side + w)];
          const inner = Math.floor(Math.sqrt(room.r * room.r - side * side)) - 1;
          for (let d = inner + 6; d <= inner + 45; d += 1) {
            const [x, z] = at(d, 0);
            if (x < regionX + 4 || z < regionZ + 4 || x >= regionX + CAVE_REGION - 4 || z >= regionZ + CAVE_REGION - 4) break;
            const y = ground(x, z);
            if (y < 0) break;
            const drop = y - floorY;
            if (drop < 5 || drop > 14 || d - drop <= inner + 1) continue;
            if (Math.hypot(x - world.hubCenter.x, z - world.hubCenter.z) < HUB_CLEARANCE) continue;
            const entrance = { room: room.id, dir, side, x, z, y, from: d, inner };
            if (this.entranceFits(cave, entrance, at, ground)) found.push({ ...entrance, cost: d + drop });
          }
        }
      }
    }
    found.sort((a, b) => a.cost - b.cost);
    // 同じ所ばかりにならないよう、離れた候補を残す
    const list = [];
    for (const entrance of found) {
      if (list.length >= MAX_ENTRANCES) break;
      if (list.every((other) => Math.hypot(other.x - entrance.x, other.z - entrance.z) >= 8)) list.push(entrance);
    }
    // 穴の周りの坂と鉱床は、調べるのに時間がかかるので最後に見る
    return list.filter((entrance) => {
      const { open, apron } = this.entranceCells(cave, entrance, ground);
      entrance.open = open;
      const nodes = this.surfaceNodesNear(entrance.x, entrance.z);
      return [...apron].every((key) => {
        const [x, z] = fromKey(key);
        return world.slopeDirAt(x, z) < 0 && !nodes.some((node) => x >= node.x && x < node.x + 2 && z >= node.z && z < node.z + 2);
      });
    }).filter((entrance) => entrance.open > 0 && baseCells.size > 0);
  }

  /** 入口の近くの、地上の鉱床 */
  surfaceNodesNear(x, z) {
    const { world } = this;
    const nodes = [...world.fixedNodes];
    for (const dx of [-16, 16]) for (const dz of [-16, 16]) nodes.push(...world.nodesOfChunk(Math.floor((x + dx) / 64), Math.floor((z + dz) / 64)));
    return nodes;
  }

  /** 坂の部分に天井を張れる・穴の縁が平らか・ほかの通路とぶつからないか */
  entranceFits(cave, entrance, at, ground) {
    const { baseCells, floorY } = cave;
    const { y, from, inner } = entrance;
    const drop = y - floorY;
    let covered = false;
    // 坂の上の、立つ所
    for (let d = from; d <= from + 2; d += 1) for (let w = -2; w <= 2; w += 1) if (ground(...at(d, w)) !== y) return false;
    for (let d = from - 1; d > inner; d -= 1) {
      const step = from - 1 - d;
      const high = Math.max(floorY, y - step); // この列の床の高い端
      let level = Infinity;
      for (let w = -2; w <= 2; w += 1) {
        const [x, z] = at(d, w);
        level = Math.min(level, ground(x, z));
        const base = baseCells.get(keyOf(x, z));
        if (base && base.room !== entrance.room) return false;
        if (base && step < drop) return false;
      }
      if (level < y - (covered ? 99 : 0)) return false;
      if (level >= high + RAMP_HEADROOM + 1) covered = true;
      else if (covered) return false;
      else for (let w = -2; w <= 2; w += 1) if (ground(...at(d, w)) !== y) return false; // 穴の縁は同じ高さ
    }
    return covered;
  }

  /** 入口の坂のマス。cells=坂と、部屋までの通路、apron=穴とその周り（建物・木・岩を置かない） */
  entranceCells(cave, entrance, ground = null) {
    const { x, z, y, dir, from, inner } = entrance;
    const [dx, dz] = DIRS[dir];
    const drop = y - cave.floorY;
    const cells = new Map();
    const apron = new Set();
    let open = entrance.open ?? 0;
    if (ground) {
      while (open < drop) {
        let level = Infinity;
        for (let w = -2; w <= 2; w += 1) level = Math.min(level, ground(x - dx * (open + 1) + dz * w, z - dz * (open + 1) + dx * w));
        if (level >= y - open + RAMP_HEADROOM + 1) break;
        open += 1;
      }
    }
    for (let step = -2; step < from - inner; step += 1) {
      for (let w = -ENTRANCE_HALF - 1; w <= ENTRANCE_HALF + 1; w += 1) {
        const key = keyOf(x - dx * (step + 1) + dz * w, z - dz * (step + 1) + dx * w);
        if (step <= open) apron.add(key);
        if (step < 0 || Math.abs(w) > ENTRANCE_HALF || cave.baseCells.has(key)) continue;
        const low = Math.max(cave.floorY, y - step - 1);
        const ramp = step < drop;
        cells.set(key, { floor: low, ceil: ramp ? low + 1 + RAMP_HEADROOM : low + CORRIDOR_HEIGHT, slope: ramp ? dir : -1, open: step < open, room: null });
      }
    }
    return { cells, apron, open };
  }

  /** 候補の入口を開けて、歩く距離と鉱石を決める */
  openEntrance(cave, index) {
    const entrance = cave.entrances[index];
    const { cells, apron } = this.entranceCells(cave, entrance);
    cave.entranceChoice = index;
    cave.entrance = { x: entrance.x, z: entrance.z, y: entrance.y, dir: entrance.dir, room: entrance.room };
    cave.apron = apron;
    cave.cells = new Map([...cave.baseCells, ...cells]);
    const bounds = { x0: Infinity, z0: Infinity, x1: -Infinity, z1: -Infinity };
    for (const key of cave.cells.keys()) {
      const [x, z] = fromKey(key);
      bounds.x0 = Math.min(bounds.x0, x);
      bounds.z0 = Math.min(bounds.z0, z);
      bounds.x1 = Math.max(bounds.x1, x + 1);
      bounds.z1 = Math.max(bounds.z1, z + 1);
    }
    cave.bounds = bounds;
    const [dx, dz] = DIRS[entrance.dir];
    cave.distances = this.walkDistances(cave, [keyOf(entrance.x - dx, entrance.z - dz)]);
    cave.farthest = 1;
    for (const distance of cave.distances.values()) cave.farthest = Math.max(cave.farthest, distance);
    for (const room of cave.rooms) {
      room.distance = cave.distances.get(keyOf(room.x, room.z)) ?? 0;
      room.depth = Math.min(1, room.distance / cave.farthest);
    }
    cave.nodes = this.placeNodes(cave);
    const rare = cave.nodes.filter((node) => node.rare).map((node) => keyOf(node.x, node.z));
    cave.rareDistances = rare.length ? this.walkDistances(cave, rare) : new Map();
  }

  /** 始まりのマスから、洞窟の中を歩く距離（縦横 1、斜め 1.4） */
  walkDistances(cave, starts) {
    const best = new Map(starts.map((key) => [key, 0]));
    const buckets = [starts.slice()]; // 距離×5 ごとの列（縦横 5、斜め 7）
    for (let cost = 0; cost < buckets.length; cost += 1) {
      for (const key of buckets[cost] ?? []) {
        if (best.get(key) !== cost) continue;
        const [x, z] = fromKey(key);
        for (let dx = -1; dx <= 1; dx += 1) {
          for (let dz = -1; dz <= 1; dz += 1) {
            if (!dx && !dz) continue;
            const next = keyOf(x + dx, z + dz);
            if (!cave.cells.has(next)) continue;
            if (dx && dz && (!cave.cells.has(keyOf(x + dx, z)) || !cave.cells.has(keyOf(x, z + dz)))) continue; // 角は抜けない
            const total = cost + (dx && dz ? 7 : 5);
            if (total >= (best.get(next) ?? Infinity)) continue;
            best.set(next, total);
            (buckets[total] ??= []).push(next);
          }
        }
      }
    }
    for (const [key, cost] of best) best.set(key, cost / 5);
    return best;
  }

  /** 鉱石: 全部で4〜6か所。珍しい鉱石は奥の空間に1〜2か所、ほかは山岳と同じ種類。奥ほど純度が高い */
  placeNodes(cave) {
    const { world } = this;
    const seed = world.seed + 8800;
    const roll = (n) => hash2(seed + n, cave.rx, cave.rz);
    const total = 4 + Math.floor(roll(1) * 3);
    const rareCount = 1 + Math.floor(roll(2) * 2);
    const hubDistance = Math.hypot(cave.entrance.x - world.hubCenter.x, cave.entrance.z - world.hubCenter.z);
    const allowed = (resource) => !world.resourceBands[resource] || hubDistance >= world.resourceBands[resource].min; // 仕様2.3の距離帯の内側には出さない
    const biome = world.biomes[world.mountainsIndex];
    const common = Object.entries(world.resourcesOf(biome) ?? {}).filter(([resource]) => !RARE_ORES.includes(resource) && allowed(resource));
    const rare = RARE_ORES.filter(allowed);
    const pick = (value) => {
      let left = value * common.reduce((sum, [, weight]) => sum + weight, 0);
      for (const [resource, weight] of common) {
        left -= weight;
        if (left <= 0) return resource;
      }
      return common[common.length - 1][0];
    };
    const byDepth = [...cave.rooms].sort((a, b) => b.distance - a.distance);
    const nodes = [];
    const place = (room, resource, isRare, n) => {
      for (let t = 0; t < 30; t += 1) {
        const angle = roll(n * 50 + t * 2) * Math.PI * 2;
        const reach = roll(n * 50 + t * 2 + 1) * (room.r - 3);
        const x = Math.floor(room.x + Math.cos(angle) * reach) - 1;
        const z = Math.floor(room.z + Math.sin(angle) * reach) - 1;
        if (nodes.some((node) => Math.hypot(node.x - x, node.z - z) < 5)) continue;
        let fits = true;
        for (let dx = -1; dx <= 2 && fits; dx += 1) for (let dz = -1; dz <= 2; dz += 1) if (!cave.baseCells.has(keyOf(x + dx, z + dz))) fits = false;
        if (!fits) continue;
        const purity = room.depth < 1 / 3 ? 'low' : room.depth < 2 / 3 ? 'normal' : 'high';
        nodes.push({ id: `cave_node_${x}_${z}`, resource, purity, x, z, y: cave.floorY, cave: cave.id, room: room.id, rare: isRare });
        return;
      }
    };
    for (let i = 0; i < rareCount; i += 1) place(byDepth[i], rare[Math.floor(roll(10 + i) * rare.length)], true, i + 1);
    // 残りは、珍しい鉱石の無い空間へ1つずつ
    const others = byDepth.slice(rareCount).sort((a, b) => roll(30 + a.id) - roll(30 + b.id));
    for (let i = 0; i < total - rareCount; i += 1) place(others[i % others.length], pick(roll(60 + i)), false, i + 5);
    return nodes;
  }
}
