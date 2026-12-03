/**
 * cameraRig.js
 * カメラ制御（仕様4）。
 * - 通常プレイ: 斜め見下ろし。Q/E で東西南北の90°スナップ回転、ドラッグで自由回転（水平）と見下ろし角の調整。
 * - 建築モード: 真上からのトップダウン視点（水平の自由回転のみ可）。
 *
 * 2026-11-30 巨大マップ対応: 既定を透視投影（config.camera.projection = "perspective"、画角 fovDegrees）にした。
 * 遠くほど小さく見えるので高さ・奥行きが分かり、低めの見下ろし角で先の地形（山・崖）まで見渡せる。
 * zoom は「見ている点で画面の縦に映るブロック数」で、正射影（"orthographic"）と同じ意味のまま使える。
 * 回転はカメラだけを動かし、ワールド座標や設備の位置は変えない（仕様4-1）。
 */
const { ArcRotateCamera, Camera, Vector3 } = BABYLON;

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
    this.camera.lowerBetaLimit = 0.0001;
    this.camera.upperBetaLimit = Math.PI / 2;
    this.camera.minZ = this.perspective ? 0.3 : 0.5;
    this.camera.maxZ = cameraConfig.maxZ ?? (this.perspective ? 900 : 250);

    this.zoom = cameraConfig.zoomDefault; // 画面の縦方向に映るワールド単位数
    this.targetZoom = this.zoom;

    // 回転アニメーション状態
    this.rotation = null; // { fromAlpha, toAlpha, elapsed }
    this.betaTransition = null; // { from, to, elapsed }
    this.mode = 'play';

    this.followTarget = new Vector3(0, 0, 0);

  }

  playBeta() {
    // pitchDegrees は「水平からの見下ろし角」。ArcRotateCamera の beta は真上からの角度
    return ((90 - this.pitchDegrees) * Math.PI) / 180;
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
    this.rotation = null;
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
    const targetBeta = mode === 'build' ? 0.0001 : this.playBeta();
    this.betaTransition = { from: this.camera.beta, to: targetBeta, elapsed: 0 };
    // 探索中のカメラ距離はプレイヤーが変えた値を覚えておき、建築モードから戻ったときに戻す
    this.targetZoom = mode === 'build' ? this.config.buildZoom : this.playZoom ?? this.config.zoomDefault;
  }

  /** ズーム（mining 演出などで一時的に変える場合も使う） */
  setZoom(value) {
    this.targetZoom = Math.min(this.config.zoomMax, Math.max(this.config.zoomMin, value)); // 演出でも既定より近づけない（2026-12-03）
  }

  zoomBy(delta) {
    this.targetZoom = Math.min(this.config.zoomMax, Math.max(this.config.zoomMin, this.targetZoom + delta));
    if (this.mode !== 'build') this.playZoom = this.targetZoom;
  }

  /** カメラ距離を倍率で変える（Ctrl+ホイール・ピンチ）。1より大きいと遠ざかる */
  zoomScale(scale) {
    this.zoomBy(this.targetZoom * scale - this.targetZoom);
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
    camera.target.x += (this.followTarget.x - camera.target.x) * followRate;
    camera.target.y += (this.followTarget.y - camera.target.y) * heightRate;
    camera.target.z += (this.followTarget.z - camera.target.z) * followRate;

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
    this.zoom += (this.targetZoom - this.zoom) * (1 - Math.exp(-deltaSeconds * 8));
    const aspect = this.engine.getRenderWidth() / Math.max(1, this.engine.getRenderHeight());
    // 横長画面: 縦方向に zoom ブロック分を映す。縦長画面（スマホ）: 横方向に zoom×0.8 ブロック分を映す
    let halfHeight = this.zoom / 2;
    if (aspect < 1) halfHeight = (this.zoom * 0.8) / 2 / aspect;
    if (this.perspective) {
      // 見ている点で、縦に halfHeight×2 ブロックが映る距離
      camera.radius = halfHeight / Math.tan(camera.fov / 2);
    } else {
      camera.orthoTop = halfHeight;
      camera.orthoBottom = -halfHeight;
      camera.orthoLeft = -halfHeight * aspect;
      camera.orthoRight = halfHeight * aspect;
    }
  }
}
