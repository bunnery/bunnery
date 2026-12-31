# Guide inventory: @bunnery/common, @bunnery/contract and @bunnery/client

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

Every proposed title and description below was counted by script. All titles are at most 50 characters, except those that name bunnery: those are at most 60 and render without the suffix. All descriptions are 140–160 characters. No proposed title repeats any existing title on the site, and no address clashes with an existing page.

I checked the existing titles too. The "title len" column in `meta.tsv` counts the rendered " | bunnery" suffix. Measured raw, every existing guide title is within its cap, so there are no title-length violations. There are only weak titles and short descriptions (flagged below).

---

## @bunnery/common

### 1. What it does and its subpaths

@bunnery/common is an Express 5-compatible HTTP layer on `Bun.serve`. It provides `BunRouter` and `BunHttpAdapter`, `BunRequest` and `BunResponse`, middleware and error pipelines with Express semantics, and path-to-regexp 8 paths with the routejs forms kept. On top of that it has:

- `returns()` and `reply()` for typed answers, and `defineRoutes`/`RoutesOf` for typed clients;
- `validate()` over any Standard Schema;
- multipart uploads, CORS, static files, compression, Cache-Control, throttling, and trust-proxy and mTLS helpers;
- structured logging and native utilities;
- OpenAPI and AsyncAPI generation with a docs router.

| Subpath | What it is for |
|---|---|
| `.` | Router, adapter, request and response, validate, throttle, cors, static, compression, logging, native utilities, OpenAPI and AsyncAPI, docsRouter, devTypes |
| `./contract` | Re-export of @bunnery/contract (defineTransport, guards, channelContract), unchanged |
| `./sse` | `sseResponse()`, `readSse`/`SseParser`: server-sent events for plain `Bun.serve` and for reading in Bun |
| `./envelope` | `signEnvelope`/`verifyEnvelope`: HMAC-SHA256 webhook-style signing, browser-safe |
| `./live` | Live cache invalidation over WebSocket or SSE (`liveInvalidation`, buses, `connectLiveBus`) |
| `./webrtc` | `signallingRelay`: a WebRTC signalling relay over a validated channel |
| `./mtls` | `clientCertificate`, `forwardedClientCertificate` presets, `mtls()`, `serveMtls()`, `requireClientCertificate`, `certificateBound`, `rotateListener`, `certificateExpiry` |
| `./mtls/testing` | `testCa()`: an in-memory CA for tests (beside the `bunnery-tls` command) |
| `./lib/docs`, `./lib/docs/types` | OpenAPI and AsyncAPI generators and their types, by deep path |
| `./lib/multipart`, `./lib/multipart/storage` | The multer-style upload system and its Disk, Memory and custom storages |

The bin is `bunnery-tls`. @bunnery/ui is an optional peer, needed only for the `"self-hosted"` docs viewer.

### 2. Existing guide pages

| Address | Use case | Flags |
|---|---|---|
| `/common/quick-start/` | First REST API | - |
| `/common/routing/` | Routes, params, wildcards, groups | - |
| `/common/middleware/` | Middleware order and the pipeline | - |
| `/common/errors/` | Error handlers | - |
| `/common/requests/` | params, query, body, headers, cookies, ip | - |
| `/common/responses/` | send, json, status, cookie, redirect, sendFile | Description 139 (short) |
| `/common/validation/` | Validate a body with zod | Description 130 (short) |
| `/common/validation-libraries/` | valibot, arktype, yup, class-validator | 404 lines: split candidate (one how-to per library, below) |
| `/common/typed-routes/` | Types from path and schema, to a client | - |
| `/common/uploads/` | One file to disk, size cap, sniffing | Description 136 (short) |
| `/common/websockets/` | Chat rooms, auth at upgrade | Description 133 (short) |
| `/common/live-updates/` | createSseChannel, replay | - |
| `/common/logging/` | Logger, levels, request ids, pino or winston | - |
| `/common/rate-limits/` | throttle basics | Search overlap with `/security/rate-limits/` |
| `/common/behind-a-proxy/` | trustProxy | Description 139 (short). Overlaps `/security/behind-a-proxy/` and `/auth/how-to/real-ip-behind-a-proxy/` for one query |
| `/common/client-certificates/` | mTLS | Weak title, "Know which client is calling with mTLS in Bun": suggest "Verify client certificates with mTLS in Bun" (43) |
| `/common/api-docs/` | OpenAPI from routes | - |
| `/common/fast-under-aot/` | AOT patterns | 377 lines, but one idea; fine |
| `/common/mistakes/` | Error messages | Description 128 (short) |
| `/common/how-to/compress-responses/` | gzip, br, zstd | - |
| `/common/how-to/enable-cors/` | CORS | - |
| `/common/how-to/return-values/` | returns()/reply() | 562 lines: split. Keep returns() and reply(); move "Declare each status in a table" and "Set headers and the media type" to a new page (below) |
| `/common/how-to/serve-static-files/` | Static folder | - |
| `/common/how-to/test-without-a-server/` | fetch() testing | - |

Replacement descriptions for the short ones (counted):

- **responses (149):** "Answer a request in Bun with res. Send text or JSON, set the status and headers, set a cookie, redirect to another address and send a file from disk."
- **validation (153):** "Check every field a caller sends before your Bun route runs, with zod or any Standard Schema library, refuse bad ones with a 400, and get req.body typed."
- **uploads (148):** "Accept a file from a form in Bun, save it to disk, cap its size and refuse anything that is not really an image, with a server you can copy and run."
- **websockets (156):** "Keep a connection open between a browser and your Bun server, so both can send messages at any moment. Build a chat room with rooms and sign-in in one file."
- **behind-a-proxy (152):** "Behind nginx, Cloudflare or a host's load balancer, req.ip shows the proxy's address. One trustProxy setting gives you the visitor's real address again."
- **mistakes (149):** "The errors a new @bunnery/common server shows most often, word for word, with what causes each one and the change to your code that makes it go away."

### 3. Examples no page covers (examples/common/)

Folders 01, 07 and 15 are fully covered.

- **02-routing:**
  - No page: `fetch-aborts`, `params-per-request`, `route-cache` (named routes, `router.route()`), `serving-async`, `sub-routers` (including `domain(":tenant…")`), `synchronous-dispatch`.
  - Partly covered: `verbs-and-params` (QUERY and WebDAV), `return-variants`.
- **03-http-adapter:**
  - No page: `adapter-options` (native `server.routes`, reusePort, etag), `deploying` (container hint, `bun build --compile` with `helpers/compiled-app.ts`), `development-mode`, `listen-and-close`, `shutdown`.
  - Partly covered by errors: `handlers`.
- **04-request:** none of the seven has its own page: `body-parsing` (retainBuffer, compressed bodies), `cookies` (signed, rotation), `per-route-parsing` (deferBody, raising a cap), `query-arrays`, `reading-a-request` (requests covers it), `replace-body`, `undecodable-bodies`.
- **05-response:**
  - No page: `cache-control`, `content-types`, `cookies-and-caching`, `error-transforms`, `files-and-streams` (download, ranges, streaming), `views`.
  - Partly covered: `broadcast-channel` (its cross-process transport is not shown).
- **06-validation:**
  - No page: `cookies-and-headers`, `custom-transport` (UDP), `message-options`, `message-scrub`, `response-checks`, `response-variants`, `streaming-responses`, `synchronous-validation`.
  - Partly covered by typed-routes: `typed-handlers`, `typed-responses`.
  - Covered by contract/share-with-the-server: `contract-sharing`.
- **08-multipart:**
  - No page: `limits-and-filters`, `storage`.
  - Partly covered by uploads: `single-and-multiple`.
- **09-websocket:**
  - No page: `channel-logging`, `options`, `validated-channel`.
  - Partly covered: `rooms-and-broadcast` (the Origin check is not shown).
- **10-logging:** `sinks`; `adapters` is only a short section of logging.
- **11-utilities:** all five: `async-control`, `errors-xml-files`, `http-helpers`, `objects-and-collections`, `request-edges`.
- **12-options:** the option tours. These are reference material, not guides; link them from the reference pages.
- **13-api-docs:**
  - No page: `annotating-routes`, `asyncapi-channels`, `sections`.
  - Partly covered: `class-dtos`. Its top comment cites a plan section; a page must not copy that comment.
- **14-typed-client:** see @bunnery/client below. Only `http-client` (inside typed-routes) and `generate-client` (client/generate) are on a page.
- **16-throttle:** no page for `openapi`, `refunds`, `runtime-update`, `stores-and-failures`.
- **17-mtls:**
  - No page: `bunnery-tls`, `proxy-presets`, `rotation-and-revocation`.
  - Covered: `partners`.

Features with no example at all: `signEnvelope`/`verifyEnvelope`, `req.webRequest()`, `addBeforeReadHook`/before-write hooks, `stripProtoKeys` in a guide-style example, and throttle `count()`. Each gets an example with its page (marked "new" in the table).

### 4. README use cases no page covers

Read section by section:

- **Routing:**
  - the QUERY verb and the WebDAV verbs;
  - optional segments `{/:x}`, `/:a-:b`, quoted names;
  - `PathSyntaxError` at registration;
  - `router.route(name, params)` URL building;
  - `next('route')` and `next('router')`;
  - HEAD falling back to GET;
  - route specificity;
  - `group()`;
  - `domain(":tenant.example.com")` multi-tenancy;
  - mounting a `defineRoutes` registry twice (operationId suffix).
- **Adapter:**
  - native static routes for health checks, robots.txt and favicon;
  - graceful drain and `closeDrainTimeout`;
  - `listen(3000, "0.0.0.0")` in a container;
  - `bun --hot` keeping the port and sockets;
  - development error pages;
  - `setNotFoundHandler`/`setErrorHandler`/`finalErrorResponse`;
  - before-read hooks (ban before parse, drop) and before-write hooks (security headers);
  - `acceptUndecodableBody` for webhooks;
  - the `fetch()` init's `remoteAddress` and `clientCertificate`.
- **Request:**
  - body caps (100 kb default; 10 mb for multipart and raw; 413), `strictJson`, the charset 415;
  - per-route `requestParsing()` and `deferBody`;
  - picoquery arrays (index limit 20);
  - content negotiation (`accepts`, `acceptsLanguages`, `req.is`);
  - signed cookies with secret rotation, and `j:` JSON cookies;
  - `req.subdomains` (public suffix list; differs from Express);
  - the trustProxy platform table (Cloudflare, Railway, Fly.io, Vercel, Render, Heroku, ALB, nginx) and `maxForwardedHops`;
  - compressed request bodies (gzip, br, zstd, stacked, dictionary);
  - `retainBuffer` for webhook signatures;
  - `req.webRequest()` to hand the body to Hono or better-auth;
  - `req.replaceBody()`.
- **Response:**
  - ETag and 304;
  - `sendFile` ranges (206/416, If-Range), `download` with UTF-8 names;
  - `res.format`, jsonp, `links`/`vary`;
  - views and template engines (a `.tsx` engine must be registered);
  - streaming with backpressure, async generator bodies, flush;
  - `res.sse()`: heartbeat, auto ids, Last-Event-ID resume, retry, contract, variants;
  - `createSseChannel` topics and its cross-process transport (Redis pub/sub, Postgres LISTEN, NATS);
  - migration from express-sse.
- **Validation:**
  - headers, cookies and signedCookies targets;
  - `req.valid`;
  - `onFailure`/`formatError`/hooks, generic messages, `redactPaths`, `stripProtoKeys`, `unknownKeys`;
  - class DTOs (`useClassDtos`), `toStandardSchema` for superstruct and joi;
  - response validation off/warn/error, `commonResponses`, `responseOutput` stripping;
  - streamed bodies (`chunks()` NDJSON, `sse()`, `opaque()`);
  - `variants()`/`res.variant()` (admin and user bodies with a leak check).
- **Contracts and docs:**
  - `createResponseChecker`;
  - writing a transport (UDP);
  - `toJsonSchema` options;
  - OpenAPI `.describe()` (errors, cache, security, files, form media types), discriminators;
  - AsyncAPI for channels, SSE and bare ws;
  - tags and tagGroups;
  - docsRouter viewers (Scalar, Swagger UI, Redoc, RapiDoc, AsyncAPI, self-hosted), `authorize`, a CDN mirror for air-gapped use, CSP nonce;
  - `devTypes()`.
- **CORS:** a per-request delegate, and QUERY missing from the default methods.
- **Static:** precompressed `.br`/`.zst`/`.gz` siblings.
- **Compression:** dictionary transport, and writing a response transform.
- **Cache-Control:** `cacheControl()`, `surrogateControl` for Fastly and Akamai, `parseCacheControl`.
- **Throttle:**
  - account keys, per-route overrides, `skipThrottle`;
  - window vs GCRA;
  - memory store `maxKeys`, custom stores, `cacheThrottleStore` on Redis/SQL, `failMode`;
  - `update()`/`peek()`/`reset()`;
  - `count()` for WebSocket messages and queue consumers;
  - refunds (express-rate-limit's `skipSuccessfulRequests`);
  - 429 problem+json and Retry-After, and the OpenAPI 429.
- **Multipart:**
  - single, array, fields, none and any;
  - Disk, Memory and custom storage (S3), `removeStorageFiles`;
  - `validatedMimeType` sniffing, field-name limits, and the `UploadError` codes (multer's messages).
- **WebSockets:**
  - the Origin check (cross-site WebSocket hijacking);
  - `onUpgrade` data, subprotocol headers on the 101, `removeRouteHandler`;
  - `defineChannel` (replies, error frames, binary, typed send and publish);
  - encrypted channels;
  - live invalidation (`authorizeTag`, resume and gap, SSE fallback, buses from @bunnery/cache);
  - the WebRTC relay (rooms, `maxPeersPerRoom`, `identify`).
- **mTLS:**
  - forwarded presets (rfc9440, cloudflare, envoy, aws-alb, gcp, nginx, traefik) and the deployment checklist (Docker bridge gateway);
  - `mtls()` CRLs, `serveMtls()` (no WebSockets or HTTP/2);
  - SPIFFE URIs and registry functions;
  - `certificateBound` (RFC 8705 tokens);
  - outbound `tls`/`withRoots`;
  - `rotateListener`, `certificateExpiry`, `bunnery-tls`.
- **Logging:**
  - sinks (pretty, json, multi, collect), `createTestLogger`;
  - adapters for bunyan, consola, log4js, tslog and Nest;
  - `requestId()` with trust proxy (not an idempotency key).
- **Native utilities:**
  - retry, backoff, timeouts, Mutex and Semaphore, `waitUntil`;
  - `serializeError`, XML parsing;
  - `getPort` (the port lock).
- **Signed envelope:** nonce cache, rotation, the 300 s window.
- **Express migration:** the README's Express differences (subdomains, the listen hostname, answering twice with a warning, cookies, redirect as in 5.3). No migration page exists for common. Nest has `/nest/how-to/move-from-express/`.
- **Comparators:**
  - `benchmarks/` measures BunRouter against Express 5, Bun.serve native routes, Elysia 1.4 and 2 rc, Hono 4 and 5, Hyper, hyper-express and bunavel, with results in `benchmarks/results/` (for example `frameworks-autocannon.md`, `body-scenarios-wrk.md`, `aot-frameworks.md`);
  - `packages/common/bench` compares XML parsing with fast-xml-parser and htmlparser2.

  A comparison page can quote the recorded results. Re-measuring them is a speed comparison and needs the user's yes.

Left to the reference pages, with no guide needed: jsonp, `routeCacheMax` and the radix route cache, debug options, deprecated options, the lodash-style helpers, typesHash internals and x-bun-* extensions.

### 5. Proposed pages

These are 58 pages: the 56 below plus 2 split pages. Each page's files live in `examples/docs/common/<page>/`. "Checked" means `bun run pages` can run the page's "You should see" with Bun alone. A third-party npm library (ejs, hono, pino, express) is fine, since the page registry passes the rest through to npm.

| Address | Title | Description (count) | Use case | Files | Checked | Builds on | Size | Value | Group |
|---|---|---|---|---|---|---|---|---|---|
| `/common/cookies/` | Set and read signed cookies in Bun | Set cookies from a Bun server, sign them so nobody can change them, rotate the secret without signing everyone out, and store small JSON values in a cookie. (156) | Signed cookies, secret rotation, JSON cookies, clearCookie | server.ts, try.ts | Yes: Bun alone | 04-request/cookies.ts, 05-response/cookies-and-caching.ts | M | H | One idea |
| `/common/sub-routers/` | Split a Bun API into routers and files | Give each part of a Bun API its own router and file, mount it under a path such as /users/:id, and keep the parent's path parameters typed inside it. (149) | Split an API into router files; mount params typed | server.ts, users.ts, try.ts | Yes | 02-routing/sub-routers.ts, typed mount generics | M | H | One idea |
| `/common/streaming/` | Stream a response from a Bun server | Send a long answer piece by piece from Bun: write chunks as they are ready, wait when the reader is slow, stream NDJSON lines, and return an async generator. (157) | write/end with drain, async generators, NDJSON | server.ts, try.ts | Yes | 05-response/files-and-streams.ts, 06-validation/streaming-responses.ts | M | M | One idea |
| `/common/views/` | Render HTML templates from a Bun server | Render HTML pages from a Bun server with EJS, Handlebars or your own engine, pass each page its data, and send a layout with res.render and BunViews. (149) | BunViews, res.render, engines, layouts | server.ts, views/*.ejs | Yes (ejs from npm) | 05-response/views.ts | M | H | One idea |
| `/common/http-headers-for-caching/` | Send ETag and Cache-Control headers from Bun | Tell browsers and CDNs how long to keep a Bun API's answers: typed Cache-Control headers, ETags that answer 304 Not Modified, and Surrogate-Control for a CDN. (158) | cacheControl(), ETag/304, surrogateControl | server.ts, try.ts | Yes | 05-response/cache-control.ts, cookies-and-caching.ts | M | H | One idea |
| `/common/response-checks/` | Stop a Bun API from leaking fields | Check what a Bun API sends before it leaves: declare each answer's schema, strip fields such as password hashes, and send admins and users different shapes. (156) | responseValidation, responseOutput stripping, variants() | server.ts, try.ts | Yes | 06-validation/response-checks.ts, response-variants.ts | M | H | One idea |
| `/common/channels/` | Validate WebSocket messages with a schema | Check every WebSocket message a Bun server gets against a zod schema, answer bad ones with an error frame, and type what the server sends back to each client. (158) | defineChannel, error frames, typed publish | server.ts, chat.contract.ts, try.ts | Yes (client in Bun) | 09-websocket/validated-channel.ts | M | H | One idea |
| `/common/subdomains/` | Route subdomains to tenants in a Bun API | Serve each customer on their own subdomain, such as ada.example.com, from one Bun API: match the host, read the tenant's name, and keep their routes apart. (155) | domain(':tenant.example.com'), req.subdomains | server.ts, try.ts | Yes (Host header via fetch) | 02-routing/sub-routers.ts, 12-options/router-options.ts | M | M | One idea |
| `/common/asyncapi/` | Document WebSocket channels with AsyncAPI | Generate an AsyncAPI 3.0 document from a Bun server's WebSocket channels and server-sent event streams, with every message's schema, and show it on a page. (155) | generateAsyncApi for channels and SSE | server.ts, try.ts | Yes | 13-api-docs/asyncapi-channels.ts | M | M | One idea |
| `/common/how-to/declare-response-statuses/` | Declare every status a Bun route can return | Declare each status a Bun route answers in one table, 201, 404 and 409 included, with its body schema and headers, so the docs and the typed client match it. (157) | Split from return-values: returns(table), headers, media types | server.ts, try.ts | Yes | 02-routing/return-tables.ts | M | M | How to |
| `/common/how-to/version-an-api/` | Version a REST API in Bun with /v1 and /v2 | Serve two versions of a REST API from one Bun server, under /v1 and /v2, share the routes that did not change, and retire the old version when nobody calls it. (159) | /v1 and /v2 routers, shared routes | server.ts, v1.ts, v2.ts | Yes | 02-routing/sub-routers.ts | S | M | How to |
| `/common/how-to/verify-a-webhook-signature/` | Verify a webhook signature in Bun | Check that a webhook really came from the service that sent it: keep the raw request body in Bun, compute its HMAC signature, and compare it in constant time. (158) | Raw body kept, HMAC compared in constant time | server.ts, send.ts | Yes | 04-request/body-parsing.ts (retainBuffer), undecodable-bodies.ts | M | H | How to |
| `/common/how-to/sign-outgoing-webhooks/` | Sign the webhooks your Bun app sends | Sign each webhook your Bun app sends with HMAC-SHA256 so the receiver can trust it, refuse replays with a nonce, and rotate the secret without breaking anyone. (159) | signEnvelope/verifyEnvelope, nonce cache, rotation | sender.ts, receiver.ts | Yes | none: the README's Signed envelope has no example (new) | M | M | How to |
| `/common/how-to/mount-a-fetch-handler/` | Mount a Hono or Fetch handler in a Bun API | Run a Hono app, better-auth or any handler that takes a Request and returns a Response inside a Bun API, under its own path, with the request body intact. (154) | Hono app or any Fetch handler under a path | server.ts, try.ts | Yes (hono from npm) | none: req.webRequest() has no example (new) | S | H | How to |
| `/common/how-to/add-security-headers/` | Add security headers to every Bun response | Add headers such as Strict-Transport-Security and X-Content-Type-Options to every answer a Bun server sends, error pages and static files included. (147) | A before-write hook adds headers to every answer | server.ts, try.ts | Yes | none: before-write hooks have no example (new) | S | H | How to |
| `/common/how-to/refuse-before-reading-the-body/` | Refuse a request before reading its body | Turn a request away in Bun before a byte of its body is read: block an address, refuse an oversized upload early, and keep parsing for the requests you accept. (159) | addBeforeReadHook, deferBody, drops | server.ts, try.ts | Yes | 04-request/per-route-parsing.ts (deferBody); hooks: new | S | M | How to |
| `/common/how-to/raise-the-body-size-limit/` | Fix 413 Payload Too Large in a Bun API | A Bun API answers 413 when a body passes its size limit. See the default limits, raise one for a single route such as an import, and keep the rest small. (153) | The 413 explained, requestParsing() per route | server.ts, try.ts | Yes | 04-request/per-route-parsing.ts, body-parsing.ts | S | H | How to |
| `/common/how-to/send-a-file-download/` | Send a file download from a Bun API | Make the browser save a file instead of showing it: send a download from Bun with its file name, accented names included, from disk or from data in memory. (155) | res.download, Content-Disposition with UTF-8 names | server.ts, try.ts | Yes | 05-response/files-and-streams.ts | S | H | How to |
| `/common/how-to/stream-video-with-range-requests/` | Stream video with range requests in Bun | Let a video player seek through a file served by Bun: answer range requests with 206 Partial Content, refuse impossible ranges, and cache files the right way. (158) | 206/416, If-Range, maxAge/immutable | server.ts, try.ts | Yes (curl -r) | 05-response/files-and-streams.ts, 07-cors-and-static/serve-static.ts | M | M | How to |
| `/common/how-to/answer-json-or-csv/` | Answer JSON, CSV or HTML from one Bun route | Send each client the format it asks for from one Bun route: JSON for code, CSV for a spreadsheet, HTML for a browser, chosen from the request's Accept header. (158) | res.format, req.accepts | server.ts, try.ts | Yes | 05-response/sending.ts (res.format), content-types.ts | S | M | How to |
| `/common/how-to/validate-query-strings/` | Validate query strings and headers in Bun | Check a Bun request's query string, headers and cookies against a schema, turn text such as ?page=2 into a number, and refuse bad values with a clear 400. (154) | query, headers and cookies targets, coercion | server.ts, try.ts | Yes | 06-validation/cookies-and-headers.ts, validate-requests.ts | S | H | How to |
| `/common/how-to/block-prototype-pollution/` | Block prototype pollution in a Bun API | Keep keys such as __proto__ and constructor out of the objects a Bun API parses, refuse fields a schema does not know, and keep user data out of error text. (156) | stripProtoKeys, unknownKeys, generic messages | server.ts, try.ts | Yes | 06-validation/message-scrub.ts, message-options.ts | S | M | How to |
| `/common/how-to/validate-with-valibot/` | Validate a Bun request with valibot | Check a Bun request's body and query with a valibot schema, get the parsed values with their types in the handler, and answer bad requests with a clear 400. (156) | A valibot schema in validate() | server.ts, try.ts | Yes | 06-validation/schema-libraries.ts; split of validation-libraries | S | M | How to |
| `/common/how-to/validate-with-arktype/` | Validate a Bun request with arktype | Check a Bun request's body and query with an arktype type, get the parsed values with their types in the handler, and answer bad requests with a clear 400. (155) | An arktype type in validate() | server.ts, try.ts | Yes | 06-validation/schema-libraries.ts; split of validation-libraries | S | M | How to |
| `/common/how-to/validate-with-class-validator/` | Validate Bun requests with class-validator | Use the DTO classes you already have, written with class-validator decorators, to check a Bun request's body, and set up the decorators Bun needs to read them. (159) | useClassDtos, decorator config | server.ts, dto.ts, tsconfig.json | Yes | 13-api-docs/class-dtos.ts, docs/common/validation-libraries/class-dto | M | M | How to |
| `/common/how-to/custom-404-page/` | Show a custom 404 page in a Bun server | Answer an address nobody wrote a route for with your own 404 page or JSON error in Bun, and send a 500 page that never shows the error's details to a visitor. (158) | setNotFoundHandler, setErrorHandler, finalErrorResponse | server.ts, try.ts | Yes | 03-http-adapter/handlers.ts, listen-and-close.ts | S | H | How to |
| `/common/how-to/use-the-query-method/` | Use the HTTP QUERY method in a Bun API | Accept searches too long for a URL with the new HTTP QUERY method: a body like POST, but safe to repeat and cache like GET, in a Bun API and through CORS. (154) | app.query, the CORS methods list | server.ts, try.ts | Yes | 02-routing/verbs-and-params.ts, 07-cors-and-static/cors.ts | S | L | How to |
| `/common/how-to/build-urls-from-route-names/` | Build URLs from named routes in Bun | Name a Bun route once and build its URLs from the name and parameters, so a link never breaks when the path changes, and read the route a request matched. (154) | router.route(name, params) | server.ts, try.ts | Yes | 02-routing/route-cache.ts, 12-options/router-options.ts | S | L | How to |
| `/common/how-to/accept-compressed-request-bodies/` | Accept gzip request bodies in a Bun API | Read request bodies that a client compressed with gzip, Brotli or zstd in a Bun API, cap how large they may grow once unpacked, and refuse unknown encodings. (157) | gzip/br/zstd bodies, unpacked cap, 415 | server.ts, try.ts | Yes | 04-request/body-parsing.ts | S | L | How to |
| `/common/how-to/log-with-pino/` | Use pino or winston with a Bun server | Send a Bun server's logs through the pino or winston logger you already use, keep one request id on every line, and read the logs in tests without a mock. (154) | fromPino/fromWinston, requestId() | server.ts | Yes (pino from npm) | 10-logging/adapters.ts, request-ids.ts | S | H | How to |
| `/common/how-to/limit-websocket-messages/` | Limit WebSocket messages per user in Bun | Count each WebSocket message against a rate limit in Bun, the same way requests are counted, so one connection cannot flood a chat room with messages. (150) | throttle count() per message | server.ts, try.ts | Yes | none: throttle count() has no example (new) | S | M | How to |
| `/common/how-to/rate-limit-each-route/` | Set a different rate limit per route in Bun | Give a login route a tight limit and the rest of a Bun API a loose one, count signed-in users by account rather than address, and skip limits for health checks. (160) | Per-route overrides, account keys, skipThrottle | server.ts, try.ts | Yes | 16-throttle/per-route.ts, adapter-wide.ts | S | M | How to |
| `/common/how-to/share-limits-with-redis/` | Share throttle limits across Bun servers | Keep one rate limit count for every copy of a Bun API by storing it in Redis or SQL, and choose what happens to requests when that store cannot be reached. (155) | cacheThrottleStore, failMode | server.ts | No: needs Redis | 16-throttle/stores-and-failures.ts | S | M | How to |
| `/common/how-to/upload-several-files/` | Upload several files in one Bun request | Accept one file, several files under one field, or files in several named fields from a single form in a Bun API, and read the text fields sent beside them. (156) | single/array/fields/none | server.ts, form.html, try.ts | Yes | 08-multipart/single-and-multiple.ts | S | M | How to |
| `/common/how-to/limit-upload-size/` | Limit upload size and file types in Bun | Cap the size and number of files a Bun API accepts, refuse types you do not want by their real content rather than their name, and clean up a refused upload. (157) | limits, validatedMimeType sniffing, UploadError codes | server.ts, try.ts | Yes | 08-multipart/limits-and-filters.ts | S | M | How to |
| `/common/how-to/upload-files-to-s3/` | Upload files straight to S3 from Bun | Stream each uploaded file from a Bun API straight into S3 or another store, without writing it to disk first, by writing a small storage of your own for it. (156) | A custom storage streaming to S3 | server.ts, s3-storage.ts | No: needs S3 | 08-multipart/storage.ts (custom storage) | M | H | How to |
| `/common/how-to/check-websocket-origin/` | Stop cross-site WebSocket hijacking in Bun | A WebSocket upgrade carries the visitor's cookies from any website. Check its Origin header in Bun, sign in at the upgrade, and refuse other sites' pages. (154) | Origin check, auth middleware at the upgrade | server.ts, try.ts | Yes | 09-websocket/rooms-and-broadcast.ts | S | M | How to |
| `/common/how-to/broadcast-across-servers/` | Send live events across several Bun servers | Deliver one server-sent event to every visitor, whichever copy of a Bun app they are connected to, by passing events between servers through Redis or Postgres. (159) | createSseChannel transport | server.ts | No: needs Redis or Postgres | 05-response/broadcast-channel.ts | M | M | How to |
| `/common/how-to/resume-a-dropped-stream/` | Resume server-sent events after a drop | Give each server-sent event an id in Bun, so a browser that loses its connection reconnects and receives the events it missed, and say how long to wait. (152) | Auto ids, Last-Event-ID, retry | server.ts, try.ts | Yes | 05-response/files-and-streams.ts; README res.sse() | S | M | How to |
| `/common/how-to/serve-swagger-ui/` | Serve Swagger UI, Redoc or Scalar from Bun | Show a Bun API's OpenAPI document in Swagger UI, Redoc, Scalar or RapiDoc on a page of your own server, protect it with sign-in, and load it with no CDN. (153) | docsRouter viewers, authorize, CDN mirror | server.ts | Yes (prints the page's HTML head) | 13-api-docs/serving-and-viewing.ts | S | H | How to |
| `/common/how-to/describe-errors-and-tags/` | Add tags and error answers to OpenAPI docs | Group a Bun API's routes under tags in its OpenAPI document, give each one a summary, and list the errors it can answer, so its reference page reads well. (154) | describe(), tags/tagGroups, errors | server.ts, try.ts | Yes | 13-api-docs/annotating-routes.ts, sections.ts | M | M | How to |
| `/common/how-to/retry-with-backoff/` | Retry a failing call with backoff in Bun | Retry a call that fails now and then from Bun, wait longer after each try, with jitter, give up after a time limit, and stop on errors not worth retrying. (154) | retry, computeBackoff, withTimeout | retry.ts | Yes | 11-utilities/async-control.ts | S | M | How to |
| `/common/how-to/limit-concurrent-work/` | Limit concurrent work with a semaphore in Bun | Run at most a few tasks at once in Bun with a semaphore, let one task at a time touch shared state with a mutex, and time out work that never finishes. (151) | Semaphore, Mutex, waitUntil | work.ts | Yes | 11-utilities/async-control.ts | S | M | How to |
| `/common/how-to/parse-xml/` | Parse XML in Bun without another library | Read an XML document or an RSS feed in Bun with @bunnery/common's own parser, pick out elements and attributes, and send XML answers from a route. (146) | XML parser, XML answers | parse.ts | Yes | 11-utilities/errors-xml-files.ts | S | M | How to |
| `/common/how-to/make-test-certificates/` | Make test TLS certificates with bunnery-tls | Make a certificate authority, a server certificate and client certificates for local tests with the bunnery-tls command, then call a Bun server over mutual TLS. (160) | testCa(), the bunnery-tls command | server.ts, try.ts | Yes (bunnery-tls) | 17-mtls/bunnery-tls.ts | S | M | How to |
| `/common/how-to/rotate-tls-certificates/` | Rotate TLS certificates without a restart | Replace a Bun server's TLS certificate before it expires without dropping a connection, revoke a client's certificate, and warn when expiry is near. (148) | rotateListener, CRL, certificateExpiry | server.ts | Yes on Linux (reusePort) | 17-mtls/rotation-and-revocation.ts | M | M | How to |
| `/common/how-to/certificates-behind-a-proxy/` | Read client certificates from nginx or Envoy | When nginx, Envoy, an AWS load balancer or Cloudflare checks client certificates for you, read the one it forwards in Bun, and trust only that proxy's header. (158) | forwardedClientCertificate presets | server.ts, try.ts | Yes (try.ts sends the header) | 17-mtls/proxy-presets.ts | M | M | How to |
| `/common/how-to/add-a-health-check/` | Add a health check endpoint to a Bun API | Add a /health route that a load balancer or container platform can call, answered before any middleware runs, and report when a TLS certificate is near expiry. (159) | A native static route, certificateExpiry | server.ts, try.ts | Yes | 03-http-adapter/adapter-options.ts (server.routes) | S | H | Deploy (new) |
| `/common/how-to/deploy-with-docker/` | Run a Bun API in a Docker container | Package a Bun API in a Docker image, listen on the address a container needs, pass settings in environment variables, and stop cleanly when Docker asks it to. (158) | 0.0.0.0, environment, SIGTERM | server.ts, Dockerfile | No: needs Docker (the server part is checked by Bun) | 03-http-adapter/deploying.ts | M | H | Deploy |
| `/common/how-to/compile-to-one-file/` | Compile a Bun API into a single executable | Turn a Bun API into one executable file with bun build --compile, so a server runs it with no Bun installed, and read the files it needs from the right place. (158) | bun build --compile, file paths | server.ts | Yes (bun build --compile) | 03-http-adapter/deploying.ts, helpers/compiled-app.ts | S | H | Deploy |
| `/common/how-to/shut-down-gracefully/` | Shut down a Bun server without dropping requests | Stop a Bun server on SIGTERM safely: refuse new connections, let requests in progress finish, close WebSockets and streams, and give up after a time limit. (155) | close(), closeDrainTimeout, the drain | server.ts, try.ts | Yes | 03-http-adapter/shutdown.ts, listen-and-close.ts | S | H | Deploy |
| `/common/how-to/reload-on-save/` | Reload a Bun server when you save a file | Restart a Bun server as you edit with bun --hot or --watch, keep the port and open connections across reloads, and see helpful error pages in development. (154) | bun --hot/--watch, the dev error page | server.ts | No: a --hot process never exits | 03-http-adapter/development-mode.ts | S | M | Deploy |
| `/common/how-to/deploy-to-railway/` | Deploy a Bun API to Railway | Put a Bun API on Railway: listen on the port it sets, read the visitor's real address through its proxy, add a health check, and stop cleanly on redeploy. (154) | PORT, behindRailway, health check | server.ts | No: needs a Railway account | 15-trust-proxy/client-ip.ts (behindRailway) | S | H | Deploy |
| `/common/how-to/move-from-express/` | Move an Express app to Bun | Move an Express 5 app to Bun one file at a time: what stays the same, the few behaviours that differ, such as subdomains, and how to test each route. (149) | What carries over and what differs | server.ts (Express), server.ts (bunnery), try.ts | Yes (express from npm) | 01-quick-start/index.ts; README Express differences | L | H | Migrate (new) |
| `/common/how-to/move-from-multer/` | Replace multer uploads in a Bun app | Keep multer's single, array and fields uploads, its limits and its error codes when you move to Bun, with disk, memory or your own storage for each file. (153) | The multer API and its error codes | server.ts, try.ts | Yes | 08-multipart/* | M | M | Migrate |
| `/common/how-to/move-from-express-rate-limit/` | Replace express-rate-limit in a Bun app | Keep express-rate-limit's windows, keys, skipped successful requests and 429 answers when you move to Bun, and store the counts in memory, Redis or SQL. (152) | Windows, keys, skipSuccessfulRequests | server.ts, try.ts | Yes | 16-throttle/refunds.ts, adapter-wide.ts | M | M | Migrate |
| `/common/compared/` | bunnery compared with Express, Hono and Elysia | How @bunnery/common compares with Express, Hono and Elysia on Bun: measured requests per second, the Express API it keeps, and when another one fits better. (156) | Measured throughput and API trade-offs | none (figures quoted from benchmarks/results) | No: benchmarks are long runs | benchmarks/ (Express 5, Hono, Elysia, Bun.serve) | M | H | Compare (new) |

Notes on these:

- I used `how-to/move-from-…` for the migrations to match `/nest/how-to/move-from-express/`. The menu group can still be "Migrate".
- `/common/compared/` must state the machine, the Bun version and the date of each figure, and must not re-run anything without the user's yes.
- An express-sse page is not worth one of its own. Fold it into `/common/live-updates/` as a short section.

---

## @bunnery/client

### 1. What it does and its subpaths

@bunnery/client is a typed HTTP client keyed by `"VERB /path"`, over a route map. The map comes from `bun-client generate` (an OpenAPI or AsyncAPI file, a URL or a module), from `RoutesOf<typeof router>`, or is written by hand.

- Calls return discriminated `ok`/`status` results, with `HttpError`, `UnexpectedStatusError`, `NetworkError`, `TimeoutError` and `ValidationError`.
- Settings apply at client, route and call level: retries, idempotency keys, request ids, middleware, token refresh and TLS.
- It has no runtime dependency beyond @bunnery/contract. The root is browser-safe, 4.9 KiB gzipped, with `sideEffects: false`.

| Subpath | What it is for |
|---|---|
| `.` | `createClient`, results and errors, retries, middleware, idempotency, request ids, validation hooks |
| `./codegen` | Generation from code (the API behind `bun-client`) |
| `./zod` | Validation through the generated zod (or zod/mini) module |
| `./arktype` | Validation through the generated arktype module (and precompiled with @ark/aot) |
| `./query` | TanStack Query core: `queries()`, keys, tags, `invalidateTags`, ETags, `observe()`, `live()` |
| `./react` | `createApiHooks`: `useApi`, `useApiSuspense`, `useApiInfinite`, `useApiMutation`, `useLive` |
| `./persist` | `idbPersister` with a typesHash buster |
| `./sse` | `sse()`: server-sent events with headers, resume and validation |
| `./channel` | `channel()`: typed WebSocket channels, codecs `bun-common`/`bun-nest`/custom, encrypted |
| `./graphql` | Typed GraphQL documents, GET for CDN caching, partial errors |
| `./webrtc` | `connectPeer`, `typedDataChannel` |

The bin is `bun-client`.

### 2. Existing guide pages

| Address | Use case | Flags |
|---|---|---|
| `/client/quick-start/` | First typed call | Description 160 (at the edge, fine) |
| `/client/generate/` | Codegen, `--check`, watch | 296 lines. Optional split of "Regenerate while you work" (below). Vague title, "Keep a typed client in step with your Bun API": suggest "Generate a typed client from your Bun API" (41) |
| `/client/results-and-errors/` | The five results, retries, throwOnError | 280 lines; acceptable |
| `/client/validation/` | Generated zod rules in the browser | Title lacks a search phrase ("Check requests in the browser before sending"): suggest "Validate API requests in the browser with zod" (45) |
| `/client/how-to/bundle-arktype-schemas/` | @ark/aot | - |
| `/client/how-to/present-a-client-certificate/` | Outbound mTLS | - |
| `/client/how-to/refresh-an-expired-token/` | Token refresh once | - |
| `/client/how-to/test-with-the-client/` | Tests through the client | - |
| `/client/index/` | Overview | Description 136. Replacement (152): "What @bunnery/client does, when a browser page or a script calling your Bun server needs it and when it does not, and which of its guides to read first." |
| `/client/mistakes/` | Error messages | - |

### 3. Examples no page covers

- **examples/common/14-typed-client:**
  - No page: `channel`, `graphql`, `graphql-idempotency`, `live-invalidation`, `query-layer`, `request-ids`, `returns-client`, `sse`, `webrtc`.
  - Partly covered: `results-and-tls` (results-and-errors and present-a-client-certificate), `http-client` (one step of common/typed-routes), `generate-client` (generate).
  - The helpers (`api.gen.ts`, `api.zod.gen.ts`, `chat.contract.ts`, `serve.ts`, `tls-outside-bun.ts`) are reusable fixtures for the new pages.
- **examples/nest/12-typed-client:** none of the four has a page in either section:
  - `controller-client`;
  - `dev-types` (DevTypesModule);
  - `gateway-channel` (codec `bun-nest`, `@ValidateMessage`, `@Emits`);
  - `invalidates` (`@Invalidates` feeding live invalidation).
- **examples/docs/client:** holds only the existing pages' files (generate, quick-start, results-and-errors, validation, the four how-tos).

Features with no example at all: React hooks, `idbPersister`, infinite queries, client middleware (tracing or mocking), `--openapi` from a file, one client per frontend (`--document`/`--config`), SSR hydration, and file upload and download through the client.

### 4. README use cases no page covers

- **Usage:**
  - `api.url()` and `api.op.<operationId>`;
  - a hand-written map;
  - the manifest.
- **Generator:**
  - `--openapi`/`--asyncapi` files, YAML included, for someone else's API;
  - `--module` in process;
  - `--zod` mini or classic;
  - `--include`, `--config` targets, one client per frontend (`--document`), the token file;
  - what it writes: `x-bun-errors` unions, response headers and media, cache tags, `encrypted`, idempotency, SSE events, channels;
  - the JSON Schema to TS mapping (the `z.date()` warning).
- **Results:** `accept` to choose CSV or JSON.
- **Settings by level:**
  - idempotency keys (`"all-unsafe"`, the 409 in flight);
  - request ids (the CORS preflight caveat);
  - middleware (traceparent, mocking, caching);
  - TLS per route or call.
- **Validation:**
  - using the server's own browser-safe schemas, with a bundle test that no server code ships;
  - bring-your-own schemas;
  - a Date transform in result types.
- **Query layer:**
  - tags from `Cache-Tag`/`Surrogate-Key` (@bunnery/cache's `cacheResponse`), `invalidateTags`;
  - ETag/304;
  - optimistic updates with rollback;
  - infinite queries;
  - framework-free `observe()`;
  - `live()` over websocket or sse, `onDenied`.
- **React:** every hook; SSR through `HydrationBoundary`.
- **Persist:** `idbPersister` with a typesHash buster.
- **Bodies:**
  - multipart and urlencoded;
  - downloads as Blob with filename, stream or arrayBuffer;
  - NDJSON and raw streams;
  - streamed request bodies (duplex half).
- **SSE:** headers (unlike EventSource), resume, reconnection, heartbeat, validation, variants, backpressure.
- **Channel:**
  - request/reply, `messages()`, `$state`;
  - one socket per URL;
  - `fatalCloseCodes`, heartbeat, resubscribe;
  - the offline buffer, `sendWhenReady`;
  - codecs (`bun-nest` for Nest gateways and acks), encrypted channels, `onExchange` debugging.
- **GraphQL:** gql.tada or graphql-codegen types, GET for CDNs, idempotent mutation retries, partial errors, `throwOnGraphQLErrors`, `q.graphql()`. Subscriptions are out of scope; say so on the page.
- **WebRTC:** trickle ICE, node-datachannel or werift in Bun, `typedDataChannel` requests and backpressure.
- **Query-string serialisation.**

The README makes no comparison with openapi-fetch, tRPC or axios. A comparison page would need measured bundle and API facts; I am not proposing one.

### 5. Proposed pages

These are 23 pages. Each page's files live in `examples/docs/client/<page>/`.

| Address | Title | Description (count) | Use case | Files | Checked | Builds on | Size | Value | Group |
|---|---|---|---|---|---|---|---|---|---|
| `/client/react/` | Call a Bun API from React with typed hooks | Fetch from a Bun API in a React app with typed hooks: useApi for reads, useApiMutation for changes, Suspense, infinite lists and data rendered on the server. (157) | createApiHooks, useApi, Suspense, SSR | api.gen.ts, App.tsx, render.ts | Yes if rendered with react-dom/server in Bun | 14-typed-client/query-layer.ts; README React (no example) | L | H | One idea |
| `/client/query-layer/` | Use TanStack Query with a typed API client | Cache a typed API client's answers with TanStack Query: one key per route and input, refetch what a change affects by cache tag, and reuse ETags with 304s. (155) | q.query/q.mutation, keys, tags, ETags | server.ts, queries.ts | Yes (query-core runs in Bun) | 14-typed-client/query-layer.ts | M | H | One idea |
| `/client/server-sent-events/` | Read server-sent events with auth headers | Listen to a Bun server's events from the browser with a typed client that sends auth headers, unlike EventSource, reconnects, resumes, and checks each event. (157) | sse(), headers, resume, validation | server.ts, listen.ts | Yes | 14-typed-client/sse.ts | M | H | One idea |
| `/client/websocket-client/` | A typed WebSocket client for a Bun server | Talk to a Bun WebSocket channel with a typed client: send, ask and wait for a reply, listen by event name, reconnect on its own, and buffer messages offline. (157) | channel(), request/reply, reconnection | server.ts, chat.contract.ts, client.ts | Yes | 14-typed-client/channel.ts | M | H | One idea |
| `/client/graphql/` | Call a GraphQL API with typed results | Send typed GraphQL queries and mutations with @bunnery/client, cache them through a CDN with GET, read partial errors, and retry a mutation once, safely. (153) | Typed documents, GET, partial errors | server.ts, client.ts | Yes (BunHttpAdapter stands in for the API) | 14-typed-client/graphql.ts, graphql-idempotency.ts | M | H | One idea |
| `/client/webrtc/` | Send data peer to peer with WebRTC in Bun | Connect two peers with WebRTC through a Bun signalling server, then send typed messages and requests over a data channel with no server in between. (147) | connectPeer, typedDataChannel | signal.ts, peers.ts | Yes (node-datachannel from npm, a native module) | 14-typed-client/webrtc.ts | L | M | One idea |
| `/client/how-to/regenerate-while-you-work/` | Regenerate a typed client while you work | Keep a typed client in step with a Bun API as you code: the dev server shares its types, bun-client watch rewrites the map on each save, and none of it ships. (158) | Split from generate: devTypes, watch, the token file | server.ts | No: watch never exits (devTypes' document fetch can be checked) | client/generate; nest/12-typed-client/dev-types.ts | M | M | How to |
| `/client/how-to/optimistic-updates/` | Show an optimistic update and roll it back | Show a change on screen before the API confirms it, roll it back if the request fails, and refetch the lists it touched, with a typed client and TanStack Query. (160) | onMutate, rollback, invalidate | server.ts, try.ts | Yes | 14-typed-client/query-layer.ts | S | M | How to |
| `/client/how-to/load-more-on-scroll/` | Load more results as the reader scrolls | Page through a typed API's results with an infinite query: ask for the next page when the reader nears the end, and keep every page already loaded in the cache. (160) | Infinite query, pageParam | server.ts, try.ts | Yes | none: infinite queries have no example (new) | M | M | How to |
| `/client/how-to/refetch-when-data-changes/` | Refetch data when the server says it changed | Have a Bun server tell open pages which cached data went stale, over a WebSocket or server-sent events, so each page refetches only what changed for its user. (158) | liveInvalidation with q.live() | server.ts, client.ts | Yes | 14-typed-client/live-invalidation.ts; nest/12-typed-client/invalidates.ts | M | H | With other packages |
| `/client/how-to/keep-data-across-reloads/` | Keep fetched data across page reloads | Save a typed client's cached answers in IndexedDB so a page shows them at once after a reload, and drop them all when the API's types change after a deploy. (156) | idbPersister, the typesHash buster | persist.ts | No: needs IndexedDB (a browser) | none: idbPersister has no example (new) | S | L | How to |
| `/client/how-to/upload-a-file/` | Upload a file from a typed API client | Send a file and form fields to a Bun API with a typed client: multipart bodies from a file input, URL-encoded forms, and streamed bodies for large files. (153) | multipart, forms, duplex bodies | server.ts, try.ts | Yes | README Bodies (no client example) | S | H | How to |
| `/client/how-to/download-a-file/` | Download a file with a typed API client | Download a file from a Bun API with a typed client, get its name from the answer, and read it as a Blob, a stream or bytes, without loading it all at once. (155) | Blob with filename, stream | server.ts, try.ts | Yes | README Bodies (no client example) | S | M | How to |
| `/client/how-to/read-an-ndjson-stream/` | Read an NDJSON stream from a typed client | Read a Bun API's answer line by line as it streams, with each NDJSON line parsed and checked by its schema, and stop reading early without leaking the request. (159) | Streamed NDJSON, a schema per line | server.ts, try.ts | Yes | 06-validation/streaming-responses.ts (the server half) | S | M | How to |
| `/client/how-to/retry-failed-requests/` | Retry failed requests with backoff | Retry a typed client's failed requests with backoff, wait as long as the server's Retry-After asks, and never retry a request that could run twice by mistake. (158) | retries, Retry-After, unsafe methods | server.ts, try.ts | Yes | 14-typed-client/results-and-tls.ts | S | M | How to |
| `/client/how-to/send-an-idempotency-key/` | Charge a card once, even when a call retries | Send an idempotency key with each payment or order request from a typed client, so a retry after a dropped connection never charges or orders twice. (148) | idempotency "all-unsafe", the 409 in flight; links cache/idempotency | server.ts, try.ts | Yes (memory store) | 14-typed-client/request-ids.ts, graphql-idempotency.ts | M | H | With other packages |
| `/client/how-to/add-headers-to-every-call/` | Add tracing headers to every API call | Add a traceparent, a request id or a header of your own to every call a typed client makes, with a middleware, and log how long each request takes. (147) | Middleware, traceparent, timing | client.ts, try.ts | Yes | none: middleware has no example (new) | S | M | How to |
| `/client/how-to/generate-from-an-openapi-file/` | Generate a TypeScript client from OpenAPI | Turn any OpenAPI 3.1 file, JSON or YAML, into a typed TypeScript client with bun-client generate, for your own API or someone else's, and check it in CI. (153) | --openapi YAML, a third-party API, --check | openapi.yaml, try.ts | Yes | README Generator --openapi (no example) | M | H | How to |
| `/client/how-to/type-a-client-without-codegen/` | Type an API client with no code generation | Type a client straight from a Bun API's routes with RoutesOf, with no generated file, when the server and the frontend live in the same repository. (147) | RoutesOf in a monorepo | server.ts, try.ts | Yes | 14-typed-client/http-client.ts | S | M | How to |
| `/client/how-to/one-client-per-frontend/` | Generate one client for each frontend | Give a customer app and a back office each a client with only the routes it may call, from one Bun API, so nothing private ships in the wrong bundle. (149) | --document, --config targets | server.ts, bunclient.config.ts | Yes | README one client per frontend (no example) | M | L | How to |
| `/client/how-to/call-a-nestjs-api/` | Call a NestJS API with a typed client | Generate a typed client from a NestJS app on Bun, from its controllers' validation and docs, and call it from a browser or a test with every route typed. (153) | @Validate/@Describe to a route map | app.module.ts, try.ts | Yes | nest/12-typed-client/controller-client.ts | M | H | With other packages |
| `/client/how-to/talk-to-a-nestjs-gateway/` | Call a NestJS WebSocket gateway with types | Talk to a NestJS WebSocket gateway on Bun from a typed client: send messages its handlers validate, wait for acknowledgements and listen for events it emits. (157) | codec bun-nest, acks, @Emits | chat.gateway.ts, try.ts | Yes | nest/12-typed-client/gateway-channel.ts | M | M | With other packages |
| `/client/how-to/render-on-the-server/` | Prefetch typed queries for server rendering | Fetch a page's data on the server with a typed client, send it with the HTML, and let React pick it up in the browser without fetching it a second time. (152) | prefetch, HydrationBoundary | server.tsx | Yes (react-dom/server in Bun) | none: README SSR (new) | M | L | How to |

The two NestJS pages could live under `/nest/how-to/` instead. Whoever owns the nest section should decide, so the same use case gets only one page.

---

## @bunnery/contract

### 1. What it does and its subpaths

@bunnery/contract is the transport-agnostic contract core, with no dependency and browser-safe.

- `defineTransport` declares the parts each side carries, and `.contract()` maps the parts to Standard Schemas (zod, valibot, arktype, yup).
- `createReceiver` parses what a side gets, and `createSender` checks what it sends. A mismatch resolves to a `ContractError` rather than throwing, and `guard.sync` serves synchronous schemas.
- GuardOptions: `policy` (error, warn or off), `logger`, `onIssues`, `undeclaredKey`, `redactPaths`, `messages: "generic"`, `stripProtoKeys`.
- It also provides `describeContract`, `mergeContracts`, `documented`, `recordOf`, `attachContract`/`getContract`/`forwardContract`, and `channelContract`/`channelErrorFrame`/`wsTransport` (with `encrypted: true` for @bunnery/encryption).
- @bunnery/common re-exports it unchanged as `./contract`.

| Subpath | What it is for |
|---|---|
| `.` | Everything above |
| `./lib`, `./lib/<module>` | Deep imports of the same modules (guard, model, http, sse, channel, logger, errors, standardSchema) for helpers the root does not export |

### 2. Existing guide pages

| Address | Use case | Flags |
|---|---|---|
| `/contract/quick-start/` | First contract, receiver and sender | - |
| `/contract/share-with-the-server/` | One contract for the browser and Bun | - |
| `/contract/policies/` | error, warn, off; logger | Thin on `onIssues` (a new page below) |
| `/contract/how-to/check-a-file-of-messages/` | JSON Lines | - |
| `/contract/how-to/use-valibot/` | valibot | - |
| `/contract/index/` | Overview | Description 118, far short. Replacement (152): "What @bunnery/contract does, when a Bun app, a browser or a worker needs its message checks and when it does not, and which of its guides to read first." |
| `/contract/mistakes/` | Error messages | Description 134. Replacement (151): "The messages @bunnery/contract and TypeScript show when a contract or a guard is used the wrong way, what each one means, and the change that fixes it." |

### 3. Examples no page covers

- **examples/docs/contract:** holds only the existing pages.
- **In examples/common:**
  - `06-validation/custom-transport.ts` (a whole UDP transport) has no page;
  - `06-validation/message-options.ts` (generic messages, redactPaths) has no page;
  - `14-typed-client/helpers/chat.contract.ts` (a channelContract shared by both ends) is used only by examples;
  - `06-validation/contract-sharing.ts` is covered by share-with-the-server.

No example shows `mergeContracts`, `describeContract`, `recordOf` or `undeclaredKey` in a guide style.

### 4. README use cases no page covers

- keyed sides and `undeclaredKey`;
- `describeContract` and `mergeContracts` (including the warning about a refined part);
- carrying a contract on a middleware (`attachContract`/`forwardContract`);
- channel contracts, and `encrypted: true` (which refuses a key or fallback in the declaration);
- `redactPaths` and generic messages;
- `stripProtoKeys`;
- yup's async schemas and the `guard.sync` TypeError;
- the logger forms (`ContractLogSink`; pino needs `fromPino`);
- writing a transport;
- the jobs-shaped transport of the README's own Usage example.

### 5. Proposed pages

These are 9 pages. Each page's files live in `examples/docs/contract/<page>/`.

| Address | Title | Description (count) | Use case | Files | Checked | Builds on | Size | Value | Group |
|---|---|---|---|---|---|---|---|---|---|
| `/contract/channel-contracts/` | Type WebSocket messages for server and browser | Write one contract for a WebSocket channel's messages, check them on a Bun server and in the browser, and get each message's type on both sides from it. (152) | channelContract shared by both ends | chat.contract.ts, server.ts, client.ts | Yes | 14-typed-client/helpers/chat.contract.ts, 09-websocket/validated-channel.ts | M | H | One idea |
| `/contract/how-to/check-messages-on-any-transport/` | Validate messages on any transport in Bun | Check messages that arrive over UDP, a queue or any other transport against a contract in Bun: parse each as it comes in and check each reply before it goes. (157) | defineTransport, receiver and sender | transport.ts, server.ts, try.ts | Yes (UDP on loopback) | 06-validation/custom-transport.ts | M | M | How to |
| `/contract/how-to/check-worker-messages/` | Check messages between threads in Bun | Check the messages a Bun Worker or a browser Web Worker gets with postMessage against a contract, so one bad message cannot break the thread that reads it. (155) | postMessage checked by a receiver | main.ts, worker.ts | Yes (Bun Worker) | none (new; the README does not list this use case) | S | M | How to |
| `/contract/how-to/check-job-data/` | Check background job data with a contract | Check the data a background job is given before it runs, and its result before it is saved, with a contract the code adding jobs shares with the worker. (152) | A shared job data contract; links jobs/queues | contract.ts, try.ts | Yes (memory driver) | README Usage (the jobs transport) | S | M | With other packages |
| `/contract/how-to/use-arktype/` | Write a @bunnery/contract contract with arktype | Describe a contract's messages with arktype types instead of zod, check them in Bun or a browser, and see the issues arktype reports when a message is wrong. (157) | arktype in a contract | contract.ts, try.ts | Yes | 06-validation/schema-libraries.ts | S | L | How to |
| `/contract/how-to/use-yup/` | Check messages with yup's async schemas | Use yup schemas in a contract, await each check because yup answers asynchronously, and see why guard.sync() refuses a schema that returns a Promise. (149) | Async schemas, await, the guard.sync refusal | contract.ts, try.ts | Yes | README guard.sync TypeError | S | L | How to |
| `/contract/how-to/hide-values-in-errors/` | Keep user data out of validation errors | Stop a message's values, field names and keys from reaching logs or error answers when a contract check fails, with generic messages and redacted paths. (152) | redactPaths, messages: "generic" | contract.ts, try.ts | Yes | 06-validation/message-options.ts | S | M | How to |
| `/contract/how-to/send-failures-to-telemetry/` | Send contract failures to your error tracker | Count and report every message that fails a contract with onIssues, to Sentry, OpenTelemetry or your logs, without logging the values the message carried. (154) | The onIssues hook | contract.ts, try.ts | Yes (the check uses a log sink) | 06-validation/message-options.ts; contract/policies | S | M | How to |
| `/contract/how-to/combine-contracts/` | Combine and describe contracts in Bun | Merge two contracts into one, list what each side of a contract carries as data, and print a contract's schemas for documentation or a test snapshot. (149) | mergeContracts, describeContract | contracts.ts, try.ts | Yes | 06-validation/contract-sharing.ts | S | L | How to |

`check-worker-messages` is the one proposal that goes beyond what the README states. It is an ordinary use of `defineTransport`, but it needs a new example, and the page should not claim more than the example shows.

---

## 6. Internal linking

- **The channel triad needs one canonical page per intent.** `/common/channels/` is the server, `/client/websocket-client/` the browser and `/contract/channel-contracts/` the shared declaration. Each opens by naming the other two in one sentence, and each title stays distinct (as above), so they do not compete for the same search.
- **Cross-section overlaps to resolve with links, not duplicate content:**
  - common/behind-a-proxy, security/behind-a-proxy and auth/how-to/real-ip-behind-a-proxy all target "real IP behind a proxy". Make common's the canonical explanation; the other two link to it for trustProxy and keep only their own angle.
  - common/rate-limits against security/rate-limits: common's page already has a "throttle or @bunnery/security?" section. Mirror it on security's page, and link the new throttle how-tos from both.
  - The webhook pages (common verify and sign, security/how-to/protect-a-webhook, nest/how-to/verify-a-webhook, signatures/quick-start) should share one "Other ways" list in their "Next".
  - common/http-headers-for-caching should link cache/http-caching and cache/tags, and say where each fits.
  - client/how-to/send-an-idempotency-key should link cache/idempotency for the server half.
  - client/how-to/refetch-when-data-changes should link cache/tags and nest/12's `@Invalidates` page, if nest gets one.
  - common/how-to/mount-a-fetch-handler should link auth/quick-start, since better-auth is the main reason to use it.
  - contract/how-to/check-job-data should link jobs/queues.
  - client/how-to/call-a-nestjs-api should link nest/api-docs.
- **Idea pages link down, how-tos link up.**
  - Each idea page's "Next" lists its how-tos. For example, uploads lists upload-several-files, limit-upload-size, upload-files-to-s3 and move-from-multer; validation lists the three library pages, validate-query-strings and block-prototype-pollution.
  - Each how-to's opening names its idea page.
  - The `/common/` index's "What is in it" list should reach every idea page and the new Deploy, Migrate and Compare groups.
- **Mistakes pages link to the fix.** For example:
  - the 413 entry goes to raise-the-body-size-limit;
  - "Other computers cannot reach the server" goes to deploy-with-docker;
  - "The request never gets an answer" goes to declare-response-statuses or return-values;
  - client/mistakes' stale-map entry goes to regenerate-while-you-work.
- **Reference pages link to guides.** Each `reference.json` section page should end with "How to" links to the pages that use it (throttling to the four throttle pages, mtls to the three certificate pages, multipart to the upload pages).
- **New menu groups go in `site/src/sections.ts`:** Deploy (health check, Docker, single executable, shutdown, reload on save, Railway), Migrate (the three move-from pages), With other packages, and Compare. The "How to" groups for common will get long (about 40), so consider sub-groups: Requests and responses, Validation, Uploads, Real time, Docs, TLS, Utilities.
- **Splits need redirects.**
  - If return-values loses its tables section to declare-response-statuses, keep the old address and add the moved anchors' text to the new page. A redirect is needed only if a page leaves its address (`redirects.json`).
  - The validation-libraries split keeps its page as an overview linking to the three library pages.
- **Anchor text should be the target page's search phrase** (for example "verify a webhook signature", not "this page"), and the `/words/` glossary should be linked on first use of proxy, CORS, mTLS and idempotency.
- **Process for each new page:**
  - its folder in `examples/docs/<section>/<page>/`;
  - `bun run snippets` and `bun run pages` on the checked ones;
  - `bun run build`, and `bun scripts/build-skill.ts` if any `reference.json` changes, so the llms files and the skill stay in step.
  - Do not add anything to `planned.json` unless a link to an unwritten page has to ship; it is empty today.
- **Text that ships must not cite plans.** None of the titles or descriptions here cite plans or issue numbers. The class-dtos example's plan comment must stay out of any page.
