// 抓飞行期间主线程长任务（CDP PerformanceObserver longtask），定位 4.8s 停顿根因。
const {chromium}=require('C:/Users/mail/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const fs=require('node:fs');
(async()=>{
 const browser=await chromium.launch({channel:'msedge',headless:true,args:['--autoplay-policy=no-user-gesture-required']});
 try{
  const page=await browser.newPage({viewport:{width:1280,height:800}});
  await page.addInitScript(()=>{
   window.__longtasks=[];window.__flightT0=performance.now();
   try{new PerformanceObserver(list=>{for(const e of list.getEntries())window.__longtasks.push({start:Math.round(e.startTime-window.__flightT0),dur:Math.round(e.duration),attribution:(e.attribution||[]).map(a=>a.name||a.containerType||'?')});}).observe({entryTypes:['longtask']});}catch{}
   window.__flightSamples=[];window.__mentorFlightProbe=s=>window.__flightSamples.push(s);
  });
  await page.goto('http://127.0.0.1:5173/?tour=1&auto=0&avatar=cartoon',{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>document.querySelector('.tour-home-intro')?.dataset.phase==='lecture',null,{timeout:120000}).catch(()=>{});
  const data=await page.evaluate(()=>({longtasks:window.__longtasks||[],samples:window.__flightSamples||[]}));
  fs.writeFileSync('scripts/_flight_longtasks.json',JSON.stringify(data,null,1));
  console.log('longtasks数',data.longtasks.length);
  data.longtasks.filter(t=>t.dur>500).sort((a,b)=>b.dur-a.dur).slice(0,15).forEach(t=>console.log(`  start=${t.start}ms dur=${t.dur}ms attr=${t.attribution.join(',')}`));
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
