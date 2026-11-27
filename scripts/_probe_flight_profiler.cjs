// 用 CDP Profiler 抓 20-27s 停顿窗口的 CPU 调用栈，定位阻塞主线程的 JS 函数。
const {chromium}=require('C:/Users/mail/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const fs=require('node:fs');
(async()=>{
 const browser=await chromium.launch({channel:'msedge',headless:true,args:['--autoplay-policy=no-user-gesture-required']});
 try{
  const page=await browser.newPage({viewport:{width:1280,height:800}});
  await page.addInitScript(()=>{window.__flightT0=performance.now();});
  const cdp=await page.context().newCDPSession(page);
  await cdp.send('Profiler.enable');await cdp.send('Profiler.setSamplingInterval',{interval:200});
  await cdp.send('Profiler.start');
  await page.goto('http://127.0.0.1:5173/?tour=1&auto=0&avatar=cartoon',{waitUntil:'domcontentloaded'});
  // 停在 27s（覆盖停顿窗口）
  await page.waitForTimeout(27000);
  const {profile}=await cdp.send('Profiler.stop');
  fs.writeFileSync('scripts/_flight_profile.json',JSON.stringify(profile));
  // 聚合成自耗时 top（时间戳落在 20-27s 窗口的样本）
  const byId=new Map(profile.nodes.map(n=>[n.id,n]));
  const self=new Map();let win=0;
  const t0=Math.min(...profile.samples.map((_,i)=>profile.timeDeltas[i]?0:0));
  // 用 timeDeltas cumulative 计算每样本绝对时间
  let acc=profile.startTime;
  const samples=profile.samples.map((id,i)=>{acc+=profile.timeDeltas[i]||0;return{id,t:acc};});
  const w=samples.filter(s=>s.t>=profile.startTime+19000&&s.t<=profile.startTime+27000);
  for(const s of w){const n=byId.get(s.id);if(!n)continue;const f=n.callFrame;const key=(f.functionName||'(anon)')+' @ '+(f.url||'').split('/').pop()+':'+f.lineNumber;self.set(key,(self.get(key)||0)+1);}
  console.log('窗口样本',w.length,'自耗时top:');
  [...self.entries()].sort((a,b)=>b[1]-a[1]).slice(0,15).forEach(([k,v])=>console.log(`  ${String(v).padStart(5)}  ${k}`));
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
