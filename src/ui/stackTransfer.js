/**
 * stackTransfer.js
 * 倉庫・設備・乗り物と持ち物のあいだで、アイテムをスタック（枠）単位で動かす（2026-12-05 ユーザー指定）。
 *
 * - 枠のアイコンをドラッグ＆ドロップで動かす（マウス・タッチ）。タッチは枠を少し長押ししてから動かす
 *   （すぐ指を動かしたときは画面のスクロール）。
 * - 押して選ぶ → 別の枠を押す、でも動かせる（コントローラーは A で選んで A で置く）。
 * - スタック分割: 選んでいる間は下の帯で動かす数を決める（1個・半分・全部・±・数字）。
 *   PC は右クリックで半分を選ぶ、右ボタンのドラッグで半分を運ぶ。Shift＋クリックかダブルクリックで反対側へ全部送る。
 * - 枠は「端点」（endpoint）として登録する。端点は get / space / put / take を持つ。
 *   同じ group（例: 持ち物どうし）は並べ替え・分割、違う group は入るだけ移す。
 * - 「入れる」「取り出す」ボタン（deposit・withdraw・takeAll）も同じ端点を通す。動いた物は report でまとめて、
 *   音・品物が飛ぶ演出・入りきらなかったときの通知を出す（仕様 #685・#706）。
 */
import { el, itemIcon } from './dom.js';
import { toUi } from './viewScale.js';

const DRAG_START_PX = 6;
const TOUCH_HOLD_MS = 220;
const FLY_MS = 420;
const FLY_MAX = 6; // 一度に飛ばす数（種類）

export class StackTransfer {
  /**
   * @param {object} panels Panels（render・game を使う）
   */
  constructor(panels) {
    this.panels = panels;
    this.game = panels.game;
    /** @type {Map<string, object>} key → 端点（描くたびに登録し直す） */
    this.endpoints = new Map();
    /** 選んでいる枠 { key, amount } */
    this.pick = null;
    /** ドラッグ中 { key, amount, ghost } */
    this.drag = null;
    this.press = null;
    /** まだ知らせていない、動いた物（report で音と演出にする） */
    this.moved = [];
    this.onMove = (event) => this.pointerMove(event);
    this.onUp = (event) => this.pointerUp(event);
    this.onTouchMove = (event) => {
      if (this.drag || this.press?.holdReady) event.preventDefault();
    };
    window.addEventListener('keydown', (event) => this.numberKey(event));
    window.addEventListener('pointermove', this.onMove);
    window.addEventListener('pointerup', this.onUp);
    window.addEventListener('pointercancel', (event) => this.cancelPress(event));
    document.addEventListener('touchmove', this.onTouchMove, { passive: false });
  }

  get dragging() {
    return Boolean(this.drag);
  }

  /** 描き直しの前に呼ぶ */
  begin() {
    this.endpoints.clear();
  }

  /** 描き直しの後: 選んでいた枠が消えていたら選択を外す */
  finish() {
    if (this.pick) {
      const stack = this.endpoints.get(this.pick.key)?.get();
      if (!stack) this.pick = null;
      else this.pick.amount = Math.max(1, Math.min(this.pick.amount, stack.amount));
    }
  }

  /** 外の入れ物（持ち物以外）が登録されているか */
  hasExternal() {
    for (const endpoint of this.endpoints.values()) if (endpoint.group !== 'inv') return true;
    return false;
  }

  register(key, endpoint) {
    this.endpoints.set(key, endpoint);
    return key;
  }

  /**
   * 枠のボタンを作る
   * @param {string} key
   * @param {object} endpoint
   * @param {{ placeholder?: string, text?: string, label?: string, className?: string }} options
   */
  slot(key, endpoint, options = {}) {
    this.register(key, endpoint);
    const data = this.game.data;
    const stack = endpoint.get();
    const picked = this.pick?.key === key;
    const dropHint = this.pick && !picked && this.canReceive(this.pick.key, key);
    const name = stack ? data.itemName(stack.item) : '';
    const label = options.label ?? (stack ? `${name} ${stack.amount}個` : `空き枠`);
    const button = el('button', {
      class: `slot xfer-slot${stack ? '' : ' slot--empty'}${picked ? ' is-picked' : ''}${dropHint ? ' is-drop' : ''}${options.className ? ` ${options.className}` : ''}`,
      type: 'button',
      'aria-label': label,
      title: stack ? `${name} ×${stack.amount}` : options.title ?? '',
      dataset: { xfer: key },
      oncontextmenu: (event) => event.preventDefault(),
      onpointerdown: (event) => this.pointerDown(event, key),
      onclick: (event) => this.click(event, key),
    }, [
      stack ? itemIcon(data, stack.item) : options.placeholder ? itemIcon(data, options.placeholder) : null,
      stack && options.named ? el('span', { class: 'slot__name', text: name }) : null,
      stack ? el('span', { class: 'slot__count', text: options.text ?? stack.amount }) : options.text ? el('span', { class: 'slot__count', text: options.text }) : null,
    ]);
    if (!stack && options.placeholder) button.classList.add('is-placeholder');
    return button;
  }

  /* ---------------- 操作 ---------------- */
  /** 持ち物の枠にカーソルを合わせて 1〜9: その番号のホットバーの枠と入れ替える（PC） */
  numberKey(event) {
    const digit = /^Digit([1-9])$/.exec(event.code)?.[1];
    if (!digit || event.repeat || this.drag || !this.panels.isOpen || event.target?.matches?.('input, textarea, select')) return;
    const key = this.panels.panel.querySelector('.xfer-slot:hover')?.dataset.xfer;
    if (!key?.startsWith('inv:')) return;
    this.pick = null;
    if (this.game.inventory.swap(Number(key.slice(4)), digit - 1)) this.game.audio?.play('click');
    this.panels.render();
  }

  click(event, key) {
    if (this.suppressClick) {
      this.suppressClick = false;
      return;
    }
    // Shift＋クリック、またはダブルクリック（1回目で選んで描き直すので detail で見分ける）
    const now = performance.now();
    const double = this.lastClick && this.lastClick.key === key && now - this.lastClick.time < 400;
    this.lastClick = double ? null : { key, time: now };
    if (event.shiftKey || (double && (!this.pick || this.pick.key === key))) {
      this.quickMove(key);
      return;
    }
    const endpoint = this.endpoints.get(key);
    if (!this.pick) {
      const stack = endpoint?.get();
      if (stack && endpoint.take) this.pick = { key, amount: stack.amount };
      this.panels.render();
      return;
    }
    if (this.pick.key === key) {
      this.pick = null;
      this.panels.render();
      return;
    }
    const { key: from, amount } = this.pick;
    this.pick = null;
    this.transfer(from, key, amount);
    this.report();
  }

  pointerDown(event, key) {
    if (event.button !== 0 && event.button !== 2) return;
    // ダブルクリック（タップ）: 1回目のクリックで描き直すため、2回目は押した瞬間に見分ける
    if (event.button === 0 && this.lastClick && this.lastClick.key === key && performance.now() - this.lastClick.time < 400 && (!this.pick || this.pick.key === key)) {
      this.lastClick = null;
      this.suppressClick = true;
      setTimeout(() => { this.suppressClick = false; }, 450);
      this.quickMove(key);
      return;
    }
    const stack = this.endpoints.get(key)?.get();
    if (event.button === 2) {
      // 右クリック: 半分を選ぶ（選択中に別の枠で右クリックしたら1個だけ置く）
      event.preventDefault();
      if (this.pick && this.pick.key !== key) {
        this.transfer(this.pick.key, key, 1);
        this.report();
        return;
      }
      if (stack && this.endpoints.get(key).take) {
        this.press = { key, x: event.clientX, y: event.clientY, sx: event.clientX, sy: event.clientY, id: event.pointerId, half: true, touch: false, started: performance.now() };
        this.pick = { key, amount: Math.max(1, Math.ceil(stack.amount / 2)) };
        this.panels.render();
      }
      return;
    }
    if (!stack || !this.endpoints.get(key).take) return;
    const touch = event.pointerType === 'touch' || event.pointerType === 'pen';
    this.press = { key, x: event.clientX, y: event.clientY, sx: event.clientX, sy: event.clientY, id: event.pointerId, half: false, touch, started: performance.now(), holdReady: false };
    if (touch) {
      clearTimeout(this.holdTimer);
      this.holdTimer = setTimeout(() => {
        if (!this.press || this.press.key !== key) return;
        this.press.holdReady = true;
        navigator.vibrate?.(12);
        this.startDrag(this.press.x, this.press.y);
      }, TOUCH_HOLD_MS);
    }
  }

  pointerMove(event) {
    if (this.drag) {
      if (event.pointerId !== this.drag.id) return;
      this.drag.x = event.clientX;
      this.drag.y = event.clientY;
      this.moveGhost(event.clientX, event.clientY);
      this.highlight(event.clientX, event.clientY);
      return;
    }
    const press = this.press;
    if (!press || event.pointerId !== press.id) return;
    press.x = event.clientX;
    press.y = event.clientY;
    const moved = Math.hypot(event.clientX - press.sx, event.clientY - press.sy);
    if (press.touch) {
      // 長押しの前に指が動いたらスクロールとみなす
      if (!press.holdReady && moved > 10) this.cancelPress();
      return;
    }
    if (moved > DRAG_START_PX) this.startDrag(event.clientX, event.clientY);
  }

  startDrag(x, y) {
    const press = this.press;
    if (!press) return;
    const endpoint = this.endpoints.get(press.key);
    const stack = endpoint?.get();
    if (!stack) return;
    const amount = this.pick?.key === press.key ? this.pick.amount : press.half ? Math.max(1, Math.ceil(stack.amount / 2)) : stack.amount;
    const ghost = el('div', { class: 'xfer-ghost', 'aria-hidden': 'true' }, [itemIcon(this.game.data, stack.item), el('span', { class: 'slot__count', text: amount })]);
    document.body.append(ghost);
    this.drag = { key: press.key, amount, ghost, id: press.id };
    document.body.classList.add('is-xfer-dragging');
    this.panels.panel.querySelector(`[data-xfer="${cssEscape(press.key)}"]`)?.classList.add('is-dragging');
    this.drag.x = x;
    this.drag.y = y;
    this.moveGhost(x, y);
    this.highlight(x, y);
    this.autoScroll();
  }

  /** ドラッグ中、画面の上下の端に近づいたらパネルをスクロールする（スマホで倉庫と持ち物が1画面に収まらないとき） */
  autoScroll() {
    const drag = this.drag;
    if (!drag) return;
    const panel = this.panels.panel;
    const rect = panel.getBoundingClientRect();
    const edge = Math.min(56, rect.height / 4);
    let dy = 0;
    if (drag.y < rect.top + edge) dy = -Math.ceil((rect.top + edge - drag.y) / 4);
    else if (drag.y > rect.bottom - edge) dy = Math.ceil((drag.y - (rect.bottom - edge)) / 4);
    if (dy) {
      panel.scrollTop += dy;
      this.highlight(drag.x, drag.y);
    }
    requestAnimationFrame(() => this.autoScroll());
  }

  moveGhost(x, y) {
    if (!this.drag) return;
    this.drag.ghost.style.transform = `translate(${toUi(x)}px, ${toUi(y)}px)`;
  }

  targetAt(x, y) {
    const element = document.elementFromPoint(x, y)?.closest('[data-xfer]');
    return element && this.panels.panel.contains(element) ? element : null;
  }

  highlight(x, y) {
    const target = this.targetAt(x, y);
    for (const element of this.panels.panel.querySelectorAll('.xfer-slot.is-over')) if (element !== target) element.classList.remove('is-over');
    if (target && target.dataset.xfer !== this.drag.key) target.classList.add('is-over');
  }

  pointerUp(event) {
    clearTimeout(this.holdTimer);
    if (this.drag) {
      if (event.pointerId !== this.drag.id) return;
      const target = this.targetAt(event.clientX, event.clientY);
      const { key, amount } = this.drag;
      this.endDrag();
      this.suppressClick = true;
      setTimeout(() => { this.suppressClick = false; }, 0);
      if (target && target.dataset.xfer !== key) {
        this.pick = null;
        this.transfer(key, target.dataset.xfer, amount, { dragged: true });
      }
      this.press = null;
      this.report();
      return;
    }
    if (this.press && event.pointerId === this.press.id) {
      // 右クリックで半分を選んだときは、続く click を起こさない
      if (this.press.half) this.suppressClick = false;
      this.press = null;
    }
  }

  cancelPress() {
    clearTimeout(this.holdTimer);
    if (this.drag) {
      this.endDrag();
      this.panels.render();
    }
    this.press = null;
  }

  endDrag() {
    this.drag?.ghost.remove();
    this.drag = null;
    document.body.classList.remove('is-xfer-dragging');
    for (const element of this.panels.panel.querySelectorAll('.is-over, .is-dragging')) element.classList.remove('is-over', 'is-dragging');
    if (this.panels.pendingRender) this.panels.refresh();
  }

  /** 反対側（持ち物 ↔ 開いている入れ物）へ全部送る */
  quickMove(key) {
    const source = this.endpoints.get(key);
    const stack = source?.get();
    if (!stack || !source.take) return;
    const targets = [...this.endpoints.entries()].filter(([, endpoint]) => endpoint.group !== source.group && endpoint.put && (endpoint.quick ?? true));
    // 入れ物どうしで複数あるときは、持ち物へ戻すか、受け取れる最初の入れ物へ
    let left = stack.amount;
    const tried = new Set();
    let delivered = false; // 納品の枠が並んでいるときは、最初に受け取った1つだけに入れる
    for (const [targetKey, endpoint] of targets) {
      if (left <= 0) break;
      if (tried.has(endpoint.group) && endpoint.groupWide) continue;
      if (endpoint.delivery && delivered) continue;
      if (endpoint.space(stack.item) <= 0) continue;
      tried.add(endpoint.group);
      const count = this.transfer(key, targetKey, left, { quiet: true, anywhere: true });
      if (count > 0 && endpoint.delivery) delivered = true;
      left -= count;
    }
    if (left === stack.amount) this.game.hud.toast(source.group === 'inv' ? '入れられる場所がありません' : '持ち物がいっぱいです', 'warn');
    else if (left > 0) this.game.hud.toast(`${stack.amount - left}個だけ移しました（残り ${left}個は入りません）`, 'warn');
    this.pick = null;
    this.report();
  }

  canReceive(fromKey, toKey) {
    const source = this.endpoints.get(fromKey);
    const target = this.endpoints.get(toKey);
    const stack = source?.get();
    if (!stack || !target) return false;
    if (source.group === target.group) return Boolean(target.reorder);
    return Boolean(target.put) && target.space(stack.item) > 0;
  }

  /**
   * from の枠から to の枠へ amount 個動かす。動かした数を返す（音と演出は、続けて report を呼んで出す）
   */
  transfer(fromKey, toKey, amount, { quiet = false, dragged = false, anywhere = false } = {}) {
    const source = this.endpoints.get(fromKey);
    const target = this.endpoints.get(toKey);
    const stack = source?.get();
    if (!stack || !target || fromKey === toKey) return 0;
    const want = Math.max(1, Math.min(amount, stack.amount));
    // 同じ入れ物の中: 持ち物は並べ替え・分割、倉庫（種類ごとの合計で持つ）は何もしない
    if (source.group === target.group) {
      if (!target.reorder) return 0;
      const moved = target.reorder(source, want);
      if (!moved && !quiet) this.game.hud.toast('違うアイテムの枠には分けて置けません', 'warn');
      return moved;
    }
    if (!target.put) {
      if (!quiet) this.game.hud.toast('ここには入れられません', 'warn');
      return 0;
    }
    const room = Math.min(want, target.space(stack.item));
    if (room <= 0) {
      if (!quiet) this.game.hud.toast(target.fullReason?.(stack.item) ?? 'これ以上入りません', 'warn');
      return 0;
    }
    const from = dragged ? null : this.centerOf(fromKey);
    const to = this.centerOf(toKey);
    const removed = source.take(stack.item, room);
    const accepted = removed > 0 ? ((anywhere && target.putAnywhere) || target.put)(stack.item, removed) : 0;
    if (accepted < removed) source.put?.(stack.item, removed - accepted);
    if (accepted > 0) {
      this.moved.push({ item: stack.item, amount: accepted, from, to, toKey, into: target.group !== 'inv' });
      source.afterTake?.();
    }
    // 1個しか入らない枠（銃・アタッチメント）は、余りが戻るのが当たり前なので知らせない
    if (accepted < want && !quiet && accepted > 0 && !target.single) this.game.hud.toast(`${accepted}個だけ入りました`, 'warn');
    return accepted;
  }

  /* ---------------- 「入れる」「取り出す」ボタン ---------------- */
  /**
   * 持ち物から端点へ入れる
   * @param {Array<{ key: string, item: string, amount?: number }>} list 入れる先と品物。amount を省くと入るだけ
   * @returns {number} 入れた数
   */
  deposit(list) {
    const { inventory, hud } = this.game;
    let total = 0;
    let reason = null;
    // 1つ入れるたびに画面が作り直されて端点が入れ替わるので、先に集めておく
    const targets = list.map((entry) => ({ ...entry, endpoint: this.endpoints.get(entry.key) }));
    for (const { key, item, amount = Infinity, endpoint } of targets) {
      const want = Math.min(amount, inventory.count(item));
      if (!endpoint?.put || want <= 0) continue;
      const room = Math.min(want, endpoint.space(item));
      if (room <= 0) {
        reason ??= endpoint.fullReason?.(item) ?? 'これ以上入りません';
        continue;
      }
      const from = this.centerOf(this.inventoryKeyOf(item));
      const to = this.centerOf(key);
      const removed = inventory.remove(item, room);
      const accepted = endpoint.put(item, removed);
      if (accepted < removed) inventory.add(item, removed - accepted);
      if (accepted > 0) this.moved.push({ item, amount: accepted, from, to, toKey: key, into: true });
      total += accepted;
    }
    if (!total) hud.toast(reason ?? '入れられる物を持っていません', 'warn');
    this.report();
    return total;
  }

  /**
   * 端点の中身を持ち物へ取り出す。入りきらない分は残して知らせる
   * @param {string[]} keys 取り出す端点
   * @returns {number} 取り出した数
   */
  withdraw(keys) {
    const { inventory, hud } = this.game;
    // 箱は種類ごとの合計で持つので、同じ箱の同じ品物は1つにまとめてから取り出す
    const sources = new Map();
    for (const key of keys) {
      const endpoint = this.endpoints.get(key);
      const stack = endpoint?.take ? endpoint.get() : null;
      if (!stack) continue;
      const id = `${endpoint.group}|${stack.item}`;
      if (sources.has(id)) sources.get(id).amount += stack.amount;
      else sources.set(id, { key, endpoint, item: stack.item, amount: stack.amount });
    }
    let total = 0;
    let left = 0;
    const after = new Set();
    for (const { key, endpoint, item, amount } of sources.values()) {
      const room = Math.min(amount, inventory.spaceFor(item));
      const from = this.centerOf(key);
      const taken = room > 0 ? endpoint.take(item, room) : 0;
      const added = taken > 0 ? inventory.add(item, taken) : 0;
      if (added < taken) endpoint.put?.(item, taken - added);
      if (added > 0) {
        this.moved.push({ item, amount: added, from, to: null, toKey: null, into: false });
        if (endpoint.afterTake) after.add(endpoint.afterTake);
      }
      total += added;
      left += amount - added;
    }
    if (left > 0) hud.toast(total > 0 ? `持ち物がいっぱいで、${total}個だけ取り出しました（残り ${left}個）` : '持ち物がいっぱいです', 'warn');
    this.report();
    for (const action of after) action();
    return total;
  }

  /** 箱（group）の中身を全部取り出す */
  takeAll(group) {
    return this.withdraw([...this.endpoints].filter(([, endpoint]) => endpoint.group === group).map(([key]) => key));
  }

  /* ---------------- 動いた物の知らせ（音・演出） ---------------- */
  /** 溜めた「動いた物」を音と演出にして、画面を作り直す */
  report(extra = []) {
    const moves = new Map();
    for (const move of [...this.moved, ...extra]) {
      const id = `${move.into}|${move.item}`;
      if (moves.has(id)) moves.get(id).amount += move.amount;
      else moves.set(id, { ...move });
    }
    this.moved = [];
    if (this.panels.isOpen) this.panels.render();
    if (!moves.size) return;
    const list = [...moves.values()];
    this.game.audio?.play('pickup', { rate: list[0].into ? 0.9 : 1.15 });
    list.slice(0, FLY_MAX).forEach((move, index) => this.fly(move, index * 50));
  }

  /**
   * 品物が飛んでいく演出（落とし物を拾ったときと同じ、弧を描いて小さくなりながら吸い込まれる動き）。
   * 画面を開いている間は3Dのキャラが隠れるので、枠から枠へ飛ばす。
   * @param {{ item: string, amount: number, from: object|null, to?: object|null, toKey?: string|null, target?: () => Element|null }} move
   *   from が無い（ドラッグで運んだ）ときは、着いた枠を光らせるだけ
   */
  fly(move, delay = 0) {
    const target = () => move.target?.() ?? this.landingOf(move);
    const land = () => {
      const element = target();
      if (!element) return;
      element.classList.remove('is-landed');
      void element.offsetWidth;
      element.classList.add('is-landed');
    };
    const end = this.centerOfElement(target()) ?? move.to;
    if (!move.from || !end || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      land();
      return;
    }
    const node = el('div', { class: 'xfer-ghost xfer-fly', 'aria-hidden': 'true' }, [itemIcon(this.game.data, move.item), el('span', { class: 'slot__count', text: move.amount })]);
    document.body.append(node);
    const lift = Math.min(70, 24 + Math.hypot(end.x - move.from.x, end.y - move.from.y) * 0.2);
    const frames = Array.from({ length: 11 }, (_, index) => {
      const t = index / 10;
      const ease = t * t * (3 - 2 * t);
      const x = move.from.x + (end.x - move.from.x) * ease;
      const y = move.from.y + (end.y - move.from.y) * ease - Math.sin(t * Math.PI) * lift;
      return { transform: `translate(${toUi(x)}px, ${toUi(y)}px) scale(${1 - t * 0.5 + Math.sin(t * Math.PI) * 0.25})`, opacity: t > 0.9 ? 0.4 : 1 };
    });
    node.animate(frames, { duration: FLY_MS, delay, fill: 'both' }).finished.then(land, () => {}).finally(() => node.remove());
  }

  /** 動いた物が入った枠（箱は詰めて並ぶので、狙った枠と違う所に入ることがある） */
  landingOf({ item, toKey }) {
    if (!toKey) return this.elementOf(this.inventoryKeyOf(item));
    const holds = (endpoint) => endpoint?.get()?.item === item;
    const target = this.endpoints.get(toKey);
    if (!target || holds(target)) return this.elementOf(toKey);
    for (const [key, endpoint] of this.endpoints) if (endpoint.group === target.group && holds(endpoint)) return this.elementOf(key);
    return this.elementOf(toKey);
  }

  /** その品物が入っている持ち物の枠（無ければ null） */
  inventoryKeyOf(item) {
    const index = this.game.inventory.slots.findLastIndex((slot) => slot?.itemId === item); // 減るのは後ろの枠から
    return index < 0 ? null : `inv:${index}`;
  }

  elementOf(key) {
    return key ? this.panels.panel.querySelector(`[data-xfer="${cssEscape(key)}"]`) : null;
  }

  centerOf(key) {
    return this.centerOfElement(this.elementOf(key));
  }

  /** 要素の真ん中（画面の座標）。スクロールで隠れているときは、パネルの端に寄せる */
  centerOfElement(element) {
    if (!element) return null;
    const rect = element.getBoundingClientRect();
    const panel = this.panels.panel.getBoundingClientRect();
    if (!rect.width || !panel.width) return null;
    return {
      x: Math.min(panel.right - 12, Math.max(panel.left + 12, rect.left + rect.width / 2)),
      y: Math.min(panel.bottom - 12, Math.max(panel.top + 12, rect.top + rect.height / 2)),
    };
  }

  /* ---------------- 分割の帯 ---------------- */
  /** 選んでいる間だけ出す帯（動かす数を決める） */
  splitBar() {
    // 何も選んでいなくても同じ高さで出す（選んだときに枠の位置がずれないように）
    const stack = this.pick ? this.endpoints.get(this.pick.key)?.get() : null;
    const data = this.game.data;
    const max = stack?.amount ?? 1;
    const amount = stack ? this.pick.amount : 0;
    const set = (value) => {
      if (!this.pick) return;
      this.pick.amount = Math.max(1, Math.min(max, Math.round(value)));
      this.panels.render();
    };
    const off = !stack;
    const invIndex = stack && this.pick.key.startsWith('inv:') ? Number(this.pick.key.slice(4)) : null;
    const input = el('input', {
      class: 'input input--num xfer-split__num',
      type: 'number',
      min: 1,
      max,
      value: stack ? amount : '',
      disabled: off,
      inputmode: 'numeric',
      'aria-label': '動かす数',
      onchange: (event) => set(Number(event.target.value) || 1),
    });
    const button = (text, value, label) => el('button', { class: `btn btn--sm${stack && amount === value ? ' is-active' : ''}`, type: 'button', disabled: off, 'aria-label': label ?? text, onclick: () => set(value), text });
    return el('div', { class: `xfer-split${off ? ' is-idle' : ''}`, role: 'group', 'aria-label': 'スタック分割' }, [
      el('div', { class: 'xfer-split__head' }, [
        stack ? itemIcon(data, stack.item, 'sm') : el('span', { class: 'item-icon item-icon--sm item-icon--empty' }),
        el('span', { class: 'xfer-split__name', text: stack ? `${data.itemName(stack.item)} を ${amount} / ${max} 個選択中` : 'スタック分割: 枠を押して選ぶと、動かす数を決められます' }),
        el('button', { class: 'btn btn--sm', type: 'button', disabled: off, onclick: () => { this.pick = null; this.panels.render(); }, text: 'やめる' }),
      ]),
      el('div', { class: 'xfer-split__row' }, [
        button('1個', 1),
        button('半分', Math.max(1, Math.ceil(max / 2))),
        button('全部', max),
        el('button', { class: 'btn btn--sm', type: 'button', 'aria-label': '1個減らす', disabled: off || amount <= 1, onclick: () => set(amount - 1), text: '−' }),
        input,
        el('button', { class: 'btn btn--sm', type: 'button', 'aria-label': '1個増やす', disabled: off || amount >= max, onclick: () => set(amount + 1), text: '＋' }),
        // 半分に分ける（2026-12-15 ユーザー「アイテムは半分に分けるボタンで分ける」）: 持ち物の枠の半分を空き枠へ、押すだけで分ける
        invIndex !== null ? el('button', { class: 'btn btn--sm btn--primary xfer-split__half', type: 'button', disabled: max < 2 || !this.game.inventory.slots.includes(null), title: max < 2 ? '2個以上で分けられます' : !this.game.inventory.slots.includes(null) ? '空き枠がありません' : '半分を空き枠へ分けます', onclick: () => {
          const to = this.game.inventory.splitHalf(invIndex);
          if (to === null) return;
          this.pick = null;
          this.game.audio?.play('click');
          this.panels.render();
        }, text: '半分に分ける' }) : null,
      ]),
    ]);
  }
}

/* ---------------- 端点を作る道具 ---------------- */

/** 持ち物の枠 */
export function inventorySlot(game, index) {
  const inventory = game.inventory;
  return {
    group: 'inv',
    get: () => {
      const slot = inventory.slots[index];
      return slot ? { item: slot.itemId, amount: slot.amount } : null;
    },
    space: (item) => inventory.spaceFor(item),
    put: (item, amount) => inventory.putAt(index, item, amount),
    putAnywhere: (item, amount) => inventory.add(item, amount), // 枠を決めずに送るとき（拾った時と同じ順に入る）
    take: (item, amount) => inventory.takeAt(index, item, amount),
    reorder: (source, amount) => {
      const from = source.index;
      if (from === undefined || from === index) return 0;
      return inventory.moveAmount(from, index, amount);
    },
    index,
  };
}

/** 種類ごとの合計で持つ箱（倉庫・コンテナ）を枠に分けた一覧 */
export function boxStacks(counts, stackSizeOf) {
  const slots = [];
  for (const [item, amount] of Object.entries(counts)) {
    if (amount <= 0) continue;
    const size = Math.max(1, stackSizeOf(item));
    let left = amount;
    while (left > 0) {
      const n = Math.min(size, left);
      slots.push({ item, amount: n });
      left -= n;
    }
  }
  return slots;
}

/**
 * 箱（StorageBox）の枠
 * @param {object} box StorageBox
 * @param {string} group 箱ごとの名前
 * @param {Array} stacks boxStacks の結果
 */
export function boxSlot(box, group, stacks, index, { canPut = true, afterTake = null, fullReason = null } = {}) {
  return {
    group,
    groupWide: true,
    get: () => stacks[index] ?? null,
    space: (item) => (canPut ? box.spaceFor(item) : 0),
    put: canPut ? (item, amount) => box.add(item, amount) : null,
    take: (item, amount) => box.remove(item, amount),
    afterTake,
    fullReason,
  };
}

/**
 * { item, amount } をひとつ持つ置き場（材料・排出口・燃料）
 * @param {() => ({item:string, amount:number}|null)} read
 * @param {(value: {item:string, amount:number}|null) => void} write
 * @param {(item:string) => number} spaceOf 入れられる数（入れられなければ 0）
 */
export function bufferSlot(group, read, write, spaceOf = null) {
  return {
    group,
    get: () => {
      const value = read();
      return value && value.amount >= 1 ? { item: value.item, amount: Math.floor(value.amount) } : null;
    },
    space: (item) => (spaceOf ? Math.max(0, Math.floor(spaceOf(item))) : 0),
    put: spaceOf ? (item, amount) => {
      const put = Math.min(amount, Math.max(0, Math.floor(spaceOf(item))));
      if (put <= 0) return 0;
      const value = read();
      write({ item, amount: (value && value.item === item ? value.amount : 0) + put });
      return put;
    } : null,
    take: (item, amount) => {
      const value = read();
      if (!value || value.item !== item) return 0;
      const taken = Math.min(amount, Math.floor(value.amount));
      const left = value.amount - taken;
      write(left > 1e-9 ? { item, amount: left } : null);
      return taken;
    },
  };
}

function cssEscape(text) {
  return window.CSS?.escape ? CSS.escape(text) : String(text).replace(/"/g, '\\"');
}
