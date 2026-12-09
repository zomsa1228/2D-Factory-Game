/**
 * recordsView.js
 * 1.0.0 段階7b（仕様13.1）: 「記録」画面。拾い集めたロアの断片を章ごとに並べる（進み具合 3/5 など）。
 * まだ見つけていない記録は「？？？」と、どのあたりにあるかの手がかりだけ出す。
 * 「通信ログ」タブで Logi の通信を読み返せる。J キー／記録ボタンで開く。
 */
import { el } from './dom.js';

export class RecordsView {
  constructor(game) {
    this.game = game;
    this.tab = null; // 章の id か 'log'
  }

  hintOf(record) {
    const source = record.source ?? {};
    const data = this.game.data;
    if (source.type === 'task') {
      const task = this.game.hub.taskById?.(source.id);
      return `課題「${task?.title ?? source.id}」を納品すると届く`;
    }
    if (source.anchor === 'resource') return `${data.itemName(source.resource)}を探しに行った先のどこか`;
    if (source.anchor === 'start') return 'Hubからそう遠くない所';
    const [min, max] = source.band ?? [0, 0];
    const far = (min + max) / 2;
    return far >= 1000 ? `Hubから遠く離れた所（約${(far / 1000).toFixed(1)}km）` : `Hubから離れた所（約${Math.round(far / 100) * 100}m）`;
  }

  render() {
    const story = this.game.story;
    const chapters = story.chapters();
    const total = story.lore.records?.length ?? 0;
    this.tab ??= chapters.find((chapter) => story.recordsOf(chapter.id).some((record) => !story.isFound(record.id)))?.id ?? chapters[0]?.id ?? 'log';
    story.unread = 0;
    this.game.hud?.refreshRecordsBadge?.();

    const header = el('header', { class: 'panel__header' }, [
      el('div', {}, [
        el('h2', { class: 'panel__title', text: '記録' }),
        el('p', { class: 'panel__subtitle', text: `この星で拾った記録 ${story.found.size} / ${total}。読まなくても工場は進められます。` }),
      ]),
    ]);
    const tabs = el('div', { class: 'tabs records__tabs', role: 'tablist' }, [
      ...chapters.map((chapter, index) => {
        const list = story.recordsOf(chapter.id);
        const count = list.filter((record) => story.isFound(record.id)).length;
        return this.tabButton(chapter.id, `${index + 1}. ${count ? chapter.title : '？？？'} ${count}/${list.length}`);
      }),
      this.tabButton('log', '通信ログ'),
    ]);
    const body = this.tab === 'log' ? this.renderLog() : this.renderChapter(chapters.find((chapter) => chapter.id === this.tab));
    return [header, tabs, body];
  }

  tabButton(id, label) {
    return el('button', {
      class: `tab${this.tab === id ? ' is-active' : ''}`,
      type: 'button',
      role: 'tab',
      'aria-selected': this.tab === id ? 'true' : 'false',
      onclick: () => {
        this.tab = id;
        this.game.panels.render();
      },
      text: label,
    });
  }

  renderChapter(chapter) {
    if (!chapter) return el('p', { class: 'panel__empty', text: '記録がありません。' });
    const story = this.game.story;
    const list = story.recordsOf(chapter.id);
    const anyFound = list.some((record) => story.isFound(record.id));
    const items = list.map((record, index) => {
      if (!story.isFound(record.id)) {
        return el('article', { class: 'record is-missing' }, [
          el('h3', { class: 'record__title', text: `${index + 1}. ？？？` }),
          el('p', { class: 'record__hint', text: `手がかり: ${this.hintOf(record)}` }),
        ]);
      }
      return el('article', { class: 'record' }, [
        el('h3', { class: 'record__title', text: `${index + 1}. ${record.title}` }),
        el('div', { class: 'record__text' }, String(record.text ?? '').split('\n').map((line) => el('p', { text: line }))),
        record.logi ? el('p', { class: 'record__logi' }, [el('span', { class: 'record__who', text: 'Logi' }), el('span', { text: record.logi })]) : null,
      ]);
    });
    return el('section', { class: 'records' }, [
      el('p', { class: 'records__chapter', text: anyFound ? `${chapter.title} ― ${chapter.subtitle ?? ''}` : 'まだこの章の記録を見つけていません' }),
      ...items,
    ]);
  }

  renderLog() {
    const story = this.game.story;
    if (!story.log.length) return el('p', { class: 'panel__empty', text: 'まだ通信はありません。' });
    const rows = [...story.log].reverse().map((line) => {
      const speaker = story.speakerOf(line.speaker);
      const row = el('p', { class: `records-log__row${line.speaker === 'player' ? ' is-player' : ''}` }, [
        el('span', { class: 'records-log__who', text: speaker.name }),
        el('span', { class: 'records-log__text', text: line.text }),
      ]);
      row.style.setProperty('--who', speaker.color ?? '#5fe0c8');
      return row;
    });
    return el('section', { class: 'records-log' }, [el('p', { class: 'records__chapter', text: '新しい順' }), ...rows]);
  }
}
