/**
 * handTools.js
 * 選べるターゲットと、手に持っている道具が効く物（2026-12-23 ユーザー指示）。
 *
 * - ターゲット（↓）にできるのは施設だけ（設備・Hub・乗り物・列車）。道具を手に持っている間は扉だけ（2026-12-30 ユーザー決定）。
 * - 道具はターゲットを選ばずに、近くの効く物へそのまま使う。
 *   斧 → 木、ピッケル → 鉱石、クワ → 畑、鎌 → 周りの草をまとめて、餌になる物 → 家畜。
 *   空き容器 → 池・川・海（水パックになる）、水パック → 水源（仕様 #853）。
 *
 * 道具かどうかは items.json の equip（type: 'tool'、target: 'tree' | 'ore' | 'farm' | 'grass' | 'lake' | 'trough'）で決まる。
 */
import { isFeed } from './animals.js';

/** 道具の対象ごとの言葉。verb = ボタンの文字、noun = 対象の名前 */
export const TOOL_TARGETS = {
  tree: { verb: '伐採', noun: '木' },
  ore: { verb: '採掘', noun: '鉱石' },
  farm: { verb: '耕す', noun: '畑' },
  grass: { verb: '刈る', noun: '草' },
  lake: { verb: 'くむ', noun: '池・川・海' },
  trough: { verb: '入れる', noun: '水源' },
};

/** 手に持っている物の性能（items.json の equip）。素手・空きスロット・品切れなら null */
export function heldEquip(game) {
  const entry = game.hotbar.selectedEntry;
  return entry && game.hotbar.isAvailable(entry) ? game.hotbar.equipOf(entry) : null;
}

/** 手に持っている道具の対象（'tree' など）。道具でなければ null */
export function heldToolTarget(game) {
  const equip = heldEquip(game);
  return equip?.type === 'tool' ? equip.target : null;
}

/** 対象の分類: 'tree' | 'ore' | 'grass' | 'farm' | 'lake' | 'trough' | 'animal' | 'door'（柵の扉・家の扉）| 'facility' */
export function targetGroup(target) {
  if (target.kind === 'node') return target.node.tree ? 'tree' : 'ore';
  if (target.kind === 'grass') return 'grass';
  if (target.action === 'scoop') return 'lake';
  if (target.action === 'pour') return 'trough';
  if (target.action === 'gate') return 'door';
  if (target.kind === 'farmAction' && !target.building) return target.action === 'feed' ? 'animal' : 'farm';
  return 'facility';
}

/** ターゲット（↓）に選べる分類。施設だけで、道具を持っている間は扉だけ */
export function selectableGroups(game) {
  return heldToolTarget(game) ? ['door'] : ['facility', 'door'];
}

/** 手に持っている物を、ターゲットを選ばずに近くで使える分類 */
export function toolGroups(game) {
  const equip = heldEquip(game);
  if (equip?.type === 'tool') return [equip.target];
  return isFeed(game.hotbar.selectedEntry?.item) && equip ? ['animal'] : [];
}

/** 画面の物（pickObject の pickType）の分類。列車・乗り物・パイプは施設と同じ */
const PICK_GROUPS = { tree: 'tree', node: 'ore', grass: 'grass' };

/**
 * クリック・カーソルの当たり判定に使う絞り込み。今手に持っている物で選べない・使えない物は、当たり判定の段階で外す
 * （2026-12-23 ユーザー指示。案内も出さず、手前にあっても奥の選べる物に当たる）
 */
export function pickFilter(game) {
  const groups = new Set([...selectableGroups(game), ...toolGroups(game)]);
  const { factory, data } = game;
  // まとめて描いた設備は、1つのメッシュが同じ種類の設備だけなので、先頭の1つで見分ける
  const isDoor = ({ buildingId, instanceIds }) => Boolean(data.buildings.get(factory.buildings.get(buildingId ?? instanceIds?.[0])?.typeId)?.gate);
  return (pickType, metadata) => groups.has(PICK_GROUPS[pickType] ?? 'facility') || (pickType === 'building' && groups.has('door') && isDoor(metadata));
}

/** ボタンに出す、その対象でできること（動詞） */
export function targetVerb(target) {
  switch (target.kind) {
    case 'node': return target.node.tree ? '伐採' : '採掘';
    case 'grass': return '刈る';
    case 'escapePod': return '壊す';
    case 'vehicle':
    case 'train': return '乗る';
    case 'trainDrive': return '運転';
    case 'farmAction':
      if (target.action === 'gate') return target.building.open ? '閉める' : '開ける';
      return { till: '耕す', harvest: '収穫', fertilize: '肥料', feed: 'あげる', scoop: 'くむ', pour: '入れる', bed: '眠る', transformer: '切替', repeater: '切替' }[target.action] ?? '使う';
    default: return '開く';
  }
}
