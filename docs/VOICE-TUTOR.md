# 语音陪练（shiwentech 通道接入）

把 `demo.shiwentech.com` 的实时语音对话能力接到本机。学生练琴时可以开口问
「这一段右手总是跟不上，怎么练」，陪练老师用语音回答。

## 一、接了哪些能力

| 远端能力 | 本机落点 | 状态 |
| --- | --- | --- |
| 实时双向语音对话（上行 16 kHz / 下行 24 kHz PCM） | `voice_relay.py` 中继 + `dist/voice-tutor.js` 面板 | 已接 |
| 角色设定（AI / 学生双身份、背景、场景） | `/api/voice/session` 的 prefs，面板里写死一套陪练默认值 | 已接 |
| 热词表（踏板、连奏、车尔尼……） | 同上，随会话下发 | 已接 |
| 7 个预置音色 | 建会话时返回 `voices`，前端后续可加选择器 | 已取到，未做 UI |
| 开场白（服务端主动推 `session.input.opening`） | 面板显示「老师在开场」并播放音频 | 已接 |
| 通话事件流（`media.settings` / `session.ready` / `media.chunk`） | 中继原样转发，面板按类型消费 | 已接 |
| 会话配额 | 建会话后读 `/quota`，面板右下角显示剩余 | 已接 |
| 跟弹复核线索 | 从 `practice-state` 读取麦克风证据，附入 `assistant_background` 和 `context`，最多两个小节 | 已接 |
| 参考材料训练（上传录音 / 教学文档 → 19 阶段训练流水线） | 未接 | 需要上传与任务轮询 UI |
| 通话归档（波形块 + 字幕 + 时间轴） | 未接 | 需要落盘目录与回看界面 |
| 场景库（`/scenarios`，当前账号只有 2 个电话话术场景） | 未接 | 与钢琴场景不匹配，价值低 |

## 二、为什么必须有中继

远端用 `demo_visit` 这个 HttpOnly Cookie 认会话，浏览器在 `127.0.0.1` 上拿不到，
也无法跨域带上。所以由本机后端代持登录态：`voice_relay.py` 管 Cookie 和会话，
浏览器只连本地 `ws://127.0.0.1:5176/voice`。

## 三、协议要点（照抄即可）

- 远端建会话：`POST /demo-api/v1/sessions {"experience":"expressive"}`
- 写设置：`PUT /sessions/{id}/preferences`，字段是 snake_case（`assistant_name` 等）
- 准备：`POST /sessions/{id}/prepare` → `{stream, input:{encoding:pcm_s16le,sample_rate:16000,channels:1}}`
- 上行音频：**裸 pcm_s16le 16 kHz 单声道，每帧 3200 采样（6400 字节，200 ms）二进制帧**
- 下行音频：**不是二进制帧**，是 JSON `{"type":"media.chunk","data":"<base64>","sample_rate":24000}`
- 握手：连上 WS 后先发 `{"type":"session.start"}`，否则约 8 秒后被服务端以 1008 关闭

## 四、启动

只需要起主服务：`py -3.12 deploy/manage.py start`

`server.py` 启动时会检测 5176，没有就拉起 `voice_server.py`（独立进程）。单独调试中继时才需要手动跑 `python voice_server.py`。

## 五、配置

| 环境变量 | 默认 | 说明 |
| --- | --- | --- |
| `PIANO_VOICE_USER` | `supertang` | 远端账号 |
| `PIANO_VOICE_PASS` | `supertang` | 远端密码 |
| `PIANO_VOICE_PORT` | `5176` | 中继端口 |

角色与热词在 `voice_relay.DEFAULT_PREFS` 和 `dist/voice-tutor.js` 的 `prefs` 里，
两处保持一致；前端那份优先。

## 五点五、端口为什么是 5176

5175 上曾经跑过一个出问题的中继实例（能握手但建会话时静默断开），
那个进程被作业对象钉住、`taskkill /F` 与 `Stop-Process` 都拒绝访问，
所以直接换到 5176，不去死磕杀进程。

## 五点五补充、公网怎么连到中继

浏览器只能连当前页面的同源地址，而中继在 5176（没对外），所以分两条路：

| 打开方式 | 实际地址 | 怎么到中继 |
|---|---|---|
| https://suzhou.super-tang.com | `wss://域名/voice-ws` | 本机 TLS 终结器按路径分流到 5176 |
| http://127.0.0.1:5173 | `ws://127.0.0.1:5176/voice` | 直连中继 |

TLS 终结器（frp/tls_terminator.py）原本是纯字节管道，现在会先读请求头，
遇到 `/voice-ws` 开头就改写成 `/voice` 转给 5176，其余照旧转发 5173。

另有一条兜底：主服务 5173 的 `do_GET` 也注册了 `/voice-ws`，
由 `voice_ws_bridge.py` 完成握手并按帧转发。它的存在是为了应付
"frp 在服务端就终结了 TLS、请求直接打到 5173" 这种路径（此时终结器被绕过）。

## 五点七、Safari / iOS 的 AudioSession

Safari 16.4+ 有独立的 `navigator.audioSession`，默认类别是「播放」。
在这个类别下调 `getUserMedia` 会直接报：

```
AudioSession category is not compatible with audio capture
```

所以 `voice-tutor.js` 里在点击「开始」的**同步阶段**（还在用户手势内）先执行：

```js
navigator.audioSession.type = "play-and-record";
new AudioContext({ latencyHint: "interactive" }).resume();
```

采集结束后再还原成 `"auto"`，否则页面后续播音频会被限成播放类别。
另外 `getUserMedia` 的约束（`channelCount`/`echoCancellation`）在 Safari 上更挑剔，
失败时会退到 `{ audio: true }` 重试一次，只有 `NotAllowedError`（用户拒绝授权）才真报错。

## 五点八、15 秒静默就会被切断（已修）

`tls_terminator.py` 用 `socket.create_connection(..., timeout=15)` 连后端，
**这个超时会留在 socket 上**：之后 `recv()` 若 15 秒没有数据就抛 `timeout`
（`socket.timeout` 是 `OSError` 子类），被 `pipe()` 的 `except OSError` 吞掉，
两个方向一起关掉。

中继冷启动要 15~25 秒才回第一帧，正好压在这条线上，于是表现为
「WS 握手成功 → 十几秒后无声断开（1006）→ 前端报连不上」。

修法：连上后立刻 `upstream.settimeout(None)`。同时给 `pipe()` 加上
「非 reset/broken 的异常要写日志」，下次能直接看到是谁断的。

## 六、速度：四件事决定快慢

| 环节 | 原来的问题 | 现在的做法 | 实测 |
|---|---|---|---|
| 网络通道 | 全走本机代理，一次 TLS 握手 2.5 s，建会话要 5 次连接 | 直连优先，代理兜底 | 0.1 s vs 3.5 s |
| HTTP 连接 | 每次新建 TLS，偶发握手卡死 10~20 s | 复用长连接 `http.client` | 4 次调用合计 < 1 s |
| 额度查询 | `/quota` 放在建会话返回路径上，慢的时候 17 s | 缓存 5 分钟，后台刷新 | 0 |
| 会话预热 | 池里躺 3 分钟前的失效会话，用户反而走冷路径 | 常备 1 个，120 s 淘汰重建 | 命中 0.2 s |
| 开麦时机 | 一进对话就推麦克风，远端把环境声当学生说话，开场白被压后 20 s | 等开场白的 final 帧（或 6 s 兜底）再开麦 | 1.4 s 连上，2 s 老师开口 |

时间线（实测，公网 https）：

```
点开始 → 1.4s 已连上 → 2s 老师开始说 → 8.5s 开场白说完、开麦
```

超时策略：直连 6 s（建会话/prepare 8 s），失败立刻换代理；不重试慢调用，
因为重试会把一次成功拖成两次失败。

## 六点五、用户反馈：怎么说都不回话

抓到两个确定的问题：

**上行音频会永久停发（已修）**。原来的背压写成「收到多少条下行消息才允许发多少帧」，
服务端一安静，上行 6 帧（1.2 秒）后就再也不发，老师永远等不到「说完了」。
现在改用 `socket.bufferedAmount` 判断，只要没积压就一直发（实测 24 秒发 113 帧）。

**开麦太早（已修）**。一段回复会分成多条 `final` 分片，原来拿到第一条就开麦，
等于学生在老师还在说话时抢话。现在改成「最后一段音频之后静默 1.2 秒」才开麦，
并保留 20 秒兜底；收到 `session.input{opening:false}` 也立即开麦。

**剩下的拦路石在远端**：多次复现到
`{"type":"error","code":"session_unavailable","message":"会话暂时不可用，请重新开始"}`，
以及「用户说完话约 1 秒后连接被 1000 正常关闭」。同一天建了几十个会话后，
`POST /sessions` 一度要 41 秒，属于 demo 账号被限流/资源被占。

处置：中继加了「会话复用 + 建会话变慢自动冷却 60 秒」，减少新建频率；
面板会把这类远端错误原样显示出来（以前静默停止）。

## 六点六、真正让老师开口的那一步：播放回执

远端是「一轮一轮」的：它说完一段，必须由客户端回报「这段我播完 了」，它才认为
轮到学生说，否则它一直停在「助手说话」状态，学生的音频全部被丢弃 —— 表现就是
「怎么说都不回话」。

两个回执（字段照官方客户端）：

```js
// 开始播放某条消息（时间都是相对采集起点的毫秒）
{type:"playback.started",   id: <chunk id>, played_ms, generation:1,
 capture_relative_playback_ms: <ms>}

// 这条消息最后一片播完
{type:"playback.completed", id: <chunk id>, played_ms, generation:1,
 capture_relative_finished_ms: <ms>}
```

**坑**：不要发 `audio_context_start_s` / `audio_context_end_s` 这种 AudioContext 绝对时间，
服务端不认，会直接 1000 关闭会话；必须换算成 `capture_relative_*`。
`id` 用分片自己的 `id`，不是 `message_id`，也不是 `chunk_id`。

加上之后：学生说话 → 服务端回 `conversation.updated{role:"user"}`（等于转写）；
老师回话 → `conversation.updated{role:"assistant"}` + 音频分片。

## 六点七、让老师「看得见谱子」

学生一开口，老师要能说「第 2 小节右手 A4 A3 G4…」，而不是反问「你现在弹的是哪一段」。

做法：
1. `score-document.js` 里补了一行出口 —— 每次拿到当前 MusicXML 就挂到
   `window.__scoreSource = { xml, doc }`（只读，不改那份 DOM）。
2. `voice-tutor.js` 的 `scoreBrief()` 从这份 doc 里取：曲名、拍号、调号、速度、小节数、
   以及**视口最上方那一小节**的左右手音名（`#notation [data-measure]` 的 `getBoundingClientRect`）。
3. 这段同时塞进 `assistant_background`（放最前面，怕远端截断）和 `context`，
   然后在面板底部显示成「谱面：…」，让学生能核对老师到底看到了什么。

**远端表现**：字段是原样收下的（PUT 会回显），但模型对它的利用率不稳定 ——
有时直接引用小节和音名，有时仍然反问「哪一段」。小模型对长背景的遵循度就是这样。
真要稳定，下一步是客户端在开场后自动念一句「我在练《X》第 n 小节，右手是 …」，
让信息出现在对话里而不是只在系统提示里。

## 六点八、远端不读人设字段（实测结论）

用一个**明显是假的**曲名去测：「学生正在练《贝多芬第五钢琴协奏曲》第二乐章…」，
写进 `assistant_background` + `context`，然后问「您知道我练的是哪首吗？」——
回答仍然是「我这边没有您练曲的记录」。

所以：`PUT /sessions/{id}/preferences` 会把字段原样收下（回显可验证），
但生成对话时并不使用它。想让老师知道谱子，只能让这句话出现在**对话本身**里。

尝试过的自动方案与结果：

| 方案 | 结果 |
|---|---|
| 写进 background / context | 无效（见上） |
| 客户端先合成语音再推上去 | 本地 Kokoro TTS 单次 30~40 s，`classroom_voice` 40 s 超时，实测直接失败 |
| 打开谱子时后台预热合成 | 同上，预热也超时 |

最终采用：**面板显示一句话让学生照着说**
（「先跟老师报一句：老师，我在练《X》，现在看第 3 小节，右手是 …」），
`voice-tutor.js` 的 `introSentence()` 负责生成这句。
同时底部仍显示「谱面：…」，方便核对。

要真正自动化，得换一个 1 秒级 TTS（云端）来合成这句自报，或者让远端支持文本注入。

## 六点九、自报谱面的音频链路（TTS 常驻后可行）

之前判断「本地 TTS 不可用」是错的：`classroom_voice` 每次都会重新加载模型（23~39 s），
所以看起来永远超时。模型常驻后，每句只要 9~13 s（3 s 音频 ≈ 9 s 合成）。

链路：

1. 中继 `start()` 起 `_warm_tts()`，开机做一次 dummy 合成把模型留在进程里。
2. 前端每 5 秒比对 `window.__scoreSource.xml`，谱子换了就发
   `{"type":"relay.init","warm":true,"text":<自报句>}` 的短连接。
3. 中继合成 → 写 `dist/voice-intro/<md5>.wav` → 回 `relay.intro{url}`（同源静态文件）。
4. 开始对话时若音频未到，最多等 8 秒；拿到就按 200 ms/帧当作「学生说的话」推上去，
   推完才开麦。面板同时保留文字版兜底「先跟老师报一句：…」。

自报句由 `introSentence()` 生成，形如：
「唐老师您好，我在练《X》，现在看第 3 小节，右手是 B♭4、B♭4、C5。」

## 六点十、配置真的能影响对话（前面的结论要修正）

之前反复测出「assistant_background / context 不生效」，是因为**漏了官方流程的最后一步**：

```
PUT /sessions/{id}/preferences   ← 写入人设与通话背景
POST /sessions/{id}/opening      ← 用新背景重新生成开场白（关键！）
```

`POST /opening` 之后再接通话，模型才真的用新背景。实测（把背景写成《番茄花》第三小节）：

```
你：老师，您知道我练的是哪首曲子吗？
唐秋鸣：知道的，您正在练《番茄花》。
```

```
你：老师，请问您怎么称呼呀？
唐秋鸣：我是唐秋鸣，钢琴教学博士。
```

所以谱面摘要 + 已生成教案（`enrich_prefs()` 拼进去的那段）现在**真的会被模型读到**，
不需要再靠"学生先开口报谱面"那套兜底。

**注意**：备用会话池会绕过这一步（池里的会话背景是默认的），所以 `POOL_TARGET` 固定为 0；
池命中分支也补了 `/opening` 以防以后重开。

**代价**：每次开会话多一次 `/opening` 请求，实测整体仍只要 ~4 秒（16:58:33 建会话 → 16:58:37 开始上行）。

## 六点十一、工作区信息全部回传（不显示在面板上）

面板不再显示「谱面：…」那行，但信息照旧随会话上传，内容分三层：

1. **谱面**（前端 `scoreBrief()` / `scoreContext()`）：曲名、作曲家、调号、拍号、速度、
   总小节数、声部列表、视口最上方那一小节的左右手音名。
2. **教案**（中继 `lesson_summary()`）：按曲名在 `.sites-runtime/classrooms` 里找最近一份
   已生成课程（标题归一化模糊匹配，能容忍作曲家后缀和空格差异），取教学目标、小节范围、前 6 个环节。
3. **说话规则**：`assistant_background` 里额外写明"你能看到学生的谱子，不要反问是哪首或哪一段"。

三者拼进 `assistant_background` + `context`，走 `PUT /preferences` → `POST /opening` → 通话。

## 六点十二、「说完」必须按真实播放结束回报（音画同步）

面板上的字幕是**收到即渲染**，音频是**排进播放队列**逐段播的，两者天然有十几秒的错位。
`playback.completed` 如果一收到最后一片就发，服务端会认为老师已经闭嘴、开始等学生：
我们这边还在放，学生的声音落在「老师还在说」的时段里被当成插话；等它真正开始听时学生已经停了，
于是判定「你不说话」并催问、挂断。**「刚说完就催我不吭声」就是这条时序造成的。**

现在的做法（与官方 `Playback` 的 drain 逻辑一致）：

```js
// media.chunk 收尾时记下这段音频排到哪个绝对时刻结束
rec.endsAt = session.playCursor;
// final 到达时，等真正播完再发 completed
const waitMs = Math.max(0, (rec.endsAt - audio.currentTime) * 1000) + 60;
setTimeout(() => sendCtl(done), waitMs);
```

`playback.started` 也补上了官方的三个时间线字段
（`audio_context_start_s` / `audio_timeline_start_ms` / `audio_timeline_duration_ms`，
开场白完成时再加 `audio_context_end_s`），让服务端用「播放时间线」而不是「收包时间」来排轮次。

**代价（必须知道）**：转写文本是服务端在收到 `playback.completed` 之后才下发的，
所以字幕会比声音晚到，且延迟量 ≈ 这段语音的长度。这不是客户端能两头兼得的：
要让远端在你听完之后才开始计时，字幕就必然等它收到完成信号。

## 六点十三、自动应声已彻底移除

之前为了防挂断，客户端会自己合成一句「在的，我在听」当学生说话推上去。已全部删除
（`keepAliveFrames` / `maybeKeepAlive` / `startKeepAliveLoop` 都不在了）。
理由：往会话里塞假语音会打断远端播放、污染转写，而且掩盖真实问题。

**实测能活多久**（假麦克风，纯静音）：老师说完后约 **12 秒**问「您能听到我说话吗」，
再约 **16 秒**说「那我先不打扰了」并关闭通道。用「弹琴」（合成钢琴音，音量到 0.5）测试，
同样会被挂断 —— 服务端用的是**语音识别是否产出文字**来判断学生在不在说话，
琴声不算。`wait_min` / `wait_max` 只是接口回显字段，官方界面里没有这两个设置，改不动这个耐心。

## 六点十四、面板外观：液态玻璃 + 最小化

- 液态玻璃：`rgba(255,255,255,.26)` + `backdrop-filter:blur(36px) saturate(200%) brightness(1.07)`，
  上缘 1px 镜面 + 左下/右下柔光（mask 描边，不用 border），内部一层缓慢流动的 `vt-sheen`
  （白 + 淡紫 + 淡粉三个径向光，20 秒往返 6% 位移）。字幕气泡也是玻璃：老师白玻璃、学生淡玫瑰玻璃。
- 右上角 `×` 改为**最小化**：`.is-min` 收成一颗 189×41 的胶囊（圆点 + 标题 + 状态 + 还原按钮），
  只隐藏 body/foot，**不调 `stop()`**，通话与采集继续。双击标题栏也能收起/展开。
## 六点十五、【血的教训】不要给 playback.started 加 audio_context_* 字段

官方 `audio.js` 会带 `audio_context_start_s` / `audio_timeline_start_ms` / `audio_timeline_duration_ms`，
看起来"应该照抄"，但我们的播放上下文是**跨通话复用**的（`currentTime` 已经跑到几百秒），
把它作为绝对时间发过去，服务端会立刻关闭会话：表现是「老师刚开口就断线」，
`voice-events.jsonl` 里 `downstream_end.chunks` 只有个位数。

现在 `playback.started` 只发 `capture_relative_playback_ms`，`playback.completed` 也不带
`audio_context_end_s`。**这两个字段不要再加回来。**

## 六点十六、通话记录是独立页面

`/voice-records.html`（文件在 `dist/`，随站点一起发布）：

- 列出 `dist/voice-archive/index.json` 的每一通：时间（本地时区）、已发送帧数/已播放分片数、
  谱面摘要、老师录音与自己的录音（前端把 JSON 里的 base64 PCM 拼成 WAV Blob 播放）、可展开的 `log.json`。
- **面板里不放任何记录入口**（用户要求"这个按钮不要放在客户端"）：直接访问上面的地址即可，
  底部那三个「老师录音 / 我的声音 / 导出日志」按钮也已移除。
- 存档由中继 `save_archive()` 写盘，长期保留在 `dist/voice-archive/<时间戳>/` 下。

## 六点十七、最小化 = 收回悬浮按钮

面板右上角箭头点一下：`root.hidden = true`，同时 `document.body.dataset.voicePanel = "min"`，
`#voice-tutor-entry` 这颗悬浮按钮重新出现；再点它就把面板展开回来。
**全程不调用 `stop()`**，通话与采集继续（实测最小化后 `sent` 59→105、`played` 47→150）。
`index.html` 里的 `pinVoiceEntry` 脚本会读 `data-voice-panel`：面板展开时把按钮藏起来。
## 六点十八、铃声与音量：必须走同一个 gain 节点

`<audio>.volume` 在 iOS 上被忽略，而且它和老师语音走的不是同一条增益，所以滑块永远管不到铃声。
现在铃声是**合成一段 AudioBuffer，用 `BufferSourceNode(loop=true)` 接到与语音相同的 `gain`**：

```js
const src = session.audio.createBufferSource();
src.buffer = buildRingBuffer(session.audio);   // 木琴四音动机，16k，两遍 + 静默
src.loop = true;
src.connect(ensureGain());
src.start();
```

滑块的 `gain.gain.value = volume / 100`（0—3 倍），拖动时铃声与老师声音**同时**变化。
另外 `ensureGain()` 新建时会按 `localStorage` 里的滑块值初始化，不会出现"第一次出声是满音量"。

**还有一处必须注意**：`armCapture()` 里曾有一行 `stopRingBack()`，开麦就把铃声掐了，
而开麦比老师出声早十几秒 —— 表现就是"铃只响一下"。已删除；铃声只在收到第一个 `media.chunk` 时停。

## 六点十九、打开/收起是气球缩放动画

- 展开：`.vt-in` → `vt-balloon-in`（0.44s，`cubic-bezier(.32,1.42,.52,1)`）：
  `scale(.10)` + `blur(7px)` 涨到 `scale(1.045)` 再回落 1，`transform-origin: 100% 100%`（贴着右下角按钮）。
- 收起：`.vt-out` → `vt-balloon-out`（0.24s）缩到 `scale(.12)` + 虚化，动画结束后才 `hidden = true`。
- 缩回去之后，`#voice-tutor-entry` 悬浮按钮用 `vt-entry-pop`（0.46s，回弹）冒出来。
- 尊重 `prefers-reduced-motion`：只做显隐，不做缩放。
## 六点二十、【已修】第二通起「有字幕没声音」的真因：gain 节点没重置

`stop()` 里 `session.gain.disconnect()` 之后**没有把 `session.gain` 置空**。
下一通 `ensureGain()` 看到它还"存在"，直接返回这个**已经断开的节点** ——
所有音频分片都接进了一个不连扬声器的黑洞：字幕照常来，声音一点没有。

```js
// stop()
try { session.gain && session.gain.disconnect(); } catch { }
session.gain = null;          // ← 少了这一行，第二通必哑
session.outMeter = null;

// ensureGain() 再加一道保险
if (session.gain && session.gain.context !== session.audio) session.gain = null;
```

**诊断字段**（`__vtDebug()`）：
- `gainSeq`：gain 节点是第几次创建。挂断后不变、下一通必须 +1，才说明重建了。
- `outPeak`：gain 后面挂了个 analyser 量输出电平（0—1）。比 `played` 可靠 ——
  `played` 只说明"收到并排进队列"，gain 断掉时 `played` 照样涨，但 `outPeak` 会是 0。

实测：第 1 通 `gainSeq=1 / outPeak 0.8`；挂断后 `gainAlive=false`；第 2 通 `gainSeq=2 / outPeak 0.47 / played 146`。
以后再怀疑"有没有声音"，先看 `outPeak`，不要看 `played`。
## 六点二十一、全曲小节大纲 + 唱名 + 教案兜底

**问题**：AI 只知道当前那一小节（`scoreContext()` 原来只拼 `currentMeasureNumber()` 那一小节的音），
换小节问它就答不上；教案也常"不知道"。

**现在客户端发出去的是**：
```
曲名/作曲家；调号；拍号；速度；共 N 小节；声部
他此刻在看第 M 小节，右手 C6 G5 A♭5（音名，用于对齐谱面）
这一小节的唱名是 do sol 降la
第 1–48 小节右手唱名（do=C）: 1:sol la | 2:si sol la si do re mi fa… | …（超过 48 小节时注明"其余没列出"）
你说话时一律用唱名……
```
- `solfegeName()`：C=do D=re E=mi F=fa G=sol A=la B=si，`alter` 决定"升/降"（重升/重降）。
- `scoreOutline()`：以当前小节为中心开 48 小节窗口，每小节最多 12 个音，用 `小节号:音名` 拼。
- 人设里也写了「称呼音高一律用唱名，不要念 C4/E♭4」。

实测（《Symphony No.4》类谱子，第 20 小节唱名 `降mi 降mi`）：
```
你：老师，第20小节右手是什么音？
唐秋鸣：第20小节右手是降mi、降mi。您先慢速把这两个音弹稳，再跟节拍器合起来。
```

**教案**：中继 `lesson_summary()` 先做归一化精确匹配；匹配不到时按标题词重叠兜底
（例如学生练 `Symphony No.4 Mov.1`，库里有 `Symphony No.4 · Mov.2`），
并**明确告诉模型"这不是你正在看的这一段"**，避免它把别的乐章说成当前段。
教案文本拼在 `context` **最前面**（后面还有 48 小节大纲，放末尾会被截掉），上限 2600 字。
看 `voice-relay.log` 里的 `已把教案并进背景` / `没有匹配到教案` 就知道这一通有没有命中。
## 六点二十二、完成信号改成「音源结束」+「学生开口即提前回报」

**症状**：聊几轮之后，学生说话有字幕，老师却不再出声、也不再出字幕（`cursor` 停在某个值不再增长，
说明远端确实没再发音频）——不是播放问题，是远端的话轮状态坏了。

原因有两层：
1. 之前用 `setTimeout(remaining)` 回报 `playback.completed`，误差会累积；一轮偏差几秒，
   几轮之后"说完"的回报落在学生已经开始说话的时段里。
2. 官方客户端在学生开口时会停掉播放并**立刻**回报完成；我们一直等到音频播完才报。
   远端那边学生的话轮已经开始，却又收到上一条的完成信号 → 话轮状态错乱，之后就不再回话。

现在：
- `enqueue()` 返回这次创建的 `BufferSourceNode`；`final` 到达时用
  **最后一片音源的 `onended`** 作为回报时刻（另有 `remaining + 1500ms` 兜底），不再靠定时器。
- 任何 `conversation.updated`（role=user）到达时，如果还有没报的完成信号，
  立刻 `finish()`（日志里记 `flush | 学生已开口，提前回报老师说完`）。
- 同一消息用 `sent` 标记保证只报一次。

排查入口：`__vtLogs()` 里看 `completed | 剩余 …ms cursor=… now=… dur=…` 与 `flush` 两类事件。

## 六点二十三、开场带入跟弹复核线索

开始语音陪练时，面板通过 `practice-command` 请求当前 `practice-state`，只采用
`evidence.source === "microphone"` 的真实麦克风记录；试听模拟、空记录和没有待复核小节时不生成反馈。
开场最多提两个问题较集中的小节，区分疑似漏音、音符不匹配与额外起音，并明确说明这些是可能有误的系统识别线索，
请老师先与学生核对，不能直接当作演奏错误。线索同时放入 `assistant_background` 和 `context`，
由中继写入偏好并重新生成开场白；本机合成的 `intro_text` 当前不作为通话音频发送。
当前只使用当次练习状态，不保存额外录音或练习档案。

验证记录（2026-11-26）：本地浏览器用模拟麦克风与模拟中继确认麦克风来源、最多两个小节、
识别不确定性和模拟试听排除均正确。真实远端会话使用合成语音明确标注“模拟测试”，
询问上下文第一条记录；老师答复“第 7 小节有 2 次疑似漏音”，并提醒识别可能有误。
测试未保存通话归档，临时合成音频已删除。

## 六点二十四、通话档案教师复核笔记

`voice-records.html` 的每条通话档案下新增教师复核笔记，可记录核对后的小节、实际听感和下一步练法。
笔记按归档文件夹编号关联，保存在当前浏览器的 `localStorage`；留空保存会清除该条笔记。
下载索引 JSON 时会一并导出 `teacherReview` 字段，方便离线整理。笔记不会上传服务器，
也不会改写录音、事件日志或原始跟弹证据。

## 七、已知限制

- 这是**第三方 demo 账号**，配额 `remaining` 会随通话消耗（当前 72）。
- `prepare` 之后的会话有存活窗口，放太久会 403；中继已做 TTL 与回退，但不宜长时间挂着不连。
- 面板目前只做「一问一答」，没接打断（`playback.cancelled`）与字幕（远端当前不推 `media.caption`）。
- 远端有时会在 `conversation.updated` 中返回用户转写，但不是稳定、完整的逐字稿；测试中识别结果被拆成了短片段。

## 八、下一步可以接的

1. **把谱面送进去**：把当前选段的小节号、音高、速度写进 `context`，让老师说得更具体。
2. **参考材料训练**：上传大师录音 + 教学法文档，训练一个「这个老师的陪练分身」。
3. **通话归档**：把每节课的音频与事件落到 `.sites-runtime/voice-archive/`，课后回看。
4. **与跟弹联动**：✅ 已接入开场背景与上下文，并能在通话档案中保存本机复核笔记；后续可补跨设备共享及结构化人工标注对照。
