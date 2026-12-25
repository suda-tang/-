"""独立启动语音中继（不依赖 5173 主服务）。

用法：
  python voice_server.py            # 前台
  pythonw voice_server.py           # 后台

端口默认 5174，可用 PIANO_VOICE_PORT 覆盖。
"""
from __future__ import annotations

import os
import time

import voice_relay

if __name__ == "__main__":
    port = int(os.environ.get("PIANO_VOICE_PORT", str(voice_relay.RELAY_PORT)))
    import socket
    try:
        with socket.create_connection(("127.0.0.1", port), timeout=0.4):
            raise SystemExit(0)          # 端口已被占，说明中继已在跑
    except OSError:
        pass
    voice_relay.start(port)
    print(f"voice relay listening on ws://127.0.0.1:{port}/voice", flush=True)
    try:
        while True:
            time.sleep(30)
    except KeyboardInterrupt:
        pass
