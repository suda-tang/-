"""语音陪练的 HTTP 门面。挂在 /api/voice* 下，把请求转给 voice_relay。

远端账号通过环境变量给：
  PIANO_VOICE_USER / PIANO_VOICE_PASS  （默认 supertang / supertang）
"""
from __future__ import annotations

import json
import os
from urllib.parse import parse_qs, unquote, urlparse

USER = os.environ.get("PIANO_VOICE_USER", "supertang")
PASS = os.environ.get("PIANO_VOICE_PASS", "supertang")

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


def _body(handler) -> dict:
    try:
        length = int(handler.headers.get("Content-Length") or 0)
    except ValueError:
        return {}
    if length <= 0:
        return {}
    raw = handler.rfile.read(length)
    try:
        data = json.loads(raw.decode("utf-8"))
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def handle(handler) -> None:
    import voice_relay

    path = urlparse(handler.path).path
    method = handler.command

    if method == "GET" and path == "/api/voice/status":
        return handler.json_response(voice_relay.relay_status())

    if method == "POST" and path == "/api/voice/session":
        payload = _body(handler)
        prefs = dict(DEFAULT_PREFS)
        for key in ("assistant_name", "assistant_background", "participant_name",
                    "participant_background", "context", "hotwords", "initiative"):
            if isinstance(payload.get(key), str) and payload[key].strip():
                prefs[key] = payload[key].strip()
        if isinstance(payload.get("voice"), str) and payload["voice"]:
            prefs["voice"] = payload["voice"]
        for key in ("fast_response", "background_sound", "activity_sound"):
            if key in payload:
                prefs[key] = bool(payload[key])
        try:
            info = voice_relay.open_session(USER, PASS, prefs)
        except Exception as exc:
            return handler.json_response(
                {"error": "voice_unavailable", "message": str(exc)[:200]}, 503)
        return handler.json_response(info)

    if method == "PUT" and path.startswith("/api/voice/session/"):
        sid = unquote(path.rsplit("/", 2)[-2])
        payload = _body(handler)
        result = voice_relay.update_preferences(sid, payload)
        return handler.json_response(result)

    if method == "DELETE" and path.startswith("/api/voice/session/"):
        sid = unquote(path.rsplit("/", 1)[-1])
        return handler.json_response(voice_relay.close_session(sid))

    return handler.json_response({"error": "接口不存在"}, 404)
