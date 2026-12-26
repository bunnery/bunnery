# Guide inventory: @bunnery/jobs

Evidence for [`guides-extended.md`](../../guides-extended.md). A research
agent read each package's README, its `package.json` exports, its folder in
`examples/` and the site's pages for the package, on develop at `171ba7944`
(2026-12-26), and wrote what follows. Nothing in the repository was changed.

**How to read it.** This is the page specification a writer starts from:
for each proposed page, its address, title, description, use case, files,
whether its "You should see" can be checked, the example it builds on, its
size and its search value. Lengths were counted by script. Where the plan
decides otherwise, the plan wins: the pages it drops as overlaps
(§3.2), the menu groups (§3.3), the order (§5) and any title it changes.
Re-count a title or description after editing it.

---

---

## 1. What the package does

From `packages/jobs/README.md` (9,942 lines) and `package.json`.

**Background work for Bun, built on @bunnery/common and @bunnery/sql:**

- **Queue** (`BunQueue`, `BunQueueWorker`): many small jobs across processes and services. It has:
  - priorities, delays and `runAt`;
  - retries with six backoff kinds, plus custom strategies (`defineBackoff`);
  - per-attempt timeouts, and stalled-job recovery;
  - repeatable jobs (cron with seconds, intervals, words), and debounce and throttle;
  - rate and concurrency limits across the whole cluster, per queue and per job name;
  - dead letters, flows (parents wait on children across queues), job logs, retention, and events.
- **Runner** (`BunRunner`): one JS/TS file run on a schedule or on demand. It runs in a child process, a `Worker` or in-process. It has a single-run lock across the cluster, a queue of triggers, kills (close, then SIGTERM, then SIGKILL), run logs with redaction, a history, and remote config overrides.
- **`BunJobs`**: the per-service context. It sets the namespace and driver once, and holds:
  - a registry of named jobs (`define`, `now`, `run().in()`, `schedule().every()`, `process().on()`);
  - Agenda-shaped drafts (`create().unique().schedule().save()`), and dates in words through chrono-node;
  - typed job maps and Standard Schema validation;
  - `workers.controller()`, `runners`, summoning, and `JobsNotifier`.
- **Drivers**: memory, file, SQL (SQLite, Postgres, MySQL, MariaDB through `Bun.sql`), Redis and MongoDB. They come with schema sync, HA guidance, and analytics in time buckets.
- **Where attempts run** (`target`): `in-process`, `worker-thread`, `child-process` (with hardening: env allowlist, cgroups), `container` (Docker or Podman per attempt), `endpoint` (a `RemoteWorker` to a remote executor over `http`, `http-stream`, or a provider's session), and custom.
- **Summoning compute**: `SummonController`, `defineSummoner`, `runSummoned`, summon groups, shared budgets, shared units, `localCompute`, compute-provider plugins, and a conformance kit.
- **Management API** (`createJobsApi`): REST, a live-events WebSocket, OpenAPI 3.1 and AsyncAPI 3.0, `authorize`, modes and pruning, opt-in write actions, analytics routes, a depth endpoint (with Prometheus exposition), optional encryption of the socket, and the `connectJobsLive()` client.

**Subpath exports**, from `package.json`:

| Export | What it is for |
|---|---|
| `.` | Everything: queues, workers, the runner, `BunJobs`, drivers, summoning, analytics, `createJobsApi`, `remoteExecutorTarget`, `defineProcessors`, errors and helpers. |
| `./api/contract` | The management API's wire contract (constants, request, response and frame types) and `connectJobsLive()`. Safe in a browser. |
| `./summon` | Summoning on its own: `SummonController`, `defineSummoner`, `summonedFromArgs`, `runSummoned`. |
| `./provider` | The compute-provider plugin API: `defineComputeProvider`, `ProviderError`, `localCompute`, `exchangeTransport`. |
| `./provider/testing` | The provider conformance kit: `fakePlatform`, `runProviderConformance`, `assertConformance`. |
| `./providers/https` | `httpsExecute({ url, headers })`, an execute facet that carries a remote worker's requests over HTTPS with the platform's own headers. |
| `./remote` | The remote-worker protocol and `createRemoteExecutor()`, a fetch handler. Safe in a browser, Deno or a V8 isolate. |
| `./remote/serve` | `serveHttp(executor, options)`: serves an executor on `Bun.serve` with `/healthz` and `/readyz`, and TLS. Bun only. |
| `./container-entry` | What a `container` target's image runs. Never imported by hand. |
| `./lib`, `./lib/api`, `./lib/api/contract`, `./lib/drivers`, `./lib/provider`, `./lib/provider/testing`, `./lib/queue`, `./lib/remote`, `./lib/remote/serve`, `./lib/runner`, `./lib/summon`, `./lib/*` | Deep imports of one subsystem or module. Discouraged; the README says to prefer the entries above. |

**Two documentation bugs I found:**

- The README's "Entry points" table (lines 185–196) does not list `./providers/https` or `./remote/serve`, though both are exported and used later in the README (lines 3915 and 5347).
- `typescript` is an optional peer (`^5.9.3 || ^6 || ^7`) that the README's peer table does not mention.

Per the standing rule these go to the bugs agent, or are fixed in scope.

**Which worker-runtimes features are on this tree.** `docs/plans/worker-runtimes/README.md` "Status (2026-12-25)" is **stale against this tree**. It says there is no `RemoteWorker`, no `"endpoint"` target and no `./providers/*` key, but all three exist now: `lib/queue/RemoteWorker.ts`, `"endpoint"` in `lib/shared/workers.ts:267`, and `./providers/https`.

**Merged on this tree** (README-documented, with examples):

- `RemoteWorker` over `http` and `http-stream`;
- the session binding, through a provider facet with `shape: "session"` and `executor.acceptSession()` on a WebSocket;
- health (canary, readiness) and drain;
- `httpsExecute` and `exchangeTransport`;
- `serveHttp`;
- mTLS and forwarded client certificates;
- secret rotation;
- `remoteExecutorTarget` (container per job, plus `"child-process"` and `"worker-thread"` with no engine);
- `RemoteRunner`;
- container targets (pool, network) and `defineProcessors`;
- summoning, `localCompute`, summon groups and shared units, and provider plugins with their kit.

**Not on this tree; mark these pages "after the feature lands":**

- language executors (no Python, Kotlin or other executor, and no `conformRemoteExecutor` kit);
- the WebSocket gateway, and reverse (dial-in) WebSocket and TCP (`tcpListen`, `dialTcp`);
- the SSE session mode and UDP;
- HTTP/2;
- first-party AWS, Fly, Google, Azure, Render and SSH summoners (only `localCompute` ships), and the worker pool;
- the kit's last exports.

OpenTelemetry has a plan (`docs/plans/opentelemetry/`, "plan only, nothing implemented") but is not in the batch 5 list either. Mark it "after the feature lands, not scheduled".

---

## 2. Existing jobs pages (guides, not reference)

| Address | Use case it covers | Flags |
|---|---|---|
| `/jobs/` (index) | What the package is; when to use a queue | Description **115**, below 140 |
| `/jobs/quick-start/` | Add a job in one program, run it in another (file driver) | Description **122**, below 140 |
| `/jobs/queues/` | Add a job now, later or with priority | Description **134**, below 140. Title "Add jobs to a queue in Bun" is fine but generic; consider "Create a job queue in Bun" |
| `/jobs/workers/` | A worker, concurrency, same store, stopping on SIGTERM, a dead worker | Description **136**, below 140. **Several use cases**: graceful shutdown and crash recovery deserve their own how-tos (below); keep a summary here |
| `/jobs/schedules/` | Repeating jobs by `every`, cron, `tz`, changing or stopping a series | Description **137**, below 140 |
| `/jobs/retries/` | Retry and backoff, unrecoverable errors, hung attempts, dead jobs and redrive | **Several use cases**: split the dead-letter queue and redrive into `how-to/dead-letter-queue` |
| `/jobs/flows/` | Parent waits for children, results, child failure | Description **130**, below 140 |
| `/jobs/runner/` | A script on a timetable in its own process; mentions `remoteRunner` in one sentence | OK |
| `/jobs/storage/` | Choosing a driver, SQLite demo, config shape, schema sync after an upgrade | **Several use cases**: per-driver pages and a schema-sync page (below). Title lacks "Bun": suggest "Store a Bun job queue in Redis, Postgres or SQLite" (49) |
| `/jobs/events/` | Events in-process, the notifier, events from another program | OK |
| `/jobs/management/` | The admin API, `authorize`, `readOnly`, what it serves, a UI pointer | Borderline: API docs serving and typed clients could move to their own pages |
| `/jobs/scaling/` | Concurrency, more programs, `getDemand`, queue limits, a pointer to autoscalers | **Several use cases**: its "Limits every worker keeps" overlaps `how-to/limit-calls-to-an-api`; its autoscaler paragraph only links the README. The KEDA, ACA, Cloud Run and GKE pages below replace that link |
| `/jobs/mistakes/` | Errors and common mistakes | OK |
| `/jobs/how-to/stop-duplicate-jobs/` | jobId, debounce, throttle | **Three use cases**: keep it as the jobId page (or the overview) and add `how-to/debounce-jobs` and `how-to/throttle-jobs`, each a common search |
| `/jobs/how-to/run-a-task-every-night/` | Nightly cron clean-up with tz and retries | Overlaps `schedules` and `run-one-schedule-on-several-servers`, but is a distinct searched task; OK |
| `/jobs/how-to/limit-calls-to-an-api/` | Rate limit across workers | OK |
| `/jobs/how-to/run-one-schedule-on-several-servers/` | Runner single-run lock across three servers | OK |
| `/jobs/how-to/watch-live-events/` | `connectJobsLive` watching, loop, resume, refusals, encryption | **L (323 lines), several use cases**: split "Encrypt the events" into `how-to/encrypt-live-job-events` |

The other existing descriptions are in range: events 148, limit-calls 141, run-a-task 146, run-one-schedule 150, stop-dup 141, watch 149, management 156, mistakes 141, retries 147, runner 141, scaling 145, storage 148.

**Jobs pages in other sections** (link to these, do not duplicate them):

- `/nest/jobs/` "Background jobs in NestJS on Bun";
- `/ui/quick-start/` "Add a jobs dashboard to your Bun app";
- `/auth/how-to/admin-only-jobs/`;
- `/encryption/how-to/encrypt-the-consoles/`.

---

## 3. Runnable examples that no site page covers

Folder by folder in `examples/jobs/`. "Partly" means a page touches it in a sentence.

**01-quick-start**
- `index.ts`: the `BunJobs` registry quick start (define, now, in words, logs). The site's quick start uses `BunQueue` only. **No registry page.**

**02-queues**
- `job-lifecycle.ts`: `updateData`, `setPriority`, `reschedule`, `promote`, progress, logs, retrying a dead job, `remove`. **None.**
- `bulk-and-management.ts`: `addBulk`, `count`, `list`, `update`, cluster-wide `pause`/`resume`, `drain`, `clean`. **None.**
- `searching-and-paging.ts`: `list` by name or search, `page` with total, `getJobs`. **None.**
- `workers-and-throughput.ts`: `listWorkers`, `getThroughput`, `getQueueSummaries` as a dashboard. **None.**
- `isolated-processors.ts` (plus `processors/thumbnail.ts`, `runaway.ts`): a processor file on each target, and a runaway stopped by timeout. **None.** The runner page covers only the runner's modes.
- `summon-controller.ts`, `summoned-worker.ts`, `summoned-unit.ts`, `summon-groups.ts`, `summon-failures.ts`, `summon-group-budget.ts`, `summon-shared-unit.ts`, `summon-shared-unit-coverage.ts`: summoning. **None.** `scaling` links the README.
- `local-compute.ts`: summon child processes on this host. **None.**
- `custom-provider.ts`: write a compute provider with `defineComputeProvider` against a fake platform. **None.**
- (`demand.ts` is covered by `scaling`; `events.ts` by `events`.)

**03-job-registry**
- None of these are covered by any page:
  - `define-and-run.ts`;
  - `builder-with-options.ts`, which stores schedules as data;
  - `per-name-concurrency.ts`;
  - `jobs-create.ts` (drafts) and `process-every.ts`;
  - `send-to-another-queue.ts` (`toQueue`);
  - `processor-file.ts` (`defineProcessors`);
  - `typed-registry.ts` and `typed-registry-verbs.ts`;
  - `validating-job-data.ts` and `validating-flows.ts`.

**04-scheduling**
- `human-schedules.ts`: dates in words through chrono-node ("tomorrow at 9am"). **Partly**: `schedules` covers durations and "every monday at 9am", not chrono dates.
- `custom-date-parser.ts`: "payday", "month end". **None.**
- `cron-helpers.ts`: `validateCron`, `parseCron`, `nextCronDate`, `normalizeSchedule`, `nextFireDate`. **Partly**: `schedules` shows `nextCronDate`.

**05-flow-control**
- `debounce.ts`, `throttle.ts`: in one section each of `stop-duplicate-jobs`. Separate pages recommended.
- `rate-and-concurrency-limits.ts`: the per-name cap is uncovered (rate is covered).

**06-failures**
- `retries-and-backoff.ts`: a custom `defineBackoff` honouring Retry-After. **None** (`defineBackoff` appears on no page).
- `dead-letter-queue.ts`: **partly** (`retries`).
- `timeouts-and-cancellation.ts`: a SIGKILLed consumer recovered as stalled. **Partly** ("If a worker dies" in `workers`, with no runnable demo).

**07-runner**
- `manual-trigger.ts`: the `trigger()` outcomes started, queued and skipped, `single` against `parallel`, `force`. **Partly.**
- `messages-progress-kill.ts`: progress, logs and messages across processes, `kill`, timeouts. **None.**
- `runner-enqueues-jobs.ts`: a runner fanning out queue jobs with `jobsFromContext`. **None.**
- `manager.ts`: `jobs.runners`, `startAll`, `info`, `remove`. **None.**
- `controller.ts`: pause, reschedule and trigger a runner another process owns. **None.**
- `thread-deadline.ts`: **None** (an edge case; fold it into the stuck-script page).
- `remote-runner.ts`: **None** beyond one sentence.

**08-drivers**
- `postgres-and-mysql.ts`, `postgres-schema.ts`, `redis.ts`, `mongodb.ts`: per-driver detail. **None.**
- `cross-process/main.ts`: two producers and three consumers, exactly-once. **Partly** (the quick start uses two programs).

**09-integrations**
- `http-api.ts`: the 202 Accepted plus status-URL pattern. **None.**
- `logging.ts`: pino, winston, a sink. **None.**
- `graceful-shutdown.ts`: **partly** (`workers`).
- `namespaces.ts`: **None** as a use case.
- All remote examples are uncovered:
  - `remote-worker.ts` and `remote-worker-https.ts`;
  - `remote-worker-provider.ts`, `remote-worker-session.ts` and `remote-streaming.ts`;
  - `remote-health.ts`, `remote-executor-drain.ts` and `remote-serve.ts`;
  - `remote-worker-edges.ts` (secret rotation), `remote-worker-transport.ts` and `remote-worker-status.ts`;
  - `remote-executor-mtls.ts`, `remote-executor-behind-proxy.ts` and `remote-executor-container.ts`.
- (`live-dashboard.ts` is covered by `events`.)

**10-options** (assertion tours, mostly reference, but several carry a use case)
- `job-defaults.ts`: change job defaults live, `applyJobDefaults`. **None.**
- `cross-process-control.ts`: `WorkerController`. **None.**
- `run-logs-and-clears.ts`: run logs, redaction, clearing history. **None.**
- `analytics-and-attribution.ts`: metrics, `processedBy`, `countAdded`. **None.**
- `container-target.ts`, `container-pool.ts`, `container-network.ts`: container per attempt. **None.**
- `worker-targets.ts` and `remote-executor-target.ts`: **None.**
- `job-methods.ts`: `job.fail()` from inside and outside. **None.**
- `ids-and-keys.ts`, `job-copies.ts`, `utilities.ts`: reference material; no page needed.
- (`notifier.ts`, `live-client-options.ts` and `jobs-api-socket-options.ts` are partly covered by `events` and `watch-live-events`; `errors.ts` by `mistakes`; the rest are reference.)

**11-management-api**
- `add-flow.ts`: add a flow over HTTP. **None.**
- `typed-client.ts`: a client on `./api/contract`. **None.**
- `openapi-and-docs.ts`: **partly** (`management`).
- `demand-for-a-scaler.ts` and `scaler-recipes.ts`: KEDA, ACA, Cloud Run, GKE, Prometheus. **None.**
- `summon-routes.ts`, `provider-routes.ts`: summoning over HTTP. **None.**
- `live-events-delivery.ts`: broad channels hiding denied queues. **Partly.**
- (`mounting-and-auth.ts`, `live-events.ts`, `live-client*.ts` and `encrypted-socket*.ts` are covered by `management` and `watch-live-events`.)

---

## 4. Use cases the README documents that no page covers

Read section by section. Each line is a reader goal.

**Adding and changing jobs**
- Run a job once at a set time or after a delay, in words; move it, promote it, cancel it (`runAt`, `delay`, `reschedule`, `promote`, `remove`).
- Add thousands of jobs in one call (`addBulk`); idempotent imports with `jobId`.
- Edit a waiting job's data or priority (`update`, `updateData`, `setPriority`, `onlyIn`).
- Choose what a job id may be: 191 characters, tenant ids with `/`. This is reference; mention it in the bulk and HTTP pages.
- Change retry and retention defaults for a running queue without a deploy, and rewrite the backlog (`setJobDefaults`, `applyJobDefaults`, and the API routes).
- Keep or remove finished jobs (`removeOnComplete`, `removeOnFail`, `clean`, `drain`). Partly on `queues`.

**Workers**
- Shut down cleanly on SIGTERM, escalate on a second signal, and fit a platform's grace.
- Recover jobs from a crashed worker (`lockDuration`, `stalledInterval`, `maxStalledCount`).
- Cancel a running job (`ctx.signal`, `timeout`, `job.fail()` from outside).
- Report progress and logs from a long job; clear a job's log.
- Pause a queue everywhere, against pausing one worker; park a worker (`stop`/`start`).
- Control or reconfigure workers in other processes (`WorkerController`, `setConfig`, stop persistence).
- Limit concurrency per job name across the cluster.
- Run a fleet where only a few workers do housekeeping (`maintenance: false`).
- See who ran a job (`processedBy`, worker filters).

**Registry**
- Define named jobs once and add them anywhere; one worker for every name.
- Type every job name and payload at compile time.
- Validate data and results with zod, valibot, arktype or yup, flows included.
- Store schedules as data (`withOptions`).
- Agenda-style drafts (`create().save()`).
- Send a job to another queue (`toQueue`).
- One processor file for many names (`defineProcessors`).
- Tune polling (`processEvery`).
- Dates in words with chrono-node, or your own `dateParser`.

**Schedules**
- Per-user schedules with their own `tz` and custom repeat keys.
- Disable and enable a series (`disableRepeatable`), update its payload (`updateRepeatable`). Partly on `schedules`.
- Validate cron input from users and list the next runs.

**Failures**
- A dead-letter queue and its consumer; redrive by error pattern (`retryAll("dead", { reason })`).
- Custom backoff from an API's Retry-After; stop retrying on a quota error.

**Flows**
- Multi-level pipelines across queues; `ignoreFailure`; validated flows; flows over HTTP.

**Runner**
- Trigger on demand and read the outcome; `single`, `parallel` and `force`.
- Run logs with secret redaction; follow them live; clear history.
- Time out and kill a stuck run; the kill ladder.
- Fan out a nightly script into queue jobs (`jobsFromContext`).
- Control a runner from another process (`controller(id)`); change its configuration remotely (`updateConfig`).
- Run each run on a remote executor (`RemoteRunner`).
- Upgrade from the `"spawn"` and `"worker"` spellings, and the trap that a `child-process` run no longer inherits `process.env`.

**Where attempts run**
- Move CPU-heavy handlers to `worker-thread` or `child-process`.
- Harden a child: env allowlist and cgroups v2 via `systemd-run --user --scope`.
- Run each attempt in a fresh Docker or Podman container: no network, no secrets, pool, network options, rootless.
- A custom target (a warm pool, gRPC).

**Remote executors**
- Send attempts to an executor on another server or a serverless function, or a Deno or V8 isolate (`createRemoteExecutor`, `jobs.remoteWorker`).
- Serve it with `serveHttp`, with health and ready probes and TLS.
- Stream progress (`http-stream`) through buffering proxies.
- One WebSocket session for many attempts.
- Health, the canary, drain before a deploy.
- Rotate the signing secret in three steps.
- Reach it through an API gateway (`httpsExecute`, `headers`).
- Mutual TLS, directly or behind a TLS-ending platform (`forwardedClientCertificate`).
- Each remote job in its own container (`remoteExecutorTarget`).
- Size limits, and status queries for a lost answer (`RemoteMessageTooLargeError`, `acceptTimeoutMs`).

**Summoning**
- Start a worker when a queue has work and none is running; exit when idle (`runSummoned`, exit-on-idle, until-stopped, in-invocation).
- Where the summoner runs: one long-lived process, producers, or a scheduled check (EventBridge, Cloud Scheduler, cron).
- Lambda inside one invocation (`mode: "in-invocation"`, `deadline`).
- Shutdown budgets per platform: Railway, Fly, Cloud Run, Heroku, Kubernetes, ECS, Render, Spot, Cloudflare Containers, Lambda, systemd.
- Summon groups and one budget across queues; one unit for several queues.
- Provider errors and the breaker; `onSummonFailed`.
- Write and test a compute provider (the template, the kit).
- `localCompute` on the same host.
- Summon over the management API.

**Autoscaling without summoning**
- KEDA ScaledJob (one per burst) and ScaledObject (replicas on `outstanding`).
- KEDA on the Prometheus exposition.
- Azure Container Apps event jobs.
- Cloud Run worker pools with CREMA.
- A GKE HPA on an external metric.
- A read-only scaler API with its own token; what a poll costs.

**Drivers**
- Redis: blocking waits, pushed events, no Sentinel, managed failover endpoints.
- Postgres: `LISTEN`/`NOTIFY`, a `schema` option, PgBouncer and RDS Proxy (`notify: false`), Patroni.
- MySQL and MariaDB: connection fields, `allowPublicKeyRetrieval`, the 191-character limits, group replication.
- MongoDB: `bun add mongodb`, replica set with `w: "majority"`, index sync, the open-file limit (Docker and systemd snippets in the README).
- SQLite and file on one host; table prefix; no HA on NFS.
- Schema sync after an upgrade: `dryRun`, safe changes, `alterColumns`; SQLite index builds block writers.
- Minimum database versions.

**Observability and operation**
- Structured logging into pino, bunyan, winston, consola, log4js, tslog, Nest or console.
- Analytics: the `metrics` option, what is counted, per-driver caveats (the file driver keeps minutes only).
- A queue dashboard from the read APIs; search and paging with keyset `walk`.
- Prometheus exposition of demand (`format=prometheus`).
- A health check from `getDemand()` ("needs a worker").
- Errors with a stable `code`, safe `context`, and branching on codes. Partly on `mistakes`.

**Management API**
- Show each caller only the queues they may read (`listQueues: "authorized"`).
- Opt-in write actions (`jobs.add`, flows, `queues.defaults`, `queues.applyDefaults`, `queues.summon`, providers).
- `validateResponses` in tests.
- Serve OpenAPI and AsyncAPI beside your own docs (`docsRouter`).
- Write a client from `/meta`, or a typed `@bunnery/client` (`bun-client generate`).
- Encrypted live events; live events beside NestJS gateways.
- Pagination, filters, `include`; the security checklist; limits.

**Integrations where jobs is the main package**
- jobs and **common**: a 202 Accepted API (`http-api.ts`), mounting the API on `BunHttpAdapter` or raw `Bun.serve`, `docsRouter`, and mTLS for executors through `@bunnery/common/mtls`.
- jobs and **ui**: dashboard (exists), embedding (`./jobs/embed` `<JobsConsole>`, `./jobs/mount`). Those are ui-section pages.
- jobs and **auth**: exists.
- jobs and **encryption**: encrypted live events; the consoles page exists.
- jobs and **client**: a typed management client.
- jobs and **nest**: `/nest/jobs/` exists. `./jobs/testing` and `./jobs/terminus` (health) have no page; these are nest-section pages.
- jobs and **security**: deliver security alerts reliably through a jobs queue (`jobsDeliveryQueue`), and run `analyticsMaintenance` from a jobs schedule. These are security-section pages.
- jobs and **cache**: no integration documented.

**Migration and comparisons**
- The bench (`packages/jobs/bench`) compares BullMQ, bee-queue, node-resque, Agenda (Redis, Postgres, Mongo), pg-boss, graphile-worker, Bree, croner, node-cron, node-schedule and toad-scheduler. Results are ranked within a backend; the baselines are in `bench/baselines/{queue,runner}.json`.
- The README makes **one compatibility claim**: drafts are "Agenda's shape", with three differences listed (lines 1983, 2029). It makes **no** BullMQ or other compatibility claim. So migration pages must be side-by-side mappings written from both libraries' docs, not "drop-in". This needs care, and probably a short README note, so the README, site and skill stay in step.

**Gaps the README itself has** (pages that need new README text or a cited external source):
- Docker's default grace: 10 s appears only in `graceful-shutdown.ts`'s comment, not in the shutdown table.
- A systemd unit file: there is only a table row and `systemd-run` for cgroups.
- A Kubernetes readiness probe.
- Testing your own jobs in `bun:test`: there is no section; @bunnery/nest has `./jobs/testing`.
- BullMQ, pg-boss, bee-queue and node-resque mappings.

---

## 5. Proposed new pages

Each table's heading is the menu group. All addresses are under `/jobs/` and none clashes with an existing one.

Column notes:
- **Ck** = a checked "You should see" block. It can be yes only when the page runs on memory, file or `sqlite://` with only Bun and the network, so `bun add zod`, `chrono-node` or `pino` is fine. Bun.serve on loopback is fine.
- **Size**: S ≤ 80 lines, M 80–180, L > 180.
- **Search**: H, M or L.
- **Lands** is "now" unless marked **after the feature lands**.
- Description lengths are in brackets.

### Group: One idea at a time (new idea pages)

| Address | Title (chars) | Meta description (chars) | Use case | Files in `examples/docs/jobs/<page>/` | Ck | Builds on | Size | Search |
|---|---|---|---|---|---|---|---|---|
| `registry` | Define named background jobs with BunJobs (41) | Name each kind of job and its handler once with BunJobs, then add it now, in five minutes or every day from anywhere in your Bun app. One file, no database. (156) | The registry: define, now, run().in(), schedule().every(), start(), close() | `jobs.ts`, `add.ts` | yes, memory | `01-quick-start/index.ts`, `03-job-registry/define-and-run.ts` | M | M |
| `typed-jobs` | Type-safe background jobs in TypeScript and Bun (47) | Declare your job names and payloads once as a TypeScript map, so @bunnery/jobs refuses a wrong name or a missing field when you compile, not when the job runs. (159) | `new BunJobs<Jobs>()`; `@ts-expect-error` lines show the refusals | `jobs.ts`, `add.ts` | yes (the run output; the type errors shown as checked `@ts-expect-error`) | `03-job-registry/typed-registry.ts`, `typed-registry-verbs.ts` | M | M |
| `where-jobs-run` | Run jobs in a worker thread or child process (44) | Keep slow or risky @bunnery/jobs handlers off your Bun app's main thread: run each attempt in a Worker or a child process, and stop one that runs too long. (155) | `target` in-process, worker-thread, child-process; processor files; timeout kills a runaway; what a child may call | `worker.ts`, `resize.ts`, `runaway.ts` | yes, memory | `02-queues/isolated-processors.ts`, `10-options/worker-targets.ts` | M | M |
| `remote-workers` | Run Bun queue jobs on another server over HTTP (46) | Send each @bunnery/jobs attempt to an executor on another machine or a serverless function, signed both ways, while the queue and retries stay with your app. (157) | `createRemoteExecutor` and `serveHttp` on one side, `jobs.remoteWorker` on the other; HandlerNotFound; retries | `executor.ts`, `worker.ts` | yes, loopback `http:` and memory | `09-integrations/remote-worker.ts`, `remote-serve.ts` | M | M |
| `summoning` | Start job workers on demand in Bun (34) | Start a @bunnery/jobs worker only when a queue has work and none is running, let it exit once the queue is empty, and pay for compute only while jobs run. (154) | `SummonController`, `defineSummoner`, `runSummoned`, budgets, where the summoner runs | `app.ts`, `worker.ts` | yes, `sqlite://`, the summoner spawns `bun worker.ts` | `02-queues/summon-controller.ts`, `summoned-worker.ts` | L | M |
| `namespaces` | Share one job database between Bun services (43) | Let several Bun services use one Redis or Postgres for their jobs without seeing each other's queues, by giving each @bunnery/jobs service its own namespace. (157) | Namespaces, the same queue names and ids isolated, `service` keys | `billing.ts`, `shop.ts` | yes, `sqlite://` | `09-integrations/namespaces.ts` | S | L |
| `analytics` | Job queue metrics and throughput in Bun (39) | Count completed jobs, failed attempts, durations and worker busyness per second and per minute with @bunnery/jobs, and read them back as series for a chart. (156) | The `metrics` option, what is counted ("failed attempts" against the failed state), the analytics routes | `server.ts`, `read.ts` | yes, memory and loopback API (print counts, not times) | `10-options/analytics-and-attribution.ts` | M | M |
| `compare` | BullMQ, pg-boss and Agenda alternative for Bun (46) | How @bunnery/jobs compares with BullMQ, pg-boss, Agenda, graphile-worker and Bree on Bun: the stores each one uses, what each guarantees, and measured speed. (157) | A feature and guarantee table per store, and figures from the recorded baselines (say the machine and Bun version) | none (tables only) | no (no command) | `packages/jobs/bench/README.md`, `baselines/*.json` | M | **H** |

### Group: How to: add and run jobs

| Address | Title (chars) | Meta description (chars) | Use case | Files | Ck | Builds on | Size | Search |
|---|---|---|---|---|---|---|---|---|
| `how-to/delay-a-job` | Run a job later, at a set time, in Bun (38) | Send a reminder 24 hours from now or at 9:00 next Monday with @bunnery/jobs, then move it, run it at once or cancel it when the visitor acts first. (147) | `delay`, `runAt`, words, `reschedule`, `promote`, `remove`. Partly overlaps `queues`: keep that page to one example | `reminder.ts` | yes, memory | `02-queues/job-lifecycle.ts` | S | **H** |
| `how-to/add-many-jobs-at-once` | Add many jobs at once with addBulk in Bun (41) | Queue thousands of @bunnery/jobs jobs in one call with addBulk, check what was added, and keep a retried import from adding the same rows twice. (144) | `addBulk`, `wasAdded`, `jobId` from the row | `import.ts` | yes, `sqlite://` (run twice) | `02-queues/bulk-and-management.ts` | S | M |
| `how-to/accept-work-over-http` | Return 202 Accepted and do the work in a job (44) | Answer an HTTP request at once with 202 Accepted and a status URL, run the slow part in a @bunnery/jobs worker, and let the caller ask how it went by job id. (157) | The 202 plus status-URL API with @bunnery/common | `server.ts`, `try.ts` | yes, port 3000 | `09-integrations/http-api.ts` | M | **H** |
| `how-to/send-emails-in-the-background` | Send emails in the background from a Bun app (44) | Queue welcome and password-reset emails with @bunnery/jobs so a page never waits on the mail server, retried when it is busy, dropped when the address is bad. (158) | Email job with attempts and backoff, `UnrecoverableJobError`, rate limit; a fake mailer | `mailer.ts`, `worker.ts`, `signup.ts` | yes, file driver | `examples/docs/jobs/quick-start`, `06-failures/*` | M | **H** |
| `how-to/report-job-progress` | Show progress of a long-running job in Bun (42) | Report a percentage and log lines from a long @bunnery/jobs job, read them from another program while it runs, and keep the log after the job has finished. (155) | `updateProgress`, `ctx.log`, `getJobLogs`, the `progress` event, `clearJobLogs` | `worker.ts`, `watch.ts` | yes, `sqlite://` | `02-queues/job-lifecycle.ts` | S | M |
| `how-to/cancel-a-running-job` | Cancel a running background job in Bun (38) | Stop a @bunnery/jobs job that is already running: abort it with its signal and a timeout, or end it for good with job.fail() from your app or an admin script. (158) | `ctx.signal`, `timeout`, `job.fail()` from outside on an active job | `worker.ts`, `cancel.ts` | yes, `sqlite://` | `06-failures/timeouts-and-cancellation.ts`, `10-options/job-methods.ts` | M | M |
| `how-to/pause-a-queue` | Pause and resume a Bun job queue (32) | Stop every @bunnery/jobs worker in every program from taking new jobs while a provider is down, let running jobs finish, and resume when it is back. (148) | `queue.pause()` against `worker.pause()`; `drain` | `pause.ts` | yes, memory | `02-queues/bulk-and-management.ts` | S | M |
| `how-to/limit-jobs-of-one-kind` | Limit how many jobs of one kind run at once (43) | Let at most three video encodes run at once across every @bunnery/jobs worker and server, while other kinds of job on the same queue keep running. (146) | `setLimits({ names })` and `define(..., { concurrency })` | `limits.ts` | yes, `sqlite://` | `03-job-registry/per-name-concurrency.ts` | S | M |
| `how-to/debounce-jobs` | Debounce jobs in a Bun job queue (32) | Turn a burst of saves into one @bunnery/jobs job that runs 30 seconds after the last one, with the latest data, however many programs add it. (141) | Debounce, split from `stop-duplicate-jobs` | reuse `stop-duplicate-jobs/debounce.ts` (or move it) | yes | `05-flow-control/debounce.ts` | S | M |
| `how-to/throttle-jobs` | Throttle jobs to one per user per hour in Bun (45) | Allow one @bunnery/jobs job per user, per key or per order in each time window: an extra add returns the job already waiting instead of adding another one. (155) | Throttle, split from `stop-duplicate-jobs` | `throttle.ts` | yes | `05-flow-control/throttle.ts` | S | M |
| `how-to/validate-job-data` | Validate job data with Zod in a Bun job queue (45) | Check every @bunnery/jobs payload with Zod, Valibot or any Standard Schema before it is stored, so a bad job is refused at add() instead of failing in a worker. (160) | `schema: { data, result }` on define, queue and worker; `JobDataValidationError` | `jobs.ts` | yes (`bun add zod`) | `03-job-registry/validating-job-data.ts` | M | M |
| `how-to/run-a-pipeline-across-queues` | Run a multi-step job pipeline across queues (43) | Split a video into parts encoded on one queue, joined on another and published last, with @bunnery/jobs flows several levels deep that pass results upward. (155) | Flows several levels deep across queues, `getChildrenValues`, `ignoreFailure`. Must go further than `flows` | `pipeline.ts` | yes, memory | `examples/docs/jobs/flows`, `03-job-registry/validating-flows.ts` | M | M |
| `how-to/send-jobs-to-another-queue` | *(fold into `registry`; no separate page)* | | `toQueue`, `jobs.queue(name).now` | | | `03-job-registry/send-to-another-queue.ts` | | |

### Group: When jobs fail

| Address | Title (chars) | Meta description (chars) | Use case | Files | Ck | Builds on | Size | Search |
|---|---|---|---|---|---|---|---|---|
| `how-to/dead-letter-queue` | Set up a dead-letter queue in Bun (33) | Copy every @bunnery/jobs job that has used all its tries to a dead-letter queue, look at what failed and why, and run the backlog again once the cause is fixed. (160) | `deadLetterQueue`, a `DeadLetter` consumer, `retryAll("dead", { reason })`; split from `retries` | `worker.ts`, `letters.ts`, `redrive.ts` | yes, memory | `06-failures/dead-letter-queue.ts` | M | **H** |
| `how-to/retry-after-a-rate-limit` | Retry a job after a 429 Retry-After in Bun (42) | Write a custom @bunnery/jobs backoff that waits as long as an API's Retry-After header asks, retries a quota error later, and stops on errors that never heal. (158) | `defineBackoff` and `backoffStrategies`; returning `false` | `backoff.ts` | yes (print the waits it chose, not timings) | `06-failures/retries-and-backoff.ts` | S | M |
| `how-to/recover-from-a-crashed-worker` | Recover jobs when a Bun worker crashes (38) | When a worker is killed mid-job, @bunnery/jobs hands its jobs to another worker. See it happen, and choose how fast with lockDuration and stalledInterval. (154) | Stalled recovery; SIGKILL demo; `maxStalledCount` | `worker.ts`, `crash.ts` | yes, `sqlite://`, short `lockDuration` | `06-failures/timeouts-and-cancellation.ts` | M | M |
| `how-to/alert-when-a-job-fails` | Get alerted when a background job fails in Bun (46) | Send a message to Slack, email or a webhook when a @bunnery/jobs job dies, from the worker itself or from one program that hears every queue's events. (150) | `worker.on("dead")`, `JobsNotifier`, posting to a webhook; a loopback fake webhook | `worker.ts`, `alerts.ts` | yes, `sqlite://` | `09-integrations/live-dashboard.ts` | S | M |

### Group: Schedules and scripts

| Address | Title (chars) | Meta description (chars) | Use case | Files | Ck | Builds on | Size | Search |
|---|---|---|---|---|---|---|---|---|
| `how-to/schedule-in-plain-english` | Schedule jobs in plain English in Bun (37) | Write @bunnery/jobs schedules as "tomorrow at 9am" or "every 2 weeks starting next monday", install the date reader they need, and see each next run date. (154) | chrono-node dates (partly on `schedules`, which covers durations only) | `words.ts` | yes (`bun add chrono-node`; print relative dates, not absolute) | `04-scheduling/human-schedules.ts` | S | M |
| `how-to/schedule-per-time-zone` | Run a job at 9am in each user's time zone (41) | Give each user a @bunnery/jobs schedule in their own time zone, change it when they move, and remove it when they leave, with one repeat series per user. (153) | `repeat.tz`, `repeat.key` per user, `removeRepeatable` then re-add, `updateRepeatable` | `users.ts` | yes, memory (print `nextRunAt` with a fixed reference) | `04-scheduling/repeatable-jobs.ts` | M | M |
| `how-to/check-a-cron-expression` | Validate a cron expression and get its next run (47) | Check a cron expression before saving it and list its next run times in any time zone with @bunnery/jobs' cron helpers, seconds field and summer time included. (159) | `validateCron`, `parseCron`, `nextCronDate`, `nextFireDate` for user input | `cron.ts` | yes (fixed reference date) | `04-scheduling/cron-helpers.ts` | S | M |
| `how-to/teach-schedules-new-words` | Teach job schedules words like payday in Bun (44) | Write your own @bunnery/jobs date parser so schedules understand your business's words, such as "payday" or "month end", with no extra package installed. (153) | `dateParser`, `assertDateParser` | `parser.ts` | yes | `04-scheduling/custom-date-parser.ts` | S | L |
| `how-to/run-a-script-on-demand` | Run a script on demand from your Bun app (40) | Trigger a @bunnery/jobs runner script from a button or an API call, know whether it started, queued or was skipped, and choose one run at a time or many. (153) | `trigger()` outcomes, `runMode` single or parallel, `force`, pause | `runner.ts`, `report.ts` | yes, memory | `07-runner/manual-trigger.ts` | S | M |
| `how-to/stop-a-stuck-script` | Time out and kill a stuck script in Bun (39) | Give a @bunnery/jobs runner script a time limit, stop it from your app with kill(), and know it has really ended before the next run starts. (140) | Run `timeout`, `kill()`, the SIGTERM-then-SIGKILL ladder, worker-thread deadline | `runner.ts`, `slow.ts` | yes | `07-runner/messages-progress-kill.ts`, `thread-deadline.ts` | S | M |
| `how-to/read-a-scripts-logs` | Capture and read a scheduled script's logs (42) | Keep every line a @bunnery/jobs runner script prints, with secrets hidden, read it a page at a time after the run, and follow it live while the script runs. (156) | Run logs, `captureLogs`, redaction, the `logs` hint, `clearHistory` | `runner.ts`, `task.ts` | yes, `sqlite://` | `10-options/run-logs-and-clears.ts` | M | L |
| `how-to/split-a-nightly-script-into-jobs` | Split a nightly script into many queue jobs (43) | Let a @bunnery/jobs runner script read the day's work and add one queue job per item, so many workers share it and each item is retried on its own. (147) | `jobsFromContext` in a spawned runner | `runner.ts`, `nightly.ts`, `worker.ts` | yes, `sqlite://` | `07-runner/runner-enqueues-jobs.ts` | S | M |
| `how-to/control-a-runner-from-another-process` | Pause or trigger a scheduled script remotely (44) | Pause, reschedule, resume or run a @bunnery/jobs runner that another program owns, from an admin script or a second server, through the store they share. (153) | `jobs.runners.controller(id)`, `updateConfig`; no remote kill | `owner.ts`, `admin.ts` | yes, `sqlite://` | `07-runner/controller.ts` | S | L |
| `how-to/run-a-script-on-another-server` | Run a scheduled script on another server (40) | Keep a @bunnery/jobs runner's schedule and history in your app while each run happens on a remote executor, such as a container service or serverless function. (159) | `jobs.remoteRunner`, `createRemoteExecutor({ runs })` | `executor.ts`, `runner.ts` | yes, loopback | `07-runner/remote-runner.ts` | S | L |

### Group: Watch and manage

| Address | Title (chars) | Meta description (chars) | Use case | Files | Ck | Builds on | Size | Search |
|---|---|---|---|---|---|---|---|---|
| `how-to/build-a-queue-dashboard` | Show job counts, workers and throughput in Bun (46) | Read every @bunnery/jobs queue's counts, the workers running now and jobs finished per minute, and print them as a dashboard, on any store, from any program. (157) | `getQueueSummaries`, `listWorkers`, `getThroughput`. Links `/ui/quick-start/` for the ready-made UI | `dashboard.ts` | yes, memory | `02-queues/workers-and-throughput.ts` | S | M |
| `how-to/search-jobs` | Search and page through jobs in a Bun queue (43) | Find @bunnery/jobs jobs by name or id text, page through them with a total for your table, and walk a large backlog to the end without missing a job. (149) | `list` with name and search, `page`, `walk`, `getJobs` | `search.ts` | yes | `02-queues/searching-and-paging.ts` | S | L |
| `how-to/see-which-worker-ran-a-job` | Find which worker and server ran a job (38) | Read which @bunnery/jobs worker, host and process ran each job, list the jobs one worker finished in a time range, and count what came in this hour by state. (157) | `processedBy`, worker filters, `countAdded`, `sort: "createdAt"` | `who.ts` | yes (print keys, not hosts or pids) | `10-options/analytics-and-attribution.ts` | S | L |
| `how-to/log-jobs-with-pino` | Log background jobs with pino or winston in Bun (47) | Send @bunnery/jobs' logs to pino, winston, consola or your own function, with each line carrying the queue, the job id and the attempt it came from. (148) | `logger: LoggerLike`, a sink, bound fields | `logging.ts` | yes with a sink function and no timestamps; pino's own output has times | `09-integrations/logging.ts` | S | M |
| `how-to/export-queue-metrics-to-prometheus` | Export job queue metrics to Prometheus (38) | Serve how many @bunnery/jobs jobs are waiting, running and stalled in Prometheus format from a read-only API, and scrape it into Grafana or an alert rule. (154) | Read-only API, `/demand?format=prometheus`, a scrape config | `metrics-api.ts`, `prometheus.yml` | yes for the API's text; the scrape config has no run | `11-management-api/demand-for-a-scaler.ts` | M | M |
| `how-to/health-check-job-workers` | Add a health check for Bun job workers (38) | Answer a load balancer or Kubernetes probe with whether a @bunnery/jobs queue has work and no worker, so a stuck or missing worker is noticed and restarted. (156) | `getDemand()`'s needs-a-worker rule as an HTTP health route. Nest's terminus indicator is linked | `health.ts` | yes, port 3000 | `02-queues/demand.ts` | S | M |
| `how-to/reconfigure-running-workers` | Change running workers' settings without a restart (50) | Raise a @bunnery/jobs worker's concurrency, pause it or stop one replica from another program, with no deploy, and have the change outlive a restart. (149) | `WorkerController`: pause, stop by id or key, `setConfig`, `stopPersistence` | `worker.ts`, `admin.ts` | yes, `sqlite://` | `10-options/cross-process-control.ts` | M | L |
| `how-to/change-retry-settings-without-a-deploy` | Change job retry settings without a redeploy (44) | Raise a @bunnery/jobs queue's attempts or backoff while it runs, have every producer pick it up within a second, and rewrite the jobs already waiting. (150) | `setJobDefaults`, precedence, `applyJobDefaults` walk, `dryRun`, API routes | `defaults.ts` | yes | `10-options/job-defaults.ts` | M | L |
| `how-to/add-jobs-over-http` | Let operators add jobs over HTTP (32) | Turn on adding jobs and whole flows through the @bunnery/jobs management API, limit which job names a caller may add, and send the same request twice safely. (157) | `actions: ["jobs.add"]`, `addableNames`, `POST /flows`, CSRF header | `server.ts`, `try.ts` | yes, port 3000 | `11-management-api/add-flow.ts` | M | L |
| `how-to/serve-the-jobs-api-docs` | Serve OpenAPI docs for the jobs admin API (41) | Publish the @bunnery/jobs management API's OpenAPI and AsyncAPI documents, show them in a viewer beside your own API's docs, or keep them private. (146) | `/openapi.json`, `/asyncapi.json`, `docs.ui`, `docsRouter` | `server.ts` | yes (print the paths count) | `11-management-api/openapi-and-docs.ts` | S | L |
| `how-to/call-the-jobs-api-with-a-typed-client` | Call the jobs admin API with a typed client (43) | Generate a typed @bunnery/client for the @bunnery/jobs management API from its OpenAPI document, or write a small client on its browser-safe contract. (150) | `bun-client generate` from `/openapi.json`; the `./api/contract` client using `/meta` | `server.ts`, `client.ts`, `api.gen.ts` | yes, port 3000 | `11-management-api/typed-client.ts` | M | L |
| `how-to/encrypt-live-job-events` | Encrypt a Bun job queue's live events (37) | Encrypt every message on the @bunnery/jobs live-events socket with public-key encryption, so job payloads and errors stay private between server and browser. (157) | `websocket.encryption`, encrypted subprotocol, ordering beside `encryptedRoute`; split from `watch-live-events` | reuse `watch-live-events/encrypted-server.ts`, `encrypted-watch.ts` | yes | `11-management-api/encrypted-socket.ts`, `encrypted-socket-ordering.ts` | M | L |

### Group: Store (drivers)

| Address | Title (chars) | Meta description (chars) | Use case | Files | Ck | Builds on | Size | Search |
|---|---|---|---|---|---|---|---|---|
| `how-to/use-redis` | Use Redis as a job queue in Bun (31) | Keep @bunnery/jobs queues in Redis with Bun's built-in client: connect by URL, see jobs picked up in about a millisecond, and pick a Redis that fails over. (155) | Redis driver, blocking waits, pushed events, key layout, no Sentinel | `redis.ts` | **no** (needs Redis) | `08-drivers/redis.ts` | M | **H** |
| `how-to/use-postgres` | Run a Postgres job queue in Bun (31) | Keep @bunnery/jobs queues in Postgres with Bun.sql: connect, let LISTEN/NOTIFY wake workers, put the tables in their own schema, and work behind PgBouncer. (155) | SQL driver on Postgres, `notify`, `schema` with `tablePrefix`, `notify: false` behind poolers | `postgres.ts` | **no** | `08-drivers/postgres-and-mysql.ts`, `postgres-schema.ts` | M | **H** |
| `how-to/use-mysql` | Run a job queue on MySQL or MariaDB in Bun (42) | Keep @bunnery/jobs queues in MySQL or MariaDB with Bun.sql: connect by URL or fields, the server versions it needs, and the id and name length limits to know. (158) | MySQL and MariaDB config, connection fields, the 191-character limits, minimum versions | `mysql.ts` | **no** | `08-drivers/postgres-and-mysql.ts` | S | M |
| `how-to/use-mongodb` | Run a MongoDB job queue in Bun (30) | Keep @bunnery/jobs queues in MongoDB: install the driver, connect to a replica set with majority writes, sync the indexes, and raise the open-file limit. (153) | `MongoDriver`, `bun add mongodb`, `w: "majority"`, index sync, nofile (Docker and systemd snippets) | `mongo.ts` | **no** | `08-drivers/mongodb.ts` | M | M |
| `how-to/use-sqlite` | Run a SQLite job queue on one server in Bun (43) | Run @bunnery/jobs on SQLite in production on a single server: where to keep the file, a table prefix, back-ups, and when to move to a database server. (150) | SQLite in production, one host, no NFS, `tablePrefix`. Do not repeat `storage`'s demo | `sqlite.ts` | yes | `08-drivers/sqlite-and-schema-sync.ts` | S | M |
| `how-to/update-job-tables` | Update job tables after upgrading @bunnery/jobs (47) | Bring existing @bunnery/jobs tables up to date after an upgrade: plan the changes with a dry run, apply the safe ones, and choose when to rewrite a column. (155) | `syncSchema` dryRun, safe, `alterColumns`; SQLite blocking note; split from `storage` | `sync.ts` (reuse `storage/sync.ts` or move it) | yes, `sqlite://` | `08-drivers/sqlite-and-schema-sync.ts` | S | L |
| `how-to/survive-a-database-failover` | Keep a Bun job queue running through a failover (47) | Point @bunnery/jobs at Postgres with Patroni, MySQL group replication, a MongoDB replica set or a managed Redis, so a failover loses no acknowledged job. (153) | The High availability section | none or config snippets | **no** | README "High availability" | M | L |

### Group: Run jobs elsewhere (targets, remote, summoning)

| Address | Title (chars) | Meta description (chars) | Use case | Files | Ck | Builds on | Size | Search | Lands |
|---|---|---|---|---|---|---|---|---|---|
| `how-to/harden-a-child-process` | Limit a job's memory, CPU and environment (41) | Run a @bunnery/jobs handler in a child process that sees only the environment variables you name, with memory, process and CPU limits from cgroups. (147) | `spawn` env allowlist (the inherited-env trap), cgroups via `systemd-run` | `worker.ts`, `task.ts` | partly: the env allowlist, yes; cgroups, no (needs systemd) | README "Hardening a child process" | M | L | now |
| `how-to/run-each-job-in-a-container` | Run each job in its own container from Bun (42) | Run every @bunnery/jobs attempt in a fresh Docker or Podman container with no network and no secrets, so a hostile payload cannot reach your worker. (148) | `target: { kind: "container" }`, pool, network, rootless; `remoteExecutorTarget` for executors | `worker.ts`, `processors.ts` | **no** (Docker) | `10-options/container-target.ts`, `container-pool.ts`, `09-integrations/remote-executor-container.ts` | M | M | now |
| `how-to/run-jobs-on-a-serverless-function` | Run Bun queue jobs on a serverless function (43) | Process @bunnery/jobs jobs in a serverless function or a V8 isolate with createRemoteExecutor, while a worker in your app keeps the queue and its retries. (154) | The executor as a plain fetch handler (Deno, isolates), the worker in the app | `handler.ts`, `worker.ts` | yes, loopback stand-in; the real platform, no | `09-integrations/remote-worker.ts` | M | **H** | now |
| `how-to/stream-progress-from-a-remote-job` | Stream progress from a remote job in Bun (40) | See a remote @bunnery/jobs job's progress and log lines while it runs, over server-sent events, and what happens behind a proxy that buffers responses. (151) | `binding: "http-stream"` against `"http"` | `executor.ts`, `worker.ts` | yes, loopback | `09-integrations/remote-streaming.ts` | S | L | now |
| `how-to/send-remote-jobs-over-a-websocket` | Send remote jobs over one WebSocket (35) | Carry many @bunnery/jobs attempts over one long-lived WebSocket to an executor instead of one HTTP request each, with every frame signed and numbered. (150) | Session binding, `acceptSession`, `sessions` | `executor.ts`, `worker.ts` | yes, loopback | `09-integrations/remote-worker-session.ts` | M | L | now |
| `how-to/send-remote-jobs-through-a-gateway` | Send remote jobs through an API gateway (39) | Reach a @bunnery/jobs executor behind an API gateway or a platform's invoke API that wants its own token, with httpsExecute or a provider's execute facet. (154) | `httpsExecute`, `headers`, `exchangeTransport` | `worker.ts` | yes, loopback stand-in | `09-integrations/remote-worker-https.ts`, `remote-worker-provider.ts` | M | L | now |
| `how-to/secure-a-remote-executor` | Secure a remote job executor with mutual TLS (44) | Accept @bunnery/jobs requests only from callers holding a client certificate from your CA, directly or behind a platform that ends TLS and forwards it on. (154) | `mtls()` from @bunnery/common, `forwardedClientCertificate` | `executor.ts`, `worker.ts` | **no** (needs `openssl` for certificates) | `09-integrations/remote-executor-mtls.ts`, `remote-executor-behind-proxy.ts` | M | L | now |
| `how-to/rotate-a-remote-executor-secret` | Rotate a remote executor's secret safely (40) | Change the secret a @bunnery/jobs worker and its remote executor sign with, in three steps, with no failed job and no moment where they disagree. (145) | The three-step rotation `[current, next]` | `executor.ts`, `worker.ts` | yes | `09-integrations/remote-worker-edges.ts` | S | L | now |
| `how-to/drain-a-remote-executor` | Drain a remote executor before a deploy (39) | Let a @bunnery/jobs remote executor finish its running job and refuse new ones before it is replaced, with readiness and health checks your platform reads. (155) | `drain({ graceMs })`, `/readyz`, `remote.health` and the canary | `executor.ts` | yes | `09-integrations/remote-executor-drain.ts`, `remote-health.ts` | S | L | now |
| `how-to/summon-workers-on-this-machine` | Start workers as child processes on demand (42) | Let @bunnery/jobs start a worker process on the same machine when a queue has work, and have it exit when the queue is empty, with localCompute. (144) | `localCompute` | `app.ts`, `unit.ts` | yes, `sqlite://` | `02-queues/local-compute.ts` | S | L | now |
| `how-to/share-a-summon-budget` | Share one budget for workers across queues (42) | Cap how many @bunnery/jobs workers are started per hour and per day across several queues, and start one worker for all of them instead of one per queue. (153) | Summon groups, `group` budget, `unit: "shared"` | `jobs.ts`, `worker.ts` | yes, fake summoner on `sqlite://` | `02-queues/summon-group-budget.ts`, `summon-shared-unit.ts` | M | L | now |
| `how-to/write-a-compute-provider` | Write a compute provider for @bunnery/jobs (42) | Package a summoner for your platform as a @bunnery/jobs compute provider, declare its secrets, and test it with the conformance kit and no cloud account. (153) | `defineComputeProvider`, `ProviderError` kinds, `fakePlatform` and `runProviderConformance`; links the template | `provider.ts`, `provider.test.ts` | yes (`bun test`) | `02-queues/custom-provider.ts`, `templates/compute-provider/`, `packages/jobs/docs/providers/author-guide.md` | L | L | now |
| `how-to/run-jobs-in-python` | Process Bun queue jobs in Python (32) | Run @bunnery/jobs handlers in a Python program as a remote executor, with the standard library only, while the queue, retries and schedules stay in Bun. (152) | Python reference executor | `worker.ts`, `executor.py` | no (python3 not guaranteed) | none yet | M | M | **after the feature lands** |
| `how-to/run-jobs-in-kotlin` | Process Bun queue jobs in Kotlin or Java (40) | Run @bunnery/jobs handlers in a Kotlin or Java service as a remote executor, with signed requests, while the queue, retries and schedules stay in your Bun app. (159) | Kotlin reference executor | `worker.ts`, `Executor.kt` | no | none yet | M | L | **after the feature lands** |
| `how-to/run-jobs-in-other-languages` | Process Bun queue jobs in any language (38) | Pick a reference executor to run @bunnery/jobs handlers in Python, Kotlin or another language, and hold an executor of your own to the same checks with the kit. (160) | Index of the language executors; name the rest once known | none | no | none yet | S | M | **after the feature lands** |
| `how-to/test-a-remote-executor` | Test a remote job executor with the kit (39) | Check any @bunnery/jobs remote executor, in TypeScript or another language, against the executor test kit: retries, timeouts, cancel, drain and key rotation. (157) | `conformRemoteExecutor` with `handlers`, `process`, `e2e` | `executor.test.ts` | yes for the TypeScript executor | none yet | M | L | **after the feature lands** |
| `how-to/let-executors-dial-in` | Let remote executors connect to your worker (43) | Have @bunnery/jobs executors behind a firewall open the connection to your worker over WebSocket or TCP, so nothing needs to reach them from outside. (149) | The reverse WebSocket gateway, `dialWebSocket`, `dialTcp` | `worker.ts`, `executor.ts` | likely yes, loopback | none yet | M | L | **after the feature lands** |
| `how-to/send-remote-jobs-over-tcp` | Send remote jobs over TCP or a Unix socket (42) | Connect a @bunnery/jobs worker to its executors over TCP with TLS or a Unix socket, in either direction, through the same listener as WebSocket. (144) | `tcpListen`, `tcp+tls://`, `unix://` | `worker.ts`, `executor.ts` | likely yes for `unix://`; TLS needs certificates | none yet | M | L | **after the feature lands** |
| `how-to/send-remote-jobs-over-sse` | Send remote jobs over server-sent events (40) | Carry @bunnery/jobs attempts over an event stream and signed POSTs where WebSockets are blocked, and know when it falls back to plain HTTP streaming. (149) | SSE session mode, `SESSION_ELSEWHERE` fallback; single instance only | `worker.ts`, `executor.ts` | likely yes | none yet | S | L | **after the feature lands** |
| `how-to/keep-a-pool-of-workers-warm` | Keep a warm pool of Bun job workers ready (41) | Keep a few @bunnery/jobs workers started ahead of demand so the first job of a burst never waits for a cold start, and shrink the pool when it is quiet. (152) | The worker pool (check its scope once built; it may mean a Cloud Run worker-pool summoner instead) | tbd | tbd | none yet | M | L | **after the feature lands** |

UDP and HTTP/2 are experimental bindings. I suggest a paragraph each on the transports pages rather than pages of their own, until they leave experimental.

### Group: Deploy and scale

| Address | Title (chars) | Meta description (chars) | Use case | Files | Ck | Builds on | Size | Search | Lands |
|---|---|---|---|---|---|---|---|---|---|
| `how-to/shut-down-workers-gracefully` | Shut down Bun job workers cleanly on SIGTERM (44) | Stop a @bunnery/jobs worker on a deploy without losing the job in progress: finish what is running, force it on a second signal, and fit your host's grace. (155) | SIGTERM and SIGINT, `jobs.close({ timeout })`, force on the second signal, the platform grace table | `worker.ts` (sends itself SIGTERM) | yes | `09-integrations/graceful-shutdown.ts` | M | **H** | now |
| `how-to/run-workers-in-docker` | Run Bun job workers in Docker (29) | Package a @bunnery/jobs worker in a Docker image, stop it cleanly within Docker's grace period, and give MongoDB or SQLite what they need inside a container. (157) | Dockerfile, `docker stop` 10 s, `--stop-timeout`, init and signals, nofile for Mongo, a volume for SQLite | `Dockerfile`, `worker.ts` | **no** | `graceful-shutdown.ts`; **README needs a Docker row** | M | **H** | now |
| `how-to/run-workers-on-kubernetes` | Run Bun job workers on Kubernetes (33) | Run @bunnery/jobs workers as a Kubernetes Deployment: a grace period that fits your longest job, a readiness probe, and how many replicas to start with. (152) | `terminationGracePeriodSeconds`, `runSummoned` `until-stopped`, a health route | `deployment.yaml`, `worker.ts` | **no** | README shutdown table and the KEDA ScaledObject YAML | M | M | now |
| `how-to/run-workers-with-systemd` | Run a Bun job worker as a systemd service (41) | Keep a @bunnery/jobs worker running on a Linux server with a systemd unit: restart on failure, a stop timeout that lets jobs finish, and limits on its children. (160) | A unit file, `KillSignal`, `TimeoutStopSec`, `Delegate=yes` for cgroups | `jobs-worker.service`, `worker.ts` | **no** | README systemd row and the `systemd-run` lines; **README needs a unit example** | S | M | now |
| `how-to/run-workers-on-fly-io` | Run Bun job workers on Fly.io (29) | Run @bunnery/jobs workers on Fly Machines: Fly stops with SIGINT and five seconds, so raise kill_timeout, set the grace to match, and exit cleanly when idle. (157) | `fly.toml` `kill_timeout` and `kill_signal`, `grace`, exit 0 | `fly.toml`, `worker.ts` | **no** | README shutdown budgets | S | M | now |
| `how-to/run-workers-on-aws-lambda` | Run Bun job workers in AWS Lambda (33) | Work a @bunnery/jobs queue inside one Lambda invocation: build the worker in the handler, stop before the deadline, and leave nothing running into the freeze. (158) | `runSummoned` `mode: "in-invocation"`, `deadline` | `handler.ts` | **no** (simulate the deadline locally for a check?) | README "Summoned workers" Lambda block | S | **H** | now |
| `how-to/autoscale-workers-with-keda` | Autoscale Bun job workers with KEDA (35) | Let KEDA start one Kubernetes job per burst or scale a Deployment's replicas on how much @bunnery/jobs work is waiting, read from a read-only depth endpoint. (157) | ScaledJob on `demand`, ScaledObject on `outstanding`, the scaler API | `scaler-api.ts`, `scaledjob.yaml`, `scaledobject.yaml` | the scaler API, yes; YAML, no | `11-management-api/scaler-recipes.ts` (parses the README; keep the shapes) | M | M | now |
| `how-to/scale-on-azure-container-apps` | Scale Bun job workers on Azure Container Apps (45) | Run @bunnery/jobs workers as Azure Container Apps event jobs that start when a queue has work, using the depth endpoint and a token the scaler sends. (149) | ACA event job `az containerapp job create` | `scaler-api.ts`, `create-job.sh` | **no** | README ACA recipe | S | L | now |
| `how-to/scale-cloud-run-worker-pools` | Scale Cloud Run worker pools for Bun jobs (41) | Scale a Google Cloud Run worker pool on how much @bunnery/jobs work is waiting, with CREMA reading the queue's depth from Managed Service for Prometheus. (153) | CREMA with the Prometheus scaler | config files | **no** | README CREMA recipe | S | L | now |
| `how-to/autoscale-workers-on-gke` | Autoscale Bun job workers on GKE with an HPA (44) | Scale a GKE Deployment of @bunnery/jobs workers with a Horizontal Pod Autoscaler on an external metric, scraped from the queue's depth by Managed Prometheus. (157) | PodMonitoring, HPA external metric | YAML | **no** | README GKE recipe | S | L | now |
| `how-to/summon-workers-on-aws` | Start Bun job workers on AWS ECS and Fargate (44) | Have @bunnery/jobs start an ECS or Fargate task, or invoke a Lambda, when a queue has work, with AWS credentials kept in one process and a budget per hour. (155) | AWS provider | tbd | no | none yet | M | M | **after the feature lands** |
| `how-to/summon-workers-on-fly-io` | Start Bun job workers on Fly Machines on demand (47) | Have @bunnery/jobs start a Fly Machine when a queue has work and let it stop when idle, with the grace period and the stop signal Fly uses set for you. (151) | Fly provider | tbd | no | none yet | S | L | **after the feature lands** |
| `how-to/summon-workers-on-google-cloud` | Start Bun job workers on Cloud Run jobs (39) | Have @bunnery/jobs run a Cloud Run job when a queue has work, with Google credentials in one process, a budget per hour, and the 10-second stop grace handled. (158) | Google provider | tbd | no | none yet | S | L | **after the feature lands** |
| `how-to/summon-workers-on-azure` | Start Bun job workers on Azure on demand (40) | Have @bunnery/jobs start an Azure Container Apps job or container when a queue has work, with its credentials in one process and a budget per hour and per day. (159) | Azure provider | tbd | no | none yet | S | L | **after the feature lands** |
| `how-to/summon-workers-on-render` | Start Bun job workers on Render on demand (41) | Have @bunnery/jobs start a Render one-off job when a queue has work, with your API key in one process, a budget per hour, and a clean exit once it is idle. (155) | Render provider | tbd | no | none yet | S | L | **after the feature lands** |
| `how-to/summon-workers-over-ssh` | Start Bun job workers on your servers over SSH (46) | Have @bunnery/jobs start a worker on one of your own machines over SSH when a queue has work, and let it exit when the queue is empty again. (140) | SSH summoner | tbd | no | none yet | S | L | **after the feature lands** |
| `how-to/trace-jobs-with-opentelemetry` | Trace background jobs with OpenTelemetry (40) | Follow a request into the @bunnery/jobs job it added and the worker that ran it as one OpenTelemetry trace, with queue depth and durations as metrics. (150) | OTel spans and metrics | tbd | no | none yet | M | M | **after the feature lands; not scheduled** |

Check the per-provider descriptions against the provider APIs once they exist; the platform details in them come from the README's shutdown table.

### Group: Test

| Address | Title (chars) | Meta description (chars) | Use case | Files | Ck | Builds on | Size | Search |
|---|---|---|---|---|---|---|---|---|
| `how-to/test-background-jobs` | Test background jobs in Bun with bun:test (41) | Test @bunnery/jobs handlers, schedules and retries in bun:test on the memory store, wait for a job to finish instead of sleeping, and check its log and result. (159) | `MemoryDriver`, `worker.on("completed")` or `job.waitUntil…`, `createTestLogger`, short backoff | `jobs.ts`, `jobs.test.ts` | yes (`bun test`; print the pass summary) | `examples/jobs/shared/console.ts` pattern. **The README has no testing section; add one** | M | **H** |
| `how-to/test-jobs-across-processes` | Test a worker against a real store in bun:test (46) | Run a @bunnery/jobs producer and its worker in two processes inside one bun:test file, on a temporary SQLite file, and check that each job ran exactly once. (156) | Cross-process exactly-once on SQLite | `producer.ts`, `consumer.ts`, `cross.test.ts` | yes | `08-drivers/cross-process/main.ts` | M | L |

### Group: Migrate

All of these can be checked on memory (the @bunnery/jobs side) unless noted. None may say "drop-in": the README documents no compatibility layer except Agenda's draft shape.

| Address | Title (chars) | Meta description (chars) | Use case | Files | Ck | Builds on | Size | Search |
|---|---|---|---|---|---|---|---|---|
| `how-to/migrate-from-bullmq` | Migrate from BullMQ to @bunnery/jobs (36) | Move a BullMQ queue to @bunnery/jobs on Bun: Queue, Worker, FlowProducer, repeat options and events side by side, and what to change in each one. (145) | A mapping table (`Queue.add` to `add`, `Worker` to `BunQueueWorker`, `FlowProducer` to `addFlow`, `UnrecoverableError` to `UnrecoverableJobError`, `removeOnComplete`, `jobId`, rate limiter to `setLimits`), plus an after file | `worker.ts`, `add.ts` | yes, memory | `bench/contenders/` for BullMQ usage | M | **H** |
| `how-to/migrate-from-bee-queue` | Migrate from Bee-Queue to @bunnery/jobs (39) | Move a Bee-Queue app to @bunnery/jobs on Bun: queues, process(), retries, delays and progress side by side, with the same Redis or a store you already run. (155) | Mapping | `worker.ts` | yes | bench contender | S | L |
| `how-to/migrate-from-agenda` | Migrate from Agenda to @bunnery/jobs (36) | Move Agenda jobs to @bunnery/jobs on Bun: define, every, schedule, now, create and processEvery side by side, the three ways they differ, and leaving MongoDB. (158) | Drafts, `processEvery`, the README's three listed differences | `jobs.ts` | yes | `03-job-registry/jobs-create.ts`, `process-every.ts` | M | M |
| `how-to/migrate-from-pg-boss` | Migrate from pg-boss to @bunnery/jobs (37) | Move pg-boss jobs to @bunnery/jobs on Bun with your Postgres: send and work, singleton keys, schedules, retries and dead letters side by side. (142) | Mapping (singleton key to `jobId`/throttle, `schedule` to `repeat`, dead letter) | `worker.ts` | yes on memory; no on Postgres | bench contender | M | M |
| `how-to/migrate-from-graphile-worker` | Migrate from Graphile Worker to @bunnery/jobs (45) | Move Graphile Worker tasks to @bunnery/jobs on Bun: add_job, job keys and their replace and preserve modes, crontab and retries side by side. (141) | `job_key` `replace` maps to debounce, `preserve_run_at` to throttle | `worker.ts` | yes | bench contender | S | L |
| `how-to/migrate-from-node-resque` | Migrate from node-resque to @bunnery/jobs (41) | Move node-resque queues, workers and scheduled jobs to @bunnery/jobs on Bun, keeping Redis, with plugins such as retry and job locks mapped to options. (151) | Mapping | `worker.ts` | yes | bench contender | S | L |
| `how-to/migrate-from-bree` | Migrate from Bree to the @bunnery/jobs runner (45) | Move Bree's worker-thread jobs to @bunnery/jobs' runner on Bun: one file per job, intervals and cron, timeouts, and one run at a time across servers. (149) | Bree's jobs folder becomes `BunRunner` with `executionMode: "worker-thread"` | `runner.ts`, `task.ts` | yes | `07-runner/execution-modes.ts` | S | M |
| `how-to/migrate-from-node-cron` | Replace node-cron or croner with a Bun runner (45) | Swap node-cron, croner, node-schedule or toad-scheduler for @bunnery/jobs on Bun, and get one run per schedule across servers, retries and a history. (149) | In-process timers become an in-process runner or a schedule | `runner.ts` | yes | `07-runner/scheduled-runner.ts` | S | **H** |
| `how-to/migrate-from-set-interval` | Replace setInterval with a durable Bun schedule (47) | When a setInterval in your Bun app misses runs on a restart or runs twice on two servers, move it to a @bunnery/jobs schedule that survives both. (145) | `setInterval` becomes `repeat.every` or a runner | `before.ts`, `after.ts` | yes, `sqlite://` | `04-scheduling/repeatable-jobs.ts` | S | M |

### Group: With other packages

Most jobs-plus-another-package pages already exist in the other package's section (`/nest/jobs/`, `/ui/quick-start/`, `/auth/how-to/admin-only-jobs/`, `/encryption/how-to/encrypt-the-consoles/`). Put a **"With other packages" group in the jobs menu that links to them**, plus the jobs-owned ones above: `how-to/accept-work-over-http` (common), `how-to/call-the-jobs-api-with-a-typed-client` (client), `how-to/encrypt-live-job-events` (encryption), `how-to/secure-a-remote-executor` (common mtls).

Suggested for **other sections' owners**. I measured nothing for these; their writers set the titles.

- **nest**: health checks for job workers with `@bunnery/nest/jobs/terminus`; testing `@Processor` classes with `@bunnery/nest/jobs/testing`.
- **ui**: embedding the jobs console in a React admin (`./jobs/embed` `<JobsConsole>`, `./jobs/mount`).
- **security**: delivering security alerts through a @bunnery/jobs queue (`jobsDeliveryQueue`); running the analytics roll-up from a jobs schedule.

**Totals.** 98 proposed pages:

- 8 idea pages;
- 66 how-tos that can be written now: 12 add and run, 4 failures, 10 schedules and scripts, 12 watch and manage, 7 store, 11 run elsewhere, 10 deploy and scale;
- 2 test pages and 9 migration pages, also writable now;
- 13 that wait for their feature: 7 run-elsewhere, 6 provider summoners, plus OpenTelemetry (unscheduled).

About 55 can carry a checked "You should see". Split recommendations for existing pages: debounce, throttle, DLQ, schema sync, encrypted events.

---

## 6. Internal linking

- **`/jobs/` (index)**: "Where to start" should link `registry`, `typed-jobs`, `where-jobs-run`, `remote-workers`, `summoning` and `compare`. Each "How to" group should get one line pointing at its first page.
- **`quick-start`**: link to `registry` (the same work with `BunJobs`), `shut-down-workers-gracefully` ("Before you go live") and `test-background-jobs`.
- **`queues`**:
  - to `delay-a-job`, `add-many-jobs-at-once` and `validate-job-data`;
  - to `accept-work-over-http` and `send-emails-in-the-background`, as the typical uses.
- **`workers`**:
  - "Stop without losing a job" to `shut-down-workers-gracefully`, and "If a worker dies" to `recover-from-a-crashed-worker`;
  - also `cancel-a-running-job`, `report-job-progress`, `where-jobs-run`, `limit-jobs-of-one-kind` and `reconfigure-running-workers`.
- **`retries`**:
  - "Run dead jobs again" to `dead-letter-queue`; the backoff section to `retry-after-a-rate-limit`;
  - also `alert-when-a-job-fails` and `change-retry-settings-without-a-deploy`.
- **`schedules`**:
  - to `schedule-in-plain-english`, `schedule-per-time-zone`, `check-a-cron-expression` and `teach-schedules-new-words`;
  - to `migrate-from-set-interval` and `migrate-from-node-cron`.
- **`flows`**: to `run-a-pipeline-across-queues`, `split-a-nightly-script-into-jobs` and `add-jobs-over-http` (flows over HTTP).
- **`runner`**:
  - to `run-a-script-on-demand`, `stop-a-stuck-script`, `read-a-scripts-logs` and `split-a-nightly-script-into-jobs`;
  - "Its own process" to `run-a-script-on-another-server`, replacing the one-sentence `remoteRunner` mention; "Several servers" to `control-a-runner-from-another-process`;
  - also `migrate-from-bree`.
- **`storage`**: the "Which one to use" table rows to `use-redis`, `use-postgres`, `use-mysql`, `use-mongodb` and `use-sqlite`; "After you upgrade" to `update-job-tables`; then `survive-a-database-failover` and `namespaces`.
- **`events`**: to `alert-when-a-job-fails`, `build-a-queue-dashboard`, `encrypt-live-job-events` and `log-jobs-with-pino`.
- **`management`**:
  - "What it serves" to `serve-the-jobs-api-docs` and `call-the-jobs-api-with-a-typed-client`; "Decide who may do what" to `add-jobs-over-http`;
  - also `/auth/how-to/admin-only-jobs/` and `analytics`;
  - "A page to go with it" stays on `/ui/quick-start/`.
- **`scaling`**:
  - its autoscaler paragraph (now a README link) to `autoscale-workers-with-keda`, `scale-on-azure-container-apps`, `scale-cloud-run-worker-pools` and `autoscale-workers-on-gke`;
  - "Start workers when work arrives" to `summoning`; also `export-queue-metrics-to-prometheus` and `health-check-job-workers`;
  - "Limits every worker keeps" cross-links `how-to/limit-calls-to-an-api` and `limit-jobs-of-one-kind`.
- **`mistakes`**:
  - "worker never picks up a job" to `namespaces`, `pause-a-queue` and `health-check-job-workers`;
  - "ran twice" to `recover-from-a-crashed-worker` and `shut-down-workers-gracefully`;
  - the env trap to `harden-a-child-process`.
- **`how-to/stop-duplicate-jobs`**: once split, to `debounce-jobs` and `throttle-jobs`.
- **`how-to/watch-live-events`**: "Encrypt the events" becomes one line linking `encrypt-live-job-events`.
- **`summoning`**: to every deploy page (`run-workers-on-aws-lambda`, `run-workers-on-fly-io`, `run-workers-on-kubernetes`, `run-workers-in-docker`), `summon-workers-on-this-machine`, `share-a-summon-budget` and `write-a-compute-provider`; later to the provider pages.
- **`remote-workers`**:
  - the transport pages: `stream-progress-from-a-remote-job`, `send-remote-jobs-over-a-websocket` and `send-remote-jobs-through-a-gateway`;
  - the security and operations pages: `secure-a-remote-executor`, `rotate-a-remote-executor-secret` and `drain-a-remote-executor`;
  - the related pages: `run-each-job-in-a-container`, `run-jobs-on-a-serverless-function` and `run-a-script-on-another-server`;
  - later the language and dial-in pages.
- **`compare`**: to every `migrate-from-*` page. Each migration page links back to `compare` and to `quick-start`.
- **Other sections**:
  - `/nest/jobs/` links to `typed-jobs`, `shut-down-workers-gracefully` and `test-background-jobs`;
  - `/ui/quick-start/` links to `build-a-queue-dashboard` and `management`;
  - `/auth/how-to/admin-only-jobs/` links to `add-jobs-over-http`;
  - `/encryption/how-to/encrypt-the-consoles/` links to `encrypt-live-job-events`.

**Before writing**, three repo rules apply:

- Pages built on README text that does not exist yet must add that text in the same change, so the README, site, llms files and skill stay in step. That covers the Docker grace row, a systemd unit, a testing section, and the migration mappings.
- `scaler-recipes.ts` parses the README's scaler recipes, so the KEDA, ACA, CREMA and GKE pages must reuse those shapes and not restate them differently.
- `guides/jobs.md` in @bunnery/ui is parsed by an example; it is not touched here.
