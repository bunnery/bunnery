"""The pieces of @bunnery/jobs' remote-worker protocol, version 1, that do
not depend on a transport: the HTTP signature, the stream frame, the
messages' schemas, the problem titles and stream negotiation.

Standard library only (Python 3.10 or later). ``http_executor.py`` serves
them over HTTP; a TCP executor can share this module.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import re
import threading
import time
from typing import Any

#: The protocol versions spoken.
PROTOCOLS = [1]
#: The signature's replay window, either way, in ms.
WINDOW_MS = 300_000
#: An id an answer may echo, and the shape of a bodyless request's id.
ID_PATTERN = re.compile(r"[\w.:~-]{1,200}", re.ASCII)
#: A fence: a token without whitespace, a colon, and the claim's epoch ms.
FENCE_PATTERN = re.compile(r"\S+:[0-9]{1,16}")
#: The longest job id the queue allows.
MAX_JOB_ID_LENGTH = 191

TITLES = {
    "UNSUPPORTED_OP": "Unsupported operation",
    "UNSUPPORTED_PROTOCOL": "Unsupported protocol version",
    "SIGNATURE_MISSING": "Signature missing or malformed",
    "SIGNATURE_INVALID": "Signature invalid",
    "SIGNATURE_TIMESTAMP": "Signature outside the replay window",
    "REPLAYED": "Request replayed",
    "TOO_LARGE": "Message too large",
    "VALIDATION": "Message validation failed",
    "ATTEMPT_UNKNOWN": "Attempt unknown",
    "INTERNAL": "Internal executor error",
}


def now_ms() -> int:
    """This machine's clock, in epoch ms."""
    return time.time_ns() // 1_000_000


def dumps(value: Any) -> bytes:
    """JSON as the protocol sends it: compact, UTF-8."""
    return json.dumps(value, separators=(",", ":"), ensure_ascii=False, allow_nan=False).encode()


def _no_constant(name: str) -> Any:
    raise ValueError(f"{name} is not JSON")


def loads(data: bytes | str) -> Any:
    """Strict JSON: no NaN or Infinity, which JSON itself does not have."""
    return json.loads(data, parse_constant=_no_constant)


# ── The HTTP signature ──────────────────────────────────────────────────


def _mac(key: str, payload: bytes) -> bytes:
    return hmac.new(key.encode(), payload, hashlib.sha256).digest()


def _payload(t: str, direction: str, body: bytes) -> bytes:
    return f"{t}.{'q' if direction == 'request' else 'r'}.".encode() + body


def _is_id_token(body: bytes) -> bool:
    """Whether a body is nothing but an id token, which a bodyless request could also sign."""
    try:
        return 0 < len(body) <= 200 and ID_PATTERN.fullmatch(body.decode("ascii")) is not None
    except UnicodeDecodeError:
        return False


def sign(body: bytes | None, *, direction: str, secrets: list[str], now: int | None = None, id: str | None = None) -> str:
    """Signs a body, or with ``body`` ``None`` a bodyless request's ``id``. The first secret signs."""
    t = str((now_ms() if now is None else now) // 1000)
    signed = id.encode() if body is None else body
    return f"t={t},v1={_mac(secrets[0], _payload(t, direction, signed)).hex()}"


def parse_signature(header: str | None) -> tuple[str, list[bytes]] | None:
    """``(t, macs)``, or ``None`` when the header does not parse."""
    if not isinstance(header, str) or len(header) > 1024:
        return None
    t = None
    macs: list[bytes] = []
    for element in header.split(","):
        name, equals, value = element.partition("=")
        if not equals:
            return None
        name, value = name.strip(), value.strip()
        if name == "t":
            if t is not None or not re.fullmatch(r"[0-9]{1,12}", value):
                return None
            t = value
        elif name == "v1":
            if not re.fullmatch(r"[0-9a-fA-F]{64}", value) or len(macs) == 8:
                return None
            macs.append(bytes.fromhex(value))
        elif not re.fullmatch(r"[a-z][a-z0-9]*", name):
            return None
        # Another scheme's element (v2=) is skipped.
    return None if t is None or not macs else (t, macs)


class ReplayCache:
    """Each accepted signature's MAC, held until its ``t`` leaves the window."""

    def __init__(self) -> None:
        self._seen: dict[str, int] = {}
        self._lock = threading.Lock()

    def remember(self, nonce: str, until: int, now: int) -> bool:
        """Records ``nonce``; ``False`` when it was already there."""
        with self._lock:
            for key in [key for key, expiry in self._seen.items() if expiry <= now]:
                del self._seen[key]
            if nonce in self._seen:
                return False
            self._seen[nonce] = until
            return True


def verify(
    body: bytes | None,
    header: str | None,
    *,
    direction: str,
    secrets: list[str],
    now: int | None = None,
    id: str | None = None,
    replay: ReplayCache | None = None,
) -> dict[str, Any]:
    """``{"ok": True}``, or ``{"ok": False, "code", "detail"}``, checked in the protocol's order."""
    clock = now_ms() if now is None else now
    parsed = parse_signature(header)
    if parsed is None:
        return {"ok": False, "code": "SIGNATURE_MISSING", "detail": "No bun-jobs-signature header, or one that does not parse"}
    t, macs = parsed
    if body is None:
        if not isinstance(id, str) or ID_PATTERN.fullmatch(id) is None:
            return {"ok": False, "code": "SIGNATURE_MISSING", "detail": "A bodyless request is signed over its bun-jobs-id, and it has none"}
        signed = id.encode()
    else:
        signed = body
        if _is_id_token(signed):
            return {"ok": False, "code": "SIGNATURE_INVALID", "detail": "A body that is a bare id token is refused"}
    payload = _payload(t, direction, signed)
    matched = False
    nonce = ""
    for index, key in enumerate(secrets):
        expected = _mac(key, payload)
        if index == 0:
            nonce = expected.hex()
        if any(hmac.compare_digest(expected, sent) for sent in macs):
            matched = True
            break
    if not matched:
        return {"ok": False, "code": "SIGNATURE_INVALID", "detail": "The signature matches no configured key"}
    skew = clock - int(t) * 1000
    if abs(skew) > WINDOW_MS:
        return {"ok": False, "code": "SIGNATURE_TIMESTAMP", "detail": f"The signature is {round(skew / 1000)} s from this clock", "skewMs": skew}
    if replay is not None and not replay.remember(nonce, int(t) * 1000 + WINDOW_MS + 1, clock):
        return {"ok": False, "code": "REPLAYED", "detail": "This signature was already used"}
    return {"ok": True}


def secret_hash(secret: str) -> str:
    """The handshake's ``secretHash``: hex SHA-256 of the first secret."""
    return hashlib.sha256(secret.encode()).hexdigest()


# ── The stream frame ────────────────────────────────────────────────────


def frame(sid: str, seq: int, json_text: str, secret: str, direction: str = "e", ack: int = 0) -> str:
    """One frame line, ``BJ1 seq ack mac json``, MAC'd under the stream's id and the sender's role."""
    mac = _mac(secret, f"BJ1\n{sid}\n{direction}\n{seq}\n{ack}\n{json_text}".encode())
    return f"BJ1 {seq} {ack} {base64.urlsafe_b64encode(mac).rstrip(b'=').decode()} {json_text}"


def stream_chunk(fmt: str, seq: int, op: str, line: str) -> str:
    """A frame as its format writes it."""
    return f"id: {seq}\nevent: {op}\ndata: {line}\n\n" if fmt == "sse" else f"{line}\n"


def negotiate_stream(accept: str | None) -> str | None:
    """The stream an ``accept`` header asks for: ``"sse"``, ``"ndjson"``, or ``None`` for a plain answer."""
    if not accept:
        return None
    weights = {"text/event-stream": 0.0, "application/x-ndjson": 0.0, "application/json": 0.0}
    for item in accept.split(","):
        media, *params = [part.strip() for part in item.split(";")]
        q = 1.0
        for param in params:
            name, _, value = param.partition("=")
            if name.strip().lower() == "q":
                try:
                    q = float(value)
                except ValueError:
                    q = 0.0
                if not 0 <= q <= 1:
                    q = 0.0
        if media.lower() in weights:
            weights[media.lower()] = max(weights[media.lower()], q)
    sse, ndjson, plain = weights.values()
    if sse > 0 and sse >= ndjson and sse > plain:
        return "sse"
    return "ndjson" if ndjson > 0 and ndjson > plain else None


# ── The messages' schemas ───────────────────────────────────────────────


def is_int(value: Any, minimum: int | None = None) -> bool:
    """A safe whole number (``5.0`` included, as JSON has one number type), at least ``minimum``."""
    if isinstance(value, bool):
        return False
    if isinstance(value, float):
        if not value.is_integer():
            return False
        value = int(value)
    return isinstance(value, int) and abs(value) <= 9_007_199_254_740_991 and (minimum is None or value >= minimum)


#: The request ops a POST may carry.
REQUEST_OPS = ("invoke", "cancel", "ping", "health", "status")


def validate(message: dict[str, Any]) -> list[dict[str, str]]:
    """The issues with a request message, empty when it fits its op's schema."""
    issues: list[dict[str, str]] = []

    def fail(path: str, text: str) -> None:
        issues.append({"target": "body", "path": path, "message": text})

    def ident(value: Any, path: str, maximum: int | None = None) -> None:
        if not isinstance(value, str) or not value or (maximum is not None and len(value) > maximum):
            fail(path, "Expected a non-empty string")

    def number(value: Any, path: str, minimum: int) -> None:
        if not is_int(value, minimum):
            fail(path, f"Expected a whole number of at least {minimum}")

    def refs(value: Any, path: str) -> None:
        if not isinstance(value, list) or not value:
            fail(path, "Expected a non-empty array")
            return
        for index, ref in enumerate(value):
            at = f"{path}.{index}"
            if not isinstance(ref, dict) or not isinstance(ref.get("queue"), dict):
                fail(at, "Expected { queue: { ns, queue }, job, attempt }")
                continue
            ident(ref["queue"].get("ns"), f"{at}.queue.ns")
            ident(ref["queue"].get("queue"), f"{at}.queue.queue")
            ident(ref.get("job"), f"{at}.job", MAX_JOB_ID_LENGTH)
            number(ref.get("attempt"), f"{at}.attempt", 1)

    if message.get("v") != 1 or isinstance(message.get("v"), bool):
        fail("v", "Expected 1")
    ident(message.get("id"), "id")
    if "at" in message:
        number(message["at"], "at", 0)
    op = message.get("op")
    if op == "invoke":
        number(message.get("now"), "now", 0)
        number(message.get("deadlineAt"), "deadlineAt", 0)
        ident(message.get("namespace"), "namespace")
        ident(message.get("queue"), "queue")
        worker = message.get("worker")
        if not isinstance(worker, dict):
            fail("worker", "Expected { id, key }")
        else:
            ident(worker.get("id"), "worker.id")
            ident(worker.get("key"), "worker.key")
        if "kind" in message and message["kind"] not in ("job", "run"):
            fail("kind", 'Expected "job" or "run"')
        jobs = message.get("jobs")
        if not isinstance(jobs, list) or not jobs:
            fail("jobs", "Expected a non-empty array")
            return issues
        for index, job in enumerate(jobs):
            at = f"jobs.{index}"
            if not isinstance(job, dict):
                fail(at, "Expected an object")
                continue
            ident(job.get("id"), f"{at}.id", MAX_JOB_ID_LENGTH)
            ident(job.get("name"), f"{at}.name")
            number(job.get("attempt"), f"{at}.attempt", 1)
            number(job.get("delivery"), f"{at}.delivery", 1)
            ident(job.get("idempotencyKey"), f"{at}.idempotencyKey")
            fence = job.get("fence")
            if not isinstance(fence, str) or len(fence) > 256 or FENCE_PATTERN.fullmatch(fence) is None:
                fail(f"{at}.fence", "Expected <token>:<claimedAt>")
            for key, minimum in (("maxAttempts", 1), ("createdAt", 0), ("timeoutMs", 0)):
                if key in job:
                    number(job[key], f"{at}.{key}", minimum)
            if "priority" in job and not is_int(job["priority"]):
                fail(f"{at}.priority", "Expected a whole number")
            if "repeatKey" in job and job["repeatKey"] is not None and not isinstance(job["repeatKey"], str):
                fail(f"{at}.repeatKey", "Expected a string or null")
            parent = job.get("parent")
            if "parent" in job and parent is not None and not (
                isinstance(parent, dict) and isinstance(parent.get("queue"), str) and isinstance(parent.get("id"), str)
            ):
                fail(f"{at}.parent", "Expected { queue, id } or null")
    elif op == "cancel":
        refs(message.get("jobs"), "jobs")
        if "reason" in message and message["reason"] not in ("timeout", "lock-lost", "closing", "cancelled"):
            fail("reason", "Expected timeout, lock-lost, closing or cancelled")
    elif op == "status":
        refs(message.get("jobs"), "jobs")
    return issues


def problem_body(status: int, code: str, **extras: Any) -> dict[str, Any]:
    """An RFC 9457 problem document for a protocol code."""
    return {"type": f"urn:bun-jobs:error:{code}", "title": TITLES.get(code, code), "status": status, "code": code, **extras}
