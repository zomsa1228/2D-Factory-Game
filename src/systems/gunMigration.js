/**
 * gunMigration.js — 銃とサイトの置き換え（2026-12-10）より前のセーブを読み込むときの付け替え。
 * 旧い銃・弾・アタッチメントのアイテムIDを、近い新しい物のIDに書き換える（持ち物・ホットバー・倉庫・弾倉などセーブ全体）。
 * - ボルトアクションライフル（id pistol）→ SV-96、アサルトライフル（rifle）→ M38、ショットガン → M37A1
 * - 銃弾 → アサルトライフル弾、散弾シェル → ショットガン弾
 * - 旧アタッチメントは近い物へ（無くなった部位の物はフラッシュハイダー・グリップに置き換える）
 * - 銃に付けていたアタッチメント（コスト制の付け方）は外して持ち物へ戻す
 *
 * gunsVersion 3（2026-12-16 銃の全面入替）: 弾を7種にまとめた。銃のIDはそのまま（モデルだけ替わった）。
 * - アサルトライフル弾・バトルライフル弾 → ライフル弾、DMR弾 → スナイパー弾、拳銃弾・リボルバー弾 → ハンドガン弾
 */
export const GUN_ID_MAP = {
  pistol: 'gun_sv96',
  rifle: 'gun_m38',
  shotgun: 'gun_m37a1',
  bullet: 'ammo_rifle',
  shell: 'ammo_shotgun',
  att_red_dot: 'sight_reddot_dot',
  att_scope: 'scope_4x_cross',
  att_suppressor: 'muzzle_standard',
  att_muzzle_brake: 'muzzle_flash_hider',
  att_long_barrel: 'muzzle_flash_hider',
  att_short_barrel: 'muzzle_flash_hider',
  att_ext_mag: 'grip_alloy_vertical',
  att_quick_mag: 'grip_ribbed_stubby',
};

/** 弾の統合（gunsVersion 3） */
export const AMMO_ID_MAP = {
  ammo_ar: 'ammo_rifle',
  ammo_br: 'ammo_rifle',
  ammo_dmr: 'ammo_sniper',
  ammo_pistol: 'ammo_handgun',
  ammo_revolver: 'ammo_handgun',
};

/** 文字列・オブジェクトのキーで旧IDに一致する物を書き換えた写しを返す */
function rewrite(value, map = GUN_ID_MAP) {
  if (typeof value === 'string') return (Object.hasOwn(map, value) ? map[value] : value);
  if (Array.isArray(value)) return value.map((v) => rewrite(v, map));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [key, entry] of Object.entries(value)) {
      const next = (Object.hasOwn(map, key) ? map[key] : key);
      const mapped = rewrite(entry, map);
      // 同じIDに2つの旧IDがまとまるとき（数の表）は足す
      if (typeof mapped === 'number' && typeof out[next] === 'number') out[next] += mapped;
      else out[next] = mapped;
    }
    return out;
  }
  return value;
}

/** セーブ（JSON を読んだ物）を書き換える。新しいセーブ（gunsVersion あり）はそのまま */
export function migrateGunIds(saved) {
  if (!saved) return saved;
  if (saved.gunsVersion >= 3) return saved;
  if (saved.gunsVersion === 2) return { ...rewrite(saved, AMMO_ID_MAP), gunsVersion: 3 };
  return migrateFromV1(saved);
}

function migrateFromV1(saved) {
  // 旧い付け方（{ gun: { slot: id } }）は、付けていた物を返すために控えておく
  const oldLoadouts = saved.gunsmith?.loadouts ?? {};
  const returned = [];
  for (const slots of Object.values(oldLoadouts)) for (const id of Object.values(slots ?? {})) if (typeof id === 'string') returned.push((Object.hasOwn(GUN_ID_MAP, id) ? GUN_ID_MAP[id] : id));
  const { gunsmith, ...rest } = saved;
  const out = rewrite(rest);
  out.gunsmith = { version: 2, loadouts: {} };
  out.gunMigrationReturned = returned; // 読み込み後に持ち物へ戻す（main.applySave）
  return { ...rewrite(out, AMMO_ID_MAP), gunsVersion: 3 };
}
