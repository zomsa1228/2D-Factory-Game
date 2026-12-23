/**
 * confirmDialog.js
 * 取り消せない操作・物が失われる操作の前の確認（仕様 #712）。
 * 見た目は緊急停止のダイアログ（loadGuardDialog.js）と同じ部品を使うので、UI配置の調整も「負荷の警告」と共通。
 * role="alertdialog" なのでコントローラーでもそのまま選べる（B で閉じる）。
 */
import { el } from './dom.js';
import { icon } from './icons.js';

/**
 * @param {HTMLElement} root 出す場所
 * @param {{ title: string, text: string, confirm: string, onConfirm: () => void, onCancel?: () => void }} options
 */
export function showConfirmDialog(root, { title, text, confirm, onConfirm, onCancel }) {
  const finish = (action) => {
    backdrop.remove();
    document.removeEventListener('keydown', onKey, true);
    action?.();
  };
  const cancel = () => finish(onCancel);
  const onKey = (event) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    cancel();
  };
  const stay = el('button', { class: 'btn', type: 'button', onclick: cancel, text: 'やめる' });
  const backdrop = el('div', { class: 'guard-backdrop', role: 'alertdialog', 'aria-modal': 'true', 'aria-labelledby': 'confirm-title', 'aria-describedby': 'confirm-text' }, [
    el('div', { class: 'guard-dialog confirm-dialog' }, [
      el('button', { class: 'ui-close-x', type: 'button', 'aria-label': '閉じる', title: '閉じる', onclick: cancel }, [icon('x', { size: 18 })]),
      el('h2', { class: 'guard-dialog__title', id: 'confirm-title', text: title }),
      el('p', { class: 'guard-dialog__text', id: 'confirm-text', text }),
      el('div', { class: 'panel__actions' }, [stay, el('button', { class: 'btn btn--danger', type: 'button', onclick: () => finish(onConfirm), text: confirm })]),
    ]),
  ]);
  backdrop.addEventListener('pointerdown', (event) => {
    if (event.target === backdrop) cancel();
  });
  document.addEventListener('keydown', onKey, true);
  root.append(backdrop);
  stay.focus({ preventScroll: true });
}
