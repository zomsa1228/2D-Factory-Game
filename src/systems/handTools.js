/**
 * handTools.js
 * 手に持っている物で決まる「選べる対象」（2026-12-23 ユーザー指示）。
 *
 * - 斧 → 木だけ、ピッケル → 鉱石だけ、クワ → 畑だけ、鎌 → 草だけ。
 * - 何も持っていない（素手・空きスロット） → 工場の機械・施設だけ（乗り物・列車も機械として選べる）。
 * - ほかの道具（武器・食べ物・種・スキャナーなど）は今までどおり施設・乗り物・家畜を選べる。
 *   チェーンソーは木も選べる。鉱石・畑・草は、それぞれの道具を持ったときだけ。
 *
 * 道具かどうかは items.json の equip（type: 'tool'、target: 'tree' | 'ore' | 'farm' | 'grass'）で決まる。
 */
import { guideText } from '../ui/inputGuide.js';

/** 道具の対象ごとの言葉。verb = ボタンの文字、noun = 対象の名前 */
export const TOOL_TARGETS = {
  tree: { verb: '伐採', noun: '木' },
  ore: { verb: '採掘', noun: '鉱石' },
  farm: { verb: '耕す', noun: '畑' },
  grass: { verb: '刈る', noun: '草' },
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

/** 対象の分類: 'tree' | 'ore' | 'grass' | 'farm' | 'animal' | 'facility' */
export function targetGroup(target) {
  if (target.kind === 'node') return target.node.tree ? 'tree' : 'ore';
  if (target.kind === 'grass') return 'grass';
  if (target.kind === 'farmAction' && !target.building) return target.action === 'feed' ? 'animal' : 'farm';
  return 'facility';
}

/** 今手に持っている物で選べる分類の一覧 */
export function selectableGroups(game) {
  const equip = heldEquip(game);
  if (!equip) return ['facility'];
  if (equip.type === 'tool') return [equip.target];
  if (equip.type === 'chainsaw') return ['facility', 'animal', 'tree'];
  return ['facility', 'animal'];
}

/** その対象を、今手に持っている物で選べるか */
export function canSelect(game, target) {
  return selectableGroups(game).includes(targetGroup(target));
}

/** 選べない対象を押したときの案内 */
export function wrongToolText(game, target) {
  const group = targetGroup(target);
  const held = TOOL_TARGETS[heldToolTarget(game)];
  if (group === 'facility' || group === 'animal') {
    if (!held) return '餌をホットバーで手に持つと、家畜にあげられます';
    const name = game.hotbar.nameOf(game.hotbar.selectedEntry);
    return guideText(`${name}を持っている間は${held.noun}だけ選べます。<kb>0 キー</kb><touch>ホットバー右端の「手」</touch><pad>{hotbarPrev} か {hotbarNext} でホットバーの端の先まで送り、素手にし</pad><kb|touch>で手を空け</kb|touch>てください`);
  }
  const tool = [...game.data.items.values()].find((item) => item.equip?.type === 'tool' && item.equip.target === group);
  return `${TOOL_TARGETS[group].noun}は、${tool?.name ?? '道具'}をホットバーで手に持つと選べます`;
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
      return { till: '耕す', harvest: '収穫', fertilize: '肥料', feed: 'あげる', bed: '眠る', transformer: '切替', repeater: '切替' }[target.action] ?? '使う';
    default: return '開く';
  }
}
