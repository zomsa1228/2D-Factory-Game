/**
 * tuning.js
 * 数値エディタ（src/editor/tuningEditor.js）で変えた値の一覧・保存・当て方（2026-12-25 ユーザー決定）。
 *
 * - 元の JSON（data/systems/config.json・data/world/biomes.json）は書き換えない。変えた値だけをこの端末
 *   （localStorage）に { 場所: 値 } で持ち、ゲームのデータを読み込むとき（dataLoader.js）に重ねる。
 * - 調整できる数値を足すときは FIELD_GROUPS に1行足すだけでよい。場所が JSON に無い行は画面に出ない。
 * - min / max は、ゲームが止まったり動けなくなったりしない範囲。標準の値ではない（標準の値は JSON の値）。
 */
const STORAGE_KEY = 'factory-proto.tuning.v1';

export const TUNING_TABS = [
  { id: 'enemies', name: '敵' },
  { id: 'nature', name: '自然' },
  { id: 'player', name: '主人公' },
];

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

function locate(source, path) {
  const keys = path.split('.');
  let node = source.config;
  if (keys[0] === 'biomes') {
    keys.shift();
    const id = keys.shift();
    node = source.biomes.find((biome) => biome.id === id);
  }
  const last = keys.pop();
  for (const key of keys) node = node?.[key];
  return typeof node?.[last] === 'number' ? { node, key: last } : null;
}

/**
 * 画面に出す数値の一覧。standard は標準の値（画面の単位）。
 * @param {{ config: object, biomes: object[] }} source 元の JSON の中身
 */
export function tuningGroups(source) {
  const nature = source.biomes.map((biome) => ({
    tab: 'nature',
    title: biome.name,
    // 元が 0 の所は、そのバイオームに合う木や石の形が決まっていないので出さない
    fields: NATURE.filter(([key]) => biome[key] > 0).map(([key, label, max]) => ({ label, path: `biomes.${biome.id}.${key}`, min: 0, max, step: 0.1, unit: '/100マス', scale: 100 })),
  }));
  return [...FIELD_GROUPS, ...nature].map((group) => ({
    ...group,
    fields: group.fields.flatMap((field) => {
      const at = locate(source, field.path);
      return at ? [{ ...field, group: group.title, standard: round(at.node[at.key] * (field.scale ?? 1)) }] : [];
    }),
  })).filter((group) => group.fields.length);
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

/** その値にできない理由。できるなら空文字 */
export function tuningProblem(fields, values, path, value) {
  const field = fields.get(path);
  if (!Number.isFinite(value)) return '数字を入れてください';
  if (value < field.min || value > field.max) return `${field.min}〜${field.max} の間にしてください`;
  if (field.integer && !Number.isInteger(value)) return '小数のない数にしてください';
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
  const values = Object.fromEntries(Object.entries(saved).filter(([path, value]) => fields.has(path) && value !== fields.get(path).standard));
  for (const path of Object.keys(values)) if (tuningProblem(fields, values, path, values[path])) delete values[path];
  return values;
}

/** 読み込んだ JSON の中身に、変えた値を重ねる */
export function applyTuning(source) {
  const saved = readTuning();
  if (!Object.keys(saved).length) return;
  const fields = fieldsByPath(tuningGroups(source));
  for (const [path, value] of Object.entries(usableTuning(fields, saved))) {
    const { node, key } = locate(source, path);
    // 小さい固定ワールドは、割合が変わると木の番号がずれて、切った木が別の木になる。元の割合を残して使わせる
    if (path.startsWith('biomes.') && key !== 'grass') node[`${key}Legacy`] ??= node[key];
    node[key] = round(value / (fields.get(path).scale ?? 1));
  }
}
