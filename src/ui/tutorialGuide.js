/**
 * tutorialGuide.js
 * チュートリアルの案内（仕様 #745、2026-12-22）。
 * - 指示は1回に1操作だけ。次に押すUIと、行く場所・触る物を光らせ、建築は置く場所と向きをホログラムで示す。
 * - 課題と進み具合は共通で、指示文だけを Pad／キーボード・マウス／タッチで分ける。文は inputGuide.js の書式で書くので、
 *   途中で操作を替えると、その場で書き直る（キー名・ボタン名を直接書かない）。
 * - 進み具合は覚えずに、いまのワールドの状態（持ち物・設備・電線・ベルトのつながり）から毎回計算する。
 *   どの順番で遊んでも、セーブを読み込んでも、足りない所の次の一手が出る。覚えるのは「一度見せた説明」と「閉じた」だけ（hub.guide）。
 * - 課題は複数の「目標」の並びで、上から順に next() が手順を返した所が今の目標。null を返したら済み。
 */
import { el } from './dom.js';
import { icon } from './icons.js';
import { guide, setGuide, inputMode, onInputModeChange } from './inputGuide.js';
import { toUi, uiWidth, uiHeight } from './viewScale.js';
import { footprintCenter, rotatedSize } from '../world/buildGrid.js';
import { DIRS, opposite, step as stepCell } from '../world/directions.js';
import { worldPorts, portOutsideCell } from '../systems/shapes.js';
import { connectorPoint } from '../systems/power.js';
import { BUILD_CATEGORIES, buildCategoryOf } from '../systems/buildMode.js';

const REFRESH_MS = 200;
/** 案内を画面の中に差し込むパネル。ほかの画面（オプション・セーブなど）を開いている間は案内を出さない */
/** Hub の画面のタブと、それを開く巨大Hubの施設 */
const HUB_TAB_PARTS = { deliver: 'delivery', workbench: 'craft' };
const GUIDED_PANELS = new Set(['hub', 'machine', 'sonar', 'inventory']);
/** 電柱を立てる間隔（電線の最大の長さより短くして、次のつなぎ先が見えるようにする） */
const POLE_SPAN = 36;
/** 設備の間に空ける、ベルト用のマス数 */
const BELT_GAP = 3;

const MOVE = '<kb>{moveUp}・{moveLeft}・{moveDown}・{moveRight}</kb><touch>画面の左下を1本指で押さえて倒すスティック</touch><pad>[LS]</pad>';
const PRESS = '<kb>クリック</kb><touch>1本指でタップ</touch><pad>[DPAD]で選んで[A]</pad>';
const click = (name) => `光っている「${name}」を${PRESS}`;

/** 近い順のマスのずれ（置き場所さがし用） */
const SPIRAL = (() => {
  const list = [];
  for (let x = -18; x <= 18; x += 1) for (let z = -18; z <= 18; z += 1) list.push({ x, z, d: Math.hypot(x, z) });
  return list.filter((entry) => entry.d <= 18).sort((a, b) => a.d - b.d);
})();

export class TutorialGuide {
  constructor(game, uiRoot) {
    this.game = game;
    this.uiRoot = uiRoot;
    this.lastRefresh = 0;
    this.timers = new Map();
    this.spots = new Map();
    this.nodes = new Map();
    this.lit = new Set();
    this.step = null;
    this.build();
    onInputModeChange(() => { this.lastRefresh = 0; });
    game.events.on('building:placed', () => { this.placedAt = this.cursorKey(); });
    game.events.on('conveyor:directBlocked', () => { this.directBlockedAt = performance.now(); });
  }

  build() {
    const close = el('button', {
      class: 'ui-close-x', type: 'button', 'aria-label': '案内を閉じる', title: '案内を閉じる（左上の課題の「手順を見る」で、また出せます）',
      onclick: (event) => {
        event.stopPropagation();
        this.close();
      },
    }, [icon('x')]);
    this.eyebrow = el('span', { class: 'tutorial-guide__stage' });
    this.count = el('span', { class: 'tutorial-guide__count' });
    this.goalText = el('div', { class: 'tutorial-guide__goal' });
    this.text = guide('p', 'tutorial-guide__text', '');
    this.role = guide('p', 'tutorial-guide__role', '');
    this.mistakeReason = guide('span', 'tutorial-guide__reason', '');
    this.mistakeFix = guide('span', 'tutorial-guide__fix', '');
    this.mistake = el('div', { class: 'tutorial-guide__mistake', hidden: true }, [this.mistakeReason, this.mistakeFix]);
    // 遊びは止めないので、モーダルにはしない
    this.root = el('section', { class: 'tutorial-guide', role: 'region', 'aria-label': 'チュートリアルの案内', 'aria-live': 'polite', hidden: true }, [
      close,
      el('div', { class: 'tutorial-guide__head' }, [this.eyebrow, this.count]),
      this.goalText, this.text, this.role, this.mistake,
    ]);
    this.root.addEventListener('pointerdown', (event) => event.stopPropagation());
    this.uiRoot.append(this.root);
    this.markerArrow = el('span', { class: 'guide-marker__arrow' }, [icon('navigation-2', { size: 18 })]);
    this.markerLabel = el('span', { class: 'guide-marker__label' });
    this.marker = el('div', { class: 'guide-marker', hidden: true, 'aria-hidden': 'true' }, [this.markerArrow, this.markerLabel]);
    this.uiRoot.append(this.marker);
  }

  /* ---------------- 出す・閉じる ---------------- */
  /** 覚えておくこと { off, hidden, seen }（hub.js がセーブする） */
  get memory() {
    return this.game.hub.guide;
  }

  /** 案内を出せるワールドか。「案内なし」「スキップ」で始めたワールド・クリエイティブ・ベンチマークでは出さない */
  get available() {
    const { hub, creative, benchmarkMode, hubBuilding } = this.game;
    return !creative && !benchmarkMode && !hub.guide.off && !hub.tutorialSkipped && (hub.inTutorial || !hubBuilding);
  }

  get hidden() {
    return this.memory.hidden;
  }

  open() {
    this.memory.hidden = false;
    this.lastRefresh = 0;
    this.game.hud.renderTask();
  }

  close() {
    this.memory.hidden = true;
    this.clear();
    this.game.hud.renderTask();
  }

  clear() {
    this.root.hidden = true;
    this.marker.hidden = true;
    this.step = null;
    this.signature = '';
    this.light([]);
    this.game.renderer.showHologram(null);
  }

  /** ワールドを作り直した・読み込んだとき */
  reset() {
    this.timers.clear();
    this.spots.clear();
    this.nodes.clear();
    this.water = null;
    this.moveFrom = null;
    this.wasActive = false;
    this.doneAt = null;
    this.clear();
  }

  /* ---------------- 毎フレーム ---------------- */
  update() {
    const now = performance.now();
    if (now - this.lastRefresh >= REFRESH_MS) {
      this.lastRefresh = now;
      this.refresh();
      this.reportPlace();
    }
    this.placeMarker();
  }

  /** 狭い画面の課題の札・通知が重ならないように、出ているかと下端の位置を CSS へ渡す */
  reportPlace() {
    const showing = !this.root.hidden && !this.root.classList.contains('is-inline');
    document.body.classList.toggle('is-guiding', showing);
    if (showing) document.documentElement.style.setProperty('--guide-bottom', `${this.root.offsetTop + this.root.offsetHeight}px`);
  }

  refresh() {
    const { game } = this;
    const panel = game.panels.isOpen ? game.panels.current?.kind : null;
    if (this.doneAt && performance.now() - this.doneAt < 7000 && !game.hub.inTutorial) return;
    if (!this.available || this.hidden || game.landing || game.introPending || (panel && !GUIDED_PANELS.has(panel))) {
      // 最後の課題を打ち上げたら、終わりの一言を少しの間だけ出す
      if (this.wasActive && !game.hub.inTutorial && !this.hidden && !game.hub.tutorialSkipped) this.showDone();
      else if (!this.root.hidden) this.clear();
      return;
    }
    this.wasActive = game.hub.inTutorial;
    const lesson = this.lesson();
    if (!lesson) {
      this.clear();
      return;
    }
    let index = 0;
    let step = null;
    for (; index < lesson.goals.length; index += 1) {
      step = lesson.goals[index].next();
      if (step) break;
    }
    if (!step) {
      this.clear();
      return;
    }
    this.step = step;
    this.show(lesson, index, step);
  }

  show(lesson, index, step) {
    this.root.hidden = false;
    this.root.classList.remove('is-complete');
    this.root.classList.toggle('is-building', this.game.buildMode.active);
    const set = (node, text) => { if (node.textContent !== text) node.textContent = text; };
    set(this.eyebrow, `チュートリアル ${lesson.stage}`);
    // 燃料切れなどで前の目標に戻っても、進んだ数は減らさない（2.75.0）
    const { seen } = this.memory;
    const reachKey = `reach:${lesson.stage}`;
    const reached = Math.min(lesson.goals.length, Math.max(index + 1, Number(seen[reachKey]) || 0));
    if (seen[reachKey] !== reached) seen[reachKey] = reached;
    set(this.count, `${reached} / ${lesson.goals.length}`);
    set(this.goalText, lesson.goals[index].label);
    setGuide(this.text, step.text);
    setGuide(this.role, step.role ?? '');
    this.role.hidden = !step.role;
    this.mistake.hidden = !step.mistake;
    if (step.mistake) {
      setGuide(this.mistakeReason, step.mistake.reason);
      setGuide(this.mistakeFix, step.mistake.fix);
    }
    // 手順が進んだら、案内の札を一度光らせて気付けるようにする（数字だけの変化では光らせない）
    const signature = `${lesson.stage}:${index}:${step.text.replace(/[\d０-９]+/g, '')}`;
    if (signature !== this.signature) {
      this.signature = signature;
      this.root.classList.remove('is-new');
      void this.root.offsetWidth;
      this.root.classList.add('is-new');
    }
    this.mount();
    this.light(step.ui ?? []);
    this.game.renderer.showHologram(step.holo ?? null);
  }

  showDone() {
    this.wasActive = false;
    this.doneAt = performance.now();
    this.clear();
    this.root.hidden = false;
    this.root.classList.add('is-complete');
    this.eyebrow.textContent = 'チュートリアル';
    this.count.textContent = '完了';
    this.goalText.textContent = '最後の納品を打ち上げました';
    setGuide(this.text, 'シャトルが戻ると、次のフェーズを Hub の「納品」で選べるようになります。');
    this.role.hidden = true;
    this.mistake.hidden = true;
    this.mount();
  }

  /** パネルを開いている間は、重ならないようパネルの中（見出しのすぐ下）に出す。panels.render() の最後からも呼ぶ */
  mount() {
    if (this.root.hidden) return;
    const { panels } = this.game;
    const inline = panels.isOpen && GUIDED_PANELS.has(panels.current?.kind);
    this.root.classList.toggle('is-inline', inline);
    if (!inline) {
      if (this.root.parentElement !== this.uiRoot) this.uiRoot.append(this.root);
      return;
    }
    const header = panels.panel.querySelector(':scope > .panel__header');
    if (header) {
      // Hub ではタブの下に出す（案内の行数が変わっても、タブの位置を動かさない）
      const above = panels.panel.querySelector(':scope > .hub-tabs') ?? header;
      if (above.nextElementSibling !== this.root) above.after(this.root);
    } else if (this.root.parentElement !== panels.panel) panels.panel.prepend(this.root);
  }

  /** パネルが描き直された直後（印と案内を付け直す） */
  onPanelRendered() {
    if (this.root.hidden) return;
    this.mount();
    this.light(this.step?.ui ?? []);
  }

  /** 次に押すUIを光らせる。targets はセレクタか要素 */
  light(targets) {
    const next = new Set();
    for (const target of targets) {
      const node = typeof target === 'string' ? document.querySelector(target) : target;
      if (node) next.add(node);
    }
    for (const node of this.lit) if (!next.has(node)) node.classList.remove('is-guide');
    for (const node of next) node.classList.add('is-guide');
    const first = [...next].find((node) => !this.lit.has(node));
    // スクロールの外にあるボタンは、見える所まで動かす（パネルと建築メニューの中だけ）
    if (first?.closest('.panel, .build-palette')) {
      // パネルの上に貼り付いている案内の札の下に隠れないよう、札の高さだけ空ける（2.46.0: 横画面で、押すタブが札の下になっていた）
      const covered = this.root.classList.contains('is-inline') ? this.root.offsetHeight + 8 : 0;
      first.style.scrollMarginTop = `${covered}px`;
      first.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
    this.lit = next;
  }

  /** 行く場所・触る物の印。画面の外にあるときは、画面の端の矢印で向きを示す */
  placeMarker() {
    const at = this.step?.at;
    if (!at || this.root.hidden || this.game.panels.isOpen || this.game.mining.active) {
      this.marker.hidden = true;
      return;
    }
    const screen = this.game.renderer.effects.project(at);
    const width = uiWidth();
    const height = uiHeight();
    let x = toUi(screen.x);
    let y = toUi(screen.y);
    const front = screen.depth > 0 && screen.depth < 1;
    if (!front) {
      x = width - x;
      y = height - y;
    }
    const inside = front && x > 24 && x < width - 24 && y > 60 && y < height - 60;
    let angle = 180;
    if (!inside) {
      const dx = x - width / 2;
      const dy = y - height / 2;
      const scale = Math.min((width / 2 - 34) / Math.max(1, Math.abs(dx)), (height / 2 - 90) / Math.max(1, Math.abs(dy)));
      x = width / 2 + dx * scale;
      y = height / 2 + dy * scale;
      angle = (Math.atan2(dx, -dy) * 180) / Math.PI;
    }
    const player = this.game.player.position;
    const distance = Math.round(Math.hypot(at.x - player.x, at.z - player.z));
    const label = this.game.buildMode.active ? 'ここ' : distance > 3 ? `${distance}m` : '';
    if (this.markerLabel.textContent !== label) this.markerLabel.textContent = label;
    this.markerArrow.style.transform = `rotate(${angle}deg)`;
    this.marker.classList.toggle('is-offscreen', !inside);
    this.marker.style.transform = `translate(${x}px, ${y}px) translate(-50%, ${inside ? '-110%' : '-50%'})`;
    this.marker.hidden = false;
  }

  /* ---------------- 課題ごとの目標 ---------------- */
  lesson() {
    const { game } = this;
    const { hub } = game;
    if (!game.hubBuilding) return { stage: 'はじまり', goals: this.startGoals() };
    const task = hub.currentTask;
    if (!task?.tutorial) return null;
    const needs = task.requirements.map((entry) => ({ item: entry.item, amount: hub.remainingFor(entry) }));
    // もう全部持っている（納品済み）なら、途中の設備づくりは飛ばして納品へ
    const ready = needs.every((entry) => game.inventory.count(entry.item) >= entry.amount);
    const goals = (this[`goals_${task.id}`]?.(needs) ?? [{ label: '納品する物をそろえる', next: () => this.planStep(needs) }])
      .map((goal) => (ready ? { ...goal, next: () => null } : goal));
    return { stage: task.stage, goals: [...goals, { label: 'Hub に納品して打ち上げる', next: () => this.deliverStep(needs) }] };
  }

  startGoals() {
    const { game } = this;
    const { size } = game.hubDef;
    const hasParts = () => game.factory.materials.count('hub_parts') > 0;
    return [
      { label: '動いてみる', next: () => this.moveStep() },
      { label: '脱出ポッドを壊して、Hub の部品を取り出す', next: () => {
        const pod = game.escapePod;
        if (!pod) return null;
        return this.interactStep({ at: this.centerOf(pod, 2.4), name: '脱出ポッド', match: (c) => c.kind === 'escapePod', role: 'この操作は、設備を開く・掘る・壊すときに使います。いちばんよく使います' });
      } },
      { label: '建てる場所を探す', next: () => {
        if (!hasParts()) return null;
        const spot = this.hubSpot();
        const at = this.spotPoint(game.hubTypeId, spot);
        if (this.distanceTo(at) > 14 && !game.buildMode.active) return this.walkStep(at, '光る枠');
        return this.once('hub_site', 4500, game.buildMode.active) ? null
          : { text: '広くて平らな所を探す。光る枠の所なら建てられます', role: `Hub は ${size.width}×${size.depth} マス。納品・手作り・発電の拠点になるので、周りに広い空きがある所が向いています`, at, holo: this.holo(game.hubTypeId, spot) };
      } },
      { label: 'Hub を建てる', next: () => this.placeStep(game.hubTypeId, this.hubSpot(), { teachRotate: !game.hub.giant, teachCost: true }) },
    ];
  }

  hubSpot() {
    const { game } = this;
    const { hub } = game.layout;
    const center = footprintCenter(hub.x, hub.z, game.data.buildings.get('hub').size, 0);
    return this.spotFor('hub', game.hubTypeId, center, { margin: 0 });
  }

  goals_phase0_1(needs) {
    return [
      { label: 'ソナーで鉄鉱石を探す', next: () => this.sonarStep('iron_ore') },
      { label: '鉄板を手作りする', next: () => this.planStep(needs) },
    ];
  }

  goals_phase0_2(needs) {
    return [
      { label: '製錬炉を置く', next: () => this.ownStep('smelter') },
      { label: '製作機を置く', next: () => this.ownStep('constructor') },
      { label: 'Hub で発電する', next: () => this.fuelStep(this.game.hubGenerator) },
      { label: '製錬炉へ電気を送る', next: () => this.powerStep(this.game.hubGenerator, this.find('smelter')) },
      { label: '製作機へ電気を送る', next: () => this.powerStep(this.game.hubGenerator, this.find('constructor')) },
      { label: '製作機で鉄板を作る', next: () => this.produceNeeds(needs, { iron_plate: 'constructor', iron_ingot: 'smelter' }) },
    ];
  }

  goals_phase0_3(needs) {
    const burner = () => this.find('biomass_burner');
    return [
      { label: 'バイオマス発電機を置く', next: () => this.ownStep('biomass_burner') },
      { label: '発電機に木材を入れる', next: () => this.fuelStep(burner()) },
      { label: '発電機を製作機とつなぐ', next: () => this.powerStep(burner(), this.find('constructor')) },
      { label: '製錬炉にも電気が届くようにする', next: () => this.powerStep(burner(), this.find('smelter')) },
      { label: '製作機で鉄のロッドを作る', next: () => this.produceNeeds(needs, { iron_rod: 'constructor', iron_ingot: 'smelter' }) },
    ];
  }

  /** 自動化: 銅の鉱床から 採掘機 → 製錬炉 → 製作機 を一列に並べて、ベルトでつなぐ */
  goals_phase0_4(needs) {
    const wires = needs.reduce((sum, entry) => sum + (entry.item === 'cable' ? Math.max(0, entry.amount - this.game.inventory.count('cable')) * 2 : entry.amount), 0);
    return [
      { label: 'ソナーで銅鉱石を探す', next: () => this.sonarStep('copper_ore') },
      { label: 'ラインの素材をそろえる', next: () => this.lineMaterialsStep() },
      { label: '採掘機を鉱床に置く', next: () => this.lineStep((line) => (line.miner ? null : this.placeStep('miner', line.spots.miner, { strict: true, role: '採掘機は、鉱床の上で掘り続ける設備です。橙の矢印が出口です' }))) },
      { label: '製錬炉を置く', next: () => this.lineStep((line) => (line.smelter ? null : this.placeStep('smelter', line.spots.smelter, { strict: true, role: '設備どうしは、必ずベルトコンベアでつなぎます。隣どうしにくっつけても品物は渡らないので、間を空けて置きます' }))) },
      { label: '製作機を置く', next: () => this.lineStep((line) => (line.constructor_ ? null : this.placeStep('constructor', line.spots.constructor, { strict: true, role: 'ここもベルトを引くすき間を空けます' }))) },
      { label: '採掘機から製錬炉へベルトを引く', next: () => this.lineStep((line) => this.beltStep(line.miner, line.smelter)) },
      { label: '製錬炉から製作機へベルトを引く', next: () => this.lineStep((line) => this.beltStep(line.smelter, line.constructor_)) },
      { label: '作る物を選ぶ', next: () => this.lineStep((line) => this.recipeStep(line.smelter, 'copper_ingot') ?? this.recipeStep(line.constructor_, 'wire')) },
      { label: 'ラインへ電気を送る', next: () => this.lineStep((line) => {
        const source = this.find('biomass_burner') ?? this.game.hubGenerator;
        return this.fuelStep(source) ?? this.powerStep(source, line.constructor_) ?? this.powerStep(source, line.smelter) ?? this.powerStep(source, line.miner);
      }) },
      { label: 'できたワイヤーを取り出す', next: () => this.lineStep((line) => {
        const have = this.game.inventory.count('wire');
        if (have >= wires) return null;
        const made = line.constructor_.output?.item === 'wire' ? line.constructor_.output.amount : 0;
        if (made + have < wires && made < 40) {
          return this.leaveStep() ?? { text: `ラインが動いています。ワイヤーがたまるまで待つ（${have + made} / ${wires}）`, role: '待っている間に、周りを見て回ったり、木を切って燃料を集めたりできます', at: this.centerOf(line.constructor_, 2.6) };
        }
        return this.takeStep(line.constructor_, 'wire');
      }) },
      { label: 'ケーブルを作る', next: () => this.planStep(needs) },
    ];
  }

  goals_phase0_5(needs) {
    return [
      ...(this.game.factory.giantHub.core ? [] : [{ label: '装備製作台を置く', next: () => this.ownStep('equipment_workshop') }]), // 巨大Hubには中にある
      { label: '短剣を作る', next: () => this.planStep(needs) },
    ];
  }

  goals_phase0_cook(needs) {
    const missing = () => needs.reduce((sum, entry) => sum + entry.amount - this.game.inventory.count(entry.item), 0);
    const cooker = () => this.find('cooker');
    const source = () => this.find('biomass_burner') ?? this.game.hubGenerator;
    const fishLeft = () => {
      const oven = cooker();
      const inside = (oven?.inputs?.fish ?? 0) + (oven?.output?.item === 'cooked_fish' ? oven.output.amount : 0);
      return missing() - inside - this.game.inventory.count('fish');
    };
    return [
      { label: '調理機を置く', next: () => this.ownStep('cooker') },
      { label: '調理機へ電気を送る', next: () => this.fuelStep(source()) ?? this.powerStep(source(), cooker()) },
      { label: '釣り竿を作る', next: () => (fishLeft() <= 0 ? null : this.planStep([{ item: 'fishing_rod', amount: 1 }])) },
      { label: '魚を釣る', next: () => (fishLeft() <= 0 ? null : this.fishStep(fishLeft())) },
      { label: '魚を焼く', next: () => this.produceNeeds(needs, { cooked_fish: 'cooker' }) },
    ];
  }

  goals_phase0_6(needs) {
    return [{ label: '納品する物をそろえる', next: () => {
      const step = this.planStep(needs);
      return step && !step.role ? { ...step, role: '数が多いので、これまでに作ったラインや設備でも作れます。手で作ってもかまいません' } : step;
    } }];
  }

  /* ---------------- 手順の部品 ---------------- */
  /** 一度だけ見せる説明。ms たつか skip が真なら済み（true） */
  once(id, ms, skip = false) {
    const { seen } = this.memory;
    if (seen[id]) return true;
    const now = performance.now();
    if (!this.timers.has(id)) this.timers.set(id, now);
    if (!skip && now - this.timers.get(id) < ms) return false;
    seen[id] = true;
    return true;
  }

  /** 自分で置いた設備（巨大Hubの施設は数えない） */
  find(typeId) {
    for (const building of this.game.factory.buildings.values()) if (building.typeId === typeId && !building.hubId) return building;
    return null;
  }

  name(item) {
    return this.game.data.itemName(item);
  }

  typeName(typeId) {
    return this.game.data.buildings.get(typeId).name;
  }

  centerOf(building, height = 1) {
    const def = this.game.data.buildings.get(building.typeId);
    // 巨大Hubの本体はロケット発射台
    const center = def.core ? this.game.launchPad : footprintCenter(building.x, building.z, def.size, building.rotation);
    return { x: center.x, y: (building.y ?? 0) + height, z: center.z };
  }

  distanceTo(point) {
    const { x, z } = this.game.player.position;
    return Math.hypot(point.x - x, point.z - z);
  }

  /** 建築・採掘・パネルなど、次の操作のじゃまになる状態から抜ける手順（なければ null） */
  leaveStep() {
    const { game } = this;
    if (game.mining.active) return { text: '<kb>{cancel}</kb><touch>「中断する」をタップ</touch><pad>[B]</pad>で採掘をやめる', ui: ['.mining__stop'] };
    if (game.panels.isOpen) return { text: '<kb>{cancel}</kb><touch>右上の「✕」をタップ</touch><pad>[B]</pad>で画面を閉じる', ui: ['.panel .panel__close'] };
    if (game.buildMode.active) return { text: '{exitBuild} で建築を終える', role: 'もう一度建築を始めるときは {build} です', ui: ['.build-palette .palette-exit'] };
    if (game.driving || game.riding) return { text: '{exitVehicle} で降りる' };
    return null;
  }

  moveStep() {
    const position = this.game.player.position;
    this.moveFrom ??= { x: position.x, z: position.z };
    if (this.memory.seen.move) return null;
    // もうポッドを壊していれば、動き方は分かっている
    if (this.distanceTo(this.moveFrom) > 2.5 || !this.game.escapePod) {
      this.memory.seen.move = true;
      return null;
    }
    return { text: `${MOVE}で動いてみる`, role: '<kb>ホイールでカメラの距離が変わります</kb><touch>2本指で開く・閉じると、カメラの距離が変わります</touch><pad>[RS]でカメラが回ります</pad>', ui: [this.game.touch?.joystick] };
  }

  walkStep(at, name) {
    const leave = this.leaveStep();
    if (leave) return leave;
    const far = this.distanceTo(at) > 25;
    return { text: `${MOVE}で${name}まで進む`, role: far ? '{dash} で走れます。印の矢印が向きと距離です' : '', at, ui: [this.game.touch?.joystick] };
  }

  /** ホットバーの品物を手に持つ */
  holdStep(itemId, role) {
    const slot = this.game.hotbar.slotOfItem(itemId);
    const name = this.name(itemId);
    if (slot < 0) return { text: `{inventory} で持ち物を開いて、${name}をホットバーの枠へ動かす`, role: 'ホットバーに入れた物を、選んで使います' };
    return { text: `<kb>数字キーの ${slot + 1} で</kb><touch>光っている枠を1本指でタップして</touch><pad>{hotbarNext} で</pad>${name}を持つ`, role, ui: [`.hud-hotbar .hotbar-slot:nth-of-type(${slot + 1})`] };
  }

  /**
   * 触る物に合わせて持ち替える。group = 'ore' | 'tree' | 'facility'。
   * 手に持つ道具（items.json の equip.type が 'tool'、target が対象）があるときだけ案内する。装備枠の道具なら持ち替えは要らない
   */
  handStep(group) {
    const { hotbar, data, inventory } = this.game;
    const entry = hotbar.selectedEntry;
    const held = entry && hotbar.isAvailable(entry) ? hotbar.equipOf(entry) : null;
    if (group === 'facility') {
      if (held?.type !== 'tool') return null;
      return { text: '<kb>数字キーの 0 で</kb><touch>光っている「手」を1本指でタップして</touch><pad>{hotbarPrev} か {hotbarNext} で</pad>手を空ける', role: '道具を持っている間は、設備を調べられません', ui: ['.hotbar-slot--holster'] };
    }
    const tool = [...data.items.values()].find((item) => item.equip?.type === 'tool' && item.equip.target === group);
    if (!tool || held?.target === group || !inventory.count(tool.id)) return null;
    return this.holdStep(tool.id, `${group === 'tree' ? '木を切る' : '鉱石を掘る'}ときは、${tool.name}を手に持って近くで使います`);
  }

  /** 画面に出ているボタンの文字（かっこの補足は除く）。見つからなければ fallback */
  labelOf(node, fallback) {
    return node?.textContent.split('（')[0].trim() || fallback;
  }

  /** 近くまで行って「調べる」。スマホは十字キーで対象を選んでから */
  interactStep({ at, name, match, group = 'facility', role = '' }) {
    const leave = this.leaveStep() ?? this.handStep(group);
    if (leave) return leave;
    const { game } = this;
    if (group !== 'facility') return this.toolStep({ at, name, match, role });
    const candidate = game.targeting.candidates.find(match);
    if (!candidate) return this.walkStep(at, name);
    const touch = inputMode() === 'touch';
    const current = touch ? game.buttonTarget() : game.interactionTarget;
    const point = candidate.markerPosition ?? at;
    if (current && match(current)) return { text: `<touch>「${this.labelOf(game.touch?.attackLabel, '使う')}」を1本指でタップ: ${name}</touch><kb|pad>{interact} で${name}を調べる</kb|pad>`, role, at: point, ui: [game.touch?.attackButton] };
    if (touch) {
      const next = Boolean(game.interactionTarget) && !match(game.interactionTarget);
      return { text: `{target${next ? 'Right' : 'Nearest'}} で${name}を選ぶ`, role: '使う施設は、「対象」の十字キーで選びます。上がいちばん近い物、左右が隣の物です', at: point, ui: [game.touch.targetPad.querySelector(next ? '.fps-dpad__btn--right' : '.fps-dpad__btn--up')] };
    }
    if (game.fpAim?.eyeMode) return { text: `画面の中央の「+」を${name}に合わせる`, role: '名前の札が出ている物が、いま調べられる物です', at: point };
    return { text: `<kb>カーソルを${name}に合わせる</kb><pad>{targetRight} で${name}を選ぶ</pad>`, role: '名前の札が出ている物が、いま調べられる物です', at: point };
  }

  /** 道具で採る物（鉱石・木）は、選ばずに近くで使う */
  toolStep({ at, name, match, role }) {
    const { game } = this;
    const target = game.targeting.toolTarget;
    if (!target || !match(target)) return this.walkStep(at, name);
    return { text: `<touch>「${this.labelOf(game.touch?.attackLabel, '使う')}」を1本指でタップ: ${name}</touch><kb|pad>{interact} で${name}に使う</kb|pad>`, role, at: target.markerPosition ?? at, ui: [game.touch?.attackButton] };
  }

  /** Hub の画面を開いて、決まったタブにする。開けていたら inside() の手順 */
  hubStep(tab, label, inside) {
    const { game } = this;
    const { panels } = game;
    if (panels.isOpen && panels.current.kind === 'hub') {
      if (panels.hubTab === tab) return inside();
      return { text: `光っているタブ「${label}」を<kb>クリック</kb><touch>1本指でタップ</touch><pad>[LB]・[RB]で選ぶ</pad>`, ui: [`.panel .tab[data-tab="${tab}"]`] };
    }
    const part = game.factory.giantHub.parts.get(HUB_TAB_PARTS[tab]);
    if (part) return this.machineStep(part, inside);
    const hub = game.hubBuilding;
    return this.interactStep({ at: this.centerOf(hub, 3.4), name: 'Hub', match: (c) => c.building?.id === hub.id });
  }

  machineStep(building, inside) {
    const { panels } = this.game;
    if (panels.isOpen && panels.current.kind === 'machine' && panels.current.context === building.id) return inside();
    return this.interactStep({ at: this.centerOf(building, 2.6), name: this.typeName(building.typeId), match: (c) => c.building?.id === building.id });
  }

  sonarStep(resource) {
    const { game } = this;
    const { seen } = this.memory;
    const id = `sonar_${resource}`;
    if (seen[id]) return null;
    const { sonar, panels } = game;
    if ((sonar.survey || sonar.results.length) && (!sonar.target || sonar.target === resource)) {
      seen[id] = true;
      return null;
    }
    if (panels.isOpen && panels.current.kind === 'sonar') return { text: click(this.name(resource)), role: '選んだ資源のある向きと距離が、画面に印で出ます', ui: [`.sonar-choice[data-resource="${resource}"]`] };
    return this.leaveStep() ?? { text: '{sonar} を押してソナーを開く', role: 'このボタンを使えばソナーが出ます。周りにある資源をいつでも調べられます', ui: [game.touch?.sonarButton] };
  }

  /** いちばん近い鉱床・木。遠くの物へ目移りしないよう、少し覚えておく */
  nearestNode(item) {
    const { game } = this;
    const { position } = game.player;
    const world = game.factory.terrain;
    const cached = this.nodes.get(item);
    const now = performance.now();
    if (cached && now - cached.at < 1500 && this.usableNode(cached.node)) return cached.node;
    const wood = item === 'wood';
    if (!wood && world?.ensureNodesAround && (!cached || Math.hypot(cached.x - position.x, cached.z - position.z) > 60)) world.ensureNodesAround(position.x, position.z, 220);
    let best = null;
    for (const node of (wood ? game.trees : game.factory.resourceNodes).values()) {
      if (node.resource !== item || !this.usableNode(node)) continue;
      const distance = Math.hypot(node.x - position.x, node.z - position.z) - (node === cached?.node ? 6 : 0);
      if (!best || distance < best.distance) best = { node, distance };
    }
    const spot = cached && Math.hypot(cached.x - position.x, cached.z - position.z) <= 60 ? cached : { x: position.x, z: position.z };
    this.nodes.set(item, { node: best?.node, at: now, x: spot.x, z: spot.z });
    return best?.node ?? null;
  }

  usableNode(node) {
    if (!node) return false;
    if (node.tree) return node.wood > 0 && this.game.trees.get(node.id) === node && !this.game.cutTrees.has(node.id);
    return !this.game.factory.minerOnNode(node.id);
  }

  /** 手で採る。target は持ち物に欲しい数 */
  gatherStep(item, target) {
    const { game } = this;
    const have = game.inventory.count(item);
    const count = `（${this.name(item)} ${have} / ${target}）`;
    if (game.inventory.spaceFor(item) <= 0) {
      return { text: '{inventory} で持ち物を開いて、いらない物を Hub の「保管」へ移す', mistake: { reason: '持ち物がいっぱいで、これ以上入りません', fix: 'Hub の「保管」タブに入れると空きができます' }, ...(game.mining.active ? this.leaveStep() : {}) };
    }
    if (game.mining.active) {
      if (game.mining.node?.resource !== item) return { ...this.leaveStep(), mistake: { reason: `いま採っているのは${this.name(game.mining.node?.resource)}です`, fix: `いちど中断して、${this.name(item)}のほうへ行きます` } };
      return { text: `<kb>クリックか {jump}</kb><touch>画面を1本指でタップ</touch><pad>[A]</pad>で採る${count}`, role: '輪が内側の円に重なる瞬間に押すと、多めに採れます', ui: ['.mining__target'] };
    }
    const leave = this.leaveStep();
    if (leave) return leave;
    const node = this.nearestNode(item);
    if (!node) return { text: `${MOVE}で周りを歩いて、${this.name(item)}を探す`, role: '{sonar} のソナーで、ある向きが分かります' };
    const offset = node.tree ? 0.5 : 1;
    const step = this.interactStep({ at: { x: node.x + offset, y: (node.y ?? 0) + (node.tree ? 2.6 : 1.4), z: node.z + offset }, name: node.tree ? '木' : this.name(item), group: node.tree ? 'tree' : 'ore', match: (c) => c.kind === 'node' && c.node.resource === item && this.usableNode(c.node), role: node.tree ? '木からは木材が採れます' : '鉱石は掘ってもなくなりません' });
    return { ...step, text: `${step.text}${count}` };
  }

  /** 手作りのレシピ（Hub のクラフトテーブルか、装備製作台） */
  handRecipe(item) {
    const make = (station) => station.recipes().find((recipe) => recipe.outputs[0].item === item);
    const { handcraft, equipCraft } = this.game;
    const recipe = make(handcraft);
    if (recipe) return { recipe, station: handcraft };
    const equip = make(equipCraft);
    return equip ? { recipe: equip, station: equipCraft } : null;
  }

  /** 欲しい物を、材料までさかのぼって「採る物」と「作る物（作る順）」に分ける */
  plan(needs) {
    const stock = new Map();
    const raw = new Map();
    const crafts = [];
    const want = (item, amount) => {
      const have = stock.get(item) ?? this.game.factory.materials.count(item);
      const used = Math.min(have, amount);
      stock.set(item, have - used);
      const missing = amount - used;
      if (missing <= 0) return;
      const found = this.handRecipe(item);
      if (!found) {
        raw.set(item, (raw.get(item) ?? 0) + missing);
        return;
      }
      const output = found.recipe.outputs[0].amount;
      const runs = Math.ceil(missing / output);
      for (const input of found.recipe.inputs) want(input.item, input.amount * runs);
      stock.set(item, (stock.get(item) ?? 0) + runs * output - missing);
      // 同じ物はまとめて1回で作る（インゴットを2回に分けて作らない）
      const same = crafts.find((craft) => craft.item === item);
      if (same) same.runs += runs;
      else crafts.push({ ...found, item, runs });
    };
    for (const need of needs) if (need.amount > 0) want(need.item, need.amount);
    return { raw, crafts };
  }

  /** 必要な物を持ち物にそろえる（採る → 手作り）。設備にできあがっている物があれば先に取り出す */
  planStep(needs) {
    const { raw, crafts } = this.plan(needs);
    if (!raw.size && !crafts.length) return null;
    const lacking = new Set([...raw.keys(), ...crafts.map((craft) => craft.item)]);
    for (const building of this.game.factory.buildings.values()) {
      if (building.output?.amount >= 5 && lacking.has(building.output.item) && this.game.data.buildings.get(building.typeId).kind === 'processor') return this.takeStep(building, building.output.item);
    }
    const [first] = raw;
    if (first) return this.gatherStep(first[0], this.game.inventory.count(first[0]) + first[1]);
    return this.craftStep(crafts[0], crafts.slice(1).map((craft) => craft.item));
  }

  craftStep({ recipe, station, item, runs }, later = []) {
    const inside = () => {
      const amount = runs * recipe.outputs[0].amount;
      const label = `${this.name(item)}（あと${amount}個）`;
      // 別の物を作り続けているときは、もう足りていて次へ進めることも伝える
      const making = station.holding ? station.selected?.outputs[0].item : null;
      const enough = making && making !== item && !later.includes(making) ? `いま作っている${this.name(making)}は、もう足りています。` : '';
      if (station.selectedId !== recipe.id) return { text: click(this.name(item)), role: `${enough}材料は ${recipe.inputs.map((entry) => `${this.name(entry.item)}×${entry.amount}`).join('・')} です`, ui: [`.panel .craft-tile[data-recipe="${recipe.id}"]`] };
      if (station.holding) return { text: `${label}ができるまで、そのまま作り続ける`, role: '短く押すと、手を離しても続けて作ります', ui: ['.craft-bench__button'] };
      return { text: `<kb>「製作」を長押し（{jump} なら1回押す）</kb><touch>「製作」を1本指で長押し</touch><pad>[X]を長押し</pad>して${label}を作る`, role: '短く押すと、手を離しても続けて作ります', ui: ['.craft-bench__button'], mistake: this.game.inventory.spaceFor(item) < recipe.outputs[0].amount ? { reason: '持ち物がいっぱいで作れません', fix: 'Hub の「保管」タブに、いらない物を入れて空きを作ります' } : null };
    };
    if (station === this.game.handcraft) return this.hubStep('workbench', 'クラフトテーブル', inside);
    const bench = this.find('equipment_workshop') ?? this.game.factory.giantHub.parts.get('equipment');
    return bench ? this.machineStep(bench, inside) : this.ownStep('equipment_workshop');
  }

  deliverStep(needs) {
    const { hub, panels, hud } = this.game;
    if (hub.launch) return this.leaveStep() ?? { text: '打ち上げを見守る', role: 'シャトルが戻ると、新しい設備が使えるようになります', at: this.centerOf(this.game.hubBuilding, 3.4) };
    if (needs.some((entry) => entry.amount > 0)) return this.hubStep('deliver', '納品', () => ({ text: click(this.labelOf(panels.panel.querySelector('.deliver-button'), '持ち物から倉庫へ入れる')), role: '納品した品物は、ロケットの横の倉庫に入ります', ui: ['.panel .deliver-button'] }));
    if (!hub.canLaunch) return this.leaveStep() ?? { text: `前のシャトルが戻るのを待つ（あと${hub.shuttleSecondsLeft}秒）`, role: '戻ったら、次を打ち上げられます' };
    const role = '打ち上げると納品が完了します。シャトルが戻ると、次に使う設備が解放されます';
    if (!panels.isOpen && hud.launchButton && !hud.launchButton.hidden && inputMode() !== 'pad') return { text: click('打ち上げ'), role, ui: [hud.launchButton] };
    return this.hubStep('deliver', '納品', () => ({ text: click('打ち上げ'), role, ui: ['.panel .launch-button--panel'] }));
  }

  /* ---------------- 建築 ---------------- */
  /** 置き場所: near の近くで、平らで、周り margin マスが空いている所。一度決めたら、使えなくなるまで変えない */
  spotFor(key, typeId, near, { margin = 1, rotation = 0 } = {}) {
    const { factory, data } = this.game;
    const def = data.buildings.get(typeId);
    const pole = def.kind === 'pole';
    const fits = (x, z) => {
      if (pole) return factory.checkPlacement(typeId, x, z, 0, { ignoreCost: true }).ok && !factory.grid.get(x, z) && !factory.grid.get(x - 1, z) && !factory.grid.get(x, z - 1) && !factory.grid.get(x - 1, z - 1);
      if (def.core) return factory.checkPlacement(typeId, x, z, 0, { ignoreCost: true }).ok; // 木と岩は建てるときに片付く
      const y = factory.baseLevelFor(def, x, z, rotation);
      if (!factory.checkPlacement(typeId, x, z, rotation, { ignoreCost: true, y }).ok) return false;
      const size = rotatedSize(def.size, rotation);
      for (let dx = -margin; dx < size.width + margin; dx += 1) {
        for (let dz = -margin; dz < size.depth + margin; dz += 1) {
          if (factory.groundTop(x + dx, z + dz) !== y || factory.grid.get(x + dx, z + dz)) return false;
        }
      }
      return true;
    };
    const cached = this.spots.get(key);
    if (cached && fits(cached.x, cached.z)) return cached;
    const size = pole ? { width: 0, depth: 0 } : rotatedSize(def.size, rotation);
    const ox = Math.round(near.x - size.width / 2);
    const oz = Math.round(near.z - size.depth / 2);
    // 見つからないときに毎回探し直さない（1秒に1回まで）
    if (cached?.missing && performance.now() - cached.at < 1000) return null;
    for (const offset of SPIRAL) {
      if (!fits(ox + offset.x, oz + offset.z)) continue;
      const spot = { x: ox + offset.x, z: oz + offset.z, rotation, y: pole ? factory.vertexLevel(ox + offset.x, oz + offset.z) : factory.baseLevelFor(def, ox + offset.x, oz + offset.z, rotation) };
      this.spots.set(key, spot);
      return spot;
    }
    this.spots.set(key, { missing: true, at: performance.now(), x: NaN, z: NaN });
    return null;
  }

  spotPoint(typeId, spot) {
    const def = this.game.data.buildings.get(typeId);
    if (!spot) return this.game.player.position;
    if (def.kind === 'pole') return { x: spot.x, y: spot.y + 2, z: spot.z };
    const center = footprintCenter(spot.x, spot.z, def.size, spot.rotation);
    return { x: center.x, y: spot.y + (def.size.height ?? 1), z: center.z };
  }

  holo(typeId, spot, rotation = spot?.rotation) {
    return spot ? { typeId, x: spot.x, z: spot.z, y: spot.y, rotation: this.game.data.buildings.get(typeId).core ? 0 : rotation ?? 0 } : null; // 巨大Hubは回さない
  }

  /** Hub の前の空き地。Hub の後ろと左右は、あとで Hub が育つ場所なので空けておく */
  yard() {
    const { core } = this.game.factory.giantHub;
    if (core) return { x: core.x + 3, z: core.z + 27 }; // 巨大Hub: 発電機に近い、北の出入口の外
    const hub = this.game.hubBuilding;
    const center = this.centerOf(hub);
    const front = DIRS[hub.rotation];
    return { x: center.x + front.x * 9, z: center.z + front.z * 9 };
  }

  /** その設備が1台も無ければ、Hub の前に置く */
  ownStep(typeId) {
    if (this.find(typeId)) return null;
    return this.placeStep(typeId, () => this.spotFor(typeId, typeId, this.yard()));
  }

  /** 建築の操作で、選んでいる物・モードが違うときの直し方まで。置く準備ができていれば null */
  selectStep(typeId) {
    const { game } = this;
    const { buildMode, panels } = game;
    const def = game.data.buildings.get(typeId);
    if (!buildMode.active) {
      if (panels.isOpen || game.mining.active || game.driving || game.riding) return this.leaveStep();
      return { text: '{build} を押して建築メニューを開く', role: 'このボタンで、いつでも設備を建てられます', ui: ['.hud-topright .btn--build'] };
    }
    if (buildMode.removeMode) return { text: '{remove} をもう一度押して、撤去をやめる', ui: ['.build-palette .palette-remove'], mistake: { reason: 'いまは撤去モードなので、押した物が消えます', fix: '撤去を切ると、置くほうに戻ります' } };
    if (buildMode.selectedTypeId === typeId) return null;
    const category = buildCategoryOf(def);
    const pad = `<pad>[LB]・[RB]で「${def.name}」を選ぶ</pad>`;
    if (buildMode.category !== category) {
      const name = BUILD_CATEGORIES.find((entry) => entry.id === category)?.name ?? '';
      return { text: `<kb>光っているタブ「${name}」をクリック</kb><touch>光っているタブ「${name}」を1本指でタップ</touch>${pad}`, role: `「${def.name}」は「${name}」のタブにあります`, ui: [`.palette-tabs .tab[data-category="${category}"]`] };
    }
    return { text: `<kb>光っている「${def.name}」をクリック</kb><touch>光っている「${def.name}」を1本指でタップ</touch>${pad}`, ui: [`.palette-item[data-type="${typeId}"]`] };
  }

  /** 設備を1つ置く。spot は置き場所か、それを返す関数。strict なら向きも合わせてもらう */
  placeStep(typeId, spotOrFind, { strict = false, role = '', teachRotate = false, teachCost = false } = {}) {
    const { game } = this;
    const { buildMode, factory, data, hub } = game;
    const def = data.buildings.get(typeId);
    if (!factory.isUnlocked(typeId)) {
      if (hub.shuttle) return this.leaveStep() ?? { text: `シャトルが戻るのを待つ（あと${hub.shuttleSecondsLeft}秒）`, role: `戻ると「${def.name}」が使えるようになります`, at: this.centerOf(game.hubBuilding, 3.4) };
      return null;
    }
    if (!factory.materials.hasAll(def.cost ?? [])) return this.planStep(def.cost.map((entry) => ({ ...entry })));
    const spot = typeof spotOrFind === 'function' ? spotOrFind() : spotOrFind;
    const at = spot ? this.spotPoint(typeId, spot) : null;
    if (at && !buildMode.active && this.distanceTo(at) > 14) return this.walkStep(at, '光る印');
    const rotation = strict ? spot?.rotation : buildMode.rotation;
    const holo = this.holo(typeId, spot, rotation);
    const select = this.selectStep(typeId);
    if (select) return { role, ...select, holo, at: buildMode.active ? at : null };
    if (teachCost && !this.once(`cost_${typeId}`, 4000)) {
      const cost = def.cost.map((entry) => `${this.name(entry.item)} ${factory.materials.count(entry.item)} / ${entry.amount}`).join('・');
      return { text: `素材を確かめる: ${cost}。そろっています`, role: '設備の名前の下に、大きさと必要な素材が出ます。足りない設備は置けません', ui: [`.palette-item[data-type="${typeId}"]`], holo, at };
    }
    const cursor = buildMode.cursor;
    const check = cursor ? buildMode.lastCheck : null;
    // 置いた直後は、照準がいま置いた設備に重なっているだけなので、間違いとは言わない
    const mistake = check && !check.ok && this.cursorKey() !== this.placedAt ? this.explain(check.reason) : null;
    if (strict && buildMode.rotation !== spot.rotation) return { text: '{rotate} を押して、向きをホログラムに合わせる', role: '橙の矢印が出口、青緑の矢印が入口です', ui: ['.build-palette .palette-rotate'], holo, at };
    if (teachRotate && !this.once(`rotate_${typeId}`, 6000, this.rotatedSince(typeId))) return { text: '{rotate} を押すと、向きが回る', role: '白い帯のある側が正面です。好きな向きでかまいません', ui: ['.build-palette .palette-rotate'], holo, at };
    const aimed = cursor && spot && cursor.x === spot.x && cursor.z === spot.z;
    const touchReady = inputMode() === 'touch' && cursor && check?.ok;
    if (touchReady && (aimed || !strict)) return { text: click('設置する'), role: '置く場所を変えたいときは、もう一度地面を1本指でタップします。2本指で画面を動かせます', ui: ['.build-palette .btn--primary'], holo, at };
    return {
      text: `<kb>ホログラムの所をクリックして置く</kb><touch>ホログラムの所を1本指でタップ</touch><pad>[LS]で照準をホログラムに合わせて[A]で置く</pad>`,
      role: role || '緑なら置けます。赤のときは置けません',
      holo, at, mistake,
    };
  }

  cursorKey() {
    const { cursor } = this.game.buildMode;
    return cursor ? `${cursor.x},${cursor.z}` : '';
  }

  rotatedSince(typeId) {
    const { rotation } = this.game.buildMode;
    this.rotationAt ??= {};
    this.rotationAt[typeId] ??= rotation;
    return this.rotationAt[typeId] !== rotation;
  }

  /** 置けない理由（factory の判定の文）に、直し方を付ける */
  explain(reason) {
    if (!reason) return null;
    const fixes = [
      [/重なって|すでに/, '何もない所へずらします。じゃまな設備は {remove} で消せます'],
      [/坂|高さ|地面より/, '平らな所へずらします'],
      [/鉱床/, '鉱床の上にぴったり重ねます。ホログラムの所が鉱床です'],
      [/素材が足りません/, '足りない素材を集めてから、もう一度置きます'],
      [/間に電柱/, '設備から電柱、電柱から設備の順につなぎます'],
      [/長すぎ/, '間にもう1本、電柱を立てます'],
      [/接続口|つなぐ|電柱か/, '矢印の出ている電柱か設備を選びます'],
      [/ワールドの外/, '内側へずらします'],
    ];
    return { reason, fix: fixes.find(([pattern]) => pattern.test(reason))?.[1] ?? 'ホログラムの所に合わせます' };
  }

  /* ---------------- 電気 ---------------- */
  fuelStep(source) {
    if (!source) return this.ownStep('biomass_burner');
    if ((source.fuel?.amount ?? 0) > 0 || (source.fuelEnergy ?? 0) > 1) return null;
    if (this.game.inventory.count('wood') < 1) return this.gatherStep('wood', 10);
    const inside = () => ({ text: click(`${this.name('wood')}を入れる`), role: '木材を燃やして電気を作ります。使った分だけ減ります', ui: ['.panel .fuel-button[data-item="wood"]'] });
    if (source === this.game.hubBuilding) return this.hubStep('power', '発電所', inside);
    return this.machineStep(source, inside);
  }

  /** source から target まで、電柱と電線でつなぐ（遠ければ電柱を継ぎ足す） */
  powerStep(source, target) {
    if (!source || !target) return null;
    const { factory, data } = this.game;
    const { power } = factory;
    // networkOf には電柱が入らないので、つながりは節の根（nodeRoot）で見る
    const rootOf = (building) => power.nodeRoot?.(building.id) ?? building.id;
    const net = rootOf(source);
    if (net === rootOf(target)) return null;
    const pointOf = (building) => connectorPoint(data.buildings.get(building.typeId), building);
    const goal = pointOf(target);
    const far = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
    const poles = [...factory.buildings.values()].filter((building) => data.buildings.get(building.typeId).kind === 'pole');
    const joined = [source, ...poles.filter((pole) => rootOf(pole) === net)];
    joined.sort((a, b) => far(pointOf(a), goal) - far(pointOf(b), goal));
    const end = joined[0];
    const from = pointOf(end);
    const reach = POLE_SPAN + 6;
    if (end !== source && far(from, goal) <= reach) return this.wireStep(end, target);
    const loose = poles.filter((pole) => !joined.includes(pole) && far(from, pointOf(pole)) <= reach && (far(pointOf(pole), goal) < far(from, goal) || far(pointOf(pole), goal) <= reach));
    loose.sort((a, b) => far(pointOf(a), goal) - far(pointOf(b), goal));
    if (loose.length) return this.wireStep(end, loose[0]);
    // 次の電柱の場所: 届くなら相手の手前、遠ければ POLE_SPAN だけ進んだ所
    const distance = far(from, goal);
    const along = distance <= reach ? Math.max(distance * 0.5, distance - 3) : POLE_SPAN;
    const ratio = distance > 0 ? along / distance : 0;
    const near = { x: from.x + (goal.x - from.x) * ratio, z: from.z + (goal.z - from.z) * ratio };
    return this.placeStep('power_pole', () => this.spotFor(`pole_${end.id}_${target.id}`, 'power_pole', near), { role: '設備どうしは直接つなげないので、間に電柱を立てます' });
  }

  wireStep(a, b) {
    const { game } = this;
    const { buildMode, data, factory } = game;
    const def = data.buildings.get('power_wire');
    const label = (building) => this.typeName(building.typeId);
    const point = (building) => connectorPoint(data.buildings.get(building.typeId), building);
    if (!factory.materials.hasAll(def.cost ?? [])) return this.planStep(def.cost.map((entry) => ({ ...entry })));
    if (!buildMode.active && this.distanceTo(point(a)) > 16 && this.distanceTo(point(b)) > 16) return this.walkStep(point(a), label(a));
    const select = this.selectStep('power_wire');
    if (select) return select;
    const started = buildMode.lineStart?.anchorId;
    if (started && started !== a.id && started !== b.id) return { text: '{cancel} で始点を取り消す', ui: ['.build-palette .palette-cancel'], mistake: { reason: `いまの始点は「${label(factory.buildings.get(started))}」で、つなぎたい所と違います`, fix: `取り消して、「${label(a)}」から選び直します` } };
    const wanted = started === a.id ? b : a;
    const cursor = buildMode.cursor;
    const aimed = cursor?.anchorId === wanted.id;
    const name = `「${label(wanted)}」の接続口（矢印）`;
    const role = started ? 'つながると、電気が流れます' : '電線は、始点と終点の2か所を選んで引きます';
    if (inputMode() === 'touch' && aimed) return { text: click(started ? '終点を決定' : '始点を決定'), role, at: point(wanted), ui: ['.build-palette .btn--primary'] };
    const check = started && cursor?.anchorId && cursor.anchorId !== started && !aimed ? buildMode.lastCheck : null;
    return { text: `<kb>${name}をクリック</kb><touch>${name}を1本指でタップ</touch><pad>[LS]で照準を${name}に合わせて[A]</pad>`, role, at: point(wanted), mistake: check && !check.ok ? this.explain(check.reason) : null };
  }

  /** 電気が来ていない設備の理由と直し方 */
  noPower(building) {
    if (!building || building.powered !== false || !building.wantsPower) return null;
    const stats = this.game.factory.power.networkStatsOf(building);
    if (!stats) return { reason: `${this.typeName(building.typeId)}に電線がつながっていません`, fix: '電柱から接続口（背面の矢印）へ電線を引きます' };
    return { reason: `${this.typeName(building.typeId)}に電気が足りていません`, fix: '発電機に木材を足すか、発電機を増やします' };
  }

  /* ---------------- 設備で作る ---------------- */
  recipeStep(building, recipeId) {
    if (!building || building.recipeId === recipeId) return null;
    const recipe = this.game.data.recipes.get(recipeId);
    return this.machineStep(building, () => ({ text: `「レシピ」を${PRESS}して「${recipe.name}」に変える`, role: `いまは「${this.game.data.recipes.get(building.recipeId)?.name ?? 'なし'}」です。同じ設備でも、レシピを変えると別の物を作れます`, ui: [`#recipe-${building.id}`] }));
  }

  takeStep(building, item) {
    return this.machineStep(building, () => ({ text: click('取り出す'), role: `できあがった${this.name(item)}が持ち物に入ります`, ui: ['.panel .take-button'] }));
  }

  produceNeeds(needs, via) {
    for (const need of needs) {
      const step = this.produceStep(need.item, need.amount, via);
      if (step) return step;
    }
    return null;
  }

  /** item を amount 個、設備（via = 品物→設備）を使って持ち物にそろえる */
  produceStep(item, amount, via) {
    const { game } = this;
    const have = game.inventory.count(item);
    if (have >= amount) return null;
    if (!via[item]) return this.planStep([{ item, amount }]);
    const building = this.find(via[item]);
    if (!building) return this.ownStep(via[item]);
    const recipe = game.data.recipesForBuilding(building.typeId).find((entry) => entry.outputs[0].item === item);
    const missing = amount - have;
    const made = building.output?.item === item ? building.output.amount : 0;
    if (made >= missing) return this.takeStep(building, item);
    // 前に作った別の物が出口に残っていると動かない
    if (building.output?.amount > 0 && building.output.item !== item) return { ...this.takeStep(building, building.output.item), mistake: { reason: `出口に${this.name(building.output.item)}が残っていると、次を作れません`, fix: '先に取り出します' } };
    const recipeStep = this.recipeStep(building, recipe.id);
    if (recipeStep) return recipeStep;
    const [input] = recipe.inputs;
    const runs = Math.ceil((missing - made) / recipe.outputs[0].amount);
    const inside = building.inputs?.[input.item] ?? 0;
    const lacking = runs * input.amount - inside;
    if (lacking > 0) {
      const upstream = this.produceStep(input.item, lacking, via);
      if (upstream) return upstream;
      return this.machineStep(building, () => ({ text: click(this.labelOf(game.panels.panel.querySelector('.insert-button'), '材料を投入')), role: `${this.name(input.item)}を入れると、${this.name(item)}を作り始めます`, ui: ['.panel .insert-button'] }));
    }
    const mistake = this.noPower(building);
    const source = this.find('biomass_burner');
    if (mistake) return (game.hubGenerator ? this.fuelStep(game.hubGenerator) : null) ?? (source ? this.fuelStep(source) : null) ?? { text: 'Hub か発電機の燃料と、電線のつながりを確かめる', at: this.centerOf(building, 2.6), mistake };
    const text = `${this.name(item)}ができあがるまで待つ（${have + made} / ${amount}）`;
    if (game.panels.isOpen && game.panels.current.context === building.id) return { text, role: '画面を閉じても、設備は動き続けます' };
    return this.leaveStep() ?? { text, role: '待っている間に、木や鉱石を集めておけます', at: this.centerOf(building, 2.6) };
  }

  /* ---------------- 自動化のライン ---------------- */
  /** 一列に並ぶ置き場所を探す: 採掘機 → （ベルト）→ 製錬炉 → （ベルト）→ 製作機 */
  planLine(node) {
    const { factory, data, player } = this.game;
    const types = ['miner', 'smelter', 'constructor'];
    let best = null;
    for (let rotation = 0; rotation < 4; rotation += 1) {
      const spots = {};
      let ok = true;
      let y = null;
      let start = null; // 次の設備の搬入口のマス
      for (const typeId of types) {
        const def = data.buildings.get(typeId);
        const zero = worldPorts(def, { x: 0, z: 0, y: 0, rotation });
        const entry = zero.find((port) => port.io === 'in');
        const exit = zero.find((port) => port.io === 'out');
        const at = start ? { x: start.x - entry.x, z: start.z - entry.z } : { x: node.x, z: node.z };
        const level = factory.baseLevelFor(def, at.x, at.z, rotation);
        y ??= level;
        if (level !== y || !factory.checkPlacement(typeId, at.x, at.z, rotation, { ignoreCost: true, y: level }).ok) {
          ok = false;
          break;
        }
        spots[typeId] = { ...at, y: level, rotation };
        const out = { x: at.x + exit.x, z: at.z + exit.z };
        for (let i = 1; i <= BELT_GAP && typeId !== 'constructor'; i += 1) {
          const cell = stepCell(out, exit.side, i);
          if (factory.grid.get(cell.x, cell.z) || factory.groundTop(cell.x, cell.z) !== y) ok = false;
        }
        if (!ok) break;
        start = stepCell(out, exit.side, BELT_GAP + 1);
      }
      if (!ok) continue;
      const end = spots.constructor;
      const distance = Math.hypot(end.x - player.position.x, end.z - player.position.z);
      if (!best || distance < best.distance) best = { spots, distance };
    }
    return best?.spots ?? null;
  }

  /** 今のライン { spots, miner, smelter, constructor_ }。置き終わった設備は、場所が少しずれていてもその物を使う */
  line() {
    const { factory, player } = this.game;
    const copper = (building) => factory.resourceNodes.get(building.nodeId)?.resource === 'copper_ore';
    const miners = [...factory.buildings.values()].filter((building) => building.typeId === 'miner' && copper(building));
    const [miner] = miners;
    if (!this.linePlan || (miner && this.linePlan.nodeId !== miner.nodeId) || (!miner && !this.usableNode(factory.resourceNodes.get(this.linePlan.nodeId)))) {
      if (this.linePlanAt && performance.now() - this.linePlanAt < 2000) return null;
      this.linePlanAt = performance.now();
      this.linePlan = null;
      if (miner) {
        // 自分で置いた採掘機: その向きのまま先を並べる
        this.linePlan = { nodeId: miner.nodeId, spots: this.planFrom(miner) };
      } else {
        factory.terrain?.ensureNodesAround?.(player.position.x, player.position.z, 220);
        const nodes = [...factory.resourceNodes.values()].filter((node) => node.resource === 'copper_ore' && this.usableNode(node))
          .map((node) => ({ node, distance: Math.hypot(node.x - player.position.x, node.z - player.position.z) }))
          .sort((a, b) => a.distance - b.distance).slice(0, 12);
        for (const { node } of nodes) {
          const spots = this.planLine(node);
          if (!spots) continue;
          this.linePlan = { nodeId: node.id, spots };
          break;
        }
      }
      if (!this.linePlan) return null;
    }
    const { spots } = this.linePlan;
    const near = (typeId) => {
      if (!spots[typeId]) return null;
      let best = null;
      for (const building of factory.buildings.values()) {
        if (building.typeId !== typeId) continue;
        const distance = Math.hypot(building.x - spots[typeId].x, building.z - spots[typeId].z);
        if (distance <= 4 && (!best || distance < best.distance)) best = { building, distance };
      }
      return best?.building ?? null;
    };
    // もうベルトでつないだ物があれば、場所によらずそれを使う
    const smelter = this.linkedTo(miner, 'smelter') ?? near('smelter');
    return { spots, miner: miner ?? null, smelter, constructor_: this.linkedTo(smelter, 'constructor') ?? near('constructor') };
  }

  /** from の搬出口からベルトをたどって着いた設備（typeId の物だけ） */
  linkedTo(from, typeId) {
    const { conveyor, buildings } = this.game.factory;
    let last = from;
    for (let i = 0; last && i < 400; i += 1) {
      last = (conveyor.outLinks.get(last.id) ?? []).find(Boolean)?.building;
      if (last && last.typeId === typeId && buildings.has(last.id)) return last;
    }
    return null;
  }

  /** 置いてある採掘機の出口から先の、製錬炉と製作機の置き場所 */
  planFrom(miner) {
    const { factory, data } = this.game;
    const spots = { miner: { x: miner.x, z: miner.z, y: miner.y ?? 0, rotation: miner.rotation } };
    const { rotation } = miner;
    const exit = worldPorts(data.buildings.get('miner'), miner).find((port) => port.io === 'out');
    let start = stepCell(exit, exit.side, BELT_GAP + 1);
    for (const typeId of ['smelter', 'constructor']) {
      const def = data.buildings.get(typeId);
      const ports = worldPorts(def, { x: 0, z: 0, y: 0, rotation });
      const entry = ports.find((port) => port.io === 'in');
      const out = ports.find((port) => port.io === 'out');
      const x = start.x - entry.x;
      const z = start.z - entry.z;
      const y = factory.baseLevelFor(def, x, z, rotation);
      const fits = factory.checkPlacement(typeId, x, z, rotation, { ignoreCost: true, y }).ok;
      // まっすぐ先に置けなければ、近くの空き地（ベルトは曲げて引く）
      const spot = fits ? { x, z, y, rotation } : this.spotFor(`line_${typeId}_${miner.id}`, typeId, { x, z }, { margin: 2, rotation });
      if (!spot) continue;
      spots[typeId] = spot;
      start = stepCell({ x: spot.x + out.x, z: spot.z + out.z }, rotation, BELT_GAP + 1);
    }
    return spots;
  }

  lineStep(next) {
    const line = this.line();
    if (!line) return this.leaveStep() ?? { text: `${MOVE}で周りを歩いて、広い所にある銅の鉱床を探す`, role: '{sonar} のソナーで、ある向きが分かります' };
    return next(line);
  }

  /** 遠い鉱床へ何度も往復しないよう、出かける前にまとめて用意する（一度そろったら、あとは足りない分だけ） */
  lineMaterialsStep() {
    const { seen } = this.memory;
    if (seen.line_materials) return null;
    return this.lineStep((line) => {
      const { data, factory, hubGenerator } = this.game;
      const total = new Map();
      const add = (typeId, count) => {
        for (const entry of data.buildings.get(typeId).cost ?? []) total.set(entry.item, (total.get(entry.item) ?? 0) + entry.amount * count);
      };
      if (!factory.isUnlocked('miner')) return this.placeStep('miner', null);
      for (const typeId of ['miner', 'smelter', 'constructor']) add(typeId, 1);
      add('belt_mk1', BELT_GAP * 2);
      const source = this.centerOf(this.find('biomass_burner') ?? hubGenerator);
      const poles = Math.ceil(Math.hypot(source.x - line.spots.miner.x, source.z - line.spots.miner.z) / POLE_SPAN) + 1;
      add('power_pole', poles);
      add('power_wire', poles + 3);
      const step = this.planStep([...total].map(([item, amount]) => ({ item, amount })));
      if (!step) seen.line_materials = true;
      return step && { ...step, role: step.role || `採掘機・ベルト・電柱${poles}本・電線の分を、まとめて用意します` };
    });
  }

  /** from の搬出口から to の搬入口までベルトを引く */
  beltStep(from, to) {
    if (!from || !to) return null;
    const { game } = this;
    const { factory, data, buildMode } = game;
    const { conveyor } = factory;
    const exit = worldPorts(data.buildings.get(from.typeId), from).find((port) => port.io === 'out');
    const entry = worldPorts(data.buildings.get(to.typeId), to).find((port) => port.io === 'in');
    const goal = portOutsideCell(entry);
    const into = opposite(entry.side);
    let cell = portOutsideCell(exit);
    let last = from;
    const visited = new Set();
    for (;;) {
      const link = (conveyor.outLinks.get(last.id) ?? []).find(Boolean);
      if (!link || visited.has(link.building.id)) break;
      if (link.building.id === to.id) return null;
      visited.add(link.building.id);
      last = link.building;
      if (data.buildings.get(last.typeId).kind !== 'belt') break;
      cell = stepCell(last, last.rotation);
    }
    const fromName = this.typeName(from.typeId);
    const toName = this.typeName(to.typeId);
    const at = (target) => ({ x: target.x + 0.5, y: (target.y ?? factory.groundTop(target.x, target.z)) + 0.8, z: target.z + 0.5 });
    const occupant = factory.buildings.get(factory.space.get(cell.x, exit.y, cell.z));
    if (occupant) {
      const belt = data.buildings.get(occupant.typeId).kind === 'belt';
      const mistake = belt
        ? { reason: 'ベルトの向きが違うか、途中で切れています', fix: `消して、${fromName}の橙の矢印から${toName}の青緑の矢印へ向かって引き直します` }
        : { reason: `「${this.typeName(occupant.typeId)}」がすぐ隣にあります。隣どうしでは、品物は渡りません`, fix: '消して、間を空けて置き直し、ベルトコンベアでつなぎます' };
      if (!buildMode.active) return { ...(this.selectStep('belt_mk1')), at: at(cell), mistake };
      if (!buildMode.removeMode) return { text: '{remove} を押して、撤去にする', ui: ['.build-palette .palette-remove'], at: at(cell), mistake };
      return { text: '印の所を<kb>クリック</kb><touch>1本指でタップ</touch><pad>[LS]で照準に合わせて[A]</pad>して消す', at: at(cell), mistake };
    }
    const path = this.beltPath({ ...cell, y: exit.y }, goal, into, last === from ? exit.side : last.rotation);
    if (!path) return { text: '{remove} でじゃまな物を消して、ベルトの通り道を空ける', at: at(goal), ui: ['.build-palette .palette-remove'], mistake: { reason: `${fromName}から${toName}まで、ベルトを通せるすき間がありません`, fix: 'じゃまな設備を消すか、間を空けて置き直します' } };
    const cost = data.buildings.get('belt_mk1').cost ?? [];
    if (!factory.materials.hasAll(cost.map((entry_) => ({ ...entry_, amount: entry_.amount * path.length })))) return this.planStep(cost.map((entry_) => ({ item: entry_.item, amount: entry_.amount * path.length })));
    const holo = { belt: path };
    if (!buildMode.active && this.distanceTo(at(path[0])) > 14) return this.walkStep(at(path[0]), fromName);
    const role = '設備どうしは、必ずベルトコンベアでつなぎます。橙の矢印（出口）から、青緑の矢印（入口）へ向かって引きます';
    const select = this.selectStep('belt_mk1');
    if (select) return { role, ...select, holo, at: buildMode.active ? at(path[0]) : null };
    if (path.length === 1) {
      const [only] = path;
      if (buildMode.rotation !== only.dir) return { text: '{rotate} を押して、矢印の向きに合わせる', role, holo, at: at(only), ui: ['.build-palette .palette-rotate'] };
    }
    const end = path[path.length - 1];
    if (buildMode.lineStart) {
      const right = buildMode.lineStart.x === path[0].x && buildMode.lineStart.z === path[0].z;
      return {
        text: '<kb>矢印の終わりをクリック</kb><touch>矢印の終わりをタップして「終点を決定」</touch><pad>照準を矢印の終わりに合わせて[A]</pad>', role, holo, at: at(end),
        ui: buildMode.cursor?.x === end.x && buildMode.cursor?.z === end.z ? ['.build-palette .btn--primary'] : [],
        mistake: right ? null : { reason: '始点が、出口の前ではありません', fix: '{cancel} で取り消して、矢印の始まりから引き直します' },
      };
    }
    const mistake = this.directBlockedAt && performance.now() - this.directBlockedAt < 12000 ? { reason: '隣どうしに置いても、品物は渡りません', fix: '間を空けて、ベルトコンベアでつなぎます' } : null;
    return { text: '<kb>矢印の始まりから終わりまで、ドラッグしてなぞる</kb><touch>矢印の始まりから終わりまで、1本指でなぞる</touch><pad>矢印の始まりで[A]を押したまま、[LS]で終わりまで動かす</pad>', role, holo, at: at(path[0]), mistake };
  }

  /** ベルトの道筋（幅優先）。最後は into の向きで入口へ入る。返り値 [{x,y,z,dir}] */
  beltPath(start, goal, into, startDir) {
    const { factory } = this.game;
    const free = (x, z) => !factory.space.get(x, start.y, z) && !factory.grid.get(x, z) && factory.groundTop(x, z) === start.y;
    if (!free(start.x, start.z)) return null;
    const box = { x0: Math.min(start.x, goal.x) - 6, x1: Math.max(start.x, goal.x) + 6, z0: Math.min(start.z, goal.z) - 6, z1: Math.max(start.z, goal.z) + 6 };
    const key = (x, z, dir) => `${x},${z},${dir}`;
    const queue = [{ x: start.x, z: start.z, dir: startDir, prev: null }];
    const seen = new Set([key(start.x, start.z, startDir)]);
    for (let head = 0; head < queue.length && head < 6000; head += 1) {
      const now = queue[head];
      if (now.x === goal.x && now.z === goal.z && now.dir === into) {
        const cells = [];
        for (let node = now; node; node = node.prev) cells.unshift({ x: node.x, z: node.z, y: start.y, dir: node.dir });
        // ベルトの向きは「次のマスへ出る向き」
        return cells.map((cell, index) => ({ ...cell, dir: cells[index + 1]?.dir ?? into }));
      }
      for (const dir of [now.dir, 0, 1, 2, 3]) {
        if (dir === opposite(now.dir)) continue;
        const x = now.x + DIRS[dir].x;
        const z = now.z + DIRS[dir].z;
        if (x < box.x0 || x > box.x1 || z < box.z0 || z > box.z1 || seen.has(key(x, z, dir)) || !free(x, z)) continue;
        seen.add(key(x, z, dir));
        queue.push({ x, z, dir, prev: now });
      }
    }
    return null;
  }

  /* ---------------- 釣り ---------------- */
  fishStep(left) {
    const { game } = this;
    const { hotbar, fishing } = game;
    const leave = this.leaveStep();
    if (leave) return leave;
    const count = `（あと${left}匹）`;
    if (hotbar.equipOf(hotbar.selectedEntry)?.type !== 'fishing') {
      return this.holdStep('fishing_rod', '画面の下の枠がホットバーです。持つ物をここで替えます');
    }
    const use = '<kb>クリック</kb><touch>光っているボタンをタップ</touch><pad>{attack}</pad>';
    const ui = [game.touch?.attackButton];
    if (fishing.state) {
      return fishing.state.phase === 'bite'
        ? { text: `いま${use}して引き上げる${count}`, ui }
        : { text: `浮きが沈むまで待つ${count}`, role: '沈んだ瞬間に押すと釣れます。早すぎると逃げます', at: fishing.state };
    }
    const range = hotbar.equipOf(hotbar.selectedEntry).range ?? 6;
    if (this.fishableAt !== undefined && performance.now() - this.fishableAt.at < 600) {
      if (this.fishableAt.ok) return { text: `水に向かって${use}し、浮きを投げる${count}`, ui };
    } else {
      this.fishableAt = { at: performance.now(), ok: Boolean(fishing.findWater(range).cell) };
      if (this.fishableAt.ok) return { text: `水に向かって${use}し、浮きを投げる${count}`, ui };
    }
    const water = this.nearestWater();
    if (water) return this.walkStep(water, '水辺');
    return { text: `${MOVE}で海か川を探す`, role: '海・海辺・川で釣れます。池では釣れません' };
  }

  /** いちばん近い釣れる水。巨大ワールドの地形は作るのが重いので、少しずつ外へ広げて調べる */
  nearestWater() {
    const { game } = this;
    const { terrain } = game.factory;
    const { position } = game.player;
    if (!terrain?.isLake) return null;
    const search = this.water ??= { x: position.x, z: position.z, radius: 0, index: 0, found: null };
    if (search.found) return search.found;
    if (Math.hypot(position.x - search.x, position.z - search.z) > 80) {
      this.water = null;
      return null;
    }
    for (let tries = 0; tries < 30 && search.radius <= 260; tries += 1) {
      const around = Math.max(1, Math.round((search.radius * Math.PI * 2) / 8));
      const angle = (search.index / around) * Math.PI * 2;
      const x = Math.floor(search.x + Math.cos(angle) * search.radius);
      const z = Math.floor(search.z + Math.sin(angle) * search.radius);
      if (terrain.isLake(x, z) && game.fishing.fishable(x, z)) {
        search.found = { x: x + 0.5, y: (terrain.level?.(x, z) ?? 0) + 1, z: z + 0.5 };
        return search.found;
      }
      search.index += 1;
      if (search.index >= around) {
        search.index = 0;
        search.radius += 8;
      }
    }
    return null;
  }
}
