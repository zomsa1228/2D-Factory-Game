/**
 * tuningEditor.js
 * 数値エディタ: 敵・自然・主人公の細かい数値を、ゲームとは別の画面で変えるツール（2026-12-25 ユーザー決定
 * 「別画面のエディタ」「エディタ別ツールとして内蔵してね」「アクセスをオプションのModから」）。
 * レシピ（材料・数量・時間）とフェーズ（納品物・数量・解放する設備）も変えられる（2026-12-30、仕様 #844）。
 * オプションの Mod タブから開く（タイトルでもゲーム中でも同じ）。
 * 変えた値はその場でこの端末に保存され、次にワールドを始めたときから効く（値の一覧と当て方は core/tuning.js）。
 */
import { el } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { showConfirmDialog } from '../ui/confirmDialog.js';
import { TUNING_TABS, fieldsByPath, readTuning, same, stuckSteps, tuningGroups, tuningProblem, tuningSource, tuningText, usableTuning, writeTuning } from '../core/tuning.js';

const loadJson = async (path) => {
  const response = await fetch(path);
  if (!response.ok) throw new Error(`${path} (${response.status})`);
  return response.json();
};

const FILES = {
  config: 'data/systems/config.json',
  biomes: 'data/world/biomes.json',
  recipes: 'data/recipes/recipes.json',
  items: 'data/items/items.json',
  buildings: 'data/buildings/buildings.json',
  phases: 'data/phases/phases.json',
  deliveries: 'data/hub/deliveries.json',
};

const NOTES = {
  nature: '木や石を増やすと、もう建てた物と重なることがあります。増やすときは新しいワールドで試してください。前の版の小さいワールドでは、木と石の量は変わりません。',
  recipes: '材料を替えると、動いている工場では前の材料がベルトに残って止まることがあります。残った物は取り除いてください。',
  phases: 'フェーズ1から先の課題です。課題の題名と説明の文は変わりません。もう解放した設備は、別の課題へ移しても使えます。',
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
    this.sections = {}; // タブごとの、選んでいる設備・フェーズ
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
      const files = await Promise.all(Object.entries(FILES).map(async ([key, path]) => [key, await loadJson(path)]));
      const loaded = Object.fromEntries(files);
      this.source = tuningSource(loaded);
      this.categories = loaded.items.categories;
      this.groups = tuningGroups(this.source);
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
    const groups = this.groups.filter((group) => group.tab === id);
    const note = NOTES[id] ? el('p', { class: 'tuning__note', text: NOTES[id] }) : null;
    this.stuck = null;
    if (groups[0].section) this.body.replaceChildren(note, ...this.sectionView(id, groups));
    else {
      this.body.replaceChildren(...(note ? [note] : []), el('div', { class: 'tuning__groups' }, groups.map((group) => el('section', { class: 'tuning__group', 'aria-label': group.title }, [
        el('h3', { class: 'tuning__group-title', text: group.title }),
        ...group.fields.map((field) => this.row(field)),
      ]))));
    }
    this.body.scrollTop = 0;
  }

  /* ---------- レシピ・フェーズ: 設備かフェーズを選び、1つずつ開いて変える ---------- */
  sectionView(tab, groups) {
    const names = new Map(groups.map((group) => [group.section.id, group.section.name]));
    this.sections[tab] ??= groups[0].section.id;
    const list = el('div', { class: 'tuning__list' });
    const fill = () => {
      this.rows.clear();
      list.replaceChildren(...groups.filter((group) => group.section.id === this.sections[tab]).map((group) => this.entry(group)));
    };
    const pick = el('select', { class: 'select tuning__select', 'aria-label': tab === 'recipes' ? '設備' : 'フェーズ', onchange: () => {
      this.sections[tab] = pick.value;
      fill();
    } }, [...names].map(([id, name]) => el('option', { value: id, text: name, selected: id === this.sections[tab] })));
    this.stuck = el('p', { class: 'tuning__error', role: 'alert' });
    this.refreshStuck();
    fill();
    return [el('label', { class: 'tuning__pick' }, [el('span', { text: tab === 'recipes' ? '設備' : 'フェーズ' }), pick]), this.stuck, list];
  }

  /** レシピ1つ・課題1つ。中身は開いたときに作る（品物の選択肢が多いため） */
  entry(group) {
    const detail = el('span', { class: 'tuning__detail' });
    const body = el('div', { class: 'tuning__entry-body' });
    const node = el('details', { class: 'tuning__entry' }, [el('summary', {}, [el('span', { class: 'tuning__name', text: group.title }), detail]), body]);
    const entry = { group, refresh: () => {
      const text = (field) => tuningText(field, this.valueOf(field));
      const [list, ...rest] = group.fields;
      const unlocks = this.unlocksOf(group);
      detail.textContent = group.tab === 'recipes'
        ? `${text(list)} → ${tuningText(list, group.outputs)}（${rest.map((field) => `${field.label} ${text(field)}`).join('・')}）`
        : `${text(list)} → ${unlocks.length ? unlocks.map((field) => field.label).join('、') : '解放なし'}`;
      node.classList.toggle('is-changed', [...group.fields, ...unlocks].some((field) => field.path in this.values));
    }, fill: () => {
      const unlocks = this.unlocksOf(group);
      body.replaceChildren(...(group.tab === 'recipes' ? group.fields : [group.fields[0], ...unlocks]).map((field) => (field.type === 'list' ? this.listRow(field) : field.type === 'step' ? this.stepRow(field) : this.row(field))));
    } };
    node.addEventListener('toggle', () => { if (node.open && !body.childElementCount) entry.fill(); });
    node.entry = entry;
    entry.refresh();
    return node;
  }

  valueOf(field) {
    return this.values[field.path] ?? field.standard;
  }

  /** その課題で、今の値のとき解放される設備 */
  unlocksOf(group) {
    if (group.tab !== 'phases') return [];
    return [...this.fields.values()].filter((field) => field.type === 'step' && this.valueOf(field) === group.id);
  }

  /** 開いているタブの要約を直す。設備を移したときは、触っている課題（movedFrom）のほかの中身も作り直す */
  refreshEntries(movedFrom = null) {
    for (const node of this.body.querySelectorAll('.tuning__entry')) {
      node.entry.refresh();
      const body = node.querySelector('.tuning__entry-body');
      if (movedFrom && body.childElementCount && node !== movedFrom) node.entry.fill();
    }
    this.refreshStuck();
  }

  refreshStuck() {
    if (!this.stuck) return;
    const stuck = stuckSteps(this.source, this.values);
    this.stuck.hidden = !stuck.length;
    this.stuck.textContent = stuck.length ? `今の値では先へ進めなくなります。${stuck.map(({ step, items }) => `課題 ${step.stage} の${items.join('・')}`).join('、')}を、その時までに作れません。` : '';
  }

  /** 枠の見出しと「標準に戻す」。control は下に置く */
  block(field, control, onReset) {
    const error = el('p', { class: 'tuning__error', role: 'alert', hidden: true });
    const standard = tuningText(field, field.standard);
    const plain = el('span', { text: `標準 ${standard}` });
    const reset = el('button', { class: 'tuning__reset', type: 'button', 'aria-label': `${field.label}を標準に戻す`, onclick: () => { this.onClick(); onReset(); } }, [icon('rotate-ccw', { size: 12 }), el('span', { text: `標準 ${standard} に戻す` })]);
    const row = el('div', { class: 'tuning__block', role: 'group', 'aria-label': `${field.group} ${field.label}` }, [
      el('span', { class: 'tuning__name', text: field.label }), el('span', { class: 'tuning__detail' }, [plain, reset]), control, error,
    ]);
    const refresh = (problem = '') => {
      const changed = field.path in this.values;
      row.classList.toggle('is-changed', changed);
      reset.hidden = !changed && !problem;
      plain.hidden = !reset.hidden;
      error.hidden = !problem;
      error.textContent = problem ? `${problem}（保存していません）` : '';
    };
    refresh();
    return { row, refresh };
  }

  /** 品物と数の一覧（レシピの材料・課題の納品物） */
  listRow(field) {
    const box = el('div', { class: 'tuning__items' });
    let draft;
    let lines;
    const save = () => ui.refresh(this.store(field, draft.map(({ item, amount }) => ({ item, amount }))));
    const line = (entry) => {
      const choices = this.categories.map(({ id, name }) => [name, [...field.items.values()].filter((item) => item.category === id && (!item.legacy || item.id === entry.item) && (item.category === 'fluid' ? field.maxFluid : field.maxSolid))]).filter(([, items]) => items.length);
      const pick = el('select', { class: 'select tuning__select', 'aria-label': `${field.label}の品物`, onchange: () => { entry.item = pick.value; save(); } }, [
        entry.item ? null : el('option', { value: '', text: '品物を選ぶ' }),
        ...choices.map(([name, items]) => el('optgroup', { label: name }, items.map((item) => el('option', { value: item.id, text: item.name, selected: item.id === entry.item })))),
      ]);
      const input = el('input', {
        class: 'tuning__input', type: 'number', inputmode: 'numeric', step: 'any', min: 1, value: entry.amount, 'aria-label': `${field.label}の数`,
        onchange: () => { entry.amount = input.value.trim() === '' ? NaN : Number(input.value); save(); },
        onkeydown: (event) => { if (event.key === 'Enter') input.blur(); },
      });
      const nudge = (by) => {
        entry.amount = Math.max(1, Math.round(entry.amount || 0) + by);
        input.value = String(entry.amount);
        save();
      };
      return el('div', { class: 'tuning__item' }, [
        pick,
        el('div', { class: 'tuning__control' }, [
          el('button', { class: 'btn tuning__nudge', type: 'button', 'aria-label': `${field.label}の数を減らす`, onclick: () => nudge(-1) }, [icon('minus', { size: 16 })]),
          input,
          el('button', { class: 'btn tuning__nudge', type: 'button', 'aria-label': `${field.label}の数を増やす`, onclick: () => nudge(1) }, [icon('plus', { size: 16 })]),
          el('button', { class: 'btn', type: 'button', disabled: draft.length === 1, onclick: () => { this.onClick(); draft.splice(draft.indexOf(entry), 1); fill(); save(); } }, ['外す']),
        ]),
      ]);
    };
    const fill = () => {
      lines = draft.map(line);
      const most = Math.min(4, field.maxSolid + field.maxFluid);
      box.replaceChildren(...lines, ...(draft.length < most ? [el('button', { class: 'btn', type: 'button', onclick: () => {
        this.onClick();
        draft.push({ item: '', amount: 1 });
        fill();
        ui.refresh('品物を選んでください');
        lines[lines.length - 1].querySelector('select').focus();
      } }, [icon('plus', { size: 16 }), `${field.label}を足す`])] : []));
    };
    const start = (list) => { draft = list.map((entry) => ({ ...entry })); fill(); };
    const ui = this.block(field, box, () => { start(field.standard); save(); });
    start(this.valueOf(field));
    return ui.row;
  }

  /** 設備を解放する課題。別の課題を選ぶと、そこへ移る */
  stepRow(field) {
    const pick = el('select', { class: 'select tuning__select', 'aria-label': `${field.label}を解放する課題`, onchange: () => change(pick.value) },
      [...new Map(this.groups.filter((group) => group.tab === 'phases').map((group) => [group.section.id, group.section.name]))].map(([id, name]) => el('optgroup', { label: name },
        this.groups.filter((group) => group.tab === 'phases' && group.section.id === id).map((group) => el('option', { value: group.id, text: group.title, selected: group.id === this.valueOf(field) })))));
    const change = (value) => {
      pick.value = value;
      ui.refresh(this.store(field, value));
      this.refreshEntries(ui.row.closest('.tuning__entry'));
    };
    const ui = this.block(field, pick, () => change(field.standard));
    return ui.row;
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
    this.refreshRow(field, this.store(field, value));
  }

  /** @returns {string} 保存できない理由。保存したら空文字 */
  store(field, value) {
    const problem = tuningProblem(this.fields, this.values, field.path, value);
    if (problem) return problem;
    const next = { ...this.values, [field.path]: value };
    if (same(value, field.standard)) delete next[field.path];
    if (!this.save(next)) return 'この端末に保存できませんでした';
    this.refreshEntries();
    return '';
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
    // 一覧は、品物の id も付ける（同じ名前の品物と取り違えないように）
    const place = ({ path, type }) => (type === 'list' ? `${path}=${this.values[path].map(({ item, amount }) => `${item}:${amount}`).join(',')}` : type === 'step' ? `${path}=${this.values[path]}` : path);
    const lines = [...this.fields.values()].filter(({ path }) => path in this.values)
      .map((field) => `${field.group}・${field.label}: ${field.type ? tuningText(field, field.standard) : field.standard} → ${tuningText(field, this.values[field.path])} [${place(field)}]`);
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
