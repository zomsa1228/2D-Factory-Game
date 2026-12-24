/**
 * saveStore.js
 * ワールドのセーブ（JSON文字列）をどこに置くかをまとめる（2026-12-08 ユーザー「ブラウザに保存系統が動いてない」）。
 *
 * 公開版は claude.ai のページの中（別サイトの iframe）で動くため、localStorage が
 * - 使えない（サードパーティのデータを止める設定・アプリ内表示など。setItem が例外を投げる）
 * - 使えても閉じると消える・端末ごとにばらばら
 * ことがある。そこで保存先を2つ重ねる。
 *
 * 1. この端末（localStorage）: 使えるときだけ。容量が足りないときはアイテムアイコンのキャッシュを消してもう一度試す。
 * 2. クラウド（Artifact の db 機能、Claude のアカウントごとの非公開領域 data/users/<id>/）:
 *    claude.ai の中で開いていて、書き込める人（作者など）のときだけ。ほかの端末でも同じセーブを続けられる。
 *    1文書 256KiB の上限があるので、gzip＋Base64 にして 180,000 文字ごとに分けて置く。
 *    分けた文書は世代（gen）付きの名前にし、全部書けてから目次（save-world）を差し替える（途中で失敗しても前のセーブが残る）。
 *
 * 読み込みは「どちらか新しい方」（セーブの savedAt で比べる）。起動時に init() で一度だけ両方を読む。
 * 書き込みは write()：この端末へはすぐ、クラウドへは順番に（書いている間に来た分は最後の1回だけ送る）。
 *
 * 時代の組み直し（2.61.0、仕様 #781）より前のセーブは引き継がない（ユーザー決定）。置き場所の名前を変えて、前のセーブは消さずに残す。
 */
const DEFAULT_KEY = 'factory-proto-world-2';
/** 2.60 までのセーブの置き場所（文字をASCIIに直すだけで、続きからは読み込まない） */
const OLD_KEY = 'factory-proto-world';
const OLD_CLOUD_META = 'save-world';
const ICON_CACHE_KEY = 'factory-proto-item-icons';
const CLOUD_META = 'save-world-2';
const CLOUD_FORMAT = 'logistories-save-chunks';
const CHUNK_CHARS = 180000;
const CLOUD_TIMEOUT_MS = 9000;

/** セーブ文字列の保存時刻（ミリ秒）。読めなければ 0 */
export function savedAtOf(text) {
  if (!text) return 0;
  const match = /"savedAt"\s*:\s*"([^"]+)"/.exec(text.slice(0, 400));
  const time = match ? Date.parse(match[1]) : NaN;
  return Number.isFinite(time) ? time : 0;
}

/** JSON文字列の中のASCII以外の文字を \uXXXX に直す（中身は同じ。2026-12-24 ユーザー「いままでのセーブデータは変換する」） */
export function asciiText(text) {
  return text.replace(/[\u007f-\uffff]/g, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`);
}

const withTimeout = (promise, ms) => Promise.race([promise, new Promise((resolve) => setTimeout(() => resolve(null), ms))]);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/* ---------- 圧縮（gzip が無いブラウザでは無圧縮） ---------- */
async function packText(text) {
  if (typeof CompressionStream !== 'function') return { encoding: 'plain', body: text };
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'));
  const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return { encoding: 'gzip-base64', body: btoa(binary) };
}

async function unpackText(encoding, body) {
  if (encoding === 'plain') return body;
  if (encoding !== 'gzip-base64' || typeof DecompressionStream !== 'function') throw new Error('このブラウザではクラウドのセーブを展開できません');
  const binary = atob(body);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).text();
}

export class SaveStore {
  constructor(key = DEFAULT_KEY) {
    this.key = key;
    this.text = null;
    /** この端末に保存できるか（null = まだ試していない） */
    this.localWorks = null;
    /** クラウドの状態: checking / on / off（claude.ai の外・未ログイン）/ readonly（書き込めない人） */
    this.cloudState = 'checking';
    this.cloud = null;
    this.cloudSavedAt = null;
    this.cloudError = null;
    this.writing = null;
    this.pendingText = null;
    this.listeners = new Set();
    this.ready = null;
    /** 引き継げない前の版のセーブ（2.60 まで）が残っているか */
    this.hasOldSave = false;
  }

  /** 状態が変わったら呼ぶ（セーブ画面の表示用）。戻り値で解除 */
  subscribe(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  emit() {
    for (const listener of this.listeners) {
      try {
        listener(this);
      } catch (error) {
        console.warn('[save]', error);
      }
    }
  }

  /* ---------- 起動時 ---------- */
  /** 両方の保存先を読み、新しい方を選ぶ。何度呼んでも1回だけ動く */
  init() {
    if (!this.ready) this.ready = this.load();
    return this.ready;
  }

  async load() {
    this.text = this.readLocal();
    const cloud = await withTimeout(this.connectCloud(), CLOUD_TIMEOUT_MS);
    if (!cloud) {
      // まだ返事が無いだけのこともあるので、後から来たら使う（この回の読み込みには間に合わない）
      if (this.cloudState === 'checking') this.connectLater();
      this.emit();
      return this.text;
    }
    try {
      const cloudText = await withTimeout(this.readCloud(), CLOUD_TIMEOUT_MS);
      if (cloudText && savedAtOf(cloudText) > savedAtOf(this.text)) {
        this.text = asciiText(cloudText);
        this.writeLocal(this.text); // この端末にも写しておく（クラウドの方は次に保存したときASCIIになる）
      }
    } catch (error) {
      console.warn('[save] クラウドのセーブを読めませんでした', error);
      this.cloudError = 'クラウドのセーブを読めませんでした';
    }
    this.emit();
    return this.text;
  }

  connectLater() {
    this.connectCloud().then(() => this.emit()).catch(() => {});
  }

  /** claude.ai の Artifact の中なら db と user を使えるようにする */
  connectCloud() {
    if (this.connecting) return this.connecting;
    this.connecting = (async () => {
      const api = typeof window !== 'undefined' ? window.claude : null;
      if (!api || typeof api.use !== 'function') {
        this.cloudState = 'off';
        return null;
      }
      try {
        const [db, user] = await Promise.all([api.use('db'), api.use('user')]);
        const id = db && user ? await user.id() : null;
        if (!id) {
          this.cloudState = 'off';
          return null;
        }
        this.cloud = { db, base: `data/users/${id}` };
        this.cloudState = 'on';
        return this.cloud;
      } catch (error) {
        console.warn('[save] クラウド保存を使えません', error);
        this.cloudState = 'off';
        return null;
      }
    })();
    return this.connecting;
  }

  /* ---------- この端末 ---------- */
  readLocal() {
    try {
      if (window.localStorage.getItem(OLD_KEY)) this.hasOldSave = true;
      this.convertLocal(OLD_KEY);
      const text = this.convertLocal(this.key);
      this.localWorks = true;
      return text;
    } catch {
      this.localWorks = false;
      return null;
    }
  }

  /**
   * この端末のセーブに日本語がそのまま入っていたら、ASCIIだけに書き直す。
   * 直したものが元と同じ中身だと確かめてから置き換える。壊れたJSONや容量不足のときは元のまま残す
   * @returns {string|null} 今のセーブ
   */
  convertLocal(key) {
    const text = window.localStorage.getItem(key);
    if (!text) return text;
    const ascii = asciiText(text);
    if (ascii === text) return text;
    try {
      if (JSON.stringify(JSON.parse(ascii)) !== JSON.stringify(JSON.parse(text))) return text;
      window.localStorage.setItem(key, ascii);
      return ascii;
    } catch (error) {
      console.warn('[save] セーブをASCIIに書き直せませんでした（元のまま使います）', error);
      return text;
    }
  }

  writeLocal(text) {
    try {
      window.localStorage.setItem(this.key, text);
      this.localWorks = true;
      return true;
    } catch (error) {
      // 容量不足ならアイコンのキャッシュ（作り直せる）を消してもう一度
      try {
        if (window.localStorage.getItem(ICON_CACHE_KEY)) {
          window.localStorage.removeItem(ICON_CACHE_KEY);
          window.localStorage.setItem(this.key, text);
          this.localWorks = true;
          return true;
        }
      } catch {
        // 下で失敗扱い
      }
      console.warn('[save] この端末に保存できませんでした', error);
      this.localWorks = false;
      return false;
    }
  }

  /* ---------- クラウド ---------- */
  async readCloud() {
    if (!this.cloud) return null;
    const { db, base } = this.cloud;
    const meta = await db.doc(`${base}/${CLOUD_META}`).get();
    if (!meta.exists) {
      const old = await db.doc(`${base}/${OLD_CLOUD_META}`).get().catch(() => null);
      if (old?.exists) this.hasOldSave = true;
      return null;
    }
    const info = meta.data();
    if (info?.format !== CLOUD_FORMAT || !(info.chunks > 0)) return null;
    const parts = await Promise.all(Array.from({ length: info.chunks }, (_, index) => db.doc(`${base}/${CLOUD_META}-${info.gen}-${index}`).get()));
    if (parts.some((part) => !part.exists)) throw new Error('クラウドのセーブの一部が見つかりません');
    const text = await unpackText(info.encoding, parts.map((part) => part.data().d ?? '').join(''));
    this.cloudSavedAt = info.savedAt ? new Date(info.savedAt) : null;
    return text;
  }

  async writeCloud(text) {
    const { db, base } = this.cloud;
    const metaRef = db.doc(`${base}/${CLOUD_META}`);
    const previous = await metaRef.get().then((snap) => (snap.exists ? snap.data() : null)).catch(() => null);
    const { encoding, body } = await packText(text);
    const gen = Date.now().toString(36);
    const chunks = Math.max(1, Math.ceil(body.length / CHUNK_CHARS));
    for (let index = 0; index < chunks; index += 1) {
      await db.doc(`${base}/${CLOUD_META}-${gen}-${index}`).set({ d: body.slice(index * CHUNK_CHARS, (index + 1) * CHUNK_CHARS) });
    }
    const savedAt = new Date(savedAtOf(text) || Date.now()).toISOString();
    await metaRef.set({ format: CLOUD_FORMAT, gen, chunks, encoding, savedAt, length: text.length });
    // 前の世代を消す（失敗しても次の保存で困らない）
    if (previous?.gen && previous.gen !== gen) {
      for (let index = 0; index < (previous.chunks ?? 0); index += 1) {
        await db.doc(`${base}/${CLOUD_META}-${previous.gen}-${index}`).delete().catch(() => {});
      }
    }
    this.cloudSavedAt = new Date();
  }

  /** クラウドへ順番に送る。送っている間に来たものは最後の1つだけ送る */
  queueCloud(text) {
    this.pendingText = text;
    if (this.writing) return this.writing;
    this.writing = (async () => {
      while (this.pendingText) {
        const next = this.pendingText;
        this.pendingText = null;
        let attempt = 0;
        for (;;) {
          try {
            await this.writeCloud(next);
            this.cloudError = null;
            break;
          } catch (error) {
            const code = error?.code;
            if (code === 'unavailable' && attempt === 0) {
              attempt += 1;
              await sleep(800 + Math.random() * 1200);
              continue;
            }
            console.warn('[save] クラウドに保存できませんでした', error);
            if (code === 'invalid_argument' || code === 'not_granted' || code === 'revoked' || code === 'capability_disabled') {
              // 閲覧だけの人など、書き込めない
              this.cloudState = 'readonly';
              this.pendingText = null;
            }
            this.cloudError = code === 'quota_exceeded' ? 'クラウドの容量がいっぱいです' : 'クラウドに保存できませんでした';
            break;
          }
        }
        this.emit();
      }
      this.writing = null;
    })();
    return this.writing;
  }

  /* ---------- 外から使う ---------- */
  /** 今のセーブ（無ければ null） */
  get() {
    return this.text;
  }

  /**
   * 保存する。戻り値: { local: この端末に書けたか, cloud: クラウドへ送る予定か, done: クラウドの書き込みが終わる Promise }
   */
  write(text) {
    this.text = text;
    const local = this.writeLocal(text);
    let done = Promise.resolve();
    let cloud = false;
    if (this.cloudState === 'on' && this.cloud) {
      cloud = true;
      done = this.queueCloud(text);
    } else if (this.cloudState === 'checking') {
      // 接続を待ってから送る
      cloud = true;
      done = this.connectCloud().then((ready) => (ready && this.text === text ? this.queueCloud(text) : null));
    }
    this.emit();
    return { local, cloud, done };
  }

  /** 保存先の説明（セーブ画面用） */
  describe() {
    const parts = [];
    parts.push(this.localWorks === false ? 'この端末: 使えません' : 'この端末: 使えます');
    if (this.cloudState === 'on') parts.push(`クラウド（Claudeアカウント）: ${this.cloudError ?? (this.cloudSavedAt ? `${this.cloudSavedAt.toLocaleTimeString('ja-JP')} に保存` : '使えます')}`);
    else if (this.cloudState === 'readonly') parts.push('クラウド: 閲覧のみのため保存できません');
    else if (this.cloudState === 'checking') parts.push('クラウド: 確認中…');
    else parts.push('クラウド: この画面では使えません');
    return parts.join('　/　');
  }

  /** どこにも残せないか（JSON書き出しを勧める） */
  get nowhere() {
    return this.localWorks === false && this.cloudState !== 'on' && this.cloudState !== 'checking';
  }
}

/** ゲーム全体で1つ */
export const saveStore = new SaveStore();
