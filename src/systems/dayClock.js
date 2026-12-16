/**
 * dayClock.js
 * 時間の流れと昼夜（1.0.0 仕様 13.5、2026-12-08）。
 *
 * - 現実の 24 分でゲーム内の 1 日＝ゲーム内1時間が現実60秒（config.dayNight.realMinutesPerDay。2026-12-16 ユーザー決定、以前は70分）。
 * - 6:00 に日の出、18:00 に日の入り。夜も工場が見えるよう、真っ暗にはしない（明るさの下限は描画側）。
 * - 時刻はセーブに入る（dayClock.minutes）。新しいワールドと、この仕組みより前のセーブは朝 7:00 から。
 * - クリエイティブでも同じように流れる。
 */
export class DayClock {
  constructor(gameData, events) {
    this.data = gameData;
    this.events = events;
    this.reset();
  }

  get config() {
    return this.data.config.dayNight ?? {};
  }

  /** 現実の秒あたりに進むゲーム内の分 */
  get rate() {
    return 1440 / ((this.config.realMinutesPerDay ?? 24) * 60);
  }

  reset() {
    /** ゲーム内の時刻（0〜1440 分） */
    this.minutes = (this.config.startHour ?? 7) * 60;
    /** 経過した日数（1日目 = 0） */
    this.day = 0;
  }

  update(dt) {
    if (!(dt > 0)) return;
    const before = this.isNight;
    this.minutes += dt * this.rate;
    while (this.minutes >= 1440) {
      this.minutes -= 1440;
      this.day += 1;
    }
    if (before !== this.isNight) this.events?.emit('day:phase', this.isNight ? 'night' : 'day');
  }

  /** 1日の中の位置（0〜1、0.5 が正午） */
  get fraction() {
    return this.minutes / 1440;
  }

  get hour() {
    return Math.floor(this.minutes / 60);
  }

  get isNight() {
    return this.minutes < 6 * 60 || this.minutes >= 18 * 60;
  }

  /** 「14:05」の形 */
  label() {
    const total = Math.floor(this.minutes);
    return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
  }

  /** 太陽の高さ（-1〜1。0 が地平線、正午で 1） */
  sunElevation() {
    return Math.sin((this.fraction - 0.25) * Math.PI * 2);
  }

  toJSON() {
    return { minutes: Math.round(this.minutes * 100) / 100, day: this.day };
  }

  loadFrom(saved) {
    this.reset();
    if (saved && Number.isFinite(saved.minutes)) this.minutes = Math.min(1439.99, Math.max(0, saved.minutes));
    if (saved && Number.isFinite(saved.day)) this.day = Math.max(0, Math.floor(saved.day));
  }
}
