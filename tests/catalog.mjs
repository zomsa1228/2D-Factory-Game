// アイテムの目録（tools/catalog.mjs、2.118.2）の確認。使い方: node tests/catalog.mjs
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const text = readFileSync('data/items/items.json', 'utf8');
const { categories, items } = JSON.parse(text);
const run = (...args) => execFileSync('node', ['tools/catalog.mjs', ...args], { encoding: 'utf8' }).trim().split('\n');
let fails = 0;
const check = (name, ok) => { console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}`); if (!ok) fails += 1; };

const listed = categories.flatMap(({ name }) => run(name).map((line) => line.split(' ')[0]));
check('全部のアイテムが、ジャンルの一覧に1回ずつ出る', JSON.stringify(listed.sort()) === JSON.stringify(items.map(({ id }) => id).sort()));
const lines = text.split('\n');
const wrong = items.filter((item, index) => index % 10 === 0 || categories.some(({ id }) => id === item.id)).filter((item) => {
  const [, place, body] = run(item.id);
  return JSON.stringify(item) !== body || !lines[Number(place.split(':')[1]) - 1].includes(`"id": "${item.id}"`);
});
check('IDで引くと、中身と行が合う', !wrong.length);
check('無い物は「見つからない」', run('そんな物は無い')[0] === '見つからない');
process.exit(fails ? 1 : 0);
