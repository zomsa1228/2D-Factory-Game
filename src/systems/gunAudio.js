/**
 * gunAudio.js — 銃ごとの発砲音・操作音（2026-12-16 銃の全面入替）。
 *
 * 素材は assets/guns/arsenal/manifest.json の銃ごとの audio（fire / suppressed / foley[]）。
 * ファイルは tools/build-arsenal.mjs が切り出して assets/guns/arsenal/common.bin にまとめたもの（発砲音は sounds/<clip>_1.mp3 …）。
 * 持った銃の音だけ blob: の URL にして audio.define で登録する。
 * 装填の動き（fpGunAnim）が返す合図（magOut・magIn・boltAction など）を、その銃の操作音のうち名前の合うものへ割り当てる。
 * 合う操作音が無い合図は、前からある共通の音（audio.js の magOut など）を鳴らす。
 */
import { arsenalManifest, arsenalUrl } from '../render/gunGlb.js';

/** 合図 → 操作音の名前に含まれる語（前ほど優先） */
const CUE_KEYS = {
  magOut: ['pistol_mag_detach', 'mag_or_bolt_release', 'smg_m45_load', 'mag_detach'],
  magIn: ['pistol_mag_insert', 'smg_m45_load', 'mag_or_bolt_release', 'mag_insert'],
  boltAction: ['slide_rack', 'charging_handle_pull', 'bolt_pull_back', 'ppsh_bolt_lock', 'pump_back', 'lever_down', 'hammer_cock'],
  boltRelease: ['slide_release', 'ar_bolt_release', 'charging_handle_return', 'bolt_push_forward', 'pump_forward', 'lever_up', 'safety_or_release', 'mag_or_bolt_release'],
  boltUp: ['bolt_unlock_up'],
  boltDown: ['bolt_lock_down'],
  shellLoad: ['shotgun_load_shell', 'revolver_insert_shells', 'bolt_insert_round', 'lever_load_gate'],
  clipLoad: ['bolt_insert_round', 'mag_or_bolt_release'],
  leverCycle: ['lever_full_cycle'],
  leverDown: ['lever_down'],
  leverUp: ['lever_up'],
  pump: ['shotgun_pump_cycle'],
  hammer: ['hammer_cock'],
  dryFire: ['dry_fire'],
};
/** 合図に合う音が無いときの共通の音 */
const CUE_FALLBACK = { boltUp: 'boltAction', boltDown: 'boltRelease', leverCycle: 'boltAction', leverDown: 'boltAction', leverUp: 'boltRelease', pump: 'shotgunPump', hammer: 'boltRelease', clipLoad: 'clipLoad' };

export class GunAudio {
  constructor(game) {
    this.game = game;
    this.manifest = null;
    this.sounds = new Map(); // id → 切り出した数
    this.prepared = new Set();
    arsenalManifest().then((m) => {
      this.manifest = m;
      for (const s of m.sounds ?? []) this.sounds.set(s.id, s.variants ?? 1);
    }).catch(() => {});
  }

  get audio() {
    return this.game.audio;
  }

  infoOf(equip) {
    return equip?.model ? this.manifest?.guns?.[equip.model] ?? null : null;
  }

  /** 銃を持ったとき: その銃の音を登録して読み込んでおく（初めの1発から鳴るように） */
  prepare(equip) {
    if (!this.manifest && equip?.model) {
      // 表をまだ読んでいない: 読み終えてから（コンストラクターの then が先に走るので this.manifest は入っている）
      arsenalManifest().then(() => this.manifest && this.prepare(equip)).catch(() => {});
      return;
    }
    const info = this.infoOf(equip);
    if (!info || this.prepared.has(equip.model) || !this.audio) return;
    this.prepared.add(equip.model);
    const files = (clip) => {
      const n = this.sounds.get(clip);
      const names = n == null ? [clip] : Array.from({ length: Math.max(1, n) }, (_, i) => `${clip}_${i + 1}`);
      return Promise.all(names.map((name) => arsenalUrl(`sounds/${name}.mp3`))).then((urls) => urls.filter(Boolean));
    };
    const define = (name, clip, spec) => files(clip).then((list) => { if (list.length) this.audio.define(name, { files: list, ...spec }); });
    if (info.audio?.fire) define(`gunFire:${equip.model}`, info.audio.fire, { volume: 0.55, pitch: 0.04, minGap: 0.025 });
    if (info.audio?.suppressed) define(`gunSupp:${equip.model}`, info.audio.suppressed, { volume: 0.5, pitch: 0.05, minGap: 0.025 });
    for (const clip of info.audio?.foley ?? []) if (!this.audio.has(`gunFoley:${clip}`)) define(`gunFoley:${clip}`, clip, { volume: 0.55, pitch: 0.03, minGap: 0.08 });
  }

  /** 撃った音。消音器付き・元から静かな銃は消音の音 */
  fire(equip) {
    const info = this.infoOf(equip);
    if (!info) return false;
    this.prepare(equip);
    const quiet = equip.suppressed || equip.quiet;
    const name = quiet && this.audio.has(`gunSupp:${equip.model}`) ? `gunSupp:${equip.model}` : `gunFire:${equip.model}`;
    if (!this.audio.has(name)) return false;
    // 大きい口径ほど低く（同じ素材を使い回す銃の違いを少し出す）
    const rate = equip.gunClass === 'lmg' || equip.gunClass === 'sniper' ? 0.92 : equip.handgun ? 1.04 : 1;
    this.audio.play(name, { rate });
    return true;
  }

  /** 装填・操作の合図を鳴らす */
  cue(equip, cue) {
    const info = this.infoOf(equip);
    const foley = info?.audio?.foley ?? [];
    for (const key of CUE_KEYS[cue] ?? []) {
      const clip = foley.find((c) => c.includes(key));
      if (clip) {
        this.prepare(equip);
        if (!this.audio.has(`gunFoley:${clip}`)) break; // まだ読み込み中
        this.audio.play(`gunFoley:${clip}`);
        return;
      }
    }
    this.audio.play(CUE_FALLBACK[cue] ?? cue);
  }
}
