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

/** スキャナーで探せるものの種類 */
export const SCAN_KINDS = [
  { id: 'stalled', label: '止まっている設備', hint: '材料が来ない・搬出先が満杯・電気がない設備。物流の改善点を探すのに使います' },
  { id: 'node', label: '未使用の鉱床', hint: 'まだ採掘機を置いていない鉱床' },
  { id: 'tree', label: '木', hint: '木材が取れる木' },
  { id: 'vehicle', label: '車両・列車', hint: 'トラックと列車' },
  { id: 'target', label: '練習用の標的', hint: '武器の試し打ち用の標的' },
  { id: 'lore', label: '記録の反応', hint: 'まだ調べていない記録の在りか（遺跡・残骸など）' },
];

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
    } else if (kind === 'lore') {
      for (const site of this.game.story?.unreadSites() ?? []) list.push({ x: site.x, y: factory.surfaceHeight(site.x, site.z) + 1.5, z: site.z, name: '記録の反応' });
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
      for (const target of this.game.combat.targets()) list.push({ x: target.center.x, y: target.center.y + 0.6, z: target.center.z, name: '練習用の標的' });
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
    if (this.charges.length >= (equip.maxCharges ?? 3)) return { ok: false, reason: `爆薬は${equip.maxCharges ?? 3}個までです。長押しで起爆します` };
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
    const y = factory.groundLevel(Math.floor(x), Math.floor(z));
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
      for (const target of game.combat.targets()) {
        const distance = Math.hypot(target.center.x - charge.x, target.center.z - charge.z);
        if (distance <= radius + target.radius) {
          game.combat.damage(target, Math.round(equip.damage * (1 - 0.5 * Math.min(1, distance / radius))), tick);
          hits += 1;
        }
      }
      for (const tree of game.trees.values()) {
        if (game.cutTrees.has(tree.id)) continue;
        if (Math.hypot(tree.x + 0.5 - charge.x, tree.z + 0.5 - charge.z) > radius) continue;
        const gained = Math.floor((tree.wood ?? 0) / 2);
        if (gained > 0) wood += game.inventory.add('wood', gained);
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
 * チェーンソー（2026-12-03 ユーザー指示「固形バイオ燃料で動き、周辺の木を一括で切る」）
 *
 * - 押している間エンジンが回り、cutSeconds 秒ごとに自分の周り（半径 radius）の木をまとめて切り倒す。木材は全部入る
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
    if (!this.treesInRange(equip).length) return { ok: false, reason: `近く（半径${equip.radius ?? 5}m）に木がありません` };
    if (this.fuelMJ <= 0 && !this.refuel(equip, 0.001)) {
      return { ok: false, reason: `${this.game.data.itemName(equip.fuel ?? 'solid_biofuel')}がありません（木材→バイオマス→固形バイオ燃料。製作機か Hub の作業台で作れます）` };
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
    if (!this.treesInRange(equip).length) this.stop();
    return result;
  }

  /** 半径内の木をまとめて切り倒す */
  cut(equip) {
    const game = this.game;
    let trees = 0;
    let wood = 0;
    let lost = 0;
    for (const tree of this.treesInRange(equip)) {
      const amount = Math.max(0, tree.wood ?? tree.initialWood ?? 0);
      const added = amount > 0 ? game.inventory.add('wood', amount) : 0;
      wood += added;
      lost += amount - added;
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
    return { trees, wood, lost };
  }

  toJSON() {
    return { fuelMJ: Math.round(this.fuelMJ * 100) / 100 };
  }

  loadFrom(saved) {
    this.stop();
    this.fuelMJ = Math.max(0, Number(saved?.fuelMJ) || 0);
  }
}
