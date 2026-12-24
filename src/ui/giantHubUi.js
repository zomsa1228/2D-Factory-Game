/**
 * giantHubUi.js
 * 巨大Hub（仕様 #760）の画面。
 * - 拠点端末: 課題と解放の進み具合・町の一覧・電力網をまとめて見る
 * - 前の Hub に置いていた設備の記録から、元の場所に建て直す
 * - 小さい Hub から巨大Hub への建て替え（範囲を見せて、重なる設備を赤く示す）
 */
import { GIANT_HUB_ID, GIANT_HUB_SIZE } from '../systems/giantHub.js';
import { complexPieces } from '../systems/hub.js';
import { progressBand } from './codex.js';
import { el, formatNumber, itemIcon } from './dom.js';
import { icon } from './icons.js';

const DIRECTIONS = ['北', '北東', '東', '南東', '南', '南西', '西', '北西'];
const MW = (value) => `${formatNumber(value, 1)} MW`;

/** Hub から見た方角と距離 */
function whereText(game, x, z) {
  const from = game.hubCenter ?? game.player.position;
  const dx = x - from.x;
  const dz = z - from.z;
  const distance = Math.hypot(dx, dz);
  if (distance < 1) return 'ここ';
  const turn = Math.round(Math.atan2(dx, dz) / (Math.PI / 4));
  return `${DIRECTIONS[(turn + 8) % 8]}へ ${Math.round(distance)}m`;
}

/** 拠点端末の中身が変わったかを見る文字列 */
export function overviewSignature(game) {
  const { hub, factory, areas } = game;
  const networks = factory.power.list().map(({ number, stats }) => `${number}:${stats.powered}:${stats.production.toFixed(1)}:${stats.demand.toFixed(1)}`);
  const towns = (areas?.towns ?? []).map((town) => `${town.id}:${town.houses}:${town.hasStation}:${town.personality?.id}`);
  return [hub.progressSummary().done, hub.unlockProgress().done, ...towns, ...networks].join('|');
}

/** 拠点端末: 課題・解放の進み具合、町の一覧、電力網 */
export function renderOverview(panels) {
  const { game } = panels;
  const { hub, factory, areas } = game;
  const summary = hub.progressSummary();
  const towns = areas?.towns ?? [];
  const networks = factory.power.list().sort((a, b) => Number(a.stats.powered) - Number(b.stats.powered) || a.number - b.number);
  return [
    progressBand('課題', summary),
    el('p', { class: 'panel__subtitle', text: summary.text }),
    progressBand('解放', hub.unlockProgress()),
    el('h3', { class: 'panel__section', text: `町 ${towns.length}` }),
    towns.length
      ? el('ul', { class: 'overview-list' }, towns.map((town, index) => el('li', {}, [
        el('strong', { text: `町${index + 1}` }),
        el('span', { text: `${town.hasStation ? '駅あり・' : ''}家 ${town.houses}軒・性格 ${town.personality?.name ?? '計算中'}` }),
        el('span', { class: 'overview-list__where num', text: whereText(game, town.cx, town.cz) }),
      ])))
      : el('p', { class: 'panel__empty', text: '町はまだありません。建築メニューの「拠点端末」を建てると、その周りが町になります。' }),
    el('h3', { class: 'panel__section', text: `電力網 ${networks.length}` }),
    networks.length
      ? el('ul', { class: 'overview-list' }, networks.map(({ number, stats }) => el('li', { class: stats.powered ? '' : 'is-off' }, [
        el('strong', { text: `電力網${number}` }),
        el('span', {}, [icon(stats.powered ? 'zap' : 'triangle-alert', { size: 14 }), stats.powered ? '正常' : '停止中']),
        el('span', { class: 'overview-list__where num', text: `発電 ${MW(stats.production)}・使用 ${MW(stats.demand)}` }),
      ])))
      : el('p', { class: 'panel__empty', text: '電力網はまだありません。' }),
    networks.length ? el('button', { class: 'btn', type: 'button', onclick: () => panels.open('power') }, [icon('zap', { size: 16 }), '電力のグラフを見る']) : null,
  ].filter(Boolean);
}

/** 納品の画面の下: 前の Hub に置いていて、まだ戻していない設備 */
export function renderHubRecord(panels) {
  const { game } = panels;
  const { giantHub, materials } = game.factory;
  if (!giantHub.core || !giantHub.record.length) return null;
  const restore = () => {
    const { placed, left, short } = giantHub.restoreRecord();
    if (placed) game.audio?.play('placeHeavy');
    const rest = left ? `あと${left}台${short ? '（素材が足りない物があります）' : '（場所がふさがっています）'}` : '全部戻りました';
    game.hud.toast(placed ? `${placed}台を元の場所に建てました。${rest}` : `建てられませんでした。${rest}`, placed ? 'good' : 'warn');
    panels.render();
  };
  const forget = () => panels.confirm({
    title: '記録を消しますか？',
    text: `前のHubに置いていた設備${giantHub.record.length}台の位置と向きの記録が消えます。素材は減りません。`,
    confirm: '消す',
    onConfirm: () => {
      giantHub.record = [];
      panels.render();
    },
  });
  return el('section', { class: 'hub-record' }, [
    el('h3', { class: 'panel__section', text: `前のHubに置いていた設備（あと${giantHub.record.length}台）` }),
    el('ul', { class: 'item-summary' }, giantHub.recordSummary().map(({ name, count }) => el('li', {}, [el('span', { text: name }), el('span', { class: 'num', text: count })]))),
    el('p', { class: 'panel__subtitle', text: '全部戻すのに要る素材（持ち物とクラウド倉庫から使います）' }),
    el('ul', { class: 'item-summary' }, giantHub.recordCost().map(({ item, amount }) => el('li', { class: materials.count(item) < amount ? 'is-short' : '' }, [
      itemIcon(game.data, item, 'sm'), el('span', { text: game.data.itemName(item) }), el('span', { class: 'num', text: `${materials.count(item)} / ${amount}` }),
    ]))),
    el('div', { class: 'button-row' }, [
      el('button', { class: 'btn btn--primary', type: 'button', onclick: restore, text: '元の場所に建てる' }),
      el('button', { class: 'btn', type: 'button', onclick: forget, text: '記録を消す' }),
    ]),
  ]);
}

/** 小さい Hub の納品の画面: 巨大Hub への建て替えの入口 */
export function renderHubUpgrade(panels) {
  const { game } = panels;
  if (game.hubBuilding?.typeId !== 'hub' || game.benchmarkMode) return null;
  return el('section', { class: 'hub-record' }, [
    el('h3', { class: 'panel__section', text: '巨大Hub' }),
    el('p', { class: 'panel__subtitle', text: `Hub を、施設が中に並ぶ${GIANT_HUB_SIZE.width}×${GIANT_HUB_SIZE.depth}マスの巨大Hubに建て替えられます。素材は要りません。建てる範囲に重なる設備は赤く出るので、先にどかしてください。どかし終わるまで、今のHubはそのまま使えます。` }),
    el('button', { class: 'btn btn--primary', type: 'button', onclick: () => {
      panels.close();
      game.hubUpgrade.start();
    }, text: '巨大Hubにする' }),
  ]);
}

/** 建て替えの範囲を見せている間の帯と、範囲の印 */
export class HubUpgrade {
  constructor(game) {
    this.game = game;
    this.active = false;
    this.timer = 0;
    this.text = el('span', { class: 'hub-upgrade__text', role: 'status' });
    this.buildButton = el('button', { class: 'btn btn--primary', type: 'button', onclick: () => this.build(), text: '建てる' });
    this.bar = el('div', { class: 'hub-upgrade', hidden: true }, [
      this.text,
      el('div', { class: 'button-row' }, [this.buildButton, el('button', { class: 'btn', type: 'button', onclick: () => this.stop(), text: 'やめる' })]),
    ]);
    game.hud.toastArea.prepend(this.bar); // 通知はこの帯の下に並ぶ
  }

  /** 建てる範囲の南西の角（今の Hub が真ん中に来る所） */
  get origin() {
    const hub = this.game.hubBuilding;
    return { x: hub.x - 12, z: hub.z - 8 };
  }

  start() {
    this.active = true;
    this.bar.hidden = false;
    this.refresh();
  }

  stop() {
    this.active = false;
    this.bar.hidden = true;
    this.game.renderer.showHubPlan(null);
  }

  /** 一緒に片付く物: 今の Hub と、チュートリアルの後に自動で建った壁や施設 */
  replaced() {
    const { game } = this;
    return [...complexPieces(game), game.hubBuilding];
  }

  update(deltaSeconds) {
    if (!this.active) return;
    this.timer -= deltaSeconds;
    if (this.timer <= 0) this.refresh();
  }

  refresh() {
    this.timer = 0.5;
    const { game } = this;
    if (game.hubBuilding?.typeId !== 'hub') {
      this.stop();
      return;
    }
    const { x, z } = this.origin;
    const site = game.factory.giantHub.checkSite(x, z, { ignore: new Set(this.replaced().map((building) => building.id)) });
    this.site = site;
    game.renderer.showHubPlan({ x, z, y: site.y, bad: site.bad });
    const machines = site.blockers.length;
    const text = site.ok
      ? 'どかし終わりました。今のHubと、まわりの壁や施設は、建てると片付きます。'
      : site.reasons.includes('node')
        ? '範囲に鉱床があります。今のHubを、鉱床のない広い所へ置き直してください。'
        : machines ? `赤い所の設備をどかしてください（あと${machines}台）` : `${site.reason}。今のHubを、平らで広い所へ置き直してもかまいません。`;
    if (this.text.textContent !== text) this.text.textContent = text;
    this.buildButton.disabled = !site.ok;
  }

  build() {
    this.refresh();
    if (!this.active || !this.site.ok) return;
    const { game } = this;
    const { factory, hub } = game;
    const { x, z } = this.origin;
    const contents = {};
    this.stop();
    for (const building of this.replaced()) if (factory.buildings.has(building.id)) factory.remove(building.id, { force: true, replaced: true, into: contents });
    delete contents.hub_parts; // 今の Hub の部品は、巨大Hubになる
    if (Object.keys(contents).length) hub.giveItems(contents);
    hub.giant = true;
    const result = factory.place(GIANT_HUB_ID, x, z, 0, null, { free: true });
    if (!result.ok) {
      // 直前に調べているので起きないはずだが、Hub が無くならないように部品を渡す
      hub.giveItems({ hub_parts: 1 });
      game.hud.toast(result.reason, 'warn');
      return;
    }
    const spot = game.freeSpotNear(game.player.position);
    if (spot) Object.assign(game.player.position, spot);
    game.audio?.play('placeHeavy');
    game.hud.toast('巨大Hubになりました', 'good');
  }
}
