#!/usr/bin/env python3
"""A bun-jobs remote executor over the `tcp` binding, in Python's standard
library alone: TLS (`tcp+tls://`), a Unix socket (`unix://`) or loopback TCP.

A test fixture. It is here so the suite can hold @bunnery/jobs' `tcp`
binding to an implementation that shares no code with it. The reference
executors in other languages (the top-level `executors/` folder) will fold
this one into `executors/python` later; until then this file is the only
Python TCP executor, and nothing ships it.

What it speaks: the 8-byte preface `BJRP/1\\r\\n` each way, then frames,
each a 4-byte big-endian length and one binary frame (a 48-byte header,
the JSON payload, a 32-byte HMAC-SHA256 tag). It never seals: AES-GCM is
not in the standard library. So it refuses a `hello` that asks for sealing
(`"seal": true`, which a worker sends over plain TCP to a non-loopback
address) by closing the connection, and serves only channels that are
confidential by themselves.

Usage:

    BUN_JOBS_SECRET=... python3 -I python_tcp_executor.py --tcp 127.0.0.1:0
    BUN_JOBS_SECRET=... python3 -I python_tcp_executor.py --unix /run/executor.sock
    BUN_JOBS_SECRET=... python3 -I python_tcp_executor.py --tcp 127.0.0.1:0 \\
        --cert cert.pem --key key.pem

`BUN_JOBS_SECRET` may hold a rotation list, comma-separated: the key that
verified a session's `hello` signs everything after it. The first line on
stdout is `LISTENING <url>`.

The handlers: `echo` returns the job's data; `progress` reports 25, 50, 75
and returns `"done"`; `fail` fails with the job's `data.message`; `sleep`
waits `data.ms` milliseconds and returns `"slept"`.
"""

import base64
import hashlib
import hmac
import json
import os
import socket
import ssl
import struct
import sys
import threading
import time

PREFACE = b"BJRP/1\r\n"
ALPN = "bun-jobs/1"
HEADER = struct.Struct(">2sBBQQQQQHH")  # 48 bytes, big-endian
MAC_BYTES = 32
FLAG_SEQUENCED = 0x01
FLAG_SEALED = 0x02
FLAG_HANDSHAKE = 0x04
KNOWN_FLAGS = 0x0F
MAX_FRAME_BYTES = 16 * 1024 * 1024
UNSEQUENCED = {"hello", "welcome", "ack"}
HEARTBEAT_MS = 2_000
REPLAY_WINDOW_S = 300

KEYS = [k.encode("utf-8") for k in os.environ["BUN_JOBS_SECRET"].split(",") if k]
SEEN_NONCES = {}
SEEN_LOCK = threading.Lock()


def now_ms():
    return int(time.time() * 1000)


def b64url(raw):
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")


def mac(key, sid, direction, header, payload):
    message = b"BJ1b\n" + sid.encode() + b"\n" + direction.encode() + b"\n"
    return hmac.new(key, message + header + payload, hashlib.sha256).digest()


def read_exact(conn, count):
    chunks = []
    while count > 0:
        chunk = conn.recv(min(count, 1 << 16))
        if not chunk:
            raise EOFError
        chunks.append(chunk)
        count -= len(chunk)
    return b"".join(chunks)


class Session:
    """One connection: the handshake, then messages both ways."""

    def __init__(self, conn):
        self.conn = conn
        self.lock = threading.Lock()
        self.key = KEYS[0]
        self.sid = None
        self.pn = 0
        self.seq = 0
        self.received = 0
        self.peer_pn = -1
        self.running = {}
        self.closed = False

    # --- the wire -------------------------------------------------------

    def send(self, message, sid=None):
        """Sends one message: numbered, MAC'd, behind its length."""
        payload = json.dumps(message, separators=(",", ":")).encode("utf-8")
        with self.lock:
            if self.closed:
                return
            op = message["op"]
            if op in UNSEQUENCED:
                seq = 0
                flags = FLAG_HANDSHAKE if op in ("hello", "welcome") else 0
            else:
                self.seq += 1
                seq = self.seq
                flags = FLAG_SEQUENCED
            header = HEADER.pack(b"BJ", 1, flags, 0, self.pn, seq, self.received, 0, 0, 1)
            self.pn += 1
            tag = mac(self.key, sid or self.sid, "e", header, payload)
            frame = header + payload + tag
            try:
                self.conn.sendall(struct.pack(">I", len(frame)) + frame)
            except OSError:
                self.closed = True

    def read_frame(self):
        (length,) = struct.unpack(">I", read_exact(self.conn, 4))
        if length > MAX_FRAME_BYTES or length < 48 + MAC_BYTES:
            raise ValueError("frame length")
        return read_exact(self.conn, length)

    def open_frame(self, frame, sid, keys):
        """The header, the message and the key index, or None when it does not verify."""
        header, payload, tag = frame[:48], frame[48:-MAC_BYTES], frame[-MAC_BYTES:]
        magic, version, flags, _conn, pn, seq, ack, _sack, frag_index, frag_count = HEADER.unpack(header)
        if magic != b"BJ" or version != 1 or flags & ~KNOWN_FLAGS or flags & FLAG_SEALED:
            return None
        if frag_index != 0 or frag_count != 1:
            return None
        for index, key in enumerate(keys):
            if hmac.compare_digest(mac(key, sid, "g", header, payload), tag):
                try:
                    message = json.loads(payload.decode("utf-8"))
                except (UnicodeDecodeError, ValueError):
                    return None
                return {"pn": pn, "seq": seq, "ack": ack, "message": message, "key": index}
        return None

    def close(self, code=None):
        if code is not None and self.sid is not None:
            self.send({"op": "close", "code": code, "at": now_ms()})
        with self.lock:
            self.closed = True
        try:
            # Half-close: what was sent arrives, then the worker sees EOF.
            self.conn.shutdown(socket.SHUT_WR)
        except OSError:
            pass

    # --- the protocol ---------------------------------------------------

    def capacity(self):
        return {"inFlight": len(self.running), "max": 8, "accepting": True}

    def handshake(self):
        if read_exact(self.conn, len(PREFACE)) != PREFACE:
            return False
        opened = self.open_frame(self.read_frame(), "-", KEYS)
        if opened is None:
            return False  # SIGNATURE_INVALID: the connection closes.
        hello = opened["message"]
        if hello.get("op") != "hello" or opened["seq"] != 0:
            return False
        if abs(time.time() - hello.get("t", 0)) > REPLAY_WINDOW_S:
            return False  # SIGNATURE_TIMESTAMP
        nonce = hello.get("nonce")
        with SEEN_LOCK:
            cutoff = time.time() - REPLAY_WINDOW_S
            for seen, at in list(SEEN_NONCES.items()):
                if at < cutoff:
                    del SEEN_NONCES[seen]
            if nonce in SEEN_NONCES:
                return False  # REPLAYED
            SEEN_NONCES[nonce] = time.time()
        if 1 not in hello.get("protocols", []):
            return False  # UNSUPPORTED_PROTOCOL
        if hello.get("seal") is True:
            return False  # This executor cannot seal.
        self.peer_pn = opened["pn"]
        # Everything from the welcome on uses the key that verified the hello.
        self.key = KEYS[opened["key"]]
        own = b64url(os.urandom(16))
        stamp = now_ms()
        self.send(
            {
                "op": "welcome",
                "v": 1,
                "protocol": 1,
                "role": "executor",
                "nonce": own,
                "name": "python-tcp",
                "runtime": "python",
                "names": ["echo", "progress", "fail", "sleep"],
                "maxBatch": 4,
                "maxDurationMs": 60_000,
                "maxMessageBytes": MAX_FRAME_BYTES,
                "timing": {"heartbeatMs": HEARTBEAT_MS},
                "capacity": self.capacity(),
                "resumed": None,
                "now": stamp,
                "at": stamp,
            },
            sid=nonce,
        )
        self.sid = nonce + "." + own
        return True

    def heartbeats(self):
        while not self.closed:
            time.sleep(HEARTBEAT_MS / 1000)
            self.send(
                {
                    "op": "heartbeat",
                    "running": list(self.running.values()),
                    "capacity": self.capacity(),
                    "at": now_ms(),
                }
            )

    def run(self, job):
        key = (job["id"], job["attempt"])
        started = now_ms()
        self.running[key] = {"job": job["id"], "attempt": job["attempt"], "since": started}
        self.send({"op": "accepted", "job": job["id"], "attempt": job["attempt"], "fence": job["fence"], "at": now_ms()})
        base = {"job": job["id"], "attempt": job["attempt"], "fence": job["fence"]}
        try:
            name, data = job["name"], job.get("data")
            if name == "echo":
                result = data
            elif name == "progress":
                for pseq, value in enumerate((25, 50, 75), start=1):
                    self.send({"op": "progress", "job": job["id"], "attempt": job["attempt"], "pseq": pseq, "progress": value, "at": now_ms()})
                result = "done"
            elif name == "sleep":
                time.sleep(data["ms"] / 1000)
                result = "slept"
            elif name == "fail":
                raise RuntimeError(data["message"])
            else:
                self.send({**base, "op": "fail", "status": "handler-not-found", "error": {"name": "HandlerNotFoundError", "message": name}, "at": now_ms()})
                return
            self.send({**base, "op": "result", "status": "completed", "result": result, "durationMs": now_ms() - started, "at": now_ms()})
        except Exception as error:  # A handler's failure is the job's outcome.
            self.send({**base, "op": "fail", "status": "failed", "error": {"name": type(error).__name__, "message": str(error)}, "durationMs": now_ms() - started, "at": now_ms()})
        finally:
            self.running.pop(key, None)

    def serve(self):
        self.conn.sendall(PREFACE)
        if not self.handshake():
            self.close()
            return
        threading.Thread(target=self.heartbeats, daemon=True).start()
        while True:
            opened = self.open_frame(self.read_frame(), self.sid, [self.key])
            if opened is None:
                self.close("SIGNATURE_INVALID")
                return
            if opened["pn"] <= self.peer_pn:
                self.close("VALIDATION")  # A frame sent again.
                return
            self.peer_pn = opened["pn"]
            message, seq = opened["message"], opened["seq"]
            op = message.get("op")
            if (seq == 0) != (op in UNSEQUENCED):
                self.close("VALIDATION")
                return
            if seq != 0:
                if seq <= self.received:
                    continue  # A duplicate.
                if seq != self.received + 1:
                    self.close("SEQUENCE_GAP")
                    return
                self.received = seq
            if op == "invoke":
                for job in message["jobs"]:
                    threading.Thread(target=self.run, args=(job,), daemon=True).start()
            elif op == "ping":
                self.send({"op": "pong", "id": message["id"], "capacity": self.capacity(), "at": now_ms()})
            elif op == "health":
                self.send({"op": "health-result", "id": message["id"], "ok": True, "capacity": self.capacity(), "at": now_ms()})
            elif op == "status":
                jobs = [
                    {"queue": ref["queue"], "job": ref["job"], "attempt": ref["attempt"], "state": "running" if (ref["job"], ref["attempt"]) in self.running else "unknown"}
                    for ref in message["jobs"]
                ]
                self.send({"op": "status-result", "jobs": jobs, "at": now_ms()})
            elif op == "close":
                self.close()
                return
            elif op == "ack":
                pass
            else:
                problem = {"type": "about:blank", "title": "Unsupported op", "status": 400, "code": "UNSUPPORTED_OP", "detail": str(op)}
                self.send({"op": "problem", "problem": problem, "fatal": False, "at": now_ms()})


def handle(conn, context):
    try:
        if context is not None:
            # In the connection's thread, so a slow handshake holds no one up.
            conn = context.wrap_socket(conn, server_side=True)
        session = Session(conn)
        session.serve()
    except (EOFError, OSError, ValueError, KeyError, TypeError):
        pass
    finally:
        try:
            conn.close()
        except OSError:
            pass


def main(argv):
    args = dict(zip(argv[::2], argv[1::2]))
    if "--unix" in args:
        path = args["--unix"]
        listener = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        listener.bind(path)
        url = "unix://" + path
    else:
        host, _, port = args["--tcp"].rpartition(":")
        listener = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        listener.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        listener.bind((host, int(port)))
        url = "%s://%s:%d" % ("tcp+tls" if "--cert" in args else "tcp", host, listener.getsockname()[1])
    listener.listen(16)
    context = None
    if "--cert" in args:
        context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        context.load_cert_chain(args["--cert"], args["--key"])
        context.set_alpn_protocols([ALPN])
    print("LISTENING " + url, flush=True)
    while True:
        conn, _ = listener.accept()
        threading.Thread(target=handle, args=(conn, context), daemon=True).start()


if __name__ == "__main__":
    main(sys.argv[1:])
