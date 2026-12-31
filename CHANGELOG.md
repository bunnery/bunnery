# Changelog

Every package under `packages/` is released together, at one version.
Newest first. `bun scripts/changelog.ts <version>` writes an entry from the
commits since the previous tag; `docs/releasing.md` is the whole flow.

## 4.4.0 (2026-12-31)

<!-- changelog: hand-written; scripts/changelog.ts never replaces it -->

Changes since v4.3.0 ([compare](https://github.com/bunnery/bunnery/compare/v4.3.0...v4.4.0)).

A minor release. No function is removed or renamed, so a 4.3.0 app upgrades by
moving every `@bunnery/*` package to 4.4.0 at once. It brings:

- three new packages: @bunnery/i18n, @bunnery/signatures and @bunnery/create;
- client certificates, CAPTCHAs, partner verification and idempotency keys;
- the sign-in pages in @bunnery/ui, and every UI in the reader's language;
- @bunnery/jobs running work on remote executors, in eleven languages, and summoning workers on six more platforms;
- shipped code with no `any`, casts or loose `unknown`.

Three things deserve a look before you upgrade:

- **the behaviour changes**, since a few answers differ;
- **the narrower types**, which can stop code that compiled before;
- **@bunnery/common's dependencies**, since four packages it used are gone.

### New packages

- **@bunnery/i18n**: messages in many languages, for a Bun app and a browser.
  - The ICU message parser and formatter, language negotiation and text direction, with `createI18n()` over async sources.
  - Machine translation of what a language lacks (DeepL or an LLM), checked against the English and cached.
  - `./http` (the middleware, the routes and translated error answers), `./react`, `./pseudo` and `./testing`, and the `bunnery-i18n` command.
  - @bunnery/nest's `I18nModule` puts it on Nest. @bunnery/ui's UIs run on it.
  - Its root is browser-safe and has no dependency ([#1252](https://github.com/bunnery/bunnery/pull/1252), [#1255](https://github.com/bunnery/bunnery/pull/1255), [#1264](https://github.com/bunnery/bunnery/pull/1264), [#1269](https://github.com/bunnery/bunnery/pull/1269), [#1270](https://github.com/bunnery/bunnery/pull/1270), [#1271](https://github.com/bunnery/bunnery/pull/1271), [#1272](https://github.com/bunnery/bunnery/pull/1272), [#1273](https://github.com/bunnery/bunnery/pull/1273), [#1314](https://github.com/bunnery/bunnery/pull/1314), [#1315](https://github.com/bunnery/bunnery/pull/1315)).
- **@bunnery/signatures**: signed HTTP requests and proof of possession, on WebCrypto in the browser and on `node:crypto` in `./server`.
  - RFC 9421 message signatures, RFC 9449 DPoP proofs, RFC 7523 client assertions, RFC 9530 content digests and RFC 7638 JWK thumbprints, held to the RFCs' own test vectors.
  - `./client` signs @bunnery/client's requests ([#1259](https://github.com/bunnery/bunnery/pull/1259), [#1261](https://github.com/bunnery/bunnery/pull/1261), [#1274](https://github.com/bunnery/bunnery/pull/1274), [#1275](https://github.com/bunnery/bunnery/pull/1275)).
- **@bunnery/create**: `bun create bunnery my-app` makes a new app with the bunnery packages wired in.
  - A tested hello-world API, defended by @bunnery/security from its first request, with a typed client generated from the app.
  - It can be a plain or a NestJS app. Jobs, a cache, SQL, sign-in, encryption and the admin consoles come in by choice (`--with`).
  - The `create-bunnery` package is its shim ([#1476](https://github.com/bunnery/bunnery/pull/1476)).

### Behaviour that changes

- **@bunnery/common answers uploaded files in the order the request sent them**, as Multer does. This covers `handleMultipartAnyFiles`, `handleMultipartMultipleFiles` and `handleMultipartFileFields`. They used to list them in the order their storage finished, so a file that stored faster came first ([#1488](https://github.com/bunnery/bunnery/pull/1488)).
- **@bunnery/common's content negotiation follows `accepts` 2.0**, the version a new Express 5 install resolves ([#1239](https://github.com/bunnery/bunnery/pull/1239)). Extensions take `mime`'s answer in every method:
  - `mp4` and `mpg4` are `video/mp4` in `req.is()` and `typeIs`, which answered `application/mp4`.
  - `exe`, `dll`, `msi`, `deb`, `dmg` and `iso` are `application/octet-stream` in `req.accepts()` and `req.is()`.
  - `req.is()` and `typeIs` answer `false` for a `Content-Type` whose media type is empty, where they threw.
- **`req.subdomains` reads a newer public suffix list**, from `tldts` ([#1239](https://github.com/bunnery/bunnery/pull/1239)):
  - `a.b.amazonaws.com` gives `["a", "b"]`, where it gave `["a"]`.
  - `x.y.uk.app` gives `["x"]`, where it gave `["x", "y"]`.
- **@bunnery/common no longer runs on `@routejs/router`** ([#1229](https://github.com/bunnery/bunnery/pull/1229)).
  - `RouteClass` is its own class, so `instanceof` against `@routejs/router`'s `Route` is `false`. A plain `@routejs/router` router still mounts with `use()`.
  - With `routeCacheMax: 0`, `req.params` is the match's own object, the same as `req.route.params`.
- **`fetch(request)` serves a copy of the `Request` it is given**, made before any handler runs. The handlers' header changes no longer reach the caller's `Request` ([#1351](https://github.com/bunnery/bunnery/issues/1351), [#1376](https://github.com/bunnery/bunnery/pull/1376)).
- **`fromWinston` puts a logged `Error` in `meta.error` as plain data**: its name, message, stack, code, cause and own properties. It used to pass the `Error` itself, which winston's json format printed as `{}` ([#1423](https://github.com/bunnery/bunnery/issues/1423), [#1466](https://github.com/bunnery/bunnery/pull/1466)).
- **An `errors: true` response transform gets the error answer's body** (`context.body`), where it got `undefined`. So `idempotency()` keeps a `validate()` `400`. @bunnery/encryption now seals an error page whole, as one sealed message, where it sealed it as a stream; clients read both forms ([#1349](https://github.com/bunnery/bunnery/issues/1349), [#1360](https://github.com/bunnery/bunnery/pull/1360)).
- **@bunnery/nest's `@Session()`, `@CurrentUser()`, `@Locale()` and `@Text()` take pipes, or a `ParamDecoratorOptions` object**, `{ pipes?, schema? }`, exported from `@bunnery/nest/auth` and `@bunnery/nest/i18n`. The object's pipes now run on NestJS 11 as well, which took the object as data and ignored its pipes. Its `schema` reaches the pipes' `ArgumentMetadata` on NestJS 12; on NestJS 11 the decorator throws a `TypeError` where it is applied. See `examples/nest/18-i18n/param-pipes.ts`.
- **@bunnery/nest answers a timed-out request through Nest's exception layer**, so exception filters can shape it. It used to be an HTML `500` ([#1441](https://github.com/bunnery/bunnery/issues/1441), [#1466](https://github.com/bunnery/bunnery/pull/1466)).
- **@bunnery/jobs' `BunQueueWorker.run()` resolves once the close that stopped it has finished**, not when the close starts ([#1420](https://github.com/bunnery/bunnery/issues/1420), [#1466](https://github.com/bunnery/bunnery/pull/1466)).
- **@bunnery/jobs' `BunJobs.start()` rejects with the driver's error** when it cannot connect. It used to resolve, and the process then died of an unhandled rejection ([#1427](https://github.com/bunnery/bunnery/issues/1427), [#1466](https://github.com/bunnery/bunnery/pull/1466)).
- **A child-process run on Linux dies with its program.** On Linux, when a program dies without stopping its runs, a child-process run or attempt it started from its main thread is killed by the kernel with no `closeTimeout` grace, and its `ctx.signal` may abort a few milliseconds before the kill, which follows either way. Before, the child aborted its signal and exited once the handler returned, or `closeTimeout` less 500 ms later, and a handler that never yielded ran on. See `examples/jobs/07-runner/parent-crash.ts` ([#1449](https://github.com/bunnery/bunnery/issues/1449), [#1490](https://github.com/bunnery/bunnery/pull/1490)).
- **@bunnery/jobs' file driver breaks an empty write lock after 10 s, not 1 s.** An empty lock is one left by a process that crashed between creating the lock and writing its owner ([#1490](https://github.com/bunnery/bunnery/pull/1490)).
- **`dialUdp` says the `udp` binding is experimental once per dialer**, not once per process ([#1488](https://github.com/bunnery/bunnery/pull/1488)).
- **@bunnery/security's audit takes a client's own `x-request-id` only through `requestId()`'s rules**: a trusted proxy's id, or a fresh one. It is never recorded as the client sent it.
- **@bunnery/security reseals with a codec equal to the store's own, and refuses an unlike one.** Before, `resealStore()` with a separately built codec silently resealed nothing ([#1446](https://github.com/bunnery/bunnery/issues/1446), [#1467](https://github.com/bunnery/bunnery/pull/1467)).

### Security

- **@bunnery/auth's `authorizeSecurityApi()` records the admin behind an
  impersonation session**, as `authOperator()` does. @bunnery/security's
  two-person approvals, `onBehalfOf` and the audit's `realActor` see the
  same person whichever of the two an app uses. An ordinary session costs
  no extra query.
- **@bunnery/nest's `SecurityModule` decides the requests of a router mounted
  on the adapter**, such as `BunJobsApiModule`, `jobsUi()` or an app's own
  router. Before, only controller methods were decided. Its lists,
  per-user limits and CSRF check now apply to those routes. Each request is
  still decided once, and `AuthModule`'s routes still go through their own
  stage after decryption.
  - **New boot check:** a router mounted before `SecurityModule` was built
    answers ahead of the module, so the boot self-test fails with a
    `ConfigError`. The message reads: "the routes of a router mounted
    before SecurityModule was built skip its route stage (<routes>): mount
    the router after NestFactory.create()". `selfTest: false` turns the
    check off.
  - **@bunnery/security:** `securityMiddleware()` passes on a request that
    the same engine's route stage has already decided.

- **@bunnery/common gives each request its own `req.params`**, as Express
  does. A change a guard, interceptor or middleware makes in place
  (`req.params.tenant = …`) stays with that request; before, it stayed on
  the router's cached match for the route. A wildcard's array is copied too,
  so `req.params.rest.shift()` works as on Express ([#1203](https://github.com/bunnery/bunnery/pull/1203)).
- **@bunnery/common's `res.send(Response)`**, and a returned `Response`, send
  a copy. The given object is never changed, so compression's `Vary`,
  before-write hooks and the headers set on `res` don't land on it, and every
  `Set-Cookie` set on `res` goes out. A `Response` whose body was already
  used is a `TypeError` that the error handlers receive ([#1207](https://github.com/bunnery/bunnery/pull/1207)).
  - Plain objects and arrays in `webSocketUpgradeData` are copied for each
    upgrade; class instances, `Map`s and functions stay shared.
  - `err.req` is the request being answered inside a router's own error
    handlers too, and assigning it changes only that request.
  - `req.configuredCookieSecrets` returns a copy.
  - @bunnery/nest: the before-write hook's empty and stream body
    descriptors are frozen, and for a sent `Response`, `body.value` is the
    response being written.
- **@bunnery/common's route cache has a byte budget** of 8 MiB, each entry
  counted as 768 bytes plus its path. A path over 1,024 characters is not
  cached, and once the cache is half full a path is cached on its second
  request ([#1224](https://github.com/bunnery/bunnery/pull/1224)). The same change loads the optional parsers on first
  use and makes route nodes smaller, so an idle server takes less memory
  (36.0 MB to 33.7 MB compiled, 65 MB to about 56 MB on the JIT).
- **@bunnery/common reads array indexes in a query string or a urlencoded
  body as Express 5.3 and body-parser 2.4 do** ([#1248](https://github.com/bunnery/bunnery/pull/1248)).
  - In a query, an index from 0 to 19 builds an array, and a larger one is
    an object key: `?ids[0]=a&ids[25]=b` gives `{ "0": "a", "25": "b" }`.
  - In a urlencoded body the limit is the larger of 100 and the number of
    pairs.
  - A numeric key that is not a plain index (`01`, `1e3`, `-1`) is an
    object key. It used to become an array property that JSON dropped.
  - In a multipart field name, four index spellings are held to the
    existing array-index limit (`LIMIT_FIELD_ARRAY_INDEX`).
  - Repeated keys (`ids=a&ids=b`) and `ids[]=` still build arrays of any
    length.
- **@bunnery/cache treats a request's `Cookie` as identity**, as it treats
  `Authorization` (`cacheResponse()`, and @bunnery/nest's
  `BunCacheInterceptor`; [#1204](https://github.com/bunnery/bunnery/pull/1204)). A request that carries a cookie does
  not store its answer or join another request's miss, unless `varyBy`
  names `cookie`, a key is given (`key`, `@CacheKey`), or the response says
  `public`, `s-maxage` or `must-revalidate`. It still reads what a request
  without a cookie stored.
  - **`Vary: Cookie` counts as permission to store** a cookie request's
    answer, once per cookie value, as `varyBy: ["cookie"]` does. Another
    value misses and runs the handler, and requests with the same value
    coalesce into one run. `Vary: Authorization` does not lift the
    `Authorization` rule ([#1208](https://github.com/bunnery/bunnery/pull/1208)).
  - **New `ignoreCookies`** on `cacheResponse()`,
    `BunCacheInterceptor.with()` and `coalesceRequests()`: cookie names, as
    strings or `RegExp`s. A request whose only cookies are listed is
    handled like one without a cookie. A key that varies on the cookie, the
    coalescing comparison and a replay read the `Cookie` header without the
    listed cookies. A bad value is a `TypeError` at setup ([#1208](https://github.com/bunnery/bunnery/pull/1208)).
  - **What to do:** if fewer answers are cached after the upgrade because
    every request carries an analytics or consent cookie, list those
    cookies in `ignoreCookies`.
  - `coalesceRequests()` hands a response with `Vary` only to the requests
    that send the first request's values for every header it names.
    `Vary: *` is never shared ([#1204](https://github.com/bunnery/bunnery/pull/1204)).
  - With codec `"raw"`, each read returns its own `Uint8Array`
    ([#1204](https://github.com/bunnery/bunnery/pull/1204)).
- **@bunnery/jobs copies what it hands out** ([#1205](https://github.com/bunnery/bunnery/pull/1205)).
  - Its serialize hooks (job, repeatable, run, runner, event) each get
    their own copy. An in-place edit stays with that call, and never reaches
    the stored record, another request or another WebSocket session. With
    no hook set, nothing is copied.
  - The memory driver returns copies of what it stores, as the file, Redis
    and SQL drivers already did. A job read back is the read-only view the
    README describes, and a retry starts from the stored data.
- **@bunnery/sql: on SQLite, statements wait for an open transaction**
  ([#1206](https://github.com/bunnery/bunnery/pull/1206)). Statements other callers sent on the same client used to run
  inside it: they read its uncommitted rows, and their writes were rolled
  back with it. Now they wait until it ends, and statements from inside the
  transaction run at once. @bunnery/jobs' SQL driver and @bunnery/security's
  `sqliteStore()` get this with no change. Bun's SQLite adapter shares the
  connection by design, so the wait stays ([#1209](https://github.com/bunnery/bunnery/pull/1209), [#1210](https://github.com/bunnery/bunnery/pull/1210)).
- **@bunnery/security's `secureAdmin()` counts client certificates only when
  they are required** ([#1215](https://github.com/bunnery/bunnery/pull/1215)): `requestCert: true`, a `ca` of the app's
  own, and `rejectUnauthorized` not `false`. A public or wildcard bind with
  `allowPublicBind` and neither required client certificates nor a trusted
  proxy is refused with a `ConfigError` before binding. An unset
  `rejectUnauthorized` is passed to the server as `true`.
  - **What to do:** if a control plane bound publicly with `requestCert:
    true` alone now refuses to start, give it the `ca` that signs your
    clients' certificates.

### Reworded messages

These are worded differently. Match on the error's code or class, not its text, where you can.

- **@bunnery/jobs**: the binding refusal. It was `binding must be "http" or "http-stream"`; it is now `binding must be "http", "http-stream" or "sse"` ([#1472](https://github.com/bunnery/bunnery/pull/1472)).
- **@bunnery/sql**: the URL refusals for a missing or unknown scheme end in `a SQLite path that starts with / or ./ ("./data/jobs.sqlite")`, where they said `a path to a SQLite file` ([#1486](https://github.com/bunnery/bunnery/pull/1486)).
- **@bunnery/nest**: `BunRemoteExecutorModule` given a `path` with no HTTP adapter names the path, and says to leave `path` out and serve the executor yourself ([#1485](https://github.com/bunnery/bunnery/pull/1485)).
- **@bunnery/contract**: the warning about a merged contract says it describes the wire, and no longer suggests guarding with it ([#1445](https://github.com/bunnery/bunnery/issues/1445), [#1467](https://github.com/bunnery/bunnery/pull/1467)).
- **@bunnery/jobs' execute conformance kit**: its `execute.shape.members` check reports:
  - `shape "exchange" needs send and no open or listen`. It was `… and no open`.
  - `shape "session" needs open and no send or listen`. It was `… and no send`.
  - A new detail: `shape "session" with direction "reverse" needs listen and no open or send` ([#1487](https://github.com/bunnery/bunnery/pull/1487)).
- **The reference executors** (not npm packages):
  - `seq N cannot carry "op": 0 is for hello, welcome, ack and a refusal's close`. It was `… hello, welcome and ack`.
  - `HANDSHAKE is set exactly on hello, welcome and a refusal's close`. It was `… on hello and welcome` ([#1487](https://github.com/bunnery/bunnery/pull/1487)).
- **@bunnery/ui** words each API error by its code, in the reader's language, and keeps the API's own text as a marked fallback ([#1362](https://github.com/bunnery/bunnery/pull/1362)). Its UIs refuse malformed configuration and answers with new messages, such as `Expected a JSON document.` and `A condition written as JSON must be an object` ([#1484](https://github.com/bunnery/bunnery/pull/1484)).

### Types that are narrower

All the shipped code now type-checks with no `any`, no type assertion and no loose `unknown` ([#1465](https://github.com/bunnery/bunnery/pull/1465), [#1484](https://github.com/bunnery/bunnery/pull/1484), [#1487](https://github.com/bunnery/bunnery/pull/1487)). Most of it only names types that were `any` before. These changes can stop code that compiled on 4.3.0:

- **@bunnery/common**: `ClassValidatorAdapter.plainToInstance` is generic, `<T extends object>(cls: DtoClass<T>, plain, options?) => T`, as class-transformer's own function is. class-transformer's real `plainToInstance` still fits. A hand-written fake adapter must return the class asked for, such as `(cls) => new cls()` ([#1484](https://github.com/bunnery/bunnery/pull/1484)).
- **@bunnery/common**: `BunResponse.readableStream` is `ReadableStream<ArrayBufferView>`, where it was `ReadableStream<any>` ([#1487](https://github.com/bunnery/bunnery/pull/1487)).
- **@bunnery/common**: `reply.redirect` is declared as a function, so it can no longer be assigned to. Its signature is unchanged ([#1195](https://github.com/bunnery/bunnery/pull/1195)).
- **@bunnery/ui**: every UI's `authorize` is one type, `UiAuthorize` ([#1289](https://github.com/bunnery/bunnery/pull/1289)). The security UI's `authorize` was typed `unknown`, so a function that returned anything other than an allow, a deny or `{ allow: false, status }` now fails to compile. Nothing changes at run time.
- **@bunnery/nest**: the jobs decorators and contexts are typed. A job found at run time is typed from its `schema`, where it was `BunJobs<any, any>`. `@DefineJob<T>()` and `@Process<T>()` refuse a method whose return does not fit `T` ([#1465](https://github.com/bunnery/bunnery/pull/1465)).
- **@bunnery/jobs**: `createJobsApi` takes a typed `BunJobs<MyJobs>`, which it refused ([#1434](https://github.com/bunnery/bunnery/issues/1434), [#1465](https://github.com/bunnery/bunnery/pull/1465)). `definitions()` lists the names registered at run time as `RuntimeJobDefinition`.
- **@bunnery/security**: `Security.reportWarning` is optional ([#1316](https://github.com/bunnery/bunnery/pull/1316)).

### Dependencies

@bunnery/common no longer depends on `@routejs/router`, `accepts`, `type-is` or `parse-domain`. It carries its own router, negotiation and type checks, held to those packages' answers by tests ([#1229](https://github.com/bunnery/bunnery/pull/1229), [#1239](https://github.com/bunnery/bunnery/pull/1239)). `tldts` is a new dependency, for the public suffix list.

The declarations are emitted by TypeScript 7 ([#1195](https://github.com/bunnery/bunnery/pull/1195)). @bunnery/nest is tested on NestJS 11.1.20 to 11.2.12 and 12.0.0 to 12.8.0. From Nest 12.8.0 a write-then-throw is cut, as it is on Express ([#1491](https://github.com/bunnery/bunnery/pull/1491)).

### Features

- **@bunnery/common**
  - client certificates, `@bunnery/common/mtls`, with every client CA's CRL checked ([#1260](https://github.com/bunnery/bunnery/pull/1260), [#1374](https://github.com/bunnery/bunnery/pull/1374))
  - the `bunnery-tls` command for development certificates ([#1262](https://github.com/bunnery/bunnery/pull/1262))
  - request ids: `requestId()`, `req.id` and `req.log` ([#1256](https://github.com/bunnery/bunnery/pull/1256))
  - `defineChannel()` logs through the mounting router's logger ([#1350](https://github.com/bunnery/bunnery/issues/1350), [#1485](https://github.com/bunnery/bunnery/pull/1485))
  - `res.set(fields)` and `res.header(fields)` in Express 5's forms, and `res.download()` in Express 5's forms ([#1421](https://github.com/bunnery/bunnery/issues/1421), [#1454](https://github.com/bunnery/bunnery/issues/1454), [#1466](https://github.com/bunnery/bunnery/pull/1466), [#1467](https://github.com/bunnery/bunnery/pull/1467))
- **@bunnery/contract**
  - `parseJson`, JSON into typed values ([#1484](https://github.com/bunnery/bunnery/pull/1484))
  - each validation issue names its rule in `keyword` and `params` ([#1295](https://github.com/bunnery/bunnery/issues/1295), [#1485](https://github.com/bunnery/bunnery/pull/1485))
- **@bunnery/client**
  - present a client certificate on outbound calls ([#1266](https://github.com/bunnery/bunnery/pull/1266))
  - idempotency keys and request ids, on HTTP routes and GraphQL mutations ([#1284](https://github.com/bunnery/bunnery/pull/1284), [#1334](https://github.com/bunnery/bunnery/pull/1334))
- **@bunnery/cache**
  - `idempotency()` in `@bunnery/cache/http`: keys still running, streams and large bodies, in OpenAPI and the typed client's manifest. A `key` option reads the key ([#1280](https://github.com/bunnery/bunnery/pull/1280), [#1281](https://github.com/bunnery/bunnery/pull/1281), [#1282](https://github.com/bunnery/bunnery/pull/1282), [#1466](https://github.com/bunnery/bunnery/pull/1466))
  - a Postgres `schema` option for the tables, as in @bunnery/sql and @bunnery/jobs ([#1213](https://github.com/bunnery/bunnery/issues/1213), [#1246](https://github.com/bunnery/bunnery/pull/1246))
- **@bunnery/security**
  - CAPTCHAs: Turnstile, hCaptcha, reCAPTCHA v2, v3 and Enterprise, and Friendly Captcha. This covers:
    - the inline gate on `./serve` and `./http`, and the `captcha` rule action;
    - provider outages, with a breaker and fallbacks;
    - test helpers and a provider conformance kit;
    - the browser side, `./challenge/browser` and `./client`;
    - CAPTCHAs on Nest routes and on better-auth's sign-in ([#1235](https://github.com/bunnery/bunnery/pull/1235), [#1237](https://github.com/bunnery/bunnery/pull/1237), [#1238](https://github.com/bunnery/bunnery/pull/1238), [#1242](https://github.com/bunnery/bunnery/pull/1242), [#1254](https://github.com/bunnery/bunnery/pull/1254), [#1257](https://github.com/bunnery/bunnery/pull/1257), [#1285](https://github.com/bunnery/bunnery/pull/1285), [#1286](https://github.com/bunnery/bunnery/pull/1286), [#1287](https://github.com/bunnery/bunnery/pull/1287), [#1288](https://github.com/bunnery/bunnery/pull/1288)).
  - partner verification, `./partners`. It covers:
    - each call verified, the token endpoint, client authentication and `issueClientSecret`;
    - `partnerRegistry` in the security store, managed from the control plane;
    - each call recorded, and each client's last use;
    - alerts that can be acknowledged ([#1276](https://github.com/bunnery/bunnery/pull/1276), [#1277](https://github.com/bunnery/bunnery/pull/1277), [#1278](https://github.com/bunnery/bunnery/pull/1278), [#1279](https://github.com/bunnery/bunnery/pull/1279), [#1317](https://github.com/bunnery/bunnery/pull/1317), [#1318](https://github.com/bunnery/bunnery/pull/1318), [#1323](https://github.com/bunnery/bunnery/pull/1323), [#1352](https://github.com/bunnery/bunnery/issues/1352)).
  - services and agents identified by client certificate ([#1267](https://github.com/bunnery/bunnery/pull/1267))
  - a keying secret can be a list, for rotation, and the control plane shows what still uses an old secret ([#1190](https://github.com/bunnery/bunnery/issues/1190), [#1192](https://github.com/bunnery/bunnery/pull/1192), [#1193](https://github.com/bunnery/bunnery/pull/1193))
  - a browser-safe proof-of-work solver, a public session check and host defaults for the idle timeout ([#1220](https://github.com/bunnery/bunnery/issues/1220), [#1221](https://github.com/bunnery/bunnery/issues/1221), [#1222](https://github.com/bunnery/bunnery/issues/1222), [#1223](https://github.com/bunnery/bunnery/pull/1223))
  - operators by name on every screen ([#1343](https://github.com/bunnery/bunnery/pull/1343))
  - the management API's problems carry the values their detail names in `params`, and its documents mark the operations that are encrypted ([#1294](https://github.com/bunnery/bunnery/issues/1294), [#1353](https://github.com/bunnery/bunnery/issues/1353), [#1485](https://github.com/bunnery/bunnery/pull/1485))
- **@bunnery/auth**
  - `describeAuth`, what a sign-in UI needs from the instance, and `authFields`, validated user fields ([#1241](https://github.com/bunnery/bunnery/pull/1241), [#1243](https://github.com/bunnery/bunnery/pull/1243))
  - `authFields`' messages may name a translation key ([#1296](https://github.com/bunnery/bunnery/issues/1296), [#1485](https://github.com/bunnery/bunnery/pull/1485))
  - `dpopReplayStore`, better-auth's DPoP replay store ([#1335](https://github.com/bunnery/bunnery/pull/1335))
- **@bunnery/nest**
  - client certificates, `@bunnery/nest/mtls` ([#1268](https://github.com/bunnery/bunnery/pull/1268))
  - `@Idempotent()` and `BunIdempotencyInterceptor` in `@bunnery/nest/cache` ([#1283](https://github.com/bunnery/bunnery/pull/1283))
  - partner verification on Nest ([#1319](https://github.com/bunnery/bunnery/pull/1319))
  - `BunJobsModule.registerRemoteWorker`, `BunJobsLiveModule` and `@OnJobsLiveEvent` ([#1388](https://github.com/bunnery/bunnery/pull/1388), [#1398](https://github.com/bunnery/bunnery/pull/1398))
  - `BunRemoteExecutorHost.executor()`, and `forRoot` without a path ([#1425](https://github.com/bunnery/bunnery/issues/1425), [#1485](https://github.com/bunnery/bunnery/pull/1485))
  - the worker gateway, and `requireIsolation` for executors that dial in ([#1471](https://github.com/bunnery/bunnery/pull/1471))
  - `AuthModule.forRoot({ refusals: "problem" })`: `AuthGuard` refuses with `requireSession()`'s Problem Details body ([#1437](https://github.com/bunnery/bunnery/issues/1437), [#1466](https://github.com/bunnery/bunnery/pull/1466))
  - `AuthModule` and `SecurityModule` compile under `Test.createTestingModule()` ([#1453](https://github.com/bunnery/bunnery/issues/1453), [#1485](https://github.com/bunnery/bunnery/pull/1485))
- **@bunnery/jobs**
  - remote executors. These cover:
    - `RemoteWorker` and `RemoteRunner`;
    - a container target with a pool and a named network;
    - batched attempts;
    - progress and logs streamed as a job runs;
    - health checks, and sessions that resume after a dropped connection ([#1339](https://github.com/bunnery/bunnery/pull/1339), [#1340](https://github.com/bunnery/bunnery/pull/1340), [#1341](https://github.com/bunnery/bunnery/pull/1341), [#1383](https://github.com/bunnery/bunnery/pull/1383), [#1384](https://github.com/bunnery/bunnery/pull/1384), [#1385](https://github.com/bunnery/bunnery/pull/1385), [#1386](https://github.com/bunnery/bunnery/pull/1386), [#1387](https://github.com/bunnery/bunnery/pull/1387), [#1389](https://github.com/bunnery/bunnery/pull/1389), [#1450](https://github.com/bunnery/bunnery/pull/1450)).
  - the bindings: WebSocket, `tcp` with binary frames and sealing, `sse`, `tcp-reverse` and `ws-reverse`, HTTP/2 and HTTP/3 (`httpVersion`), and the experimental `udp` and `udp-reverse` ([#1450](https://github.com/bunnery/bunnery/pull/1450), [#1471](https://github.com/bunnery/bunnery/pull/1471), [#1472](https://github.com/bunnery/bunnery/pull/1472))
  - reference executors in C++, C#, Go, Java, Kotlin, Node.js, PHP, Python, Ruby, Rust and Swift, each serving the `tcp` binding ([#1450](https://github.com/bunnery/bunnery/pull/1450), [#1470](https://github.com/bunnery/bunnery/pull/1470))
  - runtime adapters: `defineRuntimeAdapter`, `./adapters/http`, `./adapters/cloudflare`, `./adapters/lambda` and `./adapters/azure`. Also `lambdaExecute`, `./remote/testing` and the `bunnery-jobs conform` command ([#1469](https://github.com/bunnery/bunnery/pull/1469))
  - summon providers:
    - `ecsRunTask`, `lambdaInvoke` and `flyMachines` ([#1450](https://github.com/bunnery/bunnery/pull/1450));
    - `cloudRunJob`, `cloudRunWorkerPool`, `acaJob`, `renderJob` and `sshSystemdRun`, with Google Cloud and Azure tokens in `./provider/auth` ([#1473](https://github.com/bunnery/bunnery/pull/1473)).
  - summoning:
    - a provider declares its isolation, and a summon policy can require it;
    - the at-capacity answer;
    - `passes: "lookup"` and `lookupSummon` ([#1450](https://github.com/bunnery/bunnery/pull/1450), [#1473](https://github.com/bunnery/bunnery/pull/1473)).
  - `connectJobsLive`, a client for the live-events socket, plain or encrypted, with `live.events()`, `position()` and `resumeFrom` ([#1299](https://github.com/bunnery/bunnery/issues/1299), [#1393](https://github.com/bunnery/bunnery/pull/1393), [#1396](https://github.com/bunnery/bunnery/pull/1396), [#1397](https://github.com/bunnery/bunnery/pull/1397))
  - every 4xx problem carries the values its detail names in `context` ([#1293](https://github.com/bunnery/bunnery/issues/1293), [#1485](https://github.com/bunnery/bunnery/pull/1485))
- **@bunnery/encryption**
  - the channel opener takes an address and a socket ([#1392](https://github.com/bunnery/bunnery/pull/1392))
- **@bunnery/ui**
  - the sign-in pages, `authUi()`, on @bunnery/auth ([#1249](https://github.com/bunnery/bunnery/pull/1249), [#1325](https://github.com/bunnery/bunnery/pull/1325), [#1326](https://github.com/bunnery/bunnery/pull/1326), [#1327](https://github.com/bunnery/bunnery/pull/1327), [#1328](https://github.com/bunnery/bunnery/pull/1328), [#1329](https://github.com/bunnery/bunnery/pull/1329), [#1330](https://github.com/bunnery/bunnery/pull/1330), [#1331](https://github.com/bunnery/bunnery/pull/1331), [#1332](https://github.com/bunnery/bunnery/pull/1332), [#1333](https://github.com/bunnery/bunnery/pull/1333)). They cover:
    - passwords, two-factor and authenticators;
    - passwordless and social sign-in;
    - the account area and "Confirm it's you";
    - CAPTCHAs.

    They come as served pages, a mount and an embed.
  - every UI in the reader's language. This covers:
    - locale chunks, `Accept-Language` and a language picker;
    - an app's own `i18n`;
    - machine translation of only what a screen shows;
    - a host's menu naming the sections ([#1236](https://github.com/bunnery/bunnery/pull/1236), [#1240](https://github.com/bunnery/bunnery/pull/1240), [#1306](https://github.com/bunnery/bunnery/pull/1306), [#1307](https://github.com/bunnery/bunnery/pull/1307), [#1309](https://github.com/bunnery/bunnery/pull/1309), [#1310](https://github.com/bunnery/bunnery/pull/1310), [#1311](https://github.com/bunnery/bunnery/pull/1311), [#1312](https://github.com/bunnery/bunnery/pull/1312), [#1313](https://github.com/bunnery/bunnery/pull/1313), [#1314](https://github.com/bunnery/bunnery/pull/1314), [#1367](https://github.com/bunnery/bunnery/pull/1367), [#1414](https://github.com/bunnery/bunnery/pull/1414)).
  - React embeds for the jobs and security UIs, and the idle timeout as a prebuilt mount and a host-React embed ([#1225](https://github.com/bunnery/bunnery/issues/1225), [#1226](https://github.com/bunnery/bunnery/pull/1226), [#1250](https://github.com/bunnery/bunnery/pull/1250), [#1304](https://github.com/bunnery/bunnery/pull/1304))
  - options every UI takes, `UiServerOptions`, which cover:
    - one `UiAuthorize`, and one `unauthorized` shape;
    - `brand` and `sections`;
    - `imageSources` and `stylesheet`;
    - theme objects;
    - `encryption` on every served UI ([#1265](https://github.com/bunnery/bunnery/pull/1265), [#1289](https://github.com/bunnery/bunnery/pull/1289), [#1290](https://github.com/bunnery/bunnery/pull/1290), [#1300](https://github.com/bunnery/bunnery/pull/1300), [#1301](https://github.com/bunnery/bunnery/pull/1301), [#1302](https://github.com/bunnery/bunnery/pull/1302), [#1303](https://github.com/bunnery/bunnery/pull/1303), [#1305](https://github.com/bunnery/bunnery/pull/1305), [#1450](https://github.com/bunnery/bunnery/pull/1450)).
  - the security UI's Partners screens, the CAPTCHA rules tab, providers' health and the CAPTCHA analytics panel ([#1321](https://github.com/bunnery/bunnery/pull/1321), [#1324](https://github.com/bunnery/bunnery/pull/1324))
- **@bunnery/i18n**
  - `translateProblems` reads a problem's `context` and `params` ([#1485](https://github.com/bunnery/bunnery/pull/1485))

### Fixes

- **@bunnery/common**
  - `requestParsing()` among a route's callbacks sets the deferred body's options, where a large body got a `413` ([#1422](https://github.com/bunnery/bunnery/issues/1422), [#1466](https://github.com/bunnery/bunnery/pull/1466))
  - a named record prints once through a Nest Logger with a context ([#1432](https://github.com/bunnery/bunnery/issues/1432), [#1466](https://github.com/bunnery/bunnery/pull/1466))
  - `devTypes()` no longer ends `bun --watch` at the first save ([#1438](https://github.com/bunnery/bunnery/issues/1438), [#1467](https://github.com/bunnery/bunnery/pull/1467))
  - an error's answer keeps the headers set before the error, such as `res.format()`'s `Vary: Accept` ([#1448](https://github.com/bunnery/bunnery/issues/1448), [#1467](https://github.com/bunnery/bunnery/pull/1467))
  - a body that does not parse is kept out of the adapters' error log ([#1451](https://github.com/bunnery/bunnery/issues/1451), [#1467](https://github.com/bunnery/bunnery/pull/1467))
  - a Response keeps its type, and a cancel its reason, on Bun 1.4 ([#1467](https://github.com/bunnery/bunnery/pull/1467))
  - a router mounted with `use(path, router)` registers its routes on Windows; they were registered under a backslash path and refused ([#1494](https://github.com/bunnery/bunnery/issues/1494), [#1493](https://github.com/bunnery/bunnery/pull/1493))
- **@bunnery/contract**
  - the wire view of a schema that holds a JSON value is no longer infinitely circular ([#1462](https://github.com/bunnery/bunnery/issues/1462), [#1484](https://github.com/bunnery/bunnery/pull/1484))
- **@bunnery/cache**
  - one caller's abort no longer cancels a `getOrSet` load another caller shares ([#1426](https://github.com/bunnery/bunnery/issues/1426), [#1466](https://github.com/bunnery/bunnery/pull/1466))
  - an L1 hit on the `raw` codec answers a copy of its own ([#1298](https://github.com/bunnery/bunnery/issues/1298), [#1358](https://github.com/bunnery/bunnery/pull/1358))
  - an owner's re-acquire renews its file lock ([#1258](https://github.com/bunnery/bunnery/pull/1258))
- **@bunnery/sql**
  - a sync on Postgres rebuilds an index a failed build left invalid ([#1443](https://github.com/bunnery/bunnery/issues/1443), [#1467](https://github.com/bunnery/bunnery/pull/1467))
  - a Windows path to a SQLite file (`C:\x`, `C:/x`, a UNC path, `.\x`) is read as SQLite on every system, where it was read as a URL and refused; a real scheme such as `c://host` is still a URL ([#1495](https://github.com/bunnery/bunnery/issues/1495), [#1493](https://github.com/bunnery/bunnery/pull/1493))
- **@bunnery/security**
  - `isTrapFilled` takes what `request.formData()` resolves to ([#1430](https://github.com/bunnery/bunnery/issues/1430), [#1466](https://github.com/bunnery/bunnery/pull/1466))
  - `GET /operators/me` says when a session is break-glass ([#1467](https://github.com/bunnery/bunnery/pull/1467))
  - a CAPTCHA ban asks only on its rule's profile ([#1412](https://github.com/bunnery/bunnery/pull/1412))
  - `turnstile()` and `hcaptcha()` accept the providers' test keys under the default hostname check, and `hcaptcha()` refuses `action` ([#1214](https://github.com/bunnery/bunnery/issues/1214), [#1230](https://github.com/bunnery/bunnery/issues/1230), [#1232](https://github.com/bunnery/bunnery/pull/1232))
  - `flush()` waits for the changes made during a sync in progress ([#1197](https://github.com/bunnery/bunnery/pull/1197))
  - rotating an unreadable agent key no longer warns to rotate it ([#1191](https://github.com/bunnery/bunnery/issues/1191), [#1194](https://github.com/bunnery/bunnery/pull/1194))
  - after a sync that retypes a column, reads go through a fresh Postgres client, on Bun below 1.4.4 ([#1464](https://github.com/bunnery/bunnery/issues/1464), [#1486](https://github.com/bunnery/bunnery/pull/1486))
- **@bunnery/auth**
  - `authSignInProfiles`' marker routes are left out of the documents and the typed client ([#1431](https://github.com/bunnery/bunnery/issues/1431), [#1466](https://github.com/bunnery/bunnery/pull/1466))
  - the e-mail change is offered only where better-auth can make it ([#1458](https://github.com/bunnery/bunnery/issues/1458), [#1467](https://github.com/bunnery/bunnery/pull/1467))
- **@bunnery/nest**
  - `NestFactory`'s `httpsOptions` are served, and `app.getUrl()` reports `https` for TLS ([#1428](https://github.com/bunnery/bunnery/issues/1428), [#1429](https://github.com/bunnery/bunnery/issues/1429), [#1466](https://github.com/bunnery/bunnery/pull/1466))
  - `reply<typeof responses>(status, body)` takes the body its status declares ([#1452](https://github.com/bunnery/bunnery/issues/1452), [#1467](https://github.com/bunnery/bunnery/pull/1467))
  - a `ContextIdStrategy`'s payload is `REQUEST` inside a job, as on HTTP ([#1461](https://github.com/bunnery/bunnery/issues/1461), [#1483](https://github.com/bunnery/bunnery/pull/1483))
- **@bunnery/jobs**
  - an `immediately` series runs once, when it is created ([#1436](https://github.com/bunnery/bunnery/issues/1436), [#1466](https://github.com/bunnery/bunnery/pull/1466))
  - a streamed remote job's progress is applied once ([#1456](https://github.com/bunnery/bunnery/issues/1456), [#1467](https://github.com/bunnery/bunnery/pull/1467))
  - a gateway's `401` in front of a remote executor is named as such ([#1457](https://github.com/bunnery/bunnery/issues/1457), [#1467](https://github.com/bunnery/bunnery/pull/1467))
  - a re-added job or a retried attempt gets an idempotency key of its own, so the executor runs it ([#1460](https://github.com/bunnery/bunnery/issues/1460), [#1475](https://github.com/bunnery/bunnery/pull/1475))
  - a later `start()` opens a SQLite store whose file could not be opened before ([#1463](https://github.com/bunnery/bunnery/issues/1463), [#1485](https://github.com/bunnery/bunnery/pull/1485))
  - after a sync that retypes a column, reads go through a fresh Postgres client, on Bun below 1.4.4 ([#1464](https://github.com/bunnery/bunnery/issues/1464), [#1486](https://github.com/bunnery/bunnery/pull/1486))
  - the file driver never lets two processes hold one write lock ([#1490](https://github.com/bunnery/bunnery/pull/1490))
  - `serveUdp` outlives a worker that has gone ([#1483](https://github.com/bunnery/bunnery/pull/1483))
  - a frozen remote executor loses its attempt instead of holding it ([#1390](https://github.com/bunnery/bunnery/pull/1390))
  - a summon group is not reported spent while a replica still owes a refund ([#1196](https://github.com/bunnery/bunnery/issues/1196), [#1201](https://github.com/bunnery/bunnery/pull/1201))
  - three races found under load ([#1198](https://github.com/bunnery/bunnery/pull/1198))
- **@bunnery/i18n**
  - a source function's answer is taken whether or not it is a promise ([#1433](https://github.com/bunnery/bunnery/issues/1433), [#1466](https://github.com/bunnery/bunnery/pull/1466))
  - `rich()` infers its node type from typed renderers ([#1455](https://github.com/bunnery/bunnery/issues/1455), [#1467](https://github.com/bunnery/bunnery/pull/1467))
  - catalogue values are read from their entries, not by index ([#1488](https://github.com/bunnery/bunnery/pull/1488))
  - ICU quoting in the message types, pseudo-locale plurals, and a translator's `retryable: false` ([#1291](https://github.com/bunnery/bunnery/issues/1291), [#1292](https://github.com/bunnery/bunnery/issues/1292), [#1308](https://github.com/bunnery/bunnery/pull/1308), [#1344](https://github.com/bunnery/bunnery/pull/1344), [#1354](https://github.com/bunnery/bunnery/pull/1354))
- **@bunnery/ui**
  - an exports build after a page build keeps the page's mount chunks ([#1439](https://github.com/bunnery/bunnery/issues/1439), [#1476](https://github.com/bunnery/bunnery/pull/1476))
  - the docs viewer's embed entries ship declarations ([#1297](https://github.com/bunnery/bunnery/issues/1297), [#1382](https://github.com/bunnery/bunnery/pull/1382))
  - a mount's `unauthorized` without `returnParam` ([#1244](https://github.com/bunnery/bunnery/issues/1244))
  - the sign-in pages: the embed loads without TanStack Query, and a `403` that is not a CAPTCHA refusal is handed straight back ([#1347](https://github.com/bunnery/bunnery/pull/1347), [#1348](https://github.com/bunnery/bunnery/pull/1348))
  - every UI's text follows its language: the side menu, the live status badge and the loading spinners ([#1361](https://github.com/bunnery/bunnery/pull/1361), [#1364](https://github.com/bunnery/bunnery/pull/1364), [#1365](https://github.com/bunnery/bunnery/pull/1365), [#1366](https://github.com/bunnery/bunnery/pull/1366), [#1381](https://github.com/bunnery/bunnery/pull/1381))
  - an error answer with no status text is titled "Request failed (502)" ([#1489](https://github.com/bunnery/bunnery/pull/1489))
- **@bunnery/signatures**
  - `ThumbprintJwk` is exported ([#1380](https://github.com/bunnery/bunnery/pull/1380))
- **@bunnery/security, @bunnery/cache**
  - the conformance kits find their cross-process worker from a folder whose name has a space ([#1492](https://github.com/bunnery/bunnery/issues/1492), [#1493](https://github.com/bunnery/bunnery/pull/1493))
- **@bunnery/create**
  - `bun create bunnery` passes on Windows, and each new app gets a `.gitattributes` that keeps its clones LF ([#1493](https://github.com/bunnery/bunnery/pull/1493))
  - a new app opens its SQLite file and its jobs file from a Windows path ([#1493](https://github.com/bunnery/bunnery/pull/1493))

### Performance

- **@bunnery/common** reads a body and a `Content-Type`'s charset once, and loads its optional parsers on first use. It has its own router, and native MIME, negotiation, subdomains and upload sniffing. `req.accepts` takes 9.7 µs where it took 21.0, and `req.subdomains` 10.6 µs where it took 394 ([#1217](https://github.com/bunnery/bunnery/pull/1217), [#1227](https://github.com/bunnery/bunnery/pull/1227), [#1229](https://github.com/bunnery/bunnery/pull/1229), [#1239](https://github.com/bunnery/bunnery/pull/1239)).
- **@bunnery/jobs**' memory driver copies jobs directly, not through JSON text ([#1212](https://github.com/bunnery/bunnery/pull/1212)).
- **@bunnery/ui**: the security page's first load leaves out the step-up dialog ([#1345](https://github.com/bunnery/bunnery/pull/1345)).

### Docs

The site gained 585 pages, among them:

- a how-to page for each use case of every package;
- "with other packages" pages;
- moves from other libraries;
- running remote jobs in other languages and on other platforms;
- Start a new app, for `bun create bunnery`;
- a guide to impersonating users with an audit trail
  (`/auth/how-to/impersonate-users-safely/`);
- two NestJS guides: applying `SecurityModule` to mounted routers, and
  mounting routers after `NestFactory.create()`.

Each guide's code is a checked project under `examples/docs/`. Runnable examples under `examples/` cover the new options and refusals. The skill's references and the llms files follow the site ([#1424](https://github.com/bunnery/bunnery/pull/1424), [#1468](https://github.com/bunnery/bunnery/pull/1468), [#1477](https://github.com/bunnery/bunnery/pull/1477), [#1478](https://github.com/bunnery/bunnery/pull/1478), [#1479](https://github.com/bunnery/bunnery/pull/1479), [#1480](https://github.com/bunnery/bunnery/pull/1480), [#1481](https://github.com/bunnery/bunnery/pull/1481), [#1482](https://github.com/bunnery/bunnery/pull/1482)).

### Other

- Development needs Bun 1.5.0. Using the packages still needs Bun 1.4.2 ([#1202](https://github.com/bunnery/bunnery/pull/1202)).
- The repository checks every text file out with LF on every OS ([#1493](https://github.com/bunnery/bunnery/pull/1493)).
- A publish from Windows ships correct declarations: the declarations' verify step reads Windows paths, and @bunnery/ui's docs embed declarations name each other and their sources with `/` ([#1493](https://github.com/bunnery/bunnery/pull/1493)).
- The scaffold matrix and the local registry run on Windows. Windows has no SIGTERM, so there the matrix checks each app's `GET /health` and reports its graceful stop as skipped, by name; Linux and macOS still prove it ([#1493](https://github.com/bunnery/bunnery/pull/1493)).
- oven-sh/bun#51904 was filed for a browser build that refuses `import process from "node:process"`. One test works around it ([#1488](https://github.com/bunnery/bunnery/pull/1488), [#1489](https://github.com/bunnery/bunnery/pull/1489)).

## 4.3.0 (2026-12-18)

<!-- changelog: hand-written; scripts/changelog.ts never replaces it -->

Changes since v4.2.0 ([compare](https://github.com/bunnery/bunnery/compare/v4.2.0...v4.3.0)).

A minor release. No function is removed or renamed, so a 4.2.0 app upgrades by
moving every `@bunnery/*` package to 4.3.0 at once. It brings encrypted
sign-ins, an encrypted live feed for the jobs console, tools for debugging
encrypted requests, and @bunnery/encryption 1.7 to 1.9 times faster per
encrypted request.

### Behaviour that changes

- **@bunnery/nest's WebSocket adapter on Bun 1.4.2 and 1.4.3** closes a client
  whose messages waiting for a handler slot pass `maxSendBufferSize`, with a
  warning, since Bun before 1.4.4 cannot pause reading from it
  ([#1178](https://github.com/bunnery/bunnery/pull/1178)). On Bun 1.4.4 and
  later nothing changes. If your clients send large bursts on purpose, raise
  `maxSendBufferSize`.
- **`encryptedRoute()` with `required: false` warns once when
  `NODE_ENV` is `production`**, since it then accepts plain requests
  ([#1181](https://github.com/bunnery/bunnery/pull/1181)). Its new `logger`
  option chooses where the warning goes; on Nest it goes to the app's logger
  ([#1186](https://github.com/bunnery/bunnery/pull/1186)).
- **@bunnery/jobs' `/meta`** always carries `websocket.encrypted`, a boolean
  ([#1179](https://github.com/bunnery/bunnery/pull/1179)).
- **An app bundling `encryptedFetch` or `encryptRoutes` grows by 192 bytes**,
  for the platform's base64url
  ([#1185](https://github.com/bunnery/bunnery/pull/1185)).

### Features

- **@bunnery/auth, @bunnery/nest, @bunnery/encryption**
  - encrypt better-auth sign-ins ([#1173](https://github.com/bunnery/bunnery/pull/1173))
- **@bunnery/encryption**
  - onExchange, a production warning for required: false, and a debugging recipe ([#1181](https://github.com/bunnery/bunnery/pull/1181))
  - encryptedRoute() takes a logger; Nest sends its warning to the app's logger ([#1186](https://github.com/bunnery/bunnery/pull/1186))
- **@bunnery/jobs**
  - encrypt the live-events socket with websocket.encryption ([#1179](https://github.com/bunnery/bunnery/pull/1179))
- **@bunnery/ui**
  - fetch and encryptor options on the mounted consoles ([#1175](https://github.com/bunnery/bunnery/pull/1175))
  - the mounted jobs console encrypts its live feed ([#1180](https://github.com/bunnery/bunnery/pull/1180))

### Fixes

- build-skill refuses an uninstalled checkout; a Bun 1.4.2-proof client test ([#1182](https://github.com/bunnery/bunnery/pull/1182))
- **@bunnery/nest**
  - run SecurityModule's route stage on AuthModule's routes ([#1174](https://github.com/bunnery/bunnery/pull/1174))
  - cap the messages waiting for a slot where Bun cannot pause reading ([#1178](https://github.com/bunnery/bunnery/pull/1178))

### Performance

- **@bunnery/encryption**
  - SHA3-256 on 32-bit words and the platform's base64url, with the aot-encryption benchmark ([#1185](https://github.com/bunnery/bunnery/pull/1185))

### Docs

- every feature is fast on both the JIT and compiled --aot ([#1187](https://github.com/bunnery/bunnery/pull/1187))
- **plans**
  - encryption for sign-in, the consoles and debugging ([#1171](https://github.com/bunnery/bunnery/pull/1171))
- **skill**
  - add the 4.2.0 changes agents need to know ([#1167](https://github.com/bunnery/bunnery/pull/1167))

### Other

- **@bunnery/nest**
  - compare a failed stream's reset, not the runtime's flush timing ([#1176](https://github.com/bunnery/bunnery/pull/1176))
- **@bunnery/ui**
  - create React's per-document listener before reveal.test's ledger records ([#1184](https://github.com/bunnery/bunnery/pull/1184))
- **scripts**
  - record the request entries' --aot explain counts, @bunnery/encryption among them ([#1183](https://github.com/bunnery/bunnery/pull/1183))
- **site**
  - published.json after the 4.2.0 deploy ([#1168](https://github.com/bunnery/bunnery/pull/1168))
  - published.json after the 2026-12-18 deploy ([#1177](https://github.com/bunnery/bunnery/pull/1177))
  - published.json after the second 2026-12-18 deploy ([#1188](https://github.com/bunnery/bunnery/pull/1188))

## 4.2.0 (2026-12-17)

<!-- changelog: hand-written; scripts/changelog.ts never replaces it -->

Changes since v4.1.0 ([compare](https://github.com/bunnery/bunnery/compare/v4.1.0...v4.2.0)).

A minor release. No function is removed or renamed, so a 4.1.0 app upgrades by
moving every `@bunnery/*` package to 4.2.0 at once. Two things need a look
first: **sealed fields, if their key is a `Buffer`**, and **apps that count on
Bun's development mode**.

### Before you upgrade

- **Fields sealed with a `Buffer` key must be sealed again** (@bunnery/cache's
  `fieldKeyRing()`, @bunnery/security's `sealedFields()`;
  [#1144](https://github.com/bunnery/bunnery/pull/1144)).
  - **Who it affects:** apps on 3.3.0 to 4.1.0 whose `key` is a `Buffer`, such
    as `Buffer.from(text, "base64")` or `randomBytes(32)`. A key given as a
    string or a plain `Uint8Array` was always used as it is, and so were
    `sealField()` and `openField()` with a plain array of keys. If that is you,
    there is nothing to do.
  - **What was wrong:** those versions sealed under 32 zero bytes in place of
    your key. Anyone who can read such values can open them, so treat them as if
    they had been stored in plain text, and replace the secrets in them.
  - **What happens now:** 4.2.0 uses your key, so it refuses the old values with
    a `SealedFieldError` or a `CacheDecryptError` of reason `"auth"`.
  - **What to do:** back up the store. Then give your key a new id, and keep the
    old id on the zero bytes until everything is sealed again:

    ```ts
    const codec = sealedFields({
      keys: [
        { id: "main-2", key: yourKey }, // a new id for the same key: it seals
        { id: "main", key: new Uint8Array(32) }, // the old id: it only opens
      ],
    });
    const store = postgresStore({ url, codec });
    console.log(await resealStore(store, codec)); // again, until `resealed` is 0
    ```

    Remove the second entry afterwards. For fields of your own, open each with
    `openField()` and seal it again with `sealField()`, on the same two keys.
- **Servers are in production unless you ask for development** (@bunnery/common,
  @bunnery/nest; [#1165](https://github.com/bunnery/bunnery/pull/1165)).
  Bun's development mode answers an error that nothing handled with a page that
  shows source code and file paths. The adapters turned it on whenever `NODE_ENV`
  was not `production`, so also in a deploy that forgot it. Now it is on only with
  `server: { development: true }`, which the adapters used to ignore, or under
  `bun --hot` and `bun --watch`. Newer versions of Bun have the same default.

### Changes you can see

- **A body declared XML that does not parse is answered `400`** before your route
  runs, as JSON is (@bunnery/common, @bunnery/nest;
  [#1155](https://github.com/bunnery/bunnery/pull/1155)). It
  used to reach the route with no `req.body`. XML that ends inside a start tag
  counts as not parsing ([#1150](https://github.com/bunnery/bunnery/pull/1150)).
- **An upload of exactly its limit is accepted** (`fileSize`, `fieldSize` and
  `parts`; [#1163](https://github.com/bunnery/bunnery/pull/1163)).
  It was refused, though the documentation said otherwise.
- **`err.req` is the request being answered.** Outside the error handling it is
  `undefined` once one error was raised for several requests
  ([#1150](https://github.com/bunnery/bunnery/pull/1150)).
- **More is logged:** a channel handler that throws, and a channel message that
  does not fit its contract ([#1156](https://github.com/bunnery/bunnery/pull/1156)).
- **An agent whose key no longer opens is listed as "unreadable"**, and can be
  rotated or revoked (@bunnery/security, @bunnery/ui;
  [#1145](https://github.com/bunnery/bunnery/pull/1145)). One such
  agent used to make `GET /agents` answer `500` for all of them.
- **On Bun 1.4.2**, `postgresDriver` of @bunnery/cache works, and SQLite opens the
  file that a URL names instead of an empty database in memory
  ([#1153](https://github.com/bunnery/bunnery/pull/1153)).

### New: @bunnery/encryption, a preview

A page encrypts with a public key, and only your server can read it: single
values, whole requests and their replies, files, WebSocket channels, and NestJS
controllers and gateways with `@Encrypted()`. Nothing between the two can read
what was encrypted. It uses HPKE (RFC 9180), with post-quantum protection where
the browser has it.

**It is a preview.** No security expert outside the project has reviewed it yet.
Try it, but don't let it be the only thing that protects sensitive data.
[Its documentation](https://bunnery.kingsleyweb.net/encryption/) says what it
protects and what it does not.

### Features

- **@bunnery/common, @bunnery/nest, @bunnery/cache**
  - let a middleware replace the body and transform error replies ([#1154](https://github.com/bunnery/bunnery/pull/1154))
- **@bunnery/encryption**
  - add @bunnery/encryption, public-key encryption from a frontend to its API ([#1147](https://github.com/bunnery/bunnery/pull/1147))
  - encrypt whole requests and replies over HTTP ([#1154](https://github.com/bunnery/bunnery/pull/1154))
  - encrypt chosen @bunnery/client routes with encryptRoutes ([#1157](https://github.com/bunnery/bunnery/pull/1157))
  - limit and document encrypted uploads and downloads ([#1158](https://github.com/bunnery/bunnery/pull/1158))
  - hide the names of downloaded files ([#1159](https://github.com/bunnery/bunnery/pull/1159))
  - encrypt WebSocket channels, both ways ([#1161](https://github.com/bunnery/bunnery/pull/1161))
- **@bunnery/nest**
  - take encrypted requests with @Encrypted() ([#1160](https://github.com/bunnery/bunnery/pull/1160))
  - encrypt whole WebSocket gateways with @Encrypted() ([#1164](https://github.com/bunnery/bunnery/pull/1164))
- **examples**
  - show encrypted requests, files and channels, with a playground page ([#1162](https://github.com/bunnery/bunnery/pull/1162))
- **site**
  - the menu on the left, open on wide screens, every branch expanded ([#1137](https://github.com/bunnery/bunnery/pull/1137))

### Fixes

- **@bunnery/cache**
  - a truncated zstd entry is an EntryDecodeError on Bun's own zstd codec ([#1141](https://github.com/bunnery/bunnery/pull/1141))
  - copy a Buffer key, AAD or value instead of sharing its memory ([#1144](https://github.com/bunnery/bunnery/pull/1144))
  - send Postgres arrays as literals, which Bun 1.4.2 needs ([#1153](https://github.com/bunnery/bunnery/pull/1153))
- **@bunnery/common**
  - refuse XML that ends inside a start tag ([#1150](https://github.com/bunnery/bunnery/pull/1150))
  - read an iterable body only as its reader asks ([#1150](https://github.com/bunnery/bunnery/pull/1150))
  - answer 400 for an XML body that does not parse ([#1155](https://github.com/bunnery/bunnery/pull/1155))
  - remove every stored file when an upload is refused ([#1156](https://github.com/bunnery/bunnery/pull/1156))
  - log what goes wrong in a channel ([#1156](https://github.com/bunnery/bunnery/pull/1156))
  - accept an upload of exactly its limit ([#1163](https://github.com/bunnery/bunnery/pull/1163))
- **@bunnery/common, @bunnery/nest**
  - run servers in production unless development is asked for ([#1165](https://github.com/bunnery/bunnery/pull/1165))
  - keep a failed request beside its error ([#1150](https://github.com/bunnery/bunnery/pull/1150))
- **@bunnery/security**
  - renew a bundle before it expires, even when its policy is unchanged ([#1138](https://github.com/bunnery/bunnery/pull/1138))
  - list and recover an agent whose sealed secret no longer opens ([#1145](https://github.com/bunnery/bunnery/pull/1145))
  - count what an analytics rollup wrote on SQLite ([#1153](https://github.com/bunnery/bunnery/pull/1153))
  - send events recorded while another flush runs ([#1155](https://github.com/bunnery/bunnery/pull/1155))
- **@bunnery/sql**
  - open the SQLite file a URL names on Bun 1.4.2 ([#1153](https://github.com/bunnery/bunnery/pull/1153))

### Docs

- keep the README, site, llms files and skill in step after every change ([#1139](https://github.com/bunnery/bunnery/pull/1139))
- **plans**
  - public-key encryption between a frontend and its API (@bunnery/encryption) ([#1146](https://github.com/bunnery/bunnery/pull/1146))

### Other

- keep a heavy job's environment out of its systemd scope ([#1152](https://github.com/bunnery/bunnery/pull/1152))
- **scripts**
  - give every heavy job a memory limit ([#1149](https://github.com/bunnery/bunnery/pull/1149))

## 4.1.0 (2026-12-10)

<!-- changelog: hand-written; scripts/changelog.ts never replaces it -->

Changes since v4.0.0 ([compare](https://github.com/bunnery/bunnery/compare/v4.0.0...v4.1.0)).

A minor release. Nothing is removed and no API changes incompatibly, so a
4.0.0 app upgrades by moving every `@bunnery/*` package to 4.1.0 at once.
Some responses, log lines and screens do change: read the next section
before you upgrade.

### Changes you can see

- **`Content-Type` charsets follow Express 5** (@bunnery/common, and every
  package that answers through it;
  [#1114](https://github.com/bunnery/bunnery/pull/1114),
  [#1104](https://github.com/bunnery/bunnery/pull/1104),
  [#1095](https://github.com/bunnery/bunnery/pull/1095)).
  - Every problem response the packages send now carries
    `application/problem+json; charset=utf-8`, where it was
    `application/problem+json`. That covers the jobs API, the security
    control API, the throttle's `429`, the UIs and the docs viewer. A client
    or test that compares the whole header must compare the media type
    alone, with its parameters ignored.
  - A string sent after a type was set gets `charset=utf-8`:
    `res.type("application/xml").send("<a/>")` sends
    `application/xml; charset=utf-8`.
  - `type()`, `attachment()`, `format()` and `set("Content-Type", …)` add the
    type's default charset when it names none (`type("txt")` is
    `text/plain; charset=utf-8`), and `set("Content-Type", "html")` expands
    the bare extension. `setHeader()` still writes the value as given.
  - `res.sendStatus()` sends `text/plain; charset=utf-8`, where it sent
    `text/plain` with no charset.
  - An empty `GET` body now has a type, as its `HEAD` already did. `json()`
    and `json(undefined)` send `application/json;charset=utf-8`, and
    `send("")` and `end("")` send `text/plain;charset=utf-8`. `send()`,
    `send(null)` and `end()` still send none.
- **Two new log lines** (@bunnery/common, @bunnery/nest).
  - A route handler that returns a value and never responds still ends in a
    `500` at the request timeout. It now also logs one `warn` per route,
    naming what was returned and pointing at `res.json()`, `res.send()`,
    `res.end()` or `returns()`
    ([#1106](https://github.com/bunnery/bunnery/pull/1106)).
  - `listen()` with no hostname still binds `127.0.0.1`. Inside a container
    (`/.dockerenv`, `/run/.containerenv` or `KUBERNETES_SERVICE_HOST`), it
    now logs once, at `info`, that nothing outside the container can reach
    that address, and how to bind `0.0.0.0`
    ([#1091](https://github.com/bunnery/bunnery/pull/1091)).
- **The typed client checks statuses with several media types**
  (@bunnery/client, [#1130](https://github.com/bunnery/bunnery/pull/1130)).
  Such a status used to go unchecked. Now a route map that gives it a
  `responseMedia` entry checks each body against the schema for the
  `Content-Type` that arrives, and the zod and arktype modules
  `bun-client generate` writes give one. So after you regenerate a client, a
  body that does not match its schema fails validation where it passed
  before.
- **Apps built with `bun build --compile` start**
  ([#1094](https://github.com/bunnery/bunnery/pull/1094)), and @bunnery/nest's
  `@Validate` routes no longer answer `500` in them. `routeModulePath`,
  exported by @bunnery/common, is deprecated: nothing reads it any more, and
  it is `""` in a compiled app run away from any `node_modules`.
- **The browser UIs fade between loading and content** (@bunnery/ui,
  [#1132](https://github.com/bunnery/bunnery/pull/1132)). A loading state
  gives way to its content with a short fade, in every UI. A spinner appears
  only after 150 ms, so a quick load never flashes it, and with reduced
  motion the change is instant. While the security UI's service form loads
  its groups, it now shows a spinner, or an error with Retry, where it said
  "No group yet." ([#1126](https://github.com/bunnery/bunnery/pull/1126)).
- **On Bun 1.4.6, two answers differ because Bun itself changed**
  ([#1087](https://github.com/bunnery/bunnery/pull/1087)). A `HEAD` with a
  null body has no `Content-Length: 0`, as Express 5 on Node sends none. A
  piped stream that fails at its first chunk answers `200` with a failing
  body, where it reset the connection.

### Features

- a bunnery agent skill, installable as an agent plugin ([#1090](https://github.com/bunnery/bunnery/pull/1090))
- **@bunnery/client**
  - typed response headers, an accept option and discriminated unions ([#1124](https://github.com/bunnery/bunnery/pull/1124))
  - check each media type's body under a mixed-media status ([#1130](https://github.com/bunnery/bunnery/pull/1130))
- **@bunnery/common**
  - say when listen() binds 127.0.0.1 inside a container ([#1091](https://github.com/bunnery/bunnery/pull/1091))
  - returns() sends a marked route handler's return value ([#1099](https://github.com/bunnery/bunnery/pull/1099))
  - warn when a handler returns a value and never responds ([#1106](https://github.com/bunnery/bunnery/pull/1106))
  - a returns() handler's return type is its route's 200 in defineRoutes() ([#1107](https://github.com/bunnery/bunnery/pull/1107))
  - reply(status, body) and status tables for returns() handlers ([#1108](https://github.com/bunnery/bunnery/pull/1108))
  - response variants for returned values ([#1122](https://github.com/bunnery/bunnery/pull/1122))
- **scripts**
  - record each package's --aot explain counts; no TS100099 from BunRouter ([#1111](https://github.com/bunnery/bunnery/pull/1111))
- **site**
  - one site-wide menu, a drawer on phones and a sidebar on wide screens ([#1123](https://github.com/bunnery/bunnery/pull/1123))

### Fixes

- accept Bun 1.4.6's HEAD, streaming and gzip changes ([#1087](https://github.com/bunnery/bunnery/pull/1087))
- apps built with bun build --compile start ([#1094](https://github.com/bunnery/bunnery/pull/1094))
- **@bunnery/common**
  - an empty GET body carries a Content-Type, as its HEAD does ([#1095](https://github.com/bunnery/bunnery/pull/1095))
  - res.sendStatus() sends Express's text/plain; charset=utf-8 ([#1104](https://github.com/bunnery/bunnery/pull/1104))
  - set Content-Type charsets as Express 5 does ([#1114](https://github.com/bunnery/bunnery/pull/1114))
- **@bunnery/ui**
  - fade content in and the loading state out, in the kit ([#1132](https://github.com/bunnery/bunnery/pull/1132))
- **examples**
  - compression-options checks that hold on Bun 1.4.6 ([#1092](https://github.com/bunnery/bunnery/pull/1092))
- **site**
  - report a live check with no answer, and send slashless addresses on for good ([#1079](https://github.com/bunnery/bunnery/pull/1079))

### Performance

- **@bunnery/client**
  - fixed request init and context shapes ([#1118](https://github.com/bunnery/bunnery/pull/1118))
- **@bunnery/common**
  - fewer shape changes on the request path; --aot benchmark modes, start-up and memory ([#1100](https://github.com/bunnery/bunnery/pull/1100))
  - keep the request path on fixed shapes under --aot ([#1109](https://github.com/bunnery/bunnery/pull/1109))
  - fixed shapes in BunValidate, logging and multipart setup ([#1117](https://github.com/bunnery/bunnery/pull/1117))
- **@bunnery/jobs**
  - schema builder and meta without delete or open shapes ([#1120](https://github.com/bunnery/bunnery/pull/1120))
- **@bunnery/security**
  - compare literal globs directly instead of running the matcher ([#1115](https://github.com/bunnery/bunnery/pull/1115))
- **@bunnery/ui**
  - read theme colours without merging a palette ([#1119](https://github.com/bunnery/bunnery/pull/1119))

### Docs

- link every package and the README to bunnery.kingsleyweb.net ([#1080](https://github.com/bunnery/bunnery/pull/1080))
- import every README name from an entry that exports it ([#1088](https://github.com/bunnery/bunnery/pull/1088))
- **examples**
  - returned values, their tables and variants, and the typed client over them ([#1125](https://github.com/bunnery/bunnery/pull/1125))
- **plans**
  - opt-in return values for @bunnery/common route handlers ([#1098](https://github.com/bunnery/bunnery/pull/1098))
- **site**
  - a home page for all of bunnery, typed-routes and validation-libraries guides ([#1084](https://github.com/bunnery/bunnery/pull/1084))
  - the home page's speed section, from the --aot benchmark ([#1101](https://github.com/bunnery/bunnery/pull/1101))
  - files for AI assistants, Copy page as Markdown, and AI agents pages ([#1103](https://github.com/bunnery/bunnery/pull/1103))
  - speed up a Bun app compiled ahead of time ([#1112](https://github.com/bunnery/bunnery/pull/1112))
  - record /common/fast-under-aot/ as live; link it from the skill ([#1113](https://github.com/bunnery/bunnery/pull/1113))
  - return a value instead of res.json() ([#1128](https://github.com/bunnery/bunnery/pull/1128))
  - record /common/how-to/return-values/ as live ([#1129](https://github.com/bunnery/bunnery/pull/1129))
  - a status with two media types on the client validation page ([#1131](https://github.com/bunnery/bunnery/pull/1131))

### Other

- measure @bunnery/common, Hono 5 and Elysia 1.4 under bun --aot ([#1089](https://github.com/bunnery/bunnery/pull/1089))
- hold the suites under load; fix two bugs they found ([#1126](https://github.com/bunnery/bunnery/pull/1126))
- **@bunnery/common, @bunnery/client**
  - document returns() tables in OpenAPI and check the generated client against RoutesOf ([#1121](https://github.com/bunnery/bunnery/pull/1121))
- **@bunnery/ui**
  - clear sessionStorage between DOM tests, and give the embed e2e cases a Chrome-sized timeout ([#1078](https://github.com/bunnery/bunnery/pull/1078))
  - step the idle tracker's fake clock timer by timer ([#1116](https://github.com/bunnery/bunnery/pull/1116))
- **scripts**
  - give dtsPlanCitations' tsc-backed negative control a minute ([#1093](https://github.com/bunnery/bunnery/pull/1093))
- **site**
  - record the 255 pages the first deploy put live ([#1080](https://github.com/bunnery/bunnery/pull/1080))
  - serve Naver's and Yandex's ownership files ([#1133](https://github.com/bunnery/bunnery/pull/1133))
  - serve the docs only at their own address, not at workers.dev ([#1080](https://github.com/bunnery/bunnery/pull/1080))
  - record the two pages #1084 put live ([#1085](https://github.com/bunnery/bunnery/pull/1085))
  - published.json after the deploy of e5e7e941 ([#1105](https://github.com/bunnery/bunnery/pull/1105))

## 4.0.0 (2026-12-08)

<!-- changelog: hand-written; scripts/changelog.ts never replaces it -->

**The packages move to the `@bunnery` scope.** 4.0.0 is 3.5.1 under new
names: all ten packages, at one version, with no API change. 3.5.1 was the
last release under `@kingsleyweb`, and the old names are deprecated in favour
of the new ones.

| Until 3.5.1 | From 4.0.0 |
|---|---|
| `@kingsleyweb/bun-common` | `@bunnery/common` |
| `@kingsleyweb/bun-contract` | `@bunnery/contract` |
| `@kingsleyweb/bun-nest` | `@bunnery/nest` |
| `@kingsleyweb/bun-jobs` | `@bunnery/jobs` |
| `@kingsleyweb/bun-ui` | `@bunnery/ui` |
| `@kingsleyweb/bun-cache` | `@bunnery/cache` |
| `@kingsleyweb/bun-client` | `@bunnery/client` |
| `@kingsleyweb/bun-security` | `@bunnery/security` |
| `@kingsleyweb/bun-sql` | `@bunnery/sql` |
| `@kingsleyweb/bun-auth` | `@bunnery/auth` |

Subpaths keep their names: `@kingsleyweb/bun-jobs/api/contract` is
`@bunnery/jobs/api/contract`. The two packages retired in 3.0.0,
`@kingsleyweb/bun-jobs-ui` and `@kingsleyweb/bun-api-docs-ui`, are
deprecated again, pointing at `@bunnery/ui/jobs` and `@bunnery/ui/docs`.

**Moving an app.** Install the new names, remove the old ones, and rewrite
every import and every manifest with one command, run over your source,
`package.json` files and configuration (GNU `sed` shown):

```sh
sed -E -i 's#@kingsleyweb/bun-(common|contract|nest|jobs|ui|cache|client|security|sql|auth)([^a-z0-9-]|$)#@bunnery/\1\2#g' <files>
```

It leaves `@kingsleyweb/bun-jobs-ui` and `@kingsleyweb/bun-api-docs-ui`
alone, which no 3.x app imports.

What else changes, and what does not:

- **No API change.** Every export, option, route, error class and error code
  is the one 3.5.1 has. Names on the wire or in storage stay as they are:
  the `x-bun-*` headers, the `bun-jobs` and `bun-cache` key prefixes, the
  `bun_jobs_`, `bun_cache_` and `bun_security_` tables, the `BUN_*`
  environment variables, Nest injection tokens such as
  `bun-jobs:queue:<name>`, and the `bun-client` command. Data written by
  3.5.1 is read by 4.0.0 as it is.
- **The custom export condition** that points a workspace at the packages'
  TypeScript source is now `@bunnery/source`, in place of
  `@kingsleyweb/source`. Only a project that set it in `customConditions`
  needs to change it.
- **Move every package, and every process, at once.** The `Symbol.for` keys
  named after the scope (for example `@bunnery/client`,
  `@bunnery/nest/ws-emit` and `@bunnery/common.throttle`) are new, so a 3.x
  copy and a 4.0.0 copy in one process no longer recognise each other's
  marks. An app that keeps one `@kingsleyweb/bun-*` package beside the
  `@bunnery/*` ones loads two copies of the shared code. Upgrade hosts,
  container images, remote workers and summoned workers together.
- **Messages and generated text name the new packages.** Errors, warnings
  and log lines that began with the old package name now begin with the new
  one: `bun-security: …` is `@bunnery/security: …`, and the same for
  `bun-jobs`, `bun-ui`, `bun-auth`, `bun-client` and `bun-cache`. A package
  named inside a message changes the same way (`upgrade bun-jobs` is
  `upgrade @bunnery/jobs`). So do a few names and texts that are not
  messages:
  - the default titles and descriptions of the jobs and security management
    APIs' OpenAPI and AsyncAPI documents (`@bunnery/jobs management API`),
    and the descriptions in the security policy's JSON Schema;
  - the name of the built-in local compute provider, `@bunnery/jobs:local`,
    as logs and the management API show it;
  - the `sdk` a remote executor reports in its handshake,
    `@bunnery/jobs/remote`;
  - the better-auth database adapter's display name,
    `@bunnery/sql (<engine>)` (its id stays `bun-sql`).

  Error classes and error codes are unchanged, so code that matches a class
  or a code needs nothing; code that matches the text of a message or of one
  of these names needs the new one.
- **Compute providers** depend on `@bunnery/jobs` (a peer range such as
  `>=4.0.0 <4.1.0`) in place of `@kingsleyweb/bun-jobs`. The
  `bun-jobs-provider-<platform>` package name and the `"bun-jobs"` field of
  a provider's manifest stay.
- **New addresses.** The repository is
  [github.com/bunnery/bunnery](https://github.com/bunnery/bunnery); links to
  the old one redirect. The documentation site's address is
  `https://bunnery.kingsleyweb.net`.

Changes since v3.5.1 ([compare](https://github.com/bunnery/bunnery/compare/v3.5.1...v4.0.0)).

### Other

- move packages/bun-<x> to packages/<x> and examples/bun-<x> to examples/<x> ([#1075](https://github.com/bunnery/bunnery/pull/1075))
- rename the paths to the moved folders ([#1075](https://github.com/bunnery/bunnery/pull/1075))
- rename @kingsleyweb/bun-<x> to @bunnery/<x> ([#1075](https://github.com/bunnery/bunnery/pull/1075))
- rename bun-<x> to @bunnery/<x> in prose ([#1076](https://github.com/bunnery/bunnery/pull/1076))
- rename bun-<x> to @bunnery/<x> in messages ([#1076](https://github.com/bunnery/bunnery/pull/1076))
- the bunnery brand, repository and site address ([#1076](https://github.com/bunnery/bunnery/pull/1076))
- a frozen install passes range edits that keep the locked versions; guard bun.lock's ranges ([#1073](https://github.com/bunnery/bunnery/pull/1073))

## 3.5.1 (2026-12-08)

<!-- changelog: hand-written; scripts/changelog.ts never replaces it -->

A patch release of all ten packages, at one version, so that npm users on
TypeScript 7 can install them again.

- **npm refused to install 3.5.0 beside TypeScript 7**
  ([#1068](https://github.com/kingsloob1/bun-node/issues/1068),
  [#1069](https://github.com/kingsloob1/bun-node/pull/1069)). Nine packages
  declare `typescript` as an optional peer, and its range stopped at
  `^6.0.0`, so npm 11 answered `ERESOLVE` when a project already had
  `typescript` 7.0.2, npm's `latest`. The range is now
  `^5.9.3 || ^6.0.0 || ^7.0.0` in all nine, and the shipped declarations
  are checked against TypeScript 7.0.2 as well as 6. The READMEs that state
  the range say the same.
- **Nothing else changed.** There is no change to any API, behaviour or
  dependency, and `@kingsleyweb/bun-ui`, which declares no `typescript`
  peer, is released at 3.5.1 only to keep the one version. Each README's
  note that the package moves to `@bunnery/<x>` from 4.0.0 stays as it is.

Changes since v3.5.0 ([compare](https://github.com/kingsloob1/bun-node/compare/v3.5.0...v3.5.1)).

### Fixes

- accept TypeScript 7 as the optional typescript peer ([#1069](https://github.com/kingsloob1/bun-node/pull/1069))

### Docs

- **bun-bugs**
  - bun install --frozen-lockfile passes a changed workspace peer range, with a lock guard ([#1070](https://github.com/kingsloob1/bun-node/pull/1070))

## 3.5.0 (2026-12-08)

<!-- changelog: hand-written; scripts/changelog.ts never replaces it -->

A minor release: all ten packages at one version, and the last under the
`@kingsleyweb` scope. It has one breaking change, in bun-jobs, and one change
of default, in bun-cache. Read both before upgrading.

**From 4.0.0 the packages are published as `@bunnery/<x>`** (for example
`@kingsleyweb/bun-jobs` becomes `@bunnery/jobs`), with no API change; 3.5.0
is the last release under `@kingsleyweb`. Each package's README says its new
name.

- **Breaking, bun-jobs: a scheduled time runs once across the processes
  that share a runner** ([#1004](https://github.com/kingsloob1/bun-node/issues/1004),
  [#1060](https://github.com/kingsloob1/bun-node/pull/1060)). Each process
  that starts a `BunRunner` has its own ticker, so a service in three
  replicas used to run every scheduled time three times. The new
  `scheduleScope` option decides where a scheduled time runs:
  - `"cluster"`, now the default in `single` mode: the first process to tick
    claims that time in the driver and runs it; the others skip it with the
    new `"fire-claimed"` reason and never queue it, whatever `queueRuns`
    says. Only scheduled ticks are claimed: `trigger()`, a `triggerNow`
    resume and queued triggers run as before.
  - `"process"`, the default in `parallel` mode: every process runs every
    scheduled time, which is how runners behaved before.

  Set `scheduleScope: "process"` to keep the old behaviour in `single` mode.
  **Upgrade every process that owns a runner together**: a process on an
  older version still runs every scheduled time itself, and only the new
  ones skip the times a peer took. Nothing needs migrating. New names:
  `scheduleScope`, `ScheduleScope` and `SCHEDULE_SCOPES` (from the root and
  `./api/contract`). `scheduleScope` is the fourth setting
  `PUT /runners/:runner/config` can override (after the execution mode, the
  run mode and the max concurrency); for a runner whose owner was last
  started by an older version it answers 409 `RUNNER_NOT_CONFIGURABLE`. The
  jobs UI shows the scope on the runner screen and edits it in Settings.
- **Changed default, bun-cache: networked drivers bound each operation at
  2 seconds** ([#1012](https://github.com/kingsloob1/bun-node/issues/1012),
  [#1041](https://github.com/kingsloob1/bun-node/pull/1041)). A cache with no
  `timeout` now uses its driver's `capabilities.defaultTimeout`: 2,000 ms
  for Redis, Postgres, MySQL, MariaDB, MongoDB, S3 and Azure Blob Storage,
  none for memory, file, SQLite, `redundant()`, Cloudflare KV and D1. The
  sweeper and `clear()` are not bounded by it. An explicit `timeout` still
  wins, and `timeout: 0` turns the default off. Against an unreachable
  Redis, a `getOrSet` now fails in 2–4 s instead of 5–10 s.
- **An idle timeout ("auto logout") for bun-security's control plane**, in
  three packages. It is off until an admin turns it on
  (`PUT /session-policy`: `sessions:write` and a step-up) or the host sets
  `sessions.maxIdle`.
  - **bun-security**: `createSecurityApi({ sessions })` tracks each operator
    session's last real activity; polling, reloads and the live stream never
    extend it. At the end every request of that session answers
    `401 session_expired`, its live connections close within 10 seconds,
    and the host's `sessions.end` signs the person out, once across
    instances and audited. With `onExpire: "lock"` (which needs
    `sessions.factors` and `sessions.verify`) the screen is locked instead,
    and `POST /session/unlock` opens it with a password, a code or both; the
    fifth wrong try signs the person out. The new routes are `GET /session`
    (with `idle.timeoutMs`), `POST /session/activity`, `POST /session/end`,
    `POST /session/unlock` and `/session-policy`. Turn it on once every
    instance runs 3.5.0 with `sessions` set.
  - **bun-auth**: `authSessions(auth)` (`./security`) is `createSecurityApi`'s
    `sessions` for better-auth. It deletes the session and clears its
    cookies, lists the factors an account can unlock with, and checks a
    password or code against the session in process.
  - **bun-ui**: the kit's idle tracker, warning popup and lock screen, wired
    into the security UI. The security UI also has a Sessions screen that
    edits the setting, and an `idleText` option on `securityUi()` and
    `mountSecurityUi()`. The kit's dialogs fade as they open and close (not
    under reduced motion).
- **No connection details in configuration errors**
  ([#1048](https://github.com/kingsloob1/bun-node/issues/1048),
  [#1054](https://github.com/kingsloob1/bun-node/pull/1054)). Three errors
  repeated the value they refused, and it could hold a password or an
  account key. Their messages are reworded, so code matching the old text
  needs the new:
  - **bun-sql**: an unknown engine names only the URL's scheme (or says it
    has none) and lists the schemes it accepts: `Cannot tell which SQL
    engine a "<scheme>:" URL is for. …`. bun-jobs and bun-cache pass their
    URLs through it.
  - **bun-jobs**: an unknown driver type is `Unrecognised driver config type
    "<type>"` (or `… : it has no type`), and the error's context holds the
    type alone, not the driver config.
  - **bun-cache**: the Azure Blob driver names a malformed connection-string
    part by its position, and no longer quotes a bad endpoint.
- **bun-security**: `withSecurity` (`./serve`) takes `routeNotFound`. `true`
  counts every `404` as `route.notFound`; a function decides for each `404`,
  so an app's own "no such record" is not counted. Counted rules on
  not-founds and the `not_found_per_minute` preset now fire on a plain
  `Bun.serve`. Nothing is counted by default. The policy JSON Schema's
  descriptions and the control plane's OpenAPI text now point to README
  sections, and the conformance kits' test names are now "signed bundles",
  "bans", "the audit chain" and "analytics": a test filter on the old names
  needs the new ones. Also fixed:
  - `secureAdmin()` serves an API mounted under the UI, so the two
    packages' default paths (`/security/api` under `/security`) work
    together;
  - `withSecurity` records the request's state, so `requestSecurity(request)`
    answers in the handler;
  - `createSecurity` without `identify` fits every integration;
  - `onBehalfOf` applies to the live stream and WebSocket too, and open live
    connections are re-checked every minute and when a role changes;
  - a `state.mode` of `"shared"` or `"hybrid"` with no store is refused with
    a message that names it.
- **bun-cache**: `getOrSet` and `wrap` take `required: true`, which types
  the answer `V` rather than `V | undefined` and backs it at run time: a
  stored negative marker counts as a miss, and a loader that resolves
  `undefined` rejects with a `TypeError`. New types:
  `GetOrSetRequiredOptions` and `RequiredCacheLoader`. A write with
  `expiresAt` keeps exactly that instant as the entry's `freshUntil` (it
  could land a few milliseconds late). `CacheSchema` is now generic
  (`Schema extends CacheSchema<Schema>`), so an `interface` is a schema as
  well as a type alias; bare `CacheSchema` is unchanged.
- **bun-client**: `bun-client generate --arktype` writes arktype schemas from
  the OpenAPI document beside the route map, and `--arktype-precompile`
  compiles them ahead of time with `@ark/aot`, so a browser bundle carries
  no arktype parser (87 KB against 380 KB, measured). The new `./arktype`
  entry (`schemasFromArktype`) turns them into the client's validation, as
  `./zod` does. `arktype` is a new optional peer, `^2.2.10 || ^3`. Also
  fixed: the bin exits once a command's output is written, so
  `generate --module` of a file that starts a server no longer hangs; and
  generated modules are laid out exactly as `bun fmt` lays them out.
- **bun-contract**: `guard.sync(message)`, on every guard from
  `createReceiver` and `createSender`, is the same check typed without the
  Promise, for schemas that are all synchronous. A schema that answers with
  a Promise makes it throw a `TypeError`. bun-common's `./contract`
  re-exports it.
- **bun-common**: a second answer to one response (a second `send()`,
  `json()`, `redirect()`, `sendFile()`, …) is still ignored, and is now
  logged as one warning per response through the router's logger, naming
  the method and path. A bare `end()` stays silent. Also fixed: a
  `getMultiParts()` call's `limits` (and so an upload interceptor's) merge
  over the app's key by key, where setting one used to drop all the
  others; a `json()` after the response was sent does nothing, as `send()`
  does; a `ws()` route's params are on `req.params` in `onUpgrade`;
  `useStaticAssets()`'s options are optional in both adapters; and a
  request timeout's log line names the method and path.
- **bun-jobs**: `every()`, `repeatEvery()` and `repeat.every` read "every
  monday at 9am" (weekly from that moment) and a set of days with a time,
  "every weekday at 8:30" or "every mon, wed and fri at 7pm", as cron, so
  `tz` holds it across daylight saving. A `BunQueue` with `subscribe: true`,
  or a started `JobsNotifier`, holds the process until `close()` on every
  driver; on memory, file and SQL a program that only listened used to exit
  at once. The README's `logger` default is corrected: the console at
  `info`, not a no-op.
- **bun-nest**: the root re-exports bun-common's `BunRequest`,
  `BunResponse`, `StorageFile`, `DiskStorageFile`, `MemoryStorageFile`,
  `UploadFilterHandler` and `UploadOptions` as types, so a controller types
  them without depending on bun-common directly (`--linker isolated`,
  pnpm). `AuthModule.forRootAsync({ imports, inject, useFactory })` builds
  the better-auth instance from injected providers. The README now says an
  upload interceptor's busboy options apply when the adapter parses
  multipart.
- **bun-auth**: the warning about double counting is logged only when a
  bun-security limit counted the request. bun-security 3.4.0 and older do
  not report that, so with them it is logged as before.
- **bun-ui**: a dashboard's own routes (`docsUi()`, `jobsUi()`,
  `securityUi()`) no longer appear in the document bun-common's
  `generateOpenApi(app)` makes of the host app. The jobs Overview's "Over
  the range" panel refreshes on live job events, about two seconds behind,
  instead of on the minute's poll. `sections: { summoning: false }` leaves
  out the jobs UI's Summoning section; a break-glass session is kept when a
  change needs a step-up; the mount stylesheet scopes its `@starting-style`
  blocks.
- **Every package**: the JSDoc shipped in `dts/` (what an editor shows on
  hover), the READMEs and the runtime messages say what they mean instead
  of citing internal design documents.
- The documentation site's guides grew: sections for bun-common, bun-jobs,
  bun-auth, bun-cache, bun-nest, bun-client, bun-contract, bun-sql and
  bun-ui, recipes, and a bun-security course and reference.

Changes since v3.4.0 ([compare](https://github.com/kingsloob1/bun-node/compare/v3.4.0...v3.5.0)).

### Breaking changes

- **bun-jobs**
  - scheduleScope, one scheduled fire across the processes that own a runner: a runner in the default "single" mode now runs each scheduled time once across every process sharing its driver, where each process used to run it; `scheduleScope: "process"` keeps the old behaviour ([#1060](https://github.com/kingsloob1/bun-node/pull/1060))

### Features

- **bun-auth**
  - authSessions, the idle timeout's hooks for better-auth ([#989](https://github.com/kingsloob1/bun-node/pull/989))
- **bun-cache**
  - getOrSet and wrap answer V with required: true ([#1036](https://github.com/kingsloob1/bun-node/pull/1036))
  - a 2 s default operation timeout for networked drivers ([#1041](https://github.com/kingsloob1/bun-node/pull/1041))
- **bun-client**
  - generate arktype schemas (--arktype, --arktype-precompile) and the ./arktype entry ([#1057](https://github.com/kingsloob1/bun-node/pull/1057))
- **bun-common,bun-nest**
  - warn once when a second answer is ignored ([#1022](https://github.com/kingsloob1/bun-node/pull/1022))
- **bun-jobs**
  - every() reads a weekday with a time, and a set of days as cron ([#1045](https://github.com/kingsloob1/bun-node/pull/1045))
- **bun-nest**
  - AuthModule.forRootAsync builds the instance from injected providers ([#983](https://github.com/kingsloob1/bun-node/pull/983))
  - re-export bun-common's request, response and upload types from the root ([#1037](https://github.com/kingsloob1/bun-node/pull/1037))
- **bun-security**
  - idle timeout that signs out inactive operators ([#985](https://github.com/kingsloob1/bun-node/pull/985))
  - lock an idle operator's screen and unlock it with the host's check ([#987](https://github.com/kingsloob1/bun-node/pull/987))
  - withSecurity's routeNotFound option counts a plain Bun.serve's not-founds ([#1031](https://github.com/kingsloob1/bun-node/pull/1031))
  - GET /session says how long the idle timeout is (idle.timeoutMs) ([#1033](https://github.com/kingsloob1/bun-node/pull/1033))
- **bun-ui**
  - let a host leave out the jobs UI's Summoning section ([#981](https://github.com/kingsloob1/bun-node/pull/981))
  - label the idle timeout approval and regenerate the security client ([#985](https://github.com/kingsloob1/bun-node/pull/985))
  - regenerate the security client for POST /session/unlock ([#987](https://github.com/kingsloob1/bun-node/pull/987))
  - the kit's idle tracker, popup and lock screen ([#992](https://github.com/kingsloob1/bun-node/pull/992))
  - the kit Dialog fades out as it closes; DialogPresence ([#1032](https://github.com/kingsloob1/bun-node/pull/1032))
  - the security UI's idle timeout, the Sessions screen and idleText ([#1032](https://github.com/kingsloob1/bun-node/pull/1032))
  - show and edit a runner's scheduleScope in the jobs UI ([#1060](https://github.com/kingsloob1/bun-node/pull/1060))
- **playground**
  - the security demo's idle timeout, two minutes and locking ([#1033](https://github.com/kingsloob1/bun-node/pull/1033))

### Fixes

- **bun-auth**
  - warn of double counting only when a bun-security limit counted the request ([#983](https://github.com/kingsloob1/bun-node/pull/983))
- **bun-cache**
  - keep Azure connection-string values out of error messages ([#1054](https://github.com/kingsloob1/bun-node/pull/1054))
- **bun-cache,bun-security**
  - expiresAt is freshUntil exactly, an interface is a cache schema, no plan references in errors ([#1024](https://github.com/kingsloob1/bun-node/pull/1024))
- **bun-client**
  - lay out generated modules as bun fmt does ([#981](https://github.com/kingsloob1/bun-node/pull/981))
  - end the bin's process once a command is done and its output flushed ([#1050](https://github.com/kingsloob1/bun-node/pull/1050))
- **bun-common**
  - a getMultiParts() call's limits merge over the app's key by key ([#1035](https://github.com/kingsloob1/bun-node/pull/1035))
- **bun-common,bun-nest**
  - one answer per json(), route params in onUpgrade, optional useStaticAssets options, timeout log names the request ([#1006](https://github.com/kingsloob1/bun-node/pull/1006))
- **bun-contract**
  - guard.sync, a guard call typed without the Promise for synchronous schemas ([#1049](https://github.com/kingsloob1/bun-node/pull/1049))
- **bun-jobs**
  - hold the process while listening, on every driver; correct the logger default in the README ([#1007](https://github.com/kingsloob1/bun-node/pull/1007))
  - keep the driver config out of an unrecognised-type error ([#1054](https://github.com/kingsloob1/bun-node/pull/1054))
- **bun-security**
  - createSecurity without identify fits every integration ([#982](https://github.com/kingsloob1/bun-node/pull/982))
  - apply onBehalfOf to live connections and re-check who is on them ([#984](https://github.com/kingsloob1/bun-node/pull/984))
  - withSecurity records the request's state for requestSecurity() ([#990](https://github.com/kingsloob1/bun-node/pull/990))
  - name the policy's shared state when no store is given; mend the README's store table and drop its plan citations ([#1025](https://github.com/kingsloob1/bun-node/pull/1025))
  - secureAdmin() serves an API mounted under the UI ([#1029](https://github.com/kingsloob1/bun-node/pull/1029))
  - user-facing text cites README sections, not plan files ([#1046](https://github.com/kingsloob1/bun-node/pull/1046))
- **bun-sql**
  - name only the scheme when a URL's engine is unknown ([#1054](https://github.com/kingsloob1/bun-node/pull/1054))
- **bun-ui**
  - keep a break-glass session when a change needs a step-up ([#984](https://github.com/kingsloob1/bun-node/pull/984))
  - scope @starting-style blocks in the mount stylesheet ([#1032](https://github.com/kingsloob1/bun-node/pull/1032))
  - no plan reference in the security UI; regenerate the route map and schema fixture ([#1046](https://github.com/kingsloob1/bun-node/pull/1046))
  - refresh the Overview's Over the range panel on live job events ([#1061](https://github.com/kingsloob1/bun-node/pull/1061))
  - keep a UI's own routes out of the host app's generated OpenAPI document ([#1064](https://github.com/kingsloob1/bun-node/pull/1064))

### Docs

- the idle timeout in the bun-security, bun-auth and bun-ui READMEs and the security guide ([#1033](https://github.com/kingsloob1/bun-node/pull/1033))
- file issues on peer dependencies upstream, and on bun-node's own packages ([#1038](https://github.com/kingsloob1/bun-node/pull/1038))
- fix two README Markdown slips the reference pages exposed ([#1040](https://github.com/kingsloob1/bun-node/pull/1040))
- drop plan citations from the package READMEs, with a guard ([#1046](https://github.com/kingsloob1/bun-node/pull/1046))
- no internal plan references in public documentation, and the rules kept in memory ([#1051](https://github.com/kingsloob1/bun-node/pull/1051))
- scheduleScope in the runner guide, the mistakes page and the examples ([#1060](https://github.com/kingsloob1/bun-node/pull/1060))
- **bun-auth**
  - link the upstream issue behind test:seeded's in-order run ([#1039](https://github.com/kingsloob1/bun-node/pull/1039))
- **bun-client**
  - JSDoc says what it means instead of citing plans ([#1065](https://github.com/kingsloob1/bun-node/pull/1065))
- **bun-client, bun-contract**
  - fix a heading level and a Contents anchor ([#1055](https://github.com/kingsloob1/bun-node/pull/1055))
- **bun-common,bun-nest,examples**
  - multipart limits merge key by key ([#1035](https://github.com/kingsloob1/bun-node/pull/1035))
- **bun-nest**
  - an interceptor's busboy options apply when the adapter parses multipart ([#1023](https://github.com/kingsloob1/bun-node/pull/1023))
- **bun-nest,examples,site**
  - import BunRequest and the upload types from bun-nest ([#1037](https://github.com/kingsloob1/bun-node/pull/1037))
- **bun-security**
  - generic wording in comments and guides ([#982](https://github.com/kingsloob1/bun-node/pull/982))
- **bun-ui**
  - idle timeout, Sessions and idleText in the security guide and README ([#1032](https://github.com/kingsloob1/bun-node/pull/1032))
  - JSDoc says what it means instead of citing plans ([#1065](https://github.com/kingsloob1/bun-node/pull/1065))
- **examples**
  - the idle timeout in bun-security/20-control, bun-auth/04-security and bun-ui/security ([#1033](https://github.com/kingsloob1/bun-node/pull/1033))
- **packages**
  - say what the plan references in shipped JSDoc meant ([#1058](https://github.com/kingsloob1/bun-node/pull/1058))
- **plans**
  - bun-security idle timeout ([#979](https://github.com/kingsloob1/bun-node/pull/979))
  - the documentation site ([#980](https://github.com/kingsloob1/bun-node/pull/980))
  - the plan to rename the product to bunnery ([#1030](https://github.com/kingsloob1/bun-node/pull/1030))

### Other

- guard every package's declarations and runtime strings against plan citations ([#1058](https://github.com/kingsloob1/bun-node/pull/1058))
- **bun-client**
  - hold the GET while the hooks tests read pending and the Suspense fallback ([#1063](https://github.com/kingsloob1/bun-node/pull/1063))
- **bun-jobs**
  - sweep the Docker test's scratch left by a stopped run ([#1056](https://github.com/kingsloob1/bun-node/pull/1056))
- **bun-nest**
  - an interceptor's limits keep the adapter's multipart limits ([#1035](https://github.com/kingsloob1/bun-node/pull/1035))
- **bun-ui**
  - move the kit dialog's focusable query into its own module ([#992](https://github.com/kingsloob1/bun-node/pull/992))
  - the idle guard's DOM tests, Chrome checks and fixture page ([#992](https://github.com/kingsloob1/bun-node/pull/992))
- **deps**
  - raise arktype's catalog range to ^2.2.10 ([#1057](https://github.com/kingsloob1/bun-node/pull/1057))

## 3.4.0 (2026-12-03)

<!-- changelog: hand-written; scripts/changelog.ts never replaces it -->

A minor release, and the first publish of **`@kingsleyweb/bun-auth`**: all
ten packages at one version.

- **bun-auth** puts [better-auth](https://www.better-auth.com) on bun-node,
  with the app's own `betterAuth()` instance as a required peer
  (`better-auth` and `@better-auth/core` `>=1.7.8 <2`). `mountAuth` hands
  each request to it on bun-common with the body as received and the client
  address bun-common resolved, and `withAuth` (`./serve`) does the same on a
  plain `Bun.serve`. The session, typed from the instance, goes on the
  request; `requireSession` answers `401`/`403` as problem+json; and
  warnings name the settings that hide errors or trust a forgeable address.
  Its entries:
  - `./sql`, better-auth's database adapter on bun-sql, with a schema sync;
  - `./password`, better-auth's password hashing on `Bun.password`, which
    still verifies the scrypt hashes better-auth made and can move a user
    to the new hash on sign-in;
  - `./authorize`, the `authorize` callbacks of bun-jobs' management API,
    bun-ui's UIs and bun-security's control plane, decided by role and
    organisation membership;
  - `./client`, a typed, browser-safe client for the app's better-auth
    routes on bun-client, from a route map generated from the app's own
    instance;
  - `./security`, bun-security's control plane on better-auth:
    `authOperator` (the session's user, and the admin behind an
    impersonation as `realActor`), `sessionStepUp` (a fresh session; not an
    impersonation unless `allowImpersonation`; with the `sessionFactors()`
    plugin, the factors that made it), `stepUpHandler` (the routes a
    step-up page calls), sign-in protection profiles and better-auth's rate
    limiter on bun-cache.

  bun-nest's `./auth` brings it to Nest: a module, a guard and decorators.
- **bun-security**: under two-person approvals the second operator must be
  a second person: `realActor` names who acts on an operator's behalf (an
  admin impersonating them), and `onBehalfOf` can refuse or limit it. Two
  things to know when upgrading:
  - a SQLite or Postgres audit table from before 3.4.0 gets a `real_actor`
    column, its index and a batched fill the first time it is opened;
  - under two-person approvals, `POST /role-bindings` now opens an approval
    (`202`) instead of binding at once. A break-glass session still binds at
    once.
- **bun-ui** has a new frame and the security UI is redesigned on it: a
  fluid gutter, a 12-column grid, a nav rail and drawer, `layout.density`,
  page headers, toolbars, detail layouts, column priorities and cards on
  narrow screens. The jobs UI and the docs viewer use the same parts. The
  security UI shows who is really acting, has its own step-up page
  (`securityUi({ stepUp: { endpoint } })`, with `securityStepUpUrl(basePath)`
  for its URL before the UI exists), and a live stream that reconnects after
  a `429`, a `5xx` or a lost connection and loses nothing when its topics
  change. Both UIs give their live connection back when the page goes into
  the browser's back/forward cache, and resume it when the page returns.
- **bun-ui now depends on bun-contract**, and **`ConfigError` lives in
  `@kingsleyweb/bun-contract`** (its root and `lib/errors`). bun-common
  re-exports the same class, so `instanceof ConfigError` holds whichever
  package it is imported from.
- bun-sql: quoted identifiers and unique indexes in table definitions.
- bun-common: `req.webRequest()`, the request with its body as received;
  the self-hosted docs viewer's `layout.density` needs bun-ui 3.4.0.
- Fixes in bun-nest (Nest 11.2.10+ and 12.5+ behaviours: a returned
  `Error`'s properties, a `SyntaxError` without status 400, upload options a
  route passes as nil), bun-client (recursive JSON types in a generated
  map), bun-sql (a stale index on a table with none left, SQLite for a bare
  file path), bun-security (body errors answered as 4xx problems) and bun-ui
  (a re-bundled mount module, analytics charts drawing every bucket).

Changes since v3.3.0 ([compare](https://github.com/kingsloob1/bun-node/compare/v3.3.0...v3.4.0)).

### Features

- **bun-auth**
  - the package, mountAuth and the session ([#891](https://github.com/kingsloob1/bun-node/pull/891))
  - ./sql, better-auth's database on bun-sql ([#893](https://github.com/kingsloob1/bun-node/pull/893))
  - ./password, better-auth's hashing on Bun.password ([#899](https://github.com/kingsloob1/bun-node/pull/899))
  - ./authorize, the jobs API, the UIs and the security API by role and organisation ([#909](https://github.com/kingsloob1/bun-node/pull/909))
  - ./client, a typed better-auth client on bun-client ([#913](https://github.com/kingsloob1/bun-node/pull/913))
  - ./security, better-auth on bun-security and bun-cache ([#927](https://github.com/kingsloob1/bun-node/pull/927))
  - step-up factors (sessionFactors plugin, sessionStepUp factors) ([#935](https://github.com/kingsloob1/bun-node/pull/935))
  - authOperator names the impersonating admin (realActor) ([#940](https://github.com/kingsloob1/bun-node/pull/940))
  - stepUpHandler, the step-up page's server half, and a string challenge for sessionStepUp ([#962](https://github.com/kingsloob1/bun-node/pull/962), for [#937](https://github.com/kingsloob1/bun-node/issues/937))
- **bun-common**
  - req.webRequest(), the request with its body as received ([#887](https://github.com/kingsloob1/bun-node/pull/887))
- **bun-nest**
  - let upload interceptors pass non-multipart requests through ([#903](https://github.com/kingsloob1/bun-node/pull/903))
  - ./auth, better-auth through bun-auth in Nest ([#918](https://github.com/kingsloob1/bun-node/pull/918))
- **bun-security**
  - a second operator is a second person (realActor, onBehalfOf) ([#938](https://github.com/kingsloob1/bun-node/pull/938))
- **bun-sql**
  - quoted identifiers through createSchema and the sync, and unique indexes ([#900](https://github.com/kingsloob1/bun-node/pull/900))
- **bun-ui**
  - jobsSectionsFor, the jobs UI's served-sections rule for a host menu ([#901](https://github.com/kingsloob1/bun-node/pull/901))
  - the security UI shows who is really acting (realActor) ([#943](https://github.com/kingsloob1/bun-node/pull/943))
  - step-up notice: say what is happening, reopen a blocked or closed window ([#944](https://github.com/kingsloob1/bun-node/pull/944))
  - kit frame: fluid gutter, 12-column grid, nav rail and drawer, layout.density ([#946](https://github.com/kingsloob1/bun-node/pull/946))
  - kit page components, table priorities and cards, touch and phone text ([#947](https://github.com/kingsloob1/bun-node/pull/947))
  - security analytics on the kit grid: page header, segmented range, figure strip, feed ([#948](https://github.com/kingsloob1/bun-node/pull/948))
  - security list screens on the kit's page header, toolbar and empty state ([#949](https://github.com/kingsloob1/bun-node/pull/949))
  - security detail pages on the kit's DetailLayout ([#950](https://github.com/kingsloob1/bun-node/pull/950))
  - policy editor sections and forms on the kit's form grid and action bar ([#951](https://github.com/kingsloob1/bun-node/pull/951))
  - stacked bar charts with axes, bar sparklines, and the alert forms' action bar ([#952](https://github.com/kingsloob1/bun-node/pull/952))
  - the jobs UI on the kit's page header, toolbar, detail layout and column priorities ([#953](https://github.com/kingsloob1/bun-node/pull/953))
  - the docs viewer on the kit's page header, and the jobs and workers tables fit at 1440 px ([#954](https://github.com/kingsloob1/bun-node/pull/954))
  - the security UI's own step-up page, securityUi({ stepUp: { endpoint } }) ([#964](https://github.com/kingsloob1/bun-node/pull/964), for [#937](https://github.com/kingsloob1/bun-node/issues/937))
  - securityStepUpUrl(basePath), the step-up page's URL before the UI exists; ConfigError moves to bun-contract (bun-common re-exports the same class) and bun-ui depends on bun-contract ([#968](https://github.com/kingsloob1/bun-node/pull/968), closes [#966](https://github.com/kingsloob1/bun-node/issues/966))
- **examples**
  - examples/bun-auth: withAuth, mountAuth, ./authorize, ./sql and ./password ([#914](https://github.com/kingsloob1/bun-node/pull/914))
  - examples/bun-auth 07-client, the typed client from a generated map ([#916](https://github.com/kingsloob1/bun-node/pull/916))
  - examples/bun-auth 03-nest: AuthModule, AuthGuard and the decorators on a Nest app ([#921](https://github.com/kingsloob1/bun-node/pull/921))
  - examples/bun-auth 04-security: ./security on bun-security and bun-cache ([#928](https://github.com/kingsloob1/bun-node/pull/928))
- **playground**
  - sign in with better-auth, closed by default; the jobs UI and API by role ([#914](https://github.com/kingsloob1/bun-node/pull/914))
  - sign in with a password and a code, and step up in a popup ([#939](https://github.com/kingsloob1/bun-node/pull/939))
  - the security demo's step-up on bun-auth's stepUpHandler and the UI's own page ([#965](https://github.com/kingsloob1/bun-node/pull/965), closes [#937](https://github.com/kingsloob1/bun-node/issues/937))
- **scripts**
  - consumer-check's per-entry consumerLib ([#918](https://github.com/kingsloob1/bun-node/pull/918))
  - better-auth-matrix.ts, bun-auth against the better-auth floor and beta ([#922](https://github.com/kingsloob1/bun-node/pull/922))

### Fixes

- **bun-auth**
  - drop the ./sql workarounds bun-sql #897 and #898 made redundant ([#904](https://github.com/kingsloob1/bun-node/pull/904))
  - require better-auth 1.7.8, the first release with every API it uses and declarations that check clean, and import openAPI from better-auth/plugins ([#912](https://github.com/kingsloob1/bun-node/pull/912), [#920](https://github.com/kingsloob1/bun-node/pull/920))
  - sessionStepUp refuses impersonation sessions unless allowImpersonation ([#930](https://github.com/kingsloob1/bun-node/pull/930))
- **bun-client**
  - emit an index signature for a map whose values name a component, so recursive JSON types compile ([#910](https://github.com/kingsloob1/bun-node/pull/910))
- **bun-nest**
  - hide a returned Error's properties wherever the installed Nest does (11.2.10+) ([#896](https://github.com/kingsloob1/bun-node/pull/896))
  - answer a SyntaxError without status 400 with 500 from Nest 12.5, like platform-express ([#906](https://github.com/kingsloob1/bun-node/pull/906))
  - keep the module's upload options where a route passes nil, like platform-express 11.2.10+ and 12.5+ ([#908](https://github.com/kingsloob1/bun-node/pull/908))
- **bun-security**
  - answer the host's body errors as 413/400/415 problems, not 500 ([#890](https://github.com/kingsloob1/bun-node/pull/890))
  - a role binding under two-person approvals needs a second operator ([#934](https://github.com/kingsloob1/bun-node/pull/934))
- **bun-sql**
  - sync drops a stale ix_ index on a table with no index left in its definition ([#898](https://github.com/kingsloob1/bun-node/pull/898))
- **bun-sql,bun-jobs**
  - open a SQLite client for a bare file path instead of Postgres ([#897](https://github.com/kingsloob1/bun-node/pull/897))
- **bun-ui**
  - build the mount module without Bun's chunk-preload runtime, so a re-bundling host requests no missing chunks ([#892](https://github.com/kingsloob1/bun-node/pull/892))
  - security analytics time charts draw every bucket of the range ([#936](https://github.com/kingsloob1/bun-node/pull/936))
  - kit and security layout fixes: titles, detail facts, tab strips, tokens ([#942](https://github.com/kingsloob1/bun-node/pull/942))
  - the embed teardown test counts only its own live streams ([#957](https://github.com/kingsloob1/bun-node/pull/957))
  - the security live stream reconnects after a 429, a 5xx or a lost connection, and gives its connection back when the page is hidden ([#958](https://github.com/kingsloob1/bun-node/pull/958), closes [#955](https://github.com/kingsloob1/bun-node/issues/955), [#956](https://github.com/kingsloob1/bun-node/issues/956))
  - the jobs UI gives its live socket back when the page is hidden, and resumes it when the page comes back ([#961](https://github.com/kingsloob1/bun-node/pull/961), closes [#959](https://github.com/kingsloob1/bun-node/issues/959))
  - the security UI's live stream resumes across a change of topics ([#967](https://github.com/kingsloob1/bun-node/pull/967), closes [#963](https://github.com/kingsloob1/bun-node/issues/963))
- **scripts**
  - setup-databases --recreate rebuilds a container behind its spec, keeping its data ([#884](https://github.com/kingsloob1/bun-node/pull/884))
  - changelog.ts links the merging PR, not a closed issue's number ([#925](https://github.com/kingsloob1/bun-node/pull/925))

### Docs

- **bun-auth**
  - ./client's manifest: an error status is { ok: false }; only an undeclared one throws, and only with the manifest ([#917](https://github.com/kingsloob1/bun-node/pull/917))
- **examples**
  - bun-auth impersonation under two-person approval ([#941](https://github.com/kingsloob1/bun-node/pull/941))
- **plans**
  - bun-auth, a bun-node wrapper around better-auth ([#879](https://github.com/kingsloob1/bun-node/pull/879))
  - bun-auth two-person approval under impersonation, decided ([#931](https://github.com/kingsloob1/bun-node/pull/931))

### Other

- add @kingsleyweb/bun-auth to the workspaces ([#891](https://github.com/kingsloob1/bun-node/pull/891))
- lock bun-auth and better-auth for bun-nest's ./auth ([#918](https://github.com/kingsloob1/bun-node/pull/918))
- **bun-auth**
  - lock bun-jobs and bun-ui for ./authorize ([#909](https://github.com/kingsloob1/bun-node/pull/909))
  - lock bun-client for ./client ([#913](https://github.com/kingsloob1/bun-node/pull/913))
  - lock the better-auth peers at >=1.7.8 ([#912](https://github.com/kingsloob1/bun-node/pull/912), [#920](https://github.com/kingsloob1/bun-node/pull/920))
  - give the argon2id password tests a 30 s timeout ([#923](https://github.com/kingsloob1/bun-node/pull/923))
  - lock bun-cache as an optional peer ([#927](https://github.com/kingsloob1/bun-node/pull/927))
  - lock @better-auth/passkey devDependency ([#935](https://github.com/kingsloob1/bun-node/pull/935))
  - a test:seeded order check that runs the conformance kit in file order ([#960](https://github.com/kingsloob1/bun-node/pull/960), closes [#926](https://github.com/kingsloob1/bun-node/issues/926))
- **bun-jobs**
  - date phrases name next year, so the tests pass on any day ([#970](https://github.com/kingsloob1/bun-node/pull/970), closes [#969](https://github.com/kingsloob1/bun-node/issues/969))
- **bun-nest**
  - type the replyCompat adapter cast so the suite checks on Nest 12.6+ ([#907](https://github.com/kingsloob1/bun-node/pull/907))
- **bun-ui**
  - responsive guard for the security UI at nine widths ([#945](https://github.com/kingsloob1/bun-node/pull/945))

## 3.3.0 (2026-11-19)

<!-- changelog: hand-written; scripts/changelog.ts never replaces it -->

A minor release, and the first publish of two packages:
**`@kingsleyweb/bun-security`** and **`@kingsleyweb/bun-sql`**.

- bun-security brings a request-defence engine for Bun services (lists, bans,
  limits, counted rules, sign-in protection, challenges, IP intelligence,
  verified crawlers, API keys, shared state across processes, dry run and
  `explain()`), a control plane (`createSecurityApi`: services and groups,
  signed policy bundles, approvals, an audit log, agents, analytics and
  alerts) and its management UI in bun-ui (`@kingsleyweb/bun-ui/security`).
  bun-common and bun-nest gain the hooks and the `./security` integration it
  runs on.
- Any bun-ui UI can now be mounted inside a host page, with the `shell` and
  `sections` options and a mount stylesheet; every input has a placeholder.
- bun-sql is the SQL layer bun-jobs and bun-cache now share: bun-jobs' SQL
  driver and bun-cache's SQL drivers run on it with no change to their APIs,
  and bun-cache's `syncSchema()` is now a real schema sync (a schema the
  driver created still answers `[]`).
- Fixes in bun-cache (the file driver's bus, `getOrSet` with a lock, and a
  MongoDB change-stream subscriber receiving a message from before it
  subscribed), bun-jobs (the queue summon probe) and bun-security.

Changes since v3.2.0 ([compare](https://github.com/kingsloob1/bun-node/compare/v3.2.0...v3.3.0)).

### Features

- **bun-cache**
  - distinct counts, pfAdd and pfCount ([#799](https://github.com/kingsloob1/bun-node/pull/799))
  - cacheBusOf, the bus a cache uses, for libraries built on it ([#804](https://github.com/kingsloob1/bun-node/pull/804))
- **bun-cache, bun-security**
  - field encryption and sealed store fields ([#830](https://github.com/kingsloob1/bun-node/pull/830))
- **bun-common**
  - before-read and before-write hooks on the adapter ([#794](https://github.com/kingsloob1/bun-node/pull/794))
  - req.clientAddress, a security view of the client beside req.ip ([#787](https://github.com/kingsloob1/bun-node/pull/787))
  - count and peek a throttle by key, without a request ([#791](https://github.com/kingsloob1/bun-node/pull/791))
  - the signed envelope, moved from bun-jobs ([#814](https://github.com/kingsloob1/bun-node/pull/814))
  - report memoryThrottleStore evictions ([#819](https://github.com/kingsloob1/bun-node/pull/819))
- **bun-common, bun-nest**
  - key the throttles on req.clientAddress ([#792](https://github.com/kingsloob1/bun-node/pull/792))
- **bun-nest**
  - request defence, ./security ([#802](https://github.com/kingsloob1/bun-node/pull/802))
  - before-write hooks can change or replace a response ([#801](https://github.com/kingsloob1/bun-node/pull/801))
  - route-stage challenges answer with the challenge (bun-security) ([#813](https://github.com/kingsloob1/bun-node/pull/813))
- **bun-security**
  - the package and its core ([#789](https://github.com/kingsloob1/bun-node/pull/789))
  - limits, counted rules and concurrency ([#793](https://github.com/kingsloob1/bun-node/pull/793))
  - bans, request shape and deception ([#796](https://github.com/kingsloob1/bun-node/pull/796))
  - the bun-common integration, ./http ([#797](https://github.com/kingsloob1/bun-node/pull/797))
  - request rules and the managed probe set ([#805](https://github.com/kingsloob1/bun-node/pull/805))
  - shared state across processes ([#808](https://github.com/kingsloob1/bun-node/pull/808))
  - challenges ([#810](https://github.com/kingsloob1/bun-node/pull/810))
  - sensitive endpoints and the default presets ([#811](https://github.com/kingsloob1/bun-node/pull/811))
  - IP intelligence ([#812](https://github.com/kingsloob1/bun-node/pull/812))
  - verified crawlers ([#815](https://github.com/kingsloob1/bun-node/pull/815))
  - API keys ([#817](https://github.com/kingsloob1/bun-node/pull/817))
  - the security store ([#818](https://github.com/kingsloob1/bun-node/pull/818))
  - attack simulators ([#820](https://github.com/kingsloob1/bun-node/pull/820))
  - global sign-in failure-rate rule ([#824](https://github.com/kingsloob1/bun-node/pull/824))
  - count the default throttle store's evictions ([#827](https://github.com/kingsloob1/bun-node/pull/827))
  - the management API ([#828](https://github.com/kingsloob1/bun-node/pull/828))
  - the Postgres store ([#829](https://github.com/kingsloob1/bun-node/pull/829))
  - the audit log and break-glass ([#832](https://github.com/kingsloob1/bun-node/pull/832))
  - a longer store deadline for distinct counts, and visible fallbacks ([#834](https://github.com/kingsloob1/bun-node/pull/834))
  - events and analytics ([#837](https://github.com/kingsloob1/bun-node/pull/837))
  - the agent ([#841](https://github.com/kingsloob1/bun-node/pull/841))
  - key user ids like API key ids ([#842](https://github.com/kingsloob1/bun-node/pull/842))
  - live updates and the analytics reads ([#844](https://github.com/kingsloob1/bun-node/pull/844))
  - alerts ([#850](https://github.com/kingsloob1/bun-node/pull/850))
  - test a request, and a draft's impact ([#852](https://github.com/kingsloob1/bun-node/pull/852))
  - the analytics data the security UI's analytics page needs ([#854](https://github.com/kingsloob1/bun-node/pull/854))
  - agents report automatic bans to the control plane ([#857](https://github.com/kingsloob1/bun-node/pull/857))
  - the policy screens' data ([#858](https://github.com/kingsloob1/bun-node/pull/858))
  - a draft's effect per service, spoofed crawlers per claimant ([#862](https://github.com/kingsloob1/bun-node/pull/862))
- **bun-sql**
  - the shared SQL module ([#816](https://github.com/kingsloob1/bun-node/pull/816))
- **bun-ui**
  - a layout option to place every UI's content on wide screens ([#785](https://github.com/kingsloob1/bun-node/pull/785))
  - the security analytics page ([#856](https://github.com/kingsloob1/bun-node/pull/856))
  - the policy screens ([#860](https://github.com/kingsloob1/bun-node/pull/860))
  - rules, audit, approvals, agents and alerts ([#861](https://github.com/kingsloob1/bun-node/pull/861))
  - the security UI's end-to-end and accessibility pass ([#864](https://github.com/kingsloob1/bun-node/pull/864))
  - the shell option, the sections and the mount contract ([#865](https://github.com/kingsloob1/bun-node/pull/865))
  - a placeholder on every input ([#866](https://github.com/kingsloob1/bun-node/pull/866))
  - the mount stylesheet ([#867](https://github.com/kingsloob1/bun-node/pull/867))
  - mount a UI in a host page ([#870](https://github.com/kingsloob1/bun-node/pull/870))
- **bun-ui, bun-security**
  - the security UI's entry and shell ([#851](https://github.com/kingsloob1/bun-node/pull/851))
  - bans, lists and events ([#855](https://github.com/kingsloob1/bun-node/pull/855))
- **playground**
  - the security demo ([#863](https://github.com/kingsloob1/bun-node/pull/863))

### Fixes

- **bun-cache**
  - the file driver's bus delivers each message once ([#833](https://github.com/kingsloob1/bun-node/pull/833))
  - getOrSet with a lock loads once when the value lands first ([#835](https://github.com/kingsloob1/bun-node/pull/835))
  - a change-stream subscriber no longer receives a message from before it subscribed ([#873](https://github.com/kingsloob1/bun-node/pull/873))
- **bun-jobs**
  - answer the queue summon probe with a state, not a 409 ([#786](https://github.com/kingsloob1/bun-node/pull/786))
- **bun-security**
  - refuse a /0 range with a clear message ([#822](https://github.com/kingsloob1/bun-node/pull/822))
  - key an API-key list entry's default id ([#836](https://github.com/kingsloob1/bun-node/pull/836))
  - concurrent instances land every change, and stale bundles are repaired (#846, #847) ([#849](https://github.com/kingsloob1/bun-node/pull/849))

### Docs

- **bun-ui**
  - the plan for embedding a UI in a host app ([#863](https://github.com/kingsloob1/bun-node/pull/863))
  - the security UI's section, beside the jobs UI's and the docs viewer's ([#875](https://github.com/kingsloob1/bun-node/pull/875))
- **examples**
  - bun-security examples ([#823](https://github.com/kingsloob1/bun-node/pull/823))
  - bun-security's fleet, one host, Postgres store, sealing and login under attack ([#876](https://github.com/kingsloob1/bun-node/pull/876))
  - bun-security's control plane (bundles, approvals, audit, analytics, alerts) and the security UI beside its API ([#877](https://github.com/kingsloob1/bun-node/pull/877))

### Other

- **bun-cache**
  - prove seal randomness without racing the 5 s limit ([#800](https://github.com/kingsloob1/bun-node/pull/800))
  - its SQL layer on bun-sql, with a real schema sync ([#872](https://github.com/kingsloob1/bun-node/pull/872))
- **bun-jobs**
  - its SQL layer on bun-sql ([#868](https://github.com/kingsloob1/bun-node/pull/868))
  - re-record the queue bench baseline on Bun 1.4.5-canary ([#869](https://github.com/kingsloob1/bun-node/pull/869))
- **bun-security**
  - prove the request rules' polynomial-time control by growth, not by the budget ([#809](https://github.com/kingsloob1/bun-node/pull/809))
  - make two tests load-proof ([#825](https://github.com/kingsloob1/bun-node/pull/825))
  - give the multiprocess API-key tests a load-proof store deadline ([#831](https://github.com/kingsloob1/bun-node/pull/831))
  - the topology harness ([#848](https://github.com/kingsloob1/bun-node/pull/848))
  - ajv dev dependency for the policy schema drift tests ([#858](https://github.com/kingsloob1/bun-node/pull/858))
- **bun-ui**
  - a UI mounted in a host shell, in Chrome; the playground's embed page ([#874](https://github.com/kingsloob1/bun-node/pull/874))
- **examples**
  - make the jobs UI's log-polling example load-proof ([#853](https://github.com/kingsloob1/bun-node/pull/853))

## 3.2.0 (2026-11-13)

<!-- changelog: hand-written; scripts/changelog.ts never replaces it -->

A minor release: custom colour themes for every browser UI (bun-ui, and
bun-common's self-hosted docs viewer), the generator's `--include`, and two
generator fixes. All seven packages move to 3.2.0 together. Nothing is
removed or changed incompatibly: `theme` still takes `"system"`, `"light"`
or `"dark"`, and every existing `bun-client` command writes the same bytes
as before unless it hit one of the two fixed bugs, so a 3.1.x app upgrades
with no change of its own.

```bash
bun add @kingsleyweb/bun-ui@3.2.0 @kingsleyweb/bun-common@3.2.0
bun add -d @kingsleyweb/bun-client@3.2.0
```

### Features

- **Custom colour themes for the jobs UI and the docs viewers** (bun-ui,
  bun-common; [#779](https://github.com/kingsloob1/bun-node/issues/779),
  [#781](https://github.com/kingsloob1/bun-node/pull/781)).
  - `jobsUi()`, `docsUi()` and `docsRouter`'s `"self-hosted"` viewer take
    `theme: { mode?, light?, dark? }`: each scheme's colours by token
    (`accent`, `bg`, `surface`, `focus`, the badge tones, the job-state
    colours; the `UiColorToken` type), as `#rgb` or `#rrggbb`, checked when
    the UI is created. A token left out keeps the built-in colour.
  - The colours are served as `<basePath>/assets/theme-<hash>.css`, linked
    after the bundle's stylesheet with SRI: the strict CSP is unchanged, and
    the toggle still switches between your light and dark palettes.
  - A pair below WCAG AA contrast is logged as a warning at startup, naming
    the pair and where it is drawn (the self-hosted viewer logs on the docs
    router's logger at its first page request).
  - A theme object in `docsRouter`'s self-hosted viewer needs bun-ui 3.2.0;
    with an older bun-ui it is a `ConfigError` naming the upgrade.
- **Choose the documents a generated client covers: `--include`**
  (bun-client; [#778](https://github.com/kingsloob1/bun-node/pull/778)).
  - `--include openapi` writes the routes alone; `--include asyncapi` the
    WebSocket channels alone, with an empty `Routes` and `manifest` so
    `channel(createClient(...), channels[...])` works as before. Without it,
    a client covers every document its source has, as before.
  - Per target everywhere: `generate`, after each `--document` in `watch`,
    and a target's `"include": ["asyncapi"]` in a `--config` file.
  - `--asyncapi <file>` may now stand alone, under `--include asyncapi`, and
    a targets file may name `"asyncapi"` alone for channels-only targets.
    `generateRoutes(undefined, { asyncapi })` is the programmatic form.
  - A file's `typesHash` covers the documents it holds. A document asked for
    that the source lacks exits `2`, naming it.
  - `watch` now compares the server's hash of what it last fetched, rather
    than the file's, so a filtered client is not fetched again on every
    announcement.
  - Typing note: the exported `ClientConfig.source` (a parsed targets file)
    gains an `{ asyncapiFile }` variant. Code that narrows it exhaustively
    needs one more branch.

### Fixes

- **bun-client: `generate --zod` keeps a `/` inside a pattern's character
  class unescaped** ([#776](https://github.com/kingsloob1/bun-node/issues/776),
  [#777](https://github.com/kingsloob1/bun-node/pull/777)).
  `^[A-Za-z0-9/_-]+$` is now written `/^[A-Za-z0-9/_-]+$/`, so a generated
  zod module passes `no-useless-escape`. A pattern holding U+2028 or U+2029,
  which used to produce a module that did not parse, now writes them as
  escapes.
- **bun-client: a record over an enum is typed by its values, not
  `unknown`** ([#780](https://github.com/kingsloob1/bun-node/issues/780),
  [#782](https://github.com/kingsloob1/bun-node/pull/782)). zod 4's
  `z.record(z.enum([...]), V)` (`propertyNames` + `additionalProperties` +
  `required`) is now typed `{ pending: V; failed: V }`, exactly the listed
  keys, and the zod module checks those keys and values rather than
  `z.record(z.string(), V)`. More generally, a key outside `properties`
  takes the `patternProperties` it matches, else `additionalProperties`,
  instead of `unknown`.

## 3.1.0 (2026-11-11)

<!-- changelog: hand-written; scripts/changelog.ts never replaces it -->

A minor release: two features and the two fixes 3.0.1 shipped. All seven
packages move to 3.1.0 together. Nothing is removed or changed
incompatibly, and the new permission is off by default, so a 3.0.x app
upgrades with no change of its own.

```bash
bun add @kingsleyweb/bun-common@3.1.0 @kingsleyweb/bun-jobs@3.1.0
```

### Features

- **Edit a repeat series' data, from code, the management API and the jobs
  UI** (bun-jobs, bun-ui; [#767](https://github.com/kingsloob1/bun-node/issues/767),
  [#769](https://github.com/kingsloob1/bun-node/pull/769)).
  - `queue.updateRepeatable(key, { data })` replaces a series' payload
    without restating its schedule: every later occurrence runs with it, and
    so does the one already scheduled while it is still waiting or delayed.
    The data is checked against the name's schema; a disabled series stays
    disabled.
  - The management API serves it as `PATCH /queues/:queue/repeatables/:key`,
    under a new action, **`repeatables.update`**, which is **opt-in** like
    `jobs.update`: it writes a payload your handlers trust, so a host lists it
    in `actions` to enable it. `JOBS_API_OPT_IN_ACTIONS` gains it. A
    schema failure is a 400 `VALIDATION` at its body path.
  - The jobs UI's Repeatables panel has **Edit data…** on each series
    where the caller has `repeatables.update`: a JSON editor seeded with the
    series' data, which refuses invalid JSON before sending and shows a
    schema's issues under the editor.
- **One typed client per frontend, from one dev server** (bun-common,
  bun-nest, bun-client; [#768](https://github.com/kingsloob1/bun-node/issues/768),
  [#770](https://github.com/kingsloob1/bun-node/pull/770)).
  - `devTypes()` and `DevTypesModule.forRoot()` take `documents`: named,
    filtered documents served at `<path>/<name>`, each with its own hash. The
    change channel announces each document's hash by name (an additive field;
    older watchers are unaffected), and the token file lists the names.
  - `bun-client watch --document <name> --out <file>`, repeated, keeps one
    client per frontend live on one connection, regenerating a file only
    when its own document changes. Existing `watch` commands are unchanged.
  - `--config <file>`, a JSON targets file for `generate` (write every
    client, or `--check` them all in CI, from a `module`'s exports with no
    server running) and for `watch`.

### Fixes

The two fixes 3.0.1 shipped:

- **bun-jobs: a re-added repeat series runs with its new payload**
  ([#767](https://github.com/kingsloob1/bun-node/issues/767)). See 3.0.1.
- **bun-common: `docsRouter()` takes the jobs API's document without a
  cast** ([#771](https://github.com/kingsloob1/bun-node/issues/771)). Any
  OpenAPI `3.1.x` document (`OpenApi31Document`) is accepted by `docsRouter`,
  `devTypes()` and `DevTypesModule`, including each named document. See
  3.0.1.

## 3.0.1 (2026-11-11)

<!-- changelog: hand-written; scripts/changelog.ts never replaces it -->

A patch release with two fixes, in bun-jobs and in bun-common's document
types (with bun-nest's). All seven packages move to 3.0.1 together, as they
always do. It was cut from `v3.0.0` on the maintenance branch
`releases/3.0.x`, so it carries none of what `develop` gained after 3.0.0
(#769's `repeatables.update`, #770's named dev documents): those come with
3.1.0.

```bash
bun add @kingsleyweb/bun-jobs@3.0.1 @kingsleyweb/bun-common@3.0.1
```

### Fixes

- **bun-jobs: a re-added repeat series now runs with its new payload**
  ([#767](https://github.com/kingsloob1/bun-node/issues/767)). Calling
  `queue.add(name, data, { repeat: { key, … } })` again for an existing
  series updated its stored definition, as the README says, but every later
  occurrence kept running with the **old** payload. That happened whenever
  the schedule was unchanged; with a changed `every` or `cron` the occurrence
  already pending still ran once with the old data. Now:
  - each next occurrence takes its name and payload from the series' stored
    definition, not from the occurrence that just finished;
  - a re-add replaces the payload of the occurrence already scheduled, while
    it is still waiting or delayed, whether or not the schedule changed
    (through `updateJob`, so an occurrence a worker has claimed keeps the
    data it was claimed with).

  A payload a processor changed with `job.updateData()` on one occurrence no
  longer carries over to the next: that was one run's data, not the
  series'. The workaround, `removeRepeatable(key)` before the re-add, is no
  longer needed. Tested on every backend: memory, file, SQLite, Postgres,
  MySQL, MariaDB, Redis and MongoDB.

- **bun-common: `docsRouter()` takes the jobs API's document without a
  cast** ([#771](https://github.com/kingsloob1/bun-node/issues/771)).
  `docsRouter({ openapi: () => api.openapi() })` was a type error:
  `JobsApi.openapi()` writes OpenAPI `3.1.0`, and `docsRouter`'s `openapi`
  took only bun-common's own `OpenApiDocument`, pinned to the `3.1.2` its
  generator writes. At run time it already served the document. The inputs
  now take any `3.1.x` document, the new `OpenApi31Document` type:
  `docsRouter`'s `openapi`, the function form of `devTypes()`'s `openapi`, and
  bun-nest's `DevTypesModule.forRoot({ openapi })`. `OpenApiDocument`, what
  `generateOpenApi` returns, stays pinned to `"3.1.2"`, so nothing that reads
  a generated document changes. bun-jobs' README shows serving its documents
  through `docsRouter`, and `JobsApi.asyncapi()`, which is `undefined` when
  the API has no socket, checked first.

## 3.0.0 (2026-11-10)

<!-- changelog: hand-written; scripts/changelog.ts never replaces it -->

The first final release of the 3.x line. All seven packages are released together at 3.0.0, on npm's `latest` tag, so a plain install gets them:

```bash
bun add @kingsleyweb/bun-common
bun add @kingsleyweb/bun-nest @nestjs/common @nestjs/core rxjs reflect-metadata
bun add @kingsleyweb/bun-jobs
```

For bun-common and bun-nest this is a **major release after 2.2.0**. bun-contract, bun-client, bun-jobs, bun-cache and bun-ui had only 3.0.0 release candidates before.

| Package | What it is |
|---|---|
| [`@kingsleyweb/bun-common`](https://github.com/kingsloob1/bun-node/tree/develop/packages/bun-common) | An Express 5 style HTTP framework for `Bun.serve` |
| [`@kingsleyweb/bun-nest`](https://github.com/kingsloob1/bun-node/tree/develop/packages/bun-nest) | Runs a NestJS 11 or 12 app on Bun, on top of bun-common |
| [`@kingsleyweb/bun-contract`](https://github.com/kingsloob1/bun-node/tree/develop/packages/bun-contract) | The contract core shared by server and browser |
| [`@kingsleyweb/bun-client`](https://github.com/kingsloob1/bun-node/tree/develop/packages/bun-client) | A typed client for a bun-common or bun-nest API |
| [`@kingsleyweb/bun-jobs`](https://github.com/kingsloob1/bun-node/tree/develop/packages/bun-jobs) | Background jobs: queues, workers and scheduled scripts |
| [`@kingsleyweb/bun-cache`](https://github.com/kingsloob1/bun-node/tree/develop/packages/bun-cache) | One cache API over 12 storage drivers, plus an HTTP response cache |
| [`@kingsleyweb/bun-ui`](https://github.com/kingsloob1/bun-node/tree/develop/packages/bun-ui) | Every browser UI in one package: `/jobs` and `/docs` |

### Read this first: middleware that guards a path can stop guarding it

**In bun-nest, a `forRoutes` entry that names a method no longer runs on the paths below it**, as on Express. Middleware on `{ path: "admin", method: RequestMethod.GET }` runs on `/admin`, not on `/admin/users`. **An authentication or authorisation middleware that relied on the old match silently stops protecting those paths, and the routes keep answering.** An app moved from Express is safe, because that protection never existed there. Check every app written against bun-nest 2.2.0 or an earlier 3.0.0 candidate.

To keep the match, use `forRoutes("admin")` for every method, or `{ path: "admin{/*rest}", method: RequestMethod.GET }` for one. `{ path: "*", method: RequestMethod.ALL }` is unaffected. Each route of `forRoutes(Controller)` also matches as a route now: before, it could run twice, or on a path with no route.

### Upgrading from 2.2.0

The candidates' entries below have the details; this is the whole list, in the order to check them.

- **Bun 1.4.2 or later** (`engines.bun`), with optional `@types/bun >=1.4.2` and `typescript ^5.9.3 || ^6.0.0` peers.
- **An `exports` map** in each package, with built declarations in `dts/`. Every 2.2.0 import of a file under `lib/` still resolves; a file outside `lib/`, or a directory import with a trailing slash, does not.
- **Express 5 route paths** (path-to-regexp 8): a named wildcard is an array under its name, `{…}` is an optional group, and a malformed path throws `PathSyntaxError` when it is registered.
- **`X-Forwarded-*` is read only through `trustProxy`**, Express 5's `trust proxy`, off by default. With it off, `req.ips` is `[]` and `req.protocol` (and so `req.secure`) is the scheme the request arrived on. In 2.2.0 they believed `X-Forwarded-For` and `X-Forwarded-Proto` from any client. `trustProxy` (or Nest's `app.set("trust proxy", …)`) names the proxies to believe, and then `req.ip` is the forwarded client.
- **A body declared JSON must be an object or an array**, and its charset `utf-*`: anything else answers `400` or `415`. `strictJson: false` (or `useBodyParser("json", { strict: false })`) turns it off.
- **`Logger` is structured**: six levels, each `(message, fields?)`, plus `child()` and `isLevelEnabled()`. Options accept any `LoggerLike` (pino, winston, bunyan, consola, log4js, tslog, Nest's logger, a console).
- **bun-nest's Nest packages are peers**: install `@nestjs/common`, `@nestjs/core` (`^11.1.20 || ^12.0.0`) and `rxjs` in your app.
- **`close()` drains** requests in flight for up to `closeDrainTimeout` (10 s).
- **The middleware pipeline follows Express 5**, and bun-nest matches paths case-insensitively by default, as `@nestjs/platform-express` does.
- **bun-nest `forRoutes` with a method** (above).
- **bun-nest WebSockets**: a message with an ack id is acknowledged automatically, a `WsException` reaches the client as an `"exception"` event, and two new limits apply (`maxConcurrentMessages`, `maxSendBufferSize`).

"Upgrading from 2.2.0" under 3.0.0-rc.0 has the steps, with code.

### Changed since 3.0.0-rc.2

- **bun-nest `./jobs/terminus`, the jobs health indicator:**
  - a worker parked with `BunJobsLifecycle.stop()` or remote control reads as **up** and is listed in `parked`; it read as down;
  - a worker whose `run()` ended while the application did not reads as **down**; it read as up;
  - `queues` left out now reads the queues this application registers or runs a worker on, not every queue the backend knows; `queues: "all"` reads the first 100 by name and says what it left out in `queuesNotRead`;
  - `requireWorkers` on a driver with no worker records reads as up, with `workers: "unknown"`, rather than down for good.

  A probe that watched `stopped` in the details now reads `parked`.
- **`JobForbiddenError` has its own code, `JOB_FORBIDDEN`**, kept in a stored job's `failedReason.code`. Its `name` is unchanged, so bun-jobs still treats the failure as final.
- **`runJob` and `drainJobs`** (`./jobs/testing`) reject with a `ConfigError` on an application with no jobs context. On an application from `NestFactory.create` with its default `abortOnError`, they ended the process instead.

### New since 3.0.0-rc.2

- **bun-common: per-event variants on server-sent events.** `sseVariants({ admin: { when, data }, user: { data } })` declares an event as several whole shapes, chosen per event, as `variants()` does for an HTTP status. `send({ event, variant, data })` is typed per variant, and `when` decides which ones a stream's request may receive. The documents describe each event as an `anyOf` with `x-variants`.
- **bun-common: broadcast SSE channels, `createSseChannel()`** (`@kingsleyweb/bun-common/sse`). It encodes an event once for every subscriber, and adds:
  - initial state for each new subscriber;
  - a replay buffer for `Last-Event-ID`;
  - topics;
  - one heartbeat per channel;
  - a transport between processes;
  - `subscribe()`, `handler()`, `response()` (native routes), `attach()` and `listen()`.

  With `contract`, `send()` and `sendList()` are typed by an SSE contract and checked before encoding, so a bad event is refused to the caller and never broadcast.
- **bun-nest: `channelObservable(channel, options)`**: a broadcast channel behind `@Sse()`, with `Last-Event-ID` replay, topics, `@SseSignal()` and a heartbeat, written the same way on every Nest release.
- **Packaging:** bun-jobs and bun-ui declare `repository`, `homepage` and `bugs`, as the other packages do. Every package's README is now its user documentation only, with links that work on npm.

### Tested with

- Bun 1.4.4-canary.1+11c367163, against the 1.4.2 floor's types.
- NestJS 12.4.2 (the lock), 12.2.0, 11.2.9 and 11.2.7.

### Known and still open

- `oven-sh/bun#48380`: a `Response` or `Request` built from a string keeps a BOM. It does not affect a body received over a socket.
- `oven-sh/bun#44232`: Bun accepts a request with two `Host` headers.

## 3.0.0-rc.2 (2026-11-09)

<!-- changelog: hand-written; scripts/changelog.ts never replaces it -->

The third release candidate of 3.0.0. It fixes a bug where a refused request could run a bun-jobs route, brings bun-jobs into NestJS with decorators and the Nest pipeline, and makes bun-nest pass on every Nest release up to 12.4.1. Install it from npm's `next` tag:

```bash
bun add @kingsleyweb/bun-common@next
bun add @kingsleyweb/bun-nest@next @kingsleyweb/bun-jobs@next
```

### Read this first: middleware that guards a path can stop guarding it

**A `forRoutes` entry that names a method no longer runs on the paths below it**, as on Express. Middleware on `{ path: "admin", method: RequestMethod.GET }` runs on `/admin`, not on `/admin/users`. **An authentication or authorisation middleware relying on the old match silently stops protecting those paths, and the routes keep answering.** An app moved from Express is safe, because that protection never existed there; check any app written against bun-nest.

To keep the match, use `forRoutes("admin")` for every method, or `{ path: "admin{/*rest}", method: RequestMethod.GET }` for one. `{ path: "*", method: RequestMethod.ALL }` is unaffected.

### Fixed: a refused request could run a bun-jobs route

A route with an optional body read a body bun-common had refused as "no body", and ran on its defaults. A `POST` to `/queues/mail/drain` with a bad `Content-Encoding` answered `200` and emptied the queue. The caller had to be authorized for the route already, so this was not a way past `authorize`. The same gap covered `summon`, job `retry`, runner `trigger`, `resume` and `kill`, the worker actions and provider `validate`. Such a request now answers `400` or `415`, and upgrading from rc.1 is recommended for this alone.

### Breaking changes since rc.1

Coming from 2.2.0, read the entries below first.

- **`forRoutes` naming a method** matches as a route (above). So does each route of `forRoutes(Controller)`, which could also run twice, or on a path with no route.
- **A body declared JSON must be an object or an array**, on every bun-common and bun-nest server. A top-level `null`, number, string or boolean answers `400`, and a charset that is not `utf-*` answers `415`. `charset=utf8` is still accepted, a deliberate difference from Express. Turn strictness off with the request option `strictJson: false`, `parseBody.contentTypes.json.opts.strict`, or `useBodyParser("json", { strict: false })`. A body with no `Content-Type` is unchanged.
- **`PUT /queues/:queue/limits` no longer takes `null`.** `DELETE /queues/:queue/limits` removes a queue's limits. The jobs UI uses it.

### bun-jobs in NestJS

`@kingsleyweb/bun-nest/jobs` now has the whole producer and consumer side ([plan](docs/plans/nest-jobs-decorators/README.md)):

- **`BunJobsModule`**, with `@InjectQueue`, `@InjectBunJobs` and typed `@QueueToken` classes.
- **`@Processor` and `@Process`**, one worker per queue, starting at bootstrap and draining on `app.close()`, with request scope and `@DefineJob`.
- **The Nest pipeline around a job**: guards, interceptors, pipes, filters and global enhancers, with parameter decorators such as `@JobData()` and `@CurrentJob()`. A guard's denial or a validation failure ends the job with no retry, unless `onDenied` or `onInvalid` says otherwise.
- **Events and scheduling**: `@OnWorkerEvent` and its siblings, and `@Cron` and `@Every` as repeat jobs, once per occurrence across replicas.
- **`runSummonedApplication`, `createProcessorContext`, `@RemoteHandler`** and `BunRemoteExecutorModule`.
- **`guardsAuthorize`**, so Nest guards decide `authorize` for the management API and the jobs UI. It fails closed.
- **`./jobs/testing`** (`BunJobsTestingModule`, `runJob`, `drainJobs`) and **`./jobs/terminus`** (a health indicator, with `@nestjs/terminus` as an optional peer).

### bun-nest on current Nest

- **Nest 12.3 to 12.4.1 work.** A probe of Nest's internals crashed from 12.3.0, and `GET /<prefix>/` skipped middleware Express runs.
- **Nest 11.2.8 and 11.2.9 pass.** Files an upload stored are removed when a pipe rejects the request, and a WebSocket exception whose `cause` cannot be serialised reaches the client without it.
- **On 12.3 and later,** a returned `Error` at 400 or above answers `{ statusCode, message }`, so its enumerable properties no longer reach the client. Over-limit bodies reach `@Catch(HttpException)`. On earlier releases a returned `Error` still sends its properties, as Express does there.
- **A `StreamableFile` failing mid-body** resets the connection from 11.2.8 and 12.3.0, rather than reading as a complete `200`.
- **On every release,** `HEAD` of a `StreamableFile` keeps its length and closes its source, `Content-Type` is completed as `res.set()` does, and a returned symbol sends its string. A returned function stays an empty answer, a deliberate difference from Express, which sends its source.
- **`@Emits`**: an invalid emit throws to the caller again once a client's asynchronous writes have drained. It was logged instead for the rest of that client's life.

### bun-jobs

- **`runSummoned` gains `beforeExit` and `beforeExitTimeout`**, for what must close last around a worker, under the hard backstop.
- **`RepeatExhaustedError`** (code `REPEAT_EXHAUSTED`) and the code `NO_SUMMON_POLICY`, both still a `ConfigError`, so a caller need not match a message. `ConfigError` takes an optional `code`.
- **A bare `schema`** (not `{ data: schema }`), which validated nothing, now throws.

### Every package

Every package declares `sideEffects`, proved by a bundle test, and `scripts/publish.ts` refuses one without it. One small export bundles to its own size: bun-jobs' error class went from 1,855,737 bytes to 226.

### Known and still open

- The repository's lock is still on Nest 12.2.0. Moving it to 12.4.1 comes next; 12.4.1 is tested as a matrix column.
- bun-nest's health indicator has follow-ups in progress: a worker parked with `BunJobsLifecycle.stop()` reads as down, and `requireWorkers` is always down on a driver with no worker records when there is demand.
- `oven-sh/bun#48380`: a `Response` or `Request` built from a string keeps a BOM. It does not affect a body received over a socket.

## 3.0.0-rc.1 (2026-11-08)

<!-- changelog: hand-written; scripts/changelog.ts never replaces it -->

The second release candidate of 3.0.0. It adds rate limiting to bun-common,
bun-cache and bun-nest, and the real client address behind a proxy. Live
invalidation now reaches every process, and checks each tag a client asks
for. Every browser UI moves into one new package, `@kingsleyweb/bun-ui`.
Install it from npm's `next` tag:

```bash
bun add @kingsleyweb/bun-common@next
bun add @kingsleyweb/bun-ui@next @kingsleyweb/bun-jobs@next   # the jobs UI
```

### The packages

Seven packages, all at 3.0.0-rc.1. The two UI packages of rc.0 are not
released again: `@kingsleyweb/bun-ui` replaces them, and they are deprecated
on npm.

| Package | What it is | |
|---|---|---|
| [`@kingsleyweb/bun-common`](https://github.com/kingsloob1/bun-node/tree/develop/packages/bun-common) | An Express 5 style HTTP framework for `Bun.serve` | updated |
| [`@kingsleyweb/bun-nest`](https://github.com/kingsloob1/bun-node/tree/develop/packages/bun-nest) | Runs a NestJS 11 or 12 app on Bun, on top of bun-common | updated |
| [`@kingsleyweb/bun-contract`](https://github.com/kingsloob1/bun-node/tree/develop/packages/bun-contract) | The contract core shared by server and browser | updated |
| [`@kingsleyweb/bun-client`](https://github.com/kingsloob1/bun-node/tree/develop/packages/bun-client) | A typed client for your bun-common or bun-nest API | updated |
| [`@kingsleyweb/bun-jobs`](https://github.com/kingsloob1/bun-node/tree/develop/packages/bun-jobs) | Background jobs: queues, workers and scheduled scripts | updated |
| [`@kingsleyweb/bun-cache`](https://github.com/kingsloob1/bun-node/tree/develop/packages/bun-cache) | One cache API over 12 storage drivers, plus an HTTP response cache | updated |
| [`@kingsleyweb/bun-ui`](https://github.com/kingsloob1/bun-node/tree/develop/packages/bun-ui) | Every browser UI in one package: `/jobs` (the bun-jobs UI) and `/docs` (the API docs viewer) | new |
| `@kingsleyweb/bun-jobs-ui` | Replaced by `@kingsleyweb/bun-ui/jobs` | deprecated |
| `@kingsleyweb/bun-api-docs-ui` | Replaced by `@kingsleyweb/bun-ui/docs` | deprecated |

### Breaking changes since rc.0

Coming from 2.2.0, read the 3.0.0-rc.0 entry below first.

- **The UI packages moved into `@kingsleyweb/bun-ui`**
  ([plan](docs/plans/bun-ui/README.md)). `@kingsleyweb/bun-jobs-ui` is now
  `@kingsleyweb/bun-ui/jobs`, and `@kingsleyweb/bun-api-docs-ui` is now
  `@kingsleyweb/bun-ui/docs`. The old packages are deprecated on npm, not
  shimmed. Only the import specifiers change ("Upgrading from rc.0", below,
  has the full table):

  ```ts
  // 3.0.0-rc.0
  import { jobsUi } from "@kingsleyweb/bun-jobs-ui";
  import { docsUi } from "@kingsleyweb/bun-api-docs-ui";
  // 3.0.0-rc.1
  import { jobsUi } from "@kingsleyweb/bun-ui/jobs";
  import { docsUi } from "@kingsleyweb/bun-ui/docs";
  ```

  - `@kingsleyweb/bun-jobs` becomes an **optional** peer that only `/jobs`
    needs. Installing bun-ui without it no longer warns, and importing
    `/jobs` without it fails with "Cannot find module".
  - The bundles moved from `dist/` to `dist/jobs/` and `dist/docs/`.
  - bun-common's optional peer for `docsRouter`'s `"self-hosted"` viewer is
    now `@kingsleyweb/bun-ui` (`SELF_HOSTED_PACKAGE`). The option keeps its
    name.
- **The jobs UI's generic names are now jobs-shaped**, since bun-ui holds
  more than one UI. No aliases:
  - `UiConfig` is `JobsUiConfig`;
  - `UiSections` is `JobsUiSections`;
  - `UI_CONFIG_ELEMENT_ID` is `JOBS_UI_CONFIG_ELEMENT_ID` (its value, the
    page's element id, is unchanged).

  `UiTheme` keeps its name, as the one theme type every UI shares (the root
  and every `/<ui>/browser`). `DocsUiTheme` is now an alias of it.

  ```ts
  // 3.0.0-rc.0
  import type { UiConfig } from "@kingsleyweb/bun-jobs-ui/lib/shared/config";
  // 3.0.0-rc.1
  import type { JobsUiConfig } from "@kingsleyweb/bun-ui/jobs/browser";
  ```

- **bun-common and bun-nest read `X-Forwarded-*` only through `trustProxy`.**
  This is Express 5's `trust proxy` setting, and it is off by default. In
  rc.0, `req.ips` and `req.protocol` (and so `req.secure`) always believed
  `X-Forwarded-For` and `X-Forwarded-Proto`, which any client can send. Now,
  with trust off:
  - `req.ips` is `[]`;
  - `req.protocol` is the scheme the request arrived on;
  - `X-Forwarded-Host` is ignored (it never moved `req.host`).

  `req.ip` is still the socket peer.

  ```ts
  // A request from a client through nginx on the same host, which sent
  // X-Forwarded-For: 203.0.113.9 and X-Forwarded-Proto: https.

  // 3.0.0-rc.0, with no option: the headers were believed, from anyone
  req.ips; // ["203.0.113.9"]
  req.protocol; // "https"

  // 3.0.0-rc.1, with no option: nothing forwarded is believed
  req.ips; // []
  req.protocol; // "http"

  // 3.0.0-rc.1, trusting the proxy: the headers are believed from it alone
  new BunHttpAdapter(0, { trustProxy: "loopback" });
  req.ip; // "203.0.113.9"
  req.protocol; // "https"
  ```

  Code reading these properties changes with them: bun-jobs' served AsyncAPI
  document picks `ws`/`wss` from `req.secure`, and the jobs UI's CSP picks
  `wss:` from it.
- `req.socket.localAddress` is the socket peer. It was `req.ip`, which is the
  same with trust off.
- **bun-jobs' management API follows the app's trust.** With its own
  `trustProxy` unset (the default), its CSRF and WebSocket upgrade origin
  checks, and its served AsyncAPI server, now read the scheme and host as the
  request does: forwarded ones count when the **app** trusts the proxy. In
  rc.0 they never did. The AsyncAPI server's `host` is the trusted
  `X-Forwarded-Host`; it was always the raw `Host`. `true` (believe the
  headers from any peer) and `false` (never) still override the app's. Any
  other value is now a `ConfigError`, where rc.0 read a truthy value such as
  `1` as `true`:

  ```ts
  // 3.0.0-rc.0
  createJobsApi({ jobs, trustProxy: 1 }); // meant true
  // 3.0.0-rc.1: trust the proxy on the app, and leave the API's unset
  const app = new BunHttpAdapter(0, { trustProxy: 1 });
  createJobsApi({ jobs });
  ```

  `ResolvedJobsApiConfig.trustProxy` is `boolean | undefined` (was
  `boolean`).
- **bun-jobs' `ApiErrorCode` is closed.** It was
  `ApiOwnErrorCode | (string & {})`, so any string was a code. It is now
  `ApiOwnErrorCode | ApiInternalErrorCode | ApiForeignErrorCode`: the API's
  own codes, the bun-jobs codes it passes through as a 500
  (`API_INTERNAL_ERROR_CODES`), and the codes of errors that are not the API's
  (`UNAUTHORIZED`, `FORBIDDEN`, `NOT_FOUND`, `PAYLOAD_TOO_LARGE`,
  `RATE_LIMITED`, `` `HTTP_${number}` ``). At run time, a 500 from a library
  error whose code is not listed answers `INTERNAL`. The status, the title,
  the `detail` and the log are unchanged.

  ```ts
  // A provider error (PROVIDER_THROTTLED) reaching the management API.
  // 3.0.0-rc.0
  { status: 500, code: "PROVIDER_THROTTLED" }
  // 3.0.0-rc.1
  { status: 500, code: "INTERNAL" }
  ```

  A comparison with a code outside the union no longer type-checks.
  `ProblemDto` takes the union as a type parameter
  (`ProblemDto<TCode extends string = ApiErrorCode>`), and `API_ERROR_STATUS`
  moved into the browser-safe `@kingsleyweb/bun-jobs/api/contract` (the
  server still exports it).
- **bun-jobs' OpenAPI document lists only the statuses each operation
  answers.** The per-operation `default` response is gone, and every
  operation carries `x-bun-errors`, the problem codes it documents.
  `components.responses.Problem` stays, as the body of any status an
  operation does not list.
- **`res.write()` emits `drain` only after it returned `false`**, as Node
  does. In rc.0 the buffer was unbounded and `drain` followed every write.
  Now `write()` returns `false` once 64 KiB are queued for the client (the
  chunk is still queued), and `drain` comes when the client has read them
  back under that mark:

  ```ts
  // 3.0.0-rc.0: drain after every write
  res.write(chunk);
  await new Promise((resolve) => res.once("drain", resolve));
  // 3.0.0-rc.1: wait only when write() says so (waiting as above would hang)
  if (!res.write(chunk)) await new Promise((resolve) => res.once("drain", resolve));
  ```

  bun-nest's `@Sse()` pipes into `res.write()`, so it now meets backpressure
  too.
- **bun-cache's `invalidate` event fires once per invalidation.**
  `cacheResponse()` ran a second pass of `pages.invalidate()`, or of an
  unsafe method's invalidation, while a write for the path was still being
  tracked, even one that had already landed or that the invalidation refused.
  That pass fired `invalidate` again, and the README's CDN-purge recipe
  purged twice. Now the second pass, and its event, happen only when a write
  stored after the invalidation began. A listener that counted two events
  per invalidation now sees one.
- **bun-client sends no header for `undefined`.** A header set to `undefined`
  at any level (client, route or call) now sends nothing and leaves the level
  below in place. rc.0 sent the text `"undefined"`, overriding it.

### Upgrading from rc.0

1. **The UI packages.** Swap the packages, then the import specifiers:

   ```bash
   bun remove @kingsleyweb/bun-jobs-ui @kingsleyweb/bun-api-docs-ui
   bun add @kingsleyweb/bun-ui@next
   ```

   | 3.0.0-rc.0 | 3.0.0-rc.1 |
   |---|---|
   | `import { jobsUi } from "@kingsleyweb/bun-jobs-ui"` | `import { jobsUi } from "@kingsleyweb/bun-ui/jobs"` |
   | `import type { UiConfig } from "@kingsleyweb/bun-jobs-ui/lib/shared/config"` | `import type { JobsUiConfig } from "@kingsleyweb/bun-ui/jobs/browser"` (renamed) |
   | `bun add @kingsleyweb/bun-jobs-ui @kingsleyweb/bun-jobs` | `bun add @kingsleyweb/bun-ui @kingsleyweb/bun-jobs` |
   | `import { docsUi } from "@kingsleyweb/bun-api-docs-ui"` | `import { docsUi } from "@kingsleyweb/bun-ui/docs"` |
   | `import … from "@kingsleyweb/bun-api-docs-ui/lib/shared/config"` | `import … from "@kingsleyweb/bun-ui/docs/browser"` |
   | `import … from "@kingsleyweb/bun-api-docs-ui/lib/hosted"` | `import … from "@kingsleyweb/bun-ui/docs/hosted"` |
   | `import { HttpReference } from "@kingsleyweb/bun-api-docs-ui/embed"` | `import { HttpReference } from "@kingsleyweb/bun-ui/docs/embed"` |
   | `"@kingsleyweb/bun-api-docs-ui/embed/unauthorized"` (and the other six `./embed/*`) | `"@kingsleyweb/bun-ui/docs/embed/unauthorized"` (and the same six) |
   | `docsRouter({ viewer: { openapi: "self-hosted" } })` with `bun add @kingsleyweb/bun-api-docs-ui` | the same call, with `bun add @kingsleyweb/bun-ui` |

   Then rename `UiConfig`, `UiSections` and `UI_CONFIG_ELEMENT_ID` as above.
2. **Behind a proxy**, if the app reads `req.ips`, `req.protocol`,
   `req.secure` or a forwarded host, say which proxies to trust, as you would
   on Express:

   ```ts
   new BunHttpAdapter(0, { trustProxy: "loopback" }); // nginx on the same host
   new BunHttpAdapter(0, { trustProxy: 1 }); // one proxy in front, by position
   new BunHttpAdapter(0, { ...behindCloudflare() }); // Cloudflare → app
   new BunHttpAdapter(0, { ...behindRailway() }); // Railway → app
   app.set("trust proxy", 1); // a Nest app, as on platform-express
   ```

   bun-common's README, under
   [Client address behind proxies](https://github.com/kingsloob1/bun-node/blob/develop/packages/bun-common/README.md#client-address-behind-proxies-trustproxy),
   covers what to trust and the spoofing traps. Don't set `trustProxy: true`
   on a server clients can reach directly. bun-jobs' management API follows
   the app's setting: drop a `trustProxy` other than `true` or `false` from
   `createJobsApi()`.
3. **bun-jobs error codes.** Compare `code` with the codes in `ApiErrorCode`,
   and treat a 500 with `INTERNAL` as any server failure.
4. **Streaming.** Wait for `drain` only after `res.write()` returned `false`.

### What's new in each package

#### @kingsleyweb/bun-common

- **Rate limiting.** `throttle(options)` counts each client's requests in a
  store and answers `429` past a limit, as express-rate-limit is used: on a
  router, a mount or a route. The adapters' and `BunRouter`'s `throttle`
  option puts one first in the chain, ahead of every route and the not-found
  handler.

  ```ts
  const app = new BunHttpAdapter(0, {
    throttle: { limit: 600, window: "1m", scope: "route" },
  });
  app.post("/login", throttle({ limit: 10, window: "1m" }), login);
  app.get("/health", skipThrottle(), health);
  ```

  - Several named limits, each with its own `key` and `cost`. A route's
    limit of the same name replaces the outer one, and `skipThrottle()`
    turns them off.
  - Three algorithms: `"sliding-window"` (the default), `"fixed-window"` and
    `"gcra"` (the token bucket).
  - The default key is `req.ip`, as `trustProxy` resolves it, with IPv6
    reduced to its `/56`.
  - `limit` may be a function of the request (a premium account gets more).
  - `skipSuccessfulRequests`, `skipFailedRequests` and
    `requestWasSuccessful`, as in express-rate-limit.
  - `RateLimit-Policy`/`RateLimit` (`headers: "ietf"`) or `X-RateLimit-*`
    (`"legacy"`) headers, off by default.
  - `failMode` (`"open"` by default) says what a store failure does.
  - `onLimited` replaces the `429`, and `logLimited` logs each one.
  - The store is `memoryThrottleStore()`, bounded, or any `ThrottleStore`,
    such as bun-cache's `cacheThrottleStore()` to share a limit across
    processes. A store can count a window itself, by its own clock, in one
    round trip (`countWindow`, `deleteWindow`, `consumeGcra`).
- **The real client address behind proxies.** `trustProxy` on both adapters,
  `BunRouter` and the request options, and `set("trust proxy", value)` on
  both adapters (`app.set()` on a Nest app). It takes every Express value:
  `true`, a hop count, addresses, CIDR ranges, the presets `loopback`,
  `linklocal` and `uniquelocal`, or a function. Through it:
  - `req.ip` is the first untrusted address, walking from the socket
    through `X-Forwarded-For` from right to left (proxy-addr's algorithm);
  - `req.ips` is the trusted chain;
  - `req.protocol`, `req.host` and `req.hostname` read `X-Forwarded-Proto`
    and `X-Forwarded-Host` from a trusted peer.

  The rest of it:
  - **`clientIpHeader`** names a single-value header, such as
    `CF-Connecting-IP`. It is believed only when `trustProxy` trusts the
    whole chain the request came through.
  - **Platform helpers:** `behindCloudflare()` (with a dated
    `CLOUDFLARE_IP_RANGES` snapshot, and an opt-in
    `fetchCloudflareIpRanges()`), `behindRailway()` and `trustChain()`.
  - **`req.proxyChain`** shows how `req.ip` was resolved. **`ws.data.ip`**
    carries an upgrade's `req.ip`, so a gateway sees the real client.
  - **IP helpers** in `native.ts`, as proxy-addr reads addresses:
    `isIpAddress`, `parseIpAddress`, `parseIpRange`, `compileIpMatcher` and
    `IP_RANGE_PRESETS`. The socket shim adds Node's `remoteAddress`,
    `remotePort` and `remoteFamily`.
  - A request asks `server.requestIP()` once, and walks the trust chain
    once, however often `req.ip`, `req.ips` or `req.proxyChain` are read.
- **Testing the client address without a socket.** `fetch()` takes a
  `remoteAddress` (`FetchInit`), reported as a served socket's peer, so
  `req.ip`, `trustProxy` and anything keyed by the address can be tested
  socket-free.
- **Backpressure on `res.write()`**: `false` past 64 KiB queued, `drain` once
  read, and Node's `res.writableNeedDrain` and `res.writableLength`.
- **Keys a schema drops.** `validate(schemas, { unknownKeys })` reports the
  `body` and `query` keys a schema silently stripped: `"strip"` (the
  default, as before), `"warn"` (one log line per request) or `"reject"` (an
  `Unrecognized key` issue per key).
- **Live invalidation across processes.** `liveInvalidation(app, { bus })`
  delivers every invalidation to the subscribers of every process on a
  `LiveBus` (bun-cache's `cacheLiveBus()` makes one from its Redis or
  Postgres bus), and `connectLiveBus(bus)` connects a process that publishes
  without serving. A process delivers its own invalidations at once; a lost
  message becomes a `gap` for the clients.
- **Per-tag live authorization.** `liveInvalidation(app, { authorizeTag })`
  decides which tags a connected client may hold. The `hello` answering a
  subscription lists the refused tags in `denied`. An SSE request whose
  every tag is refused is answered `403` (`LIVE_TAGS_DENIED`) and opens no
  stream.
- **`signallingRelay({ identify })`** pins a WebRTC peer's name to its
  authenticated session, so a client cannot join under another's name.
- **`RoutesOf` marks event streams.** A route whose 2xx status is an `sse()`
  body gains `stream: "sse"` and its `events`, so bun-client's `sse()` is
  typed from the server's routes.

#### @kingsleyweb/bun-nest

- **Throttling modelled on `@nestjs/throttler`**: `BunThrottlerModule`
  (`forRoot`, `forRootAsync`), `BunThrottlerGuard`, `BunThrottlerService`,
  `@Throttle()`, `@SkipThrottle()`, `ThrottlerException` and the duration
  helpers `seconds()` to `weeks()`. A `ttl` always carries its unit, and a
  boot check (`guardCheck`) reports a guard that was never installed.

  ```ts
  @Module({
    imports: [BunThrottlerModule.forRoot({ throttlers: [{ limit: 600, ttl: "1m" }] })],
    providers: [{ provide: APP_GUARD, useClass: BunThrottlerGuard }],
  })
  class AppModule {}
  ```

  The adapter's `throttle` option limits everything ahead of Nest, 404s
  included.
- **`trustProxy`** on the adapter and `app.set("trust proxy", value)`, as on
  `@nestjs/platform-express`. `@Ip()` and `@Controller({ host })` follow it.
- **`./cache`** re-exports `cacheThrottleStore` (a limit shared across
  instances) and `cacheLiveBus` (live invalidation across instances) from
  bun-cache.
- `fetch()` takes a `remoteAddress`, as bun-common's does.

#### @kingsleyweb/bun-cache

- **`cacheThrottleStore(cache)`** (`./throttle`): bun-common's
  `ThrottleStore` over a cache, so one limit holds across processes. On
  Redis, Postgres, MySQL, MariaDB and SQLite it counts a window in one round
  trip, on the **backend's clock** (`clock: "store"`, the default), so
  processes need no NTP, and runs GCRA too. It gives back refunds for
  `skipSuccessfulRequests` and `skipFailedRequests`. A driver without an
  atomic increment (Cloudflare KV, `fromSimpleDriver`) is refused.
- **`cacheLiveBus(bus)`** (`./live`) adapts `redisBus` or `pgBus` into
  bun-common's `LiveBus`, sharing the channel with the caches.
- **Redis `setMany` stages large frames** (8 KiB or more) as `set` does, and
  a chunk is written whole or not at all.
- **`setManyFenced`** on `redundant()` and the Cloudflare D1 driver.

#### @kingsleyweb/bun-client

- **`useLive()`** in `./react` keeps the provider's queries fresh over
  bun-common's live invalidation, and **`live()`'s `onDenied`** reports the
  tags the server refused (a `hello`'s `denied`, or the SSE fallback's
  `403`, which ends the stream for good).
- **Typed event streams from `RoutesOf`**, and the generator reads
  `x-sse-data`: a text stream is typed and delivered as text.
- **Typed headers.** A header declared a number or a boolean takes that
  type at the call, and is sent as text.
- **Bring-your-own response schemas type the data** of `./query`
  (`q.query()`, `q.infinite()`, and `q.mutation(key, { validate })`) and of
  the React hooks.
- **`unknownKeys`** in `ValidationConfig`, as bun-common's, for the schemas
  you bring for the query, the body and the response.

#### @kingsleyweb/bun-jobs

- **`x-bun-errors`** on every operation of its OpenAPI document, so
  `bun-client generate` narrows every error status's `code` (and warns about
  nothing).
- A new optional driver method, **`updateRepeat`**, which every built-in
  driver has (see Fixed).

#### @kingsleyweb/bun-ui (new)

Every browser UI of the repo in one package, one subpath each:

- **`/jobs`**: the bun-jobs management UI, `jobsUi()`, as
  `@kingsleyweb/bun-jobs-ui` was. `/jobs/browser` holds its browser-safe
  types.
- **`/docs`**: the self-hosted OpenAPI and AsyncAPI viewer, `docsUi()`, as
  `@kingsleyweb/bun-api-docs-ui` was, with `/docs/browser`, `/docs/hosted`,
  `/docs/embed` and its seven `/docs/embed/*` modules.
- **`unauthorized: { redirectTo, returnParam?, statuses? }`** for both
  `jobsUi()` and `docsUi()` sends a signed-out browser to a sign-in page (a
  `303` for a page navigation that `authorize` denies, and a redirect when
  the app's reads fail with a listed status). Off by default.

#### @kingsleyweb/bun-contract

No change to its entry. A `lib/unknownKeys` module holds the dropped-key walk
bun-common and bun-client share.

### Fixed

- **bun-jobs: a removed repeat series could come back.** A worker scheduling
  the series' next occurrence wrote the series back after
  `removeRepeatable()` had removed it, and it ran on, listed again. Writes
  that advance a series now go through `updateRepeat`, which writes only
  while the series is stored, and the occurrence such a pass added is
  removed too.
- **bun-jobs: the file driver's `count()` could miss a job.** It read one
  state directory after another, so a job moving between two of them
  mid-count (a promotion, a claim, a retry) was in neither, and a queue about
  to run a job could count as empty. The unfinished states are now read
  before and after the finished ones; a moving job may be counted twice for
  that call, never missed.
- **bun-cache: a failed Redis `set()` of a large value could strip the old
  entry's tags.** When the staging write failed, the old entry stayed without
  its tag memberships, so a later `invalidateTags` no longer reached it, and
  the failure was an unhandled rejection meanwhile. The script now checks
  the staged frame before it changes anything, and the staging write's error
  is the one thrown.

Full list of changes: [v3.0.0-rc.0...v3.0.0-rc.1](https://github.com/kingsloob1/bun-node/compare/v3.0.0-rc.0...v3.0.0-rc.1)
(65 pull requests, #647 to #711).

## 3.0.0-rc.0 (2026-11-04)

<!-- changelog: hand-written; scripts/changelog.ts never replaces it -->

The first release candidate of 3.0.0. Since 2.2.0, bun-node has grown from
two packages to eight, all released together at one version. Install the
candidate from npm's `next` tag:

```bash
bun add @kingsleyweb/bun-common@next
```

### The packages

| Package | What it is | |
|---|---|---|
| [`@kingsleyweb/bun-common`](https://github.com/kingsloob1/bun-node/tree/develop/packages/bun-common) | An Express 5 style HTTP framework for `Bun.serve`: routing, typed and validated routes, OpenAPI and AsyncAPI documents, WebSocket channels, server-sent events | updated |
| [`@kingsleyweb/bun-nest`](https://github.com/kingsloob1/bun-node/tree/develop/packages/bun-nest) | Runs a NestJS 11 or 12 app on Bun, on top of bun-common | updated |
| [`@kingsleyweb/bun-contract`](https://github.com/kingsloob1/bun-node/tree/develop/packages/bun-contract) | The contract core shared by server and browser: schemas, guards, channel contracts. No dependencies | new |
| [`@kingsleyweb/bun-client`](https://github.com/kingsloob1/bun-node/tree/develop/packages/bun-client) | A typed client for your bun-common or bun-nest API: HTTP, SSE, WebSocket channels, GraphQL and WebRTC, with React hooks | new |
| [`@kingsleyweb/bun-jobs`](https://github.com/kingsloob1/bun-node/tree/develop/packages/bun-jobs) | Background jobs: queues, workers and scheduled scripts, on SQL, MongoDB, Redis, files or memory | new |
| [`@kingsleyweb/bun-jobs-ui`](https://github.com/kingsloob1/bun-node/tree/develop/packages/bun-jobs-ui) | A ready-made web UI for managing bun-jobs | new |
| [`@kingsleyweb/bun-cache`](https://github.com/kingsloob1/bun-node/tree/develop/packages/bun-cache) | One cache API over 12 storage drivers, plus an HTTP response cache | new |
| [`@kingsleyweb/bun-api-docs-ui`](https://github.com/kingsloob1/bun-node/tree/develop/packages/bun-api-docs-ui) | A self-hosted viewer for your OpenAPI or AsyncAPI document | new |

### Breaking changes

These affect you only if you use **bun-common or bun-nest 2.2.0**. The six
new packages have no earlier version, so nothing in them can break.
"Upgrading from 2.2.0", below, says what to change.

- **Bun 1.4.2 or later.** `engines.bun` was `>=1.3.14` (bun-common) and
  `>=1.3.0` (bun-nest). Every package also declares an optional
  `@types/bun >=1.4.2` peer, and an optional `typescript` peer,
  `^5.9.3 || ^6.0.0`.
- **Each package has an `exports` map.** `types` now points at built
  declarations in `dts/`. Every 2.2.0 import of a file under `lib/` still
  resolves. Imports outside the map no longer do: a file outside `lib/`, or
  a directory path with a trailing slash such as `lib/multipart/storage/`.
- **Route paths use Express 5 syntax** (a port of path-to-regexp 8):
  - a named wildcard is an array under its name: `/w/*name` on `/w/a/b`
    gives `{ name: ["a", "b"] }`, where it gave `{ "0": "a/b" }`;
  - a named wildcard needs at least one segment, so `/w/` no longer
    matches `/w/*name`;
  - `{…}` is an optional group;
  - a malformed path throws `PathSyntaxError` when the route is registered,
    for example an unclosed `{`, or old and new syntax mixed in one path.

  Bare `*`, `:id?`, `:id(\d+)` and `:a-:b` keep their 2.2.0 meaning in
  bun-common. Nest controller paths go through Nest's own converter
  instead, where `:id?` and `:id(\d+)` throw at boot and `*` becomes
  `{*path}`.
- **`Logger` is structured.** It was `{ log, error, warn }`, each taking any
  number of arguments. It now has six levels (`trace`, `debug`, `info`,
  `warn`, `error`, `fatal`) plus `log`, each taking
  `(message: string | Error, fields?)`, and adds `child()` and
  `isLevelEnabled()`. Options accept any `LoggerLike`: pino, winston,
  bunyan, consola, log4js, tslog, Nest's logger or a console.
- **bun-nest's Nest packages are peers.** `@nestjs/common`, `@nestjs/core`
  (`^11.1.20 || ^12.0.0`) and `rxjs` (`^7.1.0`) are required peers, so your
  app installs them. `@nestjs/websockets`, `@nestjs/microservices`, bun-jobs
  and bun-cache are optional peers. In 2.2.0, `@nestjs/common` and `rxjs`
  were dependencies.
- **`close()` waits for requests in flight.** Both adapters drain for up to
  `closeDrainTimeout` (10 s by default) before closing the server. In 2.2.0,
  `close()` stopped at once.
- **The middleware pipeline follows Express 5:**
  - a `next()` called later, from a timer, resumes the pipeline;
  - `HEAD` on a route with only a GET handler runs the GET handler;
  - `next(object)` passes the object on unchanged;
  - `res.json()` keeps a `Content-Type` set earlier.
- **bun-nest matches paths case-insensitively by default**
  (`caseSensitive: false`), as `@nestjs/platform-express` does.
- **bun-nest WebSockets:**
  - a message sent with an ack id is acknowledged automatically;
  - a `WsException` reaches the client as an `"exception"` event;
  - two new limits: `maxConcurrentMessages` (1000) and `maxSendBufferSize`
    (128 MB).

No export of bun-common or bun-nest was removed or renamed. Two changed
shape: `Logger`, and bun-nest's `address()`, which now returns
`AddressInfo | string`. bun-common grew from 169 exports to 581, bun-nest
from 33 to 92.

### Upgrading from 2.2.0

1. **Bun.** Run `bun upgrade`, and check that `bun --version` is 1.4.2 or
   later.
2. **bun-nest's peers.** Install them in your app:

   ```bash
   bun add @nestjs/common @nestjs/core rxjs
   ```

3. **Deep imports.** Drop a trailing slash from a directory import, and
   import from a documented entry rather than a file outside `lib/`:

   ```ts
   // 2.2.0
   import { DiskStorage } from "@kingsleyweb/bun-common/lib/multipart/storage/";
   // 3.0.0
   import { DiskStorage } from "@kingsleyweb/bun-common/lib/multipart/storage";
   ```

4. **Named wildcards** now give an array:

   ```ts
   // 2.2.0
   app.get("/files/*path", (req, res) => res.send(req.params[0])); // "a/b"
   // 3.0.0
   app.get("/files/*path", (req, res) => res.send(req.params.path.join("/")));
   ```

5. **Logging.** Pass extra values as fields, and an error as the message or
   as `error`:

   ```ts
   // 2.2.0
   logger.error("upload failed", err, req.path);
   // 3.0.0
   logger.error("upload failed", { error: err, path: req.path });
   ```

   A custom object you typed as `Logger` needs the six levels. Or pass your
   pino, winston or other logger directly: it is wrapped for you.
6. **Shutdown.** To close at once, as 2.2.0 did, set `closeDrainTimeout`
   to `0` (the adapter's second argument):

   ```ts
   new BunHttpAdapter(0, { closeDrainTimeout: 0 });
   ```

7. **Exact-case paths in bun-nest.** To keep them:

   ```ts
   new BunHttpAdapter(0, { router: { caseSensitive: true } });
   ```

### What's new in each package

#### @kingsleyweb/bun-common

- **Routing like Express 5**, including the `QUERY` method.
- **Typed routes.** `req.params` is typed from the path you write.
  `validate()` checks the query, body and params with any Standard Schema
  library (zod, valibot, arktype, yup) and types them for the handler.
  Responses can be validated too.
- **API documents.** OpenAPI 3.1 and AsyncAPI 3.0, generated from your
  routes and channels, with sections (`tags` and `tagGroups`). `docsRouter`
  serves them with a viewer, and `devTypes` keeps a client's types in sync
  while you develop.
- **Testing without a socket.** `app.fetch()` runs a request through the
  real pipeline and returns the `Response`.
- **Compression and decoding** of requests and responses, including zstd
  and dictionaries, and `Cache-Control` helpers.
- **Realtime.** Server-sent events with `res.sse()` (`./sse`), validated
  WebSocket channels, live cache invalidation for clients (`./live`) and
  WebRTC signalling (`./webrtc`).

#### @kingsleyweb/bun-nest

- **NestJS 11 (from 11.1.20) and 12**, from one build, behaving like
  `@nestjs/platform-express` 12.
- **Validation.** `@Validate` on a controller method, `StandardSchemaPipe`
  and `StandardValidationPipe`. Gateways validate messages with
  `@ValidateMessage` and declare what they send with `@Emits`.
- **Caching and jobs.** `BunCacheModule` and `BunCacheInterceptor`
  (`./cache`), and `BunJobsApiModule` (`./jobs`).
- **Documents and the typed client.** Works with `@nestjs/swagger`, and
  documents gateways as AsyncAPI. `@Describe` adds docs to a route,
  `DevTypesModule` keeps a bun-client's types in sync, and `@Invalidates`
  refreshes clients' data after a change.
- **WebSockets** behave like `@nestjs/platform-ws` 12.2.0, with flow
  control. `MulterModule` options are supported for uploads.

#### @kingsleyweb/bun-contract (new)

The contract core that bun-common and bun-client share: transports,
Standard Schema contracts, the checks run on each side of a request, and
channel contracts. It has no dependencies and runs in a browser.
bun-common re-exports it unchanged as `./contract`.

#### @kingsleyweb/bun-client (new)

A typed client for an API built with bun-common or bun-nest. It has no
dependencies and runs in a browser.

- **Types from your server.** `bun-client generate` builds the route map
  from the server's OpenAPI document, and `watch` keeps it current.
- **Typed results.** Each response is typed by its status code. Retries,
  timeouts and auth refresh are built in, and validation runs where you
  turn it on.
- **Data fetching.** A TanStack Query layer, React hooks and persistence.
- **Every transport.** Typed clients for server-sent events, WebSocket
  channels, GraphQL and WebRTC data channels.

#### @kingsleyweb/bun-jobs (new)

Background work for Bun.

- **Queues.** `BunQueue` and `BunQueueWorker`: priorities, delays, retries
  with backoff, repeatable jobs, debounce and throttle, rate and
  concurrency limits shared across processes, dead letters and flows.
- **Scheduled scripts.** `BunRunner` runs a JS or TS file on a schedule or
  on demand, in a child process, a `Worker` or the same process.
- **Storage.** Memory, file, SQLite, Postgres, MySQL, MariaDB, MongoDB and
  Redis. `syncSchema` upgrades the tables or collections an older version
  created.
- **A registry** (`BunJobs`) with schedules written in plain words.
- **A management API** (`createJobsApi`) over HTTP and WebSocket, with
  OpenAPI and AsyncAPI documents.
- **Workers on demand.** Summon workers from compute providers, through a
  plugin API you can write your own provider for.

#### @kingsleyweb/bun-jobs-ui (new)

A web UI for bun-jobs' management API, served by `jobsUi()` on bun-common
or bun-nest. It is prebuilt, so there is nothing to bundle. It shows
queues, jobs, workers, runners, summoned workers and providers, has a live
events console, and includes an API docs viewer.

#### @kingsleyweb/bun-cache (new)

One typed cache API:

- time-to-live, tags, and `getOrSet`, which runs a missing value's loader
  once however many callers ask at the same time;
- serving a stale value while it refreshes, or when the loader fails;
- counters;
- an in-memory first tier, kept in step across processes;
- encryption of stored values.

It works over 12 drivers: memory, file, SQLite, Postgres, MySQL, MariaDB,
Redis, MongoDB, S3, Azure Blob Storage, Cloudflare KV and D1. It also
ships an HTTP response cache (`./http`), a Keyv store for cache-manager and
`@nestjs/cache-manager` (`./keyv`), and a test kit for driver authors
(`./testing`).

#### @kingsleyweb/bun-api-docs-ui (new)

A self-hosted viewer for one OpenAPI 3.1 or AsyncAPI 3.0 document, with
nothing loaded from a CDN. `docsUi()` serves it with React bundled in,
under a strict self-only Content Security Policy. bun-common's
`docsRouter` uses it as its `"self-hosted"` viewer.

Full list of changes: [v2.2.0...v3.0.0-rc.0](https://github.com/kingsloob1/bun-node/compare/v2.2.0...v3.0.0-rc.0)
(1,786 commits).
