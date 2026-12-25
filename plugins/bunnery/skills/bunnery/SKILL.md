---
name: bunnery
description: Builds and changes Bun applications with the bunnery packages (@bunnery/common, nest, jobs, cache, security, auth, client, contract, encryption, i18n, signatures, sql, ui) - Express 5 style HTTP servers on Bun.serve, NestJS on Bun, schema-validated typed routes, background jobs and schedules, caching, request defence, better-auth sessions, public-key encryption of what a browser sends, messages in many languages, signed HTTP requests, typed HTTP clients and admin UIs. Use when a project depends on any @bunnery/* package, when asked to build an HTTP API, Nest app, job queue, cache, rate limit or login protection on Bun with bunnery, or when debugging behaviour of these packages (validation types lost, jobs not retrying, cache silently bypassed, nothing rate-limited in tests, decorators failing under Bun).
license: MIT
compatibility: Bun 1.4.2 or later; the @bunnery/* 4.x packages (npm). Nest support needs NestJS 11.1.20+ or any 12.x.
---

# bunnery

bunnery is a set of Bun-first packages. Bun runs the `.ts` sources directly:
there is no build step. Every package needs **Bun 1.4.2 or later**.

| Package | What it is |
|---|---|
| `@bunnery/common` | An Express 5 style HTTP layer on `Bun.serve`: `BunHttpAdapter`, `BunRouter`, `validate()`, uploads, WebSockets, SSE, logging and OpenAPI. Everything below builds on it. |
| `@bunnery/nest` | The NestJS HTTP and WebSocket adapter on @bunnery/common, plus Nest modules for jobs, cache, security, auth and encrypted requests (`/jobs`, `/cache`, `/security`, `/auth`, `/encryption`). |
| `@bunnery/jobs` | Queues and workers (`BunQueue`, `BunQueueWorker`), scheduled runners (`BunRunner`), the per-service `BunJobs`, and an admin API, over memory, file, SQL, Redis or MongoDB. |
| `@bunnery/cache` | `createCache` over memory, file, SQLite, SQL, Redis, MongoDB, S3 and more: `getOrSet`, tags, two tiers, HTTP response caching, shared rate-limit stores. |
| `@bunnery/security` | `createSecurity`, a request-defence engine: rate limits, bans, allow and deny lists, login defences and dry run, installed on an adapter or a plain `Bun.serve`. |
| `@bunnery/auth` | Your own better-auth instance mounted on bunnery: `mountAuth`, `requireSession`, a SQL adapter and the `authorize` callbacks for the admin APIs. |
| `@bunnery/client` | `createClient<Routes>()`, a typed, browser-safe HTTP client with results by status, plus TanStack Query, React, SSE and channels. |
| `@bunnery/contract` | Dependency-free Standard Schema contracts and guards, shared by servers and browsers. |
| `@bunnery/encryption` | Public-key encryption of values from a frontend to its API: `createEncryptor` in the browser, `createDecryptor` and the `encrypted()` schema on the server; `encryptedFetch` and `encryptedRoute` for whole requests and their replies, `encryptRoutes` for a @bunnery/client; the two halves of a `@bunnery/common` channel declared `encrypted: true`. No dependency. |
| `@bunnery/i18n` | Messages in many languages, for a server and a browser: `Accept-Language` negotiation, canonical tags and writing direction. Being built in 4.4.0. No dependency. |
| `@bunnery/signatures` | Signed HTTP requests (RFC 9421) and proof of possession: `signRequest`, DPoP proofs, `private_key_jwt` client assertions in the browser-safe root; `@bunnery/client` middleware in `./client`; their synchronous verifiers and replay stores in `./server`; `Content-Digest`, JWK thumbprints. Being built in 4.4.0. No dependency. |
| `@bunnery/sql` | The shared SQL layer: dialects, schema definitions and a safe schema sync, keyset cursors, connections. |
| `@bunnery/ui` | Prebuilt admin UIs mounted as routers: `jobsUi`, `securityUi`, `docsUi`. |

## Which reference to read

Read the matching file in `references/` **before writing code** for the task.
Each one opens with how the package works and its pitfalls (silent ones
first), followed by the README's install section, every entry's exports, and
links to the guides.

| Task | Read |
|---|---|
| HTTP routes, middleware, validation, error handlers, uploads, WebSockets, SSE, `fetch()` tests, deployment | [references/common.md](references/common.md) |
| A NestJS app: bootstrap, DTOs, gateways, Nest modules for jobs, cache, security, auth and encryption | [references/nest.md](references/nest.md), then common.md for the adapter |
| Background jobs, retries, schedules, cron, child-process runners, the jobs admin API | [references/jobs.md](references/jobs.md) |
| Caching a lookup, HTTP response caching, a rate-limit store shared by processes | [references/cache.md](references/cache.md) |
| Rate limits, bans, login protection, proxies and client IPs, bot defences | [references/security.md](references/security.md) |
| Sign-in, sessions, roles, better-auth's database, protecting the admin APIs | [references/auth.md](references/auth.md) |
| Calling an API from a browser, another service or a test, with types | [references/client.md](references/client.md) |
| Schemas shared by server and browser, message guards, channel contracts | [references/contract.md](references/contract.md) |
| Encrypting a field, a request or a WebSocket channel in the browser so only the API can read it, key rotation | [references/encryption.md](references/encryption.md) |
| Choosing a reader's language from `Accept-Language`, text in several languages | [references/i18n.md](references/i18n.md) |
| Signing or verifying a request (RFC 9421), DPoP proofs, client assertions (`private_key_jwt`), nonce replay stores, `Content-Digest`, a JWK thumbprint, debugging a signature that does not verify | [references/signatures.md](references/signatures.md) |
| Your own tables, migrations through schema sync, keyset paging | [references/sql.md](references/sql.md) |
| Admin UIs for jobs or security, an API docs page | [references/ui.md](references/ui.md) |

The online documentation is at https://bunnery.kingsleyweb.net. An index for
agents is at https://bunnery.kingsleyweb.net/llms.txt, and every page has a
Markdown copy: `/jobs/retries/` is at https://bunnery.kingsleyweb.net/jobs/retries.md.

## Set up

```bash
bun add @bunnery/common zod          # plus whichever packages the task needs
bun add -d @types/bun typescript     # typescript for `bunx tsc --noEmit`
```

For Nest: `bun add @bunnery/nest @nestjs/common @nestjs/core reflect-metadata rxjs`.
@bunnery/nest accepts NestJS `^11.1.20 || ^12.0.0`, so a new install takes
the latest 12.x (12.6.3 when this skill was last tried end to end).

For Nest, and for class-validator DTOs, the app's root `tsconfig.json` needs
`"experimentalDecorators": true` and `"emitDecoratorMetadata": true`. **Bun
reads these from the tsconfig in the working directory**, not the file's, so
start the app and its tests from that folder.

## Core idioms

**A server.** Validation types the handler. Error handlers go last, with
exactly four parameters. Bind `0.0.0.0` to be reachable from outside a
container.

```ts
import type { RouterErrorMiddlewareHandler } from "@bunnery/common";
import { BunHttpAdapter, validate, ValidationError } from "@bunnery/common";
import { z } from "zod";

// First argument: the request timeout in ms (0 = none). Options second.
const app = new BunHttpAdapter(30_000, {
  request: { parseBody: { maxContentLength: "1mb" } }, // no body limit by default
  trustProxy: "loopback", // only when a proxy on this host forwards to the app
});

app.get(
  "/books/:id",
  // The validator must sit directly before the handler, or the types are lost.
  validate({ query: z.object({ page: z.coerce.number().int().min(1).default(1) }) }),
  (req, res) => {
    res.json({ id: req.params.id, page: req.query.page }); // string, number
  },
);

app.use(((error, _req, res, _next) => {
  if (error instanceof ValidationError) {
    // issues: [{ target: "query", path: "page", message }]; targets: ["query"]; status: 400
    res.status(error.status).json({ error: "Invalid request", issues: error.issues });
    return;
  }
  const status = (error as { status?: number }).status ?? 500;
  res.status(status).json({ error: status < 500 ? (error as Error).message : "Internal error" });
}) satisfies RouterErrorMiddlewareHandler);

await app.listen(Number(process.env.PORT ?? 3000), "0.0.0.0"); // the default host is 127.0.0.1
```

**Any Standard Schema validates**: zod 4, valibot 1, arktype 2 and yup 1 pass
straight to `validate()`. Wrap anything else:

```ts
import { toStandardSchema, validate } from "@bunnery/common";

const Page = toStandardSchema<{ page: number }>((input) => {
  const page = Number((input as { page?: unknown } | undefined)?.page ?? 1);
  return Number.isInteger(page) && page > 0
    ? { value: { page } }
    : { issues: [{ message: "page must be a positive integer", path: ["page"] }] };
});

export const pageQuery = validate({ query: Page }, { onFailure: "respond" }); // 400 JSON with issues
```

**Class DTOs**: register class-validator once, at startup, then pass the class
as a schema. This needs the decorator options and `reflect-metadata` imported
first.

```ts
import "reflect-metadata";
import { BunRouter, useClassDtos, validate } from "@bunnery/common";
import { plainToInstance } from "class-transformer";
import { IsInt, Min, validate as classValidate } from "class-validator";

useClassDtos({ plainToInstance, validate: classValidate });

class SearchQuery {
  @IsInt()
  @Min(1)
  page!: number;
}

const router = new BunRouter();
router.get("/search", validate({ query: SearchQuery }), (req, res) => {
  res.json({ page: req.query.page }); // a number
});
```

**Tests without a port.** `app.fetch()` runs the real pipeline. Pass
`remoteAddress` when the code keys on the client.

```ts
import { expect, test } from "bun:test";
import { BunHttpAdapter } from "@bunnery/common";

test("answers", async () => {
  const app = new BunHttpAdapter();
  app.get("/ip", (req, res) => res.json({ ip: req.ip }));
  const res = await app.fetch("/ip", { remoteAddress: "203.0.113.5" });
  expect(await res.json()).toEqual({ ip: "203.0.113.5" });
});
```

**Nest**: pass bunnery's adapter, not `@nestjs/platform-express`.

```ts
import "reflect-metadata";
import { BunHttpAdapter } from "@bunnery/nest";
import { Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";

@Module({})
class AppModule {}

const adapter = new BunHttpAdapter(30_000, { request: { parseBody: { maxContentLength: "100kb" } } });
const app = await NestFactory.create(AppModule, adapter);
app.enableShutdownHooks(); // drains requests and jobs on SIGTERM
app.useWebSocketAdapter(adapter.webSocketAdapter); // only with gateways, before listen()
await app.listen(Number(process.env.PORT ?? 3000), "0.0.0.0");
```

**Jobs**: retries are off unless you set `attempts`. Producers and workers
must share one backend.

```ts
import { BunJobs } from "@bunnery/jobs";

const jobs = new BunJobs({
  namespace: "shop",
  driver: { type: "redis", url: process.env.REDIS_URL ?? "redis://127.0.0.1:6379" },
});
jobs.define<{ to: string }>(
  "sendEmail",
  async (job) => `sent to ${job.data.to}`,
  { attempts: 5, backoff: { type: "exponential", delay: 1_000 } }, // attempts = total tries
);
await jobs.start({ concurrency: 4 });
await jobs.now("sendEmail", { to: "ada@example.com" });
process.once("SIGTERM", () => void jobs.close({ timeout: 8_000 }));
```

**Cache**: a backend that is down is bypassed silently, so listen for it.

```ts
import { createCache, redisDriver } from "@bunnery/cache";

export const cache = createCache({
  driver: redisDriver({ url: process.env.REDIS_URL ?? "redis://127.0.0.1:6379" }),
  ttl: 60_000, // milliseconds
  timeout: 300, // per operation; the default 2 s makes an outage slow
});
cache.on("error", ({ phase, error }) => console.error("cache", phase, error));

export const getBook = (id: number) =>
  cache.getOrSet(`book:${id}`, async () => ({ id, title: "Dune" }), { tags: ["books"] });
```

**Security**: install it before any route. Loopback and private addresses are
exempt from address limits, so a local test never sees a 429; test from
`remoteAddress: "203.0.113.5"`. This sets up two defences:

- a route limit, which is **per address** (a limit's `key` defaults to `"ip"`);
- the account defences, which count failures **per username** and act only on
  a `securityProfile("login")` route whose `identify` returns `username`.

Without that `username`, the profile does nothing. security.md tests both.

```ts
import type { BunRequest } from "@bunnery/common";
import { BunHttpAdapter } from "@bunnery/common";
import { createSecurity } from "@bunnery/security";
import { installSecurity, securityProfile } from "@bunnery/security/http";

const security = createSecurity({
  policy: { limits: [{ id: "login", limit: 5, window: "1m", routes: ["POST /login"] }] }, // per address
  secret: process.env.SECURITY_SECRET, // >= 32 bytes; required with a shared store
  identify: (req: BunRequest) => {
    const body = req.body as { email?: unknown } | undefined; // the attempted account
    return { username: typeof body?.email === "string" ? body.email : undefined };
  },
});
const app = new BunHttpAdapter(30_000, { trustProxy: ["10.0.0.0/8"] }); // your proxies
await installSecurity(app, security); // first
app.post("/login", securityProfile("login"), (_req, res) => {
  res.status(401).json({ error: "invalid" });
});
```

**Auth**: your own `betterAuth()` instance, mounted.

```ts
import type { AuthRequest } from "@bunnery/auth";
import { DEFAULT_CLIENT_IP_HEADER, mountAuth, requireSession } from "@bunnery/auth";
import type { BunResponse } from "@bunnery/common";
import { BunHttpAdapter } from "@bunnery/common";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";

const auth = betterAuth({
  baseURL: "http://localhost:3000",
  database: memoryAdapter({ user: [], session: [], account: [], verification: [] }),
  emailAndPassword: { enabled: true },
  onAPIError: { throw: true }, // else errors become empty 500s
  advanced: { ipAddress: { ipAddressHeaders: [DEFAULT_CLIENT_IP_HEADER] } },
});
const app = new BunHttpAdapter(30_000);
mountAuth(app, auth); // /api/auth/*
app.get("/me", requireSession(auth), (req: AuthRequest<typeof auth>, res: BunResponse) => {
  res.json({ email: req.user?.email });
});
```

**Typed client**: generate the route map from the app, then call it. A
declared error status is a result, not a throw.

```bash
bunx bun-client generate --module ./src/app.ts --export app --out src/api.gen.ts
```

## Fast under `--aot`

An app shipped with `bun build --compile --aot` is compiled before it runs,
and only fixed shapes compile to fast property reads. In app code: build
options as a literal naming every field, once at start-up, not
`{ ...DEFAULTS, ...options }` per call; declare every field up front and
clear with `= undefined`, not `delete`; update known fields one by one, not
with `Object.assign`; copy with a function naming the fields, not
`structuredClone` or `...rest`; copy request data into your own type only
where it joins your own objects; use `await`, not `.then()` chains. Each is
at least as fast under the JIT. `bun check --aot --explain ./index.ts` lists
the slow lines, worst first. Item 12 of the pitfalls in
[references/common.md](references/common.md) has more, and the guide with
measured figures is https://bunnery.kingsleyweb.net/common/fast-under-aot.md.

## Pitfalls that cost the most

Silent first. Each reference has the full list.

1. **Typing lost.** Any middleware between `validate()` and the handler
   leaves `req.query` and `req.body` untyped. (common)
2. **Cache bypassed silently.** A backend that is down turns into misses, plus
   2 s timeouts, with nothing logged. Set `timeout` and listen to `error`.
   (cache)
3. **Security fails open.** A throwing `identify` or an engine error lets
   requests through. Loopback and private clients are never address-limited.
   Behind a proxy without `trustProxy`, everyone is the proxy. A login route
   whose `identify` returns no `username` has no account defences. (security)
4. **No job retries by default.** `attempts` is 1 total try. A permanent
   failure is `dead`, not `failed`. Two `{ type: "memory" }` drivers are two
   stores. (jobs)
5. **Decorators from the working directory.** Started from the wrong folder,
   Nest DTOs skip validation and injected services are `undefined`. (nest)
6. **`listen()` binds 127.0.0.1**, there is no body limit by default, and the
   adapter's first argument is a timeout, not a port. (common)
7. **Imports from the wrong entry.** `docsRouter` and `generateOpenApi` come
   from `@bunnery/common/lib/docs`; `ChannelSocket` from
   `@bunnery/common/lib/channel`; the Nest modules from `@bunnery/nest/jobs`,
   `/cache`, `/security` and `/auth`. The reference files list every named
   entry's exports, so check there before importing. A deep
   `@bunnery/common/lib/<file>` import such as `ChannelSocket`'s is the
   exception, and is not listed.
