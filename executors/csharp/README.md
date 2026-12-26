# The C# reference executor

A remote executor for @bunnery/jobs in C#, protocol version 1 over HTTP. It
serves both bindings, `http` (one signed JSON answer per request) and
`http-stream` (signed frames as the job runs). It uses .NET's shared
framework alone (Kestrel, `System.Text.Json`, `System.Security.Cryptography`):
the project references no NuGet package, so building it needs no network.

- [`Program.cs`](Program.cs): configuration, the answers, the routes, the
  self-test and the server.
- [`Protocol.cs`](Protocol.cs): what does not depend on HTTP: the signature
  and the replay cache, the stream frame and its negotiation, strict JSON,
  and the messages' validation.
- [`Attempts.cs`](Attempts.cs): the handlers, the store of fences and
  remembered attempts, one attempt's run, and the streams.
- [`Executor.csproj`](Executor.csproj): a `Microsoft.NET.Sdk.Web` project
  for `net10.0`, warnings as errors.

It needs the .NET 10 SDK to build and the ASP.NET Core 10 runtime to run,
and is checked with SDK 10.0.405 only.

## Build and run it

```bash
dotnet build -c Release -o bin
EXECUTOR_SECRET=change-me-to-a-long-random-secret dotnet bin/bunjobs-executor.dll
```

Without .NET installed, build it in the official SDK image (the folder
mounted, built as your own user):

```bash
docker run --rm --user "$(id -u):$(id -g)" -e HOME=/tmp -v "$PWD:/work" -w /work \
  mcr.microsoft.com/dotnet/sdk:10.0 dotnet build -c Release -o bin
```

It prints one line when it listens:

```json
{"listening":"http://127.0.0.1:41234/bun-jobs","pid":1234}
```

Point a worker at that URL with the same secret:

```ts
jobs.remoteWorker("media", {
  url: "http://127.0.0.1:41234/bun-jobs",
  secret: process.env.EXECUTOR_SECRET!,
  binding: "http-stream", // or "http"
});
```

The `EXECUTOR_*` variables in
[the folder's README](../README.md#the-contract-every-reference-keeps)
change where it listens and its limits. A comma list in `EXECUTOR_SECRET`
is a rotation list: the first key signs, and any of them verifies. Each key
must be at least 32 bytes. SIGTERM drains it: it stops taking work, finishes
what runs (at most `EXECUTOR_DRAIN_GRACE_MS`) and exits 0.

## Put your own handlers in

`Handlers` in `Attempts.cs` maps a job name to a `Handler`, an async
function of the job and its cancellation:

```csharp
["resize"] = async (job, cancel) =>
{
    var url = Protocol.Text(job.Field("url"));
    job.Progress(10);
    job.Log($"resizing {url}");
    using var http = new HttpClient();
    var image = await http.GetByteArrayAsync(url, cancel.Token);
    return new JsonObject { ["bytes"] = image.Length };
},
```

- `job` has `Id`, `Name`, `Data` (the parsed JSON, a `JsonNode`),
  `HasData`, `Attempt`, `Field(key)`, `Log(line)` and `Progress(value)`. A
  log line and a progress value reach the worker at once on `http-stream`,
  and with the outcome on `http`.
- `cancel.Token` is cancelled when the gateway cancels the attempt or its
  time runs out: pass it to what you await. `cancel.Reason` is why, and
  `cancel.Sleep(ms)` waits unless it is cancelled, then throws the reason.
  The outcome is answered at once either way, and the slot is freed when
  your function returns.
- What you return is the job's result: a `JsonNode`, any value
  `System.Text.Json` serializes, or `Undefined.Value` for none. An
  exception fails the attempt, and the queue retries it;
  `UnrecoverableJobError` fails it for good.

Each attempt runs as a task on the thread pool.

## How it maps onto the protocol

- **Signing** (`Protocol.Sign`, `Protocol.Verify`): the HTTP signature,
  `t=<seconds>,v1=<hex HMAC-SHA256>` over `t "." q|r "." body`, or over the
  `bun-jobs-id` for a bodyless `GET`. The checks run in the protocol's
  order: the header parses, the MAC matches a key, the timestamp is within
  300 s either way, the signature was not seen before. The comparison is
  `CryptographicOperations.FixedTimeEquals`.
- **The store** (`Attempts`): a dictionary with expiry holding each job's
  newest fence, each attempt's outcome by its `idempotencyKey`, and the
  alias `status` reads, for 10 minutes. The decisions that must not
  interleave (slots, fences, records) take one lock, `Attempts.Gate`.
- **Attempts** (`RunJob`, `Execute`): no handler, a redelivery joining the
  attempt still running, draining, no free slot, a stale fence, an outcome
  already remembered, and only then a run, within the least of
  `EXECUTOR_MAX_DURATION_MS`, the job's `timeoutMs` and the gateway's
  deadline less the gateway's own `now`.
- **Streams** (`StreamLog`, `StreamReader`): each frame numbered and MAC'd,
  the last megabyte kept for a minute so a dropped stream can be re-attached
  from its `Last-Event-ID`, each frame queued for its answer and flushed as
  it is written.
- **Requests** (`Post`): the protocol header, the size, the signature,
  JSON, the version, the schema, then the op. A refusal before the
  signature is checked is never signed. Kestrel's own body limit is off, so
  the executor answers an oversized body with the protocol's `413`. Lengths
  are counted in UTF-16 units, as .NET's strings are.

## What it leaves out

- **One process holds the state.** The replay cache, the fences and the
  remembered outcomes live in memory, so a restart forgets them and two
  copies do not share them. For more than one instance, keep them in a
  shared store with expiry and keep `RunJob`'s order of checks.
- **No sessions and no runs.** It serves `http` and `http-stream`, not
  WebSocket sessions, and answers an invoke of kind `run` with
  `handler-not-found`.
- **No TLS here.** Serve it behind a TLS-terminating proxy, or give Kestrel
  your certificate in `ConfigureKestrel` (`listen.UseHttps(...)`).
- **A repeated member** in a body (`{"a":1,"a":2}`) is refused as not JSON,
  which `JsonNode` does and JavaScript's parser does not.

## Check it

From the repository's root:

```bash
bun scripts/executors.ts --only csharp
```

That runs every conformance check against it, including the published
signature and frame vectors through `dotnet bin/bunjobs-executor.dll
--self-test`. Without .NET on `PATH` it builds and runs in
`mcr.microsoft.com/dotnet/sdk:10.0`.
