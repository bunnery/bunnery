// The tcp binding: one session per connection, in binary frames, over plain
// TCP on loopback or a Unix socket (EXECUTOR_UNIX). The standard library
// has neither TLS nor AES-GCM, so this executor does not seal: it refuses a
// session that asks for sealing, and a plain session from another host,
// which nothing would hide. A dropped session is not resumed: the worker
// asks `status` on its next. HKDF is here only for the self-test's sealed
// session keys.
//
// main.cpp includes this after the store, the attempts and validation,
// which it uses.
#pragma once

#include <sys/un.h>

namespace tcp {

/// What each side sends first on a connection.
constexpr string_view PREFACE = "BJRP/1\r\n";
constexpr std::size_t HEADER_BYTES = 48;
constexpr std::size_t MAC_BYTES = 32;
constexpr std::size_t AEAD_TAG_BYTES = 16;
constexpr unsigned FLAG_SEQUENCED = 0x01;
constexpr unsigned FLAG_SEALED = 0x02;
constexpr unsigned FLAG_HANDSHAKE = 0x04;
constexpr unsigned FLAG_RESET = 0x08;
constexpr unsigned KNOWN_FLAGS = 0x0f;
/// A header, a byte of payload and the shorter tag.
constexpr std::size_t MIN_FRAME_BYTES = HEADER_BYTES + 1 + AEAD_TAG_BYTES;
/// The smallest length a connection may announce.
constexpr std::size_t MIN_LENGTH = 64;
constexpr int64_t ACK_DELAY_MS = 50;
constexpr int64_t MAX_ACK_DELAY_MS = 1000;
constexpr std::uint64_t MAX_COUNTER = 9007199254740991ULL;

/// Why a frame was refused: too-large, malformed, mac or context.
struct Refused {
  const char* reason;
};

/// The session ends, with the code its close carries (none: no close).
struct Closed {
  std::optional<string> code;
};

/// A frame that passed every check.
struct Opened {
  std::uint64_t pn = 0;
  std::uint64_t seq = 0;
  std::uint64_t ack = 0;
  Value message;
  string json;
  std::size_t key = 0;
};

inline std::size_t max_frame_bytes() {
  return static_cast<std::size_t>(config().max_body_bytes) + HEADER_BYTES + MAC_BYTES;
}

inline bool unsequenced(const string& op) { return op == "hello" || op == "welcome" || op == "ack"; }

inline bool is_nonce(string_view text) {
  if (text.size() != 22) return false;
  for (const char c : text)
    if (!(std::isalnum(static_cast<unsigned char>(c)) || c == '_' || c == '-')) return false;
  return true;
}

/// A hello is MAC'd with "-", a welcome with a nonce, nothing else with "-".
inline bool sid_fits(const string& op, const string& sid) {
  if (op == "hello") return sid == "-";
  if (op == "welcome") return is_nonce(sid);
  return sid != "-";
}

/// A refusal: a close at seq 0, sent in the welcome's place for a hello that verified, MAC'd with its nonce.
inline bool is_refusal(const string& op, std::uint64_t seq) { return op == "close" && seq == 0; }

/// seq is 0 exactly for hello, welcome, ack and a refusal.
inline bool seq_fits(const string& op, std::uint64_t seq) { return (seq == 0) == (unsequenced(op) || is_refusal(op, seq)); }

/// HANDSHAKE is set on hello, welcome and a refusal.
inline bool is_handshake(const string& op, std::uint64_t seq) {
  return op == "hello" || op == "welcome" || is_refusal(op, seq);
}

/// sid_fits, and a refusal is MAC'd with a nonce alone.
inline bool frame_fits(const string& op, std::uint64_t seq, const string& sid) {
  return is_refusal(op, seq) ? is_nonce(sid) : sid_fits(op, sid);
}

inline string prefix(const string& sid, const string& dir) { return "BJ1b\n" + sid + "\n" + dir + "\n"; }

inline string bytes_of(const crypto::Digest& digest) {
  return string(reinterpret_cast<const char*>(digest.data()), digest.size());
}

inline string b64url(string_view bytes) {
  static constexpr char alphabet[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  string out;
  unsigned buffer = 0;
  int bits = 0;
  for (const char c : bytes) {
    buffer = (buffer << 8) | static_cast<unsigned char>(c);
    bits += 8;
    while (bits >= 6) {
      bits -= 6;
      out.push_back(alphabet[(buffer >> bits) & 0x3f]);
    }
  }
  if (bits > 0) out.push_back(alphabet[(buffer << (6 - bits)) & 0x3f]);
  return out;
}

inline string from_b64url(string_view text) {
  string out;
  unsigned buffer = 0;
  int bits = 0;
  for (const char c : text) {
    int value = -1;
    if (c >= 'A' && c <= 'Z') value = c - 'A';
    else if (c >= 'a' && c <= 'z') value = c - 'a' + 26;
    else if (c >= '0' && c <= '9') value = c - '0' + 52;
    else if (c == '-') value = 62;
    else if (c == '_') value = 63;
    if (value < 0) continue;
    buffer = (buffer << 6) | static_cast<unsigned>(value);
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out.push_back(static_cast<char>((buffer >> bits) & 0xff));
    }
  }
  return out;
}

/// HKDF-SHA256 (RFC 5869) for 32 bytes: one HMAC to extract, one to expand.
inline string hkdf32(const string& ikm, const string& salt, const string& info) {
  const string prk = bytes_of(crypto::hmac_sha256(salt, ikm));
  return bytes_of(crypto::hmac_sha256(prk, info + string(1, '\x01')));
}

/// A sealed session's two direction keys, over its two nonces: (g, e).
inline std::optional<std::pair<string, string>> session_keys(const string& key, const string& sid) {
  const auto dot = sid.find('.');
  if (dot == string::npos) return std::nullopt;
  const string gateway = sid.substr(0, dot), executor = sid.substr(dot + 1);
  if (!is_nonce(gateway) || !is_nonce(executor)) return std::nullopt;
  const string salt = from_b64url(gateway) + from_b64url(executor);
  return std::make_pair(hkdf32(key, salt, "bun-jobs/1 aead g"), hkdf32(key, salt, "bun-jobs/1 aead e"));
}

inline void put_u64(string& out, std::uint64_t value) {
  for (int shift = 56; shift >= 0; shift -= 8) out.push_back(static_cast<char>((value >> shift) & 0xff));
}

inline std::uint64_t get_u64(string_view bytes, std::size_t offset) {
  std::uint64_t value = 0;
  for (std::size_t i = 0; i < 8; ++i) value = (value << 8) | static_cast<unsigned char>(bytes[offset + i]);
  return value;
}

/// One binary frame around a message's JSON, MAC'd with key: the flags follow its op and seq.
inline std::optional<string> encode(const string& json_text, const string& sid, const string& dir, std::uint64_t pn,
                                    std::uint64_t seq, std::uint64_t ack, const string& key) {
  Value message;
  try {
    message = json::parse(json_text);
  } catch (const std::exception&) {
    return std::nullopt;
  }
  const Value* op_value = message.get("op");
  if (!message.is_obj() || !op_value || !op_value->is_str()) return std::nullopt;
  const string op = op_value->text;
  if (!seq_fits(op, seq) || !frame_fits(op, seq, sid)) return std::nullopt;
  unsigned flags = 0;
  if (seq > 0) flags |= FLAG_SEQUENCED;
  if (is_handshake(op, seq)) flags |= FLAG_HANDSHAKE;
  string head = "BJ";
  head.push_back('\x01');
  head.push_back(static_cast<char>(flags));
  head.append(8, '\0');
  put_u64(head, pn);
  put_u64(head, seq);
  put_u64(head, ack);
  head.append(10, '\0');
  head.push_back('\0');
  head.push_back('\x01');
  return head + json_text + bytes_of(crypto::hmac_sha256(key, prefix(sid, dir) + head + json_text));
}

/// Checks a frame in the protocol's order (its size, its shape, its tag, then
/// its message). sealed_session says the session is sealed; this side holds
/// no AEAD, so there every frame is refused: as context when it is not
/// sealed, and as mac when it is, since nothing here can check its tag.
inline Opened open(const string& bytes, const string& sid, const string& dir, const std::vector<string>& keys,
                   bool sealed_session, std::size_t max_bytes) {
  if (max_bytes > 0 && bytes.size() > max_bytes) throw Refused{"too-large"};
  if (bytes.size() < MIN_FRAME_BYTES) throw Refused{"malformed"};
  const unsigned flags = static_cast<unsigned char>(bytes[3]);
  const std::uint64_t pn = get_u64(bytes, 12), seq = get_u64(bytes, 20), ack = get_u64(bytes, 28);
  const unsigned frag_index = static_cast<unsigned>(static_cast<unsigned char>(bytes[44]) << 8 | static_cast<unsigned char>(bytes[45]));
  const unsigned frag_count = static_cast<unsigned>(static_cast<unsigned char>(bytes[46]) << 8 | static_cast<unsigned char>(bytes[47]));
  if (bytes.compare(0, 2, "BJ") != 0 || bytes[2] != '\x01' || (flags & ~KNOWN_FLAGS) != 0) throw Refused{"malformed"};
  if (pn > MAX_COUNTER || seq > MAX_COUNTER || ack > MAX_COUNTER) throw Refused{"malformed"};
  if ((seq > 0) != ((flags & FLAG_SEQUENCED) != 0) || frag_count < 1 || frag_index >= frag_count) throw Refused{"malformed"};
  const bool sealed = (flags & FLAG_SEALED) != 0;
  const std::size_t tag_bytes = sealed ? AEAD_TAG_BYTES : MAC_BYTES;
  if (bytes.size() < HEADER_BYTES + tag_bytes + 1) throw Refused{"malformed"};
  // A sealed frame on a session that is not sealed, or the reverse.
  if (sealed != sealed_session) throw Refused{"context"};
  if (sealed_session) throw Refused{"mac"};
  const string head = bytes.substr(0, HEADER_BYTES);
  const string payload = bytes.substr(HEADER_BYTES, bytes.size() - HEADER_BYTES - MAC_BYTES);
  const string tag = bytes.substr(bytes.size() - MAC_BYTES);
  const string signed_part = prefix(sid, dir) + head + payload;
  std::optional<std::size_t> found;
  for (std::size_t i = 0; i < keys.size() && !found; ++i) {
    const crypto::Digest expected = crypto::hmac_sha256(keys[i], signed_part);
    if (crypto::equal(expected.data(), reinterpret_cast<const std::uint8_t*>(tag.data()), MAC_BYTES)) found = i;
  }
  if (!found) throw Refused{"mac"};
  if (frag_count != 1 || (flags & FLAG_RESET) != 0) throw Refused{"context"};
  if (!json::valid_utf8(payload)) throw Refused{"malformed"};
  Value message;
  try {
    message = json::parse(payload);
  } catch (const std::exception&) {
    throw Refused{"malformed"};
  }
  const Value* op_value = message.get("op");
  if (!message.is_obj() || !op_value || !op_value->is_str()) throw Refused{"malformed"};
  const string op = op_value->text;
  if (!seq_fits(op, seq) || is_handshake(op, seq) != ((flags & FLAG_HANDSHAKE) != 0) || !frame_fits(op, seq, sid))
    throw Refused{"context"};
  return Opened{pn, seq, ack, std::move(message), payload, *found};
}

// ── The sessions ────────────────────────────────────────────────────────

/// 16 random bytes from the system, base64url.
inline string nonce() {
  string bytes(16, '\0');
  std::FILE* source = std::fopen("/dev/urandom", "rb");
  if (!source || std::fread(bytes.data(), 1, bytes.size(), source) != bytes.size()) {
    std::fprintf(stderr, "cannot read /dev/urandom for a session nonce\n");
    std::_Exit(1);
  }
  std::fclose(source);
  return b64url(bytes);
}

/// The hello nonces seen, each until its t leaves the window.
inline bool remember_nonce(const string& value, int64_t until_ms, int64_t at) {
  static std::mutex mutex;
  static std::unordered_map<string, int64_t> seen_nonces;
  std::lock_guard lock(mutex);
  for (auto it = seen_nonces.begin(); it != seen_nonces.end();) it = it->second <= at ? seen_nonces.erase(it) : std::next(it);
  return seen_nonces.emplace(value, until_ms).second;
}

/// One connection. Its reader thread owns the socket and closes it.
struct Session : std::enable_shared_from_this<Session> {
  int fd;
  std::mutex mutex;
  string key;
  string sid;
  std::uint64_t pn = 0, sent = 0, received = 0, acked = 0;
  bool ended = false;
  bool draining_session = false;
  bool ack_pending = false;
  std::vector<std::pair<string, Value>> running;
  std::optional<Value> worker;
  int64_t heartbeat_ms = config().heartbeat_ms;
  int64_t ack_delay_ms = ACK_DELAY_MS;
  std::atomic<bool> closed{false};

  explicit Session(int socket) : fd(socket), key(config().secrets[0]) {}

  bool write_all(string_view data) {
    std::size_t done = 0;
    while (done < data.size()) {
      const ssize_t n = ::send(fd, data.data() + done, data.size() - done, MSG_NOSIGNAL);
      if (n <= 0) return false;
      done += static_cast<std::size_t>(n);
    }
    return true;
  }

  /// Sends one message: numbered when sequenced, carrying what was received, behind its length.
  void send(const Value& message, const string* to = nullptr) {
    std::lock_guard lock(mutex);
    if (ended) return;
    const string op = message.s("op");
    const std::uint64_t seq = unsequenced(op) ? 0 : ++sent;
    const auto frame = encode(message.write(), to ? *to : sid, "e", pn, seq, received, key);
    if (!frame) {
      std::fprintf(stderr, "cannot frame \"%s\"\n", op.c_str());
      return;
    }
    ++pn;
    acked = received;
    const auto length = static_cast<std::uint32_t>(frame->size());
    string out;
    for (int shift = 24; shift >= 0; shift -= 8) out.push_back(static_cast<char>((length >> shift) & 0xff));
    if (!write_all(out + *frame)) ended = true;
  }

  /// Refuses a hello whose MAC verified: a close naming `code` in the welcome's place, at seq 0 with HANDSHAKE,
  /// MAC'd with the hello's nonce under the key that verified it, since TCP carries no close reason. A hello with
  /// no usable nonce gets none. Answers what to throw.
  Closed refuse(const string& code, const string& hello_nonce, bool supported = false) {
    if (is_nonce(hello_nonce)) {
      Value close = Value::obj({{"op", Value::str("close")}, {"code", Value::str(code)}});
      if (supported) close.set("supported", Value::arr({Value::integer(1)}));
      close.set("at", Value::integer(now()));
      std::lock_guard lock(mutex);
      if (const auto frame = encode(close.write(), hello_nonce, "e", pn, 0, 0, key)) {
        ++pn;
        const auto length = static_cast<std::uint32_t>(frame->size());
        string out;
        for (int shift = 24; shift >= 0; shift -= 8) out.push_back(static_cast<char>((length >> shift) & 0xff));
        if (!write_all(out + *frame)) ended = true;
      }
    }
    return Closed{};
  }

  void problem(const string& code, const string& detail) {
    send(Value::obj({{"op", Value::str("problem")},
                     {"problem", Value::obj({{"type", Value::str("urn:bun-jobs:error:" + code)},
                                             {"title", Value::str(title(code))},
                                             {"status", Value::integer(400)},
                                             {"code", Value::str(code)},
                                             {"detail", Value::str(detail)}})},
                     {"fatal", Value::boolean(false)},
                     {"at", Value::integer(now())}}));
  }

  /// Tells the worker to send this session's next attempts elsewhere; what runs is still answered.
  void drain() {
    {
      std::lock_guard lock(mutex);
      if (draining_session || sid.empty()) return;
      draining_session = true;
    }
    send(Value::obj({{"op", Value::str("close")}, {"code", Value::str("DRAINING")}, {"drain", Value::boolean(true)},
                     {"at", Value::integer(now())}}));
  }

  /// Sends close (once there is a session to send it on) and half-closes: what was sent still arrives.
  void end(const std::optional<string>& code) {
    bool has_sid = false;
    {
      std::lock_guard lock(mutex);
      has_sid = !sid.empty();
    }
    if (code && has_sid)
      send(Value::obj({{"op", Value::str("close")}, {"code", Value::str(*code)}, {"at", Value::integer(now())}}));
    {
      std::lock_guard lock(mutex);
      ended = true;
    }
    ::shutdown(fd, SHUT_WR);
  }

  /// What was received is acknowledged by the next frame sent, or by a bare ack after the delay.
  void schedule_ack() {
    {
      std::lock_guard lock(mutex);
      if (ack_pending) return;
      ack_pending = true;
    }
    std::thread([self = shared_from_this()] {
      std::this_thread::sleep_for(std::chrono::milliseconds(self->ack_delay_ms));
      bool behind = false;
      {
        std::lock_guard lock(self->mutex);
        self->ack_pending = false;
        behind = self->acked < self->received;
      }
      if (behind) self->send(Value::obj({{"op", Value::str("ack")}}));
    }).detach();
  }
};

/// The sessions open, told when the executor drains.
inline std::mutex sessions_mutex;
inline std::vector<std::weak_ptr<Session>> sessions;

/// An attempt's progress and logs, sent on the session as they happen.
struct SessionWatch : Watch {
  std::shared_ptr<Session> session;
  Value job;
  string slot;
  std::atomic<int64_t> pseq{0};
  std::atomic<bool> streamed{false};

  SessionWatch(std::shared_ptr<Session> s, Value j, string k) : session(std::move(s)), job(std::move(j)), slot(std::move(k)) {}

  void started(bool duplicate) override {
    streamed = true;
    {
      std::lock_guard lock(session->mutex);
      session->running.emplace_back(slot, Value::obj({{"job", Value::str(job.s("id"))},
                                                      {"attempt", Value::integer(job.n("attempt"))},
                                                      {"since", Value::integer(now())}}));
    }
    Value message = Value::obj({{"op", Value::str("accepted")},
                                {"job", Value::str(job.s("id"))},
                                {"attempt", Value::integer(job.n("attempt"))},
                                {"fence", Value::str(job.s("fence"))}});
    if (duplicate) message.set("duplicate", Value::boolean(true));
    message.set("at", Value::integer(now()));
    session->send(message);
  }

  void event(const string& kind, const Value& value, int64_t at) override {
    if (kind == "progress") {
      session->send(Value::obj({{"op", Value::str("progress")},
                                {"job", Value::str(job.s("id"))},
                                {"attempt", Value::integer(job.n("attempt"))},
                                {"pseq", Value::integer(++pseq)},
                                {"progress", value},
                                {"at", Value::integer(at)}}));
    } else {
      session->send(Value::obj({{"op", Value::str("log")},
                                {"job", Value::str(job.s("id"))},
                                {"attempt", Value::integer(job.n("attempt"))},
                                {"level", Value::str("info")},
                                {"message", value},
                                {"at", Value::integer(at)}}));
    }
  }
};

inline std::optional<string> read_exactly(int fd, std::size_t count) {
  string buffer(count, '\0');
  std::size_t done = 0;
  while (done < count) {
    const ssize_t n = ::recv(fd, buffer.data() + done, count - done, 0);
    if (n <= 0) return std::nullopt;
    done += static_cast<std::size_t>(n);
  }
  return buffer;
}

inline void invoke(const std::shared_ptr<Session>& session, const Value& envelope) {
  std::set<string> seen_ids;
  const Value* jobs = envelope.get("jobs");
  if (!jobs) return;
  std::size_t index = 0;
  for (const Value& job : jobs->items) {
    const std::size_t position = index++;
    const string id = job.s("id");
    if (!seen_ids.insert(id).second) continue;
    bool refusing = false;
    {
      std::lock_guard lock(session->mutex);
      refusing = session->draining_session;
    }
    {
      std::lock_guard lock(global_mutex);
      refusing = refusing || draining;
    }
    if (refusing || position >= static_cast<std::size_t>(config().max_batch)) {
      Value answer = rejected(job, refusing ? "DRAINING" : "BUSY", 0);
      answer.set("at", Value::integer(now()));
      session->send(answer);
      continue;
    }
    std::thread([session, envelope, job, id] {
      const string slot = id + "#" + std::to_string(job.n("attempt"));
      auto watch = std::make_shared<SessionWatch>(session, job, slot);
      const std::shared_ptr<Watch> shared = watch;
      Value outcome = run_job(envelope, job, shared);
      {
        std::lock_guard lock(session->mutex);
        auto& list = session->running;
        list.erase(std::remove_if(list.begin(), list.end(), [&](const auto& entry) { return entry.first == slot; }), list.end());
      }
      // Lines already sent as frames are not sent twice.
      if (watch->streamed) outcome.remove("logs");
      outcome.set("at", Value::integer(now()));
      session->send(outcome);
    }).detach();
  }
}

inline void dispatch(const std::shared_ptr<Session>& session, Value message) {
  const string op = message.s("op");
  if (op == "invoke" || op == "cancel" || op == "status") {
    // A session's messages carry no envelope version, and an invoke may leave its worker to the hello.
    message.set("v", Value::integer(1));
    if (!message.has("id")) message.set("id", Value::str("session"));
    if (op == "invoke" && !message.has("worker")) {
      std::lock_guard lock(session->mutex);
      if (session->worker) message.set("worker", *session->worker);
    }
    if (!validate(message).empty()) {
      session->problem("VALIDATION", "The message does not match its op's schema");
      return;
    }
  }
  const Value* jobs = message.get("jobs");
  const std::vector<Value> refs = jobs ? jobs->items : std::vector<Value>();
  if (op == "invoke") {
    invoke(session, message);
  } else if (op == "cancel") {
    cancel_jobs(refs, message.get("reason"));
  } else if (op == "status") {
    std::vector<Value> answers;
    for (const auto& reference : refs) answers.push_back(status_of(reference));
    session->send(Value::obj({{"op", Value::str("status-result")}, {"jobs", Value::arr(answers)}, {"at", Value::integer(now())}}));
  } else if (op == "ping") {
    session->send(Value::obj({{"op", Value::str("pong")}, {"id", message.at("id")}, {"capacity", capacity()}, {"at", Value::integer(now())}}));
  } else if (op == "health") {
    const Value current = capacity();
    const Value* accepting = current.get("accepting");
    bool ok = accepting && accepting->kind == Value::Kind::Bool && accepting->flag;
    {
      std::lock_guard lock(session->mutex);
      ok = ok && !session->draining_session;
    }
    session->send(Value::obj({{"op", Value::str("health-result")},
                              {"id", message.at("id")},
                              {"ok", Value::boolean(ok)},
                              {"capacity", current},
                              {"checks", Value::arr()},
                              {"at", Value::integer(now())}}));
  } else if (op == "close") {
    throw Closed{std::nullopt};
  } else if (op != "ack" && op != "problem") {
    session->problem("UNSUPPORTED_OP", "An executor does not take \"" + op + "\"");
  }
}

/// Answers a valid hello with welcome; one that does not verify gets no answer: nothing is signed for a stranger.
/// Answers its pn.
inline std::uint64_t handshake(const std::shared_ptr<Session>& session, const string& bytes, bool confidential) {
  const Config& cfg = config();
  Opened opened;
  try {
    opened = open(bytes, "-", "g", cfg.secrets, false, max_frame_bytes());
  } catch (const Refused&) {
    throw Closed{std::nullopt};  // SIGNATURE_INVALID, or not a frame at all.
  }
  {
    // It verified: from here on, a refusal is signed with the key that did.
    std::lock_guard lock(session->mutex);
    session->key = cfg.secrets[opened.key];
  }
  const Value& hello = opened.message;
  const int64_t at = now();
  const string hello_nonce = hello.s("nonce");
  if (hello.s("op") != "hello" || hello.s("role") != "gateway" || !is_nonce(hello_nonce)) throw session->refuse("VALIDATION", hello_nonce);
  const Value* t_value = hello.get("t");
  const auto t = t_value ? t_value->safe_int() : std::nullopt;
  if (!t || *t < 0 || std::llabs(at - *t * 1000) > WINDOW_MS) throw session->refuse("SIGNATURE_TIMESTAMP", hello_nonce);
  if (!remember_nonce(hello_nonce, *t * 1000 + WINDOW_MS + 1, at)) throw session->refuse("REPLAYED", hello_nonce);
  bool speaks = false;
  if (const Value* protocols = hello.get("protocols"); protocols && protocols->kind == Value::Kind::Arr)
    for (const auto& entry : protocols->items) speaks = speaks || entry.safe_int() == std::optional<int64_t>(1);
  if (!speaks) throw session->refuse("UNSUPPORTED_PROTOCOL", hello_nonce, true);
  // It cannot seal: a session that asks, or that nothing else would hide, does not open.
  const Value* seal = hello.get("seal");
  if ((seal && seal->kind == Value::Kind::Bool && seal->flag) || !confidential) throw Closed{};
  const Value want = hello.at("want");
  auto want_int = [&](const char* name) -> std::optional<int64_t> {
    const Value* v = want.get(name);
    return v ? v->safe_int() : std::nullopt;
  };
  const auto asked = want_int("heartbeatMs") ? want_int("heartbeatMs") : want_int("keepaliveMs");
  string own = nonce();
  Value timing = Value::obj();
  {
    std::lock_guard lock(session->mutex);
    if (asked && *asked >= 1) session->heartbeat_ms = std::max(session->heartbeat_ms, *asked);
    if (const auto delay = want_int("ackDelayMs"); delay && *delay >= 0) session->ack_delay_ms = std::min(*delay, MAX_ACK_DELAY_MS);
    if (const auto keepalive = want_int("keepaliveMs"); keepalive && *keepalive >= 1) timing.set("keepaliveMs", Value::integer(*keepalive));
    timing.set("heartbeatMs", Value::integer(session->heartbeat_ms));
  }
  Value features = Value::obj();
  for (const char* feature : {"cancel", "health", "canary", "replay-protection", "idempotency", "fencing", "attempt-status", "session"})
    features.set(feature, Value::str("v1"));
  std::vector<Value> names;
  for (const auto& [name, handler] : handlers()) names.push_back(Value::str(name));
  const int64_t stamp = now();
  const Value welcome = Value::obj({{"op", Value::str("welcome")},
                                    {"v", Value::integer(1)},
                                    {"protocol", Value::integer(1)},
                                    {"role", Value::str("executor")},
                                    {"nonce", Value::str(own)},
                                    {"name", Value::str(cfg.name)},
                                    {"runtime", Value::str("cpp/gcc-" + std::to_string(__GNUC__) + "." + std::to_string(__GNUC_MINOR__))},
                                    {"sdk", Value::str(SDK)},
                                    {"names", Value::arr(names)},
                                    {"maxBatch", Value::integer(cfg.max_batch)},
                                    {"maxDurationMs", Value::integer(cfg.max_duration_ms)},
                                    {"maxMessageBytes", Value::integer(cfg.max_body_bytes)},
                                    {"features", features},
                                    {"timing", timing},
                                    {"capacity", capacity()},
                                    {"resumed", Value::null()},
                                    {"now", Value::integer(stamp)},
                                    {"at", Value::integer(stamp)}});
  session->send(welcome, &hello_nonce);
  {
    std::lock_guard lock(session->mutex);
    session->sid = hello_nonce + "." + own;
    if (const Value* worker = hello.get("worker"); worker && worker->is_obj()) session->worker = *worker;
  }
  {
    std::lock_guard lock(sessions_mutex);
    sessions.push_back(session);
  }
  bool now_draining = false;
  {
    std::lock_guard lock(global_mutex);
    now_draining = draining;
  }
  if (now_draining) session->drain();
  return opened.pn;
}

/// One frame of the session, after the handshake.
inline void frame(const std::shared_ptr<Session>& session, const string& bytes, std::uint64_t& peer_pn) {
  string sid, key;
  {
    std::lock_guard lock(session->mutex);
    sid = session->sid;
    key = session->key;
  }
  Opened opened;
  try {
    opened = open(bytes, sid, "g", {key}, false, max_frame_bytes());
  } catch (const Refused& refusal) {
    throw Closed{string(refusal.reason) == "mac" ? "SIGNATURE_INVALID" : "VALIDATION"};
  }
  // Sent again by someone else: a stream never reorders.
  if (opened.pn <= peer_pn) throw Closed{"VALIDATION"};
  peer_pn = opened.pn;
  {
    std::lock_guard lock(session->mutex);
    // An acknowledgement of a frame never sent.
    if (opened.ack > session->sent) throw Closed{"VALIDATION"};
    if (opened.seq != 0) {
      if (opened.seq <= session->received) return;  // A duplicate.
      if (opened.seq != session->received + 1) throw Closed{"SEQUENCE_GAP"};
      session->received = opened.seq;
    }
  }
  if (opened.seq != 0) session->schedule_ack();
  dispatch(session, std::move(opened.message));
}

/// Serves one connection until it ends, then closes it.
inline void serve_session(int fd, bool confidential) {
  auto session = std::make_shared<Session>(fd);
  std::optional<string> closing;
  bool refused = false;
  std::atomic<bool> stop{false};
  std::thread beat;
  try {
    if (!session->write_all(PREFACE)) throw Closed{};
    if (read_exactly(fd, PREFACE.size()) != std::optional<string>(string(PREFACE))) throw Closed{};
    std::uint64_t peer_pn = 0;
    bool open_session = false;
    for (;;) {
      const auto length = read_exactly(fd, 4);
      if (!length) break;
      std::size_t size = 0;
      for (const char c : *length) size = size << 8 | static_cast<unsigned char>(c);
      // The protocol closes the connection: no frame can say why.
      if (size < MIN_LENGTH || size > max_frame_bytes()) throw Closed{};
      const auto bytes = read_exactly(fd, size);
      if (!bytes) break;
      if (!open_session) {
        peer_pn = handshake(session, *bytes, confidential);
        open_session = true;
        beat = std::thread([weak = std::weak_ptr<Session>(session), &stop] {
          int64_t every = 0;
          if (auto s = weak.lock()) {
            std::lock_guard lock(s->mutex);
            every = s->heartbeat_ms;
          }
          while (!stop) {
            for (int64_t waited = 0; waited < every && !stop; waited += 10) std::this_thread::sleep_for(std::chrono::milliseconds(10));
            if (stop) return;
            auto s = weak.lock();
            if (!s) return;
            std::vector<Value> running;
            {
              std::lock_guard lock(s->mutex);
              for (const auto& [slot, entry] : s->running) running.push_back(entry);
            }
            s->send(Value::obj({{"op", Value::str("heartbeat")}, {"running", Value::arr(running)}, {"capacity", capacity()},
                                {"at", Value::integer(now())}}));
          }
        });
      } else {
        frame(session, *bytes, peer_pn);
      }
    }
  } catch (const Closed& closed) {
    refused = true;
    closing = closed.code;
  } catch (const std::exception& error) {
    std::fprintf(stderr, "session failed: %s\n", error.what());
    refused = true;
    closing = "INTERNAL";
  }
  stop = true;
  if (beat.joinable()) beat.join();
  if (refused) {
    session->end(closing);
    // Read what is left, so closing sends no reset over the frames still on their way.
    timeval wait{0, 100000};
    setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &wait, sizeof wait);
    const auto deadline = std::chrono::steady_clock::now() + std::chrono::seconds(1);
    char spare[4096];
    while (std::chrono::steady_clock::now() < deadline) {
      const ssize_t n = ::recv(fd, spare, sizeof spare, 0);
      if (n == 0 || (n < 0 && errno != EAGAIN && errno != EWOULDBLOCK)) break;
    }
  }
  {
    std::lock_guard lock(session->mutex);
    session->ended = true;
  }
  ::shutdown(fd, SHUT_RDWR);
  ::close(fd);
  session->closed = true;
}

inline bool loopback(int fd) {
  sockaddr_storage peer{};
  socklen_t length = sizeof peer;
  if (getpeername(fd, reinterpret_cast<sockaddr*>(&peer), &length) != 0) return false;
  if (peer.ss_family == AF_INET) {
    const auto* v4 = reinterpret_cast<const sockaddr_in*>(&peer);
    return (ntohl(v4->sin_addr.s_addr) >> 24) == 127;
  }
  if (peer.ss_family == AF_INET6) {
    const auto* v6 = reinterpret_cast<const sockaddr_in6*>(&peer);
    if (IN6_IS_ADDR_LOOPBACK(&v6->sin6_addr)) return true;
    return IN6_IS_ADDR_V4MAPPED(&v6->sin6_addr) && v6->sin6_addr.s6_addr[12] == 127;
  }
  return false;
}

inline string unix_path;

/// Drains on SIGTERM: close DRAINING to each session, the running attempts answered, then each session ended; exits 0.
[[noreturn]] inline void drain() {
  const auto deadline = std::chrono::steady_clock::now() + std::chrono::milliseconds(config().drain_grace_ms);
  std::vector<std::shared_ptr<Session>> open_sessions;
  {
    std::lock_guard lock(global_mutex);
    draining = true;
  }
  {
    std::lock_guard lock(sessions_mutex);
    for (const auto& weak : sessions)
      if (auto s = weak.lock()) open_sessions.push_back(s);
  }
  for (const auto& s : open_sessions) s->drain();
  {
    std::unique_lock lock(global_mutex);
    released.wait_until(lock, deadline, [] { return in_flight == 0; });
  }
  // The outcomes are sent from their attempts' threads: a moment to write them.
  std::this_thread::sleep_for(std::chrono::milliseconds(100));
  for (const auto& s : open_sessions) s->end("DRAINING");
  // Each session's reader reads what is left and closes it.
  const auto until = std::chrono::steady_clock::now() + std::chrono::seconds(2);
  while (std::chrono::steady_clock::now() < until &&
         std::any_of(open_sessions.begin(), open_sessions.end(), [](const auto& s) { return !s->closed.load(); }))
    std::this_thread::sleep_for(std::chrono::milliseconds(10));
  if (!unix_path.empty()) ::unlink(unix_path.c_str());
  std::cout.flush();
  std::_Exit(0);
}

/// Serves the tcp binding until SIGTERM.
inline int serve() {
  const Config& cfg = config();
  if (!text_env("EXECUTOR_TLS_CERT", "").empty() || !text_env("EXECUTOR_TLS_KEY", "").empty()) {
    std::fprintf(stderr, "EXECUTOR_TLS_CERT: this executor serves no TLS (its standard library has none); use a Unix socket, or loopback\n");
    return 2;
  }
  std::thread([] {
    for (;;) {
      if (terminated) drain();
      std::this_thread::sleep_for(std::chrono::milliseconds(50));
    }
  }).detach();
  unix_path = text_env("EXECUTOR_UNIX", "");
  int listener = -1;
  string url;
  if (!unix_path.empty()) {
    sockaddr_un address{};
    address.sun_family = AF_UNIX;
    if (unix_path.size() >= sizeof address.sun_path) {
      std::fprintf(stderr, "EXECUTOR_UNIX: the path is longer than a Unix socket's %zu bytes\n", sizeof address.sun_path - 1);
      return 2;
    }
    std::copy(unix_path.begin(), unix_path.end(), address.sun_path);
    listener = ::socket(AF_UNIX, SOCK_STREAM, 0);
    if (listener < 0 || ::bind(listener, reinterpret_cast<sockaddr*>(&address), sizeof address) != 0 || ::listen(listener, 128) != 0) {
      std::perror("listen");
      return 1;
    }
    url = "unix://" + unix_path;
  } else {
    addrinfo hints{};
    hints.ai_family = AF_UNSPEC;
    hints.ai_socktype = SOCK_STREAM;
    hints.ai_flags = AI_PASSIVE | AI_NUMERICSERV;
    addrinfo* found = nullptr;
    if (getaddrinfo(cfg.host.c_str(), std::to_string(cfg.port).c_str(), &hints, &found) != 0 || found == nullptr) {
      std::fprintf(stderr, "Cannot resolve %s\n", cfg.host.c_str());
      return 1;
    }
    listener = ::socket(found->ai_family, found->ai_socktype, found->ai_protocol);
    const int on = 1;
    setsockopt(listener, SOL_SOCKET, SO_REUSEADDR, &on, sizeof on);
    if (listener < 0 || ::bind(listener, found->ai_addr, found->ai_addrlen) != 0 || ::listen(listener, 128) != 0) {
      std::perror("listen");
      return 1;
    }
    freeaddrinfo(found);
    sockaddr_storage bound{};
    socklen_t length = sizeof bound;
    getsockname(listener, reinterpret_cast<sockaddr*>(&bound), &length);
    const int port = ntohs(bound.ss_family == AF_INET6 ? reinterpret_cast<sockaddr_in6*>(&bound)->sin6_port
                                                       : reinterpret_cast<sockaddr_in*>(&bound)->sin_port);
    const string host = cfg.host.find(':') != string::npos ? "[" + cfg.host + "]" : cfg.host;
    url = "tcp://" + host + ":" + std::to_string(port);
  }
  report(Value::obj({{"listening", Value::str(url)}, {"pid", Value::integer(getpid())}}));
  const bool is_unix = !unix_path.empty();
  for (;;) {
    const int fd = ::accept(listener, nullptr, nullptr);
    if (fd < 0) continue;
    if (!is_unix) {
      // Small frames go out at once.
      const int on = 1;
      setsockopt(fd, IPPROTO_TCP, TCP_NODELAY, &on, sizeof on);
    }
    const bool confidential = is_unix || loopback(fd);
    std::thread(serve_session, fd, confidential).detach();
  }
}

/// What the self-test's binary inputs give: frames built, frames opened, sealed keys.
inline void self_test(const Value& input, Value& answer) {
  auto list = [&](const char* key) {
    const Value* v = input.get(key);
    return v ? v->items : std::vector<Value>();
  };
  auto counter_of = [](const Value& v, const char* key) {
    return static_cast<std::uint64_t>(std::max<int64_t>(0, v.n(key)));
  };
  std::vector<Value> built, opened, keys;
  for (const auto& v : list("binary")) {
    const auto frame_bytes = encode(v.s("json"), v.s("sid"), v.s("dir"), counter_of(v, "pn"), counter_of(v, "seq"), counter_of(v, "ack"), v.s("secret"));
    built.push_back(Value::str(frame_bytes ? crypto::hex(reinterpret_cast<const std::uint8_t*>(frame_bytes->data()), frame_bytes->size()) : ""));
  }
  for (const auto& v : list("binaryOpen")) {
    const string hex = v.s("frameHex");
    string bytes;
    for (std::size_t i = 0; i + 1 < hex.size(); i += 2)
      bytes.push_back(static_cast<char>(crypto::hex_digit(hex[i]) << 4 | crypto::hex_digit(hex[i + 1])));
    const Value* sealed = v.get("sealed");
    try {
      opened.push_back(Value::str("OK " + open(bytes, v.s("sid"), v.s("dir"), {v.s("secret")}, sealed && sealed->kind == Value::Kind::Bool && sealed->flag, 0).json));
    } catch (const Refused& refusal) {
      opened.push_back(Value::str(refusal.reason));
    }
  }
  for (const auto& v : list("sealKeys")) {
    const auto pair = session_keys(v.s("secret"), v.s("sid"));
    auto hex_of = [](const string& bytes) { return crypto::hex(reinterpret_cast<const std::uint8_t*>(bytes.data()), bytes.size()); };
    keys.push_back(pair ? Value::obj({{"g", Value::str(hex_of(pair->first))}, {"e", Value::str(hex_of(pair->second))}}) : Value::null());
  }
  answer.set("binary", Value::arr(built));
  answer.set("binaryOpen", Value::arr(opened));
  answer.set("sealKeys", Value::arr(keys));
}

}  // namespace tcp
