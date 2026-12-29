// The handlers, the store of fences and remembered attempts, one attempt's
// run, and the streams.

using System.Text.Json.Nodes;
using System.Threading.Channels;

namespace BunJobs;

/// <summary>Thrown by a handler to fail its job for good: never retried.</summary>
public sealed class UnrecoverableJobError(string message) : Exception(message);

/// <summary>An attempt that ran out of time.</summary>
public sealed class JobTimeoutError(string message) : Exception(message);

/// <summary>An attempt the gateway cancelled.</summary>
public sealed class AbortError(string message) : Exception(message);

/// <summary>A handler's "no result": the outcome then has no result member.</summary>
public sealed class Undefined
{
    public static readonly Undefined Value = new();

    private Undefined()
    {
    }
}

/// <summary>An attempt's cancellation: aborted once cancelled or out of time, with its reason.</summary>
public sealed class Cancel
{
    private readonly CancellationTokenSource _source = new();
    private Exception? _reason;

    /// <summary>Cancelled when the attempt is: pass it to what your handler awaits.</summary>
    public CancellationToken Token => _source.Token;

    /// <summary>Why it was cancelled, once it is.</summary>
    public Exception? Reason => _reason;

    public bool Aborted => _reason is not null;

    /// <summary>Cancels it; false when it already was.</summary>
    public bool Abort(Exception reason)
    {
        if (Interlocked.CompareExchange(ref _reason, reason, null) is not null)
        {
            return false;
        }
        _source.Cancel();
        return true;
    }

    /// <summary>Waits ms; true when it was cancelled meanwhile.</summary>
    public async Task<bool> Wait(double ms)
    {
        try
        {
            await Task.Delay(TimeSpan.FromMilliseconds(ms), Token);
            return false;
        }
        catch (OperationCanceledException)
        {
            return true;
        }
    }

    /// <summary>Waits ms, or throws the reason once it is cancelled.</summary>
    public async Task Sleep(double ms)
    {
        if (await Wait(ms))
        {
            throw _reason!;
        }
    }
}

/// <summary>What a handler gets: the job, and the way to report on it.</summary>
public sealed class Job(JsonObject job, Action<string> onLog, Action<JsonNode?> onProgress)
{
    public string Id { get; } = Protocol.Text(job["id"])!;
    public string Name { get; } = Protocol.Text(job["name"])!;
    /// <summary>The job's data, as parsed JSON (null for JSON null or none).</summary>
    public JsonNode? Data { get; } = Protocol.Copy(job["data"]);
    /// <summary>Whether the job has data at all (a null is data).</summary>
    public bool HasData { get; } = job.ContainsKey("data");
    public long Attempt { get; } = Protocol.Whole(job["attempt"]);

    /// <summary>A member of the job's data when the data is an object.</summary>
    public JsonNode? Field(string key) => Data is JsonObject obj ? obj[key] : null;

    /// <summary>Adds a line to the job's log: streamed at once on http-stream, sent with the outcome on http.</summary>
    public void Log(string line) => onLog(line);

    /// <summary>Sets the job's progress, any JSON.</summary>
    public void Progress(JsonNode? value) => onProgress(value);
}

/// <summary>A handler: the job and its cancellation in, the result (any JSON, or Undefined.Value) out.</summary>
public delegate Task<object?> Handler(Job job, Cancel cancel);

/// <summary>Hears one attempt's start and events, for a stream.</summary>
public sealed record Watch(Action<bool> Started, Action<JsonNode?> Progressed, Action<long, string> Logged);

public static class Attempts
{
    /// <summary>
    /// The handlers, by job name. Each takes the job and its cancellation,
    /// and returns the result or throws. Replace them with your own.
    /// </summary>
    public static readonly Dictionary<string, Handler> Handlers = new()
    {
        ["echo"] = (job, _) => Task.FromResult<object?>(job.HasData ? Protocol.Copy(job.Data) : Undefined.Value),
        ["progress"] = (job, _) =>
        {
            job.Progress(50);
            job.Log("half way");
            return Task.FromResult<object?>(new JsonObject { ["done"] = true });
        },
        ["fail"] = (job, _) =>
        {
            var message = job.Field("message");
            throw new Exception(message is null ? "failed" : Protocol.Text(message) ?? Protocol.Dumps(message));
        },
        ["fatal"] = (_, _) => throw new UnrecoverableJobError("this job cannot succeed"),
        ["slow"] = async (job, cancel) =>
        {
            var ms = Protocol.Number(job.Field("ms")) ?? 60_000;
            var every = Protocol.Number(job.Field("everyMs"));
            var end = Protocol.NowMs() + ms;
            var step = 0;
            while (Protocol.NowMs() < end)
            {
                await cancel.Sleep(Math.Min(every ?? ms, Math.Max(0, end - Protocol.NowMs())));
                if (every is not null && Protocol.NowMs() < end)
                {
                    job.Progress(++step);
                }
            }
            return new JsonObject { ["slept"] = Protocol.Copy(job.Field("ms")) ?? 60_000 };
        },
    };

    public const long IdempotencyTtlMs = 600_000;
    public const long RetryAfterMs = 1_000;
    public const long RunningGraceMs = 30_000;
    public const string CanaryName = "bun-jobs:canary";

    // ── State ──────────────────────────────────────────────────────────

    /// <summary>One lock for the decisions that must not interleave: slots, fences, records.</summary>
    public static readonly object Gate = new();
    private static readonly Dictionary<string, (object Value, long ExpiresAt)> Store = [];
    public static readonly Dictionary<string, Cancel> Controllers = [];
    private static readonly Dictionary<string, TaskCompletionSource<JsonObject>> InProgress = [];
    private static readonly Dictionary<string, List<Watch>> Watchers = [];
    public static int InFlight;
    public static bool Draining;

    private static object? StoreGet(string key, long now)
    {
        if (Store.TryGetValue(key, out var entry) && entry.ExpiresAt > now)
        {
            return entry.Value;
        }
        Store.Remove(key);
        return null;
    }

    private static void StoreSet(string key, object value, long expiresAt) => Store[key] = (value, expiresAt);

    /// <summary>Drops the expired records.</summary>
    public static void Sweep()
    {
        var now = Protocol.NowMs();
        lock (Gate)
        {
            foreach (var key in Store.Where(entry => entry.Value.ExpiresAt <= now).Select(entry => entry.Key).ToList())
            {
                Store.Remove(key);
            }
        }
    }

    public static string AttemptId(string ns, string queue, string job, long attempt) =>
        Protocol.Dumps(new JsonArray(ns, queue, job, attempt));

    private static long FenceAt(string fence) => long.Parse(fence[(fence.LastIndexOf(':') + 1)..]);

    /// <summary>Negative when a is the older claim; null when two claims at one instant cannot be ordered.</summary>
    private static long? CompareFences(string a, string b)
    {
        if (a == b)
        {
            return 0;
        }
        var (left, right) = (FenceAt(a), FenceAt(b));
        return left == right ? null : left - right;
    }

    public static JsonObject Capacity() => new()
    {
        ["inFlight"] = InFlight,
        ["max"] = Config.MaxConcurrency,
        ["accepting"] = !Draining && InFlight < Config.MaxConcurrency,
    };

    public static JsonObject Rejected(JsonObject job, string code, long? retryAfterMs = null)
    {
        var out_ = new JsonObject
        {
            ["op"] = "rejected",
            ["job"] = Protocol.Copy(job["id"]),
            ["attempt"] = Protocol.Copy(job["attempt"]),
            ["fence"] = Protocol.Copy(job["fence"]),
            ["code"] = code,
        };
        if (retryAfterMs is long wait)
        {
            out_["retryAfterMs"] = wait;
        }
        return out_;
    }

    private static JsonObject SerializeError(Exception error)
    {
        var name = error.GetType().Name;
        // A plain exception is an Error, as the other languages name it.
        return new JsonObject { ["name"] = name == nameof(Exception) ? "Error" : name, ["message"] = error.Message };
    }

    /// <summary>The least of the executor's limit, the job's timeout, and the gateway's deadline less its own now.</summary>
    private static long BudgetOf(JsonObject envelope, JsonObject job)
    {
        var budget = Config.MaxDurationMs;
        if (Protocol.Number(job["timeoutMs"]) is double timeout && timeout > 0 && timeout < budget)
        {
            budget = (long)timeout;
        }
        return Math.Max(0, Math.Min(budget, Protocol.Whole(envelope["deadlineAt"]) - Protocol.Whole(envelope["now"])));
    }

    private static JsonObject WithJob(JsonObject outcome, JsonObject job)
    {
        var out_ = (JsonObject)outcome.DeepClone();
        out_["job"] = Protocol.Copy(job["id"]);
        out_["attempt"] = Protocol.Copy(job["attempt"]);
        return out_;
    }

    /// <summary>Runs one attempt in a reserved slot; answers at the first of its return, its time, or a cancel.</summary>
    private static async Task<JsonObject> Execute(JsonObject envelope, JsonObject job, Handler handler, Action release)
    {
        var id = AttemptId(Protocol.Text(envelope["namespace"])!, Protocol.Text(envelope["queue"])!, Protocol.Text(job["id"])!, Protocol.Whole(job["attempt"]));
        var cancel = new Cancel();
        List<Watch> heard;
        lock (Gate)
        {
            Controllers[id] = cancel;
            heard = Watchers.TryGetValue(id, out var existing) ? existing : Watchers[id] = [];
        }
        List<Watch> Snapshot()
        {
            lock (Gate)
            {
                return [.. heard];
            }
        }
        foreach (var watch in Snapshot())
        {
            watch.Started(false);
        }
        var started = Protocol.NowMs();
        Executor.Report(new JsonObject { ["ran"] = Protocol.Copy(job["name"]), ["job"] = Protocol.Copy(job["id"]), ["attempt"] = Protocol.Copy(job["attempt"]), ["at"] = started });
        var logs = new JsonArray();
        JsonNode? progress = null;
        var hasProgress = false;
        var over = false;
        var settled = new TaskCompletionSource<JsonObject>(TaskCreationOptions.RunContinuationsAsynchronously);

        void OnLog(string line)
        {
            long at;
            lock (Gate)
            {
                if (over)
                {
                    return;
                }
                at = Protocol.NowMs();
                logs.Add(new JsonObject { ["at"] = at, ["line"] = line });
            }
            foreach (var watch in Snapshot())
            {
                watch.Logged(at, line);
            }
        }
        void OnProgress(JsonNode? value)
        {
            lock (Gate)
            {
                if (over)
                {
                    return;
                }
                progress = Protocol.Copy(value);
                hasProgress = true;
            }
            foreach (var watch in Snapshot())
            {
                watch.Progressed(value);
            }
        }
        JsonObject Base()
        {
            var out_ = new JsonObject
            {
                ["job"] = Protocol.Copy(job["id"]),
                ["attempt"] = Protocol.Copy(job["attempt"]),
                ["fence"] = Protocol.Copy(job["fence"]),
                ["durationMs"] = Protocol.NowMs() - started,
            };
            lock (Gate)
            {
                if (hasProgress)
                {
                    out_["progress"] = Protocol.Copy(progress);
                }
                if (logs.Count > 0)
                {
                    out_["logs"] = logs.DeepClone();
                }
            }
            return out_;
        }
        JsonObject Failure(Exception error)
        {
            var out_ = new JsonObject { ["op"] = "fail" };
            foreach (var (key, value) in Base())
            {
                out_[key] = Protocol.Copy(value);
            }
            out_["status"] = error is UnrecoverableJobError ? "failed-fatal" : "failed";
            out_["error"] = SerializeError(error);
            return out_;
        }
        void Settle(JsonObject outcome)
        {
            lock (Gate)
            {
                if (over)
                {
                    return;
                }
                over = true;
            }
            settled.TrySetResult(outcome);
        }

        var ms = BudgetOf(envelope, job);
        if (ms <= 0)
        {
            cancel.Abort(new JobTimeoutError("Timed out after 0ms"));
        }
        using var onCancel = cancel.Token.Register(() => Settle(Failure(cancel.Reason!)));
        using var timer = new Timer(_ => cancel.Abort(new JobTimeoutError($"Timed out after {ms}ms")), null, ms, Timeout.Infinite);
        var api = new Job(job, OnLog, OnProgress);
        _ = Task.Run(async () =>
        {
            try
            {
                if (cancel.Aborted)
                {
                    return;
                }
                var result = await handler(api, cancel);
                var out_ = new JsonObject { ["op"] = "result" };
                foreach (var (key, value) in Base())
                {
                    out_[key] = Protocol.Copy(value);
                }
                out_["status"] = "completed";
                if (result is not Undefined)
                {
                    out_["result"] = result is JsonNode node ? Protocol.Copy(node) : System.Text.Json.JsonSerializer.SerializeToNode(result);
                }
                Settle(out_);
            }
            catch (Exception error)
            {
                Settle(Failure(error));
            }
            finally
            {
                release();
                lock (Gate)
                {
                    if (Controllers.TryGetValue(id, out var current) && current == cancel)
                    {
                        Controllers.Remove(id);
                    }
                }
            }
        });
        var outcome = await settled.Task;
        lock (Gate)
        {
            if (Watchers.TryGetValue(id, out var current) && current == heard)
            {
                Watchers.Remove(id);
            }
        }
        return outcome;
    }

    /// <summary>The protocol's canary: steps progress values stepMs apart, one log line, its nonce back.</summary>
    private static async Task<object?> Canary(Job job, Cancel cancel)
    {
        var data = job.Data as JsonObject;
        long? Bounded(string key, long fallback, long maximum)
        {
            if (data is null || !data.ContainsKey(key))
            {
                return fallback;
            }
            return Protocol.IsInt(data[key], 0) && Protocol.Whole(data[key]) <= maximum ? Protocol.Whole(data[key]) : null;
        }
        var steps = Bounded("steps", 3, 10);
        var stepMs = Bounded("stepMs", 100, 1_000);
        var nonce = Protocol.Text(data?["nonce"]);
        if (data is null || nonce is null || nonce.Length > 128 || steps is null || stepMs is null)
        {
            throw new UnrecoverableJobError("A canary's data is { nonce: string (≤ 128), steps?: 0–10, stepMs?: 0–1000 }");
        }
        for (var step = 1; step <= steps; step++)
        {
            await cancel.Wait(stepMs.Value);
            job.Progress(Protocol.JsRound((double)step / steps.Value * 100));
        }
        job.Log($"canary {nonce}");
        return new JsonObject { ["nonce"] = nonce, ["checks"] = new JsonArray() };
    }

    /// <summary>One job of an invoke: refused, joined, answered from memory, or run. The watch hears it, for a stream.</summary>
    public static async Task<JsonObject> RunJob(JsonObject envelope, JsonObject job, Watch? watch = null)
    {
        var name = Protocol.Text(job["name"])!;
        var isCanary = name == CanaryName;
        var isRun = Protocol.Text(envelope["kind"]) == "run";
        Handler? handler = isRun ? null : isCanary ? Canary : Handlers.GetValueOrDefault(name);
        if (handler is null)
        {
            return new JsonObject
            {
                ["op"] = "fail",
                ["job"] = Protocol.Copy(job["id"]),
                ["attempt"] = Protocol.Copy(job["attempt"]),
                ["fence"] = Protocol.Copy(job["fence"]),
                ["status"] = "handler-not-found",
                ["error"] = new JsonObject
                {
                    ["name"] = "HandlerNotFoundError",
                    ["message"] = isRun ? $"No run handler for runner \"{name}\" on this executor" : $"No handler for \"{name}\" on this executor",
                },
            };
        }
        var ns = Protocol.Text(envelope["namespace"])!;
        var queue = Protocol.Text(envelope["queue"])!;
        var jobId = Protocol.Text(job["id"])!;
        var id = AttemptId(ns, queue, jobId, Protocol.Whole(job["attempt"]));
        var key = Protocol.Text(job["idempotencyKey"])!;
        TaskCompletionSource<JsonObject>? joined;
        List<Watch>? heard = null;
        TaskCompletionSource<JsonObject>? pending = null;
        lock (Gate)
        {
            joined = isCanary ? null : InProgress.GetValueOrDefault(key);
            if (joined is not null)
            {
                if (watch is not null && Watchers.TryGetValue(id, out heard))
                {
                    heard.Add(watch);
                }
            }
            else if (Draining)
            {
                return Rejected(job, "DRAINING", 0);
            }
            else if (InFlight >= Config.MaxConcurrency)
            {
                return Rejected(job, "BUSY", RetryAfterMs);
            }
            else
            {
                InFlight++;
                pending = new TaskCompletionSource<JsonObject>(TaskCreationOptions.RunContinuationsAsynchronously);
                if (!isCanary)
                {
                    InProgress[key] = pending;
                }
            }
        }
        if (joined is not null)
        {
            // A redelivery of an attempt in progress here joins it, holding no slot.
            watch?.Started(true);
            try
            {
                return WithJob(await joined.Task, job);
            }
            finally
            {
                lock (Gate)
                {
                    heard?.Remove(watch!);
                }
            }
        }
        var released = 0;
        void Release()
        {
            if (Interlocked.Exchange(ref released, 1) == 0)
            {
                lock (Gate)
                {
                    InFlight--;
                }
            }
        }
        try
        {
            var outcome = await RunReserved(envelope, job, handler, Release, watch, id, key, isCanary);
            pending!.TrySetResult(outcome);
            return outcome;
        }
        catch (Exception error)
        {
            pending!.TrySetException(error);
            throw;
        }
        finally
        {
            lock (Gate)
            {
                if (InProgress.TryGetValue(key, out var current) && current == pending)
                {
                    InProgress.Remove(key);
                }
            }
        }
    }

    private static async Task<JsonObject> RunReserved(JsonObject envelope, JsonObject job, Handler handler, Action release,
        Watch? watch, string id, string key, bool isCanary)
    {
        void Subscribe()
        {
            if (watch is null)
            {
                return;
            }
            lock (Gate)
            {
                if (!Watchers.TryGetValue(id, out var list))
                {
                    Watchers[id] = list = [];
                }
                list.Add(watch);
            }
        }
        // The canary writes nothing durable, so it is neither fenced nor remembered.
        if (isCanary)
        {
            Subscribe();
            return await Execute(envelope, job, handler, release);
        }
        var now = Protocol.NowMs();
        var fence = Protocol.Text(job["fence"])!;
        var fenceKey = "f:" + Protocol.Dumps(new JsonArray(Protocol.Copy(envelope["namespace"]), Protocol.Copy(envelope["queue"]), Protocol.Copy(job["id"])));
        var attemptKey = $"a:{key}";
        lock (Gate)
        {
            var stored = StoreGet(fenceKey, now) as string;
            var order = stored is null ? null : CompareFences(fence, stored);
            if (order < 0)
            {
                release();
                return Rejected(job, "STALE_FENCE");
            }
            // Two claims at one instant cannot be ordered: let through, never stored.
            if (stored is null || order is not null)
            {
                StoreSet(fenceKey, fence, now + IdempotencyTtlMs);
            }
            if (StoreGet(attemptKey, now) is JsonObject done)
            {
                release();
                return WithJob(done, job);
            }
            var runningUntil = now + BudgetOf(envelope, job) + RunningGraceMs;
            StoreSet(attemptKey, "running", runningUntil);
            StoreSet($"s:{id}", key, Math.Max(runningUntil, now + IdempotencyTtlMs));
        }
        Subscribe();
        var outcome = await Execute(envelope, job, handler, release);
        var retained = (JsonObject)outcome.DeepClone();
        retained.Remove("job");
        retained.Remove("attempt");
        var at = Protocol.NowMs();
        lock (Gate)
        {
            StoreSet(attemptKey, retained, at + IdempotencyTtlMs);
            StoreSet($"s:{id}", key, at + IdempotencyTtlMs);
        }
        return outcome;
    }

    private static JsonObject RefHead(JsonObject reference) => new()
    {
        ["queue"] = new JsonObject
        {
            ["ns"] = Protocol.Copy(reference["queue"]!["ns"]),
            ["queue"] = Protocol.Copy(reference["queue"]!["queue"]),
        },
        ["job"] = Protocol.Copy(reference["job"]),
        ["attempt"] = Protocol.Copy(reference["attempt"]),
    };

    private static string RefId(JsonObject reference) =>
        AttemptId(Protocol.Text(reference["queue"]!["ns"])!, Protocol.Text(reference["queue"]!["queue"])!, Protocol.Text(reference["job"])!, Protocol.Whole(reference["attempt"]));

    /// <summary>What the executor knows of one attempt.</summary>
    public static JsonObject StatusOf(JsonObject reference)
    {
        var out_ = RefHead(reference);
        var id = RefId(reference);
        object? record;
        bool running;
        lock (Gate)
        {
            var now = Protocol.NowMs();
            record = StoreGet($"s:{id}", now) is string key ? StoreGet($"a:{key}", now) : null;
            running = Controllers.ContainsKey(id);
        }
        if (record is JsonObject done)
        {
            out_["state"] = "done";
            out_["outcome"] = done.DeepClone();
        }
        else
        {
            out_["state"] = record is "running" || running ? "running" : "unknown";
        }
        return out_;
    }

    /// <summary>Aborts the named attempts running here.</summary>
    public static JsonArray CancelJobs(JsonArray refs, string? reason)
    {
        var out_ = new JsonArray();
        foreach (var node in refs)
        {
            var reference = (JsonObject)node!;
            Cancel? cancel;
            lock (Gate)
            {
                cancel = Controllers.GetValueOrDefault(RefId(reference));
            }
            var cancelled = cancel is not null && cancel.Abort(new AbortError(reason is null ? "Cancelled by the gateway" : $"Cancelled by the gateway ({reason})"));
            var head = RefHead(reference);
            head["cancelled"] = cancelled;
            out_.Add(head);
        }
        return out_;
    }
}

/// <summary>One answer a stream writes to: frames queue here, and the request's task writes them out.</summary>
public sealed class StreamReader(string format)
{
    private readonly Channel<string> _queue = Channel.CreateUnbounded<string>(new UnboundedChannelOptions { SingleReader = true });

    public string Format { get; } = format;

    public void Write(string text) => _queue.Writer.TryWrite(text);

    public void Complete() => _queue.Writer.TryComplete();

    /// <summary>Writes what comes until the stream ends or the client goes.</summary>
    public async Task Pump(HttpResponse response, CancellationToken gone)
    {
        try
        {
            await foreach (var text in _queue.Reader.ReadAllAsync(gone))
            {
                await response.WriteAsync(text, gone);
                await response.Body.FlushAsync(gone);
            }
        }
        catch (Exception error) when (error is OperationCanceledException or IOException)
        {
            // The client went; the stream stays kept for a re-attach.
        }
    }
}

/// <summary>One streamed invoke's frames, numbered and MAC'd, kept a minute for a re-attach.</summary>
public sealed class StreamLog(string sid)
{
    public const long RetainedBytes = 1_048_576;
    public const long LingerMs = 60_000;

    private readonly List<(long Seq, string Op, string Line)> _frames = [];
    private readonly List<StreamReader> _readers = [];
    private long _bytes;
    private long _dropped;

    public long Seq { get; private set; }
    public long? EndedAt { get; private set; }

    public void Write(JsonObject message)
    {
        lock (this)
        {
            if (EndedAt is not null)
            {
                return;
            }
            var seq = ++Seq;
            var op = Protocol.Text(message["op"])!;
            var line = Protocol.Frame(sid, seq, Protocol.Dumps(message), Config.Secrets[0]);
            _frames.Add((seq, op, line));
            _bytes += line.Length;
            while (_bytes > RetainedBytes && _frames.Count > 1)
            {
                var gone = _frames[0];
                _frames.RemoveAt(0);
                _bytes -= gone.Line.Length;
                _dropped = gone.Seq;
            }
            foreach (var reader in _readers)
            {
                reader.Write(Protocol.StreamChunk(reader.Format, seq, op, line));
            }
        }
    }

    public void End()
    {
        lock (this)
        {
            EndedAt ??= Protocol.NowMs();
            foreach (var reader in _readers)
            {
                reader.Complete();
            }
            _readers.Clear();
        }
    }

    /// <summary>Queues the frames after `after`, then the live ones; false when it cannot.</summary>
    public bool Attach(StreamReader reader, long after)
    {
        lock (this)
        {
            if (after > Seq || after < _dropped)
            {
                return false;
            }
            if (reader.Format == "sse")
            {
                reader.Write(": open\n\n");
            }
            foreach (var (seq, op, line) in _frames.Where(frame => frame.Seq > after))
            {
                reader.Write(Protocol.StreamChunk(reader.Format, seq, op, line));
            }
            if (EndedAt is null)
            {
                _readers.Add(reader);
            }
            else
            {
                reader.Complete();
            }
            return true;
        }
    }

    public void Detach(StreamReader reader)
    {
        lock (this)
        {
            _readers.Remove(reader);
        }
    }
}
