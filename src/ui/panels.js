/**
 * panels.js
 * 画面中央に開くパネル類: 持ち物、設備、Hub納品、セーブ・ロード、オプション（設定・操作設定・操作説明・Mod）。
 * 一度に開くのは1つだけ。パネルを開いている間もゲーム内時間は進む（オフライン進行・一時停止なし）。
 */
import { wireLength } from '../systems/power.js';
import { seedFromText } from '../systems/worldSession.js';
import { renderEnding } from './ending.js';
import { el, itemIcon, formatNumber } from './dom.js';
import { MapView } from './mapView.js';
import { ATTACHMENT_SLOTS } from '../systems/gunsmith.js';
import { HubState } from '../systems/hub.js';
import { storageOf, isStorageDef, StorageBox, sortCounts } from '../systems/storage.js';
import { itemSortCompare } from '../systems/inventory.js';
import { StackTransfer, inventorySlot, boxStacks, boxSlot, bufferSlot } from './stackTransfer.js';
import { GATE_ROLES, formatTime } from '../systems/timing.js';
import { isFluidItem } from '../systems/fluids.js';
import { AUTOSAVE_CHOICES, CompatibilityError, describeCompatibility, saveHeadline, formatSaveDate } from '../systems/saveSystem.js';
import { qrTransferSection } from './qrTransfer.js';
import { saveStore } from '../core/saveStore.js';
import { showEndlessWorldDialog } from './endlessWorldDialog.js';
import { LINE_KINDS } from '../systems/lines.js';
import { insertWagon, canRunBothWays } from '../systems/rail.js';
import { AUDIO_BUSES } from '../core/audio.js';
import { BGM_CREDITS } from '../systems/bgm.js';
import { icon } from './icons.js';
import { padHint, padText, padGlyph } from './padGlyphs.js';
import { KEY_ACTIONS, PAD_ACTIONS, PAD_BINDABLE, keyLabel, isReservedKey } from '../systems/gameSettings.js';
import { SCAN_KINDS } from '../systems/equipmentTools.js';
import { GEAR_SLOTS } from '../systems/gear.js';
import { readInstalledMods, writeInstalledMods, parseModText, SAMPLE_MOD } from '../core/modLoader.js';
import { autoViewScale, confirmViewScale, textZoom, viewMetrics, viewScale } from './viewScale.js';

const PURITY_NAMES = { low: '低純度', normal: '通常純度', high: '高純度' };
const FEATURE_NAMES = { cloud_storage: 'インターネット（クラウドストレージをどこからでも利用）' };

/** 液体の量（小数）を表示用に丸める */
function roundBuffer(buffer) {
  return buffer ? { item: buffer.item, amount: Math.round(buffer.amount * 10) / 10 } : null;
}

/** コントローラーのボタン名（説明の文字用） */
const PAD_WORDS = { A: 'A', B: 'B', X: 'X', Y: 'Y', LB: 'LB', RB: 'RB', LT: 'LT', RT: 'RT', L3: '左スティック押し込み', R3: '右スティック押し込み', VIEW: 'ビュー', MENU: 'メニュー(≡)' };

/** 操作説明のコントローラー表（割り当ては src/input/gamepad.js。探索のボタンはオプションで変えた割り当てを出す） */
function padHelpRows(settings) {
  const b = (action) => (settings?.pad[action] ?? []).map((name) => PAD_WORDS[name] ?? name).join('・') || '（なし）';
  return [
    ['探索', `左スティック 移動 / 右スティック カメラ / ${b('jump')} ジャンプ / ${b('slide')} スライド / ${b('interact')} 調べる・採掘・乗る / ${b('build')} 建築`],
    ['探索', `${b('attack')} 攻撃・使う（ホットバーで選んでいる物で変わる。武器=攻撃、食べ物=食べる、種=蒔く）/ ${b('sonar')} ソナー / ${b('reload')} リロード（銃）/ ${b('dash')} ダッシュ / 銃・弓を持っている間は LT 長押しで構える（一人称・右スティックで狙う）/ ${b('hotbarPrev')}・${b('hotbarNext')} ホットバー / 十字←→ 調べる対象の左右切り替え / 十字↑↓ ズーム（一番近いときにもう一度↑で一人称視点、一人称視点の↓で三人称）/ メニュー(≡) オプション`],
    ['調べる対象', `↓ の付いた設備などを ${b('interact')} で調べる / 十字←→ 左右の隣の対象に切り替え`],
    ['メニュー', `${b('inventory')} 持ち物 / メニュー(≡) オプション（設定・操作設定・Mod。セーブ・マップ・クリエイティブもここから）`],
    ['運転', `RT アクセル / LT ブレーキ（止まると後退）/ 左スティック ハンドル / A 強ブレーキ / ${b('interact')}・B 降りる / ${b('inventory')} 積み荷（積み荷の無い乗り物は持ち物）/ 右スティック カメラ / 十字↑↓ ズーム`],
    ...PAD_HELP,
  ];
}

const PAD_HELP = [
  ['建築', '画面中央の照準に置く / A 設置（押したまま動かすとなぞって敷く）/ B 青いマスを消す・取消・終了 / X 設備を回転 / Y 撤去 / メニュー(≡) オプション'],
  ['建築', '左スティック 照準（視点）を動かす / 右スティック ←→ 視点を回す・↑↓ ズーム / 十字キー 置く場所を1マスずつ動かす（ベルトの終点では青いマスの方へ押すと伸ばす）/ LB・RB 設備（端で隣の分類へ）/ LT・RT 高さ / 左スティック押し込み 上下の方式 / 右スティック押し込み カーブ（ベルト）/ ビュー 縦スライス'],
  ['採掘', 'A・X・RT 叩く / B やめる'],
  ['画面', '十字・左スティック 選ぶ（選択式・スライダーは左右で変える）/ A 決定 / B・メニュー(≡) 閉じる / LB・RB タブ / 右スティック スクロール'],
  ['作業台', 'X・RT 長押し 押している間だけ製作（短く押すと連続製作の切り替え）'],
  ['マップ', '右スティック 動かす / LT・RT 縮尺 / X 真ん中（十字）に目印'],
  ['UI配置の調整', 'LB・RB グループ / 十字←→ 動かすUI・大きさ / 右スティック 選んでいるUIを動かす / B やめる（保存しない）'],
  ['会話・着陸', 'A・X・RT 次へ / B スキップ / メニュー(≡) オプション'],
];

export class Panels {
  constructor(game, root) {
    this.game = game;
    this.current = null; // { kind, context }
    this.overlay = el('div', { class: 'panel-overlay', hidden: true, onpointerdown: (event) => {
      if (event.target === this.overlay) this.close();
    } });
    this.panel = el('section', { class: 'panel', role: 'dialog', 'aria-modal': 'true' });
    this.overlay.append(this.panel);
    root.append(this.overlay);

    game.inventory.onChange(() => this.refresh());
    game.events.on('hub:changed', () => this.refresh());
    game.events.on('craft:changed', (detail) => {
      if (detail?.full) game.hud.toast(`${detail.full.name}: 持ち物がいっぱいのため止まりました`, 'warn');
      this.refresh();
    });
    this.hubTab = 'deliver';
    /** 製作ボタン（長押し）を表示している作業台。表示していなければ null */
    this.benchCraft = null;
    this.benchPointer = null;
    const release = (event) => {
      if (this.benchPointer === null || (event.pointerId !== undefined && event.pointerId !== this.benchPointer)) return;
      this.benchPointer = null;
      this.benchCraft?.pressEnd(event.timeStamp ?? performance.now());
    };
    window.addEventListener('pointerup', release);
    window.addEventListener('pointercancel', release);
    window.addEventListener('blur', () => release({}));
    game.events.on('craft:holding', (handcraft) => {
      if (!handcraft.holding && this.pendingRender && handcraft === this.benchCraft) this.refresh();
    });
    /** ターミナル・駅の画面のタブ（settings / lines）と、路線タブで開いている路線 */
    this.stopTab = 'settings';
    /** オプション画面のタブ（settings / controls / help / mods）と、割り当てを待っている欄 */
    this.optionsTab = 'settings';
    this.bindingCapture = null;
    this.editLine = { truck: null, train: null };
    /** スタック単位の出し入れ（ドラッグ＆ドロップ・選んで移動・分割） */
    this.transfer = new StackTransfer(this);
  }

  get isOpen() {
    return this.current !== null;
  }

  open(kind, context = null) {
    clearTimeout(this.closeTimer);
    if (kind !== 'options') this.stopBindingCapture();
    this.overlay.classList.remove('is-closing');
    if (!this.current || this.current.kind !== kind) this.game.audio?.play('open');
    this.current = { kind, context };
    if (this.transfer) this.transfer.pick = null;
    this.overlay.hidden = false;
    this.render();
  }

  toggle(kind) {
    if (this.current?.kind === kind) this.close();
    else this.open(kind);
  }

  close() {
    if (!this.current) return;
    this.stopBindingCapture();
    this.current = null;
    this.benchCraft?.setHolding(false);
    this.benchCraft = null;
    this.benchPointer = null;
    this.game.audio?.play('close');
    // 閉じる動き（0.14秒）が終わってから隠す。その間に別のパネルが開いたら取りやめる
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduced || this.overlay.hidden) {
      this.overlay.hidden = true;
      this.panel.replaceChildren();
      return;
    }
    this.overlay.classList.add('is-closing');
    clearTimeout(this.closeTimer);
    this.closeTimer = setTimeout(() => {
      this.overlay.classList.remove('is-closing');
      if (this.current) return;
      this.overlay.hidden = true;
      this.panel.replaceChildren();
    }, 140);
  }

  /** 内容が変わったときに作り直す（入力中のテキストは保持したいので save は除外） */
  refresh() {
    if (!this.current || this.current.kind === 'save' || this.current.kind === 'help' || this.current.kind === 'mods' || this.current.kind === 'options' || this.current.kind === 'ending') return;
    // アイテムをドラッグしている間は作り直さない（離したら作り直す）
    if (this.transfer?.dragging) {
      this.pendingRender = true;
      return;
    }
    // 製作ボタンを押している間は作り直さない（押している指・マウスが外れないように）。離したら作り直す
    if (this.benchCraft?.holding) {
      this.pendingRender = true;
      return;
    }
    this.pendingRender = false;
    this.render();
  }

  render() {
    const kind = this.current.kind;
    const renderers = {
      inventory: () => this.renderInventory(),
      machine: () => this.renderMachine(this.current.context),
      hub: () => this.renderHub(),
      save: () => this.renderSave(),
      options: () => this.renderOptions(),
      mods: () => this.renderMods(),
      sonar: () => this.renderSonarPicker(),
      scanner: () => this.renderScannerPicker(),
      cloud: () => [this.header('クラウドストレージ', 'インターネット解放済み。どこからでもHubの保管を出し入れできます。'), ...this.renderCloud()],
      help: () => this.renderHelp(),
      creative: () => this.renderCreative(),
      ending: () => renderEnding(this),
      vehicle: () => this.renderVehicle(this.current.context),
      train: () => this.renderTrain(this.current.context),
      power: () => this.renderPowerRestart(),
      map: () => (this.mapView ??= new MapView(this.game)).render(),
    };
    const previousBench = this.benchCraft;
    this.benchCraft = null;
    const transfer = this.transfer;
    if (transfer.dragging) transfer.endDrag();
    transfer.begin();
    const children = renderers[kind]().filter(Boolean);
    // 倉庫・設備・乗り物: 下に持ち物の枠を並べ、枠どうしでドラッグして出し入れする
    if (kind === 'train') children.push(...this.trainContainerSection(this.current.context));
    const hubStorage = (kind === 'hub' && this.hubTab === 'cloud') || kind === 'cloud';
    if ((kind === 'machine' || kind === 'vehicle' || kind === 'train' || hubStorage) && transfer.hasExternal()) children.push(...this.inventoryTransferSection());
    if (kind !== 'inventory' && kind !== 'machine' && kind !== 'vehicle' && kind !== 'train' && !hubStorage) transfer.pick = null;
    transfer.finish();
    this.panel.replaceChildren(...children);
    // どの画面にも右上に✕を置く（見出しを自前で作る画面も含めて）
    if (!this.panel.querySelector('.panel__close')) {
      const header = this.panel.querySelector(':scope > .panel__header');
      if (header) header.append(this.closeButton());
      else this.panel.prepend(this.closeButton('panel__close--float'));
    }
    // 分割の帯は持ち物の枠のすぐ下に出す（上の枠の位置が動かないように）
    const grids = this.panel.querySelectorAll('.slot-grid--inventory');
    if (grids.length) grids[grids.length - 1].after(transfer.splitBar());
    this.panel.dataset.kind = kind;
    // コントローラー操作中: タブの両端に LB / RB を出す（切り替えは gamepad.js）
    for (const tablist of this.panel.querySelectorAll('[role="tablist"]')) {
      if (tablist.querySelectorAll('[role="tab"]').length < 2) continue;
      tablist.prepend(padHint(['LB', 'RB'], null, 'tabs-pad'));
    }
    // 作業台の画面から離れたら長押しを解除
    if (previousBench && previousBench !== this.benchCraft) {
      previousBench.setHolding(false);
      this.benchPointer = null;
    }
  }

  header(title, subtitle) {
    return el('header', { class: 'panel__header' }, [
      el('div', {}, [el('h2', { class: 'panel__title', text: title }), subtitle ? el('p', { class: 'panel__subtitle', text: subtitle }) : null]),
      this.closeButton(),
    ]);
  }

  /** 右上の✕（2026-12-09 ユーザー「閉じれるUIの右上に❌を実装するのを基礎ルール」） */
  closeButton(extraClass = '') {
    return el('button', { class: `btn btn--icon panel__close ${extraClass}`.trim(), type: 'button', 'aria-label': '閉じる', title: '閉じる（Esc）', onclick: () => this.close() }, [icon('x'), padHint('B', null, 'btn__padbadge')]);
  }

  /* ---------------- 持ち物 ---------------- */
  renderInventory() {
    const { inventory, data } = this.game;
    const stacks = inventory.toStacks();
    // 持ち物: 9×3 の枠にアイコンを置く。ドラッグ、または枠を押して選び別の枠を押すと移動（同じ物は重ね、違う物は入れ替え）。
    // 選んでいる間は下の帯で数を決めて、空いた枠に置くとスタックを分けられる
    const pick = this.pickedInventoryIndex();
    const picked = pick !== null ? stacks[pick] : null;
    const pickedGear = picked ? this.game.gear.slotFor(picked.itemId) : null;
    const detail = el('p', { class: 'inventory-detail', 'aria-live': 'polite', text: picked
      ? `${data.itemName(picked.itemId)} ×${picked.amount}（全部で ${inventory.count(picked.itemId)}）。${pickedGear ? `左の「${data.itemName(picked.itemId)}」の装備枠を押すと装備します。` : ''}動かす先の枠を押してください`
      : stacks.some(Boolean) ? '枠をドラッグするか、押して選んでから別の枠を押すと移動できます。選んだら下の帯で数を決めて分けられます' : 'まだ何も持っていません。鉄鉱石の鉱床に近づいて採掘しましょう。' });
    const grid = this.inventoryGrid();
    return [
      this.header('持ち物', `${inventory.usedStacks()} / ${inventory.maxStacks} 枠を使用（1枠64個まで）`),
      el('div', { class: 'panel__actions inventory-tools' }, [this.sortButton('inventory')]),
      el('div', { class: 'inventory-layout' }, [
        this.renderGearWindow(),
        el('div', { class: 'inventory-main' }, [grid, detail]),
      ]),
      ...this.renderEquipment(),
      this.game.factory.features.has('cloud_storage')
        ? el('button', { class: 'btn', type: 'button', onclick: () => this.open('cloud'), text: 'クラウドストレージを開く' })
        : null,
    ];
  }

  /**
   * 整理ボタン（2026-12-12/12-15 ユーザー）: 同じアイテムをまとめ、並べ替えて空き枠を詰める。
   * 並べ方はオプション→設定→表示の「整理ボタンの並べ方」（種類順・名前順）。
   * @param {'inventory'|object} target 'inventory' か、種類ごとの合計で持つ箱の中身（{ item: 個数 }）
   */
  sortButton(target, label = '整理') {
    const game = this.game;
    const mode = game.settings?.get('sortMode') ?? 'kind';
    const modeName = mode === 'name' ? '名前順' : '種類順';
    return el('button', { class: 'btn btn--sm btn--labeled sort-button', type: 'button', title: `${label}: 同じアイテムをまとめて${modeName}に並べ、空き枠を詰めます（並べ方はオプション→設定で切り替え）`, onclick: () => {
      const compare = itemSortCompare(game.data, mode);
      if (target === 'inventory') game.inventory.sortBy(compare);
      else sortCounts(target, compare);
      this.transfer.pick = null;
      game.audio?.play('click');
      this.render();
    } }, [icon('arrow-down-wide-narrow', { size: 15 }), el('span', { class: 'btn__label', text: `${label}（${modeName}）` })]);
  }

  /** 持ち物で選んでいる枠の番号（選んでいなければ null） */
  pickedInventoryIndex() {
    const key = this.transfer.pick?.key;
    return key?.startsWith('inv:') ? Number(key.slice(4)) : null;
  }

  /** 持ち物の 9×3 の枠（ドラッグ・選んで移動・分割ができる） */
  inventoryGrid() {
    const { inventory } = this.game;
    const grid = el('div', { class: 'slot-grid slot-grid--inventory', role: 'grid', 'aria-label': `持ち物（${inventory.maxStacks}枠）` });
    for (let index = 0; index < inventory.maxStacks; index += 1) {
      grid.append(this.transfer.slot(`inv:${index}`, inventorySlot(this.game, index), { label: inventory.slots[index] ? undefined : `空き枠 ${index + 1}` }));
    }
    return grid;
  }

  /** 倉庫・設備・乗り物の画面の下に出す持ち物 */
  inventoryTransferSection() {
    const { inventory } = this.game;
    return [
      el('div', { class: 'xfer-inv-head' }, [
        el('h3', { class: 'panel__section xfer-inv-title', text: `持ち物（${inventory.usedStacks()} / ${inventory.maxStacks} 枠）` }),
        this.sortButton('inventory', '持ち物を整理'),
      ]),
      this.inventoryGrid(),
      el('p', { class: 'panel__subtitle xfer-help xfer-help--mouse kb-only', text: 'アイコンをドラッグして出し入れ。右クリックで半分を選ぶ、Shift＋クリックかダブルクリックで反対側へ全部送る。押して選ぶと数を決めて分けられます。' }),
      el('p', { class: 'panel__subtitle xfer-help xfer-help--touch', text: 'アイコンを長押ししてドラッグで出し入れ。押して選ぶと下の帯で数を決め、置きたい枠を押して移動・分割できます。' }),
      padText('[A]で枠を選び、移動先の枠で[A]を押すと移動。選んだら下の帯で数を決めて分けられます。', 'p', 'panel__subtitle pad-only'),
    ];
  }

  /** 列車のコンテナ車に載っているコンテナの中身（手で出し入れできる） */
  trainContainerSection(trainId) {
    const train = this.game.rail.trains.get(trainId);
    if (!train) return [];
    const stacks = this.game.data.config.storage?.containerStacks ?? 24;
    const at = (i) => (train.reversed ? train.wagons.length - 1 - i : i);
    const parts = [];
    train.wagons.forEach((_, i) => {
      const wagon = train.wagons[at(i)];
      ['cargo', 'cargo2'].forEach((field, n) => {
        const cargo = wagon[field];
        if (!cargo?.storage) return;
        const label = `${i + 2}両目のコンテナ${wagon.cargo2 !== undefined || field === 'cargo2' ? (n ? '②' : '①') : ''}`;
        parts.push(el('p', { class: 'xfer-box-title', text: label }), this.boxGrid(`wcargo-${train.id}-${at(i)}-${field}`, cargo.storage, stacks, { label, className: 'slot-grid--box-small' }));
      });
    });
    return parts.length ? [el('h3', { class: 'panel__section', text: 'コンテナの中身' }), ...parts] : [];
  }

  /** 種類ごとの合計で持つ箱（倉庫・コンテナ）の枠 */
  boxGrid(group, counts, stacks, options = {}) {
    const { data } = this.game;
    const box = new StorageBox(counts, stacks, (item) => data.stackSize(item));
    const list = boxStacks(counts, (item) => data.stackSize(item));
    const grid = el('div', { class: `slot-grid slot-grid--storage${options.className ? ` ${options.className}` : ''}`, 'aria-label': options.label ?? '中身' });
    const count = Math.max(stacks, list.length);
    for (let index = 0; index < count; index += 1) {
      grid.append(this.transfer.slot(`${group}:${index}`, boxSlot(box, group, list, index, options), { label: list[index] ? undefined : `${options.label ?? '中身'}の空き枠` }));
    }
    return grid;
  }

  /**
   * 装備ウィンドウ: キャラの全身の周りに 頭・胴・手・足 の枠（まだ入れられる物はない）と、
   * ピッケル・斧の道具枠（2026-12-03 ユーザー指示: インベントリーから装備して使う）。
   * 道具枠: 持ち物の枠でピッケル・斧を選んでから押すと装備、装備中に押すと外して持ち物へ戻す
   * （武器・チェーンソー・食事はホットバーで持つ）
   */
  renderGearWindow() {
    const slot = (part, label, iconName) => el('div', { class: `gear-slot gear-slot--${part}`, title: `${label}（まだ装備できる物はありません）` }, [
      el('span', { class: 'gear-slot__box' }, [icon(iconName, { size: 18 })]),
      el('span', { class: 'gear-slot__label', text: label }),
    ]);
    const { gear, data, inventory } = this.game;
    const toolSlot = (def) => {
      const itemId = gear.itemIn(def.id);
      const pickIndex = this.pickedInventoryIndex();
      const pickStack = pickIndex != null ? inventory.toStacks()[pickIndex] : null;
      const canDrop = pickStack && gear.fits(def.id, pickStack.itemId);
      const title = itemId
        ? `${data.itemName(itemId)}を装備中（${def.use}）。押すと外して持ち物へ戻します`
        : `${def.label}の枠（空き）。持ち物の${def.label}を選んでから押すと装備します。装備していないと${def.use}ができません`;
      return el('button', {
        class: `gear-slot gear-slot--${def.id} gear-slot--tool${itemId ? ' is-filled' : ''}${canDrop ? ' is-drop' : ''}`,
        type: 'button',
        title,
        'aria-label': title,
        onclick: () => {
          let result;
          if (canDrop) {
            result = gear.equip(pickStack.itemId);
            this.transfer.pick = null;
          } else if (itemId) result = gear.unequip(def.id);
          else {
            // 枠だけ押したら、持ち物にあればそのまま装備する
            const owned = [...inventory.counts.keys()].find((id) => inventory.count(id) > 0 && gear.fits(def.id, id));
            result = owned ? gear.equip(owned) : { ok: false, reason: `${def.label}を持っていません` };
          }
          if (result.ok) this.game.hud.toast(result.slotId ? `${data.itemName(gear.itemIn(result.slotId))}を装備しました` : `${data.itemName(result.itemId)}を外しました`);
          else this.game.hud.toast(result.reason, 'warn');
          this.render();
        },
      }, [
        el('span', { class: 'gear-slot__box' }, [itemId ? itemIcon(data, itemId) : icon(def.icon, { size: 18 })]),
        el('span', { class: 'gear-slot__label', text: def.label }),
      ]);
    };
    // 2026-12-03 ユーザー指示: 持ち物画面のキャラは3Dではなくキャラの全身画像にする（参考画像を切り抜いたもの）
    const section = el('section', { class: 'gear-window', 'aria-label': '装備' }, [
      el('img', { class: 'gear-window__figure', src: 'images/character-fullbody-v2.webp', alt: 'キャラクターの全身', draggable: 'false' }),
      slot('head', '頭', 'hard-hat'),
      slot('body', '胴', 'shirt'),
      slot('hand', '手', 'hand'),
      slot('foot', '足', 'footprints'),
      ...GEAR_SLOTS.map(toolSlot),
    ]);
    return section;
  }

  /** 持ち物画面: 装備（ホットバーへの登録・仕様8-5） */
  renderEquipment() {
    const { inventory, data, hotbar } = this.game;
    const equipItems = [...inventory.counts.entries()].filter(([itemId, amount]) => amount > 0 && hotbar.isEquipItem(itemId));
    const TYPE_NAMES = { melee: '近接', single: '単発', auto: '連射', food: '回復' };
    const rows = equipItems.map(([itemId, amount]) => {
      const equip = data.items.get(itemId).equip;
      const current = hotbar.slotOfItem(itemId);
      const select = el('select', {
        class: 'select',
        'aria-label': `${data.itemName(itemId)}のスロット`,
        onchange: (event) => {
          const value = Number(event.target.value);
          if (value < 0) hotbar.clear(current);
          else hotbar.assign(value, itemId);
          this.render();
        },
      }, [
        el('option', { value: -1, text: '登録しない', selected: current < 0 }),
        ...Array.from({ length: 9 }, (_, index) => index).filter((index) => !hotbar.isFixed(index)).map((index) => {
          const occupant = hotbar.entry(index);
          const label = occupant && occupant.item !== itemId ? `スロット${index + 1}（${hotbar.nameOf(occupant)}と入れ替え）` : `スロット${index + 1}`;
          return el('option', { value: index, text: label, selected: current === index });
        }),
      ]);
      const stats = equip.type === 'seed'
        ? '畑土台に使って蒔く'
        : equip.type === 'food'
        ? `回復 ${equip.heal}`
        : equip.type === 'chainsaw'
        ? `伐採・半径 ${equip.radius}m・燃料 ${data.itemName(equip.fuel)}`
        : `${TYPE_NAMES[equip.type]}・威力 ${equip.damage}・射程 ${equip.range}m${equip.type === 'auto' ? `・毎秒${Math.round(1 / equip.cooldownSeconds)}発` : ''}`;
      return el('li', { class: 'equip-row' }, [
        itemIcon(data, itemId),
        el('div', { class: 'equip-row__name' }, [el('div', { text: `${data.itemName(itemId)}${amount > 1 ? ` ×${amount}` : ''}` }), el('div', { class: 'equip-row__meta', text: stats })]),
        select,
      ]);
    });
    return [
      el('h3', { class: 'save-section__title', text: '武器・道具（ホットバーに登録）' }),
      rows.length
        ? el('ul', { class: 'craft-list' }, rows)
        : el('p', { class: 'panel__empty', text: '武器と道具は装備製作台、銃のアタッチメントはガンスミス台で作れます。食べ物（目玉焼き・焼き魚など）は調理機で作れます（手に入れると空きスロットへ自動で入ります）。ピッケルと斧はホットバーではなく、上の装備枠に入れておくと、何を持っていても鉱石・木の近くで採取できます。ソナーは V キー（スマホはソナーボタン）でいつでも使えます。' }),
    ];
  }

  /* ---------------- 設備 ---------------- */
  renderMachine(buildingId) {
    const { factory, data } = this.game;
    const building = factory.buildings.get(buildingId);
    if (!building) {
      this.close();
      return [];
    }
    const def = data.buildings.get(building.typeId);
    const content = [];

    if (def.kind === 'belt') return this.renderBelt(building, def);
    if (def.kind === 'generator') return [this.header(def.name, def.description), ...this.renderGenerator(building)];
    if (def.kind === 'battery') return this.renderBattery(building, def);
    if (def.kind === 'pole' || def.kind === 'wire') return this.renderPoleOrWire(building, def);
    if (def.kind === 'splitter' || def.kind === 'merger') return this.renderSplitter(building, def);
    if (isStorageDef(def)) return this.renderStorage(building, def);
    if (def.kind === 'gate') return this.renderGate(building, def);
    if (def.kind === 'pipe') return this.renderPipe(building, def);
    if (def.kind === 'pump') return this.renderPump(building, def);
    if (def.kind === 'fluid_tank') return this.renderTank(building, def);
    if (def.kind === 'fluid_extractor') return this.renderFluidExtractor(building, def);
    if (def.kind === 'station') return this.renderStopPanel(building, def, 'train');
    if (def.kind === 'truck_terminal') return this.renderStopPanel(building, def, 'truck');
    if (def.kind === 'cargo_platform') return this.renderPlatform(building, def);
    if (def.kind === 'rail') return [this.header(def.name, def.description), el('p', { class: 'panel__subtitle', text: `つながっている線路: ${(def.gauge === 2 ? (() => { const r = this.game.rail; r.s = 2; const n = r.railNeighbors(Math.floor(building.x / 2), Math.floor(building.z / 2)).length; r.s = 1; return n; })() : this.game.rail.railNeighbors(building.x, building.z).length)} 方向` })];
    if (def.kind === 'cloud_io') return this.renderCloudIo(building, def);
    if (def.kind === 'cloud_terminal') return this.renderCloudTerminal(def);
    if (def.kind === 'base_terminal') return this.renderBaseTerminal(building, def);
    if (def.kind === 'rail_signal') {
      const aspect = building.railAspect === 'stop' ? '赤（先の区間に列車がいます）' : building.railAspect === 'clear' ? '緑（先の区間は空いています）' : '線路の隣にありません（線路の横に置き直してください）';
      return [this.header(def.name, def.description), el('p', { class: 'panel__subtitle', text: `いまの表示: ${aspect}` })];
    }
    if (def.kind === 'challenge_terminal') return this.renderChallenge(building, def);
    if (def.kind === 'challenge_emitter' || def.kind === 'challenge_intake') return [this.header(def.name, def.description), el('p', { class: 'panel__subtitle', text: this.game.hub.challenge.active ? `チャレンジ「${this.game.hub.challenge.active.name}」中: ${this.game.hub.challenge.rate} / ${this.game.hub.challenge.active.target} 個/分` : 'チャレンジは行われていません' })];
    if (def.kind === 'target') {
      const down = this.game.combat.down.has(building.id);
      return [this.header(def.name, def.description), el('p', { class: 'panel__subtitle', text: down ? '倒れています（まもなく起き上がります）' : `体力 ${building.hp ?? def.hp} / ${def.hp}` })];
    }
    if (def.kind === 'gunsmith') return this.renderGunsmith(building, def);
    // クラフトテーブル（2026-12-16）: Hub の「クラフトテーブル」タブと同じ手作り
    if (def.kind === 'craft_table') {
      return [this.header(def.name, '手作り（インゴット・板・部品など）。製作ボタンを押している間だけ進む（短押しで連続製作・電気不要）。'), this.renderCraftBench(this.game.handcraft), ...this.renderWorkbench(this.game.handcraft)];
    }
    if (def.kind === 'workshop') {
      return [this.header(def.name, '装備の手作り。製作ボタンを押している間だけ進む（短押しで連続製作・電気不要）。'), this.renderCraftBench(this.game.equipCraft), ...this.renderWorkbench(this.game.equipCraft)];
    }
    if (def.kind === 'space_elevator') return [this.header(def.name, def.description), ...this.renderElevator()];
    if (def.kind === 'foundation') return [this.header(def.name, def.description), el('p', { class: 'panel__subtitle', text: building.paint ? `塗装: ${this.game.data.buildings.get(`paint_${building.paint.pattern}`)?.name ?? building.paint.pattern}` : '塗装なし' })];

    if (def.kind === 'miner') {
      const node = factory.resourceNodes.get(building.nodeId);
      content.push(
        this.header(def.name, `${data.itemName(node.resource)}の鉱床・${PURITY_NAMES[node.purity]}`),
        el('div', { class: 'machine-flow' }, [
          this.statBlock('採掘速度', `${formatNumber(factory.minerItemsPerMinute(building), 1)} 個/分`),
          this.statBlock('クロック・電力', `${Math.round(building.clockSpeed * 100)}%・${formatNumber(factory.powerUsageMW(building), 1)}MW`),
          this.bufferBlock('排出口', building.output, data.stackSize(node.resource) * (def.outputSlots ?? 1), node.resource, this.outputXfer(building)),
        ]),
        this.progressBar(building),
        this.powerSummary(building),
      );
    } else {
      const recipes = data.recipesForBuilding(def.id);
      const recipe = data.recipes.get(building.recipeId);
      const recipeSelect = el('select', {
        class: 'select',
        id: `recipe-${building.id}`,
        onchange: (event) => {
          factory.setRecipe(building, event.target.value);
          this.render();
        },
      }, recipes.map((entry) => el('option', { value: entry.id, selected: entry.id === building.recipeId, text: entry.name })));

      const recipeText = recipe
        ? `${recipe.inputs.map((entry) => `${data.itemName(entry.item)}×${entry.amount}`).join(' + ')} → ${recipe.outputs.map((entry) => `${data.itemName(entry.item)}×${entry.amount}`).join(' + ')}（${recipe.seconds}秒）`
        : '';
      const inputItems = factory.acceptedInputs(building);
      const inputItem = inputItems.find((item) => this.game.inventory.count(item) > 0) ?? inputItems[0] ?? null;

      content.push(
        this.header(def.name, def.description),
        el('label', { class: 'field', for: `recipe-${building.id}` }, [el('span', { class: 'field__label', text: 'レシピ' }), recipeSelect]),
        el('p', { class: 'recipe-line', text: recipeText }),
        recipe ? el('p', { class: 'panel__subtitle', text: `毎分 ${recipe.inputs.map((entry) => `${data.itemName(entry.item)} ${formatNumber((entry.amount * 60 * building.clockSpeed) / recipe.seconds, 1)}`).join('・')} → ${recipe.outputs.map((entry) => `${data.itemName(entry.item)} ${formatNumber((entry.amount * 60 * building.clockSpeed) / recipe.seconds, 1)}`).join('・')}　クロック${Math.round(building.clockSpeed * 100)}%・${formatNumber(factory.powerUsageMW(building), 1)}MW` }) : null,
        el('div', { class: 'machine-flow' }, [
          // 材料は種類ごとに置き場がある（組立機は2、製造機は4、混合機は液体2＋品物2）
          el('div', { class: 'machine-flow__group' }, (recipe?.inputs ?? [{ item: null }]).map((entry) => {
            const fluid = entry.item && isFluidItem(data, entry.item);
            const amount = building.inputs?.[entry.item] ?? 0;
            return this.bufferBlock(fluid ? '液体の材料（m³）' : '材料', entry.item ? { item: entry.item, amount: fluid ? Math.round(amount * 10) / 10 : amount } : null, entry.item ? factory.inputCapacity(building, entry.item) : 0, entry.item, entry.item && !fluid ? this.inputXfer(building, entry.item) : null);
          })),
          el('div', { class: 'machine-flow__arrow', text: '→' }),
          el('div', { class: 'machine-flow__group' }, (recipe?.outputs ?? [{ item: null }]).map((entry) => (entry.item && isFluidItem(data, entry.item)
            ? this.bufferBlock(factory.fluidOutKey(recipe, entry.item) === 'fluidOut2' ? '2つ目の液体の排出口（m³）' : '液体の排出口（m³）', roundBuffer(building[factory.fluidOutKey(recipe, entry.item)]), def.fluidCapacity ?? 50, entry.item)
            : this.bufferBlock('排出口', building.output, data.stackSize(entry.item) * (def.outputSlots ?? 1), entry.item, entry.item ? this.outputXfer(building) : null)))),
        ]),
        def.ports?.some((port) => port.kind === 'fluid') ? this.fluidSummary(building) : null,
        this.progressBar(building),
        this.powerSummary(building),
        el('div', { class: 'panel__actions' }, [
          el('button', {
            class: 'btn btn--primary',
            type: 'button',
            disabled: !inputItems.some((item) => this.game.inventory.count(item) > 0),
            onclick: () => {
              const moved = factory.insertFromInventory(building);
              if (moved === 0) this.game.hud.toast('投入できる材料がありません', 'warn');
              this.render();
            },
            text: inputItems.length > 1 ? `材料を投入（${inputItems.map((item) => `${data.itemName(item)} ${this.game.inventory.count(item)}`).join('・')}）` : inputItem ? `${data.itemName(inputItem)}を投入（所持 ${this.game.inventory.count(inputItem)}）` : '投入',
          }),
          this.takeButton(building),
        ]),
      );
      return content;
    }
    content.push(el('div', { class: 'panel__actions' }, [this.takeButton(building)]));
    return content;
  }

  /* ---------------- 電力 ---------------- */
  /** 電力ネットワークの状態（発電・消費・蓄電） */
  powerSummary(building) {
    const stats = this.game.factory.power.networkStatsOf(building);
    if (!stats) {
      const def = this.game.data.buildings.get(building.typeId);
      const free = def.powerMW && this.game.creative && this.game.data.config.power.creativeFreePower;
      return el('p', { class: 'power-line is-off', dataset: { live: 'power' }, text: free ? '電線につながっていません（クリエイティブ中は電力なしで動きます）' : '電線につながっていません。外周の角や辺に電線・電柱を触れさせてください。' });
    }
    return this.powerStatsBlock(stats, building);
  }

  /** 落ちた電力網の「再開する」（#672）。電力網ごとに1つ */
  restartPowerButton(network) {
    return el('button', { class: 'btn', type: 'button', onclick: () => {
      this.game.hud.restartPower(network);
      if (this.current) this.render();
    } }, [icon('zap', { size: 16 }), '再開する']);
  }

  /** 止まっている電力網が2つ以上あるとき、どれを再開するか選ぶ画面（#672）。原因は書かない（#434） */
  renderPowerRestart() {
    const { game } = this;
    const me = game.player.position;
    const rows = game.factory.power.trippedNetworks().map((network) => {
      const machines = network.buildings.filter((building) => {
        const def = game.data.buildings.get(building.typeId);
        return def.powerMW || def.railPower;
      });
      const distance = (building) => Math.hypot(building.x - me.x, building.z - me.z);
      const near = machines.reduce((a, b) => (distance(b) < distance(a) ? b : a));
      return { network, near, count: machines.length, meters: Math.round(distance(near)) };
    }).sort((a, b) => a.meters - b.meters);
    return [
      this.header('止まっている電力網', '電力網ごとに再開します。'),
      rows.length
        ? el('ul', { class: 'power-restart' }, rows.map(({ network, near, count, meters }) => el('li', {}, [
          el('span', { text: `${game.data.buildings.get(near.typeId).name}${count > 1 ? `など${count}台` : ''}（${meters}m 先）` }),
          this.restartPowerButton(network),
        ])))
        : el('p', { class: 'panel__subtitle', text: '止まっている電力網はありません。' }),
    ];
  }

  powerStatsBlock(stats, building) {
    const stored = stats.storeCapacity ? `・蓄電 ${formatNumber(stats.stored / 3600, 1)} / ${formatNumber(stats.storeCapacity / 3600, 0)} MWh` : '';
    const flow = stats.batteryFlow > 0 ? `（充電 ${formatNumber(stats.batteryFlow, 1)}MW）` : stats.batteryFlow < 0 ? `（放電 ${formatNumber(-stats.batteryFlow, 1)}MW）` : '';
    const line = el('p', {
      class: `power-line${stats.powered ? '' : ' is-off'}`,
      dataset: { live: 'power' },
      text: `${stats.powered ? '電力ネットワーク: 正常' : '電力不足でネットワーク全体が停止中'}　発電 ${formatNumber(stats.production, 1)} / 最大 ${formatNumber(stats.capacity, 1)} MW・消費 ${formatNumber(stats.demand, 1)} MW${stored}${flow}　設備${stats.consumers}・発電機${stats.generators}・蓄電池${stats.batteries}`,
    });
    if (!stats.tripped) return line;
    return el('div', { class: 'power-stopped' }, [line, this.restartPowerButton(this.game.factory.power.networkAt(building))]);
  }

  renderGenerator(building) {
    if (!building) return [];
    const { factory, data, inventory } = this.game;
    const def = data.buildings.get(building.typeId);
    if (def.fluidFuels) return this.renderFluidGenerator(building, def);
    if (def.geothermal) {
      const max = factory.power?.generatorCapacity?.(building, def) ?? def.generatorMW;
      return [
        el('div', { class: 'machine-flow' }, [this.statBlock('出力', `${formatNumber(building.generating ?? 0, 1)} / ${formatNumber(max, 0)} MW`)]),
        el('p', { class: 'panel__subtitle', text: '燃料は要りません。電線で電力網につなぐと、使う分だけ発電します。' }),
      ];
    }
    const fuels = def.fuels ?? [];
    const fuelText = fuels.map((fuel) => `${data.itemName(fuel.item)}（${fuel.energyMJ}MJ・最大出力で毎分${formatNumber((def.generatorMW * 60) / fuel.energyMJ, 1)}個）`).join('、');
    const current = building.fuel;
    const buttons = fuels.map((fuel) => el('button', {
      class: 'btn',
      type: 'button',
      disabled: inventory.count(fuel.item) === 0 || !factory.canInsertItem(building, fuel.item),
      onclick: () => {
        const moved = factory.insertFuelFromInventory(building, fuel.item);
        if (!moved) this.game.hud.toast('入れられる燃料がありません', 'warn');
        this.render();
      },
      text: `${data.itemName(fuel.item)}を入れる（所持 ${inventory.count(fuel.item)}）`,
    }));
    return [
      el('div', { class: 'machine-flow' }, [
        this.bufferBlock('燃料', current, data.stackSize(current?.item ?? fuels[0]?.item) * (def.fuelSlots ?? 1), fuels[0]?.item, this.fuelXfer(building, (item) => (fuels.some((fuel) => fuel.item === item) && (!building.fuel || building.fuel.item === item) ? data.stackSize(item) * (def.fuelSlots ?? 1) - (building.fuel?.amount ?? 0) : 0))),
        this.statBlock('出力', `${formatNumber(building.generating ?? 0, 1)} / ${def.generatorMW} MW`),
        this.statBlock('燃焼中の残り', `${formatNumber(building.fuelEnergy ?? 0, 0)} MJ`),
        def.coolant ? this.statBlock('水', `${formatNumber(building.fluidIn?.item === def.coolant.item ? building.fluidIn.amount : 0, 1)} / ${def.fluidCapacity ?? 50} m³`) : null,
      ]),
      el('p', { class: 'panel__subtitle', text: `使える燃料: ${fuelText}。負荷に応じて燃料を使います。${def.coolant ? `燃料と一緒に${data.itemName(def.coolant.item)}も使います（最大出力で毎分${def.coolant.perMinute}m³。左の液体口にパイプをつなぐ）。水が無いと発電しません。` : ''}` }),
      def.coolant ? this.fluidSummary(building) : null,
      this.powerSummary(building),
      el('div', { class: 'panel__actions' }, buttons),
    ];
  }

  /** 液体燃料の発電機（燃料発電機）: 燃料はパイプでだけ受け取る（手やベルトでは入れられない） */
  renderFluidGenerator(building, def) {
    const { data } = this.game;
    const tank = building.fluidIn;
    const fuelText = def.fluidFuels.map((fuel) => `${data.itemName(fuel.item)}（1m³で${fuel.energyMJ}MJ・最大出力で毎分${formatNumber((def.generatorMW * 60) / fuel.energyMJ, 1)}m³）`).join('、');
    return [
      el('div', { class: 'machine-flow' }, [
        this.statBlock('燃料タンク', `${tank ? data.itemName(tank.item) : '空'} ${formatNumber(tank?.amount ?? 0, 1)} / ${def.fluidCapacity ?? 50} m³`),
        this.statBlock('出力', `${formatNumber(building.generating ?? 0, 1)} / ${def.generatorMW} MW`),
      ]),
      el('p', { class: 'panel__subtitle', text: `使える燃料（液体）: ${fuelText}。後ろの液体口（青）にパイプをつなぐと燃料が流れ込み、負荷に応じて燃やします。パック燃料は発電には使えません（車両の燃料になります）。` }),
      this.fluidSummary(building),
      this.powerSummary(building),
    ];
  }

  renderBattery(building, def) {
    const charge = building.charge ?? 0;
    return [
      this.header(def.name, def.description),
      el('div', { class: 'machine-flow' }, [
        this.statBlock('蓄電量', `${formatNumber(charge / 3600, 2)} / ${def.capacityMWh} MWh`),
        this.statBlock('充放電', building.batteryFlow > 0 ? `充電中 ${formatNumber(building.batteryFlow, 1)}MW` : building.batteryFlow < 0 ? `放電中 ${formatNumber(-building.batteryFlow, 1)}MW` : '待機'),
      ]),
      this.powerSummary(building),
    ];
  }

  renderPoleOrWire(building, def) {
    const power = this.game.factory.power;
    if (power.dirty) power.rebuild();
    const stats = power.statsAtVertex(building);
    const length = def.kind === 'wire' ? Math.round(wireLength(building.path) * 10) / 10 : 0;
    const wires = def.kind === 'pole' ? power.wireCountAt(building.id) : 0;
    return [
      this.header(def.name, def.description),
      el('p', { class: 'panel__subtitle', text: def.kind === 'wire' ? `長さ ${length} ブロック` : `頂点 (${building.x}, ${building.z})・電線 ${wires} 本` }),
      stats ? this.powerStatsBlock(stats, building) : el('p', { class: 'panel__subtitle', text: 'まだどの設備にもつながっていません' }),
    ];
  }

  /* ---------------- ベルト ---------------- */
  renderBelt(building, def) {
    const { factory, data, inventory } = this.game;
    const counts = new Map();
    for (const entry of building.items) counts.set(entry.item, (counts.get(entry.item) ?? 0) + 1);
    const shape = building.shape?.ramp ? `階段式（${building.shape.ramp > 0 ? '上り' : '下り'}）` : building.shape?.slope ? `坂ベルト（${building.shape.slope > 0 ? '上り' : '下り'}）` : building.shape?.lift ? `垂直式リフト（${building.shape.lift > 0 ? '+' : ''}${building.shape.lift}段）` : '水平';
    const speed = factory.conveyor.speedOf(def);
    const list = [...counts].map(([item, amount]) => el('li', {}, [itemIcon(data, item, 'sm'), el('span', { text: data.itemName(item) }), el('span', { class: 'num', text: amount })]));
    return [
      this.header(def.name, `${shape}・高さ ${building.y ?? 0}`),
      el('div', { class: 'machine-flow' }, [
        this.statBlock('搬送量', `毎分 ${def.itemsPerMinute} 個`),
        this.statBlock('流れる速さ', `${formatNumber(speed, 2)} ブロック/秒`),
        this.statBlock('載っている数', `${building.items.length} 個`),
      ]),
      list.length ? el('ul', { class: 'item-summary' }, list) : el('p', { class: 'panel__empty', text: 'アイテムは載っていません。' }),
      el('div', { class: 'panel__actions' }, [
        el('button', { class: 'btn', type: 'button', disabled: building.items.length === 0, onclick: () => {
          const kept = [];
          for (const entry of building.items) if (inventory.add(entry.item, 1) === 0) kept.push(entry);
          building.items = kept;
          this.game.factory.conveyor.wake?.(building);
          this.render();
        }, text: 'ベルト上のアイテムを回収' }),
      ]),
    ];
  }

  /* ---------------- 車両 ---------------- */
  renderVehicle(vehicleId) {
    const game = this.game;
    const vehicle = game.vehicles.vehicles.get(vehicleId);
    if (!vehicle) {
      this.close();
      return [];
    }
    const { data } = game;
    const def = data.buildings.get(vehicle.typeId);
    const driving = game.driving === vehicle.id;
    const bed = Boolean(vehicle.storage); // ふつうのトラックは荷台（倉庫と同じ枠数。2026-12-05）
    const carry = game.vehicles.carriesContainer(vehicle); // コンテナトラックだけ。探索車（移動用）は積み荷なし
    const nearby = vehicle.cargo || !carry ? null : game.vehicles.nearbyContainer(vehicle);
    const bedStacks = def.stacks ?? 48;
    const content = [
      this.header(vehicle.name, def.description),
      el('div', { class: 'machine-flow' }, [
        this.statBlock('速さ', `${Math.round(Math.abs(vehicle.speed ?? 0) * 3.6)} km/h`),
        this.statBlock('路面', vehicle.onRoad ? '道路（土台）' : '未舗装'),
        this.statBlock('走行距離', `${formatNumber(vehicle.odometer / 1000, 2)} km`),
      ]),
      ...this.vehicleFuelSection(vehicle),
      ...this.vehicleTankSection(vehicle),
      ...(game.vehicles.canAutoDrive(vehicle) ? this.vehicleLineSection(vehicle) : []),
      bed ? el('h3', { class: 'panel__section', text: `荷台（${game.vehicles.storageBoxOf(vehicle).usedStacks()} / ${bedStacks} スタック・合計 ${game.vehicles.cargoCount(vehicle)} 個）` }) : null,
      bed ? this.boxGrid(`vbed-${vehicle.id}`, vehicle.storage, bedStacks, { label: '荷台', fullReason: () => '荷台がいっぱいです' }) : null,
      bed ? el('p', { class: 'panel__subtitle', 'data-live': 'vehicle-cargo', text: `持ち物とアイコンをドラッグして出し入れできます。トラックターミナルの横に止まると、ターミナルの「積む／降ろす」設定に合わせて自動で出し入れします。${vehicle.lastTransfer ? `（${vehicle.lastTransfer}）` : ''}` }) : null,
      bed ? el('div', { class: 'panel__actions' }, [el('button', { class: 'btn', type: 'button', disabled: !game.vehicles.cargoCount(vehicle), onclick: () => {
        const box = game.vehicles.storageBoxOf(vehicle);
        let full = false;
        for (const [item, amount] of Object.entries(vehicle.storage)) {
          const moved = game.inventory.add(item, amount);
          box.remove(item, moved);
          if (moved < amount) full = true;
        }
        if (full) game.hud.toast('持ち物に入りきらない分は荷台に残しました', 'warn');
        this.render();
      }, text: '荷台から全部取り出す' })]) : null,
      carry ? el('h3', { class: 'panel__section', text: '積み荷（コンテナ）' }) : null,
      !carry ? null : vehicle.cargo
        ? this.boxGrid(`vcargo-${vehicle.id}`, vehicle.cargo.storage, data.config.storage?.containerStacks ?? 24, { label: '積んでいるコンテナ' })
        : el('p', { class: 'panel__empty', text: nearby ? '後ろ（または横）にコンテナがあります。積み込めます。' : 'コンテナは積んでいません。積むには車両の後ろか横にコンテナを置いてください。' }),
      el('div', { class: 'panel__actions' }, [
        !carry ? null : vehicle.cargo
          ? el('button', { class: 'btn', type: 'button', onclick: () => {
            const result = game.vehicles.unloadContainer(vehicle);
            game.hud.toast(result.ok ? 'コンテナを降ろしました（そのまま倉庫として使えます）' : result.reason, result.ok ? 'info' : 'warn');
            this.render();
          }, text: 'コンテナを後ろに降ろす' })
          : el('button', { class: 'btn', type: 'button', disabled: !nearby, onclick: () => {
            const result = game.vehicles.loadContainer(vehicle);
            game.hud.toast(result.ok ? 'コンテナを積みました' : result.reason, result.ok ? 'info' : 'warn');
            this.render();
          }, text: 'コンテナを積む' }),
        ...(carry ? this.truckPlatformButtons(vehicle) : []),
        driving ? null : el('button', { class: 'btn btn--primary', type: 'button', onclick: () => game.enterVehicle(vehicle), text: '運転する' }),
        driving ? null : el('button', { class: 'btn', type: 'button', onclick: () => {
          game.vehicles.collect(vehicle.id);
          if (!game.creative) for (const entry of def.cost ?? []) game.inventory.add(entry.item, entry.amount);
          game.hud.toast(`${vehicle.name}を回収しました`);
          this.close();
        }, text: '回収する' }),
      ]),
      el('p', { class: 'panel__subtitle kb-only', text: '運転: アクセル W/↑、ブレーキ S/↓（止まると後退）、ハンドル A D/← →、Space 強いブレーキ、F で降りる。スマホは画面のアクセル・ブレーキ・← →。土台（道路）の上は速く、未舗装は遅く滑りやすい。'.replace('F で降りる', 'E で降りる') }),
      padText('運転: [RT]アクセル [LT]ブレーキ（止まると後退）[LS]ハンドル [A]強いブレーキ [X]降りる。土台（道路）の上は速く、未舗装は遅く滑りやすい。', 'p', 'panel__subtitle pad-only'),
    ];
    return content;
  }

  /** 液体輸送トラック（2026-12-16）: タンクの中身・体力・修理 */
  vehicleTankSection(vehicle) {
    const { vehicles, data } = this.game;
    const capacity = vehicles.tankCapacity(vehicle);
    const spec = vehicles.specOf(vehicle);
    const list = [];
    if (vehicle.hp != null && spec.maxHp) {
      const repairCost = (spec.repairCost ?? []).map((entry) => `${data.itemName(entry.item)}×${entry.amount}`).join('・');
      list.push(
        el('h3', { class: 'panel__section', text: '体力' }),
        el('div', { class: 'machine-flow' }, [this.statBlock('体力', `${Math.ceil(vehicle.hp)} / ${spec.maxHp}`)]),
        el('p', { class: `panel__subtitle${vehicle.hp < spec.maxHp * 0.3 ? ' is-warn' : ''}`, text: `時速${Math.round((spec.crashSpeed ?? 5) * 3.6)}kmより速くぶつかると傷み、0で大破します。` }),
        el('div', { class: 'panel__actions' }, [el('button', { class: 'btn', type: 'button', disabled: vehicle.hp >= spec.maxHp, onclick: () => {
          const result = vehicles.repair(vehicle);
          this.game.hud.toast(result.ok ? `${vehicle.name}を修理しました` : result.reason, result.ok ? 'info' : 'warn');
          this.render();
        }, text: `修理する（${repairCost}）` })]),
      );
    }
    if (!capacity) return list;
    const hazard = vehicles.cargoHazard(vehicle);
    list.push(
      el('h3', { class: 'panel__section', text: 'タンク（1種類だけ）' }),
      el('div', { class: 'machine-flow' }, [this.statBlock('積荷', vehicle.tank ? `${data.itemName(vehicle.tank.item)} ${formatNumber(vehicle.tank.amount, 0)} / ${capacity} m³` : `空 / ${capacity} m³`)]),
      el('p', { class: `panel__subtitle${hazard === 'gas' ? ' is-warn' : ''}`, 'data-live': 'vehicle-cargo', text: `${hazard === 'gas' ? '積荷は気体です。大破すると大爆発し、近くにいると助かりません。' : hazard === 'flammable' ? '積荷は燃える液体です。大破すると爆発します。' : ''}液体トラックターミナルの横に止まると、ターミナルの「積む／降ろす」設定に合わせて自動で出し入れします。${vehicle.lastTransfer ? `（${vehicle.lastTransfer}）` : ''}` }),
      el('div', { class: 'panel__actions' }, [el('button', { class: 'btn', type: 'button', disabled: !vehicle.tank, onclick: () => {
        vehicles.dumpTank(vehicle);
        this.render();
      }, text: 'タンクを空にする（中身は捨てる）' })]),
    );
    return list;
  }

  /** トラックの燃料: 残り・手持ちから入れる */
  vehicleFuelSection(vehicle) {
    const { vehicles, data, inventory } = this.game;
    const spec = vehicles.specOf(vehicle);
    const fuels = vehicles.fuelsOf(vehicle);
    const seconds = vehicles.fuelSeconds(vehicle);
    const left = vehicles.hasFuel(vehicle) ? `アクセル全開で約${Math.max(1, Math.round(seconds / 60))}分` : '燃料切れ（動けません）';
    const perMinute = fuels.map((fuel) => `${data.itemName(fuel.item)} 毎分${formatNumber((spec.fuelMW * 60) / fuel.energyMJ, 1)}個`).join('・');
    return [
      el('h3', { class: 'panel__section', text: '燃料' }),
      el('div', { class: 'machine-flow' }, [
        this.bufferBlock('燃料タンク', vehicle.fuel, vehicles.fuelCapacity(vehicle, vehicle.fuel?.item ?? fuels[0]?.item), vehicle.fuel?.item ?? fuels[0]?.item, {
          key: `vfuel-${vehicle.id}`,
          endpoint: bufferSlot(`vfuel-${vehicle.id}`, () => vehicle.fuel, (value) => { vehicle.fuel = value; }, (item) => vehicles.fuelSpaceFor(vehicle, item)),
        }),
        this.statBlock('走れる時間', left),
      ]),
      el('div', { class: 'panel__actions' }, fuels.map((fuel) => el('button', {
        class: 'btn',
        type: 'button',
        disabled: inventory.count(fuel.item) === 0 || vehicles.fuelSpaceFor(vehicle, fuel.item) === 0,
        onclick: () => {
          const put = vehicles.addFuel(vehicle, fuel.item, inventory.count(fuel.item));
          inventory.remove(fuel.item, put);
          this.game.hud.toast(put ? `${data.itemName(fuel.item)}を${put}個入れました` : '入れられる燃料がありません', put ? 'info' : 'warn');
          this.render();
        },
        text: `${data.itemName(fuel.item)}を入れる（所持 ${inventory.count(fuel.item)}）`,
      }))),
      el('p', { class: `panel__subtitle${vehicles.hasFuel(vehicle) ? '' : ' is-warn'}`, text: `燃料が無いと走りません。使う量は ${spec.fuelMW}MW（${perMinute}、アクセル全開のとき）。トラックターミナルの横に止まると、ターミナルの燃料置き場から自動で給油します。違う種類の燃料は、タンクが空になってから入れられます。` }),
    ];
  }

  /** トラックの路線と自動運転 */
  vehicleLineSection(vehicle) {
    const game = this.game;
    const all = game.lines.ofKind('truck');
    const picker = el('select', { class: 'select', 'aria-label': '走る路線', onchange: () => {
      vehicle.lineId = picker.value || null;
      vehicle.stopIndex = 0;
      vehicle.path = null;
      this.render();
    } }, [el('option', { value: '', text: '（路線なし）' }), ...all.map((line) => el('option', { value: line.id, text: line.name, selected: line.id === vehicle.lineId }))]);
    const line = game.lines.get(vehicle.lineId);
    const stops = game.lines.liveStops(line);
    return [
      el('h3', { class: 'panel__section', text: '路線・自動運転' }),
      el('div', { class: 'panel__actions' }, [
        picker,
        el('button', { class: `btn${vehicle.auto ? ' is-active' : ''}`, type: 'button', disabled: !line || game.driving === vehicle.id, onclick: () => {
          game.vehicles.setAuto(vehicle, !vehicle.auto);
          this.render();
        }, text: vehicle.auto ? '自動運転: 入' : '自動運転: 切' }),
      ]),
      el('p', { class: `panel__subtitle${vehicle.jammed ? ' is-warn' : ''}`, 'data-live': 'vehicle-status', text: vehicle.auto ? vehicle.status || '発車準備中' : all.length ? 'トラック用の道の上で、路線を選んで自動運転を入れると、路線の順にターミナルを回ります。乗ると自動運転は切れます。' : '下でターミナルを停車地に追加すると、このトラックの路線ができます（ターミナルの「路線」タブでも作れます）。' }),
      line ? el('p', { class: 'panel__subtitle', text: `停車順: ${stops.map((id, index) => `${index === vehicle.stopIndex % Math.max(1, stops.length) ? '▶' : ''}${game.lines.stopName(id)}`).join(' → ') || '（なし）'}` }) : null,
      ...this.vehicleRouteEditor(vehicle, line),
    ];
  }

  /**
   * トラックの画面で路線（停車するターミナルの順番）を直接組む（2026-12-05 ユーザー「鉄道と同じように」）。
   * 列車の時刻表と同じく、停車地を並べ替え・追加・削除できる。路線はターミナルの「路線」タブと共通。
   */
  vehicleRouteEditor(vehicle, line) {
    const game = this.game;
    const lines = game.lines;
    const candidates = [...game.factory.buildings.values()].filter((entry) => {
      const entryDef = game.data.buildings.get(entry.typeId);
      return entryDef?.kind === 'truck_terminal' || entryDef?.truckBay;
    });
    const touch = () => {
      for (const runner of lines.runners(line)) runner.path = null;
      this.render();
    };
    const add = el('select', { class: 'select', 'aria-label': '追加するターミナル' }, candidates.map((entry) => el('option', { value: entry.id, text: entry.stationName })));
    const addButton = el('button', { class: 'btn', type: 'button', disabled: !candidates.length, onclick: () => {
      if (!add.value) return;
      let target = line;
      if (!target) {
        target = lines.create('truck');
        vehicle.lineId = target.id;
        vehicle.stopIndex = 0;
      }
      target.stops.push(add.value);
      for (const runner of lines.runners(target)) runner.path = null;
      this.render();
    }, text: line ? '停車地に追加' : '新しい路線を作って追加' });
    const rows = (line?.stops ?? []).map((id, index) => el('li', { class: `schedule-row line-stop${game.factory.buildings.has(id) ? '' : ' is-gone'}` }, [
      el('span', { class: 'num', text: `${index + 1}` }),
      el('span', { class: 'line-stop__name', text: lines.stopName(id) }),
      el('span', { class: 'line-stop__tools' }, [
        el('button', { class: 'btn btn--sm', type: 'button', 'aria-label': '上へ', disabled: index === 0, onclick: () => { lines.move(line, index, -1); touch(); } }, [icon('arrow-up', { size: 15 })]),
        el('button', { class: 'btn btn--sm', type: 'button', 'aria-label': '下へ', disabled: index === line.stops.length - 1, onclick: () => { lines.move(line, index, 1); touch(); } }, [icon('arrow-down', { size: 15 })]),
        el('button', { class: 'btn btn--sm', type: 'button', onclick: () => { line.stops.splice(index, 1); touch(); }, text: '削除' }),
      ]),
    ]));
    return [
      rows.length ? el('ol', { class: 'item-summary schedule-list' }, rows) : null,
      candidates.length
        ? el('div', { class: 'panel__actions' }, [add, addButton])
        : el('p', { class: 'panel__empty', text: 'トラックターミナル（またはコンテナターミナル）がまだありません。道の横に置き、道でつないでから停車地に追加します。' }),
    ];
  }

  /** トラックと近くの貨物プラットフォームのコンテナ受け渡し（仕様14-3） */
  truckPlatformButtons(vehicle) {
    const game = this.game;
    const platform = game.rail.platformNear(vehicle.x, vehicle.z);
    if (!platform) return [];
    const free = platform.slots.findIndex((slot) => !slot);
    const filled = platform.slots.findIndex((slot) => slot);
    return [
      vehicle.cargo
        ? el('button', { class: 'btn', type: 'button', disabled: free < 0, onclick: () => {
          platform.slots[free] = vehicle.cargo;
          vehicle.cargo = null;
          game.hud.toast('コンテナをプラットフォームに降ろしました');
          this.render();
        }, text: free < 0 ? 'プラットフォームが満杯' : 'プラットフォームに降ろす' })
        : el('button', { class: 'btn', type: 'button', disabled: filled < 0, onclick: () => {
          vehicle.cargo = platform.slots[filled];
          platform.slots[filled] = null;
          game.hud.toast('プラットフォームからコンテナを積みました');
          this.render();
        }, text: filled < 0 ? 'プラットフォームは空' : 'プラットフォームから積む' }),
    ];
  }

  /* ---------------- 列車 ---------------- */
  renderTrain(trainId) {
    const game = this.game;
    const rail = game.rail;
    const train = rail.trains.get(trainId);
    if (!train) {
      this.close();
      return [];
    }
    const { data } = game;
    const stations = rail.stations(true).filter((station) => (game.data.buildings.get(station.typeId)?.gauge ?? 1) === (train.gauge ?? 1));
    const nameOf = (id) => game.factory.buildings.get(id)?.stationName ?? '（撤去された駅）';
    const add = el('select', { class: 'select', 'aria-label': '追加する駅' }, stations.map((station) => el('option', { value: station.id, text: station.stationName })));
    // 列車ごとの時刻表（2026-12-03 ユーザー指定「列車1: 駅1 → 駅2 → 駅1 みたいな列車単位の時刻表」）。同じ駅を何度入れてもよい。並べ替えもできる
    const moveStop = (index, delta) => {
      const to = index + delta;
      if (to < 0 || to >= train.schedule.length) return;
      [train.schedule[index], train.schedule[to]] = [train.schedule[to], train.schedule[index]];
      train.scheduleIndex = 0;
      train.route = null;
      this.render();
    };
    const scheduleRows = train.schedule.map((id, index) => el('li', { class: `schedule-row${!train.lineId && index === train.scheduleIndex % Math.max(1, train.schedule.length) ? ' is-current' : ''}` }, [
      el('span', { class: 'num', text: `${index + 1}` }),
      el('span', { text: `${!train.lineId && index === train.scheduleIndex % Math.max(1, train.schedule.length) ? '次: ' : ''}${nameOf(id)}` }),
      el('button', { class: 'btn btn--sm', type: 'button', disabled: index === 0, onclick: () => moveStop(index, -1), text: '上へ' }),
      el('button', { class: 'btn btn--sm', type: 'button', disabled: index === train.schedule.length - 1, onclick: () => moveStop(index, 1), text: '下へ' }),
      el('button', { class: 'btn btn--sm', type: 'button', onclick: () => {
        train.schedule.splice(index, 1);
        train.scheduleIndex = 0;
        train.route = null;
        this.render();
      }, text: '外す' }),
    ]));
    const passenger = train.kind === 'passenger';
    const maxCars = data.config.rail.maxCars ?? 6;
    // 編成（2026-12-03）: 機関車のうしろの車両を、貨車（コンテナをそのまま載せる）と客車から選んで並べる。止まっている間だけ変えられる
    const stopped = (train.speed ?? 0) < 0.3;
    // 機関車から数えた順（i）と配列の位置の対応（折り返し中は配列が逆向き）
    const at = (i) => (train.reversed ? train.wagons.length - 1 - i : i);
    const moveCar = (i, delta) => {
      const to = i + delta;
      if (to < 0 || to >= train.wagons.length) return;
      const [p, q] = [at(i), at(to)];
      [train.wagons[p], train.wagons[q]] = [train.wagons[q], train.wagons[p]];
      this.render();
    };
    const powerName = passenger ? '気動車' : '機関車';
    const ordered = train.wagons.map((_, i) => train.wagons[at(i)]);
    const lastIndex = ordered.length - 1;
    const hasTailPower = ordered[lastIndex]?.type === 'power';
    const formationRows = [
      el('li', { class: 'schedule-row' }, [
        el('span', { class: 'num', text: '1' }),
        el('span', { text: `${powerName}（運転台・電化区間は電気、それ以外は燃料）` }),
      ]),
      ...ordered.map((wagon, i) => {
        const coach = wagon.type === 'coach';
        const power = wagon.type === 'power';
        const items = wagon.cargo ? Object.entries(wagon.cargo.storage) : [];
        const total = items.reduce((sum, [, amount]) => sum + amount, 0);
        const label = power ? `${powerName}（反対側の運転台）` : coach ? '客車' : wagon.cargo ? `貨車: コンテナ（${items.map(([item, amount]) => `${data.itemName(item)}${amount}`).join('・') || '空'}・${total}個）` : '貨車: コンテナなし';
        // 反対側の動力車はいつも最後尾。ほかの車両はその手前で並べ替える
        const limit = hasTailPower ? lastIndex - 1 : lastIndex;
        return el('li', { class: 'schedule-row' }, [
          el('span', { class: 'num', text: `${i + 2}` }),
          el('span', { text: label }),
          power ? null : el('button', { class: 'btn btn--sm', type: 'button', disabled: !stopped || i === 0, onclick: () => moveCar(i, -1), text: '前へ' }),
          power ? null : el('button', { class: 'btn btn--sm', type: 'button', disabled: !stopped || i >= limit, onclick: () => moveCar(i, 1), text: '後ろへ' }),
          el('button', { class: 'btn btn--sm', type: 'button', disabled: !stopped || train.wagons.length <= 1 || Boolean(wagon.cargo) || (power && game.riding === train.id) || (coach && game.riding === train.id && train.wagons.filter((w) => w.type === 'coach').length <= 1), onclick: () => {
            train.wagons.splice(at(i), 1);
            this.render();
          }, text: '外す' }),
        ]);
      }),
    ];
    const coachCount = train.wagons.filter((wagon) => wagon.type === 'coach').length;
    const line = game.lines.get(train.lineId);
    const lineStops = game.lines.liveStops(line);
    const linePicker = el('select', { class: 'select', 'aria-label': '走る路線', onchange: () => {
      train.lineId = linePicker.value || null;
      train.scheduleIndex = 0;
      train.route = null;
      if (train.state === 'dwell') train.state = 'run';
      this.render();
    } }, [el('option', { value: '', text: 'なし（この列車の時刻表で走る）' }), ...game.lines.ofKind('train').map((entry) => el('option', { value: entry.id, text: entry.name, selected: entry.id === train.lineId }))]);
    const wide = train.gauge === 2;
    const common = [
      this.header(train.name, train.status || '待機中'),
      el('div', { class: 'machine-flow' }, [
        this.statBlock('速さ', `${Math.round(train.speed * 3.6)} km/h`),
        this.statBlock('自動運転', train.auto ? '入' : '切'),
        this.statBlock('次の駅', rail.targetStation(train)?.stationName ?? '—'),
        // 動力（2026-12-03）: 電化区間は電気、それ以外は燃料
        wide ? this.statBlock('動力', `${{ steam: '石炭（品物の燃料）', diesel: 'ディーゼル（液体燃料）', electric: '電気（電化線路）' }[train.power] ?? '—'}`) : null,
        wide && train.power === 'electric' ? this.statBlock('電気', train.powerState === 'on' ? `${formatNumber(train.powerMW ?? 0, 0)} MW` : '来ていない') : null,
        wide && train.power === 'electric' ? null : this.statBlock(wide ? '燃料' : '動力', wide ? (rail.hasFuel(train) ? `約${Math.max(1, Math.round(rail.fuelSeconds(train) / 60))}分走れる` : 'なし') : train.powerSource === 'electric' ? `電気 ${formatNumber(train.powerMW ?? 0, 0)} MW` : train.powerSource === 'fuel' ? '燃料' : '止まっている'),
        wide ? null : this.statBlock('燃料', rail.hasFuel(train) ? `約${Math.max(1, Math.round(rail.fuelSeconds(train) / 60))}分走れる` : 'なし'),
      ].filter(Boolean)),
      train.powerState === 'on' ? null : el('p', { class: 'panel__subtitle is-warn', text: rail.noPowerText(train) }),
      ...(wide ? this.wideFuelSection(train) : this.trainFuelSection(train)),
      el('div', { class: 'panel__actions' }, game.riding === train.id
        ? [el('button', { class: 'btn btn--primary', type: 'button', onclick: () => { game.exitTrain(); this.close(); }, text: '降りる' })]
        : [
          // 手動運転（2026-12-03）: 止まっているときに機関車に乗って運転する。降りると止まる（自動運転は切のまま）
          el('button', { class: 'btn btn--primary', type: 'button', disabled: (train.speed ?? 0) > 0.3 || Boolean(game.driving), onclick: () => game.driveTrain(train), text: '運転する（手動）' }),
          coachCount ? el('button', { class: 'btn', type: 'button', disabled: !game.canBoardTrain(train), onclick: () => game.boardTrain(train), text: game.canBoardTrain(train) ? '客車に乗る' : '客車に乗る（近くで停車中のとき）' }) : null,
        ]),
      el('h3', { class: 'panel__section', text: `${train.name} の時刻表（上から順に停車し、最後まで行ったら1番に戻る）` }),
      line
        ? el('p', { class: 'panel__subtitle', text: `いまは路線「${line.name}」に合わせて走っています（停車順: ${lineStops.map((id, index) => `${index === train.scheduleIndex % Math.max(1, lineStops.length) ? '次: ' : ''}${nameOf(id)}`).join(' → ') || 'なし'}）。この列車だけの時刻表で走らせるには、下の「路線」を「なし」にしてください。` })
        : (scheduleRows.length ? el('ol', { class: 'item-summary schedule-list' }, scheduleRows) : el('p', { class: 'panel__empty', text: 'まだ駅がありません。下で駅を選んで追加してください（例: 駅1 → 駅2 → 駅1）。' })),
      line ? null : el('div', { class: 'panel__actions' }, [
        add,
        el('button', { class: 'btn', type: 'button', disabled: !stations.length, onclick: () => {
          if (add.value) train.schedule.push(add.value);
          train.route = null;
          this.render();
        }, text: '時刻表に追加' }),
      ]),
      line || !train.schedule.length ? null : el('p', { class: 'panel__subtitle', text: `運行: ${train.schedule.map(nameOf).join(' → ')} → （1番に戻る）` }),
      el('h3', { class: 'panel__section', text: '路線（何本もの列車で同じ停車順を使うとき）' }),
      el('div', { class: 'panel__actions' }, [linePicker]),
    ];
    if (wide) return [...common, ...this.wideFormationSection(train)];
    return [
      ...common,
      el('h3', { class: 'panel__section', text: `編成（${powerName}＋${train.wagons.length}両・最大${maxCars}両）` }),
      el('p', { class: 'panel__subtitle', text: `いまの編成: ${[powerName, ...ordered.map((w) => (w.type === 'power' ? powerName : w.type === 'coach' ? '客車' : '貨車'))].join(' - ')}${hasTailPower ? '（両端に運転台があるので、終点で向きを変えずにそのまま逆へ走れます）' : ''}` }),
      el('ol', { class: 'item-summary schedule-list wagon-list' }, formationRows),
      el('p', { class: 'panel__subtitle', text: `貨車はコンテナ1個をそのまま載せ、貨物ターミナルでコンテナごと積み下ろしします。客車は人が乗る車両です（客車が${coachCount ? `${coachCount}両` : 'ない'}${coachCount ? '' : 'ので乗れません'}）。${stopped ? '' : '編成は止まっている間だけ変えられます。'}コンテナが載った貨車は外せません。` }),
      el('div', { class: 'panel__actions' }, [
        el('button', { class: 'btn', type: 'button', disabled: !stopped || train.wagons.length >= maxCars, onclick: () => {
          insertWagon(train, { type: 'container', cargo: null });
          this.render();
        }, text: '貨車を足す' }),
        el('button', { class: 'btn', type: 'button', disabled: !stopped || train.wagons.length >= maxCars, onclick: () => {
          insertWagon(train, { type: 'coach', cargo: null });
          this.render();
        }, text: '客車を足す' }),
        hasTailPower ? null : el('button', { class: 'btn', type: 'button', disabled: !stopped || train.wagons.length >= maxCars, onclick: () => {
          if (train.reversed) train.wagons.unshift({ type: 'power', cargo: null });
          else train.wagons.push({ type: 'power', cargo: null });
          this.render();
        }, text: `最後尾に${powerName}を付ける` }),
        el('button', { class: `btn${train.auto ? ' is-active' : ''}`, type: 'button', onclick: () => {
          train.auto = !train.auto;
          train.route = null;
          if (train.state === 'dwell') train.state = 'run';
          this.render();
        }, text: train.auto ? '自動運転: 入' : '自動運転: 切' }),
      ]),
      el('p', { class: 'panel__subtitle', text: '信号・列車どうしの衝突は仕様が未確定のため、まだありません。列車は前に進めないとき折り返します（両端に運転台があればそのまま逆へ走り、なければ機関車が最後尾の推進運転）。撤去は建築モードの撤去（X）で列車をクリック。' }),
    ];
  }

  /** 幅2の列車の編成（2026-12-05）: 車両は建築メニューで1両ずつ建ててつなぐ。外せるのは最後尾の空の車両だけ */
  wideFormationSection(train) {
    const { game } = this;
    const { data } = game;
    const stopped = (train.speed ?? 0) < 0.3;
    const at = (i) => (train.reversed ? train.wagons.length - 1 - i : i);
    const ordered = train.wagons.map((_, i) => train.wagons[at(i)]);
    const leadName = data.buildings.get(`loco_${train.power}`)?.name ?? '先頭車';
    const describe = (wagon) => {
      if (wagon.type === 'power') return `${leadName}（後ろ向き）`;
      if (wagon.type === 'coach') return '客車';
      if (wagon.type === 'tank') return wagon.fluid ? `タンク車: ${data.itemName(wagon.fluid.item)} ${formatNumber(wagon.fluid.amount, 0)} m³` : 'タンク車: 空';
      const box = (cargo) => {
        if (!cargo) return 'なし';
        const items = Object.entries(cargo.storage);
        return items.map(([item, amount]) => `${data.itemName(item)}${amount}`).join('・') || '空';
      };
      return `コンテナ車: ①${box(wagon.cargo)} ②${box(wagon.cargo2)}`;
    };
    const rows = [
      el('li', { class: 'schedule-row' }, [el('span', { class: 'num', text: '1' }), el('span', { text: leadName })]),
      ...ordered.map((wagon, i) => {
        const last = i === ordered.length - 1;
        const loaded = Boolean(wagon.cargo || wagon.cargo2 || (wagon.fluid?.amount ?? 0) > 1e-6);
        return el('li', { class: 'schedule-row' }, [
          el('span', { class: 'num', text: `${i + 2}` }),
          el('span', { text: describe(wagon) }),
          last ? el('button', { class: 'btn btn--sm', type: 'button', disabled: !stopped || loaded || (wagon.type === 'coach' && game.riding === train.id), onclick: () => {
            const [removed] = train.wagons.splice(at(i), 1);
            const def = data.buildings.get(removed.type === 'power' ? `loco_${train.power}` : `wagon_${removed.type}`);
            if (!game.creative) for (const entry of def?.cost ?? []) game.inventory.add(entry.item, entry.amount);
            if (!train.wagons.length) {
              train.kind = null;
              train.name = train.name.replace(/^(貨物列車|旅客列車)/, game.rail.trainLabel(train));
            }
            this.render();
          }, text: '外す' }) : null,
        ]);
      }),
    ];
    return [
      el('h3', { class: 'panel__section', text: `編成（${leadName}＋${train.wagons.length}両・最大${data.config.rail.wide?.maxCars ?? 8}両）` }),
      el('ol', { class: 'item-summary schedule-list wagon-list' }, rows),
      el('p', { class: 'panel__subtitle', text: `車両は建築メニュー（鉄道）のコンテナ車・タンク車・客車を、最後尾の後ろの線路に建ててつなぎます。貨物（コンテナ車・タンク車）と旅客（客車）は混ぜられません。外せるのは最後尾の空の車両だけです${stopped ? '' : '（止まっている間だけ）'}。` }),
      el('p', { class: 'panel__subtitle', text: canRunBothWays(train) ? '両端に動力車がいるので、終点で折り返して双方向に走れます。' : `動力車が先頭だけなので前にしか進めません（折り返せません）。双方向に走らせるには、最後尾の後ろの線路に${leadName}を建てると後ろ向きでつながります。` }),
      el('div', { class: 'panel__actions' }, [
        el('button', { class: `btn${train.auto ? ' is-active' : ''}`, type: 'button', onclick: () => {
          train.auto = !train.auto;
          train.route = null;
          if (train.state === 'dwell') train.state = 'run';
          this.render();
        }, text: train.auto ? '自動運転: 入' : '自動運転: 切' }),
      ]),
      el('p', { class: 'panel__subtitle', text: '貨物駅ではコンテナ車の中身とタンク車の液体をベルト・パイプで積み下ろしします（駅の「積む／降ろす」設定）。コンテナターミナルではコンテナごと受け渡します。どの駅も電気が来ていないと受け渡しできません。撤去は建築モードの撤去（X）で列車をクリック（つないだ車両も回収）。' }),
    ];
  }

  /** 幅2の列車の燃料（2026-12-05）: 蒸気は石炭など、ディーゼルは液体燃料（パック燃料を手持ちから入れられる）、電気は燃料なし */
  wideFuelSection(train) {
    const { rail, data, inventory } = this.game;
    const wide = data.config.rail.wide ?? {};
    if (train.power === 'electric') {
      return [
        el('h3', { class: 'panel__section', text: '電気' }),
        el('p', { class: `panel__subtitle${train.powerState === 'on' ? '' : ' is-warn'}`, text: `電化線路の上で、電力網につないだ駅から電気が届いているときだけ走ります（走行中 ${wide.electric?.powerMWRunning ?? 0}MW・停車中 ${wide.electric?.powerMWIdle ?? 0}MW）。いちばん速く、引く力も強い動力です。` }),
      ];
    }
    const diesel = train.power === 'diesel';
    const choices = diesel
      ? Object.entries(wide.diesel?.packs ?? {}).map(([item, fluid]) => ({ item, fluid }))
      : (wide.steam?.fuels ?? []).map((fuel) => ({ item: fuel.item }));
    const tank = diesel
      ? el('div', { class: 'machine-flow' }, [this.statBlock('燃料タンク', train.fluidFuel ? `${data.itemName(train.fluidFuel.item)} ${formatNumber(train.fluidFuel.amount, 0)} / ${wide.diesel?.tankCapacity ?? 100} m³` : `空 / ${wide.diesel?.tankCapacity ?? 100} m³`)])
      : el('div', { class: 'machine-flow' }, [this.bufferBlock('燃料', train.fuel, rail.fuelCapacity(train.fuel?.item ?? choices[0]?.item, train), train.fuel?.item ?? choices[0]?.item, this.trainFuelXfer(train))]);
    return [
      el('h3', { class: 'panel__section', text: '燃料' }),
      tank,
      el('div', { class: 'panel__actions' }, choices.map((choice) => el('button', {
        class: 'btn',
        type: 'button',
        disabled: inventory.count(choice.item) === 0 || rail.fuelSpaceFor(train, choice.item) === 0,
        onclick: () => {
          const put = rail.addFuel(train, choice.item, inventory.count(choice.item));
          inventory.remove(choice.item, put);
          this.game.hud.toast(put ? `${data.itemName(choice.item)}を${put}個入れました` : '入れられる燃料がありません', put ? 'info' : 'warn');
          this.render();
        },
        text: `${data.itemName(choice.item)}を入れる（所持 ${inventory.count(choice.item)}）`,
      }))),
      el('p', { class: `panel__subtitle${rail.hasFuel(train) ? '' : ' is-warn'}`, text: diesel
        ? `液体燃料で走ります（${wide.diesel?.fuelMW ?? 0}MW）。駅の黄色い燃料口にパイプで燃料を送っておくと、止まるたびに自動で給油します。パック燃料1つ = 1 m³。`
        : `石炭などを燃やして走ります（${wide.steam?.fuelMW ?? 0}MW。遅く、引く力が弱い）。駅の黄色い燃料口にベルトで燃料を送っておくと、止まるたびに自動で給油します。` }),
    ];
  }

  /** 列車の燃料（貨物・旅客とも）: 残り・手持ちから入れる（2026-12-03） */
  trainFuelSection(train) {
    const { rail, data, inventory } = this.game;
    const spec = data.config.rail.passenger ?? {};
    const fuels = spec.fuels ?? [];
    const shown = train.fuel?.item ?? fuels[0]?.item;
    const fuelMW = train.kind === 'passenger' ? spec.fuelMW ?? 0 : data.config.rail.fuelMW ?? 0;
    const perMinute = fuels.map((fuel) => `${data.itemName(fuel.item)} 毎分${formatNumber((fuelMW * 60) / fuel.energyMJ, 1)}個`).join('・');
    return [
      el('h3', { class: 'panel__section', text: '燃料' }),
      el('div', { class: 'machine-flow' }, [this.bufferBlock('燃料タンク', train.fuel, rail.fuelCapacity(shown), shown, this.trainFuelXfer(train))]),
      el('div', { class: 'panel__actions' }, fuels.map((fuel) => el('button', {
        class: 'btn',
        type: 'button',
        disabled: inventory.count(fuel.item) === 0 || rail.fuelSpaceFor(train, fuel.item) === 0,
        onclick: () => {
          const put = rail.addFuel(train, fuel.item, inventory.count(fuel.item));
          inventory.remove(fuel.item, put);
          this.game.hud.toast(put ? `${data.itemName(fuel.item)}を${put}個入れました` : '入れられる燃料がありません', put ? 'info' : 'warn');
          this.render();
        },
        text: `${data.itemName(fuel.item)}を入れる（所持 ${inventory.count(fuel.item)}）`,
      }))),
      el('p', { class: `panel__subtitle${rail.hasFuel(train) ? '' : ' is-warn'}`, text: `電化区間（電化線路）では電気で走り、電化されていない線路では燃料で走ります（燃料で走行中 ${fuelMW}MW: ${perMinute}）。ターミナルの燃料置き場に燃料を入れておくと、止まるたびに自動で給油します。違う種類の燃料は、タンクが空になってから入れられます。` }),
    ];
  }

  /* ---------------- ターミナル・駅（設定タブ／路線タブ） ---------------- */
  renderStopPanel(building, def, lineKind) {
    const tabs = el('div', { class: 'tabs', role: 'tablist' }, [
      ['settings', '設定'],
      ['lines', '路線'],
    ].map(([id, label]) => el('button', {
      class: `tab${this.stopTab === id ? ' is-active' : ''}`,
      type: 'button',
      role: 'tab',
      'aria-selected': this.stopTab === id ? 'true' : 'false',
      onclick: () => {
        this.stopTab = id;
        this.render();
      },
      text: label,
    })));
    const body = this.stopTab === 'lines'
      ? this.renderLinesTab(building, lineKind)
      : lineKind === 'train' ? this.renderStationSettings(building, def) : this.renderTerminalSettings(building, def);
    return [this.header(building.stationName ?? def.name, this.stopTab === 'lines' ? `${LINE_KINDS[lineKind].name}の路線: 停車する${LINE_KINDS[lineKind].stopName}の順番を決めます。最後まで行ったら最初に戻ります。` : def.description), tabs, ...body];
  }

  /** 名前を変える欄 */
  renameRow(building, label) {
    const input = el('input', { class: 'input', type: 'text', value: building.stationName, maxlength: 20, 'aria-label': label });
    return el('div', { class: 'panel__actions' }, [
      input,
      el('button', { class: 'btn', type: 'button', onclick: () => {
        building.stationName = input.value.trim() || building.stationName;
        this.render();
      }, text: `${label}を変える` }),
    ]);
  }

  renderStationSettings(building, def) {
    if (def?.gauge === 2) return this.renderWideStationSettings(building, def);
    const rail = this.game.rail;
    const stops = rail.stopCells(building).length;
    const trains = [...rail.trains.values()].filter((train) => rail.stopsOf(train).includes(building.id));
    const config = this.game.data.config.rail;
    return [
      this.renameRow(building, '駅名'),
      el('p', { class: 'panel__subtitle', text: def?.track ? 'ターミナルの線路（西側の1列）が停車位置です。両端の紫の矢印のところに線路をつなげます。' : stops ? `隣の線路 ${stops} マスが停車位置です。` : '隣に線路がありません。駅の長い辺に沿って線路を敷いてください。' }),
      el('p', { class: 'panel__subtitle', text: trains.length ? `この駅に止まる列車: ${trains.map((train) => train.name).join('、')}` : 'この駅に止まる列車はまだありません。列車を調べて、時刻表にこの駅を追加します。' }),
      ...(def?.containerSlots ? [
        ...this.slotSection(building, { relay: '載せ替え（列車 ⇔ トラック）', load: '積む（ターミナル → 貨車・コンテナトラック）', unload: '降ろす（貨車・コンテナトラック → ターミナル）' }),
        el('p', { class: 'panel__subtitle', text: '中に止まった列車の貨車と、東側（線路と反対側）に止まったコンテナトラックと、コンテナごと受け渡しします。ベルトの口は南北の端（青緑が搬入・橙が搬出）。' }),
      ] : []),
      ...(def?.fuelSlots ? this.terminalFuelSection(building, def, 'train') : []),
      ...(def?.railPower ? [
        el('h3', { class: 'panel__section', text: '電化区間への送電' }),
        el('p', { class: `panel__subtitle${building.powered ? '' : ' is-warn'}`, text: !this.game.factory.power.networkOf.has(building.id)
          ? 'この駅は電力網につながっていません。駅の外周の角や辺に電線・電柱を触れさせると、駅の線路とつながる電化線路（電化区間）に電気が届きます。電化されていない所では、列車は燃料で走ります。'
          : building.powered ? `駅の線路とつながる電化区間に電気を送っています（いま ${formatNumber(building.railDemandMW ?? 0, 0)} MW。列車1編成で走行中 ${config.powerMWRunning}MW・停車中 ${config.powerMWIdle}MW）。ふつうの線路には電気は届きません。` : '電力不足で、電化区間に電気を送れていません。列車は燃料があれば燃料で走ります。' }),
        this.powerSummary(building),
      ] : [el('p', { class: 'panel__subtitle', text: 'この駅は線路に電気を送りません。' })]),
      def?.containerSlots || def?.track ? null : el('p', { class: 'panel__subtitle', text: 'コンテナの積み下ろしは、駅の近くに置いた貨物プラットフォームで行います（プラットフォームの「積む／降ろす」設定）。' }),
    ];
  }

  /** 幅2の駅（2026-12-05）: 旅客駅・貨物駅・コンテナターミナル。どれも電気と燃料口が要る */
  renderWideStationSettings(building, def) {
    const { game } = this;
    const { data, inventory } = game;
    const rail = game.rail;
    const trains = [...rail.trains.values()].filter((train) => rail.stopsOf(train).includes(building.id));
    const wide = data.config.rail.wide ?? {};
    const modeButtons = (labels) => el('div', { class: 'panel__actions' }, ['unload', 'load'].map((mode) => el('button', {
      class: `btn${building.stationMode === mode ? ' is-active' : ''}`,
      type: 'button',
      onclick: () => { building.stationMode = mode; this.render(); },
      text: labels[mode],
    })));
    const freight = def.id === 'freight_station';
    const stock = Object.entries(building.cargoIn ?? {}).filter(([, amount]) => amount > 0);
    const steamFuels = wide.steam?.fuels ?? [];
    const capacityOf = (item) => data.stackSize(item) * (def.fuelSlots ?? 1);
    const spaceFor = (item) => (building.fuel && building.fuel.item !== item ? 0 : capacityOf(item) - (building.fuel?.amount ?? 0));
    return [
      this.renameRow(building, '駅名'),
      el('p', { class: 'panel__subtitle', text: '駅の西側の幅2の線路が停車位置です。両端の紫の矢印のところに幅2の線路をつなげます。' }),
      el('p', { class: 'panel__subtitle', text: trains.length ? `この駅に止まる列車: ${trains.map((train) => train.name).join('、')}` : 'この駅に止まる列車はまだありません。列車を調べて、時刻表にこの駅を追加します。' }),
      el('h3', { class: 'panel__section', text: '電気' }),
      el('p', { class: `panel__subtitle${building.powered ? '' : ' is-warn'}`, text: !game.factory.power.networkOf.has(building.id)
        ? `この駅は電力網につながっていません。どの駅も電気（${def.powerMW ?? 0}MW）が要ります。電気が来ていないと、積み下ろしができません。電気機関車には、駅とつながる電化線路へ電気を送ります。`
        : building.powered ? `電気が来ています（いま ${formatNumber(game.factory.powerUsageMW(building), 0)} MW）。` : '電力不足です。積み下ろしができません。' }),
      this.powerSummary(building),
      ...(freight ? [
        el('h3', { class: 'panel__section', text: '荷物の積み下ろし（ベルト・パイプ）' }),
        modeButtons({ load: '積む（駅 → 列車）', unload: '降ろす（列車 → 駅）' }),
        el('div', { class: 'machine-flow' }, [
          this.statBlock('届いた品物', stock.length ? stock.map(([item, amount]) => `${data.itemName(item)}${amount}`).join('・') : 'なし'),
          this.bufferBlock('出す品物', building.output, building.output ? data.stackSize(building.output.item) * 2 : 1, building.output?.item, this.outputXfer(building)),
          this.statBlock('液体（積む）', building.fluidIn ? `${data.itemName(building.fluidIn.item)} ${formatNumber(building.fluidIn.amount, 0)} m³` : 'なし'),
          this.statBlock('液体（降ろす）', building.fluidOut ? `${data.itemName(building.fluidOut.item)} ${formatNumber(building.fluidOut.amount, 0)} m³` : 'なし'),
        ]),
        el('p', { class: 'panel__subtitle', text: building.stationMode === 'load'
          ? '積む: 搬入口（青緑）のベルトで届いた品物を、止まったコンテナ車のコンテナに詰めます（コンテナがなければ用意します）。液体の搬入口のパイプで届いた液体はタンク車へ入れます。'
          : '降ろす: 止まったコンテナ車のコンテナの中身を搬出口（橙）のベルトへ、タンク車の液体を液体の搬出口のパイプへ出します。空になったコンテナは消えます。' }),
      ] : []),
      ...(def.containerSlots ? [
        ...this.slotSection(building, { relay: '載せ替え（列車 ⇔ トラック）', load: '積む（ターミナル → コンテナ車・トラック）', unload: '降ろす（コンテナ車・トラック → ターミナル）' }),
        el('p', { class: 'panel__subtitle', text: '止まったコンテナ車（1両にコンテナ2個）と、東側に止まったコンテナトラックと、コンテナごと受け渡します。東側にトラック用の道を敷けば、トラックの路線の停車地にもできます。液体は扱えません（タンク車は貨物駅で）。' }),
      ] : []),
      el('h3', { class: 'panel__section', text: '燃料口（止まった列車へ給油）' }),
      el('div', { class: 'machine-flow' }, [
        this.bufferBlock('石炭など（石炭機関車）', building.fuel, capacityOf(building.fuel?.item ?? steamFuels[0]?.item), building.fuel?.item ?? steamFuels[0]?.item, this.fuelXfer(building, (item) => (steamFuels.some((fuel) => fuel.item === item) ? spaceFor(item) : 0))),
        this.statBlock('液体燃料（ディーゼル）', building.fuelFluid ? `${data.itemName(building.fuelFluid.item)} ${formatNumber(building.fuelFluid.amount, 0)} / ${def.fluidCapacity ?? 200} m³` : 'なし'),
      ]),
      el('div', { class: 'panel__actions' }, steamFuels.map((fuel) => el('button', {
        class: 'btn',
        type: 'button',
        disabled: inventory.count(fuel.item) === 0 || spaceFor(fuel.item) <= 0,
        onclick: () => {
          const put = Math.min(inventory.count(fuel.item), spaceFor(fuel.item));
          if (put > 0) {
            inventory.remove(fuel.item, put);
            building.fuel = { item: fuel.item, amount: (building.fuel?.amount ?? 0) + put };
          }
          this.render();
        },
        text: `${data.itemName(fuel.item)}を入れる（所持 ${inventory.count(fuel.item)}）`,
      }))),
      el('p', { class: 'panel__subtitle', text: '黄色い燃料口のベルトに石炭などを流すと石炭機関車へ、パイプに液体燃料を流すとディーゼル機関車へ、止まるたびに自動で給油します。' }),
    ];
  }

  renderTerminalSettings(building, def) {
    const stops = this.game.vehicles.terminalStops(building).length;
    const trucks = [...this.game.vehicles.vehicles.values()].filter((vehicle) => this.game.lines.liveStops(this.game.lines.get(vehicle.lineId)).includes(building.id));
    return [
      this.renameRow(building, 'ターミナル名'),
      ...(def.fluidDock ? this.fluidDockSection(building, def) : this.cargoStoreSection(building, def)),
      ...this.terminalFuelSection(building, def),
      el('p', { class: 'panel__subtitle', text: stops ? `すぐ横のトラック用の道 ${stops} マスが停車位置です。` : 'すぐ横にトラック用の道がありません。ターミナルの横に道を敷いてください。' }),
      el('p', { class: 'panel__subtitle', text: trucks.length ? `ここに止まるトラック: ${trucks.map((vehicle) => vehicle.name).join('、')}` : 'ここに止まるトラックはまだありません。「路線」タブで路線を作り、トラックの画面でその路線を選びます。' }),
    ];
  }

  /** 液体トラックターミナルのタンクと「積む／降ろす」設定（2026-12-16） */
  fluidDockSection(building, def) {
    const { data } = this.game;
    const capacity = def.fluidCapacity ?? 1200;
    const mode = (value, text) => el('button', { class: `btn${building.platformMode === value ? ' is-active' : ''}`, type: 'button', onclick: () => { building.platformMode = value; this.render(); }, text });
    return [
      el('h3', { class: 'panel__section', text: 'タンク' }),
      el('div', { class: 'panel__actions' }, [mode('unload', '降ろす（トラック → パイプ）'), mode('load', '積む（パイプ → トラック）')]),
      el('div', { class: 'machine-flow' }, [
        this.statBlock('積む液体（入口から）', building.fluidIn ? `${data.itemName(building.fluidIn.item)} ${formatNumber(building.fluidIn.amount, 0)} / ${capacity} m³` : `空 / ${capacity} m³`),
        this.statBlock('降ろした液体（出口へ）', building.fluidOut ? `${data.itemName(building.fluidOut.item)} ${formatNumber(building.fluidOut.amount, 0)} / ${capacity} m³` : `空 / ${capacity} m³`),
      ]),
      def.ports?.some((port) => port.kind === 'fluid') ? this.fluidSummary(building) : null,
      el('p', { class: 'panel__subtitle', text: building.platformMode === 'load'
        ? '積む: 後ろの左の入口のパイプで届いた液体・気体を貯め、中の道に止まった液体輸送トラックのタンクへ入れます。トラックのタンクには1種類だけ入ります。積み込みが続いている間、自動運転のトラックは発車を待ちます。'
        : '降ろす: 中の道に止まった液体輸送トラックのタンクの中身を受け取り、後ろの右の出口のパイプへ出します。タンクがいっぱいになると、残りはトラックに載せたままです。' }),
    ];
  }

  /** トラックターミナルの荷物置き場と「積む／降ろす」設定（2026-12-05: コンテナではなく品物で出し入れ） */
  cargoStoreSection(building, def) {
    const { factory } = this.game;
    const box = factory.cargoBoxOf(building);
    const stacks = def.stacks ?? 48;
    const mode = (value, text) => el('button', { class: `btn${building.platformMode === value ? ' is-active' : ''}`, type: 'button', onclick: () => { building.platformMode = value; this.render(); }, text });
    return [
      el('h3', { class: 'panel__section', text: `荷物置き場（${box.usedStacks()} / ${stacks} スタック・合計 ${box.total()} 個）` }),
      el('div', { class: 'panel__actions' }, [mode('unload', '降ろす（トラック → ターミナル）'), mode('load', '積む（ターミナル → トラック）')]),
      this.boxGrid(`tstore-${building.id}`, building.cargoStore, stacks, { label: '荷物置き場', fullReason: () => '荷物置き場がいっぱいです' }),
      el('p', { class: 'panel__subtitle', text: building.platformMode === 'load'
        ? '積む: 搬入口（青緑）のベルトで届いた品物をここに貯め、横に止まったトラックの荷台へ積みます（コンテナトラックならコンテナに詰めます）。積み込みが続いている間、自動運転のトラックは発車を待ちます。'
        : '降ろす: 横に止まったトラックの荷台（コンテナトラックならコンテナ）の品物をここへ移し、搬出口（橙）のベルトへ出します。置き場がいっぱいになると、残りはトラックに載せたままです。' }),
    ];
  }

  /** ターミナルの燃料置き場（横に止まったトラックへ自動で給油する） */
  terminalFuelSection(building, def, who = 'truck') {
    const { data, inventory } = this.game;
    const target = who === 'passenger' || who === 'train' ? '列車' : 'トラック';
    const fuels = data.config.vehicles.truck.fuels ?? [];
    const capacityOf = (item) => data.stackSize(item) * (def.fuelSlots ?? 1);
    const spaceFor = (item) => (building.fuel && building.fuel.item !== item ? 0 : capacityOf(item) - (building.fuel?.amount ?? 0));
    const shown = building.fuel?.item ?? fuels[0]?.item;
    return [
      el('h3', { class: 'panel__section', text: `燃料置き場（${target}へ給油）` }),
      el('div', { class: 'machine-flow' }, [this.bufferBlock('燃料', building.fuel, capacityOf(shown), shown, this.fuelXfer(building, (item) => (fuels.some((fuel) => fuel.item === item) ? spaceFor(item) : 0)))]),
      el('div', { class: 'panel__actions' }, fuels.map((fuel) => el('button', {
        class: 'btn',
        type: 'button',
        disabled: inventory.count(fuel.item) === 0 || spaceFor(fuel.item) <= 0,
        onclick: () => {
          const put = Math.min(inventory.count(fuel.item), spaceFor(fuel.item));
          if (put > 0) {
            inventory.remove(fuel.item, put);
            building.fuel = { item: fuel.item, amount: (building.fuel?.amount ?? 0) + put };
          }
          this.game.hud.toast(put ? `${data.itemName(fuel.item)}を${put}個入れました` : '入れられる燃料がありません', put ? 'info' : 'warn');
          this.render();
        },
        text: `${data.itemName(fuel.item)}を入れる（所持 ${inventory.count(fuel.item)}）`,
      }))),
      el('p', { class: 'panel__subtitle', text: `横に止まった${target}に、ここから自動で給油します（${target}のタンクと同じ種類の燃料のとき）。使える燃料: ${fuels.map((fuel) => data.itemName(fuel.item)).join('・')}。黄色い矢印の燃料専用口にベルトをつなぐと、燃料置き場へ自動で入ります（燃料以外は入りません。違う種類の燃料は置き場が空になってから）。` }),
    ];
  }

  /** 路線タブ: 路線を選ぶ・作る・名前を変える・消す。停車地の並べ替え・追加・削除 */
  renderLinesTab(building, kind) {
    const game = this.game;
    const lines = game.lines;
    const info = LINE_KINDS[kind];
    const all = lines.ofKind(kind);
    let line = lines.get(this.editLine[kind]);
    if (!line || line.kind !== kind) {
      line = all.find((entry) => entry.stops.includes(building.id)) ?? all[0] ?? null;
      this.editLine[kind] = line?.id ?? null;
    }
    const picker = el('select', { class: 'select', 'aria-label': '編集する路線', onchange: () => {
      this.editLine[kind] = picker.value || null;
      this.render();
    } }, all.map((entry) => el('option', { value: entry.id, text: entry.name, selected: entry.id === line?.id })));
    const create = el('button', { class: 'btn btn--primary', type: 'button', onclick: () => {
      const made = lines.create(kind, building.id);
      this.editLine[kind] = made.id;
      game.hud.toast(`${made.name}を作りました（${building.stationName}を最初の停車地にしました）`);
      this.render();
    }, text: '新しい路線' });
    const content = [el('div', { class: 'panel__actions' }, [all.length ? picker : null, create])];
    if (!line) {
      content.push(el('p', { class: 'panel__empty', text: `まだ路線がありません。「新しい路線」で、この${info.stopName}から始まる路線を作れます。` }));
      return content;
    }

    const nameInput = el('input', { class: 'input', type: 'text', value: line.name, maxlength: 20, 'aria-label': '路線名' });
    content.push(el('div', { class: 'panel__actions' }, [
      nameInput,
      el('button', { class: 'btn', type: 'button', onclick: () => {
        line.name = nameInput.value.trim() || line.name;
        this.render();
      }, text: '路線名を変える' }),
      el('button', { class: 'btn btn--danger', type: 'button', onclick: () => {
        lines.remove(line.id);
        this.editLine[kind] = null;
        game.hud.toast(`${line.name}を消しました（走っていた車両は路線なしになります）`);
        this.render();
      }, text: '路線を消す' }),
    ]));

    const touch = () => {
      for (const runner of lines.runners(line)) {
        runner.route = null;
        runner.path = null;
      }
      this.render();
    };
    const rows = line.stops.map((id, index) => el('li', { class: `schedule-row line-stop${id === building.id ? ' is-here' : ''}${game.factory.buildings.has(id) ? '' : ' is-gone'}` }, [
      el('span', { class: 'num', text: `${index + 1}` }),
      el('span', { class: 'line-stop__name', text: `${lines.stopName(id)}${id === building.id ? '（ここ）' : ''}` }),
      el('span', { class: 'line-stop__tools' }, [
        el('button', { class: 'btn btn--sm', type: 'button', 'aria-label': '上へ', disabled: index === 0, onclick: () => { lines.move(line, index, -1); touch(); } }, [icon('arrow-up', { size: 15 })]),
        el('button', { class: 'btn btn--sm', type: 'button', 'aria-label': '下へ', disabled: index === line.stops.length - 1, onclick: () => { lines.move(line, index, 1); touch(); } }, [icon('arrow-down', { size: 15 })]),
        el('button', { class: 'btn btn--sm', type: 'button', onclick: () => { line.stops.splice(index, 1); touch(); }, text: '削除' }),
      ]),
    ]));
    content.push(el('h3', { class: 'panel__section', text: `停車する${info.stopName}（上から順に回る）` }));
    content.push(rows.length ? el('ol', { class: 'item-summary schedule-list' }, rows) : el('p', { class: 'panel__empty', text: `停車地がありません。下から${info.stopName}を追加してください。` }));

    const candidates = [...game.factory.buildings.values()].filter((entry) => {
      const entryDef = game.data.buildings.get(entry.typeId);
      // トラックの路線には、貨物ターミナル（コンテナトラックの停車場所つき）も入れられる（2026-12-03）
      return entryDef?.kind === info.stopKind || (kind === 'truck' && entryDef?.truckBay);
    });
    const add = el('select', { class: 'select', 'aria-label': `追加する${info.stopName}` }, candidates.map((entry) => el('option', { value: entry.id, text: entry.stationName, selected: entry.id === building.id })));
    content.push(el('div', { class: 'panel__actions' }, [
      el('button', { class: 'btn', type: 'button', onclick: () => { line.stops.push(building.id); touch(); }, text: `この${info.stopName}を追加` }),
      add,
      el('button', { class: 'btn', type: 'button', disabled: !candidates.length, onclick: () => {
        if (add.value) line.stops.push(add.value);
        touch();
      }, text: '選んだ所を追加' }),
    ]));
    const runners = lines.runners(line);
    content.push(el('p', { class: 'panel__subtitle', text: runners.length ? `この路線を走っている${kind === 'truck' ? 'トラック' : '列車'}: ${runners.map((runner) => runner.name).join('、')}` : `この路線を走る${kind === 'truck' ? 'トラック' : '列車'}はまだありません。${kind === 'truck' ? 'トラック' : '列車'}をクリックして、この路線を選んでください。` }));
    return content;
  }

  /** 置き場（コンテナ2個）の表示と「積む／降ろす」設定。プラットフォームとターミナルで共用 */
  slotSection(building, modeLabels) {
    const { data } = this.game;
    const slots = building.slots.map((slot, index) => {
      const items = slot ? Object.entries(slot.storage) : [];
      const total = items.reduce((sum, [, amount]) => sum + amount, 0);
      return el('li', {}, [
        el('span', { text: `置き場${index + 1}` }),
        el('span', { text: slot ? `コンテナ${slot.from ? `（${slot.from === 'train' ? '列車から → トラック待ち' : 'トラックから → 列車待ち'}）` : ''}（${items.map(([item, amount]) => `${data.itemName(item)}${amount}`).join('・')}）` : '空き' }),
        el('span', { class: 'num', text: slot ? `${total}個` : '' }),
      ]);
    });
    return [
      el('div', { class: 'panel__actions' }, [
        modeLabels.relay ? el('button', { class: `btn${building.platformMode === 'relay' ? ' is-active' : ''}`, type: 'button', onclick: () => { building.platformMode = 'relay'; this.render(); }, text: modeLabels.relay }) : null,
        el('button', { class: `btn${building.platformMode === 'unload' ? ' is-active' : ''}`, type: 'button', onclick: () => { building.platformMode = 'unload'; this.render(); }, text: modeLabels.unload }),
        el('button', { class: `btn${building.platformMode === 'load' ? ' is-active' : ''}`, type: 'button', onclick: () => { building.platformMode = 'load'; this.render(); }, text: modeLabels.load }),
      ]),
      el('ul', { class: 'item-summary wagon-list' }, slots),
      el('p', { class: 'panel__subtitle', text: building.platformMode === 'relay'
        ? '載せ替え: 列車が降ろしたコンテナはトラックへ、トラックが降ろしたコンテナは列車へ渡します。相手がまだ来ていないときは、置き場に一旦置いて待ちます。着いた乗り物は、持ってきたコンテナを置き、反対側から来たコンテナがあれば積んでいきます（置き場が埋まっていても入れ替えできます）。ベルトの口は使いません。'
        : building.platformMode === 'load'
        ? '積む: 搬入口（青緑）のベルトで届いた物を、置き場のコンテナに詰めます。コンテナがなければ自動で用意します。止まった車両が手ぶらなら、いちばん中身の多いコンテナを渡します。車両がすでにコンテナを持っていると受け渡せず、詰まります。'
        : '降ろす: 止まった車両のコンテナを空いた置き場に受け取り、搬出口（橙）のベルトへ中身を出します。空になったコンテナは自動で消えます。置き場が2つとも埋まっていると受け取れず、車両は空くまで待ちます（詰まり）。' }),
    ];
  }

  renderPlatform(building, def) {
    return [
      this.header(def.name, def.description),
      ...this.slotSection(building, { load: '積む（台 → 貨車）', unload: '降ろす（貨車 → 台）' }),
      el('p', { class: 'panel__subtitle', text: '近くの貨物駅に列車が止まっている間、すぐ横にいる貨車とコンテナをやり取りします（1回の停車で貨車1両につき1回）。' }),
    ];
  }

  /* ---------------- 計測ゲート ---------------- */
  renderGate(building, def) {
    const timing = this.game.timing;
    const config = this.game.data.config.timing;
    const course = timing.course(building.course);
    const mode = GATE_ROLES[building.gateRole]?.mode ?? 'normal';
    const select = (label, value, options, onchange) => el('label', { class: 'field' }, [
      el('span', { class: 'field__label', text: label }),
      el('select', { class: 'select', onchange: (event) => { onchange(event.target.value); this.render(); } },
        options.map(([optionValue, text]) => el('option', { value: optionValue, text, selected: String(optionValue) === String(value) }))),
    ]);
    const numbers = (n) => Array.from({ length: n }, (_, index) => [index + 1, String(index + 1)]);
    const settings = el('div', { class: 'gate-settings' }, [
      select('役割', building.gateRole, Object.entries(GATE_ROLES).map(([id, role]) => [id, role.name]), (value) => { building.gateRole = value; }),
      select('コース番号', building.course, numbers(config.maxCourses), (value) => { building.course = Number(value); }),
      building.gateRole === 'checkpoint' ? select('通る順番', building.order, numbers(9), (value) => { building.order = Number(value); }) : null,
      building.gateRole === 'lap' ? select('周回数', course.laps, numbers(20), (value) => { course.laps = Number(value); }) : null,
    ]);
    const content = [this.header(def.name, def.description), settings];

    if (mode === 'normal') {
      const stats = timing.tripStats(building.course);
      content.push(el('h3', { class: 'panel__section', text: `コース${building.course} の移動時間（出発ゲート → 到着ゲート）` }));
      if (!stats) {
        content.push(el('p', { class: 'panel__empty', text: 'まだ記録がありません。同じコース番号で「出発」と「到着」のゲートを置き、車両でくぐってください。' }));
      } else {
        content.push(
          el('div', { class: 'machine-flow' }, [
            this.statBlock('前回', formatTime(stats.last)),
            this.statBlock('平均', formatTime(stats.average)),
            this.statBlock('最速', formatTime(stats.best)),
            this.statBlock('輸送効率', `${formatNumber(stats.itemsPerMinute, 1)} 個/分`),
          ]),
          el('p', { class: 'panel__subtitle', text: `計測 ${stats.count} 回。輸送効率は、積んだコンテナの中身の個数 ÷ 移動時間。` }),
          el('table', { class: 'data-table' }, [
            el('thead', {}, [el('tr', {}, ['車両', '回数', '平均', '最速'].map((text) => el('th', { text })))]),
            el('tbody', {}, stats.vehicles.map((entry) => el('tr', {}, [entry.name, entry.count, formatTime(entry.average), formatTime(entry.best)].map((text) => el('td', { text: String(text) }))))),
          ]),
        );
      }
      const routes = timing.allCourseStats().filter((entry) => entry.stats);
      if (routes.length > 1) {
        content.push(
          el('h3', { class: 'panel__section', text: 'ルートごとの比較' }),
          el('table', { class: 'data-table' }, [
            el('thead', {}, [el('tr', {}, ['コース', '回数', '平均', '最速', '輸送効率'].map((text) => el('th', { text })))]),
            el('tbody', {}, routes.map(({ number, stats: route }) => el('tr', { class: number === building.course ? 'is-current' : '' }, [`コース${number}`, route.count, formatTime(route.average), formatTime(route.best), `${formatNumber(route.itemsPerMinute, 1)}個/分`].map((text) => el('td', { text: String(text) }))))),
          ]),
        );
      }
    } else {
      const checkpoints = timing.checkpointsOf(building.course);
      const gates = [...this.game.factory.buildings.values()].filter((entry) => entry.course === building.course && entry.gateRole);
      const startGate = gates.find((entry) => entry.gateRole === 'lap');
      content.push(
        el('h3', { class: 'panel__section', text: `コース${building.course} のレース` }),
        el('p', { class: 'panel__subtitle', text: `スタート/ゴール: ${startGate ? `(${startGate.x}, ${startGate.z})` : '未設置'}・チェックポイント ${checkpoints} 個・${course.laps} 周` }),
        el('div', { class: 'machine-flow' }, [
          this.statBlock('ベストラップ', formatTime(course.bestLap)),
          this.statBlock('ベストタイム', formatTime(course.races.length ? Math.min(...course.races.map((race) => race.total)) : null)),
          this.statBlock('完走', `${course.races.length} 回`),
        ]),
      );
      const last = course.races[course.races.length - 1];
      if (last) {
        content.push(
          el('p', { class: 'panel__subtitle', text: `前回（${last.vehicleName}）: 合計 ${formatTime(last.total)}` }),
          el('table', { class: 'data-table' }, [
            el('thead', {}, [el('tr', {}, ['周', '周回タイム', '差（ベスト比）'].map((text) => el('th', { text })))]),
            el('tbody', {}, last.laps.map((lap, index) => el('tr', { class: lap === last.best ? 'is-current' : '' }, [`${index + 1}`, formatTime(lap), lap === last.best ? 'ベスト' : `+${(lap - last.best).toFixed(2)}`].map((text) => el('td', { text }))))),
          ]),
        );
        const ranking = [...course.races].sort((a, b) => a.total - b.total).slice(0, 5);
        content.push(
          el('h3', { class: 'panel__section', text: 'ベスト5' }),
          el('table', { class: 'data-table' }, [
            el('tbody', {}, ranking.map((race, index) => el('tr', {}, [`${index + 1}位`, race.vehicleName, formatTime(race.total), `ベストラップ ${formatTime(race.best)}`].map((text) => el('td', { text }))))),
          ]),
        );
      } else {
        content.push(el('p', { class: 'panel__empty', text: '「スタート/ゴール」のゲートをくぐるとレース開始。チェックポイントを番号順に通って戻ると1周です。' }));
      }
    }
    content.push(el('div', { class: 'panel__actions' }, [
      el('button', { class: 'btn', type: 'button', onclick: () => {
        course.trips = [];
        course.races = [];
        course.bestLap = null;
        this.render();
      }, text: `コース${building.course}の記録を消す` }),
    ]));
    return content;
  }

  /* ---------------- 液体 ---------------- */
  /** 設備の液体口につながっているパイプの様子 */
  fluidSummary(building) {
    const { data, factory } = this.game;
    const list = factory.fluids.networksOf(building);
    if (!list.length) return el('p', { class: 'power-line is-off', text: '液体口（青）にパイプがつながっていません。' });
    return el('ul', { class: 'item-summary' }, list.map(({ port, network }) => el('li', {}, [
      el('span', { text: port.io === 'in' ? '搬入' : port.io === 'out' ? '排出' : '出入り' }),
      el('span', { text: `${network.fluid ? data.itemName(network.fluid) : '空'}・${formatNumber(network.amount, 1)} / ${network.capacity} m³・流量 毎分${formatNumber(network.flow * 60, 0)}m³${network.reachable ? '' : '・高すぎて届かない'}` }),
      el('span', { class: 'num', text: `揚程${formatNumber(network.head, 0)}` }),
    ])));
  }

  renderPipe(building, def) {
    const { data, factory } = this.game;
    const info = factory.fluids.cellInfo(building);
    if (!info) return [this.header(def.name, def.description)];
    return [
      this.header(def.name, `高さ ${building.y ?? 0}・毎分最大 ${def.fluidPerMinute} m³`),
      el('div', { class: 'machine-flow' }, [
        this.statBlock('液体の種類', info.fluid ? data.itemName(info.fluid) : '空'),
        this.statBlock('このブロックの保有量', `${formatNumber(info.amount, 2)} m³`),
        this.statBlock('圧力（あと何段上げられるか）', `${formatNumber(info.pressure, 0)} 段`),
        this.statBlock('流速', `${Math.round(info.speed * 100)}%`),
        this.statBlock('輸送量', `毎分 ${formatNumber(info.flow * 60, 0)} m³`),
        this.statBlock('接続', `パイプ ${info.connections} 方向・設備 ${info.machines}`),
      ]),
      el('p', { class: 'panel__subtitle', text: `このパイプの液体ネットワーク: ${info.cells} ブロック・${formatNumber(info.networkAmount, 1)} / ${info.networkCapacity} m³。流速は「実際に流れている量 ÷ パイプの最大輸送量」。パイプが満たされているほど多く流れます。${info.reachable ? '' : '揚程より高い搬入口には届きません。ポンプを置いてください。'}` }),
    ];
  }

  renderPump(building, def) {
    const { factory } = this.game;
    const list = factory.fluids.networksOf(building);
    return [
      this.header(def.name, def.description),
      el('div', { class: 'machine-flow' }, [
        this.statBlock('送る量', `毎分 ${formatNumber((building.running ? building.pumped ?? 0 : 0) * 60, 0)} / ${def.fluidPerMinute} m³`),
        this.statBlock('押し上げる高さ', `${this.game.data.config.fluids.pumpHead} 段`),
        this.statBlock('入口・出口', `${list.some((entry) => entry.port.io === 'in') ? '入口○' : '入口×'}・${list.some((entry) => entry.port.io === 'out') ? '出口○' : '出口×'}`),
      ]),
      this.fluidSummary(building),
      this.powerSummary(building),
    ];
  }

  renderTank(building, def) {
    const { data } = this.game;
    const store = building.fluidStore ?? { item: null, amount: 0 };
    return [
      this.header(def.name, def.description),
      el('div', { class: 'machine-flow' }, [
        this.statBlock('中身', store.item ? data.itemName(store.item) : '空'),
        this.statBlock('量', `${formatNumber(store.amount, 1)} / ${def.fluidCapacity} m³`),
      ]),
      this.fluidSummary(building),
      el('div', { class: 'panel__actions' }, [
        el('button', { class: 'btn', type: 'button', disabled: !store.amount, onclick: () => {
          building.fluidStore = { item: null, amount: 0 };
          this.render();
        }, text: '中身を捨てる' }),
      ]),
    ];
  }

  renderFluidExtractor(building, def) {
    const { data, factory } = this.game;
    const node = factory.extractorSource(building, def);
    return [
      this.header(def.name, `${def.placement === 'water_surface' ? '池・湖の水面' : `${data.itemName(node?.resource)}の源`}・${PURITY_NAMES[node?.purity ?? 'normal']}`),
      el('div', { class: 'machine-flow' }, [
        this.statBlock('くみ上げ量', `毎分 ${formatNumber(factory.extractorFluidPerMinute(building), 0)} m³`),
        this.statBlock('クロック・電力', `${Math.round(building.clockSpeed * 100)}%・${formatNumber(factory.powerUsageMW(building), 1)}MW`),
        this.bufferBlock('排出口（m³）', roundBuffer(building.fluidOut), def.fluidCapacity ?? 50, node?.resource),
      ]),
      this.fluidSummary(building),
      this.powerSummary(building),
    ];
  }

  /* ---------------- 倉庫・コンテナ ---------------- */
  renderStorage(building, def) {
    const { data, inventory, factory } = this.game;
    const box = storageOf(factory, building);
    const used = box.usedStacks();
    // 落とし物ボックス: 取り出したらピッケル・斧を装備し直し、空になったら箱を消して閉じる
    const afterTake = () => {
      if (def.deathCrate && this.game.deathCrates.afterTake(building)) {
        this.game.hud.toast('落とし物をすべて回収しました', 'good');
        this.close();
        return;
      }
      this.render();
    };
    // スタック単位で出し入れする（枠のアイコンをドラッグ、または押して選んで移動先を押す）
    const filterReason = (item) => (def.filterable && building.filter?.length && !building.filter.includes(item) ? '保管対象ではないアイテムです' : '倉庫がいっぱいです');
    const grid = this.boxGrid(`box-${building.id}`, building.storage, def.stacks, {
      label: def.name,
      canPut: !def.deathCrate && !def.takeOnly,
      afterTake: def.deathCrate ? () => setTimeout(afterTake, 0) : null,
      fullReason: filterReason,
    });
    const rows = Object.keys(building.storage);

    const subtitle = `${def.takeOnly ? '' : `${used} / ${def.stacks} スタック使用・`}合計 ${box.total()} 個${def.takeOnly ? '・取り出し専用' : def.manualOnly ? '・手動のみ' : ''}`;
    const content = [
      this.header(def.name, def.description),
      el('p', { class: 'panel__subtitle', text: subtitle }),
      grid,
      rows.length ? null : el('p', { class: 'panel__empty', text: def.deathCrate || def.takeOnly ? '空です。' : '空です。下の持ち物からアイコンをドラッグして入れられます。' }),
      el('div', { class: 'panel__actions' }, [
        rows.length > 1 ? this.sortButton(building.storage, '倉庫を整理') : null,
        el('button', { class: 'btn', type: 'button', disabled: rows.length === 0, onclick: () => {
          let full = false;
          for (const [item, amount] of Object.entries(building.storage)) {
            const moved = inventory.add(item, amount);
            box.remove(item, moved);
            if (moved < amount) full = true;
          }
          if (full) this.game.hud.toast('持ち物に入りきらない分は倉庫に残しました', 'warn');
          afterTake();
        }, text: '全部取り出す' }),
      ]),
    ];
    if (def.filterable) {
      const options = [...data.items.values()].filter((item) => data.stackSize(item.id) > 0 && !building.filter.includes(item.id));
      const select = el('select', { class: 'select', 'aria-label': '保管対象に追加するアイテム' },
        options.map((item) => el('option', { value: item.id, text: item.name })));
      content.push(
        el('h3', { class: 'panel__section', text: '仕分けの設定' }),
        el('div', { class: 'panel__actions' }, [
          el('button', {
            class: `btn${building.passThrough ? ' is-active' : ''}`,
            type: 'button',
            onclick: () => { building.passThrough = !building.passThrough; this.render(); },
            text: building.passThrough ? '通過: する（搬出口から送り出す）' : '通過: しない（貯めるだけ）',
          }),
        ]),
        el('p', { class: 'panel__subtitle', text: building.filter.length ? '保管対象（これ以外はベルトから受け取りません）' : '保管対象: すべて（下で追加すると、そのアイテムだけ受け取ります）' }),
        el('div', { class: 'chip-row' }, building.filter.map((item) => el('button', {
          class: 'btn btn--sm btn--chip',
          type: 'button',
          title: '保管対象から外す',
          onclick: () => { building.filter = building.filter.filter((entry) => entry !== item); this.render(); },
        }, [itemIcon(data, item, 'sm'), el('span', { text: `${data.itemName(item)} ×` })]))),
        el('div', { class: 'panel__actions' }, [
          select,
          el('button', { class: 'btn', type: 'button', disabled: !options.length, onclick: () => {
            if (select.value && !building.filter.includes(select.value)) building.filter.push(select.value);
            this.render();
          }, text: '保管対象に追加' }),
        ]),
      );
    }
    if (def.kind === 'container') {
      content.push(el('p', { class: 'panel__subtitle', text: `撤去（建築モードの X）すると中身ごと回収して持ち運びます。持ち運び中: ${factory.carriedContainers.length} 個。トラック・列車への積み込みは輸送機関から行います。` }));
    }
    return content;
  }

  /* ---------------- ガンスミス台（1.0.0 仕様 7.6、2026-12-23 作り直し） ---------------- */
  /**
   * 「製作」が最初の画面。種類ごとのタブで選んで手作りする。
   * 「カスタマイズ」はタブではなく別のボタンで開く。倉庫と同じ画面で、銃とアタッチメントを枠へドラッグして付ける。
   */
  renderGunsmith(building, def) {
    return this.gunsmithCustom ? this.renderGunCustom(building, def) : this.renderGunCraft(def);
  }

  /** 製作: 武器の種類のタブと、その中の小分け（黒色火薬 = 武器種、ほかの銃 = 製造国、アタッチメント = 部位） */
  renderGunCraft(def) {
    const { data, gunCraft } = this.game;
    const groups = gunCraftGroups(data, gunCraft.recipes());
    this.gunCraftSub ??= {}; // タブごとに、最後に開いた小分けを覚える
    const tab = GUN_CRAFT_TABS.find(([id]) => id === this.gunCraftTab && groups.has(id)) ?? GUN_CRAFT_TABS.find(([id]) => groups.has(id));
    const tabId = tab?.[0];
    const subs = groups.get(tabId) ?? new Map();
    const names = [...subs.keys()];
    const sub = names.includes(this.gunCraftSub[tabId]) ? this.gunCraftSub[tabId] : names[0];
    const recipes = subs.get(sub) ?? [];
    // 見えていない物が選ばれたままにならないように、開いた小分けに無ければ選択を外す
    const show = (nextTab, nextSub) => {
      this.gunCraftTab = nextTab;
      if (nextSub) this.gunCraftSub[nextTab] = nextSub;
      const list = groups.get(nextTab);
      const shown = list.get(this.gunCraftSub[nextTab]) ?? [...list.values()][0];
      if (!shown.some((recipe) => recipe.id === gunCraft.selectedId)) gunCraft.select(null);
      this.render();
    };
    const tabs = el('div', { class: 'tabs gunsmith__tabs', role: 'tablist', 'aria-label': '武器の種類' }, GUN_CRAFT_TABS.filter(([id]) => groups.has(id)).map(([id, label]) => el('button', {
      class: `tab${id === tabId ? ' is-active' : ''}`,
      type: 'button',
      role: 'tab',
      'aria-selected': String(id === tabId),
      onclick: () => show(id),
    }, label)));
    const subLabel = tabId === 'black' ? '武器種' : tabId === 'attachment' ? '部位' : '製造国';
    const subRow = names.length && names[0] ? el('div', { class: 'gunsmith__subs', role: 'group', 'aria-label': subLabel }, [
      el('span', { class: 'gunsmith__subs-label', text: subLabel }),
      ...names.map((name) => el('button', {
        class: `btn gunsmith__sub${name === sub ? ' is-active' : ''}`,
        type: 'button',
        'aria-pressed': String(name === sub),
        onclick: () => show(tabId, name),
      }, name)),
    ]) : null;
    const locked = tabId === 'attachment' ? gunCraft.lockedRecipes().sort((x, y) => x.phase - y.phase) : [];
    return [
      this.header(def.name, '銃・アタッチメント・弾薬を手作りします。作った銃は弾0で出来上がります。'),
      el('div', { class: 'gunsmith__switch gunsmith__switch--craft' }, [
        el('button', { class: 'btn', type: 'button', onclick: () => { this.gunsmithCustom = true; gunCraft.setHolding(false); this.render(); } }, [icon('settings', { size: 20 }), 'カスタマイズする']),
      ]),
      tabs,
      subRow,
      locked.length ? el('p', { class: 'panel__subtitle', text: `まだ作れない物が${locked.length}種あります（フェーズを進めると解放。次は${data.itemName(locked[0].outputs[0].item)}がフェーズ${locked[0].phase}で解放）。` }) : null,
      this.renderCraftBench(gunCraft),
      ...this.renderWorkbench(gunCraft, recipes, 'craft-grid--wide'),
    ];
  }

  /** カスタマイズ: 銃の枠と部位の枠。下の持ち物からドラッグ（または選んで置く）で入れ、逆へ動かすと外れる */
  renderGunCustom(building, def) {
    const { data, gunsmith, inventory } = this.game;
    const gunId = building.benchGun ?? null;
    const count = gunId ? gunsmith.count(gunId) : 0;
    const limit = gunId ? gunsmith.limit(gunId) : 0;

    const cell = (key, endpoint, title, note, options = {}) => el('div', { class: `gunsmith__cell${options.off ? ' is-off' : ''}` }, [
      el('span', { class: 'gunsmith__cell-title', text: title }),
      this.transfer.slot(key, endpoint, { className: `gunsmith__slot${options.off ? ' is-off' : ''}`, label: `${title}: ${note}`, text: ' ' }),
      el('span', { class: 'gunsmith__cell-note', text: note }),
    ]);
    const gunCell = cell('gunsmith:gun', this.gunEndpoint(building), '銃', gunId ? data.itemName(gunId) : 'ここに銃を入れる');
    const partCells = ATTACHMENT_SLOTS.map((slot) => {
      const id = gunId ? gunsmith.installed(gunId, slot.id)[0] : null;
      const off = Boolean(gunId) && gunsmith.slotCount(gunId, slot.id) <= 0;
      return cell(`gunsmith:${slot.id}`, this.attachmentEndpoint(building, slot), slot.name, id ? data.itemName(id) : off ? '元からスコープ' : slot.effect, { off });
    });
    const effects = gunId ? Object.values(gunsmith.loadout(gunId)).flat().map((id) => {
      const text = attachmentText(data.items.get(id).attachment) || data.items.get(id).note;
      return text ? el('li', { text: `${data.itemName(id)}: ${text}` }) : null;
    }).filter(Boolean) : [];

    return [
      this.header(`${def.name}: カスタマイズ`, '持ち物から銃を入れ、付けたいアタッチメントを部位の枠へ入れます。持ち物へ戻すと外れます。'),
      el('div', { class: 'gunsmith__switch' }, [
        el('button', { class: 'btn', type: 'button', onclick: () => { this.gunsmithCustom = false; this.render(); } }, [icon('hammer', { size: 20 }), '製作に戻る']),
        el('button', {
          class: 'btn',
          type: 'button',
          disabled: !gunId,
          onclick: () => {
            if (inventory.add(gunId, 1) < 1) this.game.hud.toast('持ち物がいっぱいです', 'warn');
            else {
              building.benchGun = null;
              this.game.audio?.play('click');
            }
            this.render();
          },
        }, [icon('log-out', { size: 20 }), '銃を取り出す']),
      ]),
      el('div', { class: `gunsmith${gunId ? '' : ' is-empty'}` }, [
        el('div', { class: 'gunsmith__bench' }, [
          el('div', { class: 'gunsmith__cells' }, [gunCell, ...partCells]),
          gunId ? el('p', { class: `gunsmith__limit${count >= limit ? ' is-full' : ''}`, text: `アタッチメント ${count} / ${limit}個${count >= limit ? '（これ以上は付けられません）' : ''}` }) : null,
          effects.length ? el('ul', { class: 'gunsmith__effects' }, effects) : null,
        ]),
        gunId ? this.gunStats(gunId) : null,
      ]),
    ];
  }

  /**
   * 銃の枠。別の銃を入れると、前の銃は持ち物へ戻る。
   * アタッチメントを銃に重ねたときも、合う部位へ付ける。
   */
  gunEndpoint(building) {
    const { data, gunsmith, inventory } = this.game;
    const partOf = (item) => {
      const slot = ATTACHMENT_SLOTS.find((entry) => entry.id === data.items.get(item)?.attachment?.slot);
      return slot ? this.attachmentEndpoint(building, slot) : null;
    };
    return {
      group: 'gunsmith',
      single: true,
      get: () => (building.benchGun ? { item: building.benchGun, amount: 1 } : null),
      space: (item) => (gunsmith.isGun(item) ? Number(item !== building.benchGun) : partOf(item)?.space(item) ?? 0),
      put: (item) => {
        if (!gunsmith.isGun(item)) return partOf(item).put(item);
        const before = building.benchGun;
        if (before && inventory.add(before, 1) < 1) {
          this.game.hud.toast('持ち物がいっぱいで、前の銃を戻せません', 'warn');
          return 0;
        }
        building.benchGun = item;
        return 1;
      },
      take: () => {
        building.benchGun = null;
        return 1;
      },
      fullReason: (item) => (gunsmith.isGun(item) ? 'その銃はもう入っています' : partOf(item)?.fullReason(item) ?? 'カスタマイズできる銃ではありません'),
    };
  }

  /** 部位の枠。付いている物の上に入れると付け替えになり、前の物は持ち物へ戻る */
  attachmentEndpoint(building, slot) {
    const { data, gunsmith, inventory } = this.game;
    const installed = () => (building.benchGun ? gunsmith.installed(building.benchGun, slot.id)[0] ?? null : null);
    const check = (item) => {
      const attachment = data.items.get(item)?.attachment;
      if (!attachment) return { ok: false, reason: 'ここにはアタッチメントを入れます' };
      if (!building.benchGun) return { ok: false, reason: '先に銃を入れてください' };
      if (attachment.slot !== slot.id) return { ok: false, reason: `${data.itemName(item)}は「${ATTACHMENT_SLOTS.find((entry) => entry.id === attachment.slot)?.name}」の枠に付きます` };
      return gunsmith.check(building.benchGun, item);
    };
    return {
      group: 'gunsmith',
      single: true,
      get: () => (installed() ? { item: installed(), amount: 1 } : null),
      space: (item) => Number(check(item).ok),
      put: (item) => {
        const before = installed();
        if (before && inventory.add(before, 1) < 1) {
          this.game.hud.toast('持ち物がいっぱいで、前のアタッチメントを戻せません', 'warn');
          return 0;
        }
        return Number(gunsmith.attach(building.benchGun, item).ok);
      },
      take: (item) => Number(gunsmith.detach(building.benchGun, slot.id, item)),
      fullReason: (item) => check(item).reason,
    };
  }

  /** 銃の性能の一覧（元 → 今） */
  gunStats(gunId) {
    const { data, gunsmith } = this.game;
    // 性能（元 → 今）
    const base = data.items.get(gunId).equip;
    const plain = gunsmith.apply(gunId, base, {});
    const now = gunsmith.apply(gunId, base);
    const row = (label, a, b, unit = '', better = 'up', digits = 0) => {
      const fa = formatNumber(a, digits);
      const fb = formatNumber(b, digits);
      const diff = Math.abs(b - a) < 1e-6 ? '' : (b > a) === (better === 'up') ? 'is-better' : 'is-worse';
      return el('div', { class: 'gunsmith__stat' }, [
        el('span', { class: 'gunsmith__stat-label', text: label }),
        el('span', { class: `gunsmith__stat-value ${diff}`, text: fa === fb ? `${fb}${unit}` : `${fa} → ${fb}${unit}` }),
      ]);
    };
    const text = (label, value) => el('div', { class: 'gunsmith__stat' }, [el('span', { class: 'gunsmith__stat-label', text: label }), el('span', { class: 'gunsmith__stat-value', text: value })]);
    // 射撃モードはローマ数字（総合仕様）: Ⅰ 単発・Ⅱ バースト・Ⅲ フルオート
    const MODE = { auto: 'Ⅲ フルオート', burst: `Ⅱ バースト（${base.burst ?? 3}発）`, single: 'Ⅰ 単発' };
    const STYLE = {
      mag: 'マガジン交換', mag_ak: 'マガジン交換（AK式）', bolt_mag: 'ボルト＋マガジン', tube_pump: 'ポンプ＋1発ずつ', tube_semi: '1発ずつ', break: '中折れ（2発）',
      cylinder: 'スイングアウト（1発ずつ）', gate: 'ローディングゲート（1発ずつ）', clip: 'クリップ装填', belt: 'ベルト給弾', lever: 'レバーアクション（1発ずつ）', single: '単発装填',
    };
    const reloadTime = (e) => (e.reloadSeconds ?? ((e.openSeconds ?? 0) + (e.perRoundSeconds ?? 0) * e.magazine + (e.closeSeconds ?? 0)));
    return el('div', { class: 'gunsmith__stats' }, [
      el('h3', { class: 'panel__section', text: '性能' }),
      text('年式', base.year ? `${base.year}年${base.blackPowder ? '・黒色火薬' : ''}` : '—'),
      text('射撃モード', MODE[base.fireMode] ?? 'Ⅰ 単発'),
      row(`ダメージ${base.pellets ? `×${base.pellets}` : ''}`, base.damage, now.damage),
      row('レート', base.rpm ?? 60 / base.cooldownSeconds, now.rpm ?? 60 / now.cooldownSeconds, '発/分'),
      row('反動（縦）', plain.recoil.vertical, now.recoil.vertical, '', 'down', 2),
      row('反動（横）', plain.recoil.horizontal, now.recoil.horizontal, '', 'down', 1),
      row('腰撃ちのばらつき', plain.spreadHip, now.spreadHip, '°', 'down', 1),
      row('構えたときのばらつき', plain.spreadAds, now.spreadAds, '°', 'down', 2),
      row('構える速さ', 100, Math.round(now.aimSpeed * 100), '%'),
      row('射程', plain.range ?? 0, now.range ?? 0, 'マス'),
      row('気づかれる距離', plain.noticeRange, now.noticeRange, 'マス', 'down'),
      row('マガジン', plain.magazine, now.magazine, '発'),
      text('装填', STYLE[base.reloadStyle] ?? ''),
      row('装填時間（空から）', reloadTime(plain), reloadTime(now), '秒', 'down', 1),
      text('弾', data.itemName(base.ammo)),
      text('覗く', now.zoom ? `${data.itemName(now.sightId)}（×${now.zoom}）` : base.builtInScope ? `元から付いたスコープ（×${base.builtInScope}）` : 'サイトなし（銃の照準・×1.25）'),
      base.gunClass === 'sniper' ? text('覗いたまま撃つ', now.scopeFire ? 'できる' : 'できない（エルゴノミクスの部品で可）') : null,
    ]);
  }

  /* ---------------- 分岐機・合流機 ---------------- */
  renderSplitter(building, def) {
    const { data } = this.game;
    const isSplitter = def.kind === 'splitter';
    const names = isSplitter ? ['正面', '左', '右'] : ['背面', '左', '右'];
    const content = [
      this.header(def.name, def.description),
      el('p', { class: 'panel__subtitle', text: building.buffer ? `通過中: ${data.itemName(building.buffer)}` : '通過中のアイテムはありません。' }),
    ];
    if (def.smart) {
      const items = [...data.items.values()].filter((item) => !['fluid', 'equipment', 'attachment'].includes(item.category));
      const rows = names.map((name, slot) => el('label', { class: 'field', for: `filt-${building.id}-${slot}` }, [
        el('span', { class: 'field__label', text: `出口（${name}）` }),
        el('select', {
          class: 'select',
          id: `filt-${building.id}-${slot}`,
          onchange: (event) => {
            building.filters = [...(building.filters ?? ['any', 'any', 'any'])];
            building.filters[slot] = event.target.value;
          },
        }, [
          ['any', 'すべて'], ['other', 'ほかに指定のない品物'], ['overflow', 'あふれた分'], ['none', '使わない'],
          ...items.map((item) => [item.id, item.name]),
        ].map(([value, text]) => el('option', { value, selected: (building.filters?.[slot] ?? 'any') === value, text }))),
      ]));
      content.push(el('p', { class: 'panel__subtitle', text: '出口ごとに通す品物を決めます。指定した品物の出口 → 「すべて」→「あふれた分」の順に送ります。' }), ...rows);
    } else if (def.priority) {
      const rows = names.map((name, slot) => el('label', { class: 'field', for: `prio-${building.id}-${slot}` }, [
        el('span', { class: 'field__label', text: `${isSplitter ? '出口' : '入口'}（${name}）` }),
        el('select', {
          class: 'select',
          id: `prio-${building.id}-${slot}`,
          onchange: (event) => {
            building.priorities = [...(building.priorities ?? [1, 2, 3])];
            building.priorities[slot] = Number(event.target.value);
          },
        }, [1, 2, 3, 0].map((value) => el('option', { value, selected: (building.priorities?.[slot] ?? slot + 1) === value, text: value === 0 ? '使わない' : `優先 ${value}` }))),
      ]));
      content.push(el('p', { class: 'panel__subtitle', text: isSplitter ? '数字が小さい出口から先に送ります。送り先が詰まっていれば次の出口へ。' : '数字が小さい入口から先に取り込みます。' }), ...rows);
    } else {
      content.push(el('p', { class: 'panel__subtitle', text: isSplitter ? 'つながっている出口へ順番に（均等に）送ります。' : 'つながっている入口から順番に取り込みます。' }));
    }
    return content;
  }

  takeButton(building) {
    return el('button', {
      class: 'btn',
      type: 'button',
      disabled: !building.output,
      onclick: () => {
        const moved = this.game.factory.takeOutput(building);
        if (moved === 0) this.game.hud.toast('持ち物がいっぱいです', 'warn');
        this.render();
      },
      text: building.output ? `${this.game.data.itemName(building.output.item)}を取り出す（${building.output.amount}）` : '取り出すものがありません',
    });
  }

  statBlock(label, value) {
    return el('div', { class: 'buffer' }, [el('span', { class: 'buffer__label', text: label }), el('span', { class: 'buffer__value', text: value })]);
  }

  bufferBlock(label, buffer, capacity, placeholderItem, xfer = null) {
    const itemId = buffer?.item ?? placeholderItem;
    return el('div', { class: 'buffer' }, [
      el('span', { class: 'buffer__label', text: label }),
      el('div', { class: 'buffer__content' }, [
        xfer ? this.transfer.slot(xfer.key, xfer.endpoint, { placeholder: itemId, label: `${label}: ${buffer?.amount >= 1 ? `${this.game.data.itemName(buffer.item)} ${Math.floor(buffer.amount)}個` : '空'}`, text: '', className: 'xfer-slot--buffer' })
          : itemId ? itemIcon(this.game.data, itemId) : el('span', { class: 'item-icon item-icon--empty' }),
        el('span', { class: 'buffer__value', dataset: { live: 'buffer' }, text: `${buffer?.amount ?? 0} / ${capacity}` }),
      ]),
    ]);
  }

  /** 設備の排出口（取り出しだけ） */
  outputXfer(building) {
    const key = `out-${building.id}`;
    return { key, endpoint: bufferSlot(key, () => building.output, (value) => { building.output = value; }) };
  }

  /** 加工設備の材料の置き場（材料ごと） */
  inputXfer(building, item) {
    const factory = this.game.factory;
    const key = `in-${building.id}-${item}`;
    return {
      key,
      endpoint: bufferSlot(key,
        () => ((building.inputs?.[item] ?? 0) >= 1 ? { item, amount: building.inputs[item] } : null),
        (value) => { building.inputs ??= {}; building.inputs[item] = value?.amount ?? 0; },
        (other) => (other === item ? factory.inputCapacity(building, item) - (building.inputs?.[item] ?? 0) : 0)),
    };
  }

  /** 設備の燃料置き場（発電機・ターミナル・駅） */
  fuelXfer(building, spaceOf) {
    const key = `fuel-${building.id}`;
    return { key, endpoint: bufferSlot(key, () => building.fuel, (value) => { building.fuel = value; }, spaceOf) };
  }

  /** 列車の燃料タンク */
  trainFuelXfer(train) {
    const rail = this.game.rail;
    const key = `tfuel-${train.id}`;
    return { key, endpoint: bufferSlot(key, () => train.fuel, (value) => { train.fuel = value; }, (item) => rail.fuelSpaceFor(train, item)) };
  }

  progressBar(building) {
    const fill = el('div', { class: 'progress__fill' });
    const label = el('span', { class: 'progress__label' });
    const bar = el('div', { class: 'progress', dataset: { live: 'progress', building: building.id } }, [fill, label]);
    this.updateProgress(bar, building);
    return bar;
  }

  updateProgress(bar, building) {
    const fill = bar.firstElementChild;
    const label = bar.lastElementChild;
    fill.style.width = `${Math.min(1, building.progress) * 100}%`;
    const text = building.starting ? `起動中…（${Math.ceil(building.startupTicks / 60)}秒）` : building.running ? '稼働中' : building.blockReason === 'input' ? '停止中（材料待ち）' : building.blockReason === 'full' ? '停止中（出口が満杯）' : '停止中';
    if (label.textContent !== text) label.textContent = text;
    bar.classList.toggle('is-running', building.running);
  }

  /* ---------------- Hub ---------------- */
  renderHub() {
    const tabs = el('div', { class: 'tabs', role: 'tablist' }, [
      ['deliver', '納品'],
      ['cloud', '保管'],
      ['workbench', 'クラフトテーブル'],
      ['power', '発電所'],
      ['shop', 'ショップ'],
    ].filter(([id]) => id !== 'power' || this.game.hub.growthStage >= 1) // 発電所はチュートリアル 0-1 の後に届く（仕様5.2）
      .map(([id, label]) => el('button', {
      class: `tab${this.hubTab === id ? ' is-active' : ''}`,
      type: 'button',
      role: 'tab',
      'aria-selected': this.hubTab === id ? 'true' : 'false',
      onclick: () => {
        this.hubTab = id;
        this.render();
      },
      text: label,
    })));
    const subtitles = {
      deliver: '作業を選んで、ロケットの横の倉庫へ納品。揃ったら打ち上げ。',
      cloud: 'Hub のスタック倉庫（クラウドストレージ）。アイコンをドラッグして出し入れ。Hub を移設しても中身は失われません。',
      workbench: '手作り。製作ボタンを押している間だけ進む（短押しで連続製作）。数字は今の素材で出来上がる個数。作業台は Hub にしかありません。',
      power: 'Hub 内蔵の発電所（バイオマス発電機と同じ。木材で最大30MW）。背面の接続口に電柱から電線をつなぐと、通常の電力ネットワークに送電します。',
      shop: `チケットで品物と交換します。チケットは軌道エレベーターの便とランダムタスクでもらえます（所持 ${this.game.hub.tickets}枚）。`,
    };
    if (this.hubTab === 'power' && this.game.hub.growthStage < 1) this.hubTab = 'deliver';
    const header = this.header('Hub', subtitles[this.hubTab]);
    let body;
    if (this.hubTab === 'deliver') body = [...this.renderDelivery(), this.renderRandomTask()].filter(Boolean);
    else if (this.hubTab === 'cloud') body = this.renderCloud();
    else if (this.hubTab === 'workbench') body = this.renderWorkbench();
    else if (this.hubTab === 'shop') body = this.renderShop();
    else body = this.renderGenerator(this.game.hubBuilding);
    // 作業台の進捗バーと製作ボタンはタブの上に出す
    const bench = this.hubTab === 'workbench' ? this.renderCraftBench(this.game.handcraft) : null;
    return [header, bench, tabs, ...body];
  }

  /* ---------------- Hub: ショップ（チケット） ---------------- */
  renderShop() {
    const { hub, data } = this.game;
    if (!hub.shop.length) return [el('p', { class: 'panel__empty', text: '品物がありません。' })];
    const tiles = hub.shop.map((entry) => {
      const first = entry.items[0];
      const label = entry.items.map((give) => `${data.itemName(give.item)}×${give.amount}`).join('＋');
      const affordable = hub.tickets >= entry.price;
      return el('li', {}, [el('button', {
        class: `craft-tile shop-tile${affordable ? '' : ' is-short'}`,
        type: 'button',
        title: `${label}（チケット${entry.price}枚）`,
        'aria-label': `${label}（チケット${entry.price}枚）`,
        disabled: !affordable,
        onclick: () => {
          const result = hub.buy(entry.id);
          if (result.ok) this.game.audio?.play('shopBuy');
          this.game.hud.toast(result.ok ? `${label} と交換しました` : result.reason, result.ok ? 'good' : 'warn');
          this.render();
        },
      }, [
        itemIcon(data, first.item),
        first.amount > 1 ? el('span', { class: 'craft-tile__amount', text: `×${first.amount}` }) : null,
        el('span', { class: 'craft-tile__count shop-tile__price' }, [icon('ticket', { size: 12 }), String(entry.price)]),
        el('span', { class: 'craft-tile__name', text: label }),
      ])]);
    });
    return [
      el('p', { class: 'shop-tickets' }, [icon('ticket', { size: 18 }), el('span', { text: `チケット ${hub.tickets}枚` })]),
      el('p', { class: 'save-note', text: `品揃えはゲーム内${hub.shopConfig.rotateDays}日ごとに変わります。次の品替えまであと${hub.shopDaysLeft}日。` }),
      el('ul', { class: 'craft-grid' }, tiles),
    ];
  }

  /* ---------------- Hub: 保管（クラウドストレージ） ---------------- */
  renderCloud() {
    const { factory } = this.game;
    const cloud = factory.cloud;
    const grid = this.boxGrid('cloud', factory.cloudCounts, cloud.stacks, { label: 'Hub の保管', className: 'slot-grid--cloud' });
    return [
      el('p', { class: 'panel__subtitle', text: `保管 ${cloud.usedStacks()} / ${cloud.stacks} スタック${factory.features.has('cloud_storage') ? '・インターネット解放済み（どこからでも出し入れできます）' : ''}` }),
      grid,
      Object.keys(factory.cloudCounts).length > 1 ? el('div', { class: 'panel__actions' }, [this.sortButton(factory.cloudCounts, '保管を整理')]) : null,
      Object.keys(factory.cloudCounts).length ? null : el('p', { class: 'panel__empty', text: 'まだ何も保管していません。下の持ち物からアイコンをドラッグして入れられます。' }),
    ];
  }

  /* ---------------- クラウド管理端末（見るだけ、2026-12-16） ---------------- */
  renderCloudTerminal(def) {
    const { factory, data } = this.game;
    const cloud = factory.cloud;
    const entries = Object.entries(factory.cloudCounts).filter(([, amount]) => amount > 0).sort((a, b) => data.itemName(a[0]).localeCompare(data.itemName(b[0]), 'ja'));
    const list = entries.map(([item, amount]) => el('li', {}, [itemIcon(data, item, 'sm'), el('span', { text: data.itemName(item) }), el('span', { class: 'num', text: amount })]));
    return [
      this.header(def.name, def.description),
      el('div', { class: 'machine-flow' }, [
        this.statBlock('使っている枠', `${cloud.usedStacks()} / ${cloud.stacks} スタック`),
        this.statBlock('種類', `${entries.length} 種類`),
      ]),
      list.length ? el('ul', { class: 'item-summary' }, list) : el('p', { class: 'panel__empty', text: 'クラウドは空です。クラウド投入口にベルトで品物を送ると入ります。' }),
      el('p', { class: 'panel__subtitle', text: '建てるとき、持ち物で足りない素材はクラウドから自動で使われます。ここから取り出すことはできません。' }),
    ];
  }

  /* ---------------- 拠点端末（2026-12-16） ---------------- */
  renderBaseTerminal(building, def) {
    const areas = this.game.areas;
    const town = areas?.towns?.find((entry) => entry.terminalId === building.id);
    const radius = this.game.data.config.baseTerminal?.townRadius ?? 40;
    const counts = town?.personality?.counts ?? {};
    const label = { production: '生産', logistics: '物流', power: '電力', farm: '農業', living: '住まい' };
    return [
      this.header(def.name, `この端末の周り半径${radius}マスが町です。`),
      el('div', { class: 'machine-flow' }, [
        this.statBlock('町', town?.hasStation ? '駅のある町' : '町'),
        this.statBlock('拠点AIの性格', town?.personality?.name ?? '計算中'),
        this.statBlock('町の中の家', `${town?.houses ?? 0} 軒`),
      ]),
      el('ul', { class: 'item-summary' }, Object.entries(label).map(([id, name]) => el('li', {}, [el('span', { text: `${name}の施設` }), el('span', { class: 'num', text: counts[id] ?? 0 })]))),
      el('p', { class: 'panel__subtitle', text: '拠点AIの性格は、町の中の施設でいちばん多い種類で自動で決まります。セリフはまだありません。' }),
    ];
  }

  /* ---------------- クラウド送受信機 ---------------- */
  renderCloudIo(building, def) {
    const { factory, data } = this.game;
    const content = [this.header(def.name, def.description)];
    if (def.cloudIo === 'out') {
      const items = [...new Set([...Object.keys(factory.cloudCounts), ...(building.cloudItem ? [building.cloudItem] : [])])].sort();
      const select = el('select', {
        class: 'select',
        onchange: (event) => {
          building.cloudItem = event.target.value || null;
          this.render();
        },
      }, [el('option', { value: '', text: '（取り出すアイテムを選択）' }), ...items.map((item) => el('option', { value: item, text: `${data.itemName(item)}（保管 ${factory.cloudCounts[item] ?? 0}）`, selected: item === building.cloudItem }))]);
      content.push(el('label', { class: 'field' }, [el('span', { text: '取り出すアイテム' }), select]));
      content.push(el('p', { class: 'panel__subtitle', text: building.cloudItem ? `クラウドから ${data.itemName(building.cloudItem)} をベルトへ送り出します。` : 'アイテムを選ぶと搬出を始めます。' }));
    } else {
      content.push(el('p', { class: 'panel__subtitle', text: `ベルトで届いたアイテムをクラウドストレージへ送ります（保管 ${factory.cloud.usedStacks()} / ${factory.cloud.stacks} スタック）。` }));
    }
    content.push(this.powerSummary(building));
    return content;
  }

  /* ---------------- Hub: 作業台 ---------------- */
  /**
   * 作業台の上部: 選んだレシピ・ハンマー数で区切った進捗バー・製作ボタン（長押し）
   * マウス/タッチは押している間だけ、Space・右クリック・コントローラーのAは押しっぱなしの切り替え。
   */
  renderCraftBench(handcraft) {
    const { data } = this.game;
    this.benchCraft = handcraft;
    const recipe = handcraft.selected;
    const hammers = recipe?.handcraftHammers ?? 1;
    const craftable = recipe ? handcraft.craftableCount(recipe) : 0;
    const output = recipe?.outputs[0];

    const info = recipe
      ? el('div', { class: 'craft-bench__item' }, [
        itemIcon(data, output.item),
        el('div', { class: 'craft-bench__text' }, [
          el('span', { class: 'craft-bench__name', text: `${data.itemName(output.item)}×${output.amount}` }),
          el('span', { class: 'craft-bench__meta', text: `${recipe.inputs.map((entry) => `${data.itemName(entry.item)}×${entry.amount}`).join(' + ')}・あと${craftable * output.amount}個できる` }),
        ]),
      ])
      : el('div', { class: 'craft-bench__item' }, [el('span', { class: 'craft-bench__meta', text: '下から作るものを選んでください。' })]);

    const segments = Array.from({ length: hammers }, () => el('span', { class: 'craft-bench__seg' }, [el('span', { class: 'craft-bench__seg-fill' })]));
    const bar = el('div', { class: 'craft-bench__bar', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': String(hammers) }, [
      el('div', { class: 'craft-bench__segs' }, segments),
      el('span', { class: 'craft-bench__label', text: '' }),
    ]);

    let keyToggleAt = 0;
    const button = el('button', {
      class: 'craft-bench__button',
      type: 'button',
      disabled: !handcraft.canCraft,
      'aria-label': '製作（長押し・短く押すと連続製作）',
      onpointerdown: (event) => {
        if (event.button !== 0 && event.button !== 2) return;
        event.preventDefault();
        if (event.button === 2) {
          handcraft.toggleHolding();
          return;
        }
        this.benchPointer = event.pointerId;
        handcraft.pressStart(event.timeStamp);
      },
      oncontextmenu: (event) => event.preventDefault(),
      onkeydown: (event) => {
        if (event.code === 'Space' || event.code === 'Enter') keyToggleAt = performance.now();
      },
      // キーボード・コントローラーの決定（detail=0）は押しっぱなしの切り替え。Space は main.js 側で扱うので二重にしない
      onclick: (event) => {
        if (event.detail !== 0 || performance.now() - keyToggleAt < 400) return;
        handcraft.toggleHolding();
      },
    }, [icon('hammer', { size: 22 }), el('span', { class: 'craft-bench__button-text', text: '製作' }), el('span', { class: 'craft-bench__hint' }, ['長押し', el('span', { class: 'craft-bench__key kb-only', text: '・Space' }), padHint(['X', 'RT'], null, 'craft-bench__pad')])]);

    const bench = el('div', { class: 'craft-bench', dataset: { live: 'craft-bench' } }, [info, bar, button]);
    this.updateCraftBench(bench, handcraft);
    return bench;
  }

  /** 毎フレーム: 進捗バーと製作ボタンの見た目だけ更新 */
  updateCraftBench(bench, handcraft) {
    const recipe = handcraft.selected;
    const hammers = recipe?.handcraftHammers ?? 1;
    const done = handcraft.progress * hammers;
    const segs = bench.querySelectorAll('.craft-bench__seg-fill');
    segs.forEach((fill, index) => {
      const ratio = Math.max(0, Math.min(1, done - index));
      fill.style.transform = `scaleX(${ratio})`;
    });
    const running = handcraft.holding && !handcraft.paused;
    bench.classList.toggle('is-running', running);
    bench.classList.toggle('is-hot', running && handcraft.holdSeconds > this.game.data.config.handcraft.hotSeconds);
    const meta = bench.querySelector('.craft-bench__meta');
    if (recipe && meta) {
      const metaText = `${recipe.inputs.map((entry) => `${this.game.data.itemName(entry.item)}×${entry.amount}`).join(' + ')}・あと${handcraft.craftableCount(recipe) * recipe.outputs[0].amount}個できる`;
      if (meta.textContent !== metaText) meta.textContent = metaText;
    }
    const label = bench.querySelector('.craft-bench__label');
    const text = !recipe ? '' : handcraft.blockedReason ?? (running ? `工程 ${Math.min(hammers, Math.floor(done) + 1)} / ${hammers}` : `${handcraft.durationOf(recipe)}秒（${hammers}工程）`);
    if (label.textContent !== text) label.textContent = text;
    const button = bench.querySelector('.craft-bench__button');
    button.classList.toggle('is-holding', handcraft.holding);
    button.setAttribute('aria-pressed', handcraft.holding ? 'true' : 'false');
    if (button.disabled === handcraft.canCraft) button.disabled = !handcraft.canCraft;
    // レシピのグリッドの「あと何回作れるか」も毎フレーム合わせる（製作中は一覧を作り直さないため。2026-12-04 不具合修正）
    const tiles = this.panel?.querySelectorAll('.craft-tile[data-recipe]') ?? [];
    const byId = tiles.length ? new Map(handcraft.recipes().map((entry) => [entry.id, entry])) : null;
    for (const tile of tiles) {
      const tileRecipe = byId.get(tile.dataset.recipe);
      if (!tileRecipe) continue;
      const craftable = handcraft.craftableCount(tileRecipe);
      const makes = craftable * tileRecipe.outputs[0].amount;
      const countText = makes > 999 ? '999+' : String(makes);
      const count = tile.querySelector('.craft-tile__count');
      if (count && count.textContent !== countText) {
        count.textContent = countText;
        tile.classList.toggle('is-short', craftable < 1);
        tile.setAttribute('aria-label', tile.getAttribute('aria-label').replace(/あと\d+個できる/, `あと${makes}個できる`));
        tile.title = tile.title.replace(/あと\d+個できる/, `あと${makes}個できる`);
      }
    }
  }

  /**
   * 作業台のレシピ一覧（タップで選ぶ）。2026-12-04 ユーザー「作業台なんてリストである理由ないし」→
   * アイコンの並ぶグリッドに変更。材料・ハンマー数は選んだあと上の製作欄に出る（長押し・ホバーでも見える）。
   */
  /** @param {string} [className] 枠の並べ方を変えるクラス */
  renderWorkbench(handcraft = this.game.handcraft, recipes = handcraft.recipes(), className = '') {
    const { data } = this.game;
    const tiles = recipes.map((recipe) => {
      const craftable = handcraft.craftableCount(recipe);
      const inputs = recipe.inputs.map((entry) => `${data.itemName(entry.item)}×${entry.amount}`).join(' + ');
      const output = recipe.outputs[0];
      const selected = handcraft.selectedId === recipe.id;
      const name = data.itemName(output.item);
      return el('li', {}, [el('button', {
        class: `craft-tile${selected ? ' is-selected' : ''}${craftable < 1 ? ' is-short' : ''}`,
        type: 'button',
        dataset: { recipe: recipe.id },
        title: `${name}×${output.amount}\n${inputs}\n${recipe.handcraftHammers}工程・あと${craftable * output.amount}個できる`,
        'aria-label': `${name}×${output.amount}（${inputs}・あと${craftable * output.amount}個できる）`,
        'aria-pressed': selected ? 'true' : 'false',
        onclick: () => {
          handcraft.select(recipe.id);
        },
      }, [
        itemIcon(data, output.item),
        output.amount > 1 ? el('span', { class: 'craft-tile__amount', text: `×${output.amount}` }) : null,
        el('span', { class: 'craft-tile__count', text: craftable * output.amount > 999 ? '999+' : String(craftable * output.amount) }),
        el('span', { class: 'craft-tile__name', text: name }),
      ])]);
    });
    return [el('ul', { class: `craft-grid${className ? ` ${className}` : ''}` }, tiles)];
  }

  /* ---------------- Hub: 納品 ---------------- */
  renderDelivery() {
    const { hub, data, inventory } = this.game;
    const content = [];
    // 作業の選択: フェーズのタブと、番号1・2・3…＋□が横に並ぶ形（1.0.0 仕様 3.10）
    const phases = hub.inTutorial ? [] : hub.phases.filter((phase) => hub.phaseOpen(phase));
    if (!hub.inTutorial && phases.length) {
      const current = hub.currentTask;
      if (!this.deliverPhase || !phases.some((phase) => phase.id === this.deliverPhase)) {
        const fallback = phases.find((phase) => phase.steps.some((step) => !hub.isDone(step.id))) ?? phases[phases.length - 1];
        this.deliverPhase = current?.phaseId ?? fallback.id;
      }
      const phase = phases.find((entry) => entry.id === this.deliverPhase);
      content.push(el('div', { class: 'phase-tabs', role: 'tablist', 'aria-label': 'フェーズ' }, phases.map((entry) => {
        const done = entry.steps.every((step) => hub.isDone(step.id));
        return el('button', {
          class: `phase-tab${entry.id === phase.id ? ' is-active' : ''}${done ? ' is-done' : ''}`,
          type: 'button',
          role: 'tab',
          'aria-selected': entry.id === phase.id ? 'true' : 'false',
          onclick: () => { this.deliverPhase = entry.id; this.deliverPick = null; this.render(); },
        }, [el('span', { class: 'phase-tab__num', text: String(entry.number) }), el('span', { class: 'phase-tab__name', text: entry.name })]);
      })));
      if (!this.deliverPick || !phase.steps.some((step) => step.id === this.deliverPick)) {
        this.deliverPick = (current?.phaseId === phase.id ? current.id : null) ?? phase.steps.find((step) => !hub.isDone(step.id))?.id ?? phase.steps[0].id;
      }
      content.push(el('div', { class: 'step-picker', role: 'listbox', 'aria-label': '作業の番号' }, phase.steps.map((step, index) => {
        const done = hub.isDone(step.id);
        const flying = hub.shuttle?.taskId === step.id || hub.launch?.taskId === step.id;
        const active = hub.selectedId === step.id && !done && !flying;
        const locked = !done && !flying && hub.missingRequires(step).length > 0;
        return el('button', {
          class: `step-box${this.deliverPick === step.id ? ' is-picked' : ''}${done ? ' is-done' : ''}${active ? ' is-active' : ''}${flying ? ' is-flying' : ''}${locked ? ' is-locked' : ''}`,
          type: 'button',
          role: 'option',
          'aria-selected': this.deliverPick === step.id ? 'true' : 'false',
          title: `${step.stage} ${step.title}${locked ? '（まだ選べません）' : ''}`,
          onclick: () => { this.deliverPick = step.id; this.render(); },
        }, [el('span', { class: 'step-box__num', text: step.stage.split('-')[1] ?? String(index + 1) }), el('span', { class: 'step-box__mark' }, [done ? icon('check', { size: 14 }) : flying ? icon('rocket', { size: 14 }) : locked ? icon('lock', { size: 12 }) : null])]);
      })));
    }

    const picked = hub.inTutorial ? hub.currentTask : hub.taskById(this.deliverPick ?? hub.selectedId);
    if (!picked) {
      content.push(el('p', { class: 'panel__empty', text: hub.allDone ? '用意したフェーズの納品はすべて完了しました。軌道エレベーターでチケットを集めましょう。' : '作業を選んでください。' }));
      return content;
    }
    const isSelected = hub.selectedId === picked.id;
    const done = hub.isDone(picked.id);
    const flying = hub.shuttle?.taskId === picked.id || hub.launch?.taskId === picked.id;
    const rows = [];
    for (const requirement of picked.requirements) {
      const delivered = done || flying ? requirement.amount : isSelected ? hub.delivered[requirement.item] ?? 0 : 0;
      const ratio = Math.min(1, delivered / requirement.amount);
      rows.push(el('li', { class: `req-tile${delivered >= requirement.amount ? ' is-done' : ''}`, title: `${data.itemName(requirement.item)} 納品 ${delivered} / ${requirement.amount}・所持 ${inventory.count(requirement.item)}` }, [
        itemIcon(data, requirement.item),
        el('span', { class: 'req-tile__count', text: `${delivered}/${requirement.amount}` }),
        el('span', { class: 'req-tile__name', text: data.itemName(requirement.item) }),
        el('span', { class: 'req-tile__bar' }, [el('span', { class: 'req-tile__fill', style: `transform: scaleX(${ratio})` })]),
        el('span', { class: 'req-tile__have', text: `所持 ${inventory.count(requirement.item)}` }),
      ]));
    }
    const unlockNames = (picked.unlocks ?? []).map((id) => data.buildings.get(id)?.name).filter(Boolean);
    const featureNames = (picked.features ?? []).map((id) => FEATURE_NAMES[id] ?? id);
    const indexText = picked.tutorial ? `フェーズ0（チュートリアル） ${picked.stage}` : `フェーズ${picked.phaseNumber}「${picked.phaseName}」 ${picked.stage}${picked.learn ? `・学ぶこと: ${picked.learn}` : ''}`;
    content.push(
      el('div', { class: 'task-head' }, [
        el('span', { class: 'task-head__index', text: indexText }),
        el('h3', { class: 'task-head__title', text: picked.title }),
      ]),
      picked.description ? el('p', { class: 'panel__subtitle', text: picked.description }) : null,
      picked.hint ? el('p', { class: 'task-hint', text: `ヒント: ${picked.hint}` }) : null,
      el('ul', { class: 'req-grid' }, rows),
      unlockNames.length || featureNames.length ? el('p', { class: 'unlock-line', text: `納品して完了すると解放: ${[...unlockNames, ...featureNames].join('、')}` }) : null,
    );
    const missing = done || flying ? [] : hub.missingRequires(picked);

    const actions = el('div', { class: 'panel__actions' });
    if (done) {
      actions.append(el('p', { class: 'panel__subtitle', text: 'この作業は完了しています。' }));
      if (picked.final) actions.append(el('button', { class: 'btn', type: 'button', onclick: () => this.open('ending'), text: 'エンディングを見る' }));
    } else if (flying) {
      actions.append(el('p', { class: 'shuttle-line', dataset: { live: 'shuttle' }, text: hub.launch ? '打ち上げ中…' : `シャトル往復中… 帰還まで${hub.shuttleSecondsLeft}秒（この間に次の作業を選べます）` }));
    } else if (!isSelected && missing.length) {
      actions.append(el('p', { class: 'panel__subtitle step-locked', text: `先に ${missing.map((step) => `${step.stage}「${step.title}」`).join('、')} を終えると選べます（そこで解放される設備を使う作業です）。` }));
    } else if (!isSelected) {
      const busy = Object.values(hub.delivered).some((amount) => amount > 0);
      actions.append(el('button', {
        class: 'btn btn--primary',
        type: 'button',
        disabled: Boolean(hub.launch),
        onclick: () => {
          if (hub.select(picked.id)) {
            this.game.hud.toast(`「${picked.title}」を開始しました`, 'good');
          }
          this.render();
        },
        text: busy ? 'この作業に切り替える（倉庫の中身は持ち物へ戻ります）' : 'この作業を開始',
      }));
    } else {
      const state = hub.state;
      const canDeliver = state === 'active' && picked.requirements.some((req) => hub.remainingFor(req) > 0 && inventory.count(req.item) > 0);
      if (state === 'active') {
        actions.append(el('button', {
          class: 'btn btn--primary',
          type: 'button',
          disabled: !canDeliver,
          onclick: () => {
            const moved = hub.deliver();
            if (moved.length) {
              this.game.hud.toast(moved.map((entry) => `${data.itemName(entry.item)}×${entry.amount}`).join('、') + ' を倉庫に入れました', 'good');
              this.close(); // 入れたら画面を閉じて、倉庫・ロケットを見られるようにする（2026-12-09 ユーザー）
            }
          },
          text: canDeliver ? '持ち物から倉庫へ入れる' : '入れられるアイテムがありません',
        }));
      }
      if (state === 'ready' || state === 'launching') {
        actions.append(el('button', {
          class: 'launch-button launch-button--panel',
          type: 'button',
          disabled: !hub.canLaunch,
          onclick: () => { if (hub.pressLaunch()) this.close(); },
        }, [icon('rocket', { size: 28 }), el('span', { class: 'launch-button__text', text: hub.launch ? '打ち上げ中…' : hub.shuttle ? `シャトル帰還待ち（${hub.shuttleSecondsLeft}秒）` : '打ち上げ' })]));
      }
    }
    content.push(actions);
    if (hub.inTutorial) {
      content.push(el('div', { class: 'panel__actions' }, [el('button', { class: 'btn', type: 'button', onclick: (event) => {
        const button = event.currentTarget;
        if (button.dataset.armed !== 'true') {
          button.dataset.armed = 'true';
          button.textContent = `もう一度押すと、フェーズ0の${hub.tutorial.length}段階を完了扱いにして一括解放します`;
          return;
        }
        const result = hub.skipTutorial();
        const list = (counts) => Object.entries(counts ?? {}).map(([item, amount]) => `${data.itemName(item)}×${amount}`).join('・');
        let text = 'チュートリアルをスキップしました（設備を一括解放）';
        if (result && Object.keys(result.granted).length) text += `。建設用に ${list(result.granted)} を受け取りました`;
        if (result && Object.keys(result.toCloud).length) text += `。持ち物に入りきらない ${list(result.toCloud)} はHubの保管へ`;
        if (result && Object.keys(result.lost).length) text += `。入りきらず ${list(result.lost)} は受け取れませんでした`;
        this.game.hud.toast(text, 'good');
        this.game.hud.renderBuildPalette();
        this.render();
      }, text: 'チュートリアルをスキップ' })]));
    }
    return content;
  }

  /* ---------------- ランダムタスク（2026-12-16。チュートリアル後、Hub の納品の下に1件） ---------------- */
  /** 三次元チャレンジ端末: 段階の一覧・自動生成・進行中の様子・称号 */
  renderChallenge(building, def) {
    const challenge = this.game.hub.challenge;
    const { data } = this.game;
    const seconds = challenge.config.seconds ?? 60;
    const content = [this.header(def.name, def.description)];
    const start = (spec) => {
      const result = challenge.start(building, spec);
      if (!result?.ok) this.game.hud.toast(result?.reason ?? '始められません', 'warn');
      this.render();
    };
    const active = challenge.active;
    if (active) {
      const own = active.terminalId === building.id;
      content.push(el('section', { class: 'random-task', 'aria-label': '進行中のチャレンジ' }, [
        el('div', { class: 'random-task__head' }, [
          el('h3', { class: 'random-task__title', text: `進行中: ${active.name}` }),
          el('span', { class: 'random-task__meta', text: own ? `クリアでチケット${active.tickets}枚` : '別の端末で進行中です' }),
        ]),
        el('p', { class: 'panel__subtitle', 'data-live': 'challenge', text: this.challengeStatus() }),
        el('p', { class: 'panel__subtitle', text: `運ぶ品物: ${active.items.map((item) => data.itemName(item)).join('・')}。直近${seconds}秒の速さが目標以上になればクリアです。` }),
        el('div', { class: 'panel__actions' }, [el('button', { class: 'btn', type: 'button', onclick: () => { challenge.end('チャレンジをやめました'); this.render(); }, text: 'やめる（排出口と投入口をしまう）' })]),
      ]));
    }
    content.push(el('h3', { class: 'panel__section', text: '段階' }));
    content.push(el('p', { class: 'panel__subtitle', text: `始めると、このエリア（${def.area}×${def.area}）の中に排出口と投入口が出ます。排出口から出る品物をベルトで投入口へ運び、直近${seconds}秒の速さを目標以上にしてください。挑戦中はエリアを撤去できません。クリアすると、エリアの中に置いた物は全部片付き、素材と中身は端末の横の取り出し箱に入ります。初回クリアでチケットと称号、2回目からはチケット${challenge.config.repeatTickets ?? 1}枚。` }));
    content.push(el('ul', { class: 'challenge-list' }, challenge.stages.map((stage) => {
      const times = challenge.cleared[stage.id] ?? 0;
      const fits = def.area >= stage.area;
      return el('li', { class: `challenge-list__row${times ? ' is-done' : ''}` }, [
        el('div', { class: 'challenge-list__text' }, [
          el('strong', { text: stage.name }),
          el('span', { text: `${stage.description} 目標 ${stage.target}個/分・${times ? `クリア${times}回（次はチケット${challenge.config.repeatTickets ?? 1}枚）` : `初回チケット${stage.tickets}枚・称号「${stage.title}」`}` }),
        ]),
        el('button', { class: 'btn', type: 'button', disabled: !fits, onclick: () => start({ stage: stage.id }), text: !fits ? `${stage.area}×${stage.area}から` : active ? '切り替える' : '始める' }),
      ]);
    })));
    content.push(el('h3', { class: 'panel__section', text: `自動生成（これまで${challenge.randomCleared}回クリア）` }));
    content.push(el('div', { class: 'panel__actions challenge-levels' }, [1, 2, 3, 4, 5].map((level) => el('button', { class: 'btn', type: 'button', disabled: def.area < challenge.areaForLevel(level), title: `レベル${level}: クリアでチケット${level}枚`, onclick: () => start({ level }), text: def.area < challenge.areaForLevel(level) ? `レベル${level}（${challenge.areaForLevel(level)}×${challenge.areaForLevel(level)}から）` : `レベル${level}` }))));
    content.push(el('h3', { class: 'panel__section', text: '称号' }));
    content.push(el('p', { class: 'panel__subtitle', text: challenge.titles.length ? challenge.titles.map((title) => `「${title}」`).join(' ') : 'まだありません' }));
    return content;
  }

  challengeStatus() {
    const challenge = this.game.hub.challenge;
    const active = challenge.active;
    if (!active) return '';
    const seconds = challenge.config.seconds ?? 60;
    const elapsed = challenge.elapsedSeconds;
    return `今の速さ ${challenge.rate} / 目標 ${active.target} 個/分・${elapsed < seconds ? `計測中 ${elapsed}/${seconds}秒` : (challenge.rate >= active.target ? 'クリア！' : '目標に届いていません')}`;
  }

  renderRandomTask() {
    const { hub, data, inventory } = this.game;
    const tasks = hub.randomTask;
    const task = tasks.current;
    if (!task) return null;
    const have = inventory.count(task.item);
    const ratio = Math.min(1, tasks.delivered / task.amount);
    const canDeliver = tasks.remaining > 0 && have > 0;
    return el('section', { class: 'random-task', 'aria-label': 'ランダムタスク' }, [
      el('div', { class: 'random-task__head' }, [
        el('h3', { class: 'random-task__title', text: 'ランダムタスク' }),
        el('span', { class: 'random-task__meta', text: `納品するとチケット${task.tickets}枚（所持 ${hub.tickets}枚・これまで${tasks.completed}件）` }),
      ]),
      el('ul', { class: 'req-grid' }, [el('li', { class: `req-tile${tasks.remaining === 0 ? ' is-done' : ''}`, title: `${data.itemName(task.item)} 納品 ${tasks.delivered} / ${task.amount}・所持 ${have}` }, [
        itemIcon(data, task.item),
        el('span', { class: 'req-tile__count', text: `${tasks.delivered}/${task.amount}` }),
        el('span', { class: 'req-tile__name', text: data.itemName(task.item) }),
        el('span', { class: 'req-tile__bar' }, [el('span', { class: 'req-tile__fill', style: `transform: scaleX(${ratio})` })]),
        el('span', { class: 'req-tile__have', text: `所持 ${have}` }),
      ])]),
      el('div', { class: 'panel__actions' }, [
        el('button', {
          class: 'btn btn--primary',
          type: 'button',
          disabled: !canDeliver,
          onclick: () => {
            const moved = tasks.deliver();
            if (moved > 0 && tasks.current?.serial === task.serial) this.game.hud.toast(`${data.itemName(task.item)}×${moved} を納品しました`, 'good');
          },
          text: canDeliver ? '持ち物から納品する' : '納品できるアイテムがありません',
        }),
        el('button', {
          class: 'btn',
          type: 'button',
          disabled: !tasks.canReroll,
          title: '別のタスクに引き直します（無料・30秒に1回）。入れていた分は持ち物へ戻ります',
          onclick: () => tasks.reroll(),
          text: tasks.canReroll ? '引き直す' : `引き直しまで${tasks.rerollSecondsLeft}秒`,
        }),
      ]),
    ]);
  }

  /* ---------------- 軌道エレベーター（ランダム納品のエンドコンテンツ） ---------------- */
  renderElevator() {
    const { hub, data, inventory } = this.game;
    const elevator = hub.elevator;
    const order = elevator.currentOrder;
    const content = [];
    if (!order) return [...content, el('p', { class: 'panel__empty', text: '納品の候補がありません。' })];
    const shipping = elevator.state === 'shuttle';
    const rows = order.requirements.map((requirement) => {
      const delivered = shipping ? requirement.amount : elevator.delivered[requirement.item] ?? 0;
      return el('li', { class: delivered >= requirement.amount ? 'is-done' : '' }, [
        itemIcon(data, requirement.item),
        el('span', { class: 'req__name', text: data.itemName(requirement.item) }),
        el('span', { class: 'req__count', text: `納品 ${delivered} / ${requirement.amount}` }),
        el('span', { class: 'req__have', text: `所持 ${inventory.count(requirement.item)}` }),
      ]);
    });
    const canDeliver = !shipping && order.requirements.some((req) => elevator.remainingFor(req) > 0 && inventory.count(req.item) > 0);
    const actions = el('div', { class: 'panel__actions' });
    if (shipping) {
      actions.append(el('p', { class: 'shuttle-line', text: `シャトル往復中… 残り${elevator.shuttleSecondsLeft}秒（帰還すると次の便の要求が出ます）` }));
    } else {
      actions.append(el('button', {
        class: 'btn btn--primary',
        type: 'button',
        disabled: !canDeliver,
        onclick: () => {
          const moved = elevator.deliver();
          if (moved.length) this.game.hud.toast(moved.map((entry) => `${data.itemName(entry.item)}×${entry.amount}`).join('、') + ' を納品しました', 'good');
        },
        text: canDeliver ? '持ち物から納品する' : '納品できるアイテムがありません',
      }));
    }
    const totals = Object.entries(elevator.totals);
    content.push(
      el('div', { class: 'task-head' }, [
        el('span', { class: 'task-head__index', text: `ランダム納品・送るとチケット${elevator.ticketsFor(order)}枚（所持 ${hub.tickets}枚）` }),
        el('h3', { class: 'task-head__title', text: `第${order.number}便` }),
      ]),
      el('ul', { class: 'req-list' }, rows),
      actions,
      totals.length ? el('details', { class: 'history' }, [
        el('summary', { text: `これまでに送った便: ${elevator.shipped}` }),
        el('ul', {}, totals.map(([item, amount]) => el('li', { text: `${data.itemName(item)} ${amount}` }))),
      ]) : null,
    );
    return content;
  }

  /* ---------------- オプション（2026-12-03 ユーザー指示） ---------------- */
  /**
   * PC は Esc、コントローラーは ≡（メニュー）、スマホは右上の歯車ボタンで開く。
   * タブ: 設定（カメラ感度・音量・表示）／操作設定（スマホのUI配置・キーボード・コントローラーの割り当て）／操作説明／Mod
   */
  renderOptions() {
    const game = this.game;
    // タイトル画面から開いたとき（2026-12-05）は Mod を出さない（Mod はゲームのデータを読み込むときに効く）
    const fromTitle = Boolean(game.isTitleHost);
    if (fromTitle && this.optionsTab === 'mods') this.optionsTab = 'settings';
    const tabDefs = [['settings', '設定'], ['controls', '操作設定'], ['help', '操作説明'], ['debug', 'デバッグ'], ...(fromTitle ? [] : [['mods', 'Mod']])];
    const tabs = el('div', { class: 'tabs options-tabs', role: 'tablist' }, tabDefs.map(([id, label]) => el('button', {
      class: `tab${this.optionsTab === id ? ' is-active' : ''}`,
      type: 'button',
      role: 'tab',
      'aria-selected': this.optionsTab === id ? 'true' : 'false',
      onclick: () => {
        if (this.optionsTab === id) return;
        this.stopBindingCapture();
        this.optionsTab = id;
        this.render();
      },
      text: label,
    })));
    const body = {
      settings: () => this.renderOptionsSettings(),
      controls: () => this.renderOptionsControls(),
      help: () => this.renderHelp().slice(1),
      mods: () => this.renderOptionsMods(),
      debug: () => this.renderOptionsDebug(),
    }[this.optionsTab]?.() ?? [];
    return [
      this.header('オプション', fromTitle ? '設定・操作設定・操作説明（Esc / コントローラーの B で閉じる）。' : game.touch?.enabled ? '設定・操作設定（UI配置もここ）・Mod。セーブは右上の「セーブ」から。' : '設定・操作設定・Mod（Esc / コントローラーの ≡ で開閉）。セーブは右上の「セーブ」から。'),
      el('div', { class: 'panel__actions options-quick' }, [
        el('button', { class: 'btn btn--primary', type: 'button', onclick: () => this.close(), text: fromTitle ? 'タイトルに戻る' : 'ゲームに戻る' }),
        fromTitle ? null : el('button', { class: 'btn btn--labeled', type: 'button', onclick: () => this.open('save') }, [icon('save'), el('span', { class: 'btn__label', text: 'セーブ・ロード' })]),
        // 右上メニューにしか無かったもの（2026-12-10: コントローラーでも開けるように、オプションにも置く）
        fromTitle ? null : el('button', { class: 'btn btn--labeled', type: 'button', onclick: () => this.open('map') }, [icon('map'), el('span', { class: 'btn__label', text: 'マップ' })]),
        fromTitle ? null : el('button', { class: 'btn btn--labeled', type: 'button', onclick: () => this.open('creative') }, [icon('flask-conical'), el('span', { class: 'btn__label', text: 'クリエイティブ' })]),
        // タイトルに戻る（1.0.0 仕様 6.5）: 2回押しで、セーブしてからタイトル画面へ
        fromTitle ? null : el('button', { class: 'btn btn--labeled', type: 'button', onclick: (event) => {
          const button = event.currentTarget;
          if (button.dataset.armed !== 'true') {
            button.dataset.armed = 'true';
            button.querySelector('.btn__label').textContent = 'もう一度押すとセーブしてタイトルへ';
            return;
          }
          game.returnToTitle();
        } }, [icon('log-out'), el('span', { class: 'btn__label', text: 'タイトルに戻る' })]),
      ]),
      tabs,
      el('div', { class: 'options-body' }, body.filter(Boolean)),
      this.renderOptionsApply(),
    ];
  }

  /** UIの大きさ（自動 or 10〜100%）。値は下書き（pendingUiScale）に置き、「適用」で設定に入れる */
  renderUiScaleSection() {
    const settings = this.game.settings;
    const saved = settings.get('uiScale');
    const pending = this.pendingUiScale ?? saved;
    const auto = autoViewScale();
    const autoPercent = Math.round(auto * 100);
    const isAuto = pending === 0;
    const shown = isAuto ? autoPercent : pending;
    const valueNode = el('span', { class: 'sound-settings__value', text: `${shown}%` });
    const setPending = (value) => {
      this.pendingUiScale = value === saved ? undefined : value;
      this.refreshOptionsApply();
    };
    const slider = el('input', { type: 'range', min: 10, max: 100, step: 5, value: shown, 'aria-label': 'UIの大きさ', disabled: isAuto, oninput: (event) => {
      valueNode.textContent = `${event.target.value}%`;
      setPending(Number(event.target.value));
    } });
    const autoBox = el('input', { type: 'checkbox', checked: isAuto, onchange: (event) => {
      const on = event.target.checked;
      slider.disabled = on;
      if (on) {
        slider.value = autoPercent;
        valueNode.textContent = `${autoPercent}%`;
      }
      setPending(on ? 0 : Number(slider.value));
    } });
    const m = viewMetrics();
    const now = Math.round(viewScale.f * 100);
    const note = `${auto < 1 ? `自動: ページが約${(1 / auto).toFixed(2)}倍に拡大されているので${autoPercent}%にします。` : '自動: ページの拡大は見つかっていません（100%）。'}`
      + ` いま ${now}%（画面 ${m.screenWidth}×${m.screenHeight}・ページ ${m.innerWidth}×${m.innerHeight}・画素比 ${Math.round(m.dpr * 100) / 100}・文字 ${textZoom.k.toFixed(2)}倍・ボタンの文字 ${this.sampleButtonFont()}）。変えたらいちばん下の「適用」で反映します。`;
    return el('div', { class: 'ui-scale-setting' }, [
      el('div', { class: 'field sound-settings__row options-row' }, [el('span', { text: 'UIの大きさ' }), slider, valueNode]),
      el('label', { class: 'field field--check' }, [autoBox, el('span', { text: '自動（ページの拡大に合わせる）' })]),
      el('p', { class: 'save-note', text: note }),
    ]);
  }

  /** 画面のボタンの文字の大きさ（決めた大きさ / 実際に出ている大きさ）。iPhone で文字だけ大きくなる件の確認用（2026-12-17） */
  sampleButtonFont() {
    if (!this.panel) return '—';
    // 描き直しの途中は画面にボタンがまだ無いので、見えないボタンを一時的に置いて測る
    const button = el('button', { class: 'btn', type: 'button', 'aria-hidden': 'true', style: 'position:absolute;visibility:hidden;pointer-events:none' });
    this.panel.append(button);
    const computed = parseFloat(getComputedStyle(button).fontSize) || 0;
    const probe = document.createElement('span');
    probe.textContent = 'あ';
    probe.style.cssText = 'display:inline-block;line-height:1;visibility:hidden;position:absolute';
    button.append(probe);
    const shown = probe.getBoundingClientRect().height / (viewScale.f || 1);
    probe.remove();
    button.remove();
    return `${Math.round(computed * 10) / 10}px / ${Math.round(shown * 10) / 10}px`;
  }

  /**
   * デバッグタブ（2026-12-17 ユーザー「オプションのModと操作説明の間に新規タブ デバッグを追加。全てのUIサイズなどのデバッグ情報を書く」）。
   * iPhone で文字だけ大きくなる件など、スクショ1枚で原因が分かるように、画面・倍率・文字の大きさ（決めた大きさ / 実際に出ている大きさ）・UIの位置を並べる。
   * 中身は画面に置いてから測る（描き直しの途中では要素がまだ画面に無いので、次のフレームで埋める）
   */
  renderOptionsDebug() {
    const box = el('pre', { class: 'debug-info', text: '測っています…' });
    const copy = el('button', { class: 'btn', type: 'button', text: 'コピー', onclick: () => {
      navigator.clipboard?.writeText(box.textContent).then(() => this.game.hud.toast('デバッグ情報をコピーしました', 'good'), () => {});
    } });
    const refresh = el('button', { class: 'btn', type: 'button', text: '測り直す', onclick: () => { box.textContent = this.debugInfoText(); } });
    requestAnimationFrame(() => { if (box.isConnected) box.textContent = this.debugInfoText(); });
    return [
      el('p', { class: 'save-note', text: 'UIの大きさの確認用です。うまく表示されないときは、このタブのスクショを送ってください。' }),
      el('div', { class: 'panel__actions' }, [copy, refresh]),
      box,
    ];
  }

  /** デバッグタブの中身（文字列） */
  debugInfoText() {
    const r = (n) => Math.round(n * 10) / 10;
    const lines = [];
    const add = (label, value) => lines.push(`${label}: ${value}`);
    const html = document.documentElement;
    const cs = (node) => getComputedStyle(node);
    const vv = window.visualViewport;
    const mq = (q) => (window.matchMedia?.(q).matches ? 'はい' : 'いいえ');
    lines.push('■ 画面');
    add('画面 screen', `${screen.width}×${screen.height}（使える ${screen.availWidth}×${screen.availHeight}）`);
    add('ページ inner', `${window.innerWidth}×${window.innerHeight}・outer ${window.outerWidth}×${window.outerHeight}`);
    add('html の幅', `${html.clientWidth}×${html.clientHeight}`);
    add('visualViewport', vv ? `${r(vv.width)}×${r(vv.height)}・拡大 ${r(vv.scale * 100) / 100}・ずれ ${r(vv.offsetLeft)},${r(vv.offsetTop)}` : 'なし');
    add('画素比 dpr', window.devicePixelRatio);
    add('向き', `${window.innerWidth > window.innerHeight ? '横' : '縦'}・タッチ ${mq('(pointer: coarse)')}・iframe の中 ${window.self !== window.top ? 'はい' : 'いいえ'}`);
    add('スマホ向けの指定', `縦(幅600以下) ${mq('(orientation: portrait) and (max-width: 600px)')}・横(高さ520以下) ${mq('(orientation: landscape) and (max-height: 520px)')}`);
    add('body のクラス', document.body.className || '（なし）');
    const safe = ['--safe-top', '--safe-bottom', '--safe-left', '--safe-right'].map((name) => cs(html).getPropertyValue(name).trim() || '0').join(' / ');
    add('安全領域 上/下/左/右', safe);
    lines.push('■ 倍率');
    add('UIの縮め f（いま）', viewScale.f);
    add('自動で見つけた割合', r(autoViewScale() * 1000) / 1000);
    add('設定 UIの大きさ', `${this.game.settings?.get('uiScale') ?? '?'}（0=自動）`);
    add('文字の倍率 k（参考）', r(textZoom.k * 100) / 100);
    let orient = '';
    try { orient = window.localStorage.getItem('factory-proto.view-scale-by-orientation.v1') ?? 'なし'; } catch { orient = '読めない'; }
    add('縦横で覚えた割合', orient);
    add('zoom の対応', typeof CSS !== 'undefined' && CSS.supports?.('zoom', '0.8') ? 'あり' : 'なし');
    lines.push('■ 文字（決めた大きさ / 実際の字の高さ）');
    add('html', `${cs(html).fontSize}・text-size-adjust ${cs(html).webkitTextSizeAdjust ?? cs(html).textSizeAdjust ?? '?'}`);
    add('body', `${cs(document.body).fontSize}・字体 ${cs(document.body).fontFamily.slice(0, 40)}`);
    const uiRoot = document.getElementById('ui-root');
    if (uiRoot) add('#ui-root', cs(uiRoot).fontSize);
    const host = this.panel;
    add('画面（panel）', `${cs(host).fontSize}・zoom ${cs(host).zoom ?? '?'}・幅 ${r(host.getBoundingClientRect().width)}`);
    // 画面の中に見えない見本を置いて、決めた大きさと実際に出ている字の高さを比べる
    const probeHeight = (node) => {
      const probe = document.createElement('span');
      probe.textContent = 'あ';
      probe.style.cssText = 'display:inline-block;line-height:1;padding:0;border:0;margin:0';
      node.append(probe);
      const height = probe.getBoundingClientRect().height;
      probe.remove();
      return height;
    };
    const samples = [
      ['ボタン .btn', () => el('button', { class: 'btn', type: 'button' })],
      ['ラベル label.field', () => el('label', { class: 'field' })],
      ['チェックの文字', () => el('label', { class: 'field field--check' }, [el('span')])],
      ['選択欄 select', () => el('select', { class: 'input' }, [el('option', { text: 'あ' })])],
      ['入力欄 input', () => el('input', { class: 'input', type: 'text', value: 'あ' })],
      ['タブ .tab', () => el('button', { class: 'tab', type: 'button' })],
      ['ただの文字 span', () => el('span')],
      ['段落 p', () => el('p')],
      ['説明 .save-note', () => el('p', { class: 'save-note' })],
      ['見出し下 .panel__subtitle', () => el('p', { class: 'panel__subtitle' })],
      ['見出し .panel__title', () => el('h2', { class: 'panel__title' })],
    ];
    const zoom = parseFloat(cs(host).zoom) || 1;
    const holder = el('div', { 'aria-hidden': 'true', style: 'position:absolute;left:0;top:0;visibility:hidden;pointer-events:none' });
    host.append(holder);
    for (const [label, make] of samples) {
      const node = make();
      holder.append(node);
      const target = node.tagName === 'SELECT' || node.tagName === 'INPUT' ? null : (node.querySelector('span') ?? node);
      const specified = parseFloat(cs(node).fontSize) || 0;
      let shown = '—';
      if (target) shown = `${r(probeHeight(target) / zoom / viewScale.f)}px`;
      else shown = `高さ ${r(node.getBoundingClientRect().height / zoom / viewScale.f)}px`;
      add(label, `${specified}px / ${shown}`);
      node.remove();
    }
    holder.remove();
    lines.push('■ UIの位置（左,上 幅×高さ）');
    for (const [label, selector] of [['右上メニュー', '.hud-topright'], ['課題', '.hud-task'], ['ホットバー', '.hud-hotbar'], ['建築メニュー', '.build-palette'], ['通信', '.logi-comms__card'], ['通知', '.hud-toasts'], ['画面（panel）', '.panel-overlay > .panel']]) {
      const node = document.querySelector(selector);
      if (!node || !node.getClientRects().length) { add(label, '出ていない'); continue; }
      const b = node.getBoundingClientRect();
      add(label, `${r(b.left)},${r(b.top)} ${r(b.width)}×${r(b.height)}・文字 ${cs(node).fontSize}`);
    }
    lines.push('■ その他');
    add('UA', navigator.userAgent);
    return lines.join('\n');
  }

  /** オプションのいちばん下の「適用」（いまは UIの大きさ を反映する） */
  renderOptionsApply() {
    this.optionsApplyButton = el('button', { class: 'btn btn--primary options-apply__btn', type: 'button', onclick: () => {
      if (this.pendingUiScale === undefined) return;
      const value = this.pendingUiScale;
      const previous = this.game.settings.get('uiScale');
      this.pendingUiScale = undefined;
      this.game.settings.set('uiScale', value);
      this.render();
      // 押せなくなっても戻せるよう、「このままにする」を押さなければ10秒で元の大きさに戻す
      confirmViewScale(value, () => {
        this.game.settings.set('uiScale', previous);
        if (this.isOpen) this.render();
      });
    } }, [icon('check'), el('span', { class: 'btn__label', text: '適用' })]);
    const bar = el('div', { class: 'panel__actions options-apply' }, [this.optionsApplyButton]);
    this.refreshOptionsApply();
    return bar;
  }

  refreshOptionsApply() {
    const button = this.optionsApplyButton;
    if (!button) return;
    const dirty = this.pendingUiScale !== undefined;
    button.disabled = !dirty;
    button.title = dirty ? '変えた設定（UIの大きさ）を反映する' : '反映待ちの変更はありません';
  }

  /** 設定タブ: カメラ・音量・表示（スマホのUI配置は操作設定タブ） */
  renderOptionsSettings() {
    const game = this.game;
    const settings = game.settings;
    const slider = (key, label, min, max, step) => {
      const format = (value) => `${Number(value).toFixed(1)}×`;
      const value = el('span', { class: 'sound-settings__value options-value', text: format(settings.get(key)) });
      const input = el('input', { type: 'range', min: String(min), max: String(max), step: String(step), value: String(settings.get(key)), 'aria-label': label, oninput: (event) => {
        value.textContent = format(event.target.value);
        settings.set(key, Number(event.target.value));
      } });
      return el('label', { class: 'field sound-settings__row options-row' }, [el('span', { text: label }), input, value]);
    };
    const check = (key, label, onchange = null) => el('label', { class: 'field field--check' }, [
      el('input', { type: 'checkbox', checked: settings.get(key), onchange: (event) => {
        settings.set(key, event.target.checked);
        onchange?.(event.target.checked);
      } }),
      el('span', { text: label }),
    ]);
    return [
      el('div', { class: 'save-section' }, [
        el('h3', { class: 'save-section__title', text: 'カメラ' }),
        slider('cameraSensitivity', game.touch?.enabled ? 'ドラッグの感度' : 'マウスの感度', 0.2, 3, 0.1),
        slider('padCameraSensitivity', 'コントローラーの感度', 0.2, 3, 0.1),
        check('invertX', '左右を反転する'),
        check('invertY', '上下を反転する'),
        check('firstPersonView', `一人称視点で遊ぶ（${game.touch?.enabled ? '「視点」ボタン' : `${settings.keyName('view')} キー・右上の目のボタン`}でも切り替え）`, (on) => game.fpAim?.toggleView(on)),
        check('driveCameraFollow', '運転中はカメラを車の後ろに回す'),
        el('div', { class: 'panel__actions' }, [el('button', { class: 'btn', type: 'button', onclick: () => {
          settings.resetCamera();
          this.render();
        }, text: 'カメラを初期設定に戻す' })]),
      ]),
      this.renderSoundSection(),
      el('div', { class: 'save-section' }, [
        el('h3', { class: 'save-section__title', text: '表示' }),
        // UIの大きさ（2026-12-16 ユーザー「アーティファクトで開くとUIがでかい」「10%〜200%をレンジで、オプションは最下層に適用ボタン」）。
        // 動かしただけでは変えず（指の下のUIが動いてしまうため）、オプションのいちばん下の「適用」で当てる。自動はページの拡大を見つけて縮め戻す（src/ui/viewScale.js）
        this.renderUiScaleSection(),
        check('showPerf', '負荷表示（FPS など）を出す', (on) => { game.hud.showPerf = on; }),
        // スマホ縦画面のコンパクトUI（2026-12-10。src/ui/portraitCompact.js）
        check('compactPortrait', 'スマホ縦画面はコンパクトなUIにする（課題はタップでたたむ）'),
        // 整理ボタンの並べ方（2026-12-15 ユーザー: 種類順と名前順を設定で切り替え）
        el('label', { class: 'field sound-settings__row options-row' }, [
          el('span', { text: '整理ボタンの並べ方' }),
          el('select', { class: 'select', 'aria-label': '整理ボタンの並べ方', onchange: (event) => settings.set('sortMode', event.target.value) },
            [['kind', '種類順（原料→インゴット→部品…）'], ['name', '名前順']].map(([value, text]) => el('option', { value, text, selected: settings.get('sortMode') === value }))),
        ]),
        // 垂直同期・FPS上限（2026-12-04 ユーザー指示。仕組みは src/core/frameScheduler.js）
        check('vsync', '垂直同期', () => this.render()),
        el('label', { class: 'field sound-settings__row options-row' }, [
          el('span', { text: 'FPS 上限' }),
          el('select', { class: 'select', 'aria-label': 'FPS 上限', onchange: (event) => settings.set('fpsLimit', Number(event.target.value)) },
            [60, 120, 240].map((fps) => el('option', { value: String(fps), text: `${fps} FPS`, selected: settings.get('fpsLimit') === fps }))),
        ]),
        el('p', { class: 'save-note', text: settings.get('vsync')
          ? '垂直同期オン: 画面のリフレッシュレート（多くの画面は 60Hz）より上の FPS は出ません。上限はそれ以下に抑えるときに効きます。'
          : '垂直同期オフ: 上限まで計算と描画を回します。ブラウザの仕様で画面に映るのはリフレッシュレート分だけですが、操作の反応が少し速くなります（ティアリングは出ません）。発熱・電池の減りが増えます。' }),
      ]),
    ];
  }

  /** 操作設定タブ: スマホのUI配置・キーボード（1操作に2つまで）とコントローラー（探索の操作）の割り当て */
  renderOptionsControls() {
    const game = this.game;
    const settings = game.settings;
    const capture = this.bindingCapture;
    const status = el('p', { class: 'save-status', 'aria-live': 'polite' });
    if (this.bindingMessage) {
      status.textContent = this.bindingMessage.text;
      status.dataset.tone = this.bindingMessage.tone;
      this.bindingMessage = null;
    } else if (capture) {
      status.textContent = capture.type === 'key'
        ? '割り当てるキーを押してください（Esc でやめる・Delete で外す）'
        : 'コントローラーの割り当てるボタンを押してください（≡ でやめる）';
      status.dataset.tone = 'info';
    }
    const isCapturing = (type, action, slot) => capture && capture.type === type && capture.action === action && capture.slot === slot;

    const keySlot = (action, slot) => {
      const code = settings.keys[action.id]?.[slot];
      const waiting = isCapturing('key', action.id, slot);
      return el('button', {
        class: `btn binding-slot${waiting ? ' is-waiting' : ''}${code ? '' : ' binding-slot--empty'}`,
        type: 'button',
        'aria-label': `${action.label}（${slot + 1}つ目）: ${code ? keyLabel(code) : 'なし'}`,
        onclick: () => (waiting ? this.stopBindingCapture(true) : this.startKeyCapture(action, slot)),
        text: waiting ? 'キーを押す…' : code ? keyLabel(code) : '—',
      });
    };
    const padSlot = (action, slot) => {
      const name = settings.pad[action.id]?.[slot];
      const waiting = isCapturing('pad', action.id, slot);
      return el('button', {
        class: `btn binding-slot binding-slot--pad${waiting ? ' is-waiting' : ''}${name ? '' : ' binding-slot--empty'}`,
        type: 'button',
        'aria-label': `${action.label}（${slot + 1}つ目）: ${name ?? 'なし'}`,
        onclick: () => (waiting ? this.stopBindingCapture(true) : this.startPadCapture(action, slot)),
      }, waiting ? [el('span', { text: 'ボタンを押す…' })] : name ? [padGlyph(name)] : [el('span', { text: '—' })]);
    };
    const clearButton = (onclick, label) => el('button', { class: 'btn btn--icon binding-clear', type: 'button', 'aria-label': `${label}の2つ目を外す`, title: '2つ目を外す', onclick }, [icon('x')]);

    let group = null;
    const keyRows = [];
    for (const action of KEY_ACTIONS) {
      if (action.group !== group) {
        group = action.group;
        keyRows.push(el('tr', { class: 'binding-group' }, [el('th', { colspan: '4', text: group })]));
      }
      keyRows.push(el('tr', {}, [
        el('td', { class: 'binding-name', text: action.label }),
        el('td', {}, [keySlot(action, 0)]),
        el('td', {}, [keySlot(action, 1)]),
        el('td', {}, [settings.keys[action.id]?.[1] ? clearButton(() => {
          settings.setKey(action.id, 1, null);
          this.render();
        }, action.label) : null]),
      ]));
    }
    const padRows = PAD_ACTIONS.map((action) => el('tr', {}, [
      el('td', { class: 'binding-name', text: action.label }),
      el('td', {}, [padSlot(action, 0)]),
      el('td', {}, [padSlot(action, 1)]),
      el('td', {}, [settings.pad[action.id]?.[1] ? clearButton(() => {
        settings.setPad(action.id, 1, null);
        this.render();
      }, action.label) : null]),
    ]));
    const padConnected = Boolean(game.gamepad?.state);
    const sections = [
      el('div', { class: 'save-section' }, [
        el('h3', { class: 'save-section__title', text: 'キーボード' }),
        el('p', { class: 'save-note', text: '欄を押してから、割り当てたいキーを押します。ほかの操作で使っているキーは、そちらから外れます。Esc（戻る・オプション）と 1〜9（ホットバー）は変えられません。' }),
        el('div', { class: 'help-table-wrap' }, [el('table', { class: 'help-table binding-table' }, [
          el('thead', {}, [el('tr', {}, [el('th', { text: '操作' }), el('th', { text: '1つ目' }), el('th', { text: '2つ目' }), el('th', { text: '' })])]),
          el('tbody', {}, keyRows),
        ])]),
        el('div', { class: 'panel__actions' }, [el('button', { class: 'btn', type: 'button', onclick: () => {
          this.stopBindingCapture();
          settings.resetKeys();
          this.bindingMessage = { text: 'キーボードの割り当てを初期設定に戻しました', tone: 'good' };
          this.render();
        }, text: 'キーボードを初期設定に戻す' })]),
      ]),
      el('div', { class: 'save-section' }, [
        el('h3', { class: 'save-section__title', text: 'コントローラー（探索中）' }),
        el('p', { class: 'save-note', text: `${padConnected ? '' : 'コントローラーをつないで一度ボタンを押してから変えてください。'}欄を選んでから、割り当てたいボタンを押します。十字キー・スティック・≡（オプション）と、建築・運転・画面の操作は固定です。` }),
        el('div', { class: 'help-table-wrap' }, [el('table', { class: 'help-table binding-table' }, [
          el('thead', {}, [el('tr', {}, [el('th', { text: '操作' }), el('th', { text: '1つ目' }), el('th', { text: '2つ目' }), el('th', { text: '' })])]),
          el('tbody', {}, padRows),
        ])]),
        el('div', { class: 'panel__actions' }, [el('button', { class: 'btn', type: 'button', onclick: () => {
          this.stopBindingCapture();
          settings.resetPad();
          this.bindingMessage = { text: 'コントローラーの割り当てを初期設定に戻しました', tone: 'good' };
          this.render();
        }, text: 'コントローラーを初期設定に戻す' })]),
      ]),
    ];
    // スマホ（タッチ）ではコントローラーを先に出し、いちばん上に「UI配置の調整」を置く（2026-12-10 ユーザー「UI調整モードを操作設定のタブに」）
    if (game.touch?.enabled) sections.reverse();
    return [status, this.renderUiLayoutSection(), this.renderUiInsetSection(), ...sections].filter(Boolean);
  }

  /**
   * UIの全体範囲（2026-12-14 ユーザー「iPhoneでUIの全体範囲を調整可能に」）。
   * 画面の上下左右の端からUI全体を離す量。ノッチ・角の丸み・ホームバーでUIが切れる・押しにくいときに使う。
   */
  renderUiInsetSection() {
    const settings = this.game.settings;
    const row = (key, label) => {
      const value = el('span', { class: 'sound-settings__value options-value', text: `${settings.get(key)}px` });
      const input = el('input', { type: 'range', min: '0', max: '80', step: '2', value: String(settings.get(key)), 'aria-label': `UIの範囲 ${label}`, oninput: (event) => {
        value.textContent = `${event.target.value}px`;
        settings.set(key, Number(event.target.value));
      } });
      return el('label', { class: 'field sound-settings__row options-row' }, [el('span', { text: label }), input, value]);
    };
    return el('div', { class: 'save-section ui-inset-section' }, [
      el('h3', { class: 'save-section__title', text: 'UIの全体範囲' }),
      el('p', { class: 'save-note', text: '画面の端からUI全体を離します。iPhone のノッチ（画面上の切り欠き）・角の丸み・下のホームバーでUIが切れたり押しにくいときに広げてください。端末の安全領域に足されます。' }),
      row('uiInsetTop', '上'),
      row('uiInsetBottom', '下'),
      row('uiInsetLeft', '左'),
      row('uiInsetRight', '右'),
      el('div', { class: 'panel__actions' }, [el('button', { class: 'btn', type: 'button', onclick: () => {
        settings.resetUiInsets();
        this.render();
      }, text: 'UIの範囲を初期に戻す' })]),
    ]);
  }

  /** 操作設定タブ: スマホのUI配置の調整（操作ボタン・画面の表示・パネル・ダイアログ） */
  renderUiLayoutSection() {
    const touch = this.game.touch;
    if (!touch?.enabled || !touch.openLayoutEditor) return null;
    return el('div', { class: 'save-section ui-layout-section' }, [
      el('h3', { class: 'save-section__title', text: 'スマホのUI配置' }),
      el('p', { class: 'save-note', text: '操作ボタン・画面の表示（作業・コンパス・ホットバーなど）・パネルやダイアログ・通知の位置と大きさを、ドラッグで変えられます。縦と横の画面で別々に保存します。' }),
      el('div', { class: 'panel__actions' }, [
        el('button', { class: 'btn btn--primary btn--labeled', type: 'button', 'aria-label': 'UI配置を調整', onclick: () => touch.openLayoutEditor({ returnTo: 'options' }) }, [icon('move-vertical'), el('span', { class: 'btn__label', text: 'UI配置を調整する' })]),
        el('button', { class: 'btn btn--labeled', type: 'button', disabled: !touch.hasCustomLayout, onclick: (event) => {
          const button = event.currentTarget;
          if (button.dataset.armed !== 'true') {
            button.dataset.armed = 'true';
            button.querySelector('.btn__label').textContent = 'もう一度押すと全部初期配置に戻す';
            return;
          }
          touch.resetAllLayout();
          this.bindingMessage = { text: 'UIの配置を全部初期配置に戻しました（縦・横とも）', tone: 'good' };
          this.render();
        } }, [icon('undo-2'), el('span', { class: 'btn__label', text: 'UI配置を全部初期に戻す' })]),
      ]),
    ]);
  }

  /** キーボードの割り当てを待つ */
  startKeyCapture(action, slot) {
    this.stopBindingCapture();
    const game = this.game;
    this.bindingCapture = { type: 'key', action: action.id, slot };
    game.input.keyCapture = (event) => {
      const code = event.code;
      if (code === 'Escape') {
        this.stopBindingCapture(true);
        return;
      }
      if (code === 'Delete' || code === 'Backspace') {
        this.finishBinding(() => {
          game.settings.setKey(action.id, slot, null);
          return { text: `「${action.label}」の${slot + 1}つ目を外しました`, tone: 'good' };
        });
        return;
      }
      if (isReservedKey(code)) {
        game.audio?.play('error');
        this.bindingMessage = { text: `${keyLabel(code)} は変えられないキーです（Esc: 戻る・オプション / 1〜9: ホットバー）。別のキーを押してください`, tone: 'warn' };
        this.render();
        return;
      }
      this.finishBinding(() => {
        const moved = game.settings.setKey(action.id, slot, code);
        return { text: `「${action.label}」を ${keyLabel(code)} にしました${moved ? `（「${moved.label}」から外しました）` : ''}`, tone: 'good' };
      });
    };
    this.render();
  }

  /** コントローラーの割り当てを待つ（押したボタンは gamepad.js が渡す） */
  startPadCapture(action, slot) {
    this.stopBindingCapture();
    const game = this.game;
    if (!game.gamepad?.supported) {
      this.bindingMessage = { text: 'このブラウザではコントローラーを使えません', tone: 'warn' };
      this.render();
      return;
    }
    this.bindingCapture = { type: 'pad', action: action.id, slot };
    // マウス・タッチで押した場合も Esc でやめられるようにする
    game.input.keyCapture = (event) => {
      if (event.code === 'Escape') this.stopBindingCapture(true);
    };
    const onButton = (name, cancelled) => {
      if (cancelled) {
        this.stopBindingCapture(true);
        return;
      }
      if (!name || !PAD_BINDABLE.includes(name)) {
        game.audio?.play('error');
        this.bindingMessage = { text: 'そのボタン（十字キーなど）は割り当てられません。別のボタンを押してください', tone: 'warn' };
        this.render();
        game.gamepad.captureButton(onButton); // 待ち続ける
        return;
      }
      this.finishBinding(() => {
        const moved = game.settings.setPad(action.id, slot, name);
        return { text: `「${action.label}」を ${name} にしました${moved ? `（「${moved.label}」から外しました）` : ''}`, tone: 'good' };
      });
    };
    game.gamepad.captureButton(onButton);
    this.render();
  }

  finishBinding(apply) {
    const message = apply();
    this.stopBindingCapture();
    this.game.audio?.play('select');
    this.bindingMessage = message;
    if (this.current?.kind === 'options') this.render();
  }

  /** 割り当て待ちをやめる（rerender: 画面を作り直す） */
  stopBindingCapture(rerender = false) {
    const had = Boolean(this.bindingCapture);
    this.bindingCapture = null;
    if (this.game.input) this.game.input.keyCapture = null;
    this.game.gamepad?.cancelCapture();
    if (rerender && had && this.current?.kind === 'options') this.render();
  }

  /** Modタブ: 有効なModと、Mod管理（追加・有効/無効・削除） */
  renderOptionsMods() {
    const game = this.game;
    const lastReport = game.lastCompatibilityReport;
    return [
      el('p', { class: 'save-note', text: game.data.mods.active.length ? `有効なMod: ${game.data.mods.active.map((mod) => `${mod.name}（${mod.version}）`).join('、')}` : '有効なModはありません。' }),
      lastReport ? el('p', { class: 'save-note save-note--warn', text: `前回の自動読み込みで取り除いたもの:\n${describeCompatibility(lastReport)}` }) : null,
      el('p', { class: 'save-note', text: 'ベースのファイルを書き換えずに、JSONでアイテム・レシピ・設備・フェーズを足せます。IDは「modのid:名前」の形にすると衝突しません。' }),
      ...this.renderMods().slice(1),
    ];
  }

  /* ---------------- セーブ・ロード ---------------- */
  /** 音量（オプションの設定タブ）。スライダーは動かした瞬間に反映して保存する */
  renderSoundSection() {
    const audio = this.game.audio;
    return el('div', { class: 'save-section sound-settings' }, [
      el('h3', { class: 'save-section__title', text: '音量' }),
      ...AUDIO_BUSES.map((bus) => {
        const value = el('span', { class: 'sound-settings__value', text: `${Math.round(audio.settings[bus.id] * 100)}` });
        // 項目ごとのミュート（2026-12-14 ユーザー「音量調整項目ごとにミュート可能に」）。音量は覚えたまま消すだけ
        const busMuted = audio.isBusMuted(bus.id);
        const mute = el('button', { class: `btn btn--icon btn--sm sound-settings__mute${busMuted ? ' is-active' : ''}`, type: 'button', 'aria-pressed': String(busMuted), 'aria-label': `${bus.label}を${busMuted ? '鳴らす' : 'ミュート'}`, title: `${bus.label}を${busMuted ? '鳴らす（いまはミュート）' : 'ミュートする'}`, onclick: (event) => {
          event.preventDefault();
          audio.setBusMuted(bus.id, !audio.isBusMuted(bus.id));
          if (bus.id === 'master') this.game.hud.refreshMute();
          this.render();
        } }, [icon(busMuted ? 'volume-x' : 'volume-2', { size: 16 })]);
        const slider = el('input', { type: 'range', min: '0', max: '100', step: '5', value: String(Math.round(audio.settings[bus.id] * 100)), 'aria-label': `${bus.label}の音量`, oninput: (event) => {
          audio.setVolume(bus.id, Number(event.target.value) / 100);
          value.textContent = event.target.value;
        }, onchange: () => {
          if (bus.id === 'music') return; // BGM は確認音を鳴らさない（流れている曲の音量がそのまま変わる）
          // 確認音はその項目の音量で鳴らす（機械・環境音はループしか無いので、近い短い音を借りる）
          if (bus.id === 'machine' || bus.id === 'ambient') audio.play(bus.id === 'machine' ? 'machineStart' : 'waterDrop', { bus: bus.id });
          else audio.play(bus.id === 'ui' ? 'click' : bus.id === 'voice' ? 'voiceAttack' : 'place');
        } });
        return el('div', { class: `field sound-settings__row sound-settings__row--mute${busMuted ? ' is-muted' : ''}` }, [mute, el('span', { text: bus.label }), slider, value]);
      }),
      el('p', { class: 'save-note', text: '効果音: 効果音ラボ（soundeffect-lab.info）' }),
      el('p', { class: 'save-note', text: `BGM: zukisuzuki（zukisuzukibgm.com） ${BGM_CREDITS.join(' / ')}` }),
    ]);
  }

  /**
   * 動作テスト用セーブ（2026-12-04 ユーザー「変更ごとにテスト用のセーブを用意して」）。
   * data/test-saves/index.json の一覧から、変更を試すための状況（車を置いた所など）をすぐ読み込める。
   * 読み込むと今のワールドに置き換わる（自動保存でブラウザ内のセーブも上書きされる）ので、2回押しで確認する。
   */
  testSaveSection(tryLoad, setStatus) {
    const list = el('div', { class: 'test-saves' }, [el('p', { class: 'save-note', text: '読み込み中…' })]);
    fetch('data/test-saves/index.json')
      .then((response) => (response.ok ? response.json() : Promise.reject(new Error(String(response.status)))))
      .then((index) => {
        const entries = index.saves ?? [];
        if (!entries.length) {
          list.replaceChildren(el('p', { class: 'save-note', text: 'テスト用セーブはありません' }));
          return;
        }
        list.replaceChildren(...entries.map((entry) => el('div', { class: 'test-save' }, [
          el('p', { class: 'test-save__title', text: entry.title }),
          entry.description ? el('p', { class: 'save-note', text: entry.description }) : null,
          el('div', { class: 'panel__actions' }, [el('button', { class: 'btn', type: 'button', onclick: async (event) => {
            const button = event.currentTarget;
            if (button.dataset.armed !== 'true') {
              button.dataset.armed = 'true';
              button.textContent = 'もう一度押すと今のワールドと入れ替えます';
              return;
            }
            try {
              const response = await fetch(`data/test-saves/${entry.file}`);
              if (!response.ok) throw new Error(String(response.status));
              const text = await response.text();
              tryLoad((options) => this.game.saveSystem.loadFromText(text, options), `テスト用セーブ「${entry.title}」を読み込みました`);
            } catch (error) {
              setStatus(`テスト用セーブを読み込めませんでした（${error.message}）`, 'warn');
            }
          }, text: 'このセーブで始める' })]),
        ].filter(Boolean))));
      })
      .catch(() => list.replaceChildren(el('p', { class: 'save-note', text: 'テスト用セーブの一覧を読み込めませんでした' })));
    return el('div', { class: 'save-section' }, [
      el('h3', { class: 'save-section__title', text: '動作テスト用セーブ' }),
      el('p', { class: 'save-note', text: '変更をすぐ試せる状況を用意したセーブです。読み込むと今のワールドと入れ替わり、自動保存でブラウザ内のセーブも上書きされます。残したいワールドは先に「JSONを書き出す」で保存してください。' }),
      list,
    ]);
  }

  renderSave() {
    const saveSystem = this.game.saveSystem;
    const textArea = el('textarea', { class: 'save-text', id: 'save-json', rows: 6, spellcheck: 'false', placeholder: 'ここにセーブデータ（JSON）を貼り付けて「貼り付けから読み込む」' });
    const status = el('p', { class: 'save-status', 'aria-live': 'polite', hidden: true });
    // 2026-12-16 ユーザー「ブラウザに保存ボタンが完全に動作してない」: 結果の文が画面のいちばん下に出ていて、
    // 押しても何も起きないように見えていた。結果は見出しのすぐ下に出し、成功・失敗は通知（トースト）でも知らせる
    const setStatus = (text, tone = 'info') => {
      status.hidden = !text;
      status.textContent = text;
      status.dataset.tone = tone;
      if (tone !== 'info') this.game.hud?.toast(text, tone);
    };

    const fileInput = el('input', { type: 'file', accept: 'application/json,.json', id: 'save-file', class: 'visually-hidden', onchange: async (event) => {
      const file = event.target.files?.[0];
      if (!file) return;
      const text = await file.text();
      tryLoad((options) => saveSystem.loadFromText(text, options), `${file.name} を読み込みました`);
      event.target.value = '';
    } });

    // Mod構成の食い違い（仕様22-5）: 内容を見せて、確認してから読み込む
    const confirmArea = el('div', { class: 'panel__actions', hidden: true });
    const tryLoad = (load, successText) => {
      confirmArea.hidden = true;
      try {
        load({ force: false });
        setStatus(successText, 'good');
      } catch (error) {
        setStatus(error.message, 'warn');
        if (error instanceof CompatibilityError) {
          confirmArea.replaceChildren(el('button', { class: 'btn btn--danger', type: 'button', onclick: () => {
            confirmArea.hidden = true;
            try {
              load({ force: true });
              setStatus(`${successText}（見つからない設備・アイテムは取り除きました）`, 'good');
            } catch (retryError) {
              setStatus(retryError.message, 'warn');
            }
          }, text: 'それでも読み込む' }));
          confirmArea.hidden = false;
        }
      }
    };
    const autosaveSelect = el('select', {
      class: 'input',
      'aria-label': '自動保存の間隔',
      onchange: (event) => {
        saveSystem.setAutosaveMinutes(Number(event.target.value));
        setStatus(`自動保存の間隔を${event.target.value}分にしました`, 'good');
      },
    }, AUTOSAVE_CHOICES.map((minutes) => el('option', { value: minutes, text: `${minutes}分ごと${minutes === this.game.data.config.save.autosaveMinutes ? '（初期設定）' : ''}`, selected: minutes === saveSystem.autosaveMinutes })));
    // 保存先の状態（この端末・クラウド）。パネルを閉じたら追わない
    const storeNote = el('p', { class: 'save-note', text: saveStore.describe() });
    const unsubscribeStore = saveStore.subscribe(() => {
      if (!storeNote.isConnected) {
        unsubscribeStore();
        return;
      }
      storeNote.textContent = saveStore.describe();
    });
    // 2026-12-15 ユーザー「セーブ画面に日時と進行度を出す」: 保存してあるセーブの日時・その時の進行度と、いまの進行度
    const stored = saveHeadline(saveStore.get?.() ?? null);
    const savedAt = saveSystem.lastSavedAt ?? stored.savedAt;
    const progressLine = (progress) => (progress?.text ? `${progress.text}（${progress.percent ?? 0}%）` : '—');
    const nowProgress = this.game.hub.progressSummary();
    let savedAtNode = null;
    let savedProgressNode = null;
    const saveInfo = el('dl', { class: 'save-info' }, [
      el('div', {}, [el('dt', { text: '保存日時' }), (savedAtNode = el('dd', { text: savedAt ? formatSaveDate(savedAt) : 'まだ保存していません' }))]),
      el('div', {}, [el('dt', { text: '保存時の進行' }), (savedProgressNode = el('dd', { text: stored.progress ? progressLine(stored.progress) : '—' }))]),
      el('div', {}, [el('dt', { text: 'いまの進行' }), el('dd', { text: progressLine(nowProgress) })]),
    ]);
    const lastSavedText = () => (saveSystem.lastSavedAt ? `最終保存 ${saveSystem.lastSavedAt.toLocaleTimeString('ja-JP')}` : 'まだ保存していません');
    const lastSavedNote = el('p', { class: 'save-note', text: lastSavedText() });
    // 「保存する」の結果はボタンのすぐ下に出す
    const saveResult = el('p', { class: 'save-status', 'aria-live': 'polite', hidden: true });
    const showSaveResult = (text, tone) => {
      saveResult.hidden = false;
      saveResult.textContent = text;
      saveResult.dataset.tone = tone;
      lastSavedNote.textContent = lastSavedText();
      if (tone !== 'info') this.game.hud?.toast(text, tone);
    };

    return [
      this.header('セーブ・ロード', `ワールドはJSONとして保存します。自動保存は${saveSystem.autosaveMinutes}分ごと（ブラウザ内）。`),
      status,
      confirmArea,
      el('div', { class: 'save-section' }, [
        el('h3', { class: 'save-section__title', text: 'ブラウザ内に保存' }),
        saveInfo,
        el('div', { class: 'panel__actions' }, [
          el('button', { class: 'btn btn--primary', type: 'button', onclick: () => {
            // 自動保存と同じ処理（saveSystem.saveNow）。通知「保存しました」と効果音も自動保存と同じ仕組みで出る（2026-12-16）
            if (!saveSystem.saveNow({ manual: true })) {
              showSaveResult('この環境ではブラウザ内に保存できません。「JSONを書き出す」か「コピー」で残してください', 'warn');
              return;
            }
            savedAtNode.textContent = formatSaveDate(saveSystem.lastSavedAt ?? new Date());
            savedProgressNode.textContent = progressLine(this.game.hub.progressSummary());
            const { local, cloud, done } = saveSystem.lastWrite;
            showSaveResult(cloud ? (local ? 'この端末に保存しました。クラウドへ送っています…' : 'クラウドへ送っています…') : 'この端末に保存しました', 'info');
            if (!cloud) return;
            // クラウドの結果はボタンの下に出す（返事が来ないときも待ちっぱなしにしない）
            const timeout = new Promise((resolve) => setTimeout(() => resolve('timeout'), 20000));
            Promise.race([done.then(() => 'done'), timeout]).then((result) => {
              if (result === 'timeout') showSaveResult(local ? 'この端末に保存しました（クラウドはまだ送信中です）' : 'クラウドの返事がありません。「JSONを書き出す」で残してください', local ? 'info' : 'warn');
              else if (saveStore.cloudState === 'on' && !saveStore.cloudError) showSaveResult(local ? 'この端末とクラウドに保存しました' : 'クラウドに保存しました', 'info');
              else if (local) showSaveResult(`この端末に保存しました（${saveStore.cloudError ?? 'クラウドは使えません'}）`, 'info');
              else showSaveResult(`保存できませんでした（${saveStore.cloudError ?? 'クラウドは使えません'}）。「JSONを書き出す」で残してください`, 'warn');
            });
          }, text: '保存する' }),
          el('button', { class: 'btn', type: 'button', onclick: () => tryLoad((options) => saveSystem.loadFromBrowser(options), 'ブラウザ内のセーブを読み込みました'), text: '読み込む' }),
        ]),
        saveResult,
        lastSavedNote,
        storeNote,
        el('label', { class: 'field' }, [el('span', { text: '自動保存の間隔' }), autosaveSelect]),
      ]),
      el('div', { class: 'save-section' }, [
        el('h3', { class: 'save-section__title', text: 'JSONファイル' }),
        el('div', { class: 'panel__actions' }, [
          el('button', { class: 'btn', type: 'button', onclick: () => {
            const text = saveSystem.exportText();
            textArea.value = text;
            setStatus('書き出しています…', 'info');
            saveSystem.download(text).then((result) => {
              if (result === 'saved') setStatus('JSONファイルを保存しました', 'good');
              else if (result === 'declined') setStatus('保存を取りやめました。下の文字列を「コピー」して残すこともできます', 'info');
              else setStatus('この環境ではファイルに保存できませんでした。下の文字列を「コピー」して残してください', 'warn');
            });
          }, text: 'JSONを書き出す' }),
          el('button', { class: 'btn', type: 'button', onclick: async () => {
            if (!textArea.value) textArea.value = saveSystem.exportText();
            try {
              await navigator.clipboard.writeText(textArea.value);
              setStatus('コピーしました', 'good');
            } catch {
              textArea.select();
              setStatus('自動コピーできませんでした。選択された文字列を手動でコピーしてください', 'warn');
            }
          }, text: 'コピー' }),
          el('label', { class: 'btn', for: 'save-file', text: 'ファイルを読み込む' }),
          fileInput,
        ]),
        textArea,
        el('div', { class: 'panel__actions' }, [
          el('button', { class: 'btn', type: 'button', onclick: () => tryLoad((options) => saveSystem.loadFromText(textArea.value, options), '貼り付けたデータを読み込みました'), text: '貼り付けから読み込む' }),
          // 2026-12-05 ユーザー: クリップボードから直接読み込む（欄に貼らずに1回で）
          el('button', { class: 'btn btn--primary', type: 'button', onclick: async () => {
            let text = '';
            try {
              text = await navigator.clipboard.readText();
            } catch {
              // claude.ai の中などではクリップボードを読めない。欄に貼ってもらう
              textArea.value = '';
              textArea.focus();
              setStatus('この環境ではクリップボードを直接読めません。上の欄に貼り付け（長押し→ペースト／Ctrl+V）してから「貼り付けから読み込む」を押してください', 'warn');
              return;
            }
            if (!text.trim()) {
              this.game.hud.toast('クリップボードが空です。セーブデータ（JSON）をコピーしてから押してください', 'warn');
              return;
            }
            textArea.value = text;
            tryLoad((options) => saveSystem.loadFromText(text, options), 'クリップボードのセーブを読み込みました');
          }, text: '貼り付けて読み込み' }),
        ]),
      ]),
      this.testSaveSection(tryLoad, setStatus),
      // 端末間の転送（路線図メーカーと同じQR方式）。圧縮が効くよう整形なしのJSONを送る
      qrTransferSection({
        getText: () => JSON.stringify(saveSystem.serialize()),
        onReceive: (text) => tryLoad((options) => saveSystem.loadFromText(text, options), 'QRコードで受け取ったセーブを読み込みました'),
      }),
      this.newWorldSection(setStatus),
      el('div', { class: 'save-section' }, [
        el('h3', { class: 'save-section__title', text: 'やり直し' }),
        el('button', { class: 'btn btn--danger', type: 'button', onclick: (event) => {
          const button = event.currentTarget;
          if (button.dataset.armed !== 'true') {
            button.dataset.armed = 'true';
            button.textContent = 'もう一度押すとワールドを初期化します';
            return;
          }
          this.close();
          this.game.resetWorld();
        }, text: 'ワールドを最初からやり直す' }),
      ]),
    ];
  }

  /* ---------------- ソナー: 探す資源を選ぶ ---------------- */
  renderSonarPicker() {
    const { sonar, data } = this.game;
    const types = sonar.resourceTypes().sort((a, b) => data.itemName(a).localeCompare(data.itemName(b), 'ja'));
    const choose = (resource) => {
      this.sonarLast = resource;
      this.close();
      this.game.startSonar(resource);
    };
    const button = (resource) => el('button', {
      class: `sonar-choice${this.sonarLast === resource ? ' is-last' : ''}`,
      type: 'button',
      onclick: () => choose(resource),
    }, resource
      ? [itemIcon(data, resource), el('span', { text: data.itemName(resource) })]
      : [el('span', { class: 'item-icon item-icon--md sonar-choice__all' }, [icon('radar', { size: 16 })]), el('span', { text: 'すべての資源' })]);
    return [
      this.header('ソナー', '探す資源を選ぶと調査を始めます。遠いものほど見つかるまで時間がかかります（前の結果は上書き）。'),
      el('div', { class: 'sonar-choices' }, [button(null), ...types.map((resource) => button(resource))]),
    ];
  }

  /** オブジェクトスキャナー: 探すものを選ぶ */
  renderScannerPicker() {
    const scanner = this.game.scanner;
    const choices = SCAN_KINDS.map((kind) => {
      const count = scanner.candidates(kind.id).length;
      return el('button', {
        class: `sonar-choice scanner-choice${scanner.kind === kind.id ? ' is-last' : ''}`,
        type: 'button',
        onclick: () => {
          scanner.setKind(kind.id);
          this.close();
          this.game.hud.toast(`スキャナー: ${kind.label}を探します（${count}か所）`);
        },
      }, [el('span', { class: 'scanner-choice__name', text: `${kind.label}（${count}）` }), el('span', { class: 'scanner-choice__hint', text: kind.hint })]);
    });
    return [
      this.header('オブジェクトスキャナー', '探すものを選ぶと、いちばん近いものの方向と距離を出し続けます。近いほど速く音が鳴ります。'),
      el('div', { class: 'sonar-choices scanner-choices' }, choices),
      scanner.kind ? el('div', { class: 'panel__actions' }, [el('button', { class: 'btn', type: 'button', onclick: () => {
        scanner.stop();
        this.close();
      }, text: 'スキャンを止める' })]) : null,
    ];
  }

  /* ---------------- Mod管理（仕様22-5） ---------------- */
  renderMods() {
    const game = this.game;
    const installed = readInstalledMods();
    const { mods } = game.data;
    const status = el('p', { class: 'save-status', 'aria-live': 'polite' });
    const setStatus = (text, tone = 'info') => {
      status.hidden = !text;
      status.textContent = text;
      status.dataset.tone = tone;
    };
    if (this.modsMessage) {
      setStatus(this.modsMessage.text, this.modsMessage.tone);
      this.modsMessage = null;
    }
    const save = (list, message) => {
      if (!writeInstalledMods(list)) {
        setStatus('この環境ではブラウザ内に保存できないため、Modを入れられません', 'warn');
        return;
      }
      this.modsMessage = { text: `${message}。反映するには「再読み込みして反映」を押してください（セーブしてから再読み込みします）`, tone: 'good' };
      this.render();
    };
    const install = (text) => {
      try {
        const mod = parseModText(text);
        const list = readInstalledMods().filter((entry) => entry.mod.id !== mod.id);
        const replaced = list.length !== readInstalledMods().length;
        list.push({ mod, enabled: true });
        save(list, `「${mod.name}」（${mod.version}）を${replaced ? '更新' : '追加'}しました`);
      } catch (error) {
        setStatus(error.message, 'warn');
      }
    };
    const activeIds = new Set(mods.active.map((mod) => mod.id));
    const skippedById = new Map(mods.skipped.map((entry) => [entry.id, entry.reason]));
    const reportById = new Map(mods.reports.map((report) => [report.id, report]));
    const rows = installed.map((entry, index) => {
      const mod = entry.mod;
      const report = reportById.get(mod.id);
      let state = entry.enabled === false ? '無効' : activeIds.has(mod.id) ? '読み込み済み' : skippedById.has(mod.id) ? `読み込めませんでした: ${skippedById.get(mod.id)}` : '再読み込みで反映';
      if (report) state += `（アイテム${report.added.items}・レシピ${report.added.recipes}・設備${report.added.buildings}・フェーズ${report.added.phases}）`;
      const order = mods.active.findIndex((active) => active.id === mod.id);
      return el('li', { class: 'equip-row' }, [
        el('div', { class: 'equip-row__name' }, [
          el('div', { text: `${order >= 0 ? `${order + 1}. ` : ''}${mod.name}（${mod.id} ${mod.version}）` }),
          el('div', { class: 'equip-row__meta', text: state }),
          mod.dependencies?.length ? el('div', { class: 'equip-row__meta', text: `必要なMod: ${mod.dependencies.map((dependency) => `${dependency.id}${dependency.version ? ` ${dependency.version}以上` : ''}`).join('、')}` }) : null,
          ...(report?.rejected ?? []).map((rejected) => el('div', { class: 'equip-row__meta save-note--warn', text: `読み込まなかった${rejected.kind}「${rejected.id}」: ${rejected.reason}` })),
        ]),
        el('button', { class: 'btn', type: 'button', onclick: () => {
          const list = readInstalledMods();
          list[index].enabled = list[index].enabled === false;
          save(list, `「${mod.name}」を${list[index].enabled ? '有効' : '無効'}にしました`);
        }, text: entry.enabled === false ? '有効にする' : '無効にする' }),
        el('button', { class: 'btn btn--danger', type: 'button', onclick: (event) => {
          const button = event.currentTarget;
          if (button.dataset.armed !== 'true') {
            button.dataset.armed = 'true';
            button.textContent = 'もう一度で削除';
            return;
          }
          save(readInstalledMods().filter((other) => other.mod.id !== mod.id), `「${mod.name}」を削除しました`);
        }, text: '削除' }),
      ]);
    });
    const textArea = el('textarea', { class: 'save-text', rows: 5, spellcheck: 'false', placeholder: 'ここにModのJSONを貼り付けて「貼り付けから追加」' });
    const fileInput = el('input', { type: 'file', accept: 'application/json,.json', id: 'mod-file', class: 'visually-hidden', onchange: async (event) => {
      const file = event.target.files?.[0];
      if (file) install(await file.text());
      event.target.value = '';
    } });
    return [
      this.header('Mod管理', 'ベースのファイルを書き換えずに、JSONでアイテム・レシピ・設備・フェーズを足せます。IDは「modのid:名前」の形にすると衝突しません。'),
      rows.length ? el('ul', { class: 'craft-list' }, rows) : el('p', { class: 'panel__empty', text: 'Modは入っていません。下のサンプルで試せます。' }),
      el('div', { class: 'panel__actions' }, [
        el('label', { class: 'btn', for: 'mod-file', text: 'ファイルから追加' }),
        fileInput,
        el('button', { class: 'btn', type: 'button', onclick: () => { textArea.value = JSON.stringify(SAMPLE_MOD, null, 2); }, text: 'サンプルを表示' }),
      ]),
      textArea,
      el('div', { class: 'panel__actions' }, [
        el('button', { class: 'btn', type: 'button', onclick: () => install(textArea.value), text: '貼り付けから追加' }),
        el('button', { class: 'btn btn--primary', type: 'button', onclick: async () => {
          game.saveSystem.saveToBrowser();
          await Promise.race([game.saveSystem.lastWrite?.done, new Promise((resolve) => setTimeout(resolve, 8000))]); // クラウドへ送り終えてから
          window.location.reload();
        }, text: '再読み込みして反映' }),
      ]),
      el('p', { class: 'save-note', text: '既存の動き（加工・倉庫など）で表せない特殊な設備は、JavaScriptでの拡張が必要です（プロトタイプでは未対応）。モデルを指定しない設備は汎用の箱で表示します。' }),
      status,
    ];
  }

  /** 新しいワールド（サイズ・シードを選ぶ。仕様20-1・20-2） */
  newWorldSection(setStatus) {
    const game = this.game;
    const world = game.worldConfig;
    // 選べるのは標準・広大・無限だけ（2026-12-16 ユーザー決定。legacy は古いセーブ用）
    const sizes = Object.entries(world.sizes ?? {}).filter(([, entry]) => !entry.legacy);
    const preferred = sizes.some(([id]) => id === world.size) ? world.size : world.newSize;
    // 無限ワールド（endless）は1辺の長さが無いので「どこまでも続く」と書く
    const sizeLabel = (entry) => (entry?.endless ? `${entry.name}（どこまでも続く・不安定）` : `${entry?.name ?? ''}（${entry?.side}×${entry?.side}）`);
    const select = el('select', { class: 'input', id: 'new-world-size' }, sizes.map(([id, entry]) => el('option', { value: id, text: sizeLabel(entry), selected: id === preferred ? 'selected' : null })));
    const seedInput = el('input', { class: 'input', id: 'new-world-seed', type: 'text', placeholder: '空欄でランダム（数字・文字どちらも可）' });
    const warning = el('p', { class: 'save-note save-note--warn' });
    const updateWarning = () => {
      const entry = world.sizes?.[select.value];
      warning.textContent = entry?.endless
        ? '注意: 無限ワールドは重く、端末によっては不安定です。作る前に確認画面が出ます。'
        : entry?.warning
          ? '注意: マップが非常に広大になります。設備が増えるほど負荷が大きくなり、セーブデータも大きくなる可能性があります。'
          : '';
      warning.hidden = !entry?.endless && !entry?.warning;
      button.dataset.armed = 'false';
      button.textContent = '新しいワールドを作る';
    };
    select.addEventListener('change', updateWarning);
    const button = el('button', { class: 'btn btn--primary', type: 'button', onclick: (event) => {
      const target = event.currentTarget;
      const entry = world.sizes?.[select.value];
      if (entry?.endless) {
        // 無限ワールドは危険を並べた確認画面で同意してから作る（2026-12-03 ユーザー指示）
        showEndlessWorldDialog(game, this.overlay.parentElement ?? document.body, () => {
          const seed = seedFromText(seedInput.value);
          setStatus('無限ワールドを作っています…', 'info');
          game.switchWorld({ size: select.value, seed });
        });
        return;
      }
      if (target.dataset.armed !== 'true') {
        target.dataset.armed = 'true';
        target.textContent = entry?.warning ? '警告を確認しました。もう一度押すと作成します' : 'もう一度押すと今のワールドを閉じて作成します';
        return;
      }
      const seed = seedFromText(seedInput.value);
      setStatus('新しいワールドを作っています…', 'info');
      game.switchWorld({ size: select.value, seed });
    }, text: '新しいワールドを作る' });
    updateWarning();
    return el('div', { class: 'save-section' }, [
      el('h3', { class: 'save-section__title', text: '新しいワールド' }),
      el('p', { class: 'save-note', text: `今のワールド: ${sizeLabel(world.sizes?.[world.size])}・シード ${world.seed}。今のワールドは先に保存（JSON書き出し）しておいてください。` }),
      el('label', { class: 'field' }, [el('span', { text: '大きさ' }), select]),
      el('label', { class: 'field' }, [el('span', { text: 'シード値' }), seedInput]),
      warning,
      el('div', { class: 'panel__actions' }, [button]),
    ]);
  }

  /* ---------------- クリエイティブモード（動作テスト用） ---------------- */
  renderCreative() {
    const game = this.game;
    const { data, inventory, hub } = game;
    const on = game.creative;

    const toggle = el('div', { class: 'panel__actions' }, [
      el('button', { class: `btn${on ? ' btn--primary' : ''}`, type: 'button', onclick: () => game.setCreative(!on), text: on ? 'ON（押すとOFF）' : 'OFF（押すとON）' }),
    ]);
    const note = el('p', { class: 'panel__subtitle', text: 'ONの間: 全設備が解放され、建設コスト不要（撤去してもコストは戻りません）。作業台は材料不要で即完成。設備の生産は通常どおり材料を使うので、下の「アイテムを追加」で補充してください。' });
    if (!on) return [this.header('クリエイティブモード', '動作テスト用。最初から全開放・資源不要で遊べます。'), toggle, note];

    // アイテム追加（クリックで1スタック）
    const giveable = [...data.items.values()].filter((item) => data.stackSize(item.id) > 0);
    const grid = el('div', { class: 'creative-items' }, giveable.map((item) => el('button', {
      class: 'creative-item',
      type: 'button',
      title: `${item.name}を${data.stackSize(item.id)}個追加`,
      onclick: () => {
        const added = inventory.add(item.id, data.stackSize(item.id));
        if (added === 0) game.hud.toast('持ち物がいっぱいです', 'warn');
      },
    }, [itemIcon(data, item.id, 'sm'), el('span', { class: 'creative-item__name', text: item.name }), el('span', { class: 'creative-item__count', text: inventory.count(item.id) || '' })])));

    const hubText = hub.state === HubState.ALL_DONE ? 'すべての課題が完了しています' : `現在: ${hub.currentTask?.title ?? '—'}`;
    return [
      this.header('クリエイティブモード', '動作テスト用。セーブにも記録されます。'),
      toggle,
      note,
      el('div', { class: 'save-section' }, [
        el('h3', { class: 'save-section__title', text: 'アイテムを追加（押すと1スタック）' }),
        grid,
        el('div', { class: 'panel__actions' }, [
          el('button', { class: 'btn', type: 'button', onclick: () => {
            for (const item of ['iron_ore', 'iron_ingot', 'iron_plate', 'iron_rod']) if (data.items.has(item)) inventory.add(item, data.stackSize(item) * 2);
          }, text: '鉄系素材を2スタックずつ' }),
          el('button', { class: 'btn btn--danger', type: 'button', onclick: () => inventory.clear(), text: '持ち物を空にする' }),
        ]),
      ]),
      el('div', { class: 'save-section' }, [
        el('h3', { class: 'save-section__title', text: 'Hub 課題' }),
        el('p', { class: 'save-note', text: hubText }),
        el('div', { class: 'panel__actions' }, [
          el('button', { class: 'btn', type: 'button', disabled: hub.state === HubState.ALL_DONE, onclick: () => hub.completeInstantly(), text: '現在の課題を即完了' }),
          el('button', { class: 'btn', type: 'button', disabled: hub.state === HubState.ALL_DONE, onclick: () => { while (hub.completeInstantly()); }, text: 'すべての課題を完了' }),
        ]),
      ]),
      el('div', { class: 'save-section' }, [
        el('h3', { class: 'save-section__title', text: '負荷管理' }),
        el('p', { class: 'save-note', text: game.loadGuard.suppressed ? 'このワールドでは負荷の警告を止めています（監視は続けています）。' : '負荷が危険な状態が続くと、自動で一時停止します。' }),
        el('div', { class: 'panel__actions' }, [
          el('button', { class: 'btn', type: 'button', onclick: () => {
            this.close();
            game.loadGuard.trigger([{ label: '動作確認（クリエイティブから実行）', value: '—', limit: '—' }]);
          }, text: '緊急停止を試す' }),
          game.loadGuard.suppressed ? el('button', { class: 'btn', type: 'button', onclick: () => { game.loadGuard.unsuppress(); this.render(); }, text: '警告を再び有効にする' }) : null,
        ]),
      ]),
    ];
  }

  /* ---------------- 操作説明 ---------------- */
  renderHelp() {
    // PC の欄はオプションで変えたキーを出す
    const settings = this.game.settings;
    const k = (action) => (settings?.keys[action] ?? []).map((code) => keyLabel(code)).join(' / ') || '（なし）';
    const k1 = (action) => keyLabel(settings?.keys[action]?.[0]);
    const rows = [
      ['移動', `${k1('moveUp')}${k1('moveLeft')}${k1('moveDown')}${k1('moveRight')}`, '画面左側のどこでも触ってスティック'],
      ['ダッシュ', k('dash'), 'ダッシュ（押すたびに切り替え。止まると解除）'],
      ['スライディング', k('slide'), 'スライド'],
      ['ジャンプ', k('jump'), 'ジャンプ'],
      ['調べる・採掘・実行', `${k('interact')} / 対象をクリック`, '「調べる」ボタン / 対象をタップ'],
      ['乗り降り', k('vehicle'), '案内ボタン / 降りるボタン'],
      ['リロード（銃）', k('reload'), 'リロードボタン'],
      ['構える（銃・弓、一人称）', `右クリック長押し（${k('aim')} で切り替え）。構えている間はマウスで視点・左クリックで画面の中央へ撃つ`, '「構える」ボタンで切り替え。画面をなぞって視点・攻撃ボタンで画面の中央へ撃つ'],
      ['一人称視点 ⇔ 三人称視点', `${k('view')} / 右上の目のボタン。一人称の間はマウスで視点（カーソルが外れたら画面をクリック）・画面の中央が調べる・撃つ向き。銃・弓は構えずに撃つと腰だめ`, '「視点」ボタンで切り替え。画面をなぞって視点・画面の中央の物を調べる・撃つ'],
      ['調べる対象（↓）', `マウスカーソルを合わせる（クリックでそのまま実行）/ ${k('targetLeft')} 左の隣 / ${k('targetRight')} 右の隣（名前の横の ‹ ⇄ › でも。最初は画面の左端・右端から）`, '十字キー（←→ 左右の隣。最初は左端・右端から・↑ 一番近いもの・↓ やめる）/ 対象をタップでそのまま実行'],
      ['カメラ回転（90°）', '右上の回転ボタン', '右上の回転ボタン'],
      ['カメラ自由回転', '右ドラッグ / 中ドラッグ（銃・弓を持っている間の右ボタンは構える）', '画面をドラッグ'],
      ['建築モード', k('build'), '建築'],
      ['オプション', 'Esc', '右上の歯車ボタン'],
      ['ベルトを引く', '始点・終点をクリック（Escで取消）', '始点・終点をタップ→決定'],
      ['設置・撤去する高さ', `${k1('levelUp')} 上げる / ${k1('levelDown')} 下げる`, '高さの上下ボタン'],
      ['上下の方式（階段/垂直）', k('liftMode'), '上下ボタン'],
      ['持ち物', k('inventory'), '持ち物'],
      ['ホットバー', '1〜9', 'スロットをタップ'],
      ['ソナー', k('sonar'), 'ソナーボタン'],
      ['採取（ピッケル・斧）', `鉱石・木の近くで ${k('interact')} / 対象をクリック（何を持っていても。チェーンソーを持っていると木はチェーンソーで切る）`, '鉱石・木の近くで「採掘」「伐採」ボタン / 対象をタップ'],
      ['草を摘む（道具は要らない）', `背の高い草の近くで ${k('interact')} / 対象をクリック`, '背の高い草の近くで「摘む」ボタン / 対象をタップ'],
      ['攻撃・使う（ホットバーで選んでいる物で変わる）', '左クリック（武器はカーソルで狙う。単発の銃（狙撃銃・ショットガン・拳銃など）は押したまま狙い、離すと発射・フルオートは押し続ける・バーストは1回で3発。食べ物=食べる・種=畑に蒔く。家畜・畑を押せばそちらに使う）', '大きい「攻撃・使う」ボタン（文字が持っている物で変わる。単発の銃は押したまま指をずらして向きを決め、離すと発射）'],
      ['カメラ距離', `ホイール / ${k1('zoomIn')} / ${k1('zoomOut')}`, '2本指でピンチ'],
      ['負荷表示', k('perf'), 'オプションの設定'],
    ];
    return [
      this.header('操作方法', 'スライディング中にジャンプすると、勢いを保ったまま少し速く移動できます。'),
      el('div', { class: 'help-table-wrap' }, [
        el('table', { class: 'help-table' }, [
          el('thead', {}, [el('tr', {}, [el('th', { text: '操作' }), el('th', { text: 'PC' }), el('th', { text: 'スマホ' })])]),
          el('tbody', {}, rows.map((row) => el('tr', {}, row.map((cell) => el('td', { text: cell }))))),
        ]),
      ]),
      el('h3', { class: 'save-section__title', text: 'コントローラー（Xbox 系）' }),
      el('p', { class: 'save-note', text: 'iOS・Android・Windows・Mac のブラウザで使えます。つないだら一度ボタンを押してください。画面を触るとスマホのボタン表示に戻ります。' }),
      el('div', { class: 'help-table-wrap' }, [
        el('table', { class: 'help-table' }, [
          el('thead', {}, [el('tr', {}, [el('th', { text: '場面' }), el('th', { text: '操作' })])]),
          el('tbody', {}, padHelpRows(this.game.settings).map((row) => el('tr', {}, row.map((cell) => el('td', { text: cell }))))),
        ]),
      ]),
      el('h3', { class: 'save-section__title', text: 'このプロトタイプの流れ' }),
      el('ol', { class: 'flow-list' }, [
        el('li', { text: '近くの鉄鉱石の鉱床で採掘（リズムに合わせて押すと速くなる）' }),
        el('li', { text: '建築モードで製錬炉と製作機を置く（設備なしでもHubのクラフトテーブルで手作りできる。ただし遅い）' }),
        el('li', { text: '製錬炉に鉄鉱石 → 鉄インゴット、製作機にインゴット → 鉄板' }),
        el('li', { text: 'Hubの納品端末で鉄板を納品 → 採掘機が解放' }),
      ]),
    ];
  }

  /** 毎フレーム: 開いている設備パネルの数値だけ更新（DOMは作り直さない） */
  updateFrame() {
    if (!this.current || this.transfer.dragging) return;
    if (this.current.kind === 'map') {
      this.mapView?.update();
      return;
    }
    if (this.current.kind === 'power') {
      const signature = this.game.factory.power.trippedNetworks().map((network) => network.id).join('|');
      if (this.machineSignature !== signature) {
        this.machineSignature = signature;
        this.render();
      }
      return;
    }
    if (this.current.kind === 'machine') {
      const building = this.game.factory.buildings.get(this.current.context);
      if (!building) return;
      const bar = this.panel.querySelector('[data-live="progress"]');
      if (bar) this.updateProgress(bar, building);
      // 個数が変わったら作り直す
      const stats = this.game.factory.power.networkStatsOf(building);
      const signature = `${building.input?.amount ?? 0}|${building.inputs ? Object.values(building.inputs).reduce((a, b) => a + Math.round(b), 0) : ''}|${building.output?.amount ?? 0}|${building.fuel?.amount ?? 0}|${Math.round((building.charge ?? 0) / 360)}|${Math.round(building.generating ?? 0)}|${building.powered}|${Math.round(building.fluidIn?.amount ?? 0)}|${Math.round(building.fluidOut?.amount ?? 0)}|${Math.round(building.fluidStore?.amount ?? 0)}|${building.typeId === 'pipe' || building.typeId === 'pump' ? Math.round(performance.now() / 500) : ''}|${building.slots ? building.slots.map((slot) => (slot ? 1 + Math.floor(Object.values(slot.storage).reduce((a, b) => a + b, 0) / 10) : 0)).join(',') : ''}|${building.storage ? Object.values(building.storage).reduce((a, b) => a + b, 0) + Object.keys(building.storage).length * 1e6 : ''}|${stats ? `${Math.round(stats.demand)}|${Math.round(stats.capacity)}|${stats.powered}|${stats.tripped}` : ''}`;
      const typing = this.panel.contains(document.activeElement) && document.activeElement.matches('input, select');
      if (this.machineSignature !== signature && !typing) {
        this.machineSignature = signature;
        this.render();
      }
    }
    if (this.current.kind === 'train') {
      const train = this.game.rail.trains.get(this.current.context);
      const signature = train ? `${train.status}|${train.scheduleIndex}|${train.wagons.map((wagon) => (wagon.cargo ? 1 : 0)).join('')}|${Math.round(train.speed * 3.6 / 5)}` : 'none';
      if (this.machineSignature !== signature) {
        this.machineSignature = signature;
        this.render();
      }
    }
    if (this.current.kind === 'vehicle') {
      const vehicle = this.game.vehicles.vehicles.get(this.current.context);
      const signature = vehicle ? `${Boolean(vehicle.cargo)}|${this.game.vehicles.cargoCount(vehicle)}|${Boolean(this.game.vehicles.nearbyContainer(vehicle))}|${Math.round(Math.abs(vehicle.speed ?? 0) * 3.6)}|${vehicle.auto}|${vehicle.status}|${vehicle.stopIndex}|${vehicle.lineId}` : 'none';
      if (this.machineSignature !== signature) {
        this.machineSignature = signature;
        this.render();
      }
    }
    if (this.current.kind === 'machine') {
      const live = this.panel.querySelector('[data-live="challenge"]');
      if (live) {
        const text = this.challengeStatus();
        if (live.textContent !== text) live.textContent = text;
      }
      const building = this.game.factory.buildings.get(this.current.context);
      if (this.game.data.buildings.get(building?.typeId)?.kind === 'challenge_terminal') {
        const challenge = this.game.hub.challenge;
        const signature = `${building.id}|${challenge.active?.name ?? ''}|${Object.values(challenge.cleared).join(',')}|${challenge.randomCleared}`;
        const sameBuilding = this.challengeSignature?.startsWith(`${building.id}|`);
        if (this.challengeSignature !== signature) {
          this.challengeSignature = signature;
          if (sameBuilding) this.render();
        }
      }
    }
    if (this.benchCraft) {
      const bench = this.panel.querySelector('[data-live="craft-bench"]');
      if (bench) this.updateCraftBench(bench, this.benchCraft);
    }
    if (this.current.kind === 'hub') {
      const hub = this.game.hub;
      // 状態（打ち上げ・帰還・ランダムタスク）が変わったら作り直す
      const signature = `${hub.state}|${hub.launch ? 1 : 0}|${hub.shuttle ? 1 : 0}|${hub.history.length}|${hub.tickets}|${hub.randomTask.signature}|${hub.dayClock?.day ?? 0}`;
      if (this.hubSignature !== signature && !this.transfer.dragging) {
        this.hubSignature = signature;
        if (this.hubTab === 'deliver' || this.hubTab === 'shop') this.render();
      }
      const line = this.panel.querySelector('[data-live="shuttle"]');
      const text = hub.launch ? '打ち上げ中…' : `シャトル往復中… 帰還まで${hub.shuttleSecondsLeft}秒（この間に次の作業を選べます）`;
      if (line && line.textContent !== text) line.textContent = text;
      const waiting = this.panel.querySelector('.launch-button--panel .launch-button__text');
      if (waiting && hub.shuttle && !hub.launch) waiting.textContent = `シャトル帰還待ち（${hub.shuttleSecondsLeft}秒）`;
    }
  }
}

/** ガンスミス台の製作タブ [id, 表示名]。銃の id は items.json の equip.family（アイテムツリーの枠） */
const GUN_CRAFT_TABS = [
  ['black', '黒色火薬'],
  ['pistol', 'ピストル'],
  ['smg', 'SMG'],
  ['rifle', 'ライフル'],
  ['sniper', 'スナイパーライフル'],
  ['shotgun', 'ショットガン'],
  ['lmg', 'LMG'],
  ['attachment', 'アタッチメント'],
  ['ammo', '弾薬'],
];
/** 製造国の並び（アイテムツリーの順） */
const GUN_COUNTRIES = ['アメリカ', 'ドイツ', 'ソ連・ロシア', '日本', 'その他'];

/** 製作のレシピを タブ → 小分け → レシピ に分ける。小分けの無いタブ（弾薬）は '' に入れる */
function gunCraftGroups(data, recipes) {
  const groups = new Map();
  for (const recipe of recipes) {
    const { equip, attachment } = data.items.get(recipe.outputs[0].item) ?? {};
    let place = ['ammo', ''];
    if (attachment) place = ['attachment', ATTACHMENT_SLOTS.find((slot) => slot.id === attachment.slot)?.name ?? 'その他'];
    else if (equip?.gunClass) place = equip.blackPowder ? ['black', equip.classLabel] : [equip.family, equip.country ?? 'その他'];
    const [tab, sub] = place;
    if (!groups.has(tab)) groups.set(tab, new Map());
    const subs = groups.get(tab);
    if (!subs.has(sub)) subs.set(sub, []);
    subs.get(sub).push(recipe);
  }
  for (const [tab, subs] of groups) {
    if (GUN_COUNTRIES.some((name) => subs.has(name))) groups.set(tab, new Map([...subs].sort(([x], [y]) => GUN_COUNTRIES.indexOf(x) - GUN_COUNTRIES.indexOf(y))));
  }
  return groups;
}

/** アタッチメントの効果の書き方（ガンスミス台） */
/** アタッチメントの効果の短い説明 */
function attachmentText(att) {
  const parts = [];
  const pct = (value) => `${Math.round(Math.abs(value) * 100)}%`;
  if (att.zoom) parts.push(`倍率×${att.zoom}`);
  if (att.noticeRange != null) parts.push(`気づかれる距離${att.noticeRange}マス`);
  if (att.recoil) parts.push(`反動${pct(att.recoil)}${att.recoil < 0 ? '軽減' : '増加'}`);
  if (att.recoilRecovery) parts.push('反動の戻り向上');
  if (att.aimSpeed) parts.push(`構え${pct(att.aimSpeed)}速く`);
  if (att.raiseSpeed) parts.push('構え速度上昇');
  if (att.flash != null) parts.push('マズルフラッシュ減少');
  if (att.hipSpread) parts.push('腰撃ち精度低下');
  if (att.adsSpread) parts.push('構え時のブレ増加');
  if (att.adsMoveSpread) parts.push('移動中のADS精度低下');
  if (att.adsMoveSpeed) parts.push('ADS中の移動速度低下');
  return parts.join('・');
}
