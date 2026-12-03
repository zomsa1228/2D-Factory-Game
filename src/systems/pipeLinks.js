/**
 * pipeLinks.js
 * パイプのつながり方（2026-12-03 ユーザー「パイプはベルトコンベアのようにつながるデザインに」）。
 *
 * パイプはベルトと同じく「引いた道筋」でつながる。隣にあるだけのパイプとは勝手につながらない。
 * 1つのセルは 2つの口（links）を持ち、向かい合うセルの口どうし・設備の液体口とだけつながる。
 *   方向: 0〜3 = 水平（directions.js と同じ。0=南 1=西 2=北 3=東）、4 = 上、5 = 下
 *   ふつうのパイプ: shape.from（入ってくる側）と rotation（出ていく側）。同じ軸なら直管、直角なら曲がり。
 *   垂直式（shape.lift）: 下（上）の端は from と上下、途中は上下、反対の端は上下と rotation。
 *   十字の分岐（def.junction）: 水平4方向すべて。
 * 液体は向きを持たないので、from / rotation は形を決めるだけ（流れる向きはポンプと高さで決まる）。
 */
import { DIRS, opposite, cellKey3 } from '../world/directions.js';
import { buildingCells, worldPorts, portOutsideCell } from './shapes.js';

export const UP = 4;
export const DOWN = 5;

/** 口の反対向き */
export function oppositeLink(dir) {
  if (dir === UP) return DOWN;
  if (dir === DOWN) return UP;
  return opposite(dir);
}

/** 口の先の隣のセル */
export function linkNeighbor(cell, dir) {
  if (dir === UP) return { x: cell.x, y: cell.y + 1, z: cell.z };
  if (dir === DOWN) return { x: cell.x, y: cell.y - 1, z: cell.z };
  return { x: cell.x + DIRS[dir].x, y: cell.y, z: cell.z + DIRS[dir].z };
}

/** 入ってくる側（古いパイプは直管とみなす） */
export function pipeFrom(building) {
  const from = building.shape?.from;
  if (typeof from === 'number' && from >= 0 && from < 4 && from !== building.rotation) return from;
  return opposite(building.rotation);
}

/**
 * パイプの各セルと口の一覧。
 * @returns {Array<{x,y,z,links:number[]}>}
 */
export function pipeCellLinks(def, building) {
  const y = building.y ?? 0;
  const rotation = building.rotation ?? 0;
  if (def.junction) return [{ x: building.x, y, z: building.z, links: [0, 1, 2, 3] }];
  const h = building.shape?.lift;
  if (h) {
    const up = h > 0 ? UP : DOWN;
    const down = oppositeLink(up);
    const cells = [];
    const count = Math.abs(h);
    for (let i = 0; i <= count; i += 1) {
      const level = y + Math.sign(h) * i;
      let links;
      if (i === 0) links = [pipeFrom(building), up];
      else if (i === count) links = [down, rotation];
      else links = [down, up];
      cells.push({ x: building.x, y: level, z: building.z, links });
    }
    return cells;
  }
  // 階段式（古いセーブ）はまっすぐな管として扱う
  return buildingCells(def, building).map((cell) => ({ ...cell, links: [pipeFrom(building), rotation] }));
}

/**
 * ワールド中のパイプのセルと設備の液体口をまとめる。
 * @returns {{ cells: Map<string,{x,y,z,links:number[],buildingId,def}>, ports: Map<string,Array<{port,building,def}>> }}
 *   ports は「液体口の外側のセル」→ そこへ口を向けている設備
 */
export function collectPipeNetwork(buildings, data) {
  const cells = new Map();
  const ports = new Map();
  for (const building of buildings) {
    const def = data.buildings.get(building.typeId);
    if (!def) continue;
    if (def.kind === 'pipe') {
      for (const cell of pipeCellLinks(def, building)) cells.set(cellKey3(cell.x, cell.y, cell.z), { ...cell, buildingId: building.id, def });
    } else if (def.ports?.some((port) => port.kind === 'fluid')) {
      for (const port of worldPorts(def, building)) {
        if (port.kind !== 'fluid') continue;
        const outside = portOutsideCell(port);
        const key = cellKey3(outside.x, outside.y ?? 0, outside.z);
        if (!ports.has(key)) ports.set(key, []);
        ports.get(key).push({ port, building, def });
      }
    }
  }
  return { cells, ports };
}

/** セルの口 dir が何につながっているか: 'pipe' | 'port' | null（開いた端） */
export function linkTarget(network, cell, dir) {
  if (dir === UP || dir === DOWN) {
    const other = network.cells.get(cellKey3(cell.x, cell.y + (dir === UP ? 1 : -1), cell.z));
    return other && other.links.includes(oppositeLink(dir)) ? 'pipe' : null;
  }
  const n = linkNeighbor(cell, dir);
  const other = network.cells.get(cellKey3(n.x, n.y, n.z));
  if (other && other.links.includes(oppositeLink(dir))) return 'pipe';
  const ports = network.ports.get(cellKey3(cell.x, cell.y, cell.z)) ?? [];
  // 液体口の外側のセルから見て、設備は port.side の反対側にある
  if (ports.some((entry) => oppositeLink(entry.port.side) === dir)) return 'port';
  return null;
}

/**
 * 新しく置くパイプの端（start / end）が、隣の何とつながれるか調べる。
 * 優先: 設備の液体口 → こちらを向いている口（パイプの開いた端・十字の分岐）
 * @param {number[]} exclude 使わない方向（道筋の続く側）
 * @returns {{ dir:number } | null}
 */
export function findEndConnection(network, cell, exclude, preferDir) {
  const options = [];
  const key = cellKey3(cell.x, cell.y, cell.z);
  for (let dir = 0; dir < 4; dir += 1) {
    if (exclude.includes(dir)) continue;
    if ((network.ports.get(key) ?? []).some((entry) => oppositeLink(entry.port.side) === dir)) {
      options.push({ dir, score: 0 });
      continue;
    }
    const n = linkNeighbor(cell, dir);
    const other = network.cells.get(cellKey3(n.x, n.y, n.z));
    if (other?.links.includes(oppositeLink(dir))) options.push({ dir, score: 1 });
  }
  if (!options.length) return null;
  options.sort((a, b) => a.score - b.score || (a.dir === preferDir ? -1 : b.dir === preferDir ? 1 : 0));
  return options[0];
}

/**
 * パイプの端から引き出す: 道筋の始点（終点）が既存のパイプの開いた端のセルなら、そのセルには置かず、
 * 開いている口を道筋の次のセルへ向け直す（ベルトを端から延ばすのと同じ操作。曲げて続けられる）。
 * @param {number} toward 既存のセルから見た道筋の次のセルの方向
 * @returns {{ skip: boolean, rewire?: { buildingId, link:'from'|'rotation', dir:number } } | null}
 *   null = 既存のパイプは無い / skip = そのセルには置かない
 */
export function continueFromPipe(network, cell, toward) {
  const other = network.cells.get(cellKey3(cell.x, cell.y, cell.z));
  if (!other) return null;
  if (other.links.includes(toward)) return { skip: true }; // もうこちらを向いている（十字分岐・まっすぐの続き）
  if (other.def.junction || other.links.includes(UP) || other.links.includes(DOWN)) return null;
  const [fromLink, rotationLink] = other.links;
  const candidates = [
    { link: 'rotation', open: rotationLink, keep: fromLink },
    { link: 'from', open: fromLink, keep: rotationLink },
  ].filter((entry) => !linkTarget(network, other, entry.open) && entry.keep !== toward);
  if (!candidates.length) return null;
  return { skip: true, rewire: { buildingId: other.buildingId, link: candidates[0].link, dir: toward } };
}

/**
 * 古いセーブのパイプ（隣なら全部つながっていた）を、口のつながりに直す。
 * 隣のパイプ・液体口が2つまでなら曲がり／直管、3つ以上なら十字の分岐にする。
 * @returns {number} 直したパイプの数
 */
export function migrateLegacyPipes(factory, data) {
  const legacy = [...factory.buildings.values()].filter((building) => {
    const def = data.buildings.get(building.typeId);
    return def?.kind === 'pipe' && !def.junction && typeof building.shape?.from !== 'number';
  });
  if (!legacy.length) return 0;
  const occupied = new Set();
  for (const building of factory.buildings.values()) {
    const def = data.buildings.get(building.typeId);
    if (def?.kind === 'pipe') for (const cell of buildingCells(def, building)) occupied.add(cellKey3(cell.x, cell.y, cell.z));
  }
  const network = collectPipeNetwork(factory.buildings.values(), data);
  let changed = 0;
  for (const building of legacy) {
    if (building.shape?.lift || building.shape?.ramp) {
      building.shape = { ...building.shape, from: opposite(building.rotation) };
      continue;
    }
    const cell = { x: building.x, y: building.y ?? 0, z: building.z };
    const around = [];
    for (let dir = 0; dir < 4; dir += 1) {
      const n = linkNeighbor(cell, dir);
      const hasPort = (network.ports.get(cellKey3(cell.x, cell.y, cell.z)) ?? []).some((entry) => oppositeLink(entry.port.side) === dir);
      if (hasPort || occupied.has(cellKey3(n.x, n.y, n.z))) around.push(dir);
    }
    if (around.length >= 3 && data.buildings.has('pipe_junction')) {
      building.typeId = 'pipe_junction';
      building.shape = null;
    } else if (around.length === 2) {
      building.shape = { ...(building.shape ?? {}), from: around[0] };
      building.rotation = around[1];
    } else if (around.length === 1) {
      building.shape = { ...(building.shape ?? {}), from: around[0] };
      building.rotation = opposite(around[0]);
    } else {
      building.shape = { ...(building.shape ?? {}), from: opposite(building.rotation) };
    }
    changed += 1;
  }
  return changed;
}
