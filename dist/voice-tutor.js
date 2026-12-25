// 语音陪练：把远端实时通道接成项目里的一个面板。
// 上行 pcm_s16le 16 kHz、200 ms 一帧；下行是 JSON 里的 base64 PCM（24 kHz），不是二进制帧。

const ACCENT = "#874357";
const STATE_TEXT = {
  idle: "未开始",
  connecting: "正在接通",
  live: "正在对话",
  closing: "正在结束",
};

let mounted = null;

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text != null) node.textContent = text;
  return node;
}

export function createVoiceTutor() {
  if (mounted) return mounted;

  // ── 面板骨架 ──
  const root = el("section", "voice-tutor");
  root.setAttribute("aria-label", "语音陪练");
  root.innerHTML = `
    <i class="vt-sheen" aria-hidden="true"></i>
    <header class="vt-head">
      <span class="vt-dot" data-state="idle"></span>
      <strong>语音陪练</strong>
      <span class="vt-state">未开始</span>
      <button class="vt-min" type="button" aria-label="最小化" title="最小化（通话不中断）">
        <svg viewBox="0 0 20 20" width="13" height="13" aria-hidden="true" focusable="false">
          <path d="M5.4 8.2 10 12.6l4.6-4.4" fill="none" stroke="currentColor"
                stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>
        </svg>
      </button>
    </header>
    <div class="vt-body">
      <div class="vt-meter"><i></i></div>
      <div class="vt-log" role="log" aria-live="polite"></div>
    </div>
    <footer class="vt-foot">
      <label class="vt-vol" title="老师音量">
        <svg viewBox="0 0 20 20" width="15" height="15" aria-hidden="true" focusable="false">
          <path d="M4 8h2.2L9.6 5v10L6.2 12H4z" fill="currentColor"/>
          <path d="M12.4 7.6a3.4 3.4 0 0 1 0 4.8" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>
        </svg>
        <div class="vt-slider" role="slider" tabindex="0" aria-label="老师音量"
             aria-valuemin="0" aria-valuemax="300" aria-valuenow="120">
          <i class="vt-slider-track"></i><i class="vt-slider-fill"></i><i class="vt-slider-knob"></i>
        </div>
      </label>
      <button class="vt-start" type="button" aria-label="开始对话" title="开始对话">
        <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true" focusable="false">
          <path d="M4.6 3.2c.5-.5 1.3-.5 1.8 0l1.6 1.6c.5.5.5 1.3 0 1.8l-.7.7c-.2.2-.2.6 0 .9 1 1.5 2.4 2.9 3.9 3.9.3.2.7.2.9 0l.7-.7c.5-.5 1.3-.5 1.8 0l1.6 1.6c.5.5.5 1.3 0 1.8l-.9.9c-.8.8-2 1-3 .6-2.3-.9-4.4-2.6-6.4-4.6S4.1 8.3 3.2 6c-.4-1-.2-2.2.6-3z" fill="currentColor"/>
        </svg>
      </button>
      <button class="vt-stop" type="button" hidden disabled aria-label="结束对话" title="结束对话">
        <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true" focusable="false">
          <g transform="rotate(135 10 10)">
            <path d="M4.6 3.2c.5-.5 1.3-.5 1.8 0l1.6 1.6c.5.5.5 1.3 0 1.8l-.7.7c-.2.2-.2.6 0 .9 1 1.5 2.4 2.9 3.9 3.9.3.2.7.2.9 0l.7-.7c.5-.5 1.3-.5 1.8 0l1.6 1.6c.5.5.5 1.3 0 1.8l-.9.9c-.8.8-2 1-3 .6-2.3-.9-4.4-2.6-6.4-4.6S4.1 8.3 3.2 6c-.4-1-.2-2.2.6-3z" fill="currentColor"/>
          </g>
        </svg>
      </button>
      <span class="vt-note"></span>
    </footer>`;

  const style = el("style");
  style.textContent = `
  .voice-tutor{position:fixed;right:22px;bottom:22px;width:376px;max-height:min(72vh,620px);
    display:flex;flex-direction:column;z-index:9000;border-radius:18px;overflow:hidden;
    background:#ffffffdd;backdrop-filter:blur(18px) saturate(1.2);
    border:1px solid #ffffffc9;box-shadow:0 18px 48px #49374726,0 2px 8px #49374714;
    font:14px/1.6 "微软雅黑","PingFang SC",sans-serif;color:#3c2f36}
  .voice-tutor[hidden]{display:none}
  .voice-tutor{transform-origin:100% 100%;will-change:transform,opacity}
  .voice-tutor.vt-in{animation:vt-balloon-in .44s cubic-bezier(.32,1.42,.52,1) both}
  .voice-tutor.vt-out{animation:vt-balloon-out .24s cubic-bezier(.55,0,.8,.2) both}
  @keyframes vt-balloon-in{
    0%{transform:scale(.10);opacity:0;filter:blur(7px)}
    58%{transform:scale(1.045);opacity:1;filter:blur(0)}
    100%{transform:scale(1);opacity:1}}
  @keyframes vt-balloon-out{
    0%{transform:scale(1);opacity:1;filter:blur(0)}
    100%{transform:scale(.12);opacity:0;filter:blur(5px)}}
  @keyframes vt-entry-pop{
    0%{transform:scale(.35);opacity:0}
    62%{transform:scale(1.14);opacity:1}
    100%{transform:scale(1);opacity:1}}
  @media (prefers-reduced-motion:reduce){
    .voice-tutor.vt-in,.voice-tutor.vt-out{animation:none}}
  .vt-head{display:flex;align-items:center;gap:8px;padding:12px 14px 10px;border-bottom:1px solid #87435718}
  .vt-head strong{font-size:14.5px;letter-spacing:.02em}
  .vt-state{font-size:11.5px;color:#8a7f86;margin-left:auto}
  .vt-dot{width:8px;height:8px;border-radius:50%;background:#c9bfc5;flex:none}
  .vt-dot[data-state="connecting"]{background:#d9a03a;animation:vt-pulse 1s infinite}
  .vt-dot[data-state="live"]{background:#3aa06a}
  .vt-dot[data-state="closing"]{background:#b06a6a}
  @keyframes vt-pulse{50%{opacity:.35}}
  .vt-close{margin-left:4px;border:0;background:transparent;font-size:19px;line-height:1;
    color:#8a7f86;cursor:pointer;padding:0 2px}
  .vt-body{padding:12px 14px 6px;overflow:auto;flex:1}
  .vt-hint{margin:0 0 10px;font-size:11.5px;color:#8a7f86;line-height:1.55}
  .vt-meter{height:4px;border-radius:2px;background:#87435714;overflow:hidden;margin-bottom:10px}
  .vt-meter i{display:block;height:100%;width:0;background:${ACCENT};transition:width .08s linear}
  .vt-log{display:flex;flex-direction:column;gap:8px;min-height:88px}
  .vt-line{max-width:92%;padding:7px 10px;border-radius:12px;font-size:12.5px;line-height:1.55;word-break:break-word}
  .vt-line.me{align-self:flex-end;background:#87435712;color:#5d3f4c}
  .vt-line.ai{align-self:flex-start;background:#f4eef1;color:#42333a}
  .vt-line.sys{align-self:center;background:transparent;color:#a09098;font-size:11.5px;padding:2px}
  .vt-foot{display:flex;flex-wrap:wrap;align-items:center;gap:10px;padding:9px 14px 11px;
    border-top:1px solid #87435718}
  .vt-foot button{border:1px solid #87435728;background:#fff9;color:${ACCENT};padding:0;
    cursor:pointer;transition:background .15s,transform .15s}
  .vt-foot button:hover:not(:disabled){background:#87435710}
  .vt-foot button:disabled{opacity:.42;cursor:default}
  .vt-foot button[hidden]{display:none !important}
  .vt-vol{display:flex;align-items:center;gap:8px;flex:1;min-width:0;height:34px;
    color:${ACCENT};opacity:.9;line-height:0}
  .vt-vol svg{flex:0 0 auto}
  .vt-slider{position:relative;flex:1;min-width:0;height:24px;display:flex;align-items:center;
    cursor:pointer;touch-action:none;outline:none}
  .vt-slider-track{position:absolute;left:0;right:0;height:5px;border-radius:3px;background:#87435726}
  .vt-slider-fill{position:absolute;left:0;height:5px;border-radius:3px;background:${ACCENT};width:40%}
  .vt-slider-knob{position:absolute;width:14px;height:14px;border-radius:50%;background:#fff;
    border:2px solid ${ACCENT};box-shadow:0 1px 3px #49374733;left:calc(40% - 7px)}
  .vt-slider:focus-visible .vt-slider-knob{box-shadow:0 0 0 3px #87435733}
  .vt-vol-range::-webkit-slider-runnable-track{height:5px;border-radius:3px;
    background:linear-gradient(to right, ${ACCENT} 0 var(--fill, 40%), #87435726 var(--fill, 40%) 100%)}
  .vt-vol-range::-webkit-slider-thumb{-webkit-appearance:none;width:14px;height:14px;border-radius:50%;
    background:#fff;border:2px solid ${ACCENT};margin-top:-4.5px;box-shadow:0 1px 3px #49374733}
  .vt-vol-range::-moz-range-track{height:5px;border-radius:3px;background:#87435726}
  .vt-vol-range::-moz-range-progress{height:5px;border-radius:3px;background:${ACCENT}}
  .vt-vol-range::-moz-range-thumb{width:12px;height:12px;border-radius:50%;background:#fff;
    border:2px solid ${ACCENT}}
  .vt-foot .vt-start,.vt-foot .vt-stop{width:34px;height:34px;border-radius:50%;flex:0 0 auto;
    display:inline-flex;align-items:center;justify-content:center}
  .vt-foot .vt-start:not(:disabled):hover,
  .vt-foot .vt-stop:not(:disabled):hover{transform:scale(1.06)}
  .vt-foot .vt-start:not(:disabled):active,
  .vt-foot .vt-stop:not(:disabled):active{transform:scale(.95)}
  .vt-foot svg{pointer-events:none}
  .vt-start.is-running svg{animation:vt-spin 7s linear infinite}
  .vt-stop:not(:disabled){animation:vt-ring 2.4s ease-in-out infinite}
  @keyframes vt-spin{to{transform:rotate(360deg)}}
  @keyframes vt-ring{0%,100%{box-shadow:0 0 0 0 #87435700}50%{box-shadow:0 0 0 5px #87435714}}
  .vt-note{font-size:10.5px;color:#a09098;margin-left:auto;text-align:right}

  /* ── iOS 液态玻璃 ── */
  .voice-tutor{background:rgba(255,255,255,.26);
    -webkit-backdrop-filter:blur(36px) saturate(200%) brightness(1.07);
    backdrop-filter:blur(36px) saturate(200%) brightness(1.07);
    border:0;border-radius:28px;
    box-shadow:
      inset 0 1px 0 rgba(255,255,255,.66),
      inset 0 -18px 26px -22px rgba(255,255,255,.58),
      inset 0 0 0 1px rgba(255,255,255,.20),
      0 28px 66px -24px rgba(70,34,52,.42),
      0 2px 10px rgba(70,34,52,.10);
    transition:width .26s cubic-bezier(.32,.72,0,1),border-radius .26s cubic-bezier(.32,.72,0,1)}
  .voice-tutor::before{content:"";position:absolute;inset:0;border-radius:inherit;pointer-events:none;
    background:radial-gradient(120% 88% at 12% -8%,rgba(255,255,255,.44),rgba(255,255,255,0) 54%)}
  .voice-tutor::after{content:"";position:absolute;inset:0;border-radius:inherit;padding:1px;pointer-events:none;
    background:linear-gradient(180deg,rgba(255,255,255,.82),rgba(255,255,255,.10) 42%,rgba(255,255,255,0) 70%),
               linear-gradient(0deg,rgba(255,255,255,.32),rgba(255,255,255,0) 34%);
    -webkit-mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0);
    -webkit-mask-composite:xor;
    mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0);
    mask-composite:exclude}
  .vt-head,.vt-body,.vt-foot{position:relative;z-index:1}
  .vt-sheen{position:absolute;inset:-34% -22%;pointer-events:none;z-index:0;
    background:
      radial-gradient(38% 46% at 22% 18%,rgba(255,255,255,.55),rgba(255,255,255,0) 70%),
      radial-gradient(34% 40% at 80% 24%,rgba(198,178,255,.26),rgba(255,255,255,0) 72%),
      radial-gradient(42% 46% at 62% 84%,rgba(255,184,212,.22),rgba(255,255,255,0) 74%);
    filter:blur(14px);opacity:.9;animation:vt-sheen 20s ease-in-out infinite alternate}
  @keyframes vt-sheen{
    from{transform:translate3d(-6%,-4%,0) rotate(-3deg)}
    to{transform:translate3d(6%,5%,0) rotate(3deg)}}
  @media (prefers-reduced-motion:reduce){.vt-sheen{animation:none}}
  .vt-head{padding:11px 10px 10px 16px;border-bottom:1px solid rgba(255,255,255,.52)}
  .vt-head strong{color:#2e252c;font-weight:600;letter-spacing:.03em}
  .vt-state{color:#7d6c76}
  .vt-dot{box-shadow:0 0 0 3px rgba(255,255,255,.42)}
  .vt-min{margin-left:6px;width:22px;height:22px;flex:0 0 auto;border-radius:50%;border:1px solid rgba(255,255,255,.72);
    background:rgba(255,255,255,.5);color:#6c5964;display:inline-flex;align-items:center;justify-content:center;
    cursor:pointer;padding:0;transition:background .16s,transform .16s;
    box-shadow:inset 0 1px 0 rgba(255,255,255,.9),0 2px 6px -2px rgba(70,34,52,.3)}
  .vt-min:hover{background:rgba(255,255,255,.78)}
  .vt-min:active{transform:scale(.92)}
  .vt-body{padding:12px 14px 8px}
  .vt-meter{background:transparent;height:3px;min-height:3px}
  .vt-meter i{background:linear-gradient(90deg,#b3698a,#874357)}
  .vt-line.ai{background:rgba(255,255,255,.6);color:#332a31;border:1px solid rgba(255,255,255,.72);
    box-shadow:inset 0 1px 0 rgba(255,255,255,.86),0 2px 8px -3px rgba(70,34,52,.16)}
  .vt-line.me{background:rgba(135,67,87,.16);color:#4a2a37;border:1px solid rgba(255,255,255,.48);
    box-shadow:inset 0 1px 0 rgba(255,255,255,.6)}
  .vt-line.sys{background:rgba(255,255,255,.4);color:#8a7a85;border-radius:10px;padding:2px 9px}
  .vt-foot{border-top:1px solid rgba(255,255,255,.5);
    background:linear-gradient(180deg,rgba(255,255,255,0),rgba(255,255,255,.2))}
  .vt-foot button{background:rgba(255,255,255,.5);border:1px solid rgba(255,255,255,.74);
    box-shadow:inset 0 1px 0 rgba(255,255,255,.9),0 3px 10px -4px rgba(70,34,52,.3)}
  .vt-foot button:hover:not(:disabled){background:rgba(255,255,255,.78)}
  .vt-slider-track{background:rgba(120,90,105,.2)}
  .vt-slider-fill{background:linear-gradient(90deg,#b3698a,#874357)}
  .vt-slider-knob{background:radial-gradient(circle at 34% 28%,#fff,#f4ecf0 72%);
    border:1px solid rgba(255,255,255,.95);box-shadow:0 2px 6px rgba(70,34,52,.34)}

  .vt-min svg{transition:transform .22s cubic-bezier(.32,.72,0,1)}
  @media (max-width:720px){.voice-tutor{right:10px;left:10px;width:auto;bottom:10px}}
  `;

  document.head.append(style);
  document.body.append(root);
  root.hidden = true;

  const dot = root.querySelector(".vt-dot");
  const stateLabel = root.querySelector(".vt-state");
  const log = root.querySelector(".vt-log");
  const meter = root.querySelector(".vt-meter i");
  const startBtn = root.querySelector(".vt-start");

  function setRunningUi(running) {
    startBtn.hidden = running;
    stopBtn.hidden = !running;
    startBtn.disabled = running;
    stopBtn.disabled = !running;
  }

  function micHint(error) {
    const name = (error && error.name) || "";
    if (name === "NotAllowedError" || name === "SecurityError") {
      return "没有麦克风权限：点地址栏左侧的锁图标，把「麦克风」改成允许，然后刷新页面";
    }
    if (name === "NotFoundError") return "没有找到麦克风设备";
    if (name === "NotReadableError") return "麦克风被其它程序占用了，先关掉录音/会议软件再试";
    return "无法打开麦克风：" + (error && error.message ? error.message : name);
  }

  function playIcon() {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 20 20");
    svg.setAttribute("width", "19");
    svg.setAttribute("height", "19");
    svg.setAttribute("aria-hidden", "true");
    const path = document.createElementNS(ns, "path");
    path.setAttribute("d", "M6.6 4.2v11.6L15.8 10z");
    path.setAttribute("fill", "currentColor");
    svg.append(path);
    return svg;
  }

  function restartIcon() {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 20 20");
    svg.setAttribute("width", "17");
    svg.setAttribute("height", "17");
    svg.setAttribute("aria-hidden", "true");
    const path = document.createElementNS(ns, "path");
    path.setAttribute("d", "M10 4.6a5.4 5.4 0 1 1-5.2 6.9h2a3.5 3.5 0 1 0 .9-3.6V10H5.3V4.9h2.1v1.6A5.4 5.4 0 0 1 10 4.6z");
    path.setAttribute("fill", "currentColor");
    svg.append(path);
    return svg;
  }
  const stopBtn = root.querySelector(".vt-stop");
  const note = root.querySelector(".vt-note");

  const session = {
    id: null,
    socket: null,
    audio: null,
    stream: null,
    source: null,
    node: null,
    analyser: null,
    playCursor: 0,
    running: false,
    frames: 0,
    sent: 0,
    rows: new Map(),
    playing: new Map(),
    introFrames: null,
    preStream: null,
    gain: null,
    bytesIn: 0,
    info: null,
  };

  function setState(value, text) {
    dot.dataset.state = value;
    stateLabel.textContent = text || STATE_TEXT[value] || value;
  }

  function scrollLogToEnd() {
    try {
      const scroller = (log && log.closest(".vt-body")) || (log && log.parentElement);
      if (scroller) scroller.scrollTop = scroller.scrollHeight;
    } catch { }
  }

  function say(kind, text) {
    if (!text) return;
    const line = el("div", "vt-line " + kind, text);
    log.append(line);
    log.scrollTop = log.scrollHeight;
    while (log.children.length > 60) log.firstChild.remove();
  }

  function fail(message) {
    logEvent("error", message);
    say("sys", message);
    note.textContent = message.slice(0, 40);
  }

  // ── 下行音频：JSON 里的 base64 PCM，24 kHz ──
  function ensureGain() {
    if (!session.audio) return null;
    if (session.gain && session.gain.context !== session.audio) session.gain = null;
    if (!session.gain) {
      session.gain = session.audio.createGain();
      session.gainSeq = (session.gainSeq || 0) + 1;
      let saved = 120;
      try { saved = Number(localStorage.getItem("piano.voice.volume") || "120"); } catch { }
      session.gain.gain.value = Math.max(0, Math.min(3, saved / 100));
      session.gain.connect(session.audio.destination);
      try {
        session.outMeter = session.audio.createAnalyser();
        session.outMeter.fftSize = 256;
        session.gain.connect(session.outMeter);   // 只测电平，不接扬声器
      } catch { session.outMeter = null; }
    }
    return session.gain;
  }

  function pcmToWav(bytes, rate) {
    const total = bytes.byteLength;
    const buffer = new ArrayBuffer(44 + total);
    const view = new DataView(buffer);
    const write = (offset, text) => {
      for (let i = 0; i < text.length; i += 1) view.setUint8(offset + i, text.charCodeAt(i));
    };
    write(0, "RIFF"); view.setUint32(4, 36 + total, true); write(8, "WAVEfmt ");
    view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
    view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true);
    view.setUint16(32, 2, true); view.setUint16(34, 16, true);
    write(36, "data"); view.setUint32(40, total, true);
    new Uint8Array(buffer, 44).set(new Uint8Array(bytes));
    return new Blob([buffer], { type: "audio/wav" });
  }

  function logEvent(kind, text) {
    session.logLines = session.logLines || [];
    session.logLines.push({ t: new Date().toISOString(), kind, text: String(text || "").slice(0, 200) });
    if (session.logLines.length > 2000) session.logLines.shift();
  }

  function enqueue(base64, rate) {
    session.playedChunks = (session.playedChunks || 0) + 1;
    // 下行音频可能比开麦更早到；没有 context 就直接 return 会让"听不到老师说话"且无报错
    if (!session.audio) {
      try { session.audio = new AudioContext({ latencyHint: "interactive" }); } catch { return; }
    }
    if (session.audio.state === "suspended") session.audio.resume().catch(() => { });
    if (!session.audio || !base64) return;
    const raw = atob(base64);
    if (!raw.length || raw.length % 2) return;
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    const view = new DataView(bytes.buffer);
    const frames = bytes.length >> 1;
    session.recDown = session.recDown || [];
    if (session.recDown.length < 600 * 12) session.recDown.push(new Uint8Array(bytes));
    const buffer = session.audio.createBuffer(1, frames, rate || 24000);
    const channel = buffer.getChannelData(0);
    for (let i = 0; i < frames; i++) channel[i] = view.getInt16(i * 2, true) / 32768;

    ensureGain();
    const now = session.audio.currentTime;
    if (session.playCursor < now + 0.05) session.playCursor = now + 0.08;
    const src = session.audio.createBufferSource();
    src.buffer = buffer;
    src.connect(session.gain || session.audio.destination);
    session.sources = session.sources || [];
    session.sources.push(src);
    src.onended = () => {
      try { session.sources = session.sources.filter((item) => item !== src); } catch { }
      const hook = src.__vtDone;
      if (hook) { src.__vtDone = null; try { hook(); } catch { } }
    };
    src.start(session.playCursor);
    session.playCursor += buffer.duration;
    const chunkDur = buffer.duration;
    session.audioMs = (session.audioMs || 0) + buffer.duration * 1000;
    session.lastChunkEnd = session.playCursor;
    session.bytesIn += bytes.length;
    return { dur: chunkDur, source: src };
  }

  // ── 老师被远端挂断时自动重拨（不伪造学生语音），并把刚才的对话带进新会话 ──
  function dialogTail() {
    const map = session.dialogMap;
    if (!map || !map.size) return "";
    const lines = [...map.values()].slice(-6);
    const NL = String.fromCharCode(10);
    return NL + "刚才你们已经聊到这里（接着往下说，不要重新自我介绍、不要重问曲目）：" + NL
      + lines.map((item) => item.who + "：" + item.text).join(NL);
  }

  function requestReconnect(reason, network = false) {
    if (session.userEnded) { stop(); return; }
    session.reconnectCount = (session.reconnectCount || 0) + 1;
    if (session.reconnectCount > (network ? 8 : 3)) {
      fail("老师那边一直断开，过一会儿再试");
      return;
    }
    const lived = session.callStartedAt ? (Date.now() - session.callStartedAt) : 60000;
    const gap = network ? Math.min(30000, 1000 * 2 ** (session.reconnectCount - 1)) : lived < 15000 ? 25000 : 2000;   // 刚接通就断 → 远端在限流，退远一点再拨
    say("sys", reason + "，" + Math.round(gap / 1000) + " 秒后自动重拨（第 "
      + session.reconnectCount + " 次）");
    logEvent("reconnect", reason + " #" + session.reconnectCount + " gap=" + gap);
    stop(true);
    clearTimeout(session.reconnectTimer);
    // stop() 是异步的，running 可能还没落下来；等它真的停下再拨，否则 start() 会直接 return。
    const tryStart = (attempt) => {
      if (session.userEnded) return;
      if (session.running) {
        if (attempt < 10) session.reconnectTimer = setTimeout(() => tryStart(attempt + 1), 400);
        return;
      }
      start(true);
    };
    session.reconnectTimer = setTimeout(() => tryStart(0), gap);
  }

  function sendCtl(payload) {
    try {
      if (session.socket && session.socket.readyState === WebSocket.OPEN) {
        session.socket.send(JSON.stringify(payload));
      }
    } catch { /* 忽略 */ }
  }

  function onEvent(event) {
    switch (event.type) {
      case "media.chunk": {
        stopRingBack();
        if (!session.firstAudioAt) logEvent("first-audio", "首个音频分片到达");
        session.reconnectCount = 0;
        session.firstAudioAt = Date.now();
        clearTimeout(session.redialTimer);
        const queued = enqueue(event.data, event.sample_rate) || null;
        const chunkDur = queued ? queued.dur : 0;
        // 官方客户端会回报「这段我播了多久、播完了」。
        // 不回 playback.completed，服务端就一直以为老师在说话，永远不进入「该学生说」。
        const mid = event.message_id || event.id;
        const rel = session.origin && session.audio
          ? Math.max(0, Math.round((session.audio.currentTime - session.origin) * 1000)) : null;
        let rec = session.playing.get(mid);
        if (!rec) {
          // 官方客户端在 started 里带这组时间线字段，服务端据此排「老师说完了」的时刻。
          // 少这几个字段，它会拿收到分片的时间当播放时间，于是我们还在放，它已经开始等学生。
          const startAt = Math.max(0, session.playCursor - chunkDur);
          rec = { dur: 0, startRel: rel, startAt };
          session.playing.set(mid, rec);
          if (rel !== null) {
            sendCtl({ type: "playback.started", id: event.id, played_ms: 0, generation: 1,
                      capture_relative_playback_ms: rel });
          }
        }
        rec.dur += (Math.ceil((event.data || "").length * 3 / 4) / 2) /
                   (event.sample_rate || 24000) * 1000;
        rec.endsAt = session.playCursor;   // 这段音频排到哪个绝对时刻结束
        if (queued && queued.source) rec.lastSource = queued.source;
        if (event.final) {
          session.playing.delete(mid);
          const done = { type: "playback.completed", id: event.id,
                         played_ms: Math.round(rec.dur), generation: 1 };
          if (rel !== null) done.capture_relative_finished_ms = rel;
          // 关键：等这段音频**真正播完**再告诉远端「我说完了」。
          // 之前一收到最后一片就回，远端以为老师已经闭嘴，开始等学生；
          // 而我们这边还要放十几秒 —— 学生的声音落在「老师还在说」的时段里被当成插话，
          // 等它开始听的时候学生已经停了，于是它判定「你不说话」并挂断。
          // 用「最后一片音频真的播完」的时刻回报，不用定时器 ——
          // 定时器在多轮之后会越算越偏，导致远端迟迟收不到"说完了"，
          // 于是它既不吐字幕也不再接下一句。
          let sent = false;
          const audio = session.audio;
          const finish = () => {
            if (sent) return;
            sent = true;
            if (session.pendingFinish === finish) session.pendingFinish = null;
            clearTimeout(rec.fallback);
            sendCtl(done);
            if (event.opening) {
              session.openingDone = true;
              say("sys", "轮到你了");
            }
          };
          session.pendingFinish = finish;
          const lastSource = (queued && queued.source) || rec.lastSource || null;
          rec.lastSource = lastSource;
          const remaining = audio
            ? Math.max(0, ((rec.endsAt || audio.currentTime) - audio.currentTime) * 1000) : 0;
          if (lastSource && remaining > 80) {
            lastSource.__vtDone = finish;
            // 兜底：节点被系统掐掉等原因没触发 onended 时，最多多等 1.5 秒
            rec.fallback = setTimeout(finish, remaining + 1500);
          } else {
            finish();
          }
          const nowAt = session.audio ? session.audio.currentTime : 0;
          logEvent("completed", "id=" + String(mid).slice(-6) + " 剩余 " + Math.round(remaining)
            + "ms cursor=" + Math.round(session.playCursor) + " now=" + Math.round(nowAt)
            + " dur=" + Math.round(rec.dur));
        }
        if (session.pendingCapture) {
          // 一段回复会分成多条 final，真正的「说完了」是后面不再有音频。
          clearTimeout(session.quietTimer);
          session.quietTimer = setTimeout(() => {
            if (session.pendingCapture) armCapture();
          }, 1200);
        }
        break;
      }
      case "media.caption":
      case "caption":
        logEvent("caption", String(event.text || "").slice(0, 40));
        if (event.text) say("ai", event.text);
        break;
      case "session.ready":
        setState("live");
        break;
      case "session.input":
        if (event.opening) {
          say("sys", "老师在开场");
        } else if (session.pendingCapture) {
          armCapture();
        }
        break;
      case "session.draining":
        setState("closing", "老师收尾中");
        break;
      case "session.ended":
        if (session.userEnded || session.stopping) stop();
        else requestReconnect("老师那边挂断了");
        break;
      case "relay.intro":
        loadIntro(event.url);
        break;
      case "relay.error":
        fail(event.message || "通道异常");
        break;
      case "error":
      case "session.error":
        // 远端常见：session_unavailable（会话暂时不可用，请重新开始）
        fail(event.message || ("会话异常：" + (event.code || "")));
        break;
      case "conversation.updated": {
        if (!event.text) break;
        if ((event.role === "user" || event.role === "participant") &&
            Date.now() < (session.suppressUserCaptionUntil || 0)) return;
        const who = event.role === "user" || event.role === "participant" ? "你" : "唐秋鸣";
        logEvent("conv", who + ":" + String(event.text).slice(0, 30));
        if (who === "你" && session.pendingFinish) {
          logEvent("flush", "学生已开口，提前回报老师说完");
          session.pendingFinish();
        }
        session.dialogMap = session.dialogMap || new Map();
        session.dialogMap.set(event.id || ("d" + Date.now()), { who, text: String(event.text).slice(0, 160) });
        if (session.dialogMap.size > 12) {
          session.dialogMap.delete(session.dialogMap.keys().next().value);
        }
        const key = event.id || "u" + Date.now();
        let row = session.rows.get(key);
        if (!row) {
          row = el("div", "vt-line " + (who === "你" ? "me" : "ai"), who + "：" + event.text);
          log.append(row);
          session.rows.set(key, row);
        } else {
          row.textContent = who + "：" + event.text;
          scrollLogToEnd();
        }
        log.scrollTop = log.scrollHeight;
        break;
      }
      default:
        break;
    }
  }

  // ── 采集 ──
  let warmedIntroText = null;
  function warmIntro() {
    const src = typeof window !== "undefined" ? window.__scoreSource : null;
    const line = introSentence();
    if (!src || !line || line === warmedIntroText) return;
    warmedIntroText = line;
    try {
      const socket = new WebSocket(location.protocol === "https:"
        ? `wss://${location.host}/voice-ws` : `ws://127.0.0.1:5177/voice`);
      socket.onopen = () => socket.send(JSON.stringify({ type: "relay.init", warm: true, text: line }));
      socket.onmessage = () => { try { socket.close(); } catch { } };
      socket.onerror = () => { try { socket.close(); } catch { } };
      setTimeout(() => { try { socket.close(); } catch { } }, 90000);
    } catch (error) { /* 忽略 */ }
  }

  async function loadIntro(url) {
    try {
      const response = await fetch(url);
      const buffer = await response.arrayBuffer();
      const view = new DataView(buffer);
      let offset = 12, dataOffset = -1, dataLength = 0;
      while (offset + 8 <= buffer.byteLength) {
        const id = String.fromCharCode(view.getUint8(offset), view.getUint8(offset + 1),
                                       view.getUint8(offset + 2), view.getUint8(offset + 3));
        const size = view.getUint32(offset + 4, true);
        if (id === "data") {
          dataOffset = offset + 8;
          dataLength = Math.min(size, buffer.byteLength - dataOffset);
          break;
        }
        offset += 8 + size + (size % 2);
      }
      if (dataOffset < 0 || dataLength < 320) return;
      const pcm = new Uint8Array(buffer, dataOffset, dataLength);
      const frames = [];
      for (let i = 0; i < pcm.length; i += 6400) {
        frames.push(pcm.slice(i, Math.min(i + 6400, pcm.length)));
      }
      session.introFrames = frames;
    } catch (error) { /* 合成失败就当没有 */ }
  }

  function playIntro(frames, done) {
    let index = 0;
    const timer = setInterval(() => {
      if (!session.running || index >= frames.length) {
        clearInterval(timer);
        done();
        return;
      }
      try {
        if (session.socket && session.socket.readyState === WebSocket.OPEN) {
          session.socket.send(frames[index++].buffer);
        }
      } catch (error) { /* 忽略 */ }
    }, 200);
  }

  function buildRingBuffer(context) {
    // 木琴音色：正弦基频 + 2.01 倍泛音，快速衰减；两遍动机 + 静默，循环播放
    if (session.ringBuffer) return session.ringBuffer;
    const rate = 16000;
    const notes = [659.25, 783.99, 880.0, 783.99, 659.25, 783.99, 880.0, 1046.5];
    const step = 0.18;
    const total = Math.round(rate * (notes.length * step * 2 + 0.9));
    const pcm = new Float32Array(total);
    for (let round = 0; round < 2; round += 1) {
      notes.forEach((freq, index) => {
        const offset = Math.round(rate * (round * notes.length * step + index * step));
        const length = Math.round(rate * 0.42);
        for (let i = 0; i < length && offset + i < total; i += 1) {
          const t = i / rate;
          const env = Math.exp(-t * 9) * 0.16;
          pcm[offset + i] += (Math.sin(2 * Math.PI * freq * t)
            + 0.24 * Math.sin(2 * Math.PI * freq * 2.01 * t)) * env;
        }
      });
    }
    const buffer = context.createBuffer(1, total, rate);
    if (buffer.copyToChannel) buffer.copyToChannel(pcm, 0);
    else buffer.getChannelData(0).set(pcm);
    session.ringBuffer = buffer;
    return buffer;
  }

  function startRingBack() {
    if (session.ringSource) return;
    try {
      if (!session.audio) session.audio = new AudioContext({ latencyHint: "interactive" });
      if (session.audio.state === "suspended") session.audio.resume().catch(() => { });
      const gain = ensureGain();
      const src = session.audio.createBufferSource();
      src.buffer = buildRingBuffer(session.audio);
      src.loop = true;
      const trim = session.audio.createGain();
      trim.gain.value = 0.75;          // 铃声再压一档，语音不动
      src.connect(trim);
      trim.connect(gain || session.audio.destination);
      src.start();
      session.ringTrim = trim;
      session.ringSource = src;
    } catch (error) { window.__vtRingErr = String(error && error.message || error).slice(0, 80); }
  }

  function stopRingBack() {
    if (session.ringSource) {
      try { session.ringSource.stop(); } catch { }
      try { session.ringSource.disconnect(); } catch { }
      try { session.ringTrim && session.ringTrim.disconnect(); } catch { }
      session.ringTrim = null;
      session.ringSource = null;
    }
    if (session.ringTimer) {
      clearTimeout(session.ringTimer);
      clearInterval(session.ringTimer);
      session.ringTimer = null;
    }
  }

  async function loadIntro(url) {
    try {
      const response = await fetch(url);
      const buffer = await response.arrayBuffer();
      const view = new DataView(buffer);
      let offset = 12, dataOffset = -1, dataLength = 0;
      while (offset + 8 <= buffer.byteLength) {
        const id = String.fromCharCode(view.getUint8(offset), view.getUint8(offset + 1),
                                       view.getUint8(offset + 2), view.getUint8(offset + 3));
        const size = view.getUint32(offset + 4, true);
        if (id === "data") {
          dataOffset = offset + 8;
          dataLength = Math.min(size, buffer.byteLength - dataOffset);
          break;
        }
        offset += 8 + size + (size % 2);
      }
      if (dataOffset < 0 || dataLength < 320) return;
      const pcm = new Uint8Array(buffer, dataOffset, dataLength);
      const frames = [];
      for (let i = 0; i < pcm.length; i += 6400) {
        frames.push(pcm.slice(i, Math.min(i + 6400, pcm.length)));
      }
      session.introFrames = frames;
    } catch (error) { /* 合成失败就当没有 */ }
  }

  function playIntro(frames, done) {
    let index = 0;
    const timer = setInterval(() => {
      if (!session.running || index >= frames.length) {
        clearInterval(timer);
        done();
        return;
      }
      try {
        if (session.socket && session.socket.readyState === WebSocket.OPEN) {
          session.socket.send(frames[index++].buffer);
        }
      } catch (error) { /* 忽略 */ }
    }, 200);
  }

  async function armCapture() {
    if (!session.pendingCapture) return;
    session.pendingCapture = false;
    clearTimeout(session.captureTimer);
    try {
      await startCapture();
      say("sys", session.openingDone ? "轮到你了" : "麦克风已开，等老师开口");
      const baseline = session.sent;
      setTimeout(() => {
        if (session.running && session.sent <= baseline) {
          say("sys", "没收到麦克风的声音，检查一下浏览器权限或手机静音键");
        }
      }, 3000);
    } catch (error) {
      fail(String(error.message || error));
      await stop(true);
    }
  }


  // Safari / iOS 有一套独立的 AudioSession：默认类别是「播放」，
  // 在这个类别下调 getUserMedia 会直接抛
  // "AudioSession category is not compatible with audio capture"。
  // 必须在用户手势里把它切成「播放+录音」，再建 AudioContext。
  function primeAudio() {
    try {
      if (navigator.audioSession) navigator.audioSession.type = "play-and-record";
    } catch { /* 不支持的浏览器忽略 */ }
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) throw new Error("此浏览器不支持 Web Audio");
      session.audio = session.audio || new Ctx({ latencyHint: "interactive" });
      if (session.audio.state === "suspended") session.audio.resume().catch(() => { });
    } catch (error) {
      session.audioError = error;
    }
  }

  let reacquiring = false;
  async function reacquireMic() {
    if (reacquiring || !session.running || !session.audio) return;
    reacquiring = true;
    try {
      const media = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      try { session.source && session.source.disconnect(); } catch { }
      try { session.preStream && session.preStream.getTracks().forEach((t) => t.stop()); } catch { }
    session.preStream = null;
    try { session.stream && session.stream.getTracks().forEach((t) => t.stop()); } catch { }
      session.stream = media;
      session.source = session.audio.createMediaStreamSource(media);
      session.source.connect(session.analyser);
      session.source.connect(session.boost || session.node);
      if (session.audio.state === "suspended") await session.audio.resume();
      say("sys", "麦克风已重新连接");
    } catch (error) {
      say("sys", "麦克风被系统收回，请点结束再重新开始");
    } finally {
      reacquiring = false;
    }
  }

  async function startCapture() {
    if (session.audioError) throw session.audioError;
    let media = session.preStream || null;
    session.preStream = null;
    if (media) { /* 手势里已拿到，直接用 */ } else {
    try {
      media = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
    } catch (error) {
      if (error && error.name === "NotAllowedError") throw error;
      // AudioSession 类别不兼容时，退回「播放+录音」再试（这会牺牲一点外放音量）
      if (/audioSession/i.test(String(error && error.message))) {
        try { navigator.audioSession.type = "play-and-record"; } catch { /* 忽略 */ }
      }
      // Safari 对约束更挑剔：带参数失败就退到最宽松的写法再试一次。
      media = await navigator.mediaDevices.getUserMedia({ audio: true });
      }
    }
    session.stream = media;
    if (!session.audio) session.audio = new AudioContext({ latencyHint: "interactive" });
    if (!session.origin) session.origin = session.audio.currentTime;
    if (session.audio.state === "suspended") await session.audio.resume();

    say("sys", "麦克风已开");
    await session.audio.audioWorklet.addModule(
      new URL("./voice-capture-worklet.js", import.meta.url).href);
    session.source = session.audio.createMediaStreamSource(media);
    session.node = new AudioWorkletNode(session.audio, "voice-capture");
    session.analyser = session.audio.createAnalyser();
    session.analyser.fftSize = 512;
    session.source.connect(session.analyser);

    session.node.port.onmessage = (event) => {
      if (!session.running || !session.socket || session.socket.readyState !== WebSocket.OPEN) return;
      // 只用「发送缓冲区积压」判断，绝不用下行消息数：服务端安静时那条路会永久堵死。
      if (session.socket.bufferedAmount > 600000) return;  // 约 18 秒积压才丢，避免打开大谱卡顿时把声音截断
      session.sent += 1;
      session.recUp = session.recUp || [];
      if (session.recUp.length < 600 * 12) session.recUp.push(new Uint8Array(event.data));
      session.socket.send(event.data);
    };
    // 麦克风增益：手机外放/桌面小话筒常常太小，服务端 VAD 听不到就会问"你还在听吗"
    try {
      session.boost = session.audio.createGain();
      session.boost.gain.value = 1.9;
      session.source.connect(session.boost);
      session.boost.connect(session.node);
    } catch {
      session.source.connect(session.node);
    }
    // Safari 只有在节点连到 destination 时才会真正驱动 AudioWorklet。
    // 这里接一个增益为 0 的汇，既保证采集在跑，又不会把麦克风回放出来。
    try {
      session.sink = session.audio.createGain();
      session.sink.gain.value = 0;
      session.node.connect(session.sink);
      session.sink.connect(session.audio.destination);
    } catch { /* 忽略 */ }

    clearInterval(session.watchdog);
    clearTimeout(session.silentHintTimer);
    clearTimeout(session.redialTimer);
    for (const timer of (session.doneTimers || []).splice(0)) clearTimeout(timer);
    // 注意：这里不要停铃声。开麦比老师出声早十几秒，铃声必须一直响到第一片音频到达。
    session.watchdog = setInterval(() => {
      if (!session.running) return;
      if (session.audio && session.audio.state === "suspended") {
        session.audio.resume().catch(() => { });
        say("sys", "音频被系统挂断，已自动恢复");
      }
      if (session.stream && session.stream.getAudioTracks().every((t) => t.readyState === "ended")) {
        reacquireMic();
      }
    }, 2000);

    const data = new Uint8Array(session.analyser.frequencyBinCount);
    let loudFrames = 0;
    const tick = () => {
      if (!session.running) { meter.style.width = "0%"; return; }
      session.analyser.getByteFrequencyData(data);
      let sum = 0;
      for (const v of data) sum += v;
      meter.style.width = Math.min(100, (sum / data.length) * 1.6).toFixed(1) + "%";
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    session.node.port.postMessage("start");
  }

  // ── 把「当前打开的谱子」读成一段话，随会话一起发给远端 ──
  const KEYS = { 0: "C 大调", 1: "G 大调", 2: "D 大调", 3: "A 大调", 4: "E 大调",
                 5: "B 大调", 6: "F♯ 大调", 7: "C♯ 大调", [-1]: "F 大调", [-2]: "B♭ 大调",
                 [-3]: "E♭ 大调", [-4]: "A♭ 大调", [-5]: "D♭ 大调", [-6]: "G♭ 大调",
                 [-7]: "C♭ 大调" };
  const STEPS = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  const NAMES = ["C", "C♯", "D", "E♭", "E", "F", "F♯", "G", "A♭", "A", "B♭", "B"];

  function noteName(pitch) {
    const step = STEPS[(pitch.querySelector("step")?.textContent || "").trim()] ?? 0;
    const alter = parseFloat(pitch.querySelector("alter")?.textContent || "0") || 0;
    const octave = parseInt(pitch.querySelector("octave")?.textContent || "4", 10);
    return NAMES[((step + alter) % 12 + 12) % 12] + octave;
  }

  const SOLFEGE = { C: "do", D: "re", E: "mi", F: "fa", G: "sol", A: "la", B: "si" };

  function solfegeName(pitch) {
    const step = (pitch.querySelector("step")?.textContent || "").trim().toUpperCase();
    const alter = parseFloat(pitch.querySelector("alter")?.textContent || "0") || 0;
    const base = SOLFEGE[step];
    if (!base) return "";
    if (alter > 0) return (alter >= 2 ? "重升" : "升") + base;
    if (alter < 0) return (alter <= -2 ? "重降" : "降") + base;
    return base;
  }

  function measureVoicing(measure) {
    const right = [], left = [];
    for (const note of measure.querySelectorAll("note")) {
      if (note.querySelector("rest")) continue;
      const pitch = note.querySelector("pitch");
      if (!pitch) continue;
      const staff = note.querySelector("staff")?.textContent.trim() || "1";
      (staff === "2" ? left : right).push(pitch);
    }
    return { right, left };
  }

  function scoreOutline(measures, target, windowSize) {
    const count = measures.length;
    if (!count) return "";
    const centre = target || 1;
    const span = windowSize || 48;
    let start = Math.max(1, centre - Math.floor(span / 3));
    let end = Math.min(count, start + span - 1);
    start = Math.max(1, Math.min(start, end - span + 1));
    const bars = [];
    for (let index = start; index <= end; index += 1) {
      const { right } = measureVoicing(measures[index - 1]);
      const names = right.map(solfegeName).filter(Boolean);
      if (!names.length) { bars.push(index + ":—"); continue; }
      bars.push(index + ":" + names.slice(0, 12).join(" ") + (names.length > 12 ? "…" : ""));
    }
    return "第 " + start + "–" + end + " 小节右手唱名（do=C）: " + bars.join(" | ")
      + (end < count ? "（全曲共 " + count + " 小节，其余没列出）" : "");
  }

  function currentMeasureNumber() {
    const nodes = [...document.querySelectorAll("#notation [data-measure]")];
    if (!nodes.length) return null;

    // 1) 正在播放/被选中的小节最可信
    const active = document.querySelector(
      "#notation .is-playing[data-measure], #notation .is-current[data-measure]," +
      "#notation [data-measure][aria-selected='true'], #notation [data-measure].selected");
    if (active) {
      const value = Number(active.getAttribute("data-measure"));
      if (Number.isFinite(value)) return value;
    }

    // 2) 否则取「离视口中线最近」的小节 —— 取最上面会永远是第 1、2 小节
    const middle = window.innerHeight / 2;
    let best = null, bestGap = Infinity;
    for (const node of nodes) {
      const rect = node.getBoundingClientRect();
      if (rect.bottom < 0 || rect.top > window.innerHeight) continue;
      const gap = Math.abs((rect.top + rect.bottom) / 2 - middle);
      if (gap < bestGap) { bestGap = gap; best = node; }
    }
    const value = best && Number(best.getAttribute("data-measure"));
    return Number.isFinite(value) ? value : null;
  }

  function practiceEvidenceLine() {
    let state = null;
    const capture = (event) => { state = event.detail || null; };
    try {
      document.addEventListener("practice-state", capture, { once: true });
      document.dispatchEvent(new CustomEvent("practice-command", {
        detail: { action: "state", resolve() {} },
      }));
    } catch (error) {
      return "";
    } finally {
      document.removeEventListener("practice-state", capture);
    }
    const evidence = state?.evidence;
    if (state?.demo || evidence?.source !== "microphone" || !Array.isArray(evidence.reviewMeasures)) return "";
    const byMeasure = new Map((evidence.measures || []).map((row) => [Number(row.measure), row]));
    const reports = evidence.reviewMeasures.slice(0, 2).map((measure) => {
      const row = byMeasure.get(Number(measure));
      if (!row) return "";
      const issues = [];
      if (row.missed) issues.push(`${row.missed} 次疑似漏音`);
      if (row.wrong) issues.push(`${row.wrong} 次音符不匹配`);
      if (row.extra) issues.push(`${row.extra} 次额外起音`);
      return issues.length ? `第 ${measure} 小节有 ${issues.join("、")}记录` : "";
    }).filter(Boolean);
    if (!reports.length) return "";
    return `麦克风跟弹记录：${reports.join("；")}。这只是系统识别线索，可能有误，请先和学生核对，不要直接当成弹错。`;
  }

  function scoreBrief() {
    if (typeof window !== "undefined" && window.__vtOverrideContext) {
      return window.__vtOverrideContext;
    }
    const src = typeof window !== "undefined" ? window.__scoreSource : null;
    if (!src || !src.doc) return "";
    try {
      const doc = src.doc;
      const text = (sel) => (doc.querySelector(sel)?.textContent || "").trim();
      let title = text("work > work-title") || text("movement-title") || "";
      if (title.includes(" - ")) title = title.split(" - ")[0].trim();
      const part = doc.querySelector("part");
      const measures = part ? part.querySelectorAll("measure") : [];
      const fifths = parseInt(text("attributes key fifths") || "0", 10) || 0;
      const beats = text("attributes time beats") || "";
      const beatType = text("attributes time beat-type") || "";
      const tempo = doc.querySelector("sound")?.getAttribute("tempo") || "";
      const head = ["《" + (title || "未命名") + "》"];
      if (beats && beatType) head.push(beats + "/" + beatType);
      if (KEYS[fifths]) head.push(KEYS[fifths]);
      if (tempo) head.push("♩=" + Math.round(Number(tempo)));
      head.push("共 " + measures.length + " 小节");
      const target = currentMeasureNumber();
      if (target && measures[target - 1]) {
        const right = [], left = [];
        for (const note of measures[target - 1].querySelectorAll("note")) {
          if (note.querySelector("rest")) continue;
          const pitch = note.querySelector("pitch");
          if (!pitch) continue;
          const staff = note.querySelector("staff")?.textContent.trim() || "1";
          (staff === "2" ? left : right).push(noteName(pitch));
        }
        if (right.length) head.push("第 " + target + " 小节右手 " + right.slice(0, 6).join(" "));
        if (left.length) head.push("左手 " + left.slice(0, 6).join(" "));
      }
      return head.join(" ");
    } catch (error) {
      return "";
    }
  }

  function introSentence() {
    const override = typeof window !== "undefined" ? window.__vtOverrideIntro : null;
    if (override) return override;
    const src = typeof window !== "undefined" ? window.__scoreSource : null;
    if (!src || !src.doc) return "";
    try {
      const doc = src.doc;
      let title = (doc.querySelector("work > work-title")?.textContent || "").split(" - ")[0].trim();
      const measures = doc.querySelector("part")?.querySelectorAll("measure") || [];
      const target = currentMeasureNumber();
      const right = [];
      if (target && measures[target - 1]) {
        for (const note of measures[target - 1].querySelectorAll("note")) {
          if (note.querySelector("rest")) continue;
          const pitch = note.querySelector("pitch");
          if (!pitch) continue;
          if ((note.querySelector("staff")?.textContent.trim() || "1") === "2") continue;
          right.push(noteName(pitch).replace("♭", "降").replace("♯", "升"));
        }
      }
      let line = "唐老师您好，我在练" + (title ? "《" + title + "》" : "这首曲子");
      if (target) line += "，现在看第" + target + "小节";
      if (right.length) line += "，右手从" + right[0] + "开始";
      return line + "。";
    } catch (error) {
      return "";
    }
  }

  function scoreContext() {
    if (typeof window !== "undefined" && window.__vtOverrideContext) {
      return window.__vtOverrideContext;
    }
    const domTitle = (document.querySelector("#score-title")?.textContent || "").trim();
    const src = typeof window !== "undefined" ? window.__scoreSource : null;
    if (!src || !src.doc) {
      return domTitle && domTitle !== "演奏工作区"
        ? "学生打开着《" + domTitle + "》，但谱面数据还没就绪。先问他想练哪一段。"
        : "学生还没有打开谱子。先问他想练哪一段，再给具体练法。";
    }
    try {
      const doc = src.doc;
      const text = (sel) => (doc.querySelector(sel)?.textContent || "").trim();
      let title = text("work > work-title") || text("movement-title") || domTitle;
      let composer = "";
      for (const node of doc.querySelectorAll("identification creator")) {
        if ((node.getAttribute("type") || "") === "composer") { composer = node.textContent.trim(); break; }
      }
      if (composer && title.includes(composer)) {
        title = title.replace(composer, "").replace(/[（(]\s*[）)]/g, "").trim();
      }
      if (!composer && title.includes(" - ")) {
        const parts = title.split(" - ");
        title = parts[0].trim();
        composer = parts.slice(1).join(" - ").trim();
      }

      const part = doc.querySelector("part");
      const measures = part ? part.querySelectorAll("measure") : [];
      const count = measures.length;
      const fifths = parseInt(text("attributes key fifths") || "0", 10) || 0;
      const beats = text("attributes time beats") || "";
      const beatType = text("attributes time beat-type") || "";
      const tempo = doc.querySelector("sound")?.getAttribute("tempo") || "";
      const perMinute = text("metronome per-minute") || tempo;
      const parts = [...doc.querySelectorAll("part-list score-part part-name")]
        .map((n) => n.textContent.trim()).filter(Boolean).slice(0, 4);

      const pieces = ["学生正在练《" + title + "》" + (composer ? "（" + composer + "）" : "")];
      if (KEYS[fifths]) pieces.push(KEYS[fifths]);
      if (beats && beatType) pieces.push(beats + "/" + beatType + " 拍");
      if (perMinute) pieces.push("♩=" + Math.round(Number(perMinute)));
      if (count) pieces.push("共 " + count + " 小节");
      if (parts.length) pieces.push("声部：" + parts.join("、"));

      const target = currentMeasureNumber();
      if (target) {
        const m = measures[Math.min(target, count) - 1];
        if (m) {
          const right = [], left = [];
          for (const note of m.querySelectorAll("note")) {
            if (note.querySelector("rest")) continue;
            const pitch = note.querySelector("pitch");
            if (!pitch) continue;
            const staff = note.querySelector("staff")?.textContent.trim() || "1";
            (staff === "2" ? left : right).push(noteName(pitch));
          }
          const line = ["他此刻在看第 " + target + " 小节"];
          if (right.length) line.push("右手 " + right.slice(0, 8).join(" "));
          if (left.length) line.push("左手 " + left.slice(0, 8).join(" "));
          if (right.length || left.length) pieces.push(line.join("，"));
          else pieces.push("这一小节没有音符");
          const voicing = measureVoicing(m);
          const sung = voicing.right.map(solfegeName).filter(Boolean).slice(0, 8);
          if (sung.length) pieces.push("这一小节的唱名是 " + sung.join(" "));
        }
      }
      const outline = scoreOutline(measures, target, 48);
      if (outline) pieces.push(outline);
      const evidence = practiceEvidenceLine();
      if (evidence) pieces.push("麦克风跟弹记录（识别结果，仅供复核）：" + evidence + " 请先核对，不要据此直接判错");
      return pieces.join("；")
        + "。你说话时一律用唱名（do re mi fa sol la si；C=do、D=re、E=mi、F=fa、G=sol、A=la、B=si，"
        + "升号说\"升 do\"、降号说\"降 si\"），不要念 C4、E♭4 这种字母音名；"
        + "学生问哪一小节就直接报那一小节的唱名，并给一条今天就能照做的练法。";
    } catch (error) {
      return "学生打开着《" + (domTitle || "一份谱子") + "》，读取谱面信息时出错，先问他想练哪一段。";
    }
  }

  // ── 会话 ──
  async function start(retry = false) {
    if (session.running || session.connecting) return;
    clearTimeout(session.reconnectTimer);
    if (retry !== true) session.reconnectCount = 0;
    session.connecting = true;
    try {
    session.stopping = false;
    session.userEnded = false;
    session.callStartedAt = Date.now();
    const opener = introSentence();
    startBtn.disabled = true;
    primeAudio();          // 必须同步执行：Safari 只在用户手势里允许切会话类别
    startRingBack();       // 一按就响（不等连上），老师出声才停
    // 上一通的 DELETE 只等它，不挡响铃与手势：原来 await 在这两行之前，
    // 最多 2.5 秒里既没铃声也没反馈，而且 primeAudio 已经脱离用户手势。
    if (session.deletePromise) {
      await Promise.race([session.deletePromise, new Promise((r) => setTimeout(r, 2500))]);
      session.deletePromise = null;
    }
    // 麦克风也必须在手势里申请：放到 socket 回调里，Safari 会直接拒绝且不弹权限框
    try {
      session.preStream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      session.micError = null;
      if (!session.audio) {
        try { session.audio = new AudioContext({ latencyHint: "interactive" }); } catch { }
      }
      if (session.audio && session.audio.state === "suspended") session.audio.resume().catch(() => { });
    } catch (error) {
      session.preStream = null;
      session.micError = error;
      fail(micHint(error));
      return;
    }
    setState("connecting");
    say("sys", "正在接通…");
    const practiceNote = practiceEvidenceLine();
    try {
      // https 页面：连同源 /voice-ws，由本机 TLS 终结器转到中继（公网只放通 443）。
      // http 本地页面：直接连中继 5175，免得依赖 5173 上是否已加载新路由。
      const local = /^(127\.0\.0\.1|localhost|\[::1\])$/.test(location.hostname);
      const relayUrl = location.protocol === "https:"
        ? `wss://${location.host}/voice-ws`
        : (local ? "ws://127.0.0.1:5177/voice" : `ws://${location.hostname}:5177/voice`);
      if (session.userEnded) {
        session.preStream?.getTracks().forEach(t => t.stop());
        return;
      }
      const socket = new WebSocket(relayUrl);
      socket.binaryType = "arraybuffer";
      session.socket = socket;

      await new Promise((resolve, reject) => {
        const disconnected = () => {
          clearTimeout(timer);
          reject(Object.assign(new Error("语音连接中断"), { network: true }));
        };
        const timer = setTimeout(disconnected, 60000);
        socket.onclose = disconnected;
        socket.onopen = () => {
          socket.send(JSON.stringify({
            type: "relay.init",
            intro_text: opener,
            prefs: {
              assistant_name: "唐秋鸣",
              // 关键信息同时放进 assistant_background 和 context；中继会更新 preferences 后重生成开场白。
              assistant_background: (scoreBrief()
                ? "唐秋鸣，钢琴教学博士。学生正在练：" + scoreBrief()
                  + "。你看得见他的屏幕，不要反问是哪首或哪一段，直接引用小节号给练法。"
                  + "称呼音高一律用唱名（do re mi fa sol la si，升号说「升 do」、降号说「降 si」），"
                  + "不要念 C4、E♭4 这类字母音名。"
                : "唐秋鸣，钢琴教学博士。学生还没打开谱子，先问他想练哪一段。")
                + (practiceNote
                  ? " 麦克风跟弹复核线索（仅供核对）：" + practiceNote
                    + " 请先与学生核对；系统识别可能有误，不要直接判定演奏错误。"
                  : ""),
              participant_name: "学生",
              participant_background: "正在学琴的学生",
              context: scoreContext() + dialogTail(),
              fast_response: false,
              wait_min: 20,
              wait_max: 45,
              hotwords: "踏板,连奏,断奏,慢练,音阶,琶音,哈农,车尔尼,小节,指法",
            },
          }));
        };
        const waitReady = (event) => {
          if (typeof event.data !== "string") return;
          let msg;
          try { msg = JSON.parse(event.data); } catch { return; }
          if (msg.type === "relay.error") {
            clearTimeout(timer);
            reject(new Error(msg.message || "中继报错"));
          } else if (msg.type === "relay.ready") {
            clearTimeout(timer);
            session.id = msg.id;
            session.info = msg;
            say("sys", "已连上，等老师开口");
            socket.removeEventListener("message", waitReady);
            socket.send(JSON.stringify({ type: "session.start" }));
            resolve();
          }
        };
        socket.addEventListener("message", waitReady);
        socket.onerror = () => {
          clearTimeout(timer);
          disconnected();
        };
      });
      const info = session.info || {};

      socket.onmessage = (event) => {
        if (typeof event.data !== "string") return;
        try { onEvent(JSON.parse(event.data)); } catch { /* 忽略非 JSON */ }
      };
      socket.onclose = (event) => {
        if (session.socket !== socket) return;
        if (session.stopping || session.userEnded) { stop(); return; }
        if (session.running) requestReconnect("语音连接中断", [1001,1005,1006,1012].includes(event.code));
        else stop();
      };

      // 立刻开麦：用户点完就开始说话，等开场白结束再开麦会把前面几句全丢掉
      //（"挂掉再打就听不见"多半就是这样）。远端会自己处理开场期间的输入。
      session.running = true;
      session.openingDone = false;
      session.playCursor = 0;
      session.sources = [];
      session.playedChunks = 0;
      session.recDown = [];
      session.recUp = [];
      session.doneTimers = [];
      clearTimeout(session.reconnectTimer);
      session.audioMs = 0;
      session.lastChunkEnd = 0;
      logEvent("start", (document.body.dataset.workspace || "") + " | " + scoreContext().slice(0, 120));
      session.firstAudioAt = 0;
      session.redialed = false;
      clearTimeout(session.silentHintTimer);
    clearTimeout(session.redialTimer);
      clearTimeout(session.redialTimer);
      session.redialTimer = setTimeout(async () => {
        if (!session.running || session.firstAudioAt) return;
        if (session.redialed) return;
        session.redialed = true;
        say("sys", "老师那边没出声，自动重拨一次…");
        await stop(true);
        setTimeout(() => { if (!session.running) start(); }, 600);
      }, 12000);
      session.pendingCapture = true;   // armCapture 的前置开关，必须为 true 才会开麦
      setState("live");
      armCapture().catch(() => {
        session.pendingCapture = true;
        clearTimeout(session.captureTimer);
        session.captureTimer = setTimeout(() => {
          if (session.pendingCapture) armCapture();
        }, 20000);
      });
      setRunningUi(true);
      startBtn.replaceChildren(restartIcon());
      startBtn.classList.add("is-running");
      startBtn.setAttribute("aria-label", "重新开始");
      startBtn.title = "重新开始";
      startBtn.disabled = false;
      note.textContent = "";
    } catch (error) {
      if (error.network && retry === true && !session.userEnded) {
        requestReconnect("正在恢复语音连接", true);
        return;
      }
      if (!session.userEnded) fail(String(error.message || error));
      await stop(true);
    }
    } finally { session.connecting = false; }
  }

  function archivePayload() {
    const merge = (chunks) => {
      if (!chunks || !chunks.length) return "";
      const total = chunks.reduce((sum, item) => sum + item.byteLength, 0);
      const merged = new Uint8Array(total);
      let offset = 0;
      for (const item of chunks) { merged.set(item, offset); offset += item.byteLength; }
      let binary = "";
      const step = 0x8000;
      for (let i = 0; i < merged.length; i += step) {
        binary += String.fromCharCode.apply(null, merged.subarray(i, i + step));
      }
      return btoa(binary);
    };
    return {
      type: "relay.archive",
      at: new Date().toISOString(),
      score: (window.__vtContext ? window.__vtContext() : "").slice(0, 200),
      debug: window.__vtDebug ? window.__vtDebug() : {},
      events: session.logLines || [],
      teacher: merge(session.recDown),
      student: merge(session.recUp),
    };
  }

  async function stop(silent) {
    session.stopping = true;
    if (!session.running && !session.socket) { session.stopping = false; return; }
    // 先把这一通存档（录音 + 日志），再断开
    try {
      if (session.socket && session.socket.readyState === WebSocket.OPEN &&
          ((session.recDown && session.recDown.length) || (session.recUp && session.recUp.length))) {
        session.socket.send(JSON.stringify(archivePayload()));
        await new Promise((resolve) => setTimeout(resolve, 400));
      }
    } catch { }
    clearTimeout(session.captureTimer);
    clearTimeout(session.quietTimer);
    session.pendingCapture = false;
    session.introFrames = null;
    session.running = false;
    setState("closing");
    try { session.node && session.node.port.postMessage("stop"); } catch { }
    clearInterval(session.watchdog);
    clearTimeout(session.silentHintTimer);
    clearTimeout(session.redialTimer);
    for (const timer of (session.doneTimers || []).splice(0)) clearTimeout(timer);
    stopRingBack();
    try { session.source && session.source.disconnect(); } catch { }
    try { session.analyser && session.analyser.disconnect(); } catch { }
    try { session.boost && session.boost.disconnect(); } catch { }
    try { session.sink && session.sink.disconnect(); } catch { }
    try { session.node && session.node.disconnect(); } catch { }
    try { session.gain && session.gain.disconnect(); } catch { }
    session.gain = null;
    session.outMeter = null;   // 关键：不置空的话下一通会把声音送到这个已断开的节点上（有字幕没声音）
    try { session.preStream && session.preStream.getTracks().forEach((t) => t.stop()); } catch { }
    session.preStream = null;
    try { session.stream && session.stream.getTracks().forEach((t) => t.stop()); } catch { }
    try { session.socket && session.socket.close(1000); } catch { }
    const id = session.id;
    session.socket = null;
    session.id = null;
    session.frames = 0;
    session.sent = 0;
    if (id) {
      session.deletePromise = fetch(`/api/voice/session/${encodeURIComponent(id)}`,
        { method: "DELETE" }).catch(() => { });
    }

    setRunningUi(false);
    startBtn.classList.remove("is-running");
    startBtn.replaceChildren(playIcon());
    startBtn.setAttribute("aria-label", "开始对话");
    startBtn.title = "开始对话";
    try {
      if (navigator.audioSession) navigator.audioSession.type = "play-and-record";
    } catch { /* 忽略 */ }
    // 只拆节点，不关 AudioContext：关掉后下一通在回调里新建的 context 会一直 suspended，
    // 表现就是"文字有回复但听不到声音"。context 保留，重新开始时 resume 即可。
    session.source = null; session.node = null;
    session.sink = null; session.boost = null; session.analyser = null;
    session.origin = 0; session.stream = null;
    session.playCursor = 0;
    for (const source of (session.sources || []).splice(0)) {
      try { source.stop(); } catch { }
    }
    session.sources = [];
    logEvent("stop", "sent=" + (session.sent || 0) + " played=" + (session.playedChunks || 0));
    if (!silent) say("sys", "已结束");
    setState("idle");
  }

  // TTS 模型在中继里常驻，之后每句约 10 秒；谱子一换就提前合成自报音频。

  const slider = root.querySelector(".vt-slider");
  const sliderFill = root.querySelector(".vt-slider-fill");
  const sliderKnob = root.querySelector(".vt-slider-knob");
  let volume = Number(localStorage.getItem("piano.voice.volume") || "120");
  const applyVolume = (value) => {
    volume = Math.max(0, Math.min(300, Math.round(value / 10) * 10));
    const ratio = volume / 3;
    if (sliderFill) sliderFill.style.width = ratio + "%";
    if (sliderKnob) sliderKnob.style.left = "calc(" + ratio + "% - 7px)";
    if (slider) slider.setAttribute("aria-valuenow", String(volume));
    const gain = ensureGain();
    if (gain) gain.gain.value = volume / 100;
    try { localStorage.setItem("piano.voice.volume", String(volume)); } catch { }
  };
  const setFromEvent = (event) => {
    if (!slider) return;
    const rect = slider.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
    applyVolume(ratio * 300);
  };
  if (slider) {
    slider.addEventListener("pointerdown", (event) => {
      slider.setPointerCapture(event.pointerId);
      setFromEvent(event);
    });
    slider.addEventListener("pointermove", (event) => {
      if (event.buttons) setFromEvent(event);
    });
    slider.addEventListener("keydown", (event) => {
      if (event.key === "ArrowLeft") { applyVolume(volume - 10); event.preventDefault(); }
      if (event.key === "ArrowRight") { applyVolume(volume + 10); event.preventDefault(); }
    });
  }
  applyVolume(volume);

  startBtn.addEventListener("click", start);
  stopBtn.addEventListener("click", () => { session.userEnded = true; stop(); });
  const minBtn = root.querySelector(".vt-min");
  const entryBtn = () => document.getElementById("voice-tutor-entry");
  const popEntry = () => {
    const entry = entryBtn();
    if (!entry) return;
    entry.style.animation = "none";
    void entry.offsetWidth;
    entry.style.animation = "vt-entry-pop .46s cubic-bezier(.32,1.5,.5,1) both";
  };
  const setMinimized = (on) => {
    clearTimeout(session.animTimer);
    if (on) {
      if (root.hidden) return;
      root.classList.remove("vt-in");
      root.classList.add("vt-out");
      session.animTimer = setTimeout(() => {
        root.hidden = true;
        root.classList.remove("vt-out");
        document.body.dataset.voicePanel = "min";
        const entry = entryBtn();
        if (entry) { entry.style.display = "inline-flex"; popEntry(); }
      }, 240);
    } else {
      root.classList.remove("vt-out");
      document.body.dataset.voicePanel = "open";
      root.hidden = false;
      root.classList.remove("vt-in");
      void root.offsetWidth;
      root.classList.add("vt-in");
      session.animTimer = setTimeout(() => root.classList.remove("vt-in"), 480);
    }
    if (minBtn) {
      minBtn.setAttribute("aria-label", on ? "展开" : "最小化");
      minBtn.setAttribute("title", on ? "展开（通话中）" : "最小化（通话不中断）");
    }
  };
  minBtn.addEventListener("click", () => setMinimized(true));
  // 双击标题也能收起
  root.querySelector(".vt-head").addEventListener("dblclick", () => setMinimized(true));

  mounted = {
    root,
    open() { setMinimized(false); },
    close() { session.userEnded = true; root.hidden = true; stop(true); },
    toggle() {
      // 通话中只收面板，不断线；没在通话时才真正收起
      // 点入口：收起状态就涨开，展开状态就缩回按钮（通话都不中断）
      setMinimized(!root.hidden);
    },
    get running() { return session.running; },
  };
  if (typeof window !== "undefined") {
    window.__vtDebug = () => ({ sent: session.sent, running: session.running,
                                pending: session.pendingCapture,
                                audio: session.audio ? session.audio.state : null,
                                played: session.playedChunks || 0,
                                gain: !!session.gain,
                                srcs: (session.sources || []).length,
                                ring: session.ringSource ? "playing" : "none",
                                gainValue: session.gain ? Math.round(session.gain.gain.value * 100) / 100 : null,
                                gainAlive: !!session.gain,
                                gainSeq: session.gainSeq || 0,
                                outPeak: (() => {
                                  if (!session.outMeter) return null;
                                  const buf = new Uint8Array(session.outMeter.fftSize);
                                  session.outMeter.getByteTimeDomainData(buf);
                                  let peak = 0;
                                  for (const v of buf) peak = Math.max(peak, Math.abs(v - 128));
                                  return Math.round(peak / 128 * 100) / 100;
                                })(),
                                cursor: Math.round((session.playCursor || 0) * 10) / 10,
                                audioMs: Math.round(session.audioMs || 0),
                                bufferMs: session.audio
                                  ? Math.round(Math.max(0, (session.playCursor - session.audio.currentTime)) * 1000) : 0,
                                now: session.audio ? Math.round(session.audio.currentTime * 10) / 10 : null });
    window.__vtContext = () => scoreContext();
    window.__vtLogs = () => (session.logLines || []).slice(-120);
  }

  return mounted;
}

