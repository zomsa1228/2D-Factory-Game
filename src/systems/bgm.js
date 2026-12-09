/**
 * bgm.js
 * 1.0.0 段階7c: BGM（仕様 13.6）。曲は PeriTune（https://peritune.com/）。
 *
 * - いる場所のバイオームで曲を決める。町（エリア判定 systems/areas.js）にいるときは組み合わせの曲を優先する。
 *   旅客駅のある町 = Realm（昼 / 夜で切り替え）、草原系×町 = Pastorale3、海辺×町 = Resort。
 * - 山岳と沖は BGM なし。代わりに風・波の環境音を鳴らす。
 * - 場所が変わっても、約4秒そこに留まってから約3秒かけてクロスフェードする（境目を行き来しても曲がばたばた変わらない）。
 * - 曲が2つあるバイオームは、入るたびにどちらかを選ぶ。
 * - 曲は <audio> で鳴らす（スマホのメモリを使いすぎないよう、圧縮したまま再生する）。ファイルは鳴らすときに読む。
 *   音量は AudioSystem の music バス（設定の「BGM」）に通す。
 */
const TRACKS = {
  prairie: 'Prairie',
  desert2: 'Desert2',
  desert3: 'Desert3',
  sketch_forest: 'Sketch_Forest',
  forest_sage: 'Forest_Sage',
  limpid_water: 'Limpid_Water',
  deep_sea: 'Deep_Sea',
  sea_breeze: 'Sea_Breeze',
  pastorale3: 'Pastorale3',
  resort: 'Resort',
  realm_daytime: 'Realm_Daytime',
  realm_nighttime: 'Realm_Nighttime',
};

/** バイオーム → 曲の候補（空 = BGM なし）。ambient は代わりに鳴らす環境音 */
const BIOME_MUSIC = {
  plains: { tracks: ['prairie'] },
  plateau: { tracks: ['prairie'] },
  hills: { tracks: ['prairie'] }, // 丘陵は仕様に無いので草原と同じ（仮）
  desert: { tracks: ['desert2', 'desert3'] },
  geyser: { tracks: ['desert2', 'desert3'] }, // 間欠泉は仕様に無いので荒地と同じ（仮）
  forest: { tracks: ['sketch_forest', 'forest_sage'] },
  woodland: { tracks: ['sketch_forest', 'forest_sage'] }, // 疎林は森林と同じ（仮）
  wetland: { tracks: ['limpid_water'] },
  sea_shallow: { tracks: ['deep_sea'] },
  seaside: { tracks: ['sea_breeze'] },
  mountains: { tracks: [], ambient: 'wind' },
  sea_open: { tracks: [], ambient: 'waves' },
};
const TOWN_BIOMES = { plains: 'pastorale3', plateau: 'pastorale3', hills: 'pastorale3', seaside: 'resort' };

const DWELL_SECONDS = 4;
const FADE_SECONDS = 3;
const MUSIC_VOLUME = 0.7;
/** 一番短い無音の WAV（iOS で <audio> を使えるようにするため、最初の操作で一度鳴らす） */
const SILENT_WAV = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQAAAAA=';

export class BgmSystem {
  constructor(game) {
    this.game = game;
    /** 今流れている（流そうとしている）場面のキー */
    this.sceneKey = null;
    this.pendingKey = null;
    this.pendingTime = 0;
    this.ambient = null;
    /** 再生機（2つを交互に使う）: [{ id, audio, gain, live, fading }] */
    this.decks = [];
    this.urls = new Map();
    this.pollTimer = 0;
    this.enabled = true;
    // 最初の操作のときに再生機を用意する（AudioSystem.unlock より後に動くよう、捕捉ではなく通常の順で受ける）
    const bless = () => {
      if (!this.audio?.ctx) return;
      this.prepareDecks();
      if (this.decks.length) for (const type of ['pointerdown', 'keydown', 'touchend']) window.removeEventListener(type, bless);
    };
    for (const type of ['pointerdown', 'keydown', 'touchend']) window.addEventListener(type, bless, { passive: true });
  }

  get audio() {
    return this.game.audio;
  }

  /** いまの場所から決まる場面 { key, tracks, ambient, label } */
  currentScene() {
    const game = this.game;
    const story = game.story;
    const biome = story?.currentBiome?.() ?? 'plains';
    const position = story?.playerPosition?.() ?? game.player.position;
    const town = game.areas?.townAt?.(position.x, position.z) ?? null;
    if (town) {
      if (town.hasStation) {
        const night = game.dayClock?.isNight ?? false;
        return { key: `town_station_${night ? 'night' : 'day'}`, tracks: [night ? 'realm_nighttime' : 'realm_daytime'] };
      }
      const combo = TOWN_BIOMES[biome];
      if (combo) return { key: `town_${combo}`, tracks: [combo] };
    }
    const entry = BIOME_MUSIC[biome] ?? BIOME_MUSIC.plains;
    // 同じ曲を使うバイオーム同士は同じ場面にする（草原→台地で曲を選び直さない）
    return { key: entry.tracks.length ? `b_${entry.tracks.join('+')}` : `amb_${entry.ambient}`, tracks: entry.tracks, ambient: entry.ambient ?? null };
  }

  update(dt) {
    const game = this.game;
    const ctx = this.audio?.ctx;
    // 毎フレームの環境音（setLoop は呼び続けないと消える作りではないが、音量の目標を保つ）
    if (!ctx || ctx.state !== 'running' || game.benchmarkMode || !this.enabled) return;
    this.pollTimer -= dt;
    if (this.pollTimer > 0) return;
    const step = 0.5 - this.pollTimer;
    this.pollTimer = 0.5;
    const scene = this.currentScene();
    if (scene.key === this.sceneKey) {
      this.pendingKey = null;
      this.keepAmbient(scene);
      return;
    }
    if (scene.key !== this.pendingKey) {
      this.pendingKey = scene.key;
      // 最初の1曲（ゲーム開始直後）は待たずに流す
      this.pendingTime = this.sceneKey === null ? DWELL_SECONDS : 0;
    }
    this.pendingTime += step;
    if (this.pendingTime < DWELL_SECONDS) return;
    this.sceneKey = scene.key;
    this.pendingKey = null;
    const id = scene.tracks.length ? scene.tracks[Math.floor(Math.random() * scene.tracks.length)] : null;
    this.switchTo(id);
    this.keepAmbient(scene);
  }

  keepAmbient(scene) {
    const want = scene.ambient ?? null;
    if (this.ambient && this.ambient !== want) this.audio.setLoop(this.ambient, 0);
    if (want) this.audio.setLoop(want, 1);
    this.ambient = want;
  }

  /** 曲のファイルを読んで、使える URL を返す（Blob にしておくので、ループのたびにネットへ行かない） */
  async urlOf(id) {
    if (this.urls.has(id)) return this.urls.get(id);
    const promise = fetch(`music/${id}.mp3`)
      .then((response) => {
        if (!response.ok) throw new Error(`${id}: ${response.status}`);
        return response.blob();
      })
      .then((blob) => URL.createObjectURL(blob))
      .catch((error) => {
        console.warn('BGMを読み込めませんでした', error);
        this.urls.delete(id);
        return null;
      });
    this.urls.set(id, promise);
    return promise;
  }

  /**
   * 再生用の <audio> を2つ用意する（交互に使ってクロスフェードする）。
   * iOS は操作の中で一度鳴らした <audio> でないと、あとから play() できないので、最初の操作のときに無音を鳴らしておく。
   */
  prepareDecks() {
    if (this.decks.length || !this.audio?.ctx) return;
    const ctx = this.audio.ctx;
    for (let i = 0; i < 2; i += 1) {
      const audio = new Audio();
      audio.loop = true;
      audio.preload = 'auto';
      audio.src = SILENT_WAV;
      audio.play().then(() => audio.pause()).catch(() => {});
      let source = null;
      try {
        source = ctx.createMediaElementSource(audio);
      } catch {
        this.decks = [];
        return;
      }
      const gain = ctx.createGain();
      gain.gain.value = 0;
      source.connect(gain).connect(this.audio.buses.music);
      this.decks.push({ id: null, audio, gain, live: false });
    }
  }

  /** 曲を切り替える（null = BGM を止める）。今の曲は FADE_SECONDS かけて消し、次の曲を同じ時間で上げる */
  async switchTo(id) {
    this.prepareDecks();
    if (!this.decks.length) return;
    const ctx = this.audio.ctx;
    const now = ctx.currentTime;
    for (const deck of this.decks) if (deck.live) this.fadeOut(deck, now);
    if (!id) return;
    const token = (this.switchToken = (this.switchToken ?? 0) + 1);
    const url = await this.urlOf(id);
    if (!url || token !== this.switchToken) return;
    // 消えていく途中でない方の再生機を使う（両方なら早く始めた方）
    const deck = this.decks.find((d) => !d.live && !d.fading) ?? this.decks.find((d) => !d.live) ?? this.decks[0];
    clearTimeout(deck.stopTimer);
    deck.fading = false;
    deck.live = true;
    deck.id = id;
    deck.audio.src = url;
    deck.audio.currentTime = 0;
    try {
      await deck.audio.play();
    } catch (error) {
      console.warn('BGMを再生できませんでした', error);
    }
    if (token !== this.switchToken) return;
    const t = ctx.currentTime;
    const gain = deck.gain.gain;
    gain.cancelScheduledValues(t);
    gain.setValueAtTime(gain.value, t);
    gain.linearRampToValueAtTime(MUSIC_VOLUME, t + FADE_SECONDS);
  }

  fadeOut(deck, now) {
    deck.live = false;
    deck.fading = true;
    const gain = deck.gain.gain;
    gain.cancelScheduledValues(now);
    gain.setValueAtTime(gain.value, now);
    gain.linearRampToValueAtTime(0, now + FADE_SECONDS);
    clearTimeout(deck.stopTimer);
    deck.stopTimer = setTimeout(() => {
      if (deck.live) return;
      deck.fading = false;
      deck.audio.pause();
    }, FADE_SECONDS * 1000 + 200);
  }

  /** 今流れている曲の表示名（デバッグ・テスト用） */
  get nowPlaying() {
    const deck = this.decks.find((d) => d.live);
    return deck ? TRACKS[deck.id] : null;
  }

  /** タイトルに戻るときなど: すぐ全部止める */
  stopAll() {
    const ctx = this.audio?.ctx;
    this.switchToken = (this.switchToken ?? 0) + 1;
    if (ctx) for (const deck of this.decks) if (deck.live) this.fadeOut(deck, ctx.currentTime);
    if (this.ambient) this.audio.setLoop(this.ambient, 0);
    this.ambient = null;
    this.sceneKey = null;
  }
}

export const BGM_CREDITS = Object.values(TRACKS);
