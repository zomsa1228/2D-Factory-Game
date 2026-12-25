/**
 * gunMelee.js — 銃を持ったままの近接攻撃: 銃で殴る・銃剣（2026-12-25 ユーザー「銃剣で近接攻撃したい。専用ボタンと、槍のように突き攻撃するモーション」「そのボタン長押しで銃剣突撃」
 * 「銃剣ない時は低めのダメージで銃で殴る」）。
 * - 銃剣（barrel_bayonet）の無い銃: 殴る。前の1体に当たる。長く押しても同じ
 * - 銃剣付きを短く押す: 突き。槍と同じで、向いた方向の最初の1体に当たる
 * - 銃剣付きを長く押す: 銃剣突撃。押している間、ダッシュより速く走り、最初にぶつかった1体を刺して止まる。続けては使えない
 * 数値は data/systems/config.json の combat.gunMelee。突き出す量（thrust）は手前の銃（firstPersonAim）とキャラ（heroWeapons）が同じ値を使う。
 */
const ATTACHMENT_ID = 'barrel_bayonet';
const LUNGE_KEYS = [[0, 0], [0.1, -0.3], [0.17, 1], [0.3, 0.8], [0.5, 0]]; // 突きの動き [秒, 突き出す量]。槍の振り（heroWeapons の SLASHES.spear）と同じく引いてから突く
const LUNGE_CONTACT = 0.17; // 当たる瞬間
const CHARGE_THRUST = 0.55; // 突撃で構えて走る間の突き出す量
const BASH_THRUST = 0.5; // 殴るときの突き出す量（銃剣の突きに対して）
const BLOCKED_SPEED = 0.8; // 突撃中にこれより遅くなったら（壁などで止まったら）終わり
const BLOCKED_SECONDS = 0.25;

const smooth = (t) => t * t * (3 - 2 * t);

/** 突き始めてから age 秒の、突き出す量（引いているとき負、伸びきって 1） */
export function lungeAmount(age) {
  for (let i = 1; i < LUNGE_KEYS.length; i += 1) {
    const [t0, a0] = LUNGE_KEYS[i - 1];
    const [t1, a1] = LUNGE_KEYS[i];
    if (age <= t1) return a0 + (a1 - a0) * smooth(Math.max(0, (age - t0) / (t1 - t0)));
  }
  return 0;
}

export class GunMelee {
  constructor(game) {
    this.game = game;
    this.config = game.data.config.combat.gunMelee;
    this.heldFor = 0; // 押し続けている秒数
    this.spent = false; // 今の押し方はもう使った（離すまで何もしない）
    this.lungeAge = Infinity;
    this.charge = null; // 突撃中 { age, blocked, x, z }
    this.rest = 0; // 次に突撃できるまでの秒数
    this.thrust = 0;
    this.bash = 0; // 殴る動きの、銃を横に倒して押し出す量（0〜1）
    this.bashing = false;
  }

  /** 手に持っている銃。{ item, bayonet: 銃剣付きか }、銃でなければ null */
  gun() {
    const { game } = this;
    if (!game.panels || !game.hotbar) return null; // 起動中（画面の組み立て中）
    const entry = game.actionEntry();
    if (!entry || !game.hotbar.isAvailable(entry) || !game.gunsmith.isGun(entry.item)) return null;
    return { item: entry.item, bayonet: game.gunsmith.installed(entry.item, 'barrel').includes(ATTACHMENT_ID) };
  }

  /** 殴っている・突いている・突撃している間（その間は撃てず、サイトも覗かない） */
  get busy() {
    return Boolean(this.charge) || this.lungeAge < LUNGE_KEYS.at(-1)[0];
  }

  /** 毎フレーム。held = ボタンを押しているか、pressed = このフレームで押されたか */
  update(deltaSeconds, held, pressed) {
    const { game } = this;
    this.rest = Math.max(0, this.rest - deltaSeconds);
    this.lungeAge += deltaSeconds;
    const gun = this.gun();
    const usable = gun && game.canUseButtons() && !game.player.swimming;
    if (!usable) {
      this.endCharge();
      this.lungeAge = Infinity;
      this.heldFor = 0;
      this.spent = held;
    } else if (this.charge) this.updateCharge(deltaSeconds, held);
    else this.updateButton(gun, deltaSeconds, held, pressed);
    if (!held && !pressed) this.spent = false;
    const lunge = lungeAmount(this.lungeAge);
    this.bash = this.bashing ? Math.max(0, lunge) : 0;
    this.thrust = this.charge ? CHARGE_THRUST * smooth(Math.min(1, this.charge.age / 0.2)) : lunge * (this.bashing ? BASH_THRUST : 1);
    game.playerModel.setThrust?.({ thrust: this.thrust, bash: this.bash, busy: this.busy, charging: Boolean(this.charge) });
  }

  updateButton(gun, deltaSeconds, held, pressed) {
    if (this.spent) return;
    if (!gun.bayonet) {
      // 殴る: 長押しの操作が無いので、押した瞬間に出す
      if (pressed) this.strike(this.config.bash, true);
      return;
    }
    if (held) {
      this.heldFor += deltaSeconds;
      if (this.heldFor < this.config.holdSeconds) return;
      // 突撃の間隔が空いていないときの長押しは、突きにする
      this.spent = true;
      if (this.rest <= 0) this.startCharge();
      else this.strike(this.config.stab);
    } else if (this.heldFor > 0 || pressed) this.strike(this.config.stab);
    this.heldFor = 0;
  }

  /** 今、突き・突撃を始められるか */
  ready() {
    const { game } = this;
    return !game.reloadState && !game.burst && !this.busy && game.combat.canAct(game.loop.tickCount);
  }

  /** 突く・殴る（bashing） */
  strike(stats, bashing = false) {
    if (!this.ready()) return;
    this.lungeAge = 0;
    this.bashing = bashing;
    this.game.startThrust({ type: 'thrust', blunt: bashing, ...stats }, LUNGE_CONTACT);
  }

  startCharge() {
    if (!this.ready() || !this.game.player.onGround) return;
    const { player } = this.game;
    this.bashing = false;
    this.charge = { age: 0, blocked: 0, x: -Math.sin(player.facingAngle), z: -Math.cos(player.facingAngle) };
    player.chargeScale = this.config.charge.speedScale;
  }

  /** 突撃中の走る向き。一人称は見ている向き、三人称はスティック・キーの向き（入れていなければそのまま前へ） */
  steer(forward, input) {
    const { charge } = this;
    if (!charge) return null;
    const want = this.game.fpAim.eyeMode ? forward : input;
    const length = Math.hypot(want.x, want.z);
    if (length > 0.1) {
      charge.x = want.x / length;
      charge.z = want.z / length;
    }
    return { x: charge.x, z: charge.z };
  }

  updateCharge(deltaSeconds, held) {
    const { game, charge } = this;
    const stats = this.config.charge;
    charge.age += deltaSeconds;
    const tick = game.loop.tickCount;
    game.combat.setCooldown(tick, { cooldownSeconds: 0.2 }); // 走っている間は撃てない
    const origin = game.combatOrigin();
    const angle = Math.atan2(charge.x, charge.z);
    const target = game.combat.thrustTarget(origin, angle, stats);
    charge.blocked = charge.age > 0.3 && game.player.horizontalSpeed < BLOCKED_SPEED ? charge.blocked + deltaSeconds : 0;
    if (target) {
      const equip = { type: 'thrust', ...stats };
      game.combat.damage(target, stats.damage, tick);
      game.events.emit('combat:attack', { equip, origin, hit: true });
      this.endCharge();
      this.lungeAge = LUNGE_CONTACT; // 刺した所から引き戻す
    } else if (!held || charge.age >= stats.maxSeconds || charge.blocked > BLOCKED_SECONDS) this.endCharge();
  }

  endCharge() {
    if (!this.charge) return;
    this.charge = null;
    this.spent = true;
    this.rest = this.config.charge.restSeconds;
    this.game.player.chargeScale = 1;
  }
}
