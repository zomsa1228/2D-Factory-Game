/**
 * miningDialog.js
 * 採掘モードの小型ダイアログ（仕様9-5）。
 * 表示: 採掘対象名・リズム判定・採掘ペース・連続成功数・採掘済み数量（うちボーナス）・成功率
 * 1回押すと必ず1個。拍に合わせるとボーナス（2026-11-27）。
 *
 * 画面全体のクリック／タップを採掘判定に使う。ただし「中断」ボタンは判定から除外する。
 */
import { el, formatNumber } from './dom.js';
import { padHint, padText } from './padGlyphs.js';

const PURITY_NAMES = { low: '低純度', normal: '通常純度', high: '高純度' };

export class MiningDialog {
  constructor(game, root) {
    this.game = game;

    // 画面全体を覆う判定レイヤー
    this.layer = el('div', { class: 'mining-layer', hidden: true });
    this.layer.addEventListener('pointerdown', (event) => {
      if (event.target.closest('[data-no-beat]')) return; // 中断ボタンなどは除外
      event.preventDefault();
      game.mining.press();
    });

    this.title = el('div', { class: 'mining__title' });
    this.ring = el('div', { class: 'mining__ring' });
    this.target = el('div', { class: 'mining__target' });
    this.judge = el('div', { class: 'mining__judge' });
    this.rate = el('span', { class: 'num' });
    this.combo = el('span', { class: 'num' });
    this.mined = el('span', { class: 'num' });
    this.efficiency = el('span', { class: 'num' });
    this.speedFill = el('div', { class: 'mining__speed-fill' });
    this.note = el('p', { class: 'mining__note' });

    const stats = el('dl', { class: 'mining__stats' }, [
      el('div', {}, [el('dt', { text: '採掘済み' }), el('dd', {}, [this.mined])]),
      el('div', {}, [el('dt', { text: '連続成功' }), el('dd', {}, [this.combo])]),
      el('div', {}, [el('dt', { text: 'ペース' }), el('dd', {}, [this.rate])]),
      el('div', {}, [el('dt', { text: '成功率' }), el('dd', {}, [this.efficiency])]),
    ]);

    this.dialog = el('section', { class: 'mining', role: 'dialog', 'aria-label': '採掘' }, [
      el('button', { class: 'ui-close-x', type: 'button', 'aria-label': '閉じる', title: '中断して閉じる（Esc）', dataset: { noBeat: '' }, onclick: () => game.stopMining() }, ['✕']),
      this.title,
      el('div', { class: 'mining__rhythm' }, [this.target, this.ring, this.judge]),
      this.bonusLabel = el('p', { class: 'mining__bonus' }),
      el('div', { class: 'mining__speed', title: '連続成功で次のボーナスが増えるまで' }, [this.speedFill]),
      stats,
      this.note,
      el('button', { class: 'btn mining__stop', type: 'button', dataset: { noBeat: '' }, onclick: () => game.stopMining() }, ['中断する', el('span', { class: 'kb-only', text: '（Esc）' }), padHint('B', null, 'btn__pad')]),
    ]);
    this.layer.append(this.dialog);
    root.append(this.layer);

    game.events.on('mining:press', (result) => this.flash(result));
    game.events.on('mining:beat', () => this.pulse());
  }

  show(node) {
    this.layer.hidden = false;
    this.title.textContent = `${this.game.data.itemName(node.resource)}（${PURITY_NAMES[node.purity]}）`;
    this.note.replaceChildren(
      el('span', { class: 'kb-only', text: '画面のどこでもクリック／タップで1個。輪が内側の円に重なる瞬間に押すとボーナス' }),
      padText('[A]（[X]・[RT]でも）で1個。輪が内側の円に重なる瞬間に押すとボーナス。[B]でやめる', 'span', 'pad-only'),
    );
    this.judge.textContent = '';
  }

  hide() {
    this.layer.hidden = true;
  }

  flash({ hit, taken = 1, bonus = 0, repeat = false }) {
    // 1個は必ず取れる。拍に合えば「成功 +2」のようにボーナス込みの数を出す
    this.judge.textContent = taken <= 0 ? '満杯' : hit ? `成功 +${taken}` : `+${taken}`;
    this.judge.dataset.result = hit ? 'hit' : repeat ? 'hit' : 'miss';
    this.judge.classList.remove('is-pop');
    void this.judge.offsetWidth; // アニメーションを再生し直す
    this.judge.classList.add('is-pop');
    // 押したことが分かるようにダイアログも揺らす
    this.dialog.classList.remove('is-shake-hit', 'is-shake-miss');
    void this.dialog.offsetWidth;
    this.dialog.classList.add(hit ? 'is-shake-hit' : 'is-shake-miss');
  }

  pulse() {
    this.target.classList.remove('is-beat');
    void this.target.offsetWidth;
    this.target.classList.add('is-beat');
  }

  updateFrame() {
    const mining = this.game.mining;
    if (!mining.active) return;

    // 輪は拍の直後に大きく、次の拍の瞬間に内側の円と同じ大きさになる
    const scale = 1 + (1 - mining.beatPhase) * 1.6;
    this.ring.style.transform = `translate(-50%, -50%) scale(${scale})`;

    this.rate.textContent = `${formatNumber(mining.itemsPerMinute, 0)} 個/分`;
    this.combo.textContent = `${mining.combo}`;
    this.mined.textContent = mining.bonusCount ? `${mining.minedCount}（ボーナス${mining.bonusCount}）` : `${mining.minedCount}`;
    this.efficiency.textContent = `${Math.round(mining.efficiency * 100)}%`;

    // 次の成功で取れるボーナスと、次の段階までの連続成功
    const { comboPerExtraBonus = 5, maxBonusItems = 3 } = mining.config;
    const next = mining.nextBonus;
    this.bonusLabel.textContent = `拍に合わせると +1 に加えてボーナス +${next}${next >= maxBonusItems ? '（最大）' : ''}`;
    const ratio = next >= maxBonusItems ? 1 : (mining.combo % comboPerExtraBonus) / comboPerExtraBonus;
    this.speedFill.style.width = `${Math.max(4, ratio * 100)}%`;

    if (mining.inventoryFull) this.note.textContent = '持ち物がいっぱいです。中断して整理してください';
  }
}
