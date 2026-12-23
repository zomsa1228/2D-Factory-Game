/**
 * rail.js
 * 鉄道と貨物輸送（仕様18、14-3）。
 *
 * 仕様で決まっていること:
 *   - 大量輸送のための物流。貨物駅・貨物プラットフォームがある。
 *   - コンテナを貨車に積み、コンテナ単位で運ぶ。トラックと列車の間でコンテナを受け渡せる。
 * 仕様で未確定（ここでは仮の作り）:
 *   - 線路: 地面のセルに置く。上下左右の隣の線路と自動でつながる（分岐も可）。
 *   - 信号（2026-12-16 ユーザー決定「閉塞方式。区間が埋まっていれば迂回できるなら迂回」）: 鉄道信号（rail_signal）を線路の横に置くと、
 *     その隣の線路のマスが区間（閉塞）の境目になる。境目で区切られた線路のひとつながりが1つの区間。
 *     自動運転の列車は、ほかの列車がいる区間には入らず手前で止まり、別の道で行けるならその道へ迂回する（行けなければ待つ）。
 *     信号が1つもない線路のつながりは今までどおり（列車どうしはすり抜ける）。手動運転の列車は信号を守らないが、区間はふさぐ。
 *   - 列車制御: 自動運転は路線（lines.js）の項目を上から順に回る。駅での動作と停車条件（秒数・満載まで・空になるまで）は項目ごと。
 *     折り返しは路線の「スイッチバック」の項目がある駅だけ（仕様 #669。駅でない場所では折り返さない）。両端に動力車が要る。
 *   - 貨車: 1両にコンテナ1個。機関車1両＋貨車1〜4両。
 *   - 貨物プラットフォーム: コンテナを2個まで置ける。「積む（台→貨車）」か「降ろす（貨車→台）」を設定。
 *     列車が近くの駅に止まっている間、隣の線路にいる貨車とコンテナをやり取りする。
 *     トラックは近くのプラットフォームとコンテナをやり取りできる。
 *   - 電力（2026-11-27 ユーザー指定）: 電力網につないだ駅から、その駅につながる線路全体に電気が届く。
 *     電気が届いていない線路（または電力不足）では列車は走らない。消費は config.rail.powerMW*。
 *   - 旅客列車（2026-12-03 ユーザー要望）: 人の移動用。貨物は積めず、線路の電気ではなく燃料（トラックと同じ表）で走る。
 *     train.kind = 'passenger'。客車は wagons（{ passenger: true }）。止まった駅の燃料置き場（旅客駅）から自動で給油する。
 *     性能は config.rail.passenger。プレイヤーは停車中に乗り降りできる（main.js の boardTrain / exitTrain）。
 *   - 線路一体型のターミナル（2026-12-03 ユーザー「駅は貨物ターミナルと旅客ターミナルのみ。線路が最初から駅にセット」）:
 *     ターミナル自身の線路のセル（building.trackCells）が停車位置。列車はターミナルの線路の奥まで入って止まる。
 *     貨物ターミナルはコンテナ置き場を持ち、中に止まった貨車とコンテナごと受け渡しする。
 *   - 編成（2026-12-03 ユーザー「列車は編成を決めたい」）: wagons は機関車のうしろの車両の並び。
 *     type 'container'（貨車。コンテナ1個をそのまま載せる）/ 'coach'（客車）。種類は混ぜられる。最大 config.rail.maxCars 両。
 *   - 幅2の線路（2026-12-05 ユーザー「線路幅2マス、駅と車両も合わせる」）: train.gauge = 2。線路は 2×2 の区画ごとに
 *     factory.railAt2（粗い格子 = 世界座標 / 2）に登録し、列車の軌跡・経路もこの粗い格子で数える（this.s = 2）。
 *     車両は 2×4。先頭車（蒸気・ディーゼル・電気機関車＝train.power）を建ててから、後ろにコンテナ車・タンク車（貨物列車）か
 *     客車（旅客列車）を1両ずつつなぐ。貨物と旅客は混ぜられない。コンテナ車はコンテナ2個（cargo と cargo2）。
 *     動力: steam = 品物の燃料（石炭）、diesel = 液体燃料（train.fluidFuel, m³）、electric = 電化線路で電気が届くときだけ。
 *     駅（4×8）は全部電気が要る。旅客駅・貨物駅（ベルト・パイプで中身を入れ出し）・コンテナターミナル（コンテナごと）。
 *     幅1の線路・車両・駅（古いセーブ）は今までどおり this.s = 1 で動く。
 */
export const isCoach = (wagon) => wagon?.type === 'coach' || Boolean(wagon?.passenger);
/** 後ろ側の動力車（2026-12-03 ユーザー指定「気動車-客車-客車-気動車」: 両端に運転台があり、向きを変えずに前後へ走れる） */
export const isPower = (wagon) => wagon?.type === 'power';
/** コンテナを載せる貨車か */
export const isContainerWagon = (wagon) => !isCoach(wagon) && !isPower(wagon);

/** 機関車から遠い端の車両（最後尾） */
export const farEndWagon = (train) => (train.reversed ? train.wagons[0] : train.wagons[train.wagons.length - 1]);
/**
 * 逆向きにも走れるか（2026-12-05 ユーザー「双方向で動かしたい場合、反対側にも気動車がいる」）。
 * 幅2の列車は最後尾に後ろ向きの動力車がいるときだけ折り返せる。幅1（古いセーブ）は今までどおり
 */
export const canRunBothWays = (train) => train.gauge !== 2 || isPower(farEndWagon(train));

/** 機関車から遠い端の動力車の手前に車両を足す（動力車がなければ最後に） */
export function insertWagon(train, wagon) {
  const wagons = train.wagons;
  if (!train.reversed) {
    if (isPower(wagons[wagons.length - 1])) wagons.splice(wagons.length - 1, 0, wagon);
    else wagons.push(wagon);
  } else if (isPower(wagons[0])) wagons.splice(1, 0, wagon);
  else wagons.unshift(wagon);
}
import { exchangeContainer } from './containerSwap.js';
import { footprintCenter, rotatedSize } from '../world/buildGrid.js';
import { railConnected, railHeightAt } from '../world/railSlope.js';
import { buildRailCurves, smoothOnCurve } from '../world/railCurves.js';

const NEIGHBORS = [
  { x: 0, z: -1 },
  { x: -1, z: 0 },
  { x: 0, z: 1 },
  { x: 1, z: 0 },
];

const key = (x, z) => `${x},${z}`;

/** 列車を受け取って、その列車の線路の幅（this.s）で動く入口 */
const GAUGED = ['occupiedCells', 'blockedIndex', 'busyCells', 'claimBlock', 'tickTrain', 'carPose', 'pointBehind', 'reverseTrain', 'stationAtHead', 'transferAtStation', 'pickNext', 'updateTrainPower', 'refuelFromStation', 'trainCellAt'];

export class RailSystem {
  constructor(game) {
    this.game = game;
    this.data = game.data;
    this.config = game.data.config.rail;
    /** 列車ID → 状態 */
    this.trains = new Map();
    this.nextId = 1;
    /** いま扱っている線路の幅（1 = 旧・幅1、2 = 幅2。粗い格子の1マス = 世界の s ブロック） */
    this.s = 1;
    for (const name of GAUGED) {
      const fn = this[name].bind(this);
      this[name] = (train, ...rest) => {
        const prev = this.s;
        this.s = train?.gauge ?? 1;
        try {
          return fn(train, ...rest);
        } finally {
          this.s = prev;
        }
      };
    }
  }

  get wide() {
    return this.config.wide ?? {};
  }

  /** 線路の網（幅で別） */
  get railMap() {
    return this.s === 2 ? this.factory.railAt2 : this.factory.railAt;
  }

  /** 車両の間隔（粗い格子のマス） */
  get spacing() {
    return this.s === 2 ? this.wide.carSpacing ?? 2.2 : this.config.carSpacing;
  }

  get trailLength() {
    return this.s === 2 ? this.wide.trailCells ?? 24 : this.config.trailCells;
  }

  /** 世界座標の (x, z) に幅 gauge の線路があるか */
  isRailWorld(x, z, gauge = 1) {
    if (gauge === 2) return this.factory.railAt2.has(`${Math.floor(x / 2)},${Math.floor(z / 2)}`);
    return this.factory.railAt.has(`${x},${z}`);
  }

  /** 幅 gauge の線路の、世界座標の点 (x, z) の高さ */
  railLevelGauge(x, z, gauge = 1) {
    const prev = this.s;
    this.s = gauge;
    try {
      return this.railLevel(x, z);
    } finally {
      this.s = prev;
    }
  }

  get factory() {
    return this.game.factory;
  }

  /* ---------------- 線路 ---------------- */
  isRail(x, z) {
    return this.railMap.has(`${x},${z}`);
  }

  /** セルの線路の高さ（線路がなければ undefined）。斜面の判定に使う */
  railCellLevel = (x, z) => {
    const id = this.railMap.get(`${x},${z}`);
    return id ? this.factory.buildings.get(id)?.y ?? 0 : undefined;
  };

  /** 点 (x, z) の線路の上面の高さ（斜面は1段ぶん傾く。線路がなければ地面） */
  railLevel(x, z) {
    const s = this.s;
    const cx = Math.floor(x / s);
    const cz = Math.floor(z / s);
    return railHeightAt(this.railCellLevel, cx, cz, x / s, z / s) ?? this.factory.groundLevel(Math.floor(x), Math.floor(z));
  }

  /** つながっている隣の線路。1段の段差は斜面でつながる（railSlope.js） */
  railNeighbors(x, z) {
    return NEIGHBORS.map((d) => ({ x: x + d.x, z: z + d.z })).filter((cell) => railConnected(this.railCellLevel, x, z, cell.x, cell.z));
  }

  /** 駅の隣にある線路のセル（列車が止まる場所） */
  stopCells(station) {
    if (this.s === 2) return station.trackCells2 ?? [];
    if (station.trackCells) return station.trackCells;
    const def = this.data.buildings.get(station.typeId);
    const size = rotatedSize(def.size, station.rotation);
    const cells = [];
    for (let x = station.x - 1; x <= station.x + size.width; x += 1) {
      for (let z = station.z - 1; z <= station.z + size.depth; z += 1) {
        const inside = x >= station.x && x < station.x + size.width && z >= station.z && z < station.z + size.depth;
        const corner = (x === station.x - 1 || x === station.x + size.width) && (z === station.z - 1 || z === station.z + size.depth);
        if (!inside && !corner && this.isRail(x, z)) cells.push({ x, z });
      }
    }
    return cells;
  }

  stations(all = false) {
    // 貨物駅と旅客駅（どちらの列車も止まれる）。いまの線路の幅の駅だけ
    return [...this.factory.buildings.values()].filter((building) => {
      const def = this.data.buildings.get(building.typeId);
      return def?.kind === 'station' && (all || (def.gauge ?? 1) === this.s);
    });
  }

  /** 幅優先探索で、from から goals のどれかまでの経路（from を含まない）。avoid のセルには最初の一歩で入らない */
  findRoute(from, goals, avoid = null, forbid = null) {
    const goalKeys = new Set(goals.map((cell) => key(cell.x, cell.z)));
    if (goalKeys.has(key(from.x, from.z))) return [];
    const previous = new Map([[key(from.x, from.z), null]]);
    const queue = [from];
    let found = null;
    const limit = this.config.maxSearchCells;
    while (queue.length && previous.size < limit) {
      const cell = queue.shift();
      for (const next of this.railNeighbors(cell.x, cell.z)) {
        const k = key(next.x, next.z);
        if (previous.has(k)) continue;
        if (cell === from && avoid && next.x === avoid.x && next.z === avoid.z) continue;
        if (forbid?.has(k) && !goalKeys.has(k)) continue; // 信号: ほかの列車がいる区間は通らない
        previous.set(k, cell);
        if (goalKeys.has(k)) {
          found = next;
          queue.length = 0;
          break;
        }
        queue.push(next);
      }
    }
    if (!found) return null;
    const route = [];
    for (let cell = found; cell && !(cell.x === from.x && cell.z === from.z); cell = previous.get(key(cell.x, cell.z))) route.unshift({ x: cell.x, z: cell.z });
    return route;
  }

  /* ---------------- 信号と区間（閉塞、2026-12-16） ---------------- */
  /** 鉄道信号が区切る線路のマス（いまの線路の幅の粗い格子）。信号の隣の線路のマス */
  signalCells() {
    const cells = new Set();
    for (const building of this.factory.buildings.values()) {
      if (this.data.buildings.get(building.typeId)?.kind !== 'rail_signal') continue;
      building.railCells ??= {};
      building.railCells[this.s] = null;
      for (const d of NEIGHBORS) {
        const wx = building.x + d.x;
        const wz = building.z + d.z;
        const cx = this.s === 2 ? Math.floor(wx / 2) : wx;
        const cz = this.s === 2 ? Math.floor(wz / 2) : wz;
        if (!this.railMap.has(key(cx, cz))) continue;
        cells.add(key(cx, cz));
        building.railCells[this.s] = { x: cx, z: cz };
        break;
      }
    }
    return cells;
  }

  /**
   * 区間（閉塞）の表。blockOf: 線路のマス → 区間番号（信号が1つもないつながりの線路は入らない）、
   * cellsOf: 区間番号 → マスの一覧。線路・信号が変わったときだけ作り直す
   */
  railBlocks() {
    const signature = `${this.s}|${this.railMap.size}|${this.factory.buildings.size}|${this.factory.layoutVersion ?? 0}`;
    this.blockCache ??= {};
    const cached = this.blockCache[this.s];
    if (cached && cached.signature === signature) return cached;
    const signals = this.signalCells();
    const blockOf = new Map();
    const cellsOf = new Map();
    let next = 0;
    if (signals.size) {
      for (const cellKey of this.railMap.keys()) {
        if (blockOf.has(cellKey) || signals.has(cellKey)) continue;
        const [sx, sz] = cellKey.split(',').map(Number);
        const id = next;
        next += 1;
        const cells = [];
        const queue = [{ x: sx, z: sz }];
        blockOf.set(cellKey, id);
        let touchesSignal = false;
        while (queue.length) {
          const cell = queue.pop();
          cells.push(key(cell.x, cell.z));
          for (const near of this.railNeighbors(cell.x, cell.z)) {
            const k = key(near.x, near.z);
            if (signals.has(k)) {
              touchesSignal = true;
              continue;
            }
            if (blockOf.has(k)) continue;
            blockOf.set(k, id);
            queue.push(near);
          }
        }
        // 信号に接していないつながり（信号の無い線路網）は区間にしない（今までどおりすり抜ける）
        if (!touchesSignal) for (const k of cells) blockOf.delete(k);
        else cellsOf.set(id, cells);
      }
    }
    this.blockCache[this.s] = { signature, blockOf, cellsOf, signals };
    return this.blockCache[this.s];
  }

  /** 列車が実際にふさいでいる線路のマス（先頭から車両の長さぶん＋入りかけのマス） */
  occupiedCells(train) {
    const occupied = Math.min(train.trail.length, Math.ceil((train.wagons.length + 1) * this.spacing) + 1);
    const cells = train.trail.slice(0, occupied);
    if (train.route?.length && train.progress > 0) cells.unshift(train.route[0]);
    return cells;
  }

  /** 区間 → いる列車（幅ごと）。毎Tickの最初に作り、列車が新しい区間に入ったらその場で書き足す */
  updateBlockOwners() {
    this.blockOwners = {};
    for (const gauge of [1, 2]) {
      const prev = this.s;
      this.s = gauge;
      try {
        const { blockOf, cellsOf } = this.railBlocks();
        const owners = new Map();
        if (cellsOf.size) {
          for (const train of this.trains.values()) {
            if ((train.gauge ?? 1) !== gauge) continue;
            for (const cell of this.occupiedCells(train)) {
              const block = blockOf.get(key(cell.x, cell.z));
              if (block === undefined) continue;
              if (!owners.has(block)) owners.set(block, new Set());
              owners.get(block).add(train.id);
            }
          }
        }
        this.blockOwners[gauge] = owners;
        // 信号機のランプ: 先の区間（信号の隣の区間のどれか）に列車がいれば赤
        for (const building of this.factory.buildings.values()) {
          const c = building.railCells?.[gauge];
          if (!c || this.data.buildings.get(building.typeId)?.kind !== 'rail_signal') continue;
          const busy = this.railNeighbors(c.x, c.z).some((near) => owners.has(blockOf.get(key(near.x, near.z))));
          building.railAspect = busy ? 'stop' : 'clear';
        }
      } finally {
        this.s = prev;
      }
    }
  }

  /**
   * 経路の先で、ほかの列車がいる区間に入る最初の位置（route の添え字）。無ければ -1。
   * いま自分がいる区間はそのまま進める
   */
  blockedIndex(train) {
    const { blockOf } = this.railBlocks();
    const owners = this.blockOwners?.[train.gauge ?? 1];
    if (!owners?.size || !train.route?.length) return -1;
    const own = new Set(this.occupiedCells(train).map((cell) => blockOf.get(key(cell.x, cell.z))).filter((block) => block !== undefined));
    for (let i = 0; i < train.route.length; i += 1) {
      const block = blockOf.get(key(train.route[i].x, train.route[i].z));
      if (block === undefined || own.has(block)) continue;
      const users = owners.get(block);
      if (users && [...users].some((id) => id !== train.id)) return i;
    }
    return -1;
  }

  /** ほかの列車がいる区間のマス（迂回の経路探索で通らない所） */
  busyCells(train) {
    const { blockOf, cellsOf } = this.railBlocks();
    const owners = this.blockOwners?.[train.gauge ?? 1];
    const own = new Set(this.occupiedCells(train).map((cell) => blockOf.get(key(cell.x, cell.z))));
    const cells = new Set();
    for (const [block, users] of owners ?? []) {
      if (own.has(block) || ![...users].some((id) => id !== train.id)) continue;
      for (const k of cellsOf.get(block) ?? []) cells.add(k);
    }
    return cells;
  }

  /** 列車の先頭が入った区間を、その場で「いる」にする（同じTickで別の列車が入らないように） */
  claimBlock(train, cell) {
    const { blockOf } = this.railBlocks();
    const block = blockOf.get(key(cell.x, cell.z));
    const owners = this.blockOwners?.[train.gauge ?? 1];
    if (block === undefined || !owners) return;
    if (!owners.has(block)) owners.set(block, new Set());
    owners.get(block).add(train.id);
  }

  /* ---------------- 線路への送電 ---------------- */
  /** つながっている線路ごとに番号を付ける（線路や駅が変わったときと、2秒ごとに作り直す） */
  railGroups() {
    const stations = this.stations();
    const signature = `${this.s}|${this.railMap.size}|${stations.map((station) => station.id).join(',')}`;
    this.groupCache ??= {};
    const cached = this.groupCache[this.s];
    if (cached && cached.signature === signature && (this.game.loop?.tickCount ?? 0) - cached.tick < this.game.factory.tps * 2) return cached;
    // 電化区間（2026-12-03 ユーザー指定「電気は電線付きの線路で引かれている電化区間のみ」）:
    // 電化線路と、送電するターミナル（railPower）の線路だけをつなげてグループにする。ふつうの線路には電気が来ない
    const groupOf = new Map();
    let next = 0;
    const electric = (cellKey) => this.isElectricCell(cellKey);
    for (const cellKey of this.railMap.keys()) {
      if (groupOf.has(cellKey) || !electric(cellKey)) continue;
      const id = next;
      next += 1;
      const [sx, sz] = cellKey.split(',').map(Number);
      const queue = [{ x: sx, z: sz }];
      groupOf.set(cellKey, id);
      while (queue.length) {
        const cell = queue.pop();
        for (const near of this.railNeighbors(cell.x, cell.z)) {
          const k = key(near.x, near.z);
          if (groupOf.has(k) || !electric(k)) continue;
          groupOf.set(k, id);
          queue.push(near);
        }
      }
    }
    // 駅 → 隣の線路のグループ
    const stationsOf = new Map();
    for (const station of stations) {
      if (!this.data.buildings.get(station.typeId)?.railPower) continue;
      for (const group of new Set(this.stopCells(station).map((cell) => groupOf.get(key(cell.x, cell.z))))) {
        if (group === undefined) continue;
        if (!stationsOf.has(group)) stationsOf.set(group, []);
        stationsOf.get(group).push(station);
      }
    }
    this.groupCache[this.s] = { signature, groupOf, stationsOf, tick: this.game.loop?.tickCount ?? 0 };
    return this.groupCache[this.s];
  }

  /** 電化されたセルか（電化線路、または送電するターミナルの線路） */
  isElectricCell(cellKey) {
    const building = this.factory.buildings.get(this.railMap.get(cellKey));
    if (!building) return false;
    if (building.typeId === 'electric_rail' || building.typeId === 'electric_wide_rail') return true;
    return Boolean((building.trackCells || building.trackCells2) && this.data.buildings.get(building.typeId)?.railPower);
  }

  /** 線路のセルに電気を送っている駅（電力網につながっている駅だけ） */
  feedersAt(cell) {
    if (!cell) return [];
    const groups = this.railGroups();
    const group = groups.groupOf.get(key(cell.x, cell.z));
    const power = this.factory.power;
    return (groups.stationsOf.get(group) ?? []).filter((station) => power.networkOf.has(station.id));
  }

  /** そのセルの線路に電気が来ているか */
  isElectrified(cell) {
    return this.feedersAt(cell).some((station) => station.powered);
  }

  /** 列車の電力: 使う量を駅に割り振り、走れるかを返す */
  /**
   * 動力（2026-12-03 ユーザー指定）: 貨物列車も旅客列車も、電化区間で電気が来ていれば電気で走る。
   * 電化されていない線路（または電力不足）では燃料で走る。どちらもなければ止まる。
   * train.powerSource = 'electric' | 'fuel' | null
   */
  updateTrainPower(train) {
    if (train.gauge === 2) return this.updateWidePower(train);
    const feeders = this.feedersAt(train.trail[0]);
    const moving = train.state === 'run' && (train.route?.length ?? 0) > 0;
    const demand = !train.auto && !train.control ? 0 : (moving || (train.control && train.speed > 0.05)) ? this.config.powerMWRunning : this.config.powerMWIdle;
    if (feeders.length && feeders.some((station) => station.powered)) {
      for (const station of feeders) station.railDemandMW = (station.railDemandMW ?? 0) + demand / feeders.length;
      train.powerMW = demand;
      train.powerSource = 'electric';
      train.powerState = 'on';
      return true;
    }
    train.powerMW = 0;
    if (this.hasFuel(train)) {
      train.powerSource = 'fuel';
      train.powerState = 'on';
      return true;
    }
    train.powerSource = null;
    train.powerState = feeders.length ? 'shortage' : 'nofuel';
    return false;
  }

  /** 幅2の列車の動力（2026-12-05）: 機関車の種類で決まる。電気は電化線路で電気が届くときだけ、蒸気・ディーゼルは燃料 */
  updateWidePower(train) {
    const moving = train.state === 'run' && (train.route?.length ?? 0) > 0;
    if (train.power === 'electric') {
      const spec = this.wide.electric ?? {};
      const feeders = this.feedersAt(train.trail[0]);
      const demand = !train.auto && !train.control ? 0 : (moving || (train.control && train.speed > 0.05)) ? spec.powerMWRunning ?? 110 : spec.powerMWIdle ?? 20;
      if (feeders.length && feeders.some((station) => station.powered)) {
        for (const station of feeders) station.railDemandMW = (station.railDemandMW ?? 0) + demand / feeders.length;
        train.powerMW = demand;
        train.powerSource = 'electric';
        train.powerState = 'on';
        return true;
      }
      train.powerMW = 0;
      train.powerSource = null;
      train.powerState = feeders.length ? 'shortage' : 'noline';
      return false;
    }
    train.powerMW = 0;
    if (this.hasFuel(train)) {
      train.powerSource = 'fuel';
      train.powerState = 'on';
      return true;
    }
    train.powerSource = null;
    train.powerState = 'nofuel';
    return false;
  }

  /* ---------------- 旅客列車の燃料（トラックと同じきまり） ---------------- */
  get passengerSpec() {
    return this.config.passenger ?? {};
  }

  /** 走りの性能（旅客列車は config.rail.passenger で上書き） */
  motionOf(train) {
    if (train.gauge === 2) {
      // 幅2: 機関車の種類で性能が決まる。車両が多いほど加速が落ちる（蒸気ほど大きく）
      const spec = this.wide[train.power ?? 'steam'] ?? {};
      const accel = (spec.accel ?? 2) * Math.max(0.3, 1 - (spec.perCarAccelLoss ?? 0) * train.wagons.length);
      return { ...this.config, dwellSeconds: this.wide.dwellSeconds ?? 10, transferSeconds: this.wide.transferSeconds ?? 1, ...spec, accel };
    }
    if (train.kind !== 'passenger') return this.config; // 燃料で走るときは config.rail.fuelMW
    return { ...this.config, ...this.passengerSpec };
  }

  /** 燃料の表（幅2の蒸気機関車は wide.steam.fuels） */
  fuelTable(train) {
    if (train?.gauge === 2) return this.wide.steam?.fuels ?? [];
    return this.passengerSpec.fuels ?? [];
  }

  fuelEnergyOf(item, train = null) {
    return this.fuelTable(train).find((entry) => entry.item === item)?.energyMJ ?? 0;
  }

  fuelCapacity(item, train = null) {
    return this.data.stackSize(item) * ((train?.gauge === 2 ? this.wide.steam?.fuelSlots : this.passengerSpec.fuelSlots) ?? 1);
  }

  /** ディーゼル機関車の液体燃料 1 m³ の熱量 */
  fluidEnergyOf(item) {
    return (this.wide.diesel?.fluidFuels ?? []).find((entry) => entry.item === item)?.energyMJ ?? 0;
  }

  hasFuel(train) {
    if (train.gauge === 2 && train.power === 'diesel') return (train.fuelEnergy ?? 0) > 0 || (train.fluidFuel?.amount ?? 0) > 1e-6;
    if (train.gauge === 2 && train.power === 'electric') return false;
    return (train.fuelEnergy ?? 0) > 0 || (train.fuel?.amount ?? 0) > 0;
  }

  fuelSpaceFor(train, item) {
    if (train.gauge === 2 && train.power === 'diesel') {
      // パック燃料（品物）は1つ = 1 m³ として入れる
      const fluid = this.wide.diesel?.packs?.[item] ?? item;
      if (!this.fluidEnergyOf(fluid)) return 0;
      if (train.fluidFuel && train.fluidFuel.item !== fluid && train.fluidFuel.amount > 1e-6) return 0;
      return Math.max(0, Math.floor((this.wide.diesel?.tankCapacity ?? 100) - (train.fluidFuel?.amount ?? 0)));
    }
    if (train.gauge === 2 && train.power === 'electric') return 0;
    if (!this.fuelEnergyOf(item, train)) return 0;
    if (train.fuel && train.fuel.item !== item) return 0;
    return Math.max(0, this.fuelCapacity(item, train) - (train.fuel?.amount ?? 0));
  }

  addFuel(train, item, amount) {
    const put = Math.min(amount, this.fuelSpaceFor(train, item));
    if (put <= 0) return 0;
    if (train.gauge === 2 && train.power === 'diesel') {
      const fluid = this.wide.diesel?.packs?.[item] ?? item;
      train.fluidFuel = { item: fluid, amount: (train.fluidFuel?.item === fluid ? train.fluidFuel.amount : 0) + put };
      return put;
    }
    train.fuel = { item, amount: (train.fuel?.amount ?? 0) + put };
    return put;
  }

  burnFuel(train, energy) {
    if (train.gauge === 2 && train.power === 'diesel') {
      const fluid = train.fluidFuel;
      const per = fluid ? this.fluidEnergyOf(fluid.item) : 0;
      if (!fluid || !per) return;
      fluid.amount = Math.max(0, fluid.amount - energy / per);
      if (fluid.amount <= 1e-6) train.fluidFuel = null;
      return;
    }
    let need = energy;
    while (need > 1e-9) {
      if ((train.fuelEnergy ?? 0) <= 0) {
        const fuel = train.fuel;
        if (!fuel || fuel.amount <= 0) break;
        train.fuelEnergy = this.fuelEnergyOf(fuel.item, train);
        fuel.amount -= 1;
        if (fuel.amount <= 0) train.fuel = null;
      }
      const used = Math.min(need, train.fuelEnergy);
      train.fuelEnergy -= used;
      need -= used;
    }
  }

  /** 満タンで走れるおよその時間（秒） */
  fuelSeconds(train) {
    const mw = this.motionOf(train).fuelMW ?? 0;
    if (!mw) return Infinity;
    if (train.gauge === 2 && train.power === 'diesel') return (train.fluidFuel ? train.fluidFuel.amount * this.fluidEnergyOf(train.fluidFuel.item) : 0) / mw;
    return ((train.fuelEnergy ?? 0) + (train.fuel ? train.fuel.amount * this.fuelEnergyOf(train.fuel.item, train) : 0)) / mw;
  }

  /** 停車した駅の燃料置き場から給油する */
  refuelFromStation(train, station) {
    if (train.gauge === 2 && train.power === 'diesel') {
      const store = station?.fuelFluid;
      if (!store || store.amount < 1) return 0;
      const put = this.addFuel(train, store.item, Math.floor(store.amount));
      if (put > 0) {
        store.amount -= put;
        if (store.amount <= 1e-6) station.fuelFluid = null;
        this.game.events.emit('vehicle:refueled', { vehicle: this.carPose(train, 0), terminal: station, amount: put });
      }
      return put;
    }
    if (train.gauge === 2 && train.power === 'electric') return 0;
    const fuel = station?.fuel;
    if (!fuel || fuel.amount <= 0) return 0;
    const put = this.addFuel(train, fuel.item, fuel.amount);
    if (put > 0) {
      fuel.amount -= put;
      if (fuel.amount <= 0) station.fuel = null;
      this.game.events.emit('vehicle:refueled', { vehicle: this.carPose(train, 0), terminal: station, amount: put });
    }
    return put;
  }

  /* ---------------- 列車 ---------------- */
  spawn(x, z, restore = null, kind = 'freight', options = {}) {
    const prevScale = this.s;
    this.s = restore?.gauge ?? options.gauge ?? 1;
    try {
      return this.spawnInner(x, z, restore, kind, options);
    } finally {
      this.s = prevScale;
    }
  }

  /** 列車の名前（幅2: 客車があれば旅客列車、貨車があれば貨物列車、先頭車だけなら機関車の名前） */
  trainLabel(train) {
    if (train.gauge !== 2) return train.kind === 'passenger' ? '旅客列車' : '列車';
    if (train.kind === 'passenger') return '旅客列車';
    if (train.kind === 'freight') return '貨物列車';
    return { steam: '蒸気機関車', diesel: 'ディーゼル軌道車', electric: '電気軌道車' }[train.power] ?? '列車';
  }

  spawnInner(x, z, restore, kind, options) {
    const id = restore?.id ?? `t${this.nextId}`;
    const numeric = Number(String(id).slice(1));
    if (Number.isFinite(numeric)) this.nextId = Math.max(this.nextId, numeric + 1);
    const trainKind = restore?.kind ?? kind;
    const passenger = trainKind === 'passenger';
    const coaches = this.passengerSpec.coaches ?? 1;
    const gauge = this.s;
    const train = {
      id,
      gauge,
      power: restore?.power ?? options.power ?? null,
      fluidFuel: restore?.fluidFuel ?? null,
      kind: gauge === 2 ? restore?.kind ?? null : trainKind,
      // 2026-12-23: 汽車・ディーゼル・電車で分ける（仕様 #666・#664）。古いセーブの名前も合わせる
      name: restore?.name?.replace(/^石炭機関車/, '蒸気機関車').replace(/^ディーゼル機関車/, 'ディーゼル軌道車').replace(/^電気機関車/, '電気軌道車') ?? null,
      trail: restore?.trail ?? this.initialTrail(x, z),
      progress: 0,
      route: null,
      speed: 0,
      fuel: restore?.fuel ?? null,
      fuelEnergy: restore?.fuelEnergy ?? 0,
      // 新しい列車は両端が動力車: 気動車-客車-客車-気動車 / 機関車-貨車-貨車-機関車（2026-12-03）
      wagons: gauge === 2 ? (restore?.wagons ?? []) : (restore?.wagons ?? (passenger
        ? [...Array.from({ length: coaches }, () => ({ type: 'coach', cargo: null })), { type: 'power', cargo: null }]
        : [{ cargo: null }, { cargo: null }, { type: 'power', cargo: null }])).map((wagon) => ({ ...wagon, type: isCoach(wagon) ? 'coach' : isPower(wagon) ? 'power' : 'container' })),
      lineId: restore?.lineId ?? null,
      scheduleIndex: restore?.scheduleIndex ?? 0,
      auto: restore?.auto ?? true,
      reversed: restore?.reversed ?? false,
      /** 1度でも走り出したか。置いたばかりの列車は、最初だけ向きを自動で決める */
      started: restore ? restore.started ?? true : false,
      state: 'idle',
      dwell: 0,
      status: '',
    };
    if (!train.name) train.name = `${this.trainLabel(train)} ${id.slice(1)}`;
    this.trains.set(id, train);
    this.game.events.emit('train:added', train);
    return train;
  }

  /** 置いた位置から線路を後ろへたどり、貨車の並ぶ軌跡を作る */
  initialTrail(x, z) {
    const trail = [{ x, z }];
    const seen = new Set([key(x, z)]);
    const needed = this.trailLength;
    while (trail.length < needed) {
      const last = trail[trail.length - 1];
      const next = this.railNeighbors(last.x, last.z).find((cell) => !seen.has(key(cell.x, cell.z)));
      if (!next) break;
      seen.add(key(next.x, next.z));
      trail.push(next);
    }
    // 線路が足りなければ同じセルに重ねておく（動き出せば並ぶ）
    while (trail.length < needed) trail.push({ ...trail[trail.length - 1] });
    return trail;
  }

  /**
   * 幅2の列車の後ろに車両を1両つなぐ（2026-12-05）。wagonType: 'container' | 'tank' | 'coach'。
   * 貨物（コンテナ車・タンク車）と旅客（客車）は混ぜられない。@returns {{ ok: boolean, reason?: string }}
   */
  attachWagon(train, wagonType) {
    if (train.gauge !== 2) return { ok: false, reason: '幅1の列車にはつなげません' };
    const passenger = wagonType === 'coach';
    if (train.kind === 'passenger' && !passenger && wagonType !== 'power') return { ok: false, reason: '旅客列車には貨車をつなげません（貨物と旅客は混ぜられません）' };
    if (train.kind === 'freight' && passenger) return { ok: false, reason: '貨物列車には客車をつなげません（貨物と旅客は混ぜられません）' };
    if (train.wagons.length >= (this.wide.maxCars ?? 8) + (wagonType === 'power' ? 1 : 0)) return { ok: false, reason: `つなげるのは${this.wide.maxCars ?? 8}両までです` };
    if ((train.speed ?? 0) > 0.05) return { ok: false, reason: '止まっている列車にだけつなげます' };
    const wagon = { type: wagonType, cargo: null };
    if (wagonType === 'container') wagon.cargo2 = null;
    if (wagonType === 'tank') wagon.fluid = null;
    if (wagonType === 'power') {
      // 最後尾の動力車（後ろ向き＝外向きに自動でつく）。両端に運転台ができ、双方向に走れる
      if (isPower(farEndWagon(train))) return { ok: false, reason: 'もう最後尾に動力車がついています' };
      if (train.reversed) train.wagons.unshift(wagon);
      else train.wagons.push(wagon);
      this.game.events.emit('train:changed', train);
      return { ok: true };
    }
    insertWagon(train, wagon); // 最後尾に動力車がいれば、その手前に入れる
    const before = this.trainLabel(train);
    train.kind = passenger ? 'passenger' : 'freight';
    if (train.name.startsWith(before)) train.name = train.name.replace(before, this.trainLabel(train));
    this.game.events.emit('train:changed', train);
    return { ok: true };
  }

  /** 世界座標 (x, z) に一番近い、最後尾の車両がある幅2の列車（車両をつなぐ相手） */
  trainTailNear(x, z, reach = 4) {
    let best = null;
    for (const train of this.trains.values()) {
      if (train.gauge !== 2) continue;
      const pose = this.carPose(train, train.reversed ? 0 : train.wagons.length); // 機関車から遠い端
      const distance = Math.hypot(pose.x - x, pose.z - z);
      if (distance <= reach && (!best || distance < best.distance)) best = { train, distance };
    }
    return best?.train ?? null;
  }

  remove(trainId) {
    const train = this.trains.get(trainId);
    if (!train) return false;
    for (const wagon of train.wagons) {
      if (wagon.cargo) this.factory.carriedContainers.push({ storage: { ...wagon.cargo.storage } });
      if (wagon.cargo2) this.factory.carriedContainers.push({ storage: { ...wagon.cargo2.storage } });
    }
    this.trains.delete(trainId);
    this.game.events.emit('train:removed', train);
    return true;
  }

  removeAll() {
    for (const train of [...this.trains.values()]) {
      this.trains.delete(train.id);
      this.game.events.emit('train:removed', train);
    }
  }

  /** 先頭が駅の停車位置にいる駅 */
  stationAtHead(train) {
    const head = train.trail[0];
    return this.stations().find((station) => this.stopCells(station).some((cell) => cell.x === head.x && cell.z === head.z)) ?? null;
  }

  /** 停車する駅の順番（路線の駅のうち、今もある駅の設備ID） */
  stopsOf(train) {
    return this.game.lines.liveStops(this.game.lines.get(train.lineId));
  }

  /** いま向かっている（止まっている）路線の項目。lines.plan の1つ */
  currentStop(train) {
    const plan = this.game.lines.plan(this.game.lines.get(train.lineId));
    return plan.length ? plan[train.scheduleIndex % plan.length] : null;
  }

  targetStation(train) {
    return this.factory.buildings.get(this.currentStop(train)?.id) ?? null;
  }

  /* ---------------- 路線の停車条件（仕様 #669） ---------------- */
  /** 荷物を載せる車両があるか（客車・動力車だけの列車は、満載・空の条件が付かない） */
  carriesCargo(train) {
    return train.wagons.some(isContainerWagon);
  }

  /** コンテナ1個のスタック数。置いたコンテナ・置き場のコンテナ・貨車のコンテナで同じ */
  get containerStacks() {
    return this.data.buildings.get('container')?.stacks ?? 32;
  }

  usedStacks(storage) {
    return Object.entries(storage ?? {}).reduce((sum, [id, count]) => sum + Math.ceil(count / this.data.stackSize(id)), 0);
  }

  /** 満載か。コンテナごと受け渡す駅では全部の載せ場所にコンテナがあるか、貨物駅ではどのコンテナ・タンクもいっぱいか */
  isTrainFull(train, station) {
    const whole = Boolean(this.data.buildings.get(station?.typeId)?.containerSlots);
    const tankCap = this.data.buildings.get('wagon_tank')?.fluidCapacity ?? 1600;
    return train.wagons.filter(isContainerWagon).every((wagon) => {
      if (wagon.type === 'tank') return whole || (wagon.fluid?.amount ?? 0) >= tankCap - 1e-3;
      const slots = train.gauge === 2 ? [wagon.cargo, wagon.cargo2] : [wagon.cargo];
      return slots.every((cargo) => cargo && (whole || this.usedStacks(cargo.storage) >= this.containerStacks));
    });
  }

  /** 空か。コンテナごと受け渡す駅ではタンク車は数えない */
  isTrainEmpty(train, station) {
    const whole = Boolean(this.data.buildings.get(station?.typeId)?.containerSlots);
    return train.wagons.filter(isContainerWagon).every((wagon) => {
      if (wagon.type === 'tank') return whole || (wagon.fluid?.amount ?? 0) <= 1e-6;
      return ![wagon.cargo, wagon.cargo2].some((cargo) => cargo && this.usedStacks(cargo.storage) > 0);
    });
  }

  /**
   * 車両1両とコンテナ置き場の受け渡し（路線の項目の動作に従う）。
   * @returns {'blocked'|'moved'|'none'|'waiting'} waiting = 満載・空の条件がまだなので、あとでもう一度
   */
  swapWagon(train, wagon, station, stop) {
    if (stop?.action === 'none') return 'none';
    const mode = stop?.action === 'load' || stop?.action === 'unload' ? stop.action : null;
    const until = stop?.until ?? 'time';
    const boxes = this.factory.slotBoxes(station);
    // 「満載まで」積むときは、いっぱいになったコンテナだけを受け取る
    const pickable = until === 'full' ? (slot, index) => boxes[index].usedStacks() >= boxes[index].stacks : null;
    let moved = false;
    let waiting = false;
    for (const field of train.gauge === 2 ? ['cargo', 'cargo2'] : ['cargo']) {
      const holder = { cargo: wagon[field] ?? null };
      const has = Boolean(holder.cargo && this.usedStacks(holder.cargo.storage) > 0);
      if ((until === 'full' && has) || (until === 'empty' && !has)) continue;
      const result = exchangeContainer(holder, station, 'train', { mode, pickable });
      wagon[field] = holder.cargo;
      if (result === 'blocked' && until === 'time') return 'blocked';
      if (result !== 'blocked' && result !== 'none') moved = true;
      if (until !== 'time') waiting = true;
    }
    if (moved) this.game.events.emit('platform:changed', station);
    return waiting ? (moved ? 'moved' : 'waiting') : moved ? 'moved' : 'none';
  }

  /** 折り返したときの列車の軌跡（実際に占めている長さだけを裏返す。その先は通ってきた履歴なので捨てる） */
  reversedTrail(train) {
    const occupied = Math.min(train.trail.length, Math.ceil((train.wagons.length + 1) * this.spacing) + 1);
    return train.trail.slice(0, occupied).reverse();
  }

  /**
   * 折り返す（駅での停車中だけ）。できなければ理由を返す。
   * 路線に入る前に反対側から来た列車は、前にしか次の駅への道がない。そのときは折り返さずに進む
   */
  switchback(train, nextId) {
    const goals = this.stopCells(this.factory.buildings.get(nextId));
    const back = this.reversedTrail(train);
    if (!this.findRoute(back[0], goals, back[1]) && this.findRoute(train.trail[0], goals, train.trail[1])) return null;
    if (!canRunBothWays(train)) return 'スイッチバックできません: 両端に動力車（蒸気機関車・ディーゼル軌道車・電気軌道車）が要ります。最後尾にもつないでください';
    train.speed = 0;
    return this.reverseTrain(train) ? null : 'スイッチバックできません';
  }

  tick(dt) {
    const stations = this.stations(true);
    for (const station of stations) station.railDemandMW = 0;
    this.updateBlockOwners();
    for (const train of this.trains.values()) this.tickTrain(train, dt);
    // 幅2の駅（2026-12-05）は駅そのものも電気を使う（受け渡し・給油に電気が要る）
    for (const station of stations) station.wantsPower = station.railDemandMW > 0 || Boolean(this.data.buildings.get(station.typeId)?.needsPower);
  }

  /** 電気が来ていないときの説明 */
  noPowerText(train) {
    if (train.gauge === 2) {
      if (train.power === 'electric') return train.powerState === 'shortage' ? '電力不足です（発電を増やしてください）' : '電化線路の上ではないか、電力網につないだ駅から電気が届いていません';
      return train.power === 'diesel' ? '液体燃料がありません（駅の燃料口にパイプで燃料を送るか、列車の画面でパック燃料を入れてください）' : '燃料（石炭など）がありません（駅の燃料口にベルトで送るか、列車の画面で入れてください）';
    }
    return train.powerState === 'shortage'
      ? '電力不足で、燃料もありません（発電を増やすか、燃料を入れてください）'
      : '電化区間ではなく、燃料もありません（電化線路と電力網につないだターミナルで電化するか、燃料を入れてください）';
  }

  tickTrain(train, dt) {
    const config = this.motionOf(train);
    const powered = this.updateTrainPower(train);
    if (train.control) {
      this.tickManual(train, dt, config, powered);
      return;
    }
    if (!train.auto) {
      train.speed = Math.max(0, train.speed - config.brake * dt);
      train.state = 'idle';
      train.status = '自動運転は止まっています';
      return;
    }
    const stop = this.currentStop(train);
    const target = stop ? this.factory.buildings.get(stop.id) : null;
    if (!target) {
      train.speed = 0;
      train.state = 'idle';
      train.status = train.lineId ? '路線に駅がありません（駅の「路線図」で追加）' : '走る路線が選ばれていません（列車の画面で路線を選んでください）';
      return;
    }

    if (train.state === 'dwell') {
      const name = target.stationName ?? '駅';
      const jammed = this.transferAtStation(train, dt, stop);
      if (jammed) {
        train.dwell = Math.max(train.dwell, config.transferSeconds);
        train.status = `${target.stationName ?? '駅'}で詰まり: 受け取る側にコンテナがあって受け渡せません`;
        return;
      }
      if (!train.refueled) {
        train.refueled = true;
        this.refuelFromStation(train, this.stationAtHead(train) ?? target);
      }
      train.dwell -= dt;
      // 停車条件: 満載まで・空になるまで（荷物を載せる車両がない列車は秒数で発車する）
      const conditional = stop.until !== 'time' && this.carriesCargo(train);
      if (conditional && !(stop.until === 'full' ? this.isTrainFull(train, target) : this.isTrainEmpty(train, target))) {
        train.dwell = Math.max(train.dwell, config.transferSeconds);
        train.status = `${name}に停車中（${stop.until === 'full' ? '満載' : '空'}になるまで${train.stationNote ? `。${train.stationNote}` : ''}）`;
        return;
      }
      train.status = `${name}に停車中（あと${Math.ceil(Math.max(0, train.dwell))}秒）`;
      if (train.dwell <= 0 && !powered) {
        train.dwell = 0;
        train.status = `${target.stationName ?? '駅'}で発車できません: ${this.noPowerText(train)}`;
        return;
      }
      if (train.dwell <= 0) {
        const plan = this.game.lines.plan(this.game.lines.get(train.lineId));
        let next = (train.scheduleIndex + 1) % plan.length;
        let turn = stop.switchback && plan.length > 1;
        // 路線で同じ駅が続くとき（例: 駅1 → 駅2 → 駅1 の最後から最初へ）は、もう一度止まらずに次の駅へ
        if (plan.length > 1 && plan[next].id === stop.id) {
          turn ||= plan[next].switchback;
          next = (next + 1) % plan.length;
        }
        if (turn) {
          const reason = this.switchback(train, plan[next].id);
          if (reason) {
            train.dwell = 0;
            train.status = `${name}で発車できません: ${reason}`;
            return;
          }
        }
        train.scheduleIndex = next;
        train.doneWagons = [];
        train.state = 'run';
        train.route = null;
        this.game.events.emit('train:departed', train);
      }
      return;
    }

    // 経路を決める（前にだけ進む。折り返しは路線のスイッチバックの項目で、駅で済ませてある）
    if (!train.route) {
      const goals = this.stopCells(target);
      if (!goals.length) {
        train.status = `${target.stationName ?? '駅'}の隣に線路がありません`;
        train.speed = 0;
        return;
      }
      let route = this.findRoute(train.trail[0], goals, train.trail[1]);
      if (!route) {
        const reversed = this.reversedTrail(train); // 後ろ向きなら行けるか
        const back = this.findRoute(reversed[0], goals, reversed[1]);
        const here = back ? this.stationAtHead(train) : null;
        const line = this.game.lines.get(train.lineId);
        // この駅を出たあとに路線へスイッチバックを足した列車は、まだ駅にいる間なら折り返す
        const allowed = Boolean(here && this.game.lines.plan(line).some((entry) => entry.id === here.id && entry.switchback));
        // 置いたばかりの列車は最初だけ向きを自動で決める。古いセーブの路線は、折り返していた駅にスイッチバックを足す
        const adopt = Boolean(here && line?.autoSwitchback && this.game.lines.hasStop(line, here.id));
        if (back && train.speed < 0.5 && (!train.started || allowed || adopt) && canRunBothWays(train) && this.reverseTrain(train)) {
          if (train.started && adopt && !allowed) {
            const index = line.items.findIndex((item) => item.stop === here.id);
            if (line.items[index + 1]?.type !== 'switchback') {
              line.items.splice(index + 1, 0, { type: 'switchback' });
              this.game.lines.changed();
            }
          }
          route = this.findRoute(train.trail[0], goals, train.trail[1]);
        } else if (back) {
          const name = target.stationName ?? '駅';
          if (!canRunBothWays(train)) train.status = `${name}へ前向きに進めません（折り返すには両端に動力車が要ります）`;
          else if (here) train.status = `${name}へは折り返しが要ります。路線の「${here.stationName}」の下にスイッチバックを足してください`;
          else train.status = `${name}へは折り返しが要りますが、駅でない場所では折り返せません。列車を手動で運転し、止まってから後退して向きを変えてください`;
          train.speed = Math.max(0, train.speed - config.brake * dt);
          return;
        }
      }
      if (!route) {
        train.status = `${target.stationName ?? '駅'}への線路がつながっていません`;
        train.speed = Math.max(0, train.speed - config.brake * dt);
        return;
      }
      this.extendIntoTerminal(train, target, route);
      train.route = route;
      train.state = 'run';
      train.started = true;
    }

    // 信号（閉塞）: 先にほかの列車がいる区間があれば、迂回できるなら迂回し、できなければ手前で止まる
    let limit = this.blockedIndex(train);
    // 迂回を探すのは、ふさがった区間が近づいてから（遠いうちは着くまでに空くかもしれない）
    if (limit >= 0 && limit <= 8) {
      train.signalTimer = (train.signalTimer ?? 0) - dt;
      if (train.signalTimer <= 0) {
        train.signalTimer = 1.5;
        const goals = this.stopCells(target);
        const forbid = this.busyCells(train);
        const start = train.route[0] && train.progress > 0 ? null : train.trail[0];
        const detour = start ? this.findRoute(start, goals, train.trail[1], forbid) : null;
        if (detour) {
          this.extendIntoTerminal(train, target, detour);
          train.route = detour;
          limit = this.blockedIndex(train);
          if (limit < 0) this.game.events.emit('train:detour', train);
        }
      }
    }

    // 到着
    if (train.route.length === 0) {
      train.speed = 0;
      train.progress = 0;
      train.state = 'dwell';
      train.dwell = stop.until !== 'time' && this.carriesCargo(train) ? config.transferSeconds * 2 : config.dwellSeconds;
      train.refueled = false;
      this.game.events.emit('train:arrived', train);
      train.transferTimer = 0;
      train.doneWagons = [];
      train.route = null;
      return;
    }

    // 加速・減速（停車位置までの残りで止まれる速さに抑える。信号で止まるときは区間の手前まで）
    const stopAt = limit >= 0 ? limit : train.route.length;
    const remaining = (stopAt - train.progress) * this.s; // 世界のブロック
    if (limit >= 0 && remaining <= 0.02) {
      train.speed = 0;
      train.progress = Math.min(train.progress, Math.max(0, limit));
      train.status = `信号待ち: この先の区間に列車がいます（${target.stationName ?? '駅'}へ。迂回できる道もありません）`;
      return;
    }
    const stopSpeed = Math.sqrt(2 * config.brake * Math.max(0, remaining - 0.05));
    const wanted = powered ? Math.min(config.maxSpeed, stopSpeed) : 0;
    if (train.speed < wanted) train.speed = Math.min(wanted, train.speed + config.accel * dt);
    else train.speed = Math.max(wanted, train.speed - config.brake * dt);
    if (powered && limit < 0) train.speed = Math.max(train.speed, 0.6); // 最後の少しは低速で寄せる（止まりきらないように最低速度を保つ）
    else if (powered && limit >= 0) train.speed = Math.max(train.speed, Math.min(0.6, remaining * 2));
    else if (train.speed <= 0) {
      // 電気が来ていない: その場で止まって待つ（惰性で進んだ分はそのまま）
      train.status = this.noPowerText(train);
      return;
    }
    train.progress += (train.speed * dt) / this.s;
    if (limit >= 0 && train.progress > limit) {
      train.progress = limit; // 区間の境目の手前で止める
      train.speed = 0;
    }
    if (train.powerSource === 'fuel') this.burnFuel(train, (config.fuelMW ?? 0) * dt);
    while (train.progress >= 1 && train.route.length) {
      train.progress -= 1;
      const next = train.route.shift();
      this.claimBlock(train, next);
      // 線路が撤去されていたら経路を作り直す
      if (!this.isRail(next.x, next.z)) {
        train.route = null;
        train.progress = 0;
        train.speed = 0;
        return;
      }
      train.trail.unshift(next);
      if (train.trail.length > this.trailLength) train.trail.pop();
    }
    if (!train.route.length) train.progress = 0;
    train.status = powered ? `${target.stationName ?? '駅'}へ走行中` : `惰性で走行中: ${this.noPowerText(train)}`;
  }

  /** 線路一体型のターミナル: 入ったところで止まらず、ターミナルの線路の奥まで進んで止まる（route を書き足す） */
  extendIntoTerminal(train, target, route) {
    const ownTrack = (train.gauge ?? 1) === 2 ? target.trackCells2 : target.trackCells;
    if (!ownTrack || !route.length) return;
    const inside = new Set(ownTrack.map((cell) => key(cell.x, cell.z)));
    let last = route[route.length - 1];
    let prev = route.length > 1 ? route[route.length - 2] : train.trail[0];
    for (let guard = 0; guard < ownTrack.length; guard += 1) {
      const next = { x: last.x + (last.x - prev.x), z: last.z + (last.z - prev.z) };
      if (!inside.has(key(next.x, next.z))) break;
      route.push(next);
      prev = last;
      last = next;
    }
  }

  /* ---------------- 手動運転（2026-12-03 ユーザー「列車も手動操作できる」） ---------------- */
  /**
   * train.control = { throttle 0〜1, steer -1〜1, brake } を main.js が毎フレーム入れる。
   * 線路に沿って進み、分岐ではハンドル（左右）で行き先を選ぶ（何も押さなければまっすぐ）。後退は止まってから向きを変える（reverseTrain）。
   */
  tickManual(train, dt, config, powered) {
    const c = train.control;
    train.auto = false;
    if (c.brake) train.speed = Math.max(0, train.speed - config.brake * 2 * dt);
    else if (c.throttle > 0 && powered) train.speed = Math.min(config.maxSpeed, train.speed + config.accel * c.throttle * dt);
    else train.speed = Math.max(0, train.speed - 0.4 * dt); // 惰性（少しずつ落ちる）
    if (!train.route?.length && train.speed > 0) {
      const next = this.pickNext(train, c.steer);
      if (!next) {
        train.speed = 0;
        train.progress = 0;
        train.status = '線路の終わりです（止まってから後退で向きを変えられます）';
        return;
      }
      train.route = [next];
    }
    train.state = train.speed > 0.05 ? 'run' : 'idle';
    if (train.powerSource === 'fuel' && c.throttle > 0) this.burnFuel(train, (config.fuelMW ?? 0) * c.throttle * dt);
    train.progress += (train.speed * dt) / this.s;
    while (train.progress >= 1 && train.route?.length) {
      train.progress -= 1;
      const cell = train.route.shift();
      if (!this.isRail(cell.x, cell.z)) {
        train.route = null;
        train.progress = 0;
        train.speed = 0;
        return;
      }
      train.trail.unshift(cell);
      if (train.trail.length > this.trailLength) train.trail.pop();
      if (train.speed > 0) {
        const next = this.pickNext(train, c.steer);
        if (next) train.route = [next];
        else {
          train.route = [];
          train.progress = 0;
          train.speed = 0;
        }
      }
    }
    // 止まっている間: ターミナルの中なら受け渡し・給油
    const station = train.speed < 0.05 ? this.stationAtHead(train) : null;
    if (station) {
      this.transferAtStation(train, dt);
      if (train.stoppedAt !== station.id) this.refuelFromStation(train, station);
      train.stoppedAt = station.id;
    } else if (train.speed > 0.5) train.stoppedAt = null;
    train.status = !powered ? `手動運転: ${this.noPowerText(train)}` : station ? `手動運転: ${station.stationName}に停車中` : '手動運転中';
  }

  /** 次に進む線路のセル。分岐では steer（-1 左・1 右・0 まっすぐ）で選ぶ */
  pickNext(train, steer = 0) {
    const head = train.trail[0];
    const prev = train.trail.find((cell) => cell.x !== head.x || cell.z !== head.z) ?? null;
    const options = this.railNeighbors(head.x, head.z).filter((cell) => !prev || cell.x !== prev.x || cell.z !== prev.z);
    if (!options.length) return null;
    if (!prev) return options[0];
    const fx = head.x - prev.x;
    const fz = head.z - prev.z;
    const straight = options.find((cell) => cell.x - head.x === fx && cell.z - head.z === fz);
    if (!steer && straight) return straight;
    // 進む向き (fx, fz) に対して右は (-fz, fx)…ではなく、上から見て時計回り。x 東・z 北で右手は (fz, -fx)
    const want = steer > 0 ? { x: fz, z: -fx } : steer < 0 ? { x: -fz, z: fx } : null;
    const turn = want && options.find((cell) => cell.x - head.x === want.x && cell.z - head.z === want.z);
    return turn ?? straight ?? options[0];
  }

  /** 止まっている列車の向きを反対にする（先頭と最後尾が入れ替わる） */
  reverseTrain(train) {
    if ((train.speed ?? 0) > 0.05 || !canRunBothWays(train)) return false;
    const occupied = Math.min(train.trail.length, Math.ceil((train.wagons.length + 1) * this.spacing) + 1);
    train.trail = train.trail.slice(0, occupied).reverse();
    while (train.trail.length < this.trailLength) train.trail.push({ ...train.trail[train.trail.length - 1] });
    train.progress = 0;
    train.route = null;
    train.wagons.reverse();
    train.reversed = !train.reversed;
    return true;
  }

  /* ---------------- 位置（描画・判定用） ---------------- */
  /** 先頭から distance だけ後ろの位置と向き */
  pointBehind(train, distance) {
    const head = train.trail[0];
    const next = train.route?.[0];
    let current = next ? { x: head.x + (next.x - head.x) * train.progress, z: head.z + (next.z - head.z) * train.progress } : { x: head.x, z: head.z };
    let dirFrom = next ? { x: next.x - head.x, z: next.z - head.z } : null;
    let left = distance;
    // 先頭の小区間（先頭位置 → trail[0]）
    const firstLength = next ? train.progress : 0;
    if (left <= firstLength) {
      return this.cellPoint(current, dirFrom, -left);
    }
    left -= firstLength;
    current = { x: head.x, z: head.z };
    for (let i = 0; i < train.trail.length - 1; i += 1) {
      const a = train.trail[i];
      const b = train.trail[i + 1];
      const length = Math.abs(a.x - b.x) + Math.abs(a.z - b.z);
      if (length === 0) continue;
      const dir = { x: a.x - b.x, z: a.z - b.z };
      if (left <= length) return this.cellPoint({ x: a.x, z: a.z }, dir, -left);
      left -= length;
      dirFrom = dir;
    }
    const last = train.trail[train.trail.length - 1];
    return this.cellPoint(last, dirFrom ?? { x: 0, z: 1 }, 0);
  }

  cellPoint(cell, dir, offset) {
    const d = dir ?? { x: 0, z: 1 };
    if (this.s === 2) {
      // 幅2: 粗い格子 → 世界座標（カーブの円弧はない。角は折れ線）
      const x = (cell.x + 0.5 + d.x * offset) * 2;
      const z = (cell.z + 0.5 + d.z * offset) * 2;
      return { x, z, rx: x, rz: z, heading: Math.atan2(d.x, d.z) };
    }
    const x = cell.x + 0.5 + d.x * offset;
    const z = cell.z + 0.5 + d.z * offset;
    // 4×4のカーブの中なら円弧の上に写す（railCurves.js）。高さはマス目の位置（rx, rz）で取る
    const curved = smoothOnCurve(this.curves(), x, z, d);
    if (curved) return { ...curved, rx: x, rz: z };
    return { x, z, rx: x, rz: z, heading: Math.atan2(d.x, d.z) };
  }

  /** 線路の角の4×4カーブ（線路が変わったときだけ作り直す） */
  curves() {
    const rails = this.factory.railAt;
    let signature = rails.size;
    for (const [key, id] of rails) signature = (signature * 31 + key.length + id.length) | 0;
    signature = `${rails.size}:${signature}:${this.factory.buildings.size}`;
    if (this.curveCache?.signature === signature) return this.curveCache.map;
    const cells = [...rails.keys()].map((key) => { const [x, z] = key.split(',').map(Number); return { x, z }; });
    const map = buildRailCurves(cells, {
      levelAt: this.railCellLevel,
      eligible: (x, z) => ['rail', 'electric_rail'].includes(this.factory.buildings.get(rails.get(`${x},${z}`))?.typeId),
      connected: (ax, az, bx, bz) => railConnected(this.railCellLevel, ax, az, bx, bz),
    });
    this.curveCache = { signature, map };
    return map;
  }

  /** 先頭から数えた位置（スロット）。折り返し中は機関車が最後尾になる（推進運転） */
  locoSlot(train) {
    return train.reversed ? train.wagons.length : 0;
  }

  /** 運転する車両（進む向きの先頭の運転台）。両端が動力車なら、いつも先頭で運転する */
  cabSlot(train) {
    if (!train.reversed || isPower(train.wagons[0])) return 0;
    return this.locoSlot(train);
  }

  wagonSlot(train, index) {
    return train.reversed ? index : index + 1;
  }

  /** 先頭から index 番目（スロット）の車両の中心位置 */
  carPose(train, index) {
    const spacing = this.spacing;
    const gap = this.s === 2 ? 0.1 : 0.15;
    const front = this.pointBehind(train, index * spacing + gap);
    const back = this.pointBehind(train, index * spacing + spacing - (this.s === 2 ? 0.2 : 0.35));
    const x = (front.x + back.x) / 2;
    const z = (front.z + back.z) / 2;
    const frontY = this.railLevel(front.rx ?? front.x, front.rz ?? front.z);
    const backY = this.railLevel(back.rx ?? back.x, back.rz ?? back.z);
    const length = Math.hypot(front.x - back.x, front.z - back.z) || 1;
    // y は前後の平均（斜面の途中で車体が浮いたり沈んだりしない）、pitch は前上がりが正
    return { x, z, y: (frontY + backY) / 2, pitch: Math.atan2(frontY - backY, length), heading: Math.atan2(front.x - back.x, front.z - back.z) || front.heading };
  }

  /* ---------------- コンテナの受け渡し ---------------- */
  platforms() {
    return [...this.factory.buildings.values()].filter((building) => building.typeId === 'cargo_platform' || building.typeId === 'freight_terminal' || building.typeId === 'container_terminal' || building.typeId === 'container_terminal_road');
  }

  /**
   * 停車中、近くのプラットフォームと貨車でコンテナをやり取りする（containerSwap.js のきまり）。
   * 1回の停車で貨車1両につき1回。受け取る側が埋まっている貨車があれば、空くまで発車しない（詰まり）。
   * stop は路線の項目（動作と停車条件）。手動運転のときは null（駅の設定どおり）。
   * @returns {boolean} 詰まっているか
   */
  transferAtStation(train, dt, stop = null) {
    if (train.gauge === 2) return this.transferWide(train, dt, stop);
    if (!train.wagons.some(isContainerWagon)) return false; // 貨車がない（客車・動力車だけ）
    train.transferTimer = (train.transferTimer ?? 0) - dt;
    if (train.transferTimer > 0) return Boolean(train.jammed);
    train.transferTimer = this.config.transferSeconds;
    train.doneWagons ??= [];
    let jammed = false;
    for (const platform of this.platforms()) {
      const def = this.data.buildings.get(platform.typeId);
      const center = footprintCenter(platform.x, platform.z, def.size, platform.rotation);
      // 線路一体型の貨物ターミナル: ターミナルの線路に入っている貨車すべてと受け渡す
      if (platform.trackCells) {
        const inside = new Set(platform.trackCells.map((cell) => key(cell.x, cell.z)));
        train.wagons.forEach((wagon, index) => {
          if (!isContainerWagon(wagon) || train.doneWagons.includes(index)) return;
          const pose = this.carPose(train, this.wagonSlot(train, index));
          if (!inside.has(key(Math.floor(pose.x), Math.floor(pose.z)))) return;
          const result = this.swapWagon(train, wagon, platform, stop);
          if (result === 'blocked') {
            jammed = true;
            return;
          }
          if ((stop?.until ?? 'time') === 'time') train.doneWagons.push(index);
          if (result === 'moved') this.game.events.emit('container:exchanged', { x: pose.x, z: pose.z });
        });
        continue;
      }
      // プラットフォームのすぐ横にいる貨車
      let best = null;
      train.wagons.forEach((wagon, index) => {
        if (!isContainerWagon(wagon)) return;
        const pose = this.carPose(train, this.wagonSlot(train, index));
        const distance = Math.hypot(pose.x - center.x, pose.z - center.z);
        if (distance <= this.config.platformReach && (!best || distance < best.distance)) best = { wagon, index, distance };
      });
      if (!best || train.doneWagons.includes(best.index)) continue;
      const result = this.swapWagon(train, best.wagon, platform, stop);
      if (result === 'blocked') {
        jammed = true;
        continue;
      }
      if ((stop?.until ?? 'time') === 'time') train.doneWagons.push(best.index);
      if (result === 'moved') this.game.events.emit('container:exchanged', { x: platform.x, z: platform.z });
    }
    train.jammed = jammed;
    return jammed;
  }

  /** 車両の中心がいるマスの粗い格子の座標 */
  trainCellAt(train, index) {
    const pose = this.carPose(train, index);
    return { x: Math.floor(pose.x / this.s), z: Math.floor(pose.z / this.s), pose };
  }

  /**
   * 幅2の駅での受け渡し（2026-12-05）。駅の線路に入っている車両ごとに:
   * - コンテナターミナル: コンテナ車とコンテナごと受け渡し（1両に2個）。液体は扱わない
   * - 貨物駅: 「積む」ならベルトで届いた品物（station.cargoIn）をコンテナ車のコンテナへ、パイプの液体（station.fluidIn）をタンク車へ。
   *   「降ろす」ならコンテナ車・タンク車の中身を駅（station.output / station.fluidOut）へ出す
   * 駅に電気が来ていないときは受け渡ししない。@returns {boolean} 詰まっているか（コンテナターミナルの受け取り側が埋まっている）
   */
  transferWide(train, dt, stop = null) {
    const station = this.stationAtHead(train) ?? this.stations().find((st) => (st.trackCells2 ?? []).some((cell) => {
      const at = this.trainCellAt(train, 0);
      return cell.x === at.x && cell.z === at.z;
    }));
    if (!station) return false;
    // クリエイティブで電力網につないでいない駅は、ほかの設備と同じく電気なしで受け渡しできる（電化線路への送電はしない）
    const creativeFree = this.factory.creative && this.data.config.power.creativeFreePower && !this.factory.power.networkOf.has(station.id);
    if (!station.powered && !creativeFree) {
      train.stationNote = `${station.stationName}に電気が来ていないので受け渡しできません`;
      return false;
    }
    train.stationNote = null;
    if (stop?.action === 'none') return false;
    // 駅に止まった編成は、駅からはみ出した車両も含めて全部の車両と受け渡す（駅は4×8で、長い編成は入りきらないため）
    const cars = train.wagons.map((wagon, index) => ({ wagon, index, cell: this.trainCellAt(train, this.wagonSlot(train, index)) }));
    if (station.typeId === 'container_terminal' || station.typeId === 'container_terminal_road') {
      train.transferTimer = (train.transferTimer ?? 0) - dt;
      if (train.transferTimer > 0) return Boolean(train.jammed);
      train.transferTimer = this.wide.transferSeconds ?? 1;
      train.doneWagons ??= [];
      let jammed = false;
      for (const car of cars) {
        if (car.wagon.type !== 'container' || train.doneWagons.includes(car.index)) continue;
        const result = this.swapWagon(train, car.wagon, station, stop); // 1両に2個
        if (result === 'blocked') {
          jammed = true;
          continue;
        }
        if ((stop?.until ?? 'time') === 'time') train.doneWagons.push(car.index);
        if (result === 'moved') this.game.events.emit('container:exchanged', { x: car.cell.pose.x, z: car.cell.pose.z });
      }
      train.jammed = jammed;
      return jammed;
    }
    if (station.typeId === 'freight_station') {
      const load = stop?.action === 'load' || (stop?.action !== 'unload' && station.stationMode === 'load');
      const itemBudget = Math.max(1, Math.round((this.wide.containerItemsPerSecond ?? 20) * dt * 3));
      const fluidBudget = (this.wide.fluidPerSecond ?? 40) * dt;
      const tankCap = this.data.buildings.get('wagon_tank')?.fluidCapacity ?? 1600;
      for (const car of cars) {
        const wagon = car.wagon;
        if (wagon.type === 'container') {
          if (load) this.loadContainerWagon(wagon, station, itemBudget);
          else this.unloadContainerWagon(wagon, station, itemBudget);
        } else if (wagon.type === 'tank') {
          if (load) {
            const from = station.fluidIn;
            if (!from || from.amount <= 0 || (wagon.fluid && wagon.fluid.item !== from.item && wagon.fluid.amount > 1e-6)) continue;
            const move = Math.min(from.amount, fluidBudget, tankCap - (wagon.fluid?.amount ?? 0));
            if (move <= 0) continue;
            wagon.fluid = { item: from.item, amount: (wagon.fluid?.item === from.item ? wagon.fluid.amount : 0) + move };
            from.amount -= move;
            if (from.amount <= 1e-6) station.fluidIn = null;
          } else {
            const fluid = wagon.fluid;
            if (!fluid || fluid.amount <= 1e-6) continue;
            if (station.fluidOut && station.fluidOut.item !== fluid.item) continue;
            const cap = this.data.buildings.get('freight_station')?.fluidCapacity ?? 200;
            const move = Math.min(fluid.amount, fluidBudget, cap - (station.fluidOut?.amount ?? 0));
            if (move <= 0) continue;
            station.fluidOut = { item: fluid.item, amount: (station.fluidOut?.amount ?? 0) + move };
            fluid.amount -= move;
            if (fluid.amount <= 1e-6) wagon.fluid = null;
          }
        }
      }
    }
    return false;
  }

  /** 貨物駅「積む」: 駅に届いた品物（station.cargoIn）をコンテナ車のコンテナに詰める（コンテナがなければ用意する） */
  loadContainerWagon(wagon, station, budget) {
    const stock = station.cargoIn ?? {};
    let left = budget;
    for (const slot of ['cargo', 'cargo2']) {
      for (const [item, amount] of Object.entries(stock)) {
        if (left <= 0 || amount <= 0) continue;
        if (!wagon[slot]) wagon[slot] = { storage: {} };
        const box = wagon[slot].storage;
        const stacks = this.containerStacks;
        const used = Object.entries(box).reduce((sum, [id, count]) => sum + Math.ceil(count / this.data.stackSize(id)), 0);
        const room = (stacks - used) * this.data.stackSize(item) + ((box[item] ?? 0) % this.data.stackSize(item) ? this.data.stackSize(item) - ((box[item] ?? 0) % this.data.stackSize(item)) : 0);
        const move = Math.min(amount, left, room);
        if (move <= 0) continue;
        box[item] = (box[item] ?? 0) + move;
        stock[item] -= move;
        if (stock[item] <= 0) delete stock[item];
        left -= move;
      }
    }
    station.cargoIn = stock;
  }

  /** 貨物駅「降ろす」: コンテナ車のコンテナの中身を駅の出口（station.output）へ。空になったコンテナは消える */
  unloadContainerWagon(wagon, station, budget) {
    let left = budget;
    for (const slot of ['cargo', 'cargo2']) {
      const box = wagon[slot]?.storage;
      if (!box) continue;
      for (const [item, amount] of Object.entries(box)) {
        if (left <= 0) break;
        if (station.output && station.output.item !== item) continue;
        const cap = this.data.stackSize(item) * 2;
        const move = Math.min(amount, left, cap - (station.output?.amount ?? 0));
        if (move <= 0) continue;
        station.output = { item, amount: (station.output?.amount ?? 0) + move };
        box[item] -= move;
        if (box[item] <= 0) delete box[item];
        left -= move;
      }
      if (!Object.keys(box).length) wagon[slot] = null;
    }
  }

  /** トラックの近くのコンテナ置き場（プラットフォーム・ターミナル・積み下ろし場） */
  platformNear(x, z, reach = 3.5) {
    let best = null;
    const loaders = [...this.factory.buildings.values()].filter((building) => building.typeId === 'container_loader');
    for (const platform of [...this.platforms(), ...loaders]) {
      const def = this.data.buildings.get(platform.typeId);
      const center = footprintCenter(platform.x, platform.z, def.size, platform.rotation);
      const size = rotatedSize(def.size, platform.rotation);
      const dx = Math.max(0, Math.abs(x - center.x) - size.width / 2);
      const dz = Math.max(0, Math.abs(z - center.z) - size.depth / 2);
      const distance = Math.hypot(dx, dz);
      if (distance <= reach && (!best || distance < best.distance)) best = { platform, distance };
    }
    return best?.platform ?? null;
  }

  /* ---------------- セーブ ---------------- */
  toJSON() {
    return [...this.trains.values()].map((train) => ({
      id: train.id,
      gauge: train.gauge,
      power: train.power,
      fluidFuel: train.fluidFuel,
      kind: train.kind,
      fuel: train.fuel,
      fuelEnergy: train.fuelEnergy,
      name: train.name,
      trail: train.trail,
      wagons: train.wagons,
      lineId: train.lineId,
      scheduleIndex: train.scheduleIndex,
      auto: train.auto,
      reversed: train.reversed,
      started: train.started,
    }));
  }

  loadFrom(saved) {
    this.removeAll();
    for (const entry of saved ?? []) {
      const train = this.spawn(entry.trail?.[0]?.x ?? 0, entry.trail?.[0]?.z ?? 0, entry, entry.kind, { gauge: entry.gauge ?? 1 });
      // 2026-12-23 より前の列車ごとの時刻表は、その列車の路線に直す
      if (entry.schedule?.length && !this.game.lines.get(train.lineId)) this.game.lines.adoptSchedule(train, entry.schedule);
    }
  }
}
