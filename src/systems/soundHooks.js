/*
 * ゲームの出来事に効果音を割り当てる
 * 音そのものは core/audio.js。ここは「いつ・どの音を」だけを決める
 *
 * 工場の音（ループ）は設備の種類ごとに1本だけ鳴らす。
 * - 近くで動いている設備を0.5秒ごとに数え、距離で弱めて足し合わせる
 * - 足し合わせた値は 1 - e^(-x) で頭打ちにする（10台でも100台でもうるさくなりすぎない）
 * - 左右の振り分けは、聞こえる設備の位置の重み付き平均
 * - 鳴っているループは最大でも種類の数（7本）なので、設備が何台あっても再生の負荷は増えない
 */
import { rotatedSize } from '../world/buildGrid.js';
import { GunAudio } from './gunAudio.js';
import { VehicleFx } from './vehicleFx.js';

const MACHINE_RANGE = 18; // 設備の音が聞こえる距離（マス）
const BELT_RANGE = 10; // ベルトの音が聞こえる距離
const FACTORY_RANGE = 48; // 遠くの工場のざわめきが聞こえる距離
const VEHICLE_RANGE = 24;

/** 設備の種類（buildings.json の kind）→ ループ音の名前 */
const LOOP_OF_KIND = {
  miner: 'miner',
  processor: 'production',
  fluid_extractor: 'fluid',
  pump: 'fluid',
  generator: 'generator',
  belt: 'belt',
};
/** 設備の id ごとの上書き（火を使う設備は燃える音、間欠泉発電所は電気のうなり。2026-12-09 Sonniss） */
const LOOP_OF_ID = {
  smelter: 'fire',
  foundry: 'fire',
  cooker: 'fire',
  biomass_burner: 'fire',
  coal_generator: 'fire',
  geyser_power_plant: 'electric',
};
const MACHINE_LOOPS = ['production', 'miner', 'generator', 'fluid', 'belt', 'fire', 'electric'];
/** 1台ぶんの重み（大きいほど少ない台数で最大の音量に近づく） */
const LOOP_WEIGHT = { production: 0.7, miner: 0.8, generator: 0.8, fluid: 0.6, belt: 0.25, fire: 0.7, electric: 0.8 };

const LIGHT_KINDS = new Set(['belt', 'pipe', 'wire', 'signal_wire', 'pole', 'fence', 'foundation', 'paint', 'rail', 'truck_route', 'splitter', 'merger', 'pipe_junction']);
/** 設置の重さ（音・揺れ・つぶれ方に使う）: light / medium / heavy / huge */
export function placeWeight(def) {
  if (!def || LIGHT_KINDS.has(def.kind) || def.kind === 'wall') return 'light';
  const area = (def.size?.width ?? 1) * (def.size?.depth ?? 1);
  const height = def.size?.height ?? 1;
  if (area >= 16 || (area >= 9 && height >= 3)) return 'huge';
  if (area >= 4) return 'heavy';
  return 'medium';
}

export class SoundHooks {
  constructor(game) {
    this.game = game;
    game.gunAudio ??= new GunAudio(game);
    const { events } = game;
    const audio = game.audio;
    this.scanTimer = 0;
    this.machineLevel = 0;
    this.wasOnGround = true;
    this.shortage = false;
    /** 建築モードで置いて、まだ一度も動いていない設備（動き出した瞬間に起動音） */
    this.pendingStart = new WeakSet();

    // 採掘: 木なら斧、それ以外はつるはし。ずれたときは空振りの音
    events.on('mining:press', ({ hit }) => {
      const wood = game.mining.node?.resource === 'wood';
      if (hit) audio.play(wood ? 'axe' : 'pick');
      else {
        audio.play('miss');
        audio.play(wood ? 'axe' : 'pick', { volume: 0.35, rate: 0.9 });
      }
    });
    events.on('mining:mined', () => audio.play('pickup'));
    events.on('tree:depleted', (node) => audio.play('treeFall', { at: node?.x != null ? { x: node.x, z: node.z } : null }));
    // 武器: 剣・短剣は振る音（当たれば斬る音）、銃は発砲音（外れたときはたまに跳弾）
    events.on('combat:attack', ({ equip, hit }) => {
      const heavy = (equip.damage ?? 0) >= 25;
      if (equip.type === 'melee') audio.play(hit ? (heavy ? 'slashSword' : 'slashDagger') : (heavy ? 'swingSword' : 'swingDagger'));
      else if (equip.type === 'thrust') audio.play(hit ? 'spearStab' : 'swingSword', hit ? undefined : { rate: 0.85 });
      else if (equip.type === 'bow') audio.play('whip', { rate: 1.45, volume: 0.6 });
      else if (equip.model && game.gunAudio.fire(equip)) {
        // 銃ごとの発砲音（2026-12-16 銃の全面入替）。ポンプ式は撃ったあとにポンプの音
        if (equip.pumpAction) setTimeout(() => game.gunAudio.cue(equip, 'pump'), (equip.pumpDelaySeconds ?? 0.2) * 1000);
      }
      else if (equip.type === 'single') audio.play('pistol');
      else if (equip.type === 'shotgun') {
        audio.play('shotgun');
        // ポンプを引く音はポンプ式だけ（セミオート・中折れは鳴らさない）
        if (equip.pumpAction) setTimeout(() => audio.play('shotgunPump'), (equip.pumpDelaySeconds ?? 0.2) * 1000);
      }
      // 連射（ライフル）は撃っている間ループを鳴らす（main.updateActions の rifleLoop）
      if (equip.type !== 'melee' && equip.type !== 'thrust' && equip.type !== 'bow' && !hit && Math.random() < 0.2) audio.play('ricochet');
      if (equip.type === 'bow' && hit) setTimeout(() => audio.play('arrowHit'), 120);
    });
    // 標的に当たった音（銃弾の着弾）。倒したときは重い金属音
    events.on('combat:hit', ({ target, killed }) => {
      const at = target.center ?? null;
      if (target.animal) return; // 家畜は斬る・刺す・撃つ音だけ（金属の標的音は鳴らさない）
      if (killed) audio.play('targetDown', { at });
      else audio.play('hit', { at, volume: 0.8 });
    });
    // プレイヤーがダメージを受けた
    events.on('player:damaged', ({ reason }) => {
      audio.play(reason === 'fall' ? 'hurtFall' : 'hurt');
      this.damageVoice();
    });
    this.setupVoice();

    // 建築: 建築モードでプレイヤーが置いた・壊したときだけ（ロードや自動配置では鳴らさない）
    events.on('building:placed', (building) => {
      if (!game.buildMode?.active) return;
      const at = this.centerOf(building);
      const def = game.data.buildings.get(building.typeId);
      // 1.0.0 段階7c（E19）: 重さに合った設置音。軽い物は高く小さく、重い施設は低く太く（重い金属音を重ね、ごく小さく画面を揺らす）
      const weight = placeWeight(def);
      if (weight === 'light') audio.play('place', { at, range: 40, volume: 0.7, rate: 1.18 });
      else if (weight === 'medium') audio.play('place', { at, range: 40 });
      else {
        audio.play('place', { at, range: 40, rate: 0.82 });
        audio.play('placeHeavy', { at, range: 40, rate: weight === 'huge' ? 0.8 : 0.95, volume: weight === 'huge' ? 1.15 : 1 });
        const now = performance.now();
        if (now - (this.lastPlaceShake ?? 0) > 400) {
          this.lastPlaceShake = now;
          game.cameraRig?.shake?.(weight === 'huge' ? 0.3 : 0.18);
        }
      }
      if (def?.kind === 'wire') audio.play('wireConnect', { at, range: 30 });
      if ((LOOP_OF_ID[def?.id] ?? LOOP_OF_KIND[def?.kind]) && def.kind !== 'belt') this.pendingStart.add(building);
    });
    events.on('building:removed', ({ building, replaced }) => {
      if (game.buildMode?.active && !replaced) audio.play('remove', { at: this.centerOf(building), range: 40 });
    });

    // 建築モードの中の操作: 回す・選ぶ・撤去モードの切り替え・高さ
    const build = game.buildMode;
    if (build) {
      let last = this.buildState();
      events.on('build:changed', () => {
        const now = this.buildState();
        if (now.active && last.active) {
          // 選ぶ・切り替えるだけの操作（設備の選択・撤去モード・高さ）は鳴らさない（UI音を出しすぎない）
          if (now.rotation !== last.rotation) audio.play('rotate');
        }
        last = now;
      });
      // 回転は build:changed を出さないので、rotate() にも付ける
      const rotate = build.rotate.bind(build);
      build.rotate = (...args) => {
        const result = rotate(...args);
        if (build.active) audio.play('rotate');
        last = this.buildState();
        return result;
      };
    }
    events.on('hotbar:changed', () => {
      const selected = game.hotbar?.selected;
      this.hotbarSelected = selected;
    });

    // 手作業・Hub・ソナー・保存
    events.on('craft:changed', (detail) => {
      if (detail?.crafted) audio.play('craft');
    });
    // 打ち上げの演出（1.0.0 仕様 5.5）: ボタン→警告音、コンテナが閉まる、ベルトでガシャン、ロック、扉（警告音は止まる）、カウントダウン、再び警告音とロケット
    const hubAt = () => {
      const hub = game.hubBuilding;
      return hub ? { x: hub.x + 2.5, z: hub.z + 2.5 } : null;
    };
    events.on('hub:launchPressed', () => audio.play('hubAlarm'));
    events.on('hub:launchStage', (stage) => {
      const at = hubAt();
      const opts = at ? { at, range: 60 } : {};
      if (stage === 'close') audio.play('container', opts);
      if (stage === 'convey') { audio.play('crane', opts); audio.play('hubAlarm'); }
      if (stage === 'lock') audio.play('hubLock', opts);
      if (stage === 'door') audio.play('hubDoor', opts);
      if (stage === 'countdown') {
        audio.play('hubCount');
        setTimeout(() => audio.play('hubCount'), 1000);
        setTimeout(() => audio.play('hubCount'), 2000);
      }
      if (stage === 'liftoff') { audio.play('hubAlarm'); audio.play('launch', opts); setTimeout(() => audio.play('boomLiftoff', opts), 250); }
    });
    events.on('hub:shuttleLanding', () => {
      const at = hubAt();
      audio.play('hubThruster', at ? { at, range: 80 } : {});
      setTimeout(() => audio.play('hubTouchdown', at ? { at, range: 60 } : {}), 3800);
    });
    events.on('sonar:changed', () => {
      if (game.sonar.survey && !this.sonarPlayed) {
        this.sonarPlayed = true;
        audio.play('sonar');
      }
      if (!game.sonar.survey) this.sonarPlayed = false;
    });
    events.on('sonar:completed', () => audio.play('sonarDone'));
    events.on('save:autosaved', () => audio.play('save'));
    events.on('loadGuard:paused', () => { audio.play('alarm'); audio.play('glitch'); });
    // 2026-12-09 Sonniss: 進行・お店・装備などの音
    events.on('hub:ready', () => audio.play('hubReady'));
    events.on('hub:taskCompleted', () => audio.play('taskDone'));
    events.on('hub:tickets', (detail) => { if ((detail?.count ?? 0) > 0) audio.play('tickets'); });
    events.on('elevator:shipped', () => audio.play('celebrate'));
    events.on('gunsmith:changed', () => audio.play('attach'));
    events.on('gear:changed', () => audio.play('strap'));
    events.on('mapPoints:changed', () => audio.play('marker'));
    events.on('farm:breed', ({ animal } = {}) => audio.play('hubReady', animal ? { at: animal, range: 30, rate: 1.2 } : {}));
    events.on('player:parachute', () => audio.play('whip'));
    events.on('fishing:cast', (at) => { audio.play('whip', { rate: 1.25, volume: 0.7 }); setTimeout(() => audio.play('waterDrop', { at, range: 20 }), 450); });
    events.on('fishing:bite', (at) => audio.play('waterDrop', { at, range: 20, rate: 0.8 }));
    events.on('player:deepWater', () => audio.play('waterDeep'));

    // 車両
    events.on('container:exchanged', (at) => audio.play('container', { at }));
    // 列車: 着いたらブレーキ → 「プシュー」→ ドア。出るときは警笛 → 走り出す音
    events.on('train:arrived', (train) => {
      const at = this.trainPos(train);
      audio.play('trainBrake', { at, range: 34 });
      setTimeout(() => audio.play('trainSteam', { at, range: 30 }), 1100);
      setTimeout(() => audio.play('trainDoor', { at, range: 30 }), 1700);
    });
    events.on('train:departed', (train) => {
      const at = this.trainPos(train);
      audio.play('trainHorn', { at, range: 40 });
      setTimeout(() => audio.play('trainStart', { at, range: 36 }), 500);
    });
    events.on('vehicle:refueled', ({ vehicle }) => audio.play('refuel', { at: vehicle, range: 20 }));
    // 運転する車の乗り降り・エンジン・ブレーキなどの音と演出は vehicleFx.js
    this.vehicleFx = new VehicleFx(game);

    // UI: タブを切り替えたときだけ鳴らす。メニューを開く・閉じる音は panels.js / buildMode.js が鳴らす。
    // ふつうのボタン（ダッシュ切り替え・項目の選択など）は鳴らさない（UI音を出しすぎない）
    document.addEventListener('click', (event) => {
      const tab = event.target.closest?.('[role="tab"]');
      if (tab && !tab.disabled && tab.getAttribute('aria-selected') !== 'true' && !tab.classList.contains('is-active') && !tab.closest('[data-silent]')) audio.play('click');
    }, true);
  }

  /*
   * 主人公の声（効果音ラボ「僧侶見習いの女の子」）。うるさくならないように:
   * - 声どうしは重ねない（audio.js の VOICE_GAP）。同じ声にも間隔（minGap）がある
   * - 攻撃の声は毎回ではなく確率で（剣・ピストル 35%、連射のライフル 6%）
   * - 採掘・設置・手作りなど繰り返す作業には声を付けない（合うセリフがなく、くり返しで耳につくため）
   */
  setupVoice() {
    const { game } = this;
    const audio = game.audio;
    const { events } = game;
    this.lowHealthSaid = false;
    // 攻撃: 「えいっ！」「そこです！」「当たって！」
    events.on('combat:attack', ({ equip }) => {
      const chance = equip.type === 'auto' ? 0.06 : ['melee', 'thrust', 'single', 'shotgun'].includes(equip.type) ? 0.35 : 0;
      if (Math.random() < chance) audio.play('voiceAttack');
    });
    // 標的を倒した: 「やりました！」（ときどき）
    events.on('combat:hit', ({ killed, target }) => {
      if (killed && !target?.animal && Math.random() < 0.5) setTimeout(() => audio.play('voiceWin'), 350);
    });
    // Hub の課題・シャトル: 「やりました！」
    events.on('hub:taskCompleted', () => setTimeout(() => audio.play('voiceWin'), 500));
    events.on('hub:shuttleLaunched', () => setTimeout(() => audio.play('voiceWin'), 900));
    // 武器に持ち替えた: 「心の準備をしないと…！」「強そう…大丈夫かな…。」（ときどき、40秒に1回まで）
    events.on('hotbar:changed', () => {
      const entry = game.hotbar?.slots?.[game.hotbar.selected];
      const equip = entry && game.hotbar.equipOf?.(entry);
      const weapon = equip && ['melee', 'thrust', 'single', 'shotgun', 'auto'].includes(equip.type);
      if (weapon && entry.item !== this.lastWeaponItem && Math.random() < 0.4) audio.play('voiceReady');
      this.lastWeaponItem = weapon ? entry.item : null;
    });
    // 食べて回復: 「癒しの力よ！」
    const player = game.player;
    const heal = player.heal.bind(player);
    player.heal = (amount, ...rest) => {
      const before = player.health;
      const result = heal(amount, ...rest);
      if (player.health > before) {
        audio.play('voiceHeal');
        if (player.health / player.maxHealth >= 0.5) {
          this.lowHealthSaid = false;
          this.halfHealthSaid = false;
        }
      }
      return result;
    };
    // 起爆: 「神の裁きを！」、近くで爆発したら「怖いです…」「お手柔らかに…」
    // （起爆装置はこのクラスより後に作られるので、最初の update で付ける）
  }

  wrapDetonator() {
    const detonator = this.game.detonator;
    if (!detonator?.detonate) return;
    this.detonatorWrapped = true;
    const detonate = detonator.detonate.bind(detonator);
    detonator.detonate = (...args) => {
      const result = detonate(...args);
      if (result?.ok) this.game.audio.play('voiceBlast');
      return result;
    };
  }

  /** ダメージの声: 「いたっ！」「きゃあ！」。体力が少ないと「目が回りますぅ～…」、倒れたら「もう…だめ…」 */
  damageVoice() {
    const { game } = this;
    const audio = game.audio;
    const player = game.player;
    if (player.health <= 0) {
      audio.play('voiceDeath', { force: true });
      // Hub の前で起き上がったら
      setTimeout(() => audio.play(Math.random() < 0.5 ? 'voiceLose' : 'voiceRevive', { force: true }), 2600);
      this.lowHealthSaid = false;
      this.halfHealthSaid = false;
      return;
    }
    if (!this.lowHealthSaid && player.health / player.maxHealth < 0.25) {
      this.lowHealthSaid = true;
      audio.play('voiceFaint', { force: true });
      return;
    }
    // 体力が半分を切った最初の1回は「怖いです…」「お手柔らかに…」
    if (!this.halfHealthSaid && player.health / player.maxHealth < 0.5) {
      this.halfHealthSaid = true;
      audio.play('voiceDamage', { force: true });
      setTimeout(() => audio.play('voiceScared'), 1100);
      return;
    }
    audio.play('voiceDamage', { force: true });
  }

  buildState() {
    const build = this.game.buildMode;
    return { active: Boolean(build?.active), rotation: build?.rotation, remove: Boolean(build?.removeMode), type: build?.selectedTypeId, level: build?.level };
  }

  centerOf(building) {
    const def = this.game.data.buildings.get(building.typeId);
    const size = rotatedSize(def?.size ?? { width: 1, depth: 1 }, building.rotation ?? 0);
    return { x: building.x + (size.width ?? 1) / 2, z: building.z + (size.depth ?? 1) / 2 };
  }

  trainPos(train) {
    try {
      return this.game.rail.carPose(train, 0);
    } catch {
      return null;
    }
  }

  /** 足音: 土台の上は金属、地面は土 */
  footstep(run) {
    const { player, factory } = this.game;
    const key = `${Math.floor(player.position.x)},${Math.floor(player.position.z)}`;
    const metal = factory.foundationAt.has(key);
    this.game.audio.play(metal ? 'stepMetal' : 'stepSoil', { volume: run > 0.5 ? 1.15 : 0.8, rate: run > 0.5 ? 1.05 : 1 });
  }

  land(strength) {
    this.game.audio.play('land', { volume: 0.5 + strength * 0.6 });
  }

  /** 聞く位置: 運転中は車両、それ以外はプレイヤー。左右はカメラの向きで決める */
  updateListener() {
    const { game } = this;
    const vehicle = game.driving ? game.vehicles.vehicles.get(game.driving) : null;
    const x = vehicle?.x ?? game.player.position.x;
    const z = vehicle?.z ?? game.player.position.z;
    let rightX = 1;
    let rightZ = 0;
    const camera = game.cameraRig?.camera;
    if (camera && typeof camera.alpha === 'number') {
      // ArcRotateCamera: カメラは注視点から (cos α, sin α) の方向にいる。画面の右は (-sin α, cos α)
      rightX = -Math.sin(camera.alpha);
      rightZ = Math.cos(camera.alpha);
    }
    game.audio.listener = { x, z, rightX, rightZ };
  }

  /** 毎フレーム: ジャンプの検出と、ループ音（工場・車両）の大きさ */
  update(deltaSeconds) {
    const { game } = this;
    const audio = game.audio;
    const player = game.player;
    this.updateListener();
    // ジャンプの瞬間は鳴らさない（プラットフォーマーではないので、着地音だけにする）

    if (!this.detonatorWrapped) this.wrapDetonator();
    this.vehicleFx.update(deltaSeconds);
    this.updateChainsaw(deltaSeconds);
    // 音が使えるようになった最初の1回だけ「よ、よろしくお願いします」
    if (!this.greeted && audio.ctx?.state === 'running' && audio.ready('voice-greeting1')) {
      this.greeted = true;
      setTimeout(() => audio.play('voiceGreeting'), 1200);
    }
    this.scanTimer -= deltaSeconds;
    if (this.scanTimer > 0) return;
    this.scanTimer = 0.5;
    if (!audio.ctx || audio.ctx.state !== 'running') return;
    this.scanMachines();
    this.scanVehicles();
  }

  /** 工場の音: 種類ごとに、近くで動いている設備の音を足し合わせる */
  scanMachines() {
    const { game } = this;
    const audio = game.audio;
    const { x: lx, z: lz } = audio.listener;
    const sum = {};
    const panSum = {};
    for (const name of MACHINE_LOOPS) {
      sum[name] = 0;
      panSum[name] = 0;
    }
    let factoryCount = 0;
    let shortage = false;
    for (const building of game.factory.buildings.values()) {
      if (building.powerState === 'shortage') shortage = true;
      const dx = building.x - lx;
      const dz = building.z - lz;
      if (Math.abs(dx) > FACTORY_RANGE || Math.abs(dz) > FACTORY_RANGE) continue;
      const def = game.data.buildings.get(building.typeId);
      const loop = LOOP_OF_ID[def?.id] ?? LOOP_OF_KIND[def?.kind];
      if (!loop) continue;
      const active = loop === 'belt' ? building.items?.length > 0 : def.kind === 'generator' ? building.generating > 0 : building.running;
      if (!active) continue;
      if (loop !== 'belt') {
        factoryCount += 1;
        if (this.pendingStart.has(building)) {
          this.pendingStart.delete(building);
          audio.play('machineStart', { at: this.centerOf(building), range: 24 });
        }
      }
      const range = loop === 'belt' ? BELT_RANGE : MACHINE_RANGE;
      if (Math.abs(dx) > range + 4 || Math.abs(dz) > range + 4) continue;
      const at = loop === 'belt' ? { x: building.x + 0.5, z: building.z + 0.5 } : this.centerOf(building);
      const weight = audio.falloff(at, range) * LOOP_WEIGHT[loop];
      if (weight <= 0) continue;
      sum[loop] += weight;
      panSum[loop] += weight * audio.panOf(at);
    }
    for (const name of MACHINE_LOOPS) {
      const level = 1 - Math.exp(-sum[name]); // 頭打ちにする
      const pan = sum[name] > 0 ? panSum[name] / sum[name] : 0;
      audio.setLoop(name, level, 1, pan);
    }
    // 遠くの工場のざわめき: 動いている設備が多いほど少しずつ大きく（最大でも控えめ）
    this.machineLevel = Math.min(0.8, Math.sqrt(factoryCount) * 0.12);
    audio.setLoop('machine', this.machineLevel);
    // 電力不足になった瞬間に警告と電源が落ちる音、戻ったら電源が入る音
    if (shortage && !this.shortage) {
      audio.play('alarm');
      audio.play('powerDown');
    } else if (!shortage && this.shortage) audio.play('powerUp');
    this.shortage = shortage;
  }

  /** 2026-12-09 Sonniss: 速く走る車両・列車が近くを通り過ぎたとき1回だけ通過音（離れたらまた鳴らせる） */
  passBy(key, pos, speed, minSpeed, sound) {
    this.passed ??= new Map();
    const me = this.game.player?.position;
    if (!me || !pos) return;
    const d = Math.hypot(pos.x - me.x, pos.z - me.z);
    if (d > 22) this.passed.delete(key);
    else if (d < 9 && speed >= minSpeed && !this.passed.has(key)) {
      this.passed.set(key, true);
      this.game.audio.play(sound, { at: pos, range: 30 });
    }
  }

  /** 車両の音: 運転中の車両、または一番近くで走っている車両・列車 */
  scanVehicles() {
    const { game } = this;
    const audio = game.audio;
    let vehicleLevel = 0;
    let rate = 1;
    let pan = 0;
    for (const vehicle of game.vehicles.vehicles.values()) {
      const speed = Math.abs(vehicle.speed ?? Math.hypot(vehicle.vx ?? 0, vehicle.vz ?? 0));
      // 運転している車は vehicleFx がアイドリング・走行の音を鳴らす
      if (game.driving === vehicle.id || speed < 0.3) continue;
      this.passBy(`v${vehicle.id}`, vehicle, speed, 5, 'truckPass');
      const level = audio.falloff(vehicle, VEHICLE_RANGE) * 0.7;
      if (level > vehicleLevel) {
        vehicleLevel = level;
        rate = 0.85 + Math.min(0.45, speed / 25);
        pan = audio.panOf(vehicle);
      }
    }
    audio.setLoop('truck', vehicleLevel, rate, pan);
    // 列車は列車の走行音（一番近い1編成）
    vehicleLevel = 0;
    for (const train of game.rail.trains?.values?.() ?? []) {
      if (train.state !== 'run' || (train.speed ?? 0) < 0.3) continue;
      const pos = this.trainPos(train);
      if (!pos) continue;
      this.passBy(`t${train.id}`, pos, train.speed ?? 0, 6, 'trainPass');
      const level = audio.falloff(pos, VEHICLE_RANGE + 6) * 0.8;
      if (level > vehicleLevel) {
        vehicleLevel = level;
        rate = 0.7 + Math.min(0.3, (train.speed ?? 0) / 40);
        pan = audio.panOf(pos);
      }
    }
    audio.setLoop('train', vehicleLevel, rate, pan);
  }

  /**
   * チェーンソー: 回し始めは回転が上がっていく（ループの再生速度 0.7 → 1）。切っている間は負荷で少し揺れる。
   * 木を切り倒す瞬間に「バリッ」、止めたら回転が落ちる音
   */
  updateChainsaw(dt) {
    const saw = this.game.chainsaw;
    if (!saw) return;
    const audio = this.game.audio;
    if (!this.sawWrapped && saw.cut) {
      this.sawWrapped = true;
      const cut = saw.cut.bind(saw);
      saw.cut = (...args) => {
        const result = cut(...args);
        if (result?.trees) audio.play('chainsawBite');
        return result;
      };
    }
    if (saw.running) {
      this.sawTime = this.sawRunning ? (this.sawTime ?? 0) + dt : 0;
      const rev = Math.min(1, this.sawTime / 0.45);
      const load = Math.sin(this.sawTime * 7) * 0.025 + Math.sin(this.sawTime * 2.3) * 0.02;
      saw.loopRate = 0.7 + 0.3 * rev * rev + load;
    } else if (this.sawRunning) {
      audio.play('chainsawStop');
      saw.loopRate = 1;
    }
    this.sawRunning = saw.running;
  }
}
