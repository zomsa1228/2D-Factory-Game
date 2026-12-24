/**
 * shapes.js
 * 設備の「形」: 占有セル（3D）と接続ポイント（搬入口・搬出口・配管口）を求める。
 *
 * 接続の考え方（仕様7-2「機械には搬入口・搬出口・配管口などの接続ポイントを設ける」）:
 *   入口 { x,y,z, dir } … dir 方向に進んできたアイテムを、セル (x,y,z) で受け取る
 *   出口 { x,y,z, dir } … セル (x,y,z) から dir 方向の隣のセルへアイテムを送り出す
 *   A の出口の「隣のセル」と B の入口のセルが一致し、向きも一致すれば A→B がつながる。
 *
 * ポートは data/buildings/buildings.json の ports に回転0（正面=南）のローカル座標で書く。
 *   { "kind": "item"|"pipe", "io": "in"|"out"|"both", "x": 0, "z": 1, "y": 0, "side": "front"|"back"|"left"|"right" }
 *   x は西→東、z は南（正面側）→北のセル番号。
 */
import { footprintCenter, footprintCells, rotatedSize } from '../world/buildGrid.js';
import { DIRS, SIDE_OFFSET, opposite, rotateVector, step, turn } from '../world/directions.js';

/** セルの地面の高さ（地形の段・土台の上面）。y は見ている物の高さで、洞窟の中の物なら洞窟の床になる。factory から設定する */
let groundLevelFn = () => 0;
export function setGroundLevelFunction(fn) {
  groundLevelFn = fn;
}
export function groundLevelAt(x, z, y) {
  return groundLevelFn(x, z, y);
}

/** 回転0のローカルセル → ワールドのセル */
export function localToWorldCell(def, building, lx, lz) {
  const center = footprintCenter(building.x, building.z, def.size, building.rotation);
  const offset = rotateVector(lx + 0.5 - def.size.width / 2, lz + 0.5 - def.size.depth / 2, building.rotation);
  return { x: Math.floor(center.x + offset.x), z: Math.floor(center.z + offset.z) };
}

/**
 * 線路一体型のターミナル（def.track）の線路のセル（2026-12-03）。回転0で西の1列（ローカル x=0）、奥行き方向に並ぶ。
 * ends はその両端の外側のセル（ここに線路をつなげる）と、そこからターミナルへ入る向き
 */
export function terminalTrack(def, building) {
  if (!def?.track) return null;
  if (def.gauge === 2) return terminalTrack2(def, building);
  const cells = [];
  for (let z = 0; z < def.size.depth; z += 1) cells.push(localToWorldCell(def, building, 0, z));
  const first = cells[0];
  const last = cells[cells.length - 1];
  const dx = Math.sign(last.x - first.x);
  const dz = Math.sign(last.z - first.z);
  return {
    cells,
    ends: [
      { x: first.x - dx, z: first.z - dz, inward: { x: dx, z: dz } },
      { x: last.x + dx, z: last.z + dz, inward: { x: -dx, z: -dz } },
    ],
  };
}

/**
 * 幅2の線路が一体になった駅（2026-12-05）: ローカルの x 0〜1 の2列が線路。2×2の区画ごとに、
 * 粗い格子の座標（左下の世界座標 / 2）を返す。cells は世界座標の区画の左下（描画用）、coarse は線路の網の座標
 */
function terminalTrack2(def, building) {
  const blocks = [];
  for (let z = 0; z < def.size.depth; z += 2) {
    const a = localToWorldCell(def, building, 0, z);
    const b = localToWorldCell(def, building, 1, z + 1);
    blocks.push({ x: Math.min(a.x, b.x), z: Math.min(a.z, b.z) });
  }
  const coarse = blocks.map((cell) => ({ x: Math.floor(cell.x / 2), z: Math.floor(cell.z / 2) }));
  const first = coarse[0];
  const last = coarse[coarse.length - 1];
  const dx = Math.sign(last.x - first.x);
  const dz = Math.sign(last.z - first.z);
  return {
    gauge: 2,
    cells: blocks,
    coarse,
    ends: [
      { x: first.x - dx, z: first.z - dz, inward: { x: dx, z: dz } },
      { x: last.x + dx, z: last.z + dz, inward: { x: -dx, z: -dz } },
    ],
  };
}

/**
 * 道が一体になったターミナル（def.roadLane、2026-12-05 ユーザー「ターミナルには道を最初から乗せておき、そこにつなげば使える」）。
 * ローカルの x = roadLane.x と +1 の2列が幅2のトラック用の道で、奥行き方向に2×2の区画が並ぶ。
 * cells は区画の左下の世界座標、ends は両端の外側の区画（ここにトラック用の道をつなげる）とターミナルへ入る向き
 */
export function terminalRoad(def, building) {
  if (!def?.roadLane) return null;
  const lx = def.roadLane.x ?? 0;
  const cells = [];
  for (let z = 0; z < def.size.depth; z += 2) {
    const a = localToWorldCell(def, building, lx, z);
    const b = localToWorldCell(def, building, lx + 1, z + 1);
    cells.push({ x: Math.min(a.x, b.x), z: Math.min(a.z, b.z) });
  }
  const first = cells[0];
  const last = cells[cells.length - 1];
  const dx = Math.sign(last.x - first.x);
  const dz = Math.sign(last.z - first.z);
  return {
    cells,
    ends: [
      { x: first.x - dx * 2, z: first.z - dz * 2, inward: { x: dx, z: dz } },
      { x: last.x + dx * 2, z: last.z + dz * 2, inward: { x: -dx, z: -dz } },
    ],
  };
}

/** 輸送設備の形の種類 */
export function shapeKind(building) {
  if (building.shape?.ramp) return 'ramp';
  if (building.shape?.slope) return 'slope';
  if (building.shape?.lift) return 'lift';
  return 'flat';
}

/** 占有する3Dセル一覧 */
export function buildingCells(def, building) {
  const y = building.y ?? 0;
  if (def.kind === 'pole' || def.kind === 'wire' || def.kind === 'wall' || def.kind === 'roof') return []; // 頂点・境界線に置く（セルを占有しない。壁はグリッドの縁、屋根は壁の上）
  if (def.kind === 'foundation') return []; // 土台は床。上に設備を置ける（占有は factory.foundationAt で管理）
  if (def.kind === 'belt' || def.kind === 'pipe') {
    const kind = shapeKind(building);
    if (kind === 'ramp') {
      // 階段式: 1段上がる（下がる）のに水平3ブロック（仕様3-4）。占有は低い側の高さ
      const level = y + Math.min(0, building.shape.ramp);
      return [0, 1, 2].map((index) => ({ ...step({ x: building.x, z: building.z }, building.rotation, index), y: level }));
    }
    if (kind === 'slope') {
      // 坂ベルト（2026-12-16）: 地形の斜面・斜めブロック・斜面の上で、1マスで1段上がる（下がる）。占有は低い側の高さ
      return [{ x: building.x, y: y + Math.min(0, building.shape.slope), z: building.z }];
    }
    if (kind === 'lift') {
      // 垂直式: 水平距離なしで1ブロック単位で上下する（仕様3-4）
      const h = building.shape.lift;
      const cells = [];
      for (let level = Math.min(y, y + h); level <= Math.max(y, y + h); level += 1) cells.push({ x: building.x, y: level, z: building.z });
      return cells;
    }
    return [{ x: building.x, y, z: building.z }];
  }
  if (def.core) {
    // 巨大Hub（giantHub.js）: 本体の体はロケット発射台だけ。ほかの施設は部品として別に置く
    const cells = [];
    for (let dx = 0; dx < def.core.width; dx += 1) {
      for (let dz = 0; dz < def.core.depth; dz += 1) {
        const cell = localToWorldCell(def, building, def.core.x + dx, def.core.z + dz);
        for (let level = y; level < y + (def.size.height ?? 1); level += 1) cells.push({ x: cell.x, y: level, z: cell.z });
      }
    }
    return cells;
  }
  if (def.area) {
    // エリア一体のチャレンジ端末（2026-12-22 仕様）: ふさぐのは端末の1マスだけ。床の上にはベルトなどを置ける（重なりは factory.challengeAreas で見る）
    const terminal = terminalCellOf(def, building);
    return Array.from({ length: Math.ceil(def.size.height ?? 1) }, (_, level) => ({ x: terminal.x, y: y + level, z: terminal.z }));
  }
  const height = def.size.height ?? 1;
  const cells = [];
  for (const cell of footprintCells(building.x, building.z, def.size, building.rotation)) {
    for (let level = y; level < y + height; level += 1) cells.push({ x: cell.x, y: level, z: cell.z });
  }
  return cells;
}

/** 地面に触れるセル（2次元グリッドの占有・草花の非表示用）。地面の高さは地形の段・土台で変わる */
export function groundCells(def, building) {
  return buildingCells(def, building).filter((cell) => cell.y === groundLevelFn(cell.x, cell.z, cell.y));
}

/** 床で覆う地面のセル（草花の非表示用）。エリア一体の設備はエリア全体 */
export function coveredCells(def, building) {
  return def.area || def.core ? footprintCells(building.x, building.z, def.size, building.rotation) : groundCells(def, building);
}

/** エリア一体のチャレンジ端末の、端末のマス（ふつうはエリアの角。巨大Hubではエリアの西隣 = def.terminalCell） */
export function terminalCellOf(def, building) {
  return localToWorldCell(def, building, def.terminalCell?.x ?? 0, def.terminalCell?.z ?? 0);
}

/** 近づいて操作する所の長方形（ワールドの南西角と大きさ）。エリア一体の設備と、端末の付いた設備（軌道エレベーター）は端末のマス、ほかは占有範囲 */
export function interactionRect(def, building) {
  if (def.area || def.terminalCell) return { ...terminalCellOf(def, building), width: 1, depth: 1 };
  if (def.core) return { ...localToWorldCell(def, building, def.core.x, def.core.z), width: def.core.width, depth: def.core.depth };
  return { x: building.x, z: building.z, ...rotatedSize(def.size, building.rotation) };
}

/** 設備のポートをワールド座標で返す */
export function worldPorts(def, building) {
  return (def.ports ?? []).map((port, index) => {
    const cell = localToWorldCell(def, building, port.x, port.z);
    const side = turn(building.rotation, SIDE_OFFSET[port.side] ?? 0);
    return { index, kind: port.kind ?? 'item', io: port.io, role: port.role ?? null, slot: port.slot ?? null, x: cell.x, y: (building.y ?? 0) + (port.y ?? 0), z: cell.z, side };
  });
}

/** ポートの外側のセル（ベルト・パイプを置く場所） */
export function portOutsideCell(port) {
  return { x: port.x + DIRS[port.side].x, y: port.y, z: port.z + DIRS[port.side].z };
}

/**
 * アイテムの入口と出口。
 * @returns {{ inputs: Array<{x,y,z,dir,slot}>, outputs: Array<{x,y,z,dir,slot}> }}
 *   slot は分岐機・合流機・設備ポートでの番号（優先順位や搬出先の区別に使う）
 */
export function itemEnds(def, building) {
  const y = building.y ?? 0;
  const d = building.rotation;
  const c = { x: building.x, z: building.z };
  if (def.kind === 'belt') {
    const kind = shapeKind(building);
    if (kind === 'ramp') {
      const end = step(c, d, 2);
      return {
        inputs: [{ x: c.x, y, z: c.z, dir: d, slot: 0 }],
        outputs: [{ x: end.x, y: y + building.shape.ramp, z: end.z, dir: d, slot: 0 }],
      };
    }
    if (kind === 'lift') {
      return {
        inputs: [{ x: c.x, y, z: c.z, dir: d, slot: 0 }],
        outputs: [{ x: c.x, y: y + building.shape.lift, z: c.z, dir: d, slot: 0 }],
      };
    }
    if (kind === 'slope') {
      return {
        inputs: [{ x: c.x, y, z: c.z, dir: d, slot: 0 }],
        outputs: [{ x: c.x, y: y + building.shape.slope, z: c.z, dir: d, slot: 0 }],
      };
    }
    // 角に固定したベルト（shape.curve）: 片方の側面からだけ受け取り、正面へ送る。1=左折（slot 1）2=右折（slot 2）
    if (building.shape?.curve) {
      const slot = building.shape.curve === 1 ? 1 : 2;
      return {
        inputs: [{ x: c.x, y, z: c.z, dir: turn(d, slot === 1 ? 1 : 3), slot }],
        outputs: [{ x: c.x, y, z: c.z, dir: d, slot: 0 }],
      };
    }
    // 平らなベルト: 背面と左右の側面から受け取り、正面へ送る
    return {
      inputs: [d, turn(d, 1), turn(d, 3)].map((dir, slot) => ({ x: c.x, y, z: c.z, dir, slot })),
      outputs: [{ x: c.x, y, z: c.z, dir: d, slot: 0 }],
    };
  }
  if (def.kind === 'splitter') {
    // 背面から受け取り、正面・左・右へ分ける。slot 0=正面 1=左 2=右
    return {
      inputs: [{ x: c.x, y, z: c.z, dir: d, slot: 0 }],
      outputs: [d, turn(d, 3), turn(d, 1)].map((dir, slot) => ({ x: c.x, y, z: c.z, dir, slot })),
    };
  }
  if (def.kind === 'merger') {
    // 背面・左・右から受け取り、正面へ送る。slot 0=背面 1=左 2=右
    // 左側から入るアイテムは「右向き（d+1）」に進んでくる
    return {
      inputs: [d, turn(d, 1), turn(d, 3)].map((dir, slot) => ({ x: c.x, y, z: c.z, dir, slot })),
      outputs: [{ x: c.x, y, z: c.z, dir: d, slot: 0 }],
    };
  }
  // 一般の設備: JSON のポート
  const inputs = [];
  const outputs = [];
  for (const port of worldPorts(def, building)) {
    if (port.kind !== 'item') continue;
    if (port.io === 'in' || port.io === 'both') inputs.push({ x: port.x, y: port.y, z: port.z, dir: opposite(port.side), slot: port.index });
    if (port.io === 'out' || port.io === 'both') outputs.push({ x: port.x, y: port.y, z: port.z, dir: port.side, slot: port.index });
  }
  return { inputs, outputs };
}

/** 出口の送り先セル */
export function exitTargetCell(output) {
  return { x: output.x + DIRS[output.dir].x, y: output.y, z: output.z + DIRS[output.dir].z };
}
