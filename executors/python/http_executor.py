"""A reference remote executor for @bunnery/jobs in Python, protocol
version 1 over HTTP (``http`` and ``http-stream``), on the standard library
alone (Python 3.10 or later).

    EXECUTOR_SECRET=change-me-to-a-long-random-secret python3 http_executor.py

Read it top to bottom: configuration and handlers, the store, attempts,
streams, then the HTTP server. ``bunjobs_protocol.py`` holds what does not
depend on HTTP: the signature, the frame and the schemas.
"""

from __future__ import annotations

import json
import math
import os
import re
import signal
import socket
import sys
import threading
import traceback
from concurrent.futures import Future
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any, Callable
from urllib.parse import parse_qs, urlsplit

import bunjobs_protocol as protocol

# ── Configuration ───────────────────────────────────────────────────────


def integer(name: str, fallback: int, minimum: int, maximum: int) -> int:
    """One whole-number environment variable, or its default."""
    raw = os.environ.get(name, "")
    if raw == "":
        return fallback
    if not raw.isdigit() or not minimum <= int(raw) <= maximum:
        raise SystemExit(f"{name} must be a whole number from {minimum} to {maximum}")
    return int(raw)


SECRETS = [key for key in os.environ.get("EXECUTOR_SECRET", "").split(",") if key]
NAME = os.environ.get("EXECUTOR_NAME", "python")
HOST = os.environ.get("EXECUTOR_HOST", "127.0.0.1")
PORT = integer("EXECUTOR_PORT", 0, 0, 65_535)
MOUNT = os.environ.get("EXECUTOR_PATH", "/bun-jobs").rstrip("/")
HEARTBEAT_MS = integer("EXECUTOR_HEARTBEAT_MS", 5_000, 1_000, 60_000)
MAX_CONCURRENCY = integer("EXECUTOR_MAX_CONCURRENCY", 64, 1, 100_000)
MAX_BATCH = integer("EXECUTOR_MAX_BATCH", 1, 1, 1_000)
MAX_DURATION_MS = integer("EXECUTOR_MAX_DURATION_MS", 300_000, 1, 86_400_000)
MAX_BODY_BYTES = integer("EXECUTOR_MAX_BODY_BYTES", 1_048_576, 1_024, 1_073_741_824)
DRAIN_GRACE_MS = integer("EXECUTOR_DRAIN_GRACE_MS", 30_000, 0, 3_600_000)

SDK = "bunnery-reference-python/1"
IDEMPOTENCY_TTL_MS = 600_000
RETRY_AFTER_MS = 1_000
STREAM_HEARTBEAT_CAP_MS = 8_000
RUNNING_GRACE_MS = 30_000
STREAM_LINGER_MS = 60_000
STREAM_RETAINED_BYTES = 1_048_576
CANARY = "bun-jobs:canary"


class UnrecoverableJobError(Exception):
    """Raised by a handler to fail its job for good: never retried."""


class JobTimeoutError(Exception):
    """An attempt that ran out of time."""


class AbortError(Exception):
    """An attempt the gateway cancelled."""


class Signal:
    """An attempt's cancellation: ``aborted`` once cancelled or out of time, with its ``reason``."""

    def __init__(self) -> None:
        self._event = threading.Event()
        self._lock = threading.Lock()
        self._listeners: list[Callable[[], None]] = []
        self.reason: BaseException | None = None

    @property
    def aborted(self) -> bool:
        return self._event.is_set()

    def wait(self, seconds: float) -> bool:
        """Sleeps up to ``seconds``; ``True`` when aborted meanwhile (then raise ``reason``)."""
        return self._event.wait(seconds)

    def abort(self, reason: BaseException) -> None:
        with self._lock:
            if self._event.is_set():
                return
            self.reason = reason
            self._event.set()
            listeners, self._listeners = self._listeners, []
        for listener in listeners:
            listener()

    def on_abort(self, listener: Callable[[], None]) -> None:
        with self._lock:
            if not self._event.is_set():
                self._listeners.append(listener)
                return
        listener()


class Job:
    """What a handler is given: ``id``, ``name``, ``data``, ``attempt``, ``log()`` and ``progress()``."""

    def __init__(self, job: dict[str, Any], on_log: Callable[[str], None], on_progress: Callable[[Any], None]) -> None:
        self.id: str = job["id"]
        self.name: str = job["name"]
        self.data: Any = job.get("data")
        self.attempt: int = job["attempt"]
        self.log = on_log
        self.progress = on_progress


def slow(job: Job, cancel: Signal) -> Any:
    data = job.data or {}
    ms = data.get("ms", 60_000)
    every = data.get("everyMs")
    end = protocol.now_ms() + ms
    step = 0
    while protocol.now_ms() < end:
        wait = min(every if every is not None else ms, max(0, end - protocol.now_ms()))
        if cancel.wait(wait / 1000):
            raise cancel.reason or AbortError("cancelled")
        if every is not None and protocol.now_ms() < end:
            step += 1
            job.progress(step)
    return {"slept": ms}


def fail(job: Job, cancel: Signal) -> Any:
    raise Exception((job.data or {}).get("message", "failed"))


def fatal(job: Job, cancel: Signal) -> Any:
    raise UnrecoverableJobError("this job cannot succeed")


def progress(job: Job, cancel: Signal) -> Any:
    job.progress(50)
    job.log("half way")
    return {"done": True}


#: The handlers, by job name: each takes the job and its cancellation signal,
#: and returns the result (any JSON) or raises. Replace them with your own.
HANDLERS: dict[str, Callable[[Job, Signal], Any]] = {
    "echo": lambda job, cancel: job.data,
    "progress": progress,
    "fail": fail,
    "fatal": fatal,
    "slow": slow,
}

# ── State: the store, the attempts and the streams ──────────────────────

#: One lock for the decisions that must not interleave: slots, fences, records.
LOCK = threading.RLock()
STORE: dict[str, tuple[Any, int]] = {}
REPLAY = protocol.ReplayCache()
CONTROLLERS: dict[str, Signal] = {}
IN_PROGRESS: dict[str, Future] = {}
WATCHERS: dict[str, set] = {}
STREAMS: dict[str, StreamLog] = {}
STATE = {"in_flight": 0, "draining": False, "open": 0}
#: Called when a slot or a request finishes, for the drain.
ON_RELEASE: list[Callable[[], None]] = []
OUT = threading.Lock()


def report(line: dict[str, Any]) -> None:
    """One JSON line on standard output, for the harness."""
    with OUT:
        sys.stdout.write(json.dumps(line, separators=(",", ":")) + "\n")
        sys.stdout.flush()


def store_get(key: str, now: int | None = None) -> Any:
    entry = STORE.get(key)
    if entry is None or entry[1] <= (protocol.now_ms() if now is None else now):
        STORE.pop(key, None)
        return None
    return entry[0]


def store_set(key: str, value: Any, expires_at: int) -> None:
    STORE[key] = (value, expires_at)


def attempt_id(ns: str, queue: str, job: str, attempt: int) -> str:
    return json.dumps([ns, queue, job, attempt], separators=(",", ":"), ensure_ascii=False)


def fence_at(fence: str) -> int:
    return int(fence[fence.rfind(":") + 1 :])


def compare_fences(a: str, b: str) -> int | None:
    """Negative when ``a`` is the older claim; ``None`` when two claims at one instant cannot be ordered."""
    if a == b:
        return 0
    left, right = fence_at(a), fence_at(b)
    return None if left == right else left - right


def capacity() -> dict[str, Any]:
    return {
        "inFlight": STATE["in_flight"],
        "max": MAX_CONCURRENCY,
        "accepting": not STATE["draining"] and STATE["in_flight"] < MAX_CONCURRENCY,
    }


def rejected(job: dict[str, Any], code: str, retry_after: int | None = None) -> dict[str, Any]:
    out = {"op": "rejected", "job": job["id"], "attempt": job["attempt"], "fence": job["fence"], "code": code}
    if retry_after is not None:
        out["retryAfterMs"] = retry_after
    return out


def serialize_error(error: BaseException) -> dict[str, Any]:
    name = type(error).__name__
    return {
        # A plain exception is an Error, as the other languages name it.
        "name": "Error" if name == "Exception" else name,
        "message": str(error),
        "stack": "".join(traceback.format_exception(error)).rstrip(),
    }


def budget_of(envelope: dict[str, Any], job: dict[str, Any]) -> int:
    """The least of the executor's limit, the job's timeout, and the gateway's deadline less its own now."""
    budget = MAX_DURATION_MS
    timeout = job.get("timeoutMs")
    if timeout is not None and 0 < timeout < budget:
        budget = int(timeout)
    return max(0, min(budget, int(envelope["deadlineAt"] - envelope["now"])))


def release_slot() -> Callable[[], None]:
    released = [False]

    def release() -> None:
        with LOCK:
            if released[0]:
                return
            released[0] = True
            STATE["in_flight"] -= 1
        for listener in ON_RELEASE:
            listener()

    return release


def execute(envelope: dict[str, Any], job: dict[str, Any], handler: Callable, release: Callable[[], None]) -> dict[str, Any]:
    """Runs one attempt in a reserved slot; answers at the first of its return, its time, or a cancel."""
    ref = attempt_id(envelope["namespace"], envelope["queue"], job["id"], job["attempt"])
    cancel = Signal()
    with LOCK:
        CONTROLLERS[ref] = cancel
        heard = WATCHERS.setdefault(ref, set())
    for watch in list(heard):
        watch.started(False)
    started = protocol.now_ms()
    logs: list[dict[str, Any]] = []
    state: dict[str, Any] = {"over": False}
    report({"ran": job["name"], "job": job["id"], "attempt": job["attempt"], "at": started})

    def on_log(line: str) -> None:
        if not state["over"]:
            entry = {"at": protocol.now_ms(), "line": str(line)}
            logs.append(entry)
            for watch in list(heard):
                watch.event({"kind": "log", **entry})

    def on_progress(value: Any) -> None:
        if not state["over"]:
            state["progress"] = value
            for watch in list(heard):
                watch.event({"kind": "progress", "value": value})

    def base() -> dict[str, Any]:
        out = {"job": job["id"], "attempt": job["attempt"], "fence": job["fence"], "durationMs": protocol.now_ms() - started}
        if "progress" in state:
            out["progress"] = state["progress"]
        if logs:
            out["logs"] = list(logs)
        return out

    def failure(error: BaseException) -> dict[str, Any]:
        fatal = type(error).__name__ == "UnrecoverableJobError"
        return {"op": "fail", **base(), "status": "failed-fatal" if fatal else "failed", "error": serialize_error(error)}

    settled: Future = Future()

    def settle(outcome: dict[str, Any]) -> None:
        with LOCK:
            if settled.done():
                return
            state["over"] = True
            settled.set_result(outcome)

    ms = budget_of(envelope, job)
    if ms <= 0:
        cancel.abort(JobTimeoutError("Timed out after 0ms"))
    cancel.on_abort(lambda: settle(failure(cancel.reason)))
    timer = threading.Timer(ms / 1000, lambda: cancel.abort(JobTimeoutError(f"Timed out after {ms}ms")))
    timer.daemon = True
    timer.start()

    def run() -> None:
        try:
            if cancel.aborted:
                return
            result = handler(Job(job, on_log, on_progress), cancel)
            out = {"op": "result", **base(), "status": "completed"}
            if result is not None:
                out["result"] = protocol.loads(protocol.dumps(result))
            settle(out)
        except BaseException as error:  # noqa: BLE001 - a handler's failure is the job's
            settle(failure(error))
        finally:
            release()
            with LOCK:
                if CONTROLLERS.get(ref) is cancel:
                    del CONTROLLERS[ref]

    threading.Thread(target=run, daemon=True).start()
    outcome = settled.result()
    timer.cancel()
    with LOCK:
        if WATCHERS.get(ref) is heard:
            del WATCHERS[ref]
    return outcome


def canary(job: Job, cancel: Signal) -> Any:
    """The protocol's canary: ``steps`` progress values ``stepMs`` apart, one log line, its nonce back."""
    data = job.data if isinstance(job.data, dict) else {}

    def bounded(value: Any, fallback: int, maximum: int) -> int | None:
        if value is None:
            return fallback
        return int(value) if protocol.is_int(value, 0) and value <= maximum else None

    steps = bounded(data.get("steps"), 3, 10)
    step_ms = bounded(data.get("stepMs"), 100, 1_000)
    nonce = data.get("nonce")
    if not isinstance(job.data, dict) or not isinstance(nonce, str) or len(nonce) > 128 or steps is None or step_ms is None:
        raise UnrecoverableJobError("A canary's data is { nonce: string (≤ 128), steps?: 0–10, stepMs?: 0–1000 }")
    for step in range(1, steps + 1):
        cancel.wait(step_ms / 1000)
        # Half rounds up, as JavaScript's Math.round does (Python's round() rounds half to even).
        job.progress(math.floor(step / steps * 100 + 0.5))
    job.log(f"canary {nonce}")
    return {"nonce": nonce, "checks": []}


def run_job(envelope: dict[str, Any], job: dict[str, Any], watch: Any = None) -> dict[str, Any]:
    """One job of an invoke: refused, joined, answered from memory, or run."""
    is_canary = job["name"] == CANARY
    handler = None if envelope.get("kind") == "run" else canary if is_canary else HANDLERS.get(job["name"])
    if handler is None:
        what = f'run handler for runner "{job["name"]}"' if envelope.get("kind") == "run" else f'handler for "{job["name"]}"'
        return {
            "op": "fail",
            "job": job["id"],
            "attempt": job["attempt"],
            "fence": job["fence"],
            "status": "handler-not-found",
            "error": {"name": "HandlerNotFoundError", "message": f"No {what} on this executor"},
        }
    ref = attempt_id(envelope["namespace"], envelope["queue"], job["id"], job["attempt"])
    key = job["idempotencyKey"]
    with LOCK:
        joined = None if is_canary else IN_PROGRESS.get(key)
        if joined is not None:
            heard = WATCHERS.get(ref) if watch is not None else None
            if heard is not None:
                heard.add(watch)
        elif STATE["draining"]:
            return rejected(job, "DRAINING", 0)
        elif STATE["in_flight"] >= MAX_CONCURRENCY:
            return rejected(job, "BUSY", RETRY_AFTER_MS)
        else:
            STATE["in_flight"] += 1
            pending: Future = Future()
            if not is_canary:
                IN_PROGRESS[key] = pending
    if joined is not None:
        # A redelivery of an attempt in progress here joins it, holding no slot.
        if watch is not None:
            watch.started(True)
        try:
            return {**joined.result(), "job": job["id"], "attempt": job["attempt"]}
        finally:
            if heard is not None:
                heard.discard(watch)
    release = release_slot()
    try:
        outcome = _run_reserved(envelope, job, handler, release, watch, ref, is_canary)
        pending.set_result(outcome)
        return outcome
    except BaseException as error:
        pending.set_exception(error)
        raise
    finally:
        with LOCK:
            if IN_PROGRESS.get(key) is pending:
                del IN_PROGRESS[key]


def _run_reserved(envelope, job, handler, release, watch, ref, is_canary) -> dict[str, Any]:
    def subscribe() -> None:
        if watch is not None:
            with LOCK:
                WATCHERS.setdefault(ref, set()).add(watch)

    # The canary writes nothing durable, so it is neither fenced nor remembered.
    if is_canary:
        subscribe()
        return execute(envelope, job, handler, release)
    now = protocol.now_ms()
    fence_key = "f:" + json.dumps([envelope["namespace"], envelope["queue"], job["id"]], separators=(",", ":"), ensure_ascii=False)
    attempt_key = f"a:{job['idempotencyKey']}"
    with LOCK:
        stored = store_get(fence_key, now)
        order = None if stored is None else compare_fences(job["fence"], stored)
        if order is not None and order < 0:
            release()
            return rejected(job, "STALE_FENCE")
        # Two claims at one instant cannot be ordered: let through, never stored.
        if stored is None or order is not None:
            store_set(fence_key, job["fence"], now + IDEMPOTENCY_TTL_MS)
        before = store_get(attempt_key, now)
        if before is not None and before["kind"] == "done":
            release()
            return {**before["outcome"], "job": job["id"], "attempt": job["attempt"]}
        running_until = now + budget_of(envelope, job) + RUNNING_GRACE_MS
        store_set(attempt_key, {"kind": "running"}, running_until)
        store_set(f"s:{ref}", job["idempotencyKey"], max(running_until, now + IDEMPOTENCY_TTL_MS))
    subscribe()
    outcome = execute(envelope, job, handler, release)
    at = protocol.now_ms()
    retained = {key: value for key, value in outcome.items() if key not in ("job", "attempt")}
    with LOCK:
        store_set(attempt_key, {"kind": "done", "outcome": retained}, at + IDEMPOTENCY_TTL_MS)
        store_set(f"s:{ref}", job["idempotencyKey"], at + IDEMPOTENCY_TTL_MS)
    return outcome


def status_of(ref: dict[str, Any]) -> dict[str, Any]:
    out = {"queue": {"ns": ref["queue"]["ns"], "queue": ref["queue"]["queue"]}, "job": ref["job"], "attempt": ref["attempt"]}
    key = attempt_id(ref["queue"]["ns"], ref["queue"]["queue"], ref["job"], ref["attempt"])
    with LOCK:
        alias = store_get(f"s:{key}")
        record = None if alias is None else store_get(f"a:{alias}")
        running = key in CONTROLLERS
    if record is not None and record["kind"] == "done":
        return {**out, "state": "done", "outcome": record["outcome"]}
    if (record is not None and record["kind"] == "running") or running:
        return {**out, "state": "running"}
    return {**out, "state": "unknown"}


def cancel_jobs(refs: list[dict[str, Any]], reason: str | None) -> list[dict[str, Any]]:
    out = []
    for ref in refs:
        with LOCK:
            cancel = CONTROLLERS.get(attempt_id(ref["queue"]["ns"], ref["queue"]["queue"], ref["job"], ref["attempt"]))
        cancelled = cancel is not None and not cancel.aborted
        if cancelled:
            cancel.abort(AbortError(f"Cancelled by the gateway ({reason})" if reason else "Cancelled by the gateway"))
        out.append({"queue": {"ns": ref["queue"]["ns"], "queue": ref["queue"]["queue"]}, "job": ref["job"], "attempt": ref["attempt"], "cancelled": cancelled})
    return out


class Reader:
    """One HTTP answer a stream writes to, as chunked transfer encoding."""

    def __init__(self, handler: BaseHTTPRequestHandler, fmt: str) -> None:
        self.handler = handler
        self.fmt = fmt
        self.dead = threading.Event()

    def write(self, text: str) -> None:
        if self.dead.is_set():
            return
        data = text.encode()
        try:
            self.handler.wfile.write(f"{len(data):x}\r\n".encode() + data + b"\r\n")
            self.handler.wfile.flush()
        except OSError:
            self.dead.set()


class StreamLog:
    """One streamed invoke's frames, numbered and MAC'd, kept a minute for a re-attach."""

    def __init__(self, sid: str) -> None:
        self.sid = sid
        self.seq = 0
        self.frames: list[tuple[int, str, str]] = []
        self.bytes = 0
        self.dropped = 0
        self.readers: set[Reader] = set()
        self.ended_at: int | None = None
        self.ended = threading.Event()
        self.lock = threading.Lock()

    def write(self, message: dict[str, Any]) -> None:
        with self.lock:
            if self.ended_at is not None:
                return
            self.seq += 1
            line = protocol.frame(self.sid, self.seq, protocol.dumps(message).decode(), SECRETS[0])
            self.frames.append((self.seq, message["op"], line))
            self.bytes += len(line)
            while self.bytes > STREAM_RETAINED_BYTES and len(self.frames) > 1:
                gone = self.frames.pop(0)
                self.bytes -= len(gone[2])
                self.dropped = gone[0]
            for reader in list(self.readers):
                reader.write(protocol.stream_chunk(reader.fmt, self.seq, message["op"], line))

    def end(self) -> None:
        with self.lock:
            if self.ended_at is None:
                self.ended_at = protocol.now_ms()
            self.ended.set()

    def attach(self, reader: Reader, after: int) -> bool:
        """Sends the frames after ``after``, then the live ones; ``False`` when it cannot."""
        with self.lock:
            if after > self.seq or after < self.dropped:
                return False
            if reader.fmt == "sse":
                reader.write(": open\n\n")
            for seq, op, line in self.frames:
                if seq > after:
                    reader.write(protocol.stream_chunk(reader.fmt, seq, op, line))
            if self.ended_at is None:
                self.readers.add(reader)
            return True

    def follow(self, reader: Reader) -> None:
        """Holds the answer open until the stream ends or its reader goes."""
        while not self.ended.wait(0.2) and not reader.dead.is_set():
            pass
        with self.lock:
            self.readers.discard(reader)


def sweep_streams() -> None:
    now = protocol.now_ms()
    for sid, log in list(STREAMS.items()):
        if log.ended_at is not None and now - log.ended_at > STREAM_LINGER_MS:
            STREAMS.pop(sid, None)


def stream_invoke(handler: Handler, envelope: dict[str, Any], fmt: str, reply: str) -> None:
    sweep_streams()
    log = StreamLog(envelope["id"])
    STREAMS[envelope["id"]] = log
    handler.start_stream(fmt, reply)
    reader = Reader(handler, fmt)
    log.attach(reader, 0)
    running: dict[str, dict[str, Any]] = {}
    stop = threading.Event()

    def beat() -> None:
        while not stop.wait(min(HEARTBEAT_MS, STREAM_HEARTBEAT_CAP_MS) / 1000):
            log.write({"op": "heartbeat", "running": list(running.values()), "capacity": capacity(), "at": protocol.now_ms()})

    threading.Thread(target=beat, daemon=True).start()

    def one(index: int, job: dict[str, Any]) -> None:
        counter = {"pseq": 0, "streamed": False}

        class Watch:
            def started(self, duplicate: bool) -> None:
                counter["streamed"] = True
                running[job["id"]] = {"job": job["id"], "attempt": job["attempt"], "since": protocol.now_ms()}
                message = {"op": "accepted", "job": job["id"], "attempt": job["attempt"], "fence": job["fence"]}
                if duplicate:
                    message["duplicate"] = True
                log.write({**message, "at": protocol.now_ms()})

            def event(self, event: dict[str, Any]) -> None:
                if event["kind"] == "progress":
                    counter["pseq"] += 1
                    log.write({"op": "progress", "job": job["id"], "attempt": job["attempt"], "pseq": counter["pseq"], "progress": event["value"], "at": protocol.now_ms()})
                else:
                    log.write({"op": "log", "job": job["id"], "attempt": job["attempt"], "level": "info", "message": event["line"], "at": event["at"]})

        outcome = run_job(envelope, job, Watch()) if index < MAX_BATCH else rejected(job, "BUSY", 0)
        running.pop(job["id"], None)
        if counter["streamed"]:
            # Lines already sent as frames are not sent twice.
            outcome = {key: value for key, value in outcome.items() if key != "logs"}
        log.write({**outcome, "at": protocol.now_ms()})

    threads = [threading.Thread(target=one, args=(index, job), daemon=True) for index, job in enumerate(envelope["jobs"])]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    stop.set()
    log.write({"op": "close", "code": "COMPLETE", "at": protocol.now_ms()})
    log.end()
    with log.lock:
        log.readers.discard(reader)
    handler.end_stream()


# ── The HTTP server ─────────────────────────────────────────────────────

ROOT_PROBES = {"/healthz", "/readyz"}


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "bunnery-reference-python"

    def log_message(self, format: str, *args: Any) -> None:  # noqa: A002 - the base class's name
        pass

    def handle_one_request(self) -> None:
        """Every method goes to ``route``, so one this executor does not serve is answered 405, not 501."""
        try:
            self.raw_requestline = self.rfile.readline(65537)
            if len(self.raw_requestline) > 65536:
                self.send_error(414)
                return
            if not self.raw_requestline:
                self.close_connection = True
                return
            if not self.parse_request():
                return
            with LOCK:
                STATE["open"] += 1
            try:
                self.route()
            except ConnectionError:
                # The worker left before its answer (a broken pipe, a reset):
                # nothing to report, and nowhere to send a 500.
                raise
            except Exception:  # noqa: BLE001 - one request's failure is answered, not fatal
                traceback.print_exc()
                if not getattr(self, "_answered", False):
                    self.problem(500, "INTERNAL", None, detail="The executor failed to answer")
            finally:
                with LOCK:
                    STATE["open"] -= 1
                for listener in ON_RELEASE:
                    listener()
            self.wfile.flush()
        except (TimeoutError, ConnectionError):
            self.close_connection = True

    # Answers.

    def send(self, status: int, body: Any, signed: str | None, content_type: str = "application/json", extra: dict[str, str] | None = None) -> None:
        """Sends JSON; signed as a response once ``signed`` is the authenticated request's id (or ``""``)."""
        text = protocol.dumps(body)
        self._answered = True
        self.send_response(status)
        self.send_header("content-type", content_type)
        self.send_header("cache-control", "no-store")
        self.send_header("bun-jobs-protocol", "1")
        self.send_header("content-length", str(len(text)))
        for name, value in (extra or {}).items():
            self.send_header(name, value)
        if signed is not None:
            self.send_header("bun-jobs-signature", protocol.sign(text, direction="response", secrets=SECRETS))
            if signed:
                self.send_header("bun-jobs-id", signed)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(text)

    def problem(self, status: int, code: str, signed: str | None, extra: dict[str, str] | None = None, **extras: Any) -> None:
        self.send(status, protocol.problem_body(status, code, **extras), signed, "application/problem+json", extra)

    def start_stream(self, fmt: str, reply: str) -> None:
        self._answered = True
        self.send_response(200)
        self.send_header("content-type", "text/event-stream; charset=utf-8" if fmt == "sse" else "application/x-ndjson; charset=utf-8")
        self.send_header("cache-control", "no-cache, no-transform")
        self.send_header("x-accel-buffering", "no")
        self.send_header("bun-jobs-protocol", "1")
        self.send_header("transfer-encoding", "chunked")
        if reply:
            self.send_header("bun-jobs-id", reply)
        self.end_headers()

    def end_stream(self) -> None:
        try:
            self.wfile.write(b"0\r\n\r\n")
        except OSError:
            self.close_connection = True

    # Routes.

    def route(self) -> None:
        url = urlsplit(self.path)
        path = url.path
        if not (MOUNT == "" or path == MOUNT or path.startswith(MOUNT + "/") or path in ROOT_PROBES):
            self.send(404, {"type": "about:blank", "title": "Not Found", "status": 404, "detail": f"The remote executor is mounted at {MOUNT or '/'}"}, None, "application/problem+json")
            return
        method = self.command.upper()
        if method in ("GET", "HEAD"):
            segment = path.rstrip("/").rsplit("/", 1)[-1]
            query = parse_qs(url.query, keep_blank_values=True)
            if "stream" in query:
                self.reattach(query["stream"][0])
            elif segment == "healthz":
                self.send(200, {"ok": True}, None)
            elif segment == "readyz":
                if STATE["draining"]:
                    self.send(503, {"ready": False, "reason": "draining"}, None)
                elif STATE["in_flight"] >= MAX_CONCURRENCY:
                    self.send(503, {"ready": False, "reason": "busy"}, None)
                else:
                    self.send(200, {"ready": True}, None)
            else:
                self.handshake()
            return
        if method != "POST":
            self.close_connection = True
            self.problem(405, "UNSUPPORTED_OP", None, {"allow": "GET, HEAD, POST"}, detail="GET answers the handshake; every other operation is a POST")
            return
        self.post()

    def handshake(self) -> None:
        header = self.headers.get("bun-jobs-signature")
        request_id = self.headers.get("bun-jobs-id")
        authenticated = None
        if header is not None:
            authenticated = protocol.verify(None, header, direction="request", secrets=SECRETS, id=request_id, replay=REPLAY)["ok"]
        document = {
            "v": 1,
            "op": "handshake",
            "protocols": protocol.PROTOCOLS,
            "authenticated": authenticated,
            "maxBatch": MAX_BATCH,
            "maxDurationMs": MAX_DURATION_MS,
            "now": protocol.now_ms(),
        }
        if authenticated is not True:
            self.send(200, document, None)
            return
        features = ["cancel", "health", "canary", "replay-protection", "progress-stream", "stream-resume", "idempotency", "fencing", "attempt-status"]
        self.send(
            200,
            {
                **document,
                "name": NAME,
                "runtime": f"python/{sys.version.split()[0]}",
                "sdk": SDK,
                "names": list(HANDLERS),
                "maxBodyBytes": MAX_BODY_BYTES,
                "features": {name: "v1" for name in features},
                "secretHash": protocol.secret_hash(SECRETS[0]),
            },
            echoable(request_id),
        )

    def reattach(self, sid: str) -> None:
        request_id = self.headers.get("bun-jobs-id")
        after = (self.headers.get("last-event-id") or "").strip()
        if not isinstance(request_id, str) or protocol.ID_PATTERN.fullmatch(request_id) is None:
            self.problem(401, "SIGNATURE_MISSING", None, detail="A re-attach needs a bun-jobs-id")
            return
        base = f"BJ1-REATTACH\n{sid}\n{after or '0'}\n{request_id}".encode()
        verified = protocol.verify(base, self.headers.get("bun-jobs-signature"), direction="request", secrets=SECRETS, replay=REPLAY)
        if not verified["ok"]:
            self.problem(401, verified["code"], None, detail=verified["detail"])
            return
        sweep_streams()
        log = STREAMS.get(sid)
        fmt = protocol.negotiate_stream(self.headers.get("accept")) or "sse"
        valid = re.fullmatch(r"0|[1-9][0-9]{0,15}", after or "0") is not None
        if log is None or not valid or after and int(after) > log.seq:
            self.problem(404, "ATTEMPT_UNKNOWN", request_id, detail="This executor does not hold that stream from there")
            return
        self.start_stream(fmt, request_id)
        reader = Reader(self, fmt)
        if not log.attach(reader, int(after or "0")):
            self.end_stream()
            return
        log.follow(reader)
        self.end_stream()

    def read_body(self) -> bytes | None:
        """The body, or ``None`` past the limit."""
        if "chunked" in (self.headers.get("transfer-encoding") or "").lower():
            chunks, size = [], 0
            while True:
                length = int(self.rfile.readline().split(b";")[0].strip() or b"0", 16)
                if length == 0:
                    while self.rfile.readline() not in (b"\r\n", b"\n", b""):
                        pass
                    break
                size += length
                if size > MAX_BODY_BYTES:
                    self.close_connection = True
                    return None
                chunks.append(self.rfile.read(length))
                self.rfile.readline()
            return b"".join(chunks)
        length = int(self.headers.get("content-length") or 0)
        if length > MAX_BODY_BYTES:
            self.close_connection = True
            return None
        return self.rfile.read(length)

    def post(self) -> None:
        """The protocol header, the size, the signature, JSON, the version, the schema, then the op."""
        version = self.headers.get("bun-jobs-protocol")
        unsupported = {"detail": "This executor speaks protocol 1", "supported": protocol.PROTOCOLS}
        if version is not None and version.strip() not in [str(v) for v in protocol.PROTOCOLS]:
            self.close_connection = True
            self.problem(400, "UNSUPPORTED_PROTOCOL", None, **unsupported)
            return
        raw = self.read_body()
        if raw is None:
            self.problem(413, "TOO_LARGE", None, {"connection": "close"}, detail=f"The body is larger than {MAX_BODY_BYTES} bytes")
            return
        verified = protocol.verify(raw, self.headers.get("bun-jobs-signature"), direction="request", secrets=SECRETS, replay=REPLAY)
        if not verified["ok"]:
            extras = {"detail": verified["detail"]}
            if "skewMs" in verified:
                extras["context"] = {"skewMs": verified["skewMs"]}
            self.problem(401, verified["code"], None, **extras)
            return
        signed = echoable(self.headers.get("bun-jobs-id"))
        try:
            message = protocol.loads(raw.decode("utf-8"))
        except ValueError:
            self.problem(400, "VALIDATION", signed, detail="The body is not UTF-8 JSON", issues=[{"target": "body", "path": "", "message": "Not valid JSON"}])
            return
        v = message.get("v") if isinstance(message, dict) else None
        if isinstance(v, (int, float)) and not isinstance(v, bool) and v not in protocol.PROTOCOLS:
            self.problem(400, "UNSUPPORTED_PROTOCOL", signed, **unsupported)
            return
        if not isinstance(message, dict):
            self.problem(400, "VALIDATION", signed, detail="The message is not an object", issues=[{"target": "body", "path": "", "message": "Expected an object"}])
            return
        op = message.get("op")
        if op not in protocol.REQUEST_OPS:
            what = f'"{op}"' if isinstance(op, str) else "a message without an op"
            self.problem(400, "UNSUPPORTED_OP", signed, detail=f"This executor does not accept {what}")
            return
        issues = protocol.validate(message)
        if issues:
            self.problem(400, "VALIDATION", signed, detail="The message does not match its op's schema", issues=issues)
            return
        self.dispatch(message, echoable(message["id"]) or signed)

    def dispatch(self, message: dict[str, Any], reply: str) -> None:
        op = message["op"]
        if op == "invoke":
            seen: set[str] = set()
            issues = []
            for index, job in enumerate(message["jobs"]):
                if job["id"] in seen:
                    issues.append({"target": "body", "path": f"jobs.{index}.id", "message": "A job id may appear once per invoke"})
                seen.add(job["id"])
            if issues:
                self.problem(400, "VALIDATION", reply, issues=issues)
                return
            fmt = protocol.negotiate_stream(self.headers.get("accept"))
            if fmt is not None:
                stream_invoke(self, message, fmt, reply)
                return
            outcomes: list[Any] = [None] * len(message["jobs"])

            def one(index: int, job: dict[str, Any]) -> None:
                outcomes[index] = run_job(message, job) if index < MAX_BATCH else rejected(job, "BUSY", 0)

            threads = [threading.Thread(target=one, args=(index, job), daemon=True) for index, job in enumerate(message["jobs"])]
            for thread in threads:
                thread.start()
            for thread in threads:
                thread.join()
            self.send(200, {"v": 1, "op": "invoke-result", "id": message["id"], "now": protocol.now_ms(), "outcomes": outcomes, "capacity": capacity()}, reply)
        elif op == "cancel":
            self.send(200, {"v": 1, "op": "cancel-result", "id": message["id"], "jobs": cancel_jobs(message["jobs"], message.get("reason")), "at": protocol.now_ms()}, reply)
        elif op == "ping":
            self.send(200, {"v": 1, "op": "pong", "id": message["id"], "capacity": capacity(), "at": protocol.now_ms()}, reply)
        elif op == "health":
            current = capacity()
            self.send(200, {"v": 1, "op": "health-result", "id": message["id"], "ok": current["accepting"], "capacity": current, "checks": [], "at": protocol.now_ms()}, reply)
        else:
            self.send(200, {"v": 1, "op": "status-result", "id": message["id"], "jobs": [status_of(ref) for ref in message["jobs"]], "at": protocol.now_ms()}, reply)


def echoable(value: str | None) -> str:
    """An id worth echoing, or ``""``."""
    return value if isinstance(value, str) and protocol.ID_PATTERN.fullmatch(value) else ""


class Server(ThreadingHTTPServer):
    daemon_threads = True
    address_family = socket.AF_INET6 if ":" in HOST else socket.AF_INET


def serve() -> None:
    if not SECRETS:
        raise SystemExit("EXECUTOR_SECRET is required: the secret shared with the workers")
    if any(len(key.encode()) < 32 for key in SECRETS):
        raise SystemExit("EXECUTOR_SECRET: each key must be at least 32 bytes")
    server = Server((HOST, PORT), Handler)
    port = server.server_address[1]
    host = f"[{HOST}]" if ":" in HOST else HOST
    report({"listening": f"http://{host}:{port}{MOUNT or '/'}", "pid": os.getpid()})

    def drain(*_: Any) -> None:
        STATE["draining"] = True
        done = threading.Event()

        def check() -> None:
            # Every attempt finished and every answer sent, its stream's included.
            if STATE["in_flight"] == 0 and STATE["open"] == 0:
                done.set()

        ON_RELEASE.append(check)
        check()

        def stop() -> None:
            done.wait(DRAIN_GRACE_MS / 1000)
            for log in list(STREAMS.values()):
                log.end()
            server.shutdown()

        threading.Thread(target=stop, daemon=True).start()

    signal.signal(signal.SIGTERM, drain)
    server.serve_forever(poll_interval=0.1)
    server.server_close()


def opened_as(vector: dict[str, Any]) -> str:
    """``OK`` and the JSON for a frame this side accepts, else the reason it refuses it."""
    try:
        opened = protocol.open_binary(bytes.fromhex(vector["frameHex"]), sid=vector["sid"], direction=vector["dir"], keys=[vector["secret"].encode()], sealed=vector["sealed"])
    except protocol.FrameRefused as refused:
        return refused.reason
    return "OK " + opened["json"]


def self_test() -> None:
    """Answers the conformance kit's signing and frame inputs from standard input."""
    request = protocol.loads(sys.stdin.buffer.read())

    def body(text: str | None) -> bytes | None:
        return None if text is None else text.encode()

    answer = {
        "sign": [protocol.sign(body(v["body"]), direction=v["direction"], secrets=v["secrets"], now=v["t"] * 1000, id=v.get("id")) for v in request["sign"]],
        "verify": [
            (lambda result: "OK" if result["ok"] else result["code"])(
                protocol.verify(body(v["body"]), v["header"], direction=v["direction"], secrets=v["secrets"], now=v["nowMs"], id=v.get("id"))
            )
            for v in request["verify"]
        ],
        "secretHash": [protocol.secret_hash(secret) for secret in request["secretHash"]],
        "frames": [protocol.frame(v["sid"], v["seq"], v["json"], v["secret"], v["dir"], v["ack"]) for v in request["frames"]],
    }
    if "binary" in request:
        # The tcp binding's frames: built, and checked as a receiver would.
        answer["binary"] = [
            protocol.encode_binary(v["json"], sid=v["sid"], direction=v["dir"], pn=v["pn"], seq=v["seq"], ack=v["ack"], key=v["secret"].encode()).hex()
            for v in request["binary"]
        ]
        answer["binaryOpen"] = [opened_as(v) for v in request.get("binaryOpen", [])]
        answer["sealKeys"] = [
            {direction: key.hex() for direction, key in protocol.session_keys(v["secret"].encode(), v["sid"]).items()} for v in request.get("sealKeys", [])
        ]
    sys.stdout.write(json.dumps(answer, separators=(",", ":")) + "\n")


if __name__ == "__main__":
    if "--self-test" in sys.argv:
        self_test()
    else:
        serve()
