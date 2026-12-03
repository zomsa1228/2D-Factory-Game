/**
 * dom.js
 * UI作成用の小さな補助関数。
 */
import { itemIconUrl } from './itemIcons.js';

/** 要素を作る。attrs の class / text / dataset 以外は属性として設定 */
export function el(tag, attrs = {}, children = []) {
  const element = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') element.className = value;
    else if (key === 'text') element.textContent = value;
    else if (key === 'html') element.innerHTML = value;
    else if (key === 'dataset') Object.assign(element.dataset, value);
    else if (key.startsWith('on') && typeof value === 'function') element.addEventListener(key.slice(2), value);
    else element.setAttribute(key, value === true ? '' : value);
  }
  for (const child of [].concat(children)) {
    if (child === null || child === undefined || child === false) continue;
    element.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return element;
}

/** アイテムアイコン（3Dモデルから描いた画像。itemIcons.js。画像が無いときはアイテムの色の四角だけ） */
export function itemIcon(gameData, itemId, size = 'md') {
  const item = gameData.items.get(itemId);
  const icon = el('span', { class: `item-icon item-icon--${size}`, title: item?.name ?? itemId, role: 'img', 'aria-label': item?.name ?? itemId, dataset: { item: itemId } });
  icon.style.setProperty('--item-color', item?.color ?? '#888');
  const url = itemIconUrl(itemId);
  if (url) {
    icon.classList.add('has-image');
    icon.style.backgroundImage = `url("${url}")`;
  }
  return icon;
}

/** ホットバーの道具（採掘ツール・ソナー）のアイコン。モデルから描いた画像 */
export function toolIcon(toolId, label = toolId) {
  const icon = el('span', { class: 'item-icon item-icon--md', title: label, role: 'img', 'aria-label': label, dataset: { tool: toolId } });
  const url = itemIconUrl(`tool_${toolId}`);
  if (url) {
    icon.classList.add('has-image');
    icon.style.backgroundImage = `url("${url}")`;
    icon.style.setProperty('--item-color', '#63e3d1');
  }
  return icon;
}

export function formatNumber(value, digits = 0) {
  return value.toLocaleString('ja-JP', { maximumFractionDigits: digits, minimumFractionDigits: digits });
}
