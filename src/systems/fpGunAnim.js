/**
 * fpGunAnim.js — 一人称の手前の銃の装填・撃つたびの操作の動き（2026-12-10 銃とサイトの置き換え「装填アニメーション」）。
 *
 * どの方式も5つの流れで作る: 1 構えを解く → 2 古いものを出す → 3 新しいものを入れる → 4 撃てる状態にする → 5 構え直す。
 * - マガジン交換: 真っ直ぐ下へ抜いて真っ直ぐ差し込む（傾けない）。チャージングハンドル（ボルト）を引く
 * - AK式: マガジンを前へ倒すように外し、新しい物の前を引っ掛けてから後ろをはめ込む（回す動き）。右側のレバーを引く
 * - ボルト＋マガジン: マガジン交換のあとボルトを「上げる→引く→押す→下げる」の4拍
 * - ポンプ・セミオートのチューブ: 1発ずつ下の口へ（1発ごとに区切る）。最後にポンプを後ろ→前・ボルトハンドルを引く
 * - 中折れ: 銃身を下へ折って2発を出し、2発込めて勢いよく閉める
 * - シリンダー: 左へ振り出し、銃口を上げて空薬莢を落とし、銃口を下げて1発ずつ込め、押し戻す
 * - ボルトアクションの「撃つたびの操作」とリロードは別の動き。ポンプ式は撃つたびにポンプを後ろ→前
 * 2026-12-16 銃の全面入替で追加:
 * - クリップ（挿弾子・エンブロック）: ボルトを開け、上からクリップごと押し込み、クリップを抜いてボルトを閉じる
 * - ベルト給弾（機関銃）: 上蓋を上げ、弾薬箱を替えてベルトを載せ、上蓋を閉じてコッキングハンドルを引く
 * - ゲート（シングルアクションのリボルバー）: 撃鉄を半分起こし、1発込めるたびにシリンダーを1つ回す。最後に撃鉄を起こす
 * - レバーアクション: 右の装填口から1発ずつ。撃つたび・込め終わりにレバーを下げて戻す
 * - 単発（落下式の銃尾）: レバーを下げて空薬莢を出し、1発込めてレバーを戻す
 *
 * 時間は game.reloadState（main.reloadWeapon）の秒数に合わせて伸び縮みする（速すぎる動きにしない）。
 * 戻り値はビューモデル（firstPersonAim）が使う姿勢と部品の動き。音の瞬間は cues で返す。
 */
const smooth = (x) => x * x * (3 - 2 * x);
const clamp01 = (x) => Math.max(0, Math.min(1, x));

/** [[t, 値], ...] を t で補間（値は数か [x, y, z]） */
function track(keys, t) {
  if (t <= keys[0][0]) return keys[0][1];
  for (let i = 0; i < keys.length - 1; i += 1) {
    const [t0, a] = keys[i];
    const [t1, b] = keys[i + 1];
    if (t <= t1) {
      const u = smooth(clamp01((t - t0) / Math.max(1e-4, t1 - t0)));
      return Array.isArray(a) ? a.map((v, k) => v + (b[k] - v) * u) : a + (b - a) * u;
    }
  }
  return keys[keys.length - 1][1];
}

/** 空の姿勢 */
function rest() {
  return {
    lower: 0, // 構えを解く（下げる）0〜1
    roll: 0, pitch: 0, yaw: 0, // 銃の傾き（ラジアン）
    hand: null, // 左手の行き先 'fore' | 'mag' | 'magLow' | 'pouch' | 'bolt' | 'boltBack' | 'port' | 'pump' | 'pumpBack'（銃の点の名前）
    oldMag: null, // { dy, dz, rx } 古いマガジン（銃の座標）
    newMag: null, // { dy, dz, rx } 新しいマガジン
    round: null, // 手に持った弾（込めている1発）
    bolt: 0, boltUp: 0, pump: 0, slide: 0, barrelOpen: 0, cylinderOut: 0,
    lever: 0, hammer: 0, cover: 0, // レバー（下げる 0〜1）・撃鉄（起こす 0〜1）・上蓋（上げる 0〜1）
    clip: null, // 挿弾子・クリップの高さ（0 = 押し込み切った、1 = 上）。null = 見せない
    eject: false, // 空薬莢を出す瞬間
    magHidden: false,
  };
}

const MAG_CUES = { mag: [[0.22, 'magOut'], [0.56, 'magIn'], [0.78, 'boltRelease']], mag_ak: [[0.24, 'magOut'], [0.58, 'magIn'], [0.78, 'boltRelease']],
  clip: [[0.14, 'boltAction'], [0.48, 'clipLoad'], [0.78, 'boltRelease']],
  belt: [[0.14, 'boltAction'], [0.3, 'magOut'], [0.56, 'magIn'], [0.72, 'boltRelease'], [0.82, 'boltAction']],
  bolt_mag: [[0.2, 'magOut'], [0.48, 'magIn'], [0.64, 'boltAction'], [0.84, 'boltRelease']], break: [[0.2, 'boltAction'], [0.47, 'shellLoad'], [0.62, 'shellLoad'], [0.82, 'boltRelease']] };

/** まとめて込める方式（マガジン交換・AK式・ボルト＋マガジン・中折れ）の時刻 u（0〜1）の姿勢 */
function fullReload(style, u, equip) {
  const p = rest();
  const handgun = Boolean(equip.handgun);
  p.lower = track([[0, 0], [0.12, 1], [0.86, 1], [1, 0]], u);
  if (style === 'clip') {
    // クリップ: ボルトを開ける → 上からクリップごと押し込む → (挿弾子は抜く) → ボルトを閉じる
    const boltGun = Boolean(equip.boltAction);
    p.roll = track([[0, 0], [0.12, 0.3], [0.85, 0.3], [1, 0]], u);
    p.boltUp = boltGun ? track([[0.06, 0], [0.12, 1], [0.8, 1], [0.86, 0]], u) : 0;
    p.bolt = track([[0.1, 0], [0.18, 1], [0.72, 1], [0.8, 0]], u);
    p.eject = u > 0.18 && u < 0.24;
    p.clip = u > 0.24 && u < 0.7 ? track([[0.24, 1], [0.36, 0.55], [0.5, 0], [0.6, 0], [0.7, 0.9]], u) : null;
    p.hand = u < 0.1 ? 'fore' : u < 0.2 ? 'bolt' : u < 0.28 ? 'pouch' : u < 0.62 ? 'clip' : u < 0.86 ? 'bolt' : 'fore';
    return p;
  }
  if (style === 'belt') {
    // ベルト給弾: 上蓋を上げる → 弾薬箱を替える → ベルトを載せる → 上蓋を閉じる → コッキングハンドル
    p.roll = track([[0, 0], [0.12, 0.3], [0.86, 0.3], [1, 0]], u);
    p.cover = track([[0.08, 0], [0.16, 1], [0.66, 1], [0.72, 0]], u);
    if (u < 0.36) p.oldMag = { dy: track([[0.22, 0], [0.36, -0.32]], u), dz: 0, rx: 0 };
    p.magHidden = u >= 0.36 && u <= 0.4;
    if (u > 0.4 && u < 0.56) p.newMag = { dy: track([[0.4, -0.28], [0.54, 0]], u), dz: 0, rx: 0 };
    p.hand = u < 0.1 ? 'fore' : u < 0.2 ? 'cover' : u < 0.36 ? 'mag' : u < 0.42 ? 'pouch' : u < 0.56 ? 'magLow' : u < 0.74 ? 'cover' : u < 0.88 ? 'bolt' : 'fore';
    p.bolt = track([[0.78, 0], [0.82, 1], [0.86, 0]], u);
    return p;
  }
  if (style === 'break') {
    // 中折れ: 銃身を下へ折る → 2発出る → 2発込める → 勢いよく閉める
    p.barrelOpen = track([[0.1, 0], [0.22, 1], [0.78, 1], [0.82, 0]], u);
    p.pitch = track([[0, 0], [0.2, 0.18], [0.8, 0.18], [0.9, 0]], u);
    p.eject = u > 0.22 && u < 0.3;
    p.hand = u < 0.15 ? 'fore' : u < 0.36 ? 'pouch' : u < 0.47 ? 'breech' : u < 0.52 ? 'pouch' : u < 0.62 ? 'breech' : u < 0.82 ? 'barrel' : 'fore';
    p.round = (u > 0.36 && u < 0.47) || (u > 0.52 && u < 0.62) ? track([[0.36, 1], [0.47, 0]], u > 0.5 ? u - 0.16 : u) : null;
    return p;
  }
  p.roll = track([[0, 0], [0.15, handgun ? 0.25 : 0.35], [0.8, handgun ? 0.25 : 0.35], [1, 0]], u);
  // 長い銃（SVD-T など）は構えを解くときに銃口が少し上を向く
  if (equip.gunClass === 'dmr' || equip.gunClass === 'sniper') p.pitch = track([[0, 0], [0.15, 0.12], [0.8, 0.12], [1, 0]], u);
  const ak = style === 'mag_ak';
  const bolt = style === 'bolt_mag';
  const outEnd = bolt ? 0.3 : 0.34;
  const inStart = outEnd + 0.04;
  const inEnd = bolt ? 0.5 : 0.58;
  p.magHidden = u >= outEnd && u <= inStart; // 抜いてから新しい物を持ってくるまで（銃にマガジンが無い）
  if (u < outEnd) {
    // 古いマガジン: AK式は前へ倒してから抜く。ほかは真っ直ぐ下へ
    p.oldMag = { dy: track([[0.15, 0], [ak ? 0.24 : 0.18, ak ? -0.01 : 0], [outEnd, handgun ? -0.18 : -0.32]], u), dz: 0, rx: ak ? track([[0.15, 0], [0.24, -0.45]], u) : 0 };
  }
  if (u > inStart && u < inEnd + 0.02) {
    // 新しいマガジン: 下から上げて差し込む。AK式は前を引っ掛けてから回してはめる
    p.newMag = ak
      ? { dy: track([[inStart, -0.28], [inEnd - 0.08, -0.015], [inEnd, 0]], u), dz: 0, rx: track([[inStart, -0.45], [inEnd - 0.08, -0.45], [inEnd, 0]], u) }
      : { dy: track([[inStart, -0.28], [inEnd - 0.04, -0.03], [inEnd, 0]], u), dz: 0, rx: 0 };
  }
  // 左手: マガジン → 下ろす → 腰（新しい物を取る） → マガジン → ボルト（撃てる状態に） → 先台
  p.hand = u < 0.14 ? 'fore' : u < outEnd ? 'mag' : u < inStart + 0.04 ? 'pouch' : u < inEnd + 0.03 ? 'magLow' : u < 0.86 ? 'bolt' : 'fore';
  if (handgun) {
    // 拳銃: 新しいマガジンを手のひらで叩いて固定 → スライドを引いて戻す
    p.slide = track([[0.66, 0], [0.72, 1], [0.78, 0]], u);
    if (u > 0.6 && u < 0.86) p.hand = 'slide';
  } else if (bolt) {
    p.boltUp = track([[0.58, 0], [0.63, 1], [0.8, 1], [0.86, 0]], u);
    p.bolt = track([[0.64, 0], [0.7, 1], [0.74, 1], [0.8, 0]], u);
    p.eject = u > 0.7 && u < 0.74;
  } else {
    p.bolt = track([[0.68, 0], [0.74, 1], [0.79, 0]], u);
  }
  return p;
}

/** 1発ずつ込める方式（ポンプ・セミオート・シリンダー）の姿勢 */
function perRoundReload(style, state, now) {
  const p = rest();
  const revolver = style === 'cylinder';
  const span = (from, to) => clamp01((now - from) / Math.max(1, to - from));
  if (state.phase === 'open') {
    const u = span(state.startedAt, state.until);
    p.lower = track([[0, 0], [1, 1]], u);
    if (revolver) {
      // シリンダーを左へ振り出し、銃口を上へ向けて空薬莢を落とす
      p.cylinderOut = track([[0.1, 0], [0.45, 1]], u);
      p.pitch = track([[0.4, 0], [0.75, 0.9], [1, 0.9]], u);
      p.eject = u > 0.75 && u < 0.85;
      p.hand = 'cylinder';
    } else if (style === 'gate') {
      // 撃鉄を半分起こし、右のゲートを開けて見せる
      p.hammer = track([[0, 0], [0.5, 0.5]], u);
      p.roll = track([[0, 0], [1, 0.45]], u);
      p.hand = u < 0.5 ? 'fore' : 'gate';
    } else if (style === 'single') {
      // 落下式: レバーを下げて銃尾を開け、空薬莢を出す
      p.lever = track([[0.1, 0], [0.6, 1]], u);
      p.pitch = track([[0, 0], [1, 0.15]], u);
      p.eject = u > 0.55 && u < 0.65;
      p.hand = 'fore';
    } else if (style === 'lever') {
      p.roll = track([[0, 0], [1, 0.45]], u); // 右の装填口を見せる
      p.hand = 'fore';
    } else {
      p.roll = track([[0, 0], [1, -0.5]], u); // 装填口（下）を見せるように傾ける
      p.hand = 'fore';
    }
    return p;
  }
  if (state.phase === 'round') {
    const per = state.perRound * 1000;
    const f = clamp01(1 - (state.until - now) / per);
    p.lower = 1;
    if (revolver) {
      p.cylinderOut = 1;
      p.pitch = track([[0, 0.9], [0.25, -0.35]], state.rounds === 0 ? f : 1); // 最初の1発の前に銃口を下へ
      p.hand = f < 0.45 ? 'pouch' : 'cylinder';
    } else if (style === 'gate') {
      p.hammer = 0.5;
      p.roll = 0.45;
      p.hand = f < 0.45 ? 'pouch' : 'gate';
    } else if (style === 'single') {
      p.lever = 1;
      p.pitch = 0.15;
      p.hand = f < 0.45 ? 'pouch' : 'breech';
    } else if (style === 'lever') {
      p.roll = 0.45;
      p.hand = f < 0.45 ? 'pouch' : 'gate';
    } else {
      p.roll = -0.5;
      p.hand = f < 0.45 ? 'pouch' : 'port';
    }
    p.round = f < 0.85 ? track([[0, 1], [0.85, 0]], f) : null;
    return p;
  }
  // close: ポンプを後ろ→前・ボルトハンドルを引く・シリンダーを押し戻す → 構え直す
  const u = span(state.phaseAt ?? state.startedAt, state.until);
  p.lower = track([[0, 1], [0.55, 1], [1, 0]], u);
  if (revolver) {
    p.cylinderOut = track([[0, 1], [0.4, 0]], u);
    p.pitch = track([[0, -0.35], [0.5, 0]], u);
    p.hand = u < 0.5 ? 'cylinder' : 'fore';
  } else if (style === 'gate') {
    p.roll = track([[0, 0.45], [0.4, 0]], u);
    p.hammer = track([[0, 0.5], [0.5, 1], [0.8, 0]], u);
    p.hand = u < 0.6 ? 'fore' : 'fore';
  } else if (style === 'single') {
    p.lever = track([[0, 1], [0.4, 0]], u);
    p.pitch = track([[0, 0.15], [0.5, 0]], u);
    p.hammer = track([[0.4, 0], [0.6, 1], [0.8, 0]], u);
    p.hand = 'fore';
  } else if (style === 'lever') {
    p.roll = track([[0, 0.45], [0.3, 0]], u);
    p.lever = track([[0.2, 0], [0.45, 1], [0.7, 0]], u);
    p.bolt = p.lever;
    p.hand = 'fore';
  } else if (style === 'tube_pump') {
    p.roll = track([[0, -0.5], [0.3, 0]], u);
    p.pump = track([[0.15, 0], [0.4, 1], [0.65, 0]], u);
    p.hand = 'pump';
  } else {
    p.roll = track([[0, -0.5], [0.3, 0]], u);
    p.bolt = track([[0.25, 0], [0.45, 1], [0.6, 0]], u);
    p.hand = u < 0.7 ? 'bolt' : 'fore';
  }
  return p;
}

/**
 * 装填中の姿勢と、前のフレームからの間に来た音
 * @returns {{ pose: object, cues: string[] }}
 */
export function reloadPose(state, now, previousNow) {
  const equip = state.equip;
  const style = state.style ?? equip.reloadStyle ?? 'mag';
  if (state.perRound) return { pose: perRoundReload(style, state, now), cues: [] };
  const total = Math.max(1, state.until - state.startedAt);
  const u = clamp01((now - state.startedAt) / total);
  const u0 = clamp01((previousNow - state.startedAt) / total);
  const cues = (MAG_CUES[style] ?? MAG_CUES.mag).filter(([t]) => u0 < t && u >= t).map(([, name]) => name);
  return { pose: fullReload(style, u, equip), cues };
}

/**
 * 撃つたびの操作（ボルトアクションのボルト・ポンプ・拳銃のスライド）。age = 撃ってからの秒数
 * @returns {{ pose: object, cues: string[], done: boolean }}
 */
export function cyclePose(equip, age, previousAge) {
  const p = rest();
  const cues = [];
  const at = (t, name) => { if (previousAge < t && age >= t) cues.push(name); };
  if (equip.boltAction) {
    // 上げる→引く→押す→下げる の4拍。間はレートに合わせる（最大1秒）
    const d = Math.min(1.0, (equip.cooldownSeconds ?? 1.5) * 0.8);
    const u = age / d;
    p.lower = track([[0, 0], [0.1, 0.25], [0.85, 0.25], [1, 0]], u);
    p.boltUp = track([[0.08, 0], [0.2, 1], [0.78, 1], [0.9, 0]], u);
    p.bolt = track([[0.22, 0], [0.42, 1], [0.52, 1], [0.72, 0]], u);
    p.hand = u < 0.95 ? 'bolt' : 'fore';
    p.eject = u > 0.42 && u < 0.5;
    at(d * 0.2, 'boltAction');
    at(d * 0.85, 'boltRelease');
    return { pose: p, cues, done: u >= 1 };
  }
  if (equip.leverAction) {
    // レバーアクション: 撃つたびにレバーを下げて戻す（空薬莢が出て、次の1発が入る）
    const d = Math.min(0.75, Math.max(0.4, (equip.cooldownSeconds ?? 0.7) * 0.85));
    const u = age / d;
    p.lever = track([[0.1, 0], [0.4, 1], [0.55, 1], [0.85, 0]], u);
    p.bolt = p.lever;
    p.pitch = track([[0, 0], [0.3, 0.06], [0.85, 0.06], [1, 0]], u);
    p.eject = u > 0.38 && u < 0.46;
    at(d * 0.12, 'leverDown');
    at(d * 0.6, 'leverUp');
    return { pose: p, cues, done: u >= 1 };
  }
  if (equip.reloadStyle === 'gate') {
    // シングルアクション: 撃つたびに親指で撃鉄を起こす
    const u = age / 0.45;
    p.hammer = track([[0.25, 0], [0.6, 1], [0.8, 0]], u);
    p.roll = track([[0.2, 0], [0.5, 0.12], [1, 0]], u);
    at(0.27, 'hammer');
    return { pose: p, cues, done: u >= 1 };
  }
  if (equip.pumpAction) {
    const d = 0.55;
    const u = age / d;
    p.pump = track([[0.12, 0], [0.4, 1], [0.7, 0]], u);
    p.hand = 'pump';
    p.eject = u > 0.38 && u < 0.46; // 音は soundHooks の shotgunPump
    return { pose: p, cues, done: u >= 1 };
  }
  if (equip.handgun && equip.gunClass === 'pistol') {
    const u = age / 0.12;
    p.slide = track([[0, 0], [0.3, 1], [1, 0]], u);
    p.eject = u > 0.2 && u < 0.5;
    return { pose: p, cues, done: u >= 1 };
  }
  const u = age / 0.1;
  p.eject = equip.gunClass !== 'shotgun' && equip.gunClass !== 'revolver' && u < 0.5;
  return { pose: p, cues, done: u >= 1 };
}
