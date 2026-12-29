/**
 * targetIndex.js
 * 調べる対象（↓ターゲット）の区画管理（仕様データ #675、2026-12-22）。
 *
 * 動かない対象（建物・設備、手で掘れる鉱床、木）を 16×16 マスの区画に分けて登録しておき、
 * 毎フレームはプレイヤーの周りの区画だけを見る（main.findInteractionCandidates）。
 * - 登録・解除は、設置・撤去・伐採・チャンクの生成・ロードのときだけ。
 * - 大きい建物は、占有範囲が重なるすべての区画に登録する。
 * - 座標は写さず、使うときに参照（entry.ref）から取る。
 * - 動く対象（列車・車両・動物）と畑のマスは入れない。
 * - ベルトは数が多いので区画に入れず、マスごとの表（beltsAt）で足元の周りだけを見る（2026-12-25）。
 * - 鉱床 → その上の採掘機の対応表（minerByNode）もここで持つ。採掘機の下の鉱床は区画から外す。
 */
import { rotatedSize } from '../world/buildGrid.js';
import { buildingCells, interactionRect } from './shapes.js';

/** 区画の大きさ（マス） */
export const REGION_SIZE = 16;

// 区画に入れない物。ベルトは beltsNear で探す。分岐機・合流機は近づくだけでは案内しない（クリック・タップで開く）
const TRANSPORT_KINDS = new Set(['belt', 'splitter', 'merger']);
// 壁・屋根・銅線・土台は調べる対象にしない（2026-12-05）。扉のある壁は対象
const FARM_SILENT_KINDS = new Set(['wall', 'roof', 'signal_wire', 'foundation', 'water_trough']);
// 調べる対象から外す物（1.0.0 仕様 7.4: ターゲットしても無駄な物）。電線・線路・道・塗装
const TARGET_EXCLUDED_KINDS = new Set(['wire', 'rail', 'truck_route', 'paint']);

/** 近づいたときに ↓ を出す種類の建物か */
export function isTargetableBuilding(def) {
  if (TRANSPORT_KINDS.has(def.kind) || TARGET_EXCLUDED_KINDS.has(def.kind)) return false;
  if (def.kind === 'wall' || def.kind === 'fence') return Boolean(def.gate);
  return !FARM_SILENT_KINDS.has(def.kind);
}

const regionOf = (value) => Math.floor(value / REGION_SIZE);

export class TargetIndex {
  /** @param {import('../core/dataLoader.js').GameData} gameData */
  constructor(gameData) {
    this.data = gameData;
    /** 区画 "rx,rz" → Map(キー → 登録データ) */
    this.regions = new Map();
    /** キー（b:建物ID・n:鉱床ID・n:木ID）→ 登録データ { key, kind, ref, order, regions } */
    this.entries = new Map();
    /** 鉱床ID → その上に置いた採掘機などの建物ID */
    this.minerByNode = new Map();
    this.nextOrder = 0;
    /** マス "x,z" → そこを通るベルトの集まり（高さは問わない） */
    this.beltsAt = new Map();
    /** ベルトID → 登録したマス */
    this.beltCells = new Map();
  }

  /* ---------------- 登録・解除 ---------------- */

  /** 占有範囲 [x0, x1) × [z0, z1) が重なる区画すべてに登録する。同じキーは登録し直す */
  add(key, kind, ref, x0, z0, x1, z1) {
    this.delete(key);
    const entry = { key, kind, ref, order: this.nextOrder, regions: [] };
    this.nextOrder += 1;
    for (let rx = regionOf(x0); rx <= regionOf(x1 - 1); rx += 1) {
      for (let rz = regionOf(z0); rz <= regionOf(z1 - 1); rz += 1) {
        const regionKey = `${rx},${rz}`;
        let region = this.regions.get(regionKey);
        if (!region) this.regions.set(regionKey, (region = new Map()));
        region.set(key, entry);
        entry.regions.push(regionKey);
      }
    }
    this.entries.set(key, entry);
  }

  delete(key) {
    const entry = this.entries.get(key);
    if (!entry) return;
    this.entries.delete(key);
    for (const regionKey of entry.regions) {
      const region = this.regions.get(regionKey);
      region.delete(key);
      if (!region.size) this.regions.delete(regionKey);
    }
  }

  /** 建物を置いた。採掘機なら下の鉱床を候補から外す */
  addBuilding(building) {
    const def = this.data.buildings.get(building.typeId);
    if (building.nodeId) {
      this.minerByNode.set(building.nodeId, building.id);
      this.delete(`n:${building.nodeId}`);
    }
    if (def.kind === 'belt') this.addBelt(def, building);
    if (!isTargetableBuilding(def)) return;
    const size = rotatedSize(def.size, building.rotation);
    // 端末がエリアの外にある物（巨大Hubのチャレンジ）は、端末のマスまで広げる
    const at = interactionRect(def, building);
    this.add(`b:${building.id}`, 'building', building, Math.min(building.x, at.x), Math.min(building.z, at.z), Math.max(building.x + size.width, at.x + at.width), Math.max(building.z + size.depth, at.z + at.depth));
  }

  /** 建物が無くなった。採掘機なら下の鉱床（node）を候補に戻す */
  removeBuilding(building, node = null) {
    this.delete(`b:${building.id}`);
    this.deleteBelt(building);
    if (building.nodeId && this.minerByNode.get(building.nodeId) === building.id) {
      this.minerByNode.delete(building.nodeId);
      if (node) this.addNode(node);
    }
  }

  addBelt(def, building) {
    this.deleteBelt(building);
    const cells = new Set(buildingCells(def, building).map((cell) => `${cell.x},${cell.z}`));
    for (const cell of cells) {
      if (!this.beltsAt.has(cell)) this.beltsAt.set(cell, new Set());
      this.beltsAt.get(cell).add(building);
    }
    this.beltCells.set(building.id, cells);
  }

  deleteBelt(building) {
    for (const cell of this.beltCells.get(building.id) ?? []) {
      const belts = this.beltsAt.get(cell);
      belts.delete(building);
      if (!belts.size) this.beltsAt.delete(cell);
    }
    this.beltCells.delete(building.id);
  }

  /** (x, z) から reach マス以内のマスを通るベルト。{ belt, distance（マスの端まで）, cell } を近い順に */
  beltsNear(x, z, reach) {
    const found = [];
    for (let cx = Math.floor(x - reach); cx <= Math.floor(x + reach); cx += 1) {
      for (let cz = Math.floor(z - reach); cz <= Math.floor(z + reach); cz += 1) {
        const belts = this.beltsAt.get(`${cx},${cz}`);
        if (!belts) continue;
        const distance = Math.hypot(Math.max(cx - x, 0, x - (cx + 1)), Math.max(cz - z, 0, z - (cz + 1)));
        if (distance <= reach) for (const belt of belts) found.push({ belt, distance, cell: { x: cx, z: cz } });
      }
    }
    return found.sort((a, b) => a.distance - b.distance);
  }

  /** 鉱床ができた。採掘機が乗っている鉱床と、手で掘れない水源・原油源は登録しない */
  addNode(node) {
    if (this.minerByNode.has(node.id) || this.data.items.get(node.resource)?.category === 'fluid') return;
    this.add(`n:${node.id}`, 'node', node, node.x, node.z, node.x + 2, node.z + 2);
  }

  addTree(tree) {
    this.add(`n:${tree.id}`, 'tree', tree, tree.x, tree.z, tree.x + 1, tree.z + 1);
  }

  /** 木が無くなった・チャンクが捨てられた（作り直された同じIDの別の木は消さない） */
  removeTree(tree) {
    if (this.entries.get(`n:${tree.id}`)?.ref === tree) this.delete(`n:${tree.id}`);
  }

  /** 鉱床を全部登録し直す */
  resetNodes(nodes) {
    this.deleteKind('node');
    for (const node of nodes) this.addNode(node);
  }

  /** 木を全部登録し直す（切った木は除く） */
  resetTrees(trees, cutTrees) {
    this.deleteKind('tree');
    for (const tree of trees) if (!cutTrees.has(tree.id)) this.addTree(tree);
  }

  deleteKind(kind) {
    for (const entry of [...this.entries.values()]) if (entry.kind === kind) this.delete(entry.key);
  }

  /* ---------------- 問い合わせ ---------------- */

  /** (x, z) から reach マス以内に届く区画の登録データ（登録順、木どうしは座標順）。距離の判定は呼ぶ側で行う */
  near(x, z, reach) {
    const found = new Set();
    // 建物の端がちょうど区画の境目にあるときも拾えるよう、わずかに広げる
    const r = reach + 0.01;
    for (let rx = regionOf(x - r); rx <= regionOf(x + r); rx += 1) {
      for (let rz = regionOf(z - r); rz <= regionOf(z + r); rz += 1) {
        const region = this.regions.get(`${rx},${rz}`);
        if (region) for (const entry of region.values()) found.add(entry);
      }
    }
    const trees = [...found].filter((entry) => entry.kind === 'tree').sort((a, b) => a.ref.x - b.ref.x || a.ref.z - b.ref.z);
    const others = [...found].filter((entry) => entry.kind !== 'tree').sort((a, b) => a.order - b.order);
    return [...others, ...trees];
  }
}
