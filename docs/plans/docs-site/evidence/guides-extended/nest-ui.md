# Guide inventory: @bunnery/nest and @bunnery/ui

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

# PART A: @bunnery/nest

## A1. What the package does

It runs NestJS 11 (from 11.1.20) and NestJS 12 on `Bun.serve`. You pass `new BunHttpAdapter()` to `NestFactory.create`, and modules, controllers, guards, pipes, interceptors, filters, versioning, CORS, static files, uploads and gateways stay plain NestJS. Routing is @bunnery/common's `BunRouter`, with Express 5 semantics.

The README's "Instead of" table positions it against these packages:

| Instead of | Use |
|---|---|
| `@nestjs/platform-express` | `BunHttpAdapter` |
| platform-express Multer interceptors | its own `FileInterceptor` family |
| `@nestjs/platform-socket.io` `IoAdapter` / `@nestjs/platform-ws` | `BunWebSocketAdapter` |
| `@nestjs/cache-manager` | `BunCacheModule`, `BunCacheInterceptor` |
| `@nestjs/throttler` | `BunThrottlerModule`; the section "Migrating from `@nestjs/throttler`" |

Subpath exports, one line each:

| Export | For |
|---|---|
| `.` | `BunHttpAdapter` (plus `channelObservable`, hooks), `BunWebSocketAdapter`, the upload interceptors and `MulterModule`, `requestParsing`, validation (`@Validate`, `StandardSchemaPipe`, `SchemaDto`, `StandardValidationPipe`, `ValidationExceptionFilter`, `StandardValidationModule`, `reply`, `ResponseValidationInterceptor`), validated gateways (`@ValidateMessage`, `@Emits`, `TypedSocket`), typed clients (`@Describe`, `DevTypesModule`, `@Invalidates`, `gatewayAsyncApi`), throttling (`BunThrottlerModule`, `@Throttle`, `@SkipThrottle`) |
| `./cache` | `BunCacheModule`, `@InjectCache`, `@Cacheable`/`@CachePut`/`@CacheEvict`, `BunCacheInterceptor` with `@CacheKey`/`@CacheTTL`/`@CacheTags`/`@NoCache`, `BunIdempotencyInterceptor`/`@Idempotent`, `cacheThrottleStore`, `cacheLiveBus` |
| `./security` | `SecurityModule`, `SecurityGuard`, `@SecurityProfile`, `@SkipSecurity`, `@RequireCaptcha`, `PartnerGuard`, the boot self-test |
| `./auth` | `AuthModule` (better-auth), `AuthGuard`, `@Session`, `@CurrentUser`, `@AllowAnonymous`, `@RequireRoles`, `@InjectAuth` |
| `./encryption` | `EncryptionModule`, `@Encrypted()` (routes and gateways), `@InjectDecryptor`, `DECRYPTOR` |
| `./mtls` | `@ClientCertificate()`, `ClientCertificateGuard` |
| `./i18n` | `I18nModule`, `@Locale()`, `@Text()`, `@InjectI18n` |
| `./jobs` | `BunJobsModule` (queues, `@Processor`/`@Process`, `@Cron`/`@Every`, events, runners, remote workers/runners/executors, summoned workers, `@DefineJob`, `@QueueToken`), `BunJobsApiModule`, `guardsAuthorize`, `BunJobsLiveModule`/`@OnJobsLiveEvent` |
| `./jobs/testing` | `BunJobsTestingModule`, `runJob`, `drainJobs` |
| `./jobs/terminus` | `BunJobsHealthIndicator`, `BunJobsHealthModule` (`@nestjs/terminus`) |
| `./lib`, `./lib/<area>`, `./lib/*` | path aliases of the same modules |
| `./package.json` | the manifest |

Optional peers: `@nestjs/websockets`, `@bunnery/jobs`, `@bunnery/cache`, `@bunnery/encryption`, `@bunnery/i18n`, `@bunnery/auth`, `@bunnery/security`, `@nestjs/terminus` and `@nestjs/microservices` (only for the rpc answer of `ValidationExceptionFilter`).

## A2. Existing guide pages (description length in brackets)

- `/nest/` [147]: what it is, which versions, what it replaces.
- `/nest/quick-start/` [151]: a to-do API from an empty folder.
- `/nest/adapter/` [155]: idea page; request path, what a controller receives, common options, differences from Express.
- `/nest/uploads/` [135, short]: `FileInterceptor` for one picture, size cap, type filter, `MulterModule`.
- `/nest/websockets/` [149]: a chat gateway and the wire format.
- `/nest/validation/` [135, short]: a zod `SchemaDto` with `StandardValidationModule`, and the "check never runs" trap.
- `/nest/jobs/` [160]: a producer, a `@Processor`, and a short `@Cron` section.
- `/nest/cache/` [146]: `@Cacheable`/`@CacheEvict`, choosing a store, and a short "Cache whole answers" section.
- `/nest/security/` [153]: SecurityModule rate limit, bans and request checks, a CAPTCHA section and a `@nestjs/throttler` note.
- `/nest/auth/` [149]: better-auth `AuthModule`, guard and decorators.
- `/nest/encryption/` [147]: `@Encrypted` routes, guard order, options, single values.
- `/nest/client-certificates/` [142]: `ClientCertificateGuard` behind a proxy, plus a short "Without a proxy" section.
- `/nest/api-docs/` [144]: `@nestjs/swagger` on Bun.
- `/nest/mistakes/` [138, short]: error messages.
- `/nest/how-to/move-from-express/` [145]: platform-express to Bun.
- `/nest/how-to/server-sent-events/` [153]: one `@Sse()` stream.
- `/nest/how-to/verify-a-webhook/` [150]: HMAC over `rawBody`.
- `/nest/how-to/serve-static-files/` [143]: `useStaticAssets`.
- `/nest/how-to/encrypt-a-gateway/` [142]: `@Encrypted` gateway.
- `/nest/how-to/add-sign-in-pages/` [146]: `authUi()` beside `AuthModule`.

Flags:

- **Duplicate topic:** `/nest/auth/` shows `examples/docs/auth/nestjs/*`, the same files as `/auth/nestjs/` ("Add better-auth sign-in to a NestJS app on Bun"). Pick one canonical page. Suggestion: keep `/auth/nestjs/` for setup. Refocus `/nest/auth/` on guarding routes ("Guard NestJS routes with better-auth on Bun", 43 characters), or redirect it.
- **Near-duplicate titles:** `/nest/` "Run NestJS on Bun without Express" and `/nest/quick-start/` "Run a NestJS app on Bun" compete for the same search. Suggest retitling the quick start "Build a NestJS API on Bun in five minutes" (41).
- **Pages that cover several use cases (split):**
  - `/nest/security/`: move CAPTCHA to how-to/add-a-captcha, and the throttler note to how-to/move-from-nestjs-throttler.
  - `/nest/cache/`: move "Cache whole answers" to how-to/cache-get-responses.
  - `/nest/jobs/`: move the cron section to how-to/schedule-cron-jobs.
  - `/nest/adapter/`: move "Where it differs from Express" to an idea page, differences-from-express.
  - `/nest/client-certificates/`: move "Without a proxy" to the listener page below.
- **Weak search titles:**
  - "Accept a partner's certificate in NestJS on Bun": people search "mtls". Suggest "Use mTLS client certificates in NestJS on Bun" (45).
  - "Swagger docs for NestJS on Bun" is acceptable. "Add Swagger to a NestJS app on Bun" (34) reads more like a query.
- **Descriptions outside 140–160:**
  - `nest/mistakes` (138). Suggested, 146: "The errors a NestJS app on Bun shows most often with @bunnery/nest, word for word, with what causes each one and the change that makes it go away."
  - `nest/uploads` (135). Suggested, 149: "Accept a picture in a NestJS app on Bun with FileInterceptor, save it to a folder, cap its size and refuse other files, with the 400 and 413 answers."
  - `nest/validation` (135). Suggested, 150: "Check what callers send to a NestJS app on Bun with a zod schema, get the body typed from it, and answer 400 with every problem listed, one per field."

## A3. Runnable examples in examples/nest that no site page covers

"Partly" means a page touches the subject in a sentence or a short section.

- **02-http-adapter**
  - `adapter-options.ts`: CORS, body parsing and limits, logger, introspection. Static files and `rawBody` are covered; CORS and limits are not.
  - `controllers-and-routing.ts`: `@Redirect`, `StreamableFile`, `@HttpCode`, `@Header`.
  - `express-parity.ts`: move-from-express covers it partly; the deliberate differences are not covered.
  - `hooks.ts`: request and response hooks, `addBeforeWriteHook`.
  - `listen-and-bodies.ts`: listen address, development mode, XML that does not parse.
  - `middleware-and-versioning.ts`: every `VersioningType`, `fetch()` without a socket.
  - `middleware-matching.ts`: `exclude()`, `forRoutes` shapes.
  - `per-route-parsing.ts`: raising one route's limit.
  - `pipeline.ts`: the not-found and error handlers.
  - `query-method.ts`: HTTP QUERY.
  - `responses.ts` and `route-options.ts`: Nest 12 behaviours.
  - `security.ts`: `useSecurityHeaders`, `enableCsrfProtection`.
  - `shutdown.ts`: drain, `return503OnClosing`, unix socket.
  - `sse-channel.ts`: broadcast with `channelObservable`, `Last-Event-ID` replay.
  - `undecodable-bodies.ts`: `acceptUndecodableBody`.
  - `views.ts`: `@Render` with an engine.
- **03-file-uploads:** `removal-errors.ts` (low value, no page needed). `interceptors.ts` and `module-options.ts` are covered by `/nest/uploads/`.
- **04-websockets**
  - `gateway-basics.ts`: `@Ack`, Promise and Observable replies (the chat page does not show acks).
  - `message-formats.ts`: exceptions, binary frames, malformed frames.
  - `adapter-options.ts`: auth on upgrade, client data, namespaces, ports, rooms with `server.publish`, a standalone adapter.
  - `custom-adapter.ts`.
  - `shared-path-and-data.ts`.
  - `validated-gateway.ts`.
- **05-jobs-api:** `module.ts`, `encrypted-socket.ts`.
- **06-jobs-ui:** `mount.ts`, the jobs dashboard on Nest.
- **07-validation:** `validate-decorator.ts` (`@Validate`, responses, `reply()`).
- **09-asyncapi:** `gateway-docs.ts`.
- **10-options:** option tours, reference material; no page needed.
- **11-cache**
  - `interceptor.ts`: only a short section covers it.
  - `cookies.ts`.
  - `idempotency.ts`: one bullet in `/cache/idempotency/`; no Nest page.
- **12-typed-client:** `controller-client.ts`, `dev-types.ts`, `gateway-channel.ts`, `invalidates.ts`. None has a Nest page.
- **13-trust-proxy:** `client-ip.ts`.
- **14-throttle:** `throttling.ts` (partly) and `refunds.ts`.
- **15-jobs:** `producers.ts` and `consumers.ts` are covered, `cron.ts` partly. Not covered:
  - `api-guards.ts`, `app-guard.ts`, `boot-refusal.ts`, `pipeline.ts`;
  - `events.ts`, `health.ts`, `off-thread.ts`, `registry.ts`;
  - `remote-executor.ts`, `remote-executor-drain.ts`, `remote-runner.ts`, `remote-streaming.ts`, `remote-worker.ts`;
  - `request-scope.ts`, `runners.ts`, `summoned.ts`, `testing.ts`, `validation.ts`.
- **16-encryption:** `encrypted-routes.ts`, `gateway.ts`, `guard-order.ts` and partly `module-options.ts` are covered. Not covered: `upload.ts`, `generated-client.ts`, `jobs-live-client.ts`, `jobs-live-module.ts`, `socket-path.ts` (uses `Test.createTestingModule`), `start-up-refusals.ts`, `streams.ts`.
- **18-i18n:** `i18n-module.ts`. No Nest i18n page exists anywhere on the site.
- **19-mtls:** `guard.ts` (SPIFFE IDs, `match`, a registry of thumbprints) and `listener.ts` (`mtls()`, `rotateListener()`).
- **20-signatures:** `webhook.ts`. The existing webhook page uses a hand-rolled HMAC, not @bunnery/signatures.

Gaps in the examples themselves:

- examples/nest has no folder for `SecurityModule` or `AuthModule`. Auth is in `examples/auth/03-nest`; the security page relies on `examples/docs` only.
- `17-auth-ui/mount.ts` is covered by `/nest/how-to/add-sign-in-pages/`.

## A4. README use cases with no page (section by section)

- **NestJS 12:** "Upgrading from Nest 11" (the 404 outside the prefix, `mapException`, falsy status, MEDIA_TYPE, `MulterModule` limits, `return503OnClosing`, security headers and CSRF, `routeResolutionStrategy`) and the compatibility matrix. No page.
- **Adapter options:**
  - body caps (`request.parseBody.maxContentLength`; there is no default limit);
  - `requestTimeout` and `setTimeout`;
  - `etag`;
  - `routeCacheMax`;
  - `server` (TLS/HTTPS, `idleTimeout`, `maxRequestBodySize`);
  - `closeDrainTimeout`;
  - `trustProxy`, `clientIpHeader`, `maxForwardedHops`;
  - `throttle`, which counts 404s.

  Only a summary table exists today. There is no HTTPS page; the README lists TLS under `server`.
- **Routing:** raw typed routes and mounting a @bunnery/common router beside controllers. The README states the paths Express 5 rejects (`:id?`); the mistakes page has one line on it.
- **Nest middleware:** `forRoutes` shapes and `exclude()` matching.
- **Responses:** `@Redirect`, `StreamableFile`, a returned `Error`; views (`@Render`, `setViewEngine`, `engine`, `setLocal`).
- **SSE:** imperative `res.sse()` with backpressure, `channelObservable()` broadcast, replay, heartbeat. The existing page covers a single `@Sse()` only.
- **Versioning** (all four types), **CORS** (including the per-request delegate), **security headers and CSRF**, **compression**, **error handling** (three layers, `setErrorHandler`/`setNotFoundHandler`, `acceptUndecodableBody`), **instrumentation hooks**, **trust proxy** (`behindCloudflare`), **testing with `fetch()`** (`remoteAddress`). None has a page.
- **`listen()` and `close()`:** 127.0.0.1 by default and `0.0.0.0` in containers (the README logs a line in Docker or Kubernetes), unix socket, `bun --hot` reload on the same port, drain cap, `forceCloseConnections`, `return503OnClosing`.
- **Known differences from platform-express:** text/plain default, `Buffer` sent as bytes, no default body limit, query nesting, subdomain order, cookie SameSite, ETags off. Only the reference page has them; there is no idea page.
- **Uploads:** `nonMultipart: "pass"`, storages (memory, disk, custom), the rule that "a multer storage engine throws", the error mapping, the double parse.
- **WebSockets:** namespaces and paths, gateway ports, wire format, acks, exceptions, validated gateways, flow control (`maxConcurrentMessages`, `maxSendBufferSize`), the `websocket` option, `onUpgrade` auth and the 101's headers and data, standalone and custom adapters, closing.
- **Validation:** `@Validate` (whole request and responses), other Standard Schema libraries (valibot, arktype, yup), "issues carry no received value", differences from Nest 12's `StandardSchemaValidationPipe`.
- **OpenAPI:** `setGlobalPrefix` and the docs path; "Two bundles, two origins" compares Swagger's own `swagger-ui-dist` with `docsRouter`'s CDN or self-hosted viewer.
- **Typed clients:** `@Describe`, `gatewayAsyncApi`, `DevTypesModule`, `@Invalidates`.
- **Jobs:**
  - `forRootAsync`, `@QueueToken`, several contexts;
  - the pipeline around a job, parameter decorators, validating job data, how a job ends;
  - request scope, `registerWorker`, `createProcessorContext`;
  - remote workers, summoned workers, `@RemoteHandler`, `@DefineJob`;
  - events, `@Cron`/`@Every`, runners, remote runners;
  - draining, boot checks, `./jobs/testing`, `./jobs/terminus`.

  The site covers producers, consumers and one cron paragraph.
- **Jobs API module:** `guardsAuthorize`, the jobs UI with no module, sharing the server with gateways, `BunJobsLiveModule`. No page.
- **Cache module:** the interceptor in depth (ETag/304, tags, `varyBy`, cookies, stale-while-revalidate), idempotency keys, Redis or SQL stores (driver choice is only touched).
- **Throttling:** module options, `@Throttle`/`@SkipThrottle`, the guard, a shared store, the migration table, `skipSuccessfulRequests`/`skipFailedRequests` (refunds).
- **SecurityModule:** CAPTCHA (`@RequireCaptcha`, `captchaProviders`), the response stage, the boot self-test, `PartnerGuard` for partner calls.
- **AuthModule:** `@RequireRoles`, `forRootAsync`, testing signed-in routes. No Nest page for the last two.
- **EncryptionModule:** uploads, the typed client with `encryptRoutes`, a proxy that changes the path, start-up refusals, streams.
- **mTLS:** `forwardedClientCertificate()` is covered. `mtls()` on the listener with rotation, and testing with client certificates, are not.
- **I18nModule:** no page anywhere. It covers `@Locale`, `@Text`, translated problems and `forRootAsync`.
- **Cross-package:** nest + jobs + ui (jobs dashboard on Nest), nest + swagger + ui docs viewer (self-hosted), nest + client (typed client from controllers or gateways), nest + jobs live events.
- **Migrations the README positions:**
  - platform-express, covered;
  - socket.io/platform-ws, no page;
  - cache-manager, no page;
  - throttler, a note only;
  - Multer, partly;
  - Nest 11 → 12, no page.

What the README does not cover, so I propose no page until it does:

- **Fastify:** not mentioned anywhere.
- **class-validator:** mentioned once, as the analogy for how `SchemaDto` is found; nothing says it is tested.
- **`bun build --compile`:** not mentioned. Decorator metadata under compilation would need measuring and a README section first.

## A5. Proposed new pages, @bunnery/nest (80)

Files legend:

- **N** = `main.ts`, `app.module.ts`, `try.ts`, plus the shared `quick-start/tsconfig.reader.json`.
- Extra files are named in the row. All live in `examples/docs/nest/<page>/`.
- The Check column says whether a checked "You should see" block is possible.

Groups:

- **Mig** = Migrate
- **Req** = Requests and responses (new group)
- **WS** = WebSockets (new)
- **Val** = Validation and typed clients (new)
- **Jobs** = Background jobs (new)
- **Cache** = Cache and rate limits (new)
- **Sec** = Security and sign-in (new)
- **Dep** = Deploy
- **Test** = Test
- **With** = With other packages
- **Idea** = One idea at a time

The groups split today's single "How to" list, which would otherwise hold 80 items.

| Address /nest/ | Title | Description (count) | Use case | Files | Check | Builds on | Size | Search | Group |
|---|---|---|---|---|---|---|---|---|---|
| how-to/move-from-socket-io | Move NestJS gateways from socket.io to Bun | Swap @nestjs/platform-socket.io's IoAdapter for @bunnery/nest's WebSocket adapter on Bun, keep your gateways as they are, and connect with a plain WebSocket. (157) | IoAdapter/platform-ws → BunWebSocketAdapter; JSON packets, no socket.io-client | N, chat.gateway.ts, client.ts | Y (Bun WebSocket client) | 04-websockets/message-formats.ts | M | H | Mig |
| how-to/move-from-nestjs-throttler | Replace @nestjs/throttler in a NestJS app on Bun | Move a NestJS app's rate limits from @nestjs/throttler to BunThrottlerModule on Bun, keeping @Throttle(), @SkipThrottle() and the guard you already use. (152) | README migration table | N, login.controller.ts | Y | 14-throttle/throttling.ts | M | M | Mig |
| how-to/move-from-cache-manager | Replace @nestjs/cache-manager in NestJS on Bun | Move a NestJS app on Bun from @nestjs/cache-manager to BunCacheModule: the same @CacheKey and @CacheTTL, plus tags, ETags and caching of service methods. (153) | CacheModule/CACHE_MANAGER → BunCacheModule/@InjectCache | N, prices.controller.ts | Y | 11-cache/interceptor.ts | M | M | Mig |
| how-to/move-uploads-from-multer | Move NestJS Multer uploads to Bun | Keep FileInterceptor, @UploadedFile() and MulterModule when a NestJS app moves to Bun, and replace the one part that cannot come: a multer storage engine. (154) | multer storage engine → `storageType: "custom"`; module options | N, uploads.controller.ts, storage.ts | Y | 03-file-uploads/module-options.ts | M | M | Mig |
| how-to/upgrade-to-nestjs-12 | Upgrade a NestJS app on Bun from 11 to 12 | What changes when a NestJS app on Bun moves from 11 to 12: the 404 page outside the prefix, error answers, upload limits, versioning and a new shutdown option. (159) | README "Upgrading from Nest 11" | N | Y | 02-http-adapter/route-options.ts, responses.ts | L | H | Mig |
| how-to/limit-request-body-size | Limit request body size in NestJS on Bun | Refuse request bodies over a size you choose in a NestJS app on Bun, for JSON, forms and text, and read the 413 answer. Bun sets no limit unless you do. (152) | `parseBody.maxContentLength`, `useBodyParser` limit | N | Y | 02-http-adapter/adapter-options.ts | S | H | Req |
| how-to/raise-the-body-limit-for-one-route | Allow a larger body on one NestJS route | Keep a small body limit for the whole NestJS app on Bun and raise it for one route, such as an import, with requestParsing() and a body read on demand. (151) | `requestParsing` + `deferBody` + `bodyParser:false` | N, import.controller.ts | Y | 02-http-adapter/per-route-parsing.ts | M | M | Req |
| how-to/enable-cors | Enable CORS in a NestJS app on Bun | Let one website call your NestJS API on Bun from the browser with app.enableCors(): allowed origins, cookies, methods and how long a preflight is remembered. (157) | CORS options and the delegate | N | Y (curl preflight) | 02-http-adapter/adapter-options.ts | S | H | Req |
| how-to/compress-responses | Compress NestJS responses with gzip on Bun | Send smaller answers from a NestJS app on Bun with gzip, Brotli or zstd, using compression() as ordinary middleware, and see which answers stay uncompressed. (157) | `compression()`; `@Sse` left alone | N | Y | 10-options/http-adapter-options.ts | S | M | Req |
| how-to/set-a-request-timeout | Set a request timeout in NestJS on Bun | Give a NestJS app on Bun a time limit for each request, so a stuck handler is answered instead of hanging, and keep long streams open past the idle timeout. (156) | `requestTimeout`, `server.idleTimeout` | N, slow.controller.ts | Y | 02-http-adapter/express-parity.ts | S | M | Req |
| how-to/shut-down-gracefully | Shut down a NestJS app on Bun gracefully | Stop a NestJS app on Bun without cutting requests in flight: app.close() drains them, new ones get 503, and background workers finish their jobs first. (151) | drain, `closeDrainTimeout`, `return503OnClosing`, jobs drain | N | Y | 02-http-adapter/shutdown.ts, 15-jobs/consumers.ts | M | H | Dep |
| how-to/serve-over-https | Serve a NestJS app over HTTPS on Bun | Give @bunnery/nest's adapter a certificate and key so a NestJS app on Bun answers over HTTPS, with no proxy in front, and check it from a script. (145) | `server: { tls }` | N, cert.ts | Y if the certificate is made with `testCa()` of @bunnery/common/mtls; otherwise N | none (README `server` option) | S | H | Dep |
| how-to/client-ip-behind-a-proxy | Get the client IP in NestJS behind a proxy | Read the visitor's real IP address with @Ip() in a NestJS app on Bun behind nginx, a load balancer or Cloudflare, and trust only the proxies you run. (149) | `trust proxy`, `behindCloudflare`, gateway `client.data.ip` | N | Y (forged header from loopback) | 13-trust-proxy/client-ip.ts | M | H | Dep |
| how-to/add-security-headers | Add security headers to a NestJS app on Bun | Turn on NestJS 12's useSecurityHeaders() on Bun, see the headers every answer then carries, and add a header of your own to every response, errors included. (156) | `useSecurityHeaders`, `addBeforeWriteHook` header | N | Y | 02-http-adapter/security.ts | S | M | Sec |
| how-to/protect-forms-from-csrf | Protect NestJS forms from CSRF on Bun | Refuse forged form posts with NestJS 12's enableCsrfProtection() on Bun, and see why a refused request is answered 403 before its body is even read. (148) | `enableCsrfProtection`, `deferBody` | N, form.controller.ts | Y | 02-http-adapter/security.ts | M | H | Sec |
| how-to/render-html-templates | Render HTML templates in NestJS on Bun | Answer with HTML pages from a NestJS app on Bun using @Render() and a template engine such as ejs or Handlebars, with shared values for every page. (147) | views, `setLocal`, lookup errors | N, views/index.ejs | Y (`bun add ejs`) | 02-http-adapter/views.ts | M | H | Req |
| how-to/send-a-file-download | Send a file download from NestJS on Bun | Stream a CSV, a PDF or a picture from a NestJS controller on Bun with StreamableFile, name the downloaded file, and send redirects with @Redirect(). (148) | `StreamableFile`, `@Redirect`, `@HttpCode` | N, reports.controller.ts | Y | 02-http-adapter/controllers-and-routing.ts | S | M | Req |
| how-to/version-an-api | Version a NestJS API on Bun | Serve two versions of a NestJS route on Bun side by side, chosen by the URL, a header or the Accept header, and keep a route that answers every version. (152) | four `VersioningType`s, `VERSION_NEUTRAL` | N, users.controller.ts | Y | 02-http-adapter/middleware-and-versioning.ts | M | H | Req |
| how-to/apply-middleware | Apply NestJS middleware to some routes on Bun | Run NestJS middleware on Bun for one path, one method or one controller, leave some routes out with exclude(), and know what forRoutes() matches. (145) | `forRoutes` shapes, `exclude()`, prefix | N, audit.middleware.ts | Y | 02-http-adapter/middleware-matching.ts | M | M | Req |
| how-to/add-express-style-routes | Mix Express-style routes into a NestJS app | Add plain Express-style routes and whole routers beside NestJS controllers on Bun, typed from their paths, and know which NestJS features skip them. (148) | `adapter.get/use(BunRouter)`, typed params; not under guards | N | Y | 02-http-adapter/adapter-options.ts | S | L | Req |
| how-to/handle-errors | Handle errors in a NestJS app on Bun | Where each error in a NestJS app on Bun is answered: exception filters, the adapter's error and not-found handlers, bad JSON bodies and unknown paths. (150) | three error layers, `acceptUndecodableBody` | N | Y | 02-http-adapter/pipeline.ts, undecodable-bodies.ts | M | M | Req |
| how-to/log-every-request | Log every request in a NestJS app on Bun | Time and count every request in a NestJS app on Bun with the adapter's request and response hooks, before any middleware runs and after the answer is sent. (155) | `setOnRequestHook`, `setOnResponseHook` | N | Y | 02-http-adapter/hooks.ts | S | M | Req |
| how-to/check-every-response | Check every NestJS response before it is sent | Inspect, change or refuse any answer of a NestJS app on Bun just before it is written, redirects, files and error pages included, with addBeforeWriteHook(). (156) | `addBeforeWriteHook` phases | N | Y | 02-http-adapter/hooks.ts | M | L | Req |
| how-to/use-the-query-method | Use the HTTP QUERY method in NestJS on Bun | Accept HTTP QUERY requests in a NestJS app on Bun, a safe read whose question travels in the body, with @QueryMethod() or the adapter's own query() route. (154) | QUERY, Nest 11.2+ | N | Y | 02-http-adapter/query-method.ts | S | L | Req |
| how-to/broadcast-server-sent-events | Broadcast server-sent events from NestJS | Send one event to every browser listening to a NestJS app on Bun, give newcomers the current state, and replay what a reconnecting browser missed. (146) | `createSseChannel` + `channelObservable`, `res.sse()` | N, prices.controller.ts | Y | 02-http-adapter/sse-channel.ts | M | M | Req |
| how-to/reload-on-save | Reload a NestJS app on save with bun --hot | Run a NestJS app under bun --hot so each save reloads its routes on the same port, without a restart or an address-in-use error, and keep two apps apart. (153) | `bun --hot`, `server: { id }` | N | N (needs a file edit while it runs) | none (README listen section) | S | H | Dep |
| how-to/listen-on-a-unix-socket | Listen on a unix socket in NestJS on Bun | Serve a NestJS app on Bun from a unix socket file instead of a port, for nginx on the same machine, and read the address the app reports back to you. (149) | `listen("/run/app.sock")` | N | Y (`curl --unix-socket`) | 02-http-adapter/shutdown.ts | S | L | Dep |
| how-to/answer-304-with-etags | Answer 304 Not Modified from NestJS on Bun | Turn on ETags for every answer of a NestJS app on Bun, so a browser that already has the page gets an empty 304, and choose strong, weak or your own tags. (154) | `etag` option | N | Y | 10-options/http-adapter-options.ts | S | L | Req |
| how-to/run-in-docker | Run a NestJS app on Bun in Docker | Put a NestJS app on Bun in a Docker container that accepts connections from outside, stops cleanly when Docker stops it, and starts from a small image. (151) | `listen(3000,"0.0.0.0")`, the container log line, shutdown hooks | N, Dockerfile | N (Docker) | none (README "In a container, pass a hostname") | M | H | Dep |
| how-to/websocket-namespaces | Use namespaces in NestJS WebSockets on Bun | Give each NestJS gateway on Bun its own path or namespace, see which connections each one hears, and what a client gets when it connects to the wrong one. (154) | `path`/`namespace`, refused upgrade with 404 | N, two gateways | Y | 04-websockets/adapter-options.ts, shared-path-and-data.ts | M | M | WS |
| how-to/authenticate-websockets | Authenticate NestJS WebSocket connections on Bun | Check a token or a session cookie before a NestJS WebSocket connection opens on Bun, refuse strangers with 401, and read the signed-in user in your gateway. (156) | `onUpgrade`, `client.data.user/custom` | N, chat.gateway.ts | Y | 04-websockets/adapter-options.ts | M | H | WS |
| how-to/acknowledge-websocket-messages | Reply to NestJS WebSocket messages with acks | Answer a NestJS WebSocket message on Bun with an acknowledgement the client waits for, with @Ack() or a returned value, a Promise or an Observable. (147) | `@Ack`, `WsResponse`, Observables | N, notes.gateway.ts | Y | 04-websockets/gateway-basics.ts | S | M | WS |
| how-to/send-websocket-errors | Send errors from a NestJS gateway on Bun | Throw a WsException in a NestJS gateway on Bun and see the exception event the client receives, with its status and message, while the connection stays open. (157) | exceptions frame | N | Y | 04-websockets/message-formats.ts | S | M | WS |
| how-to/validate-websocket-messages | Validate NestJS WebSocket messages with zod | Check every message a NestJS gateway on Bun receives and every event it sends against zod schemas, with @ValidateMessage, @Emits and a typed socket. (148) | `@ValidateMessage`, `@Emits`, `TypedSocket` | N, chat.shared.ts | Y | 04-websockets/validated-gateway.ts | M | M | WS |
| how-to/gateway-on-its-own-port | Run a NestJS gateway on its own port on Bun | Serve a NestJS WebSocket gateway on a port of its own, apart from the HTTP server, on Bun, and see that each port only hears the clients it accepted. (149) | `@WebSocketGateway(port)` boundary | N | Y | 04-websockets/adapter-options.ts | S | L | WS |
| how-to/send-to-websocket-rooms | Send WebSocket messages to rooms in NestJS | Group the clients of a NestJS gateway on Bun into rooms and send one message to a whole room with Bun's publish, without looping over every connection yourself. (160) | `subscribe`/`server.publish` rooms | N, lobby.gateway.ts | Y | 04-websockets/adapter-options.ts | M | H | WS |
| how-to/limit-websocket-load | Limit WebSocket load per client in NestJS | Cap how many messages of one NestJS WebSocket client run at once on Bun, and disconnect a client that stops reading before it fills your server's memory. (153) | `maxConcurrentMessages`, `maxSendBufferSize` | N | Y | 10-options/websocket-adapter-options.ts | S | L | WS |
| how-to/custom-websocket-adapter | Write a custom WebSocket adapter for NestJS | Extend @bunnery/nest's WebSocket adapter for NestJS on Bun, change how it connects clients or reads messages, and install it on its own port or the HTTP one. (157) | subclass `BunNestWebsocketAdapter` | N, my-adapter.ts | Y | 04-websockets/custom-adapter.ts | M | L | WS |
| how-to/validate-with-valibot-or-arktype | Validate NestJS requests with valibot or arktype | Check NestJS request bodies on Bun with valibot, arktype or yup instead of zod, through the same pipe and the same 400 answer listing every problem. (148) | Standard Schema vendors | N, signups.dto.ts (Tabs) | Y | 07-validation/standard-validation.ts | S | M | Val |
| how-to/validate-params-query-and-headers | Validate params, query and headers in NestJS | Check a NestJS route's path parameters, query, headers and cookies on Bun with one @Validate decorator, and get each part typed and converted for you. (150) | `@Validate`, `@Validated(part)` | N, search.controller.ts | Y | 07-validation/validate-decorator.ts | M | M | Val |
| how-to/validate-responses | Check NestJS responses against a schema | Make sure a NestJS route on Bun only answers with the shapes you declared, per status code, so a field that should stay private never leaves your server. (153) | `@Validate({ responses })`, `reply()` | N | Y | 07-validation/validate-decorator.ts | M | M | Val |
| how-to/asyncapi-for-gateways | Generate AsyncAPI docs for NestJS gateways | Build an AsyncAPI 3.0 document from your NestJS WebSocket gateways on Bun with gatewayAsyncApi(), and serve it as a readable reference page beside the app. (155) | `gatewayAsyncApi` + `docsRouter` | N, chat.gateway.ts | Y | 09-asyncapi/gateway-docs.ts | M | M | Val |
| how-to/typed-client-from-controllers | Generate a typed client from NestJS controllers | Turn NestJS controllers on Bun into an OpenAPI document and a typed browser client with bun-client generate, so a renamed field breaks the build, not the page. (159) | `generateOpenApi(adapter.instance)`, `@Describe` | N, users.controller.ts, api.gen.ts | Y | 12-typed-client/controller-client.ts | M | H | Val |
| how-to/sync-client-types-while-coding | Keep a NestJS app's client types in step | Serve a NestJS app's own API documents while you develop on Bun with DevTypesModule, so bun-client watch rewrites the typed client each time you save. (150) | `DevTypesModule`, `bun-client watch` | N | N (watch loop) | 12-typed-client/dev-types.ts | S | L | Val |
| how-to/typed-websocket-client | Call a NestJS gateway from a typed client | Talk to a NestJS WebSocket gateway on Bun from a browser or script with @bunnery/client's channel(), with every event and reply typed from the gateway. (151) | `channel({ codec: "bun-nest" })` | N, chat.shared.ts, client.ts | Y | 12-typed-client/gateway-channel.ts | M | M | Val |
| how-to/refetch-when-data-changes | Refresh the browser when NestJS data changes | Mark a NestJS route on Bun with @Invalidates, and every page showing the data it changes fetches it again, in other tabs and on other people's screens too. (155) | `@Invalidates` + `liveInvalidation()` | N, client.ts | Y (script client) | 12-typed-client/invalidates.ts | M | L | Val |
| how-to/swagger-without-a-cdn | Show NestJS Swagger docs without a CDN | Serve a NestJS app's @nestjs/swagger document on Bun in @bunnery/ui's self-hosted viewer, which loads nothing from another site, under a strict security policy. (160) | `docsUi({ document: "/api-json" })` on the Nest adapter | N, books.controller.ts | Y (curl the shell and CSP) | 08-openapi/swagger-module.ts | S | M | With |
| how-to/schedule-cron-jobs | Run cron jobs in NestJS on Bun | Run a NestJS method on a cron schedule or every few minutes on Bun with @Cron and @Every, once across every copy of your app, with retries like any job. (152) | `@Cron`/`@Every`, `pruneSchedules`, boot refusal | N, reports.service.ts | Y (`@Every("1 second")`) | 15-jobs/cron.ts | M | H | Jobs |
| how-to/retry-failed-jobs | Retry failed background jobs in NestJS | Give NestJS background jobs on Bun retries with a growing delay, stop retrying errors that will never succeed, and see where a job that gave up ends. (149) | attempts/backoff, `UnrecoverableOn`, `@DefineJob` defaults | N, emails.service.ts | Y | 15-jobs/pipeline.ts, registry.ts | M | M | Jobs |
| how-to/guard-background-jobs | Use guards and pipes on NestJS jobs on Bun | Run NestJS guards, interceptors, pipes and exception filters around background jobs on Bun, and keep an HTTP-only global guard from refusing every job. (151) | pipeline around a job, `getType()` idiom, `JobForbiddenError` | N | Y | 15-jobs/pipeline.ts, app-guard.ts | M | L | Jobs |
| how-to/validate-job-data | Validate background job data in NestJS | Refuse a NestJS background job with bad data on Bun, once when it is added and again before it runs, with a zod schema or the pipes you already use. (148) | queue `schema`, `@JobData({ schema })` | N | Y | 15-jobs/validation.ts | S | L | Jobs |
| how-to/react-to-job-events | React to background job events in NestJS | Run NestJS code when a job on Bun completes, fails or stalls, with @OnWorkerEvent, @OnQueueEvent and @OnJobsEvent, even for jobs another process added. (151) | event decorators, `@InjectJobsNotifier` | N | Y | 15-jobs/events.ts | M | M | Jobs |
| how-to/run-jobs-in-another-thread | Run NestJS jobs in another thread or process | Move slow NestJS background jobs on Bun off the main thread into a worker thread or a child process, and still get your services by dependency injection. (153) | `registerWorker`, `createProcessorContext` | N, resize.processor.ts | Y | 15-jobs/off-thread.ts | M | M | Jobs |
| how-to/test-background-jobs | Test NestJS background jobs with bun test | Run a NestJS background job in a test on Bun and read how it ended, with no worker process and no database, using BunJobsTestingModule and runJob(). (148) | `./jobs/testing` | emails.service.ts, emails.test.ts | Y | 15-jobs/testing.ts | M | M | Test |
| how-to/jobs-health-check | Add a jobs health check to NestJS on Bun | Report whether your background jobs' storage is reachable on a NestJS /health route on Bun, with @nestjs/terminus and @bunnery/nest's jobs health indicator. (156) | `./jobs/terminus` | N, health.controller.ts | Y | 15-jobs/health.ts | S | M | Dep |
| how-to/run-job-handlers-elsewhere | Run NestJS job handlers on another server | Keep the queue in one NestJS app on Bun and run each job's handler in another app or a serverless function, called over HTTP with signed requests. (146) | `registerRemoteWorker` + `@RemoteHandler`, drain | N, executor/main.ts | Y | 15-jobs/remote-worker.ts, remote-executor.ts | L | L | Jobs |
| how-to/start-workers-on-demand | Start NestJS workers only when jobs wait | Let @bunnery/jobs start a NestJS worker process when a queue has work and stop it once the queue is empty, instead of keeping a worker running all day. (151) | summon policy, `runSummonedApplication` | N, worker.ts | Y (local compute) | 15-jobs/summoned.ts | M | L | Jobs |
| how-to/run-a-script-on-a-schedule | Run a script on a schedule from NestJS | Run a TypeScript file every hour or on demand from a NestJS app on Bun with a runner, watch its runs, and stop one that takes too long or overlaps. (147) | `registerRunner`, `@InjectRunner`, `@OnRunnerEvent` | N, sweep.ts | Y | 15-jobs/runners.ts | M | L | Jobs |
| how-to/request-scoped-job-providers | Use request-scoped providers in NestJS jobs | Give each NestJS background job on Bun its own instance of a request-scoped service, with the job as REQUEST, or share one instance per tenant. (143) | `Scope.REQUEST`, `ContextIdStrategy` | N | Y | 15-jobs/request-scope.ts | S | L | Jobs |
| how-to/add-a-jobs-admin-api | Add an admin API for NestJS background jobs | Mount @bunnery/jobs' management API in a NestJS app on Bun with BunJobsApiModule, protected by the Nest guards you already use for your own routes. (147) | `BunJobsApiModule`, `guardsAuthorize` | N, roles.guard.ts | Y | 05-jobs-api/module.ts, 15-jobs/api-guards.ts | M | M | Jobs |
| how-to/add-a-jobs-dashboard | Add a jobs dashboard to a NestJS app | Serve @bunnery/ui's ready-made background jobs dashboard in a NestJS app on Bun, beside the jobs API, with one Nest guard deciding who may open either. (151) | `jobsUi()` on the adapter + `guardsAuthorize` | N | Y (curl the shell; no drawing) | 06-jobs-ui/mount.ts | M | H | With |
| how-to/watch-another-apps-jobs | Watch another app's background jobs in NestJS | Run NestJS code each time a job fails in another service on Bun, over that service's jobs API live events, with BunJobsLiveModule and @OnJobsLiveEvent. (151) | `BunJobsLiveModule` | N, pager.service.ts | Y | 16-encryption/jobs-live-module.ts | M | L | With |
| how-to/cache-get-responses | Cache NestJS GET responses on Bun | Cache whole answers of NestJS GET routes on Bun with BunCacheInterceptor: set a time to live, answer 304 with ETags, and clear entries by tag on a change. (154) | interceptor, tags, SWR | N, prices.controller.ts | Y | 11-cache/interceptor.ts | M | H | Cache |
| how-to/cache-with-redis | Keep the NestJS cache in Redis on Bun | Share one NestJS cache between every copy of your app on Bun by keeping it in Redis instead of memory, with the same @Cacheable and interceptor code. (149) | `forRootAsync` with the Redis driver | N | N (Redis) | 11-cache/module-and-decorators.ts | S | H | Cache |
| how-to/safe-retries-with-idempotency-keys | Make a NestJS POST safe to retry | Stop a retried NestJS POST on Bun from charging or creating twice: @Idempotent() runs the handler once per Idempotency-Key and replays its first answer. (152) | `BunIdempotencyInterceptor` | N, payments.controller.ts | Y | 11-cache/idempotency.ts | M | M | Cache |
| how-to/cache-for-signed-in-visitors | Cache NestJS answers for signed-in visitors | Cache NestJS answers on Bun per session cookie, ignore analytics cookies, and keep a private answer out of the shared cache, so nobody sees another's page. (155) | `ignoreCookies`, `varyBy: ["cookie"]` | N | Y | 11-cache/cookies.ts | S | L | Cache |
| how-to/rate-limit-before-routing | Rate limit every request before NestJS | Count every request to a NestJS app on Bun, unknown paths included, and refuse a burst with 429 before routing, guards or controllers spend any time on it. (155) | adapter `throttle` option | N | Y | 14-throttle/throttling.ts | S | L | Cache |
| how-to/count-only-failed-requests | Count only failed requests toward a limit | Make a NestJS rate limit on Bun count only failed logins or only successful calls, and give each customer plan its own limit, with BunThrottlerModule. (150) | `skipSuccessfulRequests`, per-plan `limit` | N | Y | 14-throttle/refunds.ts | M | M | Cache |
| how-to/add-a-captcha | Add a CAPTCHA to a NestJS form on Bun | Ask for a CAPTCHA on a NestJS login or sign-up route on Bun with SecurityModule and @RequireCaptcha, using Turnstile, hCaptcha, reCAPTCHA or proof of work. (155) | `captchaProviders`, `@RequireCaptcha` (split from /nest/security/) | N, login.controller.ts | N (a browser solves it) | none in examples/nest | M | H | Sec |
| how-to/verify-partner-calls | Verify a partner's signed calls in NestJS | Accept calls from a partner company only when they are signed with its registered key, in a NestJS app on Bun, with @bunnery/security's PartnerGuard. (149) | `PartnerGuard`, `rawBody: true` | N, partner.ts | Y | none in examples/nest | M | L | Sec |
| how-to/verify-signed-requests | Verify RFC 9421 signed requests in NestJS | Check the HTTP message signature on each request to a NestJS route on Bun with a guard built on @bunnery/signatures, and refuse a request that is replayed. (155) | a signatures guard, replay store | N, signature.guard.ts, send.ts | Y | 20-signatures/webhook.ts | M | L | Sec |
| how-to/require-a-role | Allow only admins on a NestJS route on Bun | Let only people with the admin role reach some NestJS routes on Bun with @RequireRoles, after better-auth sign-in, and read the 403 everyone else gets. (151) | `@RequireRoles`, `@AllowAnonymous` | N, auth.ts | Y (memory database) | examples/auth/03-nest | S | H | Sec |
| how-to/test-signed-in-routes | Test NestJS routes that need sign-in on Bun | Sign a test user in and call guarded NestJS routes on Bun from bun test, with no browser and no server bound to a port, through the adapter's fetch(). (150) | sign-up then cookie through `adapter.fetch` | auth.ts, app.module.ts, me.test.ts | Y | examples/auth/03-nest | M | M | Test |
| how-to/encrypt-file-uploads | Encrypt file uploads to a NestJS app on Bun | Hide a file's name, type and contents from every machine between the browser and your NestJS app on Bun, with @Encrypted() and the FileInterceptor you use. (155) | `@Encrypted` + `FileInterceptor`, two limits | N, page.ts | Y | 16-encryption/upload.ts | M | L | Sec |
| how-to/translate-responses | Translate NestJS responses on Bun | Answer each visitor of a NestJS app on Bun in their language, chosen from a cookie or Accept-Language, with @Locale(), @Text() and translated error answers. (156) | `I18nModule`, `problems` | N, messages.ts | Y | 18-i18n/i18n-module.ts | M | H | With |
| how-to/change-the-client-ca-without-a-restart | Change a NestJS app's client CA without restart | Make the NestJS listener on Bun refuse clients without a certificate from your CA, then move it to a new CA on the same port while it keeps serving requests. (157) | `mtls()` on the listener, `rotateListener()` | N, ca.ts | Y (`testCa()`) | 19-mtls/listener.ts | M | L | Sec |
| how-to/trust-certificates-by-spiffe-id | Trust client certificates by SPIFFE ID in NestJS | Accept client certificates in NestJS on Bun by SPIFFE ID, by a test of your own or from a registry read per request, so a new certificate needs no restart. (155) | guard `uris`, `match`, `thumbprints` function | N | Y | 19-mtls/guard.ts | M | L | Sec |
| how-to/test-without-a-server | Test a NestJS app on Bun without a server | Run requests through a NestJS app with bun test and no port: Test.createTestingModule with @bunnery/nest's adapter, adapter.fetch(), and a fake client IP. (154) | `adapter.fetch`, `overrideProvider`, `remoteAddress` | app.module.ts, todos.test.ts | Y | 02-http-adapter/middleware-and-versioning.ts, 16-encryption/socket-path.ts | M | H | Test |
| how-to/test-websocket-gateways | Test NestJS WebSocket gateways with bun test | Start a NestJS gateway on a free port in bun test, connect a real WebSocket client, wait for its replies without sleeping, and close everything after. (150) | `listen(0)`, a waiting client | chat.gateway.ts, chat.test.ts | Y | 04-websockets/fixtures/ws-client.ts | M | M | Test |
| differences-from-express | NestJS on Bun vs Express: what changes | The answers a NestJS app gives on Bun that differ from Express: text types, Buffers, body limits, query parsing, cookies, ETags and static file headers. (152) | idea page from "Known differences" | try.ts | Y (or none) | 02-http-adapter/express-parity.ts | M | H | Idea |

---

# PART B: @bunnery/ui

## B1. What the package does

Every bunnery browser UI, prebuilt React apps served by a @bunnery/common router. It mounts on @bunnery/common's `BunHttpAdapter` or `BunRouter`, or on @bunnery/nest's adapter. Assets are hash-named and immutable, with Subresource Integrity (SRI) and a strict CSP, and nothing comes from a CDN. React and TanStack Query are bundled in. Each UI's domain package is an optional peer.

Subpath exports, one line each:

| Export | For |
|---|---|
| `.` | browser-safe shared types: `UiTheme`, the `unauthorized` types and defaults, `ASSET_CACHE_CONTROL` |
| `./jobs` | `jobsUi()`, the jobs dashboard for `createJobsApi` |
| `./jobs/browser` | its browser-safe config contract |
| `./jobs/mount`, `./jobs/mount.css` | `mountJobsUi()` in your own page, React bundled |
| `./jobs/embed` | `<JobsConsole>` for your React 19 app |
| `./security` | `securityUi()`, the security dashboard for `createSecurityApi`; `securityStepUpUrl` |
| `./security/browser` | config contract, `securityStepUpUrl` |
| `./security/mount`, `./security/mount.css` | `mountSecurityUi()` |
| `./security/embed` | `<SecurityConsole>` |
| `./idle/mount`, `./idle/mount.css` | `mountIdleTimeout()` over any app |
| `./idle/embed` | `<IdleTimeout>`, `useIdleTimeout()` |
| `./docs` | `docsUi()`, the self-hosted OpenAPI 3.1 / AsyncAPI 3.0 viewer |
| `./docs/browser` | config contract and the `unauthorized` helpers |
| `./docs/mount`, `./docs/mount.css` | `mountDocsUi()` |
| `./docs/hosted` | what `docsRouter`'s `"self-hosted"` viewer loads |
| `./docs/embed` (+ `/routing`, `/router`, `/context`, `/permissions`, `/client`, `/errors`, `/unauthorized`) | the viewer's screens as TSX source, for your bundler |
| `./auth` | `authUi()`, the better-auth sign-in pages; `authUiLinks()` |
| `./auth/browser` | `AuthUiConfig`, `checkField`, `safeReturnTo`, message keys |
| `./auth/mount`, `./auth/mount.css` | `mountAuthUi()` |
| `./auth/embed` | the sign-in pages as React components |
| `./lib/...`, `./package.json` | path aliases and the manifest |

What every UI shares:

- `authorize` (`UiAuthorize`) and `unauthorized` (a 303 to sign-in);
- `theme` (tokens, contrast warnings), `layout`, `shell` (full, tabs or none), `brand`, `sections`;
- language: `locale`, `messages`, `i18n`, `machineTranslation`, right to left;
- `imageSources`, `stylesheet`, `encryption`, `middleware`, `csrfHeader`.

Peers: `@bunnery/jobs`, `@bunnery/security`, `@bunnery/auth` with `better-auth`, `@bunnery/encryption`, `@bunnery/client`, `react`, `react-dom`, `@tanstack/react-query` (the last three only for the embeds).

## B2. Existing guide pages (description length in brackets)

- `/ui/` [146]: what the dashboards are, where to start.
- `/ui/quick-start/` [158]: the jobs dashboard beside the jobs API, plain @bunnery/common.
- `/ui/docs-viewer/` [158]: `docsUi()`, plus a section "Already using `docsRouter`?".
- `/ui/themes-and-layout/` [156]: colours, layout, frame, mounted colours.
- `/ui/mistakes/` [158].
- `/ui/how-to/send-visitors-to-sign-in/` [160]: `unauthorized` with `authUi`.
- `/ui/how-to/add-sign-in-pages/` [148]: `authUi()` beside better-auth.
- `/ui/how-to/translate-a-dashboard/` [160]: languages, your own words, API errors, checking a translation.
- `/ui/how-to/add-your-own-sign-up-fields/` [134, short].
- `/ui/how-to/send-sign-in-emails/` [123, short]: e-mails, texts, invitations, failures.
- `/ui/how-to/brand-the-sign-in-pages/` [128, short].
- `/ui/how-to/sign-in-inside-your-react-app/` [147]: `/auth/embed`.

Flags:

- **Weak search titles:**
  - "Serve your API's reference from your own server" has neither "OpenAPI" nor "docs". Suggest "Self-hosted OpenAPI docs viewer for Bun" (39).
  - The three sign-in how-tos never say "better-auth". Suggest:
    - "Brand better-auth sign-in pages in Bun" (38);
    - "Add custom sign-up fields to better-auth" (40);
    - "Send better-auth sign-in e-mails and texts" (42).
- **Descriptions outside 140–160:**
  - add-your-own-sign-up-fields (134). Suggested, 146: "Ask for a company, a plan or a team size at better-auth sign-up, declared once so the sign-up form and better-auth refuse exactly the same values."
  - brand-the-sign-in-pages (128). Suggested, 151: "Give @bunnery/ui's better-auth sign-in pages your name, logo, colours in light and dark, and your own words, each value checked when the server starts."
  - send-sign-in-emails (123). Suggested, 159: "Wire better-auth's e-mail and text callbacks to your mail service so each sign-in, reset, confirmation and invitation link lands on the right @bunnery/ui page."
- **Pages that cover several use cases:**
  - themes-and-layout covers colours, layout, the frame and mounted colours. Split the frame and sections into how-to/hide-dashboard-sections.
  - send-sign-in-emails covers e-mails, texts, invitations and failures. Acceptable, but magic link deserves its own page.
  - docs-viewer covers `docsUi` and `docsRouter` self-hosted. The `docsRouter` swap becomes how-to/serve-api-docs-without-a-cdn.
- **Missing from the ui section:** there is no page for the security dashboard (only course step 8, `/security/course/control-plane/`). There is none for mounting or embedding the jobs and security dashboards (themes-and-layout mentions them), none for the idle timeout over your own app (`/auth/idle-timeout/` covers the security dashboard side), and none for the Nest side.

## B3. Runnable examples in examples/ui that no site page covers

- **auth**
  - `05-options/options.ts`: hidden pages, `returnOrigins`, `trustDevice`, `captcha`, `authUiLinks`. Partly covered.
  - `06-browser/defended-sign-in.ts`: a CAPTCHA rule solved by the page, a 429 countdown.
  - `06-browser/mount.ts`: `mountAuthUi`.
  - Covered: `01-pages` (partly), `02-fields`, `03-embed`, `04-guides/*` (the guides' own checks).
- **docs**
  - `01-mount/fetch-and-encryption.ts`: `mountDocsUi` with `fetch` and `encryptor`.
  - `03-embed/bundle.ts`: the docs screens in your React app.
  - Partly covered: `02-language` and `04-theme` (font, radius on `docsRouter`).
- **i18n**
  - `02-mount/mount-languages.ts`: a mounted UI's languages, `setLocale`.
  - `03-embed/embed-languages.ts`.
  - `04-host-menu/mount-menu.ts` and `section-labels.ts`: `onSectionLabels`, `jobsSectionLabels`.
  - Covered: `01-served/*`.
- **idle:** `01-mount/over-your-app.ts`, `02-embed/idle-timeout-component.ts`.
- **jobs**
  - `02-serving/shell-and-assets.ts`: testing what the page serves.
  - `03-deployments/cross-origin.ts`.
  - `04-screens/deep-links.ts`, `04-screens/permissions.ts`.
  - `05-demo/seeded-demo.ts`.
  - `06-browser/*`: dashboard tasks. Not covered:
    - `pause-and-retry`, `job-actions`, `workers`, `add-flow`, `job-defaults-panel`;
    - `jobs-paging`, `overview-range`, `live-events`, `providers`;
    - `runner-and-job-tools`, `api-docs`, `accessibility`, `frame-and-sections`.

    `mount-theme` is partly covered and `served-encryption` is covered by `/encryption/how-to/encrypt-the-consoles/`.
  - `07-embed/jobs-console.ts`, `07-embed/transport.ts`.
  - `11-language/machine-translation.ts`, `11-language/in-the-browser.ts` (right to left, the picker).
  - Option tours (`10-options`) are reference material.
- **security**
  - `01-screens/names-and-partners.ts`, `01-screens/permissions.ts`.
  - `02-mount/beside-the-api.ts` (the course covers it partly), `02-mount/mount-tags.ts`, `02-mount/step-up-page.ts`.
  - `03-idle/idle-messages.ts`, `03-idle/idle-timeout.ts` (wording).
  - `04-embed/security-console.ts`, `04-embed/transport.ts`.
  - `05-language/machine-translation.ts`.
  - Covered: `02-mount/encrypted-api.ts`.

## B4. README and guide use cases with no page

- **Jobs UI (README and guides/jobs.md):**
  - options: `apiUrl` cross-origin, `sections`, `csrfHeader`, `authorize` with its fail-closed rules, `middleware`;
  - the screens and URL parameters (deep links), what each element needs (permissions), runners, API docs, refreshing, stack traces, accessibility;
  - "Mounting on NestJS", "Testing without a socket", "Security notes" (CSP, `connect-src`, `X-Forwarded-Proto` with trust proxy);
  - executor health on the Workers page.
- **Security UI (README and guides/security.md):**
  - every screen;
  - scopes, what each element needs, live updates;
  - step-up and the step-up page, the idle timeout and its wording, break-glass sign-in;
  - `operatorNames`, partners;
  - accessibility, languages, mounting and embedding, testing without a socket.
- **Docs viewer:**
  - AsyncAPI (channels, operations, messages, limits, close codes), thunk documents, `x-tagGroups`, the try-it panel and `csrfHeader`, `extensions`;
  - sign-in redirect, languages, mounting and styling;
  - embedding the screens, and `/docs/hosted` for `docsRouter`.
- **Sign-in pages:**
  - social providers ("Continue with …"), `/sign-in/link` (magic link), `/sign-in/code` (email OTP);
  - `/two-factor` and `/account/two-factor`;
  - account pages (`/account`, `/account/security`, `/account/sessions`), organisations and invitations, `/error`;
  - `pages` (hide sign-up or the reset), `returnOrigins`, `authBase` cross-origin, `trustDevice`;
  - CAPTCHA (better-auth `captcha()` with `siteKey`, `version`, `widgets`; @bunnery/security CAPTCHA rules);
  - `/auth/mount` and `/auth/embed`.
- **Options every UI takes:** `brand`, `imageSources`, `stylesheet`, `density`, `encryption`, `machineTranslation`.
- **Authorization:** one `UiAuthorize` shared by three UIs; `statuses`; `returnParam`.
- **Themes:** the custom properties and restyling. **Language and direction:** right to left, `localeSource`, `machineTranslation`. **Frame and sections**, **Your brand**, **Hiding sections**, **Forms**.
- **The mount stylesheet** and **Mounting a UI in your page:** `onNavigate`, `onSectionLabels`, `setTheme`, `setLocale`, `unmount`, `headers`, `credentials`, `fetch`, `encryptor`, plus mount tags from the router.
- **Idle timeout over your own app:** mount and embed.
- **What a UI serves:** assets, the shell, `config.json`, `mount.js`.
- **Cross-package:** ui + security control plane; ui + jobs on Nest (proposed in Part A); ui + common `docsRouter` self-hosted; ui + auth (sign-in for every dashboard is covered by send-visitors-to-sign-in); ui + i18n machine translation; ui + encryption (covered by `/encryption/how-to/encrypt-the-consoles/`, which covers both served and mounted).
- **Migration positioning:** the ui README and its guides do not position against Bull Board, Swagger UI or Redoc. The jobs guide says only that "No Swagger UI or AsyncAPI bundle is loaded". @bunnery/common's README does name its CDN viewers (Scalar, the default; Swagger UI; Redoc) against the `"self-hosted"` viewer. That justifies a "docs without a CDN" page. I propose no "Bull Board alternative" page; the jobs dashboard pages target the generic searches instead.
- **Plain `Bun.serve`:** the README says to mount on `BunHttpAdapter`, `BunRouter` or the Nest adapter, and gives no plain `Bun.serve` recipe. `router.fetch()` exists, but I propose no page until the README states that path.

## B5. Proposed new pages, @bunnery/ui (37)

Files legend: **S** = `server.ts` in `examples/docs/ui/<page>/`; other files are named.

Groups:

- **Idea** = One idea at a time
- **JobsD** = Jobs dashboard (new)
- **SecD** = Security dashboard (new)
- **Docs** = Docs viewer (new)
- **Own** = In your own page (new: mount and embed)
- **Look** = Look and language (new)
- **SignIn** = Sign-in pages (new; move the existing sign-in how-tos here)
- **Test**
- **Dep** = Deploy

| Address /ui/ | Title | Description (count) | Use case | Files | Check | Builds on | Size | Search | Group |
|---|---|---|---|---|---|---|---|---|---|
| jobs-dashboard | What the background jobs dashboard shows | A tour of @bunnery/ui's jobs dashboard for Bun: queues, jobs, workers, runners, live events and the API reference, what each screen is for and who may use it. (158) | idea: the screens and their permissions | none | N (idea) | jobs/06-browser/* | L | M | Idea |
| security-dashboard | What the security dashboard shows | A tour of @bunnery/ui's security dashboard for Bun: traffic, policies, rules, bans, events, audit, approvals, agents, partners and alerts, screen by screen. (156) | idea: screens, scopes, `operatorNames` | none | N (idea) | security/01-screens/* | L | M | Idea |
| ways-to-show-a-dashboard | Served, mounted or embedded: pick a dashboard | Three ways to show a @bunnery/ui dashboard: its own page, mounted in your admin page, or a React component. What each asks of you, and when to pick it. (151) | idea: served, mount or embed; defaults that differ | none | N (idea) | none | M | L | Idea |
| dashboard-security | How @bunnery/ui keeps your admin pages safe | Why @bunnery/ui dashboards load nothing from another site: a strict security policy, checked script files, page checks apart from data checks, and no secrets. (158) | idea: CSP, SRI, "shell auth is not API auth" | S | Y (curl headers) | jobs/02-serving/shell-and-assets.ts | M | L | Idea |
| how-to/add-a-security-dashboard | Add a security dashboard to your Bun app | Serve @bunnery/ui's security dashboard beside @bunnery/security's control plane in one Bun app, on a memory store, and open its traffic and bans screens. (153) | `securityUi()` + `createSecurityApi` | S | Y (curl shell and API) | security/02-mount/beside-the-api.ts | M | H | SecD |
| how-to/give-read-only-access | Give read-only access to the jobs dashboard | Let some people look at queues and jobs in @bunnery/ui's dashboard while only admins may pause, retry or delete, decided by the jobs API's own permission check. (160) | API `authorize` per action; the UI hides what is denied | S | Y (curl 403) | jobs/04-screens/permissions.ts | M | M | JobsD |
| how-to/serve-the-dashboard-on-another-origin | Serve the jobs dashboard on another origin | Put @bunnery/ui's jobs dashboard on one address and the jobs API on another, with apiUrl, and the three settings the API needs so the browser may call it. (154) | `apiUrl`, cors, `csrf.allowedOrigins`, `websocket.allowedOrigins` | api.ts, S | Y | jobs/03-deployments/cross-origin.ts | M | M | Dep |
| how-to/hide-dashboard-sections | Hide sections of a @bunnery/ui dashboard | Leave screens out of a @bunnery/ui jobs or security dashboard, such as summoning or partners, and choose how much of its own header and menu it draws. (150) | `sections`, `shell` (split from themes-and-layout) | S | Y (config in shell) | jobs/06-browser/frame-and-sections.ts | S | L | Look |
| how-to/link-to-a-job | Link straight to a job in the jobs dashboard | Build links that open @bunnery/ui's jobs dashboard on one queue, one job, a filtered tab, a worker or a runner's log, from an alert, a chat message or a ticket. (160) | URL parameters, deep links | S | Y (each link answers the shell) | jobs/04-screens/deep-links.ts | S | L | JobsD |
| how-to/try-the-dashboard-with-demo-data | Try the jobs dashboard with demo data | Start @bunnery/ui's jobs dashboard over a seeded demo, with queues in every state, workers in two services and runners, and watch every screen change live. (155) | seeded demo | S | Y (counts from the API) | jobs/05-demo/seeded-demo.ts | M | L | JobsD |
| how-to/retry-failed-jobs-from-the-dashboard | Retry failed jobs from the jobs dashboard | Find the jobs that gave up in @bunnery/ui's jobs dashboard, read why each failed, then retry, promote or delete them, or pause the whole queue while you fix it. (160) | dead jobs, retry, pause, clean | S | N (browser) | jobs/06-browser/pause-and-retry.ts, job-actions.ts | M | M | JobsD |
| how-to/manage-workers-from-the-dashboard | Pause and stop workers from the jobs dashboard | See every worker of every service in @bunnery/ui's jobs dashboard, grouped by host, then pause, resume, stop or start one, or change its settings there. (152) | Workers screens | S | N (browser) | jobs/06-browser/workers.ts | M | L | JobsD |
| how-to/test-a-dashboard | Test a @bunnery/ui dashboard with bun test | Check the page a @bunnery/ui dashboard serves, its security headers, its settings and its sign-in refusals, in bun test with no browser and no port bound. (154) | `router.fetch`, reading the config | S, dashboard.test.ts | Y | jobs/02-serving/shell-and-assets.ts | S | M | Test |
| how-to/confirm-risky-changes-with-step-up | Confirm risky security changes with a step-up | Ask an operator of @bunnery/ui's security dashboard to type their password or code again before a dangerous change, with the dashboard's own step-up page. (154) | `stepUp: { endpoint }`, `stepUpHandler` | S, auth.ts | Y (curl the step-up page) | security/02-mount/step-up-page.ts | M | L | SecD |
| how-to/break-glass-sign-in | Sign in to the security dashboard in an outage | Let one emergency account into @bunnery/ui's security dashboard when your normal sign-in is down, with a password and authenticator code, every use audited. (156) | break-glass account, `breakGlass` | S | N (needs an authenticator code) | none | S | L | SecD |
| how-to/idle-timeout-over-your-app | Sign out idle users of your own admin app | Put @bunnery/ui's idle-timeout warning, lock screen and signed-out screen over any admin page, React or not, driven by @bunnery/security's session policy. (154) | `mountIdleTimeout()` | S, index.html, page.ts | N (browser) | idle/01-mount/over-your-app.ts | M | M | Own |
| how-to/idle-timeout-in-react | Add an idle timeout to a React app | Wrap a React 19 app in @bunnery/ui's IdleTimeout component, so an inactive person is warned, then locked out or signed out, with your app's state kept. (151) | `<IdleTimeout>`, `useIdleTimeout` | S, app.tsx | N (browser) | idle/02-embed/idle-timeout-component.ts | M | H | Own |
| how-to/serve-api-docs-without-a-cdn | Serve API docs without a CDN in Bun | Swap the Scalar, Swagger UI or Redoc page that docsRouter loads from a CDN for @bunnery/ui's self-hosted viewer, so your API reference works offline. (149) | `viewer: { openapi: "self-hosted" }` (split from docs-viewer) | S | Y (curl CSP shows no CDN) | examples/common/13-api-docs | S | M | Docs |
| how-to/show-an-asyncapi-document | Show an AsyncAPI document in your Bun app | Turn an AsyncAPI 3.0 document into a readable reference of channels, messages, limits and close codes, served by your Bun app with @bunnery/ui's docs viewer. (157) | `docsUi({ document: thunk })` | S, events.asyncapi.ts | Y (curl `document.json`) | none (README example) | S | M | Docs |
| how-to/api-reference-in-your-react-app | Show an API reference inside your React app | Render @bunnery/ui's OpenAPI and AsyncAPI reference screens inside your own React 19 app, bundled with your React and your TanStack Query client. (145) | `/docs/embed` | S, app.tsx | N (bundle and browser) | docs/03-embed/bundle.ts | M | L | Docs |
| how-to/mount-a-dashboard-in-your-page | Show the jobs dashboard inside your admin page | Draw @bunnery/ui's jobs dashboard in your own admin page's content area with mountJobsUi(), under your header and menu, with your router owning the history. (156) | `mountJobsUi`, `mount.css`, `onNavigate`, `unmount`, mount tags | S, page.ts, index.html | N (browser) | i18n/04-host-menu/mount-menu.ts, security/02-mount/mount-tags.ts | M | H | Own |
| how-to/jobs-console-in-react | Render the jobs dashboard as a React component | Put @bunnery/ui's jobs dashboard in your React 19 app as JobsConsole, bundled with your React, inside your routes, providers and your own query client. (151) | `<JobsConsole>`, `location`, `queryClient` | S, app.tsx | N (browser) | jobs/07-embed/jobs-console.ts | M | H | Own |
| how-to/security-console-in-react | Render the security dashboard in React | Put @bunnery/ui's security dashboard in your React 19 app as SecurityConsole, with some sections left out, your colours, and navigation through your router. (156) | `<SecurityConsole>` | S, app.tsx | N (browser) | security/04-embed/security-console.ts | M | M | Own |
| how-to/build-your-menu-from-dashboard-sections | Build your menu from a dashboard's sections | Draw your own side menu for a mounted @bunnery/ui dashboard, with each section named in the language the dashboard shows, updated when the language changes. (156) | `onSectionLabels`, `jobsSectionLabels` | menu.ts | Y (`section-labels` needs no browser) | i18n/04-host-menu/section-labels.ts | S | L | Own |
| how-to/send-dashboard-calls-through-your-fetch | Send a dashboard's API calls through your fetch | Make a mounted @bunnery/ui dashboard send every API call through your own fetch, with a bearer token, your CSRF header and cookies, to trace or route them. (155) | `fetch`, `headers`, `credentials`, `csrfHeader` | page.ts, S | N (browser) | jobs/07-embed/transport.ts, docs/01-mount/fetch-and-encryption.ts | M | M | Own |
| how-to/add-your-logo | Add your logo to a @bunnery/ui dashboard | Show your company's name and logo, in light and dark versions, in the header of @bunnery/ui's dashboards, with the image served by your app or a host you allow. (160) | `brand`, `imageSources` | S, logo.svg | Y (config and CSP in the shell) | jobs/10-options/shared-options.ts | S | M | Look |
| how-to/restyle-a-dashboard | Restyle a dashboard with your own stylesheet | Change a @bunnery/ui dashboard's colours, font and corners from your own CSS file through its stable custom properties, on its own page or mounted in yours. (156) | `stylesheet`, the custom properties | S, brand.css | Y (link order in the shell) | jobs/06-browser/mount-theme.ts | S | L | Look |
| how-to/machine-translate-a-dashboard | Machine-translate a dashboard into any language | Show @bunnery/ui's dashboards in a language they do not ship by asking your translator for the missing text, once, cached, and checked against the English. (155) | `machineTranslation` with an i18n translator | S, translator.ts | Y (a counting translator, `app.fetch`) | jobs/11-language/machine-translation.ts | M | M | Look |
| how-to/show-a-dashboard-right-to-left | Show a dashboard right to left in Arabic | Serve @bunnery/ui's dashboards in Arabic, Hebrew or Persian with the whole page mirrored right to left, and let each reader pick their language in the header. (158) | right-to-left locale, the picker | S, messages.ts | partly (the served `lang`/`dir`; the mirroring needs a browser) | jobs/11-language/in-the-browser.ts | S | L | Look |
| how-to/serve-a-dashboard-behind-a-proxy | Serve a dashboard behind a proxy or prefix | Serve a @bunnery/ui dashboard under a path such as /admin behind nginx or a load balancer, with the right HTTPS socket address and a security policy that holds. (160) | `basePath`, trust proxy and `wss` in `connect-src` | S | Y (curl with `X-Forwarded-Proto`, read CSP) | none (guides/jobs.md "Security notes") | M | M | Dep |
| how-to/add-google-and-github-sign-in | Add Google and GitHub sign-in buttons | Show "Continue with Google" and "Continue with GitHub" on @bunnery/ui's sign-in pages by turning the providers on in better-auth, with no change to the pages. (158) | social providers | S, auth.ts | Y (`config.json` lists them; no real OAuth) | auth/01-pages/pages.ts | S | H | SignIn |
| how-to/sign-in-with-a-magic-link | Sign in with a magic link in Bun | Let people sign in to your Bun app from a link sent by e-mail, with better-auth's magicLink plugin and @bunnery/ui's ready-made sign-in page for it. (148) | `/sign-in/link`; mention email OTP `/sign-in/code` | S, auth.ts | Y (link written to a file, as send-sign-in-emails does) | auth/04-guides/emails.ts | M | H | SignIn |
| how-to/add-two-factor-sign-in | Add two-factor sign-in with an authenticator | Ask for a code from an authenticator app after the password, with better-auth's twoFactor plugin and @bunnery/ui's set-up, prompt and backup code pages. (152) | `/two-factor`, `/account/two-factor`, `trustDevice` | S, auth.ts | N (an authenticator) | auth/05-options/options.ts | M | H | SignIn |
| how-to/add-a-captcha-to-sign-in | Add Turnstile or reCAPTCHA to sign-in pages | Draw Cloudflare Turnstile, hCaptcha or reCAPTCHA on @bunnery/ui's sign-in and sign-up forms from better-auth's captcha plugin, the secret kept on the server. (157) | `captcha: { siteKey, version, widgets }`, CSP hosts | S, auth.ts | N (widget) | auth/06-browser/defended-sign-in.ts | M | H | SignIn |
| how-to/let-people-manage-their-account | Let people manage their account and devices | Give signed-in people @bunnery/ui's account pages: their profile, password, e-mail address and every device they are signed in on, each one signed out there. (157) | `/account`, `/account/security`, `/account/sessions` | S, auth.ts | N (browser) | auth/01-pages/pages.ts | M | M | SignIn |
| how-to/turn-off-public-sign-up | Turn off public sign-up on your sign-in pages | Make your Bun app invite-only by hiding @bunnery/ui's sign-up and password-reset pages, even though better-auth serves them, and keep sign-in for the invited. (158) | `pages: { signUp: false, forgotPassword: false }` | S | Y | auth/05-options/options.ts | S | M | SignIn |
| how-to/mount-the-sign-in-pages | Mount the sign-in pages in any web page | Draw @bunnery/ui's sign-in pages inside your own page's layout with mountAuthUi(), React or not, and tell your router where to go after sign-in and sign-out. (157) | `mountAuthUi`, `configUrl`, `onSignedIn` | S, page.ts | N (browser) | auth/06-browser/mount.ts | M | L | SignIn |

Not proposed, because an existing page covers it:

- encrypting served or mounted consoles (`/encryption/how-to/encrypt-the-consoles/`);
- one sign-in page for every dashboard (send-visitors-to-sign-in);
- translating API errors (translate-a-dashboard);
- dark mode and colours (themes-and-layout).

---

## C. Internal linking

**Nest**

- `/nest/` ("What is in it") and `/nest/adapter/`: link to differences-from-express, limit-request-body-size, enable-cors, shut-down-gracefully, client-ip-behind-a-proxy and serve-over-https.
- `/nest/adapter/` "Where it differs from Express": replace the section with a link to differences-from-express.
- `/nest/quick-start/`:
  - "Before you go live" links to run-in-docker, shut-down-gracefully and limit-request-body-size;
  - "Next" links to test-without-a-server.
- `/nest/how-to/move-from-express/`: links to the other Migrate pages (move-from-socket-io, move-uploads-from-multer, move-from-cache-manager, move-from-nestjs-throttler), upgrade-to-nestjs-12 and differences-from-express.
- `/nest/websockets/`: links to authenticate-websockets, websocket-namespaces, acknowledge-websocket-messages, send-websocket-errors, send-to-websocket-rooms, validate-websocket-messages, test-websocket-gateways and typed-websocket-client.
- `/nest/validation/` "Other ways to check": links to validate-with-valibot-or-arktype, validate-params-query-and-headers and validate-responses.
- `/nest/jobs/`:
  - "Run something every night" becomes a link to schedule-cron-jobs;
  - "Next" links to retry-failed-jobs, test-background-jobs, add-a-jobs-dashboard and add-a-jobs-admin-api.
- `/nest/cache/`:
  - "Cache whole answers" links to cache-get-responses;
  - "Before you go live" links to cache-with-redis;
  - add a link to safe-retries-with-idempotency-keys.
- `/nest/security/`:
  - the CAPTCHA section links to add-a-captcha;
  - the throttler note links to move-from-nestjs-throttler;
  - also link rate-limit-before-routing and count-only-failed-requests.
- `/nest/auth/` and `/auth/nestjs/`: link to require-a-role, test-signed-in-routes and `/nest/how-to/add-sign-in-pages/`.
- `/nest/api-docs/`: links to swagger-without-a-cdn, typed-client-from-controllers and asyncapi-for-gateways.
- `/nest/how-to/server-sent-events/` "Next": links to broadcast-server-sent-events.
- `/nest/how-to/verify-a-webhook/`: links to verify-signed-requests (standard signatures) and verify-partner-calls.
- `/nest/client-certificates/` "Without a proxy": links to change-the-client-ca-without-a-restart and trust-certificates-by-spiffe-id.
- `/nest/encryption/`: links to encrypt-file-uploads.
- `/nest/mistakes/`:
  - "The app works on your computer, not in a container" links to run-in-docker;
  - "Request body exceeds the maximum allowed size" links to limit-request-body-size and raise-the-body-limit-for-one-route.

**Cross-section**

- `/i18n/` (which says it "works … in a NestJS app") links to `/nest/how-to/translate-responses/`.
- `/cache/idempotency/` (its Nest bullet) links to `/nest/how-to/safe-retries-with-idempotency-keys/`.
- `/jobs/management/` links to `/nest/how-to/add-a-jobs-admin-api/` and `/ui/jobs-dashboard/`.
- `/common/api-docs/` links to `/ui/how-to/serve-api-docs-without-a-cdn/`.
- `/client/generate/` links to `/nest/how-to/typed-client-from-controllers/`.

**UI**

- `/ui/` "Where to start": links to the three idea pages (jobs-dashboard, security-dashboard, ways-to-show-a-dashboard), how-to/add-a-security-dashboard, and `/nest/how-to/add-a-jobs-dashboard/` for Nest users.
- `/ui/quick-start/`:
  - "Before you put it online" links to dashboard-security, give-read-only-access and serve-a-dashboard-behind-a-proxy;
  - "Next" links to jobs-dashboard and mount-a-dashboard-in-your-page.
- `/ui/themes-and-layout/`:
  - its frame paragraph becomes a link to hide-dashboard-sections;
  - its mounted-colours section links to restyle-a-dashboard and add-your-logo.
- `/ui/docs-viewer/` "Already using docsRouter?": links to serve-api-docs-without-a-cdn, plus show-an-asyncapi-document and api-reference-in-your-react-app.
- `/ui/how-to/translate-a-dashboard/`: links to machine-translate-a-dashboard, show-a-dashboard-right-to-left and build-your-menu-from-dashboard-sections.
- `/ui/how-to/add-sign-in-pages/`: links to add-google-and-github-sign-in, sign-in-with-a-magic-link, add-two-factor-sign-in, add-a-captcha-to-sign-in, let-people-manage-their-account and turn-off-public-sign-up.
- `/ui/how-to/sign-in-inside-your-react-app/`: links to mount-the-sign-in-pages, for a page without React.
- `/ui/how-to/send-visitors-to-sign-in/`: links to give-read-only-access.

**Into the new UI pages from other sections**

- `/security/course/control-plane/` and `/security/control-plane/` link to `/ui/security-dashboard/` and `/ui/how-to/confirm-risky-changes-with-step-up/`.
- `/auth/idle-timeout/` links to `/ui/how-to/idle-timeout-over-your-app/` and `/ui/how-to/idle-timeout-in-react/`.
- `/security/how-to/captcha-after-failed-sign-ins/` links to `/ui/how-to/add-a-captcha-to-sign-in/`.
- `/encryption/how-to/encrypt-the-consoles/` links to `/ui/how-to/send-dashboard-calls-through-your-fetch/`.

**Menus**

The proposal adds about 80 Nest and 37 UI how-tos. That needs the new menu groups listed in A5 and B5 in `site/src/sections.ts`. Moving the existing how-tos into those groups changes no address, so no redirects are needed.
