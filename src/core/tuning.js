/**
 * tuning.js
 * 数値エディタ（src/editor/tuningEditor.js）で変えた値の一覧・保存・当て方（2026-12-25 ユーザー決定）。
 *
 * - 元の JSON（config.json・biomes.json・recipes.json・phases.json）は書き換えない。変えた値だけをこの端末
 *   （localStorage）に { 場所: 値 } で持ち、ゲームのデータを読み込むとき（dataLoader.js）に重ねる。
 * - 調整できる数値を足すときは FIELD_GROUPS に1行足すだけでよい。場所が JSON に無い行は画面に出ない。
 * - レシピとフェーズ（仕様 #844）は、数値のほかに、品物の一覧（type: 'list'）と、設備を解放する課題（type: 'step'）を持つ。
 * - min / max は、ゲームが止まったり動けなくなったりしない範囲。標準の値ではない（標準の値は JSON の値）。
 */
const STORAGE_KEY = 'factory-proto.tuning.v1';

export const TUNING_TABS = [
  { id: 'enemies', name: '敵' },
  { id: 'nature', name: '自然' },
  { id: 'player', name: '主人公' },
  { id: 'recipes', name: 'レシピ' },
  { id: 'phases', name: 'フェーズ' },
];

/** レシピの材料・課題の納品物の種類の上限（1レシピの直接素材は4つまで。仕様 #668） */
const MAX_KINDS = 4;
/** 設備が無く手で作る台。レシピの seconds は使われず、時間は handcraftHammers で決まる */
const HAND_STATIONS = { workbench: 'Hub の作業台', equipment_workshop: '装備製作台', gun_workbench: 'ガンスミス台' };

const cells = (label, path, min, max, note) => ({ label, path, min, max, step: 1, unit: 'マス', note });
const seconds = (label, path, min, max, step = 0.5, note) => ({ label, path, min, max, step, unit: '秒', note });
const speed = (label, path, min, max, note) => ({ label, path, min, max, step: 0.5, unit: 'マス/秒', note });
const count = (label, path, min, max, unit, note) => ({ label, path, min, max, step: 1, unit, integer: true, note });
const points = (label, path, min, max, step) => ({ label, path, min, max, step, unit: '', integer: true });

const strength = (path) => [
  points('体力', `${path}.hp`, 1, 5000, 10),
  points('攻撃の強さ', `${path}.damage`, 0, 500, 5),
];

const FIELD_GROUPS = [
  { tab: 'enemies', title: '気づく距離', fields: [
    cells('気づく距離', 'enemies.noticeRange', 1, 60),
    cells('しゃがんでいるとき気づく距離', 'enemies.crouchNoticeRange', 0, 60),
    cells('追うのをやめる距離', 'enemies.giveUpRange', 2, 120),
  ] },
  { tab: 'enemies', title: '音が届く距離', fields: [
    cells('ダッシュとスライディングの音', 'enemies.sounds.dash', 0, 200),
    cells('手での採掘と伐採の音', 'enemies.sounds.work', 0, 200),
    cells('爆発の音', 'enemies.sounds.explosion', 0, 200),
    cells('洞窟の中で音が届く距離', 'enemies.caveHearRange', 0, 100, '歩いた道のりで数える'),
  ] },
  { tab: 'enemies', title: '動く速さ', fields: [
    speed('近づく速さ', 'enemies.approachSpeed', 0.5, 15),
    speed('うろつく速さ', 'enemies.wanderSpeed', 0.5, 10),
  ] },
  { tab: 'enemies', title: '突進', fields: [
    cells('溜めを始める距離', 'enemies.charge.windupRange', 1, 30),
    seconds('突進の前に溜める時間', 'enemies.charge.windupSeconds', 0.1, 10, 0.1),
    cells('突進の長さ', 'enemies.charge.length', 3, 30),
    cells('突進の幅', 'enemies.charge.width', 1, 6),
    speed('突進の速さ', 'enemies.charge.speed', 1, 30),
    cells('当たったとき飛ばされる距離', 'enemies.charge.knockback', 0, 10),
    cells('突進のあと離れる距離', 'enemies.charge.retreatRange', 0, 30),
    seconds('突進のあと離れる時間', 'enemies.charge.retreatSeconds', 0, 20),
    seconds('当たったあとの無敵の時間', 'enemies.charge.safeSeconds', 0, 10),
  ] },
  { tab: 'enemies', title: '湧く数と場所', fields: [
    count('荒地と間欠泉の敵の数', 'enemies.spawn.limits.hostile', 0, 30, '体', '近くに同時にいる上限'),
    count('水辺の獣の数', 'enemies.spawn.limits.water', 0, 30, '体', '近くに同時にいる上限'),
    count('洞窟の敵の数（少ないとき）', 'enemies.types.cave.perRoom.min', 0, 10, '体', '開けた空間1つごと'),
    count('洞窟の敵の数（多いとき）', 'enemies.types.cave.perRoom.max', 0, 10, '体', '開けた空間1つごと'),
    cells('湧くいちばん近い距離', 'enemies.spawn.minDistance', 5, 100),
    cells('湧くいちばん遠い距離', 'enemies.spawn.range', 10, 150),
    cells('離れると消える距離', 'enemies.spawn.despawn', 15, 200),
    seconds('地上でまた湧くまでの時間', 'enemies.spawn.respawnSeconds', 0, 3600, 10),
    seconds('洞窟でまた湧くまでの時間', 'enemies.types.cave.respawnSeconds', 0, 3600, 10),
    cells('工場のまわりで敵が来ない範囲', 'enemies.zone.radius', 0, 100),
    cells('洞窟の工場のまわりで敵が来ない範囲', 'enemies.zone.caveRadius', 0, 60),
  ] },
  { tab: 'enemies', title: '荒地の敵', fields: [...strength('enemies.types.wild'), seconds('突進のあと動けない時間', 'enemies.types.wild.dazeSeconds', 0, 20)] },
  { tab: 'enemies', title: '間欠泉の敵', fields: [...strength('enemies.types.geyser'), seconds('突進のあと動けない時間', 'enemies.types.geyser.dazeSeconds', 0, 20)] },
  { tab: 'enemies', title: '水辺の獣', fields: [
    ...strength('enemies.types.waterside'),
    speed('逃げる速さ', 'enemies.types.waterside.fleeSpeed', 0.5, 15),
    count('反撃で突進する回数', 'enemies.types.waterside.counterCharges', 0, 20, '回'),
  ] },
  { tab: 'enemies', title: '洞窟の敵', fields: [
    ...['入口', '中ほど', '奥'].flatMap((place, level) => strength(`enemies.types.cave.levels.${level}`).map((field) => ({ ...field, label: `${place}の${field.label}` }))),
    seconds('突進のあと動けない時間', 'enemies.types.cave.dazeSeconds', 0, 20),
  ] },
  { tab: 'player', title: '動く速さ', fields: [
    speed('歩く速さ', 'player.walkSpeed', 1, 20),
    speed('ダッシュの速さ', 'player.dashSpeed', 1, 25),
    speed('しゃがんで歩く速さ', 'player.crouchSpeed', 0.5, 15),
    speed('スライドの始まりの速さ', 'player.slideStartSpeed', 1, 30),
  ] },
  { tab: 'player', title: 'ジャンプと落下', fields: [
    { label: 'ジャンプの勢い', path: 'player.jumpVelocity', min: 3, max: 20, step: 0.5, unit: 'マス/秒', note: '大きいほど高く跳ぶ' },
    { label: '重力', path: 'player.gravity', min: 5, max: 60, step: 1, unit: '', note: '小さいほどゆっくり落ちる' },
    speed('パラシュートで落ちる速さ', 'player.parachuteFallSpeed', 0.5, 15),
    cells('けがをしない落下の高さ', 'player.safeFallHeight', 0, 100),
    points('1マス落ちるごとのダメージ', 'player.fallDamagePerBlock', 0, 100, 1),
  ] },
  { tab: 'player', title: '体力と手の届く距離', fields: [
    points('体力の上限', 'player.maxHealth', 10, 1000, 10),
    cells('調べられる距離', 'player.interactRange', 1, 15),
  ] },
  { tab: 'player', title: '手での採掘', fields: [
    seconds('1回振る時間', 'manualMining.swingSeconds', 0.1, 5, 0.1),
    count('拍に合ったときのおまけ', 'manualMining.bonusItems', 0, 50, '個'),
    count('おまけの上限', 'manualMining.maxBonusItems', 0, 50, '個'),
    count('おまけが1個増える連続成功', 'manualMining.comboPerExtraBonus', 1, 50, '回'),
    seconds('拍に合ったとみなす時間', 'manualMining.hitWindowSeconds', 0.05, 1, 0.05),
    seconds('拍の間隔（短いとき）', 'manualMining.tempoMinSeconds', 0.2, 5, 0.1),
    seconds('拍の間隔（長いとき）', 'manualMining.tempoMaxSeconds', 0.2, 5, 0.1),
    cells('採掘できる距離', 'manualMining.range', 1, 15),
  ] },
];

/** [小さい方, 大きい方]。逆になる値は保存しない */
const ORDERED = [
  ['enemies.crouchNoticeRange', 'enemies.noticeRange'],
  ['enemies.noticeRange', 'enemies.giveUpRange'],
  ['enemies.charge.windupRange', 'enemies.charge.length'],
  ['enemies.spawn.minDistance', 'enemies.spawn.range'],
  ['enemies.spawn.range', 'enemies.spawn.despawn'],
  ['enemies.types.cave.perRoom.min', 'enemies.types.cave.perRoom.max'],
  ['manualMining.tempoMinSeconds', 'manualMining.tempoMaxSeconds'],
];

/** 木・石・草の割合。100マスあたりの数で見せる（JSON は1マスあたり） */
const NATURE = [
  ['trees', '木', 30],
  ['rocks', '石', 20],
  ['grass', '摘める草', 30],
];

const round = (value) => Number(value.toFixed(6));

export const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const isFluid = (item) => item.category === 'fluid';
const copyList = (list) => (list ?? []).map(({ item, amount }) => ({ item, amount }));
const stepsOf = (source) => (source.phases ?? []).flatMap((phase) => phase.steps ?? []);
const itemMaps = new WeakMap();
const itemsOf = (source) => {
  if (!itemMaps.has(source.items)) itemMaps.set(source.items, new Map(source.items.map((item) => [item.id, item])));
  return itemMaps.get(source.items);
};

function locate(source, path) {
  const keys = path.split('.');
  let node = source.config;
  if (keys[0] === 'recipes' || keys[0] === 'steps') {
    const [root, id, key] = keys;
    return { node: (root === 'recipes' ? source.recipes : stepsOf(source)).find((entry) => entry.id === id), key };
  }
  if (keys[0] === 'biomes') {
    keys.shift();
    const id = keys.shift();
    node = source.biomes.find((biome) => biome.id === id);
  }
  const last = keys.pop();
  for (const key of keys) node = node?.[key];
  return typeof node?.[last] === 'number' ? { node, key: last } : null;
}

/** 読み込んだ JSON ファイルの中身から、一覧を作るもとの形にする */
export const tuningSource = ({ config, biomes, recipes, items, buildings, phases, deliveries }) => ({
  config, biomes: biomes.biomes, recipes: recipes.recipes, items: items.items, buildings: buildings.buildings, phases: phases.phases ?? [], tutorial: deliveries.tutorial ?? [],
});

/** レシピ: 材料・材料の数量・所要時間 */
function recipeGroups(source) {
  const items = itemsOf(source);
  const hammer = source.config.handcraft.secondsPerHammer;
  return source.recipes.filter((recipe) => !recipe.legacy).map((recipe) => {
    const def = source.buildings.find((building) => building.id === recipe.building);
    const machine = !HAND_STATIONS[recipe.building];
    const fluids = recipe.inputs.filter((entry) => isFluid(items.get(entry.item))).length;
    // 入口の数より多い種類は入れられない。元のレシピがそれより多ければ、元の数まで
    const inPorts = (kind) => (def?.ports ?? []).filter((port) => port.io === 'in' && port.kind === kind).length;
    const group = {
      tab: 'recipes',
      section: { id: recipe.building, name: HAND_STATIONS[recipe.building] ?? def?.name ?? recipe.building },
      id: recipe.id,
      title: recipe.name,
      outputs: copyList(recipe.outputs),
    };
    const time = { min: hammer, max: 600, unit: '秒' };
    group.fields = [
      {
        type: 'list', label: '材料', path: `recipes.${recipe.id}.inputs`, items, standard: copyList(recipe.inputs),
        maxSolid: machine ? Math.max(inPorts('item'), recipe.inputs.length - fluids) : MAX_KINDS,
        maxFluid: machine ? Math.max(inPorts('fluid'), fluids) : 0,
        // 設備の中に入りきらない数にすると、材料がそろわず動かなくなる
        maxAmount: (item) => (!machine ? 999 : isFluid(item) ? def?.fluidCapacity ?? 50 : item.stackSize * (def?.inputSlots ?? 1)),
      },
      ...(machine ? [{ ...time, label: '所要時間', path: `recipes.${recipe.id}.seconds`, step: 0.5, standard: recipe.seconds }] : []),
      ...(recipe.handcraftHammers ? [{ ...time, max: 60, label: '手作りの時間', path: `recipes.${recipe.id}.handcraftHammers`, step: hammer, multiple: hammer, scale: hammer, standard: round(recipe.handcraftHammers * hammer) }] : []),
    ].map((field) => ({ ...field, group: recipe.name }));
    return group;
  });
}

/** フェーズ1から先の課題: 納品物・数量・解放する設備。設備は必ずどれか1つの課題に入れておき、別の課題へ移す形で変える */
function phaseGroups(source) {
  const items = itemsOf(source);
  const steps = new Map(stepsOf(source).map((step) => [step.id, `${step.stage} ${step.title}`]));
  return source.phases.flatMap((phase) => phase.steps.map((step) => {
    const title = steps.get(step.id);
    return {
      tab: 'phases',
      section: { id: phase.id, name: `フェーズ${phase.number}「${phase.name}」` },
      id: step.id,
      title,
      fields: [
        { type: 'list', label: '納品物', path: `steps.${step.id}.requirements`, items, standard: copyList(step.requirements), maxSolid: MAX_KINDS, maxFluid: 0, maxAmount: () => 9999 },
        ...(step.unlocks ?? []).map((id) => source.buildings.find((building) => building.id === id)).filter((def) => def && !def.legacy).map(({ id, name }) => ({ type: 'step', label: name, path: `unlocks.${id}`, steps, standard: step.id })),
      ].map((field) => ({ ...field, group: title })),
    };
  }));
}

/** 値を画面と、コピーする文字に出す形 */
export function tuningText(field, value) {
  if (field.type === 'list') return value.map(({ item, amount }) => `${field.items.get(item)?.name ?? item}×${amount}`).join('、');
  if (field.type === 'step') return field.steps.get(value);
  return `${value}${field.unit ? ` ${field.unit}` : ''}`;
}

/**
 * 画面に出す数値の一覧。standard は標準の値（画面の単位）。
 * @param {{ config: object, biomes: object[], recipes: object[], items: object[], buildings: object[], phases: object[], tutorial: object[] }} source 元の JSON の中身
 */
export function tuningGroups(source) {
  const nature = source.biomes.map((biome) => ({
    tab: 'nature',
    title: biome.name,
    // 元が 0 の所は、そのバイオームに合う木や石の形が決まっていないので出さない
    fields: NATURE.filter(([key]) => biome[key] > 0).map(([key, label, max]) => ({ label, path: `biomes.${biome.id}.${key}`, min: 0, max, step: 0.1, unit: '/100マス', scale: 100 })),
  }));
  const numbers = [...FIELD_GROUPS, ...nature].map((group) => ({
    ...group,
    fields: group.fields.flatMap((field) => {
      const at = locate(source, field.path);
      return at ? [{ ...field, group: group.title, standard: round(at.node[at.key] * (field.scale ?? 1)) }] : [];
    }),
  })).filter((group) => group.fields.length);
  return [...numbers, ...recipeGroups(source), ...phaseGroups(source)];
}

/**
 * 今の値で遊んだとき、納品物を作れず先へ進めなくなる課題（最初に行き止まりになる所）。無ければ空。
 * 採取・採掘する物は手に入る扱い。液体の原料は、くみ上げる設備が解放されてから
 * @returns {{ step: object, items: string[] }[]}
 */
export function stuckSteps(source, values) {
  const items = itemsOf(source);
  const unlocked = new Set([...source.buildings.filter((def) => def.unlockedAtStart).map((def) => def.id), ...source.tutorial.flatMap((task) => task.unlocks ?? [])]);
  const recipes = source.recipes.filter((recipe) => !recipe.legacy);
  const inputsOf = (recipe) => values[`recipes.${recipe.id}.inputs`] ?? recipe.inputs;
  const madeItems = new Set(recipes.flatMap((recipe) => recipe.outputs.map((entry) => entry.item)));
  const extractors = source.buildings.filter((def) => def.kind === 'fluid_extractor');
  const reach = () => {
    const pumped = (id) => extractors.some((def) => unlocked.has(def.id) && (def.fixedResource === id || def.nodeResources?.includes(id)));
    const got = new Set([...items.values()].filter((item) => (isFluid(item) ? pumped(item.id) : !madeItems.has(item.id))).map((item) => item.id));
    for (let grew = true; grew;) {
      grew = false;
      for (const recipe of recipes) {
        const byHand = recipe.handcraftHammers > 0 && !['equipment_workshop', 'gun_workbench'].includes(recipe.building);
        if (!(byHand || unlocked.has(recipe.building)) || (recipe.unlockedWith && !unlocked.has(recipe.unlockedWith))) continue;
        if (!inputsOf(recipe).every((entry) => got.has(entry.item))) continue;
        for (const { item } of recipe.outputs) if (!got.has(item)) { got.add(item); grew = true; }
      }
    }
    return got;
  };
  const all = stepsOf(source);
  const done = new Set();
  for (const phase of source.phases) {
    let left = [...phase.steps];
    while (left.length) {
      const got = reach();
      const needs = (step) => (values[`steps.${step.id}.requirements`] ?? step.requirements).map((entry) => entry.item);
      const open = left.filter((step) => (step.requires ?? []).every((id) => done.has(id)));
      const ready = open.filter((step) => needs(step).every((item) => got.has(item)));
      if (!ready.length) return open.map((step) => ({ step, items: needs(step).filter((item) => !got.has(item)).map((item) => items.get(item).name) }));
      for (const step of ready) done.add(step.id);
      for (const from of all) for (const id of from.unlocks ?? []) if (done.has(values[`unlocks.${id}`] ?? from.id)) unlocked.add(id);
      left = left.filter((step) => !done.has(step.id));
    }
  }
  return [];
}

/** 変えた値（画面の単位）。{ 場所: 値 } */
export function readTuning() {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? '{}');
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

/** @returns {boolean} 保存できたか */
export function writeTuning(values) {
  try {
    if (Object.keys(values).length) window.localStorage.setItem(STORAGE_KEY, JSON.stringify(values));
    else window.localStorage.removeItem(STORAGE_KEY);
    return true;
  } catch {
    return false;
  }
}

function listProblem({ label, items, maxSolid, maxFluid, maxAmount, standard }, list) {
  if (!Array.isArray(list) || !list.length) return `${label}を1つ以上入れてください`;
  const kept = new Set(standard.map((entry) => entry.item));
  let fluids = 0;
  for (const entry of list) {
    const item = items.get(entry?.item);
    if (!item || (item.legacy && !kept.has(item.id))) return '品物を選んでください';
    // 元のレシピの数は、上限より多くても使える
    const max = Math.max(maxAmount(item), standard.find((other) => other.item === item.id)?.amount ?? 0);
    if (!Number.isInteger(entry.amount) || entry.amount < 1 || entry.amount > max) return `${item.name}の数は 1〜${max} の、小数のない数にしてください`;
    if (isFluid(item)) fluids += 1;
  }
  if (new Set(list.map((entry) => entry.item)).size < list.length) return '同じ品物が2つあります';
  if (fluids > maxFluid) return maxFluid ? `液体と気体は${maxFluid}種類までです` : `ここには液体と気体を入れられません`;
  if (list.length - fluids > maxSolid) return maxSolid ? `液体と気体のほかは${maxSolid}種類までです` : 'ここには液体と気体だけを入れられます';
  if (list.length > MAX_KINDS) return `${MAX_KINDS}種類までです`;
  return '';
}

/** その値にできない理由。できるなら空文字 */
export function tuningProblem(fields, values, path, value) {
  const field = fields.get(path);
  if (field.type === 'list') return listProblem(field, value);
  if (field.type === 'step') return field.steps.has(value) ? '' : '課題を選んでください';
  if (!Number.isFinite(value)) return '数字を入れてください';
  if (value < field.min || value > field.max) return `${field.min}〜${field.max} の間にしてください`;
  if (field.integer && !Number.isInteger(value)) return '小数のない数にしてください';
  if (field.multiple && round(value / field.multiple) % 1) return `${field.multiple} きざみの数にしてください`;
  const current = (other) => values[other] ?? fields.get(other)?.standard;
  for (const [low, high] of ORDERED) {
    if (path === low && value > current(high)) return `「${fields.get(high).label}」の ${current(high)} 以下にしてください`;
    if (path === high && value < current(low)) return `「${fields.get(low).label}」の ${current(low)} 以上にしてください`;
  }
  return '';
}

/** 一覧を場所で引ける形にする */
export const fieldsByPath = (groups) => new Map(groups.flatMap((group) => group.fields).map((field) => [field.path, field]));

/** 保存した値のうち、今の一覧で使えるものだけを返す（標準の値が後で変わって合わなくなった物は使わない） */
export function usableTuning(fields, saved) {
  const values = Object.fromEntries(Object.entries(saved).filter(([path, value]) => fields.has(path) && !same(value, fields.get(path).standard)));
  for (const path of Object.keys(values)) if (tuningProblem(fields, values, path, values[path])) delete values[path];
  return values;
}

/** 読み込んだ JSON の中身に、変えた値を重ねる */
export function applyTuning(source, saved) {
  if (!Object.keys(saved).length) return;
  const fields = fieldsByPath(tuningGroups(source));
  for (const [path, value] of Object.entries(usableTuning(fields, saved))) {
    const { type, standard } = fields.get(path);
    if (type === 'step') {
      const id = path.slice('unlocks.'.length);
      const step = (stepId) => stepsOf(source).find((entry) => entry.id === stepId);
      step(standard).unlocks = step(standard).unlocks.filter((other) => other !== id);
      step(value).unlocks = [...(step(value).unlocks ?? []), id];
      continue;
    }
    const { node, key } = locate(source, path);
    // 小さい固定ワールドは、割合が変わると木の番号がずれて、切った木が別の木になる。元の割合を残して使わせる
    if (path.startsWith('biomes.') && key !== 'grass') node[`${key}Legacy`] ??= node[key];
    if (type === 'list') node[key] = copyList(value);
    else node[key] = round(value / (fields.get(path).scale ?? 1));
  }
}
