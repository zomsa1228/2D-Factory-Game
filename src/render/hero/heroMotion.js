/**
 * heroMotion.js — 主人公のモーション（skills/anime-3d-motion/SKILL.md）。
 *
 * - 全関節に sin を掛けるのではなく、キーポーズ（数値の表）をカーブで補間する。
 * - 歩き・走りは 接地 → 沈み → 通過 → 伸び上がり の4ポーズ×左右。位相は移動距離で進めて足を滑らせない。
 * - 待機はコントラポスト（片足に体重）＋呼吸＋ときどきの体重移動と見回し（首が先、胸が遅れる）。
 * - 作業（つるはし・斧）は 溜め → 一気に振る → 当たりで止め（ヒットストップ）→ 戻り。
 *   体は 腰 → 胸 → 肩 → ひじ → 道具 の順に少しずつ遅れて動く（オーバーラップ）。
 * - ジャンプは 上昇（脚をたたむ）→ 落下（脚を伸ばす）→ 着地の沈み込み（outBack で戻る）。
 * - 髪・腰の布・ネッカチーフは体の加速度を入力にした減衰不足ばねで遅れて揺れる（hero.js）。
 *
 * 角度はラジアン。回転の向き（Babylon の左手系）:
 *   脚・腕の rx 正 = 前へ振る、ひざ rx 負 = 曲げる、ひじ rx 正 = 曲げる、胴 rx 負 = 前かがみ、
 *   肩 rz: キャラの左腕（+x 側）は正で外へ開く、右腕は負で外へ開く。
 */

export const ease = {
  linear: (t) => t,
  inQuad: (t) => t * t,
  outQuad: (t) => 1 - (1 - t) * (1 - t),
  inCubic: (t) => t * t * t,
  outCubic: (t) => 1 - (1 - t) ** 3,
  inOutSine: (t) => -(Math.cos(Math.PI * t) - 1) / 2,
  outBack: (t, s = 1.5) => 1 + (s + 1) * (t - 1) ** 3 + s * (t - 1) ** 2,
};
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export const lerp = (a, b, t) => a + (b - a) * t;

/** 周期のキー表 [[位相0〜1, 値], ...] をなめらかに（Catmull-Rom）補間する。最後は最初へ戻る */
export function cyclic(keys) {
  const n = keys.length;
  return (phase) => {
    const p = ((phase % 1) + 1) % 1;
    let i = n - 1;
    for (let k = 0; k < n; k += 1) if (keys[k][0] <= p) i = k;
    const at = (k) => {
      const kk = ((k % n) + n) % n;
      const wrap = Math.floor(k / n);
      return [keys[kk][0] + wrap, keys[kk][1]];
    };
    const [t1, v1] = at(i);
    const [t2, v2] = at(i + 1);
    const [, v0] = at(i - 1);
    const [, v3] = at(i + 2);
    const u = clamp((p - t1) / Math.max(1e-6, t2 - t1), 0, 1);
    const u2 = u * u;
    const u3 = u2 * u;
    return 0.5 * ((2 * v1) + (-v0 + v2) * u + (2 * v0 - 5 * v1 + 4 * v2 - v3) * u2 + (-v0 + 3 * v1 - 3 * v2 + v3) * u3);
  };
}

/* ---------------- 歩き（キャラの左脚の位相。右脚は +0.5） ---------------- */
// 0=左足の接地（前） 0.12=沈み 0.25=通過（左が軸足） 0.37=伸び上がり 0.5=左足が後ろで蹴る 0.62 0.75=左脚の振り出し 0.87
const WALK = {
  thigh: cyclic([[0, 0.4], [0.12, 0.3], [0.25, 0.02], [0.37, -0.18], [0.5, -0.3], [0.62, -0.18], [0.75, 0.16], [0.87, 0.4]]),
  knee: cyclic([[0, -0.06], [0.12, -0.26], [0.25, -0.1], [0.37, -0.06], [0.5, -0.18], [0.62, -0.62], [0.75, -0.98], [0.87, -0.42]]),
  // 腰の高さ（1歩に1回: 沈み最低・伸び上がり最高）
  bob: cyclic([[0, -0.006], [0.12, -0.03], [0.25, 0.0], [0.37, 0.016], [0.5, -0.006], [0.62, -0.03], [0.75, 0.0], [0.87, 0.016]]),
  // 腕（キャラの左腕。左脚と逆。少し遅れて振る）
  arm: cyclic([[0.04, -0.3], [0.29, 0.0], [0.54, 0.34], [0.79, 0.0]]),
  elbow: cyclic([[0.04, 0.16], [0.29, 0.22], [0.54, 0.42], [0.79, 0.22]]),
};
/* ---------------- 走り（両足が浮く瞬間がある。前傾・ひじを深く） ---------------- */
const RUN = {
  thigh: cyclic([[0, 0.62], [0.1, 0.38], [0.22, -0.02], [0.35, -0.48], [0.47, -0.62], [0.6, -0.25], [0.74, 0.42], [0.87, 0.78]]),
  knee: cyclic([[0, -0.22], [0.1, -0.58], [0.22, -0.34], [0.35, -0.22], [0.47, -0.78], [0.6, -1.62], [0.74, -1.62], [0.87, -0.85]]),
  bob: cyclic([[0, -0.02], [0.1, -0.06], [0.22, -0.02], [0.35, 0.035], [0.5, -0.02], [0.6, -0.06], [0.72, -0.02], [0.85, 0.035]]),
  arm: cyclic([[0.03, -0.5], [0.28, 0.1], [0.53, 0.8], [0.78, 0.1]]),
  elbow: cyclic([[0.03, 1.1], [0.28, 1.35], [0.53, 1.6], [0.78, 1.35]]),
};

/** 関節の名前（hero.js のノードと対応） */
export const JOINTS = ['hips', 'spine', 'head', 'shoulderL', 'shoulderR', 'elbowL', 'elbowR', 'thighL', 'thighR', 'kneeL', 'kneeR', 'tool'];

export function emptyPose() {
  const pose = {};
  for (const j of JOINTS) pose[j] = { x: 0, y: 0, z: 0, rx: 0, ry: 0, rz: 0 };
  return pose;
}

/** pose に other を重み w で足す */
export function addPose(pose, other, w = 1) {
  for (const j of Object.keys(other)) {
    const a = pose[j];
    const b = other[j];
    if (!a) continue;
    for (const k of Object.keys(b)) a[k] += b[k] * w;
  }
  return pose;
}

/** 2つのポーズ（部分指定でよい）を補間した新しいポーズ */
export function blendPoses(p, q, u) {
  const out = emptyPose();
  addPose(out, p, 1 - u);
  addPose(out, q, u);
  return out;
}

/* ---------------- 待機（コントラポスト）: A=キャラの右足に体重、B=左足に体重 ---------------- */
const IDLE_A = {
  hips: { x: 0.012, y: -0.006, rz: 0.05, ry: 0.06 },
  spine: { rz: -0.05, rx: 0.02, ry: -0.05 },
  head: { rz: 0.05, rx: 0.02 },
  shoulderL: { rz: 0.1, rx: 0.04 },
  shoulderR: { rz: -0.13, rx: -0.02 },
  elbowL: { rx: 0.16 },
  elbowR: { rx: 0.3 },
  thighL: { rx: 0.08, rz: 0.05, ry: -0.12 },
  kneeL: { rx: -0.2 },
  thighR: { rx: -0.03, rz: -0.03 },
  kneeR: { rx: -0.03 },
};
const IDLE_B = {
  hips: { x: -0.012, y: -0.006, rz: -0.05, ry: -0.05 },
  spine: { rz: 0.05, rx: 0.02, ry: 0.04 },
  head: { rz: -0.04, rx: 0.03 },
  shoulderL: { rz: 0.14, rx: -0.02 },
  shoulderR: { rz: -0.1, rx: 0.05 },
  elbowL: { rx: 0.3 },
  elbowR: { rx: 0.18 },
  thighL: { rx: -0.03, rz: 0.03 },
  kneeL: { rx: -0.03 },
  thighR: { rx: 0.08, rz: -0.05, ry: 0.12 },
  kneeR: { rx: -0.2 },
};

export class HeroMotion {
  constructor() {
    this.time = 0;
    this.phase = 0; // 歩行の位相（0〜1）
    this.move = 0;
    this.run = 0;
    this.air = 0;
    this.grounded = true;
    this.lastVy = 0;
    this.landAge = 10;
    this.landStrength = 0;
    this.lastSpeed = 0;
    this.accel = 0;
    this.lean = 0;
    this.weight = 0; // 待機の体重移動 0=A 1=B
    this.weightTarget = 0;
    this.nextShift = 6;
    this.look = 0; // 見回しの目標
    this.lookHead = 0;
    this.lookChest = 0;
    this.nextLook = 3;
    this.stepIndex = undefined;
    // 作業
    this.tool = null;
    this.swingAge = 10;
    this.swingHit = true;
    this.swingCount = 0;
    this.hitStop = 0;
    this.impactDone = true;
  }

  /** 作業の振りを始める（押した瞬間） */
  startSwing(hit) {
    this.swingAge = 0;
    this.swingHit = hit;
    this.swingCount += 1;
    this.impactDone = false;
  }

  /**
   * 1フレーム進めて、関節の目標ポーズを返す。
   * state: { horizontalSpeed, onGround, verticalSpeed, isSliding, yawRate }
   */
  update(dt, state, callbacks = {}) {
    // ヒットストップ中はモーションの時間だけ止める（移動・ゲームは止めない）
    let adt = dt;
    if (this.hitStop > 0) {
      const used = Math.min(this.hitStop, dt);
      this.hitStop -= used;
      adt = dt - used;
    }
    this.time += adt;
    this.swingAge += adt;
    const t = this.time;

    const speed = state.horizontalSpeed ?? 0;
    const grounded = state.onGround !== false;
    const vy = state.verticalSpeed ?? 0;
    if (grounded && !this.grounded) {
      this.landAge = 0;
      this.landStrength = clamp(-this.lastVy / 11, 0.3, 1);
      if (this.lastVy < -3) callbacks.onLand?.(this.landStrength);
    }
    this.grounded = grounded;
    this.lastVy = vy;
    this.landAge += adt;

    const k = (rate) => 1 - Math.exp(-rate * adt);
    const accel = adt > 0 ? (speed - this.lastSpeed) / adt : 0;
    this.lastSpeed = speed;
    this.accel += (clamp(accel / 25, -1, 1) - this.accel) * k(8);
    this.move += ((grounded && speed > 0.15 ? clamp(speed / 3.2, 0, 1) : 0) - this.move) * k(10);
    this.run += ((speed > 5.4 ? 1 : 0) - this.run) * k(7);
    this.air += ((grounded ? 0 : 1) - this.air) * k(grounded ? 20 : 12);
    this.lean += (clamp((state.yawRate ?? 0) * clamp(speed / 5, 0, 1) * 0.06, -0.26, 0.26) - this.lean) * k(8);

    const pose = emptyPose();
    const move = this.move;
    const run = this.run;
    const idle = 1 - move;

    /* ---------- 待機 ---------- */
    this.nextShift -= adt;
    if (this.nextShift <= 0) {
      this.weightTarget = 1 - this.weightTarget;
      this.nextShift = 8 + Math.random() * 4;
    }
    this.weight += (this.weightTarget - this.weight) * k(4.5);
    const w = ease.inOutSine(clamp(this.weight, 0, 1));
    const idlePose = blendPoses(IDLE_A, IDLE_B, w);
    // 呼吸（3.4秒に1回）: 胸と肩
    const breath = Math.sin((t / 3.4) * Math.PI * 2);
    idlePose.spine.rx += breath * 0.018;
    idlePose.shoulderL.rz += breath * 0.012;
    idlePose.shoulderR.rz -= breath * 0.012;
    idlePose.hips.y += breath * 0.002;
    // 見回し: 首が先、胸が遅れて少しついてくる
    this.nextLook -= adt;
    if (this.nextLook <= 0) {
      this.look = Math.random() < 0.35 ? 0 : (Math.random() - 0.5) * 0.8;
      this.nextLook = 4 + Math.random() * 4;
    }
    this.lookHead += (this.look - this.lookHead) * k(6);
    this.lookChest += (this.look * 0.3 - this.lookChest) * k(2.5);
    idlePose.head.ry += this.lookHead - this.lookChest;
    idlePose.spine.ry += this.lookChest;
    addPose(pose, idlePose, idle);

    /* ---------- 歩き・走り ---------- */
    const stride = lerp(1.3, 2.3, run); // 1周期（左右1歩ずつ）で進む距離
    if (grounded) this.phase = (this.phase + (speed * adt) / stride) % 1;
    const stepIndex = Math.floor(this.phase * 2 + 0.25);
    if (stepIndex !== this.stepIndex) {
      if (this.stepIndex !== undefined && grounded && move > 0.35) callbacks.onStep?.(run);
      this.stepIndex = stepIndex;
    }
    if (move > 0.001) {
      const p = this.phase;
      const q = (p + 0.5) % 1;
      const blend = (a, b) => lerp(a, b, run);
      const loco = {
        thighL: { rx: blend(WALK.thigh(p), RUN.thigh(p)), rz: 0.02, ry: -0.04 },
        thighR: { rx: blend(WALK.thigh(q), RUN.thigh(q)), rz: -0.02, ry: 0.04 },
        kneeL: { rx: blend(WALK.knee(p), RUN.knee(p)) },
        kneeR: { rx: blend(WALK.knee(q), RUN.knee(q)) },
        shoulderL: { rx: blend(WALK.arm(q), RUN.arm(q)), rz: blend(0.08, 0.16) },
        shoulderR: { rx: blend(WALK.arm(p), RUN.arm(p)), rz: -blend(0.08, 0.16) },
        elbowL: { rx: blend(WALK.elbow(q), RUN.elbow(q)) },
        elbowR: { rx: blend(WALK.elbow(p), RUN.elbow(p)) },
        hips: {
          y: blend(WALK.bob(p), RUN.bob(p)),
          // 腰のひねり（前に出る脚の側が前へ）と左右の揺れ（2歩で1回）
          ry: -Math.sin(p * Math.PI * 2) * blend(0.1, 0.13),
          rz: Math.cos(p * Math.PI * 2) * blend(0.045, 0.03),
          x: Math.cos(p * Math.PI * 2) * blend(0.012, 0.006),
        },
        spine: {
          rx: -blend(0.05, 0.24),
          ry: Math.sin(p * Math.PI * 2) * blend(0.12, 0.17), // 腰と逆にひねる
          rz: -Math.cos(p * Math.PI * 2) * blend(0.025, 0.015),
        },
        head: { rx: blend(0.03, 0.16), ry: -Math.sin(p * Math.PI * 2) * blend(0.08, 0.12) },
      };
      addPose(pose, loco, move);
    }
    // 加速で前へ、減速で後ろへ。曲がるときは内側へ傾ける
    pose.spine.rx -= this.accel * 0.14;
    pose.spine.rz += this.lean;
    pose.hips.rz += this.lean * 0.4;

    /* ---------- 空中・着地 ---------- */
    if (this.air > 0.001) {
      const a = this.air;
      const falling = clamp(-vy / 6, 0, 1);
      const airPose = {
        thighL: { rx: lerp(0.85, 0.35, falling) },
        kneeL: { rx: lerp(-1.3, -0.4, falling) },
        thighR: { rx: lerp(0.15, 0.08, falling) },
        kneeR: { rx: lerp(-0.6, -0.15, falling) },
        shoulderL: { rx: lerp(-0.3, 0.1, falling), rz: lerp(0.35, 0.8, falling) },
        shoulderR: { rx: lerp(0.6, 0.1, falling), rz: -lerp(0.3, 0.8, falling) },
        elbowL: { rx: 0.5 },
        elbowR: { rx: 0.7 },
        spine: { rx: lerp(-0.1, 0.08, falling) },
        head: { rx: lerp(-0.05, -0.15, falling) },
        hips: { y: 0 },
      };
      for (const j of Object.keys(airPose)) {
        for (const key of Object.keys(airPose[j])) pose[j][key] = lerp(pose[j][key], airPose[j][key], a);
      }
    }
    if (this.landAge < 0.42) {
      // 沈み込み（0.12秒）→ outBack で少し行き過ぎて戻る
      const u = this.landAge;
      const dip = this.landStrength * (u < 0.1 ? ease.outQuad(u / 0.1) : 1 - ease.outBack(clamp((u - 0.1) / 0.32, 0, 1), 1.3));
      pose.hips.y -= dip * 0.14;
      pose.thighL.rx += dip * 0.55;
      pose.thighR.rx += dip * 0.4;
      pose.kneeL.rx -= dip * 1.0;
      pose.kneeR.rx -= dip * 0.85;
      pose.spine.rx -= dip * 0.32;
      pose.head.rx += dip * 0.2;
      pose.shoulderL.rz += dip * 0.3;
      pose.shoulderR.rz -= dip * 0.3;
      pose.shoulderL.rx += dip * 0.25;
      pose.shoulderR.rx += dip * 0.25;
    }

    /* ---------- スライディング ---------- */
    if (state.isSliding) {
      const slide = {
        hips: { y: -0.62, rx: 0 },
        spine: { rx: 0.5 },
        head: { rx: -0.45 },
        thighL: { rx: 1.4 }, kneeL: { rx: -0.1 },
        thighR: { rx: 1.1 }, kneeR: { rx: -1.0 },
        shoulderL: { rx: -0.4, rz: 0.45 }, shoulderR: { rx: -0.2, rz: -0.6 },
        elbowL: { rx: 0.3 }, elbowR: { rx: 0.5 },
      };
      const out = emptyPose();
      addPose(out, slide);
      return out;
    }

    /* ---------- 作業（上半身のレイヤー。脚は踏ん張り） ---------- */
    if (this.tool) this.applySwing(pose, adt);
    return pose;
  }

  /**
   * 振りの各関節の進み具合（0=構え、1=打ち込み）。溜め → 振り → 止め → 戻り。
   * delay で関節ごとに少し遅らせる（腰 → 胸 → 肩 → ひじ → 道具）。
   */
  swingCurve(delay) {
    const ANTIC = 0.09; // 溜め（予備動作）
    const STRIKE = 0.075; // 振り下ろし
    const HOLD = 0.12; // 決めポーズ
    const BACK = 0.38; // 戻り
    const u = this.swingAge - delay;
    if (u < 0) return 0;
    if (u < ANTIC) return -0.35 * ease.outQuad(u / ANTIC); // 逆へ大きく振りかぶる
    if (u < ANTIC + STRIKE) return lerp(-0.35, 1, ease.inCubic((u - ANTIC) / STRIKE));
    if (u < ANTIC + STRIKE + HOLD) return 1;
    if (u < ANTIC + STRIKE + HOLD + BACK) return 1 - ease.inOutSine((u - ANTIC - STRIKE - HOLD) / BACK);
    return 0;
  }

  applySwing(pose, adt) {
    // 当たった瞬間（道具が打ち込みに達した時）にヒットストップ
    const impactAt = 0.09 + 0.075 + 0.04;
    if (!this.impactDone && this.swingAge >= impactAt) {
      this.impactDone = true;
      if (this.swingHit) this.hitStop = 0.055;
      this.onImpact?.(this.swingHit);
    }
    const breathe = Math.sin(this.time * 2.2) * 0.03;
    const alt = this.swingCount % 2 ? 1 : -1; // 連打で毎回同じにしない
    const sHip = this.swingCurve(0);
    const sChest = this.swingCurve(0.012);
    const sArm = this.swingCurve(0.024);
    const sElbow = this.swingCurve(0.034);
    const sTool = this.swingCurve(0.042);
    const strength = this.swingHit ? 1 : 0.8;
    const set = (j, values) => Object.assign(pose[j], values);
    if (this.tool === 'axe') {
      // 斧: 体を右へひねって構え、腰の高さで水平に幹へ打ち込む
      set('hips', { y: -0.05 - sHip * 0.02, ry: lerp(0.25, -0.2, sHip), rz: 0, x: 0 });
      set('spine', { rx: -0.1, ry: lerp(0.85 + breathe, -0.45, sChest * strength), rz: lerp(-0.08, 0.06, sChest) });
      set('head', { ry: -lerp(0.85, -0.45, sChest) * 0.5, rx: 0.05, rz: 0 });
      set('shoulderR', { rx: 1.3, rz: -0.32 + alt * 0.04, ry: 0 });
      set('shoulderL', { rx: 1.2, rz: 0.48, ry: 0 });
      set('elbowR', { rx: lerp(0.5, 0.1, sElbow) });
      set('elbowL', { rx: lerp(0.75, 0.3, sElbow) });
      set('tool', { rx: 0.15, ry: Math.PI / 2, rz: 0 });
      set('thighL', { rx: 0.32, rz: 0.06, ry: 0 });
      set('kneeL', { rx: -0.4 });
      set('thighR', { rx: -0.25, rz: -0.08, ry: 0 });
      set('kneeR', { rx: -0.18 });
      return;
    }
    // つるはし: 頭上に振りかぶり、前の地面へ振り下ろす
    const raise = lerp(2.5 + breathe, 0.8, sArm * strength);
    set('hips', { y: -0.03 - sHip * 0.06, ry: 0.12, rz: 0, x: 0 });
    set('spine', { rx: lerp(0.12, -0.42, sChest * strength), ry: lerp(0.15, -0.05, sChest) + alt * 0.03, rz: 0 });
    set('head', { rx: lerp(0.12, -0.3, sChest), ry: 0, rz: 0 });
    set('shoulderR', { rx: raise, rz: -0.2, ry: 0 });
    set('shoulderL', { rx: raise - 0.1, rz: 0.4, ry: 0 });
    set('elbowR', { rx: lerp(0.6, 0.08, sElbow) });
    set('elbowL', { rx: lerp(0.8, 0.25, sElbow) });
    set('tool', { rx: lerp(0.3, 0.5, sTool), ry: 0, rz: 0 });
    set('thighL', { rx: 0.4 + sHip * 0.12, rz: 0.06, ry: 0 });
    set('kneeL', { rx: -0.38 - sHip * 0.25 });
    set('thighR', { rx: -0.22 + sHip * 0.18, rz: -0.06, ry: 0 });
    set('kneeR', { rx: -0.12 - sHip * 0.32 });
  }
}

/* ---------------- 揺れ物のばね（減衰不足: 少し行き過ぎて戻る） ---------------- */
export class Spring2 {
  constructor(stiffness, damping, max) {
    this.k = stiffness;
    this.d = damping;
    this.max = max;
    this.x = [0, 0, 0];
    this.v = [0, 0, 0];
  }

  /** goal: [x, y, z]。dt は 1/60 以下に分割して進める（大きな処理落ちで暴れないように） */
  step(goal, dt) {
    const steps = Math.max(1, Math.ceil(dt / (1 / 60)));
    const h = Math.min(dt, 0.1) / steps;
    for (let s = 0; s < steps; s += 1) {
      for (let i = 0; i < 3; i += 1) {
        const g = clamp(goal[i], -this.max, this.max);
        const a = (g - this.x[i]) * this.k - this.v[i] * this.d;
        this.v[i] += a * h;
        this.x[i] = clamp(this.x[i] + this.v[i] * h, -this.max * 1.4, this.max * 1.4);
      }
    }
    return this.x;
  }
}
