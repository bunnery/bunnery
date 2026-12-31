# `bun-jobs` benchmarks

Three suites: the two things this package does, and how much it costs to run
the jobs somewhere else.

- **`queue.ts`** — `BunQueue`/`BunQueueWorker` against **BullMQ**, **bee-queue**,
  **node-resque**, **pg-boss**, **graphile-worker** and **Agenda**.
- **`runner.ts`** — `BunRunner` against **Bree**, **Agenda**, and the in-process
  cron timers **croner**, **node-cron**, **node-schedule** and
  **toad-scheduler**.
- **`push.ts`** — jobs claimed by a remote worker and run by a remote
  executor, over each binding, on loopback. No rivals (see
  [Push mode](#push-mode)).

Every library here was checked to run on Bun before it was included; all
thirteen do.

## Setup

```bash
cd packages/jobs/bench
bun install
```

Redis, Postgres, MySQL, MariaDB and MongoDB are needed for the backends that
use them. The repository's provisioning script brings them up; the bench
database is then created once per SQL server:

```bash
bun ../../../scripts/setup-databases.ts --docker
createdb bun_jobs_bench     # or: docker exec <pg> createdb -U bunjobs bun_jobs_bench

# MySQL (container on 3307) and MariaDB (3306), as root
docker exec -e MYSQL_PWD=<root password> bun-jobs-mysql mysql -uroot -e \
  "CREATE DATABASE bun_jobs_bench; GRANT ALL ON bun_jobs_bench.* TO 'bunjobs'@'%'"
docker exec -e MYSQL_PWD=<root password> bun-jobs-mariadb mariadb -uroot -e \
  "CREATE DATABASE bun_jobs_bench; GRANT ALL ON bun_jobs_bench.* TO 'bunjobs'@'%'"
```

The suites use their own databases — Redis database **14** and
**`bun_jobs_bench`** on Postgres, MySQL, MariaDB and MongoDB — so a long
benchmark cannot disturb the test suite, and a test run cannot make a benchmark
look slow. Override with `BUN_JOBS_BENCH_REDIS_URL`,
`BUN_JOBS_BENCH_POSTGRES_URL`, `BUN_JOBS_BENCH_MYSQL_URL`,
`BUN_JOBS_BENCH_MARIADB_URL` and `BUN_JOBS_BENCH_MONGODB_URL`.

Nothing is skipped silently: a backend that does not answer is named at the top
of every run, with the environment variable that would point it elsewhere.

## Run

```bash
bun queue.ts --verify              # prove every contender is correct, then stop
bun queue.ts                       # every scenario, every reachable backend
bun queue.ts -b redis              # just the Redis group
bun queue.ts -s roundtrip --samples 500
bun queue.ts --json > queue.json

bun runner.ts                      # every scenario
bun runner.ts -s exclusive         # three replicas, one cron job
bun runner.ts -c bun-runner-spawn,bree -s cycle

bun push.ts --verify               # every binding runs each job exactly once
bun push.ts -s push-loopback       # one job per invoke, per binding
bun push.ts -s push-batch -b redis --batches 1,25
```

`--help` on any of them lists every option.

### Guarding against regressions

```bash
bun queue.ts --compare             # fails if anything regressed
bun runner.ts --compare
bun queue.ts --save-baseline       # re-record, after a deliberate change
```

`baselines/queue.json` and `baselines/runner.json` record what each scenario
measured and who led it. `--compare` fails when one of our figures falls more
than 35% behind its baseline, or when a rival we led has overtaken us. A
baseline is only meaningful on the machine and Bun version that recorded it,
which the file names.

Each row is one sample, so a burst of load from outside the benchmark can
make one look several times slower. A row that moved is therefore measured
again, that scenario on that backend alone, every contender of it, in fresh
processes, at most twice; the output lists each re-measured row and every
figure. The row fails only when every measurement agrees, each pass judged on
its own (ours against the rival measured beside it). A figure of ours that is
missing because the run failed or answered wrongly is never re-measured away.
`bun test lib/compare.test.ts` tests the decision on fake measurements.

---

## The queue suite

### Contenders

| Backend      | Contenders                                                     |
| ------------ | -------------------------------------------------------------- |
| `redis`      | **@bunnery/jobs**, BullMQ, bee-queue, node-resque, Agenda            |
| `postgres`   | **@bunnery/jobs**, pg-boss, graphile-worker, Agenda                  |
| `mongodb`    | **@bunnery/jobs**, Agenda                                            |
| `mysql`      | **@bunnery/jobs**                                                    |
| `mariadb`    | **@bunnery/jobs**                                                    |
| `sqlite`     | **@bunnery/jobs**                                                    |
| `file`       | **@bunnery/jobs**                                                    |
| `memory`     | **@bunnery/jobs**                                                    |

**Results are only ranked within a backend.** A Redis figure next to a Postgres
figure measures the database, not the library, and a ranking across them would
say nothing useful. The backends only `bun-jobs` supports here are reported for
their own sake, not against anyone.

Agenda 6 splits storage into separate packages, so it appears in three groups
from one codebase.

### Scenarios

| Scenario       | What it measures                                                                            |
| -------------- | ------------------------------------------------------------------------------------------- |
| `enqueue`      | producer only, one job at a time, no consumer running                                       |
| `enqueue-bulk` | producer only, batched through each library's own batch API                                 |
| `throughput`   | drain a pre-seeded backlog: worker start to the last completion recorded                    |
| `roundtrip`    | add one job, wait for its handler to run, repeat — dispatch latency on an *idle* queue      |
| `payload`      | the same drain with padded jobs, isolating serialization                                    |
| `contention`   | the same drain through several independent consumers on one queue, checked for exactly-once |

`roundtrip` is the number that a request-driven workload feels: the queue is
empty, so it is the cost of waking a consumer, not of chewing through a
backlog. `throughput` is the opposite case, and the two rank differently.

### Keeping it fair

Comparing defaults would be comparing documentation. Every contender is
configured the same way where the option exists, and the table footnotes the
cases where it does not.

- **One attempt, no retries, result discarded.** `removeOnComplete` and its
  equivalents are on everywhere, so nobody is charged for history the
  benchmark never reads.
- **One shared poll interval** (`--poll`, default 50ms) for every library that
  polls, rather than each one's own default — those range from 1s to 5s.
  Libraries that wait on the backend instead ignore it, and their rows say so.
- **Each library's own fast path is switched on.** pg-boss ships LISTEN/NOTIFY
  (`useListenNotify`) and burst mode (`burstWhenBatchFull`) *off*; both are
  enabled here. With them off pg-boss round-trips in ~500ms and drains at the
  poll rate; with them on it round-trips in ~3ms. Measuring the defaults would
  have measured the defaults.
- **A batch API is used when there is one.** node-resque and Agenda have none,
  so their `enqueue-bulk` figure is a sequential loop and the row says so.
- **Every drain stops at the same point: the last completion recorded.**
  `throughput`, `payload` and `contention` are timed from the worker starting
  to the moment the library has *recorded* the last job as completed, not to
  the last handler call. Libraries that write completions off the critical
  path (@bunnery/jobs, graphile-worker) otherwise leave those writes outside the
  clock — measured, up to 330ms of them, which inflated our own contention
  figure 2.4×. Each contender is timed to its own completion signal where the
  library fires one after the write lands: @bunnery/jobs' and BullMQ's
  `completed`, bee-queue's `succeeded`, node-resque's `success` (after its
  processed counters are written; Resque removes a job when it claims it), and
  Agenda's `complete` (after its finished state is saved; its
  `removeOnComplete` delete comes after, and is not timed). graphile-worker
  fires its events before the write and pg-boss has no completion event, so
  those two are timed to the first read of the job table, issued once every
  handler has run, that finds none of the run's jobs outstanding — late by at
  most one round trip. `roundtrip` is dispatch latency, so it still stops when
  the handler receives the job.
- **Every contender is proved correct before it is timed.** `--verify` runs
  200 jobs through three competing consumers and requires each to arrive
  exactly once. A scenario that loses or repeats a job reports `FAILED`, never
  a fast time.
- **Each contender runs in its own freshly spawned process.** These libraries
  hold connection pools, poll timers and reconnect loops, and several keep them
  running after `close()`. Measured side by side in one process, whoever ran
  first taxes whoever runs next.

---

## The runner suite

### Contenders, grouped by what they actually guarantee

| Family                | Contenders                                                       |
| --------------------- | ---------------------------------------------------------------- |
| **isolated** — the handler is a file, run in its own process or thread | **BunRunner** (child-process), **BunRunner** (worker-thread), Bree |
| **durable** — the run is coordinated across processes | **BunRunner** (single, child-process, redis), **BunRunner** (single, in-process, redis), **BunRunner** (single, child-process, postgres), Agenda (mongodb), Agenda (redis) |
| **in-process timers** — no isolation, no persistence, no coordination | **BunRunner** (in-process), croner, node-cron, node-schedule, toad-scheduler |

The durable family carries a deliberate pair: `single, spawn` takes a
cluster-wide lock **and** runs the handler in a fresh process, while
`single, in-process` takes the same lock and runs the handler on the caller's
stack. The gap between them is the price of isolation; the gap between
`single, in-process` and the timers is the price of exclusivity. Agenda sits
alongside the second one, which is the like-for-like comparison — it coordinates
across processes but runs an in-process function.

These are **not** grouped by backend, because the backend is barely on the
path: a runner touches it once to take a lock and once to record the result.
What separates the entries is how the handler is executed, and whether anything
outside the process is coordinated at all.

The timers are in the comparison as the floor. Whatever they cost is what a run
costs when nothing is isolated and nothing is durable — which is exactly what
the isolated and durable families are paying for.

### Scenarios

| Scenario    | What it measures                                                        |
| ----------- | ----------------------------------------------------------------------- |
| `dispatch`  | ask for a run, wait until the handler is executing — start-up cost      |
| `cycle`     | ask for a run, wait until it has finished — the whole round trip        |
| `drift`     | arm a one-second cron, measure how far each fire lands from the second  |
| `exclusive` | several replicas, one cron job: does it run once, or once per replica?  |

`exclusive` is the one that is not about speed. Three instances of the same
job are armed on the same one-second schedule, and the table reports runs per
occurrence: **1.00 means exactly once**, and a figure equal to the replica
count means every replica ran it. It is the question anyone deploying more than
one copy of a service has to answer, and it splits the field cleanly.

Every contender runs the same trivial handler — report that it started, return
— so the figures are the runner's own cost rather than the work's.

`drift` timestamps the moment the *scheduler decides to fire*, not the moment
user code lands, so a contender that runs its handler in a worker is not
charged twice for the start-up that `dispatch` already measures.

In `single` mode the cluster-wide lock is released *after* the run reports
finished, so a trigger issued the instant the previous run completes is
legitimately refused and retried. That wait lands in the `cycle` throughput
figure but not in the latency sample, which is right both ways: an exclusive
run cannot start until the last one has let go, but the run itself did not
take any longer.

---

## Push mode

`push.ts` measures a remote worker (`jobs.remoteWorker()`) draining a backlog
through a remote executor (`createRemoteExecutor()`), both on this machine.
The executor runs in a process of its own, so each side has a core, as it
would in a deployment. Everything is on loopback, so what is measured is the
protocol between the two (the signing, the JSON, each binding's framing), not
a network. Push mode gives up throughput against an in-process worker for
the ability to run the work anywhere; these figures say how much of that is
the protocol itself, before any network is added.

### Scenarios

| Scenario           | What it measures                                                                    | Backends       |
| ------------------ | ----------------------------------------------------------------------------------- | -------------- |
| `push-loopback`    | one job per invoke, per binding: `http`, `http-stream`, `sse`, `ws`, `tcp`           | memory, redis  |
| `push-batch`       | the same at each `--batches` size (1, 5, 25 and 100 by default): where batching stops paying | memory, redis  |
| `push-workerd`     | the same against the Cloudflare adapter in a real workerd, run by miniflare         | memory         |
| `gateway-loopback` | the same with the worker listening and the executor dialling in (`ws-reverse`)      | memory, redis  |
| `target-local`     | the same drain kept on this machine: `in-process`, `worker-thread`, `child-process` | memory, redis  |

Every scenario is a drain timed as `throughput` is in the queue suite: from
the worker starting to the last completion it recorded, at `--concurrency`
attempts in flight (16 by default). The worker's handshake with the executor
is inside the clock, once per run. The canary and the readiness checks are
off, so no request of their own lands in the drain.

`push-batch` runs only on `http` and `http-stream`: a batch shares one signed
request, and the session bindings carry each attempt in a frame of its own.

`target-local` is the frame the push figures are read against: a
`BunQueueWorker` running the same job from a processor file, with its
`target` set to each local kind. A `worker-thread` or `child-process` target
starts a fresh `Worker` or process for every attempt, so those figures are
dominated by that start, as the push figures are by the round trip.

`push-workerd` takes miniflare from `packages/jobs/e2e/workerd`, where it is
pinned for the Cloudflare adapter's smoke test: run
`bun install --frozen-lockfile` there first. A binding, the adapter or
miniflare that this checkout does not have is reported as skipped with the
reason, never dropped.

### Correctness

Every job is checked on both sides: the worker must record it completed
exactly once, with the result that belongs to it (the executor hands back the
job's sequence number), and the executor must have run it exactly once (it
counts its runs and reports them when it stops). In workerd only the worker's
side is checked. In `target-local` each result also says where it ran
(`BUN_JOBS_MODE`), and an attempt that ran anywhere but the target asked for
fails the run. `--verify` drains 50 jobs through every contender and checks
exactly that, timing nothing.

### Why there is no rival

The honest comparison for push mode is Inngest and Trigger.dev, and both are
hosted services. A benchmark against somebody's cloud measures their network,
not their code, and cannot be re-run offline, so neither is here.

**`bullmq-proxy` is the one fair local comparator**: it is also written for
Bun (`Bun.serve`), it also runs a real worker that pushes each job to an HTTP
endpoint, and it runs offline in a container. It is not wired in, since it is
distributed as a container image rather than a package. Two caveats for
whoever adds it:

- its endpoint timeout **defaults to 3,000 ms**, and must be raised, or it
  fails every job that takes longer than one request;
- it has had no feature release since February 2025, so it measures a frozen
  prototype: a fair reference point, not a moving target to chase.

So each push figure is guarded only against its own baseline, the weaker of
the two checks: it catches a factor-level regression (a lost keep-alive, a
signature computed twice, a batch gone serial), not a few percent.

---

## Caveats

- The load generator and every backend share one machine. Absolute numbers are
  environment-specific; the ranking within a group is the point.
- `contention` runs its consumers as separate client instances in one process,
  not as separate processes. That exercises claim atomicity, which is what it
  is for, but it is not a distributed-systems test. The package's own
  `queue-crossprocess.test.ts` covers real separate processes.
- `bun-jobs (memory)` shares one driver between producer and consumer, because
  the memory driver keeps jobs in the instance and there is no other way for
  them to see the same queue. It is in the table for scale, not for comparison.
- Worker maintenance (stalled-job recovery, delayed promotion) stays **on** for
  `bun-jobs`, as it is by default. Turning it off would flatter the figure.
- A drain is timed from the worker starting to the **last completion
  recorded** (see *Keeping it fair*), taken from the completion event itself,
  not from the poll that noticed it. On the in-process backends the whole
  drain is a few milliseconds and a poll interval would be a tenth of the
  figure.
- Agenda's `processEvery` must be given as a **number**. A string goes through
  `human-interval`, which returns `NaN` for `"50 ms"` — Agenda then silently
  falls back to its 5-second default, and every Agenda figure becomes that
  default. (`"50 milliseconds"` is worse: it parses as 50000.)
