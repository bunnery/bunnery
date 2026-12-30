// The tcp binding: one session per connection, in binary frames, over TLS
// (EXECUTOR_TLS_CERT and EXECUTOR_TLS_KEY), a Unix socket (EXECUTOR_UNIX) or
// plain TCP. A plain session from another host is sealed with AES-256-GCM; a
// loopback one only when the hello asks. A dropped session is not resumed:
// the worker asks `status` on its next.

using System.Buffers.Binary;
using System.Collections.Concurrent;
using System.Net;
using System.Net.Security;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Security.Authentication;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace BunJobs;

/// <summary>A frame refused, with its reason: too-large, malformed, mac or context.</summary>
public sealed class FrameRefused(string reason, string detail) : Exception(detail)
{
    public string Reason { get; } = reason;
}

/// <summary>The session ends, with the code its close carries (null: none).</summary>
public sealed class SessionClosed(string? code) : Exception(code ?? "closed")
{
    public string? Code { get; } = code;
}

/// <summary>A frame that passed every check.</summary>
public sealed record Opened(long Pn, long Seq, long Ack, JsonObject Message, string Json, int Key);

public static partial class Tcp
{
    /// <summary>What each side sends first on a connection.</summary>
    public static readonly byte[] Preface = "BJRP/1\r\n"u8.ToArray();
    /// <summary>The protocol a TLS connection agrees on.</summary>
    public const string Alpn = "bun-jobs/1";
    public const int HeaderBytes = 48;
    public const int MacBytes = 32;
    public const int AeadTagBytes = 16;
    public const int FlagSequenced = 0x01;
    public const int FlagSealed = 0x02;
    public const int FlagHandshake = 0x04;
    public const int FlagReset = 0x08;
    public const int KnownFlags = 0x0f;
    /// <summary>A header, a byte of payload and the shorter tag.</summary>
    public const int MinFrameBytes = HeaderBytes + 1 + AeadTagBytes;
    /// <summary>The smallest length a connection may announce.</summary>
    public const int MinLength = 64;
    public const long AckDelayMs = 50;
    public const long MaxAckDelayMs = 1_000;
    private const long MaxCounter = 9_007_199_254_740_991;
    private const string Sdk = "bunnery-reference-csharp/1";

    /// <summary>A frame nonce: 16 random bytes, base64url without padding.</summary>
    [GeneratedRegex(@"^[A-Za-z0-9_-]{22}$")]
    public static partial Regex NoncePattern();

    private static readonly UTF8Encoding StrictUtf8 = new(false, true);

    public static int MaxFrameBytes => (int)Config.MaxBodyBytes + HeaderBytes + MacBytes;

    public static bool Unsequenced(string op) => op is "hello" or "welcome" or "ack";

    /// <summary>A refusal: a close at seq 0, sent in the welcome's place for a hello that verified, MAC'd with its nonce.</summary>
    public static bool IsRefusal(string op, long seq) => op == "close" && seq == 0;

    /// <summary>seq is 0 exactly for hello, welcome, ack and a refusal.</summary>
    public static bool SeqFits(string op, long seq) => (seq == 0) == (Unsequenced(op) || IsRefusal(op, seq));

    /// <summary>HANDSHAKE is set on hello, welcome and a refusal.</summary>
    public static bool IsHandshake(string op, long seq) => op is "hello" or "welcome" || IsRefusal(op, seq);

    /// <summary>SidFits, and a refusal is MAC'd with a nonce alone.</summary>
    public static bool FrameFits(string op, long seq, string sid) =>
        IsRefusal(op, seq) ? NoncePattern().IsMatch(sid) : SidFits(op, sid);

    private static byte[] Prefix(string sid, string dir) => Encoding.UTF8.GetBytes($"BJ1b\n{sid}\n{dir}\n");

    /// <summary>A hello is MAC'd with "-", a welcome with a nonce, nothing else with "-".</summary>
    public static bool SidFits(string op, string sid) => op switch
    {
        "hello" => sid == "-",
        "welcome" => NoncePattern().IsMatch(sid),
        _ => sid != "-",
    };

    /// <summary>The AES-GCM nonce: the sender's direction constant, then its pn.</summary>
    private static byte[] AeadNonce(string dir, long pn)
    {
        var nonce = new byte[12];
        BinaryPrimitives.WriteUInt32BigEndian(nonce, dir == "g" ? 0x67u : 0x65u);
        BinaryPrimitives.WriteInt64BigEndian(nonce.AsSpan(4), pn);
        return nonce;
    }

    private static byte[] Hmac(byte[] key, params byte[][] parts)
    {
        using var mac = IncrementalHash.CreateHMAC(HashAlgorithmName.SHA256, key);
        foreach (var part in parts)
        {
            mac.AppendData(part);
        }
        return mac.GetHashAndReset();
    }

    private static byte[] Concat(params byte[][] parts)
    {
        var output = new byte[parts.Sum(part => part.Length)];
        var at = 0;
        foreach (var part in parts)
        {
            part.CopyTo(output, at);
            at += part.Length;
        }
        return output;
    }

    /// <summary>A sealed session's two direction keys, over its two nonces: g, then e.</summary>
    public static (byte[] G, byte[] E) SessionKeys(string key, string sid)
    {
        var parts = sid.Split('.');
        if (parts.Length != 2 || !NoncePattern().IsMatch(parts[0]) || !NoncePattern().IsMatch(parts[1]))
        {
            throw new ArgumentException("A sealed session's sid is its two 22-character nonces, joined by a dot");
        }
        var salt = Concat(FromBase64Url(parts[0]), FromBase64Url(parts[1]));
        var ikm = Encoding.UTF8.GetBytes(key);
        return (HKDF.DeriveKey(HashAlgorithmName.SHA256, ikm, 32, salt, "bun-jobs/1 aead g"u8.ToArray()),
            HKDF.DeriveKey(HashAlgorithmName.SHA256, ikm, 32, salt, "bun-jobs/1 aead e"u8.ToArray()));
    }

    private static byte[] FromBase64Url(string text) =>
        Convert.FromBase64String(text.Replace('-', '+').Replace('_', '/') + new string('=', (4 - text.Length % 4) % 4));

    private static string ToBase64Url(byte[] bytes) => Convert.ToBase64String(bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_');

    private static string OpOf(string json)
    {
        try
        {
            if (Protocol.Loads(Encoding.UTF8.GetBytes(json)) is JsonObject message && Protocol.Text(message["op"]) is string op)
            {
                return op;
            }
        }
        catch (JsonException)
        {
            // Not a message: refused below.
        }
        throw new ArgumentException("A frame carries a JSON object with a string op");
    }

    /// <summary>
    /// One binary frame around a message's JSON: the flags follow its op and
    /// seq; MAC'd with key, or sealed with sealKey (the sender's direction key).
    /// </summary>
    public static byte[] Encode(string json, string sid, string dir, long pn, long seq, long ack, string key, byte[]? sealKey)
    {
        var op = OpOf(json);
        if (!SeqFits(op, seq) || !FrameFits(op, seq, sid))
        {
            throw new ArgumentException($"\"{op}\" cannot be sent with seq {seq} under sid {sid}");
        }
        var flags = (seq > 0 ? FlagSequenced : 0) | (IsHandshake(op, seq) ? FlagHandshake : 0) | (sealKey is null ? 0 : FlagSealed);
        var head = new byte[HeaderBytes];
        head[0] = (byte)'B';
        head[1] = (byte)'J';
        head[2] = 1;
        head[3] = (byte)flags;
        BinaryPrimitives.WriteInt64BigEndian(head.AsSpan(12), pn);
        BinaryPrimitives.WriteInt64BigEndian(head.AsSpan(20), seq);
        BinaryPrimitives.WriteInt64BigEndian(head.AsSpan(28), ack);
        BinaryPrimitives.WriteUInt16BigEndian(head.AsSpan(46), 1);
        var payload = Encoding.UTF8.GetBytes(json);
        var prefix = Prefix(sid, dir);
        if (sealKey is not null)
        {
            var sealedPayload = new byte[payload.Length];
            var tag = new byte[AeadTagBytes];
            using var aes = new AesGcm(sealKey, AeadTagBytes);
            aes.Encrypt(AeadNonce(dir, pn), payload, sealedPayload, tag, Concat(prefix, head));
            return Concat(head, sealedPayload, tag);
        }
        return Concat(head, payload, Hmac(Encoding.UTF8.GetBytes(key), prefix, head, payload));
    }

    private static long Counter(byte[] bytes, int offset)
    {
        var value = BinaryPrimitives.ReadInt64BigEndian(bytes.AsSpan(offset));
        return value < 0 || value > MaxCounter ? -1 : value;
    }

    /// <summary>
    /// Checks a frame in the protocol's order (its size, its shape, its tag,
    /// then its message). openKey is the sender's direction key on a sealed
    /// session, which then refuses a frame that is not sealed.
    /// </summary>
    public static Opened Open(byte[] bytes, string sid, string dir, IReadOnlyList<string> keys, byte[]? openKey, int maxBytes)
    {
        if (maxBytes > 0 && bytes.Length > maxBytes)
        {
            throw new FrameRefused("too-large", $"The frame is over {maxBytes} bytes");
        }
        if (bytes.Length < MinFrameBytes)
        {
            throw new FrameRefused("malformed", "The frame is shorter than a header and a tag");
        }
        var flags = bytes[3];
        var pn = Counter(bytes, 12);
        var seq = Counter(bytes, 20);
        var ack = Counter(bytes, 28);
        var fragIndex = BinaryPrimitives.ReadUInt16BigEndian(bytes.AsSpan(44));
        var fragCount = BinaryPrimitives.ReadUInt16BigEndian(bytes.AsSpan(46));
        if (bytes[0] != 'B' || bytes[1] != 'J')
        {
            throw new FrameRefused("malformed", "A binary frame starts \"BJ\"");
        }
        if (bytes[2] != 1)
        {
            throw new FrameRefused("malformed", $"A binary frame of version {bytes[2]}, and this side reads version 1");
        }
        if ((flags & ~KnownFlags) != 0)
        {
            throw new FrameRefused("malformed", "The frame sets a flag version 1 does not define");
        }
        if (pn < 0 || seq < 0 || ack < 0)
        {
            throw new FrameRefused("malformed", "pn, seq and ack are at most 2^53 - 1");
        }
        if ((seq > 0) != ((flags & FlagSequenced) != 0))
        {
            throw new FrameRefused("malformed", "SEQUENCED is set exactly when seq is above 0");
        }
        if (fragCount < 1 || fragIndex >= fragCount)
        {
            throw new FrameRefused("malformed", "fragIndex is below fragCount, at least 1");
        }
        var isSealed = (flags & FlagSealed) != 0;
        var tagBytes = isSealed ? AeadTagBytes : MacBytes;
        if (bytes.Length < HeaderBytes + tagBytes + 1)
        {
            throw new FrameRefused("malformed", "The frame has no payload");
        }
        if (isSealed != (openKey is not null))
        {
            throw new FrameRefused("context", isSealed ? "A sealed frame on a session that is not sealed" : "A frame that is not sealed on a sealed session");
        }
        var head = bytes[..HeaderBytes];
        var prefix = Prefix(sid, dir);
        var body = bytes[HeaderBytes..^tagBytes];
        var tag = bytes[^tagBytes..];
        var keyIndex = -1;
        byte[] payload;
        if (openKey is not null)
        {
            payload = new byte[body.Length];
            try
            {
                using var aes = new AesGcm(openKey, AeadTagBytes);
                aes.Decrypt(AeadNonce(dir, pn), body, tag, payload, Concat(prefix, head));
            }
            catch (CryptographicException)
            {
                throw new FrameRefused("mac", "The frame does not open under this session's key for this sender");
            }
        }
        else
        {
            payload = body;
            for (var index = 0; index < keys.Count; index++)
            {
                if (CryptographicOperations.FixedTimeEquals(Hmac(Encoding.UTF8.GetBytes(keys[index]), prefix, head, payload), tag) && keyIndex < 0)
                {
                    keyIndex = index;
                }
            }
            if (keyIndex < 0)
            {
                throw new FrameRefused("mac", "The frame's MAC matches no key for this session and sender");
            }
        }
        if (fragCount != 1)
        {
            throw new FrameRefused("context", "A fragment, where whole frames are carried");
        }
        if ((flags & FlagReset) != 0)
        {
            throw new FrameRefused("context", "A reset frame, where none is carried");
        }
        string json;
        try
        {
            json = StrictUtf8.GetString(payload);
        }
        catch (DecoderFallbackException)
        {
            throw new FrameRefused("malformed", "The frame's payload is not UTF-8");
        }
        JsonNode? parsed;
        try
        {
            parsed = Protocol.Loads(payload);
        }
        catch (JsonException)
        {
            throw new FrameRefused("malformed", "The frame's message is not JSON");
        }
        if (parsed is not JsonObject message || Protocol.Text(message["op"]) is not string op)
        {
            throw new FrameRefused("malformed", "The frame's message is not an object with a string op");
        }
        if (!SeqFits(op, seq))
        {
            throw new FrameRefused("context", $"seq {seq} cannot carry \"{op}\": 0 is for hello, welcome, ack and a refusal's close");
        }
        if (IsHandshake(op, seq) != ((flags & FlagHandshake) != 0))
        {
            throw new FrameRefused("context", "HANDSHAKE is set exactly on hello, welcome and a refusal's close");
        }
        if (!FrameFits(op, seq, sid))
        {
            throw new FrameRefused("context", $"\"{op}\" cannot be MAC'd with this sid");
        }
        return new Opened(pn, seq, ack, message, json, keyIndex);
    }

    /// <summary>A value as a safe whole number, or null.</summary>
    public static long? Whole(JsonNode? node) => Protocol.IsInt(node) ? Protocol.Whole(node) : null;

    /// <summary>The hello nonces seen, each until its t leaves the window.</summary>
    private static readonly Dictionary<string, long> HelloNonces = [];

    /// <summary>False when nonce was seen within the window.</summary>
    public static bool RememberNonce(string nonce, long until, long at)
    {
        lock (HelloNonces)
        {
            foreach (var stale in HelloNonces.Where(entry => entry.Value <= at).Select(entry => entry.Key).ToList())
            {
                HelloNonces.Remove(stale);
            }
            return HelloNonces.TryAdd(nonce, until);
        }
    }

    /// <summary>The sessions open, told when the executor drains.</summary>
    public static readonly ConcurrentDictionary<Session, bool> Sessions = new();

    /// <summary>One connection: the preface and the handshake, then messages both ways.</summary>
    public sealed class Session(Socket socket, Stream stream, bool confidential)
    {
        private readonly object _send = new();
        private string _key = Config.Secrets[0];
        private volatile string _sid = "";
        private byte[]? _sealKey;
        private byte[]? _openKey;
        private long _pn;
        private long _sent;
        private long _received;
        private long _acked;
        private long _peerPn = -1;
        private bool _ended;
        private volatile bool _draining;
        private JsonNode? _worker;
        private readonly ConcurrentDictionary<string, JsonObject> _running = new();
        private long _heartbeatMs = Config.HeartbeatMs;
        private long _ackDelayMs = AckDelayMs;
        private bool _ackPending;
        private Timer? _beat;

        /// <summary>Sends one message: numbered when sequenced, carrying what was received, behind its length.</summary>
        public void Send(JsonObject message, string? to = null)
        {
            lock (_send)
            {
                if (_ended)
                {
                    return;
                }
                var op = Protocol.Text(message["op"])!;
                var seq = Unsequenced(op) ? 0 : ++_sent;
                var frame = Encode(Protocol.Dumps(message), to ?? _sid, "e", _pn, seq, _received, _key, op == "welcome" ? null : _sealKey);
                _pn++;
                _acked = _received;
                var length = new byte[4];
                BinaryPrimitives.WriteInt32BigEndian(length, frame.Length);
                try
                {
                    stream.Write(length);
                    stream.Write(frame);
                    stream.Flush();
                }
                catch (Exception error) when (error is IOException or ObjectDisposedException)
                {
                    _ended = true;
                }
            }
        }

        /// <summary>
        /// Refuses a hello whose MAC verified: a close naming the code in the
        /// welcome's place, at seq 0 with HANDSHAKE, MAC'd with the hello's nonce
        /// under the key that verified it, since TCP carries no close reason. A
        /// hello with no usable nonce gets none. Returns what to throw.
        /// </summary>
        private SessionClosed Refuse(string code, string? nonce, JsonArray? supported = null)
        {
            if (nonce is not null && NoncePattern().IsMatch(nonce))
            {
                var close = new JsonObject { ["op"] = "close", ["code"] = code };
                if (supported is not null)
                {
                    close["supported"] = supported;
                }
                close["at"] = Protocol.NowMs();
                lock (_send)
                {
                    var frame = Encode(Protocol.Dumps(close), nonce, "e", _pn, 0, 0, _key, null);
                    _pn++;
                    var length = new byte[4];
                    BinaryPrimitives.WriteInt32BigEndian(length, frame.Length);
                    try
                    {
                        stream.Write(length);
                        stream.Write(frame);
                        stream.Flush();
                    }
                    catch (Exception error) when (error is IOException or ObjectDisposedException)
                    {
                        _ended = true;
                    }
                }
            }
            return new SessionClosed(null);
        }

        private static async Task<bool> ReadExactly(Stream input, byte[] buffer)
        {
            try
            {
                await input.ReadExactlyAsync(buffer);
                return true;
            }
            catch (EndOfStreamException)
            {
                return false;
            }
        }

        /// <summary>Reads the connection's frames in turn until it ends.</summary>
        public async Task Serve()
        {
            try
            {
                lock (_send)
                {
                    stream.Write(Preface);
                    stream.Flush();
                }
                var preface = new byte[Preface.Length];
                if (!await ReadExactly(stream, preface) || !preface.AsSpan().SequenceEqual(Preface))
                {
                    throw new SessionClosed(null);
                }
                var length = new byte[4];
                while (await ReadExactly(stream, length))
                {
                    var size = BinaryPrimitives.ReadInt32BigEndian(length);
                    if (size < MinLength || size > MaxFrameBytes)
                    {
                        // The protocol closes the connection: no frame can say why.
                        throw new SessionClosed(null);
                    }
                    var bytes = new byte[size];
                    if (!await ReadExactly(stream, bytes))
                    {
                        break;
                    }
                    if (_sid == "")
                    {
                        Handshake(bytes);
                    }
                    else
                    {
                        Frame(bytes);
                    }
                }
                Finish();
                Close();
            }
            catch (SessionClosed closed)
            {
                await End(closed.Code);
            }
            catch (Exception error) when (error is IOException or ObjectDisposedException or SocketException or AuthenticationException)
            {
                Finish();
                Close();
            }
            catch (Exception error)
            {
                Console.Error.WriteLine($"session failed: {error}");
                await End("INTERNAL");
            }
        }

        /// <summary>Answers a valid hello with welcome; one that does not verify gets no answer: nothing is signed for a stranger.</summary>
        private void Handshake(byte[] bytes)
        {
            Opened opened;
            try
            {
                opened = Open(bytes, "-", "g", Config.Secrets, null, MaxFrameBytes);
            }
            catch (FrameRefused)
            {
                throw new SessionClosed(null); // SIGNATURE_INVALID, or not a frame at all.
            }
            // It verified: from here on, a refusal is signed with the key that did.
            _key = Config.Secrets[opened.Key];
            var hello = opened.Message;
            var at = Protocol.NowMs();
            if (Protocol.Text(hello["op"]) != "hello" || Protocol.Text(hello["role"]) != "gateway"
                || Protocol.Text(hello["nonce"]) is not string nonce || !NoncePattern().IsMatch(nonce))
            {
                throw Refuse("VALIDATION", Protocol.Text(hello["nonce"]));
            }
            var t = Whole(hello["t"]);
            if (t is null || t < 0 || Math.Abs(at - t.Value * 1000) > Protocol.WindowMs)
            {
                throw Refuse("SIGNATURE_TIMESTAMP", nonce);
            }
            if (!RememberNonce(nonce, t.Value * 1000 + Protocol.WindowMs + 1, at))
            {
                throw Refuse("REPLAYED", nonce);
            }
            var speaks = hello["protocols"] is JsonArray protocols && protocols.Any(entry => Whole(entry) == 1);
            if (!speaks)
            {
                throw Refuse("UNSUPPORTED_PROTOCOL", nonce, new JsonArray(1));
            }
            _peerPn = opened.Pn;
            if (hello["worker"] is JsonObject worker)
            {
                _worker = worker.DeepClone();
            }
            var want = hello["want"] as JsonObject ?? new JsonObject();
            var asked = Whole(want["heartbeatMs"]) ?? Whole(want["keepaliveMs"]);
            if (asked is long beatAsked && beatAsked >= 1)
            {
                _heartbeatMs = Math.Max(_heartbeatMs, beatAsked);
            }
            if (Whole(want["ackDelayMs"]) is long delay && delay >= 0)
            {
                _ackDelayMs = Math.Min(delay, MaxAckDelayMs);
            }
            var own = ToBase64Url(RandomNumberGenerator.GetBytes(16));
            // Sealed when the gateway asks, or when nothing else hides the frames.
            var seal = hello["seal"] is JsonValue sealValue && sealValue.GetValueKind() == JsonValueKind.True || !confidential;
            var features = new JsonObject();
            foreach (var feature in new[] { "cancel", "health", "canary", "replay-protection", "idempotency", "fencing", "attempt-status", "session" })
            {
                features[feature] = "v1";
            }
            var timing = new JsonObject();
            if (Whole(want["keepaliveMs"]) is long keepalive && keepalive >= 1)
            {
                timing["keepaliveMs"] = keepalive;
            }
            timing["heartbeatMs"] = _heartbeatMs;
            var stamp = Protocol.NowMs();
            var welcome = new JsonObject
            {
                ["op"] = "welcome",
                ["v"] = 1,
                ["protocol"] = 1,
                ["role"] = "executor",
                ["nonce"] = own,
                ["name"] = Config.Name,
                ["runtime"] = $"dotnet/{Environment.Version}",
                ["sdk"] = Sdk,
                ["names"] = new JsonArray([.. Attempts.Handlers.Keys.Select(name => (JsonNode)name)]),
                ["maxBatch"] = Config.MaxBatch,
                ["maxDurationMs"] = Config.MaxDurationMs,
                ["maxMessageBytes"] = Config.MaxBodyBytes,
                ["features"] = features,
                ["timing"] = timing,
                ["capacity"] = Attempts.Capacity(),
                ["resumed"] = null,
            };
            if (seal)
            {
                welcome["seal"] = true;
            }
            welcome["now"] = stamp;
            welcome["at"] = stamp;
            Send(welcome, nonce);
            var opening = $"{nonce}.{own}";
            lock (_send)
            {
                if (seal)
                {
                    (_openKey, _sealKey) = SessionKeys(_key, opening);
                }
                _sid = opening;
            }
            Sessions[this] = true;
            _beat = new Timer(_ => Send(new JsonObject
            {
                ["op"] = "heartbeat",
                ["running"] = new JsonArray([.. _running.Values.Select(entry => entry.DeepClone())]),
                ["capacity"] = Attempts.Capacity(),
                ["at"] = Protocol.NowMs(),
            }), null, _heartbeatMs, _heartbeatMs);
            if (Attempts.Draining)
            {
                Drain();
            }
        }

        /// <summary>One frame of the session, after the handshake.</summary>
        private void Frame(byte[] bytes)
        {
            Opened opened;
            try
            {
                opened = Open(bytes, _sid, "g", [_key], _openKey, MaxFrameBytes);
            }
            catch (FrameRefused refused)
            {
                throw new SessionClosed(refused.Reason == "mac" ? "SIGNATURE_INVALID" : "VALIDATION");
            }
            if (opened.Pn <= _peerPn)
            {
                throw new SessionClosed("VALIDATION"); // Sent again by someone else: a stream never reorders.
            }
            _peerPn = opened.Pn;
            lock (_send)
            {
                if (opened.Ack > _sent)
                {
                    throw new SessionClosed("VALIDATION"); // An acknowledgement of a frame never sent.
                }
                if (opened.Seq != 0)
                {
                    if (opened.Seq <= _received)
                    {
                        return; // A duplicate.
                    }
                    if (opened.Seq != _received + 1)
                    {
                        throw new SessionClosed("SEQUENCE_GAP");
                    }
                    _received = opened.Seq;
                    ScheduleAck();
                }
            }
            Dispatch(opened.Message);
        }

        /// <summary>What was received is acknowledged by the next frame sent, or by a bare ack after the delay.</summary>
        private void ScheduleAck()
        {
            if (_ackPending)
            {
                return;
            }
            _ackPending = true;
            _ = Task.Delay(TimeSpan.FromMilliseconds(_ackDelayMs)).ContinueWith(_ =>
            {
                bool behind;
                lock (_send)
                {
                    _ackPending = false;
                    behind = _acked < _received;
                }
                if (behind)
                {
                    Send(new JsonObject { ["op"] = "ack" });
                }
            }, TaskScheduler.Default);
        }

        /// <summary>Tells the worker to send this session's next attempts elsewhere; what runs is still answered.</summary>
        public void Drain()
        {
            lock (_send)
            {
                if (_draining)
                {
                    return;
                }
                _draining = true;
            }
            Send(new JsonObject { ["op"] = "close", ["code"] = "DRAINING", ["drain"] = true, ["at"] = Protocol.NowMs() });
        }

        private void Problem(string code, string detail)
        {
            var body = Protocol.ProblemBody(400, code, new JsonObject { ["detail"] = detail });
            Send(new JsonObject { ["op"] = "problem", ["problem"] = body, ["fatal"] = false, ["at"] = Protocol.NowMs() });
        }

        private void Dispatch(JsonObject received)
        {
            var op = Protocol.Text(received["op"])!;
            var message = received;
            if (op is "invoke" or "cancel" or "status")
            {
                // A session's messages carry no envelope version, and an invoke may leave its worker to the hello.
                message = (JsonObject)received.DeepClone();
                message["v"] = 1;
                if (!message.ContainsKey("id"))
                {
                    message["id"] = "session";
                }
                if (op == "invoke" && !message.ContainsKey("worker") && _worker is not null)
                {
                    message["worker"] = _worker.DeepClone();
                }
                if (Protocol.Validate(message).Count > 0)
                {
                    Problem("VALIDATION", "The message does not match its op's schema");
                    return;
                }
            }
            var id = Protocol.Copy(message["id"]);
            switch (op)
            {
                case "invoke":
                    Invoke(message);
                    break;
                case "cancel":
                    Attempts.CancelJobs(message["jobs"]!.AsArray(), Protocol.Text(message["reason"]));
                    break;
                case "status":
                    Send(new JsonObject
                    {
                        ["op"] = "status-result",
                        ["jobs"] = new JsonArray([.. message["jobs"]!.AsArray().Select(node => (JsonNode)Attempts.StatusOf((JsonObject)node!))]),
                        ["at"] = Protocol.NowMs(),
                    });
                    break;
                case "ping":
                    Send(new JsonObject { ["op"] = "pong", ["id"] = id, ["capacity"] = Attempts.Capacity(), ["at"] = Protocol.NowMs() });
                    break;
                case "health":
                    var capacity = Attempts.Capacity();
                    var accepting = capacity["accepting"] is JsonValue value && value.GetValueKind() == JsonValueKind.True;
                    Send(new JsonObject
                    {
                        ["op"] = "health-result",
                        ["id"] = id,
                        ["ok"] = accepting && !_draining,
                        ["capacity"] = capacity,
                        ["checks"] = new JsonArray(),
                        ["at"] = Protocol.NowMs(),
                    });
                    break;
                case "close":
                    throw new SessionClosed(null);
                case "ack":
                case "problem":
                    break;
                default:
                    Problem("UNSUPPORTED_OP", $"An executor does not take \"{op}\"");
                    break;
            }
        }

        private void Invoke(JsonObject envelope)
        {
            var seen = new HashSet<string>();
            var jobs = envelope["jobs"]!.AsArray().Select(node => (JsonObject)node!).ToList();
            for (var index = 0; index < jobs.Count; index++)
            {
                var job = jobs[index];
                if (!seen.Add(Protocol.Text(job["id"])!))
                {
                    continue;
                }
                var refusing = _draining || Attempts.Draining;
                if (refusing || index >= Config.MaxBatch)
                {
                    var refusal = Attempts.Rejected(job, refusing ? "DRAINING" : "BUSY", 0);
                    refusal["at"] = Protocol.NowMs();
                    Send(refusal);
                    continue;
                }
                _ = Task.Run(() => One(envelope, job));
            }
        }

        private async Task One(JsonObject envelope, JsonObject job)
        {
            var jobId = Protocol.Text(job["id"])!;
            var slot = $"{jobId}#{Protocol.Whole(job["attempt"])}";
            long pseq = 0;
            var streamed = false;
            var watch = new Watch(
                duplicate =>
                {
                    streamed = true;
                    _running[slot] = new JsonObject { ["job"] = jobId, ["attempt"] = Protocol.Copy(job["attempt"]), ["since"] = Protocol.NowMs() };
                    var accepted = new JsonObject { ["op"] = "accepted", ["job"] = jobId, ["attempt"] = Protocol.Copy(job["attempt"]), ["fence"] = Protocol.Copy(job["fence"]) };
                    if (duplicate)
                    {
                        accepted["duplicate"] = true;
                    }
                    accepted["at"] = Protocol.NowMs();
                    Send(accepted);
                },
                value => Send(new JsonObject
                {
                    ["op"] = "progress",
                    ["job"] = jobId,
                    ["attempt"] = Protocol.Copy(job["attempt"]),
                    ["pseq"] = Interlocked.Increment(ref pseq),
                    ["progress"] = Protocol.Copy(value),
                    ["at"] = Protocol.NowMs(),
                }),
                (at, line) => Send(new JsonObject
                {
                    ["op"] = "log",
                    ["job"] = jobId,
                    ["attempt"] = Protocol.Copy(job["attempt"]),
                    ["level"] = "info",
                    ["message"] = line,
                    ["at"] = at,
                }));
            JsonObject outcome;
            try
            {
                outcome = await Attempts.RunJob(envelope, job, watch);
            }
            catch (Exception error)
            {
                Console.Error.WriteLine($"attempt failed: {error}");
                return;
            }
            finally
            {
                _running.TryRemove(slot, out _);
            }
            var sending = (JsonObject)outcome.DeepClone();
            // Lines already sent as frames are not sent twice.
            if (streamed)
            {
                sending.Remove("logs");
            }
            sending["at"] = Protocol.NowMs();
            Send(sending);
        }

        /// <summary>Sends close when there is a session to send it on, then half-closes: what was sent still arrives.</summary>
        public async Task End(string? code)
        {
            if (code is not null && _sid != "")
            {
                Send(new JsonObject { ["op"] = "close", ["code"] = code, ["at"] = Protocol.NowMs() });
            }
            Finish();
            if (stream is SslStream secure)
            {
                try
                {
                    // TLS closes with close_notify.
                    await secure.ShutdownAsync();
                }
                catch (Exception error) when (error is IOException or ObjectDisposedException or InvalidOperationException)
                {
                    // Closed below.
                }
            }
            else
            {
                try
                {
                    socket.Shutdown(SocketShutdown.Send);
                    // Read what is left, so closing sends no reset over the frames still on their way.
                    using var wait = new CancellationTokenSource(TimeSpan.FromSeconds(1));
                    var sink = new byte[4096];
                    while (await stream.ReadAsync(sink, wait.Token) > 0)
                    {
                        // Discarded.
                    }
                }
                catch (Exception error) when (error is IOException or SocketException or ObjectDisposedException or OperationCanceledException)
                {
                    // Closed below.
                }
            }
            Close();
        }

        /// <summary>Stops the session's timers; nothing more is sent.</summary>
        public void Finish()
        {
            lock (_send)
            {
                _ended = true;
            }
            _beat?.Dispose();
            Sessions.TryRemove(this, out _);
        }

        private void Close()
        {
            stream.Dispose();
            socket.Dispose();
        }
    }

    /// <summary>A TLS certificate from a PEM chain and a PEM key, agreeing on ALPN bun-jobs/1.</summary>
    private static SslServerAuthenticationOptions TlsOptions(string certFile, string keyFile)
    {
        using var pem = X509Certificate2.CreateFromPemFile(certFile, keyFile);
        // Exported and loaded again, so the key is usable by the TLS stack on every platform.
        var leaf = X509CertificateLoader.LoadPkcs12(pem.Export(X509ContentType.Pkcs12), null);
        var chain = new X509Certificate2Collection();
        chain.ImportFromPemFile(certFile);
        var intermediates = new X509Certificate2Collection();
        foreach (var certificate in chain.Skip(1))
        {
            intermediates.Add(certificate);
        }
        return new SslServerAuthenticationOptions
        {
            ServerCertificateContext = SslStreamCertificateContext.Create(leaf, intermediates, offline: true),
            ApplicationProtocols = [new SslApplicationProtocol(Alpn)],
            ClientCertificateRequired = false,
        };
    }

    private static bool IsLoopback(EndPoint? endPoint)
    {
        if (endPoint is not IPEndPoint ip)
        {
            return false;
        }
        var address = ip.Address.IsIPv4MappedToIPv6 ? ip.Address.MapToIPv4() : ip.Address;
        return IPAddress.IsLoopback(address);
    }

    private static IPAddress AddressOf(string host) =>
        IPAddress.TryParse(host, out var address) ? address
        : host == "localhost" ? IPAddress.Loopback
        : Dns.GetHostAddresses(host)[0];

    /// <summary>Serves the tcp binding until SIGTERM, then drains and exits 0.</summary>
    public static async Task<int> Serve()
    {
        var unix = Environment.GetEnvironmentVariable("EXECUTOR_UNIX") ?? "";
        var certFile = Environment.GetEnvironmentVariable("EXECUTOR_TLS_CERT") ?? "";
        var keyFile = Environment.GetEnvironmentVariable("EXECUTOR_TLS_KEY") ?? "";
        if ((certFile == "") != (keyFile == ""))
        {
            Console.Error.WriteLine("EXECUTOR_TLS_CERT and EXECUTOR_TLS_KEY are set together");
            return 2;
        }
        var tls = certFile != "" ? TlsOptions(certFile, keyFile) : null;
        Socket listener;
        string url;
        if (unix != "")
        {
            listener = new Socket(AddressFamily.Unix, SocketType.Stream, ProtocolType.Unspecified);
            listener.Bind(new UnixDomainSocketEndPoint(unix));
            url = $"unix://{unix}";
        }
        else
        {
            var address = AddressOf(Config.Host);
            listener = new Socket(address.AddressFamily, SocketType.Stream, ProtocolType.Tcp);
            listener.Bind(new IPEndPoint(address, Config.Port));
            var port = ((IPEndPoint)listener.LocalEndPoint!).Port;
            var host = Config.Host.Contains(':') ? $"[{Config.Host}]" : Config.Host;
            url = $"{(tls is null ? "tcp" : "tcp+tls")}://{host}:{port}";
        }
        listener.Listen(64);
        _ = Task.Run(async () =>
        {
            while (true)
            {
                Socket socket;
                try
                {
                    socket = await listener.AcceptAsync();
                }
                catch (Exception error) when (error is SocketException or ObjectDisposedException)
                {
                    return;
                }
                _ = Task.Run(async () =>
                {
                    try
                    {
                        var confidential = unix != "" || tls is not null || IsLoopback(socket.RemoteEndPoint);
                        if (unix == "")
                        {
                            // Small frames go out at once, and a dead peer is noticed even on a quiet session.
                            socket.NoDelay = true;
                            socket.SetSocketOption(SocketOptionLevel.Socket, SocketOptionName.KeepAlive, true);
                        }
                        Stream stream = new NetworkStream(socket, ownsSocket: false);
                        if (tls is not null)
                        {
                            var secure = new SslStream(stream, leaveInnerStreamOpen: false);
                            await secure.AuthenticateAsServerAsync(tls);
                            stream = secure;
                        }
                        await new Session(socket, stream, confidential).Serve();
                    }
                    catch (Exception error) when (error is IOException or AuthenticationException or SocketException)
                    {
                        socket.Dispose();
                    }
                });
            }
        });
        Executor.Report(new JsonObject { ["listening"] = url, ["pid"] = Environment.ProcessId });
        using var sweep = new Timer(_ => Attempts.Sweep(), null, 60_000, 60_000);
        var drained = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        // SIGTERM: tell every session to drain, finish what runs (at most the grace), end the sessions, exit 0.
        using var term = PosixSignalRegistration.Create(PosixSignal.SIGTERM, signal =>
        {
            signal.Cancel = true;
            if (Attempts.Draining)
            {
                return;
            }
            lock (Attempts.Gate)
            {
                Attempts.Draining = true;
            }
            _ = Task.Run(async () =>
            {
                foreach (var session in Sessions.Keys)
                {
                    session.Drain();
                }
                var deadline = Protocol.NowMs() + Config.DrainGraceMs;
                while (Attempts.InFlight > 0 && Protocol.NowMs() < deadline)
                {
                    await Task.Delay(10);
                }
                // The outcomes are sent from their attempts' tasks: a moment to write them.
                await Task.Delay(100);
                drained.TrySetResult();
            });
        });
        await drained.Task;
        listener.Dispose();
        if (unix != "")
        {
            File.Delete(unix);
        }
        var ending = Sessions.Keys.Select(session => session.End("DRAINING")).ToArray();
        await Task.WhenAny(Task.WhenAll(ending), Task.Delay(2_000));
        return 0;
    }

    /// <summary>What the self-test's binary inputs give: frames built, frames opened, sealed keys.</summary>
    public static JsonObject SelfTest(JsonObject input)
    {
        byte[] DirectionKey(JsonObject v)
        {
            var (g, e) = SessionKeys(Protocol.Text(v["secret"])!, Protocol.Text(v["sid"])!);
            return Protocol.Text(v["dir"]) == "g" ? g : e;
        }
        var built = new JsonArray();
        foreach (var node in input["binary"]!.AsArray())
        {
            var v = node!.AsObject();
            var sealKey = v["seal"] is JsonValue seal && seal.GetValueKind() == JsonValueKind.True ? DirectionKey(v) : null;
            built.Add(Protocol.Hex(Encode(Protocol.Text(v["json"])!, Protocol.Text(v["sid"])!, Protocol.Text(v["dir"])!,
                Whole(v["pn"]) ?? 0, Whole(v["seq"]) ?? 0, Whole(v["ack"]) ?? 0, Protocol.Text(v["secret"])!, sealKey)));
        }
        var opened = new JsonArray();
        foreach (var node in input["binaryOpen"]!.AsArray())
        {
            var v = node!.AsObject();
            var openKey = v["sealed"] is JsonValue sealedValue && sealedValue.GetValueKind() == JsonValueKind.True ? DirectionKey(v) : null;
            try
            {
                opened.Add("OK " + Open(Convert.FromHexString(Protocol.Text(v["frameHex"])!), Protocol.Text(v["sid"])!, Protocol.Text(v["dir"])!,
                    [Protocol.Text(v["secret"])!], openKey, 0).Json);
            }
            catch (FrameRefused refused)
            {
                opened.Add(refused.Reason);
            }
        }
        var sealKeys = new JsonArray();
        foreach (var node in input["sealKeys"]!.AsArray())
        {
            var v = node!.AsObject();
            var (g, e) = SessionKeys(Protocol.Text(v["secret"])!, Protocol.Text(v["sid"])!);
            sealKeys.Add(new JsonObject { ["g"] = Protocol.Hex(g), ["e"] = Protocol.Hex(e) });
        }
        return new JsonObject { ["binary"] = built, ["binaryOpen"] = opened, ["sealKeys"] = sealKeys };
    }
}
