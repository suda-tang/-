// CDP Profiler：抓 t=21-27s 卡顿窗口，输出自耗时 top + onFirstUse 的调用者链。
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
  fs.writeFileSync('scripts/_flight_profile3.json',JSON.stringify(profile));
  const byId=new Map(profile.nodes.map(n=>[n.id,n]));
  const parent=new Map();for(const n of profile.nodes)for(const c of n.children||[])parent.set(c,n.id);
  const d=profile.timeDeltas,s=profile.samples,t0=profile.startTime;
  let acc=t0;const self=new Map();const samplesInWindow=[];
  for(let i=0;i<s.length;i++){
    acc+=d[i]||0;const rel=(acc-t0)/1e6;
    if(rel<21||rel>27)continue;
    const node=byId.get(s[i]);if(!node)continue;
    const f=node.callFrame||{};
    const k=(f.functionName||'(anon)')+' @ '+(f.url||'').split('/').pop()+':'+f.lineNumber;
    self.set(k,(self.get(k)||0)+1);
    samplesInWindow.push(node.id);
  }
  console.log('窗口21-27s 自耗时top20:');
  [...self.entries()].sort((a,b)=>b[1]-a[1]).slice(0,20).forEach(([k,v])=>console.log(`  ${String(v).padStart(5)}  ${k}`));
  // onFirstUse 的调用者链：找所有 onFirstUse 节点，向上追溯 5 层
  console.log('\n=== onFirstUse 调用者链（去重统计直接父函数） ===');
  const parentCount=new Map();
  for(const id of samplesInWindow){
    let node=byId.get(id);if(!node)continue;
    if((node.callFrame?.functionName||'')!=='onFirstUse')continue;
    let p=parent.get(id),depth=0,chain=[];
    while(p&&depth<6){const pn=byId.get(p);if(!pn)break;const pf=pn.callFrame||{};chain.push((pf.functionName||'(anon)')+':'+(pf.url||'').split('/').pop()+':'+pf.lineNumber);p=parent.get(p);depth++;}
    const key=chain.slice(0,3).join(' <- ');
    parentCount.set(key,(parentCount.get(key)||0)+1);
  }
  [...parentCount.entries()].sort((a,b)=>b[1]-a[1]).slice(0,10).forEach(([k,v])=>console.log(`  ${String(v).padStart(5)}  ${k}`));
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
