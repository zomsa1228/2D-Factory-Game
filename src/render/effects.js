/**
 * effects.js
 * 戦闘とソナーの見た目（ゲームのルールは持たない）。
 *
 * - ソナーで見つけた資源: 鉱床から立つ光の柱と足元の輪（資源の色ごとに thin instance でまとめる・仕様24-2）
 * - 照準線（武器を持っている間）、弾の軌跡、銃口の光、近接攻撃の振り
 * - screenHitTest: 弾の線分と標的を画面に投影して、画面上で当たって見えるかを判定する（仕様8-6）
 */
import { buildItemModel } from './itemModels.js';

const { MeshBuilder, StandardMaterial, DynamicTexture, Color3, Color4, Vector3, Matrix, Quaternion } = BABYLON;

const ARROW_SCALE = 0.55 / 0.3; // 品物の矢（軸の長さ 0.3）を、一人称で弓につがえる矢と同じ長さにする

// 弾と矢の残像（2026-12-30 ユーザー決定「光の尾と風の跡」）。長さと幅はマス、時間は秒
const TRAIL = {
  bullet: { length: 9, width: 0.3 },
  arrow: { length: 4.5, width: 0.55 },
  haze: { seconds: 0.6, width: 0.2, grow: 0.4, alpha: 0.8 },
  fadeSeconds: 0.12,
};

/** 透けた帯の素材。paint(u, v) は [赤, 緑, 青, 濃さ]。u は後ろ 0 → 先 1、v は幅の向き */
function streakMaterial(scene, name, width, height, paint) {
  const texture = new DynamicTexture(`${name}_tex`, { width, height }, scene, true);
  const context = texture.getContext();
  const image = context.createImageData(width, height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const [r, g, b, alpha] = paint(x / (width - 1), y / (height - 1));
      image.data.set([r, g, b, Math.min(1, alpha) * 255], (y * width + x) * 4);
    }
  }
  context.putImageData(image, 0, 0);
  texture.hasAlpha = true;
  texture.wrapU = BABYLON.Texture.CLAMP_ADDRESSMODE;
  texture.wrapV = BABYLON.Texture.CLAMP_ADDRESSMODE;
  texture.update();
  const material = new StandardMaterial(name, scene);
  material.diffuseColor = Color3.Black();
  material.specularColor = Color3.Black();
  material.disableLighting = true;
  material.emissiveTexture = texture;
  material.opacityTexture = texture;
  material.backFaceCulling = false;
  material.disableDepthWrite = true;
  return material;
}

const ridge = (v, center, spread) => Math.exp(-((v - center) ** 2) / spread);
const STREAKS = {
  bullet: (u, v) => {
    const taper = 0.15 + 0.85 * u;
    const core = ridge(v, 0.5, 0.004 * taper);
    return [255, 205 + 50 * core, 120 + 130 * core, (core + ridge(v, 0.5, 0.045 * taper) * 0.45) * u ** 1.6 * Math.min(1, (1 - u) * 14)];
  },
  // 矢は、風を切る細い筋が先へ集まる形
  arrow: (u, v) => {
    const open = Math.sin(Math.PI * Math.min(1, u * 0.6 + 0.4));
    let alpha = 0.12 * ridge(v, 0.5, 0.05);
    for (const [offset, spread, strength] of [[0, 0.004, 0.75], [0.2, 0.0015, 0.45], [-0.23, 0.0015, 0.4], [0.33, 0.001, 0.25]]) alpha += strength * ridge(v, 0.5 + offset * open, spread);
    return [250, 253, 255, Math.min(1, alpha) * Math.sin(Math.PI * Math.min(1, u * 0.93)) ** 0.8 * Math.min(1, u * 1.6, (1 - u) * 5)];
  },
  haze: (u, v) => [240, 246, 250, ridge(v, 0.5, 0.03) * 0.55 * Math.min(1, u * 8, (1 - u) * 8)],
  glow: (u, v) => {
    const near = Math.max(0, 1 - Math.hypot(u - 0.5, v - 0.5) * 2);
    return [255, 225 + 30 * near, 160 + 95 * near, near ** 2.2];
  },
};

function glowMaterial(scene, name, hex, alpha = 1) {
  const material = new StandardMaterial(name, scene);
  const color = Color3.FromHexString(hex);
  material.diffuseColor = color;
  material.emissiveColor = color;
  material.specularColor = Color3.Black();
  material.disableLighting = true;
  material.alpha = alpha;
  material.backFaceCulling = false;
  return material;
}

// ソナーの柱の高さ（ブロック）。遠くの丘の向こうからでも見えるよう高めにする
const SONAR_BEAM_HEIGHT = 36;

function mixHex(a, b, t) {
  return Color3.Lerp(Color3.FromHexString(a), Color3.FromHexString(b), t).toHexString();
}

export class EffectsRenderer {
  constructor(scene, gameData) {
    this.scene = scene;
    this.data = gameData;
    this.sonarMeshes = new Map(); // color -> { beam, ring }
    this.transients = []; // { mesh, life, maxLife, update }
    this.time = 0;

    this.aimLine = MeshBuilder.CreateBox('aim_line', { width: 0.06, height: 0.02, depth: 1 }, scene);
    this.aimLine.material = glowMaterial(scene, 'aim_line_mat', '#f08a2c', 0.55);
    this.aimLine.isPickable = false;
    this.aimLine.isVisible = false;
    this.aimLine.renderingGroupId = 1;
    this.aimDot = MeshBuilder.CreateTorus('aim_dot', { diameter: 0.5, thickness: 0.06, tessellation: 20 }, scene);
    this.aimDot.material = this.aimLine.material;
    this.aimDot.isPickable = false;
    this.aimDot.isVisible = false;
    this.aimDot.renderingGroupId = 1;

    // 攻撃の演出は控えめに（2026-12-03 ユーザー指示）: 細く・薄く・短く
    this.streaks = Object.fromEntries(Object.entries(STREAKS).map(([name, paint]) => {
      const mesh = MeshBuilder.CreatePlane(`shot_${name}`, { size: 1 }, scene);
      mesh.material = streakMaterial(scene, `shot_${name}_mat`, name === 'glow' ? 64 : 256, 64, paint);
      mesh.registerInstancedBuffer('color', 4); // 濃さを1本ずつ変えながら、まとめて描く
      mesh.instancedBuffers.color = new Color4(1, 1, 1, 1);
      mesh.hasVertexAlpha = true;
      mesh.metadata = { noShadow: true };
      mesh.setEnabled(false);
      mesh.material.forceCompilation(mesh, undefined, { useInstances: true }); // 1発目から見えるように
      return [name, mesh];
    }));
    this.trails = []; // 飛んでいる弾・矢の残像
    this.flashMaterial = glowMaterial(scene, 'flash_mat', '#fff1c4', 0.75);
    this.slashMaterial = glowMaterial(scene, 'slash_mat', '#e9f6ff', 0.6);
  }

  /* ---------------- マップの目印の光の柱（1.0.0） ---------------- */
  /**
   * 「光の柱を立てる」目印: 遠くからでも見える太めの柱と、足元の輪。目印ごとに1組（数は少ない）。
   * heightAt(x, z) で地面の高さを合わせる。
   */
  setBeacons(points, heightAt) {
    this.beacons ??= new Map();
    const keep = new Set();
    for (const point of points) {
      if (point.mode !== 'beacon') continue;
      const key = `${point.id}:${point.color}`;
      keep.add(key);
      let entry = this.beacons.get(key);
      if (!entry) {
        const beam = MeshBuilder.CreateCylinder(`beacon_${point.id}`, { height: 80, diameterTop: 0.5, diameterBottom: 1.4, tessellation: 10, cap: 0 }, this.scene);
        beam.material = glowMaterial(this.scene, `beacon_mat_${point.color}`, point.color, 0.45);
        const core = MeshBuilder.CreateCylinder(`beacon_core_${point.id}`, { height: 80, diameterTop: 0.12, diameterBottom: 0.3, tessellation: 6, cap: 0 }, this.scene);
        core.material = glowMaterial(this.scene, `beacon_core_mat_${point.color}`, mixHex(point.color, '#ffffff', 0.5), 0.9);
        const ring = MeshBuilder.CreateTorus(`beacon_ring_${point.id}`, { diameter: 3, thickness: 0.14, tessellation: 32 }, this.scene);
        ring.material = glowMaterial(this.scene, `beacon_ring_mat_${point.color}`, point.color, 0.8);
        for (const mesh of [beam, core, ring]) {
          mesh.isPickable = false;
          mesh.alwaysSelectAsActiveMesh = true;
          mesh.metadata = { noShadow: true };
        }
        entry = { beam, core, ring };
        this.beacons.set(key, entry);
      }
      const y = heightAt?.(point.x, point.z) ?? 0;
      entry.beam.position.set(point.x + 0.5, y + 40, point.z + 0.5);
      entry.core.position.set(point.x + 0.5, y + 40, point.z + 0.5);
      entry.ring.position.set(point.x + 0.5, y + 0.12, point.z + 0.5);
    }
    for (const [key, entry] of this.beacons) {
      if (keep.has(key)) continue;
      for (const mesh of [entry.beam, entry.core, entry.ring]) mesh.dispose();
      this.beacons.delete(key);
    }
  }

  /* ---------------- ソナー ---------------- */
  /**
   * 見つけた資源の目印: 鉱床から立つ細い光の柱と、足元の輪。資源の色ごとに thin instance でまとめる。
   * 輪の脈動はメッシュの scaling ではなく透明度で出す（thin instance はメッシュの行列が全インスタンスの
   * 位置にも掛かるため、scaling を変えると輪が鉱床から離れて流れてしまう）。
   */
  setSonarResults(results) {
    const groups = new Map();
    for (const result of results) {
      const color = this.data.items.get(result.resource)?.color ?? '#ffffff';
      if (!groups.has(color)) groups.set(color, []);
      groups.get(color).push(result);
    }
    for (const [color, meshes] of this.sonarMeshes) {
      if (groups.has(color)) continue;
      for (const mesh of [meshes.beam, meshes.ring, meshes.core]) {
        mesh.thinInstanceCount = 0;
        mesh.isVisible = false;
      }
    }
    for (const [color, list] of groups) {
      const meshes = this.sonarMeshesFor(color);
      const beam = new Float32Array(list.length * 16);
      const ring = new Float32Array(list.length * 16);
      list.forEach((result, index) => {
        Matrix.Translation(result.x, result.y + SONAR_BEAM_HEIGHT / 2, result.z).copyToArray(beam, index * 16);
        Matrix.Translation(result.x, result.y + 0.1, result.z).copyToArray(ring, index * 16);
      });
      meshes.beam.thinInstanceSetBuffer('matrix', beam, 16, false);
      meshes.core.thinInstanceSetBuffer('matrix', beam.slice(), 16, false);
      meshes.ring.thinInstanceSetBuffer('matrix', ring, 16, false);
      for (const mesh of [meshes.beam, meshes.ring, meshes.core]) mesh.isVisible = true;
    }
  }

  sonarMeshesFor(color) {
    let meshes = this.sonarMeshes.get(color);
    if (meshes) return meshes;
    // 外側の淡い光と、芯の細い線の2本で「遠くからでも見える細い柱」にする
    const beam = MeshBuilder.CreateCylinder('sonar_beam', { height: SONAR_BEAM_HEIGHT, diameterTop: 0.15, diameterBottom: 0.9, tessellation: 8, cap: 0 }, this.scene);
    beam.material = glowMaterial(this.scene, 'sonar_beam_mat', color, 0.22);
    const core = MeshBuilder.CreateCylinder('sonar_core', { height: SONAR_BEAM_HEIGHT, diameterTop: 0.04, diameterBottom: 0.16, tessellation: 6, cap: 0 }, this.scene);
    core.material = glowMaterial(this.scene, 'sonar_core_mat', mixHex(color, '#ffffff', 0.45), 0.85);
    const ring = MeshBuilder.CreateTorus('sonar_ring', { diameter: 2.6, thickness: 0.1, tessellation: 32 }, this.scene);
    ring.material = glowMaterial(this.scene, 'sonar_ring_mat', mixHex(color, '#ffffff', 0.3), 0.8);
    for (const mesh of [beam, core, ring]) {
      mesh.isPickable = false;
      mesh.alwaysSelectAsActiveMesh = true;
      mesh.metadata = { noShadow: true };
    }
    meshes = { beam, core, ring };
    this.sonarMeshes.set(color, meshes);
    return meshes;
  }

  /**
   * 調査の波: 調査開始位置から広がる地面の輪。radius が null なら隠す。
   * 太さは半径によらず一定にしたいので、トーラスを拡大せず輪の頂点を毎フレーム置き直す。
   */
  setSonarWave(origin, radius, alpha) {
    if (!origin || radius === null || alpha <= 0.01) {
      if (this.sonarWave) this.sonarWave.isVisible = false;
      return;
    }
    const segments = 96;
    const width = Math.min(2.4, 0.6 + radius * 0.01);
    if (!this.sonarWave) {
      const positions = new Float32Array((segments + 1) * 2 * 3);
      const indices = [];
      for (let i = 0; i < segments; i += 1) {
        const a = i * 2;
        indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
      const mesh = new BABYLON.Mesh('sonar_wave', this.scene);
      const data = new BABYLON.VertexData();
      data.positions = Array.from(positions);
      data.normals = Array.from({ length: positions.length }, (_, i) => (i % 3 === 1 ? 1 : 0));
      data.indices = indices;
      data.applyToMesh(mesh, true);
      mesh.material = glowMaterial(this.scene, 'sonar_wave_mat', '#63e3d1', 0.6);
      mesh.isPickable = false;
      mesh.alwaysSelectAsActiveMesh = true;
      mesh.metadata = { noShadow: true };
      this.sonarWave = mesh;
      this.sonarWavePositions = positions;
    }
    const positions = this.sonarWavePositions;
    const inner = Math.max(0, radius - width);
    for (let i = 0; i <= segments; i += 1) {
      const angle = (i / segments) * Math.PI * 2;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      const o = i * 6;
      positions[o] = origin.x + cos * inner;
      positions[o + 1] = origin.y + 0.25;
      positions[o + 2] = origin.z + sin * inner;
      positions[o + 3] = origin.x + cos * radius;
      positions[o + 4] = origin.y + 0.25;
      positions[o + 5] = origin.z + sin * radius;
    }
    this.sonarWave.updateVerticesData(BABYLON.VertexBuffer.PositionKind, positions);
    this.sonarWave.refreshBoundingInfo();
    this.sonarWave.material.alpha = alpha;
    this.sonarWave.isVisible = true;
  }

  /* ---------------- 照準 ---------------- */
  showAim(origin, target, strong) {
    if (!origin || !target) {
      this.aimLine.isVisible = false;
      this.aimDot.isVisible = false;
      return;
    }
    const dx = target.x - origin.x;
    const dz = target.z - origin.z;
    const length = Math.max(0.01, Math.hypot(dx, dz));
    this.aimLine.isVisible = true;
    this.aimLine.scaling.z = length;
    this.aimLine.position.set(origin.x + dx / 2, origin.y, origin.z + dz / 2);
    this.aimLine.rotation.y = Math.atan2(dx, dz);
    this.aimLine.material.alpha = strong ? 0.85 : 0.35;
    this.aimDot.isVisible = true;
    this.aimDot.position.set(target.x, origin.y, target.z);
  }

  /* ---------------- 攻撃の演出 ---------------- */
  /** 飛んでいる弾・矢を1フレームぶん描く。from は1フレーム前の位置。残像は update で描く */
  drawShot(shot, from) {
    const { at, velocity } = shot;
    const isArrow = shot.equip.type === 'bow';
    if (!shot.trail) {
      const kind = isArrow ? 'arrow' : 'bullet';
      shot.trail = {
        ...TRAIL[kind],
        start: new Vector3(from.x, from.y, from.z),
        head: new Vector3(),
        dir: new Vector3(),
        age: 0,
        streak: this.streakInstance(kind),
        haze: this.streakInstance('haze'),
      };
      // 一人称では、照準をふさがないように少し先から描き、先の光も小さくする。矢は尾が見えにくいので、先に小さな光を付ける
      const firstPerson = Vector3.Distance(this.scene.activeCamera.globalPosition, shot.trail.start) < 2;
      if (!isArrow || firstPerson) shot.trail.glow = this.streakInstance('glow');
      shot.trail.gap = firstPerson ? (isArrow ? 1.4 : 3) : 0.5;
      shot.trail.glowSize = firstPerson ? 0.2 : 0.5;
      this.trails.push(shot.trail);
    }
    shot.trail.head.set(at.x, at.y, at.z);
    shot.trail.dir.set(velocity.x, velocity.y, velocity.z).normalize();
    if (!isArrow) return;
    if (!shot.mesh) {
      if (!this.arrowMesh) {
        this.arrowMesh = buildItemModel(this.scene, this.data, 'arrow');
        this.arrowMesh.metadata = { noShadow: true };
        this.arrowMesh.setEnabled(false);
      }
      shot.mesh = this.arrowMesh.createInstance('shot');
      shot.mesh.isPickable = false;
      shot.mesh.scaling.setAll(ARROW_SCALE);
    }
    shot.mesh.position.set(at.x, at.y, at.z);
    shot.mesh.rotation.set(-Math.atan2(velocity.y, Math.hypot(velocity.x, velocity.z)), Math.atan2(velocity.x, velocity.z), 0);
  }

  endShot(shot) {
    shot.mesh?.dispose();
    if (shot.trail) shot.trail.endedAt = shot.trail.age;
  }

  streakInstance(kind) {
    const mesh = this.streaks[kind].createInstance('shot_streak');
    mesh.isPickable = false;
    mesh.metadata = { noShadow: true };
    mesh.rotationQuaternion = new Quaternion();
    mesh.instancedBuffers.color = new Color4(1, 1, 1, 0);
    mesh.setEnabled(false);
    return mesh;
  }

  /** 帯を a から b まで張り、面をカメラへ向ける */
  layStreak(mesh, a, b, width, alpha) {
    const along = b.subtract(a);
    const length = along.length();
    mesh.setEnabled(length > 0.01 && alpha > 0);
    if (!mesh.isEnabled()) return;
    along.scaleInPlace(1 / length);
    Vector3.LerpToRef(a, b, 0.5, mesh.position);
    const toCamera = this.scene.activeCamera.globalPosition.subtract(mesh.position).normalize();
    const up = Vector3.Cross(toCamera, along);
    // 真後ろから見た帯は、斜めの切れ端に見えるので薄くする
    const seen = up.length();
    if (seen < 1e-3) up.copyFrom(this.scene.activeCamera.getDirection(Vector3.Up()));
    up.normalize();
    Quaternion.RotationQuaternionFromAxisToRef(along, up, Vector3.Cross(along, up), mesh.rotationQuaternion);
    mesh.scaling.set(length, width, 1);
    mesh.instancedBuffers.color.a = alpha * Math.min(1, (length * seen) / width);
  }

  /** 点の光。いつもカメラへ向ける */
  layGlow(mesh, at, size, alpha) {
    const side = this.scene.activeCamera.getDirection(Vector3.Right()).scale(size / 2);
    this.layStreak(mesh, at.subtract(side), at.add(side), size, alpha);
  }

  updateTrails(deltaSeconds) {
    const { haze, fadeSeconds } = TRAIL;
    this.trails = this.trails.filter((trail) => {
      trail.age += deltaSeconds;
      const left = trail.endedAt === undefined ? 1 : Math.max(0, 1 - (trail.age - trail.endedAt) / fadeSeconds);
      const hazeLeft = Math.max(0, 1 - trail.age / haze.seconds);
      if (!left && !hazeLeft) {
        for (const mesh of [trail.streak, trail.haze, trail.glow]) mesh?.dispose();
        return false;
      }
      const { start, head, dir } = trail;
      const flown = Vector3.Distance(start, head) - trail.gap;
      const shown = flown > 0 ? 1 : 0;
      const tail = head.subtract(dir.scale(Math.max(0, Math.min(trail.length, flown)) * left));
      this.layStreak(trail.streak, tail, head, trail.width, left * shown);
      this.layStreak(trail.haze, Vector3.Lerp(start, head, trail.gap / Math.max(trail.gap, flown + trail.gap)), head, haze.width + haze.grow * (1 - hazeLeft), hazeLeft * haze.alpha * shown);
      if (trail.glow) this.layGlow(trail.glow, head, trail.glowSize, left * shown);
      return true;
    });
  }

  /** 銃口の小さな閃光（三人称。一人称は手元の銃が自分で光る） */
  muzzleFlash(from, dir) {
    const at = new Vector3(from.x + dir.x * 0.04, from.y + dir.y * 0.04, from.z + dir.z * 0.04);
    this.transients.push({ mesh: this.streakInstance('glow'), life: 0.04, maxLife: 0.04, update: (m, t) => this.layGlow(m, at, 0.4 * (1 + t * 0.5), 1) });
  }

  /** 相手に当たったときの小さな火花 */
  spark(at) {
    const spark = MeshBuilder.CreateSphere('impact', { diameter: 0.12, segments: 3 }, this.scene);
    spark.material = this.flashMaterial;
    spark.position.set(at.x, at.y, at.z);
    this.addTransient(spark, 0.08, (m, t) => m.scaling.setAll(1 + t));
  }

  slash(origin, angle, range, arcDegrees) {
    // 扇形を水平面に直接作る（攻撃方向 = (sin angle, cos angle)）
    const arc = (arcDegrees * Math.PI) / 180;
    const segments = 14;
    const positions = [0, 0, 0];
    for (let index = 0; index <= segments; index += 1) {
      const a = angle - arc / 2 + (arc * index) / segments;
      positions.push(Math.sin(a) * range, 0, Math.cos(a) * range);
    }
    const indices = [];
    for (let index = 1; index <= segments; index += 1) indices.push(0, index, index + 1);
    const data = new BABYLON.VertexData();
    data.positions = positions;
    data.indices = indices;
    const normals = [];
    BABYLON.VertexData.ComputeNormals(positions, indices, normals);
    data.normals = normals;
    const mesh = new BABYLON.Mesh('slash', this.scene);
    data.applyToMesh(mesh);
    mesh.material = this.slashMaterial;
    mesh.position.set(origin.x, origin.y - 0.2, origin.z);
    this.addTransient(mesh, 0.22, (m, t) => {
      m.visibility = 1 - t;
      m.scaling.setAll(0.7 + t * 0.3);
    });
  }

  /**
   * 設備を置いたときの演出: 占有範囲の枠が広がりながら消え、砂ぼこりが舞う。
   * 撤去のときは枠が縮んで消える（remove = true）。
   */
  placeBurst(x, y, z, width, depth, remove = false) {
    this.burstMaterial ??= glowMaterial(this.scene, 'burst_mat', '#63e3d1', 0.8);
    this.removeMaterial ??= glowMaterial(this.scene, 'burst_remove_mat', '#ff8a5c', 0.8);
    this.dustMaterial ??= (() => {
      const material = new StandardMaterial('dust_mat', this.scene);
      material.diffuseColor = Color3.FromHexString('#cdbf9f');
      material.specularColor = Color3.Black();
      material.alpha = 0.7;
      return material;
    })();
    const frame = MeshBuilder.CreateTorus('place_frame', { diameter: 1, thickness: 0.035, tessellation: 4 }, this.scene);
    frame.rotation.y = Math.PI / 4;
    frame.bakeCurrentTransformIntoVertices();
    frame.material = remove ? this.removeMaterial : this.burstMaterial;
    frame.position.set(x, y + 0.05, z);
    const sx = width * Math.SQRT2;
    const sz = depth * Math.SQRT2;
    this.addTransient(frame, remove ? 0.3 : 0.45, (m, t) => {
      const ease = 1 - (1 - t) ** 3;
      const grow = remove ? 1 - ease * 0.6 : 1 + ease * 0.35;
      m.scaling.set(sx * grow, 1, sz * grow);
      m.visibility = 1 - t;
    });
    const count = Math.min(14, 4 + Math.round((width + depth) * 1.5));
    for (let index = 0; index < count; index += 1) {
      const puff = MeshBuilder.CreateBox('dust', { size: 0.12 }, this.scene);
      puff.material = this.dustMaterial;
      // 枠の周りに散らす
      const side = index % 4;
      const u = Math.random() - 0.5;
      const px = side < 2 ? u * width : (side === 2 ? -0.5 : 0.5) * width;
      const pz = side < 2 ? (side === 0 ? -0.5 : 0.5) * depth : u * depth;
      puff.position.set(x + px, y + 0.08, z + pz);
      const out = { x: Math.sign(px || 1) * (0.4 + Math.random() * 0.6), z: Math.sign(pz || 1) * (0.4 + Math.random() * 0.6) };
      const spin = Math.random() * 6;
      const start = puff.position.clone();
      this.addTransient(puff, 0.5 + Math.random() * 0.2, (m, t) => {
        const ease = 1 - (1 - t) ** 2;
        m.position.set(start.x + out.x * ease * 0.6, start.y + Math.sin(t * Math.PI) * 0.35 + t * 0.2, start.z + out.z * ease * 0.6);
        m.rotation.y = spin * t;
        m.scaling.setAll(1 + t * 1.4);
        m.visibility = (1 - t) * 0.8;
      });
    }
  }

  /** チェーンソーの木くず: 刃先から小さな欠片を2つ飛ばす（控えめに） */
  woodChips(x, y, z) {
    this.chipMaterial ??= (() => {
      const material = new StandardMaterial('chip_mat', this.scene);
      material.diffuseColor = Color3.FromHexString('#c9a46a');
      material.specularColor = Color3.Black();
      return material;
    })();
    for (let index = 0; index < 2; index += 1) {
      const chip = MeshBuilder.CreateBox('chip', { width: 0.04, height: 0.015, depth: 0.03 }, this.scene);
      chip.material = this.chipMaterial;
      chip.isPickable = false;
      chip.position.set(x, y, z);
      const vx = (Math.random() - 0.5) * 2.4;
      const vz = (Math.random() - 0.5) * 2.4;
      const vy = 1 + Math.random() * 1.4;
      const spin = (Math.random() - 0.5) * 20;
      this.addTransient(chip, 0.35 + Math.random() * 0.15, (m, t) => {
        const time = t * 0.45;
        m.position.set(x + vx * time, y + vy * time - 4.9 * time * time, z + vz * time);
        m.rotation.set(spin * t, spin * t * 0.7, 0);
        m.visibility = 1 - t * t;
      });
    }
  }

  /** 起爆装置の爆薬（赤いランプが点滅する小箱）。返したオブジェクトの dispose() で消す */
  addCharge(x, y, z) {
    this.chargeMaterial ??= (() => {
      const material = new StandardMaterial('charge_mat', this.scene);
      material.diffuseColor = Color3.FromHexString('#3a3f47');
      material.specularColor = Color3.Black();
      return material;
    })();
    this.chargeLampMaterial ??= glowMaterial(this.scene, 'charge_lamp', '#ff4a3a', 1);
    const body = MeshBuilder.CreateBox('charge', { width: 0.34, height: 0.2, depth: 0.26 }, this.scene);
    body.material = this.chargeMaterial;
    body.position.set(x, y + 0.1, z);
    const lamp = MeshBuilder.CreateBox('charge_lamp', { size: 0.09 }, this.scene);
    lamp.material = this.chargeLampMaterial;
    lamp.parent = body;
    lamp.position.y = 0.14;
    let age = 0;
    const charge = {
      body,
      update(dt) {
        age += dt;
        lamp.visibility = Math.sin(age * 9) > 0 ? 1 : 0.15;
      },
      dispose() {
        body.dispose();
      },
    };
    // 置いた瞬間に小さく跳ねる
    body.scaling.setAll(0.2);
    this.addTransient(MeshBuilder.CreateBox('charge_pop', { size: 0.01 }, this.scene), 0.18, (m, t) => body.scaling.setAll(0.2 + 0.8 * (1 - (1 - t) ** 3) + Math.sin(t * Math.PI) * 0.2));
    return charge;
  }

  /** 小さな砂ぼこり（steam なら湯気）を、広がりながら立ちのぼらせる */
  puffs(x, y, z, { count = 3, spread = 1, rise = 0.4, seconds = 0.6, steam = false } = {}) {
    this.puffMaterials ??= Object.fromEntries([['dust', '#cdbf9f', 0.6], ['steam', '#e8e6e4', 0.4]].map(([name, color, alpha]) => {
      const material = new StandardMaterial(`puff_${name}_mat`, this.scene);
      material.diffuseColor = Color3.FromHexString(color);
      material.specularColor = Color3.Black();
      material.alpha = alpha;
      return [name, material];
    }));
    for (let index = 0; index < count; index += 1) {
      const puff = MeshBuilder.CreateIcoSphere('puff', { radius: 0.13, subdivisions: 1 }, this.scene);
      puff.material = this.puffMaterials[steam ? 'steam' : 'dust'];
      const angle = Math.random() * Math.PI * 2;
      const out = spread * (0.3 + Math.random() * 0.7);
      this.addTransient(puff, seconds * (0.8 + Math.random() * 0.4), (m, t) => {
        const ease = 1 - (1 - t) ** 2;
        m.position.set(x + Math.cos(angle) * out * ease * 0.6, y + rise * t, z + Math.sin(angle) * out * ease * 0.6);
        m.scaling.setAll(0.7 + t * 1.6);
        m.visibility = 1 - t;
      });
    }
  }

  /** 爆発: 広がる光の輪と、飛び散る破片 */
  explosion(x, y, z, radius) {
    this.blastMaterial ??= glowMaterial(this.scene, 'blast_mat', '#ffb04a', 0.9);
    this.dustMaterial ??= (() => {
      const material = new StandardMaterial('dust_mat', this.scene);
      material.diffuseColor = Color3.FromHexString('#cdbf9f');
      material.specularColor = Color3.Black();
      material.alpha = 0.7;
      return material;
    })();
    const ball = MeshBuilder.CreateSphere('blast', { diameter: 1, segments: 6 }, this.scene);
    ball.material = this.blastMaterial;
    ball.position.set(x, y + 0.4, z);
    this.addTransient(ball, 0.35, (m, t) => {
      m.scaling.setAll(0.4 + (1 - (1 - t) ** 3) * radius * 1.2);
      m.visibility = 1 - t;
    });
    const ring = MeshBuilder.CreateTorus('blast_ring', { diameter: 1, thickness: 0.06, tessellation: 24 }, this.scene);
    ring.material = this.blastMaterial;
    ring.position.set(x, y + 0.08, z);
    this.addTransient(ring, 0.5, (m, t) => {
      const grow = 0.5 + (1 - (1 - t) ** 2) * radius * 2;
      m.scaling.set(grow, 1, grow);
      m.visibility = 1 - t;
    });
    for (let index = 0; index < 16; index += 1) {
      const chunk = MeshBuilder.CreateBox('debris', { size: 0.14 + Math.random() * 0.1 }, this.scene);
      chunk.material = this.dustMaterial;
      const angle = Math.random() * Math.PI * 2;
      const speed = radius * (0.5 + Math.random() * 0.6);
      const lift = 2 + Math.random() * 2.5;
      const start = { x, y: y + 0.2, z };
      this.addTransient(chunk, 0.7 + Math.random() * 0.3, (m, t) => {
        m.position.set(start.x + Math.cos(angle) * speed * t, start.y + lift * t - 4.5 * t * t, start.z + Math.sin(angle) * speed * t);
        m.rotation.set(t * 7, t * 5, 0);
        m.scaling.setAll(1 + t);
      });
    }
  }

  /**
   * 落とし物を拾ったときの演出（2026-12-16 ユーザー「拾ったのがわかるエフェクト」）:
   * 1. 拾った品物のモデルが、置いてあった所から弧を描いてキャラへ吸い込まれる（小さくなりながら回る）
   * 2. 吸い込まれた瞬間、キャラの足元に品物の色の光の輪が広がり、小さな光の粒が立ちのぼる
   * target() はキャラの今の位置（足元）を返す関数（走っていても追いかける）。
   */
  pickupFly(itemId, from, target, buildModel) {
    this.pickupTemplates ??= new Map();
    let template = this.pickupTemplates.get(itemId);
    if (template === undefined) {
      try {
        template = buildModel?.(itemId) ?? null;
      } catch {
        template = null;
      }
      if (template) {
        template.setEnabled(false);
        template.isPickable = false;
      }
      this.pickupTemplates.set(itemId, template);
    }
    const color = this.data.items.get(itemId)?.color ?? '#ffe08a';
    let fired = false;
    const fire = () => {
      if (fired) return;
      fired = true;
      this.pickupGlow(target(), color);
    };
    if (!template) {
      fire();
      return;
    }
    const mesh = template.clone(`pickup_${itemId}`, null, false);
    mesh.setEnabled(true);
    for (const child of mesh.getChildMeshes(false)) {
      child.isPickable = false;
      child.renderingGroupId = 1;
    }
    const start = { x: from.x, y: from.y + 0.2, z: from.z };
    const spin = (Math.random() < 0.5 ? -1 : 1) * (5 + Math.random() * 3);
    mesh.scaling.setAll(1.5);
    mesh.position.set(start.x, start.y, start.z);
    this.addTransient(mesh, 0.5, (m, t) => {
      const end = target();
      const ease = t * t * (3 - 2 * t);
      const lift = Math.sin(t * Math.PI) * 0.9;
      m.position.set(start.x + (end.x - start.x) * ease, start.y + (end.y + 0.9 - start.y) * ease + lift, start.z + (end.z - start.z) * ease);
      m.rotation.set(t * 2, spin * t, 0);
      m.scaling.setAll(1.5 * (1 - t * 0.7) + Math.sin(t * Math.PI) * 1.1);
      if (t > 0.88) fire();
    });
    // 置いてあった所: 小さな輪がしぼむ（そこから取ったことが分かるように）
    const spot = MeshBuilder.CreateTorus('pickup_spot', { diameter: 0.9, thickness: 0.05, tessellation: 20 }, this.scene);
    spot.material = this.pickupMaterial(color);
    spot.position.set(start.x, from.y + 0.06, start.z);
    this.addTransient(spot, 0.3, (m, t) => {
      m.scaling.setAll(1 - t * 0.7);
      m.visibility = 1 - t;
    });
  }

  /**
   * 納品（#710）: 品物が from から弧を描いて target（Hub の倉庫）へ入る。delay 秒待ってから飛び始める。
   * 動きを減らす設定では飛ばさず、倉庫の光だけ出す
   */
  deliverFly(itemId, from, target, { delay = 0, buildModel, onArrive }) {
    const color = this.data.items.get(itemId)?.color ?? '#ffe08a';
    const calm = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    let mesh = null;
    try {
      mesh = calm ? null : buildModel(itemId);
    } catch {
      mesh = null; // 形の無い品物は光だけ
    }
    mesh ??= new BABYLON.Mesh('delivery', this.scene);
    mesh.setEnabled(false);
    for (const child of mesh.getChildMeshes(false)) child.isPickable = false;
    const flight = 0.75;
    let arrived = false;
    this.addTransient(mesh, delay + flight, (m, progress) => {
      const t = (progress * (delay + flight) - delay) / flight;
      if (t < 0) return;
      m.setEnabled(true);
      const ease = t * t * (3 - 2 * t);
      m.position.set(from.x + (target.x - from.x) * ease, from.y + (target.y - from.y) * ease + Math.sin(t * Math.PI) * 2.2, from.z + (target.z - from.z) * ease);
      m.rotation.set(t * 3, t * 5, 0);
      m.scaling.setAll(1.9 - t * 0.9);
      if (t < 0.97 || arrived) return;
      arrived = true;
      this.pickupGlow(target, color);
      onArrive?.();
    });
    mesh.renderingGroupId = 0; // 倉庫の壁の向こうへ入ったら隠れるように、ふつうの奥行きで描く
  }

  pickupMaterial(hex) {
    this.pickupMaterials ??= new Map();
    if (!this.pickupMaterials.has(hex)) this.pickupMaterials.set(hex, glowMaterial(this.scene, `pickup_mat_${hex}`, mixHex(hex, '#ffffff', 0.35), 0.85));
    return this.pickupMaterials.get(hex);
  }

  /** 拾った瞬間の光: 足元の輪と、立ちのぼる光の粒 */
  pickupGlow(at, hex) {
    const material = this.pickupMaterial(hex);
    this.pickupSparkMaterial ??= glowMaterial(this.scene, 'pickup_spark', '#fff4c8', 0.95);
    const ring = MeshBuilder.CreateTorus('pickup_ring', { diameter: 1, thickness: 0.05, tessellation: 28 }, this.scene);
    ring.material = material;
    ring.position.set(at.x, at.y + 0.08, at.z);
    this.addTransient(ring, 0.45, (m, t) => {
      const grow = 0.4 + (1 - (1 - t) ** 3) * 1.4;
      m.scaling.set(grow, 1, grow);
      m.visibility = 1 - t;
    });
    for (let index = 0; index < 9; index += 1) {
      const spark = MeshBuilder.CreateBox('pickup_spark', { size: 0.09 }, this.scene);
      spark.material = index % 2 ? material : this.pickupSparkMaterial;
      const angle = (index / 9) * Math.PI * 2 + Math.random() * 0.5;
      const radius = 0.25 + Math.random() * 0.2;
      const rise = 1 + Math.random() * 0.7;
      this.addTransient(spark, 0.5 + Math.random() * 0.2, (m, t) => {
        const r = radius * (1 - t * 0.5);
        m.position.set(at.x + Math.cos(angle + t * 2) * r, at.y + 0.3 + rise * t, at.z + Math.sin(angle + t * 2) * r);
        m.rotation.set(t * 6, t * 4, 0);
        m.scaling.setAll(1 - t * 0.6);
        m.visibility = 1 - t * t;
      });
    }
  }

  /**
   * 置いてあった物がゆっくり消える演出（2026-12-17 脱出ポッドを壊したとき。ユーザー「1発で破壊できるが消えるエフェクトをゆっくり入れる」）。
   * root の下のメッシュを、少し沈ませながら薄くしていき、光の粒を上へ立ちのぼらせる。終わったら root ごと捨てる
   */
  fadeAway(root, seconds = 2.6, { width = 2, depth = 2 } = {}) {
    const meshes = root.getChildMeshes(false);
    for (const mesh of meshes) {
      mesh.isPickable = false;
      mesh.metadata = { ...(mesh.metadata ?? {}), noShadow: true };
    }
    this.fadeSparkMaterial ??= glowMaterial(this.scene, 'fade_spark_mat', '#63e3d1', 0.9);
    const baseY = root.position.y;
    const center = { x: root.position.x, y: baseY, z: root.position.z };
    const fades = (this.fades ??= []);
    fades.push({ root, meshes, age: 0, seconds, baseY, center, width, depth, sparkDebt: 0 });
  }

  updateFades(deltaSeconds) {
    const fades = this.fades;
    if (!fades?.length) return;
    for (let index = fades.length - 1; index >= 0; index -= 1) {
      const fade = fades[index];
      fade.age += deltaSeconds;
      const t = Math.min(1, fade.age / fade.seconds);
      // はじめはゆっくり、後半で一気に薄くなる。少し沈み、縦に縮む
      const alpha = 1 - t * t * (3 - 2 * t);
      for (const mesh of fade.meshes) if (!mesh.isDisposed()) mesh.visibility = alpha;
      fade.root.position.y = fade.baseY - t * t * 0.6;
      fade.root.scaling.y = 1 - t * 0.25;
      // 光の粒（消えていく間ずっと、だんだん少なく）
      fade.sparkDebt += deltaSeconds * 26 * (1 - t * 0.7);
      while (fade.sparkDebt >= 1) {
        fade.sparkDebt -= 1;
        const spark = MeshBuilder.CreateBox('fade_spark', { size: 0.07 + Math.random() * 0.06 }, this.scene);
        spark.material = this.fadeSparkMaterial;
        const sx = fade.center.x + (Math.random() - 0.5) * fade.width;
        const sz = fade.center.z + (Math.random() - 0.5) * fade.depth;
        const sy = fade.center.y + Math.random() * 2.2 * (1 - t * 0.6);
        const rise = 1.2 + Math.random() * 1.6;
        this.addTransient(spark, 0.9 + Math.random() * 0.6, (m, k) => {
          m.position.set(sx, sy + rise * k, sz);
          m.rotation.set(k * 4, k * 3, 0);
          m.visibility = 1 - k;
        });
      }
      if (t >= 1) {
        fade.root.dispose(false, false);
        fades.splice(index, 1);
      }
    }
  }

  addTransient(mesh, life, update) {
    mesh.isPickable = false;
    mesh.metadata = { noShadow: true };
    mesh.renderingGroupId = 1;
    this.transients.push({ mesh, life, maxLife: life, update });
  }

  update(deltaSeconds) {
    this.time += deltaSeconds;
    this.updateFades(deltaSeconds);
    this.updateTrails(deltaSeconds);
    for (let index = this.transients.length - 1; index >= 0; index -= 1) {
      const item = this.transients[index];
      item.life -= deltaSeconds;
      if (item.life <= 0) {
        item.update?.(item.mesh, 1); // 終わりの合図を取りこぼさないよう、消す前に t=1 で1回呼ぶ（描かれる前に消える）
        item.mesh.dispose();
        this.transients.splice(index, 1);
        continue;
      }
      item.update?.(item.mesh, 1 - item.life / item.maxLife);
    }
    // ソナーの柱と輪はゆっくり明滅させる（位置は動かさない）
    const wave = (Math.sin(this.time * 2.4) + 1) / 2;
    for (const meshes of this.sonarMeshes.values()) {
      meshes.beam.material.alpha = 0.14 + wave * 0.14;
      meshes.ring.material.alpha = 0.45 + wave * 0.45;
    }
  }

  /* ---------------- 画面上の命中判定 ---------------- */
  project(point) {
    const engine = this.scene.getEngine();
    const camera = this.scene.activeCamera;
    const width = engine.getRenderWidth();
    const height = engine.getRenderHeight();
    const projected = Vector3.Project(new Vector3(point.x, point.y, point.z), Matrix.Identity(), this.scene.getTransformMatrix(), camera.viewport.toGlobal(width, height));
    // レンダリング解像度 → CSSピクセル
    const scale = engine.getHardwareScalingLevel();
    return { x: projected.x * scale, y: projected.y * scale, depth: projected.z };
  }

  /**
   * 弾の線分 from→to と標的を画面に投影し、画面上で重なって見える最も手前（弾の出発点に近い）標的を返す。
   * @returns {{ target, point } | null} point は命中した位置（ワールド座標）
   */
  screenHitTest(from, to, targets, tolerancePx) {
    const a = this.project(from);
    const b = this.project(to);
    const camera = this.scene.activeCamera;
    const right = camera.getDirection(Vector3.Right());
    let best = null;
    for (const target of targets) {
      const c = this.project(target.center);
      if (c.depth < 0 || c.depth > 1) continue;
      const edge = this.project({ x: target.center.x + right.x * target.radius, y: target.center.y + right.y * target.radius, z: target.center.z + right.z * target.radius });
      const radiusPx = Math.hypot(edge.x - c.x, edge.y - c.y);
      const abx = b.x - a.x;
      const aby = b.y - a.y;
      const lengthSq = abx * abx + aby * aby || 1;
      const t = Math.max(0, Math.min(1, ((c.x - a.x) * abx + (c.y - a.y) * aby) / lengthSq));
      const distance = Math.hypot(a.x + abx * t - c.x, a.y + aby * t - c.y);
      if (distance > radiusPx + tolerancePx) continue;
      // 画面上の重なりだけでなく、弾の届く距離の内側にあることも確かめる
      const worldAlong = ((target.center.x - from.x) * (to.x - from.x) + (target.center.z - from.z) * (to.z - from.z)) / Math.max(1e-6, (to.x - from.x) ** 2 + (to.z - from.z) ** 2);
      if (worldAlong < -0.05 || worldAlong > 1.05) continue;
      if (!best || worldAlong < best.along) best = { target, along: worldAlong };
    }
    if (!best) return null;
    const along = Math.max(0, Math.min(1, best.along));
    return { target: best.target, point: { x: from.x + (to.x - from.x) * along, y: best.target.center.y, z: from.z + (to.z - from.z) * along } };
  }
}
