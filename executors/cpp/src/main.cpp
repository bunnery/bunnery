// A reference remote executor for @bunnery/jobs in C++20, protocol version 1
// over HTTP (`http` and `http-stream`) and, with EXECUTOR_BINDING=tcp, the
// `tcp` binding (tcp.hpp), on the standard library and POSIX sockets alone.
//
//   make
//   EXECUTOR_SECRET=change-me-to-a-long-random-secret build/bunjobs-executor
//
// Read it top to bottom: configuration and handlers, signing, the store,
// attempts, streams, validation, then HTTP. crypto.hpp holds SHA-256 and
// HMAC, json.hpp the JSON reader and writer.

#include <arpa/inet.h>
#include <netdb.h>
#include <netinet/in.h>
#include <netinet/tcp.h>
#include <sys/socket.h>
#include <unistd.h>

#include <algorithm>
#include <atomic>
#include <cctype>
#include <cerrno>
#include <chrono>
#include <condition_variable>
#include <csignal>
#include <cstdio>
#include <cstdlib>
#include <deque>
#include <functional>
#include <iostream>
#include <iterator>
#include <map>
#include <memory>
#include <mutex>
#include <optional>
#include <set>
#include <string>
#include <thread>
#include <unordered_map>
#include <vector>

#include "crypto.hpp"
#include "json.hpp"

using json::Value;
using std::int64_t;
using std::string;
using std::string_view;

// ── Configuration ───────────────────────────────────────────────────────

static int64_t integer(const char* name, int64_t fallback, int64_t min, int64_t max) {
  const char* raw = std::getenv(name);
  if (raw == nullptr || *raw == '\0') return fallback;
  const string text(raw);
  const bool digits = text.size() <= 18 && std::all_of(text.begin(), text.end(), [](char c) { return c >= '0' && c <= '9'; });
  const int64_t value = digits ? std::stoll(text) : -1;
  if (!digits || value < min || value > max) {
    std::fprintf(stderr, "%s must be a whole number from %lld to %lld\n", name, static_cast<long long>(min),
                 static_cast<long long>(max));
    std::exit(2);
  }
  return value;
}

static string text_env(const char* name, const char* fallback) {
  const char* raw = std::getenv(name);
  return raw ? string(raw) : string(fallback);
}

struct Config {
  std::vector<string> secrets;
  string name = text_env("EXECUTOR_NAME", "cpp");
  string host = text_env("EXECUTOR_HOST", "127.0.0.1");
  int64_t port = integer("EXECUTOR_PORT", 0, 0, 65535);
  string mount = text_env("EXECUTOR_PATH", "/bun-jobs");
  int64_t heartbeat_ms = integer("EXECUTOR_HEARTBEAT_MS", 5000, 1000, 60000);
  int64_t max_concurrency = integer("EXECUTOR_MAX_CONCURRENCY", 64, 1, 100000);
  int64_t max_batch = integer("EXECUTOR_MAX_BATCH", 1, 1, 1000);
  int64_t max_duration_ms = integer("EXECUTOR_MAX_DURATION_MS", 300000, 1, 86400000);
  int64_t max_body_bytes = integer("EXECUTOR_MAX_BODY_BYTES", 1048576, 1024, 1073741824);
  int64_t drain_grace_ms = integer("EXECUTOR_DRAIN_GRACE_MS", 30000, 0, 3600000);

  Config() {
    const string keys = text_env("EXECUTOR_SECRET", "");
    std::size_t start = 0;
    while (start <= keys.size()) {
      const std::size_t comma = keys.find(',', start);
      const string key = keys.substr(start, comma == string::npos ? string::npos : comma - start);
      if (!key.empty()) secrets.push_back(key);
      if (comma == string::npos) break;
      start = comma + 1;
    }
    while (!mount.empty() && mount.back() == '/') mount.pop_back();
  }
};

static const Config& config() {
  static const Config instance;
  return instance;
}

static constexpr const char* SDK = "bunnery-reference-cpp/1";
static constexpr int64_t IDEMPOTENCY_TTL_MS = 600000;
static constexpr int64_t RETRY_AFTER_MS = 1000;
static constexpr int64_t STREAM_HEARTBEAT_CAP_MS = 8000;
static constexpr int64_t RUNNING_GRACE_MS = 30000;
static constexpr int64_t STREAM_LINGER_MS = 60000;
static constexpr std::size_t STREAM_RETAINED_BYTES = 1048576;
static constexpr int64_t WINDOW_MS = 300000;
static constexpr const char* CANARY = "bun-jobs:canary";

static int64_t now() {
  using namespace std::chrono;
  return duration_cast<milliseconds>(system_clock::now().time_since_epoch()).count();
}

// ── Handlers ────────────────────────────────────────────────────────────

/// Thrown by a handler to fail its attempt. `UnrecoverableJobError` fails the job for good.
struct JobError {
  string name = "Error";
  string message;
  static JobError unrecoverable(string message) { return {"UnrecoverableJobError", std::move(message)}; }
};

/// An attempt's cancellation: set once the gateway cancels it or its time runs out.
class Signal {
 public:
  bool aborted() {
    std::lock_guard lock(mutex_);
    return reason_.has_value();
  }

  /// Sleeps up to `ms`; true when cancelled meanwhile.
  bool wait(int64_t ms) {
    std::unique_lock lock(mutex_);
    changed_.wait_for(lock, std::chrono::milliseconds(std::max<int64_t>(ms, 0)), [&] { return reason_.has_value(); });
    return reason_.has_value();
  }

  void abort(string name, string message) {
    std::lock_guard lock(mutex_);
    if (!reason_) {
      reason_ = JobError{std::move(name), std::move(message)};
      changed_.notify_all();
    }
  }

  void finish() {
    std::lock_guard lock(mutex_);
    finished_ = true;
    changed_.notify_all();
  }

  /// The watchdog's wait: the reason once aborted, by a cancel or by its time running out.
  std::optional<JobError> watch(int64_t ms) {
    std::unique_lock lock(mutex_);
    const bool woke = changed_.wait_for(lock, std::chrono::milliseconds(ms), [&] { return reason_ || finished_; });
    if (!woke && !reason_ && !finished_) {
      reason_ = JobError{"JobTimeoutError", "Timed out after " + std::to_string(ms) + "ms"};
      changed_.notify_all();
    }
    return reason_;
  }

 private:
  std::mutex mutex_;
  std::condition_variable changed_;
  std::optional<JobError> reason_;
  bool finished_ = false;
};

/// Hears an attempt start and its progress and logs, for a stream.
struct Watch {
  virtual ~Watch() = default;
  virtual void started(bool duplicate) = 0;
  virtual void event(const string& kind, const Value& value, int64_t at) = 0;
};

struct Heard {
  std::mutex mutex;
  std::vector<std::shared_ptr<Watch>> list;
};

struct Att {
  std::mutex mutex;
  std::vector<Value> logs;
  std::optional<Value> progress;
  bool over = false;
};

/// What a handler is given.
struct Job {
  string id;
  string name;
  /// The job's data; empty when the message had none.
  std::optional<Value> data;
  int64_t attempt = 0;
  std::shared_ptr<Att> att;
  std::shared_ptr<Heard> heard;

  void log(const string& line) const {
    std::lock_guard lock(att->mutex);
    if (att->over) return;
    const int64_t at = now();
    att->logs.push_back(Value::obj({{"at", Value::integer(at)}, {"line", Value::str(line)}}));
    std::lock_guard listeners(heard->mutex);
    for (const auto& watch : heard->list) watch->event("log", Value::str(line), at);
  }

  void progress(const Value& value) const {
    std::lock_guard lock(att->mutex);
    if (att->over) return;
    att->progress = value;
    std::lock_guard listeners(heard->mutex);
    for (const auto& watch : heard->list) watch->event("progress", value, now());
  }

  /// A member of the job's data, when the data is an object.
  const Value* field(string_view key) const { return data ? data->get(key) : nullptr; }
};

/// A handler returns the job's result (empty for none) or throws JobError.
using Handler = std::function<std::optional<Value>(const Job&, Signal&)>;

static std::optional<Value> slow(const Job& job, Signal& signal) {
  const Value* ms_field = job.field("ms");
  const Value* every_field = job.field("everyMs");
  const int64_t ms = ms_field ? ms_field->safe_int().value_or(60000) : 60000;
  const std::optional<int64_t> every = every_field ? every_field->safe_int() : std::nullopt;
  const int64_t end = now() + ms;
  int64_t step = 0;
  while (now() < end) {
    if (signal.wait(std::min(every.value_or(ms), std::max<int64_t>(0, end - now())))) throw JobError{"Error", "cancelled"};
    if (every && now() < end) job.progress(Value::integer(++step));
  }
  return Value::obj({{"slept", Value::integer(ms)}});
}

/// The handlers, by job name. Replace them with your own.
static const std::vector<std::pair<string, Handler>>& handlers() {
  static const std::vector<std::pair<string, Handler>> table = {
      {"echo", [](const Job& job, Signal&) { return job.data; }},
      {"progress",
       [](const Job& job, Signal&) -> std::optional<Value> {
         job.progress(Value::integer(50));
         job.log("half way");
         return Value::obj({{"done", Value::boolean(true)}});
       }},
      {"fail",
       [](const Job& job, Signal&) -> std::optional<Value> {
         const Value* message = job.field("message");
         throw JobError{"Error", message && message->is_str() ? message->text : "failed"};
       }},
      {"fatal", [](const Job&, Signal&) -> std::optional<Value> { throw JobError::unrecoverable("this job cannot succeed"); }},
      {"slow", slow},
  };
  return table;
}

/// The protocol's canary: `steps` progress values `stepMs` apart, one log line, its nonce back.
static std::optional<Value> canary(const Job& job, Signal& signal) {
  auto bounded = [&](string_view key, int64_t fallback, int64_t max) -> std::optional<int64_t> {
    const Value* value = job.field(key);
    if (!value) return fallback;
    const auto whole = value->safe_int();
    return whole && *whole >= 0 && *whole <= max ? whole : std::nullopt;
  };
  const auto steps = bounded("steps", 3, 10);
  const auto step_ms = bounded("stepMs", 100, 1000);
  const Value* nonce = job.field("nonce");
  if (!job.data || !job.data->is_obj() || !nonce || !nonce->is_str() || json::units(nonce->text) > 128 || !steps || !step_ms)
    throw JobError::unrecoverable("A canary's data is { nonce: string (≤ 128), steps?: 0–10, stepMs?: 0–1000 }");
  for (int64_t step = 1; step <= *steps; ++step) {
    signal.wait(*step_ms);
    job.progress(Value::integer(static_cast<int64_t>(std::floor(static_cast<double>(step) * 100.0 / static_cast<double>(*steps) + 0.5))));
  }
  job.log("canary " + nonce->text);
  return Value::obj({{"nonce", Value::str(nonce->text)}, {"checks", Value::arr()}});
}

// ── Signing ─────────────────────────────────────────────────────────────

static bool is_id(string_view text) {
  return !text.empty() && text.size() <= 200 && std::all_of(text.begin(), text.end(), [](char c) {
    return std::isalnum(static_cast<unsigned char>(c)) || c == '_' || c == '.' || c == ':' || c == '~' || c == '-';
  });
}

static bool all_digits(string_view text) {
  return std::all_of(text.begin(), text.end(), [](char c) { return c >= '0' && c <= '9'; });
}

static string trim(string_view text) {
  const auto first = text.find_first_not_of(" \t");
  if (first == string_view::npos) return "";
  const auto last = text.find_last_not_of(" \t");
  return string(text.substr(first, last - first + 1));
}

static string payload(const string& t, const string& direction, string_view body) {
  return t + "." + (direction == "request" ? "q" : "r") + "." + string(body);
}

/// Signs a body or, with no body, a bodyless request's id. The first secret signs.
static string sign(const std::optional<string>& body, const string& direction, const std::vector<string>& secrets,
                   int64_t now_ms, const string& id) {
  const int64_t seconds = now_ms >= 0 ? now_ms / 1000 : -((-now_ms + 999) / 1000);
  const string t = std::to_string(seconds);
  return "t=" + t + ",v1=" + crypto::hex(crypto::hmac_sha256(secrets[0], payload(t, direction, body ? *body : id)));
}

struct Parsed {
  string t;
  std::vector<std::vector<std::uint8_t>> macs;
};

static std::optional<Parsed> parse_signature(const std::optional<string>& header) {
  if (!header || json::units(*header) > 1024) return std::nullopt;
  Parsed out;
  bool has_t = false;
  std::size_t start = 0;
  for (;;) {
    const std::size_t comma = header->find(',', start);
    const string element = header->substr(start, comma == string::npos ? string::npos : comma - start);
    const std::size_t equals = element.find('=');
    if (equals == string::npos) return std::nullopt;
    const string name = trim(string_view(element).substr(0, equals));
    const string value = trim(string_view(element).substr(equals + 1));
    if (name == "t") {
      if (has_t || value.empty() || value.size() > 12 || !all_digits(value)) return std::nullopt;
      out.t = value;
      has_t = true;
    } else if (name == "v1") {
      if (value.size() != 64 || out.macs.size() == 8) return std::nullopt;
      auto mac = crypto::unhex(value);
      if (!mac) return std::nullopt;
      out.macs.push_back(*mac);
    } else if (name.empty() || !(name[0] >= 'a' && name[0] <= 'z') ||
               !std::all_of(name.begin(), name.end(), [](char c) { return (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9'); })) {
      return std::nullopt;
    }
    // Another scheme's element (v2=) is skipped.
    if (comma == string::npos) break;
    start = comma + 1;
  }
  if (!has_t || out.macs.empty()) return std::nullopt;
  return out;
}

struct Refusal {
  string code;
  string detail;
  std::optional<int64_t> skew_ms;
};

/// Each accepted signature's MAC, held until its `t` leaves the window.
static std::mutex seen_mutex;
static std::unordered_map<string, int64_t> seen;

/// Checks a signature in the protocol's order; `remember` records it against replays.
static std::optional<Refusal> verify(const std::optional<string>& body, const std::optional<string>& header,
                                     const string& direction, const std::vector<string>& secrets, int64_t now_ms,
                                     const std::optional<string>& id, bool remember) {
  const auto parsed = parse_signature(header);
  if (!parsed) return Refusal{"SIGNATURE_MISSING", "No bun-jobs-signature header, or one that does not parse", {}};
  string signed_bytes;
  if (!body) {
    if (!id || !is_id(*id)) return Refusal{"SIGNATURE_MISSING", "A bodyless request is signed over its bun-jobs-id, and it has none", {}};
    signed_bytes = *id;
  } else {
    if (is_id(*body)) return Refusal{"SIGNATURE_INVALID", "A body that is a bare id token is refused", {}};
    signed_bytes = *body;
  }
  const string message = payload(parsed->t, direction, signed_bytes);
  string nonce;
  bool matched = false;
  for (std::size_t index = 0; index < secrets.size() && !matched; ++index) {
    const auto expected = crypto::hmac_sha256(secrets[index], message);
    if (index == 0) nonce = crypto::hex(expected);
    for (const auto& sent : parsed->macs)
      if (sent.size() == expected.size() && crypto::equal(expected.data(), sent.data(), expected.size())) matched = true;
  }
  if (!matched) return Refusal{"SIGNATURE_INVALID", "The signature matches no configured key", {}};
  const int64_t t = std::stoll(parsed->t);
  const int64_t skew = now_ms - t * 1000;
  if (std::llabs(skew) > WINDOW_MS) {
    const auto rounded = static_cast<long long>(std::floor(static_cast<double>(skew) / 1000.0 + 0.5));
    return Refusal{"SIGNATURE_TIMESTAMP", "The signature is " + std::to_string(rounded) + " s from this clock", skew};
  }
  if (remember) {
    std::lock_guard lock(seen_mutex);
    std::erase_if(seen, [&](const auto& entry) { return entry.second <= now_ms; });
    if (seen.count(nonce)) return Refusal{"REPLAYED", "This signature was already used", {}};
    seen[nonce] = t * 1000 + WINDOW_MS + 1;
  }
  return std::nullopt;
}

/// One stream frame: `BJ1 <seq> <ack> <mac> <json>`.
static string frame(const string& sid, int64_t seq, const string& json, const string& secret, const string& dir, int64_t ack) {
  const auto mac = crypto::hmac_sha256(
      secret, "BJ1\n" + sid + "\n" + dir + "\n" + std::to_string(seq) + "\n" + std::to_string(ack) + "\n" + json);
  return "BJ1 " + std::to_string(seq) + " " + std::to_string(ack) + " " + crypto::base64url(mac) + " " + json;
}

// ── The store, the attempts, the streams ────────────────────────────────

/// A value set once and waited for: an attempt's outcome, for its own request and for a redelivery.
struct Pending {
  std::mutex mutex;
  std::condition_variable done;
  std::optional<Value> outcome;

  /// Sets the outcome; false when it was already set.
  bool complete(Value value) {
    std::lock_guard lock(mutex);
    if (outcome) return false;
    outcome = std::move(value);
    done.notify_all();
    return true;
  }

  Value wait() {
    std::unique_lock lock(mutex);
    done.wait(lock, [&] { return outcome.has_value(); });
    return *outcome;
  }
};

/// One lock for the decisions that must not interleave: slots, fences, records.
static std::mutex global_mutex;
/// Woken whenever a slot or a request finishes, for the drain.
static std::condition_variable released;
static std::unordered_map<string, std::pair<Value, int64_t>> store;
static int64_t in_flight = 0;
static bool draining = false;
static int64_t open_requests = 0;
static std::unordered_map<string, std::shared_ptr<Signal>> controllers;
static std::unordered_map<string, std::shared_ptr<Pending>> in_progress;
static std::unordered_map<string, std::shared_ptr<Heard>> watchers;

static std::optional<Value> store_get(const string& key, int64_t at) {
  const auto found = store.find(key);
  if (found == store.end()) return std::nullopt;
  if (found->second.second <= at) {
    store.erase(found);
    return std::nullopt;
  }
  return found->second.first;
}

static Value capacity_locked() {
  return Value::obj({{"inFlight", Value::integer(in_flight)},
                     {"max", Value::integer(config().max_concurrency)},
                     {"accepting", Value::boolean(!draining && in_flight < config().max_concurrency)}});
}

static Value capacity() {
  std::lock_guard lock(global_mutex);
  return capacity_locked();
}

static string attempt_id(const string& ns, const string& queue, const string& job, int64_t attempt) {
  return Value::arr({Value::str(ns), Value::str(queue), Value::str(job), Value::integer(attempt)}).write();
}

static int64_t fence_at(const string& fence) {
  const auto colon = fence.rfind(':');
  return colon == string::npos ? 0 : std::stoll(fence.substr(colon + 1));
}

/// Negative when `a` is the older claim; empty when two claims at one instant cannot be ordered.
static std::optional<int64_t> compare_fences(const string& a, const string& b) {
  if (a == b) return 0;
  const int64_t left = fence_at(a), right = fence_at(b);
  if (left == right) return std::nullopt;
  return left - right;
}

static Value rejected(const Value& job, const string& code, std::optional<int64_t> retry_after) {
  Value out = Value::obj({{"op", Value::str("rejected")},
                          {"job", job.at("id")},
                          {"attempt", job.at("attempt")},
                          {"fence", job.at("fence")},
                          {"code", Value::str(code)}});
  if (retry_after) out.set("retryAfterMs", Value::integer(*retry_after));
  return out;
}

/// The least of the executor's limit, the job's timeout, and the gateway's deadline less its own now.
static int64_t budget_of(const Value& envelope, const Value& job) {
  int64_t budget = config().max_duration_ms;
  const Value* timeout = job.get("timeoutMs");
  if (timeout) {
    const auto ms = timeout->safe_int();
    if (ms && *ms > 0 && *ms < budget) budget = *ms;
  }
  return std::max<int64_t>(0, std::min(budget, envelope.n("deadlineAt") - envelope.n("now")));
}

static std::mutex out_mutex;

static void report(const Value& line) {
  std::lock_guard lock(out_mutex);
  std::cout << line.write() << std::endl;
}

/// A slot, given back once.
struct Release {
  std::atomic<bool> done{false};
  void run() {
    if (!done.exchange(true)) {
      std::lock_guard lock(global_mutex);
      --in_flight;
      released.notify_all();
    }
  }
};

/// The outcome, built once: whichever of the handler, the timeout and the cancel comes first.
static void settle(Att& att, const Value& job, int64_t started, const std::optional<JobError>& error,
                   const std::optional<Value>& result, Pending& outcome) {
  std::lock_guard lock(att.mutex);
  if (att.over) return;
  att.over = true;
  Value out = Value::obj({{"op", Value::str(error ? "fail" : "result")},
                          {"job", job.at("id")},
                          {"attempt", job.at("attempt")},
                          {"fence", job.at("fence")},
                          {"durationMs", Value::integer(now() - started)}});
  if (att.progress) out.set("progress", *att.progress);
  if (!att.logs.empty()) out.set("logs", Value::arr(att.logs));
  if (error) {
    out.set("status", Value::str(error->name == "UnrecoverableJobError" ? "failed-fatal" : "failed"));
    out.set("error", Value::obj({{"name", Value::str(error->name)}, {"message", Value::str(error->message)}}));
  } else {
    out.set("status", Value::str("completed"));
    if (result) out.set("result", *result);
  }
  outcome.complete(std::move(out));
}

/// Runs one attempt in a reserved slot; answers at the first of its return, its time, or a cancel.
static Value execute(const Value& envelope, const Value& job, const Handler& handler, std::shared_ptr<Release> release) {
  const string reference = attempt_id(envelope.s("namespace"), envelope.s("queue"), job.s("id"), job.n("attempt"));
  auto signal = std::make_shared<Signal>();
  std::shared_ptr<Heard> heard;
  {
    std::lock_guard lock(global_mutex);
    controllers[reference] = signal;
    auto& slot = watchers[reference];
    if (!slot) slot = std::make_shared<Heard>();
    heard = slot;
  }
  {
    std::lock_guard lock(heard->mutex);
    for (const auto& watch : heard->list) watch->started(false);
  }
  const int64_t started = now();
  report(Value::obj({{"ran", Value::str(job.s("name"))},
                     {"job", Value::str(job.s("id"))},
                     {"attempt", Value::integer(job.n("attempt"))},
                     {"at", Value::integer(started)}}));
  auto att = std::make_shared<Att>();
  auto outcome = std::make_shared<Pending>();
  const int64_t ms = budget_of(envelope, job);
  if (ms <= 0) signal->abort("JobTimeoutError", "Timed out after 0ms");
  // The watchdog: the timeout, and the outcome of a cancel.
  std::thread([signal, att, job, outcome, ms, started] {
    if (const auto reason = signal->watch(ms)) settle(*att, job, started, reason, std::nullopt, *outcome);
  }).detach();
  Job api{job.s("id"), job.s("name"), job.has("data") ? std::optional<Value>(job.at("data")) : std::nullopt,
          job.n("attempt"), att, heard};
  std::thread([api, handler, signal, att, job, outcome, started, release, reference] {
    if (!signal->aborted()) {
      try {
        const auto result = handler(api, *signal);
        settle(*att, job, started, std::nullopt, result, *outcome);
      } catch (const JobError& error) {
        settle(*att, job, started, error, std::nullopt, *outcome);
      } catch (const std::exception& error) {
        settle(*att, job, started, JobError{"Error", error.what()}, std::nullopt, *outcome);
      } catch (...) {
        settle(*att, job, started, JobError{"Error", "The handler threw"}, std::nullopt, *outcome);
      }
    }
    release->run();
    signal->finish();
    std::lock_guard lock(global_mutex);
    const auto found = controllers.find(reference);
    if (found != controllers.end() && found->second == signal) controllers.erase(found);
  }).detach();
  Value result = outcome->wait();
  std::lock_guard lock(global_mutex);
  const auto found = watchers.find(reference);
  if (found != watchers.end() && found->second == heard) watchers.erase(found);
  return result;
}

static Value with_job(Value outcome, const Value& job) {
  outcome.set("job", job.at("id"));
  outcome.set("attempt", job.at("attempt"));
  return outcome;
}

static Value run_reserved(const Value& envelope, const Value& job, const Handler& handler, std::shared_ptr<Release> release,
                          const std::shared_ptr<Watch>& watch, const string& reference, bool is_canary) {
  auto subscribe = [&] {
    if (!watch) return;
    std::shared_ptr<Heard> heard;
    {
      std::lock_guard lock(global_mutex);
      auto& slot = watchers[reference];
      if (!slot) slot = std::make_shared<Heard>();
      heard = slot;
    }
    std::lock_guard lock(heard->mutex);
    heard->list.push_back(watch);
  };
  // The canary writes nothing durable, so it is neither fenced nor remembered.
  if (is_canary) {
    subscribe();
    return execute(envelope, job, handler, release);
  }
  const int64_t at = now();
  const string fence_key =
      "f:" + Value::arr({Value::str(envelope.s("namespace")), Value::str(envelope.s("queue")), Value::str(job.s("id"))}).write();
  const string attempt_key = "a:" + job.s("idempotencyKey");
  const string fence = job.s("fence");
  {
    std::unique_lock lock(global_mutex);
    const auto stored = store_get(fence_key, at);
    const auto order = stored ? compare_fences(fence, stored->text) : std::nullopt;
    if (order && *order < 0) {
      lock.unlock();
      release->run();
      return rejected(job, "STALE_FENCE", std::nullopt);
    }
    // Two claims at one instant cannot be ordered: let through, never stored.
    if (!stored || order) store[fence_key] = {Value::str(fence), at + IDEMPOTENCY_TTL_MS};
    const auto before = store_get(attempt_key, at);
    if (before && before->s("kind") == "done") {
      lock.unlock();
      release->run();
      return with_job(before->at("outcome"), job);
    }
    const int64_t running_until = at + budget_of(envelope, job) + RUNNING_GRACE_MS;
    store[attempt_key] = {Value::obj({{"kind", Value::str("running")}}), running_until};
    store["s:" + reference] = {Value::str(job.s("idempotencyKey")), std::max(running_until, at + IDEMPOTENCY_TTL_MS)};
  }
  subscribe();
  Value outcome = execute(envelope, job, handler, release);
  Value retained = outcome;
  retained.remove("job");
  retained.remove("attempt");
  const int64_t done = now();
  std::lock_guard lock(global_mutex);
  store[attempt_key] = {Value::obj({{"kind", Value::str("done")}, {"outcome", retained}}), done + IDEMPOTENCY_TTL_MS};
  store["s:" + reference] = {Value::str(job.s("idempotencyKey")), done + IDEMPOTENCY_TTL_MS};
  return outcome;
}

/// One job of an invoke: refused, joined, answered from memory, or run.
static Value run_job(const Value& envelope, const Value& job, const std::shared_ptr<Watch>& watch) {
  const string name = job.s("name");
  const bool is_run = envelope.s("kind") == "run";
  const bool is_canary = !is_run && name == CANARY;
  Handler handler;
  if (is_canary) {
    handler = canary;
  } else if (!is_run) {
    for (const auto& [handler_name, fn] : handlers())
      if (handler_name == name) handler = fn;
  }
  if (!handler) {
    const string what = is_run ? "run handler for runner \"" + name + "\"" : "handler for \"" + name + "\"";
    return Value::obj({{"op", Value::str("fail")},
                       {"job", job.at("id")},
                       {"attempt", job.at("attempt")},
                       {"fence", job.at("fence")},
                       {"status", Value::str("handler-not-found")},
                       {"error", Value::obj({{"name", Value::str("HandlerNotFoundError")},
                                             {"message", Value::str("No " + what + " on this executor")}})}});
  }
  const string reference = attempt_id(envelope.s("namespace"), envelope.s("queue"), job.s("id"), job.n("attempt"));
  const string key = job.s("idempotencyKey");
  auto pending = std::make_shared<Pending>();
  std::shared_ptr<Pending> joined;
  std::shared_ptr<Heard> heard;
  {
    std::lock_guard lock(global_mutex);
    const auto found = is_canary ? in_progress.end() : in_progress.find(key);
    if (found != in_progress.end()) {
      joined = found->second;
      if (watch) {
        const auto listening = watchers.find(reference);
        if (listening != watchers.end()) heard = listening->second;
      }
    } else if (draining) {
      return rejected(job, "DRAINING", 0);
    } else if (in_flight >= config().max_concurrency) {
      return rejected(job, "BUSY", RETRY_AFTER_MS);
    } else {
      ++in_flight;
      if (!is_canary) in_progress[key] = pending;
    }
  }
  if (joined) {
    // A redelivery of an attempt in progress here joins it, holding no slot.
    if (heard) {
      std::lock_guard lock(heard->mutex);
      heard->list.push_back(watch);
    }
    if (watch) watch->started(true);
    Value outcome = joined->wait();
    if (heard) {
      std::lock_guard lock(heard->mutex);
      std::erase(heard->list, watch);
    }
    return with_job(outcome, job);
  }
  Value outcome = run_reserved(envelope, job, handler, std::make_shared<Release>(), watch, reference, is_canary);
  pending->complete(outcome);
  std::lock_guard lock(global_mutex);
  const auto found = in_progress.find(key);
  if (found != in_progress.end() && found->second == pending) in_progress.erase(found);
  return outcome;
}

static Value ref_head(const Value& reference) {
  const Value queue = reference.at("queue");
  return Value::obj({{"queue", Value::obj({{"ns", Value::str(queue.s("ns"))}, {"queue", Value::str(queue.s("queue"))}})},
                     {"job", reference.at("job")},
                     {"attempt", reference.at("attempt")}});
}

static string ref_key(const Value& reference) {
  const Value queue = reference.at("queue");
  return attempt_id(queue.s("ns"), queue.s("queue"), reference.s("job"), reference.n("attempt"));
}

static Value status_of(const Value& reference) {
  Value out = ref_head(reference);
  const string key = ref_key(reference);
  const int64_t at = now();
  std::lock_guard lock(global_mutex);
  const auto alias = store_get("s:" + key, at);
  const auto record = alias ? store_get("a:" + alias->text, at) : std::nullopt;
  if (record && record->s("kind") == "done") {
    out.set("state", Value::str("done"));
    out.set("outcome", record->at("outcome"));
  } else if (record || controllers.count(key)) {
    out.set("state", Value::str("running"));
  } else {
    out.set("state", Value::str("unknown"));
  }
  return out;
}

static std::vector<Value> cancel_jobs(const std::vector<Value>& refs, const Value* reason) {
  std::vector<Value> out;
  for (const auto& reference : refs) {
    std::shared_ptr<Signal> signal;
    {
      std::lock_guard lock(global_mutex);
      const auto found = controllers.find(ref_key(reference));
      if (found != controllers.end()) signal = found->second;
    }
    const bool cancelled = signal && !signal->aborted();
    if (cancelled) {
      signal->abort("AbortError", reason && reason->is_str() ? "Cancelled by the gateway (" + reason->text + ")"
                                                             : string("Cancelled by the gateway"));
    }
    Value head = ref_head(reference);
    head.set("cancelled", Value::boolean(cancelled));
    out.push_back(head);
  }
  return out;
}

/// A connection's writing half, shared by the answer and the stream it carries.
struct Out {
  int fd;
  std::mutex mutex;
  bool write(string_view data) {
    std::lock_guard lock(mutex);
    std::size_t sent = 0;
    while (sent < data.size()) {
      const ssize_t n = ::send(fd, data.data() + sent, data.size() - sent, MSG_NOSIGNAL);
      if (n <= 0) return false;
      sent += static_cast<std::size_t>(n);
    }
    return true;
  }
};

/// One answer a stream writes to, as chunked transfer encoding.
struct Reader {
  std::shared_ptr<Out> out;
  string format;
  std::atomic<bool> dead{false};

  void write(const string& text) {
    if (dead) return;
    char size[20];
    std::snprintf(size, sizeof size, "%zx\r\n", text.size());
    if (!out->write(string(size) + text + "\r\n")) dead = true;
  }
};

static string chunk(const string& format, int64_t seq, const string& op, const string& line) {
  return format == "sse" ? "id: " + std::to_string(seq) + "\nevent: " + op + "\ndata: " + line + "\n\n" : line + "\n";
}

struct Frame {
  int64_t seq;
  string op;
  string line;
};

/// One streamed invoke's frames, numbered and MAC'd, kept a minute for a re-attach.
class StreamLog {
 public:
  explicit StreamLog(string sid) : sid_(std::move(sid)) {}

  void write(const Value& message) {
    std::lock_guard lock(mutex_);
    if (ended_at_) return;
    const int64_t seq = ++seq_;
    const string op = message.s("op");
    const string line = frame(sid_, seq, message.write(), config().secrets[0], "e", 0);
    for (const auto& reader : readers_) reader->write(chunk(reader->format, seq, op, line));
    bytes_ += line.size();
    frames_.push_back({seq, op, line});
    while (bytes_ > STREAM_RETAINED_BYTES && frames_.size() > 1) {
      bytes_ -= frames_.front().line.size();
      dropped_ = frames_.front().seq;
      frames_.pop_front();
    }
  }

  void end() {
    std::lock_guard lock(mutex_);
    if (!ended_at_) ended_at_ = now();
    ended_.notify_all();
  }

  /// Sends the frames after `after`, then the live ones; false when it cannot.
  bool attach(const std::shared_ptr<Reader>& reader, int64_t after) {
    std::lock_guard lock(mutex_);
    if (after > seq_ || after < dropped_) return false;
    if (reader->format == "sse") reader->write(": open\n\n");
    for (const auto& f : frames_)
      if (f.seq > after) reader->write(chunk(reader->format, f.seq, f.op, f.line));
    if (!ended_at_) readers_.push_back(reader);
    return true;
  }

  /// Holds the answer open until the stream ends or its reader goes.
  void follow(const std::shared_ptr<Reader>& reader) {
    std::unique_lock lock(mutex_);
    while (!ended_at_ && !reader->dead) ended_.wait_for(lock, std::chrono::milliseconds(200));
    std::erase(readers_, reader);
  }

  void detach(const std::shared_ptr<Reader>& reader) {
    std::lock_guard lock(mutex_);
    std::erase(readers_, reader);
  }

  /// Whether a re-attach from `after` can be served.
  bool holds(int64_t after) {
    std::lock_guard lock(mutex_);
    return after <= seq_ && after >= dropped_;
  }

  /// Whether it ended more than a minute ago.
  bool stale(int64_t at) {
    std::lock_guard lock(mutex_);
    return ended_at_ && at - *ended_at_ > STREAM_LINGER_MS;
  }

 private:
  string sid_;
  std::mutex mutex_;
  std::condition_variable ended_;
  int64_t seq_ = 0;
  std::deque<Frame> frames_;
  std::size_t bytes_ = 0;
  int64_t dropped_ = 0;
  std::vector<std::shared_ptr<Reader>> readers_;
  std::optional<int64_t> ended_at_;
};

static std::mutex streams_mutex;
static std::unordered_map<string, std::shared_ptr<StreamLog>> streams;

static void sweep_streams() {
  const int64_t at = now();
  std::lock_guard lock(streams_mutex);
  std::erase_if(streams, [&](const auto& entry) { return entry.second->stale(at); });
}

static std::optional<string> negotiate_stream(const std::optional<string>& accept) {
  if (!accept || accept->empty()) return std::nullopt;
  double sse = 0, ndjson = 0, json_q = 0;
  std::size_t start = 0;
  for (;;) {
    const std::size_t comma = accept->find(',', start);
    const string range = accept->substr(start, comma == string::npos ? string::npos : comma - start);
    std::size_t semi = range.find(';');
    string kind = trim(range.substr(0, semi));
    std::transform(kind.begin(), kind.end(), kind.begin(), [](unsigned char c) { return std::tolower(c); });
    double q = 1;
    while (semi != string::npos) {
      const std::size_t next = range.find(';', semi + 1);
      const string param = range.substr(semi + 1, next == string::npos ? string::npos : next - semi - 1);
      const std::size_t equals = param.find('=');
      string name = trim(param.substr(0, equals));
      std::transform(name.begin(), name.end(), name.begin(), [](unsigned char c) { return std::tolower(c); });
      if (name == "q") {
        const string value = equals == string::npos ? "" : trim(param.substr(equals + 1));
        char* end = nullptr;
        q = std::strtod(value.c_str(), &end);
        if (value.empty() || end != value.c_str() + value.size() || !(q >= 0 && q <= 1)) q = 0;
      }
      semi = next;
    }
    if (kind == "text/event-stream") sse = std::max(sse, q);
    if (kind == "application/x-ndjson") ndjson = std::max(ndjson, q);
    if (kind == "application/json") json_q = std::max(json_q, q);
    if (comma == string::npos) break;
    start = comma + 1;
  }
  if (sse > 0 && sse >= ndjson && sse > json_q) return "sse";
  if (ndjson > 0 && ndjson > json_q) return "ndjson";
  return std::nullopt;
}

struct RunningSet {
  std::mutex mutex;
  std::vector<std::pair<string, Value>> list;
};

struct StreamWatch : Watch {
  std::shared_ptr<StreamLog> log;
  Value job;
  std::shared_ptr<RunningSet> running;
  std::atomic<int64_t> pseq{0};
  std::atomic<bool> streamed{false};

  StreamWatch(std::shared_ptr<StreamLog> l, Value j, std::shared_ptr<RunningSet> r)
      : log(std::move(l)), job(std::move(j)), running(std::move(r)) {}

  void started(bool duplicate) override {
    streamed = true;
    {
      std::lock_guard lock(running->mutex);
      running->list.emplace_back(job.s("id"), Value::obj({{"job", Value::str(job.s("id"))},
                                                          {"attempt", Value::integer(job.n("attempt"))},
                                                          {"since", Value::integer(now())}}));
    }
    Value message = Value::obj({{"op", Value::str("accepted")},
                                {"job", Value::str(job.s("id"))},
                                {"attempt", Value::integer(job.n("attempt"))},
                                {"fence", Value::str(job.s("fence"))}});
    if (duplicate) message.set("duplicate", Value::boolean(true));
    message.set("at", Value::integer(now()));
    log->write(message);
  }

  void event(const string& kind, const Value& value, int64_t at) override {
    if (kind == "progress") {
      log->write(Value::obj({{"op", Value::str("progress")},
                             {"job", Value::str(job.s("id"))},
                             {"attempt", Value::integer(job.n("attempt"))},
                             {"pseq", Value::integer(++pseq)},
                             {"progress", value},
                             {"at", Value::integer(at)}}));
    } else {
      log->write(Value::obj({{"op", Value::str("log")},
                             {"job", Value::str(job.s("id"))},
                             {"attempt", Value::integer(job.n("attempt"))},
                             {"level", Value::str("info")},
                             {"message", value},
                             {"at", Value::integer(at)}}));
    }
  }
};

// ── Validation ──────────────────────────────────────────────────────────

static constexpr std::size_t MAX_JOB_ID_LENGTH = 191;

static bool is_fence(const string& fence) {
  const auto colon = fence.rfind(':');
  if (colon == string::npos || colon == 0 || json::units(fence) > 256) return false;
  const string token = fence.substr(0, colon), at = fence.substr(colon + 1);
  // ASCII whitespace; a token with other Unicode spaces is let through here.
  const bool spaced = std::any_of(token.begin(), token.end(), [](char c) { return std::isspace(static_cast<unsigned char>(c)); });
  return !spaced && !at.empty() && at.size() <= 16 && all_digits(at);
}

static bool is_int(const Value* value, int64_t min) {
  if (!value) return false;
  const auto whole = value->safe_int();
  return whole && *whole >= min;
}

/// The issues with a request message, empty when it fits its op's schema.
static std::vector<Value> validate(const Value& message) {
  std::vector<Value> issues;
  auto fail = [&](const string& path, const string& text) {
    issues.push_back(Value::obj({{"target", Value::str("body")}, {"path", Value::str(path)}, {"message", Value::str(text)}}));
  };
  auto ident = [&](const Value* value, const string& path, std::size_t max = SIZE_MAX) {
    if (!value || !value->is_str() || value->text.empty() || json::units(value->text) > max) fail(path, "Expected a non-empty string");
  };
  auto number = [&](const Value* value, const string& path, int64_t min) {
    if (!is_int(value, min)) fail(path, "Expected a whole number of at least " + std::to_string(min));
  };
  auto refs = [&](const Value* value, const string& path) {
    if (!value || value->kind != Value::Kind::Arr || value->items.empty()) {
      fail(path, "Expected a non-empty array");
      return;
    }
    for (std::size_t index = 0; index < value->items.size(); ++index) {
      const Value& reference = value->items[index];
      const string at = path + "." + std::to_string(index);
      const Value* queue = reference.get("queue");
      if (!queue || !queue->is_obj()) {
        fail(at, "Expected { queue: { ns, queue }, job, attempt }");
        continue;
      }
      ident(queue->get("ns"), at + ".queue.ns");
      ident(queue->get("queue"), at + ".queue.queue");
      ident(reference.get("job"), at + ".job", MAX_JOB_ID_LENGTH);
      number(reference.get("attempt"), at + ".attempt", 1);
    }
  };
  const Value* v = message.get("v");
  if (!v || v->safe_int() != std::optional<int64_t>(1)) fail("v", "Expected 1");
  ident(message.get("id"), "id");
  if (message.has("at")) number(message.get("at"), "at", 0);
  const string op = message.s("op");
  if (op == "invoke") {
    number(message.get("now"), "now", 0);
    number(message.get("deadlineAt"), "deadlineAt", 0);
    ident(message.get("namespace"), "namespace");
    ident(message.get("queue"), "queue");
    const Value* worker = message.get("worker");
    if (!worker || !worker->is_obj()) {
      fail("worker", "Expected { id, key }");
    } else {
      ident(worker->get("id"), "worker.id");
      ident(worker->get("key"), "worker.key");
    }
    if (message.has("kind")) {
      const Value* kind = message.get("kind");
      if (!kind->is_str() || (kind->text != "job" && kind->text != "run")) fail("kind", "Expected \"job\" or \"run\"");
    }
    const Value* jobs = message.get("jobs");
    if (!jobs || jobs->kind != Value::Kind::Arr || jobs->items.empty()) {
      fail("jobs", "Expected a non-empty array");
      return issues;
    }
    for (std::size_t index = 0; index < jobs->items.size(); ++index) {
      const Value& job = jobs->items[index];
      const string at = "jobs." + std::to_string(index);
      if (!job.is_obj()) {
        fail(at, "Expected an object");
        continue;
      }
      ident(job.get("id"), at + ".id", MAX_JOB_ID_LENGTH);
      ident(job.get("name"), at + ".name");
      number(job.get("attempt"), at + ".attempt", 1);
      number(job.get("delivery"), at + ".delivery", 1);
      ident(job.get("idempotencyKey"), at + ".idempotencyKey");
      const Value* fence = job.get("fence");
      if (!fence || !fence->is_str() || !is_fence(fence->text)) fail(at + ".fence", "Expected <token>:<claimedAt>");
      for (const auto& [key, min] : {std::pair<const char*, int64_t>{"maxAttempts", 1}, {"createdAt", 0}, {"timeoutMs", 0}})
        if (job.has(key)) number(job.get(key), at + "." + key, min);
      if (job.has("priority") && !job.get("priority")->safe_int()) fail(at + ".priority", "Expected a whole number");
      const Value* repeat = job.get("repeatKey");
      if (repeat && !repeat->is_null() && !repeat->is_str()) fail(at + ".repeatKey", "Expected a string or null");
      const Value* parent = job.get("parent");
      if (parent && !parent->is_null()) {
        const Value* queue = parent->get("queue");
        const Value* id = parent->get("id");
        if (!queue || !queue->is_str() || !id || !id->is_str()) fail(at + ".parent", "Expected { queue, id } or null");
      }
    }
  } else if (op == "cancel") {
    refs(message.get("jobs"), "jobs");
    if (message.has("reason")) {
      const Value* reason = message.get("reason");
      const std::set<string> reasons{"timeout", "lock-lost", "closing", "cancelled"};
      if (!reason->is_str() || !reasons.count(reason->text)) fail("reason", "Expected timeout, lock-lost, closing or cancelled");
    }
  } else if (op == "status") {
    refs(message.get("jobs"), "jobs");
  }
  return issues;
}

// ── HTTP ────────────────────────────────────────────────────────────────

static string title(const string& code) {
  static const std::map<string, string> titles = {
      {"UNSUPPORTED_OP", "Unsupported operation"},
      {"UNSUPPORTED_PROTOCOL", "Unsupported protocol version"},
      {"SIGNATURE_MISSING", "Signature missing or malformed"},
      {"SIGNATURE_INVALID", "Signature invalid"},
      {"SIGNATURE_TIMESTAMP", "Signature outside the replay window"},
      {"REPLAYED", "Request replayed"},
      {"TOO_LARGE", "Message too large"},
      {"VALIDATION", "Message validation failed"},
      {"ATTEMPT_UNKNOWN", "Attempt unknown"},
      {"INTERNAL", "Internal executor error"},
  };
  const auto found = titles.find(code);
  return found == titles.end() ? code : found->second;
}

static const char* reason_phrase(int status) {
  switch (status) {
    case 200: return "OK";
    case 400: return "Bad Request";
    case 401: return "Unauthorized";
    case 404: return "Not Found";
    case 405: return "Method Not Allowed";
    case 413: return "Content Too Large";
    case 431: return "Request Header Fields Too Large";
    case 503: return "Service Unavailable";
    default: return "Internal Server Error";
  }
}

/// A connection's reading half, buffered.
class Input {
 public:
  explicit Input(int fd) : fd_(fd) {}

  /// One line with its newline; empty at the end of the connection.
  string line(std::size_t limit) {
    string out;
    for (;;) {
      if (at_ == buffer_.size() && !fill()) return out;
      const auto newline = buffer_.find('\n', at_);
      const std::size_t end = newline == string::npos ? buffer_.size() : newline + 1;
      out.append(buffer_, at_, end - at_);
      at_ = end;
      if (newline != string::npos || out.size() > limit) return out;
    }
  }

  bool exact(std::size_t n, string& out) {
    while (n > 0) {
      if (at_ == buffer_.size() && !fill()) return false;
      const std::size_t take = std::min(n, buffer_.size() - at_);
      out.append(buffer_, at_, take);
      at_ += take;
      n -= take;
    }
    return true;
  }

 private:
  int fd_;
  string buffer_;
  std::size_t at_ = 0;

  bool fill() {
    char data[16384];
    const ssize_t n = ::recv(fd_, data, sizeof data, 0);
    if (n <= 0) return false;
    buffer_.assign(data, static_cast<std::size_t>(n));
    at_ = 0;
    return true;
  }
};

struct Request {
  string method;
  string path;
  std::optional<string> query;
  std::vector<std::pair<string, string>> headers;
  bool keep_alive = true;

  std::optional<string> header(const string& name) const {
    for (const auto& [n, v] : headers)
      if (n == name) return v;
    return std::nullopt;
  }

  bool has_body() const {
    const auto length = header("content-length");
    return header("transfer-encoding").has_value() || (length && trim(*length) != "0");
  }
};

/// One request and the connection its answer goes to.
struct Exchange {
  Request req;
  Input& input;
  std::shared_ptr<Out> out;
  bool close = false;
  bool body_read = false;
  bool answered = false;

  string head(int status, const std::vector<std::pair<string, string>>& headers, std::optional<std::size_t> length) {
    answered = true;
    string text = "HTTP/1.1 " + std::to_string(status) + " " + reason_phrase(status) + "\r\n";
    for (const auto& [name, value] : headers) text += name + ": " + value + "\r\n";
    text += length ? "content-length: " + std::to_string(*length) + "\r\n" : string("transfer-encoding: chunked\r\n");
    if (close) text += "connection: close\r\n";
    return text + "\r\n";
  }

  /// Sends JSON; signed once `signed_id` is the authenticated request's id (or ""), never before.
  void send(int status, const Value& body, const std::optional<string>& signed_id, const string& kind,
            const std::vector<std::pair<string, string>>& extra = {}) {
    const string text = body.write();
    std::vector<std::pair<string, string>> headers = {
        {"content-type", kind}, {"cache-control", "no-store"}, {"bun-jobs-protocol", "1"}};
    headers.insert(headers.end(), extra.begin(), extra.end());
    if (signed_id) {
      headers.emplace_back("bun-jobs-signature", sign(text, "response", config().secrets, now(), ""));
      if (!signed_id->empty()) headers.emplace_back("bun-jobs-id", *signed_id);
    }
    string data = head(status, headers, text.size());
    if (req.method != "HEAD") data += text;
    out->write(data);
  }

  void json(int status, const Value& body, const std::optional<string>& signed_id = std::nullopt) {
    send(status, body, signed_id, "application/json");
  }

  void problem(int status, const string& code, const std::optional<string>& signed_id, Value extras,
               const std::vector<std::pair<string, string>>& headers = {}) {
    Value body = Value::obj({{"type", Value::str("urn:bun-jobs:error:" + code)},
                             {"title", Value::str(title(code))},
                             {"status", Value::integer(status)},
                             {"code", Value::str(code)}});
    for (std::size_t i = 0; i < extras.keys.size(); ++i) body.set(extras.keys[i], extras.items[i]);
    send(status, body, signed_id, "application/problem+json", headers);
  }

  void refuse(int status, const string& code, const std::optional<string>& signed_id, const string& detail) {
    problem(status, code, signed_id, Value::obj({{"detail", Value::str(detail)}}));
  }

  void start_stream(const string& format, const string& reply) {
    std::vector<std::pair<string, string>> headers = {
        {"content-type", format == "sse" ? "text/event-stream; charset=utf-8" : "application/x-ndjson; charset=utf-8"},
        {"cache-control", "no-cache, no-transform"},
        {"x-accel-buffering", "no"},
        {"bun-jobs-protocol", "1"}};
    if (!reply.empty()) headers.emplace_back("bun-jobs-id", reply);
    out->write(head(200, headers, std::nullopt));
  }

  void end_stream() {
    if (!out->write("0\r\n\r\n")) close = true;
  }

  /// Reads the body: false on a broken connection, `too_large` past the limit.
  bool read_body(string& body, bool& too_large) {
    body_read = true;
    too_large = false;
    const auto max = static_cast<std::size_t>(config().max_body_bytes);
    const auto encoding = req.header("transfer-encoding");
    if (encoding && encoding->find("chunked") != string::npos) {
      for (;;) {
        const string size_line = input.line(1024);
        char* end = nullptr;
        const unsigned long size = std::strtoul(size_line.c_str(), &end, 16);
        if (end == size_line.c_str()) return false;
        if (size == 0) {
          for (;;) {
            const string trailer = input.line(8192);
            if (trailer.empty() || trailer == "\r\n" || trailer == "\n") return true;
          }
        }
        if (body.size() + size > max) {
          too_large = close = true;
          return true;
        }
        if (!input.exact(size, body)) return false;
        input.line(16);
      }
    }
    const auto length_header = req.header("content-length");
    const string length_text = length_header ? trim(*length_header) : "0";
    const std::size_t length = all_digits(length_text) && length_text.size() < 19 ? std::stoull(length_text) : 0;
    if (length > max) {
      too_large = close = true;
      return true;
    }
    return input.exact(length, body);
  }
};

static string echoable(const std::optional<string>& id) { return id && is_id(*id) ? *id : ""; }

static string percent_decode(const string& text) {
  string out;
  for (std::size_t i = 0; i < text.size(); ++i) {
    if (text[i] == '%' && i + 2 < text.size() && crypto::hex_digit(text[i + 1]) >= 0 && crypto::hex_digit(text[i + 2]) >= 0) {
      out.push_back(static_cast<char>(crypto::hex_digit(text[i + 1]) << 4 | crypto::hex_digit(text[i + 2])));
      i += 2;
    } else {
      out.push_back(text[i] == '+' ? ' ' : text[i]);
    }
  }
  return out;
}

static std::optional<string> query_param(const std::optional<string>& query, const string& name) {
  if (!query) return std::nullopt;
  std::size_t start = 0;
  for (;;) {
    const std::size_t amp = query->find('&', start);
    const string pair = query->substr(start, amp == string::npos ? string::npos : amp - start);
    const std::size_t equals = pair.find('=');
    if (percent_decode(pair.substr(0, equals)) == name)
      return equals == string::npos ? string() : percent_decode(pair.substr(equals + 1));
    if (amp == string::npos) return std::nullopt;
    start = amp + 1;
  }
}

static void stream_invoke(Exchange& ex, const Value& envelope, const string& format, const string& reply) {
  sweep_streams();
  const string sid = envelope.s("id");
  auto log = std::make_shared<StreamLog>(sid);
  {
    std::lock_guard lock(streams_mutex);
    streams[sid] = log;
  }
  ex.start_stream(format, reply);
  auto reader = std::make_shared<Reader>();
  reader->out = ex.out;
  reader->format = format;
  log->attach(reader, 0);
  auto running = std::make_shared<RunningSet>();
  Pending stop;
  std::thread beat([&] {
    const auto every = std::chrono::milliseconds(std::min(config().heartbeat_ms, STREAM_HEARTBEAT_CAP_MS));
    std::unique_lock lock(stop.mutex);
    while (!stop.done.wait_for(lock, every, [&] { return stop.outcome.has_value(); })) {
      lock.unlock();
      std::vector<Value> now_running;
      {
        std::lock_guard listed(running->mutex);
        for (const auto& [id, since] : running->list) now_running.push_back(since);
      }
      log->write(Value::obj({{"op", Value::str("heartbeat")},
                             {"running", Value::arr(now_running)},
                             {"capacity", capacity()},
                             {"at", Value::integer(now())}}));
      lock.lock();
    }
  });
  const Value* jobs = envelope.get("jobs");
  std::vector<std::thread> threads;
  for (std::size_t index = 0; index < jobs->items.size(); ++index) {
    threads.emplace_back([&, index] {
      const Value& job = jobs->items[index];
      auto watch = std::make_shared<StreamWatch>(log, job, running);
      Value outcome = static_cast<int64_t>(index) < config().max_batch ? run_job(envelope, job, watch)
                                                                         : rejected(job, "BUSY", 0);
      {
        std::lock_guard lock(running->mutex);
        std::erase_if(running->list, [&](const auto& entry) { return entry.first == job.s("id"); });
      }
      // Lines already sent as frames are not sent twice.
      if (watch->streamed) outcome.remove("logs");
      outcome.set("at", Value::integer(now()));
      log->write(outcome);
    });
  }
  for (auto& thread : threads) thread.join();
  stop.complete(Value::null());
  beat.join();
  log->write(Value::obj({{"op", Value::str("close")}, {"code", Value::str("COMPLETE")}, {"at", Value::integer(now())}}));
  log->end();
  log->detach(reader);
  ex.end_stream();
}

static void handshake(Exchange& ex) {
  const Config& cfg = config();
  const auto header = ex.req.header("bun-jobs-signature");
  const auto id = ex.req.header("bun-jobs-id");
  std::optional<bool> authenticated;
  if (header) authenticated = !verify(std::nullopt, header, "request", cfg.secrets, now(), id, true).has_value();
  Value document = Value::obj({{"v", Value::integer(1)},
                               {"op", Value::str("handshake")},
                               {"protocols", Value::arr({Value::integer(1)})},
                               {"authenticated", authenticated ? Value::boolean(*authenticated) : Value::null()},
                               {"maxBatch", Value::integer(cfg.max_batch)},
                               {"maxDurationMs", Value::integer(cfg.max_duration_ms)},
                               {"now", Value::integer(now())}});
  if (authenticated != std::optional<bool>(true)) {
    ex.json(200, document);
    return;
  }
  Value features = Value::obj();
  for (const char* feature : {"cancel", "health", "canary", "replay-protection", "progress-stream", "stream-resume",
                              "idempotency", "fencing", "attempt-status"})
    features.set(feature, Value::str("v1"));
  std::vector<Value> names;
  for (const auto& [name, handler] : handlers()) names.push_back(Value::str(name));
  document.set("name", Value::str(cfg.name));
  document.set("runtime", Value::str("cpp/gcc-" + std::to_string(__GNUC__) + "." + std::to_string(__GNUC_MINOR__)));
  document.set("sdk", Value::str(SDK));
  document.set("names", Value::arr(names));
  document.set("maxBodyBytes", Value::integer(cfg.max_body_bytes));
  document.set("features", features);
  document.set("secretHash", Value::str(crypto::hex(crypto::sha256(cfg.secrets[0]))));
  ex.json(200, document, echoable(id));
}

static void reattach(Exchange& ex, const string& sid) {
  const auto id = ex.req.header("bun-jobs-id");
  const string after = trim(ex.req.header("last-event-id").value_or(""));
  if (!id || !is_id(*id)) {
    ex.refuse(401, "SIGNATURE_MISSING", std::nullopt, "A re-attach needs a bun-jobs-id");
    return;
  }
  const string last = after.empty() ? "0" : after;
  const string base = "BJ1-REATTACH\n" + sid + "\n" + last + "\n" + *id;
  if (const auto refused = verify(base, ex.req.header("bun-jobs-signature"), "request", config().secrets, now(), std::nullopt, true)) {
    ex.refuse(401, refused->code, std::nullopt, refused->detail);
    return;
  }
  sweep_streams();
  std::shared_ptr<StreamLog> log;
  {
    std::lock_guard lock(streams_mutex);
    const auto found = streams.find(sid);
    if (found != streams.end()) log = found->second;
  }
  const string format = negotiate_stream(ex.req.header("accept")).value_or("sse");
  const bool valid = last == "0" || (last.size() <= 16 && last[0] != '0' && all_digits(last));
  const int64_t from = valid ? std::stoll(last) : -1;
  if (!log || !valid || !log->holds(from)) {
    ex.refuse(404, "ATTEMPT_UNKNOWN", *id, "This executor does not hold that stream from there");
    return;
  }
  ex.start_stream(format, *id);
  auto reader = std::make_shared<Reader>();
  reader->out = ex.out;
  reader->format = format;
  if (log->attach(reader, from)) log->follow(reader);
  ex.end_stream();
}

static void dispatch(Exchange& ex, const Value& message, const string& reply) {
  const Value id = Value::str(message.s("id"));
  const Value* jobs_value = message.get("jobs");
  const std::vector<Value> empty;
  const std::vector<Value>& jobs = jobs_value && jobs_value->kind == Value::Kind::Arr ? jobs_value->items : empty;
  const string op = message.s("op");
  if (op == "invoke") {
    std::set<string> seen_ids;
    std::vector<Value> issues;
    for (std::size_t index = 0; index < jobs.size(); ++index)
      if (!seen_ids.insert(jobs[index].s("id")).second)
        issues.push_back(Value::obj({{"target", Value::str("body")},
                                     {"path", Value::str("jobs." + std::to_string(index) + ".id")},
                                     {"message", Value::str("A job id may appear once per invoke")}}));
    if (!issues.empty()) {
      ex.problem(400, "VALIDATION", reply, Value::obj({{"issues", Value::arr(issues)}}));
      return;
    }
    if (const auto format = negotiate_stream(ex.req.header("accept"))) {
      stream_invoke(ex, message, *format, reply);
      return;
    }
    std::vector<Value> outcomes(jobs.size());
    std::vector<std::thread> threads;
    for (std::size_t index = 0; index < jobs.size(); ++index)
      threads.emplace_back([&, index] {
        outcomes[index] = static_cast<int64_t>(index) < config().max_batch ? run_job(message, jobs[index], nullptr)
                                                                             : rejected(jobs[index], "BUSY", 0);
      });
    for (auto& thread : threads) thread.join();
    ex.json(200,
            Value::obj({{"v", Value::integer(1)},
                        {"op", Value::str("invoke-result")},
                        {"id", id},
                        {"now", Value::integer(now())},
                        {"outcomes", Value::arr(outcomes)},
                        {"capacity", capacity()}}),
            reply);
  } else if (op == "cancel") {
    ex.json(200,
            Value::obj({{"v", Value::integer(1)},
                        {"op", Value::str("cancel-result")},
                        {"id", id},
                        {"jobs", Value::arr(cancel_jobs(jobs, message.get("reason")))},
                        {"at", Value::integer(now())}}),
            reply);
  } else if (op == "ping") {
    ex.json(200,
            Value::obj({{"v", Value::integer(1)},
                        {"op", Value::str("pong")},
                        {"id", id},
                        {"capacity", capacity()},
                        {"at", Value::integer(now())}}),
            reply);
  } else if (op == "health") {
    const Value current = capacity();
    ex.json(200,
            Value::obj({{"v", Value::integer(1)},
                        {"op", Value::str("health-result")},
                        {"id", id},
                        {"ok", current.at("accepting")},
                        {"capacity", current},
                        {"checks", Value::arr()},
                        {"at", Value::integer(now())}}),
            reply);
  } else {
    std::vector<Value> statuses;
    for (const auto& reference : jobs) statuses.push_back(status_of(reference));
    ex.json(200,
            Value::obj({{"v", Value::integer(1)},
                        {"op", Value::str("status-result")},
                        {"id", id},
                        {"jobs", Value::arr(statuses)},
                        {"at", Value::integer(now())}}),
            reply);
  }
}

/// The protocol header, the size, the signature, JSON, the version, the schema, then the op.
static void post(Exchange& ex) {
  const Value unsupported =
      Value::obj({{"detail", Value::str("This executor speaks protocol 1")}, {"supported", Value::arr({Value::integer(1)})}});
  const auto version = ex.req.header("bun-jobs-protocol");
  if (version && trim(*version) != "1") {
    ex.close = true;
    ex.problem(400, "UNSUPPORTED_PROTOCOL", std::nullopt, unsupported);
    return;
  }
  string raw;
  bool too_large = false;
  if (!ex.read_body(raw, too_large)) {
    ex.close = true;
    return;
  }
  if (too_large) {
    ex.problem(413, "TOO_LARGE", std::nullopt,
               Value::obj({{"detail", Value::str("The body is larger than " + std::to_string(config().max_body_bytes) + " bytes")}}));
    return;
  }
  if (const auto refused = verify(raw, ex.req.header("bun-jobs-signature"), "request", config().secrets, now(), std::nullopt, true)) {
    Value extras = Value::obj({{"detail", Value::str(refused->detail)}});
    if (refused->skew_ms) extras.set("context", Value::obj({{"skewMs", Value::integer(*refused->skew_ms)}}));
    ex.problem(401, refused->code, std::nullopt, extras);
    return;
  }
  const string signed_id = echoable(ex.req.header("bun-jobs-id"));
  auto issue = [](const string& message) {
    return Value::arr({Value::obj({{"target", Value::str("body")}, {"path", Value::str("")}, {"message", Value::str(message)}})});
  };
  Value message;
  try {
    if (!json::valid_utf8(raw)) throw json::ParseError("Bad UTF-8");
    message = json::parse(raw);
  } catch (const json::ParseError&) {
    ex.problem(400, "VALIDATION", signed_id,
               Value::obj({{"detail", Value::str("The body is not UTF-8 JSON")}, {"issues", issue("Not valid JSON")}}));
    return;
  }
  const Value* v = message.get("v");
  if (v && v->is_num() && v->safe_int() != std::optional<int64_t>(1)) {
    ex.problem(400, "UNSUPPORTED_PROTOCOL", signed_id, unsupported);
    return;
  }
  if (!message.is_obj()) {
    ex.problem(400, "VALIDATION", signed_id,
               Value::obj({{"detail", Value::str("The message is not an object")}, {"issues", issue("Expected an object")}}));
    return;
  }
  const Value* op = message.get("op");
  const std::set<string> ops{"invoke", "cancel", "ping", "health", "status"};
  if (!op || !op->is_str() || !ops.count(op->text)) {
    const string what = op && op->is_str() ? "\"" + op->text + "\"" : "a message without an op";
    ex.refuse(400, "UNSUPPORTED_OP", signed_id, "This executor does not accept " + what);
    return;
  }
  const auto issues = validate(message);
  if (!issues.empty()) {
    ex.problem(400, "VALIDATION", signed_id,
               Value::obj({{"detail", Value::str("The message does not match its op's schema")}, {"issues", Value::arr(issues)}}));
    return;
  }
  const string reply = echoable(message.s("id"));
  dispatch(ex, message, reply.empty() ? signed_id : reply);
}

static void route(Exchange& ex) {
  const Config& cfg = config();
  const string& path = ex.req.path;
  const bool mounted = cfg.mount.empty() || path == cfg.mount || path.rfind(cfg.mount + "/", 0) == 0 ||
                       path == "/healthz" || path == "/readyz";
  if (!mounted) {
    ex.send(404,
            Value::obj({{"type", Value::str("about:blank")},
                        {"title", Value::str("Not Found")},
                        {"status", Value::integer(404)},
                        {"detail", Value::str("The remote executor is mounted at " + (cfg.mount.empty() ? string("/") : cfg.mount))}}),
            std::nullopt, "application/problem+json");
    return;
  }
  string method = ex.req.method;
  std::transform(method.begin(), method.end(), method.begin(), [](unsigned char c) { return std::toupper(c); });
  if (method == "GET" || method == "HEAD") {
    string trimmed = path;
    while (!trimmed.empty() && trimmed.back() == '/') trimmed.pop_back();
    const string segment = trimmed.substr(trimmed.rfind('/') == string::npos ? 0 : trimmed.rfind('/') + 1);
    if (const auto stream = query_param(ex.req.query, "stream")) {
      reattach(ex, *stream);
    } else if (segment == "healthz") {
      ex.json(200, Value::obj({{"ok", Value::boolean(true)}}));
    } else if (segment == "readyz") {
      bool is_draining, busy;
      {
        std::lock_guard lock(global_mutex);
        is_draining = draining;
        busy = in_flight >= cfg.max_concurrency;
      }
      if (is_draining)
        ex.json(503, Value::obj({{"ready", Value::boolean(false)}, {"reason", Value::str("draining")}}));
      else if (busy)
        ex.json(503, Value::obj({{"ready", Value::boolean(false)}, {"reason", Value::str("busy")}}));
      else
        ex.json(200, Value::obj({{"ready", Value::boolean(true)}}));
    } else {
      handshake(ex);
    }
    return;
  }
  if (method != "POST") {
    ex.close = true;
    ex.problem(405, "UNSUPPORTED_OP", std::nullopt,
               Value::obj({{"detail", Value::str("GET answers the handshake; every other operation is a POST")}}),
               {{"allow", "GET, HEAD, POST"}});
    return;
  }
  post(ex);
}

/// Reads one request's line and headers: 0 with `req` set, an error status, or -1 at the end of the connection.
static int read_head(Input& input, Request& req) {
  std::vector<string> lines;
  std::size_t size = 0;
  for (;;) {
    string line = input.line(65536);
    if (line.empty()) return lines.empty() ? -1 : 400;
    size += line.size();
    if (size > 65536 || lines.size() > 200) return 431;
    while (!line.empty() && (line.back() == '\n' || line.back() == '\r')) line.pop_back();
    if (line.empty()) {
      if (lines.empty()) continue;
      break;
    }
    lines.push_back(line);
  }
  const auto first = lines[0].find(' ');
  const auto second = first == string::npos ? string::npos : lines[0].find(' ', first + 1);
  if (second == string::npos) return 400;
  req.method = lines[0].substr(0, first);
  const string target = lines[0].substr(first + 1, second - first - 1);
  const string version = lines[0].substr(second + 1);
  for (std::size_t i = 1; i < lines.size(); ++i) {
    const auto colon = lines[i].find(':');
    if (colon == string::npos) return 400;
    string name = trim(lines[i].substr(0, colon));
    std::transform(name.begin(), name.end(), name.begin(), [](unsigned char c) { return std::tolower(c); });
    req.headers.emplace_back(name, trim(lines[i].substr(colon + 1)));
  }
  string connection = req.header("connection").value_or("");
  std::transform(connection.begin(), connection.end(), connection.begin(), [](unsigned char c) { return std::tolower(c); });
  if (connection.find("close") != string::npos)
    req.keep_alive = false;
  else if (connection.find("keep-alive") != string::npos)
    req.keep_alive = true;
  else
    req.keep_alive = version == "HTTP/1.1";
  const auto question = target.find('?');
  req.path = target.substr(0, question);
  if (question != string::npos) req.query = target.substr(question + 1);
  return 0;
}

static void serve_connection(int fd) {
  const int on = 1;
  setsockopt(fd, IPPROTO_TCP, TCP_NODELAY, &on, sizeof on);
  auto out = std::make_shared<Out>();
  out->fd = fd;
  Input input(fd);
  for (;;) {
    Request req;
    const int status = read_head(input, req);
    if (status < 0) break;
    if (status > 0) {
      out->write("HTTP/1.1 " + std::to_string(status) + " " + reason_phrase(status) +
                 "\r\ncontent-length: 0\r\nconnection: close\r\n\r\n");
      break;
    }
    {
      std::lock_guard lock(global_mutex);
      ++open_requests;
    }
    Exchange ex{std::move(req), input, out};
    ex.close = !ex.req.keep_alive;
    bool failed = false;
    try {
      route(ex);
    } catch (const std::exception& error) {
      std::fprintf(stderr, "request failed: %s\n", error.what());
      failed = true;
      if (!ex.answered) {
        ex.close = true;
        ex.refuse(500, "INTERNAL", std::nullopt, "The executor failed to answer");
      }
    }
    // A body nobody read would be taken for the next request.
    const bool close = ex.close || failed || (!ex.body_read && ex.req.has_body());
    {
      std::lock_guard lock(global_mutex);
      --open_requests;
      released.notify_all();
    }
    if (close) break;
  }
  ::shutdown(fd, SHUT_RDWR);
  ::close(fd);
}

// ── The self-test and the server ────────────────────────────────────────

static volatile std::sig_atomic_t terminated = 0;

extern "C" void on_term(int) { terminated = 1; }

#include "tcp.hpp"

static void self_test() {
  const string text((std::istreambuf_iterator<char>(std::cin)), std::istreambuf_iterator<char>());
  const Value input = json::parse(text);
  auto list = [&](const char* key) {
    const Value* v = input.get(key);
    return v ? v->items : std::vector<Value>();
  };
  auto secrets_of = [](const Value& v) {
    std::vector<string> out;
    if (const Value* secrets = v.get("secrets"))
      for (const auto& s : secrets->items) out.push_back(s.text);
    return out;
  };
  auto optional_string = [](const Value& v, const char* key) -> std::optional<string> {
    const Value* field = v.get(key);
    return field && field->is_str() ? std::optional<string>(field->text) : std::nullopt;
  };
  std::vector<Value> signs, verifies, hashes, frames;
  for (const auto& v : list("sign"))
    signs.push_back(Value::str(sign(optional_string(v, "body"), v.s("direction"), secrets_of(v), v.n("t") * 1000, v.s("id"))));
  for (const auto& v : list("verify")) {
    const auto refused = verify(optional_string(v, "body"), optional_string(v, "header"), v.s("direction"), secrets_of(v),
                                v.n("nowMs"), optional_string(v, "id"), false);
    verifies.push_back(Value::str(refused ? refused->code : "OK"));
  }
  for (const auto& secret : list("secretHash")) hashes.push_back(Value::str(crypto::hex(crypto::sha256(secret.text))));
  for (const auto& v : list("frames"))
    frames.push_back(Value::str(frame(v.s("sid"), v.n("seq"), v.s("json"), v.s("secret"), v.s("dir"), v.n("ack"))));
  Value answer = Value::obj({{"sign", Value::arr(signs)},
                             {"verify", Value::arr(verifies)},
                             {"secretHash", Value::arr(hashes)},
                             {"frames", Value::arr(frames)}});
  if (input.has("binary")) tcp::self_test(input, answer);
  std::cout << answer.write() << std::endl;
}

/// Stops taking work, waits for the attempts and answers in progress, then exits 0.
[[noreturn]] static void drain() {
  const auto deadline = std::chrono::steady_clock::now() + std::chrono::milliseconds(config().drain_grace_ms);
  {
    std::unique_lock lock(global_mutex);
    draining = true;
    // Every attempt finished and every answer sent, its stream's included.
    released.wait_until(lock, deadline, [] { return in_flight == 0 && open_requests == 0; });
  }
  {
    std::lock_guard lock(streams_mutex);
    for (const auto& [sid, log] : streams) log->end();
  }
  std::cout.flush();
  std::_Exit(0);
}

int main(int argc, char** argv) {
  for (int i = 1; i < argc; ++i)
    if (string_view(argv[i]) == "--self-test") {
      self_test();
      return 0;
    }
  const Config& cfg = config();
  if (cfg.secrets.empty()) {
    std::fprintf(stderr, "EXECUTOR_SECRET is required: the secret shared with the workers\n");
    return 2;
  }
  if (std::any_of(cfg.secrets.begin(), cfg.secrets.end(), [](const string& key) { return key.size() < 32; })) {
    std::fprintf(stderr, "EXECUTOR_SECRET: each key must be at least 32 bytes\n");
    return 2;
  }
  std::signal(SIGPIPE, SIG_IGN);
  struct sigaction action {};
  action.sa_handler = on_term;
  sigemptyset(&action.sa_mask);
  sigaction(SIGTERM, &action, nullptr);
  if (text_env("EXECUTOR_BINDING", "http") == "tcp") return tcp::serve();

  addrinfo hints{};
  hints.ai_family = AF_UNSPEC;
  hints.ai_socktype = SOCK_STREAM;
  hints.ai_flags = AI_PASSIVE | AI_NUMERICSERV;
  addrinfo* found = nullptr;
  if (getaddrinfo(cfg.host.c_str(), std::to_string(cfg.port).c_str(), &hints, &found) != 0 || found == nullptr) {
    std::fprintf(stderr, "Cannot resolve %s\n", cfg.host.c_str());
    return 1;
  }
  const int listener = ::socket(found->ai_family, found->ai_socktype, found->ai_protocol);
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
  report(Value::obj({{"listening", Value::str("http://" + host + ":" + std::to_string(port) + (cfg.mount.empty() ? "/" : cfg.mount))},
                     {"pid", Value::integer(getpid())}}));
  std::thread([] {
    for (;;) {
      if (terminated) drain();
      std::this_thread::sleep_for(std::chrono::milliseconds(50));
    }
  }).detach();
  for (;;) {
    const int fd = ::accept(listener, nullptr, nullptr);
    if (fd < 0) continue;
    std::thread(serve_connection, fd).detach();
  }
}
