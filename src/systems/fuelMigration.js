/**
 * fuelMigration.js
 * 2026-12-03 ユーザー指定: 燃料・ターボ燃料・ロケット燃料は液体（パイプで運ぶ）。品物になるのは充填機で詰めた「パック燃料」だけ。
 * それより前のセーブでは燃料が品物（スタック可）だったため、読み込み時に直す。
 * - 持ち物・倉庫・コンテナ・クラウド・車両の燃料タンクなどの燃料 → 同じ数のパック燃料
 * - 燃料発電機に入っていた燃料 → 発電機の燃料タンク（液体）
 * - 精製機・混合機の出口に溜まっていた燃料 → 液体の排出待ち
 * 液体として扱う場所（材料置き場 inputs・fluidIn/fluidOut・タンク・パイプ）はそのまま。
 */
export const FUEL_TO_PACKAGED = {
  fuel: 'packaged_fuel',
  turbo_fuel: 'packaged_turbofuel',
  rocket_fuel: 'packaged_rocket_fuel',
};

// 2026-12-16: 液体輸送トラックのタンク（tank）・分解機の2つ目の出口（fluidOut2）・駅や列車の液体燃料（fuelFluid・fluidFuel）も液体
const FLUID_KEYS = new Set(['inputs', 'fluidIn', 'fluidOut', 'fluidOut2', 'fluidStore', 'fluid', 'networks', 'tank', 'fuelFluid', 'fluidFuel']);

/** セーブ（JSONのオブジェクト）をその場で書き換える。書き換えたら true */
/** 気体まわりの作り方の版（セーブの gasVersion）。2 = 2.43.0 */
export const GAS_VERSION = 2;

/**
 * 2.43.0 より前のセーブの設備を、今の作り方でも動き続ける形にする。
 * - 合成機: アンモニアのレシピは混合機へ移ったので、置いてある合成機だけが使う古いレシピに付け替える。
 * - 石油コークスを作っている精製機: 一酸化炭素が一緒に出るようになった。出口をパイプで受けるまでは外へ逃がす。
 */
export function migrateGasRecipes(saved) {
  if ((saved?.gasVersion ?? 1) >= GAS_VERSION) return;
  for (const building of saved?.factory?.buildings ?? []) {
    if (building.typeId === 'synthesizer' && building.recipeId === 'ammonia') building.recipeId = 'ammonia_synthesizer';
    if (building.typeId === 'refinery' && building.recipeId === 'refine_coke') building.ventGas = true;
  }
}

const OLD_ASSEMBLER_AMMO = new Set(['ammo_rifle', 'ammo_smg', 'ammo_handgun', 'ammo_shotgun', 'ammo_sniper', 'ammo_lmg']);

/**
 * 作り方が変わった設備を直す（弾の材料とニッケルの作り直し）。
 * - 無煙火薬の弾の組立機: 弾は製造機で作るようになったので、レシピなしで止める（2026-12-24 ユーザー決定「弾薬工場は作り直しする」）。
 *   中の材料と完成品は残り、レシピを選ぶか撤去すると持ち物へ戻る。
 * - 高炉: 置いてある高炉だけが使う古いレシピに付け替えて、動かし続ける。
 * 同じIDの新しいレシピは別の設備の物なので、この設備に付いていれば必ず前のセーブの物。版の番号は要らない。
 * @returns {number} 止めた弾の組立機の数
 */
export function migrateOldRecipes(saved) {
  let stopped = 0;
  for (const building of saved?.factory?.buildings ?? []) {
    if (building.typeId === 'assembler' && OLD_ASSEMBLER_AMMO.has(building.recipeId)) {
      building.recipeId = ''; // null だと、置き直すときに設備の初めのレシピになる
      building.progress = 0;
      stopped += 1;
    }
    if (building.typeId === 'blast_furnace' && building.recipeId === 'nickel_ingot') building.recipeId = 'nickel_ingot_blast';
  }
  return stopped;
}

/** 液体燃料 → パック燃料。'constructor' など Object の元からある名前に当たらないよう、自分のキーだけ見る（2.10.0 で修正） */
function packagedOf(id) {
  return typeof id === 'string' && Object.hasOwn(FUEL_TO_PACKAGED, id) ? FUEL_TO_PACKAGED[id] : undefined;
}

export function migrateFluidFuels(saved, data) {
  let changed = false;
  for (const building of saved?.factory?.buildings ?? []) {
    const def = data.buildings.get(building.typeId);
    if (!def) continue;
    const fuel = building.fuel;
    if (def.fluidFuels && fuel?.item && packagedOf(fuel.item)) {
      if (!building.fluidIn) building.fluidIn = { item: fuel.item, amount: Math.min(fuel.amount ?? 0, def.fluidCapacity ?? 50) };
      building.fuel = null;
      changed = true;
    }
    const out = building.output;
    if (out?.item && packagedOf(out.item) && def.kind === 'processor') {
      if (!building.fluidOut) building.fluidOut = { item: out.item, amount: out.amount ?? 0 };
      building.output = null;
      changed = true;
    }
  }
  const walk = (node) => {
    if (Array.isArray(node)) {
      // 持ち物の並び [itemId, amount]
      if (node.length === 2 && typeof node[0] === 'string' && typeof node[1] === 'number' && packagedOf(node[0])) {
        node[0] = packagedOf(node[0]);
        changed = true;
        return;
      }
      for (const entry of node) walk(entry);
      return;
    }
    if (!node || typeof node !== 'object') return;
    if (typeof node.item === 'string' && packagedOf(node.item)) {
      node.item = packagedOf(node.item);
      changed = true;
    }
    for (const key of Object.keys(node)) {
      if (FLUID_KEYS.has(key)) continue;
      const value = node[key];
      if (packagedOf(key) && typeof value === 'number') {
        const to = packagedOf(key);
        node[to] = (node[to] ?? 0) + value;
        delete node[key];
        changed = true;
        continue;
      }
      walk(value);
    }
  };
  walk(saved);
  return changed;
}
