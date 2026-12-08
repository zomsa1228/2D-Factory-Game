/**
 * mapPoints.js
 * マップに置く目印（1.0.0 仕様 6.6）。マップをタップして置き、出し方を選べる:
 * - compass: 画面上のコンパスに出す
 * - beacon: フィールドに光の柱を立てる（遠くからでも見える）
 * Hub はいつもコンパスに出る（目印ではなく固定）。
 */
export const POINT_COLORS = ['#63e3d1', '#f2b233', '#e3622c', '#a77bff', '#5fa8ff', '#f06ba8'];
const MAX_POINTS = 24;

export class MapPoints {
  constructor(events) {
    this.events = events;
    this.points = [];
    this.nextId = 1;
  }

  add(x, z, mode = 'compass') {
    if (this.points.length >= MAX_POINTS) return null;
    const id = this.nextId++;
    const point = { id, x: Math.round(x), z: Math.round(z), name: `地点${id}`, mode, color: POINT_COLORS[(id - 1) % POINT_COLORS.length] };
    this.points.push(point);
    this.changed();
    return point;
  }

  remove(id) {
    this.points = this.points.filter((point) => point.id !== id);
    this.changed();
  }

  setMode(id, mode) {
    const point = this.points.find((entry) => entry.id === id);
    if (!point) return;
    point.mode = mode;
    this.changed();
  }

  changed() {
    this.events?.emit('mapPoints:changed', this.points);
  }

  toJSON() {
    return { nextId: this.nextId, points: this.points.map((point) => ({ ...point })) };
  }

  loadFrom(saved) {
    this.points = Array.isArray(saved?.points)
      ? saved.points.filter((point) => Number.isFinite(point?.x) && Number.isFinite(point?.z)).slice(0, MAX_POINTS).map((point, index) => ({
        id: point.id ?? index + 1,
        x: point.x,
        z: point.z,
        name: String(point.name ?? `地点${index + 1}`).slice(0, 20),
        mode: point.mode === 'beacon' ? 'beacon' : 'compass',
        color: POINT_COLORS.includes(point.color) ? point.color : POINT_COLORS[index % POINT_COLORS.length],
      }))
      : [];
    this.nextId = Math.max(saved?.nextId ?? 1, ...this.points.map((point) => point.id + 1), 1);
    this.changed();
  }
}
