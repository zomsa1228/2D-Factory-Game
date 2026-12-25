/**
 * gunsmith.js
 * ガンスミス台のガンスミス（銃とサイトの置き換え 2026-12-10。1.0.0 仕様 7.6 のコスト制は撤廃）。
 * - アタッチメントは「部位ごとに付けられる個数（スロット数）」だけで制限する。ポイント計算はしない。
 *   部位はマズル・アンダーバレル・サイトの3つ。個数は銃ごとの equip.slots（仕様では未定なので仮値で各1）。
 * - アタッチメントは全部の銃で使える（銃ごとに付く・付かないの制限はない）。
 * - 付けると持ち物から1個減り、外すと持ち物へ戻る（物を動かすのは画面側の stackTransfer）。付け方は銃の種類ごとに1つ（同じ銃を2丁持っても同じ）。
 * - 性能: 付けた部品の割合を足して元の性能に掛ける（例: recoil -0.2 = 反動20%軽減）。
 *   マズル = 発砲に気づかれる距離（noticeRange、何も付けないと60マス）・反動など、アンダーバレル = 反動軽減・構えの速さ、
 *   サイト = 覗いたときの倍率（zoom）とレティクル（sights/*.svg）。
 * - 性能の物は同じ付け方の間は同じオブジェクトを返す（武器の状態を equip の同一性で見ている所があるため）。
 *
 * 2026-12-16 銃の全面入替（総合仕様）:
 * - 部位は5つ（マズル・バレル・アンダーバレル・サイト・エルゴノミクス(Mod)）、各1枠。
 * - 付けられる合計の数は銃ごと（equip.attachmentLimit: ライフル系・SMG・狙撃銃 3、ショットガン・拳銃・リボルバー 2）。
 * - 元からスコープの載っている銃はサイトを付けられない。アタッチメントの fits（種類・装填方式・拳銃）で付く銃を絞る。
 * - 効果を追加: range（射程）・reloadSpeed（装填の速さ）・magazine（装弾数の倍率）・pelletSpread（散弾の広がり）・
 *   suppressed（消音）・scopeFire（狙撃銃で覗いたまま撃てる）・light（ライト）・
 *   laser（レーザーの色。弾がレーザーどおりに飛ぶ）。
 * - 枠は銃ごと（equip.slots。0 = その枠が無い。2026-12-25 に実物を調べて tools/gen-guns.py で決めた）。サイドはレーザー・ライト。
 * - 専用の台座の銃（equip.fixedSight）は、決まった1つのサイトを付けるか外すかだけ。ほかのサイトは選べない（2026-12-25）。
 * - 射撃モード: 切り替えられる銃は equip.fireModes を持ち、選んだモードは銃の種類ごとに覚える（modes）。
 * - アイアンサイトは部品にしない。サイト枠が空のとき、銃の照門・照星で狙う（2026-12-25）。
 */
export const ATTACHMENT_SLOTS = [
  { id: 'muzzle', name: 'マズル', effect: '見つかりにくさ・反動' },
  { id: 'barrel', name: 'バレル', effect: '射程・腰撃ち' },
  { id: 'underbarrel', name: 'アンダーバレル', effect: '反動軽減・構えの速さ' },
  { id: 'side', name: 'サイド', effect: 'レーザー・ライト' },
  { id: 'sight', name: 'サイト', effect: '覗いたときの倍率と見た目' },
  { id: 'mod', name: 'エルゴノミクス', effect: 'マガジン・装填・覗いたまま撃つ' },
];
const SLOT_IDS = new Set(ATTACHMENT_SLOTS.map((slot) => slot.id));
/** 何も付けないときに発砲で気づかれる距離（マス） */
export const BASE_NOTICE_RANGE = 60;
/** 射撃モードの名前（ローマ数字は総合仕様） */
export const FIRE_MODE_NAMES = {
  single: { mark: 'Ⅰ', name: '単発' },
  burst: { mark: 'Ⅱ', name: 'バースト' },
  auto: { mark: 'Ⅲ', name: '連射' },
};

/** 押している間撃ち続ける武器か（連射の銃と、フルオートのショットガン） */
export function firesWhileHeld(equip) {
  return equip?.type === 'auto' || (equip?.type === 'shotgun' && equip.fireMode === 'auto');
}

export class Gunsmith {
  constructor(data, inventory, events) {
    this.data = data;
    this.inventory = inventory;
    this.events = events;
    this.loadouts = {}; // { gunId: { slot: [attachmentId, ...] } }
    this.modes = {}; // { gunId: 'single' | 'burst' | 'auto' }（最初のモードから変えた銃だけ）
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

  /** その銃で選べる射撃モード（切り替えられない銃は1つ） */
  fireModes(gunId) {
    const equip = this.data.items.get(gunId)?.equip;
    return equip?.fireModes ?? [equip?.fireMode ?? 'single'];
  }

  /** 今の射撃モード */
  fireMode(gunId) {
    const modes = this.fireModes(gunId);
    const chosen = this.modes[gunId];
    return modes.includes(chosen) ? chosen : this.data.items.get(gunId)?.equip?.fireMode ?? modes[0];
  }

  /** 次の射撃モードへ切り替える。切り替えられない銃は null */
  cycleFireMode(gunId) {
    const modes = this.fireModes(gunId);
    if (modes.length < 2) return null;
    const next = modes[(modes.indexOf(this.fireMode(gunId)) + 1) % modes.length];
    this.modes[gunId] = next;
    return next;
  }

  attachmentsFor(slot) {
    return [...this.data.items.values()].filter((item) => item.attachment?.slot === slot);
  }

  /** 部位ごとに付けられる個数（元からスコープの載っている銃はサイト 0） */
  slotCount(gunId, slot) {
    const equip = this.data.items.get(gunId)?.equip;
    if (slot === 'sight' && equip?.builtInScope) return 0;
    return equip?.slots?.[slot] ?? 1;
  }

  /** 専用の台座の銃に付くただ1つのサイト（自由に選べる銃・付かない銃は null） */
  fixedSight(gunId) {
    return this.data.items.get(gunId)?.equip?.fixedSight ?? null;
  }

  /** 枠が無い理由（枠のある部位は空） */
  slotNote(gunId, slot) {
    if (this.slotCount(gunId, slot) > 0) return '';
    if (slot !== 'sight') return 'この銃には付きません';
    return this.data.items.get(gunId)?.equip?.builtInScope ? '元からスコープが付いています' : 'アイアンサイトだけの銃です';
  }

  /** 付けられる合計の数 */
  limit(gunId) {
    return this.data.items.get(gunId)?.equip?.attachmentLimit ?? 3;
  }

  /** 付けている合計の数 */
  count(gunId) {
    return Object.values(this.loadout(gunId)).reduce((n, ids) => n + ids.length, 0);
  }

  /** この銃に付く物か（{ ok, reason }） */
  fits(gunId, attachmentId) {
    const att = this.data.items.get(attachmentId)?.attachment;
    const equip = this.data.items.get(gunId)?.equip;
    if (!att || !equip) return { ok: false, reason: '付けられません' };
    if (this.slotCount(gunId, att.slot) <= 0) return { ok: false, reason: this.slotNote(gunId, att.slot) };
    const only = att.slot === 'sight' ? this.fixedSight(gunId) : null;
    if (only && only !== attachmentId) return { ok: false, reason: `専用の台座なので、付くのは「${this.data.itemName(only)}」だけです` };
    const f = att.fits;
    if (f?.classes && !f.classes.includes(equip.gunClass)) return { ok: false, reason: 'この種類の銃には付きません' };
    if (f?.styles && !f.styles.includes(equip.reloadStyle)) return { ok: false, reason: 'この銃のマガジンには合いません' };
    if (f?.handgun === false && equip.handgun) return { ok: false, reason: '拳銃には付きません' };
    return { ok: true };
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
    const fit = this.fits(gunId, attachmentId);
    if (!fit.ok) return fit;
    // 合計の上限: 同じ部位の付け替えは数えない
    const replacing = this.installed(gunId, att.slot).length >= this.slotCount(gunId, att.slot);
    if (!replacing && this.count(gunId) >= this.limit(gunId)) return { ok: false, reason: `付けられるのは${this.limit(gunId)}個までです` };
    return { ok: true };
  }

  /**
   * 付ける。枠がいっぱいなら一番古い物と入れ替える（1枠なら付け替え）。
   * 物の出し入れは画面のドラッグ＆ドロップ（stackTransfer.js）が行うので、ここでは持ち物を触らない。
   * @returns {{ ok: boolean, reason?: string, replaced?: string|null }} replaced = 入れ替わりで外れた物（呼ぶ側が持ち物へ戻す）
   */
  attach(gunId, attachmentId) {
    const result = this.check(gunId, attachmentId);
    if (!result.ok) return result;
    const { slot } = this.data.items.get(attachmentId).attachment;
    const list = [...this.installed(gunId, slot)];
    const replaced = list.length >= this.slotCount(gunId, slot) ? list.shift() : null;
    this.loadouts[gunId] = { ...this.loadout(gunId), [slot]: [...list, attachmentId] };
    this.changed();
    return { ok: true, replaced };
  }

  /** 1個外す。外したら true（外した物は呼ぶ側が受け取る） */
  detach(gunId, slot, attachmentId) {
    const list = this.installed(gunId, slot);
    if (!list.includes(attachmentId)) return false;
    const next = { ...this.loadout(gunId), [slot]: list.filter((id) => id !== attachmentId) };
    if (!next[slot].length) delete next[slot];
    this.loadouts[gunId] = next;
    this.changed();
    return true;
  }

  changed() {
    this.cache.clear();
    this.events?.emit('gunsmith:changed', null);
  }

  /** 付けた部品の効果の合計 */
  modifiers(loadout) {
    const mod = { recoil: 0, hipSpread: 0, adsSpread: 0, adsMoveSpread: 0, adsMoveSpeed: 0, aimSpeed: 0, raiseSpeed: 0,
      range: 0, reloadSpeed: 0, magazine: 0, pelletSpread: 0,
      noticeRange: BASE_NOTICE_RANGE, flash: 1, sight: null, suppressed: false, scopeFire: false, light: false, laser: null };
    for (const [slot, ids] of Object.entries(loadout)) {
      for (const id of ids) {
        const att = this.data.items.get(id)?.attachment;
        if (!att) continue;
        for (const key of ['recoil', 'hipSpread', 'adsSpread', 'adsMoveSpread', 'adsMoveSpeed', 'aimSpeed', 'raiseSpeed', 'range', 'reloadSpeed', 'magazine', 'pelletSpread']) mod[key] += att[key] ?? 0;
        for (const key of ['suppressed', 'scopeFire', 'light']) if (att[key]) mod[key] = true;
        if (att.laser) mod.laser = att.laser;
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
    const mode = this.fireMode(gunId);
    const key = `${gunId}|${mode}|${JSON.stringify(current)}`;
    if (!loadout && this.cache.has(key) && this.cache.get(key).base === equip) return this.cache.get(key);
    const m = this.modifiers(current);
    const out = { ...equip, base: equip, fireMode: mode };
    if (equip.type !== 'shotgun') out.type = mode === 'auto' ? 'auto' : 'single';
    const recoilScale = Math.max(0.2, 1 + m.recoil);
    out.recoil = { vertical: (equip.recoil?.vertical ?? 1) * recoilScale, horizontal: (equip.recoil?.horizontal ?? 10) * recoilScale };
    out.spreadHip = Math.max(0, (equip.spreadHip ?? equip.spreadDegrees ?? 0) * (1 + m.hipSpread));
    out.spreadAds = Math.max(0, (equip.spreadAds ?? 0) * (1 + m.adsSpread));
    // レーザーサイト: 構えていなくても、弾はレーザーの当たっている所へまっすぐ飛ぶ（2026-12-25）
    out.laser = m.laser;
    if (m.laser) out.spreadHip = out.spreadAds = 0;
    out.spreadDegrees = out.spreadHip;
    out.adsMoveSpread = m.adsMoveSpread;
    out.adsMoveSpeed = Math.max(0.3, 1 + m.adsMoveSpeed);
    out.aimSpeed = 1 + m.aimSpeed;
    out.raiseSpeed = 1 + m.raiseSpeed;
    // 元から静かな銃（VSS など）は気づかれる距離が短い
    out.noticeRange = equip.quiet ? Math.min(m.noticeRange, equip.noticeRange ?? 25) : m.noticeRange;
    out.suppressed = m.suppressed;
    out.scopeFire = m.scopeFire;
    out.light = m.light;
    if (m.range) {
      out.range = Math.max(1, Math.round((equip.range ?? 10) * (1 + m.range)));
      if (equip.falloffRange != null) out.falloffRange = equip.falloffRange * (1 + m.range);
    }
    if (m.reloadSpeed) {
      const k = 1 / Math.max(0.3, 1 + m.reloadSpeed);
      for (const key of ['reloadSeconds', 'openSeconds', 'perRoundSeconds', 'closeSeconds']) if (equip[key] != null) out[key] = equip[key] * k;
    }
    if (m.magazine && equip.magazine) out.magazine = Math.round(equip.magazine * (1 + m.magazine));
    if (m.pelletSpread && equip.pelletSpread != null) out.pelletSpread = equip.pelletSpread * Math.max(0.2, 1 + m.pelletSpread);
    out.flashScale = m.flash;
    out.zoom = m.sight?.zoom ?? 0; // 0 = サイトなし（銃の照準で少しだけ寄る）
    out.sightId = m.sight?.id ?? null;
    out.sightType = m.sight?.sightType ?? null;
    out.reticle = m.sight?.reticle ?? null;
    if (!loadout) this.cache.set(key, out);
    return out;
  }

  /** 読み込み時の判定（fits の結果だけ） */
  fitsLoose(gunId, attachmentId) {
    return this.fits(gunId, attachmentId).ok;
  }

  toJSON() {
    return { version: 3, loadouts: this.loadouts, modes: this.modes };
  }

  loadFrom(saved) {
    this.loadouts = {};
    this.modes = {};
    for (const [gun, mode] of Object.entries(saved?.modes ?? {})) if (this.isGun(gun) && this.fireModes(gun).includes(mode)) this.modes[gun] = mode;
    for (const [gun, slots] of Object.entries(saved?.loadouts ?? {})) {
      if (!this.isGun(gun) || typeof slots !== 'object' || !slots) continue;
      const clean = {};
      for (const [slot, ids] of Object.entries(slots)) {
        if (!SLOT_IDS.has(slot)) continue;
        const all = (Array.isArray(ids) ? ids : [ids]).filter((id) => this.data.items.get(id)?.attachment?.slot === slot);
        const list = all.slice(0, this.slotCount(gun, slot));
        if (!this.creative) for (const id of all.slice(list.length)) this.inventory.add(id, 1); // 枠が減った分（元からスコープの銃のサイトなど）は持ち物へ
        // 付かない物・上限を超えた物は持ち物へ戻す（全面入替で付けられる銃・数が変わったため）
        const keep = [];
        for (const id of list) {
          const total = Object.values(clean).reduce((n, l) => n + l.length, 0) + keep.length;
          const fit = this.fitsLoose(gun, id);
          if (fit && total < this.limit(gun)) keep.push(id);
          else if (!this.creative) this.inventory.add(id, 1);
        }
        list.length = 0;
        list.push(...keep);
        if (list.length) clean[slot] = list;
      }
      this.loadouts[gun] = clean;
    }
    this.changed();
  }
}
