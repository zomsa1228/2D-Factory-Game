/**
 * howto.js
 * ヒント集の画面と、左上の課題の札の下に出す「How To」の印（仕様 #796、2027-01-01 ユーザー決定）。
 * - 開いている間もゲームは止めない。20個とも最初から読める
 * - 印は1つずつ。押すか✕で消えるまで残り、同じ印は1つのワールドで1回だけ
 * - 「案内なし」で始めたワールドでは印を出さない
 */
import { isFluidItem } from '../systems/fluids.js';
import { el } from './dom.js';
import { icon } from './icons.js';
import { uiWidth, toUiRect } from './viewScale.js';
import { GROUPS, HOWTOS, LAMP, reduce, tickLamps } from './howtoScenes.js';

const STEP_SECONDS = 5.4;
const FRAME = 1 / 30;
const FOLD_SECONDS = 0.7;
/** 読み込みや置き直しで出た合図を数えないための間（秒） */
const QUIET_SECONDS = 3;
const TOAST_HALF = 240; // 通知の列の幅の半分（長い文のとき）
const POLL_SECONDS = 0.5;

/* ---------------- ヒント集の画面 ---------------- */
export class HowToBook {
  constructor(game) {
    this.game = game;
    this.id = Object.keys(HOWTOS)[0];
    this.detail = false; // 狭い画面: 一覧か、選んだ1つか
    this.listScroll = 0;
    this.restart();
  }

  /** @param {string|null} id 印から開いたときの How To。null なら一覧から */
  open(id = null) {
    if (id) this.id = id;
    this.detail = Boolean(id);
    this.restart();
  }

  restart() {
    this.step = 0;
    this.path = ['root'];
    this.playing = !reduce;
    this.scene = null;
  }

  get howto() {
    return HOWTOS[this.id];
  }

  get node() {
    return this.howto.tree[this.path[this.path.length - 1]];
  }

  /** @returns {HTMLElement[]} パネルの中身 */
  render(panels) {
    this.panels = panels;
    this.rows = [];
    this.list = el('nav', { class: 'howto__list', 'aria-label': 'How To の一覧' }, GROUPS.flatMap(([name, entries]) => [
      el('h3', { class: 'howto__group', text: name }),
      ...entries.map(([id, title]) => {
        const row = el('button', { class: 'howto__row', type: 'button', onclick: () => this.pick(id) }, [el('span', { text: title })]);
        row.howto = id;
        this.rows.push(row);
        return row;
      }),
    ]));
    this.title = el('h3', { class: 'howto__title' });
    this.svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    this.svg.setAttribute('viewBox', '0 0 360 210');
    this.svg.setAttribute('role', 'img');
    this.viewLabel = el('span', { class: 'howto-fig__view' });
    this.body = el('div', { class: 'howto__body' });
    this.root = el('div', { class: 'howto' }, [
      this.list,
      el('section', { class: 'howto__view' }, [
        el('div', { class: 'howto__head' }, [
          el('button', { class: 'btn howto__back', type: 'button', text: '一覧に戻る', onclick: () => this.back() }),
          this.title,
        ]),
        el('div', { class: 'howto__cols' }, [el('div', { class: 'howto-fig' }, [this.viewLabel, this.svg]), this.body]),
      ]),
    ]);
    this.show();
    return [panels.header('ヒント集'), this.root];
  }

  pick(id) {
    this.listScroll = this.panels.panel.scrollTop;
    this.id = id;
    this.detail = true;
    this.restart();
    this.show();
    this.panels.panel.scrollTop = 0;
  }

  back() {
    this.detail = false;
    this.show();
    this.panels.panel.scrollTop = this.listScroll;
  }

  /** 選んでいる How To に画面を合わせる */
  show() {
    this.root.classList.toggle('is-detail', this.detail);
    for (const row of this.rows) row.setAttribute('aria-current', String(row.howto === this.id));
    this.title.textContent = this.howto.title;
    this.svg.setAttribute('aria-label', `${this.howto.title}の図`);
    this.game.howto.read(this.id);
    this.body.replaceChildren(...(this.howto.steps ? this.player() : []));
    this.refresh();
  }

  /** 手順か答えが変わったとき: 図を作り直し、文を合わせる */
  refresh() {
    const next = (this.howto.steps ? this.howto.steps[this.step] : this.node).make();
    for (let i = 0; i < (reduce ? next.still * 20 : 12); i += 1) next.update(0.05);
    // 真上から横へ（横から真上へ）替わるときだけ、図を縦に畳んで見る向きが変わったことを見せる
    const turned = !reduce && this.scene && this.scene.view !== next.view && ['真上', '横か'].every((way) => this.scene.view.startsWith(way) || next.view.startsWith(way));
    this.previous = turned ? this.scene : null;
    this.fold = 0;
    this.scene = next;
    this.stepTime = 0;
    if (this.howto.steps) this.markStep();
    else this.body.replaceChildren(...this.question());
    this.lastFrame = performance.now();
    this.draw();
  }

  /* ---- 手順 ---- */
  player() {
    const { steps } = this.howto;
    const button = (text, onclick, extra = '') => el('button', { class: `btn ${extra}`.trim(), type: 'button', text, onclick });
    this.previousButton = button('前へ', () => this.go(this.step - 1));
    this.playButton = button('', () => this.togglePlay(), 'btn--primary');
    this.nextButton = button('次へ', () => this.go(this.step + 1));
    this.stepRows = steps.map(({ text }, index) => el('button', { class: 'howto__step', type: 'button', onclick: () => this.go(index) }, [
      el('span', { class: 'howto__count', text: `${index + 1}/${steps.length}` }), el('span', { text }),
    ]));
    return [el('div', { class: 'howto__player' }, [this.previousButton, this.playButton, this.nextButton]), el('ol', { class: 'howto__steps' }, this.stepRows.map((row) => el('li', {}, [row])))];
  }

  markStep() {
    const last = this.step === this.howto.steps.length - 1;
    this.stepRows.forEach((row, index) => (index === this.step ? row.setAttribute('aria-current', 'step') : row.removeAttribute('aria-current')));
    this.previousButton.disabled = this.step === 0;
    this.nextButton.disabled = last;
    this.playButton.textContent = this.playing ? '一時停止' : last ? 'もう一度' : '再生';
  }

  go(step) {
    this.playing = false;
    this.step = Math.max(0, Math.min(this.howto.steps.length - 1, step));
    this.refresh();
  }

  togglePlay() {
    this.playing = !this.playing;
    if (this.playing && this.step === this.howto.steps.length - 1) {
      this.step = 0;
      this.refresh();
    } else this.markStep();
  }

  /* ---- 困ったとき（答えを選んで進む） ---- */
  question() {
    const { node, path, howto } = this;
    const move = (next) => () => {
      this.path = next;
      this.refresh();
    };
    return [
      el('div', { class: 'howto__crumbs' }, path.map((key) => el('span', { text: howto.tree[key].crumb }))),
      node.ask ? el('p', { class: 'howto__ask', text: node.ask }) : null,
      node.text ? el('p', { class: 'howto__text', text: node.text }) : null,
      node.a ? el('div', { class: 'howto__answers' }, node.a.map((answer) => {
        const [key, label, note, lamp] = answer.split(':');
        return el('button', { class: 'btn howto__answer', type: 'button', onclick: move([...path, key]) }, [
          lamp ? el('i', { class: 'howto__lamp', style: `background:${LAMP[lamp]}` }) : null,
          el('span', { text: note ? `${label}（${note}）` : label }),
        ]);
      })) : null,
      el('div', { class: 'howto__player' }, [
        node.link ? el('button', { class: 'btn btn--primary', type: 'button', text: `「${HOWTOS[node.link].title}」を見る`, onclick: () => this.pick(node.link) }) : null,
        path.length > 1 ? el('button', { class: 'btn', type: 'button', text: 'ひとつ戻る', onclick: move(path.slice(0, -1)) }) : null,
        path.length > 1 ? el('button', { class: 'btn', type: 'button', text: '最初から', onclick: move(['root']) }) : null,
      ]),
    ].filter(Boolean);
  }

  /* ---- 毎フレーム（panels.updateFrame から。一時停止中も動く） ---- */
  update() {
    const now = performance.now();
    const dt = Math.min(0.1, (now - this.lastFrame) / 1000);
    if (reduce || dt < FRAME || !this.svg.checkVisibility()) return;
    this.lastFrame = now;
    tickLamps(dt);
    this.scene.update(dt);
    if (this.previous && (this.fold += dt / FOLD_SECONDS) >= 1) this.previous = null;
    if (this.howto.steps && this.playing && (this.stepTime += dt) >= STEP_SECONDS) {
      if (this.step < this.howto.steps.length - 1) {
        this.step += 1;
        this.refresh();
      } else {
        this.playing = false;
        this.markStep();
      }
    }
    this.draw();
  }

  draw() {
    const scene = this.previous && this.fold < 0.5 ? this.previous : this.scene;
    const height = this.previous ? Math.max(0.02, Math.abs(1 - this.fold * 2)) : 1;
    this.svg.innerHTML = `<g transform="translate(0 105) scale(1 ${height.toFixed(3)}) translate(0 -105)">${scene.draw()}</g>`;
    if (this.viewLabel.textContent !== scene.view) this.viewLabel.textContent = scene.view;
  }
}

/* ---------------- 課題の札の下の印 ---------------- */
/** 置いたときに印を出す設備。種類（kind）か ID で引く */
const PLACED = {
  splitter: 'split', merger: 'split', splitter_smart: 'sort', battery: 'battery', pipe: 'pipe', sprinkler_mk1: 'sprinkler', sprinkler_mk2: 'sprinkler',
  freight_station: 'station', container_terminal_road: 'station', truck_terminal: 'truck',
};
/** 自動運転が止まっているときの文（rail.js・vehicles.js の status） */
const RIDE_STOPPED = /発車できません|ありません|選ばれていません|つながっていません|進めません|折り返しが要り|信号待ち|詰まり|燃料切れ|燃料がない|届いていない|止めてから/;

export class HowToNotice {
  constructor(game, uiRoot) {
    this.game = game;
    this.text = el('span', { class: 'howto-mark__text' });
    this.root = el('section', { class: 'howto-mark', 'aria-label': 'How To の印', 'aria-live': 'polite', hidden: true }, [
      el('button', { class: 'howto-mark__open', type: 'button', onclick: () => game.panels.open('howto', this.queue[0]) }, [
        icon('lightbulb', { size: 18 }),
        el('span', {}, [this.text, el('span', { class: 'howto-mark__pad pad-only', text: 'メニューの「ヒント集」で読めます' })]), // コントローラーは画面の札を押せない
      ]),
      el('button', { class: 'ui-close-x', type: 'button', 'aria-label': '印を消す', title: '印を消す（メニューの「ヒント集」で、いつでも読めます）', onclick: () => this.read(this.queue[0]) }, [icon('x')]),
    ]);
    this.root.addEventListener('pointerdown', (event) => event.stopPropagation());
    uiRoot.append(this.root);
    this.loadFrom(null);
    const { events, data } = game;
    events.on('conveyor:levelGap', () => this.notice('height'));
    events.on('conveyor:directBlocked', () => this.notice('belt'));
    this.room = { alert: 0, toasts: 0 }; // 印をよけて下げている量
    events.on('conveyor:sideBlocked', () => this.notice('side'));
    events.on('building:placed', (building) => {
      const def = data.buildings.get(building?.typeId);
      if (!def || building.hubKey) return; // Hub の部品は自分で置いた物ではない
      this.notice(PLACED[def.id] ?? PLACED[def.kind]);
      if (def.powerMW) this.notice('power');
    });
    events.on('factory:recipeChosen', (recipe) => { if ((recipe?.outputs ?? []).length > 1) this.notice('twoout'); });
    events.on('farm:planted', () => this.notice('water'));
    events.on('hub:taskCompleted', (task) => { if (task?.unlocks?.includes('belt_mk2')) this.notice('fast'); });
    events.on('train:added', () => { if (game.rail.trains.size > 1) this.notice('signal'); });
    events.on('codex:found', ({ kind }) => {
      if (kind === 'items' && [...game.codex.found.items].filter((id) => isFluidItem(data, id)).length > 1) this.notice('mix');
    });
  }

  /* ---- セーブ ---- */
  toJSON() {
    return { seen: [...this.seen], queue: this.queue };
  }

  loadFrom(saved) {
    const known = (list) => (Array.isArray(list) ? list.filter((id) => HOWTOS[id]) : []);
    this.seen = new Set(known(saved?.seen));
    this.queue = known(saved?.queue);
    this.quiet = QUIET_SECONDS;
    this.timer = 0;
  }

  /* ---- 出す・消す ---- */
  notice(id) {
    const { game } = this;
    if (!id || this.quiet > 0 || this.seen.has(id) || game.hub.guide.off || game.benchmarkMode) return;
    this.seen.add(id);
    this.queue.push(id);
  }

  /** 読んだ・✕で消した */
  read(id) {
    this.queue = this.queue.filter((entry) => entry !== id);
    this.place();
  }

  /** 設備の画面を開いたとき（レシピを選んでいないだけの設備では出さない） */
  machineOpened(building) {
    const def = this.game.data.buildings.get(building?.typeId);
    if (!def || building.hubKey || ('recipeId' in building && !building.recipeId)) return;
    if (['wait', 'stop'].includes(this.game.renderer.statusLamps.stateOf(building, def))) this.notice('stuck');
  }

  /* ---- 毎フレーム ---- */
  update(deltaSeconds) {
    this.timer -= deltaSeconds;
    if (this.timer > 0) return;
    this.timer = POLL_SECONDS;
    if (this.quiet > 0) this.quiet -= POLL_SECONDS;
    else this.poll();
    this.place();
  }

  /** 合図（イベント）の無い物は、今の状態を見る */
  poll() {
    const { game } = this;
    if (!this.seen.has('trip') && game.factory.power.stoppedNetworks > 0) this.notice('trip');
    if (!this.seen.has('pump') && [...game.factory.fluids.networks.values()].some((network) => network.fluid && !network.reachable)) this.notice('pump');
    if (!this.seen.has('ride') && [...game.rail.trains.values(), ...game.vehicles.vehicles.values()].some((ride) => ride.auto && ride.lineId && !(ride.speed > 0.05) && RIDE_STOPPED.test(ride.status ?? ''))) this.notice('ride');
  }

  /** 課題の札（案内が出ていれば案内の札も）のすぐ下に置く。スマホの丸いボタンに当たるときは、その右へよける */
  place() {
    const { game, root } = this;
    const id = this.queue[0];
    const show = Boolean(id) && !game.hub.guide.off && !game.panels.isOpen && !game.landing && !game.introPending && !game.mining.active;
    root.hidden = !show;
    if (show) {
      const text = `How To：${HOWTOS[id].title}`;
      if (this.text.textContent !== text) this.text.textContent = text;
      const above = [game.hud.taskCard, game.tutorialGuide.root].filter((node) => node.offsetParent && !node.classList.contains('is-inline'));
      const top = Math.max(0, ...above.map((node) => node.offsetTop + node.offsetHeight)) + 6;
      const left = above[0]?.offsetLeft ?? 10;
      root.style.top = `${top}px`;
      let x = left;
      root.style.left = `${x}px`;
      const buttons = [...document.querySelectorAll('.touch-controls .fps-btn')].filter((node) => node.checkVisibility({ visibilityProperty: true })).map((node) => toUiRect(node.getBoundingClientRect())).sort((a, b) => a.left - b.left);
      for (const box of buttons) {
        if (box.bottom > top && box.top < top + root.offsetHeight && box.right > x && box.left < x + root.offsetWidth && box.right < uiWidth() / 2) x = Math.ceil(box.right) + 6;
      }
      root.style.left = `${x}px`;
    }
    this.makeRoom(show);
  }

  /** 電力不足の表示と通知が印に当たるときは、印の下までずらす */
  makeRoom(show) {
    const { root, room } = this;
    const bottom = root.offsetTop + root.offsetHeight + 6;
    const right = root.offsetLeft + root.offsetWidth;
    const below = (node, half, moved) => {
      const top = node.offsetTop - moved;
      return show && right > uiWidth() / 2 - half && top + node.offsetHeight > root.offsetTop ? Math.max(0, bottom - top) : 0;
    };
    const alert = document.querySelector('.power-alert');
    const next = { alert: alert.offsetParent ? below(alert, alert.offsetWidth / 2, room.alert) : 0 };
    next.toasts = next.alert || below(document.querySelector('.hud-toasts'), TOAST_HALF, 0);
    for (const key of ['alert', 'toasts']) if (next[key] !== room[key]) document.documentElement.style.setProperty(`--howto-${key}`, `${next[key]}px`);
    this.room = next;
  }
}
