/**
 * codex.js
 * 図鑑の画面（仕様 #730）と、Hub の課題・解放の進み具合（仕様 #728 #658）。
 * 2026-12-23 ユーザー決定: 進み具合のパーセントは全部まぜず、課題・解放・図鑑それぞれの画面で別々に見せる。
 * 記録は systems/codex.js。まだ見つけていない物は名前を伏せる。
 */
import { CODEX_KINDS } from '../systems/codex.js';
import { BUILD_CATEGORIES, buildCategoryOf } from '../systems/buildMode.js';
import { el, itemIcon, formatNumber } from './dom.js';
import { icon } from './icons.js';
import { toUiRect, uiHeight, uiWidth } from './viewScale.js';

const BUILDING_ICONS = {
  production: 'hammer', logistics: 'arrow-left-right', power: 'zap', storage: 'warehouse', fluid: 'layers', transport: 'truck',
  structure: 'layers', decor: 'layers', farm: 'sun', circuit: 'split', special: 'house',
};
const HAND_STATIONS = { workbench: '手作り（クラフトテーブル）' };

/** 進み具合の帯: 名前・数・パーセント・棒 */
export function progressBand(label, { done, total, percent }) {
  return el('div', { class: 'progress-band', role: 'progressbar', 'aria-label': `${label}の進み具合`, 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': String(percent) }, [
    el('span', { class: 'progress-band__label', text: label }),
    el('span', { class: 'progress-band__count', text: `${done} / ${total}` }),
    el('strong', { class: 'progress-band__percent', text: `${percent}%` }),
    el('span', { class: 'progress-band__bar' }, [el('span', { class: 'progress-band__fill', style: `transform: scaleX(${total ? done / total : 0})` })]),
  ]);
}

/** Hub の納品タブ: 課題（チュートリアル＋全フェーズの作業）の進み具合 */
export function taskProgress(hub) {
  return progressBand('課題', hub.progressSummary());
}

/** Hub の解放タブ。まだ選べないフェーズの中身は名前を伏せて数だけ出す */
export function renderUnlocks(game, featureNames) {
  const progress = game.hub.unlockProgress();
  return [
    progressBand('解放', progress),
    ...progress.groups.flatMap((group) => [
      el('h3', { class: 'panel__section', text: `${group.name} ${group.entries.filter((entry) => entry.done).length} / ${group.entries.length}` }),
      group.open || group.entries.some((entry) => entry.done)
        ? el('ul', { class: 'unlock-list' }, group.entries.map((entry) => {
          const visible = group.open || entry.done;
          const name = entry.feature ? featureNames[entry.id] ?? entry.id : game.data.buildings.get(entry.id).name;
          return el('li', { class: `unlock-list__item${entry.done ? ' is-done' : ''}` }, [
            icon(entry.done ? 'check' : 'lock', { size: 13, label: entry.done ? '解放済み' : '未解放' }),
            el('span', { text: visible ? name : '？？？' }),
            entry.done || !visible ? null : el('span', { class: 'unlock-list__stage', text: `${entry.stage} で解放` }),
          ]);
        }))
        : el('p', { class: 'panel__subtitle', text: '前のフェーズを終えると中身が分かります。' }),
    ]),
  ];
}

/* ---------------- 図鑑 ---------------- */
/** ページの中の見出しごとに分ける @returns {Array<{ name: string|null, entries: object[] }>} */
function groupsOf(game, kind) {
  const list = game.codex.lists[kind];
  if (kind !== 'items' && kind !== 'buildings') return [{ name: null, entries: list }];
  const categories = kind === 'items' ? game.data.itemCategories ?? [] : BUILD_CATEGORIES;
  const categoryOf = kind === 'items' ? (entry) => entry.category : buildCategoryOf;
  const known = new Set(categories.map((category) => category.id));
  return [
    ...categories.map((category) => ({ name: category.name, entries: list.filter((entry) => categoryOf(entry) === category.id) })),
    { name: 'その他', entries: list.filter((entry) => !known.has(categoryOf(entry))) }, // Mod の分類など
  ].filter((group) => group.entries.length);
}

function entryIcon(game, kind, entry) {
  if (kind === 'items' || entry.id === 'fish') return itemIcon(game.data, entry.id);
  if (kind === 'lands') return el('span', { class: 'codex-tile__land', style: `background:${entry.colors?.ground ?? '#888'}`, 'aria-hidden': 'true' });
  return el('span', { class: 'codex-tile__symbol' }, [icon(kind === 'creatures' ? 'footprints' : BUILDING_ICONS[buildCategoryOf(entry)] ?? 'package', { size: 22 })]);
}

/** 選んだ物の説明の行 */
function detailLines(game, kind, entry) {
  const { data } = game;
  const names = (list) => list.map(({ item, amount }) => `${data.itemName(item)}×${formatNumber(amount, amount % 1 ? 1 : 0)}`).join('・');
  if (kind === 'items') {
    const category = (data.itemCategories ?? []).find((item) => item.id === entry.category)?.name;
    const recipes = [...data.recipes.values()].filter((recipe) => !recipe.legacy && (recipe.outputs ?? []).some((output) => output.item === entry.id));
    return [
      category ? `種類: ${category}` : null,
      ...recipes.map((recipe) => `作り方: ${names(recipe.inputs ?? [])}（${HAND_STATIONS[recipe.building] ?? data.buildings.get(recipe.building)?.name ?? recipe.building}）`),
    ];
  }
  if (kind === 'buildings') {
    return [
      entry.description,
      `大きさ: ${entry.size.width}×${entry.size.depth}${entry.powerMW ? `・消費電力 ${entry.powerMW}MW` : ''}${entry.generatorMW ? `・発電 ${entry.generatorMW}MW` : ''}`,
      entry.cost?.length ? `素材: ${names(entry.cost)}` : null,
    ];
  }
  if (kind === 'creatures') {
    if (entry.id === 'fish') return ['海・海辺・川で、釣り竿を使って釣れます。'];
    const enemy = data.config.enemies.types[entry.id];
    if (enemy) {
      const manner = enemy.group === 'cave' ? '洞窟の奥ほど、珍しい鉱石の近くほど強くなります。丸まって転がってきます。床が橙に光った所から離れるとよけられます。' : enemy.group === 'water' ? '近づくと逃げます。攻撃すると突進で反撃してきます。' : '近づくと、丸まって転がってきます。床が橙に光った所から離れるとよけられます。';
      return [manner, `落とす物: ${(enemy.drops ?? enemy.levels[0].drops).map(({ item }) => data.itemName(item)).join('・')}`];
    }
    return [
      `食べ物: ${entry.food.map((item) => data.itemName(item)).join('・')}`,
      `落とす物: ${entry.drops.map(([item]) => data.itemName(item)).join('・')}${entry.eggs ? '（生きている間は卵を産む）' : ''}`,
    ];
  }
  const resources = Object.entries(entry.resources ?? {}).sort((a, b) => b[1] - a[1]).map(([item]) => data.itemName(item));
  return [resources.length ? `見つかる資源: ${resources.join('・')}` : '資源の鉱床はありません。'];
}

const HOW_TO_FIND = {
  items: '手に入れるか、設備で作ると載ります。',
  buildings: '置くと載ります。',
  creatures: '近くで見ると載ります。',
  lands: 'その土地に行くと載ります。',
};

/** 図鑑の画面。タブと選んでいる物は panels に覚えておく */
export function renderCodex(panels) {
  const { game } = panels;
  const { codex } = game;
  const kind = panels.codexTab ?? CODEX_KINDS[0].id;
  const detail = el('section', { class: 'codex-detail', 'aria-live': 'polite' });
  const showDetail = (entry) => {
    const found = entry && codex.has(kind, entry.id);
    detail.replaceChildren(...(found
      ? [el('h3', { class: 'codex-detail__name', text: entry.name }), ...detailLines(game, kind, entry).filter(Boolean).map((text) => el('p', { text }))]
      : [el('p', { text: entry ? `まだ見つけていません。${HOW_TO_FIND[kind]}` : `${HOW_TO_FIND[kind]}押すと説明が出ます。` })]));
  };
  showDetail(null);

  const tile = (entry) => {
    const found = codex.has(kind, entry.id);
    return el('button', {
      class: `codex-tile${found ? '' : ' is-unknown'}`,
      type: 'button',
      title: found ? entry.name : 'まだ見つけていません',
      'aria-pressed': 'false',
      onclick: (event) => {
        // 一覧は作り直さない（スクロールの位置とコントローラーの選択を保つ）
        panels.panel.querySelector('.codex-tile.is-picked')?.setAttribute('aria-pressed', 'false');
        panels.panel.querySelector('.codex-tile.is-picked')?.classList.remove('is-picked');
        event.currentTarget.classList.add('is-picked');
        event.currentTarget.setAttribute('aria-pressed', 'true');
        showDetail(entry);
      },
    }, [
      found ? entryIcon(game, kind, entry) : el('span', { class: 'codex-tile__symbol', text: '？' }),
      el('span', { class: 'codex-tile__name', text: found ? entry.name : '？？？' }),
    ]);
  };

  return [
    panels.header('図鑑', '見つけた物から埋まります。'),
    progressBand('図鑑', codex.progress()),
    el('div', { class: 'tabs codex-tabs', role: 'tablist' }, CODEX_KINDS.map(({ id, name }) => el('button', {
      class: `tab${kind === id ? ' is-active' : ''}`,
      type: 'button',
      role: 'tab',
      'aria-selected': kind === id ? 'true' : 'false',
      onclick: () => {
        panels.codexTab = id;
        panels.render();
        panels.panel.scrollTop = 0;
      },
    }, [name, el('span', { class: 'codex-tabs__percent', text: ` ${codex.progress(id).percent}%` })]))),
    ...groupsOf(game, kind).flatMap((group) => [
      group.name ? el('h3', { class: 'panel__section', text: `${group.name} ${group.entries.filter((entry) => codex.has(kind, entry.id)).length} / ${group.entries.length}` }) : null,
      el('div', { class: 'codex-grid' }, group.entries.map(tile)),
    ]),
    detail,
  ];
}

/** 武器・道具・食べ物の性能の1行（無ければ null） */
function equipStats(data, equip) {
  if (!equip) return null;
  if (equip.type === 'food') return `回復 ${equip.heal}`;
  if (equip.type === 'chainsaw') return `伐採・半径 ${equip.radius}m・燃料 ${data.itemName(equip.fuel)}`;
  if (equip.type === 'rock_bomb' || equip.type === 'detonator') return `足元に置く・爆発の半径 ${equip.radius}マス${equip.damage ? `・威力 ${equip.damage}` : ''}`;
  if (!equip.damage || !equip.range) return null;
  const type = { melee: '近接・', single: '単発・', auto: '連射・' }[equip.type] ?? '';
  return `${type}威力 ${equip.damage}・射程 ${equip.range}m${equip.type === 'auto' ? `・毎秒${Math.round(1 / equip.cooldownSeconds)}発` : ''}`;
}

/**
 * 品物のポップアップ（2.75.0）: 画面の中の品物に、品名・分類・説明の小さい札を出す。
 * マウスはカーソルを合わせたとき、コントローラーは選択を合わせたとき、タッチは押して選んだときに出す。
 */
export class ItemPopup {
  constructor(game, panel, overlay) {
    this.game = game;
    this.panel = panel;
    this.node = el('div', { class: 'item-popup', role: 'tooltip', hidden: true });
    overlay.append(this.node);
    this.anchor = null;
    let pressing = false;
    panel.addEventListener('pointerover', (event) => {
      if (event.pointerType === 'mouse' && !pressing) this.show(event.target);
    });
    panel.addEventListener('pointerleave', () => this.hide());
    // ドラッグやボタンのじゃまにならないよう、押したら消す
    panel.addEventListener('pointerdown', () => {
      pressing = true;
      this.hide();
    });
    for (const type of ['pointerup', 'pointercancel']) window.addEventListener(type, () => { pressing = false; });
    panel.addEventListener('scroll', () => this.place(), { capture: true, passive: true });
  }

  /** 要素の品物（アイコンか、アイコンの入ったボタン） */
  iconOf(target) {
    const direct = target?.closest?.('[data-item]');
    return direct ?? target?.closest?.('button, .slot')?.querySelector('[data-item]') ?? null;
  }

  show(target) {
    const icon = this.panel.contains(target) ? this.iconOf(target) : null;
    const item = icon && this.game.data.items.get(icon.dataset.item);
    if (!item) {
      this.hide();
      return;
    }
    const anchor = icon.closest('button, .slot') ?? icon;
    if (anchor === this.anchor) return;
    this.anchor = anchor;
    // 端末が出す名前だけの札と二重にしない（読み上げの名前は aria-label にある）
    anchor.removeAttribute('title');
    icon.removeAttribute('title');
    const category = (this.game.data.itemCategories ?? []).find((entry) => entry.id === item.category)?.name;
    const stats = equipStats(this.game.data, item.equip);
    this.node.replaceChildren(...[
      el('strong', { class: 'item-popup__name', text: item.name }),
      category ? el('span', { class: 'item-popup__category', text: category }) : null,
      stats ? el('p', { class: 'item-popup__note', text: stats }) : null,
      item.note ? el('p', { class: 'item-popup__note', text: item.note }) : null,
    ].filter(Boolean));
    this.node.hidden = false;
    this.place();
  }

  /** 品物の上に出す。入らなければ下に出し、画面からはみ出さないように寄せる */
  place() {
    if (!this.anchor) return;
    const box = toUiRect(this.anchor.getBoundingClientRect());
    const view = toUiRect(this.panel.getBoundingClientRect());
    if (box.bottom < view.top || box.top > view.bottom) {
      this.hide(); // スクロールで画面の外へ出た
      return;
    }
    const { width, height } = toUiRect(this.node.getBoundingClientRect());
    const left = Math.max(6, Math.min(uiWidth() - width - 6, box.left + box.width / 2 - width / 2));
    const above = box.top - height - 6;
    this.node.style.left = `${left}px`;
    this.node.style.top = `${above >= 6 ? above : Math.min(uiHeight() - height - 6, box.bottom + 6)}px`;
  }

  hide() {
    this.anchor = null;
    this.node.hidden = true;
  }

  /** 画面を描き直した後: 押して選んでいる枠があれば出し、無ければ消す */
  onRendered() {
    this.hide();
    const picked = this.panel.querySelector('.xfer-slot.is-picked');
    if (picked) this.show(picked);
  }
}
