import { uiHeight, uiWidth } from './viewScale.js';
/**
 * uiLayout.js
 * UI配置の調整（2026-12-10 ユーザー「今いじれていない全てのUIの位置を調整させたい、ダイアログレベルでも」）。
 * スマホの操作ボタン以外のUI（画面の表示・パネル・ダイアログ・通知）を、元の位置からのずれ（画面に対する割合）と
 * 大きさで動かす。値は touchControls の配置と同じ保存（縦・横の画面ごと）に 'ui:<id>' の名前で入る。
 * 当て方: CSS の translate / scale（transform とは別の性質なので、各UIが transform で中央寄せ・動きを付けていても壊さない）を
 * <style> にまとめて書く。まだ開いていないダイアログも、開いた瞬間から同じ位置に出る。
 */

/** 調整画面のグループ */
export const UI_GROUPS = [
  ['buttons', '操作ボタン'],
  ['hud', '画面の表示'],
  ['dialogs', 'パネル・ダイアログ'],
];

/**
 * 動かせるUI。preview: false は出ていないときに実物の位置を測らない（previewRect）。fallback は開いていない（画面に出ていない）ときに調整画面で見せる枠の目安
 * （画面に対する割合 [左, 上, 幅, 高さ]、横画面 land / 縦画面 port / 縦画面のコンパクトUI compact（無ければ port））。
 */
export const UI_TARGETS = [
  // 操作ボタンのグループのうち、運転中だけ出るもの（ほかの操作ボタンは touchControls が直接動かす）
  { id: 'steer', group: 'buttons', label: 'ハンドル（運転中）', selector: '.drive-pad--steer', fallback: { land: [0.012, 0.794, 0.292, 0.178], port: [0.024, 0.9, 0.66, 0.086] } },
  { id: 'pedals', group: 'buttons', label: 'ペダル（運転中）', selector: '.drive-pad--pedals', fallback: { land: [0.771, 0.728, 0.218, 0.244], port: [0.534, 0.862, 0.442, 0.124] } },

  // 画面の表示（HUD）
  { id: 'task', group: 'hud', label: '課題', selector: '.hud-task', fallback: { land: [0.012, 0.028, 0.254, 0.172], port: [0.019, 0.055, 0.629, 0.086], compact: [0.019, 0.083, 0.53, 0.083] } },
  { id: 'menu', group: 'hud', label: '右上のメニュー', selector: '.hud-topright', fallback: { land: [0.629, 0.017, 0.362, 0.089], port: [0.019, 0.007, 0.961, 0.041], compact: [0.08, 0.005, 0.9, 0.041] } },
  { id: 'compass', group: 'hud', label: 'コンパス', selector: '.compass-bar', fallback: { land: [0.3, 0.614, 0.4, 0.117], port: [0.14, 0.148, 0.72, 0.048], compact: [0.019, 0.05, 0.79, 0.029] } },
  { id: 'clock', group: 'hud', label: '時計', selector: '.hud-clock', fallback: { land: [0.612, 0.535, 0.088, 0.067], port: [0.14, 0.198, 0.299, 0.027], compact: [0.82, 0.052, 0.16, 0.022] } },
  { id: 'vitals', group: 'hud', label: '体力・空腹', selector: '.hud-vitals', fallback: { land: [0.407, 0.808, 0.188, 0.039], port: [0.3, 0.87, 0.4, 0.02] } },
  { id: 'hotbar', group: 'hud', label: 'ホットバー', selector: '.hud-hotbar', fallback: { land: [0.26, 0.855, 0.48, 0.128], port: [0.02, 0.9, 0.96, 0.06] } },
  { id: 'hotbarLabel', group: 'hud', label: '持ち物の名前', selector: '.hud-hotbar-label', fallback: { land: [0.437, 0.753, 0.126, 0.047], port: [0.341, 0.882, 0.318, 0.025] } },
  { id: 'prompt', group: 'hud', label: '操作のヒント', selector: '.hud-prompt', fallback: { land: [0.433, 0.468, 0.134, 0.051], port: [0.359, 0.231, 0.282, 0.022] } },
  { id: 'sonar', group: 'hud', label: 'ソナーの状態', selector: '.sonar-status', fallback: { land: [0.413, 0.111, 0.175, 0.078], port: [0.3, 0.487, 0.4, 0.036] } },
  { id: 'scan', group: 'hud', label: 'スキャンの状態', selector: '.scan-status', fallback: { land: [0.421, 0.747, 0.158, 0.075], port: [0.324, 0.012, 0.352, 0.035] } },
  { id: 'perf', group: 'hud', label: '負荷表示', selector: '.hud-perf', fallback: { land: [0.009, 0.461, 0.111, 0.049], port: [0.019, 0.281, 0.232, 0.021] } },
  { id: 'buildCamera', group: 'hud', label: '建築中のカメラボタン', selector: '.build-camera', fallback: { land: [0.019, 0.267, 0.109, 0.122], port: [0.743, 0.473, 0.228, 0.052] } },
  { id: 'driveBar', group: 'hud', label: '運転中の表示', selector: '.drive-bar', fallback: { land: [0.342, 0.836, 0.316, 0.147], port: [0.019, 0.79, 0.961, 0.058] } },
  { id: 'shuttle', group: 'hud', label: 'シャトルの表示', selector: '.shuttle-banner', fallback: { land: [0.411, 0, 0.177, 0.15], port: [0.314, 0, 0.372, 0.064] } },
  { id: 'powerAlert', group: 'hud', label: '電力不足の表示', selector: '.power-alert', fallback: { land: [0.36, 0.103, 0.28, 0.123], port: [0.18, 0.162, 0.64, 0.07], compact: [0.18, 0.25, 0.64, 0.07] } },
  { id: 'overviewExit', group: 'hud', label: '見渡しを終えるボタン', selector: '.overview-exit', fallback: { land: [0.82, 0.03, 0.17, 0.11], port: [0.55, 0.015, 0.42, 0.055] } },
  { id: 'launch', group: 'hud', label: '打ち上げボタン', selector: '.launch-button', fallback: { land: [0.475, 0.45, 0.153, 0.1], port: [0.447, 0.764, 0.32, 0.043] } },

  // パネル・ダイアログ・通知
  { id: 'panel', group: 'dialogs', label: 'パネル（持ち物・設備・オプションなど）', selector: '.panel-overlay > .panel', preview: false, fallback: { land: [0.07, 0, 0.86, 1], port: [0, 0.014, 1, 0.968] } },
  { id: 'palette', group: 'dialogs', label: '建築メニュー', selector: '.build-palette', fallback: { land: [0.557, 0.145, 0.433, 0.839], port: [0.004, 0.515, 0.995, 0.478], compact: [0.01, 0.635, 0.98, 0.36] } },
  { id: 'mining', group: 'dialogs', label: '採掘', selector: '.mining', fallback: { land: [0.604, 0, 0.378, 1], port: [0.032, 0.643, 0.937, 0.343] } },
  // 2.116.0 で下から右上へ移したので id を替えた（前に下で動かした分を、右上の札に当てない）
  { id: 'logiToast', group: 'dialogs', label: '通信（Logi のセリフ）', selector: '.logi-comms__card', fallback: { land: [0.525, 0.21, 0.267, 0.25], port: [0.39, 0.26, 0.59, 0.13], compact: [0.39, 0.26, 0.59, 0.13] } },
  { id: 'tutorial', group: 'dialogs', label: 'チュートリアルの案内', selector: '.tutorial-guide:not(.is-inline)', fallback: { land: [0.012, 0.3, 0.254, 0.2], port: [0.019, 0.17, 0.961, 0.1], compact: [0.019, 0.17, 0.961, 0.08] } },
  { id: 'howtoMark', group: 'dialogs', label: 'How To の印', selector: '.howto-mark', fallback: { land: [0.17, 0.27, 0.3, 0.12], port: [0.019, 0.17, 0.7, 0.055], compact: [0.019, 0.17, 0.7, 0.055] } },
  { id: 'toasts', group: 'dialogs', label: '通知', selector: '.hud-toasts', fallback: { land: [0.257, 0.111, 0.487, 0.083], port: [0.019, 0.162, 0.961, 0.037], compact: [0.019, 0.25, 0.961, 0.03] } },
  { id: 'bgmTitle', group: 'dialogs', label: 'BGM の曲名', selector: '.bgm-title', fallback: { land: [0.73, 0.13, 0.15, 0.07], port: [0.68, 0.25, 0.3, 0.035], compact: [0.68, 0.25, 0.3, 0.035] } },
  { id: 'pause', group: 'dialogs', label: '一時停止の画面', selector: '.pause-dialog', fallback: { land: [0.25, 0.3, 0.5, 0.4], port: [0.04, 0.4, 0.92, 0.2] } },
  { id: 'guard', group: 'dialogs', label: '負荷の警告', selector: '.guard-dialog:not(.pause-dialog)', fallback: { land: [0.112, 0.164, 0.776, 0.671], port: [0, 0.292, 1, 0.415] } },
];

export const UI_TARGET_BY_ID = new Map(UI_TARGETS.map((target) => [target.id, target]));

/** 保存の名前（操作ボタンの id とぶつからないよう前に ui: を付ける） */
export const uiKey = (id) => `ui:${id}`;

/** 縦・横どちらかの配置から、UIに当てる CSS を作る */
export function buildUiLayoutCss(place) {
  const rules = [];
  for (const target of UI_TARGETS) {
    const entry = place?.[uiKey(target.id)];
    if (!entry) continue;
    const dx = Number(entry.dx) || 0;
    const dy = Number(entry.dy) || 0;
    const s = Number(entry.s) || 1;
    if (!dx && !dy && s === 1) continue;
    const parts = [];
    // 画面の大きさは vw/vh ではなく、調整画面がドラッグの計算に使う innerWidth/innerHeight の px で当てる（2026-12-10）。
    // iPhone の Safari などでは 100vh（ツールバーを畳んだときの高さ）が innerHeight より大きく、調整画面で置いた位置より下にずれていた。
    // 画面の大きさが変わったら touchControls が resize で当て直す
    const w = uiWidth();
    const h = uiHeight();
    // スマホでは画面・建築メニューなどを zoom で縮めている（compact.css の --ui-zoom）。zoom は translate の px も縮めるので割って戻す
    if (dx || dy) parts.push(`translate: calc(${(dx * w).toFixed(1)}px / var(--ui-zoom, 1)) calc(${(dy * h).toFixed(1)}px / var(--ui-zoom, 1)) !important;`);
    if (s !== 1) parts.push(`scale: ${s.toFixed(3)} !important;`);
    rules.push(`${target.selector} { ${parts.join(' ')} }`);
  }
  return rules.join('\n');
}

/**
 * 今は出ていないUIが「出たらどこに出るか」を測る（2026-12-10 ユーザー「UI調整とは別の位置に行ってしまうUIがあった」）。
 * 目安の枠（fallback）は決め打ちの割合なので、画面の大きさや状態（持ち物の名前が出ているか等）で実物とずれる。
 * 実物の写しを同じ親に見えない状態で置き、同じ CSS（ずれ・大きさの調整も含む）が当たった枠を測ってすぐ消す。
 * 親ごと隠れている・測れないときは null（呼び出し側が fallback を使う）
 */
export function previewRect(target) {
  if (target.preview === false) return null; // 中身で大きさが変わるもの（パネル）は目安の枠
  const node = document.querySelector(target.selector);
  if (!node?.parentElement) return null;
  // 親（通信の枠・パネルの幕など）が hidden のときは、測る間だけ外す（同じ処理の中で戻すので画面には出ない）
  const unhidden = [];
  for (let parent = node.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
    if (parent.hidden) {
      parent.hidden = false;
      unhidden.push(parent);
    }
  }
  try {
    return measureCopy(node, target);
  } finally {
    for (const parent of unhidden) parent.hidden = true;
  }
}

function measureCopy(node, target) {
  const parentRect = node.parentElement.getBoundingClientRect();
  if (parentRect.width * parentRect.height < 1 && getComputedStyle(node.parentElement).display !== 'contents') return null;
  // 中身があるものは実物をそのまま（見えないまま）測る。写しを並べると、中央寄せの親（パネルの幕など）では位置が変わるため
  if (node.textContent.trim()) {
    const { hidden } = node;
    const { visibility, transition } = node.style;
    node.hidden = false;
    node.style.visibility = 'hidden';
    node.style.transition = 'none';
    const rect = node.getBoundingClientRect();
    node.hidden = hidden;
    node.style.visibility = visibility;
    node.style.transition = transition;
    return rect.width * rect.height < 60 ? null : { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
  }
  const copy = node.cloneNode(true);
  copy.removeAttribute('hidden');
  copy.removeAttribute('id');
  copy.setAttribute('aria-hidden', 'true');
  copy.style.visibility = 'hidden';
  copy.style.pointerEvents = 'none';
  copy.style.transition = 'none';
  copy.style.animation = 'none';
  if (!copy.textContent.trim()) copy.textContent = target.label;
  node.after(copy);
  const rect = copy.getBoundingClientRect();
  copy.remove();
  if (rect.width * rect.height < 60) return null;
  return { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
}

/** そのUIが今画面に出ているか（出ていれば実際の枠を返す） */
export function visibleRect(target) {
  const node = document.querySelector(target.selector);
  if (!node) return null;
  const rect = node.getBoundingClientRect();
  if (rect.width * rect.height < 60) return null;
  // 祖先ごと隠れている・透明なときは出ていない扱い
  if (!node.checkVisibility?.({ checkOpacity: true, checkVisibilityCSS: true }) && node.checkVisibility) return null;
  return rect;
}
