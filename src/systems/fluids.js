/**
 * fluids.js
 * 液体システム（仕様16）。
 *
 * - パイプはグリッドの1ブロックを単位とし、セルごとに「液体の種類・保有量・圧力・流速・輸送量・接続先・接続方向」を持つ（16-2）。
 *   ただし計算は「液体ネットワーク」単位でまとめて行い、処理負荷を抑える（16-2）。
 *   セルの値はネットワークの値から求める（保有量 = 充填率 × セル容量、圧力 = 揚程 − 高さ など）。
 * - 流速があり、流速が0に近いほど輸送量も0に近づく（16-1）。
 *   ここでは「流速 = ネットワークを実際に流れた量 ÷ パイプの最大輸送量」とし、輸送量はパイプの性能と
 *   ネットワークの充填率（簡易的な圧力）で決まる。満たされていないパイプはあまり流れない。
 * - 高低差: 液体を押し上げられる高さ（揚程）は、抽出機・ポンプ・タンクが与える。揚程より高い搬入口には届かない。
 *   プレイヤーには圧力を直接管理させず、「届かない」ことだけを表示する（16-1）。
 * - ポンプはパイプの間に置き、後ろ（入口）から前（出口）へ送る。出口側の揚程を上げる。電力が必要。
 * - 違う種類の液体は混ざらない（後から来た液体は入れない）。ただし、もう供給元のない残り（つなぎ替えたあとの残液）は、
 *   別の液体が来たときに流し出して入れ替える（2026-12-23）。
 * - 設備から出た液体（副産物の水など）は、抽出機・ポンプより先にパイプへ入れる。入口側のラインに戻しても止まらない（2026-12-23）。
 *
 * 単位: m³。数値はすべて config.fluids（仮値。仕様16-3で未確定）。
 */
import { buildingCells, worldPorts, portOutsideCell } from './shapes.js';
import { cellKey3 } from '../world/directions.js';
import { pipeCellLinks, linkNeighbor, oppositeLink } from './pipeLinks.js';

export function isFluidItem(data, item) {
  return data.items.get(item)?.category === 'fluid';
}

class UnionFind {
  constructor() {
    this.parent = new Map();
  }

  find(key) {
    if (!this.parent.has(key)) this.parent.set(key, key);
    let root = key;
    while (this.parent.get(root) !== root) root = this.parent.get(root);
    let node = key;
    while (this.parent.get(node) !== root) {
      const next = this.parent.get(node);
      this.parent.set(node, root);
      node = next;
    }
    return root;
  }

  union(a, b) {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.parent.set(ra, rb);
  }
}

export class FluidSystem {
  constructor(factory) {
    this.factory = factory;
    this.data = factory.data;
    this.config = factory.data.config.fluids;
    this.tps = factory.tps;
    this.dirty = true;
    /** セル "x,y,z" → { buildingId, network } */
    this.cells = new Map();
    /** ネットワークID → 状態 */
    this.networks = new Map();
    /** 設備ID → [{ port, network }] */
    this.attachments = new Map();
  }

  markDirty() {
    this.dirty = true;
  }

  pipeCapacityOf(def) {
    return (def.fluidPerMinute ?? this.config.pipeMk1PerMinute) / 60; // m³/秒
  }

  /* ---------------- ネットワークの作り直し ---------------- */
  rebuild() {
    const factory = this.factory;
    const previousCells = this.cells;
    const previousNetworks = this.networks;
    const uf = new UnionFind();
    const cells = new Map();
    for (const building of factory.buildings.values()) {
      const def = this.data.buildings.get(building.typeId);
      if (def.kind !== 'pipe') continue;
      for (const cell of pipeCellLinks(def, building)) {
        const key = cellKey3(cell.x, cell.y, cell.z);
        cells.set(key, { buildingId: building.id, x: cell.x, y: cell.y, z: cell.z, links: cell.links, rate: this.pipeCapacityOf(def) });
        uf.find(key);
      }
    }
    // パイプは口どうしが向かい合うときだけつながる（ベルトと同じく、隣にあるだけではつながらない。pipeLinks.js）
    for (const [key, cell] of cells) {
      for (const dir of cell.links) {
        const n = linkNeighbor(cell, dir);
        const other = cells.get(cellKey3(n.x, n.y, n.z));
        if (other?.links.includes(oppositeLink(dir))) uf.union(key, cellKey3(n.x, n.y, n.z));
      }
    }

    this.networks = new Map();
    for (const [key, cell] of cells) {
      const root = uf.find(key);
      if (!this.networks.has(root)) {
        this.networks.set(root, { id: root, cells: [], fluid: null, amount: 0, rate: Infinity, head: 0, flow: 0, reachable: true, sources: [], sinks: [], tanks: [], pumpsIn: [], pumpsOut: [] });
      }
      const network = this.networks.get(root);
      network.cells.push(cell);
      network.rate = Math.min(network.rate, cell.rate);
      cell.network = network;
      // 前のネットワークの中身を、セルの割合で引き継ぐ
      // （同じ場所でも、置き直した別のパイプには引き継がない）
      const previous = previousCells.get(key);
      const before = previous?.buildingId === cell.buildingId ? previous.network : null;
      if (before && before.fluid && before.amount > 0 && before.cells.length) {
        network.carried ??= new Map();
        network.carried.set(before.fluid, (network.carried.get(before.fluid) ?? 0) + before.amount / before.cells.length);
      }
    }
    for (const network of this.networks.values()) {
      network.capacity = network.cells.length * this.config.cellVolume;
      // 違う液体のパイプをつないだときは、多い方の液体だけを残す（混ぜて量を足さない）
      for (const [fluid, amount] of network.carried ?? []) {
        if (amount <= network.amount) continue;
        network.fluid = fluid;
        network.amount = amount;
      }
      delete network.carried;
      network.amount = Math.min(network.amount, network.capacity);
      if (network.amount <= 1e-6) network.fluid = null;
    }
    this.cells = cells;

    // 設備の液体ポートとパイプのつながり
    this.attachments = new Map();
    for (const building of factory.buildings.values()) {
      const def = this.data.buildings.get(building.typeId);
      if (!def.ports?.some((port) => port.kind === 'fluid')) continue;
      const list = [];
      for (const port of worldPorts(def, building)) {
        if (port.kind !== 'fluid') continue;
        const outside = portOutsideCell(port);
        const cell = cells.get(cellKey3(outside.x, outside.y ?? port.y ?? 0, outside.z));
        // パイプの口が液体口を向いているときだけつながる
        if (!cell || !cell.links.includes(oppositeLink(port.side))) continue;
        list.push({ port, network: cell.network });
        const entry = { building, def, port };
        if (def.kind === 'pump') {
          if (port.io === 'in') cell.network.pumpsIn.push(entry);
          else cell.network.pumpsOut.push(entry);
        } else if (def.kind === 'fluid_tank') {
          cell.network.tanks.push(entry);
        } else {
          if (port.io === 'out' || port.io === 'both') cell.network.sources.push(entry);
          if (port.io === 'in' || port.io === 'both') cell.network.sinks.push(entry);
        }
      }
      this.attachments.set(building.id, list);
    }
    void previousNetworks;
    this.dirty = false;
  }

  /* ---------------- 1Tick ---------------- */
  tick() {
    if (this.dirty) this.rebuild();
    const dt = 1 / this.tps;
    const config = this.config;
    // 揚程（押し上げられる高さ）: 抽出機・設備の排出・タンクは自分の高さ + 一定、ポンプは出口側を大きく上げる
    for (const network of this.networks.values()) {
      let head = -Infinity;
      for (const { building } of network.sources) head = Math.max(head, (building.y ?? 0) + config.sourceHead);
      for (const { building } of network.tanks) if ((building.fluidStore?.amount ?? 0) > 0) head = Math.max(head, (building.y ?? 0) + config.tankHead);
      for (const { building } of network.pumpsOut) if (building.powered || this.freePower(building)) head = Math.max(head, (building.y ?? 0) + config.pumpHead);
      // 供給元がなくなったパイプの残りは、いちばん高いパイプの高さまで流れ落ちる
      network.head = Number.isFinite(head) ? head : Math.max(...network.cells.map((cell) => cell.y));
      network.in = 0;
      network.out = 0;
    }

    // 設備から出た液体（精製の副産物など）を、抽出機・ポンプより先に入れる
    for (const network of this.networks.values()) {
      network.pushed = 0;
      for (const entry of network.sources) if (entry.def.kind === 'processor') this.pushSource(network, entry, dt);
    }

    // ポンプ: 入口側のネットワークから出口側へ送る
    for (const building of this.pumps()) {
      const def = this.data.buildings.get(building.typeId);
      const ports = this.attachments.get(building.id) ?? [];
      const from = ports.find((entry) => entry.port.io === 'in')?.network;
      const to = ports.find((entry) => entry.port.io === 'out')?.network;
      building.wantsPower = Boolean(from && to && from.amount > 0.01);
      building.running = false;
      if (!from || !to || !(building.powered || this.freePower(building))) continue;
      if (to.fluid && from.fluid && to.fluid !== from.fluid && !this.flushStranded(to, from.fluid)) continue;
      const move = Math.min((def.fluidPerMinute / 60) * dt * Math.min(1, from.amount / (from.capacity * 0.25)), from.amount, to.capacity - to.amount, to.rate * dt);
      if (move <= 1e-6) continue;
      to.fluid = from.fluid;
      from.amount -= move;
      to.amount += move;
      from.out += move;
      to.in += move;
      building.running = true;
      building.pumped = move / dt;
      if (from.amount <= 1e-6) from.fluid = null;
    }

    for (const network of this.networks.values()) {
      const budget = network.rate * dt;
      // 1) 出す側（抽出機・ターミナルなど。設備の排出口は上で済ませた）
      for (const entry of network.sources) if (entry.def.kind !== 'processor') this.pushSource(network, entry, dt);
      const pushed = network.pushed;
      // 2) 受け取る側（設備の搬入口）。揚程より高い所には届かない。流れる量は充填率（簡易な圧力）で決まる
      let pulled = 0;
      const fill = network.capacity > 0 ? network.amount / network.capacity : 0;
      const pressureFactor = Math.min(1, fill / config.fullFlowFill);
      network.reachable = true;
      for (const { building, def, port } of network.sinks) {
        if (!network.fluid) break;
        const want = this.sinkWants(building, def, network.fluid, port);
        if (want <= 0) continue;
        if ((building.y ?? 0) > network.head) {
          network.reachable = false;
          continue;
        }
        const move = Math.min(want, network.amount, (budget - pulled) * pressureFactor);
        if (move <= 0) continue;
        this.sinkReceive(building, def, network.fluid, move, port);
        network.amount -= move;
        pulled += move;
      }
      // 3) タンク: ネットワークの充填率を目標（全開で流れる充填率）に保つ。余りは貯め、足りなければ出す
      const target = network.capacity * config.fullFlowFill;
      for (const { building, def } of network.tanks) {
        const store = building.fluidStore ?? { item: null, amount: 0 };
        if (store.item && network.fluid && store.item !== network.fluid && !(store.amount > 0 && this.flushStranded(network, store.item))) continue;
        if (network.amount > target && network.fluid) {
          const move = Math.min(network.amount - target, def.fluidCapacity - store.amount, budget);
          if (move > 0) {
            store.item = network.fluid;
            store.amount += move;
            network.amount -= move;
            network.out += move;
          }
        } else if (network.amount < target && store.amount > 0) {
          const move = Math.min(store.amount, target - network.amount, budget);
          if (move > 0) {
            network.fluid = network.fluid ?? store.item;
            store.amount -= move;
            network.amount += move;
            network.in += move;
          }
        }
        if (store.amount <= 1e-6) {
          store.amount = 0;
          store.item = null;
        }
        building.fluidStore = store;
      }
      if (network.amount <= 1e-6) {
        network.amount = 0;
        network.fluid = null;
      }
      network.in += pushed;
      network.out += pulled;
      // 流速（毎秒の流量）はなめらかに変化させる
      const flow = Math.max(network.in, network.out) / dt; // 入った量と出た量の多い方を流量とする
      network.flow += (flow - network.flow) * Math.min(1, dt * 4);
    }
  }

  /** 出す側の1つ（抽出機・設備の排出口）からネットワークへ入れる */
  pushSource(network, { building, port }, dt) {
    // 出口が2つある設備（分解機、2026-12-16）: slot 2 の出口は2つ目の置き場 fluidOut2 から出す
    const key = port?.slot === 2 ? 'fluidOut2' : 'fluidOut';
    const out = building[key];
    if (!out || out.amount <= 0) return;
    if (network.fluid && network.fluid !== out.item && !this.flushStranded(network, out.item)) return;
    const move = Math.min(out.amount, network.capacity - network.amount, network.rate * dt - network.pushed);
    if (move <= 0) return;
    network.fluid = out.item;
    network.amount += move;
    out.amount -= move;
    if (out.amount <= 1e-6) building[key] = null;
    network.pushed += move;
  }

  /** このネットワークに fluid を送れる設備・タンク・ポンプの上流がつながっているか */
  hasSupply(network, fluid, seen = new Set()) {
    if (seen.has(network)) return false;
    seen.add(network);
    for (const { building, def } of network.sources) {
      if (building.fluidOut?.item === fluid || building.fluidOut2?.item === fluid) return true;
      if (def.kind === 'fluid_extractor' && this.factory.extractorSource(building, def)?.resource === fluid) return true;
      if (this.data.recipes.get(building.recipeId)?.outputs.some((entry) => entry.item === fluid)) return true;
    }
    if (network.tanks.some(({ building }) => building.fluidStore?.item === fluid && building.fluidStore.amount > 0)) return true;
    return network.pumpsOut.some(({ building }) => {
      const from = (this.attachments.get(building.id) ?? []).find((entry) => entry.port.io === 'in')?.network;
      return Boolean(from) && (from.fluid === fluid || this.hasSupply(from, fluid, seen));
    });
  }

  /**
   * パイプに残った、もう供給元のない液体を流し出す（2026-12-23）。つなぎ替えたあとの残りが抜けず、別の液体が入らなかった。
   * 供給元が残っている液体は流さない（混ざらない決まりのまま）。
   * @returns {boolean} 空にして next を入れられるようになったら true
   */
  flushStranded(network, next) {
    if (this.hasSupply(network, network.fluid)) return false;
    this.factory.events?.emit('fluids:flushed', { item: network.fluid, amount: network.amount, next });
    network.amount = 0;
    network.fluid = null;
    return true;
  }

  freePower(building) {
    const def = this.data.buildings.get(building.typeId);
    return Boolean(def.powerMW) && !this.factory.power.networkOf.has(building.id) && this.factory.creative && this.data.config.power.creativeFreePower;
  }

  pumps() {
    const list = [];
    for (const building of this.factory.buildings.values()) if (building.typeId === 'pump') list.push(building);
    return list;
  }

  /** 設備がこの液体をあと何 m³ 受け取れるか */
  sinkWants(building, def, fluid, port = null) {
    // 幅2の駅（2026-12-05）: 燃料口はディーゼルの液体燃料を、貨物駅の荷物口は「積む」設定のときだけ液体を受け取る
    if (def.kind === 'station' && def.gauge === 2) {
      const cap = def.fluidCapacity ?? 200;
      if (port?.role === 'fuel') {
        if (!(this.data.config.rail?.wide?.diesel?.fluidFuels ?? []).some((entry) => entry.item === fluid)) return 0;
        if (building.fuelFluid && building.fuelFluid.item !== fluid) return 0;
        return Math.max(0, cap - (building.fuelFluid?.amount ?? 0));
      }
      if (def.id !== 'freight_station' || (building.stationMode !== 'load' && !this.factory.lines?.wantsLoadAt(building.id))) return 0;
      if (building.fluidIn && building.fluidIn.item !== fluid) return 0;
      return Math.max(0, cap - (building.fluidIn?.amount ?? 0));
    }
    // 液体トラックターミナル（2026-12-16）: 「積む」のときだけ、入口のパイプから1種類だけ貯める
    if (def.kind === 'truck_terminal' && def.fluidDock) {
      if (building.platformMode !== 'load' || port?.io !== 'in') return 0;
      if (building.fluidIn && building.fluidIn.item !== fluid) return 0;
      return Math.max(0, (def.fluidCapacity ?? 1200) - (building.fluidIn?.amount ?? 0));
    }
    // 水槽土台（2026-12-05）: 水だけを入れる。減らない
    if (def.kind === 'water_trough') return fluid === 'water' ? Math.max(0, (def.fluidCapacity ?? 50) - (building.fluidStore?.amount ?? 0)) : 0;
    if (def.generatorMW && def.coolant) {
      if (fluid !== def.coolant.item) return 0;
      return Math.max(0, (def.fluidCapacity ?? 50) - (building.fluidIn?.item === fluid ? building.fluidIn.amount : 0));
    }
    if (def.generatorMW && def.fluidFuels) {
      const entry = def.fluidFuels.find((fuel) => fuel.item === fluid);
      if (!entry) return 0;
      return Math.max(0, (def.fluidCapacity ?? 50) - (building.fluidIn?.item === fluid ? building.fluidIn.amount : 0));
    }
    const recipe = this.data.recipes.get(building.recipeId);
    const input = recipe?.inputs.find((entry) => entry.item === fluid);
    if (!input) return 0;
    // 加工設備は材料ごとの置き場（混合機は液体を2種類受け取る）
    if (building.inputs) return Math.max(0, (def.fluidCapacity ?? 50) - (building.inputs[fluid] ?? 0));
    if (building.fluidIn && building.fluidIn.item !== fluid) return 0;
    return Math.max(0, (def.fluidCapacity ?? 50) - (building.fluidIn?.amount ?? 0));
  }

  sinkReceive(building, def, fluid, amount, port = null) {
    if (def.kind === 'station' && def.gauge === 2 && port?.role === 'fuel') {
      building.fuelFluid = { item: fluid, amount: (building.fuelFluid?.item === fluid ? building.fuelFluid.amount : 0) + amount };
      return;
    }
    if (def.kind === 'water_trough') {
      building.fluidStore = { item: fluid, amount: (building.fluidStore?.amount ?? 0) + amount };
      return;
    }
    if (building.inputs && !def.generatorMW) {
      building.inputs[fluid] = (building.inputs[fluid] ?? 0) + amount;
      return;
    }
    building.fluidIn = { item: fluid, amount: (building.fluidIn?.item === fluid ? building.fluidIn.amount : 0) + amount };
  }

  /* ---------------- UI用 ---------------- */
  /** パイプのセルの状態（仕様16-2の項目） */
  cellInfo(building) {
    if (this.dirty) this.rebuild();
    const def = this.data.buildings.get(building.typeId);
    const cells = buildingCells(def, building);
    const cell = this.cells.get(cellKey3(cells[0].x, cells[0].y, cells[0].z));
    if (!cell) return null;
    const network = cell.network;
    const fill = network.capacity > 0 ? network.amount / network.capacity : 0;
    const connections = cell.links.filter((dir) => {
      const n = linkNeighbor(cell, dir);
      return this.cells.get(cellKey3(n.x, n.y, n.z))?.links.includes(oppositeLink(dir));
    }).length;
    const machines = [...this.attachments.values()].flat().filter((entry) => entry.network === network).length;
    return {
      fluid: network.fluid,
      amount: fill * this.config.cellVolume,
      networkAmount: network.amount,
      networkCapacity: network.capacity,
      pressure: network.head - cell.y,
      head: network.head,
      flow: network.flow,
      speed: network.rate > 0 ? Math.min(1, network.flow / network.rate) : 0,
      rate: network.rate,
      connections,
      machines,
      cells: network.cells.length,
      reachable: network.reachable,
    };
  }

  /** 設備のポートがつながっているネットワーク */
  networksOf(building) {
    if (this.dirty) this.rebuild();
    return this.attachments.get(building.id) ?? [];
  }
}
