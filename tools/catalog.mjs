#!/usr/bin/env node
/**
 * catalog.mjs
 * アイテムの目録（2026-12-31 ユーザー「目録入れよう」、仕様 #870）。data/items/items.json（約14万字）を読まずに探すための道具。
 * 元のデータは items.json だけ。目録は動かすたびにそこから作り、ファイルには残さない（ずれないように）。ゲームは使わない。
 *
 *   node tools/catalog.mjs              ジャンルと数
 *   node tools/catalog.mjs 弾           そのジャンルの全部（ID・名前・種類）
 *   node tools/catalog.mjs 鉄 板        名前・ID・種類に、語を全部含む物
 *   node tools/catalog.mjs sword        1つに決まれば、中身と行、使う・作るレシピ、プログラムで名指ししている所
 */
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ITEMS = 'data/items/items.json';
const read = (path) => readFileSync(join(ROOT, path), 'utf8');
const text = read(ITEMS);
const { categories, items } = JSON.parse(text);
const genres = new Map(categories.map(({ id, name }) => [id, name]));
const typeOf = (item) => item.equip?.type ?? item.attachment?.slot ?? '';
const line = (item) => [item.id, item.name, genres.get(item.category), typeOf(item)].filter(Boolean).join(' ');

function detail(item) {
  console.log(`${line(item)}\n${ITEMS}:${text.slice(0, text.search(new RegExp(`"id": "${item.id}",\\s*"name"`))).split('\n').length}\n${JSON.stringify(item)}`);
  const { recipes } = JSON.parse(read('data/recipes/recipes.json'));
  for (const [label, key] of [['作るレシピ', 'outputs'], ['使うレシピ', 'inputs']]) {
    const ids = recipes.filter((recipe) => recipe[key].some((entry) => entry.item === item.id)).map((recipe) => recipe.id);
    if (ids.length) console.log(`${label}: ${ids.join(' ')}`);
  }
  const named = new RegExp(`['"\`]${item.id}['"\`]`);
  const places = readdirSync(join(ROOT, 'src'), { recursive: true }).filter((name) => name.endsWith('.js'))
    .flatMap((name) => read(`src/${name}`).split('\n').flatMap((code, index) => (named.test(code) ? [`src/${name}:${index + 1}`] : [])));
  if (places.length) console.log(`プログラムの中: ${places.join(' ')}`);
}

const words = process.argv.slice(2).map((word) => word.toLowerCase());
const [word] = words;
const genre = words.length === 1 && categories.find(({ name }) => name === word);
const exact = words.length === 1 && items.filter((item) => item.id === word || item.name.toLowerCase() === word);
if (!words.length) {
  for (const { id, name } of categories) console.log(`${name} ${items.filter((item) => item.category === id).length}`);
} else if (genre) {
  for (const item of items.filter((entry) => entry.category === genre.id)) console.log(line(item));
} else {
  const hits = exact.length ? exact : items.filter((item) => words.every((part) => line(item).toLowerCase().includes(part)));
  if (hits.length === 1) detail(hits[0]);
  else console.log(hits.map(line).join('\n') || '見つからない');
}
