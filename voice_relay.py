"""语音陪练中继：把 demo.shiwentech.com 的实时对话通道接进本机。

设计要点
- 远端要求同源 Cookie（HttpOnly），浏览器在 127.0.0.1 上拿不到，所以必须由后端代持。
- 上行音频是裸 pcm_s16le 16 kHz 单声道，每帧 3200 采样（6400 字节，200 ms），走二进制帧。
- 下行音频不是二进制帧，而是 {"type":"media.chunk","data":"<base64>","sample_rate":24000} 文本事件。
- 本模块只做搬运：HTTP 会话管理 + 本地 WebSocket 与远端 WebSocket 的双向转发。
"""
from __future__ import annotations

import asyncio
import http.client
import json
import os
import pathlib
import ssl
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from typing import Any

from websockets.asyncio.client import connect
from websockets.asyncio.server import serve

REMOTE = "https://demo.shiwentech.com"
USER = os.environ.get("PIANO_VOICE_USER", "goodright")
PASS = os.environ.get("PIANO_VOICE_PASS", "goodright")
DEFAULT_PREFS = {
    "assistant_name": "陪练老师",
    "assistant_gender": "",
    "assistant_background": "钢琴陪练老师，听学生说问题，给出可以马上照做的练法",
    "participant_name": "学生",
    "participant_gender": "",
    "participant_background": "正在学琴的学生",
    "context": "钢琴陪练课",
    "scenario": None,
    "voice": None,
    "initiative": "balanced",
    "background_sound": False,
    "activity_sound": False,
    "fast_response": True,
    "hotwords": "踏板,连奏,断奏,慢练,音阶,琶音,哈农,车尔尼,小节,指法",
}
API = REMOTE + "/demo-api/v1"
RELAY_PORT = 5177
ORIGIN = REMOTE
UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")

_SSL = ssl.create_default_context()
_SSL.check_hostname = False
_SSL.verify_mode = ssl.CERT_NONE
_PROXY = os.environ.get("HTTPS_PROXY") or os.environ.get("https_proxy") or ""
if not _PROXY:
    # pythonw 下环境变量可能没继承，按本机常见端口探一下
    import socket as _socket
    for _port in (7897, 7890, 10809):
        try:
            _socket.create_connection(("127.0.0.1", _port), timeout=0.2).close()
            _PROXY = f"http://127.0.0.1:{_port}"
            break
        except OSError:
            continue
# 直连比走本机代理快一个数量级（实测 0.13s vs 3.5s，代理在 TLS 握手阶段就吃掉 2.5s）。
# 建一个会话要连 4 次 HTTP + 1 次 WS，全走代理光握手就十几秒。
# 所以默认直连，代理只作为「直连不通」时的兜底。
_OPENER_DIRECT = urllib.request.build_opener(
    urllib.request.ProxyHandler({}),
    urllib.request.HTTPSHandler(context=_SSL),
)
_OPENER_PROXY = urllib.request.build_opener(
    urllib.request.ProxyHandler({"https": _PROXY, "http": _PROXY}),
    urllib.request.HTTPSHandler(context=_SSL),
) if _PROXY else None
# 记住上一次成功的通道，别每次都先撞一遍墙。
_ACTIVE = {"direct": True}

_lock = threading.RLock()
_cookie: str | None = None
_cookie_at = 0.0
_sessions: dict[str, dict] = {}
# 备用会话池：默认 **关闭**。
# 预热每 3 秒就可能新建一个会话（1 小时上百个），远端会限流到
# "会话暂时不可用，请重新开始"。冷启动本来只要 1~3 秒，不值得为它持续建会话。
# prepare 这一步是服务端真在生成开场白，实测 0.4~16 秒不等 —— 用户点下去只能等。
# 放到后台预热，点的时候直接取。实测建会话不扣额度（remaining/used 不变），
# 所以预热是免费的，只是别把池子开大（会连续占服务端资源）。
# ★ 2026-12-08 修「语音陪练拨号时间特别长」：恢复单个热备会话。
#   旧注释担心「池命中绕过改完背景重生成开场白 → 谱面/人设不生效」，但那个坑早已修好：
#   open_session 池命中分支会 put_preferences(enrich_prefs(prefs)) + POST /opening 重新生成
#   （见该文件 1088~1092 行），所以热备是安全的。
#   target=1 且池满即止（_warm_loop 每 3 秒才检查一次、120 秒过期淘汰），不会像过去那样
#   每 3 秒建一个会话把远端限流到 session_unavailable。
#   实测（voice-relay.log）：冷路径拨号 9 秒，其中 DELETE 上一通会话超时 6s + sleep 2s；
#   池命中可整段跳过登录/建会话/prepare，只剩写设置 + opening，拨号降到 3~4 秒。
POOL_TARGET = 1
_pool: list[dict] = []          # 已 prepare 的备用会话，点开始就能用
_spare: dict | None = None      # 上一通结束后留下的会话，下次优先复用
_spare_at = 0.0
_last_create = 0.0
_create_slow_until = 0.0        # 建会话太慢就冷却一阵，别继续撞
_pool_lock = threading.Lock()
_warm_stop = threading.Event()
_loop: asyncio.AbstractEventLoop | None = None
_thread: threading.Thread | None = None


# ───────────────────────── 远端 HTTP ─────────────────────────
# ── 长连接 ──
# 每次调用都新建 TLS，会被偶发的握手卡死拖到十几秒（实测同一台机器、同一分钟里
# 有时 0.1 秒、有时 10 秒超时）。改成复用连接后，一次会话只握手一次。
_conns: dict[str, Any] = {}
_conns_lock = threading.Lock()


def _new_conn(route: str):
    if route == "proxy":
        if not _PROXY:
            raise RuntimeError("没有可用代理")
        parsed = urllib.parse.urlparse(_PROXY)
        conn = http.client.HTTPSConnection(parsed.hostname, parsed.port or 8080,
                                           timeout=20, context=_SSL)
        conn.set_tunnel("demo.shiwentech.com", 443)
        return conn
    return http.client.HTTPSConnection("demo.shiwentech.com", 443, timeout=20,
                                       context=_SSL)


def _drop_conn(route: str) -> None:
    with _conns_lock:
        conn = _conns.pop(route, None)
    if conn is not None:
        try:
            conn.close()
        except Exception:
            pass


def _http_call(route: str, method: str, path: str, body: bytes | None,
               headers: dict, timeout: float):
    """走长连接发一次请求；连接坏了就重连一次。"""
    for attempt in range(2):
        with _conns_lock:
            conn = _conns.get(route)
            fresh = conn is None
            if fresh:
                conn = _new_conn(route)
                _conns[route] = conn
        try:
            conn.timeout = timeout
            if conn.sock is not None:
                conn.sock.settimeout(timeout)
            conn.request(method, path, body=body, headers=headers)
            resp = conn.getresponse()
            data = resp.read()
            return resp.status, resp, data
        except Exception:
            _drop_conn(route)
            if attempt == 1:
                raise
    raise RuntimeError("unreachable")


def _request(method: str, path: str, body: Any = None, *, cookie: str | None = None,
             timeout: float = 45.0) -> tuple[Any, str | None]:
    url = API + path
    data = None
    headers = {
        "X-Demo-Request": "1",
        "Accept": "application/json",
        "User-Agent": UA,
        "Origin": ORIGIN,
        "Referer": REMOTE + "/",
    }
    if body is not None:
        data = json.dumps(body, ensure_ascii=False).encode("utf-8")
        headers["Content-Type"] = "application/json"
    if cookie:
        headers["Cookie"] = cookie

    # 建会话 / prepare 是服务端真要干活的两步，偶尔要十几秒
    slow_call = (method == "POST" and
                 (path.rstrip("/") == "/sessions" or path.endswith("/prepare")))
    direct_timeout = 8.0 if slow_call else min(timeout, 6.0)

    last_error: Exception | None = None
    targets = [("direct", direct_timeout)]
    if _OPENER_PROXY is not None:
        targets.append(("proxy", timeout))

    for name, this_timeout in targets:
        started = time.time()
        try:
            # 长连接要的是「路径 + query」，不带协议和主机
            req_path = url[len(REMOTE):] if url.startswith(REMOTE) else url
            status, resp, raw = _http_call(name, method, req_path, data, headers,
                                           this_timeout)
        except Exception as exc:
            last_error = exc
            _log("%s %s 失败 via=%s：%s" % (method, path, name, str(exc)[:70]))
            continue

        spent = time.time() - started
        if spent > 1.5:
            _log("%s %s %.1fs via=%s" % (method, path, spent, name))
        _ACTIVE["direct"] = (name == "direct")
        cookie_header = resp.getheader("Set-Cookie")
        new_cookie = cookie_header.split(";", 1)[0] if cookie_header else None
        try:
            return json.loads(raw.decode("utf-8")), new_cookie
        except Exception:
            return raw, new_cookie

    return {"error": f"网络不可达：{last_error}"}, None


_COOKIE_FILE = None


def _cookie_file():
    global _COOKIE_FILE
    if _COOKIE_FILE is None:
        from pathlib import Path
        _COOKIE_FILE = Path(__file__).resolve().parent / ".sites-runtime" / "voice-cookie.json"
    return _COOKIE_FILE


def _load_cookie() -> None:
    global _cookie, _cookie_at
    try:
        data = json.loads(_cookie_file().read_text(encoding="utf-8"))
        stamp = float(data.get("at", 0))
        if time.time() - stamp < 12 * 3600 and data.get("cookie"):
            _cookie = data["cookie"]
            _cookie_at = stamp
    except Exception:
        pass


def _save_cookie(value: str, stamp: float) -> None:
    try:
        target = _cookie_file()
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(json.dumps({"cookie": value, "at": stamp}), encoding="utf-8")
    except Exception:
        pass


_ACCOUNTS = [("supertang", "supertang"), ("goodright", "goodright")]
try:
    _env_user = os.environ.get("PIANO_VOICE_USER")
    _env_pass = os.environ.get("PIANO_VOICE_PASS")
    if _env_user and _env_pass:
        _ACCOUNTS = [(_env_user, _env_pass)] + [a for a in _ACCOUNTS if a[0] != _env_user]
except Exception:
    pass
_account_index = 0


def ensure_account(force: bool = False) -> str:
    """按顺序尝试账号；某个被停用就自动切到下一个，并记住当前可用的那个。"""
    global _account_index
    errors = []
    for offset in range(len(_ACCOUNTS)):
        index = offset % len(_ACCOUNTS)
        username, password = _ACCOUNTS[index]
        try:
            cookie = _ensure_login(username, password, force=force or offset > 0)
            if index != _account_index:
                _log("账号切到 %s" % username)
            _account_index = index
            return cookie
        except Exception as error:
            text = str(error)
            errors.append("%s: %s" % (username, text[:60]))
            if "account_disabled" in text or "login_failed" in text:
                continue
            raise
    raise RuntimeError("所有 demo 账号都不可用：" + "；".join(errors))


def _ensure_login(username: str, password: str, force: bool = False) -> str:
    """远端登录态 12 小时有效；失效时自动重登。"""
    global _cookie, _cookie_at
    with _lock:
        if not force and not _cookie:
            _load_cookie()
        if not force and _cookie and time.time() - _cookie_at < 40 * 60:
            return _cookie
        result, new_cookie = _request("POST", "/visit",
                                      {"username": username, "password": password})
        if isinstance(result, dict) and result.get("ready"):
            _cookie = new_cookie or _cookie
            _cookie_at = time.time()
            if _cookie:
                _save_cookie(_cookie, _cookie_at)
            return _cookie  # type: ignore[return-value]
        raise RuntimeError(f"远端登录失败：{result}")


def quota(cookie: str) -> dict:
    data, _ = _request("GET", "/quota", cookie=cookie)
    return data if isinstance(data, dict) else {"error": "quota unavailable"}


def create_session(cookie: str, experience: str = "expressive") -> dict:
    data, _ = _request("POST", "/sessions", {"experience": experience}, cookie=cookie)
    # 远端会提前作废登录态（报 visit_required）；这时立刻重登一次再试，别把错误抛给用户
    if isinstance(data, dict) and data.get("code") in ("visit_required", "unauthorized"):
        _log("登录态被远端作废，重新登录后重试")
        fresh = ensure_account(force=True)
        data, _ = _request("POST", "/sessions", {"experience": experience}, cookie=fresh)
    if not isinstance(data, dict) or not data.get("id"):
        raise RuntimeError(f"远端建会话失败：{data}")
    return data


def put_preferences(cookie: str, sid: str, prefs: dict) -> dict:
    data, _ = _request("PUT", f"/sessions/{sid}/preferences", prefs, cookie=cookie)
    return data if isinstance(data, dict) else {"error": str(data)[:200]}


def prepare(cookie: str, sid: str) -> dict:
    data, _ = _request("POST", f"/sessions/{sid}/prepare", cookie=cookie)
    return data if isinstance(data, dict) else {"error": str(data)[:200]}


def delete_session(cookie: str, sid: str, timeout: float = 45.0) -> dict:
    data, _ = _request("DELETE", f"/sessions/{sid}", cookie=cookie, timeout=timeout)
    return data if isinstance(data, dict) else {"deleted": False}


# ───────────────────────── 本地 WS 中继 ─────────────────────────
_ARCHIVE_DIR = pathlib.Path(__file__).resolve().parent / "dist" / "voice-archive"


def save_archive(payload: dict) -> dict:
    """把一通对话的录音与日志永久写到 dist/voice-archive/，并维护 index.json。"""
    import base64 as _b64
    import wave as _wave
    _ARCHIVE_DIR.mkdir(parents=True, exist_ok=True)
    stamp = time.strftime("%Y%m%d-%H%M%S")
    folder = _ARCHIVE_DIR / stamp
    folder.mkdir(exist_ok=True)

    def write_wav(name: str, data: str, rate: int) -> str:
        # 5173 的静态服务不认 .wav（返回 200 但 0 字节），所以存成 JSON(base64)，
        # 由日志页在前端拼成 WAV Blob 再播放。
        if not data:
            return ""
        if not _b64.b64decode(data):
            return ""
        target = folder / (name.replace(".wav", ".json"))
        target.write_text(json.dumps({"rate": rate, "pcm": data}), encoding="utf-8")
        return f"voice-archive/{stamp}/{target.name}"

    entry = {
        "at": payload.get("at") or time.strftime("%Y-%m-%d %H:%M:%S"),
        "folder": stamp,
        "score": payload.get("score", ""),
        "debug": payload.get("debug", {}),
        "events": payload.get("events", []),
        "teacher": write_wav("teacher.wav", payload.get("teacher", ""), 24000),
        "student": write_wav("student.wav", payload.get("student", ""), 16000),
    }
    meta = folder / "log.json"
    meta.write_text(json.dumps(entry, ensure_ascii=False, indent=2), encoding="utf-8")

    index_path = _ARCHIVE_DIR / "index.json"
    items = []
    if index_path.exists():
        try:
            items = json.loads(index_path.read_text(encoding="utf-8"))
        except Exception:
            items = []
    items.insert(0, {
        "at": entry["at"], "folder": stamp, "score": entry["score"],
        "teacher": entry["teacher"], "student": entry["student"],
        "debug": entry["debug"], "events": len(entry["events"]),
    })
    index_path.write_text(json.dumps(items[:200], ensure_ascii=False, indent=2), encoding="utf-8")
    _log("已存档 %s（老师 %s / 学生 %s）" % (stamp, bool(entry["teacher"]), bool(entry["student"])))
    return entry


async def _pump_local_to_remote(local, remote) -> None:
    total = 0
    first = True
    try:
        async for message in local:
            if isinstance(message, str) and '"relay.archive"' in message:
                try:
                    payload = json.loads(message)
                    if payload.get("type") == "relay.archive":
                        save_archive(payload)
                        continue
                except Exception as error:
                    _log("存档失败：%s" % str(error)[:60])
            if isinstance(message, (bytes, bytearray)):
                total += len(message)
                if first:
                    first = False
                    _log("上行首包 %dB" % len(message))
            await remote.send(message)
    except Exception:
        pass
    finally:
        _log("上行共 %dB" % total)
        try:
            await remote.close()
        except Exception:
            pass


_EVENT_FILE = None


def _event(sid: str, name: str, detail=None) -> None:
    """把每一通的关键步骤写成 JSONL，便于事后定位"第几通在哪一步断了"。"""
    try:
        from pathlib import Path
        global _EVENT_FILE
        if _EVENT_FILE is None:
            _EVENT_FILE = Path(__file__).resolve().parent / ".sites-runtime" / "voice-events.jsonl"
        payload = {"t": time.strftime("%Y-%m-%d %H:%M:%S"), "sid": str(sid)[:10],
                   "event": name, "detail": detail}
        with _EVENT_FILE.open("a", encoding="utf-8") as fh:
            fh.write(json.dumps(payload, ensure_ascii=False) + chr(10))
    except Exception:
        pass


async def _pump_remote_to_local(local, remote, sid: str) -> None:
    chunks = 0
    captions = []
    kinds: dict = {}
    first_down = None
    try:
        async for message in remote:
            await local.send(message)
            if isinstance(message, (str, bytes)) and len(message) > 64:
                try:
                    event = json.loads(message)
                except Exception:
                    continue
                kind = event.get("type")
                if kind in ("session.ended", "session.ending", "session.draining"):
                    record = _sessions.get(sid)
                    if record is not None:
                        record["ended"] = True
                kinds[kind] = kinds.get(kind, 0) + 1
                if first_down is None:
                    first_down = time.time()
                    _event(sid, "first_downstream", kind)
                if kind == "media.chunk":
                    chunks += 1
                elif kind == "media.caption":
                    captions.append(event)
    except Exception:
        pass
    finally:
        _event(sid, "downstream_end", {"chunks": chunks, "kinds": kinds})
        entry = _sessions.get(sid)
        if entry is not None:
            entry["chunks"] = chunks
            entry["captions"] = len(captions)
        try:
            await local.close()
        except Exception:
            pass


def _log(message: str) -> None:
    try:
        from pathlib import Path
        target = Path(__file__).resolve().parent / ".sites-runtime" / "voice-relay.log"
        stamp = time.strftime("%H:%M:%S")
        with target.open("a", encoding="utf-8") as fh:
            fh.write("[" + stamp + "] " + str(message) + "\n")
    except Exception:
        pass


_LAN_PREFIX = ("127.", "192.168.", "10.", "172.16.", "172.17.", "172.18.", "172.19.",
               "172.2", "172.30.", "172.31.", "169.254.")


def _is_local_peer(peer: str) -> bool:
    if not peer:
        return False
    if peer in ("::1", "::ffff:127.0.0.1"):
        return True
    return peer.startswith(_LAN_PREFIX)


# ── 谱面自报：把「我在练哪首」变成学生真说出口的一句话 ──
# 远端不读 assistant_background / context（实测给了明显的假曲名，仍然回答"没有记录"），
# 只能由客户端把这句话合成成音频，当作学生说的话推上去。
_INTRO_DIR = pathlib.Path(__file__).resolve().parent / "dist" / "voice-intro"


def synth_intro(text: str) -> str | None:
    """合成 16k 单声道 WAV，返回可直接 fetch 的相对 URL。"""
    import hashlib
    import subprocess
    import wave

    text = (text or "").strip()[:160]
    if not text:
        return None
    _INTRO_DIR.mkdir(parents=True, exist_ok=True)
    digest = hashlib.md5(text.encode("utf-8")).hexdigest()[:16]
    target = _INTRO_DIR / (digest + ".wav")
    if target.exists() and target.stat().st_size > 1000:
        return "/voice-intro/" + target.name

    import classroom_voice
    import imageio_ffmpeg

    mp3 = _INTRO_DIR / (digest + ".mp3")
    mp3.write_bytes(b"".join(classroom_voice.stream(text, "classroom-teacher")))
    pcm = _INTRO_DIR / (digest + ".pcm")
    subprocess.run([imageio_ffmpeg.get_ffmpeg_exe(), "-v", "error", "-y", "-i", str(mp3),
                    "-f", "s16le", "-acodec", "pcm_s16le", "-ac", "1", "-ar", "16000",
                    str(pcm)], check=True)
    with wave.open(str(target), "wb") as handle:
        handle.setnchannels(1)
        handle.setsampwidth(2)
        handle.setframerate(16000)
        handle.writeframes(pcm.read_bytes())
    for temp in (mp3, pcm):
        try:
            temp.unlink()
        except OSError:
            pass
    return "/voice-intro/" + target.name


async def _handle(ws) -> None:
    peer = ""
    try:
        peer = (ws.remote_address or ("",))[0]
    except Exception:
        pass
    _log(f"connect peer={peer} path={getattr(getattr(ws, 'request', None), 'path', '?')}")
    if not _is_local_peer(peer):
        _log(f"reject non-local peer {peer}")
        await ws.close(1008, "local only")
        return
    path = ws.request.path
    query = {}
    if "?" in path:
        for part in path.split("?", 1)[1].split("&"):
            if "=" in part:
                k, v = part.split("=", 1)
                query[k] = urllib.parse.unquote(v)
    sid = query.get("sid", "")
    entry = _sessions.get(sid)

    # 没有 sid 时走"自建会话"：等前端发一条 relay.init，带着角色设置。
    if not entry:
        try:
            raw = await asyncio.wait_for(ws.recv(), timeout=8)
            init = json.loads(raw) if isinstance(raw, str) else {}
        except Exception:
            await ws.close(1008, "no init")
            return
        prefs = init.get("prefs") if isinstance(init, dict) else None
        # 预热请求：只合成谱面自报音频（本地 TTS 要 30~40 秒，得提前做）
        if isinstance(init, dict) and init.get("warm"):
            try:
                url = await asyncio.to_thread(synth_intro, init.get("text") or "")
                if url:
                    await ws.send(json.dumps({"type": "relay.warm.done", "url": url},
                                             ensure_ascii=False))
                    _log("预热完成：%s" % url)
            except Exception as error:
                _log("预热失败：%s" % str(error)[:80])
            await ws.close(1000)
            return
        _log("got init, 开始建会话（池=%d）" % len(_pool))
        intro_text = (init or {}).get("intro_text") if isinstance(init, dict) else None
        if intro_text:
            async def _send_intro(text_for_intro=intro_text):
                try:
                    url = await asyncio.to_thread(synth_intro, text_for_intro)
                    if url:
                        await ws.send(json.dumps({"type": "relay.intro", "url": url},
                                                 ensure_ascii=False))
                        _log("谱面自报音频就绪：%s" % url)
                except Exception as error:
                    _log("谱面自报合成失败：%s" % str(error)[:80])
            asyncio.create_task(_send_intro())
        try:
            info = await asyncio.to_thread(open_session, USER, PASS,
                                           prefs or DEFAULT_PREFS)
            _log("open_session ok id=%s cached=%s" % (info.get("id", "?")[:8],
                                                      info.get("cached")))
        except Exception as exc:
            import traceback
            traceback.print_exc()
            try:
                await ws.send(json.dumps({"type": "relay.error",
                                          "message": f"建会话失败：{exc}"}, ensure_ascii=False))
            except Exception:
                pass
            await ws.close(1011, "no session")
            return
        sid = info["id"]
        entry = _sessions.get(sid)
        if not entry:
            await ws.close(1011, "session lost")
            return
        await ws.send(json.dumps({"type": "relay.ready", **{
            k: info[k] for k in ("id", "voices", "input", "quota", "opening_ready")
            if k in info}}, ensure_ascii=False))

    cookie = entry["cookie"]
    prep = entry.get("prepare") or prepare(cookie, entry["remote_id"])
    stream = prep.get("stream") if isinstance(prep, dict) else None
    if not stream:
        await ws.send(json.dumps({"type": "relay.error", "message": "远端未就绪",
                                  "detail": str(prep)[:200]}, ensure_ascii=False))
        await ws.close(1011, "remote not ready")
        return

    ws_url = "wss://demo.shiwentech.com" + stream if stream.startswith("/") else stream
    remote = None
    last_exc = None
    for attempt in range(2):
        try:
            # 只走直连：代理对这条 ws 一律 403（出口 IP 与登录不一致），别浪费时间。
            remote = await connect(ws_url, origin=ORIGIN, additional_headers={
                "Cookie": cookie, "User-Agent": UA}, max_size=None,
                open_timeout=20, proxy=None)
            break
        except Exception as exc:
            last_exc = exc
            _log(f"remote ws attempt {attempt + 1} failed: {exc}")
            if attempt < 1:
                # 远端这条握手时好时坏：重新 prepare + 重试，最多 4 次
                await asyncio.sleep(1.5 * (attempt + 1))
                _log("远端 WS 握手失败，重新 prepare 后再连")
                fresh = await asyncio.to_thread(prepare, cookie, entry["remote_id"])
                stream2 = fresh.get("stream") if isinstance(fresh, dict) else None
                if not stream2:
                    break
                entry["prepare"] = fresh
                ws_url = ("wss://demo.shiwentech.com" + stream2
                          if stream2.startswith("/") else stream2)
    if remote is None:
        try:
            await ws.send(json.dumps({"type": "relay.error",
                                      "message": f"远端连接失败：{last_exc}"}, ensure_ascii=False))
        except Exception:
            pass
        await ws.close(1011, "remote connect failed")
        return

    entry["live"] = True
    _event(sid, "ws_open", {"opening_ready": prep.get("opening_ready") if isinstance(prep, dict) else None})
    await asyncio.gather(
        _pump_local_to_remote(ws, remote),
        _pump_remote_to_local(ws, remote, sid),
        return_exceptions=True,
    )
    entry["live"] = False
    # 不保留已用过的会话：远端只认第一通连接，复用必然 403。


async def _serve(port: int) -> None:
    # 绑所有接口：本机可能用 localhost / 127.0.0.1 / 局域网 IP 访问，
    # 只绑回环会让后两种直接报「连不上」。来源校验在 _handle 里做。
    servers = [serve(_handle, "0.0.0.0", port, max_size=None,
                     ping_interval=20, ping_timeout=20)]
    try:
        servers.append(serve(_handle, "::", port, max_size=None,
                             ping_interval=20, ping_timeout=20))
    except Exception:
        pass
    opened = await asyncio.gather(*servers, return_exceptions=True)
    live = [s for s in opened if not isinstance(s, Exception)]
    if not live:
        raise RuntimeError(f"relay bind failed: {opened}")
    await asyncio.Future()


def warm_once(prefs: dict | None = None) -> dict | None:
    """建一个**裸会话**放进池里。失败返回 None。

    ★★ 2026-12-09 修正（重要，别改回去）：预热时**绝不能**写 preferences 或 prepare。
    远端 demo-api 的铁律（实测 _probe_prefs_rootcause.py）：一个会话的 preferences
    只能写一次，且必须在 prepare 之前；第二次写 / prepare 之后的写会被**静默拒绝**
    （HTTP 200，返回体没有 assistant_name，不抛异常，日志看不到失败）。
    旧代码预热时写 DEFAULT_PREFS("陪练老师") + prepare，把唯一机会用掉，
    取用时再写「唐秋鸣 + 谱面每声部每音 + 教案」就成了第二次写 → 被拒 →
    身份退回"陪练老师"、谱面/教案全丢（唐老师 14:33 报的回归）。
    正确做法：这里只 create_session，把裸会话放池；真实 prefs 留到取用时的
    open_session 池命中分支写（那是这个会话的第一次写），再 prepare。
    验证：_probe_bare_pool_fix.py 全链路 PASS（写 prefs→prepare→opening 后身份/谱面都在）。
    """
    started = time.time()
    try:
        cookie = ensure_account()
        created = create_session(cookie)
        rid = created["id"]
        # 注意：不写 DEFAULT_PREFS，不 prepare —— 见上方说明。
        entry = {"id": rid, "remote_id": rid, "cookie": cookie, "prepare": None,
                 "created": time.time(), "voices": created.get("voices") or []}
        with _pool_lock:
            _pool.append(entry)
        threading.Thread(target=_refresh_quota, args=(cookie,), daemon=True).start()
        _log("warm ok(裸会话) %.1fs 池=%d" % (time.time() - started, len(_pool)))
        return entry
    except Exception as exc:
        _log(f"warm failed: {exc}")
        return None


def _warm_loop() -> None:
    while not _warm_stop.is_set():
        if POOL_TARGET <= 0:
            _warm_stop.wait(5)
            continue
        # 先把过期的清掉：会话放久了远端会失效，留着反而让用户走冷路径
        with _pool_lock:
            fresh = [e for e in _pool if time.time() - e.get("created", 0) < 120]
            expired = len(_pool) - len(fresh)
            _pool[:] = fresh
        if expired:
            _log("淘汰 %d 个过期备用会话" % expired)
        if time.time() < _create_slow_until:
            _warm_stop.wait(10)
            continue
        with _pool_lock:
            need = len(_pool) < POOL_TARGET
        if need:
            warm_once()
        _warm_stop.wait(3)


def _warm_tts() -> None:
    """启动时把本地 TTS 模型加载进常驻进程，之后每句约 10 秒。"""
    try:
        import classroom_voice
        if not classroom_voice.available("zh"):
            return
        started = time.time()
        classroom_voice.segment("嗯。", "classroom-teacher")
        _log("TTS 模型已预热 %.0fs" % (time.time() - started))
    except Exception as error:
        _log("TTS 预热失败：%s" % str(error)[:60])


def start(port: int = RELAY_PORT) -> int:
    """在后台线程里起中继服务，返回实际端口。已在跑就直接返回。"""
    global _loop, _thread
    with _lock:
        if _thread and _thread.is_alive():
            return port
        ready = threading.Event()

        def runner() -> None:
            global _loop
            _loop = asyncio.new_event_loop()
            asyncio.set_event_loop(_loop)
            ready.set()
            try:
                _loop.run_until_complete(_serve(port))
            except Exception:
                pass

        _thread = threading.Thread(target=runner, name="voice-relay", daemon=True)
        _thread.start()
        ready.wait(2.0)
        if POOL_TARGET > 0 and not _warm_stop.is_set() and not any(
                t.name == "voice-warm" for t in threading.enumerate()):
            threading.Thread(target=_warm_loop, name="voice-warm", daemon=True).start()
        if not any(t.name == "voice-tts" for t in threading.enumerate()):
            threading.Thread(target=_warm_tts, name="voice-tts", daemon=True).start()
        if not any(t.name == "voice-index" for t in threading.enumerate()):
            threading.Thread(target=_build_lesson_index, name="voice-index",
                             daemon=True).start()
        return port


# ───────────────────────── 供 server.py 调用的门面 ─────────────────────────
_quota_cache = {"at": 0.0, "value": None}


def _refresh_quota(cookie: str) -> None:
    try:
        data = quota(cookie)
        if isinstance(data, dict) and data.get("remaining") is not None:
            _quota_cache["value"] = data
            _quota_cache["at"] = time.time()
    except Exception:
        pass


def quota_fast(cookie: str):
    """返回缓存的额度；缓存过期就放到后台刷新，绝不在建会话路径上等它。"""
    if _quota_cache["value"] is not None and time.time() - _quota_cache["at"] < 300:
        return _quota_cache["value"]
    threading.Thread(target=_refresh_quota, args=(cookie,), daemon=True).start()
    return _quota_cache["value"]


# ── 把工作区状态（当前谱子 + 已生成教案）拼进通话背景 ──
_COURSE_DIR = pathlib.Path(__file__).resolve().parent / ".sites-runtime" / "classrooms"
_lesson_cache: dict[str, tuple[float, str]] = {}


def _title_from_text(text: str) -> str:
    import re as _re
    match = _re.search(r"《([^》]{1,60})》", text or "")
    return match.group(1).strip() if match else ""


def _title_tokens(value: str) -> set:
    import re as _re
    text = _re.sub(r"[^0-9a-z一-鿿]+", " ", str(value or "").lower())
    return {item for item in text.split() if len(item) > 1 and item not in ("mov", "the", "and", "for", "in", "of")}


# ── 教案索引：2211 份教案每份约 2.7 MB，逐份 json.loads 要几十秒 ──
# 只读文件头部取 title/goal/start/end（这几项都排在 "scenes" 之前），命中后再
# 完整解析那一份拿环节名。索引落盘，重启只解析新增/变化的文件。
_LESSON_INDEX_PATH = None
_LESSON_INDEX: dict = {}          # 归一化曲名 -> 条目
_LESSON_INDEX_LOCK = threading.Lock()
_LESSON_INDEX_STATE = {"ready": False, "building": False, "count": 0, "built_at": 0.0}


def _lesson_index_path():
    global _LESSON_INDEX_PATH
    if _LESSON_INDEX_PATH is None:
        _LESSON_INDEX_PATH = (pathlib.Path(__file__).resolve().parent
                              / ".sites-runtime" / "voice-lesson-index.json")
    return _LESSON_INDEX_PATH


def _norm_title(value: str) -> str:
    import re as _re
    return _re.sub(r"[\s·・\-—_()（）\[\]【】,，.。:：'\"]", "", str(value or "")).lower()


def _head_fields(path: str) -> dict:
    """只读前 64 KB：title/goal/start/end 在 "scenes" 之前，整份却有 2.7 MB。"""
    import re as _re
    with open(path, "rb") as fh:
        head = fh.read(65536)
    cut = head.find(b'"scenes"')
    seg = head[:cut if cut > 0 else len(head)].decode("utf-8", "ignore")
    out: dict = {}
    for key in ("title", "goal", "start", "end"):
        match = _re.search(r'"%s"\s*:\s*("(?:[^"\\]|\\.)*"|-?\d+)' % key, seg)
        if not match:
            continue
        raw = match.group(1)
        try:
            out[key] = json.loads(raw) if raw.startswith('"') else int(raw)
        except Exception:
            pass
    return out


def _build_lesson_index(force: bool = False) -> None:
    """扫 classrooms 建「曲名 -> 元数据」索引并落盘；只解析新增/改动的文件。"""
    if _LESSON_INDEX_STATE["building"]:
        return
    _LESSON_INDEX_STATE["building"] = True
    started = time.time()
    try:
        saved: dict = {}
        if not force:
            try:
                loaded = json.loads(_lesson_index_path().read_text(encoding="utf-8"))
                if isinstance(loaded, dict):
                    saved = loaded
            except Exception:
                saved = {}
        try:
            paths = [p for p in _COURSE_DIR.glob("*.json")
                     if not p.name.endswith(".input.json")]
        except OSError as error:
            _log("教案索引：目录不可读 %s" % str(error)[:50])
            return
        index: dict = {}
        fresh: dict = {}
        parsed = 0
        for path in paths:
            try:
                stat = path.stat()
            except OSError:
                continue
            stamp = [int(stat.st_mtime), stat.st_size]
            old = saved.get(path.name)
            if old and old.get("stamp") == stamp and old.get("title"):
                entry = old
            else:
                try:
                    fields = _head_fields(str(path))
                except Exception:
                    continue
                parsed += 1
                title = str(fields.get("title") or "")
                if not title:
                    continue
                entry = {"stamp": stamp, "title": title,
                         "goal": str(fields.get("goal") or ""),
                         "start": fields.get("start"), "end": fields.get("end")}
            entry["path"] = str(path)
            fresh[path.name] = entry
            norm = _norm_title(entry["title"])
            if not norm:
                continue
            current = index.get(norm)
            if current is None or entry["stamp"][0] > current["stamp"][0]:
                index[norm] = entry
        with _LESSON_INDEX_LOCK:
            _LESSON_INDEX.clear()
            _LESSON_INDEX.update(index)
        _LESSON_INDEX_STATE.update({"ready": True, "count": len(index), "built_at": time.time()})
        try:
            _lesson_index_path().write_text(json.dumps(fresh, ensure_ascii=False), encoding="utf-8")
        except Exception:
            pass
        _log("教案索引就绪：%d 首（本次解析 %d 份，%.1fs）"
             % (len(index), parsed, time.time() - started))
    except Exception as error:
        _log("教案索引构建失败：%s" % str(error)[:60])
    finally:
        _LESSON_INDEX_STATE["building"] = False


def _find_lesson(title: str):
    """返回 (条目, 是否精确)。索引未就绪时只扫最近 60 份，不再卡二十多秒。"""
    wanted = _title_tokens(title)
    norm = _norm_title(title)

    if _LESSON_INDEX_STATE["ready"]:
        with _LESSON_INDEX_LOCK:
            entries = list(_LESSON_INDEX.values())
        near = None
        near_score = 0
        for entry in entries:
            other = _norm_title(entry.get("title") or "")
            if norm and other and (norm in other or other in norm):
                return entry, True
            shared = wanted & _title_tokens(entry.get("title") or "")
            if len(shared) >= 2 and len(shared) > near_score:
                near, near_score = entry, len(shared)
        return near, False

    try:
        files = sorted(_COURSE_DIR.glob("*.json"), key=lambda p: p.stat().st_mtime,
                       reverse=True)[:60]
    except OSError:
        return None, False
    near = None
    near_score = 0
    for path in files:
        if path.name.endswith(".input.json"):
            continue
        try:
            fields = _head_fields(str(path))
        except Exception:
            continue
        name = str(fields.get("title") or "")
        if not name:
            continue
        other = _norm_title(name)
        if norm and other and (norm in other or other in norm):
            return {"title": name, "goal": str(fields.get("goal") or ""),
                    "start": fields.get("start"), "end": fields.get("end"),
                    "path": str(path), "stamp": [0, 0]}, True
        shared = wanted & _title_tokens(name)
        if len(shared) >= 2 and len(shared) > near_score:
            near = {"title": name, "goal": str(fields.get("goal") or ""),
                    "start": fields.get("start"), "end": fields.get("end"),
                    "path": str(path), "stamp": [0, 0]}
            near_score = len(shared)
    return near, False


def lesson_summary(title: str) -> str:
    """按曲名找最近一份已生成教案。先精确（归一化包含），再按词重叠兜底（同曲其他乐章）。"""
    if not title:
        return ""
    now = time.time()
    cached = _lesson_cache.get(title)
    if cached and now - cached[0] < 300:
        return cached[1]

    best, exact = _find_lesson(title)
    if not best:
        # 没命中多半是刚生成了新课；索引超过 10 分钟就后台增量重建一次
        if (_LESSON_INDEX_STATE["ready"] and not _LESSON_INDEX_STATE["building"]
                and now - _LESSON_INDEX_STATE["built_at"] > 600):
            threading.Thread(target=_build_lesson_index, name="voice-index",
                             daemon=True).start()
        _lesson_cache[title] = (now, "")
        return ""

    scenes = []
    try:
        course = json.loads(pathlib.Path(best["path"]).read_text(encoding="utf-8"))
        scenes = [str(item.get("title") or "").strip() for item in course.get("scenes", [])]
        scenes = [item for item in scenes if item][:6]
    except Exception:
        pass

    head = "本课已有生成好的教案《" + str(best.get("title") or title) + "》"
    if not exact:
        head = ("同一首作品的相关教案《" + str(best.get("title") or title)
                + "》（不是你正在看的那一段，可参考它的练法思路，别说成同一段）")
    parts = [head]
    if best.get("goal"):
        parts.append("教学目标：" + str(best["goal"])[:80])
    if best.get("start") or best.get("end"):
        parts.append("范围：第 %s–%s 小节" % (best.get("start") or "?", best.get("end") or "?"))
    if scenes:
        parts.append("环节：" + "、".join(scenes))
    text = "；".join(parts) + "。回答时可以直接引用这些环节，不要让学生再报一遍。"
    _lesson_cache[title] = (now, text)
    return text


def enrich_prefs(prefs: dict | None) -> dict | None:
    """把谱面/教案信息并进 context 与 assistant_background。"""
    if not prefs:
        return prefs
    merged = dict(prefs)
    title = _title_from_text(str(merged.get("context") or "") + " " +
                             str(merged.get("assistant_background") or ""))
    extra = lesson_summary(title)
    if extra:
        # 教案放最前面：context 后面还要拼 48 小节的唱名大纲，放末尾容易被截掉
        merged["context"] = (extra + " " + str(merged.get("context") or ""))[:2600]
        merged["assistant_background"] = (extra + " " + str(merged.get("assistant_background") or ""))[:2600]
        _log("已把教案并进背景：%s → %s" % (title[:26], extra[:40]))
    elif title:
        _log("没有匹配到教案：%s" % title[:40])
    return merged


_last_remote: dict = {}
_last_prefs_hash = None


def _drop_previous(cookie: str) -> None:
    """上一通的远端会话若还被当成"通话中"，新建就会被拒（session_unavailable）。先删掉它。"""
    previous = _last_remote.get("id")
    if not previous:
        return
    try:
        # ★ 2026-12-08：DELETE 原来用默认 45s（被 _request 夹到 direct 6s）+ sleep 2s，
        #   日志实测「DELETE 失败 timed out」一次就吃掉 6 秒，是拨号慢的最大头。
        #   清理上一通是尽力而为：传短超时，且不再固定睡 2 秒。
        delete_session(cookie, previous, timeout=2.0)
        _log("已清理上一通会话 %s" % previous[:8])
    except Exception as error:
        _log("清理上一通会话失败：%s" % str(error)[:50])
    _last_remote.clear()


def _create_with_backoff(cookie: str) -> dict:
    """远端短时间建太多会话会回 session_unavailable，退避重试几次再放弃。"""
    _drop_previous(cookie)
    delays = [0, 3, 8, 15]
    last = None
    for index, delay in enumerate(delays):
        if delay:
            time.sleep(delay)
        created = create_session(cookie)
        if isinstance(created, dict) and created.get("id"):
            _last_remote.update({"cookie": cookie, "id": created["id"]})
            _event("acct", "session_created", {"id": created["id"][:10], "try": index + 1})
            if index:
                _log("建会话第 %d 次成功" % (index + 1))
            return created
        last = created
        code = str((created or {}).get("code") or "")
        _log("建会话失败（%s），第 %d 次" % (code or "unknown", index + 1))
        if "unavailable" not in code and "rate" not in code and "call_active" not in code:
            break
    return last or {"code": "unknown", "message": "会话创建失败"}


def open_session(username: str, password: str, prefs: dict | None = None) -> dict:
    """登录 → 建会话 → 写设置 → 准备，返回前端需要的信息。"""
    global _spare, _spare_at
    ready = None
    with _pool_lock:
        while ready is None and _pool:
            candidate = _pool.pop()
            if time.time() - candidate.get("created", 0) < 180:
                ready = candidate
                break
    if ready is not None:
        # ★ 2026-12-09 修正：池里是 warm_once 建的**裸会话**（未写 prefs、未 prepare）。
        # 远端一个会话的 preferences 只能写一次，且必须在 prepare 之前 —— 所以真实
        # prefs 必须在这里写（这个会话的第一次写），写完再 prepare，最后重生成 opening。
        # 顺序不可颠倒：先 prepare 会让后面的 put_preferences 被静默拒绝，身份/谱面全丢。
        if prefs:
            try:
                write_result = put_preferences(ready["cookie"], ready["remote_id"],
                                               enrich_prefs(prefs))
                # 远端拒绝写入时返回体没有 assistant_name（HTTP 200，不抛异常）。
                # 这里显式识别，避免"看似成功、实则人设丢失"再次悄悄发生。
                if isinstance(write_result, dict) and write_result.get("assistant_name") is None:
                    _log("池命中写设置被拒：%s" % str(write_result)[:120])
                # 裸会话尚未 prepare，这里 prepare 一次（这才是这次会话的第一次 prepare）
                prep = prepare(ready["cookie"], ready["remote_id"])
                ready["prepare"] = prep
                _request("POST", f"/sessions/{ready['remote_id']}/opening",
                         cookie=ready["cookie"], timeout=90)
            except Exception as error:
                _log("池命中写设置失败：%s" % str(error)[:60])
        with _lock:
            _sessions[ready["id"]] = ready
        _log("池命中，剩余 %d 个备用会话" % len(_pool))
        start()
        prep = ready.get("prepare") or {}
        return {
            "id": ready["id"],
            "voices": ready.get("voices", []),
            "input": prep.get("input"),
            "relay": f"ws://127.0.0.1:{RELAY_PORT}/voice?sid={ready['id']}",
            "opening_ready": prep.get("opening_ready"),
            "quota": quota_fast(ready["cookie"]),
            "cached": True,
        }

    global _last_create, _create_slow_until
    cookie = ensure_account()
    _started = time.time()
    created = _create_with_backoff(cookie)
    _last_create = time.time() - _started
    if _last_create > 12:
        _create_slow_until = time.time() + 60
        _log("建会话耗时 %.0fs，冷却 60 秒不再预热" % _last_create)
    remote_id = created["id"]
    voices = created.get("voices") or []

    prefs = enrich_prefs(prefs)
    if prefs:
        result = put_preferences(cookie, remote_id, prefs)
        if isinstance(result, dict) and result.get("code"):
            raise RuntimeError(f"设置未通过：{result.get('message')}")
        # 只有背景内容变了才重新生成开场白。
        # 每通都触发会让会话停在"重新生成中"，该通就完全没有音频（chunks=0）。
        try:
            import hashlib as _hashlib
            global _last_prefs_hash
            fingerprint = _hashlib.sha256(
                json.dumps(prefs, ensure_ascii=False, sort_keys=True).encode()).hexdigest()
            changed = (_last_prefs_hash != fingerprint)
            _last_prefs_hash = fingerprint
        except Exception:
            changed = True
        if changed:
            try:
                _request("POST", f"/sessions/{remote_id}/opening", cookie=cookie, timeout=3)
            except Exception as error:
                _log("重新生成开场白失败：%s" % str(error)[:70])
        else:
            _log("背景未变化，跳过重生成开场白")

    prep = prepare(cookie, remote_id)
    sid = remote_id
    with _lock:
        _sessions[sid] = {"remote_id": remote_id, "cookie": cookie,
                          "prepare": prep, "created": time.time()}
    start()
    return {
        "id": sid,
        "voices": voices,
        "input": prep.get("input"),
        "relay": f"ws://127.0.0.1:{RELAY_PORT}/voice?sid={sid}",
        "opening_ready": prep.get("opening_ready"),
        "quota": quota_fast(cookie),
    }


def close_session(sid: str) -> dict:
    with _lock:
        entry = _sessions.pop(sid, None)
    if not entry:
        return {"deleted": False, "reason": "unknown"}
    return delete_session(entry["cookie"], entry["remote_id"])


def update_preferences(sid: str, prefs: dict) -> dict:
    entry = _sessions.get(sid)
    if not entry:
        return {"error": "unknown session"}
    return put_preferences(entry["cookie"], entry["remote_id"], prefs)


def relay_status() -> dict:
    with _lock:
        return {
            "port": RELAY_PORT,
            "running": bool(_thread and _thread.is_alive()),
            "sessions": len(_sessions),
            "pool": len(_pool),
            "logged_in": bool(_cookie),
        }
