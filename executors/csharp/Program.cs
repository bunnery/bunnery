// A reference remote executor for @bunnery/jobs in C#: protocol version 1
// over HTTP (`http` and `http-stream`) and, with EXECUTOR_BINDING=tcp, the
// `tcp` binding (Tcp.cs), on .NET's shared framework alone (Kestrel,
// System.Net.Sockets and SslStream, System.Text.Json,
// System.Security.Cryptography).
//
//   dotnet build -c Release -o bin
//   EXECUTOR_SECRET=change-me-to-a-long-random-secret dotnet bin/bunjobs-executor.dll
//
// Read it top to bottom: configuration, the answers, the routes, the
// self-test, then the server. Protocol.cs holds what does not depend on
// HTTP; Attempts.cs the handlers, the store, the attempts and the streams.

using System.Net;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Hosting.Server;
using Microsoft.AspNetCore.Hosting.Server.Features;
using BunJobs;

if (args.Contains("--self-test"))
{
    Executor.SelfTest();
    return 0;
}
return await Executor.Serve();

namespace BunJobs
{
    /// <summary>The executor's configuration, from the EXECUTOR_* variables.</summary>
    public static class Config
    {
        private static long Integer(string name, long fallback, long minimum, long maximum)
        {
            var raw = Environment.GetEnvironmentVariable(name) ?? "";
            if (raw == "")
            {
                return fallback;
            }
            if (!long.TryParse(raw.Trim(), out var value) || value < minimum || value > maximum)
            {
                Console.Error.WriteLine($"{name} must be a whole number from {minimum} to {maximum}");
                Environment.Exit(2);
            }
            return value;
        }

        private static string Text(string name, string fallback) => Environment.GetEnvironmentVariable(name) ?? fallback;

        public static readonly string[] Secrets = Text("EXECUTOR_SECRET", "").Split(',', StringSplitOptions.RemoveEmptyEntries);
        public static readonly string Name = Text("EXECUTOR_NAME", "csharp");
        public static readonly string Host = Text("EXECUTOR_HOST", "127.0.0.1");
        public static readonly int Port = (int)Integer("EXECUTOR_PORT", 0, 0, 65_535);
        public static readonly string Mount = Text("EXECUTOR_PATH", "/bun-jobs").TrimEnd('/');
        public static readonly long HeartbeatMs = Integer("EXECUTOR_HEARTBEAT_MS", 5_000, 1_000, 60_000);
        public static readonly long MaxConcurrency = Integer("EXECUTOR_MAX_CONCURRENCY", 64, 1, 100_000);
        public static readonly long MaxBatch = Integer("EXECUTOR_MAX_BATCH", 1, 1, 1_000);
        public static readonly long MaxDurationMs = Integer("EXECUTOR_MAX_DURATION_MS", 300_000, 1, 86_400_000);
        public static readonly long MaxBodyBytes = Integer("EXECUTOR_MAX_BODY_BYTES", 1_048_576, 1_024, 1_073_741_824);
        public static readonly long DrainGraceMs = Integer("EXECUTOR_DRAIN_GRACE_MS", 30_000, 0, 3_600_000);
    }

    /// <summary>A lifetime that leaves SIGTERM to the executor, which drains before it stops.</summary>
    internal sealed class DrainingLifetime : IHostLifetime
    {
        public Task WaitForStartAsync(CancellationToken cancellationToken) => Task.CompletedTask;

        public Task StopAsync(CancellationToken cancellationToken) => Task.CompletedTask;
    }

    public static class Executor
    {
        private const string Sdk = "bunnery-reference-csharp/1";
        private const long StreamHeartbeatCapMs = 8_000;
        private static readonly string[] RootProbes = ["/healthz", "/readyz"];
        private static readonly string[] Features =
            ["cancel", "health", "canary", "replay-protection", "progress-stream", "stream-resume", "idempotency", "fencing", "attempt-status"];

        private static readonly ReplayCache Replay = new();
        private static readonly Dictionary<string, StreamLog> Streams = [];
        private static readonly object Out = new();
        private static int _open;

        /// <summary>One JSON line on standard output, for whoever runs this.</summary>
        public static void Report(JsonObject line)
        {
            var text = Protocol.Dumps(line);
            lock (Out)
            {
                Console.Out.Write(text + "\n");
                Console.Out.Flush();
            }
        }

        // ── Answers ────────────────────────────────────────────────────

        /// <summary>
        /// Sends JSON; signed as a response once `signed` is the
        /// authenticated request's id (or ""). A request not yet
        /// authenticated gets no signature, so nobody obtains one over
        /// bytes they chose.
        /// </summary>
        private static async Task Send(HttpContext context, int status, JsonNode body, string? signed,
            string contentType = "application/json", Dictionary<string, string>? extra = null)
        {
            var bytes = Encoding.UTF8.GetBytes(Protocol.Dumps(body));
            var response = context.Response;
            response.StatusCode = status;
            response.ContentType = contentType;
            response.Headers.CacheControl = "no-store";
            response.Headers["bun-jobs-protocol"] = "1";
            response.ContentLength = bytes.Length;
            foreach (var (name, value) in extra ?? [])
            {
                response.Headers[name] = value;
            }
            if (signed is not null)
            {
                response.Headers["bun-jobs-signature"] = Protocol.Sign(bytes, "response", Config.Secrets, Protocol.NowMs());
                if (signed != "")
                {
                    response.Headers["bun-jobs-id"] = signed;
                }
            }
            // Kestrel writes no body for a HEAD by itself.
            await response.Body.WriteAsync(bytes);
        }

        private static Task Problem(HttpContext context, int status, string code, string? signed, JsonObject? extras = null,
            Dictionary<string, string>? headers = null) =>
            Send(context, status, Protocol.ProblemBody(status, code, extras), signed, "application/problem+json", headers);

        /// <summary>An id worth echoing, or "".</summary>
        private static string Echoable(string? value) => value is not null && Protocol.IdPattern().IsMatch(value) ? value : "";

        private static string? Header(HttpContext context, string name) =>
            context.Request.Headers.TryGetValue(name, out var values) ? string.Join(", ", values.ToArray()) : null;

        private static void StreamHeaders(HttpContext context, string format, string reply)
        {
            var response = context.Response;
            response.StatusCode = 200;
            response.ContentType = format == "sse" ? "text/event-stream; charset=utf-8" : "application/x-ndjson; charset=utf-8";
            response.Headers.CacheControl = "no-cache, no-transform";
            response.Headers["x-accel-buffering"] = "no";
            response.Headers["bun-jobs-protocol"] = "1";
            if (reply != "")
            {
                response.Headers["bun-jobs-id"] = reply;
            }
        }

        // ── Routes ─────────────────────────────────────────────────────

        private static async Task Route(HttpContext context)
        {
            var path = context.Request.Path.Value ?? "/";
            var mount = Config.Mount;
            if (!(mount == "" || path == mount || path.StartsWith(mount + "/", StringComparison.Ordinal) || RootProbes.Contains(path)))
            {
                await Send(context, 404, new JsonObject
                {
                    ["type"] = "about:blank",
                    ["title"] = "Not Found",
                    ["status"] = 404,
                    ["detail"] = $"The remote executor is mounted at {(mount == "" ? "/" : mount)}",
                }, null, "application/problem+json");
                return;
            }
            var method = context.Request.Method.ToUpperInvariant();
            if (method is "GET" or "HEAD")
            {
                var segment = path.TrimEnd('/').Split('/')[^1];
                if (context.Request.Query.TryGetValue("stream", out var stream))
                {
                    await Reattach(context, stream.Count > 0 ? stream[0] ?? "" : "");
                }
                else if (segment == "healthz")
                {
                    await Send(context, 200, new JsonObject { ["ok"] = true }, null);
                }
                else if (segment == "readyz")
                {
                    if (Attempts.Draining)
                    {
                        await Send(context, 503, new JsonObject { ["ready"] = false, ["reason"] = "draining" }, null);
                    }
                    else if (Attempts.InFlight >= Config.MaxConcurrency)
                    {
                        await Send(context, 503, new JsonObject { ["ready"] = false, ["reason"] = "busy" }, null);
                    }
                    else
                    {
                        await Send(context, 200, new JsonObject { ["ready"] = true }, null);
                    }
                }
                else
                {
                    await Handshake(context);
                }
                return;
            }
            if (method != "POST")
            {
                await Problem(context, 405, "UNSUPPORTED_OP", null,
                    new JsonObject { ["detail"] = "GET answers the handshake; every other operation is a POST" },
                    new() { ["allow"] = "GET, HEAD, POST" });
                return;
            }
            await Post(context);
        }

        private static async Task Handshake(HttpContext context)
        {
            var header = Header(context, "bun-jobs-signature");
            var id = Header(context, "bun-jobs-id");
            bool? authenticated = header is null
                ? null
                : Protocol.Verify(null, header, "request", Config.Secrets, Protocol.NowMs(), id, Replay).Ok;
            var document = new JsonObject
            {
                ["v"] = 1,
                ["op"] = "handshake",
                ["protocols"] = new JsonArray(1),
                ["authenticated"] = authenticated,
                ["maxBatch"] = Config.MaxBatch,
                ["maxDurationMs"] = Config.MaxDurationMs,
                ["now"] = Protocol.NowMs(),
            };
            if (authenticated != true)
            {
                await Send(context, 200, document, null);
                return;
            }
            document["name"] = Config.Name;
            document["runtime"] = $"dotnet/{Environment.Version}";
            document["sdk"] = Sdk;
            document["names"] = new JsonArray([.. Attempts.Handlers.Keys.Select(name => (JsonNode)name)]);
            document["maxBodyBytes"] = Config.MaxBodyBytes;
            var features = new JsonObject();
            foreach (var name in Features)
            {
                features[name] = "v1";
            }
            document["features"] = features;
            document["secretHash"] = Protocol.SecretHash(Config.Secrets[0]);
            await Send(context, 200, document, Echoable(id));
        }

        private static void SweepStreams()
        {
            var now = Protocol.NowMs();
            lock (Streams)
            {
                foreach (var sid in Streams.Where(entry => entry.Value.EndedAt is long at && now - at > StreamLog.LingerMs).Select(entry => entry.Key).ToList())
                {
                    Streams.Remove(sid);
                }
            }
        }

        /// <summary>A re-attach: the frames of a stream after last-event-id.</summary>
        private static async Task Reattach(HttpContext context, string sid)
        {
            var id = Header(context, "bun-jobs-id");
            var after = (Header(context, "last-event-id") ?? "").Trim();
            if (id is null || !Protocol.IdPattern().IsMatch(id))
            {
                await Problem(context, 401, "SIGNATURE_MISSING", null, new JsonObject { ["detail"] = "A re-attach needs a bun-jobs-id" });
                return;
            }
            var from = after == "" ? "0" : after;
            var verified = Protocol.Verify(Encoding.UTF8.GetBytes($"BJ1-REATTACH\n{sid}\n{from}\n{id}"), Header(context, "bun-jobs-signature"),
                "request", Config.Secrets, Protocol.NowMs(), null, Replay);
            if (!verified.Ok)
            {
                await Problem(context, 401, verified.Code, null, new JsonObject { ["detail"] = verified.Detail });
                return;
            }
            SweepStreams();
            StreamLog? log;
            lock (Streams)
            {
                log = Streams.GetValueOrDefault(sid);
            }
            var format = Protocol.NegotiateStream(Header(context, "accept")) ?? "sse";
            var valid = from == "0" || (from.Length <= 16 && from[0] != '0' && from.All(char.IsAsciiDigit));
            var reader = new StreamReader(format);
            if (log is null || !valid || !log.Attach(reader, long.Parse(from)))
            {
                await Problem(context, 404, "ATTEMPT_UNKNOWN", id, new JsonObject { ["detail"] = "This executor does not hold that stream from there" });
                return;
            }
            StreamHeaders(context, format, id);
            await context.Response.StartAsync();
            await reader.Pump(context.Response, context.RequestAborted);
            log.Detach(reader);
        }

        /// <summary>The body, or null past the limit.</summary>
        private static async Task<byte[]?> ReadBody(HttpContext context)
        {
            if (context.Request.ContentLength > Config.MaxBodyBytes)
            {
                return null;
            }
            using var buffer = new MemoryStream();
            var chunk = new byte[65_536];
            int read;
            while ((read = await context.Request.Body.ReadAsync(chunk)) > 0)
            {
                if (buffer.Length + read > Config.MaxBodyBytes)
                {
                    return null;
                }
                buffer.Write(chunk, 0, read);
            }
            return buffer.ToArray();
        }

        /// <summary>The protocol header, the size, the signature, JSON, the version, the schema, then the op.</summary>
        private static async Task Post(HttpContext context)
        {
            var version = Header(context, "bun-jobs-protocol");
            JsonObject Unsupported() => new() { ["detail"] = "This executor speaks protocol 1", ["supported"] = new JsonArray(1) };
            if (version is not null && version.Trim() != "1")
            {
                await Problem(context, 400, "UNSUPPORTED_PROTOCOL", null, Unsupported());
                return;
            }
            var raw = await ReadBody(context);
            if (raw is null)
            {
                await Problem(context, 413, "TOO_LARGE", null,
                    new JsonObject { ["detail"] = $"The body is larger than {Config.MaxBodyBytes} bytes" },
                    new() { ["connection"] = "close" });
                return;
            }
            var verified = Protocol.Verify(raw, Header(context, "bun-jobs-signature"), "request", Config.Secrets, Protocol.NowMs(), null, Replay);
            if (!verified.Ok)
            {
                var extras = new JsonObject { ["detail"] = verified.Detail };
                if (verified.SkewMs is long skew)
                {
                    extras["context"] = new JsonObject { ["skewMs"] = skew };
                }
                await Problem(context, 401, verified.Code, null, extras);
                return;
            }
            var signed = Echoable(Header(context, "bun-jobs-id"));
            JsonNode? parsed;
            try
            {
                parsed = Protocol.Loads(raw);
            }
            catch (Exception error) when (error is System.Text.Json.JsonException or ArgumentException or InvalidOperationException)
            {
                await Problem(context, 400, "VALIDATION", signed, new JsonObject
                {
                    ["detail"] = "The body is not UTF-8 JSON",
                    ["issues"] = new JsonArray(new JsonObject { ["target"] = "body", ["path"] = "", ["message"] = "Not valid JSON" }),
                });
                return;
            }
            if (parsed is JsonObject withV && Protocol.Number(withV["v"]) is double v && v != 1)
            {
                await Problem(context, 400, "UNSUPPORTED_PROTOCOL", signed, Unsupported());
                return;
            }
            if (parsed is not JsonObject message)
            {
                await Problem(context, 400, "VALIDATION", signed, new JsonObject
                {
                    ["detail"] = "The message is not an object",
                    ["issues"] = new JsonArray(new JsonObject { ["target"] = "body", ["path"] = "", ["message"] = "Expected an object" }),
                });
                return;
            }
            var op = Protocol.Text(message["op"]);
            if (op is null || !Protocol.RequestOps.Contains(op))
            {
                var what = op is null ? "a message without an op" : $"\"{op}\"";
                await Problem(context, 400, "UNSUPPORTED_OP", signed, new JsonObject { ["detail"] = $"This executor does not accept {what}" });
                return;
            }
            var issues = Protocol.Validate(message);
            if (issues.Count > 0)
            {
                await Problem(context, 400, "VALIDATION", signed, new JsonObject
                {
                    ["detail"] = "The message does not match its op's schema",
                    ["issues"] = issues,
                });
                return;
            }
            var reply = Echoable(Protocol.Text(message["id"]));
            await Dispatch(context, message, reply == "" ? signed : reply);
        }

        private static async Task Dispatch(HttpContext context, JsonObject message, string reply)
        {
            var id = Protocol.Copy(message["id"]);
            switch (Protocol.Text(message["op"]))
            {
                case "invoke":
                    var jobs = message["jobs"]!.AsArray().Select(node => (JsonObject)node!).ToList();
                    var seen = new HashSet<string>();
                    var issues = new JsonArray();
                    for (var index = 0; index < jobs.Count; index++)
                    {
                        if (!seen.Add(Protocol.Text(jobs[index]["id"])!))
                        {
                            issues.Add(new JsonObject { ["target"] = "body", ["path"] = $"jobs.{index}.id", ["message"] = "A job id may appear once per invoke" });
                        }
                    }
                    if (issues.Count > 0)
                    {
                        await Problem(context, 400, "VALIDATION", reply, new JsonObject { ["issues"] = issues });
                        return;
                    }
                    var format = Protocol.NegotiateStream(Header(context, "accept"));
                    if (format is not null)
                    {
                        await StreamInvoke(context, message, jobs, format, reply);
                        return;
                    }
                    var outcomes = await Task.WhenAll(jobs.Select((job, index) =>
                        index < Config.MaxBatch ? Attempts.RunJob(message, job) : Task.FromResult(Attempts.Rejected(job, "BUSY", 0))));
                    await Send(context, 200, new JsonObject
                    {
                        ["v"] = 1,
                        ["op"] = "invoke-result",
                        ["id"] = id,
                        ["now"] = Protocol.NowMs(),
                        ["outcomes"] = new JsonArray([.. outcomes]),
                        ["capacity"] = Attempts.Capacity(),
                    }, reply);
                    return;
                case "cancel":
                    await Send(context, 200, new JsonObject
                    {
                        ["v"] = 1,
                        ["op"] = "cancel-result",
                        ["id"] = id,
                        ["jobs"] = Attempts.CancelJobs(message["jobs"]!.AsArray(), Protocol.Text(message["reason"])),
                        ["at"] = Protocol.NowMs(),
                    }, reply);
                    return;
                case "ping":
                    await Send(context, 200, new JsonObject { ["v"] = 1, ["op"] = "pong", ["id"] = id, ["capacity"] = Attempts.Capacity(), ["at"] = Protocol.NowMs() }, reply);
                    return;
                case "health":
                    var capacity = Attempts.Capacity();
                    await Send(context, 200, new JsonObject
                    {
                        ["v"] = 1,
                        ["op"] = "health-result",
                        ["id"] = id,
                        ["ok"] = Protocol.Copy(capacity["accepting"]),
                        ["capacity"] = capacity,
                        ["checks"] = new JsonArray(),
                        ["at"] = Protocol.NowMs(),
                    }, reply);
                    return;
                default:
                    await Send(context, 200, new JsonObject
                    {
                        ["v"] = 1,
                        ["op"] = "status-result",
                        ["id"] = id,
                        ["jobs"] = new JsonArray([.. message["jobs"]!.AsArray().Select(node => (JsonNode)Attempts.StatusOf((JsonObject)node!))]),
                        ["at"] = Protocol.NowMs(),
                    }, reply);
                    return;
            }
        }

        /// <summary>Answers an invoke as a stream of frames, kept for a re-attach.</summary>
        private static async Task StreamInvoke(HttpContext context, JsonObject envelope, List<JsonObject> jobs, string format, string reply)
        {
            SweepStreams();
            var sid = Protocol.Text(envelope["id"])!;
            var log = new StreamLog(sid);
            lock (Streams)
            {
                Streams[sid] = log;
            }
            StreamHeaders(context, format, reply);
            await context.Response.StartAsync();
            var reader = new StreamReader(format);
            log.Attach(reader, 0);
            var pump = reader.Pump(context.Response, context.RequestAborted);
            var running = new Dictionary<string, JsonObject>();
            using var stopBeat = new CancellationTokenSource();
            var beat = Task.Run(async () =>
            {
                using var ticks = new PeriodicTimer(TimeSpan.FromMilliseconds(Math.Min(Config.HeartbeatMs, StreamHeartbeatCapMs)));
                try
                {
                    while (await ticks.WaitForNextTickAsync(stopBeat.Token))
                    {
                        JsonArray list;
                        lock (running)
                        {
                            list = new JsonArray([.. running.Values.Select(entry => entry.DeepClone())]);
                        }
                        log.Write(new JsonObject { ["op"] = "heartbeat", ["running"] = list, ["capacity"] = Attempts.Capacity(), ["at"] = Protocol.NowMs() });
                    }
                }
                catch (OperationCanceledException)
                {
                    // The stream is over.
                }
            });
            await Task.WhenAll(jobs.Select((job, index) => Task.Run(async () =>
            {
                var jobId = Protocol.Text(job["id"])!;
                long pseq = 0;
                var streamed = false;
                var watch = new Watch(
                    duplicate =>
                    {
                        streamed = true;
                        lock (running)
                        {
                            running[jobId] = new JsonObject { ["job"] = jobId, ["attempt"] = Protocol.Copy(job["attempt"]), ["since"] = Protocol.NowMs() };
                        }
                        var accepted = new JsonObject { ["op"] = "accepted", ["job"] = jobId, ["attempt"] = Protocol.Copy(job["attempt"]), ["fence"] = Protocol.Copy(job["fence"]) };
                        if (duplicate)
                        {
                            accepted["duplicate"] = true;
                        }
                        accepted["at"] = Protocol.NowMs();
                        log.Write(accepted);
                    },
                    value => log.Write(new JsonObject
                    {
                        ["op"] = "progress",
                        ["job"] = jobId,
                        ["attempt"] = Protocol.Copy(job["attempt"]),
                        ["pseq"] = Interlocked.Increment(ref pseq),
                        ["progress"] = Protocol.Copy(value),
                        ["at"] = Protocol.NowMs(),
                    }),
                    (at, line) => log.Write(new JsonObject
                    {
                        ["op"] = "log",
                        ["job"] = jobId,
                        ["attempt"] = Protocol.Copy(job["attempt"]),
                        ["level"] = "info",
                        ["message"] = line,
                        ["at"] = at,
                    }));
                var outcome = index < Config.MaxBatch ? await Attempts.RunJob(envelope, job, watch) : Attempts.Rejected(job, "BUSY", 0);
                lock (running)
                {
                    running.Remove(jobId);
                }
                var frame = (JsonObject)outcome.DeepClone();
                // Lines already sent as frames are not sent twice.
                if (streamed)
                {
                    frame.Remove("logs");
                }
                frame["at"] = Protocol.NowMs();
                log.Write(frame);
            })));
            stopBeat.Cancel();
            await beat;
            log.Write(new JsonObject { ["op"] = "close", ["code"] = "COMPLETE", ["at"] = Protocol.NowMs() });
            log.End();
            await pump;
            log.Detach(reader);
        }

        // ── The self-test ──────────────────────────────────────────────

        /// <summary>Answers the conformance kit's signing and frame inputs from standard input.</summary>
        public static void SelfTest()
        {
            using var stdin = Console.OpenStandardInput();
            using var buffer = new MemoryStream();
            stdin.CopyTo(buffer);
            var input = Protocol.Loads(buffer.ToArray())!.AsObject();
            byte[]? Body(JsonNode? node) => node is null ? null : Encoding.UTF8.GetBytes(Protocol.Text(node)!);
            var sign = new JsonArray();
            foreach (var node in input["sign"]!.AsArray())
            {
                var v = node!.AsObject();
                var secrets = v["secrets"]!.AsArray().Select(secret => Protocol.Text(secret)!).ToArray();
                sign.Add(Protocol.Sign(Body(v["body"]), Protocol.Text(v["direction"])!, secrets, Protocol.Whole(v["t"]) * 1000, Protocol.Text(v["id"])));
            }
            var verify = new JsonArray();
            foreach (var node in input["verify"]!.AsArray())
            {
                var v = node!.AsObject();
                var secrets = v["secrets"]!.AsArray().Select(secret => Protocol.Text(secret)!).ToArray();
                var result = Protocol.Verify(Body(v["body"]), Protocol.Text(v["header"]), Protocol.Text(v["direction"])!, secrets, Protocol.Whole(v["nowMs"]), Protocol.Text(v["id"]));
                verify.Add(result.Ok ? "OK" : result.Code);
            }
            var hashes = new JsonArray([.. input["secretHash"]!.AsArray().Select(secret => (JsonNode)Protocol.SecretHash(Protocol.Text(secret)!))]);
            var frames = new JsonArray();
            foreach (var node in input["frames"]!.AsArray())
            {
                var v = node!.AsObject();
                frames.Add(Protocol.Frame(Protocol.Text(v["sid"])!, Protocol.Whole(v["seq"]), Protocol.Text(v["json"])!, Protocol.Text(v["secret"])!,
                    Protocol.Text(v["dir"])!, Protocol.Whole(v["ack"])));
            }
            var answers = new JsonObject { ["sign"] = sign, ["verify"] = verify, ["secretHash"] = hashes, ["frames"] = frames };
            if (input.ContainsKey("binary"))
            {
                foreach (var (key, value) in Tcp.SelfTest(input))
                {
                    answers[key] = value?.DeepClone();
                }
            }
            Report(answers);
        }

        // ── The server ─────────────────────────────────────────────────

        private static IPAddress AddressOf(string host) =>
            IPAddress.TryParse(host, out var address) ? address
            : host == "localhost" ? IPAddress.Loopback
            : Dns.GetHostAddresses(host)[0];

        public static async Task<int> Serve()
        {
            if (Config.Secrets.Length == 0)
            {
                Console.Error.WriteLine("EXECUTOR_SECRET is required: the secret shared with the workers");
                return 2;
            }
            if (Config.Secrets.Any(key => Encoding.UTF8.GetByteCount(key) < 32))
            {
                Console.Error.WriteLine("EXECUTOR_SECRET: each key must be at least 32 bytes");
                return 2;
            }
            if (Environment.GetEnvironmentVariable("EXECUTOR_BINDING") == "tcp")
            {
                return await Tcp.Serve();
            }
            var builder = WebApplication.CreateSlimBuilder([]);
            builder.Logging.ClearProviders();
            builder.Services.AddSingleton<IHostLifetime, DrainingLifetime>();
            builder.WebHost.ConfigureKestrel(kestrel =>
            {
                kestrel.AddServerHeader = false;
                // The executor enforces EXECUTOR_MAX_BODY_BYTES itself, with the protocol's answer.
                kestrel.Limits.MaxRequestBodySize = null;
                kestrel.Listen(AddressOf(Config.Host), Config.Port);
            });
            var app = builder.Build();
            app.Run(async context =>
            {
                Interlocked.Increment(ref _open);
                try
                {
                    await Route(context);
                }
                catch (Exception error) when (error is not OperationCanceledException)
                {
                    Console.Error.WriteLine($"request failed: {error}");
                    if (!context.Response.HasStarted)
                    {
                        context.Response.Headers.Clear();
                        await Problem(context, 500, "INTERNAL", null, new JsonObject { ["detail"] = "The executor failed to answer" });
                    }
                }
                finally
                {
                    Interlocked.Decrement(ref _open);
                }
            });
            await app.StartAsync();
            var address = app.Services.GetRequiredService<IServer>().Features.Get<IServerAddressesFeature>()!.Addresses.First();
            var port = new Uri(address).Port;
            var host = Config.Host.Contains(':') ? $"[{Config.Host}]" : Config.Host;
            Report(new JsonObject { ["listening"] = $"http://{host}:{port}{(Config.Mount == "" ? "/" : Config.Mount)}", ["pid"] = Environment.ProcessId });

            using var sweep = new Timer(_ => Attempts.Sweep(), null, 60_000, 60_000);
            var drained = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
            // SIGTERM: stop taking work, finish what runs (at most the grace), exit 0.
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
                    var deadline = Protocol.NowMs() + Config.DrainGraceMs;
                    // Every attempt finished and every answer sent, its stream's included.
                    while ((Attempts.InFlight > 0 || Volatile.Read(ref _open) > 0) && Protocol.NowMs() < deadline)
                    {
                        await Task.Delay(10);
                    }
                    lock (Streams)
                    {
                        foreach (var log in Streams.Values)
                        {
                            log.End();
                        }
                    }
                    drained.TrySetResult();
                });
            });
            await drained.Task;
            await app.StopAsync(TimeSpan.FromSeconds(5));
            return 0;
        }
    }
}
