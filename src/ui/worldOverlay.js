/**
 * worldOverlay.js
 * 3D空間に重ねるUI: ソナーの方向マーカー（画面外の資源）と、ダメージの数字。
 *
 * - ソナー（仕様10）: 画面内の資源は柱の上にアイコンと距離のピン、画面外の資源は画面中央を囲む
 *   楕円の上に方向矢印つきのピンを出す。資源の種類ごとに近い順に数個まで（仮値）。
 *   ピン同士が重なるときは近い方だけ出し、遠い方は近い方の「+n」に数える。
 * - 楕円の上下は、画面中央を横切るHUD（メニュー・課題カード・案内・ホットバー・ソナー表示）を実測して避ける。
 * - 位置は毎フレーム、カメラから投影し直す。
 */
import { el, itemIcon } from './dom.js';
import { icon } from './icons.js';
import { toUi } from './viewScale.js';

// 画面端からの余白（上は課題カード・メニュー、下はホットバーを避ける）
const INSET = { side: 46, top: 150, bottom: 170 };
const PURITY_SHORT = { low: '低', normal: '', high: '高' };
// ソナーのピンが避けるHUD（画面中央の縦線にかかっているものだけ使う）
const SONAR_AVOID = ['.hud-menu', '.hud-task', '.hud-topright', '.hud-prompt', '.hud-bottom', '.sonar-status'];
// スマホ: 画面の下の角にあるスティックとボタン（中央を横切らなくても、楕円の下側をこの上までにする）
const SONAR_AVOID_TOUCH = ['.fps-stick', '.touch-actions'];
const PIN = { w: 52, h: 46 }; // 重なり判定に使うピンの大きさ（px）

export class WorldOverlay {
  constructor(game, root) {
    this.game = game;
    this.layer = el('div', { class: 'world-overlay', 'aria-hidden': 'true' });
    this.statusText = el('span', { class: 'sonar-status__text' });
    this.statusFill = el('span', { class: 'sonar-status__fill' });
    this.status = el('div', { class: 'sonar-status', hidden: true }, [
      el('span', { class: 'sonar-status__icon' }, [icon('radar', { size: 14 })]),
      this.statusText,
      el('span', { class: 'sonar-status__bar' }, [this.statusFill]),
    ]);
    root.append(this.layer, this.status);
    // 電線の長さ（引いている間、終点の横に「42 / 100m」。2026-12-16）
    this.wireLabel = el('div', { class: 'wire-length', hidden: true });
    this.layer.append(this.wireLabel);
    this.markers = [];
    // オブジェクトスキャナーの目印（画面内なら対象の上、画面外なら端に矢印）と、上部の読み値
    this.scanArrow = el('span', { class: 'scan-marker__arrow' }, [icon('navigation-2', { size: 16 })]);
    this.scanLabel = el('span', { class: 'scan-marker__label' });
    this.scanMarker = el('div', { class: 'scan-marker', hidden: true }, [this.scanArrow, icon('scan-search', { size: 16 }), this.scanLabel]);
    this.scanStatus = el('div', { class: 'scan-status', hidden: true });
    this.layer.append(this.scanMarker);
    // 落とし物ボックス（倒れた場所の箱）の目印。いちばん近い箱を、画面内なら箱の上、画面外なら端の矢印で指す
    this.crateArrow = el('span', { class: 'scan-marker__arrow' }, [icon('navigation-2', { size: 16 })]);
    this.crateLabel = el('span', { class: 'scan-marker__label' });
    this.crateMarker = el('div', { class: 'scan-marker scan-marker--crate', hidden: true, title: '落とし物ボックス' }, [this.crateArrow, icon('package', { size: 16 }), this.crateLabel]);
    this.layer.append(this.crateMarker);
    root.append(this.scanStatus);
    this.damageNumbers = [];
    // 拾った品物の通知（2026-12-16 ユーザー「何を拾ったかのダイアログ」）: キャラの頭の上に、アイコン・名前・拾った数・持っている数
    this.pickupFeed = el('div', { class: 'pickup-feed' });
    this.layer.append(this.pickupFeed);
    this.pickups = [];
    this.candidates = [];
    this.frame = 0;
  }

  /** ソナー結果が変わったら呼ぶ: 画面外マーカーの候補を作り直す */
  refreshSonar() {
    this.candidatesDirty = true;
  }

  marker(index) {
    while (this.markers.length <= index) {
      const arrow = el('span', { class: 'sonar-marker__arrow' }, [icon('navigation-2', { size: 12 })]);
      const badge = el('span', { class: 'sonar-marker__icon' });
      const purity = el('span', { class: 'sonar-marker__purity' });
      const label = el('span', { class: 'sonar-marker__label' });
      const more = el('span', { class: 'sonar-marker__more' });
      const node = el('div', { class: 'sonar-marker', hidden: true }, [arrow, el('span', { class: 'sonar-marker__head' }, [badge, purity]), el('span', { class: 'sonar-marker__foot' }, [label, more])]);
      this.layer.append(node);
      this.markers.push({ node, arrow, icon: badge, purity, label, more, resource: null });
    }
    return this.markers[index];
  }

  /** ピンを置く楕円（画面中央を横切るHUDを避ける）。30フレームごとに測り直す */
  sonarFrame(width, height) {
    if (this.frameCache && this.frame - this.frameCache.at < 30 && this.frameCache.width === width && this.frameCache.height === height) return this.frameCache;
    const cx = width / 2;
    let top = 8;
    let bottom = height - 8;
    for (const selector of SONAR_AVOID) {
      for (const node of document.querySelectorAll(selector)) {
        if (node.hidden || !node.offsetParent) continue;
        const rect = node.getBoundingClientRect();
        if (rect.width === 0 || rect.left > cx || rect.right < cx) continue;
        // 画面の真ん中あたりにある一時的な案内（Hubを開く など）は避けない（避けると枠が潰れる）
        const middle = (rect.top + rect.height / 2) / height;
        if (middle > 0.3 && middle < 0.7) continue;
        if (middle < 0.5) top = Math.max(top, rect.bottom);
        else bottom = Math.min(bottom, rect.top);
      }
    }
    if (this.game.touch?.enabled) {
      for (const selector of SONAR_AVOID_TOUCH) {
        const node = document.querySelector(selector);
        if (!node || !node.offsetParent) continue;
        const rect = node.getBoundingClientRect();
        if (rect.height > 0 && rect.top > height * 0.4) bottom = Math.min(bottom, rect.top + rect.height * 0.2);
      }
    }
    // HUDが大きくて中央が狭すぎるときは、HUDに少し重なってもよいので最低限の高さを取る
    const minSpan = height * 0.45;
    if (bottom - top < minSpan) {
      const mid = (top + bottom) / 2;
      top = Math.max(8, mid - minSpan / 2);
      bottom = Math.min(height - 8, mid + minSpan / 2);
    }
    const margin = PIN.h / 2 + 6;
    this.frameCache = {
      at: this.frame,
      width,
      height,
      cx,
      cy: (top + bottom) / 2,
      rx: Math.max(60, width / 2 - PIN.w / 2 - 10),
      ry: Math.max(40, (bottom - top) / 2 - margin),
    };
    return this.frameCache;
  }

  /**
   * スマホでは状況表示を画面上部（メニュー・課題カードのすぐ下）に置く。CSSの固定位置だと、
   * 縦画面で画面の真ん中に来てピンや案内と重なっていた。
   */
  placeStatus(width, touch) {
    if (!touch) {
      if (this.statusPlaced) {
        this.status.style.top = '';
        this.status.style.bottom = '';
        this.statusPlaced = false;
      }
      return;
    }
    if (this.statusPlaced && this.frame % 30 !== 0) return;
    const cx = width / 2;
    const half = this.status.offsetWidth / 2;
    let top = 6;
    for (const selector of ['.hud-menu', '.hud-task', '.hud-topright']) {
      for (const node of document.querySelectorAll(selector)) {
        if (node.hidden || !node.offsetParent) continue;
        const rect = node.getBoundingClientRect();
        if (rect.right < cx - half || rect.left > cx + half || rect.top > window.innerHeight * 0.4) continue;
        top = Math.max(top, rect.bottom + 6);
      }
    }
    this.status.style.top = `${toUi(top)}px`;
    this.status.style.bottom = 'auto';
    this.statusPlaced = true;
  }

  /** ソナー: 調査の波・状況表示・ピン */
  updateSonar(width, height) {
    const game = this.game;
    const effects = game.renderer.effects;
    const sonar = game.sonar;
    const tick = game.loop.tickCount;
    const player = game.player.position;
    const touch = Boolean(game.touch?.enabled);

    // 広がる波（調査中と、終わってから少しの間だけ）
    const last = sonar.lastSurvey;
    if (last) {
      const radius = sonar.waveRadius(tick);
      const afterEnd = (tick - last.endTick) / sonar.tps;
      const alpha = sonar.active ? 0.65 : Math.max(0, 0.65 * (1 - afterEnd / 0.8));
      effects.setSonarWave(last.origin, radius > 0 && radius <= last.maxRange ? radius : null, alpha);
    } else effects.setSonarWave(null, null, 0);

    // 調査の進み具合と、結果の残り表示時間
    let statusText = '';
    let fill = 0;
    const targetName = sonar.target ? game.data.itemName(sonar.target) : 'すべての資源';
    if (sonar.active) {
      fill = sonar.progress(tick);
      statusText = `調査中 ${targetName}・${sonar.results.length}か所`;
    } else if (sonar.results.length) {
      const left = sonar.secondsLeftToExpire(tick);
      fill = left / game.data.config.sonar.displaySeconds;
      statusText = `${targetName} ${sonar.results.length}か所・残り${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
    } else if (sonar.expireTick !== null) {
      statusText = `${targetName}は見つかりませんでした`;
    }
    this.status.hidden = !statusText || game.panels.isOpen;
    if (!this.status.hidden) this.placeStatus(width, touch);
    this.status.classList.toggle('is-scanning', sonar.active);
    if (statusText && this.statusText.textContent !== statusText) this.statusText.textContent = statusText;
    this.statusFill.style.transform = `scaleX(${Math.max(0, Math.min(1, fill || 0))})`;

    const hidden = game.buildMode.active || game.panels.isOpen;
    if (!sonar.results.length || hidden) return 0;

    // 候補: 資源の種類ごとに、いまの位置から近い順に数個（10フレームごとに選び直す）
    const perResource = game.data.config.sonar.markersPerResource ?? 3;
    if (this.candidatesDirty || this.frame % 10 === 0) {
      this.candidatesDirty = false;
      const sorted = sonar.results.map((result) => ({ result, distance: Math.hypot(result.x - player.x, result.z - player.z) })).sort((a, b) => a.distance - b.distance);
      const counts = new Map();
      this.candidates = sorted.filter(({ result }) => {
        const count = counts.get(result.resource) ?? 0;
        if (count >= perResource) return false;
        counts.set(result.resource, count + 1);
        return true;
      }).map(({ result }) => result);
    }

    const frame = this.sonarFrame(width, height);
    const maxPins = touch ? 8 : 14;
    const placed = [];
    for (const result of this.candidates) {
      if (placed.length >= maxPins) break;
      // 1.0.0: 札は鉱床の地面の位置に下向きの矢印で立てる（上空に浮いていて場所が分かりにくかった）
      const screen = effects.project({ x: result.x, y: result.y + 0.4, z: result.z });
      const front = screen.depth > 0 && screen.depth < 1;
      let dx = screen.x - frame.cx;
      let dy = screen.y - frame.cy;
      let x = screen.x;
      let y = screen.y;
      let onScreen = front && (dx * dx) / (frame.rx * frame.rx) + (dy * dy) / (frame.ry * frame.ry) <= 1;
      if (!onScreen) {
        if (!front) {
          dx = -dx;
          dy = -dy;
        }
        if (Math.abs(dx) < 1e-3 && Math.abs(dy) < 1e-3) dy = 1; // 真後ろ: 下（手前）を指す
        // 楕円の上へ（中心から資源の方向へ伸ばした線と楕円の交点）
        const k = 1 / Math.sqrt((dx * dx) / (frame.rx * frame.rx) + (dy * dy) / (frame.ry * frame.ry));
        x = frame.cx + dx * k;
        y = frame.cy + dy * k;
      }
      // 近い方を優先して、重なるピンは出さずに「+n」へ数える
      const hit = placed.find((pin) => Math.abs(pin.x - x) < PIN.w && Math.abs(pin.y - y) < PIN.h);
      if (hit) {
        hit.more += 1;
        continue;
      }
      placed.push({ result, x, y, onScreen, angle: Math.atan2(dy, dx) + Math.PI / 2, more: 0 });
    }

    placed.forEach((pin, index) => {
      const marker = this.marker(index);
      const { result } = pin;
      marker.node.hidden = false;
      marker.node.classList.toggle('is-onscreen', pin.onScreen);
      marker.node.style.transform = `translate(${toUi(pin.x)}px, ${toUi(pin.y)}px) translate(-50%, ${pin.onScreen ? '-100%' : '-50%'})`;
      marker.arrow.style.transform = pin.onScreen ? '' : `rotate(${pin.angle}rad) translateY(${touch ? -23 : -26}px)`;
      if (marker.resource !== result.resource) {
        marker.resource = result.resource;
        marker.icon.replaceChildren(itemIcon(game.data, result.resource, 'sm'));
        marker.node.style.setProperty('--res', game.data.items.get(result.resource)?.color ?? '#63e3d1');
        marker.node.title = game.data.itemName(result.resource);
      }
      const purity = PURITY_SHORT[result.purity] ?? '';
      if (marker.purity.textContent !== purity) {
        marker.purity.textContent = purity;
        marker.purity.dataset.purity = result.purity;
      }
      marker.purity.hidden = !purity;
      const more = pin.more ? `+${pin.more}` : '';
      if (marker.more.textContent !== more) marker.more.textContent = more;
      marker.more.hidden = !more;
      const distance = Math.round(Math.hypot(result.x - player.x, result.z - player.z));
      const label = `${distance}m`;
      if (marker.label.textContent !== label) marker.label.textContent = label;
    });
    return placed.length;
  }

  showDamage(position, amount, killed) {
    const node = el('div', { class: `damage-number${killed ? ' is-kill' : ''}`, text: killed ? `${amount} 撃破` : String(amount) });
    this.layer.append(node);
    this.damageNumbers.push({ node, position: { ...position }, age: 0 });
  }

  /**
   * 拾った品物を知らせる。同じ品物を続けて拾ったら1行にまとめて数を足す。最大3行、2.6秒で消える。
   * 3D のキャラの上に出すので、UI配置の調整の対象にはしない（世界に付く表示）。
   */
  showPickup(itemId, amount) {
    const data = this.game.data;
    const have = this.game.inventory?.count?.(itemId) ?? null;
    let entry = this.pickups.find((p) => p.item === itemId && p.age < 2.2);
    if (entry) {
      entry.amount += amount;
      entry.age = 0;
      entry.node.classList.remove('is-bump');
      void entry.node.offsetWidth;
      entry.node.classList.add('is-bump');
    } else {
      const amountNode = el('span', { class: 'pickup-card__amount' });
      const haveNode = el('span', { class: 'pickup-card__have' });
      const node = el('div', { class: 'pickup-card' }, [
        itemIcon(data, itemId, 'sm'),
        el('span', { class: 'pickup-card__name', text: data.itemName(itemId) }),
        amountNode,
        haveNode,
      ]);
      this.pickupFeed.append(node);
      entry = { item: itemId, amount, age: 0, node, amountNode, haveNode };
      this.pickups.push(entry);
      while (this.pickups.length > 3) this.pickups.shift().node.remove();
    }
    entry.amountNode.textContent = `+${entry.amount}`;
    entry.haveNode.textContent = have != null ? `所持 ${have}` : '';
  }

  updatePickups(deltaSeconds, width, height) {
    if (!this.pickups.length) {
      this.pickupFeed.hidden = true;
      return;
    }
    for (let index = this.pickups.length - 1; index >= 0; index -= 1) {
      const entry = this.pickups[index];
      entry.age += deltaSeconds;
      if (entry.age > 2.6) {
        entry.node.remove();
        this.pickups.splice(index, 1);
        continue;
      }
      entry.node.style.opacity = String(1 - Math.max(0, entry.age - 2.2) / 0.4);
    }
    if (!this.pickups.length) {
      this.pickupFeed.hidden = true;
      return;
    }
    this.pickupFeed.hidden = false;
    // 一人称視点では画面の中央の少し下、それ以外はキャラの頭の上（画面の外に出ないよう収める）
    const game = this.game;
    let x = width / 2;
    let y = height * 0.62;
    if (!game.fpAim?.eyeMode) {
      const p = game.player.position;
      const screen = game.renderer.effects.project({ x: p.x, y: p.y + 2.05, z: p.z });
      if (screen.depth > 0 && screen.depth < 1) {
        x = screen.x;
        y = screen.y;
      }
    }
    x = Math.min(width - 90, Math.max(90, x));
    y = Math.min(height - 40, Math.max(120, y));
    this.pickupFeed.style.transform = `translate(${toUi(x)}px, ${toUi(y)}px) translate(-50%, -100%)`;
  }

  update(deltaSeconds) {
    const game = this.game;
    const effects = game.renderer.effects;
    const width = game.canvas.clientWidth;
    const height = game.canvas.clientHeight;
    this.frame += 1;

    const used = this.updateSonar(width, height);
    for (let index = used; index < this.markers.length; index += 1) this.markers[index].node.hidden = true;

    this.updateScanner(width, height);
    this.updateCrate(width, height);
    this.updateWireLabel();
    this.updatePickups(deltaSeconds, width, height);

    // ダメージの数字: 上へ流れて消える
    for (let index = this.damageNumbers.length - 1; index >= 0; index -= 1) {
      const item = this.damageNumbers[index];
      item.age += deltaSeconds;
      if (item.age > 0.9) {
        item.node.remove();
        this.damageNumbers.splice(index, 1);
        continue;
      }
      const screen = effects.project({ x: item.position.x, y: item.position.y + 0.6 + item.age * 0.8, z: item.position.z });
      item.node.style.transform = `translate(${toUi(screen.x)}px, ${toUi(screen.y)}px) translate(-50%, -50%)`;
      item.node.style.opacity = String(1 - Math.max(0, item.age - 0.5) / 0.4);
    }
  }

  /** 電線の長さの表示（建築モードで電線を引いている間だけ） */
  updateWireLabel() {
    const info = this.game.buildMode?.active ? this.game.buildMode.wireInfo : null;
    if (!info) {
      this.wireLabel.hidden = true;
      return;
    }
    const screen = this.game.renderer.effects.project({ x: info.to.x, y: info.to.y + 0.4, z: info.to.z });
    if (!(screen.depth > 0 && screen.depth < 1)) {
      this.wireLabel.hidden = true;
      return;
    }
    const over = info.length > info.max;
    const text = `${Math.round(info.length)} / ${info.max}m${over ? ' 届きません' : ''}`;
    if (this.wireLabel.textContent !== text) this.wireLabel.textContent = text;
    this.wireLabel.classList.toggle('is-over', over);
    this.wireLabel.hidden = false;
    this.wireLabel.style.transform = `translate(${toUi(screen.x) + 14}px, ${toUi(screen.y)}px) translate(0, -100%)`;
  }

  /** 落とし物ボックスの目印（あるときだけ。近くまで来たら消す） */
  updateCrate(width, height) {
    const game = this.game;
    const target = game.buildMode.active || game.panels.isOpen || !game.deathCrates ? null : game.deathCrates.nearest();
    if (!target || target.distance < 2.5) {
      this.crateMarker.hidden = true;
      return;
    }
    this.placeMarker(this.crateMarker, this.crateArrow, this.crateLabel, target, width, height);
  }

  /** 目印を対象の位置（画面外なら画面の端）へ置く。target = { x, y, z, distance } */
  placeMarker(marker, arrow, labelNode, target, width, height) {
    const game = this.game;
    const screen = game.renderer.effects.project({ x: target.x, y: target.y + 0.1, z: target.z });
    const inView = screen.depth > 0 && screen.depth < 1 && screen.x >= 24 && screen.x <= width - 24 && screen.y >= 24 && screen.y <= height - 24;
    let x = screen.x;
    let y = screen.y;
    let angle = Math.PI;
    if (!inView) {
      const cx = width / 2;
      const cy = height / 2;
      let dx = screen.x - cx;
      let dy = screen.y - cy;
      if (screen.depth > 1 || screen.depth < 0) {
        dx = -dx;
        dy = -dy;
      }
      const left = INSET.side;
      const top = Math.min(INSET.top, height * 0.3);
      const bottom = height - Math.min(game.touch?.enabled ? 140 : INSET.bottom, height * 0.4);
      const scale = Math.min((width / 2 - left) / Math.max(1e-3, Math.abs(dx)), (dy < 0 ? cy - top : bottom - cy) / Math.max(1e-3, Math.abs(dy)));
      x = cx + dx * scale;
      y = cy + dy * scale;
      angle = Math.atan2(dy, dx) + Math.PI / 2;
    }
    marker.hidden = false;
    marker.classList.toggle('is-offscreen', !inView);
    marker.style.transform = `translate(${toUi(x)}px, ${toUi(y)}px) translate(-50%, ${inView ? '-100%' : '-50%'})`;
    arrow.style.transform = `rotate(${angle}rad)`;
    const label = `${Math.round(target.distance)}m`;
    if (labelNode.textContent !== label) labelNode.textContent = label;
  }

  /** オブジェクトスキャナーの目印と読み値 */
  updateScanner(width, height) {
    const game = this.game;
    const scanner = game.scanner;
    const hidden = !scanner?.kind || game.buildMode.active || game.panels.isOpen;
    const result = scanner?.result;
    const statusText = scanner?.kind ? `スキャナー: ${scanner.labelOf()}${result ? `  ${result.name} ${Math.round(result.distance)}m` : '  範囲内に見つかりません'}` : '';
    this.scanStatus.hidden = hidden;
    if (!hidden && this.scanStatus.textContent !== statusText) this.scanStatus.textContent = statusText;
    if (hidden || !result) {
      this.scanMarker.hidden = true;
      return;
    }
    const screen = game.renderer.effects.project({ x: result.x, y: result.y + 0.1, z: result.z });
    const inView = screen.depth > 0 && screen.depth < 1 && screen.x >= 24 && screen.x <= width - 24 && screen.y >= 24 && screen.y <= height - 24;
    let x = screen.x;
    let y = screen.y;
    let angle = Math.PI; // 画面内: 下（対象）を指す
    if (!inView) {
      const cx = width / 2;
      const cy = height / 2;
      let dx = screen.x - cx;
      let dy = screen.y - cy;
      if (screen.depth > 1 || screen.depth < 0) {
        dx = -dx;
        dy = -dy;
      }
      const left = INSET.side;
      const top = Math.min(INSET.top, height * 0.3);
      const bottom = height - Math.min(game.touch?.enabled ? 140 : INSET.bottom, height * 0.4);
      const scale = Math.min((width / 2 - left) / Math.max(1e-3, Math.abs(dx)), (dy < 0 ? cy - top : bottom - cy) / Math.max(1e-3, Math.abs(dy)));
      x = cx + dx * scale;
      y = cy + dy * scale;
      angle = Math.atan2(dy, dx) + Math.PI / 2;
    }
    this.scanMarker.hidden = false;
    this.scanMarker.classList.toggle('is-offscreen', !inView);
    this.scanMarker.style.transform = `translate(${toUi(x)}px, ${toUi(y)}px) translate(-50%, ${inView ? '-100%' : '-50%'})`;
    this.scanArrow.style.transform = `rotate(${angle}rad)`;
    const label = `${Math.round(result.distance)}m`;
    if (this.scanLabel.textContent !== label) this.scanLabel.textContent = label;
  }
}
