// One executor for generated lessons and live classroom replies.
// 2026-12-13 表现类动作：依据 458 节真实教案，真实课堂"表现"环节出现率 52%-92%，
// 但原动作表只有播放控制，学生除了 discussion 什么也做不了。新增四类可执行动作。
export const classroomActionTypes=Object.freeze('spotlight laser play_video speech wb_open wb_draw_text wb_draw_shape wb_draw_chart wb_draw_latex wb_draw_table wb_draw_line wb_draw_code wb_edit_code wb_clear wb_delete wb_close discussion widget_highlight widget_setState widget_annotation widget_reveal music-listen music-seek music-pause music-stop music-tempo music-solo music-mix music-volume music-view material-play scene-jump rhythm-clap body-percussion sing-along create-rhythm perform evaluate'.split(' '));
export async function executeClassroomAction(action,host){
 if(!classroomActionTypes.includes(action.type))throw Error('课堂动作未接入：'+action.type);
 if(!host.current())throw Error('课堂已切换，已停止旧课堂操作');
 const {call}=host;
 switch(action.type){
  case 'music-listen':return host.listen(action);
  case 'music-seek':return call('ai-seek-measure',{measure:action.startMeasure});
  case 'music-pause':return host.player()?.playing?call('ai-transport',{command:'pause'}):{playing:false};
  case 'music-stop':return call('ai-transport',{command:'stop'});
  case 'music-tempo':return call('ai-set-tempo',{value:action.bpm});
  case 'music-solo':return call('ai-solo-group',{ids:action.ids});
  case 'music-mix':return call('ai-solo-group',{ids:(host.score()?.parts||host.score()?.midiParts||[]).map(p=>String(p.value??p.id))});
  case 'music-volume':return call('ai-part-volume',{value:{part:action.part,value:action.value}});
  case 'music-view':return call('ai-set-view',{mode:action.mode});
  // 表现类动作：交给课堂练习层真实执行（节奏拍击/身体打击/跟唱/节奏创编）。
  // 若宿主没有练习层（例如旧页面或纯语音场景），降级为聆听或讨论，绝不报错中断课堂。
  case 'rhythm-clap':
  case 'body-percussion':
  case 'sing-along':
  case 'create-rhythm':
   if(typeof host.practice==='function')return host.practice(action);
   return host.visual().apply({type:'discussion',topic:action.prompt||action.title||'请按节奏做一遍'});
  // 展示与互评是组织性动作：弹出任务并暂停，等学生做完再继续。
  case 'perform':
  case 'evaluate':
   return host.visual().apply({type:'discussion',topic:action.topic||action.prompt||(action.type==='perform'?'请各组展示，其他同学准备评价':'请按评价量表给刚才的展示打分，并说明理由')});
  case 'material-play':return host.playMaterial(action.materialId);
  case 'scene-jump':return host.jump(action.index);
  case 'speech':return host.speak(action.text);
  default:return host.visual().apply(action);
 }
}
