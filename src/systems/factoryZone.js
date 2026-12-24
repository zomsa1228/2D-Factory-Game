/**
 * factoryZone.js
 * 敵が入らない「工場の範囲」（仕様 #776）。
 *
 * - 機械・倉庫・発電・駅・Hub・拠点端末のまわり radius マスと、bridge マス以内にある設備どうしの間を塗りつぶした範囲。
 * - 地上と洞窟の中は別々に数える（inCave）。洞窟の中は設備のまわりだけで、間は塗りつぶさない。
 * - 線路・道・電線・ベルト・土台・壁は数えない。
 * - 設備は BUCKET マスの升ごとに1つの四角へまとめておき（大きな工場でも数が増えない）、
 *   聞かれた所だけを計算して覚えておく。設備を建てる・壊すと計算し直す。
 */
import { buildingCells } from './shapes.js';

const ZONE_KINDS = new Set([
  'miner', 'processor', 'fluid_extractor', // 機械
  'storage', 'container', 'fluid_tank', 'cloud_io', 'cloud_terminal', // 倉庫
  'generator', 'battery', // 発電
  'station', 'cargo_platform', 'truck_terminal', // 駅
  'hub', 'hub_facility', 'space_elevator', // Hub
  'base_terminal', // 拠点端末
]);
/** 種類は倉庫でも、工場の設備ではない物（倒れたときの落とし物ボックス・課題の受け取り箱） */
const NOT_FACTORY = new Set(['death_crate', 'challenge_box']);

const BUCKET = 8;
/** 答えを覚えておく細かさ（マス） */
const ANSWER = 2;

/** 四角どうしの、いちばん近い点の組 */
function nearestPoints(a, b) {
  const axis = (a0, a1, b0, b1) => {
    if (a1 < b0) return [a1, b0];
    if (b1 < a0) return [a0, b1];
    const middle = (Math.max(a0, b0) + Math.min(a1, b1)) / 2;
    return [middle, middle];
  };
  const [ax, bx] = axis(a.x0, a.x1, b.x0, b.x1);
  const [az, bz] = axis(a.z0, a.z1, b.z0, b.z1);
  return { ax, az, bx, bz };
}

function distanceToRect(rect, x, z) {
  return Math.hypot(Math.max(rect.x0 - x, 0, x - rect.x1), Math.max(rect.z0 - z, 0, z - rect.z1));
}

function distanceToSegment({ ax, az, bx, bz }, x, z) {
  const dx = bx - ax;
  const dz = bz - az;
  const length2 = dx * dx + dz * dz;
  const t = length2 ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / length2)) : 0;
  return Math.hypot(ax + dx * t - x, az + dz * t - z);
}

export class FactoryZone {
  /**
   * @param {{radius:number, bridge:number}} config
   * @param {boolean} inCave true なら洞窟の中の設備だけ、false なら地上の設備だけで範囲を作る
   */
  constructor(game, config, inCave = false) {
    this.inCave = inCave;
    this.game = game;
    this.config = config;
    this.dirty = true;
    this.version = 0;
    this.rects = new Map();
    this.answers = new Map();
    const touch = (building) => { if (this.counts(building?.building ?? building)) this.dirty = true; };
    game.events.on('building:placed', touch);
    game.events.on('building:removed', touch);
  }

  /** 範囲を作る設備か */
  counts(building) {
    const def = building && this.game.data.buildings.get(building.typeId);
    if (!def || !ZONE_KINDS.has(def.kind) || NOT_FACTORY.has(def.id)) return false;
    return Boolean(this.game.factory.caveUnder(building.x, building.y ?? 0, building.z)) === this.inCave;
  }

  rebuild() {
    this.dirty = false;
    this.version += 1;
    this.rects.clear();
    this.answers.clear();
    for (const building of this.game.factory.buildings.values()) {
      if (!this.counts(building)) continue;
      for (const { x, z } of buildingCells(this.game.data.buildings.get(building.typeId), building)) {
        const key = `${Math.floor(x / BUCKET)},${Math.floor(z / BUCKET)}`;
        const rect = this.rects.get(key);
        if (!rect) this.rects.set(key, { x0: x, z0: z, x1: x + 1, z1: z + 1 });
        else {
          rect.x0 = Math.min(rect.x0, x);
          rect.z0 = Math.min(rect.z0, z);
          rect.x1 = Math.max(rect.x1, x + 1);
          rect.z1 = Math.max(rect.z1, z + 1);
        }
      }
    }
  }

  contains(x, z) {
    if (this.dirty) this.rebuild();
    if (!this.rects.size) return false;
    const key = `${Math.floor(x / ANSWER)},${Math.floor(z / ANSWER)}`;
    let answer = this.answers.get(key);
    if (answer === undefined) {
      answer = this.compute((Math.floor(x / ANSWER) + 0.5) * ANSWER, (Math.floor(z / ANSWER) + 0.5) * ANSWER);
      if (this.answers.size > 20000) this.answers.clear();
      this.answers.set(key, answer);
    }
    return answer;
  }

  compute(x, z) {
    const { radius, bridge } = this.config;
    // 2つの設備の間に入るなら、近い方の設備までは必ずこの距離以内
    const reach = Math.hypot(bridge / 2, radius);
    const near = [];
    const others = [];
    for (const rect of this.rects.values()) {
      const distance = distanceToRect(rect, x, z);
      if (distance <= radius) return true;
      if (distance <= reach) near.push(rect);
      if (distance <= reach + bridge) others.push(rect);
    }
    for (const a of near) {
      for (const b of others) {
        if (a === b) continue;
        const gap = nearestPoints(a, b);
        if (Math.hypot(gap.bx - gap.ax, gap.bz - gap.az) <= bridge && distanceToSegment(gap, x, z) <= radius) return true;
      }
    }
    return false;
  }
}
