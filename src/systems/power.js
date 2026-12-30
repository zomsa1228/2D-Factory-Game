/**
 * power.js
 * 電力システム（仕様15）。CPU側・Tick単位で判定する。
 *
 * - 電柱と電線で電力を送る（2026-12-02 ユーザー指定のつなぎ方）:
 *     電線は「電柱 → 電柱」か「電柱 → 設備の接続口」を結ぶ1本の線。地面には置けず、両端は必ず電柱か接続口。
 *     設備どうしを直接つなぐことはできない（必ず電柱を通す）。電線1本にケーブル1個を使う（buildings.json の cost）。
 *     設備の接続口は背面の壁に付いている（connectorPoint）。電線を引くモードでは矢印で示す。
 * - ネットワーク … 電線でつながった電柱・設備の集まり。設備が2本以上の電線でつながれば、その設備を通して1つになる。
 * - 送電距離の制限はない（15-2）。1本の電線の長さだけ config.power.wireMaxLengthで制限する。
 * - ネットワークごとに発電量・消費量・蓄電量を管理する（15-3）。
 *   電力不足になったら、そのネットワークの設備はすべて止まる。優先順位はない。別のネットワークには影響しない。
 *   判定は毎Tick行う。動いていた電力網が電力不足で落ちたら、発電が足りても自動では再開せず、画面の「再開する」で動かす（#672、restart）。
 *   まだ一度も電力が届いていない電力網（つないだばかりで燃料が無いなど）は「落ちた」とは数えず、発電が始まればそのまま動く。
 * - 蓄電所は余剰を貯め、不足時に放電する。空になって不足したらネットワーク全体が止まる（15-4）。
 * - 発電機の燃料は自動供給（ベルトの搬入口）。手で入れることもできる（15-5）。
 *   発電機は負荷に応じて燃料を燃やす（消費電力が少なければ燃料も少なく済む）。
 * - Hub の発電所（バイオマス発電機と同じ性能）も、Hub の接続口に電線をつなげば通常のネットワークにつながる（15-5）。
 *
 * 単位: 電力 MW、エネルギー MJ（1 MW を 1秒 = 1 MJ）。蓄電量の表示は MWh（= 3600 MJ）。
 */
import { footprintCells, footprintCenter } from '../world/buildGrid.js';
import { DIRS, SIDE_OFFSET, turn } from '../world/directions.js';

/** 電力グラフ（#722）に残す長さ: 2秒ごとの平均を300点＝10分（仮の値）。ゲームが止まっている間は進まない。セーブには入れない */
export const HISTORY_STEP_SECONDS = 2;
export const HISTORY_SAMPLES = 300;

export function vertexKey(x, z) {
  return `${x},${z}`;
}

/** 電線の経路（頂点の列）→ 線分の一覧。線分は "x,z|x,z"（小さい方が先） */
export function wireEdges(path) {
  const edges = [];
  for (let i = 0; i < path.length - 1; i += 1) {
    const a = path[i];
    const b = path[i + 1];
    const steps = Math.abs(b.x - a.x) + Math.abs(b.z - a.z);
    const sx = Math.sign(b.x - a.x);
    const sz = Math.sign(b.z - a.z);
    for (let k = 0; k < steps; k += 1) {
      const p = { x: a.x + sx * k, z: a.z + sz * k };
      const q = { x: p.x + sx, z: p.z + sz };
      edges.push({ a: p, b: q });
    }
  }
  return edges;
}

export function edgeKey(a, b) {
  const first = a.x < b.x || (a.x === b.x && a.z < b.z) ? a : b;
  const second = first === a ? b : a;
  return `${first.x},${first.z}|${second.x},${second.z}`;
}

/** 設備の外周の頂点 */
export function perimeterVertices(def, building) {
  const cells = footprintCells(building.x, building.z, def.size, building.rotation);
  const minX = Math.min(...cells.map((cell) => cell.x));
  const minZ = Math.min(...cells.map((cell) => cell.z));
  const maxX = Math.max(...cells.map((cell) => cell.x)) + 1;
  const maxZ = Math.max(...cells.map((cell) => cell.z)) + 1;
  const vertices = [];
  for (let x = minX; x <= maxX; x += 1) {
    vertices.push({ x, z: minZ }, { x, z: maxZ });
  }
  for (let z = minZ + 1; z < maxZ; z += 1) {
    vertices.push({ x: minX, z }, { x: maxX, z });
  }
  return vertices;
}

/** 電柱の電線をかける高さ（碍子の位置。powerModels の電柱と合わせる） */
export const POLE_WIRE_HEIGHT = 1.84;

/** 電力に関わる設備か（発電・消費・蓄電） */
export function isPowerDef(def) {
  return Boolean(def && (def.powerMW || def.railPower || def.generatorMW || def.kind === 'battery'));
}

/** 電線の端にできるもの（電柱か、電力に関わる設備） */
export function isWireAnchorDef(def) {
  return def?.kind === 'pole' || isPowerDef(def);
}

/** 給水ホースで水を送り出すもの（給水口・水源） */
export function isHoseSourceDef(def) {
  return def?.kind === 'water_inlet' || (def?.kind === 'water_trough' && !def.sprinkler);
}

/** 給水ホースの端にできるもの（給水口・水源・スプリンクラー） */
export function isHoseAnchorDef(def) {
  return isHoseSourceDef(def) || Boolean(def?.sprinkler);
}

/** 線（電線・給水ホース）lineDef をつなげる設備か */
export function isLineAnchorDef(lineDef, def) {
  return lineDef?.hose ? isHoseAnchorDef(def) : isWireAnchorDef(def);
}

/** 線1本の最大の長さ */
export function lineMaxLength(lineDef, config) {
  return lineDef?.maxLength ?? config.power?.wireMaxLength ?? 100;
}

/** 接続口の碍子が、付いている面から外へ出る長さ（powerModels の接続口の形と合わせる） */
const CONNECTOR_REACH = 0.12;

/**
 * 電線をかける位置（ワールド座標）。電柱は碍子、設備は本体の面に付いた接続口。
 * 設備の接続口は def.powerPort = { side, offset, y, inset } で決める（回転0のとき）。
 *   side: 'back' / 'left' / 'right'（ports と同じ向き）、offset: 面に沿った位置（back は x、left・right は z。中心が0）、
 *   y: 床からの高さ、inset: 占有範囲の端から本体の面までの奥行き。
 * 値はモデルの面を測り、ベルト・液体の口を避けた物。全設備を tests/power-port.js で確かめる
 */
export function connectorPoint(def, building) {
  const baseY = building.y ?? 0;
  if (def.kind === 'pole') return { x: building.x, y: baseY + POLE_WIRE_HEIGHT, z: building.z };
  const center = footprintCenter(building.x, building.z, def.size, building.rotation);
  // 給水ホースは、給水口・水源・スプリンクラーの真ん中の柱につなぐ
  if (isHoseAnchorDef(def)) return { x: center.x, y: baseY + (def.hoseHeight ?? 0.6), z: center.z };
  const { side: face = 'back', offset = 0, inset = 0, y = Math.min(2.2, Math.max(0.6, (def.size.height ?? 1) * 0.7)) } = def.powerPort ?? {};
  const side = turn(building.rotation, SIDE_OFFSET[face]);
  const out = DIRS[side];
  // offset の正の向き（回転0で back は +x、left・right は +z）
  const along = DIRS[turn(building.rotation, SIDE_OFFSET[face === 'back' ? 'left' : 'back'])];
  const reach = (face === 'back' ? def.size.depth : def.size.width) / 2 + CONNECTOR_REACH - inset;
  return { x: center.x + out.x * reach + along.x * offset, y: baseY + y, z: center.z + out.z * reach + along.z * offset, side };
}

/** 電力網を再開できない理由（何MW足りないか）。足りていれば空文字 */
export function powerShortText(stats) {
  const short = stats.demand - stats.available;
  if (short <= 0) return '';
  const mw = (value) => value.toFixed(1);
  const battery = stats.available - stats.capacity;
  return `あと${mw(Math.max(0.1, short))} MW足りません（消費 ${mw(stats.demand)} / 発電 ${mw(stats.capacity)}${battery > 0 ? ` + 蓄電 ${mw(battery)}` : ''} MW）`;
}

/** 電線の長さ（両端の接続位置の距離） */
export function wireLength(path) {
  if (!path || path.length < 2) return 0;
  const [a, b] = path;
  return Math.hypot(b.x - a.x, (b.y ?? 0) - (a.y ?? 0), b.z - a.z);
}

/** 電線の中央のたるみ（length = 水平の長さ）。給水ホースは低い所を通るので、地面に沈まないようほとんどたるませない */
export function wireSag(length, hose = false) {
  if (hose) return Math.min(0.15, length * 0.02);
  return Math.min(1.2, 0.05 + length * 0.035);
}

/**
 * 古い電線（2026-12-02 まで: セルの境界線に沿って引き、設備の外周に触れるとつながる）を、
 * 新しい電線（電柱→電柱・電柱→設備）の組に置き換える。
 * 古いネットワークごとに、電柱どうしを近い順に結び（最小全域木）、各設備をいちばん近い電柱に結ぶ。
 * 電柱が1本もないネットワークは置き換えられない（電線は消える）。
 * @returns {Array<[string,string]>} 結ぶ組（設備ID）
 */
export function legacyWireLinks(oldWires, buildings, data) {
  const uf = new UnionFind();
  const wired = new Set();
  for (const wire of oldWires) {
    for (const edge of wireEdges(wire.path ?? [])) {
      const ka = vertexKey(edge.a.x, edge.a.z);
      const kb = vertexKey(edge.b.x, edge.b.z);
      wired.add(ka);
      wired.add(kb);
      uf.union(ka, kb);
    }
  }
  const poles = [];
  const machines = [];
  for (const building of buildings) {
    const def = data.buildings.get(building.typeId);
    if (def?.kind === 'pole') {
      const key = vertexKey(building.x, building.z);
      wired.add(key);
      poles.push({ building, key });
    } else if (isPowerDef(def)) {
      const keys = perimeterVertices(def, building).map((v) => vertexKey(v.x, v.z)).filter((key) => wired.has(key));
      for (let i = 1; i < keys.length; i += 1) uf.union(keys[0], keys[i]);
      if (keys.length) machines.push({ building, def, key: keys[0] });
    }
  }
  const groups = new Map();
  const groupOf = (key) => {
    const root = uf.find(key);
    if (!groups.has(root)) groups.set(root, { poles: [], machines: [] });
    return groups.get(root);
  };
  for (const pole of poles) groupOf(pole.key).poles.push(pole.building);
  for (const machine of machines) groupOf(machine.key).machines.push(machine);
  const links = [];
  for (const group of groups.values()) {
    if (!group.poles.length || (group.poles.length + group.machines.length) < 2) continue;
    // 電柱どうし（Prim 法）
    const done = [group.poles[0]];
    const rest = group.poles.slice(1);
    while (rest.length) {
      let best = null;
      for (const a of done) {
        for (let i = 0; i < rest.length; i += 1) {
          const d = Math.hypot(a.x - rest[i].x, a.z - rest[i].z);
          if (!best || d < best.d) best = { a, i, d };
        }
      }
      const [next] = rest.splice(best.i, 1);
      links.push([best.a.id, next.id]);
      done.push(next);
    }
    // 設備 → いちばん近い電柱
    for (const { building, def } of group.machines) {
      const point = connectorPoint(def, building);
      let best = null;
      for (const pole of group.poles) {
        const d = Math.hypot(pole.x - point.x, pole.z - point.z);
        if (!best || d < best.d) best = { pole, d };
      }
      links.push([best.pole.id, building.id]);
    }
  }
  return links;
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

export class PowerSystem {
  constructor(factory) {
    this.factory = factory;
    this.data = factory.data;
    this.tps = factory.tps;
    this.dirty = true;
    /** ネットワークID → { id, buildings:[], stats } */
    this.networks = new Map();
    /** 設備ID → ネットワークID */
    this.networkOf = new Map();
    /** 電力不足で止まっている電力網の数。音（soundHooks）・画面の表示（hud）・通信（story）はこれを見る */
    this.stoppedNetworks = 0;
    /** そのうち「再開する」を押すまで動かない数 */
    this.trippedCount = 0;
    /** グラフの点を取った回数（画面が描き直すかの目印）と、次の点までの Tick */
    this.sampleCount = 0;
    this.sampleTicks = 0;
  }

  markDirty() {
    this.dirty = true;
  }

  /** 電力に関わる設備か（発電・消費・蓄電） */
  isPowerBuilding(def) {
    return isPowerDef(def);
  }

  /* ---------------- ネットワークの作り直し ---------------- */
  /** 電線の両端（電柱・設備）を1つの節として、電線でつながった節をまとめる */
  rebuild() {
    const uf = new UnionFind();
    const { buildings } = this.factory;
    /** 電線がつながっている電柱・設備のID */
    const linked = new Set();
    for (const building of buildings.values()) {
      const def = this.data.buildings.get(building.typeId);
      if (def.kind === 'pole') uf.find(building.id);
      if (def.kind !== 'wire' || def.hose || !building.ends) continue;
      const [a, b] = building.ends;
      if (!buildings.has(a) || !buildings.has(b)) continue;
      linked.add(a);
      linked.add(b);
      uf.union(a, b);
    }

    const previous = this.networks;
    const previousOf = new Map(this.networkOf);
    this.networks = new Map();
    this.networkOf.clear();
    for (const building of buildings.values()) {
      const def = this.data.buildings.get(building.typeId);
      if (!this.isPowerBuilding(def) || !linked.has(building.id)) continue;
      const root = uf.find(building.id);
      if (!this.networks.has(root)) this.networks.set(root, { id: root, buildings: [], stats: previous.get(root)?.stats ?? emptyStats() });
      this.networks.get(root).buildings.push(building);
      this.networkOf.set(building.id, root);
    }
    this.nodeRoot = (id) => (buildings.has(id) ? uf.find(id) : null);
    this.inheritHistory(previous, previousOf);
    this.dirty = false;
  }

  /**
   * 電力網の番号とグラフの履歴を、組み替える前の電力網から引き継ぐ。
   * 分かれたときは設備をいちばん多く引き継いだ方、まとまったときは設備がいちばん多かった方の履歴を残す。残りは新しい番号で始める
   */
  inheritHistory(previous, previousOf) {
    const shares = [];
    for (const network of this.networks.values()) {
      const counts = new Map();
      for (const building of network.buildings) {
        const old = previous.get(previousOf.get(building.id));
        if (old) counts.set(old, (counts.get(old) ?? 0) + 1);
      }
      for (const [old, count] of counts) shares.push({ network, old, count });
    }
    shares.sort((a, b) => b.count - a.count || a.old.number - b.old.number);
    const taken = new Set();
    for (const { network, old } of shares) {
      if (network.number || taken.has(old)) continue;
      taken.add(old);
      network.number = old.number;
      network.history = old.history;
      network.sum = old.sum;
    }
    const used = new Set([...this.networks.values()].map((network) => network.number));
    let next = 1;
    for (const network of this.networks.values()) {
      if (network.number) continue;
      while (used.has(next)) next += 1;
      used.add(next);
      network.number = next;
      network.history = [];
      network.sum = null;
    }
  }

  /** グラフ用に毎Tickの値を足し、HISTORY_STEP_SECONDS ごとに平均を1点残す */
  recordHistory() {
    this.sampleTicks += 1;
    const full = this.sampleTicks >= HISTORY_STEP_SECONDS * this.tps;
    for (const network of this.networks.values()) {
      const { stats } = network;
      const sum = (network.sum ??= { ticks: 0, production: 0, demand: 0, capacity: 0, stopped: 0 });
      sum.ticks += 1;
      sum.production += stats.production;
      sum.demand += stats.demand;
      sum.capacity += stats.capacity;
      if (!stats.powered) sum.stopped += 1;
      if (!full) continue;
      network.history.push({ production: sum.production / sum.ticks, demand: sum.demand / sum.ticks, capacity: sum.capacity / sum.ticks, powered: sum.stopped * 2 < sum.ticks });
      if (network.history.length > HISTORY_SAMPLES) network.history.shift();
      network.sum = null;
    }
    if (!full) return;
    this.sampleTicks = 0;
    this.sampleCount += 1;
  }

  /* ---------------- 1Tick ---------------- */
  /**
   * 設備の「動きたい」フラグ（前Tickに factory が設定）から、各ネットワークの電力をやり取りし、
   * building.powered を決める。factory はこの結果を見て設備を動かす。
   */
  tick() {
    if (this.dirty) this.rebuild();
    const dt = 1 / this.tps;
    const { buildings } = this.factory;

    // つながっていない消費設備は電力なし
    for (const building of buildings.values()) {
      const def = this.data.buildings.get(building.typeId);
      if (def.powerMW && !this.networkOf.has(building.id)) {
        building.powered = this.factory.creative && this.data.config.power.creativeFreePower;
        building.powerState = building.powered ? 'creative' : 'none';
      }
      if (building.tripped && !this.networkOf.has(building.id)) building.tripped = false;
      // 線路へ送電する駅は、クリエイティブでも電力網につながないと電気を送らない（列車は電気が無いと走らない）
      if (def.railPower && !this.networkOf.has(building.id)) {
        building.powered = false;
        building.powerState = 'none';
      }
    }

    let stoppedNetworks = 0;
    let trippedCount = 0;
    for (const network of this.networks.values()) {
      let demand = 0;
      let capacity = 0;
      let batteryAvailable = 0;
      let batteryRoom = 0;
      let stored = 0;
      let storeCapacity = 0;
      const generators = [];
      const batteries = [];
      const consumers = [];
      for (const building of network.buildings) {
        const def = this.data.buildings.get(building.typeId);
        if (def.powerMW || def.railPower) {
          consumers.push(building);
          if (building.wantsPower) demand += this.factory.powerUsageMW(building);
        }
        if (def.generatorMW) {
          if (this.hasFuel(building, def)) {
            generators.push({ building, def });
            capacity += this.generatorCapacity(building, def);
          } else {
            building.generating = 0;
          }
        }
        if (def.kind === 'battery') {
          batteries.push({ building, def });
          const charge = building.charge ?? 0;
          stored += charge;
          storeCapacity += def.capacityMWh * 3600;
          batteryAvailable += Math.min(def.rateMW, charge / dt);
          batteryRoom += Math.min(def.rateMW, (def.capacityMWh * 3600 - charge) / dt);
        }
      }

      let powered = true;
      let generatorLoad = 0; // 発電機に求める出力（MW）
      let batteryFlow = 0; // 正 = 充電、負 = 放電（MW）
      if (demand <= capacity) {
        const charge = Math.min(capacity - demand, batteryRoom);
        generatorLoad = demand + charge;
        batteryFlow = charge;
      } else if (demand <= capacity + batteryAvailable) {
        generatorLoad = capacity;
        batteryFlow = -(demand - capacity);
      } else {
        powered = false; // 電力不足: ネットワーク全体が止まる
        // 動いていた電力網が落ちた: 「再開する」を押すまで止めたままにする（設備ごとに印を付け、網の組み替えやセーブの後も残す）
        if (consumers.some((building) => building.energized)) for (const building of network.buildings) building.tripped = true;
      }
      const tripped = consumers.length > 0 && network.buildings.some((building) => building.tripped);
      for (const building of network.buildings) building.tripped = tripped;
      if (tripped) powered = false;
      if (!powered) {
        generatorLoad = 0;
        batteryFlow = 0;
      }

      // 発電機は負荷の割合に応じて燃料を燃やす
      for (const { building, def } of generators) {
        const share = capacity > 0 ? generatorLoad / capacity : 0;
        const output = this.generatorCapacity(building, def) * share;
        if (!def.geothermal) this.burn(building, def, output * dt);
        building.generating = output;
      }
      // 蓄電所は残量に比例して充放電
      for (const { building, def } of batteries) {
        const charge = building.charge ?? 0;
        if (batteryFlow > 0 && batteryRoom > 0) {
          const room = Math.min(def.rateMW, (def.capacityMWh * 3600 - charge) / dt);
          building.charge = Math.min(def.capacityMWh * 3600, charge + (batteryFlow * room / batteryRoom) * dt);
        } else if (batteryFlow < 0 && batteryAvailable > 0) {
          const available = Math.min(def.rateMW, charge / dt);
          building.charge = Math.max(0, charge + (batteryFlow * available / batteryAvailable) * dt);
        }
        building.batteryFlow = batteryFlow;
      }
      for (const building of consumers) {
        building.powered = powered;
        building.powerState = powered ? 'on' : 'shortage';
        // 実際に電力が届いているか（発電機も蓄電所も空なら、使う設備が無くて powered でも届いていない）
        if (!powered) building.energized = false;
        else if (capacity + batteryAvailable > 0) building.energized = true;
      }
      network.stats = {
        capacity,
        demand,
        production: generatorLoad,
        batteryFlow,
        stored,
        storeCapacity,
        powered,
        tripped,
        available: capacity + batteryAvailable,
        consumers: consumers.length,
        generators: generators.length,
        batteries: batteries.length,
      };
      if (!powered) stoppedNetworks += 1;
      if (tripped) trippedCount += 1;
    }
    this.stoppedNetworks = stoppedNetworks;
    this.trippedCount = trippedCount;
    this.recordHistory();
  }

  /** 発電機の最大出力（間欠泉発電所は下の間欠泉の純度で変わる） */
  generatorCapacity(building, def) {
    if (!def.geothermal) return def.generatorMW;
    const node = building.nodeId ? this.factory.nodeOf(building.nodeId) : null;
    return def.generatorMW * (def.geothermal[node?.purity ?? building.purity ?? 'normal'] ?? 1);
  }

  /** 燃料が残っているか（燃焼中の燃料、または投入口の燃料） */
  hasFuel(building, def) {
    if (def.geothermal) return true; // 間欠泉発電所は燃料不要
    // 水も使う発電機（石炭発電機）: 水が無いと発電しない
    if (def.coolant && !((building.fluidIn?.item === def.coolant.item ? building.fluidIn.amount : 0) > 1e-6)) return false;
    if ((building.fuelEnergy ?? 0) > 0) return true;
    // 液体燃料の発電機（燃料発電機）: パイプで受け取った燃料タンクの中身
    if (def.fluidFuels) return (building.fluidIn?.amount ?? 0) > 1e-6 && this.fluidFuelEnergyOf(def, building.fluidIn.item) > 0;
    const fuel = building.fuel;
    return Boolean(fuel && fuel.amount > 0 && this.fuelEnergyOf(def, fuel.item) > 0);
  }

  fuelEnergyOf(def, item) {
    return (def.fuels ?? []).find((entry) => entry.item === item)?.energyMJ ?? 0;
  }

  /** 液体燃料 1m³ あたりのエネルギー（MJ） */
  fluidFuelEnergyOf(def, item) {
    return (def.fluidFuels ?? []).find((entry) => entry.item === item)?.energyMJ ?? 0;
  }

  /** energy MJ 分の燃料を燃やす */
  burn(building, def, energy) {
    let need = energy;
    if (def.coolant && building.fluidIn && def.generatorMW > 0) {
      // 水は出力に比例して使う（最大出力で毎分 perMinute m³）
      const water = (def.coolant.perMinute / 60) * (energy / def.generatorMW);
      building.fluidIn.amount = Math.max(0, building.fluidIn.amount - water);
      if (building.fluidIn.amount <= 1e-6) building.fluidIn = null;
    }
    if (def.fluidFuels) {
      // 液体燃料は少しずつ連続で燃やす（1m³ = energyMJ）
      const tank = building.fluidIn;
      const per = tank ? this.fluidFuelEnergyOf(def, tank.item) : 0;
      if (!tank || per <= 0) return;
      const used = Math.min(tank.amount, need / per);
      tank.amount -= used;
      building.burning = tank.item;
      if (tank.amount <= 1e-6) building.fluidIn = null;
      return;
    }
    while (need > 1e-9) {
      if ((building.fuelEnergy ?? 0) <= 0) {
        const fuel = building.fuel;
        if (!fuel || fuel.amount <= 0) break;
        building.fuelEnergy = this.fuelEnergyOf(def, fuel.item);
        fuel.amount -= 1;
        building.burning = fuel.item;
        if (fuel.amount <= 0) building.fuel = null;
      }
      const used = Math.min(need, building.fuelEnergy);
      building.fuelEnergy -= used;
      need -= used;
    }
  }

  /* ---------------- 再開（#672） ---------------- */
  /** 電力網の一覧（電力の画面） */
  list() {
    if (this.dirty) this.rebuild();
    return [...this.networks.values()];
  }

  /** 落ちたままの電力網の一覧 */
  trippedNetworks() {
    if (this.dirty) this.rebuild();
    return [...this.networks.values()].filter((network) => network.buildings.some((building) => building.tripped));
  }

  /** 設備・電柱・電線が属する電力網 */
  networkAt(building) {
    if (this.dirty) this.rebuild();
    const root = this.nodeRoot?.(building.ends?.[0] ?? building.id);
    return root ? this.networks.get(root) ?? null : null;
  }

  /** 落ちた電力網を再開する。今の発電と蓄電で足りなければ再開せず false */
  restart(network) {
    if (!network || network.stats.demand > network.stats.available) return false;
    for (const building of network.buildings) {
      building.tripped = false;
      building.energized = true; // 再開した直後にまた足りなくなっても「落ちた」として扱う
    }
    return true;
  }

  /* ---------------- UI用 ---------------- */
  /** 電柱・電線が属するネットワークの統計（設備がつながっていなければ null） */
  statsAtVertex(building) {
    if (this.dirty) this.rebuild();
    const id = building.ends?.[0] ?? building.id;
    const root = this.nodeRoot?.(id);
    return root ? this.networks.get(root)?.stats ?? null : null;
  }

  /** 電柱・設備につながっている電線の数 */
  wireCountAt(id) {
    let count = 0;
    for (const building of this.factory.buildings.values()) if (building.ends?.includes(id)) count += 1;
    return count;
  }

  networkStatsOf(building) {
    const id = this.networkOf.get(building.id);
    return id ? this.networks.get(id)?.stats ?? null : null;
  }
}

function emptyStats() {
  return { capacity: 0, demand: 0, production: 0, batteryFlow: 0, stored: 0, storeCapacity: 0, powered: true, tripped: false, available: 0, consumers: 0, generators: 0, batteries: 0 };
}

export { DIRS };
