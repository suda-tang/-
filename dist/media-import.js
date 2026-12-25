import {reportTask,showTasks} from './task-center.js?v=home-attach3';

export function initMediaImport(onUploaded){

 const prompted=new Set();let activeChoice=null;const pendingChoices=[];

 const choiceDialog=document.createElement('dialog');choiceDialog.className='audio-track-check-dialog';choiceDialog.innerHTML='<header><h3>音轨检查</h3><button class="small-button" data-later>稍后处理</button></header><p data-title></p><p>疑似含人声或其他乐器。是否先分离钢琴再转录？</p><footer><button class="small-button" data-choice="original">直接转录</button><button class="small-button" data-choice="separate">分离钢琴后转录</button></footer><p role="status"></p>';document.body.append(choiceDialog);

 const nextChoice=()=>{if(activeChoice||!pendingChoices.length)return;activeChoice=pendingChoices.shift();choiceDialog.querySelector('[data-title]').textContent=activeChoice.scoreTitle||'上传的音视频';choiceDialog.querySelector('header+p+p').textContent=String(activeChoice.detail||'').includes('尚未就绪')?'音轨检查模型尚未就绪。可直接转录，或稍后在任务中心处理。':'疑似含人声或其他乐器。是否先分离钢琴再转录？';choiceDialog.querySelector('[role=status]').textContent='';choiceDialog.showModal();};

 choiceDialog.querySelector('[data-later]').onclick=()=>choiceDialog.close();choiceDialog.addEventListener('close',()=>{activeChoice=null;nextChoice();});

 choiceDialog.querySelectorAll('[data-choice]').forEach(button=>button.onclick=async()=>{button.disabled=true;try{const response=await fetch('/api/media/choice',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({digest:activeChoice.digest,choice:button.dataset.choice})});if(!response.ok)throw Error('提交失败，请在任务中心重试');choiceDialog.close();showTasks();}catch(error){choiceDialog.querySelector('[role=status]').textContent=error.message;}finally{button.disabled=false;}});

 document.addEventListener('cloud-jobs-update',event=>{for(const task of event.detail||[]){if(task.kind==='transcription'&&task.status==='needs_review'&&!prompted.has(task.id)){prompted.add(task.id);pendingChoices.push(task);}}nextChoice();});

 const taskId=prefix=>prefix+'-'+Date.now()+'-'+Math.random().toString(36).slice(2);

 const section=document.querySelector('.score-import'),actions=document.createElement('div');actions.className='media-import-actions';

 actions.innerHTML='<button class="small-button" type="button" data-photos>照片组</button><button class="small-button" type="button" data-media>音视频</button><input type="file" data-photo-input accept="image/jpeg,image/png,image/webp,image/heic" multiple hidden><input type="file" data-media-input accept="audio/*,video/*" multiple hidden>';

 section.querySelector('.upload').after(actions);

 const dialog=document.createElement('dialog');dialog.className='photo-book-dialog';dialog.innerHTML='<header><h3>整理照片</h3><button type="button" class="small-button" data-close>关闭</button></header><input class="photo-book-name" aria-label="曲谱名称" placeholder="曲谱名称"><ol class="photo-pages"></ol><footer><button type="button" class="small-button" data-add>继续添加</button><button type="button" class="primary" data-submit>开始识谱</button></footer><p role="status"></p>';document.body.append(dialog);

 const photoInput=actions.querySelector('[data-photo-input]'),mediaInput=actions.querySelector('[data-media-input]');let photos=[],working=false;

const modes=document.createElement('div')
modes.setAttribute('role','group');modes.setAttribute('aria-label','谱面类型')
modes.style.cssText='display:flex;gap:6px;padding:4px;background:#8881;border-radius:15px;margin:10px 0'
let numbered=false
function format(value){
 numbered=value
 for(const [i,b] of [...modes.children].entries()){
  const selected=!!i===value;b.setAttribute('aria-pressed',String(selected))
  b.style.cssText='flex:1;padding:10px;border:none;border-radius:12px;cursor:pointer;background:'+(selected?'white;color:#874357;box-shadow:0 2px 7px #0001':'transparent;color:inherit')
 }
}
for(const text of ['五线谱','简谱']){
 const b=document.createElement('button');b.textContent=text;b.type='button';b.onclick=()=>{if(!working)format(text==='简谱')};modes.append(b)
}
format(false);dialog.querySelector('.photo-book-name').after(modes)
async function numberedImage(photo){
 const src=new Image();src.src=photo.url;await src.decode()
 const c=document.createElement('canvas'),scale=Math.min(1,2880/Math.max(src.naturalWidth,src.naturalHeight))
 c.width=Math.round(src.naturalWidth*scale);c.height=Math.round(src.naturalHeight*scale)
 const g=c.getContext('2d');g.fillStyle='white';g.fillRect(0,0,c.width,c.height);g.drawImage(src,0,0,c.width,c.height)
 const img=g.getImageData(0,0,c.width,c.height),a=img.data
 // Estimate slow changes in lighting without erasing octave dots or time lines.
 const small=document.createElement('canvas');small.width=Math.ceil(c.width/72);small.height=Math.ceil(c.height/72)
 const sg=small.getContext('2d');sg.drawImage(c,0,0,small.width,small.height)
 g.drawImage(small,0,0,c.width,c.height)
 const field=g.getImageData(0,0,c.width,c.height).data
 for(let i=0;i<a.length;i+=4){
  const light=Math.max(105,(field[i]+2*field[i+1]+field[i+2])/4)
  const y=(a[i]+2*a[i+1]+a[i+2])/4
  a[i]=a[i+1]=a[i+2]=(y*245/light-10)*1.05
 }
 g.putImageData(img,0,0)
 const blob=await new Promise(resolve=>c.toBlob(resolve,'image/jpeg',.97))
 if(!blob)throw Error('简谱页面无法转换')
 return new File([blob.slice(0,2),new Uint8Array([255,254,0,8,106,105,97,110,112,117]),blob.slice(2)],'numbered.jpg',{type:'image/jpeg'})
}
const mediaDialog=document.createElement('dialog')
mediaDialog.style.cssText='width:min(90vw,465px);border:none;border-radius:22px;padding:22px;color:#252428;background:#fbfbfc'
mediaDialog.innerHTML='<header style="display:flex;justify-content:space-between;align-items:center"><strong>音视频</strong><button class="small-button">关闭</button></header><input type="text" aria-label="分享链接" placeholder="粘贴抖音、哔哩哔哩等分享链接" style="width:100%;box-sizing:border-box;border-radius:12px;border:1px solid #0002;padding:12px;margin-top:18px"><p role="status" style="overflow-wrap:anywhere;font-size:14px;line-height:1.6"></p><a hidden target="_blank" rel="noopener noreferrer">查看来源</a><p style="font-size:13px;color:#686871"></p><button class="primary" style="width:100%">选取音视频文件</button>'
document.body.append(mediaDialog)
mediaDialog.querySelector('button').onclick=()=>mediaDialog.close()
mediaDialog.querySelector('.primary').onclick=()=>{mediaDialog.close();mediaInput.click()}
const address=mediaDialog.querySelector('input'),info=mediaDialog.querySelector('p'),source=mediaDialog.querySelector('a')
address.oninput=()=>{
 source.hidden=true;source.removeAttribute('href');info.textContent=''
 if(!address.value.trim())return
 try{
  const raw=address.value.match(/https?:\/\/[^\s，。！？；、"'<>]+/i)?.[0]
  const u=new URL(raw)
  if(u.port||u.username||u.password||u.protocol!=='https:')throw Error()
  const hosts={'douyin.com':'抖音','iesdouyin.com':'抖音','bilibili.com':'哔哩哔哩','b23.tv':'哔哩哔哩','kuaishou.com':'快手','xiaohongshu.com':'小红书','xhslink.com':'小红书','youtube.com':'YouTube','youtu.be':'YouTube','vimeo.com':'Vimeo','tiktok.com':'TikTok','weibo.com':'微博','weibo.cn':'微博','v.qq.com':'腾讯视频','music.163.com':'网易云音乐','soundcloud.com':'SoundCloud','music.apple.com':'Apple Music','y.qq.com':'QQ 音乐','ixigua.com':'西瓜视频'}
  const host=Object.keys(hosts).find(h=>u.hostname===h||u.hostname.endsWith('.'+h))
  if(!host)throw Error()
  const id=u.searchParams.get('v')||u.searchParams.get('modal_id')||u.searchParams.get('id')||u.hash.match(/[?&]id=(\d+)/)?.[1]||u.pathname.split('/').filter(Boolean).pop()
  if(!id||id.length>150)throw Error()
  info.textContent=hosts[host]+'　'+id;source.href=u.href;source.hidden=false
 }catch{info.textContent='未识别到支持的 HTTPS 分享链接'}
}
const camera=document.createElement('input')

camera.type='file';camera.accept='image/*';camera.capture='environment'

const snap=document.createElement('button');snap.type='button';snap.textContent='拍照';snap.className='small-button'

dialog.querySelector('header h3').after(snap)

snap.onclick=()=>{if(!working)camera.click()}

camera.onchange=()=>{for(const file of camera.files)photos.push({file,url:URL.createObjectURL(file)});camera.value='';draw()}

async function scan(photo){

 if(working)return

 const im=new Image();im.src=photo.url

 try{await im.decode()}catch{dialog.querySelector('[role=status]').textContent='当前浏览器无法解码这张照片，请改用 JPEG';return}

 const d=document.createElement('dialog');d.style.cssText='width:min(92vw,840px);max-height:94dvh;border:0;padding:16px;border-radius:22px;background:#fafafa;color:#242429'

 d.innerHTML='<header style="display:flex;justify-content:space-between;align-items:center"><strong>拖动四角校正纸面</strong><button class="small-button">取消</button></header><canvas style="display:block;max-width:100%;max-height:65dvh;margin:14px auto;touch-action:none"></canvas><footer style="display:flex;flex-wrap:wrap;gap:8px"><button class="small-button">整页</button><button class="small-button">预览扫描件</button><button class="primary">使用扫描件</button></footer>'

 document.body.append(d);d.classList.add('capture33');d.showModal();d.onclose=()=>d.remove()

 const [cancel,reset,preview,apply]=d.querySelectorAll('button')

 cancel.onclick=()=>d.close()

 const c=d.querySelector('canvas'),ctx=c.getContext('2d'),factor=Math.min(1,2800/Math.max(im.width,im.height))

 const W=Math.round(im.width*factor),H=Math.round(im.height*factor)

 const src=document.createElement('canvas');src.width=W;src.height=H

 const sx=src.getContext('2d');sx.drawImage(im,0,0,W,H)

 const raw=sx.getImageData(0,0,W,H).data

 let corners=[[0,0],[W,0],[W,H],[0,H]],drag=-1,result=null

 const radius=()=>Math.max(W,H)*.023

 function drawPage(){

  result=null;preview.textContent='预览扫描件';c.width=W;c.height=H;ctx.drawImage(src,0,0)

  ctx.lineWidth=radius()/4;ctx.strokeStyle='#874357';ctx.beginPath()

  for(const p of corners)ctx.lineTo(...p)

  ctx.closePath();ctx.stroke();ctx.fillStyle='#874357'

  for(const p of corners){ctx.beginPath();ctx.arc(...p,radius(),0,Math.PI*2);ctx.fill()}

 }

 function point(e){const r=c.getBoundingClientRect();return [Math.min(W,Math.max(0,(e.clientX-r.left)*W/r.width)),Math.min(H,Math.max(0,(e.clientY-r.top)*H/r.height))]}

 c.onpointerdown=e=>{if(result)return;const [x,y]=point(e);const dist=corners.map(([a,b])=>Math.hypot(x-a,y-b));drag=dist.indexOf(Math.min(...dist));c.setPointerCapture(e.pointerId)}

 c.onpointermove=e=>{if(drag>=0){corners[drag]=point(e);drawPage()}}

 c.onlostpointercapture=c.onpointerup=c.onpointercancel=()=>drag=-1

 reset.onclick=()=>{corners=[[0,0],[W,0],[W,H],[0,H]];drawPage()}

 function render(){

  const [[a,b],[j,k],[l,m],[n,o]]=corners

  const edges=corners.map(([x,y],i)=>[corners[(i+1)%4][0]-x,corners[(i+1)%4][1]-y])

  if(edges.some(([x,y],i)=>x*edges[(i+1)%4][1]-y*edges[(i+1)%4][0]<W*H*.006)){d.querySelector('strong').textContent='请按顺时针排列四角';return false}

  const length=i=>Math.hypot(...edges[i])

  const w=Math.round((length(0)+length(2))/2),h=Math.round((length(1)+length(3))/2)

  const dx=a-j+l-n,dy=b-k+m-o,det=(j-l)*(o-m)-(n-l)*(k-m)

  const g=(dx*(o-m)-dy*(n-l))/det,q=((j-l)*dy-(k-m)*dx)/det

  c.width=w;c.height=h;result=ctx.createImageData(w,h)

  const pixels=result.data

  for(let y=0;y<h;y++)for(let x=0;x<w;x++){

   const u=x/w,v=y/h,t=1+g*u+q*v

   const X=Math.min(W-1,Math.max(0,Math.round((a+(j-a+g*j)*u+(n-a+q*n)*v)/t)))

   const Y=Math.min(H-1,Math.max(0,Math.round((b+(k-b+g*k)*u+(o-b+q*o)*v)/t)))

   const at=4*(Y*W+X),to=4*(y*w+x),grey=(raw[at]*.3+raw[at+1]*.59+raw[at+2]*.11-28)*1.27

   pixels[to]=pixels[to+1]=pixels[to+2]=grey;pixels[to+3]=255

  }

  ctx.putImageData(result,0,0);preview.textContent='调整四角';return true

 }

 preview.onclick=()=>result?drawPage():render()

 apply.onclick=()=>{if(!result&&!render())return;apply.disabled=true;c.toBlob(blob=>{

  if(!d.open||!blob||working)return

  const file=new File([blob],photo.file.name.replace(/\.[^.]+$/,'')+'.jpg',{type:'image/jpeg'})

  URL.revokeObjectURL(photo.url);photo.file=file;photo.url=URL.createObjectURL(file);d.close();draw()

 },'image/jpeg',.96)}

 drawPage()

}

 function draw(){hero33.hidden=photos.length>0;const list=dialog.querySelector('ol');list.replaceChildren();photos.forEach((photo,index)=>{const row=document.createElement('li'),image=document.createElement('img'),label=document.createElement('span');image.src=photo.url;image.alt=`第 ${index+1} 页`;label.textContent=`${index+1}. ${photo.file.name}`;const pick=document.createElement('input');pick.type='checkbox';pick.checked=photo.selected!==false;pick.disabled=working;pick.setAttribute('aria-label','包含第 '+(index+1)+' 页');pick.onchange=()=>{photo.selected=pick.checked;draw()};row.append(image,label);label.prepend(pick);image.style.opacity=pick.checked?1:.45;image.style.cursor='zoom-in';image.onclick=()=>scan(photo);const edit=document.createElement('button');edit.type='button';edit.className='small-button';edit.textContent='扫描';edit.disabled=working;edit.onclick=image.onclick;label.append(document.createElement('br'),edit);

  for(const [text,delta] of [['上移',-1],['下移',1],['移除',0]]){const button=document.createElement('button');button.type='button';button.textContent=text;button.className='small-button';button.disabled=working||(delta<0&&index===0)||(delta>0&&index===photos.length-1);button.onclick=()=>{if(delta)[photos[index],photos[index+delta]]=[photos[index+delta],photos[index]];else{URL.revokeObjectURL(photos[index].url);photos.splice(index,1);}draw();};decorate33(button,delta<0?"up":delta>0?"down":"trash");row.append(button);}list.append(row);});const count=photos.filter(p=>p.selected!==false).length;const go=dialog.querySelector('[data-submit]');go.hidden=!photos.length;go.disabled=working||!count;go.textContent=count?'合成识谱（'+count+' 页）':'请选页';}

 actions.querySelector('[data-photos]').onclick=()=>{draw();dialog.showModal();};actions.querySelector('[data-media]').onclick=()=>mediaDialog.showModal();dialog.querySelector('[data-add]').onclick=()=>photoInput.click();dialog.querySelector('[data-close]').onclick=()=>dialog.close();

 photoInput.onchange=()=>{if(working)return;for(const file of photoInput.files)photos.push({file,url:URL.createObjectURL(file)});photoInput.value='';if(!dialog.open)dialog.showModal();draw();};

 async function upload(file,path,id){if(file.size>(path==='/api/media'?200:20)*1024*1024)throw Error('文件过大');return new Promise((resolve,reject)=>{const xhr=new XMLHttpRequest(),started=performance.now();let realProgress=1,pulse=0;

  const tick=()=>{const elapsed=performance.now()-started;const ceiling=realProgress>2?Math.min(88,realProgress+4):Math.min(12,2+elapsed/900);pulse=ceiling;reportTask(id,{progress:pulse,detail:realProgress>2?`正在上传 ${file.name}`:`正在连接上传服务 · ${file.name}`});};

  tick();const timer=setInterval(tick,420);const finish=()=>clearInterval(timer);xhr.open('POST',path);xhr.setRequestHeader('Content-Type','application/octet-stream');xhr.setRequestHeader('X-Score-Name',encodeURIComponent(file.name));xhr.setRequestHeader('X-Media-Type',file.type||'');xhr.upload.onloadstart=()=>reportTask(id,{progress:2,detail:`开始上传 · ${file.name}`});xhr.upload.onprogress=e=>{realProgress=e.lengthComputable?Math.max(3,e.loaded/e.total*86):Math.max(realProgress,3);reportTask(id,{progress:realProgress,detail:e.lengthComputable?`上传 ${Math.round(e.loaded/e.total*100)}% · ${file.name}`:`正在上传 · ${file.name}`});};xhr.onerror=()=>{finish();reject(Error('上传连接中断'));};xhr.onload=()=>{finish();let result;try{result=JSON.parse(xhr.responseText);}catch{return reject(Error(xhr.status===404?'音视频服务尚未启用，请重启本机服务后重试':'服务器返回了无法读取的结果'));}if(xhr.status>=300)return reject(Error(result.error||'上传失败'));reportTask(id,{progress:94,detail:'上传完成，正在加入转录队列'});resolve(result);};xhr.send(file);});}

 let mediaQueue=Promise.resolve();const submit33=files=>{if(!files.length)return;showTasks();for(const file of files){const id=taskId('media');reportTask(id,{label:file.name,kind:'transcription',status:'queued',progress:0,detail:'等待上传'});mediaQueue=mediaQueue.then(async()=>{try{reportTask(id,{status:'running',progress:1,detail:'准备上传'});const result=await upload(file,'/api/media',id);reportTask(id,{status:'complete',progress:100,digest:result.id,detail:'上传完成，已加入转录队列'});await onUploaded({...result,media:true});}catch(error){reportTask(id,{status:'failed',detail:error.message});}});}};

const skin=document.createElement('style')
skin.textContent=`
html body.studio dialog.capture33{--ink:#302630;--blue:#874357;position:fixed!important;inset:0!important;margin:auto!important;width:min(536px,calc(100vw - 24px))!important;max-width:none!important;max-height:92dvh!important;height:fit-content!important;box-sizing:border-box;padding:22px!important;border:1px solid #ffffffbf!important;border-radius:32px!important;background:linear-gradient(145deg,#ffffffed,#f6ecede8 55%,#f6f6f8ed)!important;backdrop-filter:saturate(155%) blur(32px);color:var(--ink)!important;box-shadow:0 24px 85px #14203c45,inset 0 1px 2px white!important;overflow:auto;overscroll-behavior:contain;font:15px/1.45 -apple-system,BlinkMacSystemFont,"Microsoft YaHei",sans-serif}
.capture33:not([open]){display:none!important}
.capture33[open]::backdrop{background:#111c3447!important;backdrop-filter:blur(9px)}
html body.studio .capture33 :is(header,footer){display:flex!important;align-items:center;justify-content:space-between;gap:10px;position:static!important;padding:0!important;margin:0!important;background:none!important;border:0!important}
html body.studio .capture33 header{margin-bottom:18px!important}
html body.studio .capture33 header :is(h3,strong){font-size:21px!important;letter-spacing:-.5px;font-weight:650;margin:0!important;color:var(--ink)}
html body.studio .capture33 button{border:0!important;min-width:0!important;min-height:42px!important;padding:0 15px!important;background:#ffffffc9!important;color:#633746!important;border-radius:24px!important;box-shadow:0 1px 4px #1231,inset 0 1px 1px white!important;display:inline-flex!important;align-items:center;justify-content:center;gap:7px;cursor:pointer;transition:transform .18s ease;font-size:14px!important;white-space:nowrap}
.capture33 button svg,.capture33 .crest svg{width:21px;height:21px;flex:none}
html body.studio .capture33 button.primary{background:linear-gradient(#a05c71,#80394f)!important;color:white!important;box-shadow:inset 0 1px 2px #fff6,0 4px 12px #76334a30!important}
html body.studio .capture33 button:disabled{opacity:.46}
.capture33 button:active{transform:scale(.95)}
html body.studio .capture33 header button{width:42px!important;padding:0!important}
html body.studio .capture33 input:not([type=checkbox]){box-sizing:border-box;width:100%!important;min-width:0!important;margin:0!important;background:#4859770d!important;border:1px solid #54688618!important;box-shadow:inset 0 1px 3px #2341!important;border-radius:15px!important;padding:13px!important;font-size:16px!important;color:#302630!important}
html body.studio .capture33 [role=group]{margin:14px 0!important;padding:4px!important;background:#33496610!important;border-radius:25px!important}
html body.studio .capture33 [aria-pressed=false]{background:transparent!important;box-shadow:none!important}
html body.studio .capture33 [aria-pressed=true]{color:var(--blue)!important}
html body.studio .capture33 .photo-pages{margin:12px 0;max-height:39dvh;overflow:auto;padding:0;display:grid;gap:8px}
html body.studio .capture33 .photo-pages li{display:grid!important;grid-template-columns:60px minmax(0,1fr) repeat(3,38px)!important;align-items:center;gap:4px!important;background:#ffffffa6;border:1px solid #fff;padding:8px!important;border-radius:18px;min-width:0}
html body.studio .capture33 .photo-pages img{width:54px!important;height:72px!important;border-radius:8px;object-fit:contain;background:white}
html body.studio .capture33 li span{min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;font-size:12px!important}
html body.studio .capture33 li button{width:38px!important;padding:0!important;background:transparent!important;box-shadow:none!important}
html body.studio .capture33 li span button{width:auto!important;min-height:32px!important;color:var(--blue)!important}
.capture33 li input{accent-color:#874357;vertical-align:middle;width:18px;height:18px;margin:0 5px 0 0}
.capture33 .crest{display:grid;justify-items:center;gap:6px;text-align:center;padding:22px 12px;background:radial-gradient(ellipse at top left,#e9c5ceab,transparent 75%),linear-gradient(150deg,#fff9,#f2ded265);border-radius:23px;border:1px solid #ffffffdf;margin-bottom:14px}
.capture33 .crest svg{box-sizing:content-box!important;padding:12px;color:#874357;background:#fffc;border-radius:18px;box-shadow:0 5px 12px #46577c16;width:30px;height:30px}
.capture33 .crest strong{font-size:17px}
.capture33 .crest small,.capture33 p{font-size:13px;color:#566379;margin:3px 0 12px}
.capture33 p:empty{display:none}
.capture33 a:not([hidden]){display:inline-flex;color:#813d51;padding:8px 0}
.capture33 :is(audio,video){width:100%;max-height:30dvh;border-radius:16px;margin:8px 0}
html body.studio dialog.capture33 button[hidden],html body.studio dialog.capture33 button.primary[hidden],.capture33 [hidden]{display:none!important}
.capture33 .pair33{display:flex;gap:8px;margin:14px 0}
.capture33 .pair33 button,.capture33 footer button{flex:1}
.capture33 button:focus-visible,.capture33 input:focus-visible{outline:3px solid #874357;outline-offset:2px}
@media(max-width:480px){html body.studio dialog.capture33{padding:16px!important;border-radius:25px!important}html body.studio .capture33 .photo-pages li{grid-template-columns:48px minmax(0,1fr) repeat(3,36px)!important;padding:6px!important}html body.studio .capture33 .photo-pages img{width:44px!important}}
@media(prefers-reduced-motion:no-preference){.capture33[open]{animation:appear33 .4s cubic-bezier(.2,.8,.25,1)}@keyframes appear33{from{opacity:0;translate:0 24px;scale:.965}to{opacity:1;translate:0;scale:1}}}
`
document.head.append(skin)
const icons33={close:'M6 6L18 18M18 6L6 18',camera:'M3 7H7L9 4H15L17 7H21V20H3ZM16 13A4 4 0 1 1 8 13A4 4 0 1 1 16 13',plus:'M5 12H19M12 5V19',up:'M5 15L12 8L19 15',down:'M5 9L12 16L19 9',trash:'M4 6H20M9 6V3H15V6M6 6L7 21H17L18 6M10 10V17M14 10V17',scan:'M4 9V4H9M15 4H20V9M20 15V20H15M9 20H4V15M3 12H21',sound:'M3 10V14M7 6V18M12 3V21M17 8V16M21 10V14'}
const glyph33=k=>'<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="'+icons33[k]+'"/></svg>'
function decorate33(b,k,txt=''){b.title=b.textContent;b.setAttribute('aria-label',b.title);b.innerHTML=glyph33(k)+txt}
for(const d of [dialog,mediaDialog]){d.classList.add('capture33');decorate33(d.querySelector('header button:last-child'),'close')}
dialog.querySelector('h3').textContent='扫描曲谱'
const row33=document.createElement('div');row33.className='pair33';modes.after(row33)
const add33=dialog.querySelector('[data-add]')
row33.append(snap,add33);decorate33(snap,'camera','拍照');decorate33(add33,'plus','选取照片')
const hero33=document.createElement('div');hero33.className='crest';hero33.innerHTML=glyph33('scan')+'<strong>添加曲谱照片</strong><small>支持校正与排序</small>'
row33.after(hero33)
const lead33=document.createElement('div');lead33.className='crest';lead33.innerHTML=glyph33('sound')+'<strong>从录音或视频转谱</strong><small>单个文件上限 200 MB</small>'
address.before(lead33);address.placeholder='粘贴分享链接，查看来源'
const play33=document.createElement('section');mediaDialog.querySelector('.primary').before(play33)
const start33=document.createElement('button');start33.className='primary';start33.style.cssText='width:100%;margin-top:10px';start33.textContent='开始转录';start33.hidden=true
mediaDialog.append(start33)
let clips33=[],urls33=[]
function release33(){for(const u of urls33)URL.revokeObjectURL(u);urls33=[];play33.replaceChildren();clips33=[];start33.hidden=true;lead33.hidden=false}
mediaDialog.addEventListener('close',release33)
mediaDialog.querySelector('.primary').onclick=()=>mediaInput.click()
mediaInput.onchange=()=>{const files=[...mediaInput.files];mediaInput.value='';preview33(files)}
function preview33(files){
if(!files.length)return
 release33();clips33=files;lead33.hidden=true
 const select=document.createElement('select');select.setAttribute('aria-label','预览文件');select.style.cssText='width:100%;padding:12px;border-radius:12px;border:none;background:#fff;margin-top:10px;font:inherit'
 const area=document.createElement('div')
 for(const f of files){urls33.push(URL.createObjectURL(f));select.add(new Option(f.name))}
 select.onchange=()=>{const i=select.selectedIndex,f=files[i],player=document.createElement(f.type.startsWith('video/')?'video':'audio');player.controls=true;player.preload='metadata';player.src=urls33[i]
 const a=document.createElement('a');a.href=urls33[i];a.download=f.name;a.textContent='下载原文件';area.replaceChildren(player,a)}
 play33.append(select,area);select.onchange();start33.hidden=false;start33.textContent='开始转录（'+files.length+'）'
}
const folder33=document.createElement('input');folder33.type='file';folder33.multiple=true;folder33.webkitdirectory=true
const match33=document.createElement('button');match33.textContent='在授权文件夹中匹配';match33.hidden=true;match33.type='button'
const matchState=document.createElement('p');matchState.role='status';source.after(match33,matchState)
match33.onclick=()=>folder33.click()
let library33=[]
function find33(){
 if(source.hidden||!info.textContent){match33.hidden=true;matchState.textContent='';return}
 match33.hidden=false
 const id=info.textContent.split('　').pop()
 const files=library33.filter(f=>/^(audio|video)\//.test(f.type)&&f.name.split(/[^a-zA-Z0-9_-]+/).some(t=>t===id||t.startsWith(id+'_')||t.startsWith(id+'-')))
 if(files.length){preview33(files);matchState.textContent='已匹配 '+files.length+' 个文件'}
 else matchState.textContent=library33.length?'未找到同编号的文件，请选择原件':'文件名需包含上方作品编号'
}
address.addEventListener('input',()=>{release33();find33()})
folder33.onchange=()=>{library33=[...folder33.files];folder33.value='';find33()}
mediaDialog.addEventListener('close',()=>{library33=[];address.value='';address.oninput();find33()})
start33.onclick=()=>{const files=clips33.slice();mediaDialog.close();submit33(files)}


 dialog.querySelector('[data-submit]').onclick=async()=>{const chosen=photos.filter(p=>p.selected!==false);if(working||!chosen.length)return;if(chosen.length>40){dialog.querySelector('[role=status]').textContent='每本曲谱最多 40 张照片';return;}working=true;dialog.querySelector('[data-add]').disabled=true;draw();const id=taskId('photos'),name=(numbered?'简谱·':'')+(dialog.querySelector('.photo-book-name').value.trim()||chosen[0].file.name.replace(/\.[^.]+$/,'')).replace(/^简谱·/,'');reportTask(id,{label:name,status:'running',progress:0});

  try{const pages=[];for(const [index,photo] of chosen.entries()){dialog.querySelector('[role=status]').textContent=`上传 ${index+1} / ${chosen.length}`;pages.push((await upload(numbered?await numberedImage(photo):photo.file,'/api/photos',id)).id);}const response=await fetch('/api/photo-books',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({pages,name})});const result=await response.json();if(!response.ok)throw Error(result.error);reportTask(id,{status:'complete',progress:100,digest:result.id,detail:'照片已提交'});chosen.forEach(p=>URL.revokeObjectURL(p.url));photos=photos.filter(p=>!chosen.includes(p));dialog.close();showTasks();await onUploaded({...result,media:true});}

  catch(error){dialog.querySelector('[role=status]').textContent=error.message;reportTask(id,{status:'failed',detail:error.message});}finally{working=false;dialog.querySelector('[data-add]').disabled=false;draw();}

 };draw();

}

