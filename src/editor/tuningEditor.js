/**
 * tuningEditor.js
 * 数値エディタ: 敵・自然・主人公の細かい数値を、ゲームとは別の画面で変えるツール（2026-12-25 ユーザー決定
 * 「別画面のエディタ」「エディタ別ツールとして内蔵してね」「アクセスをオプションのModから」）。
 * オプションの Mod タブから開く（タイトルでもゲーム中でも同じ）。
 * 変えた値はその場でこの端末に保存され、次にワールドを始めたときから効く（値の一覧と当て方は core/tuning.js）。
 */
import { el } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { showConfirmDialog } from '../ui/confirmDialog.js';
import { TUNING_TABS, fieldsByPath, readTuning, tuningGroups, tuningProblem, usableTuning, writeTuning } from '../core/tuning.js';

const loadJson = async (path) => {
  const response = await fetch(path);
  if (!response.ok) throw new Error(`${path} (${response.status})`);
  return response.json();
};

export class TuningEditor {
  /**
   * @param {HTMLElement} root 出す場所
   * @param {{ onClose: () => void, onClick: () => void }} options
   */
  constructor(root, { onClose, onClick }) {
    this.onClose = onClose;
    this.onClick = onClick;
    this.tab = TUNING_TABS[0].id;
    this.values = {};
    this.rows = new Map();
    this.tabs = el('div', { class: 'tuning__tabs', role: 'tablist', 'aria-label': '数値の種類' }, TUNING_TABS.map(({ id, name }) => el('button', {
      class: 'tab', type: 'button', role: 'tab', 'data-tab': id, onclick: () => { this.onClick(); this.showTab(id); },
    }, [name])));
    this.body = el('div', { class: 'tuning__body', role: 'tabpanel' });
    this.status = el('p', { class: 'tuning__status', role: 'status' });
    this.copyText = el('textarea', { class: 'tuning__copy', rows: 3, readonly: true, hidden: true, 'aria-label': '変えた値' });
    this.resetButton = el('button', { class: 'btn', type: 'button', onclick: () => this.confirmReset() }, [icon('rotate-ccw', { size: 16 }), '全部標準に戻す']);
    this.copyButton = el('button', { class: 'btn btn--primary', type: 'button', onclick: () => this.copy() }, [icon('clipboard-list', { size: 16 }), '変えた値をコピーする']);
    this.root = el('section', { class: 'tuning', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'tuning-title' }, [
      el('header', { class: 'tuning__head' }, [
        el('h2', { class: 'tuning__title', id: 'tuning-title', text: '数値エディタ' }),
        el('p', { class: 'tuning__lead', text: '変えた値はこの端末に保存され、次にワールドを始めたときから効きます。' }),
        el('button', { class: 'ui-close-x', type: 'button', 'aria-label': '閉じる', title: '閉じる', onclick: () => { this.onClick(); this.close(); } }, [icon('x', { size: 18 })]),
      ]),
      this.tabs,
      this.body,
      el('footer', { class: 'tuning__foot' }, [this.status, this.copyText, el('div', { class: 'tuning__actions' }, [this.resetButton, this.copyButton])]),
    ]);
    // 後ろのオプション画面・ゲームにキーを渡さない。Esc は、打っている欄 → 確認 → エディタの順に閉じる
    this.root.addEventListener('keydown', (event) => event.stopPropagation());
    this.onKey = (event) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopImmediatePropagation();
      const confirm = this.root.querySelector('.guard-backdrop .ui-close-x');
      if (document.activeElement?.matches('.tuning__input')) document.activeElement.blur();
      else if (confirm) confirm.click();
      else this.close();
    };
    window.addEventListener('keydown', this.onKey, true);
    root.append(this.root);
    this.ready = this.load();
  }

  async load() {
    this.refreshFoot('読み込んでいます…');
    try {
      const [config, biomes] = await Promise.all([loadJson('data/systems/config.json'), loadJson('data/world/biomes.json')]);
      this.groups = tuningGroups({ config, biomes: biomes.biomes });
    } catch (error) {
      console.error('[tuning]', error);
      this.refreshFoot('数値を読み込めませんでした。閉じてからもう一度開いてください。', true);
      return;
    }
    this.fields = fieldsByPath(this.groups);
    this.values = usableTuning(this.fields, readTuning());
    this.showTab(this.tab);
    this.refreshFoot();
  }

  close() {
    // 打ちかけの値は、欄から離れたときに確定する
    if (this.root.contains(document.activeElement)) document.activeElement.blur();
    window.removeEventListener('keydown', this.onKey, true);
    this.root.remove();
    this.onClose();
  }

  showTab(id) {
    this.tab = id;
    for (const button of this.tabs.children) {
      button.classList.toggle('is-active', button.dataset.tab === id);
      button.setAttribute('aria-selected', String(button.dataset.tab === id));
    }
    if (!this.groups) return;
    this.rows.clear();
    this.body.replaceChildren(
      ...(id === 'nature' ? [el('p', { class: 'tuning__note', text: '木や石を増やすと、もう建てた物と重なることがあります。増やすときは新しいワールドで試してください。前の版の小さいワールドでは、木と石の量は変わりません。' })] : []),
      el('div', { class: 'tuning__groups' }, this.groups.filter((group) => group.tab === id).map((group) => el('section', { class: 'tuning__group', 'aria-label': group.title }, [
        el('h3', { class: 'tuning__group-title', text: group.title }),
        ...group.fields.map((field) => this.row(field)),
      ]))),
    );
    this.body.scrollTop = 0;
  }

  row(field) {
    const { label, path, min, max, step, unit, note, standard } = field;
    const input = el('input', {
      class: 'tuning__input', type: 'number', inputmode: field.integer ? 'numeric' : 'decimal', min, max, step: 'any', 'aria-label': `${field.group} ${label}`,
      onchange: () => this.set(field, input.value.trim() === '' ? NaN : Number(input.value)),
      onkeydown: (event) => { if (event.key === 'Enter') input.blur(); },
    });
    const nudge = (direction) => {
      const next = Number(((this.values[path] ?? standard) + direction * step).toFixed(6));
      this.set(field, Math.min(max, Math.max(min, next)));
    };
    const error = el('p', { class: 'tuning__error', role: 'alert', hidden: true });
    // 変えている間は、標準の値の表示がそのまま「戻す」ボタンになる
    const standardText = () => ['標準 ', el('span', { class: 'tuning__number', text: String(standard) }), unit ? ` ${unit}` : ''];
    const plain = el('span', {}, standardText());
    const reset = el('button', { class: 'tuning__reset', type: 'button', 'aria-label': `${label}を標準の ${standard} に戻す`, onclick: () => this.set(field, standard) }, [icon('rotate-ccw', { size: 12 }), el('span', {}, [...standardText(), ' に戻す'])]);
    const row = el('div', { class: 'tuning__row' }, [
      el('div', { class: 'tuning__label' }, [
        el('span', { class: 'tuning__name', text: label }),
        el('span', { class: 'tuning__detail' }, [plain, reset, note ? el('span', { text: note }) : null]),
      ]),
      el('div', { class: 'tuning__control' }, [
        el('button', { class: 'btn tuning__nudge', type: 'button', 'aria-label': `${label}を減らす`, onclick: () => nudge(-1) }, [icon('minus', { size: 16 })]),
        input,
        el('button', { class: 'btn tuning__nudge', type: 'button', 'aria-label': `${label}を増やす`, onclick: () => nudge(1) }, [icon('plus', { size: 16 })]),
      ]),
      error,
    ]);
    this.rows.set(path, { row, input, error, plain, reset });
    this.refreshRow(field);
    return row;
  }

  refreshRow({ path, standard }, problem = '') {
    const { row, input, error, plain, reset } = this.rows.get(path);
    const changed = path in this.values;
    if (!problem) input.value = String(this.values[path] ?? standard);
    row.classList.toggle('is-changed', changed);
    reset.hidden = !changed && !problem;
    plain.hidden = !reset.hidden;
    input.setAttribute('aria-invalid', String(Boolean(problem)));
    error.hidden = !problem;
    error.textContent = problem ? `${problem}（保存していません）` : '';
  }

  set(field, value) {
    const problem = tuningProblem(this.fields, this.values, field.path, value);
    if (!problem) {
      const next = { ...this.values, [field.path]: value };
      if (value === field.standard) delete next[field.path];
      if (!this.save(next)) return;
    }
    this.refreshRow(field, problem);
  }

  save(values) {
    if (!writeTuning(values)) {
      this.refreshFoot('この端末に保存できませんでした。ブラウザの保存が止められていないか確かめてください。', true);
      return false;
    }
    this.values = values;
    this.copyText.hidden = true;
    this.refreshFoot();
    return true;
  }

  get changedCount() {
    return Object.keys(this.values).length;
  }

  refreshFoot(text = this.changedCount ? `${this.changedCount}件変えています（保存済み）` : '全部標準の値です', warn = false) {
    this.status.textContent = text;
    this.status.classList.toggle('is-warn', warn);
    this.resetButton.disabled = this.changedCount === 0;
    this.copyButton.disabled = this.changedCount === 0;
  }

  confirmReset() {
    showConfirmDialog(this.root, {
      title: '全部標準に戻しますか？',
      text: `変えた ${this.changedCount}件の値が消えます。残したいときは、先に「変えた値をコピーする」を押してください。`,
      confirm: '標準に戻す',
      onConfirm: () => {
        if (!this.save({})) return;
        this.showTab(this.tab);
        this.refreshFoot('標準の値に戻しました');
      },
    });
  }

  /** 変えた値を、読んで分かる形の文字にする。[] の中は JSON の場所 */
  exportText() {
    const lines = [...this.fields.values()].filter(({ path }) => path in this.values)
      .map(({ group, label, path, standard, unit }) => `${group}・${label}: ${standard} → ${this.values[path]}${unit ? ` ${unit}` : ''} [${path}]`);
    return ['Logistories 数値の調整', ...lines].join('\n');
  }

  async copy() {
    this.onClick();
    this.copyText.value = this.exportText();
    try {
      await navigator.clipboard.writeText(this.copyText.value);
      this.refreshFoot('コピーしました');
    } catch {
      this.copyText.hidden = false;
      this.copyText.select();
      this.refreshFoot('自動でコピーできませんでした。下の文字を選んでコピーしてください', true);
    }
  }
}
