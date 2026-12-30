/**
 * areas.js
 * 1.0.0 段階7c: エリア判定（仕様 9.6）。囲い・集まりを見つけて「エリア」として登録する。
 *
 * - 家 = 背の高い壁（と扉）で囲われた範囲に、扉が1つ以上ある。扉の両側から塗りつぶして、外へ漏れなければ家。
 *   （扉は開いていても壁として数える。2階建てなどの高さの違いは見ない）
 * - 町 = 拠点端末（base_terminal）を置いた所（2026-12-16 ユーザー決定。家の数での判定はやめた）。
 *   範囲は端末の中心から config.baseTerminal.townRadius マスの円（仮値 40）。旅客駅が範囲にあれば「駅のある町」。
 *   拠点AIの性格は、範囲の中の施設の種類の多さで自動で決まる（personalityOf。セリフ・名前は保留）。
 * - 牧場 = 柵・壁・設備などで囲われた範囲に家畜（友好Mob）がいる。家畜が歩いて行ける範囲を塗りつぶして、
 *   外へ漏れず、囲いの半分以上が柵・壁・設備なら牧場（木・岩・段差だけの自然のくぼみは牧場にしない、1.3.1）。
 * - 再計算は建物が変わったときだけ（家・町）。牧場は家畜が動くので数秒ごと。
 */
import { edgeKeyBetween, wallAxis } from './walls.js';

const HOUSE_MAX_CELLS = 400;
const HOUSE_MAX_SPAN = 32;
const PASTURE_MAX_CELLS = 1600;
// 家の数での町（使わなくなった legacyHouseTowns 用）
const TOWN_LINK = 40;
const TOWN_MARGIN = 12;
const STATION_IDS = new Set(['passenger_station', 'passenger_station_w']);
const NEIGHBORS = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const cellKey = (x, z) => `${x},${z}`;

export const AREA_NAMES = { house: '家', town: '町', town_station: '駅のある町', pasture: '牧場' };
/** 拠点AIの性格の型（名前・セリフは保留。2026-12-16） */
export const PERSONALITY_NAMES = { production: '生産型', logistics: '物流型', power: '電力型', farm: '農業型', living: '住まい型', undecided: 'まだ決まっていない（周りの施設が少ない）' };

export class AreaSystem {
  constructor(game) {
    this.game = game;
    this.houses = [];
    this.towns = [];
    this.pastures = [];
    /** マス → 家 / 牧場 */
    this.houseCells = new Map();
    this.pastureCells = new Map();
    this.dirty = true;
    this.pastureTimer = 0;
    this.lastArea = null;
    this.areaTimer = 0;
    this.shownArea = null;
    game.events?.on?.('building:placed', () => this.markDirty());
    game.events?.on?.('building:removed', () => this.markDirty());
  }

  get factory() {
    return this.game.factory;
  }

  markDirty() {
    this.dirty = true;
  }

  reset() {
    this.houses = [];
    this.towns = [];
    this.pastures = [];
    this.houseCells.clear();
    this.pastureCells.clear();
    this.dirty = true;
    this.pastureTimer = 0;
    this.shownArea = null;
  }

  /** 毎フレーム */
  update(dt) {
    if (this.game.benchmarkMode) return;
    // 建物の数が変わったら（読み込み直後など、イベントが来ない場合も）作り直す
    const count = this.factory.buildings.size;
    if (count !== this.lastCount) {
      this.lastCount = count;
      this.dirty = true;
    }
    if (this.dirty) {
      this.dirty = false;
      this.rebuildHouses();
      this.pastureTimer = 0;
    }
    this.pastureTimer -= dt;
    if (this.pastureTimer <= 0) {
      this.pastureTimer = 4;
      this.rebuildPastures();
    }
    this.watchPlayer(dt);
  }

  /** プレイヤーが入ったエリアを短く知らせる（1.5秒そこにいたら） */
  watchPlayer(dt) {
    const position = this.game.story?.playerPosition?.() ?? this.game.player.position;
    const area = this.areaAt(position.x, position.z);
    const kind = area ? (area.kind === 'town' && area.hasStation ? 'town_station' : area.kind) : null;
    if (kind !== this.lastArea) {
      this.lastArea = kind;
      this.areaTimer = 0;
      return;
    }
    this.areaTimer += dt;
    if (this.areaTimer < 1.5 || kind === this.shownArea) return;
    this.shownArea = kind;
    if (kind && kind !== 'house') this.game.hud?.toast?.(`${AREA_NAMES[kind]}に入りました`);
  }

  /** 縁 (a→b) を背の高い壁・扉がふさいでいるか */
  edgeBlocked(ax, az, bx, bz, y) {
    const key = edgeKeyBetween(ax, az, bx, bz);
    return key ? this.factory.walls.segmentBlocks(key, y + 0.3, y + 1.5, { low: false, closedDoors: true }) : false;
  }

  /** 壁の中を塗りつぶす。外へ漏れたら null */
  floodRoom(sx, sz, y) {
    const seen = new Set([cellKey(sx, sz)]);
    const queue = [[sx, sz]];
    let minX = sx;
    let maxX = sx;
    let minZ = sz;
    let maxZ = sz;
    while (queue.length) {
      const [x, z] = queue.pop();
      for (const [dx, dz] of NEIGHBORS) {
        const nx = x + dx;
        const nz = z + dz;
        const key = cellKey(nx, nz);
        if (seen.has(key) || this.edgeBlocked(x, z, nx, nz, y)) continue;
        if (!this.factory.grid.isInside(nx, nz)) return null;
        seen.add(key);
        if (seen.size > HOUSE_MAX_CELLS) return null;
        minX = Math.min(minX, nx);
        maxX = Math.max(maxX, nx);
        minZ = Math.min(minZ, nz);
        maxZ = Math.max(maxZ, nz);
        if (maxX - minX > HOUSE_MAX_SPAN || maxZ - minZ > HOUSE_MAX_SPAN) return null;
        queue.push([nx, nz]);
      }
    }
    return { cells: seen, minX, maxX, minZ, maxZ };
  }

  rebuildHouses() {
    const factory = this.factory;
    const data = this.game.data;
    this.houses = [];
    this.houseCells.clear();
    const stations = [];
    for (const building of factory.buildings.values()) {
      if (STATION_IDS.has(building.typeId)) stations.push(building);
      const def = data.buildings.get(building.typeId);
      if (!(def?.kind === 'wall' && def.gate)) continue;
      const y = building.y ?? 0;
      const sides = wallAxis(building) === 'h' ? [[building.x, building.z - 1], [building.x, building.z]] : [[building.x - 1, building.z], [building.x, building.z]];
      for (const [sx, sz] of sides) {
        if (this.houseCells.has(cellKey(sx, sz))) {
          this.houseCells.get(cellKey(sx, sz)).doors += 1;
          continue;
        }
        const room = this.floodRoom(sx, sz, y);
        if (!room) continue;
        const house = { kind: 'house', id: `h${this.houses.length + 1}`, doors: 1, size: room.cells.size, minX: room.minX, maxX: room.maxX, minZ: room.minZ, maxZ: room.maxZ, cx: (room.minX + room.maxX + 1) / 2, cz: (room.minZ + room.maxZ + 1) / 2 };
        this.houses.push(house);
        for (const key of room.cells) this.houseCells.set(key, house);
      }
    }
    this.rebuildTowns(stations);
  }

  /** 町 = 拠点端末の周りの円（2026-12-16） */
  rebuildTowns(stations) {
    const data = this.game.data;
    const radius = data.config.baseTerminal?.townRadius ?? 40;
    const centerOf = (building) => {
      const def = data.buildings.get(building.typeId);
      const rotated = (building.rotation ?? 0) % 2 ? { w: def?.size?.depth ?? 1, d: def?.size?.width ?? 1 } : { w: def?.size?.width ?? 1, d: def?.size?.depth ?? 1 };
      return { x: building.x + rotated.w / 2, z: building.z + rotated.d / 2 };
    };
    this.towns = [];
    for (const building of this.factory.buildings.values()) {
      if (data.buildings.get(building.typeId)?.kind !== 'base_terminal') continue;
      const c = centerOf(building);
      const town = { kind: 'town', id: building.id, terminalId: building.id, cx: c.x, cz: c.z, radius, minX: c.x - radius, maxX: c.x + radius, minZ: c.z - radius, maxZ: c.z + radius };
      town.hasStation = stations.some((station) => {
        const p = centerOf(station);
        return Math.hypot(p.x - c.x, p.z - c.z) <= radius;
      });
      town.houses = this.houses.filter((house) => Math.hypot(house.cx - c.x, house.cz - c.z) <= radius).length;
      town.personality = this.personalityOf(building, c, radius);
      building.personality = town.personality.id;
      this.towns.push(town);
    }
  }

  /**
   * 拠点AIの性格（2026-12-16 ユーザー決定「拠点ごとに性格が違い、近くの施設で判定する」）。
   * 範囲の中の施設を種類ごとに数え、いちばん多い種類で決める。名前・セリフは保留なので、いまは型の名前だけ
   */
  personalityOf(terminal, center, radius) {
    const data = this.game.data;
    const counts = { production: 0, logistics: 0, power: 0, farm: 0, living: 0 };
    const group = {
      processor: 'production', miner: 'production', fluid_extractor: 'production', pump: 'production', workshop: 'production',
      belt: 'logistics', splitter: 'logistics', merger: 'logistics', rail: 'logistics', station: 'logistics', storage: 'logistics', truck_terminal: 'logistics', truck_route: 'logistics', cloud_io: 'logistics', container: 'logistics',
      generator: 'power', battery: 'power', pole: 'power',
      water_trough: 'farm', water_inlet: 'farm', fence: 'farm', dispenser: 'farm', collector: 'farm',
    };
    for (const building of this.factory.buildings.values()) {
      if (building === terminal) continue;
      const kind = data.buildings.get(building.typeId)?.kind;
      const type = building.typeId.startsWith('farmland') ? 'farm' : group[kind];
      if (!type || Math.hypot(building.x + 0.5 - center.x, building.z + 0.5 - center.z) > radius) continue;
      counts[type] += 1;
    }
    counts.living += this.houses.filter((house) => Math.hypot(house.cx - center.x, house.cz - center.z) <= radius).length * 6;
    const total = Object.values(counts).reduce((a, b) => a + b, 0);
    const [best] = Object.entries(counts).sort((a, b) => b[1] - a[1]);
    const id = total < 5 ? 'undecided' : best[0];
    return { id, name: PERSONALITY_NAMES[id], counts };
  }

  /** 使わなくなった家の数での町の判定（2026-12-16 まで）。参考に残す */
  legacyHouseTowns(stations) {
    const data = this.game.data;
    // 町: 近い家どうしをつないだかたまりのうち、2軒以上のもの
    const group = this.houses.map((_, i) => i);
    const find = (i) => (group[i] === i ? i : (group[i] = find(group[i])));
    for (let i = 0; i < this.houses.length; i += 1) {
      for (let j = i + 1; j < this.houses.length; j += 1) {
        const a = this.houses[i];
        const b = this.houses[j];
        if (Math.hypot(a.cx - b.cx, a.cz - b.cz) <= TOWN_LINK) group[find(i)] = find(j);
      }
    }
    const clusters = new Map();
    this.houses.forEach((house, i) => {
      const root = find(i);
      if (!clusters.has(root)) clusters.set(root, []);
      clusters.get(root).push(house);
    });
    this.towns = [];
    for (const list of clusters.values()) {
      if (list.length < 2) continue;
      const town = {
        kind: 'town',
        id: `t${this.towns.length + 1}`,
        houses: list.length,
        minX: Math.min(...list.map((h) => h.minX)) - TOWN_MARGIN,
        maxX: Math.max(...list.map((h) => h.maxX)) + 1 + TOWN_MARGIN,
        minZ: Math.min(...list.map((h) => h.minZ)) - TOWN_MARGIN,
        maxZ: Math.max(...list.map((h) => h.maxZ)) + 1 + TOWN_MARGIN,
      };
      town.hasStation = stations.some((s) => {
        const def = data.buildings.get(s.typeId);
        const cx = s.x + (def?.size?.width ?? 1) / 2;
        const cz = s.z + (def?.size?.depth ?? 1) / 2;
        return cx >= town.minX && cx <= town.maxX && cz >= town.minZ && cz <= town.maxZ;
      });
      this.towns.push(town);
    }
  }

  /** マスが柵・設備でふさがっているか（床の高さ y から体の高さまで）。プレイヤーが置いた囲い */
  pastureCellBuilt(x, z, y) {
    const factory = this.factory;
    if (factory.solidInSpan(x, z, y + 0.5, y + 1.0)) return true;
    // 柵の扉は開いていても囲いとして数える（家の扉と同じ）
    const id = factory.space.get(x, Math.floor(y), z);
    const building = id ? factory.buildings.get(id) : null;
    return !!building && this.game.data.buildings.get(building.typeId)?.kind === 'fence';
  }

  /**
   * 牧場を探す（1.3.1 で作り直し）。家畜のいるマスから、家畜が歩いて行ける範囲をマスごとの床の高さで塗りつぶす。
   * 外へ漏れず、しかも囲いの半分以上が柵・壁・設備（プレイヤーが置いた物）なら牧場。
   * 木・岩・段差だけで閉じた自然のくぼみや、Hub の屋上は牧場にしない（初期Hubで「牧場に入りました」と出ていた不具合）。
   * 柵のすき間に木が1本あるような囲いは牧場のまま。
   */
  rebuildPastures() {
    const animals = this.game.farm?.animals;
    const factory = this.factory;
    this.pastures = [];
    this.pastureCells.clear();
    if (!animals?.list?.size) return;
    const open = new Set();
    for (const animal of animals.list.values()) {
      const sx = Math.floor(animal.x);
      const sz = Math.floor(animal.z);
      const startKey = cellKey(sx, sz);
      if (open.has(startKey)) continue;
      const known = this.pastureCells.get(startKey);
      if (known) {
        known.animals += 1;
        continue;
      }
      const startY = factory.floorBelow(animal.x, animal.z, (animal.y ?? 0) + 0.6);
      const seen = new Set([startKey]);
      const queue = [[sx, sz, startY]];
      let escaped = false;
      let built = 0;
      let natural = 0;
      while (queue.length && !escaped) {
        const [x, z, y] = queue.pop();
        for (const [dx, dz] of NEIGHBORS) {
          const nx = x + dx;
          const nz = z + dz;
          const key = cellKey(nx, nz);
          if (open.has(key)) {
            escaped = true;
            break;
          }
          if (seen.has(key)) continue;
          if (animals.cellBlocked(x, z, nx, nz, y, false)) {
            // ワールドの端は囲いではない（外とつながっている扱い）
            if (!factory.grid.isInside(nx, nz)) {
              escaped = true;
              break;
            }
            const ny = factory.floorBelow(nx + 0.5, nz + 0.5, y + 0.6);
            if (factory.walls.blocksFlow(x, z, nx, nz, y) || this.pastureCellBuilt(nx, nz, ny)) built += 1;
            else natural += 1;
            continue;
          }
          seen.add(key);
          if (seen.size > PASTURE_MAX_CELLS) {
            escaped = true;
            break;
          }
          // 床の高さはマスごとに見る（ゆるい坂を登り降りしても続けて塗る）
          queue.push([nx, nz, factory.floorBelow(nx + 0.5, nz + 0.5, y + 0.6)]);
        }
      }
      if (escaped || built < natural || built === 0) {
        for (const key of seen) open.add(key);
        continue;
      }
      const pasture = { kind: 'pasture', id: `p${this.pastures.length + 1}`, animals: 1, size: seen.size };
      this.pastures.push(pasture);
      for (const key of seen) this.pastureCells.set(key, pasture);
    }
  }

  townAt(x, z) {
    let found = null;
    let nearest = Infinity;
    for (const town of this.towns) {
      const d = town.radius ? Math.hypot(x - town.cx, z - town.cz) : (x >= town.minX && x <= town.maxX && z >= town.minZ && z <= town.maxZ ? 0 : Infinity);
      if (d <= (town.radius ?? 0) && d < nearest) {
        nearest = d;
        found = town;
      }
    }
    return found;
  }

  /** その場所のエリア（家 > 牧場 > 町の順に細かい方） */
  areaAt(x, z) {
    const key = cellKey(Math.floor(x), Math.floor(z));
    return this.houseCells.get(key) ?? this.pastureCells.get(key) ?? this.townAt(x, z);
  }
}
