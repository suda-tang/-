import {engravingPlan,engravingChunk} from './engraving-plan.js?v=1';
import { consolidateMidiStaves } from './midi-notation-layout.js';
import { cleanText } from './library.js';
// OSMD 是 1.1 MB 的脚本，而首屏根本用不到它 —— 只有真正要排版谱面时才需要。
// 它原先在 index.html 里同步加载，光这一个就占了首屏传输量的七成，还阻塞渲染。
// 改成按需：第一次排谱时才插入 script，之后复用 window 上的全局对象。
let osmdLoader = null;
function ensureOsmd() {
  if (globalThis.opensheetmusicdisplay?.OpenSheetMusicDisplay) return Promise.resolve();
  if (!osmdLoader) {
    osmdLoader = new Promise((resolve, reject) => {
      const tag = document.createElement('script');
      tag.src = '/vendor/opensheetmusicdisplay.min.js';
      tag.onload = () => resolve();
      tag.onerror = () => { osmdLoader = null; reject(Error('乐谱排版引擎加载失败')); };
      document.head.append(tag);
    });
  }
  return osmdLoader;
}
// ★ 2026-10-10：启动后空闲时预热排版引擎（OSMD 约 1.1 MB）。
//   原来它要等第一次排版才开始下载 + 编译，正好压在「打开曲谱」的关键路径上；
//   预热之后第一次开谱就不必再等它。失败无所谓（真排版时 ensureOsmd 会再试）。
export function warmEngravingEngine(){return ensureOsmd().catch(()=>{});}
// A container that is still hidden reports clientWidth 0. Measuring the
// container therefore collapsed a whole score into a 260 px strip whenever the
// engraving happened before the view switched over — which is exactly what
// happens on a fresh import, on the multi-chunk path, and after a rotation
// while the PDF view was on screen. Always measure the scroll area the sheet
// will actually live in, falling back to the viewport.
export function sheetWidth(container){
  const scroll=container?.closest?.('.sheet-scroll')||null;
  const measured=scroll?.clientWidth||Number(container?.clientWidth)||container?.parentElement?.clientWidth||0;
  const viewport=Math.max(0,Number(globalThis.innerWidth)||0);
  const available=measured>0?measured:Math.max(280,viewport-(viewport<=800?24:60));
  return Math.max(260,Math.round(available-16));
}
async function renderSingleEngraved(container, score) {
  container.replaceChildren();
  const caption = document.createElement('div');
  caption.className = 'notation-note';
  caption.textContent = '正在排版完整乐谱…';
  const sheet = document.createElement('div');
  sheet.className = 'engraved-sheet';
  const width=sheetWidth(container),onsets=new Map();
  for(const event of score.events||[]){if(event.measure<1+(score.measureOffset||0)||event.measure>16+(score.measureOffset||0))continue;if(!onsets.has(event.measure))onsets.set(event.measure,new Set());onsets.get(event.measure).add(event.offset??event.beat);}
  const denseWidth=Math.max(0,...[...onsets.values()].map(times=>times.size*18+130));
  const layoutWidth=score.midiSource||score.meta?.sourceType==='midi'?width:Math.max(width,denseWidth);
  sheet.style.setProperty('width',`${layoutWidth}px`,'important');
  sheet.style.setProperty('--notation-width',`${layoutWidth}px`);
  container.append(caption, sheet);
  // OSMD measures its host while rendering. When the notation panel is still
  // collapsed — a fresh import, or a re-render triggered while the PDF view is
  // on screen — the host measures 0, OSMD bakes the SVG with width="0" and the
  // score stays blank for good. Render through a laid-out staging host on the
  // body in that case, then hand the nodes back to the real container.
  // A generated arrangement can be loaded while its workspace panel is still
  // transitioning in.  In that moment clientWidth may be non-zero even though
  // the element has no laid-out rectangle, and OSMD then produces an empty SVG.
  // Detect the actual box instead of relying on clientWidth alone.
  const rect = container.getBoundingClientRect?.();
  const staged = container.clientWidth <= 0 || !rect || rect.width <= 1 || rect.height <= 1;
  const host = staged ? document.createElement('div') : container;
  if (staged) {
    host.style.cssText = `position:fixed;left:-20000px;top:0;width:${layoutWidth}px;opacity:0;pointer-events:none`;
    host.append(caption, sheet);
    document.body.append(host);
  }
  let stale = false, failure = null;
  await ensureOsmd();
  try {
    const osmd = new opensheetmusicdisplay.OpenSheetMusicDisplay(sheet, {
      backend: 'svg', autoResize: false, drawTitle: !score.measureOffset,
      drawPartNames: false, drawPartAbbreviations: false,
      newSystemFromXML: true, newPageFromXML: false,
      defaultColorMusic:'#443738', defaultColorLabel:'#736367', defaultColorTitle:'#443738'
    });
    const engravingXML=xmlWithMetadata(score.xml, {...score.meta,midiSource:score.midiSource||score.meta?.sourceType==='midi'}, width);
    await osmd.load(engravingXML);
    osmd.Zoom=width<600?.52:width<950?.62:.7;
    Object.assign(osmd.EngravingRules,{SheetTitleHeight:2.4,PageTopMargin:1,TitleTopDistance:1,TitleBottomDistance:2,SystemLeftMargin:8,StaffDistance:9,BetweenStaffDistance:9,MinimumDistanceBetweenSystems:10,MinNoteDistance:2.5,MeasureWidthFactor:1.15});
    if (!host.contains(sheet)) { stale = true; return; }
    osmd.render();
    // Match engraving positions to the same measure-relative onset used by
    // playback/following, including simultaneous notes in both piano staves.
    const partDocument=new DOMParser().parseFromString(engravingXML,'application/xml');const staffParts=[...partDocument.querySelectorAll('score-partwise > part')].flatMap(part=>Array(Math.max(1,Number(part.querySelector('staves')?.textContent)||1)).fill(part.id));
    // ★ 2026-10-10：下面这段以前对**每一个** staffEntry 都把整首曲子的 score.events 全表扫描
    //   三四遍（some / filter+map / findIndex），大曲 5494 个事件 × 上千个 entry ≈ 数千万次比较，
    //   在主线程上形成十几秒的单个长任务 —— 唐老师说的「卡好久好久」就是它。
    //   改成「先按小节建一次索引，再只在该小节的候选里找」，整体降到线性。
    const beatBeats=Number(String(score.timeSignature||'4/4').split('/')[0])||4;
    const eventsByMeasure=new Map();
    for(let i=0;i<score.events.length;i++){const event=score.events[i];let list=eventsByMeasure.get(event.measure);if(!list){list=[];eventsByMeasure.set(event.measure,list);}list.push({index:i,offset:event.offset,beat:event.beat});}
    const measureStarts=new Map();
    const measureStartOf=measure=>{let start=measureStarts.get(measure);if(start!==undefined)return start;
      const list=eventsByMeasure.get(measure);
      if(list&&list.some(e=>e.offset!=null)){start=Infinity;for(const e of list)if(e.offset!=null){const value=e.beat-Number(e.offset);if(value<start)start=value;}if(!Number.isFinite(start))start=(measure-1)*beatBeats;}
      else start=(measure-1)*beatBeats;
      measureStarts.set(measure,start);return start;};
    const chunkMeasures=[...(partDocument.querySelector('score-partwise > part')?.querySelectorAll(':scope > measure')||[])];
    const noteTargets=[];
    osmd.GraphicSheet.MeasureList.forEach((staves, measureIndex) => {
      const sourceMeasure=chunkMeasures[measureIndex];
      const measure=(Number(sourceMeasure?.getAttribute('data-source-measure'))||measureIndex+1)+(score.measureOffset||0);
      const sourceOffset=Number(sourceMeasure?.getAttribute('data-source-offset')||0);
      const measureStart=measureStartOf(measure);
      const candidates=eventsByMeasure.get(measure)||[];
      // 有些谱面（内置示例、MIDI / 部分 OMR 生成谱）的 events 没有 offset 字段，
      // 直接比较会变成 Math.abs(undefined-offset)===NaN，导致整批匹配失败、
      // 音符拿不到 data-index、点击无法跳转。offset 缺失时改用 beat 反推。
      const offsetOf=event=>event.offset!=null&&Number.isFinite(Number(event.offset))?Number(event.offset):Number(event.beat||0)-measureStart;
      for (const [staffIndex,staff] of staves.entries()) for (const entry of staff?.staffEntries || []) {
        const offset = entry.sourceStaffEntry.Timestamp.RealValue * 4+sourceOffset;
        let index = -1;
        for(const candidate of candidates){if(Math.abs(offsetOf(candidate)-offset)<0.0001){index=candidate.index;break;}}
        if(index<0&&score.midiSource){for(const candidate of candidates){if(offsetOf(candidate)<=offset+.0625)index=candidate.index;}}
        if (index < 0) continue;
        for (const voice of entry.graphicalVoiceEntries) for (const note of voice.notes) {
          if (note.sourceNote.isRest()) continue;
          const element = note.getSVGGElement?.();
          if (!element) continue;
          noteTargets.push({element,index,measure,part:staffParts[staffIndex]||'default',midi:Number(note.sourceNote.Pitch?.getHalfTone?.())+12,staffNumber:staffParts.slice(0,staffIndex).filter(p=>p===staffParts[staffIndex]).length+1});
        }
      }
    });
    // ★ 2026-10-10：以前是「给一个音符加 class/属性 → getBBox() → 插入命中区 → 下一个音符」，
    //   也就是「改 DOM → 读布局」交替进行 —— 每一次改动都会让浏览器把整棵 SVG（数千个节点）
    //   重新布局一遍；28 声部的首块上千个音符 ≈ 上千次全量重排，实测在主线程上形成 8.7 秒长任务
    //   （时间线显示它正好落在「正在排版完整五线谱」阶段）。
    //   改成两遍：先把所有包围盒一次量完（此时 DOM 尚未改动，只需布局一次），再统一写入。
    //   .note-event / .pending 只改颜色与光标、不改几何，所以「先量后写」结果与原来一致。
    for(const target of noteTargets)target.box=target.element.getBBox();
    for(const {element,index,measure,part,box,midi,staffNumber} of noteTargets){
      const refs=element.dataset.fingeringNotes?JSON.parse(element.dataset.fingeringNotes):[];if(Number.isFinite(midi)&&!refs.some(n=>n.index===index&&n.part===part&&n.midi===midi))refs.push({index,part,midi,staff:staffNumber});element.dataset.fingeringNotes=JSON.stringify(refs);
      element.classList.add('note-event', 'pending');
      element.dataset.index = String(index);element.dataset.measure=String(measure);element.dataset.part=part;
      element.setAttribute('tabindex','0');element.setAttribute('role','button');
      element.setAttribute('aria-label',`从第 ${measure} 小节此音播放`);
      const hit=document.createElementNS('http://www.w3.org/2000/svg','rect');
      for(const [key,value] of Object.entries({x:box.x-9,y:box.y-8,width:Math.max(24,box.width+18),height:Math.max(36,box.height+16),rx:6,fill:'transparent',class:'score-hit'}))hit.setAttribute(key,value);
      element.prepend(hit);
    }
    const definitions=new Map([...partDocument.querySelectorAll('score-part')].map(p=>[p.id,p.querySelector('part-name')?.textContent||'乐器']));
    for(const svg of sheet.querySelectorAll('svg')){
     const rows=[...svg.querySelectorAll('g.staffline')];
     // 同理：先把每一行的包围盒一次量完，再统一把乐器名写上去，避免「边写边量」反复触发重排。
     const labels=rows.map((row,rowIndex)=>{
      row.dataset.systemStaves=String(staffParts.length);
      const part=staffParts[rowIndex%staffParts.length]||'default',name=definitions.get(part)||'钢琴',box=row.getBBox();
      const staffLines=[...row.querySelectorAll('path')].map(path=>path.getBBox()).filter(line=>line.width>50&&line.height<1);
      return {part,name,box,staffLines};
     });
     for(const {part,name,box,staffLines} of labels){
      const staffTop=staffLines.length?Math.min(...staffLines.map(line=>line.y)):box.y,staffBottom=staffLines.length?Math.max(...staffLines.map(line=>line.y)):box.y+Math.min(box.height,40);
      const text=document.createElementNS('http://www.w3.org/2000/svg','text');text.setAttribute('x',String(Math.max(4,box.x-12)));text.setAttribute('y',String((staffTop+staffBottom)/2+4));text.setAttribute('text-anchor','end');text.setAttribute('font-size','11');text.setAttribute('fill','#736367');text.setAttribute('font-family','system-ui, sans-serif');text.setAttribute('class','staff-instrument-label');text.dataset.part=part;text.textContent=name;svg.append(text);
     }
    }
    // SVG playback targets are already annotated. Do not retain the entire
    // engraving graph alongside every rendered chunk on memory-limited phones.
    const info = [score.meta?.credits, score.meta?.tempo].filter(Boolean).join('　');
    caption.textContent = `${info}`;
  } catch (error) {
    failure = error;
  } finally {
    sheet.style.removeProperty('width');
    if (staged) {
      // Never push our stale nodes back into a container a newer render owns.
      if (!stale && !container.querySelector(':scope > .engraved-sheet')) container.append(caption, sheet);
      else { caption.remove(); sheet.remove(); }
      host.remove();
    }
  }
  if (!failure) return;
  const msg = typeof failure === 'object' && failure !== null ? (failure.message || JSON.stringify(failure)) : String(failure);
  console.warn('OSMD render failed:', msg);
  // Never collapse named instrument parts into a synthetic two-staff piano.
  caption.textContent = `乐谱排版失败：${msg}。请切换"原始 PDF"查看原稿。`;
}

function xmlWithMetadata(xml, metadata = {}, width = 900) {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if(metadata.midiSource)consolidateMidiStaves(doc,width);
  for(const part of doc.querySelectorAll('score-part')){let name=part.querySelector('part-name');if(!name){name=doc.createElement('part-name');part.prepend(name);}if(!name.textContent.trim())name.textContent=part.querySelector('instrument-name')?.textContent||'钢琴';let abbreviation=part.querySelector('part-abbreviation');if(!abbreviation){abbreviation=doc.createElement('part-abbreviation');name.after(abbreviation);}abbreviation.textContent=name.textContent;}
  // --- Sanitize common OMR output defects that crash OSMD ---
  // Fix zero or non-numeric <divisions> (Audiveris sometimes emits 0 on
  // pages where it could not detect staff spacing).
  for (const div of doc.querySelectorAll('divisions')) {
    const value = Number(div.textContent);
    if (!Number.isFinite(value) || value <= 0) {
      // Inherit from a neighbouring measure, or fall back to 1.
      const part = div.closest('part');
      let inherited = 0;
      if (part) for (const d of part.querySelectorAll('divisions')) {
        const v = Number(d.textContent);
        if (v > 0) { inherited = v; break; }
      }
      div.textContent = String(inherited || 1);
    }
  }
  // Remove empty <part> elements (no measures at all) — OSMD throws an
  // opaque object when it encounters a part-list entry without a body.
  for (const part of doc.querySelectorAll('score-partwise > part')) {
    if (!part.querySelector('measure')) {
      const id = part.getAttribute('id');
      part.remove();
      const def = doc.querySelector(`score-part[id="${id}"]`);
      if (def) def.remove();
    }
  }
  // Clean textual fields only: pitches, rhythm, dynamics and musical symbols
  // are left intact. Do not remove legitimate Chinese lyrics or Italian marks.
  // 2026-12-14 实测：在线音频转录（music21 生成）会把 <creator type="composer">Music21</creator>
  // 直接印在谱面右上角，学生看到的是"作曲：Music21"。软件名不是作曲家，必须去掉。
  const SOFTWARE_CREDIT = /^(music21|audiveris|musescore|finale|sibelius|oemer|transkun|musicxml|unknown|anonymous)$/i;
  for(const node of doc.querySelectorAll('credit-words,words,creator,work-title,movement-title,lyric text')){
    const text=cleanText(node.textContent);
    if(!text||SOFTWARE_CREDIT.test(text.trim())){node.remove();continue}
    node.textContent=text;
  }
  // 音频转录自动推测的和弦标记（Emaj7 / Dm7 之类）是机器猜的，经常与原作和声不符，
  // 课堂上会误导学生。只在"没有任何人工和弦标注来源"的转录谱上清除。
  const transcribed = metadata?.sourceType === 'online-transcription' || metadata?.sourceType === 'midi';
  if(transcribed) for(const h of doc.querySelectorAll('harmony')) h.remove();
  metadata={...metadata,title:cleanText(metadata.title),credits:cleanText(metadata.credits)};
  const root = doc.documentElement;
  for(const part of root.querySelectorAll(':scope > part'))if(part.querySelector('unpitched')){
   const definition=[...root.querySelectorAll('score-part')].find(n=>n.id===part.id);
   if(definition?.querySelector('part-name'))definition.querySelector('part-name').textContent='鼓';
   for(const sign of part.querySelectorAll('clef > sign'))sign.textContent='percussion';
  }
  // Keep higher instruments above lower instruments in every generated score.
  // OMR and MIDI imports often retain creation order instead of score order.
  const parts=[...root.querySelectorAll(':scope > part')].map(part=>{const pitches=[...part.querySelectorAll('pitch')].map(p=>{const steps={C:0,D:2,E:4,F:5,G:7,A:9,B:11};return (Number(p.querySelector('octave')?.textContent||4)+1)*12+(steps[p.querySelector('step')?.textContent]??0)+Number(p.querySelector('alter')?.textContent||0);});return {part,count:pitches.length,mean:pitches.length?pitches.reduce((a,b)=>a+b,0)/pitches.length:-Infinity};});
  // Keep higher instruments above lower ones, but never let a fragment decide
  // the order: a stray OMR part holding six notes used to outrank a part with
  // two thousand and print a bass clef above a treble one. Percussion carries no
  // pitch, so it is compared with nothing and printed last.
  const pitched=parts.filter(entry=>entry.count>0),percussion=parts.filter(entry=>entry.count===0);
  const totalNotes=pitched.reduce((sum,entry)=>sum+entry.count,0);
  // The floor is relative: a fixed number of notes would refuse to sort any
  // small score, while a fragment is always a small fraction of the whole.
  const sortable=pitched.length>1&&pitched.every(entry=>entry.count>=Math.max(4,totalNotes*.08));
  const order=sortable?[...pitched].sort((a,b)=>b.mean-a.mean):pitched;
  const arrangement=[...order,...percussion];
  if(parts.length>1&&arrangement.length===parts.length){
   const list=root.querySelector('part-list');
   for(const entry of arrangement){const id=entry.part.getAttribute('id');const definition=list?.querySelector(`score-part[id="${id}"]`);if(definition)list.append(definition);root.append(entry.part);}
  }
  // VexFlow supports 8va/15ma but throws an empty exception for 22ma.
  // Preserve the indication as text rather than changing note pitches.
  for(const shift of doc.querySelectorAll('octave-shift')){
    if(!['8','15'].includes(shift.getAttribute('size')||'8')){
      const words=doc.createElement('words');const size=shift.getAttribute('size');
      words.textContent=shift.getAttribute('type')==='stop'?`${size}ma 结束`:`${size}${shift.getAttribute('type')==='up'?'mb':'ma'}`;shift.replaceWith(words);
    }
  }
  // Imported print-page margins otherwise create large blank areas in the
  // continuous practice view. Keep notation but use screen layout spacing.
  doc.querySelectorAll('page-layout,system-layout').forEach(node=>node.remove());
  let work = Array.from(root.children).find(node => node.localName === 'work');
  if (!work) { work = doc.createElement('work'); root.insertBefore(work, root.firstChild); }
  let title = Array.from(work.children).find(node => node.localName === 'work-title');
  if (!title && metadata.title) { title = doc.createElement('work-title'); work.append(title); }
  // A filename fallback should not erase a meaningful title already present
  // in MusicXML. OCR titles are explicitly marked with ocrTitle.
  if (title && metadata.title && (metadata.ocrTitle || !title.textContent?.trim())) title.textContent = metadata.title;
  if (metadata.credits) {
    let identification = Array.from(root.children).find(node => node.localName === 'identification');
    if (!identification) { identification = doc.createElement('identification'); root.append(identification); }
    const creator = doc.createElement('creator'); creator.setAttribute('type', 'arranger'); creator.textContent = metadata.credits; identification.append(creator);
  }
  // Space notes through the score setting OSMD actually reads, and explicitly
  // wrap narrow screens instead of shrinking a desktop row into the viewport.
  // Auxiliary MIDI voices need timing rests, but drawing every padding rest
  // on the same staff creates stacks of redundant symbols.
  for(const part of root.querySelectorAll(':scope > part')){
   for(const bar of part.querySelectorAll(':scope > measure')){
    const staffNotes=new Map();for(const note of bar.querySelectorAll(':scope > note')){const staff=note.querySelector('staff')?.textContent||'1';if(!staffNotes.has(staff))staffNotes.set(staff,[]);staffNotes.get(staff).push(note);}
    for(const notes of staffNotes.values()){
     const pitched=notes.filter(note=>!note.querySelector('rest'));
     if(!pitched.length)continue;
     const firstVoice=pitched[0].querySelector('voice')?.textContent||'1';
     for(const note of notes)if(note.querySelector('rest')&&((note.querySelector('voice')?.textContent||'1')!==firstVoice||note.querySelector('type')?.textContent==='whole'))note.setAttribute('print-object','no');
    }
   }
   const definition=root.querySelector(`score-part[id="${part.id}"]`),program=Number(definition?.querySelector('midi-program')?.textContent)-1;
   if(program>=32&&program<=39){for(const clef of part.querySelectorAll('clef')){if(clef.querySelector('sign')?.textContent==='G'){clef.querySelector('sign').textContent='F';if(clef.querySelector('line'))clef.querySelector('line').textContent='4';}}}
  }
  root.setAttribute('osmdMeasureWidthFactor','1.15');
  const scoreParts=[...root.querySelectorAll(':scope > part')];
  const maxBars=width<600?2:width<950?3:4;
  for(const part of scoreParts){
   const bars=[...part.querySelectorAll(':scope > measure')];
   bars.forEach((bar,index)=>{
    for(const print of bar.querySelectorAll(':scope > print')){print.removeAttribute('new-system');print.removeAttribute('new-page');}
    if(index&&index%maxBars===0){let print=bar.querySelector(':scope > print');if(!print){print=doc.createElement('print');bar.prepend(print);}print.setAttribute('new-system','yes');}
   });
  }
  const serialized=new XMLSerializer().serializeToString(doc);
  return serialized.startsWith('<?xml')?serialized:`<?xml version="1.0" encoding="UTF-8"?>${serialized}`;
}

export async function renderEngraved(container,score){
 const generation={};container.renderGeneration=generation;container.lazyEngravingObserver?.disconnect();
 // ★ 2026-10-10：以前这里为了「数有多少小节」把整份 XML 重新 DOMParser 一遍
 //   （大谱 18MB 一次就要 1.3 秒，纯属浪费），而 score.measures 在解析阶段就算好了。
 //   先用它给小谱做快判；真要分块时再让 engravingPlan 解析一次（全程只解析一次）。
 const declared=Number(score.measures);
 if(Number.isFinite(declared)&&declared>0&&declared<=16)return renderSingleEngraved(container,score);
 const plan=await engravingPlan(score);
 if(container.renderGeneration!==generation||!container.isConnected)return;
 const measures=plan.count||declared||0;
 if(measures<=16)return renderSingleEngraved(container,score);
 // 分块大小按声部数收敛（见 engraving-plan.js）。占位高度用同一套估算，
 // 免得每渲染一块就把下面的内容往下顶（实测 28 声部时首块真实高度 6678px，而占位只有 850px）。
 const step=plan.chunk||16;
 const width=sheetWidth(container);
 const barsPerSystem=width<600?2:width<950?3:4;
 const placeholderHeight=Math.round(Math.max(1,Math.ceil(step/barsPerSystem))*Math.max(1,plan.parts?.length||1)*60+60);
 container.replaceChildren();
 const mobile=matchMedia('(pointer:coarse)').matches||innerWidth<800;
 for(let start=0;start<measures;start+=step){
  if(start>=step){const placeholder=document.createElement('div');placeholder.className='notation-chunk';placeholder.dataset.lazyMeasure=String(start);placeholder.style.minHeight=placeholderHeight+'px';placeholder.textContent='正在准备后续谱面…';container.append(placeholder);continue;}
  if(container.renderGeneration!==generation||!container.isConnected)return;
  const xml=await engravingChunk(score,start,step);
  const chunk=document.createElement('div');chunk.className='notation-chunk';container.append(chunk);
  await new Promise(r=>requestAnimationFrame(()=>setTimeout(r,0)));
  await renderSingleEngraved(chunk,{...score,xml,measureOffset:(score.measureOffset||0)+start});
  score.onRenderProgress?.(Math.min(1,(start+step)/measures));
 }
}

let lazyRenderQueue=Promise.resolve();
export function activateLazyEngraving(container,score){
 container.lazyEngravingObserver?.disconnect();
 const epoch={};container.lazyEngravingEpoch=epoch;const generation=container.renderGeneration;
 const current=()=>container.lazyEngravingEpoch===epoch&&container.renderGeneration===generation;
 const observer=new IntersectionObserver(entries=>{for(const entry of entries){const chunk=entry.target;if(!current()||container.hidden||!entry.isIntersecting||chunk.dataset.loading)continue;observer.unobserve(chunk);chunk.dataset.loading='true';const start=Number(chunk.dataset.lazyMeasure);
 const work=lazyRenderQueue.catch(()=>{}).then(async()=>{
 if(!current()||!chunk.isConnected||container.hidden){delete chunk.dataset.loading;if(current()&&chunk.isConnected)observer.observe(chunk);return;}
 const xml=await engravingChunk(score,start);if(!current()||!chunk.isConnected||container.hidden){delete chunk.dataset.loading;if(current()&&chunk.isConnected)observer.observe(chunk);return;}
 await renderSingleEngraved(chunk,{...score,xml,measureOffset:(score.measureOffset||0)+start});if(!current()||!chunk.isConnected)return;chunk.style.minHeight='';delete chunk.dataset.lazyMeasure;delete chunk.dataset.loading;document.dispatchEvent(new Event('engraving-chunk-ready'));});lazyRenderQueue=work;void work.catch(()=>{delete chunk.dataset.loading;if(current()&&chunk.isConnected)chunk.textContent='此段排版失败，请重新打开曲谱';});
 }},{root:container.closest('.sheet-scroll'),rootMargin:'500px'});container.lazyEngravingObserver=observer;container.querySelectorAll('[data-lazy-measure]').forEach(chunk=>observer.observe(chunk));
}
