/**
 * gunGlb.js — 銃のモデル（GLB、2026-12-10 銃とサイトの置き換え）。
 * 素材は Poly Pizza のローポリの銃（作者・ライセンスは THIRD-PARTY-NOTICES.md）。assets/guns/gunGlbData.js（データURL）を
 * 最初に銃を持ったときに読み込む。読み込むまでと読み込めなかったときは itemModels の手作りモデルで描く。
 *
 * - モデルごとに向き（銃口がどの軸のどちら向きか）と実物の長さを決め、ゲームの決まり（+Z が銃口、+Y が上、単位 m）にそろえる。
 * - 持つ位置などの点は「床尾 0 → 銃口 1」「下 0 → 上 1」の割合で決めた（モデルを横から撮って目で合わせた値）。
 *   原点は右手で握る所（grip）。heroWeapons / firstPersonAim はこの点で手と銃を合わせる。
 * - 動く部品（マガジン・ボルト・ポンプ・中折れの銃身など）がモデルに分かれていれば名前で探し、装填の動きで動かす。
 * - 材質は世界の他の物とそろえて StandardMaterial（光沢ほぼ無し）に置き換える。
 */
import { paletteColor } from './externalColor.js';

const { TransformNode, StandardMaterial, Color3, Vector3 } = BABYLON;

/**
 * モデルごとの決まり。axis/sign = 元の GLB で銃口が向いている軸と向き。length = 実物の全長（m）。
 * 点は [床尾0→銃口1, 下0→上1]。grip = 右手、fore = 左手（先台・ハンドガード）、butt = 床尾（肩に当てる所）、
 * muzzleY = 銃口の高さ、rail = サイトを載せる所、mag = 弾倉の口（マガジンを抜き差しする所）、bolt = ボルト・コッキングハンドル
 */
export const GUN_MODELS = {
  m38: { axis: 'x', sign: -1, length: 0.84, grip: [0.3, 0.5], fore: [0.64, 0.7], butt: [0.01, 0.62], muzzleY: 0.75, rail: [0.42, 0.84], mag: [0.46, 0.5], bolt: [0.3, 0.84] },
  akm: { axis: 'x', sign: 1, length: 0.88, grip: [0.3, 0.45], fore: [0.62, 0.78], butt: [0.01, 0.54], muzzleY: 0.73, rail: [0.42, 0.9], mag: [0.48, 0.5], bolt: [0.45, 0.83], parts: { mag: /^Magazine$/ } },
  scar: { axis: 'x', sign: -1, length: 0.97, grip: [0.33, 0.3], fore: [0.62, 0.6], butt: [0.01, 0.46], muzzleY: 0.65, rail: [0.45, 0.95], mag: [0.46, 0.3], bolt: [0.48, 0.8], parts: { mag: /^Magazin_0$/ } },
  mpx: { axis: 'z', sign: -1, length: 0.68, grip: [0.36, 0.42], fore: [0.72, 0.72], butt: [0.02, 0.65], muzzleY: 0.74, rail: [0.55, 0.9], mag: [0.6, 0.38], bolt: [0.55, 0.8], parts: { mag: /^Magazines$/ } },
  mk14: { axis: 'z', sign: -1, length: 0.89, grip: [0.26, 0.31], fore: [0.69, 0.7], butt: [0.01, 0.43], muzzleY: 0.81, rail: [0.45, 0.97], mag: [0.48, 0.32], bolt: [0.45, 0.8], parts: { mag: /^Magazine$/ } },
  kar98: { axis: 'x', sign: -1, length: 1.11, grip: [0.24, 0.49], fore: [0.62, 0.64], butt: [0.01, 0.26], muzzleY: 0.75, rail: [0.38, 0.82], mag: [0.43, 0.55], bolt: [0.36, 0.72], parts: { bolt: /^Bolt$/ }, hide: /^(Clip|Bullet\d)/ },
  sniper: { axis: 'x', sign: -1, length: 1.12, grip: [0.33, 0.49], fore: [0.62, 0.67], butt: [0.01, 0.44], muzzleY: 0.73, rail: [0.46, 0.99], mag: [0.4, 0.49], bolt: [0.46, 0.73], scope: /^SniperRifle_1_primitive0$/ },
  prc: { axis: 'z', sign: -1, length: 1.17, grip: [0.24, 0.25], fore: [0.62, 0.54], butt: [0.02, 0.44], muzzleY: 0.58, rail: [0.43, 0.73], mag: [0.38, 0.36], bolt: [0.31, 0.62], parts: { mag: /^Magazine_Standard$/, bolt: /^Bolt_Assembly$/ }, scope: /Scope|Ring_Lower|Dial|Glass|Cover_|Rear_Dial|Leupold|Leo/ },
  mossberg: { axis: 'x', sign: -1, length: 1.0, grip: [0.36, 0.57], fore: [0.69, 0.64], butt: [0.01, 0.31], muzzleY: 0.83, rail: [0.45, 0.88], mag: [0.45, 0.66], bolt: [0.4, 0.8] },
  spas: { axis: 'x', sign: -1, length: 1.04, grip: [0.12, 0.28], fore: [0.6, 0.56], butt: [0.01, 0.12], muzzleY: 0.69, rail: [0.33, 0.76], mag: [0.33, 0.47], bolt: [0.38, 0.63], parts: { pump: /^Pump$/ } },
  dbs: { axis: 'z', sign: -1, length: 0.64, grip: [0.19, 0.31], fore: [0.69, 0.57], butt: [0.01, 0.16], muzzleY: 0.79, rail: [0.45, 0.94], mag: [0.43, 0.8], bolt: [0.41, 0.64], hinge: [0.41, 0.62], parts: { barrel: /^Barrel$/, shells: /^(LeftShell|RightShell)$/ } },
  pistol9: { axis: 'x', sign: 1, length: 0.217, grip: [0.17, 0.42], fore: [0.15, 0.3], butt: [0.12, 0.05], muzzleY: 0.91, rail: [0.4, 0.98], mag: [0.12, 0.05], bolt: [0.08, 0.88], parts: { slide: /^Slide$/ } },
  deagle: { axis: 'z', sign: 1, length: 0.27, grip: [0.17, 0.45], fore: [0.15, 0.32], butt: [0.15, 0.05], muzzleY: 0.87, rail: [0.55, 0.99], mag: [0.15, 0.03], bolt: [0.08, 0.91], parts: { slide: /^gun_slider$/ } },
  revolver: { axis: 'x', sign: -1, length: 0.3, grip: [0.09, 0.32], fore: [0.08, 0.22], butt: [0.06, 0.05], muzzleY: 0.79, rail: [0.62, 0.98], mag: [0.38, 0.74], bolt: [0.21, 0.84] },
};

/**
 * モデルに元から付いているアイアンサイト（2026-12-10 ユーザー「アイアンサイトは照門と照星を重ねて見る」「照準器は銃の形や
 * 元から付いているアイアンサイトに干渉しない」）。値は銃の座標（m、原点 = 握り、+Z = 銃口）で、横から測った照門・照星の上端。
 * rear/front = [z, y, 種類]。種類 'model' = モデルの物をそのまま使う、'build' = モデルに無い（または照準線が銃に隠れる）ので
 * その位置に作る（後ろは付けたアイアンサイトの形、付けていなければ4つ目の形）、'rib' = 中折れ式の
 * 銃身の上の平らな帯（照門は無く、帯に沿って照星の玉を見る）。scope = 元から載っているスコープ（サイトを付けると外す）。
 */
export const GUN_IRONS = {
  m38: { rear: [0.03, 0.145, 'build', 'aperture'], front: [0.42, 0.145, 'model'] }, // 平らな上面の台の上に後付けの照門
  akm: { rear: [0.205, 0.117, 'model', 'notch'], front: [0.57, 0.134, 'model'] },
  scar: { rear: [-0.025, 0.18, 'model', 'aperture'], front: [0.4, 0.185, 'model'] },
  mpx: { rear: [0.015, 0.174, 'model', 'aperture'], front: [0.345, 0.178, 'model'] },
  mk14: { rear: [0.1, 0.14, 'build', 'aperture'], front: [0.51, 0.14, 'build'] }, // 元の照星はレールより低く隠れるので、レールの上に前後とも立てる
  kar98: { rear: [0.225, 0.081, 'build', 'notch'], front: [0.825, 0.081, 'model'] }, // 元の照門は木の被筒に隠れる高さなので少し高く
  sniper: { scope: { zoom: 4, reticle: 'sights/scope4-2-cross.svg' }, rear: [0.1, 0.09, 'build', 'notch'], front: [0.715, 0.075, 'model'] },
  prc: { scope: { zoom: 4, reticle: 'sights/scope4-2-cross.svg' }, rear: [0.1, 0.15, 'build', 'aperture'], front: [0.6, 0.15, 'build'] },
  mossberg: { rear: [0.037, 0.087, 'model', 'aperture'], front: [0.622, 0.081, 'model'] },
  spas: { rear: [0.42, 0.153, 'build', 'notch'], front: [0.825, 0.153, 'model'] },
  dbs: { rear: [0.17, 0.152, 'rib', 'notch'], front: [0.5, 0.142, 'model'] },
  pistol9: { rear: [0.0, 0.08, 'model', 'pistol'], front: [0.167, 0.086, 'model'] },
  deagle: { rear: [0.002, 0.081, 'model', 'pistol'], front: [0.213, 0.082, 'model'] },
  revolver: { rear: [0.1, 0.091, 'model', 'pistol'], front: [0.262, 0.101, 'model'] },
};

const PROFILE_STEP = 0.005;

/** 複製した部品に元の名前を覚えさせる（複製は名前の頭に印が付くため） */
function tagNames(rootNodes, prefix) {
  for (const node of rootNodes) {
    for (const child of [node, ...node.getDescendants(false)]) {
      child.metadata = { ...(child.metadata ?? {}), gunPartName: child.name.startsWith(prefix) ? child.name.slice(prefix.length) : child.name };
    }
  }
}

const YAW = { x: { '-1': Math.PI / 2, 1: -Math.PI / 2 }, z: { '-1': Math.PI, 1: 0 } };

export class GunGlbLibrary {
  constructor(scene) {
    this.scene = scene;
    this.models = new Map(); // model → { container, scale, offset, size, points }
    this.ready = false;
    this.failed = false;
    this.loading = null;
    this.materials = new Map();
    this.version = 0; // 読み込みが終わると 1（持っている銃を作り直す合図）
  }

  load() {
    if (this.loading) return this.loading;
    const scene = this.scene;
    const loadOne = (url) => (BABYLON.LoadAssetContainerAsync
      ? BABYLON.LoadAssetContainerAsync(url, scene, { pluginExtension: '.glb' })
      : BABYLON.SceneLoader.LoadAssetContainerAsync('', url, scene, null, '.glb'));
    this.loading = import('../../assets/guns/gunGlbData.js')
      .then((m) => Promise.all(Object.entries(m.default).map(([model, url]) => loadOne(url).then((container) => this.prepare(model, container)))))
      .then(() => { this.ready = true; this.version += 1; })
      .catch((err) => {
        this.failed = true;
        console.error('銃のGLBの読み込みに失敗（手作りモデルのまま）', err);
      });
    return this.loading;
  }

  material(model, source) {
    const key = `${model}_${source?.uniqueId ?? 'none'}`;
    if (this.materials.has(key)) return this.materials.get(key);
    const mat = new StandardMaterial(`gun_glb_${key}`, this.scene);
    const albedo = source?.albedoColor ?? source?.diffuseColor;
    // PBR の色は直線（リニア）なので、見た目の明るさに合わせて少し持ち上げる
    // （白っぽい色は持ち上げすぎない）
    // 2026-12-16: 家畜と同じ色合わせ（externalColor.js）。銃は金属なので明るさの上限を低めに
    if (albedo) mat.diffuseColor = paletteColor(albedo, { saturation: 0.85, min: 0.12, max: 0.6 });
    const tex = source?.albedoTexture ?? source?.diffuseTexture;
    if (tex) {
      tex.gammaSpace = true; // glTF の色テクスチャは sRGB。StandardMaterial ではそのまま使う
      mat.diffuseTexture = tex;
      mat.diffuseColor = new Color3(1.7, 1.7, 1.7);
      mat.emissiveColor = new Color3(0.16, 0.16, 0.17); // テクスチャの黒い銃が真っ黒に潰れないように
    }
    const metal = source?.metallic ?? 0;
    mat.specularColor = new Color3(0.08 + metal * 0.2, 0.08 + metal * 0.2, 0.08 + metal * 0.2);
    mat.specularPower = 24;
    if (source?.backFaceCulling === false) mat.backFaceCulling = false;
    this.materials.set(key, mat);
    return mat;
  }

  prepare(model, container) {
    for (const g of container.animationGroups) g.stop();
    for (const mesh of container.meshes) {
      if (!mesh.getTotalVertices || mesh.getTotalVertices() === 0) continue;
      if (mesh.material) mesh.material = this.material(model, mesh.material);
    }
    const spec = GUN_MODELS[model];
    // 大きさ: 向きをそろえて一度シーンに出して測る
    const pivot = new TransformNode(`gun_probe_${model}`, this.scene);
    pivot.rotation.y = YAW[spec.axis][spec.sign];
    const probe = container.instantiateModelsToScene((n) => `gun_probe_${model}_${n}`, false);
    for (const g of probe.animationGroups) g.stop();
    for (const node of probe.rootNodes) node.parent = pivot;
    tagNames(probe.rootNodes, `gun_probe_${model}_`);
    this.applyHidden(probe.rootNodes, spec, false);
    pivot.computeWorldMatrix(true);
    const { min, max } = pivot.getHierarchyBoundingVectors(true);
    const length = Math.max(1e-4, max.z - min.z);
    const scale = spec.length / length;
    const size = { x: (max.x - min.x) * scale, y: (max.y - min.y) * scale, z: spec.length };
    // 割合の点 → 床尾・下を 0 にした座標（m）
    const at = ([fz, fy]) => new Vector3(0, fy * size.y, fz * size.z);
    const grip = at(spec.grip);
    const points = {};
    for (const key of ['grip', 'fore', 'butt', 'rail', 'mag', 'bolt', 'hinge']) if (spec[key]) points[key] = at(spec[key]).subtract(grip);
    points.muzzle = new Vector3(0, spec.muzzleY * size.y, size.z).subtract(grip);
    // 元の座標の原点を、床尾・下・左右の中心が 0 になる位置へ
    const offset = new Vector3(-(min.x + max.x) / 2 * scale, -min.y * scale, -min.z * scale).subtract(grip);
    for (const g of probe.animationGroups) g.dispose();
    pivot.dispose(false, false);
    this.models.set(model, { container, scale, offset, size, points, yaw: YAW[spec.axis][spec.sign] });
  }

  /** モデルの上面の高さ（銃の座標）。付属スコープは除く（サイトを付けると外れるため） */
  measureProfile(rootNodes, spec, toGun) {
    const bins = new Map();
    const v = new Vector3();
    for (const node of rootNodes.flatMap((n) => [n, ...n.getDescendants(false)])) {
      if (!node.getTotalVertices?.() || !node.isEnabled()) continue;
      const base = node.metadata?.gunPartName ?? node.name;
      if (spec.scope?.test(base)) continue;
      node.computeWorldMatrix(true);
      node.skeleton?.prepare(true);
      let pos = null;
      try { pos = node.getPositionData ? node.getPositionData(true, true) : node.getVerticesData('position'); } catch { pos = node.getVerticesData('position'); }
      if (!pos) continue;
      const M = node.getWorldMatrix().multiply(toGun);
      for (let i = 0; i < pos.length; i += 3) {
        Vector3.TransformCoordinatesFromFloatsToRef(pos[i], pos[i + 1], pos[i + 2], M, v);
        const k = Math.round(v.z / PROFILE_STEP);
        if (!(bins.get(k)?.y >= v.y)) bins.set(k, { y: v.y, x: v.x });
      }
    }
    return {
      /** z0〜z1 の間で一番高い所（m）。何も無ければ -Infinity */
      top(z0, z1) {
        let best = -Infinity;
        for (let k = Math.floor(Math.min(z0, z1) / PROFILE_STEP); k <= Math.ceil(Math.max(z0, z1) / PROFILE_STEP); k += 1) {
          const y = bins.get(k)?.y;
          if (y > best) best = y;
        }
        return best;
      },
      /** z0〜z1 の一番高い所の左右の位置（照門・照星の真ん中。モデルの中心が左右にずれている銃があるため） */
      topX(z0, z1) {
        let best = null;
        for (let k = Math.floor(Math.min(z0, z1) / PROFILE_STEP); k <= Math.ceil(Math.max(z0, z1) / PROFILE_STEP); k += 1) {
          const b = bins.get(k);
          if (b && (!best || b.y > best.y)) best = b;
        }
        return best ? best.x : 0;
      },
    };
  }

  /** 最初から隠す部品（クリップなど）と、サイトを付けたときに外す付属スコープ */
  applyHidden(rootNodes, spec, hideScope) {
    const all = rootNodes.flatMap((node) => [node, ...node.getDescendants(false)]);
    for (const node of all) {
      const base = node.metadata?.gunPartName ?? node.name;
      if (spec.hide?.test(base) || (hideScope && spec.scope?.test(base))) node.setEnabled?.(false);
    }
  }

  has(model) {
    return this.ready && this.models.has(model);
  }

  /**
   * 銃を1丁作る。戻り値の root はゲームの決まり（原点 = 握り、+Z = 銃口、+Y = 上、m）。
   * root.metadata.gun = { model, points, size, parts: { mag, bolt, pump, slide, barrel, shells } }
   * @param {object} [options] { hideScope: サイトを付けたので付属のスコープを外す, tint: 色味 }
   */
  instantiate(model, name, options = {}) {
    const entry = this.models.get(model);
    if (!entry) return null;
    const spec = GUN_MODELS[model];
    const root = new TransformNode(`gun_${name}`, this.scene);
    const holder = new TransformNode(`gun_${name}_holder`, this.scene);
    holder.parent = root;
    holder.position.copyFrom(entry.offset);
    const turn = new TransformNode(`gun_${name}_turn`, this.scene);
    turn.parent = holder;
    turn.rotation.y = entry.yaw;
    turn.scaling.setAll(entry.scale);
    const inst = entry.container.instantiateModelsToScene((n) => `gun_${name}_${n}`, false, { doNotInstantiate: true });
    for (const g of inst.animationGroups) g.stop();
    for (const node of inst.rootNodes) node.parent = turn;
    tagNames(inst.rootNodes, `gun_${name}_`);
    this.applyHidden(inst.rootNodes, spec, Boolean(options.hideScope));
    // 動く部品
    const parts = {};
    const all = inst.rootNodes.flatMap((node) => [node, ...node.getDescendants(false)]);
    for (const [key, pattern] of Object.entries(spec.parts ?? {})) {
      const found = all.filter((node) => pattern.test(node.metadata?.gunPartName ?? ''));
      if (found.length) parts[key] = key === 'shells' ? found : found[0];
    }
    for (const node of all) {
      if (node.getTotalVertices) {
        node.isPickable = false;
        if (node.skeleton) node.alwaysSelectAsActiveMesh = true;
        if (options.tint && node.material) node.material = this.tinted(node.material, options.tint);
      }
    }
    // 動かす部品の元の位置（装填の動きで戻すため）
    for (const part of Object.values(parts)) for (const node of [part].flat()) node.metadata.rest = { position: node.position.clone(), rotation: node.rotation.clone(), quat: node.rotationQuaternion?.clone() ?? null };
    // 元から載っているスコープ（サイトを付けていないとき一人称でそのまま覗く）
    const scopeNodes = !options.hideScope && spec.scope ? all.filter((node) => node.getTotalVertices?.() && spec.scope.test(node.metadata?.gunPartName ?? '')) : [];
    // 上から見た高さ（銃の座標で z を 5mm ごとに区切った一番高い所）。付けたサイトを銃に重ならない高さに載せ、照準線が銃に
    // 隠れないかを調べるのに使う。骨付きのモデルは今の姿勢で測るため、作った銃そのもので測る（形が同じなので最初の1丁の分を使い回す）
    if (!entry.profile) {
      root.computeWorldMatrix(true);
      for (const node of all) node.computeWorldMatrix?.(true);
      entry.profile = this.measureProfile(inst.rootNodes, spec, BABYLON.Matrix.Invert(root.getWorldMatrix()));
    }
    root.metadata = { gun: { model, points: entry.points, size: entry.size, parts, irons: GUN_IRONS[model] ?? null, profile: entry.profile, scopeNodes, toGun: (node) => this.toGunSpace(root, node) } };
    root.isPickable = false;
    return root;
  }

  /** 色味を変えた材質（同じ形の別の銃、例: SVD-T は木の色） */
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
