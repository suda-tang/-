export function scoreMeasureCount(score){
 let count=Number(score?.measures)||0;
 for(const event of score?.events||[])if(Number.isFinite(Number(event.measure)))count=Math.max(count,Number(event.measure));
 return Math.max(1,count);
}
// 大单元：四个通用单元，按标题确定性挑一个。
// 批处理版（scripts/build_classroom_goals.py 的 ERAS）有更细的时代表；
// 这里不复制那张表，避免两处维护走样——时代交给模型自己判断（见 history 段）。
const UNITS=[
 {t:'一首曲子的一生',i:'作品不是孤立的，它长在时代、体裁与听众之间',q:'这首曲子为什么长成这个样子'},
 {t:'听见时代',i:'风格不是标签，是一群人在特定处境里做出的选择',q:'同一件事，不同年代的人为什么写法不同'},
 {t:'声音与场合',i:'音乐在哪里响，决定了它长成什么样',q:'换一个场合，这首曲子还成立吗'},
 {t:'传统与当下',i:'每一次「新」，都在重新解释一次「旧」',q:'今天的人为什么还听它'}
];
function hashOf(text){let h=0;for(const ch of String(text||''))h=(h*31+ch.codePointAt(0))>>>0;return h;}
export function classroomGoal(score,settings){
 if(!score)return '';
 const stage={primary:'小学',junior:'初中',senior:'高中'}[settings.schoolStage]||'高中';
 const range=settings.scope==='whole'?`全曲（第1—${scoreMeasureCount(score)}小节）`:`第${settings.start}—${settings.end}小节`;
 const names=(score.parts||score.midiParts||[]).map(p=>p.label||p.name||p.title).filter(Boolean);
 const evidence=[score.timeSignature?`拍号${score.timeSignature}`:'',score.tempo?`原谱速度${score.tempo} BPM`:'',names.length?`声部为${names.join('、')}`:''].filter(Boolean).join('，');
 const start=`以《${score.title||'当前作品'}》的${range}为材料，为${settings.level||stage+'学生'}安排${settings.duration||45}分钟的${settings.mode==='piano'?'钢琴课':stage+'音乐课'}。`;
 const unit=UNITS[hashOf(score.title)%UNITS.length];
 const lessonNo=hashOf(String(score.title||'')+'#')%4+1;
 const unitLine=`本课是大单元《${unit.t}》的第${lessonNo}课时（共4课时），单元大概念是「${unit.i}」，单元总问题是「${unit.q}？」`;
 const history='【史脉与文化理解】先判断本曲所属时代（巴洛克／古典／浪漫／二十世纪／中国传统／当代），再讲清三件事：这个时代的体裁与演出场合是什么样、同一时期的中国音乐在发生什么、两者放在一起能看出什么。具体年份、人物生卒、作品编号若不能确认，写成「约」或标注「待核」，不得编造。';
 const flip=settings.schoolStage==='primary'
  ?{pre:'只做一件事：完整听两遍，用三个词或一幅画记下「哪里让你觉得不一样」，不查资料、不写笔记。',post:'把这首曲子放给家里人听一遍，让他们猜它是什么年代的，再告诉他们答案和你的理由。'}
  :settings.schoolStage==='junior'
  ?{pre:'看一段 3 分钟微课（本课的时代与体裁），完成听赏任务单上的三个问题：这段音乐原来在什么场合演奏、你听到几种层次、哪一处最不像你平时听的流行歌。',post:'找一首同时期或同体裁的另一首作品，做一张两栏对照卡（相同点／不同点），下节课带来。'}
  :{pre:'看微课并查两条可核实的史料（时代、体裁或首演情况），准备一个 1 分钟口头汇报：关于这首作品「最反直觉的一个发现」。',post:'写 200 字短评：这首作品在今天还成立吗？必须引用一次课堂上听到的具体片段。'};
 const flipLine=`【翻转课堂】课前：${flip.pre} 课中：先用 5 分钟处理课前任务单里的典型问题（不是重讲一遍），再进入核心探究。课后：${flip.post}`;
 const tasks=settings.mode==='piano'?'先听示范，再从实际谱面找出节奏、分句和声部平衡的难点，安排分段练习与合奏验证。':settings.schoolStage==='primary'?'从聆听、模唱和身体律动开始，让学生用自己的声音或动作回应音乐，再比较听到的不同。':settings.schoolStage==='junior'?'安排初听、旋律模唱和音乐要素比较，让学生用谱面和聆听证据说明判断，再做短句改编。':'围绕音乐表现与结构安排完整聆听、片段对比和讨论，让学生说明依据；历史背景与作者信息须核验，不把鉴赏课上成钢琴训练。';
 const activities=[settings.features?.includes('interactive')?'加入能控制本曲真实播放的互动活动':'',settings.features?.includes('pbl')?'安排小组合作创作与展示':'',settings.features?.includes('quiz')?'用课堂提问检查理解':''].filter(Boolean).join('，');
 const guard='【给模型写逐字稿的硬约束】面向学生要讲三样东西：听到的音乐、它诞生的时代、以及这两者为什么对得上；讲史实要落到可核对的点，不确定就明说「这一点待核」，绝不编造。';
 return [start,unitLine,history,flipLine,evidence?'以当前谱面为准：'+evidence+'。':'',tasks,activities?activities+'。':'',guard].filter(Boolean).join('');
}
