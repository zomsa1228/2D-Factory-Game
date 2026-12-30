/**
 * distanceBlur.js
 * 遠くの景色だけをぼかす（描画のみ）。霧（worldRenderer.setupFog）と合わせて、短くした描画距離の端を見せない。
 *
 * - Babylon.js の被写界深度（DepthOfFieldEffect、仕様 #673）で描く。標準の使い方では深さのために景色をもう一度描くので、
 *   景色を描いたときの深さをそのまま渡す。
 * - 標準の被写界深度は、焦点より手前もぼける。手前はぼかさないよう、ぼけの量の計算だけ差し替える。
 * - 遠くが映っていないとき（ふだんの見下ろし視点）は、ぼかしを外して写すだけにする。
 * - 手前に重ねる描画グループ（1=目印・プレビュー、2=一人称の手と武器）は、ふつうは描く前に深さを消す。
 *   消すと景色の深さが失われるので、代わりに「いちばん手前のせまい深さの範囲」へ描いて、必ず景色より前に出す。
 * - WebGL2 が無い端末では作らない（霧だけになる）。
 */
const { PostProcess, PassPostProcess, DepthOfFieldEffect, Matrix, Vector3, ThinTexture, Constants } = BABYLON;

/** 手前に重ねるグループが使う深さの範囲。番号が大きいほど手前 */
const OVERLAY_DEPTH = { 1: [0.005, 0.01], 2: [0, 0.005] };

/** 遠くが映るかを調べる、画面の上端の点（横の位置 -1〜1） */
const RAYS = [0, -1, 1, -0.5, 0.5, -0.25, 0.25, -0.75, 0.75];

// レンズの値。ぼける距離に合わせて lensSize だけ変える
const FOCAL_LENGTH = 50;
const F_STOP = 1.4;

/** ぼけの量の計算（標準のシェーダー）の差し込み口へ入れる式。cameraMinMaxZ は x=minZ、y=maxZ-minZ */
const CIRCLE_OF_CONFUSION = {
  // 深さバッファの値を、カメラからの距離の割合（0〜1）へ直す
  '#define CUSTOM_COC_DEPTH': `float nearZ=cameraMinMaxZ.x;float farZ=cameraMinMaxZ.x+cameraMinMaxZ.y;
    depth=(2.0*nearZ*farZ/(farZ+nearZ-(depth*2.0-1.0)*(farZ-nearZ))-nearZ)/(farZ-nearZ);`,
  // 焦点より手前はぼかさない
  '#define CUSTOM_COC_PIXELDISTANCE': 'pixelDistance=max(pixelDistance,focusDistance);',
};

export class DistanceBlur {
  /** この端末で使えるか（深さを読める WebGL2 が要る） */
  static isSupported(engine) {
    return engine.webGLVersion >= 2 && engine.getCaps().depthTextureExtension;
  }

  /**
   * @param {BABYLON.Scene} scene
   * @param {BABYLON.Camera} camera
   * @param {object} options { start, end（ぼけ始める距離、いちばんぼける距離。ブロック）, magnification（覗いている倍率を返す関数）, shift（ぼける距離を遠ざける量を返す関数）, groundTop（地面の高さを返す関数） }
   */
  constructor(scene, camera, options) {
    this.scene = scene;
    this.engine = scene.getEngine();
    this.camera = camera;
    this.options = options;
    this.target = null;
    this.depth = null;
    this.blurring = null;

    PostProcess.RegisterShaderCodeProcessing('Depth of Field', {
      processCodeAfterIncludes: (name, type, code) => Object.entries(CIRCLE_OF_CONFUSION).reduce((text, [mark, formula]) => text.replace(mark, formula), code),
    });
    this.fitTarget();
    this.effect = new DepthOfFieldEffect(scene, this.depth, BABYLON.DepthOfFieldEffectBlurLevel.Low);
    this.effect.focalLength = FOCAL_LENGTH;
    this.effect.fStop = F_STOP;
    this.passes = this.effect._effects; // パイプラインに入れずに付け外しするので、中の処理を直接取り出す
    this.plain = new PassPostProcess('distance_blur_off', 1, null, undefined, this.engine);
    this.passes[0].inputTexture = this.target;
    this.plain.inputTexture = this.target;

    this.update();
    scene.onBeforeRenderObservable.add(() => this.update());
    this.setupOverlayDepth();
  }

  /** 毎フレーム、描き込み先の大きさ・ぼける距離・ぼかしの付け外しを合わせる */
  update() {
    this.fitTarget();
    const { start, end, magnification, shift } = this.options;
    // 望遠で覗いている間は、遠くを見るための操作なのでぼかさない（2倍で完全に切れる）
    const strength = Math.min(1, Math.max(0, 2 - magnification()));
    const focus = (start + shift()) * 1000; // mm
    const full = (end + shift()) * 1000;
    this.effect.focusDistance = focus;
    this.effect.lensSize = strength * (full / (full - focus)) * F_STOP * (focus - FOCAL_LENGTH) / FOCAL_LENGTH;
    this.setBlurring(strength > 0 && this.seesFar(start + shift()));
  }

  /** この距離より遠い景色が画面に映るか。いちばん遠くが映る画面の上端から線を伸ばし、手前で地面に当たるかを見る */
  seesFar(distance) {
    const { camera } = this;
    const eye = camera.globalPosition;
    const toWorld = Matrix.Invert(camera.getViewMatrix());
    const up = Math.tan(camera.fov / 2);
    const side = up * this.engine.getAspectRatio(camera);
    return RAYS.some((x) => {
      const ray = Vector3.TransformNormal(new Vector3(x * side, up, 1), toWorld);
      for (let far = distance; far > 8; far -= 6) {
        if (eye.y + ray.y * far < this.options.groundTop(Math.floor(eye.x + ray.x * far), Math.floor(eye.z + ray.z * far))) return false;
      }
      return true;
    });
  }

  setBlurring(on) {
    if (this.blurring === on) return;
    this.blurring = on;
    for (const pass of [this.plain, ...this.passes]) this.camera.detachPostProcess(pass);
    (on ? this.passes : [this.plain]).forEach((pass, index) => this.camera.attachPostProcess(pass, index));
  }

  /** 景色を描き込む先（色＋読み出せる深さ、MSAA 4倍）を画面の大きさに合わせる */
  fitTarget() {
    const width = this.engine.getRenderWidth(true);
    const height = this.engine.getRenderHeight(true);
    if (this.target?.width === width && this.target.height === height) return;
    this.target?.dispose();
    const target = this.engine.createRenderTargetTexture({ width, height }, {
      generateDepthBuffer: true,
      generateStencilBuffer: true,
      generateMipMaps: false,
      type: Constants.TEXTURETYPE_UNSIGNED_BYTE,
      format: Constants.TEXTUREFORMAT_RGBA,
      samplingMode: Constants.TEXTURE_BILINEAR_SAMPLINGMODE,
    });
    target.createDepthStencilTexture(0, false, true, 1, Constants.TEXTUREFORMAT_DEPTH24_STENCIL8);
    target.setSamples(4);
    target.resolveMSAADepth = true;
    this.target = target;
    this.depth = new ThinTexture(target.depthStencilTexture);
    this.depth.activeCamera = this.camera; // DepthOfFieldEffect が、距離の範囲を知るために読む
    if (!this.effect) return;
    this.effect.depthTexture = this.depth;
    this.passes[0].inputTexture = target;
    this.plain.inputTexture = target;
  }

  /** 手前に重ねるグループを、深さを消さずに景色より前へ描く */
  setupOverlayDepth() {
    const { scene } = this;
    const gl = this.engine._gl; // Babylon.js に深さの範囲を変える API が無いので直接呼ぶ
    const isOverlay = (info) => info.camera === this.camera && info.renderingManager === scene.renderingManager && OVERLAY_DEPTH[info.renderingGroupId];
    for (const id of Object.keys(OVERLAY_DEPTH)) scene.setRenderingAutoClearDepthStencil(Number(id), false);
    scene.onBeforeRenderingGroupObservable.add((info) => {
      const range = isOverlay(info);
      if (range) gl.depthRange(range[0], range[1]);
    });
    scene.onAfterRenderingGroupObservable.add((info) => {
      if (isOverlay(info)) gl.depthRange(0, 1);
    });
  }
}
