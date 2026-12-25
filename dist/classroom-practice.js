// 2026-12-13 课堂练习层：让"唱、奏、动、创"在主课堂里真实发生，而不只是老师说一句"请同学们唱一唱"。
// 依据 458 节真实中小学音乐教案：表现类环节出现率 52%-92%，平均 7-8 分钟，主力手法是
// 拍击（拍手/拍腿/跺脚/捻指）、接龙、模唱/接唱/默唱、分层声势、节奏创编。
// 该组件不依赖外部库，样式自注入，挂在 body 上避免课堂 sheet 重建时被清掉。
const STYLE_ID='classroom-practice-style';
const CSS=`
.cp-layer{position:fixed;inset:0;z-index:2147483000;display:flex;align-items:center;justify-content:center;background:#2a1f1a55;backdrop-filter:blur(3px);padding:16px}
.cp-layer[hidden]{display:none}
.cp-card{width:min(940px,100%);max-height:92vh;overflow:auto;background:#fffcf6;border-radius:22px;box-shadow:0 24px 80px #2a1f1a55;padding:22px clamp(16px,3vw,32px) 20px;color:#4a3730;font-family:inherit}
.cp-head{display:flex;align-items:flex-start;gap:12px}
.cp-head h4{margin:0;font-size:clamp(19px,2.4vw,24px);line-height:1.3;flex:1}
.cp-close{border:0;background:#944f4314;color:#7c4438;width:34px;height:34px;border-radius:50%;font-size:18px;cursor:pointer;flex:none}
.cp-prompt{margin:10px 0 18px;font-size:14px;line-height:1.7;color:#7a6257}
.cp-stage{display:grid;gap:16px;margin-bottom:18px}
.cp-row{display:grid;gap:7px}
.cp-row-label{font-size:12.5px;color:#8a7165;letter-spacing:.03em;font-weight:600}
.cp-bars{display:flex;gap:0;overflow-x:auto;padding:2px 0 6px}
.cp-bar{display:flex;gap:5px;padding:0 12px 14px;border-right:2px solid #e6d8ca;flex:none;position:relative}
.cp-bar-no{position:absolute;left:0;right:0;bottom:-2px;text-align:center;font-size:11px;color:#a08b7a;letter-spacing:.02em}
.cp-bar:first-child{padding-left:0}
.cp-bar:last-child{border-right:0;padding-right:0}
.cp-beat{width:clamp(38px,4.2vw,50px);height:clamp(48px,6vw,60px);border-radius:12px;background:#f4ebe2;display:flex;align-items:center;justify-content:center;border:0;padding:0;transition:transform .07s,background .07s;user-select:none;position:relative}
.cp-beat i{display:block;width:clamp(12px,1.5vw,15px);height:clamp(12px,1.5vw,15px);border-radius:50%;background:#b99a86;transition:transform .07s,background .07s}
.cp-beat.is-rest{background:#faf4ec}
.cp-beat.is-rest i{background:transparent;border:1.6px solid #d9c5b3;width:calc(clamp(12px,1.5vw,15px) - 3px);height:calc(clamp(12px,1.5vw,15px) - 3px)}
.cp-beat.is-on{background:#944f43;transform:translateY(-2px)}
.cp-beat.is-on i{background:#fff;transform:scale(1.25)}
.cp-beat.is-rest.is-on i{background:transparent;border-color:#fff}
.cp-beat.is-editable{cursor:pointer}
.cp-beat.is-editable:hover{background:#eadccd}
.cp-beat.is-editable::after{content:'';position:absolute;inset:auto 6px 5px;height:2px;border-radius:2px;background:#944f4322}
.cp-lines{display:grid;gap:8px}
.cp-line{padding:11px 15px;border-radius:12px;background:#f7f0e8;font-size:clamp(15px,1.9vw,18px);line-height:1.6;transition:background .12s,color .12s}
.cp-line.is-on{background:#944f43;color:#fff}
.cp-ctrl{display:flex;gap:12px;align-items:center;flex-wrap:wrap;border-top:1px solid #944f431a;padding-top:16px}
.cp-ctrl button{border:1px solid #944f4333;background:#fff;color:#824338;border-radius:12px;padding:10px 18px;font:inherit;cursor:pointer;white-space:nowrap}
.cp-ctrl button[data-cp=play]{background:#944f43;color:#fff;border-color:#944f43;min-width:96px}
.cp-ctrl button:disabled{opacity:.4;cursor:default}
.cp-tempo{display:flex;align-items:center;gap:8px;font-size:13px;color:#7a6257;white-space:nowrap}
.cp-tempo input{width:110px;accent-color:#944f43}
.cp-tempo output{min-width:56px;white-space:nowrap;font-variant-numeric:tabular-nums}
.cp-hint{font-size:12px;color:#9b8275;margin-left:auto}
.cp-tip{margin-top:14px;font-size:13px;line-height:1.7;color:#7a6257;background:#944f430d;border-radius:12px;padding:12px 14px}
.cp-tip[hidden]{display:none}
@media(max-width:560px){.cp-card{padding:16px 14px}.cp-bar{padding:0 8px}.cp-beat{width:32px;height:42px}.cp-hint{width:100%;margin-left:0}.cp-tempo input{width:88px}}
@media(prefers-reduced-motion:reduce){.cp-beat{transition:none}}
`;

function ensureStyle(){
 if(document.getElementById(STYLE_ID))return;
 const style=document.createElement('style');
 style.id=STYLE_ID;style.textContent=CSS;
 document.head.append(style);
}

// 把节奏型字符串解析成小节数组。
// 支持：X/x 拍、- 空/延音、0 休止、| 小节线、空格 分隔。
function parseBars(text){
 const raw=String(text||'X X X X').replace(/[｜丨]/g,'|').replace(/[—–]/g,'-');
 const explicit=raw.includes('|');
 const flat=[];const breaks=new Set();let pending=false;
 for(const ch of raw){
  if(ch==='|'){pending=true;continue}
  if(/\s/.test(ch))continue;
  if(pending&&flat.length){breaks.add(flat.length);pending=false}
  flat.push({rest:ch==='-'||ch==='0'});
 }
 if(!flat.length)return [[{rest:false},{rest:false},{rest:false},{rest:false}]];
 // 没有显式小节线时，按 4 拍一小节切分，符合 4/4 阅读习惯。
 if(!explicit){
  const out=[];
  for(let i=0;i<flat.length;i+=4)out.push(flat.slice(i,i+4));
  return out;
 }
 const bars=[];let cur=[];
 flat.forEach((b,i)=>{
  if(breaks.has(i)){bars.push(cur);cur=[]}
  cur.push(b);
 });
 if(cur.length)bars.push(cur);
 return bars.length?bars:[[{rest:false},{rest:false},{rest:false},{rest:false}]];
}

let singleton=null;

export function mountPracticeLayer(){
 if(singleton)return singleton;
 ensureStyle();
 const layer=document.createElement('div');
 layer.className='cp-layer';layer.hidden=true;
 layer.innerHTML=`<div class="cp-card" role="dialog" aria-modal="true" aria-labelledby="cp-title">
  <div class="cp-head"><h4 id="cp-title"></h4><button type="button" class="cp-close" aria-label="关闭练习">×</button></div>
  <p class="cp-prompt"></p>
  <div class="cp-stage"></div>
  <div class="cp-ctrl">
   <button type="button" data-cp="play">开始</button>
   <label class="cp-tempo">速度 <input type="range" min="40" max="160" step="4" value="80"><output></output></label>
   <button type="button" data-cp="done">完成</button>
   <span class="cp-hint"></span>
  </div>
  <div class="cp-tip" hidden></div>
 </div>`;
 document.body.append(layer);

 const card=layer.querySelector('.cp-card');
 const titleEl=layer.querySelector('#cp-title');
 const promptEl=layer.querySelector('.cp-prompt');
 const stageEl=layer.querySelector('.cp-stage');
 const playBtn=layer.querySelector('[data-cp=play]');
 const doneBtn=layer.querySelector('[data-cp=done]');
 const tempo=layer.querySelector('.cp-tempo input');
 const tempoOut=layer.querySelector('.cp-tempo output');
 const hintEl=layer.querySelector('.cp-hint');
 const tipEl=layer.querySelector('.cp-tip');

 let ctx=null,playing=false,timerId=null,rafId=null,startAt=0,state=null,resolveRun=null;

 const stopClock=()=>{
  playing=false;
  clearInterval(timerId);timerId=null;
  cancelAnimationFrame(rafId);rafId=null;
  playBtn.textContent='开始';
  card.querySelectorAll('.cp-beat.is-on,.cp-line.is-on').forEach(n=>n.classList.remove('is-on'));
 };

 const click=at=>{
  if(!ctx)return;
  const osc=ctx.createOscillator(),gain=ctx.createGain();
  osc.type='square';
  osc.frequency.value=at%4===0?1180:820;
  gain.gain.setValueAtTime(.0001,at);
  gain.gain.exponentialRampToValueAtTime(.09,at+.004);
  gain.gain.exponentialRampToValueAtTime(.0001,at+.05);
  osc.connect(gain).connect(ctx.destination);
  osc.start(at);osc.stop(at+.06);
 };

 const paint=idx=>{
  const nodes=state?.beatNodes||[];
  nodes.forEach(n=>n.classList.toggle('is-on',Number(n.dataset.beat)===idx));
  const lines=state?.lineNodes||[];
  if(lines.length){
   const total=state.totalBeats||lines.length;
   const line=Math.min(lines.length-1,Math.floor(idx/Math.max(1,total/lines.length)));
   lines.forEach((n,i)=>n.classList.toggle('is-on',i===line));
  }
 };

 const start=()=>{
  if(!state)return;
  try{ctx=ctx||new (window.AudioContext||window.webkitAudioContext)()}catch(e){hintEl.textContent='此浏览器不支持节拍声，请看格子跟拍'}
  playing=true;
  playBtn.textContent='暂停';
  const spb=60/Math.max(40,Number(tempo.value)||80);
  startAt=(ctx?.currentTime||0)+.12;
  let next=startAt;
  const total=state.totalBeats;
  if(ctx){
   const schedule=()=>{
    if(!playing)return;
    while(next<ctx.currentTime+.25){click(next);next+=spb}
    timerId=setInterval(schedule,60);
   };
   schedule();
  }
  const wallStart=Date.now();
  const tick=()=>{
   if(!playing)return;
   const elapsed=ctx?(ctx.currentTime-startAt):((Date.now()-wallStart)/1000);
   const idx=Math.max(0,Math.floor(elapsed/spb));
   if(idx>=total){
    if(state.loop){paint(idx%total);rafId=requestAnimationFrame(tick);return}
    paint(-1);stopClock();hintEl.textContent='练习结束，可以再拍一次';return;
   }
   paint(idx%total);
   rafId=requestAnimationFrame(tick);
  };
  tick();
 };

 // 分小节渲染：每小节一组格子，符合音乐阅读习惯。
 const renderBars=(bars,{editable,label})=>{
  const wrap=document.createElement('div');
  wrap.className='cp-bars';
  const nodes=[];
  let beat=0;
  for(const bar of bars){
   const barEl=document.createElement('div');
   barEl.className='cp-bar';
   for(const b of bar){
    const n=document.createElement('button');
    n.type='button';
    n.className='cp-beat'+(b.rest?' is-rest':'')+(editable?' is-editable':'');
    n.dataset.beat=String(beat);
    n.dataset.on=b.rest?'0':'1';
    n.setAttribute('aria-label',(b.rest?'空拍':'拍')+(beat+1));
    n.append(document.createElement('i'));
    if(editable){
     n.onclick=()=>{
      const on=n.dataset.on!=='1';
      n.dataset.on=on?'1':'0';
      n.classList.toggle('is-rest',!on);
     };
    }
    nodes.push(n);barEl.append(n);beat++;
   }
   // 小节号：学生看谱时靠小节定位，也能对上老师的"从第几小节开始"。
   const no=document.createElement('span');
   no.className='cp-bar-no';
   no.textContent=String(bars.indexOf(bar)+1);
   barEl.append(no);
   wrap.append(barEl);
  }
  const row=document.createElement('div');
  row.className='cp-row';
  if(label)row.append(Object.assign(document.createElement('span'),{className:'cp-row-label',textContent:label}));
  row.append(wrap);
  return {row,nodes,totalBeats:beat};
 };

 const buildRhythm=(action)=>{
  const bars=parseBars(action.pattern||action.rhythm);
  const repeat=Math.max(1,Math.min(8,Number(action.repeats)||1));
  const all=[];
  for(let r=0;r<repeat;r++)all.push(...bars);
  const built=renderBars(all,{editable:action.type==='create-rhythm',label:action.label});
  return {frag:built.row,beatNodes:built.nodes,totalBeats:built.totalBeats};
 };

 const buildLayers=(action)=>{
  const layers=(action.layers||[]).slice(0,6);
  const frag=document.createDocumentFragment();
  const nodes=[];let total=4;
  for(const layer of layers){
   const bars=parseBars(layer.pattern);
   const built=renderBars(bars,{label:layer.name||''});
   total=Math.max(total,built.totalBeats);
   // 多层同步：同一拍的节点共享 data-beat，高亮时一起亮。
   built.nodes.forEach(n=>{nodes.push(n)});
   frag.append(built.row);
  }
  return {frag,beatNodes:nodes,totalBeats:total};
 };

 const buildLines=(action)=>{
  const lines=(action.lines||[]).slice(0,12).map(x=>typeof x==='string'?x:(x.text||x.line||''));
  const box=document.createElement('div');
  box.className='cp-lines';
  const lineNodes=[];
  lines.forEach((text,i)=>{
   const n=document.createElement('div');
   n.className='cp-line';n.textContent=text;
   n.style.cursor='pointer';
   n.title='点这一句，带学生分句跟唱';
   n.onclick=()=>{
    if(playing)stopClock();
    lineNodes.forEach((x,j)=>x.classList.toggle('is-on',i===j));
   };
   box.append(n);lineNodes.push(n);
  });
  return {frag:box,lineNodes,totalBeats:Math.max(4,Number(action.beats)||lines.length*4)};
 };

 const run=action=>new Promise(resolve=>{
  if(resolveRun)close();
  stopClock();
  resolveRun=resolve;
  state={...action,loop:action.loop!==false};
  titleEl.textContent=action.title||'课堂音乐练习';
  promptEl.textContent=action.prompt||'跟着节拍做，做完点"完成"。';
  stageEl.replaceChildren();
  hintEl.textContent='';
  tipEl.hidden=!action.tip;
  tipEl.textContent=action.tip||'';
  tempo.value=Math.max(40,Math.min(160,Number(action.bpm)||80));
  tempoOut.textContent=tempo.value+' BPM';
  const type=action.type||'rhythm-clap';
  let built;
  if(type==='body-percussion'||(Array.isArray(action.layers)&&action.layers.length>1))built=buildLayers(action);
  else if(type==='sing-along'||(Array.isArray(action.lines)&&action.lines.length))built=buildLines(action);
  else built=buildRhythm(action);
  if(built.frag)stageEl.append(built.frag);
  else stageEl.append(built.row);
  state.beatNodes=built.beatNodes||[];
  state.lineNodes=built.lineNodes||[];
  state.totalBeats=built.totalBeats||4;
  playBtn.disabled=false;
  doneBtn.disabled=false;
  layer.hidden=false;
  setTimeout(()=>playBtn.focus(),30);
});

 const collectPattern=()=>{
  if(Array.isArray(state?.layers)&&state.layers.length>1)
   return state.layers.map(l=>l.pattern).join(' / ');
  const nodes=[...stageEl.querySelectorAll('.cp-beat')];
  if(!nodes.length)return '';
  const bars=[];
  let cur='';
  nodes.forEach((n,i)=>{
   const beat=Number(n.dataset.beat);
   if(i&&beat===0)bars.push(cur);
   cur+=n.dataset.on==='1'?'X':'-';
  });
  if(cur)bars.push(cur);
  return bars.join(' | ');
 };

 const close=()=>{
  stopClock();
  layer.hidden=true;
  const result=state?{done:true,type:state.type,pattern:collectPattern()}:{done:false};
  const r=resolveRun;resolveRun=null;state=null;
  r?.(result);
  // 兜底：动作执行链是 await practice(...) 的，如果调用方没有等待完成按钮
  // （例如 AI 一次性批量执行、或页面被切走），这里补发一个事件，
  // 让外部至少知道练习层已经关闭，不会永远挂住。
  // 用 queueMicrotask 推后一拍，避免 run() 的 Promise 执行器里同步触发时
  // 监听器还没注册（调用方先 run 后 addEventListener 的常见写法）。
  queueMicrotask(()=>{
   try{document.dispatchEvent(new CustomEvent('practice-layer-close',{detail:result}))}catch{}
  });
 };

 playBtn.onclick=()=>{if(playing){stopClock();return}start()};
 doneBtn.onclick=()=>close();
 layer.querySelector('.cp-close').onclick=()=>close();
 tempo.oninput=()=>{
  tempoOut.textContent=tempo.value+' BPM';
  if(playing){stopClock();start()}
 };
 layer.addEventListener('click',event=>{if(event.target===layer)close()});
 const onKey=event=>{
  if(layer.hidden)return;
  if(event.key==='Escape'){event.preventDefault();close()}
 };
 document.addEventListener('keydown',onKey);

 singleton={
  node:layer,
  run,
  stop:()=>{if(!layer.hidden)close()},
  dispose(){if(resolveRun)close();stopClock();document.removeEventListener('keydown',onKey);layer.remove();singleton=null},
  get visible(){return !layer.hidden}
 };
 return singleton;
}
