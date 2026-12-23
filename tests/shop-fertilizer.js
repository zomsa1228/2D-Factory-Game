// ショップの品替え（ゲーム内7日ごと）と肥料2種の確認。使い方: python3 -m http.server 8765 を起動してから node tests/shop-fertilizer.js
const { chromium, devices } = require('playwright');
(async () => {
  const b = await chromium.launch({ args: ['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader'] });
  let fails=0; const ok=(n,c,x='')=>{console.log(c?'OK  ':'FAIL',n,x); if(!c)fails++;};
  for (const [name,opts] of [['pc',{viewport:{width:1280,height:760}}],['land',{...devices['iPhone 13 landscape']}],['port',{...devices['iPhone 13']}]]) {
    const p = await (await b.newContext({...opts,serviceWorkers:'block'})).newPage(); const errs=[]; p.on('pageerror',e=>errs.push(e.message));
    await p.goto('http://localhost:'+(process.env.PORT||8765)+'/index.html?creative=1&title=0&seed=12345');
    await p.waitForFunction(()=>window.game?.hub && game.farm && game.panels,null,{timeout:90000}); await p.waitForTimeout(3000);
    await p.evaluate(()=>{ if(game.loadGuard?.config) game.loadGuard.config.sustainSeconds=1e9; });
    if(name==='pc'){
      const r = await p.evaluate(()=>{
        const o={}, h=game.hub,c=game.dayClock,f=game.farm; const at=d=>{c.day=d;return h.shop.map(e=>e.id)};
        o.size=at(0).length; o.same=at(0).join()===at(6).join(); o.diff=at(6).join()!==at(7).join();
        o.cover=new Set([...at(0),...at(7),...at(14)]).size; let rep=0; for(let w=0;w<60;w++) if(at(w*7).join()===at(w*7+7).join()) rep++; o.rep=rep;
        c.day=5;o.left5=h.shopDaysLeft;c.day=7;o.left7=h.shopDaysLeft;
        h.tickets=100; const out=h.shopConfig.items.find(e=>!h.shop.includes(e)); o.buyOut=h.buy(out.id).ok; o.t=h.tickets; const inn=h.shop[0]; o.buyIn=h.buy(inn.id).ok; o.spent=100-h.tickets===inn.price; c.day=0;
        // 肥料: 畑を置かずにロジックだけ
        f.reset(); const pc=f.plotCells.bind(f); f.plotCells=(x,z)=>[{x,z}]; f.hydrated=()=>true;
        const time=(fert)=>{f.crops.set('1,1',{crop:'carrot',growth:0}); if(fert) f.fertilize(1,1,fert); let s=0; while(!f.isMature(f.crops.get('1,1'))){f.growStep(1);s++;} return s;};
        o.t0=time(); o.tS=time('fertilizer'); o.tY=time('fertilizer_yield');
        const avg=(fl)=>{let n=0;for(let i=0;i<4000;i++){f.crops.set('1,1',{crop:'carrot',growth:1e9,...fl});n+=f.harvest(1,1).carrot;}return n/4000;};
        o.ratio=avg({yield:true})/avg({});
        f.crops.set('1,1',{crop:'wheat',growth:10}); o.a=[f.fertilize(1,1,'fertilizer'),f.fertilize(1,1,'fertilizer'),f.fertilize(1,1,'fertilizer_yield'),f.fertilize(1,1,'fertilizer_yield')].join();
        const j=JSON.parse(JSON.stringify(f.toJSON())); f.loadFrom(j); const e=f.crops.get('1,1'); o.rt=e.speed&&e.yield; f.loadFrom({crops:[['1,1','wheat',10]],piles:[],animals:[]}); const e2=f.crops.get('1,1'); o.old=!e2.speed&&!e2.yield;
        // 操作対象のラベルと使用（持ち物から1つ減る）
        const pos=game.player.position,x=Math.floor(pos.x),z=Math.floor(pos.z); f.crops.clear(); f.crops.set(`${x},${z}`,{crop:'wheat',growth:0});
        game.inventory.add('fertilizer',2); game.inventory.add('fertilizer_yield',2); const cand=()=>{const l=[];game.farmCandidates(pos,t=>l.push(t));return l.find(t=>t.x===x&&t.z===z)};
        const c1=cand(); o.l1=c1?.label; const n1=game.inventory.count('fertilizer'); game.doFarmAction(c1); o.used=n1-game.inventory.count('fertilizer'); const c2=cand(); o.l2=c2?.label; game.doFarmAction(c2); o.l3=cand()?.label??null;
        // 投入機
        f.crops.set('1,1',{crop:'wheat',growth:0}); f.frontCell=()=>({x:1,z:1}); const d={held:{item:'fertilizer_yield',amount:3}}; f.fireDispenser(d); f.fireDispenser(d); o.disp=d.held.amount;
        delete f.plotCells; delete f.hydrated; delete f.frontCell; f.crops.clear();
        return o; });
      console.log(JSON.stringify(r));
      ok('7日は同じ・8日目で変わる',r.same&&r.diff&&r.size===8); ok('3回で24種',r.cover===24); ok('続けて同じにならない',r.rep===0); ok('残り日数',r.left5===2&&r.left7===7); ok('並んでいない物は買えない',!r.buyOut&&r.t===100&&r.buyIn&&r.spent);
      ok('速度は半分',r.t0===300&&r.tS===150&&r.tY===300); ok('収穫量2倍',Math.abs(r.ratio-2)<.1,r.ratio); ok('各1度だけ',r.a==='true,false,true,false'); ok('セーブ往復・古いセーブ',r.rt&&r.old); ok('ラベル',/速度の肥料/.test(r.l1)&&/収穫量の肥料/.test(r.l2)&&r.l3===null&&r.used===1,[r.l1,r.l2,r.l3]); ok('投入機は無駄に使わない',r.disp===2);
    }
    await p.evaluate(()=>{game.hub.tickets=5;game.dayClock.day=5;game.panels.hubTab='shop';game.panels.open('hub');}); await p.waitForTimeout(1500);
    const before=await p.evaluate(()=>[...document.querySelectorAll('.shop-tile')].map(e=>e.title).join()); await p.screenshot({path:`${process.env.OUT_DIR || '.'}/shop-${name}.png`});
    await p.evaluate(()=>{game.dayClock.day=7}); await p.waitForTimeout(2000);
    const after=await p.evaluate(()=>[...document.querySelectorAll('.shop-tile')].map(e=>e.title).join()); ok(name+' 開いたまま品替え',before&&before!==after); ok(name+' エラーなし',!errs.length,errs.join('|')); await p.close();
  }
  console.log('失敗', fails); await b.close(); process.exit(fails ? 1 : 0);
})();
