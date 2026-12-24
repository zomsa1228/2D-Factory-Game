/**
 * portraitCompact.js
 * スマホ縦画面専用のコンパクトUI（2026-12-10 ユーザー「スマホ縦画面だとUIが画面占有するので専用コンパクトUIが欲しい」
 * 「建築メニュー、コンパス、セリフ、などなど」）。
 *
 * - 縦画面（幅600px以下）かつ設定「縦画面はコンパクトUI」がオンのとき、body に is-compact-portrait を付ける。
 *   見た目は styles/portrait-compact.css がこのクラスの下だけで変える（横画面・PCは変わらない）。
 * - 上の段は「メニュー → コンパス（時計付き）→ 課題 → 通信（セリフ）→ 通知」の順に詰めて積む。
 *   課題・通信の高さは変わるので、下端の位置を CSS 変数（--pc-task-bottom / --pc-logi-bottom）で渡す。
 * - 課題カードはタップでたたむ（1行の小さな札になる）。建築メニューは一覧をたたんで操作ボタンだけにできる。
 *   どちらも localStorage に覚える。
 * - UI配置の調整（uiLayout.js の translate/scale）はこの上に重なるので、そのまま両立する。
 */

const QUERY = '(orientation: portrait) and (max-width: 600px)';
const FOLD_KEY = 'factory-proto.portrait-compact.v1';

function readFold() {
  try {
    const data = JSON.parse(localStorage.getItem(FOLD_KEY) ?? '{}');
    return { task: Boolean(data?.task), palette: Boolean(data?.palette) };
  } catch {
    return { task: false, palette: false };
  }
}

export class PortraitCompact {
  constructor(game) {
    this.game = game;
    this.fold = readFold();
    this.media = window.matchMedia?.(QUERY) ?? null;
    this.active = false;
    this.media?.addEventListener?.('change', () => this.refresh());
    game.settings?.onChange?.(() => this.refresh());

    // 課題カード: コンパクト中はタップでたたむ・ひらく（中のボタンは邪魔しない）
    const task = game.hud.taskCard;
    task.addEventListener('click', (event) => {
      if (!this.active || event.target.closest('button, a, input')) return;
      this.setFold('task', !this.fold.task);
    });

    // 高さの変わる段（課題・通信）の下端を CSS 変数で渡す
    this.observer = typeof ResizeObserver === 'function' ? new ResizeObserver(() => this.measure()) : null;
    this.observer?.observe(task);
    this.menu = document.querySelector('.hud-menu');
    if (this.menu) this.observer?.observe(this.menu);
    const logiCard = game.logiComms?.card;
    if (logiCard) this.observer?.observe(logiCard);
    this.logiNode = game.logiComms?.node ?? null;
    if (this.logiNode) new MutationObserver(() => this.measure()).observe(this.logiNode, { attributes: true, attributeFilter: ['hidden', 'class'] });
    window.addEventListener('resize', () => this.measure());
    this.refresh();
  }

  get enabled() {
    return this.game.settings?.get('compactPortrait') ?? true;
  }

  refresh() {
    const active = Boolean(this.media?.matches) && this.enabled;
    this.active = active;
    const body = document.body;
    body.classList.toggle('is-compact-portrait', active);
    body.classList.toggle('pc-task-folded', active && this.fold.task);
    body.classList.toggle('pc-palette-folded', active && this.fold.palette);
    this.game.hud.taskCard.setAttribute('title', active ? (this.fold.task ? 'タップで課題をひらく' : 'タップで課題をたたむ') : '');
    this.measure();
  }

  setFold(key, value) {
    this.fold[key] = value;
    try {
      localStorage.setItem(FOLD_KEY, JSON.stringify(this.fold));
    } catch {
      /* 保存できなくても今回は効く */
    }
    this.refresh();
    if (key === 'palette') this.game.hud.renderBuildPalette();
  }

  /** 課題カードと通信の下端（画面上からの px）。uiLayout で動かした分は含めない（積み方の目安なので元の位置で測る） */
  measure() {
    if (!this.active) return;
    const root = document.documentElement;
    // 上のメニュー: UI・文字を大きくして1列に入りきらないと折り返すので、増えた高さの分だけ下の段を下げる（2.64.0）
    const menu = this.menu;
    const button = menu && [...menu.children].find((node) => node.offsetHeight);
    const extra = button ? Math.max(0, menu.offsetHeight - button.offsetHeight) : 0;
    root.style.setProperty('--pc-menu-extra', `${Math.round(extra)}px`);
    const task = this.game.hud.taskCard;
    const taskRect = task.offsetParent ? { bottom: task.offsetTop + task.offsetHeight } : null;
    const taskBottom = taskRect ? taskRect.bottom : 74 + extra;
    root.style.setProperty('--pc-task-bottom', `${Math.round(taskBottom)}px`);
    // 2.10.0: 通信（セリフ）はスマホでは画面の下に出す（2026-12-15 ユーザー「下に小さく」）ので、通知は課題のすぐ下から
    root.style.setProperty('--pc-logi-bottom', `${Math.round(taskBottom)}px`);
  }
}
