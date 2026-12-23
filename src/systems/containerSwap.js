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
 * @param {'train'|'truck'|null} role 渡す側の種類（コンテナターミナルの「載せ替え」で使う）
 * @param {{mode?: string|null, pickable?: ((slot:object, index:number) => boolean)|null}} options
 *   mode: 路線の項目で決めた動作（'load' / 'unload'。なければ置き場の設定どおり）、pickable: 「積む」で渡してよいコンテナか
 * @returns {'blocked'|'drop'|'take'|'swap'|'none'}
 */
export function exchangeContainer(holder, stop, role = null, { mode = null, pickable = null } = {}) {
  const platformMode = mode ?? stop.platformMode;
  if (holder.cargo && total(holder.cargo) === 0) holder.cargo = null; // 空のコンテナは消える
  if (platformMode === 'relay') return relayContainer(holder, stop, role);
  const slots = stop.slots;
  if (platformMode === 'unload') {
    if (!holder.cargo) return 'none';
    const free = slots.findIndex((slot) => !slot);
    if (free < 0) return 'blocked';
    slots[free] = holder.cargo;
    holder.cargo = null;
    return 'drop';
  }
  let pick = -1;
  slots.forEach((slot, index) => {
    if (slot && total(slot) > 0 && (!pickable || pickable(slot, index)) && (pick < 0 || total(slot) > total(slots[pick]))) pick = index;
  });
  if (pick < 0) return 'none';
  if (holder.cargo) return 'blocked';
  holder.cargo = { storage: slots[pick].storage };
  slots[pick] = null;
  return 'take';
}

/**
 * コンテナターミナルの「載せ替え」（2026-12-05 ユーザー指示）。
 * 列車とトラックのあいだでコンテナを載せ替える。相手がいないときは置き場に一旦置いておく。
 * - 置き場のコンテナには降ろした側（from: 'train' / 'truck'）を覚えておき、反対側の乗り物だけが持っていく。
 * - 着いた乗り物が中身入りのコンテナを持っていれば置き場に降ろし、反対側から来たコンテナがあれば積む。
 *   置き場が埋まっていても、反対側のコンテナがあれば入れ替え（swap）できる。どちらもできなければ詰まる。
 */
function relayContainer(holder, stop, role) {
  const slots = stop.slots;
  const side = role === 'train' ? 'train' : 'truck';
  const waiting = slots.findIndex((slot) => slot && total(slot) > 0 && slot.from && slot.from !== side);
  if (holder.cargo) {
    if (waiting >= 0) {
      const pick = slots[waiting];
      slots[waiting] = { storage: holder.cargo.storage, from: side };
      holder.cargo = { storage: pick.storage };
      return 'swap';
    }
    const free = slots.findIndex((slot) => !slot);
    if (free < 0) return 'blocked';
    slots[free] = { storage: holder.cargo.storage, from: side };
    holder.cargo = null;
    return 'drop';
  }
  if (waiting < 0) return 'none';
  holder.cargo = { storage: slots[waiting].storage };
  slots[waiting] = null;
  return 'take';
}

export const EXCHANGE_LABEL = {
  drop: 'コンテナを降ろした',
  take: 'コンテナを積んだ',
  swap: 'コンテナを入れ替えた',
  none: '受け渡しなし',
  blocked: '受け取る側にコンテナがあって受け渡せない（詰まり）',
};
