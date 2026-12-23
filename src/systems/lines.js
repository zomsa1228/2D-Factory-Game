/**
 * lines.js
 * 路線（トラック・鉄道の自動運転で回る停車地の順番）。
 *
 * 路線データ（仕様 #669、2026-12-22）:
 * - 路線 = { id, kind: 'truck' | 'train', name, color, items }。items は上から順に回り、最後まで行ったら1番に戻る。
 * - items の1つは、駅（停車地）かスイッチバック。スイッチバックは駅と同列の項目。
 *     { type: 'stop', stop: 設備ID, action, until }
 *     { type: 'switchback' }
 *   action（駅での動作）: 'station' = 駅の設定どおり / 'load' = 積み込み / 'unload' = 積み下ろし / 'none' = 停車だけ
 *   until（停車条件）: 'time' = 決まった秒数（幅2の線路は10秒）/ 'full' = 満載まで / 'empty' = 空になるまで
 * - スイッチバックは、すぐ上の駅で折り返すこと（リストの先頭にあるときは、すぐ下の駅）。駅でない場所では折り返せない。
 * - 列車・トラックは自分の画面で走る路線を選ぶ。1つの路線を複数台で走れる。
 * - トラックの路線は駅だけ（スイッチバック・動作・停車条件は列車の路線だけ）。
 */
export const LINE_KINDS = {
  truck: { name: 'トラック', stopKind: 'truck_terminal', stopName: 'ターミナル' },
  train: { name: '鉄道', stopKind: 'station', stopName: '駅' },
};

export const STOP_ACTIONS = { station: '駅の設定どおり', load: '積み込み', unload: '積み下ろし', none: '停車だけ' };
export const STOP_UNTIL = { time: '秒停車', full: '満載まで', empty: '空になるまで' };

/** 路線図の色（DESIGN.md の地色に対して読める明るさ。名前と札も添えるので色だけには頼らない） */
export const LINE_COLORS = ['#7fd6ff', '#f0c85a', '#f2876a', '#8fd4a0', '#e6a6d8', '#c4cdd4', '#d3e06a', '#9fb4ff'];

const cleanItem = (item) => {
  if (item?.type === 'switchback') return { type: 'switchback' };
  if (!item?.stop) return null;
  return {
    type: 'stop',
    stop: item.stop,
    action: STOP_ACTIONS[item.action] ? item.action : 'station',
    until: STOP_UNTIL[item.until] ? item.until : 'time',
  };
};

export class LineSystem {
  constructor(game) {
    this.game = game;
    /** 路線ID → { id, kind, name, color, items } */
    this.lines = new Map();
    this.nextId = 1;
    /** 路線が変わるたびに増える番号（路線図の描き直しの目印） */
    this.version = 0;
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
    const line = { id, kind, name: `${LINE_KINDS[kind].name}路線 ${this.ofKind(kind).length + 1}`, color: this.freeColor(kind), items: [] };
    this.lines.set(id, line);
    if (firstStopId) this.addStop(line, firstStopId);
    this.changed();
    return line;
  }

  /** まだ使っていない色（全部使っていたら、いちばん少ない色） */
  freeColor(kind) {
    const used = this.ofKind(kind).map((line) => line.color);
    const count = (color) => used.filter((entry) => entry === color).length;
    return LINE_COLORS.reduce((best, color) => (count(color) < count(best) ? color : best), LINE_COLORS[0]);
  }

  remove(id) {
    this.lines.delete(id);
    for (const vehicle of this.game.vehicles.vehicles.values()) if (vehicle.lineId === id) vehicle.lineId = null;
    for (const train of this.game.rail.trains.values()) if (train.lineId === id) train.lineId = null;
    this.changed();
  }

  /* ---------------- 項目 ---------------- */
  addStop(line, stopId) {
    line.items.push({ type: 'stop', stop: stopId, action: 'station', until: 'time' });
    this.changed(line);
  }

  addSwitchback(line) {
    line.items.push({ type: 'switchback' });
    this.changed(line);
  }

  removeItem(line, index) {
    line.items.splice(index, 1);
    this.changed(line);
  }

  /** index の項目を to の位置へ動かす */
  moveItem(line, index, to) {
    if (index === to || to < 0 || to >= line.items.length || !line.items[index]) return;
    const [item] = line.items.splice(index, 1);
    line.items.splice(to, 0, item);
    this.changed(line);
  }

  /** 路線を直したあと: 走っている車両に道順を作り直させる */
  changed(line = null) {
    this.version += 1;
    this.loadStops = null;
    if (!line) return;
    for (const runner of this.runners(line)) {
      runner.route = null;
      runner.path = null;
    }
  }

  /**
   * 実際に止まる順番。今もある停車地だけを、折り返すかどうかを付けて並べる。
   * @returns {{ id: string, action: string, until: string, switchback: boolean, index: number }[]} index は items の位置
   */
  plan(line) {
    const stops = [];
    let leading = false;
    let last = null; // すぐ上の駅（撤去済みなら、その駅に付いたスイッチバックも働かない）
    (line?.items ?? []).forEach((item, index) => {
      if (item.type === 'switchback') {
        if (last) last.switchback = true;
        else leading = true;
        return;
      }
      last = { id: item.stop, action: item.action, until: item.until, switchback: leading, index };
      leading = false;
      if (this.game.factory.buildings.has(item.stop)) stops.push(last);
    });
    return stops;
  }

  /** 停車地のうち、今も存在するもの（設備ID） */
  liveStops(line) {
    return this.plan(line).map((stop) => stop.id);
  }

  hasStop(line, stopId) {
    return Boolean(line?.items.some((item) => item.stop === stopId));
  }

  /** 路線の項目で「積み込み」にしている駅か（駅の設定が「降ろす」でも、ベルト・パイプから荷物を受け取る） */
  wantsLoadAt(stopId) {
    this.loadStops ??= new Set([...this.lines.values()].flatMap((line) => line.items.filter((item) => item.action === 'load').map((item) => item.stop)));
    return this.loadStops.has(stopId);
  }

  stopName(id) {
    return this.game.factory.buildings.get(id)?.stationName ?? '（撤去済み）';
  }

  /** この路線を走っている車両・列車 */
  runners(line) {
    const all = line.kind === 'truck' ? this.game.vehicles.vehicles : this.game.rail.trains;
    return [...all.values()].filter((runner) => runner.lineId === line.id);
  }

  toJSON() {
    return [...this.lines.values()].map((line) => ({ ...line, items: line.items.map((item) => ({ ...item })) }));
  }

  loadFrom(saved) {
    this.lines.clear();
    this.nextId = 1;
    for (const entry of saved ?? []) {
      // 古いセーブ（stops = 設備IDの並び）は、駅の設定どおり・決まった秒数の停車として読み込む
      const legacy = !entry.items;
      const items = (entry.items ?? (entry.stops ?? []).map((stop) => ({ stop }))).map(cleanItem).filter(Boolean);
      const line = { id: entry.id, kind: entry.kind, name: entry.name, color: entry.color ?? this.freeColor(entry.kind), items };
      // 折り返しを自動でしていたころの路線: 折り返しが要る駅が分かったら、そこへスイッチバックを足す（rail.js）
      if ((legacy || entry.autoSwitchback) && entry.kind === 'train') line.autoSwitchback = true;
      this.lines.set(entry.id, line);
      const numeric = Number(String(entry.id).slice(1));
      if (Number.isFinite(numeric)) this.nextId = Math.max(this.nextId, numeric + 1);
    }
    this.changed();
  }

  /** 古いセーブの列車ごとの時刻表（駅の設備IDの並び）を、その列車の路線に直す */
  adoptSchedule(train, schedule) {
    const line = this.create('train');
    line.name = `${train.name}の路線`.slice(0, 20);
    line.items = schedule.map((stop) => cleanItem({ stop }));
    line.autoSwitchback = true;
    train.lineId = line.id;
    this.changed();
    return line;
  }
}
