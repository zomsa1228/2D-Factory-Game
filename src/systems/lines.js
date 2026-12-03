/**
 * lines.js
 * 路線（トラック・鉄道の自動運転で回る停車地の順番）。ユーザー要望で追加（仕様18の「列車制御」未確定部分の仮の作り）。
 *
 * - 路線は「種類（truck / train）・名前・停車地の設備IDの並び」。最後まで行ったら最初に戻る。
 * - トラックの停車地はトラックターミナル、列車の停車地は貨物駅。
 * - 路線の編集はターミナル・駅の画面の「路線」タブで行う（並べ替え・追加・削除）。
 * - トラック・列車は自分の画面で走る路線を選ぶ。1つの路線を複数台で走れる。
 */
export const LINE_KINDS = {
  truck: { name: 'トラック', stopKind: 'truck_terminal', stopName: 'ターミナル' },
  train: { name: '鉄道', stopKind: 'station', stopName: '駅' },
};

export class LineSystem {
  constructor(game) {
    this.game = game;
    /** 路線ID → { id, kind, name, stops: [設備ID] } */
    this.lines = new Map();
    this.nextId = 1;
  }

  ofKind(kind) {
    return [...this.lines.values()].filter((line) => line.kind === kind);
  }

  get(id) {
    return id ? this.lines.get(id) ?? null : null;
  }

  create(kind, firstStopId = null) {
    const id = `l${this.nextId}`;
    this.nextId += 1;
    const number = this.ofKind(kind).length + 1;
    const line = { id, kind, name: `${LINE_KINDS[kind].name}路線 ${number}`, stops: firstStopId ? [firstStopId] : [] };
    this.lines.set(id, line);
    return line;
  }

  remove(id) {
    this.lines.delete(id);
    for (const vehicle of this.game.vehicles.vehicles.values()) if (vehicle.lineId === id) vehicle.lineId = null;
    for (const train of this.game.rail.trains.values()) if (train.lineId === id) train.lineId = null;
  }

  /** 停車地のうち、今も存在するもの */
  liveStops(line) {
    return (line?.stops ?? []).filter((id) => this.game.factory.buildings.has(id));
  }

  stopName(id) {
    return this.game.factory.buildings.get(id)?.stationName ?? '（撤去済み）';
  }

  move(line, index, delta) {
    const to = index + delta;
    if (to < 0 || to >= line.stops.length) return;
    [line.stops[index], line.stops[to]] = [line.stops[to], line.stops[index]];
  }

  /** この路線を走っている車両・列車の名前 */
  runners(line) {
    if (line.kind === 'truck') return [...this.game.vehicles.vehicles.values()].filter((vehicle) => vehicle.lineId === line.id);
    return [...this.game.rail.trains.values()].filter((train) => train.lineId === line.id);
  }

  toJSON() {
    return [...this.lines.values()].map((line) => ({ ...line, stops: [...line.stops] }));
  }

  loadFrom(saved) {
    this.lines.clear();
    this.nextId = 1;
    for (const entry of saved ?? []) {
      this.lines.set(entry.id, { id: entry.id, kind: entry.kind, name: entry.name, stops: [...(entry.stops ?? [])] });
      const numeric = Number(String(entry.id).slice(1));
      if (Number.isFinite(numeric)) this.nextId = Math.max(this.nextId, numeric + 1);
    }
  }
}
