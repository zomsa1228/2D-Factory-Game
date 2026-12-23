/**
 * cameraRig.js
 * カメラ制御（仕様4）。
 * - 通常プレイ: 斜め見下ろし。Q/E で東西南北の90°スナップ回転、ドラッグで自由回転（水平）と見下ろし角の調整。
 * - 建築モード: 真上からのトップダウン視点（水平の自由回転のみ可）。
 * - 見渡し: 工場全体が入るまで上へ引く（systems/factoryOverview.js）。
 *
 * 2026-11-30 巨大マップ対応: 既定を透視投影（config.camera.projection = "perspective"、画角 fovDegrees）にした。
 * 遠くほど小さく見えるので高さ・奥行きが分かり、低めの見下ろし角で先の地形（山・崖）まで見渡せる。
 * zoom は「見ている点で画面の縦に映るブロック数」で、正射影（"orthographic"）と同じ意味のまま使える。
 * 回転はカメラだけを動かし、ワールド座標や設備の位置は変えない（仕様4-1）。
 */
const { ArcRotateCamera, Camera, Vector3, Matrix } = BABYLON;

/**
 * 一人称の深さの範囲（2026-12-10 ユーザー「一人称視点のときにポリゴン同士がぴったし重なってる場所がバグり散らかしてる」）。
 * 深さの細かさは「近い面までの距離 minZ」でほぼ決まり、0.04 まで縮めると 0.3 の時より約 7.5 倍粗くなって、
 * 設備・建物の重なった面（看板・模様・扉など）が一人称のときだけちらついていた（Z ファイティング）。
 * そこで景色は 0.2 までにとどめ（体の当たりの半径 0.35 より内側なので壁に寄っても欠けない）、
 * 手前の腕と武器（描画グループ 2、深さを消してから描く）だけを別の近い範囲（0.02〜20）で描く。
 */
const FP_WORLD_NEAR = 0.2;
const VIEW_GROUP = 2;
const VIEW_NEAR = 0.02;
const VIEW_FAR = 20;

/** 方角の表示名。index は「カメラが向いている方角」 */
const DIRECTION_NAMES = ['北', '東', '南', '西'];
/** 自由回転時の8方位表示（北から時計回り） */
const DIRECTION_NAMES_8 = ['北', '北東', '東', '南東', '南', '南西', '西', '北西'];

function easeInOutCubic(t) {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

export class CameraRig {
  constructor(scene, engine, cameraConfig) {
    this.scene = scene;
    this.engine = engine;
    this.config = cameraConfig;

    // 向き 0=北を向く（カメラは南側にいる）。1=東、2=南、3=西
    this.directionIndex = 0;
    // 見下ろし角（度）。ドラッグで変えられる。範囲は仮値（config.camera.pitchMin/Max）。カメラ生成より前に決める
    this.pitchDegrees = cameraConfig.pitchDegrees;

    this.camera = new ArcRotateCamera('main_camera', this.alphaForDirection(0), this.playBeta(), 60, Vector3.Zero(), scene);
    this.perspective = (cameraConfig.projection ?? 'perspective') === 'perspective';
    this.camera.mode = this.perspective ? Camera.PERSPECTIVE_CAMERA : Camera.ORTHOGRAPHIC_CAMERA;
    this.camera.fov = ((cameraConfig.fovDegrees ?? 40) * Math.PI) / 180;
    this.baseFov = this.camera.fov; // 構え・一人称で変える前の画角
    this.camera.lowerBetaLimit = 0.0001;
    // 一人称（構え）で見上げられるよう、下からも見られる範囲にしておく（三人称は playBeta で π/2 までしか使わない）
    this.camera.upperBetaLimit = Math.PI - 0.02;
    this.camera.minZ = this.perspective ? 0.3 : 0.5;
    this.camera.maxZ = cameraConfig.maxZ ?? (this.perspective ? 900 : 250);
    this.viewDistance = this.camera.maxZ;
    this.setupViewModelDepth(scene);

    this.zoom = cameraConfig.zoomDefault; // 画面の縦方向に映るワールド単位数
    this.targetZoom = this.zoom;

    // 回転アニメーション状態
    this.rotation = null; // { fromAlpha, toAlpha, elapsed }
    this.betaTransition = null; // { from, to, elapsed }
    this.mode = 'play';

    this.followTarget = new Vector3(0, 0, 0);

    // 地形よけ（2026-12-04 ユーザー指摘「カメラが地形の裏に回る」）。
    // heightAt(x, z) は地面の表面の高さ（main.js が factory.surfaceHeight を渡す）。
    // 見ている点からカメラまでの間に地形があると、見下ろし角を自動で上げて山・崖の上から見る。
    // 上げた分は avoidPitch（度）で、プレイヤーの決めた pitchDegrees は変えない（離れれば元の角度に戻る）
    this.heightAt = null;
    this.avoidPitch = 0;

    // 寄りの視点（2026-12-23 ユーザー「キャラもっと近くで見ても悪くないのでカメラ近づけれるようにしよう」）。
    // 既定の距離より近づくほど closeness が 0 → 1 になり、見る点を足元から胸へ上げ（closeLift）、見下ろし角を浅くする。
    this.closeness = 0;
    this.closeLift = 0;
    this.closeRadius = Infinity; // 設備・壁の手前で止めたカメラの距離
    this.closeUpAllowed = true; // 乗り物・着陸の間は false（車体の中に入らないよう、既定の距離までにする）
    // main.js が渡す。terrainAt(x, z) は土台を含まない地形の高さ、solidBetween は隣の点との間に設備・土台・壁があるか
    this.terrainAt = null;
    this.solidBetween = null;

    // 一人称（構え、2026-12-09）。firstPersonAim.js が毎フレーム入れる。
    // fpBlend 0 = 三人称のまま、1 = 目の位置（fpEye）から fpPitch（上が +、ラジアン）の向きを見る。fpZoom は覗いた倍率
    this.fpBlend = 0;
    this.fpEye = null;
    this.fpPitch = 0;
    this.fpZoom = 1;
    this.fpFovDegrees = cameraConfig.fpFovDegrees ?? 72; // 一人称の横の画角
    // 見渡し: カメラの距離と、引いたぶん遠ざける霧・ぼかし・描画の端（地面までの見え方を変えないため）
    this.overviewRadius = 0;
    this.distanceShift = 0;
    this.tpTarget = null; // 三人称の見ている点（一人称の間もこちらで追従を続ける）
  }

  /** 実際に使う見下ろし角（度）。地形よけで上げた分を含む */
  effectivePitch() {
    return Math.max(this.basePitch(), this.avoidPitch ?? 0);
  }

  /** プレイヤーの決めた見下ろし角。近づいているときは、顔が見えるよう浅くする */
  basePitch() {
    const drop = (this.config.closePitchDrop ?? 0) * (this.closeness ?? 0);
    return drop ? Math.max(this.config.closePitchMin ?? 5, this.pitchDegrees - drop) : this.pitchDegrees;
  }

  /** 設備や壁を避けるほど近いか。離れているときは、今までどおり設備の上から見下ろす */
  get isCloseUp() {
    return this.mode === 'play' && this.closeness > 0.6 && Boolean(this.solidBetween);
  }

  /** 見ている点から、見下ろし角 pitch（度）でカメラの方へ、設備や壁に当たらず下がれる距離（最大 reach） */
  clearDistance(pitch, reach) {
    const target = this.camera.target;
    const back = this.groundForward().scale(-1);
    const angle = (pitch * Math.PI) / 180;
    const flat = Math.cos(angle);
    const up = Math.sin(angle);
    const step = 0.2;
    let from = target;
    for (let d = step; d <= reach + step; d += step) {
      const to = new Vector3(target.x + back.x * flat * d, target.y + up * d, target.z + back.z * flat * d);
      if (this.solidBetween(from, to)) return Math.max(0, d - step);
      from = to;
    }
    return reach;
  }

  /** 寄りの視点で、背中側が設備や壁でふさがっているとき: 主人公が収まる距離を取れる、いちばん浅い見下ろし角 */
  closeUpPitch(pitch, reach) {
    const enough = Math.min(reach, this.config.closeClearDistance ?? 2.6);
    let best = pitch;
    let bestDistance = -1;
    for (let p = pitch; p <= 80; p += 6) {
      const distance = this.clearDistance(p, reach);
      if (distance >= enough) return p;
      if (distance > bestDistance + 0.2) {
        best = p;
        bestDistance = distance;
      }
    }
    return best;
  }

  /**
   * 地形に隠れない最小の見下ろし角（度）を求める。
   * 見ている点から後ろ（カメラ側）へ向かって地面の高さを調べ、視線がどの点でも地面＋余白より上を通る角度にする。
   * 画面の左右の幅も少し見る（near面が崖の角に入らないように）。
   */
  requiredPitch(radius, pitchDegrees) {
    const heightAt = this.isCloseUp ? this.terrainAt : this.heightAt;
    if (!heightAt) return 0;
    const target = this.camera.target;
    const back = this.groundForward().scale(-1); // カメラのいる方向（水平）
    const side = new Vector3(back.z, 0, -back.x);
    const margin = this.config.terrainMargin ?? 1.2;
    const sideOffsets = [-0.7, 0, 0.7];
    let need = 0;
    // 2回まわす: 角度が上がるとカメラが手前に寄り、調べる範囲が短くなる
    let pitch = pitchDegrees;
    for (let pass = 0; pass < 2; pass++) {
      const reach = radius * Math.cos((pitch * Math.PI) / 180) + 1;
      const step = Math.max(0.5, reach / 48);
      need = 0;
      for (let h = 0.6; h <= reach; h += step) {
        let ground = -Infinity;
        for (const offset of sideOffsets) {
          const x = target.x + back.x * h + side.x * offset;
          const z = target.z + back.z * h + side.z * offset;
          const y = heightAt(x, z);
          if (Number.isFinite(y) && y > ground) ground = y;
        }
        // 視線の起点はキャラの胸の高さ（足元だと1段の段差でも反応しすぎる）。余白はカメラに近いほど大きく
        const clearance = 0.3 + margin * Math.min(1, h / reach);
        const rise = ground + clearance - (target.y - this.closeLift + 0.9);
        if (rise <= 0) continue;
        need = Math.max(need, (Math.atan2(rise, h) * 180) / Math.PI);
      }
      if (need <= pitch) break;
      pitch = need;
    }
    return Math.min(this.config.avoidPitchMax ?? 84, need);
  }

  playBeta() {
    // pitchDegrees は「水平からの見下ろし角」。ArcRotateCamera の beta は真上からの角度
    return ((90 - this.effectivePitch()) * Math.PI) / 180;
  }

  /** 現在の水平角（ラジアン、カメラの向き。0=北、時計回りに増える） */
  get yaw() {
    return -Math.PI / 2 - this.camera.alpha;
  }

  /**
   * 自由回転（ドラッグ）。deltaYaw はラジアン（正 = 時計回りに視点が回る）、deltaPitch は度（正 = より真上から）。
   * スナップ回転アニメーション中なら中断して、その場から回す。
   */
  orbit(deltaYaw, deltaPitch = 0) {
    // 建築モードは手で回さない（1.0.0: 開始時に最寄りの90°へそろえ、回転ボタンで90°ずつ回す）
    if (this.mode !== 'play') return;
    this.rotation = null;
    if (deltaYaw) this.manualYawAt = performance.now(); // 運転中の追従は、手で回した直後は待つ
    this.camera.alpha -= deltaYaw;
    if (deltaPitch && this.mode === 'play') {
      const { pitchMin = 25, pitchMax = 70 } = this.config;
      this.pitchDegrees = Math.min(pitchMax, Math.max(pitchMin, this.pitchDegrees + deltaPitch));
      if (!this.betaTransition) this.camera.beta = this.playBeta();
    }
    this.directionIndex = Math.round(this.yaw / (Math.PI / 2));
  }

  /** 北(+Z)を向くとき、カメラは target の南(-Z)にいる → alpha = -π/2 */
  alphaForDirection(index) {
    return -Math.PI / 2 - index * (Math.PI / 2);
  }

  get directionName() {
    if (this.rotation) return DIRECTION_NAMES[((this.directionIndex % 4) + 4) % 4];
    const index = Math.round(this.yaw / (Math.PI / 4));
    return DIRECTION_NAMES_8[((index % 8) + 8) % 8];
  }

  get isRotating() {
    return this.rotation !== null;
  }

  /**
   * カメラを90度回転する。step = +1 で時計回り（北→東→南→西）、-1 で反時計回り。
   * 回転中の入力は無視せず、回転終了後の向きに積み上げる。
   */
  rotate(step) {
    // 自由回転で半端な角度にいるときは、回す方向の次の90°にそろえる
    const current = this.yaw / (Math.PI / 2);
    const base = this.rotation ? this.directionIndex : step > 0 ? Math.floor(current + 1e-3) : Math.ceil(current - 1e-3);
    this.directionIndex = base + step;
    const fromAlpha = this.camera.alpha;
    const toAlpha = this.alphaForDirection(this.directionIndex);
    this.rotation = { fromAlpha, toAlpha, elapsed: 0 };
  }

  /** 方角を即座に設定（ロード時用） */
  setDirection(index) {
    this.directionIndex = index;
    this.camera.alpha = this.alphaForDirection(index);
    this.rotation = null;
  }

  /** 自由回転の状態を復元（ロード時用） */
  setView(yaw, pitchDegrees) {
    this.camera.alpha = -Math.PI / 2 - yaw;
    this.directionIndex = Math.round(yaw / (Math.PI / 2));
    this.rotation = null;
    if (typeof pitchDegrees === 'number') this.pitchDegrees = pitchDegrees;
    if (this.mode === 'play') this.camera.beta = this.playBeta();
  }

  setMode(mode) {
    this.mode = mode;
    if (mode === 'build') {
      // 最寄りの90°方向へ自動でそろえる
      const nearest = Math.round(this.yaw / (Math.PI / 2));
      this.directionIndex = nearest;
      this.rotation = { fromAlpha: this.camera.alpha, toAlpha: this.alphaForDirection(nearest), elapsed: 0 };
    }
    const targetBeta = mode === 'build' ? 0.0001 : this.playBeta();
    this.betaTransition = { from: this.camera.beta, to: targetBeta, elapsed: 0 };
    // 探索中のカメラ距離はプレイヤーが変えた値を覚えておき、建築モードから戻ったときに戻す
    this.targetZoom = mode === 'build' ? this.config.buildZoom : this.playZoom ?? this.config.zoomDefault;
  }

  /* ---------------- 見渡し ---------------- */
  /** 今の向きのまま上へ引き始める。戻すのは setMode('play') */
  startOverview() {
    this.mode = 'overview';
    this.rotation = null;
    this.betaTransition = { from: this.camera.beta, to: Math.PI / 2 - this.overviewPitch(), elapsed: 0 };
  }

  /** 見渡しの見下ろし角（ラジアン） */
  overviewPitch() {
    return (this.config.overviewPitchDegrees * Math.PI) / 180;
  }

  setOverviewRadius(radius) {
    const { overviewRadiusMin, overviewRadiusMax } = this.config;
    this.overviewRadius = Math.min(overviewRadiusMax, Math.max(overviewRadiusMin, radius));
    this.targetZoom = this.zoomForRadius(this.overviewRadius);
  }

  scaleOverview(scale) {
    this.setOverviewRadius(this.overviewRadius * scale);
  }

  aspect() {
    return this.engine.getRenderWidth() / Math.max(1, this.engine.getRenderHeight());
  }

  /** 見ている点で、画面の縦に映るブロック数 */
  viewHeight() {
    return 2 * this.camera.radius * Math.tan(this.baseFov / 2);
  }

  /** カメラの距離 → zoom（update の計算の逆） */
  zoomForRadius(radius) {
    const height = 2 * radius * Math.tan(this.baseFov / 2);
    const aspect = this.aspect();
    return aspect < 1 ? (height * aspect) / 0.8 : height;
  }

  /**
   * 見渡しで引いたぶん、描画の端・霧・ぼかしを遠ざける（地形や木を出す範囲は広げない）。
   * 近くの面も遠ざけて、遠くの重なった面がちらつかないようにする。戻るときはカメラと一緒に元へ戻す
   */
  updateDistanceShift(deltaSeconds) {
    const camera = this.camera;
    const overview = this.mode === 'overview';
    if (!overview && !this.distanceShift) return;
    const past = Math.max(0, camera.radius - this.config.overviewRadiusMin);
    this.distanceShift = overview ? past : Math.min(past, this.distanceShift * Math.exp(-deltaSeconds * 6));
    if (this.distanceShift < 0.5) this.distanceShift = 0;
    camera.maxZ = this.viewDistance + this.distanceShift;
    if (!this.fpBlend) camera.minZ = 0.3 + this.distanceShift * 0.1;
  }

  /** ズーム（着陸・採掘の演出などで一時的に変える場合も使う） */
  setZoom(value) {
    this.targetZoom = Math.min(this.config.zoomMax, Math.max(this.zoomMinNow(), value));
  }

  /** 近づける限界。建築モードはかなり寄れる（1.0.0、キャラは隠れている） */
  zoomMinNow() {
    if (this.mode === 'build') return this.config.buildZoomMin ?? 8;
    return this.closeUpAllowed ? this.config.zoomMin : this.config.zoomDefault;
  }

  /** カメラ距離を段階で変える。近いほど1段を細かくする（寄ったときに一気に動きすぎないように） */
  zoomBy(delta) {
    const fine = this.mode === 'build' ? 1 : Math.min(1, Math.max(0.35, this.targetZoom / this.config.zoomDefault));
    this.applyZoom(this.targetZoom + delta * fine);
  }

  applyZoom(value) {
    this.setZoom(value);
    if (this.mode !== 'build') this.playZoom = this.targetZoom;
  }

  /** カメラ距離を倍率で変える（Ctrl+ホイール・ピンチ）。1より大きいと遠ざかる */
  zoomScale(scale) {
    this.applyZoom(this.targetZoom * scale);
  }

  /** 地面上での「画面の上方向」ベクトル（移動入力の変換に使う） */
  groundForward() {
    const alpha = this.camera.alpha;
    return new Vector3(-Math.cos(alpha), 0, -Math.sin(alpha));
  }

  /** 地面上での「画面の右方向」ベクトル */
  groundRight() {
    const forward = this.groundForward();
    return new Vector3(forward.z, 0, -forward.x);
  }

  /**
   * 画面を短く揺らす（採掘で押したときなど）。strength 1 で画面の高さの約1%。
   * 酔いにくいよう0.2秒ほどで収まる。「視差効果を減らす」設定では弱める。
   */
  shake(strength = 1) {
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 0.35 : 1;
    this.shakeState = { elapsed: 0, strength: strength * reduce, seed: Math.random() * Math.PI * 2 };
  }

  follow(position) {
    this.followTarget.copyFrom(position);
  }

  /**
   * 運転中のカメラ追従（2026-12-04 ユーザー指示）。heading は車の向き（0=北、時計回り。yaw と同じ向き）。
   * 速いほど早く後ろへ回る。止まっている・後退中は回さない（バックで画面がぐるっと回らないように）。
   * 手でカメラを回した後は少し待ってから戻す。90°スナップ回転のアニメーション中も待つ。
   */
  followHeading(heading, speed, deltaSeconds) {
    if (this.rotation || this.mode !== 'play') return;
    if (performance.now() - (this.manualYawAt ?? -1e9) < (this.config.driveFollowDelayMs ?? 1500)) return;
    if (speed < (this.config.driveFollowMinSpeed ?? 1.5)) return;
    const strength = Math.min(1, (speed - 1) / 6);
    const rate = (this.config.driveFollowRate ?? 2.2) * strength;
    let diff = heading - this.yaw;
    diff = Math.atan2(Math.sin(diff), Math.cos(diff));
    const turn = diff * (1 - Math.exp(-deltaSeconds * rate));
    this.camera.alpha -= turn;
    this.directionIndex = Math.round(this.yaw / (Math.PI / 2));
  }

  /** 半径（透視投影のカメラ距離）の見込み。地形よけの計算に使う */
  expectedRadius() {
    if (!this.perspective) return this.config.orthoRadius ?? 60;
    const aspect = this.engine.getRenderWidth() / Math.max(1, this.engine.getRenderHeight());
    let halfHeight = this.zoom / 2;
    if (aspect < 1) halfHeight = (this.zoom * 0.8) / 2 / aspect;
    return halfHeight / Math.tan(this.baseFov / 2);
  }

  /**
   * 地形よけの見下ろし角を毎フレーム更新する。上げるときは速く（すぐ隠れなくする）、戻すときはゆっくり（ガタつかない）。
   * 建築モード（真上から）と、見下ろし角の切り替えアニメーション中は角度に手を出さない。
   */
  updateTerrainAvoidance(deltaSeconds) {
    if (this.mode !== 'play' || !this.heightAt) {
      this.avoidPitch = 0;
      return;
    }
    const radius = this.expectedRadius();
    const base = this.basePitch();
    let want = this.requiredPitch(radius, base);
    if (this.isCloseUp) want = Math.max(want, this.closeUpPitch(Math.max(base, want), radius));
    const rate = want > this.avoidPitch ? 14 : 2.5;
    this.avoidPitch += (want - this.avoidPitch) * (1 - Math.exp(-deltaSeconds * rate));
    // 急に高い崖の陰へ入ったときは補間を待たずに必要な角度まで上げる（1フレームでも地面の中を映さない）
    if (want > this.avoidPitch + 12) this.avoidPitch = want - 12;
    if (!this.betaTransition) this.camera.beta = this.playBeta();
  }

  /**
   * 最後の安全装置: 角度を上げきってもカメラ位置が地面より下になるとき（足元が高い壁のすぐ横など）は、
   * カメラを見ている点の側へ寄せて地面の上に出す。建築モードの真上視点でも、山頂より下にならないようにする。
   */
  clampRadiusAboveGround() {
    const heightAt = this.isCloseUp ? this.terrainAt : this.heightAt;
    if (!heightAt) return;
    const camera = this.camera;
    const margin = (this.config.terrainMargin ?? 1.2) * 0.6;
    const target = camera.target;
    const sinB = Math.sin(camera.beta);
    const cosB = Math.cos(camera.beta);
    const dirX = Math.cos(camera.alpha) * sinB;
    const dirZ = Math.sin(camera.alpha) * sinB;
    let radius = camera.radius;
    for (let i = 0; i < 12; i++) {
      const x = target.x + dirX * radius;
      const z = target.z + dirZ * radius;
      const y = target.y + cosB * radius;
      const ground = heightAt(x, z);
      if (!Number.isFinite(ground) || y >= ground + margin) break;
      radius *= 0.82;
      if (radius < 2) break;
    }
    camera.radius = radius;
  }

  /** 寄りの視点: 設備や壁の手前でカメラを止める。近づくときはすぐ、離れるときはゆっくり戻す */
  clampRadiusBeforeSolids(deltaSeconds) {
    const camera = this.camera;
    if (!this.isCloseUp) {
      this.closeRadius = Infinity;
      return;
    }
    const pitch = 90 - (camera.beta * 180) / Math.PI;
    const clear = this.clearDistance(pitch, camera.radius);
    const limit = clear < camera.radius ? Math.max(this.config.closeRadiusMin ?? 1.4, clear - 0.35) : camera.radius;
    if (limit <= this.closeRadius) this.closeRadius = limit;
    else this.closeRadius += (limit - this.closeRadius) * (1 - Math.exp(-deltaSeconds * 5));
    camera.radius = Math.min(camera.radius, this.closeRadius);
  }

  /**
   * 一人称へ寄せる（構え）。三人称の値を計算し終えたあとで、fpBlend の割合だけ目の位置・向き・画角へ動かす。
   * ArcRotateCamera のまま、見ている点を目の 1 先・半径 1 にすると、カメラは目の位置に来る。
   */
  applyFirstPerson(aspect) {
    const b = this.fpBlend;
    const camera = this.camera;
    if (!b || !this.fpEye) {
      camera.minZ = 0.3;
      return;
    }
    const k = easeInOutCubic(b);
    const yaw = this.yaw;
    const pitch = this.fpPitch;
    const dir = new Vector3(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch));
    const fpTarget = this.fpEye.add(dir);
    camera.target.copyFrom(Vector3.Lerp(camera.target, fpTarget, k));
    camera.radius += (1 - camera.radius) * k;
    camera.beta += (Math.PI / 2 + pitch - camera.beta) * k;
    // 画角: 横の画角 fpFovDegrees を縦に直す（縦長の画面で広がりすぎないよう 95° まで）。覗いた倍率で狭める
    const half = Math.atan(Math.tan(((this.fpFovDegrees * Math.PI) / 180) / 2) / Math.max(0.3, aspect));
    const vertical = Math.min((95 * Math.PI) / 180, half * 2);
    const fpFov = 2 * Math.atan(Math.tan(vertical / 2) / Math.max(1, this.fpZoom ?? 1));
    camera.fov += (fpFov - camera.fov) * k;
    camera.minZ = 0.3 + (FP_WORLD_NEAR - 0.3) * k;
    camera.targetScreenOffset.set(0, 0);
  }

  /**
   * 手前の腕と武器（描画グループ 2）だけ近い範囲の投影で描く。景色の深さの細かさを落とさずに、目の前 2cm まで描ける。
   * メインカメラで描くときだけ入れ替え、描き終えたら元の投影に戻す（スコープのレンズなど別カメラの描画には触らない）。
   */
  setupViewModelDepth(scene) {
    const viewProjection = new Matrix();
    let swapped = false;
    scene.onBeforeRenderingGroupObservable.add((info) => {
      const camera = this.camera;
      if (info.renderingGroupId !== VIEW_GROUP || info.camera !== camera || !this.fpBlend || !this.perspective) return;
      const near = camera.minZ;
      const far = camera.maxZ;
      camera.minZ = VIEW_NEAR;
      camera.maxZ = VIEW_FAR;
      viewProjection.copyFrom(camera.getProjectionMatrix(true));
      camera.minZ = near;
      camera.maxZ = far;
      camera.getProjectionMatrix(true);
      viewProjection.markAsUpdated();
      scene.setTransformMatrix(camera.getViewMatrix(), viewProjection);
      swapped = true;
    });
    scene.onAfterRenderingGroupObservable.add((info) => {
      if (!swapped || info.renderingGroupId !== VIEW_GROUP) return;
      swapped = false;
      scene.setTransformMatrix(this.camera.getViewMatrix(), this.camera.getProjectionMatrix());
    });
  }

  /** 寄りの度合い（0 = 既定の距離から先、1 = いちばん近い）と、見る点を上げる高さ */
  updateCloseness(deltaSeconds) {
    const { zoomDefault, zoomMin, closeFocusHeight = 1 } = this.config;
    const want = this.mode === 'play' && zoomDefault > zoomMin
      ? Math.min(1, Math.max(0, (zoomDefault - this.zoom) / (zoomDefault - zoomMin)))
      : 0;
    this.closeness += (want - this.closeness) * (1 - Math.exp(-deltaSeconds * 10));
    if (this.closeness < 1e-3 && want === 0) this.closeness = 0;
    const lift = closeFocusHeight * this.closeness;
    this.camera.target.y += lift - this.closeLift;
    this.closeLift = lift;
  }

  /** 毎フレーム呼ぶ（描画側の処理） */
  update(deltaSeconds) {
    const camera = this.camera;

    if (this.rotation) {
      this.rotation.elapsed += deltaSeconds;
      const t = Math.min(1, this.rotation.elapsed / this.config.rotateSeconds);
      camera.alpha = this.rotation.fromAlpha + (this.rotation.toAlpha - this.rotation.fromAlpha) * easeInOutCubic(t);
      if (t >= 1) this.rotation = null;
    }

    if (this.betaTransition) {
      this.betaTransition.elapsed += deltaSeconds;
      const t = Math.min(1, this.betaTransition.elapsed / 0.35);
      camera.beta = this.betaTransition.from + (this.betaTransition.to - this.betaTransition.from) * easeInOutCubic(t);
      if (t >= 1) this.betaTransition = null;
    }

    // 追従（少し遅れて付いていく）
    // 水平はきびきび、高さ（段差・土台）はゆっくり追って、段を上り下りしても画面が跳ねないようにする
    const followRate = 1 - Math.exp(-deltaSeconds * 9);
    const heightRate = 1 - Math.exp(-deltaSeconds * 5);
    // 一人称の間は camera.target を目の前の点に書き換えるので、三人称の見ている点は tpTarget で持つ
    // tpTarget は足元の点。寄りの視点で上げた分（closeLift）は含めない
    if (!this.fpBlend || !this.tpTarget) {
      this.tpTarget = camera.target.clone();
      this.tpTarget.y -= this.closeLift;
      camera.target.y = this.tpTarget.y;
    }
    else camera.target.copyFrom(this.tpTarget);
    camera.target.x += (this.followTarget.x - camera.target.x) * followRate;
    camera.target.y += (this.followTarget.y - camera.target.y) * heightRate;
    camera.target.z += (this.followTarget.z - camera.target.z) * followRate;
    this.tpTarget.copyFrom(camera.target);
    camera.target.y += this.closeLift;

    // 画面の揺れ（画面上のずらしで行い、追従の位置には影響させない）
    if (this.shakeState) {
      const shake = this.shakeState;
      shake.elapsed += deltaSeconds;
      const duration = 0.2;
      if (shake.elapsed >= duration) {
        camera.targetScreenOffset.set(0, 0);
        this.shakeState = null;
      } else {
        const decay = (1 - shake.elapsed / duration) ** 2;
        const amount = this.zoom * 0.011 * shake.strength * decay;
        const t = shake.elapsed * 70;
        camera.targetScreenOffset.set(Math.sin(t + shake.seed) * amount * 0.5, Math.cos(t * 1.3) * amount);
      }
    }

    // ズーム
    const wantedZoom = this.mode === 'play' ? Math.max(this.targetZoom, this.zoomMinNow()) : this.targetZoom;
    this.zoom += (wantedZoom - this.zoom) * (1 - Math.exp(-deltaSeconds * 8));
    this.updateCloseness(deltaSeconds);
    // 構え（1.0.0 銃のサイト）: 倍率ぶん寄せて遠くを大きく見る
    this.ads = (this.ads ?? 1) + ((this.adsTarget ?? 1) - (this.ads ?? 1)) * (1 - Math.exp(-deltaSeconds * 10));
    this.updateTerrainAvoidance(deltaSeconds);
    const aspect = this.engine.getRenderWidth() / Math.max(1, this.engine.getRenderHeight());
    // 横長画面: 縦方向に zoom ブロック分を映す。縦長画面（スマホ）: 横方向に zoom×0.8 ブロック分を映す
    let halfHeight = this.zoom / 2;
    if (aspect < 1) halfHeight = (this.zoom * 0.8) / 2 / aspect;
    if (this.perspective) {
      // 見ている点で、縦に halfHeight×2 ブロックが映る距離
      // 構えは画角を狭めて寄せる（カメラの位置は変えないので、建物の中に入らない）
      camera.radius = halfHeight / Math.tan(this.baseFov / 2);
      camera.fov = 2 * Math.atan(Math.tan(this.baseFov / 2) / this.ads);
      this.clampRadiusAboveGround();
      this.clampRadiusBeforeSolids(deltaSeconds);
      this.applyFirstPerson(aspect);
      this.updateDistanceShift(deltaSeconds);
    } else {
      camera.orthoTop = halfHeight;
      camera.orthoBottom = -halfHeight;
      camera.orthoLeft = -halfHeight * aspect;
      camera.orthoRight = halfHeight * aspect;
    }
  }
}
