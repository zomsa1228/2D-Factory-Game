/**
 * ending.js
 * エンディング（2026-12-23 ユーザー決定: 最終納品 → エンディング画面 → そのまま工場を続ける。仕様 #653）。
 *
 * - 最終納品は data/phases/phases.json で final: true の付いたステップ（7-4「最終納品」）。
 * - そのシャトルが帰還したら1回だけ出す。ほかの画面・建築・運転などの最中は、それが終わってから出す。
 * - 画面はパネル（panels.js の kind 'ending'）として出すので、閉じ方・パッド操作・スマホの縮小は他の画面と同じ。
 *   工場の時間は止めない。閉じればそのまま続けられる。
 * - 見たかどうかと最終納品の時点の記録は hub.ending に入れてセーブする。もう一度見るときは Hub の「納品」の最終納品から。
 */
import { el } from './dom.js';
import { icon } from './icons.js';

/** 帰還の通知と音が落ち着いてから出すまでの秒数 */
const DELAY_SECONDS = 2;

export class Ending {
  constructor(game) {
    this.game = game;
    this.wait = DELAY_SECONDS;
    // 最終納品が届いた時点の記録（後から見返しても変わらない）
    game.events.on('hub:taskCompleted', (task) => {
      if (!task?.final) return;
      game.hub.ending = { seen: false, record: { ticks: game.loop.tickCount, day: game.dayClock.day + 1, deliveries: game.hub.history.length } };
    });
  }

  /** ほかの画面や操作の最中か（終わるまで待つ） */
  get busy() {
    const game = this.game;
    return Boolean(
      game.benchmarkMode || game.landing?.blocksInput || game.logiComms?.dialog || game.loadGuard.paused
      || game.panels.isOpen || game.buildMode.active || game.mining.active || game.driving || game.riding
      || game.gamepad?.topModal(),
    );
  }

  /** 毎フレーム: 最終納品が済んでいて、まだ見ていなければ出す */
  update(deltaSeconds) {
    const { hub, panels, audio } = this.game;
    if (!hub.cleared || hub.ending?.seen || this.busy) {
      this.wait = DELAY_SECONDS;
      return;
    }
    this.wait -= deltaSeconds;
    if (this.wait > 0) return;
    hub.ending = { ...hub.ending, seen: true };
    panels.open('ending');
    audio?.play('celebrate');
  }
}

function playTimeText(seconds) {
  const minutes = Math.floor(seconds / 60);
  return minutes >= 60 ? `${Math.floor(minutes / 60)}時間${minutes % 60}分` : `${minutes}分`;
}

/** パネルの中身 */
export function renderEnding(panels) {
  const { game } = panels;
  const { hub } = game;
  const record = hub.ending?.record;
  const farmLeft = hub.phases.some((phase) => phase.independent && phase.steps.some((step) => !hub.isDone(step.id)));
  const rows = record ? [
    ['遊んだ時間', playTimeText(record.ticks / hub.tps)],
    ['過ごした日数', `${record.day}日`],
    ['終えた納品', `${record.deliveries}件`],
  ] : [];
  return [
    panels.header('エンディング'),
    el('div', { class: 'ending' }, [
      el('div', { class: 'ending__mark', 'aria-hidden': 'true' }, [icon('rocket', { size: 36 })]),
      el('h3', { class: 'ending__title', text: '惑星の開拓は、これで一区切り' }),
      el('p', { class: 'ending__text', text: '最後の荷物が宇宙へ届きました。手で鉄を掘るところから始めて、ここまで工場をつないできました。' }),
      rows.length ? el('dl', { class: 'ending__record', 'aria-label': '最終納品までの記録' }, rows.map(([name, value]) => el('div', {}, [el('dt', { text: name }), el('dd', { text: value })]))) : null,
      el('p', { class: 'ending__note', text: `工場はこのまま続けられます。${farmLeft ? '農業の納品も残っています。' : ''}軌道エレベーターやランダムタスクの納品も、これまでどおり受け付けています。` }),
      el('button', { class: 'btn btn--primary ending__continue', type: 'button', onclick: () => panels.close(), text: '工場を続ける' }),
    ]),
  ];
}
