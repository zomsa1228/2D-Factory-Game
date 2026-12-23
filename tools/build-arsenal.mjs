#!/usr/bin/env node
/**
 * build-arsenal.mjs — 銃の素材パック（RETROFLESHED Arsenal 128）から、ゲームで使う分だけを軽くして assets/guns/arsenal/ に書き出す。
 *
 * 使い方（パックはリポジトリに入れない。itch.io から落として展開した4つのフォルダがある場所を渡す）:
 *   npm i @gltf-transform/core @gltf-transform/functions @gltf-transform/extensions sharp
 *   node tools/build-arsenal.mjs <展開したフォルダ>
 *     <展開したフォルダ>/
 *       RetroFleshed_Arsenal128_v2_GameReady_256_Lossless/
 *       RetroFleshed_Arsenal128_v2_GameReady_512_Lossless/（タブレット用）
 *       RetroFleshed_Arsenal128_v2_GameReady_1024_Lossless/（PC用）
 *       RetroFleshed_Arsenal128_v2_Ammo_Attachments_MuzzleVFX/
 *       RetroFleshed_Arsenal128_v2_RealAudio_CC0_WAV_OGG/
 *
 * 書き出す物（使う銃・部品は data/items/items.json の equip.model / attachment.model / iconModel から決める）:
 *   guns/<id>.glb        銃の形（LOD0。動く部品・ソケットの名前はそのまま、テクスチャは外す）
 *   tex256/<id>.jpg      銃の色のテクスチャ 256px（ふだん）
 *   tex512/<id>.jpg      同じく 512px（タブレット）
 *   tex1024/<id>.webp    同じく 1024px（PC。JPEG の半分ほどで同じ画質になる WebP）
 *   att/<id>.glb         アタッチメント（LOD1＋256px の色テクスチャを中に入れる）
 *   flash/<id>.glb       マズルフラッシュ（4×4 コマの炎、テクスチャは 256px）
 *   ammo/<id>.glb        弾と空薬莢（LOD1＋256px）
 *   sounds/<clip>.mp3    実銃音（CC0、OGG → MP3。iPhone の Safari でも鳴るように）
 *   表（manifest）       ソケット・動く部品・寸法・マズルフラッシュ・音の割り当て（パックの表から必要な分だけ）
 * 上の1つずつのファイルは最後に数個の .bin（guns-a（拳銃・SMG・ショットガン）/ guns-b（ライフル・狙撃・機関銃・レバー）/ tex512 / tex1024 / common（表・部品・音））にまとめ、
 * manifest.files に場所を書く（遊べる版のファイル数の上限のため）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { prune, dedup, quantize } from '@gltf-transform/functions';
import sharp from 'sharp';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const PACKS = path.resolve(process.argv[2] ?? '.');
const OUT = path.join(ROOT, 'assets', 'guns', 'arsenal');
const SOUND_OUT = path.join(OUT, '_sounds'); // 作業用（最後に sounds.bin にまとめて消す）
const P256 = path.join(PACKS, 'RetroFleshed_Arsenal128_v2_GameReady_256_Lossless');
const P512 = path.join(PACKS, 'RetroFleshed_Arsenal128_v2_GameReady_512_Lossless');
const P1024 = path.join(PACKS, 'RetroFleshed_Arsenal128_v2_GameReady_1024_Lossless');
const EXTRA = path.join(PACKS, 'RetroFleshed_Arsenal128_v2_Ammo_Attachments_MuzzleVFX');
const AUDIO = path.join(PACKS, 'RetroFleshed_Arsenal128_v2_RealAudio_CC0_WAV_OGG', 'audio');

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const items = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'items', 'items.json'), 'utf8')).items;
const gunModels = [...new Set(items.filter((i) => i.equip?.gunClass && i.equip.model).map((i) => i.equip.model))];
const attModels = [...new Set(items.filter((i) => i.attachment?.model).map((i) => i.attachment.model))];
const manifest = JSON.parse(fs.readFileSync(path.join(P256, 'ARSENAL_128_MANIFEST.json'), 'utf8'));
const weapons = new Map(manifest.weapons.map((w) => [w.id, w]));
const flashProfiles = JSON.parse(fs.readFileSync(path.join(EXTRA, 'muzzle_flashes', 'muzzle_flash_profiles.json'), 'utf8')).profiles;
const audioProfiles = JSON.parse(fs.readFileSync(path.join(AUDIO, 'audio_profiles.json'), 'utf8'));

for (const dir of ['guns', 'tex256', 'tex512', 'tex1024', 'att', 'flash', 'ammo']) fs.mkdirSync(path.join(OUT, dir), { recursive: true });
fs.mkdirSync(SOUND_OUT, { recursive: true });

const jpg = (file, size) => sharp(file).resize(size, size, { fit: 'fill' }).flatten({ background: '#000' }).jpeg({ quality: 86, mozjpeg: true }).toBuffer();

/** 形だけ残す: テクスチャを外し、使わない頂点データ（接線）を捨てて量子化 */
async function slimGeometry(doc) {
  for (const mat of doc.getRoot().listMaterials()) {
    mat.setBaseColorTexture(null).setNormalTexture(null).setOcclusionTexture(null).setMetallicRoughnessTexture(null).setEmissiveTexture(null);
  }
  for (const mesh of doc.getRoot().listMeshes()) for (const prim of mesh.listPrimitives()) prim.setAttribute('TANGENT', null);
  await doc.transform(prune({ keepAttributes: true, keepLeaves: true }), dedup(), quantize({ quantizeNormal: 10, quantizeTexcoord: 12, quantizePosition: 14 }));
}

/** 色テクスチャ1枚を JPEG にして入れ直す（ほかのテクスチャは外す） */
async function embedAlbedo(doc, albedoFile, size) {
  const root = doc.getRoot();
  const buf = albedoFile && fs.existsSync(albedoFile) ? await jpg(albedoFile, size) : null;
  let tex = null;
  for (const mat of root.listMaterials()) {
    const had = Boolean(mat.getBaseColorTexture());
    mat.setNormalTexture(null).setOcclusionTexture(null).setMetallicRoughnessTexture(null).setEmissiveTexture(null);
    if (had) {
      if (buf) {
        tex ??= doc.createTexture('albedo').setImage(buf).setMimeType('image/jpeg');
        mat.setBaseColorTexture(tex);
      } else mat.setBaseColorTexture(null);
    }
  }
  for (const mesh of root.listMeshes()) for (const prim of mesh.listPrimitives()) prim.setAttribute('TANGENT', null);
  await doc.transform(prune({ keepAttributes: true, keepLeaves: true }), dedup(), quantize({ quantizeNormal: 10, quantizeTexcoord: 12, quantizePosition: 14 }));
}

const out = { version: 1, guns: {}, attachments: {}, flashes: {}, ammo: {}, sounds: [] };
const sounds = new Set();

// ---- 銃 ----
for (const id of gunModels) {
  const w = weapons.get(id);
  if (!w) throw new Error(`パックに無い銃: ${id}`);
  const rel = (dir) => path.join(dir, 'models', 'lod0', w.class, `${id}_LOD0.gltf`);
  const doc = await io.read(rel(P256));
  await slimGeometry(doc);
  await io.write(path.join(OUT, 'guns', `${id}.glb`), doc);
  const albedo = (dir) => path.join(dir, 'textures', w.class, id, 'albedo.png');
  fs.writeFileSync(path.join(OUT, 'tex256', `${id}.jpg`), await jpg(albedo(P256), 256));
  fs.writeFileSync(path.join(OUT, 'tex512', `${id}.jpg`), await jpg(albedo(P512), 512));
  await sharp(albedo(P1024)).flatten({ background: '#000' }).webp({ quality: 80, effort: 6 }).toFile(path.join(OUT, 'tex1024', `${id}.webp`));
  const a = audioProfiles[id] ?? w.audio_profile ?? {};
  for (const clip of [a.fire_close, a.suppressed, ...(a.foley ?? [])]) if (clip) sounds.add(clip);
  out.guns[id] = {
    name: w.name, caliber: w.caliber_id, flash: w.muzzle_flash_profile, reload: w.reload_archetype, dims: w.dims_m,
    parts: w.articulated_parts.map((p) => p.slice(id.length + 1)), sockets: w.sockets,
    audio: { fire: a.fire_close ?? null, suppressed: a.suppressed ?? null, foley: a.foley ?? [] },
  };
}

// ---- アタッチメント ----
for (const id of attModels) {
  const doc = await io.read(path.join(EXTRA, 'attachments', 'lods', `${id}_LOD1.glb`));
  await embedAlbedo(doc, path.join(EXTRA, 'attachments', 'textures_256', id, 'albedo.png'), 256);
  await io.write(path.join(OUT, 'att', `${id}.glb`), doc);
  out.attachments[id] = true;
}

// ---- マズルフラッシュ（使う銃の分） ----
for (const id of new Set(Object.values(out.guns).map((g) => g.flash).concat(['mf_suppressed_subsonic']))) {
  const doc = await io.read(path.join(EXTRA, 'muzzle_flashes', 'glb', `${id}.glb`));
  for (const tex of doc.getRoot().listTextures()) {
    const img = await sharp(Buffer.from(tex.getImage())).resize(256, 256).png({ compressionLevel: 9 }).toBuffer();
    tex.setImage(img).setMimeType('image/png');
  }
  await doc.transform(prune(), dedup());
  await io.write(path.join(OUT, 'flash', `${id}.glb`), doc);
  const p = flashProfiles[id] ?? {};
  out.flashes[id] = { scale: p.scale_m ?? 0.2, decayMs: p.decay_ms ?? 40, intensity: p.intensity ?? 5 };
}

// ---- 弾（使う口径と、弾のアイコンの元） ----
const calibers = new Set(Object.values(out.guns).map((g) => g.caliber));
for (const item of items) if (item.iconModel) calibers.add(item.iconModel.replace(/^ammo_/, ''));
for (const cal of calibers) {
  for (const suffix of ['', '_spent']) {
    const name = `ammo_${cal}${suffix}`;
    const src = path.join(EXTRA, 'ammo', 'lods', `${name}_LOD1.glb`);
    if (!fs.existsSync(src)) continue;
    const doc = await io.read(src);
    await embedAlbedo(doc, path.join(EXTRA, 'ammo', 'textures_256', cal, 'albedo.png'), 128);
    await io.write(path.join(OUT, 'ammo', `${name}.glb`), doc);
    out.ammo[name] = true;
  }
}

// ---- 音（OGG → MP3 モノラル 96kbps） ----
// 発砲音の元は数発を間を空けて録った物なので、1発ずつ切り出して最大3つの変化にする（<clip>_1.mp3 …）。
// 操作音（foley）は前後の無音だけ切る。
const find = (clip) => ['fire_close', 'suppressed', 'foley_mechanics', 'fire_mid_tail', 'bursts'].map((d) => path.join(AUDIO, d, 'ogg', `${clip}.ogg`)).find((f) => fs.existsSync(f));
const silences = (src) => {
  let log = '';
  try {
    log = execFileSync('ffmpeg', ['-hide_banner', '-i', src, '-af', 'silencedetect=noise=-35dB:d=0.15', '-f', 'null', '-'], { stdio: ['ignore', 'pipe', 'pipe'] }).toString();
  } catch (err) { log = String(err.stderr ?? ''); }
  const starts = [...log.matchAll(/silence_start: ([0-9.]+)/g)].map((m) => Number(m[1]));
  const ends = [...log.matchAll(/silence_end: ([0-9.]+)/g)].map((m) => Number(m[1]));
  return { starts, ends };
};
const TAIL = 0.45;
for (const clip of sounds) {
  const src = find(clip);
  if (!src) { console.warn('音が無い', clip); continue; }
  if (/^foley_/.test(clip)) {
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', src, '-af', 'silenceremove=start_periods=1:start_threshold=-45dB,areverse,silenceremove=start_periods=1:start_threshold=-50dB,areverse', '-ac', '1', '-b:a', '96k', path.join(SOUND_OUT, `${clip}.mp3`)]);
    out.sounds.push({ id: clip, variants: 1 });
    continue;
  }
  const { starts, ends } = silences(src);
  const shots = [];
  let from = 0;
  for (let i = 0; i < starts.length && shots.length < 3; i += 1) {
    if (starts[i] > from) shots.push([Math.max(0, from - 0.01), starts[i] + TAIL]);
    from = ends[i] ?? Infinity;
  }
  if (!shots.length) shots.push([0, 1.2]);
  shots.forEach(([a, b], i) => {
    const len = Math.min(1.6, b - a);
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-ss', String(a), '-t', String(len), '-i', src,
      '-af', `afade=t=out:st=${Math.max(0, len - 0.25).toFixed(3)}:d=0.25`, '-ac', '1', '-b:a', '96k', path.join(SOUND_OUT, `${clip}_${i + 1}.mp3`)]);
  });
  out.sounds.push({ id: clip, variants: shots.length });
}
fs.rmSync(path.join(SOUND_OUT, 'tmp'), { recursive: true, force: true });
out.sounds.sort((a, b) => a.id.localeCompare(b.id));

// ---- まとめる（.bin） ----
// 遊べる版は置けるファイルの数に上限があるので、1つずつのファイルを数個の .bin にまとめる。
// 銃は2つ（銃のモデル＋256px の色テクスチャ）、512px と 1024px のテクスチャ、common（表・アタッチメント・炎・弾・音）。
// manifest.files に「元のパス → [まとめたファイル, 始まり, 長さ]」を入れ、ゲームは必要なまとまりを1回だけ読んで切り出す。
const GROUP = { pistol: 'a', revolver: 'a', mp: 'a', smg: 'a', carbine: 'a', shotgun: 'a' }; // ほかは b（ライフル・狙撃・機関銃・レバー）
const classOf = new Map(items.filter((i) => i.equip?.model).map((i) => [i.equip.model, i.equip.gunClass]));
const bins = new Map();
const put = (bin, rel, file) => {
  if (!fs.existsSync(file)) return;
  if (!bins.has(bin)) bins.set(bin, []);
  bins.get(bin).push([rel, fs.readFileSync(file)]);
};
for (const id of Object.keys(out.guns)) {
  const bin = `guns-${GROUP[classOf.get(id)] ?? 'b'}.bin`;
  put(bin, `guns/${id}.glb`, path.join(OUT, 'guns', `${id}.glb`));
  put(bin, `tex256/${id}.jpg`, path.join(OUT, 'tex256', `${id}.jpg`));
  put('tex512.bin', `tex512/${id}.jpg`, path.join(OUT, 'tex512', `${id}.jpg`));
  put('tex1024.bin', `tex1024/${id}.webp`, path.join(OUT, 'tex1024', `${id}.webp`));
}
for (const kind of ['att', 'flash', 'ammo']) for (const f of fs.readdirSync(path.join(OUT, kind)).sort()) put('common.bin', `${kind}/${f}`, path.join(OUT, kind, f));
for (const f of fs.readdirSync(SOUND_OUT).filter((n) => n.endsWith('.mp3')).sort()) put('common.bin', `sounds/${f}`, path.join(SOUND_OUT, f));
out.files = {};
for (const f of fs.readdirSync(OUT).filter((n) => n.endsWith('.bin') || n.endsWith('.b64.txt'))) fs.rmSync(path.join(OUT, f));
for (const [bin, list] of bins) {
  let offset = 0;
  for (const [rel, buf] of list) {
    out.files[rel] = [bin, offset, buf.length];
    offset += buf.length;
  }
}
// common.bin の頭に表（manifest）を入れる: [表の長さ 4バイト（little endian）][表の JSON][部品と音]。
// common.bin の中の位置は「表の後ろ」から数える
for (const [bin, list] of bins) {
  const body = Buffer.concat(list.map(([, buf]) => buf));
  // 遊べる版はバイナリのファイルを置けないので base64 の文字で書く（x.bin → x.b64.txt）
  const write = (buf) => fs.writeFileSync(path.join(OUT, bin.replace(/\.bin$/, '.b64.txt')), buf.toString('base64'));
  if (bin !== 'common.bin') { write(body); continue; }
  const json = Buffer.from(JSON.stringify(out));
  const head = Buffer.alloc(4);
  head.writeUInt32LE(json.length, 0);
  write(Buffer.concat([head, json, body]));
}
for (const dir of ['guns', 'tex256', 'tex512', 'tex1024', 'att', 'flash', 'ammo']) fs.rmSync(path.join(OUT, dir), { recursive: true, force: true });
fs.rmSync(SOUND_OUT, { recursive: true, force: true });

fs.rmSync(path.join(OUT, 'manifest.json'), { force: true });
console.log(`guns ${Object.keys(out.guns).length} attachments ${Object.keys(out.attachments).length} flashes ${Object.keys(out.flashes).length} ammo ${Object.keys(out.ammo).length} sounds ${out.sounds.length}`);
