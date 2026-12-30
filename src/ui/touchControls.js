/**
 * touchControls.js
 * スマートフォン用の操作（仕様8-1・23-1）。2026-11-30 ユーザー指示でスマホFPSでよくある配置に再設計。
 * - 左側: 浮動スティック。左の移動ゾーンのどこを触っても、その場所にスティックが出る（離すと元の位置へ戻る）
 *   オートラン（ダッシュ固定）は 2026-11-30 ユーザー指示で廃止。指を離せば必ず止まる
 * - 右下: 「攻撃・使う」（射撃ボタンに相当・一番大きい）を中心に、ジャンプ・スライド・ダッシュを弧に並べる（施設を開くのも同じボタン）
 * - UI配置の調整（オプション→操作設定）: ボタンの位置（ドラッグ）・大きさ・透明度と、画面の表示・パネル・ダイアログの位置と大きさ
 *   （uiLayout.js）を変えられ、縦横の画面ごとに localStorage へ保存する
 * - 車両に乗っている間は、上の2つを隠して運転用の操作に切り替える
 *   （左下: ハンドル ← →、右下: ブレーキ・アクセル。2026-11-27 ユーザー指定）
 * タッチ端末を検出したとき、または最初のタッチ操作で表示する。
 */
import { el } from './dom.js';
import { icon } from './icons.js';
import { padText } from './padGlyphs.js';
import { guide, inputMode, setGuide } from './inputGuide.js';
import { UI_GROUPS, UI_TARGETS, UI_TARGET_BY_ID, buildUiLayoutCss, previewRect, uiKey, visibleRect } from './uiLayout.js';
import { toTouch, toUiRect, uiHeight, uiWidth } from './viewScale.js';

const LAYOUT_KEY = 'factory-proto-touch-layout';
/** 「使う」ボタンの文字 → アイコン */
const USE_ICONS = { 調べる: 'scan-search', 採掘: 'pickaxe', 伐採: 'axe', 切る: 'axe', 攻撃: 'swords', 射撃: 'crosshair', 連射: 'target', 食べる: 'utensils', 使う: 'hand', 蒔く: 'hand', あげる: 'hand', 収穫: 'hand', 刈る: 'scissors', 耕す: 'shovel', 肥料: 'sprout', 開く: 'panel-top-open', 開ける: 'door-open', 閉める: 'door-open', 乗る: 'car', 運転: 'car', 壊す: 'hammer', 眠る: 'moon', 切替: 'arrow-left-right', 起爆: 'bomb', スキャン: 'scan-search' };

export class TouchControls {
  constructor(game, root) {
    this.game = game;
    this.input = game.input;
    this.enabled = false;
    this.editing = false;
    this.controls = new Map(); // id → { el, label }
    this.layout = this.loadLayout();

    /* ---------- 左: 移動ゾーンと浮動スティック ---------- */
    this.knob = el('div', { class: 'fps-stick__knob' });
    this.joystick = el('div', { class: 'fps-stick fps-ctl', 'aria-label': '移動スティック' }, [
      el('div', { class: 'fps-stick__ring' }),
      this.knob,
    ]);
    this.moveZone = el('div', { class: 'fps-zone', 'aria-hidden': 'true' });
    this.register('stick', this.joystick, '移動スティック');

    /* ---------- 右: アクションボタン ---------- */
    const fpsButton = (id, iconName, label, extraClass = '') => {
      const button = el('button', { class: `touch-btn fps-btn fps-ctl ${extraClass}`, type: 'button', 'aria-label': label }, [
        el('span', { class: 'fps-btn__icon' }, [icon(iconName, { size: 22 })]),
        el('span', { class: 'fps-btn__label', text: label }),
      ]);
      this.register(id, button, label);
      return button;
    };
    const press = (button, action) => {
      button.addEventListener('pointerdown', (event) => {
        if (this.editing) return;
        event.preventDefault();
        const before = game.targeting?.current?.key ?? null;
        this.input.pressTouchAction(action);
        this.flash(button);
        // 1.0.0 E2/E13: 押した瞬間に反応を返す。対象が変わらなかったときは小さく揺らして「できない」と伝える
        setTimeout(() => {
          const after = game.targeting?.current?.key ?? null;
          if (after === before && action !== 'targetClear') {
            button.classList.remove('is-denied');
            void button.offsetWidth;
            button.classList.add('is-denied');
          }
        }, 60);
        if (!this.dpadHinted) {
          this.dpadHinted = true;
          try {
            if (!localStorage.getItem('logistories-dpad-hint')) {
              localStorage.setItem('logistories-dpad-hint', '1');
              game.hud?.toast('対象の十字キー: ↑ 一番近いものを選ぶ・← → 左右の隣へ・↓ 選ぶのをやめる（対象を直接タップしても調べられます）');
            }
          } catch { /* 保存できない環境 */ }
        }
      });
      return button;
    };

    // 画面のタップでは手の物を使わない（2026-12-05 ユーザー「画面タップで使うは廃止」）。「使う」ボタンは押している間を数える（連射・チェーンソー・起爆装置の長押し、単発銃の狙い）
    const holdButton = (button, onDown) => {
      let pointer;
      let from = null;
      let last = null;
      button.addEventListener('pointerdown', (event) => {
        if (this.editing) return;
        event.preventDefault();
        button.setPointerCapture(event.pointerId);
        pointer = event.pointerId;
        from = { x: event.clientX, y: event.clientY };
        last = null;
        button.classList.add('is-pressed');
        onDown();
      });
      // 銃・弓: 押したまま指をずらすと仮想スティックのように撃つ向きが決まる（2026-12-05 ユーザー。連射の銃は 2026-12-25 から）
      button.addEventListener('pointermove', (event) => {
        if (event.pointerId !== pointer || !from) return;
        // 構え（一人称）中: 撃つボタンを押したまま指を動かすと視点が回る＝撃ちながら照準を合わせられる（2026-12-10 ユーザー）
        if (game.fpAim?.eyeMode) {
          const prev = last ?? from;
          game.fpAim.lookPixels(event.clientX - prev.x, event.clientY - prev.y);
          last = { x: event.clientX, y: event.clientY };
          return;
        }
        if (!game.aimHold && !game.sprayHeld) return;
        game.setAimHoldScreenDir((event.clientX - from.x) / 40, (event.clientY - from.y) / 40);
      });
      const release = (event) => {
        if (event?.pointerId !== undefined && pointer !== undefined && event.pointerId !== pointer) return;
        if (!button.classList.contains('is-pressed')) return;
        pointer = undefined;
        button.classList.remove('is-pressed');
        game.useButtonUp();
      };
      button.addEventListener('pointerup', release);
      button.addEventListener('pointercancel', release);
      // 採掘・画面を開くとボタンが隠れて指離しが届かないことがある。押した表示（不透明）が残らないよう、
      // 指の捕捉が外れたときにも離した扱いにする（2026-12-03 ユーザー報告）
      button.addEventListener('lostpointercapture', release);
      window.addEventListener('pointerup', release, true);
      window.addEventListener('pointercancel', release, true);
      return () => { pointer = undefined; release(); };
    };
    // 使う: 一番大きいボタン。施設を選んでいれば開く・乗る、選んでいなければ手の物を使う（武器=攻撃、食べ物=食べる、種=蒔く…）。
    // 「調べる」ボタンはここへ統一した（2026-12-24 ユーザー「使うボタンに統一」）
    this.attackButton = fpsButton('attack', 'hand', '使う', 'fps-btn--use fps-btn--attack');
    this.attackLabel = this.attackButton.querySelector('.fps-btn__label');
    this.attackIcon = this.attackButton.querySelector('.fps-btn__icon');
    const releaseAttack = holdButton(this.attackButton, () => game.touchUseDown());
    this.releaseUseButton = releaseAttack;
    // 古い名前（ほかのファイルから参照される）
    this.useButton = this.attackButton;

    this.jumpButton = press(fpsButton('jump', 'arrow-up', 'ジャンプ', 'fps-btn--jump'), 'jump');
    this.slideButton = press(fpsButton('slide', 'arrow-down-to-line', 'スライド', 'fps-btn--slide'), 'slide');
    // 止まっているときは、押している間しゃがむ（#739）
    this.slideButton.addEventListener('pointerdown', (event) => {
      if (this.editing) return;
      this.input.setTouchHeld('slide', true);
      this.slideButton.setPointerCapture?.(event.pointerId);
    });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) this.slideButton.addEventListener(type, () => this.input.setTouchHeld('slide', false));
    this.dashButton = press(fpsButton('dash', 'chevrons-up', 'ダッシュ', 'fps-btn--dash touch-btn--toggle'), 'dash');

    // 調べる対象（↓）の切り替え: 十字キー（2026-12-05 ユーザー: 切替ボタン・スワイプを置き換え）。
    // ← → = 画面の左右の隣へ（最初は左端・右端から）、↑ = 一番近いもの（クイック。照準の絵）、↓ = やめる（キャンセル。✕の絵）。
    // 2026-12-14 ユーザー: 上下左右の配置はそのまま、上下のアイコンだけ変える。探索中は常に出す
    const arm = (dir, iconName, action, label) => {
      const button = el('button', { class: `fps-dpad__btn fps-dpad__btn--${dir}`, type: 'button', 'aria-label': label }, [icon(iconName, { size: 18 })]);
      button.addEventListener('pointerdown', (event) => {
        if (this.editing) return;
        event.preventDefault();
        event.stopPropagation();
        this.input.pressTouchAction(action);
        this.flash(button);
      });
      return button;
    };
    this.targetPad = el('div', { class: 'fps-dpad fps-ctl', 'aria-label': '調べる対象の切り替え' }, [
      arm('up', 'locate', 'targetNearest', '一番近い対象（クイック）'),
      arm('left', 'chevron-left', 'targetLeft', '左の対象'),
      arm('right', 'chevron-right', 'targetRight', '右の対象'),
      arm('down', 'locate-off', 'targetClear', '選ぶのをやめる（キャンセル）'),
      el('span', { class: 'fps-dpad__hub', text: '対象' }),
    ]);
    this.register('target', this.targetPad, '調べる対象の十字キー');
    this.targetButton = this.targetPad;

    // リロード（弾倉のある銃を持っている間だけ出す。2026-12-03）
    this.reloadButton = fpsButton('reload', 'rotate-ccw', 'リロード', 'fps-btn--reload');
    this.reloadButton.addEventListener('pointerdown', (event) => {
      if (this.editing) return;
      event.preventDefault();
      game.reloadWeapon();
      this.flash(this.reloadButton);
    });
    this.reloadButton.style.display = 'none';
    // 射撃モードの切り替え（単発・バースト・連射を選べる銃を持っている間だけ。2026-12-25）。アイコンの所に今のモードを出す
    this.fireModeButton = fpsButton('fireMode', 'crosshair', 'モード', 'fps-btn--firemode');
    this.fireModeButton.addEventListener('pointerdown', (event) => {
      if (this.editing) return;
      event.preventDefault();
      game.switchFireMode();
      this.flash(this.fireModeButton);
    });
    this.fireModeButton.style.display = 'none';
    // 銃で殴る（銃を持っている間。2026-12-25）。銃剣付きなら、短く押すと突き、押し続けると突撃
    this.meleeButton = fpsButton('melee', 'sword', '殴る', 'fps-btn--melee');
    this.meleeButton.addEventListener('pointerdown', (event) => {
      if (this.editing) return;
      event.preventDefault();
      this.input.pressTouchAction('melee');
      this.input.setTouchHeld('melee', true);
      this.flash(this.meleeButton);
    });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) this.meleeButton.addEventListener(type, () => this.input.setTouchHeld('melee', false));
    this.meleeButton.style.display = 'none';
    // 構える（銃・弓を持っている間。押すたびに一人称の構えを切り替え。2026-12-09）
    this.aimButton = fpsButton('aim', 'eye', '構える', 'fps-btn--aim');
    this.aimButton.addEventListener('pointerdown', (event) => {
      if (this.editing) return;
      event.preventDefault();
      game.toggleAim();
      this.flash(this.aimButton);
    });
    this.aimButton.style.display = 'none';
    // 視点（2026-12-10 ユーザー「一人称視点と三人称視点切り替えボタン欲しい」）: 押すたびに一人称 ⇔ 三人称。一人称の間は点灯
    this.viewButton = fpsButton('view', 'scan-eye', '視点', 'fps-btn--view');
    this.viewButton.addEventListener('pointerdown', (event) => {
      if (this.editing) return;
      event.preventDefault();
      game.fpAim?.toggleView();
      this.flash(this.viewButton);
    });
    // ソナー（2026-12-03 ユーザー指示: アイテムではなくいつでも使える。PC の N にあたる）
    this.sonarButton = press(fpsButton('sonar', 'radar', 'ソナー', 'fps-btn--sonar'), 'sonar');
    // マップ（1.0.0 仕様 6.6: スマホは調べる対象の十字キーの上）
    this.mapButton = press(fpsButton('map', 'map', 'マップ', 'fps-btn--map'), 'map');
    this.actions = el('div', { class: 'touch-actions' }, [this.dashButton, this.jumpButton, this.slideButton, this.attackButton, this.targetButton, this.reloadButton, this.fireModeButton, this.meleeButton, this.aimButton, this.viewButton, this.sonarButton, this.mapButton]);
    this.blockGhostClicks();
    this.widenPanelButtons();

    /* ---------- 運転用の操作（押している間だけ効く）。値は main.js の運転処理が drive から読む ---------- */
    this.drive = { accel: false, brake: false, left: false, right: false };
    const driveButton = (key, content, className, label) => {
      const button = el('button', { class: `touch-btn drive-pad__btn ${className}`, type: 'button', 'aria-label': label }, content);
      button.addEventListener('pointerdown', (event) => {
        event.preventDefault();
        button.setPointerCapture(event.pointerId);
        this.drive[key] = true;
        button.classList.add('is-pressed');
      });
      const release = () => {
        this.drive[key] = false;
        button.classList.remove('is-pressed');
      };
      button.addEventListener('pointerup', release);
      button.addEventListener('pointercancel', release);
      button.addEventListener('lostpointercapture', release);
      return button;
    };
    this.steerPad = el('div', { class: 'drive-pad drive-pad--steer', role: 'group', 'aria-label': 'ハンドル' }, [
      driveButton('left', [icon('arrow-left', { size: 26 })], 'drive-pad__btn--steer', 'ハンドル 左'),
      driveButton('right', [icon('arrow-right', { size: 26 })], 'drive-pad__btn--steer', 'ハンドル 右'),
    ]);
    this.pedalPad = el('div', { class: 'drive-pad drive-pad--pedals', role: 'group', 'aria-label': 'ペダル' }, [
      driveButton('brake', [el('span', { text: 'ブレーキ' }), el('small', { text: '止まると後退' })], 'drive-pad__btn--brake', 'ブレーキ'),
      driveButton('accel', [el('span', { text: 'アクセル' })], 'drive-pad__btn--accel', 'アクセル'),
    ]);

    this.container = el('div', { class: 'touch-controls', hidden: true }, [this.moveZone, this.joystick, this.actions, this.steerPad, this.pedalPad]);
    root.append(this.container);

    this.buildEditor(root);
    this.bindJoystick();
    this.applyLayout();
    window.addEventListener('resize', () => this.applyLayout());

    // 指が主な入力の端末は、いつもスマホの表示。それ以外（タッチもできるPC）は、最後に使った入力方法に合わせる（#701・#703）
    this.coarse = Boolean(window.matchMedia?.('(pointer: coarse)').matches);
    if (this.coarse) this.enable();
    window.addEventListener('touchstart', () => this.enable(), { passive: true });
    const leave = () => { if (!this.coarse && !this.editing) this.disable(); };
    window.addEventListener('pointerdown', (event) => { if (event.pointerType === 'mouse') leave(); }, { capture: true });
    window.addEventListener('keydown', (event) => { if (event.isTrusted && this.input.keyToAction.has(event.code) && !this.input.isTypingInForm(event)) leave(); }, { capture: true });
  }

  register(id, element, label) {
    element.dataset.ctl = id;
    this.controls.set(id, { el: element, label });
    // 編集中はドラッグで動かす（通常の操作より先に受け取る）
    element.addEventListener('pointerdown', (event) => {
      if (!this.editing) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      this.startDrag(id, event);
    }, true);
  }

  flash(button) {
    button.classList.add('is-pressed');
    clearTimeout(button._flashTimer);
    button._flashTimer = setTimeout(() => button.classList.remove('is-pressed'), 120);
  }

  /**
   * スマホでは画面を縮めて出すので、ボタンの見た目が 20〜28px になる。すき間を押したときは、いちばん近いボタンを押したことにする
   * （ボタンごとに 44px まで。仕様 #700）。ボタンは角を clip-path で切っているので、::after では押せる範囲を広げられない。
   */
  widenPanelButtons() {
    document.addEventListener('click', (event) => {
      if (!document.body.classList.contains('is-touch') || event.detail === 0) return;
      const box = event.target.closest?.('.panel, .build-palette, .guard-dialog');
      if (!box || event.target.closest('button, a, input, select, textarea, label, summary, canvas, [role="button"]')) return;
      const { clientX: x, clientY: y } = event;
      let best = null;
      let bestDistance = Infinity;
      for (const button of box.querySelectorAll('button')) {
        const rect = button.getBoundingClientRect();
        const dx = Math.max(rect.left - x, 0, x - rect.right);
        const dy = Math.max(rect.top - y, 0, y - rect.bottom);
        const distance = Math.hypot(dx, dy);
        if (!rect.width || dx > (44 - rect.width) / 2 && dx > 0 || dy > (44 - rect.height) / 2 && dy > 0 || distance >= bestDistance) continue;
        // スクロールで隠れているボタンは押さない
        if (!button.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2))) continue;
        best = button;
        bestDistance = distance;
      }
      best?.click(); // 押せない（disabled）ボタンなら何も起きない
    });
  }

  /**
   * 指で押した瞬間に画面（採掘・Hub など）が開くと、指を離したときの click が、開いたばかりの画面のボタンに当たる。
   * 「伐採」を押すと同時に✕も押されてすぐ閉じる、という不具合になるので、押し始めた所と違う物に届いた click は捨てる（2.46.0）。
   */
  blockGhostClicks() {
    let pressed = null;
    document.addEventListener('pointerdown', (event) => {
      const inWorld = event.target === this.game.canvas || Boolean(event.target.closest?.('.touch-actions, .fps-dpad'));
      pressed = event.pointerType === 'touch' && inWorld ? event.target : null;
    }, true);
    document.addEventListener('click', (event) => {
      const from = pressed;
      pressed = null;
      if (!from || event.detail === 0 || event.target === from || event.target.contains(from) || from.closest?.('button')?.contains(event.target)) return;
      event.preventDefault();
      event.stopPropagation();
    }, true);
  }

  /** リロードボタンを出す・隠す（弾倉のある銃を選んでいる間だけ） */
  setReloadVisible(visible) {
    if (!this.reloadButton) return;
    const want = visible || this.editing ? '' : 'none';
    if (this.reloadButton.style.display !== want) this.reloadButton.style.display = want;
  }

  /** 射撃モードのボタン（切り替えられる銃を持っている間）。mode = { mark, name }、無ければ null */
  setFireMode(mode) {
    if (!this.fireModeButton) return;
    const want = mode || this.editing ? '' : 'none';
    if (this.fireModeButton.style.display !== want) this.fireModeButton.style.display = want;
    if (!mode) return;
    this.fireModeButton.querySelector('.fps-btn__icon').textContent = mode.mark;
    this.fireModeButton.querySelector('.fps-btn__label').textContent = mode.name;
    this.fireModeButton.setAttribute('aria-label', `射撃モード: ${mode.name}`);
  }

  /** 殴る・銃剣のボタン（銃を持っている間）。label = ボタンの文字、出さないときは null */
  setMelee(label) {
    if (!this.meleeButton) return;
    if (label) {
      this.meleeButton.querySelector('.fps-btn__label').textContent = label;
      this.meleeButton.setAttribute('aria-label', label);
    }
    const want = label || this.editing ? '' : 'none';
    if (this.meleeButton.style.display === want) return;
    this.meleeButton.style.display = want;
    if (want) this.input.setTouchHeld('melee', false); // 押したまま隠れると、指を離したことが届かない
  }

  /** 構えるボタン（銃・弓を持っている間）。構えている間は点灯 */
  setAimVisible(visible, active) {
    if (!this.aimButton) return;
    const want = visible || this.editing ? '' : 'none';
    if (this.aimButton.style.display !== want) this.aimButton.style.display = want;
    this.aimButton.classList.toggle('is-active', Boolean(active));
  }

  /** 視点ボタンの点灯（一人称視点の間） */
  setViewActive(active) {
    this.viewButton?.classList.toggle('is-active', Boolean(active));
  }

  /** 選んでいる道具・対象に合わせて、「使う」ボタンの文字とアイコンを変える。使えないボタンは薄くする */
  setButtonLabels({ attack }) {
    const apply = (button, labelEl, iconEl, state) => {
      if (labelEl.textContent !== state.text) {
        labelEl.textContent = state.text;
        button.setAttribute('aria-label', state.text);
        iconEl.replaceChildren(icon(USE_ICONS[state.text] ?? 'hand', { size: 22 }));
      }
      button.classList.toggle('is-idle', !state.ready);
    };
    apply(this.attackButton, this.attackLabel, this.attackIcon, attack);
  }

  /** 運転用の入力（-1〜1）。押していないときは 0 */
  driveInput() {
    const d = this.drive;
    return { throttle: (d.accel ? 1 : 0) - (d.brake ? 1 : 0), steer: (d.right ? 1 : 0) - (d.left ? 1 : 0) };
  }

  /** 乗り降りのとき、押しっぱなしの状態を残さない */
  resetDrive() {
    for (const key of Object.keys(this.drive)) this.drive[key] = false;
    for (const button of this.container.querySelectorAll('.drive-pad__btn')) button.classList.remove('is-pressed');
    this.resetStick();
  }

  enable() {
    this.previewOnly = false; // 配置の調整中に指で触ったら、閉じた後もスマホの表示のまま
    this.setEnabled(true);
  }

  /** スマホの表示をやめて、キーボード・マウスの表示に戻す */
  disable() {
    this.setEnabled(false);
  }

  setEnabled(on) {
    if (this.enabled === on) return;
    this.enabled = on;
    this.container.hidden = !on;
    document.body.classList.toggle('is-touch', on);
    if (!on) {
      this.resetDrive();
      this.releaseUseButton?.();
    }
    // 押したボタンを作り直すと、その押下（click）が届かなくなるので、少し待ってから描き直す
    clearTimeout(this.modeTimer);
    this.modeTimer = setTimeout(() => {
      this.game.hud?.renderBuildPalette();
      this.game.hud?.renderHotbar();
      this.game.hud?.renderTask();
    }, 300);
  }

  /* ------------------------------------------------------------ */
  /* 浮動スティック                                                  */
  /* ------------------------------------------------------------ */
  bindJoystick() {
    let activePointer = null;
    let center = { x: 0, y: 0 };
    const radius = 46;

    const update = (event) => {
      // 見た目の px を UI の px に（ページの拡大を打ち消しているとき、src/ui/viewScale.js）
      let dx = toTouch(event.clientX - center.x);
      let dy = toTouch(event.clientY - center.y);
      const length = Math.hypot(dx, dy);
      if (length > radius) {
        dx = (dx / length) * radius;
        dy = (dy / length) * radius;
      }
      this.knob.style.transform = `translate(${dx}px, ${dy}px)`;
      // 画面の上方向が y+（奥）になるように反転
      const deadZone = 0.15;
      let x = dx / radius;
      let y = -dy / radius;
      if (Math.hypot(x, y) < deadZone) {
        x = 0;
        y = 0;
      }
      this.input.setJoystick(x, y);
    };

    const begin = (event, floating) => {
      if (this.editing || activePointer !== null || this.game.buildMode?.active) return;
      event.preventDefault();
      activePointer = event.pointerId;
      event.currentTarget.setPointerCapture(event.pointerId);
      const rect = this.joystick.getBoundingClientRect();
      const rest = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
      if (floating) {
        // 触った場所にスティックを移す（浮動スティック）
        this.joystick.style.setProperty('--float-x', `${toTouch(event.clientX - rest.x)}px`);
        this.joystick.style.setProperty('--float-y', `${toTouch(event.clientY - rest.y)}px`);
        center = { x: event.clientX, y: event.clientY };
      } else {
        center = rest;
      }
      this.joystick.classList.add('is-active');
      update(event);
    };
    const move = (event) => {
      if (event.pointerId === activePointer && !this.game.buildMode?.active) update(event);
    };
    const release = (event) => {
      if (event.pointerId !== activePointer) return;
      activePointer = null;
      this.resetStick();
    };
    for (const [target, floating] of [[this.moveZone, true], [this.joystick, false]]) {
      // 1.0.0 E20: 縦画面はパッドを固定し、パッドを囲む半円の中だけが移動（中心はパッド）。半円の外のスワイプは視点
      target.addEventListener('pointerdown', (event) => begin(event, floating && !window.matchMedia?.('(orientation: portrait) and (max-width: 600px)').matches));
      target.addEventListener('pointermove', move);
      target.addEventListener('pointerup', release);
      target.addEventListener('pointercancel', release);
    }
  }

  resetStick() {
    this.knob.style.transform = '';
    this.joystick.classList.remove('is-active');
    this.joystick.style.removeProperty('--float-x');
    this.joystick.style.removeProperty('--float-y');
    this.input.setJoystick(0, 0);
  }

  /** 建築を始めたとき: スティックは出さないので止める。1本指・2本指の使い分けは最初の1回だけ知らせる（#744） */
  onBuildStart() {
    this.resetStick();
    if (inputMode() !== 'touch') return;
    try {
      if (localStorage.getItem('logistories-build-touch-hint')) return;
      localStorage.setItem('logistories-build-touch-hint', '1');
    } catch { return; /* 保存できない環境では出さない（毎回出てしまうため） */ }
    this.game.hud?.toast('建築中は、1本指で置く場所を選ぶ・なぞって敷く、2本指のスライドで移動、2本指の開閉でカメラ距離');
  }

  /** ダッシュの切り替え状態をボタンに出す */
  setDashActive(active) {
    if (!this.dashButton || this.dashActive === active) return;
    this.dashActive = active;
    this.dashButton.classList.toggle('is-active', active);
    this.dashButton.setAttribute('aria-pressed', active ? 'true' : 'false');
  }

  /* ------------------------------------------------------------ */
  /* UI配置（縦・横の画面ごと）                                         */
  /* 操作ボタンは位置（画面に対する割合）、ほかのUIは元の位置からのずれ（uiLayout.js）  */
  /* ------------------------------------------------------------ */
  get orientation() {
    return window.innerWidth > window.innerHeight ? 'land' : 'port';
  }

  loadLayout() {
    try {
      const data = JSON.parse(localStorage.getItem(LAYOUT_KEY) ?? 'null');
      if (data && typeof data === 'object') return { land: data.land ?? {}, port: data.port ?? {}, opacity: data.opacity ?? 0.85 };
    } catch {
      /* 保存できない環境では初期配置 */
    }
    return { land: {}, port: {}, opacity: 0.85 };
  }

  saveLayout() {
    try {
      localStorage.setItem(LAYOUT_KEY, JSON.stringify(this.layout));
    } catch {
      /* 保存できなくても今回の配置は使える */
    }
  }

  /** 保存した位置（画面に対する割合）・大きさ・透明度を各ボタンに当て、ほかのUIのずれを <style> に書く */
  applyLayout() {
    const place = this.layout[this.orientation] ?? {};
    this.container.style.setProperty('--fps-alpha', this.layout.opacity);
    for (const [id, { el: element }] of this.controls) {
      const entry = place[id];
      element.style.setProperty('--fps-scale', entry?.s ?? 1);
      const placed = Boolean(entry && entry.x != null);
      element.classList.toggle('is-placed', placed);
      if (placed) {
        element.style.setProperty('--fps-x', `${(entry.x * 100).toFixed(2)}%`);
        element.style.setProperty('--fps-y', `${(entry.y * 100).toFixed(2)}%`);
      } else {
        element.style.removeProperty('--fps-x');
        element.style.removeProperty('--fps-y');
      }
    }
    if (!this.uiStyle) {
      this.uiStyle = document.createElement('style');
      this.uiStyle.dataset.uiLayout = '';
      document.head.append(this.uiStyle);
    }
    const css = buildUiLayoutCss(place);
    if (this.uiStyle.textContent !== css) this.uiStyle.textContent = css;
    if (this.editing) {
      this.placeGhosts();
      this.refreshEditor();
    }
  }

  /** 操作設定の「UI配置を初期に戻す」: 縦・横どちらも、ボタンもほかのUIも全部戻す */
  resetAllLayout() {
    this.layout = { land: {}, port: {}, opacity: 0.85 };
    this.saveLayout();
    this.applyLayout();
  }

  /** 何か動かしてあるか（操作設定の表示用） */
  get hasCustomLayout() {
    return ['land', 'port'].some((key) => Object.keys(this.layout[key] ?? {}).length > 0) || this.layout.opacity !== 0.85;
  }

  buildEditor(root) {
    const slider = (min, max, step, oninput) => {
      const input = el('input', { type: 'range', min, max, step });
      input.addEventListener('input', () => oninput(Number(input.value)));
      return input;
    };
    this.sizeSlider = slider(50, 150, 5, (value) => {
      if (!this.selectedId) return;
      this.entryOf(this.selectedId).s = value / 100;
      this.applyLayout();
    });
    this.alphaSlider = slider(30, 100, 5, (value) => {
      this.layout.opacity = value / 100;
      this.applyLayout();
    });
    this.sizeValue = el('span', { class: 'fps-editor__value' });
    this.alphaValue = el('span', { class: 'fps-editor__value' });
    this.itemSelect = el('select', { class: 'select fps-editor__select', 'aria-label': '動かすUI' });
    this.itemSelect.addEventListener('change', () => this.select(this.itemSelect.value));
    const button = (label, iconName, onclick, extra = '') => el('button', { class: `btn btn--labeled ${extra}`, type: 'button', 'aria-label': label, onclick }, [icon(iconName), el('span', { class: 'btn__label', text: label })]);
    this.groupTabs = el('div', { class: 'fps-editor__groups', role: 'tablist' }, UI_GROUPS.map(([id, label]) => el('button', {
      class: 'fps-editor__group', type: 'button', role: 'tab', 'data-group': id, text: label, onclick: () => this.setGroup(id),
    })));
    this.hintText = guide('span', 'fps-editor__hint', '');
    this.alphaRow = el('label', { class: 'fps-editor__row' }, [el('span', { class: 'fps-editor__name', text: '透明度（ボタン全体）' }), this.alphaSlider, this.alphaValue]);

    // 方眼の背景（UIより奥）、開いていないUIの枠（ghost）、操作バー（一番手前）は別の層に置く
    this.editor = el('div', { class: 'fps-editor', hidden: true, 'aria-hidden': 'true' });
    this.ghostLayer = el('div', { class: 'ui-ghosts', hidden: true });
    this.editorBar = el('div', { class: 'fps-editor__bar', hidden: true, role: 'dialog', 'aria-label': 'UI配置の調整' }, [
      el('div', { class: 'fps-editor__head' }, [
        el('span', { class: 'fps-editor__title', text: 'UI配置の調整' }),
        this.hintText,
        el('button', { class: 'ui-close-x fps-editor__close', type: 'button', 'aria-label': '閉じる（保存しない）', title: '閉じる（保存しない）', onclick: () => this.closeEditor(false) }, [icon('x')]),
      ]),
      this.groupTabs,
      // コントローラー（2026-12-10）: 動かすUIを選んで右スティックで動かす
      padText('[LB][RB]グループ　[DPAD_LR]選ぶ・大きさ　[RS]動かす　[B]やめる', 'p', 'fps-editor__pad pad-only'),
      el('div', { class: 'fps-editor__sliders' }, [
        el('label', { class: 'fps-editor__row fps-editor__row--item' }, [this.itemSelect, el('span', { class: 'fps-editor__name', text: '大きさ' }), this.sizeSlider, this.sizeValue]),
        this.alphaRow,
      ]),
      el('div', { class: 'fps-editor__buttons' }, [
        button('バーを上下', 'move-vertical', () => this.editorBar.classList.toggle('is-bottom')),
        button('初期配置', 'undo-2', () => this.resetLayout()),
        button('やめる', 'x', () => this.closeEditor(false)),
        button('保存', 'check', () => this.closeEditor(true), 'btn--primary'),
      ]),
    ]);
    root.append(this.editor, this.ghostLayer, this.editorBar);
  }

  entryOf(id) {
    const place = (this.layout[this.orientation] ??= {});
    return (place[id] ??= {});
  }

  /** @param {{ returnTo?: string }} [options] returnTo='options' なら閉じたあとオプション（操作設定タブ）に戻る */
  openLayoutEditor(options = {}) {
    // PC で開いたときは、調整している間だけスマホのボタンを出す（閉じたら元の入力方法の表示に戻す。#701）
    if (!this.enabled) {
      this.setEnabled(true);
      this.previewOnly = true;
    }
    this.returnTo = options.returnTo ?? null;
    this.game.panels?.close?.();
    this.backup = JSON.stringify(this.layout);
    this.editing = true;
    this.resetStick();
    document.body.classList.add('is-editing-hud');
    this.editor.hidden = false;
    this.ghostLayer.hidden = false;
    this.editorBar.hidden = false;
    this.editorBar.classList.remove('is-bottom');
    this.setGroup(this.group ?? 'buttons');
    // 画面の向きを変えたら枠を置き直す
    this.onEditorResize ??= () => this.editing && this.applyLayout();
    window.addEventListener('resize', this.onEditorResize);
  }

  closeEditor(save) {
    this.editing = false;
    document.body.classList.remove('is-editing-hud');
    delete document.body.dataset.layoutGroup;
    this.editor.hidden = true;
    this.ghostLayer.hidden = true;
    this.ghostLayer.replaceChildren();
    this.editorBar.hidden = true;
    window.removeEventListener('resize', this.onEditorResize);
    for (const { el: element } of this.controls.values()) element.classList.remove('is-selected');
    if (save) {
      this.saveLayout();
      this.game.hud?.toast?.('UIの配置を保存しました');
    } else this.layout = JSON.parse(this.backup);
    this.applyLayout();
    if (this.previewOnly) {
      this.previewOnly = false;
      this.disable();
    }
    if (this.returnTo === 'options') {
      this.returnTo = null;
      if (this.game.panels) {
        this.game.panels.optionsTab = 'controls';
        this.game.panels.open('options');
      }
    }
  }

  /** 今のグループで動かせるもの: [id, ラベル]。操作ボタンは controls の id、ほかは 'ui:<id>' */
  groupItems(group = this.group) {
    const items = [];
    if (group === 'buttons') for (const [id, { label }] of this.controls) items.push([id, label]);
    for (const target of UI_TARGETS) if (target.group === group) items.push([uiKey(target.id), target.label]);
    return items;
  }

  setGroup(group) {
    this.group = group;
    document.body.dataset.layoutGroup = group;
    for (const tab of this.groupTabs.children) {
      const on = tab.dataset.group === group;
      tab.classList.toggle('is-active', on);
      tab.setAttribute('aria-selected', on ? 'true' : 'false');
    }
    this.alphaRow.hidden = group !== 'buttons';
    setGuide(this.hintText, group === 'buttons'
      ? '<kb|touch>ドラッグで移動・選んで大きさを変更</kb|touch><pad>選んで動かす・大きさを変更</pad>（縦と横で別々に保存）'
      : '<kb|touch>枠をドラッグで移動。</kb|touch>点線の枠は今は出ていないUI（出たときにその位置に出ます）');
    this.itemSelect.replaceChildren(...this.groupItems().map(([id, label]) => el('option', { value: id, text: label })));
    this.buildGhosts();
    const items = this.groupItems();
    this.select(items.some(([id]) => id === this.selectedId) ? this.selectedId : (group === 'buttons' ? 'attack' : items[0]?.[0]), { keepBar: true });
  }

  /** 操作ボタン以外のUIの枠を作る（大きい枠を奥に置き、小さい枠を選びやすくする） */
  buildGhosts() {
    this.ghosts = new Map();
    const nodes = [];
    for (const target of UI_TARGETS) {
      if (target.group !== this.group) continue;
      const key = uiKey(target.id);
      const label = el('span', { class: 'ui-ghost__label', text: target.label });
      const ghost = el('div', { class: 'ui-ghost', 'data-key': key, role: 'button', 'aria-label': `${target.label}を動かす` }, [label]);
      ghost.addEventListener('pointerdown', (event) => {
        event.preventDefault();
        event.stopPropagation();
        this.startUiDrag(key, event);
      });
      this.ghosts.set(key, ghost);
      nodes.push(ghost);
    }
    this.ghostLayer.replaceChildren(...nodes);
    this.placeGhosts();
  }

  /** 枠を実際のUIの位置（出ていなければ目安の位置＋ずれ）に置く */
  placeGhosts() {
    if (!this.ghosts) return;
    // 枠は UI の座標で置く（ページの拡大を打ち消しているとき、見た目の px と違う）
    const w = uiWidth();
    const h = uiHeight();
    const sized = [];
    for (const [key, ghost] of this.ghosts) {
      const target = UI_TARGET_BY_ID.get(key.slice(3));
      let rect = toUiRect(visibleRect(target));
      ghost.classList.toggle('is-absent', !rect);
      // 出ていないUIは、出たときの実際の位置を測る（測れないときだけ目安の枠）
      if (!rect) rect = toUiRect(previewRect(target));
      if (!rect) {
        const compact = this.orientation === 'port' && document.body.classList.contains('is-compact-portrait');
        const [fx, fy, fw, fh] = (compact && target.fallback.compact) || target.fallback[this.orientation];
        const entry = this.layout[this.orientation]?.[key] ?? {};
        const s = entry.s ?? 1;
        const cx = (fx + fw / 2 + (entry.dx ?? 0)) * w;
        const cy = (fy + fh / 2 + (entry.dy ?? 0)) * h;
        rect = { left: cx - (fw * w * s) / 2, top: cy - (fh * h * s) / 2, width: fw * w * s, height: fh * h * s };
      }
      Object.assign(ghost.style, { left: `${rect.left}px`, top: `${rect.top}px`, width: `${Math.max(24, rect.width)}px`, height: `${Math.max(18, rect.height)}px` });
      sized.push([rect.width * rect.height, ghost]);
    }
    // 重なり順（2026-12-10 ユーザー「スマホ横画面UI 設定通り動いてない」）: 今出ていないUIの点線の枠は、出ているUIの枠より必ず奥。
    // 奥にしないと、ホットバーを掴んだつもりで上に重なった「運転中の表示」の枠が動いてしまう。同じ種類の中では大きい枠ほど奥
    sized.sort((a, b) => (b[1].classList.contains('is-absent') - a[1].classList.contains('is-absent')) || b[0] - a[0])
      .forEach(([, ghost], index) => { ghost.style.zIndex = String(index + 1); });
    const selected = this.ghosts.get(this.selectedId);
    if (selected) selected.style.zIndex = String(sized.length + 2);
  }

  resetLayout() {
    const place = (this.layout[this.orientation] ??= {});
    for (const [id] of this.groupItems()) delete place[id];
    if (this.group === 'buttons') this.layout.opacity = 0.85;
    this.applyLayout();
  }

  select(id, { keepBar = false } = {}) {
    this.selectedId = id;
    for (const [key, { el: element }] of this.controls) element.classList.toggle('is-selected', key === id);
    if (this.ghosts) for (const [key, ghost] of this.ghosts) ghost.classList.toggle('is-selected', key === id);
    this.placeGhosts();
    this.refreshEditor();
    if (!keepBar) this.keepBarAwayFrom(id);
  }

  /**
   * 選んだUIが操作バーの下に隠れるなら、バーを画面の反対側（上⇔下）へ寄せる（2026-12-10）。
   * スマホ横画面ではバーが画面の上半分ほどを覆い、課題や右上メニューが掴めなかったため
   */
  keepBarAwayFrom(id) {
    if (!this.editing || !id || this.editorBar.hidden) return;
    const node = id.startsWith('ui:') ? this.ghosts?.get(id) : this.controls.get(id)?.el;
    if (!node) return;
    const target = node.getBoundingClientRect();
    const overlaps = () => {
      const bar = this.editorBar.getBoundingClientRect();
      return target.left < bar.right && target.right > bar.left && target.top < bar.bottom && target.bottom > bar.top;
    };
    if (!overlaps()) return;
    this.editorBar.classList.toggle('is-bottom');
    if (overlaps()) this.editorBar.classList.toggle('is-bottom'); // どちらでも重なるなら元のまま（バーはドラッグ中に透ける）
  }

  refreshEditor() {
    const id = this.selectedId;
    const scale = Math.round((this.layout[this.orientation]?.[id]?.s ?? 1) * 100);
    if (id && this.itemSelect.value !== id) this.itemSelect.value = id;
    this.sizeSlider.value = scale;
    this.sizeValue.textContent = `${scale}%`;
    const alpha = Math.round(this.layout.opacity * 100);
    this.alphaSlider.value = alpha;
    this.alphaValue.textContent = `${alpha}%`;
  }

  /** 操作ボタン以外のUIを動かす: ずれ（画面に対する割合）を変える。枠が画面からはみ出さないところで止める */
  startUiDrag(key, event) {
    this.select(key, { keepBar: true });
    const ghost = this.ghosts.get(key);
    const start = ghost.getBoundingClientRect();
    const entry = this.entryOf(key);
    const from = { x: event.clientX, y: event.clientY, dx: entry.dx ?? 0, dy: entry.dy ?? 0 };
    ghost.classList.add('is-dragging');
    document.body.classList.add('is-ui-dragging');
    const move = (e) => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      // 枠が少なくとも画面の中に収まる範囲（画面より大きい枠は端をそろえる範囲）
      const clamp = (delta, lo, size, view) => {
        const min = Math.min(-lo, view - lo - size);
        const max = Math.max(-lo, view - lo - size);
        return Math.min(max, Math.max(min, delta));
      };
      const mx = clamp(e.clientX - from.x, start.left, start.width, w);
      const my = clamp(e.clientY - from.y, start.top, start.height, h);
      entry.dx = from.dx + mx / w;
      entry.dy = from.dy + my / h;
      if (Math.abs(entry.dx) < 0.004) entry.dx = 0;
      if (Math.abs(entry.dy) < 0.004) entry.dy = 0;
      this.applyLayout();
    };
    const end = () => {
      ghost.classList.remove('is-dragging');
      document.body.classList.remove('is-ui-dragging');
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  }

  /**
   * コントローラーの右スティックで、選んでいるものを動かす（2026-12-10）。
   * mx, my は画面に対する割合。ドラッグと同じく画面の外へは出さない
   */
  nudgeSelected(mx, my) {
    const id = this.selectedId;
    if (!this.editing || !id || (!mx && !my)) return;
    const w = window.innerWidth;
    const h = window.innerHeight;
    if (id.startsWith('ui:')) {
      const ghost = this.ghosts?.get(id);
      if (!ghost) return;
      const rect = ghost.getBoundingClientRect();
      const entry = this.entryOf(id);
      // 今の枠が画面の中に収まる範囲だけ動かす
      const clampMove = (delta, lo, size, view) => Math.min(Math.max(-lo, view - lo - size), Math.max(Math.min(-lo, view - lo - size), delta));
      entry.dx = (entry.dx ?? 0) + clampMove(mx * w, rect.left, rect.width, w) / w;
      entry.dy = (entry.dy ?? 0) + clampMove(my * h, rect.top, rect.height, h) / h;
    } else {
      const control = this.controls.get(id);
      if (!control) return;
      const bounds = this.container.getBoundingClientRect();
      const rect = control.el.getBoundingClientRect();
      if (!bounds.width || !bounds.height) return;
      const entry = this.entryOf(id);
      const half = { x: rect.width / 2 / bounds.width, y: rect.height / 2 / bounds.height };
      const x = entry.x ?? (rect.left + rect.width / 2 - bounds.left) / bounds.width;
      const y = entry.y ?? (rect.top + rect.height / 2 - bounds.top) / bounds.height;
      entry.x = Math.min(1 - half.x, Math.max(half.x, x + (mx * w) / bounds.width));
      entry.y = Math.min(1 - half.y, Math.max(half.y, y + (my * h) / bounds.height));
    }
    this.applyLayout();
  }

  startDrag(id, event) {
    this.select(id, { keepBar: true });
    const element = this.controls.get(id).el;
    const bounds = this.container.getBoundingClientRect();
    const rect = element.getBoundingClientRect();
    const offset = { x: event.clientX - (rect.left + rect.width / 2), y: event.clientY - (rect.top + rect.height / 2) };
    const half = { x: rect.width / 2 / bounds.width, y: rect.height / 2 / bounds.height };
    document.body.classList.add('is-ui-dragging');
    const move = (e) => {
      const entry = this.entryOf(id);
      entry.x = Math.min(1 - half.x, Math.max(half.x, (e.clientX - offset.x - bounds.left) / bounds.width));
      entry.y = Math.min(1 - half.y, Math.max(half.y, (e.clientY - offset.y - bounds.top) / bounds.height));
      this.applyLayout();
    };
    const end = () => {
      document.body.classList.remove('is-ui-dragging');
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  }
}
