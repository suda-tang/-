// 连续跑 N 次飞行，统计最大卡顿/总卡顿，消除单次波动。
const {chromium}=require('C:/Users/mail/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
(async()=>{
 const N=Number(process.argv[2]||3);
 const browser=await chromium.launch({channel:'msedge',headless:true,args:['--autoplay-policy=no-user-gesture-required']});
 const results=[];
 try{
  for(let k=0;k<N;k++){
   const page=await browser.newPage({viewport:{width:1280,height:800}});
   await page.addInitScript(()=>{window.__s=[];window.__mentorFlightProbe=s=>window.__s.push(s.at);});
   await page.goto('http://127.0.0.1:5173/?tour=1&auto=0&avatar=cartoon',{waitUntil:'domcontentloaded'});
   await page.waitForFunction(()=>document.querySelector('.tour-home-intro')?.dataset.phase==='lecture',null,{timeout:120000}).catch(()=>{});
   const at=await page.evaluate(()=>window.__s||[]);
   let max=0,over1=0,total=0,atT=0;
   for(let i=1;i<at.length;i++){const dt=at[i]-at[i-1];if(dt>max){max=dt;atT=at[i];}if(dt>1000)over1++;if(dt>200)total+=dt;}
   results.push({max:Math.round(max),atS:(atT/1000).toFixed(1),over1,total:Math.round(total),frames:at.length});
   console.log(`run${k+1}: max=${(max/1000).toFixed(2)}s @${(atT/1000).toFixed(1)}s  >1s次数=${over1}  帧=${at.length}`);
   await page.close();
  }
 }finally{await browser.close();}
 const maxes=results.map(r=>r.max).sort((a,b)=>a-b);
 console.log(`中位数max=${(maxes[Math.floor(maxes.length/2)]/1000).toFixed(2)}s  各次=${maxes.map(m=>(m/1000).toFixed(2)).join(',')}`);
})().catch(e=>{console.error(e);process.exit(1)});
