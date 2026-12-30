/**
 * farmWorld.js
 * 農場・牧場と信号回路（2026-12-05）。ほかの設備と違い、マス単位の状態を持つ。
 *
 * - 作物: 畑土台（foundation の surface: 'farm'）をクワで耕してから植える。植えた後は「育った秒数」だけ持ち、1秒ごとに進める。
 *   近く（4マス以内）に水の入った水源か水の流れがないと、育つ速さが半分。
 * - 畑の1マス（2026-12-16）: 畑土台（2×2）から置いた4枚は plot（左下の角）を持ち、2×2 をまとめて植える・刈る・肥料をまく。
 *   スプリンクラー（kind water_trough、def.sprinkler）は2×2で、自分を真ん中にした3×3の畑のうち Mk.1（cross）は上下左右の4マス、
 *   Mk.2（ring）は周りの8マスに水をまく。水は、給水ホースでつないだ給水口（パイプで水が入る）か水源から来る（仕様 #852・#853）。
 * - 水源（仕様 #853）: 水パックで水を入れる。周りか、つないだスプリンクラーの畑で作物が育っている間だけ減る。ハーフ（1×1）の畑は古いセーブの物だけで、1マスずつ扱う。
 * - 落とし物の山: 1マス1種類、最大1スタック。10分で消える。上限 500 マス（古い順に消す。2026-12-23 からPCもスマホと同じ）。
 * - 水の流れ: 水パック入りの投入機に信号が入っている間、正面へ平らな土台の上をまっすぐ最大8マス。
 *   壁・柵・設備で止まる。流れの上の山は1秒に1マス流れ、育ちきった作物は刈られて山になる。
 * - 信号回路: 0.1秒ごとに計算（1回路ティック）。変圧器（電力網に電気がある間 15）→ 銅線（1マスで -1）→ 中継器（15 に戻す・遅れ）。
 *   投入機は信号がオンになった瞬間に1回動く。回収口は信号が入っている間止まる。工場の設備は信号に反応しない。
 * - 家畜: animals.js（ここから毎Tick呼ぶ）。
 * 計算は「変わった所だけ」: 水の流れはつながりが変わったとき・投入機が切り替わったときだけ引き直す。
 */
import { localToWorldCell } from './shapes.js';
import { AnimalSystem } from './animals.js';
import { isHoseSourceDef } from './power.js';

const DIRS4 = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const cellKey = (x, z) => `${x},${z}`;
const parseKey = (key) => key.split(',').map(Number);

/** 作物の定義（植える物 → 作物）。時間はすべて仮値 */
export const CROPS = {
  wheat: { seed: 'seeds', name: '小麦', drops: [['wheat', 1, 1], ['seeds', 0, 3]] },
  cotton: { seed: 'cotton_seeds', name: '綿', drops: [['cotton', 1, 1], ['cotton_seeds', 0, 3]] },
  carrot: { seed: 'carrot', name: '人参', drops: [['carrot', 2, 5]] },
  potato: { seed: 'potato', name: 'ジャガイモ', drops: [['potato', 2, 5]] },
};
/**
 * 肥料は2種類（2026-12-23 ユーザー決定）: 速度＝育つ時間-50%、収穫量＝収穫量+100%。
 * どちらも1回の作付けに1度だけ効く。作物は effect の名前の印（entry.speed / entry.yield）を持つ。
 * 両方を同じ作物にまけること・同じ種類は重ねられないことは仕様に無いので仮の扱い。
 */
export const FERTILIZERS = { fertilizer: 'speed', fertilizer_yield: 'yield' };
const FERTILIZER_TIME_FACTOR = 0.5;
const FERTILIZER_YIELD_FACTOR = 2;

export const PLANTABLE = { seeds: 'wheat', cotton_seeds: 'cotton', carrot: 'carrot', potato: 'potato' };

/** 変圧器の信号の出し方（building.mode）。画面と対象の名前で使う */
export const TRANSFORMER_MODES = {
  on: { name: '常に出す', note: () => '電気がある間、ずっと信号を出します' },
  off: { name: '止める', note: () => '信号を出しません' },
  pulse: { name: '時計（点滅）', note: (building) => `${Math.max(1, building.pulseSeconds ?? 60)}秒ごとに、短く1回だけ出します` },
};
/** 中継器の遅れ（building.delay）。1 = 回路の1回分 = 0.1秒 */
export const REPEATER_DELAYS = [1, 2, 3, 4];
export const repeaterDelayText = (delay = 1) => `${(delay / 10).toFixed(1)}秒`;

/** スプリンクラーが水をまく畑（自分から見た 2×2 の区画の位置）。水の計算と水しぶきの絵の両方が使う */
export const SPRINKLER_PLOTS = {
  cross: DIRS4,
  ring: [...DIRS4, [1, 1], [1, -1], [-1, 1], [-1, -1]],
};

export class FarmWorld {
  constructor(game) {
    this.game = game;
    this.config = {
      growSeconds: 300,
      waterRange: 4,
      packWater: 50, // 水パック1個で水源に入る量。4個で満タン（仕様 #853）
      packSeconds: 150, // 水パック1個ぶんが、作物が育っている間にもつ秒数。満タンで約10分
      waterLength: 8,
      pileLifeSeconds: 600,
      pileCap: 500,
      circuitTickSeconds: 0.1,
      ...(game.data.config.farm ?? {}),
    };
    /** "x,z" → { crop, growth } */
    this.crops = new Map();
    /** 耕した畑のマス "x,z"（2026-12-23。クワで耕すまで植えられない。一度耕せば収穫しても耕したまま） */
    this.tilled = new Set();
    /** "x,z" → { item, count, y, born } */
    this.piles = new Map();
    /** 水の流れ "x,z" → { dir: [dx, dz], y, from } */
    this.water = new Map();
    this.waterDirty = true;
    /** 銅線の強さ 設備ID → 0..15 */
    this.wireStrength = new Map();
    this.animals = new AnimalSystem(game, this);
    this.tickCounter = 0;
    this.secondTimer = 0;
    this.version = 0; // 描画の作り直しの目印
    this.pileVersion = 0;
    this.wireVersion = 0;
    game.events.on('building:placed', () => { this.waterDirty = true; this.version += 1; });
    game.events.on('building:removed', ({ building }) => {
      this.waterDirty = true;
      this.version += 1;
      // 畑土台を撤去したらそのマスの作物も消える
      const def = game.data.buildings.get(building.typeId);
      if (def?.surface === 'farm') {
        this.crops.delete(cellKey(building.x, building.z));
        this.tilled.delete(cellKey(building.x, building.z));
      }
    });
  }

  get factory() {
    return this.game.factory;
  }

  get data() {
    return this.game.data;
  }

  get tps() {
    return this.data.config.simulation.ticksPerSecond;
  }

  reset() {
    this.crops.clear();
    this.tilled.clear();
    this.piles.clear();
    this.water.clear();
    this.wireStrength.clear();
    this.animals.reset();
    this.waterDirty = true;
    this.version += 1;
    this.pileVersion += 1;
  }

  /* ------------------------------------------------------------ */
  /* マスの様子                                                     */
  /* ------------------------------------------------------------ */
  /** そのマスの平らな床（土台・畑土台）。斜面や地面だけなら null */
  floorAt(x, z) {
    // 地上に土台が無ければ、洞窟の中の土台を見る
    const foundation = this.factory.inLayer(false, () => this.factory.foundationAtCell(x, z)) ?? this.factory.inLayer(true, () => this.factory.foundationAtCell(x, z));
    if (!foundation) return null;
    const def = this.data.buildings.get(foundation.typeId);
    if (def?.ramp) return null;
    return { y: foundation.y ?? 0, surface: def?.surface ?? 'plain', building: foundation };
  }

  /** 床の上（高さ y）にある設備（土台を除く） */
  objectAt(x, z, y) {
    const id = this.factory.space.get(x, y, z);
    return id ? this.factory.buildings.get(id) ?? null : null;
  }

  /** 水・落とし物が通れるマスか（床の上に物がない。回収口・銅線・中継器は床と同じ高さなので通れる） */
  passable(x, z, y) {
    const building = this.objectAt(x, z, y);
    if (!building) return true;
    const kind = this.data.buildings.get(building.typeId)?.kind;
    return kind === 'collector' || kind === 'signal_wire' || kind === 'repeater';
  }

  /** 畑の1マス（2×2）のセル。plot の無い古いハーフの畑はそのセルだけ */
  plotCells(x, z) {
    const plot = this.floorAt(x, z)?.building?.plot;
    if (!plot) return [{ x, z }];
    const cells = [];
    for (let dx = 0; dx < 2; dx += 1) {
      for (let dz = 0; dz < 2; dz += 1) {
        const cx = plot.x + dx;
        const cz = plot.z + dz;
        const floor = this.floorAt(cx, cz);
        if (floor?.surface === 'farm' && floor.building?.plot?.x === plot.x && floor.building?.plot?.z === plot.z) cells.push({ x: cx, z: cz });
      }
    }
    return cells.length ? cells : [{ x, z }];
  }

  /** (x, z) を含む畑の1マスのキー（調べる対象のキーにも使う）。畑でなければ null */
  plotKey(x, z) {
    const floor = this.floorAt(x, z);
    if (floor?.surface !== 'farm') return null;
    const plot = floor.building.plot;
    return `c:${plot?.x ?? x},${plot?.z ?? z}`;
  }

  /** まだ耕していない畑のマスか（上に設備があれば耕せない） */
  canTill(x, z) {
    const floor = this.floorAt(x, z);
    return Boolean(floor && floor.surface === 'farm' && !this.tilled.has(cellKey(x, z)) && !this.objectAt(x, z, floor.y));
  }

  /** 耕す。畑の1マス（2×2）をまとめて */
  till(x, z) {
    for (const cell of this.plotCells(x, z)) if (this.canTill(cell.x, cell.z)) this.tilled.add(cellKey(cell.x, cell.z));
    this.version += 1;
    this.game.renderer.foundations.markDirty();
  }

  /** 畑が1つでもあるか */
  hasFields() {
    return this.fieldCells().length > 0;
  }

  /** 畑のマス（"x,z"）の一覧 */
  fieldCells() {
    return [...this.factory.buildings.values()]
      .filter((building) => this.data.buildings.get(building.typeId)?.surface === 'farm')
      .map((building) => cellKey(building.x, building.z));
  }

  /** 畑のマスに作物を植えられるか（耕してあり、空いている） */
  canPlant(x, z) {
    const floor = this.floorAt(x, z);
    return Boolean(floor && floor.surface === 'farm' && this.tilled.has(cellKey(x, z)) && !this.crops.has(cellKey(x, z)) && !this.objectAt(x, z, floor.y));
  }

  /**
   * 植える。畑の1マス（2×2）の空いたセルにまとめて植える（種は1セルに1つ、max 個まで）。植えた数を返す
   */
  plant(x, z, seedItem, max = Infinity) {
    const crop = PLANTABLE[seedItem];
    if (!crop || !this.canPlant(x, z)) return 0;
    let planted = 0;
    for (const cell of [{ x, z }, ...this.plotCells(x, z)]) {
      if (planted >= max || !this.canPlant(cell.x, cell.z)) continue;
      this.crops.set(cellKey(cell.x, cell.z), { crop, growth: 0 });
      planted += 1;
    }
    this.version += 1;
    return planted;
  }

  /** 作物の段階 0〜3（3 = 育ちきった） */
  stageOf(entry) {
    return Math.min(3, Math.floor((entry.growth / this.config.growSeconds) * 3 + 1e-6));
  }

  isMature(entry) {
    return entry.growth >= this.config.growSeconds;
  }

  /** この肥料がまだ効く作物（畑の1マス＝2×2 の、育ち途中でその肥料をまいていないもの） */
  fertilizable(x, z, item) {
    const effect = FERTILIZERS[item];
    if (!effect || !this.crops.has(cellKey(x, z))) return [];
    return this.plotCells(x, z)
      .map((cell) => this.crops.get(cellKey(cell.x, cell.z)))
      .filter((entry) => entry && !this.isMature(entry) && !entry[effect]);
  }

  /** 肥料をまく（畑の1マス＝2×2 の育ち途中の作物すべてに、肥料1つで）。効く作物が無ければ false */
  fertilize(x, z, item) {
    const entries = this.fertilizable(x, z, item);
    for (const entry of entries) entry[FERTILIZERS[item]] = true;
    return entries.length > 0;
  }

  /** 刈る（手で）: 育ちきっていれば、畑の1マス（2×2）の育ちきった作物をまとめて刈る。途中ならそのセルだけ抜いて植えた物1つ */
  harvestPlot(x, z) {
    const entry = this.crops.get(cellKey(x, z));
    if (!entry) return null;
    if (!this.isMature(entry)) return this.harvest(x, z);
    const out = {};
    for (const cell of [{ x, z }, ...this.plotCells(x, z)]) {
      const other = this.crops.get(cellKey(cell.x, cell.z));
      if (!other || !this.isMature(other)) continue;
      for (const [item, count] of Object.entries(this.harvest(cell.x, cell.z) ?? {})) out[item] = (out[item] ?? 0) + count;
    }
    return out;
  }

  /** 刈る: 育ちきっていれば収穫物、途中なら植えた物1つ。{item: count} を返す */
  harvest(x, z) {
    const key = cellKey(x, z);
    const entry = this.crops.get(key);
    if (!entry) return null;
    this.crops.delete(key);
    this.version += 1;
    const def = CROPS[entry.crop];
    if (!this.isMature(entry)) return { [def.seed]: 1 };
    const out = {};
    for (const [item, min, max] of def.drops) {
      const count = (min + Math.floor(Math.random() * (max - min + 1))) * (entry.yield ? FERTILIZER_YIELD_FACTOR : 1);
      if (count > 0) out[item] = (out[item] ?? 0) + count;
    }
    return out;
  }

  /** 水源・スプリンクラーに水があるか。スプリンクラーは、つないだ給水口か水源に水が入っていれば届く */
  hasWater(building) {
    if (!this.data.buildings.get(building.typeId).sprinkler) return building.fluidStore?.amount > 0;
    if (this.partsVersion !== this.version) this.indexParts();
    return this.hoseSourceOf.get(building.id)?.fluidStore?.amount > 0;
  }

  /** 置いてある水源（水パックで水を入れる物） */
  waterSources() {
    if (this.partsVersion !== this.version) this.indexParts();
    return this.troughs.filter((building) => !this.data.buildings.get(building.typeId).sprinkler);
  }

  /** 左下 (x0, z0) から width × depth の中で、作物が育っているか */
  growingIn(x0, z0, width, depth) {
    for (let x = x0; x < x0 + width; x += 1) {
      for (let z = z0; z < z0 + depth; z += 1) {
        const crop = this.crops.get(cellKey(x, z));
        if (crop && !this.isMature(crop)) return true;
      }
    }
    return false;
  }

  /**
   * 水源の水を減らす。周りか、つないだスプリンクラーの畑で作物が育っている間だけ（水パック1個ぶんで packSeconds 秒）。
   * 速さは、つないだ台数で変わらない（2026-12-30 ユーザー決定）
   */
  drinkStep(seconds) {
    const { waterRange: range, packWater, packSeconds } = this.config;
    for (const building of this.waterSources()) {
      if (!(building.fluidStore?.amount > 0)) continue;
      const { width, depth } = this.data.buildings.get(building.typeId).size;
      const used = this.growingIn(building.x - range, building.z - range, width + range * 2, depth + range * 2)
        || this.troughs.some((sprinkler) => this.hoseSourceOf.get(sprinkler.id) === building
          && SPRINKLER_PLOTS[this.data.buildings.get(sprinkler.typeId).sprinkler].some(([px, pz]) => this.growingIn(sprinkler.x + px * 2, sprinkler.z + pz * 2, 2, 2)));
      if (used) building.fluidStore.amount = Math.max(0, building.fluidStore.amount - (packWater * seconds) / packSeconds);
    }
  }

  /** 水パック1個を水源に入れる。入れられたら true */
  pourWater(building) {
    const capacity = this.data.buildings.get(building.typeId).fluidCapacity;
    const amount = building.fluidStore?.amount ?? 0;
    if (amount >= capacity) return false;
    building.fluidStore = { item: 'water', amount: Math.min(capacity, amount + this.config.packWater) };
    for (const entry of this.crops.values()) entry.wetCheck = undefined; // すぐに速く育ち始める
    return true;
  }

  /** 近くに水（水の入った水源・スプリンクラー・水の流れ）があるか */
  hydrated(x, z) {
    if (this.partsVersion !== this.version) this.indexParts();
    const range = this.config.waterRange;
    for (const building of this.troughs ?? []) {
      const def = this.data.buildings.get(building.typeId);
      if (!this.hasWater(building)) continue;
      if (def.sprinkler) {
        // スプリンクラー: 自分（2×2）を真ん中にした3×3の畑のマス。Mk.1 は上下左右、Mk.2 は周り8つ
        const bx = Math.floor((x - building.x) / 2);
        const bz = Math.floor((z - building.z) / 2);
        if (SPRINKLER_PLOTS[def.sprinkler].some(([px, pz]) => px === bx && pz === bz)) return true;
        continue;
      }
      const w = def.size.width;
      const dx = Math.max(building.x - x, 0, x - (building.x + w - 1));
      const dz = Math.max(building.z - z, 0, z - (building.z + w - 1));
      if (Math.max(dx, dz) <= range) return true;
    }
    for (const key of this.water.keys()) {
      const [wx, wz] = parseKey(key);
      if (Math.max(Math.abs(wx - x), Math.abs(wz - z)) <= range) return true;
    }
    return false;
  }

  /* ------------------------------------------------------------ */
  /* 落とし物の山                                                   */
  /* ------------------------------------------------------------ */
  /** 品物を地面に落とす。同じ品物の山に足し、あふれたら隣の空いたマスへ。落とせなかった数を返す */
  dropItem(x, z, item, count, y = null) {
    let left = count;
    const stack = this.data.stackSize(item) || 64;
    const baseY = y ?? this.factory.floorBelow(x + 0.5, z + 0.5, this.factory.groundTop(x, z) + 0.5);
    const order = [[0, 0], ...DIRS4, [1, 1], [-1, 1], [1, -1], [-1, -1]];
    for (const [dx, dz] of order) {
      if (left <= 0) break;
      const cx = x + dx;
      const cz = z + dz;
      const key = cellKey(cx, cz);
      const pile = this.piles.get(key);
      if (pile && (pile.item !== item || Math.abs(pile.y - baseY) > 2)) continue; // 真上・真下（地上と洞窟）の山には足さない
      if (!pile && (dx || dz) && !this.passable(cx, cz, Math.floor(baseY))) continue;
      const room = stack - (pile?.count ?? 0);
      if (room <= 0) continue;
      const put = Math.min(room, left);
      if (pile) pile.count += put;
      else this.piles.set(key, { item, count: put, y: baseY, born: this.game.loop.tickCount });
      left -= put;
    }
    this.trimPiles();
    this.pileVersion += 1;
    return left;
  }

  /** 上限を超えたら古い山から消す */
  trimPiles() {
    if (this.piles.size <= this.config.pileCap) return;
    const sorted = [...this.piles.entries()].sort((a, b) => a[1].born - b[1].born);
    for (const [key] of sorted.slice(0, this.piles.size - this.config.pileCap)) this.piles.delete(key);
  }

  /** プレイヤーの近くの山を拾う */
  pickupNear(position) {
    const px = Math.floor(position.x);
    const pz = Math.floor(position.z);
    let picked = 0;
    for (let x = px - 1; x <= px + 1; x += 1) {
      for (let z = pz - 1; z <= pz + 1; z += 1) {
        const key = cellKey(x, z);
        const pile = this.piles.get(key);
        if (!pile) continue;
        if (Math.hypot(x + 0.5 - position.x, z + 0.5 - position.z) > 1.1) continue;
        if (Math.abs((pile.y ?? 0) - position.y) > 1.2) continue;
        const added = this.game.inventory.add(pile.item, pile.count);
        if (added <= 0) continue;
        picked += added;
        pile.count -= added;
        if (pile.count <= 0) this.piles.delete(key);
        this.game.events.emit('farm:pickup', { item: pile.item, amount: added, x: x + 0.5, y: pile.y ?? position.y, z: z + 0.5 });
      }
    }
    if (picked) this.pileVersion += 1;
    return picked;
  }

  /* ------------------------------------------------------------ */
  /* 水の流れ                                                       */
  /* ------------------------------------------------------------ */
  rebuildWater() {
    this.waterDirty = false;
    this.water.clear();
    const walls = this.factory.walls;
    for (const building of this.dispensers ?? []) {
      if (!building.flowing) continue;
      const def = this.data.buildings.get(building.typeId);
      const front = localToWorldCell(def, building, 0, -1);
      const dir = [front.x - building.x, front.z - building.z];
      const startFloor = this.floorAt(front.x, front.z);
      if (!startFloor) continue;
      const y = startFloor.y;
      let x = building.x;
      let z = building.z;
      for (let step = 0; step < this.config.waterLength; step += 1) {
        const nx = x + dir[0];
        const nz = z + dir[1];
        const floor = this.floorAt(nx, nz);
        if (!floor || Math.abs(floor.y - y) > 0.01) break;
        if (walls.blocksFlow(x, z, nx, nz, y)) break;
        if (!this.passable(nx, nz, y)) break;
        this.water.set(cellKey(nx, nz), { dir, y, from: building.id, last: step === this.config.waterLength - 1 });
        x = nx;
        z = nz;
      }
    }
    this.version += 1;
  }

  /** 1秒ごと: 流れの上の山を流す。育ちきった作物は刈って山にする */
  flowStep() {
    if (!this.water.size) return;
    let moved = false;
    for (const [key, flow] of this.water) {
      const [x, z] = parseKey(key);
      const crop = this.crops.get(key);
      if (crop && this.isMature(crop)) {
        const out = this.harvest(x, z);
        for (const [item, count] of Object.entries(out ?? {})) this.dropItem(x, z, item, count, flow.y);
        moved = true;
      }
    }
    // 下流から順に動かす（同じ1秒で何マスも進まないように、動かした山は印を付ける）
    const movedKeys = new Set();
    const entries = [...this.water.entries()];
    for (const [key, flow] of entries) {
      if (movedKeys.has(key)) continue;
      const pile = this.piles.get(key);
      if (!pile) continue;
      const [x, z] = parseKey(key);
      const nx = x + flow.dir[0];
      const nz = z + flow.dir[1];
      const nextKey = cellKey(nx, nz);
      // 流れの先が水の流れか、流れの終わりの次のマスの回収口なら進む
      const next = this.water.get(nextKey);
      const collector = this.collectorAt(nx, nz);
      if (!next && !collector) continue;
      if (this.factory.walls.blocksFlow(x, z, nx, nz, flow.y)) continue;
      const target = this.piles.get(nextKey);
      if (target && target.item !== pile.item) continue;
      const stack = this.data.stackSize(pile.item) || 64;
      const put = Math.min(pile.count, stack - (target?.count ?? 0));
      if (put <= 0) continue;
      if (target) target.count += put;
      else this.piles.set(nextKey, { item: pile.item, count: put, y: pile.y, born: this.game.loop.tickCount });
      pile.count -= put;
      if (pile.count <= 0) this.piles.delete(key);
      movedKeys.add(nextKey);
      moved = true;
    }
    if (moved) this.pileVersion += 1;
  }

  collectorAt(x, z) {
    const floor = this.floorAt(x, z);
    const building = this.objectAt(x, z, floor?.y ?? this.factory.groundTop(x, z));
    return building && this.data.buildings.get(building.typeId)?.kind === 'collector' ? building : null;
  }

  /* ------------------------------------------------------------ */
  /* 信号回路                                                       */
  /* ------------------------------------------------------------ */
  /** 信号の部品をマスに登録し直す（置いた・撤去したときだけ） */
  indexParts() {
    this.partsVersion = this.version;
    const wires = new Map();
    const transformers = [];
    const repeaters = [];
    const dispensers = [];
    const collectors = [];
    const troughs = [];
    /** スプリンクラーのID → 給水ホースでつないだ給水口か水源 */
    this.hoseSourceOf = new Map();
    for (const building of this.factory.buildings.values()) {
      const def = this.data.buildings.get(building.typeId);
      switch (def?.kind) {
        case 'signal_wire': {
          // 上の階と下の階の銅線が同じマスに重なることがあるので、マスごとに並べる
          const key = cellKey(building.x, building.z);
          if (wires.has(key)) wires.get(key).push(building);
          else wires.set(key, [building]);
          break;
        }
        case 'transformer': transformers.push(building); break;
        case 'repeater': repeaters.push(building); break;
        case 'dispenser': dispensers.push(building); break;
        case 'collector': collectors.push(building); break;
        case 'water_trough': troughs.push(building); break;
        case 'wire': {
          if (!def.hose) break;
          const ends = building.ends.map((id) => this.factory.buildings.get(id));
          const source = ends.find((end) => isHoseSourceDef(this.data.buildings.get(end?.typeId)));
          const sprinkler = ends.find((end) => end !== source);
          if (source && sprinkler) this.hoseSourceOf.set(sprinkler.id, source);
          break;
        }
        default: break;
      }
    }
    this.wires = wires;
    this.transformers = transformers;
    this.repeaters = repeaters;
    this.dispensers = dispensers;
    this.collectors = collectors;
    this.troughs = troughs;
  }

  frontCell(building) {
    const def = this.data.buildings.get(building.typeId);
    return localToWorldCell(def, building, 0, -1);
  }

  backCell(building) {
    const def = this.data.buildings.get(building.typeId);
    return localToWorldCell(def, building, 0, def.size.depth);
  }

  /** そのマスの銅線のうち、高さ y の物とつながる物（段差は1段まで。2026-12-30 ユーザー決定） */
  wiresAt(x, z, y) {
    return (this.wires?.get(cellKey(x, z)) ?? []).filter((wire) => Math.abs((wire.y ?? 0) - (y ?? 0)) <= 1);
  }

  /** 変圧器の出力（モード: on / off / pulse） */
  transformerOutput(building) {
    building.wantsPower = true;
    if (!building.powered) return 0;
    const mode = building.mode ?? 'on';
    if (mode === 'off') return 0;
    if (mode === 'pulse') {
      const period = Math.max(1, building.pulseSeconds ?? 60);
      const t = (this.game.loop.tickCount / this.tps) % period;
      return t < 0.5 ? 15 : 0;
    }
    return 15;
  }

  circuitStep() {
    if (this.partsVersion !== this.version) this.indexParts();
    const strength = new Map();
    const queue = [];
    const inject = (x, z, y, value) => {
      for (const wire of this.wiresAt(x, z, y)) {
        if ((strength.get(wire.id) ?? 0) >= value) continue;
        strength.set(wire.id, value);
        queue.push([wire, value]);
      }
    };
    /** 部品から直接信号が入るマス "x,z" → 部品の高さの並び */
    const direct = new Map();
    const emit = (part, value) => {
      const front = this.frontCell(part);
      inject(front.x, front.z, part.y, value);
      const key = cellKey(front.x, front.z);
      direct.set(key, [...(direct.get(key) ?? []), part.y ?? 0]);
    };
    const directAt = (x, z, y) => (direct.get(cellKey(x, z)) ?? []).some((from) => Math.abs(from - (y ?? 0)) <= 1);
    const wireOnAt = (x, z, y) => this.wiresAt(x, z, y).some((wire) => strength.has(wire.id));
    for (const building of this.transformers) {
      const out = this.transformerOutput(building);
      building.signal = out;
      if (out > 0) emit(building, out);
    }
    for (const building of this.repeaters) if (building.output) emit(building, 15);
    while (queue.length) {
      const [wire, value] = queue.shift();
      if (value <= 1) continue;
      for (const [dx, dz] of DIRS4) inject(wire.x + dx, wire.z + dz, wire.y, value - 1);
    }
    const changed = strength.size !== this.wireStrength.size || [...strength].some(([key, value]) => this.wireStrength.get(key) !== value);
    this.wireStrength = strength;
    if (changed) this.wireVersion += 1;
    for (const stack of this.wires.values()) for (const wire of stack) wire.signal = strength.get(wire.id) ?? 0;

    /** マスに信号が入っているか: 隣の銅線が1以上か、部品から直接 */
    const poweredCell = ({ x, z, y }) => directAt(x, z, y) || DIRS4.some(([dx, dz]) => wireOnAt(x + dx, z + dz, y));
    // 中継器: 後ろのマスに信号があれば、遅れの後に正面へ 15
    for (const building of this.repeaters) {
      const back = this.backCell(building);
      const input = wireOnAt(back.x, back.z, building.y) || directAt(back.x, back.z, building.y);
      const delay = building.delay ?? 1;
      building.history = building.history ?? [];
      building.history.push(input);
      while (building.history.length > delay) building.history.shift();
      const output = building.history.length >= delay ? building.history[0] : false;
      if (output !== Boolean(building.output)) {
        building.output = output;
        this.wireVersion += 1;
      }
      building.signal = building.output ? 15 : 0;
    }
    for (const building of this.dispensers) {
      const on = poweredCell(building);
      building.signal = on ? 15 : 0;
      if (on && !building.wasOn) this.fireDispenser(building);
      if (!on && building.flowing) {
        building.flowing = false;
        this.waterDirty = true;
      }
      building.wasOn = on;
    }
    for (const building of this.collectors) building.signal = poweredCell(building) ? 15 : 0;
  }

  /** 投入機: 信号がオンになった瞬間に中の品物を正面に使う */
  fireDispenser(building) {
    const held = building.held;
    if (!held?.amount) return;
    const front = this.frontCell(building);
    const use = () => {
      held.amount -= 1;
      if (held.amount <= 0) building.held = null;
    };
    const item = held.item;
    if (item === 'packaged_water') {
      building.flowing = true;
      this.waterDirty = true;
      use();
      this.game.events.emit('farm:water', { building });
      return;
    }
    if (FERTILIZERS[item]) {
      if (this.fertilize(front.x, front.z, item)) use();
      return;
    }
    if (PLANTABLE[item] && this.plant(front.x, front.z, item, 1)) {
      use();
      return;
    }
    const animal = this.animals.animalInCell(front.x, front.z);
    if (animal && this.animals.feed(animal, item)) {
      use();
      return;
    }
    // その他の品物（植えられない・食べない）は正面に落とす
    if (this.dropItem(front.x, front.z, item, 1) === 0) use();
  }

  /** ベルトから投入機へ入れられるか */
  dispenserCanAccept(building, item) {
    const stack = this.data.stackSize(item) || 64;
    if (!building.held) return true;
    return building.held.item === item && building.held.amount < stack;
  }

  dispenserInsert(building, item, amount = 1) {
    if (!building.held) building.held = { item, amount: 0 };
    building.held.amount += amount;
  }

  /** 回収口: 上の山を拾って出口の置き場（output）へ。信号が入っている間は止まる */
  collectStep() {
    for (const building of this.collectors ?? []) {
      if (building.signal > 0) continue;
      const key = cellKey(building.x, building.z);
      const pile = this.piles.get(key);
      if (!pile) continue;
      const out = building.output;
      if (out && out.item !== pile.item) continue;
      const stack = this.data.stackSize(pile.item) || 64;
      const take = Math.min(pile.count, stack - (out?.amount ?? 0));
      if (take <= 0) continue;
      building.output = { item: pile.item, amount: (out?.amount ?? 0) + take };
      pile.count -= take;
      if (pile.count <= 0) this.piles.delete(key);
      this.pileVersion += 1;
    }
  }

  /* ------------------------------------------------------------ */
  /* 毎Tick                                                         */
  /* ------------------------------------------------------------ */
  tick() {
    if (this.partsVersion !== this.version) this.indexParts();
    this.tickCounter += 1;
    const circuitEvery = Math.max(1, Math.round(this.config.circuitTickSeconds * this.tps));
    if (this.tickCounter % circuitEvery === 0) {
      this.circuitStep();
      this.collectStep();
    }
    if (this.waterDirty) this.rebuildWater();
    this.animals.tick(1 / this.tps);
    if (this.tickCounter % this.tps !== 0) return;
    // 1秒ごと
    this.growStep(1);
    if (this.tickCounter % (this.tps * 10) === 0) this.drinkStep(10);
    this.flowStep();
    const now = this.game.loop.tickCount;
    const life = this.config.pileLifeSeconds * this.tps;
    let expired = false;
    for (const [key, pile] of this.piles) {
      if (now - pile.born > life) {
        this.piles.delete(key);
        expired = true;
      }
    }
    if (expired) this.pileVersion += 1;
    if (!this.game.driving && !this.game.riding) this.pickupNear(this.game.player.position);
  }

  growStep(seconds) {
    if (!this.crops.size) return;
    let changed = false;
    for (const [key, entry] of this.crops) {
      if (this.isMature(entry)) continue;
      // 水の判定は10秒ごとに覚え直す
      if (entry.wetCheck === undefined || this.tickCounter - entry.wetCheck > this.tps * 10) {
        const [x, z] = parseKey(key);
        entry.wet = this.hydrated(x, z);
        entry.wetCheck = this.tickCounter;
      }
      const before = this.stageOf(entry);
      entry.growth = Math.min(this.config.growSeconds, entry.growth + (seconds * (entry.wet ? 1 : 0.5)) / (entry.speed ? FERTILIZER_TIME_FACTOR : 1));
      if (this.stageOf(entry) !== before || this.isMature(entry)) changed = true;
    }
    if (changed) this.version += 1;
  }

  /* ------------------------------------------------------------ */
  /* セーブ                                                         */
  /* ------------------------------------------------------------ */
  toJSON() {
    return {
      crops: [...this.crops].map(([key, entry]) => [key, entry.crop, Math.round(entry.growth), ...(entry.speed || entry.yield ? [(entry.speed ? 1 : 0) + (entry.yield ? 2 : 0)] : [])]),
      tilled: [...this.tilled],
      piles: [...this.piles].map(([key, pile]) => [key, pile.item, pile.count, pile.y, pile.born]),
      animals: this.animals.toJSON(),
    };
  }

  loadFrom(saved) {
    this.reset();
    // 耕す仕組み（2026-12-23）より前のセーブは、置いてある畑を全部耕したことにする
    this.tilled = new Set(saved?.tilled ?? this.fieldCells());
    this.game.renderer.foundations.markDirty();
    if (!saved) {
      // 農場の仕組みより前のセーブ: 近くに家畜の群れを置く
      this.animals.spawnInitialHerds(this.game.player.position);
      return;
    }
    // 4つ目は肥料の印（1 = 速度、2 = 収穫量、3 = 両方）。無ければ肥料なし
    for (const [key, crop, growth, fed = 0] of saved.crops ?? []) if (CROPS[crop]) this.crops.set(key, { crop, growth, speed: Boolean(fed & 1), yield: Boolean(fed & 2) });
    for (const [key, item, count, y, born] of saved.piles ?? []) if (this.data.items.has(item)) this.piles.set(key, { item, count, y, born: born ?? 0 });
    this.animals.loadFrom(saved.animals ?? []);
    this.version += 1;
    this.pileVersion += 1;
  }
}
