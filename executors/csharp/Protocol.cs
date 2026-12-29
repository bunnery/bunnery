// The pieces of @bunnery/jobs' remote-worker protocol, version 1, that do
// not depend on a transport: the HTTP signature and the replay cache, the
// stream frame and its negotiation, JSON, and the messages' validation.

using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace BunJobs;

/// <summary>A signature check's answer: ok, or the refusal's code and detail.</summary>
public sealed record Verified(bool Ok, string Code = "", string Detail = "", long? SkewMs = null);

/// <summary>Each accepted signature's MAC, held until its t leaves the window.</summary>
public sealed class ReplayCache
{
    private readonly Dictionary<string, long> _seen = [];

    /// <summary>Records the nonce; false when it was already there.</summary>
    public bool Remember(string nonce, long until, long now)
    {
        lock (_seen)
        {
            foreach (var key in _seen.Where(entry => entry.Value <= now).Select(entry => entry.Key).ToList())
            {
                _seen.Remove(key);
            }
            return _seen.TryAdd(nonce, until);
        }
    }
}

public static partial class Protocol
{
    /// <summary>The protocol versions spoken.</summary>
    public static readonly int[] Protocols = [1];
    /// <summary>The signature's replay window, either way, in ms.</summary>
    public const long WindowMs = 300_000;
    /// <summary>The longest job id the queue allows.</summary>
    public const int MaxJobIdLength = 191;
    /// <summary>The largest whole number JavaScript holds exactly.</summary>
    public const double MaxSafeInteger = 9_007_199_254_740_991;
    /// <summary>The request ops a POST may carry.</summary>
    public static readonly string[] RequestOps = ["invoke", "cancel", "ping", "health", "status"];

    /// <summary>An id an answer may echo, and the shape of a bodyless request's id.</summary>
    [GeneratedRegex(@"^[A-Za-z0-9_.:~-]{1,200}$")]
    public static partial Regex IdPattern();

    [GeneratedRegex(@"^\S+:[0-9]{1,16}$")]
    private static partial Regex FencePattern();

    public static readonly Dictionary<string, string> Titles = new()
    {
        ["UNSUPPORTED_OP"] = "Unsupported operation",
        ["UNSUPPORTED_PROTOCOL"] = "Unsupported protocol version",
        ["SIGNATURE_MISSING"] = "Signature missing or malformed",
        ["SIGNATURE_INVALID"] = "Signature invalid",
        ["SIGNATURE_TIMESTAMP"] = "Signature outside the replay window",
        ["REPLAYED"] = "Request replayed",
        ["TOO_LARGE"] = "Message too large",
        ["VALIDATION"] = "Message validation failed",
        ["ATTEMPT_UNKNOWN"] = "Attempt unknown",
        ["INTERNAL"] = "Internal executor error",
    };

    /// <summary>This machine's clock, in epoch ms.</summary>
    public static long NowMs() => DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();

    /// <summary>Rounds as JavaScript's Math.round does: halves up.</summary>
    public static long JsRound(double value) => (long)Math.Floor(value + 0.5);

    // ── JSON ────────────────────────────────────────────────────────────

    private static readonly JsonSerializerOptions Output = new() { Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping };

    /// <summary>JSON as the protocol sends it: compact, UTF-8, non-ASCII unescaped.</summary>
    public static string Dumps(JsonNode? node) => node is null ? "null" : node.ToJsonString(Output);

    /// <summary>Strict JSON from UTF-8 bytes: no comments, no trailing commas. Throws JsonException.</summary>
    public static JsonNode? Loads(ReadOnlySpan<byte> raw)
    {
        // Invalid UTF-8 and every shape JSON has not are a JsonException here.
        var node = JsonNode.Parse(raw, documentOptions: new JsonDocumentOptions { MaxDepth = 512 });
        // A repeated member throws only when the object is read; read it all now.
        Touch(node);
        return node;
    }

    private static void Touch(JsonNode? node)
    {
        switch (node)
        {
            case JsonObject obj:
                try
                {
                    foreach (var member in obj)
                    {
                        Touch(member.Value);
                    }
                }
                catch (ArgumentException error)
                {
                    throw new JsonException(error.Message);
                }
                break;
            case JsonArray array:
                foreach (var item in array)
                {
                    Touch(item);
                }
                break;
        }
    }

    /// <summary>A copy of a node, to put in another document (a node has one parent).</summary>
    public static JsonNode? Copy(JsonNode? node) => node?.DeepClone();

    /// <summary>A JSON number's value, or null for anything else.</summary>
    public static double? Number(JsonNode? node)
    {
        if (node is JsonValue value && value.GetValueKind() == JsonValueKind.Number)
        {
            if (value.TryGetValue<double>(out var real))
            {
                return real;
            }
            if (value.TryGetValue<long>(out var whole))
            {
                return whole;
            }
            if (value.TryGetValue<int>(out var small))
            {
                return small;
            }
        }
        return null;
    }

    /// <summary>A JSON string's value, or null for anything else.</summary>
    public static string? Text(JsonNode? node) =>
        node is JsonValue value && value.GetValueKind() == JsonValueKind.String ? value.GetValue<string>() : null;

    /// <summary>A safe whole number (5.0 included, as JSON has one number type), at least minimum.</summary>
    public static bool IsInt(JsonNode? node, double? minimum = null)
    {
        var value = Number(node);
        return value is double number && Math.Floor(number) == number && Math.Abs(number) <= MaxSafeInteger
            && (minimum is null || number >= minimum);
    }

    /// <summary>A whole number already checked by IsInt.</summary>
    public static long Whole(JsonNode? node) => (long)(Number(node) ?? 0);

    // ── The HTTP signature ─────────────────────────────────────────────

    private static byte[] Mac(string key, byte[] payload) => HMACSHA256.HashData(Encoding.UTF8.GetBytes(key), payload);

    private static byte[] Payload(string t, string direction, byte[] body) =>
        [.. Encoding.UTF8.GetBytes($"{t}.{(direction == "request" ? "q" : "r")}."), .. body];

    public static string Hex(byte[] bytes) => Convert.ToHexString(bytes).ToLowerInvariant();

    /// <summary>Whether a body is nothing but an id token, which a bodyless request could also sign.</summary>
    private static bool IsIdToken(byte[] body) =>
        body.Length is > 0 and <= 200 && body.All(b => b is (>= (byte)'A' and <= (byte)'Z') or (>= (byte)'a' and <= (byte)'z')
            or (>= (byte)'0' and <= (byte)'9') or (byte)'_' or (byte)'.' or (byte)':' or (byte)'~' or (byte)'-');

    /// <summary>Signs a body or, with body null, a bodyless request's id. The first secret signs.</summary>
    public static string Sign(byte[]? body, string direction, IReadOnlyList<string> secrets, long nowMs, string? id = null)
    {
        var t = ((long)Math.Floor(nowMs / 1000.0)).ToString(CultureInfo.InvariantCulture);
        var signed = body ?? Encoding.UTF8.GetBytes(id ?? "");
        return $"t={t},v1={Hex(Mac(secrets[0], Payload(t, direction, signed)))}";
    }

    [GeneratedRegex("^[0-9]{1,12}$")]
    private static partial Regex Seconds();

    [GeneratedRegex("^[0-9a-fA-F]{64}$")]
    private static partial Regex MacHex();

    [GeneratedRegex("^[a-z][a-z0-9]*$")]
    private static partial Regex ElementName();

    /// <summary>(t, macs), or null when the header does not parse.</summary>
    public static (string T, List<byte[]> Macs)? ParseSignature(string? header)
    {
        if (header is null || header.Length > 1024)
        {
            return null;
        }
        string? t = null;
        var macs = new List<byte[]>();
        foreach (var element in header.Split(','))
        {
            var equals = element.IndexOf('=');
            if (equals < 0)
            {
                return null;
            }
            var name = element[..equals].Trim();
            var value = element[(equals + 1)..].Trim();
            if (name == "t")
            {
                if (t is not null || !Seconds().IsMatch(value))
                {
                    return null;
                }
                t = value;
            }
            else if (name == "v1")
            {
                if (!MacHex().IsMatch(value) || macs.Count == 8)
                {
                    return null;
                }
                macs.Add(Convert.FromHexString(value));
            }
            else if (!ElementName().IsMatch(name))
            {
                return null;
            }
            // Another scheme's element (v2=) is skipped.
        }
        return t is null || macs.Count == 0 ? null : (t, macs);
    }

    /// <summary>Verifies a signature, checked in the protocol's order.</summary>
    public static Verified Verify(byte[]? body, string? header, string direction, IReadOnlyList<string> secrets, long now,
        string? id = null, ReplayCache? replay = null)
    {
        var parsed = ParseSignature(header);
        if (parsed is null)
        {
            return new(false, "SIGNATURE_MISSING", "No bun-jobs-signature header, or one that does not parse");
        }
        var (t, macs) = parsed.Value;
        byte[] signed;
        if (body is null)
        {
            if (id is null || !IdPattern().IsMatch(id))
            {
                return new(false, "SIGNATURE_MISSING", "A bodyless request is signed over its bun-jobs-id, and it has none");
            }
            signed = Encoding.UTF8.GetBytes(id);
        }
        else
        {
            signed = body;
            if (IsIdToken(signed))
            {
                return new(false, "SIGNATURE_INVALID", "A body that is a bare id token is refused");
            }
        }
        var payload = Payload(t, direction, signed);
        var matched = false;
        var nonce = "";
        for (var index = 0; index < secrets.Count && !matched; index++)
        {
            var expected = Mac(secrets[index], payload);
            if (index == 0)
            {
                nonce = Hex(expected);
            }
            matched = macs.Any(sent => CryptographicOperations.FixedTimeEquals(expected, sent));
        }
        if (!matched)
        {
            return new(false, "SIGNATURE_INVALID", "The signature matches no configured key");
        }
        var skew = now - long.Parse(t, CultureInfo.InvariantCulture) * 1000;
        if (Math.Abs(skew) > WindowMs)
        {
            return new(false, "SIGNATURE_TIMESTAMP", $"The signature is {JsRound(skew / 1000.0)} s from this clock", skew);
        }
        if (replay is not null && !replay.Remember(nonce, long.Parse(t, CultureInfo.InvariantCulture) * 1000 + WindowMs + 1, now))
        {
            return new(false, "REPLAYED", "This signature was already used");
        }
        return new(true);
    }

    /// <summary>The handshake's secretHash: hex SHA-256 of the first secret.</summary>
    public static string SecretHash(string secret) => Hex(SHA256.HashData(Encoding.UTF8.GetBytes(secret)));

    // ── The stream frame ───────────────────────────────────────────────

    /// <summary>One frame line, "BJ1 seq ack mac json", MAC'd under the stream's id and the sender's role.</summary>
    public static string Frame(string sid, long seq, string json, string secret, string direction = "e", long ack = 0)
    {
        var tag = Mac(secret, Encoding.UTF8.GetBytes($"BJ1\n{sid}\n{direction}\n{seq}\n{ack}\n{json}"));
        var base64 = Convert.ToBase64String(tag).TrimEnd('=').Replace('+', '-').Replace('/', '_');
        return $"BJ1 {seq} {ack} {base64} {json}";
    }

    /// <summary>A frame as its format writes it.</summary>
    public static string StreamChunk(string format, long seq, string op, string line) =>
        format == "sse" ? $"id: {seq}\nevent: {op}\ndata: {line}\n\n" : $"{line}\n";

    /// <summary>The stream an accept header asks for: "sse", "ndjson", or null for a plain answer.</summary>
    public static string? NegotiateStream(string? accept)
    {
        if (string.IsNullOrEmpty(accept))
        {
            return null;
        }
        var weights = new Dictionary<string, double> { ["text/event-stream"] = 0, ["application/x-ndjson"] = 0, ["application/json"] = 0 };
        foreach (var item in accept.Split(','))
        {
            var parts = item.Split(';').Select(part => part.Trim()).ToArray();
            var q = 1.0;
            foreach (var param in parts.Skip(1))
            {
                var equals = param.IndexOf('=');
                var name = (equals < 0 ? param : param[..equals]).Trim();
                if (!name.Equals("q", StringComparison.OrdinalIgnoreCase))
                {
                    continue;
                }
                var raw = equals < 0 ? "x" : param[(equals + 1)..].Trim();
                q = raw == "" ? 0 : double.TryParse(raw, NumberStyles.Float, CultureInfo.InvariantCulture, out var parsed) ? parsed : double.NaN;
                if (double.IsNaN(q) || q < 0 || q > 1)
                {
                    q = 0;
                }
            }
            var media = parts[0].ToLowerInvariant();
            if (weights.TryGetValue(media, out var before))
            {
                weights[media] = Math.Max(before, q);
            }
        }
        var (sse, ndjson, plain) = (weights["text/event-stream"], weights["application/x-ndjson"], weights["application/json"]);
        if (sse > 0 && sse >= ndjson && sse > plain)
        {
            return "sse";
        }
        return ndjson > 0 && ndjson > plain ? "ndjson" : null;
    }

    // ── The messages' schemas ──────────────────────────────────────────

    /// <summary>The issues with a request message, empty when it fits its op's schema.</summary>
    public static JsonArray Validate(JsonObject message)
    {
        var issues = new JsonArray();
        void Fail(string path, string text) => issues.Add(new JsonObject { ["target"] = "body", ["path"] = path, ["message"] = text });
        void Ident(JsonNode? value, string path, int? maximum = null)
        {
            var text = Text(value);
            if (string.IsNullOrEmpty(text) || (maximum is int max && text.Length > max))
            {
                Fail(path, "Expected a non-empty string");
            }
        }
        void Whole(JsonNode? value, string path, int minimum)
        {
            if (!IsInt(value, minimum))
            {
                Fail(path, $"Expected a whole number of at least {minimum}");
            }
        }
        void Refs(JsonNode? value, string path)
        {
            if (value is not JsonArray list || list.Count == 0)
            {
                Fail(path, "Expected a non-empty array");
                return;
            }
            for (var index = 0; index < list.Count; index++)
            {
                var at = $"{path}.{index}";
                if (list[index] is not JsonObject reference || reference["queue"] is not JsonObject queue)
                {
                    Fail(at, "Expected { queue: { ns, queue }, job, attempt }");
                    continue;
                }
                Ident(queue["ns"], $"{at}.queue.ns");
                Ident(queue["queue"], $"{at}.queue.queue");
                Ident(reference["job"], $"{at}.job", MaxJobIdLength);
                Whole(reference["attempt"], $"{at}.attempt", 1);
            }
        }

        if (!IsInt(message["v"]) || Number(message["v"]) != 1)
        {
            Fail("v", "Expected 1");
        }
        Ident(message["id"], "id");
        if (message.ContainsKey("at"))
        {
            Whole(message["at"], "at", 0);
        }
        switch (Text(message["op"]))
        {
            case "invoke":
                Whole(message["now"], "now", 0);
                Whole(message["deadlineAt"], "deadlineAt", 0);
                Ident(message["namespace"], "namespace");
                Ident(message["queue"], "queue");
                if (message["worker"] is JsonObject worker)
                {
                    Ident(worker["id"], "worker.id");
                    Ident(worker["key"], "worker.key");
                }
                else
                {
                    Fail("worker", "Expected { id, key }");
                }
                if (message.ContainsKey("kind") && Text(message["kind"]) is not ("job" or "run"))
                {
                    Fail("kind", "Expected \"job\" or \"run\"");
                }
                if (message["jobs"] is not JsonArray jobs || jobs.Count == 0)
                {
                    Fail("jobs", "Expected a non-empty array");
                    return issues;
                }
                for (var index = 0; index < jobs.Count; index++)
                {
                    var at = $"jobs.{index}";
                    if (jobs[index] is not JsonObject job)
                    {
                        Fail(at, "Expected an object");
                        continue;
                    }
                    Ident(job["id"], $"{at}.id", MaxJobIdLength);
                    Ident(job["name"], $"{at}.name");
                    Whole(job["attempt"], $"{at}.attempt", 1);
                    Whole(job["delivery"], $"{at}.delivery", 1);
                    Ident(job["idempotencyKey"], $"{at}.idempotencyKey");
                    var fence = Text(job["fence"]);
                    if (fence is null || fence.Length > 256 || !FencePattern().IsMatch(fence))
                    {
                        Fail($"{at}.fence", "Expected <token>:<claimedAt>");
                    }
                    foreach (var (key, minimum) in new[] { ("maxAttempts", 1), ("createdAt", 0), ("timeoutMs", 0) })
                    {
                        if (job.ContainsKey(key))
                        {
                            Whole(job[key], $"{at}.{key}", minimum);
                        }
                    }
                    if (job.ContainsKey("priority") && !IsInt(job["priority"]))
                    {
                        Fail($"{at}.priority", "Expected a whole number");
                    }
                    if (job.ContainsKey("repeatKey") && job["repeatKey"] is not null && Text(job["repeatKey"]) is null)
                    {
                        Fail($"{at}.repeatKey", "Expected a string or null");
                    }
                    if (job.ContainsKey("parent") && job["parent"] is not null
                        && !(job["parent"] is JsonObject parent && Text(parent["queue"]) is not null && Text(parent["id"]) is not null))
                    {
                        Fail($"{at}.parent", "Expected { queue, id } or null");
                    }
                }
                break;
            case "cancel":
                Refs(message["jobs"], "jobs");
                if (message.ContainsKey("reason") && Text(message["reason"]) is not ("timeout" or "lock-lost" or "closing" or "cancelled"))
                {
                    Fail("reason", "Expected timeout, lock-lost, closing or cancelled");
                }
                break;
            case "status":
                Refs(message["jobs"], "jobs");
                break;
        }
        return issues;
    }

    /// <summary>An RFC 9457 problem document for a protocol code.</summary>
    public static JsonObject ProblemBody(int status, string code, JsonObject? extras = null)
    {
        var body = new JsonObject
        {
            ["type"] = $"urn:bun-jobs:error:{code}",
            ["title"] = Titles.GetValueOrDefault(code, code),
            ["status"] = status,
            ["code"] = code,
        };
        if (extras is not null)
        {
            foreach (var (key, value) in extras)
            {
                body[key] = Copy(value);
            }
        }
        return body;
    }
}
