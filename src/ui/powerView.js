/**
 * powerView.js
 * 電力の画面（#722、2026-12-23）: 電力網ごとの一覧と、選んだ電力網の電力グラフ。
 * 落ちた電力網の再開（#672）もここで選ぶ。止まった事実は出すが、原因は書かない（#434・#723）。
 * 数字と履歴は power.js が持ち、ここは読むだけ。
 */
import { el, formatNumber } from './dom.js';
import { icon } from './icons.js';
import { HISTORY_SAMPLES, HISTORY_STEP_SECONDS } from '../systems/power.js';

const SVG = 'http://www.w3.org/2000/svg';
const MW = (value) => `${formatNumber(value, 1)} MW`;

/** グラフの縦の目盛りの上限（1・2・5 のきりのよい数） */
export function niceMax(value) {
  if (!(value > 0)) return 1;
  const unit = 10 ** Math.floor(Math.log10(value));
  return [1, 2, 5, 10].map((n) => n * unit).find((n) => n >= value * 0.999);
}

/** 何秒前かの言い方 */
function agoText(seconds) {
  if (seconds < 1) return '今';
  const minutes = Math.floor(seconds / 60);
  const rest = Math.round(seconds % 60);
  return `${minutes ? `${minutes}分` : ''}${rest || !minutes ? `${rest}秒` : ''}前`;
}

function svg(tag, attrs) {
  const node = document.createElementNS(SVG, tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  return node;
}

export class PowerView {
  constructor(game) {
    this.game = game;
    this.selected = null; // 選んでいる電力網の番号（つなぎ替えても変わらない）
    this.hover = null; // グラフで指している点（新しい方から数えた番号）
  }

  /** 止まっている電力網を先に、あとは番号の順 */
  networks() {
    return this.game.factory.power.list().sort((a, b) => Number(a.stats.powered) - Number(b.stats.powered) || a.number - b.number);
  }

  /** いちばん近い設備と、つながっている設備の数 */
  placeText(network) {
    const { factory, player, data } = this.game;
    const me = player.position;
    let near = null;
    let meters = Infinity;
    for (const building of network.buildings) {
      const distance = Math.hypot(building.x - me.x, building.z - me.z);
      if (distance < meters && factory.buildings.has(building.id)) [near, meters] = [building, distance];
    }
    if (!near) return '';
    const count = network.buildings.length;
    return `${data.buildings.get(near.typeId).name}${count > 1 ? `など${count}台` : ''}（${Math.round(meters)}m 先）`;
  }

  stateText(stats) {
    return stats.powered ? '正常' : '停止中';
  }

  /** 画面の中身。context = 最初に選ぶ設備・電柱・電線のID */
  render(panels, context) {
    const list = this.networks();
    if (context && context !== this.openedFor) {
      const building = this.game.factory.buildings.get(context);
      const network = building && this.game.factory.power.networkAt(building);
      if (network) this.selected = network.number;
    }
    this.openedFor = context;
    if (!list.some((network) => network.number === this.selected)) this.selected = list[0]?.number ?? null;
    this.signature = this.signatureOf(list);
    this.rows = new Map();
    const header = panels.header('電力', list.length ? `電力網 ${list.length}か所。選ぶとグラフが変わります。` : null);
    if (!list.length) return [header, el('p', { class: 'panel__subtitle', text: '電力網はまだありません。発電機と設備を電柱と電線でつなぐと、ここに出ます。' })];
    const rows = list.map((network) => {
      const numbers = el('span', { class: 'power-row__numbers num' });
      const selected = network.number === this.selected;
      const row = el('button', { class: `power-row${selected ? ' is-selected' : ''}`, type: 'button', 'aria-pressed': String(selected), onclick: () => {
        this.selected = network.number;
        this.hover = null;
        this.game.audio?.play('click');
        panels.render();
      } }, [
        el('span', { class: 'power-row__name', text: `電力網${network.number}` }),
        el('span', { class: `power-row__state${network.stats.powered ? '' : ' is-off'}` }, [icon(network.stats.powered ? 'zap' : 'triangle-alert', { size: 14 }), this.stateText(network.stats)]),
        el('span', { class: 'power-row__place', text: this.placeText(network) }),
        numbers,
      ]);
      this.rows.set(network.number, numbers);
      return el('li', {}, [row, network.stats.tripped ? panels.restartPowerButton(network) : null]);
    });
    const content = [header, this.renderChart(), el('ul', { class: 'power-restart power-list' }, rows)];
    this.update(panels);
    return content;
  }

  signatureOf(list) {
    return list.map((network) => `${network.number}:${network.stats.powered ? 1 : 0}${network.stats.tripped ? 1 : 0}`).join('|');
  }

  /* ---------------- グラフ ---------------- */
  renderChart() {
    this.areas = {
      stopped: svg('path', { class: 'power-chart__stopped' }),
      capacity: svg('path', { class: 'power-chart__capacity' }),
      production: svg('path', { class: 'power-chart__production' }),
      demand: svg('path', { class: 'power-chart__demand' }),
    };
    const plot = svg('svg', { class: 'power-chart__svg', viewBox: `0 0 ${HISTORY_SAMPLES - 1} 100`, preserveAspectRatio: 'none', 'aria-hidden': 'true' });
    for (const y of [0, 50, 100]) plot.append(svg('line', { class: 'power-chart__grid', x1: 0, x2: HISTORY_SAMPLES - 1, y1: y, y2: y }));
    plot.append(...Object.values(this.areas));
    this.cross = el('span', { class: 'power-chart__cross', hidden: true });
    this.axis = [1, 0.5, 0].map((ratio) => el('span', { class: 'num', style: `top:${(1 - ratio) * 100}%` }));
    const frame = el('div', { class: 'power-chart__plot', tabindex: '0', role: 'img', onpointermove: (event) => this.point(event), onpointerdown: (event) => this.point(event), onpointerleave: () => this.clearHover(), onblur: () => this.clearHover(), onkeydown: (event) => this.key(event) }, [plot, this.cross]);
    this.frame = frame;
    this.readTime = el('span', { class: 'power-chart__time' });
    this.values = {};
    const legend = (id, label) => {
      this.values[id] = el('span', { class: 'num' });
      return el('span', { class: 'power-chart__item' }, [el('i', { class: `power-chart__key is-${id}`, 'aria-hidden': 'true' }), label, this.values[id]]);
    };
    const minutes = (HISTORY_SAMPLES * HISTORY_STEP_SECONDS) / 60;
    this.stored = el('p', { class: 'panel__subtitle power-chart__stored' });
    return el('section', { class: 'power-chart', 'aria-label': `電力網${this.selected}の電力グラフ` }, [
      el('div', { class: 'power-chart__head' }, [el('h3', { class: 'save-section__title', text: `電力網${this.selected}` }), this.readTime]),
      el('div', { class: 'power-chart__legend' }, [
        legend('production', '発電'), legend('demand', '消費'), legend('capacity', '最大発電'),
        el('span', { class: 'power-chart__item' }, [el('i', { class: 'power-chart__key is-stopped', 'aria-hidden': 'true' }), '停止中']),
      ]),
      el('div', { class: 'power-chart__body' }, [el('div', { class: 'power-chart__axis', 'aria-hidden': 'true' }, this.axis), frame]),
      el('div', { class: 'power-chart__times', 'aria-hidden': 'true' }, [`${minutes}分前`, `${minutes / 2}分前`, '今'].map((text) => el('span', { text }))),
      this.stored,
    ]);
  }

  current() {
    return this.game.factory.power.list().find((network) => network.number === this.selected) ?? null;
  }

  point(event) {
    const rect = this.frame.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
    this.setHover(Math.round((1 - ratio) * (HISTORY_SAMPLES - 1)));
  }

  key(event) {
    const step = { ArrowLeft: 1, ArrowRight: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    event.stopPropagation();
    this.setHover((this.hover ?? 0) + step);
  }

  setHover(index) {
    const length = this.current()?.history.length ?? 0;
    this.hover = length ? Math.max(0, Math.min(length - 1, index)) : null;
    this.drawReadout();
  }

  clearHover() {
    this.hover = null;
    this.drawReadout();
  }

  /** 指している時刻（指していなければ今）の値 */
  drawReadout() {
    const network = this.current();
    if (!network) return;
    const { history, stats } = network;
    const sample = this.hover === null ? null : history[history.length - 1 - this.hover];
    const shown = sample ?? stats;
    this.readTime.textContent = `${sample ? agoText(this.hover * HISTORY_STEP_SECONDS) : '今'}${shown.powered ? '' : '・停止中'}`;
    for (const id of ['production', 'demand', 'capacity']) this.values[id].textContent = MW(shown[id]);
    this.cross.hidden = !sample;
    if (sample) this.cross.style.left = `${(1 - this.hover / (HISTORY_SAMPLES - 1)) * 100}%`;
  }

  drawChart() {
    const network = this.current();
    if (!network) return;
    const { history, stats } = network;
    const max = niceMax(history.reduce((top, s) => Math.max(top, s.production, s.demand, s.capacity), Math.max(stats.demand, stats.capacity)));
    this.axis.forEach((node, index) => { node.textContent = formatNumber(max * [1, 0.5, 0][index], max < 5 ? 1 : 0); });
    const x = (index) => HISTORY_SAMPLES - history.length + index;
    const line = (id) => history.map((s, i) => `${i ? 'L' : 'M'}${x(i)} ${(100 - (s[id] / max) * 100).toFixed(2)}`).join('');
    const production = line('production');
    this.areas.production.setAttribute('d', history.length ? `${production}L${x(history.length - 1)} 100L${x(0)} 100Z` : '');
    this.areas.demand.setAttribute('d', line('demand'));
    this.areas.capacity.setAttribute('d', line('capacity'));
    // 止まっていた時間の帯
    this.areas.stopped.setAttribute('d', history.map((s, i) => (s.powered ? '' : `M${x(i) - 0.5} 0h1v100h-1Z`)).join(''));
    this.frame.setAttribute('aria-label', `今の発電 ${MW(stats.production)}、消費 ${MW(stats.demand)}、最大発電 ${MW(stats.capacity)}。左右の矢印キーで前の時刻の値を読めます`);
  }

  /** 毎フレーム: 数字とグラフだけを新しくする。電力網の数・状態が変わったら画面を作り直す */
  update(panels) {
    const { power } = this.game.factory;
    const list = this.networks();
    if (this.signature !== this.signatureOf(list)) {
      panels.render();
      return;
    }
    if (!list.length || this.drawnSample === power.sampleCount && this.drawnFrame === this.frame) return;
    this.drawnSample = power.sampleCount;
    this.drawnFrame = this.frame;
    for (const network of list) {
      const { stats } = network;
      this.rows.get(network.number).textContent = `発電 ${formatNumber(stats.production, 1)} / 最大 ${formatNumber(stats.capacity, 1)} MW　消費 ${formatNumber(stats.demand, 1)} MW`;
    }
    const { stats } = this.current();
    this.stored.hidden = !stats.batteries;
    this.stored.textContent = `蓄電 ${formatNumber(stats.stored / 3600, 1)} / ${formatNumber(stats.storeCapacity / 3600, 0)} MWh${stats.batteryFlow > 0 ? `（充電 ${MW(stats.batteryFlow)}）` : stats.batteryFlow < 0 ? `（放電 ${MW(-stats.batteryFlow)}）` : ''}`;
    this.drawChart();
    this.drawReadout();
  }
}
