# @bunnery/create

> **Being built.** This package is new in 4.4.0, and its parts land one by
> one. This README describes what has landed.

`bun create bunnery` makes a new Bun app with the bunnery packages wired in:
a tested hello-world API on @bunnery/common, defended by @bunnery/security
from its first request, with a typed client generated from the app itself.
Background jobs, a cache, SQL, sign-in, admin dashboards and end-to-end
encryption come in by choice, and the app can be a NestJS one instead.

## Contents

- [Requirements](#requirements)
- [Making an app](#making-an-app)
- [What a new app has](#what-a-new-app-has)
- [What it can add](#what-it-can-add)
- [Dependencies](#dependencies)
- [What it exports](#what-it-exports)

## Requirements

The command runs on Bun 1.4.2 or later. The app it makes needs Bun 1.5.0 or
later, for the `bun lint` and `bun fmt` its scripts run (`bun upgrade`).

## Making an app

```sh
bun create bunnery my-app
bun create bunnery my-app --with jobs,cache --yes
bun create bunnery my-api --base nest --auth --json
```

`bun create bunnery` runs the package `create-bunnery`, which runs this
package's command with the same arguments; `bun create @bunnery` runs this
package itself, and makes the same app. The guide
[Start a new app](https://bunnery.kingsleyweb.net/start/new-app/) follows
one from the first command to its first request.

At a terminal it asks what the options did not answer: the directory, the
base, the packages, and whether to write `AGENTS.md`, start a git
repository and install the dependencies. It asks nothing in CI, in a coding
agent's terminal, when either side is not a terminal, or with `--yes`,
`--no-interactive` or `--json`: it takes the defaults, says which, and
prints the one command that makes the same app without questions.

| Option | What it does |
| --- | --- |
| `--base <name>` | the app's base: `common` (the default) or `nest` |
| `--with <list>` | add packages, comma-separated, or `all`; `--jobs`, `--cache`, `--sql`, `--auth`, `--ui` and `--encryption` add one each |
| `--without <list>` | leave out a part every app has: `security` |
| `--env` | also write a `.env`, with the defaults filled in and the secrets left empty |
| `--agent-rules`, `--no-agent-rules` | write `AGENTS.md`, instructions for coding agents (the default), or leave it out |
| `--no-install` | do not run `bun install` |
| `--no-git` | do not start a git repository |
| `--force` | write into a directory that has files; the app's files replace theirs, the others stay |
| `--yes` | take the defaults for anything not given, and never ask |
| `--no-interactive` | never ask, and fail when the directory is not given |
| `--dry-run` | say what it would write, and write nothing |
| `--json` | print the result, or the refusal, as one JSON document |
| `--help`, `--version` | |

Options are long only: Bun itself refuses a short one such as `-y` before
the command runs. Colour follows the terminal, and honours `NO_COLOR`,
`FORCE_COLOR` and `TERM=dumb`.

After writing the files it runs `bun install`, then `bun run gen:client`
to generate the typed client's map from the installed app, then
`git init` (not inside a repository that already exists, and without a
commit). Each runs only when asked for and only when the program is found,
with no shell. Then it prints the next steps.

It checks everything before it writes anything. The exit code is 0 when the
app is made, 1 when something failed (a directory with files in it, a
failed install: the message says what to do), 2 for a wrong option or a
set it refuses, such as `--ui --without security` without `jobs`, and 130
when a question is cancelled.

## What a new app has

- `src/app.ts`: `createApp()`, which builds the server, installs
  @bunnery/security ahead of every route, and declares the routes with their
  schemas; `src/server.ts` starts it.
- `src/env.ts`: every setting, checked when the app starts. A missing or
  invalid one stops it with a message naming the key; `.env.example`
  documents each.
- `src/security.ts`: the request defence, with a sign-in route under a
  limit of five tries a minute per address.
- `src/client/`: a typed client for the app's own routes, its map generated
  from them by `bun run gen:client` and checked by `bun run check:client`.
- `src/lifecycle.ts`: what the app closes when it stops. A part that opens
  something (a worker, a connection) registers it with `onClose(app, fn)`,
  and `src/server.ts` stops the server, then runs those, on Ctrl-C or
  SIGTERM.
- `test/`: tests that run the app without a socket (`app.fetch()`), the
  typed client included. `test/setup.ts` runs before them (`bunfig.toml`'s
  `[test] preload`) and gives them settings of their own, such as an
  in-memory database and a secret made for the run, so `bun test` needs no
  `.env`. `bun run gen:client` reads the routes with the same settings.
- `README.md`, `AGENTS.md` (instructions for coding agents; leave it out
  with `--no-agent-rules`), `bunfig.toml` with the same lint rules as the
  bunnery packages and two more, no `any` and no type assertions (`x as T`;
  `as const` still passes), `tsconfig.json`, `.gitignore`, and
  `.gitattributes`, which checks the app out with LF line endings on every
  system (Git for Windows converts to CRLF by default, and `format:check`
  and `check:client` refuse CRLF). The app's
  code and tests read JSON and database rows through a zod schema, and type
  their helpers with type parameters, rather than assert a type or write
  `unknown`.

### On the nest base

`--base nest` makes the same app as a NestJS one, on @bunnery/nest: the same
settings, routes, typed client and tests, one role per file.

- `src/main.ts` starts it, with Nest's shutdown hooks on: a SIGTERM stops the
  server, then runs each module's `onApplicationShutdown` (the jobs'
  workers, the cache, the database close there), and Nest then ends the
  process with that same signal (exit status 143).
- `src/app.ts`: `createApp()` builds the app on @bunnery/nest's
  `BunHttpAdapter` and initialises it without listening. It returns `nest`
  (the Nest application), `fetch()` (a request through the whole app with
  no port bound, which the tests use), `router` (what `bun run gen:client`
  documents) and `close()`.
- `src/app.module.ts`: `AppModule`, the modules the app is made of (security,
  then each package), then its own controllers; `src/app.controller.ts` is
  `GET /health`.
- `src/hello/`: `GET /hello/:name` as `hello.controller.ts`,
  `hello.service.ts` and `hello.dto.ts`. Every route checks its request and
  declares its answers with @bunnery/nest's `@Validate()`, and a request it
  refuses gets the same `400` as on the common base.
- `src/security/`: `AppSecurityModule`, @bunnery/nest's `SecurityModule`
  with the same policy, and the `POST /login` stub it limits (with
  `--with auth`, better-auth's sign-in instead).
- `tsconfig.json` has the two decorator settings NestJS needs. Bun reads
  them from the `tsconfig.json` of the folder it runs in, so run the app's
  commands from its own folder.

- Each package is a module folder of its own, with the same settings and
  routes as on the common base, imported by `AppModule`:
  - `--with jobs`: `src/jobs/`, `JobsModule` on @bunnery/nest's
    `BunJobsModule`. `WelcomeQueue` (`jobs.interface.ts`) is the `jobs`
    queue's type and its injection token; `JobsService` is its worker, whose
    `@Process("sendWelcome")` method runs the job, and the routes add and
    read jobs through it. The worker starts with the app and drains when it
    closes.
  - `--with cache`: `src/cache/`, `AppCacheModule` on `BunCacheModule`; the
    cache is injected with `@InjectCache()`.
  - `--with sql`: `src/db/`, `DatabaseModule`. `DatabaseService` is the
    database, opened (its tables brought in step) while the app starts and
    closed in its `onApplicationShutdown`; any module can inject it.
  - `--with auth`: `src/auth/`, `AppAuthModule` on @bunnery/nest's
    `AuthModule`, over the database the sql module opens. better-auth's
    options are `createAuth()` in `auth.service.ts`, and `src/passwords.ts`
    is the common app's. `GET /me` takes `@UseGuards(AuthGuard)` and reads
    the user with `@CurrentUser()`. `AuthModule` is given
    `refusals: "problem"`, so a request without a session gets the common
    app's `401`: the same Problem Details body (`code: "UNAUTHORIZED"`), as
    `application/problem+json`. With security, `SignInProfilesService`
    (`src/security/security.service.ts`) puts better-auth's sign-in routes
    under the `login` limit, as on the common base.
  - `--with encryption`: `src/encryption/`, `AppEncryptionModule` on
    @bunnery/nest's `EncryptionModule` with the keys
    `ENCRYPTION_PRIVATE_KEYS` holds. `POST /secure/echo` takes
    `@Encrypted()` above its `@Validate()`, and `src/client/encrypted.ts` is
    the common app's encrypting client.
  - `--with ui`: `src/admin/`, `AdminModule` (global): the sign-in pages at
    `/auth`, which `AdminService` puts on the app's router as it starts, and
    `operatorOf()`, the `SECURITY_OWNERS` check every console API makes.
    With security, `src/security-console/`, `SecurityConsoleModule`: the
    security console and its control plane, put on the router by
    `SecurityConsoleService` and closed in its `onApplicationShutdown`. With
    jobs, `src/jobs-console/`, `JobsConsoleModule`: @bunnery/nest's
    `BunJobsApiModule` serves the jobs API at `/admin/jobs-api` over the
    app's jobs context, and `JobsConsoleService` puts the console's page on
    the router; `src/jobs/jobs.module.ts` then publishes the jobs' events,
    which the console shows live. The consoles are mounted on the app's
    router, below Nest's pipeline: Nest's guards, pipes and filters do not
    run for them. `src/documents.ts` is what `bun run gen:client` reads, as
    on the common base.

The typed client a Nest app generates is the common app's, byte for byte,
for the same packages.

Its `package.json` names the bunnery packages at the release the command
comes from (`^4.4.0` from 4.4.0), and needs Bun 1.5.0 or later. The command
never writes a secret: `.env.example` leaves every value empty, and `--env`
writes a `.env` beside it with the defaults filled in and the secrets left
for you.

## What it can add

| Module | Package | What it gives the app |
| --- | --- | --- |
| `jobs` | @bunnery/jobs | background jobs, schedules and queues |
| `cache` | @bunnery/cache | a cache for values and whole responses |
| `sql` | @bunnery/sql | a SQL database with its schema kept in step |
| `auth` | @bunnery/auth | sign-up, sign-in and sessions with better-auth (brings `sql`) |
| `ui` | @bunnery/ui | admin dashboards: the security console, and the jobs console with `jobs` (brings `auth`) |
| `encryption` | @bunnery/encryption | requests and replies encrypted end to end with public keys |

Every app has @bunnery/security unless it is left out. The base is a
@bunnery/common server by default, or a NestJS app on @bunnery/nest.

### What each package adds

Each is installed in `createApp()` after security and before the app's own
routes, adds its test, and documents its settings in a section of its own in
`.env.example`. A setting that names a server is one URL, whose scheme picks
the driver.

- **`jobs`**: `src/jobs.ts`, a `BunJobs` context with the `sendWelcome` job
  defined and a worker running it, `POST /welcome` (adds a job, `202` with
  its id) and `GET /welcome/:id` (its state and result). `JOBS_URL` says
  where the jobs are kept: unset, in memory (lost on a restart, seen by one
  process); a `redis://` or `rediss://` URL, Redis; any other URL or a
  SQLite file's path, a SQL database. A URL nothing answers at stops the
  start.
- **`cache`**: `src/cache.ts`, a cache from `createCache()` and
  `GET /squares/:n`, which works its answer out once and then answers from
  the cache for a minute (`getOrSet`). `CACHE_URL`: unset, in memory (one
  per process, emptied on a restart); a `redis://` or `rediss://` URL,
  Redis, shared by every process.
- **`sql`**: `src/db.ts`, the database `DATABASE_URL` names (default
  `./data/app.sqlite`, its folder made when missing; or a `postgres://`,
  `mysql://` or `mariadb://` URL), its tables as data (`schema()`), created
  and brought in step at every start, and `GET /notes` and `POST /notes`.
  The tests run on an in-memory database.
- **`auth`** (brings `sql`): `src/auth.ts`, better-auth with e-mail and
  password, its passwords hashed with `Bun.password` and its users,
  sessions and accounts kept in the app's database (their tables synced at
  start), answering under `/api/auth` (`/api/auth/sign-up/email`,
  `/api/auth/sign-in/email`, …), and `GET /me`, which answers who is signed
  in, or `401` without a session. `BETTER_AUTH_SECRET` is required: the app
  refuses to start without it, or with the example's placeholder; make one
  with `openssl rand -base64 48`. `BETTER_AUTH_URL` is where the app is
  reached (default `http://127.0.0.1:3000`). With @bunnery/security, the
  sign-in limit and the login defences count better-auth's sign-ins in place
  of the `POST /login` stub, and better-auth's own limiter is off, so an
  attempt is counted once. The tests get a secret made for the run, and
  hash passwords at the lowest cost (`src/passwords.ts`), so their sign-ins
  take milliseconds; the app itself hashes at `Bun.password`'s.
- **`ui`** (brings `auth`, and so `sql`): the sign-in pages at `/auth`
  (`src/admin.ts`: sign up, sign in, forgot password), the security console
  at `/admin/security` over @bunnery/security's control plane at
  `/admin/security-api` (`src/securityConsole.ts`), and with `jobs` the jobs
  console at `/admin/jobs` over @bunnery/jobs' management API at
  `/admin/jobs-api` (`src/jobsConsole.ts`). The signed-in better-auth user
  is the operator, and `SECURITY_OWNERS` names who may use the consoles:
  sign up at `/auth/sign-up`, read your id from `GET /me`, put it in
  `SECURITY_OWNERS` and restart. Unset, every console call is answered
  `403`; a browser that is not signed in is sent to the sign-in page. A
  change the security console guards asks for a session signed in within
  10 minutes, through its own sign-in-again page. The control plane is kept
  in memory with keys made at each start, so what is set up in it is gone
  on a restart: for one that lasts, give it `sqliteStore()` from
  `@bunnery/security/store` and two Ed25519 keys from the environment
  (`openssl genpkey -algorithm ed25519`). The typed client is generated
  from `src/documents.ts`, which leaves the admin routes out. Without
  security, only the jobs console is made, and `--ui --without security`
  without `jobs` is refused.
- **`encryption`**: `src/encryption.ts`, `GET /encryption-keys` (the
  public key a client encrypts with) and `POST /secure/echo`, which takes
  encrypted requests only and answers encrypted: a plain request is a
  `415`, a copy of one already received a `409`. `src/client/encrypted.ts`
  is the typed client that encrypts the routes the generated map marks.
  `ENCRYPTION_PRIVATE_KEYS` is required: make a pair with
  `bunx @bunnery/encryption keygen`, which prints the private keys for
  `.env` and the public key for a frontend. The tests get a key pair made
  for the run.

## Dependencies

One: [`@clack/prompts`](https://www.npmjs.com/package/@clack/prompts), which
draws the questions the command asks at a terminal, chosen over prompts of
our own for its keyboard handling and its look. It is pinned to one
exact version, so a release of it never changes what a published version of
this package does, and it is loaded only when the command asks something:
a run with every answer given loads none of it.

## What it exports

The root entry makes an app without the command, for a script or a test,
and describes what an app can be made of:

- `scaffold(options)` makes the app in `options.directory` and resolves a
  `ScaffoldResult`: the package name, the base, modules and core, the files,
  the dependencies, and the next steps. It writes files only: installing,
  generating the typed client's map and `git init` are the command's. With
  `dryRun: true` it writes nothing and says what it would write. It refuses
  a directory that has files in it unless `force` is set, a path that
  climbs out with `..`, an unknown name, and the `ui` module without
  security and without `jobs`, throwing a `ScaffoldError` whose `code` says
  which (`"bad-directory"`, `"not-empty"`, `"unknown-name"`,
  `"refused-set"`, `"not-available"`) before anything is written.

  ```ts
  import { scaffold } from "@bunnery/create";

  const app = await scaffold({ directory: "my-app", modules: ["jobs"] });
  console.log(app.files, app.nextSteps);
  ```

- `BASES`, `MODULES`, `CORE`: each base, module and part of the core, with a
  one-line summary; a module also lists the modules it brings in.
- `BASE_NAMES`, `MODULE_NAMES`, `CORE_NAMES`, and the guards `isBaseName`,
  `isModuleName`, `isCoreName`.
- The types `BaseName`, `ModuleName`, `CoreName`, `BaseInfo`, `ModuleInfo`,
  `CoreInfo`, `ScaffoldOptions`, `ScaffoldResult`, `ScaffoldFile`,
  `ScaffoldErrorCode` and `ImpliedModule`.
