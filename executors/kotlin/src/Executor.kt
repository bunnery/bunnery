// A reference remote executor for @bunnery/jobs in Kotlin, protocol version 1
// over HTTP (`http` and `http-stream`) and, with EXECUTOR_BINDING=tcp, the
// `tcp` binding (Tcp.kt), on the JDK and Kotlin's standard library alone
// (Java 17 or later): com.sun.net.httpserver, javax.crypto, and the small
// Json beside it.
//
//   sh build.sh
//   EXECUTOR_SECRET=change-me-to-a-long-random-secret java -jar build/executor.jar
//
// Read it top to bottom: configuration and handlers, signing, the store,
// attempts, streams, validation, then the HTTP routes.

import com.sun.net.httpserver.HttpExchange
import com.sun.net.httpserver.HttpServer
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.OutputStream
import java.net.InetSocketAddress
import java.net.URLDecoder
import java.nio.ByteBuffer
import java.nio.charset.CharacterCodingException
import java.nio.charset.CodingErrorAction
import java.security.MessageDigest
import java.util.Base64
import java.util.HexFormat
import java.util.concurrent.CompletableFuture
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec
import kotlin.system.exitProcess

// ── Configuration ───────────────────────────────────────────────────────

fun env(name: String, fallback: String): String = System.getenv(name) ?: fallback

fun integer(name: String, fallback: Int, min: Int, max: Int): Int {
    val raw = System.getenv(name)
    if (raw.isNullOrEmpty()) return fallback
    return raw.toIntOrNull()?.takeIf { it in min..max }
        ?: throw IllegalArgumentException("$name must be a whole number from $min to $max")
}

val SECRETS = ArrayList<String>()
val NAME = env("EXECUTOR_NAME", "kotlin")
val HOST = env("EXECUTOR_HOST", "127.0.0.1")
val MOUNT = env("EXECUTOR_PATH", "/bun-jobs").replace(Regex("/+$"), "")
val PORT = integer("EXECUTOR_PORT", 0, 0, 65_535)
val HEARTBEAT_MS = integer("EXECUTOR_HEARTBEAT_MS", 5_000, 1_000, 60_000)
val MAX_CONCURRENCY = integer("EXECUTOR_MAX_CONCURRENCY", 64, 1, 100_000)
val MAX_BATCH = integer("EXECUTOR_MAX_BATCH", 1, 1, 1_000)
val MAX_DURATION_MS = integer("EXECUTOR_MAX_DURATION_MS", 300_000, 1, 86_400_000)
val MAX_BODY_BYTES = integer("EXECUTOR_MAX_BODY_BYTES", 1_048_576, 1_024, 1_073_741_824)
val DRAIN_GRACE_MS = integer("EXECUTOR_DRAIN_GRACE_MS", 30_000, 0, 3_600_000)

const val SDK = "bunnery-reference-kotlin/1"
const val IDEMPOTENCY_TTL_MS = 600_000L
const val RETRY_AFTER_MS = 1_000L
const val STREAM_HEARTBEAT_CAP_MS = 8_000L
const val RUNNING_GRACE_MS = 30_000L
const val STREAM_LINGER_MS = 60_000L
const val STREAM_RETAINED_BYTES = 1_048_576L
const val WINDOW_MS = 300_000L
const val CANARY = "bun-jobs:canary"
val ID = Regex("[\\w.:~-]{1,200}")
val FENCE = Regex("\\S+:[0-9]{1,16}")

fun now(): Long = System.currentTimeMillis()

fun utf8(text: String): ByteArray = text.toByteArray(Charsets.UTF_8)

/** Thrown by a handler to fail its job for good: never retried. */
class UnrecoverableJobError(message: String) : Exception(message)

class JobTimeoutError(ms: Long) : Exception("Timed out after ${ms}ms")

class AbortError(message: String) : Exception(message)

/** An attempt's cancellation: set once cancelled or out of time, with its reason. */
class Signal {
    private val latch = CountDownLatch(1)
    private val listeners = ArrayList<() -> Unit>()

    /** Why it was aborted, once it is. */
    @Volatile
    var reason: Exception? = null
        private set

    val aborted: Boolean get() = latch.count == 0L

    /** Sleeps up to ms; true when aborted meanwhile (then throw `reason`). */
    fun waitFor(ms: Long): Boolean = latch.await(ms, TimeUnit.MILLISECONDS)

    fun abort(why: Exception) {
        val run: List<() -> Unit>
        synchronized(this) {
            if (aborted) return
            reason = why
            latch.countDown()
            run = ArrayList(listeners)
            listeners.clear()
        }
        run.forEach { it() }
    }

    fun onAbort(listener: () -> Unit) {
        synchronized(this) {
            if (!aborted) {
                listeners.add(listener)
                return
            }
        }
        listener()
    }
}

/** What a handler is given. */
interface Job {
    val id: String
    val name: String
    val data: Any?
    val attempt: Long

    fun log(line: String)

    fun progress(value: Any?)
}

/** A job handler: returns the result (any JSON tree: maps, lists, strings, Num, Boolean, null) or throws. */
fun interface Handler {
    fun run(job: Job, signal: Signal): Any?
}

fun field(data: Any?, key: String): Any? = (data as? Map<*, *>)?.get(key)

fun longField(data: Any?, key: String, fallback: Long): Long = (field(data, key) as? Num)?.safeLong() ?: fallback

/** The handlers, by job name. Replace them with your own. */
val HANDLERS: Map<String, Handler> =
    linkedMapOf(
        "echo" to Handler { job, _ -> job.data },
        "progress" to
            Handler { job, _ ->
                job.progress(Num.of(50))
                job.log("half way")
                mapOf("done" to true)
            },
        "fail" to Handler { job, _ -> throw Exception(field(job.data, "message") as? String ?: "failed") },
        "fatal" to Handler { _, _ -> throw UnrecoverableJobError("this job cannot succeed") },
        "slow" to
            Handler { job, signal ->
                val ms = longField(job.data, "ms", 60_000)
                val every = field(job.data, "everyMs")
                val everyMs = longField(job.data, "everyMs", ms)
                val end = now() + ms
                var step = 0L
                while (now() < end) {
                    if (signal.waitFor(minOf(everyMs, maxOf(0, end - now())))) throw signal.reason!!
                    if (every != null && now() < end) job.progress(Num.of(++step))
                }
                mapOf("slept" to Num.of(ms))
            },
    )

// ── Signing ─────────────────────────────────────────────────────────────

fun hmac(key: String, payload: ByteArray): ByteArray {
    val mac = Mac.getInstance("HmacSHA256")
    mac.init(SecretKeySpec(utf8(key), "HmacSHA256"))
    return mac.doFinal(payload)
}

fun payloadOf(t: String, direction: String, body: ByteArray): ByteArray = utf8("$t.${if (direction == "request") "q" else "r"}.") + body

fun isIdToken(body: ByteArray): Boolean =
    body.size in 1..200 && body.all { it >= 0 } && ID.matches(String(body, Charsets.US_ASCII))

/** Signs a body or, with body null, a bodyless request's id. The first secret signs. */
fun sign(body: ByteArray?, direction: String, secrets: List<String>, nowMs: Long, id: String?): String {
    val t = Math.floorDiv(nowMs, 1000).toString()
    return "t=$t,v1=" + HexFormat.of().formatHex(hmac(secrets[0], payloadOf(t, direction, body ?: utf8(id ?: ""))))
}

class Parsed(val t: String, val macs: List<ByteArray>)

fun parseSignature(header: String?): Parsed? {
    if (header == null || header.length > 1024) return null
    var t: String? = null
    val macs = ArrayList<ByteArray>()
    for (element in header.split(",")) {
        val equals = element.indexOf('=')
        if (equals < 0) return null
        val name = element.substring(0, equals).trim()
        val value = element.substring(equals + 1).trim()
        when {
            name == "t" -> {
                if (t != null || !Regex("[0-9]{1,12}").matches(value)) return null
                t = value
            }
            name == "v1" -> {
                if (!Regex("[0-9a-fA-F]{64}").matches(value) || macs.size == 8) return null
                macs.add(HexFormat.of().parseHex(value))
            }
            !Regex("[a-z][a-z0-9]*").matches(name) -> return null
        }
        // Another scheme's element (v2=) is skipped.
    }
    return if (t == null || macs.isEmpty()) null else Parsed(t, macs)
}

/** Why a signature was refused: a protocol code, its detail, and for a stale one the skew. */
class Refusal(val code: String, val detail: String, val skewMs: Long? = null)

/** Each accepted signature's MAC, held until its t leaves the window. */
val SEEN = HashMap<String, Long>()

/** null when the signature verifies, else why not. */
fun verify(body: ByteArray?, header: String?, direction: String, secrets: List<String>, nowMs: Long, id: String?, remember: Boolean): Refusal? {
    val parsed = parseSignature(header) ?: return Refusal("SIGNATURE_MISSING", "No bun-jobs-signature header, or one that does not parse")
    val signed: ByteArray
    if (body == null) {
        if (id == null || !ID.matches(id)) {
            return Refusal("SIGNATURE_MISSING", "A bodyless request is signed over its bun-jobs-id, and it has none")
        }
        signed = utf8(id)
    } else {
        if (isIdToken(body)) return Refusal("SIGNATURE_INVALID", "A body that is a bare id token is refused")
        signed = body
    }
    val payload = payloadOf(parsed.t, direction, signed)
    var matched = false
    var nonce = ""
    for ((index, secret) in secrets.withIndex()) {
        if (matched) break
        val expected = hmac(secret, payload)
        if (index == 0) nonce = HexFormat.of().formatHex(expected)
        if (parsed.macs.any { MessageDigest.isEqual(expected, it) }) matched = true
    }
    if (!matched) return Refusal("SIGNATURE_INVALID", "The signature matches no configured key")
    val t = parsed.t.toLong()
    val skew = nowMs - t * 1000
    if (kotlin.math.abs(skew) > WINDOW_MS) {
        return Refusal("SIGNATURE_TIMESTAMP", "The signature is ${Math.round(skew / 1000.0)} s from this clock", skew)
    }
    if (remember) {
        synchronized(SEEN) {
            SEEN.values.removeIf { it <= nowMs }
            if (SEEN.containsKey(nonce)) return Refusal("REPLAYED", "This signature was already used")
            SEEN[nonce] = t * 1000 + WINDOW_MS + 1
        }
    }
    return null
}

fun frame(sid: String, seq: Long, json: String, secret: String, dir: String, ack: Long): String {
    val mac = hmac(secret, utf8("BJ1\n$sid\n$dir\n$seq\n$ack\n$json"))
    return "BJ1 $seq $ack ${Base64.getUrlEncoder().withoutPadding().encodeToString(mac)} $json"
}

fun sha256Hex(text: String): String = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(utf8(text)))

// ── The store, the attempts, the streams ────────────────────────────────

/** A JSON object as the executor builds and reads it. */
typealias Obj = Map<String, Any?>

fun obj(vararg entries: Pair<String, Any?>): MutableMap<String, Any?> = linkedMapOf(*entries)

/** A JSON value as an object, or null when it is not one. */
@Suppress("UNCHECKED_CAST")
fun asObj(value: Any?): Obj? = value as? Obj

fun str(map: Obj, key: String): String = map[key] as String

fun num(map: Obj, key: String): Long = (map[key] as Num).safeLong()!!

/** One lock for the decisions that must not interleave: slots, fences, records. */
val LOCK = Any()

class Entry(val value: Any?, val expiresAt: Long)

val STORE = HashMap<String, Entry>()
val CONTROLLERS = ConcurrentHashMap<String, Signal>()
val IN_PROGRESS = HashMap<String, CompletableFuture<Obj>>()
val WATCHERS = ConcurrentHashMap<String, MutableSet<Watch>>()
val STREAMS = ConcurrentHashMap<String, StreamLog>()
var inFlight = 0
var open = 0

@Volatile
var draining = false

@Volatile
var onRelease: () -> Unit = {}

fun storeGet(key: String, at: Long): Any? {
    val entry = STORE[key]
    if (entry == null || entry.expiresAt <= at) {
        STORE.remove(key)
        return null
    }
    return entry.value
}

fun attemptId(ns: String, queue: String, job: String, attempt: Long): String = Json.write(listOf(ns, queue, job, Num.of(attempt)))

fun fenceAt(fence: String): Long = fence.substring(fence.lastIndexOf(':') + 1).toLong()

/** Negative when a is the older claim; null when two claims at one instant cannot be ordered. */
fun compareFences(a: String, b: String): Long? {
    if (a == b) return 0
    val left = fenceAt(a)
    val right = fenceAt(b)
    return if (left == right) null else left - right
}

fun capacity(): Obj =
    synchronized(LOCK) {
        obj("inFlight" to Num.of(inFlight), "max" to Num.of(MAX_CONCURRENCY), "accepting" to (!draining && inFlight < MAX_CONCURRENCY))
    }

fun rejected(job: Obj, code: String, retryAfter: Long?): Obj {
    val out = obj("op" to "rejected", "job" to job["id"], "attempt" to job["attempt"], "fence" to job["fence"], "code" to code)
    if (retryAfter != null) out["retryAfterMs"] = Num.of(retryAfter)
    return out
}

fun serializeError(error: Throwable): Obj {
    val name = error.javaClass.simpleName.takeUnless { it == "Exception" || it.isEmpty() } ?: "Error"
    return obj("name" to name, "message" to (error.message ?: ""))
}

fun budgetOf(envelope: Obj, job: Obj): Long {
    var budget = MAX_DURATION_MS.toLong()
    if (job["timeoutMs"] != null) {
        val timeout = num(job, "timeoutMs")
        if (timeout in 1 until budget) budget = timeout
    }
    return maxOf(0, minOf(budget, num(envelope, "deadlineAt") - num(envelope, "now")))
}

/** Hears an attempt start and its progress and logs, for a stream. */
interface Watch {
    fun started(duplicate: Boolean)

    fun event(kind: String, value: Any?, at: Long)
}

val OUT = Any()

fun report(line: Obj) {
    synchronized(OUT) {
        println(Json.write(line))
        System.out.flush()
    }
}

fun daemon(run: Runnable): Thread = Thread(run).apply { isDaemon = true }

/** Runs one attempt in a reserved slot; answers at the first of its return, its time, or a cancel. */
fun execute(envelope: Obj, job: Obj, handler: Handler, release: () -> Unit): Obj {
    val ref = attemptId(str(envelope, "namespace"), str(envelope, "queue"), str(job, "id"), num(job, "attempt"))
    val signal = Signal()
    CONTROLLERS[ref] = signal
    val heard = WATCHERS.computeIfAbsent(ref) { ConcurrentHashMap.newKeySet() }
    heard.forEach { it.started(false) }
    val started = now()
    val logs = ArrayList<Any?>()
    var progress: Any? = null
    var over = false
    report(obj("ran" to job["name"], "job" to job["id"], "attempt" to job["attempt"], "at" to Num.of(started)))
    val api =
        object : Job {
            override val id get() = str(job, "id")
            override val name get() = str(job, "name")
            override val data get() = job["data"]
            override val attempt get() = num(job, "attempt")

            override fun log(line: String) {
                synchronized(logs) {
                    if (!over) {
                        val at = now()
                        logs.add(obj("at" to Num.of(at), "line" to line))
                        heard.forEach { it.event("log", line, at) }
                    }
                }
            }

            override fun progress(value: Any?) {
                synchronized(logs) {
                    if (!over) {
                        progress = value ?: Num("0")
                        heard.forEach { it.event("progress", value, now()) }
                    }
                }
            }
        }
    val settled = CompletableFuture<Obj>()
    fun base(): MutableMap<String, Any?> =
        synchronized(logs) {
            val out = obj("job" to job["id"], "attempt" to job["attempt"], "fence" to job["fence"], "durationMs" to Num.of(now() - started))
            progress?.let { out["progress"] = it }
            if (logs.isNotEmpty()) out["logs"] = ArrayList(logs)
            out
        }
    fun failure(error: Throwable): Obj {
        val out = obj("op" to "fail")
        out.putAll(base())
        out["status"] = if (error is UnrecoverableJobError) "failed-fatal" else "failed"
        out["error"] = serializeError(error)
        return out
    }
    fun settle(outcome: Obj) {
        synchronized(logs) {
            if (settled.isDone) return
            over = true
            settled.complete(outcome)
        }
    }
    val ms = budgetOf(envelope, job)
    if (ms <= 0) signal.abort(JobTimeoutError(0))
    signal.onAbort { settle(failure(signal.reason!!)) }
    val timer = Executors.newSingleThreadScheduledExecutor { daemon(it) }
    timer.schedule({ signal.abort(JobTimeoutError(ms)) }, ms, TimeUnit.MILLISECONDS)
    daemon {
        try {
            if (!signal.aborted) {
                val result = handler.run(api, signal)
                val out = obj("op" to "result")
                out.putAll(base())
                out["status"] = "completed"
                if (result != null) out["result"] = Json.parse(Json.write(result))
                settle(out)
            }
        } catch (error: Throwable) {
            settle(failure(error))
        } finally {
            release()
            CONTROLLERS.remove(ref, signal)
        }
    }.start()
    val outcome = settled.get()
    timer.shutdownNow()
    WATCHERS.remove(ref, heard)
    return outcome
}

fun bounded(value: Any?, fallback: Long, max: Long): Long? {
    if (value == null) return fallback
    return (value as? Num)?.safeLong()?.takeIf { it in 0..max }
}

val CANARY_HANDLER =
    Handler { job, signal ->
        val data = job.data
        val steps = bounded(field(data, "steps"), 3, 10)
        val stepMs = bounded(field(data, "stepMs"), 100, 1_000)
        val nonce = field(data, "nonce")
        if (data !is Map<*, *> || nonce !is String || nonce.length > 128 || steps == null || stepMs == null) {
            throw UnrecoverableJobError("A canary's data is { nonce: string (≤ 128), steps?: 0–10, stepMs?: 0–1000 }")
        }
        for (step in 1..steps) {
            signal.waitFor(stepMs)
            job.progress(Num.of(Math.round(step * 100.0 / steps)))
        }
        job.log("canary $nonce")
        obj("nonce" to nonce, "checks" to listOf<Any?>())
    }

/** One job of an invoke: refused, joined, answered from memory, or run. */
fun runJob(envelope: Obj, job: Obj, watch: Watch?): Obj {
    val name = str(job, "name")
    val isRun = envelope["kind"] == "run"
    val isCanary = !isRun && name == CANARY
    val handler =
        (if (isRun) null else if (isCanary) CANARY_HANDLER else HANDLERS[name])
            ?: return obj(
                "op" to "fail",
                "job" to job["id"],
                "attempt" to job["attempt"],
                "fence" to job["fence"],
                "status" to "handler-not-found",
                "error" to
                    obj(
                        "name" to "HandlerNotFoundError",
                        "message" to "No ${if (isRun) "run handler for runner \"$name\"" else "handler for \"$name\""} on this executor",
                    ),
            )
    val ref = attemptId(str(envelope, "namespace"), str(envelope, "queue"), str(job, "id"), num(job, "attempt"))
    val key = str(job, "idempotencyKey")
    val pending = CompletableFuture<Obj>()
    var heard: MutableSet<Watch>? = null
    val joined: CompletableFuture<Obj>?
    synchronized(LOCK) {
        joined = if (isCanary) null else IN_PROGRESS[key]
        when {
            joined != null -> {
                heard = if (watch == null) null else WATCHERS[ref]
                if (watch != null) heard?.add(watch)
            }
            draining -> return rejected(job, "DRAINING", 0)
            inFlight >= MAX_CONCURRENCY -> return rejected(job, "BUSY", RETRY_AFTER_MS)
            else -> {
                inFlight++
                if (!isCanary) IN_PROGRESS[key] = pending
            }
        }
    }
    if (joined != null) {
        // A redelivery of an attempt in progress here joins it, holding no slot.
        watch?.started(true)
        try {
            val out = LinkedHashMap(joined.get())
            out["job"] = job["id"]
            out["attempt"] = job["attempt"]
            return out
        } finally {
            if (watch != null) heard?.remove(watch)
        }
    }
    var released = false
    val release = {
        val first =
            synchronized(LOCK) {
                if (released) {
                    false
                } else {
                    released = true
                    inFlight--
                    true
                }
            }
        if (first) onRelease()
    }
    try {
        val outcome = runReserved(envelope, job, handler, release, watch, ref, isCanary)
        pending.complete(outcome)
        return outcome
    } catch (error: Exception) {
        pending.completeExceptionally(error)
        throw error
    } finally {
        synchronized(LOCK) { IN_PROGRESS.remove(key, pending) }
    }
}

fun runReserved(envelope: Obj, job: Obj, handler: Handler, release: () -> Unit, watch: Watch?, ref: String, isCanary: Boolean): Obj {
    fun subscribe() {
        if (watch != null) WATCHERS.computeIfAbsent(ref) { ConcurrentHashMap.newKeySet() }.add(watch)
    }
    // The canary writes nothing durable, so it is neither fenced nor remembered.
    if (isCanary) {
        subscribe()
        return execute(envelope, job, handler, release)
    }
    val at = now()
    val fenceKey = "f:" + Json.write(listOf(envelope["namespace"], envelope["queue"], job["id"]))
    val attemptKey = "a:" + str(job, "idempotencyKey")
    val fence = str(job, "fence")
    synchronized(LOCK) {
        val stored = storeGet(fenceKey, at) as String?
        val order = stored?.let { compareFences(fence, it) }
        if (order != null && order < 0) {
            release()
            return rejected(job, "STALE_FENCE", null)
        }
        // Two claims at one instant cannot be ordered: let through, never stored.
        if (stored == null || order != null) STORE[fenceKey] = Entry(fence, at + IDEMPOTENCY_TTL_MS)
        val before = asObj(storeGet(attemptKey, at))
        if (before != null && before["kind"] == "done") {
            release()
            val out = LinkedHashMap(asObj(before["outcome"])!!)
            out["job"] = job["id"]
            out["attempt"] = job["attempt"]
            return out
        }
        val runningUntil = at + budgetOf(envelope, job) + RUNNING_GRACE_MS
        STORE[attemptKey] = Entry(mapOf("kind" to "running"), runningUntil)
        STORE["s:$ref"] = Entry(str(job, "idempotencyKey"), maxOf(runningUntil, at + IDEMPOTENCY_TTL_MS))
    }
    subscribe()
    val outcome = execute(envelope, job, handler, release)
    val retained = LinkedHashMap(outcome)
    retained.remove("job")
    retained.remove("attempt")
    val done = now()
    synchronized(LOCK) {
        STORE[attemptKey] = Entry(obj("kind" to "done", "outcome" to retained), done + IDEMPOTENCY_TTL_MS)
        STORE["s:$ref"] = Entry(str(job, "idempotencyKey"), done + IDEMPOTENCY_TTL_MS)
    }
    return outcome
}

fun refHead(ref: Obj): MutableMap<String, Any?> {
    val queue = asObj(ref["queue"])!!
    return obj("queue" to obj("ns" to queue["ns"], "queue" to queue["queue"]), "job" to ref["job"], "attempt" to ref["attempt"])
}

fun refId(ref: Obj): String {
    val queue = asObj(ref["queue"])!!
    return attemptId(str(queue, "ns"), str(queue, "queue"), str(ref, "job"), num(ref, "attempt"))
}

fun statusOf(ref: Obj): Obj {
    val out = refHead(ref)
    val key = refId(ref)
    val record =
        synchronized(LOCK) {
            val alias = storeGet("s:$key", now()) as String?
            if (alias == null) null else asObj(storeGet("a:$alias", now()))
        }
    when {
        record != null && record["kind"] == "done" -> {
            out["state"] = "done"
            out["outcome"] = record["outcome"]
        }
        record != null || CONTROLLERS.containsKey(key) -> out["state"] = "running"
        else -> out["state"] = "unknown"
    }
    return out
}

fun cancelJobs(refs: List<*>, reason: Any?): List<Any?> =
    refs.map { item ->
        val ref = asObj(item)!!
        val signal = CONTROLLERS[refId(ref)]
        val cancelled = signal != null && !signal.aborted
        if (cancelled) signal.abort(AbortError("Cancelled by the gateway" + if (reason == null) "" else " ($reason)"))
        refHead(ref).apply { put("cancelled", cancelled) }
    }

/** One answer a stream writes to. */
class StreamReader(private val out: OutputStream, val format: String) {
    @Volatile
    var dead = false
        private set

    fun write(text: String) {
        if (dead) return
        try {
            out.write(utf8(text))
            out.flush()
        } catch (gone: IOException) {
            dead = true
        }
    }
}

fun chunk(format: String, seq: Long, op: String, line: String): String =
    if (format == "sse") "id: $seq\nevent: $op\ndata: $line\n\n" else "$line\n"

/** One streamed invoke's frames, numbered and MAC'd, kept a minute for a re-attach. */
class StreamLog(private val sid: String) {
    var seq = 0L
        private set
    var dropped = 0L
        private set

    @Volatile
    var endedAt: Long? = null
        private set
    private val frames = ArrayList<Triple<Long, String, String>>()
    private var bytes = 0L
    private val readers = LinkedHashSet<StreamReader>()
    private val ended = CountDownLatch(1)

    @Synchronized
    fun write(message: Obj) {
        if (endedAt != null) return
        seq++
        val op = message["op"] as String
        val line = frame(sid, seq, Json.write(message), SECRETS[0], "e", 0)
        frames.add(Triple(seq, op, line))
        bytes += line.length
        while (bytes > STREAM_RETAINED_BYTES && frames.size > 1) {
            val gone = frames.removeAt(0)
            bytes -= gone.third.length
            dropped = gone.first
        }
        for (reader in readers) reader.write(chunk(reader.format, seq, op, line))
    }

    @Synchronized
    fun end() {
        if (endedAt == null) endedAt = now()
        ended.countDown()
    }

    @Synchronized
    fun attach(reader: StreamReader, after: Long): Boolean {
        if (after > seq || after < dropped) return false
        if (reader.format == "sse") reader.write(": open\n\n")
        for ((number, op, line) in frames) if (number > after) reader.write(chunk(reader.format, number, op, line))
        if (endedAt == null) readers.add(reader)
        return true
    }

    @Synchronized
    fun detach(reader: StreamReader) {
        readers.remove(reader)
    }

    /** Holds the answer open until the stream ends or its reader goes. */
    fun follow(reader: StreamReader) {
        while (!ended.await(200, TimeUnit.MILLISECONDS) && !reader.dead) {
            // Waiting.
        }
        detach(reader)
    }
}

fun sweepStreams() {
    val at = now()
    STREAMS.values.removeIf { log -> log.endedAt?.let { at - it > STREAM_LINGER_MS } ?: false }
}

fun negotiateStream(accept: String?): String? {
    if (accept.isNullOrEmpty()) return null
    val weights = hashMapOf("text/event-stream" to 0.0, "application/x-ndjson" to 0.0, "application/json" to 0.0)
    for (range in accept.split(",")) {
        val parts = range.split(";")
        val type = parts[0].trim().lowercase()
        var q = 1.0
        for (param in parts.drop(1)) {
            val pair = param.split("=", limit = 2)
            if (pair[0].trim().equals("q", ignoreCase = true)) {
                q = if (pair.size > 1) pair[1].trim().toDoubleOrNull() ?: 0.0 else 0.0
                if (!(q >= 0 && q <= 1)) q = 0.0
            }
        }
        weights[type]?.let { weights[type] = maxOf(it, q) }
    }
    val sse = weights.getValue("text/event-stream")
    val ndjson = weights.getValue("application/x-ndjson")
    val json = weights.getValue("application/json")
    if (sse > 0 && sse >= ndjson && sse > json) return "sse"
    return if (ndjson > 0 && ndjson > json) "ndjson" else null
}

fun streamInvoke(exchange: HttpExchange, envelope: Obj, format: String, reply: String) {
    sweepStreams()
    val sid = str(envelope, "id")
    val log = StreamLog(sid)
    STREAMS[sid] = log
    startStream(exchange, format, reply)
    val reader = StreamReader(exchange.responseBody, format)
    log.attach(reader, 0)
    val running = ConcurrentHashMap<String, Any>()
    val beat = Executors.newSingleThreadScheduledExecutor { daemon(it) }
    val every = minOf(HEARTBEAT_MS.toLong(), STREAM_HEARTBEAT_CAP_MS)
    beat.scheduleAtFixedRate(
        { log.write(obj("op" to "heartbeat", "running" to ArrayList(running.values), "capacity" to capacity(), "at" to Num.of(now()))) },
        every,
        every,
        TimeUnit.MILLISECONDS,
    )
    val jobs = envelope["jobs"] as List<*>
    val threads =
        jobs.mapIndexed { position, item ->
            val job = asObj(item)!!
            val jobId = str(job, "id")
            daemon {
                var pseq = 0L
                var streamed = false
                val watch =
                    object : Watch {
                        override fun started(duplicate: Boolean) {
                            streamed = true
                            running[jobId] = obj("job" to jobId, "attempt" to job["attempt"], "since" to Num.of(now()))
                            val message = obj("op" to "accepted", "job" to jobId, "attempt" to job["attempt"], "fence" to job["fence"])
                            if (duplicate) message["duplicate"] = true
                            message["at"] = Num.of(now())
                            log.write(message)
                        }

                        override fun event(kind: String, value: Any?, at: Long) {
                            if (kind == "progress") {
                                log.write(
                                    obj("op" to "progress", "job" to jobId, "attempt" to job["attempt"], "pseq" to Num.of(++pseq), "progress" to value, "at" to Num.of(at)),
                                )
                            } else {
                                log.write(
                                    obj("op" to "log", "job" to jobId, "attempt" to job["attempt"], "level" to "info", "message" to value, "at" to Num.of(at)),
                                )
                            }
                        }
                    }
                val outcome = if (position < MAX_BATCH) runJob(envelope, job, watch) else rejected(job, "BUSY", 0)
                running.remove(jobId)
                val sent = LinkedHashMap(outcome)
                // Lines already sent as frames are not sent twice.
                if (streamed) sent.remove("logs")
                sent["at"] = Num.of(now())
                log.write(sent)
            }.also { it.start() }
        }
    threads.forEach { it.join() }
    beat.shutdownNow()
    log.write(obj("op" to "close", "code" to "COMPLETE", "at" to Num.of(now())))
    log.end()
    log.detach(reader)
    exchange.close()
}

// ── Validation ──────────────────────────────────────────────────────────

/** The issues with a request message, empty when it fits its op's schema. */
fun validate(message: Obj): List<Any?> {
    val issues = ArrayList<Any?>()
    fun fail(path: String, text: String) {
        issues.add(obj("target" to "body", "path" to path, "message" to text))
    }
    fun whole(value: Any?, min: Long): Boolean = (value as? Num)?.safeLong()?.let { it >= min } ?: false
    fun ident(value: Any?, path: String, max: Int = Int.MAX_VALUE) {
        if (value !is String || value.isEmpty() || value.length > max) fail(path, "Expected a non-empty string")
    }
    fun number(value: Any?, path: String, min: Long) {
        if (!whole(value, min)) fail(path, "Expected a whole number of at least $min")
    }
    fun refs(value: Any?, path: String) {
        if (value !is List<*> || value.isEmpty()) {
            fail(path, "Expected a non-empty array")
            return
        }
        value.forEachIndexed { index, item ->
            val at = "$path.$index"
            val ref = item as? Map<*, *>
            val queue = ref?.get("queue") as? Map<*, *>
            if (ref == null || queue == null) {
                fail(at, "Expected { queue: { ns, queue }, job, attempt }")
            } else {
                ident(queue["ns"], "$at.queue.ns")
                ident(queue["queue"], "$at.queue.queue")
                ident(ref["job"], "$at.job", 191)
                number(ref["attempt"], "$at.attempt", 1)
            }
        }
    }
    if ((message["v"] as? Num)?.safeLong() != 1L) fail("v", "Expected 1")
    ident(message["id"], "id")
    if (message.containsKey("at")) number(message["at"], "at", 0)
    when (message["op"]) {
        "invoke" -> {
            number(message["now"], "now", 0)
            number(message["deadlineAt"], "deadlineAt", 0)
            ident(message["namespace"], "namespace")
            ident(message["queue"], "queue")
            val worker = message["worker"] as? Map<*, *>
            if (worker == null) {
                fail("worker", "Expected { id, key }")
            } else {
                ident(worker["id"], "worker.id")
                ident(worker["key"], "worker.key")
            }
            if (message.containsKey("kind") && message["kind"] != "job" && message["kind"] != "run") fail("kind", "Expected \"job\" or \"run\"")
            val jobs = message["jobs"] as? List<*>
            if (jobs == null || jobs.isEmpty()) {
                fail("jobs", "Expected a non-empty array")
                return issues
            }
            jobs.forEachIndexed { index, item ->
                val at = "jobs.$index"
                val job = asObj(item)
                if (job == null) {
                    fail(at, "Expected an object")
                    return@forEachIndexed
                }
                ident(job["id"], "$at.id", 191)
                ident(job["name"], "$at.name")
                number(job["attempt"], "$at.attempt", 1)
                number(job["delivery"], "$at.delivery", 1)
                ident(job["idempotencyKey"], "$at.idempotencyKey")
                val fence = job["fence"]
                if (fence !is String || fence.length > 256 || !FENCE.matches(fence)) fail("$at.fence", "Expected <token>:<claimedAt>")
                for ((key, min) in listOf("maxAttempts" to 1L, "createdAt" to 0L, "timeoutMs" to 0L)) {
                    if (job.containsKey(key)) number(job[key], "$at.$key", min)
                }
                if (job.containsKey("priority") && (job["priority"] as? Num)?.safeLong() == null) fail("$at.priority", "Expected a whole number")
                if (job["repeatKey"] != null && job["repeatKey"] !is String) fail("$at.repeatKey", "Expected a string or null")
                val parent = job["parent"]
                if (parent != null && !(parent is Map<*, *> && parent["queue"] is String && parent["id"] is String)) {
                    fail("$at.parent", "Expected { queue, id } or null")
                }
            }
        }
        "cancel" -> {
            refs(message["jobs"], "jobs")
            if (message.containsKey("reason") && message["reason"] !in listOf("timeout", "lock-lost", "closing", "cancelled")) {
                fail("reason", "Expected timeout, lock-lost, closing or cancelled")
            }
        }
        "status" -> refs(message["jobs"], "jobs")
    }
    return issues
}

// ── Answers and routes ──────────────────────────────────────────────────

val TITLES =
    mapOf(
        "UNSUPPORTED_OP" to "Unsupported operation",
        "UNSUPPORTED_PROTOCOL" to "Unsupported protocol version",
        "SIGNATURE_MISSING" to "Signature missing or malformed",
        "SIGNATURE_INVALID" to "Signature invalid",
        "SIGNATURE_TIMESTAMP" to "Signature outside the replay window",
        "REPLAYED" to "Request replayed",
        "TOO_LARGE" to "Message too large",
        "VALIDATION" to "Message validation failed",
        "ATTEMPT_UNKNOWN" to "Attempt unknown",
        "INTERNAL" to "Internal executor error",
    )

/** True when `error`, or one of its causes, says the peer closed the connection: a worker that gave up on an answer. */
fun peerGone(error: Throwable): Boolean {
    var cause: Throwable? = error
    while (cause != null) {
        if (cause is IOException && cause.message?.let { it in PEER_GONE } == true) return true
        cause = cause.cause
    }
    return false
}

/** What the JDK says when a write meets a connection its peer closed. */
val PEER_GONE = setOf("Broken pipe", "Connection reset by peer", "Connection reset")

fun echoable(id: String?): String = if (id != null && ID.matches(id)) id else ""

/** Sends JSON; signed once `signed` is the authenticated request's id (or ""), never before. */
fun send(exchange: HttpExchange, status: Int, body: Any?, signed: String?, type: String = "application/json", extra: Map<String, String> = mapOf()) {
    val text = utf8(Json.write(body))
    val headers = exchange.responseHeaders
    headers.set("content-type", type)
    headers.set("cache-control", "no-store")
    headers.set("bun-jobs-protocol", "1")
    extra.forEach { (name, value) -> headers.set(name, value) }
    if (signed != null) {
        headers.set("bun-jobs-signature", sign(text, "response", SECRETS, now(), null))
        if (signed.isNotEmpty()) headers.set("bun-jobs-id", signed)
    }
    if (exchange.requestMethod.equals("HEAD", ignoreCase = true)) {
        headers.set("content-length", text.size.toString())
        exchange.sendResponseHeaders(status, -1)
    } else {
        exchange.sendResponseHeaders(status, text.size.toLong())
        exchange.responseBody.write(text)
    }
    exchange.close()
}

fun problem(exchange: HttpExchange, status: Int, code: String, signed: String?, extras: Obj, headers: Map<String, String> = mapOf()) {
    val body = obj("type" to "urn:bun-jobs:error:$code", "title" to (TITLES[code] ?: code), "status" to Num.of(status), "code" to code)
    body.putAll(extras)
    send(exchange, status, body, signed, "application/problem+json", headers)
}

fun problem(exchange: HttpExchange, status: Int, code: String, signed: String?, detail: String) = problem(exchange, status, code, signed, obj("detail" to detail))

fun startStream(exchange: HttpExchange, format: String, reply: String) {
    val headers = exchange.responseHeaders
    headers.set("content-type", if (format == "sse") "text/event-stream; charset=utf-8" else "application/x-ndjson; charset=utf-8")
    headers.set("cache-control", "no-cache, no-transform")
    headers.set("x-accel-buffering", "no")
    headers.set("bun-jobs-protocol", "1")
    if (reply.isNotEmpty()) headers.set("bun-jobs-id", reply)
    exchange.sendResponseHeaders(200, 0)
}

fun route(exchange: HttpExchange) {
    val path = exchange.requestURI.rawPath
    val mounted = MOUNT.isEmpty() || path == MOUNT || path.startsWith("$MOUNT/") || path == "/healthz" || path == "/readyz"
    if (!mounted) {
        val detail = "The remote executor is mounted at ${MOUNT.ifEmpty { "/" }}"
        send(exchange, 404, obj("type" to "about:blank", "title" to "Not Found", "status" to Num.of(404), "detail" to detail), null, "application/problem+json")
        return
    }
    val method = exchange.requestMethod.uppercase()
    if (method == "GET" || method == "HEAD") {
        val trimmed = path.replace(Regex("/+$"), "")
        val segment = trimmed.substring(trimmed.lastIndexOf('/') + 1)
        val stream = queryParam(exchange.requestURI.rawQuery, "stream")
        when {
            stream != null -> reattach(exchange, stream)
            segment == "healthz" -> send(exchange, 200, obj("ok" to true), null)
            segment == "readyz" -> {
                val busy = synchronized(LOCK) { inFlight >= MAX_CONCURRENCY }
                when {
                    draining -> send(exchange, 503, obj("ready" to false, "reason" to "draining"), null)
                    busy -> send(exchange, 503, obj("ready" to false, "reason" to "busy"), null)
                    else -> send(exchange, 200, obj("ready" to true), null)
                }
            }
            else -> handshake(exchange)
        }
        return
    }
    if (method != "POST") {
        problem(exchange, 405, "UNSUPPORTED_OP", null, obj("detail" to "GET answers the handshake; every other operation is a POST"), mapOf("allow" to "GET, HEAD, POST"))
        return
    }
    post(exchange)
}

fun queryParam(query: String?, name: String): String? {
    if (query == null) return null
    for (pair in query.split("&")) {
        val parts = pair.split("=", limit = 2)
        if (URLDecoder.decode(parts[0], Charsets.UTF_8) == name) return if (parts.size > 1) URLDecoder.decode(parts[1], Charsets.UTF_8) else ""
    }
    return null
}

fun handshake(exchange: HttpExchange) {
    val header = exchange.requestHeaders.getFirst("bun-jobs-signature")
    val id = exchange.requestHeaders.getFirst("bun-jobs-id")
    val authenticated: Boolean? = if (header == null) null else verify(null, header, "request", SECRETS, now(), id, true) == null
    val document =
        obj(
            "v" to Num.of(1),
            "op" to "handshake",
            "protocols" to listOf(Num.of(1)),
            "authenticated" to authenticated,
            "maxBatch" to Num.of(MAX_BATCH),
            "maxDurationMs" to Num.of(MAX_DURATION_MS),
            "now" to Num.of(now()),
        )
    if (authenticated != true) {
        send(exchange, 200, document, null)
        return
    }
    val features = linkedMapOf<String, Any?>()
    for (feature in listOf("cancel", "health", "canary", "replay-protection", "progress-stream", "stream-resume", "idempotency", "fencing", "attempt-status")) {
        features[feature] = "v1"
    }
    document["name"] = NAME
    document["runtime"] = "kotlin/${KotlinVersion.CURRENT} java/${System.getProperty("java.version")}"
    document["sdk"] = SDK
    document["names"] = ArrayList<Any?>(HANDLERS.keys)
    document["maxBodyBytes"] = Num.of(MAX_BODY_BYTES)
    document["features"] = features
    document["secretHash"] = sha256Hex(SECRETS[0])
    send(exchange, 200, document, echoable(id))
}

fun reattach(exchange: HttpExchange, sid: String) {
    val headers = exchange.requestHeaders
    val id = headers.getFirst("bun-jobs-id")
    val after = headers.getFirst("last-event-id")?.trim() ?: ""
    if (id == null || !ID.matches(id)) {
        problem(exchange, 401, "SIGNATURE_MISSING", null, "A re-attach needs a bun-jobs-id")
        return
    }
    val last = after.ifEmpty { "0" }
    val base = utf8("BJ1-REATTACH\n$sid\n$last\n$id")
    val refused = verify(base, headers.getFirst("bun-jobs-signature"), "request", SECRETS, now(), null, true)
    if (refused != null) {
        problem(exchange, 401, refused.code, null, refused.detail)
        return
    }
    sweepStreams()
    val log = STREAMS[sid]
    val format = negotiateStream(headers.getFirst("accept")) ?: "sse"
    if (log == null || !Regex("0|[1-9][0-9]{0,15}").matches(last) || last.toLong() > log.seq || last.toLong() < log.dropped) {
        problem(exchange, 404, "ATTEMPT_UNKNOWN", id, "This executor does not hold that stream from there")
        return
    }
    startStream(exchange, format, id)
    val reader = StreamReader(exchange.responseBody, format)
    if (log.attach(reader, last.toLong())) log.follow(reader)
    exchange.close()
}

/** The body, or null past the limit. */
fun readBody(exchange: HttpExchange): ByteArray? {
    val declared = exchange.requestHeaders.getFirst("content-length")?.trim()?.toLongOrNull()
    if (declared != null && declared > MAX_BODY_BYTES) return null
    val input = exchange.requestBody
    val out = ByteArrayOutputStream()
    val buffer = ByteArray(16_384)
    while (true) {
        val read = input.read(buffer)
        if (read <= 0) break
        out.write(buffer, 0, read)
        if (out.size() > MAX_BODY_BYTES) return null
    }
    return out.toByteArray()
}

/** The protocol header, the size, the signature, JSON, the version, the schema, then the op. */
fun post(exchange: HttpExchange) {
    val headers = exchange.requestHeaders
    val version = headers.getFirst("bun-jobs-protocol")
    val unsupported = obj("detail" to "This executor speaks protocol 1", "supported" to listOf(Num.of(1)))
    if (version != null && version.trim() != "1") {
        problem(exchange, 400, "UNSUPPORTED_PROTOCOL", null, unsupported)
        return
    }
    val raw = readBody(exchange)
    if (raw == null) {
        problem(exchange, 413, "TOO_LARGE", null, obj("detail" to "The body is larger than $MAX_BODY_BYTES bytes"), mapOf("connection" to "close"))
        return
    }
    val refused = verify(raw, headers.getFirst("bun-jobs-signature"), "request", SECRETS, now(), null, true)
    if (refused != null) {
        val extras = obj("detail" to refused.detail)
        refused.skewMs?.let { extras["context"] = obj("skewMs" to Num.of(it)) }
        problem(exchange, 401, refused.code, null, extras)
        return
    }
    val signed = echoable(headers.getFirst("bun-jobs-id"))
    val message =
        try {
            val decoder = Charsets.UTF_8.newDecoder().onMalformedInput(CodingErrorAction.REPORT).onUnmappableCharacter(CodingErrorAction.REPORT)
            Json.parse(decoder.decode(ByteBuffer.wrap(raw)).toString())
        } catch (error: Exception) {
            if (error !is JsonError && error !is CharacterCodingException) throw error
            val issue = obj("target" to "body", "path" to "", "message" to "Not valid JSON")
            problem(exchange, 400, "VALIDATION", signed, obj("detail" to "The body is not UTF-8 JSON", "issues" to listOf(issue)))
            return
        }
    val version1 = (asObj(message)?.get("v") as? Num)?.let { it.safeLong() == 1L }
    if (version1 == false) {
        problem(exchange, 400, "UNSUPPORTED_PROTOCOL", signed, unsupported)
        return
    }
    val envelope = asObj(message)
    if (envelope == null) {
        val issue = obj("target" to "body", "path" to "", "message" to "Expected an object")
        problem(exchange, 400, "VALIDATION", signed, obj("detail" to "The message is not an object", "issues" to listOf(issue)))
        return
    }
    val op = envelope["op"]
    if (op !in listOf("invoke", "cancel", "ping", "health", "status")) {
        val what = if (op is String) "\"$op\"" else "a message without an op"
        problem(exchange, 400, "UNSUPPORTED_OP", signed, "This executor does not accept $what")
        return
    }
    val issues = validate(envelope)
    if (issues.isNotEmpty()) {
        problem(exchange, 400, "VALIDATION", signed, obj("detail" to "The message does not match its op's schema", "issues" to issues))
        return
    }
    val reply = echoable(str(envelope, "id"))
    dispatch(exchange, envelope, reply.ifEmpty { signed })
}

fun dispatch(exchange: HttpExchange, envelope: Obj, reply: String) {
    val id = str(envelope, "id")
    when (str(envelope, "op")) {
        "invoke" -> {
            val jobs = (envelope["jobs"] as List<*>).map { asObj(it)!! }
            val seen = HashSet<Any?>()
            val issues = ArrayList<Any?>()
            jobs.forEachIndexed { index, job ->
                if (!seen.add(job["id"])) issues.add(obj("target" to "body", "path" to "jobs.$index.id", "message" to "A job id may appear once per invoke"))
            }
            if (issues.isNotEmpty()) {
                problem(exchange, 400, "VALIDATION", reply, obj("issues" to issues))
                return
            }
            val format = negotiateStream(exchange.requestHeaders.getFirst("accept"))
            if (format != null) {
                streamInvoke(exchange, envelope, format, reply)
                return
            }
            val outcomes = arrayOfNulls<Any?>(jobs.size)
            jobs.mapIndexed { position, job ->
                daemon { outcomes[position] = if (position < MAX_BATCH) runJob(envelope, job, null) else rejected(job, "BUSY", 0) }.also { it.start() }
            }.forEach { it.join() }
            val result =
                obj("v" to Num.of(1), "op" to "invoke-result", "id" to id, "now" to Num.of(now()), "outcomes" to outcomes.toList(), "capacity" to capacity())
            send(exchange, 200, result, reply)
        }
        "cancel" -> {
            val jobs = cancelJobs(envelope["jobs"] as List<*>, envelope["reason"])
            send(exchange, 200, obj("v" to Num.of(1), "op" to "cancel-result", "id" to id, "jobs" to jobs, "at" to Num.of(now())), reply)
        }
        "ping" -> send(exchange, 200, obj("v" to Num.of(1), "op" to "pong", "id" to id, "capacity" to capacity(), "at" to Num.of(now())), reply)
        "health" -> {
            val current = capacity()
            val body =
                obj(
                    "v" to Num.of(1),
                    "op" to "health-result",
                    "id" to id,
                    "ok" to current["accepting"],
                    "capacity" to current,
                    "checks" to listOf<Any?>(),
                    "at" to Num.of(now()),
                )
            send(exchange, 200, body, reply)
        }
        else -> {
            val statuses = (envelope["jobs"] as List<*>).map { statusOf(asObj(it)!!) }
            send(exchange, 200, obj("v" to Num.of(1), "op" to "status-result", "id" to id, "jobs" to statuses, "at" to Num.of(now())), reply)
        }
    }
}

// ── The self-test and the server ────────────────────────────────────────

/** Answers the conformance kit's signing and frame inputs from standard input. */
fun selfTest() {
    val input = asObj(Json.parse(String(System.`in`.readAllBytes(), Charsets.UTF_8)))!!
    fun items(key: String) = (input[key] as List<*>).map { asObj(it)!! }
    fun bodyOf(v: Obj) = (v["body"] as String?)?.let { utf8(it) }
    fun secretsOf(v: Obj) = (v["secrets"] as List<*>).map { it as String }
    val signs = items("sign").map { v -> sign(bodyOf(v), str(v, "direction"), secretsOf(v), num(v, "t") * 1000, v["id"] as String?) }
    val verifies =
        items("verify").map { v ->
            verify(bodyOf(v), v["header"] as String?, str(v, "direction"), secretsOf(v), num(v, "nowMs"), v["id"] as String?, false)?.code ?: "OK"
        }
    val hashes = (input["secretHash"] as List<*>).map { sha256Hex(it as String) }
    val frames = items("frames").map { v -> frame(str(v, "sid"), num(v, "seq"), str(v, "json"), str(v, "secret"), str(v, "dir"), num(v, "ack")) }
    val result = obj("sign" to signs, "verify" to verifies, "secretHash" to hashes, "frames" to frames)
    if (input.containsKey("binary")) result.putAll(binarySelfTest(input))
    println(Json.write(result))
}

fun main(args: Array<String>) {
    if ("--self-test" in args) {
        selfTest()
        return
    }
    SECRETS.addAll(env("EXECUTOR_SECRET", "").split(",").filter { it.isNotEmpty() })
    if (SECRETS.isEmpty()) {
        System.err.println("EXECUTOR_SECRET is required: the secret shared with the workers")
        exitProcess(2)
    }
    if (SECRETS.any { utf8(it).size < 32 }) {
        System.err.println("EXECUTOR_SECRET: each key must be at least 32 bytes")
        exitProcess(2)
    }
    if (env("EXECUTOR_BINDING", "http") == "tcp") {
        serveTcp()
        return
    }
    val server = HttpServer.create(InetSocketAddress(HOST, PORT), 0)
    server.executor = Executors.newCachedThreadPool { daemon(it) }
    server.createContext("/") { exchange ->
        synchronized(LOCK) { open++ }
        try {
            route(exchange)
        } catch (error: Throwable) {
            if (peerGone(error)) {
                // The worker left before its answer: nothing to report, nowhere to send a 500.
                exchange.close()
            } else {
                error.printStackTrace()
                try {
                    problem(exchange, 500, "INTERNAL", null, "The executor failed to answer")
                } catch (closed: Throwable) {
                    exchange.close()
                }
            }
        } finally {
            synchronized(LOCK) { open-- }
            onRelease()
        }
    }
    server.start()
    val host = if (HOST.contains(":")) "[$HOST]" else HOST
    report(obj("listening" to "http://$host:${server.address.port}${MOUNT.ifEmpty { "/" }}", "pid" to Num.of(ProcessHandle.current().pid())))
    val drained = CountDownLatch(1)
    // SIGTERM runs the shutdown hooks while the server's threads go on, so the
    // drain happens here; halt(0) then ends the process with status 0.
    Runtime.getRuntime().addShutdownHook(
        Thread {
            draining = true
            onRelease = {
                synchronized(LOCK) {
                    // Every attempt finished and every answer sent, its stream's included.
                    if (inFlight == 0 && open == 0) drained.countDown()
                }
            }
            onRelease()
            try {
                drained.await(DRAIN_GRACE_MS.toLong(), TimeUnit.MILLISECONDS)
            } catch (interrupted: InterruptedException) {
                Thread.currentThread().interrupt()
            }
            STREAMS.values.forEach { it.end() }
            server.stop(0)
            Runtime.getRuntime().halt(0)
        },
    )
    Thread.currentThread().join()
}
