/**
 * compassBar.js
 * 画面上の帯型コンパス（1.0.0 仕様 6.6）。カメラの向きに合わせて方位（北・東・南・西と角度）が流れる。
 * Hub はいつも表示。マップの目印のうち「コンパスに出す」ものも出す。
 * 向き: 0 = 北（+Z）、時計回り。目標の方位 = atan2(dx, dz)。
 */
import { el } from './dom.js';
import { icon } from './icons.js';

const SPAN = Math.PI * 0.75; // 帯の端から端に映る角度（135°）
const LABELS = { 0: '北', 45: '北東', 90: '東', 135: '南東', 180: '南', 225: '南西', 270: '西', 315: '北西' };

export class CompassBar {
  constructor(game, root) {
    this.game = game;
    this.strip = el('div', { class: 'compass-bar__strip' });
    this.markerLayer = el('div', { class: 'compass-bar__markers' });
    this.node = el('div', { class: 'compass-bar', 'aria-hidden': 'true' }, [this.strip, this.markerLayer, el('span', { class: 'compass-bar__needle' })]);
    root.append(this.node);
    this.ticks = [];
    for (let deg = 0; deg < 360; deg += 15) {
      const label = LABELS[deg];
      const tick = el('span', { class: `compass-bar__tick${label ? ' is-major' : ''}${deg % 90 === 0 ? ' is-cardinal' : ''}` }, [
        el('span', { class: 'compass-bar__label', text: label ?? (deg % 30 === 0 ? String(deg) : '') }),
      ]);
      this.strip.append(tick);
      this.ticks.push({ deg, node: tick });
    }
    this.markers = new Map();
    this.hubPos = null;
    this.hubCheckedAt = -1e9;
  }

  hubPosition() {
    const now = performance.now();
    if (now - this.hubCheckedAt > 2000) {
      this.hubCheckedAt = now;
      const hub = this.game.hubBuilding;
      const def = this.game.data.buildings.get('hub');
      this.hubPos = hub ? { x: hub.x + def.size.width / 2, z: hub.z + def.size.depth / 2 } : null;
    }
    return this.hubPos;
  }

  marker(key, build) {
    let entry = this.markers.get(key);
    if (!entry) {
      entry = build();
      this.markerLayer.append(entry.node);
      this.markers.set(key, entry);
    }
    entry.seen = true;
    return entry;
  }

  update() {
    const game = this.game;
    // スマホの建築モードは画面が狭いので出さない
    const hidden = game.panels.isOpen || (game.buildMode.active && Boolean(game.touch?.enabled));
    this.node.hidden = hidden;
    if (hidden) return;
    const width = this.node.clientWidth || 320;
    const yaw = game.cameraRig.yaw;
    const offsetOf = (angle) => {
      let diff = angle - yaw;
      diff = Math.atan2(Math.sin(diff), Math.cos(diff));
      return diff / SPAN; // -0.5..0.5 が帯の中
    };
    for (const { deg, node } of this.ticks) {
      const t = offsetOf((deg * Math.PI) / 180);
      const visible = Math.abs(t) <= 0.52;
      node.style.display = visible ? '' : 'none';
      if (visible) node.style.transform = `translateX(${(t + 0.5) * width}px)`;
    }

    const position = (game.driving && game.vehicles.vehicles.get(game.driving)) || game.player.position;
    for (const entry of this.markers.values()) entry.seen = false;
    const place = (entry, x, z) => {
      const dx = x - position.x;
      const dz = z - position.z;
      const distance = Math.hypot(dx, dz);
      let t = offsetOf(Math.atan2(dx, dz));
      const edge = Math.abs(t) > 0.5;
      t = Math.max(-0.5, Math.min(0.5, t));
      entry.node.style.transform = `translateX(${(t + 0.5) * width}px)`;
      entry.node.classList.toggle('is-edge', edge);
      const text = distance < 1000 ? `${Math.round(distance)}m` : `${(distance / 1000).toFixed(1)}km`;
      if (entry.label.textContent !== text) entry.label.textContent = text;
    };
    const hub = this.hubPosition();
    if (hub) {
      const entry = this.marker('hub', () => {
        const label = el('span', { class: 'compass-bar__dist' });
        return { node: el('span', { class: 'compass-bar__marker compass-bar__marker--hub', title: 'Hub' }, [icon('house', { size: 13 }), label]), label };
      });
      place(entry, hub.x, hub.z);
    }
    for (const point of game.mapPoints?.points ?? []) {
      if (point.mode !== 'compass') continue;
      const entry = this.marker(`p${point.id}`, () => {
        const label = el('span', { class: 'compass-bar__dist' });
        return { node: el('span', { class: 'compass-bar__marker', title: point.name }, [icon('map-pin', { size: 13 }), label]), label };
      });
      entry.node.style.setProperty('--pin', point.color);
      place(entry, point.x, point.z);
    }
    // 1.0.0 段階7b: まだ読んでいない記録の在りか（近いものだけ。資源を探しに行った先で気づけるように）
    for (const site of game.story?.unreadSites() ?? []) {
      if (Math.hypot(site.x - position.x, site.z - position.z) > 260) continue;
      const entry = this.marker(`lore${site.id}`, () => {
        const label = el('span', { class: 'compass-bar__dist' });
        return { node: el('span', { class: 'compass-bar__marker compass-bar__marker--lore', title: '記録の反応' }, [icon('scroll-text', { size: 13 }), label]), label };
      });
      place(entry, site.x, site.z);
    }
    for (const [key, entry] of this.markers) {
      if (entry.seen) continue;
      entry.node.remove();
      this.markers.delete(key);
    }
  }
}
