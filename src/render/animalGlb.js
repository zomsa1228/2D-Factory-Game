/**
 * animalGlb.js
 * 家畜のモデル（GLB）。素材は Poly Pizza で公開されているローポリの動物:
 *   牛・羊・豚 = Quaternius（CC0）、鶏 = jeremy「Chicken」（CC-BY 3.0）。クレジットは README と THIRD-PARTY-NOTICES。
 * assets/animals/animalGlbData.js（GLB のデータURL。.glb を配れない公開先でも読めるように）を
 * 最初に家畜が出たときに読み込む。読み込むまでと読み込めなかったときは farmRenderer の手作りモデルで描く。
 *
 * - 種類ごとに AssetContainer を1つ持ち、1頭ごとに instantiateModelsToScene で骨と動きごと複製する。
 * - クリップは GLB の中で idle / walk / run に付け直してある（羊・豚は idle だけ）。
 *   歩きのクリップが無い羊・豚は脚の骨（FrontUpLeg.L など）を対角どうし同じ向きに振り、体を弾ませる。
 *   草を食べる動きは首の骨（Neck）をこちらで下げる。骨の無い鶏は体ごと弾ませ・左右に揺らし・つつく。
 * - 大きさは種類ごとの「背の高さ」に合わせて縮める。glTF は +Z が正面、ゲームの heading も +Z 基準。
 * - 材質は世界の他の物とそろえて StandardMaterial（光沢ほぼ無し）に置き換える。
 */

const { TransformNode, StandardMaterial, Color3, Vector3, Quaternion } = BABYLON;

/** 種類ごとの背の高さ（m、大人）・動きの再生速度・草を食べるときに首を下げる角度・正面を +Z に合わせる回転（鶏のモデルは +X が正面） */
export const ANIMAL_GLB_SPECS = {
  cow: { height: 1.45, walkRate: 1.0, runRate: 1.0, graze: 0.9 },
  sheep: { height: 1.0, walkRate: 1.15, runRate: 1.15, graze: 0.8 },
  pig: { height: 0.8, walkRate: 1.3, runRate: 1.25, graze: 0.7 },
  chicken: { height: 0.5, walkRate: 1, runRate: 1, graze: 0.6, yaw: -Math.PI / 2 },
};

const CLIPS = ['idle', 'walk', 'run'];
/** 体の左右の向き（glTF の X）。骨ごとの向きに直して、前後に振る・首を下げる軸にする */
const SIDE = new Vector3(1, 0, 0);
/** 脚の骨: [上の骨, 下の骨, 前か, 左か] */
const LEGS = [['FrontUpLeg.L', 'FrontLowLeg.L', true, true], ['FrontUpLeg.R', 'FrontLowLeg.R', true, false], ['BackUpLeg.L', 'BackLowLeg.L', false, true], ['BackUpLeg.R', 'BackLowLeg.R', false, false]];

export class AnimalGlbLibrary {
  constructor(scene) {
    this.scene = scene;
    /** type → { container, scale, offsetY, centerX, centerZ } */
    this.types = new Map();
    this.ready = false;
    this.failed = false;
    this.loading = null;
    this.materials = new Map();
    /** 動きを当てたあとに首を曲げる（アニメーションの評価のあとでないと上書きされる） */
    this.live = new Set();
    scene.onBeforeAnimationsObservable.add(() => {
      for (const animal of this.live) animal.beforeAnimations();
    });
    scene.onAfterAnimationsObservable.add(() => {
      for (const animal of this.live) animal.afterAnimations();
    });
  }

  /** 最初に家畜が出たときに呼ぶ。2回目以降は何もしない */
  load() {
    if (this.loading) return this.loading;
    const scene = this.scene;
    const loadOne = (url) => (BABYLON.LoadAssetContainerAsync
      ? BABYLON.LoadAssetContainerAsync(url, scene, { pluginExtension: '.glb' })
      : BABYLON.SceneLoader.LoadAssetContainerAsync('', url, scene, null, '.glb'));
    this.loading = import('../../assets/animals/animalGlbData.js')
      .then((m) => Promise.all(Object.entries(m.default).map(([type, url]) => loadOne(url).then((container) => this.prepare(type, container)))))
      .then(() => { this.ready = true; })
      .catch((err) => {
        this.failed = true;
        console.error('家畜のGLBの読み込みに失敗（手作りモデルのまま）', err);
      });
    return this.loading;
  }

  material(type, source) {
    const key = `${type}_${source?.name ?? 'none'}`;
    if (this.materials.has(key)) return this.materials.get(key);
    const mat = new StandardMaterial(`animal_glb_${key}`, this.scene);
    const albedo = source?.albedoColor ?? source?.diffuseColor;
    // 2026-12-16: glTF の色はリニアなので sRGB に直し、ゲームの色にそろえる（externalColor.js）
    if (albedo) mat.diffuseColor = paletteColor(albedo);
    const tex = source?.albedoTexture ?? source?.diffuseTexture;
    if (tex) {
      tex.gammaSpace = true;
      mat.diffuseTexture = tex;
      mat.diffuseColor = new Color3(0.92, 0.92, 0.92);
    }
    mat.specularColor = new Color3(0.04, 0.04, 0.04);
    mat.specularPower = 16;
    if (source?.backFaceCulling === false) mat.backFaceCulling = false;
    this.materials.set(key, mat);
    return mat;
  }

  /** 読み込んだ原型の材質・大きさを整える（シーンには入れない） */
  prepare(type, container) {
    for (const g of container.animationGroups) g.stop();
    for (const mesh of container.meshes) {
      if (!mesh.getTotalVertices || mesh.getTotalVertices() === 0) continue;
      const old = mesh.material;
      if (old) mesh.material = this.material(type, old);
    }
    // 大きさ: 休みの姿勢で測る（一度シーンに出して測ってから捨てる）
    const probe = container.instantiateModelsToScene((n) => `animal_probe_${type}_${n}`, false);
    for (const g of probe.animationGroups) g.stop();
    const root = probe.rootNodes[0];
    root.computeWorldMatrix(true);
    const { min, max } = root.getHierarchyBoundingVectors(true);
    const height = Math.max(0.01, max.y - min.y);
    const scale = ANIMAL_GLB_SPECS[type].height / height;
    for (const g of probe.animationGroups) g.dispose();
    root.dispose(false, false);
    this.types.set(type, { container, scale, offsetY: -min.y * scale, centerX: (-(max.x + min.x) / 2) * scale, centerZ: (-(max.z + min.z) / 2) * scale });
  }

  has(type) {
    return this.ready && this.types.has(type);
  }

  /**
   * 1頭分を作る。戻り値の root を動かし、update(dt, state) で動きを混ぜる。
   * state: { moving, fleeing, graze(0..1), walk(0..1), life(秒), phase(歩きの位相) }
   */
  create(type, id, onMeshes) {
    const entry = this.types.get(type);
    const scene = this.scene;
    const lib = this;
    const root = new TransformNode(`animal_glb_root_${id}`, scene);
    // pose: 体ごとの弾み・傾き（骨の無い鶏）を入れる節。足元が原点
    const pose = new TransformNode(`animal_glb_pose_${id}`, scene);
    pose.parent = root;
    const turn = new TransformNode(`animal_glb_turn_${id}`, scene);
    turn.parent = pose;
    turn.rotation.y = ANIMAL_GLB_SPECS[type].yaw ?? 0;
    const holder = new TransformNode(`animal_glb_holder_${id}`, scene);
    holder.parent = turn;
    holder.scaling.setAll(entry.scale);
    holder.position.set(entry.centerX, entry.offsetY, entry.centerZ);
    const inst = entry.container.instantiateModelsToScene((n) => `animal_${id}_${n}`, false);
    for (const node of inst.rootNodes) node.parent = holder;
    const meshes = [];
    for (const node of inst.rootNodes) {
      for (const mesh of node.getChildMeshes(false)) {
        mesh.isPickable = false;
        // 骨で動くので境界箱で消えないように（数が少ないので負担は小さい）
        if (mesh.skeleton) mesh.alwaysSelectAsActiveMesh = true;
        meshes.push(mesh);
      }
    }
    onMeshes?.(meshes);
    const nodes = inst.rootNodes.flatMap((n) => n.getDescendants(false));
    const findNode = (name) => nodes.find((n) => n.name.endsWith(`_${name}`));
    // 休みの姿勢で、体の左右の軸を骨ごとの向きに直しておく（骨は左右で向きが違うことがある）
    root.computeWorldMatrix(true);
    const rot = new Quaternion();
    const sideAxis = (node) => {
      if (!node?.rotationQuaternion) return null;
      node.computeWorldMatrix(true).decompose(undefined, rot, undefined);
      const axis = new Vector3();
      SIDE.rotateByQuaternionToRef(Quaternion.Inverse(rot), axis);
      return axis.normalize();
    };
    const clips = {};
    for (const g of inst.animationGroups) {
      const key = CLIPS.find((c) => g.name.endsWith(c));
      if (!key) { g.dispose(); continue; }
      clips[key] = g;
      g.start(true, 1, g.from, g.to, false);
      g.setWeightForAllAnimatables(key === 'idle' ? 1 : 0);
    }
    const weights = Object.fromEntries(Object.keys(clips).map((k) => [k, k === 'idle' ? 1 : 0]));
    const spec = ANIMAL_GLB_SPECS[type];
    const neck = findNode('Neck');
    const headBone = findNode('Head');
    const neckAxis = sideAxis(neck);
    const headAxis = sideAxis(headBone);
    const rigged = Object.keys(clips).length > 0;
    // 歩きのクリップが無いが脚の骨がある（羊・豚）: 脚を自分で振る
    const legs = clips.walk ? [] : LEGS.map(([up, , front, left]) => {
      const bone = findNode(up);
      return { up: bone, axis: sideAxis(bone), sign: (front ? 1 : -1) * (left ? 1 : -1) };
    }).filter((l) => l.axis);
    const tmpQ = new Quaternion();
    const look = { graze: 0, chew: 0, swing: 0 };
    // 曲げた骨は、次のフレームの動きの前に元へ戻す（動きのクリップが触らない骨は曲がったまま積み重なるため）
    const touched = [...legs.map((l) => l.up), neck, headBone].filter((n) => n?.rotationQuaternion).map((node) => ({ node, saved: node.rotationQuaternion.clone(), dirty: false }));
    const bend = (node, axis, angle) => {
      const t = touched.find((x) => x.node === node);
      if (!t.dirty) { t.saved.copyFrom(node.rotationQuaternion); t.dirty = true; }
      Quaternion.RotationAxisToRef(axis, angle, tmpQ);
      node.rotationQuaternion.multiplyInPlace(tmpQ);
    };
    const api = {
      root,
      meshes,
      update(dt, s) {
        let target = 'idle';
        if (s.moving && s.fleeing) target = clips.run ? 'run' : 'walk';
        else if (s.moving) target = 'walk';
        const blend = Math.min(1, dt * 6);
        for (const key of Object.keys(clips)) {
          weights[key] += ((key === target ? 1 : 0) - weights[key]) * blend;
          clips[key].setWeightForAllAnimatables(weights[key]);
        }
        if (clips.walk) clips.walk.speedRatio = spec.walkRate;
        if (clips.run) clips.run.speedRatio = spec.runRate;
        look.graze = s.graze;
        look.chew = Math.sin(s.life * 7);
        if (legs.length) {
          // 対角の脚が同じ向きに振れる。逃げるときは大きく速く
          look.swing = Math.sin(s.phase * 1.25) * s.walk * (s.fleeing ? 0.6 : 0.42);
          pose.position.y = Math.abs(Math.sin(s.phase * 1.25)) * 0.035 * s.walk;
        }
        if (!rigged) {
          // 骨の無いモデル（鶏）: 一歩ごとに弾み、左右に揺れ、止まると時々つつく
          const step = Math.sin(s.phase * 1.4);
          pose.position.y = Math.abs(step) * 0.05 * s.walk;
          pose.rotation.z = step * 0.12 * s.walk;
          const peck = s.graze > 0.5 ? Math.max(0, Math.sin(s.life * 12)) * 0.35 : 0;
          pose.rotation.x = s.graze * 0.35 + peck + Math.sin(s.phase * 2.8) * 0.05 * s.walk;
        }
      },
      beforeAnimations() {
        for (const t of touched) {
          if (!t.dirty) continue;
          t.node.rotationQuaternion.copyFrom(t.saved);
          t.dirty = false;
        }
      },
      /** 脚を振る・首を曲げる（草を食べる）。アニメーションが骨を書いたあとに足す */
      afterAnimations() {
        if (legs.length && Math.abs(look.swing) > 1e-3) {
          for (const leg of legs) bend(leg.up, leg.axis, look.swing * leg.sign);
        }
        if (!neckAxis || look.graze < 0.01) return;
        bend(neck, neckAxis, -look.graze * spec.graze);
        if (headAxis) bend(headBone, headAxis, -look.graze * (0.25 + look.chew * 0.08));
      },
      dispose() {
        lib.live.delete(api);
        for (const g of inst.animationGroups) g.dispose();
        for (const sk of inst.skeletons) sk.dispose();
        root.dispose(false, false);
      },
    };
    this.live.add(api);
    return api;
  }
}

// ---- 外部モデルの色（家畜・銃で共通。2026-12-16 仕様「外部モデルの色は全部まとめて直す」）----
// glTF の色はリニアなので sRGB に直し、彩度を少し落として明るさを白飛び・黒つぶれしない範囲に収める。

/**
 * @param {BABYLON.Color3} linear glTF の色（リニア）
 * @param {{ saturation?: number, min?: number, max?: number }} [options] 彩度の倍率（1 = そのまま）、明るさの下限・上限
 */
export function paletteColor(linear, { saturation = 0.82, min = 0.1, max = 0.88 } = {}) {
  const toGamma = (v) => Math.pow(Math.max(0, Math.min(1, v)), 1 / 2.2);
  let r = toGamma(linear.r);
  let g = toGamma(linear.g);
  let b = toGamma(linear.b);
  const gray = 0.3 * r + 0.59 * g + 0.11 * b;
  r = gray + (r - gray) * saturation;
  g = gray + (g - gray) * saturation;
  b = gray + (b - gray) * saturation;
  const peak = Math.max(r, g, b);
  const scale = peak > max ? max / peak : 1;
  const clamp = (v) => Math.max(min, v * scale);
  return new BABYLON.Color3(clamp(r), clamp(g), clamp(b));
}
