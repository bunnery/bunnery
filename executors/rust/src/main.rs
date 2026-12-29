//! A reference remote executor for @bunnery/jobs in Rust, protocol version 1
//! over HTTP (`http` and `http-stream`) and, with EXECUTOR_BINDING=tcp, the
//! `tcp` binding (`tcp.rs`), on the standard library alone.
//!
//! ```text
//! cargo build --release --offline
//! EXECUTOR_SECRET=change-me-to-a-long-random-secret target/release/bunjobs-executor
//! ```
//!
//! Read it top to bottom: configuration and handlers, signing, the store,
//! attempts, streams, validation, then HTTP. `crypto.rs` holds SHA-256 and
//! HMAC, `json.rs` the JSON reader and writer.

mod crypto;
mod json;
mod tcp;

use json::Value;
use std::collections::{HashMap, VecDeque};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, AtomicI64, Ordering};
use std::sync::mpsc;
use std::sync::{Arc, Condvar, Mutex, MutexGuard, OnceLock};
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

// ── Configuration ───────────────────────────────────────────────────────

struct Config {
    secrets: Vec<String>,
    name: String,
    host: String,
    port: u16,
    mount: String,
    heartbeat_ms: u64,
    max_concurrency: i64,
    max_batch: usize,
    max_duration_ms: i64,
    max_body_bytes: usize,
    drain_grace_ms: u64,
}

fn integer(name: &str, fallback: i64, min: i64, max: i64) -> i64 {
    match std::env::var(name) {
        Err(_) => fallback,
        Ok(raw) if raw.is_empty() => fallback,
        Ok(raw) => match raw.parse::<i64>() {
            Ok(value) if raw.bytes().all(|b| b.is_ascii_digit()) && (min..=max).contains(&value) => value,
            _ => {
                eprintln!("{name} must be a whole number from {min} to {max}");
                std::process::exit(2);
            }
        },
    }
}

fn config() -> &'static Config {
    static CONFIG: OnceLock<Config> = OnceLock::new();
    CONFIG.get_or_init(|| {
        let text = |name: &str, fallback: &str| std::env::var(name).unwrap_or_else(|_| fallback.to_string());
        Config {
            secrets: text("EXECUTOR_SECRET", "").split(',').filter(|key| !key.is_empty()).map(str::to_string).collect(),
            name: text("EXECUTOR_NAME", "rust"),
            host: text("EXECUTOR_HOST", "127.0.0.1"),
            port: integer("EXECUTOR_PORT", 0, 0, 65_535) as u16,
            mount: text("EXECUTOR_PATH", "/bun-jobs").trim_end_matches('/').to_string(),
            heartbeat_ms: integer("EXECUTOR_HEARTBEAT_MS", 5_000, 1_000, 60_000) as u64,
            max_concurrency: integer("EXECUTOR_MAX_CONCURRENCY", 64, 1, 100_000),
            max_batch: integer("EXECUTOR_MAX_BATCH", 1, 1, 1_000) as usize,
            max_duration_ms: integer("EXECUTOR_MAX_DURATION_MS", 300_000, 1, 86_400_000),
            max_body_bytes: integer("EXECUTOR_MAX_BODY_BYTES", 1_048_576, 1_024, 1_073_741_824) as usize,
            drain_grace_ms: integer("EXECUTOR_DRAIN_GRACE_MS", 30_000, 0, 3_600_000) as u64,
        }
    })
}

const SDK: &str = "bunnery-reference-rust/1";
const IDEMPOTENCY_TTL_MS: i64 = 600_000;
const RETRY_AFTER_MS: i64 = 1_000;
const STREAM_HEARTBEAT_CAP_MS: u64 = 8_000;
const RUNNING_GRACE_MS: i64 = 30_000;
const STREAM_LINGER_MS: i64 = 60_000;
const STREAM_RETAINED_BYTES: usize = 1_048_576;
const WINDOW_MS: i64 = 300_000;
const CANARY: &str = "bun-jobs:canary";

fn now() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

/// JavaScript's string length: UTF-16 code units, which the protocol's limits count.
fn units(text: &str) -> usize {
    text.encode_utf16().count()
}

// ── Handlers ────────────────────────────────────────────────────────────

/// A failed attempt's error. `UnrecoverableJobError` fails the job for good.
pub struct JobError {
    pub name: String,
    pub message: String,
}

impl JobError {
    pub fn new(message: impl Into<String>) -> JobError {
        JobError { name: "Error".into(), message: message.into() }
    }

    pub fn unrecoverable(message: impl Into<String>) -> JobError {
        JobError { name: "UnrecoverableJobError".into(), message: message.into() }
    }
}

/// An attempt's cancellation: set once the gateway cancels it or its time runs out.
pub struct Signal {
    state: Mutex<SignalState>,
    changed: Condvar,
}

struct SignalState {
    reason: Option<(String, String)>,
    finished: bool,
}

impl Signal {
    fn new() -> Signal {
        Signal { state: Mutex::new(SignalState { reason: None, finished: false }), changed: Condvar::new() }
    }

    fn lock(&self) -> MutexGuard<'_, SignalState> {
        self.state.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn aborted(&self) -> bool {
        self.lock().reason.is_some()
    }

    /// Sleeps up to `ms`; `true` when cancelled meanwhile.
    pub fn wait(&self, ms: i64) -> bool {
        let guard = self.lock();
        let (guard, _) = self
            .changed
            .wait_timeout_while(guard, Duration::from_millis(ms.max(0) as u64), |s| s.reason.is_none())
            .unwrap_or_else(|e| e.into_inner());
        guard.reason.is_some()
    }

    fn abort(&self, name: &str, message: String) {
        let mut state = self.lock();
        if state.reason.is_none() {
            state.reason = Some((name.to_string(), message));
            self.changed.notify_all();
        }
    }

    fn finish(&self) {
        self.lock().finished = true;
        self.changed.notify_all();
    }
}

/// What a handler is given.
pub struct Job {
    pub id: String,
    pub name: String,
    /// The job's data; `None` when the message had none.
    pub data: Option<Value>,
    pub attempt: i64,
    att: Arc<Mutex<Att>>,
    heard: Heard,
}

impl Job {
    pub fn log(&self, line: &str) {
        let mut att = lock(&self.att);
        if !att.over {
            let at = now();
            att.logs.push(Value::obj([("at", Value::int(at)), ("line", Value::str(line))]));
            for watch in lock(&self.heard).iter() {
                watch.event("log", &Value::str(line), at);
            }
        }
    }

    pub fn progress(&self, value: Value) {
        let mut att = lock(&self.att);
        if !att.over {
            att.progress = Some(value.clone());
            for watch in lock(&self.heard).iter() {
                watch.event("progress", &value, now());
            }
        }
    }

    /// A member of the job's data, when the data is an object.
    pub fn field(&self, key: &str) -> Option<&Value> {
        self.data.as_ref().and_then(|data| data.get(key))
    }
}

/// A handler returns the job's result (any JSON, or `None` for none) or fails.
pub type Handler = fn(&Job, &Signal) -> Result<Option<Value>, JobError>;

fn slow(job: &Job, signal: &Signal) -> Result<Option<Value>, JobError> {
    let ms = job.field("ms").and_then(Value::safe_int).unwrap_or(60_000);
    let every = job.field("everyMs").and_then(Value::safe_int);
    let end = now() + ms;
    let mut step = 0;
    while now() < end {
        if signal.wait(every.unwrap_or(ms).min((end - now()).max(0))) {
            return Err(JobError::new("cancelled"));
        }
        if every.is_some() && now() < end {
            step += 1;
            job.progress(Value::int(step));
        }
    }
    Ok(Some(Value::obj([("slept", Value::int(ms))])))
}

/// The handlers, by job name. Replace them with your own.
const HANDLERS: &[(&str, Handler)] = &[
    ("echo", |job, _| Ok(job.data.clone())),
    ("progress", |job, _| {
        job.progress(Value::int(50));
        job.log("half way");
        Ok(Some(Value::obj([("done", Value::Bool(true))])))
    }),
    ("fail", |job, _| Err(JobError::new(job.field("message").and_then(Value::as_str).unwrap_or("failed")))),
    ("fatal", |_, _| Err(JobError::unrecoverable("this job cannot succeed"))),
    ("slow", slow),
];

/// The protocol's canary: `steps` progress values `stepMs` apart, one log line, its nonce back.
fn canary(job: &Job, signal: &Signal) -> Result<Option<Value>, JobError> {
    let bounded = |key: &str, fallback: i64, max: i64| match job.field(key) {
        None => Some(fallback),
        Some(value) => value.safe_int().filter(|n| (0..=max).contains(n)),
    };
    let steps = bounded("steps", 3, 10);
    let step_ms = bounded("stepMs", 100, 1_000);
    let nonce = job.field("nonce").and_then(Value::as_str);
    let (Some(steps), Some(step_ms), Some(nonce), true) =
        (steps, step_ms, nonce, job.data.as_ref().is_some_and(Value::is_obj))
    else {
        return Err(JobError::unrecoverable("A canary's data is { nonce: string (≤ 128), steps?: 0–10, stepMs?: 0–1000 }"));
    };
    if units(nonce) > 128 {
        return Err(JobError::unrecoverable("A canary's data is { nonce: string (≤ 128), steps?: 0–10, stepMs?: 0–1000 }"));
    }
    for step in 1..=steps {
        signal.wait(step_ms);
        job.progress(Value::int((step as f64 * 100.0 / steps as f64 + 0.5).floor() as i64));
    }
    job.log(&format!("canary {nonce}"));
    Ok(Some(Value::obj([("nonce", Value::str(nonce)), ("checks", Value::Arr(vec![]))])))
}

// ── Signing ─────────────────────────────────────────────────────────────

fn is_id(text: &str) -> bool {
    (1..=200).contains(&text.len())
        && text.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'.' | b':' | b'~' | b'-'))
}

fn payload(t: &str, direction: &str, body: &[u8]) -> Vec<u8> {
    let mut out = format!("{t}.{}.", if direction == "request" { "q" } else { "r" }).into_bytes();
    out.extend_from_slice(body);
    out
}

/// Signs a body or, with `body` `None`, a bodyless request's id. The first secret signs.
fn sign(body: Option<&[u8]>, direction: &str, secrets: &[String], now_ms: i64, id: Option<&str>) -> String {
    let t = now_ms.div_euclid(1000).to_string();
    let signed = body.unwrap_or_else(|| id.unwrap_or("").as_bytes());
    format!("t={t},v1={}", crypto::hex(&crypto::hmac_sha256(secrets[0].as_bytes(), &payload(&t, direction, signed))))
}

fn parse_signature(header: Option<&str>) -> Option<(String, Vec<Vec<u8>>)> {
    let header = header.filter(|h| units(h) <= 1024)?;
    let mut t = None;
    let mut macs = Vec::new();
    for element in header.split(',') {
        let (name, value) = element.split_once('=')?;
        let (name, value) = (name.trim(), value.trim());
        if name == "t" {
            if t.is_some() || !(1..=12).contains(&value.len()) || !value.bytes().all(|b| b.is_ascii_digit()) {
                return None;
            }
            t = Some(value.to_string());
        } else if name == "v1" {
            if value.len() != 64 || macs.len() == 8 {
                return None;
            }
            macs.push(crypto::unhex(value)?);
        } else if !(name.starts_with(|c: char| c.is_ascii_lowercase())
            && name.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit()))
        {
            return None;
        }
        // Another scheme's element (v2=) is skipped.
    }
    let t = t?;
    (!macs.is_empty()).then_some((t, macs))
}

struct Refusal {
    code: &'static str,
    detail: String,
    skew_ms: Option<i64>,
}

fn refusal(code: &'static str, detail: &str) -> Refusal {
    Refusal { code, detail: detail.to_string(), skew_ms: None }
}

/// Each accepted signature's MAC, held until its `t` leaves the window.
fn seen() -> MutexGuard<'static, HashMap<String, i64>> {
    static SEEN: OnceLock<Mutex<HashMap<String, i64>>> = OnceLock::new();
    lock(SEEN.get_or_init(Default::default))
}

/// Checks a signature in the protocol's order; `remember` records it against replays.
fn verify(
    body: Option<&[u8]>,
    header: Option<&str>,
    direction: &str,
    secrets: &[String],
    now_ms: i64,
    id: Option<&str>,
    remember: bool,
) -> Result<(), Refusal> {
    let (t, macs) = parse_signature(header)
        .ok_or_else(|| refusal("SIGNATURE_MISSING", "No bun-jobs-signature header, or one that does not parse"))?;
    let signed = match body {
        None => match id.filter(|id| is_id(id)) {
            Some(id) => id.as_bytes(),
            None => return Err(refusal("SIGNATURE_MISSING", "A bodyless request is signed over its bun-jobs-id, and it has none")),
        },
        Some(body) => {
            if std::str::from_utf8(body).is_ok_and(is_id) {
                return Err(refusal("SIGNATURE_INVALID", "A body that is a bare id token is refused"));
            }
            body
        }
    };
    let message = payload(&t, direction, signed);
    let mut nonce = String::new();
    let mut matched = false;
    for (index, secret) in secrets.iter().enumerate() {
        let expected = crypto::hmac_sha256(secret.as_bytes(), &message);
        if index == 0 {
            nonce = crypto::hex(&expected);
        }
        if macs.iter().any(|sent| crypto::equal(&expected, sent)) {
            matched = true;
            break;
        }
    }
    if !matched {
        return Err(refusal("SIGNATURE_INVALID", "The signature matches no configured key"));
    }
    let t: i64 = t.parse().unwrap_or(0);
    let skew = now_ms - t * 1000;
    if skew.abs() > WINDOW_MS {
        let detail = format!("The signature is {} s from this clock", (skew as f64 / 1000.0 + 0.5).floor() as i64);
        return Err(Refusal { code: "SIGNATURE_TIMESTAMP", detail, skew_ms: Some(skew) });
    }
    if remember {
        let mut seen = seen();
        seen.retain(|_, until| *until > now_ms);
        if seen.contains_key(&nonce) {
            return Err(refusal("REPLAYED", "This signature was already used"));
        }
        seen.insert(nonce, t * 1000 + WINDOW_MS + 1);
    }
    Ok(())
}

/// One stream frame: `BJ1 <seq> <ack> <mac> <json>`.
fn frame(sid: &str, seq: i64, json: &str, secret: &str, dir: &str, ack: i64) -> String {
    let mac = crypto::hmac_sha256(secret.as_bytes(), format!("BJ1\n{sid}\n{dir}\n{seq}\n{ack}\n{json}").as_bytes());
    format!("BJ1 {seq} {ack} {} {json}", crypto::base64url(&mac))
}

// ── The store, the attempts, the streams ────────────────────────────────

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|e| e.into_inner())
}

/// Hears an attempt start and its progress and logs, for a stream.
trait Watch: Send + Sync {
    fn started(&self, duplicate: bool);
    fn event(&self, kind: &str, value: &Value, at: i64);
}

type Heard = Arc<Mutex<Vec<Arc<dyn Watch>>>>;

/// A redelivery's wait for the attempt it joined.
struct Pending {
    outcome: Mutex<Option<Value>>,
    done: Condvar,
}

impl Pending {
    fn complete(&self, outcome: Value) {
        *lock(&self.outcome) = Some(outcome);
        self.done.notify_all();
    }

    fn wait(&self) -> Value {
        let guard = self.done.wait_while(lock(&self.outcome), |o| o.is_none()).unwrap_or_else(|e| e.into_inner());
        guard.clone().unwrap_or(Value::Null)
    }
}

/// One lock for the decisions that must not interleave: slots, fences, records.
#[derive(Default)]
struct Global {
    store: HashMap<String, (Value, i64)>,
    in_flight: i64,
    draining: bool,
    open: i64,
    controllers: HashMap<String, Arc<Signal>>,
    in_progress: HashMap<String, Arc<Pending>>,
    watchers: HashMap<String, Heard>,
}

impl Global {
    fn get(&mut self, key: &str, at: i64) -> Option<Value> {
        match self.store.get(key) {
            Some((value, expires)) if *expires > at => Some(value.clone()),
            Some(_) => {
                self.store.remove(key);
                None
            }
            None => None,
        }
    }

    fn put(&mut self, key: String, value: Value, expires_at: i64) {
        self.store.insert(key, (value, expires_at));
    }
}

fn global() -> MutexGuard<'static, Global> {
    static GLOBAL: OnceLock<Mutex<Global>> = OnceLock::new();
    lock(GLOBAL.get_or_init(Default::default))
}

/// Woken whenever a slot or a request finishes, for the drain.
static RELEASED: Condvar = Condvar::new();

fn capacity_of(g: &Global) -> Value {
    Value::obj([
        ("inFlight", Value::int(g.in_flight)),
        ("max", Value::int(config().max_concurrency)),
        ("accepting", Value::Bool(!g.draining && g.in_flight < config().max_concurrency)),
    ])
}

fn capacity() -> Value {
    capacity_of(&global())
}

fn attempt_id(ns: &str, queue: &str, job: &str, attempt: i64) -> String {
    Value::Arr(vec![Value::str(ns), Value::str(queue), Value::str(job), Value::int(attempt)]).write()
}

fn fence_at(fence: &str) -> i64 {
    fence.rsplit(':').next().and_then(|n| n.parse().ok()).unwrap_or(0)
}

/// Negative when `a` is the older claim; `None` when two claims at one instant cannot be ordered.
fn compare_fences(a: &str, b: &str) -> Option<i64> {
    if a == b {
        return Some(0);
    }
    let (left, right) = (fence_at(a), fence_at(b));
    (left != right).then_some(left - right)
}

fn rejected(job: &Value, code: &str, retry_after: Option<i64>) -> Value {
    let mut out = Value::obj([
        ("op", Value::str("rejected")),
        ("job", job.get("id").cloned().unwrap_or(Value::Null)),
        ("attempt", job.get("attempt").cloned().unwrap_or(Value::Null)),
        ("fence", job.get("fence").cloned().unwrap_or(Value::Null)),
        ("code", Value::str(code)),
    ]);
    if let Some(ms) = retry_after {
        out.set("retryAfterMs", Value::int(ms));
    }
    out
}

/// The least of the executor's limit, the job's timeout, and the gateway's deadline less its own now.
fn budget_of(envelope: &Value, job: &Value) -> i64 {
    let mut budget = config().max_duration_ms;
    if let Some(timeout) = job.get("timeoutMs").and_then(Value::safe_int) {
        if timeout > 0 && timeout < budget {
            budget = timeout;
        }
    }
    budget.min(envelope.n("deadlineAt") - envelope.n("now")).max(0)
}

fn report(line: Value) {
    let stdout = std::io::stdout();
    let mut out = stdout.lock();
    let _ = writeln!(out, "{}", line.write());
    let _ = out.flush();
}

/// A slot, given back once.
struct Release(AtomicBool);

impl Release {
    fn run(&self) {
        if !self.0.swap(true, Ordering::SeqCst) {
            global().in_flight -= 1;
            RELEASED.notify_all();
        }
    }
}

#[derive(Default)]
struct Att {
    logs: Vec<Value>,
    progress: Option<Value>,
    over: bool,
}

/// The outcome, built once: whichever of the handler, the timeout and the cancel comes first.
fn settle(att: &Mutex<Att>, job: &Value, started: i64, result: Result<Option<Value>, JobError>, tx: &mpsc::Sender<Value>) {
    let mut att = lock(att);
    if att.over {
        return;
    }
    att.over = true;
    let mut out = Value::obj([("op", Value::str(if result.is_ok() { "result" } else { "fail" }))]);
    for key in ["id", "attempt", "fence"] {
        out.set(if key == "id" { "job" } else { key }, job.get(key).cloned().unwrap_or(Value::Null));
    }
    out.set("durationMs", Value::int(now() - started));
    if let Some(progress) = &att.progress {
        out.set("progress", progress.clone());
    }
    if !att.logs.is_empty() {
        out.set("logs", Value::Arr(att.logs.clone()));
    }
    match result {
        Ok(value) => {
            out.set("status", Value::str("completed"));
            if let Some(value) = value {
                out.set("result", value);
            }
        }
        Err(error) => {
            let fatal = error.name == "UnrecoverableJobError";
            out.set("status", Value::str(if fatal { "failed-fatal" } else { "failed" }));
            out.set("error", Value::obj([("name", Value::str(error.name)), ("message", Value::str(error.message))]));
        }
    }
    let _ = tx.send(out);
}

/// Runs one attempt in a reserved slot; answers at the first of its return, its time, or a cancel.
fn execute(envelope: &Value, job: &Value, handler: Handler, release: Arc<Release>) -> Value {
    let reference = attempt_id(envelope.s("namespace"), envelope.s("queue"), job.s("id"), job.n("attempt"));
    let signal = Arc::new(Signal::new());
    let heard = {
        let mut g = global();
        g.controllers.insert(reference.clone(), signal.clone());
        g.watchers.entry(reference.clone()).or_default().clone()
    };
    for watch in lock(&heard).iter() {
        watch.started(false);
    }
    let started = now();
    report(Value::obj([
        ("ran", Value::str(job.s("name"))),
        ("job", Value::str(job.s("id"))),
        ("attempt", Value::int(job.n("attempt"))),
        ("at", Value::int(started)),
    ]));
    let att = Arc::new(Mutex::new(Att::default()));
    let (tx, rx) = mpsc::channel();
    let ms = budget_of(envelope, job);
    if ms <= 0 {
        signal.abort("JobTimeoutError", "Timed out after 0ms".into());
    }
    // The watchdog: the timeout, and the outcome of a cancel.
    {
        let (signal, att, job, tx) = (signal.clone(), att.clone(), job.clone(), tx.clone());
        thread::spawn(move || {
            let state = signal.lock();
            let (mut state, wait) = signal
                .changed
                .wait_timeout_while(state, Duration::from_millis(ms as u64), |s| s.reason.is_none() && !s.finished)
                .unwrap_or_else(|e| e.into_inner());
            if wait.timed_out() && state.reason.is_none() && !state.finished {
                state.reason = Some(("JobTimeoutError".into(), format!("Timed out after {ms}ms")));
                signal.changed.notify_all();
            }
            if let Some((name, message)) = state.reason.clone() {
                drop(state);
                settle(&att, &job, started, Err(JobError { name, message }), &tx);
            }
        });
    }
    {
        let api = Job {
            id: job.s("id").to_string(),
            name: job.s("name").to_string(),
            data: job.get("data").cloned(),
            attempt: job.n("attempt"),
            att: att.clone(),
            heard: heard.clone(),
        };
        let (signal, job, reference) = (signal.clone(), job.clone(), reference.clone());
        thread::spawn(move || {
            if !signal.aborted() {
                let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| handler(&api, &signal)))
                    .unwrap_or_else(|_| Err(JobError::new("The handler panicked")));
                settle(&att, &job, started, result, &tx);
            }
            release.run();
            signal.finish();
            let mut g = global();
            if g.controllers.get(&reference).is_some_and(|s| Arc::ptr_eq(s, &signal)) {
                g.controllers.remove(&reference);
            }
        });
    }
    let outcome = rx.recv().unwrap_or(Value::Null);
    let mut g = global();
    if g.watchers.get(&reference).is_some_and(|h| Arc::ptr_eq(h, &heard)) {
        g.watchers.remove(&reference);
    }
    outcome
}

fn with_job(outcome: &Value, job: &Value) -> Value {
    let mut out = outcome.clone();
    out.set("job", job.get("id").cloned().unwrap_or(Value::Null));
    out.set("attempt", job.get("attempt").cloned().unwrap_or(Value::Null));
    out
}

/// One job of an invoke: refused, joined, answered from memory, or run.
fn run_job(envelope: &Value, job: &Value, watch: Option<Arc<dyn Watch>>) -> Value {
    let name = job.s("name");
    let is_run = envelope.s("kind") == "run";
    let is_canary = !is_run && name == CANARY;
    let handler: Option<Handler> = if is_run {
        None
    } else if is_canary {
        Some(canary)
    } else {
        HANDLERS.iter().find(|(n, _)| *n == name).map(|(_, h)| *h)
    };
    let Some(handler) = handler else {
        let what = if is_run { format!("run handler for runner \"{name}\"") } else { format!("handler for \"{name}\"") };
        return Value::obj([
            ("op", Value::str("fail")),
            ("job", job.get("id").cloned().unwrap_or(Value::Null)),
            ("attempt", job.get("attempt").cloned().unwrap_or(Value::Null)),
            ("fence", job.get("fence").cloned().unwrap_or(Value::Null)),
            ("status", Value::str("handler-not-found")),
            (
                "error",
                Value::obj([
                    ("name", Value::str("HandlerNotFoundError")),
                    ("message", Value::str(format!("No {what} on this executor"))),
                ]),
            ),
        ]);
    };
    let reference = attempt_id(envelope.s("namespace"), envelope.s("queue"), job.s("id"), job.n("attempt"));
    let key = job.s("idempotencyKey").to_string();
    let pending = Arc::new(Pending { outcome: Mutex::new(None), done: Condvar::new() });
    let (joined, heard) = {
        let mut g = global();
        match g.in_progress.get(&key).filter(|_| !is_canary).cloned() {
            Some(joined) => {
                let heard = watch.as_ref().and_then(|_| g.watchers.get(&reference).cloned());
                if let (Some(heard), Some(watch)) = (&heard, &watch) {
                    lock(heard).push(watch.clone());
                }
                (Some(joined), heard)
            }
            None if g.draining => return rejected(job, "DRAINING", Some(0)),
            None if g.in_flight >= config().max_concurrency => return rejected(job, "BUSY", Some(RETRY_AFTER_MS)),
            None => {
                g.in_flight += 1;
                if !is_canary {
                    g.in_progress.insert(key.clone(), pending.clone());
                }
                (None, None)
            }
        }
    };
    if let Some(joined) = joined {
        // A redelivery of an attempt in progress here joins it, holding no slot.
        if let Some(watch) = &watch {
            watch.started(true);
        }
        let outcome = joined.wait();
        if let (Some(heard), Some(watch)) = (heard, &watch) {
            lock(&heard).retain(|w| !Arc::ptr_eq(w, watch));
        }
        return with_job(&outcome, job);
    }
    let release = Arc::new(Release(AtomicBool::new(false)));
    let outcome = run_reserved(envelope, job, handler, release, watch, &reference, is_canary);
    pending.complete(outcome.clone());
    let mut g = global();
    if g.in_progress.get(&key).is_some_and(|p| Arc::ptr_eq(p, &pending)) {
        g.in_progress.remove(&key);
    }
    outcome
}

fn run_reserved(
    envelope: &Value,
    job: &Value,
    handler: Handler,
    release: Arc<Release>,
    watch: Option<Arc<dyn Watch>>,
    reference: &str,
    is_canary: bool,
) -> Value {
    let subscribe = || {
        if let Some(watch) = watch.clone() {
            let heard = global().watchers.entry(reference.to_string()).or_default().clone();
            lock(&heard).push(watch);
        }
    };
    // The canary writes nothing durable, so it is neither fenced nor remembered.
    if is_canary {
        subscribe();
        return execute(envelope, job, handler, release);
    }
    let at = now();
    let fence_key = format!(
        "f:{}",
        Value::Arr(vec![Value::str(envelope.s("namespace")), Value::str(envelope.s("queue")), Value::str(job.s("id"))])
            .write()
    );
    let attempt_key = format!("a:{}", job.s("idempotencyKey"));
    let fence = job.s("fence");
    {
        let mut g = global();
        let stored = g.get(&fence_key, at);
        let order = stored.as_ref().and_then(|s| compare_fences(fence, s.as_str().unwrap_or("")));
        if order.is_some_and(|o| o < 0) {
            drop(g);
            release.run();
            return rejected(job, "STALE_FENCE", None);
        }
        // Two claims at one instant cannot be ordered: let through, never stored.
        if stored.is_none() || order.is_some() {
            g.put(fence_key, Value::str(fence), at + IDEMPOTENCY_TTL_MS);
        }
        if let Some(before) = g.get(&attempt_key, at).filter(|b| b.s("kind") == "done") {
            drop(g);
            release.run();
            return with_job(before.get("outcome").unwrap_or(&Value::Null), job);
        }
        let running_until = at + budget_of(envelope, job) + RUNNING_GRACE_MS;
        g.put(attempt_key.clone(), Value::obj([("kind", Value::str("running"))]), running_until);
        g.put(format!("s:{reference}"), Value::str(job.s("idempotencyKey")), running_until.max(at + IDEMPOTENCY_TTL_MS));
    }
    subscribe();
    let outcome = execute(envelope, job, handler, release);
    let mut retained = outcome.clone();
    retained.remove("job");
    retained.remove("attempt");
    let done = now();
    let mut g = global();
    g.put(attempt_key, Value::obj([("kind", Value::str("done")), ("outcome", retained)]), done + IDEMPOTENCY_TTL_MS);
    g.put(format!("s:{reference}"), Value::str(job.s("idempotencyKey")), done + IDEMPOTENCY_TTL_MS);
    outcome
}

fn ref_head(reference: &Value) -> Value {
    let queue = reference.get("queue").cloned().unwrap_or(Value::Null);
    Value::obj([
        ("queue", Value::obj([("ns", Value::str(queue.s("ns"))), ("queue", Value::str(queue.s("queue")))])),
        ("job", reference.get("job").cloned().unwrap_or(Value::Null)),
        ("attempt", reference.get("attempt").cloned().unwrap_or(Value::Null)),
    ])
}

fn ref_key(reference: &Value) -> String {
    let queue = reference.get("queue").cloned().unwrap_or(Value::Null);
    attempt_id(queue.s("ns"), queue.s("queue"), reference.s("job"), reference.n("attempt"))
}

fn status_of(reference: &Value) -> Value {
    let mut out = ref_head(reference);
    let key = ref_key(reference);
    let at = now();
    let mut g = global();
    let record = g.get(&format!("s:{key}"), at).and_then(|alias| g.get(&format!("a:{}", alias.as_str().unwrap_or("")), at));
    let running = g.controllers.contains_key(&key);
    match record {
        Some(record) if record.s("kind") == "done" => {
            out.set("state", Value::str("done"));
            out.set("outcome", record.get("outcome").cloned().unwrap_or(Value::Null));
        }
        Some(_) => out.set("state", Value::str("running")),
        None if running => out.set("state", Value::str("running")),
        None => out.set("state", Value::str("unknown")),
    }
    out
}

fn cancel_jobs(refs: &[Value], reason: Option<&str>) -> Vec<Value> {
    refs.iter()
        .map(|reference| {
            let signal = global().controllers.get(&ref_key(reference)).cloned();
            let cancelled = signal.as_ref().is_some_and(|s| !s.aborted());
            if let (true, Some(signal)) = (cancelled, signal) {
                let message = match reason {
                    Some(reason) => format!("Cancelled by the gateway ({reason})"),
                    None => "Cancelled by the gateway".to_string(),
                };
                signal.abort("AbortError", message);
            }
            let mut out = ref_head(reference);
            out.set("cancelled", Value::Bool(cancelled));
            out
        })
        .collect()
}

/// One answer a stream writes to, as chunked transfer encoding.
struct Reader {
    out: Arc<Mutex<TcpStream>>,
    format: &'static str,
    dead: AtomicBool,
}

impl Reader {
    fn write(&self, text: &str) {
        if self.dead.load(Ordering::SeqCst) {
            return;
        }
        let mut data = format!("{:x}\r\n", text.len()).into_bytes();
        data.extend_from_slice(text.as_bytes());
        data.extend_from_slice(b"\r\n");
        if lock(&self.out).write_all(&data).is_err() {
            self.dead.store(true, Ordering::SeqCst);
        }
    }
}

fn chunk(format: &str, seq: i64, op: &str, line: &str) -> String {
    if format == "sse" {
        format!("id: {seq}\nevent: {op}\ndata: {line}\n\n")
    } else {
        format!("{line}\n")
    }
}

/// One streamed invoke's frames, numbered and MAC'd, kept a minute for a re-attach.
struct StreamLog {
    sid: String,
    inner: Mutex<StreamInner>,
    ended: Condvar,
}

#[derive(Default)]
struct StreamInner {
    seq: i64,
    frames: VecDeque<(i64, String, String)>,
    bytes: usize,
    dropped: i64,
    readers: Vec<Arc<Reader>>,
    ended_at: Option<i64>,
}

impl StreamLog {
    fn write(&self, message: Value) {
        let mut inner = lock(&self.inner);
        if inner.ended_at.is_some() {
            return;
        }
        inner.seq += 1;
        let seq = inner.seq;
        let op = message.s("op").to_string();
        let line = frame(&self.sid, seq, &message.write(), &config().secrets[0], "e", 0);
        inner.bytes += line.len();
        for reader in &inner.readers {
            reader.write(&chunk(reader.format, seq, &op, &line));
        }
        inner.frames.push_back((seq, op, line));
        while inner.bytes > STREAM_RETAINED_BYTES && inner.frames.len() > 1 {
            if let Some((gone, _, line)) = inner.frames.pop_front() {
                inner.bytes -= line.len();
                inner.dropped = gone;
            }
        }
    }

    fn end(&self) {
        let mut inner = lock(&self.inner);
        if inner.ended_at.is_none() {
            inner.ended_at = Some(now());
        }
        self.ended.notify_all();
    }

    /// Sends the frames after `after`, then the live ones; `false` when it cannot.
    fn attach(&self, reader: &Arc<Reader>, after: i64) -> bool {
        let mut inner = lock(&self.inner);
        if after > inner.seq || after < inner.dropped {
            return false;
        }
        if reader.format == "sse" {
            reader.write(": open\n\n");
        }
        for (seq, op, line) in &inner.frames {
            if *seq > after {
                reader.write(&chunk(reader.format, *seq, op, line));
            }
        }
        if inner.ended_at.is_none() {
            inner.readers.push(reader.clone());
        }
        true
    }

    /// Holds the answer open until the stream ends or its reader goes.
    fn follow(&self, reader: &Arc<Reader>) {
        let mut inner = lock(&self.inner);
        while inner.ended_at.is_none() && !reader.dead.load(Ordering::SeqCst) {
            inner = self.ended.wait_timeout(inner, Duration::from_millis(200)).unwrap_or_else(|e| e.into_inner()).0;
        }
        self.detach(&mut inner, reader);
    }

    fn detach(&self, inner: &mut StreamInner, reader: &Arc<Reader>) {
        inner.readers.retain(|r| !Arc::ptr_eq(r, reader));
    }
}

fn streams() -> MutexGuard<'static, HashMap<String, Arc<StreamLog>>> {
    static STREAMS: OnceLock<Mutex<HashMap<String, Arc<StreamLog>>>> = OnceLock::new();
    lock(STREAMS.get_or_init(Default::default))
}

fn sweep_streams() {
    let at = now();
    streams().retain(|_, log| lock(&log.inner).ended_at.is_none_or(|ended| at - ended <= STREAM_LINGER_MS));
}

fn negotiate_stream(accept: Option<&str>) -> Option<&'static str> {
    let accept = accept.filter(|a| !a.is_empty())?;
    let (mut sse, mut ndjson, mut json) = (0.0f64, 0.0f64, 0.0f64);
    for range in accept.split(',') {
        let mut parts = range.split(';');
        let kind = parts.next().unwrap_or("").trim().to_ascii_lowercase();
        let mut q = 1.0;
        for param in parts {
            let (name, value) = param.split_once('=').unwrap_or((param, ""));
            if name.trim().eq_ignore_ascii_case("q") {
                q = value.trim().parse().unwrap_or(0.0);
                if !(0.0..=1.0).contains(&q) {
                    q = 0.0;
                }
            }
        }
        let slot = match kind.as_str() {
            "text/event-stream" => &mut sse,
            "application/x-ndjson" => &mut ndjson,
            "application/json" => &mut json,
            _ => continue,
        };
        *slot = slot.max(q);
    }
    if sse > 0.0 && sse >= ndjson && sse > json {
        return Some("sse");
    }
    (ndjson > 0.0 && ndjson > json).then_some("ndjson")
}

struct StreamWatch {
    log: Arc<StreamLog>,
    job: Value,
    pseq: AtomicI64,
    streamed: AtomicBool,
    running: Arc<Mutex<Vec<(String, Value)>>>,
}

impl Watch for StreamWatch {
    fn started(&self, duplicate: bool) {
        self.streamed.store(true, Ordering::SeqCst);
        let id = self.job.s("id").to_string();
        let since = Value::obj([
            ("job", Value::str(&id)),
            ("attempt", Value::int(self.job.n("attempt"))),
            ("since", Value::int(now())),
        ]);
        lock(&self.running).push((id, since));
        let mut message = Value::obj([
            ("op", Value::str("accepted")),
            ("job", Value::str(self.job.s("id"))),
            ("attempt", Value::int(self.job.n("attempt"))),
            ("fence", Value::str(self.job.s("fence"))),
        ]);
        if duplicate {
            message.set("duplicate", Value::Bool(true));
        }
        message.set("at", Value::int(now()));
        self.log.write(message);
    }

    fn event(&self, kind: &str, value: &Value, at: i64) {
        let job = Value::str(self.job.s("id"));
        let attempt = Value::int(self.job.n("attempt"));
        self.log.write(if kind == "progress" {
            let pseq = self.pseq.fetch_add(1, Ordering::SeqCst) + 1;
            Value::obj([
                ("op", Value::str("progress")),
                ("job", job),
                ("attempt", attempt),
                ("pseq", Value::int(pseq)),
                ("progress", value.clone()),
                ("at", Value::int(at)),
            ])
        } else {
            Value::obj([
                ("op", Value::str("log")),
                ("job", job),
                ("attempt", attempt),
                ("level", Value::str("info")),
                ("message", value.clone()),
                ("at", Value::int(at)),
            ])
        });
    }
}

fn stream_invoke(ex: &mut Exchange, envelope: &Value, format: &'static str, reply: &str) {
    sweep_streams();
    let sid = envelope.s("id").to_string();
    let log = Arc::new(StreamLog { sid: sid.clone(), inner: Mutex::new(StreamInner::default()), ended: Condvar::new() });
    streams().insert(sid, log.clone());
    ex.start_stream(format, reply);
    let reader = Arc::new(Reader { out: ex.out.clone(), format, dead: AtomicBool::new(false) });
    log.attach(&reader, 0);
    let running: Arc<Mutex<Vec<(String, Value)>>> = Arc::default();
    let (stop, stopped) = mpsc::channel::<()>();
    let beat = {
        let (log, running) = (log.clone(), running.clone());
        let every = Duration::from_millis(config().heartbeat_ms.min(STREAM_HEARTBEAT_CAP_MS));
        thread::spawn(move || {
            while let Err(mpsc::RecvTimeoutError::Timeout) = stopped.recv_timeout(every) {
                let now_running = Value::Arr(lock(&running).iter().map(|(_, v)| v.clone()).collect());
                log.write(Value::obj([
                    ("op", Value::str("heartbeat")),
                    ("running", now_running),
                    ("capacity", capacity()),
                    ("at", Value::int(now())),
                ]));
            }
        })
    };
    let jobs = envelope.get("jobs").and_then(Value::as_arr).cloned().unwrap_or_default();
    thread::scope(|scope| {
        for (index, job) in jobs.iter().enumerate() {
            let (log, running) = (log.clone(), running.clone());
            scope.spawn(move || {
                let watch = Arc::new(StreamWatch {
                    log: log.clone(),
                    job: job.clone(),
                    pseq: AtomicI64::new(0),
                    streamed: AtomicBool::new(false),
                    running: running.clone(),
                });
                let mut outcome = if index < config().max_batch {
                    run_job(envelope, job, Some(watch.clone()))
                } else {
                    rejected(job, "BUSY", Some(0))
                };
                lock(&running).retain(|(id, _)| id != job.s("id"));
                if watch.streamed.load(Ordering::SeqCst) {
                    // Lines already sent as frames are not sent twice.
                    outcome.remove("logs");
                }
                outcome.set("at", Value::int(now()));
                log.write(outcome);
            });
        }
    });
    let _ = stop.send(());
    let _ = beat.join();
    log.write(Value::obj([("op", Value::str("close")), ("code", Value::str("COMPLETE")), ("at", Value::int(now()))]));
    log.end();
    log.detach(&mut lock(&log.inner), &reader);
    ex.end_stream();
}

// ── Validation ──────────────────────────────────────────────────────────

const MAX_JOB_ID_LENGTH: usize = 191;

fn is_fence(fence: &str) -> bool {
    let Some((token, at)) = fence.rsplit_once(':') else { return false };
    units(fence) <= 256
        && !token.is_empty()
        && !token.chars().any(char::is_whitespace)
        && (1..=16).contains(&at.len())
        && at.bytes().all(|b| b.is_ascii_digit())
}

fn is_int(value: Option<&Value>, min: i64) -> bool {
    value.and_then(Value::safe_int).is_some_and(|n| n >= min)
}

/// The issues with a request message, empty when it fits its op's schema.
fn validate(message: &Value) -> Vec<Value> {
    let mut issues = Vec::new();
    let mut fail = |path: &str, text: &str| {
        issues.push(Value::obj([("target", Value::str("body")), ("path", Value::str(path)), ("message", Value::str(text))]))
    };
    let ident_ok = |value: Option<&Value>, max: usize| value.and_then(Value::as_str).is_some_and(|s| !s.is_empty() && units(s) <= max);
    macro_rules! ident {
        ($value:expr, $path:expr) => {
            ident!($value, $path, usize::MAX)
        };
        ($value:expr, $path:expr, $max:expr) => {
            if !ident_ok($value, $max) {
                fail(&$path, "Expected a non-empty string");
            }
        };
    }
    macro_rules! number {
        ($value:expr, $path:expr, $min:expr) => {
            if !is_int($value, $min) {
                fail(&$path, &format!("Expected a whole number of at least {}", $min));
            }
        };
    }
    macro_rules! refs {
        ($value:expr, $path:expr) => {
            match $value.and_then(Value::as_arr).filter(|list| !list.is_empty()) {
                None => fail($path, "Expected a non-empty array"),
                Some(list) => {
                    for (index, reference) in list.iter().enumerate() {
                        let at = format!("{}.{index}", $path);
                        let Some(queue) = reference.get("queue").filter(|q| q.is_obj()) else {
                            fail(&at, "Expected { queue: { ns, queue }, job, attempt }");
                            continue;
                        };
                        ident!(queue.get("ns"), format!("{at}.queue.ns"));
                        ident!(queue.get("queue"), format!("{at}.queue.queue"));
                        ident!(reference.get("job"), format!("{at}.job"), MAX_JOB_ID_LENGTH);
                        number!(reference.get("attempt"), format!("{at}.attempt"), 1);
                    }
                }
            }
        };
    }
    if message.get("v").and_then(Value::safe_int) != Some(1) {
        fail("v", "Expected 1");
    }
    ident!(message.get("id"), "id".to_string());
    if message.has("at") {
        number!(message.get("at"), "at".to_string(), 0);
    }
    match message.s("op") {
        "invoke" => {
            number!(message.get("now"), "now".to_string(), 0);
            number!(message.get("deadlineAt"), "deadlineAt".to_string(), 0);
            ident!(message.get("namespace"), "namespace".to_string());
            ident!(message.get("queue"), "queue".to_string());
            match message.get("worker").filter(|w| w.is_obj()) {
                None => fail("worker", "Expected { id, key }"),
                Some(worker) => {
                    ident!(worker.get("id"), "worker.id".to_string());
                    ident!(worker.get("key"), "worker.key".to_string());
                }
            }
            if message.has("kind") && !matches!(message.get("kind").and_then(Value::as_str), Some("job" | "run")) {
                fail("kind", "Expected \"job\" or \"run\"");
            }
            let Some(jobs) = message.get("jobs").and_then(Value::as_arr).filter(|j| !j.is_empty()) else {
                fail("jobs", "Expected a non-empty array");
                return issues;
            };
            for (index, job) in jobs.iter().enumerate() {
                let at = format!("jobs.{index}");
                if !job.is_obj() {
                    fail(&at, "Expected an object");
                    continue;
                }
                ident!(job.get("id"), format!("{at}.id"), MAX_JOB_ID_LENGTH);
                ident!(job.get("name"), format!("{at}.name"));
                number!(job.get("attempt"), format!("{at}.attempt"), 1);
                number!(job.get("delivery"), format!("{at}.delivery"), 1);
                ident!(job.get("idempotencyKey"), format!("{at}.idempotencyKey"));
                if !job.get("fence").and_then(Value::as_str).is_some_and(is_fence) {
                    fail(&format!("{at}.fence"), "Expected <token>:<claimedAt>");
                }
                for (key, min) in [("maxAttempts", 1), ("createdAt", 0), ("timeoutMs", 0)] {
                    if job.has(key) {
                        number!(job.get(key), format!("{at}.{key}"), min);
                    }
                }
                if job.has("priority") && job.get("priority").and_then(Value::safe_int).is_none() {
                    fail(&format!("{at}.priority"), "Expected a whole number");
                }
                if !matches!(job.get("repeatKey"), None | Some(Value::Null | Value::Str(_))) {
                    fail(&format!("{at}.repeatKey"), "Expected a string or null");
                }
                let parent = job.get("parent");
                let parent_ok = match parent {
                    None | Some(Value::Null) => true,
                    Some(p) => p.get("queue").and_then(Value::as_str).is_some() && p.get("id").and_then(Value::as_str).is_some(),
                };
                if !parent_ok {
                    fail(&format!("{at}.parent"), "Expected { queue, id } or null");
                }
            }
        }
        "cancel" => {
            refs!(message.get("jobs"), "jobs");
            if message.has("reason")
                && !matches!(message.get("reason").and_then(Value::as_str), Some("timeout" | "lock-lost" | "closing" | "cancelled"))
            {
                fail("reason", "Expected timeout, lock-lost, closing or cancelled");
            }
        }
        "status" => refs!(message.get("jobs"), "jobs"),
        _ => {}
    }
    issues
}

// ── HTTP ────────────────────────────────────────────────────────────────

fn title(code: &str) -> &str {
    match code {
        "UNSUPPORTED_OP" => "Unsupported operation",
        "UNSUPPORTED_PROTOCOL" => "Unsupported protocol version",
        "SIGNATURE_MISSING" => "Signature missing or malformed",
        "SIGNATURE_INVALID" => "Signature invalid",
        "SIGNATURE_TIMESTAMP" => "Signature outside the replay window",
        "REPLAYED" => "Request replayed",
        "TOO_LARGE" => "Message too large",
        "VALIDATION" => "Message validation failed",
        "ATTEMPT_UNKNOWN" => "Attempt unknown",
        "INTERNAL" => "Internal executor error",
        other => other,
    }
}

fn reason_phrase(status: u16) -> &'static str {
    match status {
        200 => "OK",
        400 => "Bad Request",
        401 => "Unauthorized",
        404 => "Not Found",
        405 => "Method Not Allowed",
        413 => "Content Too Large",
        431 => "Request Header Fields Too Large",
        503 => "Service Unavailable",
        _ => "Internal Server Error",
    }
}

struct Request {
    method: String,
    path: String,
    query: Option<String>,
    headers: Vec<(String, String)>,
    keep_alive: bool,
}

impl Request {
    fn header(&self, name: &str) -> Option<&str> {
        self.headers.iter().find(|(n, _)| n == name).map(|(_, v)| v.as_str())
    }

    fn has_body(&self) -> bool {
        self.header("transfer-encoding").is_some() || self.header("content-length").is_some_and(|n| n.trim() != "0")
    }
}

/// One request and the connection its answer goes to.
struct Exchange<'a> {
    req: Request,
    input: &'a mut BufReader<TcpStream>,
    out: Arc<Mutex<TcpStream>>,
    close: bool,
    body_read: bool,
    answered: bool,
}

impl Exchange<'_> {
    fn head(&mut self, status: u16, headers: &[(&str, String)], length: Option<usize>) -> Vec<u8> {
        self.answered = true;
        let mut text = format!("HTTP/1.1 {status} {}\r\n", reason_phrase(status));
        for (name, value) in headers {
            text.push_str(&format!("{name}: {value}\r\n"));
        }
        match length {
            Some(length) => text.push_str(&format!("content-length: {length}\r\n")),
            None => text.push_str("transfer-encoding: chunked\r\n"),
        }
        if self.close {
            text.push_str("connection: close\r\n");
        }
        text.push_str("\r\n");
        text.into_bytes()
    }

    /// Sends JSON; signed once `signed` is the authenticated request's id (or `""`), never before.
    fn send(&mut self, status: u16, body: &Value, signed: Option<&str>, kind: &str, extra: &[(&str, &str)]) {
        let text = body.write();
        let mut headers = vec![
            ("content-type", kind.to_string()),
            ("cache-control", "no-store".to_string()),
            ("bun-jobs-protocol", "1".to_string()),
        ];
        headers.extend(extra.iter().map(|(n, v)| (*n, v.to_string())));
        if let Some(signed) = signed {
            headers.push(("bun-jobs-signature", sign(Some(text.as_bytes()), "response", &config().secrets, now(), None)));
            if !signed.is_empty() {
                headers.push(("bun-jobs-id", signed.to_string()));
            }
        }
        let mut data = self.head(status, &headers, Some(text.len()));
        if self.req.method != "HEAD" {
            data.extend_from_slice(text.as_bytes());
        }
        let _ = lock(&self.out).write_all(&data);
    }

    fn json(&mut self, status: u16, body: Value, signed: Option<&str>) {
        self.send(status, &body, signed, "application/json", &[]);
    }

    fn problem(&mut self, status: u16, code: &str, signed: Option<&str>, extras: Vec<(&str, Value)>, headers: &[(&str, &str)]) {
        let mut body = Value::obj([
            ("type", Value::str(format!("urn:bun-jobs:error:{code}"))),
            ("title", Value::str(title(code))),
            ("status", Value::int(status as i64)),
            ("code", Value::str(code)),
        ]);
        for (key, value) in extras {
            body.set(key, value);
        }
        self.send(status, &body, signed, "application/problem+json", headers);
    }

    fn refuse(&mut self, status: u16, code: &str, signed: Option<&str>, detail: &str) {
        self.problem(status, code, signed, vec![("detail", Value::str(detail))], &[]);
    }

    fn start_stream(&mut self, format: &str, reply: &str) {
        let mut headers = vec![
            (
                "content-type",
                if format == "sse" { "text/event-stream; charset=utf-8" } else { "application/x-ndjson; charset=utf-8" }.to_string(),
            ),
            ("cache-control", "no-cache, no-transform".to_string()),
            ("x-accel-buffering", "no".to_string()),
            ("bun-jobs-protocol", "1".to_string()),
        ];
        if !reply.is_empty() {
            headers.push(("bun-jobs-id", reply.to_string()));
        }
        let data = self.head(200, &headers, None);
        let _ = lock(&self.out).write_all(&data);
    }

    fn end_stream(&mut self) {
        if lock(&self.out).write_all(b"0\r\n\r\n").is_err() {
            self.close = true;
        }
    }

    /// The body, or `None` past the limit.
    fn read_body(&mut self) -> std::io::Result<Option<Vec<u8>>> {
        self.body_read = true;
        let max = config().max_body_bytes;
        if self.req.header("transfer-encoding").is_some_and(|t| t.to_ascii_lowercase().contains("chunked")) {
            let mut body = Vec::new();
            loop {
                let mut line = String::new();
                self.input.read_line(&mut line)?;
                let size = usize::from_str_radix(line.split(';').next().unwrap_or("").trim(), 16)
                    .map_err(|_| std::io::Error::new(std::io::ErrorKind::InvalidData, "bad chunk"))?;
                if size == 0 {
                    loop {
                        line.clear();
                        if self.input.read_line(&mut line)? == 0 || line == "\r\n" || line == "\n" {
                            break;
                        }
                    }
                    return Ok(Some(body));
                }
                if body.len() + size > max {
                    self.close = true;
                    return Ok(None);
                }
                let start = body.len();
                body.resize(start + size, 0);
                self.input.read_exact(&mut body[start..])?;
                line.clear();
                self.input.read_line(&mut line)?;
            }
        }
        let length: usize = self.req.header("content-length").and_then(|n| n.trim().parse().ok()).unwrap_or(0);
        if length > max {
            self.close = true;
            return Ok(None);
        }
        let mut body = vec![0; length];
        self.input.read_exact(&mut body)?;
        Ok(Some(body))
    }
}

fn echoable(id: Option<&str>) -> String {
    id.filter(|id| is_id(id)).unwrap_or("").to_string()
}

fn percent_decode(text: &str) -> String {
    let bytes = text.as_bytes();
    let digit = |b: u8| (b as char).to_digit(16).map(|d| d as u8);
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        let escaped = (bytes[i] == b'%' && i + 2 < bytes.len())
            .then(|| Some(digit(bytes[i + 1])? << 4 | digit(bytes[i + 2])?))
            .flatten();
        match (escaped, bytes[i]) {
            (Some(byte), _) => {
                out.push(byte);
                i += 2;
            }
            (None, b'+') => out.push(b' '),
            (None, byte) => out.push(byte),
        }
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn query_param(query: Option<&str>, name: &str) -> Option<String> {
    query?.split('&').find_map(|pair| {
        let (key, value) = pair.split_once('=').unwrap_or((pair, ""));
        (percent_decode(key) == name).then(|| percent_decode(value))
    })
}

fn route(ex: &mut Exchange) {
    let cfg = config();
    let path = ex.req.path.clone();
    let mounted = cfg.mount.is_empty()
        || path == cfg.mount
        || path.starts_with(&format!("{}/", cfg.mount))
        || path == "/healthz"
        || path == "/readyz";
    if !mounted {
        let detail = format!("The remote executor is mounted at {}", if cfg.mount.is_empty() { "/" } else { &cfg.mount });
        let body = Value::obj([
            ("type", Value::str("about:blank")),
            ("title", Value::str("Not Found")),
            ("status", Value::int(404)),
            ("detail", Value::str(detail)),
        ]);
        ex.send(404, &body, None, "application/problem+json", &[]);
        return;
    }
    let method = ex.req.method.to_ascii_uppercase();
    if method == "GET" || method == "HEAD" {
        let segment = path.trim_end_matches('/').rsplit('/').next().unwrap_or("").to_string();
        if let Some(stream) = query_param(ex.req.query.as_deref(), "stream") {
            reattach(ex, &stream);
        } else if segment == "healthz" {
            ex.json(200, Value::obj([("ok", Value::Bool(true))]), None);
        } else if segment == "readyz" {
            let (draining, busy) = {
                let g = global();
                (g.draining, g.in_flight >= cfg.max_concurrency)
            };
            match (draining, busy) {
                (true, _) => ex.json(503, Value::obj([("ready", Value::Bool(false)), ("reason", Value::str("draining"))]), None),
                (_, true) => ex.json(503, Value::obj([("ready", Value::Bool(false)), ("reason", Value::str("busy"))]), None),
                _ => ex.json(200, Value::obj([("ready", Value::Bool(true))]), None),
            }
        } else {
            handshake(ex);
        }
        return;
    }
    if method != "POST" {
        ex.close = true;
        let detail = Value::str("GET answers the handshake; every other operation is a POST");
        ex.problem(405, "UNSUPPORTED_OP", None, vec![("detail", detail)], &[("allow", "GET, HEAD, POST")]);
        return;
    }
    post(ex);
}

fn handshake(ex: &mut Exchange) {
    let cfg = config();
    let header = ex.req.header("bun-jobs-signature").map(str::to_string);
    let id = ex.req.header("bun-jobs-id").map(str::to_string);
    let authenticated = header
        .as_deref()
        .map(|h| verify(None, Some(h), "request", &cfg.secrets, now(), id.as_deref(), true).is_ok());
    let mut document = Value::obj([
        ("v", Value::int(1)),
        ("op", Value::str("handshake")),
        ("protocols", Value::Arr(vec![Value::int(1)])),
        ("authenticated", authenticated.map_or(Value::Null, Value::Bool)),
        ("maxBatch", Value::int(cfg.max_batch as i64)),
        ("maxDurationMs", Value::int(cfg.max_duration_ms)),
        ("now", Value::int(now())),
    ]);
    if authenticated != Some(true) {
        ex.json(200, document, None);
        return;
    }
    let features = [
        "cancel",
        "health",
        "canary",
        "replay-protection",
        "progress-stream",
        "stream-resume",
        "idempotency",
        "fencing",
        "attempt-status",
    ];
    document.set("name", Value::str(&cfg.name));
    document.set("runtime", Value::str(format!("rust/{}", env!("EXECUTOR_RUSTC_VERSION"))));
    document.set("sdk", Value::str(SDK));
    document.set("names", Value::Arr(HANDLERS.iter().map(|(name, _)| Value::str(*name)).collect()));
    document.set("maxBodyBytes", Value::int(cfg.max_body_bytes as i64));
    document.set("features", Value::Obj(features.iter().map(|f| (f.to_string(), Value::str("v1"))).collect()));
    document.set("secretHash", Value::str(crypto::hex(&crypto::sha256(cfg.secrets[0].as_bytes()))));
    let reply = echoable(id.as_deref());
    ex.json(200, document, Some(&reply));
}

fn reattach(ex: &mut Exchange, sid: &str) {
    let id = ex.req.header("bun-jobs-id").map(str::to_string);
    let after = ex.req.header("last-event-id").unwrap_or("").trim().to_string();
    let Some(id) = id.filter(|id| is_id(id)) else {
        ex.refuse(401, "SIGNATURE_MISSING", None, "A re-attach needs a bun-jobs-id");
        return;
    };
    let last = if after.is_empty() { "0".to_string() } else { after };
    let base = format!("BJ1-REATTACH\n{sid}\n{last}\n{id}");
    let header = ex.req.header("bun-jobs-signature").map(str::to_string);
    if let Err(refused) = verify(Some(base.as_bytes()), header.as_deref(), "request", &config().secrets, now(), None, true) {
        ex.refuse(401, refused.code, None, &refused.detail);
        return;
    }
    sweep_streams();
    let log = streams().get(sid).cloned();
    let format = negotiate_stream(ex.req.header("accept")).unwrap_or("sse");
    let valid = last == "0" || (last.len() <= 16 && !last.starts_with('0') && last.bytes().all(|b| b.is_ascii_digit()));
    let from: i64 = last.parse().unwrap_or(-1);
    let Some(log) = log.filter(|log| {
        let inner = lock(&log.inner);
        valid && from <= inner.seq && from >= inner.dropped
    }) else {
        ex.refuse(404, "ATTEMPT_UNKNOWN", Some(&id), "This executor does not hold that stream from there");
        return;
    };
    ex.start_stream(format, &id);
    let reader = Arc::new(Reader { out: ex.out.clone(), format, dead: AtomicBool::new(false) });
    if log.attach(&reader, from) {
        log.follow(&reader);
    }
    ex.end_stream();
}

/// The protocol header, the size, the signature, JSON, the version, the schema, then the op.
fn post(ex: &mut Exchange) {
    let unsupported = || {
        vec![("detail", Value::str("This executor speaks protocol 1")), ("supported", Value::Arr(vec![Value::int(1)]))]
    };
    if ex.req.header("bun-jobs-protocol").is_some_and(|v| v.trim() != "1") {
        ex.close = true;
        ex.problem(400, "UNSUPPORTED_PROTOCOL", None, unsupported(), &[]);
        return;
    }
    let raw = match ex.read_body() {
        Ok(Some(raw)) => raw,
        Ok(None) => {
            let detail = Value::str(format!("The body is larger than {} bytes", config().max_body_bytes));
            ex.problem(413, "TOO_LARGE", None, vec![("detail", detail)], &[]);
            return;
        }
        Err(_) => {
            ex.close = true;
            return;
        }
    };
    let header = ex.req.header("bun-jobs-signature").map(str::to_string);
    if let Err(refused) = verify(Some(&raw), header.as_deref(), "request", &config().secrets, now(), None, true) {
        let mut extras = vec![("detail", Value::str(refused.detail))];
        if let Some(skew) = refused.skew_ms {
            extras.push(("context", Value::obj([("skewMs", Value::int(skew))])));
        }
        ex.problem(401, refused.code, None, extras, &[]);
        return;
    }
    let signed = echoable(ex.req.header("bun-jobs-id"));
    let issue = |path: &str, message: &str| {
        Value::Arr(vec![Value::obj([("target", Value::str("body")), ("path", Value::str(path)), ("message", Value::str(message))])])
    };
    let Some(message) = std::str::from_utf8(&raw).ok().and_then(|text| json::parse(text).ok()) else {
        let extras = vec![("detail", Value::str("The body is not UTF-8 JSON")), ("issues", issue("", "Not valid JSON"))];
        ex.problem(400, "VALIDATION", Some(&signed), extras, &[]);
        return;
    };
    if matches!(message.get("v"), Some(v @ Value::Num(_)) if v.safe_int() != Some(1)) {
        ex.problem(400, "UNSUPPORTED_PROTOCOL", Some(&signed), unsupported(), &[]);
        return;
    }
    if !message.is_obj() {
        let extras = vec![("detail", Value::str("The message is not an object")), ("issues", issue("", "Expected an object"))];
        ex.problem(400, "VALIDATION", Some(&signed), extras, &[]);
        return;
    }
    let op = message.get("op").and_then(Value::as_str);
    if !matches!(op, Some("invoke" | "cancel" | "ping" | "health" | "status")) {
        let what = op.map_or("a message without an op".to_string(), |op| format!("\"{op}\""));
        ex.refuse(400, "UNSUPPORTED_OP", Some(&signed), &format!("This executor does not accept {what}"));
        return;
    }
    let issues = validate(&message);
    if !issues.is_empty() {
        let extras = vec![("detail", Value::str("The message does not match its op's schema")), ("issues", Value::Arr(issues))];
        ex.problem(400, "VALIDATION", Some(&signed), extras, &[]);
        return;
    }
    let reply = echoable(message.get("id").and_then(Value::as_str));
    dispatch(ex, &message, if reply.is_empty() { &signed } else { &reply });
}

fn dispatch(ex: &mut Exchange, message: &Value, reply: &str) {
    let id = Value::str(message.s("id"));
    let empty = Vec::new();
    let jobs = message.get("jobs").and_then(Value::as_arr).unwrap_or(&empty);
    match message.s("op") {
        "invoke" => {
            let mut seen = std::collections::HashSet::new();
            let issues: Vec<Value> = jobs
                .iter()
                .enumerate()
                .filter(|(_, job)| !seen.insert(job.s("id").to_string()))
                .map(|(index, _)| {
                    Value::obj([
                        ("target", Value::str("body")),
                        ("path", Value::str(format!("jobs.{index}.id"))),
                        ("message", Value::str("A job id may appear once per invoke")),
                    ])
                })
                .collect();
            if !issues.is_empty() {
                ex.problem(400, "VALIDATION", Some(reply), vec![("issues", Value::Arr(issues))], &[]);
                return;
            }
            if let Some(format) = negotiate_stream(ex.req.header("accept")) {
                stream_invoke(ex, message, format, reply);
                return;
            }
            let outcomes: Vec<Value> = thread::scope(|scope| {
                let handles: Vec<_> = jobs
                    .iter()
                    .enumerate()
                    .map(|(index, job)| {
                        scope.spawn(move || {
                            if index < config().max_batch {
                                run_job(message, job, None)
                            } else {
                                rejected(job, "BUSY", Some(0))
                            }
                        })
                    })
                    .collect();
                handles.into_iter().map(|h| h.join().unwrap_or(Value::Null)).collect()
            });
            let body = Value::obj([
                ("v", Value::int(1)),
                ("op", Value::str("invoke-result")),
                ("id", id),
                ("now", Value::int(now())),
                ("outcomes", Value::Arr(outcomes)),
                ("capacity", capacity()),
            ]);
            ex.json(200, body, Some(reply));
        }
        "cancel" => {
            let cancelled = cancel_jobs(jobs, message.get("reason").and_then(Value::as_str));
            let body = Value::obj([
                ("v", Value::int(1)),
                ("op", Value::str("cancel-result")),
                ("id", id),
                ("jobs", Value::Arr(cancelled)),
                ("at", Value::int(now())),
            ]);
            ex.json(200, body, Some(reply));
        }
        "ping" => {
            let body = Value::obj([
                ("v", Value::int(1)),
                ("op", Value::str("pong")),
                ("id", id),
                ("capacity", capacity()),
                ("at", Value::int(now())),
            ]);
            ex.json(200, body, Some(reply));
        }
        "health" => {
            let current = capacity();
            let body = Value::obj([
                ("v", Value::int(1)),
                ("op", Value::str("health-result")),
                ("id", id),
                ("ok", current.get("accepting").cloned().unwrap_or(Value::Bool(false))),
                ("capacity", current),
                ("checks", Value::Arr(vec![])),
                ("at", Value::int(now())),
            ]);
            ex.json(200, body, Some(reply));
        }
        _ => {
            let body = Value::obj([
                ("v", Value::int(1)),
                ("op", Value::str("status-result")),
                ("id", id),
                ("jobs", Value::Arr(jobs.iter().map(status_of).collect())),
                ("at", Value::int(now())),
            ]);
            ex.json(200, body, Some(reply));
        }
    }
}

/// Reads one request's line and headers; `None` at the end of the connection.
fn read_head(input: &mut BufReader<TcpStream>) -> Option<Result<Request, u16>> {
    let mut lines = Vec::new();
    let mut size = 0;
    loop {
        let mut line = Vec::new();
        match input.read_until(b'\n', &mut line) {
            Ok(0) | Err(_) => return if lines.is_empty() { None } else { Some(Err(400)) },
            Ok(n) => size += n,
        }
        if size > 65_536 || lines.len() > 200 {
            return Some(Err(431));
        }
        let line = String::from_utf8_lossy(&line).trim_end_matches(['\r', '\n']).to_string();
        if line.is_empty() {
            if lines.is_empty() {
                continue;
            }
            break;
        }
        lines.push(line);
    }
    let mut parts = lines[0].split(' ');
    let (Some(method), Some(target), Some(version)) = (parts.next(), parts.next(), parts.next()) else {
        return Some(Err(400));
    };
    let mut headers = Vec::new();
    for line in &lines[1..] {
        let Some((name, value)) = line.split_once(':') else { return Some(Err(400)) };
        headers.push((name.trim().to_ascii_lowercase(), value.trim().to_string()));
    }
    let connection = headers.iter().find(|(n, _)| n == "connection").map(|(_, v)| v.to_ascii_lowercase());
    let keep_alive = match connection.as_deref() {
        Some(value) if value.contains("close") => false,
        Some(value) if value.contains("keep-alive") => true,
        _ => version == "HTTP/1.1",
    };
    let (path, query) = match target.split_once('?') {
        Some((path, query)) => (path.to_string(), Some(query.to_string())),
        None => (target.to_string(), None),
    };
    Some(Ok(Request { method: method.to_string(), path, query, headers, keep_alive }))
}

fn serve_connection(stream: TcpStream) {
    let _ = stream.set_nodelay(true);
    let Ok(writer) = stream.try_clone() else { return };
    let out = Arc::new(Mutex::new(writer));
    let mut input = BufReader::new(stream);
    loop {
        let req = match read_head(&mut input) {
            None => return,
            Some(Ok(req)) => req,
            Some(Err(status)) => {
                let text = format!("HTTP/1.1 {status} {}\r\ncontent-length: 0\r\nconnection: close\r\n\r\n", reason_phrase(status));
                let _ = lock(&out).write_all(text.as_bytes());
                return;
            }
        };
        global().open += 1;
        let close = !req.keep_alive;
        let mut ex = Exchange { req, input: &mut input, out: out.clone(), close, body_read: false, answered: false };
        let handled = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| route(&mut ex)));
        if handled.is_err() && !ex.answered {
            ex.close = true;
            ex.refuse(500, "INTERNAL", None, "The executor failed to answer");
        }
        // A body nobody read would be taken for the next request.
        let close = ex.close || handled.is_err() || (!ex.body_read && ex.req.has_body());
        let _ = lock(&out).flush();
        global().open -= 1;
        RELEASED.notify_all();
        if close {
            let _ = lock(&out).shutdown(std::net::Shutdown::Both);
            return;
        }
    }
}

// ── The self-test and the server ────────────────────────────────────────

fn self_test() {
    let mut text = String::new();
    let _ = std::io::stdin().read_to_string(&mut text);
    let input = json::parse(&text).unwrap_or(Value::Null);
    let list = |key: &str| input.get(key).and_then(Value::as_arr).cloned().unwrap_or_default();
    let secrets = |v: &Value| -> Vec<String> {
        v.get("secrets").and_then(Value::as_arr).map(|s| s.iter().map(|k| k.as_str().unwrap_or("").to_string()).collect()).unwrap_or_default()
    };
    let body = |v: &Value| v.get("body").and_then(Value::as_str).map(|b| b.as_bytes().to_vec());
    let signs = list("sign")
        .iter()
        .map(|v| {
            let body = body(v);
            Value::str(sign(body.as_deref(), v.s("direction"), &secrets(v), v.n("t") * 1000, v.get("id").and_then(Value::as_str)))
        })
        .collect();
    let verifies = list("verify")
        .iter()
        .map(|v| {
            let body = body(v);
            let header = v.get("header").and_then(Value::as_str);
            let id = v.get("id").and_then(Value::as_str);
            match verify(body.as_deref(), header, v.s("direction"), &secrets(v), v.n("nowMs"), id, false) {
                Ok(()) => Value::str("OK"),
                Err(refused) => Value::str(refused.code),
            }
        })
        .collect();
    let hashes = list("secretHash").iter().map(|s| Value::str(crypto::hex(&crypto::sha256(s.as_str().unwrap_or("").as_bytes())))).collect();
    let frames = list("frames")
        .iter()
        .map(|v| Value::str(frame(v.s("sid"), v.n("seq"), v.s("json"), v.s("secret"), v.s("dir"), v.n("ack"))))
        .collect();
    let mut answer = Value::obj([
        ("sign", Value::Arr(signs)),
        ("verify", Value::Arr(verifies)),
        ("secretHash", Value::Arr(hashes)),
        ("frames", Value::Arr(frames)),
    ]);
    if input.has("binary") {
        for (key, value) in tcp::self_test(&input) {
            answer.set(&key, value);
        }
    }
    println!("{}", answer.write());
}

static TERM: AtomicBool = AtomicBool::new(false);

extern "C" fn on_term(_: i32) {
    TERM.store(true, Ordering::SeqCst);
}

extern "C" {
    // The C library's signal(2), which the standard library links already.
    fn signal(signum: i32, handler: extern "C" fn(i32)) -> usize;
}

const SIGTERM: i32 = 15;

/// Stops taking work, waits for the attempts and answers in progress, then exits 0.
fn drain() -> ! {
    let deadline = Instant::now() + Duration::from_millis(config().drain_grace_ms);
    let mut g = global();
    g.draining = true;
    // Every attempt finished and every answer sent, its stream's included.
    while (g.in_flight > 0 || g.open > 0) && Instant::now() < deadline {
        g = RELEASED.wait_timeout(g, Duration::from_millis(50)).unwrap_or_else(|e| e.into_inner()).0;
    }
    drop(g);
    for log in streams().values() {
        log.end();
    }
    std::process::exit(0);
}

fn main() {
    if std::env::args().any(|arg| arg == "--self-test") {
        self_test();
        return;
    }
    let cfg = config();
    if cfg.secrets.is_empty() {
        eprintln!("EXECUTOR_SECRET is required: the secret shared with the workers");
        std::process::exit(2);
    }
    if cfg.secrets.iter().any(|key| key.len() < 32) {
        eprintln!("EXECUTOR_SECRET: each key must be at least 32 bytes");
        std::process::exit(2);
    }
    if std::env::var("EXECUTOR_BINDING").as_deref() == Ok("tcp") {
        // SAFETY: the handler only stores to an atomic, which is async-signal-safe.
        unsafe {
            signal(SIGTERM, on_term);
        }
        tcp::serve(&TERM);
    }
    let listener = match TcpListener::bind((cfg.host.as_str(), cfg.port)) {
        Ok(listener) => listener,
        Err(error) => {
            eprintln!("Cannot listen on {}:{}: {error}", cfg.host, cfg.port);
            std::process::exit(1);
        }
    };
    let port = listener.local_addr().map(|a| a.port()).unwrap_or(0);
    let host = if cfg.host.contains(':') { format!("[{}]", cfg.host) } else { cfg.host.clone() };
    let mount = if cfg.mount.is_empty() { "/" } else { &cfg.mount };
    report(Value::obj([
        ("listening", Value::str(format!("http://{host}:{port}{mount}"))),
        ("pid", Value::int(std::process::id() as i64)),
    ]));
    // SAFETY: the handler only stores to an atomic, which is async-signal-safe.
    unsafe {
        signal(SIGTERM, on_term);
    }
    thread::spawn(|| loop {
        if TERM.load(Ordering::SeqCst) {
            drain();
        }
        thread::sleep(Duration::from_millis(50));
    });
    for stream in listener.incoming().flatten() {
        thread::spawn(move || serve_connection(stream));
    }
}
