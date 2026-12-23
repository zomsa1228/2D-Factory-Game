/**
 * pickGrass.js
 * 摘める草（2026-12-22 決定、仕様 #679）。採掘モードに入らず、調べるだけで1つ取れる。
 *
 * - 生える所はシードとセル座標だけで決まる（チャンクを作り直しても同じ所に生える）。ID は grass_x_z。
 * - 生える割合はバイオームごと（biomes.json の grass。仮値）。摘んだ草は木と同じで生え直さない。
 */
import { hash2 } from '../core/noise.js';

/** セル (x, z) に草が生えていれば返す（障害物・坂の確認は呼ぶ側でする） */
export function grassAt(seed, x, z, biome, y) {
  if (hash2(seed + 909, x, z) >= (biome.grass ?? 0)) return null;
  return {
    id: `grass_${x}_${z}`,
    x,
    z,
    y,
    scale: 0.85 + hash2(seed + 910, x, z) * 0.35,
    angle: hash2(seed + 911, x, z) * Math.PI * 2,
  };
}
