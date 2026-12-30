/**
 * heroGlb.js — 主人公（スクリプトで作った GLB）を読み込み、トゥーン塗りと動きを付ける（2026-11-28）。
 *
 * - モデル: assets/hero.glb（設定画を測った値からスクリプト生成。骨29本・4影響・まばたきモーフ・クリップ15本。剣・種まき・収穫は tools/hero-clips で足す）
 *   作り方は character-pipeline の build_model.py → rig.py → motion2.py → bake.py → export.py。
 * - 見た目 v2（2026-12-03、参考画像＝白シャツ袖まくり・赤スカーフ＋ゴーグル・革ハーネス・オリーブのカーゴパンツ・編み上げブーツ）:
 *   胴・腕・脚・ブーツは継ぎ目のない1枚の曲面（HERO_body、色はテクスチャ）。骨・動きは以前と同じ。
 *   作り方は character-pipeline/v2/make_v2.sh（build2.py → export.py → splice_anims.py で旧GLBの動きを移植）。
 * - 動き（2026-11-28 改訂）: CMU モーションキャプチャを自分の骨格へ再ターゲットしたもの。
 *   歩き 35_01、走り・全力疾走 09_11（ゲームの速さ 4.5 / 7.5 m/s に合わせて歩幅を広げ、前傾を足す）、
 *   待機 82_08（立ち止まり）、つるはし 80_71（上から地面へ振り下ろす1打）、
 *   斧 124_07（両手の横振りを、伐採の形＝横向きに立ち右肩の上から幹へ約45°で打ち込み刃を引き抜く、に直したもの）、
 *   ジャンプ・落下 75_01（走り跳びの空中姿勢）、着地 16_01。スライディングだけはキーで作ったもの。
 *   どの歩容ループも左足の接地から始まるので、位相を共通にして混ぜられる。
 * - 道具: 右手の骨に付いた剛体。毎フレーム手首を回して、振りの間は柄を腕の延長に・刃を振る向きに、
 *   持ち歩くときは柄を斜め下へ向ける（手首の向きはモーキャプでは粗いため）。
 *   AnimationGroup の再生は使わず、キーを取り出して毎フレーム自前で混ぜる（重み・上半身だけの重ね・位相合わせ）。
 * - 揺れ物: 髪（後ろ・左右・前髪）と腰の布は骨をばねで動かす。
 * - 塗り: 骨対応のトゥーン ShaderMaterial（toon.js と同じ陰影）＋骨対応の輪郭線。目は unlit。
 *
 * 2.45.0（2026-12-23）: 見た目を 3D Builds で作った主人公に入れ替えた。形は部品ごとに書き出し、
 *   character-pipeline/3d-builds/game/（build.py → pack.py）で軽くして骨に付け、動きは前の GLB から移している。
 *   色は全部頂点色（RGB = 色、A = 影のなりやすさ）。右手のスパナは TOOL__wrench として体から分けてある。
 *
 * API は以前と同じ: { root, animate(dt, state), setTool(name), swing(hit) }。
 * 読み込みは非同期。読み込み前は何も表示しない。読み込み後に onReady(meshes) を呼ぶ（影の登録用）。
 */
import { HERO_LIGHT } from './toon.js';
import { Spring2 } from './heroMotion.js';
import { createWeaponRig } from './heroWeapons.js';

const { TransformNode, Vector3, Quaternion, Matrix } = BABYLON;
const S = () => BABYLON.Effect.ShadersStore;

/** 歩容ループの速さ（接地した足から測った m/s）。周期の長さはクリップから取る。motion2.py の report.json の値 */
/** 2.45.0: 新しいモデルは脚が 1.062 倍長く、同じ動きでも一歩がその分広い */
const LEG_RATIO = 1.062;
const GAIT = { walk: 1.066 * LEG_RATIO, run: 3.763 * LEG_RATIO, sprint: 4.039 * LEG_RATIO };
/** 足の回転の上限（周期/秒）。これより速く走るときは少し滑らせる（毎分240歩。人の全力疾走は毎分190〜220歩ほど） */
const MAX_CYCLE_RATE = 2.0;
/** にぎった手の穴の中心（休みの姿勢で手首から: 外・下・前後、m）。character-pipeline/3d-builds の握りの位置 */
const FIST = { out: 0.0116, down: -0.0804, back: -0.02 };
/** ピッケル・斧の柄尻を伸ばす長さと、左手がにぎる所（右手から柄尻の方へ、m） */
const HANDLE_EXTRA = 0.08;
const LEFT_ON_HANDLE = 0.105;
/** 刃を振る向きへ合わせるために、手首を柄の軸回りにひねってよい角度（ラジアン） */
const TOOL_ROLL = { pickaxe: 0.35, axe: 0.9 };
/** 頭（髪まで）と、柄・手の間に空ける大きさ: 頭の骨からの高さと半径（m） */
const HEAD_CLEAR = { up: 0.1, radius: 0.21 };
/** 太い物をにぎる手の形（モーフ）が開く量（手の穴の半径の増え方、m） */
const WIDE_GRIP = 0.015;
/** 下ろした腕を外へ開く角度（ラジアン） */
const ARM_OPEN = 0.24;
/** 立ち姿は元の動きのままだと顎が上がって見えるので、頭を少し引く角度（ラジアン）。走っているときは引かない */
const HEAD_NOD = 0.2;
// 立ち姿の角度（ラジアン）。設定画を横から測った値に合わせる
const STAND = { thigh: 0.02, foot: 0.09, spread: 0.03, chest: 0.11, neck: 0.14 };
/** 動いている間に、太くなったズボン・ブーツと腰の袋へ手足が当たらないように外へ開く角度（ラジアン）。tests/hero-motion.js で測って決めた */
const MOVE = { leg: 0.045, swingLeg: 0.14, arm: 0.12, armOut: 0.15 };
/** 体のまわりで、にぎりこぶしの中心を入れない楕円の大きさ（腰の袋の所と胸の所の [横, 前後]、m） */
const BODY_CLEAR = { hip: [0.245, 0.2], chest: [0.175, 0.17] };
/** 左の靴底の角（休みの姿勢の体の座標、m。右は左右を返す）。床に埋まらないかをここで見る */
const SOLE = { foot: [[0.125, 0, 0.11], [0.195, 0, 0.11], [0.103, 0, 0.09], [0.206, 0, 0.09], [0.108, 0, -0.1], [0.234, 0, -0.1]], toe: [[0.114, 0, -0.15], [0.23, 0, -0.15], [0.177, 0, -0.175]] };
/** しゃがみ（#739）: 腰の高さと、ひざを外へ開く角度、歩幅の半分、足を上げる高さ（m・ラジアン） */
const CROUCH = { hip: 0.28, ahead: 0.07, knee: 0.42, step: 0.12, lift: 0.07, spine: 0.88, look: 0.38 };
/** 振り: 振り上げが終わる時刻・当たる時刻（秒）。連続で振るときは振り上げた姿勢から始める */
/** 前かがみになる回転の向き（root の X 軸回り）。検査で決めた符号 */
const LEAN_SIGN = 1;
const SWING = { lift: { pickaxe: 0.233, axe: 0.2 }, hit: { pickaxe: 0.433, axe: 0.4 }, hold: 0.9, fade: 0.35 };
/** 種まき・収穫の動きの長さ（2026-12-30 ユーザー決定: 約1.2秒）と、立ち姿へ戻る秒数 */
const ACT = { seconds: 1.2, out: 0.15 };
/** 体ごとの動きの始まりに、前の姿勢からつなぐ秒数 */
const MOTION_IN = 0.07;
/** ひざの骨から、ひざの表までの厚み（m） */
const KNEE_RADIUS = 0.07;
const UPPER = new Set(['spine', 'chest', 'upper_chest', 'neck', 'head', 'shoulder.L', 'shoulder.R', 'upper_arm.L', 'upper_arm.R',
  'forearm.L', 'forearm.R', 'hand.L', 'hand.R']);

function registerShaders() {
  if (S().heroSkinToonVertexShader) return;
  S().heroSkinToonVertexShader = `
precision highp float;
attribute vec3 position;
attribute vec3 normal;
#ifdef VERTEXCOLOR
attribute vec4 color;
#endif
#ifdef UV1
attribute vec2 uv;
#endif
#include<bonesDeclaration>
#include<morphTargetsVertexGlobalDeclaration>
#include<morphTargetsVertexDeclaration>[0..maxSimultaneousMorphTargets]
uniform mat4 world;
uniform mat4 viewProjection;
varying vec3 vNormalW;
varying vec3 vPosW;
varying vec4 vColor;
varying vec2 vUV;
void main() {
  vec3 positionUpdated = position;
  vec3 normalUpdated = normal;
#include<morphTargetsVertexGlobal>
#include<morphTargetsVertex>[0..maxSimultaneousMorphTargets]
  mat4 finalWorld = world;
#include<bonesVertex>
  vec4 p = finalWorld * vec4(positionUpdated, 1.0);
  vPosW = p.xyz;
  vNormalW = normalize(mat3(finalWorld) * normalUpdated);
#ifdef VERTEXCOLOR
  // glTF の頂点色は linear。陰影の式は sRGB の値で調整してあるので戻す（A は影のなりやすさ）
  vColor = vec4(pow(max(color.rgb, vec3(0.0)), vec3(1.0 / 2.2)), color.a);
#else
  vColor = vec4(1.0, 1.0, 1.0, 0.5);
#endif
#ifdef UV1
  vUV = uv;
#else
  vUV = vec2(0.0);
#endif
  gl_Position = viewProjection * p;
}`;
  S().heroSkinToonFragmentShader = `
precision highp float;
varying vec3 vNormalW;
varying vec3 vPosW;
varying vec4 vColor;
varying vec2 vUV;
uniform vec3 uLightDir;
uniform vec3 uCameraPos;
uniform float uThreshold;
uniform float uSoftness;
uniform float uExposure;
uniform float uKind;
uniform float uUseTex;
uniform float uTexBias;
uniform float uTexSrgb;
#ifdef UV1
uniform sampler2D uTex;
#endif
void main() {
  vec3 v = normalize(uCameraPos - vPosW);
  // GLB は左右反転（glTF→左手系）で巻き順が逆になるので gl_FrontFacing ではなく視線で表裏を決める
  vec3 n = normalize(vNormalW);
  if (dot(n, v) < 0.0) n = -n;
  float k = uKind;
  vec4 c = vColor;
#ifdef UV1
  if (uUseTex > 0.5) { vec4 t = texture2D(uTex, vUV); c = vec4(uTexSrgb > 0.5 ? pow(max(t.rgb, vec3(0.0)), vec3(1.0 / 2.2)) : t.rgb, uTexBias > 0.5 ? 0.5 : 0.85); }
#endif
  vec3 tint = vec3(0.80, 0.75, 0.77);
  float ambient = 0.24;
  float rimStrength = 0.22;
  if (k == 1.0) { tint = vec3(0.95, 0.88, 0.87); ambient = 0.32; rimStrength = 0.2; }
  else if (k == 2.0) { tint = vec3(0.80, 0.75, 0.77); ambient = 0.26; rimStrength = 0.16; }
  else if (k == 3.0) { tint = vec3(0.62, 0.58, 0.7); ambient = 0.3; rimStrength = 0.45; }
  float ndl = dot(n, uLightDir);
  float th = uThreshold + (0.5 - c.a) * 2.2;
  float lit = smoothstep(th - uSoftness, th + uSoftness, ndl);
  vec3 base = c.rgb;
  vec3 col = mix(base * tint, base, lit);
  col = max(col, base * ambient);
  float rim = pow(1.0 - clamp(dot(n, v), 0.0, 1.0), 4.0);
  col += vec3(1.0, 0.95, 0.92) * rim * rimStrength * (0.35 + 0.65 * lit);
  if (k == 2.0) {
    float ny = dot(n, normalize(vec3(0.0, 1.0, 0.0) + v * 0.35));
    float band = smoothstep(0.62, 0.67, ny) * (1.0 - smoothstep(0.71, 0.75, ny));
    col += base * 0.13 * band * (0.4 + 0.6 * lit);
  } else if (k == 3.0) {
    vec3 h = normalize(uLightDir + v);
    col += vec3(1.0, 0.94, 0.8) * smoothstep(0.86, 0.9, dot(n, h)) * 0.55;
  }
  col = (col - 0.5) * 1.08 + 0.5;
  gl_FragColor = vec4(col * uExposure, 1.0);
}`;
  S().heroSkinLineVertexShader = `
precision highp float;
attribute vec3 position;
attribute vec3 normal;
#ifdef VERTEXCOLOR
attribute vec4 color;
#endif
#include<bonesDeclaration>
#include<morphTargetsVertexGlobalDeclaration>
#include<morphTargetsVertexDeclaration>[0..maxSimultaneousMorphTargets]
uniform mat4 world;
uniform mat4 view;
uniform mat4 projection;
uniform vec2 uResolution;
uniform float uWidthPx;
uniform float uMaxWorld;
varying vec3 vColor;
void main() {
  vec3 positionUpdated = position;
  vec3 normalUpdated = normal;
#include<morphTargetsVertexGlobal>
#include<morphTargetsVertex>[0..maxSimultaneousMorphTargets]
  mat4 finalWorld = world;
#include<bonesVertex>
  vec4 viewPos = view * finalWorld * vec4(positionUpdated, 1.0);
  vec3 nView = normalize(mat3(view) * mat3(finalWorld) * normalUpdated);
  vec4 clip = projection * viewPos;
  vec2 dir = (projection * vec4(nView, 0.0)).xy * uResolution;
  float dl = length(dir);
  dir = dl > 1e-5 ? dir / dl : vec2(0.0);
  vec2 offset = dir * (uWidthPx * 2.0) / uResolution * clip.w;
  float maxOff = uMaxWorld * projection[1][1];
  offset = clamp(offset, -vec2(maxOff), vec2(maxOff));
  clip.xy += offset;
  clip.z += 0.0004 * clip.w;
  gl_Position = clip;
#ifdef VERTEXCOLOR
  vColor = pow(max(color.rgb, vec3(0.0)), vec3(1.0 / 2.2));
#else
  vColor = vec3(0.8, 0.7, 0.65);
#endif
}`;
  S().heroSkinLineFragmentShader = `
precision highp float;
uniform vec3 uLineColor;
varying vec3 vColor;
void main() { gl_FragColor = vec4(mix(uLineColor, vColor * 0.35, 0.3), 1.0); }`;
}

const BONE_UNIFORMS = ['mBones', 'boneTextureWidth', 'morphTargetInfluences', 'morphTargetTextureInfo', 'morphTargetTextureIndices',
  'morphTargetCount'];
const BONE_SAMPLERS = ['boneSampler', 'morphTargets'];

function toonMaterial(scene, name, kind, texture, hasColor, texBias = false) {
  const defines = [];
  if (hasColor) defines.push('#define VERTEXCOLOR');
  if (texture) defines.push('#define UV1');
  const mat = new BABYLON.ShaderMaterial(name, scene, { vertex: 'heroSkinToon', fragment: 'heroSkinToon' }, {
    attributes: ['position', 'normal', 'color', 'uv'],
    uniforms: ['world', 'viewProjection', 'uLightDir', 'uCameraPos', 'uThreshold', 'uSoftness', 'uExposure', 'uKind', 'uUseTex', 'uTexBias', 'uTexSrgb', ...BONE_UNIFORMS],
    samplers: texture ? ['uTex', ...BONE_SAMPLERS] : BONE_SAMPLERS,
    defines,
  });
  mat.setVector3('uLightDir', HERO_LIGHT);
  mat.setFloat('uThreshold', 0.05);
  mat.setFloat('uSoftness', kind === 0 ? 0.06 : 0.03);
  mat.setFloat('uExposure', 1.04);
  mat.setFloat('uKind', kind);
  mat.setFloat('uUseTex', texture ? 1 : 0);
  mat.setFloat('uTexBias', texBias ? 1 : 0);
  // glTF の色テクスチャは sRGB バッファで読まれると読み出しが linear になる。体の色は sRGB の値で決めてあるので戻す
  mat.setFloat('uTexSrgb', texBias && texture && (texture._useSRGBBuffer || texture.getInternalTexture?.()?._useSRGBBuffer) ? 1 : 0);
  if (texture) mat.setTexture('uTex', texture);
  mat.backFaceCulling = false;
  mat.onBindObservable.add(() => {
    const cam = scene.activeCamera;
    if (cam) mat.getEffect().setVector3('uCameraPos', cam.globalPosition);
  });
  return mat;
}

function lineMaterial(scene, name, widthPx, color, hasColor) {
  const mat = new BABYLON.ShaderMaterial(name, scene, { vertex: 'heroSkinLine', fragment: 'heroSkinLine' }, {
    attributes: ['position', 'normal', 'color'],
    uniforms: ['world', 'view', 'projection', 'uResolution', 'uWidthPx', 'uMaxWorld', 'uLineColor', ...BONE_UNIFORMS],
    samplers: BONE_SAMPLERS,
    defines: hasColor ? ['#define VERTEXCOLOR'] : [],
  });
  // 表を消して裏だけ描く（背面法線押し出し）。GLB は左右反転の下にあり巻き順が逆なので、
  // ここでは cullBackFaces = true が「表を消す」になる
  mat.backFaceCulling = true;
  mat.cullBackFaces = true;
  mat.setFloat('uWidthPx', widthPx);
  mat.setFloat('uMaxWorld', 0.006);
  mat.setColor3('uLineColor', color);
  mat.onBindObservable.add(() => {
    const engine = scene.getEngine();
    mat.getEffect().setFloat2('uResolution', engine.getRenderWidth(), engine.getRenderHeight());
  });
  return mat;
}

/** AnimationGroup からキーを取り出す（30fps で一様に焼いてある） */
function extractClip(group) {
  const tracks = new Map();
  let frames = 0;
  let fps = 30;
  for (const ta of group.targetedAnimations) {
    const node = ta.target;
    const anim = ta.animation;
    const keys = anim.getKeys();
    fps = anim.framePerSecond;
    const name = node.name;
    if (!tracks.has(name)) tracks.set(name, { node, rot: null, pos: null });
    const tr = tracks.get(name);
    if (ta.animation.targetProperty === 'rotationQuaternion') {
      const arr = new Float32Array(keys.length * 4);
      keys.forEach((k, i) => { arr[i * 4] = k.value.x; arr[i * 4 + 1] = k.value.y; arr[i * 4 + 2] = k.value.z; arr[i * 4 + 3] = k.value.w; });
      tr.rot = arr;
      tr.t0 = keys[0].frame / fps;
      tr.dt = keys.length > 1 ? (keys[keys.length - 1].frame - keys[0].frame) / fps / (keys.length - 1) : 1 / 30;
      frames = Math.max(frames, keys.length);
    } else if (ta.animation.targetProperty === 'position') {
      const arr = new Float32Array(keys.length * 3);
      keys.forEach((k, i) => { arr[i * 3] = k.value.x; arr[i * 3 + 1] = k.value.y; arr[i * 3 + 2] = k.value.z; });
      tr.pos = arr;
      frames = Math.max(frames, keys.length);
    }
  }
  const duration = Math.max(1, frames - 1) / 30;
  return { name: group.name, tracks, frames, duration };
}

/** node とその親を上から順に計算し直す（骨を書き換えた直後に世界の位置・向きを読むため） */
function updateChain(node) {
  const chain = [];
  for (let n = node; n; n = n.parent) chain.push(n);
  for (let i = chain.length - 1; i >= 0; i -= 1) chain[i].computeWorldMatrix(true);
}

/** 位置 t 秒のキー（ループ/一回）を q・p に書き出す */
function sampleTrack(arr, comps, frames, t, loop, out) {
  const n = arr.length / comps;
  let f = t * 30;
  if (loop) { f %= (n - 1); if (f < 0) f += n - 1; } else f = Math.min(Math.max(f, 0), n - 1);
  const i0 = Math.floor(f);
  const i1 = Math.min(i0 + 1, n - 1);
  const u = f - i0;
  if (comps === 4) {
    let bx = arr[i1 * 4]; let by = arr[i1 * 4 + 1]; let bz = arr[i1 * 4 + 2]; let bw = arr[i1 * 4 + 3];
    const ax = arr[i0 * 4]; const ay = arr[i0 * 4 + 1]; const az = arr[i0 * 4 + 2]; const aw = arr[i0 * 4 + 3];
    if (ax * bx + ay * by + az * bz + aw * bw < 0) { bx = -bx; by = -by; bz = -bz; bw = -bw; }
    out[0] = ax + (bx - ax) * u; out[1] = ay + (by - ay) * u; out[2] = az + (bz - az) * u; out[3] = aw + (bw - aw) * u;
  } else {
    for (let c = 0; c < 3; c += 1) out[c] = arr[i0 * 3 + c] + (arr[i1 * 3 + c] - arr[i0 * 3 + c]) * u;
  }
  return out;
}

const smooth = (x) => x * x * (3 - 2 * x);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

/**
 * 太い物をにぎる手の形を、左右のモーフとして体のメッシュに足す（指の骨が無いので頂点を動かす）。
 * 手の穴を指先の側へ WIDE_GRIP だけ下げ、指をその周りに同じ長さのまま大きく巻き直す。親指は手のひら側へ逃がす。
 * @param center 手の穴の中心（体の座標、休みの姿勢）{ R, L }
 */
function addWideGrip(scene, meshes, root, center) {
  const body = meshes[0];
  const base = body.getVerticesData(BABYLON.VertexBuffer.PositionKind);
  const bones = body.getVerticesData(BABYLON.VertexBuffer.MatricesIndicesKind);
  const weights = body.getVerticesData(BABYLON.VertexBuffer.MatricesWeightsKind);
  const toBody = body.computeWorldMatrix(true).multiply(Matrix.Invert(root.getWorldMatrix()));
  const fromBody = Matrix.Invert(toBody);
  const manager = new BABYLON.MorphTargetManager(scene);
  const TOP = (38 * Math.PI) / 180; // 指の付け根の角度（手の穴から見て、手の甲の側を 0 として指先と逆へ）
  const RADIUS = 0.03; // 指の太さの真ん中までの半径
  const targets = {};
  for (const side of ['R', 'L']) {
    const bone = body.skeleton.bones.find((b) => b.name === `hand.${side}`).getIndex();
    const out = side === 'R' ? -1 : 1;
    const c = center[side];
    const moved = Float32Array.from(base);
    for (let i = 0; i < base.length / 3; i += 1) {
      let w = 0;
      for (let k = 0; k < 4; k += 1) if (bones[i * 4 + k] === bone) w += weights[i * 4 + k];
      if (w < 0.5) continue;
      const p = Vector3.TransformCoordinates(new Vector3(base[i * 3], base[i * 3 + 1], base[i * 3 + 2]), toBody).subtract(c);
      const x = p.x * out; const y = p.y;
      let dx = 0; let dy = 0;
      if (p.z < -0.027) { // 親指（人差し指より前）
        const k = smooth(clamp((0.03 - y) / 0.03, 0, 1));
        dx = -WIDE_GRIP * 0.8 * k; dy = -WIDE_GRIP * 0.4 * k;
      } else {
        const r = Math.hypot(x, y);
        let phi = TOP - Math.atan2(y, x);
        if (x < 0 && y > 0) phi = y < 0.008 ? phi + 2 * Math.PI : -1;
        const near = phi >= 0 ? 1 : x > 0 ? smooth(clamp(1 + phi / 0.9, 0, 1)) : 0;
        const start = Math.max(phi, 0);
        const turned = (start * RADIUS) / (RADIUS + WIDE_GRIP);
        const at = (radius, angle) => [radius * Math.cos(TOP - angle), radius * Math.sin(TOP - angle)];
        const [x0, y0] = at(r, start); const [x1, y1] = at(r + WIDE_GRIP, turned);
        dx = (x1 - x0) * near; dy = (y1 - WIDE_GRIP - y0) * near;
      }
      if (!dx && !dy) continue;
      const q = Vector3.TransformCoordinates(new Vector3(p.x + dx * out, y + dy, p.z).add(c), fromBody);
      moved[i * 3] = q.x; moved[i * 3 + 1] = q.y; moved[i * 3 + 2] = q.z;
    }
    const target = new BABYLON.MorphTarget(`wide_grip_${side}`, 0, scene);
    target.setPositions(moved);
    manager.addTarget(target);
    targets[side] = target;
  }
  for (const m of meshes) m.morphTargetManager = manager;
  return targets;
}

export function buildHeroModel(scene, options = {}) {
  registerShaders();
  const root = new TransformNode('player_root', scene);
  // glTF は +Z が正面、ゲームのモデルは -Z が正面（rotation.y = facingAngle）
  const holder = new TransformNode('player_glb_holder', scene);
  holder.parent = root;
  holder.rotation.y = Math.PI;

  const st = {
    ready: false, clips: {}, nodes: {}, rest: {}, meshes: [], tools: {}, toolName: null,
    phase: 0, time: 0, swingAge: 10, swingCount: 0, swingHit: true, air: 0, landAge: 10, landStrength: 0,
    wasGround: true, lean: 0, yaw: null, yawRate: 0, headLead: 0, stepIndex: undefined, blinkT: 2.5, blink: 0,
    trackPos: null, trackVel: new Vector3(0, 0, 0),
  };
  const springs = {
    back: new Spring2(80, 7.5, 0.5), side: new Spring2(130, 11, 0.4), bangs: new Spring2(220, 16, 0.18), cloth: new Spring2(55, 5.5, 0.7),
  };

  // 既定は assets/heroGlbData.js（hero.glb のデータURL。.glb を配れない公開先でも読めるように）
  const source = options.url ? Promise.resolve(options.url) : import('../../../assets/heroGlbData.js').then((m) => m.default);
  const load = source.then((url) => (BABYLON.LoadAssetContainerAsync
    ? BABYLON.LoadAssetContainerAsync(url, scene, { pluginExtension: '.glb' })
    : BABYLON.SceneLoader.LoadAssetContainerAsync('', url, scene, null, '.glb')));
  load.then((container) => {
    container.addAllToScene();
    for (const g of container.animationGroups) g.stop();
    const glbRoot = container.rootNodes[0];
    glbRoot.parent = holder;
    // クリップを取り出して AnimationGroup は捨てる（自前で混ぜる）
    // dispose で配列から消えるので、写しを回す
    for (const g of [...container.animationGroups]) {
      st.clips[g.name] = extractClip(g);
      g.dispose();
    }
    for (const tn of container.transformNodes) {
      st.nodes[tn.name] = tn;
      if (!tn.rotationQuaternion) tn.rotationQuaternion = tn.rotation.toQuaternion();
      st.rest[tn.name] = { q: tn.rotationQuaternion.clone(), p: tn.position.clone() };
    }
    // ジャンプ・落下の姿勢は、元の動きの途中を切り出した物で腰が前へ出たまま（落下は約 0.4m）。
    // そのまま混ぜると空中で体だけ前へずれて見えるので、腰の前後左右を休みの姿勢に合わせる（仕様 #746）
    for (const name of ['jump', 'fall']) {
      const hips = st.clips[name]?.tracks.get('hips')?.pos;
      if (!hips) continue;
      // 腰の骨の座標は Z が上なので、水平は X と Y
      const dx = hips[0] - st.rest.hips.p.x;
      const dy = hips[1] - st.rest.hips.p.y;
      for (let i = 0; i < hips.length; i += 3) { hips[i] -= dx; hips[i + 1] -= dy; }
    }
    // 道具の柄と刃の向きを手の骨の座標で覚える（GLB の中では柄 = +Z、刃の向き = -Y、休みの姿勢で）
    const hand = st.nodes['hand.R'];
    if (hand) {
      updateChain(hand);
      const inv = Matrix.Invert(hand.getWorldMatrix());
      const m = glbRoot.getWorldMatrix();
      st.toolAxis = Vector3.TransformNormal(Vector3.TransformNormal(new Vector3(0, 0, 1), m), inv).normalize();
      st.toolEdge = Vector3.TransformNormal(Vector3.TransformNormal(new Vector3(0, -1, 0), m), inv).normalize();
    }
    // にぎった手（指の骨は無い）の穴の中心・親指側・指先側の向きを、手の骨の座標で覚える（休みの姿勢で。体の座標から）
    const fists = {};
    const fistRest = {};
    root.computeWorldMatrix(true);
    for (const side of ['R', 'L']) {
      const node = st.nodes[`hand.${side}`];
      updateChain(node);
      const toHand = root.getWorldMatrix().multiply(Matrix.Invert(node.getWorldMatrix()));
      const wrist = Vector3.TransformCoordinates(node.getAbsolutePosition(), Matrix.Invert(root.getWorldMatrix()));
      const out = side === 'R' ? -1 : 1;
      fistRest[side] = wrist.add(new Vector3(FIST.out * out, FIST.down, FIST.back));
      fists[side] = {
        center: Vector3.TransformCoordinates(fistRest[side], toHand),
        thumb: Vector3.TransformNormal(new Vector3(0, 0, -1), toHand).normalize(),
        fingers: Vector3.TransformNormal(new Vector3(0, -1, 0), toHand).normalize(),
        fingersStep: Vector3.TransformNormal(new Vector3(0, -1, 0), toHand), // 体の座標の1m分
      };
    }
    st.fists = fists;
    const line = new BABYLON.Color3(0.2, 0.12, 0.12);
    const lineSkin = new BABYLON.Color3(0.36, 0.2, 0.2);
    for (const mesh of container.meshes) {
      if (!mesh.getTotalVertices || mesh.getTotalVertices() === 0) continue;
      mesh.isPickable = false;
      mesh.alwaysSelectAsActiveMesh = true; // 骨で動くので境界箱で消えないように
      const hasColor = mesh.isVerticesDataPresent(BABYLON.VertexBuffer.ColorKind);
      // 頂点色の A は「影のなりやすさ」で透明度ではない（true のままだと半透明扱いで深度が書かれない）
      mesh.hasVertexAlpha = false;
      const name = mesh.name;
      if (name.startsWith('HERO_eyes')) {
        // 2.45.0〜: 目は形（白目・虹彩・まつげ・まぶた）と頂点色で持つ。輪郭線は付けない
        if (hasColor) {
          const plain = mesh.material;
          mesh.material = toonMaterial(scene, 'hero_toon_eyes', 1, null, true);
          plain?.dispose(false, false);
          mesh.metadata = { noShadow: true };
          st.eyes = mesh;
          continue;
        }
        const m = mesh.material;
        m.unlit = true;
        m.transparencyMode = BABYLON.PBRMaterial.PBRMATERIAL_ALPHATEST;
        m.alphaCutOff = 0.5;
        m.zOffset = -2;
        mesh.metadata = { noShadow: true };
        st.eyes = mesh;
        continue;
      }
      let kind = 0;
      let tex = null;
      if (name.startsWith('HERO_hair')) kind = 2;
      else if (name.startsWith('HERO_metal') || name.includes('wrench')) kind = 3;
      else if (name.startsWith('HERO_face')) { kind = 1; tex = mesh.material?.albedoTexture ?? null; }
      // 体（胴・腕・脚・ブーツを一体にした曲面）は色をテクスチャで持つ（影のなりやすさは標準の 0.5）
      let texBias = false;
      if (name.startsWith('HERO_body')) { tex = mesh.material?.albedoTexture ?? null; texBias = true; }
      const old = mesh.material;
      mesh.material = toonMaterial(scene, `hero_toon_${name}`, kind, tex, hasColor && !tex, texBias);
      old?.dispose(false, false);
      const hull = mesh.clone(`${name}_outline`, mesh.parent, true, false);
      hull.material = lineMaterial(scene, `hero_line_${name}`, kind === 1 ? 1.1 : 1.3, kind === 1 ? lineSkin : line, hasColor && !tex);
      hull.isPickable = false;
      hull.alwaysSelectAsActiveMesh = true;
      hull.metadata = { noShadow: true };
      if (name.startsWith('TOOL_')) {
        // ピッケル・斧は柄尻の側を伸ばし、左手も柄をにぎれるようにする（休みの姿勢では柄が GLB の Z 方向）
        const key = name.includes('wrench') ? 'wrench' : name.includes('pickaxe') ? 'pickaxe' : 'axe';
        st.tools[key] = [mesh, hull];
        if (key !== 'wrench') {
          const p = mesh.getVerticesData(BABYLON.VertexBuffer.PositionKind);
          let end = Infinity;
          for (let i = 2; i < p.length; i += 3) end = Math.min(end, p[i]);
          for (let i = 2; i < p.length; i += 3) if (p[i] < end + 0.01) p[i] -= HANDLE_EXTRA;
          for (const m of [mesh, hull]) m.setVerticesData(BABYLON.VertexBuffer.PositionKind, p, false);
        }
        mesh.setEnabled(false); hull.setEnabled(false);
      }
      if (name.startsWith('HERO_body')) st.wideGrip = addWideGrip(scene, [mesh, hull], root, fistRest);
      st.meshes.push(mesh);
    }
    // 手の穴の半径を extra（m）だけ広げ、広げた後の中心のずれを返す
    const openHand = (side, extra) => {
      const e = clamp(extra, 0, WIDE_GRIP * 1.2);
      if (st.wideGrip) st.wideGrip[side].influence = e / WIDE_GRIP;
      return e;
    };
    st.legLen = { a: st.nodes['shin.L'].position.length(), b: st.nodes['foot.L'].position.length() };
    st.sole = {};
    for (const side of ['L', 'R']) for (const b of ['foot', 'toe']) {
      const node = st.nodes[`${b}.${side}`]; updateChain(node);
      const toBone = root.getWorldMatrix().multiply(Matrix.Invert(node.getWorldMatrix()));
      st.sole[`${b}.${side}`] = SOLE[b].map(([x, y, z]) => Vector3.TransformCoordinates(new Vector3(side === 'L' ? x : -x, y, z), toBone));
    }
    st.weapons = createWeaponRig(scene, { root, nodes: st.nodes, fists, openHand, updateChain, turnToward, addRot: (bone, axis, ang) => addRotRoot(bone, axis, ang), cue: (name) => api.onCue?.(name) });
    if (st.alwaysHeld) st.weapons.setAlwaysHeld(true);
    if (st.pendingWeapon) { api.setWeapon(...st.pendingWeapon); st.pendingWeapon = null; }
    st.ready = true;
    if (st.toolName) api.setTool(st.toolName);
    options.onReady?.(st.meshes.filter((m) => !m.metadata?.noShadow));
  }).catch((err) => {
    console.error('hero.glb の読み込みに失敗', err);
  });

  /* ---------------- 毎フレームの姿勢 ---------------- */
  const acc = new Map(); // node name -> {q:[4], p:[3], w, pw}
  const tmp4 = [0, 0, 0, 0];
  const tmp3 = [0, 0, 0];
  const addClip = (name, t, w, loop, filter) => {
    if (w <= 1e-4) return;
    const clip = st.clips[name];
    if (!clip) return;
    for (const [bone, tr] of clip.tracks) {
      if (filter && !filter(bone)) continue;
      let a = acc.get(bone);
      if (!a) { a = { q: [0, 0, 0, 0], p: [0, 0, 0], w: 0, pw: 0 }; acc.set(bone, a); }
      if (tr.rot) {
        sampleTrack(tr.rot, 4, clip.frames, t, loop, tmp4);
        const s = a.w > 0 && (a.q[0] * tmp4[0] + a.q[1] * tmp4[1] + a.q[2] * tmp4[2] + a.q[3] * tmp4[3]) < 0 ? -w : w;
        for (let c = 0; c < 4; c += 1) a.q[c] += tmp4[c] * s;
        a.w += w;
      }
      if (tr.pos) {
        sampleTrack(tr.pos, 3, clip.frames, t, loop, tmp3);
        for (let c = 0; c < 3; c += 1) a.p[c] += tmp3[c] * w;
        a.pw += w;
      }
    }
  };
  /** 上半身を別のクリップで上書き（重み w で既存の結果から寄せる） */
  const overlay = (name, t, w, filter) => {
    if (w <= 1e-4) return;
    const saved = new Map();
    for (const [bone, a] of acc) if (filter(bone)) saved.set(bone, { q: a.q.slice(), p: a.p.slice(), w: a.w, pw: a.pw });
    for (const bone of saved.keys()) acc.delete(bone);
    addClip(name, t, 1, false, filter);
    for (const [bone, s] of saved) {
      const a = acc.get(bone);
      if (!a || a.w === 0 || s.w === 0) { if (!a) acc.set(bone, s); continue; }
      const n0 = Math.hypot(...s.q); const n1 = Math.hypot(...a.q);
      const q0 = s.q.map((v) => v / n0); let q1 = a.q.map((v) => v / n1);
      if (q0[0] * q1[0] + q0[1] * q1[1] + q0[2] * q1[2] + q0[3] * q1[3] < 0) q1 = q1.map((v) => -v);
      a.q = q0.map((v, i) => v + (q1[i] - v) * w); a.w = 1;
      if (s.pw > 0 && a.pw > 0) { const p0 = s.p.map((v) => v / s.pw); const p1 = a.p.map((v) => v / a.pw); a.p = p0.map((v, i) => v + (p1[i] - v) * w); a.pw = 1; }
    }
  };

  const qTmp = new Quaternion();
  /** 世界の軸 axis 回りに ang だけ骨を回す（親の座標へ直して掛ける） */
  const rotWorld = (node, axis, ang) => {
    const parent = node.parent;
    const axisLocal = Vector3.TransformNormal(axis, Matrix.Invert(parent.getWorldMatrix())).normalize();
    Quaternion.RotationAxisToRef(axisLocal, ang, qTmp);
    qTmp.multiplyToRef(node.rotationQuaternion, node.rotationQuaternion);
    node.computeWorldMatrix(true);
  };
  /** 骨の中の向き local（世界での向き）を target へ回す。鏡像の座標でも回る向きを確かめて合わせる */
  const turnToward = (node, local, target, w = 1) => {
    const get = () => Vector3.TransformNormal(local, node.getWorldMatrix()).normalize();
    const cur = get();
    const axis = Vector3.Cross(cur, target);
    const sn = axis.length(); const cs = Vector3.Dot(cur, target);
    if (sn < 1e-5) return;
    const ang = Math.atan2(sn, cs) * w;
    axis.scaleInPlace(1 / sn);
    rotWorld(node, axis, ang);
    const after = Vector3.Dot(get(), target);
    if (after < Math.cos(Math.atan2(sn, cs) * (1 - w)) - 1e-3) rotWorld(node, axis, -2 * ang);
  };
  /** 体の座標（root）の軸 axis 回りに骨を回す */
  const addRotRoot = (bone, axis, ang) => {
    const node = st.nodes[bone];
    if (!node || Math.abs(ang) < 1e-5) return;
    const parent = node.parent;
    parent.computeWorldMatrix(true);
    const axisWorld = Vector3.TransformNormal(axis, root.getWorldMatrix()).normalize();
    const axisLocal = Vector3.TransformNormal(axisWorld, Matrix.Invert(parent.getWorldMatrix())).normalize();
    Quaternion.RotationAxisToRef(axisLocal, ang, qTmp);
    qTmp.multiplyToRef(node.rotationQuaternion, node.rotationQuaternion);
    node.computeWorldMatrix(true);
  };
  /** 体の座標（root）の軸で回す。親を上から計算し直してから（大きく回すので古い行列を使わない） */
  const addRotFresh = (bone, axis, ang) => {
    const node = st.nodes[bone];
    if (!node || Math.abs(ang) < 1e-5) return;
    updateChain(node.parent);
    const axisWorld = Vector3.TransformNormal(axis, root.getWorldMatrix()).normalize();
    const axisLocal = Vector3.TransformNormal(axisWorld, Matrix.Invert(node.parent.getWorldMatrix())).normalize();
    Quaternion.RotationAxisToRef(axisLocal, ang, qTmp);
    qTmp.multiplyToRef(node.rotationQuaternion, node.rotationQuaternion);
    node.computeWorldMatrix(true);
  };
  /** キーの列 [[位置, 値], ...]（位置 0〜1、ループ）をなめらかにつなぐ */
  const keyed = (keys, p) => {
    for (let i = 0; i < keys.length; i += 1) {
      const [p0, v0] = keys[i]; const [p1raw, v1] = keys[(i + 1) % keys.length];
      const p1 = i + 1 < keys.length ? p1raw : p1raw + 1;
      const q = p < keys[0][0] ? p + 1 : p;
      if (q >= p0 && q <= p1) return v0 + (v1 - v0) * smooth((q - p0) / Math.max(1e-6, p1 - p0));
    }
    return keys[0][1];
  };
  /**
   * 泳ぐ姿勢（手続き）: 止まっていれば立ち泳ぎ、進めば平泳ぎ、ダッシュ中はクロール。
   * 手足を立った体の座標で回してから、腰を前へ倒して水平にする（root の座標: -Z が正面、+X がキャラの左）
   */
  // Babylon は左手系で、軸回りの正の回転の向きが右手系と逆。下の角度は「前へ倒す・前へ上げる・外へ開く＝正」で書き、X 軸・Z 軸は逆向きの軸で回す
  const X = new Vector3(-1, 0, 0); const Y = new Vector3(0, 1, 0); const Z = new Vector3(0, 0, -1);
  const applySwim = (dt, w, move) => {
    const crawl = st.crawl * move; const breast = move * (1 - st.crawl); const tread = 1 - move;
    const rate = 0.45 + 0.35 * tread + 0.25 * breast + 0.45 * crawl; // 1秒あたりの周期
    st.swimPhase = ((st.swimPhase ?? 0) + dt * rate) % 1;
    const p = st.swimPhase;
    const arm = (side, flex, abduct, elbow) => {
      const s = side === 'L' ? 1 : -1;
      addRotFresh(`upper_arm.${side}`, Z, abduct * s * w);
      addRotFresh(`upper_arm.${side}`, X, flex * w);
      addRotFresh(`forearm.${side}`, X, elbow * w);
    };
    const leg = (side, flex, abduct, knee) => {
      const s = side === 'L' ? 1 : -1;
      addRotFresh(`thigh.${side}`, Z, abduct * s * w);
      addRotFresh(`thigh.${side}`, X, flex * w);
      addRotFresh(`shin.${side}`, X, -knee * w);
    };
    // 平泳ぎ: 前へ伸ばす→外へかく→胸へ寄せる→前へ突き出す。脚はかき終わりに引いて蹴る
    const bFlex = keyed([[0, 2.9], [0.35, 2.1], [0.55, 1.4], [0.75, 2.4]], p);
    const bAbd = keyed([[0, 0.1], [0.35, 1.0], [0.55, 0.35], [0.75, 0.05]], p);
    const bElb = keyed([[0, 0.05], [0.35, 0.4], [0.55, 1.7], [0.75, 0.5]], p);
    const lFlex = keyed([[0, 0], [0.45, 0], [0.7, 0.75], [0.85, 0.1]], p);
    const lAbd = keyed([[0, 0.05], [0.45, 0.05], [0.7, 0.35], [0.85, 0.45]], p);
    const lKnee = keyed([[0, 0.05], [0.45, 0.1], [0.7, 1.7], [0.85, 0.2]], p);
    // クロール: 片腕ずつ、頭の先から体の下をかいて腰まで（引き）、肘を上げて横から前へ戻す。脚はばた足
    const crawlArm = (q) => {
      if (q < 0.55) return [Math.PI * (1 - q / 0.55) + 0.1, 0.1, 0.35 * Math.sin(Math.PI * q / 0.55)];
      const u = (q - 0.55) / 0.45;
      return [Math.PI * u + 0.1, 0.1 + 1.1 * Math.sin(Math.PI * u), 1.6 * Math.sin(Math.PI * u)];
    };
    const cL = crawlArm(p); const cR = crawlArm((p + 0.5) % 1);
    const kick = (off) => Math.sin(2 * Math.PI * (p * 3 + off));
    // 立ち泳ぎ: 腕を横で前後にかき、脚は自転車をこぐように
    const sc = Math.sin(2 * Math.PI * p);
    for (const side of ['L', 'R']) {
      const c = side === 'L' ? cL : cR;
      const tAbd = 0.75 + 0.2 * sc; const tFlex = 0.5 + 0.35 * (side === 'L' ? sc : -sc);
      arm(side, tread * tFlex + breast * bFlex + crawl * c[0], tread * tAbd + breast * bAbd + crawl * c[1], tread * 0.9 + breast * bElb + crawl * c[2]);
      const k = kick(side === 'L' ? 0 : 0.5);
      const cyc = Math.sin(2 * Math.PI * p + (side === 'L' ? 0 : Math.PI));
      leg(side, tread * (0.45 + 0.35 * cyc) + breast * lFlex + crawl * 0.28 * k, tread * 0.1 + breast * lAbd + crawl * 0.05, tread * (0.7 - 0.5 * cyc) + breast * lKnee + crawl * (0.25 + 0.2 * k));
    }
    // 体のひねり（クロール）と、頭を上げて前を見る
    addRotFresh('spine', Y, crawl * 0.35 * Math.sin(2 * Math.PI * p) * w);
    const pitch = (0.22 * tread + 1.25 * breast + 1.42 * crawl) * w;
    addRotFresh('neck', X, pitch * (0.45 * (1 - crawl) + 0.2 * crawl));
    addRotFresh('head', X, pitch * (0.25 * (1 - crawl) + 0.1 * crawl));
    // 平泳ぎは体が少し上下する
    addRotFresh('hips', X, -pitch - breast * w * 0.12 * Math.sin(2 * Math.PI * (p - 0.2)));
    st.swimPitch = pitch;
  };
  /** 足首の低い方を地面の高さへそろえる（骨の座標は Z が上） */
  const plant = (ankle = 0.1) => {
    const feet = ['L', 'R'].map((side) => { updateChain(st.nodes[`foot.${side}`]); return st.nodes[`foot.${side}`].getAbsolutePosition().y; });
    st.nodes.hips.position.z -= Math.min(...feet) - root.getAbsolutePosition().y - ankle;
  };
  /** 立ち: ひざの曲がりを休みの姿勢へ寄せて、まっすぐ立つ */
  const straighten = (w) => {
    if (w < 0.01) return;
    for (const side of ['L', 'R']) for (const b of ['thigh', 'shin', 'foot']) {
      const node = st.nodes[`${b}.${side}`];
      Quaternion.SlerpToRef(node.rotationQuaternion, st.rest[`${b}.${side}`].q, 0.8 * w, node.rotationQuaternion);
    }
    // すねの傾きの分を足首で戻し、靴底を地面に平らに着ける
    for (const side of ['L', 'R']) { addRotFresh(`thigh.${side}`, X, STAND.thigh * w); addRotFresh(`thigh.${side}`, Z, (side === 'L' ? 1 : -1) * STAND.spread * w); addRotFresh(`foot.${side}`, Z, (side === 'L' ? -1 : 1) * STAND.spread * w); addRotFresh(`foot.${side}`, X, STAND.foot * w); }
    plant(0.092);
  };
  /** 立ち姿（設定画の計測値）: 肩を休みの高さへ下ろし、胸を起こして頭を体の上に載せる。w=立っている度合い、sw=肩を下ろす度合い、aw=何も持たない腕を休みの角度へ */
  const standTall = (w, sw, aw) => {
    const toRest = (b, k) => { if (k > 0.01) Quaternion.SlerpToRef(st.nodes[b].rotationQuaternion, st.rest[b].q, k, st.nodes[b].rotationQuaternion); };
    for (const side of ['L', 'R']) { toRest(`shoulder.${side}`, sw); toRest(`upper_arm.${side}`, aw); toRest(`forearm.${side}`, aw); }
    if (w < 0.01) return;
    addRotFresh('upper_chest', X, STAND.chest * w); addRotFresh('neck', X, STAND.neck * w); addRotFresh('head', X, -(STAND.chest + STAND.neck) * w);
    for (const side of ['L', 'R']) addRotFresh(`upper_arm.${side}`, X, -STAND.chest * w);
  };
  /** 靴底の一番低い所を床まで持ち上げる（床に埋まっているときだけ） */
  const clampFloor = (w) => {
    if (w < 0.01) return;
    let low = 0;
    for (const side of ['L', 'R']) for (const b of ['foot', 'toe']) {
      const node = st.nodes[`${b}.${side}`]; updateChain(node);
      for (const q of st.sole[`${b}.${side}`]) low = Math.min(low, Vector3.TransformCoordinates(q, node.getWorldMatrix()).y - root.getAbsolutePosition().y);
    }
    st.nodes.hips.position.z -= low * w;
  };
  /**
   * 体ごとの動き（hero.glb の sword_1〜3・plant・harvest）を、ここまでの姿勢に重ねる。legs = 脚と腰に効かせる度合い。
   * 始まりは、前のフレームの姿勢から MOTION_IN 秒でつなぐ
   */
  const applyMotion = ({ clip: name, t, w, age }, legs) => {
    const clip = st.clips[name];
    if (!clip || w < 1e-3) return;
    const enter = smooth(clamp(age / MOTION_IN, 0, 1));
    const q = new Quaternion(); const p = new Vector3();
    for (const [bone, tr] of clip.tracks) {
      const node = st.nodes[bone]; const from = st.motionFrom?.get(bone);
      const k = w * (UPPER.has(bone) ? 1 : legs);
      if (tr.rot) {
        sampleTrack(tr.rot, 4, clip.frames, t, false, tmp4); q.set(...tmp4);
        if (from && enter < 1) Quaternion.SlerpToRef(from.q, q, enter, q);
        Quaternion.SlerpToRef(node.rotationQuaternion, q, k, node.rotationQuaternion);
      }
      if (tr.pos) {
        sampleTrack(tr.pos, 3, clip.frames, t, false, tmp3); p.set(...tmp3);
        if (from && enter < 1) Vector3.LerpToRef(from.p, p, enter, p);
        Vector3.LerpToRef(node.position, p, k, node.position);
      }
    }
    clampFloor(legs);
    // 膝をつく動きで、ひざが床に入らないように
    const knee = Math.min(...['L', 'R'].map((side) => { const n = st.nodes[`shin.${side}`]; updateChain(n); return n.getAbsolutePosition().y; })) - root.getAbsolutePosition().y - KNEE_RADIUS;
    if (knee < 0) st.nodes.hips.position.z -= knee * legs;
  };
  /** 動きの始まり: 今の姿勢を覚える */
  const markMotion = () => { st.motionFrom = new Map(Object.entries(st.nodes).filter(([, n]) => n.rotationQuaternion).map(([b, n]) => [b, { q: n.rotationQuaternion.clone(), p: n.position.clone() }])); };
  /** 種まき・収穫（act）の、このフレームの動き。歩き出す・跳ぶ・武器を使うと途中でも終わる */
  const stepAct = (dt, busy) => {
    const { act } = st;
    if (!act) return null;
    act.age += dt;
    act.w = busy || act.age > ACT.seconds - ACT.out ? act.w - dt / ACT.out : 1;
    if (busy) act.age = Math.max(act.age, ACT.seconds); // 一度やめたら戻らない
    if (act.w <= 0) { st.act = null; return null; }
    if (!busy && act.age <= ACT.seconds) act.t = (act.age / ACT.seconds) * st.clips[act.clip].duration;
    return { clip: act.clip, t: act.t ?? 0, w: smooth(act.w), age: act.age };
  };
  /** 振れた手が腰の袋・ズボン・胴に入らないよう、体のまわりの楕円の外まで横へよける（w=よける度合い） */
  const keepHandsOut = (side, w) => {
    if (w < 0.01) return;
    const s = side === 'L' ? 1 : -1;
    const rm = root.getWorldMatrix(); const toRoot = Matrix.Invert(rm); const local = (b) => Vector3.TransformCoordinates(st.nodes[b].getAbsolutePosition(), toRoot);
    updateChain(st.nodes[`hand.${side}`]);
    const hand = st.nodes[`hand.${side}`];
    const fist = Vector3.TransformCoordinates(st.fists[side].center, hand.getWorldMatrix());
    const p = Vector3.TransformCoordinates(fist, toRoot);
    const hips = local('hips'); const top = local('upper_chest');
    const up = p.y - hips.y;
    const c = Vector3.Lerp(hips, top, clamp(up / Math.max(0.05, top.y - hips.y), 0, 1));
    const waist = smooth(clamp((up - 0.1) / 0.14, 0, 1));
    const rx = BODY_CLEAR.hip[0] + (BODY_CLEAR.chest[0] - BODY_CLEAR.hip[0]) * waist;
    const rz = BODY_CLEAR.hip[1] + (BODY_CLEAR.chest[1] - BODY_CLEAR.hip[1]) * waist;
    const k = (p.z - c.z) / rz;
    if (Math.abs(k) >= 1) return;
    const push = c.x * s + rx * Math.sqrt(1 - k * k) - p.x * s;
    if (push <= 0) return;
    const dir = (v) => Vector3.TransformNormal(v, rm).normalize();
    const sh = st.nodes[`upper_arm.${side}`].getAbsolutePosition(); const wrist = hand.getAbsolutePosition();
    const elbow = st.nodes[`forearm.${side}`].getAbsolutePosition().subtract(Vector3.Center(sh, wrist)).normalize();
    st.weapons.solveArm(side, wrist.add(dir(new Vector3(s, 0, 0)).scale(push)), elbow.add(dir(new Vector3(s * 0.6, 0, 0.3))), w);
  };
  /** しゃがみ（#739）: 腰を落としてひざを外へ開き、高さ1マスの隙間に収まるよう背を丸めて前を見る。歩くときは低いまま足を運び、手はひざの上へ置く */
  const applyCrouch = (w, move, free) => {
    const { hip, ahead, knee, step, lift } = CROUCH;
    const phase = 2 * Math.PI * (st.crouchPhase ?? 0);
    for (const side of ['L', 'R']) {
      const s = side === 'L' ? 1 : -1;
      for (const b of ['thigh', 'shin', 'foot', 'toe']) Quaternion.SlerpToRef(st.nodes[`${b}.${side}`].rotationQuaternion, st.rest[`${b}.${side}`].q, w, st.nodes[`${b}.${side}`].rotationQuaternion);
      // 足首の位置（腰の関節から）を決めて、太ももとすねの角度を余弦定理で出す。足は地面と平行
      const q = phase + (s > 0 ? 0 : Math.PI);
      const z = ahead + move * step * Math.cos(q) + (1 - move) * (s > 0 ? -0.05 : 0.06); // 前が正
      const y = hip - 0.09 - move * lift * Math.max(0, -Math.sin(q));
      const { a, b } = st.legLen; const d = clamp(Math.hypot(y, z), Math.abs(a - b) + 0.02, (a + b) * 0.99);
      const thigh = Math.atan2(z, y) + Math.acos(clamp((a * a + d * d - b * b) / (2 * a * d), -1, 1));
      const bend = Math.PI - Math.acos(clamp((a * a + b * b - d * d) / (2 * a * b), -1, 1));
      addRotFresh(`thigh.${side}`, X, thigh * w); addRotFresh(`shin.${side}`, X, -bend * w); addRotFresh(`foot.${side}`, X, (bend - thigh) * w);
      addRotFresh(`thigh.${side}`, Y, s * knee * w);
    }
    plant(0.1);
    addRotFresh('spine', X, -(CROUCH.spine + 0.18 * (1 - move)) * w);
    addRotFresh('neck', X, CROUCH.look * w);
    addRotFresh('head', X, CROUCH.look * w);
    // 何も持たない手は、ひざの上に置く
    if (free * w < 0.01) return;
    const rm = root.getWorldMatrix(); const dir = (v) => Vector3.TransformNormal(v, rm).normalize();
    for (const side of ['L', 'R']) {
      const s = side === 'L' ? 1 : -1;
      updateChain(st.nodes[`shin.${side}`]);
      const at = st.nodes[`shin.${side}`].getAbsolutePosition().add(dir(new Vector3(s * 0.25, 1, 0.15)).scale(0.15));
      st.weapons?.solveArm(side, at, dir(new Vector3(s, -0.35, 0.6)), free * w);
    }
  };
  /** スライディング: 前の脚は伸ばし、後ろの脚は体の下へ折る。体は前へ */
  const applySlide = () => {
    for (const b of ['thigh', 'shin', 'foot']) for (const s of ['L', 'R']) st.nodes[`${b}.${s}`].rotationQuaternion.copyFrom(st.rest[`${b}.${s}`].q);
    const legs = { L: [1.42, -0.1, 0.1], R: [1.75, -2.5, 0.2] };
    for (const side of ['L', 'R']) ['thigh', 'shin', 'foot'].forEach((b, i) => addRotFresh(`${b}.${side}`, X, legs[side][i]));
    plant(0.1);
    clampFloor(1);
    addRotFresh('spine', X, -0.45);
  };
  const handPrev = new Vector3(); const handVel = new Vector3(0, -1, 0);
  /** 手首を回して道具を向ける: 振りの間は柄 = 肩の中点→手（腕の延長）、刃 = 手の動く向き。持ち歩きは柄を斜め下へ */
  /** 振りかぶりで柄と両手が頭に埋まらないよう、右手を頭から離す。dir は柄の向き */
  const keepOffHead = (hand, dir, w) => {
    updateChain(st.nodes.head);
    const head = st.nodes.head.getAbsolutePosition().add(new Vector3(0, HEAD_CLEAR.up, 0));
    updateChain(hand);
    const from = Vector3.TransformCoordinates(st.fists.R.center, hand.getWorldMatrix()).subtract(head);
    const along = clamp(-Vector3.Dot(from, dir), -LEFT_ON_HANDLE - 0.08, 0.3); // 柄の上で頭に一番近い所（左手の側から先の方まで）
    const near = from.add(dir.scale(along));
    const short = HEAD_CLEAR.radius - near.length();
    if (short <= 0) return;
    // 頭の右前へ逃がす（真後ろや左へは押さない）
    const side = Vector3.TransformNormal(new Vector3(-0.8, 0.25, -0.6), root.getWorldMatrix()).normalize();
    const away = near.normalizeToNew().scale(0.4).add(side).normalize();
    // 押した先が半径の外に出る長さ
    const b = Vector3.Dot(near, away);
    const push = -b + Math.sqrt(Math.max(0, b * b + HEAD_CLEAR.radius ** 2 - near.lengthSquared()));
    const pole = Vector3.TransformNormal(new Vector3(-1, -0.6, 0.1), root.getWorldMatrix()).normalize();
    st.weapons.solveArm('R', hand.getAbsolutePosition().add(away.scale(push * w)), pole, 1);
  };
  const alignTool = (dt) => {
    const hand = st.nodes['hand.R'];
    const ua = st.nodes['upper_arm.R']; const ul = st.nodes['upper_arm.L'];
    if (!hand || !ua || !ul) return;
    updateChain(hand); ul.computeWorldMatrix(true);
    const hp = hand.getAbsolutePosition().clone();
    const sh = ua.getAbsolutePosition().add(ul.getAbsolutePosition()).scale(0.5);
    const arm = hp.subtract(sh).normalize();
    if (dt > 0) {
      const v = hp.subtract(handPrev).scale(1 / dt);
      if (v.length() > 0.6) handVel.addInPlace(v.normalize().subtract(handVel).scale(1 - Math.exp(-14 * dt))).normalize();
    }
    handPrev.copyFrom(hp);
    const rm = root.getWorldMatrix();
    // 持ち歩き: キャラの右・下・前（root の座標: -Z が前、+X がキャラの左）
    // 止まっているときは柄を前下へ、走るときは刃先を後ろへ流して足に掛からないようにする
    const mv = clamp((st.speed ?? 0) / 3, 0, 1);
    const carry = Vector3.TransformNormal(new Vector3(-0.22 - mv * 0.2, -0.82, -0.5 + mv * 0.62), rm).normalize();
    const carryEdge = Vector3.TransformNormal(new Vector3(0, 0, -1), rm).normalize();
    const w = clamp(st.swingW ?? 0, 0, 1);
    // 手首の返し: 振り上げでは頭が後ろへ倒れ、打ち下ろしでは柄が前へ出て刃先が体の前の地面へ届く
    const fwdW = Vector3.TransformNormal(new Vector3(0, 0, -1), rm).normalize();
    let swingDir = arm.add(fwdW.scale(-arm.y * 0.75)).normalize();
    if (st.toolName === 'axe') {
      // 斧: 打ち込む瞬間は柄をほぼ水平に幹へ向ける（刃が腰の高さで幹に斜めに入る）。振りかぶりでは頭が右肩の後ろ
      const hit = clamp(1 - Math.abs(st.swingAge - SWING.hit.axe) / 0.14, 0, 1);
      const level = fwdW.add(new Vector3(0, -0.35, 0)).normalize();
      swingDir = arm.add(fwdW.scale(-Math.max(arm.y, 0) * 0.9)).normalize().scale(1 - hit).add(level.scale(hit)).normalize();
    }
    const target = carry.scale(1 - w).add(swingDir.scale(w)).normalize();
    if (w > 0.01) keepOffHead(hand, target, w);
    st.weapons.orientHand('R', target, new Vector3(0, 1, 0));
    // 刃の向き: 柄に直交する成分どうしで合わせる（柄の軸回り）
    const axisW = Vector3.TransformNormal(st.toolAxis, hand.getWorldMatrix()).normalize();
    let want = carryEdge.scale(1 - w).add(handVel.scale(w));
    want = want.subtract(axisW.scale(Vector3.Dot(want, axisW)));
    if (want.length() < 1e-3) return;
    want.normalize();
    const edgeLocalNow = () => {
      const e = Vector3.TransformNormal(st.toolEdge, hand.getWorldMatrix());
      return e.subtract(axisW.scale(Vector3.Dot(e, axisW))).normalize();
    };
    const e = edgeLocalNow();
    const limit = TOOL_ROLL[st.toolName] ?? 0.35;
    const full = Math.atan2(Vector3.Dot(Vector3.Cross(e, want), axisW), Vector3.Dot(e, want));
    const roll = clamp(full, -limit, limit);
    const goal = e.scale(Math.cos(roll)).add(Vector3.Cross(axisW, e).scale(Math.sin(roll)));
    rotWorld(hand, axisW, roll);
    if (Vector3.Dot(edgeLocalNow(), goal) < 0.999) rotWorld(hand, axisW, -2 * roll);
  };
  /** 振る間は左手でも柄をにぎる（右手より柄尻の側） */
  const holdToolWithLeft = () => {
    // ピッケルの振り上げ始めは柄が体の右横にあるので、左手は柄が上がってから添える（腹を通り抜けないように）
    const w = clamp(st.swingW ?? 0, 0, 1) * (st.swingFromTop || st.toolName === 'axe' ? 1 : smooth(clamp((st.swingAge - 0.06) / 0.14, 0, 1)));
    if (w < 0.01) return;
    const hand = st.nodes['hand.R'];
    updateChain(hand);
    const axis = Vector3.TransformNormal(st.toolAxis, hand.getWorldMatrix()).normalize();
    const at = Vector3.TransformCoordinates(st.fists.R.center, hand.getWorldMatrix()).subtract(axis.scale(LEFT_ON_HANDLE));
    const pole = Vector3.TransformNormal(new Vector3(0.8, -1, 0.1), root.getWorldMatrix()).normalize();
    st.weapons.reachGrip('L', at, axis, new Vector3(0, 1, 0), pole, w);
  };
  /** 手の道具の表示をそろえる。スパナは、つるはし・斧・武器を手に持っていないときだけ右手に見せる */
  const showTools = () => {
    const wrench = !st.toolName && !st.weapons?.inHand && !st.act;
    for (const [key, pair] of Object.entries(st.tools)) {
      const on = !st.toolHidden && (key === 'wrench' ? wrench : key === st.toolName && !st.weapons?.id);
      for (const m of pair) if (m.isEnabled(false) !== on) m.setEnabled(on);
    }
  };
  /** 手を普通のにぎりに戻す（太い物を持つ武器は、このあと heroWeapons が開く） */
  const openHands = () => { if (st.wideGrip) for (const side of ['R', 'L']) st.wideGrip[side].influence = 0; };
  const api = {
    root,
    get toolName() { return st.toolName; },
    /** 頭の骨の高さ（ワールド。読み込むまでは null） */
    get headY() { return st.nodes.head?.getAbsolutePosition().y ?? null; },
    /** 顔の向き（ラジアン。yaw = 右が正、pitch = 上が正）。インベントリーのプレビューでカーソルを目で追うのに使う */
    setLook(yaw, pitch) { st.look = { yaw: clamp(yaw, -0.9, 0.9), pitch: clamp(pitch, -0.5, 0.5) }; },
    /** 武器を持つ（id = アイテムID、mesh = そのモデル。null で手放す）。道具（つるはし・斧）とは同時に持たない */
    setWeapon(id, mesh = null) {
      if (!st.weapons) { st.pendingWeapon = [id, mesh]; return; }
      st.weapons.set(id, mesh);
      if (st.weapons.id) api.setTool(null);
    },
    /** 武器・道具を手に持っているか（背負っている間は false） */
    get weaponInHand() { return Boolean(st.weapons?.inHand); },
    get weaponId() { return st.weapons?.id ?? st.pendingWeapon?.[0] ?? null; },
    /** 武器を振る。当たる瞬間までの秒数を返す */
    slash() {
      if (st.ready) markMotion();
      st.act = null;
      return st.weapons?.slash() ?? 0;
    },
    /** 素手の動きを1回する（plant = 種まき、harvest = 収穫。仕様 #862） */
    act(name) {
      if (!st.ready || !st.clips[name]) return;
      markMotion();
      st.weapons?.stow();
      st.act = { clip: name, age: 0, w: 1 };
    },
    get acting() { return st.act?.clip ?? null; },
    currentSlash() { return st.weapons?.currentSlash?.() ?? null; },
    /** 銃で殴る・銃剣で突く動き（gunMelee.js） */
    setThrust(motion) { st.weapons?.setThrust(motion); },
    /** 銃を構える（押している間 true） */
    setAiming(on, charge) { st.weapons?.setAiming(on, charge); },
    /** 使っていなくても、ずっと手に持つ（持ち物画面の主人公） */
    setAlwaysHeld(on) { st.alwaysHeld = on; st.weapons?.setAlwaysHeld(on); },
    /** 立ち方を上書きする（毎フレーム、武器を手に合わせる前に呼ぶ）。持ち物画面の主人公で使う */
    setPose(pose) { st.pose = pose; },
    /** 釣り竿を使っているか */
    setUsing(on) { st.weapons?.setUsing(on); },
    /** チェーンソーを構える（押している間）・回す */
    setSawing(held, running) { st.weapons?.setSawing(held, running); },
    get aimWeight() { return st.weapons ? st.weapons.aimWeight : 1; },
    /** 撃った（反動） */
    fire() { st.weapons?.fire(); },
    /** 単発銃のコッキング・ライフルのリロードの動き。音の瞬間は api.onCue(name) で知らせる */
    cock() { st.weapons?.cock(); },
    reload(seconds, clips) { st.weapons?.reload(seconds, clips); },
    onCue: null,
    /** 銃口の世界座標 */
    muzzle() { return st.weapons?.muzzle() ?? null; },
    setTool(name) {
      st.toolName = name === 'pickaxe' || name === 'axe' ? name : null;
      // 背中のピッケル・斧は手まで動かしてから、手の道具に替える
      if (!st.toolName) st.weapons?.stayOnBack();
      else if (st.weapons?.id === st.toolName) st.weapons.leaveBack();
      else if (st.weapons?.id) st.weapons.set(null, null);
      showTools();
      st.swingAge = 10;
    },
    swing(hit = true) {
      // 振り上げた姿勢が残っていれば、そこから打ち下ろす（続けて振るときに遅れない）
      const tool = st.toolName === 'axe' ? 'axe' : 'pickaxe';
      const clipEnd = st.clips[`swing_${tool}`]?.duration ?? 0.667;
      const lift = SWING.lift[tool];
      const raised = st.swingAge >= lift && st.swingAge < clipEnd + SWING.hold;
      st.swingAge = raised ? lift : 0;
      st.swingFromTop = raised;
      st.swingHit = hit;
      st.swingCount += 1;
    },
    animate(deltaSeconds, state) {
      const dt = Math.min(0.1, Math.max(0, deltaSeconds));
      st.time += dt;
      // 向き（root.rotation.y）: 実際の向きへ素早く回る
      if (state.facing !== undefined) {
        if (st.yaw === null) st.yaw = state.facing;
        const diff = Math.atan2(Math.sin(state.facing - st.yaw), Math.cos(state.facing - st.yaw));
        const step = diff * (1 - Math.exp(-16 * dt));
        st.yaw += step;
        st.yawRate += ((dt > 0 ? step / dt : 0) - st.yawRate) * (1 - Math.exp(-10 * dt));
        root.rotation.y = st.yaw;
        st.headLead = clamp(diff * 0.6, -0.5, 0.5);
      }
      if (!st.ready) return;
      const speed = state.horizontalSpeed ?? 0;
      st.speed = speed;
      const grounded = state.onGround !== false;
      const vy = state.verticalSpeed ?? 0;
      // 空中・着地
      st.air += ((grounded ? 0 : 1) - st.air) * (1 - Math.exp(-(grounded ? 18 : 10) * dt));
      if (grounded && !st.wasGround) {
        st.landAge = 0;
        st.landStrength = clamp(-vy / 8, 0.25, 1);
        state.onLand?.(st.landStrength);
      }
      st.wasGround = grounded;
      st.landAge += dt;
      // 歩き→走り→全力疾走: ゲームの歩き 4.5m/s・ダッシュ 7.5m/s。足の回転は「速さ ÷ 1周期の距離」で決め、
      // 接地した足が地面に対して止まって見えるようにする（全力疾走だけは回転の上限で少し滑る）
      const move = smooth(clamp(speed / 1.2, 0, 1));
      const run = smooth(clamp((speed - 1.4) / 1.8, 0, 1));
      const sprint = smooth(clamp((speed - 4.7) / 1.8, 0, 1));
      const durW = st.clips.walk.duration; const durR = st.clips.run.duration; const durS = (st.clips.sprint ?? st.clips.run).duration;
      const strideRun = GAIT.run * durR + (GAIT.sprint * durS - GAIT.run * durR) * sprint;
      const stride = GAIT.walk * durW + (strideRun - GAIT.walk * durW) * run;
      const rate = speed > 0.05 ? Math.min(speed / stride, MAX_CYCLE_RATE) : 0;
      if (grounded) st.phase = (st.phase + dt * rate) % 1;
      const stepIndex = Math.floor(st.phase * 2);
      if (stepIndex !== st.stepIndex) {
        if (st.stepIndex !== undefined && grounded && move > 0.35) state.onStep?.(run > 0.5);
        st.stepIndex = stepIndex;
      }
      acc.clear();
      // 泳ぎ（2026-12-05 ユーザー）: 地上の歩きの代わりに待機の姿勢を土台にして、下で手足を動かす
      st.swim = (st.swim ?? 0) + ((state.swimming ? 1 : 0) - (st.swim ?? 0)) * (1 - Math.exp(-6 * dt));
      st.crawl = (st.crawl ?? 0) + ((state.swimming && state.crawl && speed > 0.5 ? 1 : 0) - (st.crawl ?? 0)) * (1 - Math.exp(-5 * dt));
      const swimW = st.swim < 0.01 ? 0 : st.swim;
      const slide = state.isSliding ? 1 : 0;
      const ground = (1 - st.air) * (1 - slide) * (1 - swimW);
      addClip('idle', st.time, ground * (1 - move) + swimW * (1 - st.air), true);
      addClip('walk', st.phase * durW, ground * move * (1 - run), true);
      addClip('run', st.phase * durR, ground * move * run * (1 - sprint), true);
      addClip('sprint', st.phase * durS, ground * move * run * sprint, true);
      const falling = clamp(-vy / 6, 0, 1);
      addClip('jump', 0, st.air * (1 - slide) * (1 - falling), true);
      addClip('fall', 0, st.air * (1 - slide) * falling, true);
      addClip('slide', 0, slide, true);
      // 着地の沈み込み（一回）
      const landDur = st.clips.land?.duration ?? 0.6;
      if (st.landAge < landDur && !slide) {
        const fade = clamp((landDur - st.landAge) / 0.15, 0, 1);
        overlay('land', st.landAge, st.landStrength * fade * (1 - move * 0.6), () => true);
      }
      // 振り（道具あり）: 振り上げ→打ち下ろし→跳ね上げて構えた姿勢で少し待つ→下ろす。
      // 止まっていれば全身、動いていれば上半身だけ
      st.swingW = 0;
      const swingClip = st.toolName === 'axe' ? 'swing_axe' : 'swing_pickaxe';
      const swingEnd = st.clips[swingClip]?.duration ?? 0.667;
      if (st.toolName && st.swingAge < swingEnd + SWING.hold + SWING.fade) {
        st.swingAge += dt;
        const wIn = st.swingFromTop ? 1 : clamp(st.swingAge / 0.08, 0, 1);
        const wOut = clamp((swingEnd + SWING.hold + SWING.fade - st.swingAge) / SWING.fade, 0, 1);
        st.swingW = smooth(wIn * wOut) * (st.swingHit ? 1 : 0.85) * (1 - slide);
        overlay(swingClip, Math.min(st.swingAge, swingEnd), st.swingW, (b) => UPPER.has(b) || move < 0.3);
      } else st.swingAge += dt;
      // 書き込み
      for (const [bone, a] of acc) {
        const node = st.nodes[bone];
        if (!node) continue;
        if (a.w > 0) {
          const n = Math.hypot(a.q[0], a.q[1], a.q[2], a.q[3]) || 1;
          node.rotationQuaternion.set(a.q[0] / n, a.q[1] / n, a.q[2] / n, a.q[3] / n);
        }
        if (a.pw > 0) node.position.set(a.p[0] / a.pw, a.p[1] / a.pw, a.p[2] / a.pw);
      }
      // 曲がるときは内側へ傾け、振り向きは頭が先に向く（キャラの座標の軸で足す）
      st.lean += (clamp(st.yawRate * clamp(speed / 5, 0, 1) * 0.06, -0.26, 0.26) - st.lean) * (1 - Math.exp(-8 * dt));
      const addRot = (bone, axis, ang) => {
        const node = st.nodes[bone];
        if (!node || Math.abs(ang) < 1e-4) return;
        const parent = node.parent;
        parent.computeWorldMatrix(true);
        const axisWorld = Vector3.TransformNormal(axis, root.getWorldMatrix()).normalize();
        const axisLocal = Vector3.TransformNormal(axisWorld, Matrix.Invert(parent.getWorldMatrix())).normalize();
        Quaternion.RotationAxisToRef(axisLocal, ang, qTmp);
        qTmp.multiplyToRef(node.rotationQuaternion, node.rotationQuaternion);
      };
      // root の座標: -Z が正面、+X がキャラの左（ゲームの向き）
      addRot('spine', new Vector3(0, 0, 1), -st.lean);
      // 1.0.0 段階7d: 走り出しは前へ倒れ込み、急に止まると体が前へ流れてから戻る（加速度で前後に傾ける）
      const accel = dt > 0 ? (speed - (st.prevSpeed ?? speed)) / dt : 0;
      st.prevSpeed = speed;
      st.pitchLean = st.pitchLean ?? 0;
      st.pitchVel = st.pitchVel ?? 0;
      const pitchTarget = grounded ? clamp(accel * 0.012, -0.16, 0.2) : 0;
      // 少し行き過ぎて戻るばね（減衰不足）
      st.pitchVel += ((pitchTarget - st.pitchLean) * 120 - st.pitchVel * 14) * dt;
      st.pitchLean += st.pitchVel * dt;
      if (st.leanOverride !== undefined) st.pitchLean = st.leanOverride; // 検査用
      addRot('spine', new Vector3(1, 0, 0), LEAN_SIGN * st.pitchLean);
      addRot('neck', new Vector3(1, 0, 0), -LEAN_SIGN * st.pitchLean * 0.5);
      addRot('hips', new Vector3(0, 0, 1), -st.lean * 0.4);
      addRot('neck', new Vector3(0, 1, 0), st.headLead * 0.4);
      addRot('head', new Vector3(0, 1, 0), st.headLead * 0.6);
      if (swimW > 0) applySwim(dt, swimW, move);
      // 振っている間と着地の沈み込みは、元の足の動きを残す
      const landing = st.landAge < landDur ? 1 - smooth(clamp((st.landAge - landDur * 0.6) / (landDur * 0.4), 0, 1)) : 0;
      const still = ground * (1 - move) * (1 - st.swingW) * (1 - landing) * (1 - (st.crouch ?? 0));
      straighten(still);
      const freeArms = (st.toolName || st.weapons?.inHand) && !st.alwaysHeld ? 0 : 0.85 * still;
      standTall(still, 0.9 * (1 - slide) * (1 - swimW) * (1 - clamp(st.swingW, 0, 1)), freeArms);
      if (slide) applySlide();
      st.crouch = (st.crouch ?? 0) + ((state.isCrouching ? 1 : 0) - (st.crouch ?? 0)) * (1 - Math.exp(-14 * dt));
      const moving = move * ground * (1 - st.crouch);
      for (const side of ['L', 'R']) {
        const out = (side === 'L' ? 1 : -1) * Math.max(MOVE.leg * moving, MOVE.swingLeg * clamp(st.swingW, 0, 1) * (1 - move), MOVE.leg * landing);
        addRotFresh(`thigh.${side}`, Z, out); addRotFresh(`foot.${side}`, Z, -out);
        addRotFresh(`thigh.${side}`, Y, (side === 'L' ? 2 : -2) * MOVE.swingLeg * clamp(st.swingW, 0, 1) * (1 - move));
      }
      if (grounded) st.crouchPhase = ((st.crouchPhase ?? 0) + dt * speed / (4 * CROUCH.step)) % 1;
      if (st.crouch > 0.01) applyCrouch(st.crouch, move, st.toolName || st.weapons?.inHand ? 0 : 1 - clamp(st.swingW, 0, 1));
      clampFloor(1 - swimW);
      // 泳ぐ間は手の道具（つるはし・斧）をしまう
      const hideTool = swimW > 0.3;
      st.toolHidden = hideTool;
      if (st.look) {
        // 首・頭で向き、胸も少しだけ付いていく（root の座標: +Y 上、+X がキャラの左）
        st.lookS = st.lookS ?? { yaw: 0, pitch: 0 };
        const k = 1 - Math.exp(-10 * dt);
        st.lookS.yaw += (st.look.yaw - st.lookS.yaw) * k; st.lookS.pitch += (st.look.pitch - st.lookS.pitch) * k;
        addRot('upper_chest', new Vector3(0, 1, 0), -st.lookS.yaw * 0.15);
        addRot('neck', new Vector3(0, 1, 0), -st.lookS.yaw * 0.35);
        addRot('head', new Vector3(0, 1, 0), -st.lookS.yaw * 0.5);
        addRot('neck', new Vector3(1, 0, 0), -st.lookS.pitch * 0.4);
        addRot('head', new Vector3(1, 0, 0), -st.lookS.pitch * 0.6);
      }
      addRot('head', new Vector3(1, 0, 0), HEAD_NOD * (1 - move * 0.6) * (1 - clamp(swimW, 0, 1)));
      // 腰の道具入れに手が埋まらないよう、下ろした腕を少し外へ開く（道具を振る間と泳ぐ間は開かない）
      const open = ARM_OPEN * (1 - clamp(st.swingW, 0, 1)) * (1 - clamp(swimW, 0, 1)) * (1 - slide) * (1 - freeArms * 0.75);
      const spread = open * (1 - st.crouch) + MOVE.arm * moving; const outward = MOVE.armOut * moving;
      addRotFresh('upper_arm.L', Z, spread); addRotFresh('upper_arm.R', Z, -spread);
      addRotFresh('upper_arm.L', Y, outward); addRotFresh('upper_arm.R', Y, -outward);
      for (const side of ['L', 'R']) keepHandsOut(side, (1 - clamp(swimW, 0, 1)) * (1 - slide) * (1 - st.crouch));
      const standing = (1 - move) * (1 - st.air) * (1 - slide) * (1 - clamp(swimW, 0, 1)) * (1 - st.crouch);
      const swingMotion = st.weapons?.bodyMotion(dt);
      const motion = swingMotion ?? stepAct(dt, speed > 0.3 || !grounded || slide > 0 || swimW > 0.3 || state.isCrouching || Boolean(st.toolName) || Boolean(st.weapons?.inHand));
      if (motion) applyMotion(motion, standing);
      if (st.toolName && st.toolAxis) alignTool(dt);
      st.pose?.({ nodes: st.nodes, rest: st.rest, addRot: addRotFresh, root });
      openHands();
      st.weapons?.update(dt, move * (1 - slide));
      if (st.toolName && !hideTool) holdToolWithLeft();
      showTools();

      // 揺れ物: 体の速度・加速度（キャラの向きの座標）
      const pos = root.position;
      if (!st.trackPos) st.trackPos = pos.clone();
      const vel = dt > 0 ? pos.subtract(st.trackPos).scale(1 / dt) : Vector3.Zero();
      const accl = dt > 0 ? vel.subtract(st.trackVel).scale(1 / dt) : Vector3.Zero();
      st.trackPos.copyFrom(pos);
      st.trackVel.copyFrom(vel);
      const yaw = root.rotation.y;
      const toLocal = (v) => [v.x * Math.cos(yaw) - v.z * Math.sin(yaw), v.y, v.x * Math.sin(yaw) + v.z * Math.cos(yaw)];
      const [, , vz] = toLocal(vel);
      const [ax, ay, az] = toLocal(accl);
      const fwd = -vz;
      const turn = st.yawRate;
      const hipsY = st.nodes.hips ? st.nodes.hips.position.y - st.rest.hips.p.y : 0;
      // ばねの出力 = [横, 上下, 前後] の傾き（ラジアン）。前進すると後ろへなびく
      const back = springs.back.step([-ax * 0.01 - turn * 0.1, -ay * 0.008 - hipsY * 3, fwd * 0.07 - az * 0.02], dt);
      const side = springs.side.step([-ax * 0.01 - turn * 0.12, -ay * 0.008 - hipsY * 2, fwd * 0.05 - az * 0.015], dt);
      const bangs = springs.bangs.step([-ax * 0.005 - turn * 0.05, -ay * 0.004, fwd * 0.02], dt);
      const cloth = springs.cloth.step([-ax * 0.02 - turn * 0.15 + Math.abs(fwd) * 0.02, -ay * 0.01, fwd * 0.09 - az * 0.03], dt);
      const right = new Vector3(1, 0, 0);
      const fwdAxis = new Vector3(0, 0, 1);
      const sway = (bone, s, k = 1) => {
        const node = st.nodes[bone];
        if (!node) return;
        node.rotationQuaternion.copyFrom(st.rest[bone].q);
        // 後ろへなびく = 骨の先が +Z（キャラの後ろ）へ → X 軸回り。横 = Z 軸回り
        addRot(bone, right, -(s[2] + s[1] * 0.5) * k);
        addRot(bone, fwdAxis, s[0] * k);
      };
      sway('hair_back', back); sway('hair.L', side); sway('hair.R', side); sway('bangs', bangs);
      sway('cloth.1', cloth, 0.6); sway('cloth.2', cloth, 0.5);
      // 腰が低いときは、布を後ろへ流して地面に入れない
      const low = Math.max(st.crouch, slide);
      if (low > 0.01) { addRot('cloth.1', right, 1.15 * low); addRot('cloth.2', right, 0.25 * low); }

      // まばたき（3〜5秒おき、0.12秒）
      if (st.eyes?.morphTargetManager) {
        st.blinkT -= dt;
        if (st.blinkT <= 0) { st.blink = 0.14; st.blinkT = 2.8 + Math.random() * 2.4; }
        let w = 0;
        if (st.blink > 0) { st.blink -= dt; const u = 1 - st.blink / 0.14; w = Math.sin(Math.PI * clamp(u, 0, 1)); }
        st.eyes.morphTargetManager.getTarget(0).influence = w;
      }
    },
  };
  api._debug = st; // 検査・ビューア用（読み込んだクリップと骨）
  return api;
}
