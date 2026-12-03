/**
 * hero.js — 主人公（参照キャラ）のモデルとモーションをまとめる。
 * skills/anime-character（造形）と skills/anime-3d-motion（動き）の手順で作り直したもの（2026-11-28）。
 *
 * - 頭・顔・髪: HeadShape のパラメトリック曲面と毛束（face.js / hair.js）。ゲーム用に分割を減らしている。
 * - 体・衣装: 断面ロフトと殻（heroBody.js / geo.js）。
 * - 塗り: 1つのトゥーン材質（服・肌・髪・金属を頂点属性で塗り分け）＋輪郭線（toon.js）。
 * - 動き: キーポーズとカーブ（heroMotion.js）。髪・腰の布・ネッカチーフは頂点を CPU で曲げて揺らす。
 *
 * 返す API は以前の buildPlayerModel と同じ: { root, animate(dt, state), setTool(name), swing(hit) }
 */
import { HeadShape } from './headShape.js';
import { buildHeadMesh, buildEye, buildBrows, buildMouth, buildNeck, FACE_LOD } from './face.js';
import { buildHair } from './hair.js';
import { heroMaterials, addOutline } from './toon.js';
import {
  RIG, buildHips, buildSash, buildTorso, buildScarfTail, buildUpperArm, buildForearm, buildThigh, buildShin, buildPickaxe, buildAxe,
} from './heroBody.js';
import { HeroMotion, Spring2, JOINTS } from './heroMotion.js';

const { TransformNode, Vector3, VertexBuffer } = BABYLON;

/** ゲーム用の分割数（頭部デモより軽く。スマホ向け） */
const HEAD_LOD = { rings: 46, segs: 40 };
const HAIR_LOD = {
  samples: 9, sides: 5, backCount: 24, innerCount: 9, bangsCount: 10, capRows: 12, capSegs: 26, braidLobes: 12, braidSamples: 5, braidSides: 5,
};
Object.assign(FACE_LOD, { eyeU: 10, eyeV: 5, irisR: 5, irisS: 16, lash: 16, lowerLash: 8, crease: 8, brow: 10, mouth: 10, neckRows: 5, neckSegs: 16 });

function pivot(scene, name, parent, x, y, z) {
  const node = new TransformNode(name, scene);
  node.parent = parent;
  node.position.set(x, y, z);
  return node;
}
/** 関節のノードの下に、絶対座標で作ったメッシュを付けるための子 */
function offset(scene, name, parent, x, y, z) {
  const node = new TransformNode(name, scene);
  node.parent = parent;
  node.position.set(-x, -y, -z);
  return node;
}

/** 頂点の配列（同じ材質の小さなメッシュ）を1つにまとめる。shadeKind・輪郭線の属性も引き継ぐ */
function mergeMeshes(name, scene, meshes) {
  const VB = VertexBuffer;
  const out = { positions: [], normals: [], colors: [], indices: [], shadeKind: [], outlineWidth: [], outlineNormal: [] };
  let hasOutline = true;
  for (const m of meshes) {
    const base = out.positions.length / 3;
    const pos = m.getVerticesData(VB.PositionKind);
    const nor = m.getVerticesData(VB.NormalKind);
    const col = m.getVerticesData(VB.ColorKind);
    const kind = m.getVerticesData('shadeKind');
    const ow = m.getVerticesData('outlineWidth');
    const on = m.getVerticesData('outlineNormal');
    if (!on) hasOutline = false;
    out.positions.push(...pos);
    out.normals.push(...nor);
    out.colors.push(...(col ?? new Array((pos.length / 3) * 4).fill(1)));
    out.shadeKind.push(...(kind ?? new Array(pos.length / 3).fill(0)));
    out.outlineWidth.push(...(ow ?? new Array(pos.length / 3).fill(1)));
    if (on) out.outlineNormal.push(...on);
    for (const i of m.getIndices()) out.indices.push(i + base);
    m.dispose();
  }
  const vd = new BABYLON.VertexData();
  vd.positions = out.positions;
  vd.normals = out.normals;
  vd.colors = out.colors;
  vd.indices = out.indices;
  const mesh = new BABYLON.Mesh(name, scene);
  vd.applyToMesh(mesh, true);
  mesh.setVerticesData('shadeKind', out.shadeKind, false, 1);
  mesh.setVerticesData('outlineWidth', out.outlineWidth, false, 1);
  if (hasOutline) mesh.setVerticesData('outlineNormal', out.outlineNormal, false, 3);
  return mesh;
}

/** 頂点を揺らす（根元0〜毛先1の重みで、グループごとのずれを足す）。描画用のジオメトリだけを動かす */
class SwayDeformer {
  constructor(mesh, groups) {
    this.mesh = mesh;
    this.rest = Float32Array.from(mesh.getVerticesData(VertexBuffer.PositionKind));
    this.work = new Float32Array(this.rest.length);
    this.weight = mesh.metadata?.sway ?? new Float32Array(this.rest.length / 3);
    this.group = groups ?? new Uint8Array(this.rest.length / 3);
    this.last = null;
  }

  /** offsets[group] = [dx, dy, dz]（メッシュのローカル座標） */
  apply(offsets) {
    const key = offsets.map((o) => o.map((v) => v.toFixed(4)).join(',')).join('|');
    if (key === this.last) return;
    this.last = key;
    const { rest, work, weight, group } = this;
    for (let i = 0, v = 0; v < weight.length; v += 1, i += 3) {
      const w = weight[v];
      const o = offsets[group[v]];
      if (!o || w === 0) {
        work[i] = rest[i]; work[i + 1] = rest[i + 1]; work[i + 2] = rest[i + 2];
        continue;
      }
      work[i] = rest[i] + o[0] * w;
      work[i + 1] = rest[i + 1] + o[1] * w;
      work[i + 2] = rest[i + 2] + o[2] * w;
    }
    this.mesh.updateVerticesData(VertexBuffer.PositionKind, work);
  }
}

export function buildHeroModel(scene) {
  const mats = heroMaterials(scene);
  const root = new TransformNode('player_root', scene);
  const outlines = [];
  const attach = (geoOrMesh, name, parent, origin, opts = {}) => {
    const mesh = geoOrMesh.build ? geoOrMesh.build(name, scene) : geoOrMesh;
    if (!mesh) return null;
    mesh.parent = offset(scene, `${name}_offset`, parent, ...origin);
    mesh.material = mats.toon;
    mesh.isPickable = false;
    if (opts.outline !== false) outlines.push(addOutline(mesh, opts.skinLine ? mats.lineSkin : mats.line));
    return mesh;
  };

  /* ---------- 骨格（関節ノード） ---------- */
  const hips = pivot(scene, 'player_hips', root, 0, RIG.hipY, 0);
  const spine = pivot(scene, 'player_spine', hips, 0, RIG.waistY - RIG.hipY, 0);
  const head = pivot(scene, 'player_head', spine, 0, RIG.neckY - RIG.waistY, 0.012);
  const [sx, sy, sz] = RIG.shoulder;
  const shoulderL = pivot(scene, 'player_shoulder_l', spine, sx, sy - RIG.waistY, sz);
  const shoulderR = pivot(scene, 'player_shoulder_r', spine, -sx, sy - RIG.waistY, sz);
  const elbowL = pivot(scene, 'player_elbow_l', shoulderL, 0, -RIG.elbowDrop, 0);
  const elbowR = pivot(scene, 'player_elbow_r', shoulderR, 0, -RIG.elbowDrop, 0);
  const [lx, ly] = RIG.legHip;
  const thighL = pivot(scene, 'player_thigh_l', hips, lx, ly - RIG.hipY, 0);
  const thighR = pivot(scene, 'player_thigh_r', hips, -lx, ly - RIG.hipY, 0);
  const kneeL = pivot(scene, 'player_knee_l', thighL, 0, -RIG.kneeDrop, 0);
  const kneeR = pivot(scene, 'player_knee_r', thighR, 0, -RIG.kneeDrop, 0);

  /* ---------- 体と衣装 ---------- */
  attach(buildHips(), 'player_hips_mesh', hips, [0, RIG.hipY, 0]);
  const sash = attach(buildSash(), 'player_sash', hips, [0, RIG.hipY, 0]);
  attach(buildTorso(), 'player_torso_mesh', spine, [0, RIG.waistY, 0]);
  const scarf = attach(buildScarfTail(), 'player_scarf', spine, [0, RIG.waistY, 0]);
  attach(buildUpperArm(1), 'player_upperarm_l', shoulderL, [sx, sy, sz]);
  attach(buildUpperArm(-1), 'player_upperarm_r', shoulderR, [-sx, sy, sz]);
  const ey = sy - RIG.elbowDrop;
  attach(buildForearm(1), 'player_forearm_l', elbowL, [sx, ey, sz]);
  attach(buildForearm(-1), 'player_forearm_r', elbowR, [-sx, ey, sz]);
  attach(buildThigh(1), 'player_thigh_mesh_l', thighL, [lx, ly, 0]);
  attach(buildThigh(-1), 'player_thigh_mesh_r', thighR, [-lx, ly, 0]);
  const ky = ly - RIG.kneeDrop;
  attach(buildShin(1), 'player_shin_l', kneeL, [lx, ky, 0]);
  attach(buildShin(-1), 'player_shin_r', kneeR, [-lx, ky, 0]);

  /* ---------- 頭・顔・髪（頭部単位で作り、0.2倍して首の上に置く） ---------- */
  const headUnit = new TransformNode('player_head_unit', scene);
  headUnit.parent = head;
  headUnit.position.set(0, RIG.chinY - RIG.neckY, -0.012 - 0.0);
  headUnit.scaling.setAll(RIG.headUnit);
  const shape = new HeadShape({ eye: { upper: 0.058 } });
  shape.neck = { ...shape.neck, rx: 0.17, rz: 0.155, top: 0.3, bottom: -0.42 };
  const skin = mergeMeshes('player_head_skin', scene, [buildHeadMesh(scene, shape, HEAD_LOD), buildNeck(scene, shape)]);
  skin.parent = headUnit;
  skin.material = mats.toon;
  outlines.push(addOutline(skin, mats.lineSkin));
  const eyes = [buildEye(scene, shape, 1), buildEye(scene, shape, -1)];
  const layer = (name, meshes, material) => {
    const m = mergeMeshes(name, scene, meshes);
    m.parent = headUnit;
    m.material = material;
    m.isPickable = false;
    m.metadata = { noShadow: true };
    return m;
  };
  layer('player_eye_sclera', eyes.map((e) => e.sclera), mats.sclera);
  layer('player_eye_iris', eyes.map((e) => e.iris), mats.iris);
  layer('player_eye_highlight', eyes.map((e) => e.highlight), mats.highlight);
  layer('player_face_lines', [...eyes.map((e) => e.lids), ...buildBrows(scene, shape), ...buildMouth(scene, shape)], mats.lids);
  const hair = buildHair(scene, shape, { ...HAIR_LOD, volume: 1.3, wave: 1.6, colors: { base: '#9e8883', light: '#c4ada7', dark: '#6f5d62', inner: '#55474e' } });
  hair.parent = headUnit;
  hair.material = mats.toon;
  outlines.push(addOutline(hair, mats.line));
  const hairSway = new SwayDeformer(hair, hair.metadata.swayGroup);
  const sashSway = sash ? new SwayDeformer(sash) : null;
  const scarfSway = scarf ? new SwayDeformer(scarf) : null;

  /* ---------- 採掘道具（右手。持ち手は手のひらの中） ---------- */
  const handY = -RIG.wristDrop - 0.035;
  const toolNode = pivot(scene, 'player_tool', elbowR, 0, handY, 0);
  const tools = {};
  for (const [name, geo] of [['pickaxe', buildPickaxe()], ['axe', buildAxe()]]) {
    const mesh = geo.build(`player_${name}`, scene);
    mesh.parent = toolNode;
    mesh.material = mats.toon;
    const line = addOutline(mesh, mats.line);
    tools[name] = { mesh, line };
    mesh.setEnabled(false);
    line.setEnabled(false);
  }

  for (const line of outlines) line.isPickable = false;

  /* ---------- 動き ---------- */
  const nodes = {
    hips, spine, head, shoulderL, shoulderR, elbowL, elbowR, thighL, thighR, kneeL, kneeR, tool: toolNode,
  };
  const rest = {};
  for (const j of JOINTS) {
    const n = nodes[j];
    rest[j] = { x: n.position.x, y: n.position.y, z: n.position.z };
  }
  const motion = new HeroMotion();
  const springs = {
    back: new Spring2(80, 7.5, 0.16), // 後ろ髪（頭部単位）
    side: new Spring2(130, 11, 0.12), // 横髪
    bangs: new Spring2(220, 16, 0.05), // 前髪
    sash: new Spring2(55, 5.5, 0.22), // 腰の布（m）
    scarf: new Spring2(70, 6, 0.06), // ネッカチーフ（m）
  };
  const track = { pos: null, vel: new Vector3(0, 0, 0), yaw: null, yawRate: 0 };
  const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));
  let toolName = null;

  const applyPose = (pose) => {
    for (const j of JOINTS) {
      const n = nodes[j];
      const p = pose[j];
      const r = rest[j];
      n.position.set(r.x + p.x, r.y + p.y, r.z + p.z);
      n.rotation.set(p.rx, p.ry, p.rz);
    }
  };

  return {
    root,
    /** 採掘道具を持たせる（'pickaxe' | 'axe' | null） */
    setTool(name) {
      toolName = tools[name] ? name : null;
      for (const [key, t] of Object.entries(tools)) {
        t.mesh.setEnabled(key === toolName);
        t.line.setEnabled(key === toolName);
      }
      motion.tool = toolName;
      motion.swingAge = 10;
    },
    /** 押したときに振る（溜め → 打ち込み）。外したときは少し浅く */
    swing(hit = true) {
      motion.startSwing(hit);
    },
    animate(deltaSeconds, state) {
      const dt = Math.min(0.1, Math.max(0, deltaSeconds));
      // 向き: 実際の向きへ素早く回る（回る速さは体の傾きと髪の揺れに使う）
      if (state.facing !== undefined) {
        if (track.yaw === null) track.yaw = state.facing;
        const diff = wrapAngle(state.facing - track.yaw);
        const step = diff * (1 - Math.exp(-16 * dt));
        track.yaw = wrapAngle(track.yaw + step);
        track.yawRate += ((dt > 0 ? step / dt : 0) - track.yawRate) * (1 - Math.exp(-10 * dt));
        root.rotation.y = track.yaw;
        // 振り向き: 頭が先に向く
        track.headLead = Math.max(-0.5, Math.min(0.5, diff * 0.6));
      }
      const pose = motion.update(dt, { ...state, yawRate: track.yawRate }, { onStep: state.onStep, onLand: state.onLand });
      pose.head.ry += track.headLead ?? 0;
      applyPose(pose);

      // 揺れ物: 体の速度・加速度（キャラの向きの座標）を入力にする
      const pos = root.position;
      if (!track.pos) track.pos = pos.clone();
      const vel = dt > 0 ? pos.subtract(track.pos).scale(1 / dt) : Vector3.Zero();
      const acc = dt > 0 ? vel.subtract(track.vel).scale(1 / dt) : Vector3.Zero();
      track.pos.copyFrom(pos);
      track.vel.copyFrom(vel);
      const yaw = root.rotation.y;
      const toLocal = (v) => [v.x * Math.cos(yaw) - v.z * Math.sin(yaw), v.y, v.x * Math.sin(yaw) + v.z * Math.cos(yaw)];
      const [vx, vyw, vz] = toLocal(vel); // vz < 0 が前進
      const [ax, ay, az] = toLocal(acc);
      const fwd = -vz;
      const turn = track.yawRate;
      // 髪（頭部単位。1 = 0.2m）: 進む向きと逆へなびき、加速で遅れ、上下動で跳ねる
      const bob = pose.hips.y;
      const back = springs.back.step([-ax * 0.002 - turn * 0.02, -ay * 0.0015 - bob * 0.8, fwd * 0.014 - az * 0.004], dt);
      const side = springs.side.step([-ax * 0.002 - turn * 0.025, -ay * 0.0015 - bob * 0.6, fwd * 0.01 - az * 0.003], dt);
      const bangs = springs.bangs.step([-ax * 0.001 - turn * 0.01, -ay * 0.0008, fwd * 0.004], dt);
      hairSway.apply([[0, 0, 0], back, side, side, bangs]);
      // 腰の布（m）: 左ももに押されて前後し、走ると後ろへなびく
      const legPush = -Math.sin(pose.thighL.rx) * 0.1;
      const sashOff = springs.sash.step([-ax * 0.006 - turn * 0.03 + Math.abs(fwd) * 0.004, -ay * 0.004, fwd * 0.03 - az * 0.01 + legPush], dt);
      sashSway?.apply([[sashOff[0], sashOff[1], sashOff[2]]]);
      const scarfOff = springs.scarf.step([-ax * 0.002 - turn * 0.01, -ay * 0.002, fwd * 0.008 - pose.spine.rx * 0.05], dt);
      scarfSway?.apply([scarfOff]);
      void vx; void vyw;
    },
  };
}
