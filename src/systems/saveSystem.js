/**
 * saveSystem.js
 * セーブ・ロード（仕様21）。ワールドの状態を1つのJSONにまとめる。
 *
 * 保存先（仕様27「セーブデータの具体的な保存先」は未確定のため、プロトタイプでは以下を用意）:
 * - ブラウザ内保存: 手動セーブと自動セーブ（初期5分）。保存先は core/saveStore.js（この端末の localStorage と、
 *   claude.ai の中ではクラウド＝Claudeアカウントごとの保存領域。2026-12-08）。
 * - JSONファイル書き出し: ダウンロード。ダウンロードが禁止された環境ではJSON文字列を表示してコピー。
 * - JSONファイル読み込み: ファイル選択、または貼り付け。
 *
 * 地形・鉱床はシード値から再生成するため、セーブにはシード値と変化した部分だけを入れる。
 */
import { GAS_VERSION } from './fuelMigration.js';
import { migrateGunIds } from './gunMigration.js';
import { asciiText, saveStore } from '../core/saveStore.js';

export const SAVE_FORMAT = 'factory-prototype-world';
/** 2: 時代の組み直し（2.61.0、仕様 #781）。それより前のセーブは引き継がない（2026-12-25 ユーザー決定） */
export const SAVE_VERSION = 2;
export const OLD_SAVE_MESSAGE = '時代の組み直し（2.61.0）より前のセーブは引き継げません。新しいワールドから始めてください。';
const SETTINGS_KEY = 'factory-proto-settings';
/** 自動保存の間隔の候補（分・仕様21-2） */
export const AUTOSAVE_CHOICES = [1, 5, 10, 20, 30];

/**
 * セーブ用のJSON文字列。日本語などASCII以外の文字は \uXXXX で書く（2026-12-24 ユーザー「JSONセーブデータは全部ASCIIで管理したい」）。
 * JSON.parse で元の文字に戻るので、読み込み側は変えなくてよい。
 */
export function toAsciiJson(value, space) {
  return asciiText(JSON.stringify(value, null, space));
}

/** セーブと今のゲーム（Mod）の食い違い。読み込む前に確認してもらう */
export class CompatibilityError extends Error {
  constructor(report, saved) {
    super(describeCompatibility(report));
    this.report = report;
    this.saved = saved;
  }
}

export function describeCompatibility(report) {
  const lines = [];
  if (report.missingMods.length) lines.push(`このセーブで使っていたModが入っていません: ${report.missingMods.map((mod) => `${mod.name ?? mod.id}（${mod.version}）`).join('、')}`);
  if (report.versionChanged.length) lines.push(`Modの版が変わっています: ${report.versionChanged.map((entry) => `${entry.id} ${entry.saved} → ${entry.current}`).join('、')}`);
  if (report.unknownBuildings.length) lines.push(`見つからない設備（読み込むと消えます）: ${report.unknownBuildings.join('、')}`);
  if (report.unknownItems.length) lines.push(`見つからないアイテム（読み込むと消えます）: ${report.unknownItems.join('、')}`);
  return lines.join('\n');
}

export class SaveSystem {
  constructor(game) {
    this.game = game;
    this.storageKey = game.data.config.save.storageKey;
    this.autosaveMinutes = this.readSettings().autosaveMinutes ?? game.data.config.save.autosaveMinutes;
    this.autosaveIntervalTicks = this.autosaveMinutes * 60 * game.data.config.simulation.ticksPerSecond;
    this.ticksSinceAutosave = 0;
    this.lastSavedAt = null;
  }

  /* ---------- 設定（ワールドではなくブラウザごと） ---------- */
  readSettings() {
    try {
      return JSON.parse(window.localStorage.getItem(SETTINGS_KEY) ?? '{}') ?? {};
    } catch {
      return {};
    }
  }

  /** 自動保存の間隔を変える（初期5分・仕様21-2） */
  setAutosaveMinutes(minutes) {
    this.autosaveMinutes = minutes;
    this.autosaveIntervalTicks = minutes * 60 * this.game.data.config.simulation.ticksPerSecond;
    this.ticksSinceAutosave = 0;
    try {
      window.localStorage.setItem(SETTINGS_KEY, JSON.stringify({ ...this.readSettings(), autosaveMinutes: minutes }));
    } catch {
      // 保存できない環境では、この起動の間だけ有効
    }
  }

  /* ---------- Modとの互換性（仕様22-5） ---------- */
  compatibility(saved) {
    const data = this.game.data;
    const active = new Map(data.mods.active.map((mod) => [mod.id, mod]));
    const savedMods = saved.mods ?? [];
    const missingMods = savedMods.filter((mod) => !active.has(mod.id));
    const versionChanged = savedMods.filter((mod) => active.has(mod.id) && active.get(mod.id).version !== mod.version).map((mod) => ({ id: mod.id, saved: mod.version, current: active.get(mod.id).version }));
    const unknownBuildings = new Set();
    const unknownItems = new Set();
    const checkItems = (record) => {
      for (const itemId of Object.keys(record ?? {})) if (!data.items.has(itemId)) unknownItems.add(itemId);
    };
    for (const building of saved.factory?.buildings ?? []) {
      if (!data.buildings.has(building.typeId)) unknownBuildings.add(building.typeId);
      checkItems(building.storage);
      if (building.benchGun) checkItems({ [building.benchGun]: 1 });
    }
    for (const vehicle of saved.vehicles ?? []) if (!data.buildings.has(vehicle.typeId)) unknownBuildings.add(vehicle.typeId);
    checkItems(saved.inventory);
    checkItems(saved.cloud);
    return { missingMods, versionChanged, unknownBuildings: [...unknownBuildings], unknownItems: [...unknownItems] };
  }

  /** 見つからない設備・アイテムを取り除いたセーブを返す */
  sanitize(saved) {
    const data = this.game.data;
    const copy = JSON.parse(JSON.stringify(saved));
    const cleanItems = (record) => Object.fromEntries(Object.entries(record ?? {}).filter(([itemId]) => data.items.has(itemId)));
    if (copy.factory) {
      copy.factory.buildings = (copy.factory.buildings ?? []).filter((building) => data.buildings.has(building.typeId));
      for (const building of copy.factory.buildings) if (building.storage) building.storage = cleanItems(building.storage);
      copy.factory.unlocked = (copy.factory.unlocked ?? []).filter((id) => data.buildings.has(id));
    }
    copy.vehicles = (copy.vehicles ?? []).filter((vehicle) => data.buildings.has(vehicle.typeId));
    copy.inventory = cleanItems(copy.inventory);
    copy.cloud = cleanItems(copy.cloud);
    return copy;
  }

  hasProblems(report) {
    return report.missingMods.length + report.versionChanged.length + report.unknownBuildings.length + report.unknownItems.length > 0;
  }

  /**
   * 互換性を確かめてから読み込む。問題があり force でなければ CompatibilityError を投げる（確認してから force で読み直す）。
   * @returns {object|null} 問題があったときの報告
   */
  applyChecked(saved, text, force) {
    const report = this.compatibility(saved);
    if (!this.hasProblems(report)) {
      this.game.applySave(saved, text);
      return null;
    }
    if (!force) throw new CompatibilityError(report, saved);
    const cleaned = this.sanitize(saved);
    this.game.applySave(cleaned, toAsciiJson(cleaned));
    return report;
  }

  /** 現在のワールドをJSON用オブジェクトにする */
  serialize() {
    const game = this.game;
    return {
      format: SAVE_FORMAT,
      version: SAVE_VERSION,
      savedAt: new Date().toISOString(),
      // 進行度（2026-12-16。フェーズは番号だけで持つ。セーブ画面・タイトルの表示用。読み込みには使わない。先頭近くに置いて全体を読まずに取り出せるようにする）
      progress: game.hub?.progressNumbers?.() ?? null,
      world: {
        ...(game.worldConfig.name ? { name: game.worldConfig.name } : {}),
        seed: game.worldConfig.seed,
        size: game.worldConfig.size,
        sizeX: game.worldConfig.sizeX,
        sizeZ: game.worldConfig.sizeZ,
        generator: game.worldConfig.generator ?? 1,
        startBiome: game.worldConfig.startBiome, // 始まりのバイオーム（生成6から。降りた場所はここから決まる）
        cutTrees: [...game.cutTrees],
        treeWood: game.treeWoodState(),
        ...(game.pickedGrass.size ? { pickedGrass: [...game.pickedGrass] } : {}),
        ...(game.removedRocks?.size ? { removedRocks: [...game.removedRocks] } : {}),
        ...(game.factory.giantHub.sites.size ? { hubSites: [...game.factory.giantHub.sites.values()] } : {}),
        ...game.caveExplorer.toJSON(),
      },
      tick: game.loop.tickCount,
      cameraDirection: game.cameraRig.directionIndex,
      cameraYaw: game.cameraRig.yaw,
      cameraPitch: game.cameraRig.pitchDegrees,
      player: game.player.toJSON(),
      inventory: game.inventory.toJSON(),
      inventoryLayout: game.inventory.layoutJSON(),
      factory: game.factory.toJSON(),
      lines: game.lines.toJSON(),
      vehicles: game.vehicles.toJSON(),
      trains: game.rail.toJSON(),
      timing: game.timing.toJSON(),
      hub: game.hub.toJSON(),
      cloud: { ...game.factory.cloudCounts },
      handcraft: game.handcraft.toJSON(),
      equipCraft: game.equipCraft.toJSON(),
      gunCraft: game.gunCraft?.toJSON() ?? null,
      gunsmith: game.gunsmith?.toJSON() ?? null,
      hotbar: game.hotbar.toJSON(),
      gear: game.gear?.toJSON() ?? null,
      chainsaw: game.chainsaw?.toJSON() ?? null,
      mapPoints: game.mapPoints?.toJSON() ?? null,
      buildMemo: game.buildMemo?.toJSON() ?? null, // 建築メモ（2026-12-16）
      story: game.story?.toJSON() ?? null, // 1.0.0 段階7b: Logi の通信・ロアの記録
      codex: game.codex?.toJSON() ?? null, // 図鑑（2026-12-23）
      howto: game.howto?.toJSON() ?? null, // ヒント集の印（#796）
      dayClock: game.dayClock?.toJSON() ?? null,
      hubEverBuilt: Boolean(game.hubEverBuilt),
      ...(game.respawnBedId ? { respawnBedId: game.respawnBedId } : {}),
      ...(game.hubComplexBuilt ? { hubComplexBuilt: true } : {}),
      ammo: Object.fromEntries(game.rangeAmmo?.magazines ?? game.ammo ?? []), // 射撃場の中の弾は残さない
      farm: game.farm?.toJSON() ?? null,
      gameVersion: '0.7.1',
      gunsVersion: 4, // 銃の部品の版（3: 弾を7種に、4: サイドの枠・アイアンサイトの部品なし）。古いセーブは gunMigration.js で旧い銃のIDを付け替える
      sizeVersion: 3, // 1.4.1: 製錬炉などを見た目の大きさ（2×2 など）に広げた（2）。2.8.0: 作業台系を3×2に（3）。無いセーブは古い大きさで置いてある
      cubeVersion: 1, // 2.28.0（#740）: 斜めブロック・斜面の立方体を1つにした。無いセーブは、浮いた坂の下に付いていた1段分をブロックに直す（main.restoreRampBases）
      gasVersion: GAS_VERSION, // 2.43.0: アンモニアは混合機、石油コークスから一酸化炭素（fuelMigration.js の migrateGasRecipes）
      creative: game.creative,
      tuning: game.data.tuning, // 数値エディタで変えた値。ワールドを作るときに決まる（2026-12-30）
      mods: game.data.mods.active,
      loadGuard: game.loadGuard?.toJSON() ?? null,
    };
  }

  /** JSON文字列を検証して読み込む。失敗時は理由を投げる */
  parse(text) {
    let saved;
    try {
      saved = JSON.parse(text);
    } catch {
      throw new Error('JSONとして読み込めませんでした。ファイルの中身を確認してください。');
    }
    if (saved?.format !== SAVE_FORMAT) throw new Error('このゲームのセーブデータではありません。');
    if (!(saved.version >= SAVE_VERSION)) throw new Error(OLD_SAVE_MESSAGE);
    if (saved.version > SAVE_VERSION) throw new Error('新しい版のセーブデータのため読み込めません。');
    return migrateGunIds(saved);
  }

  /* ---------- ブラウザ内保存 ---------- */
  /**
   * この端末とクラウドへ保存する。どこかに残せたら true。
   * クラウドの書き込みは後から終わる（this.lastWrite.done）
   */
  saveToBrowser() {
    if (this.game.benchmarkMode) return false; // ベンチマーク中は今のセーブを上書きしない
    let text;
    try {
      text = toAsciiJson(this.serialize());
    } catch (error) {
      console.warn('[save] セーブデータを作れませんでした', error);
      this.lastWrite = { local: false, cloud: false, done: Promise.resolve() };
      return false;
    }
    this.lastWrite = saveStore.write(text);
    const ok = this.lastWrite.local || this.lastWrite.cloud;
    if (ok) this.lastSavedAt = new Date();
    return ok;
  }

  hasBrowserSave() {
    return Boolean(saveStore.get());
  }

  loadFromBrowser({ force = false } = {}) {
    const text = saveStore.get();
    if (!text) throw new Error('ブラウザ内にセーブデータがありません。');
    return this.applyChecked(this.parse(text), text, force);
  }

  /* ---------- ファイル ---------- */
  exportText() {
    return toAsciiJson(this.serialize(), 2);
  }

  /** ダウンロードを試みる（埋め込み表示などでは無効になることがある） */
  tryDownload(text, filename = `world-${this.game.worldConfig.seed}.json`) {
    try {
      const blob = new Blob([text], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    } catch {
      // 失敗してもテキスト表示で代替できるので何もしない
    }
  }

  /**
   * JSONファイルとして保存する（2026-12-08）。claude.ai の中ではページからのダウンロードが止められるので、
   * Artifact の downloads 機能（保存の確認が出る）を使う。それ以外はふつうのダウンロード。
   * @returns {Promise<'saved'|'declined'|'failed'>}
   */
  async download(text, name = null) {
    const filename = name ?? `logistories-${this.game.worldConfig.seed}-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '')}.json`;
    const api = typeof window !== 'undefined' ? window.claude : null;
    if (api && typeof api.use === 'function') {
      try {
        const downloads = await Promise.race([api.use('downloads'), new Promise((resolve) => setTimeout(() => resolve(null), 5000))]);
        if (downloads) {
          await downloads.save({ filename, data: text });
          return 'saved';
        }
      } catch (error) {
        console.warn('[save] ファイルの保存', error);
        return /declin|cancel|abort|reject/i.test(`${error?.code ?? ''} ${error?.message ?? ''}`) ? 'declined' : 'failed';
      }
      if (window.top !== window.self) return 'failed';
    }
    this.tryDownload(text, filename);
    return 'saved';
  }

  loadFromText(text, { force = false } = {}) {
    return this.applyChecked(this.parse(text), text, force);
  }

  /* ---------- 自動保存・手動保存 ---------- */
  /**
   * 自動保存と同じ処理で今すぐ保存する（2026-12-16 ユーザー「自動保存と同じ処理を手動で行うだけよ」）。
   * セーブ画面の「保存する」もこれを呼ぶ。保存できたら自動保存の間隔を数え直し、同じ通知・効果音を出す。
   * @param {{manual?: boolean}} [options] manual: 手動（通知の文だけ変わる）
   */
  saveNow({ manual = false } = {}) {
    const ok = this.saveToBrowser();
    this.ticksSinceAutosave = 0;
    if (ok) this.game.events.emit('save:autosaved', { manual });
    return ok;
  }

  tick() {
    this.ticksSinceAutosave += 1;
    if (this.autosaveIntervalTicks > 0 && this.ticksSinceAutosave >= this.autosaveIntervalTicks) this.saveNow();
  }
}

/**
 * セーブの文字列の先頭から、保存日時と進行度だけを取り出す（全体を JSON.parse しない。2026-12-16）
 * @returns {{ savedAt: Date|null, progress: {phaseId:number, percent:number}|null }}
 */
export function saveHeadline(text) {
  if (!text) return { savedAt: null, progress: null };
  const head = text.slice(0, 1200); // 日本語は1文字が \uXXXX の6文字になる
  const at = /"savedAt"\s*:\s*"([^"]+)"/.exec(head)?.[1];
  const savedAt = at ? new Date(at) : null;
  let progress = null;
  const match = /"progress"\s*:\s*(\{[^{}]*\})/.exec(head);
  if (match) {
    try {
      progress = JSON.parse(match[1]);
    } catch { /* 読めなければ出さない */ }
  }
  return { savedAt: savedAt && !Number.isNaN(savedAt.getTime()) ? savedAt : null, progress };
}

/** 日時の表示（2026/12/16 10:05） */
export function formatSaveDate(date) {
  if (!date) return '';
  return date.toLocaleString('ja-JP', { year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}
