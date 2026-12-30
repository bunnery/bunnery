//! The tcp binding: one session per connection, in binary frames, over plain
//! TCP on loopback or a Unix socket (`EXECUTOR_UNIX`). The standard library
//! has neither TLS nor AES-GCM, so this executor does not seal: it refuses a
//! session that asks for sealing, and a plain session from another host,
//! which nothing would hide. A dropped session is not resumed: the worker
//! asks `status` on its next. HKDF is here only for the self-test's sealed
//! session keys.

use crate::json::{self, Value};
use crate::{capacity, cancel_jobs, config, crypto, global, lock, now, rejected, report, run_job, status_of, title, validate, Watch, HANDLERS, SDK, WINDOW_MS};
use std::collections::HashMap;
use std::io::{Read, Write};
use std::net::{Shutdown, TcpListener, TcpStream};
use std::os::unix::net::{UnixListener, UnixStream};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock, Weak};
use std::thread;
use std::time::{Duration, Instant};

/// What each side sends first on a connection.
const PREFACE: &[u8] = b"BJRP/1\r\n";
const HEADER_BYTES: usize = 48;
const MAC_BYTES: usize = 32;
const AEAD_TAG_BYTES: usize = 16;
const FLAG_SEQUENCED: u8 = 0x01;
const FLAG_SEALED: u8 = 0x02;
const FLAG_HANDSHAKE: u8 = 0x04;
const FLAG_RESET: u8 = 0x08;
const KNOWN_FLAGS: u8 = 0x0f;
/// A header, a byte of payload and the shorter tag.
const MIN_FRAME_BYTES: usize = HEADER_BYTES + 1 + AEAD_TAG_BYTES;
/// The smallest length a connection may announce.
const MIN_LENGTH: usize = 64;
const ACK_DELAY_MS: u64 = 50;
const MAX_ACK_DELAY_MS: u64 = 1_000;
const MAX_COUNTER: u64 = 9_007_199_254_740_991;

/// Why a frame was refused: `too-large`, `malformed`, `mac` or `context`.
pub struct Refused {
    pub reason: &'static str,
}

fn refused(reason: &'static str) -> Refused {
    Refused { reason }
}

/// A frame that passed every check.
pub struct Opened {
    pub pn: u64,
    pub seq: u64,
    pub ack: u64,
    pub message: Value,
    pub json: String,
    pub key: usize,
}

fn max_frame_bytes() -> usize {
    config().max_body_bytes + HEADER_BYTES + MAC_BYTES
}

fn unsequenced(op: &str) -> bool {
    matches!(op, "hello" | "welcome" | "ack")
}

fn is_nonce(text: &str) -> bool {
    text.len() == 22 && text.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

/// A hello is MAC'd with "-", a welcome with a nonce, nothing else with "-".
fn sid_fits(op: &str, sid: &str) -> bool {
    match op {
        "hello" => sid == "-",
        "welcome" => is_nonce(sid),
        _ => sid != "-",
    }
}

/// A refusal: a close at seq 0, sent in the welcome's place for a hello that
/// verified, MAC'd with its nonce.
fn is_refusal(op: &str, seq: u64) -> bool {
    op == "close" && seq == 0
}

/// seq is 0 exactly for hello, welcome, ack and a refusal.
fn seq_fits(op: &str, seq: u64) -> bool {
    (seq == 0) == (unsequenced(op) || is_refusal(op, seq))
}

/// HANDSHAKE is set on hello, welcome and a refusal.
fn is_handshake(op: &str, seq: u64) -> bool {
    op == "hello" || op == "welcome" || is_refusal(op, seq)
}

/// `sid_fits`, and a refusal is MAC'd with a nonce alone.
fn frame_fits(op: &str, seq: u64, sid: &str) -> bool {
    if is_refusal(op, seq) { is_nonce(sid) } else { sid_fits(op, sid) }
}

fn prefix(sid: &str, dir: &str) -> Vec<u8> {
    format!("BJ1b\n{sid}\n{dir}\n").into_bytes()
}

fn mac(key: &[u8], parts: &[&[u8]]) -> [u8; 32] {
    crypto::hmac_sha256(key, &parts.concat())
}

fn from_base64url(text: &str) -> Vec<u8> {
    let mut out = Vec::with_capacity(text.len() * 3 / 4);
    let mut buffer = 0u32;
    let mut bits = 0;
    for byte in text.bytes() {
        let value = match byte {
            b'A'..=b'Z' => byte - b'A',
            b'a'..=b'z' => byte - b'a' + 26,
            b'0'..=b'9' => byte - b'0' + 52,
            b'-' => 62,
            b'_' => 63,
            _ => continue,
        };
        buffer = (buffer << 6) | u32::from(value);
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((buffer >> bits) as u8);
        }
    }
    out
}

/// HKDF-SHA256 (RFC 5869) for 32 bytes: one HMAC to extract, one to expand.
fn hkdf32(ikm: &[u8], salt: &[u8], info: &[u8]) -> [u8; 32] {
    let prk = crypto::hmac_sha256(salt, ikm);
    crypto::hmac_sha256(&prk, &[info, &[1u8]].concat())
}

/// A sealed session's two direction keys, over its two nonces: (g, e).
pub fn session_keys(key: &str, sid: &str) -> Option<([u8; 32], [u8; 32])> {
    let (gateway, executor) = sid.split_once('.')?;
    if !is_nonce(gateway) || !is_nonce(executor) {
        return None;
    }
    let salt = [from_base64url(gateway), from_base64url(executor)].concat();
    Some((hkdf32(key.as_bytes(), &salt, b"bun-jobs/1 aead g"), hkdf32(key.as_bytes(), &salt, b"bun-jobs/1 aead e")))
}

/// One binary frame around a message's JSON, MAC'd with `key`: the flags follow its op and seq.
pub fn encode(json_text: &str, sid: &str, dir: &str, pn: u64, seq: u64, ack: u64, key: &str) -> Option<Vec<u8>> {
    let message = json::parse(json_text).ok()?;
    let op = message.get("op").and_then(Value::as_str)?.to_string();
    if !seq_fits(&op, seq) || !frame_fits(&op, seq, sid) {
        return None;
    }
    let mut flags = 0u8;
    if seq > 0 {
        flags |= FLAG_SEQUENCED;
    }
    if is_handshake(&op, seq) {
        flags |= FLAG_HANDSHAKE;
    }
    let mut head = Vec::with_capacity(HEADER_BYTES);
    head.extend_from_slice(b"BJ");
    head.push(1);
    head.push(flags);
    head.extend_from_slice(&[0; 8]);
    head.extend_from_slice(&pn.to_be_bytes());
    head.extend_from_slice(&seq.to_be_bytes());
    head.extend_from_slice(&ack.to_be_bytes());
    head.extend_from_slice(&[0; 10]);
    head.extend_from_slice(&1u16.to_be_bytes());
    let tag = mac(key.as_bytes(), &[&prefix(sid, dir), &head, json_text.as_bytes()]);
    Some([head.as_slice(), json_text.as_bytes(), &tag].concat())
}

fn counter(bytes: &[u8], offset: usize) -> Option<u64> {
    let mut word = [0u8; 8];
    word.copy_from_slice(&bytes[offset..offset + 8]);
    let value = u64::from_be_bytes(word);
    (value <= MAX_COUNTER).then_some(value)
}

/// Checks a frame in the protocol's order (its size, its shape, its tag, then
/// its message). `sealed` says the session is sealed; this side holds no
/// AEAD, so there every frame is refused: as `context` when it is not
/// sealed, and as `mac` when it is, since nothing here can check its tag.
pub fn open(bytes: &[u8], sid: &str, dir: &str, keys: &[String], sealed_session: bool, max_bytes: usize) -> Result<Opened, Refused> {
    if max_bytes > 0 && bytes.len() > max_bytes {
        return Err(refused("too-large"));
    }
    if bytes.len() < MIN_FRAME_BYTES {
        return Err(refused("malformed"));
    }
    let flags = bytes[3];
    let (pn, seq, ack) = (counter(bytes, 12), counter(bytes, 20), counter(bytes, 28));
    let frag_index = u16::from_be_bytes([bytes[44], bytes[45]]);
    let frag_count = u16::from_be_bytes([bytes[46], bytes[47]]);
    if &bytes[0..2] != b"BJ" || bytes[2] != 1 || flags & !KNOWN_FLAGS != 0 {
        return Err(refused("malformed"));
    }
    let (Some(pn), Some(seq), Some(ack)) = (pn, seq, ack) else {
        return Err(refused("malformed"));
    };
    if (seq > 0) != (flags & FLAG_SEQUENCED != 0) || frag_count < 1 || frag_index >= frag_count {
        return Err(refused("malformed"));
    }
    let sealed = flags & FLAG_SEALED != 0;
    let tag_bytes = if sealed { AEAD_TAG_BYTES } else { MAC_BYTES };
    if bytes.len() < HEADER_BYTES + tag_bytes + 1 {
        return Err(refused("malformed"));
    }
    if sealed != sealed_session {
        // A sealed frame on a session that is not sealed, or the reverse.
        return Err(refused("context"));
    }
    if sealed_session {
        return Err(refused("mac"));
    }
    let head = &bytes[..HEADER_BYTES];
    let payload = &bytes[HEADER_BYTES..bytes.len() - MAC_BYTES];
    let tag = &bytes[bytes.len() - MAC_BYTES..];
    let pre = prefix(sid, dir);
    let key = keys.iter().position(|candidate| crypto::equal(&mac(candidate.as_bytes(), &[&pre, head, payload]), tag));
    let Some(key) = key else {
        return Err(refused("mac"));
    };
    if frag_count != 1 || flags & FLAG_RESET != 0 {
        return Err(refused("context"));
    }
    let Ok(text) = std::str::from_utf8(payload) else {
        return Err(refused("malformed"));
    };
    let Ok(message) = json::parse(text) else {
        return Err(refused("malformed"));
    };
    let Some(op) = message.get("op").and_then(Value::as_str).map(str::to_string) else {
        return Err(refused("malformed"));
    };
    if !message.is_obj() {
        return Err(refused("malformed"));
    }
    if !seq_fits(&op, seq) || is_handshake(&op, seq) != (flags & FLAG_HANDSHAKE != 0) || !frame_fits(&op, seq, sid) {
        return Err(refused("context"));
    }
    Ok(Opened { pn, seq, ack, message, json: text.to_string(), key })
}

// ── The sessions ────────────────────────────────────────────────────────

/// One connection, either kind: what a session reads, writes and half-closes.
enum Conn {
    Tcp(TcpStream),
    Unix(UnixStream),
}

impl Conn {
    fn try_clone(&self) -> std::io::Result<Conn> {
        Ok(match self {
            Conn::Tcp(stream) => Conn::Tcp(stream.try_clone()?),
            Conn::Unix(stream) => Conn::Unix(stream.try_clone()?),
        })
    }

    fn shutdown(&self, how: Shutdown) {
        let _ = match self {
            Conn::Tcp(stream) => stream.shutdown(how),
            Conn::Unix(stream) => stream.shutdown(how),
        };
    }

    fn set_read_timeout(&self, timeout: Option<Duration>) {
        let _ = match self {
            Conn::Tcp(stream) => stream.set_read_timeout(timeout),
            Conn::Unix(stream) => stream.set_read_timeout(timeout),
        };
    }
}

impl Read for Conn {
    fn read(&mut self, buffer: &mut [u8]) -> std::io::Result<usize> {
        match self {
            Conn::Tcp(stream) => stream.read(buffer),
            Conn::Unix(stream) => stream.read(buffer),
        }
    }
}

impl Write for Conn {
    fn write(&mut self, buffer: &[u8]) -> std::io::Result<usize> {
        match self {
            Conn::Tcp(stream) => stream.write(buffer),
            Conn::Unix(stream) => stream.write(buffer),
        }
    }

    fn flush(&mut self) -> std::io::Result<()> {
        match self {
            Conn::Tcp(stream) => stream.flush(),
            Conn::Unix(stream) => stream.flush(),
        }
    }
}

/// What a session's threads share, behind one lock.
struct State {
    out: Conn,
    key: String,
    sid: String,
    pn: u64,
    sent: u64,
    received: u64,
    acked: u64,
    ended: bool,
    draining: bool,
    ack_pending: bool,
    running: Vec<(String, Value)>,
    /// The hello's worker, for an invoke that leaves it out.
    worker: Option<Value>,
}

/// One session.
struct Session {
    state: Mutex<State>,
    ack_delay_ms: Mutex<u64>,
    heartbeat_ms: Mutex<u64>,
}

/// The sessions open, told when the executor drains.
fn sessions() -> std::sync::MutexGuard<'static, Vec<Weak<Session>>> {
    static SESSIONS: OnceLock<Mutex<Vec<Weak<Session>>>> = OnceLock::new();
    lock(SESSIONS.get_or_init(Default::default))
}

/// The hello nonces seen, each until its t leaves the window.
fn remember_nonce(nonce: &str, until_ms: i64, at: i64) -> bool {
    static SEEN: OnceLock<Mutex<HashMap<String, i64>>> = OnceLock::new();
    let mut seen = lock(SEEN.get_or_init(Default::default));
    seen.retain(|_, expires| *expires > at);
    if seen.contains_key(nonce) {
        return false;
    }
    seen.insert(nonce.to_string(), until_ms);
    true
}

/// 16 random bytes from the system, base64url.
fn nonce() -> String {
    let mut bytes = [0u8; 16];
    if std::fs::File::open("/dev/urandom").and_then(|mut source| source.read_exact(&mut bytes)).is_err() {
        eprintln!("cannot read /dev/urandom for a session nonce");
        std::process::exit(1);
    }
    crypto::base64url(&bytes)
}

/// The session ends: with a close carrying this code, or none.
struct Closed(Option<&'static str>);

impl Session {
    /// Sends one message: numbered when sequenced, carrying what was received, behind its length.
    fn send(&self, message: Value, to: Option<&str>) {
        let mut s = lock(&self.state);
        if s.ended {
            return;
        }
        let op = message.s("op").to_string();
        let seq = if unsequenced(&op) {
            0
        } else {
            s.sent += 1;
            s.sent
        };
        let sid = to.map(str::to_string).unwrap_or_else(|| s.sid.clone());
        let Some(frame) = encode(&message.write(), &sid, "e", s.pn, seq, s.received, &s.key) else {
            eprintln!("cannot frame \"{op}\"");
            return;
        };
        s.pn += 1;
        s.acked = s.received;
        let length = (frame.len() as u32).to_be_bytes();
        if s.out.write_all(&[&length[..], &frame].concat()).is_err() {
            s.ended = true;
        }
    }

    /// Refuses a hello whose MAC verified: a close naming `code` in the
    /// welcome's place, at seq 0 with HANDSHAKE, MAC'd with the hello's nonce
    /// under the key that verified it, since TCP carries no close reason. A
    /// hello with no usable nonce gets none. Returns what to fail with.
    fn refuse(&self, code: &str, nonce: &str, supported: bool) -> Closed {
        if is_nonce(nonce) {
            let mut members = vec![("op".to_string(), Value::str("close")), ("code".to_string(), Value::str(code))];
            if supported {
                members.push(("supported".to_string(), Value::Arr(vec![Value::int(1)])));
            }
            members.push(("at".to_string(), Value::int(now())));
            let mut s = lock(&self.state);
            if let Some(frame) = encode(&Value::Obj(members).write(), nonce, "e", s.pn, 0, 0, &s.key) {
                s.pn += 1;
                let length = (frame.len() as u32).to_be_bytes();
                if s.out.write_all(&[&length[..], &frame].concat()).is_err() {
                    s.ended = true;
                }
            }
        }
        Closed(None)
    }

    fn problem(&self, code: &str, detail: &str) {
        let body = Value::obj([
            ("type", Value::str(format!("urn:bun-jobs:error:{code}"))),
            ("title", Value::str(title(code))),
            ("status", Value::int(400)),
            ("code", Value::str(code)),
            ("detail", Value::str(detail)),
        ]);
        self.send(Value::obj([("op", Value::str("problem")), ("problem", body), ("fatal", Value::Bool(false)), ("at", Value::int(now()))]), None);
    }

    /// Tells the worker to send this session's next attempts elsewhere; what runs is still answered.
    fn drain(&self) {
        {
            let mut s = lock(&self.state);
            if s.draining || s.sid.is_empty() {
                return;
            }
            s.draining = true;
        }
        self.send(
            Value::obj([("op", Value::str("close")), ("code", Value::str("DRAINING")), ("drain", Value::Bool(true)), ("at", Value::int(now()))]),
            None,
        );
    }

    /// What was received is acknowledged by the next frame sent, or by a bare ack after the delay.
    fn schedule_ack(self: &Arc<Self>) {
        {
            let mut s = lock(&self.state);
            if s.ack_pending {
                return;
            }
            s.ack_pending = true;
        }
        let session = Arc::clone(self);
        let delay = *lock(&self.ack_delay_ms);
        thread::spawn(move || {
            thread::sleep(Duration::from_millis(delay));
            let behind = {
                let mut s = lock(&session.state);
                s.ack_pending = false;
                s.acked < s.received
            };
            if behind {
                session.send(Value::obj([("op", Value::str("ack"))]), None);
            }
        });
    }

    /// Sends close when there is a session to send it on, then half-closes: what was sent still arrives.
    fn finish_with(&self, code: Option<&str>, reader: Option<&mut Conn>) {
        if let Some(code) = code {
            if !lock(&self.state).sid.is_empty() {
                self.send(Value::obj([("op", Value::str("close")), ("code", Value::str(code)), ("at", Value::int(now()))]), None);
            }
        }
        let out = {
            let mut s = lock(&self.state);
            s.ended = true;
            s.out.try_clone().ok()
        };
        if let Some(out) = out {
            out.shutdown(Shutdown::Write);
            // Read what is left, so closing sends no reset over the frames still on their way.
            let deadline = Instant::now() + Duration::from_secs(1);
            let mut spare = [0u8; 4096];
            let mut owned = out;
            let reading: &mut Conn = match reader {
                Some(reader) => reader,
                None => &mut owned,
            };
            reading.set_read_timeout(Some(Duration::from_millis(100)));
            while Instant::now() < deadline {
                match reading.read(&mut spare) {
                    Ok(0) => break,
                    Ok(_) => {}
                    Err(error) if matches!(error.kind(), std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut) => {}
                    Err(_) => break,
                }
            }
            reading.shutdown(Shutdown::Both);
        }
    }
}

/// An attempt's progress and logs, sent on the session as they happen.
struct SessionWatch {
    session: Arc<Session>,
    job: Value,
    slot: String,
    pseq: Mutex<i64>,
    streamed: AtomicBool,
}

impl Watch for SessionWatch {
    fn started(&self, duplicate: bool) {
        self.streamed.store(true, Ordering::SeqCst);
        let since = Value::obj([("job", Value::str(self.job.s("id"))), ("attempt", Value::int(self.job.n("attempt"))), ("since", Value::int(now()))]);
        lock(&self.session.state).running.push((self.slot.clone(), since));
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
        self.session.send(message, None);
    }

    fn event(&self, kind: &str, value: &Value, at: i64) {
        let job = Value::str(self.job.s("id"));
        let attempt = Value::int(self.job.n("attempt"));
        let message = if kind == "progress" {
            let mut pseq = lock(&self.pseq);
            *pseq += 1;
            Value::obj([
                ("op", Value::str("progress")),
                ("job", job),
                ("attempt", attempt),
                ("pseq", Value::int(*pseq)),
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
        };
        self.session.send(message, None);
    }
}

fn read_exactly(conn: &mut Conn, count: usize) -> Option<Vec<u8>> {
    let mut buffer = vec![0u8; count];
    conn.read_exact(&mut buffer).ok().map(|()| buffer)
}

/// Serves one connection until it ends.
fn serve_session(mut conn: Conn, confidential: bool) {
    let Ok(out) = conn.try_clone() else { return };
    let cfg = config();
    let session = Arc::new(Session {
        state: Mutex::new(State {
            out,
            key: cfg.secrets[0].clone(),
            sid: String::new(),
            pn: 0,
            sent: 0,
            received: 0,
            acked: 0,
            ended: false,
            draining: false,
            ack_pending: false,
            running: Vec::new(),
            worker: None,
        }),
        ack_delay_ms: Mutex::new(ACK_DELAY_MS),
        heartbeat_ms: Mutex::new(cfg.heartbeat_ms),
    });
    let result = run_session(&session, &mut conn, confidential);
    if let Err(Closed(code)) = result {
        session.finish_with(code, Some(&mut conn));
    } else {
        lock(&session.state).ended = true;
        conn.shutdown(Shutdown::Both);
    }
}

fn run_session(session: &Arc<Session>, conn: &mut Conn, confidential: bool) -> Result<(), Closed> {
    if lock(&session.state).out.write_all(PREFACE).is_err() {
        return Ok(());
    }
    if read_exactly(conn, PREFACE.len()).as_deref() != Some(PREFACE) {
        return Err(Closed(None));
    }
    let mut peer_pn: Option<u64> = None;
    let mut heartbeat: Option<Arc<AtomicBool>> = None;
    let outcome = loop {
        let Some(length) = read_exactly(conn, 4) else { break Ok(()) };
        let size = u32::from_be_bytes([length[0], length[1], length[2], length[3]]) as usize;
        // The protocol closes the connection: no frame can say why.
        if !(MIN_LENGTH..=max_frame_bytes()).contains(&size) {
            break Err(Closed(None));
        }
        let Some(bytes) = read_exactly(conn, size) else { break Ok(()) };
        let step = if heartbeat.is_none() {
            handshake(session, &bytes, confidential).map(|pn| {
                peer_pn = Some(pn);
                heartbeat = Some(start_heartbeat(session));
            })
        } else {
            frame(session, &bytes, &mut peer_pn)
        };
        if let Err(closed) = step {
            break Err(closed);
        }
    };
    if let Some(stop) = heartbeat {
        stop.store(true, Ordering::SeqCst);
    }
    outcome
}

fn start_heartbeat(session: &Arc<Session>) -> Arc<AtomicBool> {
    let stop = Arc::new(AtomicBool::new(false));
    let (beat, stopped) = (Arc::downgrade(session), Arc::clone(&stop));
    let every = Duration::from_millis(*lock(&session.heartbeat_ms));
    thread::spawn(move || loop {
        thread::sleep(every);
        if stopped.load(Ordering::SeqCst) {
            return;
        }
        let Some(session) = beat.upgrade() else { return };
        let running = Value::Arr(lock(&session.state).running.iter().map(|(_, entry)| entry.clone()).collect());
        session.send(Value::obj([("op", Value::str("heartbeat")), ("running", running), ("capacity", capacity()), ("at", Value::int(now()))]), None);
    });
    stop
}

/// Answers a valid hello with welcome; any other is refused by closing, as TCP carries no reason.
fn handshake(session: &Arc<Session>, bytes: &[u8], confidential: bool) -> Result<u64, Closed> {
    let cfg = config();
    // SIGNATURE_INVALID, or not a frame at all.
    let opened = open(bytes, "-", "g", &cfg.secrets, false, max_frame_bytes()).map_err(|_| Closed(None))?;
    // It verified: from here on, a refusal is signed with the key that did.
    lock(&session.state).key = cfg.secrets[opened.key].clone();
    let hello = &opened.message;
    let at = now();
    let nonce_of = hello.s("nonce").to_string();
    if hello.s("op") != "hello" || hello.s("role") != "gateway" || !is_nonce(&nonce_of) {
        return Err(session.refuse("VALIDATION", &nonce_of, false));
    }
    let Some(t) = hello.get("t").and_then(Value::safe_int) else { return Err(session.refuse("SIGNATURE_TIMESTAMP", &nonce_of, false)) };
    if t < 0 || (at - t * 1000).abs() > WINDOW_MS {
        return Err(session.refuse("SIGNATURE_TIMESTAMP", &nonce_of, false));
    }
    if !remember_nonce(&nonce_of, t * 1000 + WINDOW_MS + 1, at) {
        return Err(session.refuse("REPLAYED", &nonce_of, false));
    }
    let speaks = hello.get("protocols").and_then(Value::as_arr).is_some_and(|list| list.iter().any(|entry| entry.safe_int() == Some(1)));
    if !speaks {
        return Err(session.refuse("UNSUPPORTED_PROTOCOL", &nonce_of, true));
    }
    // It cannot seal: a session that asks, or that nothing else would hide, does not open.
    if matches!(hello.get("seal"), Some(Value::Bool(true))) || !confidential {
        return Err(Closed(None));
    }
    let want = hello.get("want").cloned().unwrap_or(Value::Obj(Vec::new()));
    let asked = want.get("heartbeatMs").and_then(Value::safe_int).or_else(|| want.get("keepaliveMs").and_then(Value::safe_int));
    let mut heartbeat_ms = cfg.heartbeat_ms;
    if let Some(asked) = asked.filter(|ms| *ms >= 1) {
        heartbeat_ms = heartbeat_ms.max(asked as u64);
    }
    *lock(&session.heartbeat_ms) = heartbeat_ms;
    if let Some(delay) = want.get("ackDelayMs").and_then(Value::safe_int).filter(|ms| *ms >= 0) {
        *lock(&session.ack_delay_ms) = (delay as u64).min(MAX_ACK_DELAY_MS);
    }
    let own = nonce();
    let features = ["cancel", "health", "canary", "replay-protection", "idempotency", "fencing", "attempt-status", "session"];
    let mut timing = Vec::new();
    if let Some(keepalive) = want.get("keepaliveMs").and_then(Value::safe_int).filter(|ms| *ms >= 1) {
        timing.push(("keepaliveMs".to_string(), Value::int(keepalive)));
    }
    timing.push(("heartbeatMs".to_string(), Value::int(heartbeat_ms as i64)));
    let stamp = now();
    let names: Vec<Value> = HANDLERS.iter().map(|(name, _)| Value::str(*name)).collect();
    let welcome = Value::obj([
        ("op", Value::str("welcome")),
        ("v", Value::int(1)),
        ("protocol", Value::int(1)),
        ("role", Value::str("executor")),
        ("nonce", Value::str(&own)),
        ("name", Value::str(&cfg.name)),
        ("runtime", Value::str(format!("rust/{}", env!("EXECUTOR_RUSTC_VERSION")))),
        ("sdk", Value::str(SDK)),
        ("names", Value::Arr(names)),
        ("maxBatch", Value::int(cfg.max_batch as i64)),
        ("maxDurationMs", Value::int(cfg.max_duration_ms)),
        ("maxMessageBytes", Value::int(cfg.max_body_bytes as i64)),
        ("features", Value::Obj(features.iter().map(|f| (f.to_string(), Value::str("v1"))).collect())),
        ("timing", Value::Obj(timing)),
        ("capacity", capacity()),
        ("resumed", Value::Null),
        ("now", Value::int(stamp)),
        ("at", Value::int(stamp)),
    ]);
    session.send(welcome, Some(&nonce_of));
    {
        let mut s = lock(&session.state);
        s.sid = format!("{nonce_of}.{own}");
        s.worker = hello.get("worker").filter(|worker| worker.is_obj()).cloned();
    }
    sessions().push(Arc::downgrade(session));
    if global().draining {
        session.drain();
    }
    Ok(opened.pn)
}

/// One frame of the session, after the handshake.
fn frame(session: &Arc<Session>, bytes: &[u8], peer_pn: &mut Option<u64>) -> Result<(), Closed> {
    let (sid, key) = {
        let s = lock(&session.state);
        (s.sid.clone(), s.key.clone())
    };
    let opened = open(bytes, &sid, "g", &[key], false, max_frame_bytes())
        .map_err(|refusal| Closed(Some(if refusal.reason == "mac" { "SIGNATURE_INVALID" } else { "VALIDATION" })))?;
    // Sent again by someone else: a stream never reorders.
    if peer_pn.is_some_and(|last| opened.pn <= last) {
        return Err(Closed(Some("VALIDATION")));
    }
    *peer_pn = Some(opened.pn);
    {
        let mut s = lock(&session.state);
        // An acknowledgement of a frame never sent.
        if opened.ack > s.sent {
            return Err(Closed(Some("VALIDATION")));
        }
        if opened.seq != 0 {
            if opened.seq <= s.received {
                return Ok(()); // A duplicate.
            }
            if opened.seq != s.received + 1 {
                return Err(Closed(Some("SEQUENCE_GAP")));
            }
            s.received = opened.seq;
        }
    }
    if opened.seq != 0 {
        session.schedule_ack();
    }
    dispatch(session, opened.message)
}

fn dispatch(session: &Arc<Session>, received: Value) -> Result<(), Closed> {
    let op = received.s("op").to_string();
    let mut message = received;
    if matches!(op.as_str(), "invoke" | "cancel" | "status") {
        // A session's messages carry no envelope version, and an invoke may leave its worker to the hello.
        message.set("v", Value::int(1));
        if !message.has("id") {
            message.set("id", Value::str("session"));
        }
        if op == "invoke" && !message.has("worker") {
            if let Some(worker) = lock(&session.state).worker.clone() {
                message.set("worker", worker);
            }
        }
        if !validate(&message).is_empty() {
            session.problem("VALIDATION", "The message does not match its op's schema");
            return Ok(());
        }
    }
    let jobs = || message.get("jobs").and_then(Value::as_arr).cloned().unwrap_or_default();
    match op.as_str() {
        "invoke" => invoke(session, &message),
        "cancel" => {
            cancel_jobs(&jobs(), message.get("reason").and_then(Value::as_str));
        }
        "status" => {
            let answers = jobs().iter().map(status_of).collect();
            session.send(Value::obj([("op", Value::str("status-result")), ("jobs", Value::Arr(answers)), ("at", Value::int(now()))]), None);
        }
        "ping" => session.send(
            Value::obj([("op", Value::str("pong")), ("id", message.get("id").cloned().unwrap_or(Value::Null)), ("capacity", capacity()), ("at", Value::int(now()))]),
            None,
        ),
        "health" => {
            let current = capacity();
            let accepting = matches!(current.get("accepting"), Some(Value::Bool(true))) && !lock(&session.state).draining;
            session.send(
                Value::obj([
                    ("op", Value::str("health-result")),
                    ("id", message.get("id").cloned().unwrap_or(Value::Null)),
                    ("ok", Value::Bool(accepting)),
                    ("capacity", current),
                    ("checks", Value::Arr(Vec::new())),
                    ("at", Value::int(now())),
                ]),
                None,
            );
        }
        "close" => return Err(Closed(None)),
        "ack" | "problem" => {}
        _ => session.problem("UNSUPPORTED_OP", &format!("An executor does not take \"{op}\"")),
    }
    Ok(())
}

fn invoke(session: &Arc<Session>, envelope: &Value) {
    let mut seen = Vec::new();
    let jobs = envelope.get("jobs").and_then(Value::as_arr).cloned().unwrap_or_default();
    for (index, job) in jobs.into_iter().enumerate() {
        let id = job.s("id").to_string();
        if seen.contains(&id) {
            continue;
        }
        seen.push(id.clone());
        let refusing = lock(&session.state).draining || global().draining;
        if refusing || index >= config().max_batch {
            let mut answer = rejected(&job, if refusing { "DRAINING" } else { "BUSY" }, Some(0));
            answer.set("at", Value::int(now()));
            session.send(answer, None);
            continue;
        }
        let (session, envelope) = (Arc::clone(session), envelope.clone());
        thread::spawn(move || {
            let slot = format!("{}#{}", id, job.n("attempt"));
            let watch = Arc::new(SessionWatch { session: Arc::clone(&session), job: job.clone(), slot: slot.clone(), pseq: Mutex::new(0), streamed: AtomicBool::new(false) });
            let shared: Arc<dyn Watch> = watch.clone();
            let mut outcome = run_job(&envelope, &job, Some(shared));
            lock(&session.state).running.retain(|(entry, _)| entry != &slot);
            // Lines already sent as frames are not sent twice.
            if watch.streamed.load(Ordering::SeqCst) {
                outcome.remove("logs");
            }
            outcome.set("at", Value::int(now()));
            session.send(outcome, None);
        });
    }
}

// ── The server ──────────────────────────────────────────────────────────

fn loopback(stream: &TcpStream) -> bool {
    stream.peer_addr().map(|address| match address.ip() {
        std::net::IpAddr::V4(ip) => ip.is_loopback(),
        std::net::IpAddr::V6(ip) => ip.is_loopback() || ip.to_ipv4_mapped().is_some_and(|v4| v4.is_loopback()),
    })
    .unwrap_or(false)
}

/// Drains on SIGTERM: close DRAINING to each session, the running attempts answered, then each session ended; exits 0.
pub fn drain() -> ! {
    let cfg = config();
    global().draining = true;
    let open: Vec<Arc<Session>> = sessions().iter().filter_map(Weak::upgrade).collect();
    for session in &open {
        session.drain();
    }
    let deadline = Instant::now() + Duration::from_millis(cfg.drain_grace_ms);
    while global().in_flight > 0 && Instant::now() < deadline {
        thread::sleep(Duration::from_millis(10));
    }
    // The outcomes are sent from their attempts' threads: a moment to write them.
    thread::sleep(Duration::from_millis(100));
    let ending: Vec<_> = open
        .into_iter()
        .map(|session| thread::spawn(move || session.finish_with(Some("DRAINING"), None)))
        .collect();
    let until = Instant::now() + Duration::from_secs(2);
    for end in ending {
        while !end.is_finished() && Instant::now() < until {
            thread::sleep(Duration::from_millis(10));
        }
    }
    if let Some(path) = UNIX_PATH.get() {
        let _ = std::fs::remove_file(path);
    }
    std::process::exit(0);
}

/// The Unix socket's path, removed on the way out.
static UNIX_PATH: OnceLock<String> = OnceLock::new();

/// Serves the tcp binding until SIGTERM.
pub fn serve(term: &'static AtomicBool) -> ! {
    let cfg = config();
    if !std::env::var("EXECUTOR_TLS_CERT").unwrap_or_default().is_empty() || !std::env::var("EXECUTOR_TLS_KEY").unwrap_or_default().is_empty() {
        eprintln!("EXECUTOR_TLS_CERT: this executor serves no TLS (its standard library has none); use a Unix socket, or loopback");
        std::process::exit(2);
    }
    thread::spawn(move || loop {
        if term.load(Ordering::SeqCst) {
            drain();
        }
        thread::sleep(Duration::from_millis(50));
    });
    let unix = std::env::var("EXECUTOR_UNIX").unwrap_or_default();
    if !unix.is_empty() {
        let listener = UnixListener::bind(&unix).unwrap_or_else(|error| {
            eprintln!("Cannot listen on {unix}: {error}");
            std::process::exit(1);
        });
        let _ = UNIX_PATH.set(unix.clone());
        report(Value::obj([("listening", Value::str(format!("unix://{unix}"))), ("pid", Value::int(std::process::id() as i64))]));
        for stream in listener.incoming().flatten() {
            thread::spawn(move || serve_session(Conn::Unix(stream), true));
        }
        std::process::exit(0);
    }
    let listener = TcpListener::bind((cfg.host.as_str(), cfg.port)).unwrap_or_else(|error| {
        eprintln!("Cannot listen on {}:{}: {error}", cfg.host, cfg.port);
        std::process::exit(1);
    });
    let port = listener.local_addr().map(|a| a.port()).unwrap_or(0);
    let host = if cfg.host.contains(':') { format!("[{}]", cfg.host) } else { cfg.host.clone() };
    report(Value::obj([("listening", Value::str(format!("tcp://{host}:{port}"))), ("pid", Value::int(std::process::id() as i64))]));
    for stream in listener.incoming().flatten() {
        let confidential = loopback(&stream);
        // Small frames go out at once.
        let _ = stream.set_nodelay(true);
        thread::spawn(move || serve_session(Conn::Tcp(stream), confidential));
    }
    std::process::exit(0);
}

/// What the self-test's binary inputs give: frames built, frames opened, sealed keys.
pub fn self_test(input: &Value) -> Vec<(String, Value)> {
    let list = |key: &str| input.get(key).and_then(Value::as_arr).cloned().unwrap_or_default();
    let int = |v: &Value, key: &str| v.get(key).and_then(Value::safe_int).unwrap_or(0) as u64;
    let built = list("binary")
        .iter()
        .map(|v| Value::str(encode(v.s("json"), v.s("sid"), v.s("dir"), int(v, "pn"), int(v, "seq"), int(v, "ack"), v.s("secret")).map(|f| crypto::hex(&f)).unwrap_or_default()))
        .collect();
    let opened = list("binaryOpen")
        .iter()
        .map(|v| {
            let bytes = crypto::unhex(v.s("frameHex")).unwrap_or_default();
            Value::str(match open(&bytes, v.s("sid"), v.s("dir"), &[v.s("secret").to_string()], matches!(v.get("sealed"), Some(Value::Bool(true))), 0) {
                Ok(frame) => format!("OK {}", frame.json),
                Err(refusal) => refusal.reason.to_string(),
            })
        })
        .collect();
    let keys = list("sealKeys")
        .iter()
        .map(|v| match session_keys(v.s("secret"), v.s("sid")) {
            Some((g, e)) => Value::obj([("g", Value::str(crypto::hex(&g))), ("e", Value::str(crypto::hex(&e)))]),
            None => Value::Null,
        })
        .collect();
    vec![("binary".into(), Value::Arr(built)), ("binaryOpen".into(), Value::Arr(opened)), ("sealKeys".into(), Value::Arr(keys))]
}
