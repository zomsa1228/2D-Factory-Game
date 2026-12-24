/**
 * caveExplorer.js
 * 主人公と洞窟（world/caves.js）のかかわり（2.57.0、仕様 #778）。
 *
 * - 今どの洞窟の中にいるか（cave）を毎フレーム決め、離れたカメラでは頭より上の山を隠す。一人称では隠さない。
 * - 入口に近づくと「見つけた」ことにして、マップに印を出す（セーブに残る）。
 * - 地上と洞窟の中は同じ (x, z) に重なるので、道具や「開く」が天井ごしに届かないようにする。
 */
import { buildingCells } from './shapes.js';

/** 入口を見つける距離（マス） */
const FIND_DISTANCE = 24;
/** 床から、切る高さまで（主人公の頭が入る高さ） */
const CUT_ABOVE_FLOOR = 2.3;
const CORRIDOR_CUT = 4;
const CUT_ABOVE_LEVEL = 1.3;

const CHEST = 1; // 攻撃が岩にさえぎられるかを見る高さ（足元から）

export class CaveExplorer {
  constructor(game) {
    this.game = game;
    /** 主人公のいる洞窟（天井のある所。入口の穴はまだ外） */
    this.cave = null;
    /** 見つけた洞窟のID → 入口の場所 */
    this.found = new Map();
    this.cutY = 0;
    this.findTimer = 0;
  }

  get field() {
    return this.game.layout.world?.caves ?? null;
  }

  /** 今いる洞窟を決める（カメラを動かす前に、毎フレーム） */
  update() {
    const { field } = this;
    if (!field) return;
    const { position } = this.game.player;
    const cell = field.cellUnder(position.x, position.y, position.z);
    this.cave = cell ? field.regionCave(Math.floor(position.x), Math.floor(position.z)) : null;
    this.findTimer -= 1;
    if (this.findTimer <= 0) {
      this.findTimer = 20;
      this.findEntrances(position);
    }
  }

  findEntrances(position) {
    for (const { id, entrance } of this.field.cavesNear(position.x, position.z, FIND_DISTANCE)) {
      if (this.found.has(id) || Math.hypot(entrance.x + 0.5 - position.x, entrance.z + 0.5 - position.z) > FIND_DISTANCE) continue;
      this.found.set(id, { x: entrance.x, z: entrance.z });
      this.game.hud.toast('洞窟の入口を見つけました。マップに印を付けました', 'good');
    }
  }

  /** 見つけた入口の一覧（マップの印） */
  foundEntrances() {
    return [...this.found.values()];
  }

  /** 山を切る高さと洞窟の光（昼夜の光を決めたあとに、毎フレーム） */
  updateView(deltaSeconds) {
    const { game, cave } = this;
    const firstPerson = Boolean(game.fpAim?.eyeMode);
    let cut = null;
    if (cave && !firstPerson) {
      const { buildMode } = game;
      let want = Math.max(cave.floorY + CORRIDOR_CUT, game.playerFloor() + CUT_ABOVE_FLOOR);
      // 建築中は、選んだ高さの段まで見せる。縦スライスを入れたら、その段の上で切る
      if (buildMode.active) want = buildMode.sliceOn ? buildMode.sliceTop : Math.max(want, cave.floorY + buildMode.level + CUT_ABOVE_LEVEL);
      // 入った直後はその高さから、坂では床に合わせてなめらかに
      this.cutY = this.cutting ? this.cutY + (want - this.cutY) * (1 - Math.exp(-deltaSeconds * 10)) : want;
      cut = this.cutY;
    }
    this.cutting = cut !== null;
    game.renderer.updateCave(cave, cut, deltaSeconds);
  }

  /** 調べる・採る相手が、主人公と同じ側（地上か洞窟の中か）にあるか */
  canReach(candidate) {
    const { field } = this;
    if (!field) return true;
    // 畑・列車は、印の下の高さで見る
    const { markerPosition: marker } = candidate;
    const spot = marker ? { x: marker.x, y: marker.y - 1.2, z: marker.z } : null;
    const thing = candidate.node ?? candidate.building ?? candidate.vehicle ?? candidate.animal ?? candidate.grass ?? spot;
    if (!thing) return !this.cave;
    const { position } = this.game.player;
    const inside = Boolean(thing.cave) || Boolean(field.cellUnder(thing.x, thing.y ?? this.game.factory.groundLevel(Math.floor(thing.x), Math.floor(thing.z)), thing.z));
    if (!inside) return !this.cave;
    return Boolean(this.cave) || Math.abs(position.y - (thing.y ?? 0)) < 3;
  }

  /** 攻撃が届く相手か。洞窟の中では岩の壁の向こう、地上では洞窟の中の相手に当たらない */
  canHit({ center }) {
    const { field, cave } = this;
    if (!field) return true;
    const inside = Boolean(field.cellUnder(center.x, center.y, center.z));
    if (!cave) return !inside || this.inPit();
    const { position } = this.game.player;
    const from = { x: position.x, y: position.y + CHEST, z: position.z };
    const length = Math.hypot(center.x - from.x, center.y - from.y, center.z - from.z);
    if (length < 0.5) return true;
    const dir = { x: (center.x - from.x) / length, y: (center.y - from.y) / length, z: (center.z - from.z) / length };
    return field.clearDistance(from, dir, length) >= length;
  }

  /** 入口の穴（天井の無い坂）にいるか */
  inPit() {
    const { position } = this.game.player;
    const cell = this.field.cell(Math.floor(position.x), Math.floor(position.z));
    return Boolean(cell?.open) && position.y < cell.ceil;
  }

  /** 洞窟の中で、origin から角度 angle（水平）へ撃った弾が岩に当たるまでの距離。地上では range のまま */
  shotRange(origin, angle, range) {
    return this.cave ? this.field.clearDistance(origin, { x: Math.sin(angle), y: 0, z: Math.cos(angle) }, range) : range;
  }

  toJSON() {
    const entrances = this.field?.toJSON() ?? {};
    return {
      cavesSettled: true, // 洞窟のある版で遊んだワールド。入口の場所はもう動かさない
      ...(Object.keys(entrances).length ? { caveEntrances: entrances } : {}),
      ...(this.found.size ? { foundCaves: [...this.found.keys()] } : {}),
    };
  }

  loadFrom(saved) {
    const { field, game } = this;
    this.cave = null;
    this.found.clear();
    if (!field) return;
    // 地面より下にある物（洞窟の中や入口の坂に建てた物）は、入口とぶつからない
    const above = (cell) => cell.y >= game.layout.world.level(cell.x, cell.z);
    const cells = (saved.factory?.buildings ?? []).flatMap((building) => {
      const def = game.data.buildings.get(building.typeId);
      if (!def || def.kind === 'wire' || def.deathCrate) return [];
      const cells = buildingCells(def, { ...building, y: building.y ?? 0, rotation: building.rotation ?? 0 });
      if (cells.length) return cells.filter(above);
      // 土台・屋根・壁・電柱は立体のマスを持たないので、置いた所の区画で見る
      const tile = def.tile ?? 2;
      return Array.from({ length: tile * tile }, (_, i) => ({ x: Math.floor(building.x) + (i % tile), y: building.y ?? 0, z: Math.floor(building.z) + Math.floor(i / tile) })).filter(above);
    });
    // 入口をずらすのは、洞窟の無い版のセーブを初めて開いたときだけ（入口のそばに建てても、入口は動かない）
    const settled = saved.world?.cavesSettled || saved.world?.foundCaves?.length;
    const changed = field.applySaved(saved.world?.caveEntrances, settled ? [] : cells);
    if (changed.length) {
      game.layout.world.dropChunksAt(changed);
      game.renderer.terrainStreamer.rebuildNear();
      game.renderer.caves.clear();
      game.renderer.refreshDecorations(true);
    }
    for (const id of saved.world?.foundCaves ?? []) {
      const match = /^cave_(-?\d+)_(-?\d+)$/.exec(id);
      const cave = match ? field.caveOfRegion(Number(match[1]), Number(match[2])) : null;
      if (cave) this.found.set(id, { x: cave.entrance.x, z: cave.entrance.z });
    }
  }
}
