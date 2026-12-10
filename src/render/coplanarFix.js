/**
 * coplanarFix.js — ぴったり重なった面のちらつき（Z ファイティング）を、モデルを作った時点で取り除く。
 *
 * 2026-12-10 ユーザー「一人称視点のときにポリゴン同士がぴったし重なってる場所がありバグり散らかしてる」。
 * 設備・乗り物のモデルは箱を組み合わせて作るので、帯・パネル・縞などの部品の面が本体の面と
 * 同じ平面に乗っている所が多い（調べた時点で 49 種類）。同じ平面に違う色の面が2枚あると、
 * どちらが手前かが画素ごとに揺れてちらつく。一人称では目の前まで描くため、とくに目立っていた。
 *
 * やり方: モデルの全部の三角形から「同じ向き・同じ平面（2.5mm 以内）・色が違う・重なっている」組を探し、
 * 小さい方（＝本体の上に貼った飾り）の面を外へ 3mm だけ押し出す。形はほとんど変わらず、飾りがいつも手前に出る。
 * 同じ種類のモデルは毎回同じ形なので、どの頂点をどれだけ動かすかは key ごとに覚えておき、2台目からは当てるだけにする。
 */
const { Vector3, Matrix, VertexBuffer } = BABYLON;

const PUSH = 0.003; // 押し出す量（ブロック単位、3mm）
const PLANE_TOLERANCE = 0.0025; // 同じ平面とみなす距離（2.5mm。これより近いと遠目でちらつく）
const NORMAL_DOT = 0.999; // 同じ向きとみなす内積
const MIN_OVERLAP = 1e-5; // これより小さい重なりは無視（辺が触れているだけ）

const cache = new Map();

/** 動かせるメッシュ（ジオメトリを他と共有していない、三角形を持つ） */
function editableMeshes(root) {
  const list = root.getChildMeshes ? root.getChildMeshes(false) : [];
  if (root.getTotalVertices) list.unshift(root);
  return list.filter((mesh) => {
    if (!mesh.geometry || mesh.isAnInstance || mesh.sourceMesh) return false;
    if (mesh.geometry.meshes?.length > 1) return false;
    return Boolean(mesh.getVerticesData(VertexBuffer.PositionKind) && mesh.getIndices()?.length);
  });
}

/**
 * root 以下のメッシュの重なった面を離す。key を渡すと、同じ key の2回目からは計算を省く。
 * @param {BABYLON.Node} root
 * @param {string} [key]
 */
export function separateCoplanarFaces(root, key) {
  if (!root) return root;
  const meshes = editableMeshes(root);
  if (!meshes.length) return root;
  // 3枚以上が重なっていると、1回押しただけでは押した面どうしがまた重なるので、なくなるまで（最大4回）繰り返す
  let plans = key ? cache.get(key) : null;
  if (!plans || plans.meshCount !== meshes.length) {
    plans = { meshCount: meshes.length, steps: [] };
    for (let round = 0; round < 4; round++) {
      const plan = makePlan(root, meshes);
      if (!plan.edits.length) break;
      applyPlan(meshes, plan);
      plans.steps.push(plan);
    }
    if (key) cache.set(key, plans);
    return root;
  }
  for (const plan of plans.steps) applyPlan(meshes, plan);
  return root;
}

function applyPlan(meshes, plan) {
  for (const { meshIndex, moves } of plan.edits) {
    const mesh = meshes[meshIndex];
    const positions = mesh.getVerticesData(VertexBuffer.PositionKind);
    if (!positions) continue;
    const copy = Float32Array.from(positions);
    for (const [vertex, dx, dy, dz] of moves) {
      if (vertex * 3 + 2 >= copy.length) continue;
      copy[vertex * 3] += dx;
      copy[vertex * 3 + 1] += dy;
      copy[vertex * 3 + 2] += dz;
    }
    mesh.setVerticesData(VertexBuffer.PositionKind, copy, mesh.isVertexBufferUpdatable?.(VertexBuffer.PositionKind) ?? false);
    mesh.refreshBoundingInfo?.();
  }
}

/** どの頂点をどれだけ動かすかを計算する */
function makePlan(root, meshes) {
  root.computeWorldMatrix?.(true);
  const rootInverse = Matrix.Invert(root.getWorldMatrix ? root.getWorldMatrix() : Matrix.Identity());
  const tris = [];
  const toLocal = [];
  meshes.forEach((mesh, meshIndex) => {
    mesh.computeWorldMatrix(true);
    const matrix = mesh.getWorldMatrix().multiply(rootInverse);
    toLocal[meshIndex] = Matrix.Invert(matrix);
    const positions = mesh.getVerticesData(VertexBuffer.PositionKind);
    const colors = mesh.getVerticesData(VertexBuffer.ColorKind);
    const indices = mesh.getIndices();
    const material = mesh.material;
    if (material && material.alpha < 0.99) return; // 半透明（ガラスなど）は対象外
    const base = material ? material.uniqueId : -1;
    const point = (i) => Vector3.TransformCoordinates(new Vector3(positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]), matrix);
    for (let t = 0; t + 2 < indices.length; t += 3) {
      const ia = indices[t];
      const ib = indices[t + 1];
      const ic = indices[t + 2];
      const a = point(ia);
      const b = point(ib);
      const c = point(ic);
      const normal = Vector3.Cross(b.subtract(a), c.subtract(a));
      const length = normal.length();
      if (length < 2e-6) continue;
      normal.scaleInPlace(1 / length);
      const colorKey = colors ? `${base}|${colors[ia * 4].toFixed(3)},${colors[ia * 4 + 1].toFixed(3)},${colors[ia * 4 + 2].toFixed(3)}` : `${base}`;
      tris.push({ meshIndex, verts: [ia, ib, ic], a, b, c, normal, d: Vector3.Dot(normal, a), area: length / 2, colorKey, order: tris.length });
    }
  });

  // 向きのます目（0.1 刻み）でまとめ、平面までの距離で並べて、近いものだけ比べる。
  // ます目の境にかかる向きもあるので、となりのます目（3×3×3）も見る
  const cellOf = (n) => [Math.round(n.x * 10), Math.round(n.y * 10), Math.round(n.z * 10)];
  const cells = new Map();
  for (const tri of tris) {
    const key = cellOf(tri.normal).join(',');
    if (!cells.has(key)) cells.set(key, []);
    cells.get(key).push(tri);
  }
  for (const list of cells.values()) list.sort((p, q) => p.d - q.d);
  const pushes = new Map(); // `${meshIndex}:${vertex}` → { meshIndex, vertex, dir }
  for (const A of tris) {
    const [cx, cy, cz] = cellOf(A.normal);
    for (let ox = -1; ox <= 1; ox++) for (let oy = -1; oy <= 1; oy++) for (let oz = -1; oz <= 1; oz++) {
      const list = cells.get(`${cx + ox},${cy + oy},${cz + oz}`);
      if (!list) continue;
      // A.d - PLANE_TOLERANCE 以上の最初の位置を二分探索
      let lo = 0;
      let hi = list.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (list[mid].d < A.d - PLANE_TOLERANCE) lo = mid + 1;
        else hi = mid;
      }
      for (let j = lo; j < list.length && list[j].d <= A.d + PLANE_TOLERANCE; j++) {
        const B = list[j];
        if (B.order <= A.order) continue; // 組は1回だけ見る
        if (A.colorKey === B.colorKey) continue;
        if (Vector3.Dot(A.normal, B.normal) < NORMAL_DOT) continue;
        if (overlapArea(A, B) < MIN_OVERLAP) continue;
        // 小さい方（同じなら後から足した方）を外へ出す
        const loser = A.area < B.area - 1e-6 ? A : B.area < A.area - 1e-6 ? B : B;
        for (const vertex of loser.verts) {
          const id = `${loser.meshIndex}:${vertex}`;
          if (!pushes.has(id)) pushes.set(id, { meshIndex: loser.meshIndex, vertex, dir: loser.normal });
        }
      }
    }
  }
  const byMesh = new Map();
  for (const { meshIndex, vertex, dir } of pushes.values()) {
    const local = Vector3.TransformNormal(dir.scale(PUSH), toLocal[meshIndex]);
    if (!byMesh.has(meshIndex)) byMesh.set(meshIndex, []);
    byMesh.get(meshIndex).push([vertex, local.x, local.y, local.z]);
  }
  return { edits: [...byMesh.entries()].map(([meshIndex, moves]) => ({ meshIndex, moves })) };
}

/** 同じ平面の2つの三角形が重なる面積（平面に一番近い軸の2Dに落として、凸多角形の切り抜きで求める） */
function overlapArea(A, B) {
  const n = A.normal;
  const ax = Math.abs(n.x);
  const ay = Math.abs(n.y);
  const az = Math.abs(n.z);
  const project = ax >= ay && ax >= az ? (v) => [v.y, v.z] : ay >= az ? (v) => [v.x, v.z] : (v) => [v.x, v.y];
  let subject = [A.a, A.b, A.c].map(project);
  let clip = [B.a, B.b, B.c].map(project);
  // 境界箱が離れていれば重ならない（ほとんどの組はここで終わる）
  const box = (poly) => [Math.min(...poly.map((p) => p[0])), Math.max(...poly.map((p) => p[0])), Math.min(...poly.map((p) => p[1])), Math.max(...poly.map((p) => p[1]))];
  const sb = box(subject);
  const cb = box(clip);
  if (sb[1] <= cb[0] || cb[1] <= sb[0] || sb[3] <= cb[2] || cb[3] <= sb[2]) return 0;
  if (signedArea(subject) < 0) subject = subject.reverse();
  if (signedArea(clip) < 0) clip = clip.reverse();
  let output = subject;
  for (let i = 0; i < clip.length && output.length; i++) {
    const [x1, y1] = clip[i];
    const [x2, y2] = clip[(i + 1) % clip.length];
    const inside = ([x, y]) => (x2 - x1) * (y - y1) - (y2 - y1) * (x - x1) >= -1e-9;
    const cross = ([px, py], [qx, qy]) => {
      const a1 = y2 - y1;
      const b1 = x1 - x2;
      const c1 = a1 * x1 + b1 * y1;
      const a2 = qy - py;
      const b2 = px - qx;
      const c2 = a2 * px + b2 * py;
      const det = a1 * b2 - a2 * b1;
      if (Math.abs(det) < 1e-12) return [qx, qy];
      return [(b2 * c1 - b1 * c2) / det, (a1 * c2 - a2 * c1) / det];
    };
    const input = output;
    output = [];
    for (let k = 0; k < input.length; k++) {
      const current = input[k];
      const previous = input[(k + input.length - 1) % input.length];
      if (inside(current)) {
        if (!inside(previous)) output.push(cross(previous, current));
        output.push(current);
      } else if (inside(previous)) output.push(cross(previous, current));
    }
  }
  return output.length < 3 ? 0 : Math.abs(signedArea(output));
}

function signedArea(poly) {
  let sum = 0;
  for (let i = 0; i < poly.length; i++) {
    const [x1, y1] = poly[i];
    const [x2, y2] = poly[(i + 1) % poly.length];
    sum += x1 * y2 - x2 * y1;
  }
  return sum / 2;
}
