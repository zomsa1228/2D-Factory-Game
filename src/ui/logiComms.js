/**
 * logiComms.js
 * 1.0.0 段階7b: AI「Logi」の通信の字幕（仕様1.7）。
 * - ふだん: 右上の曲名の下に、邪魔にならないトーストで出す。プレイは止めず、読む時間がたつと次へ（2026-12-31 ユーザー決定）。札を押すと早送り→次へ。
 *   画面（パネル）・採掘・見渡しなどの最中は出さずに待ち、終わったら出す。置き場所は hud.js の talkSlot。
 * - 会話（着陸後の自己紹介）: playDialog() でタップごとに進む。右上の「スキップ」で全部飛ばせる。
 * 文字は1文字ずつ出す（タップで全部出す）。
 * セリフ送り（2026-12-15 ユーザー決定）: 1回目は全文を表示、2回目で次へ。会話は画面のどこでもタップ・クリック、Enter・Space、パッドの A。ふだんは札のタップ・クリックか Enter。
 */
import { el } from './dom.js';
import { guide } from './inputGuide.js';
import { icon } from './icons.js';

const CHARS_PER_SECOND = 38;

export class LogiComms {
  constructor(game, root) {
    this.game = game;
    this.queue = [];
    this.current = null; // { line, shown, elapsed, hold }
    this.dialog = null; // { resolve }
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
    this.root = root;
    (game.hud?.talkSlot ?? root).append(this.node);
    // 会話の間は画面のどこを押しても、ふだんは札を押すと先へ進む。札が消えた後の下のボタンやゲームの操作には渡さない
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

  /**
   * この押しを通信が受け取るか（スキップのボタンと、手前に開いた画面はそのまま押せる）。
   * スマホのふだんの札は CSS でタップを通すので、位置で見る。小さい画面で札がボタンやスティックにかかったときは、ボタンを優先する（仕様 #773）
   */
  takesPress(event) {
    if (!this.current || this.node.hidden) return false;
    if (!this.dialog && !this.card.contains(event.target)) {
      if (!event.target.matches?.('canvas, .fps-zone, .fps-zone *, .hud-topright')) return false; // .hud-topright は、札が入っている列そのもの
      const card = this.card.getBoundingClientRect();
      if (event.clientX < card.left || event.clientX > card.right || event.clientY < card.top || event.clientY > card.bottom) return false;
    }
    if (this.game.panels?.isOpen || this.game.gamepad?.topModal()) return false;
    return !event.target.closest?.('.logi-comms__skip, .landing-skip');
  }

  /** ほかの画面や、途中で止められない操作の最中か（終わるまで出さずに待つ） */
  get mustWait() {
    const { game } = this;
    return Boolean(game.panels?.isOpen || game.mining?.active || game.overview?.active || game.loadGuard?.paused || game.touch?.editing || game.gamepad?.topModal());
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
    this.place();
    this.skip.hidden = !line.dialog;
    // 出るたびに軽く弾む
    this.card.classList.remove('is-in');
    void this.card.offsetWidth;
    this.card.classList.add('is-in');
    this.game.audio?.play?.('commsBeep');
  }

  /** 会話は画面の下、ふだんは曲名や通知と同じ列（画面の向きや建築メニューで替わる） */
  place() {
    const slot = this.current.line.dialog ? this.root : this.game.hud.talkSlot;
    if (this.node.parentNode !== slot) slot.append(this.node);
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
    const covered = !current.line.dialog && this.mustWait;
    if (this.node.hidden !== covered) this.node.hidden = covered;
    if (covered) return;
    this.place();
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
