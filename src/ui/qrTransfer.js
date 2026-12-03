/**
 * qrTransfer.js
 * セーブデータをQRコードで端末間に移す（路線図メーカーの「QRコードで転送」と同じ方式）。
 *
 * - 送る側: セーブJSONを deflate で圧縮 → 先頭1バイトに圧縮フラグ → Base45 で英数字にする → 決まった文字数で分割し、
 *   複数のQRコードを順に自動で切り替えて表示（周回する）。
 * - 受け取る側: カメラで連続読み取り（jsQR）。順番は問わず、読み逃した分は次の周回で拾う。全部そろうと CRC32 で検証して読み込める。
 *   カメラが使えないときは「写真を撮って読み取る」「画像を選んで読み取る（複数可）」。
 * - 1枚の形式: FG1:<ID4桁>:<番号36進>:<総数36進>:<CRC32 16進8桁>:<Base45データ>
 *   路線図メーカーは RZ1。接頭辞だけ変えて、互いのQRを取り違えないようにしている。
 * - ライブラリ（qrcode-generator 1.4.4 / jsQR 1.4.0、路線図メーカーと同じもの）は src/lib/ に置き、この画面を開いたときに読み込む。
 * - 通信は使わない。
 */
import { el } from './dom.js';

const PREFIX = 'FG1';
const QRRE = /^FG1:([0-9A-Z]{4}):([0-9A-Z]+):([0-9A-Z]+):([0-9A-F]{8}):([\s\S]*)$/;
const SPEEDS = [{ v: 2200, t: 'ゆっくり' }, { v: 1300, t: 'ふつう' }, { v: 750, t: 'はやい' }];
const SIZES = [{ v: 250, t: '少なめ' }, { v: 450, t: 'ふつう' }, { v: 800, t: '多め' }, { v: 1200, t: '最大' }];

/* ---------- ライブラリの読み込み（初回だけ） ---------- */
const libPromises = new Map();
function loadLib(globalName, file) {
  if (window[globalName]) return Promise.resolve(window[globalName]);
  if (!libPromises.has(file)) {
    libPromises.set(file, new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = new URL(`../lib/${file}`, import.meta.url).href;
      script.onload = () => (window[globalName] ? resolve(window[globalName]) : reject(new Error(file)));
      script.onerror = () => { libPromises.delete(file); reject(new Error(file)); };
      document.head.appendChild(script);
    }));
  }
  return libPromises.get(file);
}

/* ---------- 符号化（路線図メーカーと同じ） ---------- */
const B45 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:';
export function b45enc(u8) {
  let out = '';
  for (let i = 0; i < u8.length; i += 2) {
    if (i + 1 < u8.length) {
      const n = u8[i] * 256 + u8[i + 1];
      out += B45[n % 45] + B45[Math.floor(n / 45) % 45] + B45[Math.floor(n / 2025)];
    } else {
      const n = u8[i];
      out += B45[n % 45] + B45[Math.floor(n / 45)];
    }
  }
  return out;
}
export function b45dec(str) {
  const v = [];
  for (const ch of str) {
    const k = B45.indexOf(ch);
    if (k < 0) return null;
    v.push(k);
  }
  const out = [];
  for (let i = 0; i < v.length; i += 3) {
    if (i + 2 < v.length) {
      const n = v[i] + v[i + 1] * 45 + v[i + 2] * 2025;
      if (n > 65535) return null;
      out.push(n >> 8, n & 255);
    } else if (i + 1 < v.length) {
      const n = v[i] + v[i + 1] * 45;
      if (n > 255) return null;
      out.push(n);
    } else return null;
  }
  return new Uint8Array(out);
}
let crcTable = null;
function crc32(u8) {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      crcTable[n] = c >>> 0;
    }
  }
  let c = 0xFFFFFFFF;
  for (let i = 0; i < u8.length; i++) c = crcTable[(c ^ u8[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}
const crcHex = (u8) => crc32(u8).toString(16).toUpperCase().padStart(8, '0');
async function zRun(kind, u8) {
  const stream = kind === 'deflate' ? new CompressionStream('deflate') : new DecompressionStream('deflate');
  const writer = stream.writable.getWriter();
  writer.write(u8);
  writer.close();
  return new Uint8Array(await new Response(stream.readable).arrayBuffer());
}

/** 文字列を分割QR用の文字列の配列にする */
export async function buildChunks(text, sizeChars) {
  const raw = new TextEncoder().encode(text);
  let flag = 0;
  let body = raw;
  if (typeof CompressionStream !== 'undefined') {
    try {
      const z = await zRun('deflate', raw);
      if (z.length < raw.length) { flag = 1; body = z; }
    } catch { /* 圧縮できなければそのまま */ }
  }
  const payload = new Uint8Array(body.length + 1);
  payload[0] = flag;
  payload.set(body, 1);
  const crc = crcHex(payload);
  const data = b45enc(payload);
  const n = Math.max(1, Math.ceil(data.length / sizeChars));
  const A = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  let sid = '';
  for (let i = 0; i < 4; i++) sid += A[Math.floor(Math.random() * 36)];
  const chunks = [];
  for (let i = 0; i < n; i++) chunks.push(`${PREFIX}:${sid}:${i.toString(36).toUpperCase()}:${n.toString(36).toUpperCase()}:${crc}:${data.slice(i * sizeChars, (i + 1) * sizeChars)}`);
  return { chunks, bytes: payload.length, raw: raw.length };
}

/** 受け取った断片を集める。全部そろったら元の文字列を返す */
export class ChunkReceiver {
  constructor() { this.reset(); }
  reset() { this.sid = ''; this.n = 0; this.crc = ''; this.parts = new Map(); this.done = false; this.text = ''; }
  /** @returns {'foreign'|'ignored'|'new'|'dup'|'complete'} */
  feed(text) {
    const m = QRRE.exec(String(text));
    if (!m) return 'foreign';
    const sid = m[1];
    const i = parseInt(m[2], 36);
    const n = parseInt(m[3], 36);
    if (!(n >= 1 && i >= 0 && i < n)) return 'ignored';
    if (this.sid !== sid) { this.reset(); this.sid = sid; this.n = n; this.crc = m[4]; }
    if (this.done) return 'dup';
    if (this.parts.has(i)) return 'dup';
    this.parts.set(i, m[5]);
    return this.parts.size === this.n ? 'complete' : 'new';
  }
  /** 全部そろった断片を復元する。失敗時は理由を投げる */
  async assemble() {
    let all = '';
    for (let i = 0; i < this.n; i++) all += this.parts.get(i);
    const u8 = b45dec(all);
    if (!u8 || u8.length < 2 || crcHex(u8) !== this.crc) throw new Error('受信データが壊れています。もう一度読み取ってください。');
    let body = u8.subarray(1);
    if (u8[0] === 1) {
      if (typeof DecompressionStream === 'undefined') throw new Error('このブラウザは圧縮データを読めません。送る側と受け取る側を新しいブラウザにしてください。');
      body = await zRun('inflate', body);
    }
    this.text = new TextDecoder().decode(body);
    this.done = true;
    return this.text;
  }
}

function drawQr(canvas, text) {
  const qr = window.qrcode(0, 'M');
  qr.addData(text, 'Alphanumeric');
  qr.make();
  const n = qr.getModuleCount();
  const quiet = 4;
  const cell = Math.max(3, Math.floor(640 / (n + quiet * 2)));
  const px = (n + quiet * 2) * cell;
  canvas.width = canvas.height = px;
  const g = canvas.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, px, px);
  g.fillStyle = '#000';
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) g.fillRect((c + quiet) * cell, (r + quiet) * cell, cell, cell);
}

/**
 * セーブ画面の「QRコードで転送」欄を作る。
 * @param {{ getText: () => string, onReceive: (text: string) => void }} options
 *   getText: 送るセーブデータ（JSON文字列）／onReceive: 受け取ったデータを読み込む
 */
export function qrTransferSection({ getText, onReceive }) {
  const scanCanvas = document.createElement('canvas');
  const segGroup = (label, choices, initial, onPick) => {
    let value = initial;
    const group = el('div', { class: 'qr-seg', role: 'group', 'aria-label': label });
    for (const choice of choices) {
      group.append(el('button', { class: 'btn btn--sm', type: 'button', 'aria-pressed': String(choice.v === initial), onclick: (event) => {
        value = choice.v;
        for (const b of group.children) b.setAttribute('aria-pressed', String(b === event.currentTarget));
        onPick(value);
      }, text: choice.t }));
    }
    return { group, get: () => value };
  };
  // パネルが閉じたら止める（パネルは閉じると中身ごと捨てられる）
  const alive = () => root.isConnected && !root.closest('[hidden]');

  /* ---------- 送る ---------- */
  const tx = { chunks: [], i: 0, timer: 0, play: true, build: null };
  const qrCanvas = el('canvas', { class: 'qr-canvas', width: 10, height: 10, 'aria-label': '転送用のQRコード' });
  const txStat = el('p', { class: 'qr-stat', 'aria-live': 'polite' });
  const playBtn = el('button', { class: 'btn btn--sm', type: 'button', text: '停止', onclick: () => {
    tx.play = !tx.play;
    playBtn.textContent = tx.play ? '停止' : '再生';
    show();
    schedule();
  } });
  const step = (d) => {
    if (!tx.chunks.length) return;
    tx.i = (tx.i + d + tx.chunks.length) % tx.chunks.length;
    show();
    schedule();
  };
  const speed = segGroup('切り替えの速さ', SPEEDS, 1300, () => schedule());
  const size = segGroup('1枚の量', SIZES, 450, () => startSend());
  const show = () => {
    const n = tx.chunks.length;
    if (!n) return;
    drawQr(qrCanvas, tx.chunks[tx.i]);
    txStat.textContent = `${tx.i + 1} / ${n} 枚目（データ ${Math.round(tx.build.bytes / 102.4) / 10} KB）${tx.play && n > 1 ? '　自動で切り替わります' : n > 1 ? '　停止中' : ''}`;
  };
  function schedule() {
    clearTimeout(tx.timer);
    if (!tx.play || tx.chunks.length < 2) return;
    tx.timer = setTimeout(() => {
      if (!alive() || sendPane.hidden) return;
      tx.i = (tx.i + 1) % tx.chunks.length;
      show();
      schedule();
    }, speed.get());
  }
  async function startSend() {
    clearTimeout(tx.timer);
    txStat.textContent = '準備中…';
    try {
      await loadLib('qrcode', 'qrcode.min.js');
      tx.build = await buildChunks(getText(), size.get());
    } catch (error) {
      txStat.textContent = `QRコードを作れませんでした（${error.message}）`;
      return;
    }
    tx.chunks = tx.build.chunks;
    tx.i = 0;
    tx.play = true;
    playBtn.textContent = '停止';
    show();
    schedule();
  }
  const sendPane = el('div', { class: 'qr-pane' }, [
    el('div', { class: 'qr-box' }, [qrCanvas]),
    txStat,
    el('div', { class: 'panel__actions qr-ctl' }, [
      el('button', { class: 'btn btn--sm', type: 'button', text: '前へ', onclick: () => step(-1) }),
      playBtn,
      el('button', { class: 'btn btn--sm', type: 'button', text: '次へ', onclick: () => step(1) }),
    ]),
    el('div', { class: 'qr-opt' }, [el('span', { text: '切り替え' }), speed.group, el('span', { text: '1枚の量' }), size.group]),
    el('p', { class: 'save-note', text: '受け取る側の端末でセーブ画面の「QRコードで転送 → 受け取る」を開き、このコードにカメラを向けてください。順番は問わず、読み逃した分は次の周回で読めます。全部そろうと自動で完了します。読み取りにくいときは「1枚の量」を少なめに。' }),
  ]);

  /* ---------- 受け取る ---------- */
  const rx = new ChunkReceiver();
  const cam = { stream: null, on: false, timer: 0 };
  const video = el('video', { class: 'qr-video', playsinline: true, muted: true, hidden: true });
  video.muted = true;
  const prog = el('div', { class: 'qr-prog', 'aria-label': '受信の進み具合' });
  const rxMsg = el('p', { class: 'qr-stat', 'aria-live': 'polite', text: '送る側のQRコードを読み取ってください。' });
  const msg = (text) => { rxMsg.textContent = text; };
  const loadBtn = el('button', { class: 'btn btn--primary', type: 'button', hidden: true, text: 'このセーブを読み込む', onclick: () => onReceive(rx.text) });
  const camBtn = el('button', { class: 'btn', type: 'button', text: 'カメラで読み取る', onclick: () => (cam.on ? camStop() : camStart()) });
  const renderProg = () => {
    prog.replaceChildren(...Array.from({ length: rx.n }, (_, i) => el('i', { class: rx.parts.has(i) ? 'on' : null })));
    if (!rx.done) msg(`${rx.parts.size} / ${rx.n} 枚を受け取りました`);
  };
  const rxReset = () => {
    rx.reset();
    prog.replaceChildren();
    loadBtn.hidden = true;
    msg('送る側のQRコードを読み取ってください。');
  };
  async function feed(text) {
    const before = rx.sid;
    const result = rx.feed(text);
    if (result === 'foreign') { msg('このゲームのQRコードではありません'); return; }
    if (rx.sid !== before) loadBtn.hidden = true;
    if (result === 'new' || result === 'complete') renderProg();
    if (result !== 'complete') return;
    camStop();
    try {
      await rx.assemble();
    } catch (error) {
      msg(error.message);
      rx.reset();
      return;
    }
    msg(`すべて受け取りました（${rx.n}枚）。「このセーブを読み込む」で今のワールドと入れ替わります。`);
    loadBtn.hidden = false;
  }
  async function camStart() {
    if (!navigator.mediaDevices?.getUserMedia) { msg('この画面ではカメラを使えません。「写真を撮って読み取る」か「画像を選んで読み取る」をお使いください。'); return; }
    try {
      await loadLib('jsQR', 'jsqr.min.js');
      cam.stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
    } catch (error) {
      msg(`カメラを開けませんでした（${error?.name ?? error?.message ?? 'エラー'}）。許可されていないか、この画面では使えない可能性があります。「写真を撮って読み取る」か「画像を選んで読み取る」をお使いください。`);
      return;
    }
    video.srcObject = cam.stream;
    video.hidden = false;
    try { await video.play(); } catch { /* 自動再生が拒否されても読み取りは続ける */ }
    cam.on = true;
    camBtn.textContent = 'カメラを止める';
    msg('QRコードにカメラを向けてください');
    scanLoop();
  }
  function camStop() {
    cam.on = false;
    clearTimeout(cam.timer);
    if (cam.stream) { for (const track of cam.stream.getTracks()) track.stop(); cam.stream = null; }
    video.srcObject = null;
    video.hidden = true;
    camBtn.textContent = 'カメラで読み取る';
  }
  function scanLoop() {
    if (!cam.on) return;
    if (!alive() || recvPane.hidden) { camStop(); return; }
    if (video.readyState >= 2 && video.videoWidth) {
      const sc = Math.min(1, 960 / Math.max(video.videoWidth, video.videoHeight));
      const w = Math.round(video.videoWidth * sc);
      const h = Math.round(video.videoHeight * sc);
      scanCanvas.width = w;
      scanCanvas.height = h;
      const g = scanCanvas.getContext('2d', { willReadFrequently: true });
      g.drawImage(video, 0, 0, w, h);
      const r = window.jsQR(g.getImageData(0, 0, w, h).data, w, h, { inversionAttempts: 'dontInvert' });
      if (r?.data) feed(r.data);
    }
    cam.timer = setTimeout(scanLoop, 70);
  }
  async function decodeFile(file) {
    let bmp = null;
    try { bmp = await createImageBitmap(file); } catch { bmp = null; }
    if (!bmp) {
      bmp = await new Promise((resolve) => {
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = () => resolve(null);
        image.src = URL.createObjectURL(file);
      });
    }
    if (!bmp) return null;
    const W = bmp.width || bmp.naturalWidth;
    const H = bmp.height || bmp.naturalHeight;
    for (const maxD of [1600, 2600, 1000]) {
      const sc = Math.min(1, maxD / Math.max(W, H));
      const w = Math.max(1, Math.round(W * sc));
      const h = Math.max(1, Math.round(H * sc));
      scanCanvas.width = w;
      scanCanvas.height = h;
      const g = scanCanvas.getContext('2d', { willReadFrequently: true });
      g.drawImage(bmp, 0, 0, w, h);
      const r = window.jsQR(g.getImageData(0, 0, w, h).data, w, h, { inversionAttempts: 'attemptBoth' });
      if (r?.data) return r.data;
    }
    return null;
  }
  async function readFiles(files) {
    try { await loadLib('jsQR', 'jsqr.min.js'); } catch (error) { msg(`読み取りの準備ができませんでした（${error.message}）`); return; }
    let ok = 0;
    let ng = 0;
    for (const file of files) {
      const text = await decodeFile(file);
      if (text) { await feed(text); ok++; } else ng++;
    }
    if (!rx.done) msg(`${rx.parts.size ? `${rx.parts.size} / ${rx.n} 枚を受け取りました。` : ''}${ok}枚から読み取りました${ng ? `（${ng}枚は読み取れませんでした）` : ''}`);
  }
  const fileInput = (attrs) => el('input', { type: 'file', accept: 'image/*', hidden: true, ...attrs, onchange: (event) => {
    const files = [...event.target.files];
    event.target.value = '';
    if (files.length) readFiles(files);
  } });
  const shotInput = fileInput({ capture: 'environment' });
  const pickInput = fileInput({ multiple: true });
  const recvPane = el('div', { class: 'qr-pane', hidden: true }, [
    el('div', { class: 'qr-cam' }, [video]),
    prog,
    rxMsg,
    el('div', { class: 'panel__actions qr-recv-actions' }, [
      camBtn,
      el('button', { class: 'btn', type: 'button', text: '写真を撮って読み取る', onclick: () => shotInput.click() }),
      el('button', { class: 'btn', type: 'button', text: '画像を選んで読み取る', onclick: () => pickInput.click() }),
      el('button', { class: 'btn', type: 'button', text: '最初からやり直す', onclick: () => { camStop(); rxReset(); } }),
    ]),
    shotInput,
    pickInput,
    el('div', { class: 'panel__actions qr-load' }, [loadBtn]),
    el('p', { class: 'save-note', text: 'カメラが使えない場合は「写真を撮って読み取る」か、QRを撮った画像を「画像を選んで読み取る」（複数選択可）で読み込めます。読み込むと今のワールドは置き換わるので、必要なら先に保存してください。' }),
  ]);

  /* ---------- 切り替え ---------- */
  const tabs = el('div', { class: 'qr-tabs', role: 'group', 'aria-label': '送る・受け取る' });
  const setTab = (mode) => {
    body.hidden = false;
    for (const b of tabs.children) b.setAttribute('aria-pressed', String(b.dataset.mode === mode));
    sendPane.hidden = mode !== 'send';
    recvPane.hidden = mode !== 'recv';
    if (mode === 'send') { camStop(); startSend(); } else { clearTimeout(tx.timer); }
  };
  tabs.append(
    el('button', { class: 'btn', type: 'button', dataset: { mode: 'send' }, 'aria-pressed': 'false', text: '送る（QRを表示）', onclick: () => setTab('send') }),
    el('button', { class: 'btn', type: 'button', dataset: { mode: 'recv' }, 'aria-pressed': 'false', text: '受け取る（読み取り）', onclick: () => setTab('recv') }),
  );
  // 押すまで中身を開かない（QRの生成とカメラは使うときだけ）
  const body = el('div', { class: 'qr-body', hidden: true }, [sendPane, recvPane]);

  const root = el('div', { class: 'save-section qr-transfer' }, [
    el('h3', { class: 'save-section__title', text: 'QRコードで転送' }),
    el('p', { class: 'save-note', text: 'PCとスマホの間で、今のワールドをQRコードで移せます。通信は使いません（路線図メーカーと同じ方式）。' }),
    tabs,
    body,
  ]);
  return root;
}
