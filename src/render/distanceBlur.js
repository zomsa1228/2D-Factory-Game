/**
 * distanceBlur.js
 * 遠くの景色だけをぼかす（描画のみ）。霧（worldRenderer.setupFog）と合わせて、短くした描画距離の端を見せない。
 *
 * - Babylon.js の PostProcess 1回だけで描く。景色を描いたときの深さをそのまま読むので、景色をもう一度描き直さない。
 * - 近くの画素は元の色をそのまま返す（ぼかしの計算をするのは遠くの画素だけ）。
 * - 手前に重ねる描画グループ（1=目印・プレビュー、2=一人称の手と武器）は、ふつうは描く前に深さを消す。
 *   消すと景色の深さが失われるので、代わりに「いちばん手前のせまい深さの範囲」へ描いて、必ず景色より前に出す。
 * - WebGL2 が無い端末では作らない（霧だけになる）。
 */
const { PostProcess, Effect, ThinTexture, Constants } = BABYLON;

const TAPS = 12;
/** 手前に重ねるグループが使う深さの範囲。番号が大きいほど手前 */
const OVERLAY_DEPTH = { 1: [0.005, 0.01], 2: [0, 0.005] };

const FRAGMENT = `
varying vec2 vUV;
uniform sampler2D textureSampler;
uniform highp sampler2D depthSampler;
uniform vec2 cameraRange; // カメラの minZ, maxZ
uniform vec2 blurRange;   // ぼけ始める距離、いちばんぼける距離
uniform vec2 radius;      // いちばんぼけた所の半径（画面に対する割合）
uniform vec2 taps[${TAPS}];

float viewDistance(vec2 uv) {
  float depth = texture2D(depthSampler, uv).r * 2.0 - 1.0;
  return 2.0 * cameraRange.x * cameraRange.y / (cameraRange.y + cameraRange.x - depth * (cameraRange.y - cameraRange.x));
}

void main(void) {
  vec4 sharp = texture2D(textureSampler, vUV);
  float amount = smoothstep(blurRange.x, blurRange.y, viewDistance(vUV));
  if (amount <= 0.0 || radius.x <= 0.0) {
    gl_FragColor = vec4(sharp.rgb, 1.0);
    return;
  }
  vec3 color = sharp.rgb;
  float total = 1.0;
  for (int i = 0; i < ${TAPS}; i++) {
    vec2 uv = vUV + taps[i] * radius * amount;
    // 近くの物の色を遠くの景色へにじませない
    float weight = step(blurRange.x, viewDistance(uv));
    color += texture2D(textureSampler, uv).rgb * weight;
    total += weight;
  }
  gl_FragColor = vec4(color / total, 1.0);
}`;

export class DistanceBlur {
  /** この端末で使えるか（深さを読める WebGL2 が要る） */
  static isSupported(engine) {
    return engine.webGLVersion >= 2 && engine.getCaps().depthTextureExtension;
  }

  /**
   * @param {BABYLON.Scene} scene
   * @param {BABYLON.Camera} camera
   * @param {object} options { start, end（ブロック）, pixels（ぼけの半径、画面の px）, magnification（覗いている倍率を返す関数）, shift（ぼける距離を遠ざける量を返す関数） }
   */
  constructor(scene, camera, { start, end, pixels, magnification, shift }) {
    this.scene = scene;
    this.engine = scene.getEngine();
    this.camera = camera;
    this.target = null;
    this.depth = null;

    Effect.ShadersStore.distanceBlurFragmentShader = FRAGMENT;
    const taps = [];
    for (let i = 0; i < TAPS; i += 1) {
      const angle = i * 2.39996; // 黄金角。円の中に均等に散らす
      const r = Math.sqrt((i + 0.5) / TAPS);
      taps.push(Math.cos(angle) * r, Math.sin(angle) * r);
    }
    this.pass = new PostProcess('distance_blur', 'distanceBlur', ['cameraRange', 'blurRange', 'radius', 'taps'], ['depthSampler'], 1, camera);
    this.pass.onApplyObservable.add((effect) => {
      const { width, height } = this.target;
      // 望遠で覗いている間は、遠くを見るための操作なのでぼかさない（2倍で完全に切れる）
      const strength = Math.min(1, Math.max(0, 2 - magnification()));
      const radius = (pixels * strength) / this.engine.getHardwareScalingLevel();
      effect.setTexture('depthSampler', this.depth);
      effect.setFloat2('cameraRange', camera.minZ, camera.maxZ);
      effect.setFloat2('blurRange', start + shift(), end + shift());
      effect.setFloat2('radius', radius / width, radius / height);
      effect.setArray2('taps', taps);
    });

    this.fitTarget();
    scene.onBeforeRenderObservable.add(() => this.fitTarget());
    this.setupOverlayDepth();
  }

  /** 景色を描き込む先（色＋読み出せる深さ、MSAA 4倍）を画面の大きさに合わせる */
  fitTarget() {
    const width = this.engine.getRenderWidth(true);
    const height = this.engine.getRenderHeight(true);
    if (this.target?.width === width && this.target.height === height) return;
    this.target?.dispose();
    const target = this.engine.createRenderTargetTexture({ width, height }, {
      generateDepthBuffer: true,
      generateStencilBuffer: false,
      generateMipMaps: false,
      type: Constants.TEXTURETYPE_UNSIGNED_BYTE,
      format: Constants.TEXTUREFORMAT_RGBA,
      samplingMode: Constants.TEXTURE_BILINEAR_SAMPLINGMODE,
    });
    target.createDepthStencilTexture(0, false, false, 1, Constants.TEXTUREFORMAT_DEPTH24);
    target.setSamples(4);
    target.resolveMSAADepth = true;
    this.target = target;
    this.depth = new ThinTexture(target.depthStencilTexture);
    this.pass.inputTexture = target;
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
