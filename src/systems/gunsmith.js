/**
 * gunsmith.js
 * 銃作業台のガンスミス（1.0.0 仕様 7.6）。銃ごとにアタッチメント（マズル・バレル・サイト・マガジン）を付け替える。
 * - アタッチメントはコスト制。銃ごとのコスト上限（items.json の equip.costLimit）に収める。良い部品ほど高い。
 * - 付けると持ち物から1個減り、外す・付け替えると持ち物へ戻る。付け方は銃の種類ごとに1つ（同じ銃を2丁持っても同じ）。
 * - 性能: 付けた部品の割合を足して元の性能に掛ける（例: range 0.4 = 射程+40%）。
 *   マズル=見つかりやすさ（noise）、バレル=射程・連射、サイト=構える（zoom）・ばらつき、マガジン=弾数・リロード。
 * - 性能の物は同じ付け方の間は同じオブジェクトを返す（武器の状態を equip の同一性で見ている所があるため）。
 */
export const ATTACHMENT_SLOTS = [
  { id: 'muzzle', name: 'マズル', effect: '見つかりやすさ' },
  { id: 'barrel', name: 'バレル', effect: '射程' },
  { id: 'sight', name: 'サイト', effect: '構えて狙える' },
  { id: 'magazine', name: 'マガジン', effect: '弾数・リロード' },
];

export class Gunsmith {
  constructor(data, inventory, events) {
    this.data = data;
    this.inventory = inventory;
    this.events = events;
    this.loadouts = {}; // { gunId: { slot: attachmentId } }
    this.cache = new Map();
    this.creative = false;
  }

  /** アタッチメントを付けられる銃か（弾を使う銃） */
  isGun(itemId) {
    const equip = this.data.items.get(itemId)?.equip;
    return Boolean(equip && equip.ammo && ['single', 'auto', 'shotgun'].includes(equip.type));
  }

  guns() {
    return [...this.data.items.values()].filter((item) => this.isGun(item.id));
  }

  attachmentsFor(slot) {
    return [...this.data.items.values()].filter((item) => item.attachment?.slot === slot);
  }

  costLimit(gunId) {
    return this.data.items.get(gunId)?.equip?.costLimit ?? 10;
  }

  loadout(gunId) {
    return this.loadouts[gunId] ?? {};
  }

  costUsed(gunId, except = null) {
    let total = 0;
    for (const [slot, id] of Object.entries(this.loadout(gunId))) {
      if (slot === except) continue;
      total += this.data.items.get(id)?.attachment?.cost ?? 0;
    }
    return total;
  }

  /** 付けられるか。{ ok, reason } */
  check(gunId, attachmentId) {
    const att = this.data.items.get(attachmentId)?.attachment;
    if (!att) return { ok: false, reason: 'アタッチメントではありません' };
    if (this.loadout(gunId)[att.slot] === attachmentId) return { ok: false, reason: '付いています' };
    if (!this.creative && this.inventory.count(attachmentId) <= 0) return { ok: false, reason: '持っていません' };
    const used = this.costUsed(gunId, att.slot) + att.cost;
    if (used > this.costLimit(gunId)) return { ok: false, reason: `コストが上限を超えます（${used}/${this.costLimit(gunId)}）` };
    return { ok: true };
  }

  install(gunId, attachmentId) {
    const result = this.check(gunId, attachmentId);
    if (!result.ok) return result;
    const att = this.data.items.get(attachmentId).attachment;
    const previous = this.loadout(gunId)[att.slot];
    if (!this.creative) this.inventory.remove(attachmentId, 1);
    if (previous && !this.creative) this.inventory.add(previous, 1);
    this.loadouts[gunId] = { ...this.loadout(gunId), [att.slot]: attachmentId };
    this.changed();
    return { ok: true };
  }

  uninstall(gunId, slot) {
    const id = this.loadout(gunId)[slot];
    if (!id) return { ok: false, reason: '付いていません' };
    if (!this.creative) {
      if (this.inventory.add(id, 1) < 1) return { ok: false, reason: '持ち物がいっぱいです' };
    }
    const next = { ...this.loadout(gunId) };
    delete next[slot];
    this.loadouts[gunId] = next;
    this.changed();
    return { ok: true };
  }

  changed() {
    this.cache.clear();
    this.events?.emit('gunsmith:changed', null);
  }

  /** 付けた部品の割合の合計 */
  modifiers(gunId, loadout = this.loadout(gunId)) {
    const mod = { damage: 0, range: 0, fireRate: 0, spread: 0, magazine: 0, reload: 0, noise: 0, zoom: 0 };
    for (const id of Object.values(loadout)) {
      const att = this.data.items.get(id)?.attachment;
      if (!att) continue;
      for (const key of Object.keys(mod)) {
        if (key === 'zoom') mod.zoom = Math.max(mod.zoom, att.zoom ?? 0);
        else mod[key] += att[key] ?? 0;
      }
    }
    return mod;
  }

  /** 付け方を反映した性能（付けていなければ元の物） */
  apply(gunId, equip, loadout = null) {
    if (!equip || !this.isGun(gunId)) return equip;
    const current = loadout ?? this.loadout(gunId);
    if (!Object.keys(current).length) return equip;
    const key = `${gunId}|${JSON.stringify(current)}`;
    if (!loadout && this.cache.has(key)) return this.cache.get(key);
    const m = this.modifiers(gunId, current);
    const out = { ...equip, base: equip };
    out.damage = Math.max(1, Math.round(equip.damage * (1 + m.damage)));
    out.range = Math.round(equip.range * (1 + m.range) * 10) / 10;
    if (equip.falloffRange) out.falloffRange = Math.round(equip.falloffRange * (1 + m.range) * 10) / 10;
    out.cooldownSeconds = equip.cooldownSeconds / Math.max(0.2, 1 + m.fireRate);
    out.spreadDegrees = Math.max(0, (equip.spreadDegrees ?? 0) * (1 + m.spread));
    out.magazine = Math.max(1, Math.round(equip.magazine * (1 + m.magazine)));
    const reloadScale = Math.max(0.2, 1 + m.reload);
    if (equip.reloadSeconds) out.reloadSeconds = equip.reloadSeconds * reloadScale;
    if (equip.reloadPerShellSeconds) out.reloadPerShellSeconds = equip.reloadPerShellSeconds * reloadScale;
    if (equip.clipSeconds) out.clipSeconds = equip.clipSeconds * reloadScale;
    out.noise = Math.max(0.1, 1 + m.noise); // 見つかりやすさ（1 = ふつう）。敵が入ったら使う
    out.zoom = m.zoom || 0; // 0 = 構えられない
    if (!loadout) this.cache.set(key, out);
    return out;
  }

  toJSON() {
    return { loadouts: this.loadouts };
  }

  loadFrom(saved) {
    this.loadouts = {};
    for (const [gun, slots] of Object.entries(saved?.loadouts ?? {})) {
      if (!this.isGun(gun) || typeof slots !== 'object') continue;
      const clean = {};
      for (const [slot, id] of Object.entries(slots)) if (this.data.items.get(id)?.attachment?.slot === slot) clean[slot] = id;
      this.loadouts[gun] = clean;
    }
    this.changed();
  }
}
