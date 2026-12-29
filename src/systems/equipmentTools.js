/*
 * 戦闘以外の装備: オブジェクトスキャナーと起爆装置
 *
 * オブジェクトスキャナー
 * - 探すものの種類を選ぶと、いちばん近いものの方向と距離を画面に出し続ける（ピッという音は近いほど速い）
 * - 種類: 止まっている設備（物流の詰まりや材料不足を探す）／未使用の鉱床／木／車両・列車／練習用の標的
 * - ソナー（資源の調査）と違い、時間はかからない代わりに、1種類の1か所だけを指す
 *
 * 起爆装置
 * - 短く押す: 狙った所に爆薬を置く（最大 maxCharges 個。射程 range）
 * - 長押し（holdSeconds 以上）: 置いた爆薬をすべて起爆する
 * - 爆発の範囲（radius）の木を倒し（木材は半分だけ戻る）、標的にダメージを与える。設備は壊さない
 */
import { guideText } from '../ui/inputGuide.js';

/** スキャナーで探せるものの種類 */
export const SCAN_KINDS = [
  { id: 'stalled', label: '止まっている設備', hint: '材料が来ない・搬出先が満杯・電気がない設備。物流の改善点を探すのに使います' },
  { id: 'node', label: '未使用の鉱床', hint: 'まだ採掘機を置いていない鉱床' },
  { id: 'tree', label: '木', hint: '木材が取れる木' },
  { id: 'vehicle', label: '車両・列車', hint: 'トラックと列車' },
  { id: 'target', label: '練習用の標的', hint: '武器の試し打ち用の標的' },
];

/** 倒した木の木材を持ち物へ入れ、入りきらない分は木のあった所に落とす（消さない）。取れた数（落とした分も）を返す */
export function gainWood(game, amount, tree) {
  const added = game.inventory.add('wood', amount);
  if (added >= amount) return added;
  return amount - game.farm.dropItem(tree.x, tree.z, 'wood', amount - added);
}

const MACHINE_KINDS = new Set(['processor', 'miner', 'generator', 'fluid_extractor', 'refinery']);

export class ObjectScanner {
  constructor(game) {
    this.game = game;
    this.kind = null;
    this.result = null; // { x, y, z, name, distance }
    this.count = 0;
    this.timer = 0;
    this.beepTimer = 0;
  }

  setKind(kind) {
    this.kind = kind;
    this.timer = 0;
    this.result = null;
  }

  stop() {
    this.setKind(null);
  }

  labelOf(kind = this.kind) {
    return SCAN_KINDS.find((entry) => entry.id === kind)?.label ?? '';
  }

  /** 種類ごとの候補（{ x, y, z, name }）。止まっている設備は「動くはずなのに止まっている」ものだけ */
  candidates(kind) {
    const { factory, data } = this.game;
    const list = [];
    if (kind === 'stalled') {
      for (const building of factory.buildings.values()) {
        const def = data.buildings.get(building.typeId);
        if (!def || !MACHINE_KINDS.has(def.kind) || building.running || building.starting) continue;
        if (def.kind === 'generator' && (building.generating ?? 0) > 0) continue;
        const width = def.size?.width ?? 1;
        const depth = def.size?.depth ?? 1;
        list.push({ x: building.x + width / 2, y: (building.y ?? 0) + (def.size?.height ?? 1), z: building.z + depth / 2, name: def.name });
      }
    } else if (kind === 'node') {
      const used = new Set();
      for (const building of factory.buildings.values()) if (building.nodeId) used.add(building.nodeId);
      for (const node of factory.resourceNodes.values()) {
        if (used.has(node.id) || node.revealed === false) continue;
        list.push({ x: node.x + 0.5, y: factory.groundLevel(node.x, node.z) + 0.6, z: node.z + 0.5, name: `${data.itemName(node.resource)}の鉱床` });
      }
    } else if (kind === 'tree') {
      for (const tree of this.game.trees.values()) {
        if (this.game.cutTrees.has(tree.id)) continue;
        list.push({ x: tree.x + 0.5, y: factory.groundLevel(tree.x, tree.z) + 2, z: tree.z + 0.5, name: '木' });
      }
    } else if (kind === 'vehicle') {
      for (const vehicle of this.game.vehicles.vehicles.values()) list.push({ x: vehicle.x, y: (vehicle.y ?? 0) + 1.4, z: vehicle.z, name: vehicle.name ?? 'トラック' });
      for (const train of this.game.rail.trains.values()) {
        const pose = this.game.rail.carPose(train, 0);
        if (pose) list.push({ x: pose.x, y: (pose.y ?? 0) + 2, z: pose.z, name: train.name ?? '列車' });
      }
    } else if (kind === 'target') {
      for (const target of this.game.combat.targets()) if (target.building) list.push({ x: target.center.x, y: target.center.y + 0.6, z: target.center.z, name: '練習用の標的' });
    }
    return list;
  }

  /** 毎フレーム: 0.4秒ごとにいちばん近いものを探し直す。近いほど速くピッと鳴らす */
  update(deltaSeconds, range) {
    if (!this.kind) return;
    const player = this.game.player.position;
    this.timer -= deltaSeconds;
    if (this.timer <= 0) {
      this.timer = 0.4;
      let best = null;
      const list = this.candidates(this.kind);
      this.count = list.length;
      for (const candidate of list) {
        const distance = Math.hypot(candidate.x - player.x, candidate.z - player.z);
        if (distance <= range && (!best || distance < best.distance)) best = { ...candidate, distance };
      }
      this.result = best;
    }
    if (this.result) {
      this.result.distance = Math.hypot(this.result.x - player.x, this.result.z - player.z);
      this.beepTimer -= deltaSeconds;
      if (this.beepTimer <= 0) {
        this.beepTimer = Math.min(1.6, Math.max(0.22, this.result.distance / 30));
        this.game.audio?.play('hover', { volume: 1.6 });
      }
    }
  }
}

export class Detonator {
  constructor(game) {
    this.game = game;
    this.charges = []; // { x, y, z, visual }
  }

  /** 爆薬を置く。置けなければ理由を返す */
  place(aim, equip) {
    const { player, factory, renderer } = this.game;
    if (this.charges.length >= (equip.maxCharges ?? 3)) return { ok: false, reason: `爆薬は${equip.maxCharges ?? 3}個までです。${guideText('{attack} の長押しで起爆します')}` };
    const position = player.position;
    let dx = aim.x - position.x;
    let dz = aim.z - position.z;
    const distance = Math.hypot(dx, dz);
    const range = equip.range ?? 12;
    if (distance > range) {
      dx *= range / distance;
      dz *= range / distance;
    }
    const x = position.x + dx;
    const z = position.z + dz;
    const y = factory.floorBelow(x, z, position.y + 1); // 洞窟の中では洞窟の床
    const visual = renderer.effects.addCharge(x, y, z);
    this.charges.push({ x, y, z, visual });
    this.game.audio?.play('chargeSet', { at: { x, z } });
    return { ok: true, count: this.charges.length };
  }

  /** 置いた爆薬をすべて起爆する */
  detonate(equip, tick) {
    if (!this.charges.length) return { ok: false, reason: '爆薬が置かれていません。短く押して置きます' };
    const game = this.game;
    const radius = equip.radius ?? 3.5;
    let trees = 0;
    let wood = 0;
    let hits = 0;
    for (const charge of this.charges) {
      charge.visual.dispose();
      game.renderer.effects.explosion(charge.x, charge.y, charge.z, radius);
      game.audio?.play('explosion', { at: charge, range: 60 });
      game.enemies.hearExplosion(charge);
      for (const target of game.combat.targets()) {
        const distance = Math.hypot(target.center.x - charge.x, target.center.z - charge.z);
        if (distance <= radius + target.radius) {
          game.combat.damage(target, Math.round(equip.damage * (1 - 0.5 * Math.min(1, distance / radius))), tick);
          hits += 1;
        }
      }
      if (game.caveExplorer.field?.cellUnder(charge.x, charge.y, charge.z)) continue; // 洞窟の中の爆発は、上の山の木に届かない
      for (const tree of game.trees.values()) {
        if (game.cutTrees.has(tree.id)) continue;
        if (Math.hypot(tree.x + 0.5 - charge.x, tree.z + 0.5 - charge.z) > radius) continue;
        const gained = Math.floor((tree.wood ?? 0) / 2);
        if (gained > 0) wood += gainWood(game, gained, tree);
        game.cutTree(tree.id);
        trees += 1;
      }
    }
    const count = this.charges.length;
    this.charges = [];
    game.cameraRig.shake(1.6);
    return { ok: true, count, trees, wood, hits };
  }

  update(deltaSeconds) {
    for (const charge of this.charges) charge.visual.update(deltaSeconds);
  }

  clear() {
    for (const charge of this.charges) charge.visual.dispose();
    this.charges = [];
  }
}

/**
 * 石除去爆弾（2026-12-16 仕様「石は爆弾で除去できる」「黒色火薬で作る」「半径5マスのグリッド円形」）
 *
 * - 使い切り。使うと目の前（3マス先）に置き、fuseSeconds 秒後に爆発する
 * - 爆心のマスから半径 radius マス（マスの中心どうしの距離）の円の中の岩を消し、石灰岩を少し落とす。木も倒す（木材は半分）
 * - 設備・鉱床・地形は壊さない
 */
export class RockBombs {
  constructor(game) {
    this.game = game;
    this.bombs = []; // { cx, cz, x, y, z, timer, equip, visual }
  }

  /** 置く。置いたら true */
  place(equip, aim) {
    const { factory, renderer } = this.game;
    const cx = Math.floor(aim.x);
    const cz = Math.floor(aim.z);
    const x = cx + 0.5;
    const z = cz + 0.5;
    const y = factory.floorBelow(x, z, this.game.player.position.y + 1); // 洞窟の中では洞窟の床
    const visual = renderer.effects.addCharge(x, y, z);
    this.bombs.push({ cx, cz, x, y, z, timer: equip.fuseSeconds ?? 3, equip, visual });
    this.game.audio?.play('chargeSet', { at: { x, z } });
    return true;
  }

  /** 爆心 (cx, cz) から半径 radius マスの円の中のマス */
  static cellsInRadius(cx, cz, radius) {
    const cells = [];
    const r = Math.floor(radius);
    for (let dx = -r; dx <= r; dx += 1) {
      for (let dz = -r; dz <= r; dz += 1) if (dx * dx + dz * dz <= radius * radius) cells.push({ x: cx + dx, z: cz + dz });
    }
    return cells;
  }

  explode(bomb) {
    const game = this.game;
    const radius = bomb.equip.radius ?? 5;
    bomb.visual.dispose();
    game.renderer.effects.explosion(bomb.x, bomb.y, bomb.z, radius);
    game.audio?.play('explosion', { at: bomb, range: 60 });
    game.enemies.hearExplosion(bomb);
    game.cameraRig.shake(1.6);
    let rocks = 0;
    let trees = 0;
    let wood = 0;
    const inCave = Boolean(game.caveExplorer.field?.cellUnder(bomb.x, bomb.y, bomb.z)); // 洞窟の中からは、上の山の岩と木に届かない
    for (const cell of inCave ? [] : RockBombs.cellsInRadius(bomb.cx, bomb.cz, radius)) {
      const info = game.grid.get(cell.x, cell.z);
      const id = info?.refId;
      if (!id) continue;
      if (id.startsWith('rock_')) {
        game.removeRock(id, cell.x, cell.z);
        rocks += 1;
      } else if (id.startsWith('tree_') && !game.cutTrees.has(id)) {
        const tree = game.trees.get(id);
        const gained = Math.floor((tree?.wood ?? 0) / 2);
        if (gained > 0) wood += gainWood(game, gained, tree);
        game.cutTree(id);
        trees += 1;
      }
    }
    const drop = bomb.equip.stonePerRock ?? 2;
    let stone = 0;
    if (rocks && drop > 0) stone = game.inventory.add('limestone', rocks * drop);
    const parts = [];
    if (rocks) parts.push(`岩を${rocks}個どけました${stone ? `（石灰岩+${stone}）` : ''}`);
    if (trees) parts.push(`木を${trees}本倒しました（木材+${wood}）`);
    if (parts.length) game.hud.toast(parts.join('。'), 'good'); // 何も壊していなければ何も出さない（仕様 #833）
  }

  update(deltaSeconds) {
    for (const bomb of [...this.bombs]) {
      bomb.visual.update(deltaSeconds);
      bomb.timer -= deltaSeconds;
      if (bomb.timer > 0) continue;
      this.bombs.splice(this.bombs.indexOf(bomb), 1);
      this.explode(bomb);
    }
  }

  clear() {
    for (const bomb of this.bombs) bomb.visual.dispose();
    this.bombs = [];
  }
}

/** 自分の周り（半径 equip.radius）の刈れる草。持ち物に入らないときは対象にしない（チェーンソーと鎌で共通）。ignoreSpace なら入らない草も数える */
export function grassInRange(game, equip, ignoreSpace = false) {
  const { x, z } = game.player.position;
  const radius = equip.radius ?? 5;
  const list = [];
  for (let gx = Math.floor(x - radius); gx <= x + radius; gx += 1) {
    for (let gz = Math.floor(z - radius); gz <= z + radius; gz += 1) {
      const grass = game.grasses.get(`grass_${gx}_${gz}`);
      if (!grass || Math.hypot(gx + 0.5 - x, gz + 0.5 - z) > radius) continue;
      if (game.canPickGrass(grass) && (ignoreSpace || game.inventory.spaceFor(game.grassItem(grass)) > 0)) list.push(grass);
    }
  }
  return list;
}

/** 周りの草をまとめて刈る（チェーンソーと鎌で共通）。刈った数と、取れた物の数を返す */
export function cutGrassAround(game, equip) {
  let grass = 0;
  const grassItems = {};
  for (const entry of grassInRange(game, equip)) {
    if (!game.pickGrass(entry)) continue;
    const item = game.grassItem(entry);
    grass += 1;
    grassItems[item] = (grassItems[item] ?? 0) + 1;
  }
  return { grass, grassItems };
}

/**
 * チェーンソー（2026-12-03 ユーザー指示「固形バイオ燃料で動き、周辺の木を一括で切る」。2026-12-22 決定で草も一緒に刈る）
 *
 * - 押している間エンジンが回り、cutSeconds 秒ごとに自分の周り（半径 radius）の木をまとめて切り倒す。持ち物に入る分だけ切り、満杯になったら止まる
 * - 燃料は固形バイオ燃料だけ。持ち物から1個ずつ自動で入れ、切っている間 powerMW × 秒 の MJ を使う
 * - 近くに木がない・燃料がないときは動かさない（燃料は減らない）
 * - 燃料の残り（fuelMJ）はセーブする
 */
export class Chainsaw {
  constructor(game) {
    this.game = game;
    this.fuelMJ = 0;
    this.running = false;
    this.progress = 0;
    this.equip = null;
    this.chipTimer = 0;
  }

  /** 燃料1個のエネルギー（バイオマス発電機の燃料表から。無ければ 450MJ） */
  fuelEnergy(equip = this.equip) {
    const item = equip?.fuel ?? 'solid_biofuel';
    const burner = this.game.data.buildings.get('biomass_burner');
    return burner?.fuels?.find((entry) => entry.item === item)?.energyMJ ?? 450;
  }

  /** 燃料の残り（0〜1。入っている1個分に対して）と、持ち物の燃料の数 */
  fuelStatus(equip) {
    const item = equip?.fuel ?? 'solid_biofuel';
    return { level: Math.min(1, this.fuelMJ / this.fuelEnergy(equip)), spare: this.game.inventory.count(item), item };
  }

  /** 半径内のまだ切っていない木 */
  treesInRange(equip) {
    const game = this.game;
    const position = game.player.position;
    const radius = equip.radius ?? 5;
    const list = [];
    for (const tree of game.trees.values()) {
      if (game.cutTrees.has(tree.id)) continue;
      if (Math.hypot(tree.x + 0.5 - position.x, tree.z + 0.5 - position.z) <= radius) list.push(tree);
    }
    return list;
  }

  /** 半径内の摘める草（持ち物に入らない草は数えない。燃料だけ減り続けないように） */
  grassInRange(equip) {
    return grassInRange(this.game, equip);
  }

  hasTargets(equip) {
    return this.treesInRange(equip).length > 0 || this.grassInRange(equip).length > 0;
  }

  /** 燃料を入れる（足りなければ持ち物から1個）。入れられなければ false */
  refuel(equip, need) {
    const item = equip.fuel ?? 'solid_biofuel';
    while (this.fuelMJ < need) {
      if (this.game.inventory.remove(item, 1) < 1) return false;
      this.fuelMJ += this.fuelEnergy(equip);
    }
    return true;
  }

  /** 動かし始める。動かせなければ理由を返す */
  start(equip) {
    if (this.running) return { ok: true };
    if (!this.hasTargets(equip)) return { ok: false }; // 理由も返さない（何も出さない。仕様 #833）
    if (this.game.inventory.spaceFor('wood') <= 0 && !this.grassInRange(equip).length) return { ok: false, reason: '持ち物がいっぱいで木材が入りません' };
    if (this.fuelMJ <= 0 && !this.refuel(equip, 0.001)) {
      return { ok: false, reason: `${this.game.data.itemName(equip.fuel ?? 'solid_biofuel')}がありません（木材→バイオマス→固形バイオ燃料。製作機かクラフトテーブルで作れます）` };
    }
    this.equip = equip;
    this.running = true;
    this.progress = 0;
    this.game.audio?.play('chainsawStart');
    return { ok: true };
  }

  stop() {
    this.running = false;
    this.progress = 0;
  }

  /** 毎フレーム。切り倒したら結果（{ trees, wood }）、燃料切れなら { empty: true } を返す */
  update(deltaSeconds) {
    if (!this.running) return null;
    const equip = this.equip;
    const need = (equip.powerMW ?? 30) * deltaSeconds;
    if (!this.refuel(equip, need)) {
      this.fuelMJ = 0;
      this.stop();
      return { empty: true };
    }
    this.fuelMJ -= need;
    this.progress += deltaSeconds;
    // 刃先から木くずを少し飛ばす（控えめに）
    this.chipTimer -= deltaSeconds;
    if (this.chipTimer <= 0) {
      this.chipTimer = 0.07;
      const tip = this.game.playerModel.muzzle?.();
      if (tip) this.game.renderer.effects.woodChips?.(tip.x, tip.y, tip.z);
    }
    if (this.progress < (equip.cutSeconds ?? 1.4)) return null;
    this.progress = 0;
    const result = this.cut(equip);
    if (!this.hasTargets(equip)) this.stop();
    return result;
  }

  /**
   * 半径内の木と草をまとめて切る。木は持ち物に入る分だけ切り、入りきらない木は木材を残したまま立たせておく（木材を消さない。2026-12-23）
   */
  cut(equip) {
    const game = this.game;
    let trees = 0;
    let wood = 0;
    let full = false;
    for (const tree of this.treesInRange(equip)) {
      const amount = Math.max(0, tree.wood ?? tree.initialWood ?? 0);
      const added = amount > 0 ? game.inventory.add('wood', amount) : 0;
      wood += added;
      if (added < amount) {
        tree.wood = amount - added;
        full = true;
        break;
      }
      const y = game.factory.groundLevel(tree.x, tree.z);
      game.renderer.effects.placeBurst(tree.x + 0.5, y, tree.z + 0.5, 1, 1, true);
      game.cutTree(tree.id);
      trees += 1;
    }
    if (trees) {
      const p = game.player.position;
      game.audio?.play('treeFall', { at: { x: p.x, z: p.z } });
      game.cameraRig.shake(0.35);
    }
    const { grass, grassItems } = cutGrassAround(game, equip);
    if (full) this.stop();
    return { trees, wood, full, grass, grassItems };
  }

  toJSON() {
    return { fuelMJ: Math.round(this.fuelMJ * 100) / 100 };
  }

  loadFrom(saved) {
    this.stop();
    this.fuelMJ = Math.max(0, Number(saved?.fuelMJ) || 0);
  }
}
