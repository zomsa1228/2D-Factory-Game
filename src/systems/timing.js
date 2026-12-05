/**
 * timing.js
 * 移動時間測定設備（計測ゲート）の記録（仕様17-4）。
 *
 * ゲートには「コース番号」と「役割」を設定する。同じコース番号のゲートが1つのルート（コース）になる。
 *
 * 通常モード（役割: 出発 / 到着）
 *   出発ゲートをくぐると計測開始、同じコースの到着ゲートをくぐると記録する。
 *   記録: 移動時間・平均移動時間・輸送効率（積んだコンテナの個数 ÷ 時間）・車両ごとの比較・ルート（コース）ごとの比較。
 *
 * レースモード（役割: スタート/ゴール / チェックポイント）
 *   スタート/ゴールをくぐるとレース開始。チェックポイントを番号順に通ってから戻ると1周。
 *   設定した周回数でゴール。記録: スタート地点・ゴール地点・チェックポイント・周回数・ラップタイム・ベストタイム・周回タイム。
 *
 * 時間はゲーム内Tickで数える（描画の速さに左右されない）。
 */
export const GATE_ROLES = {
  start: { name: '出発（通常）', mode: 'normal' },
  goal: { name: '到着（通常）', mode: 'normal' },
  lap: { name: 'スタート/ゴール（レース）', mode: 'race' },
  checkpoint: { name: 'チェックポイント（レース）', mode: 'race' },
};

export class TimingSystem {
  constructor(game) {
    this.game = game;
    this.config = game.data.config.timing;
    /** コース番号 → { laps, trips:[], races:[], bestLap } */
    this.courses = new Map();
    /** 直近の出来事（HUD表示用） */
    this.lastEvent = null;
  }

  get now() {
    return this.game.loop.tickCount * this.game.tickSeconds;
  }

  course(number) {
    if (!this.courses.has(number)) this.courses.set(number, { laps: this.config.defaultLaps, trips: [], races: [], bestLap: null });
    return this.courses.get(number);
  }

  checkpointsOf(courseNumber) {
    let count = 0;
    for (const building of this.game.factory.buildings.values()) {
      if (building.gateRole === 'checkpoint' && building.course === courseNumber) count = Math.max(count, building.order);
    }
    return count;
  }

  cargoCount(vehicle) {
    return Object.values(vehicle.storage ?? vehicle.cargo?.storage ?? {}).reduce((sum, amount) => sum + amount, 0);
  }

  /** 車両がゲートをくぐった */
  onGate(vehicle, gate) {
    const now = this.now;
    const course = this.course(gate.course);
    const push = (list, entry) => {
      list.push(entry);
      if (list.length > this.config.maxRecords) list.shift();
    };
    switch (gate.gateRole) {
      case 'start':
        vehicle.trip = { course: gate.course, start: now };
        this.event(`コース${gate.course}: 計測開始`);
        break;
      case 'goal':
        if (vehicle.trip?.course === gate.course) {
          const seconds = now - vehicle.trip.start;
          const items = this.cargoCount(vehicle);
          push(course.trips, { vehicleId: vehicle.id, vehicleName: vehicle.name, seconds, items, at: now });
          vehicle.trip = null;
          this.event(`コース${gate.course}: ${formatTime(seconds)}${items ? `（${items}個）` : ''}`);
        }
        break;
      case 'lap': {
        const race = vehicle.race;
        if (race?.course !== gate.course) {
          vehicle.race = { course: gate.course, start: now, lapStart: now, next: 1, laps: [] };
          this.event(`コース${gate.course}: レース開始（${course.laps}周）`);
          break;
        }
        const needed = this.checkpointsOf(gate.course);
        if (race.next <= needed) {
          this.event(`チェックポイント${race.next}を通っていません`);
          break;
        }
        const lapTime = now - race.lapStart;
        race.laps.push(lapTime);
        if (course.bestLap === null || lapTime < course.bestLap) course.bestLap = lapTime;
        if (race.laps.length >= course.laps) {
          const total = now - race.start;
          push(course.races, { vehicleId: vehicle.id, vehicleName: vehicle.name, total, laps: [...race.laps], best: Math.min(...race.laps), at: now });
          vehicle.race = null;
          this.event(`ゴール! 合計 ${formatTime(total)}・ベストラップ ${formatTime(Math.min(...race.laps))}`);
        } else {
          race.lapStart = now;
          race.next = 1;
          this.event(`${race.laps.length}周目 ${formatTime(lapTime)}`);
        }
        break;
      }
      case 'checkpoint':
        if (vehicle.race?.course === gate.course && gate.order === vehicle.race.next) {
          vehicle.race.next += 1;
          this.event(`チェックポイント${gate.order}`);
        }
        break;
      default:
        break;
    }
  }

  event(text) {
    this.lastEvent = { text, at: performance.now() };
    this.game.hud?.toast?.(text);
  }

  /** 通常モードの集計 */
  tripStats(courseNumber) {
    const trips = this.course(courseNumber).trips;
    if (!trips.length) return null;
    const seconds = trips.map((trip) => trip.seconds);
    const byVehicle = new Map();
    for (const trip of trips) {
      const entry = byVehicle.get(trip.vehicleId) ?? { name: trip.vehicleName, count: 0, total: 0, best: Infinity };
      entry.count += 1;
      entry.total += trip.seconds;
      entry.best = Math.min(entry.best, trip.seconds);
      byVehicle.set(trip.vehicleId, entry);
    }
    const items = trips.reduce((sum, trip) => sum + trip.items, 0);
    const time = seconds.reduce((a, b) => a + b, 0);
    return {
      count: trips.length,
      last: seconds[seconds.length - 1],
      average: time / trips.length,
      best: Math.min(...seconds),
      // 輸送効率: 運んだ個数 ÷ 移動時間（毎分）
      itemsPerMinute: time > 0 ? (items / time) * 60 : 0,
      vehicles: [...byVehicle.values()].map((entry) => ({ ...entry, average: entry.total / entry.count })),
    };
  }

  /** ルート（コース）ごとの比較 */
  allCourseStats() {
    return [...this.courses.keys()].sort((a, b) => a - b).map((number) => ({ number, stats: this.tripStats(number), course: this.course(number) }));
  }

  toJSON() {
    return Object.fromEntries([...this.courses].map(([number, course]) => [number, course]));
  }

  loadFrom(saved) {
    this.courses = new Map(Object.entries(saved ?? {}).map(([number, course]) => [Number(number), { laps: this.config.defaultLaps, trips: [], races: [], bestLap: null, ...course }]));
  }
}

export function formatTime(seconds) {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return '--:--.--';
  const minutes = Math.floor(seconds / 60);
  const rest = seconds - minutes * 60;
  return `${minutes}:${rest.toFixed(2).padStart(5, '0')}`;
}
