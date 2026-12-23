/**
 * weaponModels.js — 手に持つ武器のモデルを作る（キャラが持つ・一人称の手前の両方。2026-12-10 銃とサイトの置き換え）。
 * - 銃（equip.model あり）は gunGlb.js の GLB。まだ読み込んでいない間は itemModels の手作りモデル（種類の近い物）で描く。
 * - 付けたアタッチメント（サイト・マズル・アンダーバレル）も銃に載せて見せる。サイトを付けた RSR-1 は付属のスコープを外す。
 * - モデルの metadata.weaponSpec に持ち方（握り・先台・床尾・銃口・弾倉・ボルトの位置など）を入れて返す。heroWeapons と
 *   firstPersonAim はこれで手と銃を合わせる。
 */
import { buildItemModel } from './itemModels.js';
import { GunGlbLibrary, ArsenalPartLibrary } from './gunGlb.js';
import { WEAPON_SPECS } from './hero/heroWeapons.js';

const { Vector3 } = BABYLON;
const arr = (v) => [v.x, v.y, v.z];
/** 反動で跳ねる強さ（キャラの動き） */
const RECOIL = { ar: 0.4, bullpup: 0.4, carbine: 0.35, heavy_ar: 0.6, smg: 0.3, mp: 0.35, lmg: 0.5, sniper: 1.1, bolt: 1.1, rifle: 1.2, lever: 0.9, shotgun: 1.2, pistol: 0.7, revolver: 1.1 };
/** 手作りモデルのときの元のモデル（種類の近い物） */
const FALLBACK = { sniper: 'pistol', bolt: 'pistol', rifle: 'pistol', lever: 'pistol', shotgun: 'shotgun' };

let serial = 0;
/** 1発ずつ込める装填方式 */
export const PER_ROUND = new Set(['tube_pump', 'tube_semi', 'cylinder', 'gate', 'lever', 'single']);

export function gunLibrary(game) {
  if (!game.gunModels) {
    game.gunModels = new GunGlbLibrary(game.scene);
    // 銃の画質（テクスチャ 256 / 512 / 1024px）は端末で選ぶ: スマホ・タブレット（触れる画面で画面が小さい）は 256、
    // 画面の細かいPC（短い辺が1440px以上）は 1024、ほかは 512。1024 の素材が入っていない間は 512 で出る（gunGlb.js の textureUrl）
    const short = Math.min(screen.width, screen.height);
    const touch = (navigator.maxTouchPoints ?? 0) > 0;
    const fine = !touch && short * (window.devicePixelRatio || 1) >= 1440;
    game.gunModels.setTextureSize(touch && short < 820 ? 256 : fine ? 1024 : 512);
  }
  return game.gunModels;
}

/** 武器として手に持てるアイテムか（剣・弓・チェーンソーなど、銃） */
export function isHeldWeapon(game, itemId) {
  if (!itemId) return false;
  return Boolean(WEAPON_SPECS[itemId] || game.data.items.get(itemId)?.equip?.gunClass);
}

/** 持っている武器のモデルを作り直すかの目印（銃の読み込み・付け替えで変わる） */
export function weaponModelKey(game, itemId) {
  if (!itemId) return '';
  const equip = game.data.items.get(itemId)?.equip;
  if (!equip?.gunClass) return itemId;
  const lib = gunLibrary(game);
  return `${itemId}|${lib.version}|${game.gunParts?.version ?? 0}|${JSON.stringify(game.gunsmith.loadout(itemId))}`;
}

/** 銃の持ち方（モデルの点から） */
function gunSpec(equip, points, muzzleExtra = 0) {
  const handgun = Boolean(equip.handgun);
  const muzzle = points.muzzle.add(new Vector3(0, 0, muzzleExtra));
  const mid = points.butt.add(muzzle).scale(0.5);
  return {
    kind: 'gun',
    scale: 1,
    pose: handgun ? 'handgun' : 'rifle',
    grip: [0, 0, 0],
    fore: handgun ? [0.0, -0.035, -0.01] : arr(points.fore),
    butt: handgun ? [0, -0.02, -0.42] : arr(points.butt),
    muzzle: arr(muzzle),
    bolt: arr(points.bolt.add(new Vector3(0.025, 0, 0))),
    mag: arr(points.mag),
    rail: arr(points.rail),
    clipGuide: arr(points.rail),
    recoil: RECOIL[equip.gunClass] ?? 0.6,
    back: handgun ? { center: arr(mid), dir: [-0.2, -0.98, 0] } : { center: arr(mid), dir: [-0.4, -0.92, 0] },
    style: equip.reloadStyle,
    boltAction: Boolean(equip.boltAction),
    pumpAction: Boolean(equip.pumpAction),
    perRound: PER_ROUND.has(equip.reloadStyle),
    handgun,
    gunClass: equip.gunClass,
  };
}

/**
 * 手に持つ武器のモデル。銃以外は itemModels のまま
 * @returns {BABYLON.TransformNode|BABYLON.Mesh}
 */
export function buildWeaponModel(game, itemId) {
  const item = game.data.items.get(itemId);
  const equip = item?.equip;
  if (!equip?.gunClass) return buildItemModel(game.scene, game.data, itemId);
  const lib = gunLibrary(game);
  const eff = game.gunsmith?.apply(itemId, equip) ?? equip;
  if (lib.ensure(equip.model)) {
    serial += 1;
    const root = lib.instantiate(equip.model, `${itemId}_${serial}`, { tint: equip.tint });
    const gun = root.metadata.gun;
    const extra = attachParts(game, root, gun, eff, equip, itemId);
    root.metadata.weaponSpec = gunSpec(equip, gun.points, extra);
    return root;
  }
  // 手作りモデル（読み込み中）: 種類の近い元のモデルと、その持ち方
  const base = FALLBACK[equip.gunClass] ?? 'rifle';
  const mesh = buildItemModel(game.scene, game.data, base);
  const spec = WEAPON_SPECS[base];
  mesh.metadata = { ...(mesh.metadata ?? {}), weaponSpec: { ...spec, scale: spec.scale * (equip.handgun ? 0.6 : 1), pose: equip.handgun ? 'handgun' : undefined, style: equip.reloadStyle, boltAction: Boolean(equip.boltAction), pumpAction: Boolean(equip.pumpAction), perRound: PER_ROUND.has(equip.reloadStyle) } };
  return mesh;
}

/** アタッチメント・マズルフラッシュ・弾のパックのモデル */
export function partLibrary(game) {
  game.gunParts ??= new ArsenalPartLibrary(game.scene);
  return game.gunParts;
}

/**
 * 付けたアタッチメントを銃に載せる（パックのモデル。読み込むまでは手作りの物）。マズルを付けたら銃口が伸びる分（m）を返す
 * - サイト: Socket_Optic（無い銃は機関部の上に載せ、照門・照星と重ならない所へ動かす）。拳銃のドットサイトは小さい物
 * - マズル: 銃口。バレル（銃剣）: 銃口の下。アンダーバレル: 先台の下（レーザー・ライトは右横）
 * - Mod: ドラムマガジンはマガジンの部品に付け、元のマガジンは隠す（装填の動きで一緒に動く）。チークライザーは床尾の上
 */
function attachParts(game, root, gun, eff, equip, itemId) {
  const scene = game.scene;
  const parts = partLibrary(game);
  const points = gun.points;
  const handgun = Boolean(equip.handgun);
  let muzzleExtra = 0;
  const ids = game.gunsmith?.loadout(itemId) ?? {};
  const modelOf = (id) => game.data.items.get(id)?.attachment?.model ?? null;
  /** パックのモデル（無ければ手作り）を銃の座標の at に置く。yaw = 銃と同じ向きにそろえる */
  const place = (attId, at, { model = modelOf(attId), parent = root, scale = 1 } = {}) => {
    let node = model ? parts.instantiate('att', model, `${attId}_${serial}`) : null;
    if (node) {
      node.rotation.y = gun.yaw ?? 0;
    } else {
      node = buildItemModel(scene, game.data, attId);
      node.scaling.setAll((handgun ? 0.6 : 1) * scale);
    }
    node.parent = parent;
    node.position.copyFrom(at);
    if (model && scale !== 1) node.scaling.setAll(scale);
    node.isPickable = false;
    return node;
  };
  const box = (node) => {
    node.computeWorldMatrix(true);
    for (const n of node.getDescendants(false)) n.computeWorldMatrix?.(true);
    const inv = BABYLON.Matrix.Invert(root.getWorldMatrix());
    const b = node.getHierarchyBoundingVectors(true);
    const a = Vector3.TransformCoordinates(b.min, inv);
    const c = Vector3.TransformCoordinates(b.max, inv);
    return { min: Vector3.Minimize(a, c), max: Vector3.Maximize(a, c) };
  };
  root.computeWorldMatrix(true);
  if (eff.sightId && !gun.hasScope) {
    let model = modelOf(eff.sightId);
    if (handgun && eff.sightType === 'window') model = 'opt_pistol_micro_rds';
    const sight = place(eff.sightId, points.rail, { model });
    sight.metadata = { ...(sight.metadata ?? {}), sightPart: true }; // 一人称で覗く位置とサイトの絵を合わせる目印
    if (!gun.info?.sockets?.includes('Socket_Optic')) fitSightOnGun(root, sight, points);
  }
  const muzzle = ids.muzzle?.[0];
  if (muzzle) {
    const node = place(muzzle, points.muzzle);
    const b = box(node);
    muzzleExtra = Math.max(0, b.max.z - points.muzzle.z);
  }
  const barrel = ids.barrel?.[0];
  if (barrel && modelOf(barrel)) {
    const y = gun.profile?.bottom(points.muzzle.z - 0.06, points.muzzle.z);
    place(barrel, new Vector3(0, Number.isFinite(y) ? y : points.muzzle.y - 0.02, points.muzzle.z - 0.12));
  }
  const under = ids.underbarrel?.[0];
  if (under) {
    const z = points.fore.z;
    const low = gun.profile?.bottom(z - 0.02, z + 0.02);
    const y = Number.isFinite(low) ? low : points.fore.y - 0.02;
    if (/^under_/.test(under)) {
      // レーザー・ライトは先台の右横
      const half = (gun.size?.x ?? 0.05) / 2;
      place(under, new Vector3(half * 0.8, points.fore.y, z + 0.04));
    } else {
      const stubby = game.data.items.get(under)?.attachment?.family === 'stubby';
      const node = place(under, new Vector3(0, y, z), { scale: 1 });
      if (stubby) node.scaling.y *= 0.6;
    }
  }
  const mod = ids.mod?.[0];
  if (mod && !handgun) {
    const model = modelOf(mod);
    if (/^mod_(drum|ak_drum|quick)/.test(mod) && gun.parts?.mag) {
      // ドラム・クイックマガジン: 元のマガジンの部品に付け、元の形は隠す
      const magNode = gun.parts.mag;
      for (const m of [magNode, ...magNode.getDescendants(false)]) if (m.getTotalVertices?.() > 0 && !/Ammo_Visible/.test(m.metadata?.gunPartName ?? '')) m.isVisible = false;
      const node = parts.instantiate('att', model, `${mod}_${serial}`);
      if (node) {
        node.parent = root;
        node.rotation.y = gun.yaw ?? 0;
        node.position.copyFrom(points.mag);
        node.computeWorldMatrix(true);
        node.setParent(magNode);
      }
    } else if (mod === 'mod_cheek_riser') {
      const z = points.butt.z + 0.12;
      const top = gun.profile?.top(z - 0.03, z + 0.03);
      place(mod, new Vector3(0, Number.isFinite(top) ? top : 0.05, z));
    }
  }
  return muzzleExtra;
}

/**
 * 付けたサイトを銃の形と元のアイアンサイトに重ならない所へ動かす（2026-12-10 ユーザー「照準器も武器の形やデフォルトで
 * ついてるアイアンサイトに干渉しない見た目であるべき」）。
 * - 前後: 元の照門・照星（モデルの物）と重ならないよう、その間（照門が前寄りの AK などは照門の後ろ）に収める
 * - 高さ: サイトの下の面を、その前後の範囲で一番高い銃の上面に載せる（めり込まない）
 */
function fitSightOnGun(root, sight, points) {
  const gun = root.metadata?.gun;
  const profile = gun?.profile;
  if (!profile) return;
  const box = () => {
    sight.computeWorldMatrix(true);
    for (const n of sight.getDescendants(false)) n.computeWorldMatrix?.(true);
    return sight.getHierarchyBoundingVectors(true);
  };
  let b = box();
  const length = b.max.z - b.min.z;
  const irons = gun.irons;
  const gap = 0.006;
  if (irons) {
    const solid = (part) => part && part[2] === 'model';
    let lo = solid(irons.rear) ? irons.rear[0] + gap : -Infinity;
    let hi = solid(irons.front) ? irons.front[0] - gap : Infinity;
    // 照門より後ろにレールがある銃（AK の機関部の上）は照門の後ろに収める
    if (solid(irons.rear) && points.rail.z < irons.rear[0]) {
      hi = irons.rear[0] - gap;
      lo = -Infinity;
    }
    let z0 = b.min.z;
    if (z0 + length > hi) z0 = hi - length;
    if (z0 < lo) z0 = lo;
    sight.position.z += z0 - b.min.z;
    b = box();
  }
  // 左右: 銃の中心線（照星の真上。モデルの中心が左右にずれている銃があるため）
  if (irons && profile.topX) {
    const fz = irons.front[0];
    sight.position.x += profile.topX(fz - 0.004, fz + 0.004) - (b.min.x + b.max.x) / 2;
    b = box();
  }
  const top = profile.top(b.min.z, b.max.z);
  if (Number.isFinite(top)) {
    sight.position.y += top + 0.001 - b.min.y;
  }
}
