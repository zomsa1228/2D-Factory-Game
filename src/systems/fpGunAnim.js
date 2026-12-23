/**
 * fpGunAnim.js — 一人称の手前の銃の装填・撃つたびの操作の動き（仕様 #747・#748、2026-12-23 に手の役割を決め直した）。
 *
 * 主人公は右利き。ふだんは右手がグリップ、左手が前側（ハンドガード・先台）を下から支える。左右の手を逆にしない。
 * hand = 左手の行き先（null なら前側）、rhand = 右手の行き先（null ならグリップ）。どちらも firstPersonAim の handTarget が位置に直す。
 *
 * - ボルトアクション: 左手は先台から離さない。右手がボルトハンドルを上から握り、引く→押す→グリップへ戻る。クリップ・マガジンも右手
 * - マガジン式（ライフル・SMG・拳銃）: 左手でマガジンを下へ抜き、下から差し、底を軽く叩いて前側へ戻す。
 *   薬室が空のとき（撃ち切ってからの装填）だけ、左手でチャージングハンドル・スライドを引いて離す
 * - AK式: 新しいマガジンの前側を引っ掛けてから、後ろ側を押し上げる
 * - リボルバー: 左手でシリンダーを左へ開き、銃口を上げて薬莢を落とし、1発ずつ込めて閉じる
 * - ゲート（黒色火薬のリボルバー）: シリンダーへ1発ずつ。撃鉄は右手の親指で起こす
 * - ポンプ: 撃つたびに左手でポンプを後ろへ引き、前へ押す。装填は左手で下の装填口へ1発ずつ
 * - セミオートショットガン: 撃つとボルトが後退して薬莢が出る。装填はポンプと同じ
 * - レバー: 撃つたびに右手でレバーを下へ開き、上へ戻す。装填は右側の装填口へ1発ずつ（左手は先台を支えたまま）
 * - 中折れ: 左手で銃身を下へ折り、薬莢を抜き、込めて、銃身を上へ戻す
 * - 単発（落下式の銃尾）: 右手のレバーで銃尾を開け、1発込めて閉じ、右手の親指で撃鉄を起こす
 * - ベルト給弾: 左手でカバーを上へ開き、弾薬箱を替え、ベルトを左から右へ置き、カバーを閉じてチャージングハンドルを引く
 *
 * 時間は game.reloadState（main.reloadWeapon）の秒数に合わせて伸び縮みする。音の瞬間は cues で返す。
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

/** 時刻 u の手の行き先。list = [[この時刻まで, 行き先], ...]（最後を過ぎたら null = いつもの持ち方） */
function handAt(list, u) {
  for (const [end, name] of list) if (u < end) return name;
  return null;
}

/** 空の姿勢 */
function rest() {
  return {
    lower: 0, // 構えを解く（下げる）0〜1
    roll: 0, pitch: 0, yaw: 0, // 銃の傾き（ラジアン）
    hand: null, // 左手の行き先（null = 前側を下から支える）
    rhand: null, // 右手の行き先（null = グリップ）
    oldMag: null, // { dy, dz, rx } 古いマガジン（銃の座標）
    newMag: null, // { dy, dz, rx } 新しいマガジン
    round: null, // 左手に持った弾（込めている1発）
    roundR: null, // 右手に持った弾
    bolt: 0, boltTurn: 0, // ボルト・チャージングハンドルを引いた量、ボルトハンドルの起き具合
    fireBolt: 0, // 撃った勢いでボルトが下がる量（手で引く動きとは別。ボルトの部品がある銃だけ）
    pump: 0, slide: 0, barrelOpen: 0, cylinderOut: 0,
    lever: 0, cover: 0, // レバー（下げる 0〜1）・上蓋（上げる 0〜1）
    hammer: null, // 撃鉄（起こす 0〜1）。null = その銃のふだんの位置
    clip: null, // 挿弾子・クリップの高さ（0 = 押し込み切った、1 = 上）。null = 見せない
    belt: null, // ベルトを左から右へ置いた量（0〜1）。null = 見せない
    eject: false, // 空薬莢を出す瞬間
    magHidden: false,
  };
}

/** まとめて込める方式の音 [進み, 音, 薬室が空のときだけか] */
const MAG_CUES = {
  mag: [[0.22, 'magOut'], [0.54, 'magIn'], [0.76, 'boltRelease', true]],
  mag_ak: [[0.24, 'magOut'], [0.56, 'magIn'], [0.76, 'boltRelease', true]],
  clip: [[0.13, 'boltAction'], [0.48, 'clipLoad'], [0.74, 'boltRelease']],
  belt: [[0.12, 'boltAction'], [0.26, 'magOut'], [0.48, 'magIn'], [0.7, 'boltRelease'], [0.8, 'boltAction']],
  bolt_mag: [[0.2, 'magOut'], [0.48, 'magIn'], [0.66, 'boltAction', true], [0.8, 'boltRelease', true]],
  break: [[0.2, 'boltAction'], [0.47, 'shellLoad'], [0.62, 'shellLoad'], [0.82, 'boltRelease']],
};

/** 初弾の装填（ボルトを引いて離す）に使う区間。薬室に弾が残っているときは、この区間を飛ばして残りを引き伸ばす */
const CHARGE = { from: 0.62, to: 0.86, joinAt: 0.82 };
const NEEDS_CHARGE = new Set(['mag', 'mag_ak', 'bolt_mag']);

/** 実際の進み → 動きの表の進み */
function reloadTime(style, u, empty) {
  if (empty || !NEEDS_CHARGE.has(style)) return u;
  return u < CHARGE.joinAt ? (u / CHARGE.joinAt) * CHARGE.from : CHARGE.to + ((u - CHARGE.joinAt) / (1 - CHARGE.joinAt)) * (1 - CHARGE.to);
}

/** まとめて込める方式（マガジン・クリップ・ベルト・中折れ）の、表の進み u（0〜1）の姿勢 */
function fullReload(style, u, equip) {
  const p = rest();
  const handgun = Boolean(equip.handgun);
  const boltGun = Boolean(equip.boltAction);
  p.lower = track([[0, 0], [0.12, 1], [0.86, 1], [1, 0]], u);
  if (style === 'clip') {
    // ボルトを引く → クリップを上から押し込む → 挿弾子を抜く → ボルトを押す（ボルトアクションは全部右手、ほかは左手）
    p.roll = track([[0, 0], [0.12, boltGun ? -0.12 : 0.3], [0.86, boltGun ? -0.12 : 0.3], [1, 0]], u);
    p.boltTurn = boltGun ? track([[0.08, 0], [0.13, 1], [0.74, 1], [0.8, 0]], u) : 0;
    p.bolt = track([[0.11, 0], [0.19, 1], [0.68, 1], [0.76, 0]], u);
    p.eject = u > 0.18 && u < 0.24;
    p.clip = u > 0.32 && u < 0.64 ? track([[0.32, 1], [0.4, 0.55], [0.5, 0], [0.56, 0], [0.64, 0.9]], u) : null;
    const where = handAt([[0.03, null], [0.21, 'bolt'], [0.31, 'pouch'], [0.62, 'clip'], [0.82, 'bolt']], u);
    if (boltGun) p.rhand = where;
    else p.hand = where;
    return p;
  }
  if (style === 'belt') {
    p.roll = track([[0, 0], [0.12, 0.2], [0.86, 0.2], [1, 0]], u);
    p.cover = track([[0.08, 0], [0.16, 1], [0.65, 1], [0.71, 0]], u);
    if (u < 0.3) p.oldMag = { dy: track([[0.2, 0], [0.3, -0.32]], u), dz: 0, rx: 0 };
    p.magHidden = u >= 0.3 && u <= 0.36;
    if (u > 0.36 && u < 0.5) p.newMag = { dy: track([[0.36, -0.28], [0.48, 0]], u), dz: 0, rx: 0 };
    p.belt = u > 0.5 && u < 0.71 ? track([[0.52, 0], [0.63, 1]], u) : null;
    p.hand = handAt([[0.05, null], [0.17, 'cover'], [0.3, 'mag'], [0.37, 'pouch'], [0.5, 'mag'], [0.64, 'belt'], [0.73, 'cover'], [0.87, 'bolt']], u);
    p.bolt = track([[0.77, 0], [0.82, 1], [0.86, 0]], u);
    return p;
  }
  if (style === 'break') {
    // 左手で銃身を下へ折る → 薬莢を抜く → 1発ずつ2発 → 銃身を上へ戻して閉じる
    p.barrelOpen = track([[0.1, 0], [0.22, 1], [0.74, 1], [0.82, 0]], u);
    p.pitch = track([[0, 0], [0.2, 0.18], [0.76, 0.18], [0.9, 0]], u);
    p.eject = u > 0.22 && u < 0.3;
    p.hand = handAt([[0.25, null], [0.36, 'pouch'], [0.47, 'breech'], [0.53, 'pouch'], [0.63, 'breech']], u); // null = 銃身と一緒に動く先台
    if ((u > 0.36 && u < 0.47) || (u > 0.53 && u < 0.63)) p.round = 1;
    return p;
  }
  // マガジン
  const tilt = boltGun ? 0.12 : handgun ? 0.25 : 0.35;
  p.roll = track([[0, 0], [0.15, tilt], [0.86, tilt], [1, 0]], u);
  // 長い銃は構えを解くときに銃口が少し上を向く
  if (equip.gunClass === 'dmr' || equip.gunClass === 'sniper') p.pitch = track([[0, 0], [0.15, 0.12], [0.86, 0.12], [1, 0]], u);
  const ak = style === 'mag_ak';
  const outEnd = 0.32;
  const inStart = 0.36;
  const inEnd = ak ? 0.56 : 0.53;
  p.magHidden = u >= outEnd && u <= inStart; // 抜いてから新しい物を持ってくるまで（銃にマガジンが無い）
  if (u < outEnd) {
    // 古いマガジン: AK式は前へ倒してから抜く。ほかは真っ直ぐ下へ
    p.oldMag = { dy: track([[0.15, 0], [ak ? 0.24 : 0.18, ak ? -0.01 : 0], [outEnd, handgun ? -0.5 : -0.32]], u), dz: 0, rx: ak ? track([[0.15, 0], [0.24, -0.45]], u) : 0 };
  }
  if (u > inStart && u < inEnd + 0.01) {
    // 新しいマガジン: 下から差し込む。AK式は前を引っ掛けてから、後ろを押し上げてはめる
    p.newMag = ak
      ? { dy: track([[inStart, -0.28], [inEnd - 0.1, -0.015], [inEnd, 0]], u), dz: 0, rx: track([[inStart, -0.45], [inEnd - 0.1, -0.45], [inEnd, 0]], u) }
      : { dy: track([[inStart, handgun ? -0.45 : -0.28], [inEnd - 0.04, -0.03], [inEnd, 0]], u), dz: 0, rx: 0 };
  }
  // マガジンの底を手のひらで叩く（AK式は後ろを押し上げた手がそのまま底を押さえる）
  const where = handAt([[0.05, null], [outEnd, 'mag'], [inStart + 0.03, 'pouch'], [inEnd, 'mag'], [0.62, 'magTap'], [0.84, handgun ? 'slide' : 'bolt']], u);
  if (boltGun) p.rhand = where; // ボルトアクションは左手を先台から離さない
  else p.hand = where;
  p.tap = u > inEnd && u < 0.62 ? track([[inEnd, 0], [inEnd + 0.03, 1], [0.6, 1], [0.62, 0]], u) : 0;
  if (handgun) {
    p.slide = track([[0.68, 0], [0.74, 1], [0.78, 0]], u);
    p.bolt = p.slide; // スライドの代わりにトグル・ボルトを引く拳銃、チャージングハンドルのマシンピストル
  } else if (boltGun) {
    p.boltTurn = track([[0.64, 0], [0.68, 1], [0.77, 1], [0.81, 0]], u);
    p.bolt = track([[0.66, 0], [0.72, 1], [0.74, 1], [0.79, 0]], u);
    p.eject = false;
  } else {
    p.bolt = track([[0.69, 0], [0.75, 1], [0.79, 0]], u);
  }
  return p;
}

/** 装填口・薬室を見せる銃の傾き（1発ずつ込める方式） */
const LOAD_ROLL = { gate: -0.3, lever: -0.3, tube_pump: -0.5, tube_semi: -0.5 };

/** 1発ずつ込める方式の姿勢 */
function perRoundReload(style, state, now) {
  const p = rest();
  const revolver = style === 'cylinder';
  const roll = LOAD_ROLL[style] ?? 0;
  const span = (from, to) => clamp01((now - from) / Math.max(1, to - from));
  if (state.phase === 'open') {
    const u = span(state.startedAt, state.until);
    p.lower = track([[0, 0], [1, 1]], u);
    p.roll = track([[0, 0], [1, roll]], u);
    if (revolver) {
      // 左手でシリンダーを左へ開き、銃口を上へ向けて空薬莢を落とす
      p.cylinderOut = track([[0.15, 0], [0.45, 1]], u);
      p.pitch = track([[0.4, 0], [0.75, 0.9], [1, 0.9]], u);
      p.eject = u > 0.75 && u < 0.85;
      p.hand = 'cylinder';
    } else if (style === 'gate') {
      // 右手の親指で撃鉄を半分起こす
      p.hammer = track([[0.1, 0], [0.5, 0.5]], u);
      p.rhand = u < 0.7 ? 'hammer' : null;
    } else if (style === 'single') {
      // 右手のレバーで銃尾を開け、空薬莢を出す
      p.hammer = 0;
      p.lever = track([[0.1, 0], [0.6, 1]], u);
      p.pitch = track([[0, 0], [1, 0.15]], u);
      p.eject = u > 0.55 && u < 0.65;
      p.rhand = 'lever';
    }
    return p;
  }
  if (state.phase === 'round') {
    const per = state.perRound * 1000;
    const f = clamp01(1 - (state.until - now) / per);
    p.lower = 1;
    p.roll = roll;
    const holding = f > 0.3 && f < 0.88 ? 1 : null;
    const where = f < 0.38 ? 'pouch' : null;
    if (revolver) {
      p.cylinderOut = 1;
      p.pitch = track([[0, 0.9], [0.25, -0.35]], state.rounds === 0 ? f : 1); // 最初の1発の前に銃口を下へ
      p.hand = where ?? 'chamber';
      p.round = holding;
    } else if (style === 'gate') {
      p.hammer = 0.5;
      p.hand = where ?? 'chamber';
      p.round = holding;
    } else if (style === 'single') {
      p.hammer = 0;
      p.lever = 1;
      p.pitch = 0.15;
      p.rhand = where ?? 'breech';
      p.roundR = holding;
    } else if (style === 'lever') {
      p.rhand = where ?? 'gate';
      p.roundR = holding;
    } else {
      p.hand = where ?? 'port';
      p.round = holding;
    }
    return p;
  }
  // close: 薬室が空なら初弾を送り、構え直す
  const u = span(state.phaseAt ?? state.startedAt, state.until);
  const chamber = state.empty !== false;
  p.lower = track([[0, 1], [0.55, 1], [1, 0]], u);
  p.roll = track([[0, roll], [0.3, 0]], u);
  if (revolver) {
    p.cylinderOut = track([[0, 1], [0.4, 0]], u);
    p.pitch = track([[0, -0.35], [0.5, 0]], u);
    p.hand = u < 0.5 ? 'cylinder' : null;
  } else if (style === 'gate') {
    p.hammer = track([[0.1, 0.5], [0.6, 1]], u);
    p.rhand = u < 0.75 ? 'hammer' : null;
  } else if (style === 'single') {
    p.lever = track([[0.05, 1], [0.4, 0]], u);
    p.pitch = track([[0, 0.15], [0.5, 0]], u);
    p.hammer = track([[0.45, 0], [0.7, 1]], u);
    p.rhand = u < 0.42 ? 'lever' : u < 0.85 ? 'hammer' : null;
  } else if (style === 'lever') {
    if (chamber) p.lever = track([[0.15, 0], [0.45, 1], [0.75, 0]], u);
    p.bolt = p.lever;
    p.rhand = chamber && u < 0.8 ? 'lever' : null;
  } else if (style === 'tube_pump') {
    if (chamber) p.pump = track([[0.15, 0], [0.4, 1], [0.65, 0]], u);
  } else if (chamber) {
    p.bolt = track([[0.25, 0], [0.45, 1], [0.6, 0]], u);
    p.hand = u < 0.7 ? 'bolt' : null;
  }
  return p;
}

/**
 * 装填中の姿勢と、前のフレームからの間に来た音。state.empty が false なら薬室に弾が残っている（初弾の装填をしない）
 * @returns {{ pose: object, cues: string[] }}
 */
export function reloadPose(state, now, previousNow) {
  const equip = state.equip;
  const style = state.style ?? equip.reloadStyle ?? 'mag';
  if (state.perRound) return { pose: perRoundReload(style, state, now), cues: [] };
  const total = Math.max(1, state.until - state.startedAt);
  const empty = state.empty !== false;
  const u = reloadTime(style, clamp01((now - state.startedAt) / total), empty);
  const u0 = reloadTime(style, clamp01((previousNow - state.startedAt) / total), empty);
  const cues = (MAG_CUES[style] ?? MAG_CUES.mag).filter(([t, , onlyEmpty]) => u0 < t && u >= t && (empty || !onlyEmpty)).map(([, name]) => name);
  return { pose: fullReload(style, u, equip), cues };
}

/**
 * 撃つたびの操作。age = 撃ってからの秒数
 * @returns {{ pose: object, cues: string[], done: boolean }}
 */
export function cyclePose(equip, age, previousAge) {
  const p = rest();
  const cues = [];
  const at = (t, name) => { if (previousAge < t && age >= t) cues.push(name); };
  if (equip.boltAction) {
    // 左手は先台のまま。右手がグリップを離れ、ボルトハンドルを上から握って引く→押す→グリップへ戻る。長さはレートに合わせる（最大1秒）
    const d = Math.min(1.0, (equip.cooldownSeconds ?? 1.5) * 0.8);
    const u = age / d;
    p.lower = track([[0, 0], [0.15, 0.25], [0.85, 0.25], [1, 0]], u);
    p.boltTurn = track([[0.2, 0], [0.3, 1], [0.68, 1], [0.78, 0]], u);
    p.bolt = track([[0.26, 0], [0.46, 1], [0.52, 1], [0.72, 0]], u);
    p.rhand = u > 0.05 && u < 0.82 ? 'bolt' : null;
    p.eject = u > 0.42 && u < 0.5;
    at(d * 0.24, 'boltAction');
    at(d * 0.7, 'boltRelease');
    return { pose: p, cues, done: u >= 1 };
  }
  if (equip.leverAction) {
    // 右手でレバーを下へ開き（空薬莢が出る）、上へ戻す（次弾が入る）
    const d = Math.min(0.75, Math.max(0.4, (equip.cooldownSeconds ?? 0.7) * 0.85));
    const u = age / d;
    p.lever = track([[0.1, 0], [0.4, 1], [0.55, 1], [0.85, 0]], u);
    p.bolt = p.lever;
    p.pitch = track([[0, 0], [0.3, 0.06], [0.85, 0.06], [1, 0]], u);
    p.rhand = u < 0.9 ? 'lever' : null;
    p.eject = u > 0.38 && u < 0.46;
    at(d * 0.12, 'leverDown');
    at(d * 0.6, 'leverUp');
    return { pose: p, cues, done: u >= 1 };
  }
  if (equip.reloadStyle === 'gate') {
    // シングルアクション: 撃つたびに右手の親指で撃鉄を後ろへ起こす
    const u = age / 0.45;
    p.hammer = track([[0.3, 0], [0.7, 1]], u);
    p.rhand = u > 0.1 && u < 0.8 ? 'hammer' : null;
    at(0.27, 'hammer');
    return { pose: p, cues, done: u >= 1 };
  }
  if (equip.pumpAction) {
    // 左手でポンプを後ろへ引き（薬莢が出る）、前へ押す（次弾が入る）
    const u = age / 0.55;
    p.pump = track([[0.12, 0], [0.4, 1], [0.7, 0]], u);
    p.eject = u > 0.38 && u < 0.46; // 音は soundHooks の shotgunPump
    return { pose: p, cues, done: u >= 1 };
  }
  // 自動の銃: 撃った勢いでスライド・ボルトが下がり、薬莢が出る。中折れ・単発・リボルバーは薬莢を中に残す
  const holdsCase = ['break', 'single', 'cylinder'].includes(equip.reloadStyle);
  const u = age / 0.12;
  if (!holdsCase) {
    p.slide = track([[0, 0], [0.3, 1], [1, 0]], u);
    p.fireBolt = p.slide;
    p.eject = u > 0.2 && u < 0.6;
  }
  return { pose: p, cues, done: u >= 1 };
}
