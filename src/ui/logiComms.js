/**
 * logiComms.js
 * 1.0.0 段階7b: AI「Logi」の通信の字幕（仕様1.7）。
 * - ふだん: 画面下に短く出す。全部読み終わるまでゲームの時間と操作を止め、自動では進まない（2026-12-30 ユーザー決定）。
 *   画面（パネル）・採掘・見渡しなどの最中は出さずに待ち、終わったら出す。
 * - 会話（着陸後の自己紹介）: playDialog() でタップごとに進む。右上の「スキップ」で全部飛ばせる。
 * 文字は1文字ずつ出す（タップで全部出す）。
 * セリフ送り（2026-12-15 ユーザー決定）: 1回目は全文を表示、2回目で次へ。画面のどこでもタップ・クリック、Enter・Space、パッドの A。
 * スマホは縦横とも画面の下に小さく出す（2026-12-15 ユーザー「スマホのセリフUIは下に小さく」。styles/v100.css）。
 */
import { el } from './dom.js';
import { guide } from './inputGuide.js';
import { icon } from './icons.js';

const CHARS_PER_SECOND = 38;

export class LogiComms {
  constructor(game, root) {
    this.game = game;
    this.queue = [];
    this.current = null; // { line, shown, elapsed }
    this.dialog = null; // { resolve }
    this.holding = false; // ふだんの通信で、ゲームの時間を止めているか
    this.eatClick = false;
    this.eatenPointers = new Set();
    this.who = el('span', { class: 'logi-comms__who' });
    this.text = el('p', { class: 'logi-comms__text' });
    this.hint = el('span', { class: 'logi-comms__hint', });
    this.skip = el('button', {
      class: 'logi-comms__skip',
      type: 'button',
      'aria-label': 'スキップ',
      title: 'スキップ',
      onclick: (event) => {
        event.stopPropagation();
        this.skipAll();
      },
    }, [icon('skip-forward', { size: 13 }), el('span', { text: 'スキップ' })]);
    this.card = el('div', { class: 'logi-comms__card' }, [
      el('span', { class: 'logi-comms__signal', 'aria-hidden': 'true' }, [el('i'), el('i'), el('i')]),
      this.who,
      this.text,
      this.hint,
      this.skip,
    ]);
    this.node = el('div', { class: 'logi-comms', hidden: true, role: 'status', 'aria-live': 'polite' }, [this.card]);
    this.card.addEventListener('pointerdown', (event) => {
      event.stopPropagation();
      this.advance();
    });
    root.append(this.node);
    // 会話の間は、枠の外も含めて画面のどこを押しても先へ進む。下のボタンやゲームの操作には渡さない（2026-12-30 ユーザー決定）。
    // ほかの window の処理（入力方法の切り替えなど）は動かすので、一人称の射撃は defaultPrevented を見て止める（firstPersonAim.js）
    window.addEventListener('pointerdown', (event) => {
      this.eatClick = this.takesPress(event);
      if (!this.eatClick) return;
      this.eatenPointers.add(event.pointerId);
      event.preventDefault();
      event.stopPropagation();
      if (event.button === 0) this.advance();
    }, { capture: true });
    // 離したことも渡さない（ゲームは離したときに設備を開くため）。会話の前から押していた指やボタンは、そのまま離せる
    for (const type of ['pointerup', 'pointercancel']) {
      window.addEventListener(type, (event) => { if (this.eatenPointers.delete(event.pointerId)) event.stopPropagation(); }, { capture: true });
    }
    // 押したときに進めるので、離したときの click が（会話が終わった後の）下のボタンに届かないようにする。detail 0 はキーやプログラムからの click
    window.addEventListener('click', (event) => {
      if (event.detail === 0 || !(this.eatClick || this.takesPress(event))) return;
      this.eatClick = false;
      event.preventDefault();
      event.stopPropagation();
    }, { capture: true });
    for (const type of ['pointermove', 'wheel']) {
      window.addEventListener(type, (event) => { if (this.holding) event.stopPropagation(); }, { capture: true, passive: true });
    }
    // PC のセリフ送り（2026-12-16）: Enter・Space。1回目は全文を出し、2回目で次へ（タップ・パッドの A と同じ）
    window.addEventListener('keydown', (event) => {
      if (!this.current || this.node.hidden || event.repeat || this.game.pause?.paused) return;
      if (event.target?.closest?.('input, textarea, select, [contenteditable="true"]')) return;
      const isEnter = event.code === 'Enter' || event.code === 'NumpadEnter';
      if (!isEnter && event.code !== 'Space') return;
      event.preventDefault();
      event.stopPropagation();
      this.advance();
    }, { capture: true });
  }

  get active() {
    return Boolean(this.current);
  }

  /** この押しを会話が受け取るか（スキップのボタンと、手前に開いた画面はそのまま押せる） */
  takesPress(event) {
    if (!this.current || this.node.hidden || !(this.holding || this.dialog)) return false;
    if (this.game.panels?.isOpen || this.game.gamepad?.topModal()) return false;
    return !event.target.closest?.('.logi-comms__skip, .landing-skip');
  }

  /** ほかの画面や、途中で止められない操作の最中か（終わるまで出さずに待つ） */
  get mustWait() {
    const { game } = this;
    return Boolean(game.panels?.isOpen || game.mining?.active || game.overview?.active || game.loadGuard?.paused || game.touch?.editing || game.gamepad?.topModal());
  }

  /** ゲームの時間を止める・動かす（一時停止と同じ止め方。pauseMenu.js） */
  hold(on) {
    if (this.holding === on) return;
    this.holding = on;
    if (on) this.game.pause.freeze();
    else this.game.pause.unfreeze();
  }

  clear() {
    this.queue = [];
    this.current = null;
    this.node.hidden = true;
    this.hold(false);
    if (this.dialog) {
      const { resolve } = this.dialog;
      this.dialog = null;
      resolve(false);
    }
  }

  /** ふだんの通信を後ろに積む */
  enqueue(lines) {
    for (const line of lines) this.queue.push({ ...line, dialog: false });
    if (!this.current) this.next();
  }

  /** 会話（タップで進む）。全部見終わるかスキップで終わる。true=最後まで見た */
  playDialog(lines) {
    // ふだんの通信より先に出す
    this.queue = [...lines.map((line) => ({ ...line, dialog: true })), ...this.queue.filter((line) => !line.dialog)];
    this.current = null;
    return new Promise((resolve) => {
      this.dialog = { resolve };
      this.next();
    });
  }

  skipAll() {
    if (!this.dialog) {
      this.clear();
      return;
    }
    this.queue = this.queue.filter((line) => !line.dialog);
    const { resolve } = this.dialog;
    this.dialog = null;
    this.current = null;
    this.node.hidden = true;
    resolve(false);
    if (this.queue.length) this.next();
  }

  next() {
    const line = this.queue.shift();
    if (!line) {
      this.current = null;
      this.node.hidden = true;
      this.hold(false);
      if (this.dialog) {
        const { resolve } = this.dialog;
        this.dialog = null;
        resolve(true);
      }
      return;
    }
    this.current = { line, shown: 0, elapsed: 0 };
    this.node.hidden = false;
    this.node.classList.toggle('is-dialog', line.dialog);
    this.node.classList.toggle('is-player', line.speaker === 'player');
    this.card.style.setProperty('--who', line.color ?? '#5fe0c8');
    this.who.textContent = line.name ?? 'Logi';
    this.text.textContent = '';
    // コントローラーは A で次へ・B でスキップ（2026-12-10。gamepad.js の handleStory）
    this.hint.replaceChildren(guide('span', '', `<kb>クリック・Enter で次へ</kb><touch>タップで次へ</touch><pad>[A]次へ${line.dialog ? '　[B]スキップ' : ''}</pad>`));
    this.skip.hidden = !line.dialog;
    // 出るたびに軽く弾む
    this.card.classList.remove('is-in');
    void this.card.offsetWidth;
    this.card.classList.add('is-in');
    this.game.audio?.play?.('commsBeep');
  }

  /** タップ: 文字を出し切る → 次へ */
  advance() {
    const current = this.current;
    if (!current) return;
    const full = current.line.text;
    if (current.shown < full.length) {
      current.shown = full.length;
      this.text.textContent = full;
      return;
    }
    this.next();
  }

  update(dt) {
    const current = this.current;
    if (!current) return;
    // 着陸シーンの会話は、シーンが操作を止めている
    const covered = !current.line.dialog && this.mustWait;
    if (this.node.hidden !== covered) this.node.hidden = covered;
    this.hold(!covered && !current.line.dialog);
    if (covered) return;
    const full = current.line.text;
    if (current.shown < full.length) {
      current.elapsed += dt;
      const shown = Math.min(full.length, Math.floor(current.elapsed * CHARS_PER_SECOND));
      if (shown !== current.shown) {
        current.shown = shown;
        this.text.textContent = full.slice(0, shown);
      }
    }
  }
}
