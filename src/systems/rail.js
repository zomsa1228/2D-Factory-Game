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
 */
import { exchangeContainer } from './containerSwap.js';
import { footprintCenter, rotatedSize } from '../world/buildGrid.js';
import { railConnected, railHeightAt } from '../world/railSlope.js';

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
    const groupOf = new Map();
    let next = 0;
    for (const cellKey of this.factory.railAt.keys()) {
      if (groupOf.has(cellKey)) continue;
      const id = next;
      next += 1;
      const [sx, sz] = cellKey.split(',').map(Number);
      const queue = [{ x: sx, z: sz }];
      groupOf.set(cellKey, id);
      while (queue.length) {
        const cell = queue.pop();
        for (const near of this.railNeighbors(cell.x, cell.z)) {
          const k = key(near.x, near.z);
          if (groupOf.has(k)) continue;
          groupOf.set(k, id);
          queue.push(near);
        }
      }
    }
    // 駅 → 隣の線路のグループ
    const stationsOf = new Map();
    for (const station of stations) {
      for (const group of new Set(this.stopCells(station).map((cell) => groupOf.get(key(cell.x, cell.z))))) {
        if (!stationsOf.has(group)) stationsOf.set(group, []);
        stationsOf.get(group).push(station);
      }
    }
    this.groups = { signature, groupOf, stationsOf };
    return this.groups;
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
  updateTrainPower(train) {
    if (train.kind === 'passenger') {
      // 旅客列車は燃料で走る（線路の電気は使わない）
      train.powerMW = 0;
      train.powerState = this.hasFuel(train) ? 'on' : 'nofuel';
      return train.powerState === 'on';
    }
    const feeders = this.feedersAt(train.trail[0]);
    const moving = train.state === 'run' && (train.route?.length ?? 0) > 0;
    const demand = !train.auto ? 0 : moving ? this.config.powerMWRunning : this.config.powerMWIdle;
    for (const station of feeders) station.railDemandMW = (station.railDemandMW ?? 0) + demand / feeders.length;
    train.powerMW = feeders.length ? demand : 0;
    train.powerState = !feeders.length ? 'none' : feeders.some((station) => station.powered) ? 'on' : 'shortage';
    return train.powerState === 'on';
  }

  /* ---------------- 旅客列車の燃料（トラックと同じきまり） ---------------- */
  get passengerSpec() {
    return this.config.passenger ?? {};
  }

  /** 走りの性能（旅客列車は config.rail.passenger で上書き） */
  motionOf(train) {
    if (train.kind !== 'passenger') return this.config;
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
    const mw = this.passengerSpec.fuelMW ?? 0;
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
      wagons: restore?.wagons ?? (passenger ? Array.from({ length: coaches }, () => ({ passenger: true, cargo: null })) : [{ cargo: null }, { cargo: null }]),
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
    if (train.kind === 'passenger') return '燃料切れで止まっています（旅客駅の燃料置き場か、列車の画面で燃料を入れてください）';
    return train.powerState === 'shortage'
      ? '電力不足で止まっています（駅がつながっている電力網の発電を増やしてください）'
      : '線路に電気が来ていません（この線路につながる駅を電線で電力網につないでください）';
  }

  tickTrain(train, dt) {
    const config = this.motionOf(train);
    const powered = this.updateTrainPower(train);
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
      train.status = train.lineId ? '路線に駅がありません（駅の「路線」タブで追加）' : '路線か時刻表に駅を登録してください';
      return;
    }

    if (train.state === 'dwell') {
      const jammed = this.transferAtStation(train, dt);
      if (jammed) {
        train.dwell = Math.max(train.dwell, config.transferSeconds);
        train.status = `${target.stationName ?? '駅'}で詰まり: 受け取る側にコンテナがあって受け渡せません`;
        return;
      }
      if (train.kind === 'passenger' && !train.refueled) {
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
        train.scheduleIndex = (train.scheduleIndex + 1) % Math.max(1, this.stopsOf(train).length);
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
    if (train.kind === 'passenger' && powered) this.burnFuel(train, (config.fuelMW ?? 0) * dt);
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
    return { x: cell.x + 0.5 + d.x * offset, z: cell.z + 0.5 + d.z * offset, heading: Math.atan2(d.x, d.z) };
  }

  /** 先頭から数えた位置（スロット）。折り返し中は機関車が最後尾になる（推進運転） */
  locoSlot(train) {
    return train.reversed ? train.wagons.length : 0;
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
    const frontY = this.railLevel(front.x, front.z);
    const backY = this.railLevel(back.x, back.z);
    const length = Math.hypot(front.x - back.x, front.z - back.z) || 1;
    // y は前後の平均（斜面の途中で車体が浮いたり沈んだりしない）、pitch は前上がりが正
    return { x, z, y: (frontY + backY) / 2, pitch: Math.atan2(frontY - backY, length), heading: Math.atan2(front.x - back.x, front.z - back.z) || front.heading };
  }

  /* ---------------- コンテナの受け渡し ---------------- */
  platforms() {
    return [...this.factory.buildings.values()].filter((building) => building.typeId === 'cargo_platform');
  }

  /**
   * 停車中、近くのプラットフォームと貨車でコンテナをやり取りする（containerSwap.js のきまり）。
   * 1回の停車で貨車1両につき1回。受け取る側が埋まっている貨車があれば、空くまで発車しない（詰まり）。
   * @returns {boolean} 詰まっているか
   */
  transferAtStation(train, dt) {
    if (train.kind === 'passenger') return false; // 旅客列車は貨物を積まない
    train.transferTimer = (train.transferTimer ?? 0) - dt;
    if (train.transferTimer > 0) return Boolean(train.jammed);
    train.transferTimer = this.config.transferSeconds;
    train.doneWagons ??= [];
    let jammed = false;
    for (const platform of this.platforms()) {
      const def = this.data.buildings.get(platform.typeId);
      const center = footprintCenter(platform.x, platform.z, def.size, platform.rotation);
      // プラットフォームのすぐ横にいる貨車
      let best = null;
      train.wagons.forEach((wagon, index) => {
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
