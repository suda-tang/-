// 验证：在页面内 hook renderer，统计材质 program 状态，并在高空阶段强制 getUniforms 预热。
const {chromium}=require('C:/Users/mail/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const fs=require('node:fs');
(async()=>{
 const browser=await chromium.launch({channel:'msedge',headless:true,args:['--autoplay-policy=no-user-gesture-required']});
 try{
  const page=await browser.newPage({viewport:{width:1280,height:800}});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(()=>{
   window.__warmStats=[];window.__flightSamples=[];
   window.__mentorFlightProbe=s=>window.__flightSamples.push({...s,ws:document.querySelector('.home-intro-content')?.dataset.shaderWarmStats});
   setInterval(()=>{const el=document.querySelector('.home-intro-content');const st=el?.dataset.shaderWarmStats;if(st&&(window.__warmStats.length===0||window.__warmStats[window.__warmStats.length-1].st!==st))window.__warmStats.push({t:Math.round(performance.now()),st});},80);
   // 等 renderer 出现后，拿到它（Three.js WebGLRenderer 会在 canvas 上，但实例不易取）。
   // 用 WebGLRenderingContext.prototype 钩子记录 getProgramParameter(ACTIVE_UNIFORMS) 调用时刻。
   const gp=WebGL2RenderingContext.prototype.getProgramParameter;
   window.__uniCalls=[];
   WebGL2RenderingContext.prototype.getProgramParameter=function(p,pname){
     if(pname===this.ACTIVE_UNIFORMS){window.__uniCalls.push(Math.round(performance.now()));}
     return gp.call(this,p,pname);
   };
  });
  await page.goto('http://127.0.0.1:5173/?tour=1&auto=0&avatar=cartoon',{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>document.querySelector('.tour-home-intro')?.dataset.phase==='lecture',null,{timeout:120000}).catch(()=>{});
  const data=await page.evaluate(()=>({samples:window.__flightSamples||[],uniCalls:window.__uniCalls||[],warmStats:window.__warmStats||[]}));
  fs.writeFileSync('scripts/_flight_uniform_calls.json',JSON.stringify(data));
  const s=data.samples;
  console.log('=== 预热覆盖统计 (shaderWarmStats) ===');(data.warmStats||[]).forEach(w=>console.log(`  t=${w.t}ms ${w.st}`));
  console.log('uniform构建调用总数',data.uniCalls.length,'errors',errors.length);
  // 按秒分桶
  const buckets={};for(const t of data.uniCalls){const sec=Math.floor(t/1000);buckets[sec]=(buckets[sec]||0)+1;}
  console.log('每秒 WebGLUniforms 构造次数:');
  Object.keys(buckets).map(Number).sort((a,b)=>a-b).forEach(k=>console.log(`  t=${k}s  ${buckets[k]}`));
  // dt>800ms
  console.log('dt>800ms 卡顿:');
  for(let i=1;i<s.length;i++){const dt=s[i].at-s[i-1].at;if(dt>800)console.log(`  t=${(s[i].at/1000).toFixed(1)}s dt=${(dt/1000).toFixed(2)}s ${s[i].phase}`);}
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
