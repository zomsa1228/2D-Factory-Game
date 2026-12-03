/**
 * rail.js
 * 鉄道と貨物輸送（仕様18、14-3）。
 *
 * 仕様で決まっていること:
 *   - 大量輸送のための物流。貨物駅・貨物プラットフォームがある。
 *   - コンテナを貨車に積み、コンテナ単位で運ぶ。トラックと列車の間でコンテナを受け渡せる。
 * 仕様で未確定（ここでは仮の作り）:
 *   - 線路: 地面のセルに置く。上下左右の隣の線路と自動でつながる（分岐も可）。
 *   - 信号: なし。列車どうしはぶつからない（すり抜ける）。
 *   - 列車制御: 自動運転のみ。時刻表（停車する駅の順番）を回る。駅では一定時間止まる。
 *     前に進めないときは折り返す（先頭と最後尾が入れ替わる）。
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
 */
export const isCoach = (wagon) => wagon?.type === 'coach' || Boolean(wagon?.passenger);
/** 後ろ側の動力車（2026-12-03 ユーザー指定「気動車-客車-客車-気動車」: 両端に運転台があり、向きを変えずに前後へ走れる） */
export const isPower = (wagon) => wagon?.type === 'power';
/** コンテナを載せる貨車か */
export const isContainerWagon = (wagon) => !isCoach(wagon) && !isPower(wagon);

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

export class RailSystem {
  constructor(game) {
    this.game = game;
    this.data = game.data;
    this.config = game.data.config.rail;
    /** 列車ID → 状態 */
    this.trains = new Map();
    this.nextId = 1;
  }

  get factory() {
    return this.game.factory;
  }

  /* ---------------- 線路 ---------------- */
  isRail(x, z) {
    return this.factory.railAt.has(`${x},${z}`);
  }

  /** セルの線路の高さ（線路がなければ undefined）。斜面の判定に使う */
  railCellLevel = (x, z) => {
    const id = this.factory.railAt.get(`${x},${z}`);
    return id ? this.factory.buildings.get(id)?.y ?? 0 : undefined;
  };

  /** 点 (x, z) の線路の上面の高さ（斜面は1段ぶん傾く。線路がなければ地面） */
  railLevel(x, z) {
    const cx = Math.floor(x);
    const cz = Math.floor(z);
    return railHeightAt(this.railCellLevel, cx, cz, x, z) ?? this.factory.groundLevel(cx, cz);
  }

  /** つながっている隣の線路。1段の段差は斜面でつながる（railSlope.js） */
  railNeighbors(x, z) {
    return NEIGHBORS.map((d) => ({ x: x + d.x, z: z + d.z })).filter((cell) => railConnected(this.railCellLevel, x, z, cell.x, cell.z));
  }

  /** 駅の隣にある線路のセル（列車が止まる場所） */
  stopCells(station) {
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

  stations() {
    // 貨物駅と旅客駅（どちらの列車も止まれる）
    return [...this.factory.buildings.values()].filter((building) => this.data.buildings.get(building.typeId)?.kind === 'station');
  }

  /** 幅優先探索で、from から goals のどれかまでの経路（from を含まない）。avoid のセルには最初の一歩で入らない */
  findRoute(from, goals, avoid = null) {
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

  /* ---------------- 線路への送電 ---------------- */
  /** つながっている線路ごとに番号を付ける（線路や駅が変わったときと、2秒ごとに作り直す） */
  railGroups() {
    const stations = this.stations();
    const signature = `${this.factory.railAt.size}|${stations.map((station) => station.id).join(',')}`;
    this.groupAge = (this.groupAge ?? 0) + 1;
    if (this.groups && this.groups.signature === signature && this.groupAge < this.game.factory.tps * 2) return this.groups;
    this.groupAge = 0;
    // 電化区間（2026-12-03 ユーザー指定「電気は電線付きの線路で引かれている電化区間のみ」）:
    // 電化線路と、送電するターミナル（railPower）の線路だけをつなげてグループにする。ふつうの線路には電気が来ない
    const groupOf = new Map();
    let next = 0;
    const electric = (cellKey) => this.isElectricCell(cellKey);
    for (const cellKey of this.factory.railAt.keys()) {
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
    this.groups = { signature, groupOf, stationsOf };
    return this.groups;
  }

  /** 電化されたセルか（電化線路、または送電するターミナルの線路） */
  isElectricCell(cellKey) {
    const building = this.factory.buildings.get(this.factory.railAt.get(cellKey));
    if (!building) return false;
    if (building.typeId === 'electric_rail') return true;
    return Boolean(building.trackCells && this.data.buildings.get(building.typeId)?.railPower);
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

  /* ---------------- 旅客列車の燃料（トラックと同じきまり） ---------------- */
  get passengerSpec() {
    return this.config.passenger ?? {};
  }

  /** 走りの性能（旅客列車は config.rail.passenger で上書き） */
  motionOf(train) {
    if (train.kind !== 'passenger') return this.config; // 燃料で走るときは config.rail.fuelMW
    return { ...this.config, ...this.passengerSpec };
  }

  fuelEnergyOf(item) {
    return (this.passengerSpec.fuels ?? []).find((entry) => entry.item === item)?.energyMJ ?? 0;
  }

  fuelCapacity(item) {
    return this.data.stackSize(item) * (this.passengerSpec.fuelSlots ?? 1);
  }

  hasFuel(train) {
    return (train.fuelEnergy ?? 0) > 0 || (train.fuel?.amount ?? 0) > 0;
  }

  fuelSpaceFor(train, item) {
    if (!this.fuelEnergyOf(item)) return 0;
    if (train.fuel && train.fuel.item !== item) return 0;
    return Math.max(0, this.fuelCapacity(item) - (train.fuel?.amount ?? 0));
  }

  addFuel(train, item, amount) {
    const put = Math.min(amount, this.fuelSpaceFor(train, item));
    if (put <= 0) return 0;
    train.fuel = { item, amount: (train.fuel?.amount ?? 0) + put };
    return put;
  }

  burnFuel(train, energy) {
    let need = energy;
    while (need > 1e-9) {
      if ((train.fuelEnergy ?? 0) <= 0) {
        const fuel = train.fuel;
        if (!fuel || fuel.amount <= 0) break;
        train.fuelEnergy = this.fuelEnergyOf(fuel.item);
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
    return ((train.fuelEnergy ?? 0) + (train.fuel ? train.fuel.amount * this.fuelEnergyOf(train.fuel.item) : 0)) / mw;
  }

  /** 停車した駅の燃料置き場から給油する */
  refuelFromStation(train, station) {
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
  spawn(x, z, restore = null, kind = 'freight') {
    const id = restore?.id ?? `t${this.nextId}`;
    const numeric = Number(String(id).slice(1));
    if (Number.isFinite(numeric)) this.nextId = Math.max(this.nextId, numeric + 1);
    const trainKind = restore?.kind ?? kind;
    const passenger = trainKind === 'passenger';
    const coaches = this.passengerSpec.coaches ?? 1;
    const train = {
      id,
      kind: trainKind,
      name: restore?.name ?? `${passenger ? '旅客列車' : '列車'} ${id.slice(1)}`,
      trail: restore?.trail ?? this.initialTrail(x, z),
      progress: 0,
      route: null,
      speed: 0,
      fuel: restore?.fuel ?? null,
      fuelEnergy: restore?.fuelEnergy ?? 0,
      // 新しい列車は両端が動力車: 気動車-客車-客車-気動車 / 機関車-貨車-貨車-機関車（2026-12-03）
      wagons: (restore?.wagons ?? (passenger
        ? [...Array.from({ length: coaches }, () => ({ type: 'coach', cargo: null })), { type: 'power', cargo: null }]
        : [{ cargo: null }, { cargo: null }, { type: 'power', cargo: null }])).map((wagon) => ({ ...wagon, type: isCoach(wagon) ? 'coach' : isPower(wagon) ? 'power' : 'container' })),
      schedule: restore?.schedule ?? [],
      lineId: restore?.lineId ?? null,
      scheduleIndex: restore?.scheduleIndex ?? 0,
      auto: restore?.auto ?? true,
      reversed: restore?.reversed ?? false,
      state: 'idle',
      dwell: 0,
      status: '',
    };
    this.trains.set(id, train);
    this.game.events.emit('train:added', train);
    return train;
  }

  /** 置いた位置から線路を後ろへたどり、貨車の並ぶ軌跡を作る */
  initialTrail(x, z) {
    const trail = [{ x, z }];
    const seen = new Set([key(x, z)]);
    const needed = this.config.trailCells;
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

  remove(trainId) {
    const train = this.trains.get(trainId);
    if (!train) return false;
    for (const wagon of train.wagons) if (wagon.cargo) this.factory.carriedContainers.push({ storage: { ...wagon.cargo.storage } });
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

  /** 停車する駅の順番。路線が選ばれていれば路線の駅、なければ列車ごとの時刻表 */
  stopsOf(train) {
    const line = train.lineId ? this.game.lines.get(train.lineId) : null;
    if (line) return this.game.lines.liveStops(line);
    return train.schedule.filter((id) => this.factory.buildings.has(id));
  }

  targetStation(train) {
    const stops = this.stopsOf(train);
    if (!stops.length) return null;
    const id = stops[train.scheduleIndex % stops.length];
    return this.factory.buildings.get(id) ?? null;
  }

  tick(dt) {
    const stations = this.stations();
    for (const station of stations) station.railDemandMW = 0;
    for (const train of this.trains.values()) this.tickTrain(train, dt);
    for (const station of stations) station.wantsPower = station.railDemandMW > 0;
  }

  /** 電気が来ていないときの説明 */
  noPowerText(train) {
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
    const target = this.targetStation(train);
    if (!target) {
      train.speed = 0;
      train.state = 'idle';
      train.status = train.lineId ? '路線に駅がありません（駅の「路線」タブで追加）' : '時刻表に駅を登録してください（列車を調べて「時刻表に追加」）';
      return;
    }

    if (train.state === 'dwell') {
      const jammed = this.transferAtStation(train, dt);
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
      train.status = `${target.stationName ?? '駅'}に停車中（あと${Math.ceil(Math.max(0, train.dwell))}秒）`;
      if (train.dwell <= 0 && !powered) {
        train.dwell = 0;
        train.status = `${target.stationName ?? '駅'}で発車できません: ${this.noPowerText(train)}`;
        return;
      }
      if (train.dwell <= 0) {
        const stops = this.stopsOf(train);
        const here = stops[train.scheduleIndex % Math.max(1, stops.length)];
        train.scheduleIndex = (train.scheduleIndex + 1) % Math.max(1, stops.length);
        // 時刻表で同じ駅が続くとき（例: 駅1 → 駅2 → 駅1 の最後から最初へ）は、もう一度止まらずに次の駅へ
        if (stops.length > 1 && stops[train.scheduleIndex] === here) train.scheduleIndex = (train.scheduleIndex + 1) % stops.length;
        train.doneWagons = [];
        train.state = 'run';
        train.route = null;
        this.game.events.emit('train:departed', train);
      }
      return;
    }

    // 経路を決める（前に進めなければ折り返す）
    if (!train.route) {
      const goals = this.stopCells(target);
      if (!goals.length) {
        train.status = `${target.stationName ?? '駅'}の隣に線路がありません`;
        train.speed = 0;
        return;
      }
      let route = this.findRoute(train.trail[0], goals, train.trail[1]);
      if (!route) {
        // 折り返し: 実際に列車が占めている長さだけを裏返す（その先の軌跡は通ってきた履歴なので捨てる）
        const occupied = Math.min(train.trail.length, Math.ceil((train.wagons.length + 1) * config.carSpacing) + 1);
        const reversed = train.trail.slice(0, occupied).reverse();
        const back = this.findRoute(reversed[0], goals, reversed[1]);
        if (back && train.speed < 0.5) {
          train.trail = reversed;
          train.progress = 0;
          train.wagons.reverse();
          train.reversed = !train.reversed;
          route = back;
        }
      }
      if (!route) {
        train.status = `${target.stationName ?? '駅'}への線路がつながっていません`;
        train.speed = Math.max(0, train.speed - config.brake * dt);
        return;
      }
      // 線路一体型のターミナル: 入ったところで止まらず、ターミナルの線路の奥まで進んで止まる
      if (target.trackCells && route.length) {
        const inside = new Set(target.trackCells.map((cell) => key(cell.x, cell.z)));
        let last = route[route.length - 1];
        let prev = route.length > 1 ? route[route.length - 2] : train.trail[0];
        for (let guard = 0; guard < target.trackCells.length; guard += 1) {
          const next = { x: last.x + (last.x - prev.x), z: last.z + (last.z - prev.z) };
          if (!inside.has(key(next.x, next.z))) break;
          route.push(next);
          prev = last;
          last = next;
        }
      }
      train.route = route;
      train.state = 'run';
    }

    // 到着
    if (train.route.length === 0) {
      train.speed = 0;
      train.progress = 0;
      train.state = 'dwell';
      train.dwell = config.dwellSeconds;
      train.refueled = false;
      this.game.events.emit('train:arrived', train);
      train.transferTimer = 0;
      train.doneWagons = [];
      train.route = null;
      return;
    }

    // 加速・減速（停車位置までの残りで止まれる速さに抑える）
    const remaining = train.route.length - train.progress;
    const stopSpeed = Math.sqrt(2 * config.brake * Math.max(0, remaining - 0.05));
    const wanted = powered ? Math.min(config.maxSpeed, stopSpeed) : 0;
    if (train.speed < wanted) train.speed = Math.min(wanted, train.speed + config.accel * dt);
    else train.speed = Math.max(wanted, train.speed - config.brake * dt);
    if (powered) train.speed = Math.max(train.speed, 0.6); // 最後の少しは低速で寄せる（止まりきらないように最低速度を保つ）
    else if (train.speed <= 0) {
      // 電気が来ていない: その場で止まって待つ（惰性で進んだ分はそのまま）
      train.status = this.noPowerText(train);
      return;
    }
    train.progress += train.speed * dt;
    if (train.powerSource === 'fuel') this.burnFuel(train, (config.fuelMW ?? 0) * dt);
    while (train.progress >= 1 && train.route.length) {
      train.progress -= 1;
      const next = train.route.shift();
      // 線路が撤去されていたら経路を作り直す
      if (!this.isRail(next.x, next.z)) {
        train.route = null;
        train.progress = 0;
        train.speed = 0;
        return;
      }
      train.trail.unshift(next);
      if (train.trail.length > config.trailCells) train.trail.pop();
    }
    if (!train.route.length) train.progress = 0;
    train.status = powered ? `${target.stationName ?? '駅'}へ走行中` : `惰性で走行中: ${this.noPowerText(train)}`;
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
    train.progress += train.speed * dt;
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
      if (train.trail.length > config.trailCells) train.trail.pop();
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
    if ((train.speed ?? 0) > 0.05) return false;
    const occupied = Math.min(train.trail.length, Math.ceil((train.wagons.length + 1) * this.config.carSpacing) + 1);
    train.trail = train.trail.slice(0, occupied).reverse();
    while (train.trail.length < this.config.trailCells) train.trail.push({ ...train.trail[train.trail.length - 1] });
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
    const spacing = this.config.carSpacing;
    const front = this.pointBehind(train, index * spacing + 0.15);
    const back = this.pointBehind(train, index * spacing + spacing - 0.35);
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
    return [...this.factory.buildings.values()].filter((building) => building.typeId === 'cargo_platform' || building.typeId === 'freight_terminal');
  }

  /**
   * 停車中、近くのプラットフォームと貨車でコンテナをやり取りする（containerSwap.js のきまり）。
   * 1回の停車で貨車1両につき1回。受け取る側が埋まっている貨車があれば、空くまで発車しない（詰まり）。
   * @returns {boolean} 詰まっているか
   */
  transferAtStation(train, dt) {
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
          const result = exchangeContainer(wagon, platform);
          if (result === 'blocked') {
            jammed = true;
            return;
          }
          train.doneWagons.push(index);
          if (result !== 'none') {
            this.game.events.emit('platform:changed', platform);
            this.game.events.emit('container:exchanged', { x: pose.x, z: pose.z });
          }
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
      const result = exchangeContainer(best.wagon, platform);
      if (result === 'blocked') {
        jammed = true;
        continue;
      }
      train.doneWagons.push(best.index);
      if (result !== 'none') {
        this.game.events.emit('platform:changed', platform);
        this.game.events.emit('container:exchanged', { x: platform.x, z: platform.z });
      }
    }
    train.jammed = jammed;
    return jammed;
  }

  /** トラックの近くのプラットフォーム */
  platformNear(x, z, reach = 3.5) {
    let best = null;
    for (const platform of this.platforms()) {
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
      kind: train.kind,
      fuel: train.fuel,
      fuelEnergy: train.fuelEnergy,
      name: train.name,
      trail: train.trail,
      wagons: train.wagons,
      schedule: train.schedule,
      lineId: train.lineId,
      scheduleIndex: train.scheduleIndex,
      auto: train.auto,
      reversed: train.reversed,
    }));
  }

  loadFrom(saved) {
    this.removeAll();
    for (const entry of saved ?? []) this.spawn(entry.trail?.[0]?.x ?? 0, entry.trail?.[0]?.z ?? 0, entry);
  }
}
