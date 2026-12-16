/**
 * 遠くの資源（木・岩・鉱床・液体の湧き出し口）を八面体インポスターで描く（2026-12-04）。
 *
 * しくみ:
 * - 起動時に、元の3Dモデルを上半球の 8×8＝64方向から撮って、色と法線の画像（アトラス）を作る。
 *   方向の並べ方は「半八面体」: 真上が中心、地平線が四角の縁になる。
 * - 遠くの1本は、カメラを向いた四角い板（三角形2枚）にする。板の中で、カメラの向きに近い3枚の写真を
 *   重みつきで混ぜ、写真ごとに「撮った面」へ投影し直した位置を読む（向きが変わってもずれない）。
 * - 法線も画像から読むので、太陽・空の光・霧・色調補正は3Dモデルと同じ StandardMaterial の計算になる
 *   （MaterialPluginBase で板の形と色・法線だけ差し替える）。
 * - 全種類を1つの thin instance メッシュにまとめるので、遠景の資源は全部で1回の描画になる。
 * - 影は落とさない・受けない（影の範囲より外だけをインポスターにする）。設備には使わない（ユーザー指示）。
 */
const { Mesh, VertexData, ShaderMaterial, RenderTargetTexture, FreeCamera, Camera, Vector3, Color4, StandardMaterial, Color3, Constants } = BABYLON;

const GRID = 8; // 1種類あたりの方向の数（GRID×GRID）
const FILL = 0.94; // 写真の枠に対するモデルの大きさ（縁ににじまないよう少し小さく）
const BAKE_LAYER = 0x10000000; // 撮影用のメッシュはふだんのカメラに映さない

const BAKE_VERTEX = `
precision highp float;
attribute vec3 position;
attribute vec3 normal;
attribute vec4 color;
#ifdef CUTOUT
attribute vec2 uv;
varying vec2 vUV;
#endif
#include<instancesDeclaration>
uniform mat4 viewProjection;
varying vec3 vN;
varying vec3 vC;
void main(void) {
#include<instancesVertex>
  gl_Position = viewProjection * finalWorld * vec4(position, 1.0);
  vN = normal;
  vC = color.rgb;
#ifdef CUTOUT
  vUV = uv;
#endif
}`;
// 素材サイトのモデル（葉・草の切り抜き）用: アトラスの不透明度で穴を開け、色はアトラス × 頂点色
const CUTOUT_HEAD = `
#ifdef CUTOUT
uniform sampler2D cutout;
varying vec2 vUV;
#endif`;
const CUTOUT_TEST = `
#ifdef CUTOUT
  vec4 cut = texture2D(cutout, vUV);
  if (cut.a < 0.45) discard;
#endif`;
const BAKE_ALBEDO = `
precision highp float;
varying vec3 vN;
varying vec3 vC;
${CUTOUT_HEAD}
void main(void) {
${CUTOUT_TEST}
  vec3 c = vC;
#ifdef CUTOUT
  c *= cut.rgb;
#endif
  gl_FragColor = vec4(c, 1.0);
}`;
const BAKE_NORMAL = `
precision highp float;
varying vec3 vN;
varying vec3 vC;
${CUTOUT_HEAD}
void main(void) {
${CUTOUT_TEST}
  vec3 n = normalize(vN);
  gl_FragColor = vec4(n * 0.5 + 0.5, 1.0);
}`;

/** 格子の点 (i, j) の方向（半八面体）。シェーダーの impDir と同じ式 */
function gridDirection(i, j) {
  const ex = (i / (GRID - 1)) * 2 - 1;
  const ey = (j / (GRID - 1)) * 2 - 1;
  const px = (ex + ey) * 0.5;
  const pz = (ex - ey) * 0.5;
  const py = 1 - Math.abs(px) - Math.abs(pz);
  return new Vector3(px, Math.max(0, py), pz).normalize();
}

/** 写真の横・縦の向き（シェーダーの impBasis と同じ式）。真上だけは横を +X に決める */
function frameBasis(d) {
  let t = Vector3.Cross(d, Vector3.Up());
  if (t.lengthSquared() < 1e-6) t = new Vector3(1, 0, 0);
  t.normalize();
  const b = Vector3.Cross(d.scale(-1), t).normalize();
  return { t, b };
}

class ImpostorPlugin extends BABYLON.MaterialPluginBase {
  constructor(material, system) {
    super(material, 'Impostor', 200, { IMPOSTOR: false });
    this.system = system;
    this._enable(true);
  }

  prepareDefines(defines) { defines.IMPOSTOR = true; }

  getClassName() { return 'ImpostorPlugin'; }

  getAttributes(attributes) { attributes.push('impA', 'impB'); }

  getSamplers(samplers) { samplers.push('impAlbedo', 'impNormal'); }

  getUniforms() {
    return {
      ubo: [
        { name: 'impCam', size: 3, type: 'vec3' },
        { name: 'impAtlas', size: 4, type: 'vec4' },
      ],
      vertex: 'uniform vec3 impCam;\nuniform vec4 impAtlas;',
      fragment: 'uniform vec4 impAtlas;',
    };
  }

  bindForSubMesh(uniformBuffer) {
    const cam = this.system.scene.activeCamera;
    if (cam) uniformBuffer.updateFloat3('impCam', cam.globalPosition.x, cam.globalPosition.y, cam.globalPosition.z);
    const tiles = this.system.tilesPerSide;
    uniformBuffer.updateFloat4('impAtlas', GRID, 1 / tiles, FILL, 0.5 / this.system.frameSize);
    uniformBuffer.setTexture('impAlbedo', this.system.albedo);
    uniformBuffer.setTexture('impNormal', this.system.normal);
  }

  getCustomCode(shaderType) {
    if (shaderType === 'vertex') {
      return {
        CUSTOM_VERTEX_DEFINITIONS: `
attribute vec4 impA; // 種類の区画 (x, y)、半径、未使用
attribute vec4 impB; // モデル中心（元の座標）
varying vec4 vImpUV01;
varying vec4 vImpUV2Rot;
varying vec4 vImpT01;
varying vec4 vImpT2Az;
varying vec3 vImpW;
vec3 impDir(vec2 c) {
  vec2 e = c / (impAtlas.x - 1.0) * 2.0 - 1.0;
  vec3 p = vec3((e.x + e.y) * 0.5, 0.0, (e.x - e.y) * 0.5);
  p.y = max(0.0, 1.0 - abs(p.x) - abs(p.z));
  return normalize(p);
}
vec2 impProject(vec3 P, vec3 V, vec2 c) {
  vec3 d = impDir(c);
  vec3 t = cross(d, vec3(0.0, 1.0, 0.0));
  t = dot(t, t) < 1e-6 ? vec3(1.0, 0.0, 0.0) : normalize(t);
  vec3 b = normalize(cross(-d, t));
  // 見ている向き V に沿って、写真を撮った面（d に垂直で中心を通る）まで進めた点
  vec3 Q = P - V * (dot(P, d) / max(dot(V, d), 0.25));
  return vec2(dot(Q, t), dot(Q, b));
}`,
        CUSTOM_VERTEX_UPDATE_WORLDPOS: `
{
  vec3 ax = finalWorld[0].xyz;
  vec3 ay = finalWorld[1].xyz;
  vec3 az = finalWorld[2].xyz;
  float s2 = dot(ax, ax);
  float s = sqrt(s2);
  float R = impA.z;
  vec3 cW = finalWorld[3].xyz + ax * impB.x + ay * impB.y + az * impB.z;
  vec3 V = normalize(impCam - cW);
  vec3 up0 = abs(V.y) > 0.999 ? vec3(0.0, 0.0, 1.0) : vec3(0.0, 1.0, 0.0);
  vec3 bR = normalize(cross(up0, V));
  vec3 bU = cross(V, bR);
  vec3 offW = (bR * position.x + bU * position.y) * R * s;
  worldPos = vec4(cW + offW, 1.0);
  vPositionW = worldPos.xyz;
  // 元のモデルの座標での見る向きと板の点
  vec3 Vl = vec3(dot(V, ax), dot(V, ay), dot(V, az));
  Vl.y = max(Vl.y, 0.0);
  Vl = normalize(Vl + vec3(0.0, 1e-4, 0.0));
  vec3 P = vec3(dot(offW, ax), dot(offW, ay), dot(offW, az)) / s2;
  // 格子のどこか → 近い3枚と重み
  vec3 dn = Vl / (abs(Vl.x) + abs(Vl.y) + abs(Vl.z));
  vec2 g = (vec2(dn.x + dn.z, dn.x - dn.z) * 0.5 + 0.5) * (impAtlas.x - 1.0);
  vec2 base = min(floor(g), vec2(impAtlas.x - 2.0));
  vec2 f = g - base;
  vec2 c0; vec2 c1 = base + vec2(1.0, 0.0); vec2 c2 = base + vec2(0.0, 1.0);
  if (f.x + f.y < 1.0) { c0 = base; vImpW = vec3(1.0 - f.x - f.y, f.x, f.y); }
  else { c0 = base + vec2(1.0); vImpW = vec3(f.x + f.y - 1.0, 1.0 - f.y, 1.0 - f.x); }
  float k = impAtlas.z / R * 0.5;
  vImpUV01 = vec4(impProject(P, Vl, c0) * k + 0.5, impProject(P, Vl, c1) * k + 0.5);
  vec2 blockOrigin = impA.xy * impAtlas.x;
  vImpT01 = vec4((blockOrigin + c0) * impAtlas.y, (blockOrigin + c1) * impAtlas.y);
  vImpT2Az.xy = (blockOrigin + c2) * impAtlas.y;
  vImpUV2Rot = vec4(impProject(P, Vl, c2) * k + 0.5, ax.xz / s);
  vImpT2Az.zw = az.xz / s;
}`,
      };
    }
    if (shaderType === 'fragment') {
      return {
        CUSTOM_FRAGMENT_DEFINITIONS: `
uniform sampler2D impAlbedo;
uniform sampler2D impNormal;
varying vec4 vImpUV01;
varying vec4 vImpUV2Rot;
varying vec4 vImpT01;
varying vec4 vImpT2Az;
varying vec3 vImpW;
vec2 impAtlasUV(vec2 local, vec2 tile) {
  return tile + clamp(local, impAtlas.w, 1.0 - impAtlas.w) * impAtlas.y;
}`,
        CUSTOM_FRAGMENT_UPDATE_DIFFUSE: `
{
  vec2 u0 = impAtlasUV(vImpUV01.xy, vImpT01.xy);
  vec2 u1 = impAtlasUV(vImpUV01.zw, vImpT01.zw);
  vec2 u2 = impAtlasUV(vImpUV2Rot.xy, vImpT2Az.xy);
  // 透明な所は (0,0,0,0) なので、読んだ色は「不透明度を掛けた色」。不透明度の合計で割って戻す
  vec4 a = texture2D(impAlbedo, u0) * vImpW.x + texture2D(impAlbedo, u1) * vImpW.y + texture2D(impAlbedo, u2) * vImpW.z;
  // 遠くて小さい（縮小画像を読む）ほど不透明度が薄まって消えるので、縮小の段数に応じて濃くする
  vec2 texel = vImpUV01.xy * (0.5 / impAtlas.w);
  float lod = max(0.0, 0.5 * log2(max(dot(dFdx(texel), dFdx(texel)), dot(dFdy(texel), dFdy(texel)))));
  if (a.a * (1.0 + lod * 0.45) < 0.5) discard;
  vec4 n = texture2D(impNormal, u0) * vImpW.x + texture2D(impNormal, u1) * vImpW.y + texture2D(impNormal, u2) * vImpW.z;
  baseColor.rgb = a.rgb / a.a;
  vec3 nl = normalize(n.rgb / max(n.a, 1e-3) * 2.0 - 1.0);
  normalW = normalize(vec3(nl.x * vImpUV2Rot.z + nl.z * vImpT2Az.z, nl.y, nl.x * vImpUV2Rot.w + nl.z * vImpT2Az.w));
}`,
      };
    }
    return null;
  }
}

export class ImpostorSystem {
  /**
   * @param {BABYLON.Scene} scene
   * @param {{ key: string, mesh: BABYLON.Mesh }[]} sources 撮る元のモデル（頂点カラー・法線つき、1メッシュ）
   * @param {{ frameSize?: number }} options
   */
  constructor(scene, sources, { frameSize = 64 } = {}) {
    this.scene = scene;
    this.frameSize = frameSize;
    this.protos = [];
    this.byKey = new Map();
    this.tilesPerSide = 0;
    this.ready = false;
    this.capacity = 0;
    this.count = 0;
    this.matrices = new Float32Array(16);
    this.dataA = new Float32Array(4);
    this.dataB = new Float32Array(4);

    const blocksPerSide = Math.max(1, Math.ceil(Math.sqrt(sources.length)));
    this.blocksPerSide = blocksPerSide;
    this.tilesPerSide = blocksPerSide * GRID;
    sources.forEach((source, index) => {
      // 大きさは頂点から求める（元のメッシュは thin instance を持つので当たり箱は使えない）
      const positions = source.mesh.getVerticesData('position');
      const min = new Vector3(Infinity, Infinity, Infinity);
      const max = new Vector3(-Infinity, -Infinity, -Infinity);
      for (let i = 0; i < positions.length; i += 3) {
        min.minimizeInPlaceFromFloats(positions[i], positions[i + 1], positions[i + 2]);
        max.maximizeInPlaceFromFloats(positions[i], positions[i + 1], positions[i + 2]);
      }
      const center = min.add(max).scale(0.5);
      let r2 = 0;
      for (let i = 0; i < positions.length; i += 3) {
        const dx = positions[i] - center.x;
        const dy = positions[i + 1] - center.y;
        const dz = positions[i + 2] - center.z;
        r2 = Math.max(r2, dx * dx + dy * dy + dz * dz);
      }
      const proto = { key: source.key, index, bx: index % blocksPerSide, by: Math.floor(index / blocksPerSide), center, radius: Math.sqrt(r2) };
      this.protos.push(proto);
      this.byKey.set(source.key, proto);
    });

    // 描く板（-1〜1 の四角）。形はシェーダーで作る
    const mesh = new Mesh('resource_impostors', scene);
    const vd = new VertexData();
    vd.positions = [-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0];
    vd.normals = [0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1];
    vd.indices = [0, 1, 2, 0, 2, 3];
    vd.applyToMesh(mesh);
    mesh.isPickable = false;
    mesh.alwaysSelectAsActiveMesh = true; // 画面に入るかは CPU 側で1本ずつ判定済み
    mesh.doNotSyncBoundingInfo = true;
    mesh.isVisible = false;
    const material = new StandardMaterial('resource_impostor_mat', scene);
    // 3Dモデルの vertexColorMaterial と同じ値（光り方をそろえる）
    material.diffuseColor = Color3.White();
    material.specularColor = new Color3(0.08, 0.08, 0.08);
    material.specularPower = 24;
    material.backFaceCulling = false;
    this.plugin = new ImpostorPlugin(material, this);
    mesh.material = material;
    mesh.thinInstanceSetBuffer('matrix', new Float32Array(16), 16, false);
    mesh.thinInstanceSetBuffer('impA', new Float32Array(4), 4, false);
    mesh.thinInstanceSetBuffer('impB', new Float32Array(4), 4, false);
    mesh.thinInstanceCount = 0;
    this.mesh = mesh;
    this.material = material;

    this.bake(sources);
  }

  /** 64方向の写真を撮ってアトラスにする（色・法線の2枚。1回ずつの描画で全種類を撮る） */
  bake(sources) {
    const scene = this.scene;
    const size = this.tilesPerSide * this.frameSize;
    const half = this.tilesPerSide; // 1枚の写真 = 2 単位
    const camera = new FreeCamera('impostor_bake_cam', new Vector3(0, 0, -50), scene, false);
    camera.setTarget(new Vector3(0, 0, 0));
    camera.mode = Camera.ORTHOGRAPHIC_CAMERA;
    camera.orthoLeft = -half;
    camera.orthoRight = half;
    camera.orthoBottom = -half;
    camera.orthoTop = half;
    camera.minZ = 0.1;
    camera.maxZ = 100;
    camera.layerMask = BAKE_LAYER;
    // 撮影用のカメラはシーンに入れたままにする（外すと何も写らない）。ふだんの画面には使わない（第4引数 false）

    const makeMaterial = (name, fragment, cutout = null) => {
      const material = new ShaderMaterial(name, scene, { vertexSource: BAKE_VERTEX, fragmentSource: fragment }, {
        attributes: cutout ? ['position', 'normal', 'color', 'uv'] : ['position', 'normal', 'color'],
        uniforms: ['world', 'viewProjection'],
        samplers: cutout ? ['cutout'] : [],
        defines: cutout ? ['#define CUTOUT'] : [],
      });
      if (cutout) material.setTexture('cutout', cutout);
      material.backFaceCulling = !cutout; // 葉・草の板は両面
      return material;
    };
    const albedoMat = makeMaterial('impostor_bake_albedo', BAKE_ALBEDO);
    const normalMat = makeMaterial('impostor_bake_normal', BAKE_NORMAL);
    // 切り抜きのあるモデル（素材サイトの木など）はアトラスごとに専用の材質
    const cutoutMats = new Map(); // texture → { albedo, normal }
    const materialsFor = (source) => {
      const texture = source.metadata?.siteMasked ? source.material?.diffuseTexture : null;
      if (!texture) return { albedo: albedoMat, normal: normalMat };
      if (!cutoutMats.has(texture)) cutoutMats.set(texture, { albedo: makeMaterial('impostor_bake_albedo_cut', BAKE_ALBEDO, texture), normal: makeMaterial('impostor_bake_normal_cut', BAKE_NORMAL, texture) });
      return cutoutMats.get(texture);
    };
    const bakeMaterials = new Map(); // bake mesh → { albedo, normal }

    const bakeMeshes = [];
    for (const proto of this.protos) {
      const source = sources[proto.index].mesh;
      const copy = new Mesh(`impostor_bake_${proto.key}`, scene);
      const data = VertexData.ExtractFromMesh(source, true, true);
      if (!data.colors) {
        const n = data.positions.length / 3;
        data.colors = new Float32Array(n * 4).fill(1);
      }
      data.applyToMesh(copy);
      copy.layerMask = BAKE_LAYER;
      copy.isPickable = false;
      copy.alwaysSelectAsActiveMesh = true;
      const matrices = new Float32Array(GRID * GRID * 16);
      const scale = FILL / proto.radius;
      const c = proto.center;
      let n = 0;
      for (let j = 0; j < GRID; j += 1) {
        for (let i = 0; i < GRID; i += 1) {
          const d = gridDirection(i, j);
          const { t, b } = frameBasis(d);
          const f = d.scale(-1); // 写真のカメラの前向き
          // 元の点 v → 写真の中の (v-c)·t, (v-c)·b, (v-c)·f を、格子の位置へ
          const tileX = (proto.bx * GRID + i + 0.5) * 2 - half;
          const tileY = (proto.by * GRID + j + 0.5) * 2 - half;
          const m = matrices.subarray(n * 16, n * 16 + 16);
          m[0] = t.x * scale; m[1] = b.x * scale; m[2] = f.x * scale; m[3] = 0;
          m[4] = t.y * scale; m[5] = b.y * scale; m[6] = f.y * scale; m[7] = 0;
          m[8] = t.z * scale; m[9] = b.z * scale; m[10] = f.z * scale; m[11] = 0;
          m[12] = tileX - scale * Vector3.Dot(t, c);
          m[13] = tileY - scale * Vector3.Dot(b, c);
          m[14] = -scale * Vector3.Dot(f, c);
          m[15] = 1;
          n += 1;
        }
      }
      copy.thinInstanceSetBuffer('matrix', matrices, 16, true);
      copy.thinInstanceRefreshBoundingInfo(false);
      bakeMaterials.set(copy, materialsFor(source));
      bakeMeshes.push(copy);
    }

    const makeTarget = (name, kind) => {
      const rtt = new RenderTargetTexture(name, { width: size, height: size }, scene, {
        generateMipMaps: true,
        type: Constants.TEXTURETYPE_UNSIGNED_BYTE,
        samplingMode: Constants.TEXTURE_TRILINEAR_SAMPLINGMODE,
      });
      rtt.activeCamera = camera;
      rtt.renderList = bakeMeshes;
      rtt.clearColor = new Color4(0, 0, 0, 0);
      rtt.refreshRate = RenderTargetTexture.REFRESHRATE_RENDER_ONCE;
      rtt.renderParticles = false;
      rtt.renderSprites = false;
      for (const mesh of bakeMeshes) rtt.setMaterialForRendering(mesh, bakeMaterials.get(mesh)[kind]);
      rtt.wrapU = Constants.TEXTURE_CLAMP_ADDRESSMODE;
      rtt.wrapV = Constants.TEXTURE_CLAMP_ADDRESSMODE;
      rtt.anisotropicFilteringLevel = 1;
      return rtt;
    };
    this.albedo = makeTarget('impostor_albedo', 'albedo');
    this.normal = makeTarget('impostor_normal', 'normal');

    // 材質の準備ができてから1回だけ撮る（できる前に撮ると空の画像になる）
    let tries = 0;
    const observer = scene.onBeforeRenderObservable.add(() => {
      tries += 1;
      const ready = this.albedo.isReadyForRendering() && this.normal.isReadyForRendering()
        && bakeMeshes.every((mesh) => bakeMaterials.get(mesh).albedo.isReady(mesh, true) && bakeMaterials.get(mesh).normal.isReady(mesh, true))
        && [...cutoutMats.keys()].every((texture) => texture.isReady());
      if (!ready && tries < 600) return;
      scene.onBeforeRenderObservable.remove(observer);
      this.albedo.render(false);
      this.normal.render(false);
      if (window.__impostorDebug) { window.__impostorDebug = { bakeMeshes, camera, albedoMat, normalMat, tries }; return; }
      for (const mesh of bakeMeshes) mesh.dispose(false, false);
      albedoMat.dispose();
      normalMat.dispose();
      for (const mats of cutoutMats.values()) { mats.albedo.dispose(); mats.normal.dispose(); }
      camera.dispose();
      this.albedo.renderList = [];
      this.normal.renderList = [];
      this.ready = true;
      this.onReady?.();
    });
  }

  protoIndex(key) {
    return this.byKey.get(key)?.index ?? -1;
  }

  begin() {
    this.count = 0;
  }

  ensure(n) {
    if (n <= this.capacity) return;
    const capacity = Math.max(256, Math.ceil(n * 1.5));
    const grow = (old, stride) => {
      const next = new Float32Array(capacity * stride);
      next.set(old.subarray(0, Math.min(old.length, this.count * stride)));
      return next;
    };
    this.matrices = grow(this.matrices, 16);
    this.dataA = grow(this.dataA, 4);
    this.dataB = grow(this.dataB, 4);
    this.capacity = capacity;
    this.buffersChanged = true;
  }

  /**
   * 1本足す
   * @param {number} protoIndex
   * @param {Float32Array} source 行列の入った配列
   * @param {number} offset 行列の先頭
   */
  push(protoIndex, source, offset) {
    const proto = this.protos[protoIndex];
    if (!proto) return;
    this.ensure(this.count + 1);
    const i = this.count;
    for (let k = 0; k < 16; k += 1) this.matrices[i * 16 + k] = source[offset + k];
    this.dataA[i * 4] = proto.bx;
    this.dataA[i * 4 + 1] = proto.by;
    this.dataA[i * 4 + 2] = proto.radius;
    this.dataB[i * 4] = proto.center.x;
    this.dataB[i * 4 + 1] = proto.center.y;
    this.dataB[i * 4 + 2] = proto.center.z;
    this.count += 1;
  }

  /** 平行移動だけ（回転なし・大きさ1）で1本足す */
  pushAt(protoIndex, x, y, z) {
    const m = ImpostorSystem.scratch;
    m[12] = x; m[13] = y; m[14] = z;
    this.push(protoIndex, m, 0);
  }

  end() {
    const mesh = this.mesh;
    if (this.buffersChanged) {
      mesh.thinInstanceSetBuffer('matrix', this.matrices, 16, false);
      mesh.thinInstanceSetBuffer('impA', this.dataA, 4, false);
      mesh.thinInstanceSetBuffer('impB', this.dataB, 4, false);
      this.buffersChanged = false;
    } else if (this.count > 0) {
      mesh.thinInstanceBufferUpdated('matrix');
      mesh.thinInstanceBufferUpdated('impA');
      mesh.thinInstanceBufferUpdated('impB');
    }
    mesh.thinInstanceCount = this.count;
    mesh.isVisible = this.ready && this.count > 0;
  }
}
ImpostorSystem.scratch = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
