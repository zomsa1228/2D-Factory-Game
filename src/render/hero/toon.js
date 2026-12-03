/**
 * toon.js — 主人公のアニメ塗り（skills/anime-character/lib/toonMaterials.js をゲーム用にまとめたもの）。
 *
 * - 1つのトゥーン材質で 服・肌・髪・金属 を塗り分ける（頂点属性 shadeKind: 0=服 1=肌 2=髪 3=金属）。
 *   部位ごとに材質を分けないので、ドローコールが体の部品の数だけで済む（スマホ向け）。
 * - 頂点カラー: RGB = 色、A = 影のなりやすさ（0.5 標準 / 0 常に影 / 1 影にならない）
 * - 輪郭線: 背面法線押し出し。画面上で一定の太さ、近づいても太くなりすぎない上限つき。
 * - 目・眉・口は unlit（陰で暗くならない）。重なり順は zOffset。
 * - ShaderMaterial はシーンの画像処理（コントラスト・露出）を通らないので、最後に同じ程度の補正を掛ける。
 */

const S = () => BABYLON.Effect.ShadersStore;

function registerShaders() {
  if (S().heroToonVertexShader) return;
  S().heroToonVertexShader = `
precision highp float;
attribute vec3 position;
attribute vec3 normal;
attribute vec4 color;
attribute float shadeKind;
uniform mat4 world;
uniform mat4 worldViewProjection;
varying vec3 vNormalW;
varying vec3 vPosW;
varying vec4 vColor;
varying float vKind;
void main() {
  vec4 p = world * vec4(position, 1.0);
  vPosW = p.xyz;
  vNormalW = normalize(mat3(world) * normal);
  vColor = color;
  vKind = shadeKind;
  gl_Position = worldViewProjection * vec4(position, 1.0);
}`;
  S().heroToonFragmentShader = `
precision highp float;
varying vec3 vNormalW;
varying vec3 vPosW;
varying vec4 vColor;
varying float vKind;
uniform vec3 uLightDir;
uniform vec3 uCameraPos;
uniform float uThreshold;
uniform float uSoftness;
uniform float uExposure;
void main() {
  vec3 n = normalize(vNormalW);
  if (!gl_FrontFacing) n = -n;
  vec3 v = normalize(uCameraPos - vPosW);
  float k = floor(vKind + 0.5);
  // 種類ごとの影の色味・底上げ・縁の光
  vec3 tint = vec3(0.78, 0.74, 0.84);
  float ambient = 0.24;
  float rimStrength = 0.22;
  if (k == 1.0) { tint = vec3(0.97, 0.84, 0.83); ambient = 0.32; rimStrength = 0.2; }
  else if (k == 2.0) { tint = vec3(0.8, 0.72, 0.8); ambient = 0.26; rimStrength = 0.28; }
  else if (k == 3.0) { tint = vec3(0.62, 0.58, 0.7); ambient = 0.3; rimStrength = 0.45; }
  float ndl = dot(n, uLightDir);
  float th = uThreshold + (0.5 - vColor.a) * 2.2;
  float lit = smoothstep(th - uSoftness, th + uSoftness, ndl);
  vec3 base = vColor.rgb;
  vec3 col = mix(base * tint, base, lit);
  col = max(col, base * ambient);
  float rim = pow(1.0 - clamp(dot(n, v), 0.0, 1.0), 4.0);
  col += vec3(1.0, 0.95, 0.92) * rim * rimStrength * (0.35 + 0.65 * lit);
  if (k == 2.0) {
    // 天使の輪（髪の上側に出るハイライトの帯）
    float ny = dot(n, normalize(vec3(0.0, 1.0, 0.0) + v * 0.35));
    float band = smoothstep(0.56, 0.62, ny) * (1.0 - smoothstep(0.71, 0.78, ny));
    col += base * 0.38 * band * (0.4 + 0.6 * lit) * step(0.2, vColor.a);
  } else if (k == 3.0) {
    // 金属: 光の当たる側に小さな強い照り返し
    vec3 h = normalize(uLightDir + v);
    col += vec3(1.0, 0.94, 0.8) * smoothstep(0.86, 0.9, dot(n, h)) * 0.55;
  }
  col = (col - 0.5) * 1.08 + 0.5;
  gl_FragColor = vec4(col * uExposure, 1.0);
}`;
  S().heroOutlineVertexShader = `
precision highp float;
attribute vec3 position;
attribute vec3 outlineNormal;
attribute float outlineWidth;
attribute vec4 color;
uniform mat4 world;
uniform mat4 view;
uniform mat4 projection;
uniform vec2 uResolution;
uniform float uWidthPx;
uniform float uMaxWorld;
varying vec4 vColor;
void main() {
  vec4 viewPos = view * world * vec4(position, 1.0);
  vec3 nView = normalize(mat3(view) * mat3(world) * outlineNormal);
  vec4 clip = projection * viewPos;
  vec2 dir = (projection * vec4(nView, 0.0)).xy * uResolution;
  float dl = length(dir);
  dir = dl > 1e-5 ? dir / dl : vec2(0.0);
  vec2 offset = dir * (uWidthPx * outlineWidth * 2.0) / uResolution * clip.w;
  float maxOff = uMaxWorld * projection[1][1];
  offset = clamp(offset, -vec2(maxOff), vec2(maxOff));
  clip.xy += offset;
  clip.z += 0.0004 * clip.w;
  gl_Position = clip;
  vColor = color;
}`;
  S().heroOutlineFragmentShader = `
precision highp float;
uniform vec3 uLineColor;
varying vec4 vColor;
void main() { gl_FragColor = vec4(mix(uLineColor, vColor.rgb * 0.35, 0.3), 1.0); }`;
  S().heroUnlitVertexShader = `
precision highp float;
attribute vec3 position;
attribute vec4 color;
uniform mat4 worldViewProjection;
varying vec4 vColor;
void main() { vColor = color; gl_Position = worldViewProjection * vec4(position, 1.0); }`;
  S().heroUnlitFragmentShader = `
precision highp float;
varying vec4 vColor;
uniform float uBrightness;
void main() { gl_FragColor = vec4(vColor.rgb * uBrightness, 1.0); }`;
}

/** キャラ専用のライト（シーンの太陽とほぼ同じ向き: 左手前の上から） */
export const HERO_LIGHT = new BABYLON.Vector3(-0.42, 0.78, -0.46).normalize();

const cache = new WeakMap();

/** 主人公のトゥーン材質・輪郭線材質・unlit 材質（シーンごとに1組） */
export function heroMaterials(scene) {
  if (cache.has(scene)) return cache.get(scene);
  registerShaders();
  const toon = new BABYLON.ShaderMaterial('hero_toon', scene, { vertex: 'heroToon', fragment: 'heroToon' }, {
    attributes: ['position', 'normal', 'color', 'shadeKind'],
    uniforms: ['world', 'worldViewProjection', 'uLightDir', 'uCameraPos', 'uThreshold', 'uSoftness', 'uExposure'],
  });
  toon.setVector3('uLightDir', HERO_LIGHT);
  toon.setFloat('uThreshold', 0.05);
  toon.setFloat('uSoftness', 0.03);
  toon.setFloat('uExposure', 1.04);
  toon.onBindObservable.add(() => {
    const cam = scene.activeCamera;
    if (cam) toon.getEffect().setVector3('uCameraPos', cam.globalPosition);
  });
  // 両面（髪の房・布の裏が見えても塗りが破綻しないように）
  toon.backFaceCulling = false;

  const outline = (name, widthPx, color) => {
    const mat = new BABYLON.ShaderMaterial(name, scene, { vertex: 'heroOutline', fragment: 'heroOutline' }, {
      attributes: ['position', 'outlineNormal', 'outlineWidth', 'color'],
      uniforms: ['world', 'view', 'projection', 'uResolution', 'uWidthPx', 'uMaxWorld', 'uLineColor'],
    });
    mat.backFaceCulling = true;
    mat.cullBackFaces = false; // 表を消して裏だけ描く
    mat.setFloat('uWidthPx', widthPx);
    mat.setFloat('uMaxWorld', 0.006);
    mat.setColor3('uLineColor', color);
    mat.onBindObservable.add(() => {
      const engine = scene.getEngine();
      mat.getEffect().setFloat2('uResolution', engine.getRenderWidth(), engine.getRenderHeight());
    });
    return mat;
  };
  const unlit = (name, zOffset, brightness = 1) => {
    const mat = new BABYLON.ShaderMaterial(name, scene, { vertex: 'heroUnlit', fragment: 'heroUnlit' }, {
      attributes: ['position', 'color'],
      uniforms: ['worldViewProjection', 'uBrightness'],
    });
    mat.setFloat('uBrightness', brightness);
    mat.zOffset = zOffset;
    mat.backFaceCulling = false;
    return mat;
  };
  const set = {
    toon,
    line: outline('hero_line', 1.3, new BABYLON.Color3(0.2, 0.12, 0.12)),
    lineSkin: outline('hero_line_skin', 1.1, new BABYLON.Color3(0.36, 0.2, 0.2)),
    sclera: unlit('hero_sclera', -1),
    iris: unlit('hero_iris', -2),
    lids: unlit('hero_lids', -3),
    highlight: unlit('hero_highlight', -4),
  };
  cache.set(scene, set);
  return set;
}

/** 輪郭線の複製（同じジオメトリを共有するので、頂点を動かすと線も一緒に動く） */
export function addOutline(mesh, material) {
  const hull = mesh.clone(`${mesh.name}_outline`, mesh.parent, true, false);
  hull.material = material;
  hull.isPickable = false;
  hull.metadata = { ...(hull.metadata ?? {}), noShadow: true };
  return hull;
}
