import { toUi } from '../ui/viewScale.js';
/**
 * gamepad.js
 * Xbox 系（XInput）コントローラーの操作（2026-12-02 ユーザー指示: iOS / Android / Windows / Mac で Xbox コントローラーが動けば良い）。
 * Gamepad API の「standard」配置を基準に読み、ゲームの行動（InputManager のアクション）に変換する。
 * - standard 以外（Mac / Linux の Firefox などで出る生の XInput 配置）は、よくある並びに読み替える
 * - Safari（iOS / Mac）は Xbox コントローラーを standard 配置で返す。どのブラウザもボタンを一度押すまで見えない
 *
 * 割り当て（場面ごと）:
 *   探索   左スティック 移動 / 右スティック カメラ / A ジャンプ / B 一番近い物を選ぶ / X 調べる・乗る（銃を持っている間は短押しでリロード、長押しで調べる）/ Y 建築（初期設定。gameSettings.js の DEFAULT_PAD）
 *          RT 使う（選択中の道具・武器）/ 左スティック押し込み・LT ダッシュ（ダッシュ中にもう一度でスライディング、止まって長押しでしゃがむ。銃・弓を持っている間の LT は長押しで構える）/ 右スティック押し込み 銃で殴る・銃剣 / LB・RB ホットバー
 *          十字 ←→ 調べる対象（↓）の切り替え・↑ 近づける / 十字 ↓ ソナー / LB＋右スティック上下 カメラの距離（一人称視点の出入り）/ ビュー 持ち物 / メニュー オプション
 *          （操作説明の表は panels.js の padHelpRows / PAD_HELP。ここを変えたらそちらも直す）
 *          （探索のボタンはオプション画面で変えられる。2026-12-03 ユーザー指示。gameSettings.js の PAD_ACTIONS）
 *   建築   画面中央の照準に置く。左スティック 視点移動 / 右スティック 回転 / A 設置（押したまま動かすとなぞって敷く）
 *          B 取消・終了 / X 回す / Y 撤去モード / LB・RB 設備（端で隣の分類へ）/ 十字 置く場所を1マスずつ動かす（ベルトの終点では青いマスへ伸ばす）
 *          LT・RT 高さ / 右スティック ←→ 回す・↑↓ ズーム / 左押し込み 上下の方式（2026-12-11 ユーザー指定）
 *   運転   RT アクセル / LT ブレーキ（止まると後退）/ 左スティック ハンドル / A 強ブレーキ / B 降りる
 *   採掘   A・X・RT 叩く / B やめる
 *   作業台 X・RT 長押しで押している間だけ製作・短押しで連続製作の切り替え（A でも切り替え）
 *   画面   十字・左スティック 選ぶ / A 決定 / B 閉じる / LB・RB タブ / 右スティック スクロール
 *          （確認画面・UI配置の調整など、パネルより手前に出る画面は一番手前のものを操作する。2026-12-10 全UIのパッド対応）
 *          マップ: 右スティック 動かす / LT・RT 縮尺 / X 真ん中に目印
 *          UI配置の調整: 右スティック 選んでいるUIを動かす / B やめる（保存しない）
 *   会話   A・X・RT 次へ / B スキップ（着陸シーンも B で飛ばす）
 */

/** standard 配置のボタン番号 */
export const PAD = { A: 0, B: 1, X: 2, Y: 3, LB: 4, RB: 5, LT: 6, RT: 7, VIEW: 8, MENU: 9, L3: 10, R3: 11, UP: 12, DOWN: 13, LEFT: 14, RIGHT: 15 };
const BUTTON_COUNT = 16;
const STICK_DEADZONE = 0.2; // 仮値: スティックの遊び
const TRIGGER_ON = 0.35; // 仮値: トリガーを「押した」とみなす深さ
const TRIGGER_DEADZONE = 0.06; // 仮値: 運転のアクセル・ブレーキの遊び
const NAV_DELAY = 0.38; // 仮値: 画面の選択を押しっぱなしで連続して動かすまでの秒数
const NAV_REPEAT = 0.11;
const INTERACT_HOLD = 0.35; // リロードと調べるが同じボタンのとき、調べるになるまで押す秒数（銃を持っている間）
const CROUCH_HOLD = 0.3; // 止まったままダッシュのボタンをこの秒数押したら、しゃがむ
const ZOOM_TILT = 0.3; // LB＋右スティックで、カメラの距離を変え始める倒し具合
const ZOOM_SPEED = 16; // その速さ（1秒あたり。zoomBy の単位）
const CAMERA_YAW_SPEED = 2.6; // 仮値: ラジアン/秒
const CAMERA_PITCH_SPEED = 75; // 仮値: 度/秒
/** ボタン名 → standard 配置の番号の逆引き */
const PAD_NAME_OF = Object.fromEntries(Object.entries(PAD).map(([name, index]) => [index, name]));
const FOCUSABLE = 'button, [role="tab"], a[href], input:not([type="hidden"]), select, textarea, [tabindex]:not([tabindex="-1"])';

/** スティックの遊びを除いて 0〜1 に伸ばす（円形の遊び） */
function deadzone(x, y) {
  const length = Math.hypot(x, y);
  if (length < STICK_DEADZONE) return { x: 0, y: 0 };
  const scale = Math.min(1, (length - STICK_DEADZONE) / (1 - STICK_DEADZONE)) / length;
  return { x: x * scale, y: y * scale };
}

/**
 * 1台のコントローラーを standard 配置に正規化する。
 * @returns {{ buttons:number[], lx:number, ly:number, rx:number, ry:number }}
 */
export function readPad(pad) {
  // トリガーは value に押し込みの深さ（0〜1）が入る。pressed を見て 1 に切り上げるとアナログが効かなくなるので、
  // value が 0 のまま pressed だけ立つボタン（一部ブラウザのデジタルボタン）だけ 1 にする（2026-12-04）
  const value = (button) => (typeof button === 'object' ? (button.value > 0 ? button.value : button.pressed ? 1 : 0) : button) || 0;
  const buttons = new Array(BUTTON_COUNT).fill(0);
  const axes = pad.axes ?? [];
  if (pad.mapping === 'standard' || pad.buttons.length >= 17 && axes.length === 4) {
    for (let i = 0; i < BUTTON_COUNT; i++) buttons[i] = pad.buttons[i] ? value(pad.buttons[i]) : 0;
    return { buttons, lx: axes[0] ?? 0, ly: axes[1] ?? 0, rx: axes[2] ?? 0, ry: axes[3] ?? 0 };
  }
  // 生の XInput 配置（Firefox の Mac / Linux など）: 軸 0,1 左 / 2 LT / 3,4 右 / 5 RT / 6,7 十字
  const raw = pad.buttons.map(value);
  const order = [PAD.A, PAD.B, PAD.X, PAD.Y, PAD.LB, PAD.RB, PAD.VIEW, PAD.MENU, -1, PAD.L3, PAD.R3];
  order.forEach((target, index) => { if (target >= 0) buttons[target] = raw[index] ?? 0; });
  const trigger = (axis) => (axis === undefined ? 0 : Math.max(0, (axis + 1) / 2));
  buttons[PAD.LT] = axes.length >= 6 ? trigger(axes[2]) : raw[6] ?? 0;
  buttons[PAD.RT] = axes.length >= 6 ? trigger(axes[5]) : raw[7] ?? 0;
  if (axes.length >= 8) {
    buttons[PAD.LEFT] = axes[6] < -0.5 ? 1 : 0;
    buttons[PAD.RIGHT] = axes[6] > 0.5 ? 1 : 0;
    buttons[PAD.UP] = axes[7] < -0.5 ? 1 : 0;
    buttons[PAD.DOWN] = axes[7] > 0.5 ? 1 : 0;
  } else {
    for (const [index, target] of [[11, PAD.UP], [12, PAD.DOWN], [13, PAD.LEFT], [14, PAD.RIGHT]]) buttons[target] = Math.max(buttons[target], raw[index] ?? 0);
  }
  const sixAxis = axes.length >= 6;
  return { buttons, lx: axes[0] ?? 0, ly: axes[1] ?? 0, rx: axes[sixAxis ? 3 : 2] ?? 0, ry: axes[sixAxis ? 4 : 3] ?? 0 };
}

export class GamepadControls {
  constructor(game, root) {
    this.game = game;
    this.input = game.input;
    this.supported = typeof navigator !== 'undefined' && typeof navigator.getGamepads === 'function';
    this.prev = new Array(BUTTON_COUNT).fill(false);
    this.state = null;
    this.activeIndex = null;
    this.usingPad = false;
    this.menuFocus = false;
    this.focused = null;
    this.focusIndex = 0;
    this.nav = { dir: null, timer: 0 };
    this.useDown = false;
    this.buildPress = null;
    this.drive = { throttle: 0, steer: 0 };
    this.reticle = document.createElement('div');
    this.reticle.className = 'pad-reticle';
    this.reticle.hidden = true;
    this.reticle.setAttribute('aria-hidden', 'true');
    root.append(this.reticle);
    // 画面で選んでいるボタンを囲む枠（2026-12-03 ユーザー指示）。ボタンは角を切り落としている（clip-path）ので
    // ボタン自身の outline は見えない。body 直下の別の要素を、選んでいる要素の位置に毎フレーム重ねる
    this.focusRing = document.createElement('div');
    this.focusRing.className = 'pad-focus-ring';
    this.focusRing.hidden = true;
    this.focusRing.setAttribute('aria-hidden', 'true');
    for (const corner of ['tl', 'tr', 'bl', 'br']) {
      const mark = document.createElement('span');
      mark.className = `pad-focus-ring__corner pad-focus-ring__corner--${corner}`;
      this.focusRing.append(mark);
    }
    document.body.append(this.focusRing);
    if (!this.supported) return;

    window.addEventListener('gamepadconnected', (event) => {
      if (this.activeIndex === null) this.activeIndex = event.gamepad.index;
      this.setUsingPad(true); // つないだら、すぐ画面の表示をコントローラーのボタンにする
      game.hud?.toast('コントローラーを接続しました（操作は ≡ のオプション→操作説明で確認できます）', 'good');
    });
    window.addEventListener('gamepaddisconnected', (event) => {
      if (this.activeIndex !== event.gamepad.index) return;
      this.activeIndex = null;
      this.releaseAll();
      this.setUsingPad(false);
      game.hud?.toast('コントローラーが外れました', 'warn');
    });
    // タッチ・マウス・キーボードを使ったら、コントローラー用の表示をやめて画面のボタンに戻す
    const back = () => this.setUsingPad(false);
    window.addEventListener('pointerdown', (event) => { if (event.isTrusted) back(); }, { capture: true });
    window.addEventListener('keydown', (event) => { if (event.isTrusted) back(); }, { capture: true });
  }

  /** 何か操作されているコントローラーを選ぶ（複数つないでいても、最後に触った1台を使う） */
  pickPad() {
    let pads;
    try {
      pads = navigator.getGamepads();
    } catch {
      return null; // iframe の権限などで読めない
    }
    if (!pads) return null;
    const current = this.activeIndex !== null ? pads[this.activeIndex] : null;
    for (const pad of pads) {
      if (!pad || !pad.connected || pad === current) continue;
      const touched = pad.buttons.some((button) => button.pressed) || pad.axes.some((axis, index) => Math.abs(axis) > 0.6 && !(pad.mapping !== 'standard' && (index === 2 || index === 5)));
      if (touched || !current) {
        this.activeIndex = pad.index;
        return pad;
      }
    }
    return current?.connected ? current : null;
  }

  setUsingPad(on) {
    if (this.usingPad === on) return;
    this.usingPad = on;
    document.body.classList.toggle('is-pad', on);
    if (!on) {
      this.clearFocus();
      this.menuFocus = false;
    }
    this.game.hud?.renderBuildPalette?.();
  }

  releaseAll() {
    const input = this.input;
    input.padHeld.clear();
    input.padMove.x = 0;
    input.padMove.y = 0;
    this.drive = { throttle: 0, steer: 0 };
    if (this.useDown) {
      this.useDown = false;
      this.game.useButtonUp();
    }
    this.finishBuildPress();
    this.prev.fill(false);
  }

  /** 毎フレーム、入力の処理より先に呼ぶ */
  update(deltaSeconds) {
    if (!this.supported) return;
    const pad = this.pickPad();
    if (!pad) {
      if (this.state) this.releaseAll();
      this.state = null;
      this.reticle.hidden = true;
      return;
    }
    const s = readPad(pad);
    const left = deadzone(s.lx, s.ly);
    const right = deadzone(s.rx, s.ry);
    const down = s.buttons.map((value, index) => (index === PAD.LT || index === PAD.RT ? value > TRIGGER_ON : value > 0.5));
    const pressed = (button) => down[button] && !this.prev[button];
    const released = (button) => !down[button] && this.prev[button];
    const anyInput = down.some(Boolean) || left.x || left.y || right.x || right.y;
    if (anyInput) this.setUsingPad(true);
    this.state = { s, left, right, down, pressed, released, deltaSeconds };

    const game = this.game;
    const input = this.input;
    input.padHeld.clear();
    input.padMove.x = 0;
    input.padMove.y = 0;
    this.drive = { throttle: 0, steer: 0 };

    // オプション画面でボタンの割り当てを待っている: 次に押したボタンを渡す（≡ でやめる）
    if (this.capture) {
      this.reticle.hidden = true;
      const index = down.findIndex((isDown, button) => isDown && !this.prev[button]);
      if (index >= 0) {
        const capture = this.capture;
        this.capture = null;
        capture(index === PAD.MENU ? null : PAD_NAME_OF[index] ?? null, index === PAD.MENU);
      }
      this.placeFocusRing();
      this.prev = down;
      return;
    }

    const scope = this.uiScope();
    if (!scope && game.overview.active) {
      this.reticle.hidden = true;
      this.clearFocus();
      this.handleOverview();
      this.prev = down;
      return;
    }
    // 着陸シーン・Logi の会話（2026-12-10）: パッドでも進める・飛ばせる
    if (!scope && (game.landing?.blocksInput || game.logiComms?.dialog || game.logiComms?.holding)) {
      this.finishBuildPress();
      if (this.useDown) {
        this.useDown = false;
        game.useButtonUp();
      }
      this.reticle.hidden = true;
      this.clearFocus();
      this.handleStory();
      this.prev = down;
      return;
    }
    if (scope) {
      this.finishBuildPress();
      if (this.useDown) {
        this.useDown = false;
        game.useButtonUp();
      }
      this.reticle.hidden = true;
      this.handleUi(scope);
      this.placeFocusRing();
    } else {
      this.clearFocus();
      if (game.mining.active) this.handleMining();
      else if (game.driving || game.riding) this.handleDriving(); // 列車の運転・乗車も同じボタン（#693）
      else if (game.buildMode.active) this.handleBuild();
      else this.handlePlay();
      if (!game.buildMode.active) this.reticle.hidden = true;
    }
    this.prev = down;
  }

  /** 画面（パネル・ダイアログ・右上メニュー）を操作中なら、その要素 */
  uiScope() {
    const game = this.game;
    // パネルより手前に出る画面（負荷の警告・無限ワールドの確認・UI配置の調整・ベンチマークの結果など）は一番手前のもの
    const modal = this.topModal();
    if (modal) {
      this.menuFocus = false;
      return modal;
    }
    if (game.panels.isOpen) {
      this.menuFocus = false;
      return game.panels.panel;
    }
    if (this.menuFocus) {
      const menu = game.hud.topRight?.querySelector('.hud-menu');
      if (menu && !game.mining.active && !game.loadGuard.paused) return menu;
      this.menuFocus = false;
    }
    return null;
  }

  /**
   * いま出ている、パネル以外の画面（ダイアログ）のうち一番手前のもの。
   * role="alertdialog" / aria-modal="true" の要素と、UI配置の調整の操作バーを数える（新しいダイアログはどちらかを付ければパッドで操作できる）
   */
  topModal() {
    const panel = this.game.panels?.panel;
    const nodes = document.querySelectorAll('[role="alertdialog"], [aria-modal="true"], .fps-editor__bar');
    for (let index = nodes.length - 1; index >= 0; index--) {
      const node = nodes[index];
      if (node === panel || node.classList.contains('title-screen') || node.hidden || node.closest('[hidden]') || !node.getClientRects().length) continue;
      return node;
    }
    return null;
  }

  /** ダイアログを B で閉じる: 右上の✕（ui-close-x）か「閉じる」を押す。UI配置の調整は保存せずに閉じる */
  closeModal(scope) {
    if (scope.classList.contains('fps-editor__bar')) {
      this.game.touch?.closeEditor(false);
      return;
    }
    const close = scope.querySelector('.ui-close-x, [aria-label^="閉じる"]');
    if (close && !close.disabled) close.click();
  }

  /** 工場の見渡し: スティックで動かす・LT/RT で距離・B で終える */
  handleOverview() {
    const { s, left, right, pressed, deltaSeconds } = this.state;
    this.input.padMove.x = left.x + right.x;
    this.input.padMove.y = -(left.y + right.y);
    const pull = (s.buttons[PAD.LT] ?? 0) - (s.buttons[PAD.RT] ?? 0);
    if (Math.abs(pull) > TRIGGER_DEADZONE) this.game.overview.zoom(Math.exp(pull * deltaSeconds * 1.2));
    if (pressed(PAD.B)) this.input.pressTouchAction('cancel');
  }

  /** 着陸シーン・Logi の会話: A（X・RT）で次へ、B で飛ばす、≡ でオプション */
  handleStory() {
    const game = this.game;
    const { pressed } = this.state;
    const { holding } = game.logiComms;
    if ((game.logiComms.dialog || holding) && (pressed(PAD.A) || pressed(PAD.X) || pressed(PAD.RT))) game.logiComms.advance();
    if (holding) return;
    if (pressed(PAD.B)) {
      if (game.landing?.blocksInput) game.landing.skip();
      else game.logiComms?.skipAll();
    }
    if (pressed(PAD.MENU)) game.panels.open('options');
  }

  /**
   * オプション画面で割り当てを変えるとき: 次に押したボタンを callback(ボタン名, やめたか) に渡す。
   * 押している間のボタン（決定に使った A など）は離してから押し直したものだけ数える
   */
  captureButton(callback) {
    this.capture = callback;
  }

  cancelCapture() {
    this.capture = null;
  }

  /** 探索の操作に割り当てたボタン番号（オプションで変えられる。gameSettings.js） */
  boundButtons(action) {
    const names = this.game.settings?.pad[action] ?? [];
    return names.map((name) => PAD[name]).filter((index) => index !== undefined);
  }

  actionPressed(action) {
    return this.boundButtons(action).some((button) => this.state.pressed(button));
  }

  actionDown(action) {
    return this.boundButtons(action).some((button) => this.state.down[button]);
  }

  /**
   * ダッシュ・スライディング・しゃがむを1つのボタンで（2026-12-25 ユーザー決定）。
   * 押すとダッシュ、ダッシュ中にもう一度でスライディング、止まったまま長く押すと、押している間しゃがむ。
   * LT は、銃・弓を持っている間は構えるのに使うので、ここでは見ない
   */
  updateDashSlide(aimWithLT) {
    const { game, input } = this;
    const { down, pressed, left, deltaSeconds } = this.state;
    const buttons = this.boundButtons('dash').filter((button) => !(aimWithLT && button === PAD.LT));
    const moving = Boolean(left.x || left.y);
    if (buttons.some((button) => pressed(button))) {
      this.dashHeld = 0;
      input.pressTouchAction(game.dashOn && moving ? 'slide' : 'dash');
    }
    if (!buttons.some((button) => down[button])) {
      this.dashHeld = null;
      return;
    }
    if (this.dashHeld === null) return;
    const before = this.dashHeld;
    if (before >= CROUCH_HOLD) {
      input.padHeld.add('slide');
      return;
    }
    if (moving) return;
    this.dashHeld += deltaSeconds;
    if (this.dashHeld < CROUCH_HOLD) return;
    game.dashOn = false; // 押した瞬間に入ったダッシュは取り消す
    input.pressTouchAction('slide');
    input.padHeld.add('slide');
  }

  /** 「調べる」が長押しになっているか（リロードと同じボタンで、銃を持っている間） */
  interactNeedsHold() {
    return Boolean(this.game.canReload?.()) && this.boundButtons('interact').some((button) => this.boundButtons('reload').includes(button));
  }

  /**
   * リロードと調べる。初期は同じボタン（X）で、銃を持っている間は短く押すとリロード、長く押すと調べる
   * （2026-12-25 ユーザー決定）。別々のボタンに変えていれば、どちらも押した瞬間に効く
   */
  updateReloadInteract() {
    const { game, input } = this;
    const interact = () => {
      input.pressTouchAction('interact');
      input.pressTouchAction('vehicle');
    };
    const gun = Boolean(game.canReload?.());
    if (!this.interactNeedsHold()) {
      this.sharedPress = null;
      if (gun && this.actionPressed('reload')) input.pressTouchAction('reload');
      if (this.actionPressed('interact')) interact();
      // 押している間（チェーンソーを持って木の近くで調べると、押している間だけ回す）
      if (this.actionDown('interact')) input.padHeld.add('interact');
      return;
    }
    if (this.actionPressed('interact')) this.sharedPress = { seconds: 0, done: false };
    const press = this.sharedPress;
    if (!press) return;
    if (this.actionDown('interact')) {
      press.seconds += this.state.deltaSeconds;
      if (!press.done && press.seconds >= INTERACT_HOLD) {
        press.done = true;
        interact();
      }
      return;
    }
    this.sharedPress = null;
    if (!press.done) input.pressTouchAction('reload');
  }

  /* ------------------------------------------------------------ */
  /* 探索                                                          */
  /* ------------------------------------------------------------ */
  handlePlay() {
    const { left, right, pressed, deltaSeconds } = this.state;
    const game = this.game;
    const input = this.input;
    input.padMove.x = left.x;
    input.padMove.y = -left.y;
    // 単発銃（ボルトアクションライフル・ショットガン）を押している間は右スティックで撃つ向きを決める（2026-12-05 ユーザー）
    // 構え（2026-12-09 一人称）: 銃・弓を持っている間は LT を押している間だけ構える。構えている間の右スティックは視点
    const fpAim = game.fpAim;
    const aimWithLT = Boolean(fpAim?.canUse());
    fpAim?.setHeld('pad', aimWithLT && Boolean(this.state.down[PAD.LT]));
    if (this.zoomWithStick()) { /* LB を押している間の右スティックはカメラの距離 */ }
    else if (fpAim?.eyeMode) fpAim.lookStick(right, deltaSeconds); // 一人称視点（構えていなくても）も右スティックは視点
    else if (game.aimHold) game.setAimHoldScreenDir(right.x, right.y);
    else this.orbitCamera(right, deltaSeconds);
    if (this.actionPressed('jump')) input.pressTouchAction('jump');
    this.updateReloadInteract();
    // ソナー: 十字↓（2026-12-25 ユーザー決定。左スティック押し込みはダッシュへ）
    if (pressed(PAD.DOWN)) input.pressTouchAction('sonar');
    // 銃で殴る。銃剣付きなら短く押す=突き、長押し=突撃（2026-12-25）
    if (this.actionPressed('melee')) input.pressTouchAction('melee');
    if (this.actionDown('melee')) input.padHeld.add('melee');
    if (this.actionPressed('build')) input.pressTouchAction('build');
    this.updateDashSlide(aimWithLT);
    // 一番近い物を選ぶ（スマホの十字キーの ↑ と同じ。2026-12-25 ユーザー決定）
    if (this.actionPressed('targetNearest')) input.pressTouchAction('targetNearest');
    if (this.actionPressed('inventory')) input.pressTouchAction('inventory');
    if (this.hotbarPrevPressed()) game.hotbar.cycle(-1);
    if (this.actionPressed('hotbarNext')) game.hotbar.cycle(1);
    // 十字キー左右 = 調べる対象の左右切り替え（2026-12-05 ユーザー: カメラの90°回転の代わり。カメラは右スティックだけ）
    if (this.repeatPressed(PAD.LEFT)) input.pressTouchAction('targetLeft');
    // LT で構えている間の → は、射撃モードの切り替え（2026-12-25 ユーザー決定）
    if (aimWithLT && this.state.down[PAD.LT]) {
      if (pressed(PAD.RIGHT)) input.pressTouchAction('fireMode');
    } else if (this.repeatPressed(PAD.RIGHT)) input.pressTouchAction('targetRight');
    // 十字↑ = 近づける。一番近いときにもう一度↑で一人称視点（2026-12-10）
    if (this.repeatPressed(PAD.UP)) {
      const rig = game.cameraRig;
      if (fpAim?.viewOn) { /* もう一人称 */ }
      else if (this.state.pressed(PAD.UP) && fpAim?.canView() && rig.targetZoom <= rig.zoomMinNow() + 0.01) fpAim.toggleView(true);
      else input.pressTouchAction('zoomIn');
    }
    // ≡（メニュー）: オプションを開く（2026-12-03 ユーザー指示）
    if (pressed(PAD.MENU)) {
      game.panels.open('options');
      return;
    }
    // 攻撃・使う（初期は RT）: ホットバーで選んでいる物で変わる（武器=攻撃・自動で狙う、食べ物=食べる、種=蒔く）
    if (this.actionPressed('attack') && !this.attackDown) {
      this.attackDown = true;
      game.actionButtonDown();
    }
    if (!this.actionDown('attack') && this.attackDown) {
      this.attackDown = false;
      game.useButtonUp();
    }

  }

  /** 右スティックでカメラを回す（オプションの感度・反転を掛ける） */
  orbitCamera(right, deltaSeconds, pitch = true) {
    if (!right.x && !right.y) return;
    const settings = this.game.settings;
    const sensitivity = settings?.get('padCameraSensitivity') ?? 1;
    const flipX = settings?.get('invertX') ? -1 : 1;
    const flipY = settings?.get('invertY') ? -1 : 1;
    this.game.cameraRig.orbit(right.x * CAMERA_YAW_SPEED * deltaSeconds * sensitivity * flipX, pitch ? right.y * CAMERA_PITCH_SPEED * deltaSeconds * sensitivity * flipY : 0);
  }

  /**
   * カメラの距離: LB を押しながら右スティックの上下（2026-12-25 ユーザー決定）。上 = 近づける、下 = 遠ざける。
   * 一番近いときに倒し直して上で一人称視点、一人称視点から下で三人称に戻る。LB を押している間は true（視点は回さない）
   */
  zoomWithStick() {
    const { down, right, pressed, deltaSeconds } = this.state;
    if (pressed(PAD.LB)) this.zoomUsed = false;
    if (!down[PAD.LB]) {
      this.zoomTilt = 0;
      return false;
    }
    const tilt = Math.abs(right.y) > ZOOM_TILT ? Math.sign(right.y) : 0;
    const tilted = tilt !== 0 && tilt !== this.zoomTilt;
    this.zoomTilt = tilt;
    if (!tilt) return true;
    this.zoomUsed = true;
    const { cameraRig: rig, fpAim } = this.game;
    if (fpAim?.viewOn) {
      if (tilted && tilt > 0) fpAim.toggleView(false);
    } else if (tilted && tilt < 0 && fpAim?.canView() && rig.targetZoom <= rig.zoomMinNow() + 0.01) fpAim.toggleView(true);
    else rig.zoomBy(right.y * ZOOM_SPEED * deltaSeconds);
    return true;
  }

  /** ホットバーの前の枠へ。LB はカメラの距離にも使うので、離したときに（カメラを動かしていなければ）効かせる */
  hotbarPrevPressed() {
    const { pressed, released } = this.state;
    return this.boundButtons('hotbarPrev').some((button) => (button === PAD.LB ? released(button) && !this.zoomUsed : pressed(button)));
  }

  /** 十字キーの押しっぱなしで繰り返す */
  repeatPressed(button) {
    const { down, pressed, deltaSeconds } = this.state;
    this.repeat ??= {};
    if (pressed(button)) {
      this.repeat[button] = NAV_DELAY;
      return true;
    }
    if (!down[button]) return false;
    this.repeat[button] -= deltaSeconds;
    if (this.repeat[button] > 0) return false;
    this.repeat[button] = NAV_REPEAT;
    return true;
  }

  /* ------------------------------------------------------------ */
  /* 採掘・運転                                                     */
  /* ------------------------------------------------------------ */
  handleMining() {
    const { pressed } = this.state;
    if (pressed(PAD.A) || pressed(PAD.X) || pressed(PAD.RT)) this.input.pressTouchAction('jump');
    if (pressed(PAD.B)) this.input.pressTouchAction('cancel');
  }

  handleDriving() {
    const { s, left, right, pressed, down, deltaSeconds } = this.state;
    // 2026-12-04 ユーザー「パッド利用時はアナログでアクセルブレーキ」: トリガーの深さがそのままアクセル・ブレーキの強さ。
    // 両方踏んだらブレーキを優先（RT を戻さずに LT で止められる）。浅い遊びを除いて 0〜1 に伸ばす
    const trigger = (v) => (v <= TRIGGER_DEADZONE ? 0 : Math.min(1, (v - TRIGGER_DEADZONE) / (1 - TRIGGER_DEADZONE - 0.02)));
    const gas = trigger(s.buttons[PAD.RT]);
    const brake = trigger(s.buttons[PAD.LT]);
    this.drive = { throttle: brake > 0 ? -brake : gas, steer: left.x };
    if (down[PAD.A]) this.input.padHeld.add('jump');
    // 降りるのは B だけ（#693）。乗るときの「調べる」（初期は A）は強ブレーキと同じボタンなので、ブレーキで降りてしまっていた
    if (pressed(PAD.B)) this.input.pressTouchAction('vehicle');
    if (pressed(PAD.DOWN)) this.input.pressTouchAction('sonar');
    // 持ち物のボタン: 積み荷のある乗り物なら「積み荷」（下に持ち物も並ぶ）、無ければ持ち物（2026-12-10）
    const cargo = this.game.hud.driveCargoButton;
    if (this.actionPressed('inventory')) {
      if (cargo && !cargo.hidden && cargo.isConnected) cargo.click();
      else this.input.pressTouchAction('inventory');
    }
    if (pressed(PAD.MENU)) this.game.panels.open('options');
    if (!this.zoomWithStick()) this.orbitCamera(right, deltaSeconds);
    if (this.repeatPressed(PAD.UP)) this.input.pressTouchAction('zoomIn');
  }

  /* ------------------------------------------------------------ */
  /* 建築: 画面中央の照準に置く                                       */
  /* ------------------------------------------------------------ */
  /** 照準の位置（キャンバス基準）。建築メニューに隠れていない部分の中央 */
  buildCenter() {
    const canvas = this.game.canvas;
    const rect = canvas.getBoundingClientRect();
    let right = rect.right;
    let bottom = rect.bottom;
    const palette = this.game.hud.buildPalette;
    if (palette && !palette.hidden) {
      const p = palette.getBoundingClientRect();
      if (p.width > 0) {
        // 右側の縦長パネル（スマホ横）なら左の残り、下側のパネル（PC・スマホ縦）なら上の残りの中央に照準を置く
        const midX = rect.left + rect.width / 2;
        if (p.left > rect.left + rect.width * 0.45 && p.height > rect.height * 0.5) right = Math.min(right, p.left);
        else if (p.top > rect.top + rect.height * 0.25 && p.left < midX && p.right > midX) bottom = Math.min(bottom, p.top);
      }
    }
    return { x: (right - rect.left) / 2, y: (bottom - rect.top) / 2, pageX: rect.left + (right - rect.left) / 2, pageY: rect.top + (bottom - rect.top) / 2 };
  }

  handleBuild() {
    const { s, left, right, pressed, released, deltaSeconds } = this.state;
    const game = this.game;
    const input = this.input;
    const buildMode = game.buildMode;
    input.padMove.x = left.x;
    input.padMove.y = -left.y;
    if (right.x) this.orbitCamera({ x: right.x, y: 0 }, deltaSeconds, false);
    // ズームは右スティックの上下（トリガーは高さ。2026-12-11 ユーザー「トリガーで高さ変える」）
    if (Math.abs(right.y) > 0.05) game.cameraRig.zoomBy(right.y * 22 * deltaSeconds);
    // スティックを動かしたら、十字キーのマス単位のカーソルをやめて画面中央の照準に戻す
    if (left.x || left.y || right.x) buildMode.padCell = null;

    const center = this.buildCenter();
    this.reticle.hidden = !this.usingPad;
    this.reticle.style.left = `${toUi(center.pageX)}px`;
    this.reticle.style.top = `${toUi(center.pageY)}px`;
    this.reticle.classList.toggle('is-remove', buildMode.removeMode);
    const moved = left.x || left.y || right.x || Math.abs(right.y) > 0.05;
    const centerChanged = !this.lastCenter || Math.abs(this.lastCenter.x - center.x) > 1 || Math.abs(this.lastCenter.y - center.y) > 1;
    if (this.usingPad && (moved || centerChanged || this.buildPress || buildMode.lastPointer?.x !== center.x || buildMode.lastPointer?.y !== center.y)) {
      buildMode.onPointerMove({ x: center.x, y: center.y });
    }
    this.lastCenter = center;

    if (pressed(PAD.A)) {
      this.buildPress = { pointerType: 'mouse', button: 0, pointerId: 'gamepad' };
      buildMode.onPointerMove({ x: center.x, y: center.y });
      buildMode.onPointerDown({ x: center.x, y: center.y }, this.buildPress);
    }
    if (released(PAD.A)) this.finishBuildPress();
    if (pressed(PAD.B)) {
      // 青い候補マスが出ているときは、まず候補を消す
      if (buildMode.activeTail) buildMode.clearTail();
      else input.pressTouchAction('cancel');
    }
    if (pressed(PAD.X)) input.pressTouchAction('rotate');
    if (pressed(PAD.Y)) input.pressTouchAction('remove');
    if (pressed(PAD.L3)) input.pressTouchAction('liftMode');
    // カーブ（ベルト）と縦スライス（2026-12-10: パッドで押せなかった建築のボタン）
    if (pressed(PAD.R3) && buildMode.canCurve) buildMode.cycleCurveMode();
    if (pressed(PAD.VIEW)) buildMode.toggleSlice();
    if (pressed(PAD.MENU)) game.panels.open('options'); // ≡: オプション（建築の終了は B）
    if (this.repeatPressed(PAD.RT)) input.pressTouchAction('levelUp');
    if (this.repeatPressed(PAD.LT)) input.pressTouchAction('levelDown');
    // 十字キー: 置く場所を1マスずつ動かす（2026-12-11 ユーザー「グリッドを十字キー移動可能なカーソルに」）
    for (const [button, screenDir] of [[PAD.UP, 'up'], [PAD.DOWN, 'down'], [PAD.LEFT, 'left'], [PAD.RIGHT, 'right']]) {
      if (this.repeatPressed(button)) this.stepBuildCursor(screenDir);
    }
    if (this.repeatPressed(PAD.LB)) this.cycleBuilding(-1, true);
    if (this.repeatPressed(PAD.RB)) this.cycleBuilding(1, true);
  }

  /**
   * 十字キーで置く場所を1マス動かす。向きは画面の上下左右に近い方の軸。
   * ベルトの終点にいるときに青い候補マスの方へ押すと、その方向へ1マス伸ばして、カーソルも新しい終点へ進む
   */
  stepBuildCursor(screenDir) {
    const game = this.game;
    const buildMode = game.buildMode;
    const rig = game.cameraRig;
    const forward = rig.groundForward();
    const rightVec = rig.groundRight();
    const v = { up: forward, down: forward.scale(-1), left: rightVec.scale(-1), right: rightVec }[screenDir];
    const d = Math.abs(v.x) >= Math.abs(v.z) ? { x: Math.sign(v.x), z: 0 } : { x: 0, z: Math.sign(v.z) };
    const from = buildMode.padCell ?? (buildMode.cursor ? { x: buildMode.cursor.x, z: buildMode.cursor.z } : { x: Math.floor(buildMode.focus.x), z: Math.floor(buildMode.focus.z) });
    const target = { x: from.x + d.x, z: from.z + d.z };
    let next = target;
    if (!buildMode.trace && buildMode.tailTouchKind(from) === 'tail' && buildMode.tailTouchKind(target) === 'candidate') {
      buildMode.extendFromTail(buildMode.cursorFromGround({ x: target.x + 0.5, y: 0, z: target.z + 0.5 }));
      // 伸ばせなかったときは動かない
      const tail = buildMode.lineTail;
      if (!tail || tail.x !== target.x || tail.z !== target.z) next = from;
    }
    buildMode.padCell = { x: next.x, z: next.z };
    // 照準（建築メニューに隠れていない所の中央）がそのマスに来るよう、カメラの見る点をずらす
    const center = this.buildCenter();
    const at = game.renderer.pickTerrainPoint(center.x, center.y, 0);
    const look = rig.camera.target;
    const offX = at ? look.x - at.x : 0;
    const offZ = at ? look.z - at.z : 0;
    buildMode.focus.x = next.x + 0.5 + offX;
    buildMode.focus.z = next.z + 0.5 + offZ;
    buildMode.onPointerMove({ x: center.x, y: center.y });
  }

  finishBuildPress() {
    if (!this.buildPress) return;
    const event = this.buildPress;
    this.buildPress = null;
    const buildMode = this.game.buildMode;
    if (!buildMode.active) return;
    const center = this.buildCenter();
    buildMode.onPointerUp({ x: center.x, y: center.y }, event);
  }

  /** 設備を順に選ぶ。across=true なら分類の端で隣の分類へ進む（建築メニューのタブ順） */
  cycleBuilding(step, across = false) {
    const buildMode = this.game.buildMode;
    if (across) {
      const tabs = [...this.game.hud.buildPalette.querySelectorAll('.palette-tabs [role="tab"]')].map((tab) => tab.dataset.category).filter(Boolean);
      const all = (tabs.length ? tabs : [buildMode.category]).flatMap((category) => buildMode.typesInCategory(category).filter((def) => this.game.factory.isUnlocked(def.id)));
      if (all.length) {
        const index = all.findIndex((def) => def.id === buildMode.selectedTypeId);
        const next = all[((index < 0 ? (step > 0 ? -1 : 0) : index) + step + all.length) % all.length];
        buildMode.select(next.id);
        return;
      }
    }
    const types = buildMode.typesInCategory().filter((def) => this.game.factory.isUnlocked(def.id));
    if (!types.length) return;
    const index = types.findIndex((def) => def.id === buildMode.selectedTypeId);
    const next = types[((index < 0 ? (step > 0 ? -1 : 0) : index) + step + types.length) % types.length];
    buildMode.select(next.id);
  }

  cycleCategory(step) {
    const tabs = [...this.game.hud.buildPalette.querySelectorAll('.palette-tabs [role="tab"]')];
    if (tabs.length < 2) return;
    const index = Math.max(0, tabs.findIndex((tab) => tab.getAttribute('aria-selected') === 'true'));
    tabs[(index + step + tabs.length) % tabs.length].click();
  }

  /* ------------------------------------------------------------ */
  /* 画面の操作（フォーカス移動）                                      */
  /* ------------------------------------------------------------ */
  focusables(scope) {
    return [...scope.querySelectorAll(FOCUSABLE)].filter((element) => {
      if (element.disabled || element.closest('[hidden]') || !element.getClientRects().length) return false;
      const style = getComputedStyle(element);
      return style.visibility !== 'hidden' && style.pointerEvents !== 'none';
    });
  }

  clearFocus() {
    if (this.focused) this.focused.classList.remove('pad-focus');
    this.focused = null;
    if (this.focusRing) this.focusRing.hidden = true;
  }

  /** 選んでいる要素に枠を重ねる。スクロールで見えない部分は枠も切る */
  placeFocusRing() {
    const ring = this.focusRing;
    const element = this.focused;
    if (!ring || !element || !this.usingPad || !element.isConnected) {
      if (ring) ring.hidden = true;
      return;
    }
    const rect = element.getBoundingClientRect();
    let left = rect.left;
    let top = rect.top;
    let right = rect.right;
    let bottom = rect.bottom;
    for (let node = element.parentElement; node && node !== document.body; node = node.parentElement) {
      if (node.scrollHeight <= node.clientHeight + 2 && node.scrollWidth <= node.clientWidth + 2) continue;
      const style = getComputedStyle(node);
      if (!/(auto|scroll|hidden)/.test(style.overflowY + style.overflowX)) continue;
      const box = node.getBoundingClientRect();
      left = Math.max(left, box.left);
      top = Math.max(top, box.top);
      right = Math.min(right, box.right);
      bottom = Math.min(bottom, box.bottom);
    }
    if (right - left < 4 || bottom - top < 4) {
      ring.hidden = true;
      return;
    }
    const pad = 3; // ボタンの少し外側を囲む
    // 出した直後は動かさずにその場へ置く（左上から飛んでこないように）
    const appearing = ring.hidden;
    ring.style.transition = appearing ? 'none' : '';
    ring.hidden = false;
    // 見た目の px を UI の px に（ページの拡大を打ち消しているとき、src/ui/viewScale.js）
    ring.style.transform = `translate(${toUi(left) - pad}px, ${toUi(top) - pad}px)`;
    ring.style.width = `${toUi(right - left) + pad * 2}px`;
    ring.style.height = `${toUi(bottom - top) + pad * 2}px`;
  }

  setFocus(element, list) {
    if (this.focused === element) return;
    this.clearFocus();
    this.focused = element;
    this.focusIndex = list.indexOf(element);
    this.focusKey = keyOf(element);
    element.classList.add('pad-focus');
    try {
      element.focus({ preventScroll: true });
    } catch { /* 何もしない */ }
    element.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    this.game.panels?.itemPopup.show(element);
  }

  handleUi(scope) {
    const { left, right, pressed, deltaSeconds } = this.state;
    const game = this.game;
    const list = this.focusables(scope);
    // 画面が作り直されたら、同じ物（無ければ同じ順番の物）を選び直す
    if (!this.focused || !this.focused.isConnected || !list.includes(this.focused)) {
      const previous = this.focused;
      this.focused = null;
      if (list.length) {
        const sameKey = previous && list.find((element) => keyOf(element) === this.focusKey);
        const fallback = previous ? list[Math.min(this.focusIndex, list.length - 1)] : list.find((element) => !isCloseButton(element) && element.tagName !== 'CANVAS') ?? list[0];
        if (this.usingPad) this.setFocus(sameKey ?? fallback, list);
      }
    }

    const dir = this.navDirection(left);
    if (dir && this.focused) {
      const element = this.focused;
      const handled = this.adjustValue(element, dir);
      if (!handled) {
        const next = spatialNext(element, list, dir);
        if (next) {
          this.setFocus(next, list);
        }
      }
    } else if (dir && list.length && this.usingPad) {
      this.setFocus(list[0], list);
    }
    const isPanel = scope === game.panels.panel;
    const mapView = isPanel && game.panels.current?.kind === 'map' ? game.panels.mapView : null;
    if (scope.classList.contains('fps-editor__bar')) {
      // UI配置の調整: 右スティックで選んでいるUIを動かす
      if (right.x || right.y) game.touch?.nudgeSelected?.(right.x * deltaSeconds * 0.35, right.y * deltaSeconds * 0.35);
    } else if (mapView) {
      // マップ: 右スティックで動かす・LT/RT で縮尺・X で真ん中に目印
      if (right.x || right.y) mapView.padPan(right.x, right.y, deltaSeconds);
      if (pressed(PAD.LT)) mapView.zoom(1);
      if (pressed(PAD.RT)) mapView.zoom(-1);
      if (pressed(PAD.X)) mapView.markCenter();
    } else if (right.y) {
      const scroller = scrollParent(this.focused ?? scope, scope);
      scroller?.scrollBy(0, right.y * 900 * deltaSeconds);
    }

    // 作業台: X（または RT）を押している間だけ製作（長押し）。短く押すと連続製作の切り替え
    const bench = game.panels.benchCraft;
    if (bench && scope === game.panels.panel) {
      const held = this.state.down[PAD.X] || this.state.down[PAD.RT];
      if (held && !this.benchHeld) bench.pressStart();
      if (!held && this.benchHeld) bench.pressEnd();
      this.benchHeld = Boolean(held);
    } else this.benchHeld = false;

    if (pressed(PAD.A) && this.focused) {
      const element = this.focused;
      const fromMenu = this.menuFocus;
      if (element.matches('input[type="text"], input:not([type]), textarea, input[type="number"]')) element.focus();
      else element.click();
      if (fromMenu) this.menuFocus = false;
    }
    if (pressed(PAD.B) || pressed(PAD.MENU)) {
      if (!isPanel && !this.menuFocus) this.closeModal(scope);
      else if (this.menuFocus && !game.panels.isOpen) this.menuFocus = false;
      else if (game.panels.isOpen) game.panels.close();
    }
    if (isPanel && this.actionPressed('inventory') && game.panels.current?.kind === 'inventory') game.panels.close();
    if (pressed(PAD.LB) || pressed(PAD.RB)) {
      const tabs = [...scope.querySelectorAll('[role="tab"]')].filter((tab) => tab.getClientRects().length);
      if (tabs.length > 1) {
        const index = Math.max(0, tabs.findIndex((tab) => tab.getAttribute('aria-selected') === 'true' || tab.classList.contains('is-active')));
        tabs[(index + (pressed(PAD.RB) ? 1 : -1) + tabs.length) % tabs.length].click();
        this.focused = null;
      }
    }
  }

  /** 十字キー・左スティックの向き（押しっぱなしで繰り返す） */
  navDirection(left) {
    const { down, deltaSeconds } = this.state;
    let dir = null;
    if (down[PAD.UP]) dir = 'up';
    else if (down[PAD.DOWN]) dir = 'down';
    else if (down[PAD.LEFT]) dir = 'left';
    else if (down[PAD.RIGHT]) dir = 'right';
    else if (Math.hypot(left.x, left.y) > 0.5) dir = Math.abs(left.x) > Math.abs(left.y) ? (left.x > 0 ? 'right' : 'left') : (left.y > 0 ? 'down' : 'up');
    if (!dir) {
      this.nav.dir = null;
      return null;
    }
    if (dir !== this.nav.dir) {
      this.nav = { dir, timer: NAV_DELAY };
      return dir;
    }
    this.nav.timer -= deltaSeconds;
    if (this.nav.timer > 0) return null;
    this.nav.timer = NAV_REPEAT;
    return dir;
  }

  /** スライダー・選択肢は左右で値を変える */
  adjustValue(element, dir) {
    if (dir !== 'left' && dir !== 'right') return false;
    const step = dir === 'right' ? 1 : -1;
    if (element.matches('input[type="range"]')) {
      if (step > 0) element.stepUp();
      else element.stepDown();
    } else if (element.tagName === 'SELECT') {
      const count = element.options.length;
      if (!count) return false;
      element.selectedIndex = Math.min(count - 1, Math.max(0, element.selectedIndex + step));
    } else return false;
    element.dispatchEvent(new Event('input', { bubbles: true }));
    element.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  }
}

function keyOf(element) {
  // 出し入れの枠は選ぶと見た目（クラス・個数）が変わるので、枠の名前で同じ枠とみなす
  if (element.dataset?.xfer) return `xfer|${element.dataset.xfer}`;
  return `${element.tagName}|${element.className.replace(/\bpad-focus\b/, '').trim()}|${element.getAttribute('aria-label') ?? ''}|${element.textContent.trim().slice(0, 40)}`;
}

function isCloseButton(element) {
  return element.getAttribute('aria-label') === '閉じる';
}

/** 向きの先にある一番近い要素（主方向の距離＋横ずれを重く見る） */
function spatialNext(current, list, dir) {
  const from = current.getBoundingClientRect();
  const fx = from.left + from.width / 2;
  const fy = from.top + from.height / 2;
  let best = null;
  let bestScore = Infinity;
  for (const element of list) {
    if (element === current) continue;
    const r = element.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    let primary;
    let secondary;
    if (dir === 'right') { primary = r.left - from.right; secondary = Math.max(0, Math.max(r.top - from.bottom, from.top - r.bottom)); if (cx <= fx + 1) continue; }
    else if (dir === 'left') { primary = from.left - r.right; secondary = Math.max(0, Math.max(r.top - from.bottom, from.top - r.bottom)); if (cx >= fx - 1) continue; }
    else if (dir === 'down') { primary = r.top - from.bottom; secondary = Math.max(0, Math.max(r.left - from.right, from.left - r.right)); if (cy <= fy + 1) continue; }
    else { primary = from.top - r.bottom; secondary = Math.max(0, Math.max(r.left - from.right, from.left - r.right)); if (cy >= fy - 1) continue; }
    const centerOffset = dir === 'left' || dir === 'right' ? Math.abs(cy - fy) : Math.abs(cx - fx);
    const score = Math.max(primary, -8) + secondary * 3 + centerOffset * 0.25;
    if (score < bestScore) {
      bestScore = score;
      best = element;
    }
  }
  return best;
}

function scrollParent(element, scope) {
  for (let node = element; node && node !== document.body; node = node.parentElement) {
    if (node.scrollHeight > node.clientHeight + 2) {
      const overflow = getComputedStyle(node).overflowY;
      if (overflow === 'auto' || overflow === 'scroll') return node;
    }
    if (node === scope.parentElement) break;
  }
  return scope;
}
