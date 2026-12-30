/**
 * fpArms.js — 一人称の腕と手袋の手（2026-12-16 ユーザー「一人称時の手のモデルがさすが変なので直して」）
 *
 * 形は 3D Builds で作った部品（そで・腕当て・手袋など。tools/fp-hands/arm_shape.py）を軽くしたもの（pack_arms.py →
 * assets/fpArmsData.js、片腕 約2万三角形）。骨を入れ、指を曲げて銃や弓を握らせる。
 *
 * - 骨の名前は RGB MoCap（ViDiHand2）の一人称の書き出しと同じ（UpperArm, Forearm, Wrist, Thumb1..3, Index1..3, …）。
 *   動画から撮った手の動き（tools/fp-hands/fbx_to_clip.py で変換した data/fp-hands/*.json）を、そのまま指に当てられる。
 * - 腕は肩から手首までの2本の骨で、肘の位置は長さを保つ IK で決める（手が届かないときは肩を手の方へ寄せる）。
 * - 左手は右手の型を鏡に映して作る。
 *
 * 骨の向き（Babylon の座標）: Z = 骨の先（指先の方）、Y = 手の甲の側、X = 曲げる軸。指は X 軸の周りに曲げる。
 */
import ARM from '../../assets/fpArmsData.js';
import CLIPS from '../../assets/fpHandClips.js';

const { Matrix, Vector3, Quaternion, Mesh, VertexData, Skeleton, Bone, StandardMaterial, Color3 } = BABYLON;

const FINGERS = ['Thumb', 'Index', 'Middle', 'Ring', 'Pinky'];

/**
 * 指の形（ラジアン、手のひら側へ曲げるのが +）。各指 [付け根, 中, 先]。
 * Thumb は [付け根の寄せ, 中, 先]。spread は指の開き（+ で開く）。drop は親指の付け根を手のひら側へ倒す角度。
 */
/** 親指の曲げ軸の傾き（付け根, 先の2関節）。0 なら4本の指と同じ曲げ軸 */
const THUMB_AXIS = [1.4, 0.5];

export const HAND_SHAPES = {
  relaxed: { Thumb: [0.25, 0.2, 0.15], Index: [0.3, 0.35, 0.25], Middle: [0.35, 0.4, 0.3], Ring: [0.4, 0.45, 0.3], Pinky: [0.45, 0.5, 0.35], spread: 0.05 },
  // 銃の握り（右手）: 人差し指は引き金に掛けて伸ばし気味、他の指は握りを巻く。親指は握りの後ろから反対の側へ回す
  pistolGrip: { Thumb: [0.1, 0.5, 0.4], Index: [0.45, 0.6, 0.35], Middle: [1.35, 1.45, 0.85], Ring: [1.4, 1.45, 0.85], Pinky: [1.45, 1.35, 0.85], spread: 0, drop: 0.5 },
  // 先台を下から支える（左手）
  foreGrip: { Thumb: [0.45, 0.25, 0.2], Index: [0.7, 0.75, 0.45], Middle: [0.8, 0.8, 0.5], Ring: [0.85, 0.85, 0.5], Pinky: [0.9, 0.85, 0.55], spread: 0.04 },
  // 物をつまむ（マガジン・ボルト・1発の弾）
  pinch: { Thumb: [0.85, 0.35, 0.25], Index: [0.65, 0.75, 0.45], Middle: [0.85, 0.95, 0.55], Ring: [1.15, 1.15, 0.7], Pinky: [1.3, 1.2, 0.7], spread: 0 },
  // 撃鉄を起こす（右手）: 握ったまま親指だけ伸ばして後ろへ引く
  thumbCock: { Thumb: [0.15, 0.1, 0.35], Index: [0.45, 0.6, 0.35], Middle: [1.35, 1.45, 0.85], Ring: [1.4, 1.45, 0.85], Pinky: [1.45, 1.35, 0.85], spread: 0 },
  // 手のひらで叩く（マガジンの底）
  flat: { Thumb: [0.15, 0.1, 0.1], Index: [0.12, 0.15, 0.1], Middle: [0.12, 0.15, 0.1], Ring: [0.15, 0.18, 0.12], Pinky: [0.2, 0.2, 0.15], spread: 0.05 },
  // 握りこぶし（弓の握り）
  fist: { Thumb: [0, 0.9, 0.6], Index: [1.45, 1.55, 0.95], Middle: [1.5, 1.6, 1.0], Ring: [1.5, 1.6, 1.0], Pinky: [1.5, 1.5, 0.95], spread: 0 },
  // 弓の弦を引く（人差し・中指・薬指を掛ける）
  draw: { Thumb: [0, 0.9, 0.6], Index: [0.55, 1.35, 0.8], Middle: [0.6, 1.4, 0.85], Ring: [0.7, 1.45, 0.85], Pinky: [1.3, 1.35, 0.85], spread: 0 },
};

/**
 * 撮った指の動き（tools/fp-hands/fbx_to_clip.py が assets/fpHandClips.js に書き出す）から、
 * 使い道 use（reload / cycle / hold / bowDraw）・経過秒 t の指の形を返す。無ければ null（決めた形のまま）。
 * progress が true なら t は 0〜1（動きの最初〜最後。弓を引く度合いなど）。
 * 銃の種類 gunClass 専用の動きがあればそちらを優先し、最後まで行ったら最後の形のまま。
 * @returns {{ R?: object, L?: object } | null}
 */
export function clipFingers(use, t, gunClass = null, progress = false) {
  if (!CLIPS.length) return null;
  const clip = CLIPS.find((c) => c.use === use && c.gunClass && c.gunClass === gunClass)
    ?? CLIPS.find((c) => c.use === use && !c.gunClass);
  if (!clip?.frames?.length) return null;
  const n = clip.frames.length;
  const pos = progress ? Math.min(1, Math.max(0, t)) * (n - 1) : Math.max(0, t) * (clip.fps || 30);
  const i = use === 'hold' ? Math.floor(pos) % n : Math.min(n - 1, Math.floor(pos));
  const a = clip.frames[i];
  const b = clip.frames[use === 'hold' ? (i + 1) % n : Math.min(n - 1, i + 1)];
  const k = pos - Math.floor(pos);
  const mix = (x, y) => {
    if (!x) return y ?? null;
    if (!y) return x;
    const out = { spread: (x.spread ?? 0) + ((y.spread ?? 0) - (x.spread ?? 0)) * k };
    for (const f of FINGERS) if (x[f] && y[f]) out[f] = x[f].map((v, j) => v + (y[f][j] - v) * k);
    return out;
  };
  return { R: mix(a.R, b.R), L: mix(a.L, b.L) };
}

/** 手の向き（甲 back・指の向き along）から回転行列。行が X（曲げ軸）・Y（甲）・Z（指先） */
export function handBasis(along, back) {
  const z = along.normalizeToNew();
  const y = back.subtract(z.scale(Vector3.Dot(back, z))).normalize();
  const x = Vector3.Cross(y, z).normalize();
  return Matrix.FromValues(x.x, x.y, x.z, 0, y.x, y.y, y.z, 0, z.x, z.y, z.z, 0, 0, 0, 0, 1);
}

function frame(basis, at) {
  const m = basis.clone();
  m.setTranslationFromFloats(at.x, at.y, at.z);
  return m;
}

function axisRow(m, row) {
  const a = m.m;
  return new Vector3(a[row * 4], a[row * 4 + 1], a[row * 4 + 2]);
}

/** assets/fpArmsData.js（base64）を頂点の配列へ戻す */
function readArm() {
  const bytes = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
  const colors = new Float32Array(ARM.vertices * 4);
  bytes(ARM.colors).forEach((c, i) => colors.set([...ARM.palette[c], 1], i * 4));
  return {
    positions: Float32Array.from(new Int16Array(bytes(ARM.positions).buffer), (v) => v * ARM.unit),
    normals: Float32Array.from(new Int8Array(bytes(ARM.normals).buffer), (v) => v / 127),
    colors,
    indices: new Uint16Array(bytes(ARM.indices).buffer),
    matricesIndices: Float32Array.from(bytes(ARM.matricesIndices)),
    matricesWeights: Float32Array.from(bytes(ARM.matricesWeights), (v) => v / 255),
  };
}

let template = null;
/** 右手の型（頂点・骨）。左手は鏡に映す */
function buildTemplate() {
  if (template) return template;
  const names = ARM.bones.map((b) => b.name);
  const rest = ARM.bones.map((b) => Matrix.FromArray(b.matrix));
  const index = Object.fromEntries(names.map((n, i) => [n, i]));
  const length = (name) => {
    // 子の骨の位置（親から見た）の長さ＝この骨の長さ
    const child = ARM.bones.findIndex((b) => b.parent === index[name]);
    return child >= 0 ? rest[child].getTranslation().length() : 0.02;
  };
  const vertices = readArm();
  const upper = rest[index.Forearm].getTranslation().length();
  const fore = rest[index.Wrist].getTranslation().length();
  // 肩側の端の点は、伸ばすための骨（SleeveEnd）だけで動かす
  for (let v = 0; v < ARM.vertices; v++) {
    if (vertices.positions[v * 3 + 2] > SLEEVE.end - upper - fore) continue;
    vertices.matricesIndices.set([ARM.bones.length, 0, 0, 0], v * 4);
    vertices.matricesWeights.set([1, 0, 0, 0], v * 4);
  }
  template = { vertices, names, rest, index, upper, fore, length };
  return template;
}

/** 指の関節 j を angle だけ曲げる回転（骨の座標）。drop は親指の付け根を手のひら側へ倒す角度 */
function fingerRotation(finger, j, angle, side, drop = 0) {
  if (finger !== 'Thumb') return Matrix.RotationX(angle);
  // 親指は4本の指と曲がる面が違う: 手のひらへ倒しつつ、指の方へ横切るように曲げる
  // （付け根は横切る向きを強く、先の2関節は手のひら寄り。軸は 曲げ軸X と 甲Y の間）
  const t = j === 0 ? THUMB_AXIS[0] : THUMB_AXIS[1];
  const axis = new Vector3(Math.cos(t), Math.sin(t) * side, 0).normalize();
  const r = Matrix.RotationAxis(axis, angle * (j === 0 ? 0.9 : 1));
  return j === 0 && drop ? r.multiply(Matrix.RotationX(drop)) : r;
}

/** 手の型の寸法（m、手の座標）: 手のひらの厚み、柄の前の端（指の付け根の手前）、指の太さ、指先の骨の長さ */
const HAND = { palm: 0.0145, front: 0.084, finger: 0.0088, thumb: 0.0098, tip: 0.013 };

/**
 * 縦長の画面は下の方まで映るので、腕の肩側の端が見えることがある。見えるときだけ、端を後ろへ伸ばして画面の外へ出す
 * （いつも伸ばすと、肩が手より前に来る動きで、伸ばした先が画面に入る）。
 * end = 端とみなす長さ、extra = 伸ばす長さ、radius = 端の太さの半径（m）
 */
const SLEEVE = { end: 0.02, extra: 1.5, radius: 0.06 };

const gripCache = new Map();
/**
 * 太さ radius（m、手の座標）の柄を握る形。柄は曲げ軸 X と平行に、手のひらに付けて置く。
 * 4本の指は関節ごとに柄へ触れるまで曲げ、親指は柄にも指にも埋まらず柄に一番近づく角度を探す（指が柄に埋まる・浮くのを防ぐ）。
 * @returns {{ shape: object, grip: BABYLON.Vector3, radius: number }} 指の形と、柄の中心が通る所（手の座標、place の grip に渡す）
 */
export function gripAround(radius) {
  const key = Math.round(radius * 2000);
  if (gripCache.has(key)) return gripCache.get(key);
  const { rest, index } = buildTemplate();
  const center = new Vector3(0, -(HAND.palm + radius), HAND.front - radius);
  const shape = { spread: 0 };
  const chain = (finger, j, angle, parent, drop = 0) => fingerRotation(finger, j, angle, 1, drop).multiply(rest[index[`${finger}${j + 1}`]]).multiply(parent);
  const lengthOf = (finger, j) => (j < 2 ? rest[index[`${finger}${j + 2}`]].getTranslation().length() : HAND.tip);
  const ends = (m, length) => [m.getTranslation(), Vector3.TransformCoordinates(new Vector3(0, 0, length), m)];
  // 線分と柄の軸（X と平行）の距離
  const toHandle = ([a, b]) => {
    const dy = b.y - a.y;
    const dz = b.z - a.z;
    const k = Math.min(1, Math.max(0, ((center.y - a.y) * dy + (center.z - a.z) * dz) / (dy * dy + dz * dz)));
    return Math.hypot(a.y + dy * k - center.y, a.z + dz * k - center.z);
  };
  const segments = [];
  for (const finger of FINGERS.slice(1)) {
    shape[finger] = [];
    let parent = Matrix.Identity();
    for (let j = 0; j < 3; j++) {
      const length = lengthOf(finger, j);
      let angle = 0.1;
      while (angle < 1.75 && toHandle(ends(chain(finger, j, angle + 0.05, parent), length)) > radius + HAND.finger) angle += 0.05;
      shape[finger].push(angle);
      parent = chain(finger, j, angle, parent);
      segments.push(ends(parent, length));
    }
  }
  // 親指: 総当たり（1つの太さにつき1回だけ）。埋まる向きは早めに捨てる
  const tipX = rest[index.Index1].getTranslation().x - 0.012; // 親指の先は人差し指の横まで（柄の先へ突き出さず、小指の側へも流れない）
  const costOf = (m, j) => {
    const seg = ends(m, lengthOf('Thumb', j));
    const gap = toHandle(seg) - radius - HAND.thumb;
    let cost = gap < 0 ? -gap * 400 : j > 0 ? gap * 60 : 0;
    if (j === 2) cost += (Math.max(0, tipX - seg[1].x) + Math.max(0, seg[1].x - tipX - 0.018)) * 60;
    for (const k of [0.25, 0.6, 1]) {
      const p = Vector3.Lerp(seg[0], seg[1], k);
      for (const other of segments) {
        const near = segmentDistance(p, other) - HAND.finger - HAND.thumb;
        if (near < 0) cost -= near * 400;
      }
    }
    return cost;
  };
  let best = Infinity;
  for (let drop = -0.6; drop <= 1.21; drop += 0.2) {
    for (let a = -0.6; a <= 1.31; a += 0.15) {
      const m1 = chain('Thumb', 0, a, Matrix.Identity(), drop);
      const c1 = costOf(m1, 0) + 0.1 * Math.abs(drop);
      if (c1 >= best) continue;
      for (let b = 0; b <= 1.21; b += 0.15) {
        const m2 = chain('Thumb', 1, b, m1);
        const c2 = c1 + costOf(m2, 1);
        if (c2 >= best) continue;
        for (let c = 0; c <= 1.21; c += 0.2) {
          const cost = c2 + costOf(chain('Thumb', 2, c, m2), 2);
          if (cost < best) { best = cost; shape.Thumb = [a, b, c]; shape.drop = drop; }
        }
      }
    }
  }
  const result = { shape, grip: center, radius };
  gripCache.set(key, result);
  return result;
}

function segmentDistance(p, [a, b]) {
  const d = b.subtract(a);
  const k = Math.min(1, Math.max(0, Vector3.Dot(p.subtract(a), d) / (d.lengthSquared() || 1)));
  return Vector3.Distance(p, a.add(d.scale(k)));
}

/** 指が届く範囲（手の座標、m）と、関節ごとの曲げの限り（ラジアン） */
const REACH = [[-0.08, 0.08], [-0.14, 0.05], [-0.01, 0.21]];
const CURL_MAX = [1.4, 1.6, 1.1];
/** 手のひらの中心線（手の座標の z）・厚みの半分・動かしてよい幅（m） */
const PALM = [0.045, 0.065, 0.085];
const PALM_THICK = 0.0145;
const PALM_MOVE = 0.03;

/** 点 p が、三角形のどれかから r より近いか */
function nearTriangles(p, list, r) {
  const { x, y, z } = p;
  for (let i = 0; i < list.length; i += 9) {
    let far = false;
    for (let c = 0; c < 3 && !far; c += 1) {
      const v = c === 0 ? x : c === 1 ? y : z;
      far = Math.max(list[i + c], list[i + c + 3], list[i + c + 6]) < v - r || Math.min(list[i + c], list[i + c + 3], list[i + c + 6]) > v + r;
    }
    if (!far && triangleDistance(p, list, i) < r) return true;
  }
  return false;
}

function triangleDistance(p, list, i) {
  const [a, b, c] = [0, 3, 6].map((k) => new Vector3(list[i + k], list[i + k + 1], list[i + k + 2]));
  const n = Vector3.Cross(b.subtract(a), c.subtract(a));
  const area = n.length();
  if (area > 1e-12) {
    n.scaleInPlace(1 / area);
    const height = Vector3.Dot(p.subtract(a), n);
    const q = p.subtract(n.scale(height));
    const inside = [[a, b], [b, c], [c, a]].every(([u, v]) => Vector3.Dot(Vector3.Cross(v.subtract(u), q.subtract(u)), n) >= 0);
    if (inside) return Math.abs(height);
  }
  return Math.min(segmentDistance(p, [a, b]), segmentDistance(p, [b, c]), segmentDistance(p, [c, a]));
}

export class FpArm {
  /**
   * @param {BABYLON.Scene} scene
   * @param {string} name
   * @param {1|-1} side 1 = 右手、-1 = 左手
   * @param {BABYLON.TransformNode} parent 腕を置く親（その座標で目標を渡す）
   * @param {number} scale 大きさ（手前の武器と同じ縮め方）
   */
  constructor(scene, name, side, parent, scale) {
    const t = buildTemplate();
    this.side = side;
    this.scale = scale;
    const mirror = side < 0;
    const positions = t.vertices.positions.slice();
    const normals = t.vertices.normals.slice();
    const indices = t.vertices.indices.slice();
    if (mirror) {
      for (let i = 0; i < positions.length; i += 3) {
        positions[i] = -positions[i];
        normals[i] = -normals[i];
      }
      for (let i = 0; i < indices.length; i += 3) [indices[i + 1], indices[i + 2]] = [indices[i + 2], indices[i + 1]];
    }
    const mesh = new Mesh(name, scene);
    const data = new VertexData();
    data.positions = positions;
    data.normals = normals;
    data.indices = indices;
    data.colors = t.vertices.colors;
    data.matricesIndices = t.vertices.matricesIndices;
    data.matricesWeights = t.vertices.matricesWeights;
    data.applyToMesh(mesh, true);
    mesh.parent = parent;
    mesh.scaling.setAll(scale);
    const material = new StandardMaterial(`${name}_mat`, scene);
    material.diffuseColor = Color3.White();
    material.specularColor = new Color3(0.08, 0.08, 0.07);
    material.specularPower = 24;
    mesh.material = material;
    mesh.hasVertexAlpha = false;
    // 骨
    const S = Matrix.Scaling(-1, 1, 1);
    this.rest = t.rest.map((m) => (mirror ? S.multiply(m).multiply(S) : m.clone()));
    const skeleton = new Skeleton(`${name}_skel`, `${name}_skel`, scene);
    this.bones = [];
    ARM.bones.forEach((b, i) => {
      const parentBone = b.parent >= 0 ? this.bones[b.parent] : null;
      this.bones.push(new Bone(b.name, skeleton, parentBone, this.rest[i].clone()));
    });
    this.sleeveEnd = new Bone('SleeveEnd', skeleton, this.bones[t.index.UpperArm], Matrix.Identity());
    mesh.skeleton = skeleton;
    mesh.numBoneInfluencers = 4;
    this.mesh = mesh;
    this.skeleton = skeleton;
    this.index = t.index;
    this.upperLength = t.upper;
    this.foreLength = t.fore;
    this.shape = cloneShape(HAND_SHAPES.relaxed);
    this.screenEdge = null; // 画面の端（目から 1 先での縦横の半分、手前の武器の座標）。firstPersonAim が毎フレーム入れる
    this.basis = null; // 今の手の向き（なめらかに移すため）
    this.tmp = { s: new Vector3(), q: new Quaternion(), p: new Vector3() };
  }

  setBoneLocal(name, m) {
    const bone = this.bones[this.index[name]];
    m.decompose(this.tmp.s, this.tmp.q, this.tmp.p);
    bone.scaling = this.tmp.s;
    bone.rotationQuaternion = this.tmp.q;
    bone.position = this.tmp.p;
  }

  /**
   * 指の形を目標へ寄せる（rate = 1 秒あたりの寄り方。0 ならすぐ）
   * @param {object} target HAND_SHAPES の形、または撮った動きの1コマ
   */
  blendShape(target, dt, rate = 18) {
    const k = rate > 0 ? 1 - Math.exp(-dt * rate) : 1;
    for (const f of FINGERS) {
      const to = target[f] ?? HAND_SHAPES.relaxed[f];
      for (let j = 0; j < 3; j++) this.shape[f][j] += (to[j] - this.shape[f][j]) * k;
    }
    this.shape.spread += ((target.spread ?? 0) - this.shape.spread) * k;
    this.shape.drop = (this.shape.drop ?? 0) + ((target.drop ?? 0) - (this.shape.drop ?? 0)) * k;
  }

  /**
   * 腕と手を置く（座標はすべて親の座標）
   * @param {object} o
   * @param {BABYLON.Vector3} o.shoulder 肩
   * @param {BABYLON.Vector3} o.contact 握る所（手のひらのこの点を合わせる）
   * @param {BABYLON.Vector3} o.along 指の向き（曲げる前）
   * @param {BABYLON.Vector3} o.back 手の甲の向き
   * @param {BABYLON.Vector3} [o.grip] 手の中で握る所の位置（手の座標、m）
   * @param {BABYLON.Vector3} [o.pole] 肘を出す向き
   * @param {number} [o.turn] 向きの寄り方（1 秒あたり、0 ならすぐ）
   * @param {number} [o.dt]
   * @param {number} [o.bend] 手首が折れてよい角度（ラジアン）。超える分は、握りも肘の曲がりも変えずに肩を動かして直す
   */
  place({ shoulder, contact, along, back, grip = null, pole = null, turn = 0, dt = 0, bend = null }) {
    const sc = this.scale;
    const side = this.side;
    // 手の向き: 前の向きからなめらかに
    const want = handBasis(along, back);
    if (!this.basis || turn <= 0) this.basis = want;
    else {
      const qa = Quaternion.FromRotationMatrix(this.basis);
      const qb = Quaternion.FromRotationMatrix(want);
      const q = Quaternion.Slerp(qa, qb, 1 - Math.exp(-dt * turn));
      this.basis = new Matrix();
      q.toRotationMatrix(this.basis);
    }
    const basis = this.basis;
    // 手首の位置: 握る所（手の座標）が contact に来るように
    const g = grip ?? new Vector3(0, -0.035, 0.065);
    const W = contact.subtract(Vector3.TransformNormal(g, basis).scale(sc)).scale(1 / sc);
    // 肩（腕の座標）。届かないときは肩を手の方へ寄せる
    let S = shoulder.scale(1 / sc);
    const L1 = this.upperLength;
    const L2 = this.foreLength;
    const reach = (L1 + L2) * 0.995;
    let d = Vector3.Distance(S, W);
    if (d > reach) {
      S = W.add(S.subtract(W).normalize().scale(reach));
      d = reach;
    }
    const dir = W.subtract(S).normalize();
    const a = (L1 * L1 - L2 * L2 + d * d) / (2 * d);
    const h = Math.sqrt(Math.max(0, L1 * L1 - a * a));
    let p = pole ?? new Vector3(side, -1, -0.3);
    p = p.subtract(dir.scale(Vector3.Dot(p, dir)));
    if (p.lengthSquared() < 1e-8) p = new Vector3(side, 0, 0);
    p.normalize();
    let E = S.add(dir.scale(a)).add(p.scale(h));
    if (bend !== null) {
      const hand = axisRow(basis, 2);
      const fore = W.subtract(E).normalize();
      const angle = Math.acos(Math.min(1, Math.max(-1, Vector3.Dot(hand, fore))));
      if (angle > bend) {
        // 前腕を手の向きへ寄せ、上腕も同じだけ回す（肘の曲がりはそのまま）
        const q = Quaternion.RotationAxis(Vector3.Cross(fore, hand).normalize(), angle - bend);
        const upper = E.subtract(S).applyRotationQuaternion(q);
        E = W.subtract(fore.applyRotationQuaternion(q).scale(L2));
        S = E.subtract(upper);
      }
    }
    this.wrist = W;
    // 腕の骨の向き: 骨の先へ Z、甲（Y）は手の甲の向きを骨に直交させたもの（ねじれを前腕に分ける）
    const handBack = axisRow(basis, 1);
    const elbowOut = p;
    const upperBack = handBack.add(elbowOut.scale(-0.6));
    const absUpper = frame(handBasis(E.subtract(S), upperBack.lengthSquared() > 1e-6 ? upperBack : handBack), S);
    const absFore = frame(handBasis(W.subtract(E), handBack), E);
    const absWrist = frame(basis, W);
    this.setBoneLocal('UpperArm', absUpper);
    this.setBoneLocal('Forearm', absFore.multiply(Matrix.Invert(absUpper)));
    this.setBoneLocal('Wrist', absWrist.multiply(Matrix.Invert(absFore)));
    this.sleeveEnd.position = new Vector3(0, 0, this.sleeveShows(S, S.subtract(E).normalize()) ? -SLEEVE.extra : 0);
    this.applyFingers();
  }

  /** 手の近くの三角形だけを、手の座標へ移す */
  nearHand(triangles) {
    const { m } = Matrix.Invert(frame(this.basis, this.wrist));
    const sc = this.scale;
    const near = [];
    const t = new Float32Array(9);
    for (let i = 0; i < triangles.length; i += 9) {
      for (let k = 0; k < 9; k += 3) {
        const x = triangles[i + k] / sc;
        const y = triangles[i + k + 1] / sc;
        const z = triangles[i + k + 2] / sc;
        for (let c = 0; c < 3; c += 1) t[k + c] = x * m[c] + y * m[4 + c] + z * m[8 + c] + m[12 + c];
      }
      if ([0, 1, 2].every((c) => Math.max(t[c], t[c + 3], t[c + 6]) > REACH[c][0] && Math.min(t[c], t[c + 3], t[c + 6]) < REACH[c][1])) near.push(...t);
    }
    return near;
  }

  /**
   * 手のひらが物に触れる所まで、手を手のひらの向きに動かす（place の後に呼ぶ）
   * @returns {BABYLON.Vector3} 直した握りの点（place の grip）
   */
  fitPalm(grip, triangles) {
    const near = this.nearHand(triangles);
    const touches = (y) => PALM.some((z) => nearTriangles(new Vector3(0, y, z), near, PALM_THICK));
    let y = PALM_MOVE; // 甲の側へ離した所から近づける
    while (y > -PALM_MOVE && !touches(y)) y -= 0.001;
    if (y <= -PALM_MOVE) return grip; // 触れる物が無い
    this.wrist = this.wrist.add(axisRow(this.basis, 1).scale(y));
    return grip.subtract(new Vector3(0, y, 0));
  }

  /**
   * 今の手の位置のまま、指を関節ごとに物へ触れるまで曲げた形を作る（place の後に呼ぶ）。触れる物が無い指は shape のまま
   * @param {object} shape もとの指の形（HAND_SHAPES）
   * @param {string[]} fingers 曲げる指（親指のほか）
   * @param {Float32Array} triangles 握る物の三角形（親の座標、1枚につき 9 個）
   */
  fitFingers(shape, fingers, triangles) {
    const near = this.nearHand(triangles);
    const fit = { ...shape };
    for (const finger of fingers) {
      const angles = [];
      let touched = false;
      let parent = Matrix.Identity();
      for (let j = 0; j < 3; j += 1) {
        const rest = this.rest[this.index[`${finger}${j + 1}`]];
        const length = j < 2 ? this.rest[this.index[`${finger}${j + 2}`]].getTranslation().length() : HAND.tip;
        const pose = (angle) => fingerRotation(finger, j, angle, this.side).multiply(rest).multiply(parent);
        const hit = (angle) => [0.45, 0.75, 1].some((k) => nearTriangles(Vector3.TransformCoordinates(new Vector3(0, 0, length * k), pose(angle)), near, HAND.finger));
        let angle = -0.1;
        while (angle < CURL_MAX[j] && !hit(angle + 0.05)) angle += 0.05;
        if (angle < CURL_MAX[j]) touched = true;
        else if (!touched) angle = shape[finger][j];
        angles.push(angle);
        parent = pose(angle);
      }
      if (touched) fit[finger] = angles;
    }
    return fit;
  }

  /** 腕の肩側の端が画面の中に見えるか（S = 肩、out = 肩から先へ伸ばす向き。腕の座標） */
  sleeveShows(S, out) {
    if (!this.screenEdge) return false;
    const holder = this.mesh.parent;
    const toView = holder.computeWorldMatrix(true).multiply(Matrix.Invert(holder.parent.computeWorldMatrix(true)));
    const { x, y } = this.screenEdge;
    const onScreen = (p, radius) => {
      const v = Vector3.TransformCoordinates(p.scale(this.scale), toView);
      const r = radius * this.scale;
      return Math.abs(v.x) < x * v.z + r * Math.hypot(1, x) && Math.abs(v.y) < y * v.z + r * Math.hypot(1, y);
    };
    if (onScreen(S, 0)) return true;
    // 端の縁だけが見えるとき: 伸ばした先が画面に入ってくる向きなら、伸ばさない
    return onScreen(S, SLEEVE.radius) && ![0.15, 0.4, 0.8].some((d) => onScreen(S.add(out.scale(d)), 0));
  }

  applyFingers() {
    const sh = this.shape;
    const spread = sh.spread ?? 0;
    const spreadOf = { Index: -1, Middle: 0, Ring: 0.6, Pinky: 1.2 };
    for (const f of FINGERS) {
      for (let j = 0; j < 3; j++) {
        const name = `${f}${j + 1}`;
        const i = this.index[name];
        let r = fingerRotation(f, j, sh[f][j], this.side, sh.drop);
        if (j === 0 && spreadOf[f]) r = r.multiply(Matrix.RotationY(spread * spreadOf[f] * this.side));
        this.setBoneLocal(name, r.multiply(this.rest[i]));
      }
    }
  }

  setEnabled(on) {
    this.mesh.setEnabled(on);
  }

  dispose() {
    this.mesh.dispose(false, true);
    this.skeleton.dispose();
  }
}

function cloneShape(s) {
  const out = { spread: s.spread ?? 0 };
  for (const f of FINGERS) out[f] = [...s[f]];
  return out;
}
