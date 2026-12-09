/**
 * endlessWorldDialog.js
 * 無限ワールドを作る前の確認（2026-12-03 ユーザー指示「選択して実行する前に危険だという忠告を出す」）。
 *
 * 無限ワールドは端が無く、プレイヤーの周りのチャンクを移動に合わせて作り続ける（chunkWorld.js の endless）。
 * 重さ・セーブの大きさ・端末による不安定さを並べて見せ、同意のチェックを入れないと作れない。
 * 見た目は緊急停止のダイアログ（loadGuardDialog.js）と同じ部品を使う。
 */
import { el } from './dom.js';
import { icon } from './icons.js';

/** 確認画面に並べる危険（見出し・説明） */
export const ENDLESS_RISKS = [
  ['重くなります', '移動している間はずっと、行く先の地形・木・鉱床を作り続けます。走ったり乗り物で速く移動したりすると、カクついたり地形の表示が遅れたりします。スマホは発熱や電池の減りが早くなります。'],
  ['セーブが大きくなります', '遠くまで建てる・木を切るほどセーブが大きくなります。ブラウザ内の保存の上限を超えると保存できなくなることがあり、QRコードでの転送も枚数が増えます。'],
  ['端末によっては不安定です', 'メモリの少ない端末では、タブが落ちたり勝手に再読み込みされたりして、保存していない進み具合が消えることがあります。'],
  ['遠くの工場も止まりません', '画面に映らない遠くの設備も計算し続けます。広く建てるほど重くなります。'],
  ['とても遠くでは表示が乱れます', 'スタート地点から数十km以上離れると、物が小さく揺れたり、すき間が見えたりすることがあります。'],
];

/**
 * 確認画面を出す。「作る」を押したら onConfirm を呼ぶ
 * @param {object} game
 * @param {HTMLElement} root
 * @param {() => void} onConfirm
 */
export function showEndlessWorldDialog(game, root, onConfirm) {
  const backdrop = el('div', { class: 'guard-backdrop endless-backdrop', role: 'alertdialog', 'aria-modal': 'true', 'aria-labelledby': 'endless-title', 'aria-describedby': 'endless-lead' });
  const close = () => {
    backdrop.remove();
    document.removeEventListener('keydown', onKey, true);
  };
  const onKey = (event) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    close();
  };
  const status = el('p', { class: 'save-status', 'aria-live': 'polite' });
  const agree = el('input', { type: 'checkbox', id: 'endless-agree' });
  const create = el('button', { class: 'btn btn--danger', type: 'button', disabled: true, onclick: () => {
    close();
    onConfirm();
  }, text: '無限ワールドを作る' });
  agree.addEventListener('change', () => { create.disabled = !agree.checked; });

  const dialog = el('div', { class: 'guard-dialog endless-dialog' }, [
    el('button', { class: 'ui-close-x', type: 'button', 'aria-label': '閉じる', title: '閉じる', onclick: () => close() }, [icon('x', { size: 18 })]),
    el('div', { class: 'guard-dialog__eyebrow endless-dialog__eyebrow' }, [icon('triangle-alert', { size: 14 }), el('span', { text: 'WARNING · ENDLESS WORLD' })]),
    el('h2', { class: 'guard-dialog__title', id: 'endless-title', text: '無限ワールドは重く、不安定になることがあります' }),
    el('p', { class: 'guard-dialog__text', id: 'endless-lead', text: '端の無いワールドです。歩いた先の地形をその場で作り続け、離れた所は捨てて、戻ってきたら同じ形に作り直します。次のことを確かめてから作ってください。' }),
    el('ol', { class: 'endless-risks' }, ENDLESS_RISKS.map(([title, text]) => el('li', {}, [
      el('span', { class: 'endless-risks__title', text: title }),
      el('span', { class: 'endless-risks__text', text }),
    ]))),
    // タイトル画面から作るとき（game なし）は、閉じるワールドが無いので書き出しを出さない（2026-12-05）
    game ? el('p', { class: 'guard-dialog__text', text: '今のワールドは閉じます。続きを遊びたい場合は、先にJSONを書き出しておいてください。' }) : null,
    game ? el('div', { class: 'panel__actions' }, [
      el('button', { class: 'btn', type: 'button', onclick: () => {
        const text = game.saveSystem.exportText();
        game.saveSystem.download(text).then((result) => {
          status.textContent = result === 'saved' ? '今のワールドをJSONに書き出しました' : 'ファイルに保存できませんでした。セーブ画面の「コピー」で残してください';
          status.dataset.tone = result === 'saved' ? 'good' : 'warn';
        });
      }, text: '今のワールドをJSONに書き出す' }),
    ]) : null,
    el('label', { class: 'guard-dialog__agree', for: 'endless-agree' }, [agree, el('span', { text: '上の危険を理解しました。動作が重くなったり、データが消えたりしても自分の責任で遊びます。' })]),
    el('div', { class: 'panel__actions' }, [
      el('button', { class: 'btn', type: 'button', onclick: close, text: 'やめる' }),
      create,
    ]),
    status,
  ]);
  backdrop.append(dialog);
  backdrop.addEventListener('pointerdown', (event) => {
    if (event.target === backdrop) close();
  });
  document.addEventListener('keydown', onKey, true);
  root.append(backdrop);
  agree.focus({ preventScroll: true });
  return { close };
}
