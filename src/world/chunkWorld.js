/**
 * chunkWorld.js
 * 巨大ワールド（数km四方）の生成。2026-11-30 ユーザー要望。
 *
 * 小さいワールド（worldGenerator.js）は最初に全セルを作るが、数千×数千セルでは時間もメモリも足りない。
 * ここでは 64×64 セルのチャンクに分け、必要になったチャンクだけをシードから作る（同じシードなら同じ地形）。
 * - 地形の高さ・バイオーム・湖は、セルごとの純粋な関数（computeCell）。どのチャンクから作っても同じ値になる。
 * - 木・岩もセル座標のハッシュで決めるので、チャンクを捨てて作り直しても同じ所に同じ木が生える。
 *   ID はセル座標（tree_x_z）。切った木・削った木の残りはこのクラスが覚えておく。
 * - 鉱床はチャンクを 32×32 の区画に分け、区画ごとに最大1つ（離れ具合が保証される）。資源の「豊かさ」のノイズで
 *   多い地域と少ない地域ができる。ID はセル座標（node_x_z）。
 * - スタート地点（中央の Hub）の周りは平らな草原で、最初の鉱床・水源・原油源と木を近くに置く。
 * - 遠くのチャンクは捨てる（LRU）。捨てても再生成で同じ内容になる。
 *
 * - 斜面（2026-11-30 ユーザー要望「地形にも斜めの斜面を」）: 1段の段差の下のセルの一部を、上の段へ上る坂にする。
 *   向きは RAIL_DIRS と同じ（0=-Z, 1=-X, 2=+Z, 3=+X）。坂のセルの段（level）は低い方のまま、見た目と人・車の高さだけ坂になる。
 *   斜面の多い地域と段々の多い地域ができるよう、広いノイズで分ける。
 *
 * - 無限ワールド（2026-12-03 ユーザー指示、sizeX/sizeZ が Infinity）: 端（外周の壁）が無く、チャンクの番号に上限も下限も無い。
 *   Hub は原点（0, 0）の周りに置き、そこから東西南北どこまでも同じ式で地形が続く（負の座標も同じ式）。
 *   作るのはプレイヤーの周りのチャンクだけで、遠くのチャンクは LRU で捨てる（作り直せば同じ内容）。
 *
 * 数値はすべて仮値（仕様27「ワールド生成アルゴリズム」は未確定）。config.json の world.chunked で変えられる。
 */
import { createSeededRandom } from '../core/random.js';
import { createFbm, createRidged, createValueNoise, hash2, stretch } from '../core/noise.js';
import { grassAt } from './worldGenerator.js';
import { CellType } from './buildGrid.js';
import { slopeHeight } from './slopeShape.js';
import { CaveField } from './caves.js';
import { GIANT_HUB_SIZE, HUB_ENTRANCE } from '../systems/giantHub.js';

export const CHUNK = 64;
/** 洞窟の入口の穴のマス（statics の refId） */
export const CAVE_OPENING = 'cave';
const CHUNK_MASK = CHUNK - 1;
/** 生成5から、スタートの周りで平らにする半径（28×22の巨大Hubの対角の半分 17.8 に余裕を足した広さ） */
const GIANT_SITE_RADIUS = 22;
/** 木と木・木と岩の間を1マス空ける生成の版（2.75.0） */
const SPACED_TREES_GENERATOR = 6;
/** この版から、似たバイオームを離し（仕様 #864）、狭いバイオームを周りに合わせ（仕様 #863）、低い所から山まで段々に上がる（仕様 #865） */
const BIOME_PATCH_GENERATOR = 7;
/** この版から、傾きで1段の段差の形を分ける: ゆるい所は坂、きつい所は段のまま（仕様 #866） */
const STEEPNESS_GENERATOR = 8;
/** この版から、間欠泉の土地は荒地の中の変化として作る: 荒地の外には出ず、荒地が狭くて周りに合わさった所でも消える（2.120.0。仕様 #863） */
const DESERT_GEYSER_GENERATOR = 9;
/** この版から、日本の地形を手本にした地形を入れる: 盆地・扇状地・谷底平野・河岸段丘・平野の台地・砂丘・三角州。間欠泉は山へ移す（2.122.0。仕様 #873） */
const LANDFORM_GENERATOR = 10;
/** サブバイオームの番号（セルの sub。0 = なし） */
export const SUB_BIOME = { FAN: 1, VALLEY: 2, TERRACE: 3, DUNE: 4, TABLE: 5, DELTA: 6, GEYSER: 7 };
const NEIGHBORS = [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]];
const NODE_CELL = 32; // 鉱床の区画の大きさ

const PURITY_TABLE = [
  { purity: 'low', weight: 3 },
  { purity: 'normal', weight: 4 },
  { purity: 'high', weight: 2 },
];

function pickPurity(roll) {
  const total = PURITY_TABLE.reduce((sum, entry) => sum + entry.weight, 0);
  let left = roll * total;
  for (const entry of PURITY_TABLE) {
    left -= entry.weight;
    if (left <= 0) return entry.purity;
  }
  return 'normal';
}

function pickWeighted(roll, weights) {
  const entries = Object.entries(weights ?? {});
  const total = entries.reduce((sum, [, weight]) => sum + weight, 0);
  if (total <= 0) return null;
  let left = roll * total;
  for (const [key, weight] of entries) {
    left -= weight;
    if (left <= 0) return key;
  }
  return entries[entries.length - 1][0];
}

const smoothstep = (a, b, v) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** 斜面の向き（RAIL_DIRS と同じ: 0=-Z, 1=-X, 2=+Z, 3=+X） */
const SLOPE_DIRS = [
  [0, -1],
  [-1, 0],
  [0, 1],
  [1, 0],
];
/** 向き dir の辺の両端 (u, v)（0=-Z, 1=-X, 2=+Z, 3=+X） */
const EDGE_ENDS = [[[0, 0], [1, 0]], [[0, 0], [0, 1]], [[0, 1], [1, 1]], [[1, 0], [1, 1]]];
/** 同じ段の隣（向き dir）の坂 ncode と、この坂 code の共有する辺の高さが合うか */
function edgeMatches(code, ncode, dir) {
  const [dx, dz] = SLOPE_DIRS[dir];
  return EDGE_ENDS[dir].every(([u, v]) => Math.abs(slopeHeight(code, u, v) - slopeHeight(ncode, u - dx, v - dz)) < 1e-6);
}

/** 平地 → 中段（+2）→ 台地（+5）の高さ。t は、すその始まりが 0、台地になる所が 1（生成7から。仕様 #865） */
const stairs = (t) => 2 * smoothstep(0, 0.35, t) + 3 * smoothstep(0.6, 1, t);

const inRange = (value, range) => !range || (value >= range[0] && value <= range[1]);

/** 鉱床ID・木IDのキャッシュを持つ Map。登録されていない鉱床を get したら、そのチャンクの鉱床を作って登録する */
class LazyNodeMap extends Map {
  constructor(world) {
    super();
    this.world = world;
  }

  get(id) {
    if (!super.has(id) && typeof id === 'string') {
      const match = /^node_(-?\d+)_(-?\d+)$/.exec(id);
      if (match) this.world.nodesOfChunk(Math.floor(Number(match[1]) / CHUNK), Math.floor(Number(match[2]) / CHUNK));
    }
    return super.get(id);
  }
}

/**
 * 生成10からの地形（仕様 #873）。どれもマスの座標とノイズだけで決まるので、どのチャンクから作っても同じになる。
 * 距離は全部マス。「山の縁」は山脈のノイズが EDGE になる線。
 */
class Landforms {
  /** 山の縁になる山脈ノイズの値と、そこから山が高くなりきるまで */
  static EDGE = 0.555;
  static MOUNTAIN = [0.515, 0.72];
  /** 山すその丘の高さ（段）と、台地になるノイズの幅 */
  static HILL = 2.2;
  static PLATEAU = [0.5, 0.68];
  /** 谷底の高さ（段） */
  static FLOOR = 1.2;
  /** 川から出る扇状地が届く距離 */
  static FAN = 150;
  /** 三角州の枝分かれを探す区画の大きさ */
  static REGION = 512;

  constructor(noise, params) {
    this.noise = noise;
    this.seaScale = params.seaScale ?? 1400;
    this.seaLevel = params.seaLevel ?? 0.4;
    this.creekScale = params.riverScale ?? 520;
    this.riverScale = params.bigRiverScale ?? 1700;
    this.rangeScale = params.mountainRangeScale ?? 1100;
    /** 区画 → 三角州（小さいので捨てない） */
    this.deltas = new Map();
  }

  /** 山のまわりの台地を減らした、低い所から山までの段 */
  terrace(rangeValue, plateauValue) {
    const [from] = Landforms.MOUNTAIN;
    const [low, high] = Landforms.PLATEAU;
    return Math.max(smoothstep(from - 0.05, from + 0.01, rangeValue) * Landforms.HILL, stairs((plateauValue - low) / (high - low)));
  }

  /**
   * 山と川のまわりの形。
   * @param cell { cx, cz, warpX, warpZ, rangeValue, raised, mountains, mountainMask, plateauMask, inland, creek, river, climate }
   *   creek・river は岸からの距離の元 { distance, half, value }（value = 川の線からのノイズの差）、climate は { desert, lakes }
   * @returns {{ raised: number, mountains: number, sub: number, basin: boolean, riverside: number }}
   */
  carve(cell) {
    const n = this.noise;
    const { cx, cz, rangeValue, mountainMask, plateauMask, inland } = cell;
    let { raised, mountains } = cell;
    let sub = 0;
    const creekValue = cell.creek.value * this.creekScale;
    const riverValue = cell.river.value * this.riverScale;
    // 川岸までの距離。ノイズの平らな所で近く見積もりすぎないよう、値の差からも下限を取る
    const riverside = Math.max(0, Math.min(Math.max(cell.creek.distance, creekValue / 3.2) - cell.creek.half, Math.max(cell.river.distance, riverValue / 3.2) - cell.river.half));
    // 山から遠い平野では、山と谷の形は出ない
    if (rangeValue < 0.25 && raised < 1) return this.lowland(cell, { raised, mountains, sub, basin: false, riverside });

    const range = (x, z) => n.mountainMask((x + cell.warpX) / this.rangeScale, (z + cell.warpZ) / this.rangeScale);
    const gx = (range(cx + 4, cz) - range(cx - 4, cz)) / 8;
    const gz = (range(cx, cz + 4) - range(cx, cz - 4)) / 8;
    const steep = Math.max(4e-4, Math.hypot(gx, gz));
    /** 山の縁までの距離。正 = 山の外 */
    const outside = (Landforms.EDGE - rangeValue) / steep;

    // 盆地（甲府盆地が手本）: 山脈の芯で、川に沿って広く低くする。縁には扇状地が並ぶ
    const width = 200 * smoothstep(0.66, 0.73, rangeValue) * (0.75 + 0.5 * n.clump(cx / 160 + 31, cz / 160 + 11));
    const inBasin = width > 60 ? width - Math.min(creekValue, riverValue) / 0.9 : -Infinity;
    if (inBasin > -26) {
      const low = smoothstep(-26, 0, inBasin);
      const lobe = smoothstep(0.3, 0.65, n.clump(cx / 110 + 55, cz / 110 - 21));
      const apron = inBasin > 0 ? Math.max(0, 1 - inBasin / (30 + 60 * lobe)) * 3.4 * lobe : 0;
      raised = raised * (1 - low) + (Landforms.FLOOR + apron) * low;
      mountains *= 1 - low;
      if (inBasin > 0) return { raised, mountains: 0, sub: apron > 0.5 ? SUB_BIOME.FAN : 0, basin: true, riverside };
    }

    // 坂の上の方に本当に山がある所だけ、扇状地にする
    const up = (Math.max(0, outside) + 50) / steep;
    const foothill = outside < Landforms.FAN && range(cx + gx * up, cz + gz * up) > Landforms.EDGE + 0.025;

    // 谷底平野と河岸段丘: 川の両側を平らに削り、その外を2段ずつ上げる。川が山を出た所は扇状地になる
    const floor = 14 * (0.6 + 0.8 * n.clump(cx / 90 + 7, cz / 90 - 3))
      + (foothill ? 1 : 0.25) * Math.min(90, Math.max(0, outside) * 0.6) * (1 - smoothstep(Landforms.FAN, Landforms.FAN + 120, outside));
    const past = riverside - floor;
    const fan = foothill && outside > 0 && past < 0 ? Math.max(0, 1 - Math.hypot(outside, riverside) / Landforms.FAN) * 2.95 : 0;
    const bottom = outside <= 0 ? Landforms.FLOOR : fan;
    const bench = 14 * smoothstep(0.3, 0.6, n.clump(cx / 70 - 20, cz / 70 + 9));
    const cap = past < 0 ? bottom : past < bench ? bottom + 2 : past < bench * 2 ? bottom + 4 : bottom + (bench > 2 ? 4 : 0) + (past - bench * 2) * 0.7;
    const before = raised;
    if (fan > 0) {
      raised = fan;
      mountains = 0;
      sub = SUB_BIOME.FAN;
    } else if (before > cap) {
      raised = cap;
      if (past < 0) {
        mountains = 0;
        if (before > 3.5) sub = SUB_BIOME.VALLEY;
      } else if (past < bench * 2 && before > cap + 1 && before > 3.5) {
        mountains = Math.min(mountains, 3);
        sub = SUB_BIOME.TERRACE;
      }
    }

    if (inland > 0.3 && inBasin < -26) {
      // 間欠泉: 山の中の川沿いと、山すその平らな所（荒地には出さない）
      if (n.desertGeyser(cx / 150 + 7, cz / 150 - 19) > 0.6) {
        const valley = outside <= 0 && riverside < 50 && mountainMask > 0.1;
        if (valley || (foothill && !cell.climate.desert && outside > 0 && outside < 110 && plateauMask < 0.6)) {
          return { raised: valley ? Landforms.FLOOR : Math.min(raised, 1.6), mountains: 0, sub: SUB_BIOME.GEYSER, basin: false, riverside };
        }
      }
      // 山すそに並ぶ扇状地（広島が手本）
      const lobe = smoothstep(0.45, 0.62, n.clump(cx / 60 - 71, cz / 60 + 33));
      const reach = 20 + 90 * lobe;
      if (!sub && foothill && lobe > 0.15 && outside > 0 && outside < reach && plateauMask < 0.6) {
        raised = Math.max(Math.min(raised, 0.6), (1 - outside / reach) * 4.2 * lobe + 0.3);
        sub = SUB_BIOME.FAN;
      }
    }
    return this.lowland(cell, { raised, mountains, sub, basin: false, riverside });
  }

  /** 平野の台地（武蔵野台地が手本）: 2段か4段の平らな台地を、小さい谷が切り分ける。荒地と湿地には作らない */
  lowland(cell, form) {
    if (form.sub || form.raised >= 2.2 || cell.inland <= 0.35 || cell.climate.desert || cell.climate.lakes) return form;
    const n = this.noise;
    const { cx, cz } = cell;
    const value = n.continent(cx / 420 + 13, cz / 420 - 37);
    if (value < 0.47) return form;
    const gully = Math.abs(n.hills(cx / 210 + 5, cz / 210 + 77) - 0.5) * 210 / 1.6;
    const height = (smoothstep(0.47, 0.478, value) + smoothstep(0.52, 0.528, value)) * 2 * smoothstep(4, 16, gully) * smoothstep(12, 26, form.riverside);
    if (height <= 0.9) return form;
    return { ...form, raised: Math.max(form.raised, height + 0.1), sub: SUB_BIOME.TABLE };
  }

  /** 砂丘の高さ（段）。0 なら砂丘ではない */
  dune(cx, cz, shore) {
    const n = this.noise;
    const from = shore ? 0.5 : 0.56;
    const zone = n.desertGeyser(cx / 260 + 90, cz / 260 - 40);
    if (zone <= from) return 0;
    const wave = (cx * 0.8 + cz * 0.6 + (n.warp(cx / 120, cz / 120) - 0.5) * 90) / 26;
    const phase = wave - Math.floor(wave);
    // 風上はゆるく、風下は急
    return (phase < 0.72 ? phase / 0.72 : (1 - phase) / 0.28) * (shore ? 2.4 : 3.6) * smoothstep(from, from + 0.06, zone);
  }

  /**
   * 三角州（広島の太田川が手本）: 大河が海へ出る手前で枝分かれする、扇の形の低い土地。海岸の線は変えない。
   * @returns {'land' | 'branch' | null} branch = 枝の川
   */
  deltaAt(cx, cz) {
    for (const delta of this.deltasAround(Math.floor(cx / Landforms.REGION), Math.floor(cz / Landforms.REGION))) {
      const dx = cx - delta.x;
      const dz = cz - delta.z;
      const r = Math.hypot(dx, dz);
      if (r > delta.radius) continue;
      const angle = Math.atan2(dx * delta.toSea.z - dz * delta.toSea.x, dx * delta.toSea.x + dz * delta.toSea.z);
      // 扇の中の位置（-1〜1）。まっすぐな線にならないよう、少しゆらす
      const at = angle / delta.half + (this.noise.clump(cx / 60 + 17, cz / 60 - 63) - 0.5) * 0.3 * Math.min(1, r / 120);
      if (Math.abs(at) > 1) continue;
      return delta.branches.some((branch) => Math.abs(at - branch) * delta.half * r < 3 + 1.5 * r / delta.radius) ? 'branch' : 'land';
    }
    return null;
  }

  /** 区画 (i, j) とその周り8区画の三角州。マスごとに聞かれるので、同じ区画が続く間は前の答えを使う */
  deltasAround(i, j) {
    if (this.around?.i !== i || this.around.j !== j) {
      const list = [];
      for (let b = j - 1; b <= j + 1; b += 1) for (let a = i - 1; a <= i + 1; a += 1) list.push(...this.deltasIn(a, b));
      this.around = { i, j, list };
    }
    return this.around.list;
  }

  /** 区画 (i, j) の中に河口がある三角州 */
  deltasIn(i, j) {
    const key = `${i},${j}`;
    let list = this.deltas.get(key);
    if (!list) this.deltas.set(key, (list = this.findDeltas(i * Landforms.REGION, j * Landforms.REGION)));
    return list;
  }

  findDeltas(x0, z0) {
    const n = this.noise;
    const sea = (x, z) => n.sea(x / this.seaScale, z / this.seaScale) - this.seaLevel;
    const river = (x, z) => n.bigRiver(x / this.riverScale, z / this.riverScale) - 0.5;
    const slope = (f, x, z) => [(f(x + 8, z) - f(x - 8, z)) / 16, (f(x, z + 8) - f(x, z - 8)) / 16];
    const list = [];
    const step = 32;
    const limit = (value) => Math.max(-step, Math.min(step, value));
    for (let z = z0; z < z0 + Landforms.REGION; z += step) for (let x = x0; x < x0 + Landforms.REGION; x += step) {
      const corners = [[x, z], [x + step, z], [x, z + step], [x + step, z + step]];
      const crosses = (f) => { const signs = corners.map(([a, b]) => f(a, b) > 0); return signs.some((sign) => sign !== signs[0]); };
      if (!crosses(sea) || !crosses(river)) continue;
      // 海岸と大河が交わる点（河口）へ寄せる
      let mx = x + step / 2;
      let mz = z + step / 2;
      for (let k = 0; k < 4; k += 1) {
        const a = slope(sea, mx, mz);
        const b = slope(river, mx, mz);
        const det = a[0] * b[1] - a[1] * b[0];
        if (Math.abs(det) < 1e-9) break;
        const u = sea(mx, mz);
        const v = river(mx, mz);
        mx -= limit((u * b[1] - v * a[1]) / det);
        mz -= limit((v * a[0] - u * b[0]) / det);
      }
      if (Math.abs(mx - x - step / 2) > 40 || Math.abs(mz - z - step / 2) > 40) continue;
      const a = slope(sea, mx, mz);
      const length = Math.hypot(a[0], a[1]);
      const toSea = { x: -a[0] / length, z: -a[1] / length };
      // 沖に海が広がっている所だけ（細い海峡や池には作らない）
      const open = (ahead, side) => sea(mx + toSea.x * ahead - toSea.z * side, mz + toSea.z * ahead + toSea.x * side) < 0;
      if (![[120, 0], [260, 0], [340, 0], [200, 130], [200, -130]].every(([ahead, side]) => open(ahead, side))) continue;
      // 川を陸側へさかのぼった所が、枝分かれの始まり
      let px = mx;
      let pz = mz;
      let last = { x: -toSea.x, z: -toSea.z };
      let land = true;
      for (let k = 0; k < 18 && land; k += 1) {
        const [bx, bz] = slope(river, px, pz);
        const size = Math.hypot(bx, bz);
        const way = (-bz * last.x + bx * last.z) < 0 ? -1 : 1;
        last = { x: (-bz / size) * way, z: (bx / size) * way };
        px += last.x * 10;
        pz += last.z * 10;
        const [cx, cz] = slope(river, px, pz);
        const back = river(px, pz) / (cx * cx + cz * cz);
        px -= limit(back * cx);
        pz -= limit(back * cz);
        land = sea(px, pz) > 0;
      }
      const inland = (mx - px) * toSea.x + (mz - pz) * toSea.z;
      if (!land || inland < 110 || sea(px - toSea.x * 60, pz - toSea.z * 60) < 0) continue;
      if (list.some((other) => Math.hypot(other.x - px, other.z - pz) < 260)) continue;
      const half = 0.62 + 0.28 * n.clump(px / 70 + 3, pz / 70 - 8);
      // 枝の川は1〜2本（ユーザー「三角州小さい川は減らそう」）。本流と扇の縁のまん中を通す
      const main = Math.atan2((mx - px) * toSea.z - (mz - pz) * toSea.x, inland) / half;
      const branches = [(main - 1) / 2, (main + 1) / 2].filter((branch) => Math.abs(branch - main) > 0.3);
      list.push({ x: px, z: pz, toSea, radius: inland * 1.7, half, branches });
    }
    return list;
  }
}

/**
 * バイオーム1か所の最低の広さ（生成7から。仕様 #863）。
 * 上下左右につながった同じバイオームが minCells マスに足りなければ、周りでいちばん多く接しているバイオームに変える。
 * - 変えるのはバイオームの番号だけ。段と水は変わらない
 * - fixed（海・海辺・間欠泉）は狭くてもそのまま。海の番号に変えることもない
 * - 生成9からの間欠泉は、荒地として広さを数え、荒地のまま残った所だけ computeCell で間欠泉にする
 * - どのマスから聞いても同じ答えになる（広さは、つながりを最後まで数えるか、minCells に届くまで数えて決める）
 */
class BiomePatches {
  /** 飛び飛びに見る間隔。広い所を少ないマスで「足りている」と確かめるため */
  static STEP = 8;

  constructor(world, { minCells, fixed, water }) {
    Object.assign(this, { world, minCells, fixed, water });
    this.out = { level: 0, biome: 0, lake: 0, height: 0 };
    this.clear();
  }

  clear() {
    /** 64×64 ごとの { raw: 元の番号＋1, kept: 1=広さが足りている }（0 はまだ調べていない） */
    this.tiles = new Map();
    /** マス → 狭い所 { biome, cells, contacts, around } */
    this.small = new Map();
  }

  tile(x, z) {
    const key = this.world.chunkKey(Math.floor(x / CHUNK), Math.floor(z / CHUNK));
    let tile = this.tiles.get(key);
    if (!tile) this.tiles.set(key, (tile = { raw: new Uint8Array(CHUNK * CHUNK), kept: new Uint8Array(CHUNK * CHUNK) }));
    return tile;
  }

  /** 元のバイオームの番号。ワールドの外は -1 */
  raw(x, z) {
    if (!this.world.inside(x, z)) return -1;
    const { raw } = this.tile(x, z);
    const index = (z & CHUNK_MASK) * CHUNK + (x & CHUNK_MASK);
    if (!raw[index]) raw[index] = this.world.terrainCell(x, z, this.out).biome + 1;
    return raw[index] - 1;
  }

  isKept(x, z) {
    return this.tile(x, z).kept[(z & CHUNK_MASK) * CHUNK + (x & CHUNK_MASK)] === 1;
  }

  keep(cells) {
    for (const [x, z] of cells) this.tile(x, z).kept[(z & CHUNK_MASK) * CHUNK + (x & CHUNK_MASK)] = 1;
    return true;
  }

  /** (x, z) から (tx, tz) まで、横→縦にまっすぐ進む間ずっと同じバイオームか */
  linked(x, z, tx, tz, biome) {
    while (x !== tx) if (this.raw((x += Math.sign(tx - x)), z) !== biome) return false;
    while (z !== tz) if (this.raw(x, (z += Math.sign(tz - z))) !== biome) return false;
    return true;
  }

  /** つながりを STEP マスおきにたどる。広さが足りていると分かれば true（分からなければ false） */
  wideFrom(x, z, biome) {
    const step = BiomePatches.STEP;
    const seen = new Set([this.world.chunkKey(x, z)]);
    const list = [[x, z]];
    for (const [cx, cz] of list) {
      // たどった点と、点の間のマスだけで minCells に届いた
      if (this.isKept(cx, cz) || list.length * step - step + 1 >= this.minCells) return this.keep(list);
      for (const [dx, dz] of SLOPE_DIRS) {
        const nx = cx + dx * step;
        const nz = cz + dz * step;
        const key = this.world.chunkKey(nx, nz);
        if (seen.has(key) || this.raw(nx, nz) !== biome || !this.linked(cx, cz, nx, nz, biome)) continue;
        seen.add(key);
        list.push([nx, nz]);
      }
    }
    return false;
  }

  /** 広さが足りているか。足りなければ small に入れる */
  isWide(x, z) {
    const biome = this.raw(x, z);
    if (this.fixed.has(biome) || this.isKept(x, z)) return true;
    const { chunkKey } = this.world;
    if (this.small.has(chunkKey(x, z))) return false;
    const step = BiomePatches.STEP;
    const gx = Math.round(x / step) * step;
    const gz = Math.round(z / step) * step;
    if (this.linked(x, z, gx, gz, biome) && this.wideFrom(gx, gz, biome)) return this.keep([[x, z]]);
    // 1マスずつ数える
    const seen = new Set([chunkKey(x, z)]);
    const cells = [[x, z]];
    for (const [cx, cz] of cells) {
      if (this.isKept(cx, cz) || cells.length >= this.minCells) return this.keep(cells);
      for (const [dx, dz] of SLOPE_DIRS) {
        const key = chunkKey(cx + dx, cz + dz);
        if (seen.has(key) || this.raw(cx + dx, cz + dz) !== biome) continue;
        seen.add(key);
        cells.push([cx + dx, cz + dz]);
      }
    }
    const patch = { biome, cells, contacts: null, around: null, result: null };
    for (const key of seen) this.small.set(key, patch);
    return false;
  }

  /** 狭い所の周り: contacts = 足りている所の番号 → 接している長さ、around = 隣の狭い所 → 接している長さ */
  look(patch) {
    if (patch.contacts) return patch;
    patch.contacts = new Map();
    patch.around = new Map();
    const add = (map, key) => map.set(key, (map.get(key) ?? 0) + 1);
    for (const [x, z] of patch.cells) {
      for (const [dx, dz] of SLOPE_DIRS) {
        const biome = this.raw(x + dx, z + dz);
        if (biome < 0 || biome === patch.biome || this.water.has(biome)) continue;
        if (this.isWide(x + dx, z + dz)) add(patch.contacts, biome);
        else add(patch.around, this.small.get(this.world.chunkKey(x + dx, z + dz)));
      }
    }
    return patch;
  }

  /** 足りている所まで、狭い所をいくつ渡るか（0 = 直に接している）。無ければ Infinity（海に囲まれた小島など） */
  depth(patch) {
    const seen = new Set([patch]);
    let ring = [patch];
    for (let depth = 0; ring.length; depth += 1) {
      if (ring.some((entry) => this.look(entry).contacts.size)) return depth;
      const next = [];
      for (const entry of ring) for (const other of entry.around.keys()) if (!seen.has(other)) next.push(other), seen.add(other);
      ring = next;
    }
    return Infinity;
  }

  resolve(patch) {
    if (patch.result !== null) return patch.result;
    const depth = this.depth(patch);
    let { contacts } = patch;
    if (depth > 0 && depth < Infinity) {
      contacts = new Map();
      for (const [other, length] of patch.around) {
        if (this.depth(other) !== depth - 1) continue;
        const biome = this.resolve(other);
        contacts.set(biome, (contacts.get(biome) ?? 0) + length);
      }
    }
    // 同じ長さなら番号の小さい方
    const [best] = [...contacts].sort((a, b) => b[1] - a[1] || a[0] - b[0]);
    patch.result = best ? best[0] : patch.biome;
    return patch.result;
  }

  /** マスのバイオームの番号 */
  biomeAt(x, z, raw) {
    if (this.fixed.has(raw)) return raw;
    if (this.tiles.size > 4096) this.clear(); // 無限ワールドで増え続けないように。式だけで決まるので、また調べればよい
    this.tile(x, z).raw[(z & CHUNK_MASK) * CHUNK + (x & CHUNK_MASK)] = raw + 1;
    return this.isWide(x, z) ? raw : this.resolve(this.small.get(this.world.chunkKey(x, z)));
  }
}

export class ChunkedWorld {
  /**
   * @param {object} worldConfig config.json の world（sizeX/sizeZ/seed）
   * @param {Array} biomes biomes.json の biomes
   * @param {{width:number, depth:number}} hubSize
   */
  constructor(worldConfig, biomes, hubSize) {
    this.config = worldConfig;
    this.params = worldConfig.chunked ?? {};
    this.seed = worldConfig.seed >>> 0;
    this.sizeX = worldConfig.sizeX;
    this.sizeZ = worldConfig.sizeZ;
    this.biomes = biomes;
    /** 無限ワールド（端なし・負の座標あり） */
    this.endless = !Number.isFinite(this.sizeX) || !Number.isFinite(this.sizeZ);
    // 無限ワールドには外周の壁が無い（-Infinity にしておくと、外周・ワールド外の判定がどこでも「中」になる）
    this.borderWidth = this.endless ? -Infinity : 2;
    this.chunksX = Math.ceil(this.sizeX / CHUNK);
    this.chunksZ = Math.ceil(this.sizeZ / CHUNK);

    // Hub はワールドの中央（無限ワールドは原点。遠いほど表示の精度が落ちるので、始まりは原点の近くにする）。
    // 生成6からは、地形が決まったあとで下の findStart が選んだ所に変わる
    this.hubSize = hubSize;
    this.center = { x: this.endless ? 0 : this.sizeX / 2, z: this.endless ? 0 : this.sizeZ / 2 };
    this.setHub(Math.floor(this.center.x - hubSize.width / 2), Math.floor(this.center.z - hubSize.depth / 2));
    this.clearRadius = Math.max(hubSize.width, hubSize.depth) / 2 + (worldConfig.startClearRadius ?? 7);
    /** スタート地点の周りの平らな範囲（ここから外へ向かって起伏が出てくる） */
    this.flatRadius = this.params.startFlatRadius ?? 40;
    /** スタートの周りで必ず平らにする広さ。生成5からは、巨大Hub（28×22）が入る広さ */
    this.siteRadius = (worldConfig.generator ?? 1) >= 5 ? GIANT_SITE_RADIUS : this.clearRadius + 2;

    const s = this.seed;
    this.noise = {
      temperature: createFbm(s + 101, 3),
      moisture: createFbm(s + 202, 3),
      detail: createValueNoise(s + 250),
      continent: createFbm(s + 303, 4),
      hills: createFbm(s + 333, 3),
      mountainMask: createFbm(s + 363, 3),
      ridge: createRidged(s + 393, 3),
      lake: createFbm(s + 404, 2),
      clump: createValueNoise(s + 505),
      richness: createFbm(s + 606, 2),
      slope: createFbm(s + 707, 2),
      // 0.7.0 の生成（2026-12-05）: 海・大きい川
      sea: createFbm(s + 808, 3),
      river: createFbm(s + 909, 3),
      riverWidth: createValueNoise(s + 919),
      // 1.0.0 の生成（生成3、2026-12-08 仕様2）: 大河・台地・間欠泉・山脈のゆがみ・なだらかな起伏
      bigRiver: createFbm(s + 1010, 3),
      plateau: createFbm(s + 1111, 3),
      geyser: createFbm(s + 1212, 2),
      desertGeyser: createFbm(s + 1515, 2),
      warp: createFbm(s + 1313, 2),
      rolling: createFbm(s + 1414, 3),
    };
    /** 生成の版。1 = 0.6 までの生成（古いセーブはこのまま）、2 = 平らで開けた地形・海辺・大きい川（2026-12-05） */
    this.generator = worldConfig.generator ?? 1;
    // 旧 sea は 1.0.0 で浅瀬・沖に分けた。生成2までの海は浅瀬として扱う
    this.seaIndex = biomes.findIndex((biome) => biome.id === 'sea_shallow' || biome.id === 'sea');
    this.seaOpenIndex = biomes.findIndex((biome) => biome.id === 'sea_open');
    this.plateauIndex = biomes.findIndex((biome) => biome.id === 'plateau');
    this.geyserIndex = biomes.findIndex((biome) => biome.id === 'geyser');
    this.basinIndex = biomes.findIndex((biome) => biome.id === 'basin');
    this.desertIndex = biomes.findIndex((biome) => biome.id === 'desert');
    this.seasideIndex = biomes.findIndex((biome) => biome.id === 'seaside');
    this.plainsIndex = Math.max(0, biomes.findIndex((biome) => biome.id === 'plains'));
    this.mountainsIndex = biomes.findIndex((biome) => biome.id === 'mountains');
    this.maxLevel = this.params.maxLevel ?? 40;
    /** バイオームごとの気温・湿度の範囲。生成7からは matchFrom7（似たバイオームを離す。仕様 #864） */
    this.matches = biomes.map((biome) => (this.generator >= BIOME_PATCH_GENERATOR && biome.matchFrom7) || biome.match);
    const water = new Set([this.seaIndex, this.seaOpenIndex]);
    this.patches = this.generator >= BIOME_PATCH_GENERATOR
      ? new BiomePatches(this, { minCells: worldConfig.minBiomeCells ?? 4096, water, fixed: new Set([...water, this.seasideIndex, this.geyserIndex]) }) : null;

    /** チャンクキー → チャンク（地形・障害物）。古いものから捨てる */
    this.chunks = new Map();
    this.maxChunks = this.params.maxCachedChunks ?? 400;
    this.useCounter = 0;
    /** チャンクキー → そのチャンクの鉱床（小さいので捨てない） */
    this.chunkNodes = new Map();
    /** 鉱床ID → 鉱床（作ったものだけ。Factory.resourceNodes として使う） */
    this.resourceNodes = new LazyNodeMap(this);
    /** 切り倒した木のID（main の cutTrees と同じ Set を使う） */
    this.cutTrees = new Set();
    /** 削った木の残り（捨てたチャンクの分も覚えておく） */
    this.treeWood = new Map();
    /** チャンクを作った／捨てたときに呼ぶ（木の登録など） */
    this.onChunkLoaded = null;
    this.onChunkUnloaded = null;
    this.scratch = { level: 0, biome: 0, lake: 0, height: 0 };
    this.landforms = this.generator >= LANDFORM_GENERATOR ? new Landforms(this.noise, this.params) : null;

    /** 進行に要る遠くの資源の距離帯（生成3。仕様2.3「スポーンから一定の距離帯に最低1つ、内側には出ない」） */
    this.resourceBands = this.generator >= 3 ? this.computeBands(worldConfig.resourceBands ?? {}, this.generator >= 6 ? worldConfig.resourceBandScale ?? 1 : 1) : {};
    this.fixedNodes = [];
    if (this.generator >= 6) {
      const start = this.findStart();
      this.setHub(start.x + Math.floor((GIANT_HUB_SIZE.width - hubSize.width) / 2), start.z + Math.floor((GIANT_HUB_SIZE.depth - hubSize.depth) / 2));
    }
    this.placeFixedNodes();
    /** 後から足した資源の鉱床（2.43.0 のニッケル鉱石） */
    this.extraNodes = this.planExtraNodes();
    /** 山岳の洞窟（2.57.0） */
    this.caves = new CaveField(this);
  }

  /** Hub（脱出ポッド）の予定地を決める。(x, z) は小さい Hub の左下のマス */
  setHub(x, z) {
    this.hub = { x, z };
    this.hubCenter = { x: x + this.hubSize.width / 2, z: z + this.hubSize.depth / 2 };
    this.spawn = { x: this.hubCenter.x, z: z - 3 };
  }

  /** 始まりの場所から、有限のワールドのいちばん遠い所までの距離（生成6からは始まりが中央とは限らない） */
  get farthestReach() {
    const half = Math.hypot(this.sizeX, this.sizeZ) / 2;
    return this.generator >= 6 ? half + Math.hypot(this.hubCenter.x - this.center.x, this.hubCenter.z - this.center.z) : half;
  }

  /**
   * 降りる場所を探す（生成6から。仕様 #849）。地形と鉱床は降りる場所に関係なく決まっているので、その中から選ぶだけ。
   * - 選んだバイオームの中で、巨大Hubの敷地と出入口の前が同じ段・水と坂と鉱床が無い所
   * - 最初の鉱石4種と水源が、全部 startNodeDistance マス以内に歩いて行ける所。中央に近い方から探す
   * - 全部そろう所が無ければ、鉱石がいちばん近い所。バイオームに建てられる所が無ければ草原、それも無ければどこか
   * 結果はセーブに入れず毎回探し直すので、探し方を変えるときは生成の版を上げること（前のワールドの遠い資源が動く）
   * @returns {{x: number, z: number}} 敷地の左下のマス
   */
  findStart() {
    const { width, depth } = GIANT_HUB_SIZE;
    const near = this.config.startNodeDistance ?? 80;
    const far = near + 112; // 鉱床を調べる広さ
    const ores = this.config.starterNodes ?? [];
    const waters = (this.config.guaranteedNodes ?? []).filter((item) => !this.resourceBands[item]);

    // 同じマスを何度も見るので覚えておく: 段、浅い水は -1、深い水は -2
    const cells = new Map();
    const out = { level: 0, biome: 0, lake: 0, height: 0 };
    const cell = (x, z) => {
      const key = this.chunkKey(x, z);
      let value = cells.get(key);
      if (value === undefined) {
        this.terrainCell(x, z, out);
        value = out.lake ? (out.deep ? -2 : -1) : out.level;
        cells.set(key, value);
      }
      return value;
    };
    const levelOf = (x, z) => Math.max(0, cell(x, z));
    const slopes = this.slopeResolver(levelOf, (x, z) => (cell(x, z) < 0 ? 1 : 0));

    const siteOk = (x, z, nodes) => {
      const level = levelOf(x, z);
      const flat = (cx, cz) => cell(cx, cz) >= 0 && levelOf(cx, cz) === level;
      for (const step of [4, 1]) for (let dx = 0; dx < width; dx += step) for (let dz = 0; dz < depth; dz += step) if (!flat(x + dx, z + dz)) return false;
      for (let dx = HUB_ENTRANCE.from; dx <= HUB_ENTRANCE.to; dx += 1) for (let d = 1; d <= 3; d += 1) if (!flat(x + dx, z - d) || !flat(x + dx, z + depth - 1 + d)) return false;
      if (nodes.some((node) => node.x + 2 > x && node.x < x + width && node.z + 2 > z - 3 && node.z < z + depth + 3)) return false;
      for (let dx = 0; dx < width; dx += 1) for (let dz = 0; dz < depth; dz += 1) if (slopes.final(x + dx, z + dz) >= 0) return false;
      return true;
    };
    /** 敷地の真ん中から near マス以内の、歩きと1段のジャンプと泳ぎで行けるマス */
    const reachFrom = (x, z) => {
      const seen = new Set([this.chunkKey(x, z)]);
      const list = [[x, z]];
      for (const [cx, cz] of list) {
        for (const [dx, dz] of SLOPE_DIRS) {
          const nx = cx + dx;
          const nz = cz + dz;
          const key = this.chunkKey(nx, nz);
          if (seen.has(key) || Math.hypot(nx - x, nz - z) > near + 4 || cell(nx, nz) === -2 || Math.abs(levelOf(nx, nz) - levelOf(cx, cz)) > 1) continue;
          seen.add(key);
          list.push([nx, nz]);
        }
      }
      return seen;
    };
    /** 遠さ: 0 なら全部 near 以内。鉱石を先にそろえ、その中で水源の近い所を選ぶ */
    const farness = (x, z, nodes, reach = null) => {
      const distance = (resource) => {
        let best = 1000;
        for (const node of nodes) {
          if (node.resource !== resource) continue;
          const d = Math.hypot(node.x + 1 - x, node.z + 1 - z);
          if (d < best && !(reach && d <= near && !reach.has(this.chunkKey(node.x, node.z)))) best = d;
        }
        return Math.max(0, best - near);
      };
      return Math.max(0, ...ores.map(distance)) * 1000 + Math.max(0, ...waters.map(distance));
    };

    // 中央に近い方から順に見る（大きいワールドでも、探すのは真ん中の2048四方まで。生成7からは、そこに選んだバイオームが無ければ4096四方まで）
    const step = 8;
    const reachCells = Math.min(this.generator >= BIOME_PATCH_GENERATOR ? 2048 : 1024, this.endless ? Infinity : Math.min(this.sizeX, this.sizeZ) / 2) - 32;
    const spots = [];
    for (let dx = -reachCells; dx <= reachCells; dx += step) for (let dz = -reachCells; dz <= reachCells; dz += step) spots.push({ dx, dz, d: Math.hypot(dx, dz) });
    spots.sort((a, b) => a.d - b.d);
    let found = null;
    const chosen = this.biomes.findIndex((biome) => biome.id === this.config.startBiome);
    const inner = spots.filter(({ dx, dz }) => Math.max(Math.abs(dx), Math.abs(dz)) <= Math.min(reachCells, 992));
    const passes = [[chosen, inner], [chosen, spots], [this.plainsIndex, inner], [null, inner]];
    for (const [biome, places] of passes) {
      let best = Infinity;
      for (const { dx, dz } of places) {
        const cx = Math.floor(this.center.x + dx);
        const cz = Math.floor(this.center.z + dz);
        // 狭い所を合わせる前の番号で先にふるい落とす（広さを数えるのは重いので、候補だけにする）
        if (biome !== null && this.terrainCell(cx, cz, out).biome !== biome) continue;
        // 敷地の真ん中と、四隅のうち2つ以上が、選んだバイオームの中
        const inBiome = ([ox, oz]) => cell(cx + ox, cz + oz) >= 0 && (biome === null || this.computeCell(cx + ox, cz + oz, out).biome === biome);
        if (!inBiome([0, 0]) || [[-14, -11], [13, -11], [-14, 10], [13, 10]].filter(inBiome).length < 2) continue;
        const nodes = this.nodesAround(cx, cz, far);
        if (farness(cx, cz, nodes) >= best) continue;
        const site = { x: cx - width / 2, z: cz - depth / 2 };
        if (!siteOk(site.x, site.z, nodes)) continue;
        const score = farness(cx, cz, nodes, reachFrom(cx, cz));
        if (score >= best) continue;
        best = score;
        found = site;
        if (score === 0) break;
      }
      if (found) break;
    }
    // 距離帯（降りた場所からの距離）を入れて作り直す
    this.chunkNodes.clear();
    this.resourceNodes.clear();
    return found ?? { x: Math.floor(this.center.x - width / 2), z: Math.floor(this.center.z - depth / 2) };
  }

  /* ---------------- 地形（セルごとの純粋な関数） ---------------- */

  /**
   * セル (x, z) の地形を out に書く: height（連続値）、level（段）、biome（番号）、lake（0/1）
   * 呼ぶ順番に関係なく同じ値を返す。
   */
  computeCell(x, z, out = this.scratch) {
    this.terrainCell(x, z, out);
    if (this.patches && this.inside(x, z)) out.biome = this.patches.biomeAt(x, z, out.biome);
    // 生成9は荒地に残った所だけ、生成10からは荒地以外（山岳の谷と山すそ）だけ
    if (out.geyser && Boolean(this.landforms) !== (out.biome === this.desertIndex)) out.biome = this.geyserIndex;
    return out;
  }

  /** computeCell と同じ。ただし biome は、狭い所を周りに合わせる前の番号で、生成9からの間欠泉は out.geyser に分けて入る（段と水だけ要るときは、こちらの方が軽い） */
  terrainCell(x, z, out = this.scratch) {
    if (this.generator >= 3) return this.computeCellV3(x, z, out);
    if (this.generator >= 2) return this.computeCellV2(x, z, out);
    out.deep = 0;
    const n = this.noise;
    const p = this.params;
    const cx = x + 0.5;
    const cz = z + 0.5;
    const startDistance = Math.hypot(cx - this.hubCenter.x, cz - this.hubCenter.z);
    const startFade = smoothstep(this.clearRadius + 2, this.flatRadius + this.clearRadius, startDistance);

    // バイオーム: 広い範囲で変わる気温・湿度に、境目をぎざぎざにする細かいノイズを少し混ぜる
    const biomeScale = p.biomeScale ?? 1 / 650;
    const jitter = (n.detail(cx / 37, cz / 37) - 0.5) * 0.12;
    const temperature = stretch(n.temperature(cx * biomeScale, cz * biomeScale) + jitter, 2.0);
    const moisture = stretch(n.moisture(cx * biomeScale + 40, cz * biomeScale - 70) - jitter, 2.0) * (0.4 + 0.6 * startFade);

    // 高さ（ブロック）: 大陸の起伏（台地）＋丘＋山脈（尾根）
    const continent = n.continent(cx / (p.continentScale ?? 900), cz / (p.continentScale ?? 900));
    const plateauHeight = p.plateauHeight ?? 4;
    const plateau = smoothstep(0.42, 0.52, continent) * plateauHeight + smoothstep(0.56, 0.64, continent) * plateauHeight;
    const hills = Math.max(0, (n.hills(cx / (p.hillScale ?? 70), cz / (p.hillScale ?? 70)) - 0.36) * (p.hillHeight ?? 8));
    const mountainMask = smoothstep(0.46, 0.6, n.mountainMask(cx / (p.mountainRangeScale ?? 1100), cz / (p.mountainRangeScale ?? 1100)));
    const ridge = n.ridge(cx / (p.ridgeScale ?? 300), cz / (p.ridgeScale ?? 300));
    const mountains = mountainMask * Math.pow(ridge, 1.6) * (p.mountainHeight ?? 30);
    const height = (plateau + hills + mountains) * startFade;
    const level = Math.max(0, Math.min(this.maxLevel, Math.floor(height)));

    let biome = -1;
    if (mountains > 3.5 && this.mountainsIndex >= 0) biome = this.mountainsIndex;
    else {
      for (let i = 0; i < this.biomes.length; i += 1) {
        const match = this.biomes[i].match;
        if (this.biomes[i].special) continue; // 海・海辺は 0.7.0 の生成だけ
        if ((this.biomes[i].minGenerator ?? 0) > this.generator) continue;
        if (match?.relief && match.relief[0] > 0.5) continue; // 山岳は高さで決める
        if (inRange(temperature, match?.temperature) && inRange(moisture, match?.moisture)) {
          biome = i;
          break;
        }
      }
    }
    if (biome < 0 || startDistance < this.clearRadius + 4) biome = this.plainsIndex;

    // 湖: 湿地の低い所。大きめのノイズで、まとまった水域にする
    let lake = 0;
    const lakeThreshold = this.biomes[biome].lakes;
    if (lakeThreshold && level === 0 && height < 0.7) {
      const lakeScale = p.lakeScale ?? 1 / 38;
      if (n.lake(cx * lakeScale, cz * lakeScale) > lakeThreshold - 0.08) lake = 1;
    }

    out.height = height;
    out.level = level;
    out.biome = biome;
    out.lake = lake;
    return out;
  }

  /**
   * 0.7.0 の地形（2026-12-05 ユーザー「単純なバイオームは平らで開けた地形、大きい川と海辺を足す」）
   * - 山岳以外はほぼ平ら（低い台地の段が少しあるだけ）。山は山脈のノイズの所だけ
   * - 海: 大きなノイズの低い所。海岸線に沿って砂の海辺（原油・石英が出る）
   * - 大きい川: 幅 8〜20 マス。ノイズの等高線（値 0.5）に沿って流れ、岸は低くならす。泳いで渡れる
   */
  computeCellV2(x, z, out) {
    const n = this.noise;
    const p = this.params;
    const cx = x + 0.5;
    const cz = z + 0.5;
    const startDistance = Math.hypot(cx - this.hubCenter.x, cz - this.hubCenter.z);
    const startFade = smoothstep(this.clearRadius + 2, this.flatRadius + this.clearRadius, startDistance);
    const nearStart = 1 - smoothstep(this.clearRadius + 30, this.clearRadius + 90, startDistance); // スタートの近くには海・川を出さない

    const biomeScale = p.biomeScale ?? 1 / 650;
    const jitter = (n.detail(cx / 37, cz / 37) - 0.5) * 0.12;
    const temperature = stretch(n.temperature(cx * biomeScale, cz * biomeScale) + jitter, 2.0);
    const moisture = stretch(n.moisture(cx * biomeScale + 40, cz * biomeScale - 70) - jitter, 2.0) * (0.4 + 0.6 * startFade);

    // 海と海辺
    const seaScale = p.seaScale ?? 1400;
    const seaValue = n.sea(cx / seaScale, cz / seaScale) + nearStart * 0.3;
    const seaLevel = p.seaLevel ?? 0.4;
    const shore = p.shoreWidth ?? 0.035;
    const isSea = seaValue < seaLevel;
    const isShore = !isSea && seaValue < seaLevel + shore;
    const coast = smoothstep(seaLevel + shore, seaLevel + shore * 3, seaValue); // 海に近いほど低くならす

    // 大きい川: 値 0.5 の等高線からの距離（勾配で割ってマス数に直す）
    const riverScale = p.riverScale ?? 520;
    const rv = (px, pz) => n.river(px / riverScale, pz / riverScale);
    const r0 = rv(cx, cz);
    const gx = (rv(cx + 1, cz) - rv(cx - 1, cz)) / 2;
    const gz = (rv(cx, cz + 1) - rv(cx, cz - 1)) / 2;
    const gradient = Math.max(1e-5, Math.hypot(gx, gz));
    const riverDistance = Math.abs(r0 - 0.5) / gradient; // マス
    const halfWidth = (8 + 12 * n.riverWidth(cx / 300, cz / 300)) / 2;
    const isRiver = nearStart < 0.5 && riverDistance < halfWidth;
    const bank = smoothstep(halfWidth, halfWidth + 10, riverDistance);

    // 高さ: 低い台地の段（最大2段）＋山脈。川と海の近くは低くならす
    const continent = n.continent(cx / (p.continentScale ?? 900), cz / (p.continentScale ?? 900));
    const plateau = smoothstep(0.5, 0.56, continent) + smoothstep(0.62, 0.68, continent);
    const mountainMask = smoothstep(0.6, 0.7, n.mountainMask(cx / (p.mountainRangeScale ?? 1100), cz / (p.mountainRangeScale ?? 1100)));
    const ridge = n.ridge(cx / (p.ridgeScale ?? 300), cz / (p.ridgeScale ?? 300));
    const mountains = mountainMask * Math.pow(ridge, 1.6) * (p.mountainHeight ?? 30);
    const height = (plateau + mountains) * startFade * bank * coast;
    let level = Math.max(0, Math.min(this.maxLevel, Math.floor(height)));

    let biome = -1;
    if (isSea && this.seaIndex >= 0) biome = this.seaIndex;
    else if (isShore && this.seasideIndex >= 0) biome = this.seasideIndex;
    else if (mountains > 3.5 && this.mountainsIndex >= 0) biome = this.mountainsIndex;
    else {
      for (let i = 0; i < this.biomes.length; i += 1) {
        const b = this.biomes[i];
        const match = b.match;
        if (b.special || (match?.relief && match.relief[0] > 0.5)) continue;
        if ((b.minGenerator ?? 0) > this.generator) continue;
        if (inRange(temperature, match?.temperature) && inRange(moisture, match?.moisture)) {
          biome = i;
          break;
        }
      }
    }
    if (biome < 0 || startDistance < this.clearRadius + 4) biome = this.plainsIndex;

    out.deep = 0;
    let lake = 0;
    if (isSea || isRiver) {
      lake = 1;
      level = 0;
    } else {
      const lakeThreshold = this.biomes[biome].lakes;
      if (lakeThreshold && level === 0 && height < 0.7) {
        const lakeScale = p.lakeScale ?? 1 / 38;
        if (n.lake(cx * lakeScale, cz * lakeScale) > lakeThreshold - 0.08) lake = 1;
      }
    }
    out.height = height;
    out.level = level;
    out.biome = biome;
    out.lake = lake;
    return out;
  }

  /**
   * 1.0.0 の地形（生成3、2026-12-08 仕様 2.3・2.6）
   * - 海を浅瀬（泳げる）と沖（深くて泳げずダメージ）に分ける
   * - 川は細い小川（幅5〜8）。ときどき大河（幅10〜20、深くて泳げない＝進行の仕切り）
   * - 草原だけが広くならないよう、丘陵・疎林を間に挟む。どこでも小さな起伏があり、同じ高さが広く続かない
   * - 台地: 高い所にある平らな土地（崖で囲まれる）。間欠泉: 硫黄と間欠泉だけが出る土地
   * - 山脈: 形をゆがめて筋状に並べ、すそ野（低い山）から尾根へ高くなる
   * - 生成7から: 平地（0〜1段）→ 中段（2〜3段）→ 台地（4段から）→ 山岳の順に上がる（仕様 #865）
   */
  computeCellV3(x, z, out) {
    const n = this.noise;
    const p = this.params;
    const cx = x + 0.5;
    const cz = z + 0.5;
    // 生成6から: 始まりの場所を特別扱いしない（どこも同じ規則で作り、あとで降りる場所を選ぶ。仕様 #849）
    const startDistance = this.generator >= 6 ? Infinity : Math.hypot(cx - this.hubCenter.x, cz - this.hubCenter.z);
    const startFade = smoothstep(this.siteRadius, this.flatRadius + this.siteRadius, startDistance);
    const nearStart = 1 - smoothstep(this.clearRadius + 30, this.clearRadius + 90, startDistance);

    const biomeScale = p.biomeScale ?? 1 / 650;
    const jitter = (n.detail(cx / 37, cz / 37) - 0.5) * 0.12;
    const temperature = stretch(n.temperature(cx * biomeScale, cz * biomeScale) + jitter, 2.0);
    const moisture = stretch(n.moisture(cx * biomeScale + 40, cz * biomeScale - 70) - jitter, 2.0) * (0.4 + 0.6 * startFade);

    // 海: 浅瀬と沖。スタートの周り（約400マス）は陸にする（小島から始まらないように）
    const seaScale = p.seaScale ?? 1400;
    const landBoost = 1 - smoothstep(this.clearRadius + 120, this.clearRadius + 420, startDistance);
    const seaValue = n.sea(cx / seaScale, cz / seaScale) + nearStart * 0.3 + landBoost * 0.18;
    const seaLevel = p.seaLevel ?? 0.4;
    const shore = p.shoreWidth ?? 0.035;
    const isSea = seaValue < seaLevel;
    const isOpenSea = seaValue < seaLevel - (p.shallowWidth ?? 0.04);
    const delta = this.landforms && !isSea && seaValue < seaLevel + 0.2 ? this.landforms.deltaAt(cx, cz) : null;
    const isShore = !isSea && (delta !== null || seaValue < seaLevel + shore);
    const coast = smoothstep(seaLevel + shore, seaLevel + shore * 3, seaValue);

    // 等高線（値 0.5）からの距離（マス）
    const contour = (noise, scale) => {
      const v = (px, pz) => noise(px / scale, pz / scale);
      const gx = (v(cx + 1, cz) - v(cx - 1, cz)) / 2;
      const gz = (v(cx, cz + 1) - v(cx, cz - 1)) / 2;
      const value = Math.abs(v(cx, cz) - 0.5);
      return { value, distance: value / Math.max(1e-5, Math.hypot(gx, gz)) };
    };
    // 小川（幅5〜8）
    const { value: creekValue, distance: creekDistance } = contour(n.river, p.riverScale ?? 520);
    const creekHalf = (5 + 3 * n.riverWidth(cx / 300, cz / 300)) / 2;
    const isCreek = nearStart < 0.5 && creekDistance < creekHalf && !delta;
    // 大河（幅10〜20、深い）
    const { value: bigValue, distance: bigDistance } = contour(n.bigRiver, p.bigRiverScale ?? 1700);
    const bigHalf = (10 + 10 * n.riverWidth(cx / 500 + 31, cz / 500 - 17)) / 2;
    const isBigRiver = nearStart < 0.2 && bigDistance < bigHalf;
    const bank = Math.min(smoothstep(creekHalf, creekHalf + 8, creekDistance), smoothstep(bigHalf, bigHalf + 14, bigDistance));

    // 気温・湿度で決まるバイオーム（仮。山・台地・間欠泉・海が上書きする）
    let climate = -1;
    for (let i = 0; i < this.biomes.length; i += 1) {
      const b = this.biomes[i];
      const match = this.matches[i];
      if (b.special || (match?.relief && match.relief[0] > 0.5)) continue;
      if (inRange(temperature, match?.temperature) && inRange(moisture, match?.moisture)) {
        climate = i;
        break;
      }
    }
    if (climate < 0) climate = this.plainsIndex;

    // 高さ: 小さな起伏（どこでも）＋台地＋山脈
    const rollingAmp = this.biomes[climate].rolling ?? 1;
    const rolling = Math.max(0, n.rolling(cx / (p.rollingScale ?? 90), cz / (p.rollingScale ?? 90)) - 0.4) * 3.6 * rollingAmp;
    const plateauMask = n.plateau(cx / (p.plateauScale ?? 700), cz / (p.plateauScale ?? 700));
    const plateauT = smoothstep(0.68, 0.69, plateauMask) * (1 - nearStart);
    const plateau = plateauT * (p.plateauLevel ?? 5);
    const warpX = (n.warp(cx / 420, cz / 420) - 0.5) * 260;
    const warpZ = (n.warp(cx / 420 + 50, cz / 420 - 50) - 0.5) * 260;
    const rangeScale = p.mountainRangeScale ?? 1100;
    // 生成7から: 山脈と台地のまわりに、中段と台地のすそ野を広げる。海のそばは段々にする幅が無いので、山と台地を引っ込める
    const stepped = this.generator >= BIOME_PATCH_GENERATOR;
    const inland = stepped ? smoothstep(seaLevel + shore, seaLevel + shore * 5, seaValue) : 1;
    const rangeValue = n.mountainMask((cx + warpX) / rangeScale, (cz + warpZ) / rangeScale) - (1 - inland) * 0.25;
    const mountainMask = smoothstep(...(this.landforms ? Landforms.MOUNTAIN : [0.55, 0.74]), rangeValue);
    const ridge = n.ridge((cx + warpX * 0.5) / (p.ridgeScale ?? 300), (cz + warpZ * 0.5) / (p.ridgeScale ?? 300));
    const mountains = mountainMask * (0.2 + 0.8 * Math.pow(ridge, 1.4)) * (p.mountainHeight ?? 30);
    const foot = ([from, to], value) => stairs((value - from) / (to - from));
    const terrace = this.landforms ? this.landforms.terrace(rangeValue, plateauMask - (1 - inland) * 0.26) : stepped ? Math.max(foot(p.mountainFoot ?? [0.24, 0.5], rangeValue), foot(p.plateauFoot ?? [0.4, 0.66], plateauMask - (1 - inland) * 0.26)) : plateau;
    // 間欠泉の土地（暖かい所の、まとまった範囲）
    const geyserT = n.geyser(cx / (p.geyserScale ?? 520), cz / (p.geyserScale ?? 520));
    // 生成4: 砂漠（荒地）の中にも、小さめの間欠泉の土地を点々と作る（仕様 #409・#26）
    const inDesert = this.generator >= 4 && climate === this.desertIndex
      && n.desertGeyser(cx / (p.desertGeyserScale ?? 150), cz / (p.desertGeyserScale ?? 150)) > (p.desertGeyserThreshold ?? 0.64);
    const isGeyser = !this.landforms && (this.generator < DESERT_GEYSER_GENERATOR || climate === this.desertIndex) && (inDesert || (geyserT > (p.geyserThreshold ?? 0.69) && temperature > 0.42)) && mountains < 2 && (stepped ? terrace < 2.5 : plateauT < 0.5) && nearStart < 0.2;

    let raised = stepped ? terrace + mountains : Math.max(plateau, mountains);
    let form = null;
    let dune = 0;
    out.sub = 0;
    if (delta) {
      raised = 0.2;
      out.sub = SUB_BIOME.DELTA;
    } else if (this.landforms && !isSea) {
      const desert = climate === this.desertIndex;
      form = this.landforms.carve({
        cx, cz, warpX, warpZ, rangeValue, raised, mountains, mountainMask, plateauMask, inland,
        creek: { distance: creekDistance, half: creekHalf, value: creekValue }, river: { distance: bigDistance, half: bigHalf, value: bigValue },
        climate: { desert, lakes: Boolean(this.biomes[climate].lakes) },
      });
      raised = form.raised;
      out.sub = form.sub;
      if (isShore || (desert && raised < 1.5 && !form.sub && !form.basin && form.riverside > 20)) dune = this.landforms.dune(cx, cz, isShore);
      if (dune) out.sub = SUB_BIOME.DUNE;
    }
    const height = (rolling * (isGeyser ? 0.4 : out.sub ? 0.25 : 1) + raised) * startFade * bank * coast + dune * bank;
    let level = Math.max(0, Math.min(this.maxLevel, Math.floor(height)));

    let biome = climate;
    out.geyser = false;
    if (isSea && this.seaIndex >= 0) biome = isOpenSea && this.seaOpenIndex >= 0 ? this.seaOpenIndex : this.seaIndex;
    else if (isShore && this.seasideIndex >= 0) biome = this.seasideIndex;
    else if (form?.basin && this.basinIndex >= 0) biome = this.basinIndex;
    // 削る前の高さで決める: 谷底や段丘は、山岳や台地の中の変化（サブバイオーム）なので
    else if (mountains > 3.5 && out.sub !== SUB_BIOME.FAN && this.mountainsIndex >= 0) biome = this.mountainsIndex;
    else if ((stepped ? terrace > 3.5 && out.sub !== SUB_BIOME.FAN : plateauT > 0.5) && this.plateauIndex >= 0) biome = this.plateauIndex;
    else if (isGeyser && this.geyserIndex >= 0) {
      out.main = climate;
      if (this.generator >= DESERT_GEYSER_GENERATOR) out.geyser = true;
      else biome = this.geyserIndex;
    }
    if (out.sub === SUB_BIOME.GEYSER) out.geyser = true;
    if (startDistance < this.siteRadius + 2) biome = this.plainsIndex;

    out.deep = 0;
    let lake = 0;
    if (isSea || isCreek || isBigRiver || delta === 'branch') {
      lake = 1;
      level = 0;
      if ((isSea && isOpenSea) || (isBigRiver && bigDistance < bigHalf - 1.5)) out.deep = 1;
    } else {
      const lakeThreshold = this.biomes[biome].lakes;
      const onSite = this.generator >= 5 && startDistance < this.siteRadius + 2;
      if (lakeThreshold && !onSite && level === 0 && height < 0.7) {
        const lakeScale = p.lakeScale ?? 1 / 38;
        if (n.lake(cx * lakeScale, cz * lakeScale) > lakeThreshold - 0.08) lake = 1;
      }
    }
    out.height = height;
    out.level = level;
    out.biome = biome;
    out.lake = lake;
    return out;
  }

  /**
   * 斜面のきまり（純粋）。L はセルの段、n は上下左右（RAIL_DIRS の順）の隣の段。坂でなければ -1。
   * 返り値は slopeShape.js のコード（2026-12-02 から内角も含む。斜めブロック・斜面と同じ形）
   * - ちょうど1段高い隣が1つ → その向きへ上るまっすぐな坂
   * - ちょうど1段高い隣が直角に2つ（斜めの等高線のへこんだ角）→ 内角の坂
   * - 向かい合う2つ・3つ以上が高い所（谷・くぼみ）と、2段以上の崖の下は段のまま
   * - 生成7までは、斜面の地域（ノイズ）の中だけ
   */
  slopeRule(x, z, L, lake, n) {
    if (lake || L >= this.maxLevel || this.isBorder(x, z)) return -1;
    // 斜面の地域は生成7まで（生成3は斜面を増やして段々を和らげる。仕様2.6「段々状になりやすい」）
    if (this.generator < STEEPNESS_GENERATOR) {
      const threshold = this.generator >= 3 ? (this.params.slopeThresholdV3 ?? 0.3) : (this.params.slopeThreshold ?? 0.44);
      if (threshold >= 1) return -1;
      const scale = this.params.slopeScale ?? 160;
      if (this.noise.slope((x + 0.5) / scale, (z + 0.5) / scale) < threshold) return -1;
    }
    let high = 0;
    let first = -1;
    for (let i = 0; i < 4; i += 1) {
      if (n[i] > L + 1) return -1;
      if (n[i] === L + 1) {
        high += 1;
        if (first < 0) first = i;
      }
    }
    if (high === 1) return first;
    if (high === 2) {
      // 直角の2つ（r と r+1）なら内角。r は 0〜3（3 と 0 の組は r=3）
      for (let r = 0; r < 4; r += 1) if (n[r] === L + 1 && n[(r + 1) % 4] === L + 1) return 8 + r;
    }
    return -1;
  }

  /**
   * 外角の坂のきまり（純粋。2026-12-02）。まっすぐな坂・内角が2方向から出会う出っ張った角を坂でつなぐ。
   * n は上下左右の隣の段、ns はその隣の坂の形（slopeRule の結果）。返り値は slopeShape.js のコード
   * - 隣 a・b が同じ段の坂で、共有する辺の高さがこの外角とぴったり合う（坂の横・斜めの等高線の階段の出っ張り）
   */
  cornerRule(x, z, L, lake, n, ns) {
    if (lake || L >= this.maxLevel || this.isBorder(x, z)) return -1;
    for (let r = 0; r < 4; r += 1) {
      const a = r;
      const b = (r + 1) % 4;
      const oa = (a + 2) % 4;
      const ob = (b + 2) % 4;
      if (n[a] !== L || n[b] !== L || ns[a] < 0 || ns[b] < 0 || n[oa] > L || n[ob] > L) continue;
      const code = 4 + r;
      if (edgeMatches(code, ns[a], a) && edgeMatches(code, ns[b], b)) return code;
    }
    return -1;
  }

  /** チャンクを作らずに求めた坂の形（角の坂も含む。遠い所・鉱床の場所選び用） */
  slopeDirAt(x, z) {
    if (!this.inside(x, z)) return -1;
    return this.slopeResolver().final(x, z);
  }

  /** チャンクを作らずに求めた、まっすぐな坂・内角（外角は含まない。確かめる前の候補） */
  baseSlopeDirAt(x, z) {
    if (!this.inside(x, z)) return -1;
    return this.slopeResolver().base(x, z);
  }

  /**
   * 坂の形を決める手順（2026-12-02。斜めブロック・斜面と同じ形で、地形の坂がつながるように）
   * 1. base: 周りの段だけで決まる候補（まっすぐな坂・内角）
   * 2. valid: 高い側の辺で、上の隣の面が平らに接していない候補は崖に戻す（坂の上に坂が横向きに続くとすき間ができる）
   * 3. final: valid が坂でなければ、隣の valid の辺とぴったり合う所を外角の坂にする
   * localLevel / localLake は分かる所だけ値を返す（チャンク生成中の配列）。ほかは生成の式から求めてメモする
   */
  slopeResolver(localLevel = () => null, localLake = () => null) {
    const out = { level: 0, biome: 0, lake: 0, height: 0 };
    const cells = new Map();
    const key = (x, z) => x * 67108864 + z; // 負の座標でも重ならない
    const cell = (x, z) => {
      const k = key(x, z);
      let entry = cells.get(k);
      if (entry) return entry;
      if (!this.inside(x, z)) entry = { level: 0, lake: 0, base: -1, valid: -1 };
      else {
        let level = localLevel(x, z);
        let lake = localLake(x, z);
        if (level === null || lake === null) {
          this.terrainCell(x, z, out);
          level = out.level;
          lake = out.lake;
        }
        entry = { level, lake, base: undefined, valid: undefined };
      }
      cells.set(k, entry);
      return entry;
    };
    const n = [0, 0, 0, 0];
    const ns = [-1, -1, -1, -1];
    const levelsAround = (x, z) => {
      for (let i = 0; i < 4; i += 1) n[i] = cell(x + SLOPE_DIRS[i][0], z + SLOPE_DIRS[i][1]).level;
      return n;
    };
    /** 前後8マスで steepRise 段より多く上るか（きつい所は坂にせず段のまま。仕様 #866） */
    const steep = (x, z) => [[4, 0], [0, 4]].some(([dx, dz]) => Math.abs(cell(x + dx, z + dz).level - cell(x - dx, z - dz).level) > (this.params.steepRise ?? 2));
    const base = (x, z) => {
      const c = cell(x, z);
      if (c.base === undefined) {
        c.base = this.slopeRule(x, z, c.level, c.lake, levelsAround(x, z));
        if (c.base >= 0 && this.generator >= STEEPNESS_GENERATOR && steep(x, z)) c.base = -1;
      }
      return c.base;
    };
    const valid = (x, z) => {
      const c = cell(x, z);
      if (c.valid !== undefined) return c.valid;
      let code = base(x, z);
      if (code >= 0) {
        for (let d = 0; d < 4 && code >= 0; d += 1) {
          const [dx, dz] = SLOPE_DIRS[d];
          if (cell(x + dx, z + dz).level !== c.level + 1) continue;
          // この辺が高い辺なら、上の隣の面はこの辺で高さ0（平ら・向こうへ上る坂）でなければならない
          const upper = base(x + dx, z + dz);
          if (upper >= 0 && !EDGE_ENDS[d].every(([u, v]) => slopeHeight(upper, u - dx, v - dz) < 1e-6)) code = -1;
        }
      }
      c.valid = code;
      return code;
    };
    const final = (x, z) => {
      const v = valid(x, z);
      if (v >= 0) return v;
      const c = cell(x, z);
      levelsAround(x, z);
      if (!n.some((value) => value === c.level)) return -1;
      for (let i = 0; i < 4; i += 1) ns[i] = valid(x + SLOPE_DIRS[i][0], z + SLOPE_DIRS[i][1]);
      if (ns[0] < 0 && ns[1] < 0 && ns[2] < 0 && ns[3] < 0) return -1;
      levelsAround(x, z);
      return this.cornerRule(x, z, c.level, c.lake, n, ns);
    };
    return { base, valid, final };
  }

  inside(x, z) {
    if (this.endless) return true;
    return x >= 0 && z >= 0 && x < this.sizeX && z < this.sizeZ;
  }

  isBorder(x, z) {
    const b = this.borderWidth;
    return x < b || z < b || x >= this.sizeX - b || z >= this.sizeZ - b;
  }

  /* ---------------- チャンク ---------------- */

  /** チャンク番号の組 → 1つの数（負の番号でも重ならない。|cz| < 2^25 まで） */
  chunkKey(cx, cz) {
    return cx * 67108864 + cz;
  }

  /** チャンク番号がワールドの中か（無限ワールドはどれでも中） */
  chunkInWorld(cx, cz) {
    return this.endless || (cx >= 0 && cz >= 0 && cx < this.chunksX && cz < this.chunksZ);
  }

  /** チャンク（無ければ作る）。ワールド外は null */
  chunk(cx, cz) {
    if (!this.chunkInWorld(cx, cz)) return null;
    const key = this.chunkKey(cx, cz);
    let chunk = this.chunks.get(key);
    if (!chunk) {
      chunk = this.generateChunk(cx, cz);
      this.chunks.set(key, chunk);
      if (this.chunks.size > this.maxChunks + 32) this.evict();
      this.onChunkLoaded?.(chunk);
    }
    chunk.lastUse = this.useCounter;
    this.useCounter += 1;
    return chunk;
  }

  /** マス (x, z) の地形がもう作ってあるか（調べるだけで、作らない） */
  isLoaded(x, z) {
    return this.chunks.has(this.chunkKey(Math.floor(x / CHUNK), Math.floor(z / CHUNK)));
  }

  chunkAtCell(x, z) {
    return this.chunk(Math.floor(x / CHUNK), Math.floor(z / CHUNK));
  }

  /** 使われていないチャンクを捨てる（keep のチャンクは残す） */
  evict(keep = null) {
    const list = [...this.chunks.values()].filter((chunk) => !keep?.has(this.chunkKey(chunk.cx, chunk.cz))).sort((a, b) => a.lastUse - b.lastUse);
    const remove = this.chunks.size - this.maxChunks;
    for (let i = 0; i < remove && i < list.length; i += 1) {
      const chunk = list[i];
      for (const decoration of chunk.decorations) {
        if (decoration.tree && decoration.wood !== decoration.initialWood) this.treeWood.set(decoration.id, decoration.wood);
      }
      this.chunks.delete(this.chunkKey(chunk.cx, chunk.cz));
      this.onChunkUnloaded?.(chunk);
    }
  }

  /** マスのあるチャンクを捨てる（洞窟の入口がずれて、作り直すとき） */
  dropChunksAt(cells) {
    for (const key of new Set(cells.map(({ x, z }) => this.chunkKey(Math.floor(x / CHUNK), Math.floor(z / CHUNK))))) {
      const chunk = this.chunks.get(key);
      if (!chunk) continue;
      this.chunks.delete(key);
      this.onChunkUnloaded?.(chunk);
    }
  }

  generateChunk(cx, cz) {
    const x0 = cx * CHUNK;
    const z0 = cz * CHUNK;
    const count = CHUNK * CHUNK;
    const levels = new Uint8Array(count);
    const biome = new Uint8Array(count);
    const lake = new Uint8Array(count);
    const deep = new Uint8Array(count);
    const slope = new Int8Array(count).fill(-1);
    const out = { level: 0, biome: 0, lake: 0, height: 0 };
    for (let lz = 0; lz < CHUNK; lz += 1) {
      for (let lx = 0; lx < CHUNK; lx += 1) {
        const x = x0 + lx;
        const z = z0 + lz;
        if (!this.inside(x, z)) continue;
        this.computeCell(x, z, out);
        const index = lz * CHUNK + lx;
        levels[index] = out.level;
        biome[index] = out.biome;
        lake[index] = out.lake;
        deep[index] = out.deep ? 1 : 0;
      }
    }
    // 斜面: 隣のチャンクの段は生成の式から直接求める（隣のチャンクを丸ごと作らない）
    const resolver = this.slopeResolver((x, z) => {
      const lx = x - x0;
      const lz = z - z0;
      if (lx >= 0 && lz >= 0 && lx < CHUNK && lz < CHUNK) return levels[lz * CHUNK + lx];
      return null;
    }, (x, z) => {
      const lx = x - x0;
      const lz = z - z0;
      if (lx >= 0 && lz >= 0 && lx < CHUNK && lz < CHUNK) return lake[lz * CHUNK + lx];
      return null;
    });
    for (let lz = 0; lz < CHUNK; lz += 1) {
      for (let lx = 0; lx < CHUNK; lx += 1) {
        if (!this.inside(x0 + lx, z0 + lz)) continue;
        slope[lz * CHUNK + lx] = resolver.final(x0 + lx, z0 + lz);
      }
    }
    /** ローカル番号 → { type, refId }（地面に最初からある物: 外周・湖・鉱床・木・岩） */
    const statics = new Map();
    for (let lz = 0; lz < CHUNK; lz += 1) {
      for (let lx = 0; lx < CHUNK; lx += 1) {
        const x = x0 + lx;
        const z = z0 + lz;
        if (!this.inside(x, z)) continue;
        if (this.isBorder(x, z)) statics.set(lz * CHUNK + lx, { type: CellType.OBSTACLE, refId: 'border' });
        else if (lake[lz * CHUNK + lx]) statics.set(lz * CHUNK + lx, { type: CellType.OBSTACLE, refId: 'lake' });
      }
    }
    const nodes = this.nodesOfChunk(cx, cz);
    // 鉱床は2×2。チャンクの端にある物は隣のチャンクにはみ出すので、隣の固定の鉱床も見て、このチャンクに入るマスだけ登録する
    // （区画ごとの鉱床は区画の内側にしか置かないので、はみ出すのは固定の鉱床だけ）
    for (const node of new Set([...nodes, ...this.fixedNodes])) {
      for (let dx = 0; dx < 2; dx += 1) {
        for (let dz = 0; dz < 2; dz += 1) {
          const lx = node.x + dx - x0;
          const lz = node.z + dz - z0;
          if (lx >= 0 && lz >= 0 && lx < CHUNK && lz < CHUNK) statics.set(lz * CHUNK + lx, { type: CellType.NODE, refId: node.id });
        }
      }
    }
    // 洞窟の入口の穴。建物を置けないように障害物として登録する（人は歩いて入れる。factory.walkBlocked）
    for (const cave of this.caves.cavesNear(x0 + CHUNK / 2, z0 + CHUNK / 2, CHUNK)) {
      for (const [x, z] of this.caves.openingCells(cave)) {
        if (x >= x0 && z >= z0 && x < x0 + CHUNK && z < z0 + CHUNK) statics.set((z - z0) * CHUNK + (x - x0), { type: CellType.OBSTACLE, refId: CAVE_OPENING });
      }
    }
    const chunk = { cx, cz, x0, z0, levels, biome, lake, deep, slope, statics, nodes, caveNodes: this.caves.nodesIn(x0, z0, CHUNK), decorations: [], trees: [], grasses: [], lastUse: 0 };
    this.generateDecorations(chunk);
    this.generateGrasses(chunk);
    return chunk;
  }

  /** そのマスに生える物（'tree'・'rock'・null）。マスの座標のハッシュで決める */
  decorationKind(x, z, biome) {
    const roll = hash2(this.seed + 505, x, z);
    const clump = this.noise.clump(x * 0.18, z * 0.18) * 2;
    let treeChance = (biome.trees ?? 0) * clump * (this.params.treeDensity ?? 1);
    // チュートリアル用: スタート地点の左上に木の林（生成6からは作らない。仕様 #849）
    const dx = x + 0.5 - this.hubCenter.x;
    const dz = z + 0.5 - this.hubCenter.z;
    const distance = Math.hypot(dx, dz);
    const grove = this.generator >= 5 ? { from: this.siteRadius, to: this.siteRadius + 8 } : { from: this.clearRadius + 2, to: this.clearRadius + 9 };
    if (this.generator < 6 && distance < grove.to && distance > grove.from && Math.abs(Math.atan2(dz, dx) - Math.PI * 0.75) < 0.6) treeChance = 0.3;
    if (roll < treeChance) return 'tree';
    return roll > 1 - (biome.rocks ?? 0) ? 'rock' : null;
  }

  /**
   * 木の間を1マス空ける（2.75.0、生成の版 6 から）: 斜めも含めた隣に岩があるか、先に決まった木があれば生やさない。
   * 木はハッシュの小さい順に決める。式だけで決まるので、チャンクを作る順番や、木を切ったかどうかで結果は変わらない
   * @returns {(x: number, z: number) => boolean} そのマスの木を残すか
   */
  spacedTrees() {
    const seed = this.seed + 505;
    const cell = { level: 0, biome: 0, lake: 0, height: 0 };
    const kinds = new Map();
    const kindAt = (x, z) => {
      const key = `${x},${z}`;
      if (!kinds.has(key)) kinds.set(key, this.inside(x, z) ? this.decorationKind(x, z, this.biomes[this.computeCell(x, z, cell).biome]) : null);
      return kinds.get(key);
    };
    const kept = new Map();
    const keeps = (x, z) => {
      const key = `${x},${z}`;
      if (kept.has(key)) return kept.get(key);
      const roll = hash2(seed, x, z);
      const around = NEIGHBORS.map(([dx, dz]) => [x + dx, z + dz]);
      const keep = !around.some(([nx, nz]) => kindAt(nx, nz) === 'rock')
        && !around.some(([nx, nz]) => kindAt(nx, nz) === 'tree' && hash2(seed, nx, nz) < roll && keeps(nx, nz));
      kept.set(key, keep);
      return keep;
    };
    return keeps;
  }

  /** 木と岩（1セルの障害物）。セル座標のハッシュで決める */
  generateDecorations(chunk) {
    const { x0, z0 } = chunk;
    const seed = this.seed + 505;
    const treeWood = this.config.treeWood ?? { min: 12, max: 24 };
    const nearNode = (x, z) => chunk.nodes.some((node) => x >= node.x - 1 && x <= node.x + 2 && z >= node.z - 1 && z <= node.z + 2)
      || this.fixedNodes.some((node) => x >= node.x - 1 && x <= node.x + 2 && z >= node.z - 1 && z <= node.z + 2);
    const spaced = this.generator >= SPACED_TREES_GENERATOR ? this.spacedTrees() : null;
    for (let lz = 0; lz < CHUNK; lz += 1) {
      for (let lx = 0; lx < CHUNK; lx += 1) {
        const x = x0 + lx;
        const z = z0 + lz;
        const index = lz * CHUNK + lx;
        if (!this.inside(x, z) || chunk.statics.has(index) || chunk.slope[index] >= 0) continue;
        if (this.isNearStart(x, z, 6) || nearNode(x, z) || this.caves.isEntranceArea(x, z)) continue;
        const biome = this.biomes[chunk.biome[index]];
        const kind = this.decorationKind(x, z, biome);
        if (!kind || (kind === 'tree' && spaced && !spaced(x, z))) continue;
        const id = `${kind}_${x}_${z}`;
        if (kind === 'tree' && this.cutTrees.has(id)) continue;
        const decoration = {
          id,
          kind,
          biome: biome.id,
          x,
          z,
          y: chunk.levels[index],
          scale: 0.8 + hash2(seed + 1, x, z) * 0.5,
          angle: hash2(seed + 2, x, z) * Math.PI * 2,
        };
        if (kind === 'tree') {
          decoration.initialWood = treeWood.min + Math.floor(hash2(seed + 3, x, z) * (treeWood.max - treeWood.min + 1));
          decoration.wood = this.treeWood.get(id) ?? decoration.initialWood;
          decoration.resource = 'wood';
          decoration.purity = 'normal';
          decoration.tree = true;
          chunk.trees.push(decoration);
        }
        chunk.statics.set(index, { type: CellType.OBSTACLE, refId: id });
        chunk.decorations.push(decoration);
      }
    }
  }

  /** 摘める草（採掘モードなしで1つ取れる。障害物ではないので、上を歩けて建物も建つ） */
  generateGrasses(chunk) {
    for (let lz = 0; lz < CHUNK; lz += 1) {
      for (let lx = 0; lx < CHUNK; lx += 1) {
        const x = chunk.x0 + lx;
        const z = chunk.z0 + lz;
        const index = lz * CHUNK + lx;
        if (!this.inside(x, z) || chunk.statics.has(index) || chunk.slope[index] >= 0) continue;
        if (this.caves.isEntranceArea(x, z)) continue;
        const grass = grassAt(this.seed, x, z, this.biomes[chunk.biome[index]], chunk.levels[index]);
        if (grass) chunk.grasses.push(grass);
      }
    }
  }

  /* ---------------- 鉱床 ---------------- */

  isNearStart(x, z, margin) {
    return Math.abs(x - this.hubCenter.x) < this.hubSize.width / 2 + margin && Math.abs(z - this.hubCenter.z) < this.hubSize.depth / 2 + margin;
  }

  /** 鉱床（2×2）を置けるか: 4セルが同じ段・湖でない・外周でない */
  nodeSpotOk(x, z) {
    if (x < this.borderWidth + 1 || z < this.borderWidth + 1 || x > this.sizeX - this.borderWidth - 3 || z > this.sizeZ - this.borderWidth - 3) return false;
    if (this.isNearStart(x, z, 2)) return false;
    const out = { level: 0, biome: 0, lake: 0, height: 0 };
    let level = -1;
    for (let dx = 0; dx < 2; dx += 1) {
      for (let dz = 0; dz < 2; dz += 1) {
        this.terrainCell(x + dx, z + dz, out);
        if (out.lake) return false;
        if (level >= 0 && out.level !== level) return false;
        level = out.level;
      }
    }
    for (let dx = 0; dx < 2; dx += 1) for (let dz = 0; dz < 2; dz += 1) if (this.slopeDirAt(x + dx, z + dz) >= 0) return false;
    return true;
  }

  /** 2つ並べて置く資源か（生成6から。config の pairedNodes。仕様 #851） */
  isPaired(resource) {
    return this.generator >= 6 && (this.config.pairedNodes?.resources ?? []).includes(resource);
  }

  /**
   * (x, z) の鉱床の隣に、すき間を空けて2つ目を置ける場所を探す。2つとすき間は同じ段にそろえる。
   * @param {number} roll 0〜1。4方向のどれから試すか
   * @param {(x: number, z: number) => boolean} allowed 呼ぶ側の条件（ほかの鉱床との距離など）
   * @returns {{x: number, z: number} | null}
   */
  pairSpot(x, z, roll, allowed) {
    const gap = this.config.pairedNodes?.gap ?? 2;
    const { level } = this.terrainCell(x, z);
    const start = Math.floor(roll * 4);
    const flat = (px, pz) => this.nodeSpotOk(px, pz) && this.terrainCell(px, pz).level === level;
    for (let i = 0; i < 4; i += 1) {
      const [dx, dz] = [[1, 0], [0, 1], [-1, 0], [0, -1]][(start + i) % 4];
      const spot = { x: x + dx * (2 + gap), z: z + dz * (2 + gap) };
      if (!allowed(spot.x, spot.z) || !flat(spot.x, spot.z)) continue;
      let between = true;
      for (let step = 1; step < 2 + gap && between; step += 1) between = flat(x + dx * step, z + dz * step);
      if (between) return spot;
    }
    return null;
  }

  /** 距離帯をワールドの大きさに合わせる（小さいワールドでは外周の内側に縮める）。scale=距離に掛ける割合 */
  computeBands(bands, scale = 1) {
    const limit = this.endless ? Infinity : Math.min(this.sizeX, this.sizeZ) / 2 - 12;
    const result = {};
    for (const [resource, band] of Object.entries(bands)) {
      if (!Array.isArray(band) || band.length < 2) continue;
      let [min, max] = band.map((distance) => distance * scale);
      if (max > limit) {
        const k = Math.max(0.2, limit / max) * 0.95;
        min *= k;
        max *= k;
      }
      result[resource] = { min: Math.max(this.clearRadius + 14, min), max: Math.max(this.clearRadius + 24, max) };
    }
    return result;
  }

  /** スタート地点の近くに必ず置く鉱床（鉄・銅・石灰岩・石炭）と、水源・原油源 */
  placeFixedNodes() {
    const random = createSeededRandom(this.seed);
    const place = (resource, purity, x, z) => {
      if (!this.nodeSpotOk(x, z)) return false;
      if (this.fixedNodes.some((node) => Math.hypot(node.x - x, node.z - z) < 6)) return false;
      const level = this.computeCell(x, z).level;
      this.fixedNodes.push({ id: `node_${x}_${z}`, resource, purity, x, z, y: level, fixed: true });
      return true;
    };
    // 生成6からは、最初の鉱石と水源を特別に置かず、自然に出た物の近くに降りる（findStart。仕様 #849）
    const starters = this.generator >= 6 ? [] : this.config.starterNodes ?? ['iron_ore'];
    const guaranteed = this.generator >= 6 ? [] : this.config.guaranteedNodes ?? [];
    starters.forEach((resource, order) => {
      for (let tries = 0; tries < 200; tries += 1) {
        const angle = (order / 4) * Math.PI * 2 - Math.PI / 4 + (random() - 0.5) * 0.8;
        // 生成5: 最初の4つの鉱床は、巨大Hubの敷地の外の20〜28マスに置く
        const distance = this.generator >= 5 ? 20.5 + random() * 7 : this.clearRadius + 1 + random() * 5 + order;
        const x = Math.floor(this.hubCenter.x + Math.cos(angle) * distance) - 1;
        const z = Math.floor(this.hubCenter.z + Math.sin(angle) * distance) - 1;
        if (place(resource, order === 0 ? 'normal' : pickPurity(random()), x, z)) break;
      }
    });
    // 液体の源は少し離れた所（歩いて行ける距離）に1つずつ（距離帯のある資源＝原油などは距離帯の方で置く）
    for (const resource of guaranteed.filter((item) => !this.resourceBands[item])) {
      for (let tries = 0; tries < 400; tries += 1) {
        const angle = random() * Math.PI * 2;
        const distance = this.clearRadius + 12 + random() * 40;
        const x = Math.floor(this.hubCenter.x + Math.cos(angle) * distance);
        const z = Math.floor(this.hubCenter.z + Math.sin(angle) * distance);
        if (place(resource, pickPurity(random()), x, z)) break;
      }
    }
    // 距離帯の保証: それぞれ2か所（方向をずらす）
    for (const [resource, band] of Object.entries(this.resourceBands)) {
      const only = this.onlyBiomeOf(resource);
      if (only >= 0) {
        this.placeInBiome(resource, only, band, place, random);
        continue;
      }
      let placed = 0;
      const baseAngle = random() * Math.PI * 2;
      for (let tries = 0; tries < 600 && placed < 2; tries += 1) {
        // 生成6は始まりがワールドの端に寄ることがあるので、見つからなければ全部の方向を探す
        const spread = this.generator >= 6 && tries >= 300 ? Math.PI * 2 : 1.6;
        const angle = baseAngle + placed * Math.PI + (random() - 0.5) * spread;
        const distance = band.min + random() * (band.max - band.min);
        const x = Math.floor(this.hubCenter.x + Math.cos(angle) * distance);
        const z = Math.floor(this.hubCenter.z + Math.sin(angle) * distance);
        if (this.computeCell(x, z).deep) continue;
        if (place(resource, placed === 0 ? 'normal' : pickPurity(random()), x, z)) placed += 1;
      }
    }
  }

  /**
   * 後から足した資源の鉱床（config の extraNodes）。乱数を分けて最後に決めるので、ほかの鉱床の位置と番号は変わらず、
   * 前のセーブのワールドにも同じように出る。チャンクの端は避ける（隣のチャンクの鉱床と重ならないように）。
   */
  planExtraNodes() {
    const list = [];
    Object.entries(this.config.extraNodes ?? {}).forEach(([resource, spec], order) => {
      if (!Array.isArray(spec?.band)) return;
      const band = this.computeBands({ [resource]: spec.band })[resource];
      const random = createSeededRandom(this.seed + 4300 + order);
      const count = spec.count ?? 2;
      const biomeIndex = spec.biome ? this.biomes.findIndex((biome) => biome.id === spec.biome) : -1;
      const reach = this.endless ? band.max * 4 : this.farthestReach;
      let placed = 0;
      // 近い所から順に、外へ広げながら探す（決まった土地が遠くにしか無いワールドのため）
      for (let far = band.max; placed < count; far *= 1.35) {
        for (let tries = 0; tries < 1500 && placed < count; tries += 1) {
          const angle = random() * Math.PI * 2;
          const distance = band.min + random() * (Math.min(far, reach) - band.min);
          const cx = Math.floor((this.hubCenter.x + Math.cos(angle) * distance) / CHUNK);
          const cz = Math.floor((this.hubCenter.z + Math.sin(angle) * distance) / CHUNK);
          const x = cx * CHUNK + 4 + Math.floor(random() * (CHUNK - 10));
          const z = cz * CHUNK + 4 + Math.floor(random() * (CHUNK - 10));
          if (!this.chunkInWorld(cx, cz)) continue;
          // 狭い所を合わせる前の番号で先にふるい落とす（広さを数えるのは重いので、候補だけにする）
          if (biomeIndex >= 0 && (this.terrainCell(x, z).biome !== biomeIndex || this.computeCell(x, z).biome !== biomeIndex)) continue;
          if (!this.nodeSpotOk(x, z)) continue;
          if (list.some((node) => Math.hypot(node.x - x, node.z - z) < 24)) continue;
          if (this.nodesOfChunk(cx, cz).some((node) => Math.hypot(node.x - x, node.z - z) < 8)) continue;
          list.push({ id: `node_${x}_${z}`, resource, purity: placed === 0 ? 'normal' : pickPurity(random()), x, z, y: this.computeCell(x, z).level, extra: true });
          placed += 1;
        }
        if (far >= reach) break;
      }
    });
    // 場所を決めるために作った分は、足した鉱床を入れて作り直す
    if (list.length) {
      this.chunkNodes.clear();
      this.resourceNodes.clear();
    }
    return list;
  }

  /**
   * 前のセーブの設備が、後から足した鉱床の上にあるとき、その鉱床をなくして場所をゆずる。
   * @returns {boolean} なくした鉱床があれば true（設備を置き直せる）
   */
  yieldExtraNodes(cells) {
    const hit = this.extraNodes.filter((node) => cells.some((cell) => cell.x >= node.x && cell.x < node.x + 2 && cell.z >= node.z && cell.z < node.z + 2));
    for (const node of hit) {
      this.extraNodes.splice(this.extraNodes.indexOf(node), 1);
      this.resourceNodes.delete(node.id);
      const key = this.chunkKey(Math.floor(node.x / CHUNK), Math.floor(node.z / CHUNK));
      const chunk = this.chunks.get(key);
      for (const nodes of new Set([this.chunkNodes.get(key), chunk?.nodes])) {
        const index = nodes?.indexOf(node) ?? -1;
        if (index >= 0) nodes.splice(index, 1);
      }
      if (chunk) for (let dx = 0; dx < 2; dx += 1) for (let dz = 0; dz < 2; dz += 1) chunk.statics.delete((node.z + dz - chunk.z0) * CHUNK + (node.x + dx - chunk.x0));
    }
    return hit.length > 0;
  }

  /** このバイオームに出る鉱床の表。生成3までは、その頃の表（resourcesBefore4）があればそちら */
  resourcesOf(biome) {
    return this.generator < 4 && biome.resourcesBefore4 ? biome.resourcesBefore4 : biome.resources;
  }

  /** 決まったバイオームにだけ置く資源（生成4から。硫黄＝間欠泉）なら、そのバイオームの番号。なければ -1 */
  onlyBiomeOf(resource) {
    const id = this.generator >= 4 ? this.config.biomeOnlyNodes?.[resource] : null;
    return id ? this.biomes.findIndex((biome) => biome.id === id) : -1;
  }

  /**
   * 決まったバイオームの中に2か所置く。距離帯の内側の端から外へ順に探すので、いちばん近い所になる。
   * 距離帯の中で2か所に足りなければ、そのまま外へ探し続ける。
   */
  placeInBiome(resource, biomeIndex, band, place, random) {
    const step = 16;
    const reach = this.endless ? band.max * 3 : this.farthestReach;
    let placed = 0;
    let first = null;
    const ring = (radius) => {
      const count = Math.max(8, Math.floor((Math.PI * 2 * radius) / step));
      const offset = random();
      for (let i = 0; i < count && placed < 2; i += 1) {
        const angle = ((i + offset) / count) * Math.PI * 2;
        const x = Math.floor(this.hubCenter.x + Math.cos(angle) * radius);
        const z = Math.floor(this.hubCenter.z + Math.sin(angle) * radius);
        if (!this.inside(x, z)) continue;
        // 間欠泉の候補でない所は、広さを数える前にふるい落とす（結果は同じで、速い）
        if (this.generator >= DESERT_GEYSER_GENERATOR && biomeIndex === this.geyserIndex && !this.terrainCell(x, z).geyser) continue;
        const cell = this.computeCell(x, z);
        if (cell.biome !== biomeIndex || cell.lake) continue;
        if (first && Math.hypot(first.x - x, first.z - z) < 24) continue;
        if (place(resource, placed === 0 ? 'normal' : pickPurity(random()), x, z)) {
          placed += 1;
          first ??= { x, z };
        }
      }
    };
    for (let radius = band.min; radius <= reach && placed < 2; radius += step) ring(radius);
    // 外に無ければ、距離帯の内側にある所へ（遠い方から）
    for (let radius = band.min - step; radius > this.clearRadius + 14 && placed < 1; radius -= step) ring(radius);
  }

  /**
   * 鉱床の区画（ox, oz から NODE_CELL 四方）の中で、2つ並べて置ける場所を探す。
   * 元の場所 (x, z) に並べられなければ、同じ区画の中で場所を変えて試す。
   * @returns {Array<{x: number, z: number}> | null} 並べられる所が無ければ null（1つだけ置く）
   */
  findPairInCell(ox, oz, x, z, resource) {
    const seed = this.seed + 6060;
    // 隣の区画の鉱床とくっつかないよう、区画の端は空ける。固定の鉱床の近くも避ける
    const allowed = (px, pz) => px >= ox + 2 && pz >= oz + 2 && px <= ox + NODE_CELL - 4 && pz <= oz + NODE_CELL - 4
      && !this.fixedNodes.some((node) => Math.hypot(node.x - px, node.z - pz) < 8);
    for (let tries = 0; tries < 24; tries += 1) {
      const fx = tries === 0 ? x : ox + 3 + Math.floor(hash2(seed + tries * 2, ox, oz) * (NODE_CELL - 8));
      const fz = tries === 0 ? z : oz + 3 + Math.floor(hash2(seed + tries * 2 + 1, ox, oz) * (NODE_CELL - 8));
      if (tries > 0 && (!allowed(fx, fz) || !this.nodeSpotOk(fx, fz) || !this.resourcesOf(this.biomes[this.computeCell(fx, fz).biome])?.[resource])) continue;
      const second = this.pairSpot(fx, fz, hash2(seed + 100 + tries, ox, oz), allowed);
      if (second) return [{ x: fx, z: fz }, second];
    }
    return null;
  }

  /** チャンクの鉱床（作って Factory 用の Map に登録する。地形のチャンクを作らずに求められる） */
  nodesOfChunk(cx, cz) {
    if (!this.chunkInWorld(cx, cz)) return [];
    const key = this.chunkKey(cx, cz);
    const cached = this.chunkNodes.get(key);
    if (cached) return cached;
    const nodes = [];
    const x0 = cx * CHUNK;
    const z0 = cz * CHUNK;
    for (const node of this.fixedNodes) {
      if (node.x >= x0 && node.x < x0 + CHUNK && node.z >= z0 && node.z < z0 + CHUNK) nodes.push(node);
    }
    const chance = this.params.nodeChance ?? 0.42;
    const seed = this.seed + 606;
    const out = { level: 0, biome: 0, lake: 0, height: 0 };
    for (let gz = 0; gz < CHUNK / NODE_CELL; gz += 1) {
      for (let gx = 0; gx < CHUNK / NODE_CELL; gx += 1) {
        const ox = x0 + gx * NODE_CELL;
        const oz = z0 + gz * NODE_CELL;
        const richness = this.noise.richness(ox / 700, oz / 700);
        if (hash2(seed, ox, oz) > chance * (0.25 + 1.6 * richness * richness)) continue;
        const x = ox + 3 + Math.floor(hash2(seed + 1, ox, oz) * (NODE_CELL - 8));
        const z = oz + 3 + Math.floor(hash2(seed + 2, ox, oz) * (NODE_CELL - 8));
        if (this.generator < 6 && Math.hypot(x - this.hubCenter.x, z - this.hubCenter.z) < this.clearRadius + 14) continue;
        if (this.fixedNodes.some((node) => Math.hypot(node.x - x, node.z - z) < 8)) continue;
        if (!this.nodeSpotOk(x, z)) continue;
        this.computeCell(x, z, out);
        const resource = pickWeighted(hash2(seed + 3, ox, oz), this.resourcesOf(this.biomes[out.biome]));
        if (!resource) continue;
        // 距離帯の内側には出さない（遠いから鉄道が要る、が成り立つように）
        const band = this.resourceBands[resource];
        if (band && Math.hypot(x - this.hubCenter.x, z - this.hubCenter.z) < band.min) continue;
        const purity = pickPurity(hash2(seed + 4, ox, oz));
        const add = (nx, nz) => nodes.push({ id: `node_${nx}_${nz}`, resource, purity, x: nx, z: nz, y: this.computeCell(nx, nz).level });
        const pair = this.isPaired(resource) ? this.findPairInCell(ox, oz, x, z, resource) : null;
        if (pair) pair.forEach((spot) => add(spot.x, spot.z));
        else add(x, z);
      }
    }
    for (const node of this.extraNodes ?? []) if (node.x >= x0 && node.x < x0 + CHUNK && node.z >= z0 && node.z < z0 + CHUNK) nodes.push(node);
    this.chunkNodes.set(key, nodes);
    for (const node of nodes) {
      if (this.resourceNodes.has(node.id)) continue;
      this.resourceNodes.set(node.id, node);
      this.onNodeAdded?.(node);
    }
    return nodes;
  }

  /** 中心から radius ブロック以内のチャンクの鉱床を登録する（ソナー用。地形のチャンクは作らない） */
  ensureNodesAround(x, z, radius) {
    this.nodesAround(x, z, radius);
  }

  /** 中心から radius ブロック以内のチャンクの、地上の鉱床 */
  nodesAround(x, z, radius) {
    const nodes = [];
    const c0x = Math.floor((x - radius) / CHUNK);
    const c1x = Math.floor((x + radius) / CHUNK);
    const c0z = Math.floor((z - radius) / CHUNK);
    const c1z = Math.floor((z + radius) / CHUNK);
    for (let cx = c0x; cx <= c1x; cx += 1) for (let cz = c0z; cz <= c1z; cz += 1) nodes.push(...this.nodesOfChunk(cx, cz));
    return nodes;
  }

  /* ---------------- シミュレーション側から使う問い合わせ ---------------- */

  level(x, z) {
    if (!this.inside(x, z)) return 0;
    const chunk = this.chunkAtCell(x, z);
    return chunk.levels[(z & CHUNK_MASK) * CHUNK + (x & CHUNK_MASK)];
  }

  /** 斜面の上る向き（0〜3）。坂でなければ -1 */
  slopeAt(x, z) {
    if (!this.inside(x, z)) return -1;
    const chunk = this.chunkAtCell(x, z);
    return chunk.slope[(z & CHUNK_MASK) * CHUNK + (x & CHUNK_MASK)];
  }

  isLake(x, z) {
    if (!this.inside(x, z)) return false;
    const chunk = this.chunkAtCell(x, z);
    return chunk.lake[(z & CHUNK_MASK) * CHUNK + (x & CHUNK_MASK)] === 1;
  }

  /** 深くて泳げない水（沖・大河。仕様2.3）か */
  isDeep(x, z) {
    if (!this.inside(x, z)) return false;
    const chunk = this.chunkAtCell(x, z);
    return chunk.deep[(z & CHUNK_MASK) * CHUNK + (x & CHUNK_MASK)] === 1;
  }

  biomeIndexAt(x, z) {
    if (!this.inside(x, z)) return this.plainsIndex;
    const chunk = this.chunkAtCell(x, z);
    return chunk.biome[(z & CHUNK_MASK) * CHUNK + (x & CHUNK_MASK)];
  }

  biomeAt(x, z) {
    return this.biomes[this.biomeIndexAt(x, z)];
  }

  /** メインのバイオーム。間欠泉（サブバイオーム）の中では、その土地の元のバイオームを返す（BGM 用） */
  mainBiomeAt(x, z) {
    const index = this.biomeIndexAt(x, z);
    if (index !== this.geyserIndex) return this.biomes[index];
    const cell = this.terrainCell(x, z, {});
    // 生成8までは、間欠泉が元の番号を上書きしている
    if (cell.biome === this.geyserIndex) return this.biomes[cell.main];
    return this.biomes[this.patches ? this.patches.biomeAt(x, z, cell.biome) : cell.biome];
  }

  /** 地面に最初からある物（外周・湖・鉱床・木・岩）。切った木は除く */
  staticAt(x, z) {
    if (!this.inside(x, z)) return null;
    const chunk = this.chunkAtCell(x, z);
    const cell = chunk.statics.get((z & CHUNK_MASK) * CHUNK + (x & CHUNK_MASK));
    if (!cell) return null;
    if (this.cutTrees.has(cell.refId) || this.removedRocks?.has(cell.refId)) return null; // removedRocks: ベンチマークのコースでどけた岩
    return cell;
  }

  /** 木（IDから。チャンクが無ければ作る） */
  treeById(id) {
    const match = /^tree_(-?\d+)_(-?\d+)$/.exec(id);
    if (!match) return null;
    const x = Number(match[1]);
    const z = Number(match[2]);
    const chunk = this.chunkAtCell(x, z);
    return chunk?.trees.find((tree) => tree.id === id) ?? null;
  }
}

/**
 * 巨大ワールドを作る（worldGenerator.generateWorld と同じ形の結果を返す）
 * @returns {object} { hub, spawn, resourceNodes, decorations:[], trees:[], borderWidth, terrain, world, chunked:true }
 */
export function generateChunkedWorld(worldConfig, grid, hubSize, biomes) {
  const world = new ChunkedWorld(worldConfig, biomes, hubSize);
  grid.staticSource = (x, z) => world.staticAt(x, z);
  grid.caveSource = (x, z) => {
    const node = world.caves.nodeAt(x, z);
    return node ? { type: CellType.NODE, refId: node.id } : null;
  };
  // スタート地点の周りは先に作っておく
  const hc = { x: Math.floor(world.hubCenter.x / CHUNK), z: Math.floor(world.hubCenter.z / CHUNK) };
  for (let cx = hc.x - 1; cx <= hc.x + 1; cx += 1) for (let cz = hc.z - 1; cz <= hc.z + 1; cz += 1) world.chunk(cx, cz);
  return {
    hub: world.hub,
    spawn: world.spawn,
    resourceNodes: world.resourceNodes,
    decorations: [],
    trees: [],
    grasses: [],
    borderWidth: world.borderWidth,
    terrain: world,
    world,
    chunked: true,
  };
}
