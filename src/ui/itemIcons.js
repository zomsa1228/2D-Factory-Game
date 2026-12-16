/**
 * itemIcons.js
 * アイテムのアイコン画像を、3Dモデル（render/itemModels.js）から起動時に一度だけ描いて作る。
 *
 * - 小さな別キャンバスに Babylon のエンジンを作り、全アイテムを斜め上から撮って PNG（data URL）にする。終わったらエンジンは捨てる。
 * - 暗い背景でも形が読めるよう、2D キャンバスで黒い縁取りを付ける。
 * - 作った画像は同じ版のあいだ localStorage に保存し、次回の起動を速くする（保存できなくても動く）。
 */
import { buildItemModel, TOOL_MODEL_IDS, ICON_VIEWS, iconViewFor } from '../render/itemModels.js';
import GUN_ICONS from '../../assets/guns/gunIcons.js';

const SIZE = 96;
const CACHE_KEY = 'factory-proto-item-icons';
const CACHE_VERSION = 'v10'; // モデルや撮り方を変えたら上げる

const urls = new Map();
const DEFAULT_VIEW = { alpha: -Math.PI / 2 - 0.6, beta: 0.95 };

/** アイテムのアイコン画像の URL（まだ無ければ null） */
export function itemIconUrl(itemId) {
  return urls.get(itemId) ?? null;
}

function loadCache(signature) {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw);
    if (parsed.signature !== signature) return false;
    for (const [id, url] of Object.entries(parsed.icons)) urls.set(id, url);
    return true;
  } catch {
    return false;
  }
}

function saveCache(signature) {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify({ signature, icons: Object.fromEntries(urls) }));
  } catch {
    /* 容量不足・プライベートモードなど。保存しないだけ */
  }
}

/** 黒い縁取りを付けて data URL にする */
function outlined(source) {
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
  // 銃は GLB のモデルを前もって撮った絵（assets/guns/gunIcons.js、tools/gun-icons.html で作る）
  for (const [id, url] of Object.entries(GUN_ICONS)) if (gameData.items.has(id)) urls.set(id, url);
  if (loadCache(signature)) return;

  let engine = null;
  try {
    const canvas = document.createElement('canvas');
    canvas.width = SIZE;
    canvas.height = SIZE;
    engine = new BABYLON.Engine(canvas, true, { preserveDrawingBuffer: true, premultipliedAlpha: false, stencil: false, alpha: true });
    engine.setSize(SIZE, SIZE);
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

    const started = performance.now();
    for (const id of ids) {
      if (GUN_ICONS[id]) continue;
      // 遅い端末でも起動を止めすぎない（残りは色の四角のまま。次回の起動で作り直す）
      if (performance.now() - started > 15000) throw new Error('時間切れ');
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
        scene.render();
        urls.set(id, outlined(canvas));
      } catch (error) {
        console.warn(`アイコンを作れませんでした: ${id}`, error);
      } finally {
        mesh?.dispose();
      }
    }
    if (ids.every((id) => urls.has(id))) saveCache(signature);
  } catch (error) {
    console.warn('アイテムのアイコンを作れませんでした', error);
  } finally {
    engine?.dispose();
  }
}
