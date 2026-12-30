"""A reference remote executor for @bunnery/jobs in Python, protocol
version 1 over the ``tcp`` binding: TLS (``tcp+tls://``), a Unix socket
(``unix://``) or loopback TCP (``tcp://``), on the standard library alone
(Python 3.10 or later).

    EXECUTOR_SECRET=change-me-to-a-long-random-secret python3 tcp_executor.py

It runs the same handlers, attempts and records as ``http_executor.py``,
which it imports: only the server differs. A connection is one session, in
binary frames (``bunjobs_protocol.encode_binary`` and ``open_binary``).

It never seals: AES-GCM is not in Python's standard library. So it serves
only channels that are confidential by themselves, TLS, a Unix socket or a
loopback connection, and closes a ``hello`` that asks for sealing, which a
worker sends over plain TCP to any other address. It does not resume a
dropped session either: its ``welcome`` says ``resumed: null``, and the
worker asks ``status`` on its next session, which the kept outcomes answer.
"""

from __future__ import annotations

import ipaddress
import os
import select
import signal
import socket
import ssl
import struct
import sys
import threading
from typing import Any

import bunjobs_protocol as protocol
import http_executor as core

# ── Configuration ───────────────────────────────────────────────────────

#: A Unix socket's path; set, it listens there instead of EXECUTOR_HOST and EXECUTOR_PORT.
UNIX = os.environ.get("EXECUTOR_UNIX", "")
#: A certificate and its key, PEM files; set, it serves TLS (``tcp+tls://``).
TLS_CERT = os.environ.get("EXECUTOR_TLS_CERT", "")
TLS_KEY = os.environ.get("EXECUTOR_TLS_KEY", "")

KEYS = [key.encode() for key in core.SECRETS]
#: The largest frame read: a whole message, its header and its tag.
MAX_FRAME_BYTES = core.MAX_BODY_BYTES + 48 + protocol.MAC_BYTES
#: How long a bare ``ack`` waits for a frame to carry it, as a ``hello`` may ask: 0 to 1000 ms.
ACK_DELAY_MS = 50
MAX_ACK_DELAY_MS = 1_000
#: The ``hello`` nonces seen, each held for the replay window.
NONCES = protocol.ReplayCache()
#: The sessions open, told when the executor drains.
SESSIONS: set[Session] = set()
SESSIONS_LOCK = threading.Lock()


def read_exact(conn: socket.socket, count: int) -> bytes:
    chunks = []
    while count > 0:
        chunk = conn.recv(min(count, 1 << 16))
        if not chunk:
            raise EOFError
        chunks.append(chunk)
        count -= len(chunk)
    return b"".join(chunks)


def loopback(conn: socket.socket) -> bool:
    """Whether the peer is this machine: the only plain TCP channel that needs no sealing."""
    try:
        peer = conn.getpeername()
    except OSError:
        return False
    if not isinstance(peer, tuple):
        return True  # A Unix socket.
    try:
        return ipaddress.ip_address(peer[0].split("%")[0]).is_loopback
    except ValueError:
        return False


class Closed(Exception):
    """The session ends, with the code its ``close`` carries."""

    def __init__(self, code: str | None) -> None:
        super().__init__(code)
        self.code = code


class Session:
    """One connection: the handshake, then messages both ways."""

    def __init__(self, conn: socket.socket) -> None:
        self.conn = conn
        self.lock = threading.Lock()
        self.key = KEYS[0]
        self.sid = ""
        self.pn = 0
        self.sent = 0
        self.received = 0
        self.acked = 0
        self.peer_pn = -1
        self.closed = False
        self.draining = False
        self.worker: dict[str, Any] | None = None
        self.running: dict[str, dict[str, Any]] = {}
        self.heartbeat_ms = core.HEARTBEAT_MS
        self.ack_delay_ms = ACK_DELAY_MS
        self.ack_timer: threading.Timer | None = None
        self.stop = threading.Event()

    # The wire.

    def send(self, message: dict[str, Any], sid: str | None = None) -> None:
        """Sends one message: numbered when sequenced, carrying what was received, MAC'd, behind its length."""
        json_text = protocol.dumps(message).decode()
        with self.lock:
            if self.closed:
                return
            sequenced = message["op"] not in protocol.UNSEQUENCED_OPS
            if sequenced:
                self.sent += 1
            frame = protocol.encode_binary(
                json_text,
                sid=sid or self.sid,
                direction="e",
                pn=self.pn,
                seq=self.sent if sequenced else 0,
                ack=self.received,
                key=self.key,
            )
            self.pn += 1
            self.acked = self.received
            try:
                self.conn.sendall(struct.pack(">I", len(frame)) + frame)
            except OSError:
                self.closed = True

    def refuse(self, code: str, nonce: Any, **extra: Any) -> bool:
        """Refuses a ``hello`` whose MAC verified: a ``close`` naming ``code`` in the ``welcome``'s place.

        It goes at seq 0 with HANDSHAKE, MAC'd with the ``hello``'s nonce under
        the key that verified it, since TCP carries no close reason. A ``hello``
        with no usable nonce gets none. Answers ``False``, the handshake's result.
        """
        if isinstance(nonce, str) and protocol.NONCE_PATTERN.fullmatch(nonce) is not None:
            json_text = protocol.dumps({"op": "close", "code": code, **extra, "at": protocol.now_ms()}).decode()
            with self.lock:
                frame = protocol.encode_binary(json_text, sid=nonce, direction="e", pn=self.pn, seq=0, ack=0, key=self.key)
                self.pn += 1
                try:
                    self.conn.sendall(struct.pack(">I", len(frame)) + frame)
                except OSError:
                    self.closed = True
        return False

    def read_frame(self) -> bytes:
        (length,) = struct.unpack(">I", read_exact(self.conn, 4))
        if length > MAX_FRAME_BYTES or length < 64:
            raise Closed(None)  # The protocol closes the connection: no frame can say why.
        return read_exact(self.conn, length)

    def schedule_ack(self) -> None:
        """A delivered frame is acknowledged by the next frame sent, or by a bare ``ack`` after the delay."""
        with self.lock:
            if self.ack_timer is not None:
                return
            self.ack_timer = threading.Timer(self.ack_delay_ms / 1000, self.ack_due)
            self.ack_timer.daemon = True
            self.ack_timer.start()

    def ack_due(self) -> None:
        with self.lock:
            self.ack_timer = None
            due = self.acked < self.received
        if due:
            self.send({"op": "ack"})

    def end(self, code: str | None) -> None:
        """Sends ``close`` when there is a session to send it on, then half-closes: what was sent still arrives."""
        if code is not None and self.sid:
            self.send({"op": "close", "code": code, "at": protocol.now_ms()})
        with self.lock:
            self.closed = True
        self.stop.set()
        try:
            self.conn.shutdown(socket.SHUT_WR)
        except OSError:
            pass

    # The handshake.

    def handshake(self) -> bool:
        """Answers a valid ``hello`` with ``welcome``; one that does not verify gets no answer: nothing is signed for a stranger."""
        if read_exact(self.conn, len(protocol.PREFACE)) != protocol.PREFACE:
            return False
        try:
            opened = protocol.open_binary(self.read_frame(), sid="-", direction="g", keys=KEYS, max_bytes=MAX_FRAME_BYTES)
        except protocol.FrameRefused:
            return False  # SIGNATURE_INVALID, or not a frame at all.
        # It verified: from here on, a refusal is signed with the key that did.
        self.key = KEYS[opened["key"]]
        hello = opened["message"]
        now = protocol.now_ms()
        t = hello.get("t")
        nonce = hello.get("nonce")
        if hello.get("op") != "hello" or hello.get("role") != "gateway" or not isinstance(nonce, str) or protocol.NONCE_PATTERN.fullmatch(nonce) is None:
            return self.refuse("VALIDATION", nonce)
        if not protocol.is_int(t, 0) or abs(now - t * 1000) > protocol.WINDOW_MS:
            return self.refuse("SIGNATURE_TIMESTAMP", nonce)
        if not NONCES.remember(nonce, t * 1000 + protocol.WINDOW_MS + 1, now):
            return self.refuse("REPLAYED", nonce)
        protocols = hello.get("protocols")
        if not isinstance(protocols, list) or 1 not in protocols:
            return self.refuse("UNSUPPORTED_PROTOCOL", nonce, supported=[1])
        if hello.get("seal") is True or not (TLS_CERT or loopback(self.conn)):
            return False  # A session that must be sealed, which this executor cannot.
        self.peer_pn = opened["pn"]
        self.worker = hello.get("worker") if isinstance(hello.get("worker"), dict) else None
        want = hello.get("want") if isinstance(hello.get("want"), dict) else {}
        asked = want.get("heartbeatMs", want.get("keepaliveMs"))
        if protocol.is_int(asked, 1):
            self.heartbeat_ms = max(self.heartbeat_ms, int(asked))
        if protocol.is_int(want.get("ackDelayMs"), 0):
            self.ack_delay_ms = min(int(want["ackDelayMs"]), MAX_ACK_DELAY_MS)
        own = protocol.b64url(os.urandom(16))
        timing: dict[str, Any] = {"heartbeatMs": self.heartbeat_ms}
        if protocol.is_int(want.get("keepaliveMs"), 1):
            timing = {"keepaliveMs": want["keepaliveMs"], **timing}
        stamp = protocol.now_ms()
        features = ["cancel", "health", "canary", "replay-protection", "idempotency", "fencing", "attempt-status", "session"]
        self.send(
            {
                "op": "welcome",
                "v": 1,
                "protocol": 1,
                "role": "executor",
                "nonce": own,
                "name": core.NAME,
                "runtime": f"python/{sys.version.split()[0]}",
                "sdk": core.SDK,
                "names": list(core.HANDLERS),
                "maxBatch": core.MAX_BATCH,
                "maxDurationMs": core.MAX_DURATION_MS,
                "maxMessageBytes": core.MAX_BODY_BYTES,
                "features": {name: "v1" for name in features},
                "timing": timing,
                "capacity": core.capacity(),
                "resumed": None,
                "now": stamp,
                "at": stamp,
            },
            sid=nonce,
        )
        self.sid = f"{nonce}.{own}"
        return True

    # The session.

    def heartbeats(self) -> None:
        while not self.stop.wait(self.heartbeat_ms / 1000):
            self.send({"op": "heartbeat", "running": list(self.running.values()), "capacity": core.capacity(), "at": protocol.now_ms()})

    def drain(self) -> None:
        """Tells the worker to send this session's next attempts elsewhere; what runs is still answered."""
        if not self.draining:
            self.draining = True
            self.send({"op": "close", "code": "DRAINING", "drain": True, "at": protocol.now_ms()})

    def invoke(self, envelope: dict[str, Any]) -> None:
        seen: set[str] = set()
        for index, job in enumerate(envelope["jobs"]):
            if job["id"] in seen:
                continue
            seen.add(job["id"])
            if self.draining or core.STATE["draining"] or index >= core.MAX_BATCH:
                code = "DRAINING" if self.draining or core.STATE["draining"] else "BUSY"
                self.send({**core.rejected(job, code, 0), "at": protocol.now_ms()})
                continue
            threading.Thread(target=self.one, args=(envelope, job), daemon=True).start()

    def one(self, envelope: dict[str, Any], job: dict[str, Any]) -> None:
        key = f"{job['id']}#{job['attempt']}"
        counter = {"pseq": 0, "streamed": False}
        session = self

        class Watch:
            def started(self, duplicate: bool) -> None:
                counter["streamed"] = True
                session.running[key] = {"job": job["id"], "attempt": job["attempt"], "since": protocol.now_ms()}
                message = {"op": "accepted", "job": job["id"], "attempt": job["attempt"], "fence": job["fence"]}
                if duplicate:
                    message["duplicate"] = True
                session.send({**message, "at": protocol.now_ms()})

            def event(self, event: dict[str, Any]) -> None:
                if event["kind"] == "progress":
                    counter["pseq"] += 1
                    session.send({"op": "progress", "job": job["id"], "attempt": job["attempt"], "pseq": counter["pseq"], "progress": event["value"], "at": protocol.now_ms()})
                else:
                    session.send({"op": "log", "job": job["id"], "attempt": job["attempt"], "level": "info", "message": event["line"], "at": event["at"]})

        try:
            outcome = core.run_job(envelope, job, Watch())
        finally:
            self.running.pop(key, None)
        if counter["streamed"]:
            # Lines already sent as frames are not sent twice.
            outcome = {name: value for name, value in outcome.items() if name != "logs"}
        self.send({**outcome, "at": protocol.now_ms()})

    def problem(self, code: str, detail: str) -> None:
        problem = protocol.problem_body(400, code, detail=detail)
        self.send({"op": "problem", "problem": problem, "fatal": False, "at": protocol.now_ms()})

    def dispatch(self, message: dict[str, Any]) -> None:
        op = message["op"]
        if op in ("invoke", "cancel", "status"):
            # A session's messages carry no envelope version, and an invoke may leave its worker to the hello.
            checked = {**message, "v": 1, "id": message.get("id", "session")}
            if op == "invoke" and "worker" not in message and self.worker is not None:
                checked["worker"] = self.worker
            issues = protocol.validate(checked)
            if issues:
                self.problem("VALIDATION", "The message does not match its op's schema")
                return
            message = checked
        if op == "invoke":
            self.invoke(message)
        elif op == "cancel":
            core.cancel_jobs(message["jobs"], message.get("reason"))
        elif op == "status":
            self.send({"op": "status-result", "jobs": [core.status_of(ref) for ref in message["jobs"]], "at": protocol.now_ms()})
        elif op == "ping":
            self.send({"op": "pong", "id": message.get("id"), "capacity": core.capacity(), "at": protocol.now_ms()})
        elif op == "health":
            current = core.capacity()
            ok = current["accepting"] and not self.draining
            self.send({"op": "health-result", "id": message.get("id"), "ok": ok, "capacity": current, "checks": [], "at": protocol.now_ms()})
        elif op == "close":
            raise Closed(None)
        elif op in ("ack", "problem"):
            pass
        else:
            self.problem("UNSUPPORTED_OP", f'An executor does not take "{op}"')

    def serve(self) -> None:
        self.conn.sendall(protocol.PREFACE)
        if not self.handshake():
            self.end(None)
            return
        with SESSIONS_LOCK:
            SESSIONS.add(self)
        threading.Thread(target=self.heartbeats, daemon=True).start()
        if core.STATE["draining"]:
            self.drain()
        try:
            while True:
                try:
                    opened = protocol.open_binary(self.read_frame(), sid=self.sid, direction="g", keys=[self.key], max_bytes=MAX_FRAME_BYTES)
                except protocol.FrameRefused as refused:
                    raise Closed("SIGNATURE_INVALID" if refused.reason == "mac" else "VALIDATION") from None
                if opened["pn"] <= self.peer_pn:
                    raise Closed("VALIDATION")  # A frame sent again by someone else: a stream never reorders.
                self.peer_pn = opened["pn"]
                if opened["ack"] > self.sent:
                    raise Closed("VALIDATION")  # An acknowledgement of a frame never sent.
                seq = opened["seq"]
                if seq != 0:
                    if seq <= self.received:
                        continue  # A duplicate.
                    if seq != self.received + 1:
                        raise Closed("SEQUENCE_GAP")
                    self.received = seq
                    self.schedule_ack()
                self.dispatch(opened["message"])
        except Closed as closed:
            self.end(closed.code)
        except (EOFError, OSError):
            self.end(None)
        finally:
            with SESSIONS_LOCK:
                SESSIONS.discard(self)


def handle(conn: socket.socket, context: ssl.SSLContext | None) -> None:
    try:
        if conn.family != socket.AF_UNIX:
            # Small frames go out at once, and a dead peer is noticed even on a quiet session.
            conn.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
            conn.setsockopt(socket.SOL_SOCKET, socket.SO_KEEPALIVE, 1)
        if context is not None:
            # In the connection's thread, so a slow handshake holds no one up.
            conn = context.wrap_socket(conn, server_side=True)
        Session(conn).serve()
    except (Closed, EOFError, OSError, ValueError):
        # The connection is closed below: a refusal over tcp says nothing more.
        pass
    finally:
        try:
            conn.close()
        except OSError:
            pass


def serve() -> None:
    if not core.SECRETS:
        raise SystemExit("EXECUTOR_SECRET is required: the secret shared with the workers")
    if any(len(key) < 32 for key in KEYS):
        raise SystemExit("EXECUTOR_SECRET: each key must be at least 32 bytes")
    if bool(TLS_CERT) != bool(TLS_KEY):
        raise SystemExit("EXECUTOR_TLS_CERT and EXECUTOR_TLS_KEY are set together")
    if UNIX:
        listener = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        listener.bind(UNIX)
        url = "unix://" + UNIX
    else:
        family = socket.AF_INET6 if ":" in core.HOST else socket.AF_INET
        listener = socket.socket(family, socket.SOCK_STREAM)
        listener.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        listener.bind((core.HOST, core.PORT))
        host = f"[{core.HOST}]" if ":" in core.HOST else core.HOST
        url = f"{'tcp+tls' if TLS_CERT else 'tcp'}://{host}:{listener.getsockname()[1]}"
    listener.listen(64)
    context = None
    if TLS_CERT:
        context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        context.load_cert_chain(TLS_CERT, TLS_KEY)
        context.set_alpn_protocols([protocol.ALPN])
    stopping = threading.Event()

    def drain(*_: Any) -> None:
        core.STATE["draining"] = True
        with SESSIONS_LOCK:
            sessions = list(SESSIONS)
        for session in sessions:
            session.drain()
        done = threading.Event()

        def check() -> None:
            if core.STATE["in_flight"] == 0:
                done.set()

        core.ON_RELEASE.append(check)
        check()

        def stop() -> None:
            done.wait(core.DRAIN_GRACE_MS / 1000)
            # The last outcomes are sent from their attempts' threads: a moment to write them.
            threading.Event().wait(0.1)
            with SESSIONS_LOCK:
                sessions = list(SESSIONS)
            for session in sessions:
                session.end("DRAINING")
            stopping.set()
            try:
                waker.send(b"\0")
            except OSError:
                pass
            try:
                listener.shutdown(socket.SHUT_RDWR)
            except OSError:
                pass
            listener.close()

        threading.Thread(target=stop, daemon=True).start()

    # The kernel may hand SIGTERM to any thread, and Python runs the handler
    # only on this one, which would sit in accept() until the next
    # connection: the signal's wakeup byte ends the wait wherever it landed.
    wake, waker = socket.socketpair()
    wake.setblocking(False)
    waker.setblocking(False)
    signal.set_wakeup_fd(waker.fileno(), warn_on_full_buffer=False)
    signal.signal(signal.SIGTERM, drain)
    core.report({"listening": url, "pid": os.getpid()})
    while not stopping.is_set():
        try:
            ready, _, _ = select.select([listener, wake], [], [])
        except (OSError, ValueError):
            break
        if wake in ready:
            try:
                wake.recv(64)
            except BlockingIOError:
                pass
            continue
        try:
            conn, _ = listener.accept()
        except OSError:
            break
        threading.Thread(target=handle, args=(conn, context), daemon=True).start()
    if UNIX:
        try:
            os.unlink(UNIX)
        except OSError:
            pass


if __name__ == "__main__":
    if "--self-test" in sys.argv:
        core.self_test()
    else:
        serve()
