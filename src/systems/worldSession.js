/**
 * worldSession.js
 * どのワールド（サイズ・シード）で起動するかを決める。
 *
 * 地形・鉱床はシード値とサイズから生成するので、別のワールドに切り替えるときは
 * 「次に開くワールド」を一時保存してページを読み込み直す（新しいワールド・別シードのセーブの読み込み）。
 * 一時保存は sessionStorage、使えない環境では window.name を使う（どちらもこのタブの中だけ）。
 */
import { saveStore } from '../core/saveStore.js';

const PENDING_KEY = 'factory-proto-pending-world';
const WINDOW_NAME_PREFIX = 'factory-proto-pending:';

export function readPendingWorld() {
  let text = null;
  try {
    text = window.sessionStorage.getItem(PENDING_KEY);
  } catch {
    text = null;
  }
  if (!text && typeof window.name === 'string' && window.name.startsWith(WINDOW_NAME_PREFIX)) text = window.name.slice(WINDOW_NAME_PREFIX.length);
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export function clearPendingWorld() {
  try {
    window.sessionStorage.removeItem(PENDING_KEY);
  } catch {
    // 使えない環境では何もしない
  }
  if (typeof window.name === 'string' && window.name.startsWith(WINDOW_NAME_PREFIX)) window.name = '';
}

/** 次に開くワールドを保存してページを読み込み直す */
export function reloadIntoWorld(pending) {
  const text = JSON.stringify(pending);
  let stored = false;
  try {
    window.sessionStorage.setItem(PENDING_KEY, text);
    stored = true;
  } catch {
    stored = false;
  }
  if (!stored) window.name = WINDOW_NAME_PREFIX + text;
  window.location.reload();
}

/** ブラウザ内セーブ（この端末かクラウドの新しい方、saveStore）のワールド設定（サイズ・シード）だけを読む */
export function browserSaveWorld() {
  try {
    const text = saveStore.get();
    if (!text) return null;
    const saved = JSON.parse(text);
    return saved?.world ? { ...saved.world, generator: saved.world.generator ?? 1 } : null;
  } catch {
    return null;
  }
}

/**
 * 設定（{ name, size, seed, startBiome }）から、生成に使うワールド設定を作る
 * @param {object} base config.json の world
 */
export function makeWorldConfig(base, settings = {}) {
  const size = base.sizes?.[settings.size] ? settings.size : base.size ?? 'small';
  const entry = base.sizes?.[size];
  // endless: 本当の無限ワールド（2026-12-03）。端が無いので大きさは Infinity（座標は原点を中心に負の方向にも続く）
  const endless = Boolean(entry?.endless);
  const side = endless ? Infinity : entry?.side ?? base.sizeX ?? 64;
  const seed = Number.isFinite(Number(settings.seed)) ? Number(settings.seed) >>> 0 : base.seed;
  // chunked: 巨大ワールド（チャンクごとに必要な所だけ作る。chunkWorld.js）
  // generator: 地形の作り方の版（2026-12-05）。新しいワールドは 2（平らで開けた地形・海辺・大きい川）、
  // 0.7.0 より前のセーブは 1 のまま（同じシードで同じ地形）。版 2 はどの大きさでもチャンク方式で作る
  // 1.0.0（2026-12-08）: 新しいワールドは 3（浅瀬と沖・小川と大河・台地・間欠泉・丘陵・疎林・資源の距離帯）。古いセーブは保存された版のまま
  // 2.23.0（2026-12-23）: 新しいワールドは 4（硫黄は間欠泉の土地にだけ出る。砂漠の中にも間欠泉の土地ができる。ほかの地形は 3 と同じ。仕様 #409）
  // 2.55.0（2026-12-24）: 新しいワールドは 5（最初の所に巨大Hub 28×22 の入る平らな土地があり、最初の鉱床はその外。ほかは 4 と同じ。仕様 #760）
  // 2.105.0（2026-12-30）: 新しいワールドは 6（鉄・銅・石灰岩・石炭の鉱床が2つ1組で並び、原油・石英・ボーキサイト・硫黄が4分の3の距離に近づく。仕様 #851。
  // 地形は始まりの場所を特別扱いせずに作り、選んだバイオーム startBiome の中から降りる場所を選ぶ。仕様 #849）
  // 2.107.0（2026-12-30）: 新しいワールドは 7（似たバイオームを離し、狭いバイオームを周りに合わせる。仕様 #863・#864。ほかの作り方は 6 と同じ）
  // 2.108.0（2026-12-30）: 新しいワールドは 8（1段の段差は、ゆるい所なら坂、きつい所なら段にする。仕様 #866。地面の段とバイオームは 7 と同じ）
  // 2.120.0（2027-01-01）: 新しいワールドは 9（間欠泉の土地は荒地の中だけ。仕様 #863）
  // 2.122.0（2027-01-01）: 新しいワールドは 10（盆地・扇状地・谷底平野・河岸段丘・平野の台地・砂丘・三角州。間欠泉は山岳の谷と山すそ。仕様 #873）
  const generator = Number(settings.generator ?? 10);
  const startBiome = generator >= 6 ? (base.startBiomes?.[settings.startBiome] ? settings.startBiome : Object.keys(base.startBiomes ?? {})[0]) : undefined;
  return { ...base, name: cleanWorldName(settings.name), size, seed, startBiome, sizeX: side, sizeZ: side, endless, generator, chunkedWorld: endless || Boolean(entry?.chunked) || generator >= 2 };
}

/** ワールド名（仕様 #832）の長さの上限と、入力された名前の整え方。空なら名前なし */
export const WORLD_NAME_MAX = 20;
export const cleanWorldName = (text) => String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, WORLD_NAME_MAX);

/** 文字列のシード（数字以外も可）を32bitの数にする */
export function seedFromText(text) {
  const trimmed = String(text ?? '').trim();
  if (!trimmed) return Math.floor(Math.random() * 0xffffffff) >>> 0;
  if (/^\d+$/.test(trimmed)) return Number(trimmed) >>> 0;
  let hash = 2166136261;
  for (let i = 0; i < trimmed.length; i += 1) {
    hash ^= trimmed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

/** ワールドを作るときに選ぶチュートリアルの始め方 [値, 名前, 説明]（2026-12-31 ユーザー決定） */
export const TUTORIAL_MODES = [['guided', '案内あり', '課題と案内'], ['plain', '案内なし', '課題だけ'], ['skip', 'スキップ', 'Hub完成から']];
/** 始め方をワールドの設定に直す（tutorial: false = 課題ごと飛ばす、guide: false = 課題は進めるが案内を出さない） */
export const tutorialSettings = (mode) => ({ tutorial: mode !== 'skip', guide: mode !== 'plain' });
