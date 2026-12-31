# bunnery

Bun-first libraries for building servers: an Express-like HTTP layer for
`Bun.serve`, a NestJS adapter built on it, and background jobs and queues.

The documentation, written for newcomers, with a quick start for every
package: [bunnery.kingsleyweb.net](https://bunnery.kingsleyweb.net/).

## Table of contents

- [What this repository is](#what-this-repository-is)
- [Packages](#packages)
- [Examples](#examples)
- [Requirements](#requirements)
- [Installation](#installation)
- [Development](#development)
  - [Typecheck, lint and test](#typecheck-lint-and-test)
  - [Database servers](#database-servers)
  - [Benchmarks](#benchmarks)
- [Repository layout](#repository-layout)
- [Contributing](#contributing)
- [License](#license)

## What this repository is

A monorepo of fourteen published packages, managed with Bun workspaces, lerna and
nx, released together at one version (lerna's fixed mode). Each package ships
its TypeScript source, which Bun runs as it is (`main` is `lib/index.ts`),
and declarations built into `dts/` when it is packed. Each has its own tests
(`bun:test`), `bun check` typecheck, and `bun lint` and `bun fmt` from the
root `bunfig.toml`. The packages
prefer Bun and native APIs over third-party dependencies.

## Packages

| Package | npm | Description |
|---|---|---|
| [@bunnery/common](packages/common/README.md) | `@bunnery/common` | An Express-like HTTP layer for `Bun.serve`: `BunRouter` with Express 5 semantics, `BunRequest`, `BunResponse`, `BunHttpAdapter`, validation with any Standard Schema, CORS, static files, compression, multipart uploads, WebSockets and structured logging. |
| [@bunnery/contract](packages/contract/README.md) | `@bunnery/contract` | @bunnery/common's transport-agnostic contract core on its own: transports, contracts over any Standard Schema, guards, contract descriptions and channel contracts, and `ConfigError`, with no dependency and safe in a browser. @bunnery/common re-exports it as `@bunnery/common/contract`, and re-exports the same `ConfigError` class. |
| [@bunnery/nest](packages/nest/README.md) | `@bunnery/nest` | Run NestJS 11 or 12 on Bun: `BunHttpAdapter` in place of `@nestjs/platform-express`, multer-style file upload interceptors, and `BunWebSocketAdapter` for gateways over Bun's native WebSockets. Its subpaths bring @bunnery/jobs, @bunnery/cache, @bunnery/security, @bunnery/auth and @bunnery/encryption to Nest. |
| [@bunnery/jobs](packages/jobs/README.md) | `@bunnery/jobs` | Background work for Bun: `BunRunner` runs a JS/TS file on a schedule or on demand (child process, `Worker` or in-process), and `BunQueue` / `BunQueueWorker` process jobs across processes and services over memory, file, Redis, SQL and MongoDB drivers. |
| [@bunnery/client](packages/client/README.md) | `@bunnery/client` | A typed HTTP client for these servers, with no dependency and safe in a browser: one call per verb keyed by the server's own path literal, named operations, results discriminated by status, retries with `Retry-After`, timeouts, middleware and single-flight auth refresh; `./query` puts the routes on TanStack's query-core (an optional peer) with cache tags, `ETag` revalidation and optimistic updates. |
| [@bunnery/cache](packages/cache/README.md) | `@bunnery/cache` | Caching over pluggable drivers: one typed API (TTLs, tags, single-flight, stale-while-revalidate, counters, an L1 memory tier kept coherent by a bus) over memory, file, SQLite, Postgres, MySQL, MariaDB, Redis, MongoDB, S3, Azure Blob Storage and Cloudflare drivers, an HTTP response cache for @bunnery/common and a Keyv store. |
| [@bunnery/security](packages/security/README.md) | `@bunnery/security` | A request-defence engine for Bun services, decided locally per request from a policy compiled once: client identity on @bunnery/common's trusted-proxy foundation (IPv6 keyed by /64, service identities, trust misconfiguration detection), allow and deny lists over a CIDR trie, rate limits, counted rules, bans with an offence score, request rules, honeypots and canary credentials, sign-in protection, challenges, IP intelligence, verified crawlers, API keys, shared state across processes, dry run and `explain()`; integrations for a plain `Bun.serve` (`./serve`), @bunnery/common (`./http`) and NestJS (@bunnery/nest's `./security`); a security store (a policy file, SQLite or Postgres, secrets sealed at rest); a control plane (`./control`: services and groups, signed policy bundles, approvals, an audit log, analytics and alerts) with agents that keep a fleet current (`./agent`); and attack simulators for testing a policy (`./testing`). Its management UI is @bunnery/ui's `/security`. |
| [@bunnery/sql](packages/sql/README.md) | `@bunnery/sql` | The SQL layer the other packages share: one dialect per engine (Postgres, MySQL, MariaDB, SQLite), table and index definitions rendered to DDL, a schema sync that adds what is missing and changes only what cannot stall a running service unless asked, connection helpers, opaque keyset page cursors and a MongoDB index sync, one subpath per area. |
| [@bunnery/auth](packages/auth/README.md) | `@bunnery/auth` | [better-auth](https://www.better-auth.com) on bunnery, with the app's own `betterAuth()` instance as a peer: `mountAuth` hands each request to it on @bunnery/common with the body as received and the client's address @bunnery/common resolved, `withAuth` does the same on a plain `Bun.serve`, the session typed from the instance goes on the request, `requireSession` answers `401`/`403` as problem+json, and warnings name the settings that hide errors or trust a forgeable address; `./sql` is better-auth's database on @bunnery/sql, `./password` its hashing on `Bun.password`, `./authorize` decides the jobs API, the UIs and the security control plane by role and organisation, `./client` is a typed, browser-safe client for the app's better-auth routes on @bunnery/client, and `./security` gives @bunnery/security's control plane its operator, its step-up (by the session's age and, with the `sessionFactors()` plugin, the factors that made it) and the step-up page's routes. @bunnery/nest's `./auth` brings it to Nest. |
| [@bunnery/encryption](packages/encryption/README.md) | `@bunnery/encryption` | **Preview.** Public-key encryption between a frontend and its API, with no dependency: the browser encrypts a value with a public key on WebCrypto, and only the server holding the private key reads it (HPKE, RFC 9180, with ML-KEM-768 beside X25519 where the browser has it). `./server` decrypts with a key ring made for rotation, and `encrypted()` is a schema that decrypts and then validates; `encryptedFetch` and `./http`'s `encryptedRoute` do the same for whole requests and their replies, and `./client`'s `encryptRoutes` for chosen routes of a @bunnery/client; a WebSocket channel declared `encrypted: true` encrypts its messages, both ways; `bunnery-encryption keygen` makes a pair. |
| [@bunnery/i18n](packages/i18n/README.md) | `@bunnery/i18n` | **Being built for 4.4.0.** Messages in many languages, for a Bun server and a browser alike, with no dependency: `Accept-Language` negotiation, canonical language tags and the writing direction, safe in a browser. |
| [@bunnery/signatures](packages/signatures/README.md) | `@bunnery/signatures` | **Being built for 4.4.0.** Signed HTTP requests, with no dependency: the RFC 9421 signature base, the `Signature-Input` field, RFC 9530 `Content-Digest` and RFC 7638 JWK thumbprints, safe in a browser. |
| [@bunnery/ui](packages/ui/README.md) | `@bunnery/ui` | Every browser UI of the repo in one package, one subpath each: `@bunnery/ui/jobs` is the React management UI for @bunnery/jobs' management API, served by a `jobsUi()` router that mounts beside `createJobsApi` (@bunnery/jobs is an optional peer only that subpath needs); `@bunnery/ui/security` is the management UI of @bunnery/security's control plane, served by a `securityUi()` router beside `createSecurityApi` (@bunnery/security an optional peer only it needs); `@bunnery/ui/docs` is a self-hosted viewer for one OpenAPI 3.1 or AsyncAPI 3.0 document, served by a `docsUi()` handler under a strict self-only CSP. |
| [@bunnery/create](packages/create/README.md) | `@bunnery/create` | **Being built for 4.4.0.** `bun create bunnery`: makes a new Bun app with the bunnery packages wired in, a tested API on @bunnery/common (or NestJS) defended by @bunnery/security, with a typed client generated from its routes, and jobs, a cache, SQL, sign-in, dashboards or encryption by choice. `scaffold()` does the same from a script. |

@bunnery/nest, @bunnery/jobs, @bunnery/cache, @bunnery/security, @bunnery/sql, @bunnery/auth and @bunnery/ui
depend on @bunnery/common, which depends on @bunnery/contract; @bunnery/jobs, @bunnery/cache and
@bunnery/security also depend on @bunnery/sql; @bunnery/client depends on @bunnery/contract
alone, @bunnery/encryption, @bunnery/i18n and @bunnery/signatures on nothing, and
@bunnery/create on `@clack/prompts` alone (the apps it makes depend on the others).

## Examples

Runnable, commented examples live in [`examples/`](examples/README.md), one
project per package. Each example is a single script you run with `bun`.

| Project | Covers |
|---|---|
| [`examples/common`](examples/common/README.md) | Routing, the HTTP adapter, requests and responses, validation, CORS, static files, compression, multipart uploads, WebSockets, logging and utilities, plus option tours |
| [`examples/nest`](examples/nest/README.md) | NestJS on Bun: the HTTP adapter, file upload interceptors and the WebSocket adapter, plus option tours |
| [`examples/jobs`](examples/jobs/README.md) | Queues, workers, the job registry, scheduling, flow control, failures, the runner, every driver and integrations, plus option tours |
| [`examples/ui`](examples/ui/README.md) | @bunnery/ui, a folder per UI; `jobs/`: the management UI beside the management API: mounting, the shell and bundle with their security headers, a cross-origin API, plus an option tour; `security/`: the security UI's permissions table checked against its API |

```bash
bun install                 # at the repo root
cd examples/nest
bun run-all.ts              # every example in the project; prints ok / skip / FAIL
```

[`examples/README.md`](examples/README.md) describes the conventions every
example follows.

## Requirements

- **Bun ≥ 1.4.2** to use the packages. Every package declares it in
  `engines.bun`. @bunnery/jobs' Redis and SQL drivers use APIs that 1.4.2 is the
  first `bun-types` release to declare.
- **`@types/bun` ≥ 1.4.2**, an optional peer of every package.
- **Bun ≥ 1.4.3** to develop the repository, the first stable release with
  `bun check`, which runs every type check here. The root `package.json`
  declares it in `engines.bun` and pins `bun@1.4.3` as its package manager.
- **NestJS 11.1.20 or later, or NestJS 12** (`@nestjs/common`, `@nestjs/core`,
  `rxjs`; `@nestjs/websockets` for gateways) for @bunnery/nest.

## Installation

Use [Bun](https://bun.sh/) to install the packages you need:

```bash
bun add @bunnery/common
bun add @bunnery/nest @nestjs/common @nestjs/core rxjs reflect-metadata
bun add @bunnery/jobs
```

**4.2.0** is on npm's `latest` tag, so the commands above install it. All
packages share one version. Coming from 3.x, read the 4.0.0 entry of
[`CHANGELOG.md`](CHANGELOG.md) first: 4.0.0 is 3.5.1 published under new
names, and its entry maps the old names to the new and has the one command
that moves your imports. Upgrade every package and every process at once.
Coming from 2.2.0, read its 3.0.0 entry first: 3.0.0 is a major release, and
its entry starts with the change that can silently stop an authentication
middleware from guarding a path.

[`docs/releasing.md`](docs/releasing.md) is how a release is cut: the
version bump and its `CHANGELOG.md` entry in a PR, then `npm login`,
`bun scripts/publish.ts --dry-run` and `bun scripts/publish.ts` (one
one-time code for every package; it tags the commit and creates the GitHub
release at the end).

## Development

```bash
git clone https://github.com/bunnery/bunnery.git
cd bunnery
bun install
```

### Typecheck, lint and test

```bash
bun scripts/typecheck.ts          # every project in the repo; must be clean
bun scripts/typecheck.ts --list   # just name them
```

`scripts/typecheck.ts` checks every `tsconfig.json` in the repository with
`bun check` (`bun run check` at the root runs it too): the packages, their
nested bench and playground projects, `benchmarks/` and the example projects.
They all extend `tsconfig.base.json`, so a file is checked the same way
wherever it is checked from. Run it rather than `bun run check` in a single
package.

Then, in each affected package directory:

```bash
bun run check                     # bun check on the package's projects
bun run lint                      # bun lint over the whole package; 0 errors
bun run format:check              # bun fmt --check; clean (bun run format formats)
bun run test                      # type-checks the tests, then runs them; every test must pass
```

After changing @bunnery/common, run @bunnery/nest's and @bunnery/jobs' checks too.

@bunnery/common's typed route overloads, which @bunnery/nest carries too, are generated:

```bash
cd packages/common
bun scripts/generate-verb-overloads.ts          # rewrite both packages
bun scripts/generate-verb-overloads.ts --check  # fail if stale
```

### Database servers

@bunnery/jobs' integration suites need Redis, Postgres, MariaDB, MySQL and MongoDB.
They skip visibly when their URL is unset. `scripts/setup-databases.ts`
provides the servers. It never reinstalls an existing server, configures one
only when a connection with the expected credentials fails, and never drops or
resets anything.

```bash
bun scripts/setup-databases.ts                 # system packages
bun scripts/setup-databases.ts --docker        # containers instead
bun scripts/setup-databases.ts --dry-run       # print the plan, change nothing
bun scripts/setup-databases.ts --only=mongodb  # one server
bun scripts/setup-databases.ts --print-env     # the env vars for the suites
```

### Benchmarks

The benchmark projects are separate, unpublished packages with their own
`package.json` and `node_modules`, so third-party comparators never reach a
published package's dependency tree.

| Project | Measures |
|---|---|
| [`benchmarks/`](benchmarks/README.md) | `BunRouter` throughput against Express 5, `Bun.serve` routes, Elysia and Hono |
| [`packages/jobs/bench/`](packages/jobs/bench/README.md) | `BunQueue` against BullMQ, bee-queue, node-resque, pg-boss, graphile-worker and Agenda; `BunRunner` against Bree, Agenda and cron timers |
| [`packages/common/bench/`](packages/common/bench/README.md) | `parseXmlToObject` against fast-xml-parser, htmlparser2 and `HTMLRewriter` |

Install a project's comparators inside its own directory before running or
type-checking it:

```bash
(cd benchmarks && bun install)
(cd packages/jobs/bench && bun install)
(cd packages/common/bench && bun install)
```

The @bunnery/jobs benchmarks double as a regression guard:

```bash
cd packages/jobs/bench
bun install
bun queue.ts --compare          # fails if a figure regressed or a rival overtook
bun runner.ts --compare
bun queue.ts --save-baseline    # re-record after a deliberate change
```

## Repository layout

```text
bunnery/
├── packages/
│   ├── common/            # HTTP layer: lib/, __tests__/, bench/, playground/, scripts/
│   ├── contract/          # the contract core, no dependency: lib/, __tests__/
│   ├── nest/              # NestJS adapter: lib/, __tests__/
│   ├── jobs/              # jobs and queues: lib/, __tests__/, bench/ (its own package)
│   ├── ui/                # every browser UI, one subpath each: lib/, app/, __tests__/
│   ├── cache/             # caching over pluggable drivers: lib/, __tests__/, bench/ (its own package)
│   ├── client/            # the typed HTTP client, no dependency: lib/, __tests__/
│   ├── security/          # the request-defence engine: lib/, __tests__/
│   ├── sql/               # the shared SQL layer: lib/, __tests__/
│   ├── auth/              # better-auth on bunnery: lib/, __tests__/
│   ├── encryption/        # public-key encryption, no dependency: lib/, __tests__/
│   ├── i18n/              # messages in many languages, no dependency: lib/, __tests__/
│   ├── signatures/        # signed requests and proof of possession, no dependency: lib/, __tests__/
│   └── create/            # bun create bunnery: lib/, templates/, __tests__/
├── examples/              # one runnable project per package: common/, nest/, jobs/, ui/, …
├── site/                  # the documentation site (its own package)
├── benchmarks/            # router benchmarks (its own package)
├── scripts/
│   ├── typecheck.ts       # type-checks every project
│   └── setup-databases.ts # provisions the database servers for the tests
├── tsconfig.base.json     # compiler options every tsconfig.json extends
├── tsconfig.json
├── lerna.json
├── nx.json
└── package.json           # Bun workspaces for the fourteen packages
```

## Contributing

Pull requests are welcome. For major changes, please open an issue first
to discuss what you would like to change.

Please make sure to update tests as appropriate, and keep typecheck, lint and
tests clean.

## License

[MIT](https://choosealicense.com/licenses/mit/)
