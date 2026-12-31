// The executor: configuration and handlers, the store of fences and
// remembered attempts, one attempt's run, the streams, the answers and
// routes, the self-test, and the server.

import Foundation
#if canImport(Glibc)
    import Glibc
#endif

// ── Configuration ──────────────────────────────────────────────────────

/// The executor's configuration, from the EXECUTOR_* variables.
enum Config {
    private static func integer(_ name: String, _ fallback: Int, _ minimum: Int, _ maximum: Int) -> Int {
        guard let raw = ProcessInfo.processInfo.environment[name], !raw.isEmpty else { return fallback }
        guard let value = Int(raw.trimmingCharacters(in: .whitespaces)), value >= minimum, value <= maximum else {
            FileHandle.standardError.write("\(name) must be a whole number from \(minimum) to \(maximum)\n".data(using: .utf8)!)
            exit(2)
        }
        return value
    }

    private static func text(_ name: String, _ fallback: String) -> String { ProcessInfo.processInfo.environment[name] ?? fallback }

    static let secrets = text("EXECUTOR_SECRET", "").split(separator: ",").map(String.init)
    static let name = text("EXECUTOR_NAME", "swift")
    static let host = text("EXECUTOR_HOST", "127.0.0.1")
    static let port = integer("EXECUTOR_PORT", 0, 0, 65_535)
    static let mount: String = {
        var path = text("EXECUTOR_PATH", "/bun-jobs")
        while path.hasSuffix("/") { path.removeLast() }
        return path
    }()
    static let heartbeatMs = integer("EXECUTOR_HEARTBEAT_MS", 5_000, 1_000, 60_000)
    static let maxConcurrency = integer("EXECUTOR_MAX_CONCURRENCY", 64, 1, 100_000)
    static let maxBatch = integer("EXECUTOR_MAX_BATCH", 1, 1, 1_000)
    static let maxDurationMs = integer("EXECUTOR_MAX_DURATION_MS", 300_000, 1, 86_400_000)
    static let maxBodyBytes = integer("EXECUTOR_MAX_BODY_BYTES", 1_048_576, 1_024, 1_073_741_824)
    static let drainGraceMs = integer("EXECUTOR_DRAIN_GRACE_MS", 30_000, 0, 3_600_000)
}

let sdk = "bunnery-reference-swift/1"
let idempotencyTtlMs: Int64 = 600_000
let retryAfterMs: Int64 = 1_000
let streamHeartbeatCapMs = 8_000
let runningGraceMs: Int64 = 30_000
let streamLingerMs: Int64 = 60_000
let streamRetainedBytes = 1_048_576
let canaryName = "bun-jobs:canary"

/// A job's failure: the protocol's error name and message.
struct JobError: Error {
    let name: String
    let message: String

    /// Fails the attempt; the queue retries it.
    static func failed(_ message: String) -> JobError { JobError(name: "Error", message: message) }

    /// Fails the job for good: never retried.
    static func unrecoverable(_ message: String) -> JobError { JobError(name: "UnrecoverableJobError", message: message) }
}

/// An attempt's cancellation: aborted once cancelled or out of time, with its reason.
final class Cancel {
    private let condition = NSCondition()
    private var listeners: [(JobError) -> Void] = []
    private(set) var reason: JobError?

    var aborted: Bool {
        condition.lock()
        defer { condition.unlock() }
        return reason != nil
    }

    func abort(_ why: JobError) {
        condition.lock()
        guard reason == nil else {
            condition.unlock()
            return
        }
        reason = why
        let waiting = listeners
        listeners = []
        condition.broadcast()
        condition.unlock()
        for listener in waiting { listener(why) }
    }

    /// Calls listener when it aborts, at once if it has.
    func onAbort(_ listener: @escaping (JobError) -> Void) {
        condition.lock()
        if let reason {
            condition.unlock()
            listener(reason)
            return
        }
        listeners.append(listener)
        condition.unlock()
    }

    /// Waits ms; true when it was cancelled meanwhile.
    func wait(_ ms: Double) -> Bool {
        let deadline = Date().addingTimeInterval(ms / 1000)
        condition.lock()
        defer { condition.unlock() }
        while reason == nil && condition.wait(until: deadline) {}
        return reason != nil
    }

    /// Waits ms, or throws the reason once it is cancelled.
    func sleep(_ ms: Double) throws {
        if wait(ms) { throw reason! }
    }
}

/// A mutable value threads share, guarded by the caller's lock.
final class Box<T> {
    var value: T

    init(_ value: T) { self.value = value }
}

/// A value to come, which one thread sets and others wait for.
final class Future<T> {
    private let condition = NSCondition()
    private var value: T?

    /// Sets the value once; false when it was already set.
    @discardableResult
    func settle(_ result: T) -> Bool {
        condition.lock()
        defer { condition.unlock() }
        guard value == nil else { return false }
        value = result
        condition.broadcast()
        return true
    }

    func wait() -> T {
        condition.lock()
        defer { condition.unlock() }
        while value == nil { condition.wait() }
        return value!
    }
}

/// What a handler gets: the job, and the way to report on it.
final class Job {
    let id: String
    let name: String
    /// The job's data, as parsed JSON.
    let data: JSON
    /// Whether the job has data at all (a null is data).
    let hasData: Bool
    let attempt: Int64
    fileprivate let onLog: (String) -> Void
    fileprivate let onProgress: (JSON) -> Void

    fileprivate init(_ job: JObject, onLog: @escaping (String) -> Void, onProgress: @escaping (JSON) -> Void) {
        id = job["id"]!.string!
        name = job["name"]!.string!
        data = job["data"] ?? .null
        hasData = job.has("data")
        attempt = Protocol.whole(job["attempt"])
        self.onLog = onLog
        self.onProgress = onProgress
    }

    /// A member of the job's data when the data is an object.
    func field(_ key: String) -> JSON? { data[key] }

    /// Adds a line to the job's log: streamed at once on http-stream, sent with the outcome on http.
    func log(_ line: String) { onLog(line) }

    /// Sets the job's progress, any JSON.
    func progress(_ value: JSON) { onProgress(value) }
}

/// A handler: the job and its cancellation in, the result (any JSON; nil for none) out, or a thrown JobError.
typealias Handler = (Job, Cancel) throws -> JSON?

/// The handlers, by job name. Replace them with your own.
let handlers: [String: Handler] = [
    "echo": { job, _ in job.hasData ? job.data : nil },
    "progress": { job, _ in
        job.progress(50)
        job.log("half way")
        return .object(JObject(["done": true]))
    },
    "fail": { job, _ in
        let message = job.field("message")
        throw JobError.failed(message == nil ? "failed" : message!.string ?? message!.text)
    },
    "fatal": { _, _ in throw JobError.unrecoverable("this job cannot succeed") },
    "slow": { job, cancel in
        let ms = job.field("ms")?.number ?? 60_000
        let every = job.field("everyMs")?.number
        let end = Double(Protocol.nowMs()) + ms
        var step = 0
        while Double(Protocol.nowMs()) < end {
            try cancel.sleep(min(every ?? ms, max(0, end - Double(Protocol.nowMs()))))
            if every != nil && Double(Protocol.nowMs()) < end {
                step += 1
                job.progress(JSON(step))
            }
        }
        return .object(JObject(["slept": .number(ms)]))
    },
]

/// The names the handshake lists, in a fixed order.
let handlerNames = ["echo", "progress", "fail", "fatal", "slow"]

// ── State ──────────────────────────────────────────────────────────────

/// Hears one attempt's start and events, for a stream.
final class Watch {
    let started: (Bool) -> Void
    let progressed: (JSON) -> Void
    let logged: (Int64, String) -> Void

    init(started: @escaping (Bool) -> Void, progressed: @escaping (JSON) -> Void, logged: @escaping (Int64, String) -> Void) {
        self.started = started
        self.progressed = progressed
        self.logged = logged
    }
}

/// The watches of one attempt.
final class WatchSet {
    var list: [Watch] = []
}

enum Stored {
    case fence(String)
    case running
    case done(JObject)
    case alias(String)
}

/// One lock for the decisions that must not interleave: slots, fences, records.
let gate = NSRecursiveLock()
var store: [String: (Stored, Int64)] = [:]
let replay = Protocol.ReplayCache()
var controllers: [String: Cancel] = [:]
var inProgress: [String: Future<JObject>] = [:]
var watchers: [String: WatchSet] = [:]
var streams: [String: StreamLog] = [:]
var inFlight = 0
var draining = false
var openRequests = 0
let output = NSLock()

func locked<T>(_ work: () throws -> T) rethrows -> T {
    gate.lock()
    defer { gate.unlock() }
    return try work()
}

/// One JSON line on standard output, for whoever runs this.
func report(_ line: JSON) {
    output.lock()
    defer { output.unlock() }
    FileHandle.standardOutput.write((line.text + "\n").data(using: .utf8)!)
}

func storeGet(_ key: String, _ now: Int64) -> Stored? {
    guard let (value, expiresAt) = store[key], expiresAt > now else {
        store[key] = nil
        return nil
    }
    return value
}

func attemptId(_ ns: String, _ queue: String, _ job: String, _ attempt: Int64) -> String {
    JSON.array([.string(ns), .string(queue), .string(job), JSON(attempt)]).text
}

func fenceAt(_ fence: String) -> Int64 { Int64(fence[fence.index(after: fence.lastIndex(of: ":")!)...]) ?? 0 }

/// Negative when a is the older claim; nil when two claims at one instant cannot be ordered.
func compareFences(_ a: String, _ b: String) -> Int64? {
    if a == b { return 0 }
    let (left, right) = (fenceAt(a), fenceAt(b))
    return left == right ? nil : left - right
}

func capacity() -> JSON {
    locked {
        .object(
            JObject([
                "inFlight": JSON(inFlight),
                "max": JSON(Config.maxConcurrency),
                "accepting": .bool(!draining && inFlight < Config.maxConcurrency),
            ]))
    }
}

func rejected(_ job: JObject, _ code: String, _ retryAfter: Int64? = nil) -> JObject {
    var out = JObject(["op": "rejected", "job": job["id"]!, "attempt": job["attempt"]!, "fence": job["fence"]!, "code": .string(code)])
    if let retryAfter { out["retryAfterMs"] = JSON(retryAfter) }
    return out
}

/// The least of the executor's limit, the job's timeout, and the gateway's deadline less its own now.
func budgetOf(_ envelope: JObject, _ job: JObject) -> Int64 {
    var budget = Int64(Config.maxDurationMs)
    if let timeout = job["timeoutMs"]?.number, timeout > 0, timeout < Double(budget) { budget = Int64(timeout) }
    return max(0, min(budget, Protocol.whole(envelope["deadlineAt"]) - Protocol.whole(envelope["now"])))
}

func withJob(_ outcome: JObject, _ job: JObject) -> JObject {
    var out = outcome
    out["job"] = job["id"]
    out["attempt"] = job["attempt"]
    return out
}

// ── Attempts ───────────────────────────────────────────────────────────

/// Runs one attempt in a reserved slot; answers at the first of its return, its time, or a cancel.
func execute(_ envelope: JObject, _ job: JObject, _ handler: @escaping Handler, _ release: @escaping () -> Void) -> JObject {
    let id = attemptId(envelope["namespace"]!.string!, envelope["queue"]!.string!, job["id"]!.string!, Protocol.whole(job["attempt"]))
    let cancel = Cancel()
    let heard: WatchSet = locked {
        controllers[id] = cancel
        let set = watchers[id] ?? WatchSet()
        watchers[id] = set
        return set
    }
    func snapshot() -> [Watch] { locked { heard.list } }
    for watch in snapshot() { watch.started(false) }
    let started = Protocol.nowMs()
    report(.object(JObject(["ran": job["name"]!, "job": job["id"]!, "attempt": job["attempt"]!, "at": JSON(started)])))
    // What the handler reported, and whether the outcome is settled; under the gate.
    let logs = Box([JSON]())
    let progress = Box(JSON?.none)
    let over = Box(false)
    let settled = Future<JObject>()

    let base = { () -> JObject in
        var out = JObject(["job": job["id"]!, "attempt": job["attempt"]!, "fence": job["fence"]!, "durationMs": JSON(Protocol.nowMs() - started)])
        locked {
            if let value = progress.value { out["progress"] = value }
            if !logs.value.isEmpty { out["logs"] = .array(logs.value) }
        }
        return out
    }
    let failure = { (error: Error) -> JObject in
        let (name, message) = (error as? JobError).map { ($0.name, $0.message) } ?? ("Error", "\(error)")
        var out = JObject(["op": "fail"])
        for (key, value) in base().members { out[key] = value }
        out["status"] = .string(name == "UnrecoverableJobError" ? "failed-fatal" : "failed")
        out["error"] = .object(JObject(["name": .string(name), "message": .string(message)]))
        return out
    }
    let settle = { (outcome: JObject) in
        let first: Bool = locked {
            if over.value { return false }
            over.value = true
            return true
        }
        if first { settled.settle(outcome) }
    }
    let api = Job(
        job,
        onLog: { line in
            let at: Int64? = locked {
                if over.value { return nil }
                let now = Protocol.nowMs()
                logs.value.append(.object(JObject(["at": JSON(now), "line": .string(line)])))
                return now
            }
            if let at { for watch in snapshot() { watch.logged(at, line) } }
        },
        onProgress: { value in
            let fresh: Bool = locked {
                if over.value { return false }
                progress.value = value
                return true
            }
            if fresh { for watch in snapshot() { watch.progressed(value) } }
        })

    let ms = budgetOf(envelope, job)
    if ms <= 0 { cancel.abort(JobError(name: "JobTimeoutError", message: "Timed out after 0ms")) }
    cancel.onAbort { reason in settle(failure(reason)) }
    let timer = DispatchWorkItem { cancel.abort(JobError(name: "JobTimeoutError", message: "Timed out after \(ms)ms")) }
    DispatchQueue.global().asyncAfter(deadline: .now() + .milliseconds(Int(ms)), execute: timer)
    let worker = Thread {
        defer {
            release()
            locked { if controllers[id] === cancel { controllers[id] = nil } }
        }
        guard !cancel.aborted else { return }
        do {
            let result = try handler(api, cancel)
            var out = JObject(["op": "result"])
            for (key, value) in base().members { out[key] = value }
            out["status"] = "completed"
            if let result { out["result"] = result }
            settle(out)
        } catch {
            settle(failure(error))
        }
    }
    worker.stackSize = 1 << 20
    worker.start()
    let outcome = settled.wait()
    timer.cancel()
    locked { if watchers[id] === heard { watchers[id] = nil } }
    return outcome
}

/// The protocol's canary: steps progress values stepMs apart, one log line, its nonce back.
func canary(_ job: Job, _ cancel: Cancel) throws -> JSON? {
    let data = job.data.object
    func bounded(_ key: String, _ fallback: Int64, _ maximum: Int64) -> Int64? {
        guard let data, data.has(key) else { return fallback }
        return Protocol.isInt(data[key], 0) && Protocol.whole(data[key]) <= maximum ? Protocol.whole(data[key]) : nil
    }
    let steps = bounded("steps", 3, 10)
    let stepMs = bounded("stepMs", 100, 1_000)
    guard data != nil, let nonce = data?["nonce"]?.string, Protocol.units(nonce) <= 128, let steps, let stepMs else {
        throw JobError.unrecoverable("A canary's data is { nonce: string (≤ 128), steps?: 0–10, stepMs?: 0–1000 }")
    }
    if steps > 0 {
        for step in 1...steps {
            _ = cancel.wait(Double(stepMs))
            job.progress(JSON(Protocol.jsRound(Double(step) / Double(steps) * 100)))
        }
    }
    job.log("canary \(nonce)")
    return .object(JObject(["nonce": .string(nonce), "checks": .array([])]))
}

/// One job of an invoke: refused, joined, answered from memory, or run. The watch hears it, for a stream.
func runJob(_ envelope: JObject, _ job: JObject, _ watch: Watch? = nil) -> JObject {
    let name = job["name"]!.string!
    let isCanary = name == canaryName
    let isRun = envelope["kind"]?.string == "run"
    guard let handler: Handler = isRun ? nil : (isCanary ? canary : handlers[name]) else {
        let message = isRun ? "No run handler for runner \"\(name)\" on this executor" : "No handler for \"\(name)\" on this executor"
        return JObject([
            "op": "fail", "job": job["id"]!, "attempt": job["attempt"]!, "fence": job["fence"]!,
            "status": "handler-not-found",
            "error": .object(JObject(["name": "HandlerNotFoundError", "message": .string(message)])),
        ])
    }
    let id = attemptId(envelope["namespace"]!.string!, envelope["queue"]!.string!, job["id"]!.string!, Protocol.whole(job["attempt"]))
    let key = job["idempotencyKey"]!.string!
    enum Decision { case refused(JObject), joined(Future<JObject>, WatchSet?), run(Future<JObject>) }
    let decision: Decision = locked {
        if !isCanary, let joined = inProgress[key] {
            let heard = watch == nil ? nil : watchers[id]
            if let watch { heard?.list.append(watch) }
            return .joined(joined, heard)
        }
        if draining { return .refused(rejected(job, "DRAINING", 0)) }
        if inFlight >= Config.maxConcurrency { return .refused(rejected(job, "BUSY", retryAfterMs)) }
        inFlight += 1
        let pending = Future<JObject>()
        if !isCanary { inProgress[key] = pending }
        return .run(pending)
    }
    switch decision {
    case .refused(let out):
        return out
    case .joined(let joined, let heard):
        // A redelivery of an attempt in progress here joins it, holding no slot.
        watch?.started(true)
        let outcome = joined.wait()
        if let watch { locked { heard?.list.removeAll { $0 === watch } } }
        return withJob(outcome, job)
    case .run(let pending):
        var released = false
        let release = {
            locked {
                if !released {
                    released = true
                    inFlight -= 1
                }
            }
        }
        let outcome = runReserved(envelope, job, handler, release, watch, id, key, isCanary)
        pending.settle(outcome)
        locked { if inProgress[key] === pending { inProgress[key] = nil } }
        return outcome
    }
}

private func runReserved(
    _ envelope: JObject, _ job: JObject, _ handler: @escaping Handler, _ release: @escaping () -> Void,
    _ watch: Watch?, _ id: String, _ key: String, _ isCanary: Bool
) -> JObject {
    func subscribe() {
        guard let watch else { return }
        locked {
            let set = watchers[id] ?? WatchSet()
            set.list.append(watch)
            watchers[id] = set
        }
    }
    // The canary writes nothing durable, so it is neither fenced nor remembered.
    if isCanary {
        subscribe()
        return execute(envelope, job, handler, release)
    }
    let now = Protocol.nowMs()
    let fence = job["fence"]!.string!
    let fenceKey = "f:" + JSON.array([envelope["namespace"]!, envelope["queue"]!, job["id"]!]).text
    let attemptKey = "a:\(key)"
    let early: JObject? = locked {
        var stored: String?
        if case .fence(let value)? = storeGet(fenceKey, now) { stored = value }
        let order = stored.flatMap { compareFences(fence, $0) }
        if let order, order < 0 {
            release()
            return rejected(job, "STALE_FENCE")
        }
        // Two claims at one instant cannot be ordered: let through, never stored.
        if stored == nil || order != nil { store[fenceKey] = (.fence(fence), now + idempotencyTtlMs) }
        if case .done(let outcome)? = storeGet(attemptKey, now) {
            release()
            return withJob(outcome, job)
        }
        let runningUntil = now + budgetOf(envelope, job) + runningGraceMs
        store[attemptKey] = (.running, runningUntil)
        store["s:\(id)"] = (.alias(key), max(runningUntil, now + idempotencyTtlMs))
        return nil
    }
    if let early { return early }
    subscribe()
    let outcome = execute(envelope, job, handler, release)
    var retained = outcome
    retained["job"] = nil
    retained["attempt"] = nil
    let at = Protocol.nowMs()
    locked {
        store[attemptKey] = (.done(retained), at + idempotencyTtlMs)
        store["s:\(id)"] = (.alias(key), at + idempotencyTtlMs)
    }
    return outcome
}

func refHead(_ ref: JObject) -> JObject {
    JObject([
        "queue": .object(JObject(["ns": ref["queue"]!["ns"]!, "queue": ref["queue"]!["queue"]!])),
        "job": ref["job"]!,
        "attempt": ref["attempt"]!,
    ])
}

func refId(_ ref: JObject) -> String {
    attemptId(ref["queue"]!["ns"]!.string!, ref["queue"]!["queue"]!.string!, ref["job"]!.string!, Protocol.whole(ref["attempt"]))
}

/// What the executor knows of one attempt.
func statusOf(_ ref: JObject) -> JSON {
    var out = refHead(ref)
    let id = refId(ref)
    let (record, running): (Stored?, Bool) = locked {
        let now = Protocol.nowMs()
        var record: Stored?
        if case .alias(let key)? = storeGet("s:\(id)", now) { record = storeGet("a:\(key)", now) }
        return (record, controllers[id] != nil)
    }
    switch record {
    case .done(let outcome)?:
        out["state"] = "done"
        out["outcome"] = .object(outcome)
    case .running?:
        out["state"] = "running"
    default:
        out["state"] = running ? "running" : "unknown"
    }
    return .object(out)
}

/// Aborts the named attempts running here.
func cancelJobs(_ refs: [JSON], _ reason: String?) -> JSON {
    .array(
        refs.map { item in
            let ref = item.object!
            let cancel = locked { controllers[refId(ref)] }
            let cancelled = cancel != nil && !cancel!.aborted
            if cancelled {
                cancel!.abort(JobError(name: "AbortError", message: reason.map { "Cancelled by the gateway (\($0))" } ?? "Cancelled by the gateway"))
            }
            var head = refHead(ref)
            head["cancelled"] = .bool(cancelled)
            return .object(head)
        })
}

// ── Streams ────────────────────────────────────────────────────────────

/// One answer a stream writes to.
final class StreamReader {
    let response: Response
    let format: String
    private(set) var dead = false

    init(_ response: Response, _ format: String) {
        self.response = response
        self.format = format
    }

    func write(_ text: String) {
        guard !dead else { return }
        do { try response.write(text) } catch { dead = true }
    }
}

/// One streamed invoke's frames, numbered and MAC'd, kept a minute for a re-attach.
final class StreamLog {
    private let sid: String
    private let condition = NSCondition()
    private var frames: [(Int64, String, String)] = []
    private var bytes = 0
    private var dropped: Int64 = 0
    private var readers: [StreamReader] = []
    private(set) var seq: Int64 = 0
    private(set) var endedAt: Int64?

    init(_ sid: String) { self.sid = sid }

    func write(_ message: JObject) {
        condition.lock()
        defer { condition.unlock() }
        guard endedAt == nil else { return }
        seq += 1
        let op = message["op"]!.string!
        let line = Protocol.frame(sid: sid, seq: seq, json: JSON.object(message).text, secret: Config.secrets[0])
        frames.append((seq, op, line))
        bytes += line.utf8.count
        while bytes > streamRetainedBytes && frames.count > 1 {
            let gone = frames.removeFirst()
            bytes -= gone.2.utf8.count
            dropped = gone.0
        }
        for reader in readers { reader.write(Protocol.streamChunk(reader.format, seq, op, line)) }
    }

    func end() {
        condition.lock()
        defer { condition.unlock() }
        if endedAt == nil { endedAt = Protocol.nowMs() }
        condition.broadcast()
    }

    /// Sends the frames after `after`, then the live ones; false when it cannot.
    func attach(_ reader: StreamReader, after: Int64) -> Bool {
        condition.lock()
        defer { condition.unlock() }
        guard after <= seq, after >= dropped else { return false }
        if reader.format == "sse" { reader.write(": open\n\n") }
        for (number, op, line) in frames where number > after { reader.write(Protocol.streamChunk(reader.format, number, op, line)) }
        if endedAt == nil { readers.append(reader) }
        return true
    }

    /// Holds the answer open until the stream ends or its reader goes.
    func follow(_ reader: StreamReader) {
        condition.lock()
        defer { condition.unlock() }
        while endedAt == nil && !reader.dead { _ = condition.wait(until: Date().addingTimeInterval(0.2)) }
        readers.removeAll { $0 === reader }
    }

    func detach(_ reader: StreamReader) {
        condition.lock()
        defer { condition.unlock() }
        readers.removeAll { $0 === reader }
    }
}

func sweepStreams() {
    let now = Protocol.nowMs()
    locked { streams = streams.filter { $0.value.endedAt.map { now - $0 <= streamLingerMs } ?? true } }
}

func streamHeaders(_ format: String, _ reply: String) -> [(String, String)] {
    var headers = [
        ("content-type", format == "sse" ? "text/event-stream; charset=utf-8" : "application/x-ndjson; charset=utf-8"),
        ("cache-control", "no-cache, no-transform"),
        ("x-accel-buffering", "no"),
        ("bun-jobs-protocol", "1"),
    ]
    if !reply.isEmpty { headers.append(("bun-jobs-id", reply)) }
    return headers
}

/// Runs work for each item on a thread of its own, and answers their results in order.
func inParallel<T>(_ count: Int, _ work: @escaping (Int) -> T) -> [T] {
    let futures = (0..<count).map { _ in Future<T>() }
    for index in 0..<count {
        let thread = Thread { futures[index].settle(work(index)) }
        thread.stackSize = 1 << 20
        thread.start()
    }
    return futures.map { $0.wait() }
}

func streamInvoke(_ response: Response, _ envelope: JObject, _ jobs: [JObject], _ format: String, _ reply: String) throws {
    sweepStreams()
    let sid = envelope["id"]!.string!
    let log = StreamLog(sid)
    locked { streams[sid] = log }
    try response.head(200, streamHeaders(format, reply))
    let reader = StreamReader(response, format)
    _ = log.attach(reader, after: 0)
    let runningLock = NSLock()
    let running = Box(JObject())
    let beating = Cancel()
    let beat = Thread {
        while !beating.wait(Double(min(Config.heartbeatMs, streamHeartbeatCapMs))) {
            runningLock.lock()
            let list = running.value.members.map { $0.1 }
            runningLock.unlock()
            log.write(JObject(["op": "heartbeat", "running": .array(list), "capacity": capacity(), "at": JSON(Protocol.nowMs())]))
        }
    }
    beat.start()
    _ = inParallel(jobs.count) { index -> Bool in
        let job = jobs[index]
        let jobId = job["id"]!.string!
        var pseq: Int64 = 0
        var streamed = false
        let watch = Watch(
            started: { duplicate in
                streamed = true
                runningLock.lock()
                running.value[jobId] = .object(JObject(["job": .string(jobId), "attempt": job["attempt"]!, "since": JSON(Protocol.nowMs())]))
                runningLock.unlock()
                var accepted = JObject(["op": "accepted", "job": .string(jobId), "attempt": job["attempt"]!, "fence": job["fence"]!])
                if duplicate { accepted["duplicate"] = true }
                accepted["at"] = JSON(Protocol.nowMs())
                log.write(accepted)
            },
            progressed: { value in
                pseq += 1
                log.write(
                    JObject([
                        "op": "progress", "job": .string(jobId), "attempt": job["attempt"]!, "pseq": JSON(pseq), "progress": value,
                        "at": JSON(Protocol.nowMs()),
                    ]))
            },
            logged: { at, line in
                log.write(
                    JObject([
                        "op": "log", "job": .string(jobId), "attempt": job["attempt"]!, "level": "info", "message": .string(line), "at": JSON(at),
                    ]))
            })
        var outcome = index < Config.maxBatch ? runJob(envelope, job, watch) : rejected(job, "BUSY", 0)
        runningLock.lock()
        running.value[jobId] = nil
        runningLock.unlock()
        // Lines already sent as frames are not sent twice.
        if streamed { outcome["logs"] = nil }
        outcome["at"] = JSON(Protocol.nowMs())
        log.write(outcome)
        return true
    }
    beating.abort(JobError.failed("over"))
    log.write(JObject(["op": "close", "code": "COMPLETE", "at": JSON(Protocol.nowMs())]))
    log.end()
    log.detach(reader)
    try response.finish()
}

// ── Answers ────────────────────────────────────────────────────────────

/// Sends JSON; signed as a response once `signed` is the authenticated
/// request's id (or ""). A request not yet authenticated gets no signature,
/// so nobody obtains one over bytes they chose.
func send(
    _ response: Response, _ status: Int, _ body: JSON, _ signed: String?, _ contentType: String = "application/json",
    _ extra: [(String, String)] = []
) throws {
    let text = body.text
    var headers =
        [
            ("content-type", contentType),
            ("cache-control", "no-store"),
            ("bun-jobs-protocol", "1"),
            ("content-length", String(text.utf8.count)),
        ] + extra
    if let signed {
        headers.append(
            ("bun-jobs-signature", Protocol.sign(Array(text.utf8), direction: "response", secrets: Config.secrets, nowMs: Protocol.nowMs())))
        if !signed.isEmpty { headers.append(("bun-jobs-id", signed)) }
    }
    try response.head(status, headers)
    try response.finish(text)
}

func problem(
    _ response: Response, _ status: Int, _ code: String, _ signed: String?, _ extras: JObject = JObject(),
    _ headers: [(String, String)] = []
) throws {
    try send(response, status, Protocol.problemBody(status, code, extras), signed, "application/problem+json", headers)
}

/// An id worth echoing, or "".
func echoable(_ value: String?) -> String { Protocol.isId(value) ? value! : "" }

// ── Routes ─────────────────────────────────────────────────────────────

func route(_ request: Request, _ response: Response) throws {
    let path = request.path
    let mount = Config.mount
    guard mount.isEmpty || path == mount || path.hasPrefix(mount + "/") || path == "/healthz" || path == "/readyz" else {
        try send(
            response, 404,
            .object(
                JObject([
                    "type": "about:blank", "title": "Not Found", "status": 404,
                    "detail": .string("The remote executor is mounted at \(mount.isEmpty ? "/" : mount)"),
                ])), nil, "application/problem+json")
        return
    }
    let method = request.method.uppercased()
    if method == "GET" || method == "HEAD" {
        var trimmed = path
        while trimmed.hasSuffix("/") { trimmed.removeLast() }
        let segment = trimmed.split(separator: "/").last.map(String.init) ?? ""
        let query = request.query
        if let sid = query["stream"] {
            try reattach(request, response, sid)
        } else if segment == "healthz" {
            try send(response, 200, .object(JObject(["ok": true])), nil)
        } else if segment == "readyz" {
            let (isDraining, busy) = locked { (draining, inFlight >= Config.maxConcurrency) }
            if isDraining {
                try send(response, 503, .object(JObject(["ready": false, "reason": "draining"])), nil)
            } else if busy {
                try send(response, 503, .object(JObject(["ready": false, "reason": "busy"])), nil)
            } else {
                try send(response, 200, .object(JObject(["ready": true])), nil)
            }
        } else {
            try handshake(request, response)
        }
        return
    }
    guard method == "POST" else {
        try problem(
            response, 405, "UNSUPPORTED_OP", nil, JObject(["detail": "GET answers the handshake; every other operation is a POST"]),
            [("allow", "GET, HEAD, POST")])
        return
    }
    try post(request, response)
}

func handshake(_ request: Request, _ response: Response) throws {
    let header = request["bun-jobs-signature"]
    let id = request["bun-jobs-id"]
    let authenticated: JSON =
        header == nil
        ? .null
        : .bool(Protocol.verify(nil, header: header, direction: "request", secrets: Config.secrets, now: Protocol.nowMs(), id: id, replay: replay).ok)
    var document = JObject([
        "v": 1, "op": "handshake", "protocols": [1], "authenticated": authenticated,
        "maxBatch": JSON(Config.maxBatch), "maxDurationMs": JSON(Config.maxDurationMs), "now": JSON(Protocol.nowMs()),
    ])
    guard case .bool(true) = authenticated else {
        try send(response, 200, .object(document), nil)
        return
    }
    var features = JObject()
    for name in ["cancel", "health", "canary", "replay-protection", "progress-stream", "stream-resume", "idempotency", "fencing", "attempt-status"] {
        features[name] = "v1"
    }
    #if swift(>=6.1)
        let version = "6.1"
    #else
        let version = "6.0"
    #endif
    document["name"] = .string(Config.name)
    document["runtime"] = .string("swift/\(version)")
    document["sdk"] = .string(sdk)
    document["names"] = .array(handlerNames.map { .string($0) })
    document["maxBodyBytes"] = JSON(Config.maxBodyBytes)
    document["features"] = .object(features)
    document["secretHash"] = .string(Protocol.secretHash(Config.secrets[0]))
    try send(response, 200, .object(document), echoable(id))
}

/// A re-attach: the frames of a stream after last-event-id.
func reattach(_ request: Request, _ response: Response, _ sid: String) throws {
    let id = request["bun-jobs-id"]
    let after = (request["last-event-id"] ?? "").trimmingCharacters(in: .whitespaces)
    guard Protocol.isId(id) else {
        try problem(response, 401, "SIGNATURE_MISSING", nil, JObject(["detail": "A re-attach needs a bun-jobs-id"]))
        return
    }
    let from = after.isEmpty ? "0" : after
    let verified = Protocol.verify(
        Array("BJ1-REATTACH\n\(sid)\n\(from)\n\(id!)".utf8), header: request["bun-jobs-signature"],
        direction: "request", secrets: Config.secrets, now: Protocol.nowMs(), replay: replay)
    guard verified.ok else {
        try problem(response, 401, verified.code, nil, JObject(["detail": .string(verified.detail)]))
        return
    }
    sweepStreams()
    let log = locked { streams[sid] }
    let format = Protocol.negotiateStream(request["accept"]) ?? "sse"
    let valid = from == "0" || (from.count <= 16 && from.first != "0" && from.allSatisfy { $0.isASCII && $0.isNumber })
    guard let log, valid, Int64(from)! <= log.seq else {
        try problem(response, 404, "ATTEMPT_UNKNOWN", id, JObject(["detail": "This executor does not hold that stream from there"]))
        return
    }
    try response.head(200, streamHeaders(format, id!))
    let reader = StreamReader(response, format)
    if log.attach(reader, after: Int64(from)!) { log.follow(reader) }
    try response.finish()
}

/// The protocol header, the size, the signature, JSON, the version, the schema, then the op.
func post(_ request: Request, _ response: Response) throws {
    let unsupported = JObject(["detail": "This executor speaks protocol 1", "supported": [1]])
    if let version = request["bun-jobs-protocol"], version.trimmingCharacters(in: .whitespaces) != "1" {
        try problem(response, 400, "UNSUPPORTED_PROTOCOL", nil, unsupported)
        return
    }
    guard let raw = request.body else {
        try problem(
            response, 413, "TOO_LARGE", nil, JObject(["detail": .string("The body is larger than \(Config.maxBodyBytes) bytes")]),
            [("connection", "close")])
        return
    }
    let verified = Protocol.verify(
        raw, header: request["bun-jobs-signature"], direction: "request", secrets: Config.secrets,
        now: Protocol.nowMs(), replay: replay)
    guard verified.ok else {
        var extras = JObject(["detail": .string(verified.detail)])
        if let skew = verified.skewMs { extras["context"] = .object(JObject(["skewMs": JSON(skew)])) }
        try problem(response, 401, verified.code, nil, extras)
        return
    }
    let signed = echoable(request["bun-jobs-id"])
    guard let parsed = JSON.parse(raw) else {
        try problem(
            response, 400, "VALIDATION", signed,
            JObject([
                "detail": "The body is not UTF-8 JSON",
                "issues": [.object(JObject(["target": "body", "path": "", "message": "Not valid JSON"]))],
            ]))
        return
    }
    if let v = parsed["v"]?.number, v != 1 {
        try problem(response, 400, "UNSUPPORTED_PROTOCOL", signed, unsupported)
        return
    }
    guard let message = parsed.object else {
        try problem(
            response, 400, "VALIDATION", signed,
            JObject([
                "detail": "The message is not an object",
                "issues": [.object(JObject(["target": "body", "path": "", "message": "Expected an object"]))],
            ]))
        return
    }
    guard let op = message["op"]?.string, Protocol.requestOps.contains(op) else {
        let what = message["op"]?.string.map { "\"\($0)\"" } ?? "a message without an op"
        try problem(response, 400, "UNSUPPORTED_OP", signed, JObject(["detail": .string("This executor does not accept \(what)")]))
        return
    }
    let issues = Protocol.validate(message)
    guard issues.isEmpty else {
        try problem(response, 400, "VALIDATION", signed, JObject(["detail": "The message does not match its op's schema", "issues": .array(issues)]))
        return
    }
    let reply = echoable(message["id"]?.string)
    try dispatch(request, response, message, reply.isEmpty ? signed : reply)
}

func dispatch(_ request: Request, _ response: Response, _ message: JObject, _ reply: String) throws {
    let id = message["id"]!
    switch message["op"]!.string! {
    case "invoke":
        let jobs = message["jobs"]!.array!.map { $0.object! }
        var seen = Set<String>()
        var issues: [JSON] = []
        for (index, job) in jobs.enumerated() where !seen.insert(job["id"]!.string!).inserted {
            issues.append(
                .object(JObject(["target": "body", "path": .string("jobs.\(index).id"), "message": "A job id may appear once per invoke"])))
        }
        guard issues.isEmpty else {
            try problem(response, 400, "VALIDATION", reply, JObject(["issues": .array(issues)]))
            return
        }
        if let format = Protocol.negotiateStream(request["accept"]) {
            try streamInvoke(response, message, jobs, format, reply)
            return
        }
        let outcomes = inParallel(jobs.count) { index in index < Config.maxBatch ? runJob(message, jobs[index]) : rejected(jobs[index], "BUSY", 0) }
        try send(
            response, 200,
            .object(
                JObject([
                    "v": 1, "op": "invoke-result", "id": id, "now": JSON(Protocol.nowMs()),
                    "outcomes": .array(outcomes.map { .object($0) }), "capacity": capacity(),
                ])), reply)
    case "cancel":
        try send(
            response, 200,
            .object(
                JObject([
                    "v": 1, "op": "cancel-result", "id": id, "jobs": cancelJobs(message["jobs"]!.array!, message["reason"]?.string),
                    "at": JSON(Protocol.nowMs()),
                ])), reply)
    case "ping":
        try send(response, 200, .object(JObject(["v": 1, "op": "pong", "id": id, "capacity": capacity(), "at": JSON(Protocol.nowMs())])), reply)
    case "health":
        let current = capacity()
        try send(
            response, 200,
            .object(
                JObject([
                    "v": 1, "op": "health-result", "id": id, "ok": current["accepting"]!, "capacity": current, "checks": [],
                    "at": JSON(Protocol.nowMs()),
                ])), reply)
    default:
        try send(
            response, 200,
            .object(
                JObject([
                    "v": 1, "op": "status-result", "id": id, "jobs": .array(message["jobs"]!.array!.map { statusOf($0.object!) }),
                    "at": JSON(Protocol.nowMs()),
                ])), reply)
    }
}

// ── The self-test ──────────────────────────────────────────────────────

/// Answers the conformance kit's signing and frame inputs from standard input.
func selfTest() {
    let input = JSON.parse(Array(FileHandle.standardInput.readDataToEndOfFile()))!
    func body(_ value: JSON?) -> [UInt8]? { value?.string.map { Array($0.utf8) } }
    func secrets(_ value: JSON?) -> [String] { value!.array!.map { $0.string! } }
    let sign: [JSON] = input["sign"]!.array!.map { v in
        .string(
            Protocol.sign(
                body(v["body"]), direction: v["direction"]!.string!, secrets: secrets(v["secrets"]),
                nowMs: Protocol.whole(v["t"]) * 1000, id: v["id"]?.string))
    }
    let verify: [JSON] = input["verify"]!.array!.map { v in
        let result = Protocol.verify(
            body(v["body"]), header: v["header"]?.string, direction: v["direction"]!.string!, secrets: secrets(v["secrets"]),
            now: Protocol.whole(v["nowMs"]), id: v["id"]?.string)
        return .string(result.ok ? "OK" : result.code)
    }
    let hashes: [JSON] = input["secretHash"]!.array!.map { .string(Protocol.secretHash($0.string!)) }
    let frames: [JSON] = input["frames"]!.array!.map { v in
        .string(
            Protocol.frame(
                sid: v["sid"]!.string!, seq: Protocol.whole(v["seq"]), json: v["json"]!.string!, secret: v["secret"]!.string!,
                direction: v["dir"]!.string!, ack: Protocol.whole(v["ack"])))
    }
    var answer = JObject(["sign": .array(sign), "verify": .array(verify), "secretHash": .array(hashes), "frames": .array(frames)])
    if input["binary"] != nil {
        for (key, value) in Tcp.selfTest(input).members { answer[key] = value }
    }
    report(.object(answer))
}

// ── The server ─────────────────────────────────────────────────────────

func serve() -> Never {
    func fatal(_ text: String) -> Never {
        FileHandle.standardError.write((text + "\n").data(using: .utf8)!)
        exit(2)
    }
    if Config.secrets.isEmpty { fatal("EXECUTOR_SECRET is required: the secret shared with the workers") }
    if Config.secrets.contains(where: { $0.utf8.count < 32 }) { fatal("EXECUTOR_SECRET: each key must be at least 32 bytes") }
    signal(SIGPIPE, SIG_IGN)
    if ProcessInfo.processInfo.environment["EXECUTOR_BINDING"] == "tcp" { Tcp.serve() }
    let port = Http.listen(host: Config.host, port: Config.port, maxBodyBytes: Config.maxBodyBytes) { request, response in
        locked { openRequests += 1 }
        defer { locked { openRequests -= 1 } }
        do {
            try route(request, response)
        } catch is Gone {
            return
        } catch {
            FileHandle.standardError.write("request failed: \(error)\n".data(using: .utf8)!)
            if !response.started {
                try? problem(response, 500, "INTERNAL", nil, JObject(["detail": "The executor failed to answer"]))
            }
        }
    }
    let host = Config.host.contains(":") ? "[\(Config.host)]" : Config.host
    report(
        .object(JObject(["listening": .string("http://\(host):\(port)\(Config.mount.isEmpty ? "/" : Config.mount)"), "pid": JSON(Int(getpid()))])))

    // SIGTERM: stop taking work, finish what runs (at most the grace), exit 0.
    signal(SIGTERM, SIG_IGN)
    let term = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .global())
    term.setEventHandler {
        let first: Bool = locked {
            if draining { return false }
            draining = true
            return true
        }
        guard first else { return }
        let deadline = Protocol.nowMs() + Int64(Config.drainGraceMs)
        // Every attempt finished and every answer sent, its stream's included.
        while locked({ inFlight > 0 || openRequests > 0 }) && Protocol.nowMs() < deadline { usleep(10_000) }
        for log in locked({ Array(streams.values) }) { log.end() }
        exit(0)
    }
    term.resume()
    let sweeper = DispatchSource.makeTimerSource(queue: .global())
    sweeper.schedule(deadline: .now() + 60, repeating: 60)
    sweeper.setEventHandler {
        let now = Protocol.nowMs()
        locked { store = store.filter { $0.value.1 > now } }
    }
    sweeper.resume()
    while true { sleep(3600) }
}
