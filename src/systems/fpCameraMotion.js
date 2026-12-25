// 一人称のダッシュ・しゃがみ・スライディングのカメラの動き（2026-12-25 ユーザー「一人称視点でもカメラ動かそうね　酔わない範囲で」）。
// 大きさはユーザーがカードで「ひかえめ」を選んだ値。揺れ・傾き・視野は設定 fpMotion（0〜100%）で弱められる。
// 目の高さは隙間に入れるかどうかに関わるので、設定に関わらず下がる。

const LOW_SINK = 0.75; // しゃがみ・スライディングで目が下がる量（マス）
const BOB_HEIGHT = 0.02; // ダッシュの上下の揺れ幅（マス。1マス = 1m）
const FAST_FOV = 5; // ダッシュ・スライディングで広がる視野（度）
const SLIDE_ROLL = (3 * Math.PI) / 180; // スライディングの傾き
const EASE_SECONDS = 0.25; // どの動きも、この秒数でなめらかに移る

const smooth = (t) => t * t * (3 - 2 * t);
const approach = (value, on, step) => (on ? Math.min(1, value + step) : Math.max(0, value - step));

export class FirstPersonMotion {
  constructor(game) {
    this.game = game;
    // それぞれの進み具合（0〜1）
    this.low = 0;
    this.fast = 0;
    this.run = 0;
    this.slide = 0;
    this.wasFast = false;
  }

  /** @param {boolean} steady 揺らさない間（構え中・乗り物の席）。目の高さだけは動かす */
  update(deltaSeconds, steady) {
    const { player } = this.game;
    const step = deltaSeconds / EASE_SECONDS;
    const sliding = player.isSliding;
    const dashing = player.wantsDash && !player.isCrouching && !player.swimming && player.horizontalSpeed > player.config.walkSpeed + 0.5;
    // 跳んでいる間は踏み切ったときの視野のまま（着地のたびに広がり直すと酔いやすい）
    if (player.onGround || player.swimming) this.wasFast = sliding || dashing;
    this.low = approach(this.low, sliding || player.isCrouching, step);
    this.fast = approach(this.fast, this.wasFast && !steady, step);
    this.run = approach(this.run, dashing && !sliding && player.onGround && !steady, step);
    this.slide = approach(this.slide, sliding && !steady, step);
  }

  get strength() {
    return (this.game.settings?.get('fpMotion') ?? 100) / 100;
  }

  /** 目が下がる量 */
  get sink() {
    return LOW_SINK * smooth(this.low);
  }

  /** 足どりに合わせた上下の揺れ。time は手の揺れと同じ拍 */
  bob(time) {
    return (BOB_HEIGHT / 2) * Math.cos(time * 2) * smooth(this.run) * this.strength;
  }

  get fovExtra() {
    return FAST_FOV * smooth(this.fast) * this.strength;
  }

  get roll() {
    return SLIDE_ROLL * smooth(this.slide) * this.strength;
  }
}
