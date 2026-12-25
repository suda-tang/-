import {applyLibraryPerspective} from './library-perspective.js';

import {afterWorkspace} from './background-work.js';

import {updateRangeFill} from './range-fill.js';

import {mountPracticePanel} from './practice-panel.js?v=studio33';

window.reportStartupActivity?.({id:'workspace',label:'整理曲库、演奏、改编和任务面板'});

// Navigation owns grouping; the existing controls keep their ids and handlers.

// The 3D classroom is not a startup dependency of the music workspace.

const $=selector=>document.querySelector(selector);

const glass=document.querySelector('link[href="/glass.css"]');

document.body.classList.add('studio');

const aside=$('.setup'),nav=document.querySelector('.workspace-nav[data-home-navigation]')||document.querySelector('.workspace-nav')||document.createElement('nav');nav.className='workspace-nav';nav.setAttribute('aria-label','工作区');

for(const duplicate of document.querySelectorAll('.workspace-nav'))if(duplicate!==nav){for(const button of duplicate.querySelectorAll('[data-panel]')){if(!nav.querySelector(`[data-panel="${button.dataset.panel}"]`))nav.append(button);}duplicate.remove();}

const pages={};

for(const [id,label] of [['library','曲库'],['play','演奏'],['classroom','课堂'],['tasks','任务']]){

 const page=document.getElementById('workspace-'+id)||document.createElement('div');page.className='workspace-panel';page.id='workspace-'+id;page.hidden=id!=='library';if(!page.isConnected)aside.append(page);pages[id]=page;

 for(const duplicate of [...nav.querySelectorAll(`[data-panel="${id}"]`)].slice(1))duplicate.remove();

 const button=nav.querySelector(`[data-panel="${id}"]`)||document.createElement('button');button.disabled=false;button.textContent=label;button.dataset.panel=id;button.setAttribute('aria-controls',page.id);button.setAttribute('aria-pressed',String(id==='library'));button.onclick=()=>select(id);nav.append(button);

}

if(!nav.closest('.ai-navigation-dock'))$('.top').after(nav);

const lens=nav.querySelector('.nav-lens')||document.createElement('span');lens.className='nav-lens';lens.setAttribute('aria-hidden','true');nav.prepend(lens);

const stage=aside.querySelector('.workspace-stage')||document.createElement('div');stage.className='workspace-stage';if(stage.parentElement!==aside)aside.append(stage);Object.values(pages).forEach(page=>{if(page.parentElement!==stage)stage.append(page);});

const reduceMotion=matchMedia('(prefers-reduced-motion: reduce)');

const ids=Object.keys(pages);let currentPanel='library',position=0,frame=0,moving=false,heights=[],drag=null,suppressClick=false,stageWidth=0,navGeometry=[],activeStart=0,activeEnd=0,heightFrom=0,heightTo=0,heightPathStart=0,heightPathEnd=0;

function measureNav(){navGeometry=[...nav.querySelectorAll('button')].map(button=>({left:button.offsetLeft,width:button.offsetWidth}));}

function positionLens(){

 if(navGeometry.length!==ids.length)measureNav();const a=Math.floor(position),b=Math.min(ids.length-1,a+1),fraction=position-a;

 const left=navGeometry[a].left+(navGeometry[b].left-navGeometry[a].left)*fraction-5;

 lens.style.width=(navGeometry[a].width+(navGeometry[b].width-navGeometry[a].width)*fraction)+'px';

 lens.style.transform=`translateX(${left}px)`;

}

let shellFrom=0,shellTo=0,shellCaptured=null,shellLocked=false,shellFrame=0;

function finishShell(from){

 releaseShell();const to=aside.getBoundingClientRect().height;

 if(reduceMotion.matches||document.documentElement.classList.contains('booting')||Math.abs(to-from)<1)return;

 aside.style.setProperty('transition','none','important');aside.style.setProperty('max-height','none','important');aside.style.setProperty('height',from+'px','important');

 let last=performance.now(),elapsed=0;function step(now){elapsed+=Math.min(32,now-last);last=now;const t=Math.min(1,elapsed/320),ease=t*t*(3-2*t);aside.style.setProperty('height',(from+(to-from)*ease)+'px','important');if(t<1)shellFrame=requestAnimationFrame(step);else{shellFrame=0;releaseShell();}}shellFrame=requestAnimationFrame(step);

}

function releaseShell(){cancelAnimationFrame(shellFrame);shellFrame=0;aside.style.removeProperty('height');aside.style.removeProperty('max-height');aside.style.removeProperty('transition');shellLocked=false;}

function prepare(target=position){

 if(moving&&target>=activeStart&&target<=activeEnd&&drag)return;const initialHeight=stage.getBoundingClientRect().height;sizeMotion?.cancel();moving=true;stage.style.height=initialHeight+'px';stage.classList.add('is-moving');stageWidth=stage.clientWidth+(parseFloat(getComputedStyle(stage).getPropertyValue('--workspace-page-gap'))||24);measureNav();heightFrom=initialHeight;heightPathStart=position;heightPathEnd=target;

 activeStart=Math.max(0,Math.floor(Math.min(position,target)));activeEnd=Math.min(ids.length-1,Math.ceil(Math.max(position,target)));

 ids.forEach((id,index)=>{const page=pages[id],active=index>=activeStart&&index<=activeEnd;page.hidden=!active;page.inert=true;if(active)page.style.transform=`translate3d(${(index-position)*stageWidth}px,0,0)`;});

 heights=ids.map((id,index)=>index>=activeStart&&index<=activeEnd?pages[id].getBoundingClientRect().height:0);

 heightTo=pages[ids[Math.round(target)]]?.getBoundingClientRect().height||initialHeight;

 // Measure the destination in its real flow, including margins and height caps.

 const shellHeight=shellCaptured??aside.getBoundingClientRect().height;shellCaptured=null;

 releaseShell();aside.style.setProperty('transition','none','important');

 stage.classList.remove('is-moving');stage.style.height='';

 ids.forEach((id,index)=>{pages[id].hidden=index!==Math.round(target);});

 shellFrom=shellHeight;shellTo=aside.getBoundingClientRect().height;

 stage.classList.add('is-moving');stage.style.height=initialHeight+'px';

 ids.forEach((id,index)=>{pages[id].hidden=index<activeStart||index>activeEnd;});

 aside.style.setProperty('max-height','none','important');aside.style.setProperty('height',shellFrom+'px','important');shellLocked=true;

}

function paint(value){

 position=Math.max(0,Math.min(ids.length-1,value));positionLens();

 if(!moving)return;

 const distance=heightPathEnd-heightPathStart,progress=Math.max(0,Math.min(1,distance?(position-heightPathStart)/distance:1));

 stage.style.height=(heightFrom+(heightTo-heightFrom)*progress)+'px';

 if(shellLocked)aside.style.setProperty('height',(shellFrom+(shellTo-shellFrom)*progress)+'px','important');

 for(let index=activeStart;index<=activeEnd;index++)pages[ids[index]].style.transform=`translate3d(${(index-position)*stageWidth}px,0,0)`;

}

let sizeMotion=null;

function settle(){

 const previousShell=aside.getBoundingClientRect().height;sizeMotion?.cancel();

 moving=false;stage.classList.remove('is-moving');stage.style.height='';

 releaseShell();shellCaptured=null;

 ids.forEach(id=>{const page=pages[id];page.hidden=id!==currentPanel;page.inert=id!==currentPanel;page.style.transform='';});

 finishShell(previousShell);

 positionLens();

 if(currentPanel==='library')requestAnimationFrame(()=>{applyLibraryPerspective(list,true);requestAnimationFrame(()=>applyLibraryPerspective(list,true))})

 document.dispatchEvent(new CustomEvent('workspace-panel-changed',{detail:{id:currentPanel}}));

}

function select(id){

 if((currentPanel==='classroom')!==(id==='classroom')){

  const trigger=nav.querySelector('[data-panel="classroom"]').getBoundingClientRect(),rect=aside.getBoundingClientRect()

  const x=Math.max(0,Math.min(rect.width,trigger.left+trigger.width/2-rect.left))

  aside.style.setProperty('--campus-origin',x+'px')

  aside.classList.toggle('campus-hue',id==='classroom')

 }

 shellCaptured=aside.getBoundingClientRect().height;

 aside.style.setProperty('transition','none','important');

 cancelAnimationFrame(frame);frame=0;currentPanel=id;

 for(const button of nav.querySelectorAll('button'))button.setAttribute('aria-pressed',String(button.dataset.panel===id));

 document.body.dataset.workspace=id;

 const target=ids.indexOf(id),from=position;

 if(document.documentElement.classList.contains('booting')||reduceMotion.matches||Math.abs(target-from)<.001){position=target;settle();return;}

 prepare(target);paint(from);

 let last=performance.now(),elapsed=0;const duration=460+Math.min(120,Math.abs(target-from)*50);

 function step(now){elapsed+=Math.min(32,Math.max(0,now-last));last=now;const t=Math.min(1,elapsed/duration),eased=t*t*(3-2*t);paint(from+(target-from)*eased);if(t<1)frame=requestAnimationFrame(step);else{frame=0;settle();}}

 frame=requestAnimationFrame(step);

}

let navResizeFrame=0;new ResizeObserver(()=>{cancelAnimationFrame(navResizeFrame);navResizeFrame=requestAnimationFrame(()=>{navGeometry=[];if(!moving)positionLens();});}).observe(nav);

// Rotation changes panel width and its responsive gutter. Rebase from the

// current animation position; height-only notifications must not restart it.

let panelWidth=stage.getBoundingClientRect().width,panelResizeFrame=0;

const panelResizeObserver=new ResizeObserver(entries=>{

 const width=entries[0]?.contentRect.width;

 if(!Number.isFinite(width)||Math.abs(width-panelWidth)<.5)return;

 panelWidth=width;cancelAnimationFrame(panelResizeFrame);

 panelResizeFrame=requestAnimationFrame(()=>{

  panelResizeFrame=0;navGeometry=[];

  if(moving){const pointer=drag?.id;drag=null;nav.classList.remove('is-dragging');if(pointer!==undefined&&nav.hasPointerCapture(pointer))nav.releasePointerCapture(pointer);select(currentPanel);}

  else positionLens();

 });

});

panelResizeObserver.observe(stage);

if(glass)glass.onload=()=>{positionLens();};

reduceMotion.addEventListener('change',()=>select(currentPanel));

nav.addEventListener('pointerdown',event=>{

 if(event.button!==0)return;

 drag={id:event.pointerId,x:event.clientX,y:event.clientY,moved:false,origin:position,selected:currentPanel};

});

nav.addEventListener('pointermove',event=>{

 if(!drag||event.pointerId!==drag.id)return;

 const dx=event.clientX-drag.x,dy=event.clientY-drag.y;

 if(!drag.moved&&Math.abs(dy)>Math.abs(dx)+8){drag=null;select(currentPanel);return;}

 if(Math.abs(dx)>6||drag.moved){

  if(!drag.moved){cancelAnimationFrame(frame);frame=0;drag.origin=position;drag.moved=true;nav.setPointerCapture(event.pointerId);}

  nav.classList.add('is-dragging');

  const buttons=[...nav.querySelectorAll('button')],step=buttons[1].offsetLeft-buttons[0].offsetLeft;

  if(!reduceMotion.matches)prepare(drag.origin+dx/step);

  paint(drag.origin+dx/step);

 }

});

function finishDrag(event,cancel=false){

 if(!drag||drag.id!==event.pointerId)return;const state=drag;drag=null;nav.classList.remove('is-dragging');

 if(state.moved){suppressClick=true;setTimeout(()=>suppressClick=false,0);select(cancel?state.selected:ids[Math.round(position)]);}

 else if(moving)select(currentPanel);else positionLens();

}

document.addEventListener('pointerup',event=>finishDrag(event));

document.addEventListener('pointercancel',event=>finishDrag(event,true));

window.addEventListener('blur',()=>{if(drag){drag=null;nav.classList.remove('is-dragging');select(currentPanel);}});

nav.addEventListener('lostpointercapture',event=>{if(event.target===nav&&drag)finishDrag(event,true);});

nav.addEventListener('click',event=>{if(suppressClick){event.preventDefault();event.stopImmediatePropagation();}},true);

nav.addEventListener('keydown',event=>{if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;event.preventDefault();const buttons=[...nav.querySelectorAll('button')],index=buttons.indexOf(document.activeElement);const next=event.key==='Home'?0:event.key==='End'?buttons.length-1:(index+(event.key==='ArrowRight'?1:-1)+buttons.length)%buttons.length;buttons[next].focus();select(buttons[next].dataset.panel);});

document.addEventListener('pointerdown',event=>{const button=event.target.closest('button,summary');if(!button||button.disabled||button.closest('.workspace-nav,.library-navigation,.library-list'))return;const rect=button.getBoundingClientRect();button.style.setProperty('--touch-x',`${event.clientX-rect.left}px`);button.style.setProperty('--touch-y',`${event.clientY-rect.top}px`);if(button.tagName!=='SUMMARY'&&!reduceMotion.matches)button.animate([{scale:1},{scale:.96},{scale:1}],{duration:320,easing:'cubic-bezier(.2,.8,.2,1)'});},{passive:true});

const fillRange=updateRangeFill;

document.querySelectorAll('input[type=range]').forEach(fillRange);

document.addEventListener('input',event=>{if(event.target.matches('input[type=range]'))fillRange(event.target);});

for(const node of [$('.score-library'),$('.score-import'),$('.service-controls')])if(node&&node.parentElement!==pages.library)pages.library.append(node);

if(!$('.score-library h3 .library-title-wide'))$('.score-library h3').innerHTML='<span class=library-title-wide>SUPERTANG 云端曲库</span><span class=library-title-compact>云曲库</span>';

if($('#notice').textContent==='待载入琴谱')$('#notice').textContent='';

pages.play.append($('.practice-controls'));

function moveTasks(){const tasks=$('.task-center');if(tasks&&tasks.parentElement!==pages.tasks){pages.tasks.append(tasks);tasks.open=true;}}

moveTasks();setTimeout(moveTasks,100);

$('.setup-head').hidden=true;

const settings=document.createElement('details');settings.className='practice-settings';settings.innerHTML='<summary>练习</summary>';

settings.append($('.control-grid'),$('.practice-actions'));pages.play.append(settings);

mountPracticePanel(settings);

const classroomStyle=document.createElement('link');classroomStyle.rel='stylesheet';classroomStyle.href='/score-classroom.css?v=studio30';document.head.append(classroomStyle);

const classroom=document.createElement('details');classroom.className='score-classroom';classroom.innerHTML='<summary>曲谱课堂</summary><div class="classroom-mount"></div>';const arr=document.createElement('details');arr.className='practice-settings arrangement-menu';arr.innerHTML='<summary>改编</summary>';arr.append($('#arrangement-workspace'));settings.after(arr)

const tutor=document.getElementById('voice-tutor-entry');

pages.classroom.append(classroom)

function makeGate(host,enter){

 const gate=document.createElement('section'),reduced=matchMedia('(prefers-reduced-motion:reduce)')

 gate.className='school-gate';gate.innerHTML='<canvas aria-hidden="true"></canvas><button class="gate-entry" type="button">进入课堂</button>';host.prepend(gate)

 const canvas=gate.firstChild,btn=gate.lastChild

 let aperture=null,initialAspect=1,render=()=>{},busy=false,init,visible=false,sway=0,last=0,orbit=0

 const clamp=x=>Math.max(0,Math.min(1,x)),smooth=x=>clamp(x)**2*(3-2*clamp(x))

 function load(){return init??=Promise.all([import('./vendor/three/three.module.js'),import('./mentor-dongwu-gate.js'),import('./classroom-hall.js?v=studio30')]).then(([T,G,H])=>{

 const r=new T.WebGLRenderer({canvas,antialias:true,alpha:true}),scene=new T.Scene(),cam=new T.PerspectiveCamera(54,1,.04,220)

 r.setPixelRatio(Math.min(1.6,devicePixelRatio));r.toneMapping=T.ACESFilmicToneMapping;r.toneMappingExposure=.97;scene.fog=new T.FogExp2(0xfff3da,.011)

 const sun=new T.DirectionalLight(0xffebcf,2.25);sun.position.set(-5,8,5);scene.add(sun,new T.HemisphereLight(0xfffaff,0xe7d3b9,1.84))

 const door=G.createDongwuGate(),hall=H.createAllenHall();hall.group.position.z=-47;scene.add(door.group,hall.group)

 const box=new T.BoxGeometry(),leaf=new T.IcosahedronGeometry(1,1)

 function mesh(geo,x,y,z,w,h,d,c){const m=new T.Mesh(geo,new T.MeshStandardMaterial({color:c}));m.position.set(x,y,z);m.scale.set(w,h,d);scene.add(m)}

 mesh(box,0,-.13,-20,140,.2,150,0x728555);mesh(box,0,-.05,-16,6,.1,78,0xc8bcaa)

 for(const side of [-1,1]){

 mesh(box,side*3.13,.04,-22,.24,.11,51,0xeee3cc)

 for(let i=0;i<10;i++){const x=side*(5.9+.7*Math.sin(i)),z=-4.25*i-2

 mesh(box,x,1.7,z,.25,3.4,.25,0x564131)

 mesh(leaf,x,4.8,z,2.2,2.8,2.1,[0x577853,0x728b51,0x9c984c][i%3])

 mesh(leaf,x,.45,z,1.95,.72,2.4,0x496e4b)}

 }

 const threshold=new T.Plane(new T.Vector3(0,0,-1),-47.18)

 const path=new T.CatmullRomCurve3([new T.Vector3(),...[ [0,2.4,5],[0,2,0],[0,2.25,-9],[.35,2.6,-21],[0,2.35,-33],[0,1.95,-42],[0,1.9,-47],[0,2.08,-49.4] ].map(p=>new T.Vector3(...p))])

 let width,height

 render=u=>{

 const w=gate.clientWidth,h=gate.clientHeight;if(!w||!h)return

 if(w!==width||h!==height){width=w;height=h;r.setSize(w,h,false);cam.aspect=w/h;cam.updateProjectionMatrix()}

 const t=smooth((u-.13)/.77)

 path.points[0].set(sway,3.25,Math.max(10.8,10.6/(busy?initialAspect+(cam.aspect-initialAspect)*smooth(u/.21):cam.aspect)))

 cam.position.copy(path.getPoint(t));cam.rotation.order='YXZ';cam.rotation.y=Math.atan2(cam.position.x,Math.max(9,cam.position.z+1))

 cam.rotation.x=.026+.145*Math.sin(Math.PI*smooth((t-.25)/.52))-.026*smooth((t-.65)/.23)

 door.open(smooth((u-.12)/.19));hall.open(smooth((u-.49)/.17));const inside=window.campusInterior

 cam.fov=54

 if(aperture&&u<.23){

  const a=smooth(u/.23),{x,y,h0}=aperture

  const focal=h0+(h-h0)*a

  cam.fov=360/Math.PI*Math.atan(Math.tan(27*Math.PI/180)*h/focal)

  cam.setViewOffset(w,h,(w/2-x)*(1-a),(h/2-y)*(1-a),w,h)

 }else if(cam.view?.enabled)cam.clearViewOffset()

 if(!inside||u<.49){cam.updateProjectionMatrix();r.render(scene,cam);return}

 const {scene:room,cam:end}=inside,progress=smooth((u-.705)/.295)

 const scale=.714,location=new T.Vector3(0,.325,-53.02)

 const goal=end.position.clone().multiplyScalar(scale).add(location)

 cam.position.lerp(goal,progress);cam.quaternion.slerp(end.quaternion,progress)

 cam.fov=54+(end.fov-54)*progress;cam.updateProjectionMatrix()

 room.position.copy(location);room.scale.setScalar(scale)

 // Preserve the facade depth buffer. Clip only the interior at the door jamb.

 r.render(scene,cam)

 r.autoClear=false

 r.clippingPlanes=[threshold]

 try{r.render(room,cam)}finally{

  r.clippingPlanes=[];r.autoClear=true

  room.position.set(0,0,0);room.scale.setScalar(1);room.updateMatrixWorld(true)

 }

 }

 render(0)

 }).catch(e=>console.warn('校园场景',e))}

 function idle(t){if(!visible)return;if(!busy&&!document.hidden&&!reduced.matches&&t-last>48&&!document.querySelector(".classroom-fullscreen:not(.docked)")){last=t;orbit+=Math.min(80,Math.max(0,t-(gate.previousTime||t)))*.00034;gate.previousTime=t;sway=2.25*Math.sin(orbit);render(0)}requestAnimationFrame(idle)}

 new IntersectionObserver(([e])=>{if(e.isIntersecting&&!visible){visible=true;load();requestAnimationFrame(idle)}else if(!e.isIntersecting)visible=false}).observe(gate)

 new ResizeObserver(()=>{if(!busy)render(0)}).observe(gate)

 async function travel(back,act,task=false){

 if(busy||!task&&!back&&window.restoreLesson?.())return

 busy=true;await load();document.body.classList.add('campus-travelling')

 const mark=document.createElement('div'),rect=gate.getBoundingClientRect(),x=rect.left+rect.width/2,y=rect.top+rect.height/2

 initialAspect=rect.width/rect.height||1;mark.style.height=rect.height+'px';mark.className='campus-anchor';gate.before(mark);document.body.append(gate);gate.classList.add('passing')

 const radius=Math.hypot(innerWidth,innerHeight),duration=reduced.matches?240:back?5200:6800

 function paint(u){

 const a=smooth(u/.23),dx=x+(innerWidth/2-x)*a,dy=y+(innerHeight/2-y)*a

 aperture={x,y,h0:rect.height}

 const pts=[],n=96,rx=rect.width/2,ry=rect.height/2

 for(let i=0;i<n;i++){

  const t=i*2*Math.PI/n,c=Math.cos(t),s=Math.sin(t)

  const edge=1/Math.pow((c/rx)**12+(s/ry)**12,1/12)

  const wave=.066*Math.sin(5*t-4*a)+.041*Math.cos(9*t+6*a)+.023*Math.sin(16*t-5*a)

  const rad=edge*(1-a)+radius*a*(1+wave)

  pts.push((dx+c*rad).toFixed(2)+'px '+(dy+s*rad).toFixed(2)+'px')

 }

 gate.style.clipPath=a>.998?'none':'polygon('+pts.join(',')+')'

 gate.style.opacity=1

 render(u)

 }

 try{

 paint(back?1:0)

 let finished=back
 const ready=back?null:Promise.resolve(act()).finally(()=>finished=true)

 let closed=false,elapsed=0,last=performance.now(),waitAt=last

 await new Promise(resolve=>{function frame(now){

 const dt=Math.min(60,now-last);last=now

 if(!back&&!window.campusInterior&&elapsed>duration*.46&&now-waitAt<12000){requestAnimationFrame(frame);return}

 elapsed+=dt

 let f=clamp(elapsed/duration),u=back?1-f:f

 if(back&&!closed&&f>.68){closed=true;act()}

 if(!reduced.matches)paint(u)

 if(f<1)requestAnimationFrame(frame);else resolve()}requestAnimationFrame(frame)})

 let fog
 const show=setTimeout(()=>{
  if(finished||back)return
  fog=document.createElement('div');fog.role='status';fog.textContent='正在打开课堂…'
  fog.style.cssText='position:fixed;inset:0;display:grid;place-items:center;background:#edf1f682;color:#23384d;backdrop-filter:blur(24px) saturate(150%);z-index:2147483646;font:600 17px system-ui'
  document.body.append(fog)
  if(!reduced.matches)fog.animate([{opacity:0},{opacity:1}],{duration:270})
 },180)
 try{await ready}finally{clearTimeout(show);if(fog){if(!reduced.matches)await fog.animate([{opacity:1},{opacity:0}],{duration:210}).finished.catch(()=>{});fog.remove()}}

 }finally{document.body.classList.remove('campus-travelling');gate.classList.remove('passing','within');aperture=null;canvas.style.transform='';gate.removeAttribute('style');mark.replaceWith(gate);busy=false;render(0)}

 }

 btn.onclick=()=>travel(false,enter)

 window.departCampus=act=>travel(true,act);window.arriveForTask=act=>travel(false,act,true)

}

makeGate(pages.classroom,()=>{classroom.open=true;return loadClassroom()})

let classroomPromise=null,classroomModule=null,classroomApi=null;

function prepareClassroom(){

 if(!classroomModule)classroomModule=import('./classroom-preloads.js').then(({classroomModules})=>{for(const href of classroomModules){const link=document.createElement('link');link.rel='modulepreload';link.href=href;document.head.append(link);}return import('./score-classroom.js?v=studio30');}).then(module=>{performance.mark('classroom-module-ready');return module;}).catch(error=>{classroomModule=null;throw error;});

 return classroomModule;

}

// Warm the module only after the workspace can be used. Mounting and requests remain on demand.

if(new URLSearchParams(location.search).get('tour')!=='1')afterWorkspace(()=>prepareClassroom(),{delay:1800});

else window.addEventListener('mentor-resources-released',()=>afterWorkspace(()=>prepareClassroom(),{delay:800}),{once:true});

classroom.querySelector('summary').addEventListener('pointerenter',()=>{void prepareClassroom().catch(()=>{});},{once:true});

function loadClassroom(label){

 if(!classroomPromise){

  const mount=classroom.querySelector('.classroom-mount');

  const pending=document.createElement('div');pending.className='classroom-opening';pending.setAttribute('role','status');pending.textContent=label||'正在打开课堂…';mount.replaceChildren(pending);mount.setAttribute('aria-busy','true');

  // Let the native disclosure and its placeholder paint before module initialization.

  classroomPromise=new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))).then(()=>prepareClassroom()).then(({mountClassroom})=>(classroomApi=mountClassroom(mount))).catch(error=>{classroomPromise=null;mount.replaceChildren();const message=document.createElement('p');message.textContent='课堂未能载入：'+error.message;const retry=document.createElement('button');retry.type='button';retry.textContent='重试';retry.onclick=()=>loadClassroom().catch(()=>{});mount.append(message,retry);throw error;}).finally(()=>mount.removeAttribute('aria-busy'));

 }

 return classroomPromise;

}

classroom.addEventListener('toggle',()=>{if(classroom.open)loadClassroom().catch(()=>{});});

document.addEventListener('ai-classroom-context',event=>event.detail.resolve(classroomApi?.state()||{status:'not-loaded',open:false}));

document.addEventListener('ai-classroom-command',async event=>{try{const value=event.detail.value||{};if(!['status','close'].includes(value.operation)){document.querySelector('.workspace-nav [data-panel="classroom"]')?.click();classroom.open=true;}const api=await loadClassroom();await api.ready;const result=await api.command(value);event.detail.resolve(result);}catch(error){event.detail.reject(error);}});

document.addEventListener('ai-create-classroom',async event=>{document.querySelector('.workspace-nav [data-panel="classroom"]')?.click();classroom.open=true;try{const api=await loadClassroom();await api.ready;const result=await api.create(event.detail.settings||{});event.detail.resolve(result);classroom.scrollIntoView({behavior:'smooth',block:'nearest'});}catch(error){event.detail.reject(error);}});

document.addEventListener('classroom-open',async event=>{

 if(document.body.classList.contains('campus-travelling'))return

 if(currentPanel!=='classroom'||moving)await new Promise(resolve=>{

  const ready=e=>{if(e.detail?.id==='classroom'){document.removeEventListener('workspace-panel-changed',ready);resolve()}}

  document.addEventListener('workspace-panel-changed',ready);select('classroom')

 })

 await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))

 const openTarget=async()=>{

  classroom.classList.remove('docked')

  const bubble=document.querySelector('#lesson-bubble');if(bubble)bubble.hidden=true

  classroom.open=true;

 const hint=String(event.detail.title||''),hintText=hint?'正在打开《'+hint+'》课堂…':'正在打开课堂…';

 // ★ iPad 体验：首次动态 import + 2MB JSON 解析 + DOM 渲染要 8-15 秒。

 // 首次加载由 loadClassroom(hintText) 里的 pending 直接显示带曲名进度；

 // 已缓存时 loadClassroom 立即返回，这里补一个提示，避免 await api.ready（自动恢复旧课堂）期间看起来没反应。

 try{const api=await loadClassroom(hintText);

 const mount=classroom.querySelector('.classroom-mount');

 if(!mount.querySelector('.classroom-status')&&!mount.querySelector('.classroom-opening-hint')){const progress=document.createElement('p');progress.className='classroom-opening-hint';progress.textContent=hintText;mount.prepend(progress);setTimeout(()=>progress.remove(),20000);}

 // 课堂模块挂载时会自动 open(localStorage 里的 classroom-last/classroom-score)。

 // 若不先等它结束就 open 目标，两次 open 的 bindingVersion 会互相打断：

 // 目标 open 因 version!==bindingVersion 直接 return，界面停在旧课堂/未生成表单页。

 try{await api.ready}catch{}

 await api.open(event.detail.id,true,hintText)}catch(error){classroom.querySelector('.classroom-mount').textContent=error.message}}

 if(classroom.classList.contains('classroom-fullscreen')&&!classroom.classList.contains('docked'))await openTarget()

 else await window.arriveForTask(openTarget)

});

const sampleButton=$('#sample-button'),altRecognize=$('#alt-recognize'),librarySettings=$('.score-library .library-settings'),bottomSettings=$('.service-controls .technical');

if(bottomSettings){const actions=document.createElement('div');actions.className='library-settings-actions';

 if(sampleButton){sampleButton.className='small-button';actions.append(sampleButton);}

 // 云曲库工具（重新 OCR / 重新匹配封面）先排，把两颗“重新识谱”留到最后成对出现。

 let deep=null;

 if(librarySettings){const buttons=[...librarySettings.querySelectorAll('button')];deep=buttons.find(button=>button.hasAttribute('data-deep'))||null;for(const button of buttons)if(button!==deep)actions.append(button);for(const label of librarySettings.querySelectorAll('label'))actions.append(label);librarySettings.remove();}

 if(altRecognize){altRecognize.textContent='替代模型重新识谱';const tools=altRecognize.parentElement;altRecognize.className='small-button';actions.append(altRecognize);if(tools&&tools.classList.contains('recognition-tools')&&!tools.children.length)tools.remove();}

 if(deep)actions.append(deep);

 bottomSettings.append(actions);}

const tempo=$('#tempo').closest('label');$('.playback-buttons').after(tempo);

const sound=$('#instrument-select').closest('label');sound.classList.add('instrument-field');

const more=document.createElement('details');more.className='play-options';more.innerHTML='<summary>声音与播放设置</summary>';

const playbackSwitches=document.createElement('div');playbackSwitches.className='playback-switches';for(const id of ['score-follow-toggle','autoplay','real-keyboard-toggle','piano-hands-toggle']){const label=document.getElementById(id)?.closest('label');if(label)playbackSwitches.append(label);}more.append($('.sound-options'),playbackSwitches,$('#render-expression'),$('#expression-state'));const vocalTiming=document.createElement('div');vocalTiming.id='vocal-timing-settings';more.append(vocalTiming);$('.playback-panel').append(more);

$('.feedback').hidden=false;

// Deck perspective follows the visible card, rather than pointer-only tilt.

const list=$('.library-list');let deckFrame=0,deckFlying=false;

document.addEventListener('library-flight-layer',()=>{deckFlying=true;cancelAnimationFrame(deckFrame);deckFrame=0;});

document.addEventListener('library-flight-finished',()=>{deckFlying=false;if(!deckFrame)deckFrame=requestAnimationFrame(deck);});

function deck(event){deckFrame=0;if(deckFlying||document.body.classList.contains('library-expanded'))return;applyLibraryPerspective(list,event?.type==='library-layout-ready');}

list.addEventListener('scroll',()=>{if(!deckFrame)deckFrame=requestAnimationFrame(deck);},{passive:true});

document.addEventListener('library-layout-ready',deck);

new MutationObserver(()=>{if(!deckFrame)deckFrame=requestAnimationFrame(deck);}).observe(list,{childList:true});new ResizeObserver(()=>{if(!deckFrame)deckFrame=requestAnimationFrame(deck);}).observe(list);

// Foreground leases expire after inactivity, even if the browser closes.

let lastInteraction=Date.now(),lastSent=0,playing=false;

const touch=()=>{lastInteraction=Date.now();send();};

function send(){if(Date.now()-lastSent<4000)return;if(!playing&&Date.now()-lastInteraction>7000)return;lastSent=Date.now();void fetch('/api/activity',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({title:document.body.dataset.currentScoreTitle||$('#score-title')?.textContent||'',activity:playing?'自动演奏':'页面操作'}),keepalive:true}).catch(()=>{});}

for(const name of ['pointerdown','keydown','wheel','input'])document.addEventListener(name,touch,{passive:true});

document.addEventListener('transport-state',event=>{playing=event.detail.playing;send();});setInterval(send,4000);

new MutationObserver(()=>{if(document.body.dataset.workspace==='library'&&!$('#play-button').disabled)select('play');}).observe($('#score-title'),{childList:true});

document.addEventListener('show-task-center',()=>select('tasks'));

select('library');

// 导览是附加功能，出错也不能影响工作区初始化，所以单独兜住异常。

if(new URLSearchParams(location.search).get('tour')==='1')void import('./guided-tour.js?v=research-depth-20261025').then(({initTour})=>initTour()).catch(error=>{console.error('导览加载失败',error);document.documentElement.classList.remove('tour-arrival','tour-travelling');const notice=document.createElement('aside');notice.className='guided-tour';notice.setAttribute('role','alert');const text=document.createElement('p');text.textContent='导览未能启动：'+(error.message||'连接中断');const retry=document.createElement('button');retry.textContent='重新打开导览';retry.onclick=()=>location.reload();notice.append(text,retry);document.body.append(notice);});

window.reportStartupActivity?.({id:'workspace',label:'工作区布局与交互已就绪',state:'complete'});

document.documentElement.dataset.workspaceReady='true';window.dispatchEvent(new Event('workspace-ready'));

new MutationObserver(()=>{document.body.dataset.training=String(!$('#stop-button').hidden);}).observe($('#stop-button'),{attributes:true,attributeFilter:['hidden']});

{

 const header=document.querySelector('header.top'),tutor=document.querySelector('#voice-tutor-entry')

 if(tutor)document.body.append(tutor)

 const dock=()=>{

 if(!tutor?.offsetWidth&&!document.querySelector('#lesson-bubble:not([hidden])'))return

 const bubble=document.getElementById('lesson-bubble'),hasBubble=!!bubble?.offsetWidth,hasTutor=!!tutor?.offsetWidth

 let inset=18

 for(const el of document.querySelectorAll('body>button,body>aside,body>[role=dialog],body>div:not(.school-gate),body>section')){

 if(el===bubble||el===tutor||!el.offsetWidth||getComputedStyle(el).position!=='fixed'||getComputedStyle(el).visibility==='hidden')continue

 const r=el.getBoundingClientRect()

 if(r.width>innerWidth*.94&&r.height>innerHeight*.85)continue

 if(r.right>innerWidth-155&&r.bottom>innerHeight-inset-48)inset=Math.max(inset,innerHeight-r.top+10)

 }

 if(document.body.dataset.voicePanel==='open')inset=Math.max(inset,90)

 inset=Math.min(innerHeight-110,inset)

 for(const el of [tutor,bubble]){

 if(!el||!el.offsetWidth)continue

 el.style.right='18px';el.style.bottom=inset+'px';inset+=el.offsetHeight+4

 }

 }

 let scheduled=false

 function update(){if(scheduled)return;scheduled=true;requestAnimationFrame(()=>{scheduled=false;dock()})}

 if(header)new ResizeObserver(()=>{document.documentElement.style.setProperty('--header-end',Math.ceil(header.getBoundingClientRect().height)+14+'px');update()}).observe(header)

 window.addEventListener('resize',update);document.addEventListener('click',()=>setTimeout(update,150),true)

 new MutationObserver(update).observe(document.body,{attributes:true,attributeFilter:['data-workspace','data-voice-panel']});setInterval(()=>{if(!document.hidden)update()},1800)

 const bpm=document.getElementById('tempo')

 if(bpm){

 const dialog=document.createElement('dialog');dialog.id='piano-tempo'

 dialog.innerHTML='<section aria-label="机械节拍器"><output></output><small>BPM</small><div class="pendulum"><div role="slider" tabindex="0" aria-label="上下调速，左右拨动摆杆" aria-valuemin="30" aria-valuemax="240"><i></i></div></div><p aria-live="polite">上下滑动铜砝码调速</p></section>'

 document.body.append(dialog)

 const rail=dialog.querySelector('[role=slider]'),weight=rail.firstChild,display=dialog.querySelector('output'),panel=dialog.firstChild,hint=dialog.querySelector('p')

 const reduced=matchMedia('(prefers-reduced-motion:reduce)')

 let before,drag=null,busy=false,anim

 function set(n,write=true){

 n=Math.max(30,Math.min(240,Math.round(n)));display.value=n;rail.setAttribute('aria-valuenow',n);weight.style.top=(n-30)/2.1+'%'

 if(write&&+bpm.value!==n){bpm.value=n;for(const type of ['input','change'])bpm.dispatchEvent(new Event(type,{bubbles:true}))}

 }

 function morph(back){

 const a=bpm.getBoundingClientRect(),r=panel.getBoundingClientRect()

 const origin='translate('+(a.left+a.width/2-r.left-r.width/2)+'px,'+(a.top+a.height/2-r.top-r.height/2)+'px) scale('+a.width/r.width+','+a.height/r.height+')'

 const timing={duration:reduced.matches?90:530,easing:back?'cubic-bezier(.5,.05,.64,.95)':'cubic-bezier(.18,.85,.23,1)',direction:back?'reverse':'normal'}

 dialog.classList.toggle('folding',back)

 for(const child of [rail,hint,dialog.querySelector('small')])child.animate([{opacity:0},{opacity:0,offset:.25},{opacity:1}],timing)

 return panel.animate([{transform:reduced.matches?'none':origin,opacity:.18},{transform:'none',opacity:1}],timing).finished.catch(()=>{})

 }

 async function close(start=false){

 if(busy||!dialog.open)return

 busy=true

 if(start){

 const met=document.querySelector('#metronome')

 if(met&&!met.checked&&!met.disabled)met.click()

 hint.textContent='已设为 '+bpm.value+' BPM'

 if(!reduced.matches){

 const period=60000/+bpm.value

 const angle=rail.style.transform||'rotate(-17deg)'

 anim=rail.animate([{transform:angle},{transform:'rotate(18deg)'},{transform:'rotate(-16deg)'},{transform:'rotate(0deg)'}],{duration:Math.min(1400,period*2.5),easing:'ease-in-out'})

 await anim.finished.catch(()=>{})

 }

 }

 rail.style.transform='';await morph(true);dialog.close();busy=false;bpm.focus({preventScroll:true})

 }

 function show(e){

 e.preventDefault();if(dialog.open||busy||bpm.disabled)return

 before=+bpm.value||80;set(before,false);hint.textContent='上下滑动铜砝码调速';dialog.showModal();rail.focus({preventScroll:true});morph(false)

 }

 bpm.readOnly=true;bpm.setAttribute('aria-haspopup','dialog');bpm.setAttribute('aria-label','调节演奏速度');bpm.addEventListener('click',show);bpm.onkeydown=e=>{if(['Enter',' '].includes(e.key))show(e)}

 const prompt=()=>hint.textContent='左右拨动摆杆，开启节拍器'

 rail.onpointerdown=e=>{if(busy)return;rail.setPointerCapture(e.pointerId);drag={id:e.pointerId,x:e.clientX,y:e.clientY,n:+bpm.value,thumb:e.target===weight}}

 rail.onpointermove=e=>{

 if(!drag||drag.id!==e.pointerId)return

 const x=e.clientX-drag.x,y=e.clientY-drag.y

 if(!drag.axis&&Math.hypot(x,y)>4)drag.axis=Math.abs(x)>Math.abs(y)?'swing':'tempo'

 if(drag.axis==='swing')rail.style.transform='rotate('+Math.tanh(x/85)*24+'deg)'

 if(drag.axis==='tempo'){set(drag.n+y*210/rail.clientHeight);prompt()}

 }

 rail.onpointerup=e=>{

 if(!drag)return

 if(drag.axis==='swing'&&Math.abs(e.clientX-drag.x)>22)close(true)

 else{rail.style.transform='';if(!drag.axis&&!drag.thumb)set(30+(e.clientY-rail.getBoundingClientRect().top)*210/rail.clientHeight);prompt()}

 drag=null

 }

 rail.onpointercancel=()=>{drag=null;rail.style.transform=''}

 rail.onkeydown=e=>{const v={ArrowUp:1,ArrowDown:-1,Home:30-+bpm.value,End:240-+bpm.value}[e.key];if(v!=null){e.preventDefault();set(+bpm.value+v);prompt()}else if(['ArrowLeft','ArrowRight','Enter',' '].includes(e.key)){e.preventDefault();close(true)}}

 dialog.oncancel=e=>{e.preventDefault();if(!busy){set(before);close()}}

 dialog.onclick=e=>{if(e.target===dialog)close()}

 }

}

document.addEventListener('toggle',e=>{

 if(e.target.open&&e.target.matches('.practice-group'))setTimeout(()=>e.target.scrollIntoView({block:'nearest',behavior:matchMedia('(prefers-reduced-motion:reduce)').matches?'instant':'smooth'}),220)

},true)

{

 const shapes={

 wave:'M2 13H5V6H10V18H15V6H20V13H22',

 bars:'M3 6L21 3M3 18L21 21M5 5V19M10 4V20M15 4V20M20 3V21',

 harp:'M5 3Q16 8 19 3L17 21H5Q-1 12 5 3ZM6 6v13m3-12v12m3-12v12m3-13v13',

 bars:'M2 8l20-3M2 16l20 3M5 5v14m4-15v16m4-17v18m4-19v20m4-19v18',

 accordion:'M2 6h5v12H2zM17 5h5v14h-5zM8 6l2-2 2 2 2-2 2 2v12l-2 2-2-2-2 2-2-2zM3 10h3m-3 4h3m13-6h1m-1 4h1m-1 4h1',

 bell:'M4 18h16l-2-4V9a6 6 0 00-12 0v5zM10 21h4M12 1v2',

 triangle:'M20 16 12 3 2 20h19M13 15l9-8',

 zither:'M3 3l18 3v12L3 21zM6 6v12M9 7v10m3-9v8m3-8v8m3-7v6',

 piano:'M3 6h18v13H3zM9 12v7m6-7v7M7 6v6h2V6m5 0v6h2V6',

 reed:'M5 20L19 4m-1 0l2 1M4 16l4 4m1-8l3 3m0-7l3 3m-9 5-4 3 3 3 4-4',

 oboe:'M3 21 16 6m-1 4 4-6 2-1m-9 7 2 2m-5 1 2 2m-5 1 2 2M3 18l3 3',

 flute:'M2 9h20v6H2zM5 9v6m3-3h1m3 0h1m3 0h1',

 bowed:'M13 8l6-6 2 2-6 6M10 8C7 5 4 9 7 12c-8 1-4 11 2 8 3-1 2-4 3-4 3 2 7-1 4-4M6 18l8-8M12 21l10-10',

 guitar:'M12 9l6-7 4 3-8 7c3 6-4 4-5 8-4 5-11-3-6-7 4-2 2-7 9-4M7 15a2 2 0 104 0 2 2 0 10-4 0',

 drum:'M3 10c0-4 18-4 18 0s-18 4-18 0v8c1 4 17 4 18 0v-8M6 13l4 7 5-7 3 6M4 2l8 6m8-6-6 6',

 brass:'M2 9h12l7-5v15l-7-6H4M8 13v4c0 4 6 4 6 0v-4M7 9V6m4 3V6',

 horn:'M13 7a7 7 0 11-6-1l9-3 5 8-8-2a4 4 0 10-1 6M5 6 2 4',

 sax:'M3 3h5l6 14c1 2 4 1 4-2h-2l4-6 2 7c0 7-9 8-11 2L6 6H3m6 4 3-1m-1 5 3-1',

 voice:'M9 5a3 3 0 016 0v6a3 3 0 01-6 0zM5 11a7 7 0 0014 0M12 18v4',

 hand:'M6 12V6a1.5 1.5 0 013 0v5-7a1.5 1.5 0 013 0v7-6a1.5 1.5 0 013 0v7-4a1.5 1.5 0 013 0v8c0 8-9 7-12 3l-4-6c0-2 2-2 4 0',

 hands:'M11 20H6c-3-1-4-6-4-9l2 2V7h2V5h2v3h2v7m3 5h5c3-1 4-6 4-9l-2 2V7h-2V5h-2v3h-2v7',

 ensemble:'M3 7h18M3 12h18M3 17h18M7 4v6m9-1v6m-6-1v6',

 note:'M8 17V6l12-3v12M8 17a3 3 0 11-6 0 3 3 0 016 0m12-2a3 3 0 11-6 0 3 3 0 016 0'

 }

 const names=[[/方波|氛围音色|合成器|主奏|synth/i,'wave'],[/钢片琴|钟琴|颤音琴|管钟|celesta|bells/i,'bars'],[/羽管键琴|击弦古钢琴|键琴|clavinet/i,'piano'],[/木管/,'reed'],[/竖琴|harp(?!sichord)/i,'harp'],[/木琴|马林巴|钟琴|xylophone|marimba/i,'bars'],[/手风琴|accordion/i,'accordion'],[/铃|bell/i,'bell'],[/三角铁|triangle/i,'triangle'],[/古筝|扬琴|古琴|zither/i,'zither'],[/分手|双手|左右手/,'hands'],[/手型|手形|左手|右手|指法/,'hand'],[/钢琴|键盘|电琴|风琴|piano|organ|keyboard/i,'piano'],[/双簧|英国管|oboe/i,'oboe'],[/单簧|黑管|巴松|大管|clarinet|bassoon/i,'reed'],[/长笛|短笛|竹笛|箫|flute|piccolo/i,'flute'],[/萨克斯|sax/i,'sax'],[/小提琴|大提琴|中提琴|低音提琴|弦乐|二胡|violin|viola|cello|strings|contrabass/i,'bowed'],[/吉他|贝斯|琵琶|guitar|bass/i,'guitar'],[/圆号|horn/i,'horn'],[/小号|大号|长号|铜管|trumpet|trombone|tuba|brass/i,'brass'],[/鼓|打击|drum|percussion/i,'drum'],[/人声|歌声|合唱|声乐|vocal|choir/i,'voice'],[/乐器|乐队|声部|配器|合奏/,'ensemble']]

 const icons={}

 function symbol(node,text,defaultKind){

  const kind=names.find(([re])=>re.test(text))?.[1]||defaultKind

  if(!kind){node.removeAttribute('data-timbre');return}

  if(node.dataset.timbre===kind)return

  const svg='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="none" stroke="black" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" d="'+shapes[kind]+'"/></svg>'

  node.dataset.timbre=kind;node.style.setProperty('--timbre',icons[kind]??='url("data:image/svg+xml,'+encodeURIComponent(svg)+'")')

 }

 const targets='#instrument-select,#part-solo-select,#rehearse26 select'

 let open=null

 function close(){open?.box.remove();open=null}

 function options(e){

  const source=e.target

  if(!source.matches?.(targets)||source.disabled||source.multiple||e.button>0)return

  e.preventDefault()

  if(open?.source===source){close();return}

  close()

  const box=document.createElement('div');box.className='instrument-choices';box.role='listbox'

  const r=source.getBoundingClientRect(),w=Math.min(innerWidth-24,Math.max(236,r.width))

  box.style.width=w+'px';box.style.left=Math.max(12,Math.min(innerWidth-w-12,r.left))+'px'

  const below=innerHeight-r.bottom,down=below>=r.top||below>300

  box.style[down?'top':'bottom']=(down?r.bottom+4:innerHeight-r.top+4)+'px'

  box.style.maxHeight=Math.max(60,Math.min(320,(down?below:r.top)-16))+'px'

  for(const o of source.options){

   if(o.hidden)continue

   const b=document.createElement('button');b.type='button';b.role='option';b.disabled=o.disabled||o.parentElement.disabled===true;b.textContent=o.textContent;b.setAttribute('aria-selected',String(o.selected))

   symbol(b,o.textContent,source.hasAttribute('data-finger-size')?'hand':source.hasAttribute('data-finger-hand')?'hands':'note')

   b.onclick=()=>{source.selectedIndex=o.index;close();source.focus({preventScroll:true});for(const type of ['input','change'])source.dispatchEvent(new Event(type,{bubbles:true}));refresh()}

   box.append(b)

  }

  open={source,box};document.body.append(box)

  box.querySelector('[aria-selected=true]')?.focus({preventScroll:true})

  box.querySelector('[aria-selected=true]')?.scrollIntoView({block:'nearest'})

 }

 document.addEventListener('pointerdown',e=>{if(open&&!open.box.contains(e.target)&&open.source!==e.target)close();options(e)},true)

 document.addEventListener('keydown',e=>{

  if(!open||!['ArrowDown','ArrowUp','Home','End'].includes(e.key))return

  e.preventDefault();e.stopPropagation()

  const opts=[...open.box.querySelectorAll('button:not(:disabled)')]

  const idx=opts.indexOf(document.activeElement)

  opts[e.key==='Home'?0:e.key==='End'?opts.length-1:Math.max(0,Math.min(opts.length-1,idx+(e.key==='ArrowDown'?1:-1)))]?.focus()

 },true)

 document.addEventListener('keydown',e=>{if(open&&['Escape','Tab'].includes(e.key)){const s=open.source;close();s.focus({preventScroll:true})}},true)

 window.addEventListener('resize',close)

 document.addEventListener('scroll',e=>{if(open&&!open.box.contains(e.target))close()},true)

 function refresh(){

  const area=document.querySelector('#workspace-play')

  if(!area)return

  for(const n of area.querySelectorAll('#part-mix label,button,.music-wheel-choice,.music-wheel-trigger,summary,.arrangement-instrument,.fingering-actions label')){

   const text=n.textContent.trim()

   if(!n.closest('#arrangement-workspace,.drum-option,.arrangement-studio')&&!n.matches('.arrangement-presets button')&&text.length<=36&&!n.querySelector('svg'))symbol(n,text,n.closest('#part-mix')?'note':null)

  }

  for(const s of area.querySelectorAll(targets)){if(s.closest("#arrangement-workspace"))continue;

   const t=s.selectedOptions[0]?.textContent||''

   symbol(s,t,s.hasAttribute('data-finger-size')?'hand':s.hasAttribute('data-finger-hand')?'hands':'note')

   const label=s.closest('label')

   if(label){let glyph=label.querySelector(':scope>.sound-icon')

    if(!glyph){glyph=document.createElement('i');glyph.className='sound-icon';glyph.setAttribute('aria-hidden','true');label.append(glyph)}

    symbol(glyph,t,s.dataset.timbre)

   }

  }

 }

 let raf=0

 function queue(){if(!raf)raf=requestAnimationFrame(()=>{raf=0;refresh()})}

 new MutationObserver(queue).observe(pages.play,{subtree:true,childList:true})

 document.addEventListener('workspace-panel-changed',close)

 const glyphTargets='.music-wheel-choice,.music-wheel-trigger,.arrangement-instrument,[data-instrument-name],.instrument-option,.instrument-card'

 function markGlobal(parent){

  for(const node of parent.querySelectorAll(glyphTargets)){

   const text=node.textContent.trim()

   if(text&&text.length<28&&!node.querySelector('svg'))symbol(node,text)

  }

 }

 new MutationObserver(records=>{

  for(const r of records)for(const node of r.addedNodes)if(node.nodeType===1&&!node.closest('#notation, .library-list, .coach-ink')){

   if(node.matches(glyphTargets)&&node.textContent.length<28)symbol(node,node.textContent)

   if(node.childElementCount)markGlobal(node)

  }

 }).observe(document.body,{subtree:true,childList:true})

 document.addEventListener('change',queue)

 document.addEventListener('workspace-panel-changed',queue)

 refresh()

}

