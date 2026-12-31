// The tcp binding: one session per connection, in binary frames, over TLS
// (EXECUTOR_TLS_CERT and EXECUTOR_TLS_KEY), a Unix socket (EXECUTOR_UNIX) or
// plain TCP. A plain session from another host is sealed with AES-256-GCM; a
// loopback one only when the hello asks. A dropped session is not resumed:
// the worker asks `status` on its next.

import java.io.ByteArrayInputStream
import java.io.DataInputStream
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.net.StandardProtocolFamily
import java.net.UnixDomainSocketAddress
import java.nio.ByteBuffer
import java.nio.channels.Channels
import java.nio.channels.ServerSocketChannel
import java.nio.channels.SocketChannel
import java.nio.charset.CharacterCodingException
import java.nio.charset.CodingErrorAction
import java.nio.file.Files
import java.nio.file.Path
import java.security.GeneralSecurityException
import java.security.KeyFactory
import java.security.KeyStore
import java.security.MessageDigest
import java.security.PrivateKey
import java.security.SecureRandom
import java.security.cert.Certificate
import java.security.cert.CertificateFactory
import java.security.spec.PKCS8EncodedKeySpec
import java.util.Base64
import java.util.HexFormat
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit
import javax.crypto.Cipher
import javax.crypto.Mac
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec
import javax.net.ssl.KeyManagerFactory
import javax.net.ssl.SSLContext
import javax.net.ssl.SSLServerSocket
import javax.net.ssl.SSLSocket
import kotlin.system.exitProcess

/** What each side sends first on a connection. */
val PREFACE = "BJRP/1\r\n".toByteArray(Charsets.US_ASCII)

/** The protocol a TLS connection agrees on. */
const val ALPN = "bun-jobs/1"
const val HEADER_BYTES = 48
const val MAC_BYTES = 32
const val AEAD_TAG_BYTES = 16
const val FLAG_SEQUENCED = 0x01
const val FLAG_SEALED = 0x02
const val FLAG_HANDSHAKE = 0x04
const val FLAG_RESET = 0x08
const val KNOWN_FLAGS = 0x0f

/** A header, a byte of payload and the shorter tag. */
const val MIN_FRAME_BYTES = HEADER_BYTES + 1 + AEAD_TAG_BYTES

/** The smallest length a connection may announce. */
const val MIN_LENGTH = 64
const val ACK_DELAY_MS = 50L
const val MAX_ACK_DELAY_MS = 1_000L

/** A frame nonce: 16 random bytes, base64url without padding. */
val NONCE = Regex("[\\w-]{22}")
val RANDOM = SecureRandom()

fun maxFrameBytes(): Int = MAX_BODY_BYTES + HEADER_BYTES + MAC_BYTES

fun unsequenced(op: String): Boolean = op == "hello" || op == "welcome" || op == "ack"

/** A refusal: a `close` at seq 0, sent in the `welcome`'s place for a `hello` that verified, MAC'd with its nonce. */
fun isRefusal(op: String, seq: Long): Boolean = op == "close" && seq == 0L

/** seq is 0 exactly for `hello`, `welcome`, `ack` and a refusal. */
fun seqFits(op: String, seq: Long): Boolean = (seq == 0L) == (unsequenced(op) || isRefusal(op, seq))

/** HANDSHAKE is set on `hello`, `welcome` and a refusal. */
fun isHandshake(op: String, seq: Long): Boolean = op == "hello" || op == "welcome" || isRefusal(op, seq)

/** [sidFits], and a refusal is MAC'd with a nonce alone. */
fun frameFits(op: String, seq: Long, sid: String): Boolean = if (isRefusal(op, seq)) NONCE.matches(sid) else sidFits(op, sid)

/** A frame refused, with its reason: too-large, malformed, mac or context. */
class FrameRefused(val reason: String, detail: String) : Exception(detail)

/** The session ends, with the code its `close` carries (null: none). */
class Closed(val code: String?) : Exception(code ?: "closed")

fun framePrefix(sid: String, dir: String): ByteArray = utf8("BJ1b\n$sid\n$dir\n")

/** A `hello` is MAC'd with `-`, a `welcome` with a nonce, nothing else with `-`. */
fun sidFits(op: String, sid: String): Boolean =
    when (op) {
        "hello" -> sid == "-"
        "welcome" -> NONCE.matches(sid)
        else -> sid != "-"
    }

/** The AES-GCM nonce: the sender's direction constant, then its pn. */
fun aeadNonce(dir: String, pn: Long): ByteArray = ByteBuffer.allocate(12).putInt(if (dir == "g") 0x67 else 0x65).putLong(pn).array()

fun hmacOf(key: ByteArray, vararg parts: ByteArray): ByteArray {
    val mac = Mac.getInstance("HmacSHA256")
    mac.init(SecretKeySpec(key, "HmacSHA256"))
    for (part in parts) mac.update(part)
    return mac.doFinal()
}

/** HKDF-SHA256 (RFC 5869) of 32 bytes: one expand block. */
fun hkdf32(ikm: ByteArray, salt: ByteArray, info: String): ByteArray = hmacOf(hmacOf(salt, ikm), utf8(info), byteArrayOf(1))

/** A sealed session's two direction keys, over its two nonces: g, then e. */
fun sessionKeys(key: String, sid: String): Pair<ByteArray, ByteArray> {
    val parts = sid.split(".")
    require(parts.size == 2 && NONCE.matches(parts[0]) && NONCE.matches(parts[1])) {
        "A sealed session's sid is its two 22-character nonces, joined by a dot"
    }
    val decoder = Base64.getUrlDecoder()
    val salt = decoder.decode(parts[0]) + decoder.decode(parts[1])
    return hkdf32(utf8(key), salt, "bun-jobs/1 aead g") to hkdf32(utf8(key), salt, "bun-jobs/1 aead e")
}

fun gcm(mode: Int, key: ByteArray, dir: String, pn: Long, aad: ByteArray): Cipher {
    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
    cipher.init(mode, SecretKeySpec(key, "AES"), GCMParameterSpec(AEAD_TAG_BYTES * 8, aeadNonce(dir, pn)))
    cipher.updateAAD(aad)
    return cipher
}

fun opOf(json: String): String {
    val parsed =
        try {
            asObj(Json.parse(json))
        } catch (error: JsonError) {
            null
        }
    return parsed?.get("op") as? String ?: throw IllegalArgumentException("A frame carries a JSON object with a string op")
}

/**
 * One binary frame around a message's JSON: the flags follow its op and
 * seq; MAC'd with [key], or sealed with [sealKey] (the sender's direction
 * key).
 */
fun encodeBinary(json: String, sid: String, dir: String, pn: Long, seq: Long, ack: Long, key: String, sealKey: ByteArray?): ByteArray {
    val op = opOf(json)
    require(seqFits(op, seq) && frameFits(op, seq, sid)) { "\"$op\" cannot be sent with seq $seq under sid $sid" }
    val flags =
        (if (seq > 0) FLAG_SEQUENCED else 0) or
            (if (isHandshake(op, seq)) FLAG_HANDSHAKE else 0) or
            (if (sealKey == null) 0 else FLAG_SEALED)
    val header = ByteBuffer.allocate(HEADER_BYTES)
    header.put('B'.code.toByte()).put('J'.code.toByte()).put(1).put(flags.toByte())
    header.position(12)
    header.putLong(pn).putLong(seq).putLong(ack)
    header.position(46)
    header.putShort(1)
    val head = header.array()
    val payload = utf8(json)
    val pre = framePrefix(sid, dir)
    if (sealKey != null) return head + gcm(Cipher.ENCRYPT_MODE, sealKey, dir, pn, pre + head).doFinal(payload)
    return head + payload + hmacOf(utf8(key), pre, head, payload)
}

/** A frame that passed every check. */
class Opened(val pn: Long, val seq: Long, val ack: Long, val message: Obj, val json: String, val key: Int)

fun counter(buffer: ByteBuffer, offset: Int): Long {
    val value = buffer.getLong(offset)
    return if (value < 0 || value > Num.MAX_SAFE_INTEGER) -1 else value
}

/**
 * Checks a frame in the protocol's order (its size, its shape, its tag, then
 * its message). [openKey] is the sender's direction key on a sealed session,
 * which then refuses a frame that is not sealed.
 */
fun openBinary(bytes: ByteArray, sid: String, dir: String, keys: List<String>, openKey: ByteArray?, maxBytes: Int): Opened {
    if (maxBytes > 0 && bytes.size > maxBytes) throw FrameRefused("too-large", "The frame is over $maxBytes bytes")
    if (bytes.size < MIN_FRAME_BYTES) throw FrameRefused("malformed", "The frame is shorter than a header and a tag")
    val buffer = ByteBuffer.wrap(bytes)
    val flags = bytes[3].toInt() and 0xff
    val pn = counter(buffer, 12)
    val seq = counter(buffer, 20)
    val ack = counter(buffer, 28)
    val fragIndex = buffer.getShort(44).toInt() and 0xffff
    val fragCount = buffer.getShort(46).toInt() and 0xffff
    if (bytes[0] != 'B'.code.toByte() || bytes[1] != 'J'.code.toByte()) throw FrameRefused("malformed", "A binary frame starts \"BJ\"")
    if (bytes[2].toInt() != 1) throw FrameRefused("malformed", "A binary frame of version ${bytes[2].toInt() and 0xff}, and this side reads version 1")
    if (flags and KNOWN_FLAGS.inv() != 0) throw FrameRefused("malformed", "The frame sets a flag version 1 does not define")
    if (pn < 0 || seq < 0 || ack < 0) throw FrameRefused("malformed", "pn, seq and ack are at most 2^53 - 1")
    if ((seq > 0) != (flags and FLAG_SEQUENCED != 0)) throw FrameRefused("malformed", "SEQUENCED is set exactly when seq is above 0")
    if (fragCount < 1 || fragIndex >= fragCount) throw FrameRefused("malformed", "fragIndex is below fragCount, at least 1")
    val sealed = flags and FLAG_SEALED != 0
    val tagBytes = if (sealed) AEAD_TAG_BYTES else MAC_BYTES
    if (bytes.size < HEADER_BYTES + tagBytes + 1) throw FrameRefused("malformed", "The frame has no payload")
    if (sealed != (openKey != null)) {
        throw FrameRefused("context", if (sealed) "A sealed frame on a session that is not sealed" else "A frame that is not sealed on a sealed session")
    }
    val head = bytes.copyOfRange(0, HEADER_BYTES)
    val pre = framePrefix(sid, dir)
    val payload: ByteArray
    var keyIndex = -1
    if (openKey != null) {
        payload =
            try {
                gcm(Cipher.DECRYPT_MODE, openKey, dir, pn, pre + head).doFinal(bytes, HEADER_BYTES, bytes.size - HEADER_BYTES)
            } catch (error: GeneralSecurityException) {
                throw FrameRefused("mac", "The frame does not open under this session's key for this sender")
            }
    } else {
        payload = bytes.copyOfRange(HEADER_BYTES, bytes.size - tagBytes)
        val tag = bytes.copyOfRange(bytes.size - tagBytes, bytes.size)
        for ((index, candidate) in keys.withIndex()) {
            if (MessageDigest.isEqual(hmacOf(utf8(candidate), pre, head, payload), tag) && keyIndex < 0) keyIndex = index
        }
        if (keyIndex < 0) throw FrameRefused("mac", "The frame's MAC matches no key for this session and sender")
    }
    if (fragCount != 1) throw FrameRefused("context", "A fragment, where whole frames are carried")
    if (flags and FLAG_RESET != 0) throw FrameRefused("context", "A reset frame, where none is carried")
    val json =
        try {
            Charsets.UTF_8
                .newDecoder()
                .onMalformedInput(CodingErrorAction.REPORT)
                .onUnmappableCharacter(CodingErrorAction.REPORT)
                .decode(ByteBuffer.wrap(payload))
                .toString()
        } catch (error: CharacterCodingException) {
            throw FrameRefused("malformed", "The frame's payload is not UTF-8")
        }
    val parsed =
        try {
            Json.parse(json)
        } catch (error: JsonError) {
            throw FrameRefused("malformed", "The frame's message is not JSON")
        }
    val message = asObj(parsed)
    val op = message?.get("op") as? String ?: throw FrameRefused("malformed", "The frame's message is not an object with a string op")
    if (!seqFits(op, seq)) throw FrameRefused("context", "seq $seq cannot carry \"$op\": 0 is for hello, welcome, ack and a refusal's close")
    if (isHandshake(op, seq) != (flags and FLAG_HANDSHAKE != 0)) throw FrameRefused("context", "HANDSHAKE is set exactly on hello, welcome and a refusal's close")
    if (!frameFits(op, seq, sid)) throw FrameRefused("context", "\"$op\" cannot be MAC'd with this sid")
    return Opened(pn, seq, ack, message, json, keyIndex)
}

/** A value as a safe whole number, or null. */
fun whole(value: Any?): Long? = (value as? Num)?.safeLong()

/** The `hello` nonces seen, each until its `t` leaves the window. */
val HELLO_NONCES = LinkedHashMap<String, Long>()

/** False when [nonce] was seen within the window. */
fun rememberNonce(nonce: String, until: Long, at: Long): Boolean =
    synchronized(HELLO_NONCES) {
        HELLO_NONCES.values.removeIf { it <= at }
        if (HELLO_NONCES.containsKey(nonce)) {
            false
        } else {
            HELLO_NONCES[nonce] = until
            true
        }
    }

/** The sessions open, told when the executor drains. */
val SESSIONS: MutableSet<Session> = ConcurrentHashMap.newKeySet()

val TIMERS = Executors.newScheduledThreadPool(2) { daemon(it) }

/** One connection's streams, and how to half-close it. */
interface Connection {
    val input: InputStream
    val output: OutputStream

    /** Ends this side's writes, so what was sent still arrives; false where the transport cannot. */
    fun halfClose(): Boolean

    fun close()
}

/** A connection over a socket (plain TCP or TLS). */
class SocketConnection(private val socket: Socket) : Connection {
    override val input: InputStream = socket.getInputStream()
    override val output: OutputStream = socket.getOutputStream()

    override fun halfClose(): Boolean {
        // TLS closes with close_notify instead.
        if (socket is SSLSocket) return false
        return try {
            socket.soTimeout = 1_000
            socket.shutdownOutput()
            true
        } catch (error: IOException) {
            false
        }
    }

    override fun close() {
        try {
            socket.close()
        } catch (error: IOException) {
            // Already closed.
        }
    }
}

/** A connection over a Unix socket. */
class ChannelConnection(private val channel: SocketChannel) : Connection {
    override val input: InputStream = Channels.newInputStream(channel)
    override val output: OutputStream = Channels.newOutputStream(channel)

    override fun halfClose(): Boolean =
        try {
            channel.shutdownOutput()
            true
        } catch (error: IOException) {
            false
        }

    override fun close() {
        try {
            channel.close()
        } catch (error: IOException) {
            // Already closed.
        }
    }
}

/** One connection: the preface and the handshake, then messages both ways. */
class Session(private val conn: Connection, private val confidential: Boolean) {
    private val out = conn.output
    private var key = SECRETS[0]

    @Volatile
    private var sid = ""
    private var sealKey: ByteArray? = null
    private var openKey: ByteArray? = null
    private var pn = 0L
    private var sent = 0L
    private var received = 0L
    private var acked = 0L
    private var peerPn = -1L
    private var ended = false

    @Volatile
    private var closing = false
    private var worker: Any? = null
    private val running = ConcurrentHashMap<String, Obj>()
    private var heartbeatMs = HEARTBEAT_MS.toLong()
    private var ackDelayMs = ACK_DELAY_MS
    private var ackPending = false
    private var beat: ScheduledFuture<*>? = null

    /** Sends one message: numbered when sequenced, carrying what was received, behind its length. */
    @Synchronized
    fun send(message: Obj, to: String? = null) {
        if (ended) return
        val op = message["op"] as String
        val seq = if (unsequenced(op)) 0L else ++sent
        try {
            val frame = encodeBinary(Json.write(message), to ?: sid, "e", pn, seq, received, key, if (op == "welcome") null else sealKey)
            pn++
            acked = received
            out.write(ByteBuffer.allocate(4).putInt(frame.size).array())
            out.write(frame)
            out.flush()
        } catch (error: IOException) {
            ended = true
        }
    }

    /** Reads the connection's frames in turn until it ends. */
    fun serve() {
        try {
            out.write(PREFACE)
            out.flush()
            val input = DataInputStream(conn.input)
            val preface = ByteArray(PREFACE.size)
            input.readFully(preface)
            if (!preface.contentEquals(PREFACE)) throw Closed(null)
            while (true) {
                val size = input.readInt()
                // The protocol closes the connection: no frame can say why.
                if (size < MIN_LENGTH || size > maxFrameBytes()) throw Closed(null)
                val bytes = ByteArray(size)
                input.readFully(bytes)
                if (sid.isEmpty()) handshake(bytes) else frame(bytes)
            }
        } catch (closed: Closed) {
            end(closed.code)
        } catch (error: IOException) {
            finish()
            conn.close()
        } catch (error: RuntimeException) {
            error.printStackTrace()
            end("INTERNAL")
        }
    }

    /**
     * Refuses a `hello` whose MAC verified: a `close` naming [code] in the
     * `welcome`'s place, at seq 0 with HANDSHAKE, MAC'd with the `hello`'s
     * nonce under the key that verified it, since TCP carries no close
     * reason. A `hello` with no usable nonce gets none. Answers what to throw.
     */
    @Synchronized
    private fun refuse(code: String, nonce: String?, supported: List<Long>? = null): Closed {
        if (nonce != null && NONCE.matches(nonce)) {
            val close = linkedMapOf<String, Any?>("op" to "close", "code" to code)
            if (supported != null) close["supported"] = supported
            close["at"] = now()
            try {
                val frame = encodeBinary(Json.write(close), nonce, "e", pn, 0, 0, key, null)
                pn++
                out.write(ByteBuffer.allocate(4).putInt(frame.size).array())
                out.write(frame)
                out.flush()
            } catch (error: IOException) {
                ended = true
            }
        }
        return Closed(null)
    }

    /** Answers a valid `hello` with `welcome`; one that does not verify gets no answer: nothing is signed for a stranger. */
    private fun handshake(bytes: ByteArray) {
        val opened =
            try {
                openBinary(bytes, "-", "g", SECRETS, null, maxFrameBytes())
            } catch (refused: FrameRefused) {
                throw Closed(null) // SIGNATURE_INVALID, or not a frame at all.
            }
        // It verified: from here on, a refusal is signed with the key that did.
        key = SECRETS[opened.key]
        val hello = opened.message
        val at = now()
        val nonce = hello["nonce"] as? String
        if (hello["op"] != "hello" || hello["role"] != "gateway" || nonce == null || !NONCE.matches(nonce)) throw refuse("VALIDATION", nonce)
        val t = whole(hello["t"])
        if (t == null || t < 0 || kotlin.math.abs(at - t * 1000) > WINDOW_MS) throw refuse("SIGNATURE_TIMESTAMP", nonce)
        if (!rememberNonce(nonce, t * 1000 + WINDOW_MS + 1, at)) throw refuse("REPLAYED", nonce)
        val speaks = (hello["protocols"] as? List<*>)?.any { whole(it) == 1L } ?: false
        if (!speaks) throw refuse("UNSUPPORTED_PROTOCOL", nonce, listOf(1L))
        peerPn = opened.pn
        if (asObj(hello["worker"]) != null) worker = hello["worker"]
        val want = asObj(hello["want"]) ?: mapOf()
        val asked = whole(want["heartbeatMs"]) ?: whole(want["keepaliveMs"])
        if (asked != null && asked >= 1) heartbeatMs = maxOf(heartbeatMs, asked)
        val delay = whole(want["ackDelayMs"])
        if (delay != null && delay >= 0) ackDelayMs = minOf(delay, MAX_ACK_DELAY_MS)
        val random = ByteArray(16)
        RANDOM.nextBytes(random)
        val own = Base64.getUrlEncoder().withoutPadding().encodeToString(random)
        // Sealed when the gateway asks, or when nothing else hides the frames.
        val seal = hello["seal"] == true || !confidential
        val features = linkedMapOf<String, Any?>()
        for (feature in listOf("cancel", "health", "canary", "replay-protection", "idempotency", "fencing", "attempt-status", "session")) {
            features[feature] = "v1"
        }
        val timing = linkedMapOf<String, Any?>()
        val keepalive = whole(want["keepaliveMs"])
        if (keepalive != null && keepalive >= 1) timing["keepaliveMs"] = Num.of(keepalive)
        timing["heartbeatMs"] = Num.of(heartbeatMs)
        val stamp = now()
        val welcome =
            obj(
                "op" to "welcome",
                "v" to Num.of(1),
                "protocol" to Num.of(1),
                "role" to "executor",
                "nonce" to own,
                "name" to NAME,
                "runtime" to "kotlin/" + KotlinVersion.CURRENT + " java/" + System.getProperty("java.version"),
                "sdk" to SDK,
                "names" to HANDLERS.keys.toList(),
                "maxBatch" to Num.of(MAX_BATCH),
                "maxDurationMs" to Num.of(MAX_DURATION_MS),
                "maxMessageBytes" to Num.of(MAX_BODY_BYTES),
                "features" to features,
                "timing" to timing,
                "capacity" to capacity(),
                "resumed" to null,
            )
        if (seal) welcome["seal"] = true
        welcome["now"] = Num.of(stamp)
        welcome["at"] = Num.of(stamp)
        send(welcome, nonce)
        val opening = "$nonce.$own"
        synchronized(this) {
            if (seal) {
                val (g, e) = sessionKeys(key, opening)
                openKey = g
                sealKey = e
            }
            sid = opening
        }
        SESSIONS.add(this)
        beat =
            TIMERS.scheduleAtFixedRate(
                { send(obj("op" to "heartbeat", "running" to running.values.toList(), "capacity" to capacity(), "at" to Num.of(now()))) },
                heartbeatMs,
                heartbeatMs,
                TimeUnit.MILLISECONDS,
            )
        if (draining) drain()
    }

    /** One frame of the session, after the handshake. */
    private fun frame(bytes: ByteArray) {
        val opened =
            try {
                openBinary(bytes, sid, "g", listOf(key), openKey, maxFrameBytes())
            } catch (refused: FrameRefused) {
                throw Closed(if (refused.reason == "mac") "SIGNATURE_INVALID" else "VALIDATION")
            }
        // Sent again by someone else: a stream never reorders.
        if (opened.pn <= peerPn) throw Closed("VALIDATION")
        peerPn = opened.pn
        synchronized(this) {
            // An acknowledgement of a frame never sent.
            if (opened.ack > sent) throw Closed("VALIDATION")
            if (opened.seq != 0L) {
                if (opened.seq <= received) return // A duplicate.
                if (opened.seq != received + 1) throw Closed("SEQUENCE_GAP")
                received = opened.seq
                scheduleAck()
            }
        }
        dispatch(opened.message)
    }

    /** What was received is acknowledged by the next frame sent, or by a bare `ack` after the delay. */
    @Synchronized
    private fun scheduleAck() {
        if (ackPending) return
        ackPending = true
        TIMERS.schedule(
            Runnable {
                val behind =
                    synchronized(this) {
                        ackPending = false
                        acked < received
                    }
                if (behind) send(obj("op" to "ack"))
            },
            ackDelayMs,
            TimeUnit.MILLISECONDS,
        )
    }

    /** Tells the worker to send this session's next attempts elsewhere; what runs is still answered. */
    fun drain() {
        synchronized(this) {
            if (closing) return
            closing = true
        }
        send(obj("op" to "close", "code" to "DRAINING", "drain" to true, "at" to Num.of(now())))
    }

    private fun problem(code: String, detail: String) {
        val body = obj("type" to "urn:bun-jobs:error:$code", "title" to (TITLES[code] ?: code), "status" to Num.of(400), "code" to code, "detail" to detail)
        send(obj("op" to "problem", "problem" to body, "fatal" to false, "at" to Num.of(now())))
    }

    private fun dispatch(incoming: Obj) {
        val op = incoming["op"] as String
        var message = incoming
        if (op == "invoke" || op == "cancel" || op == "status") {
            // A session's messages carry no envelope version, and an invoke may leave its worker to the hello.
            val filled = LinkedHashMap(incoming)
            filled["v"] = Num.of(1)
            filled.putIfAbsent("id", "session")
            if (op == "invoke" && !filled.containsKey("worker") && worker != null) filled["worker"] = worker
            if (validate(filled).isNotEmpty()) {
                problem("VALIDATION", "The message does not match its op's schema")
                return
            }
            message = filled
        }
        val id = message["id"]
        when (op) {
            "invoke" -> invoke(message)
            "cancel" -> cancelJobs(message["jobs"] as List<*>, message["reason"])
            "status" -> send(obj("op" to "status-result", "jobs" to (message["jobs"] as List<*>).map { statusOf(asObj(it)!!) }, "at" to Num.of(now())))
            "ping" -> send(obj("op" to "pong", "id" to id, "capacity" to capacity(), "at" to Num.of(now())))
            "health" -> {
                val current = capacity()
                val ok = current["accepting"] == true && !closing
                send(obj("op" to "health-result", "id" to id, "ok" to ok, "capacity" to current, "checks" to listOf<Any?>(), "at" to Num.of(now())))
            }
            "close" -> throw Closed(null)
            "ack", "problem" -> {}
            else -> problem("UNSUPPORTED_OP", "An executor does not take \"$op\"")
        }
    }

    private fun invoke(envelope: Obj) {
        val seen = HashSet<Any?>()
        for ((index, item) in (envelope["jobs"] as List<*>).withIndex()) {
            val job = asObj(item)!!
            if (!seen.add(job["id"])) continue
            val refusing = closing || draining
            if (refusing || index >= MAX_BATCH) {
                val refusal = LinkedHashMap(rejected(job, if (refusing) "DRAINING" else "BUSY", 0L))
                refusal["at"] = Num.of(now())
                send(refusal)
                continue
            }
            daemon { one(envelope, job) }.start()
        }
    }

    private fun one(envelope: Obj, job: Obj) {
        val slot = "${job["id"]}#${num(job, "attempt")}"
        var pseq = 0L
        var streamed = false
        val watch =
            object : Watch {
                override fun started(duplicate: Boolean) {
                    streamed = true
                    running[slot] = obj("job" to job["id"], "attempt" to job["attempt"], "since" to Num.of(now()))
                    val message = obj("op" to "accepted", "job" to job["id"], "attempt" to job["attempt"], "fence" to job["fence"])
                    if (duplicate) message["duplicate"] = true
                    message["at"] = Num.of(now())
                    send(message)
                }

                override fun event(kind: String, value: Any?, at: Long) {
                    if (kind == "progress") {
                        send(obj("op" to "progress", "job" to job["id"], "attempt" to job["attempt"], "pseq" to Num.of(++pseq), "progress" to value, "at" to Num.of(at)))
                    } else {
                        send(obj("op" to "log", "job" to job["id"], "attempt" to job["attempt"], "level" to "info", "message" to value, "at" to Num.of(at)))
                    }
                }
            }
        val outcome =
            try {
                runJob(envelope, job, watch)
            } catch (error: Exception) {
                error.printStackTrace()
                return
            } finally {
                running.remove(slot)
            }
        val sending = LinkedHashMap(outcome)
        // Lines already sent as frames are not sent twice.
        if (streamed) sending.remove("logs")
        sending["at"] = Num.of(now())
        send(sending)
    }

    /** Sends `close` when there is a session to send it on, then half-closes: what was sent still arrives. */
    fun end(code: String?) {
        if (code != null && sid.isNotEmpty()) send(obj("op" to "close", "code" to code, "at" to Num.of(now())))
        finish()
        if (conn.halfClose()) {
            // Read what is left, so closing sends no reset over the frames still on their way.
            try {
                val sink = ByteArray(4096)
                while (conn.input.read(sink) >= 0) {
                    // Discarded.
                }
            } catch (error: IOException) {
                // Closed below.
            }
        }
        conn.close()
    }

    /** Stops the session's timers; nothing more is sent. */
    @Synchronized
    fun finish() {
        ended = true
        beat?.cancel(false)
        SESSIONS.remove(this)
    }
}

/** A PEM file's blocks of [kind], decoded. */
fun pem(file: Path, kind: String): List<ByteArray> {
    val text = Files.readString(file)
    val begin = "-----BEGIN $kind-----"
    val end = "-----END $kind-----"
    val blocks = ArrayList<ByteArray>()
    var at = text.indexOf(begin)
    while (at >= 0) {
        val stop = text.indexOf(end, at)
        blocks.add(Base64.getMimeDecoder().decode(text.substring(at + begin.length, stop)))
        at = text.indexOf(begin, stop)
    }
    return blocks
}

/** A TLS server socket from a PEM certificate chain and a PKCS #8 key, agreeing on ALPN bun-jobs/1. */
fun tlsServer(certFile: String, keyFile: String, host: InetAddress, port: Int): SSLServerSocket {
    val factory = CertificateFactory.getInstance("X.509")
    val chain = pem(Path.of(certFile), "CERTIFICATE").map { factory.generateCertificate(ByteArrayInputStream(it)) }
    val keys = pem(Path.of(keyFile), "PRIVATE KEY")
    require(chain.isNotEmpty() && keys.isNotEmpty()) { "EXECUTOR_TLS_CERT holds a PEM certificate and EXECUTOR_TLS_KEY a PEM PKCS #8 private key" }
    var privateKey: PrivateKey? = null
    for (algorithm in listOf("EC", "RSA", "Ed25519")) {
        try {
            privateKey = KeyFactory.getInstance(algorithm).generatePrivate(PKCS8EncodedKeySpec(keys[0]))
            break
        } catch (error: GeneralSecurityException) {
            // Another algorithm.
        }
    }
    requireNotNull(privateKey) { "EXECUTOR_TLS_KEY: an EC, RSA or Ed25519 key in PKCS #8" }
    val store = KeyStore.getInstance("PKCS12")
    store.load(null, null)
    val password = CharArray(0)
    store.setKeyEntry("executor", privateKey, password, chain.toTypedArray<Certificate>())
    val managers = KeyManagerFactory.getInstance(KeyManagerFactory.getDefaultAlgorithm())
    managers.init(store, password)
    val context = SSLContext.getInstance("TLS")
    context.init(managers.keyManagers, null, null)
    val server = context.serverSocketFactory.createServerSocket(port, 64, host) as SSLServerSocket
    val parameters = server.sslParameters
    parameters.applicationProtocols = arrayOf(ALPN)
    server.sslParameters = parameters
    return server
}

/** Serves the tcp binding until SIGTERM, then drains and exits 0. */
fun serveTcp() {
    val unix = env("EXECUTOR_UNIX", "")
    val certFile = env("EXECUTOR_TLS_CERT", "")
    val keyFile = env("EXECUTOR_TLS_KEY", "")
    if (certFile.isEmpty() != keyFile.isEmpty()) {
        System.err.println("EXECUTOR_TLS_CERT and EXECUTOR_TLS_KEY are set together")
        exitProcess(2)
    }
    val stopListening: () -> Unit
    val url: String
    if (unix.isNotEmpty()) {
        val server = ServerSocketChannel.open(StandardProtocolFamily.UNIX)
        server.bind(UnixDomainSocketAddress.of(unix))
        url = "unix://$unix"
        stopListening = {
            try {
                server.close()
                Files.deleteIfExists(Path.of(unix))
            } catch (error: IOException) {
                // Already closed.
            }
        }
        daemon {
            while (server.isOpen) {
                try {
                    val session = Session(ChannelConnection(server.accept()), true)
                    daemon { session.serve() }.start()
                } catch (error: IOException) {
                    return@daemon
                }
            }
        }.start()
    } else {
        val host = InetAddress.getByName(HOST)
        val tls = certFile.isNotEmpty()
        val server: ServerSocket = if (tls) tlsServer(certFile, keyFile, host, PORT) else ServerSocket(PORT, 64, host)
        val shown = if (HOST.contains(":")) "[$HOST]" else HOST
        url = (if (tls) "tcp+tls" else "tcp") + "://" + shown + ":" + server.localPort
        stopListening = {
            try {
                server.close()
            } catch (error: IOException) {
                // Already closed.
            }
        }
        daemon {
            while (!server.isClosed) {
                try {
                    val socket = server.accept()
                    // Small frames go out at once, and a dead peer is noticed even on a quiet session.
                    socket.tcpNoDelay = true
                    socket.keepAlive = true
                    val session = Session(SocketConnection(socket), tls || socket.inetAddress.isLoopbackAddress)
                    daemon { session.serve() }.start()
                } catch (error: IOException) {
                    if (server.isClosed) return@daemon
                }
            }
        }.start()
    }
    report(obj("listening" to url, "pid" to Num.of(ProcessHandle.current().pid())))
    val drained = CountDownLatch(1)
    // SIGTERM runs the shutdown hooks while the sessions' threads go on, so the
    // drain happens here; halt(0) then ends the process with status 0.
    Runtime.getRuntime().addShutdownHook(
        Thread {
            draining = true
            for (session in SESSIONS) session.drain()
            onRelease = {
                synchronized(LOCK) {
                    if (inFlight == 0) drained.countDown()
                }
            }
            onRelease()
            try {
                drained.await(DRAIN_GRACE_MS.toLong(), TimeUnit.MILLISECONDS)
                // The outcomes are sent from their attempts' threads: a moment to write them.
                Thread.sleep(100)
            } catch (interrupted: InterruptedException) {
                Thread.currentThread().interrupt()
            }
            stopListening()
            val ending = SESSIONS.toList().map { session -> Thread { session.end("DRAINING") }.apply { start() } }
            for (thread in ending) {
                try {
                    thread.join(2_000)
                } catch (interrupted: InterruptedException) {
                    Thread.currentThread().interrupt()
                }
            }
            Runtime.getRuntime().halt(0)
        },
    )
    Thread.currentThread().join()
}

/** What the self-test's binary inputs give: frames built, frames opened, sealed keys. */
fun binarySelfTest(input: Obj): Obj {
    val hex = HexFormat.of()
    fun items(key: String) = (input[key] as List<*>).map { asObj(it)!! }

    fun directionKey(v: Obj): ByteArray {
        val (g, e) = sessionKeys(str(v, "secret"), str(v, "sid"))
        return if (str(v, "dir") == "g") g else e
    }
    val built =
        items("binary").map { v ->
            val sealKey = if (v["seal"] == true) directionKey(v) else null
            hex.formatHex(encodeBinary(str(v, "json"), str(v, "sid"), str(v, "dir"), whole(v["pn"]) ?: 0, whole(v["seq"]) ?: 0, whole(v["ack"]) ?: 0, str(v, "secret"), sealKey))
        }
    val opened =
        items("binaryOpen").map { v ->
            val openKey = if (v["sealed"] == true) directionKey(v) else null
            try {
                "OK " + openBinary(hex.parseHex(str(v, "frameHex")), str(v, "sid"), str(v, "dir"), listOf(str(v, "secret")), openKey, 0).json
            } catch (refused: FrameRefused) {
                refused.reason
            }
        }
    val sealKeys =
        items("sealKeys").map { v ->
            val (g, e) = sessionKeys(str(v, "secret"), str(v, "sid"))
            obj("g" to hex.formatHex(g), "e" to hex.formatHex(e))
        }
    return obj("binary" to built, "binaryOpen" to opened, "sealKeys" to sealKeys)
}
