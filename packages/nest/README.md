# `@bunnery/nest`

> Formerly `@kingsleyweb/bun-nest` (3.x and earlier).

The guides, a quick start and the reference are on
[the documentation site](https://bunnery.kingsleyweb.net/nest/).

Run NestJS applications on `Bun.serve`. Pass `new BunHttpAdapter()` to
`NestFactory.create` and the rest of the application stays plain NestJS:
modules, controllers, guards, pipes, interceptors, exception filters,
versioning, CORS, static files, file uploads and WebSocket gateways.

Underneath, routing is
[`@bunnery/common`](https://github.com/bunnery/bunnery/blob/develop/packages/common/README.md)'s
`BunRouter` (Express 5 semantics). Every request is a `BunRequest` /
`BunResponse` pair, which is what `@Req()` and `@Res()` hand you.

| Instead of | Use |
|---|---|
| `@nestjs/platform-express`'s `ExpressAdapter` | [`BunHttpAdapter`](#bunhttpadapter) |
| `@nestjs/platform-express`'s `FileInterceptor`, `FilesInterceptor`, … | [the file upload interceptors](#file-upload-interceptors) exported here |
| `@nestjs/platform-socket.io`'s `IoAdapter` (or `@nestjs/platform-ws`) | [`BunWebSocketAdapter`](#bunwebsocketadapter), over Bun's native WebSockets |
| `@nestjs/cache-manager`'s `CacheModule` and `CACHE_MANAGER` | [`BunCacheModule`](#the-cache-module) and `@InjectCache()`, over `@bunnery/cache`, with `@Cacheable`, `@CachePut` and `@CacheEvict` for service methods |
| `@nestjs/cache-manager`'s `CacheInterceptor`, `@CacheKey()`, `@CacheTTL()` | [`BunCacheInterceptor`](#the-cache-interceptor), with `@CacheKey`, `@CacheTTL`, `@CacheTags` and `@NoCache` (it reads cache-manager's `@CacheKey()`/`@CacheTTL()` too) |

**Requirements**

- **Bun ≥ 1.4.2** (`engines.bun`). Bun runs the shipped TypeScript source
  (`main` is `lib/index.ts`), so there is no build step on your side; your
  type checker reads the built declarations in `dts/` (`types`), so your
  compiler options never apply to this package's source.
- **NestJS 11.1.20 or later, or NestJS 12**: the peers `@nestjs/common` and
  `@nestjs/core` (`^11.1.20 || ^12.0.0`) and `rxjs` (`^7.1.0`) are required;
  `@nestjs/websockets` (the same range) is needed only for gateways. One
  build serves both majors, and both are tested, from the floors (11.1.20
  and 12.0.0) to the latest 11 and 12 releases (see
  [Compatibility](#compatibility-nest-11-and-12)). The floor is 11.1.20 because
  older 11 releases miss what this package is built on: `@Ack()` (`Ack`,
  `isAckHandledManually`) arrived in 11.1.7, the CORS delegate types this
  adapter implements in 11.1.14, and before 11.1.20 an `@Sse()` observable
  that errors before its first event answers `200` instead of `500`.
- The usual NestJS compiler options: `experimentalDecorators` and
  `emitDecoratorMetadata`, with `reflect-metadata` loaded.

## Table of contents

- [Installation](#installation)
- [Quick start](#quick-start)
- [NestJS 12](#nestjs-12)
  - [Upgrading from Nest 11](#upgrading-from-nest-11)
  - [Compatibility: Nest 11 and 12](#compatibility-nest-11-and-12)
- [`BunHttpAdapter`](#bunhttpadapter)
  - [Adapter options](#adapter-options)
  - [Adapter methods and properties](#adapter-methods-and-properties)
  - [Routing and typed routes](#routing-and-typed-routes)
    - [Mounting a @bunnery/common router](#mounting-a-bunnerycommon-router)
  - [Nest middleware](#nest-middleware)
  - [Responses: `@Redirect`, `StreamableFile`, `@Render`](#responses-redirect-streamablefile-render)
    - [Views: `@Render()` and `res.render()`](#views-render-and-resrender)
  - [Server-sent events: `@Sse()`](#server-sent-events-sse)
  - [Versioning](#versioning)
  - [CORS](#cors)
  - [Security headers and CSRF protection](#security-headers-and-csrf-protection)
  - [Static assets](#static-assets)
  - [Body parsing and raw bodies](#body-parsing-and-raw-bodies)
  - [Per-route parsing with `requestParsing()`](#per-route-parsing-with-requestparsing)
  - [Response compression](#response-compression)
  - [Error handling](#error-handling)
  - [Instrumentation hooks and response checks](#instrumentation-hooks-and-response-checks)
  - [Client IP behind proxies](#client-ip-behind-proxies-trust-proxy)
  - [Testing with `fetch()`](#testing-with-fetch)
  - [`listen()` and `close()`](#listen-and-close)
  - [Known differences from `@nestjs/platform-express`](#known-differences-from-nestjsplatform-express)
- [File upload interceptors](#file-upload-interceptors)
  - [Interceptors](#interceptors)
  - [Upload options and storages](#upload-options-and-storages)
  - [Module-level options (`MulterModule`)](#module-level-options-multermodule)
  - [Limits and where multipart is parsed](#limits-and-where-multipart-is-parsed)
  - [Upload errors](#upload-errors)
- [`BunWebSocketAdapter`](#bunwebsocketadapter)
  - [Gateways](#gateways)
    - [Gateways missing on Nest 11.2.10 and later](#gateways-missing-on-nest-11210-and-later-a-bun-bug)
  - [Namespaces and paths](#namespaces-and-paths)
  - [Gateway ports](#gateway-ports)
  - [Wire format](#wire-format)
  - [Replies: `WsResponse`, Promises and Observables](#replies-wsresponse-promises-and-observables)
  - [Acknowledgements](#acknowledgements)
  - [Exceptions](#exceptions)
  - [Validated gateways](#validated-gateways-validatemessage-emits-typedsocket)
  - [Flow control](#flow-control)
  - [The `websocket` option](#the-websocket-option)
    - [Headers and data on the 101](#headers-and-data-on-the-101)
  - [Authentication on upgrade](#authentication-on-upgrade)
  - [Standalone and custom adapters](#standalone-and-custom-adapters)
  - [Closing](#closing)
- [Validation](#validation)
  - [`@Validate`](#validate)
    - [Responses](#responses)
  - [`StandardSchemaPipe`](#standardschemapipe)
  - [`SchemaDto` and `StandardValidationPipe`](#schemadto-and-standardvalidationpipe)
  - [`ValidationExceptionFilter`](#validationexceptionfilter)
  - [`StandardValidationModule`](#standardvalidationmodule)
  - [Issues carry no received value](#issues-carry-no-received-value)
  - [Differences from Nest 12's `StandardSchemaValidationPipe`](#differences-from-nest-12s-standardschemavalidationpipe)
- [OpenAPI with `@nestjs/swagger`](#openapi-with-nestjsswagger)
  - [What the scanner sees, and what it does not](#what-the-scanner-sees-and-what-it-does-not)
  - [`setGlobalPrefix`](#setglobalprefix)
  - [`@Render`, beside the docs](#render-beside-the-docs)
  - [Two bundles, two origins](#two-bundles-two-origins)
- [Typed clients: documents from controllers](#typed-clients-documents-from-controllers)
  - [`@Describe`](#describe)
  - [`gatewayAsyncApi`: an AsyncAPI document from gateways](#gatewayasyncapi-an-asyncapi-document-from-gateways)
  - [`DevTypesModule`: the dev type sync](#devtypesmodule-the-dev-type-sync)
  - [`@Invalidates`: live invalidation](#invalidates-live-invalidation)
- [Jobs: `BunJobsModule`](#jobs-bunjobsmodule)
  - [The context: `forRoot` and `forRootAsync`](#the-context-forroot-and-forrootasync)
  - [Queues: `registerQueue` and `@InjectQueue`](#queues-registerqueue-and-injectqueue)
  - [Typed queues: `@QueueToken`](#typed-queues-queuetoken)
  - [Several contexts in one application](#several-contexts-in-one-application)
  - [Workers: `@Processor` and `@Process`](#workers-processor-and-process)
  - [The Nest pipeline around a job](#the-nest-pipeline-around-a-job)
  - [Parameter decorators](#parameter-decorators)
  - [Validating job data](#validating-job-data)
  - [How a job ends: guards, filters and pipes](#how-a-job-ends-guards-filters-and-pipes)
  - [Typed handlers](#typed-handlers)
  - [Request-scoped processors](#request-scoped-processors)
  - [Files and other threads: `registerWorker`](#files-and-other-threads-registerworker)
  - [Remote workers: `registerRemoteWorker`](#remote-workers-registerremoteworker)
  - [DI inside a file: `createProcessorContext`](#di-inside-a-file-createprocessorcontext)
  - [Summoned workers: `runSummonedApplication`](#summoned-workers-runsummonedapplication)
  - [Remote executors: `@RemoteHandler`](#remote-executors-remotehandler)
  - [The registry: `@DefineJob`](#the-registry-definejob)
  - [Events](#events)
  - [Scheduling: `@Cron` and `@Every`](#scheduling-cron-and-every)
  - [Runners: `registerRunner`](#runners-registerrunner)
  - [Remote runners: `registerRemoteRunner`](#remote-runners-registerremoterunner)
  - [Starting and draining](#starting-and-draining)
  - [The checks at boot](#the-checks-at-boot)
  - [Testing jobs: `./jobs/testing`](#testing-jobs-jobstesting)
  - [Health: `./jobs/terminus`](#health-jobsterminus)
- [The jobs API module](#the-jobs-api-module)
  - [Nest guards as `authorize`: `guardsAuthorize`](#nest-guards-as-authorize-guardsauthorize)
  - [The jobs UI, with no module](#the-jobs-ui-with-no-module)
  - [Mounting, injection and shutdown](#mounting-injection-and-shutdown)
  - [Sharing the server with gateways](#sharing-the-server-with-gateways)
  - [Installing @bunnery/jobs is what makes the subpath compile](#installing-bunneryjobs-is-what-makes-the-subpath-compile)
- [The cache module](#the-cache-module)
  - [Modules, names and shutdown](#modules-names-and-shutdown)
  - [`@Cacheable`, `@CachePut`, `@CacheEvict`](#cacheable-cacheput-cacheevict)
  - [The cache interceptor](#the-cache-interceptor)
  - [Installing @bunnery/cache is what makes the subpath compile](#installing-bunnerycache-is-what-makes-the-subpath-compile)
- [Throttling](#throttling)
  - [Module options](#module-options)
  - [`@Throttle()` and `@SkipThrottle()`](#throttle-and-skipthrottle)
  - [The guard](#the-guard)
  - [A shared store](#a-shared-store)
  - [Migrating from `@nestjs/throttler`](#migrating-from-nestjsthrottler)
- [Request defence: `SecurityModule`](#request-defence-securitymodule)
- [Authentication: `AuthModule`](#authentication-authmodule)
- [Encrypted requests: `EncryptionModule`](#encrypted-requests-encryptionmodule)
  - [The order of guards](#the-order-of-guards)
  - [Options](#options)
  - [What stays the same, and what does not](#what-stays-the-same-and-what-does-not)
  - [The path](#the-path)
  - [Single values: `@InjectDecryptor`](#single-values-injectdecryptor)
  - [In an OpenAPI document and a typed client](#in-an-openapi-document-and-a-typed-client)
  - [What is refused at start-up](#what-is-refused-at-start-up)
- [Client certificates: `@bunnery/nest/mtls`](#client-certificates-bunnerynestmtls)
  - [Behind a proxy: `forwardedClientCertificate()`](#behind-a-proxy-forwardedclientcertificate)
  - [Directly on the adapter's listener: `mtls()`](#directly-on-the-adapters-listener-mtls)
  - [Testing with client certificates](#testing-with-client-certificates)
- [Languages: `I18nModule`](#languages-i18nmodule)
  - [Error answers in the reader's language](#error-answers-in-the-readers-language)
  - [Options from providers: `forRootAsync()`](#options-from-providers-forrootasync)
- [Exported API](#exported-api)
- [Examples](#examples)
  - [@bunnery/nest examples](#bunnerynest-examples)
- [Related packages](#related-packages)
- [License](#license)

## Installation

```bash
bun add @bunnery/nest @nestjs/common @nestjs/core rxjs reflect-metadata
bun add @nestjs/websockets      # only for WebSocket gateways
bun add @bunnery/jobs   # only for @bunnery/nest/jobs
bun add @bunnery/cache  # only for @bunnery/nest/cache
bun add @bunnery/encryption # only for @bunnery/nest/encryption
bun add @bunnery/i18n   # only for @bunnery/nest/i18n
bun add @bunnery/common # only to import its values (validate, DiskStorage, …)
bun add -d @types/bun           # optional peer, >= 1.4.2
```

`@bunnery/common` is a dependency and is installed with it.
`@nestjs/platform-express` is not needed.

The types a controller, an interceptor's options or a middleware names come
from @bunnery/nest's root, re-exported from @bunnery/common: `BunRequest`,
`BunResponse`, `StorageFile`, `DiskStorageFile`, `MemoryStorageFile`,
`UploadFilterHandler` and `UploadOptions` (`import type { BunRequest } from
"@bunnery/nest"`). They are types only. To import one of
@bunnery/common's values, such as `validate`, `DiskStorage` or `compression`, or
a type not in that list, add `@bunnery/common` yourself, at the
version @bunnery/nest depends on: under `bun install --linker isolated` (or
pnpm) a package's own dependencies are not importable from your code, and
two copies at different versions give two `BunRequest`s that do not match.

The other peers are **optional**, each needed only by what uses it:

| Peer | Needed by |
|---|---|
| `@nestjs/websockets` | gateways on [`BunWebSocketAdapter`](#bunwebsocketadapter) |
| `@bunnery/jobs` | `@bunnery/nest/jobs`, `./jobs/testing` and `./jobs/terminus`: [`BunJobsModule`](#jobs-bunjobsmodule) and [the jobs API module](#the-jobs-api-module). See [the note there](#installing-bunneryjobs-is-what-makes-the-subpath-compile) for what `tsc` reports without it |
| `@bunnery/cache` | `@bunnery/nest/cache`: [the cache module](#the-cache-module) and `cacheThrottleStore` |
| `@bunnery/encryption` | `@bunnery/nest/encryption`: [encrypted requests](#encrypted-requests-encryptionmodule) |
| `@bunnery/i18n` | `@bunnery/nest/i18n`: [languages](#languages-i18nmodule) |
| `@nestjs/terminus` (`^11.1.1 \|\| ^12.0.0`) | `@bunnery/nest/jobs/terminus`: [the health indicator](#health-jobsterminus) |
| `@nestjs/microservices` | `ValidationExceptionFilter`'s answer to an rpc call, loaded only there ([`ValidationExceptionFilter`](#validationexceptionfilter)) |
| `@types/bun` (`>=1.4.2`) | your type checker; a lower version warns at install |
| `typescript` (`^5.9.3 \|\| ^6.0.0 \|\| ^7.0.0`) | your type checker: the TypeScript versions the shipped declarations are checked against |

`@nestjs/testing` is not a peer: [`./jobs/testing`](#testing-jobs-jobstesting)
works on any booted application, and `Test.createTestingModule()` is yours to
install for your tests.

## Quick start

```ts
import { BunHttpAdapter } from "@bunnery/nest";
import { Body, Controller, Get, Module, Param, ParseIntPipe, Post } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import "reflect-metadata";

@Controller("todos")
class TodosController {
  @Get(":id")
  one(@Param("id", ParseIntPipe) id: number) {
    return { id };
  }

  @Post()
  create(@Body() body: { title: string }) {
    return { created: body.title };
  }
}

@Module({ controllers: [TodosController] })
class AppModule {}

const app = await NestFactory.create(AppModule, new BunHttpAdapter());
await app.listen(3000); // binds 127.0.0.1 unless a hostname is given

// ...later
await app.close(); // lets in-flight requests finish (at most 10 s), then stops the server
```

`app.listen(0)` asks the OS for a free port; `app.getUrl()` reports it. See
[`01-quick-start/index.ts`](https://github.com/bunnery/bunnery/blob/develop/examples/nest/01-quick-start/index.ts).

**In a container, pass a hostname.** Unlike Nest on Express, which binds
every interface, `app.listen(3000)` binds `127.0.0.1`, so inside Docker or
Kubernetes nothing outside the container can connect. Use
`app.listen(3000, "0.0.0.0")` (or `"::"`) there. Given no hostname in a
process that looks containerised, the adapter logs one line saying so.

## NestJS 12

One build runs on Nest 11 (from 11.1.20) and Nest 12. Your code never names
the major. Where a Nest release changed what an adapter must do, the adapter
checks the installed `@nestjs/core` or `@nestjs/common` for the method, export
or enum member that release added, never a version string, and answers as
`@nestjs/platform-express` does on that release.

### Upgrading from Nest 11

What changes for an application on this adapter when it moves to Nest 12:

- **Unknown paths outside the global prefix get Express's HTML 404.** With
  `app.setGlobalPrefix("api")`, Nest 12's not-found handler answers only at
  or under `/api`, and on the paths of the routes excluded from the prefix.
  `GET /nope` gets the bare `Cannot GET /nope` page (`text/html`), not Nest's
  JSON 404, because platform-express 12 answers so. Without a global prefix,
  nothing changes. See [Error handling](#error-handling).
- **The adapter maps errors raised outside a route.** Nest 12 moved this
  mapping from its core into each adapter, as `mapException`. An unparsable
  JSON body (`SyntaxError`) and an undecodable path parameter (`URIError`)
  stay a `400` with Nest's JSON body, as on 11. From 12.5.0, as
  platform-express, only one whose `status` is 400 (a parser's): one from
  server code is a generic 500. Any other error passes through unchanged.
- **WebSocket exceptions keep this adapter's packet format.** Nest 12's
  exception filter writes platform-ws's `{ event, data }` frame to a native
  socket. For this adapter's own clients, the frame goes through the
  client's `emit` instead, so a thrown `WsException` still arrives as
  `EVENT ["exception", …]`. See [Exceptions](#exceptions).
- **`handleDisconnect(client, reason)` receives the close code**, as on
  platform-ws (`4001` after `socket.close(4001, "bye")`), although Nest types
  it `string`. Nest 11 calls `handleDisconnect(client)`. See
  [Standalone and custom adapters](#standalone-and-custom-adapters).
- **`routeResolutionStrategy` and `routeConflictPolicy` work as on Express.**
  They are the core's options, given to `NestFactory.create()`; the adapter
  only reports `isRouteOrderSensitive()` as `true`, as platform-express does.
  So under `"specificity"`, Nest sorts the routes and the router keeps that
  order, and conflicts give the same warnings and `RouteConflictException`.
  Use Nest's option rather than `router: { routeSpecificity: true }`, which
  ranks differently
  ([known differences](#known-differences-from-nestjsplatform-express)).
- **A falsy status is applied.** On Nest 12, `0` or `NaN` reaches Express 5's
  `res.status` check and Nest answers `500`; Nest 11 skips it. See
  [Responses](#responses-redirect-streamablefile-render).
- **`MEDIA_TYPE` versioning finds the version in any parameter of any media
  range**, and from 12.2.0 unquotes a quoted version. See
  [Versioning](#versioning).
- **`MulterModule`'s `limits` merge key by key** with an interceptor's, where
  Nest 11 replaces them whole. See
  [Module-level options](#module-level-options-multermodule).
- **New on Nest 12:** `return503OnClosing` (see
  [`listen()` and `close()`](#listen-and-close)) and, from 12.1,
  `app.useSecurityHeaders()` and `app.enableCsrfProtection()` (see
  [Security headers and CSRF protection](#security-headers-and-csrf-protection)).
- **From Nest 12.2.0**, a route's `dest` replaces the module's storage
  ([Module-level options](#module-level-options-multermodule)), and, **as from
  11.2.8 on Nest 11**, `exclude()` follows the router's trailing-slash and case
  settings ([Nest middleware](#nest-middleware)), files are removed when a pipe
  rejects the request ([Interceptors](#interceptors)), and a WebSocket
  exception whose `cause` cannot be serialised is sent again without it
  ([Exceptions](#exceptions)).

Two features arrived in **11.2.0**, not 12, and work on 11.2 and 12 alike:

- **`QUERY`**: `@QueryMethod()` and
  `forRoutes({ method: RequestMethod.QUERY })` (see
  [`query`](#adapter-methods-and-properties)).
- **`@SseSignal()`**: an `@Sse()` handler's `AbortSignal` aborts when the
  client goes, during async setup or mid-stream, served or through
  `adapter.fetch()`, as on Express.

Routing follows Express 5 on both majors, so the
[path rules](#routing-and-typed-routes) hold on 11 too: a path Express
rejects (`:id?`, `:id(\d+)`) fails `app.init()`, named wildcards are
`string[]`, routing is case-insensitive by default, and `@HostParam()` keeps
the `Host` header's case.

### Compatibility: Nest 11 and 12

The peers are `^11.1.20 || ^12.0.0`. This release is tested on each Nest
version below, with the Express its `@nestjs/platform-express` installs: the
package's tests (comparing this adapter's answers with
`@nestjs/platform-express`'s and `@nestjs/platform-ws`'s), its examples and a
consumer type check.

| Nest | Express | |
|---|---|---|
| 12.8.0 | 5.3.0 | the latest 12, what `^12.0.0` installs today |
| 12.4.2 | 5.3.0 | the release it is developed against |
| 12.0.0 | 5.2.1 | Nest 12's floor |
| 12.1.3, 12.2.0, 12.3.0, 12.3.3, 12.4.0, 12.4.1 | 5.2.1 (12.1.3), 5.3.0 | |
| 11.2.12 | 5.2.1 | the latest 11 |
| 11.2.9, 11.2.7 | 5.2.1 | |
| 11.1.20 | 5.2.1 | the floor |

11.2.8 and 11.2.10 backported behaviours of 12.2, 12.3 and later 12 releases
to Nest 11: the cells of the 11.2 column below say which.

The floor is 11.1.20: older 11 releases lack `@Ack()` (11.1.7) and the CORS
delegate types (11.1.14), and before 11.1.20 an `@Sse()` observable that
errors before its first event answers `200`, not `500`.

What differs by release, and what the adapter reads to tell:

| Behaviour | 11.1 | 11.2 | 12.0–12.1 | 12.2–12.4 | Read from |
|---|---|---|---|---|---|
| `QUERY`, `@QueryMethod()` | no | yes | yes | yes | `RequestMethod.QUERY` |
| `@SseSignal()` | no | yes | yes | yes | — |
| `@Sse()` drops a client that stops reading (`maxPendingDataLength`) | no | from 11.2.8 | no | yes | — |
| `@Sse()`'s `event: error` data, after the first event | the error's message | the error's message, generic from 11.2.8 | the error's message | generic | — |
| `@Sse()` data that is a number or a boolean | breaks the stream (a falsy one dropped before 11.1.29) | breaks the stream | breaks the stream | stringified | — |
| 404 outside the prefix | Nest's JSON | Nest's JSON | HTML | HTML | `mapException` (1) |
| Errors outside a route mapped by | the core | the core | the adapter | the adapter | — |
| A `SyntaxError` or `URIError` without a `status` of 400 (a middleware's `next(err)`) | 400, its message | 400, its message; 500 from 11.2.10 | 400, its message | 400, its message; 500 from 12.5.0 | on 12, (1) and `assert-enhancer` (7); on 11 the core maps it |
| A falsy status | skipped | skipped | applied | applied | `mapException` (1) |
| `MEDIA_TYPE` version | 1st parameter | 1st parameter | any parameter | any, unquoted | (1), `isRejectedByPipes` (2) |
| `MulterModule` `limits` | replaced | replaced | merged | merged | `mapException` (1) |
| A route's `dest` | module wins | module wins | module wins | route wins | `isRejectedByPipes` (2) |
| Files removed on a pipe's rejection | no | yes from 11.2.8 | no | yes | `isRejectedByPipes` (5) |
| `exclude()` matching | Nest's | Nest's, the router's from 11.2.8 | Nest's | the router's | — |
| A middleware two of one entry's paths match runs | twice | twice, once from 11.2.8 | twice | once | the core's `registerHandler` (3) |
| A middleware on a route of two versions, on one path, runs | per version | per version | per version | per version, once from 12.3.0 | — |
| A returned `Error`, status 400 or more | its properties | its properties, the status alone from 11.2.10 | its properties | its properties, the status alone from 12.3.0 | (1), `getHttpErrorMessage` (4); on 11, `mapExternalException` (6) |
| `http-errors` client errors (an over-limit body) reach `@Catch(HttpException)` | no | no | no | from 12.3.0 | (1), `getHttpErrorMessage` (4) |
| A WS exception whose `cause` cannot be serialised | dropped | sent without it from 11.2.8 | an `ERROR` packet | sent without it | `emitErrorPayload` on Nest's filter |
| A `StreamableFile` failing mid-body | ends the body | ends it, resets from 11.2.8 | ends the body | ends it, resets from 12.3.0 | what the file's own `errorHandler` did |
| A returned web `Response`, `ReadableStream`, generator or `Readable` | streamed by the adapter | streamed by the adapter | streamed by the adapter | by the adapter, by the core from 12.4.0 | — |
| `app.getUrl()`'s scheme with the adapter's `server: { tls }` | `http` | `http` | `http` | `http`, `https` from 12.3.0 | the server, `instanceof tls.Server`; before 12.3.0 `httpsOptions` alone (see [HTTPS](#listen-and-close)) |
| WS exception frame | ours | ours | ours | ours | `emitMessage` on Nest's filter |
| `handleDisconnect` 2nd argument | none | none | close code | close code | — |
| Express's redirect page, filenames | 5.2.1's | 5.2.1's | 5.2.1's | 5.3.0's | — |

1. `AbstractHttpAdapter.prototype.mapException` in `@nestjs/core`, added in
   12.0.0.
2. `isRejectedByPipes` in `@nestjs/core/internal`, added in 12.2.0.
3. Asked of the core's own `MiddlewareModule.prototype.registerHandler` when
   the adapter loads, with stand-ins: one middleware at two paths, one
   request through both. A core it cannot ask reads as running it once, since
   every core before that guard answers. In an app, `forRoutes("*")` under a
   global prefix runs once on `/api/` on every release tested (11.2.7,
   11.2.9, 12.1.3, 12.2.0, 12.3.0, 12.4.1), on both adapters: before 12.2.0
   (and 11.2.8) the core's exact `/api$` entry skips `/api/`, leaving it to
   the wildcard entry; from then on it serves `/api/` too and the core runs
   the middleware once.
4. `BaseExceptionFilter.prototype.getHttpErrorMessage` in `@nestjs/core`, added
   in 12.3.0 and 11.2.8. These two behaviours live in platform-express, which
   this adapter replaces, so the read is of what the core shipped beside them;
   11.2.8 backported the method without either behaviour, so (1) must hold too.
5. `isRejectedByPipes` in `@nestjs/core/internal`, or on 11, which has no such
   file, in the module that holds it (`@nestjs/core/router/rejected-by-pipes.js`),
   added in 12.2.0 and 11.2.8.
6. `RoutesResolver.prototype.mapExternalException` in `@nestjs/core`, asked
   when the adapter is built: from 11.2.10 it leaves a `SyntaxError` without
   a `status` of 400 unmapped, which the core shipped beside platform-express's
   hiding of a returned `Error`. Nest 12 has no such method.
7. `@nestjs/core/helpers/assert-enhancer.js`, added in 12.5.0 (and 11.2.10),
   asked when the adapter is built: from 12.5.0 platform-express maps a
   `SyntaxError` or `URIError` to a `400` only when its `status` is 400 (a
   parser's), leaving one from server code, whose message may hold internal
   details, to the generic 500 (#895).

A dash means the adapter reads nothing: the core calls what it needs
(`getRouteMatchingOptions()` for `exclude()`), and an older core never calls
it. "Nest's" exclusion matching is the core's own (path-to-regexp's
defaults: case-insensitive, an optional trailing slash), on both adapters
alike. The last row is @bunnery/common's answer on
every release, which Express matches from 5.3.0 (Nest 12.2.0); the
difference is listed under
[known differences](#known-differences-from-nestjsplatform-express), with
the rows that are known on some releases only.

## `BunHttpAdapter`

`BunHttpAdapter` extends NestJS's `AbstractHttpAdapter`. Its `instance` is a
@bunnery/common `BunRouter`, and `listen()` binds `Bun.serve`. `getInstance()`
returns that router typed as `BunRouter` (NestJS's own signature defaults to
`any`). The adapter goes to `NestFactory.create()`, and its `webSocketAdapter`
to `app.useWebSocketAdapter()`, with no cast. `BunNestHttpAdapter` is the same
class under a second name. Its constructor is
`new BunHttpAdapter(requestTimeout?, options?)`.

### Adapter options

| Option | Type | Default | Description |
|---|---|---|---|
| `requestTimeout` (1st argument) | `number` | `0` | Milliseconds allowed to finalise a response once routing is done. `0` means no timeout. Also settable with `setTimeout()`. In a Nest application a request it cuts short reaches Nest's exception layer as a `RequestTimeoutException` (Nest's `408` JSON by default), which your exception filters can shape; see [The request timeout](#the-request-timeout). |
| `request` | `Partial<BunRequestOptions>` | `{ parseBody: true, parseCookies: true }` | Request parsing forwarded to every `BunRequest`: body, cookie and query parsing, size caps (`parseBody.maxContentLength`, `parseBody.contentTypes`, …) and the cookie secret (`parseCookies: { secret }`). Merged over the default object (`mergeBunRequestOptions`, nested `parseBody`, `parseQuery` and `parseCookies` objects included), so `{ parseCookies: { secret } }` alone keeps body parsing on; set a default explicitly to turn it off (`{ parseBody: false }`). |
| `router` | `BunRouterOptions` | `{ caseSensitive: false, debug: false }` | Options for the `BunRouter`, merged over the default. Paths match case-insensitively, as on `@nestjs/platform-express`; `{ caseSensitive: true }` opts in to exact case. |
| `routeCacheMax` | `number` | `50_000` (`DEFAULT_ROUTE_CACHE_MAX`) | Upper bound on the router's matched-pipeline cache before FIFO eviction. `0` disables it. The cache is keyed by resolved path, so size it above the number of distinct paths in flight, or use `0`. |
| `etag` | `boolean \| "weak" \| "strong" \| (body) => string \| undefined` | `false` | How every response is tagged with an `ETag`, so a matching `If-None-Match` is answered `304`: `true`/`"strong"`, `"weak"`, or a function returning the tag. A controller overrules it for its own response with `@Res({ passthrough: true }) res` and `res.setEtag(false)` (or `res.etag = "weak"`); see @bunnery/common's `setEtag`. |
| `logger` | NestJS `Logger` | `new Logger()` | Logger for adapter diagnostics: bind failures and unhandled errors. |
| `closeDrainTimeout` | `number` (ms) | `10_000` | The longest `close()` (and `app.close()`) waits for in-flight requests before cutting them. `0` waits for nothing; `forceCloseConnections: true` skips the wait whatever it says. A negative or non-finite value throws a `RangeError` at construction. See [`listen()` and `close()`](#listen-and-close). |
| `server` | `BunServeNormalOptions` | `{}` | Base `Bun.serve` options (TLS, `idleTimeout`, `maxRequestBodySize`, …); Nest's `httpsOptions` works too, but not beside `server.tls` (see [HTTPS](#listen-and-close)). `port`, `hostname`, `fetch`, `websocket`, `error` and `development` are set by the adapter and override these. `routes` serves constants (a health check, `robots.txt`) natively, ahead of Nest: every method, no middleware, guards or interceptors; see @bunnery/common's [Native static routes](https://github.com/bunnery/bunnery/blob/develop/packages/common/README.md#native-static-routes-serverroutes). |
| `websocket` | `Partial<WebsocketOptions>` | bound to this adapter | Overrides for the built-in WebSocket adapter. See [the `websocket` option](#the-websocket-option). |
| `trustProxy` | `boolean \| number \| string \| string[] \| (addr, i) => boolean` | `false` | Which proxies to believe about the client, as Express's `trust proxy`; `app.set("trust proxy", value)` sets it too. See [Client IP behind proxies](#client-ip-behind-proxies-trust-proxy). |
| `clientIpHeader` | `string` | none | A header carrying the client address as one value (`"cf-connecting-ip"`), believed only when `trustProxy` trusts the whole chain. @bunnery/common's `behindCloudflare()` sets both. |
| `maxForwardedHops` | `number` | none (read every entry) | The most `X-Forwarded-For` entries a request reads, closest first; `adapter.maxForwardedHops` reads it. Wins over `router.maxForwardedHops` and `request.maxForwardedHops`. `@Ip()` stays Express's `req.ip`; `@Req() request: BunRequest` gives `request.clientAddress`, the normalised client a rate limit or ban should key on. See @bunnery/common's [security view](https://github.com/bunnery/bunnery/blob/develop/packages/common/README.md#the-security-view-reqclientaddress). |
| `throttle` | `ThrottleOptions \| ThrottleHandler` | none | @bunnery/common's `throttle()`, run first: ahead of every route, Nest middleware, guard and the not-found handler, so 404s count. Refused with @bunnery/common's `429` before Nest sees the request; `@Throttle()`/`@SkipThrottle()` do not affect it. See [Throttling](#throttling). |

```ts
import { BunHttpAdapter } from "@bunnery/nest";
import { Logger } from "@nestjs/common";

export const adapter = new BunHttpAdapter(10_000, {
  request: { parseBody: { maxContentLength: "16kb" }, parseCookies: true },
  router: { caseSensitive: true }, // opt in to exact-case paths
  routeCacheMax: 10_000,
  etag: true,
  logger: new Logger("Http"),
  server: { idleTimeout: 30, maxRequestBodySize: 1024 * 1024 },
});
```

Bun's development mode, whose error page shows source code, is off unless you
pass `server: { development: true }` or run with `bun --hot` or `bun --watch`
(and `NODE_ENV` is not `production`). See
[Development mode](https://github.com/bunnery/bunnery/blob/develop/packages/common/README.md#development-mode)
in @bunnery/common. Bodies are
parsed by `BunRequest` while the request is built, following `request`. A body
over `parseBody.maxContentLength` is answered `413` before any middleware or
route runs.

### Adapter methods and properties

NestJS calls most of these for you. The ones you are likely to call directly:

| Member | Description |
|---|---|
| `listen(port, hostname?, callback?)` | Binds `Bun.serve`. See [`listen()` and `close()`](#listen-and-close). |
| `close()` | Drains in-flight requests (at most `closeDrainTimeout`, 10 s; none with `forceCloseConnections`), stops the server and emits `close`. Routes and handlers stay registered. See [`listen()` and `close()`](#listen-and-close). |
| `fetch(input, init?)` | Runs a request through the adapter without a socket. See [Testing with `fetch()`](#testing-with-fetch). |
| `use`, `get`, `post`, `put`, `patch`, `delete`, `head`, `options`, `all`, `search`, `query`, `propfind`, `proppatch`, `mkcol`, `copy`, `move`, `lock`, `unlock` | Register raw router middleware and routes beside Nest's controllers. `use` also mounts a `BunRouter`: see [Mounting a @bunnery/common router](#mounting-a-bunnerycommon-router). |
| `enableCors(options, prefix?)` | See [CORS](#cors). |
| `useStaticAssets(path, options)` | See [Static assets](#static-assets). |
| `useBodyParser(type, rawBody, options)`, `registerParserMiddleware(prefix?, rawBody?)` | See [Body parsing and raw bodies](#body-parsing-and-raw-bodies). |
| `setErrorHandler(handler)`, `setNotFoundHandler(handler)` | See [Error handling](#error-handling). |
| `setOnRequestHook(hook)`, `setOnResponseHook(hook)`, `addBeforeWriteHook(hook)` | See [Instrumentation hooks and response checks](#instrumentation-hooks-and-response-checks). |
| `setLogger(logger)`, `logger` | Replace or read the NestJS logger. |
| `setRequestOpts(opts)`, `requestOpts` | Replace or read the `request` option. Setting it merges over the defaults, not over the options set before. |
| `setTimeout(ms, callback)` | Sets `requestTimeout`, then calls `callback` with the server once one is listening. |
| `getBunServer()`, `server` | The `Bun.serve` server, or `undefined` before `listen()`. |
| `getHttpServer()` | What Nest holds as its HTTP server: a proxy that answers Nest's Node-style calls (`address`, `once`, …) from the adapter and the Bun server. |
| `url`, `listeningHost`, `listeningPort`, `isListening`, `address()`, `getListenAddress()` | Server introspection. `getListenAddress()` resolves the URL once bound. |
| `eventEmitter` | A Node `EventEmitter`: `listening` (with the server), `close`, and `error` (a bind failure, when a listener is attached). |
| `webSocketAdapter` | The built-in `BunNestWebsocketAdapter`. Setting it also makes it the router's active WebSocket adapter. |
| `getType()` | `"express"`, for libraries that branch on the platform. |

`query` registers an HTTP `QUERY` route (RFC 10008), whose body is parsed as
any other method's. Nest's `@QueryMethod()` and
`forRoutes({ method: RequestMethod.QUERY })`, which arrived in Nest 11.2.0, go
through it on 11.2 and 12; Nest 11.1 has neither, though `adapter.query()`
itself works there too.

`useStaticAssets` is not on Nest's `INestApplication` type, so call it on the
adapter. `enableCors` is on both.

### Routing and typed routes

Nest's controllers are registered on the adapter's `BunRouter`. Raw routes can
sit beside them, and they are typed: `req.params` is inferred from the path
literal, and `req.query` / `req.body` / `req.params` from a
[Standard Schema](https://standardschema.dev) validator placed immediately
before the handler.

```ts
import { validate } from "@bunnery/common";
import { BunHttpAdapter } from "@bunnery/nest";
import { z } from "zod";

const adapter = new BunHttpAdapter();

adapter.get("/raw/:id/:tab?", (req, res) => {
  // req.params: { id: string; tab?: string }
  return res.json(req.params);
});

adapter.get("/search", validate({ query: z.object({ page: z.coerce.number() }) }), (req, res) => {
  // req.query: { page: number }
  return res.json({ page: req.query.page });
});
```

Route paths have Express 5's syntax and semantics (path-to-regexp 8), as on
`@nestjs/platform-express`: `*name` is a `string[]` (`@Param("path")` on
`files/*path` is `["a", "b"]` for `/files/a/b`), `{…}` is optional
(`archive/:year{/:month}`), and a path Express cannot register fails the
boot. Every controller and middleware path goes through `normalizePath`,
which converts a legacy path with Nest's `LegacyRouteConverter` (`users/*`
becomes `users/{*path}`, with Nest's warning) and throws a `PathSyntaxError`
(a `TypeError` carrying path-to-regexp's message, as Express's adapter
throws) for one it cannot convert. **That makes the adapter stricter than a
bare @bunnery/common `BunRouter`**, which still accepts routejs-only forms: a
route such as `archive/:year(\d{4})/:month?` fails `app.init()` here. Write
it `archive/:year{/:month}` and validate the year with a pipe.
`getRequestHostname` (what `@Controller({ host })` matches) is the `Host`
header as sent, without its port.

Matching and validation otherwise behave exactly as in @bunnery/common. See its
[README](https://github.com/bunnery/bunnery/blob/develop/packages/common/README.md)
for route patterns, `routeSpecificity`, sub-routers and validators.
Demonstrated in
[`controllers-and-routing.ts`](https://github.com/bunnery/bunnery/blob/develop/examples/nest/02-http-adapter/controllers-and-routing.ts)
and
[`adapter-options.ts`](https://github.com/bunnery/bunnery/blob/develop/examples/nest/02-http-adapter/adapter-options.ts).

#### Mounting a @bunnery/common router

`use()` mounts a @bunnery/common `BunRouter` (or any router listing its routes as `@routejs/router`'s `Router` does) as
it takes middleware, with or without a path prefix, and with no cast. That is
how `BunJobsApiModule` mounts the jobs API, and how the
[jobs UI](https://github.com/bunnery/bunnery/blob/develop/packages/ui/guides/jobs.md)
mounts on a Nest app:

```ts
import { BunRouter, validate } from "@bunnery/common";

const admin = new BunRouter();
admin.get("/status", (_req, res) => res.json({ ok: true }));
adapter.use("/admin", admin); // GET /admin/status
adapter.use(ui.basePath, ui.router); // jobsUi() from @bunnery/ui/jobs

// A router that declares its mount sees the mount's params and validated
// query, and must be mounted exactly there: a different path, a different
// validated shape, or a missing validator is a compile error.
const orgs = new BunRouter<"/orgs/:org", { query: { page: number } }>();
orgs.get("/members", (req, res) => res.json({ org: req.params.org, page: req.query.page }));
adapter.use("/orgs/:org", validate({ query: PageQuery }), orgs);
```

The mounting rules are @bunnery/common's; see its
[typed routes](https://github.com/bunnery/bunnery/blob/develop/packages/common/README.md#typed-routes).
Like other raw routes, a mounted router runs below Nest's pipeline: guards,
interceptors and `setGlobalPrefix` do not apply to it. Mount before
`app.listen()` or `app.init()`. Demonstrated in
[`06-jobs-ui/mount.ts`](https://github.com/bunnery/bunnery/blob/develop/examples/nest/06-jobs-ui/mount.ts).

### Nest middleware

`consumer.apply(...).forRoutes(...)` works as usual. Nest hands each entry to
`createMiddlewareFactory(method)`, and it runs in registration order ahead of
the route handler. Middleware receives a `BunRequest` and a `BunResponse`. A
global prefix (`app.setGlobalPrefix`) applies as usual.

Which paths an entry runs on depends on its shape, as on Express, on every Nest:

| Entry | On Express | Runs on | Does not run on |
|---|---|---|---|
| `forRoutes("users")` | `app.use("/users", …)` | `/users` and everything below it, for every method | `/usersx` |
| `forRoutes({ path: "users", method: RequestMethod.GET })` | `app.get("/users", …)` | `GET` and `HEAD` of `/users` and `/users/` | `/users/1` |
| `forRoutes({ path: "users", method: RequestMethod.ALL })` | `app.all("/users", …)` | every method of `/users` and `/users/` | `/users/1` |
| `forRoutes(UsersController)` | `app.<method>(…)` per route | each route's own method and path | anything else under the controller's path |

To run on a path and everything below it for one method, say so in the path:

```ts
consumer.apply(audit).forRoutes({ path: "users{/*rest}", method: RequestMethod.GET });
```

`BunRouter.useMethod(method, path, …)`, used directly, stays a prefix match.

**Up to 3.0.0-rc.1, an entry naming a method was a prefix match too**, unlike
Express: `{ path: "admin", method: RequestMethod.GET }` ran on `GET /admin/users`,
and `forRoutes(AdminController)` on anything under the controller's path. A
middleware that was relied on to cover a subtree, an authentication check above
all, no longer runs there: give it `forRoutes("admin")`, or say so in the path as
above.

From Nest 11.2.8 and 12.2.0, the core asks the adapter how its router matches paths
(`getRouteMatchingOptions()`) and matches `exclude()` routes the same way.
The adapter answers as `@nestjs/platform-express` does there:
case-insensitive unless the `router` option sets `caseSensitive: true`, and
a trailing slash ignored. Earlier cores use path-to-regexp's defaults
(case-insensitive, an optional trailing slash) on both adapters alike, so
`exclude("users/login")` skips the middleware on `/users/LOGIN` and
`/users/login/` on every release. What those releases change, on both adapters:

- `exclude("invoices/{*path}")` runs the middleware on `/invoices/`, which
  the `invoices` route serves; earlier cores skip it.
- With `router: { caseSensitive: true }` (Express: `case sensitive routing`),
  `exclude("users/login")` runs it on `/users/LOGIN`; earlier cores skip it.

See
[`middleware-and-versioning.ts`](https://github.com/bunnery/bunnery/blob/develop/examples/nest/02-http-adapter/middleware-and-versioning.ts)
and
[`middleware-matching.ts`](https://github.com/bunnery/bunnery/blob/develop/examples/nest/02-http-adapter/middleware-matching.ts).

### Responses: `@Redirect`, `StreamableFile`, `@Render`

| Nest feature | Behaviour on `BunHttpAdapter` |
|---|---|
| Returned value | Sent through `BunResponse.send`: text, JSON, binary, `Bun.file()`, `Blob`, `ReadableStream`, Node `Readable` and async iterables (streams are sent as they are). What is not an object is sent as its string, as on Express, a symbol among them. A function is not: see the known differences. |
| `@Res()` | You send the response. With `{ passthrough: true }` you may set headers or cookies and still return a value. |
| `@HttpCode`, `@Header` | As on Express. A `Content-Type` is completed as `res.set()` completes it: `html` is `text/html`, and a type with a default charset (`text/*`, `application/json`) gets it. |
| `@Redirect(url, status)` | As on Express (`res.redirect(status, url)`): `Location` is URL-encoded, the status defaults to `302`, and the body is Express's short "Found. Redirecting to …" — `text/plain`, `text/html` or empty, chosen by `Accept`, with `Vary: Accept`. A handler returning `{ url, statusCode }` overrides either. |
| `StreamableFile` | Streamed. Its `type`, `disposition` and `length` fill in `Content-Type`, `Content-Disposition` and `Content-Length` when the handler has not set them. A source error goes to the file's `errorHandler` (`setErrorHandler()`), as on Express: the response waits for the first chunk, so a source that fails before it (or had already failed) is answered by the handler, by default `400` with the error's message. A source that fails after that goes to the handler too: on Nest 11.2.8 and later, and 12.3.0 and later, its default destroys the response, so the client sees the connection reset rather than a truncated file that looks whole; before them it ends the response, as on Express. A `HEAD` answers with the headers, a `Content-Length` the file declares included, and destroys the source after its first chunk. If the client leaves before the file is read to the end, even before the handler returned it, its source is destroyed, as on platform-express 12, so an abandoned download holds no file descriptor. |
| A returned `Error` | On Nest 12.3.0 and later, and 11.2.10 and later, with a status of 400 or more, the body is `{ statusCode, message }` with the status text, as on Express: an `Error`'s enumerable properties, such as an HTTP client's `config.headers.authorization`, never reach the client. Before those releases they are serialised, on Express as here. Under a status below 400 they are serialised on every release. |
| A status | On Nest 12, any status Nest passes is applied, `0` included, and checked as Express 5's `res.status` checks it: a non-integer or a code outside 100–999 fails, and Nest answers `500`. On Nest 11 a falsy status (`0`, `NaN`) is skipped, as its platform-express skips it. |
| `@Render(view)` | As on Express (`res.render(view, result)`): renders `view` with the view engine (see [Views](#views-render-and-resrender)), the handler's return value being the locals. The status is the route's (`@HttpCode()`). A missing view or a throwing template answers Nest's `500`. |

```ts
import { createReadStream } from "node:fs";
import { Controller, Get, HttpCode, HttpStatus, Redirect, Render, StreamableFile } from "@nestjs/common";

@Controller()
export class PagesController {
  @Get("old")
  @Redirect("/new", HttpStatus.MOVED_PERMANENTLY)
  old() {}

  @Get("report.csv")
  report() {
    return new StreamableFile(createReadStream("report.csv"), {
      type: "text/csv",
      disposition: "attachment; filename=\"report.csv\"",
    });
  }

  @Get("maintenance")
  @HttpCode(503)
  @Render("maintenance")
  maintenance() {
    return { until: "noon" };
  }
}
```

See
[`controllers-and-routing.ts`](https://github.com/bunnery/bunnery/blob/develop/examples/nest/02-http-adapter/controllers-and-routing.ts),
and
[`express-parity.ts`](https://github.com/bunnery/bunnery/blob/develop/examples/nest/02-http-adapter/express-parity.ts)
for redirect bodies by `Accept`.

#### Views: `@Render()` and `res.render()`

Express's view system, as `@nestjs/platform-express` exposes it. Any engine
with an Express `__express` export works (ejs, pug, hbs, …); install it in
your app.

```ts
const app = await NestFactory.create(AppModule, new BunHttpAdapter());
app.setBaseViewsDir(join(import.meta.dir, "views")); // Express's `views`
app.setViewEngine("ejs");                            // `view engine`
app.setLocal("siteName", "Acme");                    // `app.locals.siteName`
```

| Call | Express equivalent |
|---|---|
| `setBaseViewsDir(dir \| dirs)` | `app.set("views", …)`; defaults to `./views` |
| `setViewEngine(ext)` | `app.set("view engine", ext)`; its module is loaded on first render and its `__express` used |
| `engine(ext, fn)` | `app.engine(ext, fn)` |
| `setLocal(key, value)` | `app.locals[key] = value` |
| `set(setting, value)`, `enable()`, `disable()` | `app.set()`; only `trust proxy`, `views`, `view engine`, `view cache` and `view options` apply, any other is ignored with a warning. Each of those five takes its own value type, and a value of the wrong kind throws a `TypeError` at `set()` |

The locals are `app.locals`, then `res.locals`, then the handler's return
value (or `res.render(view, locals)`'s). A name without an extension takes
the view engine's; with no view engine it throws `No default engine was
specified and no extension was provided.` (Nest's `500`). A view is looked up
as `<name>.<ext>`, then `<name>/index.<ext>`, in each views directory; none
found is Express's `Failed to lookup view …` error. `@Res() res` can call
`res.render(view, locals?, callback?)` the same way.

A plain HTML file is not a view without an engine for `.html`: send it with
`res.sendFile()`, `StreamableFile` or `useStaticAssets()`.

See
[`views.ts`](https://github.com/bunnery/bunnery/blob/develop/examples/nest/02-http-adapter/views.ts).

### Server-sent events: `@Sse()`

NestJS's own `@Sse()` is the API: return an `Observable<MessageEvent>` and
it streams, served and through [`adapter.fetch()`](#testing-with-fetch),
with Nest's headers (`text/event-stream`, `no-cache, no-store, …,
no-transform`, `X-Accel-Buffering: no`). @bunnery/nest adds no decorator.

```ts
import { Controller, Headers, MessageEvent, Sse } from "@nestjs/common";
import { interval, map, Observable } from "rxjs";

@Controller("events")
export class EventsController {
  @Sse("ticks")
  ticks(@Headers("last-event-id") lastEventId?: string): Observable<MessageEvent> {
    return interval(1000).pipe(map((n) => ({ type: "tick", data: { n, lastEventId } })));
  }
}
```

What holds on `BunHttpAdapter`, and where it differs by Nest release:

- **Errors.** An observable that errors before its first event, or a handler
  that throws, is answered by the exception filters (a `500` with Nest's
  JSON, not a hang). After the first event, Nest sends an `event: error`
  and ends the stream. Its data is an HTTP exception's message, otherwise
  `Internal server error`, on Nest 11.2.8 and later and 12.2.0 and later;
  earlier releases send any error's own message, so keep internal details
  out of the messages of errors an `@Sse()` observable can raise there.
- **The idle timeout.** Nest calls `req.socket.setTimeout(0)`, which the
  adapter turns into Bun's per-request exemption (`server.timeout(req, 0)`),
  so a quiet stream outlives `idleTimeout` instead of being cut at about
  12 s.
- **The client leaving.** Nest unsubscribes (it listens for `close` on
  `req.socket`), and on Nest 11.2 and later
  [`@SseSignal()`](#upgrading-from-nest-11) aborts, served and through
  `adapter.fetch()`.
- **`app.close()`** waits for an open stream at most the adapter's
  `closeDrainTimeout` (10 s by default), then cuts it, and Nest unsubscribes;
  see [`listen()` and `close()`](#listen-and-close). Express waits for it
  indefinitely.
- **Nest's encoder.** Before Nest 11.1.29, an event whose `data` is falsy
  (`""`, `0`) is sent without its data, so a client never sees it; from
  11.1.29 and 11.2.0 `""` is sent. Send a string or an object as `data`:
  Nest stringifies anything else from 12.2.0, but before it a number or a
  boolean makes its encoder throw, and nothing more reaches the client
  (releases before 11.1.29 drop a falsy one instead). Nest numbers every event that has no `id` (`id: 1`, `id: 2`, …),
  per connection, so a `Last-Event-ID` it sends back
  is that number; read it with `@Headers("last-event-id")`. From 11.1.29 and
  11.2.0 a `{ comment: "" }` event is sent as a comment line, which keeps a
  proxy from timing the stream out.
- **A client that stops reading.** On Nest 11.2.8 and later and 12.2.0 and
  later, a client whose stream is backed up is dropped, as a disconnect,
  once more than `@Sse()`'s `maxPendingDataLength` characters of event data
  wait for it (4M by default; `@Sse("logs", { maxPendingDataLength })`, `0`
  lifts it). The adapter's `res.write()` answers `false` past 64 KiB, which
  is what backs Nest's stream up. On earlier releases there is no bound:
  the events wait in memory as long as the client is connected, so one
  stalled client can grow the server. Use `res.sse()` below where that
  matters.
- **Compression.** Nest's `no-transform` makes
  [`compression()`](#response-compression) leave `@Sse()` streams alone.
- **Cost.** Nest formats each event once per subscriber. For one event sent
  to many clients, encode it once with @bunnery/common's `encodeSseEvent` and
  send the bytes through `res.sse()` writers.

**Imperative streams: `@Res() res.sse()`.** `@Res()` is a `BunResponse`, so
@bunnery/common's [`res.sse()`](https://github.com/bunnery/bunnery/blob/develop/packages/common/README.md#server-sent-events-ressse)
works in a Nest handler. Its writer sets the headers (`no-cache,
no-transform`), opens with a `: ok` comment, exempts the request from the
idle timeout, sends a heartbeat, takes an `sse({ … })` contract, and has an
awaitable `send()` that honours backpressure and disconnects a client past
`maxQueuedBytes` (8 MiB) on every Nest release. `onClose()` runs when the
client leaves, and `send()` resolves `false` from then on.

```ts
import type { BunResponse } from "@bunnery/nest";
import { Controller, Get, Res } from "@nestjs/common";

@Controller("feed")
export class FeedController {
  constructor(private readonly feed: Feed) {}

  @Get()
  stream(@Res() res: BunResponse): void {
    const stream = res.sse({ heartbeatMs: 15_000 });
    const off = this.feed.subscribe(async (item) => {
      if (!(await stream.send({ event: "item", id: item.seq, data: item }))) off();
    });
    stream.onClose(off);
    // stream.lastEventId: the request's Last-Event-ID, to resume from.
  }
}
```

As with any `@Res()` handler, Nest's interceptors do not see the response,
and once the stream is open an exception filter can no longer answer.

**One event to many clients: `channelObservable()`.** @bunnery/common's
[broadcast channel](https://github.com/bunnery/bunnery/blob/develop/packages/common/README.md#broadcast-channels-createssechannel)
(`createSseChannel()`: an initial state per client, `Last-Event-ID` replay,
topics, a bus between processes) serves `@Sse()` through
`channelObservable(channel, options)`:

```ts
import { channelObservable } from "@bunnery/nest";
import { createSseChannel } from "@bunnery/common/sse";
import { Controller, Headers, MessageEvent, Sse, SseSignal } from "@nestjs/common";
import { Observable } from "rxjs";

export const prices = createSseChannel({ initial: () => [{ event: "snapshot", data: book.snapshot() }], replay: 100 });

@Controller("prices")
export class PricesController {
  @Sse()
  stream(
    @Headers("last-event-id") lastEventId?: string,
    @SseSignal() signal?: AbortSignal, // Nest 11.2.0 and later
  ): Observable<MessageEvent> {
    return channelObservable(prices, { lastEventId, signal, topics: ["eur"] });
  }
}

prices.send({ event: "tick", data: { p: 101.5 } }); // anywhere: a service, a job
```

`options` are the channel subscriber's own (`topics`, `lastEventId`), plus
`signal` and `heartbeatMs`. The subscriber gets the initial state (or, after
a `Last-Event-ID` the channel holds, the events since), then live events. It
leaves the channel when Nest unsubscribes (the client left, `app.close()`)
or when `signal` aborts (an already aborted `signal` completes at once), and
its stream ends when the channel closes. Each event reaches Nest as a
`MessageEvent`: the channel's `event` as `type`, its `id` as a string, and
its `data` as text, a string as it is and anything else `JSON.stringify`ed,
so every Nest release writes it the same. Things to know:

- **Ids.** Nest numbers events that carry no `id`, so an initial-state
  event reaches the client as `id: 1`; a reconnect with it is a miss and
  gets the initial state again, which is correct. With `replay`, the
  channel's own ids pass through.
- **Heartbeat.** The channel's heartbeat reaches only writer subscribers, so
  `channelObservable()` sends its own comment every `heartbeatMs` (15 s; `0`
  turns it off) on a Nest that writes comment events (detected by
  `@SseSignal()`, 11.2.0 and later). On 11.1 the adapter's idle-timeout
  exemption keeps a quiet stream open. A negative or non-finite
  `heartbeatMs` throws a `TypeError` when `channelObservable()` is called.
- **A typed channel** (`createSseChannel({ contract })`) checks each event
  before any subscriber gets it, Nest's included, and its `data` format
  holds on this path too: under `"json"` a string reaches the client
  quoted, as it does through `res.sse()`.
- **One encode per event is lost**, since Nest formats each event per
  subscriber. To keep it, subscribe the response itself:
  `@Get() stream(@Req() req, @Res() res) { prices.subscribe(req, res); }`
  opens `res.sse()` and queues the channel's bytes as they are.

See
[`sse-channel.ts`](https://github.com/bunnery/bunnery/blob/develop/examples/nest/02-http-adapter/sse-channel.ts):
a channel behind `@Sse()` with `channelObservable()` and through `@Res()`
with `channel.subscribe(req, res)`, the initial state, one `send()` reaching
both, and a reconnect with `Last-Event-ID`.

### Versioning

`app.enableVersioning()` supports every `VersioningType`. All types except
`URI` are enforced by the adapter's `applyVersionFilter`, which wraps each
versioned handler. A request whose version does not match calls `next()`, so
the next candidate route gets it. A request no route accepts ends as Nest's
404.

| Type | How the version is read |
|---|---|
| `VersioningType.URI` | From the path (`/v2/...`); Nest builds the routes, no filter is applied. |
| `VersioningType.HEADER` | From the `header` option's request header. |
| `VersioningType.MEDIA_TYPE` | From the `Accept` header, as the installed Nest's platform-express reads it. On Nest 12: the first parameter, in any media range, that starts with `key` (`Accept: text/html, application/json;charset=utf-8;v=2` with `key: "v="` is version `2`). On Nest 11: the first parameter only, split on `key`. A quoted value (`v="2"`) is unquoted from Nest 12.2.0, as its platform-express does (separators inside quotes ignored); before 12.2.0 it is taken as written, quotes included. |
| `VersioningType.CUSTOM` | From `extractor(req)`, a string or an array of strings. |

A handler whose version is `VERSION_NEUTRAL` always matches. For `HEADER` and
`MEDIA_TYPE`, a request that sends no version matches a handler whose version
list includes `VERSION_NEUTRAL`.

`CUSTOM` has a limitation: the filter runs per handler, so when an extractor
returns several versions and they are served by different handlers, the
highest matching version is not selected. The first handler that matches any
of them wins.

```ts
import { VersioningType } from "@nestjs/common";

app.enableVersioning({ type: VersioningType.HEADER, header: "X-API-Version" });
```

See
[`middleware-and-versioning.ts`](https://github.com/bunnery/bunnery/blob/develop/examples/nest/02-http-adapter/middleware-and-versioning.ts).

### CORS

`app.enableCors(options)` (or `adapter.enableCors(options, prefix?)`) uses
@bunnery/common's native `cors`, which takes the same options as the `cors`
package: `origin` (a string, a `RegExp`, an array of either, or a function),
`methods`, `allowedHeaders`, `exposedHeaders`, `credentials`, `maxAge`,
`preflightContinue`, `optionsSuccessStatus`.

- It registers the CORS middleware and an `OPTIONS *` route for preflights,
  under `prefix` when one is given.
- A `CorsOptionsDelegate` `(req, callback)` is called per request. If it passes
  an error to the callback, the request is answered `400` with the error
  message.

```ts
app.enableCors({
  origin: ["https://shop.example.com", /\.example\.dev$/],
  credentials: true,
  methods: ["GET", "POST"],
  maxAge: 600,
});
```

See
[`adapter-options.ts`](https://github.com/bunnery/bunnery/blob/develop/examples/nest/02-http-adapter/adapter-options.ts).

### Security headers and CSRF protection

Nest 12.1's `app.useSecurityHeaders()` and `app.enableCsrfProtection()` work
as on `@nestjs/platform-express` (call them before `app.init()`/`listen()`).
Their hook runs as a middleware at the point it is enabled, before Nest's body
parsers, guards and routes, for every request, matched or not.

- A refused request's `403` goes through Nest's exception filters, on the
  request's response, so it carries the security headers and any header an
  earlier middleware set.
- With either feature on, request bodies are read when first needed (the
  `deferBody` request option turns on), so a refused request is answered
  before its body is read: a malformed or oversized body gets the `403`, not
  a `400` or `413`. An allowed body is read by the body parser as before. Set
  `request: { deferBody: false }` to keep reading bodies up front. Without
  either feature, nothing changes.
- `X-Powered-By` is never sent, so `useSecurityHeaders()`'s
  `disable("x-powered-by")` changes nothing and logs nothing.

### Static assets

`adapter.useStaticAssets(directory, options)` serves a directory under
`options.prefix`. It registers `GET <prefix>/*`, and `GET <prefix>`, which
answers `301` to `<prefix>/` as Express's `serve-static` does. It shares
@bunnery/common's static file implementation. That implementation provides directory indexes, extension
fallbacks, dotfile policy, `ETag` / `Last-Modified` validators (conditional
requests answer `304`), `Cache-Control`, byte ranges (`206`) and a `404` for a
path that resolves to nothing.

| Option | Default | Description |
|---|---|---|
| `prefix` | none | URL prefix the directory is served under. |
| `dotfiles` | `"ignore"` | `"allow"`, `"deny"` (403) or `"ignore"` (treated as missing). |
| `etag` | `true` | Send an `ETag`. |
| `lastModified` | `true` | Send `Last-Modified`. |
| `maxAge` | `0` | `Cache-Control` max-age, in milliseconds or an `ms`-style string (`"1d"`). |
| `immutable` | `false` | Add `immutable` to `Cache-Control` (use with `maxAge`). |
| `extensions` | `false` | Fallback extensions tried for a missing file, e.g. `["html"]`. |
| `index` | `"index.html"` | Directory index file(s); `false` disables. |
| `redirect` | `true` | Redirect a directory to its trailing-slash URL (301). |
| `fallthrough` | `false` | Let client errors fall through as unhandled requests. |
| `setHeaders` | none | `(res, path, stat) => void`, called synchronously for each file. |
| `metadataCacheTtl` | `1000` | Milliseconds a file's metadata (size, mtime, type, ETag) is memoised. `0` stats every request. |
| `metadataCacheMax` | `1024` | Maximum paths held in the metadata cache. |
| `precompressed` | `false` | Serve a precompressed sibling (`app.js.br`, `app.js.zst`, `app.js.gz`) when the client accepts its coding. `true` uses the defaults below. |
| `compression` | `true` | Compress on the fly, with `compression()`'s rules, when no sibling is served. An object customises it, and `false` sends files as they are on disk. Range requests are never compressed. |

`precompressed` as an object:

| Field | Default | Description |
|---|---|---|
| `enabled` | `true` | Whether siblings are looked for. |
| `extensions` | `br: [".br"]`, `zstd: [".zst"]`, `gzip: [".gz"]` | Sibling extensions per coding, merged over the defaults. An empty list turns a coding off. |
| `encodings` | `"*"` | The server's preference between codings, breaking ties between equal q-values. |
| `fallback` | `"compress"` | When no sibling applies: `"compress"` on the fly (unless `compression: false`) or `"identity"`. |

A sibling is served only when the original file exists. It carries the
original's `Content-Type`, `Content-Encoding`, `Vary: Accept-Encoding` and its
own validators.

```ts
import { join } from "node:path";

adapter.useStaticAssets(join(import.meta.dir, "public"), {
  prefix: "/static",
  maxAge: "1d",
  immutable: true,
  extensions: ["html"],
  dotfiles: "deny",
  precompressed: true,
});
```

See
[`adapter-options.ts`](https://github.com/bunnery/bunnery/blob/develop/examples/nest/02-http-adapter/adapter-options.ts)
and
[`http-adapter-options.ts`](https://github.com/bunnery/bunnery/blob/develop/examples/nest/10-options/http-adapter-options.ts).

### Body parsing and raw bodies

Bodies are parsed while the request is built (the adapter's `request` option).
On top of that, NestJS's body-parser hooks map to two adapter methods:

- **`app.useBodyParser(type, options)`** calls
  `adapter.useBodyParser(type, rawBody, options)`, where `rawBody` is the
  application's `rawBody` option. `type` is `"json"`, `"urlencoded"`, `"text"`
  or `"raw"`.
- **`registerParserMiddleware(prefix?, rawBody?)`** is what Nest calls at init.
  It registers one parser for every media type, with `inflate: true`.

| `useBodyParser` option | Default | Description |
|---|---|---|
| `type` | the kind's default: `json` → `application/json`, `urlencoded` → `application/x-www-form-urlencoded`, `text` → `text/plain`, `raw` → `application/octet-stream` | A media type, a list, or a predicate. A request that does not match is left to other parsers. |
| `limit` | `"100kb"` | Bytes or a size string. A body over it rejects with a `413` `PayloadTooLargeError`, which Nest's exception layer answers `413`. |
| `inflate` | `true` | `false` refuses a compressed body (any `Content-Encoding` but `identity`) with `415`. |
| `encodings` | `"*"` | Allowed content codings (`gzip`, `deflate`, `br`, `zstd`, `dcb`/`dcz` with dictionaries); others are `415`. |
| `maxContentCodings` | `5` | Most codings one `Content-Encoding` may stack; more is `415`. |
| `decompressionFastPathLimit` | 32 MiB | Worst-case memory one layer may use on Bun's faster decoders before falling back to `node:zlib`. |
| `compressionDictionaries` | none | Dictionaries (or a resolver) for `dcb`/`dcz` bodies. |
| `strict` | `true` | For a JSON body: `false` takes any JSON value, where the default refuses a body that is not an object or array with `400`. It applies to the whole adapter (the request option `strictJson`), as the body is read before this parser's middleware runs. |
| anything else | | Other parser-specific options are accepted and not read, `reviver` and `extended` included. The adapter's `request.parseBody.contentTypes.json.opts` takes a `reviver`. |

- **A request with no body is passed on at once.** No `Content-Length`, no
  `Transfer-Encoding` and no body stream (`req.hasBody` is `false`): the
  parser calls `next()` synchronously, before looking at the type, encoding or
  size, as body-parser's `read()` does. It never sets `rawBody` for one.
- **The adapter's `parseBody: false` wins.** With it, these parsers parse
  nothing, whatever Nest's `bodyParser` option says; `requestParsing({
  parseBody })` turns parsing on for the routes it is applied to (see
  @bunnery/common's README).
- **Each kind is registered once.** A second `useBodyParser` call for the same
  kind (and prefix) does nothing; different kinds stack, each with its own
  options.
- **`rawBody`.** With `NestFactory.create(AppModule, adapter, { rawBody: true })`
  a parser that read the body keeps the bytes on `req.rawBody` (type the request
  as `RawBodyRequest<BunRequest>`). A request that parser skipped keeps what an
  earlier parser set. Bodies keep their bytes by default
  (`retainBuffer`), so `rawBody` just works. An app that sets the adapter's
  `retainBuffer: false` reads a plain JSON body with `request.json()`, which
  keeps none: `req.rawBody` is then unset for such a body.

```ts
import type { BunRequest } from "@bunnery/nest";
import type { RawBodyRequest } from "@nestjs/common";
import { BunHttpAdapter } from "@bunnery/nest";
import { Controller, Post, Req } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";

@Controller("webhooks")
export class WebhooksController {
  @Post("payments")
  payment(@Req() req: RawBodyRequest<BunRequest>) {
    return { bytes: req.rawBody?.length }; // verify a signature over req.rawBody
  }
}

const app = await NestFactory.create(AppModule, new BunHttpAdapter(), { rawBody: true });
app.useBodyParser("json", { limit: "1mb" });
app.useBodyParser("text", { limit: "1kb" });
```

See
[`adapter-options.ts`](https://github.com/bunnery/bunnery/blob/develop/examples/nest/02-http-adapter/adapter-options.ts)
and
[`http-adapter-options.ts`](https://github.com/bunnery/bunnery/blob/develop/examples/nest/10-options/http-adapter-options.ts).

### Per-route parsing with `requestParsing()`

@bunnery/common's `requestParsing()` (re-exported here) is functional middleware,
so `consumer.apply()` takes it. It sets how a route's requests are parsed
(query, cookies, body) for those requests only, and parses them that way
before calling `next()`. The options and their semantics are @bunnery/common's;
see its
[Per-route parsing](https://github.com/bunnery/bunnery/blob/develop/packages/common/README.md#per-route-parsing-requestparsing).

To let a route **raise** its body cap above the adapter's, two settings are
needed:

- the adapter's `deferBody` request option, so the body is read on first
  need instead of while the request is built;
- `bodyParser: false` in `NestFactory.create`. Otherwise Nest's own body
  parser, registered for every route at init, reads (and caps) the body
  before any route's middleware runs.

Lowering a cap, or changing query or cookie parsing, works without either.

```ts
import type { MiddlewareConsumer } from "@nestjs/common";
import { BunHttpAdapter, requestParsing } from "@bunnery/nest";
import { Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";

@Module({ controllers: [UploadController, WebhooksController] })
class AppModule {
  configure(consumer: MiddlewareConsumer) {
    consumer
      .apply(requestParsing({ parseBody: { maxContentLength: "20mb" } }))
      .forRoutes("upload");
    consumer
      .apply(requestParsing({ parseQuery: false, parseCookies: false }))
      .forRoutes("webhooks");
  }
}

const adapter = new BunHttpAdapter(0, {
  request: { parseBody: { maxContentLength: "100kb" }, deferBody: true },
});
const app = await NestFactory.create(AppModule, adapter, { bodyParser: false });
await app.listen(3000);
```

A body over a route's cap reaches Nest's exception layer as a `413`
`PayloadTooLargeError`, as a body-parser limit does.

### Response compression

@bunnery/common's `compression()` is ordinary router middleware, so `app.use`
accepts it. It compresses Nest controllers' responses with gzip, deflate, br
or zstd, and appends `Accept-Encoding` to `Vary` (after `Origin` when CORS set
one).

```ts
import { compression } from "@bunnery/common";

app.use(compression({ threshold: 0 }));
```

Its options (`threshold`, `filter`, `encodings`, dictionaries, …) are
documented in the
[@bunnery/common README](https://github.com/bunnery/bunnery/blob/develop/packages/common/README.md).
See
[`http-adapter-options.ts`](https://github.com/bunnery/bunnery/blob/develop/examples/nest/10-options/http-adapter-options.ts).

### Error handling

Errors reach one of three layers, depending on where they are raised.

1. **Inside a controller's pipeline.** Between a matched route and its handler
   everything is plain NestJS: middleware → guards → interceptors → pipes →
   handler → interceptors → exception filters. An `HttpException` or a filter
   works exactly as on Express.
2. **Before routing, or outside Nest's reach.** A body refused for its
   `Content-Encoding` (`415`), a corrupt stream (`400`), or an error thrown by
   raw router middleware goes to the handlers added with
   `adapter.setErrorHandler`. Nest registers its own exception layer there at
   init, so these errors reach your exception filters as they would on
   `@nestjs/platform-express`. (On a GET or HEAD, a declared empty body with
   no stream — Bun serves `Content-Length: 0` that way — is checked when the
   body is first read, by the body parser, rather than before routing; its
   `415` reaches the same handlers.) A body declared JSON that does not
   parse is refused here too (`400`), unless its route opted in with the
   router option `acceptUndecodableBody`:
   `new BunHttpAdapter(0, { router: { acceptUndecodableBody: true } })` for
   every controller, or a @bunnery/common router built with it and mounted with
   `adapter.use()`. Such a request is routed with the refusal on
   `req.bodyDecodingError`, so a guard runs before anything is said about the
   body. The option is unset by default, which refuses. @bunnery/common's
   per-route `acceptUndecodableBody()` marker does not apply to Nest
   controllers, whose handlers Nest registers itself: opt in with the
   adapter's router option, or through a mounted @bunnery/common router. A body over its cap stays a `413` before routing; @bunnery/common's
   README says which route decides. Error handlers run as Express error
   middleware: `(err, req, res, next)` in registration order, where
   `next(err)` passes the error to the next handler, `next()` ends error
   handling with a `404`, and a return value is ignored. As on Express, `res`
   is the response the request was answering, so headers set before the
   error (CORS, security headers, a middleware's own) stay on the answer; an
   error raised before routing gets a fresh one.
3. **Nothing handled it.** With no error handler, when the error carries no
   request (thrown before one was built, or while finalising the response),
   or when a handler itself throws, the adapter answers as Express's
   `finalhandler` would. The status comes from `err.status` or `err.statusCode`
   when that is 400–599, otherwise `500`. As finalhandler, the page keeps the
   headers already set on the request's response, less `Content-Encoding`,
   `Content-Language` and `Content-Range`. The error is logged through the
   Nest logger, except under `NODE_ENV=test`, with its stack; in production
   (`NODE_ENV=production`) a 4xx is logged without the stack, and a body that
   did not parse as `the request body does not parse` in place of the
   parser's reason, which can quote the body.

A request no route matched runs the `setNotFoundHandler` handlers in
registration order, until one returns nothing. Nest adds its own at init
(`Cannot GET /x`), and one added earlier runs first. From Nest 12, as on
`@nestjs/platform-express` 12, a handler registered with a global prefix
answers only at or under that prefix (matched as Express's `use(prefix)`
matches it, case-insensitively, a `:tenant` segment taking any segment) and
on the paths of the routes excluded from it; anything else gets Express's own
HTML `404` (`Cannot GET /x`), not Nest's JSON one, with the headers middleware
had set (CORS, security headers, cookies). On Nest 11 the handlers answer
every path. An oversized body
(`request.parseBody.maxContentLength`) is answered `413` before any of this.

For errors from raw middleware, an Express-style 4-argument error middleware
added with `app.use()` after `app.init()` also works:

```ts
import type { RouterErrorMiddlewareHandler } from "@bunnery/common";

adapter.setErrorHandler(((err, _req, res, _next) => {
  return res.status(500).json({ message: String(err) });
}) satisfies RouterErrorMiddlewareHandler);
```

See
[`pipeline.ts`](https://github.com/bunnery/bunnery/blob/develop/examples/nest/02-http-adapter/pipeline.ts),
[`undecodable-bodies.ts`](https://github.com/bunnery/bunnery/blob/develop/examples/nest/02-http-adapter/undecodable-bodies.ts).

#### The request timeout

A request whose handler has not answered when the adapter's `requestTimeout`
runs out (`new BunHttpAdapter(30_000)`, or `setTimeout()`) goes to the second
layer above as Nest's `RequestTimeoutException`. With no filter of yours, Nest
answers it as any `HttpException`: a `408` with
`{"message":"Request Timeout","statusCode":408}`. A global exception filter
(`app.useGlobalFilters()` before `listen()` or `init()`, or an `APP_FILTER`
provider) can answer it in your API's own shape, or with another status such
as a `503` with `Retry-After`:

```ts
import { isRequestTimeoutError } from "@bunnery/common";
import { Catch, RequestTimeoutException } from "@nestjs/common";
import type { ArgumentsHost, ExceptionFilter } from "@nestjs/common";

@Catch(RequestTimeoutException)
class SlowRequestFilter implements ExceptionFilter {
  catch(exception: RequestTimeoutException, host: ArgumentsHost) {
    // `cause` is the adapter's own timeout; a controller's throw has none.
    const fromAdapter = isRequestTimeoutError(exception.cause);
    const res = host.switchToHttp().getResponse();
    res.setHeader("Retry-After", "5");
    res.status(fromAdapter ? 503 : 408).json({ error: "busy" });
  }
}
```

- **Only global filters see it.** A filter scoped with `@UseFilters()` on the
  controller or the method does not: that handler is still running when the
  timeout answers.
- **The first answer stands.** A handler that finishes after the timeout has
  its answer dropped, and the adapter logs a warning naming the request.
- **A before-write hook's hold** that outlasts the timeout is answered the
  same way (see [Instrumentation hooks and response
  checks](#instrumentation-hooks-and-response-checks)). A before-read hook's
  is answered with a `500`, since no request exists yet.
- **Outside a Nest application** (the adapter used on its own, with no error
  handler), a timeout is answered with a `500`, as @bunnery/common's adapter
  answers it.

Before 4.4.0 a timed-out request was answered with an HTML `500` that no
exception filter saw.

### Instrumentation hooks and response checks

Three hooks on the adapter, each costing one field read per request while
none is set.

| Hook | When | Can change the response |
|---|---|---|
| `setOnRequestHook((req, res, done) => …)` | First for every request, before middleware, body parsing and routes (as platform-express) | Yes: it can answer the request itself, or `done(error)` |
| `setOnResponseHook((req, res) => …)` | After the response is sent (for a `write()` stream, after it ends), as platform-express's `res.on("finish")` | No |
| `addBeforeWriteHook((context) => …)` | After the response is produced, before anything of it is written, the error handling's answers included | Yes: it can change its headers, replace it, hold it or refuse it |
| `addBeforeReadHook((request, server) => …)` | First for every request, before the adapter reads anything of it: no body, cookie or query parsed, no middleware, guard or route run | Yes: it can answer it (a `Response`), close the connection (a body that errors), or hold it (a promise) |

`setOnRequestHook` and `setOnResponseHook` are platform-express's, with the
same rules: the request continues on `done()`, not when a returned promise
resolves; only the first completion counts, and a later error is logged; a
throw or rejection before `done()` is `done(error)`, which goes to Nest's
exception layer. A response hook's errors are only logged. Each replaces the
hook set before, and runs with the adapter as `this`. The response hook sees
every response the request ends with, those of the adapter's error handling
(an error from middleware or body parsing, a refused response) included,
except a page `finalhandler` answers when no Nest error handler is
registered.

`addBeforeWriteHook` has @bunnery/common's `addBeforeWriteHook` contract: it sees
what an interceptor's `map()` and a response's transforms cannot, such as a
redirect, a `StreamableFile`, a plain `@Res()` response, a not-found answer,
the headers the adapter adds, and the answers the error handling writes on a
response of its own (an error in middleware registered on the adapter itself
or while the body is read, a refused response's, the payload guard's `413`;
an error in Nest middleware is answered by Nest's exception layer, in phase
`"response"`). It serves response validation
and headers every answer must carry. The hook gets a context with:

- `phase`: `"response"`, or `"error"` for a response the error handling
  produced;
- `native`: the native `Response` that will be written, as produced or as the
  last hook replaced it;
- `status` and `headers`: `native`'s, exactly what will be written. The
  headers are live, and a change made in place is written;
- `body`: the body by kind (`empty`, `json`, `text`, `binary`, `blob`,
  `form`, `response`, `streamable-file` or `stream`), with the value of a
  buffered body. A stream is never read. For a `Response` a route sent, the
  value is `native`, which carries its status, headers and body; the route's
  own `Response` is never changed. `empty` and `stream` are frozen, one object
  for every response;
- `request`, and `response`, the Nest-facing `BunResponse`. In phase
  `"error"` it is `undefined`: the context's type is a union on `phase`
  (`BunBeforeWriteResponseContext | BunBeforeWriteErrorContext`), so a check
  on `phase === "response"` narrows it to the response.

Return nothing to let the response go, with any header changed in place. Any other value that is not a `Response` (or a promise of one) is a refusal with a `TypeError`, as in @bunnery/common.
Return a `Response` to replace it: later hooks see it, and it is written
instead (the one replaced is not cancelled, so the replacement may reuse its
body). Throw, or reject, to refuse it: the response is discarded (its body and
a replacement's cancelled, a `StreamableFile`'s source destroyed) and the
error goes to Nest's exception layer, so the client gets a `500`, or the status
of an `HttpException`. None of the refused response's own headers (`Location`,
`Set-Cookie`, `Content-*` but `Content-Security-Policy`, `ETag`,
`Last-Modified`) reach that answer; its request-wide ones (CORS, `Vary`, a
`Content-Security-Policy`, a security hook's) do. A returned promise holds
the response, unwritten, until it settles; past the adapter's
`requestTimeout`, when one is set, the hold fails as a stuck handler does. A
throw in phase `"error"` is logged and the response sent as the hooks before
it left it, so a check cannot loop; changes and replacements apply there as in
phase `"response"`. A `write()` stream is checked as it opens, before its first byte; its
chunks are not. `HEAD` is checked as the GET it reuses. Hooks run in
registration order, and the first refusal wins. `addBeforeWriteHook` returns a
function that removes the hook.

```ts
const adapter = new BunHttpAdapter();

adapter.setOnRequestHook((req, _res, done) => {
  metrics.started(req.method, req.path);
  done();
});
adapter.setOnResponseHook((_req, res) => metrics.finished(res.statusCode));

// Returns a function that removes the hook.
adapter.addBeforeWriteHook(({ phase, status, headers }) => {
  if (phase === "response" && status === 302 && !headers.get("location")?.startsWith("/app")) {
    throw new Error("redirect outside /app");
  }
});
// Every answer, an error's included, carries the header.
adapter.addBeforeWriteHook(({ headers }) => {
  headers.set("x-content-type-options", "nosniff");
});

const app = await NestFactory.create(AppModule, adapter);
await app.listen(3000);
```

### Client IP behind proxies (`trust proxy`)

Behind a proxy, the socket peer is the proxy. Tell the adapter which proxies
to believe, the way you do on `@nestjs/platform-express`:

```ts
import { behindCloudflare } from "@bunnery/common";
import { BunHttpAdapter } from "@bunnery/nest";
import { NestFactory } from "@nestjs/core";

const app = await NestFactory.create(AppModule, new BunHttpAdapter());
app.set("trust proxy", "loopback"); // as on Express: nginx on the same host

// or as an adapter option, with a platform preset:
new BunHttpAdapter(0, { trustProxy: 1 });
new BunHttpAdapter(0, { ...behindCloudflare() }); // reads CF-Connecting-IP
```

Every value Express accepts works, with Express's meaning: `false` (the
default), `true`, a hop count, addresses, CIDR ranges and the presets
`loopback`, `linklocal` and `uniquelocal`, or a function. It decides
`req.ip` (and so `@Ip()`), `req.ips`, `req.protocol` and `req.secure`, and
`req.hostname`. That includes matching a `@Controller({ host })` against
`X-Forwarded-Host`, which is read only from a trusted peer. A gateway
client's real address is `client.data.ip`, where `client.remoteAddress` is
always the proxy. `adapter.trustProxy` reads and sets it. `ip`, `ips`,
`protocol`, `secure`, `host` and `hostname` answer as on
`@nestjs/platform-express` for the same `trust proxy` value.
`app.set("trust proxy", null)` is the same as leaving it unset, and a value
the router cannot read throws a `TypeError` at `set()`, not on the first
request.

`@Ip()` is therefore Express's `req.ip`: an IPv4-mapped peer stays mapped,
and a malformed `X-Forwarded-For` entry can be it. To key a rate limit, a
ban or an allow list, read `request.clientAddress` through
`@Req() request: BunRequest`: the same client, normalised, never a
malformed entry. `maxForwardedHops` bounds how many `X-Forwarded-For`
entries are read; unset, every entry is, as on Express.

@bunnery/common's README covers the walk, the client address header, the
Cloudflare and Railway helpers, a worked Cloudflare → Railway example and the
spoofing traps:
[Client address behind proxies](https://github.com/bunnery/bunnery/blob/develop/packages/common/README.md#client-address-behind-proxies-trustproxy).

Example:
[`13-trust-proxy/client-ip.ts`](https://github.com/bunnery/bunnery/blob/develop/examples/nest/13-trust-proxy/client-ip.ts).

### Testing with `fetch()`

After `app.init()`, `adapter.fetch()` runs a request through the whole adapter
pipeline with no port bound. That covers the payload guard, the router, Nest's
not-found and exception handling, error handlers and response finalisation. It
calls the same method `Bun.serve`'s `fetch` calls, and routes errors through
the same method `Bun.serve`'s `error` callback calls.

```ts
const adapter = new BunHttpAdapter();
const app = await NestFactory.create(AppModule, adapter, { logger: false });
await app.init();

await adapter.fetch("/todos/1"); // a string implies GET
await adapter.fetch("/todos", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ title: "Write docs" }),
});
await adapter.fetch(new Request("http://localhost/todos/1")); // full control

await app.close();
```

- It **never rejects** for an error in the pipeline. An unhandled error
  resolves the finalhandler-style response a served request gets.
- With no live server there is no peer: `requestIP()` is `null` and a
  WebSocket upgrade is refused. When the adapter is listening, the live server
  is used instead.
- To test `@Ip()`, `trust proxy` or a throttle keyed by the client address,
  name the socket peer: `adapter.fetch("/who", { headers, remoteAddress:
  "10.0.0.4" })` reports it as a served socket's would, listening or not
  (@bunnery/common's README, "Testing without a socket").

See
[`middleware-and-versioning.ts`](https://github.com/bunnery/bunnery/blob/develop/examples/nest/02-http-adapter/middleware-and-versioning.ts)
(one app per versioning type, none of them listening).

### `listen()` and `close()`

`listen(port, callback?)` and `listen(port, hostname, callback?)` bind
`Bun.serve`. The callback is called with the server, and the method resolves
it.

- **Hostname.** Without one, the adapter binds **`127.0.0.1`**, so
  `app.listen(3000)` is reachable from the local machine only. Pass
  `app.listen(3000, "0.0.0.0")` to listen on every interface. Any hostname
  `Bun.serve` accepts is bound as given. Given no hostname, in a process
  that looks like it runs in a container (`/.dockerenv` or
  `/run/.containerenv` exists, or `KUBERNETES_SERVICE_HOST` is set), the
  adapter logs one line through its logger, once per process: the address
  it bound, reachable only from inside the container, and that
  `listen(port, "0.0.0.0")` accepts connections from outside it.
- **Port.** It must be an integer from `0` to `65535`; `0` picks a free port.
  Any other number is a `RangeError`, reported as a bind failure is (below),
  so `app.listen(70000)` rejects with it.
- **Socket path.** A string that is not a port number is a unix socket path,
  as with `node:http`: `app.listen("/run/app.sock")` listens there (a
  hostname is ignored), `adapter.address()` returns the path and
  `app.getUrl()` gives `http+unix://%2Frun%2Fapp.sock`. Bun removes the
  socket file when the server stops; a file already at the path is
  `EADDRINUSE`, as on Node.
- **HTTPS.** Give the certificate either way, not both:
  - Nest's own `httpsOptions`, as on `@nestjs/platform-express`:
    `NestFactory.create(AppModule, new BunHttpAdapter(), { httpsOptions: { key, cert } })`.
    `key`, `cert`, `ca`, `passphrase`, `requestCert` and
    `rejectUnauthorized` become `Bun.serve`'s `tls` (`key`, `cert` and `ca`
    as PEM strings, Buffers or lists of them). Anything else (`pfx`,
    `ciphers`, `SNICallback`, a `{ pem, passphrase }` key, …), or
    `httpsOptions` beside the adapter's `server: { tls }`, is a
    `ConfigError` that `app.listen()` rejects with, rather than a plain-HTTP
    server.
  - The adapter's `server: { tls }`: `new BunHttpAdapter(0, { server: { tls } })`
    takes all of `Bun.serve`'s TLS options, `mtls()` from
    `@bunnery/common/mtls` among them.

  `app.getUrl()` reports `https://` for both on Nest 12.3 and later, which
  ask the server. Nest 11, and 12 before 12.3, decide from `httpsOptions`
  alone, so there `server: { tls }` still reports `http://`: use
  `httpsOptions` when something reads `getUrl()`. See
  [`listen-and-bodies.ts`](https://github.com/bunnery/bunnery/blob/develop/examples/nest/02-http-adapter/listen-and-bodies.ts).
- **Already listening.** On the same address (or port `0`), `listen` resolves
  the running server. On a different address, it stops that server and binds
  the new one.
- **Busy port.** A bind failure (`EADDRINUSE`, an unresolvable hostname, a
  privileged port, a socket path in a missing directory) is logged. The
  adapter never binds somewhere else.
  - If no `error` listener is attached to the HTTP server, `listen` rejects.
  - If one is attached, as `app.listen()` attaches one, the listener receives
    the error, the callback is not called, and `listen` resolves `undefined`.
    So **`app.listen()` rejects with the bind error**, as with
    `@nestjs/platform-express`.
- **Emits** `listening` with the server on `adapter.eventEmitter`.
- **`bun --hot`.** The app runs under `bun --hot` as it is. A re-evaluated
  module's new app calls `app.listen()` on the same port or socket path, and
  that reloads the running server with the new app's handlers instead of
  failing with `EADDRINUSE`. Bun finds the server by an `id` derived from
  its address. Two adapters on one address in one process share a server
  under `--hot`, port `0` included; give each a `server: { id }` adapter
  option to keep them apart. The rest is in @bunnery/common's
  [`bun --hot`](https://github.com/bunnery/bunnery/blob/develop/packages/common/README.md#bun---hot) section.

`close()` drains, as `@nestjs/platform-express` 12 does: it stops accepting
connections (idle keep-alive connections close at once), lets the requests in
flight finish, then stops the server and emits `close`.

- **A cap, 10 s by default.** Express waits for in-flight requests
  indefinitely, so an open `@Sse()` stream holds its `app.close()` forever;
  here whatever is still open after the adapter's `closeDrainTimeout` option
  (milliseconds, default `10_000`) is cut (a stream, a hung handler), and
  `close()` resolves. `new BunHttpAdapter(0, { closeDrainTimeout: 0 })` waits
  for nothing.
- **`forceCloseConnections: true`** (a `NestFactory.create` option) skips the
  wait: in-flight requests are cut at once.
- **WebSockets** are not waited for; they are closed when the server stops.
- **Nothing of the closed server outlives `close()`**: it always ends by
  force-closing what is left, so a server bound on the same port next is never
  answered by the old one.

**`return503OnClosing: true`** (a `NestFactory.create` option, Nest 12) answers
every request `503 Service Unavailable` with `Connection: close` once
`app.close()` has begun, while the shutdown hooks run and during the drain,
as Express does. Nest 12 calls the adapter's `beforeClose()` first, which
sets this state; Nest 11 has neither the option nor the call. Without the
option no shutdown check runs on any request.

Routes and error and not-found handlers stay registered, so a closed adapter
can listen again (no longer answering `503`) or be driven through `fetch()`.

See
[`http-adapter-options.ts`](https://github.com/bunnery/bunnery/blob/develop/examples/nest/10-options/http-adapter-options.ts).

### Known differences from `@nestjs/platform-express`

The same Nest application, booted on both adapters, gets the same status,
headers and body from each, on every Nest version
[tested](#compatibility-nest-11-and-12), except for what is listed here.

- A string, number or boolean response body defaults to `text/plain` (Express:
  `text/html`). The default types are written without the space before
  `charset` (`text/plain;charset=utf-8`, `application/json;charset=utf-8`).
- A `StreamableFile` whose source fails before its first chunk is answered
  with the file's type plus `; charset=utf-8`, as Express's `res.send` and
  platform-express 12 before 12.8.0 answer it. The platform-express of 11.2.12
  and 12.8.0 (not 11.2.7 nor 12.4.2) answers it as
  `text/plain; charset=utf-8` instead.
- A returned `Buffer` is sent as its bytes (`application/octet-stream`); Nest
  on Express sends it as JSON (`{"type":"Buffer","data":[…]}`).
- Nest's default body parsing parses every body type; on Express only JSON and
  urlencoded bodies are parsed, so a `text/plain` body is `undefined` there,
  and XML that does not parse (no element, a start tag cut off, or nested too
  deeply), refused with a `400` here, reaches the route. As with
  fast-xml-parser, end tags are not matched to their start tags: `<a></b>` is
  `{ a: "" }`, and an element left open is closed at the end.
- A JSON body is strict and its `charset` read as body-parser's are, with four
  exceptions: `charset=utf8` with no dash is taken as UTF-8 (Express: `415`);
  `utf-32` and `utf-7` are read as UTF-8, so a real UTF-32 body is a `400`
  (Express decodes them); a form's and a text body's `charset` are not read
  (Express refuses a form's other than `utf-8` and `iso-8859-1`, and a text
  body's it cannot decode, and decodes the rest); and with `retainBuffer: false`
  a body that does not parse is refused with `JSON.parse`'s own message, as its
  text was not kept. A body is judged while the request is built, so one
  refused for what it is and also over a `useBodyParser` `limit` is a `400`,
  where Express checks the limit first (`413`).
- There is no default body size limit (body-parser's is `100kb`); set one with
  `app.useBodyParser(type, { limit })` or the adapter's `request.parseBody`
  options. The `413` message names the limit and the size received.
- An extended urlencoded body parses `d[]=x` as `"x"` (qs: `["x"]`).
- `req.query` nests (`a[b]=1` → `{ a: { b: "1" } }`); Express 5's default
  `simple` parser does not.
- `req.subdomains` comes from the public-suffix list, left to right
  (`a.b.example.com` → `["a", "b"]`; Express: `["b", "a"]`).
- `res.end("text")` and `res.writeHead(…)` followed by it carry
  `text/plain;charset=utf-8`, where Node's `res.end` sets no type.
- `res.cookie()` adds `SameSite=Lax` unless given, and orders the attributes
  differently.
- ETags are off unless the adapter's `etag` option turns them on (Express's
  `etag` setting is on, weak, by default); the hash differs.
- A view with a script extension (`.tsx`, `.jsx`, `.ts`, `.js`, …) and no
  engine registered for it throws `No view engine registered for ".tsx"…`,
  where Express would `require` the module named after the extension (for
  `.tsx`, the `tsx` TypeScript runner). Register the engine with
  `app.engine("tsx", fn)`.
- Static files: `Vary: Accept-Encoding` is added; a directory redirect's HTML
  links its target; an unsatisfiable range is a `416` with an empty body (on
  Express it reaches Nest's exception filter as JSON). Bun's `206` repeats
  `Accept-Ranges`, and a dotfile served with `dotfiles: "allow"` is named in
  `Content-Disposition`.
- A `StreamableFile` over a stream of known length is sent with
  `Content-Length`, not chunked. So is any streamed body, on any release, that
  ended before Bun's first flush: the framing depends on when the body ended,
  and the client reads the same bytes. A `HEAD` of a streamed body of unknown
  length carries `Transfer-Encoding: chunked`, as its `GET` would, where Express
  sends neither.
- Before Nest 12.4.0, a returned web `Response`, `ReadableStream`, async
  generator or Node `Readable` is sent as that (see
  [Responses](#responses-redirect-streamablefile-render)); on Express it is
  serialised as JSON, `{}` for the first three. From 12.4.0 Express streams them
  too. On those releases a generator of objects resets the connection, where
  12.4.0's core sends NDJSON, and a `Response` already read is the HTML `500`,
  where 12.4.0's core throws into the exception filters. Any release: a
  returned function sends an empty answer where Express sends its source,
  deliberately, since source code reaching a client helps no one; a returned
  `async function*` is streamed; and a
  `Bun.file()` that does not exist is the HTML `500`, past the exception
  filters.
- A `BadRequestException` from unparsable JSON or a path that cannot be decoded
  has the error as its `cause` on every Nest 12 release; on Express only from
  12.4.1. No read tells 12.4.0 from 12.4.1, and only a filter that reads `cause`
  can see it.
- Before Nest 11.2.8 and 12.3.0, a `StreamableFile` with a declared `length`
  whose source fails mid-body ends here with what was read; on Express the
  connection stays open waiting for the rest, until the client gives up.
- CORS adds `Vary: Origin` even for origin `*`, and a preflight `204` has no
  `Content-Length: 0`.
- `getType()` returns `"express"`.
- Multipart field names are limited on every Nest version
  (`fieldNestingDepth: 32`, `fieldArrayIndexLimit: 1000`, Nest 12.2's
  defaults). platform-express 11 sets none, and multer's are `Infinity`, so
  on Nest 11 @bunnery/nest refuses a name nested deeper than 32 or indexed past
  1000 that Express accepts. Pass `Infinity` in `limits` to accept it.
  platform-express 11.1.20 runs multer 2.1.1, which has no field-name
  limits at all, so there Express also accepts what an explicit
  `fieldNestingDepth` or `fieldArrayIndexLimit` makes @bunnery/nest refuse.
- An error-shaped body (`statusCode` 400 or more) returned under a
  `Content-Type` that is not JSON is sent as JSON with Nest's warning, by Nest
  12's rule: a `+json` type counts as JSON. Nest 11 on Express also forces a
  `+json` type (`application/vnd.api+json`) to `application/json`.
- A status from 600 to 999 is accepted by Express; Bun's `Response` takes 200
  to 599, so Nest's `500` answers it here.
- A handler that writes and then throws in the same tick: before Nest
  12.8.0, whose exception layer ends the response, the stream ends before its
  first flush, so it carries a `Content-Length` rather than being chunked.
  From 12.8.0 Nest destroys a response that is still open once its headers
  are sent, here as on Express: the client gets the `200`, chunked, and what
  was written, then the connection is cut. Bun prints the error that the cut
  body carries, where Express prints nothing.
- On Nest 11 before 11.2.8, a `StreamableFile`'s source is destroyed when the
  client leaves, where platform-express leaves it open. On every Nest 11, the
  request and response hooks follow platform-express 12.1.3's rules (a
  rejection before `done()` is `done(error)`, `done` counts once, a response
  hook's error is logged), where platform-express 11 leaves those rejections
  and errors unhandled.
- @bunnery/common copies **Express 5.3.0**'s `res.redirect` body and
  `Content-Disposition`: an HTML redirect is a small `<!DOCTYPE html>`
  document, and a download's filename is bare when it is a token
  (`filename=report.csv`). On Express 5.2.1, which Nest 11 and Nest 12.0–12.1.3
  install, Express answers `<p>Found. Redirecting to …</p>` and always quotes
  the filename; Nest 12.2.0's Express 5.3.0 answers as @bunnery/common does.
- On Nest 11 before 11.2.8, and on 12 before 12.1.3, `forRoutes("*")` with a
  global prefix also runs on the bare prefix (`GET /api`), where Express does
  not. Nest marks that route exact (`/api$`), which this adapter honours on
  every version and platform-express only from 11.2.8 and 12.1.3 (nestjs/nest
  #17942). On
  `GET /api/` both run it once, on every version.
- `router: { routeSpecificity: true }` is @bunnery/common's ranking, not Nest
  12's `routeResolutionStrategy: "specificity"`: it also ranks a route's own
  method above `@All()`, and re-ranks the routes by path itself, where
  Nest's sorter ranks path segments only. Under Nest 12, use Nest's option.
- On Nest 12.0.0 and 12.0.1, platform-express mounts its not-found handler
  at `api`, without the leading slash, so a miss under the prefix gets the
  HTML page there. This adapter answers Nest's JSON 404 under the prefix, as
  12.0.2 and later do.
- Nest middleware gets no route params: `req.params` is `{}` in a
  `forRoutes("files/*path")` middleware (Express: `{ path: [...] }`), as
  @bunnery/common binds params only for route handlers.
- Several Nest applications on one adapter: a not-found handler runs only
  once no route matched, so one application's handler never shadows the
  routes of an application initialised after it. On Express it does where it
  covers the path: on Nest 11, where every handler is global, and on Nest 12
  with a parameterised global prefix (`setGlobalPrefix(":tenant")`), which
  covers every first segment.
- Two Nest 12 behaviours read Nest's own code, in the copy @bunnery/nest resolves:
  the not-found scoping is turned on by `@nestjs/core`'s
  `AbstractHttpAdapter.prototype.mapException`, and WebSocket exceptions keep
  this adapter's packet format through a patch to `@nestjs/websockets`'
  `BaseWsExceptionFilter.prototype.emitMessage`. With a second copy of either
  package installed, the application's copy is not the one read: its
  WebSocket exceptions then reach clients as platform-ws's `{ event, data }`
  frame.

Against `@nestjs/platform-ws` (the same gateways on both adapters, compared
on what happens, not on the frames, whose formats differ by design):

- A plain (non-`WsResponse`) return value is sent only as the ack of a packet
  that asked for one, as on `@nestjs/platform-socket.io`; platform-ws sends it
  as a frame of its own.
- A handler's result stream that errors (under Nest, an exception filter that
  threw) is answered with an `ERROR` packet carrying its message; platform-ws
  logs it and sends nothing.
- platform-ws 12.2.0 answers a plain HTTP request to a gateway's dedicated
  port with `426 Upgrade Required`; this adapter does not.

See the last section of
[`express-parity.ts`](https://github.com/bunnery/bunnery/blob/develop/examples/nest/02-http-adapter/express-parity.ts),
which checks four of these against this list.

## File upload interceptors

The `@nestjs/platform-express` upload API, implemented with @bunnery/common's
multipart handling (busboy). Import the interceptors from
`@bunnery/nest`. `UploadedFile` and `UploadedFiles` are Nest's own
decorators, re-exported for convenience.

```ts
import type { MemoryStorageFile } from "@bunnery/nest";
import { FileInterceptor, UploadedFile } from "@bunnery/nest";
import { Controller, Post, UseInterceptors } from "@nestjs/common";

@Controller("avatars")
export class AvatarsController {
  @Post()
  @UseInterceptors(FileInterceptor("avatar", { storageType: "memory", limits: { fileSize: 1024 * 1024 } }))
  upload(@UploadedFile() file: MemoryStorageFile | undefined) {
    return { name: file?.originalFilename, size: file?.size, type: file?.validatedMimeType?.mime };
  }
}
```

### Interceptors

| Interceptor | multer equivalent | Accepts | Handler reads |
|---|---|---|---|
| `FileInterceptor(fieldname, options?)` | `single()` | at most one file, on `fieldname` | `@UploadedFile()` (`undefined` when no file was sent) |
| `FilesInterceptor(fieldname, maxCount = 1, options?)` | `array()` | up to `maxCount` files, all on `fieldname` | `@UploadedFiles()`, an array |
| `FileFieldsInterceptor(fields, options?)` | `fields()` | files on the listed fields, each up to its `maxCount` (default `1`); `fields` is `{ name, maxCount? }[]` | `@UploadedFiles()`, a record of arrays by field |
| `AnyFilesInterceptor(options?)` | `any()` | any files on any field | `@UploadedFiles()`, an array |
| `NoFilesInterceptor(options?)` | `none()` | fields only; any file is rejected | `@Body()` |

Each factory returns a class, `Type<UploadInterceptor>`, for `@UseInterceptors()`.

- Every interceptor puts the text fields on `req.body`.
- A request that is not `multipart/form-data` is rejected with
  `BadRequestException("Not a multipart request")`. `getMultipartRequest(ctx)`
  performs that check and is exported for custom interceptors.
- **`nonMultipart: "pass"`** (in an interceptor's options or the module's)
  lets a request that is not multipart (JSON, a urlencoded form, no body)
  through untouched, as platform-express's multer does: the handler runs,
  `@UploadedFile()` is `undefined` (`@UploadedFiles()` an empty array) and
  `@Body()` is what the adapter parsed. So one route can take JSON, or
  multipart with an optional file:

  ```ts
  @Post("apply")
  @UseInterceptors(FileInterceptor("payslip", { nonMultipart: "pass", limits: { fileSize: 5 * 1024 * 1024 } }))
  apply(@UploadedFile() payslip: StorageFile | undefined, @Body() body: ApplyDto) {}
  ```

  A multipart request it cannot read (no boundary) is still a `400`. The
  default is `"reject"`, as before; the route's value wins over the module's.
- Each factory answers `Type<NestInterceptor<unknown, unknown>>`, so an
  interceptor of your own can hold one and delegate to it without an `any`.
- After the handler's result is emitted, the storage's `removeAll()` runs. For
  memory storage (`removeAfter` defaults to `true`) that releases the file
  buffers, so read a buffer inside the handler. Disk files are kept unless
  `removeAfter: true`. The removal is not awaited, so it never holds the
  response; if it fails (a custom storage's `removeFile` rejects), the error
  is logged through a Nest `Logger` named `BunFileInterceptor` rather than
  left as an unhandled rejection, which would end a Bun process.
- On Nest 11.2.8 and later, and 12.2.0 and later, when a pipe rejects the request (a
  `ParseFilePipe`, any pipe on the route), the stored files are removed with
  `force` once the response has been sent, disk files included, as
  platform-express does there. A handler that throws leaves them where they
  are, as on Express. Earlier Nest versions keep them in both cases, as
  platform-express does there.

An uploaded file is a @bunnery/common `StorageFile`:

| Field | Description |
|---|---|
| `fieldname` | The form field. |
| `originalFilename` | The client's file name. |
| `mimetype` | The type the client claimed. |
| `validatedMimeType` | What the bytes are (`file-type`'s `{ ext, mime }`), or `undefined`. |
| `encoding`, `size` | Transfer encoding and size in bytes. |
| `buffer` | Memory storage (`type: "memory"`). |
| `path`, `dest`, `filename` | Disk storage (`type: "disk"`). |

### Upload options and storages

The options are @bunnery/common's `UploadOptions`, a union keyed by `storageType`.
`storageType` may be left out, as in multer: `{ dest }` alone is disk storage
at `dest` (exactly `"disk"`), and anything else (`{ limits }`) is memory. A
multer storage engine (`storage` without `storageType`) throws a `TypeError`;
wrap your own `Storage` with `storageType: "custom"`.

| `storageType` | Extra options | Description |
|---|---|---|
| `"memory"` (the default) | `removeAfter` (default `true`) | Files held in a `Buffer`. |
| `"disk"` | `dest` (default: the OS temp directory), `filename` (default: 32 random hex characters plus the original extension), `removeAfter` (default `false`) | Files written to disk. `dest` and `filename` are strings or `(file, req) => string \| Promise<string>`. The directory is created when missing. A fixed `filename` makes each upload overwrite the last. |
| `"custom"` | `storage` (required) | Any `Storage`: `handleFile(file, req)` and `removeFile(file, force?)`. A `DiskStorage` or `MemoryStorage` instance works too. Name `storageType: "custom"` explicitly: a `storage` without it throws at bootstrap. |

Options every storage type accepts:

| Option | Default | Description |
|---|---|---|
| `filter` | none | `(req, file) => boolean \| string` (or a Promise). `true` keeps the file, `false` silently drops it (and removes it from storage), a string rejects the upload with that message (`FILTER_REJECTED`). A thrown error is passed on unchanged. |
| `limits` | busboy's, plus `fieldNestingDepth: 32`, `fieldArrayIndexLimit: 1000` | busboy limits: `fileSize`, `files`, `fields`, `parts`, `fieldNameSize`, `fieldSize` (`headerPairs` is accepted, but busboy 1.x's multipart parser never reads it); and multer 2.4's field-name limits, `fieldNestingDepth` (`a[b][c]` is 2) and `fieldArrayIndexLimit` (the largest `[n]`), defaulting to Nest 12.2's values on every Nest version. Over either is a `400` (`LIMIT_FIELD_NESTING`, `LIMIT_FIELD_ARRAY_INDEX`); `Infinity` turns a check off. |
| `inflate` | `true` | Replace a field value that parses as JSON (or urlencoded) with the parsed value; `false` keeps raw strings. |
| `fieldInflator`, `fileInflator` | none | Custom inflation of a field value or a file's bytes. |
| `detectFileType` | `true` | Sniff each file's bytes for `validatedMimeType`; `false` skips it (`undefined`). The body is parsed while the request is built, so set it in the adapter's `parseBody.contentTypes.multipart.opts` too, or the interceptor parses it again (see @bunnery/common's README). |
| `isPartAFile` | ignored | Deprecated: busboy 1.x never read it. A part is a file when it has a `filename` or is `application/octet-stream`. |
| other busboy options | | `preservePath`, `highWaterMark`, `fileHwm`, `defParamCharset`, … |

```ts
import { DiskStorage } from "@bunnery/common";
import { FileFieldsInterceptor, FilesInterceptor } from "@bunnery/nest";

export const photos = FilesInterceptor("photos", 5, {
  storageType: "disk",
  dest: "./uploads",
  filter: (_req, file) => file.validatedMimeType?.mime.startsWith("image/") || "Images only",
});

export const documents = FileFieldsInterceptor([{ name: "cover", maxCount: 1 }, { name: "pages", maxCount: 20 }], {
  storageType: "custom",
  storage: new DiskStorage({ dest: "./docs", filename: (file) => file.filename, removeAfter: false }),
});
```

### Module-level options (`MulterModule`)

`MulterModule.register(options)` (or `registerAsync({ useFactory, inject })`,
`{ useClass }`, `{ useExisting }`) gives every upload interceptor of the
importing module default options, as platform-express's `MulterModule` does.
It provides the same `MULTER_MODULE_OPTIONS` token, so platform-express's own
`MulterModule` works with these interceptors too.

```ts
import { FilesInterceptor, MulterModule, UploadedFiles } from "@bunnery/nest";
import { Controller, Module, Post, UseInterceptors } from "@nestjs/common";

@Controller("uploads")
export class UploadsController {
  @Post()
  // `files: 1` from the module, `fileSize` from the route.
  @UseInterceptors(FilesInterceptor("f", 5, { limits: { fileSize: 1000 } }))
  upload(@UploadedFiles() files: unknown[]) {
    return { count: files.length };
  }
}

@Module({
  imports: [MulterModule.register({ limits: { files: 1 } })],
  controllers: [UploadsController],
})
export class UploadsModule {}
```

Each interceptor merges the module's options under its own
(`mergeUploadOptions`, platform-express's `mergeMulterOptions`):

- The interceptor's keys win. On Nest 11.2.10 and later, and 12.5.0 and
  later, one set to `null` or `undefined` (an unset config value) keeps the
  module's, as platform-express does; on 12.5.0 and later inside `limits`
  too. Before those, it replaces the module's.
- On Nest 12, `limits` is merged key by key, so a route's `fileSize` keeps the
  module's `files`. On Nest 11 the route's `limits` replaces the module's
  whole, as platform-express 11 does. (platform-express merges key by key from
  12.0.4, this package from 12.0.0.)
- On Nest 12.2.0 and later, a route's `dest` given without a `storage` or
  `storageType` replaces the module's storage, so the route's files go to disk
  at that `dest`. Before 12.2.0 the module's storage wins, as multer prefers
  `storage` to `dest`.
- With no `storageType` on either side it is `"disk"` when there is a `dest`
  and `"memory"` otherwise, so multer-style options such as `{ limits }` or
  `{ dest }` work as they are. A `storage` needs an explicit
  `storageType: "custom"`: a multer storage engine (`multer.diskStorage()`)
  cannot run here, so options that leave a `storage` without a `storageType`
  throw a `TypeError` when the interceptor is built, at bootstrap.

### Limits and where multipart is parsed

By default the adapter parses a multipart body while it builds the request,
with `request.parseBody.contentTypes.multipart.opts` (none unless you set
them). An upload interceptor reads that parse. When its own options change it
(a busboy option such as `limits`, `preservePath`, `defCharset` or
`defParamCharset`, or `inflate`, `fieldInflator`, `fileInflator` or
`detectFileType` set to another value), @bunnery/common parses the buffered body
again with the interceptor's options merged over the adapter's, `limits` key
by key. So an
interceptor's options apply whether the adapter parses multipart or not:
`AnyFilesInterceptor({ limits: { files: 1 }, inflate: false })` answers two
files with a `400` and keeps a numeric field a string, either way.

Where the adapter parses first, four things follow:

- **The body is parsed twice** for an interceptor whose options differ from
  the adapter's. Set an option every route shares (`detectFileType: false`,
  say) in the adapter's `multipart.opts` as well, or leave multipart to the
  interceptors (below).
- **An option the interceptor leaves unset is the adapter's.** With
  `multipart: { opts: { inflate: false } }` on the adapter, an interceptor
  that does not set `inflate` gets raw strings.
- **An interceptor's `limits` merge with the adapter's key by key.** A limit
  the interceptor leaves out is the adapter's: adapter `limits: { files: 1 }`
  with a route's `limits: { fieldSize: 1000 }` answers two files with a `400`.
  A limit the interceptor sets replaces the adapter's, looser or stricter, so
  a route's `limits: { files: 3 }` accepts up to three files there. (This is the
  adapter's parse, on every Nest; how a route's `limits` merge with
  `MulterModule`'s depends on the Nest version, above.)
- **The adapter's own limits refuse a body only when an interceptor reads
  it.** A body over them still reaches the route: an interceptor that sets
  no `limits` of its own answers it with the usual `400` or `413`, and a
  route without an upload interceptor gets no body.

To have each interceptor parse the body once, with its own options alone,
leave `multipart` out of the adapter's `request.parseBody.contentTypes`:

```ts
export const adapter = new BunHttpAdapter(0, {
  request: {
    parseBody: { contentTypes: { json: true, urlencoded: true, text: true } },
  },
});
```

See the last sections of
[`interceptors.ts`](https://github.com/bunnery/bunnery/blob/develop/examples/nest/03-file-uploads/interceptors.ts)
and
[`interceptor-options.ts`](https://github.com/bunnery/bunnery/blob/develop/examples/nest/10-options/interceptor-options.ts).

### Upload errors

Errors raised while reading an upload pass through `transformUploadException`,
which reproduces `@nestjs/platform-express`'s `transformException`. No
exception filter is needed:

| Error | Becomes | Status |
|---|---|---|
| an `HttpException` (e.g. from a custom storage) | kept as it is | its own |
| `UploadError` `LIMIT_FILE_SIZE` | `PayloadTooLargeException`, bare message | `413` |
| `UploadError` `LIMIT_PART_COUNT`, `LIMIT_FILE_COUNT`, `LIMIT_FIELD_KEY`, `LIMIT_FIELD_VALUE`, `LIMIT_FIELD_COUNT`, `LIMIT_FIELD_NESTING`, `LIMIT_FIELD_ARRAY_INDEX`, `INVALID_FIELD_NAME`, `LIMIT_UNEXPECTED_FILE`, `MISSING_FIELD_NAME` | `BadRequestException` | `400` |
| `UploadError` with a code not listed here | returned unchanged, as platform-express leaves a code it does not list | `500` |
| `UploadError` `FILTER_REJECTED` (a `filter` returned a string) | `BadRequestException` | `400` |
| any other error with `statusCode` `413` (@bunnery/common's `PayloadTooLargeError`) | `PayloadTooLargeException` | `413` |
| busboy's `Multipart: Boundary not found` | `BadRequestException`, message as it is | `400` |
| busboy's `Malformed part header`, `Unexpected end of form`, `Unexpected end of file` | `BadRequestException`, message prefixed `Multipart: ` | `400` |
| anything else: an error a `filter` or storage throws, a `TypeError` | returned unchanged, so Nest answers it | `500` |

- Inside Nest, only a file over `limits.fileSize` is `413`. Every count limit
  is `400`. That is platform-express's mapping. @bunnery/common's standalone
  `UploadError.status` uses `413` for every size and count limit.
- `LIMIT_FIELD_NESTING`, `LIMIT_FIELD_ARRAY_INDEX` and `INVALID_FIELD_NAME`
  are multer 2.4's field-name codes. They are `400` on every Nest version, as
  on platform-express 12. platform-express 11.2.7 answers the last two `500`.
- For an `UploadError`, the response body is an `UploadExceptionBody`:
  `{ statusCode, message, code, field }`. multer's own message for the code
  gets ` - <field>` appended on a `400` (`"Unexpected file field - avatar"`), as
  platform-express words it. Every unexpected file — a foreign field, one
  file over a field's `maxCount`, any file on `NoFilesInterceptor` — is
  `LIMIT_UNEXPECTED_FILE` with that message and the field multer names, so
  it answers `"Unexpected file field - <field>"` as on Express.
  `LIMIT_FILE_SIZE` keeps the bare message, and a message that is not the
  code's default (a `filter`'s string, `FILTER_REJECTED`) is kept as it is.
  The original error is the exception's `cause`.

## `BunWebSocketAdapter`

A NestJS `WebSocketAdapter` over Bun's native WebSockets. It speaks a
socket.io-shaped **JSON packet protocol** (`MessageEventTypes`) over plain
WebSocket frames, and follows `@nestjs/platform-socket.io`'s semantics for
replies, acknowledgements and exceptions. It does not implement the
Engine.IO transport, so clients send the JSON packets below with a standard
`WebSocket` rather than `socket.io-client`.

`BunNestWebsocketAdapter` is the same class under a second name. It is what
`BunHttpAdapter` builds as `httpAdapter.webSocketAdapter`.

### Gateways

Install the HTTP adapter's own WebSocket adapter **before** `app.listen()`,
which is when NestJS connects gateways:

```ts
import type { BunNestWebSocketClient, WsAckFunction } from "@bunnery/nest";
import type { OnGatewayConnection, WsResponse } from "@nestjs/websockets";
import { BunHttpAdapter } from "@bunnery/nest";
import { Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { Ack, MessageBody, SubscribeMessage, WebSocketGateway } from "@nestjs/websockets";

@WebSocketGateway()
class ChatGateway implements OnGatewayConnection {
  handleConnection(client: BunNestWebSocketClient) {
    client.emit("welcome", client.data.path);
  }

  @SubscribeMessage("echo")
  echo(@MessageBody() text: string): WsResponse<string> {
    return { event: "echo", data: text };
  }

  @SubscribeMessage("save")
  save(@MessageBody() note: string, @Ack() ack: WsAckFunction<[length: number]>) {
    ack(note.length);
  }
}

@Module({ providers: [ChatGateway] })
class AppModule {}

const httpAdapter = new BunHttpAdapter();
const app = await NestFactory.create(AppModule, httpAdapter);
app.useWebSocketAdapter(httpAdapter.webSocketAdapter);
await app.listen(3000);
```

- The client a gateway receives is a Bun `ServerWebSocket` with `data` (see
  below) plus an `emit(event, ...args)`. `BunNestWebSocketClient<Custom, Events>`
  types it; declare a `WsEventMap` to have `emit` check event names and
  arguments.
- `handleConnection(client, server)` always receives the live server.
  `@WebSocketServer()` and `afterInit(server)` receive what `create()` returned
  when NestJS connected the gateway. For a gateway on a port of its own, that
  is its server. For one sharing the HTTP server it is `undefined`, because
  gateways are connected before the HTTP server starts listening.

`client.data` (`WebSocketClientData`) holds:

| Field | Description |
|---|---|
| `host` | Authority of the upgrade request. |
| `path`, `search`, `hash`, `originalUrl` | The upgrade URL split as on `BunRequest` (`hash` is always `""`). |
| `headers` | Headers of the upgrade request. |
| `user` | `req.user` at upgrade time, when middleware set one. |
| `custom` | The `onUpgrade` hook's `custom`, else `webSocketUpgradeData.custom`, else `undefined`. |
| `route`, `params` | The matched upgrade route pattern and its params. |
| `port` | The real port of the server that accepted the upgrade. |

See
[`gateway-basics.ts`](https://github.com/bunnery/bunnery/blob/develop/examples/nest/04-websockets/gateway-basics.ts).

`@Encrypted()` on the class [encrypts its connections](#encrypted-gateways).

#### Gateways missing on Nest 11.2.10 and later (a Bun bug)

On Nest 11.2.10 and later under **Bun before 1.5.0**, an app can **randomly
start without its WebSocket gateways**: an upgrade to a gateway's path
answers 404, and no gateway handler runs. Measured on Bun 1.4: 7 of 15
starts on Nest 11.2.12, none on 12.4.2. Bun 1.5.0 fixed it, so on 1.5.0 and
later nothing here is needed.

The cause is a Bun bug,
[oven-sh/bun#49614](https://github.com/oven-sh/bun/issues/49614): CommonJS
packages imported from an ES module can be evaluated out of order when they
share a dependency. Nest 11.2.10 added a require cycle through
`@nestjs/websockets/socket-module` and `@nestjs/core`, so an app that
**statically** imports `@nestjs/microservices` or
`@nestjs/websockets/socket-module` beside `@nestjs/core` can enter it from
the wrong end, and Nest then has no WebSocket module. @bunnery/nest cannot see
Nest's private `SocketModule`, so it cannot detect this.

The workaround, on Bun before 1.5.0: load those two modules with
`import()` after your static imports (measured: 0 of 20 starts failed).

```ts
import { NestFactory } from "@nestjs/core";
import { BunHttpAdapter } from "@bunnery/nest";
// not: import { MicroserviceOptions } from "@nestjs/microservices";
await import("@nestjs/microservices");
```

`docs/bun-bugs/cjs-imports-evaluated-out-of-order.md` has the minimal
reproduction; once your app runs on Bun 1.5.0 or later, the workaround can
go.

### Namespaces and paths

A gateway's `path` and `namespace` are **URL paths**. It serves connections
whose URL path is `path` followed by `namespace`:

| `@WebSocketGateway(...)` | Serves |
|---|---|
| `{}` | `/` |
| `{ path: "/ws" }` | `/ws` |
| `{ namespace: "/chat" }` | `/chat` |
| `{ path: "/ws", namespace: "chat" }` | `/ws/chat` |
| `{ namespace: "*" }` or a path ending in `/*` | every path below |

- A connection to a path no gateway serves has its upgrade refused with a
  `404`.
- Each gateway hears only its own connections. The `namespace` field inside a
  packet is echoed back but does not route; a packet whose `namespace` is not
  a non-empty string is answered in `"/"`.
- A frame whose JSON is not an object (`null`, an array, a number, a string)
  is not a packet: it reaches a catch-all handler as a message with no packet,
  and no error packet is sent.
- Gateways with the same `path` and no `namespace` share their connections: each
  of them hears every client of that path.

### Gateway ports

A port is a boundary.

- `@WebSocketGateway(port)` binds a dedicated server on that port. The gateway
  handles only clients that server accepted (`client.data.port === port`).
- A gateway on port `0`, or with no port, handles only clients of the server
  it rides on, the HTTP adapter's.
- Two gateways on the same path but different ports never see each other's
  clients. A mismatched client runs none of a gateway's connection, message or
  disconnect hooks.

See
[`adapter-options.ts`](https://github.com/bunnery/bunnery/blob/develop/examples/nest/04-websockets/adapter-options.ts).

### Wire format

Every frame is JSON text; a binary frame holding the same JSON also works.

| `type` | Name | Client sends | Adapter does |
|---|---|---|---|
| `0` | `CONNECT` | `{ type, namespace }` | calls `@SubscribeMessage("connect")` |
| `1` | `DISCONNECT` | `{ type, namespace }` | calls `@SubscribeMessage("disconnect")`; the socket stays open |
| `2` | `EVENT` | `{ type, namespace, data: [event, ...args], id? }` | calls `@SubscribeMessage(event)`; an `id` enables acknowledgements |
| `3` | `ACK` | `{ type, namespace, id, data }` | echoes the packet back unchanged |
| `4` | `ERROR` | `{ type, namespace, data: message }` | calls `@SubscribeMessage("error")` with the message |
| `5` | `BINARY_EVENT` | `{ type, namespace, data: [event, ...args], binary?, id? }` | decodes the base64 arguments into `Buffer`s, then as `EVENT` |
| `6` | `BINARY_ACK` | `{ type, namespace, id, data, binary? }` | echoes the packet back unchanged |

- **Payload mapping** follows socket.io's adapter. `@MessageBody()` is the one
  argument, an array when there are several, and `undefined` when there are
  none.
- **The `binary` marker** lists the positions of base64 arguments after the
  event name (`0` is the first argument). The adapter always sends it. A
  packet received without it is read as carrying only binary arguments, so
  every string argument is decoded.
- **Unparseable frames.** A frame that cannot be parsed calls
  `@SubscribeMessage("error")` with the error and is answered with an `ERROR`
  packet.
- **Unroutable frames.** An unparseable frame, an unknown `type`, or an `EVENT`
  whose `data` is not an array goes, as raw data, to handlers subscribed to
  `"events"`.
- **Handler errors.** An error the adapter catches from a handler's result
  stream is sent as an `ERROR` packet. (Under Nest that is an exception
  filter that threw; `@nestjs/platform-ws` logs it instead, see
  [Known differences](#known-differences-from-nestjsplatform-express).)

`MessageEventTypes` and the packet types (`MessagePacket<T>`,
`MessageEventType`, `MessageBinaryEventType`, …) are exported for typed
clients.

See
[`message-formats.ts`](https://github.com/bunnery/bunnery/blob/develop/examples/nest/04-websockets/message-formats.ts).

### Replies: `WsResponse`, Promises and Observables

What a handler returns:

- **A `WsResponse` (`{ event, data }`, with a truthy `event`)** is sent to the
  caller as `EVENT` `[event, data]`. It is sent as `BINARY_EVENT` (base64) when
  `data` is a `Buffer`, typed array, `DataView` or `ArrayBuffer`.
- **A `Promise` or `Observable`** has every emission handled the same way, in
  order.
- **`undefined` or `null`** sends nothing.
- **Any other value** is not a reply. It becomes the acknowledgement when the
  packet carried an `id` and the handler does not take `@Ack()`, as described
  next. Otherwise it is ignored.

### Acknowledgements

Acknowledgements follow `@nestjs/platform-socket.io`:

- **With `@Ack()`**, when the packet carried an `id`, the handler receives a
  `WsAckFunction`. Calling it sends `ACK` (or `BINARY_ACK` when any argument is
  binary) with the same `id` and the arguments as `data`. The handler owns the
  ack (`isAckHandledManually`): its return value is never sent as one, and
  never calling it sends none.
- **Without `@Ack()`**, a non-nullish, non-`WsResponse` return (each emission
  of a Promise or Observable) is sent automatically as `ACK [value]`.
- Either way, **at most one ack is sent per packet**. A second call, or an
  automatic ack after a manual one, is ignored.
- The ack type follows the ack's payload, not the type of the event it answers.

### Exceptions

Every client a gateway receives has an `emit`, which NestJS's default
WebSocket exception handler calls. A thrown `WsException("nope")` therefore
reaches the client as
`EVENT ["exception", { status: "error", message: "nope", cause }]`, as with
socket.io, on Nest 11 and 12. (Nest 12's handler would send platform-ws's
`{ event, data }` frame to a native socket; the adapter routes it through the
client's `emit` instead, for its own clients only.) An exception filter can
replace that.

A reply that cannot be serialised (a cycle, a `BigInt`, a payload nested too
deep for `JSON.stringify`) is logged through Nest's `Logger` and not sent, as
on `@nestjs/platform-ws`; the connection stays open. An exception whose
`cause` cannot be serialised (it echoes the client's message) is sent again
without it on Nest 11.2.8 and later and 12.2 and later, as on platform-ws.

### Validated gateways: `@ValidateMessage`, `@Emits`, `TypedSocket`

One declaration gives a gateway checked payloads, checked acks and checked,
typed emits, on @bunnery/common's contract core:

```ts
import { Emits, TypedSocket, ValidateMessage, ValidationExceptionFilter } from "@bunnery/nest";
import { z } from "zod";

const Say = z.object({ text: z.string().min(1), at: z.coerce.date() });
const chatEmits = { said: z.object({ from: z.string(), text: z.string() }), typing: null } as const;

@WebSocketGateway()
@UseFilters(ValidationExceptionFilter)
@Emits(chatEmits)                                  // server → client, declared
class ChatGateway {
  @SubscribeMessage("say")
  @ValidateMessage(Say, { ack: SayAck })           // client → server, and its ack
  say(
    @MessageBody() msg: z.infer<typeof Say>,       // the parsed payload (a Date, not a string)
    @ConnectedSocket() socket: TypedSocket<typeof chatEmits>,
  ) {
    socket.emit("said", { from: "ada", text: msg.text }); // typed, and checked before the write
    return { saved: true, at: msg.at.toISOString() };     // checked against SayAck
  }
}
```

- **`@ValidateMessage(schema, { ack? })`** stacks an interceptor on the
  `@SubscribeMessage` handler. A payload failing `schema` throws a
  `StandardValidationException` (400, value-free issues), which
  `ValidationExceptionFilter` emits as an `exception` event `{ status, code:
  "VALIDATION", issues }` — the same frame shape @bunnery/common's channels answer
  with. The parsed value is written back, so `@MessageBody()` sees the
  schema's output. With `ack` declared, each non-nullish value the handler
  returns (a Promise's or Observable's included) is checked against it — a
  `{ event, data }` (`WsResponse`) is an event, not an ack, and passes
  through — and the handler's return type is constrained to the ack's wire
  input at compile time. Synchronous when the vendor is. **Do not combine it
  with a payload pipe** on the same handler (`@MessageBody(new
  StandardSchemaPipe(S))`, or Nest 12's `@MessageBody({ schema })`): the
  interceptor checks first and writes the parsed value back, so the pipe
  would run the schema a second time on the output — the pipe is the
  alternative, not a complement.
- **`@Emits(map)`** declares the server → client events (`{ event: schema }`,
  a `null` entry carrying no payload — a payload on one throws). Each
  client's `emit` checks a declared event's payload under `"error"` before
  the write: a synchronous vendor's mismatch throws to the caller and nothing
  is sent (an asynchronous vendor's is logged instead, the caller having
  returned; its writes keep their order). While that client's asynchronous
  write is still pending, a synchronous mismatch is logged and skipped too,
  since it waits its turn in the queue. An undeclared event passes
  unchecked. The map is recorded as metadata (`"bun:validate:emits"`) for
  documents, and composes with the gateway's own `handleConnection`.
- **`TypedSocket<typeof map>`** types `@ConnectedSocket()` from the same
  `as const` map: `emit` rejects an undeclared event or a wrongly typed
  payload at compile time. (Deriving the map from the class —
  `TypedSocket<typeof ChatGateway>` — is not expressible in TypeScript: a
  class decorator's argument is invisible to the type system.)
- **A typed browser client**: @bunnery/client's `channel()` with `codec:
  "bun-nest"` speaks the adapter's packets, and its `request()` resolves with
  the handler's ack, typed by the `ack` schema. Its types come from the
  `gatewayAsyncApi(app)` document (`bun-client generate`), or, in a
  monorepo, from the same maps: put `Say`, `SayAck` and `chatEmits` in a
  shared, browser-safe module that both the gateway and a `channelContract()`
  for the client import (@bunnery/client's README, "@bunnery/nest gateways").

Example:
[`validated-gateway.ts`](https://github.com/bunnery/bunnery/blob/develop/examples/nest/04-websockets/validated-gateway.ts).

### Flow control

As `@nestjs/platform-ws` 12.2.0 (nestjs/nest 0bd0810ed, db4e586c5), on every
Nest version, per connection:

- **At most `maxConcurrentMessages` messages are handled at once** (default
  `1000`, per gateway the client is bound to). Later ones wait, in order, for
  a slot. A message holds its slot until every result of its handlers has
  completed or errored, so a handler returning an Observable that never
  completes holds one for as long as the client stays. `Infinity` lifts the
  limit.
- **Reading from a client pauses** while its messages wait for a slot or
  while more than 1 MB is queued for it, and resumes once it has caught up.
  So a client that sends faster than it reads its replies is read more
  slowly as well. Pausing stops the next read only: the messages of a read
  already made are still handled, up to the bound, as on platform-ws. (This needs `ServerWebSocket.pause()`/`resume()`, in the
  Bun 1.4.4 runtime and later.)
- **Where Bun cannot pause reading** (1.4.2 and 1.4.3, which lack
  `pause()`/`resume()`), the messages waiting for a slot are capped instead:
  a client whose waiting messages come to more than `maxSendBufferSize` bytes
  (each counted as its size plus 128 bytes) is disconnected the same way as
  below. `0` lifts this cap too. Where Bun can pause, the waiting messages
  are only those of a read already made, and are not capped.
- **A client with more than `maxSendBufferSize` bytes queued for it is
  disconnected** (`terminate()`, with a warning; default 128 MB, `0` lifts
  it). What can still queue up while a client is paused is what is already on
  its way: an Observable's values, what exception filters send. The adapter
  raises Bun's own `backpressureLimit` (16 MB by default, past which Bun drops
  what is sent) to `maxSendBufferSize`, so replies are queued up to the cap,
  never dropped. A `wsOptions.backpressureLimit` you set wins; a reply Bun
  then drops disconnects the client the same way, so none is lost silently.
- When a client disconnects, its waiting messages are dropped and the results
  still running (an Observable) are unsubscribed from. What it sent after the
  server began closing it is not handled.

```ts
export const adapter = new BunHttpAdapter(0, {
  websocket: { maxConcurrentMessages: 100, maxSendBufferSize: 16 * 1024 * 1024 },
});
// or: new BunWebSocketAdapter({ httpAdapter, maxConcurrentMessages: 100 })
```

### The `websocket` option

`BunHttpAdapter`'s `websocket` option is merged field by field over defaults
that bind the built-in adapter to the HTTP adapter:
`{ httpAdapter: this, newInstance: false, router: httpAdapter.instance, getServer: () => httpAdapter.getBunServer() }`.

| Field | Description |
|---|---|
| `wsOptions` | Bun `WebSocketHandler` settings: `idleTimeout` (default `30` seconds), `maxPayloadLength` (default 1 MB), `perMessageDeflate` (default on), `backpressureLimit` (default `maxSendBufferSize`), `closeOnBackpressureLimit`, `sendPings`, `publishToSelf`. The lifecycle callbacks are supplied by the adapter. |
| `maxConcurrentMessages` | Messages of one client handled at once, per gateway; later ones wait (reading pauses meanwhile, or on Bun 1.4.2 and 1.4.3 the waiting messages are capped at `maxSendBufferSize` bytes). Default `1000`; `Infinity` lifts it. See [Flow control](#flow-control). |
| `maxSendBufferSize` | Bytes queued for a client before it is disconnected; on a Bun that cannot pause reading, also the cap on its messages waiting for a slot. Default 128 MB; `0` lifts it. See [Flow control](#flow-control). |
| `onUpgrade` | `(req, res) => WebSocketUpgradeResult \| void`, may be async, run on every gateway upgrade. Its `custom` becomes `client.data.custom`, its `headers` go out on the `101`, and its `data` replaces `client.data` (`route`, `params` and `port` filled in from the match where left out). The adapter's first generic types `custom`: `new BunHttpAdapter<Session>()`. |
| `customDataToWsClientFn` | **Deprecated.** `(req, res) => Custom \| Promise<Custom>`, treated as `onUpgrade` returning `{ custom }`. Beside `onUpgrade` it is ignored, with one warning. |
| `router` | The `BunRouter` upgrade routes are registered on. Defaults to the HTTP adapter's. |
| `getServer` | The server to ride on. Defaults to the HTTP adapter's. |
| `httpAdapter` | Take the router and server from another HTTP adapter. |
| `newInstance: true` with `listen: { port, host? }` | Bind a dedicated server at construction instead of riding the HTTP server (`listen.port` is required; `0` picks a free one). `serverOptions`, `bunRequestOpts`, `request` and `response` apply to that server. |

`{ httpAdapter, localOptions }` is accepted as well.

```ts
import type { BunRequest } from "@bunnery/nest";

interface Session {
  room: string;
}

export const httpAdapter = new BunHttpAdapter<Session>(0, {
  websocket: {
    wsOptions: { idleTimeout: 120, maxPayloadLength: 64 * 1024 },
    onUpgrade: (req: BunRequest) => ({
      custom: { room: new URLSearchParams(req.search).get("room") ?? "lobby" },
      headers: { "Sec-WebSocket-Protocol": "chat.v1" },
    }),
  },
});
```

The same `onUpgrade` option is accepted by `new BunWebSocketAdapter(...)`, in
`localOptions` or in the normal shape.

#### Headers and data on the 101

Every upgrade layers three sources, each overriding the one before:

1. **Router-wide**, on the HTTP adapter: `webSocketUpgradeHeaders` and
   `webSocketUpgradeData` (getters and setters), or the chainable
   `setWebSocketUpgradeHeaders()` / `setWebSocketUpgradeData()`. They delegate
   to the app's router, `httpAdapter.instance`.
2. **Per request**, on the response: `res.webSocketUpgradeHeaders` and
   `res.webSocketUpgradeData`, set by middleware that runs before the upgrade.
3. **The upgrade itself**: the `onUpgrade` result for a gateway, or
   `res.upgradeToWebsocket(data, { headers })` from an ordinary route.

```ts
httpAdapter.setWebSocketUpgradeHeaders({ "X-Trace": "on" });
app.use((req: BunRequest, res: BunResponse, next: () => void) => {
  res.webSocketUpgradeData = { custom: { room: "vip" } };
  next();
});
```

Headers merge by name, a later layer replacing every value of a name it gives.
Data merges shallowly, later winning per key, with `onUpgrade`'s `custom` on
top; a gateway's `route`, `params` and `port` always come from its match. Each
connection gets its own copy of the router's and the response's data (plain
objects and arrays, at any depth), so a gateway writing to
`client.data.custom` changes that connection's alone; a class instance, a
`Map` or a function in it is shared as given. Data
passed outright — `res.upgradeToWebsocket(data)` or `onUpgrade`'s `data` — is
used as is, with no router or response data merged in; headers are inherited
all the same, and an explicit header wins per name (`inherit: false` sends only
the call's own). With nothing set, the `101` is exactly Bun's default. The full
rules are in @bunnery/common's
[Headers on the 101](https://github.com/bunnery/bunnery/blob/develop/packages/common/README.md#headers-on-the-101).

### Authentication on upgrade

Upgrades go through the application's router, so middleware runs before the
upgrade route and can refuse it. `req.user`, when set, becomes
`client.data.user`.

```ts
import type { RouterMiddlewareHandler } from "@bunnery/common";

declare function findUserByToken(token: string | null): { id: string } | undefined;

const authenticateUpgrade: RouterMiddlewareHandler = (req, res, next) => {
  if (req.headersObj.get("upgrade")?.toLowerCase() !== "websocket") {
    return next();
  }

  const user = findUserByToken(new URLSearchParams(req.search).get("token"));
  if (!user) {
    return res.status(401).send("unknown token");
  }

  Object.assign(req, { user });
  return next();
};

app.use(authenticateUpgrade);
app.useWebSocketAdapter(httpAdapter.webSocketAdapter);
await app.listen(3000);
```

See
[`adapter-options.ts`](https://github.com/bunnery/bunnery/blob/develop/examples/nest/04-websockets/adapter-options.ts).

### Standalone and custom adapters

`new BunWebSocketAdapter(options)` accepts three shapes. A shape that names no
server throws.

| Shape | Server |
|---|---|
| `{ httpAdapter, localOptions? }` | rides the HTTP adapter's server, using its router |
| `{ newInstance: false, getServer, router?, httpAdapter? }` | rides the server `getServer()` returns |
| `{ newInstance: true, listen: { port, host? }, router? \| httpAdapter? }` | binds its own `Bun.serve` at construction; without a `router` it uses `httpAdapter.instance`, or a private router |

It can be driven without NestJS as well. Each method is the one NestJS calls:

- `create(port, options)` registers the upgrade route and returns the server.
- `bindClientConnect(server, cb)` runs a callback per matching connection.
- `bindMessageHandlers(client, handlers, transform?)` routes one client's packets.
- `bindClientDisconnect(client, cb)` runs `cb(code, reason)` once when that
  client goes (see below).
- `close(server)` closes it, and `dispose()` is the shutdown hook.

`bindClientDisconnect` callbacks receive `(code, reason)`: the close code and
reason, the arguments `@nestjs/platform-ws` passes on from `ws`'s `close`
event. Direct callers used to get `(client, code, reason)`; they hold the
client already. Like platform-ws, Nest 12 hands the first of them, the
numeric close code, to the gateway as `handleDisconnect(client, reason)`'s
second argument, although Nest types that argument `string`. Nest 11 calls
`handleDisconnect(client)` alone.

For a **custom adapter**, subclass `BunNestWebsocketAdapter` (or
`BunWebSocketAdapter`) and override those methods. Keep the router's active
adapter and the one Nest drives the same instance:

```ts
import { BunNestWebsocketAdapter } from "@bunnery/nest";

class AuditedAdapter extends BunNestWebsocketAdapter {
  override bindMessageHandlers(...args: Parameters<BunNestWebsocketAdapter["bindMessageHandlers"]>) {
    // log, time or authorise every message here
    super.bindMessageHandlers(...args);
  }
}

httpAdapter.webSocketAdapter = new AuditedAdapter({ httpAdapter }); // active on the router
app.useWebSocketAdapter(httpAdapter.webSocketAdapter); // the same instance
await app.listen(3000);
```

The HTTP server delegates every WebSocket event to whichever adapter is active
on its router at call time. Install the adapter before `app.listen()`; NestJS
ignores one installed later.

See
[`custom-adapter.ts`](https://github.com/bunnery/bunnery/blob/develop/examples/nest/04-websockets/custom-adapter.ts)
and
[`websocket-adapter-options.ts`](https://github.com/bunnery/bunnery/blob/develop/examples/nest/10-options/websocket-adapter-options.ts).

### Closing

`close(server)` mirrors `@nestjs/platform-ws`:

- Gateways bound to that server stop receiving connections, and their routes
  are unregistered: an upgrade request to a gateway's path is no longer
  upgraded (it goes on to whatever else matches, or a `404`). A path a
  gateway on another open server still uses stays, and so does any other
  handler on the same path.
- `dispose()`, which `app.close()` calls after `close()`, unregisters every
  gateway route left, as `@nestjs/platform-ws` 12 removes its `upgrade`
  listener. So a server that outlives the application (one the adapter does
  not own, or the HTTP adapter listening again) never upgrades to a gateway
  that is gone. A new application on the same server registers its gateways
  again.
- A server the adapter owns (a gateway port's, or its own under
  `newInstance: true`) is stopped, force-closing its connections.
- The HTTP adapter's shared server is **not** stopped; that is `app.close()`'s
  job. Instead the adapter closes the WebSocket connections it holds, with
  code `1001`.

## Validation

BunValidate's Nest pipes and filter: any [Standard Schema](https://standardschema.dev)
(zod, valibot, arktype, yup, or a function wrapped with @bunnery/common's
`toStandardSchema`), the same runner and issue shape as @bunnery/common's
`validate()`, on Nest 11 and 12 alike. They are platform-neutral: the filter
answers through the application's adapter, and the same app answers the same
on @bunnery/nest and `@nestjs/platform-express`.

| You want | Use | Works on |
|---|---|---|
| One parameter, one schema | `new StandardSchemaPipe(schema)` | Nest 11 and 12 |
| Parameters typed from a schema, one global pipe | `class Dto extends SchemaDto(schema) {}` + `StandardValidationPipe` | Nest 11 and 12 |
| A route's whole request — body, query, params, headers, cookies | `@Validate({ … })` + `@Validated(part)` | Nest 11 and 12 |
| A route's responses, per status (body, headers, media type) | `@Validate({ responses })` + `reply()` | Nest 11 and 12 |
| `{ error, issues }` answers | `ValidationExceptionFilter` (opt-in) | Nest 11 and 12 |
| Both registered globally | `StandardValidationModule` | Nest 11 and 12 |
| Nest's own per-parameter schema | `@Body({ schema })` + Nest's `StandardSchemaValidationPipe` | Nest 12 only |

On Nest 12, its own `StandardSchemaValidationPipe` and `@Body({ schema })`
already validate a per-parameter schema; ours is the path on Nest 11, and the
`SchemaDto` path on both. The two are independent: ours never reads
`metadata.schema`, and Nest's never reads a `SchemaDto`.

Every row of this table runs, with each answer asserted, in
[`07-validation/standard-validation.ts`](https://github.com/bunnery/bunnery/blob/develop/examples/nest/07-validation/standard-validation.ts):
all of them on Nest 12, and all but the last on Nest 11. `@Validate` runs in
[`07-validation/validate-decorator.ts`](https://github.com/bunnery/bunnery/blob/develop/examples/nest/07-validation/validate-decorator.ts).

### `@Validate`

```ts
import { Validate, Validated, ValidBody, ValidQuery } from "@bunnery/nest";

@Controller("users")
@Validate({ headers: ApiHeaders })                     // class level: every route
class UsersController {
  @Validate({ params: IdParams, query: Page, cookies: Session, body: CreateUser })
  @Post(":id")
  create(
    @ValidBody() body: CreateUserDto,                  // or Infer<typeof CreateUser>
    @ValidQuery() query: { page: number },             // coerced
    @Validated("params") params: { id: number },
  ) {}
}
```

`@Validate(schemas)` checks a route's request parts — `params`, `query`,
`headers`, `cookies`, `signedCookies`, `body` — with Standard Schemas, in an
interceptor, before the handler and before Nest's pipes:

- Every parsed part is **written back in place** (`req.query`, `req.body`, …)
  and recorded on the request's **`valid`** view, which `@Validated(part)`
  and its aliases (`@ValidBody()`, `@ValidQuery()`, `@ValidParams()`,
  `@ValidHeaders()`, `@ValidCookies()`, `@ValidSignedCookies()`) read: a
  coerced value arrives coerced. `@Validated(part)` is `undefined` where
  nothing validated the part.
- **Headers are never written back** — `req.headers` stays raw, so `accepts`,
  `type-is` and the body parsers keep working; their typed view is
  `req.valid.headers` (and `@ValidHeaders()`).
- A failure throws a `StandardValidationException` (400) carrying every
  part's issues, value-free: with `ValidationExceptionFilter` the answer is
  `{ error: "Validation failed", issues }`; without it, Nest's own 400 body.
- Method and class level merge **per part**: a part both declare is the
  method's; the class's other parts still apply.
- Every schema is recorded on the route's contract (`getContract` on the
  handler, or on the class for a class-level `@Validate`), so documentation
  tooling reads them.

**Composing with Nest 12** (`@Body({ schema })`, and `@Query` / `@Param`
alike): `@Validate` skips a part only when a **whole-part** parameter
decorator for it carries a schema **and** Nest's own
`StandardSchemaValidationPipe` applies to that parameter (from the
parameter's, the method's or the class's `@UsePipes`, or the global pipes) —
one parse per part, by whichever runs. A keyed decorator
(`@Body("field", { schema })`) covers one property, never the part; headers
and cookies can never be skipped (Nest runs no pipes on them); on Nest 11
`@Validate` checks everything itself. The check is read from the installed
Nest's capabilities, never a version. Skipped or not, every schema still
reaches the route's contract.

`@Validate` works on any adapter: the request is read and written through
plain properties (Express 5's getter-only `req.query` is defined over). It
checks HTTP requests only; gateway messages are the gateway pipes' ground.

#### Responses

```ts
const responses = {
  201: { headers: z.object({ location: z.string() }), content: { "application/json": User } },
  409: Problem,                       // shorthand: { content: { "application/json": Problem } }
  204: null,                          // no body
} as const;

@Validate({ responses, responseValidation: "error" })
@Post()
create() {
  return reply<typeof responses>(201, user);   // status and body typed from the table
}
```

`reply<typeof responses>(status, body, options?)` takes the body the status
declares: a `409` with the `201`'s body, or a status the table does not
declare, is a type error. The reply's own type keeps every declared status
(TypeScript infers no type argument once one is written); name the status as
the second type argument to narrow it, `reply<typeof responses, 201>(201, user)`.

`responses` is the same `ResponseSchemas` table as @bunnery/common's `validate()`
— per status, `headers`, `cookies` and a `content` map from media type to
body schema (`null` for no body; `chunks()`, `sse()` and `opaque()` for the
other body kinds, and `variants()` for several whole responses of one
status) — and is checked with the same engine (`createResponseChecker` in
@bunnery/common). `responseValidation` is `"off"` (the default, which only
applies a named variant's adjust), `"warn"` or `"error"`. With
`responseOutput: "parsed"`, a passing buffered JSON body is sent as
the schema's **output** (unknown keys the vendor strips, defaults and
transforms applied) — except on a plain `@Res()` route, whose response the
before-write hook can only pass or refuse, so it is checked as sent.

- A returned body is checked in the interceptor against the final status
  (Nest's own: POST's 201, `@HttpCode`) and the `@Header()` headers, with
  the status, headers, media type and body all checked. A thrown
  non-2xx (`HttpException`) is checked against its declared status.
- `reply(status, body, { headers, variant })` answers per status: the status
  and body are typed from the route's table (the body is the schema's wire
  input), the status and headers are applied, and the body is checked — a
  named variant's literals are filled and its undeclared body fields
  stripped, as `res.variant()` does on @bunnery/common.
- What the interceptor cannot see goes through @bunnery/nest's **before-write
  hook**: a plain `@Res()` route, a `StreamableFile`, a redirect (status and
  `location` checked, the generated body exempt). On another platform those
  are checked only as far as the interceptor reaches.
- `@Sse()` events are checked one by one, in order, against their `sse()`
  event map: a bad first event is a 500 before anything is written; a later
  one is refused and reaches the client as Nest's `event: error` (the
  message is value-free either way).
- A refusal throws a `ResponseValidationError` (500, with `issues`), which
  `ValidationExceptionFilter` answers with
  `{ error: "Response validation failed", issues }`; without the filter the
  answer is Nest's generic 500.
- `ResponseValidationInterceptor` checks every route declaring `responses`
  with its own policy (default `"error"`):
  `app.useGlobalInterceptors(new ResponseValidationInterceptor())` — one
  line turns checks on in development.
- A hand-written stream through `@Res()` is never buffered (a whole-body
  schema is skipped with one warning); a `chunks()`/`sse()` declaration on
  one cannot be checked per chunk. A variant's adjust cannot be applied
  through the hook, so on a plain `@Res()` route set the variant's fields on
  the response itself.

### `StandardSchemaPipe`

```ts
import type { StandardSchemaV1 } from "@bunnery/common";
import { StandardSchemaPipe } from "@bunnery/nest";
import { z } from "zod";

const CreateUser = z.object({ name: z.string().min(1), age: z.coerce.number().int() });

@Controller("users")
class UsersController {
  @Post()
  create(@Body(new StandardSchemaPipe(CreateUser)) body: StandardSchemaV1.InferOutput<typeof CreateUser>) {}

  @Get(":id")
  find(@Param("id", new StandardSchemaPipe(z.coerce.number().int())) id: number) {}
}

@WebSocketGateway()
class ChatGateway {
  @SubscribeMessage("chat")
  chat(@MessageBody(new StandardSchemaPipe(Chat)) msg: StandardSchemaV1.InferOutput<typeof Chat>) {}
}
```

- The handler receives the schema's **output** (coerced, transformed).
- A failure throws a `StandardValidationException`, a `BadRequestException`
  carrying the issues as `issues`: without the filter Nest answers 400 with
  its own body, `{ statusCode: 400, message: ["age: Invalid input…"], error:
  "Bad Request" }`, the shape of Nest's own validation pipes. An app's own
  filter can `@Catch(StandardValidationException)` and read `issues`.
- Each issue is `{ target, message, path }`: `target` is `"body"` (a
  gateway's `@MessageBody()` too), `"query"`, `"params"` or `"custom"` (a
  custom decorator, `@RawBody()`, Nest 12's `@Cookies()`); `path` is prefixed
  with the parameter's key (`@Query("page", pipe)` reports `page`), so it
  reads as `validate()`'s would.
- It is synchronous when the vendor is (zod, valibot, arktype) and answers
  with a Promise only for an async one (yup).
- A pipe cannot type its parameter, so annotate it
  (`StandardSchemaV1.InferOutput<typeof S>`), or use a `SchemaDto`.
- **Nest runs no pipe on `@Headers()`**, `@Req()` or `@Res()` (both majors).
  For headers, a custom decorator is pipeable:

  ```ts
  const ReqHeaders = createParamDecorator((_: unknown, ctx: ExecutionContext) => ctx.switchToHttp().getRequest().headers);
  version(@ReqHeaders(new StandardSchemaPipe(ApiHeaders)) headers: ApiHeaders) {}
  ```

- Anything Nest runs through its pipes takes it, a handler built with Nest's
  `ExternalContextCreator` included (the way a jobs or microservice
  integration runs handlers).

### `SchemaDto` and `StandardValidationPipe`

```ts
import { SchemaDto, StandardValidationPipe } from "@bunnery/nest";

class CreateUserDto extends SchemaDto(CreateUser) {}

@Post()
create(@Body() body: CreateUserDto) {
  body.age; // number: the schema's output, nothing restated
}

app.useGlobalPipes(new StandardValidationPipe());
```

`SchemaDto(schema)` is a class whose instance type is the schema's output,
carrying the schema as `schema`. The global `StandardValidationPipe` validates
every parameter whose declared type is such a class and passes the rest
through, the way Nest's `ValidationPipe` finds class-validator DTOs; so both
can be global, each taking its own DTOs.

- It finds the class through Nest's `design:paramtypes`: the app compiles
  with `emitDecoratorMetadata` (Bun reads it from the **working directory's**
  `tsconfig.json`, oven-sh/bun#28605: start the app from the directory whose
  config enables it).
- The handler receives the schema's output, a plain value, not an instance of
  the class.
- Like `ValidationPipe`, it skips a custom decorator's parameter; give that
  one a `StandardSchemaPipe`.
- A schema whose output is a union cannot be a class's instance type
  (TypeScript's TS2509 at `extends`): use `StandardSchemaPipe` and
  `StandardSchemaV1.InferOutput<typeof S>` there.
- In a gateway, **Nest 12** applies global pipes too, so a
  `@MessageBody() msg: ChatDto` is checked; **Nest 11** applies no global pipe
  to gateways (`useGlobalPipes` and `APP_PIPE` alike). A plain
  `@UsePipes(StandardValidationPipe)` is therefore right on Nest 11 only: on
  Nest 12 it runs the schema a second time, on the first run's output, so a transforming schema (`z.string().transform((s) => new
  Date(s))`) refuses every valid message. Give the gateway
  `StandardValidationModule.gatewayPipes()` instead, which is exactly what
  the installed Nest needs: no pipe on Nest 12, and on Nest 11 the pipe's
  class, which Nest builds with the module's `forRoot()` options:

  ```ts
  @WebSocketGateway()
  @UsePipes(...StandardValidationModule.gatewayPipes())
  @UseFilters(ValidationExceptionFilter)
  class ChatGateway {
    @SubscribeMessage("chat")
    chat(@MessageBody() msg: ChatDto) {}
  }
  ```

  It decides once, from a capability of `@nestjs/websockets`
  (`SocketModule.getContextCreator`'s parameters), never from a version, and
  it assumes the global pipe is `StandardValidationModule`'s: with
  `app.useGlobalPipes(new StandardValidationPipe(options))` instead, a Nest 11
  gateway's pipe has none of those options. On Nest 12 it relies on a global
  `StandardValidationPipe` being registered (the module, or your own
  `useGlobalPipes`): with neither, it still returns no pipe, and a gateway's
  `SchemaDto` message goes **unchecked**. Without `@nestjs/websockets`
  installed it returns the pipe's class, which is harmless (there is no
  gateway to run it).

### `ValidationExceptionFilter`

```ts
import { HttpAdapterHost } from "@nestjs/core";
import { ValidationExceptionFilter } from "@bunnery/nest";

app.useGlobalFilters(new ValidationExceptionFilter(app.get(HttpAdapterHost)));
// or @UseFilters(ValidationExceptionFilter) on a controller or gateway
```

Opt-in and `@Catch`-scoped to BunValidate's errors; every other error goes on
to the app's other filters and Nest's own (an invalid JSON body is still
Nest's 400). It answers `{ error, issues }` with the error's status:

| Error | Status | `error` |
|---|---|---|
| the pipes' `StandardValidationException` | 400 | `"Validation failed"` |
| `ValidationError` (a `validate()` middleware applied with `consumer.apply()`, `onFailure: "next"`) | its `status` (400, or what `status` set) | `"Validation failed"` |
| `ResponseValidationError` (a `validate()` middleware's `responses` under `responseValidation: "error"`) | 500, and logged once (no value from the response) | `"Response validation failed"` |

Without the filter, the last two are Nest's `500 Internal server error`.
Built with no adapter (`new ValidationExceptionFilter()`) it writes an
Express-style response (`status().json()`), which @bunnery/nest's and Express's
are. In a gateway (`@UseFilters`, since Nest applies no global filter there)
it emits an `exception` event with `{ status, code: "VALIDATION", issues }`
(`status` the error's, as over HTTP; `code` in place of `error`), exactly as
Nest emits a `WsException` built with that object; without it, the pipe's
error is Nest's `Internal server error` frame, as for Nest's `ValidationPipe`.

In a microservice (`rpc`; Nest applies global filters there, so
`StandardValidationModule` reaches a `@MessagePattern` as `@UseFilters` does)
it answers as Nest's `BaseRpcExceptionFilter` answers, with an Observable that
errors, so the client's `send()` fails with:

```ts
{ status: "error", statusCode: 400, code: "VALIDATION", message: "Validation failed", issues: [...] }
```

(`status: "error"` as Nest answers every rpc error; `statusCode` the error's,
a `ValidationError`'s own included; `code` and `issues` as in the gateway's
frame). A `ResponseValidationError`, a server fault, gets Nest's own answer,
`{ status: "error", message: "Internal server error" }`, logged by Nest, the
same as without the filter. `@nestjs/microservices` is an optional peer, loaded
only there. In any other context (a job handler) it rethrows the error.

### `StandardValidationModule`

```ts
@Module({ imports: [StandardValidationModule] })
// or StandardValidationModule.forRoot({ messages: "generic", redactPaths: true })
class AppModule {}
```

Registers `StandardValidationPipe` (`APP_PIPE`) and `ValidationExceptionFilter`
(`APP_FILTER`, with the adapter host injected). Nest applies `APP_FILTER` to
controllers and microservices (`@MessagePattern`), never to gateways, and
`APP_PIPE` to controllers and microservices and, on Nest 12 only, gateways
(`gatewayPipes()` covers the difference, see
[above](#schemadto-and-standardvalidationpipe)). The module is global and
exports `forRoot()`'s options, so a `StandardValidationPipe` Nest builds
from its class anywhere in the app (`@UsePipes(StandardValidationPipe)`) is
given them.

### Issues carry no received value

Every issue comes from @bunnery/common's runner, which never puts what the client
sent into an issue, an error or a log line: a vendor message that quotes it
(yup, valibot, zod's unknown keys) is replaced by a generic one. The pipes
and the module take `validate()`'s two wording options, with the same names
and meaning (the type `StandardValidationPipeOptions`); a wrong value throws
a `TypeError` when the pipe is built:

| Option | Effect |
|---|---|
| `messages: "generic"` | every message becomes `Invalid value` (plus the vendor's issue code) |
| `redactPaths: true` | every `path` is `""` (the parameter's key is not prefixed either) |
| `stripProtoKeys: "minimal"` | only `__proto__` keys, and `constructor` keys holding a `prototype`, are stripped (default `"nest"`) |

Each issue also names the rule that failed, when it is known, for a client
that words issues in its own language: `keyword` (a JSON Schema validation
keyword, `"minLength"`) and `params` (the schema's values, `{ limit: 1 }`,
never the client's). Neither option changes them. @bunnery/common's
[Issues in another language](https://github.com/bunnery/bunnery/tree/develop/packages/common#issues-in-another-language-keyword-and-params)
lists every keyword.

Before the schema runs, the value's prototype-pollution keys are stripped in
place, recursively. By default (`stripProtoKeys: "nest"`) that is Nest 12's
own pipes' rule, own `__proto__` and `prototype` keys and `constructor`
keys, so a legitimate `prototype` or `constructor` field is deleted too: a
body of `{"name":"a","__proto__":{…}}` reaches yup as `{ name: "a" }` (201,
as with Nest's `StandardSchemaValidationPipe`) instead of crashing it.
`"minimal"` (on either pipe, or `forRoot()`) keeps `prototype` fields and a
`constructor` without a `prototype`; yup crashes on a kept `constructor`
key, as it does on `toString` under either rule.

### Differences from Nest 12's `StandardSchemaValidationPipe`

Compared with Nest 12.2.0's own pipe (`@Body({ schema })` and the global
`StandardSchemaValidationPipe`), on the same app:

- **Options.** Ours take only `messages`, `redactPaths` and
  `stripProtoKeys` (Nest strips by its rule, our default, with no option).
  Nest's
  `transform: false` (hand on the original value), `errorHttpStatusCode`
  (Nest's default 400), `exceptionFactory`, `validateCustomDecorators`
  (Nest skips a custom decorator's parameter unless it is set) and
  `validateOptions` (passed to the vendor's `validate`) have no
  counterpart: ours always hand on the schema's output, always throw
  `StandardValidationException` (400), call the vendor with the value alone,
  and `StandardSchemaPipe` validates a custom decorator's parameter (the
  global `StandardValidationPipe` skips it, as Nest's does by default).
- **Keyed parameters.** Ours prefix the issue's path with the parameter's
  key; Nest's do not. For `@Query("page")` and `z.coerce.number().min(1)`,
  `?page=0` answers Nest's `message: ["Too small: expected number to be >=1"]`
  and ours `message: ["page: Too small: expected number to be >=1"]`
  (the filter's issue: `{ target: "query", path: "page", … }`). For the
  whole query (`@Query()` and `z.object({ page })`) both give `page: Too
  small: …`.
- **Messages are scrubbed.** Nest hands on the vendor's message as it is;
  ours withhold one that quotes the received value. A `z.strictObject` given
  an unknown key `PLANTED_x` answers Nest's `Unrecognized key: "PLANTED_x"`
  and ours `Invalid value (unrecognized_keys)`.
- **A sync vendor stays sync.** Nest's `transform` is `async`, so it answers
  with a Promise for every vendor; ours answer zod, valibot and arktype
  synchronously, and with a Promise only for an async vendor (yup).

## OpenAPI with `@nestjs/swagger`

`@nestjs/swagger` works on `BunHttpAdapter` as-is: the same module booted on
this adapter and on `@nestjs/platform-express` scans a **byte-identical**
document and answers its docs routes alike. Tested with Nest 12.4.2 and
`@nestjs/swagger` 12.0.4, Nest 12.0.0, and Nest 11.2.7 with `@nestjs/swagger`
11.4.6. Nothing in this package imports it, so it stays your dependency,
matched to your Nest major:

```bash
bun add @nestjs/swagger    # 12.0.x for Nest 12, 11.4.x for Nest 11
```

```ts
import { ApiProperty, ApiResponse, DocumentBuilder, SwaggerModule } from "@nestjs/swagger";

class CreateUserDto {
  @ApiProperty() name!: string;
  @ApiProperty() age!: number;
}

const app = await NestFactory.create(AppModule, new BunHttpAdapter());
const document = SwaggerModule.createDocument(
  app,
  new DocumentBuilder().setTitle("Users API").setVersion("1.0").build(),
);
SwaggerModule.setup("api", app, document);
await app.listen(0);
```

That serves the document at `/api-json` (and `/api-yaml`), the Swagger UI
page at `/api`, `/api/` and `/api/index.html`, and the UI's assets —
`swagger-ui-bundle.js` included — below `/api`, all beside your routes.
Everything `setup()` needs from the adapter is the express-shaped surface
this adapter already has: `getType()` answers `"express"`, so the express
branch runs (`useStaticAssets(path, { prefix })`, verb registrations,
`getRequestUrl()`); the fastify branch, and `set`/`enable`/`engine`/`render`,
are never touched.

### What the scanner sees, and what it does not

`@nestjs/swagger` reads **Nest metadata only**:

- A route registered directly on the adapter (`adapter.get("/direct", …)`),
  a mounted @bunnery/common router and the jobs API module's mounted routes are
  all **served but never documented**. The docs routes above are registered
  the same way, so they are not in the document either.
- The scanner's document is built from controllers only; an app also
  mounting `BunJobsApiModule` and a `@WebSocketGateway` scans exactly the
  same — the container is Nest's own, untouched by the adapter.
- @bunnery/common's `listRoutes`/`generateOpenApi` look at the other side of the
  same wall: the router's whole table, controllers included, but with no DTO
  metadata (each such route warns it has no declared responses). One sharp
  edge: run `generateOpenApi` over a router that also serves
  `SwaggerModule.setup`'s routes and it throws a `ConfigError` — the docs
  mount's `GET /api`, `GET /api/` and static `GET /api` share the default
  operation id `getApi`. Filter the docs mount out
  (`filter: (route) => !route.path.startsWith("/api")`) or generate from a
  router that does not hold it. A mixed app that needs both documents serves
  both; merging them is your code, not ours.

### `setGlobalPrefix`

With `app.setGlobalPrefix("v1")`, on both adapters:

- the **document's** paths carry the prefix (`/v1/users/{id}`) — the scanner
  applies it;
- the **docs routes** do not: `/api-json` and `/api` stay where they were
  unless you pass `SwaggerModule.setup("api", app, document, {
  useGlobalPrefix: true })`, which moves them to `/v1/api-json` and
  `/v1/api` (the bundle included);
- `listRoutes`/`generateOpenApi` see the prefixed controller paths either
  way (`GET /v1/users/:id`): Nest bakes the prefix into the routes it
  registers.

### `@Render`, beside the docs

Unrelated to swagger but next to it in any app that serves pages: `render`
goes through the [view-engine subsystem](#views-render-and-resrender)
(`setBaseViewsDir`/`setViewEngine`/`engine`). With no engine registered and
no extension on the view, `@Render("index")` answers Nest's 500
(`{"statusCode":500,"message":"Internal server error"}`), as on
`@nestjs/platform-express`.

### Two bundles, two origins

The UI above is `@nestjs/swagger`'s **own bundled** `swagger-ui-dist` copy,
served from `node_modules` through `useStaticAssets`. @bunnery/common's
`docsRouter()` is a different thing: it serves its **own pinned** viewer
assets from a CDN (or, with its `"self-hosted"` viewer, from
`@bunnery/ui`), for a document `generateOpenApi` built. The two never
share a route or an origin; an app can mount both and each renders the
document it was given.

## Typed clients: documents from controllers

@bunnery/common's generators document a Nest app as they document a router app:
`generateOpenApi(adapter.instance)` lists every controller route with its
final path (global prefix included), and a `@Validate` route with its
schemas — the contract is reflect metadata, which Nest copies onto the
handler it registers. The typed client (`@bunnery/client`) is
generated from that document, so a Nest backend and a router backend give a
frontend the same client.

### `@Describe`

The prose a router route gets from `.describe()`: @bunnery/common's `RouteDoc`,
on a controller method or a controller.

```ts
import { Body, Controller, Get, Param, Patch } from "@nestjs/common";
import { Describe, Validate } from "@bunnery/nest";

@Controller("users")
@Describe({ tags: ["users"] })
export class UsersController {
  @Get(":id")
  @Validate({ params: IdParams, responses: { 200: User, 404: Problem } })
  @Describe({
    summary: "Read one user",
    operationId: "getUser",
    errors: ["NOT_FOUND"],               // x-bun-errors: the client's error codes
    cache: { tags: ["user:{id}"] },      // x-bun-cache: what the client files the result under
  })
  one(@Param("id") id: string) { … }

  @Patch(":id")
  @Validate({ params: IdParams, body: UserPatch, responses: { 200: User } })
  @Describe({ cache: { invalidates: ["user:{id}", "users"] } })
  update(@Param("id") id: string, @Body() body: UserPatch) { … }
}
```

- **The same document as a router.** A controller's
  `generateOpenApi(adapter.instance)` document equals a @bunnery/common router
  app's with the same routes, `validate()` and `.describe()`.
- **On a controller**, the doc is merged under each route method the class
  declares: the method's keys win, and `tags` are the controller's followed
  by the method's. `@Describe({ hidden: true })` on a controller hides all
  its routes. A route method inherited from a base controller is left alone
  (its function is the base's): describe it on the base, or override it.
- **Two on one method** merge, the upper one winning per key, as two
  `.describe()` calls do.
- **Documentation only**: it never reaches the handler's types (declare a
  checked response on `@Validate({ responses })`), and nothing checks it at
  run time. With @bunnery/common's `liveInvalidation()` mounted, a route's
  `cache.invalidates` is published on a 2xx, filled from the request's
  params, as on a router.
- It is stored as reflect metadata under `"bun:describe"`, which
  `Reflector` can read too.

### `gatewayAsyncApi`: an AsyncAPI document from gateways

`gatewayAsyncApi(app, options?)` returns `{ document, warnings }`: the
AsyncAPI 3.0 document of the application's `@WebSocketGateway`s on
`BunWebSocketAdapter`, found from their metadata. It is what
`DevTypesModule` serves as `asyncapi`, and what `bun-client generate` types a
gateway client from.

```ts
import { BunHttpAdapter, Emits, gatewayAsyncApi, ValidateMessage } from "@bunnery/nest";
import { docsRouter } from "@bunnery/common/lib/docs";

@WebSocketGateway({ path: "/ws", namespace: "/chat" })
@Emits({ said: Said, typing: null })
class ChatGateway {
  @SubscribeMessage("say")
  @ValidateMessage(Say, { ack: SayAck })
  say(@MessageBody() msg: { text: string }) {
    return { ok: msg.text.length > 0 };
  }
}

const adapter = new BunHttpAdapter();
const app = await NestFactory.create(AppModule, adapter);
app.useWebSocketAdapter(adapter.webSocketAdapter);

const { document, warnings } = gatewayAsyncApi(app, { title: "Chat", version: "1.0.0" });
adapter.use("/docs", docsRouter({ asyncapi: () => gatewayAsyncApi(app).document, viewer: { asyncapi: "asyncapi" } }));
```

- **One channel per gateway**, addressed by its `path` and `namespace` as
  the adapter routes them (`/ws/chat`); its servers are the gateways' ports.
  Each `@SubscribeMessage` is a `receive` operation, the `@Emits` map the
  `send` operations, and a `@ValidateMessage` `ack` the operation's reply.
- **The payload is the whole packet**, since that is what crosses the wire
  (see [Wire format](#wire-format)): an inbound event is
  `{ type: 2, namespace, id?, data: [event, payload] }`, with the
  `@ValidateMessage` schema at `data[1]` (`{}` for a handler without one),
  and an ack is an `ACK` packet (`type: 3`). The `CONNECT`, `DISCONNECT` and
  `ERROR` frames and the `exception` event are on every channel.
- **[An encrypted gateway](#encrypted-gateways)'s channel** has
  `x-bunnery-encryption`, so a generated client asks for an encryptor. It
  describes the messages as they are once they are opened.
- **Options** are @bunnery/common's `generateAsyncApi` options without `servers`
  and `filter`; `title` defaults to `"WebSocket gateways"` and `version` to
  `"0.0.0"`. A wildcard gateway route (`/*`) cannot be an AsyncAPI address
  and is a warning; `strict: "strict"` makes every warning a `ConfigError`,
  as does a duplicate channel id in any mode.
- The document is deterministic: two calls over one app give equal
  documents.

Example:
[`09-asyncapi/gateway-docs.ts`](https://github.com/bunnery/bunnery/blob/develop/examples/nest/09-asyncapi/gateway-docs.ts).

### `DevTypesModule`: the dev type sync

@bunnery/common's `devTypes()` (the endpoint `bun-client watch` follows) as a
Nest module, with the app's own documents:

```ts
import { DevTypesModule } from "@bunnery/nest";

@Module({
  imports: [
    DevTypesModule.forRoot({ enabled: process.env.NODE_ENV !== "production" }),
  ],
  controllers: [UsersController],
})
export class AppModule {}
```

```bash
bun --watch src/main.ts                 # the app, on BunHttpAdapter
bunx bun-client watch --out src/api.gen.ts   # beside it: regenerates on every change
```

- **What it serves**: at `path` (default `/__bun/types`) the documents
  `{ hash, openapi, asyncapi }` with the hash as `ETag` (`304` on
  `If-None-Match`), each alone at `/openapi.json` and `/asyncapi.json`, and
  the change channel at `/ws`. The OpenAPI document is
  `generateOpenApi(adapter.instance)` — every controller route with its
  `@Validate` schemas and `@Describe` prose, and the routes registered on the
  adapter itself; the AsyncAPI document is `gatewayAsyncApi`'s, the app's
  gateways. For the same routes, the OpenAPI document equals a @bunnery/common
  router app's `devTypes()`.
- **Fail closed**, as `devTypes()`: `enabled` must be exactly `true`
  (anything else is an empty module that registers nothing); `forRoot`
  throws a `ConfigError` when enabled under `NODE_ENV=production`; every
  request needs the bearer token (random per process unless `token` is given)
  and a loopback peer (unless `allowRemote`), or gets the app's own 404.
- **Below Nest's pipeline**: it is mounted on the adapter at bootstrap, so no
  guard, interceptor or filter runs for it — an app's global `AuthGuard`
  does not decide whether the dev channel is reachable. A catch-all
  controller route (`@Get("*")`) registered before it answers first.
- **The token file** (`node_modules/.cache/bun-types/<port>.json`, where
  `bun-client watch` finds the server) is written when `app.listen()` binds
  and removed by `app.close()`; `tokenFile` moves it, or `false` writes none.
- Options: `enabled`, `path`, `token`, `allowRemote`, `tokenFile`, and
  `openapi` / `asyncapi` — the generators' options (`title`, `version`, …;
  default `"API"` and `"dev"`), or a function returning the document — and
  `documents`, below.
- **One client per frontend: `documents`.** Named documents beside the
  unnamed one, each filtered from the same app, each at `<path>/<name>` with
  a hash of its own (@bunnery/common's `devTypes()` `documents`). One watcher keeps
  a client per frontend live, and editing a controller regenerates only the
  clients whose document it changes. Each document takes `openapi` and
  `asyncapi` like the module (either omitted is the module's); `filter` sees
  each route as the adapter lists it, global prefix included:

  ```ts
  DevTypesModule.forRoot({
    enabled: process.env.NODE_ENV !== "production",
    documents: {
      customer: { openapi: { filter: (route) => !route.path.startsWith("/api/admin") } },
      backoffice: { openapi: { filter: (route) => route.path.startsWith("/api/admin") || route.path === "/health" } },
    },
  })
  ```

  ```bash
  bunx bun-client watch --document customer --out ui/src/api/customer.gen.ts \
                        --document backoffice --out ui/src/api/backoffice.gen.ts
  ```

### `@Invalidates`: live invalidation

When a mutation succeeds, the tags it invalidates are published to the live
channel, and every client observing a query filed under one of them
refetches it (@bunnery/client's `live()`). Mount @bunnery/common's
`liveInvalidation()` on the adapter first, then mark the routes:

```ts
import { liveInvalidation } from "@bunnery/common/live";
import { BunHttpAdapter, Describe, Invalidates, Validate } from "@bunnery/nest";

const adapter = new BunHttpAdapter();
const app = await NestFactory.create(AppModule, adapter);
app.use(liveInvalidation(adapter.getInstance(), { authorize })); // before app.listen()
await app.listen(3000);

@Controller("users")
export class UsersController {
  @Get(":id")
  @Describe({ cache: { tags: ["user:{id}"] } })        // what the client files the result under
  one(@Param("id") id: string) { … }

  @Patch(":id")
  @Validate({ params: IdParams, body: UserPatch, responses: { 200: User } })
  @Invalidates("user:{id}", "users")                    // published when the handler succeeds
  update(@Param("id") id: string, @Body() body: UserPatch) { … }
}
```

- **The tags**, in `@CacheTags`' vocabulary: templates, each `{name}` filled
  from the request's params (`"user:{id}"` → `"user:42"`; a template naming
  a param the request lacks is skipped), or one function of the
  `ExecutionContext` (`@Invalidates((ctx) => […])`), computed after the
  handler. `@Invalidates()` with none takes the route's `@Describe({ cache:
  { invalidates } })`.
- **Documented**: templates are the route's `cache.invalidates`
  (`x-bun-cache`), so the typed client also invalidates its own queries on
  the call; they win over a `@Describe({ cache: { invalidates } })` on the
  same method in either order. The function form documents nothing.
- **It follows the handler, not the status**: published once, when the
  handler's observable completes without an error, before the response is
  written. A handler that throws publishes nothing, even when an exception
  filter answers `200`; a function that throws is logged and publishes
  nothing.
- **Without `@Invalidates`**, a route's `@Describe({ cache: { invalidates }
  })` is published by `liveInvalidation()` itself on any `2xx`, as on a
  router — the status rule. A route with `@Invalidates` is left to its
  interceptor, so each success publishes once.
- No module is needed: `liveInvalidation()` serves the channel (`/__live`,
  and its SSE fallback) from the adapter, and `publishTags()` from
  `@bunnery/common/live` publishes by hand.
- **Across instances**, give `liveInvalidation()` a bus, so an
  `@Invalidates` in one instance reaches the live subscribers of every one:
  `cacheLiveBus(bus)`, re-exported from `@bunnery/nest/cache` (it
  needs `@bunnery/cache`), turns a @bunnery/cache `redisBus()` or `pgBus()`
  into one. Its `namespace` option (default `DEFAULT_LIVE_NAMESPACE`,
  `"bun-common/live"`) must be the same in every instance. See @bunnery/cache's
  [live invalidation](https://github.com/bunnery/bunnery/blob/develop/packages/cache/README.md#live-invalidation-across-processes).

  ```ts
  import { redisBus } from "@bunnery/cache";
  import { cacheLiveBus } from "@bunnery/nest/cache";

  app.use(liveInvalidation(adapter.getInstance(), { authorize, bus: cacheLiveBus(redisBus({ url: Bun.env.REDIS_URL })) }));
  ```

## Jobs: `BunJobsModule`

[`@bunnery/jobs`](https://github.com/bunnery/bunnery/blob/develop/packages/jobs/README.md)
as a Nest module, on the **`@bunnery/nest/jobs`** entry (@bunnery/jobs is an
optional peer, and the package's root never reaches it). One `BunJobs` context
for the application, and injectable queues:

```ts
import { BunQueue } from "@bunnery/jobs";
import { BunJobsModule, InjectQueue } from "@bunnery/nest/jobs";

@Module({
  imports: [
    BunJobsModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        namespace: "shop",
        driver: { type: "redis", url: config.getOrThrow("REDIS_URL") },
      }),
    }),
    EmailsModule,
  ],
})
export class AppModule {}

@Injectable()
export class SignupService {
  constructor(@InjectQueue("emails") private readonly emails: BunQueue<Email>) {}

  async signedUp(user: User) {
    await this.emails.add("welcome", { to: user.email }, { attempts: 3 });
  }
}

@Module({
  imports: [BunJobsModule.registerQueue({ name: "emails" })],
  providers: [SignupService],
})
export class EmailsModule {}
```

Every method on `BunJobs` and `BunQueue` (the builder, drafts, `addFlow`,
`setLimits`, `pause`, `walk`, …) works on what is injected, with no decorator for
it. A decorator exists where it attaches behaviour to a method or a class.

The sections below are shown working, one file per topic, in
[`examples/nest/15-jobs`](https://github.com/bunnery/bunnery/tree/develop/examples/nest/15-jobs).

### The context: `forRoot` and `forRootAsync`

`forRoot(options)` takes every `BunJobs` option (`namespace`, `driver`,
`defaultJobOptions`, `publishEvents`, `service`, `metrics`, `summon`, …), passed
through untouched, and these of its own:

| Option     | Default | What it does |
|------------|---------|--------------|
| `isGlobal` | `true`  | Registers the module globally, so `registerQueue` in a feature module needs nothing but itself. With `false`, import this same module where the context is injected; a queue reaches it through `registerQueueAsync({ imports: [thatModule], … })`. |
| `jobs`     | none    | An existing `BunJobs` to borrow instead of building one (and then no `BunJobs` option beside it). A typed one, `new BunJobs<AppJobs>(…)`, goes in as it is: its type is `BunJobsModuleContext`, the members the module calls. |
| `name`     | none    | The context's name; see [several contexts](#several-contexts-in-one-application). |
| `token`    | none    | A named class extending `BunJobs<Jobs>`, provided as well, so a typed registry keeps its checks where it is injected. |
| `logger`   | `new Logger("BunJobs")` | @bunnery/jobs' `logger`. The default is Nest's, so its records reach `app.useLogger()`; `false` drops them; anything `resolveLogger` accepts takes them instead. |
| `autoStart` | `true` | Whether workers start at bootstrap. See [starting and draining](#starting-and-draining). |
| `shutdown` | `{ timeout: 30_000 }` | `{ timeout?, force? }`, given to each `worker.close()` on `app.close()`. |
| `registryWorker` | none | What `jobs.start()` is given for `@DefineJob`: the registry worker's options. |
| `enhancers` | `true` | Whether handlers run through the Nest pipeline. A class's own `enhancers` wins. |
| `scheduleQueue` | `"nest-schedule"` | The queue `@Cron` and `@Every` use unless they name one. |
| `pruneSchedules` | `false` | Whether undeclared schedule series are removed at boot rather than warned about. |

`forRootAsync` takes the same options from a factory (`useFactory` with `inject`
and `imports`), a class with a `createBunJobsOptions()` method (`useClass`) or a
provider of one (`useExisting`). `isGlobal`, `name` and `token` stay on the call,
since Nest needs them before any factory runs. None of the three is a
`ConfigError`.

**Typed contexts need no cast.** `jobs` and `token` take a
`BunJobsModuleContext`: the members of `BunJobs` the module calls, none of
which takes the job map's types, so `new BunJobs<AppJobs>(…)` and
`class AppJobsContext extends BunJobs<AppJobs> {}` both fit. The module
registers each `@DefineJob` handler with `jobs.defineByName()`, by the name it
reads from the decorator: a method found at run time is an untyped job, its
data checked by the job's `schema`. (Before 4.4.0 they were typed
`BunJobs<any, any>`.)

The context is injected as the class, `constructor(jobs: BunJobs)`, or with
`@InjectBunJobs(context?)`; `getBunJobsToken(context?)` is its token.

**Who closes what.** A context the module built closes in
`onApplicationShutdown`, after the HTTP server has stopped, and takes its driver
with it. A borrowed one is the application's: the module never closes it. So a
provider's own `onModuleDestroy` can still enqueue a job, and an enqueue after
the close fails loudly with `JobsClosedError`. As with any Nest shutdown hook,
none of this runs on `SIGTERM` unless the app calls `app.enableShutdownHooks()`.

### Queues: `registerQueue` and `@InjectQueue`

```ts
BunJobsModule.registerQueue(
  { name: "emails", options: { defaultJobOptions: { attempts: 5 } } },
  { name: "invoices", context: "billing" },
  ReportsQueue, // a typed token, below
);
BunJobsModule.registerQueueAsync({
  name: "images",
  imports: [ConfigModule],
  inject: [ConfigService],
  useFactory: (config: ConfigService) => ({
    options: { defaultJobOptions: { attempts: config.get("ATTEMPTS") } },
  }),
});
```

`options` are what `jobs.queue(name, options)` takes, `schema` and
`dataValidation` included, and an entry may leave them out. **`schema` is
`{ data, result }`, each optional, never a bare schema**: `options: { schema: { data:
Email } }`. The types refuse a bare one, and so does the boot, which is what stops one
typed `any`. The same goes for `schema` on `@Processor`, `@DefineJob`
and `registerWorker`. A call makes the
queues injectable in the module that imports it: `@InjectQueue(name, context?)`,
or `getQueueToken(name, context?)` in a provider or a test
(`"bun-jobs:queue:emails"`, `"bun-jobs:billing:queue:emails"`). One queue
registered from several feature modules is one queue, created with the options
the application registered for it, whichever module Nest builds first.

A queue nobody registered is still `jobs.queue(name)` or the builder's
`toQueue(name)`: registering makes one injectable, and owns its options.

### Typed queues: `@QueueToken`

A parameter decorator cannot see its parameter's type, so
`@InjectQueue("emails") queue: BunQueue<Wrong>` compiles. A class token closes
that: it is the injection token and the type at once.

```ts
@QueueToken("emails") // or @QueueToken("emails", "billing") for a named context
export abstract class EmailsQueue extends BunQueue<Email, string, "welcome" | "digest"> {}

BunJobsModule.registerQueue(EmailsQueue); // or { name: EmailsQueue, options }

constructor(private readonly emails: EmailsQueue) {} // or @InjectQueue(EmailsQueue)

await this.emails.add("welcome", { count: 1 }); // a compile error: the wrong payload
await this.emails.add("nope", { to });           // a compile error: an undeclared name
```

Nothing is ever an instance of the class: the provider hands back the real
`BunQueue`, and `@InjectQueue("emails")` reaches the same object. It must be a
**named** class: a function returning an anonymous class fails declaration emit
under `declaration: true` (`TS4094`, once per private member of `BunQueue`). A
token's types can come from the schemas the queue is registered with, through
`JobMapFromSchemas`, so the compile-time check and the run-time one are one
object.

### Several contexts in one application

A context is one namespace on one backend. To talk to two, import the module
twice, and name the second:

```ts
BunJobsModule.forRoot({ namespace: "shop", driver }),
BunJobsModule.forRoot({ name: "billing", namespace: "billing", driver: billingDriver }),
```

Everything then takes the name last: `@InjectBunJobs("billing")`,
`@InjectQueue("emails", "billing")`, `registerQueue({ name: "emails", context:
"billing" })`, `getQueueToken("emails", "billing")`. Only the unnamed context is
provided under the class `BunJobs`.

### Workers: `@Processor` and `@Process`

Put `@Processor` on a provider, and `@Process` on the methods that handle a job
name. A method with no parameter decorator is called as `(job, ctx)`, with
@bunnery/jobs' `Job` and `ProcessorContext`; one with them gets what they say, below. The
class is an ordinary service: its other methods stay
ordinary methods, and everything it needs is injected as usual.

```ts
import { Job, ProcessorContext } from "@bunnery/jobs";
import { Process, Processor } from "@bunnery/nest/jobs";

@Processor("emails", { concurrency: 5 })
export class EmailService {
  constructor(private readonly mailer: Mailer) {}

  async sendNow(to: string) { … }                    // an ordinary method

  @Process("welcome", { concurrency: 2 })            // limits on this job name
  async welcome(job: Job<Email, string>, ctx: ProcessorContext) {
    await job.updateProgress(10);
    return this.mailer.send(job.data.to, ctx.signal);
  }

  @Process()                                         // any other name on this queue
  async other(job: Job) {
    throw new UnrecoverableJobError(`unknown job ${job.name}`);
  }
}
```

**One worker per queue, not per method.** A @bunnery/jobs worker claims any job on its
queue, whatever its name, so a worker per method would claim the other methods'
jobs and fail them. Classes on one queue (in one context) share one worker, with
their handlers merged. Two handlers for one name, two catch-alls, or two classes
setting different worker options are a `ConfigError` at boot.

**A job nobody handles goes to `dead` at once**, as `UnrecoverableJobError`,
because a `@Processor` queue belongs to this service and no retry here would find
a handler. (`@DefineJob`'s registry keeps @bunnery/jobs' retryable rule, below.)

`@Processor(queue, options)` takes a name or a [`@QueueToken`](#typed-queues-queuetoken)
class, and every option a @bunnery/jobs worker takes, passed through: `concurrency`,
`lockDuration`, `deadLetterQueue`, `control`, `metrics`, `schema`, `id`, `key`, ….
One worker serves the queue, so its `schema` covers every name on it. Beside them
are `scope` (the Nest scope, which needs no `@Injectable()` beside it) and
`context` (the [named context](#several-contexts-in-one-application)).

`@Process(name?, { concurrency?, rate? })` sets limits on one job name, on top of
the queue's. **They are stored on the queue, so they apply to every process
consuming it**, and a name at its limit is skipped rather than waited behind. They
are merged into what is stored at bootstrap: the queue's own limits and every other
name stay as they were, and nothing is written when nothing would change.

**Only providers.** `@Processor` on a controller is a `ConfigError`. A provider
made by `useFactory` or `useValue` is found like any other.

`@InjectWorker(ProcessorClass)`, or `@InjectWorker("emails", context?)`, injects a
`WorkerRef`, whose `worker` getter is the `BunQueueWorker` serving the queue, for
`pause()`, `concurrency` and the rest. The worker is built at bootstrap, after
injection, so the getter throws a `ConfigError` before then. `registerQueue()`
provides the handle as it does the queue, so import it where this is injected. A
class must already be defined at that point: for one declared later, or across an
import cycle, give the queue's name.

**`JobsHost`** is the base-class form, for an app coming from `@nestjs/bullmq`'s
`WorkerHost`: `process(job, ctx)` is the queue's catch-all, `this.worker` is the
worker, and its `onModuleDestroy` is the drain, out in the open.

```ts
@Processor("emails")
export class EmailProcessor extends JobsHost<Email, string> {
  async process(job: Job<Email, string>, ctx: ProcessorContext) { … }
}
```

A subclass overriding `onModuleDestroy` calls `super.onModuleDestroy()` first, or
its worker drains last, after what its jobs use may have gone.

### The Nest pipeline around a job

A handler runs behind the same guards, interceptors, pipes and filters as a
controller, in the same order: `@UseGuards` and the rest work on a `@Processor` class
and on a `@Process` or `@DefineJob` method, a `createParamDecorator` of your own
works, and so do `APP_GUARD` and `app.useGlobalInterceptors()`.

```ts
@Processor("reports")
@UseGuards(FeatureFlagGuard)
@UseInterceptors(JobLoggingInterceptor)
@UseFilters(UnrecoverableOn(ReportRejected))
export class ReportProcessor {
  @Process("monthly")
  async monthly(@JobData({ schema: Monthly }) data: Monthly, @JobSignal() signal: AbortSignal) { … }
}
```

Around a job `getType()` answers `"bun-jobs"`, and `BunJobsExecutionContext.create(context)`
gives the job, as `GqlExecutionContext` gives a resolver: `getJob()`,
`getProcessorContext()`, `getQueueName()`, `getHandlerName()` (the `@Process` name, or
`"*"`).

**Global enhancers apply to jobs**, as Nest applies them to microservices and GraphQL,
and nothing public can exclude them. So a global guard written for HTTP that reads
`switchToHttp().getRequest().headers` would see a `Job`, and deny or throw. Have it
pass a job through:

```ts
canActivate(context: ExecutionContext) {
  if (context.getType<BunJobsContextType>() !== "http") return true; // jobs, ws, rpc: not this guard's business
  …
}
```

@bunnery/nest's own global enhancers already do: `BunThrottlerGuard`, `BunCacheInterceptor`,
`@Invalidates`, `@Validate`'s interceptors, and `ValidationExceptionFilter`. The module
names the global guards a job will meet in one `debug` line at bootstrap.
`enhancers: false`, on the module or a class, turns the whole pipeline off and calls
each method as `(job, ctx)`.

A request-scoped `APP_GUARD` is asked around a singleton processor too, as around a
controller, which makes that processor per job, with the cost of one.

**An enhancer class needs a plain class provider.** Nest finds a class given to
`@UseGuards` and its kind by scanning `providers: [Class]`. On a provider made by
`useFactory` or `useValue` it scans nothing, and left alone the job would run
**without the guard**, on Nest 11 and 12 (a `useClass` provider likewise before
11.2.8 and 12.2). So
that is a `ConfigError` at boot. Register the class plainly, or give the decorator an
instance, which works everywhere.

**Interceptors that should not exist for a job.** An `rxjs` `retry()` retries inside one
attempt, under one lock, invisibly to `attemptsMade`, backoff, dead letters and the UI:
use the job's `attempts`. An `rxjs` `timeout()` abandons the work without aborting it:
use the job's `timeout`, which aborts `ctx.signal`. `JobLoggingInterceptor` logs one line
per attempt through the job's logger, with its name, attempt, duration and outcome, and
passes anything but a job through. Tracing is a job for spans inside @bunnery/jobs, not an
interceptor.

A guard suits what a job claims: a feature flag or a kill switch, or a `data.tenantId`
the processor's tenant may not touch. It is not authentication, since a job has no
caller: authorization at enqueue stays the producer's.

### Parameter decorators

| Decorator | Value | Pipes |
|---|---|---|
| `@JobData(property?, ...pipes)`, `@JobData(pipe)`, `@JobData({ property?, schema?, pipes? })` | `job.data`, or one field of it | yes; told `"body"` |
| `@JobId(...pipes)` | `job.id` | yes |
| `@JobName(...pipes)` | `job.name` | yes |
| `@CurrentJob()` | the `Job`: `log`, `updateProgress`, `getChildrenValues()`, `extendLock`, `fail` | no |
| `@JobContext()` | the `ProcessorContext` | no |
| `@JobSignal()` | `ctx.signal`: aborted on a timeout, a worker's close and a lost lock | no |
| `@JobProgress()` | a `JobProgressFn` | no |
| `@JobLogger()` | `ctx.logger`, bound to the job's ids | no |
| `@JobAttempt()` | `ctx.attempt`, from 1 | no |

**Once one parameter is decorated, every one must be**: Nest fills only decorated
positions, and the rest would arrive as `null`, so that is a `ConfigError` at boot. A
progress value written after the attempt was given up is dropped, silently, as @bunnery/jobs
does.

### Validating job data

Two layers, and which to use:

| Layer | Where | Checks | On failure |
|---|---|---|---|
| **@bunnery/jobs' job schemas** | `registerQueue({ options: { schema } })` at enqueue, `@Processor(queue, { schema })` before the handler, `@DefineJob(name, { schema })` | every job on the queue, in every process that adds or runs it, Nest or not | enqueue: `JobDataValidationError`, nothing written. Processing: the attempt fails as `UnrecoverableJobError` |
| **[Validation pipes](#validation)** on a parameter | `@JobData(new StandardSchemaPipe(S))`, `@JobData({ schema: S })`, or a `SchemaDto` type under a global `StandardValidationPipe` | one method's input, after the guards | `StandardValidationException`, and the job ends with no retry |

Use a schema for data that crosses a deployment boundary, since the producer checks it
too, and a pipe for a per-name check on a queue carrying several names, or for a
transform a handler wants (`z.coerce.number()`).

**`@JobData()` is recorded as Nest's BODY type**, as microservices' `@Payload()` is, so
pipes are told `"body"` and an issue's `target` reads `"body"`. That is what lets an app's
global `ValidationPipe` or `StandardValidationPipe` validate job data with no change:
both skip a `"custom"` parameter. It also means **every global pipe sees job data**, so
one with `whitelist`, or one assuming an HTTP body, runs on jobs too.

`@JobData({ schema })` is `StandardSchemaPipe(schema)` on the parameter, on Nest 11 and
12. It is not also recorded for Nest 12's `StandardSchemaValidationPipe`, which Nest 11
lacks, so it never validates twice.

A pipe cannot type its parameter, so annotate it with
`StandardSchemaV1.InferOutput<typeof Schema>`, or make it a `SchemaDto` class.
`ValidationExceptionFilter` answers for `http`, `ws` and `rpc` and rethrows anything else,
so applied globally it leaves a job's failure alone.

### How a job ends: guards, filters and pipes

| What happens | What the job does |
|---|---|
| A guard returns `false` | `dead` at once, as `JobForbiddenError`, with no retry, since a retry asks the same guard the same question. `onDenied: "retry"` on the class retries it like any error |
| A guard throws its own exception | fails with it, and is retried: it is the guard's decision |
| A pipe throws `StandardValidationException` | `dead` at once, as `UnrecoverableJobError`, with the original as `cause` and its `issues` kept, since a retry sees the same data. `onInvalid: "retry"` on the class retries it |
| Nest's `ValidationPipe`, or your own `BadRequestException` | fails with it, and is retried: `@UseFilters(UnrecoverableOn(BadRequestException))` ends it |
| **A filter returns a value** | **completes with that value**. That is Nest's semantics, and what a filter recovering from an error wants. To fail the job, throw |
| A filter rethrows | fails with what it threw |
| `UnrecoverableJobError` or `job.fail()` | `dead`, as without Nest |

`JobForbiddenError`'s `name` is `UnrecoverableJobError`'s, which is what @bunnery/jobs keys on. Its
`code` is `JOB_FORBIDDEN`, so a stored job's `failedReason.code` says it was a denial.
Nest's own denial is told apart by its message, `"Forbidden resource"`, so a guard's own
`ForbiddenException` with that same message is treated alike.

`UnrecoverableOn(...types)` is a filter that rethrows those errors as
`UnrecoverableJobError`, with the original as `cause`, and leaves a route's error alone.
`BaseJobExceptionFilter<T, TResult>` is a base whose `catch` rethrows: a subclass decides, and
`super.catch` says "still a failure". `T` is what it catches (anything thrown, by default) and
`TResult` what its `catch` answers.

**Nest logs every unfiltered job error**, at `error` with its stack, once per attempt, as
it does for microservices. For less noise, put a catch-all `@Catch()` filter on the class
that rethrows: a filter that matches means that logging never runs.

### Typed handlers

The typed form of `@Process` takes the `@QueueToken` class first, and checks the handler
against it at compile time. The types come from the `BunQueue` the token extends, with
nothing else to declare:

```ts
@Processor(EmailsQueue)
export class EmailProcessor {
  // Checked: the payload, the result and the name.
  @Process(EmailsQueue, "welcome")
  async welcome(job: Job<Email, string>, ctx: ProcessorContext) { return `sent:${job.data.to}`; }

  // Pipes and parameter decorators: the payload type is your word.
  @Process("digest")
  async digest(@JobData(new StandardSchemaPipe(DigestSchema)) data: Digest) { … }
}
```

A parameter decorator cannot see its parameter's type, so the typed form **refuses** a
handler written with them, and the two styles are exclusive per method. The decorated form
gets its safety at run time, from the pipe or the queue's schema, which also covers a
producer and a consumer in different deployments. `QueueJobData`, `QueueJobResult` and
`QueueJobName` read the same types out of a token.

**Don't put `@Cacheable` or `@CachePut` on a handler.** It would cache across jobs, so a
later job would complete with an earlier one's result without running: a `ConfigError` at
boot. Cache inside the method. `@Throttle` does nothing for a job: use `rate` and the
per-name limits.

### Request-scoped processors

With `scope: Scope.REQUEST`, or a dependency on a request-scoped provider, each job
gets a fresh instance through Nest's public `ModuleRef.resolve`, at a cost of tens
of microseconds per job. **`REQUEST` is the job**:

```ts
@Processor("emails", { scope: Scope.REQUEST })
export class TenantEmails {
  constructor(@Inject(REQUEST) private readonly job: Job<{ tenant: string }>) {}
  …
}
```

- **A `ContextIdStrategy` is global, and receives the job here** where it receives
  an HTTP request elsewhere, so one that reads `request.headers` must handle a job.
  A durable tree per tenant is the obvious use, and `isBunJob(value)` tells the two
  apart:

  ```ts
  attach(contextId, request) {
    const tenant = isBunJob<{ tenant: string }>(request) ? request.data.tenant : request.headers["x-tenant"];
    …
  }
  ```

- **A strategy's `payload` is `REQUEST`, as for an HTTP request.** When `attach`
  returns `{ resolve, payload }`, a durable tree (every request-scoped provider in
  it is `durable: true`) gets the payload as its `REQUEST`, since it outlives the
  job. Any other tree gets the job with the
  payload's keys laid over it (`Object.assign`, Nest's own choice for a
  request). So pick keys the job lacks (`tenant`, not `data` or `id`): one with a
  job field's name hides that field from the handler, and `queue`, `isRepeat`
  or `lockToken` throws. What is stored for the job is unchanged.
- **The job carries no context id.** So a provider calling
  `ContextIdFactory.getByRequest(this.request)` itself inside a job's tree gets a
  fresh context, not the job's.
- **Nest runs no lifecycle hook on a scoped instance**, so its worker has no drain
  of its own: it drains last, [below](#starting-and-draining).

### Files and other threads: `registerWorker`

A `@Process` method runs in-process, and any other `target` on a `@Processor` is a
`ConfigError`, since a function cannot be sent to another thread or process.
Off-thread work is a processor **file**, as a worker the module owns, so it starts
and drains with the others:

```ts
BunJobsModule.registerWorker({
  queue: "images",
  processor: new URL("./processors/resize.ts", import.meta.url),
  options: { target: { kind: "child-process", spawn: { passEnv: ["S3_BUCKET"] } }, concurrency: 4 },
});
```

A file has no Nest pipeline and no DI of its own. A queue takes a file or
`@Processor` classes, never both, since either would claim the other's jobs.

### Remote workers: `registerRemoteWorker`

A remote worker keeps the queue in this application and sends each attempt
to an executor elsewhere: a serverless function, a container service, or
another Nest application with [`BunRemoteExecutorModule`](#remote-executors-remotehandler).
It claims each job, renews its lease for the whole call and records the
outcome, while the executor's handler runs the job. It is @bunnery/jobs'
`jobs.remoteWorker()`, as a worker the module owns: it starts at bootstrap
with the others, closes with them, and `@InjectWorker(queue)` injects its
handle.

```ts
BunJobsModule.registerRemoteWorker({
  queue: "media",
  target: { url: "https://media.example.com/jobs", secret: process.env.MEDIA_EXECUTOR_SECRET! },
  concurrency: 4, // the worker's own options sit beside target
});
```

`target` is the remote worker's endpoint (`url` or a compute `provider`,
`secret`, and its other options such as `health` and `sessions`), and every
other key is a worker option, as `jobs.remoteWorker()` takes them. To read
the secret from configuration, `registerRemoteWorkerAsync` builds them in a
factory:

```ts
BunJobsModule.registerRemoteWorkerAsync({
  queue: "media",
  imports: [ConfigModule],
  inject: [ConfigService],
  useFactory: (config: ConfigService) => ({
    target: {
      url: config.getOrThrow("MEDIA_EXECUTOR_URL"),
      secret: config.getOrThrow("MEDIA_EXECUTOR_SECRET"),
    },
  }),
});
```

Each of these is a `ConfigError` at boot:

- a remote worker beside a `registerWorker` file or `@Processor` classes on
  its queue, or a second remote worker on it (in the same context): either
  would claim the other's jobs;
- a target @bunnery/jobs refuses, such as one with no `secret`, or a key
  shorter than 32 bytes, with @bunnery/jobs' message;
- a factory that answers with anything but an options object.

### Executors that dial in: `BunJobsGatewayModule`

A worker gateway (`createWorkerGateway()`, from `@bunnery/jobs/gateway`)
serves the remote executors of many queues from one path of this
application: executors behind NAT, or with no ingress, dial
`wss://<host><basePath>/queues/<queue>` with @bunnery/jobs'
`dialWebSocket`, and each queue's remote worker sends them its attempts.
`BunJobsGatewayModule` mounts its router at the gateway's `basePath` when
the module initialises, attaches its WebSocket route at bootstrap (after
`app.useWebSocketAdapter()`), and closes it before the server stops, so the
attempts in flight finish over their sessions.

```ts
import { createWorkerGateway } from "@bunnery/jobs/gateway";
import { BunJobsGatewayModule } from "@bunnery/nest/jobs";

@Module({
  imports: [
    BunJobsGatewayModule.forRootAsync({
      imports: [ConfigModule],
      inject: [BunJobs, ConfigService],
      useFactory: (jobs: BunJobs, config: ConfigService) => ({
        gateway: createWorkerGateway({
          jobs,
          keys: [{ kid: "2026-12", secret: config.getOrThrow("GATEWAY_SECRET") }],
          queues: { reports: { concurrency: 16 } },
        }),
      }),
    }),
  ],
})
export class AppModule {}
```

- `forRoot({ gateway, attachWebSocket? })` takes a gateway made at module
  definition time; `attachWebSocket: false` mounts the router and leaves
  `gateway.attach()` to the application.
- `@InjectWorkerGateway()` injects the gateway (`BUN_JOBS_GATEWAY`), for
  its `info`; `BUN_JOBS_GATEWAY_OPTIONS` is the options it was given.
- It needs @bunnery/nest's `BunHttpAdapter`, and says so at boot with
  another adapter. The gateway's options, refusals, `/healthz` and
  `requireIsolation` are in @bunnery/jobs' README.

### DI inside a file: `createProcessorContext`

`createProcessorContext(Module, options?)` builds a Nest application context (no HTTP) inside a
processor file, once per thread or process, and a file resolves providers from it:

```ts
// processors/resize.ts
export default defineProcessor(async (job, ctx) => {
  const app = await createProcessorContext(ImagesWorkerModule); // cached per thread or process
  return app.get(ResizeService).resize(job.data, ctx.signal);
});
```

- **The bootstrap is paid on every attempt.** @bunnery/jobs starts a fresh thread or process per
  attempt, so even a small module's bootstrap (on the order of a hundred milliseconds) comes on
  top of loading @bunnery/jobs there, and a module that opens database connections pays for those
  too. The cache helps only an `"in-process"` file.
- **The Nest pipeline does not cross the boundary.** Inside the file, call services directly.
- **A child sees what @bunnery/jobs passes it.** A `child-process` attempt gets an environment
  allowlist, so a module reading `process.env.DATABASE_URL` at construction needs `passEnv` to
  name it.
- **Nothing starts in there.** No worker, series or runner in the module starts, so a module
  shared with the main process cannot begin consuming from inside an attempt.

### Summoned workers: `runSummonedApplication`

The file a platform runs, when @bunnery/jobs summons compute for a queue:

```ts
// worker.ts
await runSummonedApplication(WorkerModule, { idleFor: 30_000 });
```

It reads the summon from the process's arguments, builds the module as an application context
with nothing started, runs the worker for each queue the summon names (several, for a shared
unit), through DI and the pipeline, until idle, a deadline or a signal, closes the context so
your `onModuleDestroy` hooks run, and exits. It takes `runSummoned`'s options, with what they
mean there, and `nest`, Nest's own options. A queue the summon names with no `@Processor` or `registerWorker` here, in the
summon's namespace, is a `ConfigError` before anything runs.

`runSummoned` owns the process's signals, so **do not call `enableShutdownHooks`** here: the two
would race for `SIGTERM`.

The context closes in `runSummoned`'s `beforeExit`, under its hard backstop. So a provider that
hangs in `onModuleDestroy` is cut, and the process exits with the unit's own code. The close has
the sooner of `beforeExitTimeout` (5 s by default) and what the budget leaves: after a signal or at
a deadline, a drain that used its whole allowance leaves about `tailReserve` (1 s), so raise
`tailReserve` if your providers need longer. A close that throws is logged, and the code stays the
unit's. A `beforeExit` of your own runs first, with the providers still up, and the context closes
whether or not it succeeds. In `"in-invocation"` mode, or with `exit: false`, the context still
closes before the promise resolves, with no backstop.

**On the controller's side**, the `summon` option of `forRoot` is `BunJobsOptions.summon`, passed
through, groups and shared units included. Or give one queue its policy where it is registered:

```ts
BunJobsModule.registerQueue({ name: "images", summon: { summoner: imagesCompute } });
```

`forRootAsync`'s and `registerQueueAsync`'s factories are where a summoner is built from
configuration. `@InjectSummonController(queue, context?)` injects the controller, for `status()`,
`reset()` and `now()`, where `registerQueue` is imported. One queue has one controller, so a queue
given two policies, or named here and in the `summon` option, is a `ConfigError` at boot.

### Remote executors: `@RemoteHandler`

A remote executor on the Nest application, its handlers collected from any provider:

```ts
BunRemoteExecutorModule.forRootAsync({
  inject: [ConfigService],
  useFactory: (config: ConfigService) => ({
    path: "/jobs",
    secret: config.getOrThrow("EXECUTOR_SECRET"),
  }),
});

@Injectable()
export class ImageHandlers {
  @RemoteHandler("resize")
  async resize(@JobData() data: Resize, @JobSignal() signal: AbortSignal) { … }
}
```

It takes `createRemoteExecutor()`'s options and `path`, and mounts on the adapter at `path`, with
`path/healthz` and `path/readyz` under it (without `path` it mounts nothing: see "On a port of its
own" below). **The signature covers the exact bytes sent**, and the
adapter reads the body before any route, so the module hands the executor those bytes: this works
on the adapter's defaults and needs no option. With the adapter's `retainBuffer: false` no bytes are
kept, so a request is answered 500 and the cause is logged.

Handlers run through the pipeline, under the same `"bun-jobs"` context type, and `@RemoteHandler("*")`
runs any name with no handler of its own. The route is below Nest's router, so global prefixes and
controller guards do not apply to it: the signature is its authentication, and `@UseGuards` applies
to each handler. The job and context are the executor's own: `@CurrentJob()` gives a `RemoteJob`, with
`log` and `updateProgress` and nothing that needs a driver.

**Shutting down cleanly.** A platform stopping the container sends `SIGTERM`, and an attempt running
then is lost to the executor unless it drains first. `drainOnShutdown` does that in
`beforeApplicationShutdown`, before the server stops: from then on a new attempt is answered
`DRAINING`, which its worker leaves waiting, with no failure counted, for another executor; `/readyz`
answers `503`; what runs finishes, for at most `graceMs`; then every session is closed.

```ts
BunRemoteExecutorModule.forRoot({
  path: "/jobs",
  secret,
  drainOnShutdown: { graceMs: 20_000 }, // `true`: the executor's default, 30 s
});
app.enableShutdownHooks(); // so SIGTERM runs app.close()
```

It is off by default. Anything but `true`, `false` or `{ graceMs }` (a whole number of ms from 0) is a
`ConfigError` at boot. For a shutdown or a readiness check of the application's own, inject
`BunRemoteExecutorHost`: `readiness()` answers `{ ready, reason?, capacity }` as `/readyz` does, with
`reason` `"busy"`, `"checks-failed"` or `"draining"`, and `drain({ graceMs? })` is the same drain by
hand. Both throw a `ConfigError` before the application has bootstrapped, since the executor is built
then.

```ts
@Controller("ops")
export class OpsController {
  constructor(private readonly executor: BunRemoteExecutorHost) {}

  @Get("ready")
  ready() { return this.executor.readiness(); }
}
```

**On a port of its own.** Leave `path` out and the module mounts nothing: it still builds the
executor from the `@RemoteHandler` methods at bootstrap, and `BunRemoteExecutorHost.executor()`
hands it to the application, a fetch handler for `serveHttp()` from `@bunnery/jobs/remote/serve`
(its own port, TLS or mutual TLS, HTTP/2) or `Bun.serve({ fetch })`. The public adapter then never
answers the protocol. Without `path` no HTTP adapter is needed, so a worker-only process can host it
on `NestFactory.createApplicationContext()`. `drainOnShutdown` drains that same executor.

```ts
const app = await NestFactory.createApplicationContext(ExecutorModule); // forRoot({ secret })
const server = serveHttp(app.get(BunRemoteExecutorHost).executor(), {
  port: 7443,
  path: "/bun-jobs",
  tls: { cert, key, ca }, // a ca: workers must show a client certificate it signed
});
```

`executor()` throws a `ConfigError` before the application has bootstrapped, as `readiness()` does.
With a `path` it is the executor the mount serves. A `path` with no HTTP adapter is a `ConfigError`
at boot.

### The registry: `@DefineJob`

@bunnery/jobs' registry gives every job of a name its defaults (attempts, backoff,
timeout, per-name concurrency) wherever it is added from. Its Nest form is a method
decorator on any provider:

```ts
@Injectable()
export class ReportJobs {
  @DefineJob("send-report", { attempts: 5, backoff: { type: "exponential", delay: 1000 }, concurrency: 2 })
  async sendReport(job: Job<{ month: string }>) { … }
}

await jobs.now("send-report", { month: "may" }); // the name checked, the defaults applied
```

At bootstrap the module calls `jobs.define()` for each, and `jobs.start()` once. The
difference from `@Process` is @bunnery/jobs': a defined job lives on the registry queue
(`registryQueue`, by default `"jobs"`), and a name nobody defines stays a retryable
`ConfigError`, for a deployment that does define it. `{ context }` picks a named
context, and `forRoot({ token: AppJobs })` keeps a typed registry's compile-time
checks where it is injected.

**Give the decorator the result type** and the method must answer with it, whatever
its parameters are: `@DefineJob<Receipt>("pay")` and the plain `@Process<Receipt>("pay")`
refuse, at compile time, a method whose return is not a `Receipt` (or a promise of one),
and with `@DefineJob<Receipt>` a `schema.result` must take a `Receipt`. Without a type
argument the decorators are the plain `MethodDecorator`s they always were, so
`applyDecorators()` takes them and any method fits; such a job is untyped, its data and
result `unknown` unless its `schema` checks them at run time. (Since 4.4.0.)

```ts
@Injectable()
export class PaymentJobs {
  @DefineJob<Receipt>("pay", { schema: { data: Payment, result: ReceiptSchema } })
  async pay(@JobData() payment: Payment): Promise<Receipt> { … }
}
```

### Events

@bunnery/jobs has four event sources, and a decorator for each, attached at bootstrap before
any worker starts:

| Decorator | Hears | Where it may sit |
|---|---|---|
| `@OnWorkerEvent(event)` | this process's worker for the class's queue, which classes on one queue share | a `@Processor` class |
| `@OnQueueEvent(queue, event, { context? })` | that queue's emitter: local events, plus other processes' published ones if the queue was registered with `subscribe: true` | any singleton provider |
| `@OnJobsEvent({ kind?, type?, target?, context? })` | **every process's** published events in the namespace: queues, runners, workers and summoning | any singleton provider |
| `@OnRunnerEvent(id, event, { context? })` | a runner's emitter. The runner must exist by bootstrap | any singleton provider |

```ts
@Processor("emails")
export class EmailProcessor {
  @Process("welcome")
  welcome(job: Job) { … }

  @OnWorkerEvent("failed")
  failed(job: Job, error: Error) { … }

  @OnWorkerEvent("completed:welcome")   // only jobs named `welcome`
  welcomed(job: Job, result: unknown) { … }

  @OnWorkerEvent(EmailsQueue, "completed") // the payload typed from the queue's token
  sent(job: Job<Email, string>, result: string) { … }

  @OnWorkerEvent<Email, string>("completed") // the payload's types named, no token
  delivered(job: Job<Email, string>, result: string) { … }
}

@Injectable()
export class Audit {
  @OnJobsEvent({ kind: "queue", type: "completed", target: "emails" })
  completed(event: JobsEventOf<"queue", "completed">) { … }
}
```

**The method's parameters are checked against the event at compile time**, and a scoped
form exists only for the job events that have one. A method can carry several. The plain
string form types the job as untyped, `Job<unknown, unknown>`, so a parameter typed
`Job<Email, string>` is refused there: name the types, `@OnWorkerEvent<Email, string>(…)`
(since 4.4.0), or use the token form. With the types named, the method must fit one of the
worker's listeners for them; add the event as a third type argument,
`<Email, string, "completed">`, to hold it to that event's alone.

- **An error in a listener is logged, never rethrown**, with the class and method, thrown
  or rejected, and affects no job. @bunnery/jobs swallows a synchronous throw in silence, and an
  `async` listener's rejection would otherwise be unhandled.
- **Listeners do not run through the Nest pipeline.** A listener observes, so a guard or a
  pipe has nothing to decide.
- **A listener needs a singleton.** On a request-scoped class, or a transient one, it is a
  `ConfigError` at boot, as is `@OnWorkerEvent` on a class with no `@Processor`.
- **Nothing is heard that was never published.** A cross-process event needs
  `publishEvents: true` (or `publish` per object) in the process producing it. The module
  logs one `warn` at bootstrap when an `@OnJobsEvent` exists and this process's context,
  when the module built it, does not publish. It cannot know about other processes, so read
  it as a reminder.
- **The notifier is opt-in.** The module opens one only if an `@OnJobsEvent` exists,
  following the union of what they name, or `"all"` when one leaves `target` out. Worker
  events cost a second subscription per queue, so a decorator with no `kind` follows queues
  and runners, and `kind: "worker"` asks for workers. It closes on `app.close()`.

`@InjectJobsNotifier(context?)` injects a `JobsNotifier` of its own, for a provider that
wants the stream (`notifier.on("event", …)`, or `for await`). It is opened only when a class
asks for it, and to hear workers call `notifier.hold("worker", queue)`.

### Scheduling: `@Cron` and `@Every`

```ts
@Injectable()
export class Maintenance {
  @Cron("0 3 * * *", { tz: "Europe/London", name: "nightly-cleanup" })
  async nightly(@JobSignal() signal: AbortSignal) { … }

  @Every("5 minutes", { immediately: true })
  async refreshRates() { … }
}
```

Each is **a @bunnery/jobs repeat series**, added at bootstrap on `scheduleQueue`, or on
`{ queue }`. A worker there runs each occurrence through the pipeline, so guards,
parameter decorators and `attempts` all apply. **It runs once per occurrence across every
replica**, since an occurrence's id comes from the series and its due time.

|  | `@nestjs/schedule` | `@Cron` here |
|---|---|---|
| Runs | in every replica, on a local timer | once per occurrence, cluster-wide, as a job |
| Survives a restart mid-run | no | yes: retries, `attempts`, the stalled sweep |
| In the management API and the UI | no | yes: repeatables, runs, logs, analytics |
| Needs a backend | no | yes: a driver with queue state, which every built-in one has |
| `@Interval(ms)` / `@Timeout(ms)` | yes | `@Every(ms)`; a one-shot is `@Every(ms, { limit: 1 })` |

They are different tools, and the integration does not import `@nestjs/schedule`: a
per-replica timer, refreshing a local cache say, belongs there. The names clash only on
import, so alias one side.

- **The series key is `name`, else `<Class>.<method>`**, and it is the job's name too, so a
  restart updates the series rather than adding one. Renaming the class or method leaves
  the old series behind unless `name` is given.
- **The options** are @bunnery/jobs' `tz`, `limit`, `startAt`, `endAt`, `immediately` and
  `catchUp`, and the job options `attempts`, `backoff`, `timeout` and `deadLetter`, beside
  `context`, `enhancers`, `onDenied` and `onInvalid`.
- **`@Every` takes** what `every` reads: milliseconds, a duration (`"1h 30m"`), a cron
  expression, or words (`"every monday"`). Its occurrences fall on one grid every replica
  agrees on, multiples of the interval from the epoch unless you give `startAt`, so the
  first comes within one interval of the boot rather than exactly one after it.
- **`immediately`** runs when the series is created, not at every restart. Two replicas
  creating it in the same moment can each run it once.
- **Checked at boot.** A cron expression, a zone or an interval it cannot read is a
  `ConfigError` naming the class and method, before anything is written. So are two series
  with one key, and a schedule beside `@Process` on one method. A series that has finished,
  a `limit` reached or an `endAt` passed, is not a failure.
- **An operator's off survives a deploy.** After `queue.disableRepeatable(key)`, or the UI's,
  adding the series again at the next boot does not re-enable it. `@Cron(expr, { disabled:
  true })` declares a series without adding it, and does not stop one already stored.
- **A removed decorator leaves its series behind**, and its next occurrence fails here with
  "No @Process, @Cron or @Every handler". Deleting it automatically is unsafe during a rolling
  deploy, where the old version still declares it, so the module logs one `warn` naming every
  stored series that nothing in this process declares. `pruneSchedules: true` removes them
  instead, for an app that deploys one version at a time. It looks only at a queue this process
  schedules on, or its own `scheduleQueue` with `pruneSchedules`, so a service that schedules
  nothing leaves another's series alone; so removing the *last* `@Cron` warns about nothing.
  It counts only a series whose job name is its key, as these decorators add them.

### Runners: `registerRunner`

A `BunRunner` runs a **file** on a schedule or on demand, so a DI method cannot be its handler.
Runners get registration rather than a decorator:

```ts
BunJobsModule.registerRunner({
  id: "cleanup",
  file: new URL("./runners/cleanup.ts", import.meta.url),
  schedule: "0 */10 * * * *",
  executionMode: "child-process",
  args: { days: 30 },
});
```

It takes `jobs.runner()`'s options and `context`. The runner starts at bootstrap, unless
`autoStart: false`, and stops when workers drain. `@InjectRunner(id, context?)` injects it where
this module is imported, for `trigger()`, `pause()`, `kill()` and `updateSchedule()`, and
`@OnRunnerEvent("cleanup", "failed")` listens to it.

Use `@Cron` for a method that should run once cluster-wide on a schedule, and a runner for a
script with its own process, a single-run lock, kill escalation and run logs.

### Remote runners: `registerRemoteRunner`

A remote runner keeps its schedule, history, overlap rules, stop and kill in
this application, while each run happens on a remote executor: the handler
that `createRemoteExecutor({ runs })` (from `@bunnery/jobs/remote`)
registered under the runner's id. It is @bunnery/jobs'
`jobs.remoteRunner()`, as a runner the module owns: it starts at bootstrap
with the others and stops with them, `@InjectRunner(id)` injects it and
`@OnRunnerEvent(id, event)` hears it.

```ts
BunJobsModule.registerRemoteRunner({
  id: "nightly-report",
  target: { url: "https://reports.example.com/jobs", secret: process.env.REPORTS_EXECUTOR_SECRET! },
  schedule: "0 2 * * *", // the runner's own options sit beside target
});
```

`target` is the remote runner's endpoint (`url` or a compute `provider`,
`secret`, and its other options such as `binding` and `health`), and every
other key is a runner option, as `jobs.remoteRunner()` takes them.
`registerRemoteRunnerAsync({ id, context?, imports?, inject?, useFactory })`
builds them in a factory, to read the secret from configuration, as
[`registerRemoteWorkerAsync`](#remote-workers-registerremoteworker) does.

Each of these is a `ConfigError` at boot: an id another runner in the same
context already has, a target @bunnery/jobs refuses (no `secret`, or a key
shorter than 32 bytes), and a factory that answers with anything but an
options object.

### Starting and draining

**Workers start at `onApplicationBootstrap`**, so whatever another module opens in
its `onModuleInit` is ready, and global enhancers added between
`NestFactory.create()` and `init()` are in place. A job added earlier waits there;
it is queued state, so nothing is lost. With `autoStart: false`, discovery still runs
but nothing claims a job until `BunJobsLifecycle.start()`, for tests and summoned
processes; `stop()` parks the workers (jobs in flight finish, and `start()` resumes
them). Both act on every context, or the one named.

**Each worker drains in its processors' own `onModuleDestroy`.** Nest destroys a
processor before the modules it imports and before global modules, so a job in flight
finishes before what it uses goes. The module installs that hook on each singleton
instance, chained to the class's own, which still runs, once, afterwards. Classes on
one queue share the worker, and the first destroyed closes it.

| Where a job's service lives | Nest 11 | Nest 12 |
|---|---|---|
| a module the processor's module imports | finishes | finishes |
| a `@Global` module | finishes | finishes |
| **the processor's own module** | **destroyed under the job** | finishes |

On **Nest 11**, a module's providers are destroyed at the same time, so a resource in
a processor's own module closes while its jobs drain: give the resources their own
module. Nest 12 orders them by dependency, so the processor goes first.

What has no instance to hook drains last, in the jobs module's own
`onModuleDestroy`: a request-scoped processor, a `registerWorker` file and a runner. A
request-scoped processor's services may already be gone by then, so give it resources
that outlive the close, or a job it can stop on its signal.

Queues stay open until `onApplicationShutdown`, so a provider's `onModuleDestroy` can
still enqueue, and then a context the module built closes.

`shutdown.timeout` (30 s) is each worker's budget: a job still running at the timeout
has its signal aborted and its lock left to lapse for the stalled sweep. Set it below
your platform's grace period. Nest runs none of this on `SIGTERM` unless the app calls
`app.enableShutdownHooks()`.

### The checks at boot

The module checks the application before any job can run, in `onModuleInit` for
registrations and in `onApplicationBootstrap` for processors (the rules are under
[workers](#workers-processor-and-process)), and fails the boot with one @bunnery/common
`ConfigError` that lists every problem:

- **Two registrations of one queue with different options**, naming the modules
  that imported them. A queue's options apply only when it is created, and @bunnery/jobs
  would warn and ignore the later set; a declarative registration can say so up
  front. Data compares by value and `schema`, `logger`, `dateParser` and
  `publishGate` by identity, so register one schema object rather than two that
  read alike. A registration with no options asks for nothing and never conflicts.
  A `registerQueueAsync` that finds the queue already created by a bare
  registration counts as different too, rather than losing its options.
- **Two `forRoot()`s for one context.** Give the others a `name`.
- **Decorator metadata that is off.** Bun reads `experimentalDecorators` and
  `emitDecoratorMetadata` from the `tsconfig.json` of the **working directory**,
  not the file's ([oven-sh/bun#28605](https://github.com/oven-sh/bun/issues/28605)),
  and with them off it drops parameter decorators without a word, so Nest injects
  `undefined`. The check names the classes that would get it, and the directory:
  run from the application's root, or set both options in that `tsconfig.json`.
  @bunnery/nest's own classes apply their decorators by call, so they work either way,
  and an application whose classes do have their metadata (built ahead of time,
  say) boots without one.

The two `ConfigError` classes are different ones: these checks throw @bunnery/common's,
as @bunnery/nest's other modules do, and what @bunnery/jobs throws (a bad `namespace`, a
closed context) is @bunnery/jobs' own and passes through as it is.

### Testing jobs: `./jobs/testing`

`@bunnery/nest/jobs/testing` runs a job the way a worker would, with no server to set up.
It is its own entry, so test helpers stay out of a production import graph. `@nestjs/testing` is
yours to install.

```ts
import { BunJobsTestingModule, drainJobs, runJob } from "@bunnery/nest/jobs/testing";

const moduleRef = await Test.createTestingModule({
  imports: [BunJobsTestingModule.forRoot(), EmailsModule],
}).compile();
const app = await moduleRef.init();

const outcome = await runJob(app, "emails", "welcome", { to: "ada@example.com" });
// { id, state: "completed", result: "sent:ada@example.com", attempts: 1, logs: [] }
```

**`BunJobsTestingModule.forRoot(options?)`** is `BunJobsModule.forRoot()` with a `MemoryDriver` of
its own, a namespace unique to the call (`test-<uuid>`), `autoStart: false` and
`shutdown: { timeout: 1_000 }`. Options you give win over those. It provides the same tokens, so your
modules resolve `@InjectQueue` as usual. So a test file cannot meet another one, in parallel or
not. A module that imports its own `BunJobsModule.forRoot()` makes two contexts, which the boot
check refuses: put `forRoot()` in the root module, where a test leaves it out.

**`runJob(app, queue, name, data, options?)`** adds a real job, starts that queue's worker if it is
stopped, and answers once the job settles, through the real pipeline: guards, pipes, filters, scope.

- A job that fails is an outcome, not a rejection: `state: "dead"`, with `error` and `attempts`.
- A completed job's `result` is what its handler returned, as the queue stored it: `null` when it
  returned nothing, so it is typed `TResult | null`.
- `runJob<TResult, TData>(…)` types the result and the job's data; both default to `unknown`.
- Backoff is `0` unless `options.backoff` says otherwise.
- `options` is what `add()` takes, plus `context` for a named context and `settleWithin` (4 s), past
  which it rejects with the job's state. `add()`'s own `timeout` is per attempt.
- The job is kept once settled, unless `options` asks for its removal.
- A queue nothing here serves (no `@Processor`, `registerWorker`, `registerRemoteWorker` or `@DefineJob`) is a
  `ConfigError`, with nothing added. A job removed before it settles rejects.

**`drainJobs(app, { queues?, context?, settleWithin? })`** runs workers until those queues have
nothing left to do, for flows and fan-out, and answers the jobs that settled during the call, in the
order they finished. Left out, `queues` is every queue a worker here serves. Nothing left to do means
nothing waiting, active or due within `settleWithin`, so a retry's backoff is waited out and a job
delayed for an hour is left; a paused queue has nothing to do. Jobs a queue's retention removes at
once are not in the answer. A listed queue nothing here serves is a `ConfigError`, and past
`settleWithin` it rejects, naming the queues still busy.

**Both reject with a `ConfigError` when the application has no jobs context**: the app has not been
built with `BunJobsTestingModule.forRoot()` (or a `BunJobsModule.forRoot()`), or `context` names one
it does not have. The message says which, and what to import.

Both leave the workers they started running, until the application closes. Neither starts a schedule
or a runner, so an `@Every` does not keep a drain busy; `BunJobsLifecycle.start()` does that.

**Overrides are plain Nest:**

```ts
const moduleRef = await Test.createTestingModule({ imports: [BunJobsTestingModule.forRoot(), ShopModule] })
  .overrideProvider(getQueueToken("emails")) // or a typed token, overrideProvider(EmailsQueue)
  .useValue(fakeQueue)
  .overrideGuard(FlagGuard) // reaches the job pipeline too
  .useValue({ canActivate: () => true })
  .compile();
```

**The HTTP side** of the same app needs no port either: `adapter.fetch()` takes a `remoteAddress`,
so an IP-keyed guard or throttle sees the address the test gives.

```ts
const adapter = new BunHttpAdapter();
const app = moduleRef.createNestApplication(adapter);
await app.init();

await adapter.fetch("/signups", { method: "POST", remoteAddress: "10.0.0.4" });
const settled = await drainJobs(app, { queues: ["emails"] });
```

Example:
[`15-jobs/testing.ts`](https://github.com/bunnery/bunnery/blob/develop/examples/nest/15-jobs/testing.ts).

### Health: `./jobs/terminus`

`@bunnery/nest/jobs/terminus` is a [`@nestjs/terminus`](https://docs.nestjs.com/recipes/terminus)
health indicator, on an entry of its own because terminus is an optional peer: `^11.1.1 || ^12.0.0`, the
first with `HealthIndicatorService`. `./jobs` does not need it.

```ts
import { BunJobsHealthIndicator, BunJobsHealthModule } from "@bunnery/nest/jobs/terminus";

@Controller("health")
class HealthController {
  constructor(
    @Inject(HealthCheckService) private readonly health: HealthCheckService,
    @Inject(BunJobsHealthIndicator) private readonly jobs: BunJobsHealthIndicator,
  ) {}

  @Get()
  @HealthCheck()
  check() {
    return this.health.check([
      () => this.jobs.isHealthy("jobs", { queues: ["emails"], maxOutstanding: 10_000, requireWorkers: true }),
    ]);
  }
}

@Module({ imports: [BunJobsHealthModule], controllers: [HealthController] })
export class HealthModule {}
```

`BunJobsHealthModule` provides the indicator and re-exports `TerminusModule`, and finds `BunJobsModule`
wherever it is. `isHealthy(key, options?)` never rejects: anything that goes wrong is `down`.

| Check | Down when |
|---|---|
| the backend, `driver.ping()` | it answers `false` or throws, or the whole check outlives `timeout` (1 s) |
| this application's workers, on the listed `queues` | one's `run()` has ended while the application has not: its connection failed, or something closed it |
| `maxOutstanding` (off by default), `getDemand().outstanding` | a queue has more than that waiting, due or active |
| `requireWorkers` (`false` by default), `getDemand().workers`, in any process | a queue has demand and no live worker |

- **`queues`** defaults to the queues this application registers or has a worker on, so a probe does not read
  other services' on a shared backend. `queues: "all"` reads what the backend knows, the first 100 by name, with
  `queuesNotRead` saying how many that left out.
- **An ended worker is down**: a worker of this application on a probed queue whose `run()` has finished
  while the application is still up, so a platform restarts the service. With `queues` given, only the workers
  on those queues count.
- **What a probe costs:** one `ping()`, and three driver reads per queue (`isQueuePaused`, `listWorkers`,
  `countDemand`), ten queues at a time, all bounded. `"all"` adds one listing; `requireWorkers` adds one
  `listWorkers()` for a queue with demand and no worker, and only then. `timeout` bounds the lot.
- **A worker parked on purpose is up**, shown in `parked`, whether by `BunJobsLifecycle.stop()` or remote control:
  a platform restarting the service for it would undo the decision. There is no option to make it down; alert on
  `parked` in the details if you want to know. A worker never started, with `autoStart: false`, is up too, and a
  paused queue has no demand.
- **`requireWorkers`** counts a parked worker as alive. Every built-in @bunnery/jobs driver keeps worker records. On
  a third-party driver with none, nobody can tell, so it is not down: `workers` reads `"unknown"`, and it is logged once.
- **The result's details** are `queues` (per queue, `outstanding` and `workers`), `parked` when a worker here is
  parked, and `queuesNotRead` when `"all"` left queues out.
- **`context`** names the context, for an application with several.
- **What a health response says:** queue names and figures, and a `message` when down. A failure's cause, a
  connection error say, goes to Nest's logger and not to the caller, since these endpoints are often public.

Example:
[`15-jobs/health.ts`](https://github.com/bunnery/bunnery/blob/develop/examples/nest/15-jobs/health.ts).

## The jobs API module

[`@bunnery/jobs`](https://github.com/bunnery/bunnery/blob/develop/packages/jobs/README.md)'s
management API — queues, jobs, runners, the OpenAPI and AsyncAPI documents and
a live-events socket — mounts on a Nest application as a module. It lives on
its own entry point, **`@bunnery/nest/jobs`**, never in the barrel:

```ts
import { BunJobs } from "@bunnery/jobs";
import { BunJobsApiModule } from "@bunnery/nest/jobs";

@Module({
  imports: [
    BunJobsApiModule.forRootAsync({
      inject: [BunJobs, AuthService],
      useFactory: (jobs: BunJobs, auth: AuthService) => ({
        jobs,
        basePath: "/admin/jobs",
        authorize: (req, context) => auth.can(req, context),
      }),
    }),
  ],
})
export class AppModule {}
```

`forRoot(options)` takes the same options inline. Both accept every
`JobsApiConfig` field plus `attachWebSocket` (default `true`), and export
`BUN_JOBS_API` and `BUN_JOBS_API_OPTIONS`. Given neither `jobs` nor
`queues`/`runners`, it manages `BunJobsModule`'s context, or the one a `context` option
names; with none it can see, `createJobsApi`'s own `ConfigError` stands. Live events need
`publishEvents: true` on the context. `@InjectJobsApi()` injects the
built `JobsApi`, so a service can read `api.routes`, `api.openapi()` or
`api.websocket?.sessions`.

**To encrypt the live events**, give the socket the decryptor of your
`EncryptionModule` (`./encryption`): inject `DECRYPTOR`. A plain client is
then refused at the upgrade; see @bunnery/jobs'
[Encrypting the live events](https://github.com/bunnery/bunnery/blob/develop/packages/jobs/README.md#encrypting-the-live-events).

```ts
import { DECRYPTOR, EncryptionModule } from "@bunnery/nest/encryption";
import type { Decryptor } from "@bunnery/encryption/server";

BunJobsApiModule.forRootAsync({
  imports: [EncryptionModule.forRoot({ keys: process.env.ENCRYPTION_PRIVATE_KEYS! })],
  inject: [BunJobs, DECRYPTOR],
  useFactory: (jobs: BunJobs, decryptor: Decryptor) => ({
    jobs,
    basePath: "/admin/jobs",
    authorize,
    websocket: { encryption: { decryptor } },
  }),
});
```

### Nest guards as `authorize`: `guardsAuthorize`

The API's routes are a router mounted on the adapter, so Nest guards do not run for them on
their own. `guardsAuthorize(moduleRef, guards, options?)` builds an `authorize` from your guards,
which covers each HTTP request, the socket's upgrade and each of its channels:

```ts
import { BunJobsApiModule, BunJobsModule, guardsAuthorize, jobsApiContextOf } from "@bunnery/nest/jobs";

const Roles = Reflector.createDecorator<string[]>();

// Stands in for the API's routes: `read` for what changes nothing, `mutate` for what does.
class JobsPolicy {
  @Roles(["reader", "admin"]) read() {}
  @Roles(["admin"]) mutate() {}
}

@Injectable()
class JobsRolesGuard implements CanActivate {
  constructor(@Inject(Reflector) private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest<BunRequest>();
    const roles = this.reflector.get(Roles, context.getHandler()) ?? [];
    return roles.includes(rolesOf(req)); // jobsApiContextOf(context)?.queue, .action, .transport ...
  }
}

@Module({
  imports: [
    BunJobsModule.forRoot({ namespace: "shop", driver, publishEvents: true }),
    BunJobsApiModule.forRootAsync({
      inject: [ModuleRef],
      useFactory: (moduleRef: ModuleRef) => ({
        basePath: "/admin/jobs",
        authorize: guardsAuthorize(moduleRef, [SessionGuard, JobsRolesGuard], { policy: JobsPolicy }),
      }),
    }),
  ],
  providers: [SessionGuard, JobsRolesGuard],
})
export class AppModule {}
```

**It fails closed.** Every guard must allow, in order; the first that does not ends it.

| The guard | The caller gets |
|---|---|
| answers something truthy, or an Observable of it | allowed |
| answers `false` or nothing, or an Observable that is empty or of `false` | 403 |
| throws `UnauthorizedException` | 401, with its message |
| throws `ForbiddenException` or another 4xx exception | 403, with its message |
| throws or rejects with anything else, a 5xx exception included, or cannot be built | 403 with no detail, and an `error` log line (`options.logger`) |

A problem's `code` is the API's own `UNAUTHORIZED` or `FORBIDDEN`. On the socket, a denied upgrade
never connects, and a denied channel comes back in the `ack`'s `rejected`. An empty list of guards
is a `ConfigError`, since it would allow everyone.

- **Each guard gets a context of type `"http"`**, even on the socket, whose request is the upgrade's:
  Nest's own `ExecutionContextHost` over `[request, undefined, undefined]`.
  `switchToHttp().getRequest()` is the `BunRequest`, with `req.ip` following the adapter's
  `trustProxy`. There is no response: `getResponse()` is `undefined`, and `switchToWs()` and
  `switchToRpc()` throw, so denying.
- **`jobsApiContextOf(context)`** says what is being decided: `action`, `mutation`, `queue`, `jobId`,
  `transport`, `channel` and the rest. It answers `undefined` on a context `guardsAuthorize` did not
  build, so one guard can also sit on a controller.
- **A guard class is looked up everywhere**, and one that is not a provider is built once, with DI from
  the module `moduleRef` belongs to. A request-scoped guard gets the request.
- **Test it with no port:** `adapter.fetch(path, { remoteAddress })` drives a guard reading `req.ip`.

### The jobs UI, with no module

`jobsUi()` from `@bunnery/ui/jobs` is a @bunnery/common router, so it mounts on the adapter, beside
the API. One `guardsAuthorize(...)` value fits the UI's `authorize` as well; a guard reads the UI's
`{ asset, path }` with `jobsApiContextOf<JobsUiAuthorizeContext>(context)`, since its bundle holds no
data and is usually left public.

```ts
const adapter = new BunHttpAdapter();
const app = await NestFactory.create(AppModule, adapter); // AppModule imports BunJobsModule and BunJobsApiModule
const ui = jobsUi({
  api: app.get(BUN_JOBS_API),
  basePath: "/admin/jobs-ui",
  authorize: guardsAuthorize(app.get(ModuleRef), [SessionGuard]),
});
adapter.use(ui.basePath, ui.router);
await app.init();
```

The UI must not sit at or under the API's `basePath`; `jobsUi()` throws a `ConfigError`. Nest's
pipeline and `setGlobalPrefix` do not run for its routes. Demonstrated in
[`mount.ts`](https://github.com/bunnery/bunnery/blob/develop/examples/nest/06-jobs-ui/mount.ts).

### Mounting, injection and shutdown

The module does the three things you would otherwise do by hand, each in the
lifecycle hook where it is safe:

| Hook | What it does | Why there |
|---|---|---|
| `onModuleInit` | mounts the router at `basePath` | controllers are registered before init hooks and Nest's not-found and error handling after them, so the prefix lands ahead of the catch-alls |
| `onApplicationBootstrap` | attaches the live-events socket | runs after `useWebSocketAdapter()`, so the socket is never bound to an adapter about to be replaced |
| `beforeApplicationShutdown` | closes the API | `dispose()` stops the HTTP server between the two shutdown hooks, so closing here is what lets clients see a `1001` "going away" instead of a `1006` abnormal close |

So the routes exist only after `app.init()` (or `app.listen()`): a socket-free
`adapter.fetch()` before it answers 404.

`close()` releases what the API opened — its sessions, its event notifier and
a dedicated socket server — and never the `BunJobs`, queues, runners or driver
you passed in. The application must have this package's `BunHttpAdapter`; with
any other the module throws a `TypeError` naming what it expected and what it
got.

### Sharing the server with gateways

The socket rides on the HTTP server by default, next to any
`@WebSocketGateway`. A gateway whose namespace is `"/*"` matches **every** path
below it, the socket's included, so the two overlap:

- **Connections this API upgrades are marked**, as
  `ws.data.custom.bunJobsApi === true`. The API ignores every connection
  without that mark — for messages *and* for close and drain bookkeeping — so a
  gateway's clients can neither drive a session nor move the API's counters or
  connection-cap slots.
- **A catch-all gateway still sees the API's connections**, and they arrive
  carrying the mark. That is the overlap's remaining half: filter on
  `client.data.custom?.bunJobsApi` in the gateway if it should ignore them.
- **`attach()` throws `ConfigError`** when a WebSocket route already covers the
  socket's path. Both are middleware on one router and whichever upgrades first
  ends the request, so a catch-all bound first would leave the socket
  permanently unreachable; the module reports it at bootstrap instead.
- **Order against `useWebSocketAdapter()` does not matter.** The serving
  `BunWebSocket` is resolved when a client upgrades, not when it is attached,
  so an adapter installed later is still the one that dispatches `open`,
  `message` and `close`.
- **Or avoid the overlap entirely** with `websocket: { port }`, which serves
  the socket on a server of its own.

### Watching a jobs API's live events: `BunJobsLiveModule`

Another service, a worker app or an ops tool can watch a jobs API's live
events with `connectJobsLive()` of `@bunnery/jobs/api/contract`, the client
the jobs console uses. `BunJobsLiveModule` makes it a module, and
`@OnJobsLiveEvent()` turns provider methods into its subscriptions:

```ts
import type { EventWire } from "@bunnery/jobs/api/contract";
import { jobsLiveChannels } from "@bunnery/jobs/api/contract";
import { BunJobsLiveModule, InjectJobsLive, OnJobsLiveEvent } from "@bunnery/nest/jobs";

@Injectable()
class FailureAlerts {
  @OnJobsLiveEvent([jobsLiveChannels.queue("emails")], { events: ["failed"] })
  failed(event: Extract<EventWire, { type: "failed" }>) {
    this.pager.send(`${event.id} failed: ${event.payload.error.message}`);
  }
}

@Module({
  imports: [
    BunJobsLiveModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        url: config.getOrThrow("JOBS_LIVE_URL"),
        createSocket: (url, protocols) =>
          new WebSocket(url, { protocols, headers: { authorization: `Bearer ${config.getOrThrow("JOBS_TOKEN")}` } }),
      }),
    }),
  ],
  providers: [FailureAlerts],
})
export class AppModule {}
```

- **`forRoot(options)` / `forRootAsync({ imports, inject, useFactory, global })`**
  take `connectJobsLive()`'s options (`url`, `encryptor`, `createSocket`,
  `resumeFrom`, …), and `global: true` provides the client to every module.
- **`@InjectJobsLive()`** injects the `JobsLive` client, for `snapshot()`,
  `position()`, `subscribe()` or an `events()` loop of your own.
- **It connects at `onApplicationBootstrap`**, after subscribing every
  decorated method, so the subscriptions go out with the first connection
  and a `resumeFrom` covers them. Until then the client reads `closed` with
  no `reason`. It closes in `beforeApplicationShutdown`.
- **`@OnJobsLiveEvent(channels, { events })`** belongs on a singleton
  provider: on a controller, or a request-scoped or transient provider, the
  boot fails naming it. `events` narrows the method's event.
- **A method that throws or rejects is logged** (`BunJobsLiveModule`'s
  logger, at `error`), and the other methods and the socket go on. A gap
  (events that may be missing) and a channel the server refused are only
  logged, as warnings, for a decorated method. A provider that must refetch
  after a gap subscribes itself, through `@InjectJobsLive()`, with `onGap`:

  ```ts
  @Injectable()
  class FailureCounts implements OnModuleInit {
    constructor(@InjectJobsLive() private readonly live: JobsLive) {}

    onModuleInit() {
      this.live.subscribe([jobsLiveChannels.queue("emails")], {
        events: ["failed"],
        onEvent: () => this.count++,
        onGap: () => void this.refetch(), // read the failed jobs over HTTP
      });
    }
  }
  ```

  Subscribed before bootstrap, it goes out with the decorated methods'
  subscriptions on the first connection; its `ready` settles once the
  server holds it.

### Installing @bunnery/jobs is what makes the subpath compile

`@bunnery/jobs` is an *optional* peer, and only the `./jobs` subpath's
declarations import it. In a project with @bunnery/jobs not installed:

| Import | `skipLibCheck: false` | `skipLibCheck: true` |
|---|---|---|
| `@bunnery/nest` (the barrel) | **0 errors** | **0 errors** |
| `@bunnery/nest/jobs` | **2 × `TS2307`**, "Cannot find module `@bunnery/jobs`", in `dts/jobs/*.d.ts` | no error, but `JobsApi`, `JobsApiConfig` and the options' `jobs` are silently `any` |

At runtime the subpath fails with "Cannot find module
`@bunnery/jobs`", and the barrel loads. Installing
`@bunnery/jobs` makes the subpath type-check and load. The import
path resolves either way — `@bunnery/nest/jobs` and
`@bunnery/nest/lib/jobs` are both exports of this package — so the
failure is the missing peer, not a bad specifier. The barrel's 0 is the point
of the split: no entry other than the jobs subpaths (`./jobs`,
`./jobs/testing`, `./jobs/terminus` and their `./lib/...` spellings) reaches a
declaration that imports @bunnery/jobs.

## The cache module

[`@bunnery/cache`](https://github.com/bunnery/bunnery/blob/develop/packages/cache/README.md)'s
caches, provided to a Nest application by a module, with caching decorators
for service methods and an interceptor caching routes' responses. It lives on
its own entry point,
**`@bunnery/nest/cache`**, never in the barrel, and needs
`@bunnery/cache` installed (an optional peer):

```ts
import { memoryDriver, sqliteDriver } from "@bunnery/cache";
import { BunCacheModule, Cacheable, CacheEvict, InjectCache } from "@bunnery/nest/cache";
import type { Cache } from "@bunnery/nest/cache";

@Module({
  imports: [
    BunCacheModule.forRoot({ driver: memoryDriver(), ttl: 60_000, isGlobal: true }),
    BunCacheModule.forRootAsync({
      name: "reports",
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({ driver: sqliteDriver({ path: config.get("CACHE_DB") }) }),
    }),
  ],
})
export class AppModule {}

@Injectable()
export class UsersService {
  constructor(@InjectCache() private readonly cache: Cache) {}

  @Cacheable({ key: (id: number) => `user:${id}`, ttl: 60_000, tags: (id) => [`user:${id}`] })
  async findUser(id: number): Promise<User> { … }

  @CacheEvict({ tags: (id: number) => [`user:${id}`] })
  async updateUser(id: number, patch: Partial<User>): Promise<User> { … }
}
```

**Staying on `@nestjs/cache-manager` for now?** @bunnery/cache's
`toKeyvStore(cache)` (`@bunnery/cache/keyv`) is a Keyv store, so
`CacheModule.register({ stores: [toKeyvStore(cache)] })` puts any @bunnery/cache
driver under `CACHE_MANAGER` without this module — with `keyv` pinned to
5.6.0, and without tags, the stale windows or cross-process locks. See @bunnery/cache's
[Keyv and `@nestjs/cache-manager`](https://github.com/bunnery/bunnery/blob/develop/packages/cache/README.md#keyv-and-nestjscache-manager).

### Modules, names and shutdown

- **`forRoot(options)`** takes `createCache`'s options (the module creates the
  cache) or `{ cache }`, a cache made elsewhere, plus `name` and `isGlobal`.
  **`forRootAsync({ name?, isGlobal?, imports?, inject?, useFactory })`**
  builds the same from a factory, sync or async.
- **The default cache** (no `name`) is provided under `BUN_CACHE` and injected
  with `@InjectCache()`; its options under `BUN_CACHE_OPTIONS`. **A named
  cache** is provided under `getCacheToken(name)` and injected with
  `@InjectCache(name)`. Both tokens are exported from the module; `isGlobal`
  makes them injectable everywhere without importing it.
- **One cache per name per application.** The decorators find caches by name
  across the whole application, so a second module registering the same name
  fails the bootstrap.
- **The module closes only what it created**, at `onApplicationShutdown`; a
  cache passed in as `{ cache }` is yours to close. It closes there, not at
  `onModuleDestroy`, because `app.close()` runs
  `onModuleDestroy → beforeApplicationShutdown → dispose() → onApplicationShutdown`,
  and `dispose()` is where the HTTP server drains the requests still in
  flight, which may still use the cache.

### `@Cacheable`, `@CachePut`, `@CacheEvict`

Spring's names and semantics, on service methods:

| Decorator | What it does |
|---|---|
| `@Cacheable(options?)` | returns the cached value for the key, or runs the method through the cache's `getOrSet` and stores its result. Concurrent calls with one key share one run (single-flight), and `getOrSet`'s options apply: `ttl`, `staleWhileRevalidate`, `staleIfError`, `lock`, `softTimeout`, `hardTimeout`, `refreshAhead`, `cacheUndefined`, … |
| `@CachePut(options?)` | always runs the method, then stores its result (`set`'s options: `ttl`, `tags`, …) |
| `@CacheEvict(options)` | after the method succeeded, deletes `key`, invalidates `tags`, or with `all: true` clears the cache's namespace; `beforeInvocation: true` evicts before it runs, so a method that throws still evicts. It needs at least one of `key`, `tags` and `all` |

Every decorator takes `key`, `cache` (a cache's `name`; the default cache
otherwise) and `condition(...args)`, which decides before the method runs
whether to use the cache at all. `@Cacheable` and `@CachePut` also take
`unless(result, ...args)`, which decides after it ran whether **not** to store
the result. `tags` is an array or a function of the arguments.

**Keys.**

- **A function** of the method's arguments. Its parameter types are checked
  against the method's: `key: (id: string) => …` on a method taking a
  `number` is a compile error. The other function options (`tags`,
  `condition`, `unless`) are typed from the same parameters, so annotate
  `key` and leave them bare.
- **A template**, positional: `"orgs:{0}:page:{1.page}"` reads the first
  argument and the second's `page`; `{{` and `}}` write a brace. Parameter
  names are not available at run time, so `{id}` is refused when the class is
  defined. A placeholder that is out of range, `undefined`, or an object
  throws on the call, rather than letting calls share a key.
- **The default**, with no `key`: `ClassName.method:` plus a SHA-256 of the
  arguments, serialised with plain objects' keys sorted. A `Map` or a `Set` is
  serialised in insertion order, which is not stable: pass `key` when the
  arguments are such objects.

**What gets cached.**

| The method… | `@Cacheable` | `@CachePut` |
|---|---|---|
| resolves a value | stored, returned | stored, returned |
| resolves `null` | stored (`null` is a value) | stored |
| resolves `undefined` | not stored (a miss reads as `undefined`), unless `cacheUndefined` | the key is **deleted**, so a later read answers what the method returned |
| resolves, and `unless` says `true` | not stored; the result still reaches every caller sharing the run | not stored; the entry already there is left |
| throws | every caller sharing the run gets the error, nothing is stored, and the next call runs again; inside `staleIfError`, the stale value is served instead | nothing is stored; the error is rethrown |

`@CachePut` computes its key and tags **after** the method ran, so a key read
from an argument the method fills in (an assigned id) sees it.

**Typing.** Only methods returning a `Promise` type-check: a cached value can
only come back asynchronously, and the wrapper always returns one.

**How a method finds its cache.** Decorators run when the class is defined,
before any container exists, so the wrapper looks its cache up on each call:
from the instance (`this`) to the application that created it, then by name.
Two applications in one process (two test apps, an HTTP app beside a
microservice) never share a cache through one class. A request-scoped or
transient provider is matched by its class. Where the cache cannot be found
the call throws **`CacheNotReadyError`** (with `cacheName` and `method`),
saying why: called before `app.init()` (from a constructor or a provider
factory), on an instance made with `new`, after the application closed,
without its `this`, or naming a cache no module registered.

**Not supported:**

- static methods: decorating one throws when the class is defined;
- controller handlers: a handler's return value is not the response, and
  [the cache interceptor](#the-cache-interceptor) is the tool for routes;
- standard (TC39) decorators: like Nest's own, these are
  `experimentalDecorators` decorators.

The wrapper keeps the method's name, length and `reflect-metadata` entries,
so Nest decorators applied before it (below it in the source) still read
their metadata.

### The cache interceptor

`BunCacheInterceptor` caches a route's **responses**. It runs
[`@bunnery/cache/http`](https://github.com/bunnery/bunnery/blob/develop/packages/cache/README.md)'s
`cacheResponse()` inside Nest's pipeline, on the route's own `BunRequest` and
`BunResponse`, so it is the same response cache as on a router — keys,
`Vary` variants, the refuse-to-store rules, `ETag` and `304`, `Age`,
`X-Cache`, coalescing, hit-for-miss, stale-while-revalidate, stale-if-error,
`HEAD` and the invalidation of unsafe methods — with one difference that is
the reason it exists: it runs **after Nest's guards**. Router middleware runs
before them, so a route behind a guard is cached here.

```ts
import { BunCacheInterceptor, CacheKey, CacheTags, CacheTTL, NoCache } from "@bunnery/nest/cache";

@UseGuards(AuthGuard)
@UseInterceptors(BunCacheInterceptor)
@CacheTTL(30_000)
@Controller("posts")
export class PostsController {
  @CacheTags("posts")
  @Get()
  list(@Query("page") page = "1") { … }       // one entry per query string

  @CacheKey((ctx) => `post:${ctx.switchToHttp().getRequest().params.id}`)
  @CacheTTL(async (ctx) => (await isHot(ctx)) ? 5_000 : 60_000)
  @Get(":id")
  one(@Param("id") id: string) { … }

  @NoCache()
  @Get("drafts")
  drafts() { … }

  @Post()
  create(@Body() body: NewPost) { … }          // a 2xx drops the cached GET /posts
}
```

| Decorator | What it sets (on a handler, or a controller; the handler's wins) |
|---|---|
| `@CacheKey(key)` | the key, a string or a function of the `ExecutionContext`, in place of the path, the query and `varyBy` (the response's own `Vary` still applies). A key also lets a request carrying `Authorization` or a `Cookie` be stored: it is taken to cover the requester's identity, so put the user in the key on a per-user route |
| `@CacheTTL(ms)` | how long an answer stays fresh, in **ms**: a number, or a function of the `ExecutionContext`, sync or async. It overrides the freshness headers and the cache's TTL, not the refusals (`no-store`, `private`). `0` stores nothing |
| `@CacheTags(...tags)` | tags for the stored answers, strings or one function of the `ExecutionContext`, beside the path's own tag; `addCacheTags(res, …)` from `@bunnery/cache/http` adds more from the handler. `cache.invalidateTags([tag])` drops them |
| `@NoCache()` | leaves the route out: no read, no store, no invalidation |

**Options.** `BunCacheInterceptor.with(options)` makes an interceptor class
with `cacheResponse()`'s options (`ttl`, `varyBy`, `ignoreCookies`, `query`,
`host`, `bypass`, `statusHeader`, `honorRequest`, `allowSetCookie`,
`statuses`, `omitHeaders`,
`invalidateOnUnsafe`, `coalesce`, `uncacheableTtl`, `etag`,
`staleWhileRevalidate`, `staleIfError`, `hardTimeout`, `streams`, `revalidate`)
plus `cache`, a cache's `name` (the default cache otherwise). They are checked
when the class is made. Three defaults differ from `cacheResponse()`'s:

- **`ttl`** is `"headers-or-cache"` (below);
- **`statuses`** is `[200, 203, 204]`, so no exception's answer is stored (a
  `NotFoundException`'s 404 included);
- **`revalidate`** is the application's HTTP adapter, whose socket-free
  `fetch()` replays a stale-while-revalidate refresh through Nest's whole
  pipeline. `false` turns the replay off: a stale entry is answered once and
  the next request refreshes it.

`ttl` defaults to `"headers-or-cache"`: without `@CacheTTL` (or
`with({ ttl })`), an answer's own `Cache-Control`/`Expires` lifetime is
used — `@Header("Cache-Control", "max-age=60")` or @bunnery/common's
`cacheControl()` — and when it has none, the cache's own TTL
(`BunCacheModule.forRoot({ ttl })`, `createCache`'s; with none set, no
expiry), as `@nestjs/cache-manager`'s interceptor falls back to its store's.
The refusals apply either way: `no-store`, `private`, a cookie, `statuses`.
`with({ ttl: "headers" })` stores only what the headers give a lifetime.

```ts
@UseInterceptors(BunCacheInterceptor.with({ cache: "pages", varyBy: ["accept-language"], staleWhileRevalidate: 60_000 }))
```

**How it fits Nest's pipeline.**

- **A hit** answers from the cache before the handler: the pipes, the handler
  and every interceptor **inside** this one do not run. Interceptors outside
  it see the value `undefined` (the response is already sent, and Nest's
  `reply()` leaves it), so a serialising or wrapping interceptor outside it
  must tolerate `undefined`. Guards run first, always.
- **What is stored is the response** — status, headers, bytes — captured
  where the answer is committed, whatever produced it: Nest's `reply()`, an
  exception filter, or a **`@Res()` handler's** own `res.json()`, which is
  therefore cached too.
- **Exceptions** are answered by Nest's filters on the same response, and are
  not stored (`statuses`). With a stale entry inside `staleIfError`, a 5xx a
  filter answers is replaced by the stale answer, `X-Cache: STALE`.
- **`@Validate`.** Written **above** `@UseInterceptors(BunCacheInterceptor)`,
  `@Validate`'s interceptor runs inside the cache's: a hit skips the request
  checks, and an invalid request can still be answered from an entry another
  request stored under the same key (a `@CacheKey` that ignores the query, say).
  Written **below** it, `@Validate` runs first: request checks on every
  request, and its response check skips a response already sent (the hit).
  Either way, an answer `@Validate` refuses is a 500 and never stored.
- **A before-write hook** (@bunnery/nest's `addBeforeWriteHook`, which `@Validate`
  uses on `@Res()`, `StreamableFile` and redirect routes) runs after the
  answer is captured; when one refuses it, the interceptor drops the path's
  stored entries, and drops them again once the write in flight lands
  (`cacheResponse`'s `invalidate()` does so), so the refused answer is never
  served from the cache — a sent file's, read back after the refusal, too.
- **Never cached**: `@Sse()` routes (passed through untouched), a
  `StreamableFile` or any streamed answer unless `streams: { buffer }` says
  so, and anything the response's `Cache-Control` refuses. A request with
  `Authorization` or a `Cookie` (a cookie session) is stored only under a
  `@CacheKey`, a `varyBy` naming that header, or an answer that allows it
  (`public`, `s-maxage`), per RFC 9111 §3.5; for a `Cookie`, also an answer
  whose `Vary` names it (`@Header("Vary", "Cookie")`), stored once per
  cookie value. Cookies named in `with({ ignoreCookies })` (`["cookie_consent",
  /^_ga/]`) do not count, and are left out of a key that varies on the
  cookie.
- **Only `GET`** is cached (and `HEAD`, from `GET`'s entry), also under a
  `@CacheKey` — `@nestjs/cache-manager` caches any method under one. A
  `POST`, `PUT`, `PATCH` or `DELETE` the interceptor sees that answers 2xx or
  3xx drops its path's entries. Only HTTP: in a microservice or a gateway the
  interceptor passes through.
- **A stale-while-revalidate replay** carries only the headers the key reads,
  and goes through the guards: behind a guard that needs credentials it is
  refused, and the entry is refreshed by the first request after the window
  instead.
- **It needs this package's `BunHttpAdapter`**: on another platform's response
  it throws.

**From `@nestjs/cache-manager`.** Its `@CacheKey()` and `@CacheTTL()` write
metadata this interceptor reads (`cache_module:cache_key`,
`cache_module:cache_ttl`) when ours are absent, so a controller moving from
its `CacheInterceptor` keeps them; `@CacheTTL()` is in ms in both.

### Idempotency keys

`BunIdempotencyInterceptor` and `@Idempotent()` make a route safe to retry:
a request carrying an `Idempotency-Key` header runs once, and a retry with
the same key gets the first response back, marked `Idempotent-Replayed:
true`, without running the handler. It is @bunnery/cache's `idempotency()`
middleware, run from inside Nest's pipeline, so every rule, option and
problem answer is the one its
[README](https://www.npmjs.com/package/@bunnery/cache#idempotency-keys)
describes.

```ts
import { BunIdempotencyInterceptor, Idempotent } from "@bunnery/nest/cache";

@Controller("payments")
@UseGuards(AuthGuard)
@UseInterceptors(BunIdempotencyInterceptor)
export class PaymentsController {
  @Post()
  @Idempotent({ scope: (req) => (req as AuthedRequest).user.id, required: true })
  create(@Body() dto: CreatePaymentDto) { … }
}
```

- **`@Idempotent(options)`** takes `idempotency()`'s options, plus `cache`,
  a cache's `name` from `BunCacheModule.forRoot` (the default cache when
  omitted). `scope` is required: whose keys these are, a function of the
  request (a user or account id), or `"global"`. A request for which it
  answers `undefined` gets `401`. On a handler or a controller; the
  handler's wins.
- **It runs after Nest's guards**, unlike a router middleware, so `scope` can
  read the user a guard authenticated.
- **The interceptor applies only where `@Idempotent()` is**, so it can be
  global (`APP_INTERCEPTOR`); any other route, and any context but HTTP,
  passes through.
- **What is kept** is the answer as it goes out: the handler's value, or an
  exception filter's answer. A 4xx is kept and replayed, a 5xx is released
  so a retry runs again.
- **The cache must lock** (memory, file, SQLite, Redis, SQL, MongoDB, …), and
  be shared between instances when the app runs several.
- A missing cache throws `CacheNotReadyError` on the route's first request.
  The other options are checked there too, by `idempotency()`.

### Installing @bunnery/cache is what makes the subpath compile

`@bunnery/cache` is an *optional* peer, and only the `./cache`
subpath's declarations import it. The barrel never reaches it:
`@bunnery/nest` type-checks and loads in a project without @bunnery/cache
installed, and no entry other than `./cache` (and `./lib/cache`) reaches a
declaration that imports it. At
runtime the subpath fails with "Cannot find module `@bunnery/cache`",
while `@bunnery/nest/lib/cache/tokens` and `…/lib/cache/errors`,
which import nothing, load without it.

## Throttling

Two layers, which can be used together:

- **The adapter's `throttle` option** is @bunnery/common's `throttle()`
  middleware, run ahead of everything: every route, Nest middleware, every
  guard and the not-found handler, so a burst of 404s counts too. One budget
  per client across the application, refused with @bunnery/common's `429`
  problem document before Nest sees the request. Nest's decorators do not
  reach it. See @bunnery/common's
  [Throttling](https://github.com/bunnery/bunnery/blob/develop/packages/common/README.md#throttling).
- **`BunThrottlerModule` and `BunThrottlerGuard`** are
  [`@nestjs/throttler`](https://github.com/nestjs/throttler) 6's API over
  the same `throttle()`: named throttlers counted **per route per client**,
  `@Throttle()` and `@SkipThrottle()` on controllers and routes, a
  `ThrottlerException` (`429`) through Nest's exception layer, and any
  @bunnery/common `ThrottleStore` (memory by default, Redis or SQL through
  @bunnery/cache).

```ts
import {
  BunHttpAdapter,
  BunThrottlerGuard,
  BunThrottlerModule,
  minutes,
  SkipThrottle,
  Throttle,
} from "@bunnery/nest";
import { Controller, Get, Module, Post } from "@nestjs/common";
import { APP_GUARD, NestFactory } from "@nestjs/core";

@Controller("auth")
class AuthController {
  // Two limits on one route, each keyed its own way.
  @Throttle({
    account: { limit: 10, ttl: "1m", getTracker: (req) => `${req.clientAddress}|${req.body?.email}` },
    address: { limit: 30, ttl: minutes(1) },
  })
  @Post("sign-in")
  signIn() {}

  @SkipThrottle()
  @Get("health")
  health() {}
}

@Module({
  imports: [BunThrottlerModule.forRoot({ throttlers: [{ limit: 600, ttl: "1m" }] })],
  controllers: [AuthController],
  providers: [{ provide: APP_GUARD, useClass: BunThrottlerGuard }],
})
class AppModule {}

const app = await NestFactory.create(
  AppModule,
  // Optional: a coarse limit on everything, 404s included, ahead of Nest.
  new BunHttpAdapter(0, { throttle: { limit: 3000, window: "1m" } }),
);
```

### Module options

`BunThrottlerModule.forRoot(options)` takes `{ throttlers, ...options }` or
a bare array of throttlers; `forRootAsync({ imports, useFactory, inject })`,
`({ useClass })` or `({ useExisting })` (a `BunThrottlerOptionsFactory`)
builds them while the application boots. The module is global. Options are
checked at boot: a bad one fails it with a `ConfigError`.

| Option | Default | Description |
|---|---|---|
| `throttlers` | (required) | The named throttlers: `{ name?, limit, ttl, allowSubSecond?, skipIf?, ignoreUserAgents?, getTracker?, generateKey?, algorithm?, headers?, skipSuccessfulRequests?, skipFailedRequests? }`. `name` defaults to `"default"`; `limit` and `ttl` may be functions of the `ExecutionContext`. |
| `ttl` (per throttler) | (required) | A duration: `"1m"`, `"30s"`, `{ minutes: 1 }`, `seconds(60)`. **Never a bare number** (a type error and a boot error), and under a second only with `allowSubSecond: true`. |
| `skipIf` | none | `(context) => boolean \| Promise<boolean>`: requests it answers `true` for are not counted. On a throttler it applies to that throttler only; on the module, to every throttler without its own. |
| `ignoreUserAgents` | none | `RegExp[]`: matching `User-Agent`s are not counted (a throttler's list wins over the module's). |
| `getTracker` | the address | `(req, context) => string`: who a request counts against. Default `req.clientAddress` (the client `req.ip` names, normalised, never a malformed forwarded entry; the same tracker `req.ip` gave before 3.3 wherever that is an address), an IPv6 address reduced to `ipv6SubnetPrefix`, `"unknown"` without one. Per throttler, per module, per `@Throttle()`, or by overriding the guard's `getTracker()`. |
| `generateKey` | per route, hashed | `(context, tracker, name) => string`: the counter key. Default SHA-256 of controller, handler, throttler and tracker, as `@nestjs/throttler`: one count per route per client, and no address or account in the store's keys. |
| `ipv6SubnetPrefix` | `56` | The IPv6 prefix the default tracker keeps; `false` keeps the whole address. |
| `store` | one memory store | Any @bunnery/common `ThrottleStore`. Every guard of the module shares it. `cacheThrottleStore(cache)` from `@bunnery/nest/cache` holds a limit across processes and instances. |
| `algorithm` | `"sliding-window"` | `"sliding-window"`, `"fixed-window"` or `"gcra"` (@bunnery/common's), per module or per throttler. |
| `skipSuccessfulRequests`, `skipFailedRequests` | `false` | express-rate-limit's (@bunnery/common's `throttle()` options): once the response is sent, a successful (or a failed) request is given back, so only failures (or only successes) count: `@Throttle({ default: { skipSuccessfulRequests: true } })` on a login route counts failed logins alone. Per module, per throttler and per `@Throttle()`. A refusal is a `429`, so `skipFailedRequests` gives it back too. `@nestjs/throttler` has neither. |
| `requestWasSuccessful` | `res.statusCode < 400` | `(req, res) => boolean`: what the two options above call success, read once Nest has answered (an exception counts by the status it was answered with). |
| `headers` | `false` | `"legacy"` sends `@nestjs/throttler`'s `X-RateLimit-Limit`/`-Remaining`/`-Reset` (suffixed `-<name>` for a throttler not named `default`, with `Retry-After-<name>` on a refusal); `"ietf"` or `true` the IETF draft's `RateLimit-Policy`/`RateLimit`; `"both"`. A `429` always carries `Retry-After`: the longest wait among the throttlers that refused. |
| `failMode` | `"open"` | When the store fails: `"open"` lets requests through (with a warning at most every 10 s), `"closed"` answers `503` (`ServiceUnavailableException`), a `ThrottleStore` counts in that store instead. |
| `errorMessage` | `"ThrottlerException: Too Many Requests"` | The exception's message, or `(context, detail) => string`; `detail` is a `BunThrottlerLimitDetail` (`name`, `limit`, `ttl`, `tracker`, `totalHits`, `timeToBlockExpire`, …). |
| `logLimited` | `false` | `true` (or a Nest log level) logs one line per refusal naming the controller, handler, throttler and limit, never the tracker. |
| `prefix` | `"throttler"` | The namespace of the store keys. |
| `guardCheck` | `"error"` | The boot check below: `"error"` logs, `"throw"` fails the boot, `false` skips it. |
| `globalGuard` | `false` | Installs `BunThrottlerGuard` as an `APP_GUARD` from the module itself. Off by default, as global guards run in the order modules provide them. For `forRootAsync`, give it beside `useFactory`. |

### `@Throttle()` and `@SkipThrottle()`

- `@Throttle({ name: { limit?, ttl?, getTracker?, generateKey? } })` on a
  controller or a route overrides the named module throttler's fields there,
  each field separately; the route's win over its controller's.
- A name the module does **not** define declares a throttler for those routes
  only, which then needs both `limit` and `ttl` (on the route, its
  controller, or between the two); the boot fails otherwise, naming the
  route. Two such names give a route two limits with their own trackers, as
  the sign-in route above.
- `@SkipThrottle()` skips the throttler named `default` only, not every
  throttler; `@SkipThrottle({ burst: true })` skips `burst`;
  `@SkipThrottle({ default: false })` on a route re-enables what its
  controller skipped.
- To **replace** the default throttler on a route rather than add to it,
  skip it and declare another:
  `@SkipThrottle() @Throttle({ strict: { limit: 5, ttl: "1m" } })`.

Each throttler not skipped counts the request, in parallel, and a request
is refused when any of them refuses; a refused request counts against all of
them (@bunnery/common's count-then-check).

### The guard

`BunThrottlerGuard` counts only HTTP requests (`context.getType() ===
"http"`); a gateway or microservice context passes. Install it as an
`APP_GUARD`, with `@UseGuards(BunThrottlerGuard)` on a controller or route,
with `app.useGlobalGuards(new BunThrottlerGuard(app.get(BunThrottlerService)))`,
or with `forRoot({ globalGuard: true })`.

Subclass it to change a step, as with `ThrottlerGuard`: `getTracker(req,
context)`, `generateKey(context, tracker, name)`, `shouldSkip(context)`,
`getErrorMessage(context, detail)` and `throwThrottlingException(context,
detail)` are `protected`. Its one constructor dependency is declared
explicitly (`@Inject(BunThrottlerService)`, applied by call), never read from
emitted `design:paramtypes`, so a subclass without a constructor of its own
resolves under any compiler settings. A subclass that declares a constructor
declares its parameter the same way:

```ts
@Injectable()
class ByUserGuard extends BunThrottlerGuard {
  constructor(@Inject(BunThrottlerService) service: BunThrottlerService) {
    super(service);
  }

  protected override getTracker(req: BunRequest) {
    return Promise.resolve(String(req.headers["x-user-id"] ?? req.ip));
  }
}
```

**The boot check.** Importing the module throttles nothing by itself. Once
the application has booted, the module looks for a `BunThrottlerGuard` (or a
subclass) among the global guards (`APP_GUARD` and `useGlobalGuards()`, read
from Nest's application config, the same on Nest 11 and 12) and in every
controller's and route's `@UseGuards()`, and logs an error when there is
none (`guardCheck: "throw"` fails the boot instead). It also works out every
route's throttlers then, so a misconfigured `@Throttle()` fails the boot
rather than its first request. Applications without an HTTP adapter are not
checked.

**At run time**, `BunThrottlerService` (injectable anywhere) changes a
module throttler for every guard from the next request:
`service.update("default", { limit: 1200 })`. Counts carry over a limit
change; a `ttl` change starts fresh counts.

### A shared store

```ts
import { createCache, redisDriver } from "@bunnery/cache";
import { cacheThrottleStore } from "@bunnery/nest/cache";

const cache = createCache({ driver: redisDriver({ url: Bun.env.REDIS_URL }) });
BunThrottlerModule.forRoot({ throttlers: [{ limit: 600, ttl: "1m" }], store: cacheThrottleStore(cache) });
```

`cacheThrottleStore` is re-exported from the `./cache` subpath, where
@bunnery/nest's optional dependency on @bunnery/cache starts; `BunThrottlerModule`
itself is in the package root and never reaches @bunnery/cache.

### Migrating from `@nestjs/throttler`

| `@nestjs/throttler` 6 | @bunnery/nest |
|---|---|
| `ThrottlerModule.forRoot({ throttlers })`, `forRootAsync(...)` | `BunThrottlerModule.forRoot(...)`, `forRootAsync(...)`: same shapes (object or array, `useFactory`/`useClass`/`useExisting`) |
| `ThrottlerGuard` as `APP_GUARD` | `BunThrottlerGuard`, same overridable methods |
| `@Throttle({ default: { limit, ttl } })`, `@SkipThrottle()`, `@SkipThrottle({ name: false })` | the same, same precedence (route over controller, field by field) |
| `seconds()`, `minutes()`, `hours()`, `days()`, `weeks()` | the same names; they return a duration object (`{ seconds: 60 }`), not milliseconds, so `ttl: seconds(60)` migrates unchanged |
| `ttl: 60000` (milliseconds) | **refused**: write `"1m"` or `seconds(60)`. A bare number is ambiguous; `ttl: 60` meant 60 ms there, which turns throttling off |
| `ThrottlerException`, its message and `errorMessage` | the same (`429`, `"ThrottlerException: Too Many Requests"`); `errorMessage`'s detail is `BunThrottlerLimitDetail` |
| `getTracker`, `generateKey`, `skipIf`, `ignoreUserAgents` | the same, module-wide or per throttler; `getTracker` also per `@Throttle()` |
| `X-RateLimit-*` headers on by default (`setHeaders`) | **off by default**: `headers: "legacy"` sends the same headers and suffixes; `setHeaders` is refused with that hint |
| `storage` (a `ThrottlerStorage`) | `store`: a @bunnery/common `ThrottleStore` (`memoryThrottleStore()`, `cacheThrottleStore(cache)` for Redis/SQL); `storage` is refused with that hint |
| fixed windows | **sliding window** by default (no double burst across a window edge); `algorithm: "fixed-window"` counts as `@nestjs/throttler` does |
| `blockDuration` | **not supported** yet: a refused client is refused only until its count falls back under the limit; refused at boot |
| throttlers checked in `ttl` order, stopping at the first that blocks | every throttler counts the request, and a **refused request counts** against all of them |
| `ipv6SubnetPrefix` default `64` | default `56` (@bunnery/common's, express-rate-limit 8's) |
| `@Throttle()` with an unknown name: ignored | declares a throttler for those routes (needs `limit` and `ttl`) |
| a forgotten guard throttles nothing, silently | the boot check logs an error (`guardCheck`) |
| `InjectThrottlerOptions()`, `InjectThrottlerStorage()` | `@Inject(BUN_THROTTLER_OPTIONS)`, and `BunThrottlerService` (its `store`, `throttlers`, `update()`) |

## Request defence: `SecurityModule`

`@bunnery/nest/security` puts
[`@bunnery/security`](../security/README.md) on a Nest
application served by `BunHttpAdapter`.
@bunnery/security is an optional peer: install it to use this subpath.

```ts
import { SecurityModule, SecurityProfile, SkipSecurity, InjectSecurity, RequireCaptcha } from "@bunnery/nest/security";

@Module({
  imports: [
    SecurityModule.forRoot({
      policy,                                            // bun-security's policy
      identify: (req: BunRequest) => ({ user: sessionUser(req.cookies.sid) }),
    }),
  ],
})
export class AppModule {}

@Controller()
export class AuthController {
  @Post("login") @SecurityProfile("login") login() {}
  @Post("hooks/stripe") @SecurityProfile("webhook", { crossSite: true }) hook() {}
  @Get("health") @SkipSecurity() health() {}
}
```

The engine runs in the same three stages as @bunnery/common's `installSecurity`:

- **The early stage**, on the adapter's `addBeforeReadHook`, before the
  request is read: in-flight limits, client identity, the lists' address
  entries, address bans, the request's shape, honeypots, and the limits keyed
  on the address alone. A refused request is answered (problem+json, with
  the security headers) before its body is parsed, and before any Nest
  middleware, guard or pipe runs.
- **The route stage**, `SecurityGuard`, a global guard (`APP_GUARD`) unless
  `globalGuard: false`: the route's `@SecurityProfile()` and
  `@SkipSecurity()`, the caller from `identify(req)`, the limits and counted
  rules keyed on the caller or the matched route (`"GET /users/:id"`), user
  and API-key entries and bans, canary credentials, then the CSRF check. A
  refusal is a `SecurityRefusalException`, an `HttpException` whose response
  is the same problem body (`{ type, title, status, code }`), with
  `Retry-After` and `Cache-Control: no-store` set first; an exception filter
  of the app's own can render it from its `decision`. A `challenge`, when
  the engine has a challenge flow (`challenge: challenges(...)` from
  `@bunnery/security/challenge`), is a `SecurityChallengeException`
  (still a `SecurityRefusalException`) carrying the flow's answer: for an
  API client the problem with its `challenge` descriptor, sent by Nest's
  exception layer; for a browser the challenge page under its strict CSP,
  sent by the guard itself (Nest's layer sends only JSON for an error), so
  the exception's `sent` is `true` and a filter of the app's own must leave
  the response alone. The answer to it is taken in the early stage.
  better-auth's routes under [`AuthModule`](#authentication-authmodule) are
  answered before Nest's guards, so there the module runs the same route
  stage itself, on better-auth's base path and ahead of better-auth: the
  matched route's key, its `securityProfile()` marker (the `login` profile
  `authSignInProfiles(auth)`'s router sets) and `identify(req)`, then the
  limits and the CSRF check. A refusal there is the one Nest's own
  exception layer sends for `SecurityRefusalException` (the same status,
  body and headers as on a route); exception filters of the app's own do
  not see it. A request this stage has decided is never decided, or
  counted, a second time.
- **The response stage**: a middleware the module registers while Nest builds
  the application, ahead of Nest's body parsers, middleware and routes, marks
  route-not-found (no route matched and the answer is a `404`, so Nest's own
  not-found answer counts and a route's `NotFoundException` never does) and
  puts a response transform on each response for the security headers and
  stack-trace scrubbing; an observing before-write hook reports each outcome
  to the engine once the answer is final (a stream when it ends).

`forRoot(options)` takes `createSecurity`'s options (the module creates the
engine and closes it on shutdown) or `{ security }`, an engine made
elsewhere, beside the settings: `headers` (`securityHeaders()`' options or
`false`), `csrf` (`csrf()`'s options, a guard, or `false`; on by default, for
requests carrying cookies), `scrub` (`"production"`, `"always"` or `false`),
`selfTest`, `renderBlock` (the early stage's refusal page),
`failClosedOnEngineError`, `logger`, `globalGuard` and `isGlobal` (both
`true` by default). `forRootAsync({ imports, inject, useFactory })` builds
them with injection. `@InjectSecurity()` injects the engine, for `signal()`
and `explain()` in services.

`@SkipSecurity()` skips the whole route stage on a handler or controller;
`@SkipSecurity("limit:per-user", "csrf")` lets through only refusals by
those rules, which still count. The early stage runs before routing, so a
route cannot skip it: an allow list entry exempts a client there.

**CAPTCHAs.** With `captcha: captchaProviders({ … })` in `forRoot`'s
options, `SecurityGuard` runs @bunnery/security's CAPTCHA check on each
request the route stage admitted: the policy's CAPTCHA rules, a `captcha`
decision (a list entry's, a request rule's, a CAPTCHA ban's), and the
route's `@RequireCaptcha()`. The token is read from the
`x-captcha-response` header, then from the body Nest's adapter parsed
before the guards (the provider's form field, such as
`cf-turnstile-response`, or a JSON `captchaToken`).

```ts
@Post("contact") @RequireCaptcha() contact() {}       // the first provider registered
@Post("login")
@RequireCaptcha({ provider: "recaptcha", action: "login", minScore: 0.5 })
login() {}
@Post("signup") @RequireCaptcha("signup") signup() {} // the policy's rule "signup"
```

`@RequireCaptcha()` goes on a handler or a controller (the handler's wins)
and takes what @bunnery/security's `requireCaptcha()` takes: it replaces
the policy's choice of rule on that route (the
[CAPTCHA rules](../security/README.md#captcha-rules) section says how).
A malformed argument throws a `TypeError` when the class is defined. A
provider that is not registered is a `ConfigError` on the first request,
as is a route that requires a CAPTCHA on an engine with no `captcha`.

A refusal (`403` with `captcha_required` or `captcha_failed`, `503` with
`captcha_unavailable`) is the problem with its `captcha` member, the
providers to show. The guard sends it itself, before Nest's exception
layer, so no exception filter can reshape the `code` a client's widget
acts on, and throws a `SecurityCaptchaException` (an `HttpException`)
whose `check` says what the CAPTCHA check made of the request and whose
`sent` is `true`: a filter of the app's own must leave the response
alone. On better-auth's routes under `AuthModule`, the module runs the
same check ahead of better-auth, reading the token as on any route: the
header, then the body Nest's adapter parsed (a JSON `captchaToken`), which
better-auth then reads as it was sent. A remembered pass's cookie is set on
the answer.

**Routers mounted on the adapter.** Nest's guards never run for the routes
of a router mounted with `adapter.use(path, router)`: `BunJobsApiModule`'s,
`jobsUi()`'s, a @bunnery/common router of the app's own. The module's
middleware runs the same route stage for them, ahead of the router: the
caller from `identify(req)`, the limits keyed on the caller or the matched
route, the lists, bans and canaries, the CSRF check, and the CAPTCHA check
(the token from the header; the body is not read yet). A route's
`securityProfile()` marker gives its profile, and a refusal is answered by
Nest's exception filter, as `SecurityGuard`'s is. A request is decided
once: a controller's route by `SecurityGuard`, a mounted router's here, and a
`securityMiddleware()` of the same engine inside the router passes a request
already decided. Mount a router after `NestFactory.create()` (in a module's
`onModuleInit`, or before `app.listen()`): one mounted before the module was
built sits ahead of its middleware, and the boot self-test fails naming its
routes. A route registered on the adapter directly (`adapter.get(…)`, outside
a controller and outside a mounted router) is not seen by either: put it on
a router and mount that.

**The boot self-test.** When the application bootstraps, the module sends one
marked request through the adapter (the early stage explains it, never
counts it, and the module's middleware answers it), checks that a
`SecurityGuard` is installed, globally or with `@UseGuards()`, and that no
mounted router sits ahead of the module's middleware. Any of them
failing throws a `ConfigError`, so an application whose defence is not in
the pipeline fails at start-up rather than run undefended (a pipe registered as
the `APP_GUARD`, say, raises no error of its own). `SecurityGuard` declares its
dependencies with `@Inject`, so a subclass of it injects on a cold boot
without emitted metadata. `selfTest: false` turns the self-test off.

**In a test.** `Test.createTestingModule({ imports: [AppModule] }).compile()`
builds the module before any adapter exists. The module installs its stages
when `createNestApplication(new BunHttpAdapter())` gives it the adapter, which
is still ahead of Nest's body parsers, middleware and routes, in the same
order as under `NestFactory.create()`. `app.init()` refuses with a
`ConfigError` a testing module given another adapter, or none
(`moduleRef.init()` alone). `NestFactory.create()` on another adapter is
still refused while the application is created.

The security headers and scrubbing ride on @bunnery/common's response transforms,
which predate `addBeforeWriteHook`'s ability to change a response
(bunnery#801): they reach every
answer written on the request's response (a route's, Nest's not-found and
exception answers, an early refusal), not one the adapter's own error
handling writes on a fresh response (an error in middleware or body
parsing, outside Nest's exception zone).

### Partner calls: `PartnerGuard`

Give `SecurityModule` a `partnerVerification()` (from
`@bunnery/security/partners`) as `partners`, create the app with
`rawBody: true`, and guard the partner routes with `PartnerGuard`:

```ts
import { partnerVerification } from "@bunnery/security/partners";
import { InjectPartners, Partner, PartnerGuard, PartnerRoute, SecurityModule } from "@bunnery/nest/security";

const partners = partnerVerification({ clients, token, publicOrigin, tokenEndpoint, replay });

@Module({ imports: [SecurityModule.forRoot({ policy, partners })], controllers: [OrdersController] })
export class AppModule {}

@Controller("partner")
@UseGuards(PartnerGuard)
export class OrdersController {
  @Get("orders") list(@Partner() partner: VerifiedPartner) {}
  @Post("payments") @PartnerRoute({ components: ["idempotency-key"] }) pay() {}
}

const app = await NestFactory.create(AppModule, new BunHttpAdapter(), { rawBody: true });
```

- **`PartnerGuard`** runs @bunnery/security's checks on each call (the
  token, the client, the floor, the address, the certificate binding, DPoP,
  the request signature, the replay claims). A call that passes goes on,
  and `@Partner()` is what was verified: the client, the key that signed,
  the address and how its token is bound. `@Partner()` on a route the guard
  does not cover is an error answer, never an empty partner.
- **A refusal** is answered by @bunnery/security itself, as problem+json
  with the `code` the partner acts on (`signature-missing`,
  `token-invalid`, …), and the guard's promise then stays pending: no
  exception filter can answer it in another form, and the handler never
  runs.
- **`@PartnerRoute({ components })`** on a handler or a controller (the
  handler's wins) requires more of the signatures there, besides the
  client's own components, such as `idempotency-key` or `@query`; a client
  that does not sign is refused there as `signature-components`.
- **`rawBody: true` is required.** A signed call's `Content-Digest` is
  checked over the body's exact bytes, which Nest keeps only with it, and
  start-up cannot tell whether any client signs (the clients come from your
  callback), so with `partners` set and no `rawBody: true` the module
  throws a `ConfigError` when the application bootstraps, whatever
  `selfTest` says.
- **The token endpoint** is a controller of yours. `@InjectPartners()`
  injects the module's `partners`, whose `authenticateClient(req)` answers
  the client or the refusal:

  ```ts
  @Controller("oauth")
  export class TokenController {
    constructor(@InjectPartners() private readonly partners: PartnerVerification) {}

    @Post("token") @HttpCode(200)
    async token(@Req() req: BunRequest, @Res() res: BunResponse) {
      const outcome = await this.partners.authenticateClient(req);
      if (!outcome.ok) return res.status(outcome.status).json({ error: outcome.error, error_description: outcome.description });
      res.set("cache-control", "no-store").json({ access_token: mint(outcome), token_type: outcome.tokenType });
    }
  }
  ```

- `forRootAsync()`'s factory returns `partners` with the rest. Without
  `partners`, a route `PartnerGuard` guards answers an error rather than
  let a call through.

## Authentication: `AuthModule`

`@bunnery/nest/auth` puts an app's own
[better-auth](https://www.better-auth.com) instance on a Nest application
served by `BunHttpAdapter`, through
[`@bunnery/auth`](../auth/README.md).
@bunnery/auth is an optional peer, and better-auth the app's own: install both to
use this subpath. An app that type-checks its dependencies
(`skipLibCheck: false`) adds `"DOM"` to its `lib`, because better-auth's
declarations name `HeadersInit` and `JsonWebKey`
([@bunnery/auth's README](../auth/README.md) says more); the consumer check
runs `./auth` that way (`consumerLib` on its entries), and @bunnery/nest's other
entries without it.

```ts
import { betterAuth } from "better-auth";
import type { AuthSession } from "@bunnery/auth";
import { AllowAnonymous, AuthGuard, AuthModule, CurrentUser, InjectAuth, RequireRoles, Session } from "@bunnery/nest/auth";

export const auth = betterAuth({
  database,
  emailAndPassword: { enabled: true },
  onAPIError: { throw: true },
  advanced: { ipAddress: { ipAddressHeaders: ["x-bun-auth-client-ip"] } },
});
type AppSession = AuthSession<typeof auth>;

@Module({
  imports: [AuthModule.forRoot({ auth })],
  providers: [{ provide: APP_GUARD, useClass: AuthGuard }],   // or @UseGuards(AuthGuard) per controller
})
export class AppModule {}

@Controller()
export class MeController {
  constructor(@InjectAuth() private readonly betterAuth: typeof auth) {}

  @Get("me") me(@CurrentUser() user: AppSession["user"]) { return user; }
  @Get("session") session(@Session() found: AppSession) { return found.session; }
  @Get("admin") @RequireRoles("admin") admin() { return "ok"; }
  @Get("health") @AllowAnonymous() health() { return "up"; }
}
```

- **`AuthModule.forRoot({ auth, global?, refusals? })`** mounts better-auth on its base
  path with @bunnery/auth's `mountAuth`, on the adapter's router while Nest builds
  the application. It runs ahead of Nest's body parsers, middleware, guards
  and routes, with the body and the client's address handed over intact.
  @bunnery/auth's options (`basePath`, `clientIpHeader`, `warn`, `logger`,
  `before`) are passed on to it. The module provides the instance as `AUTH`
  (`@InjectAuth()`), and is global unless `global: false`. It never changes
  the instance's configuration. An application served by another adapter is
  refused with a `ConfigError` while it is created.
  `Test.createTestingModule()` works too: it builds the module before any
  adapter exists, and better-auth is mounted when
  `createNestApplication(new BunHttpAdapter())` gives it one, still ahead of
  Nest's body parsers, middleware and routes. Then `app.init()` refuses a
  testing application given another adapter, or none.
- **`AuthModule.forRootAsync({ imports?, inject?, useFactory, global? })`** is
  the same module over an instance built from the application's own providers:
  `useFactory` gets what `inject` names and answers what `forRoot` takes
  (`{ auth }` and @bunnery/auth's options), or a promise of it. It runs once per
  application, while Nest builds it, so better-auth is mounted just as early.
  Each application in a process has its own instance (one per test file, say),
  and the providers behind it, such as a database pool, are closed by Nest's
  shutdown hooks as usual. Inject singletons: a request-scoped provider is
  refused with a `ConfigError` at start-up.

  ```ts
  AuthModule.forRootAsync({
    imports: [DatabaseModule],
    inject: [Database, AuditService],
    useFactory: (database: Database, audit: AuditService) => ({
      auth: createAuth(database.pool, audit),   // returns betterAuth({...})
    }),
  })
  ```

- **Encrypted sign-ins: `encrypted`.** `@Encrypted()` is a guard, and
  better-auth's routes are answered before Nest's guards run, so it cannot
  reach the sign-in, password and two-factor routes. `encrypted` puts
  @bunnery/encryption's `encryptedRoute()` on better-auth's base path instead,
  with the decryptor of the application's
  [`EncryptionModule`](#encrypted-requests-encryptionmodule): `true` for that
  module's defaults (`required`, `path`, `maxBytes`, `replay`), or
  `@Encrypted()`'s route options over them (`replay: false` turns the
  module's off). A plain request to better-auth is then refused with `415`
  and `code: "ENCRYPTION_REQUIRED"`, and a copy of one with `409` and
  `code: "REPLAYED"` when `replay` is set, neither with a cookie; an
  encrypted sign-in answers encrypted and sets the session cookie as usual.
  In `forRootAsync()`, `encrypted` is given beside `useFactory`, not by it.
  Without an `EncryptionModule` the module can reach (a global one, which is
  the default, or one in `forRootAsync()`'s `imports`), the application does
  not start (`ConfigError`).

  ```ts
  @Module({
    imports: [
      EncryptionModule.forRoot({ keys: process.env.ENCRYPTION_PRIVATE_KEYS!, replay: { store } }),
      AuthModule.forRoot({ auth, encrypted: true }),
    ],
  })
  export class AppModule {}
  ```

- **With `SecurityModule`.** better-auth's routes get
  [`SecurityModule`](#request-defence-securitymodule)'s route stage, which
  `SecurityGuard` cannot give them: it runs on the base path after `before`
  and `encrypted`, so `identify` reads the decrypted body, and ahead of
  better-auth. The early stage (the limits keyed on the address alone) still
  runs before the body is read, so before any decryption. Nothing to set:
  `AuthModule` finds the application's `SecurityModule`, global or not, in
  either import order. To count sign-ins per account, mark better-auth's
  sign-in routes and read the attempted username with @bunnery/auth's
  `authSignInProfiles`
  ([sign-in protection](../auth/README.md#bunnerysecurity-and-bunnerycache)):

  ```ts
  const signIn = authSignInProfiles(auth);

  @Module({
    imports: [
      SecurityModule.forRoot({ policy, secret, identify: (req: BunRequest) => signIn.identify(req) }),
      AuthModule.forRoot({ auth }),
    ],
  })
  export class AppModule {}

  const adapter = new BunHttpAdapter();
  adapter.use(signIn.router);   // the login profile's markers
  const app = await NestFactory.create(AppModule, adapter);
  ```

- **`before`** runs handlers of the app's own on better-auth's base path,
  ahead of better-auth and of `encrypted`'s `encryptedRoute()` (a rate limit
  there refuses a request before it costs a decryption). `forRootAsync()`'s
  factory can inject `DECRYPTOR` and return an `encryptedRoute()` of its
  own: `useFactory: (decryptor: Decryptor) => ({ auth, before:
  [encryptedRoute(decryptor, { replay: { store } })] })`. The module's
  WebSocket handshake lookup (below) runs ahead of both, on every path: it
  reads only the upgrade's cookies, and a gateway's upgrade never reaches
  `before`, which covers better-auth's base path alone. Mark better-auth's
  OpenAPI document with `markEncrypted()` for the typed auth client
  ([@bunnery/auth's typed client](../auth/README.md#a-typed-client)).

- **`AuthGuard`** looks the session up once per request with better-auth's
  `getSession`. It answers `401` (`UnauthorizedException`) without a session,
  and `403` (`ForbiddenException`) when `@RequireRoles(...)` is on the handler
  or its controller and the user has none of the roles. The handler's roles
  win. Roles are better-auth admin plugin's `user.role`: one, or several
  separated by commas. Apply it per controller with `@UseGuards(AuthGuard)`,
  or on every route as `APP_GUARD`, with `@AllowAnonymous()` opening a public
  route. better-auth's own routes need no exemption: they are answered
  before Nest's guards run.
- **`refusals`** on `AuthModule.forRoot()` (or returned by
  `forRootAsync()`'s factory) chooses the body of those refusals. `"nest"`,
  the default, is Nest's own: `{ message, error, statusCode }` as
  `application/json`. `"problem"` is what @bunnery/auth's `requireSession()`
  answers, as `application/problem+json` with `Cache-Control: no-store`, so a
  Nest app and a @bunnery/common app answer alike:

  ```json
  {"type":"urn:bun-auth:error:UNAUTHORIZED","title":"Unauthorized","status":401,"code":"UNAUTHORIZED","detail":"A session is required."}
  ```

  The guard throws an `UnauthorizedException` or `ForbiddenException` either
  way, so an exception filter of your own still catches it; with `"problem"`
  its `getResponse()` is that body, and Nest's default filter sends it under
  that type. Any other value fails the boot with a `ConfigError`. A
  gateway's refusal is the same for both. See
  [`21-auth/refusals.ts`](https://github.com/bunnery/bunnery/blob/develop/examples/nest/21-auth/refusals.ts).
- **`@Session()` and `@CurrentUser()`** read the session `AuthGuard` looked
  up: `{ session, user }` and the user, which you type with
  `AuthSession<typeof auth>`. On an `@AllowAnonymous()` handler they are
  `null` without a session. On a handler the guard does not cover they throw
  (a `500`): a request with no lookup is not the same as one without a
  session.
- **Pipes on `@Session()` and `@CurrentUser()`.** Both take pipes, as Nest's
  own parameter decorators do (`@CurrentUser(UserViewPipe)`), or one
  `ParamDecoratorOptions` object, `{ pipes?, schema? }`
  (`@CurrentUser({ pipes: [UserViewPipe] })`), whose pipes run on NestJS 11
  and 12 alike. Its `schema`, a Standard Schema, reaches the pipes'
  `ArgumentMetadata` on NestJS 12. NestJS 11 has nowhere to put one, so
  there the decorator throws a `TypeError` where it is applied, as the app
  loads, rather than drop it. `@Locale()` and `@Text()` take the same.
- **Gateways.** The session of a WebSocket connection is the one its
  handshake carried. It is looked up from the upgrade request as the client
  connects, once per connection, and @bunnery/common copies its user to the
  client's `data.user`. `@UseGuards(AuthGuard)` on a gateway refuses its
  messages without a session, or without a required role, with a
  `WsException` carrying `{ status, code, message }` (an `exception` event),
  and `@Session()`/`@CurrentUser()` read the handshake's session there. A
  global `APP_GUARD` reaches gateways on Nest 12 and not on Nest 11 (Nest's
  own rule), so guard a gateway explicitly.

## Encrypted requests: `EncryptionModule`

> **Preview.** No security expert outside the project has reviewed
> @bunnery/encryption yet. Don't let it be the only thing that protects
> sensitive data until then.

`@bunnery/nest/encryption` takes requests that the page encrypted with a public
key, and encrypts what they are answered with, through
[`@bunnery/encryption`](../encryption/README.md). Pipes, interceptors and
handlers see an ordinary request. @bunnery/encryption is an optional peer:
install it to use this subpath. Its README says
[what this protects, and what it does not](../encryption/README.md#what-it-protects-and-what-it-does-not).

```ts
import { Encrypted, EncryptionModule } from "@bunnery/nest/encryption";

@Module({
  imports: [EncryptionModule.forRoot({ keys: process.env.ENCRYPTION_PRIVATE_KEYS! })],
  controllers: [PaymentsController],
})
export class AppModule {}

@Controller("payments")
export class PaymentsController {
  @Post()
  @Encrypted()
  pay(@Body() body: PaymentDto) {
    return { ok: true }; // encrypted on the way out
  }
}
```

The client is
[`encryptedFetch()`](../encryption/README.md#encryptedfetchencryptor-options),
or [`encryptRoutes()`](../encryption/README.md#with-bunneryclient) on a typed
client. `bunx @bunnery/encryption keygen` makes a pair of keys.

- **`@Encrypted()`** goes on a handler, or on a controller for all its routes. On
  [a WebSocket gateway](#encrypted-gateways) it covers whole connections.
- **Once a request is opened, every answer to it is encrypted**: what the handler
  returns, what an interceptor makes of it, a pipe's `400`, an exception
  filter's answer, and Nest's own `500`.
- **A request that is refused before that** gets
  [a plain JSON body with a `code`](../encryption/README.md#encryptedroutedecryptor-options):
  a plain request, a copy, one for another route. It is written at once, and
  **no exception filter sees it**, a global one included, because the client acts
  on that `code`. To count refusals, use `setOnResponseHook()`.
- What runs before the guard answers in plain text too: middleware, guards that
  come first, and the `404` of a path without a route.

### The order of guards

`@Encrypted()` is a guard, so it runs **after global guards** and before
interceptors and pipes. Among the guards of one controller, or of one handler,
the decorator nearest to the class or the method runs first. So put
`@Encrypted()` **above** the guard that checks who is calling:

```ts
@Post()
@Encrypted()
@UseGuards(AuthGuard) // runs first: nothing is decrypted for a stranger
pay(@Body() body: PaymentDto) {}
```

- **A guard that runs first sees the encrypted request**: the body is bytes, and
  the content type is `application/vnd.bunnery.encrypted`. Its refusal is in plain
  text. The method, the address, the headers and the cookies are readable.
- **A guard that reads the body goes above `@Encrypted()`**, and then its refusal
  is encrypted. A global guard cannot read it.
- **A controller's guards run before a handler's.** With `@Encrypted()` on the
  controller and an `AuthGuard` on the handler, the request is opened first.
- **Opening a request costs the server work**, so a rate limit comes first:
  [`BunThrottlerGuard`](#throttling) or [`SecurityGuard`](#request-defence-securitymodule)
  as a global guard does.

### Options

| `EncryptionModule.forRoot()` | Type | Default | Meaning |
|---|---|---|---|
| `keys`, `audience`, `requirePostQuantum` | as `createDecryptor()` takes them | none | [The private keys, and what to accept](../encryption/README.md#decrypting) |
| `decryptor` | `Decryptor` | none | One the app made itself, in place of the three above |
| `required`, `path`, `maxBytes`, `replay` | as `encryptedRoute()` takes them | [its own](../encryption/README.md#encryptedroutedecryptor-options) | The defaults of every `@Encrypted()` |
| `socketPath` | `(data: WebSocketClientData) => string` | the path that arrived | The path that the client of [a gateway](#encrypted-gateways) called, when a proxy changes it |
| `publicKeysPath` | `string` | none | A `GET` route that answers [the public key](../encryption/README.md#serving-the-public-key), such as `"/encryption-keys"`. It is the whole path: a global prefix is not added. Middleware and CORS apply to it, guards do not |
| `global` | `boolean` | `true` | Whether other modules can use `@Encrypted()` and `@InjectDecryptor()` without importing it |

`@Encrypted({ required, path, maxBytes, replay })` sets them for one route or one
controller. Each option is looked for on the handler, then on its controller,
then on the module. `replay: false` turns off what the module set. `required:
false` anywhere while `NODE_ENV` is `production` logs one warning as the app
starts, as `encryptedRoute()` does, through Nest's logger (the application's,
from `app.useLogger()` or `NestFactory.create()`'s `logger`): see
[debugging in development](../encryption/README.md#debugging-in-development).

```ts
import { memoryReplayStore } from "@bunnery/encryption/http";

EncryptionModule.forRoot({ keys, replay: { store: memoryReplayStore() } });

@Encrypted({ maxBytes: 50 * 1024 * 1024 }) // for one route with large uploads
```

`forRootAsync({ imports?, inject?, useFactory, global? })` takes the same options
from the app's own providers. The factory runs once, while Nest builds the app.
Inject singletons: a request-scoped provider is refused.

```ts
EncryptionModule.forRootAsync({
  imports: [ConfigModule],
  inject: [ConfigService],
  useFactory: (config: ConfigService) => ({
    keys: config.getOrThrow<string>("ENCRYPTION_PRIVATE_KEYS"),
  }),
});
```

For **different keys in two parts of an app**, give the modules of each part an
`EncryptionModule` of their own, with `global: false`.

The module holds nothing that needs closing. A cache behind `replayStore(cache)`
is yours, or [`BunCacheModule`](#the-cache-module)'s, to close.

### What stays the same, and what does not

- **Pipes and [`@Validate`](#validate)** check the opened body.
- **[Upload interceptors](#file-upload-interceptors)** work, with their limits:
  over one, the error is encrypted. Over `maxBytes`, which counts the whole form,
  it is a plain `413`.
  [How large an upload may be](../encryption/README.md#how-large-an-upload-may-be)
  lists the limits in order.
- **`@Sse()`, streams and `StreamableFile`** are encrypted as they are sent. The
  browser's `EventSource` cannot decrypt: read `response.body` of
  `encryptedFetch()`.
- **`rawBody: true`** gives the opened bytes on `req.rawBody`.
- **[`BunCacheInterceptor`](#the-cache-interceptor)** keeps the plain reply on
  your server, and it is encrypted anew for each reader.
- **`compression()`** leaves encrypted replies alone.
- **Request-scoped providers** are made before the guards run. So read the body
  of the injected `REQUEST` in a method: in the constructor it is still
  encrypted.
- **A redirect's address, the status and the headers stay readable**, except
  the content type and a file's name in `Content-Disposition`, which are
  encrypted with the reply: the page reads them from the opened one
  (`response.headers.get("Content-Disposition")`), as
  [Downloading files](../encryption/README.md#downloading-files) says.
- **`If-None-Match`, `Range` and a few other request headers are removed**, as
  [`encryptedRoute()`](../encryption/README.md#encryptedroutedecryptor-options)
  does.

### The path

The client encrypts for the address it calls, and the server compares it with
the one that arrived. A global prefix, a version, a controller's path, a
`RouterModule` prefix and an app mounted under a path are all part of it, so they
need nothing. Only when **a proxy changes the path** does the app have to say what
the client called:

```ts
// The client calls /shop/payments, and the app gets /payments.
EncryptionModule.forRoot({ keys, path: (req) => `/shop${req.path}` });
```

### Single values: `@InjectDecryptor`

`@InjectDecryptor()` hands the module's decryptor to a provider, to open a value
that the page encrypted with `encryptor.encrypt()`, or to read its `stats()`. The
route has no `@Encrypted()` then. It works in an app without HTTP too. `DECRYPTOR`
is its token, for `app.get(DECRYPTOR)` and a factory's `inject`.

```ts
import type { Decryptor } from "@bunnery/encryption/server";
import { InjectDecryptor } from "@bunnery/nest/encryption";

@Injectable()
export class CardsService {
  constructor(@InjectDecryptor() private readonly decryptor: Decryptor) {}

  open(card: string) {
    return this.decryptor.decrypt(card, { purpose: "card" });
  }
}
```

### Encrypted gateways

On a gateway class, `@Encrypted()` encrypts every message of its connections, both
ways. The handlers, pipes and guards see ordinary messages:

```ts
import { Encrypted } from "@bunnery/nest/encryption";
import { MessageBody, SubscribeMessage, WebSocketGateway } from "@nestjs/websockets";

@WebSocketGateway({ path: "/support" })
@Encrypted()
export class SupportGateway {
  @SubscribeMessage("say")
  say(@MessageBody() text: string) {
    return { event: "said", data: text }; // encrypted on the way out
  }
}
```

The app uses [`BunWebSocketAdapter`](#bunwebsocketadapter), as for any gateway, and
has an `EncryptionModule`. The client is `channel()` of `@bunnery/client/channel`
with an encryptor. `bun-client generate` writes its descriptor from
[the app's AsyncAPI document](#gatewayasyncapi-an-asyncapi-document-from-gateways), with
`encrypted: true`:

```ts
import { createClient } from "@bunnery/client";
import { channel } from "@bunnery/client/channel";
import { createEncryptor } from "@bunnery/encryption";
import { channels } from "./api.gen";

const api = createClient({ baseUrl: "https://api.example.com" });
const encryptor = createEncryptor({ publicKeys: PUBLIC_KEY });
const support = channel(api, channels["/support"], { encryptor });
support.send("say", "my card is 4242");
```

It is the protocol of an
[encrypted channel](../encryption/README.md#encrypted-websocket-channels), so what
that section says holds here too:
[who may connect](../encryption/README.md#who-may-connect),
[what can go missing](../encryption/README.md#when-every-message-counts),
[what stays readable](../encryption/README.md#what-stays-readable-on-a-channel) and
[the close codes](../encryption/README.md#how-a-connection-ends).

- **`handleConnection` runs once the connection is encrypted**, so what it sends is
  encrypted as well. A client that is refused before that, such as one without an
  encryptor, is closed, and neither `handleConnection` nor `handleDisconnect` hears
  of it. No guard, pipe or handler runs for it.
- **Check who is calling [at the upgrade](#authentication-on-upgrade)**, with
  `onUpgrade`. It runs first, and refuses before anything is decrypted. Whoever
  copies somebody's first message can make `handleConnection` run, but can then say
  nothing and read nothing. So let that method act for nobody by itself. The port
  is not compared, so a copy also works at a gateway with the same path on another
  port.
- **A connection is encrypted as a whole.** On one `@SubscribeMessage()` method the
  decorator is refused at start-up. Gateways that share a path share their
  connections, so all of them have `@Encrypted()`, or none, and those that have it
  use the same keys and options. Other paths, namespaces and ports are free to
  differ.
- **A gateway never hears of a client that is not encrypted**, even when a WebSocket
  adapter of your own gives it one. Nothing is sent to such a client for the gateway,
  and the app logs it.
- **The options are few**: `socketPath`, on the module or as
  `@Encrypted({ socketPath })`. It says what the client called when a proxy
  changes the path: `socketPath: ({ path }) => "/v1" + path`. The options of a route
  (`required`, `path`, `maxBytes`, `replay`) do not apply to a gateway. The largest
  message is `wsOptions.maxPayloadLength`, as before.

**Everything that is written to such a client is encrypted, or refused:**

| What writes | What happens |
|---|---|
| A handler's return value, an Observable's values, `{ event, data }` | encrypted |
| `@Ack()`, `WsException`, a validation error, the adapter's own error packets | encrypted |
| `client.emit()`, `send()`, `sendText()`, `sendBinary()`, also in `cork()` | encrypted |
| `client.publish()`, `publishText()`, `publishBinary()` | encrypted, for each encrypted subscriber of the topic on this server |
| `server.publish()` | encrypted for each encrypted subscriber, and as it is for the others |
| `client.ping()`, `pong()` | sent without data; with data they throw a `TypeError`, as it would leave in plain text |
| `client.close(code, reason)` | the code is sent, and the reason is left out with a warning |
| Any other kind of data, such as a `Blob` | a `TypeError` |

- **A topic belongs to the server, not to a gateway.** When clients of a plain
  gateway subscribe to the same topic, `server.publish()` sends it to them in plain
  text. Give what is private a topic of its own.
- **Publishing encrypts once for each subscriber**, as each has other keys. So its
  cost grows with their number.
- **A handler of your own on the same route**, registered with `router.ws()`, gets
  the encrypted frames, and what it sends to the gateway's clients is encrypted. Your
  router can give that handler clients who are not the gateway's: those who wrote the
  path in another way, such as `/Support` or `/support/`, and those who came to
  another port of the app. Their connections are closed with `1008` and `WRONG_ROUTE`,
  and nothing is sent to them before that.
- **`client.data` is as it arrived**: the address, the headers and the cookies are
  not encrypted. Only the path, the query and the subprotocol are compared with
  what the client encrypted, and neither the host nor the port.
- **In a test**, `Test.createTestingModule(…).compile()` and then
  `createNestApplication(adapter)` work as in the app. Give the test app its
  WebSocket adapter too: `app.useWebSocketAdapter(adapter.webSocketAdapter)`.

### In an OpenAPI document and a typed client

`@Encrypted()` puts `x-bunnery-encryption` on its routes' operations, in a
document of [`@nestjs/swagger`](#openapi-with-nestjsswagger) and in one of
[`generateOpenApi()`](#typed-clients-documents-from-controllers).
`bun-client generate` writes `encrypted: true` for them in the client's manifest, and
`encryptRoutes(encryptor, { manifest })` then encrypts those calls.

A document describes a method, not a controller. So when two controllers inherit
one method and only one of them has `@Encrypted()`, the document cannot say so:
the app warns at start-up, and the route is encrypted all the same. Override the
method in one of them.

### What is refused at start-up

Each of these throws a `ConfigError` while the app is created or initialised, which
names the class and the method:

- an invalid key or option, on the module or on an `@Encrypted()`;
- **`@Encrypted()` on one message handler, or on a provider that is no gateway**. It
  covers the HTTP routes of controllers and whole gateways only, and a decorator
  that does nothing would leave you believing that those messages are encrypted;
- gateways that share their connections when only some of them are encrypted, or
  when they have different keys, other options of the module or another `socketPath`;
- an option of a route on a gateway;
- an `@Encrypted()` that your code applies after the app was created;
- an app with encrypted routes or gateways, or with `publicKeysPath`, that is not
  served by `BunHttpAdapter`, and encrypted gateways that are not served by a
  `BunWebSocketAdapter` of that app.

## Client certificates: `@bunnery/nest/mtls`

`@bunnery/nest/mtls` puts [@bunnery/common's client
certificates](../common/README.md#client-certificates-mtls) on a Nest
application: `@ClientCertificate()`, a handler parameter, and
`ClientCertificateGuard`, which refuses a request without the right
certificate. The certificate comes from one of @bunnery/common's sources, set
up on the adapter: a trusted proxy's header, or the adapter's own listener. It
needs no optional peer.

```ts
import { ClientCertificate, ClientCertificateGuard } from "@bunnery/nest/mtls";

@Controller("partner")
export class PartnerController {
  @Post("orders")
  @UseGuards(new ClientCertificateGuard({ uris: ["spiffe://example.test/billing-api"] }))
  create(@ClientCertificate() certificate: ClientCertificate) {
    return { from: certificate.uris[0] };
  }
}
```

- **`@ClientCertificate()`** is what `clientCertificate(req)` reports: a
  `ClientCertificate` (`source`, `thumbprint`, `certificate`, `uris`,
  `dnsNames`, `subject`), or `undefined` for a request without a believed one.
  It is never an unverified value. The type of the same name comes with the
  decorator, from the same import. On a context other than HTTP it is
  `undefined`.
- **`ClientCertificateGuard`** takes `requireClientCertificate()`'s options and
  matches the same way: `thumbprints` (two during a rotation, or a function
  that returns the current list, synchronously or as a promise), `uris` (URI
  subject alternative names such as SPIFFE IDs, matched exactly), or a `match`
  function of your own. Any one matching is enough. Give it as an instance,
  `@UseGuards(new ClientCertificateGuard({ thumbprints }))`, or as the class,
  `@UseGuards(ClientCertificateGuard)`, which lets any believed certificate
  through. A thumbprint that does not read as one is a `ConfigError` when the
  guard is built.
- **A refused request gets @bunnery/common's answer**, the same body
  `requireClientCertificate()` writes: `401` `application/problem+json`, with
  `Cache-Control: no-store` and the `code` the client acts on.

  | `code` | When |
  |---|---|
  | `client-certificate-required` | No believed certificate |
  | `client-certificate-unknown` | A certificate that matches none of the options |

  The guard writes this answer itself, rather than throwing an
  `HttpException`, so a route behind the guard and one behind the middleware
  answer one contract. That means **no exception filter sees the refusal**, a
  global one included, since a filter would answer it in another shape. To
  count refusals, use `setOnResponseHook()`. A `match` or a `thumbprints`
  function that throws is an ordinary error, which the exception filters
  answer (`500` without one).
- On a context other than HTTP (a gateway message, a microservice) the guard
  throws a `ConfigError` rather than letting the message through unchecked.

### Behind a proxy: `forwardedClientCertificate()`

Where a proxy or gateway terminates mTLS and forwards the certificate, register
@bunnery/common's middleware on the application before it starts. It is
ordinary @bunnery/common middleware, and `app.use()` runs it ahead of every
route:

```ts
import { forwardedClientCertificate } from "@bunnery/common/mtls";

const app = await NestFactory.create(AppModule, new BunHttpAdapter());
app.use(
  forwardedClientCertificate({
    from: "envoy",                          // or "rfc9440", "aws-alb", "gcp", "nginx", "cloudflare", "traefik", or { header, thumbprint: true }
    proxies: ["10.0.0.0/8"],               // the socket peers allowed to set it
  }),
);
await app.listen(3000);
```

The header is believed only from a socket peer in `proxies`, and removed from
every other request before Nest sees it; the presets and their options are in
[@bunnery/common's README](../common/README.md#behind-a-proxy-forwardedclientcertificate).
A malformed header from a trusted proxy is a `400`
(`client-certificate-malformed`), answered by the middleware.

### Directly on the adapter's listener: `mtls()`

`mtls()` from `@bunnery/common/mtls` gives the adapter `Bun.serve` TLS options
that require a client certificate and verify it at the handshake:

```ts
import { mtls } from "@bunnery/common/mtls";

const adapter = new BunHttpAdapter(0, {
  server: {
    tls: mtls({
      cert: Bun.file("server-fullchain.pem"),
      key: Bun.file("server.key"),
      clientCa: Bun.file("clients-ca.pem"),
    }),
  },
});
const app = await NestFactory.create(AppModule, adapter);
await app.listen(8443, "0.0.0.0");
```

A client without a certificate from that CA is refused before Nest sees
anything. A request that got through reads as `{ source: "listener",
thumbprint: undefined }`: `Bun.serve` verifies the certificate but does not
say which one it was. So a `ClientCertificateGuard` with `thumbprints` or
`uris` refuses such a request (`client-certificate-unknown`), and
`@UseGuards(ClientCertificateGuard)` with no options lets it through. Use this
mode when the CA itself is the identity.

**Rotating the listener's TLS.** `rotateListener(adapter, tls)` from
`@bunnery/common/mtls` works on this adapter as on @bunnery/common's: give
the adapter `server: { reusePort: true }`, and the call binds a second
listener with the new certificate, client CA or CRL on the same port, makes it
the adapter's server, then stops the old one as `close()` does (its in-flight
requests finish, for at most `closeDrainTimeout`, then it is closed). On
macOS and Windows Bun ignores `reusePort`, the second bind fails and the old
listener keeps serving: restart the process there. A unix socket cannot be
rotated this way either.

### Testing with client certificates

A socket-free `adapter.fetch()` takes the certificate an in-process caller
vouches for (`clientCertificate`, an `X509Certificate` or its DER), which
`@ClientCertificate()` reports with `source: "front"`, and the peer address
(`remoteAddress`) that `forwardedClientCertificate()` matches against
`proxies`:

```ts
await adapter.fetch("/partner/orders", {
  method: "POST",
  remoteAddress: "10.0.0.4",
  headers: { "x-client-cert-sha256": thumbprint },
});
```

For real handshakes, `testCa()` from `@bunnery/common/mtls/testing` makes a
throwaway CA and its server and client certificates.

## Languages: `I18nModule`

`@bunnery/nest/i18n` puts [`@bunnery/i18n`](../i18n/README.md) on a Nest
application served by `BunHttpAdapter`: each request gets its reader's
language, chosen from a cookie and the `Accept-Language` header, and a handler
takes it with `@Locale()` and its text with `@Text()`. It is @bunnery/i18n's
own `i18nMiddleware()`, so the answers carry `Content-Language` and `Vary` the
same way. @bunnery/i18n is an optional peer: install it to use this subpath.

```ts
import { createI18n, defineMessages, type LocaleText } from "@bunnery/i18n";
import { I18nModule, Locale, Text } from "@bunnery/nest/i18n";

const BASKET = defineMessages("basket", {
  items: "{count, plural, one {# item} other {# items}}",
});
const i18n = createI18n({
  catalogues: [BASKET],
  locales: ["en", "fr"],
  messages: { fr: { "basket.items": "{count, plural, one {# article} other {# articles}}" } },
});

@Controller("basket")
export class BasketController {
  @Get()
  show(@Locale() locale: string, @Text() text: LocaleText) {
    return { locale, items: text.t(BASKET.items, { count: 2 }) }; // "2 articles" for a French reader
  }
}

@Module({
  imports: [I18nModule.forRoot({ i18n, cookie: "lang" })],
  controllers: [BasketController],
})
export class AppModule {}
```

| Option | What it does |
|---|---|
| `i18n` | The `createI18n()` instance. Required. |
| `cookie` | The cookie holding the reader's stored choice, read before the header. Default: none. |
| `problems` | A catalogue of error texts by `code`: see below. Default: error answers are left as they are. |
| `global` | Whether `@InjectI18n()` works in every module without importing this one. Default `true`. |

`@InjectI18n()` (the token `I18N`) gives the instance to your own code, for
text outside a request, such as an e-mail or a job, which waits for the
language with `await i18n.ready(locale)` before `i18n.forLocale(locale)`.

`@Locale()` and `@Text()` on a request the module did not see (no
`I18nModule` in the application) throw a `TypeError`, a `500`.

Both take pipes, as Nest's own parameter decorators do
(`@Locale(LanguageNamePipe)`), or one `ParamDecoratorOptions` object,
`{ pipes?, schema? }` (`@Locale({ pipes: [LanguageNamePipe] })`), whose
pipes run on NestJS 11 and 12 alike. Its `schema`, a Standard Schema,
reaches the pipes' `ArgumentMetadata` on NestJS 12; on NestJS 11 the
decorator throws a `TypeError` where it is applied. See
[`18-i18n/param-pipes.ts`](https://github.com/bunnery/bunnery/blob/develop/examples/nest/18-i18n/param-pipes.ts).

### Error answers in the reader's language

With `problems`, the module also translates JSON error answers by their
`code`, as @bunnery/i18n's
[`translateProblems()`](../i18n/README.md#translated-error-answers) does: the
message `<code>` becomes the answer's `title` (or `error`, when it has no
`title`), `<code>_detail` its `detail`, and the answer's own members are the
message's arguments. It works on the answer as sent, so it covers whatever
wrote it: an exception that Nest's filter turned into an answer, or your own
filter. An answer whose `code` the catalogue lacks is left as it is.

```ts
const PROBLEMS = defineMessages("problems", {
  NOT_FOUND: "Not found",
  NOT_FOUND_detail: "No basket {basket}",
});

I18nModule.forRoot({ i18n, problems: PROBLEMS }); // PROBLEMS is one of i18n's catalogues

throw new NotFoundException({ statusCode: 404, code: "NOT_FOUND", error: "Not found", basket: "b-7" });
// French reader: { "statusCode": 404, "code": "NOT_FOUND", "error": "Introuvable", "basket": "b-7" }
```

### Options from providers: `forRootAsync()`

```ts
I18nModule.forRootAsync({
  imports: [ConfigModule],
  inject: [ConfigService],
  useFactory: (config: ConfigService) => ({
    i18n,
    cookie: config.get<string>("LANGUAGE_COOKIE"),
  }),
});
```

`inject` lists singletons: a request-scoped provider is refused while the
application starts. Each of these throws a `ConfigError` then too: an
instance `createI18n()` did not make, an empty `cookie`, a `problems` catalogue
that is not one of the instance's, and an application not served by
`BunHttpAdapter`.

## Exported API

Everything below is exported from the package root; see
[`lib/index.ts`](https://github.com/bunnery/bunnery/blob/develop/packages/nest/lib/index.ts). The exceptions are
[`BunJobsModule`](#jobs-bunjobsmodule) and
[the jobs API module](#the-jobs-api-module), which are exported **only** from
`@bunnery/nest/jobs` (equivalently `@bunnery/nest/lib/jobs`),
[the jobs health indicator](#health-jobsterminus) and
[the jobs testing helpers](#testing-jobs-jobstesting), on
`@bunnery/nest/jobs/terminus` and `@bunnery/nest/jobs/testing`,
[the cache module](#the-cache-module), exported **only** from
`@bunnery/nest/cache` (equivalently `@bunnery/nest/lib/cache`), and
[`EncryptionModule`](#encrypted-requests-encryptionmodule), **only** from
`@bunnery/nest/encryption` (equivalently `@bunnery/nest/lib/encryption`), and
[the client-certificate decorator and guard](#client-certificates-bunnerynestmtls),
**only** from `@bunnery/nest/mtls` (equivalently `@bunnery/nest/lib/mtls`).
[`I18nModule`](#languages-i18nmodule), **only** from `@bunnery/nest/i18n`
(equivalently `@bunnery/nest/lib/i18n`).
Any `lib/` module is importable by path too (`@bunnery/nest/lib/<module>`).

| Group | Exports |
|---|---|
| Cache module (subpath only) | `BunCacheModule`, `InjectCache`, `getCacheToken`, `BUN_CACHE`, `BUN_CACHE_OPTIONS`, `Cacheable`, `CachePut`, `CacheEvict`, `CacheNotReadyError`, `BunCacheInterceptor`, `CacheKey`, `CacheTTL`, `CacheTags`, `NoCache`, `BunIdempotencyInterceptor`, `Idempotent`; types `BunCacheInterceptorOptions`, `BunCacheModuleOptions`, `BunCacheModuleAsyncOptions`, `CacheableOptions`, `CachePutOptions`, `CacheEvictOptions`, and @bunnery/cache's `Cache`, `CreateCacheOptions`, `GetOrSetOptions`, `SetOptions` re-exported; `cacheThrottleStore` (types `CacheThrottleStore`, `CacheThrottleStoreOptions`), @bunnery/cache's throttle store, for [Throttling](#throttling); `cacheLiveBus`, `DEFAULT_LIVE_NAMESPACE` (type `CacheLiveBusOptions`), @bunnery/cache's live bus, for [`@Invalidates`](#invalidates-live-invalidation) across instances |
| Jobs module (subpath only) | `BunJobsModule`, `InjectQueue`, `InjectBunJobs`, `InjectWorker`, `QueueToken`, `Processor`, `Process`, `DefineJob`, `Cron`, `Every`, `InjectRunner`, `getRunnerToken`, `runSummonedApplication`, `createProcessorContext`, `InjectSummonController`, `getSummonControllerToken`, `RemoteHandler`, `BunRemoteExecutorModule`, `BunRemoteExecutorHost`, `OnWorkerEvent`, `OnQueueEvent`, `OnJobsEvent`, `OnRunnerEvent`, `InjectJobsNotifier`, `getJobsNotifierToken`, `JobsHost`, `WorkerRef`, `BunJobsLifecycle`, `isBunJob`, `BunJobsExecutionContext`, `isBunJobsContext`, `JobData`, `JobId`, `JobName`, `CurrentJob`, `JobContext`, `JobSignal`, `JobProgress`, `JobLogger`, `JobAttempt`, `JobForbiddenError`, `UnrecoverableOn`, `BaseJobExceptionFilter`, `JobLoggingInterceptor`, `getBunJobsToken`, `getQueueToken`, `getWorkerToken`; types `RunSummonedApplicationOptions`, `RemoteHandlerOptions`, `BunRemoteExecutorModuleOptions`, `BunRemoteExecutorModuleAsyncOptions`, `CronOptions`, `EveryOptions`, `ScheduleOptions`, `RegisterRunnerOptions`, `JobsEventKind`, `JobsEventOf`, `OnEventOptions`, `OnJobsEventOptions`, `TypedListenerDecorator`, `BunJobsContextType`, `JobDataOptions`, `JobPipe`, `JobProgressFn`, `OnDenied`, `OnInvalid`, `QueueJobData`, `QueueJobName`, `QueueJobResult`, `TypedProcessDecorator`, `BunJobsModuleOptions`, `BunJobsModuleAsyncOptions`, `BunJobsModuleContextOptions`, `BunJobsModuleContext`, `BunJobsContextOptions`, `BunJobsBuildOptions`, `BunJobsBorrowOptions`, `BunJobsRunOptions`, `BunJobsShutdownOptions`, `BunJobsOptionsFactory`, `BunJobsQueueOptions`, `BunJobsWorkerOptions`, `RegisterQueueOptions`, `RegisterQueueAsyncOptions`, `RegisterWorkerOptions`, `RegisterRemoteWorkerOptions`, `RegisterRemoteWorkerAsyncOptions`, `ProcessorOptions`, `ProcessOptions`, `DefineJobOptions`, `QueueTokenClass`, and @bunnery/jobs's `BunJobsOptions`, `BunQueueOptions`, `BunQueueWorker`, `Job`, `JobDefinitionOptions`, `NameLimits`, `ProcessorContext`, `BunQueueEvents`, `BunQueueWorkerEvents`, `BunRunnerEvents`, `DriverEvent`, `JobsNotifier`, `JobsNotifierOptions`, `BunRunner`, `BunRunnerOptions`, `RunSummonedOptions`, `SummonController`, `SummonedExit`, `SummonPolicy` |
| Jobs health (`./jobs/terminus` only) | `BunJobsHealthIndicator`, `BunJobsHealthModule`; type `BunJobsHealthOptions` |
| Jobs testing (`./jobs/testing` only) | `BunJobsTestingModule`, `runJob`, `drainJobs`; types `BunJobsTestingModuleOptions`, `RunJobOptions`, `RunJobOutcome`, `DrainJobsOptions` |
| Jobs API module (subpath only) | `BunJobsApiModule`, `InjectJobsApi`, `BUN_JOBS_API`, `BUN_JOBS_API_OPTIONS`, `guardsAuthorize`, `jobsApiContextOf`; types `GuardsAuthorize`, `GuardsAuthorizeGuard`, `GuardsAuthorizeOptions`, `GuardsAuthorizePolicy`, `BunJobsApiModuleOptions`, `BunJobsApiModuleAsyncOptions`, and @bunnery/jobs's `JobsApi`, `JobsApiAction`, `JobsApiAuthorize`, `JobsApiConfig` re-exported so they can be named without importing @bunnery/jobs directly |
| HTTP adapter | `BunHttpAdapter`, `BunNestHttpAdapter`, `channelObservable` (type `ChannelObservableOptions`, see [Server-sent events](#server-sent-events-sse)); types `ListenCallback`, `MiddlewareFactoryRespType`, `RenderOptions`, `VersionedRoute`, `WebsocketOptions`, `BunRequestHook`, `BunResponseHook`, `BunBeforeWriteHook`, `BunBeforeWriteContext`, `BunBeforeWriteResponseContext`, `BunBeforeWriteErrorContext`, `BunBeforeWriteBody`, `BunBeforeReadHook` |
| WebSocket adapter | `BunWebSocketAdapter`, `BunNestWebsocketAdapter`, `MessageEventTypes`; types `BunWebSocketAdapterOptions`, `BunWebSocketAdapterOptionsFromHttpAdapter`, `BunWebSocketAdapterNormalOptions`, `BunWebSocketGatewayOptions`, `BunWebsocketHttpAdapter`, `BunNestWebSocketClient`, `WsResponse`, `WsResponseTransform`, `WsAckFunction`, `WsEmitFunction`, `WsEventMap`, `WsEncodedArg`, `WsEncodedArgs` |
| Packets | types `MessageFormat`, `MessagePacket`, `MessagePacketMap`, `MessageConnectType`, `MessageDisConnectType`, `MessageEventType`, `MessageAckType`, `MessageErrorType`, `MessageBinaryEventType`, `MessageBinaryAckType` |
| Re-exported from @bunnery/common | `requestParsing` (type `RequestParsingOptions`); types `BunRequest`, `BunResponse`, `StorageFile`, `DiskStorageFile`, `MemoryStorageFile`, `UploadFilterHandler`, `UploadOptions`, `BunWebSocketOptions`, `BunWebSocketServerType`, `BunWebsocketHandlerFor`, `WebSocketClient`, `WebSocketClientData` |
| Uploads | `FileInterceptor`, `FilesInterceptor`, `FileFieldsInterceptor`, `AnyFilesInterceptor`, `NoFilesInterceptor`, `getMultipartRequest`, `transformUploadException`, `mergeUploadOptions`, `MulterModule`, `MULTER_MODULE_OPTIONS`; types `UploadInterceptor`, `UploadExceptionBody`, `MulterModuleOptions`, `MulterModuleAsyncOptions`, `MulterOptionsFactory` |
| Decorators | `UploadedFile`, `UploadedFiles` (Nest's own) |
| [Typed clients](#typed-clients-documents-from-controllers) | `Describe`, `DevTypesModule`, `Invalidates`, `gatewayAsyncApi`; types `DevTypesModuleOptions`, `GatewayAsyncApiOptions` |
| [Request defence](#request-defence-securitymodule) (subpath only) | `SecurityModule`, `SecurityGuard`, `SecurityService`, `SecurityProfile`, `SkipSecurity`, `InjectSecurity`, `SecurityRefusalException`, `BUN_SECURITY`, `BUN_SECURITY_OPTIONS`, `SECURITY_PROFILE_METADATA`, `SKIP_SECURITY_METADATA`, `SECURITY_SELF_TEST_PATH`; types `SecurityModuleOptions`, `SecurityModuleAsyncOptions`, `SecurityModuleSettings`, `SecuritySource`, `SecurityProfileMetadata` |
| [Authentication](#authentication-authmodule) (subpath only) | `AuthModule`, `AuthGuard`, `Session`, `CurrentUser`, `AllowAnonymous`, `RequireRoles`, `InjectAuth`, `AUTH`; types `AuthModuleOptions`, `AuthModuleAsyncOptions` |
| [Encrypted requests](#encrypted-requests-encryptionmodule) (subpath only) | `EncryptionModule`, `Encrypted`, `InjectDecryptor`, `DECRYPTOR`; types `EncryptionModuleOptions`, `EncryptionModuleAsyncOptions`, `EncryptionModuleSettings`, `EncryptedOptions`, `DecryptorSource` |
| [Client certificates](#client-certificates-bunnerynestmtls) (subpath only) | `ClientCertificate` (the parameter decorator, and its type), `ClientCertificateGuard`; type `ClientCertificateGuardOptions` |
| [Languages](#languages-i18nmodule) (subpath only) | `I18nModule`, `Locale`, `Text`, `InjectI18n`, `I18N`; types `I18nModuleOptions`, `I18nModuleAsyncOptions` |
| [Throttling](#throttling) | `BunThrottlerModule`, `BunThrottlerGuard`, `BunThrottlerService`, `BUN_THROTTLER_OPTIONS`, `Throttle`, `SkipThrottle`, `ThrottlerException`, `throttlerMessage`, `seconds`, `minutes`, `hours`, `days`, `weeks`; types `BunThrottlerModuleOptions`, `BunThrottlerModuleConfig`, `BunThrottlerModuleAsyncOptions`, `BunThrottlerOptions`, `BunThrottlerOptionsFactory`, `BunThrottlerLimitDetail`, `BunThrottlerGetTracker`, `BunThrottlerGenerateKey`, `ThrottleDecoratorOptions`, `Resolvable` |
| [Validation](#validation) | `StandardSchemaPipe`, `SchemaDto`, `StandardValidationPipe`, `ValidationExceptionFilter`, `StandardValidationModule`, `StandardValidationException`, `Validate`, `Validated`, `ValidBody`, `ValidQuery`, `ValidParams`, `ValidHeaders`, `ValidCookies`, `ValidSignedCookies`, `reply`, `ResponseValidationInterceptor`; types `StandardValidationPipeOptions`, `ValidateSchemas` |
| [Validated gateways](#validated-gateways-validatemessage-emits-typedsocket) | `ValidateMessage`, `Emits`; types `TypedSocket`, `EmitsEventMap`, `EmitsSchemas` |

@bunnery/common's values, such as `DiskStorage`, `MemoryStorage`, `compression`
and `validate`, and the rest of the HTTP layer's types are imported from
`@bunnery/common`, which an app then adds as its own dependency (see
[Installation](#installation)).

## Examples

The bunnery repository has runnable example projects, each a set of small
programs that assert what they show. The ones closest to this package:

| Project | What it covers |
|---|---|
| [`examples/nest`](https://github.com/bunnery/bunnery/tree/develop/examples/nest) | NestJS on Bun: this package's HTTP adapter, upload interceptors, WebSocket adapter, validation, documents, caching, throttling and jobs, plus option tours |
| [`examples/common`](https://github.com/bunnery/bunnery/tree/develop/examples/common) | The HTTP layer on its own: routing, the adapter, requests and responses, validation, CORS, static files, compression, multipart, WebSockets, logging, utilities, plus option tours |
| [`examples/jobs`](https://github.com/bunnery/bunnery/tree/develop/examples/jobs) | Background work: queues, workers, scheduling, flow control, failures, the runner, every driver, integrations, plus option tours |
| [`examples/cache`](https://github.com/bunnery/bunnery/tree/develop/examples/cache) | @bunnery/cache's caches and drivers |
| [`examples/ui`](https://github.com/bunnery/bunnery/tree/develop/examples/ui) | The jobs UI and the docs viewer |
| [`examples/auth`](https://github.com/bunnery/bunnery/tree/develop/examples/auth) | better-auth through @bunnery/auth; its `03-nest` is this package's [`AuthModule`](#authentication-authmodule), `AuthGuard` and decorators on a Nest app |
| [`examples/encryption`](https://github.com/bunnery/bunnery/tree/develop/examples/encryption) | @bunnery/encryption on its own: values, keys, requests, replay protection, files, the typed client and channels |

[`examples/README.md`](https://github.com/bunnery/bunnery/blob/develop/examples/README.md)
describes the conventions they share.

### @bunnery/nest examples

| Folder | File | Shows |
|---|---|---|
| `01-quick-start` | [`index.ts`](https://github.com/bunnery/bunnery/blob/develop/examples/nest/01-quick-start/index.ts) | `NestFactory.create(AppModule, new BunHttpAdapter())`, a controller with params, query and body, `listen(0)`, `close()` |
| `02-http-adapter` | [`controllers-and-routing.ts`](https://github.com/bunnery/bunnery/blob/develop/examples/nest/02-http-adapter/controllers-and-routing.ts) | every HTTP method decorator, parameter decorators, `@HttpCode`, `@Header`, `@Redirect`, `StreamableFile`, `@Render`, raw response access |
| `02-http-adapter` | [`middleware-and-versioning.ts`](https://github.com/bunnery/bunnery/blob/develop/examples/nest/02-http-adapter/middleware-and-versioning.ts) | Nest middleware, a global prefix, every versioning type, `fetch()` without a socket |
| `02-http-adapter` | [`pipeline.ts`](https://github.com/bunnery/bunnery/blob/develop/examples/nest/02-http-adapter/pipeline.ts) | guards, pipes (`StandardSchemaPipe` among them), exception filters and interceptors; not-found and error handlers |
| `02-http-adapter` | [`adapter-options.ts`](https://github.com/bunnery/bunnery/blob/develop/examples/nest/02-http-adapter/adapter-options.ts) | adapter options, `enableCors`, static assets, body parsing and raw bodies, the logger, server introspection, `fetch()`, `close()` |
| `02-http-adapter` | [`views.ts`](https://github.com/bunnery/bunnery/blob/develop/examples/nest/02-http-adapter/views.ts) | `@Render()` and `res.render()` with a view engine: `setBaseViewsDir`, `setViewEngine`, `engine(ext, fn)`, `setLocal`, both view lookups, how locals merge, and the errors when a view or engine is missing |
| `02-http-adapter` | [`express-parity.ts`](https://github.com/bunnery/bunnery/blob/develop/examples/nest/02-http-adapter/express-parity.ts) | what `@nestjs/platform-express` users rely on: `HEAD` on `@Get()`, late `next()`, the request timeout, redirect bodies, host matching, the static-prefix redirect, `clearCookie`, invalid JSON, and the [known differences](#known-differences-from-nestjsplatform-express) checked as deliberate |
| `02-http-adapter` | [`undecodable-bodies.ts`](https://github.com/bunnery/bunnery/blob/develop/examples/nest/02-http-adapter/undecodable-bodies.ts) | a body that does not parse, refused before any guard by default; routed to the controllers with `router: { acceptUndecodableBody: true }` (guard first, `req.bodyDecodingError` through `@Req()`), or to a mounted @bunnery/common router built with it |
| `02-http-adapter` | [`per-route-parsing.ts`](https://github.com/bunnery/bunnery/blob/develop/examples/nest/02-http-adapter/per-route-parsing.ts) | `requestParsing()` applied per route with `consumer.apply()`, and raising one route's body limit |
| `02-http-adapter` | [`query-method.ts`](https://github.com/bunnery/bunnery/blob/develop/examples/nest/02-http-adapter/query-method.ts) | HTTP `QUERY`: `@QueryMethod()` and `RequestMethod.QUERY` from Nest 11.2.0, the adapter's own `query()` on every version |
| `02-http-adapter` | [`security.ts`](https://github.com/bunnery/bunnery/blob/develop/examples/nest/02-http-adapter/security.ts) | `useSecurityHeaders()` and `enableCsrfProtection()` (Nest 12.1): the `403` and its headers, the body read only once allowed, errors raised outside a route |
| `02-http-adapter` | [`shutdown.ts`](https://github.com/bunnery/bunnery/blob/develop/examples/nest/02-http-adapter/shutdown.ts) | `app.close()` draining requests in flight (`closeDrainTimeout`), `return503OnClosing`, `forceCloseConnections`, `beforeClose`, `listen()` on a unix socket and a bad port |
| `02-http-adapter` | [`responses.ts`](https://github.com/bunnery/bunnery/blob/develop/examples/nest/02-http-adapter/responses.ts) | a status Express refuses (`0`, `NaN`) on Nest 12, a `StreamableFile` whose client leaves, a handler that writes and then throws |
| `02-http-adapter` | [`sse-channel.ts`](https://github.com/bunnery/bunnery/blob/develop/examples/nest/02-http-adapter/sse-channel.ts) | a broadcast channel behind `@Sse()` (`channelObservable()`) and through `@Res()` (`channel.subscribe()`) |
| `02-http-adapter` | [`hooks.ts`](https://github.com/bunnery/bunnery/blob/develop/examples/nest/02-http-adapter/hooks.ts) | `setOnRequestHook`, `setOnResponseHook` and `addBeforeWriteHook`: refusing or holding a response before it is written |
| `02-http-adapter` | [`route-options.ts`](https://github.com/bunnery/bunnery/blob/develop/examples/nest/02-http-adapter/route-options.ts) | Nest 12's `routeResolutionStrategy` and `routeConflictPolicy` (`NestFactory.create()` options), with duplicate and shadowed routes |
| `02-http-adapter` | [`middleware-matching.ts`](https://github.com/bunnery/bunnery/blob/develop/examples/nest/02-http-adapter/middleware-matching.ts) | which requests a middleware runs for: `exclude()` matched as the router matches (`getRouteMatchingOptions()`, Nest 12.2.0), `forRoutes("*")` under a global prefix, and each `forRoutes` shape |
| `03-file-uploads` | [`interceptors.ts`](https://github.com/bunnery/bunnery/blob/develop/examples/nest/03-file-uploads/interceptors.ts) | every upload interceptor, `@UploadedFile(s)`, memory, disk and custom storage, upload errors, interceptor-side parsing |
| `03-file-uploads` | [`module-options.ts`](https://github.com/bunnery/bunnery/blob/develop/examples/nest/03-file-uploads/module-options.ts) | `MulterModule.register()` / `registerAsync()`, platform-express's own `MulterModule`, route options over the module's |
| `03-file-uploads` | [`removal-errors.ts`](https://github.com/bunnery/bunnery/blob/develop/examples/nest/03-file-uploads/removal-errors.ts) | a custom storage whose `removeFile` rejects: the reply still sent, the failure logged through Nest's logger |
| `04-websockets` | [`gateway-basics.ts`](https://github.com/bunnery/bunnery/blob/develop/examples/nest/04-websockets/gateway-basics.ts) | lifecycle hooks, `@MessageBody`, `@ConnectedSocket`, `WsResponse` vs a plain return, Promise and Observable replies, `@Ack` |
| `04-websockets` | [`message-formats.ts`](https://github.com/bunnery/bunnery/blob/develop/examples/nest/04-websockets/message-formats.ts) | every packet type on the wire, binary frames, malformed and unroutable frames, exceptions |
| `04-websockets` | [`adapter-options.ts`](https://github.com/bunnery/bunnery/blob/develop/examples/nest/04-websockets/adapter-options.ts) | the `websocket` option, auth on upgrade, client data, namespaces, gateway ports, broadcasting, a standalone adapter |
| `04-websockets` | [`custom-adapter.ts`](https://github.com/bunnery/bunnery/blob/develop/examples/nest/04-websockets/custom-adapter.ts) | subclassing the adapter and wiring it with `app.useWebSocketAdapter` |
| `05-jobs-api` | [`module.ts`](https://github.com/bunnery/bunnery/blob/develop/examples/nest/05-jobs-api/module.ts) | `BunJobsApiModule.forRoot`, `@InjectJobsApi()`, authorized requests against the mounted API, and what `app.close()` closes |
| `06-jobs-ui` | [`mount.ts`](https://github.com/bunnery/bunnery/blob/develop/examples/nest/06-jobs-ui/mount.ts) | the @bunnery/jobs management UI, `jobsUi()`, mounted beside `BunJobsApiModule` with `adapter.use()` and served with and without a socket |
| `08-openapi` | [`swagger-module.ts`](https://github.com/bunnery/bunnery/blob/develop/examples/nest/08-openapi/swagger-module.ts) | [OpenAPI with `@nestjs/swagger`](#openapi-with-nestjsswagger): `createDocument` + `SwaggerModule.setup` on `BunHttpAdapter`, the JSON document, the UI page and its bundled assets, a mutating route beside the docs |
| `07-validation` | [`standard-validation.ts`](https://github.com/bunnery/bunnery/blob/develop/examples/nest/07-validation/standard-validation.ts) | [Validation](#validation): `StandardValidationModule` with a `SchemaDto` body, `StandardSchemaPipe` on a query and a param, `ValidationExceptionFilter` over HTTP, WebSocket and a microservice, a gateway's `@UsePipes(...StandardValidationModule.gatewayPipes())` (and the double run a plain `@UsePipes` gives on Nest 12), `stripProtoKeys`, Nest 12's `@Body({ schema })` beside them, `forRoot({ messages })` |
| `04-websockets` | [`validated-gateway.ts`](https://github.com/bunnery/bunnery/blob/develop/examples/nest/04-websockets/validated-gateway.ts) | [Validated gateways](#validated-gateways-validatemessage-emits-typedsocket): `@ValidateMessage` (payload and ack), `@Emits`, `TypedSocket`, the `VALIDATION` exception frame |
| `07-validation` | [`validate-decorator.ts`](https://github.com/bunnery/bunnery/blob/develop/examples/nest/07-validation/validate-decorator.ts) | [`@Validate`](#validate): a route's whole request and its responses checked, `@Validated(part)` and its aliases, `reply()` |
| `09-asyncapi` | [`gateway-docs.ts`](https://github.com/bunnery/bunnery/blob/develop/examples/nest/09-asyncapi/gateway-docs.ts) | [`gatewayAsyncApi`](#gatewayasyncapi-an-asyncapi-document-from-gateways): the gateways' AsyncAPI document, served through @bunnery/common's `docsRouter` |
| `11-cache` | [`module-and-decorators.ts`](https://github.com/bunnery/bunnery/blob/develop/examples/nest/11-cache/module-and-decorators.ts), [`interceptor.ts`](https://github.com/bunnery/bunnery/blob/develop/examples/nest/11-cache/interceptor.ts) | [The cache module](#the-cache-module): `BunCacheModule`, `@InjectCache`, `@Cacheable`/`@CachePut`/`@CacheEvict`, and `BunCacheInterceptor` with `@CacheKey`, `@CacheTTL`, `@CacheTags` and `@NoCache` behind a guard |
| `12-typed-client` | [`controller-client.ts`](https://github.com/bunnery/bunnery/blob/develop/examples/nest/12-typed-client/controller-client.ts), [`dev-types.ts`](https://github.com/bunnery/bunnery/blob/develop/examples/nest/12-typed-client/dev-types.ts), [`gateway-channel.ts`](https://github.com/bunnery/bunnery/blob/develop/examples/nest/12-typed-client/gateway-channel.ts), [`invalidates.ts`](https://github.com/bunnery/bunnery/blob/develop/examples/nest/12-typed-client/invalidates.ts) | [Typed clients](#typed-clients-documents-from-controllers): a client typed from controllers (`@Describe`), `DevTypesModule`, a gateway's typed channel, `@Invalidates` with `liveInvalidation()` |
| `15-jobs` | [the folder](https://github.com/bunnery/bunnery/tree/develop/examples/nest/15-jobs) | [Jobs](#jobs-bunjobsmodule): producers, consumers, the pipeline around a job (a guard's denial as `JobForbiddenError`), validation, request scope, the registry, events, `@Cron`/`@Every`, runners, summoned and off-thread workers, a remote worker and a remote executor, `./jobs/testing`, the API behind `guardsAuthorize`, and `./jobs/terminus` |
| `14-throttle` | [`throttling.ts`](https://github.com/bunnery/bunnery/blob/develop/examples/nest/14-throttle/throttling.ts) | [Throttling](#throttling): `BunThrottlerModule` with a global per-route limit, `@Throttle()` with two per-route trackers, a route that replaces the default, `@SkipThrottle()`, a service exemption by `skipIf`, `headers: "legacy"`, the adapter's `throttle` option counting 404s, a store shared by two applications, and the boot check |
| `14-throttle` | [`refunds.ts`](https://github.com/bunnery/bunnery/blob/develop/examples/nest/14-throttle/refunds.ts) | `skipSuccessfulRequests` and `skipFailedRequests` per module and per `@Throttle()`, `requestWasSuccessful`, a per-plan `limit` |
| `16-encryption` | [`encrypted-routes.ts`](https://github.com/bunnery/bunnery/blob/develop/examples/nest/16-encryption/encrypted-routes.ts) | [Encrypted requests](#encrypted-requests-encryptionmodule): `EncryptionModule` and `@Encrypted()` on a method, what the machines on the way can read, a validation error and an exception answered encrypted, `@InjectDecryptor()` |
| `16-encryption` | [`guard-order.ts`](https://github.com/bunnery/bunnery/blob/develop/examples/nest/16-encryption/guard-order.ts) | [The order of guards](#the-order-of-guards): a stranger refused before anything is opened, and a guard that reads the opened body |
| `16-encryption` | [`upload.ts`](https://github.com/bunnery/bunnery/blob/develop/examples/nest/16-encryption/upload.ts) | `@Encrypted()` on a controller with `FileInterceptor`, and the two size limits |
| `16-encryption` | [`generated-client.ts`](https://github.com/bunnery/bunnery/blob/develop/examples/nest/16-encryption/generated-client.ts) | `bun-client generate` marking the routes `encrypted`, and `encryptRoutes()` calling them |
| `16-encryption` | [`gateway.ts`](https://github.com/bunnery/bunnery/blob/develop/examples/nest/16-encryption/gateway.ts) | [Encrypted gateways](#encrypted-gateways): `@Encrypted()` on a gateway, its generated client with an encryptor, answers, pushes and `server.publish()` that nobody on the way can read |

**Option tours** exercise every option of one part of the API and assert the
result, so a failed check fails the script:

| File | Covers |
|---|---|
| [`10-options/http-adapter-options.ts`](https://github.com/bunnery/bunnery/blob/develop/examples/nest/10-options/http-adapter-options.ts) | every `BunHttpAdapter` constructor option and public method, inside and outside a Nest application |
| [`10-options/interceptor-options.ts`](https://github.com/bunnery/bunnery/blob/develop/examples/nest/10-options/interceptor-options.ts) | every upload interceptor, its arguments, every `UploadOptions` field and `getMultipartRequest` |
| [`10-options/websocket-adapter-options.ts`](https://github.com/bunnery/bunnery/blob/develop/examples/nest/10-options/websocket-adapter-options.ts) | every WebSocket adapter constructor shape, method, option and packet type |
| [`10-options/jobs-api-module-options.ts`](https://github.com/bunnery/bunnery/blob/develop/examples/nest/10-options/jobs-api-module-options.ts) | every `BunJobsApiModule` option, the `bunJobsApi` marker, registration order and attaching across an adapter swap |
| [`13-trust-proxy/client-ip.ts`](https://github.com/bunnery/bunnery/blob/develop/examples/nest/13-trust-proxy/client-ip.ts) | `app.set("trust proxy")`, `@Ip()` and a host-scoped controller behind a trusted proxy, `behindCloudflare()`, a gateway client's `client.data.ip` |

The
[@bunnery/nest examples README](https://github.com/bunnery/bunnery/blob/develop/examples/nest/README.md)
lists every file and what each one asserts.

## Related packages

- [`@bunnery/common`](https://github.com/bunnery/bunnery/blob/develop/packages/common/README.md):
  the Express-like HTTP layer this adapter is built on (`BunRouter`,
  `BunRequest`, `BunResponse`, validation, CORS, static files, compression,
  multipart, WebSockets, logging).
- [`@bunnery/jobs`](https://github.com/bunnery/bunnery/blob/develop/packages/jobs/README.md):
  background jobs, queues and scheduled runners for Bun (the optional peer of
  `./jobs`).
- [`@bunnery/cache`](https://github.com/bunnery/bunnery/blob/develop/packages/cache/README.md):
  caches over memory, SQLite, Redis, SQL and more (the optional peer of
  `./cache`).
- [`@bunnery/encryption`](https://github.com/bunnery/bunnery/blob/develop/packages/encryption/README.md):
  encrypts values, requests and replies between a page and your server (the
  optional peer of `./encryption`).
- [`@bunnery/ui`](https://github.com/bunnery/bunnery/blob/develop/packages/ui/README.md):
  the jobs management UI (`jobsUi()`) and the docs viewer.
- [`@bunnery/client`](https://github.com/bunnery/bunnery/blob/develop/packages/client/README.md):
  the typed HTTP and WebSocket client generated from this package's
  documents.

## License

[MIT](https://choosealicense.com/licenses/mit/)
