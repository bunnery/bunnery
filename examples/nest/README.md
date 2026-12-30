# `@bunnery/nest` examples

Runnable examples for [`@bunnery/nest`](../../packages/nest):
NestJS on Bun. `BunHttpAdapter` runs a Nest application on `Bun.serve` through
[`@bunnery/common`](../common)'s router; the file interceptors
bring multer-style uploads; `BunWebSocketAdapter` runs `@WebSocketGateway`s on
Bun's native WebSockets.

Each file is a script that builds a Nest application, exercises it and closes
it. Its opening comment says what it shows and how to run it.

```bash
cd examples/nest
bun 01-quick-start/index.ts        # start here
bun run-all.ts                     # every example; prints ok / skip / FAIL
bun run-all.ts 04 10               # only folders 04-* and 10-*
```

No install step: `@nestjs/core`, `@nestjs/common`, `@nestjs/websockets`,
`reflect-metadata`, `rxjs`, `zod`, `yup`, `@nestjs/microservices` (for `07-validation`),
`@nestjs/swagger` (for `08-openapi`), `@nestjs/terminus` and `@nestjs/testing` (for `15-jobs/health.ts` and `testing.ts`) and — for the `@bunnery/nest/jobs`
examples — `@bunnery/jobs` and `@bunnery/ui` (and, for `11-cache`, `@bunnery/cache`, and for `16-encryption`, `@bunnery/encryption`) resolve from the repo's root `node_modules`
(`@nestjs/platform-express` resolves from there too; only
`03-file-uploads/module-options.ts` imports it, to show its `MulterModule`
feeding @bunnery/nest's interceptors). The legacy
decorator options Nest relies on come from the repo's `tsconfig.base.json`.
Applications listen on port `0`.

`@bunnery/nest/security`'s partner calls (`PartnerGuard`, `@Partner()`,
`@PartnerRoute()`, `SecurityModule.forRoot` and `forRootAsync` with
`partners`) are shown with the rest of partner verification, in
[`../security/23-partners`](../security/23-partners):
[`nest-partners.ts`](../security/23-partners/nest-partners.ts) and
[`nest-partners-async.ts`](../security/23-partners/nest-partners-async.ts).

## The examples

### 01 — Quick start

| File | Shows |
|---|---|
| [`index.ts`](./01-quick-start/index.ts) | `NestFactory.create(AppModule, new BunHttpAdapter())`, a controller with params, query and body, `listen(0)`, `close()` |

### 02 — The HTTP adapter

| File | Shows |
|---|---|
| [`controllers-and-routing.ts`](./02-http-adapter/controllers-and-routing.ts) | every HTTP method decorator (`@QueryMethod()` is in `query-method.ts`), parameter decorators, Express 5 paths (an optional `{/:month}` group, a four-digit validation pipe where a `\d{4}` regexp used to be, a named wildcard as an array, a legacy `:year(\d{4})/:month?` path failing `app.init()` with a `PathSyntaxError`), `@HttpCode`, `@Header`, `@Redirect` and its Express body, `StreamableFile`, `@Render` through a registered engine, raw response access, `@Sse()` served and through `adapter.fetch()`, a client hanging up, an `@Sse()` route failing before its first event (a 500), and a quiet `@Sse()` stream outliving `idleTimeout` |
| [`sse-channel.ts`](./02-http-adapter/sse-channel.ts) | a @bunnery/common broadcast channel behind `@Sse()` with `channelObservable()` (and `@SseSignal()` where Nest has it), and through `@Res()` with `channel.subscribe(req, res)`: the snapshot first, one `send()` reaching both, the channel's ids through Nest, a reconnect with `Last-Event-ID`. See the package README's [Server-sent events](../../packages/nest/README.md#server-sent-events-sse) |
| [`query-method.ts`](./02-http-adapter/query-method.ts) | HTTP `QUERY` (RFC 10008), asserted: `adapter.query(path, handler)` on every Nest, its body parsed as a `POST`'s, `GET`/`HEAD`/`POST` on it a 404; from Nest 11.2.0, `@QueryMethod(path?)` answering `QUERY` only, with `@Param`/`@Query`/`@Body`, a guard, an interceptor, pipes and an exception filter, `forRoutes({ path, method: RequestMethod.QUERY })` middleware, and `@All()`. Below Nest 11.2.0 those checks sit out on a `skipped:` line naming the version. See the package README's [Adapter methods](../../packages/nest/README.md#adapter-methods-and-properties) |
| [`middleware-and-versioning.ts`](./02-http-adapter/middleware-and-versioning.ts) | Nest middleware, a global prefix, every versioning type; asserted for `MEDIA_TYPE`: a version in the first parameter on every Nest, in any parameter of any media range on Nest 12 (`text/html, application/json;charset=utf-8;v=2`), and a quoted `v="2"` unquoted from Nest 12.2.0, each gated on a core capability, with a `skipped:` line and the older answer checked where it sits out. See the package README's [Versioning](../../packages/nest/README.md#versioning) |
| [`middleware-matching.ts`](./02-http-adapter/middleware-matching.ts) | which requests a middleware runs for, asserted: a string entry being a prefix match where an entry naming a method is not; `getRouteMatchingOptions()` (case-insensitive by default, a trailing slash ignored); `exclude("users/login")` also skipping `/users/LOGIN` and `/users/login/` and `exclude("invoices/{*path}")` skipping `/invoices/7`; from Nest 12.2.0, which reads the adapter's report, `/invoices/` running the middleware, `router: { caseSensitive: true }` running it on `/users/LOGIN`, and an adapter reporting exact matching for contrast; `forRoutes("*")` under a global prefix running once for `/api`, `/api/` and below on every Nest; the core's `/api$` entry alone serving `/api/` only on 12.2.0. Gated on the core's behaviour, never a version string, with `skipped:` lines naming the version |
| [`route-options.ts`](./02-http-adapter/route-options.ts) | Nest 12's `routeResolutionStrategy` and `routeConflictPolicy`, asserted: `"declaration"` (`/users/:id` declared first takes `/users/me`, `*path` takes `/files/readme`) against `"specificity"` (literal, then parameter, then wildcard; a tie such as `@All()` before `@Get()` keeping declaration order), @bunnery/common's `router: { routeSpecificity: true }` ranking differently; `duplicate` and `shadow` at `"off"`, `"warn"` (one warning each, the first route winning) and `"error"` (`app.init()` rejecting with one `RouteConflictException` listing every conflict), and a shadow the sort resolves not reported. On Nest 11, which ignores both options, it checks that they change nothing and prints a `skipped:` line. See the package README's [NestJS 12](../../packages/nest/README.md#nestjs-12) |
| [`security.ts`](./02-http-adapter/security.ts) | asserted: from Nest 12.1, `useSecurityHeaders()` and `enableCsrfProtection()`'s `403` carrying the security headers, CORS and an earlier middleware's header, answered before the body is read (a malformed or oversized body gets the `403`, not `400`/`413`), served and through `adapter.fetch()`, and `request: { deferBody: false }` reading the body first again (below 12.1 those checks sit out on a `skipped:` line); on every Nest, a middleware's `next(err)` and a body the body parser refused answered on the response CORS and the middleware marked, and a `StreamableFile` whose source fails before its first byte answered by Nest's `errorHandler` (`400`) or a `setErrorHandler()`. See the package README's [Security headers and CSRF protection](../../packages/nest/README.md#security-headers-and-csrf-protection) |
| [`shutdown.ts`](./02-http-adapter/shutdown.ts) | asserted: `app.close()` draining a slow request while a new one gets `return503OnClosing`'s `503`, `Connection: close` (Nest 12, which calls `beforeClose()`; on Nest 11 a `skipped:` line and its `200` checked), the hooks' requests answered without the option, `forceCloseConnections: true` cutting the request in flight, `adapter.beforeClose()` by hand and `listen()` again clearing it, `listen()` rejecting a port out of range with a `RangeError`, and a unix socket path (`http+unix://` URL, `address()` the path or an `AddressInfo`, the socket file removed). See the package README's [`listen()` and `close()`](../../packages/nest/README.md#listen-and-close) |
| [`responses.ts`](./02-http-adapter/responses.ts) | asserted, served: an `HttpException` with status `0` or `NaN` (Nest 12 applies it and answers `500`; Nest 11 skips it, gated on a core capability), a `StreamableFile`'s source destroyed when the client leaves mid-download or before the handler returned it, and a handler that `write()`s then throws ending its stream with what was written (before Nest 12.8.0) or cut after it (12.8.0 on, gated on a core capability). See the package README's [Responses](../../packages/nest/README.md#responses-redirect-streamablefile-render) |
| [`hooks.ts`](./02-http-adapter/hooks.ts) | asserted: `setOnRequestHook` running before middleware and routes, `done(error)` reaching Nest's exception layer; `setOnResponseHook` seeing a route's, Nest's 404, a middleware error's and a refused body's status; `addBeforeWriteHook`'s `phase`, `status` and `body.kind`, a throw refusing a redirect with Nest's `500` that keeps CORS but not `Location`, phase `"error"`, and its remover. See the package README's [Instrumentation hooks and response checks](../../packages/nest/README.md#instrumentation-hooks-and-response-checks) |
| [`pipeline.ts`](./02-http-adapter/pipeline.ts) | guards, pipes (built-in ones, a global one, and @bunnery/nest's `StandardSchemaPipe` over a `toStandardSchema` function, its 400 answered by the app's `HttpException` filter), exception filters and interceptors on Bun; error and not-found handlers. Validation in full is in [`07-validation`](#07--validation) |
| [`adapter-options.ts`](./02-http-adapter/adapter-options.ts) | adapter options, `enableCors`, static assets, body parsing and raw bodies, the logger, `fetch()` without a socket (asserted: `adapter.fetch(new Request(url, { signal }))` rejected with the abort's reason while a controller is still working), `close()`; a named child of a Nest `Logger` with its own context printing once, under that context |
| [`express-parity.ts`](./02-http-adapter/express-parity.ts) | Express 5 parity from a Nest app: `@Get()` answering `HEAD`, `MiddlewareConsumer` middleware calling `next()` from a timer or I/O callback, the request timeout (a middleware that never calls `next()`, an `async` controller method that never settles, each Nest's 408), and `server.routes` native routes ahead of Nest; async Nest middleware and controllers, an `@Sse()` stream's first event arriving early, `rawBody` unset on a GET and exact on a POST (a served-shaped JSON POST included), and without `rawBody` the body still parsed with no bytes kept; redirect bodies by `Accept` (plain, HTML, empty) with `Vary: Accept`, `Content-Length` and a percent-encoded `Location`, `res.redirect(301, url)` beside `res.redirect(url, 301)`, `@Controller({ host })` with a port, the bare static prefix's 301, `clearCookie()` expiring at the epoch, invalid JSON's 400 body; and four deliberate differences from Express (no default `ETag`, `text/plain` strings, a nested `req.query`, a `.tsx` view with no engine), each tied to the package README's [Known differences](../../packages/nest/README.md#known-differences-from-nestjsplatform-express) |
| [`request-timeout.ts`](./02-http-adapter/request-timeout.ts) | asserted: a controller that never answers cut short by `new BunHttpAdapter(ms)` with Nest's `408` JSON (`{ message: "Request Timeout", statusCode: 408 }`), then shaped by a global exception filter into a `503` with `Retry-After` and the API's own body, the filter telling the adapter's timeout (`isRequestTimeoutError(exception.cause)`) from a `RequestTimeoutException` a controller threw. See the package README's [The request timeout](../../packages/nest/README.md#the-request-timeout) |
| [`views.ts`](./02-http-adapter/views.ts) | `@Render()` and `res.render()` with a view engine: `setBaseViewsDir`, `setViewEngine`, `engine(ext, fn)`, `setLocal`, `set("views" \| "view engine")`; `<name>.<ext>` and `<name>/index.<ext>` lookups; locals merged app → `res.locals` → handler; a `status` local not setting the code; `HEAD`; a missing view, no engine, and an extension nothing renders, each Nest's 500. See the package README's [Views](../../packages/nest/README.md#views-render-and-resrender) |
| [`undecodable-bodies.ts`](./02-http-adapter/undecodable-bodies.ts) | a JSON body that does not parse: refused before any guard with Nest's 400 by default; with the adapter's `router: { acceptUndecodableBody: true }` the guard runs first (403) and the controller reads `req.bodyDecodingError` through `@Req()` to answer its own 400, served and through `adapter.fetch()`; a @bunnery/common `BunRouter` built with the option and mounted with `adapter.use()` authorizing first while a controller beside it is still refused; an over-cap body still a 413 before the guard. See the package README's [Error handling](../../packages/nest/README.md#error-handling) |
| [`listen-and-bodies.ts`](./02-http-adapter/listen-and-bodies.ts) | asserted: `listen(port)` with no hostname binding `127.0.0.1` and, in a process that looks containerised (`KUBERNETES_SERVICE_HOST` set), logging one line naming `listen(port, "0.0.0.0")`, once per process; `listen(0, "0.0.0.0")` binding every interface with no line; development mode off by default; an `addBeforeWriteHook` seeing a route's sent `Response` as `{ kind: "response", value: native }`, its in-place header written and the route's own `Response` unchanged; XML cut off inside a start tag or with no element refused `400` before the route, elements left open closed at the end and reaching it; HTTPS from Nest's `httpsOptions` (mapped onto `Bun.serve`'s `tls`, a `pfx` refused when `listen()` runs, both forms at once refused) or from the adapter's `server: { tls }`, with `getUrl()` saying `https` on Nest 12.3 and later |
| [`per-route-parsing.ts`](./02-http-adapter/per-route-parsing.ts) | `consumer.apply(requestParsing({ ... })).forRoutes(...)` for query, cookie and body parsing per route; raising one route's body cap with the adapter's `deferBody` and `bodyParser: false`, and what happens without either; invalid JSON answered 400 by Nest's default body parser, with `deferBody`, and served. See the package README's [Per-route parsing with `requestParsing()`](../../packages/nest/README.md#per-route-parsing-with-requestparsing) |

### 03 — File uploads

| File | Shows |
|---|---|
| [`interceptors.ts`](./03-file-uploads/interceptors.ts) | `FileInterceptor`, `FilesInterceptor`, `FileFieldsInterceptor`, `AnyFilesInterceptor`, `NoFilesInterceptor`, `@UploadedFile(s)`, memory and disk storage, multer-style options with no `storageType` (`{ dest }` is disk, `{ limits }` memory, its `fileSize` a 413 once the interceptor parses), upload errors, a disk file `ParseFilePipe` refuses removed from Nest 12.2.0 (kept before it, and kept on every Nest when the handler throws), `detectFileType: false` in the adapter's multipart opts leaving `validatedMimeType` unset |
| [`module-options.ts`](./03-file-uploads/module-options.ts) | `MulterModule.register()` and `registerAsync()` (`useFactory` with `inject`, `useClass`, `useExisting`) from `@bunnery/nest`, and platform-express's own `MulterModule` providing the same `MULTER_MODULE_OPTIONS` token, asserted by where each upload lands: the module's `{ dest }` with no `storageType`, the route's options winning, a module `storageType: "custom"` storage, a route's `dest` replacing it from Nest 12.2.0 (the module's storage winning before), and a storage without `storageType` failing the bootstrap. See the package README's [Module-level options](../../packages/nest/README.md#module-level-options-multermodule) |
| [`removal-errors.ts`](./03-file-uploads/removal-errors.ts) | a `"custom"` storage whose `removeFile` rejects, behind `FileInterceptor`, asserted: the handler's status and body arrive before the removal settles; the failure logged through `app.useLogger()` as `error("Removing an upload's stored files failed", <stack>)` with the context `BunFileInterceptor`; no `unhandledRejection`, and later requests still served, over the socket and through `adapter.fetch()`. See the package README's [File upload interceptors](../../packages/nest/README.md#file-upload-interceptors) |

### 04 — WebSockets

| File | Shows |
|---|---|
| [`gateway-basics.ts`](./04-websockets/gateway-basics.ts) | lifecycle hooks, `@MessageBody`, `@ConnectedSocket`, `WsResponse` vs a plain return, Promise and Observable replies, `@Ack` |
| [`message-formats.ts`](./04-websockets/message-formats.ts) | every packet type on the wire, binary frames, malformed and unroutable frames, exceptions |
| [`adapter-options.ts`](./04-websockets/adapter-options.ts) | the `websocket` option and `onUpgrade`, auth on upgrade, headers and data on the 101, client data, namespaces, gateway ports, broadcasting, a standalone adapter |
| [`custom-adapter.ts`](./04-websockets/custom-adapter.ts) | subclassing the adapter and wiring it with `app.useWebSocketAdapter` |
| [`validated-gateway.ts`](./04-websockets/validated-gateway.ts) | `@ValidateMessage` (payload + ack), `@Emits` (checked, typed emits), `TypedSocket`, the `VALIDATION` exception frame |
| [`shared-path-and-data.ts`](./04-websockets/shared-path-and-data.ts) | asserted: two gateways on one `path` with no `namespace` sharing their connections (one socket seen by both, each answering its own message), and `setWebSocketUpgradeData()` giving each connection its own copy (one client's `client.data.custom` list growing alone, the next starting empty, the router's object unchanged) |

### 05 — The jobs API module

| File | Shows |
|---|---|
| [`module.ts`](./05-jobs-api/module.ts) | `BunJobsApiModule.forRoot` from `@bunnery/nest/jobs`, `@InjectJobsApi()`, authorized requests against the mounted routes, and what `app.close()` closes |
| [`encrypted-socket.ts`](./05-jobs-api/encrypted-socket.ts) | The live events encrypted: `BunJobsApiModule.forRootAsync()` injecting `BunJobs` and `DECRYPTOR` (from `EncryptionModule.forRoot()` in its `imports`) for `websocket.encryption`; `/meta` saying so, a plain client `400 UNSUPPORTED_SUBPROTOCOL` at the upgrade, and the encrypted socket opening and closing `1008` on a first message that is not a hello (`modules/`) |

### 06 — The jobs UI

| File | Shows |
|---|---|
| [`mount.ts`](./06-jobs-ui/mount.ts) | `jobsUi()` from `@bunnery/ui/jobs` over the API `BunJobsApiModule` built (`app.get(BUN_JOBS_API)`), mounted with `adapter.use()` (no cast) and served with and without a socket, a page `authorize` sharing the API's session, and what a global prefix does not touch. More in [`../ui/jobs`](../ui/jobs) |

### 07 — OpenAPI

| File | Shows |
|---|---|
| [`swagger-module.ts`](./08-openapi/swagger-module.ts) | `@nestjs/swagger` on `BunHttpAdapter`, asserted: a DTO-class `@Body()` and `@ApiResponse()` scanned into the document, `SwaggerModule.setup("api", …)` answering the JSON document, the UI page with and without the trailing slash and the UI's own bundled assets over a real socket, a mutating route beside the docs, and the controls (an adapter-registered route served but undocumented, a changed `DocumentBuilder` title visible). Skips with a `skipped:` line where `@nestjs/swagger` is not installed. See the package README's [OpenAPI with `@nestjs/swagger`](../../packages/nest/README.md#openapi-with-nestjsswagger) |

### 09 — AsyncAPI

| File | Shows |
|---|---|
| [`gateway-docs.ts`](./09-asyncapi/gateway-docs.ts) | `gatewayAsyncApi(app)` end to end: a booted app's gateways discovered from their Nest metadata (path + namespace → the channel, a `@WebSocketGateway(port)` → its server), every documented payload the socket.io `EVENT` envelope with the `@ValidateMessage` schema at `data[1]` (an undecorated handler documenting `{}` — the control), the declared `ack` as the `reply`'s ACK packet, the `@Emits` map and the fixed CONNECT/DISCONNECT/ERROR/exception frames as the send operations, and the document served through @bunnery/common's `docsRouter` with the AsyncAPI viewer page. Skips with a `skipped:` line where `@nestjs/websockets` or zod is not installed |

### 07 — Validation

| File | Shows |
|---|---|
| [`standard-validation.ts`](./07-validation/standard-validation.ts) | BunValidate's Nest pipes and filter, asserted: `StandardValidationModule` registering the global `StandardValidationPipe` and `ValidationExceptionFilter`; a `SchemaDto` body reaching the handler as the schema's output (`z.coerce.number()` a `number`, `z.coerce.date()` a `Date`, not a class instance); `StandardSchemaPipe` on `@Query("page")` and `@Param("id")` (issues `{ target, message, path }` naming the part and prefixed with the key); the filter's `{ error, issues }` over HTTP, invalid JSON keeping Nest's 400; prototype-pollution keys stripped before a yup schema runs (`stripProtoKeys`: by default Nest 12's rule, `__proto__` and `prototype` gone, and `"minimal"` keeping the `prototype` field), where yup would otherwise answer 500; in a gateway, `@UseFilters(ValidationExceptionFilter)`'s `exception` event `{ status, code: "VALIDATION", issues }` and Nest's `Internal server error` without it, `@UsePipes(...StandardValidationModule.gatewayPipes())` for a `SchemaDto` message (`[]` on Nest 12, where global pipes reach gateways, the pipe's class on Nest 11), checking it once on both, so a type-changing schema hands the handler a `Date`, and a plain `@UsePipes(StandardValidationPipe)` as the pitfall (on Nest 12 the schema runs twice and refuses every such message); with no filter, Nest's own 400 body and an app filter reading `.issues`; `forRoot({ messages: "generic" })` wording the global pipe's issues and a gateway's under `gatewayPipes()` on both majors, not a `StandardSchemaPipe`'s, and a bad option a `TypeError`; in a TCP microservice (port 0, no broker), a refused `SchemaDto` payload failing the client's `send()` with `{ status: "error", statusCode: 400, code: "VALIDATION", message, issues }`; on Nest 12, its own `@Body({ schema })` and `StandardSchemaValidationPipe` beside ours (a `skipped:` line on Nest 11). See the package README's [Validation](../../packages/nest/README.md#validation) |

### 10 — Option tours

The examples above *show* behaviour. A tour **asserts** it: each exercises
every option of one part of the API and checks what happens with
[`shared/check.ts`](./shared/check.ts). A failed check fails the script, so
`bun run-all.ts 10` is a test of every option.

| File | Covers |
|---|---|
| [`http-adapter-options.ts`](./10-options/http-adapter-options.ts) | every `BunHttpAdapter` method and option inside a Nest application, including the view methods (`setBaseViewsDir`, `setViewEngine`, `engine`, `setLocal`, `set`/`enable`/`disable`, `render` with a `status` local), `redirect()`'s body, `parseQuery`/`parseCookies` options, `router.caseSensitive` (`false` by default, as on platform-express; `true` opting in to exact case), `server.routes`, and `etag: "weak"` overruled per route from a controller (`@Res({ passthrough: true }) res.setEtag(false)`, `res.etag = "strong"`), a JSON body and a 413 answered alike served and through `fetch()`, a bad `parseBody` coding failing at construction, `closeDrainTimeout` (a bad value a `RangeError` at construction, the 10 s default waiting for a request in flight, `0` cutting it, a 1.5 s cap cutting one that never ends), `setRequestOpts()` and `requestParsing()` before Nest starts, and `router: { acceptUndecodableBody: true }` routing bad JSON (left unset, a 400 before routing) |
| [`interceptor-options.ts`](./10-options/interceptor-options.ts) | every file interceptor and its options; `MulterModule.register({ limits: { files: 1, fileSize: 1000 } })` under a route's `fileSize: 8` (the route's 413, the module's `files` kept on Nest 12 and replaced on 11), and `mergeUploadOptions()` itself |
| [`websocket-adapter-options.ts`](./10-options/websocket-adapter-options.ts) | every WebSocket adapter method, option and message type; flow control as platform-ws 12.2.0: `maxConcurrentMessages` (the rest wait in order, the client unread meanwhile), `maxSendBufferSize` (a client reading none of a flood terminated) and the `backpressureLimit` it sets; a throwing exception filter's `ERROR` packet; on Nest 12.2.0, an exception resent without an unserialisable `cause` |
| [`jobs-api-module-options.ts`](./10-options/jobs-api-module-options.ts) | every `BunJobsApiModule` option, a malformed JSON body (the API asks `authorize`, then answers its own 400 `INVALID_JSON` or 403; a controller beside it keeps Nest's 400), and the rules for sharing a server between its live-events socket and a gateway |

### 11 — The cache module

`@bunnery/nest/cache`: `@bunnery/cache` as a Nest module with
caching decorators for service methods. Asserted with
[`shared/check.ts`](./shared/check.ts), like the tours.

| File | Shows |
|---|---|
| [`module-and-decorators.ts`](./11-cache/module-and-decorators.ts) | `BunCacheModule.forRoot` (a global cache the module creates and owns) and a named `forRootAsync` (`inject` + `useFactory` returning `{ cache }`, one the module never closes); `@InjectCache()` and `@InjectCache("reports")` and `getCacheToken`; `@Cacheable` (two calls, one run; ten concurrent calls, one run); `@CacheEvict` by tag; `@CachePut` keyed by an id the method assigns, then a `@Cacheable` hit; `unless` (returned, not stored); a template key `"page:{0}:{1.size}"`; `CacheNotReadyError` before the application starts and after it closes; at `app.close()` the owned cache closed once and the passed-in one not |
| [`interceptor.ts`](./11-cache/interceptor.ts) | `BunCacheInterceptor` on a controller with `@CacheTTL`: `MISS` then `HIT` (handler run once, an `Age`), an `ETag` and a `304`, a `POST` dropping the path's entry; `@CacheKey` (one entry for every query string), `@CacheTags` with `cache.invalidateTags()`, `@NoCache` on one route, exceptions never stored; a guard in front (403 for a request without the token even with the entry stored, because the interceptor runs after guards); the TTL fallback (no `Cache-Control` takes the cache's `ttl`, `max-age` keeps its own, `private` is not stored); `BunCacheInterceptor.with({ cache: "pages", varyBy })` on a named cache; `staleWhileRevalidate` (`STALE`, then a replayed, refreshed answer); `@nestjs/cache-manager`'s key and TTL only where that package resolves (it is not a dependency here, so the checks print a `skipped:` line) |
| [`idempotency.ts`](./11-cache/idempotency.ts) | `@Idempotent()` with `BunIdempotencyInterceptor` as a global `APP_INTERCEPTOR`: a retry replays the first answer (`Idempotent-Replayed: true`, handler run once); `scope` reads the user a guard set (another user's same key runs anew, no user `401`); `422 idempotency-key-reused`, `required: true`'s `400 idempotency-key-missing`, `409 idempotency-key-in-flight` with `Retry-After`; Nest's 400 and `@Validate`'s 400 kept and replayed, a 503 released; `@Idempotent({ scope: "global", cache: "keys" })` on a named cache and its warning; an unmarked route passing through; without `BunCacheModule`, `CacheNotReadyError` and the handler not run; `@Idempotent({})` a `TypeError`. Modules in `11-cache/modules/` |
| [`cookies.ts`](./11-cache/cookies.ts) | `BunCacheInterceptor.with({ ignoreCookies })`: a request with only consent or `_ga` cookies stored and shared like a cookie-less one, a session cookie reading the shared entry but its own answer `UNCACHEABLE`; `with({ varyBy: ["cookie"] })` caching a session per cookie value (ignored cookies left out of the key); `@Header("Vary", "Cookie")` stored once per cookie value; a bad `ignoreCookies` list a `TypeError` when the class is made |

### 12 — Typed client

A Nest controller app on `BunHttpAdapter` and [`@bunnery/client`](../../packages/client)
typed from it. (The number 09 is taken by the AsyncAPI folder, so this is 12.)
`helpers/app.ts` is the app (a `UsersController` with `@Validate`,
`@Describe` and `@Invalidates`, a `ChatGateway` with `@ValidateMessage` and
`@Emits`, and options to mount `DevTypesModule` and `liveInvalidation()`),
`helpers/chat.shared.ts` the browser-safe maps both the gateway's decorators
and the client import, and `helpers/api.gen.ts` / `helpers/api.zod.gen.ts` the
committed output of `bun-client generate --module helpers/app.ts`;
`run-all.ts` skips `helpers/`. Each file has `// @ts-expect-error` lines, calls
the compiler must refuse, proved by `bun scripts/typecheck.ts`. Run them from
this directory: Bun reads the decorator options from the working directory's
`tsconfig.json` (oven-sh/bun#28605).

```bash
bun run gen:client     # rewrite helpers/api.gen.ts and helpers/api.zod.gen.ts
bun run check:client   # the same with --check: exit 1 when they are stale
```

| File | Shows |
|---|---|
| [`controller-client.ts`](./12-typed-client/controller-client.ts) | the controllers' metadata as the client's types: `generate --check` passing on the committed files, `api.op.getUser()` from `@Describe({ operationId })`, a 404's `error.code` narrowed to the literal `"NOT_FOUND"` by `errors: ["NOT_FOUND"]`, the generated zod module as the client's `schemas` (an empty name refused before it is sent, the controller never running), the same body refused by the controller's `@Validate` with a 400 when the client's checks are off (an `UnexpectedStatusError`, the status being undeclared), and four calls the compiler refuses |
| [`dev-types.ts`](./12-typed-client/dev-types.ts) | `DevTypesModule.forRoot({ enabled: true })`: the token file written on `listen()` and removed by `close()`, the endpoint's 404 without the bearer token, the documents with their hash as `ETag` and a `304`, and `generate --url … --token-file` writing the committed route map and zod module byte for byte. `bun-client watch` follows the same endpoint but runs until a signal, so it is described, not started |
| [`gateway-channel.ts`](./12-typed-client/gateway-channel.ts) | a gateway's typed channel through the `"bun-nest"` codec: `request()` resolving the handler's ack typed by `@ValidateMessage`'s `ack` schema, an `@Emits` event as a typed push and a data-less event, opened from the generated descriptor (no `codec` option) and from the shared maps; a payload refused by the client before the write, and, with the client's checks off, by the gateway's `ValidationExceptionFilter` as a `ChannelError` on `$error`; four sends the compiler refuses |
| [`invalidates.ts`](./12-typed-client/invalidates.ts) | `@Invalidates("user:{id}", "users")` with `liveInvalidation()` mounted first: another client's PATCH refetching this client's observed queries (the server counting the subscriber topics), a handler that throws (a 404) publishing nothing, and the tags documented in the manifest so the client's own `q.mutation()` invalidates by them |

### 13 — Client IP behind proxies

| File | Covers |
|---|---|
| [`client-ip.ts`](./13-trust-proxy/client-ip.ts) | `trust proxy` in a Nest app: off by default, `app.set("trust proxy", "loopback")` for `@Ip()`, `req.ips`, `req.protocol` and `@Controller({ host })` against the forwarded host, `behindCloudflare({ via })` reading `CF-Connecting-IP` only from a chain that checks out, and a gateway client's `client.data.ip` |

### 14 — Throttling

`BunThrottlerModule` and `BunThrottlerGuard` (`@nestjs/throttler` 6's API
over @bunnery/common's `throttle()`) and the adapter's `throttle` option.
Asserted with [`shared/check.ts`](./shared/check.ts), like the tours.

| File | Shows |
|---|---|
| [`throttling.ts`](./14-throttle/throttling.ts) | on a served application: a default throttler per route per client with `headers: "legacy"` (`X-RateLimit-*`, the sixth request a `429` with `@nestjs/throttler`'s body and `Retry-After`, the refusal logged by `logLimited` without the address); two instances sharing one count through `cacheThrottleStore(cache)` from `@bunnery/nest/cache`; a service token exempt from the default throttler by its `skipIf` while a strict route (`@SkipThrottle()` plus a `@Throttle()`-declared throttler) still counts it; a sign-in route with two `@Throttle()`-declared limits, one keyed on address and account, one on the address; `@SkipThrottle()` on a health check; the adapter's `throttle` option counting 404s ahead of Nest and answering @bunnery/common's problem document; a bare-number `ttl` failing the boot, and the boot check logging a forgotten guard. See the package README's [Throttling](../../packages/nest/README.md#throttling) |
| [`refunds.ts`](./14-throttle/refunds.ts) | what counts, through `adapter.fetch()`: `@Throttle({ default: { skipSuccessfulRequests: true, skipFailedRequests: false } })` on a sign-in counting failures only, over the module's `skipFailedRequests` (an export's `500`s and refusals given back); the module's `requestWasSuccessful` counting a `404`; a `@Throttle()`-declared throttler whose `limit` depends on the plan; a non-boolean flag failing the boot |

### 15 — Jobs in Nest

`BunJobsModule` and the decorators on `@bunnery/nest/jobs`: producers,
consumers, the Nest pipeline around a job, events, schedules, runners, summoned
workers, testing and health. Each file runs in an application context and asserts
with [`shared/check.ts`](./shared/check.ts). Most use the memory driver and no
socket; the file table says where one does not (the file driver in a temporary
directory, SQLite, a child process, or a listening port 0). `helpers/` holds what
the examples share or spawn (`outcomes.ts`, the other process of `events.ts`,
`summoned.ts` and `off-thread.ts`), which `run-all.ts` skips. Run them from this
directory: decorators on parameters need the working directory's
`tsconfig.json` (oven-sh/bun#28605). See the package README's
[Jobs](../../packages/nest/README.md#jobs-bunjobsmodule).

| File | Shows |
|---|---|
| [`ecs-run-task.ts`](./15-jobs/ecs-run-task.ts) | `ecsRunTask` on a `registerQueue` summon policy, against a local stand-in for the ECS API: a waiting job and a forced check through `@InjectSummonController` sending one `RunTask` whose `clientToken` is the attempt id; Fargate's declared microVM meeting `requireIsolation: "microvm"`; EC2 capacity (a container) stopping the boot with a `ConfigError`; and an env RunTask cannot carry (9,000 characters) stopping the boot with `The summoner refused this policy: …` |
| [`lambda-invoke.ts`](./15-jobs/lambda-invoke.ts) | `lambdaInvoke` on a `registerQueue` summon policy, against a local stand-in for Lambda's invoke: a waiting job and a forced check through `@InjectSummonController` sending one `Event` invoke whose payload carries the attempt id and asks for `in-invocation`; and a policy with `env` stopping the boot with `The summoner refused this policy: …`. The function's handler is the plain example's |
| [`fly-machines.ts`](./15-jobs/fly-machines.ts) | `flyMachines` on a `registerQueue` summon policy, against a local stand-in for the Machines API: a waiting job and a forced check through `@InjectSummonController` starting the pool's stopped Machine under a lease, then releasing it; and a policy with `env` stopping the boot with `The summoner refused this policy: …`. `"create"` mode is the plain example's |
| [`cloud-run-job.ts`](./15-jobs/cloud-run-job.ts) | `cloudRunJob` on a `registerQueue` summon policy, against a local stand-in for the Cloud Run Admin API: a waiting job and a forced check through `@InjectSummonController` call `jobs.run` once, with the summon arguments as the container's `args` and `maxLifetime` as the task's timeout (`1800s`); a `maxLifetime` over Cloud Run's 168-hour cap stops the boot with a `ConfigError` |
| [`cloud-run-worker-pool.ts`](./15-jobs/cloud-run-worker-pool.ts) | `cloudRunWorkerPool` on a `registerQueue` summon policy, against a local stand-in for the Cloud Run Admin API's worker pools: `summonStaticArgs()` on the injected context gives the pool's deployed arguments; a waiting job and a forced check through `@InjectSummonController` send one `PATCH` setting the manual instance count to 1 with the pool's `etag`; a pool deployed for another policy is refused as `misconfigured` and its count left alone |
| [`aca-job.ts`](./15-jobs/aca-job.ts) | `acaJob` on a `registerQueue` summon policy, against a local stand-in for Azure Resource Manager: a waiting job and a forced check through `@InjectSummonController` read the job and call `jobs/start` once, the summon arguments after the container's own `args`; a job with two containers and no `container` option fails the attempt and starts nothing |
| [`render-job.ts`](./15-jobs/render-job.ts) | `renderJob` on a `registerQueue` summon policy, against a local stand-in for Render's REST API: a waiting job and a forced check through `@InjectSummonController` create one Render job, its `startCommand` the command then the summon arguments as plain words; a policy with `env` stops the module from starting, and nothing is created |
| [`ssh-systemd-run.ts`](./15-jobs/ssh-systemd-run.ts) | `sshSystemdRun` on a `registerQueue` summon policy, through a stand-in `ssh` client that records its arguments: a waiting job and a forced check through `@InjectSummonController` make one `ssh` call with strict host-key checking, whose remote command is `systemd-run --user --unit=bun-jobs-…` with `RuntimeMaxSec`, the env as `-E`, then `bun`, the entry and the summon arguments; with `forcedCommand: true`, a JSON env stops the module from starting, and nothing is sent |
| [`summon-at-capacity.ts`](./15-jobs/summon-at-capacity.ts) | a `registerQueue` summon policy whose summoner answers `at-capacity`, read through `@InjectSummonController`: with a job waiting, a forced check's outcome `at-capacity` (detail `AccountUnitLimit`) at no cost (no failure, the budget's attempt given back, no backoff, the circuit closed) and `capacityUntil` the provider's `retryAfterMs` ahead; the next check skipped as `at-capacity` with no call; `reset()` clearing the wait |
| [`summon-lookup.ts`](./15-jobs/summon-lookup.ts) | a shared unit in `BunJobsModule.forRoot`'s `summon` option on a provider with `passes: "lookup"`: `summonStaticArgs(jobs, "media")` on the injected context (no id, both queues in order, `--bun-jobs-summon-lookup=1` last); a forced check whose request is those plus its id; a second application, the unit, built without `summon`, finding that attempt with `lookupSummon(jobs, staticArgs)` (`until-stopped`, both queues); a unit of another kind finding nothing |
| [`summon-isolation.ts`](./15-jobs/summon-isolation.ts) | `requireIsolation` on a `registerQueue` summon policy, checked when the module starts: a provider declaring a microVM per job with no egress meeting `{ boundary: "gvisor", perJob: true }`, `@InjectSummonController`'s `status()` showing the declaration and the requirement; `localCompute` (no isolation declared) stopping the boot with a `ConfigError` naming the missing `"container"` boundary; and the same `localCompute` booting under `"none"` |
| [`producers.ts`](./15-jobs/producers.ts) | `BunJobsModule.forRoot` and `registerQueue`; `@InjectQueue("emails")` and `@InjectBunJobs()` (the same objects as the class and `getQueueToken`); a job stored `waiting` with the queue's `defaultJobOptions` and a job's own `attempts` winning; a typed `@QueueToken` class injected by type, with `@ts-expect-error` lines for a wrong payload and an undeclared name, and at run time only the queue's `schema` refusing the payload (an undeclared name is not refused) |
| [`consumers.ts`](./15-jobs/consumers.ts) | `@Processor` on a service with an injected dependency, an ordinary method and three `@Process(name)` methods (`(job, ctx)` and `@JobData()` styles); a name nobody handles dead at once after one of five attempts; `app.close()` waiting for a job in flight, and that job completing |
| [`pipeline.ts`](./15-jobs/pipeline.ts) | a guard denying a job (dead at once as `JobForbiddenError`, `getType()` `"bun-jobs"`); `StandardSchemaPipe` on `@JobData()` refusing bad data (dead at once, the pipe's exception as `cause`); an interceptor reshaping results; a filter returning a value completing the job; `UnrecoverableOn`; an unfiltered error retried to exhaustion; `onDenied: "retry"` turning a denial into three attempts |
| [`boot-refusal.ts`](./15-jobs/boot-refusal.ts) | a class guard on a `useFactory` processor refused at boot with a `ConfigError` (it would otherwise run the job unguarded), with controls: a plain class provider and an instance guard both boot and deny |
| [`validation.ts`](./15-jobs/validation.ts) | a schema on the queue refusing a bad payload at `add()` with nothing written; `StandardSchemaPipe`, `@JobData({ schema })` and a `SchemaDto` under the global `StandardValidationPipe` each ending a bad payload dead after one of three attempts, with the issue's `target` `"body"` and `path`; a transforming schema giving the handler a number; the processor's own `schema` killing a bad job another producer added; `onInvalid: "retry"` making two attempts |
| [`app-guard.ts`](./15-jobs/app-guard.ts) | a global `APP_GUARD`: an HTTP-only guard breaking a job (the control, dead after three attempts), the `getType() !== "http"` idiom guarding the route and leaving jobs alone, and a guard applying to jobs by `getType() === "bun-jobs"` (a denied job dead at once, with code `JOB_FORBIDDEN`) |
| [`request-scope.ts`](./15-jobs/request-scope.ts) | `scope: Scope.REQUEST`: a fresh processor per job with `REQUEST` the job (`isBunJob`); a singleton needing a request-scoped provider per job too; a durable `ContextIdStrategy` building two `Tenant`s for three jobs of two tenants, against three with no strategy |
| [`registry.ts`](./15-jobs/registry.ts) | `@DefineJob`: `jobs.now()` and `jobs.run().in()` reaching the method with the definition's `attempts` and `backoff`, a per-call option winning, an undefined name refused with @bunnery/jobs' `ConfigError`, a name defined twice failing the boot |
| [`typed-context.ts`](./15-jobs/typed-context.ts) | a typed `class AppJobsContext extends BunJobs<AppJobs> {}` borrowed with `forRoot({ jobs, token: AppJobsContext })` and no cast, injected by its class (the same instance as the class `BunJobs`) with a live `@ts-expect-error` on a wrong payload that, forced past the compiler, runs since `welcome` has no schema; a `@DefineJob("audit")` name the map does not declare defined by `jobs.defineByName()` beside the typed one, run from the registry queue, its `schema` refusing a bad add with `JobDataValidationError` |
| [`events.ts`](./15-jobs/events.ts) | on the file driver, two processes: `@OnWorkerEvent` (plain and `completed:welcome`), `@OnQueueEvent`, `@OnJobsEvent` and `@InjectJobsNotifier`; a listener that throws logged and harmless; a child adding a job with `publishEvents: false` not heard and one with `true` heard (`subscribe: true` on the queue hears it too); the boot's one `publishEvents is off` warning |
| [`cron.ts`](./15-jobs/cron.ts) | `@Cron` and `@Every` on two instances of one file-driver backend: no occurrence run twice, every `@Every` `runAt` on the epoch grid, with the control that a series name per instance does run twice; an undeclared series warned about and `pruneSchedules` removing only it; a bad cron, zone and interval failing the boot |
| [`runners.ts`](./15-jobs/runners.ts) | `registerRunner` (in-process), `@InjectRunner` the manager's runner, `@OnRunnerEvent` hearing `finished` with the result and `failed` with the error, `autoStart: false` and `BunJobsLifecycle.start()`/`stop()`, `app.close()` stopping it, a listener naming a missing runner failing the boot |
| [`summoned.ts`](./15-jobs/summoned.ts) | on SQLite: `registerQueue` with a `localCompute` summon policy and `@InjectSummonController`; `check()` starting a child that runs `runSummonedApplication`, completes the job through DI in another process, runs `onModuleDestroy` before exiting 0 and leaves another queue's job waiting; a process that was not summoned refused |
| [`off-thread.ts`](./15-jobs/off-thread.ts) | `registerWorker` with a `child-process` target and a processor file using `createProcessorContext`: the job runs in another process, the service is resolved with its dependency, the context is built once; a `@Processor` with another target refused at boot |
| [`remote-executor.ts`](./15-jobs/remote-executor.ts) | `BunRemoteExecutorModule` and `@RemoteHandler` through `adapter.fetch()`: signed invokes completing through DI and parameter decorators, unsigned and wrong-key requests 401 without running the handler, a guard or pipe denial `failed-fatal`, a thrown error `failed`, an unknown name `handler-not-found`, the health routes and a controller beside it |
| [`remote-executor-drain.ts`](./15-jobs/remote-executor-drain.ts) | `drainOnShutdown` and the injected `BunRemoteExecutorHost` with a real remote worker: `readiness()` ready then busy, `drain()` from a controller (the running job finishes, the next waits for another executor with no failure counted, `/readyz` 503 draining), `app.close()` waiting for the running job, and the option's refusal |
| [`remote-executor-own-port.ts`](./15-jobs/remote-executor-own-port.ts) | `BunRemoteExecutorModule.forRoot()` without `path` and `BunRemoteExecutorHost.executor()` on `serveHttp()`: a remote worker's job run on an internal port while the public adapter answers 404 for the protocol, the same module on `createApplicationContext()` with no adapter, `executor()` before bootstrap a `ConfigError`, `drainOnShutdown` draining it (`/readyz` 503), and a `path` without an adapter refused |
| [`worker-gateway.ts`](./15-jobs/worker-gateway.ts) | `BunJobsGatewayModule`: `forRootAsync` building the gateway from `BunJobsModule`'s context (`inject: [BunJobs]`), an executor dialling `/jobs-gateway/queues/reports` and the job run; `@InjectWorkerGateway()` in a controller reading `gateway.info`; `app.close()` draining (the job in flight completed, `info.closed`); `forRoot({ gateway })` serving `/healthz` on the application's server; and `attachWebSocket: false` as the negative control, where the dial finds no route |
| [`remote-runner.ts`](./15-jobs/remote-runner.ts) | `registerRemoteRunner` and `registerRemoteRunnerAsync` against a `createRemoteExecutor({ runs })` over a real socket: the run happens on the executor with `mode: "remote"` and its result recorded here, `@InjectRunner` injecting the `RemoteRunner` (its options beside `target` applied, started at bootstrap, stopped by `app.close()`), `@OnRunnerEvent` hearing it finish, the target from an injected configuration service, and the boot refusals (an id another runner has, a missing or short secret, an empty factory answer) |
| [`remote-worker.ts`](./15-jobs/remote-worker.ts) | `registerRemoteWorker` and `registerRemoteWorkerAsync` against a Nest remote executor over a real socket: the job runs on the executor with its result and log written here, `@InjectWorker` injecting the `RemoteWorker` (running, the options beside `target` applied, closed by `app.close()`), the target from an injected configuration service, an `httpsExecute()` provider as the target, a failing handler retried then dead, and the boot refusals (a `@Processor` or `registerWorker` file on the queue, two remote workers, a missing or short secret, an empty factory answer) |
| [`remote-worker-bindings.ts`](./15-jobs/remote-worker-bindings.ts) | `registerRemoteWorker` over each binding but plain HTTP: a `tcp:` url to `serveTcp()`, one session for two jobs; `binding: "sse"` to a Nest executor (`BunRemoteExecutorModule`), one session; `httpVersion: "2"` with `tls.ca` to an executor that speaks HTTP/2 alone (skipped without `openssl`); a `udp:` url to `serveUdp()` (experimental) and its `/healthz`; a target `listen` on `udp:` with `executors`, an executor dialling in with `dialUdp()` and the record naming `udp-reverse`; the boot's `ConfigError`s for `httpVersion: "2"` on `http:`, a `keepaliveMs` over 25 s on `udp:` and `listen.tls` on `udp:` |
| [`remote-streaming.ts`](./15-jobs/remote-streaming.ts) | `BunRemoteExecutorModule` on a real socket, reached by a remote worker: a `@RemoteHandler`'s progress and log line written while it runs (`worker.target.remote.binding` is `"http-stream"`), and a stream cut on the way re-attached through the same mount with `Last-Event-ID`, the handler run once |
| [`testing.ts`](./15-jobs/testing.ts) | `BunJobsTestingModule`, `runJob` (completed, dead after both attempts, a guard denial dead after one), `overrideGuard` reaching the job, `overrideProvider` on a queue token, and `drainJobs` beside `adapter.fetch({ remoteAddress })` returning a fan-out in settle order |
| [`api-guards.ts`](./15-jobs/api-guards.ts) | `BunJobsApiModule` with no `jobs`, over `BunJobsModule`'s context, behind `guardsAuthorize` with a role guard: 200, 403 and 401 per role, a denied pause leaving the queue unpaused, `jobsApiContextOf` denying one queue, a throwing guard denying without its message, a guard that allows all as the control; on a listening port 0, the upgrade refused for a stranger and a channel rejected in the ack |
| [`health.ts`](./15-jobs/health.ts) | `BunJobsHealthIndicator` behind a terminus `/health` through `adapter.fetch()`: up with the queue's figures, down on a backlog above `maxOutstanding`, on `requireWorkers` with demand and no worker, on `ping` false, on `ping` throwing (the cause not in the body) and on a hung `ping` within `timeout`; a worker parked with `BunJobsLifecycle.stop()` still up and listed in `parked`; `queues` left out not reading another service's backlog, `queues: "all"` reading it; skips visibly without `@nestjs/terminus` |

### 16 — Encrypted requests and gateways

`EncryptionModule` and `@Encrypted()` from `@bunnery/nest/encryption`. One app
(`modules/`, a file per role) behind the recording proxy of
[`examples/encryption`](../encryption): each file asserts that the proxy cannot
read what was sent, beside a call without encryption that it can read. The keys
are made by each run. Run them from this directory, as for `15-jobs`. See the
package README's
[Encrypted requests](../../packages/nest/README.md#encrypted-requests-encryptionmodule).

| File | Shows |
|---|---|
| [`encrypted-routes.ts`](./16-encryption/encrypted-routes.ts) | `EncryptionModule.forRoot` with the module's `replay` and `publicKeysPath`; `@Encrypted()` on a method, a `POST` and a `GET`; `@Validate`'s 400 and an exception's 404 answered encrypted; a copied request refused with a 409, one in plain text with a 415; one encrypted value in a plain body, opened with `@InjectDecryptor()` |
| [`guard-order.ts`](./16-encryption/guard-order.ts) | a guard below `@Encrypted()` refusing a stranger in plain text with nothing opened (`decryptor.stats()`), and one above it comparing the account in the opened body with the header, which anyone on the way can change |
| [`upload.ts`](./16-encryption/upload.ts) | `@Encrypted({ maxBytes })` on a controller: `FileInterceptor` and `@UploadedFile()` as without encryption, the name, type, contents and fields of the form hidden; a file over the interceptor's `fileSize` answered encrypted, a form over `maxBytes` refused in plain text |
| [`generated-client.ts`](./16-encryption/generated-client.ts) | `bun-client generate --check` on the committed `helpers/api.gen.ts`; `encrypted: true` for the routes of a method and of a controller; `encryptRoutes()` encrypting those calls and no other; a declared 404, decrypted and typed |
| [`gateway.ts`](./16-encryption/gateway.ts) | `@Encrypted()` on a `@WebSocketGateway`, with the generated descriptor and an encryptor: an answer, an error, what `handleConnection` sends and `server.publish()` all hidden from the proxy, beside a plain gateway that it reads; `handleConnection` only for a client whose connection is encrypted; a plain client closed with `1008` |
| [`module-options.ts`](./16-encryption/module-options.ts) | `EncryptionModule.forRootAsync()` taking the keys from the app's own provider (its factory run once); `path` for a proxy that strips `/shop` (a request sealed for the path that arrived is `400 WRONG_ROUTE`); a factory provider with `inject: [DECRYPTOR]` reading `stats()`; `@Encrypted({ replay: false })` letting a copy run where the module's replay store refuses it (`409 REPLAYED`); `@Encrypted({ required: false })` taking plain and encrypted requests, and its one production warning through Nest's logger; two key sets in one app with `global: false` (the other team's key `422 UNKNOWN_KEY`); `@Encrypted()` on a provider that is no gateway refused at start-up with a `ConfigError` naming the class. Its own app and modules (`keys`, `notes`, `team-a`, `team-b`, `misplaced`), no proxy recording |
| [`streams.ts`](./16-encryption/streams.ts) | Streams and kept replies under `@Encrypted()`, checked on the wire as well as in the client: an `@Sse()` stream read through `encryptedFetch()`'s body (no event in plain text), a `StreamableFile` whose body and name are sealed (no `Content-Disposition` on the wire, the client reading it from the opened reply), `rawBody: true` giving the opened bytes on `req.rawBody`, and `BunCacheInterceptor` keeping the plain reply (the handler run once) and encrypting it anew for each reader; a plain request `415` |
| [`start-up-refusals.ts`](./16-encryption/start-up-refusals.ts) | What `@Encrypted()` refuses at start-up, each a `ConfigError` naming the class and method: the decorator on one `@SubscribeMessage()` method, two gateways on one path with only one encrypted, a route's option (`maxBytes`) on a gateway, and encrypted routes on Nest's Express adapter; the same gateways and controller, each alone on `BunHttpAdapter`, start |
| [`socket-path.ts`](./16-encryption/socket-path.ts) | An encrypted gateway behind a proxy that removes `/v1`, built with `Test.createTestingModule()`, `createNestApplication(adapter)` and `useWebSocketAdapter(adapter.webSocketAdapter)`: without `socketPath` the channel ends with `1008` `WRONG_ROUTE` and the gateway never hears of the client; with `socketPath: ({ path }) => "/v1" + path` it is welcomed and answered, nothing in plain text on the proxy; `client.ping()` with data throws a `TypeError`, without data it is sent |
| [`jobs-live-client.ts`](./16-encryption/jobs-live-client.ts) | another Nest service watching a jobs API whose socket is encrypted (`BunJobsApiModule` with `websocket.encryption`): a provider calling `connectJobsLive()` with an encryptor in `onApplicationBootstrap`, its bearer token sent by `createSocket`, closing in `beforeApplicationShutdown`; an API restart (`1001`, then an `epoch-changed` gap) with alerts going on; the proxy reads none of it |
| [`jobs-live-module.ts`](./16-encryption/jobs-live-module.ts) | `BunJobsLiveModule.forRootAsync` from `@bunnery/nest/jobs` with an encryptor and a bearer token from injected configuration, `@OnJobsLiveEvent()` methods subscribed at bootstrap, a rejecting handler logged while the others go on, `@InjectJobsLive()`, and a restart from the saved `position()` as `resumeFrom` paging for what failed meanwhile |

### 17 — The sign-in pages

| File | Shows |
|---|---|
| [`mount.ts`](./17-auth-ui/mount.ts) | `authUi()` from `@bunnery/ui/auth` over the instance `AuthModule` serves (`app.get(AUTH)`), mounted with `adapter.use()` beside better-auth's routes: the page and its `config.json` served to anyone, untouched by the global prefix and `AuthGuard`; `ui.links.signIn()` for the way back from a `401`, and `ui.unauthorized` for the other UIs' `unauthorized` option; a negative control refusing the pages under better-auth's base path. More in @bunnery/ui's [Sign-in pages](../../packages/ui/README.md#sign-in-pages-auth) |

### 18 — Languages

| File | Shows |
|---|---|
| [`i18n-module.ts`](./18-i18n/i18n-module.ts) | `I18nModule.forRoot({ i18n, cookie, problems })` from `@bunnery/nest/i18n`: `@Locale()` and `@Text()` from `Accept-Language` (`fr-CA` finding French) and the cookie winning over it, `Content-Language` and `Vary`; an exception's answer translated by its `code` (title and detail, the `instance` as the argument, the code kept); `@InjectI18n()` in a service waiting with `ready()` for a language its source loads; `forRootAsync()` reading the cookie's name from the app's own provider; `@Locale()` in an app without the module answered `500`. See the package README's [Languages](../../packages/nest/README.md#languages-i18nmodule) |

### 19 — Client certificates

| File | Shows |
|---|---|
| [`guard.ts`](./19-mtls/guard.ts) | `ClientCertificateGuard` from `@bunnery/nest/mtls`, with certificates from `testCa()` handed to the socket-free `adapter.fetch()` as `clientCertificate`: `uris` (a SPIFFE ID), a `match` test of the app's own (the subject's common name), a `thumbprints` function over a registry read on each request (a rotation with both certificates passing, then only the new one, no restart), and `@UseGuards(ClientCertificateGuard)` for any believed certificate; the `401` `application/problem+json` refusals `client-certificate-required` and `client-certificate-unknown` with `Cache-Control: no-store`; on a gateway message the guard's `ConfigError`, the handler never run. See the package README's [Client certificates](../../packages/nest/README.md#client-certificates-bunnerynestmtls) |
| [`listener.ts`](./19-mtls/listener.ts) | `mtls()` on the adapter's own listener with real handshakes: a client of the CA through `@UseGuards(ClientCertificateGuard)` (`source: "listener"`, no thumbprint), a guard with `uris` refusing it as `client-certificate-unknown`, no certificate and another CA's refused at the handshake; `rotateListener(adapter, tls)` with `reusePort: true` moving to a new client CA on the same port (the renewed certificate passing, the old CA's refused) |

### 20 — Signed requests

| File | Shows |
|---|---|
| [`webhook.ts`](./20-signatures/webhook.ts) | A guard that checks each webhook's signature with `verifyRequestSignature()` from `@bunnery/signatures/server`, reading `req.buffer`, `req.headersObj` and `req.originalUrl` after the public origin (the app sits behind a proxy), then claims the nonce: an event accepted once, its copy `signature-replay`, a changed body `signature-digest`, no signature `signature-missing`, and a key deleted from the registry refused at once as `signature-unknown-key`. The module is in `modules/webhooks/`. See [`examples/signatures`](../signatures) for the rest of the package |

### 21 — Authentication

| File | Shows |
|---|---|
| [`refusals.ts`](./21-auth/refusals.ts) | `AuthGuard`'s refusals: Nest's own `401` body by default, and with `AuthModule.forRoot({ auth, refusals: "problem" })` the `401` and `403` @bunnery/auth's `requireSession()` answers (`application/problem+json`, the same body), compared with a @bunnery/common router |
| [`testing-module.ts`](./21-auth/testing-module.ts) | `AuthModule` under `Test.createTestingModule().compile()` and `createNestApplication(new BunHttpAdapter())`: better-auth mounted when the adapter arrives, still ahead of Nest (its own `/api/auth/ok`, a sign-up's body read whole, `AuthGuard` finding the session); `moduleRef.init()` with no adapter refused with a `ConfigError` |

## Checking the examples

```bash
bun scripts/typecheck.ts        # from the repo root — includes examples/nest
cd examples/nest
bun run lint                    # the package's lint rules, minus no-console
bun run format:check            # bun fmt --check
bun run-all.ts                  # run them all
```
