# -*- coding: utf-8 -*-
"""NEON TETRIS v5.10.1 — test_crossplay.py
PC 측 피어 드라이버 (test_crossplay.js 가 자식 프로세스로 실행).

실제 tetris_net.py NetworkManager 를 Tkinter 없이 임포트해서, 표준입력 JSON-RPC 로 조작하고
발생한 이벤트를 표준출력(JSON 한 줄씩)으로 흘려보낸다.
  환경변수: XP_HOST / XP_PORT (평문 TCP 브로커), XP_GRACE (재접속 유예 초)
필요: pip install paho-mqtt
직접 실행하지 말고  node test_crossplay.js  로 실행하세요.
"""
import json
import os
import socket
import sys
import threading

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import tetris_net as tn  # noqa: E402

tn.MQTT_BROKER = os.environ.get("XP_HOST", "127.0.0.1")
tn.MQTT_PORT = int(os.environ.get("XP_PORT", "1883"))
tn.MQTT_TLS = False
tn.RECONNECT_GRACE = float(os.environ.get("XP_GRACE", "12"))

_out_lock = threading.Lock()
peers = {}


def out(obj):
    line = json.dumps(obj, ensure_ascii=False, default=lambda o: list(o) if isinstance(o, (set, tuple)) else str(o))
    with _out_lock:
        sys.stdout.write(line + "\n")
        sys.stdout.flush()


def pump(name, nm):
    while True:
        ev = nm.events.get()
        out({"ev": ev, "peer": name})


def op_drop(nm, reconnect, delay_ms=0):
    """비정상 끊김 시뮬레이션: 소켓을 강제로 닫음 (DISCONNECT 없음 → 브로커가 LWT 발행)."""
    mq = nm.mq
    if mq is None:
        return False
    if reconnect and delay_ms:
        d = max(1, int(round(delay_ms / 1000.0)))
        mq.reconnect_delay_set(min_delay=d, max_delay=d)
    if not reconnect:
        # 프로세스가 죽은 것처럼: 자동 재접속/콜백 중지
        mq.on_connect = mq.on_message = mq.on_disconnect = None
        mq._thread_terminate = True
        with nm.lock:
            nm.session += 1
            nm.connected = False
    s = mq.socket()
    if s is None:
        return False
    try:
        s.shutdown(socket.SHUT_RDWR)
    except OSError:
        pass
    return True


def handle(req):
    op = req.get("op")
    name = req.get("name")
    if op == "new":
        nm = tn.NetworkManager()
        nm.nickname = req["nick"]
        peers[name] = nm
        threading.Thread(target=pump, args=(name, nm), daemon=True).start()
        return True
    if op == "set_version":
        tn.VERSION = req["value"]
        return True
    nm = peers[name]
    if op == "call":
        return getattr(nm, req["method"])(*req.get("args", []))
    if op == "get":
        return {k: getattr(nm, k) for k in req["attrs"]}
    if op == "up":
        return bool(nm.mq is not None and nm.mq.is_connected())
    if op == "drop":
        return op_drop(nm, bool(req.get("reconnect", True)), int(req.get("delay_ms", 0)))
    raise ValueError("unknown op " + str(op))


def main():
    if sys.stdin.isatty():
        print(__doc__)
        return
    out({"hello": tn.VERSION, "mqtt_ok": tn.MQTT_OK})
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        req = json.loads(line)
        try:
            res = handle(req)
            out({"id": req.get("id"), "ok": True, "res": res})
        except Exception as e:  # noqa: BLE001
            out({"id": req.get("id"), "ok": False, "err": f"{type(e).__name__}: {e}"})


if __name__ == "__main__":
    main()
