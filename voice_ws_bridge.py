"""把 /voice-ws 的 WebSocket 从主服务（5173）转到语音中继（5177）。

为什么需要这一层：
- 公网访问 https://suzhou.super-tang.com 时，frp 会在服务端终结 TLS，
  然后把明文 HTTP 直接打到 5173。这条路径完全绕开了本机的 TLS 终结器，
  所以「按路径分流到 5177」在公网上不生效。
- 浏览器又只能连当前页面的同源地址（wss://域名/voice-ws），
  没法直接连 5177（那个端口没对外）。

做法：在 5173 上完成 WebSocket 握手，以「WS 客户端」身份连上 5177，
然后按帧转发。转发时**不改动帧内容** —— 客户端发来的帧本来就是带掩码的，
原样交给中继合法；中继回来的帧不带掩码，原样交给浏览器也合法。
只需要按帧头算出长度，把整帧搬过去即可。
"""
import base64
import hashlib
import os
import socket
import threading

GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
RELAY_HOST = "127.0.0.1"
RELAY_PORT = int(os.environ.get("PIANO_VOICE_PORT", "5177"))
RELAY_PATH = "/voice"

CONTINUATION, TEXT, BINARY, CLOSE, PING, PONG = 0x0, 0x1, 0x2, 0x8, 0x9, 0xA


def _accept_key(key: str) -> str:
    digest = hashlib.sha1((key + GUID).encode("latin-1")).digest()
    return base64.b64encode(digest).decode("ascii")


def _recv_exact(sock, size: int):
    """读满 size 字节；对端提前关闭返回 None。"""
    chunks = []
    remaining = size
    while remaining > 0:
        chunk = sock.recv(remaining)
        if not chunk:
            return None
        chunks.append(chunk)
        remaining -= len(chunk)
    return b"".join(chunks)


def _read_frame(sock):
    """读一整帧（含帧头）；连接结束返回 None。"""
    head = _recv_exact(sock, 2)
    if head is None:
        return None
    length = head[1] & 0x7F
    extra = b""
    if length == 126:
        extra = _recv_exact(sock, 2)
        if extra is None:
            return None
        length = int.from_bytes(extra, "big")
    elif length == 127:
        extra = _recv_exact(sock, 8)
        if extra is None:
            return None
        length = int.from_bytes(extra, "big")

    mask = b""
    if head[1] & 0x80:
        mask = _recv_exact(sock, 4)
        if mask is None:
            return None

    payload = b""
    if length:
        payload = _recv_exact(sock, length)
        if payload is None:
            return None
    return head + extra + mask + payload


def _pump(src, dst, closed: threading.Event):
    """按帧搬运，直到任一端断开。"""
    try:
        while not closed.is_set():
            frame = _read_frame(src)
            if frame is None:
                break
            dst.sendall(frame)
            opcode = frame[0] & 0x0F
            if opcode == CLOSE:
                break
    except OSError:
        pass
    finally:
        closed.set()
        for sock in (src, dst):
            try:
                sock.shutdown(socket.SHUT_RDWR)
            except OSError:
                pass


def _open_upstream():
    """以 WS 客户端身份连上本机中继，返回 (socket, 剩余已读字节)。"""
    sock = socket.create_connection((RELAY_HOST, RELAY_PORT), timeout=10)
    sock.settimeout(None)
    try:
        sock.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
    except OSError:
        pass

    key = base64.b64encode(os.urandom(16)).decode("ascii")
    request = (
        "GET %s HTTP/1.1\r\n"
        "Host: %s:%d\r\n"
        "Upgrade: websocket\r\n"
        "Connection: Upgrade\r\n"
        "Sec-WebSocket-Key: %s\r\n"
        "Sec-WebSocket-Version: 13\r\n"
        "\r\n" % (RELAY_PATH, RELAY_HOST, RELAY_PORT, key)
    )
    sock.sendall(request.encode("latin-1"))

    buf = b""
    sock.settimeout(10)
    while b"\r\n\r\n" not in buf:
        chunk = sock.recv(4096)
        if not chunk:
            raise ConnectionError("中继握手失败：连接被关闭")
        buf += chunk
    head, _, rest = buf.partition(b"\r\n\r\n")
    status = head.split(b"\r\n", 1)[0].decode("latin-1", "ignore")
    if " 101" not in status:
        raise ConnectionError("中继握手失败：%s" % status.strip())
    sock.settimeout(None)
    return sock, rest


def wanted(handler) -> bool:
    """判断这次请求是不是要接管。"""
    upgrade = (handler.headers.get("Upgrade") or "").lower()
    return upgrade == "websocket" and (handler.path or "").startswith("/voice-ws")


def handle(handler) -> None:
    """在已经解析完请求头的 handler 上完成握手并桥接。"""
    key = handler.headers.get("Sec-WebSocket-Key") or ""
    if not key:
        handler.send_error(400, "missing Sec-WebSocket-Key")
        return

    try:
        upstream, pending = _open_upstream()
    except Exception as error:
        handler.send_error(503, "voice relay unavailable: %s" % error)
        return

    handler.close_connection = True
    try:
        handler.wfile.write(
            ("HTTP/1.1 101 Switching Protocols\r\n"
             "Upgrade: websocket\r\n"
             "Connection: Upgrade\r\n"
             "Sec-WebSocket-Accept: %s\r\n"
             "\r\n" % _accept_key(key)).encode("latin-1"))
        handler.wfile.flush()
    except OSError:
        try:
            upstream.close()
        except OSError:
            pass
        return

    client = handler.connection
    try:
        client.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
    except OSError:
        pass

    if pending:
        # 中继在握手响应后立刻推了数据（session.ready 之类），先补给浏览器。
        try:
            client.sendall(pending)
        except OSError:
            pass

    closed = threading.Event()
    up = threading.Thread(target=_pump, args=(client, upstream, closed), daemon=True)
    down = threading.Thread(target=_pump, args=(upstream, client, closed), daemon=True)
    up.start()
    down.start()
    up.join()
    down.join()
    for sock in (client, upstream):
        try:
            sock.close()
        except OSError:
            pass
