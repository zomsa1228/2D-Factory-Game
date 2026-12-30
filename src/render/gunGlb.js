/**
 * gunGlb.js — 銃のモデル（2026-12-16 銃の全面入れ替え）。
 * 素材は RETROFLESHED Arsenal 128（作者・ライセンスは THIRD-PARTY-NOTICES.md）を tools/build-arsenal.mjs で軽くした物
 * （assets/guns/arsenal/）。銃は1丁ずつ、初めて持ったときに読み込む。読み込むまでと読み込めなかったときは itemModels の
 * 手作りモデルで描く（weaponModels.js）。
 *
 * - パックの銃は実寸（m）で、持つ所・銃口などに名前の付いた点（Socket_Grip / Socket_Muzzle / Socket_Handguard /
 *   Socket_Optic / Socket_Eject）がある。ゲームの決まり（原点 = 握り、+Z = 銃口、+Y = 上、単位 m）にこの点からそろえる。
 * - 動く部品（マガジン・ボルト・スライド・ポンプ・シリンダー・レバー・撃鉄・引き金など）は名前で探し、装填と発砲の動きで動かす。
 * - 色はテクスチャ（256・512・1024px。端末で選ぶ: weaponModels.js の gunLibrary）。材質は世界の他の物とそろえて StandardMaterial にする。
 * - アタッチメント（サイト・マズル・グリップなど）とマズルフラッシュ・弾もパックのモデル（AttachmentLibrary）。
 */
import { paletteColor } from './animalGlb.js';
import { ironSightsOf } from './ironSights.js';

const { TransformNode, StandardMaterial, Color3, Vector3 } = BABYLON;

export const ARSENAL_BASE = 'assets/guns/arsenal/';
const PROFILE_STEP = 0.005;

/** 元から載っているスコープ（Glass の部品がある銃）の倍率とレティクル */
const BUILT_IN_SCOPE = {
  gun_sniper_remington_m24: 6, gun_sniper_ai_awm: 8, gun_sniper_remington_msr: 8, gun_sniper_barrett_m82a1: 6,
  gun_dmr_dragunov_svd: 4, gun_dmr_mk14_ebr: 4, gun_bullpup_sa80_l85a2: 4, gun_ww2_mosin_nagant_pu: 3,
};
const SCOPE_RETICLE = { 3: 'sights/zoom-3x-cross.svg', 4: 'sights/scope4-2-cross.svg', 6: 'sights/zoom-6x-duplex.svg', 8: 'sights/zoom-8x-mildot.svg' };

/** パックの部品の名前（銃のIDのあと）→ ゲームでの役目。上ほど優先 */
const PART_RULES = [
  ['mag', /^(Magazine|Drum_Mag|Pan_Magazine|Ammo_Box|Ammo_Drum)$/],
  ['slide', /^Slide$/],
  ['pump', /^Pump$/],
  ['barrel', /^Barrel_Hinge$/],
  ['cylinder', /^Cylinder$/],
  ['crane', /^Crane$/],
  ['lever', /^Lever$/],
  ['hammer', /^Hammer$/],
  ['trigger', /^Trigger$/],
  ['cover', /^Top_Cover$/],
  ['clip', /^(Stripper_Clip|EnBloc_Clip)$/],
  ['glass', /^Glass$/],
];
/** ボルト: ボルトアクションの銃は Bolt、ほかはコッキングハンドル（無ければ Bolt） */
const BOLT_ACTIONS = new Set(['bolt_action', 'bolt_internal']);

/** 複製した部品に元の名前を覚えさせる（複製は名前の頭に印が付くため） */
function tagNames(rootNodes, prefix) {
  for (const node of rootNodes) {
    for (const child of [node, ...node.getDescendants(false)]) {
      child.metadata = { ...(child.metadata ?? {}), gunPartName: child.name.startsWith(prefix) ? child.name.slice(prefix.length) : child.name };
    }
  }
}

/** 部品の点を銃口の側へ distance（m）ずらす */
function pushForward(meshes, toGun, distance) {
  for (const mesh of meshes) {
    if (!mesh.getTotalVertices()) continue;
    const shift = Vector3.TransformNormal(new Vector3(0, 0, distance), BABYLON.Matrix.Invert(mesh.computeWorldMatrix(true).multiply(toGun)));
    const pos = mesh.getVerticesData('position');
    for (let i = 0; i < pos.length; i += 3) { pos[i] += shift.x; pos[i + 1] += shift.y; pos[i + 2] += shift.z; }
    mesh.setVerticesData('position', pos);
    mesh.refreshBoundingInfo();
  }
}

/** 円盤の軸が横を向いているドラム（弾は銃身と平行に並ぶので、軸も銃身と平行が正しい。2026-12-30 ユーザー「ドラムマガジンの方向おかしくない?」） */
const SIDE_DRUMS = new Set(['gun_ww2_thompson_m1928', 'gun_lmg_rpk74_drum', 'gun_sg_aa12_auto']);

/** ドラムの円盤と、円盤に付いた物を、縦の軸で90度回す。上の差し込み口はそのまま（つながっている面のまとまりごとに、高さで見分ける） */
function turnDrum(mesh, toGun) {
  const pos = mesh.getVerticesData('position');
  const normal = mesh.getVerticesData('normal');
  const index = mesh.getIndices();
  const M = mesh.computeWorldMatrix(true).multiply(toGun);
  const back = BABYLON.Matrix.Invert(M);
  const at = [];
  const link = [];
  const find = (i) => { while (link[i] !== i) i = link[i]; return i; };
  const same = new Map();
  for (let i = 0; i < pos.length / 3; i += 1) {
    at.push(Vector3.TransformCoordinates(Vector3.FromArray(pos, i * 3), M));
    link.push(i);
    const key = at[i].asArray().map((v) => v.toFixed(4)).join();
    if (same.has(key)) link[i] = find(same.get(key));
    else same.set(key, i);
  }
  for (let i = 0; i < index.length; i += 3) {
    link[find(index[i])] = find(index[i + 1]);
    link[find(index[i + 1])] = find(index[i + 2]);
  }
  const groups = new Map();
  at.forEach((p, i) => {
    const k = find(i);
    const g = groups.get(k) ?? groups.set(k, { list: [], min: p.clone(), max: p.clone() }).get(k);
    g.list.push(i);
    g.min.minimizeInPlace(p);
    g.max.maximizeInPlace(p);
  });
  const all = [...groups.values()];
  const top = Math.max(...all.map((g) => g.max.y));
  const low = Math.min(...all.map((g) => g.min.y));
  const drum = all.reduce((a, b) => (b.max.y - b.min.y > a.max.y - a.min.y ? b : a));
  const cx = (drum.min.x + drum.max.x) / 2;
  const cz = (drum.min.z + drum.max.z) / 2;
  for (const g of all) {
    if ((g.min.y + g.max.y) / 2 > top - (top - low) * 0.25) continue;
    for (const i of g.list) {
      const p = at[i];
      Vector3.TransformCoordinates(new Vector3(cx - (p.z - cz), p.y, cz + (p.x - cx)), back).toArray(pos, i * 3);
      const n = Vector3.TransformNormal(Vector3.FromArray(normal, i * 3), M);
      Vector3.TransformNormal(new Vector3(-n.z, n.y, n.x), back).normalize().toArray(normal, i * 3);
    }
  }
  mesh.setVerticesData('position', pos);
  mesh.setVerticesData('normal', normal);
  mesh.refreshBoundingInfo();
}

/**
 * MP7 の照門の板の直し: 元のモデルは穴の側が面でふさがり、まわりの板の面が無い（向こうが見えず、板が浮いて見える）。
 * 穴をふさぐ面を外し、穴と板の外形の間に面を張る。値は銃の座標（m）
 */
function openPeepHole(meshes, toGun, { y, z, hole, plate }) {
  for (const mesh of meshes) {
    const pos = mesh.getTotalVertices() ? mesh.getVerticesData('position') : null;
    const index = pos && mesh.getIndices();
    if (!index) continue;
    const M = mesh.computeWorldMatrix(true).multiply(toGun);
    const at = [];
    for (let i = 0; i < pos.length; i += 3) at.push(Vector3.TransformCoordinates(new Vector3(pos[i], pos[i + 1], pos[i + 2]), M));
    const plane = (i) => z.findIndex((d) => Math.abs(at[i].z - d) < 2e-4);
    const radius = (i) => Math.hypot(at[i].x, at[i].y - y);
    const data = Object.fromEntries(['position', 'normal', 'uv'].map((kind) => [kind, Array.from(mesh.getVerticesData(kind) ?? [])]));
    const keep = [];
    const caps = [null, null]; // 面ごとの、ふさいでいた三角形の1つ（向きと法線を借りる）
    const inner = [new Map(), new Map()];
    for (let i = 0; i < index.length; i += 3) {
      const tri = [index[i], index[i + 1], index[i + 2]];
      const side = plane(tri[0]);
      if (side >= 0 && tri.every((v) => plane(v) === side && radius(v) < hole)) {
        caps[side] ??= tri;
        for (const v of tri) inner[side].set(`${at[v].x.toFixed(4)},${at[v].y.toFixed(4)}`, v);
      } else keep.push(...tri);
    }
    if (!caps[0] || !caps[1]) continue;
    const turn = (v) => Math.atan2(at[v].y - y, at[v].x);
    const cross = (a, b, c) => (at[b].x - at[a].x) * (at[c].y - at[a].y) - (at[b].y - at[a].y) * (at[c].x - at[a].x);
    for (const side of [0, 1]) {
      const outer = new Map();
      for (let v = 0; v < at.length; v += 1) if (plane(v) === side && radius(v) > hole && radius(v) < plate && Math.abs(at[v].x) > 0.0045 && !(Math.abs(at[v].x) < 0.0067 && Math.abs(at[v].y - y) < 0.002)) outer.set(`${at[v].x.toFixed(4)},${at[v].y.toFixed(4)}`, v);
      const add = (v) => {
        for (const [kind, size] of [['position', 3], ['normal', 3], ['uv', 2]]) {
          const from = kind === 'position' ? v : caps[side][0]; // 色も1か所から取る（絵が引き伸ばされないように）
          for (let k = 0; k < size; k += 1) if (data[kind].length) data[kind].push(data[kind][from * size + k]);
        }
        at.push(at[v]);
        return at.length - 1;
      };
      const loop = (map) => [...map.values()].sort((a, b) => turn(a) - turn(b)).map(add);
      const [a, b] = [loop(inner[side]), loop(outer)];
      const front = cross(...caps[side]) > 0;
      const push = (p, q, r) => keep.push(...(cross(p, q, r) > 0 === front ? [p, q, r] : [p, r, q]));
      // 2つの輪を角度の順にたどって帯を張る
      const angle = (ring, i) => turn(ring[i % ring.length]) + (i >= ring.length ? Math.PI * 2 : 0);
      for (let i = 0, j = 0; i < a.length || j < b.length;) {
        const p = a[i % a.length];
        const q = b[j % b.length];
        if (j >= b.length || (i < a.length && angle(a, i + 1) <= angle(b, j + 1))) push(p, q, a[(i += 1) % a.length]);
        else push(p, q, b[(j += 1) % b.length]);
      }
    }
    for (const kind of Object.keys(data)) if (data[kind].length) mesh.setVerticesData(kind, data[kind]);
    mesh.setIndices(keep, at.length);
  }
}

const loadContainer = (url, scene) => (BABYLON.LoadAssetContainerAsync
  ? BABYLON.LoadAssetContainerAsync(url, scene, { pluginExtension: '.glb' })
  : BABYLON.SceneLoader.LoadAssetContainerAsync('', url, scene, null, '.glb'));

/**
 * まとめたファイル（*.bin を base64 にした *.b64.txt、tools/build-arsenal.mjs）から1つを取り出して blob: の URL にする。
 * まとめは必要になったときに1回だけ読む（銃は種類ごとの2つ、512px と 1024px のテクスチャ、部品と音）。
 * @param {string} rel 元のパス（例 'guns/gun_rifle_ak47_akm.glb'、'sounds/foley_ak_dry_fire.mp3'）
 * @returns {Promise<string|null>}
 */
const binPromises = new Map();
function decodeBase64(text) {
  if (typeof Uint8Array.fromBase64 === 'function') return Uint8Array.fromBase64(text);
  const raw = atob(text);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}
const fileUrls = new Map();
function readBin(bin) {
  if (!binPromises.has(bin)) {
    // 遊べる版はバイナリのファイルを置けないので、中身は base64 の文字（x.bin → x.b64.txt）
    const file = bin.replace(/\.bin$/, '.b64.txt');
    binPromises.set(bin, fetch(`${ARSENAL_BASE}${file}`).then((r) => {
      if (!r.ok) throw new Error(`${file} ${r.status}`);
      return r.text();
    }).then((text) => decodeBase64(text.trim()).buffer));
  }
  return binPromises.get(bin);
}
export function arsenalUrl(rel) {
  if (fileUrls.has(rel)) return fileUrls.get(rel);
  const job = Promise.all([arsenalManifest(), commonHead()]).then(([manifest, headSize]) => {
    const entry = manifest.files?.[rel];
    if (!entry) return null;
    const [bin, offset, length] = entry;
    const skip = bin === 'common.bin' ? headSize : 0; // common.bin は頭に表が入っている
    return readBin(bin).then((buffer) => {
      const type = rel.endsWith('.glb') ? 'model/gltf-binary' : rel.endsWith('.jpg') ? 'image/jpeg' : rel.endsWith('.webp') ? 'image/webp' : rel.endsWith('.mp3') ? 'audio/mpeg' : 'application/octet-stream';
      return URL.createObjectURL(new Blob([new Uint8Array(buffer, skip + offset, length)], { type }));
    });
  });
  fileUrls.set(rel, job);
  job.catch(() => fileUrls.delete(rel));
  return job;
}

/** 銃の色テクスチャの場所（256px は銃のモデルと同じまとめ、512px・1024px は別のまとめ） */
const TEXTURE_FILES = { 256: (model) => `tex256/${model}.jpg`, 512: (model) => `tex512/${model}.jpg`, 1024: (model) => `tex1024/${model}.webp` };

/** パックの表（ソケット・部品・音・まとめの中の場所など）。common.bin の頭に入っている。1回だけ読む */
let manifestPromise = null;
let headPromise = null;
function commonHead() {
  headPromise ??= readBin('common.bin').then((buffer) => 4 + new DataView(buffer).getUint32(0, true));
  return headPromise;
}
export function arsenalManifest() {
  manifestPromise ??= readBin('common.bin').then((buffer) => {
    const size = new DataView(buffer).getUint32(0, true);
    return JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 4, size)));
  });
  return manifestPromise;
}

/** 銃の上面・下面の高さ（z を 5mm ごとに区切った一番高い所・低い所） */
function measureProfile(meshes, toGun) {
  const bins = new Map();
  const v = new Vector3();
  for (const node of meshes) {
    node.computeWorldMatrix(true);
    const pos = node.getVerticesData('position');
    if (!pos) continue;
    const M = node.getWorldMatrix().multiply(toGun);
    for (let i = 0; i < pos.length; i += 3) {
      Vector3.TransformCoordinatesFromFloatsToRef(pos[i], pos[i + 1], pos[i + 2], M, v);
      const k = Math.round(v.z / PROFILE_STEP);
      const b = bins.get(k);
      if (!b) bins.set(k, { y: v.y, x: v.x, low: v.y, side: v.x });
      else {
        if (v.x > b.side) b.side = v.x;
        if (v.y > b.y) { b.y = v.y; b.x = v.x; }
        if (v.y < b.low) b.low = v.y;
      }
    }
  }
  const range = (z0, z1, fn) => {
    for (let k = Math.floor(Math.min(z0, z1) / PROFILE_STEP); k <= Math.ceil(Math.max(z0, z1) / PROFILE_STEP); k += 1) {
      const b = bins.get(k);
      if (b) fn(b, k * PROFILE_STEP);
    }
  };
  return {
    /** z0〜z1 の間で一番高い所（m）。何も無ければ -Infinity */
    top(z0, z1) {
      let best = -Infinity;
      range(z0, z1, (b) => { if (b.y > best) best = b.y; });
      return best;
    },
    /** z0〜z1 の間で一番低い所 */
    bottom(z0, z1) {
      let best = Infinity;
      range(z0, z1, (b) => { if (b.low < best) best = b.low; });
      return best;
    },
    /** z0〜z1 の間で一番右（+X）の所 */
    right(z0, z1) {
      let best = -Infinity;
      range(z0, z1, (b) => { if (b.side > best) best = b.side; });
      return best;
    },
    /** z0〜z1 の一番高い所の z */
    peakZ(z0, z1) {
      let best = null;
      let at = (z0 + z1) / 2;
      range(z0, z1, (b, z) => { if (!best || b.y > best.y) { best = b; at = z; } });
      return at;
    },
  };
}

/**
 * 元から付いている照門・照星を上面の形から探す（ironSights.js の表に無い銃＝元からスコープの載った銃だけ）。
 * 照星 = 銃口の近くで一番高い所、照門 = 握りの上から前寄りで一番高い所。2つの高さが大きく違えば（照門が無い・
 * キャリングハンドルなど）低い方をその高さまで作る（fpOptics の 'build'）。
 * 戻り値は fpOptics が使う形: { rear: [z, y, 'model'|'build', 形], front: [z, y, 'model'|'build'], scope? }
 */
function findIrons(profile, points, handgun, style) {
  const reach = points.muzzle.z;
  const shape = handgun ? 'pistol' : /ak|m14|svd|lever|falling|bolt_internal|break|stripper|semi_rifle/.test(style) ? 'notch' : 'aperture';
  const f0 = points.muzzle.z - Math.max(0.035, reach * (handgun ? 0.3 : 0.22));
  const fz = profile.peakZ(f0, points.muzzle.z - 0.004);
  const fy = profile.top(fz - 0.003, fz + 0.003);
  const r0 = handgun ? -0.06 : -0.04;
  const r1 = handgun ? reach * 0.35 : reach * 0.45;
  const rz = profile.peakZ(r0, r1);
  const ry = profile.top(rz - 0.003, rz + 0.003);
  if (!Number.isFinite(fy) || !Number.isFinite(ry)) return null;
  const diff = ry - fy;
  if (Math.abs(diff) <= (handgun ? 0.012 : 0.03)) return { rear: [rz, ry, 'model', shape], front: [fz, fy, 'model'] };
  // 照門の方が高い（キャリングハンドル・機関部の上が平ら）→ 照星をその高さまで立てる
  if (diff > 0) return { rear: [rz, ry, 'model', shape], front: [fz, ry, 'build'] };
  return { rear: [rz, fy, 'build', shape], front: [fz, fy, 'model'] };
}

export class GunGlbLibrary {
  constructor(scene) {
    this.scene = scene;
    this.models = new Map(); // model → { container, ... }
    this.loading = new Map();
    this.failedModels = new Set();
    this.materials = new Map();
    this.textures = new Map();
    this.version = 0; // 銃を1丁読み終わるたびに増える（持っている銃を作り直す合図）
    this.textureSize = 256;
    this.texUrls = new Map(); // 銃 → 256px の色テクスチャの blob: の URL
    this.manifest = null;
    this.ready = false; // 互換: 表を読み終えたか
    this.failed = false;
  }

  /** 互換: 表だけ読む（銃そのものは request で1丁ずつ） */
  load() {
    return arsenalManifest().then((m) => { this.manifest = m; this.ready = true; }).catch((err) => {
      this.failed = true;
      console.error('銃の表の読み込みに失敗（手作りモデルのまま）', err);
    });
  }

  /** 銃の画質（テクスチャの大きさ 256 / 512 / 1024、仕様 #435）。変えたら読み込んだ銃を読み直す */
  setTextureSize(size) {
    const next = [1024, 512].find((s) => size >= s) ?? 256;
    if (next === this.textureSize) return;
    this.textureSize = next;
    for (const tex of this.textures.values()) tex.dispose();
    this.textures.clear();
    for (const mat of this.materials.values()) mat.dispose();
    this.materials.clear();
    for (const entry of this.models.values()) entry.container.dispose();
    this.models.clear();
    this.version += 1;
  }

  /** 銃を読み込む（読み込み済み・読み込み中なら何もしない） */
  request(model) {
    if (!model || this.models.has(model) || this.loading.has(model) || this.failedModels.has(model)) return this.loading.get(model) ?? Promise.resolve();
    const size = this.textureSize;
    const job = arsenalManifest()
      .then((manifest) => {
        this.manifest = manifest;
        this.ready = true;
        const info = manifest.guns?.[model];
        if (!info) throw new Error(`表に無い銃 ${model}`);
        // まず 256px の色で出す（銃と同じまとめに入っているので待たない）。細かい物は後から差し替える
        return Promise.all([arsenalUrl(`guns/${model}.glb`), arsenalUrl(TEXTURE_FILES[256](model))]).then(([url, texUrl]) => {
          if (!url) throw new Error(`まとめに無い銃 ${model}`);
          this.texUrls.set(model, texUrl);
          return loadContainer(url, this.scene);
        }).then((container) => {
          if (size !== this.textureSize) { container.dispose(); return; } // 読み込み中に画質が変わった
          this.prepare(model, container, info);
          this.version += 1;
          if (size > 256) this.sharpen(model, size);
        });
      })
      .catch((err) => {
        this.failedModels.add(model);
        console.error('銃のモデルの読み込みに失敗（手作りモデルのまま）', model, err);
      })
      .finally(() => this.loading.delete(model));
    this.loading.set(model, job);
    return job;
  }

  /** 色テクスチャを細かい物に差し替える。読めなければ 256px のまま使う */
  sharpen(model, size) {
    return arsenalUrl(TEXTURE_FILES[size](model)).then((url) => {
      if (!url || size !== this.textureSize) return;
      const fine = new BABYLON.Texture(url, this.scene, false, false, undefined, () => {
        const old = this.textures.get(model);
        if (size !== this.textureSize || !old) { fine.dispose(); return; } // 読み込み中に画質が変わった
        for (const mat of this.materials.values()) if (mat.diffuseTexture === old) mat.diffuseTexture = fine;
        this.textures.set(model, fine);
        old.dispose();
      }, () => fine.dispose());
      fine.gammaSpace = true;
    }).catch((err) => console.warn('銃の細かいテクスチャを読めないので 256px のまま使う', model, err));
  }

  /** 全部の銃を読む（アイコンを作る道具など） */
  requestAll(models) {
    return Promise.all(models.map((m) => this.request(m)));
  }

  texture(model) {
    if (!this.textures.has(model)) {
      const url = this.texUrls.get(model);
      if (!url) return null;
      const tex = new BABYLON.Texture(url, this.scene, false, false);
      tex.gammaSpace = true;
      this.textures.set(model, tex);
    }
    return this.textures.get(model);
  }

  material(model, source) {
    const key = `${model}_${source?.name ?? 'none'}`;
    if (this.materials.has(key)) return this.materials.get(key);
    const name = source?.name ?? '';
    const mat = new StandardMaterial(`gun_mat_${key}`, this.scene);
    const albedo = source?.albedoColor ?? source?.diffuseColor ?? new Color3(0.5, 0.5, 0.5);
    if (/_PBR$/.test(name)) {
      // 銃本体: パックの色テクスチャ。暗い所が真っ黒に潰れないよう少しだけ自分で光らせる
      mat.diffuseTexture = this.texture(model);
      mat.diffuseColor = new Color3(1.25, 1.25, 1.25);
      mat.emissiveColor = new Color3(0.1, 0.1, 0.105);
      mat.specularColor = new Color3(0.2, 0.2, 0.2);
      mat.specularPower = 32;
    } else if (/glass|lens/i.test(name)) {
      // スコープのレンズ
      mat.diffuseColor = new Color3(0.06, 0.12, 0.16);
      mat.specularColor = new Color3(0.6, 0.6, 0.6);
      mat.specularPower = 64;
      mat.alpha = 0.75;
    } else {
      // 弾（真鍮・銅など）や色だけの部品
      mat.diffuseColor = paletteColor(albedo, { saturation: 0.9, min: 0.12, max: 0.75 });
      mat.specularColor = new Color3(0.25, 0.22, 0.18);
      mat.specularPower = 24;
    }
    this.materials.set(key, mat);
    return mat;
  }

  prepare(model, container, info) {
    for (const g of container.animationGroups) g.stop();
    for (const mesh of container.meshes) {
      if (!mesh.getTotalVertices || mesh.getTotalVertices() === 0) continue;
      if (mesh.material) mesh.material = this.material(model, mesh.material);
    }
    // 向き: 一度シーンに出して、握り→銃口が +Z を向くように回す
    const pivot = new TransformNode(`gun_probe_${model}`, this.scene);
    const probe = container.instantiateModelsToScene((n) => `gun_probe_${model}_${n}`, false, { doNotInstantiate: true });
    for (const node of probe.rootNodes) node.parent = pivot;
    tagNames(probe.rootNodes, `gun_probe_${model}_`);
    const all = probe.rootNodes.flatMap((n) => [n, ...n.getDescendants(false)]);
    const byName = (base) => all.find((n) => (n.metadata?.gunPartName ?? n.name) === base);
    const worldOf = (node) => { node.computeWorldMatrix(true); return node.getAbsolutePosition().clone(); };
    pivot.computeWorldMatrix(true);
    for (const n of all) n.computeWorldMatrix?.(true);
    const gripNode = byName('Socket_Grip');
    const muzzleNode = byName('Socket_Muzzle');
    const G0 = gripNode ? worldOf(gripNode) : Vector3.Zero();
    const M0 = muzzleNode ? worldOf(muzzleNode) : new Vector3(0, 0, 1);
    const dir = M0.subtract(G0);
    const yaw = -Math.atan2(dir.x, dir.z);
    pivot.rotation.y = yaw;
    pivot.computeWorldMatrix(true);
    for (const n of all) n.computeWorldMatrix?.(true);
    const G = gripNode ? worldOf(gripNode) : Vector3.Zero();
    const rel = (node) => (node ? worldOf(node).subtract(G) : null);
    const meshes = all.filter((n) => n.getTotalVertices?.() > 0);
    const toGun = BABYLON.Matrix.Translation(-G.x, -G.y, -G.z);
    if (model === 'gun_pistol_desert_eagle_50') pushForward(meshes.filter((m) => /Ammo_Visible/.test(m.name)), toGun, 0.007); // 弾の底がグリップの後ろへ突き出ている
    if (model === 'gun_smg_hk_mp7a1') openPeepHole(meshes, toGun, { y: 0.1153, z: [-0.0463, -0.0507], hole: 0.0032, plate: 0.02 });
    // 照門・照星を探す上面の形には、撃鉄・レバー・二脚など照準線に関係ない動く部品を入れない
    const partOf = (n) => { for (let p = n; p; p = p.parent) { const b = p.metadata?.gunPartName ?? ''; if (b.startsWith(`${model}_`)) return b.slice(model.length + 1); } return ''; };
    if (SIDE_DRUMS.has(model)) for (const m of meshes) if (!/Ammo_Visible/.test(m.name) && /^(Magazine|Drum_Mag)$/.test(partOf(m))) turnDrum(m, toGun);
    const SKIP = /^(Hammer|Lever|Trigger|Bipod|Selector|Ammo_Visible|Top_Lever|Charging_Handle|Stripper_Clip|EnBloc_Clip)$/;
    const profile = measureProfile(meshes.filter((m) => !SKIP.test(partOf(m))), toGun);
    let min = new Vector3(Infinity, Infinity, Infinity);
    let max = new Vector3(-Infinity, -Infinity, -Infinity);
    for (const m of meshes) {
      const bb = m.getBoundingInfo().boundingBox;
      min = Vector3.Minimize(min, bb.minimumWorld);
      max = Vector3.Maximize(max, bb.maximumWorld);
    }
    min.subtractInPlace(G);
    max.subtractInPlace(G);
    const size = { x: max.x - min.x, y: max.y - min.y, z: max.z - min.z };
    // 部品
    const partNames = {};
    for (const n of all) {
      const base = n.metadata?.gunPartName ?? '';
      if (!base.startsWith(`${model}_`)) continue;
      const short = base.slice(model.length + 1);
      for (const [key, re] of PART_RULES) if (re.test(short) && !partNames[key]) partNames[key] = base;
    }
    const has = (short) => all.some((n) => n.metadata?.gunPartName === `${model}_${short}`);
    const boltShort = BOLT_ACTIONS.has(info.reload) && has('Bolt') ? 'Bolt' : ['Charging_Handle', 'Bolt', 'Toggle_Bolt'].find(has);
    if (boltShort) partNames.bolt = `${model}_${boltShort}`;
    const partBox = (base) => {
      const node = base && all.find((n) => n.metadata?.gunPartName === base);
      if (!node) return null;
      const list = [node, ...node.getDescendants(false)].filter((n) => n.getTotalVertices?.() > 0);
      if (!list.length) return null;
      let a = new Vector3(Infinity, Infinity, Infinity);
      let b = new Vector3(-Infinity, -Infinity, -Infinity);
      for (const m of list) {
        m.computeWorldMatrix(true);
        const bb = m.getBoundingInfo().boundingBox;
        a = Vector3.Minimize(a, bb.minimumWorld);
        b = Vector3.Maximize(b, bb.maximumWorld);
      }
      return { min: a.subtract(G), max: b.subtract(G) };
    };
    const handgun = size.z < 0.42;
    // 点（銃の座標、原点 = 握り）
    const points = {};
    points.grip = Vector3.Zero();
    points.muzzle = rel(muzzleNode) ?? new Vector3(0, 0.05, max.z);
    const hg = rel(byName('Socket_Handguard'));
    points.fore = hg ?? (handgun ? new Vector3(0, -0.01, 0.02) : new Vector3(0, 0.02, points.muzzle.z * 0.6));
    const magBox = partBox(partNames.mag);
    points.mag = magBox ? new Vector3((magBox.min.x + magBox.max.x) / 2, magBox.max.y, (magBox.min.z + magBox.max.z) / 2) : new Vector3(0, -0.02, handgun ? 0 : 0.08);
    const eject = rel(byName('Socket_Eject'));
    const boltNode = partNames.bolt && byName(partNames.bolt);
    points.bolt = eject ?? (boltNode ? rel(boltNode) : new Vector3(0.02, 0.05, handgun ? -0.02 : 0.05));
    const hingeNode = byName(partNames.barrel ?? partNames.crane ?? partNames.lever ?? '') ?? null;
    if (hingeNode) points.hinge = rel(hingeNode);
    const optic = rel(byName('Socket_Optic'));
    const railZ = optic?.z ?? (handgun ? 0.02 : Math.min(points.muzzle.z * 0.3, 0.12));
    points.rail = optic ?? new Vector3(0, profile.top(railZ - 0.03, railZ + 0.03), railZ);
    const buttZ = min.z;
    const bTop = profile.top(buttZ, buttZ + 0.04);
    const bLow = profile.bottom(buttZ, buttZ + 0.04);
    points.butt = new Vector3(0, Number.isFinite(bTop) ? (bTop + bLow) / 2 : 0, buttZ);
    // 元の照門・照星と、元から載っているスコープ
    const irons = ironSightsOf(model) ?? findIrons(profile, points, handgun, info.reload);
    const glassBox = partBox(partNames.glass);
    const scopeZoom = BUILT_IN_SCOPE[model];
    if (irons && glassBox && scopeZoom) irons.scope = { zoom: scopeZoom, reticle: SCOPE_RETICLE[scopeZoom] ?? SCOPE_RETICLE[4] };
    pivot.dispose(false, false);
    this.models.set(model, { container, yaw, offset: G.scale(-1), points, size, profile, irons, partNames, info, handgun, hasScope: Boolean(glassBox && scopeZoom) });
  }

  has(model) {
    return this.models.has(model);
  }

  /** 互換: 読み込みが要るか（要るなら始める） */
  ensure(model) {
    if (!this.models.has(model)) this.request(model);
    return this.models.has(model);
  }

  /**
   * 銃を1丁作る。戻り値の root はゲームの決まり（原点 = 握り、+Z = 銃口、+Y = 上、m）。
   * root.metadata.gun = { model, points, size, parts, irons, profile, scopeNodes, info }
   */
  instantiate(model, name, options = {}) {
    const entry = this.models.get(model);
    if (!entry) return null;
    const root = new TransformNode(`gun_${name}`, this.scene);
    // 回して（銃口を +Z へ）から握りを原点へ: 銃の座標 = 回転 × 元の座標 − 握り
    const holder = new TransformNode(`gun_${name}_holder`, this.scene);
    holder.parent = root;
    holder.rotation.y = entry.yaw;
    holder.position.copyFrom(entry.offset);
    const inst = entry.container.instantiateModelsToScene((n) => `gun_${name}_${n}`, false, { doNotInstantiate: true });
    for (const g of inst.animationGroups) g.stop();
    for (const node of inst.rootNodes) node.parent = holder;
    tagNames(inst.rootNodes, `gun_${name}_`);
    const all = inst.rootNodes.flatMap((node) => [node, ...node.getDescendants(false)]);
    const parts = {};
    for (const [key, base] of Object.entries(entry.partNames)) {
      const node = all.find((n) => n.metadata?.gunPartName === base);
      if (node) parts[key] = node;
    }
    for (const node of all) {
      if (node.getTotalVertices) {
        node.isPickable = false;
        if (options.tint && node.material) node.material = this.tinted(node.material, options.tint);
      }
    }
    for (const part of Object.values(parts)) part.metadata.rest = { position: part.position.clone(), rotation: part.rotation.clone(), quat: part.rotationQuaternion?.clone() ?? null };
    const scopeNodes = entry.hasScope && parts.glass ? [parts.glass] : [];
    root.metadata = {
      gun: {
        model, points: entry.points, size: entry.size, parts, irons: entry.irons, profile: entry.profile, scopeNodes, info: entry.info,
        hasScope: entry.hasScope, yaw: entry.yaw, toGun: (node) => this.toGunSpace(root, node),
      },
    };
    root.isPickable = false;
    return root;
  }

  /** 色味を変えた材質 */
  tinted(source, tint) {
    const key = `${source.uniqueId}_${tint}`;
    if (this.materials.has(key)) return this.materials.get(key);
    const mat = source.clone(`${source.name}_${tint}`);
    const t = Color3.FromHexString(tint);
    mat.diffuseColor = mat.diffuseColor.multiply(new Color3(0.55 + t.r, 0.55 + t.g, 0.55 + t.b));
    this.materials.set(key, mat);
    return mat;
  }

  toGunSpace(root, node) {
    root.computeWorldMatrix(true);
    node.computeWorldMatrix(true);
    return Vector3.TransformCoordinates(node.getAbsolutePosition(), BABYLON.Matrix.Invert(root.getWorldMatrix()));
  }
}

/** 散弾の筒の色。撃ったあとに飛ぶ薬莢（firstPersonAim.js）と同じ赤 */
const SHELL_HULL_COLOR = '#a8322b';

/** 散弾の筒だけを赤くする。パックの色は筒が黒く、底だけ金色。底の金具は長さの後ろ約3割（+Z 側） */
function paintShellHull(mesh, brass, scene) {
  const pos = mesh.getVerticesData('position');
  const indices = mesh.getIndices();
  if (!pos || !indices) return;
  let min = Infinity;
  let max = -Infinity;
  for (let i = 2; i < pos.length; i += 3) {
    min = Math.min(min, pos[i]);
    max = Math.max(max, pos[i]);
  }
  const rim = min + (max - min) * 0.71;
  const hull = [];
  const base = [];
  for (let i = 0; i < indices.length; i += 3) {
    const tri = [indices[i], indices[i + 1], indices[i + 2]];
    const z = (pos[tri[0] * 3 + 2] + pos[tri[1] * 3 + 2] + pos[tri[2] * 3 + 2]) / 3;
    (z < rim ? hull : base).push(...tri);
  }
  const red = new StandardMaterial(`${brass.name}_hull`, scene);
  red.diffuseColor = Color3.FromHexString(SHELL_HULL_COLOR).scale(0.5); // 灯りが強いので、そのままだとピンクに飛ぶ
  red.specularColor = new Color3(0.2, 0.2, 0.2);
  const both = new BABYLON.MultiMaterial(`${brass.name}_shell`, scene);
  both.subMaterials = [red, brass];
  const count = mesh.getTotalVertices();
  mesh.setIndices([...hull, ...base]);
  mesh.subMeshes = [];
  new BABYLON.SubMesh(0, 0, count, 0, hull.length, mesh);
  new BABYLON.SubMesh(1, 0, count, hull.length, base.length, mesh);
  mesh.material = both;
}

/**
 * アタッチメント・マズルフラッシュ・弾のモデル（パックの物）。1つずつ初めて使うときに読み込む。
 * kind: 'att' | 'flash' | 'ammo'
 */
export class ArsenalPartLibrary {
  constructor(scene) {
    this.scene = scene;
    this.entries = new Map();
    this.loading = new Map();
    this.failed = new Set();
    this.version = 0;
  }

  key(kind, id) {
    return `${kind}/${id}`;
  }

  request(kind, id) {
    const key = this.key(kind, id);
    if (!id || this.entries.has(key) || this.loading.has(key) || this.failed.has(key)) return this.loading.get(key) ?? Promise.resolve();
    const job = arsenalUrl(`${kind}/${id}.glb`)
      .then((url) => {
        if (!url) throw new Error(`まとめに無い部品 ${kind}/${id}`);
        return loadContainer(url, this.scene);
      })
      .then((container) => {
        for (const g of container.animationGroups) g.stop();
        for (const mesh of container.meshes) {
          const src = mesh.material;
          if (!src || kind === 'flash') continue;
          const mat = new StandardMaterial(`arsenal_${kind}_${id}_${src.name}`, this.scene);
          const tex = src.albedoTexture ?? src.diffuseTexture;
          if (tex) {
            tex.gammaSpace = true;
            mat.diffuseTexture = tex;
            mat.diffuseColor = new Color3(1.25, 1.25, 1.25);
            mat.emissiveColor = new Color3(0.1, 0.1, 0.105);
          } else {
            const c = src.albedoColor ?? src.diffuseColor ?? new Color3(0.5, 0.5, 0.5);
            mat.diffuseColor = /glass|lens/i.test(src.name) ? new Color3(0.08, 0.2, 0.26) : paletteColor(c, { saturation: 0.9, min: 0.1, max: 0.75 });
          }
          if ((src.alpha ?? 1) < 1 || /glass|lens/i.test(src.name)) mat.alpha = Math.min(0.6, src.alpha ?? 0.6);
          mat.specularColor = new Color3(0.2, 0.2, 0.2);
          mesh.material = mat;
          if (kind === 'ammo' && id.startsWith('ammo_12_gauge')) paintShellHull(mesh, mat, this.scene);
        }
        this.entries.set(key, container);
        this.version += 1;
      })
      .catch((err) => {
        this.failed.add(key);
        console.error('銃の部品の読み込みに失敗', key, err);
      })
      .finally(() => this.loading.delete(key));
    this.loading.set(key, job);
    return job;
  }

  has(kind, id) {
    return this.entries.has(this.key(kind, id));
  }

  /** 1つ作る（原点はパックの物のまま。アタッチメントはソケットに付ける所が原点） */
  instantiate(kind, id, name) {
    const container = this.entries.get(this.key(kind, id));
    if (!container) {
      this.request(kind, id);
      return null;
    }
    const root = new TransformNode(`arsenal_${kind}_${name}`, this.scene);
    const inst = container.instantiateModelsToScene((n) => `arsenal_${name}_${n}`, false, { doNotInstantiate: true });
    for (const g of inst.animationGroups) g.stop();
    for (const node of inst.rootNodes) node.parent = root;
    for (const node of root.getDescendants(false)) node.isPickable = false;
    return root;
  }
}
