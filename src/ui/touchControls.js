/**
 * touchControls.js
 * スマートフォン用の操作（仕様8-1・23-1）。2026-11-30 ユーザー指示でスマホFPSでよくある配置に再設計。
 * - 左側: 浮動スティック。左の移動ゾーンのどこを触っても、その場所にスティックが出る（離すと元の位置へ戻る）
 *   オートラン（ダッシュ固定）は 2026-11-30 ユーザー指示で廃止。指を離せば必ず止まる
 * - 右下: 「攻撃・使う」（射撃ボタンに相当・一番大きい）を中心に、ジャンプ・スライド・ダッシュを弧に並べ、その上に「調べる」
 * - ボタン配置の編集: 位置（ドラッグ）・大きさ・透明度を変えられ、縦横の画面ごとに localStorage へ保存する
 * - 車両に乗っている間は、上の2つを隠して運転用の操作に切り替える
 *   （左下: ハンドル ← →、右下: ブレーキ・アクセル。2026-11-27 ユーザー指定）
 * タッチ端末を検出したとき、または最初のタッチ操作で表示する。
 */
import { el } from './dom.js';
import { icon } from './icons.js';

const LAYOUT_KEY = 'factory-proto-touch-layout';
/** 調べる・攻撃・使うボタンの文字 → アイコン */
const USE_ICONS = { 調べる: 'scan-search', 採掘: 'pickaxe', 伐採: 'axe', 切る: 'axe', 攻撃: 'swords', 射撃: 'crosshair', 連射: 'target', 食べる: 'utensils', 使う: 'hand', 蒔く: 'hand', あげる: 'hand', 収穫: 'hand', 起爆: 'bomb', スキャン: 'scan-search' };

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

    // 調べると「攻撃・使う」は別のボタン（2026-12-05 ユーザー「調べるボタンと攻撃ボタンと使うボタン分離」「画面タップで使うは廃止」
    // 「使うと攻撃は統合、選択してるホットバーのアイテムで変える」）。攻撃・使うは押している間を数える（連射・チェーンソー・起爆装置の長押し、単発銃の狙い）
    const holdButton = (button, onDown) => {
      let pointer;
      let from = null;
      button.addEventListener('pointerdown', (event) => {
        if (this.editing) return;
        event.preventDefault();
        button.setPointerCapture(event.pointerId);
        pointer = event.pointerId;
        from = { x: event.clientX, y: event.clientY };
        button.classList.add('is-pressed');
        onDown();
      });
      // 単発銃: 押したまま指をずらすと仮想スティックのように撃つ向きが決まる（2026-12-05 ユーザー）
      button.addEventListener('pointermove', (event) => {
        if (event.pointerId !== pointer || !from || !game.aimHold) return;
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
    // 攻撃・使う: 一番大きいボタン（武器=攻撃、食べ物=食べる、種=蒔く…）
    this.attackButton = fpsButton('attack', 'hand', '使う', 'fps-btn--use fps-btn--attack');
    this.attackLabel = this.attackButton.querySelector('.fps-btn__label');
    this.attackIcon = this.attackButton.querySelector('.fps-btn__icon');
    const releaseAttack = holdButton(this.attackButton, () => game.actionButtonDown());
    // 調べる: 鉱石・木の採取、設備・家畜・畑・扉
    this.interactButton = fpsButton('interact', 'scan-search', '調べる', 'fps-btn--interact');
    this.interactLabel = this.interactButton.querySelector('.fps-btn__label');
    this.interactIcon = this.interactButton.querySelector('.fps-btn__icon');
    this.interactButton.addEventListener('pointerdown', (event) => {
      if (this.editing) return;
      event.preventDefault();
      this.flash(this.interactButton);
      game.interactButton();
    });
    this.releaseUseButton = releaseAttack;
    // 古い名前（ほかのファイルから参照される）
    this.useButton = this.attackButton;

    this.jumpButton = press(fpsButton('jump', 'arrow-up', 'ジャンプ', 'fps-btn--jump'), 'jump');
    this.slideButton = press(fpsButton('slide', 'arrow-down-to-line', 'スライド', 'fps-btn--slide'), 'slide');
    this.dashButton = press(fpsButton('dash', 'chevrons-up', 'ダッシュ', 'fps-btn--dash touch-btn--toggle'), 'dash');

    // 調べる対象（↓）の切り替え: 十字キー（2026-12-05 ユーザー: 切替ボタン・スワイプを置き換え）。
    // ← → = 画面の左右の隣へ、↑ = 一番近いものを選ぶ、↓ = 選ぶのをやめる。探索中は常に出す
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
      arm('up', 'chevron-up', 'targetNearest', '一番近い対象'),
      arm('left', 'chevron-left', 'targetLeft', '左の対象'),
      arm('right', 'chevron-right', 'targetRight', '右の対象'),
      arm('down', 'chevron-down', 'targetClear', '選ぶのをやめる'),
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
    // 構える（銃・弓を持っている間。押すたびに一人称の構えを切り替え。2026-12-09）
    this.aimButton = fpsButton('aim', 'eye', '構える', 'fps-btn--aim');
    this.aimButton.addEventListener('pointerdown', (event) => {
      if (this.editing) return;
      event.preventDefault();
      game.toggleAim();
      this.flash(this.aimButton);
    });
    this.aimButton.style.display = 'none';
    // ソナー（2026-12-03 ユーザー指示: アイテムではなくいつでも使える。PC の V にあたる）
    this.sonarButton = press(fpsButton('sonar', 'radar', 'ソナー', 'fps-btn--sonar'), 'sonar');
    // マップ（1.0.0 仕様 6.6: スマホは調べる対象の十字キーの上）
    this.mapButton = press(fpsButton('map', 'map', 'マップ', 'fps-btn--map'), 'map');
    this.actions = el('div', { class: 'touch-actions' }, [this.dashButton, this.jumpButton, this.slideButton, this.attackButton, this.interactButton, this.targetButton, this.reloadButton, this.aimButton, this.sonarButton, this.mapButton]);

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

    if (window.matchMedia?.('(pointer: coarse)').matches) this.enable();
    window.addEventListener('touchstart', () => this.enable(), { once: true, passive: true });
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

  /** リロードボタンを出す・隠す（弾倉のある銃を選んでいる間だけ） */
  setReloadVisible(visible) {
    if (!this.reloadButton) return;
    const want = visible || this.editing ? '' : 'none';
    if (this.reloadButton.style.display !== want) this.reloadButton.style.display = want;
  }

  /** 構えるボタン（銃・弓を持っている間）。構えている間は点灯 */
  setAimVisible(visible, active) {
    if (!this.aimButton) return;
    const want = visible || this.editing ? '' : 'none';
    if (this.aimButton.style.display !== want) this.aimButton.style.display = want;
    this.aimButton.classList.toggle('is-active', Boolean(active));
  }

  /** 選んでいる道具・対象に合わせて、調べる・攻撃/使うのボタンの文字とアイコンを変える。使えないボタンは薄くする */
  setButtonLabels({ interact, attack }) {
    const apply = (button, labelEl, iconEl, state) => {
      if (labelEl.textContent !== state.text) {
        labelEl.textContent = state.text;
        button.setAttribute('aria-label', state.text);
        iconEl.replaceChildren(icon(USE_ICONS[state.text] ?? 'hand', { size: 22 }));
      }
      button.classList.toggle('is-idle', !state.ready);
    };
    apply(this.interactButton, this.interactLabel, this.interactIcon, interact);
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
    if (this.enabled) return;
    this.enabled = true;
    this.container.hidden = false;
    document.body.classList.add('is-touch');
    this.game.hud?.renderBuildPalette();
  }

  /* ------------------------------------------------------------ */
  /* 浮動スティック                                                  */
  /* ------------------------------------------------------------ */
  bindJoystick() {
    let activePointer = null;
    let center = { x: 0, y: 0 };
    const radius = 46;

    const update = (event) => {
      let dx = event.clientX - center.x;
      let dy = event.clientY - center.y;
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
      if (this.editing || activePointer !== null) return;
      event.preventDefault();
      activePointer = event.pointerId;
      event.currentTarget.setPointerCapture(event.pointerId);
      const rect = this.joystick.getBoundingClientRect();
      const rest = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
      if (floating) {
        // 触った場所にスティックを移す（浮動スティック）
        this.joystick.style.setProperty('--float-x', `${event.clientX - rest.x}px`);
        this.joystick.style.setProperty('--float-y', `${event.clientY - rest.y}px`);
        center = { x: event.clientX, y: event.clientY };
      } else {
        center = rest;
      }
      this.joystick.classList.add('is-active');
      update(event);
    };
    const move = (event) => {
      if (event.pointerId === activePointer) update(event);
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

  /** ダッシュの切り替え状態をボタンに出す */
  setDashActive(active) {
    if (!this.dashButton || this.dashActive === active) return;
    this.dashActive = active;
    this.dashButton.classList.toggle('is-active', active);
    this.dashButton.setAttribute('aria-pressed', active ? 'true' : 'false');
  }

  /* ------------------------------------------------------------ */
  /* ボタン配置（縦・横の画面ごと）                                    */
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

  /** 保存した位置（画面に対する割合）・大きさ・透明度を各ボタンに当てる */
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
    if (this.editing) this.refreshEditor();
  }

  buildEditor(root) {
    const slider = (min, max, step, oninput) => {
      const input = el('input', { type: 'range', min, max, step });
      input.addEventListener('input', () => oninput(Number(input.value)));
      return input;
    };
    this.sizeSlider = slider(60, 150, 5, (value) => {
      this.entryOf(this.selectedId).s = value / 100;
      this.applyLayout();
    });
    this.alphaSlider = slider(30, 100, 5, (value) => {
      this.layout.opacity = value / 100;
      this.applyLayout();
    });
    this.sizeValue = el('span', { class: 'fps-editor__value' });
    this.alphaValue = el('span', { class: 'fps-editor__value' });
    this.selectedName = el('strong', { class: 'fps-editor__selected' });
    const button = (label, iconName, onclick, extra = '') => el('button', { class: `btn btn--labeled ${extra}`, type: 'button', 'aria-label': label, onclick }, [icon(iconName), el('span', { class: 'btn__label', text: label })]);

    // 方眼の背景（ボタンより奥）と操作バー（ボタンより手前）は別の層に置く
    this.editor = el('div', { class: 'fps-editor', hidden: true, 'aria-hidden': 'true' });
    this.editorBar = el('div', { class: 'fps-editor__bar', hidden: true, role: 'dialog', 'aria-label': 'ボタン配置の編集' }, [
        el('div', { class: 'fps-editor__head' }, [
          el('span', { class: 'fps-editor__eyebrow', text: 'HUD LAYOUT' }),
          el('span', { class: 'fps-editor__title', text: 'ボタン配置' }),
          el('span', { class: 'fps-editor__hint', text: 'ドラッグで移動・選んで大きさを変更（縦と横で別々に保存）' }),
        ]),
        el('div', { class: 'fps-editor__sliders' }, [
          el('label', { class: 'fps-editor__row' }, [this.selectedName, el('span', { class: 'fps-editor__name', text: '大きさ' }), this.sizeSlider, this.sizeValue]),
          el('label', { class: 'fps-editor__row' }, [el('span', { class: 'fps-editor__name', text: '透明度（全体）' }), this.alphaSlider, this.alphaValue]),
        ]),
        el('div', { class: 'fps-editor__buttons' }, [
          button('初期配置', 'undo-2', () => this.resetLayout()),
          button('やめる', 'x', () => this.closeEditor(false)),
          button('保存', 'check', () => this.closeEditor(true), 'btn--primary'),
        ]),
    ]);
    root.append(this.editor, this.editorBar);
  }

  entryOf(id) {
    const place = (this.layout[this.orientation] ??= {});
    return (place[id] ??= {});
  }

  openLayoutEditor() {
    this.enable();
    this.game.panels?.close?.();
    this.backup = JSON.stringify(this.layout);
    this.editing = true;
    this.resetStick();
    document.body.classList.add('is-editing-hud');
    this.editor.hidden = false;
    this.editorBar.hidden = false;
    this.select('attack');
  }

  closeEditor(save) {
    this.editing = false;
    document.body.classList.remove('is-editing-hud');
    this.editor.hidden = true;
    this.editorBar.hidden = true;
    for (const { el: element } of this.controls.values()) element.classList.remove('is-selected');
    if (save) this.saveLayout();
    else this.layout = JSON.parse(this.backup);
    this.applyLayout();
  }

  resetLayout() {
    this.layout[this.orientation] = {};
    this.layout.opacity = 0.85;
    this.applyLayout();
  }

  select(id) {
    this.selectedId = id;
    for (const [key, { el: element }] of this.controls) element.classList.toggle('is-selected', key === id);
    this.refreshEditor();
  }

  refreshEditor() {
    const id = this.selectedId;
    const scale = Math.round((this.layout[this.orientation]?.[id]?.s ?? 1) * 100);
    this.selectedName.textContent = this.controls.get(id)?.label ?? '';
    this.sizeSlider.value = scale;
    this.sizeValue.textContent = `${scale}%`;
    const alpha = Math.round(this.layout.opacity * 100);
    this.alphaSlider.value = alpha;
    this.alphaValue.textContent = `${alpha}%`;
  }

  startDrag(id, event) {
    this.select(id);
    const element = this.controls.get(id).el;
    const bounds = this.container.getBoundingClientRect();
    const rect = element.getBoundingClientRect();
    const offset = { x: event.clientX - (rect.left + rect.width / 2), y: event.clientY - (rect.top + rect.height / 2) };
    const half = { x: rect.width / 2 / bounds.width, y: rect.height / 2 / bounds.height };
    const move = (e) => {
      const entry = this.entryOf(id);
      entry.x = Math.min(1 - half.x, Math.max(half.x, (e.clientX - offset.x - bounds.left) / bounds.width));
      entry.y = Math.min(1 - half.y, Math.max(half.y, (e.clientY - offset.y - bounds.top) / bounds.height));
      this.applyLayout();
    };
    const end = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  }
}
