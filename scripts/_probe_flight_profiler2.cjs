// CDP Profiler：抓 t=20-28s 卡顿窗口的调用栈（修正时间窗计算）。
const {chromium}=require('C:/Users/mail/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const fs=require('node:fs');
(async()=>{
 const browser=await chromium.launch({channel:'msedge',headless:true,args:['--autoplay-policy=no-user-gesture-required']});
 try{
  const page=await browser.newPage({viewport:{width:1280,height:800}});
  const cdp=await page.context().newCDPSession(page);
  await cdp.send('Profiler.enable');await cdp.send('Profiler.setSamplingInterval',{interval:100});
  await cdp.send('Profiler.start');
  await page.goto('http://127.0.0.1:5173/?tour=1&auto=0&avatar=cartoon',{waitUntil:'domcontentloaded'});
  await page.waitForTimeout(29000);
  const {profile}=await cdp.send('Profiler.stop');
  fs.writeFileSync('scripts/_flight_profile2.json',JSON.stringify(profile));
  const byId=new Map(profile.nodes.map(n=>[n.id,n]));
  const d=profile.timeDeltas,s=profile.samples,t0=profile.startTime;
  let acc=t0;const c=new Map();
  for(let i=0;i<s.length;i++){
    acc+=d[i]||0;
    const rel=(acc-t0)/1e6;
    if(rel<20||rel>28)continue;
    const f=byId.get(s[i])?.callFrame||{};
    const k=(f.functionName||'(anon)')+' @ '+(f.url||'').split('/').pop()+':'+f.lineNumber;
    c.set(k,(c.get(k)||0)+1);
  }
  console.log('窗口20-28s 自耗时top20:');
  [...c.entries()].sort((a,b)=>b[1]-a[1]).slice(0,20).forEach(([k,v])=>console.log(`  ${String(v).padStart(5)}  ${k}`));
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
