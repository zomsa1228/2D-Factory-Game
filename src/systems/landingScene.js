/**
 * landingScene.js
 * 1.0.0 段階7b（仕様1.7）: 新しいワールドの始まりの着陸シーン。
 * 2026-12-17 ユーザー「最初の着陸は単なる脱出ポッドでいい。ポッドを破壊するとHub素材になる形」:
 * 脱出ポッドがパラシュートで降りてくる → 地面の手前で逆噴射して着地（揺れ・砂ぼこり）→ ハッチが倒れて主人公が出てくる
 * → Logi の自己紹介（タップで進む）→ 操作を返す。ポッドは飛び去らず、その場に「脱出ポッド」の設備として残る。
 * ポッドを壊す（採掘と同じ調べるボタンを1回。採掘のダイアログは出さない）と「Hubの部品一式」が出てきて、ポッドは光の粒になりながら
 * ゆっくり消える。部品で Hub を建てる手順は、下の HubBuildGuide（建築チュートリアルの専用ダイアログ）が案内する（main.js の hitEscapePod）。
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
import { keyActionText, padActionHint, padHint } from '../ui/padGlyphs.js';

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

/* ------------------------------------------------------------------ */
/**
 * Hub 建築のチュートリアル（2026-12-17 ユーザー「Hub建築は建築チュートリアルなので専用の指示を専用ダイアログで出したい」）。
 * 脱出ポッドを壊して Hubの部品一式 を取り出したら出す、手順つきの小さなダイアログ。
 * ①建築メニューを開く ②「Hub・特殊」の Hub を選ぶ ③広場に置く を、できた順にチェックしていき、
 * 今やる所の建築メニューのタブ・ボタンを光らせる。Hub を置いたら「完了」を出して閉じる。右上の✕で閉じても、
 * 左上の「はじまり」の「手順を見る」でまた開ける。遊びは止めない（モーダルにしない）
 */
const GUIDE_STYLE = `
.hub-guide { position: absolute; z-index: 30; left: calc(10px + var(--safe-left, 0px)); top: calc(214px + var(--safe-top, 0px));
  width: min(300px, calc(100% - 20px)); box-sizing: border-box; padding: 12px 14px 12px; color: #e8e4da;
  background: rgba(18, 21, 26, 0.92); border: 1px solid rgba(242, 178, 51, 0.55); border-left: 3px solid #f2b233;
  clip-path: polygon(0 0, calc(100% - 12px) 0, 100% 12px, 100% 100%, 0 100%); pointer-events: auto;
  animation: hub-guide-in 0.35s ease-out; }
.hub-guide[hidden] { display: none; }
@keyframes hub-guide-in { from { opacity: 0; transform: translateX(-12px); } to { opacity: 1; transform: none; } }
.hub-guide .ui-close-x { position: absolute; top: 6px; right: 8px; width: 26px; height: 26px; min-width: 0; min-height: 0; padding: 0; }
.hub-guide__eyebrow { font-size: 11px; letter-spacing: 0.12em; color: #f2b233; }
.hub-guide__title { margin: 2px 0 6px; font-size: 16px; font-weight: 700; }
.hub-guide__lead { margin: 0 0 8px; font-size: 12px; line-height: 1.5; color: #c9c4b8; }
.hub-guide__steps { list-style: none; margin: 0; padding: 0; display: grid; gap: 6px; }
.hub-guide__step { display: grid; grid-template-columns: 22px 1fr; gap: 8px; align-items: start; font-size: 13px; line-height: 1.45; opacity: 0.55; }
.hub-guide__step.is-now { opacity: 1; }
.hub-guide__step.is-done { opacity: 0.6; }
.hub-guide__step.is-done .hub-guide__text { text-decoration: line-through; text-decoration-color: rgba(232, 228, 218, 0.5); }
.hub-guide__num { display: grid; place-items: center; width: 22px; height: 22px; border: 1px solid rgba(232, 228, 218, 0.5); font-size: 12px; font-weight: 700; }
.hub-guide__step.is-now .hub-guide__num { background: #f2b233; border-color: #f2b233; color: #15171b; }
.hub-guide__step.is-done .hub-guide__num { background: #5fe0c8; border-color: #5fe0c8; color: #15171b; }
.hub-guide__sub { display: block; font-size: 11px; color: #a9a497; }
.hub-guide__key { display: inline-block; min-width: 1.4em; padding: 0 4px; margin: 0 2px; border: 1px solid rgba(232, 228, 218, 0.6); font-size: 11px; text-align: center; }
.hub-guide.is-complete { border-color: rgba(95, 224, 200, 0.7); border-left-color: #5fe0c8; }
.hub-guide.is-complete .hub-guide__eyebrow { color: #5fe0c8; }
.palette-tabs .tab.is-guide, .palette-item.is-guide { outline: 2px solid #f2b233; outline-offset: -2px; animation: hub-guide-pulse 1.1s ease-in-out infinite; }
@keyframes hub-guide-pulse { 50% { outline-color: rgba(242, 178, 51, 0.25); } }
.hud-task__guide { margin-top: 6px; padding: 3px 10px; font-size: 12px; }
body.is-touch .hub-guide { top: calc(170px + var(--safe-top, 0px)); }
@media (max-width: 600px) {
  .hub-guide { top: calc(150px + var(--safe-top, 0px)); left: 8px; width: calc(100% - 16px); padding: 9px 11px; }
  .hub-guide__lead { display: none; }
  .hub-guide__step:not(.is-now) { display: none; } /* 2.18.3: 縦画面は今の手順だけ（下の操作ボタンを覆っていた） */
  .hub-guide__title { font-size: 14px; margin-bottom: 4px; }
  .hub-guide__step { font-size: 12px; }
}
body.is-compact-portrait .hub-guide { top: calc(var(--pc-task-bottom, 140px) + 6px); }
/* 2.18.3: 狭い画面の建築中は、置き場所が見えるよう、今の手順だけの小さな札にする（画面の真ん中を覆っていた） */
/* 横画面の低い画面: 左の操作ボタン・スティックに重ならないよう、左上の課題の札の右に、今の手順だけで出す */
@media (orientation: landscape) and (max-height: 520px) {
  .hub-guide, body.is-touch .hub-guide { top: calc(50px + var(--safe-top, 0px)); left: calc(min(200px, 26 * var(--vw, 1vw)) + 18px + var(--safe-left, 0px)); width: min(260px, calc(30 * var(--vw, 1vw))); padding: 6px 34px 6px 10px; }
  .hub-guide.is-building .hub-guide__sub { display: none; }
  .hub-guide .hub-guide__eyebrow, .hub-guide .hub-guide__lead, .hub-guide .hub-guide__step:not(.is-now) { display: none; }
  .hub-guide .hub-guide__title { font-size: 13px; margin: 0 0 3px; }
  .hub-guide .hub-guide__step { font-size: 11px; }
}
@media (max-width: 600px), (max-height: 500px) {
  .hub-guide.is-building { padding: 6px 36px 6px 10px; }
  .hub-guide.is-building .hub-guide__eyebrow,
  .hub-guide.is-building .hub-guide__title,
  .hub-guide.is-building .hub-guide__lead,
  .hub-guide.is-building .hub-guide__step:not(.is-now) { display: none; }
}
`;

const LEAD_TEXT = 'Hub は納品と技術解放の拠点です。取り出した部品一式で、好きな所に1つだけ建てられます。ポッドがあった広場が平らでおすすめです。';

export class HubBuildGuide {
  constructor(game, uiRoot) {
    this.game = game;
    this.uiRoot = uiRoot;
    this.root = null;
    this.timer = null;
  }

  get isOpen() {
    return Boolean(this.root && !this.root.hidden);
  }

  /** 今どこまでできたか（0=建築メニューを開く, 1=Hub を選ぶ, 2=置く, 3=完了） */
  step() {
    const game = this.game;
    if (game.hubBuilding) return 3;
    const build = game.buildMode;
    if (!build?.active) return 0;
    if (build.selectedTypeId !== 'hub' || build.removeMode) return 1;
    return 2;
  }

  open() {
    if (this.game.hubBuilding) return;
    if (!document.getElementById('hub-guide-style')) {
      document.head.append(el('style', { id: 'hub-guide-style', text: GUIDE_STYLE }));
    }
    if (!this.root) this.build();
    this.root.hidden = false;
    this.root.classList.remove('is-complete');
    this.eyebrow.textContent = '建築チュートリアル';
    this.title.textContent = 'Hub を建てよう';
    this.lead.textContent = LEAD_TEXT;
    this.completedAt = null;
    this.lastStep = -1;
    this.refresh();
    clearInterval(this.timer);
    this.timer = setInterval(() => this.refresh(), 250);
  }

  close() {
    clearInterval(this.timer);
    this.timer = null;
    if (this.root) this.root.hidden = true;
    this.highlight(-1);
  }

  build() {
    const close = el('button', {
      class: 'ui-close-x',
      type: 'button',
      'aria-label': '閉じる',
      title: '閉じる',
      onclick: (event) => {
        event.stopPropagation();
        this.close();
      },
    }, [icon('x')]);
    this.eyebrow = el('div', { class: 'hub-guide__eyebrow', text: '建築チュートリアル' });
    this.title = el('div', { class: 'hub-guide__title', text: 'Hub を建てよう' });
    this.lead = el('p', { class: 'hub-guide__lead', text: LEAD_TEXT });
    this.list = el('ol', { class: 'hub-guide__steps' });
    // 遊びは止めないので、モーダルにはしない（コントローラーの自動フォーカスの対象外）
    this.root = el('section', { class: 'hub-guide', role: 'region', 'aria-label': '建築チュートリアル: Hub を建てる' }, [close, this.eyebrow, this.title, this.lead, this.list]);
    this.root.addEventListener('pointerdown', (event) => event.stopPropagation());
    this.uiRoot.append(this.root);
  }

  stepContent(index) {
    const touch = document.body.classList.contains('is-touch');
    const key = (text) => el('span', { class: 'hub-guide__key', text });
    if (index === 0) {
      return [
        el('span', { class: 'hub-guide__text' }, touch
          ? ['右上の「建築」ボタンで建築メニューを開く']
          : ['建築メニューを開く（', keyActionText('build', 'hub-guide__key kb-only'), padActionHint('build'), ' か右上の「建築」）']),
      ];
    }
    if (index === 1) {
      return [
        el('span', { class: 'hub-guide__text', text: 'タブ「Hub・特殊」を開いて「Hub」を選ぶ' }),
        el('span', { class: 'hub-guide__sub', text: '光っている所を押してください' }),
      ];
    }
    return [
      el('span', { class: 'hub-guide__text', text: '枠が緑の所に置く' }),
      el('span', { class: 'hub-guide__sub' }, touch
        ? ['置きたい所をタップして「設置する」で決定。5×5 なので広い所に']
        : ['クリックで決定。', key('R'), 'で向きを回せます。5×5 なので広い所に']),
    ];
  }

  refresh() {
    if (!this.root || this.root.hidden) return;
    const now = this.step();
    this.root.classList.toggle('is-building', Boolean(this.game.buildMode?.active) && now < 3);
    if (now >= 3) {
      this.highlight(-1);
      if (!this.completedAt) {
        this.completedAt = performance.now();
        this.root.classList.add('is-complete');
        this.eyebrow.textContent = '建築チュートリアル 完了';
        this.title.textContent = 'Hub を建てました';
        this.lead.textContent = 'これで会社と回線がつながりました。Hub を調べると納品と技術の解放ができます。左上の課題を進めましょう。';
        this.list.replaceChildren();
      } else if (performance.now() - this.completedAt > 5000) this.close();
      return;
    }
    if (now !== this.lastStep || this.touchWas !== document.body.classList.contains('is-touch')) {
      this.lastStep = now;
      this.touchWas = document.body.classList.contains('is-touch');
      this.list.replaceChildren(...[0, 1, 2].map((index) => el('li', {
        class: `hub-guide__step${index < now ? ' is-done' : index === now ? ' is-now' : ''}`,
      }, [el('span', { class: 'hub-guide__num' }, [index < now ? icon('check', { size: 12, label: '済み' }) : String(index + 1)]), el('span', {}, this.stepContent(index))])));
    }
    this.highlight(now);
  }

  /** 建築メニューの「Hub・特殊」タブと Hub のボタンを光らせる（建築メニューは描き直されるので毎回付け直す） */
  highlight(now) {
    const palette = this.game.hud?.buildPalette;
    if (!palette) return;
    const build = this.game.buildMode;
    for (const node of palette.querySelectorAll('.is-guide')) node.classList.remove('is-guide');
    if (now !== 1) return;
    if (build.category !== 'special') palette.querySelector('.palette-tabs .tab[data-category="special"]')?.classList.add('is-guide');
    else palette.querySelector('.palette-item[data-type="hub"]')?.classList.add('is-guide');
  }
}
