/**
 * gunsmith.js
 * ガンスミス台のガンスミス（銃とサイトの置き換え 2026-12-10。1.0.0 仕様 7.6 のコスト制は撤廃）。
 * - アタッチメントは「部位ごとに付けられる個数（スロット数）」だけで制限する。ポイント計算はしない。
 *   部位はマズル・アンダーバレル・サイトの3つ。個数は銃ごとの equip.slots（仕様では未定なので仮値で各1）。
 * - アタッチメントは全部の銃で使える（銃ごとに付く・付かないの制限はない）。
 * - 付けると持ち物から1個減り、外すと持ち物へ戻る。付け方は銃の種類ごとに1つ（同じ銃を2丁持っても同じ）。
 * - 性能: 付けた部品の割合を足して元の性能に掛ける（例: recoil -0.2 = 反動20%軽減）。
 *   マズル = 発砲に気づかれる距離（noticeRange、何も付けないと60マス）・反動など、アンダーバレル = 反動軽減・構えの速さ、
 *   サイト = 覗いたときの倍率（zoom）とレティクル（sights/*.svg）。
 * - 性能の物は同じ付け方の間は同じオブジェクトを返す（武器の状態を equip の同一性で見ている所があるため）。
 */
export const ATTACHMENT_SLOTS = [
  { id: 'sight', name: 'サイト', effect: '覗いたときの倍率と見た目' },
  { id: 'muzzle', name: 'マズル', effect: '見つかりにくさ' },
  { id: 'underbarrel', name: 'アンダーバレル', effect: '反動軽減' },
];
const SLOT_IDS = new Set(ATTACHMENT_SLOTS.map((slot) => slot.id));
/** 何も付けないときに発砲で気づかれる距離（マス） */
export const BASE_NOTICE_RANGE = 60;

export class Gunsmith {
  constructor(data, inventory, events) {
    this.data = data;
    this.inventory = inventory;
    this.events = events;
    this.loadouts = {}; // { gunId: { slot: [attachmentId, ...] } }
    this.cache = new Map();
    this.creative = false;
  }

  /** アタッチメントを付けられる銃か（弾を使う銃） */
  isGun(itemId) {
    const equip = this.data.items.get(itemId)?.equip;
    return Boolean(equip && equip.ammo && equip.gunClass);
  }

  guns() {
    return [...this.data.items.values()].filter((item) => this.isGun(item.id));
  }

  attachmentsFor(slot) {
    return [...this.data.items.values()].filter((item) => item.attachment?.slot === slot);
  }

  /** 部位ごとに付けられる個数 */
  slotCount(gunId, slot) {
    return this.data.items.get(gunId)?.equip?.slots?.[slot] ?? 1;
  }

  loadout(gunId) {
    return this.loadouts[gunId] ?? {};
  }

  installed(gunId, slot) {
    return this.loadout(gunId)[slot] ?? [];
  }

  /** 付けられるか。{ ok, reason } */
  check(gunId, attachmentId) {
    const att = this.data.items.get(attachmentId)?.attachment;
    if (!att) return { ok: false, reason: 'アタッチメントではありません' };
    if (!this.isGun(gunId)) return { ok: false, reason: '銃ではありません' };
    if (this.installed(gunId, att.slot).includes(attachmentId)) return { ok: false, reason: '付いています' };
    if (!this.creative && this.inventory.count(attachmentId) <= 0) return { ok: false, reason: '持っていません' };
    return { ok: true };
  }

  /** 付ける。枠がいっぱいなら一番古い物と入れ替える（1枠なら付け替え） */
  install(gunId, attachmentId) {
    const result = this.check(gunId, attachmentId);
    if (!result.ok) return result;
    const att = this.data.items.get(attachmentId).attachment;
    const list = [...this.installed(gunId, att.slot)];
    const max = this.slotCount(gunId, att.slot);
    let removed = null;
    if (list.length >= max) removed = list.shift();
    if (!this.creative) this.inventory.remove(attachmentId, 1);
    if (removed && !this.creative) this.inventory.add(removed, 1);
    list.push(attachmentId);
    this.loadouts[gunId] = { ...this.loadout(gunId), [att.slot]: list };
    this.changed();
    return { ok: true };
  }

  /** 外す（attachmentId を省くと、その部位の全部） */
  uninstall(gunId, slot, attachmentId = null) {
    const list = this.installed(gunId, slot);
    const take = attachmentId ? list.filter((id) => id === attachmentId) : list;
    if (!take.length) return { ok: false, reason: '付いていません' };
    if (!this.creative) {
      for (const id of take) if (this.inventory.add(id, 1) < 1) return { ok: false, reason: '持ち物がいっぱいです' };
    }
    const next = { ...this.loadout(gunId), [slot]: attachmentId ? list.filter((id) => id !== attachmentId) : [] };
    if (!next[slot].length) delete next[slot];
    this.loadouts[gunId] = next;
    this.changed();
    return { ok: true };
  }

  changed() {
    this.cache.clear();
    this.events?.emit('gunsmith:changed', null);
  }

  /** 付けた部品の効果の合計 */
  modifiers(loadout) {
    const mod = { recoil: 0, recoilRecovery: 0, hipSpread: 0, adsSpread: 0, adsMoveSpread: 0, adsMoveSpeed: 0, aimSpeed: 0, raiseSpeed: 0,
      noticeRange: BASE_NOTICE_RANGE, flash: 1, sight: null };
    for (const [slot, ids] of Object.entries(loadout)) {
      for (const id of ids) {
        const att = this.data.items.get(id)?.attachment;
        if (!att) continue;
        for (const key of ['recoil', 'recoilRecovery', 'hipSpread', 'adsSpread', 'adsMoveSpread', 'adsMoveSpeed', 'aimSpeed', 'raiseSpeed']) mod[key] += att[key] ?? 0;
        if (att.noticeRange != null) mod.noticeRange = Math.min(mod.noticeRange, att.noticeRange);
        if (att.flash != null) mod.flash = Math.min(mod.flash, att.flash);
        if (slot === 'sight' && !mod.sight) mod.sight = { id, ...att };
      }
    }
    return mod;
  }

  /** 付け方を反映した性能（付けていなければ元の物に、ふだんの値を足した物） */
  apply(gunId, equip, loadout = null) {
    if (!equip || !this.isGun(gunId)) return equip;
    const current = loadout ?? this.loadout(gunId);
    const key = `${gunId}|${JSON.stringify(current)}`;
    if (!loadout && this.cache.has(key) && this.cache.get(key).base === equip) return this.cache.get(key);
    const m = this.modifiers(current);
    const out = { ...equip, base: equip };
    const recoilScale = Math.max(0.2, 1 + m.recoil);
    out.recoil = { vertical: (equip.recoil?.vertical ?? 1) * recoilScale, horizontal: (equip.recoil?.horizontal ?? 10) * recoilScale };
    out.recoilRecovery = 1 + m.recoilRecovery;
    out.spreadHip = Math.max(0, (equip.spreadHip ?? equip.spreadDegrees ?? 0) * (1 + m.hipSpread));
    out.spreadAds = Math.max(0, (equip.spreadAds ?? 0) * (1 + m.adsSpread));
    out.spreadDegrees = out.spreadHip;
    out.adsMoveSpread = m.adsMoveSpread;
    out.adsMoveSpeed = Math.max(0.3, 1 + m.adsMoveSpeed);
    out.aimSpeed = 1 + m.aimSpeed;
    out.raiseSpeed = 1 + m.raiseSpeed;
    out.noticeRange = m.noticeRange;
    out.flashScale = m.flash;
    out.zoom = m.sight?.zoom ?? 0; // 0 = サイトなし（銃の照準で少しだけ寄る）
    out.sightId = m.sight?.id ?? null;
    out.sightType = m.sight?.sightType ?? null;
    out.reticle = m.sight?.reticle ?? null;
    if (!loadout) this.cache.set(key, out);
    return out;
  }

  toJSON() {
    return { version: 2, loadouts: this.loadouts };
  }

  loadFrom(saved) {
    this.loadouts = {};
    for (const [gun, slots] of Object.entries(saved?.loadouts ?? {})) {
      if (!this.isGun(gun) || typeof slots !== 'object' || !slots) continue;
      const clean = {};
      for (const [slot, ids] of Object.entries(slots)) {
        if (!SLOT_IDS.has(slot)) continue;
        const list = (Array.isArray(ids) ? ids : [ids]).filter((id) => this.data.items.get(id)?.attachment?.slot === slot).slice(0, this.slotCount(gun, slot));
        if (list.length) clean[slot] = list;
      }
      this.loadouts[gun] = clean;
    }
    this.changed();
  }
}
