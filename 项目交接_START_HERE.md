# 钢琴陪练系统 · 交接说明（给同局域网的 AI）

> 写作时间：2026-12-03。这份文档的目标是：另一个 AI 拿到它，能在 10 分钟内跑起来、看懂结构、不踩已知的坑。
> 项目真身不在本文件所在目录，见下面「位置」。

---

## 0. 三十秒版

这是一个**钢琴教学辅助系统**（唐秋鸣钢琴教学辅助系统）：曲库、五线谱渲染与播放、
曲谱课堂（自动生成教案）、公开课、AI 工作区、语音陪练（和远端 demo 实时通话，AI 老师带着谱面讲课）。

- 主服务：`server.py`，端口 **5173**，纯 Python 标准库 HTTP 服务，**单进程**。
- 语音中继：`voice_server.py` → 复用 `voice_relay.py`，端口 **5177**（`voice_relay.RELAY_PORT = 5177`）。
  浏览器只连 5173 的 `/voice-ws`，由 `voice_ws_bridge.py` 桥到 5177，所以**同源、不用额外开放端口**。
- 前端：`dist/` 下的静态文件（`index.html` 是单页应用，`voice-tutor.js` 是语音面板模块）。
- 运行时数据：`.sites-runtime/`（教案库、语音存档、日志、cookie）。

**改后端 Python 不会自动生效**——`server.py` 里注入了 `PIANO_AUTORELOAD=0`，必须手动重启。

---

## 1. 位置与访问

```
项目根目录：C:\Users\mail\Documents\ChatGPT\自动钢琴陪练系统
前端静态：  <root>\dist
运行数据：  <root>\.sites-runtime
```

| 用途 | 地址 |
|---|---|
| 本机 | http://127.0.0.1:5173 |
| 局域网（同一 WiFi） | http://192.168.2.6:5173 |
| 公网 | https://suzhou.super-tang.com（IIS + frp 隧道，走家庭 IPv6） |
| 语音录音/日志存档页 | `/voice-records.html`（面板里**没有**入口，直接输地址） |

注意：`server.py` 有主机白名单 `PIANO_ALLOWED_HOSTS`。局域网访问若返回 403「仅接受本机同源请求」，
把该 IP/域名加进环境变量再重启；或用 `127.0.0.1` 反代。

---

## 2. 跑起来 / 重启

```bash
# 主服务（5173）
cd "C:/Users/mail/Documents/ChatGPT/自动钢琴陪练系统"
"C:/Users/mail/AppData/Local/Programs/Python/Python312/python.exe" server.py

# 语音中继（5177）
"C:/Users/mail/AppData/Local/Programs/Python/Python312/python.exe" voice_server.py
```

**重启 5173 的副作用**：会打断「曲谱课堂 / 公开课」两个全量批处理子进程（它们表现为进程还活着但不再提交）。
重启后要杀掉并删 `batch.lock` / `openclass.lock` / `gen-slot.lock`，再用
`python start_classroom_batch.py` 重新拉起。**动手前先问用户现在能不能重启。**

契约：`server.py` / `voice_relay.py` 改完先 `python -m py_compile <文件>`；
`dist/*.js` 改完先 `node --check <文件>`（ESM 文件用 `cp x.js x.mjs && node --check x.mjs`）。

---

## 3. 代码地图（改动前先认路）

| 文件 | 作用 | 改动风险 |
|---|---|---|
| `server.py` | 5173 主服务、静态托管、`/api/*` 路由、WS 桥接 | 高（一改全站） |
| `dist/index.html` | 单页应用骨架；入口按钮、`?v=voiceNNN` 版本号都在这里 | 中 |
| `dist/voice-tutor.js` | **语音陪练面板**（玻璃 UI、播放、上报、录音存档） | 高（本项目最容易改坏的文件） |
| `voice_relay.py` | 语音中继核心：登录远端 demo、建会话、写偏好、转发音频 | 高 |
| `voice_server.py` | 中继的 WS 外壳（`websockets` 库） | 低 |
| `voice_ws_bridge.py` / `voice_api.py` | 5173 上与中继对接的桥/接口 | 中 |
| `score_classroom.py` 等 `classroom_*` | 曲谱课堂：生成教案、材料、参考 | 中 |
| `dist/library.js` | 曲库（本地 + 云曲库联网搜索） | 中 |
| `dist/workspace-ai.js` + `ai_workspace.py` | AI 工作区（fast_plan 规则引擎） | 中 |
| `docs/VOICE-TUTOR.md` | **语音陪练的完整技术说明（必读）** | — |

前端版本号约定：改 `dist/voice-tutor.js` 后必须把 `dist/index.html` 里的
`voice-tutor.js?v=voiceNNN` **加 1**，否则浏览器用旧缓存，改动"不生效"。
当前是 `?v=voice112`。

---

## 4. 排障入口（先看数据再猜）

```
.sites-runtime/classrooms/            3691 份已生成教案（json），voice 会按曲名去这里找
.sites-runtime/classrooms/*.input.json 生成时的输入（不含 scenes，匹配时要跳过）
.sites-runtime/voice-relay.log        中继日志：open_session / 上行首包 / 教案命中 / 建会话失败
.sites-runtime/voice-events.jsonl     每通通话的事件流（session_created / ws_open /
                                      first_downstream / downstream_end{chunks,kinds}）
dist/voice-archive/<时间戳>/         每通挂断后自动存档：teacher.json / student.json / log.json
dist/voice-archive/index.json        存档索引（voice-records.html 读它）
```

浏览器侧诊断（语音面板页执行）：

```js
__vtDebug()   // sent/played/audio/outPeak/gainSeq/cursor/audioMs/bufferMs
__vtLogs()    // 最近 120 条事件：start / first-audio / conv / caption / completed / flush / error
__vtContext() // 当前真正发给远端的"谱面+大纲+说话规则"文本
```

---

## 5. 六条硬规则（都是踩过的坑，别重犯）

1. **绝对不要给 `playback.started` 加 `audio_context_start_s` / `audio_timeline_*`，也不要 `audio_context_end_s`。**
   我们的 AudioContext 跨通话复用、`currentTime` 几百秒，发这组绝对时间服务端会**立刻关会话**
   （症状：老师一开口就断线；`voice-events.jsonl` 里 `downstream_end.chunks` 只有个位数）。

2. **`stop()` 必须把 `session.gain` 置 `null`。**
   只 `disconnect()` 不置空，下一通 `ensureGain()` 会返回那个已断开的节点 → **有字幕、没声音**。
   判断"到底有没有声音"看 `__vtDebug().outPeak`（gain 后的 analyser 峰值），**不要看 `played`**
   （gain 断了 `played` 照样涨）。`gainSeq` 每通应 +1。

3. **`playback.completed`（"老师说完了"）的时机决定远端还会不会接话。**
   挂在最后一片音源的 `onended` 上回报（不用定时器）；并且**学生一开口就 flush**
   （`conversation.updated` 且 role=user 时立刻发）。报晚了远端话轮错乱，几轮后彻底不再回话。

4. **铃声音量必须跟语音共用同一个 gain 节点。**
   `<audio>.volume` 在 iOS 被忽略；而且这个文件里曾同时存在两份 `startRingBack`，
   后一份覆盖前一份，改半天都不生效。铃 = `AudioBuffer + BufferSourceNode(loop)` → `ensureGain()`。
   `armCapture()` 里不能停铃（开麦比老师出声早十几秒）。

5. **改 `dist/voice-tutor.js` 只用"唯一锚点"替换。**
   禁止 `s[s.index(a):s.index(b)]` 拼 `old` 再 replace——b 在 a 之前时会变成空串，
   把新代码插到文件最开头，整包报废。改完必须 `node --check` + 打开页面看 console。
   同样禁止用正则批量删多行 CSS（会把一条规则切碎，后面的样式全乱）。

6. **远端 demo 的判定逻辑是"ASR 有没有产出文字"，不是音量。**
   弹琴（合成钢琴音，幅度 0.5）也算"没说话"：静音约 12 秒催"能听到吗"、再约 16 秒说"不打扰了"并关通道。
   `wait_min` / `wait_max` 只是接口回显字段，官方界面没有这两项，改不动这个耐心。
   **不要再加"自动应声/注入合成语音"**（用户明确禁止，而且会打乱远端播放与转写）。

---

## 6. 当前状态（2026-12-03）

**已修好并实测**

- 通话链路：麦克风申请在用户手势内；挂断不再关 AudioContext；`gain` 每通重建；第二通起不再哑。
- 音画同步：`playback.completed` 按真实播放结束 + 学生开口即 flush，多轮不再"老师忽然不说话"。
- 面板：iOS 液态玻璃；右上角是最小化（收回到右下角悬浮按钮，**不挂断**）；展开/收起是气球缩放动画。
- 语音面板里**不放任何记录入口**；录音与日志看 `/voice-records.html`。
- 背景注入：曲名/调号/拍号/速度/小节数 + 当前小节（音名+唱名）+ **48 小节唱名大纲**
  + 明确要求"用唱名说话"；教案由中继拼在 `context` 最前面。

**已知遗留 / 不要误判为 bug**

- 远端是电信外呼 demo（账号 `goodright` / `goodright`，可用 `PIANO_VOICE_USER/PASS` 覆盖）。
  学生长时间不说话必被挂断；现在的兜底是"远端结束时自动重拨 + 最近 6 句对话写进新会话 context"。
- 教案覆盖率有限：曲库 3691 份教案，不是每首曲子都有；没有时会给"同曲其他乐章"并注明不是当前段。
- 远端偶尔限流：`session_created` 后 1—2 秒通道被关（`chunks` 个位数）、或建会话返回
  `busy / 操作较频繁`。这不是我们代码的问题，等十几分钟或换号。
- GitHub 推送阻塞（138MB 历史），**不要擅自 push**。

---

## 7. 怎么验证（照这个来，别靠感觉）

语音链路必须用**假麦克风**跑 Playwright（真实麦克风没法自动化）：

```python
from playwright.sync_api import sync_playwright
EDGE = r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
WAV = r"<一个 16k 单声道 wav：前 18 秒静音 + 一句提问 + 静音>"
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=EDGE, headless=True,
        args=["--no-proxy-server", "--use-fake-ui-for-media-stream",
              "--use-fake-device-for-media-stream",
              "--use-file-for-fake-audio-capture=" + WAV,
              "--autoplay-policy=no-user-gesture-required"])
    pg = b.new_context(viewport={"width":1300,"height":860}, permissions=["microphone"]).new_page()
    pg.goto("http://127.0.0.1:5173/", wait_until="load", timeout=60000)
    pg.wait_for_timeout(3000)
    pg.query_selector(".library-score").click()      # 打开一首谱子
    pg.wait_for_timeout(15000)
    pg.click("#voice-tutor-entry")                   # 悬浮按钮（只在打开谱子后出现）
    pg.wait_for_selector(".vt-start", state="visible", timeout=15000)
    pg.evaluate("document.querySelector('.vt-start').click()")
    # 轮询 .vt-line 拿字幕；轮询 __vtDebug() 拿 played/outPeak/gainSeq
```

判读标准：

- `played` 涨但 `outPeak` 一直是 0 → 声音没送出去（看规则 2）。
- `cursor` 长时间不涨 → 远端没再发音频（话轮问题，看规则 3，或远端限流）。
- 想核对"它到底看到了什么"，直接 `__vtContext()`，把第 N 小节的唱名和谱面对一遍。

改前端别的模块，`scripts/check-*.cjs` 系列存在，但都启 Edge，**必须串行跑**；跑之前先
`node scripts/check-frontend-syntax.cjs`（秒级，能提前拦掉整站白屏）。

---

## 8. 协作纪律（这个项目同时有多个 AI 会话在改）

1. 动任何 `dist/*.js` / `*.py` / `*.css` 之前，先在项目根目录 `HANDOFF_BOARD.md` 的 `## 文件锁`
   表占一行：`LOCK | <相对路径> | <任务> | <HH:MM> | <ETA>`，干完删掉。
   锁超过 30 分钟没心跳视为已结束，可接管（接管前先 `git diff` 看对方留了什么）。
2. 改完立刻校验 + `grep` 回读关键行。并行 Edit 会互相覆盖。
3. **不要** `git reset --hard`、不要批量覆盖 `dist/`、不要把多会话半成品整体提交/推送。
4. 用户偏好：中文、结论先行、给数字；UI 改动要先回滚再改，改完给截图验证；
   破坏性操作先警告。**不要为了"让现象消失"而伪造音频/数据。**

---

## 9. 文档索引

| 文档 | 内容 |
|---|---|
| `docs/VOICE-TUTOR.md` | 语音陪练全部技术细节（协议、时序、血泪教训），**接手语音相关必读** |
| `HANDOFF_BOARD.md` | 实时协调板：文件锁、活动任务、在途状态、验证命令速查 |
| `WORKBUDDY_HANDOFF.md` | 历史流水账（近 10 万字），查"某年为某个 bug 为什么这么改" |
| `AI-INTEGRATION.md` | AI 工作区接入约定 |
| `MEDIA-IMPORT.md` / `FOLLOW-PRACTICE.md` | 媒体导入、跟练 |

（这三份 `HANDOFF_*.md` / `WORKBUDDY_HANDOFF.md` 的**真身在项目根目录**；
如果你拿到的是副本，改动请落到项目目录里，副本只作阅读。）
