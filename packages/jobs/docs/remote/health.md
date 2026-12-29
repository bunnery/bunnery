# Health

A remote worker judges each executor on more than whether it answers. It
sends a test job through the executor's whole path, asks whether the
executor takes new work, and keeps what it found on its worker record, where
the jobs UI's Workers page shows it. This page follows one executor's health
from the checks its author writes to what an operator sees.

## On the executor: the author's checks

An executor's own dependencies (a model loaded, a GPU, a database) are
checked by `health.check`, which answers a list of named checks:

```ts
import { createRemoteExecutor } from "@bunnery/jobs/remote";

declare const db: { ping(): Promise<void> };

const executor = createRemoteExecutor({
  secret: process.env.BUN_JOBS_SECRET!,
  handlers: { resize: async (job) => ({ resized: job.id }) },
  health: {
    check: async () => [
      await db.ping().then(
        () => ({ id: "database", status: "pass" as const }),
        (error: unknown) => ({ id: "database", status: "fail" as const, detail: String(error) }),
      ),
    ],
  },
});
```

A check that throws, or takes longer than 5 seconds, is reported as a
failed check named `health.check`. The checks run in three places:

- **`GET …/readyz`**, for a platform's health checks: `200`, or `503` with
  the reason (`busy`, every slot taken; `checks-failed`; `draining`).
  `executor.readiness()` answers the same in code. `GET …/healthz` says only
  that the process answers.
- **The `health` operation**, which the worker asks on its readiness
  interval: the checks and the executor's capacity (`inFlight`, `max`, and
  whether it is `accepting`).
- **The canary**, below.

## On the worker: the canary and readiness

- **The canary.** After each handshake, before any real work, the worker
  sends the executor's built-in test job, `bun-jobs:canary` (about 300 ms,
  three progress steps 100 ms apart), which runs the author's checks too. It
  proves the handlers' process works and, over `http-stream`, that the path
  delivers frames as they are sent. Until one passes, attempts wait in their
  claims. Then it runs every `health.canaryIntervalMs` (5 minutes). Two
  periodic canaries failing in a row, or one taking longer than
  `health.canaryTimeoutMs` (10 seconds), open the breaker, and the breaker's
  half-open probe is a canary too.
- **Readiness.** Every `health.readinessIntervalMs` (1 minute) the worker
  asks whether the executor takes new work. A not-ready answer stops new
  attempts without counting a failure, and is asked again every 5 seconds
  until it is ready.
- **The platform's own probe.** With `health.probePlatform: true`, a
  provider whose execute facet has `probe()` is asked as well, on the
  readiness interval. Its answer is shown, with the provider's declared
  secrets redacted, and never decides where work goes.

```ts
import { BunJobs } from "@bunnery/jobs";

const jobs = new BunJobs({ namespace: "app" });

jobs.remoteWorker("media", {
  url: "https://media.example.com/jobs",
  secret: process.env.MEDIA_EXECUTOR_SECRET!,
  health: { canaryIntervalMs: 0, readinessIntervalMs: 30_000 },
});
```

**What it costs.** On a platform billed per call, each periodic canary is one
invocation, about 288 a day per executor. `canaryIntervalMs: 0` keeps only
the canaries before work starts (after the first handshake, after one that
follows a failure, and as the breaker's probe); `canary: false` turns them
off, and the worker then knows that the executor answers, not that it works.

## The states and their reasons

`remote.health` on the worker's record holds `state`, the `reason` when it is
not `healthy`, the last round trip (`rttMs`), the executor's `capacity`, the
last canary (`{ at, ok, latencyMs, detail? }`) and, with `probePlatform`, the
platform's answer (`platform`).

| State | Reason | Means | What the worker does |
|---|---|---|---|
| `healthy` | | a canary passed, and nothing below applies | sends work |
| `degraded` | `canary-failed` | the last canary failed (a check failing, a handler's process broken) | waits in the claims until one passes |
| `degraded` | `canary-slow` | the last canary took over half of `canaryTimeoutMs` | sends work |
| `degraded` | `no-capacity` | the executor says it is not ready: busy, a check failing, draining | sends no new work, counts no failure |
| `degraded` | `buffering` | something on the way holds streamed answers back | asks for one answer per attempt |
| `degraded` | `not-functionally-probed` | the canary is off, or the executor has none | sends work |
| `degraded` | `no-in-attempt-reporting` | answers come once per attempt, at its end | sends work |
| `unhealthy` | `breaker-open` | the executor is refusing or unreachable | sends no work; tries the handshake again after 1 s, doubling to 30 s |
| `unknown` | | nothing has judged it yet: before its first answer, or with neither a canary nor readiness | |

The reasons are checked in that order, so a worker that fell back from
streaming because of a buffering path reads `buffering`, not
`no-in-attempt-reporting`.

## What an operator sees

- **Logs.** One `warn` when the health worsens, naming the check or the
  cause, and one `info` when it is healthy again; the breaker's outage is
  one `error`, and its end an `info`.
- **Events.** A worker that publishes events sends a `state` event with each
  change, `remote degraded (canary-failed)` or `remote healthy`, on the
  workers channel.
- **The Workers page** shows the state and its reason, and the last canary:
  when, whether it passed, how long it took and why it failed.

A runnable tour of every state is
[`remote-health.ts`](https://github.com/bunnery/bunnery/blob/develop/examples/jobs/09-integrations/remote-health.ts)
in the repository's examples.
