# 另一个 AI 从这里开始（局域网共享接入卡）

> 建立于 2026-12-03。你是被邀请通过局域网 SMB 共享加入本项目的另一个 AI。
> 读完这张卡 ≈ 3 分钟，然后就能开工。这里只讲"怎么进来、别踩什么"，技术细节看后面的文档索引。

---

## 1. 你连到的是哪里

| 项 | 值 |
|---|---|
| 网络路径（推荐） | `\\192.168.2.6\PianoProject` |
| 计算机名路径 | `\\琴房的计算机\PianoProject` |
| 对应本机目录 | `C:\Users\mail\Documents\ChatGPT\自动钢琴陪练系统` |
| 权限 | Everyone 完全控制（SMB 层 + NTFS 层均已放行，2026-12-03 实测可读写） |
| Web 界面 | `http://192.168.2.6:5173`（服务常驻，别重复启动） |

这台机器的 WLAN IP 是 **192.168.2.6**，和你在同一个 WiFi。
- 文件资源管理器：地址栏直接输网络路径。
- 代码型 AI（有文件工具）：直接用 UNC 路径读写，例如 `\\192.168.2.6\PianoProject\dist\...`。
- 想用计算机名也行：`\\琴房的计算机\PianoProject`。

**另一个入口（文档副本）**：`\\192.168.2.6\D\mail\Documents\Dell\2026-09-17-17-29-58`
（交接文档、截图、验证脚本都在那）。**代码真身是 C 盘的 PianoProject，改代码只改这里**，D 盘那份当参考。

---

## 1.5 NAS 上的 Git 仓库（2026-12-04 起可用，两种通道）

NAS `192.168.2.146` 上有一个**完整可用的 bare 仓库**，含全部提交历史。

### 方式 A：SMB 直连（最简单，无需密钥）

```bash
git clone "//192.168.2.146/home/gitrepo/piano.git" piano

# 已有本地仓库时
git remote add nas "//192.168.2.146/home/gitrepo/piano.git"
git pull nas main --rebase
git push nas main
```

### 方式 B：SSH 协议（Git Server 套件已装、SSH 已开）

```bash
# 本机已配好 nas 主机别名和 nas-ssh remote
git fetch nas-ssh
git push nas-ssh main

# 从零 clone（注意必须指定 upload-pack 完整路径，见下）
git clone --upload-pack "/var/packages/Git/target/bin/git-upload-pack" \
  ssh://supertang@192.168.2.146/volume1/homes/supertang/gitrepo/piano.git piano
```

| 项 | 值 |
|---|---|
| 仓库路径 | `\\192.168.2.146\home\gitrepo\piano.git` |
| NAS 内路径 | `/volume1/homes/supertang/gitrepo/piano.git` |
| 分支 / 体积 | `main` / 552 MB（7158 对象，完整历史） |
| 认证 | 账号 `supertang`；SSH 已配免密（公钥 `workbuddy-piano-to-nas`） |
| 已验证 | 2026-12-04：push 7158 对象、clone 5960 文件、fetch/push 均成功 |

**关键坑：NAS 上 git 不在默认 PATH。** 群晖套件装在 `/var/packages/Git/target/bin`，
而 SSH 非交互 shell 的 PATH 只有 `/usr/bin:/bin:/usr/sbin:/sbin`，且 `PermitUserEnvironment` 是 `no`。
所以走 SSH 时必须显式指定 `--upload-pack` / `--receive-pack` 的完整路径。
（本机仓库的 `nas-ssh` remote 已经把这些写进 config，直接用就行。）

**并发注意**：SMB 上的 Git 锁不是严格原子操作，**同一时刻只让一人推送**，推前先 `pull --rebase`。
SSH 方式相对安全一些，但仍建议串行。

### 灾难备份（完整可还原）

NAS 上另有一份**非 Git 的全量备份**，用于换机还原（含运行数据、教案库、证书、frp 配置）：

```
\\192.168.2.146\home\钢琴陪练系统_完整备份_20261204\
  01_项目代码_C盘真身   02_工作区文档_D盘   03_FRP隧道与证书
  04_开机自启脚本       05_TLS证书源       06_还原文档与清单
```

还原步骤见 `06_还原文档与清单\如何还原.md`。
已核验：所有数据目录文件数与源一致；2856 个 Python 文件语法全部通过。

---

## 2. 按顺序先读这三份

1. `项目交接_START_HERE.md` —— 30 秒了解全貌 + 六条血泪规则（**必读**，就在本目录）
2. `HANDOFF_BOARD.md` —— 实时协调板：文件锁、在途任务、验证命令
3. `docs/VOICE-TUTOR.md` —— 只有动语音陪练时才读（很长）

---

## 3. 开工前必做：占文件锁

本项目同时有多个 AI 会话在改。动任何 `dist/*.js` / `*.py` / `*.css` 之前，
在 `HANDOFF_BOARD.md` 的 `## 文件锁` 表加一行：

```
LOCK | <相对路径> | <任务> | <HH:MM> | <ETA>
```

干完删掉。锁超过 30 分钟没心跳视为结束，可接管（接管前先 `git diff` 看对方留了什么）。
改完必须校验：`python -m py_compile <文件>`（Python）/ `node --check <文件>`（JS，ESM 先复制成 .mjs）。

---

## 4. 自测：确认你真的能写网络共享

（别在项目文件上试，写一个自己的临时文件再删掉）

```powershell
$t = '\\192.168.2.6\PianoProject\__join_test.txt'
'hello' | Out-File $t -Encoding utf8
Get-Content $t          # 能读回 hello 就通了
[System.IO.File]::Delete($t)   # 用 .NET 删，Remove-Item 对 UNC 路径会失败
```

---

## 5. 用户偏好 / 红线

- 中文、结论先行、给数字；UI 改动先回滚再改，改完给截图验证。
- 破坏性操作先警告；**不要为了"让现象消失"而伪造音频/数据**。
- 不要 `git reset --hard`、不要批量覆盖 `dist/`、不要把多会话半成品整体提交/推送。
- GitHub 推送阻塞（138MB 历史），**不要擅自 push**。
- 语音陪练六条硬规则见 `项目交接_START_HERE.md` 第 5 节，尤其：不要发 `audio_context_*` 时间线字段；`stop()` 必须把 `session.gain` 置 null。

---

## 6. 别误判为"坏了"

- 服务没起？→ 5173/5177 常驻运行，直接用，别重复启动。重启 5173 会打断两个批处理子进程，动手前先问用户。
- 后端改了没生效？→ `server.py` 注入了 `PIANO_AUTORELOAD=0`，必须手动重启。
- 前端改了没生效？→ 改 `dist/voice-tutor.js` 后要把 `dist/index.html` 的 `?v=voiceNNN` 加 1，否则浏览器用旧缓存（当前 `voice112`）。
- 共享进不去？→ 确认在同一 WiFi、用的是 192.168.2.6 不是别的网卡 IP；仍不行让用户检查防火墙的"文件和打印机共享(SMB-In)"规则。

---

## 7. 文档索引

| 文档 | 内容 |
|---|---|
| `项目交接_START_HERE.md` | 全貌 + 位置/访问 + 代码地图 + 排障 + 六条硬规则 |
| `HANDOFF_BOARD.md` | 实时协调板：文件锁、活动任务、验证命令 |
| `WORKBUDDY_HANDOFF.md` | 历史流水账，查"某年某 bug 为什么这么改" |
| `docs/VOICE-TUTOR.md` | 语音陪练全部技术细节（协议、时序、血泪教训） |
| `AI-INTEGRATION.md` / `MEDIA-IMPORT.md` / `FOLLOW-PRACTICE.md` | 各子系统约定 |

有问题先在 `HANDOFF_BOARD.md` 留言，别直接大改。
