// The pieces of @bunnery/jobs' remote-worker protocol, version 1, that do
// not depend on a transport: the HTTP signature and the replay cache, the
// stream frame and its negotiation, and the messages' validation.

import Foundation

enum Protocol {
    /// The signature's replay window, either way, in ms.
    static let windowMs: Int64 = 300_000
    /// The longest job id the queue allows.
    static let maxJobIdLength = 191
    /// The largest whole number JavaScript holds exactly.
    static let maxSafeInteger = 9_007_199_254_740_991.0
    /// The request ops a POST may carry.
    static let requestOps: Set<String> = ["invoke", "cancel", "ping", "health", "status"]

    static let titles: [String: String] = [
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
    ]

    /// This machine's clock, in epoch ms.
    static func nowMs() -> Int64 { Int64((Date().timeIntervalSince1970 * 1000).rounded(.down)) }

    /// Rounds as JavaScript's Math.round does: halves up.
    static func jsRound(_ value: Double) -> Int64 { Int64((value + 0.5).rounded(.down)) }

    /// A string's length as JavaScript counts it, in UTF-16 code units.
    static func units(_ text: String) -> Int { text.utf16.count }

    private static let idBytes = Set(Array("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_.:~-".utf8))

    /// Whether a string is an id an answer may echo: 1 to 200 of [A-Za-z0-9_.:~-].
    static func isId(_ text: String?) -> Bool {
        guard let text else { return false }
        let bytes = Array(text.utf8)
        return (1...200).contains(bytes.count) && bytes.allSatisfy { idBytes.contains($0) }
    }

    /// A safe whole number (5.0 included, as JSON has one number type), at least minimum.
    static func isInt(_ value: JSON?, _ minimum: Double? = nil) -> Bool {
        guard let number = value?.number else { return false }
        return number == number.rounded() && abs(number) <= maxSafeInteger && (minimum == nil || number >= minimum!)
    }

    /// A whole number already checked with isInt.
    static func whole(_ value: JSON?) -> Int64 { Int64(value?.number ?? 0) }

    // ── The HTTP signature ─────────────────────────────────────────────

    private static func payload(_ t: String, _ direction: String, _ body: [UInt8]) -> [UInt8] {
        Array("\(t).\(direction == "request" ? "q" : "r").".utf8) + body
    }

    /// Signs a body or, with body nil, a bodyless request's id. The first secret signs.
    static func sign(_ body: [UInt8]?, direction: String, secrets: [String], nowMs: Int64, id: String? = nil) -> String {
        let t = String(Int64((Double(nowMs) / 1000).rounded(.down)))
        let signed = body ?? Array((id ?? "").utf8)
        return "t=\(t),v1=\(Crypto.hex(Crypto.hmac(key: Array(secrets[0].utf8), message: payload(t, direction, signed))))"
    }

    /// (t, macs), or nil when the header does not parse.
    static func parseSignature(_ header: String?) -> (String, [[UInt8]])? {
        guard let header, header.utf16.count <= 1024 else { return nil }
        var t: String?
        var macs: [[UInt8]] = []
        for element in header.split(separator: ",", omittingEmptySubsequences: false) {
            guard let equals = element.firstIndex(of: "=") else { return nil }
            let name = element[..<equals].trimmingCharacters(in: .whitespaces)
            let value = element[element.index(after: equals)...].trimmingCharacters(in: .whitespaces)
            if name == "t" {
                guard t == nil, (1...12).contains(value.count), value.allSatisfy({ $0.isASCII && $0.isNumber }) else { return nil }
                t = value
            } else if name == "v1" {
                guard value.count == 64, value.allSatisfy({ $0.isHexDigit && $0.isASCII }), macs.count < 8, let mac = Crypto.unhex(value) else {
                    return nil
                }
                macs.append(mac)
            } else {
                let chars = Array(name.utf8)
                guard let first = chars.first, (0x61...0x7A).contains(first),
                    chars.allSatisfy({ (0x61...0x7A).contains($0) || (0x30...0x39).contains($0) })
                else { return nil }
            }
            // Another scheme's element (v2=) is skipped.
        }
        guard let t, !macs.isEmpty else { return nil }
        return (t, macs)
    }

    /// Each accepted signature's MAC, held until its t leaves the window.
    final class ReplayCache {
        private var seen: [String: Int64] = [:]
        private let lock = NSLock()

        /// Records the nonce; false when it was already there.
        func remember(_ nonce: String, until: Int64, now: Int64) -> Bool {
            lock.lock()
            defer { lock.unlock() }
            seen = seen.filter { $0.value > now }
            if seen[nonce] != nil { return false }
            seen[nonce] = until
            return true
        }
    }

    struct Verified {
        let ok: Bool
        var code = ""
        var detail = ""
        var skewMs: Int64?
    }

    /// Verifies a signature over a body or, with body nil, a bodyless request's id, in the protocol's order.
    static func verify(
        _ body: [UInt8]?, header: String?, direction: String, secrets: [String], now: Int64,
        id: String? = nil, replay: ReplayCache? = nil
    ) -> Verified {
        guard let (t, macs) = parseSignature(header) else {
            return Verified(ok: false, code: "SIGNATURE_MISSING", detail: "No bun-jobs-signature header, or one that does not parse")
        }
        let signed: [UInt8]
        if let body {
            if (1...200).contains(body.count) && body.allSatisfy({ idBytes.contains($0) }) {
                return Verified(ok: false, code: "SIGNATURE_INVALID", detail: "A body that is a bare id token is refused")
            }
            signed = body
        } else {
            guard isId(id) else {
                return Verified(ok: false, code: "SIGNATURE_MISSING", detail: "A bodyless request is signed over its bun-jobs-id, and it has none")
            }
            signed = Array(id!.utf8)
        }
        let message = payload(t, direction, signed)
        var matched = false
        var nonce = ""
        for (index, key) in secrets.enumerated() where !matched {
            let expected = Crypto.hmac(key: Array(key.utf8), message: message)
            if index == 0 { nonce = Crypto.hex(expected) }
            matched = macs.contains { Crypto.equal(expected, $0) }
        }
        guard matched else {
            return Verified(ok: false, code: "SIGNATURE_INVALID", detail: "The signature matches no configured key")
        }
        let seconds = Int64(t)!
        let skew = now - seconds * 1000
        if abs(skew) > windowMs {
            return Verified(
                ok: false, code: "SIGNATURE_TIMESTAMP", detail: "The signature is \(jsRound(Double(skew) / 1000)) s from this clock", skewMs: skew)
        }
        if let replay, !replay.remember(nonce, until: seconds * 1000 + windowMs + 1, now: now) {
            return Verified(ok: false, code: "REPLAYED", detail: "This signature was already used")
        }
        return Verified(ok: true)
    }

    /// The handshake's secretHash: hex SHA-256 of the first secret.
    static func secretHash(_ secret: String) -> String { Crypto.hex(Crypto.sha256(Array(secret.utf8))) }

    // ── The stream frame ───────────────────────────────────────────────

    /// One frame line, "BJ1 seq ack mac json", MAC'd under the stream's id and the sender's role.
    static func frame(sid: String, seq: Int64, json: String, secret: String, direction: String = "e", ack: Int64 = 0) -> String {
        let tag = Crypto.hmac(key: Array(secret.utf8), message: Array("BJ1\n\(sid)\n\(direction)\n\(seq)\n\(ack)\n\(json)".utf8))
        return "BJ1 \(seq) \(ack) \(Crypto.base64url(tag)) \(json)"
    }

    /// A frame as its format writes it.
    static func streamChunk(_ format: String, _ seq: Int64, _ op: String, _ line: String) -> String {
        format == "sse" ? "id: \(seq)\nevent: \(op)\ndata: \(line)\n\n" : "\(line)\n"
    }

    /// The stream an accept header asks for: "sse", "ndjson", or nil for a plain answer.
    static func negotiateStream(_ accept: String?) -> String? {
        guard let accept, !accept.isEmpty else { return nil }
        var weights: [String: Double] = ["text/event-stream": 0, "application/x-ndjson": 0, "application/json": 0]
        for item in accept.split(separator: ",", omittingEmptySubsequences: false) {
            let parts = item.split(separator: ";", omittingEmptySubsequences: false).map { $0.trimmingCharacters(in: .whitespaces) }
            var q = 1.0
            for param in parts.dropFirst() {
                let pair = param.split(separator: "=", maxSplits: 1, omittingEmptySubsequences: false).map { $0.trimmingCharacters(in: .whitespaces) }
                guard pair[0].lowercased() == "q" else { continue }
                let raw = pair.count > 1 ? pair[1] : "x"
                q = raw.isEmpty ? 0 : (Double(raw) ?? .nan)
                if q.isNaN || q < 0 || q > 1 { q = 0 }
            }
            let media = parts[0].lowercased()
            if let before = weights[media] { weights[media] = max(before, q) }
        }
        let (sse, ndjson, plain) = (weights["text/event-stream"]!, weights["application/x-ndjson"]!, weights["application/json"]!)
        if sse > 0 && sse >= ndjson && sse > plain { return "sse" }
        return ndjson > 0 && ndjson > plain ? "ndjson" : nil
    }

    // ── The messages' schemas ──────────────────────────────────────────

    /// The issues with a request message, empty when it fits its op's schema.
    static func validate(_ message: JObject) -> [JSON] {
        var issues: [JSON] = []
        func fail(_ path: String, _ text: String) {
            issues.append(.object(JObject(["target": "body", "path": .string(path), "message": .string(text)])))
        }
        func ident(_ value: JSON?, _ path: String, _ maximum: Int? = nil) {
            guard let text = value?.string, !text.isEmpty, maximum == nil || units(text) <= maximum! else {
                fail(path, "Expected a non-empty string")
                return
            }
        }
        func whole(_ value: JSON?, _ path: String, _ minimum: Int) {
            if !isInt(value, Double(minimum)) { fail(path, "Expected a whole number of at least \(minimum)") }
        }
        func refs(_ value: JSON?, _ path: String) {
            guard let list = value?.array, !list.isEmpty else {
                fail(path, "Expected a non-empty array")
                return
            }
            for (index, item) in list.enumerated() {
                let at = "\(path).\(index)"
                guard let ref = item.object, let queue = ref["queue"]?.object else {
                    fail(at, "Expected { queue: { ns, queue }, job, attempt }")
                    continue
                }
                ident(queue["ns"], "\(at).queue.ns")
                ident(queue["queue"], "\(at).queue.queue")
                ident(ref["job"], "\(at).job", maxJobIdLength)
                whole(ref["attempt"], "\(at).attempt", 1)
            }
        }

        if !(isInt(message["v"]) && message["v"]?.number == 1) { fail("v", "Expected 1") }
        ident(message["id"], "id")
        if message.has("at") { whole(message["at"], "at", 0) }
        switch message["op"]?.string {
        case "invoke":
            whole(message["now"], "now", 0)
            whole(message["deadlineAt"], "deadlineAt", 0)
            ident(message["namespace"], "namespace")
            ident(message["queue"], "queue")
            if let worker = message["worker"]?.object {
                ident(worker["id"], "worker.id")
                ident(worker["key"], "worker.key")
            } else {
                fail("worker", "Expected { id, key }")
            }
            if message.has("kind") && !["job", "run"].contains(message["kind"]?.string ?? "") {
                fail("kind", "Expected \"job\" or \"run\"")
            }
            guard let jobs = message["jobs"]?.array, !jobs.isEmpty else {
                fail("jobs", "Expected a non-empty array")
                return issues
            }
            for (index, item) in jobs.enumerated() {
                let at = "jobs.\(index)"
                guard let job = item.object else {
                    fail(at, "Expected an object")
                    continue
                }
                ident(job["id"], "\(at).id", maxJobIdLength)
                ident(job["name"], "\(at).name")
                whole(job["attempt"], "\(at).attempt", 1)
                whole(job["delivery"], "\(at).delivery", 1)
                ident(job["idempotencyKey"], "\(at).idempotencyKey")
                if !validFence(job["fence"]?.string) { fail("\(at).fence", "Expected <token>:<claimedAt>") }
                for (key, minimum) in [("maxAttempts", 1), ("createdAt", 0), ("timeoutMs", 0)] where job.has(key) {
                    whole(job[key], "\(at).\(key)", minimum)
                }
                if job.has("priority") && !isInt(job["priority"]) { fail("\(at).priority", "Expected a whole number") }
                if let repeatKey = job["repeatKey"], !repeatKey.isNull, repeatKey.string == nil {
                    fail("\(at).repeatKey", "Expected a string or null")
                }
                if let parent = job["parent"], !parent.isNull,
                    !(parent.object != nil && parent["queue"]?.string != nil && parent["id"]?.string != nil)
                {
                    fail("\(at).parent", "Expected { queue, id } or null")
                }
            }
        case "cancel":
            refs(message["jobs"], "jobs")
            if message.has("reason") && !["timeout", "lock-lost", "closing", "cancelled"].contains(message["reason"]?.string ?? "") {
                fail("reason", "Expected timeout, lock-lost, closing or cancelled")
            }
        case "status":
            refs(message["jobs"], "jobs")
        default:
            break
        }
        return issues
    }

    /// A fence: a token without whitespace, a colon, and the claim's epoch ms (1 to 16 digits).
    private static func validFence(_ fence: String?) -> Bool {
        guard let fence, units(fence) <= 256, let colon = fence.lastIndex(of: ":") else { return false }
        let token = fence[..<colon]
        let digits = fence[fence.index(after: colon)...]
        return !token.isEmpty && !token.contains(where: { $0.isWhitespace })
            && (1...16).contains(digits.count) && digits.allSatisfy { $0.isASCII && $0.isNumber }
    }

    /// An RFC 9457 problem document for a protocol code.
    static func problemBody(_ status: Int, _ code: String, _ extras: JObject = JObject()) -> JSON {
        var body = JObject([
            "type": .string("urn:bun-jobs:error:\(code)"),
            "title": .string(titles[code] ?? code),
            "status": JSON(status),
            "code": .string(code),
        ])
        for (key, value) in extras.members { body[key] = value }
        return .object(body)
    }
}
