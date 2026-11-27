// 读取 animate 分段计时：每个 >500ms 慢帧在 update/render/cloud 各段耗时。
const {chromium}=require('C:/Users/mail/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
(async()=>{
 const browser=await chromium.launch({channel:'msedge',headless:true,args:['--autoplay-policy=no-user-gesture-required']});
 try{
  const page=await browser.newPage({viewport:{width:1280,height:800}});
  await page.goto('http://127.0.0.1:5173/?tour=1&auto=0&avatar=cartoon',{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>document.querySelector('.tour-home-intro')?.dataset.phase==='lecture',null,{timeout:120000}).catch(()=>{});
  const sf=await page.evaluate(()=>window.__slowFrames||[]);
  console.log('慢帧总数',sf.length);
  sf.forEach(f=>console.log(`  t=${(f.t/1000).toFixed(1)}s 总=${f.upd+f.rend+f.cloud}ms [update=${f.upd} render=${f.rend} cloud=${f.cloud}] calls=${f.calls} tris=${f.tris} dcalls=${f.dcalls} dtris=${f.dtris}`));
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
