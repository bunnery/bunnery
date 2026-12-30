# API reference

Every export of the four entries a provider touches, and every member of
each type:

- [`@bunnery/jobs/provider`](#bunneryjobsprovider): writing a
  provider;
- [`@bunnery/jobs/provider/testing`](#bunneryjobsprovidertesting):
  the conformance kit;
- [`@bunnery/jobs/provider/auth`](#bunneryjobsproviderauth): signing a
  platform's API calls (AWS, Google Cloud, Azure);
- [`@bunnery/jobs/summon`](#bunneryjobssummon): the summon
  controller, `defineSummoner` and the worker's side.

Your editor's hover text is the JSDoc these entries come from. This page is
for looking a name up, and for the guides to link to. A test holds it to the
code: an export or a member added or removed without this page changing
fails it.

The API is **experimental** while its versions are `0.x`
([`COMPUTE_PROVIDER_API`](#compute_provider_api)). Optional members are
marked so; every time is in milliseconds, and every instant is epoch ms.

## `@bunnery/jobs/provider`

What a provider package imports: everything it needs is re-exported here, so
its declarations need no other entry.

### `defineComputeProvider`

`defineComputeProvider(definition)` makes a provider: a typed factory plus
its brand. It does no I/O. Calling the result with a config validates the
config and builds the facets.

It throws a `ConfigError` on a malformed definition: a `kind` outside
`[a-z0-9-]{1,24}`, an empty `name` or `version`, an `apiVersion` whose major
differs from `COMPUTE_PROVIDER_API`'s (the message says which side to
upgrade), a facet without its version or a version without its facet, a
facet that is not a function, a `config` that is not a Standard Schema, or
`secrets` that are not an array of dotted paths.

With a `summon` facet it returns a `ComputeProvider<TInput, TConfig, true>`,
whose configured instances are usable as `SummonPolicy.summoner`. With an
`execute` facet the fourth type argument is `true`, and its configured
instances are usable as a remote worker's `provider`.

### `ComputeProviderDefinition`

What a provider author writes, `ComputeProviderDefinition<TConfig, TInput>`:
a [`ProviderIdentity`](#provideridentity) plus these. `TConfig` is the
validated config the facets receive; `TInput` is what a user passes.

- `config`: optional. The config schema: any Standard Schema (zod, valibot,
  arktype, or `toStandardSchema` around a function). Answering synchronously,
  an invalid config throws a `ConfigError` from `provider(config)`;
  answering with a promise, the configured provider's `ready` settles later.
  Omitted, the input is passed through unvalidated.
- `secrets`: optional. Dotted paths into the **validated** config whose values
  are secrets, e.g. `["apiToken", "credentials.secretAccessKey"]`. Each must
  name a leaf string: an object path or a number redacts nothing. Their
  values (strings of 8 characters or more) are redacted from what the
  provider logs through its contexts, and a `describe()` fact holding one is
  dropped. A path that is not there is ignored. See
  [the security page](./security.md#declared-secrets).
- `describe`: optional. `(config) => facts`: secret-free facts for the status
  route and the UI (a region, a cluster). Never a token, a key or a URL with
  credentials in it.
- `validate`: optional. `(config, ctx) => Promise<ProviderCheck[]>`: a
  preflight that answers whether this config can reach the platform. It must
  not start compute or spend money. Called by `ConfiguredProvider.validate()`.
- `summon`: optional. `(config, setup) => SummonFacet`: builds the summon
  facet from the validated config, once, when the provider is configured.
- `execute`: optional. `(config, setup) => ExecuteFacet`: builds the
  [execute facet](#executefacet) from the validated config, once, when the
  provider is configured. Checked then: see
  [`TransportCapabilities`](#transportcapabilities).

### `ProviderIdentity`

Who a provider is, shown in logs, events, the status route and the UI.

- `name`: its unique name, the npm package name, optionally with a
  `:variant`. `defineSummoner` names its provider `"custom:" + kind`. Never
  parsed.
- `version`: its own version, semver. `"0.0.0"` for a `defineSummoner` one.
- `kind`: a short label for badges and events, 1 to 24 characters of
  `[a-z0-9-]`, e.g. `"ecs"`.
- `displayName`: optional. A human name for the UI; `kind` is shown without
  one.
- `homepage`: optional. Where its documentation lives.
- `apiVersion`: the plugin API versions it was written against, a
  [`ProviderApiVersions`](#providerapiversions).

### `ProviderApiVersions`

The plugin API versions a provider was written against, each
`"major.minor"`. Write them as literals: the value of `COMPUTE_PROVIDER_API`
is the host's, and copying it would make the check meaningless.

- `core`: the core version. Required.
- `summon`: optional. The summon facet's version, required exactly when the
  provider has a `summon` facet.
- `execute`: optional. The execute facet's version, required exactly when
  the provider has an `execute` facet.

### `COMPUTE_PROVIDER_API`

The plugin API versions this build of @bunnery/jobs speaks: `{ core: "0.1",
summon: "0.3", execute: "0.2" }`. Execute `0.1` is the exchange shape: one
signed request, one response; `0.2` added the session shape (`open()`) and
`probe()`, additively, so a facet written for `0.1` runs unchanged. Summon `0.2` added `SummonRequest.queues`, `.group` and
`.demands` and `SummonReleaseRequest.queues` and `.group`, and summon `0.3`
added `SummonFacet.preflight`, all additive: a provider
written for `0.1` runs unchanged, negotiated at `0.1`. At definition, a different major is a `ConfigError`. At
registration (when a controller is handed a provider), a newer minor, the
API being `0.x`, and a second version of the same provider name in one
process each log one `warn` per process; none of them for a `defineSummoner`
summoner.

### `ComputeProvider`

A provider as a user receives it, `ComputeProvider<TInput, TConfig,
THasSummon, THasExecute>`: call it with a config to get a
[`ConfiguredProvider`](#configuredprovider). The config argument is optional
when `TInput` admits `undefined`. Calling it validates at once, and throws a
`ConfigError` for an invalid config when the schema answers synchronously.
What a synchronous schema or the facet build throws is rethrown as a
redacted copy (same class and fields, declared secrets and credential
shapes removed).

- `definition`: the definition it was made from, for the conformance kit and
  tooling.
- `[COMPUTE_PROVIDER]`: its brand, `true`.

### `ConfiguredProvider`

A provider with a validated config, `ConfiguredProvider<TConfig>`. With a
`summon` facet it is a [`Summoner`](#summoner): what `SummonPolicy.summoner`
accepts.

- `provider`: its [`ProviderIdentity`](#provideridentity).
- `config`: the validated config. Declared secrets are still in it: never
  serialise it. `undefined` until `ready` resolves when the schema validates
  asynchronously.
- `ready`: a promise that settles once validation has finished. Already
  resolved when the schema answered synchronously. With an asynchronous
  schema, validation **starts when the provider is called**, and `ready`
  rejects when it fails: with a `ConfigError` carrying the issues, or with a
  redacted copy of what the schema threw (see
  [config errors](./security.md#config-errors)). A controller then records a failed attempt and
  validates again at its next one, and `ready` becomes that validation's
  promise.
- `summon`: optional. The summon facet. With an asynchronous schema it is a
  stand-in until `ready` resolves: its calls wait for the config, and
  reading its `capabilities` before then throws a `ConfigError`.
- `execute`: optional. The [execute facet](#executefacet), a stand-in the
  same way under an asynchronous schema: a remote worker waits for the
  config before its first request.
- `describe`: `() => facts`: the definition's facts, less any holding a
  declared secret's value. `{}` until the config is validated.
- `validate`: `(options?) => Promise<ProviderCheck[]>`: runs the definition's
  preflight once the config is ready, or answers `[]` without one.
  `options.signal` aborts it.
- `[CONFIGURED_PROVIDER]`: its brand, `true`: an own enumerable key, so a
  spread of a configured provider keeps it.

### `COMPUTE_PROVIDER`

The brand symbol on a provider, `Symbol.for("@bunnery/jobs/compute-provider")`,
so two copies of @bunnery/jobs in one tree recognise each other's providers.

### `CONFIGURED_PROVIDER`

The brand symbol on a configured provider,
`Symbol.for("@bunnery/jobs/configured-provider")`. A hand-built
object without it is refused as a summoner; a spread of a real one keeps it.

### `ProviderSetupContext`

What a facet factory receives once, when the provider is configured.

- `api`: the versions the host negotiated, per facet: the lower of the
  provider's minor and the host's. A provider written for a newer minor can
  degrade here.
- `hostVersion`: the host's @bunnery/jobs version, for diagnostics only. Branch on
  `api`, never on this.
- `logger`: a logger bound to the provider, redacting its declared secrets.

### `ProviderCallContext`

What every facet call receives.

- `signal`: aborted when the call's timeout passes: a summon's
  `summonTimeout`, an execute call's remaining attempt time. Pass it to every
  platform call.
- `logger`: a logger bound to the queue and the attempt, redacting the
  declared secrets and the usual credential shapes.
- `fetch`: the `fetch` to use for every platform call. The global one, except
  under the conformance kit, which routes and records through it: a provider
  calling the global `fetch` fails the kit.
- `now`: the host's clock.

### `SummonFacet`

What the controller calls.

- `capabilities`: a [`SummonCapabilities`](#summoncapabilities), read once,
  when the controller is built.
- `summon`: `(request, ctx) => Promise<SummonResult>`: starts compute for one
  attempt. Answers a result when the platform answered normally, and throws a
  [`ProviderError`](#providererror) when it did not. Anything else thrown is
  treated as `transient`.
- `preflight`: optional (summon `0.3`). `(request) => void`: checks the
  platform's own limits on what a summon sends, before anything is
  summoned. Called once when the controller binds the facet (built, or
  adopting a provider whose config validates later), with a sample request
  whose arguments are as long as every attempt's, without `demand`,
  `demands` or `reason`. A throw refuses the policy
  with a `ConfigError`, `The summoner refused this policy: <message>`.
  Synchronous, and it calls no platform; `summon` checks again, throwing a
  `misconfigured` `ProviderError`.
- `release`: optional. `(request, ctx) => Promise<void>`: sets a scale-style
  platform's count, usually to `0`. Required for style `"scale"`. Never called
  while an attempt is pending or the circuit is open. Throw an `auth` or
  `misconfigured` `ProviderError` for a refusal the operator must fix: it opens
  the circuit at once, with detail `release:<code>`. Any other throw is retried
  at the next idle check.
- `status`: optional. `(handles, ctx) => Promise<UnitStatus[]>`: what the
  platform says about units it started. Asked once when an attempt is
  declared lost; the `detail` of the first unit that has one becomes the
  attempt's detail.
- `cancel`: optional. `(handles, ctx) => Promise<void>`: stops units, best
  effort. Called for a lost attempt whose unit is still pending.

### `SummonCapabilities`

What a summon facet declares about its platform. The controller reads these
instead of knowing platforms by name; a malformed set is a `ConfigError` when
the provider is configured.

- `style`: `"launch"` starts new units (a race can double up, so the marker
  is claimed first); `"scale"` sets a count, idempotently, and needs
  `release`; `"wake"` starts one of a fixed pool, like launch with
  `maxWorkers` clamped to `poolSize`.
- `dedupe`: how the platform dedupes a retried call, a
  [`SummonDedupe`](#summondedupe).
- `passes`: how per-attempt values reach the process: `"argv"`, or `"none"`
  when the unit's command line is fixed. With `"none"` an attempt is released
  by a live worker that started at most 5 s before it, not by id. `"lookup"`
  (summon `0.3`): the command line is fixed too, deployed once with the
  policy's static arguments (`summonStaticArgs`), and the unit looks its
  attempt id up at boot (`lookupSummon`), so attempts are released by id. The
  request's `argv` is still built and handed to `summon()`, to compare with
  the platform's fixed one rather than send. A controller refuses
  `"lookup"` below summon `0.3` and for a shared unit of one queue, and holds
  the summoner to one pending attempt (`maxPending` 1).
- `bootBudgetMs`: how long an attempt counts as a worker on its way, by
  default. `SummonPolicy.bootBudget` overrides it.
- `shutdown`: `{ signal, graceMs, graceMaxMs? }`: the stop signal
  (`"SIGTERM"`, `"SIGINT"`, or `"none"` for in-invocation, whose summon
  arguments then ask for `--bun-jobs-summon-mode=in-invocation`), the grace after
  it (passed to the worker as `--bun-jobs-summon-grace-ms`), and the most the
  platform allows the grace to be raised to. A grace below `runSummoned`'s
  7,000 ms `shutdownBuffer` logs one `warn` per controller.
- `maxLifetimeMs`: the platform's cap on one unit's life, or `null` for none
  known. A policy `maxLifetime` above it is a `ConfigError`; a policy that
  sets none takes it when it is under the default hour.
- `enforcesLifetime`: whether the facet maps `request.maxLifetimeMs` onto the
  platform's cap.
- `maxCountPerCall`: optional. The most units one call may start; `count` is
  clamped to it.
- `poolSize`: optional. For `"wake"`: how many units the pool has.
  `maxWorkers` above it is clamped, with a `warn`.
- `isolation`: optional. How isolated the units are, a
  [`SummonIsolation`](#summonisolation). Absent means none: an ordinary
  process, its jobs sharing it, open egress. Declare only what the platform
  enforces; a policy's `requireIsolation` is checked against it.

A queue's summon status shows `shutdown` and `bootBudgetMs` as the
platform's (`summoner.capabilities`), beside the policy it resolved
(`status().policy`): the policy has no shutdown of its own, and its
`bootBudget` is `bootBudgetMs` unless the policy set one.

### `SummonIsolation`

How isolated a summon facet's units are, as it declares it. The controller
checks a policy's `requireIsolation` against it when it binds the facet.

- `boundary`: the boundary around each unit's code, an
  [`IsolationBoundary`](#isolationboundary).
- `perJob`: whether each job gets a boundary of its own (`true`), or the
  jobs a unit runs share one (`false`).
- `egress`: what a unit may reach on the network, an
  [`IsolationEgress`](#isolationegress).

### `IsolationBoundary`

The boundary around a unit's code, weakest first. `microvm` and `vm` rank
the same.

- `none`: an ordinary process on a shared kernel.
- `container`: a container: its own namespaces and cgroups, the host's
  kernel.
- `gvisor`: a gVisor sandbox: a user-space kernel between the code and the
  host's.
- `microvm`: a microVM (Firecracker, Cloud Hypervisor): a kernel of its own
  on a small virtual machine.
- `vm`: a full virtual machine.

### `IsolationEgress`

What a unit may reach on the network, strictest first.

- `none`: nothing.
- `restricted`: only destinations the platform allows.
- `open`: anything.

### `SummonDedupe`

How a platform dedupes a retried call, by `kind`:

- `kind`: `"token"` (a request token the platform remembers), `"name"` (a
  name it will not create twice) or `"none"` (the marker's compare-and-set is
  the whole guard).
- `maxLength`: `"token"` and `"name"`: the longest key it accepts.
  `request.dedupeKey` is clipped to fit.
- `charset`: `"token"` and `"name"`: the characters it accepts, as a
  character-class body, e.g. `"A-Za-z0-9-"`.
- `scope`: `"token"`: what the token is unique within, e.g. `"cluster"`.
- `ttlMs`: `"token"`, optional: how long the platform remembers it.
- `strict`: `"token"`: whether a same-token request with different
  parameters is an error. When `true`, send nothing that is not a function of
  the request's `id`: never `demand` or `reason`.

### `SummonRequest`

Everything a summoner is told about one attempt. Everything in it but
`demand`, `demands` and `reason` is a pure function of `id`, so a retried
call is identical.

- `namespace`: the queue's namespace.
- `queue`: the queue that needs a worker; for a unit serving several queues,
  the first of `queues`.
- `queues`: optional in the type, always set by the controller (summon
  `0.2`). Every queue the unit is for, in the policy's order: `[queue]` for
  one queue. Read it as `request.queues ?? [request.queue]`. A provider needs
  none of it: the queues reach the unit in `argv`.
- `group`: optional (summon `0.2`). The summon group the unit is started
  for: set for a shared unit, of one queue too, and never for a per-queue
  controller.
- `id`: the attempt's id. Never repeated, even after the queue's state is
  purged. Reaches the worker in `argv` and comes back on its record, which is
  how the attempt is released.
- `dedupeKey`: `id` clipped to the declared `dedupe.maxLength` and
  `dedupe.charset` (64 characters of `[A-Za-z0-9-]` when none is declared).
  Send it wherever the platform offers idempotency.
- `count`: how many workers a launch-style summoner should start, at least
  `1`.
- `target`: for a scale-style summoner, the count the platform should run
  after this call.
- `demand`: the [`QueueDemand`](#queuedemand) reading that prompted the
  attempt. It varies between readings: never send it to a strict platform.
  For a unit serving several queues, the most-starved queue's.
- `demands`: optional (summon `0.2`). For a unit serving several queues,
  every queue's reading, keyed by queue. Varies like `demand`.
- `reason`: why the check ran, a [`SummonReason`](#summonreason). Like
  `demand`, not a function of `id`.
- `env`: the policy's static environment. Never identity: an environment
  leaks to every descendant.
- `argv`: the attempt's identity as `--bun-jobs-summon-*=` arguments: pass
  them to the process **whole and in order**. The only channel for identity.
  A unit serving several queues gets one `--bun-jobs-summon-queue=` per
  queue, so never dedupe arguments or key them by flag; the conformance kit's
  `summon.argv.round-trip` checks it. At most 8 KiB, counting one separator
  per argument: a controller whose arguments would be longer is refused at
  construction.
- `maxLifetimeMs`: how long the worker may live: the policy's `maxLifetime`.

### `SummonResult`

What `summon()` answers when the platform answered normally, by `status`:

- `status`: `"started"` (the platform is starting compute), `"deduped"` (its
  token says this attempt already ran), `"already-running"` (the unit was
  up: counts as served), `"unavailable"` (it declined without an error: no
  capacity, a quota, an inactive function), or `"at-capacity"` (summon
  `0.3`: the provider is at its own ceiling, such as a pool at its most
  instances; not a failure).
- `handles`: the platform's identifiers for what it started: required for
  `"started"`, optional for `"deduped"` and `"already-running"`. Stored,
  emitted and served **unredacted**: never a credential (a pre-signed URL, a
  token-bearing id).
- `reason`: `"unavailable"` (required) and `"at-capacity"` (optional): a
  short, secret-free reason, served to API clients.
- `retryAfterMs`: `"unavailable"` and `"at-capacity"`, optional: try no
  sooner than this. Ignored unless a finite number of 0 or more, and clamped
  to the larger of `backoff.max` and `circuit.resetAfter`. For
  `"at-capacity"` it defaults to the policy's `cooldown`.

An `"at-capacity"` answer removes the attempt and gives back its hour, day
and group budget; failures, backoff and the circuit stay as they were, and
`onSummonFailed` is not called. Until `capacityUntil` passes, a check skips
with `at-capacity` unless forced; a release or `reset()` clears it. Return it
only when the setup context's `api.summon` is `"0.3"` or later: an older
host does not know it and would count the attempt lost, so throw a
`throttled` `ProviderError` there instead.

### `SummonReleaseRequest`

What a scale-style summoner's `release` is asked to do. **`queues` plus
`group` identify the unit:** a release names the queues, in order, and the
group of the `SummonRequest` that summoned the unit.

- `namespace`: the queue's namespace.
- `queue`: the queue; for a unit serving several queues, the first of
  `queues`.
- `queues`: optional in the type, always set by the controller (summon
  `0.2`). Every queue the unit serves: `[queue]` for one queue. Read it as
  `request.queues ?? [request.queue]`.
- `group`: optional (summon `0.2`). The unit's summon group: set for a
  shared unit, of one queue too, exactly when its `SummonRequest` carried
  one.
- `target`: the count to set; `0` scales to zero.

### `SummonReason`

Why a check ran:

- `add`: a job was added through a queue the controller is attached to.
- `event`: another process published an event on the queue.
- `poll`: the poll timer.
- `schedule`: a scheduled check: nothing in @bunnery/jobs uses it, for a caller's
  own `check({ reason: "schedule" })` from a cron or a scheduled function.
- `manual`: `check()`'s default, and "summon now" on the management API.
- `timer`: a delayed job added here came due.

### `QueueDemand`

A queue's demand at one instant, as the controller read it.

- `at`: the instant it describes.
- `paused`: whether claiming is paused; a paused queue demands nothing.
- `waiting`: jobs waiting.
- `dueNow`: delayed jobs, and retries, whose time has come.
- `stalled`: active jobs whose worker died holding them.
- `active`: active jobs, lapsed or not.
- `workers`: live workers on the queue, parked and paused ones included.
- `nextDueAt`: the earliest time a job comes due, or `null`.
- `demand`: `waiting + dueNow + stalled`, or `0` when paused: work a worker
  could claim now.
- `outstanding`: `demand` plus the active jobs that are not stalled, or `0`
  when paused.
- `capped`: whether a count reached the cap, so the figures are lower
  bounds.
- `exact`: `false` when the driver has no `countDemand` and the figures are
  approximate: right as a trigger, not as a count.

### `UnitStatus`

One unit, as the platform reports it to `status()`.

- `handle`: the handle `summon` returned for it.
- `state`: `"pending"`, `"running"`, `"exited"`, `"failed"`, or `"unknown"`
  when the platform no longer knows the handle.
- `exitCode`: optional. Its exit code, when the platform says.
- `detail`: optional. A short, secret-free platform reason
  (`"CannotPullContainerError"`, `"OOMKilled"`): the lost attempt's detail.
  Redacted and cut to 128 characters, and served to API clients.

### `ExecuteFacet`

How a provider carries a remote worker's requests to its executor. The
worker builds each request, signs it and verifies each answer; the facet
only moves the bytes, so it can fail to deliver an outcome but never change
one. Usually made with [`exchangeTransport`](#exchangetransport).

- `capabilities`: a [`TransportCapabilities`](#transportcapabilities),
  checked when the provider is configured.
- `send`: optional, required for the exchange shape. `(request, ctx) =>
  Promise<Response>`: sends one request, **already signed**, and returns the
  response. Its body and its `bun-jobs-*` headers must reach the executor
  unchanged; add the platform's own headers. Return the executor's non-2xx
  answers as they are; throw a [`ProviderError`](#providererror) only when
  the *platform* did not answer normally. Its kind decides what the worker
  does: `auth` and `misconfigured` open the worker's circuit breaker at
  once (and `misconfigured` calls `locate()` again on the next try),
  `transient` and `quota` are a transport failure counted toward it,
  `throttled` is waited out (`retryAfterMs`) without counting, and
  `conflict` is counted and logged as a provider bug. Anything else thrown
  counts as `transient`, with one `warn` per process.
- `locate`: optional. `(ctx) => Promise<ExecuteEndpoint>`: finds the
  endpoint when the config names one rather than giving a URL. Called
  before the first request and after a `misconfigured` error. With it, the
  remote worker's target takes no `url`.
- `runtime`: optional. The package entry the executor side uses, for the
  docs and the UI. Never imported by the host.
- `open`: optional, required for the session shape. `(ctx) =>
  Promise<DuplexSession>`: opens one long-lived two-way channel to the
  executor (a [`DuplexSession`](#duplexsession)), given an
  [`ExecuteOpenContext`](#executeopencontext). The worker holds the
  target's `sessions` of them open and sends every operation over them; the
  frames are signed by the worker, so the facet only carries them. A
  session facet has no `send`.
- `listen`: optional, required for a session whose `direction` is
  `"reverse"`, and refused with any other. `(ctx) =>
  AsyncIterable<DuplexSession>`: listens for executors that dial in, and
  yields one [`DuplexSession`](#duplexsession) per connection as it
  arrives, until `ctx.signal` aborts, when it closes the listener. It gets
  an [`ExecuteOpenContext`](#executeopencontext) whose `endpoint.url` is
  the target's `listen` address, whose `tls` is the listener's, and whose
  `headers` are empty. The executor sends `hello` first on each channel,
  and the worker verifies it before anything else crosses. A throw from the
  iterator is logged, and the worker listens again with backoff, from 1 s
  to 30 s. A reverse facet has no `open`.
- `probe`: optional. `(ctx) => Promise<PlatformProbe>`: asks the platform
  itself whether it is up (a [`PlatformProbe`](#platformprobe)). Called only
  when the target's `health.probePlatform` is `true`, on its readiness
  interval; its answer is shown on the Workers page and never decides where
  work goes. A throw is shown as `ok: false` with its message, redacted of
  the provider's secrets.

### `DuplexSession`

One open two-way channel, from a session facet's `open()`. Each frame is a
whole protocol frame: the facet keeps frame boundaries and never splits or
joins them.

- `label`: a secret-free name for this channel, for logs and the Workers
  page.
- `send`: `(frame) => Promise<void>`: sends one frame (UTF-8 bytes of a
  text frame). Resolves once the transport has taken it; rejects once the
  channel is closed.
- `frames`: an async iterable of the frames the executor sends, in order.
  It ends when the channel closes.
- `closed`: resolves with a [`TransportClose`](#transportclose) once the
  channel has closed, from either side or by dropping. Never rejects.
- `close`: `(options?) => Promise<void>`: closes the channel on purpose,
  with an optional `code` and `reason` the other side sees.
- `bufferedBytes`: `() => number`: the bytes sent and not yet written to the
  wire, which the worker reads to slow down before the transport's buffer
  grows.
- `reconnect`: optional. `() => Promise<DuplexSession>`: a fresh channel to
  the same executor, for a transport that can resume one it lost.

### `TransportClose`

How a [`DuplexSession`](#duplexsession) closed.

- `clean`: `true` when either side closed it on purpose; `false` when it
  dropped.
- `code`: optional. The close code, a number (a WebSocket's) or a protocol
  code such as `"DRAINING"`.
- `reason`: optional. The close reason, secret-free.

### `ExecuteOpenContext`

What `open()` receives: a [`ProviderCallContext`](#providercallcontext)
plus these.

- `kind`: `"job"`: the channel carries a remote worker's attempts.
- `endpoint`: the [`ExecuteEndpoint`](#executeendpoint) to connect to.
- `headers`: the headers to send with the request that opens the channel,
  when it opens with one (a WebSocket upgrade): the target's own `headers`,
  `bun-jobs-protocol`, a fresh `bun-jobs-id` and its `bun-jobs-signature`.
  Signed for this open alone: the executor refuses them after 300 seconds,
  or a second time. A facet that opens no HTTP request ignores them.
- `tls`: optional. The target's `tls` options (`ca`, `serverName`,
  `cert`, `key`), for a transport that opens its own connection rather
  than going through `ctx.fetch`.

### `PlatformProbe`

The platform's answer to `probe()`.

- `ok`: whether the platform reports itself up.
- `detail`: optional. What it said, secret-free (it is redacted again of the
  provider's declared secrets before it is stored).
- `latencyMs`: optional. How long the probe took, in ms. Defaults to the
  time the call took.

### `TransportCapabilities`

What a transport declares, read instead of knowing transports by name. The
worker takes the smaller of each limit and the executor's own, logging one
`warn` per endpoint when the transport's is more than 10% below the
executor's, and refuses what cannot fit before sending it.

- `binding`: the binding it implements, `"http"` or a plugin's own id: 1-32
  lowercase letters, digits and dashes. The worker record's
  `remote.binding`.
- `shape`: `"exchange"` (one request, one response, through `send`) or
  `"session"` (a long-lived two-way channel, through `open`). A session is
  `duplex: true`.
- `direction`: `"forward"` (the worker dials), `"reverse"` (the executor
  dials in) or `"brokered"` (both dial a broker). An exchange is
  `"forward"`. A session dialled forward or through a broker has `open`; a
  reverse one has `listen` instead, and is used by a target that gives
  `listen`.
- `streaming`: whether the executor can send while an attempt runs.
- `duplex`: whether the worker can send mid-attempt on the same channel.
  `false` for an exchange.
- `ordered`: whether messages arrive in the order sent.
- `reliable`: whether every message arrives exactly once or the call fails.
- `flowControl`: whether the transport has flow control of its own.
- `maxFrameBytes`: the largest frame, in bytes; an exchange's
  `maxMessageBytes`.
- `maxMessageBytes`: the largest request, in bytes. A larger one fails with
  `RemoteMessageTooLargeError` before it is sent.
- `encoding`: `"text"` or `"binary"`.
- `confidential`: whether the path is encrypted and integrity-protected
  itself (TLS end to end, loopback). Requests are signed either way; declare
  `false` when in doubt.
- `resumable`: whether a dropped channel can be resumed. `false` for an
  exchange.
- `maxDurationMs`: the longest one attempt may take on this path, in ms.
- `maxConcurrency`: optional. The platform's in-flight cap: the worker keeps
  its attempts in flight under it.
- `idleTimeoutMs`: optional. The shortest idle timeout known on the path, in
  ms.

### `ExecuteEndpoint`

Where requests go, from the target's `url` or `locate()`.

- `url`: the URL to reach. `http:` and `ws:` only to a loopback address, and
  never with credentials in it.
- `label`: optional. A secret-free name for the Workers page and logs, e.g.
  `"lambda:reports@eu-west-1"`. Defaults to the URL's origin.

### `ExecuteCallContext`

What `send` receives: a [`ProviderCallContext`](#providercallcontext) plus
these.

- `kind`: `"job"`: a job attempt, sent by a remote worker.
- `endpoint`: the [`ExecuteEndpoint`](#executeendpoint) the request is
  addressed to.
- `op`: the protocol operation (`"handshake"`, `"invoke"`, `"cancel"`, and
  others as the protocol grows), for logs and routing. Never branch on it to
  change what is sent.

### `exchangeTransport`

`exchangeTransport(options)` makes an exchange-shaped
[`ExecuteFacet`](#executefacet), filling the fields every request/response
transport shares: forward, ordered, reliable, with flow control, text,
neither duplex nor resumable, `maxFrameBytes` equal to `maxMessageBytes`.
It throws a `ConfigError` for a `send` that is not a function, a malformed
binding or a limit that is not a positive whole number.

```ts
import {
  defineComputeProvider,
  exchangeTransport,
  toStandardSchema,
} from "@bunnery/jobs/provider";

interface AcmeConfig {
  url: string;
  token: string;
}

export const acmeInvoke = defineComputeProvider({
  name: "@acme/bun-jobs-provider-acme-invoke",
  version: "1.0.0",
  kind: "acme-invoke",
  apiVersion: { core: "0.1", execute: "0.1" },
  config: toStandardSchema<AcmeConfig>((input) => ({
    value: input as AcmeConfig,
  })),
  secrets: ["token"],
  execute: (config) =>
    exchangeTransport({
      binding: "acme-invoke",
      maxDurationMs: 15 * 60_000,
      maxMessageBytes: 6 * 1024 * 1024,
      confidential: true,
      locate: async () => ({ url: config.url }),
      send: async (request, ctx) => {
        request.headers.set("authorization", `Bearer ${config.token}`);
        return await ctx.fetch(request, {
          redirect: "manual",
          signal: ctx.signal,
        });
      },
    }),
});
```

### `ExchangeTransportOptions`

What [`exchangeTransport`](#exchangetransport) takes.

- `send`: sends one already-signed request. See
  [`ExecuteFacet`](#executefacet).
- `binding`: the binding id.
- `maxDurationMs`: the longest one attempt may take, in ms.
- `maxMessageBytes`: the largest request, in bytes.
- `streaming`: optional, default `false`.
- `confidential`: optional, default `false`.
- `maxConcurrency`: optional. The platform's in-flight cap.
- `idleTimeoutMs`: optional. The shortest idle timeout on the path, in ms.
- `locate`: optional. Finds the endpoint.
- `runtime`: optional. The executor side's package entry, informative.

### `ProviderCheck`

One finding of a `validate()` preflight.

- `id`: a stable id, e.g. `"credentials"`, `"cluster-exists"`.
- `status`: `"pass"`, `"warn"` (it works, but something is off) or `"fail"`.
- `detail`: optional. A short explanation. `validate()` returns it to the
  code that called it unredacted; only `POST /providers/:id/validate` redacts
  and caps it before serving it. Write it secret-free either way.

### `ProviderError`

`new ProviderError(message, kind, options?)`: what a provider throws when
the platform did not answer normally. A `JobsError` whose `code` is
`PROVIDER_<KIND>` (`PROVIDER_THROTTLED`, …). `options` takes
`platformCode`, `status`, `retryAfterMs` and `cause`. A `kind` that is not a
[`ProviderErrorKind`](#providererrorkind) is a `ConfigError`. Recognised by
shape too, so one from another copy of the package counts.

- `kind`: how the controller treats the failure.
- `platformCode`: optional. The platform's own error code
  (`"ThrottlingException"`): the attempt's detail when it is code-shaped,
  `[A-Za-z0-9_.:-]{1,64}`. **Served to API clients: never a credential.** See
  [the attempt's detail](./security.md#the-attempts-detail).
- `status`: optional. The platform's HTTP status. Dropped unless a finite
  number.
- `retryAfterMs`: optional. Try no sooner than this. Honoured for
  `throttled` and `quota`; dropped unless a finite number of 0 or more, and
  rounded up to a whole ms.

### `ProviderErrorKind`

How a platform failure is treated:

- `transient`: a network error, a 5xx. Outcome `failed`, counted toward the
  circuit, the usual backoff. Anything thrown that is not a `ProviderError`
  is treated this way, and a provider made with `defineComputeProvider` then
  logs one `warn` per process.
- `throttled`: a 429 or a rate limit. Outcome `unavailable`, **not** counted
  toward the circuit, backoff at least `retryAfterMs`.
- `quota`: an account or regional limit. Outcome `unavailable`, counted,
  backoff at least `retryAfterMs`.
- `auth`: credentials missing, expired or rejected. Outcome `failed`, and the
  circuit opens **at once**, with an `error` naming the provider.
- `misconfigured`: the config names something that is not there or is
  invalid. As `auth`.
- `conflict`: the platform refused a request as inconsistent with an earlier
  one under the same token: the request was not a pure function of its key, a
  bug in the provider. Outcome `failed`, counted, with an `error`.

### `JobsError`

The base class of everything @bunnery/jobs throws, re-exported so a provider can
recognise one.

- `code`: a stable identifier for the failure, e.g. `"CONFIG"`,
  `"PROVIDER_AUTH"`.
- `context`: optional. Extra detail about the failure, safe to log.

### `ConfigError`

A `JobsError` with code `"CONFIG"`: an option is missing, malformed or
contradictory. Thrown for a malformed definition, an invalid config and a
malformed facet.

### `toStandardSchema`

@bunnery/common's helper, re-exported: wraps a plain validate function, sync or
async, as a Standard Schema, so a provider needs no validation library. The
starter template's config uses it.

### `StandardSchemaV1`

The [Standard Schema](https://standardschema.dev) type, re-exported from
@bunnery/common: what `ComputeProviderDefinition.config` accepts.

### `Logger`

@bunnery/common's structured logger, re-exported: what the contexts' `logger` is.
Six levels, each `(message, fields?)`, plus `child()` and
`isLevelEnabled()`.

### `LoggerLike`

@bunnery/common's type, re-exported: anything accepted where a logger is asked for
(a `Logger`, a sink function, pino, winston and others).

### `LogLevel`

@bunnery/common's type, re-exported: one log level.

### `localCompute`

The first-party provider for **this host**: each unit is a child process,
`bun <entry> [...args] --bun-jobs-summon-*=…`, started with `Bun.spawn`.
Written on this entry alone, like any third-party provider. Name
`@bunnery/jobs:local`, kind `local`. The user guide's
[Summoning on this host](./user-guide.md#summoning-on-this-host-localcompute)
shows it in use.

`localCompute(options)` takes [`LocalComputeOptions`](#localcomputeoptions)
and validates them at once, with no I/O: a malformed option is a
`ConfigError` naming it. What it declares:

| Capability | Value |
|---|---|
| `style` | `"launch"` |
| `dedupe` | `{ kind: "token", maxLength: 64, charset: "A-Za-z0-9-", scope: "instance", ttlMs: 3_600_000, strict: false }`: remembered per configured instance, so two `localCompute(…)` calls never share a token |
| `passes` | `"argv"` |
| `bootBudgetMs` | `bootBudget`, default `30_000` |
| `shutdown` | `{ signal, graceMs }` from `shutdown`, default `SIGTERM` and `10_000` |
| `maxLifetimeMs` | `maxLifetime`, default `null` |
| `enforcesLifetime` | `true`: at the request's `maxLifetimeMs` the unit's process group gets the stop signal, and `SIGKILL` after the grace |
| `maxCountPerCall` | `maxUnits` |

- **`summon`** starts `min(count, free units)`, and answers `unavailable`
  (reason `max-units: N of N running`) when none is free: the host answered
  normally, so it is not a `ProviderError`, and the controller counts it as
  it would a `quota` error. Once a host signal has arrived, for the rest of
  the process (even when an app listener keeps the host alive), it starts
  nothing and answers `unavailable` (reason `host-shutdown: the host is
  stopping`). A missing or unreadable entry, a missing `cwd`, and a `bun` or
  `cgroup` that cannot be used are `misconfigured`, with the errno as
  `platformCode` (`ENOENT`, `EACCES`); a spawn short of a resource
  (`EAGAIN`, `EMFILE`, `ENOMEM`), a unit cgroup that already exists
  (`EEXIST`: a leftover, never removed, since this process did not make it)
  or a failure with no errno is `transient`. A call
  whose signal has aborted rejects and starts nothing, and a `count` under 1
  is a `ConfigError` (the controller never asks for one).
- **Every unit is spawned detached**, as the leader of a process group of
  its own, and with `cgroup` set, in a cgroup of its own inside it: a stop
  signal or a `SIGKILL` goes to the whole group (only while the unit is
  alive, since a reaped unit's group id may be reused), and a `SIGKILL` also
  to its cgroup (`cgroup.kill`, Linux 5.14+). What a unit starts in its own
  group is stopped with it: when a stopped unit exits inside its grace, its
  group is sent `SIGKILL` at once, so a child that ignores the stop signal
  does not outlive it. With a cgroup, so is what it starts in a new
  session, and what it leaves behind when it exits; without one, a process
  that left the group, or one a unit leaves behind when it exits on its own,
  is beyond reach: **use `cgroup` for jobs that run tools of their own**.
  A handle is `local-<pid>-<nonce>-<n>`, the nonce random per host process,
  so neither a handle nor a unit cgroup is ever a previous host's. Detached, a unit no
  longer receives the terminal's Ctrl-C or `SIGHUP` with the host: the
  host's signal guard forwards a stop instead.
- **`status`** answers `running` while the process lives; `exited` with code
  `0`, or with `143`/`137` and detail `cancelled` or `host-shutdown` when
  this host stopped it; otherwise `failed` with the code and, as detail,
  `max-lifetime` when its lifetime timer fired, else its last stderr line
  (200 characters at most), else the signal (`SIGKILL`) or `exit <code>`.
  `unknown` for a handle this instance did not start, or one of more than
  256 exited units ago.
- **`cancel`** sends the unit's group the stop signal, then `SIGKILL` (and
  its cgroup's `cgroup.kill`) after the grace, and resolves once every unit
  has exited; an abort ends the wait, not the escalation. After a unit has
  exited it sends nothing.
- **The signal guard**: while a unit runs, the host's `exit` kills every
  unit's group, and a host `SIGINT`, `SIGTERM` or `SIGHUP` sends each unit
  its stop signal and `SIGKILL` after its grace. When no other listener has
  the signal, the guard owns its default action: the host waits for its
  units (at most the longest grace: **Ctrl-C becomes a wait of up to
  `graceMs`**), then raises the signal again and ends as it would have.
  Otherwise the host's own listener decides when it ends. The listeners are
  installed only while a unit runs; an uncaught throw or an unhandled
  rejection ends the host through `exit`, so its units go too.
- **A host killed outright leaves its units running.** A `SIGKILL`ed or
  OOM-killed host runs no guard: its units go on consuming the queue until
  `runSummoned`'s idle exit or their deadline, a restarted host's `maxUnits`
  does not count them, and, detached, they also miss the terminal's `SIGHUP`
  when it closes. A check of the parent's death is a planned follow-up.
- **`describe()`** facts: `host`, `pid` (the host's), `maxUnits`, `entry`,
  `runtime`, `env` (the mode, never a value), `output` (its kind), and
  `cgroup` when set.
- **`validate()`** checks `cwd`, `entry` (a readable file), `bun` (runs
  `bun --version` the way a unit starts, in a cgroup of its own inside the
  configured one, when one is set), `cgroup` (fails when no unit's cgroup
  can be made or joined there),
  `output` (with `{ file }`: the file, or its directory, can be written; it
  creates nothing), `capacity` (a `warn` when every unit is busy), and
  `isolation` (always a `warn`: a unit is not a sandbox). It starts no unit.
  At run time, an output file that cannot be opened or written logs one
  `warn` per configured instance, and the unit runs on.

### `LocalComputeOptions`

What `localCompute` takes.

- `entry`: the worker script each unit runs, which builds its worker with
  `summonedFromArgs()` and runs it with `runSummoned`. An absolute path, a
  `file:` URL (`new URL("./worker.ts", import.meta.url)`) or its string form
  (`import.meta.resolve("./worker.ts")`), or a path relative to `cwd`.
- `cwd`: optional. The units' working directory. Defaults to the host's
  `process.cwd()` when configured.
- `args`: optional. Arguments for the script after `entry` and before the
  summon arguments, which come last so nothing here overrides them.
- `bun`: optional. The `bun` executable. Defaults to `process.execPath`.
- `env`: optional. The same name and shape as the child-process target's:
  an object (the default, `{}`) gives these literal values over the
  allowlist [`CHILD_BASE_ENV`](#child_base_env) and `passEnv`, copied from
  the live `process.env` (`Bun.spawn` with no `env` would pass the one the
  host started with); a value of `undefined` removes a variable the
  allowlist would copy. `"inherit"` gives the host's whole live
  environment. The summon policy's `env` is added on top; `BUN_JOBS_CHILD`
  is always removed. Under the allowlist a unit runs with `--no-env-file`,
  since Bun would otherwise load a `.env` from its `cwd`.
- `passEnv`: optional. Names of host variables to copy, at each spawn,
  beyond the allowlist; one the host lacks is skipped. A `ConfigError` beside
  `env: "inherit"`.
- `maxUnits`: optional. The most units this configured instance runs at
  once: its capacity, shared by every queue it summons for. Defaults to
  `os.availableParallelism()`.
- `bootBudget`: optional. The declared boot budget, in ms. Defaults to
  `30_000`.
- `maxLifetime`: optional. A cap on any unit's life, in ms, declared as the
  platform's: a policy `maxLifetime` above it is a `ConfigError`. Defaults
  to `null`, no cap of its own.
- `shutdown`: optional. `{ signal, graceMs }`: the stop signal, `"SIGTERM"`
  (default) or `"SIGINT"`, and the grace before `SIGKILL`, default `10_000`.
- `output`: optional. Where a unit's stdout and stderr go: `"inherit"`
  (default, the host's, line by line), `"ignore"`, `{ file }` (appended,
  relative to `cwd`), or `{ logger }` (each line, stdout at `info`, stderr at
  `warn`, bound with `unit`). Stderr is read in every case, for `status()`.
- `cgroup`: optional. An existing cgroup directory the units start under
  (Linux only: elsewhere a `ConfigError`, since Bun would ignore it, and so
  is a path that is not a cgroup v2 directory, one with no
  `cgroup.controllers`, checked when configured): each
  gets a cgroup of its own inside it, removed when it
  exits, so the limits on this one (`memory.max`, `pids.max`, `cpu.max`)
  bind all the units together, and every process a unit starts stays where
  stopping it kills it. Without root it must sit in a subtree delegated to the
  user (systemd's `user@<uid>.service`); a root-owned one fails with
  `EACCES`.

### `LocalComputeConfig`

The validated config the facets receive, every default filled in.

- `entry`: the worker script, absolute.
- `cwd`: the working directory, absolute.
- `args`: the script's extra arguments.
- `bun`: the `bun` executable.
- `env`: `"inherit"`, or the literal values (`undefined` removes one).
- `passEnv`: the host variables copied beyond the allowlist.
- `maxUnits`: the most units at once.
- `bootBudgetMs`: the boot budget.
- `maxLifetimeMs`: the cap on a unit's life, or `null`.
- `signal`: the stop signal.
- `graceMs`: the grace before `SIGKILL`.
- `output`: a [`LocalComputeOutput`](#localcomputeoutput).
- `cgroup`: optional. The cgroup directory, absolute.

### `LocalComputeOutput`

Where a unit's output goes, validated.

- `kind`: `"inherit"`, `"ignore"`, `"file"` or `"logger"`.
- `path`: `"file"` only. The file, absolute.
- `logger`: `"logger"` only. The resolved `Logger`.

### `removeCgroupTree`

`removeCgroupTree(path)`: removes a cgroup v2 directory and every cgroup
below it, **deepest first**, since a cgroup with a child cannot be removed
and a process inside one can make cgroups of its own there. For a provider
that gives each unit a cgroup of its own, as `localCompute` and the
`child-process` target do.

It **never kills, only removes**: a cgroup still holding a process is busy
(`EBUSY`) and stays, with everything above it. So write `"1"` to its
`cgroup.kill` first (Linux 5.14+; it reaches every cgroup below too), and
call this again while the killed processes are reaped. It answers `true`
once `path` is gone (removed now, or never there) and `false` when
something kept it (a busy cgroup, a permission, an unreadable directory),
for the caller to retry within a budget of its own.

Since it deletes directories, it **refuses what is not a cgroup**: a `path`
that is not absolute (`""`, `"."` included), or a directory with no
`cgroup.procs` file, throws a `ConfigError` before anything is removed.
That is its only throw.

### `CHILD_BASE_ENV`

The host variables a child process gets by default, re-exported from the
package root: the allowlist both `localCompute`'s units and the
`child-process` worker target start from. `PATH`, `HOME`, `TMPDIR`, `TMP`,
`TEMP`, `LANG`, `LANGUAGE`, `LC_ALL`, `LC_CTYPE`, `TZ`, `TERM`, `NO_COLOR`,
`FORCE_COLOR`, `NODE_ENV`, `NODE_EXTRA_CA_CERTS`, `SSL_CERT_FILE`,
`SSL_CERT_DIR`, and Windows' `SYSTEMROOT`, `WINDIR`, `COMSPEC`, `PATHEXT`,
`USERPROFILE`, `APPDATA` and `LOCALAPPDATA`. The proxy variables are left out
(their URLs can hold a password): ask for them with `passEnv`. See
[Hardening a child process](../../README.md#hardening-a-child-process).

## `@bunnery/jobs/provider/testing`

The conformance kits: they test a provider's summon facet
(`runProviderConformance` over `fakePlatform`) and its execute facet
(`runExecuteConformance` over `fakeExecutePlatform`) with no credentials,
against a fake of its platform. They import no test runner. Passing means
the provider behaves correctly against its own fake: not that the platform
behaves as the fake does.

### `runProviderConformance`

`runProviderConformance(provider, options)`: runs every check against the
fake and answers a [`ConformanceReport`](#conformancereport). It never
throws for a failing provider; pass the report to `assertConformance`.

`provider` is a `ComputeProvider` (configured here with `options.config`,
and again with a canary wherever a declared secret path holds a string in
that config), or a `Summoner` (from `defineSummoner`, or a provider already
configured, whose config checks are then skipped). The secrets check looks
for the canaries and for every declared secret's validated value of 8
characters or more, as the controller redacts it, so a secret the schema
derives that leaks fails it too; a leak is labelled by its declared path. A
shorter one, or one that is not a string, is not looked for by value (it is
not redacted either), and the check's detail appends "; N declared
secret(s) under 8 characters are not redacted, so not checked by value" or
"; N declared secret(s) are not strings, so not checked by value". A string at a declared path is replaced
by a canary whatever its length, and the canary is looked for.

The report lists the groups in a fixed order: identity, config,
capabilities, routing, purity, dedupe, concurrency, errors, capacity,
timeouts, scale,
status, lifetime, describe, validate, secrets, the argument round trip, the
handoff to a real worker process (with, last in the group, the shared
handoff: one unit for two queues), and two controllers in two processes
racing for one backlog. They do not run in that order.

**The argument round trip** (`summon.argv.round-trip`) sends a request for a
unit serving three queues, repeating `--bun-jobs-summon-queue=`, and needs
every argument of `request.argv` to reach the unit's process in order (the
platform may add arguments of its own around them, but not drop or reorder
one), and `summonedFromArgs()` there to read the three queues and the group.
It is a `must` for a provider declaring summon `0.2` or later, and a
`should` (a warning, `ok` stays true) for one declaring `0.1`, so a provider
that conformed before still does. On a scale platform the kit then releases
the unit it summoned, naming its queues and group, back to the count before;
a release that throws fails the check. It is skipped under `passes: "none"`
and `"lookup"`,
and when a scale or wake platform answers `already-running` and starts no
unit; a launch platform answering that fails it, since a launch starts a
unit per attempt.

**The at-capacity checks** run only when the fake declares
`limits.maxUnits`, the most units the platform runs at once, and its routes
answer a start beyond it the way the platform does when it is full. The kit
puts the fake at its ceiling (it starts units until `maxUnits` are live, for
a launch provider and a lookup pool, or asks another scale provider for a
target of `maxUnits + 1`) and summons once more:

- **The version gate** (`summon.capacity.version-gate`): configured at summon `0.2` (the provider's
  own facet when it declares an older summon version), the provider must not
  answer `at-capacity`, which a controller of that version does not know.
  Below `0.3`, throw a `throttled` `ProviderError` for the ceiling. Skipped
  for a summoner built by hand, which the kit cannot configure at another
  version.
- **No cost** (`summon.capacity.no-cost`): a real controller's check meets the ceiling, and
  an `at-capacity` answer must leave the hourly and daily budget, the
  failure count, the backoff and the circuit as they were, and record a
  `capacityUntil` ahead; the next check must be skipped with
  `"at-capacity"` and send the platform nothing. Skipped for a provider that
  negotiated a summon version below `0.3`, and when the provider answered
  the ceiling some other way (a `throttled` error is a correct answer too).

**The shared handoff** (`summon.handoff.shared-unit`, a `should`) runs the
handoff once more for a summon group's shared unit: it seeds the queues
`work` and `work.b`, builds a `SummonController` over both with
`group: { name: "conformance", unit: "shared" }`, and needs the one unit it
summons through the provider to register on both queues (one `registered`
event, not a partial one), drain both and exit 0; on a scale platform the
controller's release must then name both queues. The unit runs
[`CONFORMANCE_WORKER`](#conformance_worker), which builds a worker for each
queue its arguments name. It is skipped, with the reason, under
`passes: "none"` and for a provider that negotiated summon `0.1` (a
controller refuses a shared unit for either), and when
`summon.handoff.released` did not pass, since it builds on the one-queue
handoff. Any other failure is a warning (`ok` stays true), whose detail
names the stage (`summon`, `registration`, `drain`, `release`) and, for a
unit that served some of its queues only, which ones it missed.

**Under `passes: "lookup"`** the kit runs the handoffs through the fake as
a pool: the fake's `deploy` learns each policy's static arguments first, and
the kit's worker looks its attempt up (`lookupSummon`) and runs
`until-stopped`, ending when the release stops it. The one-queue handoff
restarts the unit as it boots, with no id, and the new one must look the
attempt up and register (`summon.handoff.released` then reads "by the id a
restarted unit looked up"). The shared handoff runs an always-on worker on
`work` that is not the pool's, and fails a provider whose platform count
after the first summon is not the attempt's `count`: a pool sizes from its
own count, never from `request.target`, which counts that worker.
`summon.scale.target-idempotent` checks the lookup rule instead of a set
count: two summons of `count: 2` raise the count by 4 (capped by
`limits.maxUnits` when declared) and never lower it.

**Some `must` checks skip, and a skip leaves `ok` true.** A report can be
`ok` with these not run, so read its skips:

- with no `invalidConfigs` given, `summon.config.rejects-invalid`;
- when the provider declares no secrets, `summon.secrets.no-leak`;
- when the provider has no `validate()`, all three validate checks:
  `summon.validate.healthy`, `summon.validate.auth-fails` and
  `summon.validate.starts-nothing`;
- when the fake declares no `limits`, the `should` check
  `summon.capabilities.platform-limits`;
- and, when the fake declares no `limits.maxUnits`, both at-capacity checks:
  `summon.capacity.version-gate` and `summon.capacity.no-cost`.

The timeouts group briefly replaces the global timer functions with counting
wrappers (about 2 s, always restored).

#### Self-hosted providers

With `platform: "none"`, the kit knows units only by the handles `summon`
answers and by what `status()` says of them:

- **skipped**, each with the detail `no platform: …`, since each reads a
  fake: `summon.capabilities.platform-limits`,
  `summon.purity.identical-requests`, `summon.dedupe.token-is-key`, every
  `summon.errors.*` and `summon.capacity.*` check, `summon.validate.auth-fails` and
  `summon.validate.starts-nothing`;
- **routing** is skipped when the provider never calls `ctx.fetch`, and
  **fails** when it does: a provider with a platform API needs its fake;
- **dedupe and concurrency** count distinct handles;
- **timeouts**: a call whose signal has already aborted must reject within
  a second and start nothing, and a call that answers must leave no timer;
- **status**: `cancel` is proven by `status()` no longer reporting the unit
  `pending` or `running` (skipped without `status()`);
- **lifetime**, when the provider declares `enforcesLifetime`: a unit of the
  fixture worker that ignores its deadline and its stop signal, summoned
  with `maxLifetimeMs` 1500, must be ended within that plus the declared
  grace and 5 s, as `status()` reports (skipped when that wait would pass
  60 s);
- **the handoff** needs the provider configured to start
  [`CONFORMANCE_WORKER`](#conformance_worker), and `status()`, through which
  it follows the unit to a clean exit. The worker's test settings reach it
  as `request.env` (the policy's `env`), so the provider must pass
  `request.env` to its units, as it must `request.argv`;
- every unit a call started is cancelled when the run ends.

### `ConformanceOptions`

What `runProviderConformance` takes beside the provider.

- `config`: optional. A config pointing at the fake. Ignored for a
  `Summoner`.
- `invalidConfigs`: optional. Configs the schema must reject, each
  `{ config, path }` with the dotted path its issue should name. Without
  them, the `must` check `summon.config.rejects-invalid` is skipped.
- `platform`: the fake, from `fakePlatform()`; give each run a fresh one,
  since the kit reads every request it received. Or `"none"` for a
  **self-hosted** provider, one with no platform API that starts its units
  itself (`localCompute`): see [Self-hosted providers](#self-hosted-providers).
  Required either way, so a forgotten fake does not compile.
- `skip`: optional. Checks to skip, each `{ id, reason }`; the reason is
  printed in the report.
- `driver`: optional. The backend for the handoff and the race: one several
  processes share. Defaults to a SQLite file in a temporary directory,
  removed after; the memory driver is refused.

### `assertConformance`

`assertConformance(report)`: throws a `JobsError` (`CONFORMANCE_FAILED`)
naming the failed checks, with the rendered report as its message, when
`report.ok` is false. A `should` warning, a skip and a pass never throw.

### `ConformanceReport`

A kit run, printable as a checklist.

- `subject`: the provider, as `name@version`.
- `apiVersion`: the API versions it declared, and the host's.
- `checks`: every [`ConformanceCheck`](#conformancecheck), in a fixed order.
- `ok`: `true` when no `must` check failed.
- `toMarkdown`: `() => string`: the report as a Markdown checklist, headed
  "tested against a fake".

### `ConformanceCheck`

One check's outcome.

- `id`: a stable id, e.g. `"summon.dedupe.same-key-one-unit"`; its second
  segment is the group.
- `level`: `"must"` checks fail the report; `"should"` checks warn.
- `status`: `"pass"`, `"fail"`, `"warn"` (a failed `should`) or `"skip"`
  (inapplicable to the declared capabilities, skipped by the caller, or
  depending on a check that failed).
- `detail`: optional. What was expected and what was seen.

### `fakePlatform`

`fakePlatform(routes, options?)`: serves a fake of a platform's control API
with `Bun.serve` on port 0, and does the bookkeeping: units, a token memory,
fault injection and the request log the kit reads. So a fake for a new
platform is its routes and its error bodies. A route key is
`"METHOD /path"` or `"/path"` (any method), in `Bun.serve`'s route syntax:
`:name` segments arrive on `request.params`. Close it after the test.

### `FakePlatformOptions`

What `fakePlatform` takes beside its routes.

- `limits`: optional. The platform's real limits: `maxDurationMs`,
  `maxRequestBytes`, `tokenMaxLength`, `maxUnits`. The `should` check
  `summon.capabilities.platform-limits` compares `dedupe.maxLength` with
  `tokenMaxLength` and `maxLifetimeMs` with `maxDurationMs`, and warns on a
  mismatch; `maxRequestBytes` is not checked. Without `limits`, that check is
  skipped. `maxUnits`, a positive whole number (`fakePlatform` throws a
  `ConfigError` otherwise), is the most units the platform runs at once: the
  fake's routes answer a start beyond it as the platform does when full
  (they read `state.count`), and the at-capacity checks run only with it.
  It is a test value, not the platform's real limit: the kit's other checks
  start units and leave them live (16 calls at once in the concurrency
  group), and a ceiling under what they start fails them. 40 leaves room for
  a provider that starts one unit per call.
- `faults`: optional. How the platform answers each fault, by
  [`FakeFault`](#fakefault) (all but `"slow"`): a function of the request and
  `{ retryAfterMs }` answering the platform's own status, body and headers. A
  fault without one gets a generic rendering: `transient` 503, `throttled`
  429 and `quota` 403 (both with `Retry-After`), `auth` 401,
  `misconfigured` 404 and `conflict` 409, each with a body
  `{ "error": { "code", "message" } }`, and `capacity-200` a 200 with no
  units and a failure.
- `deploy`: optional. `(argv) => void`, a lookup platform's deploy step:
  under `passes: "lookup"` the kit calls it with the static arguments of
  each controller it builds and of its own direct requests, before using
  them, as a user deploys a pool once per policy. A lookup provider's fake
  needs it: `runProviderConformance` throws a `ConfigError` naming it when
  it is missing. Unused otherwise.

### `FakeRoute`

`(request, state) => Response | Promise<Response>`: one route of a fake, with
its [`FakePlatformState`](#fakeplatformstate).

### `FakePlatform`

A running fake.

- `url`: where it listens. The kit routes `ctx.fetch` here.
- `inject`: `(fault, options?) => void`: makes the next call(s) fail the way
  the platform fails for this fault. `options.times` defaults to `1`;
  `options.retryAfterMs` (default `1_000`) is the wait a `throttled` or
  `quota` answer asks for. `"slow"` holds the response until the caller
  aborts.
- `units`: `() => Promise<FakeUnit[]>`: the units started so far.
- `onStart`: sets what starts a unit's process (the kit's handoff check sets
  it); `undefined` clears it. Units started with none stay `"pending"`.
- `limits`: optional. The limits it was given.
- `deploy`: optional. `(argv) => void`: a lookup platform's deployed command
  line, the static arguments its units start with, which its pool reads
  answer. It is given as an option.
- `close`: `() => Promise<void>`: stops the server, releases held responses
  and stops every unit.

### `FakePlatformState`

What a route receives beside the request: the fake's bookkeeping.

- `url`: where the fake listens.
- `start`: `(start: FakeUnitStart & { token? }) => FakeUnit`: starts one
  unit, as the platform would. With a `token`, remembers it for `recall`.
- `recall`: `(token) => FakeUnit[] | undefined`: the units an earlier request
  with this token started, or `undefined` for a new token. The kit's dedupe
  checks read the tokens passed here and to `start`.
- `unit`: `(handle) => FakeUnit | undefined`: one unit.
- `units`: every unit started so far, in order.
- `stop`: `(handle) => boolean`: stops a unit (it becomes `"exited"`);
  `false` for an unknown handle.
- `count`: how many units are pending or running: a scale platform's count.
- `scale`: `(target) => FakeUnit[]`: starts or stops units until `target` are
  live, and answers the live ones.

### `FakeUnit`

One unit the fake started.

- `handle`: its handle: `unit-1`, `unit-2`, …
- `env`: the environment it was given.
- `argv`: the arguments it was given.
- `state`: `"pending"`, `"running"` (the kit's worker is up for it) or
  `"exited"`.

### `FakeUnitStart`

What a unit is started with.

- `argv`: optional. Its arguments, as the platform received them.
- `env`: optional. Its environment.

### `FakeFault`

The faults a fake reproduces, for `inject` and `FakePlatformOptions.faults`:

- `transient`: a 5xx.
- `throttled`: a rate limit, with a wait.
- `quota`: an account limit, with a wait.
- `auth`: credentials rejected.
- `misconfigured`: something the config names is not there.
- `conflict`: a token reused with other parameters.
- `capacity-200`: "no capacity", answered with a 200.
- `slow`: no answer until the caller aborts.

### `runExecuteConformance`

`runExecuteConformance(provider, options)`: the kit for an execute facet.
It runs the facet against a [`fakeExecutePlatform`](#fakeexecuteplatform),
whose far side is a real remote executor, and answers a
[`ConformanceReport`](#conformancereport). The facet only carries bytes:
every request the kit hands it is already signed, and every answer is
verified. So the checks ask four things:

- do the bytes arrive unchanged both ways (a tampered answer must be caught)?
- do the executor's non-2xx answers come back as responses, while the
  platform's own failures become `ProviderError`s of the right kind?
- is what the facet declares true of the platform?
- does an abort stop the call, does a `streaming: true` facet stream, and
  do calls run side by side under `maxConcurrency`?

Its checks, in report order, all `must` but the last:

- config: `execute.config.accepts`;
- shape: `execute.shape.members`;
- locate: `execute.locate.answers`;
- bytes: `execute.bytes.unchanged` and `execute.bytes.near-limit`;
- response: `execute.response.unchanged` and
  `execute.response.tamper-visible`;
- statuses: `execute.statuses.executor-answers` and
  `execute.statuses.platform-failures`;
- limits: `execute.limits.declared` and `execute.limits.abort`;
- streaming: `execute.streaming.live`;
- concurrency: `execute.concurrency.in-flight`;
- probe: `execute.probe.answers`, a `should`.

Some checks skip, each with its reason:

- the config check, for a provider already configured;
- the locate check, for a facet with no `locate`;
- the probe check, for one with no `probe`;
- the exchange checks, for a session-shaped facet;
- the platform-failure check, for a `passThrough` platform;
- the declared-limits check, for a fake given no `limits`.

`provider` is a `ComputeProvider`, configured here with `options.config`,
or a configured provider. It never throws for a failing provider; pass the
report to `assertConformance`. It throws a `ConfigError` when `platform` is
missing, or when `provider` is neither of those.

### `ExecuteConformanceOptions`

What `runExecuteConformance` takes beside the provider.

- `config`: optional. The config to configure the provider with, pointing
  at the fake's `url`. Ignored for a configured provider.
- `platform`: the fake, from `fakeExecutePlatform()`; give each run a fresh
  one, and close it after.
- `skip`: optional. Checks to skip, each `{ id, reason }`; the reason is
  printed in the report.
- `timeoutMs`: optional. The longest one call may take, in ms. Defaults to
  `10_000`.

### `fakeExecutePlatform`

`fakeExecutePlatform(options?)`: starts a stand-in for the platform an
execute provider carries requests through, an HTTP server on a loopback
port in front of a real remote executor. The executor runs three job
names:

- an `echo` job answers its data;
- a `slow` job waits `data.ms` (200 by default) and stops on the
  attempt's signal;
- a `stream` job logs a line, then waits `data.ms` (400) before it
  answers.

Close it after the test.

### `FakeExecutePlatformOptions`

What `fakeExecutePlatform` takes.

- `unwrap`: optional. `(request) => Request | Promise<Request>`: turns a
  request as the platform receives it into the request the executor gets,
  the inverse of the provider's wrapping (an invoke API's payload unpacked
  into a `Request`, say). Defaults to the request as it came, for a
  platform that forwards HTTP.
- `wrap`: optional. `(response, request) => Response | Promise<Response>`:
  turns the executor's response into what the platform sends back.
  Defaults to the response as it is.
- `limits`: optional. The platform's real `maxDurationMs`,
  `maxMessageBytes` and `maxConcurrency`, which the facet's declared limits
  must not exceed. Without them, `execute.limits.declared` is skipped.
- `faults`: optional. How the platform answers each of its own failures, by
  [`ExecuteFault`](#executefault): a function of the request answering the
  platform's own status, headers and body. A fault without one gets a
  generic rendering: `auth` 403, `throttled` 429 with `Retry-After: 1`,
  `misconfigured` 404 and `transient` 503, each with a JSON body
  `{ "error": { "code", "message" } }`.
- `executorMaxBodyBytes`: optional. The executor's own body cap, in bytes.
  Defaults to 1 MiB.
- `passThrough`: optional. `true` when the platform is the executor's own
  HTTP endpoint, reached directly: it then has no failures of its own, and
  `execute.statuses.platform-failures` is skipped. Defaults to `false`.

### `FakeExecutePlatform`

A running fake execute platform.

- `url`: where it listens: give it to the provider's config as the
  platform's address.
- `secret`: the secret the executor behind it verifies with.
- `limits`: the platform's limits, as given (`{}` when none were).
- `executorMaxBodyBytes`: the executor's body cap, in bytes.
- `passThrough`: whether the platform is the executor's own endpoint.
- `inject`: `(fault, times?) => void`: makes the next call(s) fail the way
  the platform itself fails. `times` defaults to `1`.
- `answer`: `(status, times?) => void`: makes the next call(s) answer with
  this status as the executor would, with a problem body.
- `tamper`: `(times?) => void`: flips one byte of the next answer's body on
  its way back.
- `requests`: `() => ExecuteRequestRecord[]`: every request received, in
  order.
- `responses`: `() => ExecuteResponseRecord[]`: every answer the executor
  gave, in order.
- `peakInFlight`: `() => number`: the most requests the executor held at
  once.
- `close`: `() => Promise<void>`: stops the server.

### `ExecuteRequestRecord`

One request the fake received.

- `url`: the URL it was sent to.
- `headers`: its headers, as the executor received them.
- `body`: its body, as the executor received it.
- `faulted`: whether a fault answered it, rather than the executor.

### `ExecuteResponseRecord`

One answer the executor gave, before the platform wrapped it.

- `status`: its status.
- `body`: optional. Its body, when it was read whole (not a stream).

### `ExecuteFault`

The platform's own failures a fake execute platform answers with, for
`inject` and `FakeExecutePlatformOptions.faults`, and the `ProviderError`
kind each must become:

- `auth`: credentials rejected.
- `throttled`: a rate limit, with a wait.
- `misconfigured`: something the config names is not there.
- `transient`: a failure worth retrying.

### `CONFORMANCE_WORKER`

The kit's fixture worker, an absolute path: what a self-hosted provider must
be configured to start, e.g.
`runProviderConformance(localCompute, { config: { entry: CONFORMANCE_WORKER }, platform: "none" })`.
It reads its summon arguments from `argv` and its test settings from the
environment the kit passes as the policy's `env`; with none (the kit's
direct calls), it runs on the memory driver and exits once idle.

It runs one worker per queue its arguments name, as a shared unit's entry
must, so the shared handoff needs nothing more from a self-hosted provider
than passing `request.argv` whole:

```ts
import { BunJobs, runSummoned, summonedFromArgs } from "@bunnery/jobs";

const summon = summonedFromArgs();
const jobs = new BunJobs({ namespace: summon?.namespace ?? "app" });
const workers = (summon?.queues ?? ["work"]).map((name) =>
  jobs.worker(name, async () => {}, { summon }),
);
// One worker alone, as the one-queue recipe; a shared unit's together.
await (workers.length === 1
  ? runSummoned(workers[0]!, { idleFor: 1_000 })
  : runSummoned(workers, { idleFor: 1_000 }));
```

## `@bunnery/jobs/provider/auth`

What a provider signs its platform calls with, with no SDK and no
dependency: AWS Signature Version 4 and AWS's credential chain, and Google
Cloud's and Azure's access tokens. The first-party providers use exactly
these. Bun only. Public at `0.x`, like
the rest of this API: frozen when the provider core reaches `1.0`.

### `signAwsRequest`

`signAwsRequest(request, options)`: signs a `Request` with AWS Signature
Version 4, for any service but S3, and answers a signed copy: its headers
plus `x-amz-date`, `x-amz-security-token` (for temporary credentials) and
`authorization`. The body is read from a clone, so the request given stays
unread. Every header it carries is signed except `user-agent`, `expect`,
`connection` and `x-amzn-trace-id`, which the HTTP client or a proxy may
change. The path is signed as it goes on the wire, normalised and encoded
once more, as AWS asks of every service but S3. It runs on WebCrypto, and
is held to AWS's published signing test vectors.

### `SignAwsRequestOptions`

What `signAwsRequest` signs with.

- `credentials`: the [`AwsCredentials`](#awscredentials) to sign with.
- `region`: the region the request goes to, e.g. `"eu-west-1"`.
- `service`: the service's signing name, e.g. `"ecs"`, `"lambda"`, `"sts"`.
- `now`: optional. The signing time. Defaults to now; AWS refuses a
  signature more than 5 minutes off its clock.

### `AwsCredentials`

An access key, its secret, and for temporary credentials their token.

- `accessKeyId`: the access key id.
- `secretAccessKey`: the secret. Never logged and never sent: only
  signatures made with it are.
- `sessionToken`: optional. A role's session token, sent as
  `x-amz-security-token`.
- `expiresAt`: optional. When temporary credentials expire. Absent for
  long-lived keys.

### `resolveAwsCredentials`

`resolveAwsCredentials(source?)`: answers
[`AwsCredentials`](#awscredentials) from a source, or, given none, from
the chain the AWS SDKs use, in their order:

1. `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY`, with
   `AWS_SESSION_TOKEN` when set;
2. a web identity (EKS IRSA): `AWS_WEB_IDENTITY_TOKEN_FILE` and
   `AWS_ROLE_ARN`, exchanged with STS `AssumeRoleWithWebIdentity`
   (`AWS_ROLE_SESSION_NAME` names the session);
3. the container endpoint: an ECS task role
   (`AWS_CONTAINER_CREDENTIALS_RELATIVE_URI`) or EKS Pod Identity
   (`AWS_CONTAINER_CREDENTIALS_FULL_URI`, with
   `AWS_CONTAINER_AUTHORIZATION_TOKEN_FILE` or
   `AWS_CONTAINER_AUTHORIZATION_TOKEN`);
4. EC2's instance profile through IMDSv2, unless
   `AWS_EC2_METADATA_DISABLED` is `true` (`AWS_EC2_METADATA_SERVICE_ENDPOINT`
   moves it). Each metadata call gives up after 1 s.

STS is called at `AWS_REGION`'s (or `AWS_DEFAULT_REGION`'s) endpoint, and
at the global one when neither is set. Temporary credentials are cached and
refreshed five minutes before they expire, and concurrent calls share one
resolution; a failed one is not cached. It rejects with a `ProviderError`:
`auth` when nothing yields credentials (its message names what to set) or
STS refuses (its `platformCode` is STS's code), `throttled` when STS
throttles. No message carries a secret.

### `AwsCredentialSource`

Where credentials come from: one of

- an [`AwsCredentials`](#awscredentials), used as given;
- a function returning them (or a promise of them), called each time
  they are needed, so it caches its own;
- `assumeRole`: an object `{ assumeRole: { roleArn, externalId?,
  sessionName?, credentials? } }`, for STS `AssumeRole` signed with
  `credentials` (another source; the chain by default), for a summoner in
  one account starting work in another. `sessionName` defaults to
  `"bunnery-jobs"`. Cached per source object.

### `resolveGoogleToken`

`resolveGoogleToken(source?)`: answers a Google Cloud OAuth access token,
scope `https://www.googleapis.com/auth/cloud-platform`, from a source, or,
given none, from:

1. the service-account key file `GOOGLE_APPLICATION_CREDENTIALS` names. A
   file of any other `type` (an `authorized_user` file, an external
   account) is refused;
2. the metadata server of the Compute Engine VM, Cloud Run service or GKE
   pod it runs on, `metadata.google.internal` (`GCE_METADATA_HOST` moves
   it), asked with `Metadata-Flavor: Google`. The call gives up after 1 s.

A key is signed into a JWT bearer grant (RS256, on WebCrypto, checked
against `node:crypto`), posted to the key's `token_uri`
(`https://oauth2.googleapis.com/token` by default). Tokens are cached per
source and refreshed five minutes before they expire, and concurrent calls
share one fetch; a failed one is not cached. It rejects with a
`ProviderError`: `auth` when nothing yields a token or Google refuses it
(its `platformCode` is the OAuth `error`), `throttled` on a `429`,
`transient` on a `5xx` or no answer. No message carries a key or a token.

### `GoogleTokenSource`

Where a Google token comes from: one of

- a service-account key's fields: `client_email`, `private_key` (PKCS #8,
  PEM-encoded, as Google's key files hold it), and optional `token_uri` and
  `type` (`"service_account"`). A parsed key file is one. Cached per object;
- `metadata`: `{ metadata: true }`, the metadata server alone, failing
  when it does not answer;
- a function returning a token (or a promise of one), called each time, so
  it caches its own.

### `resolveAzureToken`

`resolveAzureToken(source?)`: answers an Azure Resource Manager access token
(resource `https://management.azure.com/`) from a source, or, given none,
from the chain Azure's own libraries use, in their order:

1. a client secret: `AZURE_TENANT_ID`, `AZURE_CLIENT_ID` and
   `AZURE_CLIENT_SECRET`;
2. a federated token: `AZURE_TENANT_ID`, `AZURE_CLIENT_ID` and
   `AZURE_FEDERATED_TOKEN_FILE` (AKS workload identity), the file read again
   for every new token, since it rotates;
3. a managed identity: the platform's `IDENTITY_ENDPOINT` with
   `IDENTITY_HEADER` (Container Apps, App Service), else IMDS
   (`169.254.169.254`, giving up after 1 s). A user-assigned identity when
   `AZURE_CLIENT_ID` is set.

Entra ID is `https://login.microsoftonline.com` unless `AZURE_AUTHORITY_HOST`
names a sovereign cloud's. Caching, sharing and failures are as for
`resolveGoogleToken`, the `platformCode` being Entra ID's `error`. No message
carries a secret or a token.

### `AzureTokenSource`

Where an Azure token comes from: one of

- a service principal's secret, `{ tenantId, clientId, clientSecret }`;
- a federated token another system writes,
  `{ tenantId, clientId, federatedTokenFile }`;
- `managedIdentity`: `{ managedIdentity: true }` for the system-assigned
  identity, or `{ managedIdentity: { clientId } }` for a user-assigned one;
- a function returning a token (or a promise of one), called each time, so
  it caches its own.

Cached per source object.

## `@bunnery/jobs/summon`

The summon controller and the worker's side of a summon. Everything here is
also exported from the package root. The provider types it re-exports are
documented under `./provider` above.

### `defineSummoner`

`defineSummoner(options)`: a summoner from a plain function, for a platform
with no provider plugin. It builds an anonymous provider (`name` `"custom:"
+ kind`, version `"0.0.0"`) whose summon facet wraps `invoke`. A bare
function in `SummonPolicy.summoner` is shorthand for `defineSummoner({ invoke
})`. It never logs the plugin warnings (experimental API, unmapped throw).

### `DefineSummonerOptions`

What `defineSummoner` takes.

- `kind`: optional. The kind for logs and the UI, `[a-z0-9-]{1,24}`.
  Defaults to `"custom"`.
- `style`: optional. `"launch"` (default), `"scale"` or `"wake"`.
- `bootBudget`: optional. The in-flight TTL. Defaults to `180_000`.
- `passes`: optional. `"argv"` (default) or `"none"`.
- `dedupe`: optional. A [`SummonDedupe`](#summondedupe). Defaults to
  `{ kind: "none" }`.
- `shutdown`: optional. The stop signal and grace. Defaults to
  `{ signal: "SIGTERM", graceMs: 10_000 }`.
- `invoke`: a [`SummonerFunction`](#summonerfunction): starts compute.
  Returning nothing counts as `{ status: "started", handles: [] }`.
- `release`: optional. Required for `"scale"`: sets the count.
- `describe`: optional. `() => facts` for the UI. `{ kind }` is always
  included.

### `Summoner`

What `SummonPolicy.summoner` accepts: a
[`ConfiguredProvider`](#configuredprovider) with a summon facet, made by
`defineSummoner` or by calling a provider with its config. It carries the
brand, so a hand-built object literal is refused; a spread of a real one (to
wrap its facet) is accepted.

- `summon`: the [`SummonFacet`](#summonfacet) the controller calls.

### `SummonerFunction`

`(request, ctx) => Promise<SummonResult | void>`: a summoner written as a
function.

### `SummonPolicy`

How a queue is summoned for: the value of `BunJobsOptions.summon[queue]`, and
the base of `SummonControllerOptions`. The package README's
[summon policy](../../README.md#summon-policy) table has the defaults.

- `summoner`: a `Summoner`, or a bare `SummonerFunction`.
- `triggers`: optional. `{ onAdd?, events?, poll?, debounce? }`: what makes
  the controller check.
- `bootBudget`: optional. How long an attempt counts as a worker on its way.
  Defaults to the summoner's `bootBudgetMs`.
- `maxWorkers`: optional. The most summoned workers at once. Defaults to `1`.
- `jobsPerWorker`: optional. Outstanding jobs per worker before another is
  wanted. Defaults to `Infinity`.
- `maxPending`: optional. The most unregistered attempts at once. Defaults to
  `maxWorkers`.
- `cooldown`: optional. The least time between two attempts. Defaults to
  `10_000`.
- `backoff`: optional. `{ initial?, max? }`: the wait after a failure,
  doubling. Defaults to `30_000` and `900_000`.
- `circuit`: optional. `{ failures?, resetAfter? }`: when to stop after
  repeated failures, and for how long. Defaults to `5` and `900_000`.
- `budget`: optional. `{ perHour?, perDay? }`: attempts per queue. Defaults
  to `30` and `300`. `false` turns it off: no limit and no
  `budget-exhausted`, though attempts are still counted. The counts live in
  the queue's shared state, so a smaller limit meets the counts a larger one
  left; `controller.reset({ budget: true })` clears them. An attempt whose
  provider was never called (its `ready` failed) is not counted, unless a
  reset cleared its count first. An attempt whose answer could not be
  recorded (other controllers won every write) is announced only when it is
  settled, once, as `lost`: one failure then, and its count kept. Off by
  default in a `group` with a budget: set it to apply a per-queue ceiling on
  top of the group's.
- `maxLifetime`: optional. The longest a summoned worker may live. Defaults
  to `3_600_000`.
- `servedBy`: optional. `"any-worker"` (default) or `"summoned-only"`.
- `requireIsolation`: optional. The least isolation the summoner must
  declare (`SummonCapabilities.isolation`): an
  [`IsolationBoundary`](#isolationboundary), the weakest accepted, or
  `{ boundary, perJob?, egress? }`, where `perJob: true` asks for a boundary
  per job and `egress` the most open network access accepted. One that
  declares less is a `ConfigError` when the controller binds it: at
  construction, or, for a provider whose config validates asynchronously,
  when its facet is adopted, after which every check throws it and
  `summoner.readiness` is `"failed"`. Absent: none is required.
- `scaleDown`: optional. `{ after? }`: for `"scale"`, how long the queue must
  be idle before the count goes to `0`. Defaults to `300_000`.
- `summonTimeout`: optional. How long one call may take (its `signal` aborts
  then), how long an attempt waits for an asynchronous config's `ready`, and
  how long `close()` waits for events still publishing. Defaults to
  `30_000`.
- `env`: optional. Static environment for every request. Never identity.
- `fromSummoned`: optional. Whether the controller may run in a summoned
  process or a runner child. Defaults to `false`: there it is inert.
- `onSummonFailed`: optional. `(failure: `[`SummonFailure`](#summonfailure)`) => void | Promise<void>`,
  called — never awaited — when an attempt `failed`, was `lost` or found the
  platform `unavailable`, when the budget is exhausted, and once when the
  circuit opens (`circuit-open`, with `until`). Only the controller that
  decided the outcome calls it. A throw or rejection is logged at `warn`.
- `group`: optional. A [`SummonGroupOptions`](#summongroupoptions): share one
  budget with every controller naming the same group, in any process.

### `SummonGroupOptions`

`SummonPolicy.group`: a summon group's name and what its controllers share.
Each attempt is charged to the group before its queue's claim, and given
back when that claim is lost or the provider was never called, so racing
controllers never summon past the group's limit. Backoff, cooldown, the
circuit, `maxPending` and `maxWorkers` stay per queue. The package README's
[one budget for several queues](../../README.md#one-budget-for-several-queues-group)
has the rules.

- `name`: the group's name, a queue-name segment: the key its shared state
  is stored under in the namespace (`__win:summon-group:<name>`, under the
  reserved pseudo-queue `__bunjobs`). Renaming a group starts it afresh.
- `budget`: optional. `{ perHour?, perDay? }`: attempts per UTC hour and day
  across the group. Defaults to `30` and `300`. `false` keeps no group limit
  (attempts are still counted). With a group budget, a queue's own `budget`
  defaults to off.
- `circuit`: optional. `true` or `{ failures?, resetAfter? }` (defaulting to
  the policy's `circuit`): a circuit shared by the group, per provider
  `kind`, fed by every failure and registration of its queues; while open,
  no queue of the group using that kind is summoned for. Defaults to
  `false`. Each queue's own circuit still applies.
- `unit`: optional. `"per-queue"` (default): one controller per queue.
  `"shared"`: one controller for the group (`SummonControllerOptions.queues`),
  whose every unit runs a worker for each of its queues; its attempts,
  failures, backoff, circuit and budget live in the group's entry. Its
  circuit is always the entry's own (`circuit` is accepted and changes
  nothing); an open circuit that per-queue controllers of the group wrote in
  the entry for its `kind` holds it back too, until it closes or the unit's
  `reset()` closes it with its own. The policy's `budget` and this `budget`
  both apply: per period, the stricter limit. A shared unit refuses a
  provider that negotiated summon `0.1` and one that passes `"none"`.
  `BunJobsOptions.summon` builds one: an array entry's `queues` (or a
  record's one queue) become one controller, registered under each queue;
  its `overrides` take only `jobsPerWorker` and `maxWorkers`, and
  `jobs.summonController(queue, policy)` for one of its queues is a
  `ConfigError`.

### `SummonGroup`

A `SummonPolicy` written once for several queues: an entry of the array form
of `BunJobsOptions.summon` (not to be confused with
[`SummonGroupOptions`](#summongroupoptions), the policy's `group` field).
Shorthand, not a shared controller: it expands
into one `SummonController` per queue, each with its own marker, budget,
backoff and circuit (a group's `budget` applies to each queue; its `group`
is passed to each, which is how its queues share one budget). The package
README's [one policy for several queues](../../README.md#one-policy-for-several-queues)
has an example.

- `queues`: the queues it summons for: at least one, each named once across
  the whole option, or a `ConfigError` naming the queue.
- `overrides`: optional. Per-queue `Partial<SummonPolicy>` changes, keyed by
  a queue in `queues`, merged one level deep over the group's policy: a
  field where both hold a plain object (`triggers`, `backoff`, `circuit`,
  `budget`, `scaleDown`, `env`) is merged field by field; anything else,
  `summoner` always, replaces the group's value.

An entry whose policy is a shared unit (`group.unit: "shared"`) is the
exception: one controller for all of its `queues`, its `overrides` limited
to `jobsPerWorker` and `maxWorkers`.

### `SummonOption`

What `BunJobsOptions.summon` takes: `SummonPolicy` values keyed by queue
name, or an array of `SummonGroup`s and such records, mixed. Every form
expands to one `SummonController` per queue, except a shared unit
(`group.unit: "shared"`): one controller for an array entry's `queues`, or
for a record's one queue. One group's shared unit written twice is a
`ConfigError`.

### `SummonController`

`new SummonController(options)`: watches one queue and summons compute when
it has work and no worker. Every guard (attempts in flight, failures,
backoff, circuit, budget) lives in one queue-state entry written by
compare-and-set, so any number of controllers summon once per backlog. Emits
`summon` for every attempt that changes state, and publishes it through the
driver. Built by `jobs.summonController(queue)`, from
`BunJobsOptions.summon`, or directly.

- `queue`: the queue it watches; for a shared unit, the first of `queues`.
- `queues`: every queue it watches, in order, frozen: `[queue]`, or a shared
  unit's queues.
- `namespace`: the queue's namespace.
- `inert`: whether it is inert (built in a summoned process or runner child
  without `fromSummoned`, or it found a newer @bunnery/jobs's marker). An inert
  controller summons nothing.
- `check`: `(options?) => Promise<SummonCheckResult>`: runs one check now.
  `options.reason` names it (default `"manual"`); `options.force` skips the
  cooldown, never the circuit, the budget or the compare-and-set.
- `status`: `() => Promise<SummonStatus>`: the shared state plus this
  controller's policy. Writes nothing.
- `reset`: `(options?: { budget?, group? }) => Promise<void>`: clears
  failures, the loss streak, the backoff and an open circuit. Attempts in
  flight are kept. `budget: true` also clears the budget's counts;
  `group: true` closes the summon group's shared circuit for its kind, and
  with `budget: true` clears the group's counts too.
- `close`: `() => Promise<void>`: stops the triggers and waits for a check in
  flight, lost attempts being explained, and events still publishing, each
  bounded by `summonTimeout`. Idempotent.

### `SummonControllerOptions`

A [`SummonPolicy`](#summonpolicy) plus where the queue lives.

- `driver`: the driver the queue lives on: multi-process, with queue state
  and worker records, or a `ConfigError`.
- `namespace`: the queue's namespace.
- `queue`: the queue to watch. Exactly one of `queue` and `queues`.
- `queues`: a shared unit's queues, in order (`group.unit: "shared"`, which
  it requires): each named once. Exactly one of `queue` and `queues`.
- `overrides`: optional, a shared unit's only. Per-queue `jobsPerWorker` and
  `maxWorkers` (at most the policy's), keyed by a queue in `queues`; any
  other key is a `ConfigError` naming it.
- `logger`: optional. Any `LoggerLike`. Defaults to the package's logger,
  named `"summon"`.

### `SummonControllerEvents`

The events a controller emits locally.

- `summon`: `(event: SummonEventPayload) => void`: an attempt changed state.

### `SummonEventPayload`

The payload of a `summon` event, locally and across processes.

- `id`: the attempt's id; `""` for `budget-exhausted`, `released` and a
  refused release (`failed`, detail `release:<code>`).
- `outcome`: a [`SummonOutcomeKind`](#summonoutcomekind).
- `kind`: the summoner's kind.
- `count`: optional. How many workers it asked for.
- `handles`: optional. The platform's identifiers, when it returned some,
  never redacted. They travel through the backend; the management API
  withholds them unless `serialize.exposeSummonHandles` is on.
- `reason`: optional. Why the check that started it ran.
- `detail`: optional. The attempt's detail. See
  [the security page](./security.md#the-attempts-detail).
- `group`: optional. The summon group it was decided in: on every event of
  an attempt a grouped controller made, and on a `budget-exhausted` of the
  group's budget.
- `queues`: optional. A shared unit's queues, in order, on each of its
  events (absent for one queue). The event is published once on each of
  them.
- `eventId`: optional in the type, set on every event a controller emits:
  the event's own id (a UUIDv7), the same on the local event and on every
  published copy, so a shared unit's N copies dedupe by it. Absent on an
  event an older @bunnery/jobs published.
- `missing`: optional. On a shared unit's `registered` event with the
  detail `partial:<queues>`: those queues, as a list.

### `SummonCheckResult`

What one check did, by `action`:

- `action`: `"none"` (nothing needs a worker), `"skipped"` (a guard held the
  attempt back), `"summoned"` (an attempt was claimed and the summoner
  called) or `"released"` (a scale summoner was set to zero).
- `demand`: the reading it decided on; absent when the controller was closed
  or inert and read nothing.
- `reason`: `"skipped"` only: a [`SummonSkipReason`](#summonskipreason).
- `id`: `"summoned"` only: the attempt's id.
- `outcome`: `"summoned"` only: what the summoner answered, or `failed`.

### `SummonFailure`

What `SummonPolicy.onSummonFailed` is told: one failure, secret-free.

- `outcome`: a [`SummonFailureOutcome`](#summonfailureoutcome).
- `kind`: the summoner's kind.
- `namespace`: the queue's namespace.
- `queue`: the queue; for a shared unit, the first of `queues`.
- `queues`: optional. A shared unit's queues, in order; absent for one
  queue.
- `id`: optional. The attempt; for `circuit-open`, the one whose failure
  opened it. Absent for `budget-exhausted`.
- `reason`: optional. Why the check that made the call ran, for `failed` and
  `unavailable`.
- `detail`: optional. The detail the `summon` event and `status().last`
  carry; for `circuit-open`, the opening failure's.
- `at`: when the controller decided it, epoch ms.
- `until`: optional. For `circuit-open`: when the circuit closes, epoch ms.
- `group`: optional. For a `budget-exhausted` of a summon group's budget, or
  a `circuit-open` of its shared circuit: the group's name (and `budget` is
  the group's).
- `budget`: optional. For `budget-exhausted`: `{ hour, perHour, day, perDay }`.

### `SummonFailureOutcome`

What `onSummonFailed` is told about: `failed`, `lost`, `unavailable` and
`budget-exhausted` (as on the `summon` event), plus `circuit-open`, once per
opening, which no event carries.

### `SummonSkipReason`

Why a check did not summon:

- `served`: enough live workers serve the queue.
- `pending`: attempts on their way cover it, or `maxPending` is reached.
- `cooldown`: too soon after the last attempt.
- `backoff`: waiting out the backoff after a failure.
- `circuit-open`: too many failures, or an `auth` or `misconfigured` error.
- `budget`: a cost ceiling was reached.
- `at-capacity`: the provider answered `at-capacity`, and `capacityUntil` has
  not passed. `force` bypasses it.
- `contended`: another controller changed the shared state first.
- `closed`: the controller is closed.
- `inert`: the controller is inert.

### `SummonOutcomeKind`

What an attempt ended as, on the shared state and in events:

- `started`: the platform accepted it.
- `deduped`: the platform's token says it already ran.
- `already-running`: the unit was up; counts as served.
- `registered`: the summoned worker's record appeared.
- `unavailable`: the platform declined, or throttled, or is over quota.
- `at-capacity`: the provider is at its own ceiling: not a failure, its
  budget given back.
- `failed`: the call threw or timed out. A timeout (detail `timeout`) stays
  pending until it registers or is lost, since the unit may have started.
- `lost`: accepted, but no worker registered within the boot budget, or it
  died.
- `budget-exhausted`: a ceiling stopped it.
- `released`: a scale summoner was set back to zero.

### `SummonStatus`

What `status()` answers, and the status route serves.

- `queue`: the queue; for a shared unit, the first of `queues`.
- `queues`: optional. A shared unit's queues, in order; absent for one
  queue.
- `overlaps`: optional. Summon groups whose shared units also summon for
  these queues, as of the controller's last check (from the `summon.group`
  of live worker records, other than its own); absent when none.
- `local`: whether a controller runs in this process: always `true` from
  `status()`; `false` for a status the management API read from storage
  alone (no `summoner`, the limits the last claim persisted).
- `inert`: whether that controller is inert.
- `inertReason`: optional. `"summoned-process"` or `"newer-marker"`.
- `summoner`: optional; always present from `status()`. `{ provider,
  providerId?, readiness, capabilities?, facts }`: `providerId` is the
  configured instance's id in this process, `name@version~<n>`, which the
  management API's [provider routes](../../README.md#compute-provider-routes)
  take; `readiness` is `"ready"`, `"pending"` while the provider's config is
  still validating, or `"failed"` when that validation rejected or the
  controller refused the facet (its capabilities raised a `ConfigError`);
  `capabilities` only when ready; `facts` `{}` until the config is known.
- `pending`: the [`PendingSummon`](#pendingsummon)s in flight.
- `failures`: consecutive failed attempts, as backoff and the circuit read
  them.
- `backoffUntil`: optional. When the backoff ends.
- `capacityUntil`: optional. Until when the provider said it is at its own
  ceiling: no attempt before then unless forced.
- `circuitOpenUntil`: optional. When the circuit closes.
- `budget`: `{ hour, perHour?, day, perDay?, off?, hourResetsAt,
  dayResetsAt }`: attempts used this UTC hour and day, the limits (absent,
  with `off: true`, when the policy says `budget: false`), and when each
  window resets, epoch ms. `off` is also `true` when the queue sets no
  `budget` in a group with a budget.
- `last`: optional. The [`SummonLastOutcome`](#summonlastoutcome).
- `group`: optional. A [`SummonGroupStatus`](#summongroupstatus), when the
  controller is in a summon group.
- `policy`: optional; always present from `status()`. The
  [`SummonPolicyStatus`](#summonpolicystatus) the controller runs with.
  Absent on a status read from storage (`local: false`): the policy is never
  persisted.

### `SummonPolicyStatus`

The policy a controller runs with, as it resolved it: `status().policy`.
Every value in effect, defaults filled in; durations in ms. Field names are
the policy's option names, so a path in `explicit` is the field's path here,
except `group.circuit.*` (shown as `circuit.group`) and the budget (shown by
`SummonStatus.budget` and `group.budget`). Never an `env` value, a summoner,
or the provider's config; the platform's shutdown is
`summoner.capabilities.shutdown`, not a policy value.

- `triggers`: one [`SummonTriggerStatus`](#summontriggerstatus) per kind,
  in `onAdd`, `events`, `poll` order.
- `bootBudget`: optional. The policy's `bootBudget`, else the summoner's
  `capabilities.bootBudgetMs`; absent while the summoner is not ready and
  the policy set none.
- `maxWorkers`: the most summoned workers at once: after a wake pool's
  clamp once the summoner is ready, the configured value before it while it
  is not.
- `jobsPerWorker`: outstanding jobs per worker; `Infinity` for one worker
  regardless of depth (`null` on the management API).
- `maxPending`: the most unregistered attempts at once (a default follows
  `maxWorkers`).
- `cooldown`: the least time between two attempts.
- `backoff`: `{ initial, max }`.
- `circuit`: `{ failures, resetAfter, group? }`: `group` is the summon
  group's shared-circuit thresholds, for a per-queue controller with
  `group.circuit` on.
- `maxLifetime`: the longest a summoned worker may live.
- `servedBy`: `"any-worker"` or `"summoned-only"`.
- `requireIsolation`: optional. The policy's `requireIsolation`, as it was
  given; absent when it set none.
- `scaleDown`: `{ after }`.
- `summonTimeout`: how long one summoner call may take.
- `env`: the names of the policy's `env`, sorted; never their values.
- `fromSummoned`: whether the controller may run in a summoned process.
- `onSummonFailed`: whether a hook is set.
- `perQueue`: optional. A shared unit's `{ [queue]: { jobsPerWorker,
  maxWorkers, explicit } }`, in the unit's order (queue names that look
  like integers first, as JavaScript orders an object's keys); `explicit`
  names what its `overrides` entry set.
- `explicit`: the keys the policy set (any value but `undefined`), in
  `SUMMON_POLICY_KEYS` order; every other value is a default. A shared unit
  never lists `group.circuit.*`, which changes nothing there.

### `SummonTriggerStatus`

One trigger of `SummonPolicyStatus.triggers`. Show a `kind` you do not know
as text.

- `kind`: `"onAdd"`, `"events"` or `"poll"`.
- `on`: whether it is on.
- `debounce`: optional. `onAdd` and `events`: how long add and event
  triggers are coalesced.
- `every`: optional. `poll`, while on: how often the controller checks.

### `SummonGroupStatus`

A summon group's shared state, as `status().group` reads it.

- `name`: the group's name.
- `unit`: optional. `"shared"` when the group is one shared unit
  (`group.unit: "shared"`): one controller summons for all of its queues,
  and the unit's attempts, failures and circuit are kept in the group's
  state, so `GET /queues/{queue}/summon` on any of its queues answers them.
  From a controller in the group, its policy says so; read from storage, the
  group's state does, once the unit has claimed. Absent for a group of
  per-queue controllers.
- `budget`: `{ hour, perHour?, day, perDay?, off?, hourResetsAt,
  dayResetsAt }`: attempts counted against the group this UTC hour and day
  across its queues, this controller's limits for the group (absent, with
  `off: true`, for `group.budget: false`), and when each window resets.
- `queues`: `{ [queue]: { day, lastAt } }`: each queue's share of today's
  attempts.
- `circuit`: optional, with `group.circuit` on. `{ failures, openUntil?,
  openedBy? }`: the shared circuit for this controller's summoner kind, and
  `{ queue, id, detail? }` of the failure that last opened it.
- `circuits`: optional. Every provider kind's shared circuit the group's
  state holds, by `kind`, each as `circuit` shows one; absent while none has
  counted a failure.

### `SummonMarker`

The shared summon state of one queue, in the reserved queue-state entry
`__win:summon`, written only by compare-and-set.

- `v`: the shape version, `1`.
- `epoch`: a random string fixed when the entry is created, hashed into every
  attempt id so ids never repeat.
- `pending`: attempts not yet matched to a worker, oldest first.
- `watching`: optional. Attempts whose worker registered, watched until it
  says how it left.
- `lastAttemptAt`: optional. When the last attempt started; the cooldown
  counts from here.
- `failures`: consecutive failed attempts, reset by any registration.
- `lossStreak`: optional. Counted failures since the last proven success.
- `backoffUntil`: optional. No attempt before this.
- `capacityUntil`: optional. No attempt before this unless forced: the
  provider answered `at-capacity`.
- `releasingUntil`: optional. Scale style: a release to zero is in flight
  until this, and no attempt is claimed meanwhile.
- `circuitOpenUntil`: optional. While in the future, nothing is summoned.
- `budget`: attempts in the current hour and day, and `counted`: the ids of
  attempts whose count can still be given back (provider not yet called),
  emptied by a budget reset.
- `last`: optional. The most recent outcome.
- `kind`: optional. The summoner kind of the controller that made the last
  claim, so a reader with no controller can name it.
- `limits`: optional. That controller's budget limits, `{ perHour, perDay }`,
  or `false` when its budget was off; absent until a claim persists them
  (unknown).
- `group`: optional. That controller's summon group, when it was in one.

### `PendingSummon`

One attempt in flight.

- `id`: the attempt's id.
- `at`: when it was claimed.
- `until`: when it stops counting as a worker on its way: `at + bootBudget`.
- `count`: how many workers it asked for.
- `kind`: the summoner's kind.
- `handles`: optional. The platform's identifiers, once known.
- `coverage`: optional. For a shared unit (`group.unit: "shared"`): how far
  the attempt has got on each queue the unit serves, by queue:
  `"registered"` once a worker of the unit holds the attempt's claim on that
  queue and is live there, or has left with a clean exit mark; `"missing"`
  once the attempt's `until` has passed with no worker registered there and
  none still starting, by the reading process's clock plus the 5 s
  allowance the controller grants every comparison between processes;
  `"pending"` before that. Worked out from the queues' claims and live
  worker records each time the status is read: never stored, and absent for
  a controller of one queue, and when those reads fail (the status is then
  answered without it, never with an error). An attempt with a `"missing"`
  queue settles at the controller's next check as `registered` with
  `partial:<queues>` (see `SummonLastOutcome.missing`), or as `lost` when
  every queue is missing.

### `WatchedSummon`

An attempt whose worker registered and has not yet said how it left: off the
capacity count, and watched so a crash after its first report still counts.

- `id`: the attempt's id.
- `at`: when it was released; the oldest are evicted first.
- `until`: the attempt's own `until`.
- `count`: how many workers it asked for.
- `kind`: the summoner's kind.
- `extendedUntil`: optional. When the watch was extended to, once, while a
  worker was still listed with no exit mark.

### `SummonLastOutcome`

The most recent outcome on the shared state.

- `id`: the attempt it concerns.
- `outcome`: what happened.
- `at`: when.
- `detail`: optional. The attempt's detail, served to API clients.
- `missing`: optional. For a shared unit's partial registration (`outcome`
  `"registered"`, detail `partial:<queues>`): the queues its attempt
  registered no worker on, in the policy's order, the same ones the detail
  names. Stored with the outcome, so a status read from storage
  (`local: false`) has it too. Absent otherwise, and on an outcome an older
  @bunnery/jobs wrote, whose detail still names them.

### `SUMMON_ARGS`

The argument names a summon passes and `summonedFromArgs` reads, each
written `--bun-jobs-summon-<key>=<value>`: `id`, `kind`, `mode`,
`namespace`, `group`, `queue`, `maxLifetimeMs`, `graceMs`, and `lookup`
(`--bun-jobs-summon-lookup=1`, the bare flag read the same way), which only
a pool's static arguments carry, in place of an id. `queue` is
repeated once per queue for a unit serving several, in the policy's order,
and `group` is written for a shared unit (of one queue too, matching its
release): a per-queue controller's arguments are what they always were. Given more than once, `queue` collects every value (the
first is `queue`) and every other flag takes its last value: see
[`SummonedArgs`](#summonedargs). Arguments, never environment variables: an
environment leaks to every descendant process.

### `summonedFromArgs`

`summonedFromArgs()`: this process's summon provenance from its command line,
or `undefined` when it was not summoned (no `--bun-jobs-summon-id=`) or is a
runner child. Pass it to a worker as `{ summon }`. Call it in the main
thread: Bun gives a `Worker` thread an empty `argv`, so it answers
`undefined` there.

### `summonStaticArgs`

`summonStaticArgs(jobs, queueOrGroup)`: the static arguments a lookup pool
(`passes: "lookup"`) is deployed with, for the controller of a queue or of a
shared unit's group: every argument an attempt passes, in order, without
`--bun-jobs-summon-id=`, with `--bun-jobs-summon-lookup=1` last. A
`ConfigError` when no controller of `jobs` serves the name (or a group
summoned per queue is named: name its queue), when the summoner does not
declare `passes: "lookup"`, or while its provider is still checking its
config.

### `lookupSummon`

`lookupSummon(jobs, argv?)`: a lookup unit's provenance, read at boot from
the queue's state: the one pending attempt of the static `kind` whose boot
budget has not run out, as a `SummonedArgs`; while an attempt is watched, a
restarted instance's place, where a holder of its claim is gone; else
`undefined`. A command line with an id answers as `summonedFromArgs` does,
one with neither an id nor the lookup flag `undefined`, and so does a
runner child. For a shared unit it first compares its queues with those its
group's state names (absent: `undefined`); when they differ it logs one
`error`, marks the attempt exited with `"lookup-members"`, code `1`, on
every member queue, and parks, rejecting with the `ConfigError` once the
process receives `SIGTERM` or `SIGINT`. Pass its answer to the workers and
to `runSummoned`, with `mode: "until-stopped"`.

### `SummonedArgs`

What `summonedFromArgs` answers: the worker's provenance (`id`, and `kind`,
`mode`, `deadlineAt`, `group` when given) plus:

- `namespace`: optional. The namespace to consume.
- `queue`: optional. The queue to consume: the first of `queues`.
- `queues`: optional. Every `--bun-jobs-summon-queue=` in order, repeats
  dropped: one worker per queue. `[queue]` for one queue.
- `maxLifetimeMs`: optional. The longest the worker may live.
- `graceMs`: optional. The platform's grace after its stop signal.

**A flag given more than once.** `--bun-jobs-summon-queue=` collects every
value in order, repeats dropped, so `queue` is the **first**. Every other
flag, `--bun-jobs-summon-group=` included, takes its **last** value. A
summon repeats only the queue; the rule matters for a command line edited by
hand. `group` must be a key segment, as a queue name is (letters, digits,
`_`, `.`, `-`, at most 200 characters): any other value is a `ConfigError`
at startup, as an unknown mode is.

### `runSummoned`

`runSummoned(worker, options?)`: runs a summoned worker until it is no
longer needed, handles the platform's stop signals, and closes it within the
platform's grace. `runSummoned(workers, options?)` runs a unit summoned for
several queues, one worker per queue: one idle clock over every queue, one
close budget, and a `ConfigError` before anything runs for a queue the
summon arguments name with no worker. Call it, and `summonedFromArgs()`, in
the main thread. See
[Summoned workers: `runSummoned`](../../README.md#summoned-workers-runsummoned).

### `RunSummonedOptions`

How a summoned worker drains and stops.

- `summon`: optional. The unit's summon arguments, the same the workers were
  built with. Defaults to `summonedFromArgs()`, read from the process's
  command line; pass it where they arrive another way, such as a Lambda
  invoke's payload. Workers given another attempt are a `ConfigError`.
- `mode`: optional. `"exit-on-idle"`, `"until-stopped"` or `"in-invocation"`.
  Defaults to the summoner's requested mode, else `"exit-on-idle"`.
- `idleFor`: optional. How long the queue must be idle before the worker
  stops. Defaults to `30_000`.
- `idleCheckInterval`: optional. How often idleness and the deadline are
  checked. Defaults to `5_000`.
- `deadline`: optional. The latest the worker may run to, or a function
  answering it. Defaults to the summoned maximum lifetime from now.
- `shutdownBuffer`: optional. Stop claiming this long before the deadline.
  Defaults to `7_000`.
- `grace`: optional. The platform's wait between its stop signal and
  `SIGKILL`. Defaults to the summoned grace, else `10_000`.
- `tailReserve`: optional. Budget kept for the close's work after the target
  closed. Defaults to `1_000`.
- `signals`: optional. Signals that start a graceful stop. Defaults to
  `["SIGTERM", "SIGINT"]`; `false` installs none.
- `pauseSignals`: optional. Treat `SIGTSTP`/`SIGCONT` as pause and resume.
  Defaults to `false`.
- `exit`: optional. Exit the process once closed. Defaults to `true`, except
  in `"in-invocation"` mode.
- `beforeExit`: optional. Runs once the workers have closed, before the exit
  or before the promise resolves, and is told the `SummonedExit`. With `exit`,
  the hard backstop stays armed across it, so one that hangs is cut. One that
  throws is logged, and the exit code stays the unit's.
- `beforeExitTimeout`: optional. The most `beforeExit` may take, in ms, from
  when it starts; the budget left may give it less. Defaults to `5_000`.
- `logger`: optional. Where it logs. Defaults to the worker's logger.

### `SummonedExit`

Why and how a summoned worker stopped.

- `reason`: `"idle"`, `"parked"`, `"signal"`, `"deadline"`, `"error"`,
  `"closed"`, or `"lookup-members"`, which `lookupSummon` writes on a claim
  for a unit whose queues are not its group's.
- `signal`: optional. The signal, for `"signal"`.
- `ranForMs`: how long it ran.
- `completed`: jobs it completed.
- `failed`: attempts it failed.
- `code`: the exit code it used, or would have in `"in-invocation"` mode:
  `1` for `"error"` and `"lookup-members"`, else `0`.
- `queues`: optional. Each queue's `{ completed, failed }`, keyed by queue,
  when it ran a set of workers. Absent for `runSummoned(worker)`.

### `ProviderIdentity`

Re-exported from `./provider`: see [above](#provideridentity).

### `ProviderApiVersions`

Re-exported from `./provider`: see [above](#providerapiversions).

### `ProviderCallContext`

Re-exported from `./provider`: see [above](#providercallcontext).

### `SummonFacet`

Re-exported from `./provider`: see [above](#summonfacet).

### `SummonCapabilities`

Re-exported from `./provider`: see [above](#summoncapabilities).

### `SummonDedupe`

Re-exported from `./provider`: see [above](#summondedupe).

### `SummonRequest`

Re-exported from `./provider`: see [above](#summonrequest).

### `SummonResult`

Re-exported from `./provider`: see [above](#summonresult).

### `SummonReleaseRequest`

Re-exported from `./provider`: see [above](#summonreleaserequest).

### `SummonReason`

Re-exported from `./provider`: see [above](#summonreason).

### `UnitStatus`

Re-exported from `./provider`: see [above](#unitstatus).
