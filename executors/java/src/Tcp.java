import java.io.ByteArrayInputStream;
import java.io.DataInputStream;
import java.io.EOFException;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.StandardProtocolFamily;
import java.net.UnixDomainSocketAddress;
import java.nio.ByteBuffer;
import java.nio.channels.Channels;
import java.nio.channels.ServerSocketChannel;
import java.nio.channels.SocketChannel;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.GeneralSecurityException;
import java.security.KeyFactory;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.security.PrivateKey;
import java.security.SecureRandom;
import java.security.cert.Certificate;
import java.security.cert.CertificateFactory;
import java.security.spec.PKCS8EncodedKeySpec;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Base64;
import java.util.HashSet;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;
import java.util.regex.Pattern;
import javax.crypto.Cipher;
import javax.crypto.Mac;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;
import javax.net.ssl.KeyManagerFactory;
import javax.net.ssl.SSLContext;
import javax.net.ssl.SSLParameters;
import javax.net.ssl.SSLServerSocket;
import javax.net.ssl.SSLSocket;

/**
 * The tcp binding: one session per connection, in binary frames, over TLS
 * ({@code EXECUTOR_TLS_CERT} and {@code EXECUTOR_TLS_KEY}), a Unix socket
 * ({@code EXECUTOR_UNIX}) or plain TCP. A plain session from another host is
 * sealed with AES-256-GCM; a loopback one only when the hello asks. A dropped
 * session is not resumed: the worker asks {@code status} on its next.
 */
final class Tcp {
  private Tcp() {}

  /** What each side sends first on a connection. */
  static final byte[] PREFACE = "BJRP/1\r\n".getBytes(StandardCharsets.US_ASCII);
  /** The protocol a TLS connection agrees on. */
  static final String ALPN = "bun-jobs/1";
  static final int HEADER_BYTES = 48;
  static final int MAC_BYTES = 32;
  static final int AEAD_TAG_BYTES = 16;
  static final int FLAG_SEQUENCED = 0x01;
  static final int FLAG_SEALED = 0x02;
  static final int FLAG_HANDSHAKE = 0x04;
  static final int FLAG_RESET = 0x08;
  static final int KNOWN_FLAGS = 0x0f;
  /** A header, a byte of payload and the shorter tag. */
  static final int MIN_FRAME_BYTES = HEADER_BYTES + 1 + AEAD_TAG_BYTES;
  /** The smallest length a connection may announce. */
  static final int MIN_LENGTH = 64;
  static final long ACK_DELAY_MS = 50;
  static final long MAX_ACK_DELAY_MS = 1_000;
  static final long MAX_COUNTER = 9_007_199_254_740_991L;
  /** A frame nonce: 16 random bytes, base64url without padding. */
  static final Pattern NONCE = Pattern.compile("[\\w-]{22}");
  static final SecureRandom RANDOM = new SecureRandom();

  static int maxFrameBytes() {
    return Executor.MAX_BODY_BYTES + HEADER_BYTES + MAC_BYTES;
  }

  static boolean unsequenced(String op) {
    return op.equals("hello") || op.equals("welcome") || op.equals("ack");
  }

  /**
   * A refusal: a {@code close} at seq 0, sent in the {@code welcome}'s place
   * for a {@code hello} that verified, MAC'd with that {@code hello}'s nonce.
   */
  static boolean isRefusal(String op, long seq) {
    return op.equals("close") && seq == 0;
  }

  /** seq is 0 exactly for {@code hello}, {@code welcome}, {@code ack} and a refusal. */
  static boolean seqFits(String op, long seq) {
    return (seq == 0) == (unsequenced(op) || isRefusal(op, seq));
  }

  /** HANDSHAKE is set on {@code hello}, {@code welcome} and a refusal. */
  static boolean isHandshake(String op, long seq) {
    return op.equals("hello") || op.equals("welcome") || isRefusal(op, seq);
  }

  /** {@link #sidFits}, and a refusal is MAC'd with a nonce alone. */
  static boolean frameFits(String op, long seq, String sid) {
    return isRefusal(op, seq) ? NONCE.matcher(sid).matches() : sidFits(op, sid);
  }

  /** A frame refused, with its reason: too-large, malformed, mac or context. */
  static final class FrameRefused extends Exception {
    private static final long serialVersionUID = 1L;
    final String reason;

    FrameRefused(String reason, String detail) {
      super(detail);
      this.reason = reason;
    }
  }

  /** The session ends, with the code its {@code close} carries ({@code null}: none). */
  static final class Closed extends Exception {
    private static final long serialVersionUID = 1L;
    final String code;

    Closed(String code) {
      super(code == null ? "closed" : code);
      this.code = code;
    }
  }

  static byte[] prefix(String sid, String dir) {
    return ("BJ1b\n" + sid + "\n" + dir + "\n").getBytes(StandardCharsets.UTF_8);
  }

  /** A {@code hello} is MAC'd with {@code -}, a {@code welcome} with a nonce, nothing else with {@code -}. */
  static boolean sidFits(String op, String sid) {
    if (op.equals("hello")) {
      return sid.equals("-");
    }
    if (op.equals("welcome")) {
      return NONCE.matcher(sid).matches();
    }
    return !sid.equals("-");
  }

  /** The AES-GCM nonce: the sender's direction constant, then its pn. */
  static byte[] aeadNonce(String dir, long pn) {
    return ByteBuffer.allocate(12).putInt(dir.equals("g") ? 0x67 : 0x65).putLong(pn).array();
  }

  static byte[] hmac(byte[] key, byte[]... parts) {
    try {
      Mac mac = Mac.getInstance("HmacSHA256");
      mac.init(new SecretKeySpec(key, "HmacSHA256"));
      for (byte[] part : parts) {
        mac.update(part);
      }
      return mac.doFinal();
    } catch (GeneralSecurityException error) {
      throw new IllegalStateException(error);
    }
  }

  /** HKDF-SHA256 (RFC 5869) of 32 bytes: one expand block. */
  static byte[] hkdf32(byte[] ikm, byte[] salt, String info) {
    byte[] prk = hmac(salt, ikm);
    return hmac(prk, info.getBytes(StandardCharsets.UTF_8), new byte[] {1});
  }

  /** A sealed session's two direction keys, over its two nonces: {@code [g, e]}. */
  static byte[][] sessionKeys(String key, String sid) {
    String[] parts = sid.split("\\.", -1);
    if (parts.length != 2 || !NONCE.matcher(parts[0]).matches() || !NONCE.matcher(parts[1]).matches()) {
      throw new IllegalArgumentException("A sealed session's sid is its two 22-character nonces, joined by a dot");
    }
    Base64.Decoder decoder = Base64.getUrlDecoder();
    byte[] salt = ByteBuffer.allocate(32).put(decoder.decode(parts[0])).put(decoder.decode(parts[1])).array();
    byte[] ikm = key.getBytes(StandardCharsets.UTF_8);
    return new byte[][] {hkdf32(ikm, salt, "bun-jobs/1 aead g"), hkdf32(ikm, salt, "bun-jobs/1 aead e")};
  }

  static Cipher gcm(int mode, byte[] key, String dir, long pn, byte[] aad) throws GeneralSecurityException {
    Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
    cipher.init(mode, new SecretKeySpec(key, "AES"), new GCMParameterSpec(AEAD_TAG_BYTES * 8, aeadNonce(dir, pn)));
    cipher.updateAAD(aad);
    return cipher;
  }

  static byte[] concat(byte[]... parts) {
    int length = 0;
    for (byte[] part : parts) {
      length += part.length;
    }
    ByteBuffer out = ByteBuffer.allocate(length);
    for (byte[] part : parts) {
      out.put(part);
    }
    return out.array();
  }

  @SuppressWarnings("unchecked")
  static String opOf(String json) {
    try {
      Object parsed = Json.parse(json);
      if (parsed instanceof Map) {
        Object op = ((Map<String, Object>) parsed).get("op");
        if (op instanceof String) {
          return (String) op;
        }
      }
    } catch (Json.ParseError error) {
      // Not a message: refused below.
    }
    throw new IllegalArgumentException("A frame carries a JSON object with a string op");
  }

  /**
   * One binary frame around a message's JSON: the flags follow its op and
   * seq; MAC'd with {@code key}, or sealed with {@code sealKey} (the
   * sender's direction key).
   */
  static byte[] encode(String json, String sid, String dir, long pn, long seq, long ack, String key, byte[] sealKey) throws GeneralSecurityException {
    String op = opOf(json);
    if (!seqFits(op, seq) || !frameFits(op, seq, sid)) {
      throw new IllegalArgumentException("\"" + op + "\" cannot be sent with seq " + seq + " under sid " + sid);
    }
    int flags = (seq > 0 ? FLAG_SEQUENCED : 0) | (isHandshake(op, seq) ? FLAG_HANDSHAKE : 0) | (sealKey == null ? 0 : FLAG_SEALED);
    ByteBuffer header = ByteBuffer.allocate(HEADER_BYTES);
    header.put((byte) 'B').put((byte) 'J').put((byte) 1).put((byte) flags);
    header.position(12);
    header.putLong(pn).putLong(seq).putLong(ack);
    header.position(46);
    header.putShort((short) 1);
    byte[] head = header.array();
    byte[] payload = json.getBytes(StandardCharsets.UTF_8);
    byte[] pre = prefix(sid, dir);
    if (sealKey != null) {
      return concat(head, gcm(Cipher.ENCRYPT_MODE, sealKey, dir, pn, concat(pre, head)).doFinal(payload));
    }
    return concat(head, payload, hmac(key.getBytes(StandardCharsets.UTF_8), pre, head, payload));
  }

  /** A frame that passed every check. */
  record Opened(long pn, long seq, long ack, Map<String, Object> message, String json, int key) {}

  static long counter(ByteBuffer buffer, int offset) {
    long value = buffer.getLong(offset);
    return value < 0 || value > MAX_COUNTER ? -1 : value;
  }

  /**
   * Checks a frame in the protocol's order (its size, its shape, its tag,
   * then its message). {@code openKey} is the sender's direction key on a
   * sealed session, which then refuses a frame that is not sealed.
   */
  @SuppressWarnings("unchecked")
  static Opened open(byte[] bytes, String sid, String dir, List<String> keys, byte[] openKey, int maxBytes) throws FrameRefused {
    if (maxBytes > 0 && bytes.length > maxBytes) {
      throw new FrameRefused("too-large", "The frame is over " + maxBytes + " bytes");
    }
    if (bytes.length < MIN_FRAME_BYTES) {
      throw new FrameRefused("malformed", "The frame is shorter than a header and a tag");
    }
    ByteBuffer buffer = ByteBuffer.wrap(bytes);
    int flags = bytes[3] & 0xff;
    long pn = counter(buffer, 12);
    long seq = counter(buffer, 20);
    long ack = counter(buffer, 28);
    int fragIndex = buffer.getShort(44) & 0xffff;
    int fragCount = buffer.getShort(46) & 0xffff;
    if (bytes[0] != 'B' || bytes[1] != 'J') {
      throw new FrameRefused("malformed", "A binary frame starts \"BJ\"");
    }
    if (bytes[2] != 1) {
      throw new FrameRefused("malformed", "A binary frame of version " + (bytes[2] & 0xff) + ", and this side reads version 1");
    }
    if ((flags & ~KNOWN_FLAGS) != 0) {
      throw new FrameRefused("malformed", "The frame sets a flag version 1 does not define");
    }
    if (pn < 0 || seq < 0 || ack < 0) {
      throw new FrameRefused("malformed", "pn, seq and ack are at most 2^53 - 1");
    }
    if ((seq > 0) != ((flags & FLAG_SEQUENCED) != 0)) {
      throw new FrameRefused("malformed", "SEQUENCED is set exactly when seq is above 0");
    }
    if (fragCount < 1 || fragIndex >= fragCount) {
      throw new FrameRefused("malformed", "fragIndex is below fragCount, at least 1");
    }
    boolean sealed = (flags & FLAG_SEALED) != 0;
    int tagBytes = sealed ? AEAD_TAG_BYTES : MAC_BYTES;
    if (bytes.length < HEADER_BYTES + tagBytes + 1) {
      throw new FrameRefused("malformed", "The frame has no payload");
    }
    if (sealed != (openKey != null)) {
      throw new FrameRefused("context", sealed ? "A sealed frame on a session that is not sealed" : "A frame that is not sealed on a sealed session");
    }
    byte[] head = Arrays.copyOfRange(bytes, 0, HEADER_BYTES);
    byte[] pre = prefix(sid, dir);
    byte[] payload;
    int keyIndex = -1;
    if (openKey != null) {
      try {
        payload = gcm(Cipher.DECRYPT_MODE, openKey, dir, pn, concat(pre, head)).doFinal(bytes, HEADER_BYTES, bytes.length - HEADER_BYTES);
      } catch (GeneralSecurityException error) {
        throw new FrameRefused("mac", "The frame does not open under this session's key for this sender");
      }
    } else {
      payload = Arrays.copyOfRange(bytes, HEADER_BYTES, bytes.length - tagBytes);
      byte[] tag = Arrays.copyOfRange(bytes, bytes.length - tagBytes, bytes.length);
      for (int index = 0; index < keys.size(); index++) {
        if (MessageDigest.isEqual(hmac(keys.get(index).getBytes(StandardCharsets.UTF_8), pre, head, payload), tag) && keyIndex < 0) {
          keyIndex = index;
        }
      }
      if (keyIndex < 0) {
        throw new FrameRefused("mac", "The frame's MAC matches no key for this session and sender");
      }
    }
    if (fragCount != 1) {
      throw new FrameRefused("context", "A fragment, where whole frames are carried");
    }
    if ((flags & FLAG_RESET) != 0) {
      throw new FrameRefused("context", "A reset frame, where none is carried");
    }
    String json;
    try {
      json =
          StandardCharsets.UTF_8
              .newDecoder()
              .onMalformedInput(CodingErrorAction.REPORT)
              .onUnmappableCharacter(CodingErrorAction.REPORT)
              .decode(ByteBuffer.wrap(payload))
              .toString();
    } catch (CharacterCodingException error) {
      throw new FrameRefused("malformed", "The frame's payload is not UTF-8");
    }
    Object parsed;
    try {
      parsed = Json.parse(json);
    } catch (Json.ParseError error) {
      throw new FrameRefused("malformed", "The frame's message is not JSON");
    }
    if (!(parsed instanceof Map) || !(((Map<String, Object>) parsed).get("op") instanceof String)) {
      throw new FrameRefused("malformed", "The frame's message is not an object with a string op");
    }
    Map<String, Object> message = (Map<String, Object>) parsed;
    String op = (String) message.get("op");
    if (!seqFits(op, seq)) {
      throw new FrameRefused("context", "seq " + seq + " cannot carry \"" + op + "\": 0 is for hello, welcome, ack and a refusal's close");
    }
    if (isHandshake(op, seq) != ((flags & FLAG_HANDSHAKE) != 0)) {
      throw new FrameRefused("context", "HANDSHAKE is set exactly on hello, welcome and a refusal's close");
    }
    if (!frameFits(op, seq, sid)) {
      throw new FrameRefused("context", "\"" + op + "\" cannot be MAC'd with this sid");
    }
    return new Opened(pn, seq, ack, message, json, keyIndex);
  }

  /** A value as a safe whole number, or {@code null}. */
  static Long whole(Object value) {
    return value instanceof Json.Num ? ((Json.Num) value).safeLong() : null;
  }

  /** The {@code hello} nonces seen, each until its {@code t} leaves the window. */
  static final Map<String, Long> HELLO_NONCES = new LinkedHashMap<>();

  /** False when {@code nonce} was seen within the window. */
  static boolean rememberNonce(String nonce, long until, long at) {
    synchronized (HELLO_NONCES) {
      HELLO_NONCES.values().removeIf(expires -> expires <= at);
      if (HELLO_NONCES.containsKey(nonce)) {
        return false;
      }
      HELLO_NONCES.put(nonce, until);
      return true;
    }
  }

  /** The sessions open, told when the executor drains. */
  static final Set<Session> SESSIONS = ConcurrentHashMap.newKeySet();

  static final ScheduledExecutorService TIMERS = Executors.newScheduledThreadPool(2, Executor::daemon);

  /** One connection's streams, and how to half-close it. */
  interface Connection {
    InputStream in() throws IOException;

    OutputStream out() throws IOException;

    /** Ends this side's writes, so what was sent still arrives; false where the transport cannot. */
    boolean halfClose();

    void close();
  }

  /** One connection: the preface and the handshake, then messages both ways. */
  static final class Session {
    final Connection conn;
    final boolean confidential;
    final OutputStream out;
    String key = Executor.SECRETS.get(0);
    volatile String sid = "";
    byte[] sealKey;
    byte[] openKey;
    long pn = 0;
    long sent = 0;
    long received = 0;
    long acked = 0;
    long peerPn = -1;
    boolean ended = false;
    volatile boolean draining = false;
    Object worker;
    final Map<String, Object> running = new ConcurrentHashMap<>();
    long heartbeatMs = Executor.HEARTBEAT_MS;
    long ackDelayMs = ACK_DELAY_MS;
    boolean ackPending = false;
    ScheduledFuture<?> beat;

    Session(Connection conn, boolean confidential) throws IOException {
      this.conn = conn;
      this.confidential = confidential;
      this.out = conn.out();
    }

    /** Sends one message: numbered when sequenced, carrying what was received, behind its length. */
    synchronized void send(Map<String, Object> message, String to) {
      if (ended) {
        return;
      }
      String op = (String) message.get("op");
      long seq = 0;
      if (!unsequenced(op)) {
        seq = ++sent;
      }
      try {
        byte[] frame = encode(Json.write(message), to == null ? sid : to, "e", pn, seq, received, key, op.equals("welcome") ? null : sealKey);
        pn++;
        acked = received;
        out.write(ByteBuffer.allocate(4).putInt(frame.length).array());
        out.write(frame);
        out.flush();
      } catch (IOException error) {
        ended = true;
      } catch (GeneralSecurityException error) {
        throw new IllegalStateException(error);
      }
    }

    void send(Map<String, Object> message) {
      send(message, null);
    }

    /** Reads the connection's frames in turn until it ends. */
    void serve() {
      try {
        out.write(PREFACE);
        out.flush();
        DataInputStream in = new DataInputStream(conn.in());
        byte[] preface = new byte[PREFACE.length];
        in.readFully(preface);
        if (!Arrays.equals(preface, PREFACE)) {
          throw new Closed(null);
        }
        while (true) {
          int size = in.readInt();
          if (size < MIN_LENGTH || size > maxFrameBytes()) {
            // The protocol closes the connection: no frame can say why.
            throw new Closed(null);
          }
          byte[] frame = new byte[size];
          in.readFully(frame);
          if (sid.isEmpty()) {
            handshake(frame);
          } else {
            frame(frame);
          }
        }
      } catch (Closed closed) {
        end(closed.code);
      } catch (EOFException error) {
        finish();
        conn.close();
      } catch (IOException error) {
        finish();
        conn.close();
      } catch (RuntimeException error) {
        error.printStackTrace();
        end("INTERNAL");
      }
    }

    /**
     * Refuses a {@code hello} whose MAC verified: a {@code close} naming
     * {@code code} in the {@code welcome}'s place, at seq 0 with HANDSHAKE,
     * MAC'd with the {@code hello}'s nonce under the key that verified it,
     * since TCP carries no close reason. A {@code hello} with no usable nonce
     * gets none. Answers what to throw.
     */
    synchronized Closed refuse(String code, Object nonce, List<Object> supported) {
      if (nonce instanceof String text && NONCE.matcher(text).matches()) {
        Map<String, Object> close = new LinkedHashMap<>();
        close.put("op", "close");
        close.put("code", code);
        if (supported != null) {
          close.put("supported", supported);
        }
        close.put("at", Executor.now());
        try {
          byte[] frame = encode(Json.write(close), text, "e", pn, 0, 0, key, null);
          pn++;
          out.write(ByteBuffer.allocate(4).putInt(frame.length).array());
          out.write(frame);
          out.flush();
        } catch (IOException error) {
          ended = true;
        } catch (GeneralSecurityException error) {
          throw new IllegalStateException(error);
        }
      }
      return new Closed(null);
    }

    /**
     * Answers a valid {@code hello} with {@code welcome}. One that does not
     * verify is refused by closing with no answer: nothing is signed for a
     * stranger.
     */
    @SuppressWarnings("unchecked")
    void handshake(byte[] bytes) throws Closed {
      Opened opened;
      try {
        opened = open(bytes, "-", "g", Executor.SECRETS, null, maxFrameBytes());
      } catch (FrameRefused refused) {
        throw new Closed(null); // SIGNATURE_INVALID, or not a frame at all.
      }
      // It verified: from here on, a refusal is signed with the key that did.
      key = Executor.SECRETS.get(opened.key());
      Map<String, Object> hello = opened.message();
      long at = Executor.now();
      Object nonceValue = hello.get("nonce");
      if (!"hello".equals(hello.get("op")) || !"gateway".equals(hello.get("role")) || !(nonceValue instanceof String) || !NONCE.matcher((String) nonceValue).matches()) {
        throw refuse("VALIDATION", nonceValue, null);
      }
      String nonce = (String) nonceValue;
      Long t = whole(hello.get("t"));
      if (t == null || t < 0 || Math.abs(at - t * 1000) > Executor.WINDOW_MS) {
        throw refuse("SIGNATURE_TIMESTAMP", nonce, null);
      }
      if (!rememberNonce(nonce, t * 1000 + Executor.WINDOW_MS + 1, at)) {
        throw refuse("REPLAYED", nonce, null);
      }
      boolean speaks = false;
      if (hello.get("protocols") instanceof List) {
        for (Object entry : (List<Object>) hello.get("protocols")) {
          Long version = whole(entry);
          speaks |= version != null && version == 1;
        }
      }
      if (!speaks) {
        throw refuse("UNSUPPORTED_PROTOCOL", nonce, List.of(1L));
      }
      peerPn = opened.pn();
      if (hello.get("worker") instanceof Map) {
        worker = hello.get("worker");
      }
      Map<String, Object> want = hello.get("want") instanceof Map ? (Map<String, Object>) hello.get("want") : Map.of();
      Long asked = whole(want.get("heartbeatMs"));
      if (asked == null) {
        asked = whole(want.get("keepaliveMs"));
      }
      if (asked != null && asked >= 1) {
        heartbeatMs = Math.max(heartbeatMs, asked);
      }
      Long delay = whole(want.get("ackDelayMs"));
      if (delay != null && delay >= 0) {
        ackDelayMs = Math.min(delay, MAX_ACK_DELAY_MS);
      }
      byte[] random = new byte[16];
      RANDOM.nextBytes(random);
      String own = Base64.getUrlEncoder().withoutPadding().encodeToString(random);
      // Sealed when the gateway asks, or when nothing else hides the frames.
      boolean seal = Boolean.TRUE.equals(hello.get("seal")) || !confidential;
      Map<String, Object> features = new LinkedHashMap<>();
      for (String feature : List.of("cancel", "health", "canary", "replay-protection", "idempotency", "fencing", "attempt-status", "session")) {
        features.put(feature, "v1");
      }
      Map<String, Object> timing = new LinkedHashMap<>();
      Long keepalive = whole(want.get("keepaliveMs"));
      if (keepalive != null && keepalive >= 1) {
        timing.put("keepaliveMs", Json.Num.of(keepalive));
      }
      timing.put("heartbeatMs", Json.Num.of(heartbeatMs));
      long stamp = Executor.now();
      Map<String, Object> welcome =
          Executor.object(
              Executor.kv("op", "welcome"),
              Executor.kv("v", Json.Num.of(1)),
              Executor.kv("protocol", Json.Num.of(1)),
              Executor.kv("role", "executor"),
              Executor.kv("nonce", own),
              Executor.kv("name", Executor.NAME),
              Executor.kv("runtime", "java/" + System.getProperty("java.version")),
              Executor.kv("sdk", Executor.SDK),
              Executor.kv("names", new ArrayList<Object>(Executor.HANDLERS.keySet())),
              Executor.kv("maxBatch", Json.Num.of(Executor.MAX_BATCH)),
              Executor.kv("maxDurationMs", Json.Num.of(Executor.MAX_DURATION_MS)),
              Executor.kv("maxMessageBytes", Json.Num.of(Executor.MAX_BODY_BYTES)),
              Executor.kv("features", features),
              Executor.kv("timing", timing),
              Executor.kv("capacity", Executor.capacity()),
              Executor.kv("resumed", null));
      if (seal) {
        welcome.put("seal", true);
      }
      welcome.put("now", Json.Num.of(stamp));
      welcome.put("at", Json.Num.of(stamp));
      send(welcome, nonce);
      String opening = nonce + "." + own;
      synchronized (this) {
        if (seal) {
          byte[][] keys = sessionKeys(key, opening);
          openKey = keys[0];
          sealKey = keys[1];
        }
        sid = opening;
      }
      SESSIONS.add(this);
      beat =
          TIMERS.scheduleAtFixedRate(
              () ->
                  send(
                      Executor.object(
                          Executor.kv("op", "heartbeat"),
                          Executor.kv("running", new ArrayList<>(running.values())),
                          Executor.kv("capacity", Executor.capacity()),
                          Executor.kv("at", Json.Num.of(Executor.now())))),
              heartbeatMs,
              heartbeatMs,
              TimeUnit.MILLISECONDS);
      if (Executor.draining) {
        drain();
      }
    }

    /** One frame of the session, after the handshake. */
    void frame(byte[] bytes) throws Closed {
      Opened opened;
      try {
        opened = open(bytes, sid, "g", List.of(key), openKey, maxFrameBytes());
      } catch (FrameRefused refused) {
        throw new Closed(refused.reason.equals("mac") ? "SIGNATURE_INVALID" : "VALIDATION");
      }
      if (opened.pn() <= peerPn) {
        throw new Closed("VALIDATION"); // Sent again by someone else: a stream never reorders.
      }
      peerPn = opened.pn();
      synchronized (this) {
        if (opened.ack() > sent) {
          throw new Closed("VALIDATION"); // An acknowledgement of a frame never sent.
        }
        if (opened.seq() != 0) {
          if (opened.seq() <= received) {
            return; // A duplicate.
          }
          if (opened.seq() != received + 1) {
            throw new Closed("SEQUENCE_GAP");
          }
          received = opened.seq();
          scheduleAck();
        }
      }
      dispatch(opened.message());
    }

    /** What was received is acknowledged by the next frame sent, or by a bare {@code ack} after the delay. */
    synchronized void scheduleAck() {
      if (ackPending) {
        return;
      }
      ackPending = true;
      TIMERS.schedule(
          () -> {
            boolean behind;
            synchronized (this) {
              ackPending = false;
              behind = acked < received;
            }
            if (behind) {
              send(Executor.object(Executor.kv("op", "ack")));
            }
          },
          ackDelayMs,
          TimeUnit.MILLISECONDS);
    }

    /** Tells the worker to send this session's next attempts elsewhere; what runs is still answered. */
    void drain() {
      synchronized (this) {
        if (draining) {
          return;
        }
        draining = true;
      }
      send(Executor.object(Executor.kv("op", "close"), Executor.kv("code", "DRAINING"), Executor.kv("drain", true), Executor.kv("at", Json.Num.of(Executor.now()))));
    }

    void problem(String code, String detail) {
      Map<String, Object> problem =
          Executor.object(
              Executor.kv("type", "urn:bun-jobs:error:" + code),
              Executor.kv("title", Executor.TITLES.getOrDefault(code, code)),
              Executor.kv("status", Json.Num.of(400)),
              Executor.kv("code", code),
              Executor.kv("detail", detail));
      send(Executor.object(Executor.kv("op", "problem"), Executor.kv("problem", problem), Executor.kv("fatal", false), Executor.kv("at", Json.Num.of(Executor.now()))));
    }

    @SuppressWarnings("unchecked")
    void dispatch(Map<String, Object> received) throws Closed {
      String op = (String) received.get("op");
      Map<String, Object> message = received;
      if (op.equals("invoke") || op.equals("cancel") || op.equals("status")) {
        // A session's messages carry no envelope version, and an invoke may leave its worker to the hello.
        message = new LinkedHashMap<>(received);
        message.put("v", Json.Num.of(1));
        message.putIfAbsent("id", "session");
        if (op.equals("invoke") && !message.containsKey("worker") && worker != null) {
          message.put("worker", worker);
        }
        if (!Executor.validate(message).isEmpty()) {
          problem("VALIDATION", "The message does not match its op's schema");
          return;
        }
      }
      Object id = message.get("id");
      switch (op) {
        case "invoke" -> invoke(message);
        case "cancel" -> Executor.cancelJobs((List<Object>) message.get("jobs"), message.get("reason"));
        case "status" -> {
          List<Object> jobs = new ArrayList<>();
          for (Object ref : (List<Object>) message.get("jobs")) {
            jobs.add(Executor.statusOf((Map<String, Object>) ref));
          }
          send(Executor.object(Executor.kv("op", "status-result"), Executor.kv("jobs", jobs), Executor.kv("at", Json.Num.of(Executor.now()))));
        }
        case "ping" -> send(Executor.object(Executor.kv("op", "pong"), Executor.kv("id", id), Executor.kv("capacity", Executor.capacity()), Executor.kv("at", Json.Num.of(Executor.now()))));
        case "health" -> {
          Map<String, Object> current = Executor.capacity();
          boolean ok = Boolean.TRUE.equals(current.get("accepting")) && !draining;
          send(
              Executor.object(
                  Executor.kv("op", "health-result"),
                  Executor.kv("id", id),
                  Executor.kv("ok", ok),
                  Executor.kv("capacity", current),
                  Executor.kv("checks", List.of()),
                  Executor.kv("at", Json.Num.of(Executor.now()))));
        }
        case "close" -> throw new Closed(null);
        case "ack", "problem" -> {}
        default -> problem("UNSUPPORTED_OP", "An executor does not take \"" + op + "\"");
      }
    }

    @SuppressWarnings("unchecked")
    void invoke(Map<String, Object> envelope) {
      Set<Object> seen = new HashSet<>();
      List<Object> jobs = (List<Object>) envelope.get("jobs");
      for (int index = 0; index < jobs.size(); index++) {
        Map<String, Object> job = (Map<String, Object>) jobs.get(index);
        if (!seen.add(job.get("id"))) {
          continue;
        }
        boolean refusing = draining || Executor.draining;
        if (refusing || index >= Executor.MAX_BATCH) {
          Map<String, Object> refusal = Executor.rejected(job, refusing ? "DRAINING" : "BUSY", 0L);
          refusal.put("at", Json.Num.of(Executor.now()));
          send(refusal);
          continue;
        }
        Executor.daemon(() -> one(envelope, job)).start();
      }
    }

    void one(Map<String, Object> envelope, Map<String, Object> job) {
      String slot = job.get("id") + "#" + Executor.num(job, "attempt");
      long[] pseq = {0};
      boolean[] streamed = {false};
      Executor.Watch watch =
          new Executor.Watch() {
            @Override
            public void started(boolean duplicate) {
              streamed[0] = true;
              running.put(slot, Executor.object(Executor.kv("job", job.get("id")), Executor.kv("attempt", job.get("attempt")), Executor.kv("since", Json.Num.of(Executor.now()))));
              Map<String, Object> message =
                  Executor.object(Executor.kv("op", "accepted"), Executor.kv("job", job.get("id")), Executor.kv("attempt", job.get("attempt")), Executor.kv("fence", job.get("fence")));
              if (duplicate) {
                message.put("duplicate", true);
              }
              message.put("at", Json.Num.of(Executor.now()));
              send(message);
            }

            @Override
            public void event(String kind, Object value, long at) {
              if (kind.equals("progress")) {
                send(
                    Executor.object(
                        Executor.kv("op", "progress"),
                        Executor.kv("job", job.get("id")),
                        Executor.kv("attempt", job.get("attempt")),
                        Executor.kv("pseq", Json.Num.of(++pseq[0])),
                        Executor.kv("progress", value),
                        Executor.kv("at", Json.Num.of(at))));
              } else {
                send(
                    Executor.object(
                        Executor.kv("op", "log"),
                        Executor.kv("job", job.get("id")),
                        Executor.kv("attempt", job.get("attempt")),
                        Executor.kv("level", "info"),
                        Executor.kv("message", value),
                        Executor.kv("at", Json.Num.of(at))));
              }
            }
          };
      Map<String, Object> outcome;
      try {
        outcome = Executor.runJob(envelope, job, watch);
      } catch (Exception error) {
        error.printStackTrace();
        return;
      } finally {
        running.remove(slot);
      }
      Map<String, Object> sending = new LinkedHashMap<>(outcome);
      if (streamed[0]) {
        // Lines already sent as frames are not sent twice.
        sending.remove("logs");
      }
      sending.put("at", Json.Num.of(Executor.now()));
      send(sending);
    }

    /** Sends {@code close} when there is a session to send it on, then half-closes: what was sent still arrives. */
    void end(String code) {
      if (code != null && !sid.isEmpty()) {
        send(Executor.object(Executor.kv("op", "close"), Executor.kv("code", code), Executor.kv("at", Json.Num.of(Executor.now()))));
      }
      finish();
      if (conn.halfClose()) {
        // Read what is left, so closing sends no reset over the frames still on their way.
        try {
          InputStream in = conn.in();
          byte[] sink = new byte[4096];
          while (in.read(sink) >= 0) {
            // Discarded.
          }
        } catch (IOException error) {
          // Closed below.
        }
      }
      conn.close();
    }

    /** Stops the session's timers; nothing more is sent. */
    synchronized void finish() {
      ended = true;
      if (beat != null) {
        beat.cancel(false);
      }
      SESSIONS.remove(this);
    }
  }

  /** A connection over a socket (plain TCP or TLS). */
  static Connection of(Socket socket) {
    return new Connection() {
      public InputStream in() throws IOException {
        return socket.getInputStream();
      }

      public OutputStream out() throws IOException {
        return socket.getOutputStream();
      }

      public boolean halfClose() {
        if (socket instanceof SSLSocket) {
          return false; // TLS closes with close_notify instead.
        }
        try {
          socket.setSoTimeout(1_000);
          socket.shutdownOutput();
          return true;
        } catch (IOException error) {
          return false;
        }
      }

      public void close() {
        try {
          socket.close();
        } catch (IOException error) {
          // Already closed.
        }
      }
    };
  }

  /** A connection over a Unix socket. */
  static Connection of(SocketChannel channel) {
    InputStream in = Channels.newInputStream(channel);
    OutputStream out = Channels.newOutputStream(channel);
    return new Connection() {
      public InputStream in() {
        return in;
      }

      public OutputStream out() {
        return out;
      }

      public boolean halfClose() {
        try {
          channel.shutdownOutput();
          return true;
        } catch (IOException error) {
          return false;
        }
      }

      public void close() {
        try {
          channel.close();
        } catch (IOException error) {
          // Already closed.
        }
      }
    };
  }

  /** A PEM file's blocks of {@code kind}, decoded. */
  static List<byte[]> pem(Path file, String kind) throws IOException {
    List<byte[]> blocks = new ArrayList<>();
    String text = Files.readString(file);
    String begin = "-----BEGIN " + kind + "-----";
    String end = "-----END " + kind + "-----";
    int at = text.indexOf(begin);
    while (at >= 0) {
      int stop = text.indexOf(end, at);
      blocks.add(Base64.getMimeDecoder().decode(text.substring(at + begin.length(), stop)));
      at = text.indexOf(begin, stop);
    }
    return blocks;
  }

  /** A TLS server socket from a PEM certificate chain and a PKCS #8 key, agreeing on ALPN bun-jobs/1. */
  static SSLServerSocket tlsServer(String certFile, String keyFile, InetAddress host, int port) throws IOException, GeneralSecurityException {
    CertificateFactory factory = CertificateFactory.getInstance("X.509");
    List<Certificate> chain = new ArrayList<>();
    for (byte[] block : pem(Path.of(certFile), "CERTIFICATE")) {
      chain.add(factory.generateCertificate(new ByteArrayInputStream(block)));
    }
    List<byte[]> keys = pem(Path.of(keyFile), "PRIVATE KEY");
    if (chain.isEmpty() || keys.isEmpty()) {
      throw new IllegalArgumentException("EXECUTOR_TLS_CERT holds a PEM certificate and EXECUTOR_TLS_KEY a PEM PKCS #8 private key");
    }
    PrivateKey privateKey = null;
    for (String algorithm : List.of("EC", "RSA", "Ed25519")) {
      try {
        privateKey = KeyFactory.getInstance(algorithm).generatePrivate(new PKCS8EncodedKeySpec(keys.get(0)));
        break;
      } catch (GeneralSecurityException error) {
        // Another algorithm.
      }
    }
    if (privateKey == null) {
      throw new IllegalArgumentException("EXECUTOR_TLS_KEY: an EC, RSA or Ed25519 key in PKCS #8");
    }
    KeyStore store = KeyStore.getInstance("PKCS12");
    store.load(null, null);
    char[] password = new char[0];
    store.setKeyEntry("executor", privateKey, password, chain.toArray(new Certificate[0]));
    KeyManagerFactory managers = KeyManagerFactory.getInstance(KeyManagerFactory.getDefaultAlgorithm());
    managers.init(store, password);
    SSLContext context = SSLContext.getInstance("TLS");
    context.init(managers.getKeyManagers(), null, null);
    SSLServerSocket server = (SSLServerSocket) context.getServerSocketFactory().createServerSocket(port, 64, host);
    SSLParameters parameters = server.getSSLParameters();
    parameters.setApplicationProtocols(new String[] {ALPN});
    server.setSSLParameters(parameters);
    return server;
  }

  /** Serves the tcp binding until SIGTERM, then drains and exits 0. */
  static void serve() throws Exception {
    String unix = Executor.env("EXECUTOR_UNIX", "");
    String certFile = Executor.env("EXECUTOR_TLS_CERT", "");
    String keyFile = Executor.env("EXECUTOR_TLS_KEY", "");
    if (certFile.isEmpty() != keyFile.isEmpty()) {
      System.err.println("EXECUTOR_TLS_CERT and EXECUTOR_TLS_KEY are set together");
      System.exit(2);
    }
    Runnable stopListening;
    String url;
    if (!unix.isEmpty()) {
      ServerSocketChannel server = ServerSocketChannel.open(StandardProtocolFamily.UNIX);
      server.bind(UnixDomainSocketAddress.of(unix));
      url = "unix://" + unix;
      stopListening =
          () -> {
            try {
              server.close();
              Files.deleteIfExists(Path.of(unix));
            } catch (IOException error) {
              // Already closed.
            }
          };
      Executor.daemon(
              () -> {
                while (server.isOpen()) {
                  try {
                    Session session = new Session(of(server.accept()), true);
                    Executor.daemon(session::serve).start();
                  } catch (IOException error) {
                    return;
                  }
                }
              })
          .start();
    } else {
      InetAddress host = InetAddress.getByName(Executor.HOST);
      boolean tls = !certFile.isEmpty();
      ServerSocket server = tls ? tlsServer(certFile, keyFile, host, Executor.PORT) : new ServerSocket(Executor.PORT, 64, host);
      String shown = Executor.HOST.contains(":") ? "[" + Executor.HOST + "]" : Executor.HOST;
      url = (tls ? "tcp+tls" : "tcp") + "://" + shown + ":" + server.getLocalPort();
      stopListening =
          () -> {
            try {
              server.close();
            } catch (IOException error) {
              // Already closed.
            }
          };
      Executor.daemon(
              () -> {
                while (!server.isClosed()) {
                  try {
                    Socket socket = server.accept();
                    // Small frames go out at once, and a dead peer is noticed even on a quiet session.
                    socket.setTcpNoDelay(true);
                    socket.setKeepAlive(true);
                    boolean confidential = tls || socket.getInetAddress().isLoopbackAddress();
                    Session session = new Session(of(socket), confidential);
                    Executor.daemon(session::serve).start();
                  } catch (IOException error) {
                    if (server.isClosed()) {
                      return;
                    }
                  }
                }
              })
          .start();
    }
    Executor.report(Executor.object(Executor.kv("listening", url), Executor.kv("pid", Json.Num.of(ProcessHandle.current().pid()))));
    CountDownLatch drained = new CountDownLatch(1);
    // SIGTERM runs the shutdown hooks while the sessions' threads go on, so the
    // drain happens here; halt(0) then ends the process with status 0.
    Runtime.getRuntime()
        .addShutdownHook(
            new Thread(
                () -> {
                  Executor.draining = true;
                  for (Session session : SESSIONS) {
                    session.drain();
                  }
                  Executor.onRelease =
                      () -> {
                        synchronized (Executor.LOCK) {
                          if (Executor.inFlight == 0) {
                            drained.countDown();
                          }
                        }
                      };
                  Executor.onRelease.run();
                  try {
                    drained.await(Executor.DRAIN_GRACE_MS, TimeUnit.MILLISECONDS);
                    // The outcomes are sent from their attempts' threads: a moment to write them.
                    Thread.sleep(100);
                  } catch (InterruptedException error) {
                    Thread.currentThread().interrupt();
                  }
                  stopListening.run();
                  List<Thread> ending = new ArrayList<>();
                  for (Session session : new ArrayList<>(SESSIONS)) {
                    Thread thread = new Thread(() -> session.end("DRAINING"));
                    ending.add(thread);
                    thread.start();
                  }
                  for (Thread thread : ending) {
                    try {
                      thread.join(2_000);
                    } catch (InterruptedException error) {
                      Thread.currentThread().interrupt();
                    }
                  }
                  Runtime.getRuntime().halt(0);
                }));
    Thread.currentThread().join();
  }

  /** What the self-test's binary inputs give: frames built, frames opened, sealed keys. */
  @SuppressWarnings("unchecked")
  static Map<String, Object> selfTest(Map<String, Object> input) throws GeneralSecurityException {
    HexFormat hex = HexFormat.of();
    List<Object> built = new ArrayList<>();
    for (Object item : (List<Object>) input.get("binary")) {
      Map<String, Object> v = (Map<String, Object>) item;
      byte[] sealKey = null;
      if (Boolean.TRUE.equals(v.get("seal"))) {
        byte[][] keys = sessionKeys(Executor.str(v, "secret"), Executor.str(v, "sid"));
        sealKey = Executor.str(v, "dir").equals("g") ? keys[0] : keys[1];
      }
      built.add(hex.formatHex(encode(Executor.str(v, "json"), Executor.str(v, "sid"), Executor.str(v, "dir"), longOr(v, "pn"), longOr(v, "seq"), longOr(v, "ack"), Executor.str(v, "secret"), sealKey)));
    }
    List<Object> opened = new ArrayList<>();
    for (Object item : (List<Object>) input.get("binaryOpen")) {
      Map<String, Object> v = (Map<String, Object>) item;
      byte[] openKey = null;
      if (Boolean.TRUE.equals(v.get("sealed"))) {
        byte[][] keys = sessionKeys(Executor.str(v, "secret"), Executor.str(v, "sid"));
        openKey = Executor.str(v, "dir").equals("g") ? keys[0] : keys[1];
      }
      try {
        opened.add("OK " + open(hex.parseHex(Executor.str(v, "frameHex")), Executor.str(v, "sid"), Executor.str(v, "dir"), List.of(Executor.str(v, "secret")), openKey, 0).json());
      } catch (FrameRefused refused) {
        opened.add(refused.reason);
      }
    }
    List<Object> sealKeys = new ArrayList<>();
    for (Object item : (List<Object>) input.get("sealKeys")) {
      Map<String, Object> v = (Map<String, Object>) item;
      byte[][] keys = sessionKeys(Executor.str(v, "secret"), Executor.str(v, "sid"));
      sealKeys.add(Executor.object(Executor.kv("g", hex.formatHex(keys[0])), Executor.kv("e", hex.formatHex(keys[1]))));
    }
    return Executor.object(Executor.kv("binary", built), Executor.kv("binaryOpen", opened), Executor.kv("sealKeys", sealKeys));
  }

  static long longOr(Map<String, Object> vector, String key) {
    Long value = whole(vector.get(key));
    return value == null ? 0 : value;
  }
}
