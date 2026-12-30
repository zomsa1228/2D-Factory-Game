/**
 * panels.js
 * 画面中央に開くパネル類: 持ち物、設備、Hub納品、セーブ・ロード、オプション（設定・操作設定・操作説明・Mod）。
 * 一度に開くのは1つだけ。パネルを開いている間もゲーム内時間は進む（止めるのは一時停止 pauseMenu.js だけ）。
 */
import { powerShortText, wireLength } from '../systems/power.js';
import { levelGapText } from '../systems/conveyor.js';
import { seedFromText, cleanWorldName, WORLD_NAME_MAX } from '../systems/worldSession.js';
import { renderEnding } from './ending.js';
import { el, itemIcon, formatNumber } from './dom.js';
import { PowerView } from './powerView.js';
import { MapView } from './mapView.js';
import { ATTACHMENT_SLOTS, FIRE_MODE_NAMES } from '../systems/gunsmith.js';
import { HubState, progressText } from '../systems/hub.js';
import { storageOf, isStorageDef, StorageBox, sortCounts } from '../systems/storage.js';
import { HeroPreview } from '../render/hero/heroPreview.js';
import { itemSortCompare } from '../systems/inventory.js';
import { StackTransfer, inventorySlot, boxStacks, boxSlot, bufferSlot } from './stackTransfer.js';
import { GATE_ROLES, formatTime } from '../systems/timing.js';
import { isFluidItem } from '../systems/fluids.js';
import { TRANSFORMER_MODES, REPEATER_DELAYS, repeaterDelayText } from '../systems/farmWorld.js';
import { AUTOSAVE_CHOICES, CompatibilityError, describeCompatibility, saveHeadline, formatSaveDate, toAsciiJson } from '../systems/saveSystem.js';
import { qrTransferSection } from './qrTransfer.js';
import { saveStore } from '../core/saveStore.js';
import { showEndlessWorldDialog } from './endlessWorldDialog.js';
import { showConfirmDialog } from './confirmDialog.js';
import { LINE_KINDS } from '../systems/lines.js';
import { RouteMap } from './routeMap.js';
import { insertWagon, canRunBothWays } from '../systems/rail.js';
import { AUDIO_BUSES } from '../core/audio.js';
import { BGM_CREDITS } from '../systems/bgm.js';
import { icon } from './icons.js';
import { ItemPopup, renderCodex, renderUnlocks, taskProgress } from './codex.js';
import { overviewSignature, renderHubRecord, renderHubUpgrade, renderOverview } from './giantHubUi.js';
import { padHint, padGlyph, PAD_WORDS } from './padGlyphs.js';
import { guide, guideText, inputMode } from './inputGuide.js';
import { KEY_ACTIONS, PAD_ACTIONS, PAD_BINDABLE, keyLabel, isReservedKey, FP_FOV_RANGE } from '../systems/gameSettings.js';
import { SCAN_KINDS } from '../systems/equipmentTools.js';
import { GEAR_SLOTS } from '../systems/gear.js';
import { TOOL_TARGETS } from '../systems/handTools.js';
import { readInstalledMods, writeInstalledMods, parseModText, SAMPLE_MOD } from '../core/modLoader.js';
import { SCALE_MAX, SCALE_MIN, autoViewScale, confirmViewScale, textZoom, viewMetrics, viewScale } from './viewScale.js';

const PURITY_NAMES = { low: '低純度', normal: '通常純度', high: '高純度' };
const FEATURE_NAMES = { cloud_storage: 'クラウド倉庫をどこからでも使える機能' };

/** 液体の量（小数）を表示用に丸める */
/** 品物 → 数 の Map の合計 */
function sumCounts(counts) {
  return [...counts.values()].reduce((sum, amount) => sum + amount, 0);
}

function roundBuffer(buffer) {
  return buffer ? { item: buffer.item, amount: Math.round(buffer.amount * 10) / 10 } : null;
}

/** 操作説明のコントローラー表（割り当ては src/input/gamepad.js。探索のボタンはオプションで変えた割り当てを出す） */
function padHelpRows(settings) {
  const b = (action) => (settings?.pad[action] ?? []).map((name) => PAD_WORDS[name] ?? name).join('・') || '（なし）';
  return [
    ['探索', `左スティック 移動 / 右スティック カメラ / ${b('jump')} ジャンプ / ${b('targetNearest')} 一番近い物を選ぶ / ${b('interact')} 調べる・採掘・乗る / ${b('build')} 建築`],
    ['探索', `${b('attack')} 攻撃・使う（ホットバーで選んでいる物で変わる。武器=攻撃、食べ物=食べる、種=蒔く、道具=近くの物に使う、素手=選んだ施設を開く）/ 十字↓ ソナー / ${b('reload')} リロード（銃を持っている間。「調べる」と同じボタンなら、短く押すとリロード・長く押すと調べる）/ ${b('melee')} 銃で殴る（銃剣付きは突く・長押しで突撃）/ LT を押しながら十字→ 射撃モード / ${b('dash')} ダッシュ（ダッシュ中にもう一度でスライディング、止まって長押しでしゃがむ）/ 銃・弓を持っている間は LT 長押しで構える（一人称・右スティックで狙う）/ ${b('hotbarPrev')}・${b('hotbarNext')} ホットバー / 十字←→ 調べる対象の左右切り替え / LB＋右スティック上下 カメラの距離（一番近いときにもう一度上で一人称視点、一人称視点の下で三人称。十字↑でも近づく）/ メニュー(≡) オプション`],
    ['調べる対象', `↓ の付いた設備などを ${b('interact')} で調べる / ${b('targetNearest')} 一番近い物 / 十字←→ 左右の隣の対象に切り替え`],
    ['手に持つ道具', '選ばずに、近くの物へ使う。ピッケル=鉱石 / 斧=木 / クワ=畑（耕す・収穫・肥料）/ 鎌=周りの草 / 素手（ホットバーの端の先）=設備・乗り物を選ぶ（扉は道具を持ったままでも開く）'],
    ['メニュー', `${b('inventory')} 持ち物 / メニュー(≡) オプション（設定・操作設定・Mod。マップと、セーブ・電力・図鑑などの「メニュー」もここから）`],
    ['運転', `RT アクセル / LT ブレーキ（止まると後退）/ 左スティック ハンドル / A 強ブレーキ / B 降りる / ${b('inventory')} 積み荷（積み荷の無い乗り物は持ち物）/ 右スティック カメラ / LB＋右スティック上下 カメラの距離 / 十字↓ ソナー`],
    ...PAD_HELP,
  ];
}

const PAD_HELP = [
  ['建築', '画面中央の照準に置く / A 設置（押したまま動かすとなぞって敷く）/ B 青いマスを消す・取消・終了 / X 設備を回転 / Y 撤去 / メニュー(≡) オプション'],
  ['建築', '左スティック 照準（視点）を動かす / 右スティック ←→ 視点を回す・↑↓ ズーム / 十字キー 置く場所を1マスずつ動かす（ベルトの終点では青いマスの方へ押すと伸ばす）/ LB・RB 設備（端で隣の分類へ）/ LT・RT 高さ / 左スティック押し込み 上下の方式 / 右スティック押し込み カーブ（ベルト）/ ビュー 縦スライス'],
  ['採掘', 'A・X・RT 叩く / B やめる'],
  ['画面', '十字・左スティック 選ぶ（選択式・スライダーは左右で変える）/ A 決定 / B・メニュー(≡) 閉じる / LB・RB タブ / 右スティック スクロール'],
  ['製作', 'X・RT 長押し 押している間だけ製作（短く押すと連続製作の切り替え）'],
  ['マップ', '右スティック 動かす / LT・RT 縮尺 / X 真ん中（十字）に目印'],
  ['工場の見渡し', 'スティック 動かす / LT・RT 遠ざける・近づける / B 終える'],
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
    this.itemPopup = new ItemPopup(game, this.panel, this.overlay);
    root.append(this.overlay);

    game.inventory.onChange(() => this.refresh());
    game.events.on('hub:changed', () => this.refresh());
    game.events.on('craft:changed', (detail) => {
      if (detail?.full) game.hud.toast(`${detail.full.name}: 持ち物がいっぱいのため止まりました`, 'warn');
      if (detail?.crafted) this.flyCrafted(detail.crafted);
      this.refresh();
    });
    // 返した品物が持ち物に入りきらなかったとき（作業の切り替え・ランダム課題の引き直し・乗り物の回収など）
    game.events.on('hub:overflow', ({ toCloud, lost }) => {
      if (Object.keys(toCloud).length) game.hud.toast(`持ち物に入りきらない ${this.itemList(toCloud)} はクラウド倉庫へ入れました`, 'info');
      if (Object.keys(lost).length) game.hud.toast(`持ち物もクラウド倉庫もいっぱいで、${this.itemList(lost)} が失われました`, 'warn');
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
    /** ターミナル・駅の画面のタブ（settings / lines）。開くたびに、駅は路線図・ターミナルは設定から始める */
    this.stopTab = 'settings';
    this.routeMap = new RouteMap(this);
    /** オプション画面のタブ（settings / controls / help / mods）と、割り当てを待っている欄 */
    this.optionsTab = 'settings';
    this.bindingCapture = null;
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
    if (kind === 'machine' && !(this.current?.kind === kind && this.current.context === context)) {
      const building = this.game.factory.buildings.get(context);
      const station = this.game.data.buildings.get(building?.typeId)?.kind === 'station';
      this.stopTab = station ? 'lines' : 'settings'; // 駅を開くと、まず路線図が出る（仕様 #669）
      if (station) this.routeMap.select('train', null);
      else this.routeMap.select('truck', this.game.lines.ofKind('truck').find((line) => this.game.lines.hasStop(line, context))?.id ?? null);
    }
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
    this.itemPopup.hide();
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
    if (!this.current || this.current.kind === 'save' || this.current.kind === 'help' || this.current.kind === 'mods' || this.current.kind === 'options' || this.current.kind === 'menu' || this.current.kind === 'codex' || this.current.kind === 'ending') return;
    // アイテムをドラッグしている間は作り直さない（離したら作り直す）
    if (this.transfer?.dragging) {
      this.pendingRender = true;
      return;
    }
    // 路線の項目を並び替えている間も同じ
    if (this.routeMap.dragging) return;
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
      menu: () => this.renderMenu(),
      mods: () => this.renderMods(),
      sonar: () => this.renderSonarPicker(),
      scanner: () => this.renderScannerPicker(),
      cloud: () => [this.header('クラウド倉庫', 'どこからでも出し入れできます。'), ...this.renderCloud()],
      help: () => this.renderHelp(),
      creative: () => this.renderCreative(),
      ending: () => renderEnding(this),
      vehicle: () => this.renderVehicle(this.current.context),
      train: () => this.renderTrain(this.current.context),
      routes: () => [this.header('路線図', '鉄道の全部の路線です。線か一覧の路線を押すと、停車する駅の順番を直せます。'), ...this.routeMap.render(null)],
      codex: () => renderCodex(this),
      power: () => (this.powerView ??= new PowerView(this.game)).render(this, this.current.context),
      map: () => (this.mapView ??= new MapView(this.game)).render(),
    };
    const previousBench = this.benchCraft;
    this.benchCraft = null;
    const transfer = this.transfer;
    if (transfer.dragging) transfer.endDrag();
    transfer.begin();
    const listScroll = this.panel.querySelector('.route-map__side')?.scrollTop ?? 0;
    const children = renderers[kind]().filter(Boolean);
    if (kind === 'machine') children.splice(1, 0, ...this.levelGapNotes(this.current.context));
    this.overlay.classList.toggle('is-top', kind === 'hub'); // タブで中身の高さが変わっても、タブの位置を動かさない
    // 倉庫・設備・乗り物: 下に持ち物の枠を並べ、枠どうしでドラッグして出し入れする
    if (kind === 'train') children.push(...this.trainContainerSection(this.current.context));
    if (['machine', 'vehicle', 'train', 'hub', 'cloud'].includes(kind) && transfer.hasExternal()) children.push(...this.inventoryTransferSection());
    transfer.finish();
    this.panel.replaceChildren(...children);
    this.panel.classList.toggle('panel--routes', Boolean(this.panel.querySelector('.route-map__map')));
    const routeSide = this.panel.querySelector('.route-map__side');
    if (routeSide) routeSide.scrollTop = listScroll;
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
    this.itemPopup.onRendered();
    this.game.tutorialGuide?.onPanelRendered(); // チュートリアルの案内を画面の中へ（タイトルのオプションには無い）
  }

  /** reserve: 同じ画面のほかのタブの説明。いちばん長い物の高さを空けておき、タブを替えても下がずれないようにする */
  header(title, subtitle, reserve = []) {
    const text = subtitle ? guide('p', 'panel__subtitle', subtitle) : null;
    const spacers = reserve.map((other) => {
      const node = guide('p', 'panel__subtitle', other);
      node.setAttribute('aria-hidden', 'true');
      return node;
    });
    return el('header', { class: 'panel__header' }, [
      el('div', {}, [el('h2', { class: 'panel__title', text: title }), spacers.length ? el('div', { class: 'panel__subtitles' }, [text, ...spacers]) : text]),
      this.closeButton(),
    ]);
  }

  /** 搬出入口とベルトが段違いで、つながっていないことの知らせ（2.75.0） */
  levelGapNotes(buildingId) {
    const { factory, data } = this.game;
    const building = factory.buildings.get(buildingId);
    if (!building) return [];
    const texts = factory.conveyor.levelGapsOf(building).map((gap) => levelGapText(gap, data.buildings.get(gap.machine.typeId).name));
    return [...new Set(texts)].map((text) => el('p', { class: 'panel__subtitle is-warn', text }));
  }

  /** 右上の✕（2026-12-09 ユーザー「閉じれるUIの右上に❌を実装するのを基礎ルール」） */
  closeButton(extraClass = '') {
    return el('button', { class: `btn btn--icon panel__close ${extraClass}`.trim(), type: 'button', 'aria-label': '閉じる', title: '閉じる（Esc）', onclick: () => this.close() }, [icon('x'), padHint('B', null, 'btn__padbadge')]);
  }

  /** 品物の一覧の文字（鉄板×12・銅線×3） */
  itemList(counts) {
    return Object.entries(counts).map(([item, amount]) => `${this.game.data.itemName(item)}×${amount}`).join('・');
  }

  /** 取り消せない操作・物が失われる操作の前に確かめる（仕様 #712） */
  confirm(options) {
    showConfirmDialog(this.overlay.parentElement ?? document.body, options);
  }

  /** 失われる物を「石炭 5個と水 30.0 m³」の形にする。contents は { item, amount }（空の物は飛ばす） */
  lossText(contents) {
    const { data } = this.game;
    return contents.filter((entry) => entry?.item && entry.amount > 0)
      .map((entry) => `${data.itemName(entry.item)} ${isFluidItem(data, entry.item) ? `${formatNumber(entry.amount, 1)} m³` : `${formatNumber(entry.amount, 0)}個`}`)
      .join('と');
  }

  /** 液体を捨てる前の確認と、捨てた後の音・通知。fluid は { item, amount } */
  confirmDump(fluid, from, dump) {
    const text = `${this.game.data.itemName(fluid.item)} ${formatNumber(fluid.amount, 1)} m³`;
    this.confirm({
      title: `${from}の中身を捨てますか？`,
      text: `${text} が消えます。元には戻せません。`,
      confirm: '捨てる',
      onConfirm: () => {
        dump();
        this.game.audio?.play('waterDrop');
        this.game.hud.toast(`${text} を捨てました`, 'good');
        if (this.isOpen) this.render();
      },
    });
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
    const detail = guide('p', 'inventory-detail', picked
      ? `${data.itemName(picked.itemId)} ×${picked.amount}（全部で ${inventory.count(picked.itemId)}）。${pickedGear ? `左の「${data.itemName(picked.itemId)}」の装備枠を押すと装備します。` : ''}動かす先の枠を押してください`
      : stacks.some(Boolean) ? '<kb>枠をドラッグするか、押して選んでから別の枠を押すと移動できます。</kb><touch>枠を押して選んでから別の枠を押すか、長押ししてドラッグすると移動できます。</touch><pad>[A]で枠を選び、移動先の枠で[A]を押すと移動できます。</pad>選んだら下の帯で数を決めて分けられます' : 'まだ何も持っていません。鉄鉱石の鉱床に近づいて採掘しましょう。', { 'aria-live': 'polite' });
    const grid = this.inventoryGrid();
    return [
      this.header('持ち物', `${inventory.usedStacks()} / ${inventory.maxStacks} 枠を使用（1枠64個まで）`),
      el('div', { class: 'panel__actions inventory-tools' }, [
        this.sortButton('inventory'),
        el('button', { class: 'btn btn--sm btn--labeled', type: 'button', title: '見つけた物を図鑑で見る', onclick: () => this.open('codex') }, [icon('book-open', { size: 15 }), el('span', { class: 'btn__label', text: '図鑑を開く' })]),
      ]),
      el('div', { class: 'inventory-layout' }, [
        this.renderGearWindow(),
        el('div', { class: 'inventory-main' }, [grid, detail]),
      ]),
      ...this.renderEquipment(),
      this.game.factory.features.has('cloud_storage')
        ? el('button', { class: 'btn', type: 'button', onclick: () => this.open('cloud'), text: 'クラウド倉庫を開く' })
        : null,
    ];
  }

  /**
   * 整理ボタン（2026-12-12/12-15 ユーザー）: 同じアイテムをまとめ、並べ替えて空き枠を詰める。
   * 並べ方はオプション→設定→表示の「整理ボタンの並べ方」（種類順・名前順）。
   * 名前はどの箱でも同じ「整理」（仕様 #687）。
   * @param {'inventory'|object} target 'inventory' か、種類ごとの合計で持つ箱の中身（{ item: 個数 }）
   * @param {string} place 読み上げ用の、どの箱の整理か
   */
  sortButton(target, place = '持ち物') {
    const game = this.game;
    const mode = game.settings?.get('sortMode') ?? 'kind';
    const modeName = mode === 'name' ? '名前順' : '種類順';
    return el('button', { class: 'btn btn--sm btn--labeled sort-button', type: 'button', disabled: target !== 'inventory' && Object.keys(target).length < 2, 'aria-label': `整理（${modeName}）: ${place}`, title: `整理: 同じアイテムをまとめて${modeName}に並べ、空き枠を詰めます（並べ方はオプション→設定で切り替え）`, onclick: () => {
      const compare = itemSortCompare(game.data, mode);
      if (target === 'inventory') game.inventory.sortBy(compare);
      else sortCounts(target, compare);
      this.transfer.pick = null;
      game.audio?.play('click');
      this.render();
    } }, [icon('arrow-down-wide-narrow', { size: 15 }), el('span', { class: 'btn__label', text: `整理（${modeName}）` })]);
  }

  /** 「全部取り出す」ボタン（箱の中身を持ち物へ。入りきらない分は残る） */
  takeAllButton(group, counts, place) {
    return el('button', { class: 'btn btn--sm take-all', type: 'button', disabled: !Object.keys(counts).length, 'aria-label': `全部取り出す: ${place}`, onclick: () => this.transfer.takeAll(group), text: '全部取り出す' });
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
        this.sortButton('inventory'),
      ]),
      this.inventoryGrid(),
      guide('p', 'panel__subtitle xfer-help', '<kb>アイコンをドラッグして出し入れ。右クリックで半分を選ぶ、Shift＋クリックかダブルクリックで反対側へ全部送る。押して選ぶと数を決めて分けられます。</kb><touch>アイコンを長押ししてドラッグで出し入れ。押して選ぶと下の帯で数を決め、置きたい枠を押して移動・分割できます。</touch><pad>[A]で枠を選び、移動先の枠で[A]を押すと移動。選んだら下の帯で数を決めて分けられます。</pad>'),
    ];
  }

  /** 列車のコンテナ車に載っているコンテナの中身（手で出し入れできる） */
  trainContainerSection(trainId) {
    const train = this.game.rail.trains.get(trainId);
    if (!train) return [];
    const stacks = this.game.rail.containerStacks;
    const at = (i) => (train.reversed ? train.wagons.length - 1 - i : i);
    const parts = [];
    train.wagons.forEach((_, i) => {
      const wagon = train.wagons[at(i)];
      ['cargo', 'cargo2'].forEach((field, n) => {
        const cargo = wagon[field];
        if (!cargo?.storage) return;
        const label = `${i + 2}両目のコンテナ${wagon.cargo2 !== undefined || field === 'cargo2' ? (n ? '②' : '①') : ''}`;
        parts.push(...this.boxSection(`wcargo-${train.id}-${at(i)}-${field}`, cargo.storage, stacks, { label, className: 'slot-grid--box-small', small: true }));
      });
    });
    return parts.length ? [el('h3', { class: 'panel__section', text: 'コンテナの中身' }), ...parts] : [];
  }

  /**
   * 箱ひとつ分の画面（見出し・使用量・「全部取り出す」・「整理」・枠）。倉庫・クラウド倉庫・荷台・コンテナ・荷物置き場で共通（仕様 #685・#687）
   * @param {{ label: string, small?: boolean }} options label は箱の名前。ほかは boxGrid と同じ
   */
  boxSection(group, counts, stacks, options) {
    const box = new StorageBox(counts, stacks, (item) => this.game.data.stackSize(item));
    const title = `${options.label}（${options.unlimited ? '' : `${box.usedStacks()} / ${stacks} スタック・`}合計 ${box.total()} 個）`;
    return [
      el('div', { class: 'xfer-inv-head' }, [
        options.small ? el('p', { class: 'xfer-box-title', text: title }) : el('h3', { class: 'panel__section xfer-inv-title', text: title }),
        el('div', { class: 'xfer-box-tools' }, [this.takeAllButton(group, counts, options.label), this.sortButton(counts, options.label)]),
      ]),
      this.boxGrid(group, counts, stacks, options),
    ];
  }

  /** 種類ごとの合計で持つ箱（倉庫・コンテナ）の枠 */
  boxGrid(group, counts, stacks, options = {}) {
    const { data } = this.game;
    const box = new StorageBox(counts, stacks, (item) => data.stackSize(item));
    const list = boxStacks(counts, (item) => data.stackSize(item));
    const grid = el('div', { class: `slot-grid slot-grid--storage${options.named ? ' slot-grid--named' : ''}${options.className ? ` ${options.className}` : ''}`, 'aria-label': options.label ?? '中身' });
    const count = Math.max(stacks, list.length);
    for (let index = 0; index < count; index += 1) {
      grid.append(this.transfer.slot(`${group}:${index}`, boxSlot(box, group, list, index, options), { named: options.named, label: list[index] ? undefined : `${options.label ?? '中身'}の空き枠` }));
    }
    return grid;
  }

  /**
   * 装備ウィンドウ: キャラの全身の周りに 頭・胴・手・足 の枠（まだ入れられる物はない）と、
   * 装備枠（バッグ・パラシュート）: 持ち物の枠で選んでから押すと装備、装備中に押すと外して持ち物へ戻す。
   * 「手」の枠には、ホットバーで今手に持っている物を出す（2026-12-23。ピッケル・斧はここへ移った）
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
          if (result.ok) this.game.hud.toast(result.slotId ? `${data.itemName(gear.itemIn(result.slotId))}を装備しました` : `${data.itemName(result.itemId)}を外しました`, 'good');
          else this.game.hud.toast(result.reason, 'warn');
          this.render();
        },
      }, [
        el('span', { class: 'gear-slot__box' }, [itemId ? itemIcon(data, itemId) : icon(def.icon, { size: 18 })]),
        el('span', { class: 'gear-slot__label', text: def.label }),
      ]);
    };
    const handSlot = () => {
      const { hotbar } = this.game;
      const entry = hotbar.selectedEntry;
      const held = hotbar.isAvailable(entry) ? entry.item : null;
      return el('div', { class: `gear-slot gear-slot--hand${held ? ' gear-slot--tool is-filled' : ''}`, title: held ? `手に持っている物: ${data.itemName(held)}（ホットバーで持ち替えます）` : '素手（ホットバーで持ち替えます）' }, [
        el('span', { class: 'gear-slot__box' }, [held ? itemIcon(data, held) : icon('hand', { size: 18 })]),
        el('span', { class: 'gear-slot__label', text: '手' }),
      ]);
    };
    // 2026-12-30 ユーザー決定: 全身の絵から、操作キャラと同じ3Dモデルに戻す（回す・顔が追う・手の道具）
    this.heroPreview ??= new HeroPreview(this.game);
    const section = el('section', { class: 'gear-window', 'aria-label': '装備' }, [
      this.heroPreview.show(),
      slot('head', '頭', 'hard-hat'),
      slot('body', '胴', 'shirt'),
      handSlot(),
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
      const stats = equip.type === 'tool'
        ? `手に持って使うと、${equip.target === 'grass' ? '周りの草をまとめて刈れる' : equip.target === 'lake' ? '池・川・海の水をくんで水パックにできる' : equip.target === 'trough' ? '近くの水源に水を入れられる' : `近くの${TOOL_TARGETS[equip.target].noun}に使える`}`
        : equip.type === 'feed'
        ? '家畜の餌'
        : equip.type === 'seed'
        ? '耕した畑に蒔く'
        : equip.type === 'food'
        ? `回復 ${equip.heal}`
        : equip.type === 'chainsaw'
        ? `伐採・半径 ${equip.radius}m・燃料 ${data.itemName(equip.fuel)}`
        : equip.type === 'rock_bomb' || equip.type === 'detonator'
        ? `足元に置く・爆発の半径 ${equip.radius}マス${equip.damage ? `・威力 ${equip.damage}` : ''}`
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
        : guide('p', 'panel__empty', '武器と道具は装備製作台、銃のアタッチメントはガンスミス台で作れます。食べ物（目玉焼き・焼き魚など）は調理機で作れます（手に入れると空きスロットへ自動で入ります）。ピッケルは鉱石、斧は木、クワは畑、鎌は草を、ホットバーで手に持っている間だけ選べます。手を空けると設備を選べます。ソナーは{sonar}でいつでも使えます。'),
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

    if (def.kind === 'belt') return this.renderBelt(building);
    if (def.kind === 'generator') return [this.header(def.name, def.description), ...this.renderGenerator(building)];
    if (def.kind === 'battery') return this.renderBattery(building, def);
    if (def.hose || def.kind === 'water_inlet' || def.kind === 'water_trough') return this.renderWatering(building, def);
    if (def.kind === 'pole' || def.kind === 'wire') return this.renderPoleOrWire(building, def);
    if (def.kind === 'splitter' || def.kind === 'merger') return this.renderSplitter(building, def);
    if (isStorageDef(def)) return this.renderStorage(building, def);
    if (def.kind === 'transformer') return this.renderTransformer(building, def);
    if (def.kind === 'repeater') return this.renderRepeater(building, def);
    if (def.kind === 'gate') return this.renderGate(building, def);
    if (def.kind === 'pipe') return this.renderPipe(building, def);
    if (def.kind === 'pump') return this.renderPump(building, def);
    if (def.kind === 'fluid_tank') return this.renderTank(building, def);
    if (def.kind === 'fluid_extractor') return this.renderFluidExtractor(building, def);
    if (def.kind === 'station') return this.renderStopPanel(building, def, 'train');
    if (def.kind === 'truck_terminal') return this.renderStopPanel(building, def, 'truck');
    if (def.id === 'container_loader') return this.renderStopPanel(building, def, 'truck');
    if (def.kind === 'cargo_platform') return this.renderPlatform(building, def);
    if (def.kind === 'rail') return [this.header(def.name, def.description), el('p', { class: 'panel__subtitle', text: `つながっている線路: ${(def.gauge === 2 ? (() => { const r = this.game.rail; r.s = 2; const n = r.railNeighbors(Math.floor(building.x / 2), Math.floor(building.z / 2)).length; r.s = 1; return n; })() : this.game.rail.railNeighbors(building.x, building.z).length)} 方向` })];
    if (def.kind === 'cloud_io') return this.renderCloudIo(building, def);
    if (def.kind === 'challenge_terminal') return this.renderChallenge(building, def);
    if (def.kind === 'challenge_emitter' || def.kind === 'challenge_intake') return [this.header(def.name, def.description), el('p', { class: 'panel__subtitle', text: this.game.hub.challenge.active ? `チャレンジ「${this.game.hub.challenge.active.name}」中: 毎分${this.game.hub.challenge.rate} / ${this.game.hub.challenge.active.target}個` : 'チャレンジは行われていません' })];
    if (def.kind === 'cloud_terminal') return this.renderCloudTerminal(def);
    if (def.kind === 'base_terminal') return this.renderBaseTerminal(building, def);
    if (def.kind === 'rail_signal') {
      const aspect = building.railAspect === 'stop' ? '赤（先の区間に列車がいます）' : building.railAspect === 'clear' ? '緑（先の区間は空いています）' : '線路の隣にありません（線路の横に置き直してください）';
      return [this.header(def.name, def.description), el('p', { class: 'panel__subtitle', text: `いまの表示: ${aspect}` })];
    }
    if (def.kind === 'target') {
      const down = this.game.combat.down.has(building.id);
      return [this.header(def.name, def.description), el('p', { class: 'panel__subtitle', text: down ? '倒れています（まもなく起き上がります）' : `体力 ${building.hp ?? def.hp} / ${def.hp}` })];
    }
    if (def.kind === 'gunsmith') return this.renderGunsmith(building, def);
    // クラフトテーブル（2026-12-16）: Hub の「クラフトテーブル」タブと同じ手作り
    if (def.kind === 'craft_table') {
      return this.renderCraftStation(this.game.handcraft, def);
    }
    if (def.kind === 'workshop') {
      return this.renderCraftStation(this.game.equipCraft, def);
    }
    if (def.kind === 'space_elevator') return [this.header(def.name, def.description), ...this.renderElevator(building, def)];
    if (def.kind === 'foundation') return [this.header(def.name, def.description), el('p', { class: 'panel__subtitle', text: building.paint ? `塗装: ${this.game.data.buildings.get(`paint_${building.paint.pattern}`)?.name ?? building.paint.pattern}` : '塗装なし' })];

    if (def.kind === 'miner') {
      const node = factory.nodeOf(building.nodeId);
      content.push(
        this.header(def.name, `${data.itemName(node.resource)}の鉱床・${PURITY_NAMES[node.purity]}`),
        el('div', { class: 'machine-flow' }, [
          this.statBlock('採掘速度', `毎分${formatNumber(factory.minerItemsPerMinute(building), 1)}個`),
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
          this.changeRecipe(building, event.target.value);
        },
      }, [
        // 作り方がなくなって止まっている設備（fuelMigration.js の migrateOldRecipes）
        recipe ? null : el('option', { value: '', selected: true, disabled: true, text: 'レシピを選んでください' }),
        ...recipes.map((entry) => el('option', { value: entry.id, selected: entry.id === building.recipeId, text: entry.name })),
      ]);

      const recipeText = recipe
        ? `${recipe.inputs.map((entry) => `${data.itemName(entry.item)}×${entry.amount}`).join(' + ')} → ${recipe.outputs.map((entry) => `${data.itemName(entry.item)}×${entry.amount}`).join(' + ')}（${Number(recipe.seconds.toFixed(2))}秒）`
        : '';
      const inputItems = factory.acceptedInputs(building);
      const inputKeys = inputItems.map((item) => this.inputXfer(building, item).key);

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
          el('div', { class: 'machine-flow__arrow' }, [icon('arrow-right', { size: 20 })]),
          el('div', { class: 'machine-flow__group' }, (recipe?.outputs ?? [{ item: null }]).map((entry) => (entry.item && isFluidItem(data, entry.item)
            ? this.bufferBlock(factory.fluidOutKey(recipe, entry.item) === 'fluidOut2' ? '2つ目の液体の排出口（m³）' : '液体の排出口（m³）', roundBuffer(building[factory.fluidOutKey(recipe, entry.item)]), def.fluidCapacity ?? 50, entry.item)
            : this.bufferBlock('排出口', building.output, data.stackSize(entry.item) * (def.outputSlots ?? 1), entry.item, entry.item ? this.outputXfer(building) : null)))),
        ]),
        def.ports?.some((port) => port.kind === 'fluid') ? this.fluidSummary(building) : null,
        this.progressBar(building),
        this.powerSummary(building),
        el('div', { class: 'panel__actions' }, [
          el('button', {
            class: 'btn',
            type: 'button',
            disabled: !inputItems.some((item) => this.game.inventory.count(item) > 0),
            onclick: () => this.transfer.deposit(inputItems.map((item) => ({ key: this.inputXfer(building, item).key, item, amount: recipe.inputs.find((entry) => entry.item === item).amount }))),
            text: '1回分を入れる',
          }),
          el('button', {
            class: 'btn insert-button',
            type: 'button',
            disabled: !inputItems.some((item) => this.game.inventory.count(item) > 0),
            onclick: () => this.transfer.deposit(inputItems.map((item) => ({ key: this.inputXfer(building, item).key, item }))),
            text: `入るだけ入れる${inputItems.length ? `（所持 ${inputItems.map((item) => `${data.itemName(item)} ${this.game.inventory.count(item)}`).join('・')}）` : ''}`,
          }),
          el('button', {
            class: 'btn',
            type: 'button',
            disabled: !inputItems.some((item) => (building.inputs?.[item] ?? 0) >= 1),
            onclick: () => this.transfer.withdraw(inputKeys),
            text: '材料を取り出す',
          }),
          this.takeButton(building),
        ]),
      );
      return content;
    }
    content.push(el('div', { class: 'panel__actions' }, [this.takeButton(building)]));
    return content;
  }

  /** レシピを変える。液体が捨てられるときは先に確かめ、持ち物へ戻った物を知らせる（仕様 #712） */
  changeRecipe(building, recipeId) {
    const { factory, data, hud } = this.game;
    const change = () => {
      const from = new Map((data.recipes.get(building.recipeId)?.inputs ?? []).map((entry) => [entry.item, this.transfer.centerOf(this.inputXfer(building, entry.item).key)]));
      if (building.output) from.set(building.output.item, this.transfer.centerOf(this.outputXfer(building).key));
      const result = factory.setRecipe(building, recipeId);
      if (!result.ok) hud.toast(result.reason, 'warn');
      const back = Object.fromEntries(Object.entries(result.back ?? {}).filter(([, amount]) => amount > 0));
      if (Object.keys(back).length) hud.toast(`中にあった ${this.itemList(back)} を持ち物に戻しました`);
      if (result.returned) hud.toast(`出口のベルトに残っていた前の品を${result.returned}個、持ち物に戻しました`);
      this.transfer.report(Object.entries(back).map(([item, amount]) => ({ item, amount, from: from.get(item) ?? null, to: null, toKey: null, into: false })));
      return result.ok;
    };
    const lost = factory.fluidLostByRecipe(building, recipeId);
    if (!lost.length) {
      change();
      return;
    }
    const text = lost.map((entry) => `${data.itemName(entry.item)} ${formatNumber(entry.amount, 1)} m³`).join('・');
    this.confirm({
      title: 'レシピを変えますか？',
      text: `設備に残っている ${text} は捨てられます。元には戻せません。品物は持ち物に戻ります。`,
      confirm: '捨てて変える',
      onConfirm: () => {
        if (!change()) return;
        this.game.audio?.play('waterDrop');
        hud.toast(`${text} を捨てました`, 'good');
      },
      onCancel: () => this.isOpen && this.render(),
    });
  }

  /* ---------------- 電力 ---------------- */
  /** 電力ネットワークの状態（発電・消費・蓄電） */
  powerSummary(building) {
    const stats = this.game.factory.power.networkStatsOf(building);
    if (!stats) {
      const def = this.game.data.buildings.get(building.typeId);
      const free = def.powerMW && this.game.creative && this.game.data.config.power.creativeFreePower;
      return el('p', { class: 'power-line is-off', dataset: { live: 'power' }, text: free ? '電線につながっていません（クリエイティブ中は電力なしで動きます）' : '電線につながっていません。近くに電柱を立て、電柱からこの設備の接続口（矢印）へ電線を引いてください。' });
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

  powerStatsBlock(stats, building) {
    const stored = stats.storeCapacity ? `・蓄電 ${formatNumber(stats.stored / 3600, 1)} / ${formatNumber(stats.storeCapacity / 3600, 0)} MWh` : '';
    const flow = stats.batteryFlow > 0 ? `（充電 ${formatNumber(stats.batteryFlow, 1)}MW）` : stats.batteryFlow < 0 ? `（放電 ${formatNumber(-stats.batteryFlow, 1)}MW）` : '';
    const line = el('p', {
      class: `power-line${stats.powered ? '' : ' is-off'}`,
      dataset: { live: 'power' },
      text: `${stats.powered ? '電力ネットワーク: 正常' : '電力不足でネットワーク全体が停止中'}　発電 ${formatNumber(stats.production, 1)} / 最大 ${formatNumber(stats.capacity, 1)} MW・消費 ${formatNumber(stats.demand, 1)} MW${stored}${flow}　設備${stats.consumers}・発電機${stats.generators}・蓄電所${stats.batteries}`,
    });
    const graph = el('button', { class: 'btn', type: 'button', onclick: () => this.open('power', building.id), text: '電力グラフを見る' });
    return el('div', { class: `power-block${stats.tripped ? ' power-stopped' : ''}` }, [
      line,
      stats.tripped && powerShortText(stats) ? el('p', { class: 'panel__subtitle is-warn', text: `再開できません。${powerShortText(stats)}` }) : null,
      el('div', { class: 'panel__actions' }, [stats.tripped ? this.restartPowerButton(this.game.factory.power.networkAt(building)) : null, graph]),
    ]);
  }

  renderGenerator(building) {
    if (!building) return [];
    const { factory, data } = this.game;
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
      this.fuelButtons(`fuel-${building.id}`, fuels),
    ];
  }

  /**
   * 燃料を入れるボタンと取り出すボタン（発電機・乗り物・列車・燃料置き場で共通）。key は燃料の枠の端点
   * @param {Array<{ item: string }>} fuels 使える燃料
   */
  fuelButtons(key, fuels) {
    const { data, inventory } = this.game;
    const endpoint = this.transfer.endpoints.get(key);
    return el('div', { class: 'panel__actions' }, [
      ...fuels.map(({ item }) => el('button', {
        class: 'btn fuel-button',
        dataset: { item },
        type: 'button',
        disabled: inventory.count(item) === 0 || endpoint.space(item) <= 0,
        onclick: () => this.transfer.deposit([{ key, item }]),
        text: `${data.itemName(item)}を入れる（所持 ${inventory.count(item)}）`,
      })),
      endpoint.take ? el('button', { class: 'btn', type: 'button', disabled: !endpoint.get(), onclick: () => this.transfer.withdraw([key]), text: '燃料を取り出す' }) : null,
    ]);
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

  /** 水やりの設備: 給水ホース・給水口・スプリンクラー・水源（仕様 #852・#853） */
  renderWatering(building, def) {
    const { factory, farm } = this.game;
    const head = this.header(def.name, def.description);
    if (def.hose) return [head, el('p', { class: 'panel__subtitle', text: `長さ ${formatNumber(wireLength(building.path), 1)} / 最大 ${def.maxLength} マス` })];
    if (def.sprinkler) {
      const linked = factory.hosesOf(building.id).length > 0;
      const wet = farm.hasWater(building);
      return [head, el('p', { class: `panel__subtitle${wet ? '' : ' is-warn'}`, text: wet ? '水をまいています。' : linked ? '水が来ていません。つないだ給水口か水源に、水を入れてください。' : '水が来ていません。給水口か水源と、給水ホースでつないでください。' })];
    }
    const amount = building.fluidStore?.amount ?? 0;
    const water = this.statBlock('水', `${formatNumber(amount, 0)} / ${def.fluidCapacity} m³`);
    const links = this.statBlock('スプリンクラー', `${factory.hosesOf(building.id).length} / ${this.game.data.buildings.get('water_hose').maxLinks} 台`);
    if (def.kind === 'water_inlet') return [head, el('div', { class: 'machine-flow' }, [water, links]), this.fluidSummary(building)];
    const { packWater, packSeconds } = farm.config;
    const minutes = Math.ceil((amount / packWater) * packSeconds / 60);
    return [
      head,
      el('div', { class: 'machine-flow' }, [water, this.statBlock('残り', amount > 0 ? `約${minutes}分` : '空'), links]),
      el('p', { class: `panel__subtitle${amount > 0 ? '' : ' is-warn'}`, text: amount > 0 ? '近くか、つないだスプリンクラーの畑で作物が育っている間だけ減ります。' : '水がありません。空き容器で池・川・海の水をくみ、水パックを手に持って水源に使ってください。' }),
    ];
  }

  /* ---------------- ベルト ---------------- */
  /** 一区間（分岐機・合流機・施設で途切れるまで）をまとめて見る。実際の速さだけを出し、ベルトの上限は出さない（2026-12-25 ユーザー決定） */
  renderBelt(building) {
    const { data, factory } = this.game;
    const { conveyor } = factory;
    const run = conveyor.runOf(building);
    const counts = this.runCounts(run);
    const names = [...new Set(run.belts.map((belt) => data.buildings.get(belt.typeId).name))];
    const live = (block, id) => {
      block.querySelector('.buffer__value').dataset.live = id;
      return block;
    };
    const list = [...counts].map(([item, amount]) => el('li', {}, [
      itemIcon(data, item, 'sm'),
      el('span', { text: data.itemName(item) }),
      el('span', { class: 'num', 'data-live': `belt-item:${item}`, text: amount }),
      el('button', { class: 'btn', type: 'button', 'aria-label': `${data.itemName(item)}を取り出す`, onclick: (event) => this.takeRunItems(building, event.currentTarget, item), text: '取り出す' }),
    ]));
    return [
      this.header('ベルトの一区間', `${names.join('・')}　${run.belts.length}本`),
      el('div', { class: 'machine-flow' }, [
        live(this.statBlock('流れる速さ', this.runFlowText(run)), 'belt-flow'),
        live(this.statBlock('載っている数', `${sumCounts(counts)} 個`), 'belt-total'),
      ]),
      list.length ? el('ul', { class: 'item-summary belt-items' }, list) : el('p', { class: 'panel__empty', text: 'アイテムは載っていません。' }),
      el('div', { class: 'panel__actions' }, [
        el('button', { class: 'btn', type: 'button', disabled: !list.length, onclick: (event) => this.takeRunItems(building, event.currentTarget), text: '全部取り出す' }),
      ]),
    ];
  }

  /** 一区間に載っている品物 → 数（流れても並びが変わらないよう、品物のID順） */
  runCounts(run) {
    const counts = new Map();
    for (const belt of run.belts) for (const { item } of belt.items) counts.set(item, (counts.get(item) ?? 0) + 1);
    return new Map([...counts].sort(([a], [b]) => (a < b ? -1 : 1)));
  }

  runFlowText(run) {
    const flow = this.game.factory.conveyor.flowPerMinute(run);
    return flow === null ? '計測中' : `毎分${Math.round(flow * 10) / 10}個`;
  }

  /** 開いている間: 数字だけを書き換え、載っている品物の種類が変わったときだけ作り直す（押している途中のボタンを消さないため） */
  updateBelt(building) {
    const run = this.game.factory.conveyor.runOf(building);
    const counts = this.runCounts(run);
    const signature = `${run.belts.length}|${run.belts[0].id}|${[...counts.keys()].join(',')}`;
    if (this.machineSignature !== signature) {
      this.machineSignature = signature;
      this.render();
      return;
    }
    const write = (id, text) => {
      const node = this.panel.querySelector(`[data-live="${id}"]`);
      if (node && node.textContent !== text) node.textContent = text;
    };
    write('belt-flow', this.runFlowText(run));
    write('belt-total', `${sumCounts(counts)} 個`);
    for (const [item, amount] of counts) write(`belt-item:${item}`, String(amount));
  }

  /** 一区間に載っている品物を持ち物へ取り出す。wanted を渡すと、その品物だけ */
  takeRunItems(building, button, wanted = null) {
    const { factory, inventory, hud } = this.game;
    const from = this.transfer.centerOfElement(button);
    const taken = {};
    let count = 0;
    let left = 0;
    for (const belt of factory.conveyor.runOf(building).belts) {
      const kept = [];
      for (const entry of belt.items) {
        if (wanted && entry.item !== wanted) kept.push(entry);
        else if (inventory.add(entry.item, 1) === 0) {
          kept.push(entry);
          left += 1;
        } else {
          taken[entry.item] = (taken[entry.item] ?? 0) + 1;
          count += 1;
        }
      }
      if (kept.length === belt.items.length) continue;
      belt.items = kept;
      factory.conveyor.wake(belt);
    }
    if (left) hud.toast(count ? `持ち物がいっぱいで、${count}個だけ取り出しました（残り ${left}個）` : '持ち物がいっぱいです', 'warn');
    if (count) hud.toast(`${this.itemList(taken)} を取り出しました`, 'good');
    // ベルトの画面には持ち物の枠が無いので、その場で光らせるだけにする
    this.transfer.report(Object.entries(taken).map(([item, amount]) => ({ item, amount, from, to: from, toKey: null, into: false })));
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
    const carry = game.vehicles.carriesContainer(vehicle); // コンテナトラックだけ。乗用車・探索車は積み荷なし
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
      ...(bed ? this.boxSection(`vbed-${vehicle.id}`, vehicle.storage, bedStacks, { label: '荷台', fullReason: () => '荷台がいっぱいです' }) : []),
      bed ? guide('p', 'panel__subtitle', `持ち物とのあいだで、アイコンを{drag}して出し入れできます。トラックターミナルの横に止まると、ターミナルの「積む／降ろす」設定に合わせて自動で出し入れします。${vehicle.lastTransfer ? `（${vehicle.lastTransfer}）` : ''}`, { 'data-live': 'vehicle-cargo' }) : null,
      ...(!carry ? [] : vehicle.cargo
        ? this.boxSection(`vcargo-${vehicle.id}`, vehicle.cargo.storage, game.rail.containerStacks, { label: '積んでいるコンテナ' })
        : [el('h3', { class: 'panel__section', text: '積んでいるコンテナ' }), el('p', { class: 'panel__empty', text: nearby ? '後ろ（または横）にコンテナがあります。積み込めます。' : 'コンテナは積んでいません。積むには車両の後ろか横にコンテナを置いてください。' })]),
      el('div', { class: 'panel__actions' }, [
        !carry ? null : vehicle.cargo
          ? el('button', { class: 'btn', type: 'button', onclick: () => {
            const result = game.vehicles.unloadContainer(vehicle);
            game.hud.toast(result.ok ? 'コンテナを降ろしました（そのまま倉庫として使えます）' : result.reason, result.ok ? 'good' : 'warn');
            this.render();
          }, text: 'コンテナを後ろに降ろす' })
          : el('button', { class: 'btn', type: 'button', disabled: !nearby, onclick: () => {
            const result = game.vehicles.loadContainer(vehicle);
            game.hud.toast(result.ok ? 'コンテナを積みました' : result.reason, result.ok ? 'good' : 'warn');
            this.render();
          }, text: 'コンテナを積む' }),
        ...(carry ? this.truckPlatformButtons(vehicle) : []),
        driving ? null : el('button', { class: 'btn btn--primary', type: 'button', onclick: () => game.enterVehicle(vehicle), text: '運転する' }),
        driving ? null : el('button', { class: 'btn', type: 'button', onclick: () => this.collectVehicle(vehicle, def), text: '回収する' }),
      ]),
      guide('p', 'panel__subtitle', '運転: <kb>アクセル {moveUp+}、ブレーキ {moveDown+}（止まると後退）、ハンドル {moveLeft} {moveRight}、強いブレーキ {handbrake}</kb><touch>右下のアクセル・ブレーキ（止まると後退）、左下の ← → でハンドル</touch><pad>[RT]アクセル [LT]ブレーキ（止まると後退）[LS]ハンドル [A]強いブレーキ</pad>、{exitVehicle} で降りる。土台（道路）の上は速く、未舗装は遅く滑りやすい。'),
    ];
    return content;
  }

  /** 乗り物を回収する。積み荷は持ち物（入りきらなければコンテナ）へ戻るが、燃料とタンクの中身は消えるので先に確かめる */
  collectVehicle(vehicle, def) {
    const { game } = this;
    const lost = this.lossText([vehicle.fuel, vehicle.tank]);
    const collect = () => {
      game.vehicles.collect(vehicle.id);
      if (!game.creative) this.giveBack(def.cost);
      game.audio?.play('remove');
      game.hud.toast(`${vehicle.name}を回収しました`, 'good');
      this.close();
    };
    if (!lost) {
      collect();
      return;
    }
    this.confirm({ title: `${vehicle.name}を回収しますか？`, text: `${lost}が消えます。元には戻せません。`, confirm: '回収する', onConfirm: collect });
  }

  /** 建設コストを返す（持ち物に入りきらない分は Hub の保管へ。知らせは hub:overflow） */
  giveBack(cost = []) {
    this.game.hub.giveItems(Object.fromEntries((cost ?? []).map((entry) => [entry.item, entry.amount])));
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
          this.game.hud.toast(result.ok ? `${vehicle.name}を修理しました` : result.reason, result.ok ? 'good' : 'warn');
          this.render();
        }, text: `修理する（${repairCost}）` })]),
      );
    }
    if (!capacity) return list;
    const hazard = vehicles.cargoHazard(vehicle);
    list.push(
      el('h3', { class: 'panel__section', text: 'タンク（1種類だけ）' }),
      el('div', { class: 'machine-flow' }, [this.statBlock('積み荷', vehicle.tank ? `${data.itemName(vehicle.tank.item)} ${formatNumber(vehicle.tank.amount, 0)} / ${capacity} m³` : `空 / ${capacity} m³`)]),
      el('p', { class: `panel__subtitle${hazard === 'gas' ? ' is-warn' : ''}`, 'data-live': 'vehicle-cargo', text: `${hazard === 'gas' ? '積み荷は気体です。大破すると大爆発し、近くにいると助かりません。' : hazard === 'flammable' ? '積み荷は燃える液体です。大破すると爆発します。' : ''}液体トラックターミナルの横に止まると、ターミナルの「積む／降ろす」設定に合わせて自動で出し入れします。${vehicle.lastTransfer ? `（${vehicle.lastTransfer}）` : ''}` }),
      el('div', { class: 'panel__actions' }, [el('button', { class: 'btn', type: 'button', disabled: !vehicle.tank, onclick: () => this.confirmDump(vehicle.tank, vehicle.name, () => vehicles.dumpTank(vehicle)), text: '中身を捨てる' })]),
    );
    return list;
  }

  /** トラックの燃料: 残り・手持ちから入れる */
  vehicleFuelSection(vehicle) {
    const { vehicles, data } = this.game;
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
      this.fuelButtons(`vfuel-${vehicle.id}`, fuels),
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
      el('p', { class: `panel__subtitle${vehicle.jammed ? ' is-warn' : ''}`, 'data-live': 'vehicle-status', text: vehicle.auto ? vehicle.status || '発車準備中' : all.length ? 'トラック用の道の上で、路線を選んで自動運転を入れると、路線の順にターミナルを回ります。乗ると自動運転は切れます。' : 'まだ路線がありません。「新しい路線」で作り、停車するターミナルを足してください（ターミナルの「路線」タブでも作れます）。' }),
      line ? el('p', { class: 'panel__subtitle', text: `停車順: ${stops.map((id, index) => `${index === vehicle.stopIndex % Math.max(1, stops.length) ? '次: ' : ''}${game.lines.stopName(id)}`).join(' → ') || '（なし）'}` }) : null,
      ...(line ? [el('button', { class: 'btn', type: 'button', onclick: () => { this.routeEdit = !this.routeEdit; this.render(); }, text: this.routeEdit ? '停車順を直すのを終える' : '停車順を直す' })] : [el('button', { class: 'btn', type: 'button', onclick: () => {
        vehicle.lineId = game.lines.create('truck').id;
        vehicle.stopIndex = 0;
        this.routeEdit = true;
        this.render();
      } }, [icon('plus', { size: 15 }), '新しい路線'])]),
      ...(line && this.routeEdit ? this.truckRouteEditor(line) : []),
    ];
  }

  /** トラックの画面で路線（停車するターミナルの順番）を直接組む（2026-12-05 ユーザー「鉄道と同じように」）。リストは路線タブと同じもの */
  truckRouteEditor(line) {
    this.routeMap.selected.truck = line.id;
    return [el('div', { class: 'route-map route-map--list' }, [el('section', { class: 'route-map__side' }, this.routeMap.renderLine(line, null).slice(1))])];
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
          game.hud.toast('コンテナをプラットフォームに降ろしました', 'good');
          this.render();
        }, text: free < 0 ? 'プラットフォームが満杯' : 'プラットフォームに降ろす' })
        : el('button', { class: 'btn', type: 'button', disabled: filled < 0, onclick: () => {
          vehicle.cargo = platform.slots[filled];
          platform.slots[filled] = null;
          game.hud.toast('プラットフォームからコンテナを積みました', 'good');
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
    const plan = game.lines.plan(line);
    const linePicker = el('select', { class: 'select', 'aria-label': '走る路線', onchange: () => {
      train.lineId = linePicker.value || null;
      train.scheduleIndex = 0;
      train.route = null;
      if (train.state === 'dwell') train.state = 'run';
      this.render();
    } }, [el('option', { value: '', text: '（路線なし）' }), ...game.lines.ofKind('train').map((entry) => el('option', { value: entry.id, text: entry.name, selected: entry.id === train.lineId }))]);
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
      el('h3', { class: 'panel__section', text: '路線' }),
      el('div', { class: 'panel__actions' }, [
        linePicker,
        el('button', { class: 'btn', type: 'button', onclick: () => {
          this.routeMap.select('train', line?.id ?? null);
          this.open('routes');
        } }, [icon('map', { size: 15 }), '路線図を開く']),
        line ? null : el('button', { class: 'btn', type: 'button', onclick: () => {
          const made = game.lines.create('train');
          train.lineId = made.id;
          train.scheduleIndex = 0;
          this.routeMap.select('train', made.id);
          this.open('routes');
        } }, [icon('plus', { size: 15 }), '新しい路線で走らせる']),
      ]),
      el('p', { class: 'panel__subtitle', text: line
        ? `停車順: ${plan.map((stop, index) => `${index === train.scheduleIndex % plan.length ? '次: ' : ''}${game.lines.stopName(stop.id)}${stop.switchback ? '（折り返す）' : ''}`).join(' → ') || 'まだ駅がありません'}`
        : '走る路線を選ぶと、路線の駅を上から順に回ります。路線は何本もの列車で共有できます。' }),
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
      el('p', { class: 'panel__subtitle', text: '折り返すのは、路線の項目に「スイッチバック」を入れた駅だけです。撤去は建築モードの撤去（X）で列車をクリック。' }),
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
      if (wagon.type === 'tank') return wagon.fluid ? `液体輸送車: ${data.itemName(wagon.fluid.item)} ${formatNumber(wagon.fluid.amount, 0)} m³` : '液体輸送車: 空';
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
            if (!game.creative) this.giveBack(def?.cost);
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
      el('p', { class: 'panel__subtitle', text: `車両は建築メニュー（鉄道）のコンテナ車・液体輸送車・客車を、最後尾の後ろの線路に建ててつなぎます。貨物（コンテナ車・液体輸送車）と旅客（客車）は混ぜられません。外せるのは最後尾の空の車両だけです${stopped ? '' : '（止まっている間だけ）'}。` }),
      el('p', { class: 'panel__subtitle', text: canRunBothWays(train) ? '両端に動力車がいるので、路線に「スイッチバック」を入れた駅で折り返せます。' : `動力車が先頭だけなので、スイッチバック（折り返し）はできません。折り返す路線を走らせるには、最後尾の後ろの線路に動力車を建てると後ろ向きでつながります。` }),
      el('div', { class: 'panel__actions' }, [
        el('button', { class: `btn${train.auto ? ' is-active' : ''}`, type: 'button', onclick: () => {
          train.auto = !train.auto;
          train.route = null;
          if (train.state === 'dwell') train.state = 'run';
          this.render();
        }, text: train.auto ? '自動運転: 入' : '自動運転: 切' }),
      ]),
      el('p', { class: 'panel__subtitle', text: '貨物駅ではコンテナ車の中身と液体輸送車の液体をベルト・パイプで積み下ろしします（駅の「積む／降ろす」設定）。コンテナターミナルではコンテナごと受け渡します。どの駅も電気が来ていないと受け渡しできません。撤去は建築モードの撤去（X）で列車をクリック（つないだ車両も回収）。' }),
    ];
  }

  /** 幅2の列車の燃料（2026-12-05）: 蒸気は石炭など、ディーゼルは液体燃料（パック燃料を手持ちから入れられる）、電気は燃料なし */
  wideFuelSection(train) {
    const { rail, data } = this.game;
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
      ? el('div', { class: 'machine-flow' }, [this.bufferBlock(`燃料タンク（m³）${train.fluidFuel ? `・${data.itemName(train.fluidFuel.item)}` : ''}`, train.fluidFuel ? { item: choices.find((choice) => choice.fluid === train.fluidFuel.item)?.item ?? choices[0]?.item, amount: Math.round(train.fluidFuel.amount) } : null, wide.diesel?.tankCapacity ?? 100, choices[0]?.item, this.packFuelXfer(train))])
      : el('div', { class: 'machine-flow' }, [this.bufferBlock('燃料', train.fuel, rail.fuelCapacity(train.fuel?.item ?? choices[0]?.item, train), train.fuel?.item ?? choices[0]?.item, this.trainFuelXfer(train))]);
    return [
      el('h3', { class: 'panel__section', text: '燃料' }),
      tank,
      this.fuelButtons(`tfuel-${train.id}`, choices),
      el('p', { class: `panel__subtitle${rail.hasFuel(train) ? '' : ' is-warn'}`, text: diesel
        ? `液体燃料で走ります（${wide.diesel?.fuelMW ?? 0}MW）。駅の黄色い燃料口にパイプで燃料を送っておくと、止まるたびに自動で給油します。パック燃料1つ = 1 m³。`
        : `石炭などを燃やして走ります（${wide.steam?.fuelMW ?? 0}MW。遅く、引く力が弱い）。駅の黄色い燃料口にベルトで燃料を送っておくと、止まるたびに自動で給油します。` }),
    ];
  }

  /** 列車の燃料（貨物・旅客とも）: 残り・手持ちから入れる（2026-12-03） */
  trainFuelSection(train) {
    const { rail, data } = this.game;
    const spec = data.config.rail.passenger ?? {};
    const fuels = spec.fuels ?? [];
    const shown = train.fuel?.item ?? fuels[0]?.item;
    const fuelMW = train.kind === 'passenger' ? spec.fuelMW ?? 0 : data.config.rail.fuelMW ?? 0;
    const perMinute = fuels.map((fuel) => `${data.itemName(fuel.item)} 毎分${formatNumber((fuelMW * 60) / fuel.energyMJ, 1)}個`).join('・');
    return [
      el('h3', { class: 'panel__section', text: '燃料' }),
      el('div', { class: 'machine-flow' }, [this.bufferBlock('燃料タンク', train.fuel, rail.fuelCapacity(shown), shown, this.trainFuelXfer(train))]),
      this.fuelButtons(`tfuel-${train.id}`, fuels),
      el('p', { class: `panel__subtitle${rail.hasFuel(train) ? '' : ' is-warn'}`, text: `電化区間（電化線路）では電気で走り、電化されていない線路では燃料で走ります（燃料で走行中 ${fuelMW}MW: ${perMinute}）。ターミナルの燃料置き場に燃料を入れておくと、止まるたびに自動で給油します。違う種類の燃料は、タンクが空になってから入れられます。` }),
    ];
  }

  /* ---------------- ターミナル・駅（設定タブ／路線タブ） ---------------- */
  renderStopPanel(building, def, lineKind) {
    const train = lineKind === 'train';
    const tabs = el('div', { class: 'tabs', role: 'tablist' }, (train ? [['lines', '路線図'], ['settings', '駅の設定']] : [['settings', '設定'], ['lines', '路線']]).map(([id, label]) => el('button', {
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
      ? this.routeMap.render(building, lineKind)
      : train ? this.renderStationSettings(building, def) : this.renderTerminalSettings(building, def);
    return [this.header(building.stationName ?? def.name, this.stopTab === 'lines' ? train ? 'この駅を通る路線は濃く、ほかの路線は薄く出ています。' : `${LINE_KINDS[lineKind].name}の路線: 停車する${LINE_KINDS[lineKind].stopName}の順番を決めます。最後まで行ったら最初に戻ります。` : def.description), tabs, ...body];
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
      el('p', { class: 'panel__subtitle', text: trains.length ? `この駅に止まる列車: ${trains.map((train) => train.name).join('、')}` : 'この駅に止まる列車はまだありません。「路線図」でこの駅を通る路線を作り、列車の画面でその路線を選びます。' }),
      ...(def?.containerSlots ? [
        ...this.slotSection(building, { relay: '載せ替え（列車 ⇔ トラック）', load: '積む（ターミナル → 貨車・コンテナトラック）', unload: '降ろす（貨車・コンテナトラック → ターミナル）' }),
        el('p', { class: 'panel__subtitle', text: '中に止まった列車の貨車と、東側（線路と反対側）に止まったコンテナトラックと、コンテナごと受け渡しします。ベルトの口は南北の端（青緑が搬入・橙が搬出）。' }),
      ] : []),
      ...(def?.fuelSlots ? this.terminalFuelSection(building, def, 'train') : []),
      ...(def?.railPower ? [
        el('h3', { class: 'panel__section', text: '電化区間への送電' }),
        el('p', { class: `panel__subtitle${building.powered ? '' : ' is-warn'}`, text: !this.game.factory.power.networkOf.has(building.id)
          ? 'この駅は電力網につながっていません。近くに電柱を立て、電柱から駅の接続口（矢印）へ電線を引くと、駅の線路とつながる電化線路（電化区間）に電気が届きます。電化されていない所では、列車は燃料で走ります。'
          : building.powered ? `駅の線路とつながる電化区間に電気を送っています（いま ${formatNumber(building.railDemandMW ?? 0, 0)} MW。列車1編成で走行中 ${config.powerMWRunning}MW・停車中 ${config.powerMWIdle}MW）。ふつうの線路には電気は届きません。` : '電力不足で、電化区間に電気を送れていません。列車は燃料があれば燃料で走ります。' }),
        this.powerSummary(building),
      ] : [el('p', { class: 'panel__subtitle', text: 'この駅は線路に電気を送りません。' })]),
      def?.containerSlots || def?.track ? null : el('p', { class: 'panel__subtitle', text: 'コンテナの積み下ろしは、駅の近くに置いた貨物プラットフォームで行います（プラットフォームの「積む／降ろす」設定）。' }),
    ];
  }

  /** 幅2の駅（2026-12-05）: 旅客駅・貨物駅・コンテナターミナル。どれも電気と燃料口が要る */
  renderWideStationSettings(building, def) {
    const { game } = this;
    const { data } = game;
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
      el('p', { class: 'panel__subtitle', text: trains.length ? `この駅に止まる列車: ${trains.map((train) => train.name).join('、')}` : 'この駅に止まる列車はまだありません。「路線図」でこの駅を通る路線を作り、列車の画面でその路線を選びます。' }),
      el('h3', { class: 'panel__section', text: '電気' }),
      el('p', { class: `panel__subtitle${building.powered ? '' : ' is-warn'}`, text: !game.factory.power.networkOf.has(building.id)
        ? `この駅は電力網につながっていません。どの駅も電気（${def.powerMW ?? 0}MW）が要ります。電気が来ていないと、積み下ろしができません。電気軌道車には、駅とつながる電化線路へ電気を送ります。`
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
          ? '積む: 搬入口（青緑）のベルトで届いた品物を、止まったコンテナ車のコンテナに詰めます（コンテナがなければ用意します）。液体の搬入口のパイプで届いた液体は液体輸送車へ入れます。'
          : '降ろす: 止まったコンテナ車のコンテナの中身を搬出口（橙）のベルトへ、液体輸送車の液体を液体の搬出口のパイプへ出します。空になったコンテナは消えます。' }),
      ] : []),
      ...(def.containerSlots ? [
        ...this.slotSection(building, { relay: '載せ替え（列車 ⇔ トラック）', load: '積む（ターミナル → コンテナ車・トラック）', unload: '降ろす（コンテナ車・トラック → ターミナル）' }),
        el('p', { class: 'panel__subtitle', text: '止まったコンテナ車（1両にコンテナ2個）と、東側に止まったコンテナトラックと、コンテナごと受け渡します。東側にトラック用の道を敷けば、トラックの路線の停車地にもできます。液体は扱えません（液体輸送車は貨物駅で）。' }),
      ] : []),
      el('h3', { class: 'panel__section', text: '燃料口（止まった列車へ給油）' }),
      el('div', { class: 'machine-flow' }, [
        this.bufferBlock('石炭など（蒸気機関車）', building.fuel, capacityOf(building.fuel?.item ?? steamFuels[0]?.item), building.fuel?.item ?? steamFuels[0]?.item, this.fuelXfer(building, (item) => (steamFuels.some((fuel) => fuel.item === item) ? spaceFor(item) : 0))),
        this.statBlock('液体燃料（ディーゼル）', building.fuelFluid ? `${data.itemName(building.fuelFluid.item)} ${formatNumber(building.fuelFluid.amount, 0)} / ${def.fluidCapacity ?? 200} m³` : 'なし'),
      ]),
      this.fuelButtons(`fuel-${building.id}`, steamFuels),
      el('p', { class: 'panel__subtitle', text: '黄色い燃料口のベルトに石炭などを流すと蒸気機関車へ、パイプに液体燃料を流すとディーゼル軌道車へ、止まるたびに自動で給油します。' }),
    ];
  }

  renderTerminalSettings(building, def) {
    const stops = this.game.vehicles.terminalStops(building).length;
    const trucks = [...this.game.vehicles.vehicles.values()].filter((vehicle) => this.game.lines.liveStops(this.game.lines.get(vehicle.lineId)).includes(building.id));
    return [
      this.renameRow(building, def.containerSlots ? '施設の名前' : 'ターミナル名'),
      ...(def.containerSlots ? this.containerLoaderSection(building) : def.fluidDock ? this.fluidDockSection(building, def) : this.cargoStoreSection(building, def)),
      ...(def.fuelSlots ? this.terminalFuelSection(building, def) : []),
      el('p', { class: 'panel__subtitle', text: stops ? `すぐ横のトラック用の道 ${stops} マスが停車位置です。` : 'すぐ横にトラック用の道がありません。ターミナルの横に道を敷いてください。' }),
      el('p', { class: 'panel__subtitle', text: trucks.length ? `ここに止まるトラック: ${trucks.map((vehicle) => vehicle.name).join('、')}` : 'ここに止まるトラックはまだありません。「路線」タブで路線を作り、トラックの画面でその路線を選びます。' }),
    ];
  }

  /** コンテナ積み下ろし場（仕様 #665）: コンテナ ⇔ ベルト。コンテナはトラックのほか、持ち運び中のものを手でも置ける */
  containerLoaderSection(building) {
    const { factory, hud } = this.game;
    const free = building.slots.findIndex((slot) => !slot);
    const filled = building.slots.findLastIndex((slot) => slot);
    const carried = factory.carriedContainers;
    return [
      ...this.slotSection(building, { load: '積む（ベルト → コンテナ）', unload: '降ろす（コンテナ → ベルト）' }),
      el('div', { class: 'panel__actions' }, [
        el('button', { class: 'btn', type: 'button', disabled: free < 0 || !carried.length, onclick: () => {
          building.slots[free] = { storage: { ...carried.shift().storage } };
          this.game.events.emit('platform:changed', building);
          hud.toast('コンテナを置き場に置きました', 'good');
          this.render();
        }, text: `コンテナを置く（持ち運び中 ${carried.length}）` }),
        el('button', { class: 'btn', type: 'button', disabled: filled < 0, onclick: () => {
          carried.push({ storage: { ...building.slots[filled].storage } });
          building.slots[filled] = null;
          this.game.events.emit('platform:changed', building);
          hud.toast('コンテナを中身ごと持ちました（建築メニューのコンテナで置けます）', 'good');
          this.render();
        }, text: 'コンテナを持つ' }),
      ]),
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
    this.game.factory.cargoBoxOf(building); // 荷物置き場が無ければ作る
    const stacks = def.stacks ?? 48;
    const mode = (value, text) => el('button', { class: `btn${building.platformMode === value ? ' is-active' : ''}`, type: 'button', onclick: () => { building.platformMode = value; this.render(); }, text });
    return [
      el('div', { class: 'panel__actions' }, [mode('unload', '降ろす（トラック → ターミナル）'), mode('load', '積む（ターミナル → トラック）')]),
      ...this.boxSection(`tstore-${building.id}`, building.cargoStore, stacks, { label: '荷物置き場', fullReason: () => '荷物置き場がいっぱいです' }),
      el('p', { class: 'panel__subtitle', text: building.platformMode === 'load'
        ? '積む: 搬入口（青緑）のベルトで届いた品物をここに貯め、横に止まったトラックの荷台へ積みます（コンテナトラックならコンテナに詰めます）。積み込みが続いている間、自動運転のトラックは発車を待ちます。'
        : '降ろす: 横に止まったトラックの荷台（コンテナトラックならコンテナ）の品物をここへ移し、搬出口（橙）のベルトへ出します。置き場がいっぱいになると、残りはトラックに載せたままです。' }),
    ];
  }

  /** ターミナルの燃料置き場（横に止まったトラックへ自動で給油する） */
  terminalFuelSection(building, def, who = 'truck') {
    const { data } = this.game;
    const target = who === 'passenger' || who === 'train' ? '列車' : 'トラック';
    const fuels = data.config.vehicles.truck.fuels ?? [];
    const capacityOf = (item) => data.stackSize(item) * (def.fuelSlots ?? 1);
    const spaceFor = (item) => (building.fuel && building.fuel.item !== item ? 0 : capacityOf(item) - (building.fuel?.amount ?? 0));
    const shown = building.fuel?.item ?? fuels[0]?.item;
    return [
      el('h3', { class: 'panel__section', text: `燃料置き場（${target}へ給油）` }),
      el('div', { class: 'machine-flow' }, [this.bufferBlock('燃料', building.fuel, capacityOf(shown), shown, this.fuelXfer(building, (item) => (fuels.some((fuel) => fuel.item === item) ? spaceFor(item) : 0)))]),
      this.fuelButtons(`fuel-${building.id}`, fuels),
      el('p', { class: 'panel__subtitle', text: `横に止まった${target}に、ここから自動で給油します（${target}のタンクと同じ種類の燃料のとき）。使える燃料: ${fuels.map((fuel) => data.itemName(fuel.item)).join('・')}。黄色い矢印の燃料専用口にベルトをつなぐと、燃料置き場へ自動で入ります（燃料以外は入りません。違う種類の燃料は置き場が空になってから）。` }),
    ];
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
            this.statBlock('輸送効率', `毎分${formatNumber(stats.itemsPerMinute, 1)}個`),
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
            el('tbody', {}, routes.map(({ number, stats: route }) => el('tr', { class: number === building.course ? 'is-current' : '' }, [`コース${number}`, route.count, formatTime(route.average), formatTime(route.best), `毎分${formatNumber(route.itemsPerMinute, 1)}個`].map((text) => el('td', { text: String(text) }))))),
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
      el('button', { class: 'btn', type: 'button', onclick: () => this.confirm({
        title: `コース${building.course}の記録を消しますか？`,
        text: '移動時間・レースの記録・ベストラップが全部消えます。元には戻せません。',
        confirm: '記録を消す',
        onConfirm: () => {
          course.trips = [];
          course.races = [];
          course.bestLap = null;
          this.game.audio?.play('remove');
          this.game.hud.toast(`コース${building.course}の記録を消しました`, 'good');
          if (this.isOpen) this.render();
        },
      }), text: `コース${building.course}の記録を消す` }),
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
        this.statBlock('入口・出口', `${list.some((entry) => entry.port.io === 'in') ? '入口あり' : '入口なし'}・${list.some((entry) => entry.port.io === 'out') ? '出口あり' : '出口なし'}`),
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
        el('button', { class: 'btn', type: 'button', disabled: !store.amount, onclick: () => this.confirmDump(store, def.name, () => { building.fluidStore = { item: null, amount: 0 }; }), text: '中身を捨てる' }),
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
    const { data, factory } = this.game;
    storageOf(factory, building); // 中身が無ければ作る
    // 落とし物ボックス: 取り出したらバッグ・パラシュートを装備し直し、空になったら箱を消して閉じる
    const afterTake = () => {
      if (def.deathCrate && this.game.deathCrates.afterTake(building)) {
        this.game.hud.toast('落とし物をすべて回収しました', 'good');
        this.close();
        return;
      }
      this.render();
    };
    const takeLater = () => setTimeout(afterTake, 0);
    // スタック単位で出し入れする（枠のアイコンをドラッグ、または押して選んで移動先を押す）
    const filterReason = (item) => (def.filterable && building.filter?.length && !building.filter.includes(item) ? '保管対象ではないアイテムです' : '倉庫がいっぱいです');
    const box = this.boxSection(`box-${building.id}`, building.storage, def.stacks, {
      label: def.name,
      named: true,
      canPut: !def.deathCrate && !def.takeOnly,
      unlimited: def.takeOnly,
      afterTake: def.deathCrate ? takeLater : null,
      fullReason: filterReason,
    });
    const rows = Object.keys(building.storage);

    const content = [
      this.header(def.name, `${def.description}${def.takeOnly ? '（取り出し専用）' : def.manualOnly ? '（手動のみ）' : ''}`),
      ...box,
      rows.length ? null : guide('p', 'panel__empty', def.deathCrate || def.takeOnly ? '空です。' : '空です。下の持ち物からアイコンを{drag}して入れられます。'),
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
      return cell(`gunsmith:${slot.id}`, this.attachmentEndpoint(building, slot), slot.name, id ? data.itemName(id) : off ? (slot.id !== 'sight' ? 'この銃には付かない' : data.items.get(gunId).equip.builtInScope ? '元からスコープ' : 'アイアンサイトだけ') : slot.id === 'sight' && gunId ? (gunsmith.fixedSight(gunId) ? `付くのは${data.itemName(gunsmith.fixedSight(gunId))}だけ` : '空＝アイアンサイト') : slot.effect, { off });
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
    // 射撃モードはローマ数字（総合仕様）: Ⅰ 単発・Ⅱ バースト・Ⅲ 連射
    const modes = gunsmith.fireModes(gunId).map((mode) => `${FIRE_MODE_NAMES[mode].mark} ${FIRE_MODE_NAMES[mode].name}${mode === 'burst' ? `（${base.burst ?? 3}発）` : ''}`).join('・');
    const STYLE = {
      mag: 'マガジン交換', mag_ak: 'マガジン交換（AK式）', bolt_mag: 'ボルト＋マガジン', tube_pump: 'ポンプ＋1発ずつ', tube_semi: '1発ずつ', break: '中折れ（2発）',
      cylinder: 'スイングアウト（1発ずつ）', gate: 'ローディングゲート（1発ずつ）', clip: 'クリップ装填', belt: 'ベルト給弾', lever: 'レバーアクション（1発ずつ）', single: '単発装填',
    };
    const reloadTime = (e) => (e.reloadSeconds ?? ((e.openSeconds ?? 0) + (e.perRoundSeconds ?? 0) * e.magazine + (e.closeSeconds ?? 0)));
    return el('div', { class: 'gunsmith__stats' }, [
      el('h3', { class: 'panel__section', text: '性能' }),
      text('年式', base.year ? `${base.year}年${base.blackPowder ? '・黒色火薬' : ''}` : '—'),
      text('射撃モード', modes),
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
      text('覗く', now.zoom ? `${data.itemName(now.sightId)}（×${now.zoom}）` : base.builtInScope ? `元から付いたスコープ（×${base.builtInScope}）` : 'アイアンサイト（×1.2）'),
      base.gunClass === 'sniper' ? text('覗いたまま撃つ', now.scopeFire ? 'できる' : 'できない（エルゴノミクスの部品で可）') : null,
    ]);
  }

  /* ---------------- 変圧器・中継器（#690） ---------------- */
  /** どれか1つを選ぶ設定。今の値に印を付け、ほかの選択肢も最初から全部見せる */
  choiceList(label, options, current, choose) {
    return el('div', { class: 'choice-list', role: 'radiogroup', 'aria-label': label }, options.map(({ value, name, note }) => el('button', {
      class: `choice-list__item${value === current ? ' is-selected' : ''}`,
      type: 'button',
      role: 'radio',
      'aria-checked': String(value === current),
      onclick: () => {
        if (value !== current) {
          choose(value);
          this.game.audio?.play('toggle');
        }
        this.render();
      },
    }, [
      el('span', { class: 'choice-list__name', text: name }),
      note ? el('span', { class: 'choice-list__note', text: note }) : null,
      value === current ? el('span', { class: 'choice-list__now' }, [icon('check', { size: 14 }), '今の設定']) : null,
    ])));
  }

  renderTransformer(building, def) {
    const mode = building.mode ?? 'on';
    return [
      this.header(def.name, def.description),
      el('div', { class: 'machine-flow' }, [
        this.statBlock('今の設定', TRANSFORMER_MODES[mode].name),
        this.liveCircuitSignal(building),
        this.statBlock('電気', building.powered ? '来ています' : '来ていません（信号は出ません）'),
      ]),
      el('h3', { class: 'panel__section', text: '信号の出し方' }),
      this.choiceList('信号の出し方', Object.entries(TRANSFORMER_MODES).map(([value, { name, note }]) => ({ value, name, note: note(building) })), mode, (value) => { building.mode = value; }),
      this.powerSummary(building),
    ];
  }

  /** 信号の今の様子。0.1秒ごとに変わるので、画面は作り直さず文字だけ直す */
  liveCircuitSignal(building) {
    const block = this.statBlock('信号', building.signal > 0 ? '出しています' : '止まっています');
    block.lastElementChild.dataset.live = 'circuit-signal';
    return block;
  }

  renderRepeater(building, def) {
    const delay = building.delay ?? 1;
    return [
      this.header(def.name, def.description),
      el('div', { class: 'machine-flow' }, [
        this.statBlock('今の遅れ', repeaterDelayText(delay)),
        this.liveCircuitSignal(building),
      ]),
      el('h3', { class: 'panel__section', text: '信号を送るまでの遅れ' }),
      this.choiceList('信号を送るまでの遅れ', REPEATER_DELAYS.map((value) => ({ value, name: repeaterDelayText(value) })), delay, (value) => { building.delay = value; }),
    ];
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
      class: 'btn take-button',
      type: 'button',
      disabled: !building.output,
      onclick: () => this.transfer.withdraw([this.outputXfer(building).key]),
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

  /** ディーゼル機関車の燃料タンク: パック燃料を入れる枠（中は液体なので、取り出しはできない） */
  packFuelXfer(train) {
    const { rail } = this.game;
    const key = `tfuel-${train.id}`;
    return { key, endpoint: { group: key, get: () => null, space: (item) => rail.fuelSpaceFor(train, item), put: (item, amount) => rail.addFuel(train, item, amount) } };
  }

  /**
   * 納品する品物の枠（Hub の課題・ランダム課題・軌道エレベーター）。倉庫と同じようにドラッグで入れたり戻したりできる（仕様 #685）
   * @param {number} need 要求の数
   * @param {() => number} read 今の納品数
   * @param {(amount: number) => void} write 納品数を決める
   */
  deliverySlot(key, item, need, read, write) {
    const endpoint = bufferSlot(key, () => (read() > 0 ? { item, amount: read() } : null), (value) => write(value?.amount ?? 0), (other) => (other === item ? need - read() : 0));
    return this.transfer.slot(key, { ...endpoint, delivery: true, fullReason: (other) => (other === item ? 'もう足りています' : `ここに入れられるのは${this.game.data.itemName(item)}です`) }, {
      placeholder: item, text: '', className: 'xfer-slot--req', label: `${this.game.data.itemName(item)}の納品 ${read()} / ${need}`,
    });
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
    const text = building.starting ? `起動中…（${Math.ceil(building.startupTicks / 60)}秒）` : building.running ? '稼働中' : building.blockReason === 'input' ? '停止中（材料待ち）' : building.blockReason === 'full' ? `停止中（${this.game.factory.fullOutputs(building).map((item) => this.game.data.itemName(item)).join('・') || '出口'}が満杯）` : '停止中';
    if (label.textContent !== text) label.textContent = text;
    bar.classList.toggle('is-running', building.running);
  }

  /* ---------------- Hub ---------------- */
  /** 今の Hub で開けるタブ（まだ建っていない施設のタブは出さない） */
  hubTabs() {
    const { hub, factory, hubGenerator } = this.game;
    const { core, parts } = factory.giantHub;
    return [
      ['deliver', '納品'],
      ['overview', '全体', parts.has('terminal')],
      ['unlocks', '解放'],
      ['cloud', 'クラウド倉庫'],
      ['workbench', 'クラフトテーブル'],
      ['power', '発電所', core ? hubGenerator : hub.growthStage >= 1], // 発電所はチュートリアル 0-1 の後に届く（仕様5.2）
      ['shop', 'ショップ', !core || parts.has('shop')],
    ].filter(([, , open = true]) => open);
  }

  renderHub() {
    const giant = Boolean(this.game.factory.giantHub.core);
    const hubTabs = this.hubTabs();
    if (!hubTabs.some(([id]) => id === this.hubTab)) this.hubTab = 'deliver';
    const tabs = el('div', { class: 'tabs hub-tabs', role: 'tablist' }, hubTabs.map(([id, label]) => el('button', {
      class: `tab${this.hubTab === id ? ' is-active' : ''}`,
      type: 'button',
      dataset: { tab: id },
      role: 'tab',
      'aria-selected': this.hubTab === id ? 'true' : 'false',
      onclick: () => {
        this.hubTab = id;
        this.render();
      },
      text: label,
    })));
    const subtitles = {
      deliver: '課題を選んで、ロケットの横の倉庫へ納品。揃ったら打ち上げ。',
      overview: '課題と解放の進み具合、町、電力網。',
      unlocks: '課題を終えると使えるようになる設備と機能。',
      cloud: 'アイコンを{drag}して出し入れ。Hub を移設しても中身は失われません。',
      power: giant ? 'Hub のバイオマス発電機。電柱から電線をつなぐと送電します。' : 'Hub 内蔵の発電所（バイオマス発電機と同じ。木材で最大30MW）。背面の接続口に電柱から電線をつなぐと、通常の電力ネットワークに送電します。',
      shop: `チケットで品物と交換します。チケットは軌道エレベーターの便とランダム課題でもらえます（所持 ${this.game.hub.tickets}枚）。`,
    };
    // 同じ設備は置き場所が違っても同じ画面にする（仕様 #686・#688）
    const craftTable = this.game.data.buildings.get('craft_table');
    const reserve = [...hubTabs.map(([id]) => subtitles[id]).filter(Boolean), this.craftSubtitle(craftTable)];
    if (this.hubTab === 'workbench') return this.renderCraftStation(this.game.handcraft, craftTable, tabs, reserve);
    const header = this.header(this.hubTab === 'power' ? 'Hub発電所' : 'Hub', subtitles[this.hubTab], reserve);
    let body;
    if (this.hubTab === 'deliver') body = [taskProgress(this.game.hub), ...this.renderDelivery(), renderHubRecord(this), renderHubUpgrade(this)].filter(Boolean);
    else if (this.hubTab === 'overview') body = renderOverview(this);
    else if (this.hubTab === 'unlocks') body = renderUnlocks(this.game, FEATURE_NAMES);
    else if (this.hubTab === 'cloud') body = this.renderCloud();
    else if (this.hubTab === 'shop') body = this.renderShop();
    else body = this.renderGenerator(this.game.hubGenerator);
    return [header, tabs, ...body];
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
    return [
      factory.features.has('cloud_storage') ? el('p', { class: 'panel__subtitle', text: 'Hub から離れていても、持ち物の画面から開けます。' }) : null,
      ...this.boxSection('cloud', factory.cloudCounts, factory.cloud.stacks, { label: 'クラウド倉庫', named: true, className: 'slot-grid--cloud' }),
      Object.keys(factory.cloudCounts).length ? null : guide('p', 'panel__empty', 'まだ何も保管していません。下の持ち物からアイコンを{drag}して入れられます。'),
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
      list.length ? el('ul', { class: 'item-summary' }, list) : el('p', { class: 'panel__empty', text: 'クラウド倉庫は空です。クラウド投入口にベルトで品物を送ると入ります。' }),
      el('p', { class: 'panel__subtitle', text: '建てるとき、持ち物で足りない素材はクラウド倉庫から自動で使われます。ここから取り出すことはできません。' }),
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
      content.push(el('p', { class: 'panel__subtitle', text: building.cloudItem ? `クラウド倉庫から ${data.itemName(building.cloudItem)} をベルトへ送り出します。` : 'アイテムを選ぶと搬出を始めます。' }));
    } else {
      content.push(el('p', { class: 'panel__subtitle', text: `ベルトで届いたアイテムをクラウド倉庫へ送ります（${factory.cloud.usedStacks()} / ${factory.cloud.stacks} スタック）。` }));
    }
    content.push(this.powerSummary(building));
    return content;
  }

  /* ---------------- 作業台（クラフトテーブル・装備製作台・ガンスミス台の製作） ---------------- */
  /**
   * 手作りの画面。どの作業台も、Hub のタブで開いても、見出し → タブ → 案内 → 製作欄 → レシピ の順にそろえる（仕様 #688）
   * @param {object} handcraft Handcraft
   * @param {object} def 作業台の設備定義（見出しに名前を出す）
   * @param {HTMLElement|null} tabs
   */
  craftSubtitle(def) {
    const makes = { craft_table: 'インゴット・板・部品などの手作り', workshop: '装備の手作り', gunsmith: '銃とアタッチメントの手作り' }[def.kind];
    return `${makes}。製作ボタンを押している間だけ進む（短押しで連続製作・電気不要）。数字は今の素材で出来上がる個数。`;
  }

  renderCraftStation(handcraft, def, tabs = null, reserve = []) {
    const { data } = this.game;
    const locked = handcraft.lockedRecipes().sort((a, b) => a.phase - b.phase);
    return [
      this.header(def.name, this.craftSubtitle(def), reserve),
      tabs,
      locked.length ? el('p', { class: 'panel__subtitle', text: `まだ作れない物が${locked.length}種あります（フェーズを進めると解放。次は${data.itemName(locked[0].outputs[0].item)}がフェーズ${locked[0].phase}で解放）。` }) : null,
      this.renderCraftBench(handcraft),
      ...this.renderWorkbench(handcraft),
    ];
  }

  /** 手作りの1個が出来た: 製作欄の品物が「持ち物」の数へ飛んで入る（仕様 #709） */
  flyCrafted(recipe) {
    const bench = () => this.panel.querySelector('.craft-bench');
    const from = this.transfer.centerOfElement(bench()?.querySelector('.item-icon'));
    if (!from || performance.now() - (this.craftFlownAt ?? 0) < 150) return; // 連続製作が速いときは間引く
    this.craftFlownAt = performance.now();
    this.transfer.fly({ item: recipe.outputs[0].item, amount: recipe.outputs[0].amount, from, target: () => bench()?.querySelector('.craft-bench__bag') });
  }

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
        el('span', { class: 'craft-bench__bag', title: '持ち物にある数' }, [icon('backpack', { size: 14 }), el('span', { class: 'craft-bench__have', 'aria-label': '持ち物にある数' })]),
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
    }, [icon('hammer', { size: 22 }), el('span', { class: 'craft-bench__button-text', text: '製作' }), el('span', { class: 'craft-bench__hint' }, ['長押し', guide('span', 'craft-bench__key kb-only', '・{jump}'), padHint(['X', 'RT'], null, 'craft-bench__pad')])]);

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
    const have = bench.querySelector('.craft-bench__have');
    const haveText = recipe ? String(this.game.inventory.count(recipe.outputs[0].item)) : '';
    if (have && have.textContent !== haveText) have.textContent = haveText;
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
      content.push(el('div', { class: 'step-picker', role: 'listbox', 'aria-label': '課題の番号' }, phase.steps.map((step, index) => {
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
      content.push(el('p', { class: 'panel__empty', text: hub.allDone ? '用意したフェーズの納品はすべて完了しました。軌道エレベーターでチケットを集めましょう。' : '課題を選んでください。' }));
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
        isSelected && !done && !flying
          ? this.deliverySlot(`hubreq-${requirement.item}`, requirement.item, requirement.amount, () => hub.delivered[requirement.item] ?? 0, (amount) => hub.setDelivered(requirement.item, amount))
          : itemIcon(data, requirement.item),
        el('span', { class: 'req-tile__count', text: `${delivered}/${requirement.amount}` }),
        el('span', { class: 'req-tile__name', text: data.itemName(requirement.item) }),
        el('span', { class: 'req-tile__bar' }, [el('span', { class: 'req-tile__fill', style: `transform: scaleX(${ratio})` })]),
        el('span', { class: 'req-tile__have', text: `所持 ${inventory.count(requirement.item)}` }),
      ]));
    }
    const unlockNames = (picked.unlocks ?? []).map((id) => data.buildings.get(id)?.name).filter(Boolean);
    const featureNames = (picked.features ?? []).map((id) => FEATURE_NAMES[id] ?? id);
    const indexText = picked.tutorial ? `${hub.tutorialName} ${picked.stage}` : `フェーズ${picked.phaseNumber}「${picked.phaseName}」 ${picked.stage}${picked.learn ? `・学ぶこと: ${picked.learn}` : ''}`;
    content.push(
      el('div', { class: 'task-head' }, [
        el('span', { class: 'task-head__index', text: indexText }),
        el('h3', { class: 'task-head__title', text: picked.title }),
      ]),
      picked.description ? guide('p', 'panel__subtitle', picked.description) : null,
      picked.hint ? guide('p', 'task-hint', `ヒント: ${picked.hint}`) : null,
      el('ul', { class: 'req-grid' }, rows),
      unlockNames.length || featureNames.length ? el('p', { class: 'unlock-line', text: `納品して完了すると解放: ${[...unlockNames, ...featureNames].join('、')}` }) : null,
    );
    const missing = done || flying ? [] : hub.missingRequires(picked);

    const actions = el('div', { class: 'panel__actions' });
    if (done) {
      actions.append(el('p', { class: 'panel__subtitle', text: 'この課題は完了しています。' }));
      if (picked.final) actions.append(el('button', { class: 'btn', type: 'button', onclick: () => this.open('ending'), text: 'エンディングを見る' }));
    } else if (flying) {
      actions.append(el('p', { class: 'shuttle-line', dataset: { live: 'shuttle' }, text: hub.launch ? '打ち上げ中…' : `シャトル往復中… 帰還まで${hub.shuttleSecondsLeft}秒（この間に次の課題を選べます）` }));
    } else if (!isSelected && missing.length) {
      actions.append(el('p', { class: 'panel__subtitle step-locked', text: `先に ${missing.map((step) => `${step.stage}「${step.title}」`).join('、')} を終えると選べます（そこで解放される設備を使う課題です）。` }));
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
        text: busy ? 'この課題に切り替える（倉庫の中身は持ち物へ戻ります）' : 'この課題を始める',
      }));
    } else {
      const state = hub.state;
      const canDeliver = state === 'active' && picked.requirements.some((req) => hub.remainingFor(req) > 0 && inventory.count(req.item) > 0);
      if (state === 'active') {
        actions.append(el('button', {
          class: 'btn btn--primary deliver-button',
          type: 'button',
          disabled: !canDeliver,
          onclick: () => {
            const moved = hub.deliver();
            if (moved.length) {
              this.game.hud.toast(moved.map((entry) => `${data.itemName(entry.item)}×${entry.amount}`).join('、') + ' を納品しました', 'good');
              this.close(); // 入れたら画面を閉じて、倉庫・ロケットを見られるようにする（2026-12-09 ユーザー）
            }
          },
          text: canDeliver ? '納品する' : '納品できるアイテムがありません',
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
    return content;
  }

  /* ---------------- ランダム課題（1種類だけの小さな納品。2026-12-25 に Hub から軌道エレベーターの画面へ移した。仕様 #782） ---------------- */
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
          el('span', { text: `${stage.description} 目標 毎分${stage.target}個・${times ? `クリア${times}回（次はチケット${challenge.config.repeatTickets ?? 1}枚）` : `初回チケット${stage.tickets}枚・称号「${stage.title}」`}` }),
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
    return `今の速さ 毎分${challenge.rate}個 / 目標 毎分${active.target}個・${elapsed < seconds ? `計測中 ${elapsed}/${seconds}秒` : (challenge.rate >= active.target ? 'クリア！' : '目標に届いていません')}`;
  }

  renderRandomTask() {
    const { hub, data, inventory } = this.game;
    const tasks = hub.randomTask;
    const task = tasks.current;
    if (!task) return null;
    const have = inventory.count(task.item);
    const ratio = Math.min(1, tasks.delivered / task.amount);
    const canDeliver = tasks.remaining > 0 && have > 0;
    const key = 'randomtask';
    return el('section', { class: 'random-task', 'aria-label': 'ランダム課題' }, [
      el('div', { class: 'random-task__head' }, [
        el('h3', { class: 'random-task__title', text: 'ランダム課題' }),
        el('span', { class: 'random-task__meta', text: `納品するとチケット${task.tickets}枚（所持 ${hub.tickets}枚・これまで${tasks.completed}件）` }),
      ]),
      el('ul', { class: 'req-grid' }, [el('li', { class: `req-tile${tasks.remaining === 0 ? ' is-done' : ''}`, title: `${data.itemName(task.item)} 納品 ${tasks.delivered} / ${task.amount}・所持 ${have}` }, [
        this.deliverySlot(key, task.item, task.amount, () => (tasks.task === task ? tasks.delivered : 0), (amount) => tasks.setDelivered(amount)),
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
            const moved = this.transfer.deposit([{ key, item: task.item }]);
            if (moved > 0 && tasks.current?.serial === task.serial) this.game.hud.toast(`${data.itemName(task.item)}×${moved} を納品しました`, 'good');
          },
          text: canDeliver ? '納品する' : '納品できるアイテムがありません',
        }),
        el('button', {
          class: 'btn',
          type: 'button',
          disabled: !tasks.canReroll,
          title: '別の課題に引き直します（無料・30秒に1回）。入れていた分は持ち物へ戻ります',
          onclick: () => tasks.reroll(),
          text: tasks.canReroll ? '引き直す' : `引き直しまで${tasks.rerollSecondsLeft}秒`,
        }),
      ]),
    ]);
  }

  /* ---------------- 軌道エレベーター（ランダム納品のエンドコンテンツ） ---------------- */
  renderElevator(building, def) {
    const { hub, data, inventory } = this.game;
    const elevator = hub.elevator;
    const order = elevator.currentOrder;
    const content = [];
    if (!order) return [...content, el('p', { class: 'panel__empty', text: '納品の候補がありません。' }), this.renderRandomTask()].filter(Boolean);
    const launching = elevator.state === 'launching';
    const rows = order.requirements.map((requirement) => {
      const delivered = elevator.delivered[requirement.item] ?? 0;
      return el('li', { class: delivered >= requirement.amount ? 'is-done' : '' }, [
        launching ? itemIcon(data, requirement.item) : this.deliverySlot(`orbit-${requirement.item}`, requirement.item, requirement.amount, () => elevator.delivered[requirement.item] ?? 0, (amount) => elevator.setDelivered(requirement.item, amount)),
        el('span', { class: 'req__name', text: data.itemName(requirement.item) }),
        el('span', { class: 'req__count', text: `納品 ${delivered} / ${requirement.amount}` }),
        el('span', { class: 'req__have', text: `所持 ${inventory.count(requirement.item)}` }),
      ]);
    });
    const canDeliver = !launching && order.requirements.some((req) => elevator.remainingFor(req) > 0 && inventory.count(req.item) > 0);
    const actions = el('div', { class: 'panel__actions' });
    if (launching || elevator.canLaunch) {
      actions.append(el('button', {
        class: 'launch-button launch-button--panel',
        type: 'button',
        disabled: launching,
        onclick: () => { if (elevator.pressLaunch()) this.close(); },
      }, [icon('rocket', { size: 28 }), el('span', { class: 'launch-button__text', text: launching ? '打ち上げ中…' : '打ち上げ' })]));
    } else {
      actions.append(el('button', {
        class: 'btn btn--primary',
        type: 'button',
        disabled: !canDeliver,
        onclick: () => {
          if (this.transfer.deposit(order.requirements.map((req) => ({ key: `orbit-${req.item}`, item: req.item }))) > 0) this.game.hud.toast('納品しました', 'good');
        },
        text: canDeliver ? '納品する' : '納品できるアイテムがありません',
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
      ...this.boxSection(`estore-${building.id}`, this.game.factory.cargoBoxOf(building).counts, def.stacks, { label: '中に貯めた品物', canPut: false }),
      el('p', { class: 'panel__subtitle', text: '背面の4つの入口（青緑）へベルトをつなぐと、今の便に要る品物は自動で納品されます。要らない品物はここに貯まり、持ち物へ取り出せます。次の便で要るときは、ここから自動で納品します。' }),
      totals.length ? el('details', { class: 'history' }, [
        el('summary', { text: `これまでに送った便: ${elevator.shipped}` }),
        el('ul', {}, totals.map(([item, amount]) => el('li', { text: `${data.itemName(item)} ${amount}` }))),
      ]) : null,
    );
    const randomTask = this.renderRandomTask();
    if (randomTask) content.push(randomTask);
    return content;
  }

  /* ---------------- メニュー（仕様 #845） ---------------- */
  renderMenu() {
    const { game } = this;
    const item = (iconName, label, onclick, extra = {}) => el('button', { type: 'button', onclick, ...extra, class: `btn menu-grid__item ${extra.class ?? ''}`.trim() }, [icon(iconName), el('span', { text: label })]);
    return [
      this.header('メニュー'),
      el('div', { class: 'menu-grid' }, [
        item('pause', '一時停止', () => game.pause.pause(), { disabled: !game.pause.available }),
        item('save', 'セーブ', () => this.open('save')),
        item('zap', '電力', () => this.open('power')),
        item('book-open', '図鑑', () => this.open('codex')),
        item('flask-conical', 'クリエイティブ', () => this.open('creative'), { class: game.creative ? 'is-active' : '', title: 'クリエイティブモード（動作テスト用・全開放・資源不要）' }),
        item('play', game.pause.paused ? '一時停止に戻る' : 'ゲームに戻る', () => this.close(), { class: 'btn--primary' }),
      ]),
    ];
  }

  /* ---------------- オプション（2026-12-03 ユーザー指示） ---------------- */
  /**
   * PC は Esc、コントローラーは ≡（メニュー）、スマホは右上の歯車ボタンで開く。
   * タブ: 設定（カメラ感度・音量・表示）／操作設定（スマホのUI配置・キーボード・コントローラーの割り当て）／操作説明／Mod
   */
  renderOptions() {
    const game = this.game;
    const fromTitle = Boolean(game.isTitleHost);
    const tabDefs = [['settings', '設定'], ['controls', '操作設定'], ['help', '操作説明'], ['debug', 'デバッグ'], ['mods', 'Mod']];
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
      this.header('オプション', fromTitle ? '設定・操作設定・操作説明・Mod<kb>（Esc で閉じる）</kb><pad>（[B]で閉じる）</pad>。' : '設定・操作設定<touch>（UI配置もここ）</touch>・Mod<kb>（Esc で開閉）</kb><pad>（[MENU]で開く、[B]で閉じる）</pad>。セーブは<kb|touch>右上</kb|touch><pad>下</pad>の「メニュー」から。'),
      el('div', { class: 'panel__actions options-quick' }, [
        el('button', { class: 'btn btn--primary', type: 'button', onclick: () => this.close(), text: fromTitle ? 'タイトルに戻る' : game.pause?.paused ? '一時停止の画面に戻る' : 'ゲームに戻る' }),
        fromTitle ? null : el('button', { class: 'btn btn--labeled', type: 'button', onclick: () => this.open('menu') }, [icon('menu'), el('span', { class: 'btn__label', text: 'メニュー' })]),
        // 右上のボタンを押せないとき（コントローラー・一時停止中）だけ、マップもここから開く
        fromTitle || !(inputMode() === 'pad' || game.pause?.paused) ? null : el('button', { class: 'btn btn--labeled', type: 'button', onclick: () => this.open('map') }, [icon('map'), el('span', { class: 'btn__label', text: 'マップ' })]),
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

  /** UIの大きさ（自動 or 10〜150%）と文字の大きさ（10〜150%）。値は下書き（pendingUiScale・pendingTextScale）に置き、「適用」で設定に入れる */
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
    const slider = el('input', { type: 'range', min: SCALE_MIN, max: SCALE_MAX, step: 5, value: shown, 'aria-label': 'UIの大きさ', disabled: isAuto, oninput: (event) => {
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
    // 文字の大きさ（2026-12-24 ユーザー「UIと文字サイズを個別に」「最大150％」）
    const savedText = settings.get('textScale');
    const shownText = this.pendingTextScale ?? savedText;
    const textValue = el('span', { class: 'sound-settings__value', text: `${shownText}%` });
    const textSlider = el('input', { type: 'range', min: SCALE_MIN, max: SCALE_MAX, step: 5, value: shownText, 'aria-label': '文字の大きさ', oninput: (event) => {
      const value = Number(event.target.value);
      textValue.textContent = `${value}%`;
      this.pendingTextScale = value === savedText ? undefined : value;
      this.refreshOptionsApply();
    } });
    const m = viewMetrics();
    const now = Math.round(viewScale.f * 100);
    const note = `${auto < 1 ? `自動: ページが約${(1 / auto).toFixed(2)}倍に拡大されているので${autoPercent}%にします。` : '自動: ページの拡大は見つかっていません（100%）。'}`
      + (textZoom.k > 1.1 || textZoom.k < 0.9 ? ` 文字だけ約${textZoom.k.toFixed(2)}倍に拡大されていたので打ち消しています（打ち消し後 ${textZoom.after.toFixed(2)}倍）。` : '')
      + ` いま ${now}%（画面 ${m.screenWidth}×${m.screenHeight}・ページ ${m.innerWidth}×${m.innerHeight}・画素比 ${Math.round(m.dpr * 100) / 100}・文字 ${textZoom.k.toFixed(2)}倍・ボタンの文字 ${this.sampleButtonFont()}）。変えたらいちばん下の「適用」で反映します。`;
    return el('div', { class: 'ui-scale-setting' }, [
      el('div', { class: 'field sound-settings__row options-row' }, [el('span', { text: 'UIの大きさ' }), slider, valueNode]),
      el('label', { class: 'field field--check' }, [autoBox, el('span', { text: 'UIの大きさは自動（ページの拡大に合わせる）' })]),
      el('div', { class: 'field sound-settings__row options-row' }, [el('span', { text: '文字の大きさ' }), textSlider, textValue]),
      el('p', { class: 'save-note', text: 'UIの大きさは枠・ボタン・アイコン、文字の大きさは文字だけを変えます。' }),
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
    add('設定 文字の大きさ', `${this.game.settings?.get('textScale') ?? '?'}%`);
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

  /** オプションのいちばん下の「適用」（UIの大きさ・文字の大きさ を反映する） */
  renderOptionsApply() {
    this.optionsApplyButton = el('button', { class: 'btn btn--primary options-apply__btn', type: 'button', onclick: () => {
      if (this.pendingUiScale === undefined && this.pendingTextScale === undefined) return;
      const { settings } = this.game;
      const previous = { ui: settings.get('uiScale'), text: settings.get('textScale') };
      const next = { ui: this.pendingUiScale ?? previous.ui, text: this.pendingTextScale ?? previous.text };
      const apply = ({ ui, text }) => {
        settings.set('uiScale', ui);
        settings.set('textScale', text);
      };
      this.pendingUiScale = undefined;
      this.pendingTextScale = undefined;
      apply(next);
      this.render();
      // 押せなくなっても戻せるよう、「このままにする」を押さなければ10秒で元の大きさに戻す
      confirmViewScale(next, () => {
        apply(previous);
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
    const dirty = this.pendingUiScale !== undefined || this.pendingTextScale !== undefined;
    button.disabled = !dirty;
    button.title = dirty ? '変えた設定（UIの大きさ・文字の大きさ）を反映する' : '反映待ちの変更はありません';
  }

  /** 設定タブ: カメラ・音量・表示（スマホのUI配置は操作設定タブ） */
  renderOptionsSettings() {
    const game = this.game;
    const settings = game.settings;
    const slider = (key, label, min, max, step, format = (value) => `${Number(value).toFixed(1)}×`) => {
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
        slider('cameraSensitivity', inputMode() === 'kb' ? 'マウスの感度' : 'ドラッグの感度', 0.2, 3, 0.1),
        slider('padCameraSensitivity', 'コントローラーの感度', 0.2, 3, 0.1),
        check('invertX', '左右を反転する'),
        check('invertY', '上下を反転する'),
        check('firstPersonView', `一人称視点で遊ぶ（${guideText('<kb>{view} キー・右上の目のボタン</kb><touch>{view} ボタン</touch><pad>{view}</pad>')}でも切り替え）`, (on) => game.fpAim?.toggleView(on)),
        slider('fpFov', '一人称の視野角', FP_FOV_RANGE.min, FP_FOV_RANGE.max, 1, (value) => `${value}°`),
        slider('fpMotion', '一人称の揺れと傾き', 0, 100, 10, (value) => `${value}%`),
        check('driveCameraFollow', '運転中はカメラを車の後ろに回す'),
        el('div', { class: 'panel__actions' }, [el('button', { class: 'btn', type: 'button', onclick: () => {
          settings.resetCamera();
          this.render();
        }, text: 'カメラを初期設定に戻す' })]),
      ]),
      this.renderSoundSection(slider('factoryEar', '三人称で音を聞く位置（主人公〜カメラ）', 0, 100, 5, (value) => (value > 0 ? value < 100 ? `${value}%` : 'カメラ' : '主人公'))),
      el('div', { class: 'save-section' }, [
        el('h3', { class: 'save-section__title', text: '表示' }),
        // UIの大きさ（2026-12-16 ユーザー「アーティファクトで開くとUIがでかい」「10%〜200%をレンジで、オプションは最下層に適用ボタン」）。
        // 動かしただけでは変えず（指の下のUIが動いてしまうため）、オプションのいちばん下の「適用」で当てる。自動はページの拡大を見つけて縮め戻す（src/ui/viewScale.js）
        this.renderUiScaleSection(),
        check('showPerf', '負荷表示（FPS など）を出す', (on) => { game.hud.showPerf = on; }),
        // スマホ縦画面のコンパクトUI（2026-12-10。src/ui/portraitCompact.js）
        check('compactPortrait', guideText('スマホ縦画面はコンパクトなUIにする（課題は<touch>タップで</touch>たたむ）')),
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
    const clearButton = (onclick, label) => el('button', { class: 'btn btn--icon binding-clear', type: 'button', 'aria-label': `${label}の2つ目を外す`, title: '2つ目を外す', onclick }, [icon('trash-2')]);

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
      el('p', { class: 'save-note', text: '操作ボタン・画面の表示（課題・コンパス・ホットバーなど）・パネルやダイアログ・通知の位置と大きさを、ドラッグで変えられます。縦と横の画面で別々に保存します。' }),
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

  /** セーブしてから開き直す（Mod の変更を効かせる） */
  async reloadToApply() {
    const { saveSystem } = this.game;
    saveSystem.saveToBrowser();
    await Promise.race([saveSystem.lastWrite?.done, new Promise((resolve) => setTimeout(resolve, 8000))]); // クラウドへ送り終えてから
    window.location.reload();
  }

  /** Modタブ: 有効なModと、Mod管理（追加・有効/無効・削除） */
  renderOptionsMods() {
    const game = this.game;
    // Mod の追加・削除はゲームのデータを読み込むときに効くので、タイトルでは出さない
    if (game.isTitleHost) return [el('p', { class: 'save-note', text: 'Modの追加と削除は、ワールドを始めてからこのタブでできます。' })];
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
  renderSoundSection(earSlider) {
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
          else audio.play(bus.id === 'ui' ? 'click' : 'place');
        } });
        return el('div', { class: `field sound-settings__row sound-settings__row--mute${busMuted ? ' is-muted' : ''}` }, [mute, el('span', { text: bus.label }), slider, value]);
      }),
      earSlider,
      el('p', { class: 'save-note', text: '工場の機械とベルトの音だけに効きます。機械は18マス、ベルトは10マスまで聞こえます。' }),
      el('p', { class: 'save-note', text: '効果音: 効果音ラボ（soundeffect-lab.info）' }),
      el('p', { class: 'save-note', text: `BGM: zukisuzuki（zukisuzukibgm.com） ${BGM_CREDITS.join(' / ')}、Suno で作成 Grassland 2` }),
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
    const progressLine = (progress) => {
      const text = progressText(progress, this.game.hub.phases);
      return text ? `${text}（${progress.percent ?? 0}%）` : '—';
    };
    const nowProgress = this.game.hub.progressSummary();
    let savedAtNode = null;
    let savedProgressNode = null;
    const saveInfo = el('dl', { class: 'save-info' }, [
      el('div', {}, [el('dt', { text: '保存日時' }), (savedAtNode = el('dd', { text: savedAt ? formatSaveDate(savedAt) : 'まだ保存していません' }))]),
      el('div', {}, [el('dt', { text: '保存時の進行' }), (savedProgressNode = el('dd', { text: stored.progress ? progressLine(stored.progress) : '—' }))]),
      el('div', {}, [el('dt', { text: 'いまの進行' }), el('dd', { text: progressLine(nowProgress) })]),
    ]);
    // ワールド名（仕様 #832）。変えるとすぐ保存する
    const nameInput = el('input', { class: 'input', id: 'world-name', type: 'text', autocomplete: 'off', maxlength: WORLD_NAME_MAX, value: this.game.worldConfig.name, placeholder: '名前なし', onchange: () => {
      const name = cleanWorldName(nameInput.value);
      nameInput.value = name;
      this.game.worldConfig.name = name;
      const saved = saveSystem.saveToBrowser();
      if (saved !== false) savedAtNode.textContent = formatSaveDate(saveSystem.lastSavedAt ?? new Date());
      lastSavedNote.textContent = lastSavedText();
      setStatus(saved === false ? 'ワールド名を変えましたが、保存できませんでした' : 'ワールド名を保存しました', saved === false ? 'warn' : 'good');
    } });
    const lastSavedText = () => (saveSystem.lastSavedAt ? `最終保存 ${formatSaveDate(saveSystem.lastSavedAt)}` : 'まだ保存していません');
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
        el('label', { class: 'field' }, [el('span', { text: 'ワールド名' }), nameInput]),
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
        getText: () => toAsciiJson(saveSystem.serialize()),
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
      dataset: { resource: resource ?? 'all' },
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
          this.game.hud.toast(`スキャナー: ${kind.label}を探します（${count}か所）`, 'good');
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
        el('button', { class: 'btn btn--primary', type: 'button', onclick: () => this.reloadToApply(), text: '再読み込みして反映' }),
      ]),
      el('p', { class: 'save-note', text: '既存の動き（加工・倉庫など）で表せない特殊な設備は、JavaScriptでの拡張が必要です（プロトタイプでは未対応）。モデルを指定しない設備は汎用の箱で表示します。' }),
      status,
    ];
  }

  /** 新しいワールド（サイズ・シードを選ぶ。仕様20-1・20-2） */
  newWorldSection(setStatus) {
    const game = this.game;
    const world = game.worldConfig;
    // 選べるのは通常・無限だけ（2026-12-30 ユーザー決定。legacy は古いセーブ用）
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
          setStatus('無限ワールドを作っています…', 'info');
          game.switchWorld(settings());
        });
        return;
      }
      if (target.dataset.armed !== 'true') {
        target.dataset.armed = 'true';
        target.textContent = entry?.warning ? '警告を確認しました。もう一度押すと作成します' : 'もう一度押すと今のワールドを閉じて作成します';
        return;
      }
      setStatus('新しいワールドを作っています…', 'info');
      game.switchWorld(settings());
    }, text: '新しいワールドを作る' });
    updateWarning();
    // 始まりのバイオーム（#849）。降りる場所は、選んだバイオームの中からゲームが決める
    const biomeSelect = el('select', { class: 'input', id: 'new-world-biome' }, Object.entries(world.startBiomes ?? {}).map(([id, level]) => el('option', { value: id, text: `${game.data.biomes.find((biome) => biome.id === id)?.name ?? id}（${level}）` })));
    // チュートリアルあり／なしは、ワールドを作るときにだけ選ぶ（#745）
    const tutorialSelect = el('select', { class: 'input', id: 'new-world-tutorial' }, [
      el('option', { value: 'on', text: 'あり（操作を一つずつ案内）' }),
      el('option', { value: 'off', text: 'なし（案内なしで開始）' }),
    ]);
    const nameInput = el('input', { class: 'input', id: 'new-world-name', type: 'text', autocomplete: 'off', maxlength: WORLD_NAME_MAX, placeholder: '空欄でもよい' });
    const settings = () => ({ name: nameInput.value, size: select.value, seed: seedFromText(seedInput.value), startBiome: biomeSelect.value, tutorial: tutorialSelect.value === 'on' });
    return el('div', { class: 'save-section' }, [
      el('h3', { class: 'save-section__title', text: '新しいワールド' }),
      el('p', { class: 'save-note', text: `今のワールド: ${world.name ? `${world.name}・` : ''}${sizeLabel(world.sizes?.[world.size])}・シード ${world.seed}。今のワールドは先に保存（JSON書き出し）しておいてください。` }),
      el('label', { class: 'field' }, [el('span', { text: 'ワールド名' }), nameInput]),
      el('label', { class: 'field' }, [el('span', { text: '大きさ' }), select]),
      el('label', { class: 'field' }, [el('span', { text: 'シード値' }), seedInput]),
      el('label', { class: 'field' }, [el('span', { text: '始まりのバイオーム' }), biomeSelect]),
      el('label', { class: 'field' }, [el('span', { text: 'チュートリアル' }), tutorialSelect]),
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
    const note = el('p', { class: 'panel__subtitle', text: 'ONの間: 全設備が解放され、建設コスト不要（撤去してもコストは戻りません）。手作りは材料不要で即完成。設備の生産は通常どおり材料を使うので、下の「アイテムを追加」で補充してください。' });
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
      ['スライディング（止まっているときは、押している間しゃがむ）', k('slide'), 'スライド'],
      ['ジャンプ', k('jump'), 'ジャンプ'],
      ['調べる・採掘・実行', `${k('interact')} / 対象をクリック`, '右下の大きい「使う」ボタン / 対象をタップ'],
      ['乗り降り', k('vehicle'), '乗り物を選んで「使う」ボタンで乗る / 「降りる」ボタン'],
      ['リロード（銃）', k('reload'), 'リロードボタン'],
      ['射撃モードの切り替え（単発・バースト・連射）', k('fireMode'), '「単発」「バースト」「連射」のボタン（切り替えられる銃だけ）'],
      ['銃で殴る（銃剣付きは突く）', `${k('melee')}。銃剣付きは長押しで突撃`, '「殴る」ボタン。銃剣付きは「銃剣」ボタンで突く・長押しで突撃（銃を持っている間だけ）'],
      ['構える（銃・弓、一人称）', `右クリック長押し。構えている間はマウスで視点・左クリックで画面の中央へ撃つ`, '「構える」ボタンで切り替え。画面をなぞって視点・攻撃ボタンで画面の中央へ撃つ'],
      ['一人称視点 ⇔ 三人称視点', `${k('view')} / 右上の目のボタン。一人称の間はマウスで視点（カーソルが外れたら画面をクリック）・画面の中央の「+」が調べる・攻撃する向き。銃・弓は構えずに撃つと腰だめ`, '「視点」ボタンで切り替え。画面をなぞって視点・画面の中央の「+」の先を調べる・攻撃する'],
      ['調べる対象（↓）', `マウスカーソルを合わせる（クリックでそのまま実行）/ ${k('targetLeft')} 左の隣 / ${k('targetRight')} 右の隣（名前の横の ‹ ⇄ › でも。最初は画面の左端・右端から）`, '十字キー（←→ 左右の隣。最初は左端・右端から・↑ 一番近いもの・↓ やめる）/ 対象をタップでそのまま実行'],
      ['カメラ回転（90°）', '右上の回転ボタン', '右上の回転ボタン'],
      ['カメラ自由回転', '右ドラッグ / 中ドラッグ（銃・弓を持っている間の右ボタンは構える）', '画面をドラッグ'],
      ['建築モード', k('build'), '建築'],
      ['オプション', 'Esc', '右上の歯車ボタン'],
      ['ベルトを引く', 'なぞって敷く / 始点・終点をクリック（右クリック・Esc で取消）', '1本指でなぞって敷く / 始点・終点をタップ→決定'],
      ['建築中の移動', `${k1('moveUp')}${k1('moveLeft')}${k1('moveDown')}${k1('moveRight')} / ホイールでカメラ距離`, '2本指のスライド（開閉でカメラ距離）'],
      ['建築の終了', `${k('build')} / Esc`, '「終了」ボタン'],
      ['設置・撤去する高さ', `${k1('levelUp')} 上げる / ${k1('levelDown')} 下げる`, '高さの上下ボタン'],
      ['上下の方式（階段/垂直）', k('liftMode'), '上下ボタン'],
      ['持ち物', k('inventory'), '持ち物'],
      ['ホットバー', '1〜9', 'スロットをタップ'],
      ['ソナー', k('sonar'), 'ソナーボタン'],
      ['手に持つ道具', `${k('interact')} / 左クリックで、選ばずに近くの物へ使う。ピッケル=鉱石 / 斧=木 / クワ=畑（耕す・収穫・肥料）/ 鎌=周りの草 / 素手（0）=設備・乗り物を選ぶ（扉は道具を持ったままでも開く）`, '選ばずに、近くの物へ使う。ピッケル=鉱石 / 斧=木 / クワ=畑（耕す・収穫・肥料）/ 鎌=周りの草 / 素手（ホットバー右端の「手」）=設備・乗り物を選ぶ（扉は道具を持ったままでも開く）'],
      ['攻撃・使う（ホットバーで選んでいる物で変わる）', '左クリック（武器はカーソルで狙う。単発の銃（狙撃銃・ショットガン・拳銃など）は押したまま狙い、離すと発射・フルオートは押し続ける・バーストは1回で3発。食べ物=食べる・種=耕した畑に蒔く。目の前の家畜の餌になる物はあげる）', '右下の大きい「使う」ボタン。施設を選んでいれば開く・乗る、選んでいなければ手の物を使う（文字がそれに合わせて変わる。単発の銃は、一人称でも三人称でも、押したまま指をずらして向きを決め、離すと発射。連射の銃は、押している間、指をずらした向きへ撃ち続ける）'],
      ['カメラ距離', `ホイール / ${k1('zoomIn')} / ${k1('zoomOut')}`, '2本指でピンチ'],
      ['一時停止', `${k('pause')}（もう一度押すと再開）/ 右上の「メニュー」→「一時停止」`, '右上の「メニュー」→「一時停止」'],
      ['電力（電力網の一覧とグラフ）', '右上の「メニュー」→「電力」', '右上の「メニュー」→「電力」'],
      ['負荷表示', k('perf'), 'オプションの設定'],
    ];
    // 今の入力方法の表だけを出し、ほかの入力方法は押したら出す（#702・#703）
    const table = (heads, body) => el('div', { class: 'help-table-wrap' }, [
      el('table', { class: 'help-table' }, [
        el('thead', {}, [el('tr', {}, heads.map((head) => el('th', { text: head })))]),
        el('tbody', {}, body.map((row) => el('tr', {}, row.map((cell) => el('td', { text: cell }))))),
      ]),
    ]);
    const sections = {
      kb: () => [el('h3', { class: 'save-section__title', text: 'キーボード・マウス' }), table(['操作', 'キー'], rows.map(([name, key]) => [name, key]))],
      touch: () => [el('h3', { class: 'save-section__title', text: 'スマホ（タッチ）' }), table(['操作', '画面の操作'], rows.map(([name, , touch]) => [name, touch]))],
      pad: () => [
        el('h3', { class: 'save-section__title', text: 'コントローラー（Xbox 系）' }),
        el('p', { class: 'save-note', text: 'iOS・Android・Windows・Mac のブラウザで使えます。つないだら一度ボタンを押してください。' }),
        table(['場面', '操作'], padHelpRows(settings)),
      ],
    };
    const now = inputMode();
    const others = Object.keys(sections).filter((mode) => mode !== now);
    return [
      this.header('操作方法', 'スライディング中にジャンプすると、勢いを保ったまま少し速く移動できます。'),
      ...sections[now](),
      el('div', { class: 'panel__actions' }, [el('button', { class: 'btn', type: 'button', 'aria-expanded': String(Boolean(this.helpAll)), onclick: () => {
        this.helpAll = !this.helpAll;
        this.render();
      }, text: this.helpAll ? 'ほかの操作方法をたたむ' : 'ほかの操作方法も見る' })]),
      ...(this.helpAll ? others.flatMap((mode) => sections[mode]()) : []),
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
    if (this.panel.classList.contains('panel--routes')) {
      this.routeMap.update();
      return;
    }
    if (this.current.kind === 'map') {
      this.mapView?.update();
      return;
    }
    if (this.current.kind === 'power') {
      this.powerView?.update(this);
      return;
    }
    if (this.current.kind === 'machine') {
      const building = this.game.factory.buildings.get(this.current.context);
      if (!building) return;
      if (this.game.data.buildings.get(building.typeId).kind === 'belt') {
        this.updateBelt(building);
        return;
      }
      const signal = this.panel.querySelector('[data-live="circuit-signal"]');
      if (signal) {
        const text = building.signal > 0 ? '出しています' : '止まっています';
        if (signal.textContent !== text) signal.textContent = text;
      }
      const bar = this.panel.querySelector('[data-live="progress"]');
      if (bar) this.updateProgress(bar, building);
      // 個数が変わったら作り直す
      const stats = this.game.factory.power.networkStatsOf(building);
      const signature = `${building.input?.amount ?? 0}|${building.inputs ? Object.values(building.inputs).reduce((a, b) => a + Math.round(b), 0) : ''}|${building.output?.amount ?? 0}|${building.fuel?.amount ?? 0}|${Math.round((building.charge ?? 0) / 360)}|${Math.round(building.generating ?? 0)}|${building.powered}|${Math.round(building.fluidIn?.amount ?? 0)}|${Math.round(building.fluidOut?.amount ?? 0)}|${Math.round(building.fluidStore?.amount ?? 0)}|${building.typeId === 'pipe' || building.typeId === 'pump' ? Math.round(performance.now() / 500) : ''}|${building.slots ? building.slots.map((slot) => (slot ? 1 + Math.floor(Object.values(slot.storage).reduce((a, b) => a + b, 0) / 10) : 0)).join(',') : ''}|${building.storage ? Object.values(building.storage).reduce((a, b) => a + b, 0) + Object.keys(building.storage).length * 1e6 : ''}|${stats ? `${Math.round(stats.demand)}|${Math.round(stats.capacity)}|${stats.powered}|${stats.tripped}` : ''}|${this.game.factory.conveyor.levelGapsOf(building).map((gap) => `${gap.machine.id}${gap.io}${gap.offset}`).join(',')}`;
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
    if (this.current.kind === 'machine' && this.game.factory.buildings.get(this.current.context)?.typeId === 'space_elevator') {
      // ベルトで届いた数・打ち上げの状態・ランダム課題（引き直しまでの秒数も）が変わったら作り直す
      const store = this.game.factory.buildings.get(this.current.context).cargoStore ?? {};
      const signature = `${this.game.hub.elevator.signature}|${this.game.hub.randomTask.signature}|${Object.entries(store).join(';')}`;
      if (this.elevatorSignature !== signature && !this.transfer.dragging) {
        this.elevatorSignature = signature;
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
      // 状態（打ち上げ・帰還）が変わったら作り直す
      const signature = `${hub.state}|${hub.launch ? 1 : 0}|${hub.shuttle ? 1 : 0}|${hub.history.length}|${hub.tickets}|${hub.dayClock?.day ?? 0}|${this.hubTab === 'power' ? `${Math.floor(this.game.hubGenerator?.fuel?.amount ?? 0)}|${Math.round(this.game.hubGenerator?.generating ?? 0)}` : this.hubTab === 'overview' ? overviewSignature(this.game) : ''}`;
      const typing = this.panel.contains(document.activeElement) && document.activeElement.matches('input');
      if (this.hubSignature !== signature && !this.transfer.dragging && !typing) {
        this.hubSignature = signature;
        if (this.hubTab === 'deliver' || this.hubTab === 'shop' || this.hubTab === 'power' || this.hubTab === 'overview') this.render();
      }
      const line = this.panel.querySelector('[data-live="shuttle"]');
      const text = hub.launch ? '打ち上げ中…' : `シャトル往復中… 帰還まで${hub.shuttleSecondsLeft}秒（この間に次の課題を選べます）`;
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
  if (att.aimSpeed) parts.push(`構え${pct(att.aimSpeed)}${att.aimSpeed > 0 ? '速く' : '遅く'}`);
  if (att.raiseSpeed) parts.push('構え速度上昇');
  if (att.flash != null) parts.push(`マズルフラッシュ${att.flash < 1 ? '減少' : '増加'}`);
  if (att.hipSpread) parts.push(`腰撃ち精度${att.hipSpread < 0 ? '向上' : '低下'}`);
  if (att.adsSpread) parts.push(`構え時のブレ${att.adsSpread < 0 ? '減少' : '増加'}`);
  if (att.adsMoveSpread) parts.push(`移動中のADS精度${att.adsMoveSpread < 0 ? '向上' : '低下'}`);
  if (att.laser) parts.push('構えなくてもレーザーの所へ弾が飛ぶ');
  if (att.light) parts.push('前を照らす');
  if (att.adsMoveSpeed) parts.push('ADS中の移動速度低下');
  return parts.join('・');
}
