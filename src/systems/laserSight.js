/**
 * laserSight.js — レーザーサイトの光（2026-12-25 ユーザー「レーザーサイトをつけるとレーザーが照射され、構えてなくてもレーザー通りの弾が飛ぶ」）。
 * 銃に付けたレーザーから、弾が当たる所まで細い光の線を引き、当たる所に点を出す。
 * - 一人称: 弾と同じ線（目から画面の中央へ、fpAim.hitScan）の当たる所へ引く。構えていなくても出る。
 *   装填中・ボルトを引いている間など、銃を下げているときは消す（その間は撃てない）
 * - 三人称: 銃を手に取っている間、弾と同じ向き（向いている方）へ引く
 * 弾のばらつきは gunsmith.apply がレーザー付きの銃を 0 にする。
 */
const { Mesh, VertexData, MeshBuilder, StandardMaterial, Color3, Vector3 } = BABYLON;
const BEAM_NEAR = 0.0012; // 線の太さ（半径 m）: 銃の側
const BEAM_PER_METER = 0.0009; // 遠くでも見えるよう、離れた分だけ太くする（1mあたり）
const DOT_MIN = 0.018; // 点の大きさ（直径 m）
const DOT_PER_METER = 0.012;

export class LaserSight {
  constructor(game) {
    this.game = game;
    this.beam = null;
    this.dot = null;
    this.shown = null; // 今出している光 { color, from, to, hit }（確認用）
  }

  /** 毎フレーム（撃つ処理のあと） */
  update() {
    const line = this.trace();
    this.shown = line;
    if (!line) {
      this.beam?.setEnabled(false);
      this.dot?.setEnabled(false);
      return;
    }
    if (!this.beam) this.build();
    const color = Color3.FromHexString(line.color);
    this.beam.material.emissiveColor = color;
    this.dot.material.emissiveColor = Color3.Lerp(color, Color3.White(), 0.25);
    this.draw(line);
  }

  /** 光の始まりと終わり。出さないときは null */
  trace() {
    const { game } = this;
    const entry = game.hotbar.selectedEntry;
    const equip = entry && game.hotbar.isAvailable(entry) ? game.hotbar.equipOf(entry) : null;
    if (!equip?.laser || game.driving || game.riding || game.buildMode.active || game.reloadState) return null;
    const { fpAim } = game;
    if (fpAim.eyeMode) {
      const { view } = fpAim;
      if (!fpAim.firing || !view?.isGun || !view.laserAt || !view.raised || !view.root.isEnabled()) return null;
      const from = Vector3.TransformCoordinates(view.laserAt, view.gunNode.computeWorldMatrix(true));
      const shot = fpAim.hitScan(fpAim.direction(), equip.range, game.combat.targets());
      return { color: equip.laser, from, to: shot.point, hit: this.landed(fpAim.eye(), shot.point, equip.range), eye: fpAim.eye() };
    }
    // 三人称: 銃は使うときだけ手に取る
    const from = game.playerModel.weaponInHand && game.playerModel.aimWeight > 0.8 ? game.playerModel.muzzle?.() : null;
    if (!from) return null;
    const angle = game.player.facingAngle - Math.PI;
    const { x, z } = game.player.position;
    const origin = { x, y: game.playerFloor() + game.data.config.combat.aimHeight, z };
    const reach = game.caveExplorer.shotRange(origin, angle, equip.range);
    const end = { x: x + Math.sin(angle) * reach, y: origin.y, z: z + Math.cos(angle) * reach };
    const hit = game.renderer.effects.screenHitTest(origin, end, game.combat.targets(), game.data.config.combat.hitTolerancePx);
    const eye = game.cameraRig.camera.globalPosition;
    return { color: equip.laser, from: new Vector3(from.x, from.y, from.z), to: hit ? hit.point : { ...end, y: from.y }, hit: Boolean(hit), eye };
  }

  /** 射程の手前で何かに当たったか（空へ向けているときは点を出さない） */
  landed(eye, point, range) {
    return Math.hypot(point.x - eye.x, point.y - eye.y, point.z - eye.z) < range - 0.01;
  }

  build() {
    const { scene } = this.game;
    const material = (name, alpha) => {
      const m = new StandardMaterial(name, scene);
      m.diffuseColor = Color3.Black();
      m.specularColor = Color3.Black();
      m.disableLighting = true;
      m.backFaceCulling = false;
      m.alpha = alpha;
      return m;
    };
    // 線: 四角い断面の棒。両端の8点を毎フレーム書き換える
    const beam = new Mesh('laser_beam', scene);
    const data = new VertexData();
    data.positions = new Float32Array(24);
    data.normals = new Float32Array(24);
    data.indices = [0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7];
    data.applyToMesh(beam, true);
    beam.material = material('laser_beam_mat', 0.5);
    beam.alwaysSelectAsActiveMesh = true;
    const dot = MeshBuilder.CreateDisc('laser_dot', { radius: 0.5, tessellation: 20 }, scene);
    dot.material = material('laser_dot_mat', 1);
    dot.billboardMode = Mesh.BILLBOARDMODE_ALL;
    for (const mesh of [beam, dot]) {
      mesh.isPickable = false;
      mesh.applyFog = false;
    }
    this.positions = new Float32Array(24);
    this.beam = beam;
    this.dot = dot;
  }

  draw({ from, to, hit, eye }) {
    const end = new Vector3(to.x, to.y, to.z);
    const along = end.subtract(from).normalize();
    const side = Vector3.Cross(along, Math.abs(along.y) > 0.9 ? Vector3.Right() : Vector3.Up()).normalize();
    const up = Vector3.Cross(side, along);
    const p = this.positions;
    let i = 0;
    for (const at of [from, end]) {
      const r = BEAM_NEAR + Vector3.Distance(at, eye) * BEAM_PER_METER;
      for (const [a, b] of [[1, 1], [-1, 1], [-1, -1], [1, -1]]) {
        p[i] = at.x + (side.x * a + up.x * b) * r;
        p[i + 1] = at.y + (side.y * a + up.y * b) * r;
        p[i + 2] = at.z + (side.z * a + up.z * b) * r;
        i += 3;
      }
    }
    this.beam.updateVerticesData('position', p);
    this.beam.setEnabled(true);
    this.dot.setEnabled(hit);
    if (!hit) return;
    // 地面を浅い角度で照らすと点の下半分が埋まるので、点の半径が地面から出る分だけ目の方へ寄せる（画面の位置は変わらない）
    const distance = Vector3.Distance(end, eye);
    const size = DOT_MIN + distance * DOT_PER_METER;
    const slope = Math.max(0.12, Math.abs(eye.y - end.y) / Math.max(0.1, distance));
    const shift = Math.min(distance * 0.4, 0.03 + size / 2 / slope);
    this.dot.position.copyFrom(end).addInPlace(eye.subtract(end).normalize().scale(shift));
    this.dot.scaling.setAll(size * (1 - shift / Math.max(0.1, distance)));
  }
}
