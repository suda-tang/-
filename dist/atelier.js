import {architecturalMaterial} from './mentor-architecture-surfaces.js?v=1'
import * as T from './vendor/three/three.module.js'
export function atelier(host,onClock,onBook,onScene){
 const canvas=document.createElement('canvas'),renderer=new T.WebGLRenderer({canvas,alpha:true,antialias:true,powerPreference:'low-power'})
 host.append(canvas);canvas.setAttribute('aria-label','音乐教室，左右切换场景，上下切换学段')
 const scene=new T.Scene(),cam=new T.PerspectiveCamera(34,1,.05,70),V=T.Vector3,pi=Math.PI
 const group=(p,x=0,y=0,z=0)=>{let g=new T.Group();g.position.set(x,y,z);p.add(g);return g}
 let mats=new Map(),geos=new Map()
 function mesh(p,geo,c,x,y,z){
  if(typeof c==='string'&&!mats.has(c))mats.set(c,new T.MeshStandardMaterial({color:c,roughness:.65}))
  const o=new T.Mesh(geo,mats.get(c)||c);p.add(o);o.position.set(x,y,z);return o
 }
 function box(p,c,x,y,z,w,h,d,r=.04){
  let key=[w,h,d,r].join('/')
  if(!geos.has(key)){
   const g=new T.BoxGeometry(w,h,d,6,6,6),a=g.attributes.position,b=g.attributes.normal
   const radius=Math.min(w/2,h/2,d/2,r),v=new V(w/2-radius,h/2-radius,d/2-radius),lo=v.clone().negate()
   for(let i=0;i<a.count;i++){const q=new V().fromBufferAttribute(a,i),core=q.clone().clamp(lo,v),n=q.sub(core).normalize();core.addScaledVector(n,radius);a.setXYZ(i,...core);b.setXYZ(i,...n)}
   geos.set(key,g)
  }
  return mesh(p,geos.get(key),c,x,y,z)
 }
 const sphere=new T.SphereGeometry(1,22,15)
 function ball(p,c,x,y,z,w,h=w,d=w){let o=mesh(p,sphere,c,x,y,z);o.scale.set(w,h,d);return o}
 function cyl(p,c,x,y,z,r,h,r2=r){return mesh(p,new T.CylinderGeometry(r,r2,h,36),c,x,y,z)}
 function text(p,str,x,y,z,w,h,col='#fff9df',size=80){
  let a=document.createElement('canvas');a.width=768;a.height=Math.round(768*h/w)
  let ctx=a.getContext('2d');ctx.fillStyle=col;ctx.textAlign='center';ctx.textBaseline='middle';ctx.font='bold '+Math.min(a.height*.79,size)+'px "Microsoft YaHei",sans-serif';ctx.fillText(str,384,a.height*.51,740)
  let t=new T.CanvasTexture(a);t.colorSpace=T.SRGBColorSpace
  return mesh(p,new T.PlaneGeometry(w,h),new T.MeshBasicMaterial({map:t,transparent:true,depthWrite:false}),x,y,z)
 }
 const cream='#fff1ce',wood=architecturalMaterial('wood',0x855439),gold='#f8ae39',mint='#328c81',navy='#203455',dark='#342438',red='#da5143',white='#fffaf1'
 scene.add(new T.HemisphereLight(0xfff9ef,0xffdbce,1.82))
 function light(color,intensity,x,y,z){let l=new T.DirectionalLight(color,intensity);l.position.set(x,y,z);scene.add(l)}
 light(0xffeed0,2.05,-5,9,5);light(0xffe4a4,2.2,2,5,-6);light(0xc3e7ff,.75,6,2,4)
 renderer.toneMapping=T.ACESFilmicToneMapping;renderer.toneMappingExposure=.97;const room=group(scene)
 const sm=document.createElement('canvas');sm.width=sm.height=96;let s=sm.getContext('2d'),grad=s.createRadialGradient(48,48,0,48,48,48);grad.addColorStop(0,'#3e1828ac');grad.addColorStop(1,'#3e182800');s.fillStyle=grad;s.fillRect(0,0,96,96)
 const shadowMat=new T.MeshBasicMaterial({map:new T.CanvasTexture(sm),transparent:true,depthWrite:false})
 function shadow(p,x,y,z,w,d){mesh(p,new T.PlaneGeometry(w,d),shadowMat,x,y,z).rotation.x=-pi/2}
 shadow(scene,0,-.59,0,11,7)
 box(room,'#375969',0,-.21,0,8.15,.44,5.2,.22)
 for(let i=0;i<16;i++)box(room,wood,i*.5-3.75,.04,0,.498,.15,5.02)
 box(room,'#d7d8c9',0,2.43,-2.39,7.98,4.92,.27,.13)
 box(room,'#ad8257',0,4.89,-2.39,8.1,.15,.39)
 for(let side of [-1,1]){
  let x=side*3.03
  box(room,cream,x,2.85,-2.18,1.48,3.22,.18,.09)
  box(room,'#8fd2eb',x,2.85,-2.06,1.26,2.96,.09)
  const pane=new T.MeshStandardMaterial({color:0xbdd9df,emissive:0x687977,roughness:.22})
  box(room,pane,x,2.85,-1.998,1.25,2.91,.02)
  for(let n=0;n<9;n++)box(room,wood,x-.55+n*.136,1.02,-2.08,.076,.47,.06,.006)
  for(let y of [2.2,3.75])box(room,cream,x,y,-1.91,1.4,.068,.11)
  box(room,cream,x,2.88,-1.91,.065,3,.09)
  box(room,wood,x,1.29,-1.99,1.7,.13,.5)
 }
 // Return walls and oak flooring extend from the teaching wall to the vestibule.
 const parquet=architecturalMaterial('wood',0xbb9167)
 box(room,'#e1ded2',0,3,-2.67,8.3,6.12,.10)
 box(room,parquet,0,.03,6.24,8.2,.16,7.48)
 box(room,'#e1dfd7',0,6.08,3.72,8.16,.16,12.8)
 for(const side of [-1,1]){
  box(room,'#d7d4c6',side*4.07,3,3.72,.14,6,12.8)
  box(room,wood,side*3.96,.62,3.72,.09,1.12,12.8)
  for(const y of [.2,1.17,4.72])box(room,wood,side*3.89,y,3.72,.13,.074,12.8,.01)
  for(let j=0;j<6;j++){
   const z=-1.28+j*1.93
   box(room,wood,3.93*side,2.54,z,.13,4.85,.112)
   for(let k=0;k<5;k++)box(room,wood,3.89*side,.67,z+.36*k,.05,.93,.028,.009)
   if(j<5){
    box(room,'#acc4c7',3.972*side,2.94,z+.96,.065,2.67,1.73)
    for(const y of [1.61,3.56,4.27])box(room,cream,3.88*side,y,z+.96,.16,.07,1.84)
    box(room,cream,3.89*side,2.94,z+.96,.15,2.7,.055)
   }
  }
 }
 const glow=new T.MeshBasicMaterial({color:0xfff8e7})
 for(let i=0;i<6;i++){
  const z=-1.62+1.94*i
  box(room,wood,0,5.9,z,8.05,.17,.19,.018)
  for(const x of [-1.98,1.98]){
   box(room,'#746257',x,5.77,z,1.7,.1,.27)
   box(room,glow,x,5.707,z,1.59,.03,.20)
  }
 }
 for(let i=0;i<16;i++)box(room,parquet,i*.5-3.75,.04,6.26,.494,.15,7.48,.009)
 for(const side of [-1,1]){
  for(let j=0;j<6;j++)box(room,wood,side*3.93,5.35,-1.28+j*1.93,.13,1.19,.112)
  box(room,wood,side*3.89,5.8,3.72,.13,.12,12.8)
 }
 box(room,wood,0,5.81,-2.47,8.12,.115,.17)
 const bw=3.68,bh=bw*9/16,by=2.54,bz=-1.98,markings=new T.Group()
 room.add(markings)
 box(room,wood,0,by,bz-.17,bw+.22,bh+.22,.22,.07)
 const board=new T.Mesh(new T.PlaneGeometry(bw,bh),new T.MeshStandardMaterial({color:'#185d5b'}))
 board.position.set(0,by,bz);room.add(board)
 box(room,cream,0,1.39,-1.91,3.94,.10,.31)
 const brand=text(markings,'唐秋鸣音乐课堂',0,3.13,-1.954,3.24,.52,cream,100)
 for(let i=0;i<5;i++)box(markings,'#b6dccc',0,2.13+i*.114,-1.96,3.53,.013,.012)
 for(let i=0;i<9;i++){let x=-1.52+i*.36,y=2.18+[0,1,2,4,3,2,1,0,2][i]*.063;ball(markings,i===4?gold:cream,x,y,-1.92,.092,.065,.033).rotation.z=.28;box(markings,cream,x+.077,y+.158,-1.92,.022,.31,.022)}
 // Music room wall, curtains, teaching supplies
 for(const side of [-1,1]){
  const x=side*3.03
  box(room,'#70523e',x,4.7,-2.08,1.74,.095,.17,.02)
  for(const edge of [-1,1])for(let j=0;j<5;j++){
   const dx=x+edge*(.74-j*.046)
   box(room,j%2?'#879fa3':'#aec1bf',dx,2.975,-1.88+(j%2)*.046,.066,3.35,.108,.028)
  }
  box(room,'#eee6d4',x,.69,-1.72,1.61,1.05,.62,.03)
  box(room,wood,x,1.235,-1.72,1.69,.065,.7,.018)
  for(const j of [-1,1]){
   box(room,'#c4ab85',x+j*.39,.7,-1.395,.756,.958,.045,.013)
   box(room,'#594338',x+j*.11,.86,-1.36,.026,.17,.032,.009)
  }
  for(let j=0;j<7;j++){
   const bx=x-.58+j*.115,ht=.28+(j%3)*.033
   box(room,['#536d80','#9f6150','#78846a','#d8be90'][j%4],bx,1.27+ht/2,-1.64,.106,ht,.242,.009)
   box(room,cream,bx,1.36,-1.514,.094,.018,.006,.001)
  }
  cyl(room,'#b77954',x+.44,1.388,-1.59,.155,.24,.11)
  for(let j=0;j<9;j++){const a=j*2.4,leaf=mesh(room,new T.SphereGeometry(.1,10,7),'#507653',x+.44+Math.cos(a)*.107,1.61+(j%3)*.057,-1.59+Math.sin(a)*.112);leaf.scale.set(.52,1.68,.46);leaf.rotation.z=Math.cos(a)*.92}
  const poster=group(room,side*3.76,3,1.57);poster.rotation.y=-side*pi/2
  box(poster,wood,0,0,0,1.28,1.84,.07)
  box(poster,'#fff5dc',0,0,.045,1.2,1.76,.028)
  text(poster,side<0?'值日安排':'音乐园地',0,.639,.065,1,.217,'#854236',125)
  const rows=side<0?['周一  第一组','周二  第二组','周三  第三组','周四  第四组','周五  第五组']:['聆听与欣赏','歌唱与律动','器乐与合奏','创作与实践','班级音乐会']
  rows.forEach((v,i)=>text(poster,v,0,.32-.22*i,.066,.85,.146,'#345563',114))
 }
 box(room,wood,0,1.43,-1.882,3.81,.052,.219,.01)
 box(room,'#414841',1.46,1.50,-1.842,.249,.078,.117,.014)
 for(let j=0;j<4;j++)box(room,['#faf6de','#efb6b4','#b9d6ef','#fadc8f'][j],-.9+j*.14,1.477,-1.83,.115,.027,.025,.009)
 const clock=group(room,0,4.24,-1.93)
 for(let [r,z,c] of [[.646,0,wood],[.593,.065,gold],[.531,.12,cream]])cyl(clock,c,0,0,z,r,.12).rotation.x=pi/2
 for(let j=0;j<60;j++){let a=j*pi/30;box(clock,navy,.467*Math.sin(a),.467*Math.cos(a),.19,.012,j%5?.023:.06,.014).rotation.z=-a}
 ;[20,35,40,45,90].forEach((n,i)=>{let a=pi*2*i/5;text(clock,String(n),Math.sin(a)*.35,Math.cos(a)*.35,.214,.185,.139,navy,520)})
 const hand=group(clock,0,0,.205)
 box(hand,red,0,.18,0,.033,.413,.03);ball(clock,navy,0,0,.24,.052)
 const plaque=group(room,0,4.24,-1.76),timber=box(plaque,'#985730',0,0,0,3.64,.48,.14,.065)
 const surface=document.createElement('canvas');surface.width=1536;surface.height=208
 const ink=surface.getContext('2d'),map=new T.CanvasTexture(surface);map.colorSpace=T.SRGBColorSpace
 const signFace=mesh(plaque,new T.PlaneGeometry(3.57,.432),new T.MeshBasicMaterial({map}),0,0,.072)
 let engraved='',stretch=1,transition=0
 function carve(label){
 engraved=label
 const g=ink.createLinearGradient(0,0,0,208)
 for(const [offset,color] of [[0,'#ecbd83'],[.22,'#d69655'],[.65,'#c38449'],[1,'#af6533']])g.addColorStop(offset,color)
 ink.fillStyle=g;ink.fillRect(0,0,1536,208)
 for(let i=0;i<136;i++){
 ink.strokeStyle=i%4?'#6c381619':'#fff7cf27';ink.beginPath()
 for(let x=0;x<=1540;x+=8)ink.lineTo(x,i*1.6+3*Math.sin(x*.011+i*.17)+6*Math.sin(x*.004+i*.07))
 ink.stroke()
 }
 ink.font='bold 112px "Microsoft YaHei", sans-serif'
 const w=ink.measureText(label).width
 stretch=Math.min(1.45,Math.max(.52,(w+160)/1536))
 ink.textAlign='center';ink.textBaseline='middle'
 const lines=[]
 if(w>2260){const chars=Array.from(label),m=Math.ceil(chars.length/2);lines.push(chars.slice(0,m).join(''),chars.slice(m).join(''));ink.font='bold 80px "Microsoft YaHei", sans-serif'}else lines.push(label)
 lines.forEach((line,i)=>{
 const y=lines.length===1?106:57+i*91
 ink.fillStyle='#f8ce95';ink.fillText(line,768,y+5,1420);ink.fillStyle='#48230f';ink.fillText(line,768,y,1420)
 })
 map.needsUpdate=true
 }
 function morphClock(dt){
 const label=document.querySelector('.class-song')?.textContent.trim()||'唐秋鸣音乐课堂'
 if(teaching&&label!==engraved)carve(label)
 transition=low?Number(teaching):T.MathUtils.clamp(transition+(teaching?1:-1)*dt/1.26,0,1)
 const ease=(a,b)=>T.MathUtils.smoothstep(transition,a,b),turn=ease(0,.65),spread=ease(.2,1)
 clock.visible=transition<.65;clock.scale.set(1+.22*Math.sin(turn*pi),Math.max(.002,1-turn),1);clock.rotation.x=-turn*pi*.42
 plaque.visible=transition>.2;const center=new V(0,3.93,-1.76).project(cam),right=new V(1.82,3.93,-1.76).project(cam),left=new V(-1.82,3.93,-1.76).project(cam)
 const fit=Math.max(.15,Math.min(stretch,(.93-Math.abs(center.x))/Math.max(.01,Math.abs(right.x-center.x),Math.abs(center.x-left.x))))
 plaque.scale.set(.26+(fit-.26)*spread,Math.max(.002,ease(.2,.67))*Math.min(1,.72+fit*.4),1)
 plaque.position.y=4.24-.31*spread;plaque.rotation.x=(1-spread)*.68
 signFace.visible=transition>.38
 }
 window.campusInterior={scene,cam}



 for(let i=0;i<30;i++){
  const x=(i-14.5)*.26
  box(room,wood,x,.65,-2.19,.245,.97,.12,.007)
 }
 for(const y of [.22,1.16])box(room,wood,0,y,-2.08,8,.075,.142)
 const deck=group(room,0,0,0)
 function desk(p,x,z,w,h){
  shadow(p,x,.12,z,w*1.45,1.3)
  for(let side of [-1,1])box(p,wood,x+side*(w/2-.14),h*.5,z,.14,h,.47)
  box(p,'#ce8251',x,h-.21,z,w-.19,.32,.59);box(p,'#ffcb85',x,h,z,w,.115,.78,.052)
 }
 const pupils=[]
 function student(x,z,index){
  const p=group(deck,x,.13,z),q=group(p,0,.46,0),skin=['#ffd0ac','#ecaa81','#ffbf92'][index%3],hair=['#3b2931','#202035','#693c2c'][index%3]
  pupils.push({q,p,index});shadow(p,0,.01,0,1.55,1.04)
  box(p,mint,0,.38,-.2,.84,.68,.17,.08)
  for(let j of [-1,1]){ball(p,navy,.18*j,.27,.13,.126,.24,.11);ball(p,white,.18*j,.11,.2,.15,.095,.19)}
  const body=box(q,navy,0,.265,0,.67,.65,.43,.17)
  const collar=box(q,white,0,.485,.19,.32,.19,.08)
  const tie=box(q,red,0,.34,.246,.094,.26,.04)
  const head=group(q,0,.96,0)
  const glasses=group(head,0,.008,.41)
  for(let side of [-1,1])mesh(glasses,new T.TorusGeometry(.113,.012,8,32),navy,.16*side,0,0)
  box(glasses,navy,0,.015,0,.089,.018,.018)
  pupils.at(-1).glasses=glasses
  if(index===1){ball(head,red,.31,.404,.27,.113,.071,.068);ball(head,red,.198,.404,.306,.082,.064,.061)}
  if(index===3)ball(head,hair,.392,.28,-.25,.21,.28,.216)
  Object.assign(pupils.at(-1),{body,head,tie})
  ball(head,skin,0,0,0,.445,.438,.408)
  for(let side of [-1,1]){
   ball(head,skin,side*.416,-.02,0,.086,.109,.07)
   ball(head,dark,side*.163,.006,.385,.041,.061,.026)
   ball(head,white,side*.167,.028,.411,.014)
   ball(head,'#f79282',side*.263,-.089,.33,.065,.03,.017)
   ball(q,navy,.34*side,.31,.124,.109,.246,.12).rotation.x=-.61
   ball(q,skin,.3*side,.18,.34,.102)
  }
  mesh(head,new T.TorusGeometry(.077,.012,6,18,pi*.74),dark,0,-.063,.408).rotation.z=pi*1.13
  ball(head,hair,0,.221,-.054,.47,.306,.456)
  for(let k=-2;k<=2;k++)ball(head,hair,k*.145,.29+.055*Math.cos(k+.5),.266-.029*k*k,.174,.137,.123).rotation.z=-.47
  if(index%2){for(let side of [-1,1])ball(head,hair,side*.388,.268,-.19,.16,.177,.164)}
  desk(deck,x,z+.48,1.22,.72);box(deck,white,x,.804,z+.49,.67,.052,.427).rotation.y=.11
  box(deck,gold,x+.35,.843,z+.52,.038,.034,.364).rotation.y=.42
 }
 student(-2.36,-.28,0);student(-.86,-.45,1);student(.86,-.45,2);student(2.36,-.28,3)
 const piano=group(room,0,0,.07)
 shadow(piano,0,.126,0,6,3)
 for(let x of [-1.46,1.46]){box(piano,navy,x,.71,.42,.195,1.19,.2);ball(piano,gold,x,.174,.42,.115)}
 box(piano,'#162436',0,1.39,-.25,3.66,2.42,1.03,.145)
 box(piano,navy,0,2.61,-.25,3.86,.155,1.14)
 box(piano,navy,0,1.22,.63,3.8,.194,1.01)
 box(piano,gold,0,1.52,.311,3.52,.045,.06)
 for(let j=0;j<22;j++){box(piano,white,(j-10.5)*.157,1.36,.739,.15,.112,.733,.014);if(![2,6].includes(j%7)&&j<21)box(piano,'#151425',(j-10)*.157,1.45,.6,.095,.115,.439,.016)}
 for(let side of [-1,1]){
  let page=group(piano,.362*side,2.063,.34);page.rotation.y=side*.14
  box(page,cream,0,0,0,.706,.84,.04)
  for(let k=0;k<10;k++)box(page,navy,0,.312-k*.061,.026,.57,.009,.01)
  for(let k=0;k<6;k++)ball(page,dark,-.239+k*.093,.24-k*.065,.038,.026,.02,.012)
 }
 const lectern=group(room,0,0,1.89)
 box(lectern,wood,0,.5,0,3.92,.8,.84,.09);box(lectern,wood,0,.205,0,4.13,.16,1)
 box(lectern,'#ffcd8f',0,.946,0,4.23,.16,1.09,.07)
 let books=[]
 for(let i=0;i<4;i++){
  let b=group(lectern,(i-1.5)*.945,1.075,0);books.push(b)
  const c=[mint,red,navy,'#875494'][i];b.rotation.x=-.18
  box(b,cream,0,.046,0,.79,.114,.78)
  for(let a of [0,.12])box(b,c,0,a,0,.84,.03,.84)
  box(b,c,-.405,.062,0,.055,.158,.853)
  for(let z of [-.33,.33])box(b,gold,0,.143,z,.68,.011,.017)
  text(b,['教材','教案','聆听素材','参考资料'][i],0,.15,.017,.7,.28,white,176).rotation.x=-pi/2
  b.traverse(v=>v.userData.book=i)
 }
 for(const x of [-3.48,3.48]){
  shadow(room,x,.124,.95,1.13,.99);cyl(room,'#e57252',x,.422,.95,.35,.574,.244)
  for(let j=-2;j<3;j++)ball(room,j%2?'#36886b':'#8cb758',x+.111*j,1.04-.032*j*j,.93+.064*j,.121,.439,.172).rotation.z=-j*.37
 }
 for(let i=0;i<4;i++){
  const b=books[i]
  for(let x of [-.316,.316])for(let z of [-.287,.287])ball(b,gold,x,.147,z,.026,.009,.026)
  box(b,gold,-.32,.148,0,.011,.008,.55)
  for(let z of [-.222,.222])box(b,cream,0,.15,z,.31,.007,.008)
 }
 for(let x of [-1.69,1.69]){
  const ledge=group(room,x,4.25,-2.12)
  for(let i=-1;i<=1;i++){
   const h=.29+.15*Math.cos(i*3)
   box(ledge,cream,i*.24,.6-h*.5,0,.013,h,.022)
   const star=group(ledge,i*.24,.59-h,.036)
   for(let j=0;j<5;j++){let a=j*2*pi/5;box(star,gold,.05*Math.sin(a),.05*Math.cos(a),0,.066,.124,.055).rotation.z=-a}
  }
 }
 const tutor=group(room,-5,.14,-1.15),coat='#27354a',skin='#f2b58d',hair='#242636'
 shadow(tutor,0,.012,0,1.4,.71)
 const suit=group(tutor,0,1,0),face=group(suit,0,1.13,0)
 box(suit,coat,0,.29,0,.79,.99,.474,.14)
 const trim='#445369',stitch='#78899a'
 for(const side of [-1,1]){
  const collar=box(suit,trim,.142*side,.71,.237,.135,.29,.069,.025)
  collar.rotation.z=-.53*side
  box(suit,stitch,.25*side,.169,.251,.165,.016,.018,.005).rotation.z=.21*side
  box(suit,'#1e2737',.25*side,.075,.235,.174,.16,.032,.024)
  ball(suit,coat,.344*side,.59,0,.189,.198,.223)
 }
 for(let j=0;j<5;j++)ball(suit,'#a0adbb',.034,.52-.13*j,.268,.016,.016,.009)
 ball(suit,'#dfb098',0,.81,0,.204,.19,.169)
 box(suit,'#474350',0,.29,.232,.248,.934,.052)
 box(suit,'#dfc69c',0,.37,.267,.018,.72,.024)
 for(const side of [-1,1]){
  box(suit,navy,.176*side,.594,.229,.124,.43,.072).rotation.z=-side*.39
  const leg=group(tutor,.199*side,.98,0)
  box(leg,'#19233a',0,-.4,0,.32,.932,.36,.11)
  box(leg,'#efe9d9',0,-.846,.063,.351,.21,.51,.087)
  const arm=group(suit,.408*side,.621,0)
  box(arm,coat,0,-.32,0,.245,.737,.32,.111)
  box(arm,trim,0,-.635,0,.245,.102,.295,.044)
  ball(arm,skin,0,-.754,0,.105,.122,.087)
  for(let j=0;j<4;j++)ball(arm,skin,(j-1.5)*.043,-.827,.025,.026,.071-.009*Math.abs(j-1),.041)
  ball(arm,skin,-side*.087,-.75,.056,.046,.078,.049).rotation.z=.48*side
  box(leg,'#bcc4cf',0,-.925,.085,.354,.064,.5,.029)
  for(let k=0;k<3;k++)box(leg,'#a0abbb',0,-.77,.129+k*.048,.167,.016,.024,.007)
  if(side===1){tutor.userData.right=arm;tutor.userData.r=leg}
  else{tutor.userData.left=arm;tutor.userData.l=leg}
 }
 ball(face,skin,0,0,0,.507,.531,.46)
 ball(face,hair,0,.256,-.072,.539,.364,.48)
 ball(face,hair,0,.435,.207,.476,.174,.208).rotation.z=.105
 for(let side of [-1,1]){
  ball(face,hair,side*.45,.183,.02,.075,.227,.24)
  ball(face,skin,side*.487,-.024,.002,.105,.138,.081)
  box(face,hair,side*.195,.179,.441,.182,.029,.03,.01).rotation.z=-.08*side
  ball(face,dark,side*.19,.061,.439,.038,.058,.025)
  ball(face,'#fff7eb',side*.19+.012,.08,.464,.011,.014,.007)
  ball(face,'#d69176',side*.504,-.025,.068,.053,.079,.029)
  for(let j=0;j<4;j++)ball(face,'#62606a',side*(.457+.008*j),.165+.024*j,.14,.015,.078,.023).rotation.z=side*.2
  const frame=group(face,side*.208,.052,.469)
  const lens=new T.MeshStandardMaterial({color:0xaccad8,roughness:.17,transparent:true,opacity:.13,depthWrite:false})
  box(frame,lens,0,0,0,.31,.21,.012,.005)
  box(frame,'#b5bbc4',side*.165,.04,.015,.021,.039,.016,.005)
  for(let j of [-1,1]){
   box(frame,dark,0,.119*j,0,.337,.026,.031)
   box(frame,dark,.161*j,0,0,.025,.222,.031)
  }
  box(frame,dark,.211*side,.028,-.224,.022,.035,.489).rotation.y=-side*.31
 }
 box(face,dark,0,.069,.476,.098,.026,.031)
 ball(face,skin,0,-.042,.44,.06,.064,.071)
 for(let j=0;j<13;j++){
  const x=j/12-.5
  ball(face,j%4?'#303241':'#434551',x*.78,.39+.075*Math.cos(x*4),.26-.19*x*x,.09,.116,.146).rotation.z=.49
 }
 const mouth=ball(face,'#993f37',0,-.181,.436,.09,.016,.017)
 let talk='',teaching=false,enter=0,fly=false,flight=0,studentId=1,focusSlide=false
 const frames=books.map(b=>{
  const cover=group(b,-.403,.115,0)
  for(const child of [...b.children])if(child!==cover&&child.position.y>=.115){
   b.remove(child);cover.add(child);child.position.x+=.403;child.position.y-=.115
  }
  box(cover,'#fff4d6',.4,-.024,0,.78,.024,.779)
  cover.traverse(o=>o.userData.book=b.userData.book)
  return cover
 })
 const sheet=document.createElement('canvas');sheet.width=1024;sheet.height=640
 const pen=sheet.getContext('2d'),paperMap=new T.CanvasTexture(sheet)
 paperMap.colorSpace=T.SRGBColorSpace
 const vellum=new T.MeshBasicMaterial({map:paperMap,toneMapped:false,transparent:true,depthWrite:true})
 let folded=null
 function grain(wide){
  if(folded===wide)return
  folded=wide
  const g=pen.createLinearGradient(0,0,1024,0)
  for(const [offset,color] of (wide?[[0,'#e5d8bf'],[.04,'#fff9ed'],[.39,'#fcf6e8'],[.484,'#e7d8c1'],[.5,'#bba88e'],[.52,'#eee2cd'],[.58,'#fff9ec'],[.95,'#fbf5e7'],[1,'#e6d5bd']]:[[0,'#d5bea8'],[.06,'#fdf5e8'],[.95,'#fff8ec'],[1,'#e8d6c0']]))g.addColorStop(offset,color)
  pen.fillStyle=g;pen.fillRect(0,0,1024,640)
  const img=pen.getImageData(0,0,1024,640)
  for(let i=0;i<img.data.length;i+=4){const n=Math.random()*6-3;for(let j=0;j<3;j++)img.data[i+j]+=n}
  pen.putImageData(img,0,0);paperMap.needsUpdate=true
 }
 const leaves=books.map(b=>{
  const page=mesh(b,new T.PlaneGeometry(1.598,.777),vellum,-.403,.164,0)
  page.rotation.x=-pi/2;page.visible=false;page.userData.book=b.userData.book
  return page
 })


 const standing=pupils.map(({p},i)=>({x:p.position.x,z:p.position.z,arm:group(p,.34,.97,0)}))
 for(const {arm} of standing){box(arm,navy,0,.191,0,.165,.396,.164,.064);ball(arm,'#ffca9b',0,.431,0,.098)}
 set.book=(value,id)=>{fly=value;selected=id;dirty=1}
 set.lesson=(value,zoom=false)=>{if(value&&!teaching){enter=performance.now();fly=false}teaching=value;focusSlide=zoom;dirty=1}
 set.speak=(role,i=1)=>{talk=role;studentId=i%4;dirty=1}
 const ease=x=>x*x*(3-2*x)
 function perform(t,k){
  const progress=low?1:ease(Math.min(1,Math.max(0,(t-enter-250)/2200))),walk=teaching?progress:0
  tutor.visible=teaching
  const stride=low?0:Math.sin(progress*9*pi)*(1-progress**6)
  tutor.position.x=-5.17+2.83*walk
  tutor.position.y=.145+.036*Math.abs(stride)
  tutor.rotation.y=1.52-1.17*walk
  tutor.userData.l.rotation.x=stride*.41;tutor.userData.r.rotation.x=-stride*.41
  tutor.userData.left.rotation.x=-stride*.32;tutor.userData.right.rotation.z=walk*(talk==='teacher'?1.52+.14*Math.sin(t*.004):.44)
  tutor.userData.right.rotation.x=.42*walk
  face.rotation.y=.095*Math.sin(t*.001)+.27*(talk==='student'?1:0)
  mouth.scale.y=talk==='teacher'&&!low?.019+.04*Math.abs(Math.sin(t*.014)):.014
  for(let j=0;j<4;j++){
   const {p}=pupils[j],a=standing[j],answer=teaching&&talk==='student'&&studentId===j
   p.rotation.y+=((answer?(j<2?.91:-.91):teaching?pi-.107*a.x:0)-p.rotation.y)*k
   p.scale.setScalar(p.scale.x+((teaching?.69:1)-p.scale.x)*k)
   p.position.x+=((teaching?a.x*.71:a.x)-p.position.x)*k
   p.position.y+=((answer?.28:.13)-p.position.y)*k
   a.arm.visible=answer;a.arm.rotation.z=-.4+.08*Math.sin(.006*t)
  }
  flight+=((fly?1:0)-flight)*(low?1:Math.min(1,k*1.56))
  for(let i=0;i<books.length;i++){
   let b=books[i],chosen=i===selected&&!teaching&&phase>=3,amount=i===selected?flight:0
   const height=1.09+(chosen?.115:0)
   const w=host.clientWidth,h=host.clientHeight
   const width=Math.min(1040,w*.88),heightPx=Math.min(655,Math.max(145,h-(h<510?110:212)))
   const depth=1.65,pixel=2*depth*Math.tan(cam.fov*pi/360)/h
   const sx=pixel*width/1.56,sz=pixel*heightPx/.78
   const settle=amount*amount*(3-2*amount)
   const pos=new V(.403*sx,-.112*pixel*70+6*pixel,-depth)
   cam.localToWorld(pos);lectern.worldToLocal(pos)
   b.position.set((i-1.5)*.945,height+.38*Math.sin(amount*pi),0).lerp(pos,settle)
   b.scale.set(1+(sx-1)*settle,1+(pixel*70-1)*settle,1+(sz-1)*settle)
   b.quaternion.setFromAxisAngle(new V(1,0,0),-.18).slerp(cam.quaternion.clone().multiply(new T.Quaternion().setFromAxisAngle(new V(1,0,0),pi/2)),settle)
   frames[i].rotation.z=chosen?.32+(pi-.32)*Math.min(1,amount*1.1):0
   leaves[i].visible=amount>.898
   if(leaves[i].visible){grain(w>680);vellum.opacity=Math.min(1,(amount-.898)*22)}
   if(i===selected&&host.paper&&fly){
    const pt=(x,z)=>b.localToWorld(new V(x,.112,z)).project(cam)
    const a=pt(-1.17,-.38),d=pt(.37,.38),style=host.paper.style
    const parent=host.paper.offsetParent?.getBoundingClientRect()||host.getBoundingClientRect(),r=host.getBoundingClientRect()
    for(const [key,n] of Object.entries({x:(a.x+1)*w/2+r.left-parent.left,y:(1-a.y)*h/2+r.top-parent.top,w:Math.max(1,(d.x-a.x)*w/2),h:Math.max(1,(a.y-d.y)*h/2)}))style.setProperty('--page-'+key,n+'px')
    style.setProperty('--page-alpha',Math.min(1,Math.max(0,(amount-.91)/.08)))
    host.paper.inert=amount<.95
   }

  }
 }
 function projectScreen(){
  if(!teaching||!set.project)return
  cam.updateMatrixWorld()
  const w=host.clientWidth,h=host.clientHeight
  markings.visible=!teaching
  const corners=[[-1,1],[1,1],[1,-1],[-1,-1]].map(([x,y])=>{let v=new V(x*bw/2,by+y*bh/2,bz).project(cam);return [(1+v.x)*w*.5,(1-v.y)*h*.5]})
  set.project(corners)
 }



 const point=new V(),target=new V(),aim=new V(),ray=new T.Raycaster(),ndc=new T.Vector2()
 let phase=0,lesson=0,stage=2,selected=0,minutes=45,t0=0,dirty=1,visible=true
 const low=matchMedia('(prefers-reduced-motion: reduce)').matches
 function size(){
  let w=host.clientWidth,h=host.clientHeight;if(w*h===0)return
  renderer.setPixelRatio(Math.min(devicePixelRatio,1.6));renderer.setSize(w,h,false);cam.aspect=w/h;cam.updateProjectionMatrix();dirty=1
 }
 new ResizeObserver(size).observe(host);new IntersectionObserver(a=>{visible=a[0].isIntersecting;dirty=1}).observe(host)
 function set(p,m,s,t,b){
  phase=p;lesson=m;stage=s;minutes=t;selected=b;dirty=1

 }
 for(const i of pupils)i.body.material=i.body.material.clone()
 let dx=0,dy=0,pan=null,px=0,py=0
 const pane=host.parentElement
 pane.addEventListener('pointerdown',e=>{
 if(!teaching||e.target.closest('button,input,textarea,a,select,summary,.classroom-tools,.lf-ruler,.tm-portal'))return
 pan=[e.clientX,e.clientY,dx,dy,e.pointerId];pane.setPointerCapture(e.pointerId)
 },true)
 pane.addEventListener('pointermove',e=>{if(pan&&pan[4]===e.pointerId){
 dx=T.MathUtils.clamp(pan[2]-(e.clientX-pan[0])/host.clientWidth*2.4,-.65,.65)
 dy=T.MathUtils.clamp(pan[3]+(e.clientY-pan[1])/host.clientHeight*1.6,-.35,.35);dirty=1
 }})
 pane.addEventListener('lostpointercapture',()=>pan=null)
 let route="" ,startAt=0,travel=1,origin=new V(),look=new V(),tone=new T.Color()
 function tick(t){
  requestAnimationFrame(tick)
  if(!visible||(!dirty&&(low||t-t0<30||(fly&&flight>.999&&t-startAt>travel+500&&!teaching&&frames[selected].rotation.z>3.09))))return
  const elapsed=Math.min(.095,Math.max(.016,(t-t0)/1000));t0=t;let now=low?0:t/1000
  let close=phase===2,booksOpen=phase>=3
  let dist=7.68
  if(teaching){
   const narrow=cam.aspect<1,arrival=low?1:Math.min(1,Math.max(0,(t-enter-1700)/1750))
   const distance=focusSlide?Math.max(5.8,6.42/cam.aspect):Math.max(6.24,(10.85-(narrow?4.48*arrival:0))/cam.aspect)
   const x=focusSlide?0:narrow?-.28*(1-arrival):-.32
   point.set(x,focusSlide?2.72:2.63,distance-1.9);target.set(x,focusSlide?2.72:2.63,-1.9)
  }else if(close){point.set(0,4.24,-1.7+Math.max(3.36,2.58/cam.aspect));target.set(0,4.24,-1.93)}
  else if(booksOpen){point.set(0,4.12,2.85);target.set(0,1.1,1.89)}
  else if(phase===1){point.set(.4*Math.sin(now*.4),2.54,Math.max(5.9,11.9/cam.aspect));target.set(0,1.41,0)}
  else{point.set((lesson?-.42:.42)+.12*Math.sin(now*.44),2.76,dist);target.set(0,2.55,0)}
  const id=[phase,lesson,teaching,focusSlide].join('/')
  if(route!==id){origin.copy(cam.position);look.copy(aim);startAt=t;travel=(!route||low)?0:Math.min(4400,1320+origin.distanceTo(point)*195);route=id}
  if(travel&&((phase===2&&origin.z>2.5)||(phase>=3&&origin.y>3.55)))travel=Math.max(3350,travel)
  let u=travel?Math.min(1,(t-startAt)/travel):1,e=u*u*(3-2*u)
  cam.position.lerpVectors(origin,point,e);aim.lerpVectors(look,target,e)
  if(!teaching){dx=dy=0}
  const follow=pan||low?1:1-Math.exp(-9*elapsed)
  px+=(dx-px)*follow;py+=(dy-py)*follow
  if(teaching){cam.position.x+=px;cam.position.y+=py;aim.x+=px*.14;aim.y+=py*.12}
  const lens=booksOpen&&!teaching?Math.min(120,Math.max(34,360/pi*Math.atan(.73/cam.aspect))):!teaching&&phase===0?Math.min(96,Math.max(37,360/pi*Math.atan(.456/cam.aspect))):34
  cam.fov+=(lens-cam.fov)*(low||!travel?1:1-Math.exp(-5*elapsed));cam.updateProjectionMatrix()
  cam.lookAt(aim)
  const k=low?1:1-Math.exp(-3.2*elapsed),blend=low?1:1-Math.exp(-4*elapsed)
  markings.visible=!teaching
  for(const item of pupils){
   item.head.scale.setScalar(T.MathUtils.lerp(item.head.scale.x,[1.14,1.02,.957][stage],blend));item.q.scale.y=T.MathUtils.lerp(item.q.scale.y,[.89,.99,1.105][stage],blend)
   item.body.material.color.lerp(tone.set([['#ea9f31','#ea6961','#489d99','#ea9f31'],['#498cc8','#567cbe','#498cc8','#567cbe'],[navy,navy,navy,navy]][stage][item.index]),blend)
   for(const part of [item.tie,item.glasses]){let on=part===item.tie?stage!==1:stage===2&&item.index===2;part.scale.setScalar(T.MathUtils.lerp(part.scale.x,on?1:.001,blend));part.visible=part.scale.x>.005}
  }
  deck.position.y+=((lesson&&!teaching?-4.7:0)-deck.position.y)*k;piano.position.y+=((lesson&&!teaching?0:-4.7)-piano.position.y)*k
  piano.visible=piano.position.y>-2.7;deck.visible=deck.position.y>-2.7
  const delta=-Math.PI*2*[20,35,40,45,90].indexOf(minutes)/5-hand.rotation.z
  hand.rotation.z+=Math.atan2(Math.sin(delta),Math.cos(delta))*(low?1:1-Math.exp(-5*elapsed))
  pupils.forEach(({head,index})=>{head.rotation.y=.11*Math.sin(now+index);head.rotation.z=.053*Math.cos(now*1.4+index);head.position.y=.96+.023*Math.cos(now*2+index)})
  brand.position.y+=((teaching?3.525:3.13)-brand.position.y)*k
  brand.scale.setScalar(brand.scale.x+((teaching?.54:1)-brand.scale.x)*k)
  lectern.position.y+=((teaching?-2:0)-lectern.position.y)*k
  cam.updateMatrixWorld();morphClock(elapsed);perform(low?0:t,k);projectScreen()
  renderer.render(scene,cam);dirty=0
 }
 piano.position.y=-4.7;requestAnimationFrame(tick)
 function coord(e){let r=canvas.getBoundingClientRect();ndc.set(2*(e.clientX-r.left)/r.width-1,1-2*(e.clientY-r.top)/r.height);ray.setFromCamera(ndc,cam)}
 function dial(e){coord(e);const q=new V();if(ray.ray.intersectPlane(new T.Plane(new V(0,0,1),1.74),q)){let x=q.x,y=q.y-4.24;if(Math.hypot(x,y)>.12)onClock((Math.atan2(x,y)/2/pi+1)%1*60)}}
 let gesture=null
 canvas.onpointerdown=e=>{if(teaching||fly)return;gesture=[e.clientX,e.clientY];canvas.setPointerCapture(e.pointerId);if(phase===2)dial(e)}
 canvas.onpointermove=e=>{if(gesture&&phase===2)dial(e)}
 canvas.onpointercancel=()=>gesture=null
 canvas.onpointerup=e=>{
  if(!gesture)return
  let dx=e.clientX-gesture[0],dy=e.clientY-gesture[1];gesture=null
  if(teaching)return;if(phase>=3){coord(e);if(flight>.055||Math.hypot(dx,dy)>10||t0-startAt<travel)return
   const hit=ray.intersectObjects(books,true).find(({object})=>{
    for(let p=object;p;p=p.parent)if(!p.visible)return false
    return true
   })
   if(hit)onBook(hit.object.userData.book)}
  else if(phase<2)onScene(dx,dy)
 }
 return set
}
