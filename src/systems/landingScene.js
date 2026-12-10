/**
 * landingScene.js
 * 1.0.0 段階7b（仕様1.7）: 新しいワールドの始まりの着陸シーン。
 * 納品シャトルの帰還と同じ見せ方で、着陸船がスラスターを噴かしながら降りてくる → 着地（揺れ・砂ぼこり）→
 * ハッチが開いて主人公が出てくる → Logi の自己紹介（タップで進む）→ 着陸船は会社に回収されて飛び去る。
 * 右上の✕でいつでも飛ばせる。シーン中は移動・操作を止め、HUD を隠す。
 */
import { ModelKit } from '../render/modelKit.js';
import { PALETTE } from '../render/models.js';
import { el } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { padHint } from '../ui/padGlyphs.js';

const { TransformNode, MeshBuilder, StandardMaterial, Color3, Vector3 } = BABYLON;

const DESCEND_SECONDS = 5.5;
const DROP_HEIGHT = 48;
const LEAVE_SECONDS = 4.5;

function glowMat(scene, name, hex, alpha = 1) {
  const material = new StandardMaterial(name, scene);
  material.diffuseColor = Color3.Black();
  material.specularColor = Color3.Black();
  material.emissiveColor = Color3.FromHexString(hex);
  material.disableLighting = true;
  if (alpha < 1) material.alpha = alpha;
  return material;
}

/** 着陸船（シャトルと同じ配色・形の大きい版。4本脚とハッチ） */
function buildLander(scene) {
  const root = new TransformNode('lander_root', scene);
  const kit = new ModelKit(scene, 'lander');
  kit.cylinder(PALETTE.helmet, 2.2, 2.0, 1.2, 0, 0.5, 0, { tessellation: 10 });
  kit.cylinder(PALETTE.panelShade, 0.24, 2.12, 2.12, 0, 1.05, 0, { tessellation: 10 });
  kit.cylinder(PALETTE.orange, 0.5, 1.22, 0.5, 0, 2.7, 0, { tessellation: 10 });
  kit.cylinder(PALETTE.frame, 0.4, 0.2, 0.12, 0, 3.2, 0, { tessellation: 6 }); // アンテナの付け根
  kit.box(PALETTE.visor, 0.6, 0.34, 0.1, 0, 2.0, -0.78);
  kit.cylinder(PALETTE.rubber, 0.42, 1.0, 1.4, 0, 0.1, 0, { tessellation: 10 }); // ノズル
  kit.hazardStripe(1.6, 0.08, 0.06, 0, 1.35, -0.92, 'x', 6);
  for (let i = 0; i < 4; i += 1) {
    const angle = (i / 4) * Math.PI * 2 + Math.PI / 4;
    const cx = Math.cos(angle);
    const cz = Math.sin(angle);
    kit.box(PALETTE.frame, 0.12, 1.4, 0.12, cx * 1.05, -0.05, cz * 1.05, { rz: -cx * 0.45, rx: cz * 0.45 });
    kit.cylinder(PALETTE.frameLight, 0.08, 0.5, 0.5, cx * 1.35, -0.05, cz * 1.35, { tessellation: 6 }); // 足
  }
  kit.build(root);
  // ハッチ（西側。開くと下へ倒れて足場になる）
  const hatch = new TransformNode('lander_hatch', scene);
  hatch.parent = root;
  hatch.position.set(-0.98, 0.55, 0);
  hatch.rotation.y = Math.PI / 2;
  const hatchKit = new ModelKit(scene, 'lander_hatch_mesh');
  hatchKit.box(PALETTE.panel, 0.8, 1.3, 0.08, 0, 0, 0);
  hatchKit.hazardStripe(0.8, 0.08, 0.1, 0, 1.2, 0, 'x', 4);
  hatchKit.build(hatch);
  const lamp = MeshBuilder.CreateBox('lander_lamp', { size: 0.14 }, scene);
  lamp.material = glowMat(scene, 'lander_lamp_mat', PALETTE.lampRed);
  lamp.parent = root;
  lamp.position.set(0, 3.45, 0);
  // 炎（シャトルと同じ形）と、着地の砂ぼこり
  const flame = MeshBuilder.CreateCylinder('lander_flame', { height: 2.4, diameterTop: 1.1, diameterBottom: 0, tessellation: 8 }, scene);
  flame.convertToFlatShadedMesh();
  flame.material = glowMat(scene, 'lander_flame_mat', '#ffb040');
  flame.parent = root;
  flame.position.y = -1.1;
  const core = MeshBuilder.CreateCylinder('lander_flame_core', { height: 1.4, diameterTop: 0.55, diameterBottom: 0, tessellation: 6 }, scene);
  core.material = glowMat(scene, 'lander_flame_core_mat', '#fff2c0');
  core.parent = root;
  core.position.y = -0.6;
  for (const mesh of root.getChildMeshes(false)) {
    mesh.isPickable = false;
    mesh.metadata = { ...(mesh.metadata ?? {}), noShadow: mesh === flame || mesh === core || mesh === lamp };
  }
  return { root, hatch, flame, core, lamp };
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

  /** 操作を止めるか（降りてくる〜会話の間。飛び去る間は動ける） */
  get blocksInput() {
    return this.active && this.phase !== 'leave';
  }

  start() {
    const game = this.game;
    const spawn = game.layout.spawn;
    this.spot = this.findSpot(spawn);
    this.ground = game.factory.surfaceHeight(this.spot.x, this.spot.z);
    this.lander = buildLander(this.scene);
    this.lander.root.position.set(this.spot.x, this.ground + DROP_HEIGHT, this.spot.z);
    // ハッチ（船の -X 側）を spawn の方へ向ける
    const toX = spawn.x - this.spot.x;
    const toZ = spawn.z - this.spot.z;
    const toLength = Math.hypot(toX, toZ) || 1;
    this.exitDir = { x: toX / toLength, z: toZ / toLength };
    this.lander.root.rotation.y = Math.atan2(this.exitDir.z, -this.exitDir.x);
    game.renderer.addShadowCaster?.(this.lander.root);
    this.smokeMat = new StandardMaterial('lander_smoke', this.scene);
    this.smokeMat.diffuseColor = new Color3(0.8, 0.77, 0.7);
    this.smokeMat.emissiveColor = new Color3(0.36, 0.34, 0.31);
    this.smokeMat.specularColor = Color3.Black();
    this.smokeMat.alpha = 0.42;
    // 主人公は船の中: 隠しておく。出てくる位置は船のハッチの前
    game.playerModel.root.setEnabled(false);
    this.zoomBefore = game.cameraRig.targetZoom;
    game.cameraRig.setZoom(Math.max(this.zoomBefore, 24));
    document.body.classList.add('is-intro');
    this.skipButton = el('button', {
      class: 'ui-close-x landing-skip',
      type: 'button',
      'aria-label': 'シーンを飛ばす',
      title: 'シーンを飛ばす',
      onclick: (event) => {
        event.stopPropagation();
        this.skip();
      },
    }, [el('span', { class: 'landing-skip__text', text: 'スキップ' }), padHint('B', null, 'btn__pad'), icon('x')]);
    document.getElementById('ui-root')?.append(this.skipButton);
    this.phase = 'descend';
    this.time = 0;
    game.audio?.play('hubThruster');
    return this;
  }

  /** 着陸する場所: spawn の横で、木・岩・設備のない所（脚が木に刺さらないように） */
  findSpot(spawn) {
    const game = this.game;
    const clear = (cx, cz) => {
      for (let dx = -2; dx <= 2; dx += 1) {
        for (let dz = -2; dz <= 2; dz += 1) {
          const x = Math.floor(cx) + dx;
          const z = Math.floor(cz) + dz;
          if (game.grid.get(x, z)) return false;
          if (game.factory.isWaterCell?.(x, z)) return false;
        }
      }
      return true;
    };
    const tries = [[4.2, -0.5], [-4.2, -0.5], [4.2, -3.5], [-4.2, -3.5], [0, -5.5], [6.5, -2], [-6.5, -2], [3, -7]];
    for (const [ox, oz] of tries) {
      if (clear(spawn.x + ox, spawn.z + oz)) return { x: spawn.x + ox, z: spawn.z + oz };
    }
    return { x: spawn.x + 4.2, z: spawn.z - 0.5 };
  }

  /** カメラが追う点（降りてくる船の少し下） */
  cameraTarget() {
    if (!this.lander || this.phase === 'leave') return null;
    const y = this.lander.root.position.y;
    const ground = this.ground;
    return new Vector3(this.spot.x - 1.2, ground + Math.max(0, y - ground) * 0.62, this.spot.z);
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
    const lander = this.lander;
    const flicker = () => {
      lander.flame.scaling.y = 0.75 + Math.random() * 0.5;
      lander.core.scaling.y = 0.8 + Math.random() * 0.4;
    };
    lander.lamp.material.emissiveColor.set(Math.sin(this.time * 9) > 0 ? 1 : 0.25, 0.2, 0.15);
    if (this.phase === 'descend') {
      // 帰還と同じ: 減速しながら降りる（最後は静かに）
      const left = Math.max(0, 1 - this.time / DESCEND_SECONDS);
      const height = DROP_HEIGHT * left * left;
      lander.root.position.y = this.ground + height;
      lander.root.rotation.x = Math.sin(this.time * 1.7) * 0.04 * left;
      flicker();
      lander.flame.scaling.x = lander.flame.scaling.z = 0.7 + left * 0.5;
      if (height < 7 && Math.random() < dt * 30) this.puff(this.spot.x, this.ground + 0.3, this.spot.z, 2.2);
      if (this.time > 2.6 && !this.secondThrust) {
        this.secondThrust = true;
        game.audio?.play('hubThruster');
      }
      if (left <= 0) {
        this.phase = 'touchdown';
        this.time = 0;
        lander.flame.setEnabled(false);
        lander.core.setEnabled(false);
        game.audio?.play('hubTouchdown');
        game.cameraRig.shake(1.6);
        for (let i = 0; i < 14; i += 1) this.puff(this.spot.x, this.ground + 0.2, this.spot.z, 3.2);
      }
    } else if (this.phase === 'touchdown') {
      // 着地の重み: 少し沈んで戻る
      const t = Math.min(1, this.time / 0.9);
      const squash = 1 - Math.sin(t * Math.PI) * 0.08 * (1 - t * 0.5);
      lander.root.scaling.set(2 - squash, squash, 2 - squash);
      if (this.time >= 1.3) {
        this.phase = 'door';
        this.time = 0;
        lander.root.scaling.setAll(1);
        game.audio?.play('doorOpen');
      }
    } else if (this.phase === 'door') {
      const t = Math.min(1, this.time / 0.8);
      lander.hatch.rotation.x = -(1 - (1 - t) * (1 - t)) * 1.35;
      if (this.time >= 0.9 && !this.playerOut) {
        this.playerOut = true;
        // 主人公がハッチから出てくる（ハッチの前に置き、spawn まで歩く）
        const player = game.player;
        player.position.x = this.spot.x + this.exitDir.x * 1.7;
        player.position.z = this.spot.z + this.exitDir.z * 1.7;
        player.velocity?.set?.(0, 0, 0);
        game.playerModel.root.setEnabled(true);
      }
      if (this.playerOut) {
        // spawn へ少し歩く
        const spawn = game.layout.spawn;
        const player = game.player;
        const dx = spawn.x - player.position.x;
        const dz = spawn.z - player.position.z;
        const distance = Math.hypot(dx, dz);
        // 歩く動きを付けるため、移動の入力として渡す（handleFrameInput が使う）
        this.moveDirection = distance > 0.25 ? { x: (dx / distance) * 0.5, z: (dz / distance) * 0.5 } : { x: 0, z: 0 };
        if (this.time >= 2.0 && !this.dialogStarted) {
          this.dialogStarted = true;
          this.moveDirection = { x: 0, z: 0 };
          this.phase = 'dialog';
          this.runDialog();
        }
      }
    } else if (this.phase === 'leave') {
      // 会社に回収されて飛び去る
      const t = this.time;
      lander.hatch.rotation.x = -1.35 * Math.max(0, 1 - t / 0.6);
      if (t > 0.8) {
        const lift = t - 0.8;
        lander.root.position.y = this.ground + 0.5 * 5 * lift * lift;
        lander.flame.setEnabled(true);
        lander.core.setEnabled(true);
        flicker();
        if (lift < 1.2 && Math.random() < dt * 30) this.puff(this.spot.x, this.ground + 0.3, this.spot.z, 2);
        if (!this.leaveThrust) {
          this.leaveThrust = true;
          game.audio?.play('hubThruster');
        }
      }
      if (t >= LEAVE_SECONDS) this.finish();
    }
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

  async runDialog() {
    const game = this.game;
    const story = game.story;
    const lines = (story.logi.intro ?? []).map((line) => ({ ...line, ...story.speakerOf(line.speaker) }));
    const last = lines.length > 1 ? lines.pop() : null;
    for (const line of lines) story.log.push({ speaker: line.speaker, text: line.text });
    await game.logiComms.playDialog(lines);
    if (this.phase !== 'dialog') return; // スキップ済み
    this.beginLeave(last);
  }

  /** 操作を返して、船が飛び去る（最後の一言はふだんの通信で流す） */
  beginLeave(lastLine) {
    const game = this.game;
    this.phase = 'leave';
    this.time = 0;
    this.restoreControls();
    if (lastLine) game.story.say([{ speaker: lastLine.speaker, text: lastLine.text }]);
    game.story.introDone = true;
    game.story.prime();
  }

  restoreControls() {
    const game = this.game;
    document.body.classList.remove('is-intro');
    this.skipButton?.remove();
    this.skipButton = null;
    game.cameraRig.setZoom(this.zoomBefore ?? game.cameraRig.targetZoom);
    game.playerModel.root.setEnabled(true);
  }

  skip() {
    if (!this.active) return;
    const game = this.game;
    const wasDialog = this.phase === 'dialog';
    game.logiComms.clear();
    if (this.phase !== 'leave') {
      const spawn = game.layout.spawn;
      game.player.position.x = spawn.x;
      game.player.position.z = spawn.z;
      game.player.position.y = game.factory.surfaceHeight(spawn.x, spawn.z);
      this.restoreControls();
      game.story.introDone = true;
      game.story.prime();
      if (!wasDialog || !game.story.log.length) {
        game.story.say([
          { speaker: 'logi', text: '着陸を確認しました。私は会社から開拓のために派遣されたAI、Logi です。自己紹介は省略します。労災は出ません。' },
          { speaker: 'player', text: 'じゃあ Logy って呼ぶわ。' },
        ]);
      }
    }
    this.finish();
  }

  finish() {
    if (this.phase !== 'done') this.game.audio?.play('welcome');
    this.phase = 'done';
    this.lander?.root.dispose(false, false);
    this.lander = null;
    for (const entry of this.puffs) entry.mesh.dispose();
    this.puffs = [];
    this.smokeMat?.dispose();
    if (document.body.classList.contains('is-intro')) this.restoreControls();
    this.game.landing = null;
  }
}
