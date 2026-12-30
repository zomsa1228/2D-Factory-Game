/**
 * pauseMenu.js
 * 一時停止（#734、2026-12-23）。押したときだけ止まる（画面を開いただけ・裏に回しただけでは止めない）。
 *
 * - 工場・輸送・電力・主人公・時刻など、ゲームの中の時間を全部止める（main.frame は描画と画面の操作だけを続ける）。
 * - 止めている間は、機械・環境・効果音を消す。画面の操作の音と曲はそのまま。
 * - 止めたままオプション（マップと、セーブ・電力の「メニュー」もここから）を開ける。閉じると一時停止の画面に戻る。
 * - 緊急停止（loadGuard）とは別。緊急停止・着陸の演出・ベンチマークの間は一時停止できない。
 */
import { el } from './dom.js';
import { icon } from './icons.js';
import { keyActionText, padHint } from './padGlyphs.js';

export class PauseMenu {
  constructor(game, root) {
    this.game = game;
    this.paused = false;
    this.pausedAt = 0;
    this.status = el('p', { class: 'save-status', 'aria-live': 'polite' });
    this.resumeButton = el('button', { class: 'btn btn--primary', type: 'button', onclick: () => this.resume() }, ['再開する', keyActionText('pause', 'btn__key kb-only', (key) => ` ${key}`)]);
    this.backdrop = el('div', { class: 'guard-backdrop pause-backdrop', hidden: true, role: 'alertdialog', 'aria-modal': 'true', 'aria-labelledby': 'pause-title' }, [
      el('div', { class: 'guard-dialog pause-dialog' }, [
        el('button', { class: 'ui-close-x', type: 'button', 'aria-label': '閉じる（再開する）', title: '再開する', onclick: () => this.resume() }, [icon('x', { size: 18 }), padHint('B', null, 'btn__padbadge')]),
        el('h2', { class: 'guard-dialog__title', id: 'pause-title', text: '一時停止中' }),
        el('p', { class: 'pause-dialog__text', text: '工場も時刻も止まっています。' }),
        el('div', { class: 'panel__actions' }, [
          this.resumeButton,
          el('button', { class: 'btn', type: 'button', onclick: () => this.save(), text: 'セーブする' }),
          el('button', { class: 'btn', type: 'button', onclick: () => game.panels.open('options'), text: 'オプションを開く' }),
        ]),
        this.status,
      ]),
    ]);
    root.append(this.backdrop);
  }

  /** 今、一時停止できるか */
  get available() {
    const { game } = this;
    return !this.paused && !game.loop.paused && !game.landing?.blocksInput && !game.benchmarkMode && !game.benchmark?.walking;
  }

  toggle() {
    if (this.paused) this.resume();
    else this.pause();
  }

  pause() {
    const { game } = this;
    if (!this.available) return false;
    this.paused = true;
    this.freeze();
    game.panels.close();
    game.fpAim?.releaseLock();
    this.status.textContent = '';
    this.backdrop.hidden = false;
    this.resumeButton.focus({ preventScroll: true });
    return true;
  }

  /** ゲームの時間を止める（一時停止と、Logi の会話の間。logiComms.js） */
  freeze() {
    const { game } = this;
    this.pausedAt = performance.now();
    game.loop.paused = true;
    // 押しっぱなしの攻撃・道具は取りやめる（弓は射らずに戻す）
    game.action = null;
    game.aimHold = null;
    if (game.useHeld?.type === 'chainsaw') game.chainsaw.stop();
    game.useHeld = null;
    game.touch?.resetDrive();
    game.audio?.setWorldPaused(true);
  }

  resume() {
    if (!this.paused) return;
    this.paused = false;
    this.backdrop.hidden = true;
    this.resumeButton.blur();
    this.unfreeze();
  }

  unfreeze() {
    const { game } = this;
    game.loop.paused = false;
    game.loop.accumulatedMs = 0;
    this.shiftTimers(performance.now() - this.pausedAt);
    // 止めている間に押した数字キー・ホイールを、再開した後に効かせない
    game.input.consumeDigit();
    game.input.consumeWheel();
    game.input.consumeZoomScale();
    game.audio?.setWorldPaused(false);
  }

  /** 現実の時刻で測っているもの（リロード・連射の間隔・釣り）を、止めていた分だけ後ろへずらす */
  shiftTimers(ms) {
    const { game } = this;
    const shift = (object, keys, by = ms) => {
      if (object) for (const key of keys) if (Number.isFinite(object[key])) object[key] += by;
    };
    shift(game.reloadState, ['startedAt', 'until']);
    shift(game.burst, ['next']);
    shift(game.pendingStrike, ['due']);
    shift(game.pendingShot, ['until']);
    shift(game.fishing?.state, ['until', 'biteUntil'], ms / 1000);
    shift(game.fpAim?.cycle, ['start']);
    shift(game.fpAim?.view, ['fireAt']);
  }

  save() {
    const ok = this.game.saveSystem.saveNow({ manual: true });
    this.status.textContent = ok ? '保存しました' : '保存できませんでした。オプションの「メニュー」→「セーブ」からJSONを書き出してください';
    this.status.dataset.tone = ok ? 'good' : 'warn';
  }

  /** 毎フレーム（止めている間だけ）: オプションなどを開いている間と、UI配置の調整中は隠す */
  update() {
    const hidden = this.game.panels.isOpen || Boolean(this.game.touch?.editing);
    if (this.backdrop.hidden === hidden) return;
    this.backdrop.hidden = hidden;
    if (!hidden) this.resumeButton.focus({ preventScroll: true });
  }
}
