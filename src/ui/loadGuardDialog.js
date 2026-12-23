/**
 * loadGuardDialog.js
 * 緊急停止のダイアログ（仕様24-4）。画面中央に出し、ゲームの時間は止まったまま。
 * 「再開」はそのまま押せる。負荷を無視する・警告を止める再開には「保証しないこと」への同意（チェック）が必要。
 */
import { el } from './dom.js';
import { icon } from './icons.js';

export class LoadGuardDialog {
  constructor(game, root) {
    this.game = game;
    this.backdrop = el('div', { class: 'guard-backdrop', hidden: true, role: 'alertdialog', 'aria-modal': 'true', 'aria-labelledby': 'guard-title' });
    root.append(this.backdrop);
    game.events.on('loadGuard:paused', (reasons) => this.show(reasons));
    game.events.on('loadGuard:resumed', () => this.hide());
  }

  show(reasons) {
    const game = this.game;
    const status = el('p', { class: 'save-status', 'aria-live': 'polite' });
    const agree = el('input', { type: 'checkbox', id: 'guard-agree' });
    const resumeIgnore = el('button', { class: 'btn btn--danger', type: 'button', disabled: true, onclick: () => game.loadGuard.resume(), text: '負荷を無視して再開' });
    const resumeSuppress = el('button', { class: 'btn', type: 'button', disabled: true, onclick: () => {
      game.loadGuard.resume({ suppress: true });
      game.hud.toast('このワールドでは負荷の警告を止めました（監視は続けます。負荷表示 F3 で確認できます）', 'warn');
    }, text: '警告を止めて再開（このワールドのみ）' });
    agree.addEventListener('change', () => {
      resumeIgnore.disabled = !agree.checked;
      resumeSuppress.disabled = !agree.checked;
    });
    const dialog = el('div', { class: 'guard-dialog' }, [
      // 閉じる = ゲームに戻る（まだ重ければ、もう一度止まる）
      el('button', { class: 'ui-close-x', type: 'button', 'aria-label': '閉じて再開', title: '閉じて再開', onclick: () => game.loadGuard.resume() }, [icon('x', { size: 18 })]),
      el('div', { class: 'guard-dialog__eyebrow', text: '緊急停止' }),
      el('h2', { class: 'guard-dialog__title', id: 'guard-title', text: '負荷が高いため、ゲームを一時停止しました' }),
      el('p', { class: 'guard-dialog__text', text: '次の値が危険な状態のまま続いています。工場・輸送・電力などの時間は止まっています。' }),
      el('ul', { class: 'guard-dialog__reasons' }, reasons.map((reason) => el('li', {}, [el('span', { text: reason.label }), el('span', { class: 'num', text: reason.value }), el('span', { class: 'guard-dialog__limit', text: reason.limit })]))),
      el('p', { class: 'guard-dialog__text', text: '「再開」でそのまま続けられます。重い状態が続くと、もう一度止まります。先にセーブしておくことをおすすめします。' }),
      el('div', { class: 'panel__actions' }, [
        el('button', { class: 'btn btn--primary', type: 'button', onclick: () => game.loadGuard.resume(), text: '再開' }),
        el('button', { class: 'btn', type: 'button', onclick: () => {
          const ok = game.saveSystem.saveToBrowser();
          status.textContent = ok ? 'ブラウザ内に保存しました' : 'ブラウザ内に保存できませんでした。セーブ画面からJSONを書き出してください';
          status.dataset.tone = ok ? 'good' : 'warn';
        }, text: 'ブラウザ内に保存' }),
        el('button', { class: 'btn', type: 'button', onclick: () => {
          const text = game.saveSystem.exportText();
          game.saveSystem.download(text).then((result) => {
            status.textContent = result === 'saved' ? 'JSONを書き出しました' : 'ファイルに保存できませんでした。セーブ画面の「コピー」で残してください';
            status.dataset.tone = result === 'saved' ? 'good' : 'warn';
          });
        }, text: 'JSONを書き出す' }),
      ]),
      el('label', { class: 'guard-dialog__agree', for: 'guard-agree' }, [agree, el('span', { text: '負荷を無視して再開すると、正常な動作・安定した動作・データの完全な保全は保証されません。これに同意します。' })]),
      el('div', { class: 'panel__actions' }, [resumeIgnore, resumeSuppress]),
      status,
    ]);
    this.backdrop.replaceChildren(dialog);
    this.backdrop.hidden = false;
  }

  hide() {
    this.backdrop.hidden = true;
    this.backdrop.replaceChildren();
  }
}
