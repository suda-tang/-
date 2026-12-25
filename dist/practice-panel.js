import {validatePracticePlan} from './practice-plan.js'

import {mountPracticeFingering} from './practice-fingering.js?v=studio30';

import {practiceAdvice} from './practice-session.js';

import {mountPracticePlan} from './practice-plan-ui.js';

const KEY='piano-follow-history-v1';

export function mountPracticePanel(root){

 const css=document.createElement('link');css.rel='stylesheet';css.href='/practice-panel.css?v=studio30';document.head.append(css);

 root.classList.add('follow-practice');root.id='rehearse26';

 const section=document.createElement('div');section.className='follow-content';

 section.innerHTML=`

 <label class="follow-instrument">练习乐器<select name="instrument" aria-label="练习乐器"></select></label>

 <div class="follow-range"><label>起始小节<input name="from" type="number" step="1" aria-label="练习起始小节"></label><span>—</span><label>结束小节<input name="to" type="number" step="1" aria-label="练习结束小节"></label><button type="button" class="small-button" data-action="range">应用选段</button></div>

 <div class="follow-tools"><button type="button" class="text-button" data-action="whole">整曲</button><button type="button" class="text-button" data-action="slower">减速 10 BPM</button><button type="button" class="text-button" data-action="focus">定位起点</button></div>

 <p class="follow-error" role="alert" hidden></p><div class="follow-progress"><span></span><progress max="100" value="0" aria-label="本段跟弹进度"></progress></div>

 <div class="follow-live"></div><div class="follow-review"><p class="follow-advice"></p><div class="follow-measures"></div><button type="button" class="text-button" data-action="advice">请教练习方法</button></div>

 <details class="follow-history"><summary>最近练习 <span></span></summary><div></div></details>

`;

 const grid=root.querySelector('.control-grid'),actions=root.querySelector('.practice-actions');

 root.append(section);section.querySelector('.follow-progress').after(grid,actions);

 const $=s=>section.querySelector(s);let state=null,history=[];

 try{const saved=JSON.parse(localStorage.getItem(KEY)||'[]');if(Array.isArray(saved))history=saved.filter(x=>x&&typeof x.version==='string'&&Number.isFinite(x.at)).slice(0,60);}catch{}

 function request(action,extra={}){let result;document.dispatchEvent(new CustomEvent('practice-command',{detail:{action,...extra,resolve:r=>result=r}}));if(result?.error){$('.follow-error').textContent=result.error;$('.follow-error').hidden=false;}else $('.follow-error').hidden=true;return result;}

 const endpoints=['from','to'].map((name,i)=>{

 const field=section.querySelector('[name='+name+']'),label=field.closest('label'),slider=document.createElement('input')

 slider.type='range';slider.className='measure-slider';slider.setAttribute('aria-label',i?'结束小节':'起始小节')

 label.append(slider)

 slider.oninput=()=>{field.value=slider.value;syncHandles(i)}

 field.addEventListener('change',()=>syncHandles(i))

 return {slider,field}

 })

 function syncHandles(i=-1){

 const [a,b]=endpoints

 if(i!==-1){

  const f=endpoints[i].field

  f.value=String(Math.max(+f.min,Math.min(+f.max,Math.round(Number(f.value)||+f.min))))

 }

 if(i!==-1&&+a.field.value>+b.field.value)endpoints[1-i].field.value=endpoints[i].field.value

 for(const {field,slider} of endpoints){

 slider.min=field.min||1;slider.max=field.max||1;slider.disabled=field.disabled;slider.value=field.value

 slider.style.setProperty('--range-fill',100*(+slider.value-slider.min)/Math.max(1,slider.max-slider.min)+'%')

 }

 }

 const fingeringHost=document.createElement('div');$('.follow-range').before(fingeringHost);mountPracticeFingering(fingeringHost);

 const rangeGroup=document.createElement('details'),audioGroup=document.createElement('details')

 rangeGroup.className='practice-group';audioGroup.className='practice-group'

 rangeGroup.innerHTML='<summary>选段练习</summary>';audioGroup.innerHTML='<summary>拾音设置</summary>'

 const rangeRow=$('.follow-range'),toolsRow=$('.follow-tools')

 rangeRow.before(rangeGroup);rangeGroup.append(rangeRow,toolsRow);grid.before(audioGroup);audioGroup.append(grid)

 const wrap=document.createElement('div')

 wrap.className='measure-pair'

 for(const {field} of endpoints)wrap.append(field.closest('label'))

 rangeRow.querySelector('span')?.remove();rangeRow.prepend(wrap)

 const progress=$('.follow-progress'),historyBox=$('.follow-history')

 const icons=['M5 8h13l-3-3m4 11H6l3 3M4 8v5m16-2v5','M3 6h18v12H3zM9 12v6m6-6v6M7 6v5m6-5v5m5-5v5','M9 6a3 3 0 016 0v5a3 3 0 01-6 0zM5 11a7 7 0 0014 0m-7 7v3','M4 12a8 8 0 118 8M4 6v6h5m3-5v5l4 2']

 const extra=document.createElement('details')

 extra.innerHTML='<summary>乐器和指法</summary>'

 extra.append($('.follow-instrument'),fingeringHost)

 const solo=[rangeGroup,extra,audioGroup,historyBox]

 for(const [i,g] of solo.entries()){

  g.classList.add('drawer')

  const summary=g.querySelector('summary')

  summary.insertAdjacentHTML('afterbegin','<svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+icons[i]+'"/></svg>')

  g.addEventListener('toggle',()=>{if(g.open)for(const other of solo)if(other!==g)other.open=false})

 }

 const main=document.createElement('div');main.className='take'

 main.append(progress,actions)

 section.prepend(main,$('.follow-error'),$('.follow-live'),rangeGroup,extra,audioGroup)

 let prev=''

 function notify(text){document.dispatchEvent(new CustomEvent('practice-notice',{detail:text}))}

 const planHost=document.createElement('div');$('.follow-history').before(planHost);const planUI=mountPracticePlan(planHost,{state:()=>state||{version:'',measures:[]},request});

 const coach=installCoach(planHost,()=>state,request)

 function historyView(){

  const rows=history.filter(x=>x.version===state?.version).slice(0,5),box=$('.follow-history>div');box.replaceChildren();$('.follow-history summary span').textContent=rows.length?`${rows.length}`:'';

  if(!rows.length){box.textContent='本曲暂无练习记录。记录只保存在此浏览器。';return;}

  for(const row of rows){const p=document.createElement('p');p.textContent=`${new Date(row.at).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'})}  ${row.range?`${row.range.start}–${row.range.end} 小节`:'整曲'}  ${row.bpm} BPM  ${row.evidence.observations} 条记录${row.complete?'  完成':'  未完成'}`;box.append(p);}

 }

 function render(next){

  if(!next)return;const changed=next.version!==state?.version,rangeChanged=JSON.stringify(next.range)!==JSON.stringify(state?.range);state=next;

  const measures=next.measures||[],ready=measures.length>0;

  const select=$('[name=instrument]'),parts=next.instruments||[];const signature=JSON.stringify(parts);if(select.dataset.parts!==signature){select.replaceChildren(...parts.map(part=>{const option=document.createElement('option');option.value=part.id;option.textContent=part.name;return option;}));select.dataset.parts=signature;}select.value=next.instrument||'';select.disabled=!ready||next.running||next.starting;

  for(const input of section.querySelectorAll('input[type=number]')){input.min=String(measures[0]??1);input.max=String(measures.at(-1)??1);input.disabled=!ready||next.running||next.starting;}

  if(changed||rangeChanged||!$('[name=from]').value){$('[name=from]').value=next.range?.start??measures[0]??'';$('[name=to]').value=next.range?.end??measures.at(-1)??'';}

  syncHandles();for(const button of section.querySelectorAll('button')){if(button.closest('.practice-actions,.practice-fingering,.follow-plan,.coach-notebook'))continue;button.disabled=!ready||next.running||next.starting;}

  $('[data-action=advice]').disabled=!ready||next.running||next.starting;

  const key=!ready?'':next.starting?'starting':next.running?'running':next.complete?'done':next.finishing?'finishing':''

  if(key!==prev&&key==='starting')notify('正在准备麦克风，请允许拾音')

  if(key!==prev&&key==='done')notify('这一段已练完，可以查看练习记录')

  prev=key

  if(changed)for(const g of solo)g.open=false

  $('.follow-progress span').textContent=ready?`${next.range?`第 ${next.range.start}–${next.range.end} 小节`:'整曲'}  ${next.bpm} BPM  ${next.done} / ${next.total} 组`:'尚未选择曲谱';$('.follow-progress progress').value=next.total?Math.min(100,next.done/next.total*100):0;

  root.querySelector('#start-button').textContent=next.starting?'正在开启…':next.complete?'再练一遍':next.done&&!next.demo?'继续练习':'开始练习';root.querySelector('#reset-button').textContent=next.range?'回到起点':'从头练习';

  const ev=next.evidence;$('.follow-live').textContent=ev?`本次 ${ev.observations} 条匹配记录  ${ev.measures.filter(m=>m.wrong+m.missed+m.extra>0).length} 个小节待核对`:'';

  $('.follow-advice').textContent=ev?practiceAdvice(ev,next.bpm):'';const box=$('.follow-measures');box.replaceChildren();

  for(const number of ev?.reviewMeasures.slice(0,4)||[]){const m=ev.measures.find(x=>x.measure===number),button=document.createElement('button');button.type='button';button.className='small-button';button.textContent=`第 ${number} 小节  ${m.wrong+m.missed+m.extra} 条差异`;button.disabled=next.running||next.starting;button.onclick=()=>{request('range',{start:number,end:number});request('focus');};box.append(button);}

  if(ev&&!next.running&&!next.starting&&next.session){const row={id:next.session,version:next.version,at:Date.now(),range:next.range,bpm:next.bpm,complete:next.complete,evidence:ev};history=[row,...history.filter(x=>x.id!==row.id)].slice(0,60);try{localStorage.setItem(KEY,JSON.stringify(history));$('.follow-history').title='记录只保存在此浏览器';}catch{$('.follow-history').title='浏览器存储不可用，本次记录暂存于内存';}}

  historyView();planUI.update(next);coach.sync(next);

 }

 section.addEventListener('click',event=>{const action=event.target.closest('[data-action]')?.dataset.action;if(!action)return;

  if(action==='range')request(action,{start:Number($('[name=from]').value),end:Number($('[name=to]').value)});

  else if(action==='advice'){

   void coach.ask()

  }else request(action);

 });

 $('[name=instrument]').onchange=e=>request('instrument',{id:e.target.value});

 document.addEventListener('practice-state',e=>render(e.detail));request('state');

}

function installCoach(host,read,request){

 const panel=document.createElement('section')

 panel.className='coach-notebook';panel.hidden=true

 panel.innerHTML='<header><strong>陪练笔记</strong><span role="status"></span></header><p></p><div class="coach-lines"></div><button type="button" class="ink-toggle"></button>'

 host.before(panel)

 const copy=panel.querySelector('p'),status=panel.querySelector('span'),lines=panel.querySelector('.coach-lines'),toggle=panel.querySelector('button')

 let id='',entry=null,seq=0,pending=false,frame=0,stamp=''

 const cache=new Map()

 const storage='coach-device-30'

 const link=document.createElement('button'),hint=document.createElement('small')

 link.type='button';link.textContent='同步陪练笔记';panel.after(link,hint)

 link.style.cssText='padding:9px 12px;border-radius:14px;margin:8px 0;max-width:100%;color:#345679;background:#e7eff6'

 hint.style.cssText='display:block;font-size:12px;color:#586674'

 let account=null,lock=false

 try{account=JSON.parse(localStorage.getItem(storage))}catch{}

 const enc=new TextEncoder()

 const base=bytes=>btoa(Array.from(bytes,b=>String.fromCharCode(b)).join(''))

 const bytes=s=>Uint8Array.from(atob(s),a=>a.charCodeAt(0))

 const digest=async s=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode(s))),x=>x.toString(16).padStart(2,'0')).join('')

 async function api(data){

  const res=await fetch('/api/private-notes',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data),signal:AbortSignal.timeout(9000)})

  if(!res.ok)throw Error('笔记服务 '+res.status)

  return res.json()

 }

 async function exchange(){

  if(!account||lock||!id||document.hidden||pending)return

  const user=account,slotId=id,old=entry,s=read()

  const stampKey=storage+':'+user.owner+':'+slotId

  lock=true

  try{

   const version=Number(localStorage.getItem(stampKey)||0)

   const slot=await digest(user.owner+slotId)

   const k=await crypto.subtle.importKey('raw',bytes(user.secret),'AES-GCM',false,['decrypt','encrypt'])

   const iv=crypto.getRandomValues(new Uint8Array(12))

   const packet={owner:user.owner,auth:user.token,slot}

   if(old&&version&&localStorage.getItem(stampKey+':dirty')){

    packet.version=version

    const cipher=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:enc.encode(slot+version)},k,enc.encode(JSON.stringify(old)))

    packet.blob=base(iv)+base(new Uint8Array(cipher))

   }

   const reply=await api(packet)

   if(slotId!==id||user!==account||old!==entry||pending||version!==Number(localStorage.getItem(stampKey)||0))return

   if(reply.blob&&(!old||reply.version>version||packet.blob&&packet.blob!==reply.blob)){

    const raw=bytes(reply.blob)

    const value=JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:raw.slice(0,12),additionalData:enc.encode(slot+reply.version)},k,raw.slice(12))))

    value.plan=validatePracticePlan(value.plan,s)

    if(slotId!==id||user!==account||old!==entry||pending||version!==Number(localStorage.getItem(stampKey)||0))return

    entry=value;cache.set(id,entry);localStorage.setItem(id,JSON.stringify(entry));localStorage.setItem(stampKey,String(reply.version));render()

   }

   if(!reply.blob&&old){

    localStorage.setItem(stampKey,String(version||Date.now()));localStorage.setItem(stampKey+':dirty','1')

    setTimeout(exchange,100);return

   }

   if(reply.blob)localStorage.removeItem(stampKey+':dirty')

   hint.textContent=reply.mirrored?'已连接双机同步':'仅连接到一台服务器'

  }catch{hint.textContent='本机保留，正在等待同步服务'}finally{lock=false}

 }

 function changed(){

  if(!account||!id)return

  const k=storage+':'+account.owner+':'+id

  localStorage.setItem(k,String(Math.max(Date.now(),Number(localStorage.getItem(k)||0)+1)));localStorage.setItem(k+':dirty','1')

  setTimeout(exchange,100)

 }

 link.onclick=async()=>{

  if(!crypto.subtle){hint.textContent='请使用 HTTPS 地址同步';return}

  const d=document.createElement('dialog');d.style.cssText='border:none;border-radius:24px;padding:24px;max-width:min(90vw,410px);color:#23232a'

  d.innerHTML='<h3>同步陪练笔记</h3><p>首次使用可创建配对码。其他设备登录上传空间后，输入同一个配对码。请妥善保存，仅给自己的设备使用。</p><input aria-label="配对码" autocomplete="off" style="width:100%;box-sizing:border-box;padding:10px"><p role="status"></p><footer style="display:flex;flex-wrap:wrap;gap:10px"><button>关闭</button><button>创建配对码</button><button>连接</button></footer>'

  document.body.append(d);d.onclose=()=>d.remove();d.showModal()

  const field=d.querySelector('input'),[close,create,join]=d.querySelectorAll('button')

  field.value=account?.secret||'';close.onclick=()=>d.close()

  if(account){

   field.readOnly=true;create.textContent='复制配对码';create.onclick=()=>{field.select();navigator.clipboard?.writeText(field.value).catch(()=>{})}

   join.textContent='停止同步';join.onclick=()=>{account=null;localStorage.removeItem(storage);hint.textContent='已停止，本机保留笔记';d.close()};return

  }

  create.onclick=()=>{field.value=base(crypto.getRandomValues(new Uint8Array(32)));field.select()}

  join.onclick=async()=>{

   join.disabled=true

   try{

    const secret=field.value.trim()

    if(!/^[A-Za-z0-9+/]{43}=$/.test(secret)||bytes(secret).length!==32)throw Error('请输入完整配对码')

    const owner=await digest(secret)

    await (await import('./upload-auth.js')).requireUploadAccess()

    if(!d.open)return

    const {token}=await api({owner,pair:true})

    if(!token||!d.open)return

    localStorage.setItem(storage,JSON.stringify({secret,owner,token}));account={secret,owner,token}

    d.close();exchange()

   }catch(e){d.querySelector('[role=status]').textContent=e.message}finally{join.disabled=false}

  }

 }

 setInterval(exchange,20000);document.addEventListener('visibilitychange',exchange)

 const again=document.createElement('button');again.type='button';again.textContent='查看分段计划';again.onclick=()=>entry&&propose(entry.plan);panel.append(again)

 const key=s=>s?.version?'piano-coach-v2:'+JSON.stringify([s.version,s.instrument]):''

 function save(){

  cache.set(id,entry)

  try{localStorage.setItem(id,JSON.stringify(entry));status.textContent='本机已保存';if(!pending)changed()}

  catch{status.textContent='存储空间不足，仅本次保留'}

 }

 function draw(){

  frame=0

  const pane=document.querySelector('#notation')

  if(!pane)return

  const selected=[]

  if(entry?.show)for(const [i,step] of entry.plan.steps.entries()){

   selected.push({...step,no:i+1})

   if(step.end!==step.start&&!entry.plan.steps.some(next=>next.start===step.end))selected.push({...step,start:step.end,ending:true,no:i+1})

  }

  const nodes=!selected.length?[]:[...pane.querySelectorAll('.note-event[data-measure]')].filter(e=>e.getClientRects().length)

  const part=read()?.instrument

  const anchors=selected.map(s=>nodes.find(e=>+e.dataset.measure===s.start&&e.dataset.part===part)||nodes.find(e=>+e.dataset.measure===s.start))

  const current=[...pane.querySelectorAll('.coach-ink')]

  if(stamp?.entry===entry&&anchors.length===stamp.anchors.length&&anchors.every((a,i)=>a===stamp.anchors[i])&&current.every(g=>anchors.includes(g.parentElement)))return

  current.forEach(g=>g.remove());stamp={entry,anchors}

  const used=new Set()

  const svg=(name,attrs,parent)=>{const n=document.createElementNS('http://www.w3.org/2000/svg',name);for(const [k,v] of Object.entries(attrs))n.setAttribute(k,v);parent.append(n);return n}

  anchors.forEach((note,i)=>{

   if(!note||used.has(note))return

   used.add(note)

   const head=note.querySelector('.vf-notehead')||note.querySelector('.score-hit')

   if(!head)return

   const rect=head.getBBox(),x=rect.x+rect.width*.5,y=rect.y+rect.height*.5

   const g=svg('g',{class:'coach-ink','pointer-events':'none','aria-hidden':'true',transform:'translate('+x+','+y+') rotate(-7)'},note)

   const s=selected[i],pen='#ab3850'

   svg('path',{d:'M-10 2 C-12 -8 6 -11 10 -4 S4 10 -5 7 Q-12 6 -10 -1 M6 -8 Q12 -15 13 -27',stroke:pen,'stroke-width':1.65,'stroke-linecap':'round',fill:'none'},g)

   const t=svg('text',{x:12,y:-31,fill:pen,stroke:'#fff','stroke-width':3,'paint-order':'stroke','font-size':19,'font-family':'KaiTi, STKaiti, cursive'},g)

   t.textContent=s.ending?'✓ 再听一次':s.no+' '+(/放松|手腕/.test(s.method)?'松手腕':/跳进|大跳/.test(s.method)?'看落点':/低音|撑满/.test(s.method)?'低音留住':/节奏|数拍|拍子|拍点/.test(s.method)?'稳拍':/换气|呼吸|气口/.test(s.method)?'换气':/连奏|连着|连贯/.test(s.method)?'连起来':/轻|弱/.test(s.method)?'轻些':/分手|左手|右手/.test(s.method)?'分手练':'慢练')

   const edge=note.ownerSVGElement?.getBoundingClientRect()

   if(edge&&t.getBoundingClientRect().right>edge.right)t.setAttribute('x','-68')

   if(edge&&t.getBoundingClientRect().top<edge.top)t.setAttribute('y','32')

   const k=t.getBoundingClientRect()

   if(edge&&k.right>edge.right)t.setAttribute('x',String(-t.getComputedTextLength()-8))

  })

 }

 function dirty(){if(!frame)frame=requestAnimationFrame(draw)}

 const pane=document.querySelector('#notation')

 if(pane){

  new MutationObserver(dirty).observe(pane,{subtree:true,childList:true,attributes:true,attributeFilter:['hidden','data-measure']})

  new ResizeObserver(dirty).observe(pane)

 }

 window.addEventListener('resize',dirty)

 function render(){

  panel.hidden=!entry&&!pending

  copy.textContent=entry?.reply||''

  lines.replaceChildren()

  for(const [i,s] of (entry?.plan.steps||[]).entries()){

   const p=document.createElement('p'),label=document.createElement('strong')

   label.textContent=(i+1)+'   第 '+s.start+(s.start===s.end?'':'–'+s.end)+' 小节'

   p.append(label,document.createElement('br'),s.method)

   lines.append(p)

  }

  again.hidden=toggle.hidden=!entry

  toggle.textContent=entry?.show?'隐藏谱面笔记':'显示谱面笔记'

  toggle.setAttribute('aria-pressed',String(!!entry?.show))

  stamp=null;dirty()

  document.dispatchEvent(new CustomEvent('coach-ink30',{detail:entry?.show?entry.plan.steps.map(s=>s.start):[]}))

 }

 toggle.onclick=()=>{if(entry){entry.show=!entry.show;save();render()}}

 function sync(s){

  if(id!==key(s)){

   seq++;pending=false;id=key(s);entry=null

   try{

    const data=cache.get(id)||JSON.parse(localStorage.getItem(id)||'null')

    if(data&&typeof data.reply==='string')entry={...data,plan:validatePracticePlan(data.plan,s)}

   }catch{}

   status.textContent=entry?'本机笔记':'';setTimeout(exchange,300)

   render()

  }

  again.disabled=!!(s.running||s.starting||pending)

  const btn=host.closest('.follow-content').querySelector('[data-action=advice]')

  btn.textContent=pending?'正在看谱…':'请教练习方法'

  btn.disabled=pending||!s.measures?.length||s.running||s.starting

 }

 function propose(plan){

  document.dispatchEvent(new CustomEvent('practice-plan-proposed',{detail:{plan}}))

  panel.scrollIntoView({block:'nearest',behavior:matchMedia('(prefers-reduced-motion:reduce)').matches?'instant':'smooth'})

 }

 function lesson(s){

  const notes=request('fingering-context')?.score?.events||[]

  const numbers=s.measures.filter(n=>!s.range||n>=s.range.start&&n<=s.range.end)

  const review=s.evidence?.reviewMeasures?.find(n=>numbers.includes(n))

  const start=review??numbers[0],end=numbers[Math.min(numbers.length-1,numbers.indexOf(start)+1)]

  const slice=notes.filter(e=>+e.measure>=start&&+e.measure<=end).slice(0,32)

  const pitches=slice.map(e=>e.notes.filter(n=>!n.percussion&&(!s.instrument||String(n.part||'__unassigned')===s.instrument)).map(n=>n.midi)).filter(a=>a.length)

  const jump=pitches.findIndex((a,i)=>i&&Math.abs(a[0]-pitches[i-1][0])>=7)

  const bpm=Math.min(240,Math.max(30,5*Math.round((s.bpm||80)*.15)))

  const label=start===end?'第 '+start+' 小节':'第 '+start+' 到 '+end+' 小节'

  const focus=jump>0?'这里有个大跳，眼睛先找到下一个音，再让手跟过去。':pitches.some(p=>p.length>1)?'先挑最上面那条旋律，轻轻唱一遍，再把下面的音加回来。':'咱们先离开乐器，边打拍子边哼这句。你听，哪一个音最想往前赶？'

  const reply='我们先试试'+label+'。'+focus+' 先用 '+bpm+' 的速度走一遍，别急着加速。'

  const method=jump>0?'把跳进前后的两个音单独拿出来，先看落点，接着连回原句。':'跟着拍子把这句唱出来，再在乐器上接一遍。最后一个音别急着放掉。'

  return {reply,pitches:slice.map(e=>[e.measure,e.beat,e.notes.filter(n=>!n.percussion&&(!s.instrument||String(n.part||'__unassigned')===s.instrument)).map(n=>[n.midi,n.duration,n.staff])]),plan:{scoreVersion:s.version,goal:'把这一句连贯地演奏出来',steps:[{start,end,bpm,rounds:2,method,criterion:'不靠停顿找下一个音，最后一拍也能稳稳落下。'}]}}

 }

 async function ask(){

  const s=read()

  if(!id||pending||!s?.measures?.length||s.running||s.starting)return

  const token=++seq,local=lesson(s)

  entry={reply:local.reply,show:true,plan:local.plan}

  pending=true;sync(s);render();save();status.textContent='先试这句，正在细看谱面'

  panel.scrollIntoView({block:'nearest'})

  let result,plan=local.plan

  try{

   const ai=await import('./workspace-ai.js?v=studio33')

   if(token!==seq)return

   result=await ai.coachReply(s,local.plan.steps[0],local.pitches)

   if(token!==seq)return

   const action=result.actions?.find(a=>a.type==='practice_plan')

   if(action){

    const proposed=validatePracticePlan(action.value,s)

    if(proposed.steps.every(x=>s.measures.includes(x.start)&&s.measures.includes(x.end)&&(!s.range||x.start>=s.range.start&&x.end<=s.range.end)))plan=proposed

   }

  }catch{}

  if(token!==seq)return

  pending=false

  const reply=String(result?.reply||'').trim().replace(/\*\*/g,'')

  if(reply&&plan===local.plan){

   const parts=reply.split(/(?<=[。！？])/).map(x=>x.trim()).filter(Boolean)

   const method=parts.find(x=>x.length>=17&&!/^(好[，,]|我们先来|咱们先来)/.test(x)&&/弹|唱|奏|听|拍|手|呼吸|气息/.test(x))||reply

   const criterion=parts.find(x=>x!==method&&/检查|听|能不能|有没有|是否/.test(x))||'再试一遍，听听刚才那句能不能连贯地走完。'

   plan={...plan,steps:[{...plan.steps[0],method:method.slice(0,390),criterion:criterion.slice(0,390)}]}

  }

  entry={reply:reply||local.reply,plan,show:entry.show}

  sync(read());render();save()

  if(!reply)status.textContent='本地读谱建议'+(status.textContent==='本机已保存'?'，已保存':'，仅本次保留')

  if(rootVisible()&&!read().running&&!read().starting)propose(plan)

 }

 function rootVisible(){return panel.getClientRects().length>0}

 return {sync,ask,restore(){if(entry)propose(entry.plan)}}

}

