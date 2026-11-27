// 探测导师数字人完整飞行的停顿点（只读，不改产品）。
// 注入 window.__mentorFlightProbe 捕获每帧相机位置/phase/route，跑完整段后分析相邻帧位移。
const {chromium}=require('C:/Users/mail/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const fs=require('node:fs');
(async()=>{
 const browser=await chromium.launch({channel:'msedge',headless:true,args:['--autoplay-policy=no-user-gesture-required']});
 try{
  const page=await browser.newPage({viewport:{width:1280,height:800}});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(()=>{
   window.__flightSamples=[];
   window.__warmLog=[];
   setInterval(()=>{const c=document.querySelector('.home-intro-content');const w=c?.dataset.shaderWarm;if(w&&(window.__warmLog.length===0||window.__warmLog[window.__warmLog.length-1].w!==w))window.__warmLog.push({t:Math.round(performance.now()),w});},50);
   window.__mentorFlightProbe=s=>window.__flightSamples.push({...s,warm:document.querySelector('.home-intro-content')?.dataset.shaderWarm});
  });
  await page.goto('http://127.0.0.1:5173/?tour=1&auto=0&avatar=cartoon',{waitUntil:'domcontentloaded'});
  console.log('页面已开，等待飞行开始…');
  // 等 lecture 阶段（飞行完成）
  await page.waitForFunction(()=>document.querySelector('.tour-home-intro')?.dataset.phase==='lecture'||document.querySelector('.home-intro-content')?.dataset.flightPhase==='lecture',null,{timeout:120000}).catch(()=>console.log('未在120s内到lecture，取当前已采样数据'));
  const data=await page.evaluate(()=>({
   samples:window.__flightSamples||[],
   warmLog:window.__warmLog||[],
   phase:document.querySelector('.tour-home-intro')?.dataset.phase,
   readiness:document.querySelector('.home-intro-content')?.dataset.arrivalReadiness,
  }));
  fs.writeFileSync('scripts/_flight_pause_samples.json',JSON.stringify(data,null,1));
  console.log('采样数',data.samples.length,'末phase',data.phase,'errors',errors.length);
  if(errors.length)console.log('errors:',errors.slice(0,5));
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
