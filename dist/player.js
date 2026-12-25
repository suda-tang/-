import {writtenExpression} from './written-expression.js';
import {prepareAudioPlayback} from './audio-session.js';
import {profile37,loadInstrument,rootFor,retainInstrumentSamples} from './instruments.js?v=studio37';
import {arrangeScore} from './harmony.js';
import {preparePerformance} from './performance.js';
import {loadPianoSamples,sampleRoot,selectLayer,releasePianoSamples} from './piano-samples.js';
// Recorded loudness differs wildly between the shipped sources: the Salamander
// layers peak around 0.70 while the sustained GM bank (violin, cello, flute,
// clarinet, horn, harp, ensemble) sits near 0.11. Without compensation a string
// arrangement played back about six times quieter than the same score on piano.
// Measured peaks: salamander 0.63-0.74, GM bank 0.106-0.117, drums 0.193.
const BANK_GAIN=4,DRUM_GAIN=2.4;
export const sourceGain=name=>name==='drums'?DRUM_GAIN:name==='salamander'?1:BANK_GAIN;
export class ScorePlayer {
  constructor({onUpdate=()=>{},onEnd=()=>{},onLoad=()=>{},onPulse=()=>{}}={}) {
    Object.assign(this,{onUpdate,onEnd,onLoad,onPulse,bpm:80,beat:0,playing:false,score:null,next:0,voices:new Set(),context:null,generation:0,expressive:true,instrument:"salamander",arrangement:"original",soloPart:"all",enabledParts:new Set(),instrumentBanks:new Map(),loop:null,loopRepeats:null,loopDone:0});
  }
  async unlock() {
    prepareAudioPlayback();
    if(!this.context||this.context.state==='closed') {
      const Context=globalThis.AudioContext||globalThis.webkitAudioContext;
      this.context=new Context();this.output=this.context.createGain();this.output.gain.value=.9;
      // A safety limiter, not a mix compressor: a -12 dB threshold used to duck
      // every ordinary note and made the whole instrument sound quiet. It now
      // only catches dense chords, so single notes keep their full level.
      const limiter=this.context.createDynamicsCompressor();limiter.threshold.value=-2;limiter.knee.value=6;limiter.ratio.value=3;limiter.attack.value=.01;limiter.release.value=.2;
      this.output.connect(limiter);limiter.connect(this.context.destination);
      // A quiet stereo room tail, keeping the direct attack clear.
      const room=this.context.createConvolver(),wet=this.context.createGain();wet.gain.value=.10;
      const impulse=this.context.createBuffer(2,this.context.sampleRate*1.4,this.context.sampleRate);
      let seed=42;for(let c=0;c<2;c++){const data=impulse.getChannelData(c);for(let i=0;i<data.length;i++){seed=(seed*1664525+1013904223)>>>0;data[i]=(seed/2147483648-1)*Math.exp(-7*i/data.length)*(i>this.context.sampleRate*.018?1:0);}}
      room.buffer=impulse;this.output.connect(room);room.connect(wet);wet.connect(limiter);
    }
    // Start a buffer in the original tap handler, before sample fetch/decode.
    // Safari requires this gesture to activate the output route reliably.
    const prime=this.context.createBufferSource();prime.buffer=this.context.createBuffer(1,1,this.context.sampleRate);prime.connect(this.context.destination);prime.start();prime.onended=()=>prime.disconnect();
    await this.context.resume();
    if(this.context.state!=='running')throw Error('请点击“自动演奏”以允许浏览器播放声音');
  }
  load(score) {
    this.stop();if(this.originalScore!==score){this.modelPerformance=null;this.disabledParts=new Set();this.partVolumes=new Map();}this.originalScore=score;this.updatePartMix();this.performanceCache??=new WeakMap();let versions=this.performanceCache.get(score);if(!versions){versions=new Map();this.performanceCache.set(score,versions);}const key=this.arrangement+':'+this.instrument;if(!versions.has(key)){versions.set(key,preparePerformance(score.generated?score:arrangeScore(score,this.arrangement,this.instrument)));if(versions.size>4)versions.delete(versions.keys().next().value);}const prepared=versions.get(key);this.score=prepared;this.hasWrittenExpression=!!writtenExpression(score);const partCount=score.midiSource&&this.soloPart==='all'?new Set(this.score.events.flatMap(event=>event.notes.map(note=>note.part))).size:1;this.mixGain=partCount>1?Math.max(.16,1/Math.sqrt(partCount)):1;this.samples=null;this.samplePromise=null;
    this.totalBeats=Math.max(score.totalBeats||0,...score.events.flatMap(e=>e.notes.map(n=>e.beat+n.duration)));
  }
  displayIndex(beat){const events=this.originalScore.events;let low=0,high=events.length;while(low<high){const mid=(low+high)>>1;if(events[mid].beat<=beat+.005)low=mid+1;else high=mid;}return Math.max(0,low-1);}
  setModelPerformance(result){this.modelPerformance={source:this.originalScore,...result};}
  setInstrument(name){const wasPlaying=this.playing,position=this.beat;this.instrument=name;if(this.originalScore){this.load(this.originalScore);this.restorePosition(position,wasPlaying);}}
  setArrangement(mode){const wasPlaying=this.playing,position=this.beat;this.arrangement=mode;if(this.originalScore){this.load(this.originalScore);this.restorePosition(position,wasPlaying);}}
  partBus(part){const id=part||'default';this.partBuses??=new Map();if(!this.partBuses.has(id)){const bus=this.context.createGain();bus.connect(this.output);this.partBuses.set(id,bus);this.updatePartMix();}return this.partBuses.get(id);}
  updatePartMix(){if(!this.context)return;for(const [id,bus] of this.partBuses||[]){const enabled=this.soloPart!=='all'?id===this.soloPart:!this.disabledParts?.has(id);const value=enabled?(this.partVolumes?.get(id)??1):0;bus.gain.cancelScheduledValues(this.context.currentTime);bus.gain.setTargetAtTime(value,this.context.currentTime,.012);}}
  setSoloPart(part){this.soloPart=part;this.updatePartMix();}
  setPartEnabled(part,enabled){this.disabledParts??=new Set();if(enabled){this.enabledParts.add(part);this.disabledParts.delete(part);}else{this.enabledParts.delete(part);this.disabledParts.add(part);}this.updatePartMix();}
  setPartVolume(part,value){this.partVolumes??=new Map();this.partVolumes.set(part,Math.max(0,Math.min(1,Number(value)||0)));this.updatePartMix();}
  restorePosition(position,wasPlaying=false){if(!this.originalScore?.events?.length)return;this.pause();this.beat=Math.max(0,Math.min(this.totalBeats,Number(position)||0));this.next=this.score.events.findIndex(e=>e.beat>=this.beat-.0001);if(this.next<0)this.next=this.score.events.length;this.onUpdate({beat:this.beat,index:this.displayIndex(this.beat),totalBeats:this.totalBeats,playing:false});if(wasPlaying)void this.play();}
  setTempo(bpm) {
    const value=Number(bpm);if(!Number.isFinite(value)||value<30||value>240)throw Error('速度应为 30–240 BPM');
    const wasPlaying=this.playing;if(wasPlaying)this.pause();this.bpm=value;
    if(wasPlaying)void this.play();
  }
  async play() {
    if(!this.score)throw Error('请先导入可演奏的琴谱');
    const generation=++this.generation;await this.unlock();await this.loadSamples();if(generation!==this.generation)return;
    await this.context.resume();if(this.context.state!=='running')throw Error('声音未启动，请再次点击播放');
    if(this.playing)return;if(this.beat>=this.totalBeats)this.rewind();
    this.playing=true;this.lastTime=this.context.currentTime+.10;
    this.clockTime=this.lastTime;this.clockBeat=this.beat;
    this.nextPulse=Math.ceil(this.beat-.0001);
    for(const event of this.score.events.slice(0,this.next))for(const note of event.notes)
      if(event.beat<this.beat&&event.beat+note.duration>this.beat)this.sound(note,event.beat+note.duration,.72,0,this.clockTime);
    this.timer=setInterval(()=>this.tick(),25);this.tick();
    const paint=()=>{if(!this.playing)return;this.advance();if(!this.lastPaintTime||this.context.currentTime-this.lastPaintTime>=.06){this.lastPaintTime=this.context.currentTime;this.onUpdate({beat:this.beat,index:this.displayIndex(this.beat),totalBeats:this.totalBeats,playing:true});}this.paintFrame=requestAnimationFrame(paint);};this.paintFrame=requestAnimationFrame(paint);
  }
  timeAtBeat(beat){const changes=this.originalScore?.tempoMap||[];let lastBeat=0,seconds=0,bpm=this.originalScore?.tempo||this.bpm;const scale=this.bpm/(this.originalScore?.tempo||this.bpm);for(const change of changes){if(change.beat>beat)break;seconds+=(change.beat-lastBeat)*60/(bpm*scale);lastBeat=change.beat;bpm=change.bpm;}return seconds+(beat-lastBeat)*60/(bpm*scale);}
  beatAtTime(seconds){const changes=this.originalScore?.tempoMap||[];let lastBeat=0,lastSeconds=0,bpm=this.originalScore?.tempo||this.bpm;const scale=this.bpm/(this.originalScore?.tempo||this.bpm);for(const change of changes){const next=lastSeconds+(change.beat-lastBeat)*60/(bpm*scale);if(next>seconds)return lastBeat+(seconds-lastSeconds)*bpm*scale/60;lastBeat=change.beat;lastSeconds=next;bpm=change.bpm;}return lastBeat+(seconds-lastSeconds)*bpm*scale/60;}
  scheduledTime(beat){return this.clockTime+this.timeAtBeat(beat)-this.timeAtBeat(this.clockBeat);}
  advance(){const now=this.context.currentTime;this.beat=this.beatAtTime(this.timeAtBeat(this.clockBeat)+Math.max(0,now-this.clockTime));this.lastTime=now;}
  async loadSamples(){
    const score=this.score,context=this.context;if(!score)return;
    if(this.bankLoad?.score===score&&this.bankLoad.context===context)return this.bankLoad.promise;
    const needed=new Map();for(const e of score.events)for(const n of e.notes){const name=n.instrument||this.instrument;if(!needed.has(name))needed.set(name,new Set());needed.get(name).add(n.midi);}
    const current=()=>this.score===score&&this.context===context;
    retainInstrumentSamples(context,needed);for(const name of this.instrumentBanks.keys())if(!needed.has(name))this.instrumentBanks.delete(name);if(!needed.has('salamander'))releasePianoSamples(context);
    const instruments=[...needed.keys()];const fractions=new Map(instruments.map(name=>[name,0]));
    const progress=(name,done,total)=>{if(!current())return;fractions.set(name,total?done/total:1);this.onLoad([...fractions.values()].reduce((sum,value)=>sum+value,0),Math.max(1,needed.size),{instruments,active:name});};
    const work={score,context,promise:null};
    work.promise=Promise.all([...needed].map(async([name,notes])=>{
      if(name==='salamander'){
        if(!this.samples){const pairs=await loadPianoSamples(context,score,(done,total)=>progress(name,done,total));if(current())this.samples=pairs;}
      }else{const bank=await loadInstrument(context,name,[...notes],(done,total)=>progress(name,done,total));if(current())this.instrumentBanks.set(name,bank);}
      progress(name,1,1);
    })).then(()=>{if(current())this.onLoad(1,1,{instruments,active:null});}).finally(()=>{if(this.bankLoad===work)this.bankLoad=null;});
    this.bankLoad=work;return work.promise;
  }
  seek(index){
    if(!this.score)return;
    this.pause();index=Math.max(0,Math.min(this.originalScore.events.length-1,Math.floor(index)));
    this.beat=this.originalScore.events[index].beat;this.next=Math.max(0,this.score.events.findIndex(e=>e.beat>=this.beat));
    this.onUpdate({beat:this.beat,index,totalBeats:this.totalBeats,playing:false});
  }
  sound(note,endBeat,velocity=.72,delay=0,scheduledTime=null,sourceBeat=null) {
    const oscillator=this.context.createBufferSource(),gain=this.context.createGain(),filter=this.context.createBiquadFilter();
    const layer=selectLayer(velocity);
    const instrument=note.instrument||this.instrument;const root=instrument==='salamander'?sampleRoot(note.midi):rootFor(note.midi,instrument);const buffer=instrument==='salamander'?this.samples.find(item=>item[0]===root&&item[2]===layer)?.[1]:this.instrumentBanks.get(instrument)?.get(root);if(!buffer)return;
    const sample37=profile37(instrument,root,layer)
    const sustained=/violin|viola|cello|contrabass|string_ensemble|flute|clarinet|oboe|bassoon|horn|trumpet|trombone/.test(instrument);
    if(!sustained||buffer.duration<=.6)oscillator.buffer=buffer;oscillator.playbackRate.value=2**((note.midi-root)/12);
    const now=Math.max(this.context.currentTime,scheduledTime??this.context.currentTime)+Math.max(0,delay);
    filter.type='lowpass';filter.frequency.value=10000;filter.Q.value=.45;
    // The recording supplies the attack and timbre; gain only smooths each
    // layer. The floor used to sit at 0.2, which flattened everything into a
    // narrow band — velocity .3 and .95 came out within 2 dB of each other, so
    // written and modelled dynamics were inaudible. A low floor with a slightly
    // steeper curve restores roughly 14 dB between ppp and fff.
    const level=(.04+Math.pow(velocity,1.5)*.72)*(note.gainScale||1)*sourceGain(instrument)*sample37[0]*(this.mixGain||1);

    if(sustained&&buffer.duration>.6){
       const loop=naturalLoop35(this.context,buffer,sample37)
       oscillator.buffer=loop.audio;oscillator.loop=true
       oscillator.loopStart=loop.start;oscillator.loopEnd=loop.end
     }
    const bow=/violin|viola|cello|string_ensemble|contrabass/.test(instrument)
    const length=Math.max(.04,sourceBeat==null?Number(note.duration||1)*60/(this.bpm||96):this.scheduledTime(endBeat)-now)
    const line=sustained?phrasing36(this,note,sourceBeat,length):null
    const reed=/oboe|clarinet|bassoon/.test(instrument)
    const attack=sustained?Math.min(length*.28,(line.link?(bow?.041:.026):(bow?.078:reed?.041:.055))*(1.15-.66*velocity)):.004
    if(sustained){
     const peak=Math.min(this.context.sampleRate*.43,(bow?3900:reed?3400:3700)+velocity*6400+(note.midi-60)*23)
     filter.Q.value=.38
     filter.frequency.setValueAtTime(peak*(bow?.67:.78),now)
     filter.frequency.linearRampToValueAtTime(peak,now+attack)
     filter.frequency.setTargetAtTime(peak*(bow?.81:.87),now+attack,Math.min(.29,length*.35))
    }
    gain.gain.setValueAtTime(0,now);if(sustained){gain.gain.linearRampToValueAtTime(level*.16,now+attack*.24);gain.gain.linearRampToValueAtTime(level*.83,now+attack*.7)}
    gain.gain.linearRampToValueAtTime(level,now+attack);
    // A short, velocity-dependent settling of the hammer attack sounds less clipped.
    if(sustained&&this.expressive){
      const bodyLevel=level*line.shape
      const settle=now+attack+Math.min(.095,length*.18)
      gain.gain.linearRampToValueAtTime(bodyLevel*(line.link?.93:.86),settle)
      if(length>.38){
       const peakTime=now+length*(bow?.58:.5)
       gain.gain.linearRampToValueAtTime(bodyLevel*(bow?1.055:1.015),peakTime)
       gain.gain.linearRampToValueAtTime(bodyLevel*(line.tail?.62:line.join?.9:.79),now+length*.9)
       filter.frequency.linearRampToValueAtTime((bow?4900:4300)+velocity*4700,peakTime)
       filter.frequency.linearRampToValueAtTime((bow?3900:3350)+velocity*3850,now+length*.92)
      }
    }else gain.gain.setTargetAtTime(level*(sustained?(bow?.94:.89):.88),now+attack,sustained?Math.min(.21,length*.28):.028);
    oscillator.connect(filter);filter.connect(gain);gain.connect(this.partBus(note.part||(note.percussion||note.instrument==='drums'?'drums':'default')));oscillator.start(now,sample37[1]/1000+(line?.offset||0));
    // Let long tones sing while short notes release a little early, as a
    // pianist does between phrases. The written duration remains unchanged.
    const articulation=note.duration<.45?.93:note.duration>2?1.015:1;
    const releaseBeat=this.expressive&&instrument==='salamander'?Math.min(endBeat+.3,Math.max(endBeat+note.duration*(articulation-1),note.expression?.pedalEndBeat||endBeat)):endBeat;
    const voice={oscillator,gain,layer,level,endBeat:instrument==='drums'?endBeat+4:releaseBeat};this.voices.add(voice);
    voice.startTime=now;
    const releaseTime=instrument==='drums'?now+Math.min(3,buffer.duration/oscillator.playbackRate.value):Math.max(now+.025,this.scheduledTime(releaseBeat));
    if(sustained&&this.expressive){
      const lead=line.repeat?Math.min(.068,length*.18):line.tail?Math.min(.065,length*.09):.004
      const fade=line.join?(bow?.043:.029):line.repeat?.015:line.tail?(bow?.07:.048):.03
      gain.gain.setTargetAtTime(.0001,Math.max(now+attack,releaseTime-lead),fade)
    }else gain.gain.setTargetAtTime(.0001,releaseTime,instrument==='drums'?.08:bow?.092:sustained?.071:.06);
    oscillator.stop(releaseTime+.5);
    oscillator.onended=()=>{oscillator.disconnect();filter.disconnect();gain.disconnect();this.voices.delete(voice);};
  }
  release(voice) {
    if(voice.released)return;voice.released=true;const now=this.context.currentTime;
    if(voice.startTime>now){voice.oscillator.stop(now);return;}
    if(voice.gain.gain.cancelAndHoldAtTime)voice.gain.gain.cancelAndHoldAtTime(now);else{voice.gain.gain.cancelScheduledValues(now);voice.gain.gain.setValueAtTime(voice.level,now);}
    voice.gain.gain.setTargetAtTime(.0001,now,.075);voice.oscillator.stop(now+.45);
  }
  tick() {
    if(!this.playing)return;this.advance();
    if(this.loop&&this.beat>=this.loop.to){
      this.loopDone++;
      if(this.loop.once||(this.loopRepeats&&this.loopDone>=this.loopRepeats)){
        const end=this.loop.to;this.clearLoop();this.pause();this.beat=end;this.onEnd();return;
      }
      this.restartLoop();return;
    }
    // Engraving can occupy the UI thread for hundreds of milliseconds. Queue
    // enough audio ahead to survive it; pause/seek cancels all future voices.
    // Keep a longer audio queue than one visual frame. PDF turns and large
    // score updates can briefly occupy the main thread; the audio clock keeps
    // moving, so a short look-ahead previously left an audible hole at the
    // next bar. The eight-second queue covers costly page turns; seek/pause
    // cancels future voices. Visual updates run on their own animation frame.
    const horizon=this.beatAtTime(this.timeAtBeat(this.clockBeat)+Math.max(0,this.context.currentTime+8-this.clockTime));
    while(this.nextPulse<=horizon&&this.nextPulse<this.totalBeats){
      const pulse=this.nextPulse++;
      const when=this.scheduledTime(pulse);
      if(when>=this.context.currentTime)this.onPulse(pulse,when);
    }
    while(this.next<this.score.events.length&&this.score.events[this.next].beat<=horizon) {
      const event=this.score.events[this.next++];
      const scheduled=this.scheduledTime(event.beat);
      // Never discard an onset after a momentary rendering stall. A late note
      // is still preferable to a silent beat, and subsequent notes remain on
      // the original transport grid.
      const audibleAt=Math.max(scheduled,this.context.currentTime+.008);
      const top=Math.max(...event.notes.map(n=>n.midi));
      for(const [i,note] of event.notes.entries())if(event.beat+note.duration>this.beat){
        // Keep the written pulse intact while avoiding machine-perfect attacks.
        // The deterministic curve makes playback stable between repetitions.
        const phrase=Math.sin((event.phraseProgress||0)*Math.PI)*.18-.09;
        // Shape loudness only; written onset times stay locked to the score.
        // A slow deterministic contour gives repeated phrases breath without
        // the unstable tempo changes caused by random micro-timing.
        const human=this.expressive?(1+phrase+.055*Math.sin(event.beat*1.37+i*1.91)+.025*Math.sin(event.beat*.41)) : 1;
        const isBass=(note.staff===2||note.midi<55)&&note.instrument!=='drums';
        const pulseAccent=isBass?(event.offset%2<.04?1.04:.91):1;
        const accompaniment=isBass?(.94+.055*Math.sin(event.beat*.73+note.midi*.11)) : 1;
        const melodicBoost=(note.instrument||this.instrument)==='drums'?1:note.midi===top?1.12:.82;
        const midiVelocity=(this.originalScore.midiSource||note.velocity!==undefined)?Math.max(.05,Math.min(1,Number(note.velocity)>1?Number(note.velocity)/127:Number(note.velocity)||.65)):null;
        const modelNote=!this.hasWrittenExpression&&this.expressive&&this.arrangement==='original'&&this.modelPerformance?.source===this.originalScore?this.modelPerformance.events[this.next-1]?.notes.find(n=>n.midi===note.midi):null;
        // The melody/accompaniment balance carries as much expression as the
        // overall level, so it is applied to written, arranged and modelled
        // touches alike; the model still supplies the phrasing within a voice.
        const modelVelocity=modelNote?Math.max(.2,Math.min(.92,modelNote.velocity))*.78+(note.expression?.velocity||.6)*.22:null;
        const velocity=this.expressive?Math.max(.14,Math.min(.92,(midiVelocity??note.generatedVelocity??modelVelocity??(note.expression?.velocity||.6)*(event.breath?.95:1)*human)*(midiVelocity!==null?1:melodicBoost*pulseAccent*accompaniment))):.72;
        // A generated performance may colour the touch, but it must never move
        // the written onset or duration. This preserves accompaniment rhythm.
        this.sound(note,event.beat+note.duration,velocity,0,audibleAt,event.beat);
      }
    }
    if(this.beat>=this.totalBeats){this.pause();this.beat=this.totalBeats;this.onEnd();}
  }
  pause(){this.generation++;if(this.playing)this.advance();this.playing=false;clearInterval(this.timer);cancelAnimationFrame(this.paintFrame);for(const voice of this.voices)this.release(voice);if(this.score){this.next=this.score.events.findIndex(e=>e.beat>=this.beat-.0001);if(this.next<0)this.next=this.score.events.length;}}
  rewind(){this.pause();this.beat=0;this.next=0;}
  stop(){this.rewind();}
  // A–B loop. `once` plays the range a single time and then stops, which is
  // what「只播这一段」means; `repeat` counts passes before falling through.
  setLoop(fromBeat,toBeat,{once=false,repeat=null}={}){
    if(!(Number(toBeat)>Number(fromBeat)))throw Error('循环区间无效，请换一段更长的范围');
    this.loop={from:Math.max(0,Number(fromBeat)),to:Number(toBeat),once};
    this.loopRepeats=repeat;
    this.loopDone=0;
    if(this.playing&&(this.beat<this.loop.from||this.beat>=this.loop.to))this.restartLoop();
    return {...this.loop};
  }
  clearLoop(){this.loop=null;this.loopRepeats=null;this.loopDone=0;}
  // Rewind the transport without tearing down the audio graph: the 8-second
  // look-ahead has already queued notes past the loop point, so those voices
  // are cancelled before the clock is moved back.
  restartLoop(){
    if(!this.loop||!this.context)return;
    const now=this.context.currentTime;
    for(const voice of [...this.voices]){
      if(voice.startTime<=now)continue;
      try{voice.oscillator.stop(now);}catch{}
      try{voice.oscillator.disconnect();voice.gain.disconnect();}catch{}
      this.voices.delete(voice);
    }
    this.beat=this.loop.from;
    this.clockBeat=this.beat;
    this.clockTime=Math.max(now,this.lastTime||now);
    this.lastTime=this.clockTime;
    this.next=this.score.events.findIndex(e=>e.beat>=this.beat-.0001);
    if(this.next<0)this.next=this.score.events.length;
    this.nextPulse=Math.ceil(this.beat-.0001);
    this.onUpdate({beat:this.beat,index:this.displayIndex(this.beat),totalBeats:this.totalBeats,playing:true});
  }
}

const loopCache35=new WeakMap()
function naturalLoop35(context,buffer,sample37){
 const hit=loopCache35.get(buffer)
 if(hit)return hit
 const {sampleRate:rate,length:N,numberOfChannels:channels}=buffer
 const calibrated=sample37[2]>0&&sample37[3]*rate/100<N-rate*.04
 const start=calibrated?Math.round(rate*sample37[2]/100):Math.floor(N*.29),center=calibrated?Math.round(rate*sample37[3]/100):Math.floor(N*.65),fade=Math.min(Math.round(rate*.062),Math.floor(N*.095))
 const data=Array.from({length:channels},(_,i)=>buffer.getChannelData(i))
 let end=center,best=-Infinity
 // Use the same pair of phase-aligned points for all channels.
 const span=Math.min(Math.floor(rate*.018),Math.floor(N*.06))
 for(let p=center-span;p<center+span;p++){
  if(data[0][p-1]>0||data[0][p]<=0)continue
  let xy=0,xx=1e-12,yy=1e-12
  for(const src of data)for(let j=-fade;j<0;j+=7){
   const a=src[start+j],b=src[p+j];xy+=a*b;xx+=a*a;yy+=b*b
  }
  const score=2*xy/(xx+yy)
  if(score>best){best=score;end=p}
 }
 const audio=context.createBuffer(channels,end,rate)
 for(let c=0;c<channels;c++){
  const dst=audio.getChannelData(c),src=data[c];dst.set(src.subarray(0,end))
  for(let i=0;i<fade;i++){
   const f=.5-.5*Math.cos(Math.PI*i/(fade-1))
   const scale=1/Math.sqrt(1-2*f*(1-f)*(1-Math.max(0,best)))
   dst[end-fade+i]=scale*((1-f)*src[end-fade+i]+f*src[start-fade+i])
  }
 }
 const result={audio,start:start/rate,end:end/rate};loopCache35.set(buffer,result);return result
}

// Inspect only the current part and voice. Preserve the written start and stop grid.
function phrasing36(player,note,beat,seconds){
 const events=player.score?.events||[],i=player.next-1
 const plain={link:false,join:false,repeat:false,tail:false,shape:1,offset:0}
 if(!player.expressive||events[i]?.beat!==beat||note.percussion||note.expression?.staccato)return plain
 const lane=n=>n.part===note.part&&n.voice===note.voice&&n.staff===note.staff&&n.instrument===note.instrument
 const near=(step)=>{
  for(let j=i+step;j>=0&&j<events.length&&Math.abs(i-j)<48;j+=step){
   const e=events[j]
   if(step>0&&e.beat>beat+note.duration+.2)break
   if(step<0&&e.beat<beat-12)break
   let match=null
   for(const n of e.notes)if(lane(n)&&(!match||Math.abs(n.midi-note.midi)<Math.abs(match.midi-note.midi)))match=n
   if(match)return {n:match,e}
  }
 }
 const before=near(-1),after=near(1)
 const gap=Math.min(.085,note.duration*.16)
 const from=before&&!before.e.breath&&!before.n.expression?.staccato&&Math.abs(before.e.beat+before.n.duration-beat)<=gap
 const to=after&&!events[i].breath&&!after.n.expression?.staccato&&Math.abs(beat+note.duration-after.e.beat)<=gap
 const link=!!from&&Math.abs(before.n.midi-note.midi)<=7&&before.n.midi!==note.midi
 const join=!!to&&Math.abs(after.n.midi-note.midi)<=7&&after.n.midi!==note.midi
 const repeat=!!to&&after.n.midi===note.midi
 const rise=link?Math.max(-1,Math.min(1,(note.midi-before.n.midi)/5)):0
 const tail=!to&&seconds>.21
 const shape=(link?.96:1.015)*(1+.065*rise)*(tail?.955:1)
 return {link,join,repeat,tail,shape,offset:link?Math.min(.06,seconds*.17):0}
}
