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
 * - 一人称（構え・一人称視点、2026-12-10）: どの端末でも画面の中央（照準）の先の物を選ぶ。
 * - 切り替えたときは小さなカチッという音（ui-click）。
 */
import { pickFilter } from './handTools.js';

export class TargetSelector {
  constructor(game) {
    this.game = game;
    this.lockKey = null; // 切り替えで選んだ相手（範囲外に出たら外す）
    this.current = null; // いまのターゲット { key, kind, markerPosition, label, distance, ... }
    this.candidates = [];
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
      return;
    }
    const list = game.findInteractionCandidates();
    this.candidates = list;

    if (this.lockKey && !list.some((c) => c.key === this.lockKey)) this.lockKey = null;
    let current = null;
    if (game.fpAim?.eyeMode) {
      // 一人称（2026-12-10 視点切り替え）: 画面の中央（照準）の先の物。なければ選んだ物、マウス・パッドは一番近い物
      const hover = this.hoverCandidateKey(true);
      current = hover ? list.find((c) => c.key === hover) : null;
      if (!current && this.lockKey) current = list.find((c) => c.key === this.lockKey);
      if (!current && !(game.touch?.enabled && !game.gamepad?.usingPad)) current = list[0] ?? null;
    } else if (this.usingMouse()) {
      const hover = this.hoverCandidateKey();
      current = hover ? list.find((c) => c.key === hover) : null;
      if (!current && this.lockKey) current = list.find((c) => c.key === this.lockKey);
      if (!current) current = list[0] ?? null;
    } else if (game.touch?.enabled && !game.gamepad?.usingPad) {
      current = (this.lockKey && list.find((c) => c.key === this.lockKey)) || null;
    } else {
      current = (this.lockKey && list.find((c) => c.key === this.lockKey)) || list[0] || null;
    }
    this.current = current;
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
    this.hoverKey = picked ? pickKey(picked) : null;
    return this.hoverKey;
  }

  /** 一番近い対象を選ぶ（スマホの十字キー↑） */
  selectNearest() {
    const first = this.candidates[0];
    if (!first) {
      this.game.hud?.toast('近くに調べられるものがありません', 'warn');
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
    const list = this.candidates;
    if (!list.length) {
      this.game.hud?.toast('近くに調べられるものがありません', 'warn');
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

/** pickObject の結果 → 候補のキー */
export function pickKey(picked) {
  if (picked.pickType === 'building') return `b:${picked.buildingId}`;
  if (picked.pickType === 'node') return `n:${picked.nodeId}`;
  if (picked.pickType === 'tree') return `n:${picked.treeId}`;
  if (picked.pickType === 'grass') return `g:${picked.grassId}`;
  if (picked.pickType === 'vehicle') return `v:${picked.vehicleId}`;
  if (picked.pickType === 'animal') return `a:${picked.animalId}`;
  return null;
}
