// 綿の畑と無煙火薬の確認（2.33.0）。使い方: python3 -m http.server 8765 を起動してから node tests/cotton-powder.js
// Playwright が必要です（npm i playwright）
const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await browser.newPage();
  let fails = 0;
  const check = (name, ok, extra = '') => { console.log(`${ok ? 'OK  ' : 'FAIL'} ${name} ${extra}`); if (!ok) fails += 1; };
  await page.route('https://fonts.**', (route) => route.abort());
  await page.goto((process.env.BASE_URL || 'http://localhost:8765/') + 'index.html?seed=4242&title=0');
  await page.waitForFunction(() => window.game?.farm && window.game?.grasses?.size, null, { timeout: 60000 });
  const r = await page.evaluate(() => {
    const { farm, data } = game;
    // 畑の代わりに、どのマスも畑として扱う（作物の仕組みだけを見る）
    farm.floorAt = () => ({ y: 0, surface: 'farm', building: null });
    farm.objectAt = () => null;
    const grow = (seed) => {
      farm.tilled?.add('0,0'); // 耕す仕組み（2.36.0）がある版では、先に耕しておく
      const planted = farm.plant(0, 0, seed, 1);
      farm.crops.get('0,0').growth = farm.config.growSeconds;
      return { planted, out: farm.harvest(0, 0) };
    };
    const powder = [...data.recipes.values()].filter((recipe) => recipe.outputs.some((o) => o.item === 'smokeless_powder'));
    return {
      cotton: grow('cotton_seeds'),
      wheat: grow('seeds'),
      powder: powder.map((recipe) => `${recipe.building}:${recipe.inputs.map((i) => i.item)}`),
      acid: data.recipes.get('nitric_acid')?.inputs.map((i) => i.item).join(),
      missing: [...data.recipes.values()].flatMap((x) => [...x.inputs, ...x.outputs]).map((x) => x.item).filter((id) => !data.items.has(id)),
      grass: [...new Set([...game.grasses.values()].map((grass) => game.grassItem(grass)))].sort().join(),
      ports: data.buildings.get('electrolyzer').ports.filter((port) => port.io === 'in').map((port) => port.kind).sort().join(),
    };
  });
  check('綿の種を植えて綿を1つ刈れる（小麦と同じ）', r.cotton.planted === 1 && r.cotton.out.cotton === 1 && r.wheat.out.wheat === 1);
  check('無煙火薬は混合機の硝酸＋綿だけ', r.powder.join() === 'blender:nitric_acid,cotton', r.powder.join(' / '));
  check('硝酸はアンモニア＋酸素', r.acid === 'ammonia,oxygen');
  check('レシピの品物がすべてある', r.missing.length === 0, r.missing.join());
  check('草から種と綿の種が採れる', ['cotton_seeds', 'seeds'].every((id) => r.grass.split(',').includes(id)), r.grass);
  check('分解機の入口はパイプとベルト', r.ports === 'fluid,item', r.ports);
  await browser.close();
  process.exit(fails ? 1 : 0);
})();
