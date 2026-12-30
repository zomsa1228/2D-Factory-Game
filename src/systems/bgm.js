/**
 * bgm.js
 * BGM（仕様 13.6）。2.17.0 で曲を zukisuzuki（https://zukisuzukibgm.com/）に入れ替えた（BGM仕様書 2026-12-17）。
 *
 * 2.78.0 で草原だけ Grassland 2（Suno で作成、2026-12-29 ユーザー）にした。丘陵は Overflow のまま。
 * - いる場所で曲を決める。優先順: Hub 内部 > Hub 周辺 > 町 > バイオーム。
 *   Hub 内部 = 複合施設の敷地（15×15、建つ前は Hub 本体の 5×5）。Hub 周辺 = 敷地の真ん中から HUB_AROUND_RADIUS 以内。
 *   町はエリア判定（systems/areas.js）のまま、BGM だけ1曲（My Hometown）に統合。昼夜で曲は分けない。
 * - 山岳・沖にも曲を付けた（Destiny / Waffle）。
 * - 場所が変わっても、約4秒そこに留まってから約3秒かけてクロスフェードする（境目を行き来しても曲がばたばた変わらない）。
 * - Hub を建てるまでは曲を流さず、環境音だけにする。建てたら待たずに曲が始まる（2.52.0、2026-12-24 ユーザー）。
 * - 環境音はバイオームと昼夜で決まる（BIOME_AMBIENT）。Hub を建てたあとは半分の大きさにして曲と重ねる（2.52.0、2026-12-24 ユーザー）。
 * - 曲のファイルは music/zs/<id>.b64.txt。規約で音源そのままの二次配布が禁止なので、ゲームの中でだけ戻せる形にしてある
 *   （tools/pack-bgm.py で作る。戻すのは unpackBgm）。ファイルが無いとき（公開リポジトリなど）は、前の PeriTune の曲で鳴らす。
 * - 曲は <audio> で鳴らす（スマホのメモリを使いすぎないよう、圧縮したまま再生する）。ファイルは鳴らすときに読む。
 *   音量は AudioSystem の music バス（設定の「BGM」）に通す。
 */
/** 曲 ID → { name: 曲名, fallback: ファイルが無いときに鳴らす PeriTune の曲（music/<fallback>.mp3）, by: 'suno'（無ければ zukisuzuki） } */
const TRACKS = {
  grassland_2: { name: 'Grassland 2', fallback: 'prairie', by: 'suno' },
  overflow: { name: 'Overflow', fallback: 'prairie' },
  reaction: { name: 'Reaction', fallback: 'prairie' },
  investment: { name: 'Investment', fallback: 'desert2' },
  sweet_dreams: { name: 'Sweet Dreams', fallback: 'sketch_forest' },
  call_me_again: { name: 'Call Me Again', fallback: 'limpid_water' },
  take_care: { name: 'Take Care', fallback: 'deep_sea' },
  access: { name: 'Access', fallback: 'sea_breeze' },
  destiny: { name: 'Destiny', fallback: null },
  waffle: { name: 'Waffle', fallback: null },
  my_hometown: { name: 'My Hometown', fallback: 'pastorale3' },
  make_it: { name: 'Make It', fallback: 'prairie' },
  workshop: { name: 'Workshop', fallback: 'resort' },
};

/** バイオーム → 曲 */
const BIOME_MUSIC = {
  plains: { track: 'grassland_2' },
  hills: { track: 'overflow' },
  plateau: { track: 'reaction' },
  desert: { track: 'investment' },
  geyser: { track: 'investment' },
  forest: { track: 'sweet_dreams' },
  woodland: { track: 'sweet_dreams' },
  wetland: { track: 'call_me_again' },
  sea_shallow: { track: 'take_care' },
  seaside: { track: 'access' },
  mountains: { track: 'destiny' },
  sea_open: { track: 'waffle' },
};
/** 弱い風（山岳の風の約3分の1） */
const SOFT_WIND = 0.35;
const FIELD = { day: { birds: 1, wind: SOFT_WIND }, night: { insects: 1 } };
const WOODS = { day: { springBirds: 1 }, night: { owl: 1 } };
/** バイオーム → 環境音 { 音の名前: 大きさ }。night が無ければ夜も昼と同じ。full は Hub を建てたあとも小さくしない（前からある山岳の風・沖の波） */
const BIOME_AMBIENT = {
  plains: FIELD,
  hills: FIELD,
  forest: WOODS,
  woodland: WOODS,
  plateau: { day: { grass: 1 } },
  wetland: { day: { pond: 1 }, night: { frogs: 1 } },
  seaside: { day: { seagull: 1 }, night: { waves: 1 } },
  sea_shallow: { day: { calmSea: 1 } },
  desert: { day: { desertWind: 1 } },
  geyser: { day: { wind: SOFT_WIND } },
  mountains: { day: { wind: 1 }, full: true },
  sea_open: { day: { waves: 1 }, full: true },
};
/** Hub を建てたあとの環境音の大きさ */
const AMBIENT_WITH_MUSIC = 0.5;
const TOWN_TRACK = 'my_hometown';
const HUB_AROUND_TRACK = 'make_it';
const HUB_INSIDE_TRACK = 'workshop';
/** Hub 周辺の広さ（複合施設の真ん中からの距離、マス）。仮値 */
export const HUB_AROUND_RADIUS = 48;
/** 複合施設の大きさと、その中の Hub 本体の位置（systems/hub.js の HUB_COMPLEX_SIZE・HUB_AT と同じ） */
const HUB_SITE = { size: 15, hubX: 5, hubZ: 0 };

/** music/zs/*.b64.txt を MP3 に戻す（tools/pack-bgm.py の逆） */
const BGM_MAGIC = [0x4c, 0x47, 0x42, 0x31];
const BGM_KEY = new TextEncoder().encode('Logistories-BGM/zukisuzuki-in-game-only');
function base64ToBytes(text) {
  const binary = atob(text.trim());
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}
export function unpackBgm(bytes) {
  if (bytes.length < 4 || BGM_MAGIC.some((b, i) => bytes[i] !== b)) return null;
  const out = new Uint8Array(bytes.length - 4);
  const n = BGM_KEY.length;
  for (let i = 0; i < out.length; i += 1) out[i] = bytes[i + 4] ^ BGM_KEY[i % n] ^ ((i * 131) & 0xff);
  return out;
}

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
    /** 鳴らしている環境音の名前 */
    this.ambient = new Set();
    /** このワールドを開いてから Hub があったことがあるか（置き直しで撤去しても曲を止めない） */
    this.hubSeen = false;
    /** 再生機（2つを交互に使う）: [{ id, audio, gain, live, fading }] */
    this.decks = [];
    this.urls = new Map();
    /** 曲 ID → 実際に鳴らしたファイル（'zs' / 'peritune'） */
    this.sources = new Map();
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

  /** Hub の中か周りか（'inside' / 'around' / null） */
  hubZone(x, z) {
    const hub = this.game.hubBuilding;
    if (!hub) return null;
    if (hub.typeId !== 'hub') {
      if (this.game.factory.giantHub.contains(x, z)) return 'inside';
      const center = this.game.hubCenter;
      return Math.hypot(x - center.x, z - center.z) <= HUB_AROUND_RADIUS ? 'around' : null;
    }
    const built = this.game.hubComplexBuilt;
    const minX = built ? hub.x - HUB_SITE.hubX : hub.x;
    const minZ = built ? hub.z - HUB_SITE.hubZ : hub.z;
    const size = built ? HUB_SITE.size : 5;
    if (x >= minX && x <= minX + size && z >= minZ && z <= minZ + size) return 'inside';
    if (Math.hypot(x - (minX + size / 2), z - (minZ + size / 2)) <= HUB_AROUND_RADIUS) return 'around';
    return null;
  }

  /** いまの場所から決まる場面 { key, track, ambient } */
  currentScene() {
    const game = this.game;
    const story = game.story;
    const biome = story?.currentBiome?.() ?? 'plains';
    const position = story?.playerPosition?.() ?? game.player.position;
    const entry = BIOME_MUSIC[biome] ?? BIOME_MUSIC.plains;
    if (!this.hubSeen && !game.hubBuilding) return { key: 'before_hub', track: null, ambient: this.ambientOf(biome, 1) };
    this.hubSeen = true;
    const ambient = this.ambientOf(biome, AMBIENT_WITH_MUSIC);
    const hub = this.hubZone(position.x, position.z);
    if (hub === 'inside') return { key: 'hub_inside', track: HUB_INSIDE_TRACK, ambient };
    if (hub === 'around') return { key: 'hub_around', track: HUB_AROUND_TRACK, ambient };
    if (game.areas?.townAt?.(position.x, position.z)) return { key: 'town', track: TOWN_TRACK, ambient };
    // 同じ曲を使うバイオーム同士は同じ場面にする（森林→疎林で曲を最初からにしない）
    return { key: `b_${entry.track}`, track: entry.track, ambient };
  }

  /** バイオームと昼夜で決まる環境音 { 音の名前: 大きさ } */
  ambientOf(biome, scale) {
    const entry = BIOME_AMBIENT[biome] ?? BIOME_AMBIENT.plains;
    const sounds = (this.game.dayClock?.isNight && entry.night) || entry.day;
    if (entry.full || scale === 1) return sounds;
    return Object.fromEntries(Object.entries(sounds).map(([name, level]) => [name, level * scale]));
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
      // 最初の1曲（ゲーム開始直後・Hub を建てた直後）は待たずに流す
      this.pendingTime = this.sceneKey === null || this.sceneKey === 'before_hub' ? DWELL_SECONDS : 0;
    }
    this.pendingTime += step;
    if (this.pendingTime < DWELL_SECONDS) return;
    this.sceneKey = scene.key;
    this.pendingKey = null;
    this.switchTo(scene.track ?? null);
    this.keepAmbient(scene);
  }

  keepAmbient(scene) {
    const want = scene.ambient ?? {};
    for (const name of this.ambient) if (!want[name]) this.audio.setLoop(name, 0);
    for (const [name, level] of Object.entries(want)) this.audio.setLoop(name, level);
    this.ambient = new Set(Object.keys(want));
  }

  /** 曲のファイルを読んで、使える URL を返す（Blob にしておくので、ループのたびにネットへ行かない）。無ければ PeriTune の曲 */
  async urlOf(id) {
    if (this.urls.has(id)) return this.urls.get(id);
    const asBlob = async (path, unpack) => {
      const response = await fetch(path);
      if (!response.ok) throw new Error(`${path}: ${response.status}`);
      if (!unpack) return response.blob();
      const mp3 = unpackBgm(base64ToBytes(await response.text()));
      if (!mp3) throw new Error(`${path}: 形式が違います`);
      return new Blob([mp3], { type: 'audio/mpeg' });
    };
    const fallback = TRACKS[id]?.fallback;
    const promise = asBlob(`music/zs/${id}.b64.txt`, true)
      .then((blob) => {
        this.sources.set(id, 'zs');
        return blob;
      })
      .catch((error) => {
        if (!fallback) throw error;
        this.sources.set(id, 'peritune');
        return asBlob(`music/${fallback}.mp3`, false);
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
      // 曲名を画面に出す（ui/hud.js、#868）。代わりの曲で鳴らしたときは曲名が違うので出さない
      if (token === this.switchToken && this.sources.get(id) === 'zs') this.game.events.emit('bgm:started', TRACKS[id].name);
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
    return deck ? TRACKS[deck.id]?.name ?? null : null;
  }

  /** タイトルに戻るときなど: すぐ全部止める */
  stopAll() {
    const ctx = this.audio?.ctx;
    this.switchToken = (this.switchToken ?? 0) + 1;
    if (ctx) for (const deck of this.decks) if (deck.live) this.fadeOut(deck, ctx.currentTime);
    for (const name of this.ambient) this.audio.setLoop(name, 0);
    this.ambient.clear();
    this.sceneKey = null;
  }
}

export const BGM_CREDITS = Object.values(TRACKS).filter((track) => track.by !== 'suno').map((track) => track.name);
