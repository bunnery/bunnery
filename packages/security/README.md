# @bunnery/security

> Formerly `@kingsleyweb/bun-security` (3.x and earlier).

The guides, a quick start and the reference are on
[the documentation site](https://bunnery.kingsleyweb.net/security/).

A request-defence engine for Bun services. It decides every request locally,
from a policy compiled once, before your handler sees it.

It has three parts:

- **The engine** (`.`). Each request is decided in layers:
  - client identity on @bunnery/common's trusted-proxy foundation, with IPv6 keyed
    by its /64, service identities and a trust check;
  - allow and deny lists over a CIDR trie, with a built-in internal list
    that is never blocked;
  - rate limits on @bunnery/common's throttle foundation, counted rules, and bans
    with an offence score and an escalation ladder;
  - request shape on a canonical path, request rules, and the managed probe
    set;
  - honeypots, canary credentials and trap fields;
  - connection limits and outcome signals;
  - challenges with bot signals (`./challenge`);
  - the sensitive endpoints: sign-in, codes and resets, with their presets,
    device cookies and identifier checks;
  - IP intelligence (`./intel`), verified crawlers and API keys;
  - WebSocket message limits;
  - dry run and `explain()`.
- **Integrations** for a plain `Bun.serve` (`./serve`), @bunnery/common's adapter
  (`./http`, with security headers and CSRF), and NestJS (@bunnery/nest's
  `./security`); in the browser, the challenge and CAPTCHA widgets
  (`./challenge/browser`) and a @bunnery/client middleware that solves a
  CAPTCHA refusal and retries (`./client`).
- **State and control:**
  - state shared across processes (`./stores`);
  - a security store (`./store`): a policy from a file, a SQLite or a
    Postgres database, followed as it changes, with its secrets sealed at
    rest (`./sealing`);
  - events and analytics (`./analytics`);
  - a control plane (`./control`): services and groups, drafts and signed
    policy bundles, approvals and step-up, an audit log, live updates,
    analytics reads and alerts;
  - agents (`./agent`) that keep a fleet's enforcement points current from
    the control plane.
- **Partners** (`./partners`): verifying the calls of partners' OAuth
  clients, each with its own settings for client authentication, request
  signing, token binding and an IP allowlist.

Attack simulators for testing a policy are in `./testing`. The control
plane's management UI is
[`@bunnery/ui/security`](https://github.com/bunnery/bunnery/blob/develop/packages/ui/guides/security.md).

```sh
bun add @bunnery/security
```

Bun 1.4.2 or later. Its runtime dependencies are `@bunnery/common`,
`@bunnery/contract` (which `@bunnery/common` depends on too; it has no
dependency of its own), `@bunnery/sql` (the store's SQL layer) and `@bunnery/signatures` (which
`./partners` verifies signatures and DPoP proofs with; it has no dependency
of its own); `./stores` and `./sealing` need `@bunnery/cache`, and `./client`
needs `@bunnery/client` (optional peers).

Runnable examples of everything below, each asserting what it shows, are in
[`examples/security`](https://github.com/bunnery/bunnery/tree/develop/examples/security):
`Bun.serve`, @bunnery/common and NestJS integrations, client identity, lists and
bans, limits, presets, request rules, deception, sign-in protection,
challenges, IP intelligence, verified crawlers, API keys, shared stores,
secrets sealed at rest, policies from a file or a store, dry run and
`explain()`, testing a policy with simulated attacks, the control plane
(bundles, approvals, the audit log, analytics and alerts), a fleet of agents,
and three APIs on one host.

## A plain `Bun.serve`

```ts
import { createSecurity } from "@bunnery/security";
import { hardenServe, withSecurity } from "@bunnery/security/serve";

const security = createSecurity({
  policy: {
    service: "checkout",
    public: true,
    lists: [
      { ip: "203.0.113.0/24", action: "block", reason: "scanner" },
      { ip: "198.51.100.7", action: "drop" },
      { user: "u_mallory", action: "block" },
    ],
  },
  identify: (req) => ({ user: req.headers.get("x-user-id") ?? undefined }),
});

Bun.serve(
  hardenServe({
    port: 443,
    fetch: withSecurity(security, (req) => app(req), {
      trustProxy: ["10.0.0.0/8"], // the proxies in front of this listener
    }),
  }),
);
```

`withSecurity(security, fetch, options)` turns each request into facts,
asks the engine, and answers a refusal itself: problem+json
(`{ type, title, status, code }`, never the rule's name) with the refusal's
status (`403`, `429` for a limit, `503` past the in-flight cap, `400` to
`431` for a request-shape refusal, `404` for a honeypot that asks for it) and
`Retry-After` when it ends, a minimal HTML page for a browser, `renderBlock`'s
answer if you pass one, or for `drop` no answer at all (the connection
closes). Every request it lets through is tracked, and reported back with
`complete()` once the handler answers (a thrown handler counts as a `500`),
so connection limits and `server.error` work with no more wiring; a
route-not-found needs the `routeNotFound` option, described next. While the
handler runs, `requestSecurity(request)` from `./http` answers the request's
decision, facts, `profile` (the `profile` option's) and `counted`, as under
`installSecurity`; a refused request never reaches the handler, and the state
is forgotten once the handler has answered. If the engine throws, the request
goes through unchecked (`requestSecurity` answers `undefined`) and the error
is logged; `failClosedOnEngineError: true` answers `503` instead.

A plain `Bun.serve` has no router, so `withSecurity` cannot tell a `404` for
a path nothing serves from your own `404` for a missing record. It counts
neither as `route.notFound` unless the `routeNotFound` option says which:
without it, counted rules on `route.notFound` and the `not_found_per_minute`
preset never fire. `routeNotFound: true` counts every `404` the handler
answers, for a handler that answers `404` only when nothing matched. A
function is asked of each `404` (never of another status) with the request
and the answer, and counts it when it returns `true`; `requestSecurity(request)`
still answers inside it, and one that throws is logged and its `404` not
counted. A verified crawler's not-found answers are never counted.

```ts
fetch: withSecurity(security, app, {
  // A 404 under /records/ is a missing record, not a missing route.
  routeNotFound: (request) => !new URL(request.url).pathname.startsWith("/records/"),
}),
```

On a release without the option (3.4.0 and earlier), signal it from the
handler where no route matched:
`security.signal(requestSecurity(request)!.facts!, "route.notFound")`. Unlike
the option, that counts a verified crawler's not-found answers too, and writes
a ban on its address at the threshold.

`hardenServe(options)` sets `idleTimeout` (10 s) and `maxRequestBodySize`
(1 MiB) unless you set them, refuses an `idleTimeout` of `0` or over 255, and
refuses `development` under `NODE_ENV=production`.

## Who the client is

The client is the socket peer unless `trustProxy` trusts the hops in front of
it. The resolution is @bunnery/common's (Express's `trust proxy`, its presets,
`behindCloudflare()`, `behindRailway()`), so a spoofed `X-Forwarded-For`
from an untrusted peer is never read. The engine then normalises the address
(`::ffff:203.0.113.5`, how a default listener reports an IPv4 client, is
`203.0.113.5`) and keys IPv6 by its `/64` (`keys.ipv6Prefix`), so one
subscriber rotating through its /64 is one key.

**Service identity.** A sibling service calls with its token in
`x-service-token`; the policy holds only the token's SHA-256. A verified call
is exempt from lists, bans, counted rules and limits (the policy's `exempt`
narrows that; a limit marked `appliesToServices` still applies), and its
egress address is never counted: with `forwardsClientIp`,
the end-user address it sends in `x-service-client-ip` becomes the client;
without one, the call counts against nobody.

```ts
serviceIdentity: {
  services: [{ id: "billing-api", verifier: "sha256:<hex of the token>", forwardsClientIp: true }],
},
```

**By client certificate.** A service can be recognised by its client
certificate instead of, or beside, a token: `certificate` lists the
thumbprints that identify it, each `x5t#S256:` and the SHA-256 of the
certificate's DER in 43 base64url characters (`thumbprintOf(pem)` from
`@bunnery/common/mtls` gives the part after the colon, and the `bunnery-tls`
command prints it for each certificate it makes). List two while a
certificate is replaced. Any other
form, a hex fingerprint included, is refused when the policy compiles, with
the value written the right way in the message; one certificate names one
service. A service with both is recognised by either, and when a request
carries a matching certificate, the token is not read.

```ts
serviceIdentity: {
  services: [{ id: "billing-api", certificate: ["x5t#S256:CC60__qPq8xqEm_2DIxw7bpyjcgphI3r7K3_DlM8pds"], exempt: ["lists"] }],
},
```

The certificate is the one `clientCertificate(req)` of `@bunnery/common/mtls`
reports, read only while the policy names a certificate:

- **Behind a proxy that terminates mTLS**, register
  `forwardedClientCertificate({ from, proxies })` ahead of the engine (before
  `installSecurity()`, or before `securityMiddleware()`), so the proxy's
  header is believed from the proxy alone.
- **Through `serveMtls()`**, the front's verified certificate is read as it is.
- **A `Bun.serve` listener verifying with `mtls()`** cannot say which
  certificate it was, so no thumbprint is known and no service matches one.
- **A plain `Bun.serve`** (`withSecurity`) has no certificate to read: a
  policy naming one logs a warning there, and those services are recognised by
  their tokens only.
- **Under `installSecurity()`**, the early stage runs before any middleware,
  so the certificate is read from the route stage on: the early stage's
  address lists, address bans and limits still count the service (a warning
  says so when the policy names a certificate). `securityMiddleware()`
  decides every stage at once, so every exemption applies there.

A test sets the certificate on a socket-free request with `fetch()`'s
`clientCertificate` (an `X509Certificate` or its DER), and `explain()` reads
it as the `certificateThumbprint` fact.

**The trust check.** On a service whose policy says `public: true`, the
engine warns (through `logger` and `onWarning`) when most requests resolve
into the internal list, or carry forwarding headers your trust configuration
never reads, for five minutes in a row: the two ways a wrong `trustProxy`
silently switches a defence off. `security.status().trust` shows the
per-minute gauges.

## Lists

Each entry names one subject (`ip`: an address or CIDR range; `user`; `apiKey`
id; `country` or `asn`, which need [IP intelligence](#ip-intelligence)) and an
action: `allow`, `block`, `challenge` (see
[Challenges](#challenges); a `block` without a challenge flow), `captcha`
(the request needs a good CAPTCHA token: see
[CAPTCHA rules](#captcha-rules)) or `drop`.
`allow`, `block` and `drop` answer before [bans](#bans) are looked at; a
`challenge` entry lets the bans decide first, so a banned client gets its
ban, and only one with no ban is challenged. Entries take an `id`, `reason`, `createdBy`,
`code`, `expiresAt` (an ISO 8601 timestamp with its time zone), `paths`
(route prefixes), `scope`, `override`, `locked` and `mode`.

An account can also be named by its key rather than its id: `userHash` or
`apiKeyHash`, the id's HMAC under the engine's `secret` (32 lower-case hex
characters, the same key as `Decision.subject.user` or `.apiKey`). It matches
exactly as the raw entry it stands for, under that secret, or under a
previous one still in the engine's list while the secret is rotated (see
[Rotating the keying secret](#rotating-the-keying-secret)), and its
default id is `user:<key>` or `apiKey:<key>`. The control plane stores every
account entry this way (below), so a policy it serves never holds an id.

A `/0` range (`0.0.0.0/0`, `::/0`, or `::ffff:0:0/96`, which maps to the
IPv4 `/0`) covers every address of its family, so it is refused, saying so:
`lists[0].ip: a /0 range covers every address of its family; use a request
rule instead`. The same goes for the internal ranges, a request rule's
`client.cidr`, `ipIntel()`'s static `ranges` and `ban()`. A rule matching
every client is a rule without a `client` condition.

- The most specific scope that matched decides (route `paths` > service >
  group > global); within it an `allow` marked `override` wins, otherwise the
  most severe action does. A `locked` entry is weighed before every unlocked
  one.
- The built-in **`internal`** list (loopback, RFC 1918, CGNAT
  `100.64.0.0/10`, link-local, IPv6 loopback, unique local and link-local)
  is on by default and locked: no address entry refuses an internal client.
  Narrow it with `internal: { ranges: [...] }` or turn it off with
  `internal: false`.
- An `allow` entry wider than `/8` (IPv4) or `/32` (IPv6) is refused.
- `paths` match the canonical path (see [Request shape](#request-shape)),
  folded to lower case unless `shape.caseSensitive` is `true`, as
  @bunnery/common's router matches, so `//Admin` cannot step around `/admin`.
- Every entry, and the whole policy, has a `mode`: `enforce`, `dryRun` (the
  decision is `log`, with the entry's would-be action as `wouldHaveBeen`) or
  `off`.

## Rate limits

@bunnery/security has no rate limiter of its own: each entry of `limits` is
counted by @bunnery/common's `throttle()` (its algorithms, its store contract, its
fail-open on a store error), keyed and selected by the engine.

```ts
limits: [
  // Sign-in: per address and account, and per address against password spraying.
  { id: "signin-account", limit: 10, window: "1m", key: ["ip", "user"], routes: ["POST /auth/signin"] },
  { id: "signin-ip", limit: 30, window: "1m", routes: ["POST /auth/signin"] },
  { id: "per-user", limit: 1000, window: "1m", key: "user" },
],
```

- **Keys**: `ip` (IPv6 by its `/64`), `user`, `session`, `tenant`, `apiKey`
  (from `identify()`) and `route`, alone or composite (`["ip", "user"]`). A
  request missing a part is not counted by that limit.
- **Routes**: `"POST /login"`, `"/login"` (any method), `"/auth/*"` (a
  prefix on whole segments); matched on the path (case-insensitive, trailing
  slash ignored, `GET` covering `HEAD`) or the matched route's pattern. Every
  request when absent; several limits on one route each count.
- **Windows take a unit** (`"1m"`, `{ seconds: 30 }`); a bare number is
  refused, and so is a window under a second unless `subSecond: true`.
- `algorithm`: `sliding-window` (the default), `fixed-window` or `gcra`;
  `cost` per request; `code` of the `429` body (`rate_limited`).
- A refused request gets `429` with `Retry-After`, counts too, and emits the
  `throttled` event. `mode: "dryRun"` counts and records
  `wouldHaveBeen: "block"` without refusing.
- An allow entry skips limits unless `evenWhenAllowed: true`; an internal
  client is never limited by an address-only key. A verified sibling service
  is exempt from limits unless `appliesToServices: true`, which keys it on
  the end user it forwards (one that forwards none counts against nobody).
- `security.load()` keeps the counts of every limit whose id, window and
  algorithm stay the same.

Local counts live in the engine's `throttleStore`: by default a memory store
of its own, bounded by `maxKeys` (100,000). With a shared store (`store`, see
[Shared state across processes](#shared-state-across-processes)) limits count
there by default; with an asynchronous store, `evaluate()` returns a promise.
The engine counts through the throttle's `count()` and `peekCount()` (by key,
no request).

## Counted rules

"N occurrences of an event within W for one key → an action for B", a form
operators read at a glance:

```ts
countedRules: [
  { id: "failed-password", event: "auth.failure", threshold: 10, window: "15m", duration: "1h" },
  { id: "requests-per-second", event: "request", threshold: 100, window: "1s", duration: "15m" },
  { id: "not-found", event: "route.notFound", threshold: 120, window: "60s", duration: "1d" },
  { id: "repeat-429", event: "throttled", threshold: 20, window: "10m", duration: "1h" },
],
```

- **Events**: `request` (every request past the lists), `throttled` (a limit
  refused it), `route.notFound` and `server.error` (from `complete()`), and the
  app's own: `security.signal(facts, "auth.failure")`.
- At the threshold the counter is cleared (one burst, one trip) and the key is
  banned (see [Bans](#bans)): `action: "ban"` (the default), `"challenge"`
  (see [Challenges](#challenges)) or `"captcha"` (a CAPTCHA ban: the key's
  requests need a good CAPTCHA token, see [CAPTCHA rules](#captcha-rules);
  from a rule with a `profile`, only its requests on that profile's routes)
  for `duration`, or with
  `duration: null` until lifted (`security.unban()`, or the rule removed or
  turned off); `action: "ladder"` bans for the ladder's escalating length and
  takes no `duration`. The tripping request is refused too, and the trip adds
  the rule's `weight` (default 1) to the address's score.
- `key`, `routes` and `mode` work as for limits. Counters live in the same
  `throttleStore` (a fixed window from the first occurrence).
- A verified sibling service is exempt by default; `appliesToServices: true`
  counts and refuses the end user it forwards instead (a sign-in
  proxy's), never the service itself.

## A @bunnery/common adapter

```ts
import { BunHttpAdapter } from "@bunnery/common";
import { createSecurity } from "@bunnery/security";
import type { BunRequest } from "@bunnery/common";
import { installSecurity, requestSecurity, securityProfile } from "@bunnery/security/http";

const security = createSecurity({
  policy,
  // Its type tells the engine which request it reads (a plain Bun.serve's otherwise).
  identify: (req: BunRequest) => ({ user: sessionUser(req.cookies?.sid) }),
});
const app = new BunHttpAdapter(0, { trustProxy: ["10.0.0.0/8"] });
await installSecurity(app, security);            // first, before any route or middleware

app.post("/login", securityProfile("login"), login);
app.post("/hooks/stripe", securityProfile("webhook", { crossSite: true }), stripeHook);
app.get("/me", (req, res) => res.json({ tags: requestSecurity(req)?.decision?.tags }));
```

`installSecurity(app, security, options)` puts the engine on the adapter in
three places:

- **The early stage**, on the adapter's before-read hook, runs before the
  request is read: the in-flight limits, client identity, the lists' address
  entries, bans of an address or a range, the request's shape, honeypot
  routes, and the limits and counted rules keyed on the address alone. A
  refused request is answered before its body, cookies or query are parsed, as
  `withSecurity` answers one (`renderBlock`, `drop`, `failClosedOnEngineError`
  work the same).
- **The route stage**, a middleware the install registers, runs once the
  request is read: it finds the route the request will reach (its pattern,
  `"GET /users/:id"`, and its `securityProfile()`), asks `identify(req)` who
  is calling, and evaluates the rules keyed on the caller (`user`, `session`,
  `tenant`, `apiKey`) or the route (`route`), the rules on a route pattern
  with a parameter, the lists' user and API-key entries, bans naming the
  caller, and canary credentials; then the CSRF check. Each rule counts in
  exactly one stage (`evaluate(facts, { stage: "early" | "route" })`), so a
  request is counted once, and an event both stages see (`request`,
  `route.notFound`, `server.error`) adds its offence weight to the ladder
  once.
- **The response stage**, on the adapter's before-write hook, sees every
  answer (a route's, a not-found page, an error, a refusal): it sets the
  security headers, scrubs a stack trace from a `5xx`, and reports the
  outcome to `complete()` once the answer is final (a stream when it ends),
  with **route-not-found** marked: no route handler matched and the answer
  is a `404`, which an app's own `404` for a missing record, answered by a
  route, never is.

The route stage runs in registration order, so install first; only a
throttle the adapter was constructed with runs ahead of it. The install
then sends one marked request through the adapter's socket-free `fetch()`
(the **boot self-test**) and rejects with a `ConfigError` unless all three
stages saw it, so an install that is not in the pipeline fails at start-up
rather than in production. `expectThrottle: true` also fails it unless a
@bunnery/common throttle ran. The self-test's request is explained, never
counted. `installation.remove()` takes the engine back off.

`requestSecurity(req)` tells a handler what @bunnery/security made of its request:
the latest `decision` and its `facts`, the route's `profile`, `routeMatched`,
and `counted`, whether @bunnery/security counts the request against a limit (a rate
limit, a preset's included, a counted rule of `request`, or the login defences
on a sign-in). A request under its limits leaves no hit on the decision, so
`counted` is how to tell "limited here" from "only checked". Its `captcha` is
what the CAPTCHA check made of the request, once it ran (see
[CAPTCHA rules](#captcha-rules)). It takes the `BunRequest`, its native
`Request`, or the `Request` an app passed to a socket-free
`router.fetch(request)`, which serves a copy of it: after that call answered
or threw, `requestSecurity(request)` answers what `requestSecurity(req)`
does, through @bunnery/common's `bunRequestOf()`, held as long as the app
holds its `Request`. `withSecurity()` forgets a request once its answer is
final, so there it answers `undefined` afterwards.

`securityProfile(name, options)` marks a route: the name, for the app
(`requestSecurity(req).profile`) and for the presets and counters a profile
selects (the sign-in, code and reset defences, see
[Sensitive endpoints](#sensitive-endpoints)), and its per-route options
(`crossSite: true`, a webhook or OAuth callback the CSRF check does not
refuse).
`securityMiddleware(security, { router })` is the route stage alone, for a
router the install does not cover: it evaluates every stage at once, takes no
in-flight slot, and counts as route-not-found only a not-found answer sent on
the response. A request the engine's route stage has decided already (an
outer `securityMiddleware()`, or @bunnery/nest's `SecurityModule` for a
mounted router) is passed on without being decided again, so it is counted once.

### Security headers, CSRF and scrubbing

`securityHeaders(options)` (on by default under `installSecurity`, `headers:
false` turns it off) sets, unless the answer already has them:
`Content-Security-Policy: frame-ancestors 'none'`, `X-Content-Type-Options:
nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`,
`Cross-Origin-Opener-Policy` and `-Resource-Policy: same-origin`, a
`Permissions-Policy` turning camera, microphone, geolocation and payment
off, `X-Frame-Options: DENY`, and over HTTPS
`Strict-Transport-Security: max-age=31536000; includeSubDomains`. It removes
`X-Powered-By` and `Server`, and marks an answer that sets a cookie and says
nothing about caching `Cache-Control: no-store`. Each header takes its own
value or `false`; `override: true` replaces the app's.

`csrf(options)` (on by default, `csrf: false` turns it off) refuses a
state-changing request (`POST`, `PUT`, `PATCH`, `DELETE`) that carries
cookies and that the browser marks `Sec-Fetch-Site: cross-site`, with a
`403` problem (code `csrf`), unless its `Origin` is in `origins` or its route
is `crossSite`. Without that header it checks `Origin` against the request's
own origin and `origins`; a request with neither is not a browser's. With
`token: { secret, session }` it also issues a signed double-submit token
(`guard.token(req, res)`, set in a cookie) and requires it echoed in
`x-csrf-token` or a `_csrf` field.

`scrub: "production"` (the default) replaces a `5xx` answer whose body
carries a stack trace (a `"stack"` member, a stack frame line) with a bare
problem+json of the same status while `NODE_ENV` is `production`, and logs
it (status and path, never the body); `"always"` scrubs everywhere.

## Connection limits and outcomes

```ts
concurrency: { perIp: 64, total: 2000 },   // the defaults: perIp 64, total off
```

`perIp` refuses a client address with more requests in flight (`429`);
`total` sheds load past a number in flight (`503`, `Retry-After: 1`), for
everyone. Both count only **tracked** requests, `evaluate(facts, { track:
true })`, whose integration promises to call
`security.complete(facts, decision, { status, routeNotFound })` when the
request is answered; `withSecurity` does both. A slot whose `complete()` is
lost stops counting after `releaseAfter` (5 minutes). `complete()` also counts
`route.notFound` (no route matched; never an app's own `404`; under
`withSecurity`, the `404` answers its `routeNotFound` option names) and
`server.error` (a `5xx`) for counted rules.

Every table of local state (scores, ban history, in-flight requests, the
default store's counters) is bounded by `maxKeys`, per table and per process;
past it the oldest entry is dropped. Each drop is counted in
`security.status().state.evictions`, and a `state.evictions` warning goes to
`onWarning` and the logger, once, until a minute passes with none: a key
rotation (a botnet, addresses in a /64) or `maxKeys` set too small. A counter
that expired is not an eviction. A `throttleStore` you pass is yours: the
engine counts none of its drops (@bunnery/common's `memoryThrottleStore` reports
them to its own `onEvict`).

## Bans

A ban refuses every request of its subject until it ends: an address (IPv6 by
its `/64`), a range, a user, an API key, or a counted rule's composite key.
Bans are written by counted rules, by the ladder, and by hand; they are looked
up locally on every request, never waiting on a store.

```ts
security.ban({ ip: "203.0.113.0/24", duration: "1h", reason: "scanner", by: "ops" });
security.ban({ user: "u_mallory", duration: null }); // until lifted
security.unban("cidr:203.0.113.0/24", { by: "ops" });
security.bans(); // the bans in force
```

- A ban answers `403` with `code: "banned"` and, by default, no `Retry-After`
  (an attacker learns nothing); `bans: { code, retryAfter: true }` changes
  both. Its id is its subject, `ip:203.0.113.5`.
- **A user is banned under its user id's HMAC**, as every request keys it
  (`subject.user`, below): `bans()` lists it as `user:<HMAC>`.
  `ban({ user })` and `unban("user:<id>")` take the id your app knows and
  key it; `ban({ userHash })` takes an already-keyed one (as the control
  plane sends it), and `unban()` also takes the `Ban.id` from `bans()`.
  While the secret is rotated, a ban keyed under a previous secret in the
  list still applies, and `unban("user:<id>")` lifts it too.
- **Merging**: a new ban on a subject already banned extends it (the later end
  wins, "until lifted" beats any date), `ban` beats `challenge`, which beats
  `captcha`, and a manual ban replaces an automatic one's reason. The route
  profiles a CAPTCHA ban asks on (`profiles`) are the union of both
  records', and none (every request) when either has none.
- **A CAPTCHA ban** (`security.ban({ ip, action: "captcha", duration: "15m" })`,
  or a counted rule's) admits its subject's requests on condition of a good
  CAPTCHA token (see [CAPTCHA rules](#captcha-rules)), where a `challenge`
  ban sends them to the challenge page. With `profiles` (`ban({ ip,
  action: "captcha", profiles: ["login"] })`, and what a CAPTCHA rule or a
  `captcha` counted rule naming a profile writes) it asks only on requests
  to routes with one of those profiles; in two stages (`installSecurity`)
  the route stage enforces it, since only routing knows the profile. A
  `ban` or `challenge` applies to every request whatever its `profiles`
  say.
- An address ban never refuses an internal client (a user or API-key ban
  does); an allow entry is never refused; a verified service exempt from bans
  is refused only by bans of counted rules with `appliesToServices`.
- At most `bans.maxActive` (100,000) are held: past it, a new automatic ban of
  an address is widened to its `/24` or `/48` and a `bans.aggregated` warning
  raised. Manual bans are never dropped. Bans are shared across processes
  through a shared store (see
  [Shared state across processes](#shared-state-across-processes)).

### The offence score and the ladder

Each client address has a score that offences raise and that halves every
`halfLife` (1 hour). The ladder turns it into challenges and bans:

```ts
ladder: {
  steps: [{ score: 3, action: "challenge" }, { score: 10, action: "ban" }], // the defaults
  weights: { "honeypot.hit": 10, "canary.used": 100, "trap.filled": 10, "shape.refused": 1 },
},
```

- **Weights** are per event (an engine event, a deception event such as
  `honeypot.hit`, or your own `signal()`), merged over the defaults above; any
  other event weighs 0, so a `429` alone never bans. A counted rule's trip
  adds its `weight` (1).
- A `challenge` step lasts 15 minutes unless it says otherwise; a `ban` step
  lasts `base × factor^(n-1)` (1 h, 6 h, 36 h, …, `maxBan` 30 days), n being
  the address's bans within `memory` (7 days), and starts the score again.
- Allow-listed and internal addresses are never scored. `ladder: false` turns
  it off; `mode: "dryRun"` scores and logs only.

## Request shape

Every request's path is read in one **canonical** form (`canonicalPath()`):
the WHATWG normalisation Bun applies, then unreserved escapes decoded (`%61`
is `a`) and repeated slashes collapsed, so `//admin`, `/a/%2e%2e/admin` and
`/a\..\admin` all read `/admin` for every rule. Before routing, `shape`
refuses (`400` unless noted, problem code `rejected`):

- `TRACE` and `CONNECT`, and methods outside `methods` (`405`);
- an encoded slash or backslash (`%2F`, `%5C`, unless a route opts out with
  `allowEncodedSlash`), a NUL, escapes that are not UTF-8 (overlong forms
  included), a path over 2,048 bytes (`414`);
- a query over 8,192 bytes (`414`), with more than 256 parameters, or nested
  deeper than 5;
- **a duplicate `Host`** (Bun before 1.5.0 accepts two lines,
  [oven-sh/bun#44232](https://github.com/oven-sh/bun/issues/44232); 1.5.0
  refuses them itself, and the check stays), or a `Host` outside `hosts`;
- more than 100 headers, or a value over 8 KiB (`cookie`: 16 KiB) (`431`);
- a `Content-Length` over the route's `maxBodySize` (or the policy's) (`413`),
  and a body of a media type the route does not accept (`415`):

```ts
shape: {
  hosts: ["api.example.com"],
  routes: [{ routes: ["POST /avatar"], maxBodySize: 100_000, contentTypes: ["image/*"] }],
},
```

A refusal is the `shape.refused` event (weight 1). `shape: false` turns the
checks off, `mode: "dryRun"` logs them.

## Request rules

Rules are data: a condition over the request and what to do when it holds.

```ts
requestRules: {
  rules: [
    {
      id: "no-scanners",
      when: { any: [
        { path: { glob: "/**/.env*" } },
        { header: "user-agent", contains: "sqlmap", ignoreCase: true },
        { queryParam: "id", regex: "'\\s*or\\s+\\d", ignoreCase: true },
      ] },
      action: "ban", duration: "1d", weight: 5,
    },
    { id: "staff-only", when: { all: [{ path: { prefix: "/admin" } }, { not: { user: { prefix: "staff_" } } }] } },
  ],
  managed: true, // the probe set below, in dry run; { mode: "enforce", exclude: ["wordpress"] } to act
},
```

- **Targets:** `method`, `path` (the canonical path), `rawPath`, `query`,
  `queryParam`, `header`, `anyHeader`, `cookie` (whether one is sent),
  `client` (`{ cidr }`), `contentLength`, `headerCount`, the client's
  `country`, `asn` (`{ equals }`, `{ in: [...] }`, `{ exists }`) and `class`
  (see [IP intelligence](#ip-intelligence)); and, read in the
  route stage once routing and `identify()` have run, `routeKey`, `user`,
  `session`, `tenant`, `apiKey`. A rule that reads any of the last five runs
  in the route stage; every other runs in the early stage, before the body
  is read.
- **Matchers**, one per test: `equals`, `in`, `prefix`, `suffix`,
  `contains`, `glob` (`*`, `**`, `?`, matched without regular expressions),
  `regex`, `exists`, `length`, and on numbers `equals`, `gt`, `gte`, `lt`,
  `lte`; `ignoreCase` beside them (on by default for paths). Combine tests
  with `all`, `any` and `not`.
- **Actions:** `block` (the default; `status` and `code` choose the answer),
  `ban` (the client address, for `duration`, or the ladder's escalating
  length), `drop` (no answer), `challenge` (see
  [Challenges](#challenges)), `captcha` (a good CAPTCHA token on the
  request, see [CAPTCHA rules](#captcha-rules)), `log`. `mode: "dryRun"` records what a rule would have
  done; `off` skips it.
- **Scoring:** each enforced hit counts the `rule.hit` event (the managed
  set's `probe.hit`; `pattern.hit` is the identifier checks' alone) for
  counted rules, and adds the rule's `weight` (default
  1, 0 for `log`) to the client address's score, so a run of probes reaches
  the ladder's ban.
- **Regular expressions are restricted** (JavaScriptCore backtracks and has
  no timeout): no backreferences, lookarounds, Unicode property escapes or
  inline modifiers; no quantifier inside a quantified group (`(a+)+`); no
  repeated group whose alternatives start alike (`(a|aa)*`) or that can match
  nothing; and no two choices that can trade characters (`\\d+\\d*`,
  `.*a.*`, `a?a?aa`). A refused pattern refuses the policy, with the reason
  (`regexRefusal(source)` gives it beforehand). A regex reads at most
  `maxRegexInput` characters (1,024).
- **The managed probe set** (on by default, in dry run, since verified
  crawlers are exempt from it; `managed: false` turns it off,
  `{ mode: "enforce" }` makes it act): `dotenv`, `vcs` (`.git`, `.svn`, `.hg`), `wordpress`,
  `phpmyadmin`, `cgi-bin`, `actuator` (answered `404`), `scanner-agents`
  (`403`), `header-control-chars` (`400`), `oversized-cookie` (`431`). A
  [verified crawler](#verified-crawlers) is never refused by it (its hits
  are logged as `crawler.probe`), and a rule of your own can say
  `crawlers: "skip"` to exempt one too.

## Deception

```ts
deception: {
  honeypots: true, // "/wp-login.php", "/.env", "/admin.php"; or { paths, answer }
  canaries: [{ id: "backup-2026-q3", apiKey: "key_planted_in_backup" }],
},
```

- **Honeypot routes** (off by default) are paths your service never serves.
  A hit is answered as a real route would be (`answer: "pass"`, the default,
  lets your app answer it; `"not-found"` answers `404`), never with a block
  page, and weighs 10, so the client is banned from its next request.
- **Canary credentials** are user or API key ids no one uses legitimately
  (planted in a backup, a config file, a seed). Any use is refused at once,
  weighs 100, logs an error and raises a `canary.used` warning naming the
  canary, which tells you where the leak came from.
- **Trap form fields**: `trapField()` renders a field people never see
  (`html`, to put in your form); `isTrapFilled(submission)` says whether a
  bot filled it, from a parsed body, a `URLSearchParams` or what
  `await request.formData()` gives a plain `Bun.serve` handler; then call
  `security.signal(facts, "trap.filled")` (weight 10) and refuse the
  submission.

## Shared state across processes

Several processes (enforcement points) share limits, counted rules, bans and
offence scores through one @bunnery/cache backend: Redis, Postgres, MySQL,
MariaDB, MongoDB or one SQLite file.

```ts
import { createCache, redisDriver } from "@bunnery/cache";
import { createSecurity } from "@bunnery/security";
import { cacheStore } from "@bunnery/security/stores";

const store = cacheStore(createCache({ driver: redisDriver({ url: process.env.REDIS_URL }) }));
const security = createSecurity({ policy, store, secret: process.env.SECURITY_SECRET });
await security.ready(); // the fleet's bans loaded before the first request
```

- **A store of your own** implements `SharedStateStore` (exported by the
  package root). Its values are JSON data: `get` and `getMany` answer a
  `JsonValue`, or `undefined` for a miss, and `set` is given the JSON-shaped
  records the engine writes.
- **Where a limit counts** is its `state`: `shared` (the default with a
  store: one round trip, exact across processes), `local` (this process
  only), or `hybrid` (counted here at once and synced every `syncInterval`,
  250 ms: no round trip, approximate by about `rate × syncInterval ×
  processes`; not with `gcra`). Counted rules take `local` or `shared`. The
  policy's `state.mode` is the default. A policy naming `shared` or `hybrid`
  on an engine without a store is refused.
- **When the store fails** a rule does what its `onStoreError` says (default
  the policy's `state.onStoreError`, else `local`): `local` counts in this
  process at its local share (the limit or threshold ÷ `state.nodes`, at
  least 1); `open` lets it through, recording the failure; `closed` (limits
  only) answers `503` with `Retry-After: 5`. Every store call has a timeout
  (`timeout`, 50 ms) and a circuit breaker (`circuit`, 5 failures, 30 s), so a
  dead store costs a request its fallback, not a wait. A distinct count's
  calls (`pfAdd`, `pfCount`: credential stuffing, spraying and the API-key
  many-addresses check) have their own, longer deadline (`distinctTimeout`,
  250 ms, or `timeout` when that is longer), since a count that falls back
  sees only its own process's traffic: every such fallback is counted in
  `status().state.store.distinctFallbacks` and raises a
  `store.distinct-fallback` warning, once, until a minute passes with none.
  After 30 s of failure the engine raises a `store.unavailable` warning.
- **Bans** are always looked up in memory. A ban (and a lift) is written to
  the store's ban log and announced on the cache's own bus (`cacheBusOf`:
  Redis's pub/sub, Postgres's `LISTEN`; another with `bus`, none with
  `bus: false`); every process reads the log on the announcement and every
  `pollInterval` (5 s) besides, and reloads the whole set every
  `reconcileInterval` (60 s), which corrects a lost message or a lift. A
  failed read removes nothing. Writes made while the store fails are queued
  (`maxPendingBans`, 10,000) and sent when it answers; a store found emptied
  is refilled from the processes' memory. A counted rule removed from a
  service's policy stops its bans in that service.
- **Who shares bans and scores** is the policy's `state.scope`:
  `"shared"` (the default) shares them with every other `"shared"` service
  on the same `namespace`, so an address banned by one is refused by all;
  `"service"` keeps them to the service's own processes (it needs the
  policy's `service`): another service never enforces its bans or reads its
  scores, nor it another's. On one namespace the two mix predictably: the
  shared services share among themselves, each per-service service keeps to
  itself, and a subject banned in both is two bans, each lifted in its own
  scope. A ban takes its writer's scope (`Ban.scope` is `"service"` for a
  per-service one), manual bans included. Changing a service's scope with
  `load()` changes which of the store's bans apply, and starts its scores
  afresh. Limits and counted rules are per service in either scope.
- **Offence scores** and the ladder's ban history sync every `syncInterval`:
  offences on two processes add up, and a reset after a ban reaches the
  others.
- `security.flush()` sends what waits for the store now; `close()` stops the
  timers and starts a last write (`flush()` waits for it); the store's own
  `close()` stops its hybrid sync and never closes the cache.
  `status().state.store` reports its health and queues.

`hybridThrottleStore(shared, { syncInterval })` is the `hybrid` mode as a
plain `ThrottleStore`, for any `throttle()`.

### Rotating the keying secret

`secret` keys user ids, API key ids, attempted usernames and destinations
by their HMAC, and signs the device cookie. To replace it, give a list, the
new secret first, in every process and in the control plane's
`bans.secret`:

```ts
const security = createSecurity({
  policy,
  store,
  secret: [process.env.SECURITY_SECRET!, process.env.SECURITY_SECRET_PREVIOUS!],
});
```

- **Everything new is keyed under the first secret**: `Decision.subject`'s
  `user`, `apiKey`, `username` and `destination`, a new ban, an account list
  entry the control plane keys, a new device cookie.
- **What a previous secret keyed still matches**: a ban of a user or an API
  key, and a counted rule's ban on a key that holds one of them (a
  username, a destination); a list entry's, a request rule's or a canary's
  `userHash` and `apiKeyHash`; a username's soft lock in the shared store; a
  device cookie, which is then issued again under the first secret (the
  same device and the same end; `./http` and `./serve` set it, and
  `security.deviceCookie(facts)` gives it to an app that answers itself).
  `unban("user:<id>")` and `unlock(username)` lift under every secret in
  the list.
- **Counters start again under the first secret**: limits, counted rules'
  counts, login failures, distinct counts and an API key's remembered
  autonomous systems. Each lasts its own window, so the gap ends with it.
- **Addresses do not depend on the secret**: an address or range ban, a
  limit or counted rule by `ip`, and the offence scores carry on as they
  are.
- **The cost**: one secret costs what it always did. With several, the
  current key is worked out first; a request's keys under the others are
  worked out only when a lookup under the current one misses while the
  engine holds something of that kind (a user ban, a `userHash` entry, …),
  and then once for the request.
- **Moving what the old secret keyed**: `status().keying` counts what
  still matches only under it, `rekeyOnMatch` writes the engine's own bans
  again as they match, and `rekeyStore()` moves the control plane's bans
  and drafts (below). A raw `user` or `apiKey` entry in a draft is keyed
  under the first secret when the draft is saved.
- **The list is checked at start**: each entry is at least 32 bytes, and
  none repeats. An empty list, `secret[1] must be at least 32 bytes` or
  `secret[2] repeats secret[0]` is a refusal that says which entry.

#### What still matches the old secret: `status().keying`

```ts
const { keying } = security.status();
// { secrets: 2,
//   previousMatches: { bans: 0, lists: 3, rules: 0, canaries: 0, locks: 0, devices: 12 },
//   lastPreviousMatchAt: 1797589386566 }
```

- **`secrets`** is how many secrets `secret` holds (1 without a rotation).
- **`previousMatches`** counts, by kind, the lookups since the engine
  started that matched only under a previous secret: a ban, a list entry,
  a request rule, a canary, a soft lock, a device cookie. `evaluate()`,
  `signal()` and `socket()` count; `explain()` does not. With one secret
  every count stays 0, and a lookup that matches under the current key
  counts nothing.
- **`lastPreviousMatchAt`** is when the last of them happened, epoch
  milliseconds on the engine's clock (`now`); `undefined` before the first.
- **The `keying.previous-secret` warning** goes to `onWarning`, the logger
  and `status().warnings` when such a lookup happens, at most once a
  minute. It says what kind matched, never the id or the key.

#### The engine's own bans: `rekeyOnMatch`

```ts
const security = createSecurity({ policy, store, secret: [current, previous], rekeyOnMatch: true });
```

With `rekeyOnMatch: true`, a ban the engine wrote itself (`source:
"auto"`: a counted rule's, the ladder's, a canary's) that a request matched
only under a previous key is written again under the current key, with the
same action, reason, rule, code and end, and the old ban is lifted. Both go
through the shared store's ban log, so every process sharing it follows.
Manual bans are left as they are: an app's `ban()`, and the control
plane's, which its agent applies and lifts by the id it gave
(`rekeyStore()` moves those). Default `false`. A ban no request matches
keeps its previous key until it ends.

#### The control plane's store: `rekeyStore()`

A key is an HMAC, so it cannot be worked out under the new secret without
the id. `rekeyStore()` takes the ids the app knows, keys each under every
secret in the list, and moves what the store holds under a previous key to
the id's current key:

```ts
import { postgresStore, rekeyStore } from "@bunnery/security/store";

const store = postgresStore({ url: process.env.SECURITY_STORE_URL! });
const result = await rekeyStore(store, {
  secret: [process.env.SECURITY_SECRET!, process.env.SECURITY_SECRET_PREVIOUS!],
  users: await allUserIds(), // any iterable: an array, a Set, a generator
  apiKeys: await allApiKeyIds(),
  dryRun: true, // report only; leave it out to write
});
// { scanned: 41, rekeyed: { bans: 0, drafts: 0 },
//   previous: { bans: 3, entries: 5 }, unmatched: 1, conflicts: 0 }
```

| Option | Default | |
|---|---|---|
| `secret` | required | `[current, ...previous]`, the same list as `createSecurityApi`'s `bans.secret` |
| `users`, `apiKeys` | none | the raw ids, as `identify()` gives them; a key of an id not given is left as it is |
| `dryRun` | `false` | count, write nothing |
| `pageSize` | `100` | bans and documents read per page, 1 to 1000 |

- **Bans** in force of a user or an API key under a previous key are each
  written again under the current key (the same scope, action, reason,
  source, author and end) and the old one lifted, both audited as the
  control plane audits a ban and a lift (`ban.create`, `ban.lift`, by
  `system`), so the agents follow through the change feed.
- **Drafts**: every list entry's, canary's and request-rule condition's
  `userHash` or `apiKeyHash` (`equals` or `in`) under a previous key is
  replaced, and the draft written back at the revision read, audited as
  `policy.draft` with its diff. A draft saved in between is a conflict,
  left as its writer saved it.
- **Published policies** are append-only: their keys are counted, never
  rewritten. Publish the rekeyed draft to replace them.
- **The result**: `scanned` (bans, drafts and published policies read),
  `rekeyed.bans` and `rekeyed.drafts` (written), `previous.bans` and
  `previous.entries` (still under a previous secret when the run ends: with
  `dryRun`, everything it would move, and the published entries),
  `unmatched` (keys matching none of the ids given, under any secret: an id
  left out, or one the app no longer has) and `conflicts` (bans and drafts
  changed by someone else between the read and the write).
- **A bad option** (a `secret` that is not a list, a `pageSize` outside 1 to
  1000, an empty id) is a `ConfigError` before anything is read.

#### When the old secret can go

The old secret can be dropped from every list once nothing still needs it:

- `rekeyStore(store, { …, dryRun: true })` reports `previous: { bans: 0,
  entries: 0 }`, and what `unmatched` counts is not an id still in use; and
- every engine's `status().keying.previousMatches` has not grown (after a
  restart: has stayed at 0) for longer than the longest-lived ban, list
  entry or device cookie keyed under the old secret (a ban until lifted
  never ends: move it with `rekeyStore()` or `rekeyOnMatch`, or lift it).

## WebSocket message limits

An HTTP limit sees the upgrade; the policy's `messages` section limits what
an open socket sends.

```ts
messages: {
  perConnection: { limit: 20, window: "1s" }, // a bucket of 2 × 20 (burst)
  limits: [{ id: "per-user", limit: 600, window: "1m", key: "user" }],
},
```

A message over a limit is dropped; a second breach within `breach` (10 s)
closes the connection with `closeCode` (1008; 1013 or 4000 to 4999 allowed).
`limits` take a limit's grammar and `state`, counted across every connection
of the subject (and across processes with a shared store; a `closed` store
failure closes 1013). On a @bunnery/common route:

```ts
import { securityWebSocket } from "@bunnery/security/http";

app.ws("/live", securityWebSocket(security, handlers, {
  identify: (ws) => ({ user: ws.data.user?.id as string }),
}));
```

Messages are handed on in their order. Elsewhere, call
`security.socket(facts).message()` per message.

## Challenges

A `challenge` (a list entry's, a counted rule's, the ladder's 15-minute
step, a ban's, a request rule's, the bot signals') asks the client to prove
it is a browser with a person behind it before it goes on. Give the engine
a challenge flow from `@bunnery/security/challenge`:

```ts
import { challenges, powChallenge } from "@bunnery/security/challenge";

const security = createSecurity({
  policy,
  challenge: challenges({
    provider: powChallenge({ secret: process.env.POW_SECRET! }), // or turnstile(), hcaptcha(), recaptcha(), recaptchaEnterprise(), friendlyCaptcha()
    secret: process.env.CLEARANCE_SECRET!, // signs clearances: 32+ characters, the same on every instance
  }),
});
```

- **Without a flow** every `challenge` is a `block`, as it always was (the
  hit's reason says so).
- **A challenged browser** (HTML first in `Accept`) gets a small page under
  a strict CSP of its own (`default-src 'none'`, scripts by nonce and the
  provider's origin only, `form-action 'self'`). It posts the answer to
  `/__bun-security/challenge` (`path`), which verifies it and sends the
  browser back where it was going with a **clearance cookie**:
  HMAC-signed, `HttpOnly`, `SameSite=Lax`, `Secure` and `__Host-` over HTTPS,
  bound to the client's /24 (/64 for IPv6) and a hash of its `User-Agent`,
  valid 30 minutes (`ttl`). `page` renders your own page instead.
- **An API client** gets `403` problem+json, `code: "challenge_required"`,
  with `challenge: { provider, field, path, data }`. It posts
  `{ "answer": … }` as JSON to `path` and gets `{ clearance, header }`; it
  sends the token back in `x-security-clearance`. A wrong answer gets a new
  `403` with `code: "challenge_failed"`.
- **A single-page app** answers the proof of work itself with
  `@bunnery/security/challenge/browser`, which imports nothing at run time
  (no `node:*`, no server code) and is tree-shakable:

  ```ts
  import { answerChallenge, isChallengeProblem } from "@bunnery/security/challenge/browser";

  let response = await fetch("/api/login", init);
  const body: unknown = await response.clone().json().catch(() => undefined);
  if (response.status === 403 && isChallengeProblem(body)) {
    await answerChallenge(body); // solves it, posts { answer } to its path
    response = await fetch("/api/login", init); // the clearance cookie is set
  }
  ```

  `solvePow(data, { signal?, maxNumber? })` solves `challenge.data` with Web
  Crypto and returns the answer `powChallenge` verifies (`undefined` when no
  number fits). `answerChallenge(problem, { fetch?, baseUrl?, credentials?,
  signal? })` solves it, posts it, and returns `{ clearance, header,
  expiresAt }`; it throws a `ChallengeAnswerError` (with `status`, and the
  new `problem` after a wrong answer) when the answer is refused, and for a
  hosted CAPTCHA, which is answered with its widget. A client that sends no
  cookies puts `clearance` in the `header` it names. `solvePowChallenge` is
  the synchronous solver, for a server-side client or a test.
- **A cleared client passes challenges, never blocks or bans**: the hit is
  logged ("challenge passed"), and a ban, a block list entry or a rule that
  blocks still refuses it.
- **Answers are signalled**: `challenge.passed` and `challenge.failed`, for
  a counted rule or the ladder's weights (`weights: { "challenge.failed": 1 }`
  climbs a bot that keeps failing to a ban).
- The answer endpoint is taken in the early stage under `installSecurity`
  and @bunnery/nest's `SecurityModule` (before the body is read by anything
  else), by `withSecurity`, and by `securityMiddleware` alone. A blocked or
  banned client's answers are refused, not verified. Under @bunnery/nest, a
  route-stage challenge (`SecurityGuard`) answers the same page or
  descriptor, as a `SecurityChallengeException`.

**Providers.** `powChallenge({ secret })` is the built-in proof of work, no
third party: ALTCHA's v1 wire format (its MIT widget can solve it), bound to
the client's network, single use, valid 5 minutes (`expiresIn`), harder as
the request's risk grows (`maxNumber`, default 50,000 tries at risk 0,
`riskFactor`, `maxNumberCap`). Pass the engine's shared store as `store`
and an answer is single use across processes too (the local cache decides
alone while the store fails). It slows a bot farm per request; it does not
stop a determined one. `turnstile({ siteKey, secret })` and
`hcaptcha({ siteKey, secret })` verify the widget's token at the provider
over `fetch` (an injectable `fetch`, a `timeoutMs`), checking `success` and
the `hostname` (the request's, or `hostnames`); a network failure fails the
answer. `turnstile({ action })` also checks the token's action. `hcaptcha()`
takes no `action`, because hCaptcha's verify answer names none: passing one
is a type error, and a `ConfigError` for a caller without the types. Your
own provider implements `ChallengeProvider`: `issue(context)` and
`verify(answer, context)`. Its descriptor's `origins` (`script`, `frame`,
`connect`, `style`) add sources to the challenge page's CSP; `script` takes
host sources only, such as `https://*.example.com`, and drops anything else.

**reCAPTCHA.** `recaptcha({ version: 2, siteKey, secret })` is Google's
checkbox (`size: "compact"`, or `"invisible"` for the badge that runs on
load); `recaptcha({ version: 3, siteKey, secret, action, minScore })` has no
puzzle and answers a score from `0` (a bot) to `1` (a person), passing at
`minScore` (default `0.5`, Google's starting threshold) and checking the
answer's `action` when set (letters, digits, `/` and `_`). A v3 check
refuses an answer without a score, so a v2 token never satisfies it; v2
refuses `action` and `minScore` with a `ConfigError`, since its answers
carry neither. On the challenge page v3 executes on load (at `action`, else
`"challenge"`). `host: "www.recaptcha.net"` loads the script and verifies
there instead of `www.google.com`, where Google's domain is blocked. The
page's CSP allows `https://www.google.com/recaptcha/` and
`https://www.gstatic.com/recaptcha/` for its scripts.

**reCAPTCHA Enterprise.** `recaptchaEnterprise({ siteKey, project, apiKey })`
verifies over Google's assessments API
(`recaptchaenterprise.googleapis.com/v1/projects/{project}/assessments`),
with no Google SDK. Authenticate with `apiKey` (sent in the
`x-goog-api-key` header, never in the URL) or with `token: () =>
Promise<string>`, an access-token source of your own (on Google Cloud, your
platform's token for the service account), sent as `Authorization: Bearer`
and called for each verification inside `timeoutMs`, so cache it yourself;
exactly one of the two. A key's legacy secret is refused: it works only
with `recaptcha()`. The posted event carries the token, the site key, the
`expectedAction`, the client's address (`userIpAddress`, unless
`sendClientIp: false`) and the request's `User-Agent`. Its answers carry a
score and an action, so `minScore` (default `0.5` for a score key) and
`action` work as on v3; the assessment's `riskAnalysis.reasons`
(`AUTOMATION`, `LOW_CONFIDENCE_SCORE`, …) are in the `codes`, for logs. An
invalid token (`invalidReason` `MALFORMED`, `EXPIRED`, `DUPE`,
`SITE_MISMATCH`, …) is `rejected`, the reason in the `codes`; a `4xx` from
the API (a wrong key, a missing permission, an unknown project) is
`misconfigured` and never failed open; a `5xx` or `429` (over quota) is
`unavailable`. On the challenge page a score key executes on load, at
`action` (else `"challenge"`); `size: "normal"`, `"compact"` or
`"invisible"` renders a checkbox or invisible key's widget instead, whose
score is checked only when `minScore` is set. The script is
`https://www.google.com/recaptcha/enterprise.js`, under the same CSP as
reCAPTCHA's. Google publishes no fixed test keys for Enterprise: a testing
key is made with `gcloud recaptcha keys create --testing-score=…` (its
score is fixed), or test against `fakeCaptchaVerifier()`.

**Friendly Captcha.** `friendlyCaptcha({ siteKey, apiKey })` verifies
Friendly Captcha v2 tokens (field `frc-captcha-response`) over its
`siteverify`, the API key in the `X-API-Key` header and the sitekey posted
with each token; `endpoint: "eu"` serves the puzzles and verifies on
`eu.frcapi.com` instead of `global.frcapi.com`, processed in the EU (on the
plans that include it). No client address is sent. The host check reads
the answer's `data.challenge.origin`, and an answer without one fails it.
Its answers carry no score and no action, so `action` is refused with a
`ConfigError`. `auth_required`, `auth_invalid`, `sitekey_invalid`,
`response_missing` and `bad_request` are `misconfigured`, never failed
open; `response_invalid`, `response_timeout` and `response_duplicate` are
`rejected`; a `5xx`, `429`, a timeout or a network error is `unavailable`
(Friendly Captcha advises accepting requests while its API is down, which
a rule's `onUnavailable: "open"` does). A token over 16 KB is refused
unsent. The challenge page loads the SDK
(`@friendlycaptcha/sdk` 1.1.5 from `cdn.jsdelivr.net`), starts the widget at
once and submits when it completes; its CSP allows `https://*.frcapi.com`
for frames and connections. Friendly Captcha publishes no test keys: test
against `fakeCaptchaVerifier()`.

**What every hosted provider checks.** Each token is judged once: a
replay cache remembers a hash of it for the token's lifetime (300 s on
Turnstile, 120 s on hCaptcha, reCAPTCHA and reCAPTCHA Enterprise, 30
minutes on Friendly Captcha, which states none; `maxReplay`, default
100,000), and with a
shared `store` (`createSecurity`'s, `storeTimeoutMs` 100) a token is single
use across processes too; a verification the provider could not judge is
forgotten, so the client can send the token again. The answer is read up to
64 KiB, and an over-long token is refused unsent (Turnstile 2048
characters, hCaptcha and reCAPTCHA 4096, reCAPTCHA Enterprise 8192,
Friendly Captcha 16 KB). `remoteip` (Enterprise's `userIpAddress`) goes to
the provider unless `sendClientIp: false`. Turnstile retries once, with the same
`idempotency_key`, when it could not judge the token (a network error, a
5xx, `internal-error`), inside the same `timeoutMs`. Each provider also has
`assess(token, expect, context)`, which returns one object for every
outcome (`ok`, `provider`, `score`, `action`, `hostname`, `codes`, `reason`,
`detail`, `unavailable`, `testKey`) and takes a check's own `action`,
`minScore`, `cdata` (Turnstile's customer data), `hostnames` and
`testMode`. `reason` sorts the provider's answer into `rejected` (the token
is bad), `unavailable` (the provider is down) and `misconfigured` (a wrong
secret or site key, a 4xx), beside `missing`, `oversized`, `host`,
`action`, `cdata`, `score`, `replayed` and `test-key`. hCaptcha
Enterprise's risk score is inverted onto the common scale (`1` a person,
`0` a bot); a `minScore` refuses an answer without a score. `altcha()` is
`powChallenge()` under the name of the format it speaks.

**The providers' test keys need `testMode: true`.** A test key's answer
names a fixed host, never your app's, and passes every token, so outside
test mode @bunnery/security refuses it (`reason: "test-key"`) and logs an
error once, and a test secret under `NODE_ENV=production` throws a
`ConfigError` unless `testMode` is set. In test mode the provider's test
host is accepted from a test key alone:

| Provider | Test keys | Their answers name |
|---|---|---|
| Turnstile | site key `1x00000000000000000000AA`, secret `1x0000000000000000000000000000000AA` (always passes), token `XXXX.DUMMY.TOKEN.XXXX` | `example.com`, and no action (leave `action` unset) |
| hCaptcha | site key `10000000-ffff-ffff-ffff-000000000001`, secret `0x0000000000000000000000000000000000000000`, token `10000000-aaaa-bbbb-cccc-000000000001` | `dummy-key-pass` |
| reCAPTCHA v2 | site key `6LeIxAcTAAAAAJcZVRqyHh71UMIEGNQ_MXjiZKhI`, secret `6LeIxAcTAAAAAGG-vFI1TnRWxMZNFuojJ4WifJWe` (any token passes) | `testkey.google.com`, and no score: it never satisfies a v3 check |

**Testing CAPTCHAs without the network** (`@bunnery/security/testing`):
`TURNSTILE_TEST_KEYS` (`pass`, `fail`, `invisiblePass`, `interactive`,
`spentSecret`, `token`, `hostname`), `HCAPTCHA_TEST_KEYS` (`pass`,
`enterpriseSafe`, `enterpriseBot`, `token`, `hostname`) and
`RECAPTCHA_V2_TEST_KEYS` hold the published keys. `fakeCaptchaVerifier({
tokens, fallback, hostname, action, score })` starts a `Bun.serve` on port 0
that speaks Turnstile's, hCaptcha's and reCAPTCHA's verify protocols,
reCAPTCHA Enterprise's assessments (`fake.url("recaptcha-enterprise")`)
and Friendly Captcha's `siteverify` (`fake.url("friendly-captcha")`), with
their answers and error codes (the two JSON protocols answer `401` to a
call without their credential), scripted per token: `"pass"`, `"fail"`,
`"duplicate"`, `"expired"`, `"bad-secret"`, `"internal-error"`, `"500"`,
`"hang"`, or `{ score, hostname, action, cdata, testKey }`. Point a
provider's `verifyUrl` at `fake.url("turnstile")`; `fake.calls` records what
was posted, `fake.script(token, script)` changes one, and `fake.close()`
releases any hanging call:

```ts
import { turnstile } from "@bunnery/security/challenge";
import { fakeCaptchaVerifier, TURNSTILE_TEST_KEYS } from "@bunnery/security/testing";

const fake = await fakeCaptchaVerifier({ hostname: "localhost", tokens: { good: "pass", reused: "duplicate", slow: "hang" } });
const provider = turnstile({ ...TURNSTILE_TEST_KEYS.pass, testMode: true, verifyUrl: fake.url("turnstile") });
```

`runCaptchaProviderConformance(name, { protocol, make, id })` registers the
`bun:test` suite every hosted provider passes against that fake (a good
token, bad, reused and expired ones, a wrong secret, a 500, a hang, a
replay, another host, an over-long token, the score and the action): run it
on a provider of your own that speaks one of those protocols.

**Bot signals** (off unless the policy has a `botSignals` section) add to
a request's `risk`: `noUserAgent`, `libraryUserAgent` (curl, python-requests,
Go's, Java's, okhttp, axios, …), `headlessUserAgent`, `missingFetchMetadata`
(a browser's `User-Agent` without the `Sec-Fetch-Mode` every current
browser sends, on a page request or on any request to a `browserPaths`
route; a client that does not claim to be a browser is never counted)
and `clientHintsMismatch` (`Sec-CH-UA` beside a User-Agent that is not
Chromium's), each 1 point (`weights`, `0` for off).
None refuses alone; `challengeAt` challenges a request whose signals reach
it, and `mode: "dryRun"` only logs that. They read headers alone, so they
run in the early stage.

```ts
botSignals: { challengeAt: 2, browserPaths: ["/app/**"], weights: { headlessUserAgent: 2 } },
```

## CAPTCHA rules

A challenge interrupts a request with a page and lets the client back in
once it is solved. A CAPTCHA rule works the other way round: the request
that needs protecting (a sign-in, a sign-up, a contact form) carries the
token itself, and the token is verified before the handler runs. The
providers hold the secrets, so they are code (`createSecurity`'s
`captcha`); the rules that name them are policy data, which the control
plane can edit.

```ts
import { createSecurity } from "@bunnery/security";
import { altcha, captchaProviders, recaptcha, turnstile } from "@bunnery/security/challenge";

const security = createSecurity({
  policy: {
    captcha: {
      rules: [
        { id: "login", when: { all: [{ method: { equals: "POST" } }, { path: { equals: "/login" } }] }, provider: "recaptcha", action: "login", minScore: 0.5 },
        { id: "signup", profile: "signup", provider: "turnstile" },
        { id: "contact", when: { path: { equals: "/contact" } }, provider: "pow", remember: "10m" },
      ],
    },
  },
  captcha: captchaProviders(
    {
      recaptcha: recaptcha({ version: 3, siteKey: process.env.RECAPTCHA_SITE_KEY!, secret: process.env.RECAPTCHA_SECRET! }),
      turnstile: turnstile({ siteKey: process.env.TURNSTILE_SITE_KEY!, secret: process.env.TURNSTILE_SECRET! }),
      pow: altcha({ secret: process.env.POW_SECRET! }),
    },
    { secret: process.env.CAPTCHA_SECRET! }, // signs remembered passes
  ),
});
```

- **A rule** covers the requests its `when` condition matches (the
  conditions of [Request rules](#request-rules)), the route profile
  `profile` names, or both; a rule with neither is refused. The first rule
  that covers a request applies: one token, one provider. `provider` names
  one of `captchaProviders()`; `action` and `minScore` are checked against
  the answer, and only on a provider whose answers have them (reCAPTCHA
  v3 and reCAPTCHA Enterprise for both, Turnstile for `action`, hCaptcha
  Enterprise for a score; Friendly Captcha for neither).
  The engine refuses a policy that breaks any of this when it starts or
  on `load()`, naming the rule. `mode: "dryRun"` verifies a token when
  there is one and signals the outcome, never refusing (Google's advice
  for v3: watch the scores before enforcing); the policy's own dry run
  does the same, and `mode: "off"` skips the rule.
- **When to ask.** `require` says which covered requests need a token:
  - `"always"` (the default): every one.
  - `{ afterFailures: 3, window: "15m", by: ["username", "address"], for: "15m" }`:
    none, until `afterFailures` sign-in failures (`security.signal(facts,
    "auth.failure")`, on the rule's profile when it names one) within
    `window` for one key; then that key's requests need one for `for` (a
    CAPTCHA ban, listed by `bans()` with the rule
    `counted:captcha:<id>:<key>`). A ban from a rule that names a profile
    asks only on that profile's requests (its `profiles` is `["login"]`),
    so the key's other requests (the app's pages, the sign-in page's own
    script, the session check) go on unasked; a ban from a rule without
    one asks on every request of the key. `by` is `"address"` (the
    default), `"username"` or both, each counted on its own.
  - `"onRisk"` with `riskAt`: a request whose risk (its bot signals and
    intelligence, `decision.risk`) reaches `riskAt`.
  - `"onChallenge"`: a request the engine would challenge (or block, with no
    challenge flow) is asked for a token on the request instead, the inline
    answer for an API client or a form that cannot follow a challenge page.
    A valid challenge clearance and a verified crawler still pass.
- **The `captcha` action.** A request a list entry, a request rule or a
  CAPTCHA ban decides `captcha` is admitted by the engine
  (`refuses("captcha")` is `false`) and then needs a good token: the first
  CAPTCHA rule that covers it asks, whatever its `require`, and with none
  the first provider of `captchaProviders()` does. With no CAPTCHA
  providers, `captcha` is a `challenge` (a `block` without a challenge
  flow). A verified crawler is never asked.
- **Several providers.** `provider: ["turnstile", "pow"]` lists
  alternatives (up to 5): a refusal names them in order, leaving out one
  that is down, and the client solves the first it can. A token names its
  provider by the field it arrives in, or by the `x-captcha-provider`
  header beside `x-captcha-response`; otherwise it goes to the first listed
  provider that is up. `action` and `minScore` are checked by each listed
  provider whose answers carry them.
- **A middling score.** `escalate: { below: 0.7, to: "turnstile" }` on a
  rule whose first provider scores (reCAPTCHA v3) answers a pass under
  `below` with `captcha_required` naming `to` alone, Google's advice for v3:
  with `minScore: 0.3`, under 0.3 is refused, 0.3 to 0.7 gets a checkbox,
  above 0.7 goes through. It signals `captcha.escalated`.
- **When the provider cannot answer** (a timeout, a network error, a 5xx),
  `onUnavailable` decides: `"closed"` (the default) answers `503
  captcha_unavailable`; `"open"` lets the request through unverified
  (`checkCaptcha()`'s outcome `unverified`) and signals
  `captcha.unavailable`; `{ fallback: "pow" }` answers `captcha_required`
  naming the fallback, whose token is accepted only while the rule's
  providers are down or within the breaker's cooldown of their last
  outage, so a bot cannot always skip the CAPTCHA for the proof of work.
  An answer that says our own request was wrong (a bad secret) is never
  let through: it is answered `503` and logged once a minute.
- **The breaker.** After 5 unavailable answers from a provider in a row,
  each within 30 seconds of the last, it is down for 30 seconds:
  `onUnavailable` answers at once, with no call, and then one trial call
  decides. Opening raises the `captcha.unavailable` warning (`onWarning`,
  `status().warnings`), and `security.status().captcha.providers` gives
  each provider's `state` (`up`, `down`, `trial`), `failures`,
  `downUntil`, `lastUnavailableAt` and `lastError` (the provider's error
  code, or `unavailable`), beside what it is (`kind`, the provider's own
  id) and whether its answers carry a `score` or an `action`.
  `captchaProviders()`'s `breaker:
  { failures, window, cooldown }` changes it, `breaker: false` turns it
  off. It is in memory, per process.
- **The token** is read from the first of: the header
  (`x-captcha-response`, what better-auth's client sends), the provider's
  own form field (`cf-turnstile-response`, `g-recaptcha-response`,
  `h-captcha-response`, `frc-captcha-response`, `altcha`) and a JSON body's `captchaToken`. The
  policy's `token: { header, field, jsonField }` changes them (`false`
  turns one off). On @bunnery/common the fields come from the body the
  router already parsed (a deferred body is not read: send the header).
  On a plain `Bun.serve` only the header is read, unless
  `withSecurity(security, fetch, { captcha: { body: true } })`: then a
  clone of a form or JSON body of at most 16 KiB is read too, and the
  request's own body is left for the handler. The token stays in the
  body.
- **A refusal** is `application/problem+json` with `cache-control:
  no-store`: `403` and `code: "captcha_required"` without a token, `403`
  and `captcha_failed` for a refused one (bad, expired, reused, another
  host or action, a low score), `503` and `captcha_unavailable` (with
  `retry-after`) when the provider did not answer or refused our own
  request (a wrong secret). Its `captcha` member says what to solve and
  where to send it; the reason stays in the log and the events:

  ```json
  { "type": "about:blank", "title": "Forbidden", "status": 403, "code": "captcha_required",
    "captcha": { "providers": [{ "provider": "turnstile", "field": "cf-turnstile-response",
      "data": { "siteKey": "0x4AAA…", "field": "cf-turnstile-response" } }],
      "header": "x-captcha-response" } }
  ```

  For the proof of work, `data` is its challenge, which an API client
  solves with `solvePowChallenge(data)` and sends in the `altcha` field or
  the header. For reCAPTCHA, `data` also names the `version`, the v2
  widget's `size` and the script's `host`. In the browser,
  [CAPTCHAs in the browser](#captchas-in-the-browser) draws and solves them.
- **A remembered pass.** With `remember` (`"10m"`; a second to 30 days), a
  pass sets a signed cookie, `bun-security-captcha` (`__Host-` before it
  over HTTPS; `captchaProviders()`'s `cookie`), bound to the rule, the
  client's network and its `User-Agent`; an API client sends the value in
  `x-security-captcha` (`header`). A request carrying a valid one is not
  asked again by that rule. It is signed with `captchaProviders()`'s
  `secret`, or the challenge flow's when there is none, and a policy with
  `remember` and neither is refused. Leave it off for sign-in, where every
  attempt should be checked.
- **Signals and analytics.** Every verified token signals
  `captcha.passed`, `captcha.failed`, `captcha.unavailable` or
  `captcha.escalated` (a missing token signals nothing), which counted rules and the ladder's weights
  can name; `onSignal` is told the provider in `detail.captcha`, why a
  token failed or a provider could not answer in `detail.captchaReason`,
  the answer's score in `detail.captchaScore` and the rule's action in
  `detail.captchaAction`. The analytics recorder counts them as
  `captcha { provider, outcome }`, the reasons as
  `captcha.reason { provider, reason }`, and the scores as a histogram,
  `captcha.score { provider, action, le }` (`le` the bucket's upper bound,
  `CAPTCHA_SCORE_BUCKETS` from `./analytics`: `0.1` to `1.0`), where a
  reCAPTCHA key over its quota shows as a flat `0.9`.
- **A route that requires one in code.** `requireCaptcha()` from `./http`
  marks a @bunnery/common route, as `securityProfile()` does, and Nest's
  `@RequireCaptcha()` (in @bunnery/nest's `./security`) a handler or a
  controller. It replaces the policy's choice of rule on that route:

  ```ts
  app.post("/contact", requireCaptcha(), contact);              // the first provider registered
  app.post("/login", requireCaptcha({ provider: "recaptcha", action: "login", minScore: 0.5 }), login);
  app.post("/signup", requireCaptcha("signup"), signup);         // the policy's rule "signup"
  ```

  A rule's id asks with that rule whatever its paths and profile; its
  `require` still says when it asks, and a rule turned off (`mode:
  "off"`) does not ask. An id the policy does not have asks with the first
  provider and logs an error once per policy, so changing the policy never
  opens the route. `{ provider, action, minScore }` asks that provider for
  that action and score: a malformed argument is a `TypeError` at once,
  and a provider that is not registered, or whose answers carry no score
  or action when one is asked, is a `ConfigError` on the first request
  that reaches the route. On an engine with no `captcha`, such a route
  fails with a `ConfigError` rather than passing.
- **Where it runs.** `withSecurity` and @bunnery/common's route stage run
  the gate on a request the engine admitted, after the CSRF check and
  before the handler; a refused request never reaches it.
  `requestSecurity(req).captcha` tells the handler what it made of the
  request (`outcome`, `rule`, `provider`).
  `security.checkCaptcha(facts, request, tokens, decision, required)` is the same
  check for another integration: `tokens` is `{ header(name), field(name) }`,
  `decision` the engine's decision on the request (without it only
  `require: "always"` rules apply), `required` the route's own
  requirement (a `CaptchaRequirement`, as `requireCaptcha()` takes), and
  a refusal's `problem` is what to answer. `explain()` names the rule that
  would ask for a token (`captcha:<id>`). `captchaProviders()`'s
  `testMode` accepts every provider's test keys at once (see
  [Testing CAPTCHAs without the network](#challenges)).

### CAPTCHAs in the browser

`@bunnery/security/challenge/browser` draws the widgets a refusal names and
gets their tokens: Turnstile, hCaptcha, reCAPTCHA v2 (checkbox and
invisible) and v3, and the proof of work. It runs in any browser bundle:
no `node:*`, nothing at import, and each provider is a module of its own,
so a page that uses one carries no other (about 3 KB minified each, 8 KB
for all of them).

- **A form.** `attachCaptcha(form, descriptor, { element?, nonce? })`
  draws the widget in `element` (a new `<div>` at the end of the form by
  default), holds a submission until the token is there, puts it in the
  provider's field and sends the form again; after each submission the
  widget is reset, since a token is good once. It returns a function that
  takes it off. `descriptor` is an entry of a refusal's
  `captcha.providers`, or one you write: `{ provider, field, action?,
  data }`, where `data` is `{ siteKey }` for a hosted provider, as the
  refusal gives it. A form posted to a plain `Bun.serve` needs
  `withSecurity(…, { captcha: { body: true } })` for the field to be read.
- **One widget.** `renderCaptcha(element, descriptor, { nonce? })` returns
  a `CaptchaWidget`: `token()` resolves the next token (it runs an
  invisible widget and reCAPTCHA v3 when asked), `reset()` asks for a new
  one, and `remove()` takes it off the page. `loadCaptchaScript(loader, {
  nonce?, host? })` loads a provider's script once, ahead of time
  (`turnstileLoader`, `hcaptchaLoader`, `recaptchaLoader`; `host:
  "www.recaptcha.net"` where `www.google.com` is unreachable).
- **reCAPTCHA v3.** `executeRecaptcha({ siteKey, action, nonce?, host? })`
  loads the script for that key and resolves a token for `action`. A v3
  token lasts two minutes: get it when the form is sent, not when the page
  loads.
- **A refusal.** `solveCaptchaProblem(problem, { element?, nonce? })`
  solves the first CAPTCHA it can of those a `captcha_required` or
  `captcha_failed` refusal lists and resolves `{ header, token, provider
  }`, to send back as `header: token` beside `x-captcha-provider:
  provider`. Without an `element`, only what draws nothing can be solved
  (the proof of work and reCAPTCHA v3), tried in the refusal's order. `isCaptchaProblem(body)` tells such a refusal apart.
- **The proof of work** is solved in a Worker made from a `blob:` URL when
  asked for, so the page stays responsive; where the page's CSP has no
  `worker-src blob:`, or no Worker can be made, it is solved on the page's
  thread instead.
- **Under a strict CSP**, pass the page's nonce as `nonce`: the provider's
  script is inserted with it. The provider's own hosts still go in
  `script-src`, `frame-src` and `connect-src` (`https://challenges.cloudflare.com`,
  `https://hcaptcha.com` and `https://*.hcaptcha.com`, `https://www.google.com`
  and `https://www.gstatic.com`).

With @bunnery/client, `@bunnery/security/client` answers a refusal for the
app: `captchaRetry({ solve })` calls `solve(problem, ctx)` on a `403` with
`captcha_required` or `captcha_failed` and sends the call once more with
the token in the header the refusal names and the provider in
`x-captcha-provider`. `solve` may return `undefined` to give up, and the
refusal comes back as it was. A call whose body is a stream is not retried
(it cannot be sent twice), nor is a `503 captcha_unavailable`.
`captchaToken(getToken)` puts a token on before the call goes (a string
goes in `x-captcha-response`; `{ header, token, provider? }` names its
own), for a reCAPTCHA v3 token taken at the moment of sending:

```ts
import { createClient } from "@bunnery/client";
import { executeRecaptcha, solveCaptchaProblem } from "@bunnery/security/challenge/browser";
import { captchaRetry, captchaToken } from "@bunnery/security/client";

const api = createClient<Routes>({
  baseUrl: "/api",
  middleware: [
    captchaRetry({ solve: (problem) => solveCaptchaProblem(problem) }),
    captchaToken((ctx) =>
      ctx.key === "POST /login" ? executeRecaptcha({ siteKey, action: "login" }) : undefined,
    ),
  ],
});
```

## IP intelligence

Country, ASN and classes such as `tor` and `hosting` for the policy's
`country` and `asn` list entries, its `country`, `asn` and `class` conditions,
and `botSignals.classes`:

```ts
import {
  ipIntel,
  rangeFeed,
  TOR_BULK_EXIT_LIST_URL,
  torExitFeed,
} from "@bunnery/security/intel";

const intel = await ipIntel({
  databases: ["/var/lib/geo/GeoLite2-Country.mmdb", "/var/lib/geo/GeoLite2-ASN.mmdb"],
  feeds: [
    torExitFeed({ url: TOR_BULK_EXIT_LIST_URL }),
    rangeFeed({ id: "aws", class: "hosting", url: "https://ip-ranges.amazonaws.com/ip-ranges.json", format: "json", interval: "1d", minEntries: 1000 }),
  ],
  dir: "/var/lib/bun-security/ranges", // the last good copy of each feed, read back at start
});
intel.start(); // or call intel.refresh() from bun-jobs or your own scheduler

const security = createSecurity({
  policy: {
    lists: [{ country: "KP", action: "block" }, { asn: 64500, action: "challenge" }],
    requestRules: { rules: [{ id: "no-tor-logins", when: { all: [{ class: { equals: "tor" } }, { path: { prefix: "/login" } }] }, action: "block" }] },
    botSignals: { classes: { hosting: 1 } },
  },
  intel,
});
```

- **No data ships with the package.** Download the databases yourself and
  give their paths: MaxMind GeoLite2 Country and ASN (a free account and
  licence key, from maxmind.com; the GeoLite2 EULA asks for attribution and
  that old copies be deleted within 30 days of a new release), DB-IP Lite
  (CC BY 4.0, attribution and a link to db-ip.com), IPinfo Lite (CC BY-SA
  4.0, a free token), or a commercial database. Any MaxMind DB (`.mmdb`)
  file is read by the package's own reader; MaxMind's, DB-IP's and IPinfo's
  record shapes are understood, and `extract` reads any other. Replace the
  files on their release cadence (`geoipupdate` does it for MaxMind's) and
  call `intel.reload()`.
- **Classes come from range feeds** you configure (the URL is yours to
  choose; nothing is fetched until `start()` or `refresh()`) and from static
  `ranges` (`{ office: ["198.51.100.0/24"] }`). `format: "lines"` (one
  address or range per line, the Tor list's and Cloudflare's), `"json"`
  (every address or range anywhere in the document: AWS, Google Cloud,
  Azure, Oracle) or your own parser.
- **A bad copy never empties a class.** A feed's download is refused when it
  is not `200`, is larger than `maxBytes` (16 MiB), cannot be read, or holds
  fewer than `minEntries` ranges (100 for `torExitFeed`); the last good copy
  stays, a warning is logged, and the feed is tried again after `retry`
  (5 minutes). `intel.status()` shows each feed's state.
- **A whole country is never allowed**: a `country` entry takes any action
  but `allow` (the policy is refused, as an address allow wider than /8 is);
  allow its addresses or its ASNs instead.
- **A policy that needs what the engine cannot know is refused**:
  `createSecurity()` and `load()` throw when a policy uses `country`, `asn`
  or `class` without `intel`, when no database gives it, or when it names a
  class no feed or range provides.
- Lookups run only when the policy needs them, in the early stage, and are
  cached per process (`cacheSize`, 50,000 addresses).
## Verified crawlers

A search engine's crawler looks like a scanner at the edge: it walks every
link it has ever seen (many are dead), comes from a cloud's address space,
sends no browser headers, cannot solve a challenge. So the engine gives
**verified** crawlers an allowance, on by default for Google, Bing, Apple and
DuckDuckGo, for `GET` and `HEAD` on every path:

- **Verification, never a header.** A request whose `User-Agent` carries a
  crawler's token (`Googlebot`, `bingbot`, `Applebot`, `DuckDuckBot`) is a
  claimant. It is verified when its address is in the crawler's published
  range file (`ranges`), or when its reverse DNS name ends in the crawler's
  domain (`googlebot.com`, `search.msn.com`, `applebot.apple.com`) **and**
  that name resolves back to the address (`rdns`); `ranges-then-rdns` by
  default. Range files come in as `./intel` feeds:
  `ipIntel({ feeds: crawlerFeeds(policy.crawlers) })`, given to
  `createSecurity({ intel })`. DNS is the host's (`node:dns`) unless you
  pass `resolver`; verdicts are cached (24 h verified, 1 h refuted), at most
  `maxPendingVerifications` (64) lookups run at once, and a claimant whose
  lookup takes over `verifyTimeoutMs` (500 ms) or fails is an ordinary
  client for that request.
- **What the allowance lifts** (`exempt`, every one by default):
  `notFound` (its route-not-found answers are not counted), `probeRules` (the
  managed probe set logs `crawler.probe` instead), `honeypots` (answered as
  usual, no score: `crawler.honeypot`), `botSignals`, `challenges` (never
  challenged), `hostingClass`, `geo` (country and ASN *block* entries; IP
  entries still apply), `perIpLimits` (replaced by the crawler's own
  `limit`, `"3000/1m"` per crawler across its addresses, answered `429`
  with `Retry-After`), `autoBans` (the ladder never bans it; an automatic
  ban of its address is skipped; a manual ban applies).
- **Never lifted**: request shape, the sensitive endpoints, canaries, your
  own IP entries, manual bans, other methods than its `methods`, paths
  outside its `paths`.
- **A spoofed claimant** (a crawler's token, failing verification) is
  `crawler.spoofed`: blocked and weighed 5 on the ladder by default
  (`spoofed: { action, weight }`). Give an SEO tool of your own staff a plain
  allow entry for its address.
- **The conflict check**: a refusing list entry or a manual ban that covers
  an allowed crawler's ranges raises a `crawler.conflict` warning at start
  and on `load()`; `security.crawlerConflicts()` lists them once the range
  feeds have loaded.
- Every decision on a claimant carries `crawler: { id, verified,
  verifiedBy, spoofed }`. `mode: "dryRun"` lifts nothing and records, on a
  refused verified crawler, that the allowance would have let it in;
  `mode: "off"` looks at no claimant.

```ts
crawlers: {
  allow: ["google", "bing", "apple", "duckduckgo"], // also google-special, yandex, baidu, or your custom ids
  paths: { exclude: ["/api/**"] },
  limit: "3000/1m",
  custom: [{ id: "acme", tokens: ["AcmeBot"], rdns: ["crawl.acme.example"] }],
},
```

AI and LLM crawlers are not in the registry's default set: add them as
`custom` entries if you choose to let them in.

## API keys

@bunnery/security watches the API keys your service issues; it never issues or
stores them. Tell it the key's **id** (never the key) in `identify()`:
`{ apiKey: "key_123", apiKeyPlan: "pro", apiKeyMaxAddresses: 50 }`.

- **Keyed by HMAC.** Everything the engine keeps about a key (limits, bans,
  counts, the shared store, a decision's `subject.apiKey`) is keyed by
  `HMAC(secret, id)`, as usernames and user ids are (`identify()`'s `user`
  is `subject.user` as `HMAC(secret, "user|" + id)`, and a user list
  entry's default id is `user:<HMAC>`, the same way). With a shared store, give every
  process the same `secret` (a store without one refuses to start), or the
  same list while it is rotated (see
  [Rotating the keying secret](#rotating-the-keying-secret)). List
  entries and `ban({ apiKey })` still name the id, and the engine maps it:
  an API-key entry's default id, the `rule` of its hits and its `explain()`
  steps, is `apiKey:` and the same HMAC as `subject.apiKey`, never the id.
  An `id` you write on the entry is reported as written, so keep key ids out
  of it.
- **Per-key limits**: `key: "apiKey"` (or `["apiKey", "route"]`), and
  `apiKeyPlan` for a plan's limit, which counts only keys `identify()` puts
  on that plan:

  ```ts
  limits: [
    { id: "free", limit: 60, window: "1m", key: "apiKey", apiKeyPlan: "free" },
    { id: "pro", limit: 1200, window: "1m", key: "apiKey", apiKeyPlan: "pro" },
  ],
  ```
- **Anomalies** (`apiKeys`, off unless named): `newAsn`, a key used from an
  autonomous system it never used (its first is learned; needs `intel` with
  an ASN database; ASNs remembered for `remember`, 30 days), and
  `manyAddresses`, a key used from more than `limit` distinct addresses in
  `window` (20 an hour; `apiKeyMaxAddresses` per key, `false` for none).
  Each counts an event (`apiKey.newAsn`, `apiKey.manyAddresses`, once per
  key and anomaly or window) and does its `action`: `log`, `tag` (the
  default: the decision's `tags` carry `api-key:new-asn` or
  `api-key:many-addresses`), `challenge`, or `ban` (the key suspended for
  `duration`, 1 h). With a shared store the fleet watches each key once.
  `mode: "dryRun"` only records.
- **Revoking is your job; the engine covers the gap.** An anomaly that bans,
  and `security.revokeApiKey(id, { reason, by, duration })` (a ban until
  lifted by default), call your `onKeyCompromised({ apiKey, reason, detail,
  ban, at })`, so your service revokes the key and tells its owner.

```ts
const security = createSecurity({
  policy: { apiKeys: { newAsn: { action: "challenge" }, manyAddresses: { limit: 50, action: "ban" } } },
  secret: process.env.SECURITY_SECRET,
  intel,
  onKeyCompromised: ({ apiKey, reason }) => keys.revoke(apiKey, reason),
});
```

## Partners

`./partners` checks the calls a partner (a company, a system) makes to your
API through its OAuth clients. Each client has four settings, read from your
callback on every call (or from a security store, with
[the store-backed registry](#the-store-backed-registry)), so a revoked client
or a new key applies on the next call:

1. **Client authentication** at the token endpoint: a secret the server
   made (`client_secret`), a signed JWT (`private_key_jwt`, RFC 7523), or a
   registered client certificate (`tls_client_auth`, RFC 8705).
2. **Request signing** on each call: `off`, `hmac-sha256` or `ed25519`
   (RFC 9421), with the body covered by `Content-Digest` (RFC 9530).
3. **Token binding**: `none`, the client certificate (`cnf.x5t#S256`) or a
   DPoP key (`cnf.jkt`, RFC 9449).
4. **An IP allowlist**: addresses and ranges; empty means any. Never the
   only proof.

```ts
import { partnerOf, partnerVerification } from "@bunnery/security/partners";
import { replayStore } from "@bunnery/signatures/server";

const partners = partnerVerification({
  clients: (clientId) => registry.get(clientId), // a PartnerClient, or undefined
  token: (req) => verifyAccessToken(req),        // your check: { clientId, confirmation, issuedAt }, or undefined
  publicOrigin: "https://api.example.com",       // what partners address and sign
  proxies: ["10.0.0.0/8"],                       // the only peers whose X-Forwarded-For counts
  replay: replayStore(cache),                    // nonces and DPoP jti, shared across instances
});

app.use("/partner", partners.requests());
app.get("/partner/orders", (req, res) => res.json(listOrders(partnerOf(req)!.client.id)));
```

A client is a `PartnerClient`:

```ts
const client: PartnerClient = {
  id: "acme-orders",
  partner: "acme",
  active: true,
  revision: 7, // change it on every write: the compiled client is kept by id and revision
  clientAuth: { method: "private_key_jwt", keys: [{ keyId: "a1", jwk: { kty: "OKP", crv: "Ed25519", x: "11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURo" } }] },
  requestSigning: { alg: "ed25519", keys: [{ keyId: "k1", jwk: { kty: "OKP", crv: "Ed25519", x: "11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURo" } }] },
  tokenBinding: { mode: "dpop" },
  ipAllowlist: ["203.0.113.0/24"],
};
```

**A route that requires more.** `partners.requests({ components })`
guards its routes with every check above, and also requires those
components in every call's signature there, besides the client's own:

```ts
app.use("/partner/payments", partners.requests({ components: ["idempotency-key"] }));
```

A call whose signature leaves one out is refused as
`signature-components`, and so is a client that does not sign. The names
are checked once, there: a `ConfigError` for one that is not a lower-case
field name or a derived component (`@query`, `@authority`), or for more
than 16. Mount one `requests()` per route, not a general one above it as
well: each run claims the signature's nonce, so a second sees a replay. On
Nest, `@PartnerRoute({ components })` does this (`@bunnery/nest/security`).

### The token endpoint

The token endpoint stays yours: `tokenEndpoint(issue)` authenticates the
client and hands `issue` what the token needs; you mint it. Give the
endpoint's URL as partners call it in the `tokenEndpoint` option: it is the
audience a client assertion names and the URL a DPoP proof there signs.

```ts
const partners = partnerVerification({ ...options, tokenEndpoint: "https://api.example.com/oauth/token" });

app.post("/oauth/token", partners.tokenEndpoint(async ({ client, confirmation, tokenType }) => ({
  access_token: await mint({ sub: client.id, cnf: confirmation }), // your signer
  token_type: tokenType,
  expires_in: 600,
})));
```

`authenticateClient(req)` is the same check without the handler: it
answers `{ ok: true, client, keyId, method, address, confirmation,
tokenType }`, or `{ ok: false, status, error, description, reason, basic }`
for you to answer. The checks, in order:

| # | Check | Status | `error` | `error_description` |
|---|---|---|---|---|
| 1 | A `client_id`, and exactly one method presented (`Authorization: Basic`, a form `client_secret`, or a client assertion; a certificate counts only without the others) | 401 | `invalid_client` | "Exactly one client authentication method is allowed." |
| 2 | The client is known and active | 401 | `invalid_client` | "Unknown client." |
| 3 | The floor | 401 | `invalid_client` | "Client authentication failed." |
| 4 | The IP allowlist | 401 | `invalid_client` | "This client may not call from this address." |
| 5 | The method its policy names; any other is refused even if valid | 401 | `invalid_client` | "This client must authenticate with a client secret." (or the method it has) |
| 5a | `client_secret`: compared in constant time with every live hash | 401 | `invalid_client` | "The client secret is missing or not valid." |
| 5b | `private_key_jwt` (RFC 7523): the assertion type, one JWT, a live key, the signature, `iss` and `sub` the client, `aud` the token endpoint, `exp` within 5 minutes, then its `jti` claimed once | 401 | `invalid_client` | "The client assertion is not valid: …" / "The client assertion's jti was already used." |
| 5c | `tls_client_auth` (RFC 8705): the call's certificate is registered and live | 401 | `invalid_client` | "The client certificate is missing or not registered." |
| 6 | DPoP, when the client binds its tokens by DPoP: one proof for `POST` and the token endpoint, with no `ath`, its `jti` claimed once | 400 | `invalid_dpop_proof` | "The DPoP proof is not valid: …" / "The DPoP proof's jti was already used." |

- **Every answer has `Cache-Control: no-store`**, and a refusal after
  `Authorization: Basic` has `WWW-Authenticate: Basic`. The `reason`
  (`client-secret-invalid`, `assertion-replay`, …) is for your logs, never
  sent. `uniformErrors` drops the part after the colon and the method's
  name.
- **`confirmation`** is `{ "x5t#S256": thumbprint }` for certificate
  binding and `{ jkt }` for DPoP, the token's `cnf` claim; `tokenType` is
  `"DPoP"` for a DPoP-bound token, otherwise `"Bearer"`.
- **The replay store failing** answers `503` `temporarily_unavailable`
  with `Retry-After: 5`, never a token.
- **The grant type is yours to check**: the handler authenticates the
  client whatever `grant_type` says.

**Client secrets** are made by the server, never chosen by the partner:

```ts
import { issueClientSecret } from "@bunnery/security/partners";

const { secret, credential } = issueClientSecret(); // credential: { keyId, sha256 }
// Store the credential in clientAuth.secrets; show the secret to the partner once.
```

The secret is 32 random bytes as base64url, and only its SHA-256 is kept.
To rotate, add the new credential beside the old one and set the old one's
`notAfter`: both work until then, and `keyId` says which one matched.

### The checks, in order

Cheap checks come first, the cryptography next, and the replay claims last,
so a forged call never reaches the replay store. The first that fails is
answered with problem+json, `{ type: "about:blank", title, status, code,
detail }`, and `Cache-Control: no-store`:

| # | Check | Status | `code` |
|---|---|---|---|
| 0 | Your `token(req)`: none, or not valid | 401 | `token-missing`, `token-invalid` |
| 0b | The token's client is known and active | 401 | `client-unknown`, `client-inactive` |
| 0c | The floor (below) | 401 | `client-below-floor` |
| 1 | The IP allowlist | 403 | `address-not-allowed` |
| 2 | Certificate binding: the token's `cnf.x5t#S256` is the call's certificate | 401 | `certificate-missing`, `certificate-binding-mismatch` |
| 3 | DPoP, when the client binds by DPoP or the token has `cnf.jkt`: the `DPoP` scheme (a bound token sent as `Bearer` is refused), one proof for this method and URL, its `ath`, its key the token's, the token issued after `tokenBinding.since` | 401 | `dpop-required`, `dpop-proof-invalid`, `dpop-key-mismatch`, `dpop-token-predates-requirement` |
| 4 | The request signature, when the client signs | 401 | `signature-missing`, `signature-malformed`, `signature-components`, `signature-algorithm`, `signature-window`, `signature-unknown-key`, `signature-invalid`, `signature-digest` |
| 5 | The DPoP proof's `jti`, then the signature's nonce, claimed once | 401 | `dpop-replay`, `signature-replay` |

- **The token's problems carry `WWW-Authenticate`**: `Bearer, DPoP
  algs="EdDSA ES256"` with no token; `error="invalid_token"` for a token
  that is not valid, an unknown or switched-off client and the certificate
  rows; `DPoP error="invalid_dpop_proof"` for a bad or replayed proof.
- **A signature** must cover `@method` and `@target-uri`, and with a body
  `content-digest` and `content-type`, plus the client's `components`. It
  needs `created`, `expires` (at most 300 s after it, with 30 s of clock
  skew either side), `nonce` and `keyid`; an `alg`, if sent, must be the
  client's. With a `tag` set on the client, the signature carrying that
  `tag` is checked; without one, a call must carry exactly one signature.
  The label is never read. The digest is checked over the body's bytes as
  received, after the signature verified, so keep `retainBuffer` on (the
  default).
- **A key is live** from its `notBefore` until its `notAfter`, so during a
  rotation the old and the new key both pass, each under its own key id.
- **The replay store failing** (it throws or rejects, or a memory store is
  full) answers `503` `replay-store-unavailable` with `Retry-After: 5`,
  never a pass, and logs an error at most every 10 seconds.
- **`detail`** says what to fix, for example "The request signature is not
  valid (window): …". `uniformErrors: true` answers one text per status
  instead, keeping the `code`. `debugSignatureBase: true` adds the server's
  signature base to a `signature-invalid` answer, as `base`, for a partner
  to compare with its own; it is refused when `NODE_ENV` is `production`.

### The public URL and the proxies

Partners sign the URL they call, `https://api.example.com/partner/orders?…`.
Behind a proxy the request's own URL is the internal one, so `@target-uri`,
`@authority` and a DPoP proof's `htu` are built from `publicOrigin` and the
path and query as received, never from `Host` or `X-Forwarded-*`. For
several host names, `publicOrigin` takes a function of the request that
answers one of your origins. Tell partners not to re-order the query, nor
to add or drop a trailing slash, after signing.

A client's address is the socket peer. `proxies` (at most 20 addresses and
ranges) lists the only peers whose `X-Forwarded-For` counts, whatever the
app's own `trustProxy` trusts: trusting a proxy for analytics is not
trusting it for a partner's allowlist. Have the proxy overwrite
`X-Forwarded-For`, never append to it.

### The floor

`floor: "production"` (the default) refuses, when `NODE_ENV` is
`production`, a client that uses none of a client certificate
(`tls_client_auth`), request signing and DPoP: a copied bearer token alone
would pass. The IP allowlist does not count. `"always"` enforces it
everywhere, `"off"` nowhere. A client below it is refused with
`client-below-floor`, and logged as an error once per revision.

### The rules of a client

Every new revision the callback answers is checked; a client that breaks a
rule throws @bunnery/common's `ConfigError` naming it and each rule, which
your error handler sees. `partnerClientSchema` is the same check as a
Standard Schema, for a form or a save.

- Certificate binding needs `tls_client_auth`.
- Each method has at least one credential, and at most 3; when there are
  several, every one but the last to end must end within 30 days.
- Key ids (`[\w.-]{1,64}`) are unique within the client, so one key id
  names one credential and one algorithm.
- Public keys are Ed25519 JWKs without `d`; HMAC secrets have at least 32
  bytes; certificate thumbprints are 43 base64url characters.
- Allowlist entries are addresses or ranges; `0.0.0.0/0` and `::/0` are
  refused (leave the list empty to allow any address).

`tls_client_auth` and certificate binding read the client certificate
that @bunnery/common's `./mtls` decided for the call (`clientCertificate(req)`):
verified by the `Bun.serve` handshake, by `serveMtls()`, or by a trusted
proxy through `forwardedClientCertificate()` mounted before
`partners.requests()` and the token endpoint. A call with none, or one the
handshake verified without saying which certificate it was, is refused with
`certificate-missing`; so is every certificate client when no source runs.

### Recording partner calls

`record` is called with every refusal, from `requests()` and from the
token endpoint (`partner.refused`), every verified call and every client
the token endpoint authenticated (`partner.request`), and the first verified call of a client from an
address it has not called from in 90 days, when it is not the client's
first address (`partner.newAddress`). Each event is a `PartnerEvent`:
its `type`, `at`, `endpoint` (`"requests"` or `"token"`), the `client` and
its `partner` once the client is known (a refusal before that, such as a
missing token or an unknown client, names none, so an id a caller made up
is never recorded), a refusal's `code`, `status` and `reason`, the
`address` and its `addressKey` (an IPv6 address by its network), the
`method`, the `path` without its query, and the `keyId` of a signed call.
`record` is synchronous and never awaited; an error it throws is logged and
the call goes on.

`analyticsPartnerHook()` from `./analytics` is a `record` that feeds the
analytics, as `analyticsHook()` does for the engine's decisions:

```ts
import { analyticsPartnerHook } from "@bunnery/security/analytics";

const partners = partnerVerification({
  // …
  record: analyticsPartnerHook({ recorder, ring, redactor }),
  security, // the engine: the addresses are remembered in its shared store
});
```

- **Counters**: `partners.refused { client, code }` (the client `(none)`
  before it is known), `partners.requests { client, key, endpoint }` (each
  verified call and each client the token endpoint authenticated, under the
  key id of the credential that matched, `(none)` for an unsigned call, and
  the endpoint, `requests` for a call and `token` for the token endpoint:
  the control plane's "last used" of a credential, and of a client's last
  call) and
  `partners.new-address { client, kind: "ip", subject }`.
- **Events**, with `ring`: each refusal as a `block` under the rule
  `partner:<code>`, each new address as a `log` under
  `partner:new-address`, filed under the address key, with the client,
  its partner, the code and the reason in the event's `sample.partner`, and
  the method and the redacted path when a `redactor` is given. The ring's
  caps apply. A verified call is counted, never kept as an event.
- **The address memory**: with `security`, in the engine's shared store,
  under keys that hold neither the client id nor the address, so a fleet
  learns each address once, keyed as the engine's policy keys addresses
  (`keys.ipv6Prefix`). Without it, each process remembers its own, at most
  10,000 clients and addresses, an IPv6 address by its `/64`. A refused
  call never teaches an address. Nothing here delays a call: the memory is
  read after the call went on. When the store fails, the process's own
  memory answers, logged at most every 10 seconds.
- **Alerts**: `alertRulePreset("partnerFailures", …)` raises one alert per
  client with 5 refusals in 10 minutes (the `client` named in the alert;
  refusals before a client was known count under `(none)`), and
  `alertRulePreset("partnerNewAddress", …)` one per client with a new
  address in the last 10 minutes. Both stay listed until acknowledged
  ([Alerts](#alerts)).

### The store-backed registry

`partnerRegistry({ store })` keeps the clients, and the gateway's settings,
in a [security store](#the-store), and its `clients` is the callback
`partnerVerification()` takes:

```ts
import { partnerRegistry, partnerVerification } from "@bunnery/security/partners";

const registry = partnerRegistry({ store, security }); // security: createSecurity()'s engine, optional
const partners = partnerVerification({
  ...(await registry.settings()), // publicOrigin, tokenEndpoint, proxies, floor
  clients: registry.clients,
  token: (req) => verifyAccessToken(req),
  replay: replayStore(cache),
});

await registry.put(client, { ifRevision: null, by: "ops@example.com", reason: "onboarding" });
await registry.putSettings(
  { publicOrigin: "https://api.example.com", proxies: ["10.0.0.0/8"] },
  { ifRevision: null, by: "ops@example.com", reason: "gateway" },
);
```

- **Fresh on the next call.** A client is read once and kept; the store's
  change feed (pushed, or polled every `pollIntervalMs`, 250 by default)
  drops the one a write names, in this process or another sharing the
  store, and everything kept is dropped every 60 seconds whatever the feed
  said. While the feed fails, every call reads the store, and the failure
  is logged as an error.
- **Writes** are compare-and-set: `put(client, { ifRevision, by, reason })`
  writes only over the stored revision (`null` for a new client) and
  answers `{ ok, revision }`; the store's revision becomes the client's
  `revision`. Who changed it and why are kept with it. The client is checked
  by [the rules](#the-rules-of-a-client) first, and a key id it ever had
  keeps its kind for good: a key id that was an Ed25519 signing key is
  refused for an HMAC secret revisions later. `remove(id, ifRevision)`
  deletes one.
- **Settings** are the options of `partnerVerification()` that belong to
  the deployment (`publicOrigin`, `tokenEndpoint`, `proxies`, `floor`),
  checked as it checks them, and the gateway's certificate source,
  `certificate: { from }`: a preset of `forwardedClientCertificate()`
  (`"rfc9440"`, `"envoy"`, `"aws-alb"`, `"gcp"`, `"nginx"`, `"cloudflare"`,
  `"traefik"`) or `{ header, thumbprint?: true }`, absent when the
  handshake's own certificate is used or none is. `partnerVerification()`
  does not take `certificate`: the app passes it to
  `forwardedClientCertificate()` with the same `proxies`. It reads its
  options once, so a change to the settings applies when the app builds it
  again.
- **The control plane** manages the registry for you: see
  [Partners in the control plane](#partners-in-the-control-plane).
- **HMAC signing secrets** are stored as base64url text, which a store
  built with [`sealedFields()`](#sealing-secrets-at-rest) seals by default
  (`partnerClient.requestSigning.secrets.*.secret`).
- **A sealed secret that no longer opens** (its sealing key left the ring,
  or the value was changed or copied from another document) is answered as
  a credential that is never live: a call signed with it is refused as
  `signature-unknown-key`, and the client's other settings still apply. It
  is logged once per client and key id, as an error naming both (with
  `warning: "partners.sealed-unreadable"`) and never a value, and
  `registry.unreadable()` lists it. Issue the client a new secret to
  recover.
- **The `partners.sealed-unreadable` warning.** Given the engine
  (`security`), the registry also raises it there, through
  `security.reportWarning()`, when such a secret is found and each minute
  while any is unreadable: it is in `status().warnings` and `onWarning`,
  and an agent's heartbeat carries it to the control plane, where an
  `agentWarning` alert rule can watch it (`kinds:
  ["partners.sealed-unreadable"]`). The warning names how many secrets and
  since when; the client and key ids stay in the host's log. It is in force
  for 5 minutes after it was last raised, so it clears within 5 minutes of
  the secret being issued again. `security.reportWarning(kind, message,
  since?)` takes this kind alone, and throws a `TypeError` for any other.
  The method is optional on the `Security` type, so a `Security` written by
  hand need not have it; the registry then only logs.

**Rotation.** `rotateCredentials(list, next, overlapDays)` adds the new
credential, drops those that already ended, and ends every other one 1, 7
or 30 days from now, so both work through the overlap:

```ts
const { secret, credential } = issueClientSecret(); // show `secret` to the partner once
const secrets = rotateCredentials(current.clientAuth.secrets, credential, 7);
await registry.put(
  { ...current, clientAuth: { method: "client_secret", secrets } },
  { ifRevision: Number(current.revision), by: "ops@example.com", reason: "yearly rotation" },
);
```

Revoking a credential is leaving it out of the list; switching a client off
is `active: false`.

## Presets

A policy gets built-in rules without writing them, each with an id
(`PRESETS` lists them), and switches each in `presets`:

- `true`: on, **as it ships** (enforced, or in dry run for the presets that
  ship in dry run, `not_found_per_minute` and `login.failure-rate`). Leaving
  a preset out is the same as `true`.
- `"enforce"`: on and enforced, whatever mode it ships in.
- `false`: off.

Any other value is refused. A rule of the policy's own with a preset's id
replaces the preset.

```ts
presets: { "per-ip": false, not_found_per_minute: "enforce" },
limits: [{ id: "per-user", limit: 300, window: "1m", key: "user" }], // replaces the preset
```

- **On**: `per-ip` (600 a minute per address and route) and `per-user`
  (1,000 a minute per user), enforced; and the sensitive endpoints' rules,
  which count only on routes marked with their profile: `login.account`
  (10 a minute per address and attempted username), `login.ip` (30),
  `login.ip-failures` (20 failures in 15 minutes: a challenge) and
  `login.ip-failures-ban` (50: a one-hour ban); `mfa.account`, `mfa.ip`,
  `mfa.failures`; `otp.ip`, `otp.ip-hour`, `otp.destination` (3 in ten
  minutes), `otp.destination-day`, `otp.prefix` (100 an hour per country
  and area code, against SMS pumping); `reset.ip`, `reset.ip-hour`,
  `reset.destination`; `signup.ip`.
- **On, in dry run**: `not_found_per_minute` (120 route-not-found answers a
  minute: a day's ban), which records the bans it would make. A verified
  crawler's not-found answers are not counted. On a plain `Bun.serve` it
  counts only the `404` answers `withSecurity`'s `routeNotFound` option names.
  `presets: { not_found_per_minute: "enforce" }` enforces it, `false` turns
  it off. And `login.failure-rate`, the global failure-rate rule (see
  [Sensitive endpoints](#sensitive-endpoints)): it records what it would
  answer and raises its warning; `"enforce"` answers.
- **Beside them**: `crawler`, the verified crawlers' own limit (see
  [Verified crawlers](#verified-crawlers)).

## Sensitive endpoints

A route's profile names it a sign-in (`login`), a second factor (`mfa`), a
code sent (`otp`), a password reset (`reset`) or a sign-up (`signup`):
`securityProfile("login")` in `./http`, `@SecurityProfile("login")` in
@bunnery/nest, `withSecurity`'s `profile` option. A limit or counted rule with
`profile` counts only there; `identify()` adds the attempted `username` or
the code's `destination`, which are keyed by their HMAC under
`createSecurity`'s `secret` (at least 32 bytes; required with a shared
store, the same in every process sharing it; a list while it is
[rotated](#rotating-the-keying-secret)), never kept in clear.

```ts
const security = createSecurity({
  policy,
  secret: process.env.SECURITY_SECRET,
  identify: (req) => ({ username: req.body?.email }),
});
app.post("/login", securityProfile("login"), uniformAuthResponse(), login);
// in the handler, or let the answer's status say it (401/403 failure, 2xx success):
security.signal(requestSecurity(req).facts, "auth.failure");
```

The login defences (`profiles.login`, on by default on routes marked
`login`; `false` turns them off):

- **Per attempted username**: after 5 failures in 15 minutes each attempt
  waits 1 s, then 2 s (`maxDelay`; no delay holds a request longer than 2 s),
  whatever its outcome; at 10 a challenge (the challenge flow's, a pass with a
  clearance; `429` without a flow); at 20 a soft lock for 15 minutes (`429`,
  clearance or not), which refuses the username from every device without a
  valid **device cookie** for it, so the owner's known device keeps signing
  in. `security.unlock(username)` lifts it.
- **Device cookies**: a success issues a signed `__Host-bun-security-device`
  cookie (a year); requests carrying one for the username count their
  failures apart. `installSecurity` and `withSecurity` set it;
  `security.deviceCookie(facts)` gives it to an app that answers itself.
- **Credential stuffing**: 10 distinct usernames failing from one address in
  an hour challenge it (a challenge ban), 30 ban it for an hour (distinct counts, through the
  shared store's `pfAdd` when there is one).
- **Password spraying**: 10 distinct addresses failing one username in an
  hour tag its requests `step-up` (`decision.tags`), for the app to require
  a second factor; a request carrying a valid device cookie for the
  username is not tagged, so the owner's known device signs in as usual.
- **A success from an address with 10 failures** is tagged `risky-success`
  and raises the `login.risky-success` warning.
- **The global failure-rate rule** (the `login.failure-rate` preset, on in
  dry run): a spray that uses a fresh address and a fresh username for every
  attempt repeats no key, so none of the above sees it. This counts the
  route's sign-in outcomes across every client, in the shared store, and
  trips when at least 20 of the last 5 minutes' attempts failed and the
  failure ratio is 3 × the route's own baseline (the 24 hours before the
  window, taken as at least 5 %; the threshold at most 90 %). A ratio, so a
  surge of ordinary sign-ins trips nothing. While tripped, and for 5 minutes
  after, it answers the attempts from a `hosting` address (IP intelligence)
  or a new device (no device cookie for the username): `respond:
  "challenge"` (the default), `"tag"` (`step-up`) or `"limit"` (a stricter
  limit per ASN, or for every hosting address). A sign-in with a valid
  device cookie for its username is never answered, whatever `to` says
  (`all` and a hosting address included), so the owner's known device
  keeps signing in, as with the password-spraying `step-up`. It raises the
  `login.failure-rate` warning as it trips, and `security.status()
  .loginFailureRate` shows each route's ratio and baseline. As it ships it
  only records what it would answer: turn it on with
  `presets: { "login.failure-rate": "enforce" }` once a challenge flow is
  set up (without one, a challenge is a `429`).

  ```ts
  profiles: {
    login: {
      failureRate: { window: "5m", baseline: "24h", factor: 3, minFailures: 20, hold: "5m",
        respond: "limit", to: ["hosting"], limit: { attempts: 10, window: "1m", by: "asn" } },
    },
  },
  ```
- **Outcome inference**: when the app signals neither `auth.failure` nor
  `auth.success` for a request, a `401` or `403` counts as a failure and a
  `2xx` as a success (`inferOutcome: false` turns it off).

`uniformAuthResponse({ minResponseMs })` (in `./http`) makes a marked route's
failures (`400`, `401`, `403`, `404`, `409`, `422`) one `401` problem
("Login failed") and holds every answer to at least 300 ms, so neither the
status, the body nor the time tells a missing account from a wrong password.
The engine's own answers (a refusal, a CAPTCHA rule's `captcha_required` or
`captcha_failed`) are sent unchanged, held to the same time, so a sign-in
page still learns it must draw the widget.

**Identifier checks**, where data is created (`security.check()`), not only on
routes:

```ts
await security.check(facts, "email", email); // in the code that creates the account or invite
```

throws a `SecurityRefusal` (`400`, `invalid_identifier`, one generic
message) for an email, phone number, username or domain matching an
`identifiers.patterns` entry (`*` and `?`, at least 4 literal characters),
a reserved domain (`example.*`, `.test`, `.invalid`, `.localhost`,
`.example`) or the operator's `ownDomains`; a match counts `pattern.hit`
under the request's client, so a counted rule can ban it. A job with no
request passes `undefined`. `check(facts, "password", password)` asks
`createSecurity`'s `breachedPassword` hook and refuses a breached password.

## Testing your policy with simulated attacks

`./testing` has the attacks this package defends against as request lists,
and a runner that sends them to your app and reports what happened. They
measure outcomes (each answer's status, the refusals and their problem
codes, where the first refusal came), never speed, and need no network: the
target is your app's socket-free `fetch()` (`fetchTarget`) or a
`withSecurity` handler (`handlerTarget`).

```ts
import { createSecurity } from "@bunnery/security";
import { credentialStuffing, fetchTarget, paced, pathScan, runAttack } from "@bunnery/security/testing";

let now = Date.now();
const security = createSecurity({ policy, secret, now: () => now });
// … installSecurity(app, security) and the app's routes …

const result = await runAttack(credentialStuffing({ path: "/auth/login", count: 1000, everyMs: 3000 }), fetchTarget(app), {
  advance: (ms) => { now += ms; }, // a six-hour attack runs in milliseconds
  settle: () => Bun.sleep(0),      // let each answer's outcome reach the engine first
});
expect(result.firstRefused).toBeLessThanOrEqual(10);

// The negative control: the same attack, the defence off, succeeds.
```

| Simulator | The attack |
|---|---|
| `credentialStuffing` | leaked username and password pairs from one address |
| `distributedGuessing` | one account's password guessed from many addresses |
| `passwordSpraying` | one password against many accounts, from a pool of addresses |
| `lowAndSlow` | attempts spread over hours, under any per-minute limit |
| `accountEnumeration`, `probeAnswers`, `enumerationLeaks` | telling real accounts from missing ones by status, body or time |
| `pathScan` (`PROBE_PATHS`) | ffuf-style probing of well-known paths, then a burst of dead links |
| `ipv6Rotation`, `addressRotation` | one client rotating addresses: inside one IPv6 /64, or Tor exits |
| `keyCardinalityFlood` | thousands of addresses, one request each, to swell the state tables |
| `burst` | many requests from one address at once, or `everyMs` apart |
| `forwardedForSpoof` | a client claiming another address in `X-Forwarded-For` |
| `crawl`, `spoofedCrawler` (`CRAWLER_USER_AGENTS`) | a search-engine crawler, verified or spoofed |
| `disposableSignups` | sign-ups with disposable addresses |
| `apiKeyAbuse` | one API key used from many addresses (a leaked key) |
| `crossSitePosts` | cross-site form posts with the victim's cookies |

A request may carry `at` (ms from the attack's start): `runAttack`'s
`advance` moves your fake clock there rather than waiting. `paced(attack,
everyMs)` spaces an attack's requests, `sequence(name, ...attacks)` runs
several one after another. The runner counts as refused any `403`, `429`
or `503`, any problem+json answer with a `code` except a `401` (a failed
sign-in made uniform is the app's answer), and a dropped connection (status
`0`, code `dropped`); `refused` replaces that test. `staticCrawlerResolver`
verifies crawlers from fixed DNS records, and `nthAddress` and
`ipv6InPrefix` give distinct public addresses (never an internal range,
which the engine lets past most layers).

## The policy

A policy is plain data. `compilePolicy(policy)` validates it and compiles it
(a CIDR trie for addresses, maps for users and keys); it throws a
`SecurityPolicyError` listing every issue. Unknown keys are refused (keys
starting with `$` are ignored), a duration needs its unit (`"5m"`,
`{ minutes: 5 }`), and a timestamp its time zone. `version: 1` names the
format; a policy without one reads as version 1, and a higher version is
refused with an error saying the policy is newer than this package (rather
than a list of unknown keys), so an older service tells a newer policy from a
broken one; that issue carries `code: "policy.newer"`, for a program to
tell "upgrade needed" from "malformed". `securityPolicySchema` is
the same validation as a [Standard Schema](https://standardschema.dev).
`SECURITY_POLICY_JSON_SCHEMA` describes the format's shape as a JSON
Schema (draft 2020-12: keys, types, enumerations, bounds; nothing required,
since a scope's policy is partial), for editors and form builders; the
validator stays the authority on the rest. The control plane's OpenAPI
document carries it as the `SecurityPolicy` component.
`security.load(policy)` swaps a new policy in at once, keeping the old one if
the new one is refused.

## A policy from a file or a store

`createSecurity`'s `policy` can name a policy kept in a security store
(`./store`) instead of holding one, and the engine follows it as it changes:

```ts
import { createSecurity } from "@bunnery/security";
import { policyFile, sqliteStore } from "@bunnery/security/store";

// GitOps: a reviewed JSON file in the app's repository, reloaded when it changes.
const security = createSecurity({
  policy: { store: policyFile("./security.json"), lastKnownGood: "./.security-lkg.json" },
});
await security.ready(); // the file's policy is in force

// Or published versions in a SQLite file several processes share.
const shared = createSecurity({ policy: { store: sqliteStore({ path: "./security.sqlite" }), id: "checkout" } });
```

- **Following.** The engine loads the policy's head version, then follows the
  store's change feed: pushed where the store can (`policyFile`,
  `memoryStore`), polled every 250 ms where it cannot (`sqliteStore`,
  `pollIntervalMs`), and reconciled with the head every 60 s whatever the feed
  said (`reconcileIntervalMs`).
- **A refused version is never swapped in.** A version that does not compile
  leaves the last known good policy in force, raises one `policy.refused`
  warning, and is not retried; the next good version loads. A failing store
  raises `policy.unavailable` once and changes nothing.
- **Last known good on disk** (`lastKnownGood: path`): every policy the
  engine accepts is written there atomically, mode `0600`, and read first at
  start, so a restart during a store outage enforces what was enforced
  before. Without it, the engine starts on an empty policy until the store
  answers; `ready()` resolves once the store has been tried.
- `security.status().policySource` says which version is in force, whether
  it came from the last-known-good file, what was refused, and whether the
  store is failing.

### The store

A security store holds documents with revisions (services, groups, operators,
list entries, … by kind), each policy's published versions with a head moved
by compare-and-set, and a change feed every write appends to in the same
transaction:

```ts
const store = sqliteStore({ path: "./security.sqlite" });
const read = await store.get("service", "checkout");
const written = await store.put("service", "checkout", { owner: "payments" }, read?.revision ?? null);
if (!written.ok) console.log("changed meanwhile:", written.conflict); // re-read and retry

await store.appendVersion("checkout", { id: "v2", policy, createdBy: "ann" }, "v1"); // ok: false if the head moved
const page = await store.list("service", { limit: 50, sort: "updatedAt", direction: "desc" });
const next = await store.list("service", { limit: 50, sort: "updatedAt", direction: "desc", cursor: page.next });
const { changes, head } = await store.changesSince(0n, 100);
```

| Store | Durable | Processes | Change feed | Notes |
|---|---|---|---|---|
| `memoryStore()` | no | one | pushed | tests, examples, one process |
| `sqliteStore({ path })` | yes | several on one host (WAL) | polled | @bunnery/sql's SQLite dialect; `syncSchema` on connect or by call; a `codec` encodes every body at rest ([sealing secrets](#sealing-secrets-at-rest)) |
| `postgresStore({ url })` | yes | several, on several hosts | pushed (`LISTEN`/`NOTIFY`; polled while `LISTEN` cannot be set up) | @bunnery/sql's Postgres dialect; writers take a per-store advisory lock so the change sequence commits in order and no reader skips a change; ids listed by code point whatever the database's locale; `syncSchema` and `codec` as SQLite's |
| `policyFile(path)` | the file | one | pushed (file watching) | read-only: one policy, every write refused |

**3.4.0 alters the audit table on first open.** The audit gained a
`real_actor` column (the id of whoever acted on an operator's behalf, for
`GET /audit?realActor=` and the chain check). A SQLite or Postgres audit
table made before 3.4.0 gets it when the store opens, without `syncSchema`,
so an upgrade needs no step of its own and no open is refused: a nullable
`ADD COLUMN` (no table rewrite, a brief lock), its index (`CONCURRENTLY` on
Postgres), then the existing rows filled from each entry's hashed body,
500 rows a batch and one row per statement, so no long lock is held. Several
processes opening at once alter it once (on Postgres they take an advisory
lock; a column or index another added counts as done), the audit's verify
passes throughout (a row not filled yet is skipped by the column check),
and the store logs one `info` line when it alters the table.

**On Bun below 1.4.4, a Postgres `syncSchema({ alterColumns: true })` that
retypes a column** would leave the store's prepared reads stale: Bun keeps
them, and Postgres refuses each with `cached plan must not change result
type` ([oven-sh/bun#29484](https://github.com/oven-sh/bun/issues/29484), fixed
in 1.4.4). So after such a sync the store reads through a fresh client, and
closes the old one when it closes. Other processes on the database keep
their stale reads until they reconnect: restart them after such a sync, or run
Bun 1.4.4 or later.

- **Optimistic concurrency.** Every `put` names the revision it read (`null`:
  it must not exist yet); a stale one answers `{ ok: false, conflict }` with
  the document as it is now. `appendVersion` names the head it was based on
  the same way. Two writers never both win.
- **Pages** are keyset pages: `next` is an opaque cursor bound to its walk
  (the kind, sort, direction and prefix); used with another walk it is
  refused, never read as page one.
- **A closed read**, for recovery: `get(kind, id, { open: false })` and
  `list(kind, query, { open: false })` answer each body as stored, without
  the store's `codec`. A sealed field stays `{ "$sealed": "…" }`, never
  opened and never a plain value, so a document whose sealed field no
  longer opens can still be read for its revision and its other fields. A
  store without a codec answers the same body either way.
- **Rotating the keying secret**: `rekeyStore(store, { secret, users,
  apiKeys })` moves the bans and drafts keyed under a previous secret to
  the current one ([rotating the keying
  secret](#rotating-the-keying-secret)).
- **`./testing`** has `runSecurityStoreConformance(name, factory, options)`,
  the `bun:test` suite every store passes (and a third-party one must), with
  a two-process race for a `multiProcess` store, and `faultyStore(store,
  { fail, delayMs })` for testing what an engine does when its store fails.
  The race's `crossProcess.options(store)` answers JSON data: it reaches the
  second process as JSON.

### Sealing secrets at rest

`@bunnery/security/sealing` seals the secrets a store keeps (an
agent's HMAC secret, a webhook's URL and signing secret, a break-glass TOTP
seed), so a copy of the database, a dump or a backup does not hold them in
clear. It needs the optional peer `@bunnery/cache`, whose
`./encryption` envelope it uses (AES-256-GCM under a key derived per seal):

```ts
import { sealedFields } from "@bunnery/security/sealing";
import { postgresStore } from "@bunnery/security/store";

const codec = sealedFields({
  keys: [
    { id: "2026-11", key: process.env.STORE_KEY_2026_11! }, // seals: openssl rand -base64 32
    { id: "2026-10", key: process.env.STORE_KEY_2026_10! }, // still opens
  ],
});
const store = postgresStore({ url: process.env.SECURITY_STORE_URL!, codec });
```

- **Field by field.** Only the named fields are sealed; every other field
  stays as it was, so the store's lists and filters, and a person reading
  the table, still see what a record is. At rest a sealed field is
  `{ "$sealed": "<base64url>" }`.
- **What is sealed by default** (`DEFAULT_SEALED_FIELDS`): `agentKey.secret`,
  `serviceIdentity.secret`, `alertChannel.url` and `alertChannel.secret`,
  `operator.totpSeed`, and a partner client's HMAC signing secrets
  (`partnerClient.requestSigning.secrets.*.secret`). Policies and bundles are not: they hold no secret (a
  service identity's `verifier` is its token's SHA-256, and the bundle
  signing key never reaches the store), and the control plane diffs and
  reviews them. `fields: { doc: { <kind>: ["path", "list.*.field"] }, policy:
  [...], bundle: [...] }` replaces the default; a `*` stands for every element
  or property.
- **Bound to its place.** A sealed value opens only in the table, kind,
  document id, version and field (array indexes included) it was sealed
  for. Copied to another row or field by someone with write access to the
  database, it is refused, and the read rejects with a `SealedFieldError`
  (`reason`: `"auth"`, `"unknown-key"`, `"malformed"`, `"unsealed"`) that
  names the place and the key id, never a value. A plain value planted in a
  sealed field is refused too, unless `acceptUnsealed: true`, which is for
  a store that held its secrets before sealing was turned on. What sealing
  does not stop: someone who can write the database putting back an
  **earlier** value of the same field of the same row.
- **Rotation.** Put the new key first: it seals every write from then on,
  and the old keys keep opening what they sealed. `await resealStore(store,
  codec)` then rewrites each document still sealed under an older key (or
  holding a plain value, with `acceptUnsealed`) at the revision it read,
  which uses a revision and a change per document; one changed in between is
  counted as a conflict and left as its writer sealed it. Once it reports
  nothing left, drop the old key. Pass the store's codec, or one built from
  the same keys and fields (a separate script may build its own): what is
  stale is what the store's codec found. A codec that seals under another
  key or other fields than the store's, or a store built without a
  `sealedFields()` codec, is a `ConfigError` rather than a report of
  nothing to do. (Before 4.4.0 any codec but the store's own instance
  reported `resealed: 0`; if you resealed that way, run it again before
  dropping the old key.)
- **Keys** come from the environment or a secret manager, never from the
  store they protect. The codec is synchronous: resolve a KMS's keys before
  building it, and build a new codec (and store) to take a new ring.
- **A key that changed or was lost.** A value sealed under a key the ring
  no longer has (or another key under the same id) never opens again, and
  is never read as a plain value: every read of that document rejects with
  a `SealedFieldError`. A closed read (`{ open: false }`, [the
  store](#the-store)) still answers its revision and its unsealed fields.
  The control plane recovers an agent key this way: `GET /agents` lists it
  as `unreadable` beside the others, and rotating it replaces the secret
  ([agents](#agents-the-control-plane-on-other-hosts)). Keep every key
  that still seals something until `resealStore` reports nothing left.
- **Upgrading from 4.1.0 or earlier with a `Buffer` key:** what was sealed
  then no longer opens.
  [The changelog](https://github.com/bunnery/bunnery/blob/develop/CHANGELOG.md)
  of 4.2.0 says how to seal it again.

## Events and analytics

`@bunnery/security/analytics` turns decisions into the numbers and
events an analytics page reads, without letting an attack's volume, or a
credential, reach the store.

```ts
import { createSecurity } from "@bunnery/security";
import {
  analyticsHook,
  createAnalyticsRecorder,
  createEventRing,
  createRedactor,
} from "@bunnery/security/analytics";

const recorder = createAnalyticsRecorder({ service: "api" });
const ring = createEventRing({ service: "api", recorder });
const security = createSecurity({
  policy,
  secret: process.env.SECURITY_SECRET!,
  onDecision: analyticsHook({ recorder, ring, redactor: createRedactor() }),
});
// Each second: ring.take(500) and recorder.flush() make an agent's batch.
```

- **Counters** (`createAnalyticsRecorder`), per minute: requests by action,
  by route, by rule (and dry run), by country, by ASN (200 a minute, then
  `(other)`), answers by status class, a decision-latency histogram. Exact
  refusals per subject per day (`refused`), and each minute's 100 most
  refused and busiest subjects by space-saving (`top.refused`,
  `top.requests`). At most 2,000 rows a minute; past any bound a value is
  counted under `(other)` and the overflow under `analytics.overflow`.
- **Events** (`createEventRing`): every refusal, challenge or dry-run hit,
  and one `allow` in a thousand. At most 10 a minute per subject and rule,
  30 per subject, 600 per rule, 1,000,000 a day; past a cap the request is
  only counted (`events.capped { cap }`, with an `events.capped` warning at
  most once a minute), and the ring holds 10,000 (`events.dropped`).
- **What an event keeps** (`createRedactor`): the method; the route's
  template, or the path with credential-looking segments as `:redacted`;
  the query and the headers with sensitive names (`password`, `token`,
  `key`, `session`, `cookie`, … by substring, any case) and
  credential-looking values (a JWT, `Bearer …`, a card number, a long key)
  as `[redacted]`; a JSON or form body the same way, 4 KB in all, and only
  its field names on a `login`, `mfa`, `otp`, `reset` or `signup` route;
  any other body its type and length only. The answer keeps its status and
  headers, and a body only when the engine answered itself.
- **Subjects** are the engine's keys: the address, and the HMACs of the API
  key id, the username and the user id. A raw user id or key id is never
  kept, so the `user` subject kind needs nothing of the app. A rule id that
  names a key or a user (`apiKey:…`, `user:…`, `ban:user:…`) is rewritten
  to the request's own key.
- **At the control plane**: `createSecurityApi({ agentEvents: {
  authenticate } })` adds `POST /agent/events`: on an adapter that defers
  bodies (`secureAdmin`'s does), the agent is authenticated in a `use`
  middleware while the request's body stream is still unread (measured on a
  real socket; what the runtime has already buffered is not covered, and an
  adapter that reads bodies before routing has read it first), each agent
  is rate limited, the body is at most 1 MiB as sent and 8 MiB unpacked,
  and a batch is stored once by its id (`ingestEventBatch`). With `agents`
  set (below), the route runs on the agents' own signed requests instead,
  the same way round: the headers in the guard, the body's signature in the
  handler; `agentEvents` is then left out.
  `analyticsMaintenance(store).start()` rolls minutes into hours and hours
  into days, and deletes by retention (events 14 days, minutes 7, hours 90,
  days 400; at most 90, 30, 400 days and 5 years), on a timer or from a
  @bunnery/jobs schedule.
- **In the store** (`./store`): `appendEvents`, `addCounters`,
  `listEvents`, `series`, `topK`, `rollup`, `deleteBefore` on
  `memoryStore`, `sqliteStore` and `postgresStore`
  (`capabilities.analytics`). A counter for an hour already rolled up is
  added to it too, so a late batch is never lost from the rollups.

## The control plane's management API

`./control` is the control plane: services, groups and sibling-service
identities, a policy per scope with drafts, published versions and
inheritance, signed bundles per service, approvals and roles. It runs on an
admin listener, never on a protected service's public one.

```ts
import {
  createSecurityApi,
  fileCheckpointSink,
  secureAdmin,
} from "@bunnery/security/control";
import { sqliteStore } from "@bunnery/security/store";

const api = createSecurityApi({
  store: sqliteStore({ path: "./security.sqlite" }),
  authenticate: (req) => sessions.operatorOf(req), // your SSO or login; null for nobody
  owners: ["op_alice"],                            // the first owner, from configuration
  stepUp: { verify: (req, op) => mfa.isFresh(req, op), challenge: () => "/mfa" },
  signing: { keyId: "sk_2026_11", privateKey: process.env.BUNDLE_SIGNING_KEY! }, // Ed25519
  audit: {
    signing: { keyId: "ak_2026_11", privateKey: process.env.AUDIT_SIGNING_KEY! }, // another Ed25519 key
    sinks: [fileCheckpointSink("/var/log/security/checkpoints.jsonl")],
  },
});
const admin = await secureAdmin({ port: 9443, api }); // 127.0.0.1 unless told otherwise
```

- **A public address.** `secureAdmin` binds loopback or an internal address.
  Any other (`0.0.0.0`, `::`, a public IP, a host name) needs
  `allowPublicBind: true` and one of two things in front: required client
  certificates, meaning `tls.requestCert: true` with a `tls.ca` of your own
  (`tls.rejectUnauthorized: false` or no `ca` is refused, and an unset
  `rejectUnauthorized` is set to `true`), or a trusted proxy (`trustProxy`).
- **Agent keys bound to a certificate.** `secureAdmin({ tls })` verifies
  client certificates on a plain `Bun.serve` listener, which cannot say which
  certificate it was, so an agent key made with `certificate` is always
  refused there. Serve the API through `serveMtls()`, or behind a proxy that
  forwards the certificate (`forwardedClientCertificate()`), for those keys.

- **Scopes and inheritance.** A policy is kept per scope: `global`,
  `group:<id>` (groups nest up to 4 deep) and `service:<id>`. A service's
  effective policy is global ← its groups, outermost first ← its own:
  objects merge by key, limits, counted rules, request rules and list
  entries by `id` (a lower scope overrides one, or turns it off with
  `{ id, mode: "off" }`), lists union. An item marked `locked: true` cannot
  be overridden below it. `GET /services/:id/effective` (and
  `GET /groups/:id/effective`) shows the result with each field's origin
  (`origins`, path → scope) and each locked item's locking scope
  (`locked`, path → the outermost scope that set `locked: true`).
  `mergePolicies(layers)` and `diffPolicies(before, after)` (in
  `./control`) do the same merge and diff in code; each reads a policy as
  the JSON it is written as, so a member left `undefined` is no member.
- **Drafts and publishing.** `PUT /policies/:scope/draft` saves a draft by
  the revision read (a stale one is a `409` with the current draft); it must
  compile over the scopes above it. `POST /policies/:scope/publish` names
  the head it was based on (`409` if someone published meanwhile), appends a
  version, and recompiles and signs the bundle of every service under the
  scope. `rollback` publishes an older version's content as a new version.
- **Bundle repair.** A publish cut off between appending its version and
  writing its bundles (an instance dying there) is caught up by the repair
  pass: at start and every `bundleRepair.interval` (`"1m"`; `false` turns it
  off, and `api.repairBundles()` runs it by hand), each instance recompiles
  any service bundle whose policy versions are behind its scopes' heads. A
  head that moved within half the interval (at most 30 s) is left to its
  publish; a repair is claimed in the store, so one instance makes it; at
  most 100 a pass; each is audited as `bundle.repair` by `system`.
  `api.close()` stops the pass.
- **Bundle renewal.** The same pass re-signs a bundle whose policy has not
  changed once less than half of `bundleTtl` is left before its expiry (3.5
  days with the default 7): the same effective policy, a new version and a
  new expiry, claimed like a repair and audited as `bundle.repair` with the
  old `expiresAt` in `before`. So a stable policy's bundle never expires
  while the pass runs; with `bundleRepair: false`, call
  `api.repairBundles()` more often than half of `bundleTtl`.
- **Dangerous changes** (a rule from dry run to enforced on production, an
  action raised, an allow entry added or widened, the ladder changed) need
  the scope's name typed in `confirm`, or with `approvals: "two-person"` a
  second operator's approval (`202` with the approval; never its author;
  24 hours). `emergency: true` publishes at once and opens a review. An
  approval is decided by an operator with the permission its change needs on
  its scope (`policy:publish`, `roles:write`, `identities:write`, or
  `bans:write` for a bulk lift). A policy change's approval shows what it
  would publish: `GET /approvals/:id/diff` (against the version it expects,
  never the scope's draft, which may have moved on; `approvals:read` and
  `policy:read`) and `POST /approvals/:id/impact` (its impact estimate;
  `rules:test` and `policy:read`).
- **Someone acting on an operator's behalf** (3.4.0): `authenticate` may
  return the operator with a `realActor` (`{ id, name? }`), the person at
  the keyboard when it is not the operator, such as an admin impersonating
  them (@bunnery/auth's `authOperator` fills it from better-auth's
  `impersonatedBy`). Permissions stay the operator's.
  - **"A second operator" is a second person.** An approval records
    `authorRealActor` and `decidedByRealActor` (`null` when none). A
    decision (approve, reject, or closing a review) is refused with
    `403 self_approval` when the decider and the proposal share anyone among
    their operators and real actors, in both modes. An approval opened
    before 3.4.0 is compared by its author alone.
  - **`onBehalfOf`** says what such a request may do: `"allow"` (the
    default) everything the operator may, under that check; `"read-only"`
    reads only (plus `POST /rules/test` and the two `impact` estimates, which
    change nothing), every change answered `403 acting_on_behalf`;
    `"refuse"` nothing, every request answered `403 acting_on_behalf`, the
    live stream and WebSocket included. A refusal is audited as
    `access.refused`.
  - `GET /operators/me` returns `realActor` (or `null`), and every audit
    entry made with one carries it on its actor (`actor.realActor`).
- **Operators by name.** Answers name operators by id (an approval's
  `author`, an audit entry's `actor`, a version's `createdBy`, …). To show
  people instead, give `operatorNames`, a lookup of ids to display names
  from your directory:

  ```ts
  createSecurityApi({
    // …
    operatorNames: async (ids) => Object.fromEntries((await users.byIds(ids)).map((u) => [u.id, u.displayName])),
    // or { lookup, ttl: "5m", max: 1000 }: how long a name is kept, and how many
  });
  ```

  - `POST /operators/lookup` (`{ ids, scope? }`, 1 to 100 ids) answers
    `{ operators: [{ id, name }] }`, one per distinct id in the order
    asked, `name` `null` for an id the lookup does not name. The caller is
    always named by `authenticate`, so without `operatorNames` the route
    names them alone and `GET /meta` answers `operatorNames: false`.
  - It needs `operators:read` on the scope asked (`global` by default),
    which the built-in `viewer` role holds, so every role does; under your
    own `authorize`, grant it for names to show. It is a read: allowed under
    `onBehalfOf: "read-only"`, and not audited.
  - The lookup is asked once per request for the ids its cache does not
    hold, and each name, or the lack of one, is kept for `ttl` (`"5m"`;
    `1s` to `24h`), at most `max` ids (`1000`). Requests made at once share
    one call. Each failed lookup is logged as one warning and answers
    `null` names, not cached, so a directory outage shows ids instead of
    failing a screen.
  - Names are display only: never stored with, hashed into or exported
    from the audit chain, which keeps the ids. A name is trimmed and cut at
    200 characters. @bunnery/auth's `authOperatorNames(auth)` is this
    lookup over better-auth's users.
- **Idle timeout**: an operator inactive for too long is signed out, or their
  screen locked, by the server, whatever their browser does. Off until an
  admin turns it on
  (`PUT /session-policy`: `sessions:write`, a step-up, and always an approval
  under `approvals: "two-person"`), or the host sets `maxIdle`:

  ```ts
  createSecurityApi({
    // …
    sessions: {
      // Ends operator.sessionId in your app; also called without a request.
      end: async (operator, exchange) => await sessions.delete(operator.sessionId),
      // For onExpire: "lock", both: what each operator can unlock with, and
      // the check of what they gave, against their existing session.
      factors: async (operator) => ["password", "totp"],
      verify: async (req, operator, { password, code }) => true,
      maxIdle: "30m", // optional: on from the start, never longer
      // optional: the setting in force until an admin saves one
      policy: { enabled: true, timeout: "5m", onExpire: "lock", unlockWith: "totp-or-password" },
    },
  });
  ```

  - **The host's default setting** (`sessions.policy`): any fields of the
    setting, the rest from the default (off, `15m`, warned `1m` before,
    activity all but `scroll` and `read`, `logout`, `password`). It is in
    force until an admin saves one with `PUT /session-policy`, which then
    replaces it (within `maxIdle`). With `maxIdle` it is on, and its
    `timeout` defaults to `maxIdle`; a `warnBefore` left out is at most half
    the timeout. `createSecurityApi` checks it as a saved one is checked and
    throws a `ConfigError` for one that cannot hold: `onExpire: "lock"`
    without `factors` and `verify`, a timeout outside `1m` to `24h` or above
    `maxIdle`, an unknown value.

  - **What counts as activity**: a change, and what the browser reports with
    `POST /session/activity` (`pointer`, `keyboard`, `scroll`, `navigation`,
    `read`), each if the setting chooses it. Other requests, refreshes and
    the live stream never do. In the last `warnBefore` only a change and
    `confirm` ("Stay signed in") count.
  - **`GET /session`** answers the caller's session, and so do
    `POST /session/activity` and `POST /session/unlock`:
    `{ operatorId, idle }`, where `idle` is `null` while the timeout is off
    (or for a caller it does not apply to) and otherwise
    `{ state, timeoutMs, remainingMs, warnBeforeMs, activity, onExpire,
    unlockWith }`. `timeoutMs` is the timeout's length in force (the host's
    `maxIdle` applied), `remainingMs` how much of it is left (`0` while
    locked). Asking never extends it.
  - **At the end** every request of that session answers
    `401 session_expired`, its live connections close (a WebSocket with 4401)
    within 10 seconds, `end` is called, and `session.expire` is audited. The
    record is kept for 90 days, so the old cookie stays refused.
    `POST /session/end` signs out at once.
  - It needs `authenticate` to return a `sessionId`; a caller without one (a
    script) is exempt. A break-glass session follows it too.
  - **Locking** (`onExpire: "lock"`, which needs `factors` and `verify`):
    at the end the session is `locked` instead. Every request answers
    `401 session_locked` and its live connections close (4401), but the
    host's session stays; `GET /session` says `state: "locked"`, and
    `POST /session/unlock` with what `unlockWith` asks for (`password`,
    `code`, or both) opens it again, from then (`session.lock` and
    `session.unlock` are audited). A wrong try answers `422 unlock_failed`
    with `attemptsLeft`, and does not say which of two was wrong; the fifth
    signs the person out. Each try is counted before it is checked, so
    parallel guesses on several instances are still five, and a code is
    used once, even where the host would take it twice (`session.unlockFailed`).
    `POST /session/end` signs a locked session out. It is signed out instead
    of locked when its browser never asked about it (`GET /session` or
    `POST /session/activity`: an older UI, which shows no lock screen), when
    it is break-glass or someone acting on another's behalf, and when
    `factors` does not list what the setting asks for. A session locked for
    90 days is signed out.
  - **`unlockWith: "totp-or-password"`** asks each person for their
    authenticator's code when `factors` lists `totp` for them, and for their
    password when it does not; someone with neither is signed out. The
    session's answers (`GET /session`, `POST /session/activity`,
    `POST /session/unlock`) give `idle.unlockWith` as resolved for the
    caller (`totp` or `password`), so the lock screen shows the right field.
    It is their factor, not a choice: the other one given instead is a wrong
    try, counted. A session keeps the factor it locked with until it is
    unlocked.
  - **The host's own routes** (`api.sessions`): the timeout refuses a locked
    or expired session only on the management API. To refuse it on your
    app's routes too, check it there:

    ```ts
    app.use(async (req, res, next) => {
      const session = await api.sessions.check(req, res);
      if (session.problem !== null) {
        res.status(session.problem.status).json(session.problem); // 401 session_locked or session_expired
        return;
      }
      next();
    });
    // After a change on your own routes, so working there keeps the session open:
    await api.sessions.activity(req, ["write"], res);
    ```

    `check(req, res?)` answers `{ state, operator, remainingMs, unlockWith,
    problem }`, where `state` is `active`, `locked`, `expired` or
    `untracked` (the timeout off, nobody signed in, or no session id). It
    never extends the session and never counts as activity, so polling it
    keeps nothing open; it ends (or locks) one whose time is up, as the
    management API does, and answers the same on every instance sharing
    the store. `activity(req, kinds, res?)` reports activity there (`write`,
    or the browser's kinds), counted as `POST /session/activity` counts it;
    a read never extends the session, and a locked or expired one is
    answered as such. Neither marks the session as one whose browser shows
    a lock screen: only the browser's own `GET /session` and
    `POST /session/activity` do, so checking from middleware never turns a
    sign-out into a lock. `res` lets `end` clear cookies when the session
    ends there.
  - [`examples/security/20-control/idle-timeout.ts`](https://github.com/bunnery/bunnery/tree/develop/examples/security/20-control/idle-timeout.ts)
    runs it on a fake clock: the length and what is left, polling that never
    counts, the warning window, the sign-out, and a lock opened with the
    password.
  - Turn it on once every instance runs this version with `sessions` set:
    one that does not cannot enforce it. Turn on locking once every instance
    runs a version that can lock, as an older one signs out instead.
- **Step-up**: publishing, rollback, identities and role bindings need the
  host's fresh second factor (`stepUp.verify`; a `401` with
  `stepUp.challenge`'s URL otherwise). Without a hook, `approvals:
  "two-person"` makes each of them an approval; `allowWithoutStepUp: true`
  runs without either. With none of the three, `createSecurityApi` throws.
  Under `approvals: "two-person"`, a role binding is always an approval,
  hook or not (its author steps up first where a hook is set): otherwise one
  owner could bind a second identity of their own and approve their own
  changes with it. A break-glass session is the exception: it binds at once,
  as before, alerted and audited as break-glass, since it exists to act
  alone in an emergency.
- **Who may do what**: `authenticate` is required. The built-in roles
  (`viewer`, `analyst`, `operator`, `admin`, `owner`) are bound per scope in
  the store (`/role-bindings`), a binding on a group covering its services,
  with `owners` bound from configuration; or pass `authorize(operator,
  permission, { scope })` and use your own model. `GET /meta/permissions`
  answers each permission for a scope, for the UI to hide what it may not
  use.
- **CSRF**: every mutation carries `x-bun-security-csrf` (any value) and
  passes the Fetch Metadata and `Origin` check (`csrf: false` for an API no
  browser uses).
- **Bundles**: `bun-security.bundle/1`, the effective policy signed with
  Ed25519 over its canonical JSON, a version per service that only grows, and
  an expiry (`bundleTtl`, 7 days) past which an EP warns but keeps
  enforcing; the repair pass renews it before then (see "Bundle renewal"). `GET /services/:id/bundle` answers it with an `ETag`.
  `verifyBundle(bundle, { [keyId]: publicKey }, { service, after })` (in `.`
  and `./bundle`) is what an EP checks: a tampered bundle, an unknown key,
  another service's, an older one (a replay) and one not yet valid are
  refused. `bundlePublicKey(privateKey)` gives the PEM to deploy to EPs.
- **Lists** are cursor pages (`limit` up to 200, `cursor` the last page's
  `next`, a cursor of another list a `400`); `GET /live` streams
  `policy.published`, `bundle.compiled`, `approval.created` and
  `approval.decided` (server-sent events) to operators who may read the
  scope; `/openapi.json` and `/asyncapi.json` document it all.
- **Behind an app-level `encryptedRoute()`** of `@bunnery/encryption/http`
  (`app.use(api.basePath, encryptedRoute(…))` before the API's router), the
  API's own `/openapi.json` cannot see it. `encrypted: true` marks every
  operation `x-bunnery-encryption`, the mark `encryptedRoute()` writes, so a
  docs viewer reading the document (`docsUi()`, `docsRouter()`) encrypts
  their try-its and `bun-client generate` gives them `encrypted: true`;
  `encrypted: { paths: ["/bans", "GET /approvals"] }` marks only those,
  relative to `basePath` and as the document writes them (`"/bans/{id}"`).
  An empty list, or a path or operation the document does not have, throws
  `ConfigError` when the API is made. It changes only the document: the
  decryption stays `encryptedRoute()`.
- **Bodies the host refuses**: on a host that reads bodies on demand
  (`deferBody: true`, as `secureAdmin` sets), the host's own refusal of a
  body is answered as the client's, not as an `internal` error: one over
  its `parseBody.maxContentLength` is a `413` `too_large`, one that does not
  parse as its declared type a `400` `invalid_request`, a refused charset or
  `Content-Encoding` a `415` `unsupported_encoding`. None is logged.
- `./control/contract` holds the wire types, permission and role names and
  problem codes, browser-safe with no runtime import, for a UI or client.

### Problems in another language

Every refusal is `application/problem+json`: `{ type, title, status, code,
detail, … }`, where `title` follows the status and `detail` is an English
sentence for a person and for logs. A value the sentence names (what was not
found, the revision a write was based on, a limit) is also a member of
`params`, under a stable name, so a client in another language words the
problem from `code` and `params` rather than showing the English:

```json
{
  "type": "urn:bun-security:problem:not_found",
  "title": "Not Found",
  "status": 404,
  "code": "not_found",
  "detail": "service \"billing\" was not found",
  "params": { "kind": "service", "id": "billing" }
}
```

`params` holds strings, numbers and booleans only, a list as one
comma-separated string. It is absent when the detail names no value (`sign
in to use the security management API`). The `detail` itself is unchanged.

- **`not_found`**: `kind` says what was missing and `id` which one:
  `service`, `group`, `serviceIdentity`, `partnerClient`, `agent`, `alert`,
  `alertRule`, `channel`, `deadLetter`, `event`, `approval`,
  `approvalChange` (a policy change in an approval), `roleBinding`, `ban`,
  `auditEntry` (`id` is its number), `artefact` (`id` is its SHA-256);
  `credential` with `id` the key id and `client` the partner client;
  `version` with `id` and `scope`; `draft` with `scope`; `bundle` with
  `service`; and `analytics` or `events` with `store`, the store's name,
  when the store keeps none.
- **`conflict`** from a write that raced: `kind` (as above, or
  `partnerSettings`), `id`, and `revision` when the request was based on one
  (no `revision`: the thing already exists). Other conflicts name their
  value: `id` (a group that still has members, a revoked agent, a ban not in
  force), `keyId` and `keyIds` (a partner's credentials), `limit`, `method`
  and `alg` (a partner client's authentication and signing), `rules` with
  `id` (a channel the rules still send to), `service` (a bundle that kept
  changing).
- **`invalid_request`**: the value refused, by name: `id`, `scope`, `role`,
  `value` (an address), `field`, `header`, `channel`, `type` (a channel's),
  `metric`, `factors` (what unlocking needs), `limits` (unknown limit ids),
  `draft` with `service`, `index` with `message` (a list entry),
  `at` with `message` (where in a policy), `id` with `issue` and `more` (a
  refused partner client's first issue and how many follow), and `limit`
  for a count or size over the most allowed (also `scope` beside it, for an
  audit read).
- **`invalid_policy`**: `service` (an effective policy that does not
  compile) or `message` (the engine's refusal).
- **`locked`**: `paths` and `lockedBy`, in the same order.
- **`rate_limited`** and **`too_large`**: `limit`.
- **`forbidden`**: `permission` and `scope`. **`csrf`**: `header` (the one
  a change needs) or `refusal` (why a cross-site request was refused).
- **`approval_closed`**: `id` and `status`. **`self_approval`**:
  `operators`. **`confirmation_required`**: `scope`.
- **`partner_certificate_source_in_use`**: `count`, beside `clients`.
- **`unauthenticated`** for an agent: `route`. **`unsupported_encoding`**:
  `encoding`.

### The audit log

Every change through the API is recorded in a hash chain in the store:
each entry's hash is SHA-256 of the previous hash and the entry's
canonical JSON (who, from which address, the request's id, the permissions
checked, whether a step-up was proven, the target, and the state before
and after or the policy's diff).

The request's id is `req.id`: with @bunnery/common's `requestId()` mounted
in front of the control plane, the id it echoes in `x-request-id` (a
trusted proxy's, or a fresh one), so an entry can be matched with the
request's log lines; without it, one made for the request. Since 4.4.0 a
client's own `x-request-id` is never recorded as it was sent: it is believed
only through `requestId()`'s rules.

- **Intent first.** Before a change, an `intent` entry is appended. If it
  cannot be written (after three tries), the change is refused with `503
  audit_unavailable` and nothing changes: no change exists without a trace.
  Each entry is appended at the chain's head inside the store's serialised
  transaction (`appendAuditAtHead`), so instances writing at once never
  refuse a change for a lost race on the head; a `503` means the store
  failed.
  After the change, a `done` entry names the intent (`applied`, or
  `refused` and why). If the done cannot be written the change stands, and
  the answer carries `x-bun-security-audit: incomplete`. `GET /audit` and
  `verify` reconcile an intent with no done against the store:
  `completed-unconfirmed` (the change is there) or `not-applied`; never
  tampering.
- **Checkpoints.** Every 1,000 entries or hourly (`checkpointEvery`,
  `checkpointInterval`), the head is signed with the **audit key**, an
  Ed25519 key of its own (the bundle key is refused), kept in the store
  and written to each **sink**: `fileCheckpointSink(path)` (JSON Lines,
  read back by `verify`), `webhookCheckpointSink({ url, secret })`
  (signed `x-bun-security-signature: sha256=<hex>` over
  `<x-bun-security-timestamp>.<body>`), or `callbackCheckpointSink({ write,
  read? })`. One sink at least, or `allowNoExternalCheckpoints: true`. A
  sink that fails never blocks a change: the checkpoint is retried with the
  next, and `onAlert` hears `checkpoint.sinkFailed`.
- **`verifyAudit()`** (and `GET /audit/verify`) recomputes the chain and
  checks every checkpoint, stored and read back from the sinks, naming the
  first entry where it broke: `hash-mismatch` (edited), `gap` (deleted),
  `order` (moved), `truncated` (the end cut off), `anchor` (the oldest kept
  entry vouched for by nothing), `checkpoint-signature` (forged) or
  `checkpoint-mismatch`. A failure alerts `audit.verifyFailed`. Run it on a
  schedule.
- **Refusals**: a signed-in operator refused for a permission, a step-up
  or `onBehalfOf` is recorded (`access.refused`, with the permission, scope, route and
  target). Unauthenticated and cross-site requests are only logged, so
  anonymous traffic cannot grow the chain.
- **Reading**: `GET /audit` (filters `actor`, `realActor` (entries made by
  that person on an operator's behalf), `action`, `scope` (a group
  includes its descendant groups and their services, as a role binding
  does), `since`, `until`; cursor pages), `/audit/:n` and `/audit/checkpoints` need
  `audit:read` (analyst and up); `GET /audit/export` (JSON Lines, itself
  recorded) needs `audit:export` (admin and up) and a step-up.
- **Retention** is the host's scheduled job, never a route:
  `api.purgeAudit({ before })` deletes entries older than `before`, only up
  to the latest checkpoint older than it, so the oldest kept entry stays
  anchored, and records the purge. 400 days (a year and a margin) is a sensible retention.

### Break-glass

For when the identity provider is down during an incident, one local
account, off unless configured:

```ts
createSecurityApi({
  // ...
  breakGlass: {
    passwordHash: process.env.BREAK_GLASS_PASSWORD_HASH!, // Bun.password.hash(...)
    totpSecret: process.env.BREAK_GLASS_TOTP_SECRET!,     // base32, an authenticator app's
  },
  onAlert: (alert) => pager.send(alert), // breakGlass.login is critical
});
```

`POST /break-glass/session` with `{ password, code }` (TOTP, RFC 6238:
SHA-1, 6 digits, 30 s, a step either side; each code once) answers a token
valid 15 minutes, sent back in `x-bun-security-break-glass`. Its holder
acts as `owner` on `global` (the host's `authenticate` and `authorize` are
not asked), its step-up fresh for the first 5 minutes. `GET /operators/me`
says so with `breakGlass: true` (`false` for every other operator); its
`roles` lists the role bindings and `owners` only, so it is empty for a
break-glass session. Five failures lock it
for 15 minutes. The failures and the used codes are kept in the store, so
every control-plane instance on it shares the lock and refuses a code
another used. Attempts while locked are logged, not audited. Every login and failure is audited; a login also alerts
(`breakGlass.login`), goes out on `/live` (`breakGlass.used`) and is logged
at error level. A login whose audit entry cannot be written is refused.

### Agents: the control plane on other hosts

A service on another host runs an **agent** that keeps its engine on the
control plane's signed bundle and signed bans. The control plane serves them
with `agents` set:

```ts
const api = createSecurityApi({
  // ...
  store: postgresStore({ url: process.env.SECURITY_DB_URL! }), // durable, shared by every CP instance
  agents: { artefacts: { dir: "/var/lib/security/artefacts" } },
});
```

`POST /agents` (`agents:write` and a step-up) makes an agent's key for one
service and shows its secret **once**. In the service, from the
environment:

```ts
import { createSecurity } from "@bunnery/security";
import { connectAgent } from "@bunnery/security/agent";

const security = createSecurity({ policy: baselinePolicy }); // in force until a bundle arrives
const agent = connectAgent({
  url: "https://cp.internal/security/api",
  agent: "checkout-1",
  secret: process.env.SECURITY_AGENT_SECRET!,
  service: "checkout",
  publicKeys: { sk_2026_11: process.env.SECURITY_BUNDLE_PUBLIC_KEY! }, // from deployment, never from the CP
  security,
  stateFile: "/var/lib/checkout/security-state.json",
  artefactDir: "/var/lib/checkout/security-artefacts",
  onAlert: (alert) => pager.send(alert),
});
await agent.ready; // the last known good is in, before the control plane is asked
```

- **Signed both ways.** Every request is signed with the agent's key (in the
  `x-bun-security-agent` and `x-bun-security-signature` headers), within
  ±60 s, each signature once (its nonce claimed in the store), and bound to
  its route (a bodyless request's id starts with the route's tag, a body
  carries `route`). Every answer is signed with the same key, and the agent
  checks it before reading it.
- **Bundles** are pulled every 30 s with `If-None-Match`, and at once on a
  nudge (server-sent events from `/agent/nudge`, reconnected from 1 s to
  60 s). Each is verified with the deployed public keys, newer than the
  highest version ever accepted (kept across restarts), before its
  artefacts are fetched (by SHA-256, checked, written `0600`) and it is
  loaded. A refused one keeps the last good bundle in force, with one
  critical alert per version or `ETag`, and the agent reports
  `signature-failing`; past `expiresAt` it warns and keeps enforcing.
- **The last known good** (`stateFile`, written atomically, `0600`) holds
  the last bundle, the version floor and the last full ban set, and is
  verified again at start; a bad one is ignored with a critical alert.
- **Bans** (`POST /bans`, `POST /bans/:id/lift`, `GET /bans`; `bans:write`
  from operator, `bans:read` from viewer). A user's or an API key's subject
  is stored and sent as its HMAC under `bans.secret` (the services'
  `secret`), never the id; what the operator typed comes back in the create
  answer only (`entered`), and the store refuses a raw one. `bans.secret` is
  required unless `bans: { apiKeys: false, users: false }`, and checked at
  start whenever it is given. While the secret is
  [rotated](#rotating-the-keying-secret) it takes the services' list, the new
  secret first: new bans and account entries are keyed under the first, and
  a test of a request matches a ban or an entry keyed under any of them.
  **Account list entries** are keyed the same way: a draft's (or a
  publish's) `lists[].user` and `lists[].apiKey` are stored as `userHash`
  and `apiKeyHash`, keyed with `bans.secret` before anything is written (the
  audit entry included); `PUT /policies/:scope/draft`'s answer alone shows
  what was typed (`entered: [{ index, user | apiKey }]`). Without the secret,
  or with that kind off (`bans.users: false`, `bans.apiKeys: false`), such an
  entry is a `400` (a key given as `userHash` or `apiKeyHash` is taken as it
  is). A policy, draft, version or audit diff stored with raw ids before this
  is keyed when read, and the bundle repair pass recompiles a bundle that
  still holds one. Bans reach every
  agent whose service
  they cover (`global`, its groups, itself): changes every 5 s and on a
  nudge, the whole set every 60 s. Each batch is **signed with the bundle
  key** and bound to the request it answers, so a ban forged into the
  control plane's database, or a batch replayed, is refused and alerted.
- **Ban reports**: the bans the engine's layers write themselves (counted
  rules, the ladder, canaries; `security.watchBans`) are reported to the
  control plane (`POST /agent/ban-reports`, signed like every request),
  which stores them as automatic bans of the agent's service (`source:
  "auto"`, with their rule, service and ladder `step`) and pushes them to
  the service's other agents. A batch every 5 s, at most 500; one report per
  subject a minute unless the ban escalates (a later end, permanent, a
  higher step); at most 600 a minute, the rest dropped and counted:
  `bansDropped` rides the next heartbeat and the control plane raises
  `agent.banReportsDropped`. A CAPTCHA ban reaches an agent of an earlier
  version, which cannot apply one, as a `challenge`; one such an agent's
  control plane refuses is reported again as a `challenge`. Either side
  takes a ban action it does not know as a `challenge`. A CAPTCHA ban's
  `profiles` travel with it both ways, so the control plane's record that
  an agent applies asks on the same profiles as the engine's own (a
  `challenge` sent in its place carries none). `ban()`'s bans are never reported, so the
  control plane's own bans the agent applies never come back. A ban an
  operator lifts is lifted on the fleet, and a report of that ban (one that
  started before the lift) does not re-create it. Ended automatic bans are
  kept 30 days (`bans.autoRetention`, `false` to keep them), then purged by
  an hourly pass, the count audited (`bans.purge`); `api.purgeAutoBans()`
  runs it now. `banReports: false` turns reporting off.
- **Events**: given `./analytics`' event ring and recorder
  (`events: { ring, recorder }`), the agent posts a batch a second (or at 500 events) to
  `/agent/events`, gzip, signed like every request, flushing the recorder's
  open minute too; with `agents` set the control plane serves that route on
  the agents' own keys (leave `agentEvents` out). A batch it could not deliver
  is retried with its id; past 60 batches or 8 MiB the oldest is dropped and
  counted (`events.dropped`, `{ reason: "agent-queue" }`).
- **Heartbeats** every 30 s say what the agent enforces; `GET /agents`
  shows each agent `ok`, `late` (3 missed), `offline` (10 missed),
  `signature-failing`, `revoked`, `never-seen` or `unreadable` (below). A heartbeat also carries
  the engine's warnings, its IP feeds' state, its crawler conflicts
  (`reported.crawlers`: up to 32, each the crawler, the list entry's key
  or the ban's id, and one range covered, with the count found; checked
  again when the bundle or the bans change, else every 5 minutes) and its
  CAPTCHA providers (`reported.captcha.providers`: up to 32, each its
  name, `kind`, whether its answers carry a `score` or an `action`, and
  its breaker's `state`, `failures`, `downUntil`, `lastUnavailableAt` and
  `lastError` in that process; never a site key or a secret). Only an
  agent holds the crawlers' ranges, so a draft's new conflicts show once it
  is published.
- **Rotation**: `POST /agents/:id/rotate` (a step-up) shows a new secret
  once; the old one is accepted until the agent first signs with the new
  one, or 24 hours. `POST /agents/:id/revoke` refuses the key at once.
  Configure the agent with both secrets during a rotation, the new first.
- **A key that does not open**: when an agent's sealed secret no longer
  opens (the store's sealing key changed or was lost), `GET /agents` and
  `GET /agents/:id` answer it as `unreadable`, beside the other agents, and
  log a warning naming it (once per agent and revision in a process; not
  when the read is the rotation or revocation that replaces it); its
  requests are refused with a 401. Rotate it
  (`POST /agents/:id/rotate` with its revision) to replace the secret: the
  new one is shown once, no old one is kept (the audit entry says
  `replacedUnreadable: true`), and the agent is refused until it uses it.
  Revoking it works too (its audit entry also says
  `replacedUnreadable: true`); making it again under the same id is a 409.
- **Refusals**: an unknown agent is a 401 and a log line; a known agent's
  refused request is an audit event, at most one a minute per agent; 600
  requests a minute per agent, then 429.
- The agent's secret (`agentKey.secret`, and the replaced one) is sealed
  at rest by `sealedFields`. The agent routes need the request's bytes:
  leave @bunnery/common's `retainBuffer` on.
- **Several hosts** need a store every control-plane instance shares
  (`postgresStore`): agent keys, nonces, rate counts and bans live there.
  With `agents`, a store that does not survive a restart is refused
  (`allowEphemeralStore: true` for tests).
- **A control plane behind mTLS**: `tls` is Bun's `fetch` TLS options for
  every request the agent sends, so it presents its client certificate
  (`tls: { ca, cert, key }`). A bare `ca` replaces the public roots; to
  trust a private authority as well, pass `withRoots(pem)` from
  `@bunnery/common/mtls`. With a custom `fetch`, the options arrive as
  `init.tls`: hand them on (`(url, init) => fetch(url, init)`).
- **A key bound to a certificate**: `POST /agents` takes `certificate`, 1 to
  4 thumbprints (`x5t#S256:<43 base64url>`, two while a certificate is
  replaced), and the agent's signed requests are then refused with a 401
  unless they also arrive with one of them, as `clientCertificate(req)` of
  `@bunnery/common/mtls` reports it: behind a proxy through
  `forwardedClientCertificate()`, or through `serveMtls()` (a `Bun.serve`
  listener verifying with `mtls()` cannot say which certificate it was). A
  stolen secret then needs the certificate's key too. The binding is set when
  the agent is made, kept across rotations, and shown as the agent's
  `certificate`; a key made without one behaves as before.

### Live updates and the analytics reads

The management API streams what its UI shows live, and reads what its
analytics page charts:

- **`/live`**, as SSE (`GET /live?topics=events:global,overview:group:payments`)
  or as a WebSocket channel at the same path (frames `subscribe` and
  `unsubscribe`; `secureAdmin` attaches it, or call `api.live.attach(app)`
  after mounting the router). Topics: `overview:<scope>` (a second's request
  counts, as deltas), `events:<scope>` (the activity feed), `bans:<scope>`,
  `policy:<scope>` and `approvals`; a scope covers what is under it.
  Messages carry `{ epoch, seq }`, and a reconnect resumes after the last
  (`resume=` or `Last-Event-ID`) from a ring of 1,000 messages or 5
  minutes, or is told to refetch (`gap`). The feed sends at most 20 events
  a second per subscriber (20 more for bans and drops) and counts the rest
  (`more`); a subscriber more than 1 MiB behind gets nothing until it
  catches up, then a `gap`. 5 connections an operator, 10 topics a
  connection; access is checked when subscribing and again when a role
  changes (a topic no longer allowed closes the connection with 4403).
- **Who is on a live connection** is asked again every minute:
  `authenticate` gets the request that opened it, with its original
  headers, and the connection closes (4403; an SSE stream ends) when the
  answer is `null` or someone else. A client still signed in connects again
  and resumes. An `authenticate` that throws keeps the connection for four
  checks, so a short outage disconnects nobody. Every connection is also
  closed after an hour, to be opened again with the client's current
  sign-in. An `authenticate` that reads only what earlier middleware put on
  the request answers the same each time, so its sign-outs are seen at the
  hour.
- **`GET /analytics/series`, `/analytics/top`, `/analytics/events`,
  `/analytics/events/:id` and `/analytics/bans`** (the ban timeline), each
  for a `scope` and what is under it, over a range of at most 400 days.
- **Who sees what.** `analytics:read` (a viewer) sees series, top-N by
  address, country and ASN, and events without their request samples or
  their user, username and API-key subjects. `events:read` (an analyst)
  sees events whole, ranks and filters by accounts, and reads one event's
  redacted request. How much of an event is shown is decided per event, on
  its own service (an analyst of one group sees that group's events whole
  on a global page or topic, and the rest as a viewer). A live event never
  carries the request sample.
- **More to chart**: give `createSecurity` the recorder's
  `onSignal: analyticsSignalHook({ recorder })` beside `onDecision`, and
  the recorder counts challenge answers (`challenges`), CAPTCHA checks
  (`captcha { provider, outcome }`, `captcha.reason { provider, reason }`
  and the score histogram `captcha.score { provider, action, le }`), sign-ins
  (`login`, `login.success-after-failures`, `top.usernames-per-ip`) and
  identifier-pattern hits (`patterns`, `top.pattern`), and each verified
  crawler's traffic (`crawlers { crawler, outcome }`: every `request`,
  each `not-found` answered to it, each `limited` by its own limit, and
  the `probe` and `honeypot` hits its allowance lifted; and each `spoofed`
  claimant, a request with a crawler's name that failed verification,
  under the crawler it claimed, which its `crawler.spoofed` hit names as
  `claimed`). `partnerVerification({ record: analyticsPartnerHook({
  recorder, ring }) })` counts partner calls (`partners.refused`,
  `partners.requests`, `partners.new-address`) and keeps their refusals as
  events ([Recording partner calls](#recording-partner-calls)). Exact refusals per
  subject are kept per hour too (`refused.hourly`, for sparklines), and an
  event carries its address's offence score. The reads add
  `groupBy=service` on a series, `GET /analytics/distinct` (distinct
  refused addresses) and `GET /analytics/scores` (the highest scores).
- **False positives.** An analyst flags an event with
  `POST /events/:id/false-positive`: once per event, counted against each
  rule it hit (`rules.false-positive`), audited, never taken back.
- **Per instance.** The resume ring and the connection limit belong to one
  control-plane instance: behind an HA pair, a reconnect to the other
  instance gets a `gap` and refetches, and the 5-connection limit is counted
  on each instance.

### Alerts

`createSecurityApi({ alerts: { … } })` evaluates the alert rules kept in
the store every minute and sends what fires to its channels:

```ts
const api = createSecurityApi({
  // …
  alerts: {
    email: async ({ to, subject, text }) => mailer.send({ to, subject, text }),
    uiUrl: "https://security.example.com/ui",
  },
});
```

- **Rules** (`PUT /alerts/rules/:id`): a scope, a severity, the channels,
  and a condition over the analytics counters, the bans and the agents:
  `threshold` (a metric's sum over a window, per group with `groupBy`,
  narrowed by `prefix`), `rate` (per minute), `baseline` (a share against
  the same hour on earlier days), `sustained` (every one of the last
  `hours` complete clock hours counted, per group; the `crawlerLimited`
  preset fires for a crawler limited in each of the last 24 hours, across
  the scope's services, since a URL that keeps answering 429 drops out of
  the index), `banStorm`, `agentSilent` and
  `agentWarning` (an enforcement point's warning: its store down, its
  trust settings wrong, a feed not refreshing, evictions, a login failure
  rate, distinct counts falling back). `alertRulePreset(name, …)` gives
  the README's defaults, the partner presets `partnerFailures` and
  `partnerNewAddress` among them (see [Recording partner calls](#recording-partner-calls)).
  An alert stays open while its condition holds and is sent once.
- **Acknowledging** (`POST /alerts/open/:id/acknowledge`, with an optional
  `reason`): `GET /alerts/open` lists each alert while it is open and,
  once it has closed, until somebody acknowledges it, so an alert that came
  and went between two looks is still seen. Each item has its `id`, its
  `closedAt` once closed, and `acknowledgedAt` and `acknowledgedBy` once
  acknowledged. An acknowledged alert that is still open stays listed until
  it closes; a closed one nobody acknowledges is dropped after 30 days. A
  closed alert that fires again opens anew, with a new id. Each
  acknowledgement is audited (`alert.acknowledge`).
- **Channels** (`POST /alerts/channels`): a JSON webhook signed like the
  audit sink (`x-bun-security-timestamp`, `x-bun-security-signature:
  sha256=<hex HMAC of "<timestamp>.<body>">`, the secret minted by the
  control plane and shown once, behind a step-up), a Slack-compatible webhook (`{ text }`), or
  email through your `email` hook. A channel's `receives` routes the control
  plane's own alerts to it by kind (`breakGlass.login`, `audit.verifyFailed`,
  …, or `*`). A URL is answered as scheme and host only.
- **Limits**: one message a minute per alert kind on a channel, the rest in
  a 15-minute digest; at most 60 messages an hour a channel, past which only
  `critical` goes through. Counted in the store, so they hold across
  instances.
- **Delivery**: 6 tries, from 30 s doubling to an hour with jitter, then a
  dead letter (`GET /alerts/dead-letters`, replayed with
  `POST /alerts/dead-letters/:id/replay`); the delivery log
  (`GET /alerts/deliveries`) and dead letters keep 30 days, 10,000 a
  channel. In process by default; to survive a restart, pass
  `queue: (deliver) => jobsDeliveryQueue({ queue: bunQueue, now: Date.now })`
  and run a @bunnery/jobs worker whose processor calls `api.alerts.deliver(job.data)`.
- **What an alert says**: its kind, severity, scope, service, rule, route
  template (`POST /login`), a partner client's id on an alert grouped by
  client, the counts against their threshold, the window, the time and a link to the
  UI. Never a request, a user or an API key; an address only on an alert
  about that address.
- **Who**: `alerts:read` (an analyst) reads rules, channels (redacted),
  open alerts, the log and dead letters; `alerts:acknowledge` (an operator)
  acknowledges an alert; `alerts:write` (an admin) changes rules and channels, tests
  a channel and replays.
- **Across instances**: an alert is sent once by the instances sharing a
  store (each send is claimed there); the open-alert list and its
  acknowledgements, digests, in-process queue and log belong to one
  instance.

### Partners in the control plane

Given the registry, `createSecurityApi()` serves `/partners/*`, the routes
the security UI's Partners screens call (`GET /meta` says
`partners: true`; without it they are not served):

```ts
import { partnerRegistry } from "@bunnery/security/partners";

const registry = partnerRegistry({ store, security });
const api = createSecurityApi({ store, /* … */ partners: registry });
```

- **Clients.** `GET /partners/clients` (a cursor page) and
  `GET /partners/clients/:id` answer each client with its credentials as
  key ids and dates only, never a secret, a hash or a sealed value, and
  when each credential was last used (`lastUsedAt`, from the
  `partners.requests` counter's `key`, to the minute for the last 6 hours,
  the hour for 14 days and the day for 90). Each client also says when it
  last made a call that verified (its own `lastUsedAt`, from the same
  counter's `client`, at the same granularity): a signed call where the
  client signs its calls, any verified call where it does not, and never
  a token request, so a client that only fetches tokens has none. Absent,
  the client was not seen in 90 days, or the store keeps no analytics.
  The list reads it for the whole page in the same three queries as the
  credentials' dates. One client also marks a
  signing secret that does not open (`unreadable: true`). Each credential
  also says when it was registered (`registeredAt`, milliseconds since
  the epoch): `partnerRegistry` records it when a credential is first
  stored, whatever its kind, and keeps it on every later save, whatever a
  save sends. A credential stored before it was recorded has none; it is a
  record, and `notBefore` is still what limits when a credential is
  accepted.
  `PUT /partners/clients/:id` makes one (`revision: null`, `201`) or
  changes it at the revision read (`200`; a stale one is a `409` with the
  current client), with a `reason`. A secret it needs is made by the server
  (a client secret for `client_secret`, an HMAC secret for `hmac-sha256`)
  and shown once in `issued`; a change that keeps the method keeps its
  secrets, which the body never carries. A key's id defaults to its RFC 7638 thumbprint, a
  certificate's to its own thumbprint. A client the rules refuse is a `422`
  with its `issues`. `DELETE /partners/clients/:id?revision&reason`
  removes it.
- **Credentials.** `POST /partners/clients/:id/secrets` with `use:
  "client"` or `"signing"` issues a secret, shown once; the live ones of
  that kind end after `overlapDays` (1, 7 or 30; 7 by default), those
  already ended are dropped, and a client holds three at most (a `409`:
  revoke one first). `POST /partners/clients/:id/keys` registers an
  Ed25519 public key (`jwk`, or `pem` as `-----BEGIN PUBLIC KEY-----`) for
  client assertions (`use: "assertion"`) or request signing (`use:
  "signing"`), and `POST /partners/clients/:id/certificates` a client
  certificate (`pem`) by its thumbprint, each rotating the same way.
  `POST /partners/certificates/thumbprint` shows a certificate's
  thumbprint, subject, issuer and validity, storing nothing.
  `POST /partners/clients/:id/secrets/:keyId/revoke` removes any credential
  by key id at once: a secret, a key or a certificate; the last one of a
  kind stays (a `422`).
- **Secrets that do not open.** While a client has a signing secret whose
  sealed value does not open (`GET /partners/unreadable` lists them), a
  change to it is a `409`; revoking such a secret is the way out, and drops
  all of that client's at once.
- **Settings.** `GET /partners/settings` (`revision: null` while none are
  stored) and `PUT /partners/settings` with `{ settings, revision, reason }`,
  checked as `putSettings()` checks them. Removing `certificate` while a
  client authenticates with a certificate (`tls_client_auth`) or binds its
  tokens to one is a `409` `partner_certificate_source_in_use` naming them
  (`clients`, at most 20). Under `approvals: "two-person"` a change is an
  approval (`202`, the action `partnerSettings.update`), carried out by a
  second operator and checked again then.
- **The signature-base tool.** `POST /partners/signature-base` with a
  request's `method`, `url` and `headers` (its `Signature-Input` among
  them, and `label` to pick one) answers the RFC 9421 signature base the
  server builds for it, to compare with the partner's, or why it cannot
  (`{ ok: false, error }`). It verifies and stores nothing.
- **Who may do what.** `partners:read` (an analyst) reads, previews and
  uses the tool; `partners:write` (an admin) changes. Making a secret
  needs a fresh step-up, since the answer shows it; under two-person
  approvals with no step-up hook it is refused (`403`). Every change is audited
  with its reason (`partner.client.put`, `partner.client.remove`,
  `partner.secret.issue`, `partner.secret.revoke`, `partner.key.register`,
  `partner.certificate.register`, `partner.settings.update`), and no secret
  is ever in the log.
- **The certificate source in the app.** The gateway mounts the source the
  settings name before `partners.requests()` and the token endpoint:

  ```ts
  import { forwardedClientCertificate } from "@bunnery/common/mtls";

  const settings = await registry.settings();
  if (settings?.certificate !== undefined)
    app.use(forwardedClientCertificate({ from: settings.certificate.from, proxies: settings.proxies ?? [] }));
  ```

### Testing a request and a draft's impact

- **`POST /rules/test`** runs a request you describe (method, path and
  query, headers, the peer address and your `trustProxy`, the identity as
  your app's ids, an assumed country or ASN) through a service's effective
  policy, or with a scope's draft in its place (`draft`), and answers the
  decision, every hit, every step and how the client was resolved. It runs
  on an engine of its own that reads the active bans naming the request's
  subjects and writes nothing; `assume` sets what limits have counted and the
  address's score ("as if it had sent 299 this minute"). Account ids are
  keyed with `bans.secret` and shown as keys. Nothing is stored or logged.
- **`POST /policies/:scope/impact`** replays the stored events of a window
  (24 hours by default, 7 days at most) through each affected service's
  published policy and the same with the scope's draft, and reports what
  would be refused, challenged or allowed differently, by rule and route,
  with sample event ids. It reads at most 50,000 events for at most 10 s,
  stops when you disconnect, and stores nothing. It replays stateless
  layers only: each rule is labelled `exact`, `partial` (what it reads is
  kept redacted) or `not-evaluated` (a body rule, a limit, the ladder, …).
  Allows are sampled (one in a thousand by default), so changes to allowed
  traffic are counted over the allows kept, with their rate, never scaled.
- **Who**: `rules:test` (an analyst) on the service's or the draft's
  scope, and `policy:read` there for a draft. What an estimate shows of
  each event follows the caller's rights on its service. Per operator,
  across instances: 30 tests and 6 estimates a minute, one estimate at a
  time.
- **`GET /policies/:scope/draft/effect`** shows what a draft does to each
  service under its scope: each one's effective policy as published and
  with the draft in its place, as their differences (a service the draft
  would not compile for names why). At most 200 services (the rest
  counted) and 500 changes each; `policy:read` on the draft's scope, and
  each service compared only with `policy:read` on it (else listed as
  skipped); its policies are shown as a policy read shows them. It counts
  against the impact estimate's budget (6 a minute an operator, the two
  together; past it a `429` with `Retry-After`, as the estimate answers
  too). It reads only: nothing stored or audited.

## Deciding and explaining

```ts
import { requestFacts } from "@bunnery/security";

const facts = requestFacts(request, { peer: "10.0.0.1", trustProxy: ["10.0.0.0/8"] });
const decision = await security.evaluate(facts);
// { action: "block", status: 403, code: "blocked", hits: [...], tags: [], risk: 1, subject: { address, ip } }

const { decision: same, client, steps } = await security.explain(facts);
```

`evaluate()` is synchronous while every store in play is (the default memory
store is); a promise otherwise. `explain()` is the same decision with no state
written (limits are read with the throttle's `peekCount()`, and the connection
limits as for a tracked request), plus how the client was resolved and every
check made. `onDecision(decision, facts)` sees every `evaluate()` decision.
