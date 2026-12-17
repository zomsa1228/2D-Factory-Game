/**
 * migrations07.js
 * 0.7.0（2026-12-05）より前のセーブを読み込んだときの直し。
 * - 銃の弾を作る仕組みになったので、持っている銃1丁ごとに銃弾 50 個を渡す（1回だけ）。
 * - ベルトの横からの合流ができなくなったので、横から受け取っていた平らなベルトを合流機に置き換える。
 *   ベルトに乗っていた品物と素材は持ち物へ返す。
 */
import { shapeKind } from './shapes.js';

export function replaceSideLoads(game) {
  const factory = game.factory;
  const conveyor = factory.conveyor;
  conveyor.rebuild();
  const targets = [];
  for (const building of factory.buildings.values()) {
    const def = game.data.buildings.get(building.typeId);
    if (def?.kind !== 'belt' || shapeKind(building) !== 'flat' || building.shape?.curve) continue;
    const sources = conveyor.inLinks.get(building.id) ?? [];
    const sides = (sources[1] ? 1 : 0) + (sources[2] ? 1 : 0);
    if (sides === 0 || (sides === 1 && !sources[0])) continue;
    targets.push(building);
  }
  let replaced = 0;
  for (const building of targets) {
    const { x, y, z, rotation } = building;
    if (!factory.remove(building.id, { replaced: true })) continue; // 品物と素材は持ち物へ返る
    const result = factory.place('merger', x, z, rotation, { y }, { free: true }); // 未解放でも置く（restore 扱い）
    if (result.ok) replaced += 1;
  }
  if (replaced) {
    conveyor.markDirty();
    game.hud?.toast(`ベルトの横からの合流ができなくなったため、${replaced}か所を合流機に置き換えました`, 'info');
  }
  return replaced;
}

export function migrateSaveVersion(saved, game) {
  if (saved.gameVersion) return;
  replaceSideLoads(game);
  // 旧い銃のIDは読み込み時に新しい銃へ付け替え済み（gunMigration.js）。その銃の弾を渡す
  let given = 0;
  for (const [gun, ammo] of [['gun_sv96', 'ammo_sniper'], ['gun_m38', 'ammo_rifle']]) {
    const count = game.inventory.count(gun) * 50;
    if (count <= 0) continue;
    const added = game.inventory.add(ammo, count);
    if (added < count) game.factory.cloud.add(ammo, count - added);
    given += count;
  }
  if (given > 0) game.hud?.toast(`銃の弾を作る仕組みになりました。持っている銃の分の弾 ${given} 個を渡しました`, 'info');
}
