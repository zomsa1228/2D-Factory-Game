/**
 * logiComms.js
 * 1.0.0 段階7b: AI「Logi」の通信の字幕（仕様1.7）。
 * - ふだん: 画面下に短く出して、時間がたつと次へ（プレイは止めない）。タップすると早送り→次へ。札の下のボタンはそのまま押せる。
 * - 会話（着陸後の自己紹介）: playDialog() でタップごとに進む。右上の「スキップ」で全部飛ばせる。
 * 文字は1文字ずつ出す（タップで全部出す）。
 * セリフ送り（2026-12-15 ユーザー決定）: 1回目は全文を表示、2回目で次へ。タップ・クリック・Enter（会話中は Space も）・パッドの A。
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
    this.current = null; // { line, shown, elapsed, hold, done }
    this.dialog = null; // { resolve }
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
    // スマホのふだんの通信（仕様 #773）: 札はタップを通すので、札の上のタッチをここで受ける。下にボタンやスティックがあれば、そちらを優先する
    window.addEventListener('pointerdown', (event) => {
      if (!this.current || this.current.line.dialog || this.node.hidden || !document.body.classList.contains('is-touch')) return;
      if (!event.target.closest?.('canvas, .fps-zone')) return;
      const card = this.card.getBoundingClientRect();
      if (event.clientX < card.left || event.clientX > card.right || event.clientY < card.top || event.clientY > card.bottom) return;
      event.preventDefault();
      event.stopPropagation();
      this.advance();
    }, { capture: true });
    // PC のセリフ送り（2026-12-16）: Enter（会話中は Space も）。1回目は全文を出し、2回目で次へ（タップ・パッドの A と同じ）
    window.addEventListener('keydown', (event) => {
      if (!this.current || this.node.hidden || event.repeat || this.game.pause?.paused) return;
      if (event.target?.closest?.('input, textarea, select, [contenteditable="true"]')) return;
      const isEnter = event.code === 'Enter' || event.code === 'NumpadEnter';
      if (!isEnter && !(event.code === 'Space' && this.current.line.dialog)) return;
      event.preventDefault();
      event.stopPropagation();
      this.advance();
    }, { capture: true });
  }

  get active() {
    return Boolean(this.current);
  }

  clear() {
    this.queue = [];
    this.current = null;
    this.node.hidden = true;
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
      this.queue = [];
      this.current = null;
      this.node.hidden = true;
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
      if (this.dialog) {
        const { resolve } = this.dialog;
        this.dialog = null;
        resolve(true);
      }
      return;
    }
    this.current = { line, shown: 0, elapsed: 0, hold: 0 };
    this.node.hidden = false;
    this.node.classList.toggle('is-dialog', line.dialog);
    this.node.classList.toggle('is-player', line.speaker === 'player');
    this.card.style.setProperty('--who', line.color ?? '#5fe0c8');
    this.who.textContent = line.name ?? 'Logi';
    this.text.textContent = '';
    // コントローラーは A で次へ・B でスキップ（2026-12-10。gamepad.js の handleStory）
    this.hint.replaceChildren(...(line.dialog ? [guide('span', '', '<kb>クリック・Enter で次へ</kb><touch>タップで次へ</touch><pad>[A]次へ　[B]スキップ</pad>')] : []));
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
    // 画面（パネル）を開いている間は隠して止める（読み逃さないように、閉じたら続きから）
    const covered = Boolean(this.game.panels?.isOpen) && !current.line.dialog;
    if (this.node.hidden !== covered) this.node.hidden = covered;
    if (covered) return;
    const full = current.line.text;
    if (current.shown < full.length) {
      current.elapsed += dt;
      const shown = Math.min(full.length, Math.floor(current.elapsed * CHARS_PER_SECOND));
      if (shown !== current.shown) {
        current.shown = shown;
        this.text.textContent = full.slice(0, shown);
      }
      return;
    }
    if (current.line.dialog) return; // 会話はタップで進む
    current.hold += dt;
    // 読む時間: 文字数に応じて 3〜9 秒
    if (current.hold >= Math.min(9, Math.max(3, full.length * 0.09))) this.next();
  }
}
