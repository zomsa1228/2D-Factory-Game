/**
 * titleScreen.js
 * ゲーム開始前のタイトル画面（2026-12-05 ユーザー指示「どでかいタイトルの右下に ニューゲーム／ロード／オプション。背景画像は送ったやつ」
 * 「とりあえずタイトルだけ出して、ゲーム開始時にロード入る感じで」）。
 *
 * - ページを開いたらこの画面だけを出す。ゲーム（Babylon・ワールド）はまだ作らない。
 *   ニューゲーム・ロードで始めるときに onStart を呼び、main.js が読み込み画面を出してワールドを作る
 * - 背景はユーザー提供の主人公のループ動画（images/title-loop.mp4、9秒・音なし）。タイトル画面の背景専用。
 *   動画が流れ始めるまでと、流せないとき（動きを減らす設定・データ節約・省電力など）は、同じ絵の静止画
 *   （images/title-bg.webp）を見せる
 * - ニューゲーム: 大きさ・シード・チュートリアルを選び、数値エディタも開ける（ここだけ。2026-12-30 ユーザー決定）（ブラウザ内セーブがあれば2回押しで上書きを確かめる）
 * - ロード: 前回の続き（ブラウザ内セーブ）・JSONファイル・貼り付け・動作テスト用セーブ。どれもワールドを作ってから読み込む
 * - オプション: ゲームと同じオプション画面（panels 'options'）を、ゲームの代わりの最小限の部品（設定・効果音）で開く。
 *   Mod の追加・削除はゲームのデータを読み込むときに効くのでタイトルでは出さない
 * - 操作: マウス・タッチ、キーボード（↑↓/W S で選ぶ・Enter/Space で決定・Esc で戻る）、
 *   コントローラー（十字・左スティックで選ぶ・A 決定・B 戻る・LB RB タブ。ゲームの gamepad.js はまだ無いのでここで読む）
 */
import { el } from './dom.js';
import { icon } from './icons.js';
import { padHint, setBindingResolvers } from './padGlyphs.js';
import { refreshGuides, watchInputMode } from './inputGuide.js';
import { seedFromText, cleanWorldName, WORLD_NAME_MAX, TUTORIAL_MODES, tutorialSettings } from '../systems/worldSession.js';
import { showEndlessWorldDialog } from './endlessWorldDialog.js';
import { Panels } from './panels.js';
import { TuningEditor } from '../editor/tuningEditor.js';
import { applyUiInsets, GameSettings } from '../systems/gameSettings.js';
import { setViewScaleSetting } from './viewScale.js';
import { AudioSystem } from '../core/audio.js';
import { readPad, PAD } from '../input/gamepad.js';
import { saveStore } from '../core/saveStore.js';
import { progressText } from '../systems/hub.js';
import { OLD_SAVE_MESSAGE, SAVE_FORMAT, SAVE_VERSION } from '../systems/saveSystem.js';

export const GAME_TITLE = 'Logistories';
const TITLE_VIDEO = 'images/title-loop.mp4';
/** 動画をもう一度流してよい操作（ブラウザが「触れた」と認めるもの） */
const VIDEO_GESTURES = ['touchend', 'pointerup', 'click', 'keydown'];
const PAD_NAME_OF = Object.fromEntries(Object.entries(PAD).map(([name, index]) => [index, name]));
const NAV_DELAY = 0.38;
const NAV_REPEAT = 0.11;

/** タイトルを飛ばすか（?title=0、?seed= で決まったワールド、ゲーム内の新規作成・別ワールドの読み込みで開き直したとき） */
export function shouldSkipTitle(pendingWorld) {
  const params = new URLSearchParams(location.search);
  return Boolean(pendingWorld) || params.get('title') === '0' || params.has('seed');
}

const isTouchOnly = () => Boolean(window.matchMedia?.('(hover: none) and (pointer: coarse)').matches);

/** ファイルの中身を data: の文字列にする */
function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

export class TitleScreen {
  /**
   * @param {HTMLElement} root
   * @param {{ onStart: (start: object) => void }} options
   */
  constructor(root = document.body, { onStart }) {
    this.onStart = onStart;
    this.view = 'menu';
    this.padMode = false;
    /** 効果音（ゲームを始めたらそのままゲームが使う） */
    this.audio = new AudioSystem('sounds/');
    // タイトルが出た瞬間に起動の音を1回（自動再生が止められた端末では最初のタップ・クリック・キーで鳴る。2026-12-17）
    this.audio.playStartup('welcome');
    this.config = null;
    /** フェーズの名前（セーブには番号だけが入っている） */
    this.phases = [];
    this.biomes = [];
    const loadJson = (path) => fetch(path).then((response) => response.json());
    this.configReady = Promise.all([
      loadJson('data/systems/config.json').then((config) => { this.config = config; }).catch(() => {}),
      loadJson('data/phases/phases.json').then((file) => { this.phases = file.phases ?? []; }).catch(() => {}),
      loadJson('data/world/biomes.json').then((file) => { this.biomes = file.biomes ?? []; }).catch(() => {}),
    ]);

    const item = (index, label, onclick) => el('button', { class: 'title-menu__item', type: 'button', onclick: () => {
      this.click();
      onclick();
    } }, [
      el('span', { class: 'title-menu__index', text: index }),
      el('span', { class: 'title-menu__label', text: label }),
    ]);
    this.menu = el('nav', { class: 'title-menu', 'aria-label': 'タイトルメニュー' }, [
      item('01', 'ニューゲーム', () => this.showNewGame()),
      item('02', 'ロード', () => this.showLoad()),
      item('03', 'オプション', () => this.openOptions()),
      item('04', 'ベンチマーク', () => this.start({ kind: 'benchmark' })),
    ]);
    this.sub = el('section', { class: 'title-newgame', hidden: true });

    this.hints = el('div', { class: 'title-hints' }, [
      el('span', { class: 'kb-only title-hints__kb', text: '↑↓ 選ぶ　Enter 決定　Esc 戻る' }),
      padHint('A', '決定', 'title-hints__pad'),
      padHint('B', '戻る', 'title-hints__pad'),
    ]);

    // 背景の静止画。動画はこの上に重ねる
    const still = el('img', {
      class: 'title-screen__bg-media',
      src: 'images/title-bg.webp',
      alt: '',
      decoding: 'async',
      draggable: 'false',
    });
    this.background = el('div', { class: 'title-screen__bg', 'aria-hidden': 'true' }, [still]);

    this.root = el('div', { class: 'title-screen is-ready', role: 'dialog', 'aria-modal': 'true', 'aria-label': GAME_TITLE }, [
      this.background,
      el('div', { class: 'title-screen__shade', 'aria-hidden': 'true' }),
      el('div', { class: 'title-screen__frame', 'aria-hidden': 'true' }, [
        el('span', { class: 'title-corner title-corner--tl' }),
        el('span', { class: 'title-corner title-corner--tr' }),
        el('span', { class: 'title-corner title-corner--bl' }),
        el('span', { class: 'title-corner title-corner--br' }),
      ]),
      el('div', { class: 'title-screen__content' }, [
        el('header', { class: 'title-brand' }, [
          el('div', { class: 'title-brand__eyebrow' }, [
            el('span', { class: 'title-brand__tick', 'aria-hidden': 'true' }),
            el('span', { text: 'Logistics × Stories' }),
          ]),
          el('h1', { class: 'title-brand__name', text: GAME_TITLE }),
          el('div', { class: 'title-brand__rule', 'aria-hidden': 'true' }, [el('span'), el('span'), el('span')]),
          el('p', { class: 'title-brand__kana', text: 'ロジストーリーズ' }),
        ]),
        el('div', { class: 'title-side' }, [this.menu, this.sub, this.hints]),
      ]),
    ]);
    root.append(this.root);
    this.startVideo();
    document.body.classList.add('is-title');
    // スマホ（タッチ）ではキー操作の案内を出さない
    if (isTouchOnly()) document.body.classList.add('is-touch');

    this.onKey = (event) => this.handleKey(event);
    document.addEventListener('keydown', this.onKey, true);
    // コントローラーの表示は、コントローラーを触ったら出し、マウス・タッチを使ったら戻す
    this.onPointer = () => this.setPadMode(false);
    window.addEventListener('pointerdown', this.onPointer, true);
    this.pad = { prev: [], nav: { dir: null, timer: 0 }, last: performance.now(), focused: null, capture: null };
    this.padLoop = () => {
      if (!this.root || this.closing) return;
      this.updatePad();
      this.padFrame = requestAnimationFrame(this.padLoop);
    };
    this.padFrame = requestAnimationFrame(this.padLoop);
    if (!isTouchOnly()) this.menu.querySelector('button')?.focus({ preventScroll: true });
  }

  get visible() {
    return Boolean(this.root?.isConnected) && !this.closing;
  }

  /* ---------------- 背景の動画 ---------------- */
  /** 背景の動画を読み込んで流す。流せなければ静止画のまま */
  async startVideo() {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches || navigator.connection?.saveData) return;
    let blob = null;
    try {
      const response = await fetch(TITLE_VIDEO);
      if (response.ok) blob = new Blob([await response.arrayBuffer()], { type: 'video/mp4' });
    } catch {
      // 読み込めなければ、下の「ファイルのまま」だけを試す
    }
    if (!this.visible) return;

    const video = document.createElement('video');
    video.className = 'title-screen__bg-media title-screen__bg-video';
    // iPhone は「音なし・画面の中で再生」の指定が属性として付いていないと、自動で流さないことがある
    video.defaultMuted = true;
    video.muted = true;
    video.loop = true;
    video.autoplay = true;
    video.playsInline = true;
    video.disablePictureInPicture = true;
    video.addEventListener('playing', () => video.classList.add('is-playing'), { once: true });
    video.addEventListener('error', () => this.nextVideoSource());
    this.video = video;
    // 渡し方を順に試す。丸ごと読み込んだもの（分割読み込みに応えない配信元やオフラインでも流せる）→
    // ファイルのまま → 文字列にしたもの（Safari は枠の中のページで1つ目を断ることがある）
    this.videoSources = [
      ...(blob ? [() => { this.videoUrl = URL.createObjectURL(blob); return this.videoUrl; }] : []),
      () => TITLE_VIDEO,
      ...(blob ? [() => blobToDataUrl(blob)] : []),
    ];
    // 自動再生が止められた端末（省電力など）では、画面に触れたときに流す。
    // 指を置いた瞬間（pointerdown）は Safari では操作と見なされないので、離したときのイベントで試す
    this.onVideoGesture = () => { if (!this.closing && this.video?.paused) this.playVideo(); };
    for (const type of VIDEO_GESTURES) window.addEventListener(type, this.onVideoGesture, { capture: true, passive: true });
    this.background.append(video);
    this.nextVideoSource();
  }

  /** 次の渡し方で動画を流す。全部だめなら片付けて静止画のままにする */
  async nextVideoSource() {
    const next = this.videoSources?.shift();
    if (!next) {
      this.stopVideo();
      return;
    }
    const url = await next();
    if (!this.video || this.closing) return;
    this.video.src = url;
    this.playVideo();
  }

  /** 流す。止められたら（NotAllowedError）次に触れたときにもう一度試す */
  playVideo() {
    this.video.play().catch(() => {});
  }

  /** 動画を片付けてメモリを空ける */
  stopVideo() {
    if (!this.video) return;
    for (const type of VIDEO_GESTURES) window.removeEventListener(type, this.onVideoGesture, true);
    this.video.pause();
    this.video.remove();
    this.video = null;
    if (this.videoUrl) URL.revokeObjectURL(this.videoUrl);
  }

  click() {
    this.audio.unlock?.();
    this.audio.play?.('click');
  }

  /** 今キーボード・コントローラーで操作する範囲 */
  get scope() {
    const tuning = document.querySelector('.tuning');
    if (tuning) return tuning.querySelector('.guard-backdrop') ?? tuning;
    if (this.panels?.isOpen) return this.panels.panel;
    const endless = document.querySelector('.endless-backdrop');
    if (endless) return endless;
    return this.view === 'menu' ? this.menu : this.sub;
  }

  /** 右下の枠を差し替える（menu 以外の画面） */
  showSub(view, children, focusTarget) {
    this.view = view;
    this.root.classList.add('is-newgame');
    // 右上の✕（全画面の決まり、2026-12-09）
    const closeX = el('button', { class: 'ui-close-x', type: 'button', 'aria-label': '閉じる', title: '閉じる（Esc）', onclick: () => { this.click(); this.back(); } }, [icon('x', { size: 18 })]);
    this.sub.replaceChildren(closeX, ...children);
    this.sub.dataset.view = view;
    this.menu.hidden = true;
    this.sub.hidden = false;
    this.clearPadFocus();
    if (!this.padMode && !isTouchOnly()) focusTarget?.focus({ preventScroll: true });
  }

  /** 戻る（ニューゲーム・ロード → メニュー） */
  back() {
    if (this.view === 'menu') return;
    this.view = 'menu';
    this.root.classList.remove('is-newgame');
    this.sub.hidden = true;
    this.sub.replaceChildren();
    this.menu.hidden = false;
    this.clearPadFocus();
    if (!this.padMode && !isTouchOnly()) this.menu.querySelector('button')?.focus({ preventScroll: true });
  }

  head(index, title) {
    return el('div', { class: 'title-newgame__head' }, [
      el('span', { class: 'title-menu__index', text: index }),
      el('h2', { class: 'title-newgame__title', text: title }),
    ]);
  }

  backButton() {
    return el('button', { class: 'title-newgame__back title-back', type: 'button', onclick: () => { this.click(); this.back(); } }, [el('span', { text: 'もどる' })]);
  }

  /** ブラウザ内セーブ（前回の続き）。無ければ null */
  browserSave() {
    try {
      const text = saveStore.get();
      if (!text) return null;
      const saved = JSON.parse(text);
      return saved?.format === SAVE_FORMAT ? saved : null;
    } catch {
      return null;
    }
  }

  sizeName(world) {
    const sizes = this.config?.world?.sizes ?? {};
    const entry = sizes[world?.size] ?? Object.values(sizes).find((size) => size.side === world?.sizeX);
    return entry?.name ?? '';
  }

  /** 始める（読み込み画面へ） */
  start(start) {
    if (this.closing) return;
    this.onStart(start);
  }

  /* ---------------- ニューゲーム ---------------- */
  /** 数値エディタで変えた、これから作るワールドの値 */
  tuning = {};

  async showNewGame() {
    await Promise.all([this.configReady, saveStore.init()]); // クラウドのセーブも確かめてから（2026-12-08）
    const world = this.config?.world ?? { sizes: {} };
    // 選べるのは通常・無限だけ（2026-12-30 ユーザー決定。legacy は古いセーブ用）
    const sizes = Object.entries(world.sizes ?? {}).filter(([, entry]) => !entry.legacy);
    const hadSave = Boolean(this.browserSave());
    const preferred = world.newSize ?? world.size;
    let selected = sizes.some(([id]) => id === preferred) ? preferred : sizes[0]?.[0];
    let armed = false;
    const warning = el('p', { class: 'title-newgame__note title-newgame__note--warn' });
    const startButton = el('button', { class: 'title-newgame__start', type: 'button' }, [el('span', { text: 'はじめる' })]);
    const seedInput = el('input', { class: 'title-newgame__seed', type: 'text', id: 'title-seed', autocomplete: 'off', placeholder: '空欄でランダム' });
    const nameInput = el('input', { class: 'title-newgame__seed', type: 'text', id: 'title-world-name', autocomplete: 'off', maxlength: WORLD_NAME_MAX, placeholder: '空欄でもよい' });
    const sizeButtons = sizes.map(([id, entry]) => el('button', {
      class: 'title-size', type: 'button', 'data-size': id, 'aria-pressed': String(id === selected),
      onclick: () => { selected = id; update(); },
    }, [el('span', { class: 'title-size__name', text: entry.name }), el('span', { class: 'title-size__detail', text: entry.endless ? 'どこまでも続く' : `${entry.side}×${entry.side}` })]));
    // 始まりのバイオーム（#849）。降りる場所は、選んだバイオームの中からゲームが決める
    let startBiome = Object.keys(world.startBiomes ?? {})[0];
    const biomeButtons = Object.entries(world.startBiomes ?? {}).map(([id, level]) => el('button', {
      class: 'title-size', type: 'button', 'data-biome': id, 'aria-pressed': String(id === startBiome),
      onclick: () => { startBiome = id; update(); },
    }, [el('span', { class: 'title-size__name', text: this.biomes.find((biome) => biome.id === id)?.name ?? id }), el('span', { class: 'title-size__detail', text: level })]));
    // チュートリアルの始め方は、ワールドを作るときにだけ選ぶ（#745。Hub の画面では飛ばせない）
    let tutorial = 'guided';
    const tutorialButtons = TUTORIAL_MODES.map(([value, name, detail]) => el('button', {
      class: 'title-size', type: 'button', 'data-tutorial': value, 'aria-pressed': String(value === tutorial),
      onclick: () => { tutorial = value; update(); },
    }, [el('span', { class: 'title-size__name', text: name }), el('span', { class: 'title-size__detail', text: detail })]));
    // 数値エディタは、ワールドを作るここでだけ開ける。変えた値は作るワールドのセーブに入る（2026-12-30 ユーザー決定）
    const tuningName = el('span', { class: 'title-size__name' });
    const showTuning = () => {
      const count = Object.keys(this.tuning).length;
      tuningName.textContent = `数値エディタ${count ? `（${count}件変更）` : ''}`;
    };
    const tuningButton = el('button', { class: 'title-size title-newgame__tuning', type: 'button', onclick: () => {
      this.click();
      new TuningEditor(document.body, {
        values: this.tuning,
        onChange: (values) => { this.tuning = values; showTuning(); },
        onClick: () => this.click(),
        onClose: () => {
          this.clearPadFocus();
          if (!this.padMode && !isTouchOnly()) tuningButton.focus({ preventScroll: true });
        },
      });
    } }, [tuningName]);
    showTuning();
    const update = () => {
      armed = false;
      for (const button of tutorialButtons) button.setAttribute('aria-pressed', String(button.dataset.tutorial === tutorial));
      for (const button of sizeButtons) button.setAttribute('aria-pressed', String(button.dataset.size === selected));
      for (const button of biomeButtons) button.setAttribute('aria-pressed', String(button.dataset.biome === startBiome));
      const entry = world.sizes?.[selected];
      const notes = [];
      if (entry?.endless) notes.push('無限ワールドは重く、端末によっては不安定です。はじめる前に確認画面が出ます。');
      else if (entry?.warning) notes.push('マップが非常に広大になります。設備が増えるほど重くなり、セーブも大きくなります。');
      if (hadSave) notes.push('ブラウザ内のセーブ（前回の続き）は新しいワールドで上書きされます。');
      warning.textContent = notes.join(' ');
      warning.hidden = notes.length === 0;
      startButton.firstChild.textContent = 'はじめる';
    };
    startButton.addEventListener('click', () => {
      const entry = world.sizes?.[selected];
      const settings = () => ({ name: nameInput.value, size: selected, seed: seedFromText(seedInput.value), startBiome, ...tutorialSettings(tutorial), tuning: this.tuning });
      if (entry?.endless) {
        // 無限ワールドは危険を並べた確認画面で同意してから作る（ゲームが無いのでJSON書き出しは出ない）
        showEndlessWorldDialog(null, document.body, () => this.start({ kind: 'new', settings: settings() }));
        return;
      }
      // 前回のセーブを消してしまうので、2回押しで確かめる
      if (hadSave && !armed) {
        armed = true;
        startButton.firstChild.textContent = 'もう一度押すと上書きしてはじめる';
        return;
      }
      this.click();
      this.start({ kind: 'new', settings: settings() });
    });
    update();
    this.showSub('newgame', [
      this.head('01', 'ニューゲーム'),
      el('div', { class: 'title-newgame__group', role: 'group', 'aria-label': 'ワールドの大きさ' }, [
        el('span', { class: 'title-newgame__label', text: 'ワールドの大きさ' }),
        el('div', { class: 'title-newgame__sizes title-newgame__sizes--two' }, sizeButtons),
      ]),
      el('div', { class: 'title-newgame__pair' }, [
        el('label', { class: 'title-newgame__group', for: 'title-world-name' }, [
          el('span', { class: 'title-newgame__label', text: 'ワールド名' }),
          nameInput,
        ]),
        el('label', { class: 'title-newgame__group', for: 'title-seed' }, [
          el('span', { class: 'title-newgame__label' }, ['シード値', el('span', { class: 'title-newgame__label-note', text: '（同じ値で同じ地形）' })]),
          seedInput,
        ]),
      ]),
      el('div', { class: 'title-newgame__group', role: 'group', 'aria-label': '始まりのバイオーム' }, [
        el('span', { class: 'title-newgame__label', text: '始まりのバイオーム' }),
        el('div', { class: 'title-newgame__sizes title-newgame__sizes--biomes' }, biomeButtons),
      ]),
      el('div', { class: 'title-newgame__pair title-newgame__pair--tutorial' }, [
        el('div', { class: 'title-newgame__group', role: 'group', 'aria-label': 'チュートリアル' }, [
          el('span', { class: 'title-newgame__label', text: 'チュートリアル' }),
          el('div', { class: 'title-newgame__sizes title-newgame__sizes--three' }, tutorialButtons),
        ]),
        el('div', { class: 'title-newgame__group', role: 'group', 'aria-label': 'オプション' }, [
          el('span', { class: 'title-newgame__label', text: 'オプション' }),
          tuningButton,
        ]),
      ]),
      warning,
      el('div', { class: 'title-newgame__actions' }, [this.backButton(), startButton]),
    ], startButton);
  }

  /* ---------------- ロード ---------------- */
  async showLoad() {
    await Promise.all([this.configReady, saveStore.init()]); // クラウドのセーブも確かめてから（2026-12-08）
    const status = el('p', { class: 'title-newgame__note', 'aria-live': 'polite', hidden: true });
    const fail = (text) => {
      status.hidden = false;
      status.textContent = text;
      status.classList.add('title-newgame__note--warn');
    };
    /** セーブの文字列を確かめてから始める */
    const loadText = (text) => {
      let saved;
      try {
        saved = JSON.parse(text);
      } catch {
        fail('セーブデータ（JSON）として読めませんでした。');
        return;
      }
      if (saved?.format !== SAVE_FORMAT || !saved.world) {
        fail('このゲームのセーブデータではありません。');
        return;
      }
      if (!(saved.version >= SAVE_VERSION)) {
        fail(OLD_SAVE_MESSAGE);
        return;
      }
      this.click();
      this.start({ kind: 'load', saveText: text });
    };

    const saved = this.browserSave();
    const when = saved?.savedAt ? new Date(saved.savedAt) : null;
    // 2026-12-16: 日時は年まで、進行度（課題の進み具合）も出す（ユーザー「セーブ画面に日時と進行度を出す」）
    const whenText = when && !Number.isNaN(when.getTime()) ? when.toLocaleString('ja-JP', { year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
    const progressLabel = progressText(saved?.progress, this.phases);
    const progressDetail = progressLabel ? `${progressLabel}（全体 ${saved.progress.percent ?? 0}%）` : '';
    const continueButton = el('button', { class: 'title-load__item title-load__item--main', type: 'button', disabled: !saved, onclick: () => {
      this.click();
      this.start({ kind: 'continue' });
    } }, [
      el('span', { class: 'title-load__name', text: saved?.world.name ? `前回の続きから: ${cleanWorldName(saved.world.name)}` : '前回の続きから' }),
      el('span', { class: 'title-load__detail', text: saved ? `${whenText ? `${whenText}・` : ''}${progressDetail ? `${progressDetail}・` : ''}${saveStore.cloudState === 'on' ? 'クラウド' : 'ブラウザ内'}のセーブ・${this.sizeName(saved.world)}・シード ${saved.world.seed}` : saveStore.hasOldSave ? OLD_SAVE_MESSAGE : 'ブラウザ内のセーブはまだありません' }),
    ]);

    const fileInput = el('input', { type: 'file', accept: 'application/json,.json', class: 'visually-hidden', tabindex: '-1', onchange: async (event) => {
      const file = event.target.files?.[0];
      if (file) loadText(await file.text());
      event.target.value = '';
    } });
    const fileButton = el('button', { class: 'title-load__item', type: 'button', onclick: () => fileInput.click() }, [
      el('span', { class: 'title-load__name', text: 'ファイルから読み込む' }),
      el('span', { class: 'title-load__detail', text: '書き出したセーブ（JSON）' }),
    ]);

    const paste = el('textarea', { class: 'title-load__paste', rows: 2, spellcheck: 'false', placeholder: 'JSONを貼り付け' });
    const pasteButton = el('button', { class: 'title-newgame__back', type: 'button', onclick: () => {
      if (!paste.value.trim()) {
        fail('貼り付け欄が空です。');
        return;
      }
      loadText(paste.value);
    } }, [el('span', { text: '貼り付けから読み込む' })]);

    // 動作テスト用セーブ（data/test-saves/index.json）
    const testList = el('div', { class: 'title-load__tests' });
    fetch('data/test-saves/index.json').then((response) => response.json()).then((index) => {
      const saves = index?.saves ?? [];
      testList.replaceChildren(...saves.map((entry) => el('button', { class: 'title-load__test', type: 'button', title: entry.description ?? '', onclick: async () => {
        try {
          const response = await fetch(`data/test-saves/${entry.file}`);
          loadText(await response.text());
        } catch {
          fail('テスト用セーブを読み込めませんでした。');
        }
      } }, [el('span', { text: entry.title })])));
    }).catch(() => {});

    this.showSub('load', [
      this.head('02', 'ロード'),
      continueButton,
      fileButton,
      fileInput,
      el('div', { class: 'title-load__paste-row' }, [paste, pasteButton]),
      el('details', { class: 'title-load__more' }, [
        el('summary', { text: '動作テスト用セーブ' }),
        testList,
      ]),
      status,
      el('div', { class: 'title-newgame__actions title-newgame__actions--single' }, [this.backButton()]),
    ], saved ? continueButton : fileButton);
  }

  /* ---------------- オプション ---------------- */
  /** ゲームの代わりにオプション画面へ渡す部品（設定・効果音・キーとボタンの割り当て待ち） */
  optionsHost() {
    if (this.host) return this.host;
    const title = this;
    this.host = {
      titleScreen: this,
      isTitleHost: true,
      settings: new GameSettings(),
      audio: this.audio,
      data: { mods: { active: [] } },
      inventory: { onChange() {} },
      events: { on() {} },
      hud: { showPerf: false, refreshMute() {}, toast() {} },
      input: { keyCapture: null, consumeDigit: () => null },
      // スマホでは文言をタッチ向けにする（ボタン配置の編集はゲームの中だけ）
      touch: isTouchOnly() ? { enabled: true, openLayoutEditor: null } : null,
      lastCompatibilityReport: null,
      gamepad: {
        get usingPad() { return title.padMode; },
        captureButton(callback) { title.pad.capture = callback; },
        cancelCapture() { title.pad.capture = null; },
      },
    };
    // オプションの説明文のキー名（ゲームを始めると main.js が自分の設定で登録し直す）
    const { settings } = this.host;
    setBindingResolvers({ pad: (action) => settings.padButton(action), key: (action) => settings.keyName(action), keys: (action) => settings.keyNames(action) });
    watchInputMode();
    // タイトルで変えた「UIの大きさ」「UIの全体範囲」もその場で効かせる（2026-12-16 ユーザー「タイトルよ問題になってるの?」）
    settings.onChange(() => {
      refreshGuides();
      applyUiInsets(settings);
      setViewScaleSetting(settings.get('uiScale'), settings.get('textScale'));
    });
    return this.host;
  }

  openOptions() {
    const host = this.optionsHost();
    if (!this.panels) this.panels = new Panels(host, this.root);
    this.panels.open('options');
    this.clearPadFocus();
  }

  /* ---------------- キーボード ---------------- */
  setPadMode(on) {
    if (this.padMode === on) return;
    this.padMode = on;
    document.body.classList.toggle('is-pad', on);
    if (!on) this.clearPadFocus();
  }

  handleKey(event) {
    if (!this.visible) return;
    this.setPadMode(false);
    // 割り当ての変更でキーを待っている
    const capture = this.host?.input.keyCapture;
    if (capture) {
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) capture(event);
      return;
    }
    if (document.querySelector('.endless-backdrop')) return;
    const key = event.key;
    const typing = event.target?.tagName === 'INPUT' || event.target?.tagName === 'TEXTAREA';
    // オプション画面: Esc で閉じる。ほかはブラウザの普通の操作（Tab・スライダーの矢印）
    if (this.panels?.isOpen) {
      if (key === 'Escape') {
        event.preventDefault();
        this.panels.close();
        this.focusFirst();
      }
      return;
    }
    if (key === 'Escape') {
      event.preventDefault();
      if (typing) event.target.blur();
      else this.back();
      return;
    }
    if (typing) return;
    const list = this.focusables(this.scope);
    if (!list.length) return;
    const index = list.indexOf(document.activeElement);
    const code = event.code;
    let step = 0;
    if (key === 'ArrowDown' || code === 'KeyS') step = 1;
    else if (key === 'ArrowUp' || code === 'KeyW') step = -1;
    else if (this.view !== 'menu' && (key === 'ArrowRight' || code === 'KeyD')) step = 1;
    else if (this.view !== 'menu' && (key === 'ArrowLeft' || code === 'KeyA')) step = -1;
    if (step) {
      event.preventDefault();
      const next = index < 0 ? (step > 0 ? 0 : list.length - 1) : (index + step + list.length) % list.length;
      list[next].focus({ preventScroll: false });
      return;
    }
    if (key === 'Enter' || code === 'Space') {
      event.preventDefault();
      if (event.repeat) return;
      const target = index >= 0 ? list[index] : list[0];
      target.click();
    }
  }

  focusables(scope) {
    return [...scope.querySelectorAll('button, [role="tab"], input:not([type="hidden"]):not([type="file"]), select, textarea, summary')].filter((element) => {
      if (element.disabled || element.closest('[hidden]') || !element.getClientRects().length) return false;
      if (element.closest('details:not([open])') && element.tagName !== 'SUMMARY') return false;
      return getComputedStyle(element).visibility !== 'hidden';
    });
  }

  focusFirst() {
    if (this.padMode || isTouchOnly()) return;
    this.focusables(this.scope)[0]?.focus({ preventScroll: true });
  }

  /* ---------------- コントローラー ---------------- */
  clearPadFocus() {
    this.pad?.focused?.classList.remove('pad-focus');
    if (this.pad) this.pad.focused = null;
  }

  setPadFocus(element) {
    if (this.pad.focused === element) return;
    this.clearPadFocus();
    this.pad.focused = element;
    element.classList.add('pad-focus');
    element.focus({ preventScroll: true });
    element.scrollIntoView?.({ block: 'nearest' });
  }

  updatePad() {
    const now = performance.now();
    const dt = Math.min(0.1, (now - this.pad.last) / 1000);
    this.pad.last = now;
    if (typeof navigator.getGamepads !== 'function') return;
    const raw = [...(navigator.getGamepads() ?? [])].find((pad) => pad && pad.connected);
    if (!raw) return;
    const state = readPad(raw);
    const down = state.buttons.map((value, index) => value > (index === PAD.LT || index === PAD.RT ? 0.35 : 0.5));
    const prev = this.pad.prev;
    const pressed = (index) => down[index] && !prev[index];
    this.pad.prev = down;
    const any = down.some(Boolean) || Math.hypot(state.lx, state.ly) > 0.5;
    if (any) this.setPadMode(true);

    // 割り当ての変更でボタンを待っている（≡ でやめる）
    if (this.pad.capture) {
      const index = down.findIndex((isDown, button) => isDown && !prev[button]);
      if (index >= 0) {
        const capture = this.pad.capture;
        this.pad.capture = null;
        capture(index === PAD.MENU ? null : PAD_NAME_OF[index] ?? null, index === PAD.MENU);
      }
      return;
    }

    // B・≡ で戻る（選ぶ枠がまだ出ていない最初のひと押しでも効くよう、枠の処理より先に見る。2026-12-10）
    if (pressed(PAD.B) || pressed(PAD.MENU)) {
      if (document.querySelector('.tuning')) {
        // 数値エディタは、確認を出していれば確認だけを閉じる
        this.scope.querySelector('.ui-close-x').click();
        this.clearPadFocus();
      } else if (this.panels?.isOpen) {
        this.panels.close();
        this.clearPadFocus();
      } else if (document.querySelector('.endless-backdrop')) {
        // 無限ワールドの確認は B で閉じる（右上の✕と同じ）
        document.querySelector('.endless-backdrop .ui-close-x')?.click();
        this.clearPadFocus();
      } else this.back();
    }

    // 十字・左スティックで選ぶ（押しっぱなしで連続）
    let dir = null;
    if (down[PAD.UP] || state.ly < -0.6) dir = -1;
    else if (down[PAD.DOWN] || state.ly > 0.6) dir = 1;
    else if (down[PAD.LEFT] || state.lx < -0.6) dir = -1;
    else if (down[PAD.RIGHT] || state.lx > 0.6) dir = 1;
    const scope = this.scope;
    const list = this.focusables(scope);
    if (!list.length) return;
    if (!this.pad.focused || !list.includes(this.pad.focused)) {
      // 最初のひと押しは選ぶ枠を出すだけ（動かさない）
      if (any) {
        this.setPadFocus(list.find((element) => !element.matches('.btn--icon')) ?? list[0]);
        this.pad.nav = { dir, timer: NAV_DELAY };
      }
      return;
    }
    const focused = this.pad.focused;
    // スライダー: 左右で値を動かす
    const horizontal = down[PAD.LEFT] || down[PAD.RIGHT] || Math.abs(state.lx) > 0.6;
    // 選択式（FPS上限など）も左右で変える（2026-12-10）
    const adjust = focused.matches('input[type="range"], select') && horizontal;
    if (dir !== null && this.pad.nav.dir !== dir) {
      this.pad.nav = { dir, timer: NAV_DELAY };
      this.padStep(list, dir, adjust);
    } else if (dir !== null) {
      this.pad.nav.timer -= dt;
      if (this.pad.nav.timer <= 0) {
        this.pad.nav.timer = NAV_REPEAT;
        this.padStep(list, dir, adjust);
      }
    } else this.pad.nav = { dir: null, timer: 0 };

    if (pressed(PAD.A)) {
      if (focused.matches('input[type="text"], textarea')) focused.focus();
      else focused.click();
    }
    if ((pressed(PAD.LB) || pressed(PAD.RB)) && this.panels?.isOpen) {
      const tabs = [...scope.querySelectorAll('[role="tab"]')].filter((tab) => tab.getClientRects().length);
      if (tabs.length > 1) {
        const index = Math.max(0, tabs.findIndex((tab) => tab.getAttribute('aria-selected') === 'true' || tab.classList.contains('is-active')));
        tabs[(index + (pressed(PAD.RB) ? 1 : -1) + tabs.length) % tabs.length].click();
        this.clearPadFocus();
      }
    }
    // 右スティックでスクロール
    if (Math.abs(state.ry) > 0.2 && this.panels?.isOpen) this.panels.panel.scrollTop += state.ry * 900 * dt;
  }

  padStep(list, dir, adjustRange) {
    const focused = this.pad.focused;
    if (adjustRange) {
      if (focused.tagName === 'SELECT') {
        const count = focused.options.length;
        if (!count) return;
        focused.selectedIndex = Math.min(count - 1, Math.max(0, focused.selectedIndex + dir));
      } else if (dir > 0) focused.stepUp();
      else focused.stepDown();
      focused.dispatchEvent(new Event('input', { bubbles: true }));
      focused.dispatchEvent(new Event('change', { bubbles: true }));
      return;
    }
    const index = list.indexOf(focused);
    this.setPadFocus(list[(index + dir + list.length) % list.length]);
  }

  /** タイトルを閉じる（ゲームを始めたとき） */
  close() {
    if (!this.root || this.closing) return;
    this.closing = true;
    this.video?.pause(); // 始めるボタンの操作で流れ出さないよう、下の片付けまで止めておく
    this.panels?.close();
    document.removeEventListener('keydown', this.onKey, true);
    window.removeEventListener('pointerdown', this.onPointer, true);
    cancelAnimationFrame(this.padFrame);
    document.body.classList.remove('is-title');
    document.activeElement?.blur?.();
    this.root.classList.add('is-leaving');
    setTimeout(() => {
      this.stopVideo();
      this.root?.remove();
      this.root = null;
    }, 420);
  }
}
