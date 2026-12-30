/**
 * hud.js
 * 常時表示のUI: ホットバー（9スロット・仕様8-5）、体力、現在の課題、方角、
 * 操作対象の案内、通知、負荷モニター、建築メニュー。
 * UIはシミュレーションの状態を読むだけで、ゲームのルールは持たない。
 */
import { formatTime } from '../systems/timing.js';
import { powerShortText } from '../systems/power.js';
import { el, itemIcon, toolIcon, formatNumber } from './dom.js';
import { icon } from './icons.js';
import { CompassBar } from './compassBar.js';
import { padGlyph, padHint, padText, padActionHint, keyActionText, padButtonFor } from './padGlyphs.js';
import { guide, guideText, setGuide, onInputModeChange } from './inputGuide.js';

/** 新しく解放された設備の印（#711） */
function newMark() {
  return el('span', { class: 'new-mark', title: '新しく解放されました', text: '新' });
}

/** 設備の名前のうち、小分類の見出しと同じ部分（「ベルトコンベア Mk.1」の「ベルトコンベア 」）。無ければ空 */
function groupHeadOf(name, groupName) {
  return name.startsWith(`${groupName} `) ? `${groupName} ` : '';
}

/** アイコン付きのボタン。short は、アイコンだけのボタンにスマホで添える短い名前（#743） */
export function iconButton(iconName, label, { key = null, keyExtra = '', pad = null, onclick, className = '', title = null, iconOnly = false, short = null } = {}) {
  // key / pad を '@操作名' にすると、オプションで変えた割り当てを表示する（gameSettings.js）
  const keyIsAction = typeof key === 'string' && key.startsWith('@');
  const padIsAction = typeof pad === 'string' && pad.startsWith('@');
  return el('button', { class: `btn btn--labeled${iconOnly ? ' btn--icon' : ''}${className ? ` ${className}` : ''}`, type: 'button', 'aria-label': label, title: title ?? (key && !keyIsAction ? `${label}（${key}）` : label), onclick }, [
    icon(iconName),
    iconOnly ? null : el('span', { class: 'btn__label', text: label }),
    short ? el('span', { class: 'btn__short', 'aria-hidden': 'true', text: short }) : null,
    key && !iconOnly ? (keyIsAction ? keyActionText(key.slice(1), 'btn__key kb-only', (name) => `${name}${keyExtra}`) : el('span', { class: 'btn__key kb-only', text: key })) : null,
    // コントローラー操作中は、キーの代わりに Xbox のボタンを出す（アイコンだけのボタンは右上に小さく）
    pad ? (padIsAction ? padActionHint(pad.slice(1), null, iconOnly ? 'btn__padbadge' : 'btn__pad') : padHint(pad, null, iconOnly ? 'btn__padbadge' : 'btn__pad')) : null,
  ]);
}

/** ホットバーの道具・装備のアイコン（Lucide） */
const SLOT_ICONS = { hand_tool: 'pickaxe', sonar: 'radar', dagger: 'sword', sword: 'swords', pistol: 'crosshair', rifle: 'target', ration: 'utensils', object_scanner: 'scan-search', detonator: 'bomb', rock_bomb: 'bomb' };
import { HubState } from '../systems/hub.js';
import { BUILD_CATEGORIES, buildGroupOf } from '../systems/buildMode.js';

import { HOTBAR_SIZE, TOOLS } from '../systems/hotbar.js';
import { itemIconUrl } from './itemIcons.js';
import { toUiRect, uiWidth } from './viewScale.js';
import { TOOL_TARGETS, heldToolTarget, targetVerb } from '../systems/handTools.js';
import { FIRE_MODE_NAMES, firesWhileHeld } from '../systems/gunsmith.js';

/** 通知の色に添えるアイコン（色だけに頼らない。DESIGN.md） */
const TOAST_ICONS = { good: 'circle-check', warn: 'triangle-alert' };
/** 操作の結果として鳴る音。これが鳴ったばかりの「できた」の通知は、成功の音を重ねない */
const RESULT_SOUNDS = ['place', 'placeHeavy', 'remove', 'container', 'pickup', 'craft', 'shopBuy', 'save', 'tickets', 'taskDone', 'hubReady', 'celebrate', 'sonar', 'chargeSet', 'explosion'];

export class Hud {
  constructor(game, root) {
    this.game = game;
    this.root = root;
    document.addEventListener('pointerdown', (event) => {
      const button = event.target?.closest?.('button, [role="button"]');
      this.lastPressed = button ? { button, at: performance.now() } : null;
    }, true);
    this.showPerf = game.settings?.get('showPerf') ?? false;

    this.buildLayout();
    this.bindEvents();
    onInputModeChange(() => { this.promptText = null; });
  }

  buildLayout() {
    const game = this.game;

    // 左上: 現在の課題
    this.taskCard = el('section', { class: 'hud-task', 'aria-live': 'polite' });

    // 右上: 方角・モード・メニュー
    this.compass = el('div', { class: 'hud-compass' });
    this.modeLabel = el('div', { class: 'hud-mode' });
    // 今いる所のバイオームと、そこで多く採れる資源（2026-11-30 ユーザー指定「バイオーム単位で資源が変わる」）
    this.biomeLabel = el('div', { class: 'hud-biome' });
    // 時計（仕様 13.5）: ゲーム内の時刻と日数
    this.clockLabel = el('div', { class: 'hud-clock', title: 'ゲーム内の時刻（現実の24分で1日・ゲーム内1時間＝現実60秒）' });
    this.biomeKey = null;
    const menuButtons = el('div', { class: 'hud-menu' }, [
      padHint('MENU', 'オプション', 'hud-menu__pad'),
      iconButton('rotate-ccw', 'カメラを左に回転', { iconOnly: true, short: '左回り', className: 'btn--camera-turn', onclick: () => game.cameraRig.rotate(-1) }),
      iconButton('rotate-cw', 'カメラを右に回転', { iconOnly: true, short: '右回り', className: 'btn--camera-turn', onclick: () => game.cameraRig.rotate(1) }),
      // 一人称視点 ⇔ 三人称視点（2026-12-10。スマホは操作ボタンの「視点」）
      this.viewButton = iconButton('scan-eye', '一人称視点 ⇔ 三人称視点', { key: '@view', iconOnly: true, className: 'btn--view', onclick: () => game.fpAim?.toggleView() }),
      this.muteButton = iconButton('volume-2', '音を消す', { iconOnly: true, short: '音', className: 'btn--sound', onclick: () => this.refreshMute(game.audio.toggleMute()) }),
      iconButton('map', 'マップ', { key: '@map', iconOnly: true, short: 'マップ', className: 'btn--map', onclick: () => game.panels.toggle('map') }),
      // 一時停止（#734）と電力の画面（#722）。スマホは場所が無いのでオプションから開く
      iconButton('zap', '電力', { iconOnly: true, short: '電力', className: 'btn--power', onclick: () => game.panels.toggle('power') }),
      iconButton('pause', '一時停止', { key: '@pause', iconOnly: true, short: '停止', className: 'btn--pause', onclick: () => game.pause.toggle() }),
      iconButton('hammer', '建築', { key: '@build', pad: '@build', className: 'btn--build', onclick: () => game.toggleBuildMode() }),
      iconButton('backpack', '持ち物', { key: '@inventory', pad: '@inventory', onclick: () => game.panels.toggle('inventory') }),
      iconButton('save', 'セーブ', { onclick: () => game.panels.toggle('save') }),
      this.creativeButton = iconButton('flask-conical', 'クリエイティブ', { className: 'btn--creative', title: 'クリエイティブモード（動作テスト用・全開放・資源不要）', onclick: () => game.panels.toggle('creative') }),
      // オプション（設定・操作設定・操作説明・Mod）。PC は Esc、コントローラーは ≡ でも開く（2026-12-03 ユーザー指示）
      iconButton('settings', 'オプション', { key: 'Esc', className: 'btn--options', onclick: () => game.panels.toggle('options') }),
    ]);
    this.topRight = el('div', { class: 'hud-topright' }, [el('div', { class: 'hud-topright__row' }, [this.clockLabel, this.biomeLabel, this.modeLabel]), menuButtons]);

    // 負荷モニター
    this.perf = el('div', { class: 'hud-perf' });

    // 下: 体力・ホットバー
    this.healthFill = el('div', { class: 'hud-health__fill' });
    this.healthText = el('span', { class: 'hud-health__text' });
    const healthBar = el('div', { class: 'hud-health', title: '体力' }, [this.healthFill, this.healthText]);
    // 体力の左: 持っている銃の予備の弾（マガジン換算）と、装填数/マガジン容量（2026-12-05 ユーザー「弾丸 60(3)  銃 10/20  HPゲージ」）
    this.ammoBox = el('div', { class: 'hud-ammo', hidden: true, 'aria-live': 'off' });
    this.ammoSignature = '';
    const health = el('div', { class: 'hud-vitals' }, [this.ammoBox, healthBar]);

    this.hotbarSlots = [];
    const hotbar = el('div', { class: 'hud-hotbar', role: 'toolbar', 'aria-label': 'ホットバー' });
    for (let index = 0; index < HOTBAR_SIZE; index += 1) {
      const slot = el('button', { class: 'hotbar-slot', type: 'button', onclick: () => this.tapSlot(index) });
      this.hotbarSlots.push(slot);
      hotbar.append(slot);
    }
    // しまうボタン（何も手に持っていない状態へ。キーボードは 0）
    this.holsterButton = el('button', { class: 'hotbar-slot hotbar-slot--holster', type: 'button', title: 'しまう（素手にする・0）', 'aria-label': 'しまう', onclick: () => game.hotbar.holster() }, [icon('hand', { size: 18 }), el('span', { class: 'hotbar-slot__key kb-only', text: '0' })]);
    hotbar.append(this.holsterButton);
    this.hotbarLabel = el('div', { class: 'hud-hotbar-label' });
    // コントローラー操作中は、ホットバーの両端に LB / RB を出す
    hotbar.prepend(padActionHint('hotbarPrev', null, 'hotbar-pad'));
    hotbar.append(padActionHint('hotbarNext', null, 'hotbar-pad'));
    this.bottomBar = el('div', { class: 'hud-bottom' }, [this.hotbarLabel, health, hotbar]);

    // 建築メニュー（建築モード中だけ表示）
    this.buildPalette = el('div', { class: 'build-palette', hidden: true });
    // 建築モードのカメラ: 手では回さず、90°回転ボタンで回す（1.0.0。PCは右下、スマホは調べる対象ボタンの上）
    this.buildCamera = el('div', { class: 'build-camera', hidden: true }, [
      iconButton('rotate-ccw', 'カメラを左に90°', { iconOnly: true, short: '左回り', onclick: () => game.cameraRig.rotate(-1) }),
      iconButton('rotate-cw', 'カメラを右に90°', { iconOnly: true, short: '右回り', onclick: () => game.cameraRig.rotate(1) }),
    ]);

    // 操作対象の案内
    this.prompt = el('button', { class: 'hud-prompt', type: 'button', hidden: true, onclick: () => game.interact() });

    // 通知
    this.toastArea = el('div', { class: 'hud-toasts', 'aria-live': 'polite' });

    // 流れ始めた BGM の曲名（#868）。右上のメニューの下に出す（置き場所は showBgmTitle）
    this.bgmTitleText = el('span');
    this.bgmTitle = el('div', { class: 'toast bgm-title', hidden: true }, [icon('music', { size: 15 }), this.bgmTitleText]);
    this.topRight.append(this.bgmTitle);

    // 電力不足で止まっている間、出し続ける表示（#707）。原因は書かない（#434「電力不足の理由は探させる」）
    this.powerAlertText = el('span', { class: 'power-alert__text', text: '電力不足で停止中' });
    this.powerAlert = el('div', { class: 'power-alert', hidden: true }, [
      icon('zap', { size: 16 }),
      this.powerAlertText,
      // コントローラーは画面のボタンを押せないので、設備の画面の「再開する」を使う
      el('button', { class: 'btn power-alert__restart', type: 'button', text: '再開する', onclick: () => this.pressRestartPower() }),
      el('span', { class: 'power-alert__pad pad-only', text: '設備を調べて再開' }),
    ]);
    this.powerStopped = 0;

    // 運転中の表示（速度・路面・積み荷・計測中のタイム・キー割り当て）と、積み荷・降りるボタン
    this.driveSpeed = el('span', { class: 'drive-bar__speed', text: '0' });
    this.driveInfo = el('span', { class: 'drive-bar__info' });
    this.driveTimer = el('span', { class: 'drive-bar__timer' });
    // PC のキー割り当て（スマホでは画面の運転ボタンを使うので出さない）
    this.driveKeys = el('span', { class: 'drive-bar__keys' }, [
      guide('span', 'kb-only', 'アクセル {moveUp+}　ブレーキ {moveDown+}　ハンドル {moveLeft} {moveRight}　強ブレーキ {handbrake}'),
      el('span', { class: 'pad-only drive-bar__pad' }, [padHint('RT', 'アクセル'), padHint('LT', 'ブレーキ'), padHint('LS', 'ハンドル'), padHint('A', '強ブレーキ')]),
    ]);
    this.driveBar = el('div', { class: 'drive-bar', hidden: true }, [
      el('div', { class: 'drive-bar__gauge' }, [this.driveSpeed, el('span', { class: 'drive-bar__unit', text: 'km/h' })]),
      el('div', { class: 'drive-bar__text' }, [this.driveInfo, this.driveKeys, this.driveTimer]),
      el('div', { class: 'drive-bar__buttons' }, [
        // コントローラーは持ち物のボタン（初期はビュー）で開く（2026-12-10）
        (this.driveCargoButton = el('button', { class: 'btn', type: 'button', onclick: () => game.panels.open('vehicle', game.driving) }, [
          (this.driveCargoLabel = el('span', { text: '積み荷' })),
          padActionHint('inventory', null, 'btn__pad'),
        ])),
        el('button', { class: 'btn btn--primary', type: 'button', onclick: () => (game.riding ? game.exitTrain() : game.exitVehicle()) }, ['降りる', keyActionText('vehicle', 'drive-bar__key kb-only', (key) => ` ${key}`), padHint('B', null, 'btn__pad')]),
      ]),
    ]);
    // 画面上の帯型コンパス（1.0.0。Hub はいつも出る）
    this.compassBar = new CompassBar(game, this.root);
    // スマホは右上の列を出さないので、時計だけコンパスの横に出す
    this.mobileClock = el('div', { class: 'hud-clock hud-clock--mobile' });
    this.root.append(this.mobileClock);
    this.root.append(this.taskCard, this.topRight, this.perf, this.bottomBar, this.buildPalette, this.buildCamera, this.prompt, this.powerAlert, this.toastArea, this.driveBar);
    this.renderHotbar();
  }

  bindEvents() {
    const events = this.game.events;
    events.on('hub:changed', () => this.renderTask());
    // Hub と脱出ポッドが置かれた・無くなったら、「はじまり」の手順と課題を出し直す（2026-12-17）
    const hubOrPod = (building) => ['hub', 'escape_pod'].includes(this.game.data.buildings.get(building?.typeId)?.kind);
    events.on('building:placed', (building) => { if (hubOrPod(building)) this.renderTask(); });
    events.on('building:removed', ({ building } = {}) => { if (hubOrPod(building)) this.renderTask(); });
    events.on('hub:shuttleLaunched', (task) => this.toast(`「${task.title}」を打ち上げました`, 'good'));
    events.on('elevator:ready', (order) => this.toast(`軌道エレベーター 第${order.number}便の品物が揃いました。打ち上げできます`, 'good'));
    events.on('hub:ready', (task) => this.toast(`「${task.title}」の納品が揃いました。Hub で打ち上げできます`, 'good'));
    events.on('hub:tickets', ({ count, reason }) => this.toast(`チケットを${count}枚もらいました${reason ? `（${reason}）` : ''}`, 'good'));
    events.on('challenge:started', (active) => this.toast(`チャレンジ「${active.name}」開始。排出口の品物をベルトで投入口へ運んでください（目標 毎分${active.target}個）`, 'good'));
    events.on('challenge:ended', ({ message }) => this.toast(message));
    events.on('challenge:cleared', ({ name, title, kept, returned }) => {
      this.toast(`チャレンジ「${name}」クリア！${title ? `称号「${title}」を手に入れました。` : ''}${returned ? 'エリアの中を片付けて、素材と中身を端末の横の取り出し箱に入れました' : ''}`, 'good');
      if (kept) this.toast(`片付けられなかった設備 ${kept} 台は、エリアに残しました`, 'warn');
    });
    events.on('hub:taskCompleted', (task) => {
      // 納品→解放（2026-12-16）: フェーズのステップも帰還したときに解放される
      const names = [...(task.unlocks ?? []).map((id) => this.game.data.buildings.get(id)?.name), ...(task.features ?? []).map((id) => (id === 'cloud_storage' ? 'クラウド倉庫をどこからでも使える機能' : null))].filter(Boolean);
      const unlockText = names.length ? `${names.join('、')}が解放されました。` : `「${task.title}」完了。`;
      this.toast(`シャトルが帰還しました。${unlockText}`, 'good');
      this.renderBuildPalette();
    });
    events.on('build:changed', () => this.renderBuildPalette());
    events.on('buildMemo:changed', () => {
      this.renderTask();
      if (this.game.buildMode.active) this.renderBuildPalette();
    });
    events.on('hotbar:changed', () => this.renderHotbar());
    events.on('bgm:started', (name) => this.showBgmTitle(name));
    events.on('save:autosaved', (info) => this.toast(info?.manual ? '保存しました' : '自動保存しました', info?.manual ? 'good' : 'info'));
    this.game.inventory.onChange(() => {
      this.renderTask();
      this.renderHotbar();
      if (this.game.buildMode.active) this.renderBuildPalette();
    });
  }

  get selectedSlot() {
    return this.game.hotbar.selected;
  }

  selectSlot(index) {
    this.game.hotbar.select(index);
  }

  /** スロットのタップ: 選び直し。選択中の食事をもう一度タップすると使う（スマホ向け） */
  tapSlot(index) {
    const hotbar = this.game.hotbar;
    const entry = hotbar.entry(index);
    if (index === hotbar.selected && hotbar.equipOf(entry)?.type === 'food') {
      this.game.useItemDown();
      return;
    }
    this.selectSlot(index);
  }

  renderHotbar() {
    const hotbar = this.game.hotbar;
    if (!hotbar) return;
    const selected = hotbar.selectedEntry;
    const equip = hotbar.equipOf(selected);
    // 操作の言葉は inputGuide.js の書式（入力方法と割り当てに付いてくる）
    const holdShot = '<kb>押して狙い、離すと発射（カーソルで照準）</kb><touch>「射撃」を押したまま指をずらして狙い、離すと発射</touch><pad>{attack}を押したまま[RS]で狙い、離すと発射</pad>';
    const melee = (verb) => `<kb>クリックで${verb}（カーソルの方向）</kb><touch>「攻撃」で近くの標的へ</touch><pad>{attack}で近くの標的へ</pad>`;
    const hints = {
      melee: melee('振る'),
      thrust: melee('突く'),
      single: holdShot,
      shotgun: holdShot,
      auto: '<kb>押している間、連射（カーソルで照準）</kb><touch>「連射」を押し続ける（指をずらすとその向きへ撃つ）</touch><pad>{attack}を押し続ける</pad>',
      bow: '<kb>長く押すほど遠くへ飛ぶ。離して放つ（カーソルで照準）</kb><touch>「射撃」を長く押すほど遠くへ飛ぶ。指をずらして狙い、離して放つ</touch><pad>{attack}を長く押すほど遠くへ飛ぶ。離して放つ</pad>',
      fishing: '水辺で<kb>クリックして投げ、浮きが沈んだらクリック</kb><touch>「釣る」で投げ、浮きが沈んだら「釣る」</touch><pad>{attack}で投げ、浮きが沈んだら{attack}</pad>',
      food: '<kb>クリックで食べる</kb><touch>「食べる」で食べる</touch><pad>{attack}で食べる</pad>（目の前に、それを餌にする家畜がいればあげる）',
      feed: '家畜の近くで<kb>クリックで</kb><touch>「あげる」で</touch><pad>{attack}で</pad>餌をあげる',
      seed: '耕した畑の<kb>マスをクリックして</kb><touch>前で「蒔く」で</touch><pad>前で{attack}を押して</pad>蒔く',
      chainsaw: '<touch>「切る」を</touch><pad>{attack}を</pad>押している間、周りの木と草をまとめて切る（燃料: 固形バイオ燃料）',
    };

    const toolHints = {
      ore: '近くの鉱石を採掘する',
      tree: '近くの木を伐採する',
      farm: '近くの畑を耕す・収穫する・肥料をまく',
      grass: '周りの草をまとめて刈る',
      lake: '池・川・海の水をくんで水パックにする',
      trough: '近くの水源に水を入れる（空き容器は手元に戻る）',
    };
    let hint = equip?.type === 'tool' ? toolHints[equip.target] : equip ? hints[firesWhileHeld(equip) ? 'auto' : equip.type] ?? '' : '';
    // 銃・弓は構える（一人称）と狙いやすい（2026-12-09）。構えている間は画面の中央へ撃つ
    const fpType = equip && ['single', 'shotgun', 'auto', 'bow'].includes(equip.type);
    if (fpType && this.game.aiming) {
      hint = `${equip.type === 'bow' ? '長く押して引き絞り、離して放つ' : firesWhileHeld(equip) ? '押している間、照準へ連射' : '<kb>押すと照準へ発射</kb><touch>「射撃」を押したまま指をずらして狙い、離すと発射</touch><pad>押すと照準へ発射</pad>'}（<kb>マウスで視点</kb><touch>画面をなぞって視点</touch><pad>[RS]で視点</pad>）`;
    } else if (fpType) hint += '。<kb>右クリック長押しで構える</kb><touch>「構える」で一人称</touch><pad>{aim}長押しで構える</pad>';
    this.game.touch?.setButtonLabels(this.buttonLabels());
    // 弾倉のある銃は残り弾数（リロード中はその表示）
    const ammo = this.game.ammoText?.(selected) ?? '';
    const labelText = selected && selected.tool !== 'hand_tool' ? `${hotbar.nameOf(selected)}${ammo ? `［${ammo}］` : ''}${hint ? `：${hint}` : ''}` : '';
    this.game.touch?.setReloadVisible?.(Boolean(this.game.canReload?.()));
    const selective = this.game.selectiveGun?.();
    this.game.touch?.setFireMode?.(selective ? FIRE_MODE_NAMES[this.game.gunsmith.fireMode(selective)] : null);
    const gun = this.game.gunMelee?.gun();
    this.game.touch?.setMelee?.(gun ? (gun.bayonet ? '銃剣' : '殴る') : null);
    this.game.touch?.setAimVisible?.(Boolean(this.game.fpAim?.weapon()), Boolean(this.game.aiming)); // 銃・弓を持っている間（2026-12-09）
    this.hotbarLabel.hidden = !labelText;
    setGuide(this.hotbarLabel, labelText);
    this.holsterButton?.classList.toggle('is-selected', hotbar.selected < 0);
    this.hotbarSlots.forEach((slot, index) => {
      const entry = hotbar.entry(index);
      const available = hotbar.isAvailable(entry);
      const count = entry?.item ? this.game.inventory.count(entry.item) : 0;
      const showCount = entry?.item && this.game.data.stackSize(entry.item) > 1;
      slot.classList.toggle('is-selected', index === hotbar.selected);
      slot.classList.toggle('is-unavailable', Boolean(entry) && !available);
      slot.title = `${hotbar.nameOf(entry)}${entry && !available ? '（持っていません）' : ''}`;
      slot.replaceChildren(...[
        el('span', { class: 'hotbar-slot__key kb-only', text: index + 1 }),
        entry ? el('span', { class: 'hotbar-slot__item' }, [entry.item ? itemIcon(this.game.data, entry.item) : itemIconUrl(`tool_${entry.tool}`) ? toolIcon(entry.tool, TOOLS[entry.tool]?.name) : icon(SLOT_ICONS[entry.tool] ?? 'circle-help')]) : null,
        showCount ? el('span', { class: 'hotbar-slot__count', text: count }) : null,
      ].filter(Boolean));
    });
  }

  /** ミュートボタンの見た目を今の設定に合わせる */
  refreshMute(muted = this.game.audio.settings.muted) {
    this.muteButton.classList.toggle('is-muted', muted);
    this.muteButton.setAttribute('aria-pressed', String(muted));
    this.muteButton.setAttribute('aria-label', muted ? '音を出す' : '音を消す');
    this.muteButton.title = muted ? '音を出す（いまは消音中）' : '音を消す（音量はセーブ画面）';
    this.muteButton.querySelector('.icon')?.replaceWith(icon(muted ? 'volume-x' : 'volume-2'));
  }

  /* ---------------- 通知 ---------------- */
  /**
   * tone は全画面で同じ意味にそろえる（#692）
   *   warn = できなかった・気を付ける（注意の音、押したボタンの揺れ） / good = 操作がうまくいった（成功の音） / info = 知らせ・操作の案内（音なし）
   * quiet: 操作の結果ではない知らせで、音を別に鳴らすもの（音とボタンの揺れを付けない）
   */
  toast(message, tone = 'info', { quiet = false } = {}) {
    // 1.0.0 E13: 押したボタンの操作ができなかったときは、そのボタンを小さく揺らす（無反応にしない）
    if (!quiet && tone === 'warn' && this.lastPressed && performance.now() - this.lastPressed.at < 450 && this.lastPressed.button.isConnected) {
      const button = this.lastPressed.button;
      button.classList.remove('is-denied');
      void button.offsetWidth;
      button.classList.add('is-denied');
      this.lastPressed = null;
    }
    if (quiet) { /* 音は鳴らさない */ } else if (tone === 'warn') this.game.audio?.play('warn');
    else if (tone === 'good' && !this.game.audio?.playedWithin?.(RESULT_SOUNDS, 0.25)) this.game.audio?.play('success'); // 設置音など、その操作の音が鳴ったばかりなら重ねない
    const toast = el('div', { class: `toast toast--${tone}` }, [TOAST_ICONS[tone] ? icon(TOAST_ICONS[tone], { size: 15 }) : null, el('span', { text: message })]);
    this.toastArea.append(toast);
    const toasts = this.toastArea.querySelectorAll('.toast:not(.bgm-title)');
    if (toasts.length > 4) toasts[0].remove();
    setTimeout(() => toast.classList.add('is-leaving'), 2600);
    setTimeout(() => toast.remove(), 3100);
  }

  /** 流れ始めた BGM の曲名を、右端の上寄りに5秒出す（#868）。BGM が聞こえない設定の間は出さない */
  showBgmTitle(name) {
    const { audio } = this.game;
    if (audio.isBusMuted('master') || audio.isBusMuted('music') || !audio.settings.master || !audio.settings.music) return;
    // スマホの縦画面と、右側に建築メニューが出る横画面では、メニューの下が空いていないので通知の列に並べる
    const inToasts = document.body.classList.contains('is-compact-portrait')
      || (!this.buildPalette.hidden && window.matchMedia('(orientation: landscape) and (max-height: 520px)').matches);
    (inToasts ? this.toastArea : this.topRight).append(this.bgmTitle);
    this.bgmTitleText.textContent = name;
    this.bgmTitle.classList.remove('is-leaving');
    this.bgmTitle.hidden = false;
    clearTimeout(this.bgmTitleTimer);
    this.bgmTitleTimer = setTimeout(() => {
      this.bgmTitle.classList.add('is-leaving');
      this.bgmTitleTimer = setTimeout(() => { this.bgmTitle.hidden = true; }, 500);
    }, 5000);
  }

  /**
   * 電力不足で止まったことの通知と、止まっている間の表示（#707）、再開ボタン（#672）。警報の音は soundHooks が鳴らす。
   * 止まっている電力網が増えたら通知する
   */
  updatePowerAlert() {
    const { power } = this.game.factory;
    const stopped = power.stoppedNetworks;
    if (stopped !== this.powerStopped) {
      if (stopped > this.powerStopped) this.toast('電力不足で電力網が止まりました。つながっている設備は動きません', 'warn', { quiet: true });
      this.powerStopped = stopped;
      this.powerAlertText.textContent = stopped > 1 ? `電力不足で停止中（${stopped}か所）` : '電力不足で停止中';
      this.powerAlert.hidden = !stopped;
      document.body.classList.toggle('is-power-out', stopped > 0);
    }
    if (this.powerAlert.classList.contains('can-restart') !== power.trippedCount > 0) this.powerAlert.classList.toggle('can-restart', power.trippedCount > 0);
  }

  /** 画面上の「再開する」: 1つならすぐ再開、2つ以上ならどれを再開するか選ぶ画面を開く */
  pressRestartPower() {
    const networks = this.game.factory.power.trippedNetworks();
    if (networks.length > 1) this.game.panels.open('power');
    else if (networks.length) this.restartPower(networks[0]);
  }

  restartPower(network) {
    if (this.game.factory.power.restart(network)) this.toast('電力網を再開しました', 'good', { quiet: true });
    else this.toast(`再開できません。${powerShortText(network.stats)}`, 'warn');
  }

  /* ---------------- 課題カード ---------------- */
  renderTask() {
    this.renderTaskBody();
    // 建築メモ（2026-12-16）は課題の下にくっつけて出す（UI配置の調整・縦画面のたたみも課題と一緒）
    const memo = this.renderBuildMemo();
    if (memo) this.taskCard.append(memo);
  }

  /**
   * 建築メモ（2026-12-12/12-16 ユーザー）: メモした設備と、素材ごとの「必要合計／持っている数」。足りない素材は薄い文字と点線（#416）。
   * 置いても減らさず、−／ごみ箱で手で消す。
   */
  // スマホ縦の建築中は、下のセリフが建築メニューに重ならないよう、メニューの上端までの高さを CSS に渡す
  syncPaletteGap() {
    requestAnimationFrame(() => {
      // 出てくる動き（transform）の途中でも正しいよう、位置ではなく高さ＋下の余白で測る。
      // offsetHeight はスマホの zoom（--ui-zoom）で縮む前の値になるので、画面に出ている高さを使う
      const bottom = parseFloat(getComputedStyle(this.buildPalette).bottom) || 0;
      const gap = this.buildPalette.hidden ? 0 : Math.ceil(toUiRect(this.buildPalette.getBoundingClientRect()).height + bottom);
      document.body.style.setProperty('--build-palette-gap', `${gap}px`);
      // 横画面では建築メニューが右側に出るので、セリフはメニューの左に収める
      const left = this.buildPalette.hidden ? uiWidth() : Math.floor(toUiRect(this.buildPalette.getBoundingClientRect()).left); // offsetLeft はスマホの zoom（--ui-zoom）で縮む前の値になる
      document.body.style.setProperty('--build-palette-left', `${left}px`);
    });
  }

  renderBuildMemo() {
    const game = this.game;
    const memo = game.buildMemo;
    if (!memo?.size) return null;
    const { data, inventory } = game;
    const totals = memo.totals();
    let shortKinds = 0;
    const materials = [...totals].map(([item, need]) => {
      const have = inventory.count(item);
      const short = !game.creative && have < need;
      if (short) shortKinds += 1;
      return el('li', { class: `build-memo__mat${short ? ' is-short' : ''}` }, [
        itemIcon(data, item, 'sm'),
        el('span', { class: 'build-memo__name', text: data.itemName(item) }),
        el('span', { class: 'build-memo__count', text: `${have}/${need}` }),
        short ? el('span', { class: 'build-memo__lack', text: `不足${need - have}` }) : null,
      ]);
    });
    const stop = (event) => event.stopPropagation();
    const small = (iconName, label, onclick) => el('button', { class: 'build-memo__btn', type: 'button', 'aria-label': label, title: label, onpointerdown: stop, onclick: (event) => {
      event.stopPropagation();
      onclick();
    } }, [icon(iconName, { size: 13 })]);
    // スマホ（2026-12-16 ユーザー「前に比べてUI巨大化してる」）: 課題カードを大きくしないよう、開くたびに1行にたたんだ状態から始める（PCは保存したたたみ具合）
    const touch = document.body.classList.contains('is-touch');
    const folded = touch ? !this.memoTouchOpen : memo.folded;
    const head = el('div', { class: 'build-memo__head', role: 'button', tabindex: '0', 'aria-expanded': String(!folded), title: folded ? 'メモをひらく' : 'メモをたたむ', onpointerdown: stop, onclick: (event) => {
      event.stopPropagation();
      if (touch) {
        this.memoTouchOpen = folded;
        this.renderTask();
      } else memo.setFolded(!memo.folded);
    } }, [
      icon('clipboard-list', { size: 14 }),
      el('span', { class: 'build-memo__title', text: touch ? `メモ ${memo.size}件` : `建築メモ（${memo.size}件）` }),
      el('span', { class: `build-memo__summary${shortKinds ? ' is-short' : ''}`, text: shortKinds ? `素材不足 ${shortKinds}種` : touch ? '素材OK' : '素材そろっています' }),
      icon(folded ? 'chevron-down' : 'chevron-up', { size: 14 }),
    ]);
    if (folded) return el('div', { class: 'build-memo is-folded' }, [head]);
    const builds = [...memo.entries].map(([typeId, count]) => el('li', { class: 'build-memo__build' }, [
      el('span', { class: 'build-memo__name', text: data.buildings.get(typeId)?.name ?? typeId }),
      small('minus', '1つ減らす', () => memo.setCount(typeId, count - 1)),
      el('span', { class: 'build-memo__count', text: `×${count}` }),
      small('plus', '1つ増やす', () => memo.setCount(typeId, count + 1)),
      small('trash-2', 'メモから消す', () => memo.remove(typeId)),
    ]));
    return el('div', { class: 'build-memo' }, [
      head,
      el('ul', { class: 'build-memo__builds' }, builds),
      el('ul', { class: 'build-memo__mats' }, materials),
      el('button', { class: 'build-memo__clear', type: 'button', onpointerdown: stop, onclick: (event) => {
        event.stopPropagation();
        memo.clear();
      }, text: 'メモを全部消す' }),
    ]);
  }

  renderTaskBody() {
    const { hub, data, inventory } = this.game;
    const task = hub.currentTask;
    this.taskCard.replaceChildren();
    this.taskStatus = null;
    this.taskCard.classList.toggle('hud-task--start', !this.game.hubBuilding && !this.game.benchmarkMode);

    // 2026-12-17: Hub がまだ無い（新しいワールドの始まり・解体して置き直す途中）ときは、Hub を建てるまでの手順を出す
    if (!this.game.hubBuilding && !this.game.benchmarkMode) {
      const hasParts = this.game.factory.materials.count('hub_parts') > 0;
      const pod = this.game.escapePod;
      const steps = [
        pod || !hasParts ? { text: '脱出ポッドを壊して部品を取り出す', done: !pod && hasParts } : null,
        { text: '建築メニューの「Hub・特殊」から Hub を置く', done: false },
      ].filter(Boolean);
      const list = el('ul', { class: 'hud-task__list' });
      for (const step of steps) {
        list.append(el('li', { class: step.done ? 'is-done' : '' }, [
          itemIcon(data, 'hub_parts', 'sm'),
          el('span', { class: 'hud-task__name', text: step.text }),
          el('span', { class: 'hud-task__count', text: step.done ? '済' : '' }),
        ]));
      }
      // append は null を「null」という文字にしてしまうので、出さない部品は除く（2.18.3）
      this.taskCard.append(...[
        el('div', { class: 'hud-task__eyebrow', text: 'はじまり' }),
        el('div', { class: 'hud-task__title', text: pod ? 'Hub を建てる' : 'Hub を置く' }),
        list,
        this.guideButton(),
      ].filter(Boolean));
      return;
    }

    if (hub.state === HubState.ALL_DONE) {
      this.taskCard.append(
        el('div', { class: 'hud-task__eyebrow', text: 'Hub 課題' }),
        el('div', { class: 'hud-task__title', text: 'すべてのフェーズを完了' }),
        el('p', { class: 'hud-task__note', text: '軌道エレベーターでチケットを集めて、ショップで使えます。' }),
      );
      return;
    }
    if (!task || hub.isDone(task.id) || hub.shuttle?.taskId === task.id) {
      this.taskCard.append(
        el('div', { class: 'hud-task__eyebrow', text: hub.inTutorial ? hub.tutorialName : 'Hub 課題' }),
        el('div', { class: 'hud-task__title', text: hub.cleared && !hub.openPhases.some((phase) => !phase.independent) ? '最終納品を完了' : '次の課題を選んでください' }),
      );
      this.taskStatus = el('p', { class: 'hud-task__note' });
      this.taskCard.append(this.taskStatus);
      this.updateTaskStatus();
      return;
    }

    const eyebrowText = task.tutorial ? `${hub.tutorialName} ${task.stage}` : `フェーズ${task.phaseNumber}「${task.phaseName}」 ${task.stage}`;
    const eyebrow = el('div', { class: 'hud-task__eyebrow', text: eyebrowText });
    const title = el('div', { class: 'hud-task__title', text: task.title });
    const list = el('ul', { class: 'hud-task__list' });
    for (const requirement of task.requirements) {
      const delivered = hub.delivered[requirement.item] ?? 0;
      const have = inventory.count(requirement.item);
      const done = delivered >= requirement.amount;
      list.append(
        el('li', { class: done ? 'is-done' : '' }, [
          itemIcon(data, requirement.item, 'sm'),
          el('span', { class: 'hud-task__name', text: data.itemName(requirement.item) }),
          this.tweenCount(el('span', { class: 'hud-task__count', text: `${delivered}/${requirement.amount}` }), `${task.stage}:${requirement.item}`, delivered, requirement.amount),
          !done && have > 0 ? el('span', { class: 'hud-task__have', text: `所持${have}` }) : null,
        ]),
      );
    }
    this.taskCard.append(eyebrow, title, list);
    // 1.0.0 E11: チュートリアルは、残りの納品に要る原料の合計も出す（鉄板×10 → 鉄鉱石×10 など）
    if (task.tutorial) {
      const raw = this.rawTotals(task.requirements.map((requirement) => ({ item: requirement.item, amount: Math.max(0, requirement.amount - (hub.delivered[requirement.item] ?? 0)) })));
      const entries = [...raw.entries()].filter(([item, amount]) => amount > 0 && !task.requirements.some((requirement) => requirement.item === item));
      if (entries.length) title.append(el('span', { class: 'hud-task__raw', text: `原料 ${entries.map(([item, amount]) => `${data.itemName(item)}×${Math.ceil(amount)}`).join('・')}` }));
    }
    this.taskStatus = el('p', { class: 'hud-task__note' });
    this.taskCard.append(...[this.taskStatus, this.guideButton()].filter(Boolean));
    this.updateTaskStatus();
  }

  /** 閉じたチュートリアルの案内を開き直すボタン（案内が出ている間・案内の無いワールドでは null） */
  guideButton() {
    const tutorial = this.game.tutorialGuide;
    if (!tutorial?.available || !tutorial.hidden) return null;
    return el('button', { class: 'btn hud-task__guide', type: 'button', text: '手順を見る', onpointerdown: (event) => event.stopPropagation(), onclick: (event) => {
      event.stopPropagation();
      tutorial.open();
    } });
  }

  /**
   * 1.0.0 段階7c（E18⑤）: 納品数は一気に切り替えず、前の数から数え上げる（増えたときだけ、少し跳ねる）
   * @returns {HTMLElement} span（そのまま並べられるように返す）
   */
  tweenCount(span, key, value, total) {
    this.shownCounts ??= new Map();
    const from = this.shownCounts.get(key);
    this.shownCounts.set(key, value);
    if (from === undefined || from >= value) return span;
    span.textContent = `${from}/${total}`;
    span.classList.add('is-bump');
    const start = performance.now();
    const duration = Math.min(600, 200 + (value - from) * 40);
    const step = (now) => {
      const t = Math.min(1, (now - start) / duration);
      const eased = 1 - (1 - t) ** 3;
      span.textContent = `${Math.round(from + (value - from) * eased)}/${total}`;
      if (t < 1) requestAnimationFrame(step);
      else span.classList.remove('is-bump');
    };
    requestAnimationFrame(step);
    return span;
  }

  /** 品物の一覧 → 原料（作り方の無い物・鉱石など）の合計。作り方はふつうのレシピ（最初に見つかったもの）をたどる */
  rawTotals(list, depth = 0, totals = new Map()) {
    const data = this.game.data;
    if (!this.recipeByOutput) {
      this.recipeByOutput = new Map();
      for (const recipe of data.recipes.values()) {
        const out = recipe.outputs?.[0]?.item;
        if (out && !recipe.legacy && !this.recipeByOutput.has(out) && !/alt|alternate|代替/.test(recipe.id)) this.recipeByOutput.set(out, recipe);
      }
    }
    for (const { item, amount } of list) {
      if (amount <= 0) continue;
      const recipe = depth < 8 ? this.recipeByOutput.get(item) : null;
      if (!recipe) {
        totals.set(item, (totals.get(item) ?? 0) + amount);
        continue;
      }
      const made = recipe.outputs[0].amount || 1;
      const batches = amount / made;
      this.rawTotals(recipe.inputs.map((input) => ({ item: input.item, amount: input.amount * batches })), depth + 1, totals);
    }
    return totals;
  }

  updateTaskStatus() {
    const hub = this.game.hub;
    this.updateShuttleBanner();
    this.updateLaunchButton();
    if (!this.taskStatus) return;
    let text = 'Hub の「納品」で、持ち物から納品します。';
    if (hub.state === HubState.READY) text = hub.shuttle ? 'シャトルの帰還を待っています。戻ったら打ち上げられます。' : '揃いました。Hub で打ち上げボタンを押してください。';
    if (hub.state === HubState.LAUNCHING) text = '打ち上げ中…';
    if (hub.state === HubState.SHUTTLE || hub.state === HubState.AWAITING_SELECTION) text = 'Hub で次の課題を選べます（シャトルが飛んでいる間も選べます）。';
    if (this.taskStatus.textContent !== text) this.taskStatus.textContent = text;
  }

  /** 画面上部: シャトルの帰還までのカウントダウン（1.0.0 仕様 3.10） */
  updateShuttleBanner() {
    const hub = this.game.hub;
    if (!this.shuttleBanner) {
      this.shuttleBannerText = el('span', { class: 'shuttle-banner__text' });
      this.shuttleBannerFill = el('span', { class: 'shuttle-banner__fill' });
      this.shuttleBanner = el('div', { class: 'shuttle-banner', hidden: true, 'aria-live': 'off' }, [icon('rocket', { size: 16 }), this.shuttleBannerText, el('span', { class: 'shuttle-banner__bar' }, [this.shuttleBannerFill])]);
      this.root.append(this.shuttleBanner);
    }
    const stage = hub.launchStage ?? hub.elevator.launchStage;
    let text = '';
    let ratio = 0;
    if (stage) {
      const words = { alarm: '打ち上げ準備', close: 'コンテナを閉鎖', convey: 'コンテナを搬入', lock: 'ロック', door: '扉を閉鎖', countdown: `カウントダウン ${Math.max(1, 3 - Math.floor(stage.t * 3))}`, liftoff: '打ち上げ' };
      text = words[stage.id] ?? '打ち上げ';
      ratio = 0;
    } else if (hub.shuttle) {
      text = `シャトル帰還まで ${hub.shuttleSecondsLeft}秒`;
      ratio = hub.shuttleProgress ?? 0;
    } else if (hub.challenge?.active) {
      const challenge = hub.challenge;
      const active = challenge.active;
      const seconds = challenge.config.seconds ?? 60;
      text = `チャレンジ ${active.name}: 毎分${challenge.rate} / ${active.target}個`;
      if (challenge.elapsedSeconds < seconds) text += `（計測 ${challenge.elapsedSeconds}/${seconds}秒）`;
      ratio = Math.min(1, challenge.rate / Math.max(1, active.target));
    }
    this.shuttleBanner.hidden = !text || Boolean(this.game.panels?.isOpen); // 画面を開いている間は、題名と✕に重なるので出さない
    if (this.shuttleBannerText.textContent !== text) this.shuttleBannerText.textContent = text;
    this.shuttleBannerFill.style.transform = `scaleX(${ratio})`;
  }

  /** 納品が揃ったら Hub の近くに大きな打ち上げボタン（1.0.0 仕様 5.4） */
  updateLaunchButton() {
    const game = this.game;
    const hub = game.hub;
    if (!this.launchButton) {
      this.launchButton = el('button', { class: 'launch-button', type: 'button', hidden: true, onclick: () => this.launchTarget?.pressLaunch() }, [
        icon('rocket', { size: 28 }), el('span', { class: 'launch-button__text', text: '打ち上げ' }),
      ]);
      this.root.append(this.launchButton);
    }
    // 巨大Hub では、敷地の中ならどこからでも押せる
    const near = game.factory.giantHub.contains(game.player.position.x, game.player.position.z) || (game.distanceToHub?.() ?? 0) < 16;
    // 軌道エレベーターも、品物がそろって近くにいるときに同じボタンを出す（2026-12-25）
    this.launchTarget = hub.canLaunch && near ? hub : hub.elevator.canLaunch && game.distanceToElevator() < 16 ? hub.elevator : null;
    const show = Boolean(this.launchTarget) && !game.buildMode?.active && !game.panels?.isOpen;
    if (this.launchButton.hidden === show) this.launchButton.hidden = !show;
  }

  /* ---------------- 建築メニュー ---------------- */
  renderBuildPalette() {
    const game = this.game;
    const buildMode = game.buildMode;
    this.buildPalette.hidden = !buildMode.active;
    if (!buildMode.active) this.syncPaletteGap();
    this.buildCamera.hidden = !buildMode.active;
    this.bottomBar.hidden = buildMode.active;
    if (!buildMode.active) return;

    // 分類タブ（中身のある分類だけ）
    const categories = BUILD_CATEGORIES.filter((category) => buildMode.typesInCategory(category.id).length > 0);
    const lastSelection = this.lastPaletteSelection;
    const tabs = el('div', { class: 'palette-tabs', role: 'tablist' }, [padHint(['LB', 'RB'], null, 'tabs-pad'), ...categories.map((category) => el('button', {
      class: `tab${buildMode.category === category.id ? ' is-active' : ''}`,
      type: 'button',
      role: 'tab',
      'data-category': category.id,
      'aria-selected': String(buildMode.category === category.id),
      onclick: () => buildMode.setCategory(category.id),
    }, [category.name, buildMode.typesInCategory(category.id).some((def) => game.factory.newUnlocks.has(def.id)) ? newMark() : null]))]);

    // 小分類ごとに見出しを付けてまとめる（小分類が1つだけの分類では見出しを出さない）
    const groups = [];
    buildMode.typesInCategory().forEach((def, index) => {
      const group = buildGroupOf(def);
      if (groups.at(-1)?.group !== group) groups.push({ group, items: [] });
      groups.at(-1).items.push(makeItem(def, index, group));
    });
    const items = groups.flatMap((entry) => entry.items);
    const list = groups.map((entry) => el('div', { class: 'palette-group', role: 'group', 'aria-label': entry.group.name }, [
      groups.length > 1 ? el('div', { class: 'palette-group__label', text: entry.group.name }) : null,
      el('div', { class: 'palette-group__items' }, entry.items),
    ]));
    function makeItem(def, index, group) {
      // 見出しと同じ言葉で始まる名前（ベルトコンベア Mk.1 など）は、狭い画面では見出しの分を省く
      const head = groupHeadOf(def.name, group.name);
      const isNew = game.factory.newUnlocks.has(def.id);
      const unlocked = game.factory.isUnlocked(def.id);
      const affordable = game.creative || game.factory.materials.hasAll(def.cost ?? []);
      const selected = !buildMode.removeMode && buildMode.selectedTypeId === def.id;
      const unit = def.onFloor ? '/マス' : def.placement === 'line' ? '/区間' : def.placement === 'lift' ? '/段' : def.placement === 'area' ? '/マス' : '';
      const cost = game.creative
        ? '無料'
        : (def.cost ?? []).length
          ? def.cost.map((entry) => `${game.data.itemName(entry.item)}×${entry.amount}`).join(' ') + unit
          : '素材なし';
      let size = `${def.size.width}×${def.size.depth}`;
      if (def.placement === 'line' || def.placement === 'lift') size = def.itemsPerMinute ? `毎分${def.itemsPerMinute}` : def.onFloor ? 'なぞる' : '1区間';
      if (def.placement === 'wire') size = def.hose ? `最大${def.maxLength}マス` : '電柱間';
      if (def.placement === 'vertex') size = '頂点';
      if (def.placement === 'area') size = '範囲';
      if (def.placement === 'paint') size = '塗装';
      if (def.generatorMW) size += `・${def.generatorMW}MW`;
      if (def.capacityMWh) size += `・${def.capacityMWh}MWh`;
      if (def.stacks) size += `・${def.stacks}スタック`;
      const carried = def.kind === 'container' ? game.factory.carriedContainers.length : 0;
      const memoCount = game.buildMemo?.entries.get(def.id) ?? 0;
      return el(
        'button',
        {
          class: `palette-item${selected ? ' is-selected' : ''}${selected && lastSelection !== def.id ? ' is-pop' : ''}${unlocked ? '' : ' is-locked'}${affordable ? '' : ' is-short'}`,
          type: 'button',
          'data-type': def.id,
          disabled: !unlocked,
          onclick: () => buildMode.select(def.id),
          // PC: 右クリックで建築メモに足す（2026-12-16）
          oncontextmenu: (event) => {
            event.preventDefault();
            game.buildMemo?.add(def.id);
            game.hud.toast(`${def.name}を建築メモに足しました`, 'good');
          },
          title: guideText(`${def.description ?? ''}${affordable ? '' : '\n（素材が足りません）'}${unlocked ? '<kb>\n右クリックで建築メモに足す</kb>' : ''}`),
        },
        [
          el('span', { class: 'palette-item__key kb-only', text: index + 1 }),
          el('span', { class: 'palette-item__name' }, [head ? el('span', { class: 'palette-item__head', text: head }) : null, def.name.slice(head.length)]),
          isNew ? newMark() : null,
          memoCount ? el('span', { class: 'palette-item__memo', title: `建築メモに${memoCount}個` }, [icon('clipboard-list', { size: 11 }), String(memoCount)]) : null,
          !unlocked ? el('span', { class: 'palette-item__meta' }, [icon('lock', { size: 13 }), '未解放']) : el('span', { class: 'palette-item__meta', text: carried ? `${size}・持ち運び中 ${carried}個（無料で置ける）` : `${size}・${cost}` }),
        ],
      );
    }

    const isTouch = game.touch.enabled;
    const def = buildMode.selectedDef;
    const isArea = (def?.placement === 'area' || def?.placement === 'paint') && !buildMode.removeMode;
    const isLine = (def?.placement === 'line' || def?.placement === 'wire' || isArea) && !buildMode.removeMode;
    let confirmText = buildMode.removeMode ? '撤去する' : '設置する';
    if (isLine) confirmText = buildMode.lineStart ? '終点を決定' : buildMode.curveMode && buildMode.canCurve ? '設置する' : '始点を決定';
    if (isArea) confirmText = buildMode.lineStart ? '反対の角を決定' : '角を決定';
    if (def?.placement === 'lift' && !buildMode.removeMode) confirmText = buildMode.lineStart ? '上の高さを決定' : '底の高さを決定';
    const levelTools = buildMode.removeMode
      ? [
        // 撤去する高さ（2026-12-17 ユーザー「上下高さ切り替え」）。自動 = 指した物をそのまま撤去
        el('div', { class: 'palette-level', title: '撤去する高さ: 自動は指した物を撤去。段を選ぶと、上の物に隠れていてもその段の物だけを撤去（0段目より下げると自動に戻る）' }, [
          iconButton('chevron-down', '低くする', { key: 'G', pad: 'LT', iconOnly: true, short: '低く', onclick: () => buildMode.changeLevel(-1) }),
          el('span', { class: 'palette-level__value', text: buildMode.removeLevel === null ? '高さ自動' : `地面+${buildMode.removeLevel}` }),
          iconButton('chevron-up', '高くする', { key: 'T', pad: 'RT', iconOnly: true, short: '高く', onclick: () => buildMode.changeLevel(1) }),
        ]),
      ]
      : buildMode.usesLevel
      ? [
        el('div', { class: 'palette-level' }, [
          iconButton('chevron-down', '低くする', { key: '@levelDown', pad: 'LT', iconOnly: true, short: '低く', onclick: () => buildMode.changeLevel(-1) }),
          el('span', { class: 'palette-level__value', text: `${def?.kind === 'roof' ? '壁の上' : '地面'}+${buildMode.level}` }),
          iconButton('chevron-up', '高くする', { key: '@levelUp', pad: 'RT', iconOnly: true, short: '高く', onclick: () => buildMode.changeLevel(1) }),
        ]),
        buildMode.canCurve
          ? iconButton(['arrow-up', 'corner-up-left', 'corner-up-right'][buildMode.curveMode], ['カーブ: なし', 'カーブ: 左', 'カーブ: 右'][buildMode.curveMode], { key: '@slide', pad: 'R3', title: guideText('ベルトのカーブ（{curve}）: なし → 左 → 右'), className: buildMode.curveMode ? 'is-active' : '', onclick: () => buildMode.cycleCurveMode() })
          : null,
        isLine && def.kind !== 'roof' && !def.onFloor ? iconButton('move-vertical', buildMode.liftMode === 'stair' ? '上下: 階段' : '上下: 垂直', { key: '@liftMode', pad: 'L3', title: guideText('上下の方式（{liftMode}）'), onclick: () => buildMode.toggleLiftMode() }) : null,
      ]
      : [];
    // スマホ縦画面のコンパクトUIだけ: 一覧をたたんで操作ボタンだけにする（ほかの画面では CSS で隠す）
    const folded = Boolean(game.portraitCompact?.fold.palette);
    const foldButton = iconButton(folded ? 'chevron-up' : 'chevron-down', folded ? '一覧' : 'たたむ', {
      className: 'palette-fold',
      title: folded ? '設備の一覧をひらく' : '設備の一覧をたたんで、操作ボタンだけにする',
      onclick: () => game.portraitCompact?.setFold('palette', !folded),
    });
    const tools = el('div', { class: 'palette-tools' }, [
      foldButton,
      iconButton('rotate-cw', '回転', { key: '@rotate', pad: 'X', className: 'palette-rotate', onclick: () => buildMode.rotate() }),
      iconButton('trash', '撤去', { key: '@remove', pad: 'Y', className: `palette-remove${buildMode.removeMode ? ' is-active' : ''}`, onclick: () => buildMode.toggleRemoveMode() }),
      // 建築メモに足す（2026-12-16）。選んでいる設備を1つ足す。メモは課題の下に出る
      def && !buildMode.removeMode ? iconButton('clipboard-list', 'メモ＋', { title: `${def.name}を建築メモに足す（必要な素材の合計が課題の下に出ます）`, onclick: () => {
        game.buildMemo?.add(def.id);
        game.hud.toast(`${def.name}を建築メモに足しました`, 'good');
      } }) : null,
      ...levelTools,
      iconButton('layers', buildMode.sliceOn ? 'スライス: 入' : 'スライス: 切', { pad: 'VIEW', title: guideText('縦スライス: いま置く高さの1段上より上を隠して、その層の全体を見る（高さ {levelUp}・{levelDown} に付いてくる）'), className: buildMode.sliceOn ? 'is-active' : '', onclick: () => buildMode.toggleSlice() }),
      isLine && buildMode.lineStart ? iconButton('undo-2', '取消', { key: 'Esc', pad: 'B', className: 'palette-cancel', onclick: () => buildMode.cancelLine() }) : null,
      isTouch ? iconButton(buildMode.removeMode ? 'trash' : 'check', confirmText, { pad: 'A', className: 'btn--primary', onclick: () => buildMode.confirm() }) : null,
      iconButton('log-out', '終了', { key: '@build', keyExtra: buildMode.lineStart ? '' : '/Esc', pad: buildMode.lineStart ? null : 'B', className: 'palette-exit', onclick: () => game.toggleBuildMode() }),
    ]);

    // 案内の言葉は inputGuide.js の書式で書く（入力方法と割り当てに付いてくる。#696・#702〜#704）
    const isRoute = def?.kind === 'rail' || def?.kind === 'truck_route';
    const corner = buildMode.lineStart ? '反対の角' : def?.placement === 'paint' ? '塗る範囲の角' : '敷く範囲の角';
    let hintText;
    if (buildMode.removeMode) {
      hintText = (buildMode.removeLevel === null
        ? '撤去する設備を<kb>クリック</kb><touch>タップ</touch><pad>照準に合わせて[A]</pad>。素材と中身は持ち物に戻ります。高さを選ぶと、上の物に隠れた設備も撤去できます。'
        : `地面+${buildMode.removeLevel} の高さにある設備だけを撤去します。上の物に隠れていても選べます。いちばん下より低くすると自動に戻ります。`)
        + '<pad>[LT][RT]で撤去する高さ。[Y]で設置に戻る。</pad>';
    } else if (def?.hose) {
      hintText = buildMode.lineStart
        ? `つなぐ先（矢印）を{place}選びます。給水ホースは最大${def.maxLength}マスで、届く範囲を緑の輪、届かない所を赤い矢印で示します。`
        : `給水口か水源（青い矢印）かスプリンクラー（黄色の矢印）を{place}選びます。給水口・水源1つにスプリンクラー${def.maxLinks}台まで。畑の上も通せます。`;
    } else if (def?.placement === 'wire') {
      hintText = buildMode.lineStart
        ? `つなぐ先の電柱か設備の接続口（矢印）を{place}選びます。電線は最大${game.data.config.power?.wireMaxLength ?? 100}mで、届く範囲を緑の輪、届かない接続口を赤い矢印で示します。1本つなぐと終わるので、次の電線はもう一度始点から選びます。設備どうしは直接つなげません。`
        : '電柱か設備の接続口（黄色の矢印）を{place}選びます。電線は電柱→電柱、電柱→設備だけで、地面には置けません。1本にケーブル×1。';
    } else if (isArea) {
      hintText = def.placement === 'paint'
        ? `${corner}を{place}選びます。ブロックか土台の上だけ塗れます。{rotate} で模様の向き（矢印の向き）を回します。`
        : `${corner}を{place}選びます。${def.name}を長方形に並べます（1辺最大${game.data.config.build.maxAreaSide ?? 32}マス）。${def.kind === 'roof' ? 'まわりの壁の上にのり、壁が無ければ床から2段上に浮きます。' : '始点と同じ高さでまっすぐ並ぶので、谷の上にも渡せます。'}${def.surface === 'farm' ? '' : '地面と重なる所は赤く出て、置けません。'}`;
    } else if (def?.placement === 'rail_vehicle') {
      hintText = '線路の上に{place}列車を置きます。置いたら列車の画面で、走る路線を選びます。';
    } else if (isRoute) {
      hintText = `<kb>ドラッグでなぞると</kb><touch>1本指でなぞると</touch><pad>[A]を押したまま[LS]で動かすと</pad>、その道筋に敷きます。または${buildMode.lineStart ? '終点' : '始点'}を{place}選んでL字に敷きます。隣の${def.kind === 'rail' ? '線路' : '道'}と自動でつながります（向きなし・分岐も可）。`;
    } else if (def?.placement === 'vehicle') {
      hintText = '{place}車両を置きます。{rotate} で向きを回します。置いたら近づいて {vehicle} で運転。';
    } else if (def?.placement === 'lift') {
      hintText = buildMode.lineStart
        ? `上の高さ（出口）を選んで決定（今は 地面+${buildMode.level}。底は 地面+${buildMode.lineStart.y - buildMode.inLayer(() => game.factory.groundTop(buildMode.lineStart.x, buildMode.lineStart.z))}）。底より低くすると下りのリフトになります。<kb>右クリック／</kb>{cancel} で取り消し。`
        : `底の高さ（入口、地面+N。今は+${buildMode.level}）を選んで置く場所を決定し、次に上の高さを選んでもう一度決定します。背面から入り正面から出ます（{rotate} で向き）。ベルトを垂直式で引いても、上下の部分はこのリフトになります。`;
    } else if (def?.placement === 'vertex') {
      hintText = 'セルの角（頂点）に{place}電柱を立てます。';
    } else if (isLine) {
      hintText = buildMode.lineStart
        ? `終点を<kb>クリック</kb><touch>タップして「終点を決定」</touch><pad>照準に合わせて[A]</pad>。${def.onFloor ? '床の高さに沿って敷きます。' : `高さを変えると${buildMode.liftMode === 'stair' ? '階段式（3ブロックで1段）' : '垂直式（リフト）'}で上下します。`}<kb>右クリック／</kb>{cancel} で取り消し。`
        : `<kb>ドラッグでなぞった向きに敷く、または始点をクリック</kb><touch>1本指でなぞった向きに敷く、または始点をタップして「始点を決定」</touch><pad>[A]を押したまま[LS]で動かすと、なぞって敷く。短く押すと始点を決める</pad>。${buildMode.canCurve ? (buildMode.curveMode ? `カーブ中: 1マスなら${buildMode.curveMode === 1 ? '左' : '右'}に曲がる角を置き、曲がり角は必ずカーブになります（{rotate} で向き）。` : '「カーブ」で角のベルトを置けます。') : ''}${def?.kind === 'pipe' && !def.junction ? '設備の液体口やパイプの端から引くとつながり、曲がり角はなめらかに曲がります（隣に置いただけではつながりません）。' : ''}`;
    } else hintText = '<kb>クリックで設置、右クリックで撤去。{moveUp}{moveLeft}{moveDown}{moveRight} で視点移動、ホイールでズーム。ベルトの端の近くでは搬入出口がそろう位置に吸着します。</kb><touch>1本指で置く場所を選んで「設置する」。</touch><pad>照準に[A]で設置。[LS]視点移動 [RS]左右で回す・上下でズーム。</pad>';
    // スマホの移動は、選んでいる物によらずいつも2本指（#744）
    const hint = guide('p', 'palette-hint', `${hintText}<touch>2本指のスライドで移動、開閉でカメラ距離。</touch>`);
    const padHelp = el('div', { class: 'palette-pad pad-only' }, [
      padText(`[DPAD]移動・伸ばす　[LB][RB]設備　[LT][RT]高さ　[X]回転　[Y]撤去${buildMode.canCurve ? '　[R3]カーブ' : ''}　[VIEW]スライス　[B]${buildMode.lineStart ? '取消' : '終了'}`, 'p', 'palette-pad__keys'),
    ]);
    // スマホ縦画面のコンパクトUIでは一覧の説明を省くので、選んでいる設備の大きさ・費用だけを1行で出す（CSS で他の画面は隠す）
    const selectedItem = items.find((node) => node.classList?.contains('is-selected'));
    const info = guide('p', 'palette-info', buildMode.removeMode
      ? buildMode.removeLevel === null ? '撤去: 設備を<kb>クリック</kb><touch>タップ</touch><pad>照準に合わせて[A]</pad>すると、すぐ撤去します' : `撤去: 地面+${buildMode.removeLevel} の高さの設備だけ`
      : selectedItem ? `${selectedItem.querySelector('.palette-item__name')?.textContent ?? ''}　${selectedItem.querySelector('.palette-item__meta')?.textContent ?? ''}` : '置く設備を選んでください');
    this.buildPalette.replaceChildren(tabs, info, el('div', { class: 'palette-items' }, list), tools, hint, padHelp);
    this.syncPaletteGap();
    this.lastPaletteSelection = buildMode.selectedTypeId;
  }

  /** 時計: 分が変わったときだけ書き換える */
  updateClock() {
    const clock = this.game.dayClock;
    if (!clock) return;
    if (this.mobileClock && this.compassBar) this.mobileClock.hidden = this.compassBar.node.hidden;
    const text = `${clock.isNight ? '☾' : '☀'} ${clock.label()}`;
    if (text === this.clockText) return;
    this.clockText = text;
    for (const label of [this.clockLabel, this.mobileClock]) {
      if (!label) continue;
      label.textContent = text;
      label.classList.toggle('is-night', clock.isNight);
    }
    this.clockLabel.title = `${clock.day + 1}日目 ${clock.label()}（現実の24分で1日・ゲーム内1時間＝現実60秒）`;
  }

  /** 今いるバイオームの名前と資源（多い順に3つ）。バイオームが変わったときだけ書き換える */
  updateBiomeLabel() {
    const game = this.game;
    const terrain = game.factory.terrain;
    if (!terrain?.biomeAt) return;
    const position = (game.driving && game.vehicles.vehicles.get(game.driving)) || game.player.position;
    const biome = terrain.biomeAt(Math.floor(position.x), Math.floor(position.z));
    if (!biome || biome.id === this.biomeKey) return;
    this.biomeKey = biome.id;
    const resources = Object.entries(biome.resources ?? {}).sort((a, b) => b[1] - a[1]).map(([item]) => game.data.itemName(item));
    this.biomeLabel.replaceChildren(
      el('span', { class: 'hud-biome__name', text: biome.name ?? biome.id }),
      el('span', { class: 'hud-biome__res', text: resources.slice(0, 3).join('・') }),
    );
    this.biomeLabel.title = `${biome.name}で見つかる資源: ${resources.join('・')}`;
  }

  updateDriveBar() {
    const game = this.game;
    const train = game.riding ? game.rail.trains.get(game.riding) : null;
    this.driveBar.classList.toggle('is-riding', Boolean(train));
    if (train) {
      // 旅客列車に乗っている間: 速さ・次の駅・状態と「降りる」だけ（2026-12-03）
      this.driveBar.hidden = false;
      const kmh = String(Math.round(Math.abs(train.speed ?? 0) * 3.6));
      if (this.driveSpeed.textContent !== kmh) this.driveSpeed.textContent = kmh;
      const next = game.rail.targetStation(train)?.stationName;
      const info = game.trainDriving
        ? guideText(`${train.name}を運転中・${train.status || ''}<kb>・前進 {moveUp+} ブレーキ・後退 {moveDown+} 分岐 {moveLeft} {moveRight}</kb><pad>・前進 [RT] ブレーキ・後退 [LT] 分岐 [LS]</pad>`)
        : `${train.name}・${train.state === 'dwell' ? '停車中（降りられます）' : next ? `次は ${next}` : train.status || '待機中'}`;
      if (this.driveInfo.textContent !== info) this.driveInfo.textContent = info;
      this.driveBar.classList.toggle('is-empty', !game.rail.hasFuel(train));
      this.driveCargoButton.hidden = true;
      if (this.driveTimer.textContent) this.driveTimer.textContent = '';
      return;
    }
    if (this.driveCargoButton) this.driveCargoButton.hidden = false;
    const vehicle = game.driving ? game.vehicles.vehicles.get(game.driving) : null;
    this.driveBar.hidden = !vehicle;
    if (!vehicle) return;
    const kmh = String(Math.round(Math.abs(vehicle.speed ?? 0) * 3.6));
    if (this.driveSpeed.textContent !== kmh) this.driveSpeed.textContent = kmh;
    const cargo = vehicle.storage ? `荷台 ${game.vehicles.cargoCount(vehicle)}個` : vehicle.cargo ? `コンテナ ${game.vehicles.cargoCount(vehicle)}個` : '積み荷なし';
    const fuel = vehicle.fuel ? `燃料 ${game.data.itemName(vehicle.fuel.item)}${vehicle.fuel.amount}` : (vehicle.fuelEnergy ?? 0) > 0 ? '燃料 残りわずか' : '燃料切れ';
    const carry = game.vehicles.canCarry(vehicle); // 乗用車・探索車は積み荷なし
    // 液体輸送トラック（2026-12-16）: タンクの中身と体力も出す
    const tank = game.vehicles.tankCapacity(vehicle) ? `・${vehicle.tank ? `${game.data.itemName(vehicle.tank.item)} ${Math.round(vehicle.tank.amount)}m³` : 'タンク空'}` : '';
    const hp = vehicle.hp != null ? `・体力 ${Math.ceil(vehicle.hp)}` : '';
    const info = `${fuel}・${vehicle.onRoad ? '道路' : '未舗装'}${carry ? `・${cargo}` : ''}${tank}${hp}`;
    const buttonText = carry || tank ? '積み荷' : '燃料';
    if (this.driveCargoLabel.textContent !== buttonText) this.driveCargoLabel.textContent = buttonText;
    this.driveBar.classList.toggle('is-empty', !vehicle.fuel && !((vehicle.fuelEnergy ?? 0) > 0));
    if (this.driveInfo.textContent !== info) this.driveInfo.textContent = info;
    const now = game.timing.now;
    let timer = '';
    if (vehicle.race) {
      const course = game.timing.course(vehicle.race.course);
      const checkpoints = game.timing.checkpointsOf(vehicle.race.course);
      timer = `レース コース${vehicle.race.course}　${vehicle.race.laps.length + 1}/${course.laps}周　ラップ ${formatTime(now - vehicle.race.lapStart)}　合計 ${formatTime(now - vehicle.race.start)}${checkpoints ? `　CP ${Math.min(vehicle.race.next, checkpoints + 1) - 1}/${checkpoints}` : ''}`;
    } else if (vehicle.trip) {
      timer = `計測中 コース${vehicle.trip.course}　${formatTime(now - vehicle.trip.start)}`;
    }
    if (this.driveTimer.textContent !== timer) this.driveTimer.textContent = timer;
  }

  /* ---------------- 毎フレームの更新 ---------------- */
  /**
   * 調べる（PC・コントローラー）と「攻撃・使う」のボタンの文字。スマホは attack だけを使う。ready が false のボタンは薄く出す
   */
  buttonLabels() {
    const game = this.game;
    const reach = (c) => c && (c.distance ?? 0) <= (c.range ?? Infinity);
    const target = game.interactionTarget;
    // 選んでいる施設でできること。無ければ、手の道具・餌が効く近くの物にできること（2026-12-23）
    const tool = heldToolTarget(game);
    const usable = target ?? game.targeting?.toolTarget;
    const interact = usable ? { text: targetVerb(usable), ready: Boolean(reach(usable)) } : { text: TOOL_TARGETS[tool]?.verb ?? '調べる', ready: false };
    const selected = game.hotbar.selectedEntry;
    const equip = selected ? game.hotbar.equipOf(selected) : null;
    const type = equip?.type;
    // 攻撃・使う（1つのボタン。選んでいる物で変わる）
    const attackLabels = { melee: '攻撃', thrust: '攻撃', single: '射撃', shotgun: '射撃', auto: '連射', bow: '射撃', fishing: '釣る' };
    // 素手・ピッケルなどの道具は「調べる」と同じ
    const touch = game.touch?.enabled && !game.gamepad?.usingPad;
    let attack = !type && !usable && touch ? { text: '使う', ready: false } : !type || type === 'tool' ? interact : { text: '使う', ready: false };
    if (attackLabels[type]) attack = { text: attackLabels[type], ready: true };
    else if (type === 'food') attack = { text: game.feedTarget(true) ? 'あげる' : game.canPlantFood(selected.item) ? '植える' : '食べる', ready: true };
    else if (type === 'feed') attack = { text: 'あげる', ready: Boolean(game.feedTarget()) };
    else if (type === 'seed') attack = game.seedSpot() ? { text: '蒔く', ready: true } : { text: game.feedTarget() ? 'あげる' : '蒔く', ready: Boolean(game.feedTarget()) };
    else if (type === 'scanner') attack = { text: 'スキャン', ready: true };
    else if (type === 'detonator') attack = { text: '起爆', ready: true };
    else if (type === 'rock_bomb') attack = { text: '置く', ready: true };
    else if (type === 'chainsaw') attack = { text: '切る', ready: true };
    const facility = game.buttonTarget();
    if (facility) attack = { text: targetVerb(facility), ready: Boolean(reach(facility)) }; // スマホの「使う」は、選んだ施設を優先する
    return { interact, attack };
  }

  /** 体力の左の弾の表示（銃を持っていないときは出さない） */
  updateAmmo() {
    const game = this.game;
    const entry = game.actionEntry?.();
    const equip = entry?.item && game.hotbar.isAvailable(entry) ? game.hotbar.equipOf(entry) : null;
    if (!equip?.magazine || !equip.ammo) {
      if (!this.ammoBox.hidden) { this.ammoBox.hidden = true; this.ammoSignature = ''; }
      return;
    }
    const loaded = game.ammoLeft(entry.item, equip);
    const reloading = game.reloadState?.item === entry.item;
    const spare = game.inventory.count(equip.ammo);
    // クリエイティブは弾を使わないが、持っている数はそのまま見せる（持っていなければ ∞）
    const spareText = game.creative && spare <= 0 ? '∞' : `${spare}(${Math.floor(spare / equip.magazine)})`;
    const mode = FIRE_MODE_NAMES[equip.fireMode] ?? FIRE_MODE_NAMES.single;
    const signature = `${entry.item}|${loaded}|${spareText}|${reloading}|${mode.name}`;
    if (signature === this.ammoSignature) return;
    this.ammoSignature = signature;
    const data = game.data;
    this.ammoBox.hidden = false;
    this.ammoBox.title = `${data.itemName(equip.ammo)}: 予備 ${game.creative && spare <= 0 ? '無制限' : `${spare}発（マガジン${Math.floor(spare / equip.magazine)}本分）`}／${data.itemName(entry.item)}: 装填 ${loaded} / ${equip.magazine}`;
    this.ammoBox.replaceChildren(
      el('span', { class: `hud-ammo__group${spare <= 0 && !game.creative ? ' is-empty' : ''}` }, [itemIcon(data, equip.ammo, 'sm'), el('span', { class: 'hud-ammo__num', text: spareText })]),
      el('span', { class: `hud-ammo__group${loaded <= 0 ? ' is-empty' : ''}` }, [itemIcon(data, entry.item, 'sm'), el('span', { class: 'hud-ammo__num', text: reloading ? `装填中 ${loaded}/${equip.magazine}` : `${loaded}/${equip.magazine}` })]),
      el('span', { class: 'hud-ammo__mode', text: `${mode.mark} ${mode.name}` }),
    );
  }

  updateFrame() {
    const game = this.game;
    const player = game.player;
    this.game.touch?.setButtonLabels(this.buttonLabels());

    // 体力
    const ratio = player.health / player.maxHealth;
    this.healthFill.style.width = `${ratio * 100}%`;
    this.healthText.textContent = `体力 ${Math.round(player.health)}`;
    this.updateAmmo();

    // 方角とモード
    this.compassBar?.update();
    const mode = game.mining.active ? '採掘中' : game.buildMode.active ? '建築モード' : game.driving ? '運転中' : game.riding ? '乗車中' : '探索';
    this.updateDriveBar();
    // クリエイティブ中はメニューの「クリエイティブ」ボタンを点灯させて示す
    this.creativeButton.classList.toggle('is-active', game.creative);
    if (this.modeLabel.textContent !== mode) this.modeLabel.textContent = mode;
    this.updateBiomeLabel();
    this.updateClock();

    this.updateTaskStatus();
    this.updatePowerAlert();

    // 調べる対象の名前（2026-12-03 ユーザー指示: ↓ と切り替えボタンがあるので、画面下に小さく名前だけ出す）
    const targeting = game.targeting;
    const target = game.interactionTarget;
    const showPrompt = Boolean(target) && !game.buildMode.active && !game.mining.active && !game.panels.isOpen && !game.driving && !game.riding;
    this.prompt.hidden = !showPrompt;
    const many = showPrompt && (targeting?.candidates.length ?? 0) > 1;
    if (showPrompt) {
      const usingPad = Boolean(game.gamepad?.usingPad);
      const touch = game.touch.enabled && !usingPad;
      const actionButton = padButtonFor('interact') ?? 'X';
      const hold = usingPad && game.gamepad.interactNeedsHold(); // 銃を持っている間は長押し
      const switchButton = 'DPAD_LR';
      // 車両は乗り降りのキー（E）、それ以外は調べるキー（F）
      const key = touch ? '' : (game.settings?.keyName(['vehicle', 'train', 'trainDrive'].includes(target.kind) ? 'vehicle' : 'interact') ?? 'F');
      const switchKey = `${game.settings?.keyName('targetLeft') ?? 'Z'}/${game.settings?.keyName('targetRight') ?? 'X'}`;
      const text = `${usingPad}|${touch}|${target.label}|${many}|${actionButton}|${switchButton}|${key}|${switchKey}|${hold}`;
      if (this.promptText !== text) {
        this.promptText = text;
        const parts = [];
        if (usingPad) parts.push(padGlyph(actionButton));
        if (hold) parts.push(el('span', { text: '長押し' }));
        else if (key && !usingPad) parts.push(el('span', { class: 'hud-prompt__key', text: key }));
        parts.push(el('span', { class: 'hud-prompt__name', text: target.label }));
        if (many) {
          if (usingPad && switchButton) parts.push(el('span', { class: 'hud-prompt__switch' }, [padGlyph(switchButton), el('span', { text: '切替' })]));
          else if (!usingPad && !touch && switchKey) {
            // PC のターゲット切り替えボタン（2026-12-12/12-16 ユーザー）: ← ⇄ → をクリックでも切り替える。最初の ← は左端・→ は右端から
            const switchButton = (dir, keyText, label) => el('button', { class: 'hud-prompt__switch-btn', type: 'button', 'aria-label': label, title: label, onpointerdown: (event) => {
              event.preventDefault();
              event.stopPropagation();
              game.targeting?.cycle(dir);
            }, onclick: (event) => event.stopPropagation() }, dir < 0 ? [icon('chevron-left', { size: 12 }), keyText] : [keyText, icon('chevron-right', { size: 12 })]);
            parts.push(el('span', { class: 'hud-prompt__switch' }, [
              switchButton(-1, game.settings?.keyName('targetLeft') ?? 'Z', '左の対象へ切り替え（最初は画面の左端から）'),
              icon('arrow-left-right', { size: 14 }),
              switchButton(1, game.settings?.keyName('targetRight') ?? 'X', '右の対象へ切り替え（最初は画面の右端から）'),
            ]));
          }
        }
        // 1.0.0 E3: スマホは対象の名前の右に「やめる」（選ぶのをやめる。✕ は閉じるだけに使う #691）。十字キーの ↓ と同じ
        if (touch) {
          parts.push(el('span', { class: 'hud-prompt__close', role: 'button', 'aria-label': '選ぶのをやめる', title: '選ぶのをやめる', onpointerdown: (event) => {
            event.preventDefault();
            event.stopPropagation();
            game.targeting?.clear();
          }, onclick: (event) => event.stopPropagation() }, [icon('locate-off', { size: 13 }), el('span', { text: 'やめる' })]));
        }
        this.prompt.replaceChildren(...parts);
      }
    }

    // 負荷モニター
    this.perf.hidden = !this.showPerf;
    if (this.showPerf && (this.perfTimer = (this.perfTimer ?? 0) + 1) % 15 === 0) {
      const stats = game.perfMonitor.snapshot();
      this.perf.textContent = [
        `FPS ${formatNumber(stats.fps, 0)}  フレーム ${formatNumber(stats.frameMs, 1)}ms`,
        `Tick ${formatNumber(stats.tickMs, 2)}ms  ${stats.ticksPerFrame}tick/フレーム  遅延 ${stats.droppedTicks}`,
        `CPU ${Math.round(stats.cpuLoad * 100)}%  GPU ${formatNumber(stats.gpuMs, 1)}ms${stats.gpuMeasured ? '' : '(推定)'}  GPUメモリ 約${formatNumber(stats.gpuMemoryMB, 0)}MB`,
        `描画 ${stats.renderResolution}  メッシュ ${stats.activeMeshes}`,
        `設備 ${game.factory.buildings.size}${game.loadGuard.suppressed ? '  負荷警告: 停止中（監視は継続）' : ''}${game.loadGuard.dangerous?.length ? '  高負荷' : ''}`,
      ].join('\n');
    }
  }
}
