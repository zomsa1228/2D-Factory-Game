/**
 * weaponModels.js — 手に持つ武器のモデルを作る（キャラが持つ・一人称の手前の両方。2026-12-10 銃とサイトの置き換え）。
 * - 銃（equip.model あり）は gunGlb.js の GLB。まだ読み込んでいない間は itemModels の手作りモデル（種類の近い物）で描く。
 * - 付けたアタッチメント（サイト・マズル・アンダーバレル）も銃に載せて見せる。サイトを付けた RSR-1 は付属のスコープを外す。
 * - モデルの metadata.weaponSpec に持ち方（握り・先台・床尾・銃口・弾倉・ボルトの位置など）を入れて返す。heroWeapons と
 *   firstPersonAim はこれで手と銃を合わせる。
 */
import { buildItemModel } from './itemModels.js';
import { GunGlbLibrary } from './gunGlb.js';
import { WEAPON_SPECS } from './hero/heroWeapons.js';

const { Vector3 } = BABYLON;
const arr = (v) => [v.x, v.y, v.z];
/** 反動で跳ねる強さ（キャラの動き） */
const RECOIL = { ar: 0.4, br: 0.6, smg: 0.3, dmr: 0.8, sniper: 1.1, shotgun: 1.2, pistol: 0.7, revolver: 1.1 };
/** 手作りモデルのときの元のモデル（種類の近い物） */
const FALLBACK = { sniper: 'pistol', dmr: 'pistol', shotgun: 'shotgun' };

let serial = 0;

export function gunLibrary(game) {
  game.gunModels ??= new GunGlbLibrary(game.scene);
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
  return `${itemId}|${lib.version}|${JSON.stringify(game.gunsmith.loadout(itemId))}`;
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
    perRound: ['tube_pump', 'tube_semi', 'cylinder'].includes(equip.reloadStyle),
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
  if (!lib.ready && !lib.failed) lib.load();
  const eff = game.gunsmith?.apply(itemId, equip) ?? equip;
  if (lib.has(equip.model)) {
    serial += 1;
    const root = lib.instantiate(equip.model, `${itemId}_${serial}`, { hideScope: Boolean(eff.sightId), tint: equip.tint });
    const gun = root.metadata.gun;
    const extra = attachParts(game, root, gun.points, eff, equip, itemId);
    root.metadata.weaponSpec = gunSpec(equip, gun.points, extra);
    return root;
  }
  // 手作りモデル（読み込み中）: 種類の近い元のモデルと、その持ち方
  const base = FALLBACK[equip.gunClass] ?? 'rifle';
  const mesh = buildItemModel(game.scene, game.data, base);
  const spec = WEAPON_SPECS[base];
  mesh.metadata = { ...(mesh.metadata ?? {}), weaponSpec: { ...spec, scale: spec.scale * (equip.handgun ? 0.6 : 1), pose: equip.handgun ? 'handgun' : undefined, style: equip.reloadStyle, boltAction: Boolean(equip.boltAction), pumpAction: Boolean(equip.pumpAction), perRound: ['tube_pump', 'tube_semi', 'cylinder'].includes(equip.reloadStyle) } };
  return mesh;
}

/** 付けたアタッチメントを銃に載せる。マズルを付けたら銃口が伸びる分（m）を返す */
function attachParts(game, root, points, eff, equip, itemId) {
  const scene = game.scene;
  const small = equip.handgun ? 0.6 : 1;
  let muzzleExtra = 0;
  const place = (itemId, at, scale) => {
    const mesh = buildItemModel(scene, game.data, itemId);
    mesh.parent = root;
    mesh.position.copyFrom(at);
    mesh.scaling.setAll(scale);
    mesh.isPickable = false;
    return mesh;
  };
  if (eff.sightId) {
    // サイトはレールの上（モデルの底が 0 なので、少し下げて載せる）
    const sight = place(eff.sightId, points.rail.add(new Vector3(0, -0.012 * small, 0)), (eff.zoom >= 1.5 ? 0.9 : 0.8) * small);
    sight.metadata = { ...(sight.metadata ?? {}), sightPart: true }; // 一人称で覗く位置とサイトの絵を合わせる目印
    fitSightOnGun(root, sight, points);
  }
  const ids = game.gunsmith?.loadout(itemId) ?? {};
  const muzzle = ids.muzzle?.[0];
  if (muzzle) {
    const att = game.data.items.get(muzzle)?.attachment;
    const length = (muzzle === 'muzzle_flash_hider' ? 0.06 : muzzle === 'muzzle_long' ? 0.24 : muzzle === 'muzzle_cqb' ? 0.12 : 0.18) * small;
    const mesh = place(muzzle, points.muzzle.add(new Vector3(0, -0.03 * small, length / 2)), small);
    mesh.scaling.z = length / 0.22;
    if (att) muzzleExtra = length;
  }
  const grip = ids.underbarrel?.[0];
  if (grip && !equip.handgun) {
    place(grip, points.fore.add(new Vector3(0, -0.02, 0)), 0.9);
  } else if (grip) {
    place(grip, new Vector3(0, -0.01, points.muzzle.z * 0.6), 0.5);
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
