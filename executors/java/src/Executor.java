import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.URLDecoder;
import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Base64;
import java.util.HashMap;
import java.util.HashSet;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.regex.Pattern;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

/**
 * A reference remote executor for @bunnery/jobs in Java, protocol version 1
 * over HTTP ({@code http} and {@code http-stream}), on the JDK alone (Java 17
 * or later): {@code com.sun.net.httpserver}, {@code javax.crypto.Mac}, and
 * the small {@link Json} beside it.
 *
 * <pre>EXECUTOR_SECRET=change-me-to-a-long-random-secret java -cp build Executor</pre>
 *
 * Read it top to bottom: configuration and handlers, signing, the store,
 * attempts, streams, validation, then the HTTP routes.
 */
public final class Executor {
  private Executor() {}

  // ── Configuration ───────────────────────────────────────────────────

  static int integer(String name, int fallback, int min, int max) {
    String raw = System.getenv(name);
    if (raw == null || raw.isEmpty()) {
      return fallback;
    }
    try {
      int value = Integer.parseInt(raw);
      if (value >= min && value <= max) {
        return value;
      }
    } catch (NumberFormatException error) {
      // Refused below.
    }
    throw new IllegalArgumentException(name + " must be a whole number from " + min + " to " + max);
  }

  static final List<String> SECRETS = new ArrayList<>();
  static final String NAME = env("EXECUTOR_NAME", "java");
  static final String HOST = env("EXECUTOR_HOST", "127.0.0.1");
  static final String MOUNT = env("EXECUTOR_PATH", "/bun-jobs").replaceAll("/+$", "");
  static final int PORT = integer("EXECUTOR_PORT", 0, 0, 65_535);
  static final int HEARTBEAT_MS = integer("EXECUTOR_HEARTBEAT_MS", 5_000, 1_000, 60_000);
  static final int MAX_CONCURRENCY = integer("EXECUTOR_MAX_CONCURRENCY", 64, 1, 100_000);
  static final int MAX_BATCH = integer("EXECUTOR_MAX_BATCH", 1, 1, 1_000);
  static final int MAX_DURATION_MS = integer("EXECUTOR_MAX_DURATION_MS", 300_000, 1, 86_400_000);
  static final int MAX_BODY_BYTES = integer("EXECUTOR_MAX_BODY_BYTES", 1_048_576, 1_024, 1_073_741_824);
  static final int DRAIN_GRACE_MS = integer("EXECUTOR_DRAIN_GRACE_MS", 30_000, 0, 3_600_000);

  static final String SDK = "bunnery-reference-java/1";
  static final long IDEMPOTENCY_TTL_MS = 600_000;
  static final long RETRY_AFTER_MS = 1_000;
  static final long STREAM_HEARTBEAT_CAP_MS = 8_000;
  static final long RUNNING_GRACE_MS = 30_000;
  static final long STREAM_LINGER_MS = 60_000;
  static final long STREAM_RETAINED_BYTES = 1_048_576;
  static final long WINDOW_MS = 300_000;
  static final Pattern ID = Pattern.compile("[\\w.:~-]{1,200}");
  static final Pattern FENCE = Pattern.compile("\\S+:[0-9]{1,16}");
  static final String CANARY = "bun-jobs:canary";

  static String env(String name, String fallback) {
    String value = System.getenv(name);
    return value == null ? fallback : value;
  }

  static long now() {
    return System.currentTimeMillis();
  }

  /** Thrown by a handler to fail its job for good: never retried. */
  static final class UnrecoverableJobError extends Exception {
    private static final long serialVersionUID = 1L;

    UnrecoverableJobError(String message) {
      super(message);
    }
  }

  static final class JobTimeoutError extends Exception {
    private static final long serialVersionUID = 1L;

    JobTimeoutError(long ms) {
      super("Timed out after " + ms + "ms");
    }
  }

  static final class AbortError extends Exception {
    private static final long serialVersionUID = 1L;

    AbortError(String message) {
      super(message);
    }
  }

  /** An attempt's cancellation: set once cancelled or out of time, with its reason. */
  static final class Signal {
    private final CountDownLatch latch = new CountDownLatch(1);
    private final List<Runnable> listeners = new ArrayList<>();
    volatile Exception reason;

    boolean aborted() {
      return latch.getCount() == 0;
    }

    /** Sleeps up to {@code ms}; {@code true} when aborted meanwhile (then throw {@code reason}). */
    boolean waitFor(long ms) throws InterruptedException {
      return latch.await(ms, TimeUnit.MILLISECONDS);
    }

    void abort(Exception why) {
      List<Runnable> run;
      synchronized (this) {
        if (aborted()) {
          return;
        }
        reason = why;
        latch.countDown();
        run = new ArrayList<>(listeners);
        listeners.clear();
      }
      run.forEach(Runnable::run);
    }

    void onAbort(Runnable listener) {
      synchronized (this) {
        if (!aborted()) {
          listeners.add(listener);
          return;
        }
      }
      listener.run();
    }
  }

  /** What a handler is given. */
  interface Job {
    String id();

    String name();

    Object data();

    long attempt();

    void log(String line);

    void progress(Object value);
  }

  /** A job handler: returns the result (any JSON tree) or throws. */
  interface Handler {
    Object run(Job job, Signal signal) throws Exception;
  }

  static Object field(Object data, String key) {
    return data instanceof Map<?, ?> map ? map.get(key) : null;
  }

  static long longField(Object data, String key, long fallback) {
    return field(data, key) instanceof Json.Num num && num.safeLong() != null ? num.safeLong() : fallback;
  }

  /** The handlers, by job name. Replace them with your own. */
  static final Map<String, Handler> HANDLERS = new LinkedHashMap<>();

  static {
    HANDLERS.put("echo", (job, signal) -> job.data());
    HANDLERS.put(
        "progress",
        (job, signal) -> {
          job.progress(Json.Num.of(50));
          job.log("half way");
          return Map.of("done", true);
        });
    HANDLERS.put(
        "fail",
        (job, signal) -> {
          Object message = field(job.data(), "message");
          throw new Exception(message instanceof String text ? text : "failed");
        });
    HANDLERS.put(
        "fatal",
        (job, signal) -> {
          throw new UnrecoverableJobError("this job cannot succeed");
        });
    HANDLERS.put(
        "slow",
        (job, signal) -> {
          long ms = longField(job.data(), "ms", 60_000);
          Object every = field(job.data(), "everyMs");
          long everyMs = longField(job.data(), "everyMs", ms);
          long end = now() + ms;
          long step = 0;
          while (now() < end) {
            if (signal.waitFor(Math.min(everyMs, Math.max(0, end - now())))) {
              throw signal.reason;
            }
            if (every != null && now() < end) {
              job.progress(Json.Num.of(++step));
            }
          }
          return Map.of("slept", Json.Num.of(ms));
        });
  }

  // ── Signing ─────────────────────────────────────────────────────────

  static byte[] hmac(String key, byte[] payload) {
    try {
      Mac mac = Mac.getInstance("HmacSHA256");
      mac.init(new SecretKeySpec(key.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
      return mac.doFinal(payload);
    } catch (Exception error) {
      throw new IllegalStateException(error);
    }
  }

  static byte[] utf8(String text) {
    return text.getBytes(StandardCharsets.UTF_8);
  }

  static byte[] payloadOf(String t, String direction, byte[] body) {
    byte[] prefix = utf8(t + "." + ("request".equals(direction) ? "q" : "r") + ".");
    byte[] out = new byte[prefix.length + body.length];
    System.arraycopy(prefix, 0, out, 0, prefix.length);
    System.arraycopy(body, 0, out, prefix.length, body.length);
    return out;
  }

  static boolean isIdToken(byte[] body) {
    if (body.length == 0 || body.length > 200) {
      return false;
    }
    for (byte b : body) {
      if (b < 0) {
        return false;
      }
    }
    return ID.matcher(new String(body, StandardCharsets.US_ASCII)).matches();
  }

  /** Signs a body or, with {@code body} null, a bodyless request's id. The first secret signs. */
  static String sign(byte[] body, String direction, List<String> secrets, long nowMs, String id) {
    String t = Long.toString(Math.floorDiv(nowMs, 1000));
    byte[] signed = body == null ? utf8(id) : body;
    return "t=" + t + ",v1=" + HexFormat.of().formatHex(hmac(secrets.get(0), payloadOf(t, direction, signed)));
  }

  record Parsed(String t, List<byte[]> macs) {}

  static Parsed parseSignature(String header) {
    if (header == null || header.length() > 1024) {
      return null;
    }
    String t = null;
    List<byte[]> macs = new ArrayList<>();
    for (String element : header.split(",", -1)) {
      int equals = element.indexOf('=');
      if (equals < 0) {
        return null;
      }
      String name = element.substring(0, equals).trim();
      String value = element.substring(equals + 1).trim();
      if (name.equals("t")) {
        if (t != null || !value.matches("[0-9]{1,12}")) {
          return null;
        }
        t = value;
      } else if (name.equals("v1")) {
        if (!value.matches("[0-9a-fA-F]{64}") || macs.size() == 8) {
          return null;
        }
        macs.add(HexFormat.of().parseHex(value));
      } else if (!name.matches("[a-z][a-z0-9]*")) {
        return null;
      }
      // Another scheme's element (v2=) is skipped.
    }
    return t == null || macs.isEmpty() ? null : new Parsed(t, macs);
  }

  /** Each accepted signature's MAC, held until its {@code t} leaves the window. */
  static final Map<String, Long> SEEN = new HashMap<>();

  /** {@code null} when the signature verifies, else {@code {code, detail}}. */
  static String[] verify(byte[] body, String header, String direction, List<String> secrets, long nowMs, String id, boolean remember) {
    Parsed parsed = parseSignature(header);
    if (parsed == null) {
      return new String[] {"SIGNATURE_MISSING", "No bun-jobs-signature header, or one that does not parse"};
    }
    byte[] signed;
    if (body == null) {
      if (id == null || !ID.matcher(id).matches()) {
        return new String[] {"SIGNATURE_MISSING", "A bodyless request is signed over its bun-jobs-id, and it has none"};
      }
      signed = utf8(id);
    } else {
      signed = body;
      if (isIdToken(signed)) {
        return new String[] {"SIGNATURE_INVALID", "A body that is a bare id token is refused"};
      }
    }
    byte[] payload = payloadOf(parsed.t(), direction, signed);
    boolean matched = false;
    String nonce = "";
    for (int index = 0; index < secrets.size() && !matched; index++) {
      byte[] expected = hmac(secrets.get(index), payload);
      if (index == 0) {
        nonce = HexFormat.of().formatHex(expected);
      }
      for (byte[] sent : parsed.macs()) {
        if (MessageDigest.isEqual(expected, sent)) {
          matched = true;
        }
      }
    }
    if (!matched) {
      return new String[] {"SIGNATURE_INVALID", "The signature matches no configured key"};
    }
    long t = Long.parseLong(parsed.t());
    long skew = nowMs - t * 1000;
    if (Math.abs(skew) > WINDOW_MS) {
      return new String[] {"SIGNATURE_TIMESTAMP", "The signature is " + Math.round(skew / 1000.0) + " s from this clock", Long.toString(skew)};
    }
    if (remember) {
      synchronized (SEEN) {
        SEEN.values().removeIf(until -> until <= nowMs);
        if (SEEN.containsKey(nonce)) {
          return new String[] {"REPLAYED", "This signature was already used"};
        }
        SEEN.put(nonce, t * 1000 + WINDOW_MS + 1);
      }
    }
    return null;
  }

  static String frame(String sid, long seq, String json, String secret, String dir, long ack) {
    byte[] mac = hmac(secret, utf8("BJ1\n" + sid + "\n" + dir + "\n" + seq + "\n" + ack + "\n" + json));
    return "BJ1 " + seq + " " + ack + " " + Base64.getUrlEncoder().withoutPadding().encodeToString(mac) + " " + json;
  }

  static String sha256Hex(String text) {
    try {
      return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(utf8(text)));
    } catch (Exception error) {
      throw new IllegalStateException(error);
    }
  }

  // ── The store, the attempts, the streams ────────────────────────────

  /** One lock for the decisions that must not interleave: slots, fences, records. */
  static final Object LOCK = new Object();

  record Entry(Object value, long expiresAt) {}

  static final Map<String, Entry> STORE = new HashMap<>();
  static final Map<String, Signal> CONTROLLERS = new ConcurrentHashMap<>();
  static final Map<String, CompletableFuture<Map<String, Object>>> IN_PROGRESS = new HashMap<>();
  static final Map<String, Set<Watch>> WATCHERS = new ConcurrentHashMap<>();
  static final Map<String, StreamLog> STREAMS = new ConcurrentHashMap<>();
  static int inFlight = 0;
  static volatile boolean draining = false;
  static int open = 0;
  static volatile Runnable onRelease = () -> {};

  static Object storeGet(String key, long at) {
    Entry entry = STORE.get(key);
    if (entry == null || entry.expiresAt() <= at) {
      STORE.remove(key);
      return null;
    }
    return entry.value();
  }

  static String attemptId(String ns, String queue, String job, long attempt) {
    return Json.write(List.of(ns, queue, job, Json.Num.of(attempt)));
  }

  static long fenceAt(String fence) {
    return Long.parseLong(fence.substring(fence.lastIndexOf(':') + 1));
  }

  /** Negative when {@code a} is the older claim; {@code null} when two claims at one instant cannot be ordered. */
  static Long compareFences(String a, String b) {
    if (a.equals(b)) {
      return 0L;
    }
    long left = fenceAt(a);
    long right = fenceAt(b);
    return left == right ? null : left - right;
  }

  static Map<String, Object> capacity() {
    synchronized (LOCK) {
      Map<String, Object> out = new LinkedHashMap<>();
      out.put("inFlight", Json.Num.of(inFlight));
      out.put("max", Json.Num.of(MAX_CONCURRENCY));
      out.put("accepting", !draining && inFlight < MAX_CONCURRENCY);
      return out;
    }
  }

  @SafeVarargs
  static Map<String, Object> object(Map.Entry<String, Object>... entries) {
    Map<String, Object> out = new LinkedHashMap<>();
    for (Map.Entry<String, Object> entry : entries) {
      out.put(entry.getKey(), entry.getValue());
    }
    return out;
  }

  static Map.Entry<String, Object> kv(String key, Object value) {
    return new java.util.AbstractMap.SimpleImmutableEntry<>(key, value);
  }

  static String str(Map<String, Object> map, String key) {
    return (String) map.get(key);
  }

  static long num(Map<String, Object> map, String key) {
    return ((Json.Num) map.get(key)).safeLong();
  }

  static Map<String, Object> rejected(Map<String, Object> job, String code, Long retryAfter) {
    Map<String, Object> out =
        object(kv("op", "rejected"), kv("job", job.get("id")), kv("attempt", job.get("attempt")), kv("fence", job.get("fence")), kv("code", code));
    if (retryAfter != null) {
      out.put("retryAfterMs", Json.Num.of(retryAfter));
    }
    return out;
  }

  static Map<String, Object> serializeError(Throwable error) {
    String name = error.getClass().getSimpleName();
    if (name.equals("Exception") || name.isEmpty()) {
      name = "Error";
    }
    return object(kv("name", name), kv("message", error.getMessage() == null ? "" : error.getMessage()));
  }

  static long budgetOf(Map<String, Object> envelope, Map<String, Object> job) {
    long budget = MAX_DURATION_MS;
    if (job.get("timeoutMs") != null) {
      long timeout = num(job, "timeoutMs");
      if (timeout > 0 && timeout < budget) {
        budget = timeout;
      }
    }
    return Math.max(0, Math.min(budget, num(envelope, "deadlineAt") - num(envelope, "now")));
  }

  /** Hears an attempt start and its progress and logs, for a stream. */
  interface Watch {
    void started(boolean duplicate);

    void event(String kind, Object value, long at);
  }

  static final Object OUT = new Object();

  static void report(Map<String, Object> line) {
    synchronized (OUT) {
      System.out.println(Json.write(line));
      System.out.flush();
    }
  }

  /** Runs one attempt in a reserved slot; answers at the first of its return, its time, or a cancel. */
  static Map<String, Object> execute(Map<String, Object> envelope, Map<String, Object> job, Handler handler, Runnable release) throws Exception {
    String ref = attemptId(str(envelope, "namespace"), str(envelope, "queue"), str(job, "id"), num(job, "attempt"));
    Signal signal = new Signal();
    CONTROLLERS.put(ref, signal);
    Set<Watch> heard = WATCHERS.computeIfAbsent(ref, key -> ConcurrentHashMap.newKeySet());
    heard.forEach(watch -> watch.started(false));
    long started = now();
    List<Object> logs = new ArrayList<>();
    Object[] progress = {null};
    boolean[] over = {false};
    report(object(kv("ran", job.get("name")), kv("job", job.get("id")), kv("attempt", job.get("attempt")), kv("at", Json.Num.of(started))));
    Job api =
        new Job() {
          public String id() {
            return str(job, "id");
          }

          public String name() {
            return str(job, "name");
          }

          public Object data() {
            return job.get("data");
          }

          public long attempt() {
            return num(job, "attempt");
          }

          public void log(String line) {
            synchronized (logs) {
              if (!over[0]) {
                long at = now();
                logs.add(object(kv("at", Json.Num.of(at)), kv("line", line)));
                heard.forEach(watch -> watch.event("log", line, at));
              }
            }
          }

          public void progress(Object value) {
            synchronized (logs) {
              if (!over[0]) {
                progress[0] = value == null ? new Json.Num("0") : value;
                heard.forEach(watch -> watch.event("progress", value, now()));
              }
            }
          }
        };
    CompletableFuture<Map<String, Object>> settled = new CompletableFuture<>();
    java.util.function.Supplier<Map<String, Object>> base =
        () -> {
          synchronized (logs) {
            Map<String, Object> out =
                object(kv("job", job.get("id")), kv("attempt", job.get("attempt")), kv("fence", job.get("fence")), kv("durationMs", Json.Num.of(now() - started)));
            if (progress[0] != null) {
              out.put("progress", progress[0]);
            }
            if (!logs.isEmpty()) {
              out.put("logs", new ArrayList<>(logs));
            }
            return out;
          }
        };
    java.util.function.Function<Throwable, Map<String, Object>> failure =
        error -> {
          Map<String, Object> out = object(kv("op", "fail"));
          out.putAll(base.get());
          out.put("status", error instanceof UnrecoverableJobError ? "failed-fatal" : "failed");
          out.put("error", serializeError(error));
          return out;
        };
    java.util.function.Consumer<Map<String, Object>> settle =
        outcome -> {
          synchronized (logs) {
            if (settled.isDone()) {
              return;
            }
            over[0] = true;
            settled.complete(outcome);
          }
        };
    long ms = budgetOf(envelope, job);
    if (ms <= 0) {
      signal.abort(new JobTimeoutError(0));
    }
    signal.onAbort(() -> settle.accept(failure.apply(signal.reason)));
    var timer = Executors.newSingleThreadScheduledExecutor(Executor::daemon);
    timer.schedule(() -> signal.abort(new JobTimeoutError(ms)), ms, TimeUnit.MILLISECONDS);
    Thread worker =
        daemon(
            () -> {
              try {
                if (signal.aborted()) {
                  return;
                }
                Object result = handler.run(api, signal);
                Map<String, Object> out = object(kv("op", "result"));
                out.putAll(base.get());
                out.put("status", "completed");
                if (result != null) {
                  out.put("result", Json.parse(Json.write(result)));
                }
                settle.accept(out);
              } catch (Throwable error) {
                settle.accept(failure.apply(error));
              } finally {
                release.run();
                CONTROLLERS.remove(ref, signal);
              }
            });
    worker.start();
    Map<String, Object> outcome = settled.get();
    timer.shutdownNow();
    WATCHERS.remove(ref, heard);
    return outcome;
  }

  static Thread daemon(Runnable run) {
    Thread thread = new Thread(run);
    thread.setDaemon(true);
    return thread;
  }

  static final Handler CANARY_HANDLER =
      (job, signal) -> {
        Object data = job.data();
        Long steps = bounded(field(data, "steps"), 3, 10);
        Long stepMs = bounded(field(data, "stepMs"), 100, 1_000);
        Object nonce = field(data, "nonce");
        if (!(data instanceof Map) || !(nonce instanceof String text) || text.length() > 128 || steps == null || stepMs == null) {
          throw new UnrecoverableJobError("A canary's data is { nonce: string (≤ 128), steps?: 0–10, stepMs?: 0–1000 }");
        }
        for (long step = 1; step <= steps; step++) {
          signal.waitFor(stepMs);
          job.progress(Json.Num.of(Math.round(step * 100.0 / steps)));
        }
        job.log("canary " + text);
        return object(kv("nonce", text), kv("checks", List.of()));
      };

  static Long bounded(Object value, long fallback, long max) {
    if (value == null) {
      return fallback;
    }
    Long whole = value instanceof Json.Num num ? num.safeLong() : null;
    return whole != null && whole >= 0 && whole <= max ? whole : null;
  }

  /** One job of an invoke: refused, joined, answered from memory, or run. */
  static Map<String, Object> runJob(Map<String, Object> envelope, Map<String, Object> job, Watch watch) throws Exception {
    String name = str(job, "name");
    boolean isRun = "run".equals(envelope.get("kind"));
    boolean isCanary = !isRun && name.equals(CANARY);
    Handler handler = isRun ? null : isCanary ? CANARY_HANDLER : HANDLERS.get(name);
    if (handler == null) {
      String what = isRun ? "run handler for runner \"" + name + "\"" : "handler for \"" + name + "\"";
      return object(
          kv("op", "fail"),
          kv("job", job.get("id")),
          kv("attempt", job.get("attempt")),
          kv("fence", job.get("fence")),
          kv("status", "handler-not-found"),
          kv("error", object(kv("name", "HandlerNotFoundError"), kv("message", "No " + what + " on this executor"))));
    }
    String ref = attemptId(str(envelope, "namespace"), str(envelope, "queue"), str(job, "id"), num(job, "attempt"));
    String key = str(job, "idempotencyKey");
    CompletableFuture<Map<String, Object>> joined;
    CompletableFuture<Map<String, Object>> pending = new CompletableFuture<>();
    Set<Watch> heard = null;
    synchronized (LOCK) {
      joined = isCanary ? null : IN_PROGRESS.get(key);
      if (joined != null) {
        heard = watch == null ? null : WATCHERS.get(ref);
        if (heard != null) {
          heard.add(watch);
        }
      } else if (draining) {
        return rejected(job, "DRAINING", 0L);
      } else if (inFlight >= MAX_CONCURRENCY) {
        return rejected(job, "BUSY", RETRY_AFTER_MS);
      } else {
        inFlight++;
        if (!isCanary) {
          IN_PROGRESS.put(key, pending);
        }
      }
    }
    if (joined != null) {
      // A redelivery of an attempt in progress here joins it, holding no slot.
      if (watch != null) {
        watch.started(true);
      }
      try {
        Map<String, Object> out = new LinkedHashMap<>(joined.get());
        out.put("job", job.get("id"));
        out.put("attempt", job.get("attempt"));
        return out;
      } finally {
        if (heard != null) {
          heard.remove(watch);
        }
      }
    }
    boolean[] released = {false};
    Runnable release =
        () -> {
          synchronized (LOCK) {
            if (released[0]) {
              return;
            }
            released[0] = true;
            inFlight--;
          }
          onRelease.run();
        };
    try {
      Map<String, Object> outcome = runReserved(envelope, job, handler, release, watch, ref, isCanary);
      pending.complete(outcome);
      return outcome;
    } catch (Exception error) {
      pending.completeExceptionally(error);
      throw error;
    } finally {
      synchronized (LOCK) {
        IN_PROGRESS.remove(key, pending);
      }
    }
  }

  static Map<String, Object> runReserved(
      Map<String, Object> envelope, Map<String, Object> job, Handler handler, Runnable release, Watch watch, String ref, boolean isCanary)
      throws Exception {
    Runnable subscribe =
        () -> {
          if (watch != null) {
            WATCHERS.computeIfAbsent(ref, k -> ConcurrentHashMap.newKeySet()).add(watch);
          }
        };
    // The canary writes nothing durable, so it is neither fenced nor remembered.
    if (isCanary) {
      subscribe.run();
      return execute(envelope, job, handler, release);
    }
    long at = now();
    String fenceKey = "f:" + Json.write(List.of(envelope.get("namespace"), envelope.get("queue"), job.get("id")));
    String attemptKey = "a:" + str(job, "idempotencyKey");
    String fence = str(job, "fence");
    synchronized (LOCK) {
      String stored = (String) storeGet(fenceKey, at);
      Long order = stored == null ? null : compareFences(fence, stored);
      if (order != null && order < 0) {
        release.run();
        return rejected(job, "STALE_FENCE", null);
      }
      // Two claims at one instant cannot be ordered: let through, never stored.
      if (stored == null || order != null) {
        STORE.put(fenceKey, new Entry(fence, at + IDEMPOTENCY_TTL_MS));
      }
      @SuppressWarnings("unchecked")
      Map<String, Object> before = (Map<String, Object>) storeGet(attemptKey, at);
      if (before != null && "done".equals(before.get("kind"))) {
        release.run();
        @SuppressWarnings("unchecked")
        Map<String, Object> out = new LinkedHashMap<>((Map<String, Object>) before.get("outcome"));
        out.put("job", job.get("id"));
        out.put("attempt", job.get("attempt"));
        return out;
      }
      long runningUntil = at + budgetOf(envelope, job) + RUNNING_GRACE_MS;
      STORE.put(attemptKey, new Entry(Map.of("kind", "running"), runningUntil));
      STORE.put("s:" + ref, new Entry(str(job, "idempotencyKey"), Math.max(runningUntil, at + IDEMPOTENCY_TTL_MS)));
    }
    subscribe.run();
    Map<String, Object> outcome = execute(envelope, job, handler, release);
    Map<String, Object> retained = new LinkedHashMap<>(outcome);
    retained.remove("job");
    retained.remove("attempt");
    long done = now();
    synchronized (LOCK) {
      STORE.put(attemptKey, new Entry(object(kv("kind", "done"), kv("outcome", retained)), done + IDEMPOTENCY_TTL_MS));
      STORE.put("s:" + ref, new Entry(str(job, "idempotencyKey"), done + IDEMPOTENCY_TTL_MS));
    }
    return outcome;
  }

  @SuppressWarnings("unchecked")
  static Map<String, Object> statusOf(Map<String, Object> ref) {
    Map<String, Object> queue = (Map<String, Object>) ref.get("queue");
    Map<String, Object> out =
        object(kv("queue", object(kv("ns", queue.get("ns")), kv("queue", queue.get("queue")))), kv("job", ref.get("job")), kv("attempt", ref.get("attempt")));
    String key = attemptId(str(queue, "ns"), str(queue, "queue"), str(ref, "job"), num(ref, "attempt"));
    Map<String, Object> record;
    synchronized (LOCK) {
      String alias = (String) storeGet("s:" + key, now());
      record = alias == null ? null : (Map<String, Object>) storeGet("a:" + alias, now());
    }
    if (record != null && "done".equals(record.get("kind"))) {
      out.put("state", "done");
      out.put("outcome", record.get("outcome"));
    } else if (record != null || CONTROLLERS.containsKey(key)) {
      out.put("state", "running");
    } else {
      out.put("state", "unknown");
    }
    return out;
  }

  @SuppressWarnings("unchecked")
  static List<Object> cancelJobs(List<Object> refs, Object reason) {
    List<Object> out = new ArrayList<>();
    for (Object item : refs) {
      Map<String, Object> ref = (Map<String, Object>) item;
      Map<String, Object> queue = (Map<String, Object>) ref.get("queue");
      Signal signal = CONTROLLERS.get(attemptId(str(queue, "ns"), str(queue, "queue"), str(ref, "job"), num(ref, "attempt")));
      boolean cancelled = signal != null && !signal.aborted();
      if (cancelled) {
        signal.abort(new AbortError("Cancelled by the gateway" + (reason == null ? "" : " (" + reason + ")")));
      }
      out.add(
          object(
              kv("queue", object(kv("ns", queue.get("ns")), kv("queue", queue.get("queue")))),
              kv("job", ref.get("job")),
              kv("attempt", ref.get("attempt")),
              kv("cancelled", cancelled)));
    }
    return out;
  }

  /** One answer a stream writes to. */
  static final class Reader {
    final OutputStream out;
    final String format;
    volatile boolean dead;

    Reader(OutputStream out, String format) {
      this.out = out;
      this.format = format;
    }

    void write(String text) {
      if (dead) {
        return;
      }
      try {
        out.write(utf8(text));
        out.flush();
      } catch (IOException error) {
        dead = true;
      }
    }
  }

  static String chunk(String format, long seq, String op, String line) {
    return format.equals("sse") ? "id: " + seq + "\nevent: " + op + "\ndata: " + line + "\n\n" : line + "\n";
  }

  /** One streamed invoke's frames, numbered and MAC'd, kept a minute for a re-attach. */
  static final class StreamLog {
    final String sid;
    long seq;
    final List<Object[]> frames = new ArrayList<>();
    long bytes;
    long dropped;
    final Set<Reader> readers = new LinkedHashSet<>();
    volatile Long endedAt;
    final CountDownLatch ended = new CountDownLatch(1);

    StreamLog(String sid) {
      this.sid = sid;
    }

    synchronized void write(Map<String, Object> message) {
      if (endedAt != null) {
        return;
      }
      seq++;
      String op = (String) message.get("op");
      String line = frame(sid, seq, Json.write(message), SECRETS.get(0), "e", 0);
      frames.add(new Object[] {seq, op, line});
      bytes += line.length();
      while (bytes > STREAM_RETAINED_BYTES && frames.size() > 1) {
        Object[] gone = frames.remove(0);
        bytes -= ((String) gone[2]).length();
        dropped = (Long) gone[0];
      }
      for (Reader reader : readers) {
        reader.write(chunk(reader.format, seq, op, line));
      }
    }

    synchronized void end() {
      if (endedAt == null) {
        endedAt = now();
      }
      ended.countDown();
    }

    synchronized boolean attach(Reader reader, long after) {
      if (after > seq || after < dropped) {
        return false;
      }
      if (reader.format.equals("sse")) {
        reader.write(": open\n\n");
      }
      for (Object[] entry : frames) {
        if ((Long) entry[0] > after) {
          reader.write(chunk(reader.format, (Long) entry[0], (String) entry[1], (String) entry[2]));
        }
      }
      if (endedAt == null) {
        readers.add(reader);
      }
      return true;
    }

    void follow(Reader reader) throws InterruptedException {
      while (!ended.await(200, TimeUnit.MILLISECONDS) && !reader.dead) {
        // Held open until the stream ends or its reader goes.
      }
      synchronized (this) {
        readers.remove(reader);
      }
    }
  }

  static void sweepStreams() {
    long at = now();
    STREAMS.values().removeIf(log -> log.endedAt != null && at - log.endedAt > STREAM_LINGER_MS);
  }

  static String negotiateStream(String accept) {
    if (accept == null || accept.isEmpty()) {
      return null;
    }
    Map<String, Double> weights = new HashMap<>(Map.of("text/event-stream", 0.0, "application/x-ndjson", 0.0, "application/json", 0.0));
    for (String range : accept.split(",")) {
      String[] parts = range.split(";");
      String type = parts[0].trim().toLowerCase();
      double q = 1;
      for (int index = 1; index < parts.length; index++) {
        String[] param = parts[index].split("=", 2);
        if (param[0].trim().equalsIgnoreCase("q")) {
          try {
            q = param.length > 1 ? Double.parseDouble(param[1].trim()) : 0;
          } catch (NumberFormatException error) {
            q = 0;
          }
          if (!(q >= 0 && q <= 1)) {
            q = 0;
          }
        }
      }
      if (weights.containsKey(type)) {
        weights.put(type, Math.max(weights.get(type), q));
      }
    }
    double sse = weights.get("text/event-stream");
    double ndjson = weights.get("application/x-ndjson");
    double json = weights.get("application/json");
    if (sse > 0 && sse >= ndjson && sse > json) {
      return "sse";
    }
    return ndjson > 0 && ndjson > json ? "ndjson" : null;
  }

  @SuppressWarnings("unchecked")
  static void streamInvoke(HttpExchange exchange, Map<String, Object> envelope, String format, String reply) throws Exception {
    sweepStreams();
    String sid = str(envelope, "id");
    StreamLog log = new StreamLog(sid);
    STREAMS.put(sid, log);
    startStream(exchange, format, reply);
    Reader reader = new Reader(exchange.getResponseBody(), format);
    log.attach(reader, 0);
    Map<String, Object> running = new ConcurrentHashMap<>();
    var beat = Executors.newSingleThreadScheduledExecutor(Executor::daemon);
    long every = Math.min(HEARTBEAT_MS, STREAM_HEARTBEAT_CAP_MS);
    beat.scheduleAtFixedRate(
        () -> log.write(object(kv("op", "heartbeat"), kv("running", new ArrayList<>(running.values())), kv("capacity", capacity()), kv("at", Json.Num.of(now())))),
        every,
        every,
        TimeUnit.MILLISECONDS);
    List<Object> jobs = (List<Object>) envelope.get("jobs");
    List<Thread> threads = new ArrayList<>();
    for (int index = 0; index < jobs.size(); index++) {
      Map<String, Object> job = (Map<String, Object>) jobs.get(index);
      int position = index;
      Thread thread =
          daemon(
              () -> {
                long[] pseq = {0};
                boolean[] streamed = {false};
                Watch watch =
                    new Watch() {
                      public void started(boolean duplicate) {
                        streamed[0] = true;
                        running.put(str(job, "id"), object(kv("job", job.get("id")), kv("attempt", job.get("attempt")), kv("since", Json.Num.of(now()))));
                        Map<String, Object> message =
                            object(kv("op", "accepted"), kv("job", job.get("id")), kv("attempt", job.get("attempt")), kv("fence", job.get("fence")));
                        if (duplicate) {
                          message.put("duplicate", true);
                        }
                        message.put("at", Json.Num.of(now()));
                        log.write(message);
                      }

                      public void event(String kind, Object value, long at) {
                        if (kind.equals("progress")) {
                          log.write(
                              object(
                                  kv("op", "progress"),
                                  kv("job", job.get("id")),
                                  kv("attempt", job.get("attempt")),
                                  kv("pseq", Json.Num.of(++pseq[0])),
                                  kv("progress", value),
                                  kv("at", Json.Num.of(at))));
                        } else {
                          log.write(
                              object(
                                  kv("op", "log"),
                                  kv("job", job.get("id")),
                                  kv("attempt", job.get("attempt")),
                                  kv("level", "info"),
                                  kv("message", value),
                                  kv("at", Json.Num.of(at))));
                        }
                      }
                    };
                Map<String, Object> outcome;
                try {
                  outcome = position < MAX_BATCH ? runJob(envelope, job, watch) : rejected(job, "BUSY", 0L);
                } catch (Exception error) {
                  error.printStackTrace();
                  return;
                }
                running.remove(str(job, "id"));
                Map<String, Object> sent = new LinkedHashMap<>(outcome);
                if (streamed[0]) {
                  // Lines already sent as frames are not sent twice.
                  sent.remove("logs");
                }
                sent.put("at", Json.Num.of(now()));
                log.write(sent);
              });
      threads.add(thread);
      thread.start();
    }
    for (Thread thread : threads) {
      thread.join();
    }
    beat.shutdownNow();
    log.write(object(kv("op", "close"), kv("code", "COMPLETE"), kv("at", Json.Num.of(now()))));
    log.end();
    synchronized (log) {
      log.readers.remove(reader);
    }
    exchange.close();
  }

  // ── Validation ──────────────────────────────────────────────────────

  @SuppressWarnings("unchecked")
  static List<Object> validate(Map<String, Object> message) {
    List<Object> issues = new ArrayList<>();
    java.util.function.BiConsumer<String, String> fail = (path, text) -> issues.add(object(kv("target", "body"), kv("path", path), kv("message", text)));
    java.util.function.BiPredicate<Object, Long> whole = (value, min) -> value instanceof Json.Num num && num.safeLong() != null && num.safeLong() >= min;
    interface Check {
      void run(Object value, String path, int max);
    }
    Check ident =
        (value, path, max) -> {
          if (!(value instanceof String text) || text.isEmpty() || text.length() > max) {
            fail.accept(path, "Expected a non-empty string");
          }
        };
    java.util.function.BiConsumer<String, Object[]> number =
        (path, pair) -> {
          if (!whole.test(pair[0], (Long) pair[1])) {
            fail.accept(path, "Expected a whole number of at least " + pair[1]);
          }
        };
    java.util.function.BiConsumer<Object, String> refs =
        (value, path) -> {
          if (!(value instanceof List<?> list) || list.isEmpty()) {
            fail.accept(path, "Expected a non-empty array");
            return;
          }
          for (int index = 0; index < list.size(); index++) {
            String at = path + "." + index;
            if (!(list.get(index) instanceof Map<?, ?> ref) || !(ref.get("queue") instanceof Map<?, ?> queue)) {
              fail.accept(at, "Expected { queue: { ns, queue }, job, attempt }");
              continue;
            }
            ident.run(queue.get("ns"), at + ".queue.ns", Integer.MAX_VALUE);
            ident.run(queue.get("queue"), at + ".queue.queue", Integer.MAX_VALUE);
            ident.run(ref.get("job"), at + ".job", 191);
            number.accept(at + ".attempt", new Object[] {ref.get("attempt"), 1L});
          }
        };
    if (!(message.get("v") instanceof Json.Num v) || v.safeLong() == null || v.safeLong() != 1) {
      fail.accept("v", "Expected 1");
    }
    ident.run(message.get("id"), "id", Integer.MAX_VALUE);
    if (message.containsKey("at")) {
      number.accept("at", new Object[] {message.get("at"), 0L});
    }
    switch ((String) message.get("op")) {
      case "invoke" -> {
        number.accept("now", new Object[] {message.get("now"), 0L});
        number.accept("deadlineAt", new Object[] {message.get("deadlineAt"), 0L});
        ident.run(message.get("namespace"), "namespace", Integer.MAX_VALUE);
        ident.run(message.get("queue"), "queue", Integer.MAX_VALUE);
        if (!(message.get("worker") instanceof Map<?, ?> worker)) {
          fail.accept("worker", "Expected { id, key }");
        } else {
          ident.run(worker.get("id"), "worker.id", Integer.MAX_VALUE);
          ident.run(worker.get("key"), "worker.key", Integer.MAX_VALUE);
        }
        if (message.containsKey("kind") && !"job".equals(message.get("kind")) && !"run".equals(message.get("kind"))) {
          fail.accept("kind", "Expected \"job\" or \"run\"");
        }
        if (!(message.get("jobs") instanceof List<?> jobs) || jobs.isEmpty()) {
          fail.accept("jobs", "Expected a non-empty array");
          return issues;
        }
        for (int index = 0; index < jobs.size(); index++) {
          String at = "jobs." + index;
          if (!(jobs.get(index) instanceof Map<?, ?> raw)) {
            fail.accept(at, "Expected an object");
            continue;
          }
          Map<String, Object> job = (Map<String, Object>) raw;
          ident.run(job.get("id"), at + ".id", 191);
          ident.run(job.get("name"), at + ".name", Integer.MAX_VALUE);
          number.accept(at + ".attempt", new Object[] {job.get("attempt"), 1L});
          number.accept(at + ".delivery", new Object[] {job.get("delivery"), 1L});
          ident.run(job.get("idempotencyKey"), at + ".idempotencyKey", Integer.MAX_VALUE);
          if (!(job.get("fence") instanceof String fence) || fence.length() > 256 || !FENCE.matcher(fence).matches()) {
            fail.accept(at + ".fence", "Expected <token>:<claimedAt>");
          }
          for (Object[] optional : new Object[][] {{"maxAttempts", 1L}, {"createdAt", 0L}, {"timeoutMs", 0L}}) {
            if (job.containsKey(optional[0])) {
              number.accept(at + "." + optional[0], new Object[] {job.get(optional[0]), optional[1]});
            }
          }
          if (job.containsKey("priority") && !(job.get("priority") instanceof Json.Num p && p.safeLong() != null)) {
            fail.accept(at + ".priority", "Expected a whole number");
          }
          if (job.get("repeatKey") != null && !(job.get("repeatKey") instanceof String)) {
            fail.accept(at + ".repeatKey", "Expected a string or null");
          }
          Object parent = job.get("parent");
          if (parent != null && !(parent instanceof Map<?, ?> p && p.get("queue") instanceof String && p.get("id") instanceof String)) {
            fail.accept(at + ".parent", "Expected { queue, id } or null");
          }
        }
      }
      case "cancel" -> {
        refs.accept(message.get("jobs"), "jobs");
        Object reason = message.get("reason");
        if (message.containsKey("reason") && !List.of("timeout", "lock-lost", "closing", "cancelled").contains(reason)) {
          fail.accept("reason", "Expected timeout, lock-lost, closing or cancelled");
        }
      }
      case "status" -> refs.accept(message.get("jobs"), "jobs");
      default -> {}
    }
    return issues;
  }

  // ── Answers and routes ──────────────────────────────────────────────

  static final Map<String, String> TITLES =
      Map.of(
          "UNSUPPORTED_OP", "Unsupported operation",
          "UNSUPPORTED_PROTOCOL", "Unsupported protocol version",
          "SIGNATURE_MISSING", "Signature missing or malformed",
          "SIGNATURE_INVALID", "Signature invalid",
          "SIGNATURE_TIMESTAMP", "Signature outside the replay window",
          "REPLAYED", "Request replayed",
          "TOO_LARGE", "Message too large",
          "VALIDATION", "Message validation failed",
          "ATTEMPT_UNKNOWN", "Attempt unknown",
          "INTERNAL", "Internal executor error");

  static String echoable(String id) {
    return id != null && ID.matcher(id).matches() ? id : "";
  }

  /** Sends JSON; signed once {@code signed} is the authenticated request's id (or ""), never before. */
  /** What the JDK says when a write meets a connection its peer closed. */
  static final Set<String> PEER_GONE = Set.of("Broken pipe", "Connection reset by peer", "Connection reset");

  /** True when error, or one of its causes, says the peer closed the connection: a worker that gave up on an answer. */
  static boolean peerGone(Throwable error) {
    for (Throwable cause = error; cause != null; cause = cause.getCause()) {
      if (cause instanceof IOException && cause.getMessage() != null && PEER_GONE.contains(cause.getMessage())) {
        return true;
      }
    }
    return false;
  }

  static void send(HttpExchange exchange, int status, Object body, String signed, String type, Map<String, String> extra) throws IOException {
    byte[] text = utf8(Json.write(body));
    var headers = exchange.getResponseHeaders();
    headers.set("content-type", type);
    headers.set("cache-control", "no-store");
    headers.set("bun-jobs-protocol", "1");
    extra.forEach(headers::set);
    if (signed != null) {
      headers.set("bun-jobs-signature", sign(text, "response", SECRETS, now(), null));
      if (!signed.isEmpty()) {
        headers.set("bun-jobs-id", signed);
      }
    }
    if (exchange.getRequestMethod().equalsIgnoreCase("HEAD")) {
      headers.set("content-length", Integer.toString(text.length));
      exchange.sendResponseHeaders(status, -1);
    } else {
      exchange.sendResponseHeaders(status, text.length);
      exchange.getResponseBody().write(text);
    }
    exchange.close();
  }

  static void send(HttpExchange exchange, int status, Object body, String signed) throws IOException {
    send(exchange, status, body, signed, "application/json", Map.of());
  }

  static void problem(HttpExchange exchange, int status, String code, String signed, Map<String, Object> extras, Map<String, String> headers) throws IOException {
    Map<String, Object> body =
        object(kv("type", "urn:bun-jobs:error:" + code), kv("title", TITLES.getOrDefault(code, code)), kv("status", Json.Num.of(status)), kv("code", code));
    body.putAll(extras);
    send(exchange, status, body, signed, "application/problem+json", headers);
  }

  static void problem(HttpExchange exchange, int status, String code, String signed, String detail) throws IOException {
    problem(exchange, status, code, signed, object(kv("detail", detail)), Map.of());
  }

  static void startStream(HttpExchange exchange, String format, String reply) throws IOException {
    var headers = exchange.getResponseHeaders();
    headers.set("content-type", format.equals("sse") ? "text/event-stream; charset=utf-8" : "application/x-ndjson; charset=utf-8");
    headers.set("cache-control", "no-cache, no-transform");
    headers.set("x-accel-buffering", "no");
    headers.set("bun-jobs-protocol", "1");
    if (!reply.isEmpty()) {
      headers.set("bun-jobs-id", reply);
    }
    exchange.sendResponseHeaders(200, 0);
  }

  static void route(HttpExchange exchange) throws Exception {
    String path = exchange.getRequestURI().getRawPath();
    boolean mounted = MOUNT.isEmpty() || path.equals(MOUNT) || path.startsWith(MOUNT + "/") || path.equals("/healthz") || path.equals("/readyz");
    if (!mounted) {
      send(
          exchange,
          404,
          object(kv("type", "about:blank"), kv("title", "Not Found"), kv("status", Json.Num.of(404)), kv("detail", "The remote executor is mounted at " + (MOUNT.isEmpty() ? "/" : MOUNT))),
          null,
          "application/problem+json",
          Map.of());
      return;
    }
    String method = exchange.getRequestMethod().toUpperCase();
    if (method.equals("GET") || method.equals("HEAD")) {
      String trimmed = path.replaceAll("/+$", "");
      String segment = trimmed.substring(trimmed.lastIndexOf('/') + 1);
      String stream = queryParam(exchange.getRequestURI().getRawQuery(), "stream");
      if (stream != null) {
        reattach(exchange, stream);
      } else if (segment.equals("healthz")) {
        send(exchange, 200, object(kv("ok", true)), null);
      } else if (segment.equals("readyz")) {
        boolean busy;
        synchronized (LOCK) {
          busy = inFlight >= MAX_CONCURRENCY;
        }
        if (draining) {
          send(exchange, 503, object(kv("ready", false), kv("reason", "draining")), null);
        } else if (busy) {
          send(exchange, 503, object(kv("ready", false), kv("reason", "busy")), null);
        } else {
          send(exchange, 200, object(kv("ready", true)), null);
        }
      } else {
        handshake(exchange);
      }
      return;
    }
    if (!method.equals("POST")) {
      problem(exchange, 405, "UNSUPPORTED_OP", null, object(kv("detail", "GET answers the handshake; every other operation is a POST")), Map.of("allow", "GET, HEAD, POST"));
      return;
    }
    post(exchange);
  }

  static String queryParam(String query, String name) {
    if (query == null) {
      return null;
    }
    for (String pair : query.split("&")) {
      String[] parts = pair.split("=", 2);
      if (URLDecoder.decode(parts[0], StandardCharsets.UTF_8).equals(name)) {
        return parts.length > 1 ? URLDecoder.decode(parts[1], StandardCharsets.UTF_8) : "";
      }
    }
    return null;
  }

  static void handshake(HttpExchange exchange) throws IOException {
    String header = exchange.getRequestHeaders().getFirst("bun-jobs-signature");
    String id = exchange.getRequestHeaders().getFirst("bun-jobs-id");
    Boolean authenticated = header == null ? null : verify(null, header, "request", SECRETS, now(), id, true) == null;
    Map<String, Object> document =
        object(
            kv("v", Json.Num.of(1)),
            kv("op", "handshake"),
            kv("protocols", List.of(Json.Num.of(1))),
            kv("authenticated", authenticated),
            kv("maxBatch", Json.Num.of(MAX_BATCH)),
            kv("maxDurationMs", Json.Num.of(MAX_DURATION_MS)),
            kv("now", Json.Num.of(now())));
    if (!Boolean.TRUE.equals(authenticated)) {
      send(exchange, 200, document, null);
      return;
    }
    Map<String, Object> features = new LinkedHashMap<>();
    for (String feature : List.of("cancel", "health", "canary", "replay-protection", "progress-stream", "stream-resume", "idempotency", "fencing", "attempt-status")) {
      features.put(feature, "v1");
    }
    document.put("name", NAME);
    document.put("runtime", "java/" + System.getProperty("java.version"));
    document.put("sdk", SDK);
    document.put("names", new ArrayList<Object>(HANDLERS.keySet()));
    document.put("maxBodyBytes", Json.Num.of(MAX_BODY_BYTES));
    document.put("features", features);
    document.put("secretHash", sha256Hex(SECRETS.get(0)));
    send(exchange, 200, document, echoable(id));
  }

  static void reattach(HttpExchange exchange, String sid) throws Exception {
    var headers = exchange.getRequestHeaders();
    String id = headers.getFirst("bun-jobs-id");
    String after = headers.getFirst("last-event-id") == null ? "" : headers.getFirst("last-event-id").trim();
    if (id == null || !ID.matcher(id).matches()) {
      problem(exchange, 401, "SIGNATURE_MISSING", null, "A re-attach needs a bun-jobs-id");
      return;
    }
    byte[] base = utf8("BJ1-REATTACH\n" + sid + "\n" + (after.isEmpty() ? "0" : after) + "\n" + id);
    String[] refused = verify(base, headers.getFirst("bun-jobs-signature"), "request", SECRETS, now(), null, true);
    if (refused != null) {
      problem(exchange, 401, refused[0], null, refused[1]);
      return;
    }
    sweepStreams();
    StreamLog log = STREAMS.get(sid);
    String format = negotiateStream(headers.getFirst("accept"));
    format = format == null ? "sse" : format;
    String last = after.isEmpty() ? "0" : after;
    if (log == null || !last.matches("0|[1-9][0-9]{0,15}") || Long.parseLong(last) > log.seq || Long.parseLong(last) < log.dropped) {
      problem(exchange, 404, "ATTEMPT_UNKNOWN", id, "This executor does not hold that stream from there");
      return;
    }
    startStream(exchange, format, id);
    Reader reader = new Reader(exchange.getResponseBody(), format);
    if (log.attach(reader, Long.parseLong(last))) {
      log.follow(reader);
    }
    exchange.close();
  }

  /** The body, or {@code null} past the limit. */
  static byte[] readBody(HttpExchange exchange) throws IOException {
    String declared = exchange.getRequestHeaders().getFirst("content-length");
    if (declared != null) {
      try {
        if (Long.parseLong(declared.trim()) > MAX_BODY_BYTES) {
          return null;
        }
      } catch (NumberFormatException error) {
        // Read and measured below.
      }
    }
    InputStream in = exchange.getRequestBody();
    ByteArrayOutputStream out = new ByteArrayOutputStream();
    byte[] buffer = new byte[16_384];
    int read;
    while ((read = in.read(buffer)) > 0) {
      out.write(buffer, 0, read);
      if (out.size() > MAX_BODY_BYTES) {
        return null;
      }
    }
    return out.toByteArray();
  }

  /** The protocol header, the size, the signature, JSON, the version, the schema, then the op. */
  @SuppressWarnings("unchecked")
  static void post(HttpExchange exchange) throws Exception {
    var headers = exchange.getRequestHeaders();
    String version = headers.getFirst("bun-jobs-protocol");
    Map<String, Object> unsupported = object(kv("detail", "This executor speaks protocol 1"), kv("supported", List.of(Json.Num.of(1))));
    if (version != null && !version.trim().equals("1")) {
      problem(exchange, 400, "UNSUPPORTED_PROTOCOL", null, unsupported, Map.of());
      return;
    }
    byte[] raw = readBody(exchange);
    if (raw == null) {
      problem(exchange, 413, "TOO_LARGE", null, object(kv("detail", "The body is larger than " + MAX_BODY_BYTES + " bytes")), Map.of("connection", "close"));
      return;
    }
    String[] refused = verify(raw, headers.getFirst("bun-jobs-signature"), "request", SECRETS, now(), null, true);
    if (refused != null) {
      Map<String, Object> extras = object(kv("detail", refused[1]));
      if (refused.length > 2) {
        extras.put("context", object(kv("skewMs", Json.Num.of(Long.parseLong(refused[2])))));
      }
      problem(exchange, 401, refused[0], null, extras, Map.of());
      return;
    }
    String signed = echoable(headers.getFirst("bun-jobs-id"));
    Object message;
    try {
      String text =
          StandardCharsets.UTF_8
              .newDecoder()
              .onMalformedInput(CodingErrorAction.REPORT)
              .onUnmappableCharacter(CodingErrorAction.REPORT)
              .decode(ByteBuffer.wrap(raw))
              .toString();
      message = Json.parse(text);
    } catch (Json.ParseError | CharacterCodingException error) {
      problem(
          exchange,
          400,
          "VALIDATION",
          signed,
          object(kv("detail", "The body is not UTF-8 JSON"), kv("issues", List.of(object(kv("target", "body"), kv("path", ""), kv("message", "Not valid JSON"))))),
          Map.of());
      return;
    }
    if (message instanceof Map<?, ?> map && map.get("v") instanceof Json.Num v && !(v.safeLong() != null && v.safeLong() == 1)) {
      problem(exchange, 400, "UNSUPPORTED_PROTOCOL", signed, unsupported, Map.of());
      return;
    }
    if (!(message instanceof Map<?, ?>)) {
      problem(
          exchange,
          400,
          "VALIDATION",
          signed,
          object(kv("detail", "The message is not an object"), kv("issues", List.of(object(kv("target", "body"), kv("path", ""), kv("message", "Expected an object"))))),
          Map.of());
      return;
    }
    Map<String, Object> envelope = (Map<String, Object>) message;
    Object op = envelope.get("op");
    if (!List.of("invoke", "cancel", "ping", "health", "status").contains(op)) {
      String what = op instanceof String text ? "\"" + text + "\"" : "a message without an op";
      problem(exchange, 400, "UNSUPPORTED_OP", signed, "This executor does not accept " + what);
      return;
    }
    List<Object> issues = validate(envelope);
    if (!issues.isEmpty()) {
      problem(exchange, 400, "VALIDATION", signed, object(kv("detail", "The message does not match its op's schema"), kv("issues", issues)), Map.of());
      return;
    }
    String reply = echoable(str(envelope, "id"));
    dispatch(exchange, envelope, reply.isEmpty() ? signed : reply);
  }

  @SuppressWarnings("unchecked")
  static void dispatch(HttpExchange exchange, Map<String, Object> envelope, String reply) throws Exception {
    String id = str(envelope, "id");
    switch (str(envelope, "op")) {
      case "invoke" -> {
        List<Object> jobs = (List<Object>) envelope.get("jobs");
        Set<Object> seen = new HashSet<>();
        List<Object> issues = new ArrayList<>();
        for (int index = 0; index < jobs.size(); index++) {
          Object jobId = ((Map<String, Object>) jobs.get(index)).get("id");
          if (!seen.add(jobId)) {
            issues.add(object(kv("target", "body"), kv("path", "jobs." + index + ".id"), kv("message", "A job id may appear once per invoke")));
          }
        }
        if (!issues.isEmpty()) {
          problem(exchange, 400, "VALIDATION", reply, object(kv("issues", issues)), Map.of());
          return;
        }
        String format = negotiateStream(exchange.getRequestHeaders().getFirst("accept"));
        if (format != null) {
          streamInvoke(exchange, envelope, format, reply);
          return;
        }
        Object[] outcomes = new Object[jobs.size()];
        List<Thread> threads = new ArrayList<>();
        for (int index = 0; index < jobs.size(); index++) {
          int position = index;
          Map<String, Object> job = (Map<String, Object>) jobs.get(index);
          Thread thread =
              daemon(
                  () -> {
                    try {
                      outcomes[position] = position < MAX_BATCH ? runJob(envelope, job, null) : rejected(job, "BUSY", 0L);
                    } catch (Exception error) {
                      throw new IllegalStateException(error);
                    }
                  });
          threads.add(thread);
          thread.start();
        }
        for (Thread thread : threads) {
          thread.join();
        }
        send(
            exchange,
            200,
            object(kv("v", Json.Num.of(1)), kv("op", "invoke-result"), kv("id", id), kv("now", Json.Num.of(now())), kv("outcomes", List.of(outcomes)), kv("capacity", capacity())),
            reply);
      }
      case "cancel" ->
          send(
              exchange,
              200,
              object(kv("v", Json.Num.of(1)), kv("op", "cancel-result"), kv("id", id), kv("jobs", cancelJobs((List<Object>) envelope.get("jobs"), envelope.get("reason"))), kv("at", Json.Num.of(now()))),
              reply);
      case "ping" -> send(exchange, 200, object(kv("v", Json.Num.of(1)), kv("op", "pong"), kv("id", id), kv("capacity", capacity()), kv("at", Json.Num.of(now()))), reply);
      case "health" -> {
        Map<String, Object> current = capacity();
        send(
            exchange,
            200,
            object(kv("v", Json.Num.of(1)), kv("op", "health-result"), kv("id", id), kv("ok", current.get("accepting")), kv("capacity", current), kv("checks", List.of()), kv("at", Json.Num.of(now()))),
            reply);
      }
      default -> {
        List<Object> statuses = new ArrayList<>();
        for (Object ref : (List<Object>) envelope.get("jobs")) {
          statuses.add(statusOf((Map<String, Object>) ref));
        }
        send(exchange, 200, object(kv("v", Json.Num.of(1)), kv("op", "status-result"), kv("id", id), kv("jobs", statuses), kv("at", Json.Num.of(now()))), reply);
      }
    }
  }

  // ── The self-test and the server ────────────────────────────────────

  @SuppressWarnings("unchecked")
  static void selfTest() throws Exception {
    Map<String, Object> input = (Map<String, Object>) Json.parse(new String(System.in.readAllBytes(), StandardCharsets.UTF_8));
    List<Object> signs = new ArrayList<>();
    for (Object item : (List<Object>) input.get("sign")) {
      Map<String, Object> v = (Map<String, Object>) item;
      byte[] body = v.get("body") == null ? null : utf8(str(v, "body"));
      signs.add(sign(body, str(v, "direction"), (List<String>) (List<?>) v.get("secrets"), num(v, "t") * 1000, str(v, "id")));
    }
    List<Object> verifies = new ArrayList<>();
    for (Object item : (List<Object>) input.get("verify")) {
      Map<String, Object> v = (Map<String, Object>) item;
      byte[] body = v.get("body") == null ? null : utf8(str(v, "body"));
      String[] refused = verify(body, str(v, "header"), str(v, "direction"), (List<String>) (List<?>) v.get("secrets"), num(v, "nowMs"), str(v, "id"), false);
      verifies.add(refused == null ? "OK" : refused[0]);
    }
    List<Object> hashes = new ArrayList<>();
    for (Object secret : (List<Object>) input.get("secretHash")) {
      hashes.add(sha256Hex((String) secret));
    }
    List<Object> frames = new ArrayList<>();
    for (Object item : (List<Object>) input.get("frames")) {
      Map<String, Object> v = (Map<String, Object>) item;
      frames.add(frame(str(v, "sid"), num(v, "seq"), str(v, "json"), str(v, "secret"), str(v, "dir"), num(v, "ack")));
    }
    Map<String, Object> result = object(kv("sign", signs), kv("verify", verifies), kv("secretHash", hashes), kv("frames", frames));
    if (input.containsKey("binary")) {
      result.putAll(Tcp.selfTest(input));
    }
    System.out.println(Json.write(result));
  }

  public static void main(String[] args) throws Exception {
    if (List.of(args).contains("--self-test")) {
      selfTest();
      return;
    }
    for (String key : env("EXECUTOR_SECRET", "").split(",")) {
      if (!key.isEmpty()) {
        SECRETS.add(key);
      }
    }
    if (SECRETS.isEmpty()) {
      System.err.println("EXECUTOR_SECRET is required: the secret shared with the workers");
      System.exit(2);
    }
    if (SECRETS.stream().anyMatch(key -> utf8(key).length < 32)) {
      System.err.println("EXECUTOR_SECRET: each key must be at least 32 bytes");
      System.exit(2);
    }
    if (env("EXECUTOR_BINDING", "http").equals("tcp")) {
      Tcp.serve();
      return;
    }
    HttpServer server = HttpServer.create(new InetSocketAddress(HOST, PORT), 0);
    server.setExecutor(Executors.newCachedThreadPool(Executor::daemon));
    server.createContext(
        "/",
        exchange -> {
          synchronized (LOCK) {
            open++;
          }
          try {
            route(exchange);
          } catch (Throwable error) {
            if (peerGone(error)) {
              // The worker left before its answer: nothing to report, nowhere to send a 500.
              exchange.close();
            } else {
              error.printStackTrace();
              try {
                problem(exchange, 500, "INTERNAL", null, "The executor failed to answer");
              } catch (Throwable ignored) {
                exchange.close();
              }
            }
          } finally {
            synchronized (LOCK) {
              open--;
            }
            onRelease.run();
          }
        });
    server.start();
    String host = HOST.contains(":") ? "[" + HOST + "]" : HOST;
    report(object(kv("listening", "http://" + host + ":" + server.getAddress().getPort() + (MOUNT.isEmpty() ? "/" : MOUNT)), kv("pid", Json.Num.of(ProcessHandle.current().pid()))));
    CountDownLatch drained = new CountDownLatch(1);
    // SIGTERM runs the shutdown hooks while the server's threads go on, so the
    // drain happens here; halt(0) then ends the process with status 0.
    Runtime.getRuntime()
        .addShutdownHook(
            new Thread(
                () -> {
                  draining = true;
                  onRelease =
                      () -> {
                        synchronized (LOCK) {
                          // Every attempt finished and every answer sent, its stream's included.
                          if (inFlight == 0 && open == 0) {
                            drained.countDown();
                          }
                        }
                      };
                  onRelease.run();
                  try {
                    drained.await(DRAIN_GRACE_MS, TimeUnit.MILLISECONDS);
                  } catch (InterruptedException error) {
                    Thread.currentThread().interrupt();
                  }
                  STREAMS.values().forEach(StreamLog::end);
                  server.stop(0);
                  Runtime.getRuntime().halt(0);
                }));
    Thread.currentThread().join();
  }
}
