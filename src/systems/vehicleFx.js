/*
 * 車両の効果音と演出（効果音ラボの「機械・乗り物」の音）
 *
 * 運転する車（トラック）:
 * - 乗る: ドアを開ける → 閉める → セルを回してエンジン始動（車体が揺れ、排気筒から黒い煙）→ ヘッドライト点灯
 *   エンジンがかかるまで（約1.8秒）はアクセルが効かない
 * - 走る: アイドリング音と走行音を速さで混ぜる。アクセルを踏むほど排気の煙が増える
 * - 後退ギアに入れたとき・前進に戻したときのギア音、後退中の「ピッ、ピッ」というブザー
 * - 速いときの急ブレーキはタイヤのスキール音、止まる瞬間はブレーキの「キッ」、ぶつかると金属音とカメラの揺れ
 * - 燃料切れでエンジンが止まる。給油するとかけ直す
 * - 降りる: エンジンを止める → ドアを開け閉めする → ライト消灯
 * 自動で走っているトラックは、ライトを点け、近くにいれば排気の煙を出す（音は soundHooks の走行ループ）
 */

const START_READY = 1.8; // 乗ってからエンジンがかかるまで（秒）

export class VehicleFx {
  constructor(game) {
    this.game = game;
    this.audio = game.audio;
    this.phase = 'off'; // off / starting / on / stalled
    this.vehicleId = null;
    this.timers = [];
    this.loopTimer = 0;
    this.beepTimer = 0;
    this.puffTimer = 0;
    this.prev = { speed: 0, bumped: 0, outOfFuel: false, skid: false };

    game.events.on('drive:changed', () => (game.driving ? this.enter(game.driving) : this.exit()));

    // エンジンがかかるまではアクセルを効かせない（ハンドルだけ）
    const vehicles = game.vehicles;
    const tick = vehicles.tick.bind(vehicles);
    vehicles.tick = (dt, drivenId, controls) => {
      if (drivenId && drivenId === this.vehicleId && this.phase !== 'on') controls = { throttle: 0, steer: controls?.steer ?? 0, brake: true };
      return tick(dt, drivenId, controls);
    };
  }

  modelOf(id) {
    return this.game.renderer.vehicleModels?.get(id)?.model ?? null;
  }

  later(seconds, fn) {
    this.timers.push(setTimeout(fn, seconds * 1000));
  }

  clearTimers() {
    for (const timer of this.timers) clearTimeout(timer);
    this.timers = [];
  }

  enter(id) {
    const audio = this.audio;
    this.clearTimers();
    this.vehicleId = id;
    this.phase = 'starting';
    this.startedAt = performance.now();
    const vehicle = this.game.vehicles.vehicles.get(id);
    this.prev = { speed: vehicle?.speed ?? 0, bumped: 0, outOfFuel: Boolean(vehicle?.outOfFuel), skid: false };
    audio.play('carDoorOpen');
    this.later(0.45, () => audio.play('carDoor'));
    if (vehicle?.outOfFuel) {
      // 燃料がないとセルは回るがかからない
      this.later(0.75, () => {
        audio.play('engineStart', { volume: 0.7 });
        this.crank(0.9);
      });
      this.later(1.7, () => {
        audio.play('truckStop', { volume: 0.5 });
        if (this.vehicleId === id) this.phase = 'stalled';
      });
      return;
    }
    this.later(0.55, () => audio.play('carKey'));
    this.later(0.75, () => {
      audio.play('engineStart');
      this.crank(1.0);
    });
    this.later(START_READY, () => {
      if (this.vehicleId !== id) return;
      this.phase = 'on';
      this.puffBurst(id, 5);
    });
  }

  /** セルを回している間、車体を強く揺らす */
  crank(seconds) {
    const model = this.modelOf(this.vehicleId);
    if (!model?.fx) return;
    model.fx.shake = 2.2;
    this.later(seconds, () => {
      if (model.fx.shake > 1) model.fx.shake = 0.5;
    });
  }

  exit() {
    const audio = this.audio;
    const id = this.vehicleId;
    if (!id) return;
    this.clearTimers();
    const wasOn = this.phase === 'on';
    this.phase = 'off';
    this.vehicleId = null;
    audio.setLoop('carIdle', 0);
    audio.setLoop('carDrive', 0);
    if (wasOn) audio.play('truckStop', { volume: 0.8 });
    this.later(wasOn ? 0.6 : 0.1, () => audio.play('carDoorOpen', { volume: 0.8 }));
    this.later(wasOn ? 1.05 : 0.55, () => audio.play('carDoor'));
    const model = this.modelOf(id);
    if (model?.fx) {
      model.fx.shake = 0;
      model.fx.lights = 0;
    }
  }

  /** 排気の煙 */
  puff(vehicleId, strength = 1) {
    const model = this.modelOf(vehicleId);
    const effects = this.game.renderer.effects;
    if (!model?.exhaust || !effects?.addTransient) return;
    const { MeshBuilder, StandardMaterial, Color3 } = BABYLON;
    this.smokeMaterial ??= (() => {
      const material = new StandardMaterial('exhaust_mat', this.game.scene);
      material.diffuseColor = Color3.FromHexString('#4a4c50');
      material.specularColor = Color3.Black();
      material.alpha = 0.55;
      return material;
    })();
    const origin = model.exhaust.getAbsolutePosition();
    const mesh = MeshBuilder.CreateBox('exhaust_puff', { size: 0.12 }, this.game.scene);
    mesh.material = this.smokeMaterial;
    mesh.isPickable = false;
    const drift = { x: (Math.random() - 0.5) * 0.5, z: (Math.random() - 0.5) * 0.5 };
    const spin = Math.random() * 4;
    const x = origin.x;
    const y = origin.y;
    const z = origin.z;
    this.game.renderer.effects.addTransient(mesh, 0.7 + Math.random() * 0.4, (m, t) => {
      m.position.set(x + drift.x * t, y + t * (0.5 + 0.4 * strength), z + drift.z * t);
      m.rotation.set(spin * t, spin * t * 0.6, 0);
      m.scaling.setAll((1 + t * 2.5) * (0.7 + 0.4 * strength));
      m.visibility = (1 - t) * 0.75;
    });
  }

  puffBurst(vehicleId, count) {
    for (let index = 0; index < count; index += 1) this.later(index * 0.08, () => this.puff(vehicleId, 1.6));
  }

  /** 毎フレーム */
  update(dt) {
    const game = this.game;
    const audio = this.audio;
    // 自動で走るトラック: ライトと、近くなら煙
    this.puffTimer -= dt;
    const puffNow = this.puffTimer <= 0;
    if (puffNow) this.puffTimer = 0.18;
    for (const vehicle of game.vehicles.vehicles.values()) {
      if (vehicle.id === this.vehicleId) continue;
      const model = this.modelOf(vehicle.id);
      if (!model?.fx) continue;
      const moving = Math.abs(vehicle.speed ?? 0) > 0.3;
      model.fx.lights = moving || vehicle.auto ? 1 : 0;
      model.fx.shake = moving ? 0.2 : 0;
      if (puffNow && moving && Math.random() < 0.35) {
        const p = game.player.position;
        if (Math.hypot(vehicle.x - p.x, vehicle.z - p.z) < 30) this.puff(vehicle.id, 0.6);
      }
    }

    const id = this.vehicleId;
    const vehicle = id ? game.vehicles.vehicles.get(id) : null;
    if (!vehicle) return;
    const model = this.modelOf(id);
    const controls = game.driveControls ?? { throttle: 0, brake: false };
    const speed = vehicle.speed ?? 0;
    const abs = Math.abs(speed);

    // 燃料切れでエンスト、給油されたらかけ直す
    if (vehicle.outOfFuel && !this.prev.outOfFuel && this.phase === 'on') {
      this.phase = 'stalled';
      audio.play('truckStop');
    } else if (!vehicle.outOfFuel && this.phase === 'stalled') {
      this.phase = 'starting';
      audio.play('engineStart');
      this.crank(1.0);
      this.later(1.05, () => {
        if (this.vehicleId === id) {
          this.phase = 'on';
          this.puffBurst(id, 4);
        }
      });
    }
    this.prev.outOfFuel = Boolean(vehicle.outOfFuel);

    const on = this.phase === 'on';
    if (model?.fx) {
      const target = on || this.phase === 'starting' ? 1 : 0;
      model.fx.lights = (model.fx.lights ?? 0) + (target - (model.fx.lights ?? 0)) * Math.min(1, dt * (this.phase === 'starting' ? 1.5 : 6));
      if (on && model.fx.shake <= 1) model.fx.shake = 0.35 + Math.min(0.4, Math.abs(controls.throttle ?? 0) * 0.4);
      if (!on && this.phase !== 'starting') model.fx.shake = 0;
    }

    // エンジン音: アイドリングと走行を速さで混ぜる（0.1秒ごと）
    this.loopTimer -= dt;
    if (this.loopTimer <= 0) {
      this.loopTimer = 0.1;
      const run = Math.min(1, abs / 5);
      const rev = Math.abs(controls.throttle ?? 0);
      audio.setLoop('carIdle', on ? 0.75 * (1 - run * 0.8) + rev * 0.15 : 0, 0.95 + rev * 0.25);
      audio.setLoop('carDrive', on ? run * (0.6 + rev * 0.4) : 0, 0.85 + Math.min(0.45, abs / 25));
    }
    if (!on) {
      this.prev.speed = speed;
      return;
    }

    // 排気の煙: アクセルを踏むほど多く
    this.exhaustTimer = (this.exhaustTimer ?? 0) - dt;
    if (this.exhaustTimer <= 0) {
      const rev = Math.abs(controls.throttle ?? 0);
      this.exhaustTimer = rev > 0.1 ? 0.12 : 0.55;
      this.puff(id, rev > 0.1 ? 1 + rev * 0.6 : 0.5);
    }

    // ギア: 前進 ↔ 後退が入れ替わった瞬間
    const prevSpeed = this.prev.speed;
    if ((prevSpeed >= -0.05 && speed < -0.05) || (prevSpeed <= 0.05 && speed > 0.05 && this.reversing)) audio.play('carGear');
    this.reversing = speed < -0.05;
    // 後退中のブザー
    if (this.reversing) {
      this.beepTimer -= dt;
      if (this.beepTimer <= 0) {
        this.beepTimer = 0.75;
        audio.play('reverseBeep');
      }
    } else this.beepTimer = 0;

    // ブレーキ: 速いときの急ブレーキはスキール音、止まる瞬間は「キッ」
    const braking = controls.brake || ((controls.throttle ?? 0) < -0.1 && speed > 0.2);
    const skid = braking && abs > 6;
    if (skid && !this.prev.skid) audio.play('carSkid', { volume: Math.min(1, abs / 12) });
    this.prev.skid = skid;
    if (braking && Math.abs(prevSpeed) > 1.5 && abs < 0.4) audio.play('carBrake');

    // ぶつかった
    const bumped = vehicle.bumped ?? 0;
    if (bumped > 0 && this.prev.bumped <= 0 && Math.abs(prevSpeed) > 1.5) {
      audio.play('carBump', { volume: Math.min(1, Math.abs(prevSpeed) / 8) });
      game.cameraRig?.shake?.(Math.min(0.5, Math.abs(prevSpeed) / 16));
    }
    this.prev.bumped = bumped;
    this.prev.speed = speed;
  }
}
