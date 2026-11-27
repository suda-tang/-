// 不依赖时间基准对齐：在 profiler 采样序列里找“同一函数连续采样最长段”（=卡顿），输出其调用栈。
const {chromium}=require('C:/Users/mail/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
(async()=>{
 const browser=await chromium.launch({channel:'msedge',headless:true,args:['--autoplay-policy=no-user-gesture-required']});
 try{
  const page=await browser.newPage({viewport:{width:1280,height:800}});
  const cdp=await page.context().newCDPSession(page);
  await cdp.send('Profiler.enable');await cdp.send('Profiler.setSamplingInterval',{interval:100});
  await cdp.send('Profiler.start');
  await page.goto('http://127.0.0.1:5173/?tour=1&auto=0&avatar=cartoon',{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>document.querySelector('.tour-home-intro')?.dataset.phase==='lecture',null,{timeout:120000}).catch(()=>{});
  const {profile}=await cdp.send('Profiler.stop');
  const byId=new Map(profile.nodes.map(n=>[n.id,n]));
  const parent=new Map();for(const n of profile.nodes)for(const c of n.children||[])parent.set(c,n.id);
  const s=profile.samples;
  const name=id=>{const f=byId.get(id)?.callFrame||{};return (f.functionName||'(anon)')+' @ '+(f.url||'').split('/').pop()+':'+(f.lineNumber+1);};
  // 找连续相同函数最长段
  let best={len:0,i:0};let i=0;
  while(i<s.length){let j=i;while(j+1<s.length&&name(s[j+1])===name(s[i]))j++;if(j-i>best.len)best={len:j-i,i};i=j+1;}
  const durMs=best.len*0.1; // 100us 采样
  console.log(`最长连续采样段: ${name(s[best.i])}  len=${best.len} ≈${durMs.toFixed(0)}ms`);
  // 输出该段中点的完整调用者链
  const mid=s[best.i+Math.floor(best.len/2)];
  console.log('调用链(叶->根):');let p=mid,depth=0;
  while(p&&depth<12){console.log('  '+'  '.repeat(depth)+name(p));p=parent.get(p);depth++;}
  // top10
  const c=new Map();for(const id of s){const k=name(id);c.set(k,(c.get(k)||0)+1);}
  console.log('全程自耗时top10:');[...c.entries()].sort((a,b)=>b[1]-a[1]).slice(0,10).forEach(([k,v])=>console.log(`  ${String(v).padStart(5)}  ${k}`));
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
