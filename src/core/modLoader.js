/**
 * modLoader.js
 * Mod（JSONだけで追加できるコンテンツ・仕様22）の管理と読み込み。
 *
 * Modの管理の詳細は仕様で未確定のため、プロトタイプでは次の形にしている（仮）。
 * - Mod は1つのJSON。ベースゲームのファイルは書き換えず、起動時に足し合わせる（22-5）。
 *   { format: "factory-prototype-mod", id, name, version, description,
 *     dependencies: [{ id, version: "1.2.0"(以上) }], loadAfter: [id],
 *     items: [...], recipes: [...], buildings: [...], phases: [...] }
 * - 入れたModはブラウザ内（localStorage）に保存し、有効・無効を切り替えられる。切り替えは再読み込みで反映。
 * - ID衝突防止: ベースや先に読み込んだModと同じIDの項目は読み込まず、理由を記録する。
 *   衝突しにくいよう「modのid:名前」の形のIDを推奨する。
 * - 依存関係: 必要なModが無い・無効・版が古いときは、そのModを読み込まない。
 * - 読み込み順: 依存先と loadAfter を先に読む（循環していたら読み込まない）。それ以外は入れた順。
 * - 不足コンテンツ: 未定義のアイテムを使うレシピなどは読み込まない。
 * - 既存の動きで表せない設備（JavaScript拡張）は未対応。設備の見た目は既存モデル名を指定するか、
 *   無ければ汎用の箱モデルで表示する。
 */
export const MOD_FORMAT = 'factory-prototype-mod';
const STORAGE_KEY = 'factory-proto-mods';
const ID_PATTERN = /^[a-z0-9_-]{2,40}$/;

export function readInstalledMods() {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function writeInstalledMods(list) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
    return true;
  } catch {
    return false;
  }
}

/** Mod のJSON文字列を検証する。問題があれば理由を投げる */
export function parseModText(text) {
  let mod;
  try {
    mod = JSON.parse(text);
  } catch {
    throw new Error('JSONとして読み込めませんでした。');
  }
  if (mod?.format !== MOD_FORMAT) throw new Error(`Modの format が "${MOD_FORMAT}" ではありません。`);
  if (!ID_PATTERN.test(mod.id ?? '')) throw new Error('Modの id は英小文字・数字・_・- の2〜40文字にしてください。');
  if (!/^\d+(\.\d+){0,2}$/.test(String(mod.version ?? ''))) throw new Error('Modの version は "1.0.0" の形で書いてください。');
  for (const key of ['items', 'recipes', 'buildings', 'phases', 'dependencies', 'loadAfter']) {
    if (mod[key] !== undefined && !Array.isArray(mod[key])) throw new Error(`${key} は配列にしてください。`);
  }
  return { ...mod, name: mod.name ?? mod.id };
}

/** 版の比較（"1.2.0" 形式）。a < b なら負 */
export function compareVersions(a, b) {
  const pa = String(a).split('.').map(Number);
  const pb = String(b).split('.').map(Number);
  for (let index = 0; index < 3; index += 1) {
    const diff = (pa[index] ?? 0) - (pb[index] ?? 0);
    if (diff) return diff;
  }
  return 0;
}

/**
 * 有効なModの依存関係を確かめ、読み込む順に並べる。
 * @returns {{ order: object[], skipped: {id, name, reason}[] }}
 */
export function resolveMods(installed) {
  const skipped = [];
  let candidates = installed.filter((entry) => entry.enabled !== false).map((entry) => entry.mod);
  // 依存関係を満たさないものを、変化がなくなるまで外す
  let changed = true;
  while (changed) {
    changed = false;
    const byId = new Map(candidates.map((mod) => [mod.id, mod]));
    for (const mod of candidates) {
      for (const dependency of mod.dependencies ?? []) {
        const found = byId.get(dependency.id);
        let reason = null;
        if (!found) reason = `必要なMod「${dependency.id}」が入っていないか無効です`;
        else if (dependency.version && compareVersions(found.version, dependency.version) < 0) reason = `必要なMod「${dependency.id}」の版が古いです（${dependency.version}以上が必要・入っているのは${found.version}）`;
        if (reason) {
          skipped.push({ id: mod.id, name: mod.name, reason });
          candidates = candidates.filter((entry) => entry !== mod);
          changed = true;
          break;
        }
      }
      if (changed) break;
    }
  }
  // 読み込み順（依存先・loadAfter を先に）
  const byId = new Map(candidates.map((mod) => [mod.id, mod]));
  const order = [];
  const state = new Map(); // id -> 'visiting' | 'done'
  const visit = (mod, chain) => {
    if (state.get(mod.id) === 'done') return true;
    if (state.get(mod.id) === 'visiting') return false;
    state.set(mod.id, 'visiting');
    const before = [...(mod.dependencies ?? []).map((dependency) => dependency.id), ...(mod.loadAfter ?? [])];
    for (const id of before) {
      const other = byId.get(id);
      if (other && !visit(other, [...chain, mod.id])) {
        state.set(mod.id, 'done');
        skipped.push({ id: mod.id, name: mod.name, reason: `読み込み順が循環しています（${[...chain, mod.id, id].join(' → ')}）` });
        return false;
      }
    }
    state.set(mod.id, 'done');
    order.push(mod);
    return true;
  };
  for (const mod of candidates) visit(mod, []);
  const skippedIds = new Set(skipped.map((entry) => entry.id));
  return { order: order.filter((mod) => !skippedIds.has(mod.id)), skipped };
}

/**
 * ベースのデータ（読み込んだJSONの配列）にModの中身を足す。
 * @returns {{ id, name, version, added: object, rejected: {kind, id, reason}[] }[]} Modごとの結果
 */
export function applyMods(base, order) {
  const owners = {
    items: new Map(base.items.map((entry) => [entry.id, 'ベース'])),
    recipes: new Map(base.recipes.map((entry) => [entry.id, 'ベース'])),
    buildings: new Map(base.buildings.map((entry) => [entry.id, 'ベース'])),
    phases: new Map(base.phases.map((entry) => [entry.id, 'ベース'])),
  };
  const LABELS = { items: 'アイテム', recipes: 'レシピ', buildings: '設備', phases: 'フェーズ' };
  const reports = [];
  for (const mod of order) {
    const report = { id: mod.id, name: mod.name, version: mod.version, added: { items: 0, recipes: 0, buildings: 0, phases: 0 }, rejected: [] };
    const reject = (kind, id, reason) => report.rejected.push({ kind: LABELS[kind], id, reason });
    const accept = (kind, entry, target) => {
      if (!entry?.id) return reject(kind, '(idなし)', 'id がありません');
      const owner = owners[kind].get(entry.id);
      if (owner) return reject(kind, entry.id, `IDが衝突しています（${owner}と同じID）`);
      owners[kind].set(entry.id, mod.name);
      target.push({ ...entry, mod: mod.id });
      report.added[kind] += 1;
      return true;
    };
    for (const item of mod.items ?? []) accept('items', { stackSize: 64, color: '#9aa4ad', category: 'basic_part', ...item }, base.items);
    for (const building of mod.buildings ?? []) {
      if (!building.size?.width || !building.size?.depth) {
        reject('buildings', building.id, 'size（width・depth）がありません');
        continue;
      }
      const missing = (building.cost ?? []).map((entry) => entry.item).filter((itemId) => !owners.items.has(itemId));
      if (missing.length) {
        reject('buildings', building.id, `未定義のアイテムを使っています: ${missing.join('、')}`);
        continue;
      }
      accept('buildings', { placement: 'ground', category: 'production', ...building }, base.buildings);
    }
    for (const recipe of mod.recipes ?? []) {
      const missing = [...(recipe.inputs ?? []), ...(recipe.outputs ?? [])].map((entry) => entry.item).filter((itemId) => !owners.items.has(itemId));
      if (missing.length) {
        reject('recipes', recipe.id, `未定義のアイテムを使っています: ${missing.join('、')}`);
        continue;
      }
      if (recipe.building !== 'workbench' && !owners.buildings.has(recipe.building)) {
        reject('recipes', recipe.id, `未定義の設備「${recipe.building}」のレシピです`);
        continue;
      }
      accept('recipes', recipe, base.recipes);
    }
    for (const phase of mod.phases ?? []) {
      // 課題は固定の tasks: [{ requirements }] か、ランダムの pool（tasks は課題数）のどちらかで書く
      const fixedTasks = Array.isArray(phase.tasks) ? phase.tasks : [];
      const used = [...(phase.pool ?? []), ...fixedTasks.flatMap((task) => task.requirements ?? [])];
      const missing = used.map((entry) => entry.item).filter((itemId) => !owners.items.has(itemId));
      const missingBuildings = (phase.unlocks ?? []).filter((id) => !owners.buildings.has(id));
      if (missing.length || missingBuildings.length || !used.length) {
        reject('phases', phase.id, missing.length || missingBuildings.length ? `未定義の内容を使っています: ${[...missing, ...missingBuildings].join('、')}` : '納品課題（tasks か pool）がありません');
        continue;
      }
      accept('phases', Array.isArray(phase.tasks) ? phase : { tasks: 2, itemsPerTask: [1, 2], ...phase }, base.phases);
    }
    reports.push(report);
  }
  return reports;
}

/** 動作確認用のサンプルMod（新アイテム・レシピ・設備・フェーズを1つずつ） */
export const SAMPLE_MOD = {
  format: MOD_FORMAT,
  id: 'sample_alloy',
  name: 'サンプル: 合金板',
  version: '1.0.0',
  description: 'JSONだけで、アイテム・レシピ・設備・フェーズを足す例。',
  items: [
    { id: 'sample_alloy:alloy_plate', name: '合金板', category: 'industrial_part', color: '#8fb3a8', stackSize: 100 },
  ],
  buildings: [
    {
      id: 'sample_alloy:alloy_press',
      name: '合金プレス',
      kind: 'processor',
      model: 'constructor',
      size: { width: 1, depth: 1, height: 1 },
      modelSize: { width: 2, depth: 3, height: 2 },
      placement: 'ground',
      inputSlots: 1,
      outputSlots: 1,
      powerMW: 6,
      category: 'production',
      unlockedAtStart: true,
      defaultRecipe: 'sample_alloy:alloy_plate',
      ports: [
        { kind: 'item', io: 'in', x: 0, z: 0, side: 'back' },
        { kind: 'item', io: 'out', x: 0, z: 0, side: 'front' },
      ],
      cost: [{ item: 'iron_plate', amount: 6 }, { item: 'iron_rod', amount: 4 }],
      description: 'サンプルMod の設備。銅インゴットから合金板を作る。',
    },
  ],
  recipes: [
    {
      id: 'sample_alloy:alloy_plate',
      name: '合金板',
      building: 'sample_alloy:alloy_press',
      seconds: 8,
      inputs: [{ item: 'copper_ingot', amount: 3 }],
      outputs: [{ item: 'sample_alloy:alloy_plate', amount: 1 }],
      handcraftHammers: 6,
    },
  ],
  phases: [],
};
