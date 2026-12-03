/**
 * containerSwap.js
 * トラック・貨車とターミナル・プラットフォームのあいだのコンテナの受け渡し（コンテナごと）。
 *
 * きまり（ユーザー指示 2026-11-26）:
 *   - 受け渡しの向きは置き場の設定で決まる。
 *       「積む」: 置き場 → 車両（いちばん中身の多いコンテナを渡す）
 *       「降ろす」: 車両 → 置き場（空いている置き場に置く）
 *   - 受け取る側にすでにコンテナがあるときは受け取れない（いわゆる詰まり）。空くまで車両はそこで待つ。
 *       「積む」で車両がすでにコンテナを持っている / 「降ろす」で置き場がすべて埋まっている。
 *   - 中身のないコンテナは自動で消える（置き場では factory.purgeEmptySlots、車両では渡す前に消す）。
 *     「積む」置き場では、ベルトで物が届いたときに新しいコンテナが自動で用意される。
 */
const total = (container) => Object.values(container?.storage ?? {}).reduce((sum, amount) => sum + amount, 0);

/**
 * @param {{cargo:object|null}} holder トラックまたは貨車
 * @param {{slots:Array, platformMode:string}} stop ターミナルまたはプラットフォーム
 * @returns {'blocked'|'drop'|'take'|'none'}
 */
export function exchangeContainer(holder, stop) {
  if (holder.cargo && total(holder.cargo) === 0) holder.cargo = null; // 空のコンテナは消える
  const slots = stop.slots;
  if (stop.platformMode === 'unload') {
    if (!holder.cargo) return 'none';
    const free = slots.findIndex((slot) => !slot);
    if (free < 0) return 'blocked';
    slots[free] = holder.cargo;
    holder.cargo = null;
    return 'drop';
  }
  let pick = -1;
  slots.forEach((slot, index) => {
    if (slot && total(slot) > 0 && (pick < 0 || total(slot) > total(slots[pick]))) pick = index;
  });
  if (pick < 0) return 'none';
  if (holder.cargo) return 'blocked';
  holder.cargo = slots[pick];
  slots[pick] = null;
  return 'take';
}

export const EXCHANGE_LABEL = {
  drop: 'コンテナを降ろした',
  take: 'コンテナを積んだ',
  none: '受け渡しなし',
  blocked: '受け取る側にコンテナがあって受け渡せない（詰まり）',
};
