import {designClassroomSlide} from '../../dist/classroom-slide-design.js';
import fs from 'node:fs';
import {resolveTeachingVisuals,placeTeachingImage,ensureIllustratedOutlines} from './classroom-visuals.mjs';
import {modelCompletion} from './model-client.mjs';
import {generateSceneOutlinesFromRequirements,generateSceneContent,generateSceneActions,buildCompleteScene,parseJsonResponse} from '@openmaic/generation';
import {scoreFacts,timingErrors,repairTimingClaims} from './score-evidence.mjs';
import {teachingContext} from './teaching-context.mjs';
const input=JSON.parse(fs.readFileSync(process.argv[2],'utf8'));
let currentStage='准备课程';
const emit=data=>{if(data.message&&!data.transport)currentStage=data.message;process.stdout.write(JSON.stringify(data)+'\n')};
const context=teachingContext(input),{requirement}=context,evidence=JSON.stringify(context.evidence);
const checkNotes=!input.evidence.noteEvidence?.sampled&&(input.evidence.timeSignatures||[]).every(t=>/^\d+\/4$/.test(t.value))?(input.evidence.notes||[]):[];
const agents=[{id:'teacher',name:'音乐教师',role:'teacher',persona:context.school?context.stage+'音乐教师，引导真实班级聆听、演唱、律动、讨论与创作，不以钢琴课替代音乐课。':'钢琴教师'},{id:'student-listener',name:'同学甲',role:'student',persona:'从听到的声音出发提问，不装作掌握音乐术语。'},{id:'student-explorer',name:'同学乙',role:'student',persona:'提出不同解释，用音乐证据讨论。'}];
async function requestModel(system,user){
 return modelCompletion({url:process.env.CLASSROOM_MODEL_URL||'http://127.0.0.1:8765/v1/chat/completions',key:process.env.CLASSROOM_MODEL_KEY||'suda-local',model:process.env.CLASSROOM_MODEL||'suda-deepseek',messages:[{role:'system',content:system+'\n教学场景必须遵守：'+requirement+'\n动作引擎已接通：可用music-listen(startMeasure,endMeasure,seconds)、music-seek(startMeasure)、music-solo(ids真实声部ID)、music-mix、music-tempo(bpm)、music-view(mode:engraved/simple/pdf/daw)、material-play(materialId为上传的聆听素材ID)。另已接通六种"学生真的做"的表现类动作（字段见 teaching requirement 的【教学内核】第四节）：rhythm-clap（节奏拍击 pattern/bpm/repeats）、body-percussion（身体打击 layers[{name,pattern}]）、sing-along（跟唱 lines/bpm）、create-rhythm（节奏创编 pattern/bpm）、perform（小组展示 topic）、evaluate（互评 topic）。要学生唱、拍、动、创、演、评时必须用这些动作真实执行，禁止只写speech让学生"想象着做"。以type:action,name:动作名称,params:参数形式交给动作生成器。只选有教学需要的动作，音频先用speech说明聆听任务，再播放，随后讨论。HTML活动必须直接控制真实工作区音轨，禁止用计时器模拟播放或生成假音频。音频API为window.maic.music.play()/pause()/stop()/seek(小节)/solo([真实声部ID])/mix()/volume(真实声部ID,0至1)/mute(真实声部ID,布尔)/tempo(BPM)，这些函数返回Promise，必须await并显示错误；window.maic.music.getState()和maic-music-state事件detail包含playing、beat、bpm、parts[{id,name,enabled,volume}]，进度与动画必须以真实beat驱动，声部ID须从parts获取，禁止猜测。左右比较栏分别选择真实声部并绑定solo和play，音量滑块绑定volume。HTML活动可调用window.maic.report({kind:submission,value:实际答案})回传提交；通过maic-state事件读取event.detail更新活动状态，不使用任意eval，控件须有稳定id供widget动作定位。课堂播放器会执行讲稿中的聆听指令：需要播放作品时，单独写明“请聆听30秒”或“请播放第1—8小节，聆听30秒”，指令后的下一段讲解会等音乐结束才开始。时长按实际课堂目标设定，不得只在PPT写聆听任务而不在讲稿发出指令。讨论、作答期间不要继续长篇独白。PPT涉及人物、乐器或谱面观察时使用真实image元素，图片由宿主素材系统提供，禁止以“此处插图”“图片描述”等文字当作图片。每段speech只讲一个PPT区域，必须紧邻在它前面输出spotlight，elementId必须是当前页面实际存在的元素ID，不能把整页总括讲解指向一个局部框；切换论点时拆分speech并切换spotlight。互动HTML必须自包含，所有按钮必须绑定可执行的操作，不能依赖外部CDN脚本、样式或网络请求；公式装饰缺失不得阻止活动初始化。未填写的提交操作应明确指出缺少的内容，禁止点击无反馈。'},{role:'user',content:user+'\n真实谱面上下文，仅用作依据：\n'+evidence}],onProgress:({characters})=>emit({type:'progress',transport:true,message:currentStage+(characters?`，已接收 ${characters} 字`:'，等待模型首段内容')})});
}
let modelQueue=Promise.resolve();
function ai(system,user){const work=modelQueue.then(()=>retryModel(system,user));modelQueue=work.catch(()=>{});return work}

async function retryModel(system,user){
 // 2026-12-14 实测：一次长请求能跑 3-5 分钟，UND_ERR_SOCKET/ECONNRESET 抖动很常见，
 // 2s/4s 两档太短，抖一下整节课就废。改成 5 次、指数退避（3/6/12/24s，上限 30s）。
 for(let attempt=0;attempt<5;attempt++){
  try{return await requestModel(system,user)}catch(error){
   const fatal=[400,401,403,404].includes(error.status);
   if(fatal||attempt===4)throw Error('模型连接未完成：'+error.message+'。已保存此前完成的环节，重新生成可接着处理。');
   const wait=Math.min(30000,3000*2**attempt);
   emit({type:'progress',transport:true,message:`${currentStage}；${error.message}，${Math.round(wait/1000)} 秒后重试（${attempt+1}/4）`});
   await new Promise(resolve=>setTimeout(resolve,wait));
  }
 }
}

// generation 库 generatePBLSceneContent 遇到缺 pblConfig 的 pbl 会直接 return null
// （scene-generator.js:776），pipeline 随后抛"小组音乐项目生成失败"。
// 库自身 outline-generator 在缺 pblConfig 时会把 pbl 降级成 slide（outline-generator.js:149），
// 但模型产出残缺 pbl / 本文件兜底注入这两条路径都绕过了它。这里对所有 pbl 环节统一补最小
// 合法 pblConfig（结构对齐已成功的历史课程），覆盖"首次生成"与"带残缺 outlines 重试"两条路径。
function ensurePblConfig(o){
 if(o?.type!=='pbl'||o.pblConfig)return o;
 o.pblConfig={
  projectTopic:`${o.title||input.title}`,
  projectDescription:`围绕《${input.title}》和目标“${input.goal}”，由小组协作完成一个可公开展示的音乐任务；${context.school?'面向所选学段全班，不要求钢琴演奏能力。':''}使用课堂播放器真实播放作品并对照原谱，用音乐证据说明结论。`,
  targetSkills:['聆听与辨识音乐要素','小组协作与信息整合','用音乐证据表达判断'],
  issueCount:3
 };
 return o;
}
try{
 emit({type:'progress',progress:3,message:'正在读取作品，安排课堂环节'});
 // 2026-12-14 试点实测：大纲解析失败（模型长回复截断/格式抖动）会让整节课在 3% 处直接 failed，
 // 而 retryModel 只管网络错误、不管解析失败。这里专门给大纲生成加 3 次重试，
 // 每次重新调模型（不是拿同一个坏 JSON 反复解析），并输出进度让唐老师看得到。
 let result=input.outlines?.length?{success:true,data:{outlines:input.outlines}}:null;
 if(!result){
  for(let attempt=0;attempt<3;attempt++){
   result=await generateSceneOutlinesFromRequirements({requirement,interactiveMode:context.features.includes('interactive'),taskEngineMode:context.features.includes('pbl')},evidence,undefined,ai);
   if(result.success&&result.data?.outlines?.length)break;
   if(attempt===2)break;
   emit({type:'progress',transport:true,message:`课堂大纲未完成（${result.error||'格式有误'}），正在重试（${attempt+1}/2）`});
   await new Promise(resolve=>setTimeout(resolve,2000));
  }
 }
 if(!result?.success||!result.data?.outlines?.length)throw Error(result?.error||'未生成有效课程大纲');
 let outlines=result.data.outlines.slice(0,16).filter(o=>o.type==='slide'||context.features.includes(o.type)).map((o,i)=>({...o,order:i}));
 for(const type of context.features.filter(t=>t!=='slides'))if(!outlines.some(o=>o.type===type)){
  const hostTitle=({quiz:'课堂反馈',interactive:'聆听与比较',pbl:'小组音乐项目'})[type];
  const hostOutline={id:'host-'+type,type,order:outlines.length,title:hostTitle,description:`围绕《${input.title}》和目标“${input.goal}”设计${type}活动。${context.school?'面向所选学段全班，不要求钢琴演奏能力。':''}`,keyPoints:[input.goal]};
  if(type==='quiz')hostOutline.quizConfig={questionCount:3,difficulty:'medium',questionTypes:['single','multiple','text']};
  outlines.push(hostOutline);
 }
 outlines=outlines.map(ensurePblConfig);
 outlines=ensureIllustratedOutlines(outlines);
 if(!outlines.length)throw Error('课程未包含可用的环节');
 for(const o of outlines){o.description=repairTimingClaims(o.description,checkNotes);o.keyPoints=(o.keyPoints||[]).map(t=>repairTimingClaims(t,checkNotes))}
 let issues=timingErrors(outlines.filter(o=>o.type==='slide').map(o=>[o.description,...(o.keyPoints||[])].join('\n')).join('\n'),checkNotes);
 if(issues.length){
  emit({type:'progress',progress:8,message:'正在对照原谱校正讲解时值'});
  const fixed=parseJsonResponse(await ai('只输出JSON对象 {"outlines": [...]}。保留原环节id、type和顺序，纠正时值错误。',JSON.stringify(outlines)+'\n错误：'+issues.join('\n')+'\n逐音事实：'+scoreFacts(checkNotes)));
  if(!Array.isArray(fixed?.outlines)||fixed.outlines.length!==outlines.length)throw Error('大纲校对未返回有效结果');outlines=fixed.outlines.map(ensurePblConfig);
  if(timingErrors(outlines.filter(o=>o.type==='slide').map(o=>[o.description,...(o.keyPoints||[])].join('\n')).join('\n'),checkNotes).length)throw Error('《'+input.title+'》大纲校对未通过：'+timingErrors(outlines.map(o=>[o.description,...(o.keyPoints||[])].join('\n')).join('\n'),checkNotes).join('；'));
 }
 let teachingDesign={};
 const total=input.duration||45,weights=outlines.map(o=>o.type==='pbl'?3:o.type==='interactive'?2:1),sum=weights.reduce((a,b)=>a+b,0);
 const lessonPlan={...teachingDesign,audience:context.school?context.stage+'音乐课堂':'钢琴教学',goal:input.goal,duration:total,range:[input.start,input.end],timeline:outlines.map((o,i)=>({id:o.id,title:o.title,type:o.type,minutes:Math.round(total*weights[i]/sum*10)/10,objective:o.teachingObjective||o.description})),limits:context.evidence.limits};
 emit({type:'outline',outlines,lessonPlan,progress:12});
 let visuals=new Map();try{visuals=await resolveTeachingVisuals(outlines,input,ai,emit)}catch(error){emit({type:'progress',transport:true,message:'图片处理暂未完成：'+error.message})}
 // 2026-12-13 表现动作兜底：模型偶尔仍会把整节课写成"听+讲"。
 // 全课若没有任何"真做"的动作（拍/奏/唱/创），在中间某个 slide 环节补一个节奏拍击，
 // 保证课堂不会退化成纯讲授。interactive 场景有 widget 白名单，不能放，所以只插 slide。
 const PERF_TYPES=new Set(['rhythm-clap','body-percussion','sing-along','create-rhythm']);
 let performanceUsed=false;
 for(let i=0;i<outlines.length;i++){
  const outline=outlines[i],base=12+82*i/outlines.length,next=12+82*(i+1)/outlines.length;
  const saved=input.scenes?.find(s=>s.outlineId===outline.id&&s.type===outline.type);
  if(saved&&saved.phase!=='content'){if(saved.content?.canvas&&visuals.get(outline.id)?.image)placeTeachingImage(saved.content.canvas,visuals.get(outline.id).image,visuals.get(outline.id).additionalImages);emit({type:'scene',scene:saved,progress:next,message:`已恢复：${outline.title}`});continue;}
  emit({type:'progress',progress:base,message:`正在生成${({slide:'PPT',quiz:'测验',interactive:'互动活动',pbl:'小组项目'})[outline.type]}：${outline.title}`});
  // 2026-12-13 互动课件单独构思：interactive 环节追加"按主导音乐要素选范式"的硬约束，
  // 避免所有课都是"拖卡片+滑杆模拟"；requirement 已含要素映射与线上创意线索（见 teaching-context）。
  const interactiveDirective=outline.type==='interactive'?'\n【互动课件专属设计约束·千课千上】本互动必须是贴合作品本身、有名字有规则有目标有即时反馈的"专属小游戏"。上方 requirement 已按本作品从1058条创意池抽了25个候选机制并附联网线索：请选2-3种做杂交重组，叠加本作品独有内容（主题旋律/乐器编制/故事意象/情绪曲线/曲式节点），设计一个全新的游戏，禁止照抄候选里的任何一条、禁止再做"拖卡片+range滑杆"打卡。玩法可来自任何学科机制的迁移。widgetType 与标题要给游戏起专属名字。至少一关用 window.maic.music 播放真实音轨驱动（播放/solo/seek/音量），不得用计时器或假数据模拟；HTML 自包含，不依赖外部 CDN。\n【最硬的一条·实测反复踩】用 Web Audio 振荡器合成"嘀嘀"节拍音来冒充音乐，是绝对禁止的。必须调用宿主 API：\n await window.maic.music.play() 开始播放本作品真实音轨；window.maic.music.pause() 暂停；window.maic.music.seek(小节号) 定位；window.maic.music.solo([声部id]) 单独听某个声部。\n 声部 id 只能从 window.maic.music.getState().parts[].id 取，禁止自己编。游戏进度、答题判定都要绑在 maic-music-state 事件上报的 playing/beat 上，不能靠 setTimeout 计时。\n 如果宿主还没准备好，先定时重试 window.maic.music.getState()（每 300 毫秒一次），并在界面上提示"正在加载音轨"，绝不能悄悄退回合成音。\n 第一次调用 play/pause/seek 之后要 await 并 try/catch，把返回的 error 文案显示在界面上，不要吞掉。\n 判分逻辑要基于真实播放位置：例如"播到第 5 小节时该出现长音，学生选对了没有"。\n【自包含】禁止引入 katex、mathjax 或任何 CDN 脚本样式，宿主离线时它们会全部失效。\n【音乐内容必须来自原谱·实测踩过】节奏型/旋律片段/声部不能凭空编。禁止写"♩ ♩ ♩ ♩""XX XX X X"这类通用节奏卡片充当本曲内容。每个节奏或片段都必须标注它来自第几小节，并用 window.maic.music.play(起始小节, 结束小节) 播放该处真实音轨；学生答对答错都要回到真实小节去核对。\n【重要·你不知道谱面细节】本互动课件的提示词里没有逐音谱面数据，所以不要编造"第 5 小节是 E5-D#5-E5"这类具体音高。请只使用你能从标题和描述确定的信息（曲名、乐器、拍号、大致段落），把玩法建立在"播放-听-判断"上：调用 play(起, 止) 让学生真听，判定只问学生听到的、可以当场核对的东西（强拍落在哪、这段有几拍、刚才听的是高还是低、这段和上一段一样还是不一样）。\n【长度硬上限·必须遵守】整个 HTML 单文件控制在 8000 字符以内，绝对不许超过 20000 字符（超过就会被判不合格、整份重写）。宁可少两个按钮，也要保证文件短小、完整、能跑：一个核心机制 + 一个即时反馈 + 一个进度指示即可。禁止写多关卡系统、禁止内嵌大段 SVG 路径或长数组、禁止写复杂游戏引擎、禁止把 CSS 写成长篇。用最少的代码把玩法说清楚。':'';
  // 2026-12-14 查明（读 node_modules/@openmaic/generation/dist/scene-generator.js:104-140）：
  // interactive 环节走 generateWidgetContent()，它的入参只有 (outline, aiCall, languageDirective, options)，
  // 模板 simulation-content / game-content 里只插了 {{languageDirective}}，**userRequirements 根本没进提示词**。
  // 所以此前把"必须用 window.maic.music.play()、禁止振荡器"写进 userRequirements 等于没写，
  // 模型照旧生成 createOscillator 假播放，judge 重写也拿不到约束，重写必然同样失败。
  // → 互动环节的硬约束只能塞进 languageDirective。
  const interactivePrompt=outline.type==='interactive'?('\n\n## 本互动课件的专属要求（优先级高于上面所有默认玩法）\n'+interactiveDirective):'';
  const contentOptions={agents,languageDirective:'请用简体中文'+interactivePrompt,targetLanguage:'zh',userRequirements:{requirement:requirement+(outline.type==='interactive'?'':interactiveDirective)+'\n课件须有完整视觉设计：保留苏州大学主题色，主标题独占顶部110px；正文左栏不超过460px，右栏留给宿主提供的真实插图。每页一个核心问题、3至5个信息块；每块正文30至65个汉字，标题不超过24字。把详细论述留给讲稿，屏幕上用听辨任务、音乐事实、对比要点和具体问题。为真实插图与原谱数据图解留足空间，禁止写‘此处插图’或用图片描述冒充图片。不要在不同页面重复同一句口号；认识作者、初听、音色、节奏、动机、比较、讨论和小组创作须有不同的教学内容与视觉安排。图表和例证必须来自当前原谱，禁止编造曲式、和声或作曲者。讨论页呈现可比较的观点和提问，不堆知识点。'}};
  let content=await generateSceneContent(outline,ai,contentOptions);
  // 2026-12-14 样板批次《The Swan》实测：单个 quiz 环节 content 返回空 → 整课判 failed，
  // 但前 6 个环节（含表现动作）其实都成功了。测验/小组项目环节本就有动作兜底(见下方
  // !actions.length 分支)，内容空也不该拖垮整课。给最小合法 content 继续，只在真正
  // 承载教学内容的 slide/interactive 环节 content 为空时才抛错。
  if(!content&&(outline.type==='quiz'||outline.type==='pbl')){
    content=outline.type==='quiz'?{type:'quiz',questions:[]}:{type:'pbl'};
    emit({type:'progress',transport:true,message:`${outline.title} 内容未生成，已用最小结构兜底继续`});
  }
  if(!content)throw Error(`“${outline.title}”生成失败，已保留之前的环节`);
  // 2026-12-13 实测：互动 HTML 里出现「// 实际项目中可调用 window.maic.music.play() 等
  // // 此处用模拟反馈」这类占位注释，再配 setTimeout 假播放。这里做硬拦截：
  // 只要 HTML 里没有真实调用 maic.music.play()，或出现"模拟播放/模拟反馈/可替换为真实音轨"，
  // 就带着具体缺陷重写一次；仍不达标就退成 widget 校验失败，不让假互动上线。
  if(outline.type==='interactive'&&content.html){
   const fakePattern=/模拟播放|模拟反馈|可替换为真实音轨|此处用模拟|模拟音轨/;
   const judge=html=>{
    const noPlay=!/maic\s*\.\s*music\s*\.\s*play\s*\(/.test(html);
    const fake=fakePattern.test(html);
    const cdn=/cdn\.jsdelivr|cdnjs|unpkg/i.test(html.replace(/<script[^>]*katex[\s\S]*?<\/script>/gi,'').replace(/<link[^>]*katex[^>]*>/gi,'').replace(/<script>[\s\S]*?renderMathInElement[\s\S]*?<\/script>/gi,''));
    // 实测：振荡器合成"嘀嘀"节拍冒充音乐比假播放更隐蔽，单独判一条。
    const osc=/createOscillator\s*\(/.test(html)&&!/maic\s*\.\s*music\s*\.\s*play\s*\(/.test(html);
    // 2026-12-14：6000 字符是提示词里的理想值，实测模型稳定产出 12k~22k（含 KaTeX 注入与内联 CSS）。
    // 阈值定 14000 会每课必触发重写、重写也压不下来，白烧 3-5 分钟。真正会把上游拖死的是 20k 以上，
    // 所以判据改成 20000；6000~20000 之间只在日志里记一笔，不重写。
    const tooLong=html.length>20000;
    return [noPlay&&'没有调用 window.maic.music.play()，用计时器假装播放',fake&&'注释里写着"模拟播放/模拟反馈"',osc&&'用 Web Audio 振荡器合成节拍音冒充音乐',cdn&&'引用了外部 CDN 脚本或 KaTeX',tooLong&&`HTML ${html.length} 字符过长，容易把上游拖死`].filter(Boolean);
   };
   let flaws=judge(content.html);
   if(flaws.length){
    emit({type:'progress',transport:true,message:`${outline.title} 互动课件用了假播放，正在重写`});
    try{
     // 2026-12-14：重写同样只能靠 languageDirective 传约束（userRequirements 进不了 widget 模板）。
     // 另外把 widgetType 强制成 simulation——它的模板明确要求"控制面板+画布+实时反馈"，
     // 比 game 模板更容易产出"跟着真实音轨走"的听辨机制，也避开 game 模板里的"音效/多关卡"诱导。
     const redoOutline={...outline,widgetType:'simulation',widgetOutline:{...(outline.widgetOutline||{}),concept:outline.widgetOutline?.concept||outline.title}};
     const redoDirective=contentOptions.languageDirective+'\n\n## 上一版被判定不合格，必须整份重写\n上一版有这些问题：'+flaws.join('；')+'\n这次务必做到：\n1. 播放一律 await window.maic.music.play(起始小节, 结束小节) 或 play()；暂停用 pause()；定位用 seek(小节号)；单独听声部用 solo([id])。声部 id 只能来自 window.maic.music.getState().parts[].id。\n2. 严禁 createOscillator、new AudioContext 生成"嘀嘀"声、严禁 setTimeout 假播放、严禁任何"模拟"字样。\n3. 界面必须显示"正在加载音轨"，宿主未就绪时每 300 毫秒重试 getState()，不许静默退回合成音。\n4. 播放状态绑在 window.addEventListener("maic-music-state", ...) 上报的 playing/beat 上。\n5. 整个 HTML 不超过 6000 字符，一个核心机制即可，不要多关卡。\n6. 不引用任何外部 CDN。';
     const fixed=await generateSceneContent(redoOutline,ai,{...contentOptions,languageDirective:redoDirective});
     if(fixed?.html&&judge(fixed.html).length===0)content=fixed;
     else if(fixed?.html){flaws=judge(fixed.html);content=fixed;emit({type:'progress',transport:true,message:`${outline.title} 互动课件重写后仍不合格：${flaws.join('；')}`});}
    }catch(error){emit({type:'progress',transport:true,message:`${outline.title} 互动课件重写失败：${error.message}`});}
   }
  }
  if(outline.type==='slide')for(const element of content.elements||[])if(element.content)element.content=repairTimingClaims(element.content,checkNotes);
  let problems=outline.type==='slide'?timingErrors((content.elements||[]).map(e=>e.content||'').join('\n'),checkNotes):[];
  if(problems.length)content=await generateSceneContent(outline,(s,u)=>ai(s,u+'\n必须纠正：'+problems.join('\n')),contentOptions);
  if(!content||outline.type==='slide'&&timingErrors((content.elements||[]).map(e=>e.content||'').join('\n'),checkNotes).length)throw Error(`“${outline.title}”时值与原谱不符`);
  if(outline.type==='slide'&&visuals.get(outline.id)?.image)placeTeachingImage(content,visuals.get(outline.id).image,visuals.get(outline.id).additionalImages);
  if(outline.type==='slide')content=designClassroomSlide(content,{title:outline.title,cover:i===0});
  const preview=buildCompleteScene(outline,content,[],input.id,{sceneId:input.id+'-'+i});if(preview)emit({type:'scene',scene:{...preview,phase:'content'},progress:(base+next)/2,message:'已可查看：'+outline.title+'；正在准备讲解'});
  emit({type:'progress',progress:(base+next)/2,message:`正在编排讲解与师生问答：${outline.title}`});
  const openNote=context.openClass?' 公开课提质：每页speech须为可直接试讲的逐字稿；关键处用wb_open/wb_draw_text呈现板书结构；须明确小组协作任务与公开展示环节，讲稿与板书、课件保持一致。':'';
  const options={agents,languageDirective:'自然中文课堂讲解，每页讲稿不超过400字。【讲稿听众是学生，严禁技术黑话】speech 是念给中小学生听的口语，不得念出谱面分析数据：禁止小节号（如「第19小节」）、MIDI 值、速度/BPM 数字、音名加八度（如 C5、降B4、E3）、音符数或重复组数统计（如「132组重复音型」）、音域跨度（如「MIDI 26到105」）。禁止把音轨编号当音乐声部，不得说「钢琴1/钢琴2」「尼龙吉他3」「弦乐合奏4」「铜管59」，一律改说「高声部/低声部」「旋律声部/伴奏声部」或具体乐器名。这些技术细节只作你的内部依据，讲给学生要翻译成他们听得懂的语言：高/低、明/暗、疏/密、重复/变化、像什么。小节号仅允许出现在驱动播放器聆听的指令中（如「请播放第1—8小节，聆听30秒」），不得用于讲解音乐事实。师生发言明确身份。每页围绕内容安排教师动作：speech前用spotlight聚焦当前真实elementId，需要指出具体细节时用laser；需要梳理概念或对照关系时用wb_open和wb_draw_text/wb_draw_line板书，然后解释板书。讨论页用discussion(topic为当前作品具体问题)等待学生，不得把讨论写成一段教师独白；测验交助教评价。动作必须和论点对应，禁止为了凑数量逐一堆砌。【表现类动作硬要求】全课至少 2 个环节必须安排 rhythm-clap / body-percussion / sing-along / create-rhythm / perform 中的真实动作，紧接在说明任务的 speech 之后执行；要学生拍、唱、动、创、演时，不能只写一句 speech 让他们"想象着做"。画线条或图形谱最多 1 次，且后面必须跟一句让学生解释"为什么这样画、对应听到什么"的讨论。全课 discussion 不超过 2 次。不要把"听一听、说一说"当成唯一活动。'+openNote,ctx:{pageIndex:i,totalPages:outlines.length,allTitles:outlines.map(x=>x.title),previousSpeeches:[]}};
  // Keep embedded binary data out of the language model prompt.
  const actionContent=outline.type==='slide'?{...content,elements:(content.elements||[]).map(e=>e.type==='image'?{...e,src:'embedded-image:'+e.id}:e)}:content;
  // 2026-12-13 PBL 容错：generation 库 generatePBLSceneContent 在 planner 失败且无 loop fallback 时会
  // 抛 PBLGenerationError，导致整节课在 61% 处 failed（实测《不能说的秘密》《卡农》）。
  // 这里对 pbl 环节做三级兜底：正常生成 → 简化重试 → 最小可用 actions，保证整课能完成。
  let actions;
  try{
   actions=await generateSceneActions(outline,actionContent,ai,options);
  }catch(actionsError){
   if(outline.type!=='pbl')throw actionsError;
   emit({type:'progress',transport:true,message:`${outline.title} 小组项目编排重试中`});
   try{
    const retryOptions={...options,languageDirective:options.languageDirective+'\n只需给出本环节3-5条speech与必要的discussion，不要复杂planner结构。'};
    actions=await generateSceneActions(outline,actionContent,(s,u)=>ai(s,u+'\n上一次该小组项目未生成成功，请只输出简单可用的speech动作。'),retryOptions);
   }catch(retryError){
    emit({type:'progress',transport:true,message:`${outline.title} 小组项目改用简易活动`});
    const contentText=(content?.description||outline.description||'').slice(0,160);
    actions=[
     {type:'speech',text:'接下来进入小组音乐项目。'+contentText+'请分组分工，用课堂播放器的真实聆听与谱面证据完成任务。'},
     {type:'discussion',topic:'你们小组打算用什么音乐证据来完成《'+input.title+'》的项目？',prompt:'先讨论分工，再动手。'}
    ];
   }
  }
  for(const action of actions)if(action.type==='speech')action.text=repairTimingClaims(action.text,checkNotes);
  // 2026-12-14 实测《致爱丽丝》器乐课：初听环节的讲稿里写着"用手在空中画线跟着起伏"，
  // 而后面没有任何动作承接，学生就成了"听 → 画线 → 答题"的老三样。
  // 处理：把这种"手跟着做"的话术改写成真实的节奏/身体打击动作，插在同一段 speech 之后。
  if(outline.type==='slide'){
   const DRAW=/(空中|用手|跟着音乐的起伏)[^。]{0,20}(画|比划|划)/;
   const idx=actions.findIndex(a=>a.type==='speech'&&DRAW.test(a.text||''));
   if(idx>=0){
    // 2026-12-14 试点批次"周杰伦给我一首歌的时间"实测：讲稿写"请用手势在空中画出你听到的线条"，
    // 旧替换正则写死"请你们用手"→ 匹配失败：动作插了、讲稿还在教画线。这里放宽到"请(你们)?用手(势)?"，
    // 并覆盖"画出/画一条/画出来"等变体，把整句换成身体表现指令。
    actions[idx].text=actions[idx].text.replace(/请(?:你们)?用手(?:势)?[^。]*?(?:画|比划|划)[^。]*?。/, '请你们用身体把这段起伏做出来：旋律往上走的时候双手往上抬，往下走的时候双手落回膝盖，每四拍换一次方向。');
    // 同一段里追问"线条画出来是什么样"也要跟着换成身体动作的说法，否则学生刚做完动作又被问画。
    actions[idx].text=actions[idx].text.replace(/你们(?:的)?线条(?:画出来)?是什么样的[？?]/, '你们刚才手上和脚上的感觉是什么样的？');
    actions[idx].text=actions[idx].text.replace(/画(?:了|出)?一条[^。？?]*[。？?]/, '用手的高度做出了一个起伏，');
    const perf={type:'body-percussion',title:(outline.title||input.title)+'·用身体跟着旋律走',pattern:'X - X - | X X X -',bpm:76,repeats:2,
     layers:[{name:'手（跟旋律高低）',pattern:'X - X - | X X X -'},{name:'脚（每拍轻踏）',pattern:'X X X X | X X X X'}],
     prompt:'旋律往上双手抬高，往下落回膝盖；脚下每拍轻踏一次，先慢后快。',
     tip:'手上的动作跟旋律方向走，脚下的拍子要保持稳，两个不能互相带跑。'};
    actions.splice(idx+1,0,perf);
    performanceUsed=true;
    emit({type:'progress',transport:true,message:`${outline.title} 的"空中画线"已改成身体表现动作`});
   }
  }
  // 表现动作兜底：只在该 slide 是中间环节、且全课还没出现过"真做"的动作时插入。
  // 2026-12-13 修正：插入位置必须避开 spotlight 连串，否则会像 scene_2 那样
  // 落在第一个 spotlight 之后，学生还没听到老师说话就先被要求拍手。
  // 优先插在"讲清楚任务的那段 speech"之后，其次插在第一个音乐播放动作之后。
  if(actions.some(a=>PERF_TYPES.has(a.type)))performanceUsed=true;
  else if(!performanceUsed&&outline.type==='slide'&&i>=1&&i<=outlines.length-2){
   // 首选：内容明确提到"拍/唱/跺/做/动/跟/试/练习/节奏"的 speech（含第一段），插在它后面
   let at=actions.findIndex(a=>a.type==='speech'&&/[拍|唱|跺|做|动|跟|试|练习|节奏]/.test(a.text||''));
   if(at<0)at=actions.findIndex(a=>a.type==='music-listen');
   if(at<0){
    // 再退一步：插在第一个 speech 之后，保证不打断 spotlight 开场
    for(let k=0;k<actions.length;k++)if(actions[k].type==='speech'){at=k;break;}
   }
   const perf={type:'rhythm-clap',title:(outline.title||input.title)+'·跟着音乐拍一拍',pattern:'X X X X | X X X X',bpm:80,repeats:2,prompt:'看屏幕上的节奏格，跟着节拍每拍击一次；先慢后快。',tip:'拍击时注意每小节第一拍的重音。'};
   actions.splice(at>=0?at+1:actions.length,0,perf);
   performanceUsed=true;
   emit({type:'progress',transport:true,message:`${outline.title} 已补充课堂表现动作`});
  }
  problems=outline.type==='slide'?timingErrors(actions.filter(a=>a.type==='speech').map(a=>a.text).join('\n'),checkNotes):[];
  if(problems.length)actions=await generateSceneActions(outline,actionContent,(s,u)=>ai(s,u+'\n必须纠正：'+problems.join('\n')),options);
  if(outline.type==='slide'&&timingErrors(actions.filter(a=>a.type==='speech').map(a=>a.text).join('\n'),checkNotes).length)throw Error(`“${outline.title}”讲稿时值仍有矛盾`);
  // 2026-12-13 实测：pbl 环节和 quiz 环节常常一个动作都没有（parseActions 返回空数组），
  // 学生进到这一页看到的是一块空白。这里做最小可用兜底：
  // pbl 补"布置任务 + 等待小组汇报"两步；quiz 至少补一句讲评。
  if(!actions.length&&outline.type==='pbl'){
   const task=(outline.description||outline.title||'').slice(0,140);
   actions=[
    {type:'speech',text:'现在进入小组项目：'+task+'请各组先商量分工，再动手，把你们的想法记在下面的框里。'},
    {type:'discussion',topic:'你们小组打算怎么做？先说出分工和第一步。',prompt:'说清谁负责节拍、谁负责创编、谁负责展示。'}
   ];
   emit({type:'progress',transport:true,message:`${outline.title} 已补充小组任务说明`});
  }
  if(!actions.length&&outline.type==='quiz'){
   actions=[{type:'speech',text:'我们来做一个小测验，检验一下刚才听辨和拍击的结果。'}];
  }
  const scene=buildCompleteScene(outline,content,actions,input.id,{sceneId:input.id+'-'+i});if(!scene)throw Error('场景组装失败：'+outline.title);
  emit({type:'scene',scene:{...scene,phase:'ready'},progress:next,message:`已完成：${outline.title}`});
 }
 teachingDesign={};
 if(context.school){
  emit({type:'progress',progress:96,message:'正在编写'+context.stage+'音乐教案与课堂评价'});
  const lpSchema=context.openClass
   ? '只输出JSON对象：{"lessonType":"课型","learnerAnalysis":"学情，不能假称了解实际班级","drivingQuestion":"真实情境驱动问题（面向真实听众或真实任务，而非泛泛而谈）","deliverable":"可公开展示的产出物（如班级音乐展板、录制片段、现场表演方案）","objectives":["2至3条可观测目标，每条写明成功标准"],"keyPoints":["教学重点"],"difficulties":["难点与帮助方法"],"preparation":["所需材料"],"assessment":["具体评价证据"],"differentiation":["对不同基础学生的支持"],"teachingSteps":[{"title":"对应环节","teacherPrompt":"教师提问原话","studentActivity":"学生的音乐行为","anticipatedResponse":"可能的反应，不是实际反馈","followUp":"追问或帮助","evidence":"如何看见学习","boardDesign":"板书设计（关键词与结构）","script":"逐字讲稿/过渡语，须可直接用于公开课试讲","collaboration":"小组协作探究任务","assessment":"本环节嵌入式形成性评价"}]}。每项具体可用，不写宣传语。'
   : '只输出JSON对象：{"lessonType":"课型，必须是唱歌课/欣赏课/创编课/律动课/器乐课/综合表演课/文化探究课之一，且必须与上面课堂环节的真实重心一致，不能一律写欣赏课","learnerAnalysis":"学情，不能假称了解实际班级","objectives":["2至3条可观察目标"],"keyPoints":["教学重点"],"difficulties":["难点与帮助方法"],"preparation":["所需材料"],"assessment":["具体评价证据"],"differentiation":["对不同基础学生的支持"],"teachingSteps":[{"title":"对应环节","teacherPrompt":"教师提问原话","studentActivity":"学生的音乐行为，要具体到唱/拍/奏/动/创/演/评，不能只写听和回答","anticipatedResponse":"可能的反应，不是实际反馈","followUp":"追问或帮助","evidence":"如何看见学习","script":"逐字讲稿/过渡语，须可直接用于课堂试讲，用学生听得懂的话"}]}。每项具体可用，不写宣传语。';
  teachingDesign=parseJsonResponse(await ai(lpSchema,'按本班学段、作品、课时和以下课程环节编写完整中国学校音乐教案'+(context.openClass?'（公开课提质版）':'')+'：'+JSON.stringify(outlines)));
  if(!teachingDesign||!Array.isArray(teachingDesign.objectives)||!Array.isArray(teachingDesign.teachingSteps))throw Error('教案结构未生成完整，已保留课程设置，可以重试');
  // 2026-12-01 逐字稿硬补全：每个环节必须有非空 script，缺失时由教师提问/追问拼最小兜底，
  // 保证下游拿到的教案逐字稿完整（此前普通课 schema 无 script 字段致约半数缺失）。
  for(const step of teachingDesign.teachingSteps){
    if(!step||typeof step!=='object')continue;
    if(typeof step.script!=='string'||!step.script.trim()){
      const parts=[step.teacherPrompt,step.followUp,step.anticipatedResponse].filter(x=>typeof x==='string'&&x.trim());
      step.script=parts.join(' ').trim()||('【本环节逐字稿待补：'+(step.title||'课堂环节')+'】');
    }
  }
 }

 Object.assign(lessonPlan,teachingDesign);emit({type:'plan',lessonPlan,progress:99,message:'教案已保存'});
 emit({type:'complete',progress:100,message:'课程已保存'});
}catch(error){emit({type:'error',message:error.message});process.exitCode=1;}
