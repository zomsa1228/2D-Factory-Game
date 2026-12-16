/**
 * hubComplex.js
 * Hub の複合施設（2026-12-16 仕様「Hub は壁で囲った HQ のような複合施設にする」「チュートリアルをクリアすると完成」）。
 * 配置はユーザーの配置図v2の説明（上辺にクラフトテーブル・発電・装備製作台・ガンスミス台、左に司令部（PC・ベッド・Logi）、
 * 中央に掲示板とショップ、下辺に倉庫・ロケット（Hub 本体）と出入り口、右に分厚い壁で区切った射撃演習所）に合わせて Claude が決めた。
 *
 * - 敷地は 15×15。Hub 本体（5×5、ロケットと納品の倉庫）は下辺の真ん中で、外壁の一部になる。出入り口は下辺の右（幅3）。
 * - 中の施設は普通の設備として置く（Hub の機能を開く設備は def.hubPart）。撤去もできる。ほかの物がある所はとばす（古いセーブで工場がある場合）。
 * - チュートリアルを終えた（飛ばした）とき1回だけ建てる（セーブの hubComplexBuilt）。
 *
 * 敷地の座標: 左下（南西）の角が (0, 0)。x は東、z は北。Hub 本体は x 5〜9、z 0〜4。
 */
export const HUB_COMPLEX_SIZE = 15;
/** Hub 本体の敷地内の位置（左下の角） */
const HUB_AT = { x: 5, z: 0 };

/** 設備: [設備ID, x, z, 向き]。向き 0 = 正面が南 */
const FACILITIES = [
  // 上辺: クラフトテーブル・発電所・装備製作台・ガンスミス台（3×2、正面は南＝中庭へ）
  ['craft_table', 0, 13, 0],
  ['hub_power_station', 4, 13, 0],
  ['equipment_workshop', 8, 13, 0],
  ['gun_workbench', 12, 13, 0],
  // 左: 司令部（PC と Logi の通信台、ベッド）。正面は東（中庭へ）
  ['hub_hq', 0, 6, 1],
  ['bed', 0, 4, 0],
  // 中央: 掲示板とショップ
  ['hub_board', 5, 8, 0],
  ['hub_shop', 8, 7, 0],
  // 右: 射撃演習所の的（東の壁ぎわ）
  ['target_dummy', 14, 5, 1],
  ['target_dummy', 14, 7, 1],
  ['target_dummy', 14, 9, 1],
];

/** 壁: [設備ID, x, z, 向き]。向き 0 = 横の線 z に沿って東へ、1 = 縦の線 x に沿って北へ */
function walls() {
  const list = [];
  const N = HUB_COMPLEX_SIZE;
  const line = (axis, fixed, from, to, skip = () => false) => {
    let i = from;
    while (i < to) {
      if (skip(i)) {
        i += 1;
        continue;
      }
      const two = i + 1 < to && !skip(i + 1);
      const id = two ? 'wall' : 'wall_half';
      list.push(axis === 'h' ? [id, i, fixed, 0] : [id, fixed, i, 1]);
      i += two ? 2 : 1;
    }
  };
  // 外壁。下辺は Hub 本体（x 5〜9）と出入り口（x 11〜13）を空ける
  line('h', 0, 0, N, (x) => (x >= HUB_AT.x && x < HUB_AT.x + 5) || (x >= 11 && x <= 13));
  line('h', N, 0, N);
  line('v', 0, 0, N);
  line('v', N, 0, N);
  // 司令部の仕切り（x = 4 の線、z 3〜10）。扉は z 7
  line('v', 4, 3, 11, (z) => z === 7);
  line('h', 11, 0, 4);
  line('h', 3, 0, 4);
  // 射撃演習所の仕切りの北の端（z = 12 の線、x 11〜14）
  line('h', 12, 11, N);
  return list;
}
const DOORS = [['door', 4, 7, 1]];
/** 射撃演習所の分厚い壁（x = 11 の線、z 4〜11）。南側（z 3）が入り口 */
const THICK = [['wall_thick', 11, 4, 1], ['wall_thick', 11, 6, 1], ['wall_thick', 11, 8, 1], ['wall_thick', 11, 10, 1]];

/**
 * Hub 本体の位置から複合施設を建てる。置けた数と、ほかの物があって置けなかった数を返す
 * @param {object} game
 */
export function buildHubComplex(game) {
  const hub = game.hubBuilding;
  if (!hub) return null;
  const factory = game.factory;
  const ox = hub.x - HUB_AT.x;
  const oz = hub.z - HUB_AT.z;
  let placed = 0;
  let skipped = 0;
  let bedId = null;
  const put = ([typeId, x, z, rotation], extra = {}) => {
    if (!game.data.buildings.has(typeId)) return;
    const result = factory.place(typeId, ox + x, oz + z, rotation, null, { free: true, ...extra });
    if (result.ok) {
      placed += 1;
      if (typeId === 'bed') bedId = result.building.id;
    } else skipped += 1;
  };
  // 敷地の中の木と岩は先にどける（木材は持ち物へ）
  for (let x = 0; x < HUB_COMPLEX_SIZE; x += 1) {
    for (let z = 0; z < HUB_COMPLEX_SIZE; z += 1) {
      const id = game.grid.get(ox + x, oz + z)?.refId;
      if (!id) continue;
      if (id.startsWith('tree_') && !game.cutTrees.has(id)) {
        const wood = game.trees.get(id)?.wood ?? 0;
        if (wood > 0) game.inventory.add('wood', wood);
        game.cutTree(id);
      } else if (id.startsWith('rock_')) game.removeRock(id, ox + x, oz + z);
    }
  }
  for (const entry of FACILITIES) put(entry);
  for (const entry of [...walls(), ...DOORS]) put(entry);
  for (const entry of THICK) put(entry);
  // 司令部のベッドを最初の復活地点に（自分で選んだベッドがあればそのまま）
  if (bedId && !game.respawnBedId) game.respawnBedId = bedId;
  return { placed, skipped };
}
