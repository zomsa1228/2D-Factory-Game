/**
 * targeting.js
 * ターゲット（調べる・開く対象。近くの設備・Hub・鉱床・木・車両）の選び方（2026-12-03 ユーザー指示）。
 * 攻撃の相手ではなく「今ある施設を選択する」もの（ユーザー訂正）。
 *
 * - 選んでいるターゲットの頭上に ↓ を出す（描画は worldRenderer.showTargetMarker）。
 * - スマホ: 自動では選ばない。常に出ている十字キー（2026-12-05 ユーザー: 切替ボタン・スワイプを置き換え）で
 *   ← → 画面の左右の隣、↑ 一番近いもの（クイック）、↓ 選ぶのをやめる（キャンセル）。
 *   最初の ← は画面の左端、→ は右端の対象を選び、その後は左右の隣へ（2026-12-16 ユーザー決定。PC・パッドも同じ）。
 *   選んだ対象は届く範囲の外に出るまで固定。対象を直接タップすると、そのまま調べる・実行する。
 * - コントローラー: 近い順に自動で選び、十字キー ← → で画面の左右の隣へ（2026-12-05: カメラ90°回転の代わり）。
 * - キーボード＋マウス: マウスカーソルを合わせた対象に ↓ を出す（届く範囲のものだけ）。クリックでそのまま実行。
 *   合わせていないときは一番近いもの（F で調べられる）。Z = 左の隣・X = 右の隣（2026-12-05）。
 * - 一人称（構え・一人称視点）: どの端末でも画面の中央の「+」が基準（2026-12-23）。+ の先の施設、
 *   無ければ + のすぐ近くの施設を選ぶ。横や後ろの物は選ばない。
 * - ターゲットにできるのは施設だけ（2026-12-23）。道具・餌は選ばずに近くの物へ使うので、↓ を出さずに
 *   toolTarget へ入れる（カーソル・+ の先の物を優先し、無ければ一番近い物。一人称は + に近い物）。
 * - 道具を持っている間も、扉（柵の扉・家の扉）だけはターゲットにできる（2026-12-30）。
 * - ベルトは一区間（分岐機・合流機・施設で途切れるまで）で1つの対象。設備が近くに無いときだけ自動で選び、
 *   切り替えでは設備と並べて選べる（2026-12-25 ユーザー決定）。
 * - 切り替えたときは小さなカチッという音（ui-click）。
 */
import { heldToolTarget, pickFilter, selectableGroups, toolGroups } from './handTools.js';

/** 一人称で「+ のすぐ近く」とみなす角度と、十字キーで選べる「前」の角度（ラジアン） */
const NEAR_CENTER = 0.42;
const IN_FRONT = 1.05;

export class TargetSelector {
  constructor(game) {
    this.game = game;
    this.lockKey = null; // 切り替えで選んだ相手（範囲外に出たら外す）
    this.current = null; // いまのターゲット { key, kind, markerPosition, label, distance, ... }
    this.candidates = [];
    this.toolTarget = null; // 手の道具・餌が効く物（↓ は出さない）
    this.heldItem = null;
    this.hoverKey = null;
    this.hoverAt = 0;
    this.lastHoverPoint = null;
  }

  /** マウスで操作しているか（スマホ・コントローラーでない） */
  usingMouse() {
    return !this.game.touch?.enabled && !this.game.gamepad?.usingPad;
  }

  /** 毎フレーム */
  update() {
    const game = this.game;
    const idle = game.buildMode.active || game.mining.active || game.driving || game.panels.isOpen || game.loadGuard?.paused;
    if (idle) {
      this.current = null;
      this.candidates = [];
      this.toolTarget = null;
      return;
    }
    // スマホで持ち替えたら選ぶのをやめる（「使う」ボタンが施設を開くままにならないように）
    const held = game.hotbar.selectedEntry?.item ?? null;
    if (held !== this.heldItem && held && game.touch?.enabled && !game.gamepad?.usingPad) this.lockKey = null;
    this.heldItem = held;
    const list = game.findInteractionCandidates(selectableGroups(game));
    const near = game.findInteractionCandidates(toolGroups(game));
    this.candidates = list;

    if (this.lockKey && !list.some((c) => c.key === this.lockKey)) this.lockKey = null;
    const eye = Boolean(game.fpAim?.eyeMode);
    const touch = Boolean(game.touch?.enabled) && !game.gamepad?.usingPad;
    // 何も近くに無ければ、当たり判定そのものをしない
    const hover = (eye || this.usingMouse()) && (list.length || near.length) ? this.hoverCandidateKey(eye) : null;
    const pointed = hover ? list.find((c) => c.key === hover) : null;
    let current;
    if (eye) {
      if (pointed && this.lockKey !== pointed.key) this.lockKey = null;
      const locked = this.lockKey ? list.find((c) => c.key === this.lockKey && this.offCenter(c) < IN_FRONT) : null;
      current = pointed ?? locked ?? this.closestToCenter(list.filter((c) => !c.run), NEAR_CENTER) ?? this.closestToCenter(list.filter((c) => c.run), NEAR_CENTER);
    } else {
      current = pointed ?? (this.lockKey && list.find((c) => c.key === this.lockKey)) ?? null;
      if (!current && !touch) current = list[0] ?? null;
    }
    this.toolTarget = (hover && near.find((c) => c.key === hover)) || (eye ? this.closestToCenter(near) : near[0]) || null;
    // 道具を持っている間のボタンは、道具の効く物が先（扉は十字キー・切り替えで選ぶか、直接押せば開く。2026-12-30 ユーザー決定）
    if (current && this.toolTarget && heldToolTarget(game) && this.lockKey !== current.key) current = null;
    this.current = current || null;
  }

  /** 一人称で、視線の向きからどれだけ横にずれているか（ラジアン）。設備は床の範囲のどこかが視線に重なれば 0 */
  offCenter({ rect, markerPosition }) {
    const { player: { position }, cameraRig } = this.game;
    const turn = (x, z) => {
      const angle = Math.atan2(x - position.x, z - position.z) - cameraRig.yaw;
      return Math.atan2(Math.sin(angle), Math.cos(angle));
    };
    if (!rect) return Math.abs(turn(markerPosition.x, markerPosition.z));
    const corners = [turn(rect.x, rect.z), turn(rect.x + rect.width, rect.z), turn(rect.x, rect.z + rect.depth), turn(rect.x + rect.width, rect.z + rect.depth)];
    const [left, right] = [Math.min(...corners), Math.max(...corners)];
    // 角が視線の左右にまたがっていれば、視線は設備を横切っている（真後ろをまたぐときは差が180度を超える）
    return left <= 0 && right >= 0 && right - left < Math.PI ? 0 : Math.min(...corners.map(Math.abs));
  }

  /** 画面の中央に一番近い候補（limit より横の物は選ばない。同じなら近い方） */
  closestToCenter(list, limit = Infinity) {
    let best = null;
    for (const candidate of list) {
      const off = this.offCenter(candidate);
      if (off >= limit) continue;
      if (!best || off < best.off || (off === best.off && candidate.distance < best.candidate.distance)) best = { candidate, off };
    }
    return best?.candidate ?? null;
  }

  /** 十字キー・切り替えキーで選べる候補（一人称は前にある物だけ） */
  switchable() {
    return this.game.fpAim?.eyeMode ? this.candidates.filter((c) => this.offCenter(c) < IN_FRONT) : this.candidates;
  }

  /** マウスカーソルの下の物（重いので、マウスが動いたときと0.15秒ごとだけ調べる） */
  hoverCandidateKey(center = false) {
    const game = this.game;
    const point = center ? { x: game.canvas.clientWidth / 2, y: game.canvas.clientHeight / 2 } : game.mousePoint;
    if (!point) return null;
    const now = performance.now();
    const moved = !this.lastHoverPoint || this.lastHoverPoint.x !== point.x || this.lastHoverPoint.y !== point.y;
    if (!moved && now - this.hoverAt < 150) return this.hoverKey;
    this.lastHoverPoint = { x: point.x, y: point.y };
    this.hoverAt = now;
    const picked = game.renderer.pickObject(point.x, point.y, pickFilter(game));
    // 畑のマス・家畜は当たり判定の形が無いので、地面の点から探す
    this.hoverKey = picked ? pickKey(picked, game.factory) : game.farmKeyAt(point);
    return this.hoverKey;
  }

  /** 一番近い対象を選ぶ（スマホの十字キー↑） */
  selectNearest() {
    // 一人称は「+」の先の施設があれば、それを選ぶ
    const first = (this.game.fpAim?.eyeMode && this.current) || this.switchable()[0];
    if (!first) {
      this.game.hud?.toast('近くに調べられる施設がありません', 'warn');
      return;
    }
    this.lockKey = first.key;
    this.current = first;
    this.game.events.emit('target:switch', { target: first });
    this.game.audio?.play('click');
  }

  /** 選ぶのをやめる（スマホの十字キー↓） */
  clear() {
    this.lockKey = null;
    if (this.game.touch?.enabled && !this.game.gamepad?.usingPad) this.current = null;
  }

  /**
   * ターゲットを切り替える。dir: 1 = 画面の右隣、-1 = 左隣、0 = 次（右回りで一周）
   * @returns {boolean} 切り替えたか
   */
  cycle(dir = 0) {
    const list = this.switchable();
    if (!list.length) {
      this.game.hud?.toast('近くに調べられる施設がありません', 'warn');
      return false;
    }
    const project = (c) => this.game.renderer.effects.project(c.markerPosition).x;
    const ordered = list.map((c) => ({ c, x: project(c) })).sort((a, b) => a.x - b.x);
    // 初回（切り替えでまだ選んでいない）: ← は画面の左端、→ は右端の対象から（2026-12-16 ユーザー決定。どの端末も共通）
    if (!this.lockKey || !this.current) {
      const first = dir < 0 ? ordered[0].c : dir > 0 ? ordered[ordered.length - 1].c : list[0];
      this.lockKey = first.key;
      this.current = first;
      this.game.events.emit('target:switch', { target: first });
      this.game.audio?.play('click');
      return true;
    }
    if (list.length < 2) return false;
    const index = ordered.findIndex((o) => o.c.key === this.current?.key);
    let next;
    if (index < 0) next = ordered[0];
    else if (dir < 0) next = ordered[(index - 1 + ordered.length) % ordered.length];
    else next = ordered[(index + 1) % ordered.length];
    if (!next || next.c.key === this.current?.key) return false;
    this.lockKey = next.c.key;
    this.current = next.c;
    this.game.events.emit('target:switch', { target: next.c });
    this.game.audio?.play('click'); // 小さなカチッという音（ユーザー指示）
    return true;
  }
}

/** ベルトの一区間のキー */
export function runKey(run) {
  return `r:${run.belts[0].id}`;
}

/** pickObject の結果 → 候補のキー。ベルトは、どこを指しても一区間のキー */
export function pickKey(picked, factory) {
  if (picked.pickType === 'building') {
    const building = factory.buildings.get(picked.buildingId);
    const run = building && factory.conveyor.runOf(building);
    return run ? runKey(run) : `b:${picked.buildingId}`;
  }
  if (picked.pickType === 'node') return `n:${picked.nodeId}`;
  if (picked.pickType === 'tree') return `n:${picked.treeId}`;
  if (picked.pickType === 'grass') return `g:${picked.grassId}`;
  if (picked.pickType === 'vehicle') return `v:${picked.vehicleId}`;
  if (picked.pickType === 'animal') return `a:${picked.animalId}`;
  return null;
}
