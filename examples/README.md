# Examples

Runnable, commented examples for the packages in this repo. One folder per
package; each example is a single script you run with `bun`, reading from top
to bottom as usage rather than as a test.

| Package | Folder | Status |
|---|---|---|
| [`@bunnery/jobs`](../packages/jobs) | [`jobs/`](./jobs) | 78 examples: queues, workers (with search, paging and a worker/throughput dashboard), the job registry (with saved drafts and registry polling), scheduling, flow control, failures, the runner, every driver, integrations, the management API (mounting, live events, its documents and a client typed by its contract) — plus 22 option tours that assert every option works as documented |
| [`@bunnery/common`](../packages/common) | [`common/`](./common) | 94 examples: routing, the HTTP adapter, requests and responses (request bodies in gzip, deflate, br and zstd, stacked or dictionary-compressed), validation, CORS, static files (precompressed or compressed on the fly), response compression (gzip, deflate, br, zstd and `dcb`/`dcz` dictionaries), multipart uploads, WebSockets, logging, utilities, the generated API documents and a typed client (HTTP, generator, query layer, live invalidation, WebSocket channels, SSE, WebRTC, GraphQL) — plus 12 option tours |
| [`@bunnery/nest`](../packages/nest) | [`nest/`](./nest) | 76 examples: NestJS on Bun with the HTTP adapter, file upload interceptors, the WebSocket adapter, the @bunnery/jobs management API module and the jobs UI mounted beside it, validation, OpenAPI and AsyncAPI documents, the cache module and the typed client (controllers' generated client, `DevTypesModule`, a gateway's typed channel, `@Invalidates`), and encrypted requests and gateways (`EncryptionModule` and `@Encrypted()`), languages (`I18nModule`, `@Locale()`, `@Text()`), client certificates (`ClientCertificateGuard`, `mtls()` on the listener), and a guard checking signed webhooks with @bunnery/signatures — plus 4 option tours |
| [`@bunnery/ui`](../packages/ui) | [`ui/`](./ui) (`jobs/`, `security/`, `auth/`, `idle/`, `docs/`) | 15 examples of `@bunnery/ui/jobs`: the management UI beside the management API — quick start, the shell, bundle and security headers checked without a socket, a cross-origin API, the queue, runner, Events and API docs screens' deep links and the permissions they are drawn from, a live seeded demo of queues, workers and runners to click through, a browser pausing a queue, retrying a job and pausing a runner, a browser reading the API docs and trying their operations, a browser watching the live badge and the Events console, a browser failing a job, disabling a repeat series and reading its progress, a browser checking the keyboard shortcuts, skip link, headings, announcements and error boundary, and a browser driving the Overview's range, the Workers screens, the runner and job tools (settings, run logs, the clear actions) and a queue's Job defaults panel, the frame, brand and sections, `<JobsConsole>` in a host React app and the UI's language and direction — plus an option tour of the options every UI shares; `security/`, `auth/` and `idle/` hold the security UI (with `<SecurityConsole>`), the sign-in pages and the idle timeout over your own app (`mountIdleTimeout()` and `<IdleTimeout>`) and the docs viewer mounted with `fetch` and `encryptor`; each asserts what it shows |
| [`@bunnery/security`](../packages/security) | [`security/`](./security) | 50 examples: the request-defence engine on `Bun.serve`, @bunnery/common and NestJS — client identity behind a proxy, lists and bans, limits and counted rules, the presets, request rules and the probe set, honeypots and canaries, sign-in protection and identifier checks, challenges (proof of work, Turnstile, hCaptcha), IP intelligence, verified crawlers, API keys, a shared store on SQLite and Redis, policies from a file and a store with last-known-good, dry run and `explain()`, and testing a policy with simulated attacks; each asserts what it shows |
| [`@bunnery/auth`](../packages/auth) | [`auth/`](./auth) | 22 examples: better-auth on `Bun.serve` (`withAuth`), on @bunnery/common (`mountAuth` behind CORS and a trusted proxy, `requireSession` by role, `getAuthSession`) and on Nest (@bunnery/nest's `AuthModule`, `AuthGuard` and decorators), @bunnery/jobs' management API and the jobs UI authorized by role and organisation (`./authorize`), a typed client generated from the instance (`./client`), @bunnery/security's control plane gated by its sessions with step-up, its sign-ins under @bunnery/security's login defences, its limiter on @bunnery/cache (`./security`), its database on @bunnery/sql on each engine whose URL is set, and `bunPassword` moving a legacy scrypt user to argon2id; each asserts what it shows |
| [`@bunnery/cache`](../packages/cache) | [`cache/`](./cache) | 50 examples: the cache core (TTLs, tags, sealed fields), loading and stampedes, typed caches, every driver (memory, file, SQLite, the SQL engines with a Postgres schema, Redis, MongoDB, S3, Azure, Cloudflare), HTTP caching, request coalescing, cookies as identity and idempotency keys, L1 and L2 tiers with a bus, the Keyv adapter, redundant drivers, throttling and live invalidation; each asserts what it shows, and a driver whose URL is not set skips visibly |
| [`@bunnery/encryption`](../packages/encryption) | [`encryption/`](./encryption) | 22 examples: encrypting one value and validating it, making keys and changing them, whole requests and their replies (streams, errors, a proxy that changes the path, moving an app over), refusing a request that was sent before, files up and down, the typed client, and WebSocket channels with publishing and a reconnect; a recording proxy between the client and the server shows that nothing of the message is readable there, beside the same call without encryption |
| [`@bunnery/i18n`](../packages/i18n) | [`i18n/`](./i18n) | 15 examples: messages and their translations held to the English, the formatters, the locale helpers, quoting and the pseudo-locales, a server answering in each request's language (the middleware, a plain `Bun.serve`, error answers by code, a page's translations and who may read them), translations loaded from a service with ETags, stale copies and timeouts, machine translation behind its checks, limits, circuit and a @bunnery/cache store, DeepL and a language model against local stand-ins, React rendered to HTML and in a browser, and the `bunnery-i18n` command; each asserts what it shows |
| [`@bunnery/signatures`](../packages/signatures) | [`signatures/`](./signatures) | 8 examples: signed requests with Ed25519 and a shared secret, every reason a server refuses one, signatures picked by tag, the signature base compared when one does not verify, webhooks on a router behind a proxy with replay stores in the process and on @bunnery/cache, DPoP proofs, client assertions with a key rotation, the @bunnery/client middleware on a retried call, `Signature-Input`, `Content-Digest` and JWK thumbprints against the RFCs' examples, and the signing side in a browser bundle; each asserts what it shows |
| [`@bunnery/sql`](../packages/sql) | [`sql/`](./sql) | 7 examples: dialects and their statements, tables described as data and the schema sync (a dry-run plan, retired and hand-made indexes, blocking type changes, quoted names), tables in a Postgres schema, keyset cursors, connections and lock retries, collation drift on MySQL and MariaDB, and the MongoDB index sync; each runs on SQLite and on every server whose URL is set, and asserts what it shows |

## Conventions

Every package's examples follow the same shape, so moving between them is
cheap:

- **Import by package name** (`@bunnery/jobs`), never a path into
  `lib/`. The name resolves to the workspace package through the root
  `node_modules`, so an example only uses what a consumer can.
- **Numbered folders** go from first contact to production concerns; within a
  folder, files are independent.
- **Each file starts with a comment** saying what it shows, how to run it, and
  the one or two things worth knowing that the code alone does not say.
- **Examples finish on their own** and exit `0`, waiting on what they
  demonstrate rather than on guessed sleeps. Anything that needs a server
  skips itself when that server's URL is unset.
- **Each folder is its own project**, with a `tsconfig.json` checked by
  `bun scripts/typecheck.ts`, linted by `bun lint` with the packages' rules
  (the root `bunfig.toml`, `no-console` off) and formatted by `bun fmt`.

```bash
bun scripts/typecheck.ts              # from the repo root: includes the examples
cd examples/jobs && bun run lint && bun run format:check # lint and format check
cd examples/jobs && bun run-all.ts
```
