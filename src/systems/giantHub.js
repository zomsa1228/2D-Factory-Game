/**
 * giantHub.js
 * 巨大Hub（仕様 #760、2.55.0）: 28×22マスの1つの設備。プレビューも設置も撤去も1つとして扱う。
 *
 * - 本体（設備 hub_giant）の体は左下のロケット発射台の 3×3 だけで、ほかの施設（壁・作業台・的など）は「部品」として本体が建てる。
 *   部品は普通の設備と同じ物で、hubId（本体のID）と hubKey（HUB_PARTS の key）を持つ。1つだけ壊すことはできず、壊すと Hub 全体が壊れる。
 * - 最初の施設だけで始まり、課題を終えるごとに増える（HUB_PARTS の after。ガンスミス台だけは産業時代の 2-7、ほかはチュートリアルの間）。まだ建っていない施設の場所は空けておく。
 * - 空いた床には、チェスト・作業台・内装・電柱など（FLOOR_KINDS と FLOOR_IDS）だけを置ける。チャレンジエリアの中は何でも置ける。
 *   前のセーブで床にあったほかの設備は、読み込むときに片付ける（clearFloor）。
 * - Hub を撤去すると、床に置いた設備の素材と中身は出口の前のチェストに入り、
 *   位置・向き・設定は記録される。建て直すと、素材を持っている分だけ元の位置に建つ（残りは Hub の画面から）。
 * - 敷地の中には、敵も動物も入らず、湧かず、生まれない。建てたとき中にいたものは、出入口のすぐ外へ移す（bansMob・spotOutside。仕様 #760）。
 * - 向きは固定（出入口は北と南）。平らで空いた所にだけ建つ。
 *
 * 敷地の座標: 左下（南西）の角のマスが (0, 0)。x は東、z は北。
 */
import { CellType } from '../world/buildGrid.js';
import { buildingCells } from './shapes.js';
import { wallBox, wallSegments } from './walls.js';

export const GIANT_HUB_ID = 'hub_giant';
export const GIANT_HUB_SIZE = { width: 28, depth: 22 };
/** 撤去のときにできるチェスト */
export const SALVAGE_CHEST_ID = 'hub_chest';
/** 射撃場の範囲（この中では弾が減らない） */
export const RANGE_RECT = { x: 10, z: 0, width: 18, depth: 13 };
/** 出入口（北と南の外壁の、この x の範囲を空ける） */
export const HUB_ENTRANCE = { from: 4, to: 9 };
/** 中にいた敵や動物を移す先を、出入口から何マス先まで探すか */
const OUTSIDE_REACH = 16;
/** 設備とみなして調べる高さ（段） */
const CLEAR_HEIGHT = 4;

/**
 * 施設の一覧。after = 建つ条件の課題（null なら最初から）、facility = 増えたときに知らせる名前。
 * 向き 0=南 1=西 2=北 3=東（設備の正面）。壁は 0=横の線 1=縦の線
 */
const FACILITIES = [
  { key: 'craft', type: 'craft_table', x: 0, z: 9, rotation: 3, after: null },
  { key: 'storage', type: 'hub_storage', x: 0, z: 5, rotation: 0, after: null },
  { key: 'delivery', type: 'hub_delivery', x: 1, z: 3, rotation: 3, after: null },
  { key: 'notice', type: 'hub_notice', x: 4, z: 10, rotation: 0, after: null },
  { key: 'burner', type: 'biomass_burner', x: 0, z: 20, rotation: 0, after: 'phase0_1', facility: '発電機' },
  { key: 'bed', type: 'bed', x: 2, z: 17, rotation: 1, after: 'phase0_3', facility: 'HQ' },
  { key: 'terminal', type: 'hub_terminal', x: 5, z: 14, rotation: 2, after: 'phase0_3', facility: 'HQ' },
  { key: 'equipment', type: 'equipment_workshop', x: 10, z: 15, rotation: 2, after: 'phase0_4', facility: '装備製作台' },
  { key: 'dummy', type: 'target_dummy', x: 11, z: 19, rotation: 0, after: 'phase0_5', facility: '練習用の標的' },
  { key: 'gunsmith', type: 'gun_workbench', x: 10, z: 13, rotation: 0, after: 'f2_gunsmith', facility: 'ガンスミス台' },
  { key: 'shop', type: 'hub_market', x: 7, z: 4, rotation: 0, after: 'phase0_6', facility: 'ショップ' },
  { key: 'ammo', type: 'hub_ammo', x: 11, z: 0, rotation: 2, after: 'phase0_6', facility: '射撃場' },
  { key: 'challenge', type: 'hub_challenge', x: 19, z: 13, rotation: 0, after: 'phase0_6', facility: 'チャレンジエリア' },
  ...[[22, 9], [22, 7], [22, 5], [22, 3], [26, 8], [26, 6], [26, 4]].map(([x, z], index) => ({ key: `target_${index + 1}`, type: 'target_dummy', x, z, rotation: 1, after: 'phase0_6', facility: '射撃場' })),
];

/** 1本の線に壁を並べる（2マスずつ、余りは1マス）。skip の区間は空ける */
function wallLine(prefix, axis, fixed, from, to, { low = false, skip = () => false, after = null, facility = null } = {}) {
  const list = [];
  let i = from;
  while (i < to) {
    if (skip(i)) {
      i += 1;
      continue;
    }
    const two = i + 1 < to && !skip(i + 1);
    const type = `${low ? 'wall_low' : 'wall'}${two ? '' : '_half'}`;
    list.push({ key: `${prefix}_${i}`, type, x: axis === 'h' ? i : fixed, z: axis === 'h' ? fixed : i, rotation: axis === 'h' ? 0 : 1, after, facility });
    i += two ? 2 : 1;
  }
  return list;
}

const { width: W, depth: D } = GIANT_HUB_SIZE;
const entrance = (x) => x >= HUB_ENTRANCE.from && x <= HUB_ENTRANCE.to;
const HQ = { after: 'phase0_3', facility: 'HQ' };
const RANGE = { after: 'phase0_6', facility: '射撃場' };

/** 建物の部品すべて。y は Hub の床からの高さ */
export const HUB_PARTS = [
  ...FACILITIES,
  ...wallLine('south', 'h', 0, 0, W, { skip: entrance }),
  ...wallLine('north', 'h', D, 0, W, { skip: entrance }),
  ...wallLine('west', 'v', 0, 0, D),
  ...wallLine('east', 'v', W, 0, D),
  // HQ（6×4）。入口は南の辺の左端の1マス
  ...wallLine('hq_south', 'h', 14, 2, 8, { ...HQ, skip: (x) => x === 2 }),
  ...wallLine('hq_north', 'h', 18, 2, 8, HQ),
  ...wallLine('hq_west', 'v', 2, 14, 18, HQ),
  ...wallLine('hq_east', 'v', 8, 14, 18, HQ),
  ...[2, 4, 6].flatMap((x) => [14, 16].map((z) => ({ key: `hq_roof_${x}_${z}`, type: 'roof', x, z, y: 2, rotation: 0, ...HQ }))),
  // 射撃場の仕切りと、撃つ人が立つ所の低い壁
  ...wallLine('range_west', 'v', 10, 0, 12, RANGE),
  ...wallLine('range_north', 'h', 13, 13, W, RANGE),
  ...wallLine('range_low', 'v', 13, 0, 13, { ...RANGE, low: true }),
];

/** 記録しておく設備の設定（中身は入れない。素材と中身はチェストへ） */
const KEPT_SETTINGS = ['shape', 'priorities', 'filters', 'filter', 'passThrough', 'paint', 'stationName', 'cloudItem', 'open', 'mode', 'pulseSeconds', 'delay', 'platformMode', 'stationMode', 'fuelFluid', 'gateRole', 'course', 'order'];
/** Hub を撤去してもそのまま残す物 */
const LEFT_KINDS = new Set(['hub', 'space_elevator', 'escape_pod']);

/** 空いた床に置ける設備の種類（仕様 #831）。ここに無い設備は、新しく足した物も置けない */
const FLOOR_KINDS = new Set(['craft_table', 'workshop', 'gunsmith', 'bed', 'target', 'cloud_terminal', 'wall', 'fence', 'roof', 'foundation', 'paint', 'pole', 'wire']);
/** 種類では分けられない物。落とし物ボックスはゲームが置く */
const FLOOR_IDS = new Set(['storage_small', SALVAGE_CHEST_ID, 'death_crate']);
const FLOOR_TEXT = 'Hubの床には置けません。置けるのは、チェスト・作業台・ベッド・内装・電柱などです';

/** マスの縁に立つ設備（壁）か */
const isEdge = (def) => def.placement === 'edge';
/** Hub の空いた床に置ける設備か（畑土台は置けない） */
const fitsFloor = (def) => FLOOR_IDS.has(def.id) || (FLOOR_KINDS.has(def.kind) && def.surface !== 'farm');

export class GiantHub {
  constructor(factory) {
    this.factory = factory;
    this.data = factory.data;
    /** 課題を終えたか調べる関数（hub.js が入れる） */
    this.isDone = () => false;
    /** 敷地の木と岩をどける関数 (x, z, 幅, 奥行き)（main.js が入れる） */
    this.clearObstacles = null;
    /** 前の Hub の空いた床に置いていた設備の記録（セーブに入る） */
    this.record = [];
    /** 巨大Hubを建てたことのある敷地。"x,z" → 左下のマス（セーブに入る）。撤去しても草木を生やさない */
    this.sites = new Map();
    /** 今建っている本体。毎Tick・毎マス見るので覚えておく */
    this.core = null;
    this.parts = new Map();
    this.syncedKey = null;
    this.buildReserved();
    factory.events.on('building:placed', (building) => {
      if (building.typeId === GIANT_HUB_ID) {
        this.core = building;
        this.addSite(building);
      }
      else if (building.hubKey) this.parts.set(building.hubKey, building);
    });
    factory.events.on('building:removed', ({ building, replaced }) => {
      if (building.id === this.core?.id) {
        this.core = null;
        this.syncedKey = null;
      } else if (building.hubKey && !(replaced && this.factory.buildings.has(building.id))) this.parts.delete(building.hubKey);
    });
  }

  defOf(building) {
    return this.data.buildings.get(building.typeId);
  }

  /** 部品が占めるマス・壁の区間・屋根のマス（敷地の座標） */
  buildReserved() {
    /** "x,z" → 部品（床をふさぐ物） */
    this.reservedCells = new Map();
    /** "h:x:z" → 部品（壁） */
    this.reservedEdges = new Map();
    /** "x,z" → 部品（屋根） */
    this.reservedRoofs = new Map();
    for (const part of HUB_PARTS) {
      const def = this.data.buildings.get(part.type);
      if (!def) continue;
      const at = { x: part.x, z: part.z, y: 0, rotation: part.rotation };
      if (isEdge(def)) for (const segment of wallSegments(def, at)) this.reservedEdges.set(`${segment.axis}:${segment.x}:${segment.z}`, part);
      else if (def.kind === 'roof') for (let dx = 0; dx < 2; dx += 1) for (let dz = 0; dz < 2; dz += 1) this.reservedRoofs.set(`${part.x + dx},${part.z + dz}`, part);
      else {
        for (const cell of buildingCells(def, at)) this.reservedCells.set(`${cell.x},${cell.z}`, part);
        // チャレンジのエリアは、建つまでは空けておく（建った後はベルトなどを置く場所）
        if (def.area) for (let dx = 0; dx < def.size.width; dx += 1) for (let dz = 0; dz < def.size.depth; dz += 1) this.reservedCells.set(`${part.x + dx},${part.z + dz}`, { ...part, areaOnly: true });
      }
    }
    // チャレンジの取り出し箱のマス
    const challenge = HUB_PARTS.find((part) => part.key === 'challenge');
    const box = this.data.buildings.get(challenge.type)?.boxCell;
    if (box) this.reservedCells.set(`${challenge.x + box.x},${challenge.z + box.z}`, challenge);
  }

  /* ---------------- 場所を調べる ---------------- */

  /** 敷地の中のマスか */
  contains(x, z, core = this.core) {
    return Boolean(core) && x >= core.x && z >= core.z && x < core.x + W && z < core.z + D;
  }

  /** 敵や動物が入れない所か（敷地の中。Hub の下の洞窟は別） */
  bansMob(x, z, y) {
    return this.contains(x, z) && y > (this.core.y ?? 0) - 1;
  }

  /** 中にいた敵や動物を移す先: 出入口のすぐ外で、mob にいちばん近い空いたマス。無ければ null。taken(x, z) = ほかの敵や動物がいるか */
  spotOutside(mob, taken) {
    const { core, factory } = this;
    for (let away = 1; away <= OUTSIDE_REACH; away += 1) {
      const spots = [];
      for (let x = core.x + HUB_ENTRANCE.from; x <= core.x + HUB_ENTRANCE.to; x += 1) for (const z of [core.z - away, core.z + D - 1 + away]) spots.push({ x: x + 0.5, z: z + 0.5 });
      const distance = (spot) => Math.hypot(spot.x - mob.x, spot.z - mob.z);
      spots.sort((a, b) => distance(a) - distance(b));
      for (const { x, z } of spots) {
        const cx = Math.floor(x);
        const cz = Math.floor(z);
        if (!factory.grid.isInside(cx, cz) || factory.isWaterCell(cx, cz) || taken(cx, cz)) continue;
        const y = factory.floorBelow(x, z, factory.groundTop(cx, cz) + 0.5);
        if (!factory.walkBlocked(cx, cz, y, 0.4, 1.6)) return { x, y, z };
      }
    }
    return null;
  }

  addSite({ x, z }) {
    this.sites.set(`${x},${z}`, { x, z });
  }

  /** 巨大Hubを建てたことのある敷地のマスか（撤去した後も true） */
  wasSite(x, z) {
    for (const site of this.sites.values()) if (this.contains(x, z, site)) return true;
    return false;
  }

  /** 点が射撃場の中か（射撃場が建っているときだけ） */
  inRange(px, pz) {
    if (!this.core || !this.parts.has('ammo')) return false;
    const x = px - this.core.x - RANGE_RECT.x;
    const z = pz - this.core.z - RANGE_RECT.z;
    return x >= 0 && z >= 0 && x < RANGE_RECT.width && z < RANGE_RECT.depth;
  }

  /** 敷地の床の高さ: いちばん多い高さ（そこから外れたマスは「段差」として赤く出す） */
  levelFor(x, z) {
    const counts = new Map();
    for (let dx = 0; dx < W; dx += 1) {
      for (let dz = 0; dz < D; dz += 1) {
        if (!this.factory.grid.isInside(x + dx, z + dz)) continue;
        const level = this.factory.groundLevel(x + dx, z + dz);
        counts.set(level, (counts.get(level) ?? 0) + 1);
      }
    }
    return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0;
  }

  /**
   * 巨大Hubを (x, z) に建てられるか。
   * @param {{ ignore?: Set<string>, area?: { x:number, z:number, radius:number } | null }} [options] ignore = 無い物とみなす設備のID（今の Hub から建て替えるとき）
   * @returns {{ ok: boolean, reason?: string, y: number, bad: Array<{ x:number, z:number }>, blockers: string[], rotation: 0 }}
   */
  checkSite(x, z, { ignore = null, area = null } = {}) {
    const { factory } = this;
    const { grid, space } = factory;
    const y = this.levelFor(x, z);
    const bad = new Map();
    const reasons = new Set();
    const blockers = new Set();
    const mark = (cx, cz, reason) => {
      bad.set(`${cx},${cz}`, { x: cx, z: cz });
      reasons.add(reason);
    };
    const taken = (id) => Boolean(id) && factory.buildings.has(id) && !ignore?.has(id);
    const blockedBy = (cx, cz, id) => {
      blockers.add(id);
      mark(cx, cz, 'building');
    };
    for (let cx = x; cx < x + W; cx += 1) {
      for (let cz = z; cz < z + D; cz += 1) {
        if (!grid.isInside(cx, cz)) {
          mark(cx, cz, 'outside');
          continue;
        }
        if (area && Math.hypot(cx + 0.5 - area.x, cz + 0.5 - area.z) > area.radius) mark(cx, cz, 'far');
        const info = grid.get(cx, cz);
        if (info?.type === CellType.NODE || factory.buildings.get(info?.refId)?.nodeId) mark(cx, cz, 'node');
        if (info?.refId === 'border') mark(cx, cz, 'outside');
        else if (info?.refId === 'lake' && factory.isWaterCell(cx, cz)) mark(cx, cz, 'water');
        if (factory.slopeDirAt(cx, cz) >= 0 || factory.groundLevel(cx, cz) !== y) mark(cx, cz, 'step');
        if (info && info.type !== CellType.OBSTACLE && taken(info.refId)) blockedBy(cx, cz, info.refId);
        for (let level = y; level < y + CLEAR_HEIGHT; level += 1) {
          const id = space.get(cx, level, cz);
          if (taken(id)) blockedBy(cx, cz, id);
        }
        for (const roof of factory.roofs.at(cx, cz)) if (taken(roof.id) && roof.y < y + CLEAR_HEIGHT) blockedBy(cx, cz, roof.id);
        const areaId = factory.challengeAreas.get(`${cx},${cz}`);
        if (taken(areaId)) blockedBy(cx, cz, areaId);
        for (const key of [`h:${cx}:${cz}`, `h:${cx}:${cz + 1}`, `v:${cx}:${cz}`, `v:${cx + 1}:${cz}`]) {
          for (const wall of factory.walls.edges.get(key) ?? []) if (taken(wall.id) && wall.y1 > y && wall.y0 < y + CLEAR_HEIGHT) blockedBy(cx, cz, wall.id);
        }
        for (const [vx, vz] of [[cx, cz], [cx + 1, cz], [cx, cz + 1], [cx + 1, cz + 1]]) {
          const id = factory.poleAt.get(`${vx},${vz}`);
          if (taken(id)) blockedBy(cx, cz, id);
        }
      }
    }
    const texts = {
      outside: 'ワールドの外にはみ出しています',
      far: '最初のHubは、脱出ポッドの近くに建ててください',
      node: '鉱床と重なっています。場所をずらしてください',
      water: '水の上には建てられません',
      step: '段差があります。平らな所に建ててください（土台で平らにできます）',
      building: '赤い所の設備をどかしてください',
    };
    const reason = Object.keys(texts).find((key) => reasons.has(key));
    return { ok: !bad.size, reason: reason ? texts[reason] : undefined, y, bad: [...bad.values()], blockers: [...blockers], reasons: [...reasons], rotation: 0 };
  }

  /** factory.checkPlacement から: 本体を建てられるか */
  checkPlacement(def, x, z, { ignoreCost = false, restoring = false, ignore = null } = {}) {
    if (restoring) return { ok: true, cells: [], nodeId: null, rotation: 0 };
    const site = this.checkSite(x, z, { ignore, area: this.factory.hubArea?.() ?? null });
    if (site.ok && !ignoreCost && !this.factory.creative && !this.factory.materials.hasAll(def.cost ?? [])) {
      return { ...site, ok: false, reason: `素材が足りません（${(def.cost ?? []).map((entry) => `${this.data.itemName(entry.item)}×${entry.amount}`).join('、')}）` };
    }
    return { ...site, cells: [], nodeId: null };
  }

  /**
   * ほかの設備を置くとき、Hub の施設のための場所（まだ建っていない所も）とぶつかる理由。ぶつからなければ null
   */
  reservedProblem(def, at) {
    const { core } = this;
    if (!core) return null;
    const y = at.y ?? 0;
    if (y < core.y || y >= core.y + CLEAR_HEIGHT + 1) return null;
    const local = (x, z) => `${x - core.x},${z - core.z}`;
    const text = 'Hubの施設が建つ場所です';
    if (isEdge(def)) {
      if (y >= core.y + 2) return null;
      return wallSegments(def, at).some((segment) => this.reservedEdges.has(`${segment.axis}:${segment.x - core.x}:${segment.z - core.z}`)
        // 施設の中を壁が横切る
        || this.sameFacility(core, segment)) ? text : null;
    }
    if (def.kind === 'roof') {
      const tile = def.tile ?? 1;
      for (let dx = 0; dx < tile; dx += 1) for (let dz = 0; dz < tile; dz += 1) if (this.reservedRoofs.has(local(at.x + dx, at.z + dz))) return text;
      return null;
    }
    if (def.kind === 'pole') {
      const around = [[-1, -1], [0, -1], [-1, 0], [0, 0]].map(([dx, dz]) => this.reservedCells.get(local(at.x + dx, at.z + dz)));
      return around[0] && !this.isOpenArea(around[0]) && around.every((part) => part?.key === around[0].key) ? text : null;
    }
    if (def.kind === 'wire') return null;
    // ブロック類の y は上面の高さ。Hub の床そのものを作る土台は checkSite で調べ済み
    const tile = def.tile ?? 1;
    const cells = def.kind === 'foundation'
      ? Array.from({ length: tile * tile }, (_, i) => ({ x: at.x + (i % tile), y: this.factory.foundationCellY(def, y), z: at.z + Math.floor(i / tile) }))
      : buildingCells(def, at);
    const footprint = def.area ? [...this.factory.areaCells(def, at)] : cells;
    for (const cell of footprint) {
      const part = this.reservedCells.get(local(cell.x, cell.z));
      if (part && !this.isOpenArea(part)) return text;
      if (def.area && part) return text;
    }
    // これから建つ壁をまたがない
    const own = new Set(cells.map((cell) => `${cell.x},${cell.z}`));
    for (const cell of cells) {
      if (cell.y >= core.y + 2) continue;
      if (own.has(`${cell.x + 1},${cell.z}`) && this.reservedEdges.has(`v:${cell.x + 1 - core.x}:${cell.z - core.z}`)) return 'Hubの壁をまたいで置けません';
      if (own.has(`${cell.x},${cell.z + 1}`) && this.reservedEdges.has(`h:${cell.x - core.x}:${cell.z + 1 - core.z}`)) return 'Hubの壁をまたいで置けません';
    }
    return null;
  }

  /** 設備が占める、敷地の中のマス（チャレンジエリアの中と、Hub の上の高い所は除く） */
  floorCells(def, at, core = this.core) {
    const tile = def.kind === 'foundation' ? def.tile ?? def.size.width : 0;
    const cells = tile
      ? Array.from({ length: tile * tile }, (_, i) => ({ x: at.x + (i % tile), y: at.y ?? 0, z: at.z + Math.floor(i / tile) }))
      : [...(def.area ? this.factory.areaCells(def, at).map((cell) => ({ ...cell, y: at.y ?? 0 })) : []), ...buildingCells(def, at)];
    return cells.filter((cell) => cell.y <= (core.y ?? 0) + CLEAR_HEIGHT && this.contains(cell.x, cell.z, core) && !this.reservedCells.get(`${cell.x - core.x},${cell.z - core.z}`)?.areaOnly);
  }

  /** Hub の床に置けない設備なら、その理由。置けるなら null */
  floorProblem(def, at) {
    if (!this.core || this.factory.cave || fitsFloor(def) || def.kind === 'hub') return null;
    return this.floorCells(def, at).length ? FLOOR_TEXT : null;
  }

  /**
   * 前のセーブで床に置いてあった、今は置けない設備を片付ける。素材と中身は出入口の前のチェストへ。
   * @returns {{ count: number, chest: object | null, fluids: Array<{ item: string, amount: number }> }}
   */
  clearFloor() {
    const { core, factory } = this;
    const result = { count: 0, chest: null, fluids: [] };
    if (!core) return result;
    const items = {};
    const isFloor = (building) => this.defOf(building).kind === 'foundation';
    const list = [...factory.buildings.values()].filter((building) => {
      const def = this.defOf(building);
      return def && !building.hubId && !building.inCave && !['challenge_box', 'challenge_emitter', 'challenge_intake'].includes(building.typeId) && this.floorProblem(def, building);
    });
    list.sort((a, b) => Number(isFloor(a)) - Number(isFloor(b)) || (b.y ?? 0) - (a.y ?? 0));
    for (const building of list) {
      // 端末と一緒に消える取り出し箱の中身も、チェストへ
      const box = this.defOf(building).area ? factory.challenge?.boxOf(building) : null;
      if (box) {
        for (const [item, amount] of Object.entries(box.storage ?? {})) items[item] = (items[item] ?? 0) + amount;
        box.storage = {};
      }
      if (!factory.remove(building.id, { force: true, replaced: true, into: items })) continue;
      result.count += 1;
      if (building.fluidStore?.item && building.fluidStore.amount > 0) result.fluids.push(building.fluidStore);
    }
    if (Object.values(items).some((amount) => amount > 0)) result.chest = this.placeChest({ x: core.x, y: core.y ?? 0, z: core.z }, items);
    return result;
  }

  /** 記録から、もう床に置けない設備と、それにつながる電線を外す（素材は撤去したときにチェストへ入っている） */
  allowedRecord(record) {
    const origin = { x: 0, y: 0, z: 0 };
    const kept = record.map((entry) => {
      const def = this.data.buildings.get(entry.typeId);
      return Boolean(entry.ends || (def && (fitsFloor(def) || !this.floorCells(def, { ...entry, shape: entry.settings?.shape ?? null }, origin).length)));
    });
    const renumber = new Map();
    kept.forEach((ok, index) => {
      if (ok && !record[index].ends) renumber.set(index, renumber.size);
    });
    const machines = record.filter((entry, index) => !entry.ends && kept[index]);
    const wires = record.filter((entry) => entry.ends?.every((end) => end.entry === undefined || renumber.has(end.entry)))
      .map((entry) => ({ ...entry, ends: entry.ends.map((end) => (end.entry === undefined ? end : { entry: renumber.get(end.entry) })) }));
    return [...machines, ...wires];
  }

  /** チャレンジのエリアで、もう建っている（ベルトなどを置いてよい）所か */
  isOpenArea(part) {
    return Boolean(part.areaOnly) && this.parts.has(part.key);
  }

  sameFacility(core, segment) {
    const at = (x, z) => this.reservedCells.get(`${x - core.x},${z - core.z}`);
    const a = segment.axis === 'h' ? at(segment.x, segment.z - 1) : at(segment.x - 1, segment.z);
    const b = at(segment.x, segment.z);
    return Boolean(a && b && a.key === b.key && !this.isOpenArea(a));
  }

  /** この土台が Hub の床を支えているか（支えていれば撤去できない） */
  supports(building, cells) {
    return Boolean(this.core) && (building.y ?? 0) === (this.core.y ?? 0) && cells.some((cell) => this.contains(cell.x, cell.z));
  }

  /* ---------------- 施設を建てる ---------------- */

  /** 今建っている部品（HUB_PARTS の形） */
  standingParts() {
    return HUB_PARTS.filter((part) => this.parts.has(part.key));
  }

  /** 今建っているはずの部品 */
  duePartList() {
    return HUB_PARTS.filter((part) => !part.after || this.isDone(part.after));
  }

  /**
   * 課題の進みに合わせて部品をそろえる。
   * @returns {string[]} 新しく建った施設の名前（最初から建つ物は除く）
   */
  sync() {
    const { core } = this;
    if (!core) return [];
    const due = this.duePartList();
    const key = `${core.id}:${due.length}`;
    if (this.syncedKey === key && this.parts.size >= due.length) return [];
    const grown = this.syncedKey !== null;
    const names = new Set();
    let missing = 0;
    for (const part of due) {
      if (this.parts.has(part.key)) continue;
      const result = this.factory.place(part.type, core.x + part.x, core.z + part.z, part.rotation, null, { free: true, y: (core.y ?? 0) + (part.y ?? 0), hubId: core.id, hubKey: part.key });
      if (!result.ok) missing += 1;
      else if (part.facility) names.add(part.facility);
    }
    this.syncedKey = missing ? `${key}:${missing}` : key;
    return grown ? [...names] : [];
  }

  /** 本体を置いた直後: 今の進みの施設を全部建て、前の Hub の記録を戻す */
  raise() {
    this.sync();
    this.lastRestore = this.restoreRecord();
  }

  /** 部品のマスが、ほかの物でふさがっていないか（落とし物の箱など。空くまで待つ） */
  partBlocked(def, at) {
    if (isEdge(def) || def.kind === 'roof') return false;
    return buildingCells(def, at).some((cell) => this.factory.buildings.has(this.factory.space.get(cell.x, cell.y, cell.z)));
  }

  /* ---------------- 撤去・記録・建て直し ---------------- */

  /** 設備が敷地の中に収まっているか */
  isInside(building) {
    const { core } = this;
    const def = this.defOf(building);
    if (def.kind === 'wire') return building.ends?.every((id) => this.parts.has(this.factory.buildings.get(id)?.hubKey) || (this.factory.buildings.has(id) && this.isInside(this.factory.buildings.get(id)))) ?? false;
    if (def.kind === 'pole') return building.x >= core.x && building.z >= core.z && building.x <= core.x + W && building.z <= core.z + D;
    if (isEdge(def)) {
      const box = wallBox(def, building);
      return box.cx > core.x - 0.01 && box.cx < core.x + W + 0.01 && box.cz > core.z - 0.01 && box.cz < core.z + D + 0.01;
    }
    const tile = def.kind === 'foundation' || def.kind === 'roof' ? def.tile ?? 1 : 0;
    const cells = tile
      ? Array.from({ length: tile * tile }, (_, i) => ({ x: building.x + (i % tile), z: building.z + Math.floor(i / tile) }))
      : [...(def.area ? this.factory.areaCells(def, building) : []), ...buildingCells(def, building)];
    return cells.length > 0 && cells.every((cell) => this.contains(cell.x, cell.z));
  }

  /** 空いた床に置いてある設備（Hub の部品と、床を支える土台は除く） */
  guests() {
    const { core } = this;
    if (!core) return [];
    return [...this.factory.buildings.values()].filter((building) => {
      if (building.hubId || building.id === core.id) return false;
      const def = this.defOf(building);
      if (!def || def.buildable === false || LEFT_KINDS.has(def.kind) || building.typeId === SALVAGE_CHEST_ID) return false;
      const y = building.y ?? 0;
      if (def.kind !== 'wire' && y < (core.y ?? 0)) return false;
      if (def.kind === 'foundation' && y === (core.y ?? 0) && !def.ramp && def.surface !== 'farm') return false;
      return this.isInside(building);
    });
  }

  /** 壊すと一緒に消える液体（撤去の前に確かめる。仕様 #712） */
  fluidsInside() {
    return this.guests().map((building) => building.fluidStore).filter((store) => store?.item && store.amount > 0);
  }

  /** 位置・向き・設定の記録を作る。電線の両端は、記録の番号・部品の名前・外の設備のIDで覚える */
  makeRecord(guests) {
    const { core } = this;
    const list = guests.filter((building) => this.defOf(building).kind !== 'wire');
    const index = new Map(list.map((building, i) => [building.id, i]));
    const endOf = (id) => {
      if (index.has(id)) return { entry: index.get(id) };
      const key = this.factory.buildings.get(id)?.hubKey;
      return key ? { part: key } : { id };
    };
    const record = list.map((building) => {
      const entry = { typeId: building.typeId, x: building.x - core.x, y: (building.y ?? 0) - (core.y ?? 0), z: building.z - core.z, rotation: building.rotation };
      if (building.recipeId) entry.recipeId = building.recipeId;
      const settings = {};
      for (const key of KEPT_SETTINGS) if (building[key] !== undefined && building[key] !== null) settings[key] = structuredClone(building[key]);
      if (Object.keys(settings).length) entry.settings = settings;
      if (building.plot) entry.plot = { x: building.plot.x - core.x, z: building.plot.z - core.z };
      return entry;
    });
    const wires = [...this.factory.buildings.values()].filter((building) => building.ends?.some((id) => index.has(id) || this.factory.buildings.get(id)?.hubKey));
    for (const wire of wires) record.push({ typeId: wire.typeId, ends: wire.ends.map(endOf) });
    return { record, wires };
  }

  /**
   * Hub を撤去する: 部品は全部消え、空いた床の設備の素材と中身・部品の中身はチェストへ。
   * @returns {boolean}
   */
  dismantle({ into = null } = {}) {
    const { core, factory } = this;
    const challenge = this.parts.get('challenge');
    if (challenge && factory.challenge?.active?.terminalId === challenge.id) {
      factory.lastRemoveError = 'チャレンジ中は撤去できません。クリアするか、端末で「やめる」を選んでください';
      return false;
    }
    const counts = into ?? {};
    const guests = this.guests();
    const { record, wires } = this.makeRecord(guests);
    const quiet = { force: true, replaced: true, into: counts };
    for (const wire of wires) factory.remove(wire.id, quiet);
    const isFloor = (building) => this.defOf(building).kind === 'foundation';
    guests.sort((a, b) => Number(isFloor(a)) - Number(isFloor(b)) || (b.y ?? 0) - (a.y ?? 0));
    for (const building of guests) if (factory.buildings.has(building.id)) factory.remove(building.id, quiet);
    const box = challenge ? factory.challenge?.boxOf(challenge) : null;
    if (box) {
      for (const [item, amount] of Object.entries(box.storage)) counts[item] = (counts[item] ?? 0) + amount;
      box.storage = {};
    }
    for (const part of [...this.parts.values()]) factory.remove(part.id, quiet);

    const def = this.defOf(core);
    factory.releaseCells(def, core);
    factory.dropBuilding(core);
    const returned = [];
    if (!factory.creative) {
      for (const { item, amount } of def.cost ?? []) {
        const added = factory.inventory.add(item, amount);
        returned.push({ item, amount: added, lost: 0 });
        if (added < amount) counts[item] = (counts[item] ?? 0) + amount - added;
      }
    }
    const site = { x: core.x, y: core.y ?? 0, z: core.z };
    // まだ戻していない前の記録は、後ろに引きつぐ
    this.record = [...record, ...this.record.map((entry) => this.shiftEnds(entry, record.length))];
    factory.events.emit('building:removed', { building: core, returned });
    const items = Object.fromEntries(Object.entries(counts).filter(([, amount]) => amount > 0));
    this.lastDismantle = { guests: guests.length, chest: null };
    if (!into && Object.keys(items).length) this.lastDismantle.chest = this.placeChest(site, items);
    return true;
  }

  /** 前の記録の後ろに並べるとき、電線の相手の番号をずらす */
  shiftEnds(entry, offset) {
    if (!entry.ends) return entry;
    return { ...entry, ends: entry.ends.map((end) => (end.entry === undefined ? end : { entry: end.entry + offset })) };
  }

  /** 南の出入口のすぐ前から近い順に、空いている所へチェストを置く（敷地の中に置くと、同じ所に建て直せないため） */
  placeChest(site, items) {
    const { factory } = this;
    const from = { x: site.x + 6, z: site.z - 1 };
    const spots = [];
    for (let dx = -20; dx <= 24; dx += 1) {
      for (let dz = -12; dz <= D + 12; dz += 1) {
        const x = from.x + dx;
        const z = from.z + dz;
        const inside = x >= site.x && x < site.x + W && z >= site.z && z < site.z + D;
        spots.push({ x, z, cost: Math.hypot(dx, dz) + (inside ? 100 : 0) });
      }
    }
    spots.sort((a, b) => a.cost - b.cost);
    for (const { x, z } of spots) {
      if (!factory.grid.isInside(x, z) || factory.grid.get(x, z)) continue;
      const result = factory.place(SALVAGE_CHEST_ID, x, z, 0, null, { free: true, y: factory.groundTop(x, z) });
      if (!result.ok) continue;
      result.building.storage = { ...items };
      return result.building;
    }
    // 置ける所が無いときは、持ち物と Hub の保管へ
    factory.challenge?.hub?.giveItems(items);
    return null;
  }

  /**
   * 記録した設備を、素材を持っている分だけ元の位置に建てる。建てた物は記録から消える。
   * @returns {{ placed: number, left: number, short: number }} short = 素材が足りずに残った数
   */
  restoreRecord() {
    const { core, factory } = this;
    if (!core || !this.record.length) return { placed: 0, left: this.record.length, short: 0 };
    const order = (entry) => {
      const kind = this.data.buildings.get(entry.typeId)?.kind;
      return entry.ends ? 3 : kind === 'foundation' ? 0 : isEdge(this.data.buildings.get(entry.typeId) ?? {}) || kind === 'roof' ? 2 : 1;
    };
    const queue = this.record.map((entry, index) => ({ entry, index })).sort((a, b) => order(a.entry) - order(b.entry) || (a.entry.y ?? 0) - (b.entry.y ?? 0));
    const placedAt = new Map();
    let short = 0;
    for (const { entry, index } of queue) {
      const def = this.data.buildings.get(entry.typeId);
      if (!def) {
        placedAt.set(index, null);
        continue;
      }
      const options = {};
      if (entry.ends) {
        const ends = entry.ends.map((end) => end.id ?? this.parts.get(end.part)?.id ?? placedAt.get(end.entry)?.id ?? this.standingAt(end.entry)?.id);
        if (ends.some((id) => !id || !factory.buildings.has(id))) continue;
        options.ends = ends;
        options.y = 0;
      } else {
        options.y = (core.y ?? 0) + entry.y;
        options.shape = entry.settings?.shape ?? null;
        if (entry.plot) options.plot = { x: entry.plot.x + core.x, z: entry.plot.z + core.z };
      }
      const x = core.x + (entry.x ?? 0);
      const z = core.z + (entry.z ?? 0);
      if (!factory.creative && !factory.materials.hasAll(factory.placementCost(def, { shape: options.shape }))) {
        short += 1;
        continue;
      }
      const result = factory.place(entry.typeId, x, z, entry.rotation ?? 0, null, options);
      if (!result.ok || !result.building) continue;
      const { building } = result;
      placedAt.set(index, building);
      for (const [key, value] of Object.entries(entry.settings ?? {})) if (key !== 'shape') building[key] = structuredClone(value);
      if (entry.recipeId && building.recipeId !== entry.recipeId) factory.setRecipe(building, entry.recipeId);
      if (entry.settings?.paint) factory.events.emit('foundation:painted', building);
    }
    // 建てた物を消して、電線の相手の番号を付け直す。相手が先に建った電線は、相手を設備のIDで覚える
    const rest = this.record.map((entry, index) => ({ entry, index })).filter(({ index }) => !placedAt.has(index));
    const renumber = new Map(rest.map(({ index }, i) => [index, i]));
    this.record = rest.map(({ entry }) => (entry.ends ? { ...entry, ends: entry.ends.map((end) => (end.entry === undefined ? end : renumber.has(end.entry) ? { entry: renumber.get(end.entry) } : { id: placedAt.get(end.entry)?.id })) } : entry));
    factory.conveyor.markDirty();
    factory.power.markDirty();
    return { placed: placedAt.size, left: this.record.length, short };
  }

  /** 記録の番号の設備が、もう元の位置に建っていれば返す（自分で置き直した電柱など） */
  standingAt(index) {
    const entry = this.record[index];
    const { core, factory } = this;
    if (!entry || entry.ends) return null;
    const x = core.x + entry.x;
    const z = core.z + entry.z;
    const id = this.data.buildings.get(entry.typeId)?.kind === 'pole' ? factory.poleAt.get(`${x},${z}`) : factory.space.get(x, (core.y ?? 0) + entry.y, z);
    const building = factory.buildings.get(id);
    return building?.typeId === entry.typeId ? building : null;
  }

  /** 記録に残っている設備の数と、足りない素材を見る一覧 { name, count } */
  recordSummary() {
    const names = new Map();
    for (const entry of this.record) names.set(entry.typeId, (names.get(entry.typeId) ?? 0) + 1);
    return [...names].map(([typeId, count]) => ({ typeId, name: this.data.buildings.get(typeId)?.name ?? typeId, count }));
  }

  /** 記録した設備を全部建てるのに要る素材 */
  recordCost() {
    const total = new Map();
    for (const entry of this.record) {
      const def = this.data.buildings.get(entry.typeId);
      for (const cost of def ? this.factory.placementCost(def, { shape: entry.settings?.shape ?? null }) : []) total.set(cost.item, (total.get(cost.item) ?? 0) + cost.amount);
    }
    return [...total].map(([item, amount]) => ({ item, amount }));
  }

  toJSON() {
    return { record: this.record };
  }

  loadFrom(saved) {
    this.record = Array.isArray(saved?.record) ? this.allowedRecord(saved.record) : [];
    this.syncedKey = null;
  }
}
