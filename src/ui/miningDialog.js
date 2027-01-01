/**
 * miningDialog.js
 * 採掘モードの小型ダイアログ（仕様9-5）。
 * 表示: 採掘対象名・（木などの壊せる物は残りHP）・リズム判定・採掘ペース・連続成功数・採掘済み数量（うちボーナス）・成功率
 * 1回押すと必ず1個。拍に合わせるとボーナス（2026-11-27）。
 *
 * 画面全体のクリック／タップを採掘判定に使う。ただし「中断」ボタンは判定から除外する。
 */
import { el, formatNumber } from './dom.js';
import { icon } from './icons.js';
import { padHint } from './padGlyphs.js';
import { guide } from './inputGuide.js';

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
    this.minedBonus = el('small', { class: 'mining__mined-bonus' });
    this.efficiency = el('span', { class: 'num' });
    this.speedFill = el('div', { class: 'mining__speed-fill' });
    this.note = el('p', { class: 'mining__note' });
    // 壊せる物（木など）の残り（HP）。2026-12-14 ユーザー「あとどれぐらいで壊れるか分かりやすく」。鉱床は無限なので出さない
    this.hpFill = el('div', { class: 'mining__hp-fill' });
    this.hpText = el('span', { class: 'mining__hp-text' });
    this.hp = el('div', { class: 'mining__hp', hidden: true, role: 'meter', 'aria-label': '残りの耐久（HP）' }, [
      el('span', { class: 'mining__hp-label', text: 'HP' }),
      el('div', { class: 'mining__hp-bar' }, [this.hpFill]),
      this.hpText,
    ]);

    const stats = el('dl', { class: 'mining__stats' }, [
      el('div', {}, [el('dt', { text: '採掘済み' }), el('dd', {}, [this.mined, this.minedBonus])]),
      el('div', {}, [el('dt', { text: '連続成功' }), el('dd', {}, [this.combo])]),
      el('div', {}, [el('dt', { text: '毎分' }), el('dd', {}, [this.rate])]),
      el('div', {}, [el('dt', { text: '成功率' }), el('dd', {}, [this.efficiency])]),
    ]);

    this.dialog = el('section', { class: 'mining', role: 'dialog', 'aria-label': '採掘' }, [
      el('button', { class: 'ui-close-x', type: 'button', 'aria-label': '閉じる', title: '中断して閉じる（Esc）', dataset: { noBeat: '' }, onclick: () => game.stopMining() }, [icon('x', { size: 18 })]),
      this.title,
      this.hp,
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
      guide('span', '', '<kb>画面のどこでもクリック（{jump} でも）で1個。</kb><touch>画面のどこでもタップで1個。</touch><pad>[A]（[X]・[RT]でも）で1個。</pad>輪が内側の円に重なる瞬間に押すとボーナス<pad>。[B]でやめる</pad>'),
    );
    this.judge.textContent = '';
    this.hp.hidden = !node.tree;
    this.lastHp = null;
    this.updateHp();
  }

  /** 木の残り（取った木材1個で1減る。ボーナスの分も減る）。0 で倒れる */
  updateHp() {
    const node = this.game.mining.node;
    if (!node?.tree) return;
    const max = Math.max(1, node.initialWood ?? node.wood ?? 1);
    const left = Math.max(0, node.wood ?? 0);
    if (left === this.lastHp) return;
    const hit = this.lastHp !== null && left < this.lastHp;
    this.lastHp = left;
    const ratio = left / max;
    this.hpFill.style.width = `${Math.max(0, ratio * 100)}%`;
    this.hp.dataset.level = ratio <= 0.25 ? 'low' : ratio <= 0.5 ? 'mid' : 'high';
    this.hpText.textContent = `${left} / ${max}`;
    this.hp.setAttribute('aria-valuenow', String(left));
    this.hp.setAttribute('aria-valuemax', String(max));
    if (hit) {
      this.hp.classList.remove('is-hit');
      void this.hp.offsetWidth;
      this.hp.classList.add('is-hit');
    }
  }

  hide() {
    this.layer.hidden = true;
  }

  flash({ hit, taken = 1, bonus = 0, repeat = false }) {
    // 1個は必ず取れる。拍に合えば「成功」と「+2」の2段でボーナス込みの数を出す
    this.judge.textContent = taken <= 0 ? '満杯' : hit ? `成功\n+${taken}` : `+${taken}`;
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

    this.rate.textContent = `${formatNumber(mining.itemsPerMinute, 0)}個`;
    this.combo.textContent = `${mining.combo}`;
    this.mined.textContent = `${mining.minedCount}`;
    this.minedBonus.textContent = mining.bonusCount ? `ボーナス${mining.bonusCount}` : '';
    this.efficiency.textContent = `${Math.round(mining.efficiency * 100)}%`;
    this.updateHp();

    // 次の成功で取れるボーナスと、次の段階までの連続成功
    const { comboPerExtraBonus = 5, maxBonusItems = 3 } = mining.config;
    const next = mining.nextBonus;
    this.bonusLabel.textContent = `拍に合うと +1 とボーナス +${next}${next >= maxBonusItems ? '（最大）' : ''}`;
    const ratio = next >= maxBonusItems ? 1 : (mining.combo % comboPerExtraBonus) / comboPerExtraBonus;
    this.speedFill.style.width = `${Math.max(4, ratio * 100)}%`;

    if (mining.inventoryFull) this.note.textContent = '持ち物がいっぱいです。中断して整理してください';
  }
}
