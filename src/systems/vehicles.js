/**
 * vehicles.js
 * 車両（仕様17-1）。トップダウン型レースゲームのような操作:
 *   アクセル・ブレーキ（後退）・ステアリング・慣性（横滑り）で走る。キャラクター操作とは別の操作体系。
 *
 * - 位置は車体の中心（ワールド座標）。heading は進行方向の角度で、前方ベクトルは (sin h, cos h)。
 * - 土台（道路）の上では最高速度とグリップが上がる。未舗装の地面では遅く、滑りやすい。
 * - 設備・木・岩・ワールド外にぶつかると跳ね返る。ベルトや計測ゲートの上は通れる。
 * - ふつうのトラックは倉庫と同じ枠数の荷台（vehicle.storage）を持つ（2026-12-05 ユーザー指示。コンテナ式ではない）。
 *   出し入れは手動（トラックの画面）か、トラックターミナルの横に止まったときの自動の出し入れ。
 * - コンテナトラックはコンテナを1個そのまま載せる（仕様14-3）。コンテナの載せ替えはコンテナターミナルで。
 *
 * 自動運転（ユーザー要望で追加。仕様18の未確定部分の仮の作り）:
 * - 「トラック用の道」（なぞって敷く一方通行の道）の上だけを走る。運転操作の物理は使わず、道のマスの中心を順にたどる。
 * - 路線（lines.js）の順にトラックターミナルを回り、止まるたびにコンテナごと積み下ろしする。
 *   「積む」ターミナル: 自分のコンテナ（空）を置いて、いちばん中身の多いコンテナを持っていく。
 *   「降ろす」ターミナル: 自分のコンテナ（荷物入り）を置いて、空のコンテナがあれば持っていく。
 * - 車両どうしはすり抜ける（衝突・渋滞は未実装）。
 *
 * 性能の数値は config.vehicles（仮値）。
 */
import { exchangeContainer, EXCHANGE_LABEL } from './containerSwap.js';
import { StorageBox } from './storage.js';
import { CellType, footprintCenter, rotatedSize } from '../world/buildGrid.js';
import { DIRS, rotateVector } from '../world/directions.js';

/** 車が上り下りできる段差（ブロック）。1段の段差は斜面として走れる */
const MAX_STEP = 1;

const cellKey = (x, z) => `${x},${z}`;

export class VehicleSystem {
  constructor(game) {
    this.game = game;
    this.data = game.data;
    /** 車両ID → 状態 */
    this.vehicles = new Map();
    this.nextId = 1;
  }

  get factory() {
    return this.game.factory;
  }

  specOf(vehicle) {
    return this.data.config.vehicles[vehicle.model] ?? this.data.config.vehicles.truck;
  }

  /* ---------------- 置く・片付ける ---------------- */
  /** 建築モードから置く（rotation は設備と同じ。正面が進行方向） */
  spawn(typeId, x, z, rotation, restore = null) {
    const def = this.data.buildings.get(typeId);
    const center = restore ? { x: restore.x, z: restore.z } : footprintCenter(x, z, def.size, rotation);
    const id = restore?.id ?? `v${this.nextId}`;
    const numeric = Number(String(id).slice(1));
    if (Number.isFinite(numeric)) this.nextId = Math.max(this.nextId, numeric + 1);
    // 設備の回転 r の正面は DIRS[r]（0=南）。前方ベクトル (sin h, cos h) にそろえる
    const frontHeading = [Math.PI, -Math.PI / 2, 0, Math.PI / 2][rotation % 4];
    const vehicle = {
      id,
      typeId,
      model: def.vehicle ?? 'truck',
      modelScale: this.data.config.vehicles[def.vehicle ?? 'truck']?.modelScale ?? 1,
      // 2026-12-23: 「探索車」を「乗用車」に改名した（仕様 #664。探索車は新しいオフロード車の名前）
      name: (typeId === 'explorer' ? restore?.name?.replace(/^探索車/, def.name) : restore?.name) ?? `${def.name} ${id.slice(1)}`,
      x: center.x,
      z: center.z,
      y: this.factory.groundLevel(Math.floor(center.x), Math.floor(center.z)),
      heading: restore?.heading ?? frontHeading,
      vx: 0,
      vz: 0,
      steer: 0,
      cargo: def.stacks ? null : restore?.cargo ?? null, // { storage }（コンテナトラックのコンテナ）
      storage: def.stacks ? { ...(restore?.storage ?? {}) } : null, // ふつうのトラックの荷台 { item: 個数 }
      odometer: restore?.odometer ?? 0,
      lineId: restore?.lineId ?? null,
      auto: restore?.auto ?? false,
      stopIndex: restore?.stopIndex ?? 0,
      autoState: 'run',
      path: null,
      status: '',
      fuel: restore?.fuel ?? null, // { item, amount }（燃料タンク）
      fuelEnergy: restore?.fuelEnergy ?? 0, // 燃やしている燃料の残り（MJ）
      // 液体輸送トラック（2026-12-16）: 液体・気体のタンク（1種類だけ）と体力（トラックだけ）
      tank: def.fluidCapacity ? restore?.tank ?? null : null, // { item, amount }（m³）
      hp: this.data.config.vehicles[def.vehicle ?? 'truck']?.maxHp ? restore?.hp ?? this.data.config.vehicles[def.vehicle].maxHp : null,
    };
    // 古いセーブ（2026-12-05 より前）: ふつうのトラックが積んでいたコンテナの中身を荷台へ移す。入りきらない分はコンテナのまま持ち運びへ
    if (def.stacks && restore?.cargo?.storage) {
      const box = this.storageBoxOf(vehicle);
      const left = {};
      for (const [item, amount] of Object.entries(restore.cargo.storage)) {
        const put = box.add(item, amount);
        if (amount - put > 0) left[item] = amount - put;
      }
      if (Object.keys(left).length) this.factory.carriedContainers.push({ storage: left });
    }
    this.vehicles.set(id, vehicle);
    this.game.events.emit('vehicle:added', vehicle);
    return vehicle;
  }

  /** 回収（積み荷のコンテナは持ち運びに回す） */
  collect(vehicleId) {
    const vehicle = this.vehicles.get(vehicleId);
    if (!vehicle) return false;
    if (vehicle.cargo) this.factory.carriedContainers.push({ storage: { ...vehicle.cargo.storage } });
    // 荷台の品物は持ち物へ。入りきらない分はコンテナに入れて持ち運ぶ
    if (vehicle.storage) {
      const left = {};
      for (const [item, amount] of Object.entries(vehicle.storage)) {
        const put = this.game.inventory.add(item, amount);
        if (amount - put > 0) left[item] = amount - put;
      }
      if (Object.keys(left).length) this.factory.carriedContainers.push({ storage: left });
      vehicle.storage = {};
    }
    this.vehicles.delete(vehicleId);
    this.game.events.emit('vehicle:removed', vehicle);
    return true;
  }

  removeAll() {
    for (const vehicle of [...this.vehicles.values()]) {
      this.vehicles.delete(vehicle.id);
      this.game.events.emit('vehicle:removed', vehicle);
    }
  }

  /* ---------------- 荷台（2026-12-05） ---------------- */
  /** ふつうのトラックの荷台の箱（荷台がない車は null） */
  storageBoxOf(vehicle) {
    if (!vehicle.storage) return null;
    const stacks = this.data.buildings.get(vehicle.typeId)?.stacks ?? 48;
    return new StorageBox(vehicle.storage, stacks, (item) => this.data.stackSize(item));
  }

  /** 品物を出し入れできる箱: 荷台か、コンテナトラックのコンテナ（create なら空のコンテナを用意する） */
  itemBoxOf(vehicle, create = false) {
    if (vehicle.storage) return this.storageBoxOf(vehicle);
    if (!this.specOf(vehicle).containerBay) return null;
    if (!vehicle.cargo && create) vehicle.cargo = { storage: {} };
    if (!vehicle.cargo) return null;
    return new StorageBox(vehicle.cargo.storage, this.data.buildings.get('container')?.stacks ?? 32, (item) => this.data.stackSize(item));
  }

  /** 積み荷の合計個数 */
  cargoCount(vehicle) {
    const counts = vehicle.storage ?? vehicle.cargo?.storage ?? {};
    return Object.values(counts).reduce((sum, amount) => sum + amount, 0);
  }

  /** 積み荷の埋まり具合 0〜1（見た目用） */
  cargoFill(vehicle) {
    const box = vehicle.storage ? this.storageBoxOf(vehicle) : vehicle.cargo ? this.itemBoxOf(vehicle) : null;
    return box ? box.usedStacks() / Math.max(1, box.stacks) : 0;
  }

  /**
   * トラックターミナルの荷物置き場とのあいだで品物を出し入れする（ターミナルの「積む／降ろす」設定に従う）。
   * 1回に動かすのは stacks スタック分まで。動かした個数を返す。
   */
  transferCargo(vehicle, terminal, stacks) {
    if (!terminal?.cargoStore) return 0;
    const load = terminal.platformMode === 'load';
    const station = this.factory.cargoBoxOf(terminal);
    const truck = this.itemBoxOf(vehicle, load && Object.keys(terminal.cargoStore).length > 0);
    if (!truck) return 0;
    const from = load ? station : truck;
    const to = load ? truck : station;
    let budget = stacks;
    let moved = 0;
    for (const item of Object.keys(from.counts)) {
      if (budget <= 0) break;
      const size = Math.max(1, this.data.stackSize(item));
      const amount = Math.min(from.count(item), to.spaceFor(item), Math.max(1, Math.floor(budget * size)));
      if (amount <= 0) continue;
      from.remove(item, amount);
      to.add(item, amount);
      budget -= amount / size;
      moved += amount;
    }
    if (vehicle.cargo && this.cargoCount(vehicle) === 0 && !load) vehicle.cargo = null; // 空になったコンテナは消える
    if (moved > 0) this.game.events.emit('vehicle:cargoMoved', { vehicle, terminal, moved, load });
    return moved;
  }

  /* ---------------- 燃料（2026-11-27 ユーザー指定: 燃料が無いと走らない） ---------------- */
  fuelsOf(vehicle) {
    return this.specOf(vehicle).fuels ?? [];
  }

  fuelEnergyOf(vehicle, item) {
    return this.fuelsOf(vehicle).find((entry) => entry.item === item)?.energyMJ ?? 0;
  }

  /** 燃料タンクの上限（個） */
  fuelCapacity(vehicle, item) {
    return this.data.stackSize(item) * (this.specOf(vehicle).fuelSlots ?? 1);
  }

  hasFuel(vehicle) {
    return (vehicle.fuelEnergy ?? 0) > 0 || (vehicle.fuel?.amount ?? 0) > 0;
  }

  /** あと何個入れられるか（違う種類の燃料が残っていれば 0） */
  fuelSpaceFor(vehicle, item) {
    if (!this.fuelEnergyOf(vehicle, item)) return 0;
    if (vehicle.fuel && vehicle.fuel.item !== item) return 0;
    return Math.max(0, this.fuelCapacity(vehicle, item) - (vehicle.fuel?.amount ?? 0));
  }

  /** 燃料を入れ、入れた数を返す */
  addFuel(vehicle, item, amount) {
    const put = Math.min(amount, this.fuelSpaceFor(vehicle, item));
    if (put <= 0) return 0;
    vehicle.fuel = { item, amount: (vehicle.fuel?.amount ?? 0) + put };
    return put;
  }

  /** energy MJ 分の燃料を燃やす（発電機と同じきまり） */
  burnFuel(vehicle, energy) {
    let need = energy;
    while (need > 1e-9) {
      if ((vehicle.fuelEnergy ?? 0) <= 0) {
        const fuel = vehicle.fuel;
        if (!fuel || fuel.amount <= 0) break;
        vehicle.fuelEnergy = this.fuelEnergyOf(vehicle, fuel.item);
        vehicle.burning = fuel.item;
        fuel.amount -= 1;
        if (fuel.amount <= 0) vehicle.fuel = null;
      }
      const used = Math.min(need, vehicle.fuelEnergy);
      vehicle.fuelEnergy -= used;
      need -= used;
    }
  }

  /** 満タンで走れるおよその時間（秒。アクセル全開のとき） */
  fuelSeconds(vehicle) {
    const mw = this.specOf(vehicle).fuelMW ?? 0;
    if (!mw) return Infinity;
    const energy = (vehicle.fuelEnergy ?? 0) + (vehicle.fuel ? vehicle.fuel.amount * this.fuelEnergyOf(vehicle, vehicle.fuel.item) : 0);
    return energy / mw;
  }

  /** すぐ横にあるトラックターミナル */
  terminalNear(vehicle, reach = 2.5) {
    let best = null;
    for (const building of this.factory.buildings.values()) {
      const def = this.data.buildings.get(building.typeId);
      if (def?.kind !== 'truck_terminal') continue;
      const center = footprintCenter(building.x, building.z, def.size, building.rotation);
      const size = rotatedSize(def.size, building.rotation);
      const distance = Math.hypot(Math.max(0, Math.abs(vehicle.x - center.x) - size.width / 2), Math.max(0, Math.abs(vehicle.z - center.z) - size.depth / 2));
      if (distance <= reach && (!best || distance < best.distance)) best = { building, distance };
    }
    return best?.building ?? null;
  }

  /** 止まっているトラックに、横のターミナルの燃料置き場から給油する */
  refuelFromTerminal(vehicle, terminal) {
    const fuel = terminal?.fuel;
    if (!fuel || fuel.amount <= 0) return 0;
    const put = this.addFuel(vehicle, fuel.item, fuel.amount);
    if (put > 0) {
      fuel.amount -= put;
      if (fuel.amount <= 0) terminal.fuel = null;
      this.game.events.emit('vehicle:refueled', { vehicle, terminal, amount: put });
    }
    return put;
  }

  /* ---------------- 液体輸送トラック（2026-12-16） ---------------- */
  /** タンクの容量（m³）。タンクのない車は 0 */
  tankCapacity(vehicle) {
    return this.data.buildings.get(vehicle.typeId)?.fluidCapacity ?? 0;
  }

  /**
   * 液体トラックターミナルとのあいだで液体・気体を出し入れする（ターミナルの「積む／降ろす」設定に従う）。
   * タンクには1種類だけ入る。動かした量（m³）を返す
   */
  transferFluid(vehicle, terminal, amount) {
    const capacity = this.tankCapacity(vehicle);
    const def = terminal ? this.data.buildings.get(terminal.typeId) : null;
    if (!capacity || !def?.fluidDock || amount <= 0) return 0;
    let moved = 0;
    if (terminal.platformMode === 'load') {
      const from = terminal.fluidIn;
      if (!from || from.amount <= 0) return 0;
      if (vehicle.tank && vehicle.tank.item !== from.item && vehicle.tank.amount > 1e-6) return 0;
      moved = Math.min(amount, from.amount, capacity - (vehicle.tank?.amount ?? 0));
      if (moved <= 1e-6) return 0;
      vehicle.tank = { item: from.item, amount: (vehicle.tank?.amount ?? 0) + moved };
      from.amount -= moved;
      if (from.amount <= 1e-6) terminal.fluidIn = null;
    } else {
      const from = vehicle.tank;
      if (!from || from.amount <= 0) return 0;
      if (terminal.fluidOut && terminal.fluidOut.item !== from.item && terminal.fluidOut.amount > 1e-6) return 0;
      moved = Math.min(amount, from.amount, (def.fluidCapacity ?? 1200) - (terminal.fluidOut?.amount ?? 0));
      if (moved <= 1e-6) return 0;
      terminal.fluidOut = { item: from.item, amount: (terminal.fluidOut?.amount ?? 0) + moved };
      from.amount -= moved;
      if (from.amount <= 1e-6) vehicle.tank = null;
    }
    if (moved > 0) this.game.events.emit('vehicle:fluidMoved', { vehicle, terminal, moved });
    return moved;
  }

  /** タンクの中身を捨てる（トラックの画面のボタン） */
  dumpTank(vehicle) {
    vehicle.tank = null;
  }

  /** 積み荷の種類: 'gas'（気体＝大爆発）・'flammable'（燃える液体＝小爆発）・'liquid'（こぼれるだけ）・null（空） */
  cargoHazard(vehicle) {
    const item = vehicle.tank?.amount > 1e-6 ? vehicle.tank.item : null;
    if (!item) return null;
    if (this.data.items.get(item)?.gas) return 'gas';
    const flammable = this.specOf(vehicle).explosion?.flammable ?? [];
    return flammable.includes(item) ? 'flammable' : 'liquid';
  }

  /** ぶつかったときの傷み（体力のある車だけ。impact = ぶつかる直前の速さ ブロック/秒） */
  crashDamage(vehicle, impact) {
    const spec = this.specOf(vehicle);
    if (vehicle.hp == null || !spec.maxHp || vehicle.wrecked) return;
    if (impact <= (spec.crashSpeed ?? 5)) return;
    const damage = (impact - spec.crashSpeed) * (spec.crashDamage ?? 10);
    vehicle.hp = Math.max(0, vehicle.hp - damage);
    this.game.events.emit('vehicle:crashed', { vehicle, damage, impact });
    if (vehicle.hp <= 0) this.wreck(vehicle);
    else if (this.game.driving === vehicle.id) this.game.hud?.toast(`${vehicle.name}が傷んだ（体力 ${Math.ceil(vehicle.hp)} / ${spec.maxHp}）`, 'warn');
  }

  /** 大破: 積み荷に応じて爆発し、車は消える（2026-12-16 ユーザー: 気体は全部大爆発・近くにいると死亡） */
  wreck(vehicle) {
    const spec = this.specOf(vehicle);
    const hazard = this.cargoHazard(vehicle);
    const blast = spec.explosion ?? {};
    const game = this.game;
    const at = { x: vehicle.x, y: (vehicle.y ?? 0) + 0.8, z: vehicle.z };
    vehicle.wrecked = true;
    const driving = game.driving === vehicle.id;
    if (driving) game.exitVehicle?.();
    const radius = hazard === 'gas' ? blast.bigRadius ?? 10 : hazard === 'flammable' ? blast.smallRadius ?? 4 : 0;
    if (radius > 0) {
      game.renderer?.effects?.explosion(at.x, at.y, at.z, radius);
      game.audio?.play('explosion', { at, range: 80 });
      game.enemies?.hearExplosion(at);
    }
    const player = game.player;
    const distance = player ? Math.hypot(player.position.x - at.x, player.position.z - at.z) : Infinity;
    const cargoName = vehicle.tank ? this.data.itemName(vehicle.tank.item) : '';
    game.hud?.toast(hazard === 'gas'
      ? `${vehicle.name}が大破し、積み荷の${cargoName}が大爆発した`
      : hazard === 'flammable'
        ? `${vehicle.name}が大破し、積み荷の${cargoName}に火がついて爆発した`
        : hazard === 'liquid'
          ? `${vehicle.name}が大破し、積み荷の${cargoName}がこぼれた`
          : `${vehicle.name}が大破した`, 'warn');
    this.game.events.emit('vehicle:wrecked', { vehicle, hazard });
    // 車は消える（荷台の品物はなくなる。燃料・タンクも失う）
    this.vehicles.delete(vehicle.id);
    this.game.events.emit('vehicle:removed', vehicle);
    if (player && radius > 0 && distance <= radius) {
      if (hazard === 'gas') player.damage(player.maxHealth * 10, 'explosion');
      else player.damage(blast.smallDamage ?? 40, 'explosion');
    }
  }

  /** 修理（トラックの画面。repairCost の素材で体力を満タンに） */
  repair(vehicle) {
    const spec = this.specOf(vehicle);
    if (vehicle.hp == null || vehicle.hp >= spec.maxHp) return { ok: false, reason: '傷んでいません' };
    const cost = spec.repairCost ?? [];
    const inventory = this.game.inventory;
    if (!cost.every((entry) => inventory.count(entry.item) >= entry.amount)) return { ok: false, reason: `素材が足りません（${cost.map((entry) => `${this.data.itemName(entry.item)}×${entry.amount}`).join('・')}）` };
    for (const entry of cost) inventory.remove(entry.item, entry.amount);
    vehicle.hp = spec.maxHp;
    return { ok: true };
  }

  /* ---------------- 走行（1Tick） ---------------- */
  /**
   * @param {number} dt 秒
   * @param {string|null} drivenId 運転中の車両
   * @param {{throttle:number, steer:number, brake:boolean}} controls
   */
  tick(dt, drivenId, controls) {
    for (const vehicle of this.vehicles.values()) {
      if (vehicle.auto && vehicle.id !== drivenId) {
        this.autoStep(vehicle, dt);
        continue;
      }
      const input = vehicle.id === drivenId ? controls : { throttle: 0, steer: 0, brake: true };
      this.step(vehicle, dt, input);
    }
    // 止まっているトラックは、横のターミナルから給油する（0.5秒ごと）
    for (const vehicle of this.vehicles.values()) {
      vehicle.fillTimer = (vehicle.fillTimer ?? 0) - dt;
      if (vehicle.fillTimer <= 0) {
        vehicle.fillTimer = 0.5;
        vehicle.cargoFillRatio = this.cargoFill(vehicle); // 荷台の荷物の見た目用
      }
      vehicle.refuelTimer = (vehicle.refuelTimer ?? 0) - dt;
      if (vehicle.refuelTimer > 0 || Math.abs(vehicle.speed ?? 0) > 0.3) continue;
      vehicle.refuelTimer = 0.5;
      const terminal = this.terminalNear(vehicle);
      if (terminal) this.refuelFromTerminal(vehicle, terminal);
      // 手で止めたトラックも、ターミナルの横では荷物を自動で出し入れする（2026-12-05）
      if (terminal && !vehicle.auto) {
        const moved = this.transferCargo(vehicle, terminal, this.autoConfig.cargoStacksPerSecond * 0.5);
        if (moved > 0) vehicle.lastTransfer = `${terminal.stationName}で${terminal.platformMode === 'load' ? '積み込み' : '荷降ろし'}中`;
        // 液体輸送トラック（2026-12-16）: 液体トラックターミナルの横ではタンクの中身を出し入れする
        const fluid = this.transferFluid(vehicle, terminal, (this.specOf(vehicle).fluidPerSecond ?? 100) * 0.5);
        if (fluid > 0) vehicle.lastTransfer = `${terminal.stationName}で${terminal.platformMode === 'load' ? '積み込み' : '荷降ろし'}中`;
      }
      // コンテナトラック: 貨物ターミナルの横に止まったら、自動でコンテナを受け渡す（1回止まるごとに1回。2026-12-03）
      if (this.specOf(vehicle).containerBay && !vehicle.auto) {
        const bay = this.freightTerminalNear(vehicle);
        if (bay && vehicle.bayDoneId !== bay.id) {
          const result = this.exchangeAtTerminal(vehicle, bay, 'truck');
          if (result !== 'blocked') vehicle.bayDoneId = bay.id;
          vehicle.lastTransfer = EXCHANGE_LABEL[result];
          if (result === 'drop' || result === 'take') this.game.events.emit('vehicle:containerBay', { vehicle, terminal: bay, result });
        }
      }
    }
    // 動き出したら、次に止まったときにまた受け渡す
    for (const vehicle of this.vehicles.values()) if (Math.abs(vehicle.speed ?? 0) > 1.5) vehicle.bayDoneId = null;
  }

  /** すぐ横（線路と反対側）にある貨物ターミナル */
  freightTerminalNear(vehicle, reach = 2.2) {
    let best = null;
    for (const building of this.factory.buildings.values()) {
      const def = this.data.buildings.get(building.typeId);
      if (!def?.truckBay) continue;
      // 道が一体になったコンテナターミナル（2026-12-05）: 中の道に止まっていれば受け渡す
      if (building.roadBlocks) {
        const inside = building.roadBlocks.some((b) => vehicle.x >= b.x && vehicle.x < b.x + 2 && vehicle.z >= b.z && vehicle.z < b.z + 2);
        if (inside) return building;
        continue;
      }
      const center = footprintCenter(building.x, building.z, def.size, building.rotation);
      const size = rotatedSize(def.size, building.rotation);
      const distance = Math.hypot(Math.max(0, Math.abs(vehicle.x - center.x) - size.width / 2), Math.max(0, Math.abs(vehicle.z - center.z) - size.depth / 2));
      if (distance > reach || (best && distance >= best.distance)) continue;
      // 線路側（ローカル西）ではなく、反対の東側に止まっているか
      const east = rotateVector(1, 0, building.rotation);
      const side = (vehicle.x - center.x) * east.x + (vehicle.z - center.z) * east.z;
      if (side < (east.x ? size.width : size.depth) / 2 - 0.4) continue;
      best = { building, distance };
    }
    return best?.building ?? null;
  }

  /* ---------------- 自動運転 ---------------- */
  get autoConfig() {
    return this.data.config.vehicles.auto;
  }

  /** トラック用の道のマス（なければ null） */
  routeAt(x, z) {
    const cell = this.factory.grid.get(x, z);
    if (!cell || cell.type !== CellType.TRANSPORT || !cell.refId) return null;
    const building = this.factory.buildings.get(cell.refId);
    if (building?.typeId === 'truck_route') return building;
    // 道が一体になったターミナル（2026-12-05）: 中の道の区画を、トラック用の道の区画として返す
    if (building?.roadBlocks) {
      const block = building.roadBlocks.find((b) => x >= b.x && x < b.x + 2 && z >= b.z && z < b.z + 2);
      if (block) return { x: block.x, z: block.z, y: building.y ?? 0, terminalId: building.id };
    }
    return null;
  }

  /** 道の区画（2×2）の左下の角。道でなければ null。自動運転の道順はこの区画単位で作る */
  tileOf(x, z) {
    const route = this.routeAt(x, z);
    return route ? { x: route.x, z: route.z } : null;
  }

  get routeTile() {
    return this.data.buildings.get('truck_route')?.tile ?? 1;
  }

  /** 道の区画から進める区画: 線路と同じく上下左右の隣の道（向きなし・分岐も可）。1段までの段差は斜面として上り下りできる（2026-11-30） */
  routeNext(cell) {
    const route = this.routeAt(cell.x, cell.z);
    if (!route) return [];
    const t = this.routeTile;
    const result = [];
    for (const dir of DIRS) {
      const next = this.routeAt(route.x + dir.x * t, route.z + dir.z * t);
      if (next && next.x === route.x + dir.x * t && next.z === route.z + dir.z * t && Math.abs((next.y ?? 0) - (route.y ?? 0)) <= MAX_STEP) result.push({ x: next.x, z: next.z });
    }
    return result;
  }

  /** ターミナルのすぐ横（1マス以内）にかかる道の区画 = 停車位置 */
  terminalStops(terminal) {
    // 道が一体になったターミナルは、中の道が停車位置
    if (terminal.roadBlocks) return terminal.roadBlocks.map((b) => ({ x: b.x, z: b.z }));
    const def = this.data.buildings.get(terminal.typeId);
    const size = rotatedSize(def.size, terminal.rotation);
    const found = new Map();
    for (let x = terminal.x - 1; x <= terminal.x + size.width; x += 1) {
      for (let z = terminal.z - 1; z <= terminal.z + size.depth; z += 1) {
        const tile = this.tileOf(x, z);
        if (tile) found.set(cellKey(tile.x, tile.z), tile);
      }
    }
    return [...found.values()];
  }

  /** 道に沿った最短の道順（from を含まない）。見つからなければ null */
  findRoutePath(from, goals) {
    const goalKeys = new Set(goals.map((cell) => cellKey(cell.x, cell.z)));
    const previous = new Map([[cellKey(from.x, from.z), null]]);
    const queue = [from];
    const limit = this.autoConfig.maxSearchCells;
    while (queue.length && previous.size < limit) {
      const cell = queue.shift();
      for (const next of this.routeNext(cell)) {
        const k = cellKey(next.x, next.z);
        if (previous.has(k)) continue;
        previous.set(k, cell);
        if (goalKeys.has(k)) {
          const path = [];
          for (let c = next; c && !(c.x === from.x && c.z === from.z); c = previous.get(cellKey(c.x, c.z))) path.unshift({ x: c.x, z: c.z });
          return path;
        }
        queue.push(next);
      }
    }
    return null;
  }

  /** 自動運転を入れる・切る */
  setAuto(vehicle, on) {
    if (on && !this.canAutoDrive(vehicle)) on = false;
    vehicle.auto = on;
    vehicle.path = null;
    vehicle.autoState = 'run';
    vehicle.vx = 0;
    vehicle.vz = 0;
    vehicle.speed = 0;
    vehicle.routeCell = null;
    vehicle.jammed = false;
    vehicle.status = on ? '' : '自動運転は止まっています';
  }

  currentStop(vehicle) {
    const line = this.game.lines?.get(vehicle.lineId);
    const stops = this.game.lines?.liveStops(line) ?? [];
    if (!stops.length) return null;
    return this.factory.buildings.get(stops[vehicle.stopIndex % stops.length]) ?? null;
  }

  advanceStop(vehicle) {
    const line = this.game.lines?.get(vehicle.lineId);
    const count = this.game.lines?.liveStops(line).length ?? 0;
    vehicle.stopIndex = count ? (vehicle.stopIndex + 1) % count : 0;
    vehicle.path = null;
  }

  autoStep(vehicle, dt) {
    const config = this.autoConfig;
    const brake = () => {
      vehicle.speed = Math.max(0, (vehicle.speed ?? 0) - config.brake * dt);
    };
    const target = this.currentStop(vehicle);
    if (!target) {
      brake();
      vehicle.status = vehicle.lineId ? '路線にターミナルがありません（ターミナルの「路線」タブで追加）' : '路線が選ばれていません';
      return;
    }
    const here = { x: Math.floor(vehicle.x), z: Math.floor(vehicle.z) };
    if (!vehicle.routeCell || !this.routeAt(vehicle.routeCell.x, vehicle.routeCell.z)) {
      if (!this.routeAt(here.x, here.z)) {
        // すぐ近く（1マス以内）の道に寄せる
        let best = null;
        const half = this.routeTile / 2;
        for (let dx = -1; dx <= 1; dx += 1) for (let dz = -1; dz <= 1; dz += 1) {
          const tile = this.tileOf(here.x + dx, here.z + dz);
          if (!tile) continue;
          const d = Math.hypot(tile.x + half - vehicle.x, tile.z + half - vehicle.z);
          if (!best || d < best.d) best = { x: tile.x, z: tile.z, d };
        }
        if (best && Math.abs(vehicle.speed ?? 0) < 0.5) {
          vehicle.routeCell = { x: best.x, z: best.z };
          vehicle.path = null;
          return;
        }
        brake();
        vehicle.status = 'トラック用の道の上に止めてから自動運転を入れてください';
        return;
      }
      vehicle.routeCell = this.tileOf(here.x, here.z);
      vehicle.path = null;
    }

    if (vehicle.autoState === 'dwell') {
      vehicle.speed = 0;
      vehicle.dwell -= dt;
      const transferAt = config.dwellSeconds - config.transferSeconds;
      // トラックターミナル（2026-12-05）: 荷台と荷物置き場で品物を出し入れする。動いている間は発車しない
      const fluidDock = this.data.buildings.get(target.typeId)?.fluidDock;
      if (target.cargoStore || fluidDock) {
        if (vehicle.dwell <= transferAt) {
          if (!vehicle.transferred) this.refuelFromTerminal(vehicle, target);
          vehicle.transferred = true;
          if (fluidDock) {
            // 液体トラックターミナル（2026-12-16）: タンクの出し入れが続いている間は発車しない
            const moved = this.transferFluid(vehicle, target, (this.specOf(vehicle).fluidPerSecond ?? 100) * dt);
            if (moved > 0) {
              vehicle.dwell = Math.max(vehicle.dwell, 0.5);
              vehicle.movedHere = (vehicle.movedHere ?? 0) + moved;
            }
            vehicle.lastTransfer = !this.tankCapacity(vehicle)
              ? 'タンクがなく受け渡しなし'
              : `${target.platformMode === 'load' ? '積んだ' : '降ろした'}量 ${Math.round(vehicle.movedHere ?? 0)}m³`;
          } else {
            const moved = this.transferCargo(vehicle, target, config.cargoStacksPerSecond * dt);
            if (moved > 0) {
              vehicle.dwell = Math.max(vehicle.dwell, 0.5);
              vehicle.movedHere = (vehicle.movedHere ?? 0) + moved;
            }
            const box = this.itemBoxOf(vehicle);
            vehicle.lastTransfer = !box && !vehicle.storage
              ? 'コンテナがなく受け渡しなし'
              : `${target.platformMode === 'load' ? '積んだ' : '降ろした'}品物 ${vehicle.movedHere ?? 0}個`;
          }
        }
        vehicle.jammed = false;
        vehicle.status = `${target.stationName}に停車中（${vehicle.lastTransfer ?? '受け渡し待ち'}）`;
        if (vehicle.dwell <= 0) {
          vehicle.autoState = 'run';
          vehicle.leftTerminalId = target.id;
          vehicle.movedHere = 0;
          this.advanceStop(vehicle);
        }
        return;
      }
      if (!vehicle.transferred && vehicle.dwell <= transferAt) {
        // コンテナの受け渡し（コンテナターミナル）はコンテナトラックだけ
        const result = this.specOf(vehicle).containerBay ? this.exchangeAtTerminal(vehicle, target, 'truck') : 'none';
        if (result === 'blocked') {
          // 受け取る側が埋まっている → 空くまでここで待つ（詰まり）
          vehicle.dwell = transferAt;
          vehicle.jammed = true;
          vehicle.status = `${target.stationName}で詰まり: ${EXCHANGE_LABEL.blocked}`;
          return;
        }
        vehicle.jammed = false;
        vehicle.transferred = true;
        this.refuelFromTerminal(vehicle, target);
        vehicle.lastTransfer = EXCHANGE_LABEL[result];
      }
      vehicle.status = `${target.stationName}に停車中（${vehicle.lastTransfer ?? '受け渡し待ち'}）`;
      if (vehicle.dwell <= 0) {
        vehicle.autoState = 'run';
        vehicle.leftTerminalId = target.id;
        this.advanceStop(vehicle);
      }
      return;
    }

    const goals = this.terminalStops(target);
    if (!goals.length) {
      brake();
      vehicle.status = `${target.stationName}の横にトラック用の道がありません`;
      return;
    }
    if (!vehicle.path) {
      const atGoal = goals.some((cell) => cell.x === vehicle.routeCell.x && cell.z === vehicle.routeCell.z);
      // 同じターミナルに続けて止まる路線（停車地が1つ）でなければ、止まった直後は次へ進む
      if (atGoal && vehicle.leftTerminalId !== target.id) vehicle.path = [];
      else vehicle.path = this.findRoutePath(vehicle.routeCell, goals);
      vehicle.leftTerminalId = null;
      if (!vehicle.path) {
        brake();
        vehicle.status = `${target.stationName}への道がつながっていません（道を確認）`;
        return;
      }
    }

    // 到着（停車位置のマスの中心まで寄せてから止まる）
    const half = this.routeTile / 2;
    const cellCenter = (cell) => ({ x: cell.x + half, z: cell.z + half });
    const next = vehicle.path[0] ?? null;
    const aim = next ? cellCenter(next) : cellCenter(vehicle.routeCell);
    const dx = aim.x - vehicle.x;
    const dz = aim.z - vehicle.z;
    const distance = Math.hypot(dx, dz);
    if (!next && distance < 0.08) {
      vehicle.autoState = 'dwell';
      vehicle.dwell = config.dwellSeconds;
      vehicle.transferred = false;
      vehicle.lastTransfer = null;
      vehicle.movedHere = 0;
      vehicle.speed = 0;
      vehicle.path = null;
      return;
    }

    // 燃料が無ければ止まる（その場で待つ。ターミナルの横なら給油されて動き出す）
    if (!this.hasFuel(vehicle)) {
      brake();
      vehicle.outOfFuel = true;
      vehicle.status = '燃料切れで止まっています（トラックの画面か、トラックターミナルの燃料置き場に燃料を入れてください）';
      if ((vehicle.speed ?? 0) <= 0) return;
    } else {
      vehicle.outOfFuel = false;
    }

    // 速さ: 残りの距離で止まれる速さまで
    const remaining = (vehicle.path.length ? vehicle.path.length - 1 : 0) * this.routeTile + distance;
    const wanted = vehicle.outOfFuel ? 0 : Math.min(config.speed, Math.sqrt(2 * config.brake * Math.max(0, remaining)) + 0.4);
    const speed = vehicle.speed ?? 0;
    vehicle.speed = speed < wanted ? Math.min(wanted, speed + config.accel * dt) : Math.max(wanted, speed - config.brake * dt);
    if (!vehicle.outOfFuel) this.burnFuel(vehicle, (this.specOf(vehicle).fuelMW ?? 0) * dt);

    let move = vehicle.speed * dt;
    // マスの中心をたどる（1Tickで複数マス進むこともある）
    while (move > 0) {
      const point = vehicle.path[0] ? cellCenter(vehicle.path[0]) : cellCenter(vehicle.routeCell);
      const ax = point.x - vehicle.x;
      const az = point.z - vehicle.z;
      const length = Math.hypot(ax, az);
      if (length <= move) {
        vehicle.x = point.x;
        vehicle.z = point.z;
        vehicle.odometer += length;
        move -= length;
        if (!vehicle.path.length) break;
        const reached = vehicle.path.shift();
        if (!this.routeAt(reached.x, reached.z)) {
          vehicle.path = null; // 道が撤去された → 道順を作り直す
          break;
        }
        vehicle.routeCell = reached;
      } else {
        vehicle.x += (ax / length) * move;
        vehicle.z += (az / length) * move;
        vehicle.odometer += move;
        move = 0;
      }
    }
    // 向き: 進む方向へなめらかに回す（前方ベクトルは (sin h, cos h)）
    if (distance > 0.02) {
      const want = Math.atan2(dx, dz);
      let diff = want - vehicle.heading;
      diff = Math.atan2(Math.sin(diff), Math.cos(diff));
      vehicle.heading += diff * Math.min(1, dt * config.turnRate);
    }
    const fwd = this.forward(vehicle);
    vehicle.vx = fwd.x * vehicle.speed;
    vehicle.vz = fwd.z * vehicle.speed;
    vehicle.y = this.factory.floorBelow(vehicle.x, vehicle.z, (vehicle.y ?? 0) + MAX_STEP + 0.05); // 宙に浮いた土台の下も走れる
    vehicle.onRoad = true;
    if (!vehicle.outOfFuel) vehicle.status = `${target.stationName}へ走行中`;
  }

  /** ターミナルでのコンテナの受け渡し（containerSwap.js のきまり）。結果を返す */
  exchangeAtTerminal(vehicle, terminal, role = 'truck') {
    const result = exchangeContainer(vehicle, terminal, role);
    if (result !== 'blocked' && result !== 'none') {
      this.game.events.emit('platform:changed', terminal);
      this.game.events.emit('container:exchanged', { x: terminal.x, z: terminal.z });
    }
    return result;
  }

  forward(vehicle) {
    return { x: Math.sin(vehicle.heading), z: Math.cos(vehicle.heading) };
  }

  onRoad(x, z) {
    return this.factory.foundationAt.has(`${Math.floor(x)},${Math.floor(z)}`) || Boolean(this.routeAt(Math.floor(x), Math.floor(z)));
  }

  step(vehicle, dt, input) {
    const spec = this.specOf(vehicle);
    const fwd = this.forward(vehicle);
    const road = this.onRoad(vehicle.x, vehicle.z);
    vehicle.onRoad = road;
    let vF = vehicle.vx * fwd.x + vehicle.vz * fwd.z;
    let lx = vehicle.vx - fwd.x * vF;
    let lz = vehicle.vz - fwd.z * vF;

    // 前後方向: アクセル・ブレーキ・後退。燃料が無いとアクセル（と後退）は効かない（ブレーキ・ハンドルは効く）
    const wanted = Math.max(-1, Math.min(1, input.throttle));
    const fueled = this.hasFuel(vehicle);
    vehicle.outOfFuel = !fueled;
    vehicle.wantsThrottle = wanted !== 0;
    let throttle = wanted;
    if (!fueled && !(wanted < 0 && vF > 0.05)) throttle = 0; // 前進中の S/↓ はブレーキなので燃料なしでも効く
    if (fueled && throttle !== 0 && !(throttle < 0 && vF > 0.05)) this.burnFuel(vehicle, (spec.fuelMW ?? 0) * Math.abs(throttle) * dt);
    vehicle.rockLift = spec.climbRocks ? this.rockLiftOf(vehicle, spec) : 0;
    const maxSpeed = (road ? spec.maxSpeedRoad : spec.maxSpeedOffroad) * (vehicle.rockLift ? spec.rockSpeed ?? 0.5 : 1);
    if (input.brake) {
      vF -= Math.sign(vF) * Math.min(Math.abs(vF), spec.brake * dt);
    } else if (throttle > 0) {
      if (vF < 0) vF = Math.min(0, vF + spec.brake * throttle * dt);
      else if (vF < maxSpeed) vF = Math.min(maxSpeed, vF + spec.accel * throttle * dt * (1 - (vF / maxSpeed) * (spec.torqueFalloff ?? 0.5))); // torqueFalloff: 速いほど加速が落ちる割合（大きいほど発進が力強く、伸びは穏やか）
    } else if (throttle < 0) {
      if (vF > 0) vF = Math.max(0, vF + spec.brake * throttle * dt);
      else if (vF > -spec.maxReverse) vF = Math.max(-spec.maxReverse, vF + spec.reverseAccel * throttle * dt);
    }
    // 空気抵抗・転がり抵抗。未舗装で最高速度を超えていたら徐々に落とす
    vF -= vF * spec.drag * dt;
    if (throttle === 0 && !input.brake) vF -= Math.sign(vF) * Math.min(Math.abs(vF), spec.rolling * dt);
    if (Math.abs(vF) > maxSpeed) vF -= Math.sign(vF) * Math.min(Math.abs(vF) - maxSpeed, spec.brake * 0.5 * dt);

    // 横方向: グリップで減衰（未舗装は滑りやすい = 慣性が残る）
    const grip = Math.exp(-(road ? spec.gripRoad : spec.gripOffroad) * dt);
    lx *= grip;
    lz *= grip;

    // ステアリング（速さに応じて効く。後退中は逆向き）
    // 1.0.0 E1（仕様 8.5）: 急すぎる挙動をなめらかにする。
    // 入力カーブ（小さな入力は弱く）→ 切れ角の補間（切るときはゆっくり・戻すときは少し速く）→ 速いほど切れ角を抑える
    const rawSteer = Math.max(-1, Math.min(1, input.steer));
    const steerTarget = Math.sign(rawSteer) * Math.abs(rawSteer) ** (spec.steerCurve ?? 1.4);
    const returning = Math.abs(steerTarget) < Math.abs(vehicle.steer) || Math.sign(steerTarget) !== Math.sign(vehicle.steer);
    const steerRate = returning ? spec.steerReturn ?? 7 : spec.steerResponse ?? 4;
    vehicle.steer += (steerTarget - vehicle.steer) * Math.min(1, dt * steerRate);
    const topSpeed = Math.max(spec.steerFullSpeed + 1, spec.maxSpeedRoad ?? spec.steerFullSpeed * 3);
    const fast = Math.min(1, Math.max(0, (Math.abs(vF) - spec.steerFullSpeed) / (topSpeed - spec.steerFullSpeed)));
    const steerFactor = Math.min(1, Math.abs(vF) / spec.steerFullSpeed) * (1 - (1 - (spec.highSpeedSteer ?? 0.55)) * fast);
    const oldHeading = vehicle.heading;
    vehicle.heading += vehicle.steer * spec.steerRate * steerFactor * Math.sign(vF) * dt;
    // 向きを変えると車体が壁・木・崖にめり込む場合は向きを変えない（めり込むと抜け出せなくなっていた。2026-12-03）
    if (vehicle.heading !== oldHeading && this.overlap(vehicle, vehicle.x, vehicle.z, vehicle.heading) > this.overlap(vehicle, vehicle.x, vehicle.z, oldHeading)) {
      vehicle.heading = oldHeading;
    }

    const newFwd = this.forward(vehicle);
    vehicle.vx = newFwd.x * vF + lx;
    vehicle.vz = newFwd.z * vF + lz;

    // 移動と衝突
    const nx = vehicle.x + vehicle.vx * dt;
    const nz = vehicle.z + vehicle.vz * dt;
    // 引っかかり対策（2026-12-03）: ぶつかったら壁に沿って滑る。すでにめり込んでいるときは、めり込みが増えない向きへは動ける
    const here = this.overlap(vehicle, vehicle.x, vehicle.z, vehicle.heading);
    const there = this.overlap(vehicle, nx, nz, vehicle.heading);
    const impactSpeed = Math.hypot(vehicle.vx, vehicle.vz); // ぶつかる直前の速さ（体力のある車の傷み、2026-12-16）
    let moved = false;
    if (there === 0 || (here > 0 && there <= here)) {
      moved = true;
    } else {
      const slideX = this.overlap(vehicle, nx, vehicle.z, vehicle.heading) === 0;
      const slideZ = !slideX && this.overlap(vehicle, vehicle.x, nz, vehicle.heading) === 0;
      if ((slideX || slideZ) && Math.hypot(slideX ? vehicle.vx : vehicle.vz, 0) > 0.3) {
        // 斜めに当たったときは当たっていない方向の成分だけ進む（少し減速）
        // 斜めの当たりは、壁に向かう速さの成分だけを傷みに数える
        const hit = Math.abs(slideX ? vehicle.vz : vehicle.vx);
        if (slideX) { vehicle.vz *= -spec.bounce; vehicle.vx *= 0.8; }
        else { vehicle.vx *= -spec.bounce; vehicle.vz *= 0.8; }
        vehicle.bumped = 0.25;
        this.moveTo(vehicle, slideX ? nx : vehicle.x, slideX ? vehicle.z : nz);
        this.crashDamage(vehicle, hit);
      } else {
        vehicle.vx *= -spec.bounce;
        vehicle.vz *= -spec.bounce;
        vehicle.bumped = 0.25;
        this.crashDamage(vehicle, impactSpeed);
      }
      if (vehicle.wrecked) return;
    }
    if (moved) this.moveTo(vehicle, nx, nz);
    // それでも動けない（めり込んだまま・アクセルを踏んでも進まない）状態が続いたら、近くの空いている場所へ押し出す
    const pushing = Math.abs(input.throttle ?? 0) > 0.1 && !input.brake;
    if (pushing && (here > 0 || !moved) && Math.abs(vF) < 0.6) vehicle.stuckTime = (vehicle.stuckTime ?? 0) + dt;
    else vehicle.stuckTime = 0;
    if (vehicle.stuckTime > (here > 0 ? 0.8 : 2.0)) {
      vehicle.stuckTime = 0;
      this.unstick(vehicle, input.throttle < 0 ? -1 : 1);
    }
    const previousY = vehicle.y ?? 0;
    vehicle.y = this.factory.floorBelow(vehicle.x, vehicle.z, (vehicle.y ?? 0) + MAX_STEP + 0.05); // 宙に浮いた土台の下も走れる
    // 上り坂（段を上がった）では少し失速する
    if (vehicle.y > previousY) {
      vF *= 0.85;
      vehicle.vx *= 0.85;
      vehicle.vz *= 0.85;
    }
    vehicle.bumped = Math.max(0, (vehicle.bumped ?? 0) - dt);
    vehicle.speed = vF;

    // 計測ゲートの通過判定（車体の中心が入ったセル）
    const cellKey = `${Math.floor(vehicle.x)},${Math.floor(vehicle.z)}`;
    if (cellKey !== vehicle.cellKey) {
      vehicle.cellKey = cellKey;
      const id = this.factory.space.get(Math.floor(vehicle.x), vehicle.y ?? 0, Math.floor(vehicle.z));
      const building = id ? this.factory.buildings.get(id) : null;
      if (building && building.id !== vehicle.lastGateId && this.data.buildings.get(building.typeId).kind === 'gate') {
        vehicle.lastGateId = building.id;
        this.game.timing.onGate(vehicle, building);
      } else if (!building) {
        vehicle.lastGateId = null;
      }
    }
  }

  moveTo(vehicle, x, z) {
    vehicle.odometer += Math.hypot(x - vehicle.x, z - vehicle.z);
    vehicle.x = x;
    vehicle.z = z;
  }

  /** 車体の点のうち、ぶつかるセル・越えられない段差にある数（0 = どこにも当たっていない） */
  overlap(vehicle, x, z, heading) {
    const spec = this.specOf(vehicle);
    const fx = Math.sin(heading);
    const fz = Math.cos(heading);
    const rx = fz;
    const rz = -fx;
    const hl = spec.length / 2;
    const hw = spec.width / 2;
    // 段差は車体中心の地面の高さ（=その場所に来たときの車の高さ）と比べる
    const baseY = this.factory.surfaceHeight(x, z);
    let count = 0;
    for (const [a, b] of [[hl, hw], [hl, -hw], [-hl, hw], [-hl, -hw], [hl, 0], [-hl, 0], [0, hw], [0, -hw]]) {
      const px = x + fx * a + rx * b;
      const pz = z + fz * a + rz * b;
      if (this.blocked(Math.floor(px), Math.floor(pz), spec.climbRocks)) count += 1;
      else if (Math.abs(this.factory.surfaceHeight(px, pz) - baseY) > MAX_STEP + 0.01) count += 1;
    }
    if (this.blocked(Math.floor(x), Math.floor(z), spec.climbRocks)) count += 2;
    // 2段以上の崖は越えられない（中心の高さが今の高さから1段を超えて変わる場所）
    if (Math.abs(baseY - (vehicle.y ?? baseY)) > MAX_STEP + 0.01) count += 2;
    return count;
  }

  /** めり込んで動けなくなった車を、進みたい向き（dir = 1 前 / -1 後ろ）を優先して近くの空いた場所へ出す */
  unstick(vehicle, dir = 1) {
    const fwd = this.forward(vehicle);
    const base = Math.atan2(fwd.x * dir, fwd.z * dir);
    for (let r = 0.25; r <= 3.01; r += 0.25) {
      for (let i = 0; i < 16; i += 1) {
        // 進みたい向き → その左右 → 横 → 反対 の順に試す
        const k = Math.ceil(i / 2) * (i % 2 ? 1 : -1);
        const a = base + (k * Math.PI) / 8;
        const x = vehicle.x + Math.sin(a) * r;
        const z = vehicle.z + Math.cos(a) * r;
        for (const turn of [0, Math.PI / 8, -Math.PI / 8, Math.PI / 4, -Math.PI / 4, Math.PI / 2]) {
          const heading = vehicle.heading + turn;
          if (this.overlap(vehicle, x, z, heading) === 0 && Math.abs(this.factory.surfaceHeight(x, z) - (vehicle.y ?? 0)) <= MAX_STEP + 0.01) {
            vehicle.x = x;
            vehicle.z = z;
            vehicle.heading = heading;
            vehicle.vx = 0;
            vehicle.vz = 0;
            vehicle.bumped = 0.25;
            return true;
          }
        }
      }
    }
    return false;
  }

  /** 地面に最初からある石のマスか */
  isRock(cx, cz) {
    const cell = this.factory.grid.get(cx, cz);
    return cell?.type === CellType.OBSTACLE && String(cell.refId).startsWith('rock');
  }

  /** 石を乗り越える車（探索車）が、いま石に乗って持ち上がっている高さ。前後の車軸と車体の真ん中で見る */
  rockLiftOf(vehicle, spec) {
    const fwd = this.forward(vehicle);
    const on = [-0.35, 0, 0.35].filter((t) => this.isRock(Math.floor(vehicle.x + fwd.x * spec.length * t), Math.floor(vehicle.z + fwd.z * spec.length * t))).length;
    return on ? (spec.rockLift ?? 0.4) * (on > 1 ? 1 : 0.6) : 0;
  }

  /** ぶつかるマスか。climbRocks なら石は乗り越えられるので数えない */
  blocked(cx, cz, climbRocks = false) {
    const grid = this.factory.grid;
    if (!grid.isInside(cx, cz)) return true;
    if (climbRocks && this.isRock(cx, cz)) return false;
    const cell = grid.get(cx, cz);
    // 設備・木・岩・鉱床（岩の塊）にはぶつかる。ベルトなど地面の輸送設備と計測ゲートは通れる
    return Boolean(cell) && (cell.type === CellType.BUILDING || cell.type === CellType.OBSTACLE || cell.type === CellType.NODE);
  }

  /* ---------------- コンテナの積み下ろし ---------------- */
  /** 後ろの近くに置いてあるコンテナ */
  nearbyContainer(vehicle) {
    const spec = this.specOf(vehicle);
    const fwd = this.forward(vehicle);
    const rear = { x: vehicle.x - fwd.x * (spec.length / 2 + 0.6), z: vehicle.z - fwd.z * (spec.length / 2 + 0.6) };
    let best = null;
    for (const building of this.factory.buildings.values()) {
      const def = this.data.buildings.get(building.typeId);
      if (def.kind !== 'container') continue;
      const center = footprintCenter(building.x, building.z, def.size, building.rotation);
      const distance = Math.min(Math.hypot(center.x - rear.x, center.z - rear.z), Math.hypot(center.x - vehicle.x, center.z - vehicle.z));
      if (distance < 3.2 && (!best || distance < best.distance)) best = { building, distance };
    }
    return best?.building ?? null;
  }

  /** 積み荷（コンテナ）を積める車か。乗用車・探索車は積めない */
  canCarry(vehicle) {
    return this.specOf(vehicle).cargo !== false;
  }

  /** コンテナを載せる車か（コンテナトラックだけ。ふつうのトラックは荷台。2026-12-05） */
  carriesContainer(vehicle) {
    return this.canCarry(vehicle) && !vehicle.storage;
  }

  /** 路線の自動運転ができる車か（乗用車・探索車はできない） */
  canAutoDrive(vehicle) {
    return this.specOf(vehicle).autoDrive !== false;
  }

  loadContainer(vehicle) {
    if (!this.carriesContainer(vehicle)) return { ok: false, reason: 'この車はコンテナを積めません（コンテナトラックで運びます）' };
    if (vehicle.cargo) return { ok: false, reason: 'もうコンテナを積んでいます' };
    const container = this.nearbyContainer(vehicle);
    if (!container) return { ok: false, reason: '近くにコンテナがありません（車両の後ろか横に置いてください）' };
    vehicle.cargo = { storage: { ...(container.storage ?? {}) } };
    this.factory.detachContainer(container);
    return { ok: true };
  }

  /** 車両の後ろにコンテナを降ろす（そのまま倉庫になる） */
  unloadContainer(vehicle) {
    if (!vehicle.cargo) return { ok: false, reason: 'コンテナを積んでいません' };
    const spec = this.specOf(vehicle);
    const fwd = this.forward(vehicle);
    // 車両の向きに近い回転（コンテナの長辺を車体に合わせる）
    const rotation = Math.abs(fwd.x) > Math.abs(fwd.z) ? (fwd.x > 0 ? 3 : 1) : fwd.z > 0 ? 2 : 0;
    const def = this.data.buildings.get('container');
    const size = rotatedSize(def.size, rotation);
    const back = spec.length / 2 + 1.3;
    const candidates = [back, back + 0.7, back + 1.4];
    for (const distance of candidates) {
      const cx = vehicle.x - fwd.x * distance;
      const cz = vehicle.z - fwd.z * distance;
      const x = Math.round(cx - size.width / 2);
      const z = Math.round(cz - size.depth / 2);
      const result = this.factory.place('container', x, z, rotation, { storage: vehicle.cargo.storage, y: this.factory.baseLevelFor(def, x, z, rotation) });
      if (result.ok) {
        vehicle.cargo = null;
        return { ok: true, building: result.building };
      }
    }
    return { ok: false, reason: '後ろにコンテナを降ろす空きがありません' };
  }

  /* ---------------- セーブ ---------------- */
  toJSON() {
    return [...this.vehicles.values()].map((vehicle) => ({
      id: vehicle.id,
      typeId: vehicle.typeId,
      name: vehicle.name,
      x: vehicle.x,
      z: vehicle.z,
      heading: vehicle.heading,
      cargo: vehicle.cargo,
      storage: vehicle.storage ?? undefined,
      odometer: vehicle.odometer,
      lineId: vehicle.lineId,
      auto: vehicle.auto,
      stopIndex: vehicle.stopIndex,
      fuel: vehicle.fuel,
      fuelEnergy: vehicle.fuelEnergy,
      tank: vehicle.tank ?? undefined,
      hp: vehicle.hp ?? undefined,
    }));
  }

  loadFrom(saved) {
    this.removeAll();
    for (const entry of saved ?? []) this.spawn(entry.typeId, 0, 0, 0, entry);
  }
}
