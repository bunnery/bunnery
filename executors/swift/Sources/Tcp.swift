// The tcp binding: one session per connection, in binary frames, over plain
// TCP on loopback or a Unix socket (EXECUTOR_UNIX). Foundation on Linux has
// neither TLS for a server nor AES-GCM, so this executor does not seal: it
// refuses a session that asks for sealing, and a plain session from another
// host, which nothing would hide. A dropped session is not resumed: the
// worker asks `status` on its next. HKDF is here only for the self-test's
// sealed session keys.

import Foundation
#if canImport(Glibc)
    import Glibc
#endif

enum Tcp {
    /// What each side sends first on a connection.
    static let preface = Array("BJRP/1\r\n".utf8)
    static let headerBytes = 48
    static let macBytes = 32
    static let aeadTagBytes = 16
    static let flagSequenced: UInt8 = 0x01
    static let flagSealed: UInt8 = 0x02
    static let flagHandshake: UInt8 = 0x04
    static let flagReset: UInt8 = 0x08
    static let knownFlags: UInt8 = 0x0f
    /// A header, a byte of payload and the shorter tag.
    static let minFrameBytes = headerBytes + 1 + aeadTagBytes
    /// The smallest length a connection may announce.
    static let minLength = 64
    static let ackDelayMs = 50
    static let maxAckDelayMs = 1_000
    static let maxCounter: UInt64 = 9_007_199_254_740_991
    static let windowMs: Int64 = 300_000

    /// Why a frame was refused: too-large, malformed, mac or context.
    struct Refused: Error {
        let reason: String
    }

    /// The session ends, with the code its close carries (nil: no close).
    struct Closed: Error {
        var code: String?
    }

    /// A frame that passed every check.
    struct Opened {
        let pn: UInt64
        let seq: UInt64
        let ack: UInt64
        let message: JObject
        let json: String
        let key: Int
    }

    static var maxFrameBytes: Int { Config.maxBodyBytes + headerBytes + macBytes }

    static func unsequenced(_ op: String) -> Bool { op == "hello" || op == "welcome" || op == "ack" }

    static func isNonce(_ text: String) -> Bool {
        text.utf8.count == 22
            && text.utf8.allSatisfy { ($0 >= 48 && $0 <= 57) || ($0 >= 65 && $0 <= 90) || ($0 >= 97 && $0 <= 122) || $0 == 45 || $0 == 95 }
    }

    /// A hello is MAC'd with "-", a welcome with a nonce, nothing else with "-".
    static func sidFits(_ op: String, _ sid: String) -> Bool {
        if op == "hello" { return sid == "-" }
        if op == "welcome" { return isNonce(sid) }
        return sid != "-"
    }

    /// A refusal: a close at seq 0, sent in the welcome's place for a hello that verified, MAC'd with its nonce.
    static func isRefusal(_ op: String, _ seq: UInt64) -> Bool { op == "close" && seq == 0 }

    /// seq is 0 exactly for hello, welcome, ack and a refusal.
    static func seqFits(_ op: String, _ seq: UInt64) -> Bool { (seq == 0) == (unsequenced(op) || isRefusal(op, seq)) }

    /// HANDSHAKE is set on hello, welcome and a refusal.
    static func isHandshake(_ op: String, _ seq: UInt64) -> Bool { op == "hello" || op == "welcome" || isRefusal(op, seq) }

    /// sidFits, and a refusal is MAC'd with a nonce alone.
    static func frameFits(_ op: String, _ seq: UInt64, _ sid: String) -> Bool {
        isRefusal(op, seq) ? isNonce(sid) : sidFits(op, sid)
    }

    static func prefix(_ sid: String, _ dir: String) -> [UInt8] { Array("BJ1b\n\(sid)\n\(dir)\n".utf8) }

    static func fromBase64url(_ text: String) -> [UInt8] {
        var out: [UInt8] = []
        var buffer: UInt32 = 0
        var bits = 0
        for byte in text.utf8 {
            let value: UInt8
            switch byte {
            case 65...90: value = byte - 65
            case 97...122: value = byte - 97 + 26
            case 48...57: value = byte - 48 + 52
            case 45: value = 62
            case 95: value = 63
            default: continue
            }
            buffer = (buffer << 6) | UInt32(value)
            bits += 6
            if bits >= 8 {
                bits -= 8
                out.append(UInt8((buffer >> UInt32(bits)) & 0xff))
            }
        }
        return out
    }

    /// HKDF-SHA256 (RFC 5869) for 32 bytes: one HMAC to extract, one to expand.
    static func hkdf32(_ ikm: [UInt8], salt: [UInt8], info: String) -> [UInt8] {
        let prk = Crypto.hmac(key: salt, message: ikm)
        return Crypto.hmac(key: prk, message: Array(info.utf8) + [1])
    }

    /// A sealed session's two direction keys, over its two nonces: (g, e).
    static func sessionKeys(_ key: String, _ sid: String) -> ([UInt8], [UInt8])? {
        let parts = sid.split(separator: ".", omittingEmptySubsequences: false).map(String.init)
        guard parts.count == 2, isNonce(parts[0]), isNonce(parts[1]) else { return nil }
        let salt = fromBase64url(parts[0]) + fromBase64url(parts[1])
        let ikm = Array(key.utf8)
        return (hkdf32(ikm, salt: salt, info: "bun-jobs/1 aead g"), hkdf32(ikm, salt: salt, info: "bun-jobs/1 aead e"))
    }

    static func u64(_ value: UInt64) -> [UInt8] { (0..<8).map { UInt8((value >> UInt64(56 - 8 * $0)) & 0xff) } }

    static func readU64(_ bytes: [UInt8], _ offset: Int) -> UInt64 {
        (0..<8).reduce(UInt64(0)) { ($0 << 8) | UInt64(bytes[offset + $1]) }
    }

    /// One binary frame around a message's JSON, MAC'd with key: the flags follow its op and seq.
    static func encode(_ json: String, sid: String, dir: String, pn: UInt64, seq: UInt64, ack: UInt64, key: String) -> [UInt8]? {
        let payload = Array(json.utf8)
        guard let op = JSON.parse(payload)?["op"]?.string else { return nil }
        guard seqFits(op, seq), frameFits(op, seq, sid) else { return nil }
        var flags: UInt8 = 0
        if seq > 0 { flags |= flagSequenced }
        if isHandshake(op, seq) { flags |= flagHandshake }
        var head: [UInt8] = [66, 74, 1, flags] + [UInt8](repeating: 0, count: 8)
        head += u64(pn) + u64(seq) + u64(ack)
        head += [UInt8](repeating: 0, count: 10) + [0, 1]
        return head + payload + Crypto.hmac(key: Array(key.utf8), message: prefix(sid, dir) + head + payload)
    }

    /// Checks a frame in the protocol's order (its size, its shape, its tag,
    /// then its message). sealedSession says the session is sealed; this side
    /// holds no AEAD, so there every frame is refused: as context when it is
    /// not sealed, and as mac when it is, since nothing here can check its tag.
    static func open(_ bytes: [UInt8], sid: String, dir: String, keys: [String], sealedSession: Bool, maxBytes: Int) throws -> Opened {
        if maxBytes > 0 && bytes.count > maxBytes { throw Refused(reason: "too-large") }
        if bytes.count < minFrameBytes { throw Refused(reason: "malformed") }
        let flags = bytes[3]
        let (pn, seq, ack) = (readU64(bytes, 12), readU64(bytes, 20), readU64(bytes, 28))
        let fragIndex = Int(bytes[44]) << 8 | Int(bytes[45])
        let fragCount = Int(bytes[46]) << 8 | Int(bytes[47])
        guard bytes[0] == 66, bytes[1] == 74, bytes[2] == 1, flags & ~knownFlags == 0 else { throw Refused(reason: "malformed") }
        guard pn <= maxCounter, seq <= maxCounter, ack <= maxCounter else { throw Refused(reason: "malformed") }
        guard (seq > 0) == (flags & flagSequenced != 0), fragCount >= 1, fragIndex < fragCount else { throw Refused(reason: "malformed") }
        let sealed = flags & flagSealed != 0
        if bytes.count < headerBytes + (sealed ? aeadTagBytes : macBytes) + 1 { throw Refused(reason: "malformed") }
        // A sealed frame on a session that is not sealed, or the reverse.
        if sealed != sealedSession { throw Refused(reason: "context") }
        if sealedSession { throw Refused(reason: "mac") }
        let head = Array(bytes[0..<headerBytes])
        let payload = Array(bytes[headerBytes..<(bytes.count - macBytes)])
        let tag = Array(bytes[(bytes.count - macBytes)...])
        let signed = prefix(sid, dir) + head + payload
        guard let key = keys.firstIndex(where: { Crypto.equal(Crypto.hmac(key: Array($0.utf8), message: signed), tag) }) else {
            throw Refused(reason: "mac")
        }
        if fragCount != 1 || flags & flagReset != 0 { throw Refused(reason: "context") }
        // Ill-formed UTF-8 does not survive a round trip through String.
        let text = String(decoding: payload, as: UTF8.self)
        guard Array(text.utf8) == payload, let message = JSON.parse(payload)?.object, let op = message["op"]?.string else {
            throw Refused(reason: "malformed")
        }
        guard seqFits(op, seq), isHandshake(op, seq) == (flags & flagHandshake != 0), frameFits(op, seq, sid) else {
            throw Refused(reason: "context")
        }
        return Opened(pn: pn, seq: seq, ack: ack, message: message, json: text, key: key)
    }

    // ── The sessions ───────────────────────────────────────────────────

    /// The hello nonces seen, each until its t leaves the window.
    static let helloNonces = Protocol.ReplayCache()

    /// The sessions open, told when the executor drains.
    static let sessionsLock = NSLock()
    static var sessions: [ObjectIdentifier: Session] = [:]

    /// 16 random bytes, base64url.
    static func nonce() -> String {
        var generator = SystemRandomNumberGenerator()
        return Crypto.base64url((0..<16).map { _ in UInt8.random(in: 0...255, using: &generator) })
    }

    static func readExactly(_ fd: Int32, _ count: Int) -> [UInt8]? {
        var buffer = [UInt8](repeating: 0, count: count)
        var done = 0
        while done < count {
            let n = buffer.withUnsafeMutableBytes { recv(fd, $0.baseAddress! + done, count - done, 0) }
            if n <= 0 { return nil }
            done += n
        }
        return buffer
    }

    /// One connection. Its reader thread owns the socket and closes it.
    final class Session {
        let fd: Int32
        let lock = NSLock()
        var key = Config.secrets[0]
        var sid = ""
        var pn: UInt64 = 0
        var sent: UInt64 = 0
        var received: UInt64 = 0
        var acked: UInt64 = 0
        var ended = false
        var drainingSession = false
        var ackPending = false
        var closed = false
        var running: [(String, JSON)] = []
        var worker: JSON?
        var heartbeatMs = Config.heartbeatMs
        var ackDelayMs = Tcp.ackDelayMs

        init(_ fd: Int32) { self.fd = fd }

        func with<T>(_ work: () throws -> T) rethrows -> T {
            lock.lock()
            defer { lock.unlock() }
            return try work()
        }

        func writeAll(_ bytes: [UInt8]) -> Bool {
            var done = 0
            while done < bytes.count {
                let n = bytes.withUnsafeBytes { Glibc.send(fd, $0.baseAddress! + done, bytes.count - done, Int32(MSG_NOSIGNAL)) }
                if n <= 0 { return false }
                done += n
            }
            return true
        }

        /// Sends one message: numbered when sequenced, carrying what was received, behind its length.
        func send(_ message: JObject, to: String? = nil) {
            with {
                if ended { return }
                let op = message["op"]?.string ?? ""
                var seq: UInt64 = 0
                if !unsequenced(op) {
                    sent += 1
                    seq = sent
                }
                guard let frame = encode(JSON.object(message).text, sid: to ?? sid, dir: "e", pn: pn, seq: seq, ack: received, key: key) else {
                    FileHandle.standardError.write("cannot frame \"\(op)\"\n".data(using: .utf8)!)
                    return
                }
                pn += 1
                acked = received
                let length = UInt32(frame.count)
                if !writeAll([UInt8(length >> 24), UInt8(length >> 16 & 0xff), UInt8(length >> 8 & 0xff), UInt8(length & 0xff)] + frame) {
                    ended = true
                }
            }
        }

        /// Refuses a hello whose MAC verified: a close naming code in the welcome's place, at seq 0 with HANDSHAKE,
        /// MAC'd with the hello's nonce under the key that verified it, since TCP carries no close reason. A hello
        /// with no usable nonce gets none. Answers what to throw.
        func refuse(_ code: String, _ helloNonce: String?, supported: Bool = false) -> Closed {
            guard let helloNonce, isNonce(helloNonce) else { return Closed() }
            var close = JObject(["op": "close", "code": .string(code)])
            if supported { close["supported"] = .array([JSON(1)]) }
            close["at"] = JSON(Protocol.nowMs())
            with {
                guard let frame = encode(JSON.object(close).text, sid: helloNonce, dir: "e", pn: pn, seq: 0, ack: 0, key: key) else { return }
                pn += 1
                let length = UInt32(frame.count)
                if !writeAll([UInt8(length >> 24), UInt8(length >> 16 & 0xff), UInt8(length >> 8 & 0xff), UInt8(length & 0xff)] + frame) {
                    ended = true
                }
            }
            return Closed()
        }

        func problem(_ code: String, _ detail: String) {
            send(
                JObject([
                    "op": "problem", "problem": Protocol.problemBody(400, code, JObject(["detail": .string(detail)])), "fatal": false,
                    "at": JSON(Protocol.nowMs()),
                ]))
        }

        /// Tells the worker to send this session's next attempts elsewhere; what runs is still answered.
        func drain() {
            let first: Bool = with {
                if drainingSession || sid.isEmpty { return false }
                drainingSession = true
                return true
            }
            if first { send(JObject(["op": "close", "code": "DRAINING", "drain": true, "at": JSON(Protocol.nowMs())])) }
        }

        /// Sends close (once there is a session to send it on) and half-closes: what was sent still arrives.
        func end(_ code: String?) {
            if let code, with({ !sid.isEmpty }) { send(JObject(["op": "close", "code": .string(code), "at": JSON(Protocol.nowMs())])) }
            with { ended = true }
            shutdown(fd, Int32(SHUT_WR))
        }

        /// What was received is acknowledged by the next frame sent, or by a bare ack after the delay.
        func scheduleAck() {
            let first: Bool = with {
                if ackPending { return false }
                ackPending = true
                return true
            }
            guard first else { return }
            let delay = with { ackDelayMs }
            Thread {
                usleep(useconds_t(delay * 1000))
                let behind: Bool = self.with {
                    self.ackPending = false
                    return self.acked < self.received
                }
                if behind { self.send(JObject(["op": "ack"])) }
            }.start()
        }
    }

    static func invoke(_ session: Session, _ envelope: JObject) {
        var seen = Set<String>()
        for (index, item) in (envelope["jobs"]?.array ?? []).enumerated() {
            guard let job = item.object, let id = job["id"]?.string, seen.insert(id).inserted else { continue }
            let refusing = session.with { session.drainingSession } || locked { draining }
            if refusing || index >= Config.maxBatch {
                var answer = rejected(job, refusing ? "DRAINING" : "BUSY", 0)
                answer["at"] = JSON(Protocol.nowMs())
                session.send(answer)
                continue
            }
            let worker = Thread {
                let slot = "\(id)#\(Protocol.whole(job["attempt"]))"
                let pseqLock = NSLock()
                var pseq: Int64 = 0
                var streamed = false
                let watch = Watch(
                    started: { duplicate in
                        streamed = true
                        session.with {
                            session.running.append(
                                (slot, .object(JObject(["job": .string(id), "attempt": job["attempt"]!, "since": JSON(Protocol.nowMs())]))))
                        }
                        var accepted = JObject(["op": "accepted", "job": .string(id), "attempt": job["attempt"]!, "fence": job["fence"]!])
                        if duplicate { accepted["duplicate"] = true }
                        accepted["at"] = JSON(Protocol.nowMs())
                        session.send(accepted)
                    },
                    progressed: { value in
                        pseqLock.lock()
                        pseq += 1
                        let next = pseq
                        pseqLock.unlock()
                        session.send(
                            JObject([
                                "op": "progress", "job": .string(id), "attempt": job["attempt"]!, "pseq": JSON(next), "progress": value,
                                "at": JSON(Protocol.nowMs()),
                            ]))
                    },
                    logged: { at, line in
                        session.send(
                            JObject([
                                "op": "log", "job": .string(id), "attempt": job["attempt"]!, "level": "info", "message": .string(line),
                                "at": JSON(at),
                            ]))
                    })
                var outcome = runJob(envelope, job, watch)
                session.with { session.running.removeAll { $0.0 == slot } }
                // Lines already sent as frames are not sent twice.
                if streamed { outcome["logs"] = nil }
                outcome["at"] = JSON(Protocol.nowMs())
                session.send(outcome)
            }
            worker.stackSize = 1 << 20
            worker.start()
        }
    }

    static func dispatch(_ session: Session, _ received: JObject) throws {
        var message = received
        let op = message["op"]?.string ?? ""
        if op == "invoke" || op == "cancel" || op == "status" {
            // A session's messages carry no envelope version, and an invoke may leave its worker to the hello.
            message["v"] = 1
            if !message.has("id") { message["id"] = "session" }
            if op == "invoke" && !message.has("worker"), let worker = session.with({ session.worker }) { message["worker"] = worker }
            if !Protocol.validate(message).isEmpty {
                session.problem("VALIDATION", "The message does not match its op's schema")
                return
            }
        }
        let refs = message["jobs"]?.array ?? []
        switch op {
        case "invoke": invoke(session, message)
        case "cancel": _ = cancelJobs(refs, message["reason"]?.string)
        case "status":
            session.send(JObject(["op": "status-result", "jobs": .array(refs.compactMap { $0.object.map(statusOf) }), "at": JSON(Protocol.nowMs())]))
        case "ping":
            session.send(JObject(["op": "pong", "id": message["id"] ?? .null, "capacity": capacity(), "at": JSON(Protocol.nowMs())]))
        case "health":
            let current = capacity()
            var ok = false
            if case .bool(true) = current["accepting"] { ok = true }
            ok = ok && !session.with { session.drainingSession }
            session.send(
                JObject([
                    "op": "health-result", "id": message["id"] ?? .null, "ok": .bool(ok), "capacity": current, "checks": .array([]),
                    "at": JSON(Protocol.nowMs()),
                ]))
        case "close": throw Closed()
        case "ack", "problem": break
        default: session.problem("UNSUPPORTED_OP", "An executor does not take \"\(op)\"")
        }
    }

    static var runtime: String {
        #if swift(>=6.1)
            return "swift/6.1"
        #else
            return "swift/6.0"
        #endif
    }

    /// Answers a valid hello with welcome; one that does not verify gets no answer: nothing is signed for a stranger.
    /// Answers its pn.
    static func handshake(_ session: Session, _ bytes: [UInt8], confidential: Bool) throws -> UInt64 {
        // SIGNATURE_INVALID, or not a frame at all.
        guard let opened = try? open(bytes, sid: "-", dir: "g", keys: Config.secrets, sealedSession: false, maxBytes: maxFrameBytes) else {
            throw Closed()
        }
        // It verified: from here on, a refusal is signed with the key that did.
        session.with { session.key = Config.secrets[opened.key] }
        let hello = opened.message
        let at = Protocol.nowMs()
        guard hello["op"]?.string == "hello", hello["role"]?.string == "gateway", let helloNonce = hello["nonce"]?.string, isNonce(helloNonce)
        else { throw session.refuse("VALIDATION", hello["nonce"]?.string) }
        guard Protocol.isInt(hello["t"], 0) else { throw session.refuse("SIGNATURE_TIMESTAMP", helloNonce) }
        let t = Protocol.whole(hello["t"])
        if abs(at - t * 1000) > windowMs { throw session.refuse("SIGNATURE_TIMESTAMP", helloNonce) }
        if !helloNonces.remember(helloNonce, until: t * 1000 + windowMs + 1, now: at) { throw session.refuse("REPLAYED", helloNonce) }
        guard (hello["protocols"]?.array ?? []).contains(where: { Protocol.isInt($0) && Protocol.whole($0) == 1 }) else {
            throw session.refuse("UNSUPPORTED_PROTOCOL", helloNonce, supported: true)
        }
        // It cannot seal: a session that asks, or that nothing else would hide, does not open.
        if case .bool(true) = hello["seal"] { throw Closed() }
        if !confidential { throw Closed() }
        let want = hello["want"]?.object ?? JObject()
        func wanted(_ name: String) -> Int? { Protocol.isInt(want[name]) ? Int(Protocol.whole(want[name])) : nil }
        let own = nonce()
        var timing = JObject()
        session.with {
            if let asked = wanted("heartbeatMs") ?? wanted("keepaliveMs"), asked >= 1 { session.heartbeatMs = max(session.heartbeatMs, asked) }
            if let delay = wanted("ackDelayMs"), delay >= 0 { session.ackDelayMs = min(delay, maxAckDelayMs) }
            if let keepalive = wanted("keepaliveMs"), keepalive >= 1 { timing["keepaliveMs"] = JSON(keepalive) }
            timing["heartbeatMs"] = JSON(session.heartbeatMs)
        }
        var features = JObject()
        for name in ["cancel", "health", "canary", "replay-protection", "idempotency", "fencing", "attempt-status", "session"] {
            features[name] = "v1"
        }
        let stamp = Protocol.nowMs()
        let welcome = JObject([
            "op": "welcome", "v": 1, "protocol": 1, "role": "executor", "nonce": .string(own), "name": .string(Config.name),
            "runtime": .string(runtime), "sdk": .string(sdk), "names": .array(handlerNames.map { .string($0) }),
            "maxBatch": JSON(Config.maxBatch), "maxDurationMs": JSON(Config.maxDurationMs), "maxMessageBytes": JSON(Config.maxBodyBytes),
            "features": .object(features), "timing": .object(timing), "capacity": capacity(), "resumed": .null, "now": JSON(stamp),
            "at": JSON(stamp),
        ])
        session.send(welcome, to: helloNonce)
        session.with {
            session.sid = "\(helloNonce).\(own)"
            if let worker = hello["worker"], worker.object != nil { session.worker = worker }
        }
        sessionsLock.lock()
        sessions[ObjectIdentifier(session)] = session
        sessionsLock.unlock()
        if locked({ draining }) { session.drain() }
        return opened.pn
    }

    /// One frame of the session, after the handshake.
    static func frame(_ session: Session, _ bytes: [UInt8], _ peerPn: inout UInt64) throws {
        let (sid, key) = session.with { (session.sid, session.key) }
        let opened: Opened
        do {
            opened = try open(bytes, sid: sid, dir: "g", keys: [key], sealedSession: false, maxBytes: maxFrameBytes)
        } catch let refusal as Refused {
            throw Closed(code: refusal.reason == "mac" ? "SIGNATURE_INVALID" : "VALIDATION")
        }
        // Sent again by someone else: a stream never reorders.
        if opened.pn <= peerPn { throw Closed(code: "VALIDATION") }
        peerPn = opened.pn
        let fresh: Bool = try session.with {
            // An acknowledgement of a frame never sent.
            if opened.ack > session.sent { throw Closed(code: "VALIDATION") }
            if opened.seq == 0 { return true }
            if opened.seq <= session.received { return false }  // A duplicate.
            if opened.seq != session.received + 1 { throw Closed(code: "SEQUENCE_GAP") }
            session.received = opened.seq
            return true
        }
        guard fresh else { return }
        if opened.seq != 0 { session.scheduleAck() }
        try dispatch(session, opened.message)
    }

    /// Serves one connection until it ends, then closes it.
    static func serveSession(_ fd: Int32, confidential: Bool) {
        let session = Session(fd)
        var closing: String?
        var refused = false
        let stop = Cancel()
        do {
            if !session.writeAll(preface) { throw Closed() }
            if readExactly(fd, preface.count) != preface { throw Closed() }
            var peerPn: UInt64 = 0
            var opened = false
            while true {
                guard let length = readExactly(fd, 4) else { break }
                let size = length.reduce(0) { $0 << 8 | Int($1) }
                // The protocol closes the connection: no frame can say why.
                if size < minLength || size > maxFrameBytes { throw Closed() }
                guard let bytes = readExactly(fd, size) else { break }
                if opened {
                    try frame(session, bytes, &peerPn)
                    continue
                }
                peerPn = try handshake(session, bytes, confidential: confidential)
                opened = true
                let every = Double(session.with { session.heartbeatMs })
                Thread { [weak session] in
                    while !stop.wait(every) {
                        guard let session else { return }
                        let running = session.with { session.running.map { $0.1 } }
                        session.send(JObject(["op": "heartbeat", "running": .array(running), "capacity": capacity(), "at": JSON(Protocol.nowMs())]))
                    }
                }.start()
            }
        } catch let closed as Closed {
            refused = true
            closing = closed.code
        } catch {
            FileHandle.standardError.write("session failed: \(error)\n".data(using: .utf8)!)
            refused = true
            closing = "INTERNAL"
        }
        stop.abort(JobError.failed("over"))
        if refused {
            session.end(closing)
            // Read what is left, so closing sends no reset over the frames still on their way.
            var wait = timeval(tv_sec: 0, tv_usec: 100_000)
            setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &wait, socklen_t(MemoryLayout<timeval>.size))
            let deadline = Protocol.nowMs() + 1_000
            var spare = [UInt8](repeating: 0, count: 4096)
            while Protocol.nowMs() < deadline {
                let n = spare.withUnsafeMutableBytes { recv(fd, $0.baseAddress!, 4096, 0) }
                if n == 0 || (n < 0 && errno != EAGAIN && errno != EWOULDBLOCK) { break }
            }
        }
        session.with { session.ended = true }
        shutdown(fd, Int32(SHUT_RDWR))
        close(fd)
        session.with { session.closed = true }
        sessionsLock.lock()
        sessions[ObjectIdentifier(session)] = nil
        sessionsLock.unlock()
    }

    /// Whether the peer is this machine.
    static func loopback(_ fd: Int32) -> Bool {
        var peer = sockaddr_storage()
        var length = socklen_t(MemoryLayout<sockaddr_storage>.size)
        let got = withUnsafeMutablePointer(to: &peer) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { getpeername(fd, $0, &length) } }
        guard got == 0 else { return false }
        switch Int32(peer.ss_family) {
        case AF_INET:
            let address = withUnsafePointer(to: &peer) { $0.withMemoryRebound(to: sockaddr_in.self, capacity: 1) { $0.pointee.sin_addr.s_addr } }
            return UInt32(bigEndian: address) >> 24 == 127
        case AF_INET6:
            var address = withUnsafePointer(to: &peer) { $0.withMemoryRebound(to: sockaddr_in6.self, capacity: 1) { $0.pointee.sin6_addr } }
            let bytes = withUnsafeBytes(of: &address) { Array($0) }
            if bytes == [UInt8](repeating: 0, count: 15) + [1] { return true }
            return bytes[0..<10].allSatisfy { $0 == 0 } && bytes[10] == 0xff && bytes[11] == 0xff && bytes[12] == 127
        default:
            return false
        }
    }

    static var unixPath = ""

    /// Drains on SIGTERM: close DRAINING to each session, the running attempts answered, then each session ended; exits 0.
    static func drainAndExit() -> Never {
        locked { draining = true }
        sessionsLock.lock()
        let open = Array(sessions.values)
        sessionsLock.unlock()
        for session in open { session.drain() }
        let deadline = Protocol.nowMs() + Int64(Config.drainGraceMs)
        while locked({ inFlight > 0 }) && Protocol.nowMs() < deadline { usleep(10_000) }
        // The outcomes are sent from their attempts' threads: a moment to write them.
        usleep(100_000)
        for session in open { session.end("DRAINING") }
        // Each session's reader reads what is left and closes it.
        let until = Protocol.nowMs() + 2_000
        while Protocol.nowMs() < until && open.contains(where: { s in !s.with { s.closed } }) { usleep(10_000) }
        if !unixPath.isEmpty { unlink(unixPath) }
        exit(0)
    }

    static func fail(_ text: String, _ status: Int32 = 2) -> Never {
        FileHandle.standardError.write((text + "\n").data(using: .utf8)!)
        exit(status)
    }

    /// Serves the tcp binding until SIGTERM.
    static func serve() -> Never {
        let environment = ProcessInfo.processInfo.environment
        if !(environment["EXECUTOR_TLS_CERT"] ?? "").isEmpty || !(environment["EXECUTOR_TLS_KEY"] ?? "").isEmpty {
            fail("EXECUTOR_TLS_CERT: this executor serves no TLS (Foundation on Linux has none for a server); use a Unix socket, or loopback")
        }
        unixPath = environment["EXECUTOR_UNIX"] ?? ""
        let listener: Int32
        let url: String
        if !unixPath.isEmpty {
            var address = sockaddr_un()
            address.sun_family = sa_family_t(AF_UNIX)
            let path = Array(unixPath.utf8)
            let capacity = MemoryLayout.size(ofValue: address.sun_path)
            if path.count >= capacity { fail("EXECUTOR_UNIX: the path is longer than a Unix socket's \(capacity - 1) bytes") }
            withUnsafeMutableBytes(of: &address.sun_path) { buffer in
                for (index, byte) in path.enumerated() { buffer[index] = byte }
            }
            listener = socket(AF_UNIX, Int32(SOCK_STREAM.rawValue), 0)
            let bound = withUnsafePointer(to: &address) {
                $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { bind(listener, $0, socklen_t(MemoryLayout<sockaddr_un>.size)) }
            }
            guard bound == 0, Glibc.listen(listener, 512) == 0 else { fail("cannot listen on \(unixPath): \(String(cString: strerror(errno)))", 1) }
            url = "unix://\(unixPath)"
        } else {
            let ipv6 = Config.host.contains(":")
            listener = socket(ipv6 ? AF_INET6 : AF_INET, Int32(SOCK_STREAM.rawValue), 0)
            var on: Int32 = 1
            setsockopt(listener, SOL_SOCKET, SO_REUSEADDR, &on, socklen_t(MemoryLayout<Int32>.size))
            let bound: Int32
            if ipv6 {
                var address = sockaddr_in6()
                address.sin6_family = sa_family_t(AF_INET6)
                address.sin6_port = in_port_t(UInt16(Config.port).bigEndian)
                inet_pton(AF_INET6, Config.host, &address.sin6_addr)
                bound = withUnsafePointer(to: &address) {
                    $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { bind(listener, $0, socklen_t(MemoryLayout<sockaddr_in6>.size)) }
                }
            } else {
                var address = sockaddr_in()
                address.sin_family = sa_family_t(AF_INET)
                address.sin_port = in_port_t(UInt16(Config.port).bigEndian)
                inet_pton(AF_INET, Config.host == "localhost" ? "127.0.0.1" : Config.host, &address.sin_addr)
                bound = withUnsafePointer(to: &address) {
                    $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { bind(listener, $0, socklen_t(MemoryLayout<sockaddr_in>.size)) }
                }
            }
            guard bound == 0, Glibc.listen(listener, 512) == 0 else {
                fail("cannot listen on \(Config.host):\(Config.port): \(String(cString: strerror(errno)))", 1)
            }
            var name = sockaddr_storage()
            var length = socklen_t(MemoryLayout<sockaddr_storage>.size)
            _ = withUnsafeMutablePointer(to: &name) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { getsockname(listener, $0, &length) } }
            let port: Int = withUnsafePointer(to: &name) { pointer in
                ipv6
                    ? pointer.withMemoryRebound(to: sockaddr_in6.self, capacity: 1) { Int(UInt16(bigEndian: $0.pointee.sin6_port)) }
                    : pointer.withMemoryRebound(to: sockaddr_in.self, capacity: 1) { Int(UInt16(bigEndian: $0.pointee.sin_port)) }
            }
            url = "tcp://\(ipv6 ? "[\(Config.host)]" : Config.host):\(port)"
        }
        report(.object(JObject(["listening": .string(url), "pid": JSON(Int(getpid()))])))
        signal(SIGTERM, SIG_IGN)
        let term = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .global())
        term.setEventHandler { drainAndExit() }
        term.resume()
        let isUnix = !unixPath.isEmpty
        let acceptor = Thread {
            while true {
                let client = accept(listener, nil, nil)
                if client < 0 { continue }
                if !isUnix {
                    // Small frames go out at once.
                    var on: Int32 = 1
                    setsockopt(client, Int32(IPPROTO_TCP), TCP_NODELAY, &on, socklen_t(MemoryLayout<Int32>.size))
                }
                let confidential = isUnix || loopback(client)
                let worker = Thread { serveSession(client, confidential: confidential) }
                worker.stackSize = 1 << 20
                worker.start()
            }
        }
        acceptor.start()
        while true { sleep(3600) }
    }

    /// What the self-test's binary inputs give: frames built, frames opened, sealed keys.
    static func selfTest(_ input: JSON) -> JObject {
        func counter(_ value: JSON?) -> UInt64 { UInt64(max(0, Protocol.whole(value))) }
        let built: [JSON] = (input["binary"]?.array ?? []).map { v in
            let frame = encode(
                v["json"]?.string ?? "", sid: v["sid"]?.string ?? "", dir: v["dir"]?.string ?? "", pn: counter(v["pn"]), seq: counter(v["seq"]),
                ack: counter(v["ack"]), key: v["secret"]?.string ?? "")
            return .string(frame.map(Crypto.hex) ?? "")
        }
        let opened: [JSON] = (input["binaryOpen"]?.array ?? []).map { v in
            var sealed = false
            if case .bool(true) = v["sealed"] { sealed = true }
            do {
                let frame = try open(
                    Crypto.unhex(v["frameHex"]?.string ?? "") ?? [], sid: v["sid"]?.string ?? "", dir: v["dir"]?.string ?? "",
                    keys: [v["secret"]?.string ?? ""], sealedSession: sealed, maxBytes: 0)
                return .string("OK \(frame.json)")
            } catch let refusal as Refused {
                return .string(refusal.reason)
            } catch {
                return .string("malformed")
            }
        }
        let keys: [JSON] = (input["sealKeys"]?.array ?? []).map { v in
            guard let (g, e) = sessionKeys(v["secret"]?.string ?? "", v["sid"]?.string ?? "") else { return .null }
            return .object(JObject(["g": .string(Crypto.hex(g)), "e": .string(Crypto.hex(e))]))
        }
        return JObject(["binary": .array(built), "binaryOpen": .array(opened), "sealKeys": .array(keys)])
    }
}
