/**
 * itemIcons.js
 * アイテムのアイコン画像を、3Dモデル（render/itemModels.js）から起動時に一度だけ描いて作る。
 *
 * - 小さな別キャンバスに Babylon のエンジンを作り、全アイテムを斜め上から撮って PNG（data URL）にする。終わったらエンジンは捨てる。
 *   撮るのは Babylon の CreateScreenshotUsingRenderTargetAsync（仕様 #673）。キャンバスに描いて写すより速く、絵は同じ。
 * - 暗い背景でも形が読めるよう、2D キャンバスで黒い縁取りを付ける。
 * - 作った画像は同じ版のあいだ localStorage に保存し、次回の起動を速くする（保存できなくても動く）。途中までの分も保存し、次回は足りない分だけ作る。
 * - 起動中に作るのは 15 秒まで。残りはゲームが始まってから少しずつ作り、画面に出ている色の四角に入れる。
 */
import { buildItemModel, TOOL_MODEL_IDS, ICON_VIEWS, iconViewFor } from '../render/itemModels.js';
import GUN_ICONS from '../../assets/guns/gunIcons.js';

const SIZE = 96;
const CACHE_KEY = 'factory-proto-item-icons';
const CACHE_VERSION = 'v13'; // モデルや撮り方を変えたら上げる

const urls = new Map();
const DEFAULT_VIEW = { alpha: -Math.PI / 2 - 0.6, beta: 0.95 };

/** アイテムのアイコン画像の URL（まだ無ければ null） */
export function itemIconUrl(itemId) {
  return urls.get(itemId) ?? null;
}

/** 同じ版で作り終えたアイコンを読み込む（途中までの保存も使う）。足りない分は呼び出し側で作る */
function loadCache(signature) {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (parsed.signature !== signature) return;
    for (const [id, url] of Object.entries(parsed.icons)) urls.set(id, url);
  } catch {
    /* 壊れた保存は無視して作り直す */
  }
}

function saveCache(signature) {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify({ signature, icons: Object.fromEntries(urls) }));
  } catch {
    /* 容量不足・プライベートモードなど。保存しないだけ */
  }
}

/** あとから出来たアイコンを、もう画面に出ている色の四角（dom.js の itemIcon / toolIcon）に入れる */
function applyToPage(id) {
  const url = urls.get(id);
  if (!url || typeof document === 'undefined') return;
  const selector = id.startsWith('tool_') ? `.item-icon[data-tool="${id.slice(5)}"]` : `.item-icon[data-item="${id}"]`;
  for (const icon of document.querySelectorAll(`${selector}:not(.has-image)`)) {
    icon.classList.add('has-image');
    icon.style.backgroundImage = `url("${url}")`;
  }
}

/** 黒い縁取りを付けて data URL にする */
async function outlined(url) {
  const source = new Image();
  source.src = url;
  await source.decode();
  const out = document.createElement('canvas');
  out.width = SIZE;
  out.height = SIZE;
  const ctx = out.getContext('2d');
  const sil = document.createElement('canvas');
  sil.width = SIZE;
  sil.height = SIZE;
  const sctx = sil.getContext('2d');
  sctx.drawImage(source, 0, 0, SIZE, SIZE);
  sctx.globalCompositeOperation = 'source-in';
  sctx.fillStyle = 'rgba(6,8,10,0.92)';
  sctx.fillRect(0, 0, SIZE, SIZE);
  for (const [dx, dy] of [[-2, 0], [2, 0], [0, -2], [0, 2], [-1.5, -1.5], [1.5, -1.5], [-1.5, 1.5], [1.5, 1.5]]) ctx.drawImage(sil, dx, dy);
  ctx.drawImage(source, 0, 0, SIZE, SIZE);
  return out.toDataURL('image/png');
}

/**
 * 全アイテムのアイコンを作る。失敗しても例外は投げず、アイコンは色の四角のままになる。
 * @param {object} gameData loadGameData() の結果
 */
export async function generateItemIcons(gameData) {
  const ids = [...gameData.items.keys(), ...TOOL_MODEL_IDS];
  const signature = `${CACHE_VERSION}:${ids.map((id) => `${id}=${gameData.items.get(id)?.color}`).join(',')}`;
  loadCache(signature);
  // 銃は GLB のモデルを前もって撮った絵（assets/guns/gunIcons.js、tools/gun-icons.html で作る）
  for (const [id, url] of Object.entries(GUN_ICONS)) if (gameData.items.has(id)) urls.set(id, url);
  const missing = ids.filter((id) => !urls.has(id));
  if (missing.length === 0) return;

  let engine = null;
  let beat = 0;
  try {
    const canvas = document.createElement('canvas');
    canvas.width = SIZE;
    canvas.height = SIZE;
    engine = new BABYLON.Engine(canvas, false, { premultipliedAlpha: false, stencil: false, alpha: true });
    engine.setSize(SIZE, SIZE);
    // 撮った絵はフレームの終わりに届く。描画ループは画面が隠れると止まるので、タイマーでフレームを送る
    const own = engine;
    beat = setInterval(() => {
      own.beginFrame();
      own.endFrame();
    }, 1);
    const scene = new BABYLON.Scene(engine);
    scene.clearColor = new BABYLON.Color4(0, 0, 0, 0);
    scene.ambientColor = new BABYLON.Color3(0.3, 0.3, 0.3);

    const hemi = new BABYLON.HemisphericLight('icon_sky', new BABYLON.Vector3(0, 1, 0), scene);
    hemi.intensity = 0.75;
    hemi.groundColor = new BABYLON.Color3(0.25, 0.27, 0.3);
    const key = new BABYLON.DirectionalLight('icon_key', new BABYLON.Vector3(0.5, -1, 0.35), scene);
    key.intensity = 0.85;
    // カメラ側からの弱い補助光（真横から撮る銃などが影で潰れないように）
    const fill = new BABYLON.DirectionalLight('icon_fill', new BABYLON.Vector3(0, -1, 0), scene);
    fill.intensity = 0.45;
    fill.specular = BABYLON.Color3.Black();

    // 斜め上（ゲームの既定カメラに近い見下ろし）から、少しだけ遠近のある狭い画角で撮る
    const camera = new BABYLON.ArcRotateCamera('icon_cam', -Math.PI / 2 - 0.6, 0.95, 1, BABYLON.Vector3.Zero(), scene);
    camera.fov = 0.42;
    camera.minZ = 0.01;
    scene.activeCamera = camera;

    const shoot = async (id) => {
      let mesh = null;
      try {
        mesh = buildItemModel(scene, gameData, id);
        mesh.computeWorldMatrix(true);
        mesh.refreshBoundingInfo();
        const { boundingSphere } = mesh.getBoundingInfo();
        const view = ICON_VIEWS[id] ?? iconViewFor(gameData.items.get(id)) ?? DEFAULT_VIEW;
        // target を先に変える（ArcRotateCamera は target を変えると今の位置から角度を計算し直すため）
        camera.target = boundingSphere.centerWorld.clone();
        camera.alpha = view.alpha;
        camera.beta = view.beta;
        camera.radius = (boundingSphere.radiusWorld / Math.sin(camera.fov / 2)) * 0.98;
        camera.getViewMatrix(true);
        fill.direction = camera.target.subtract(camera.position).normalize();
        await scene.whenReadyAsync();
        const shot = await BABYLON.Tools.CreateScreenshotUsingRenderTargetAsync(own, camera, SIZE, 'image/png', 4, false);
        urls.set(id, await outlined(shot));
      } catch (error) {
        console.warn(`アイコンを作れませんでした: ${id}`, error);
      } finally {
        mesh?.dispose();
      }
    };

    // 起動中は 15 秒まで。遅い端末で残った分は、ゲームが始まってから少しずつ作って画面に入れる
    // （2026-12-16: 以前は残りを捨てて保存もしなかったため、遅い端末では毎回同じアイテムが色の四角のままだった）
    const started = performance.now();
    let index = 0;
    while (index < missing.length && performance.now() - started < 15000) await shoot(missing[index++]);
    saveCache(signature);
    if (index < missing.length) {
      const ownBeat = beat;
      engine = null; // 後片付けは続きの側で
      beat = 0;
      // await しない（返すと起動側の await が待ってしまう）
      (async () => {
        try {
          for (; index < missing.length; index++) {
            await new Promise((resolve) => setTimeout(resolve, 30));
            await shoot(missing[index]);
            applyToPage(missing[index]);
            if (index % 8 === 7) saveCache(signature); // 途中で閉じても次回は続きから
          }
          saveCache(signature);
        } finally {
          clearInterval(ownBeat);
          own.dispose();
        }
      })().catch((error) => console.warn('アイテムのアイコンの続きを作れませんでした', error));
    }
  } catch (error) {
    console.warn('アイテムのアイコンを作れませんでした', error);
  } finally {
    clearInterval(beat);
    engine?.dispose();
  }
}
