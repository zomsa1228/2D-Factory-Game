/**
 * landingScene.js
 * 1.0.0 段階7b（仕様1.7）: 新しいワールドの始まりの着陸シーン。
 * 2026-12-17 ユーザー「最初の着陸は単なる脱出ポッドでいい。ポッドを破壊するとHub素材になる形」:
 * 脱出ポッドがパラシュートで降りてくる → 地面の手前で逆噴射して着地（揺れ・砂ぼこり）→ ハッチが倒れて主人公が出てくる
 * → Logi の自己紹介（タップで進む）→ 操作を返す。ポッドは飛び去らず、その場に「脱出ポッド」の設備として残る。
 * ポッドを壊す（採掘と同じ調べるボタンを1回。採掘のダイアログは出さない）と「Hubの部品一式」が出てきて、ポッドは光の粒になりながら
 * ゆっくり消える。部品で Hub を建てる手順は、ui/tutorialGuide.js（チュートリアルの案内）が示す（main.js の hitEscapePod）。
 * ポッドは Hub を建てる予定の広場の真ん中に降りる（main.escapePodSpot）。
 * 右上の✕でいつでも飛ばせる。シーン中は移動・操作を止め、HUD を隠す。
 * 2026-12-17 ユーザー「その時のキャラの動きがおかしい」: 降りてくる前からキャラが外に立っていた（一人称視点の処理が
 * 最初のフレームで表示に戻していた）のと、ハッチの前から spawn へ向かって歩き戻っていたのを直した。
 * 今は出てくるまで確実に隠し、ハッチの坂を下りて正面へ数歩だけ歩く
 */
import { ModelKit } from '../render/modelKit.js';
import { PALETTE, POD_HATCH, buildEscapePodModel } from '../render/models.js';
import { footprintCenter } from '../world/buildGrid.js';
import { el } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { padHint } from '../ui/padGlyphs.js';

const { TransformNode, MeshBuilder, StandardMaterial, Color3, Vector3 } = BABYLON;

const DESCEND_SECONDS = 5.2;
const DROP_HEIGHT = 44;
const RETRO_HEIGHT = 3.2; // ここから下は逆噴射
const CHUTE_HEIGHT = 5.2; // パラシュートの傘の高さ（ポッドの底から）
const STEP_OUT_FROM = 1.05; // 出てくる位置（ポッドの中心からハッチの方へ）
const STEP_OUT_TO = 3.1; // 歩いて止まる位置

function glowMat(scene, name, hex, alpha = 1) {
  const material = new StandardMaterial(name, scene);
  material.diffuseColor = Color3.Black();
  material.specularColor = Color3.Black();
  material.emissiveColor = Color3.FromHexString(hex);
  material.disableLighting = true;
  if (alpha < 1) material.alpha = alpha;
  return material;
}

/** 降りてくる脱出ポッド（設備と同じ形。ハッチは閉じている）＋パラシュート＋逆噴射の炎 */
function buildLandingPod(scene) {
  const { root, hatch } = buildEscapePodModel(scene, { opened: false, name: 'landing_pod' });
  // パラシュート（傘と4本の綱）。着地したら外れて、横へ流れながらしぼむ
  const chute = new TransformNode('landing_chute', scene);
  chute.parent = root;
  chute.position.y = 2.35;
  const chuteKit = new ModelKit(scene, 'landing_chute_mesh');
  chuteKit.cylinder(PALETTE.orange, 0.5, 4.2, 2.6, 0, CHUTE_HEIGHT - 2.35, 0, { tessellation: 10 });
  chuteKit.cylinder(PALETTE.helmet, 0.45, 2.6, 0.8, 0, CHUTE_HEIGHT - 1.85, 0, { tessellation: 10 });
  for (let i = 0; i < 4; i += 1) {
    const angle = (i / 4) * Math.PI * 2 + Math.PI / 4;
    const rim = 1.95;
    const length = Math.hypot(rim, CHUTE_HEIGHT - 2.35);
    const tilt = Math.atan2(rim, CHUTE_HEIGHT - 2.35);
    chuteKit.box(PALETTE.frame, 0.03, length, 0.03, 0, 0, 0, { rz: -Math.cos(angle) * tilt, rx: Math.sin(angle) * tilt });
  }
  chuteKit.build(chute);
  // 逆噴射の炎（底の下）
  const flame = MeshBuilder.CreateCylinder('landing_pod_flame', { height: 1.6, diameterTop: 1.6, diameterBottom: 0.1, tessellation: 8 }, scene);
  flame.convertToFlatShadedMesh();
  flame.material = glowMat(scene, 'landing_pod_flame_mat', '#ffb040', 0.85);
  flame.parent = root;
  flame.position.y = -0.8;
  flame.setEnabled(false);
  const lamp = MeshBuilder.CreateBox('landing_pod_lamp', { size: 0.12 }, scene);
  lamp.material = glowMat(scene, 'landing_pod_lamp_mat', PALETTE.lampRed);
  lamp.parent = root;
  lamp.position.set(0, 2.42, 0);
  for (const mesh of root.getChildMeshes(false)) {
    mesh.isPickable = false;
    mesh.metadata = { ...(mesh.metadata ?? {}), noShadow: mesh === flame || mesh === lamp };
  }
  return { root, hatch, chute, flame, lamp };
}

export class LandingScene {
  constructor(game) {
    this.game = game;
    this.scene = game.scene;
    this.phase = 'idle';
    this.time = 0;
    this.puffs = [];
    this.moveDirection = { x: 0, z: 0 };
  }

  get active() {
    return this.phase !== 'idle' && this.phase !== 'done';
  }

  /** 操作を止めるか（降りてくる〜会話の間） */
  get blocksInput() {
    return this.active;
  }

  /** 主人公がまだポッドの中か（一人称視点の処理などがキャラを表示に戻さないように） */
  get hidesPlayer() {
    return this.active && !this.playerOut;
  }

  start() {
    const game = this.game;
    const podDef = game.data.buildings.get('escape_pod');
    this.spot = game.escapePodSpot();
    const center = footprintCenter(this.spot.x, this.spot.z, podDef.size, this.spot.rotation);
    this.center = center;
    this.ground = game.factory.surfaceHeight(center.x, center.z);
    // ハッチは設備の正面（回転0で -Z）。回転に合わせた外向き
    const angle = (this.spot.rotation * Math.PI) / 2;
    this.exitDir = { x: -Math.sin(angle), z: -Math.cos(angle) };
    this.pod = buildLandingPod(this.scene);
    this.pod.root.position.set(center.x, this.ground + DROP_HEIGHT, center.z);
    this.pod.root.rotation.y = angle;
    game.renderer.addShadowCaster?.(this.pod.root);
    this.smokeMat = new StandardMaterial('lander_smoke', this.scene);
    this.smokeMat.diffuseColor = new Color3(0.8, 0.77, 0.7);
    this.smokeMat.emissiveColor = new Color3(0.36, 0.34, 0.31);
    this.smokeMat.specularColor = Color3.Black();
    this.smokeMat.alpha = 0.42;
    // 主人公はポッドの中: 出てくるまで隠す（hidesPlayer を見て、ほかの処理も表示に戻さない）
    this.playerOut = false;
    game.playerModel.root.setEnabled(false);
    this.zoomBefore = game.cameraRig.targetZoom;
    game.cameraRig.setZoom(Math.max(this.zoomBefore, 22));
    document.body.classList.add('is-intro');
    this.skipButton = el('button', {
      class: 'landing-skip',
      type: 'button',
      'aria-label': 'シーンを飛ばす',
      title: 'シーンを飛ばす',
      onclick: (event) => {
        event.stopPropagation();
        this.skip();
      },
    }, [el('span', { class: 'landing-skip__text', text: 'スキップ' }), padHint('B', null, 'btn__pad'), icon('skip-forward', { size: 14 })]);
    document.getElementById('ui-root')?.append(this.skipButton);
    this.phase = 'descend';
    this.time = 0;
    return this;
  }

  /** カメラが追う点（降りてくるポッドの少し下。出てきた後は主人公とポッドの間） */
  cameraTarget() {
    if (!this.pod) return null;
    const y = this.pod.root.position.y;
    const ground = this.ground;
    if (this.playerOut) {
      const player = this.game.player.position;
      return new Vector3((this.center.x + player.x) / 2, ground + 0.6, (this.center.z + player.z) / 2);
    }
    return new Vector3(this.center.x, ground + 0.6 + Math.max(0, y - ground) * 0.62, this.center.z);
  }

  puff(x, y, z, strength) {
    let entry = this.puffs.find((p) => p.life <= 0);
    if (!entry && this.puffs.length < 36) {
      const mesh = MeshBuilder.CreateIcoSphere('lander_puff', { radius: 0.32, subdivisions: 1, flat: true }, this.scene);
      mesh.material = this.smokeMat;
      mesh.isPickable = false;
      mesh.metadata = { noShadow: true };
      entry = { mesh, life: 0 };
      this.puffs.push(entry);
    }
    if (!entry) return;
    const angle = Math.random() * Math.PI * 2;
    entry.life = 1;
    entry.vx = Math.cos(angle) * (1 + Math.random()) * strength;
    entry.vz = Math.sin(angle) * (1 + Math.random()) * strength;
    entry.mesh.position.set(x, y, z);
    entry.mesh.scaling.setAll(0.5);
    entry.mesh.setEnabled(true);
  }

  update(dt) {
    if (!this.active) return;
    const game = this.game;
    this.time += dt;
    const pod = this.pod;
    // ほかの処理が表示に戻しても、出てくるまでは隠したまま
    if (!this.playerOut && game.playerModel.root.isEnabled()) game.playerModel.root.setEnabled(false);
    if (pod) pod.lamp.material.emissiveColor.set(Math.sin(this.time * 9) > 0 ? 1 : 0.25, 0.2, 0.15);
    const { x: cx, z: cz } = this.center;
    if (this.phase === 'descend') {
      // パラシュートでほぼ一定の速さで降り、地面の手前で逆噴射して減速する
      const t = Math.min(1, this.time / DESCEND_SECONDS);
      const height = DROP_HEIGHT * (1 - t) ** 1.35;
      pod.root.position.y = this.ground + height;
      const sway = 1 - t;
      pod.root.rotation.z = Math.sin(this.time * 1.3) * 0.07 * sway;
      pod.root.rotation.x = Math.cos(this.time * 1.1) * 0.05 * sway;
      pod.chute.rotation.z = -pod.root.rotation.z * 1.6;
      pod.chute.rotation.x = -pod.root.rotation.x * 1.6;
      const retro = height < RETRO_HEIGHT;
      pod.flame.setEnabled(retro);
      if (retro) {
        pod.flame.scaling.y = 0.7 + Math.random() * 0.6;
        if (!this.retroStarted) {
          this.retroStarted = true;
          game.audio?.play('hubThruster');
        }
        if (Math.random() < dt * 40) this.puff(cx, this.ground + 0.3, cz, 2.4);
      }
      if (t >= 1) {
        this.phase = 'touchdown';
        this.time = 0;
        pod.root.position.y = this.ground;
        pod.root.rotation.x = 0;
        pod.root.rotation.z = 0;
        pod.flame.setEnabled(false);
        game.audio?.play('hubTouchdown');
        game.cameraRig.shake(1.6);
        for (let i = 0; i < 14; i += 1) this.puff(cx, this.ground + 0.2, cz, 3.2);
        // パラシュートは外れて、横へ流れながらしぼむ
        const chutePos = pod.chute.getAbsolutePosition().clone();
        pod.chute.parent = null;
        pod.chute.position.copyFrom(chutePos);
        pod.chute.rotation.set(0, pod.root.rotation.y, 0);
        this.chuteDrift = { x: -this.exitDir.z, z: this.exitDir.x };
      }
    } else if (this.phase === 'touchdown') {
      // 着地の重み: 少し沈んで戻る
      const t = Math.min(1, this.time / 0.9);
      const squash = 1 - Math.sin(t * Math.PI) * 0.08 * (1 - t * 0.5);
      pod.root.scaling.set(2 - squash, squash, 2 - squash);
      if (this.time >= 1.2) {
        this.phase = 'door';
        this.time = 0;
        pod.root.scaling.setAll(1);
        game.audio?.play('doorOpen');
      }
    } else if (this.phase === 'door') {
      // ハッチが外へ倒れて、地面までの坂になる（最後に小さく跳ねる）
      const t = Math.min(1, this.time / 0.7);
      const fall = t * t;
      const bounce = t >= 1 ? Math.sin(Math.min(1, (this.time - 0.7) / 0.25) * Math.PI) * 0.06 : 0;
      pod.hatch.rotation.x = POD_HATCH.closed + (POD_HATCH.open - POD_HATCH.closed) * fall + bounce;
      if (t >= 1 && !this.hatchLanded) {
        this.hatchLanded = true;
        game.audio?.play('placeHeavy');
        for (let i = 0; i < 3; i += 1) this.puff(cx + this.exitDir.x * 1.8, this.ground + 0.1, cz + this.exitDir.z * 1.8, 0.7);
      }
      if (this.time >= 1.1 && !this.playerOut) {
        // 主人公がハッチの入口に現れ、坂を下りて正面へ歩く
        this.playerOut = true;
        const player = game.player;
        player.position.x = cx + this.exitDir.x * STEP_OUT_FROM;
        player.position.z = cz + this.exitDir.z * STEP_OUT_FROM;
        player.position.y = game.factory.surfaceHeight(player.position.x, player.position.z);
        player.velocity?.set?.(0, 0, 0);
        player.facingAngle = Math.atan2(-this.exitDir.x, -this.exitDir.z);
        game.playerModel.root.position.copyFrom(player.position);
        game.playerModel.root.setEnabled(true);
        this.walkTarget = { x: cx + this.exitDir.x * STEP_OUT_TO, z: cz + this.exitDir.z * STEP_OUT_TO };
      }
      if (this.playerOut) {
        const player = game.player;
        const dx = this.walkTarget.x - player.position.x;
        const dz = this.walkTarget.z - player.position.z;
        const distance = Math.hypot(dx, dz);
        // 歩く動きを付けるため、移動の入力として渡す（handleFrameInput が使う）。着いたら止まる
        const arrived = distance < 0.2 || this.time >= 3.6;
        const speed = Math.min(0.5, distance * 0.8);
        this.moveDirection = arrived ? { x: 0, z: 0 } : { x: (dx / distance) * speed, z: (dz / distance) * speed };
        if (arrived && !this.dialogStarted) {
          this.dialogStarted = true;
          this.phase = 'dialog';
          this.placePodBuilding();
          this.runDialog();
        }
      }
    }
    this.updateChute(dt);
    // 砂ぼこり
    for (const entry of this.puffs) {
      if (entry.life <= 0) continue;
      entry.life -= Math.min(dt, 0.1) * 0.8;
      entry.mesh.position.x += entry.vx * dt;
      entry.mesh.position.z += entry.vz * dt;
      entry.mesh.position.y += dt * 0.5;
      entry.mesh.scaling.setAll(0.6 + (1 - entry.life) * 1.8);
      if (entry.life <= 0) entry.mesh.setEnabled(false);
    }
  }

  /** 外れたパラシュート: 横へ流れながら地面へ落ちてしぼみ、消える */
  updateChute(dt) {
    const drift = this.chuteDrift;
    const chute = this.pod?.chute;
    if (!drift || !chute || chute.isDisposed()) return;
    this.chuteAge = (this.chuteAge ?? 0) + dt;
    const age = this.chuteAge;
    chute.position.x += drift.x * dt * 1.2;
    chute.position.z += drift.z * dt * 1.2;
    chute.position.y = Math.max(this.ground - 2.2, chute.position.y - dt * (1.2 + age));
    chute.scaling.y = Math.max(0.12, 1 - age * 0.45);
    chute.rotation.z = Math.min(0.9, age * 0.5);
    if (age > 3.2) {
      chute.dispose(false, false);
      this.chuteDrift = null;
    }
  }

  /** 降りてきたポッドを、設備の「脱出ポッド」に置き換える（ハッチが開いた形。以後は壊すまで残る） */
  placePodBuilding() {
    if (this.podPlaced) return;
    this.podPlaced = true;
    this.game.ensureHubSource();
    this.disposePod();
  }

  disposePod() {
    if (!this.pod) return;
    if (this.pod.chute && !this.pod.chute.isDisposed()) this.pod.chute.dispose(false, false);
    this.pod.root.dispose(false, false);
    this.pod = null;
    this.chuteDrift = null;
  }

  async runDialog() {
    const game = this.game;
    const story = game.story;
    const lines = (story.logi.intro ?? []).map((line) => ({ ...line, ...story.speakerOf(line.speaker) }));
    const last = lines.length > 1 ? lines.pop() : null;
    for (const line of lines) story.log.push({ speaker: line.speaker, text: line.text });
    await game.logiComms.playDialog(lines);
    if (this.phase !== 'dialog') return; // スキップ済み
    this.restoreControls();
    if (last) game.story.say([{ speaker: last.speaker, text: last.text }]);
    game.story.introDone = true;
    game.story.prime();
    this.finish();
  }

  restoreControls() {
    const game = this.game;
    document.body.classList.remove('is-intro');
    this.skipButton?.remove();
    this.skipButton = null;
    this.moveDirection = { x: 0, z: 0 };
    game.cameraRig.setZoom(this.zoomBefore ?? game.cameraRig.targetZoom);
    game.playerModel.root.setEnabled(true);
  }

  skip() {
    if (!this.active) return;
    const game = this.game;
    const wasDialog = this.phase === 'dialog';
    game.logiComms.clear();
    this.placePodBuilding();
    if (!this.playerOut) {
      // まだ中にいた: ポッドの正面（ハッチの先）に出しておく
      const player = game.player;
      player.position.x = this.center.x + this.exitDir.x * STEP_OUT_TO;
      player.position.z = this.center.z + this.exitDir.z * STEP_OUT_TO;
      player.position.y = game.factory.surfaceHeight(player.position.x, player.position.z);
      player.facingAngle = Math.atan2(-this.exitDir.x, -this.exitDir.z);
      this.playerOut = true;
    }
    this.restoreControls();
    game.story.introDone = true;
    game.story.prime();
    if (!wasDialog || !game.story.log.length) {
      game.story.say([
        { speaker: 'logi', text: '着陸を確認しました。私は会社から開拓のために派遣されたAI、Logi です。自己紹介は省略します。労災は出ません。' },
        { speaker: 'logi', text: 'Hubの部品はそのポッドに積んであります。ポッドを壊して取り出し、Hubを建ててください。' },
      ]);
    }
    this.finish();
  }

  finish() {
    if (this.phase !== 'done') this.game.audio?.play('welcome');
    this.phase = 'done';
    this.placePodBuilding();
    for (const entry of this.puffs) entry.mesh.dispose();
    this.puffs = [];
    this.smokeMat?.dispose();
    if (document.body.classList.contains('is-intro')) this.restoreControls();
    this.game.landing = null;
  }
}
