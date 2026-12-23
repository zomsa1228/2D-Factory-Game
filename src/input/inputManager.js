/**
 * inputManager.js
 * キーボード・マウス・タッチの入力をまとめ、「行動（アクション）」として扱う。
 * ゲーム側はキーの種類を気にせず、アクション名で入力を参照する。
 *
 * PCの基本操作（仕様8）:
 *   WASD 移動 / Shift ダッシュ / C スライディング / Space ジャンプ
 *   割り当ては gameSettings.js（DEFAULT_KEYS）。オプションで変えられるので、案内の文は inputGuide.js を通して書く
 *   マウスホイール カメラ距離（ホットバーは1〜9）
 * スマートフォン: 仮想ジョイスティックと画面ボタン（touchControls.js）からこのクラスに入力を送る。
 * コントローラー（Xbox 系）: gamepad.js が毎フレーム padHeld / padMove と押されたアクションを書き込む。
 */

import { DEFAULT_KEYS, FIXED_KEYS } from '../systems/gameSettings.js';

/** 初期の割り当て。オプション画面で変えたものは setKeyBindings で差し替える（gameSettings.js） */
const KEY_BINDINGS = { ...DEFAULT_KEYS, ...FIXED_KEYS };

/** スティックの向きがこの角度（度、仮値）より小さくずれていたら、まっすぐ進みたい入力とみなす */
const STRAIGHT_DEGREES = 10;

/**
 * 上下左右からの小さな角度のずれを無視する（#741）。コントローラーとスマホのスティックで同じに効く。
 * 残りの角度は 45° までなめらかに割り当て直すので、斜めにも今までどおり進める（キーボードの8方向は変わらない）
 */
export function straightenMove({ x, y }) {
  const length = Math.hypot(x, y);
  if (length < 1e-6) return { x, y };
  const angle = Math.atan2(y, x);
  const quarter = Math.PI / 2;
  const axis = Math.round(angle / quarter) * quarter;
  const off = angle - axis;
  const dead = (STRAIGHT_DEGREES * Math.PI) / 180;
  const half = quarter / 2;
  const kept = Math.abs(off) <= dead ? 0 : (Math.sign(off) * (Math.abs(off) - dead) * half) / (half - dead);
  return { x: Math.cos(axis + kept) * length, y: Math.sin(axis + kept) * length };
}

export class InputManager {
  constructor(canvas, bindings = KEY_BINDINGS) {
    this.canvas = canvas;
    /** オプション画面でキーを待っている間の受け取り先（押されたキーはゲームに渡さない） */
    this.keyCapture = null;
    this.heldKeys = new Set();
    this.pressedActions = new Set();
    this.heldTouchActions = new Set();
    this.joystick = { x: 0, y: 0 };
    /** コントローラーで押している行動と、左スティック（gamepad.js が毎フレーム書き込む） */
    this.padHeld = new Set();
    this.padMove = { x: 0, y: 0 };
    this.wheelDelta = 0;
    /** カメラ距離の変更量（Ctrl+ホイール・ピンチ）。1より大きいと遠ざかる倍率 */
    this.zoomScale = 1;
    /** 2本指でピンチ中か。ピンチ中と、ピンチした操作の指を離すまでは true */
    this.pinching = false;
    this.touchPoints = new Map();
    this.pinchDistance = 0;
    /** 2本指の真ん中（px）。start はピンチを始めた所、slide は前に読んでから動いた量（建築中の移動。#744） */
    this.pinchCenter = null;
    this.pinchStart = null;
    this.slideDelta = { x: 0, y: 0 };
    this.digitPressed = null;

    /** キャンバス上のポインター操作のリスナー */
    this.pointerHandlers = { down: [], move: [], up: [] };
    this.pointerPosition = { x: 0, y: 0, inside: false };

    this.setKeyBindings(bindings);

    this.bindKeyboard();
    this.bindPointer();
    InputManager.blockPageZoom();
  }

  /** キーの割り当てを差し替える（{ 行動: [KeyboardEvent.code, ...] }） */
  setKeyBindings(bindings) {
    this.keyBindings = bindings;
    // 1つのキーが場面の違う複数の操作に割り当てられることがある（R = 探索のリロード / 建築の回転、V = ソナー / 上下の方式）。
    // 押したら全部の操作を「押された」にして、各場面が自分の操作だけを見る
    this.keyToAction = new Map();
    for (const [action, keys] of Object.entries(bindings)) {
      for (const key of keys) {
        if (!this.keyToAction.has(key)) this.keyToAction.set(key, []);
        if (!this.keyToAction.get(key).includes(action)) this.keyToAction.get(key).push(action);
      }
    }
  }

  isTypingInForm(event) {
    const tag = event.target?.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
  }

  bindKeyboard() {
    window.addEventListener('keydown', (event) => {
      if (this.keyCapture) {
        event.preventDefault();
        if (!event.repeat) this.keyCapture(event);
        return;
      }
      if (this.isTypingInForm(event)) return;
      const actions = this.keyToAction.get(event.code);
      if (actions || event.code === 'Tab' || event.code === 'Space') event.preventDefault();
      if (!event.repeat && actions) for (const action of actions) this.pressedActions.add(action);
      if (!event.repeat && /^Digit[0-9]$/.test(event.code)) this.digitPressed = Number(event.code.slice(5)); // 0 = しまう（素手）
      this.heldKeys.add(event.code);
    });
    window.addEventListener('keyup', (event) => {
      this.heldKeys.delete(event.code);
    });
    // フォーカスが外れたらキー押しっぱなし状態を解除
    window.addEventListener('blur', () => this.heldKeys.clear());
  }

  bindPointer() {
    const canvas = this.canvas;
    const position = (event) => {
      const rect = canvas.getBoundingClientRect();
      // カーソルを固定している間（一人称）はカーソルが画面の中央にある扱い（clientX は固定した時のまま変わらない）
      if (document.pointerLockElement === canvas) return { x: rect.width / 2, y: rect.height / 2 };
      return { x: event.clientX - rect.left, y: event.clientY - rect.top };
    };
    // ピンチ（2本指の距離の変化）でカメラ距離を変える
    const touchDistance = () => {
      const [a, b] = [...this.touchPoints.values()];
      return Math.hypot(a.x - b.x, a.y - b.y);
    };
    const touchCenter = () => {
      const [a, b] = [...this.touchPoints.values()];
      return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    };
    canvas.addEventListener('pointerdown', (event) => {
      if (event.pointerType === 'touch') {
        this.touchPoints.set(event.pointerId, position(event));
        if (this.touchPoints.size === 2) {
          this.pinching = true;
          this.pinchDistance = touchDistance();
          this.pinchCenter = touchCenter();
          this.pinchStart = this.pinchCenter;
          this.slideDelta = { x: 0, y: 0 };
        }
      }
    }, { capture: true });
    canvas.addEventListener('pointermove', (event) => {
      if (event.pointerType !== 'touch' || !this.touchPoints.has(event.pointerId)) return;
      this.touchPoints.set(event.pointerId, position(event));
      if (this.touchPoints.size === 2) {
        const distance = touchDistance();
        if (this.pinchDistance > 0 && distance > 0) this.zoomScale *= this.pinchDistance / distance;
        this.pinchDistance = distance;
        const center = touchCenter();
        if (this.pinchCenter) {
          this.slideDelta.x += center.x - this.pinchCenter.x;
          this.slideDelta.y += center.y - this.pinchCenter.y;
        }
        this.pinchCenter = center;
      }
    }, { capture: true });
    const releaseTouch = (event) => {
      if (!this.touchPoints.delete(event.pointerId)) return;
      this.pinchDistance = 0;
      this.pinchCenter = null;
      this.pinchStart = null;
      // すべての指を離したら、ピンチの操作が終わる（タップとして扱わない）
      if (this.touchPoints.size === 0) setTimeout(() => { this.pinching = false; }, 0);
    };
    canvas.addEventListener('pointerup', releaseTouch);
    canvas.addEventListener('pointercancel', releaseTouch);

    canvas.addEventListener('pointerdown', (event) => {
      const point = position(event);
      this.pointerPosition = { ...point, inside: true };
      this.pointerHandlers.down.forEach((handler) => handler(point, event));
    });
    canvas.addEventListener('pointermove', (event) => {
      const point = position(event);
      this.pointerPosition = { ...point, inside: true };
      this.pointerHandlers.move.forEach((handler) => handler(point, event));
    });
    canvas.addEventListener('pointerup', (event) => {
      const point = position(event);
      this.pointerHandlers.up.forEach((handler) => handler(point, event));
    });
    canvas.addEventListener('pointerleave', () => {
      this.pointerPosition.inside = false;
    });
    canvas.addEventListener('contextmenu', (event) => event.preventDefault());
    canvas.addEventListener(
      'wheel',
      (event) => {
        event.preventDefault();
        // Ctrl+ホイール（トラックパッドのピンチも含む）は倍率でカメラ距離。ホイールだけも段階的にカメラ距離
        if (event.ctrlKey) this.zoomScale *= Math.exp(Math.max(-60, Math.min(60, event.deltaY)) * 0.0025);
        else this.wheelDelta += Math.sign(event.deltaY);
      },
      { passive: false },
    );
  }

  /** ブラウザ自体の拡大（Ctrl+ホイール・ピンチ）を止める。ゲーム画面の外（UIの上）でも効かせる */
  static blockPageZoom() {
    window.addEventListener('wheel', (event) => {
      if (event.ctrlKey) event.preventDefault();
    }, { passive: false });
    for (const type of ['gesturestart', 'gesturechange', 'gestureend']) {
      document.addEventListener(type, (event) => event.preventDefault(), { passive: false });
    }
    document.addEventListener('touchmove', (event) => {
      if (event.touches.length > 1) event.preventDefault();
    }, { passive: false });
  }

  consumeZoomScale() {
    const scale = this.zoomScale;
    this.zoomScale = 1;
    return scale;
  }

  /** 2本指のスライドで動いた量（px）。読んだら 0 に戻る */
  consumeTwoFingerSlide() {
    const delta = this.slideDelta;
    this.slideDelta = { x: 0, y: 0 };
    return delta;
  }

  /** 2本指を置いた所からのずれをスティックとして読む（x=右、y=上、長さは最大1）。2本指でなければ null */
  twoFingerStick(radius = 60, deadZone = 0.15) {
    if (!this.pinchCenter || !this.pinchStart) return null;
    const x = (this.pinchCenter.x - this.pinchStart.x) / radius;
    const y = -(this.pinchCenter.y - this.pinchStart.y) / radius;
    const length = Math.hypot(x, y);
    if (length < deadZone) return { x: 0, y: 0 };
    return length > 1 ? { x: x / length, y: y / length } : { x, y };
  }

  onPointer(type, handler) {
    this.pointerHandlers[type].push(handler);
  }

  /* ---------- 画面ボタン（タッチ）からの入力 ---------- */
  pressTouchAction(action) {
    this.pressedActions.add(action);
  }

  setTouchHeld(action, isHeld) {
    if (isHeld) this.heldTouchActions.add(action);
    else this.heldTouchActions.delete(action);
  }

  setJoystick(x, y) {
    this.joystick.x = x;
    this.joystick.y = y;
  }

  /* ---------- ゲーム側からの参照 ---------- */
  isHeld(action, { ignoreControl = false } = {}) {
    if (this.heldTouchActions.has(action) || this.padHeld.has(action)) return true;
    return (this.keyBindings[action] ?? []).some((key) => this.heldKeys.has(key) && !(ignoreControl && key.startsWith('Control')));
  }

  /** このフレームで押されたか（1フレームに1回だけ true） */
  wasPressed(action) {
    return this.pressedActions.has(action);
  }

  /** 移動入力（画面基準）。x=右、y=上。長さは最大1 */
  moveVector() {
    let x = 0;
    let y = 0;
    if (this.isHeld('moveUp')) y += 1;
    if (this.isHeld('moveDown')) y -= 1;
    if (this.isHeld('moveLeft')) x -= 1;
    if (this.isHeld('moveRight')) x += 1;
    x += this.joystick.x;
    y += this.joystick.y + this.padMove.y;
    x += this.padMove.x;
    const length = Math.hypot(x, y);
    if (length > 1) {
      x /= length;
      y /= length;
    }
    return { x, y };
  }

  consumeWheel() {
    const delta = this.wheelDelta;
    this.wheelDelta = 0;
    return delta;
  }

  consumeDigit() {
    const digit = this.digitPressed;
    this.digitPressed = null;
    return digit;
  }

  /** フレームの最後に呼ぶ */
  endFrame() {
    this.pressedActions.clear();
  }
}
