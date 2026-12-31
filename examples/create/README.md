# `@bunnery/create` examples

Runnable examples for [`@bunnery/create`](../../packages/create), the
package behind `bun create bunnery`: `scaffold()` called from a script, with
each of its refusals, and the command run as a user runs it, with each option
and exit code.

Each file is a script. Its opening comment says what it shows and how to run
it; its output narrates what happened, and the `✓` lines are assertions (a
failed one exits non-zero, so `run-all.ts` reports it). Each option is shown
beside a negative control: the same run without it, which must differ.

```bash
cd examples/create
bun 01-scaffold/scaffold.ts        # start here
bun run-all.ts                     # every example; prints ok / skip / FAIL
bun run-all.ts 02                  # only folder 02-*
```

No install step and no setting: the examples use the workspace package
through the repo's root `node_modules`, and every app is made in a temporary
folder, removed at the end. Nothing is installed or fetched: the command runs
with `--no-install --no-git`, and the apps that `03-modules` starts take their
packages from the repo's `node_modules`, linked into the app's folder
(`shared/app.ts`). Two parts there need a server and are skipped, saying so,
without one: `EXAMPLE_REDIS_URL` (`cache.ts`) and `EXAMPLE_POSTGRES_URL`
(`sql.ts`, in a schema of the run's own, dropped after). A new app's install, typed client, tests and
start are checked by the package's scaffold matrix
(`cd packages/create && bun run matrix`), and the guide is
[Start a new app](https://bunnery.kingsleyweb.net/start/new-app/).

### 01 — Scaffold

| File | Shows |
|---|---|
| [`scaffold.ts`](./01-scaffold/scaffold.ts) | `scaffold({ dryRun: true })` listing the files and writing nothing; the default app (@bunnery/common with @bunnery/security, the bunnery packages at this release, `.gitignore` under its real name, `AGENTS.md`, a `.env.example` with no value set); `agentRules: false`, `env: true` (the same keys, defaults filled in) and `without: ["security"]`; the package name made from the directory (`renamedFrom`); `not-empty`, then `force`; `unknown-name` (beside `isModuleName()`), `refused-set`, `bad-directory` twice, each before anything is written; and every package and base either made or refused as `not-available` |

### 02 — The command

| File | Shows |
|---|---|
| [`options.ts`](./02-cli/options.ts) | `--version` and `--help`; a run with no terminal taking the defaults and printing the command that asks nothing, and `--yes` without that note; a wrong option, `-y` and an unknown package exiting 2 with nothing written; `--no-interactive` needing the directory; `--dry-run`; `--json` for a result and for a refusal; `--with <list>` and one flag each (and `--with all`) choosing the same app; a directory with files exiting 1, then `--force`; `--env`, `--no-agent-rules` and `--without security`; `--ui --without security` with no jobs refused, naming both ways out |

### 03 — Each package an app can add

Each app is made with `scaffold()`, started with `bun src/server.ts` and asked
over HTTP, as a user would, beside an app made without the package as the
negative control.

| File | Shows |
|---|---|
| [`jobs.ts`](./03-modules/jobs.ts) | `--with jobs`: `src/jobs.ts`, its test, @bunnery/jobs and `JOBS_URL`; `POST /welcome` answering `202`, the worker running the job, `GET /welcome/:id` reading it `completed` with its result, a `400` for data the job's schema refuses and a `404` for an unknown job; SIGTERM closing the workers (exit 0); unset `JOBS_URL` losing the job on a restart, a SQLite file keeping it; a `JOBS_URL` nothing answers stopping the start |
| [`cache.ts`](./03-modules/cache.ts) | `--with cache`: `src/cache.ts`, its test, @bunnery/cache and `CACHE_URL`; `GET /squares/:n` answering the second time from the cache (the same `computedAt`), a `400` for a number it refuses; unset `CACHE_URL` emptied by a restart, Redis (`EXAMPLE_REDIS_URL`) outliving it |
| [`sql.ts`](./03-modules/sql.ts) | `--with sql`: `src/db.ts`, its test, @bunnery/sql, `DATABASE_URL` with its default and the tests' in-memory database; notes posted and listed newest first, a `400` for an empty one; the default `data/app.sqlite` made with its folder and kept over a restart, `:memory:` starting empty; the same app on Postgres (`EXAMPLE_POSTGRES_URL`) |
| [`auth.ts`](./03-modules/auth.ts) | `--with auth`: `src/auth.ts`, its test, @bunnery/auth and better-auth, the sql module it brings in (`result.implied`), `BETTER_AUTH_SECRET` required with no value and `BETTER_AUTH_URL` with its default, the secret as the first next step; the start refused without the secret and with the placeholder, naming the key; a sign-up and a sign-in setting the session cookie, `GET /me` answering with it and `401` without; the sixth sign-in within a minute a `429`; the user kept over a restart; the app without auth keeping the `POST /login` stub, and `--without security` not limiting the sign-ins |
| [`ui.ts`](./03-modules/ui.ts) | `--with jobs,ui`: `src/admin.ts`, both consoles, `src/documents.ts` and their tests, @bunnery/ui, auth and sql brought in, `SECURITY_OWNERS` optional with no value, a typed client without the admin routes; a signed-out browser sent to `/auth/sign-in`, the APIs `401` signed out and `403` to a user who is not an owner, then `200` once their id is in `SECURITY_OWNERS` after a restart; `--without security` making the jobs console alone, and `--with ui --without security` refused |
| [`encryption.ts`](./03-modules/encryption.ts) | `--with encryption`: `src/encryption.ts`, the encrypting client `src/client/encrypted.ts`, their test, @bunnery/encryption, `ENCRYPTION_PRIVATE_KEYS` required with no value, the map marking `POST /secure/echo` encrypted; the start refused without the keys and with the placeholder; `GET /encryption-keys` answering the public key, an encrypted `POST /secure/echo` answered encrypted (and the text nowhere in what was sent), a plain one `415`, a copy `409`, one for another key `422`; the app without it has no such route |

### 04 — The nest base

Each app is made with `scaffold({ base: "nest" })` and started with its own
`start` script's file, `bun src/main.ts`, beside a common app with the same
packages.

| File | Shows |
|---|---|
| [`base.ts`](./04-nest/base.ts) | `--base nest`: `src/main.ts`, `src/app.module.ts`, the hello controller, service and DTOs, the security module, @bunnery/nest and NestJS, the decorator settings (none of it in a common app); the common app's settings key for key; `GET /health`, `GET /hello/:name` and its `400`, the security headers, and the sixth `POST /login` a `429`; a SIGTERM run through Nest's shutdown hooks, ending with status 143; without security, `/login` a `404` and no headers |
| [`modules.ts`](./04-nest/modules.ts) | `--base nest --with jobs,cache,sql`: a module folder per package, one role per file, imported by `AppModule` (none of it in the common app), with the common app's settings; `POST /welcome` run by the worker, `GET /squares/:n` from the cache, `GET` and `POST /notes` from the database, each `400`; SIGTERM closes the worker, the cache and the database (no SQLite write-ahead log left), and the negative control, a SIGKILL, leaves one |
| [`auth.ts`](./04-nest/auth.ts) | `--base nest --with auth`: `src/auth/` (better-auth on @bunnery/nest's `AuthModule`, `GET /me` behind `AuthGuard`), the common app's `src/passwords.ts` word for word, `src/db/` brought in, the common app's settings; the start refused without the secret; a sign-up and a sign-in setting the session cookie, `GET /me` answering with it, and without it the common app's `401`, the same type and Problem Details body; the sixth sign-in within a minute a `429`; the user kept over a restart, hashed at `Bun.password`'s costs; `--without security` not limiting the sign-ins |
| [`encryption.ts`](./04-nest/encryption.ts) | `--base nest --with encryption`: `src/encryption/` (`EncryptionModule`, `@Encrypted()` on `POST /secure/echo`), the encrypting client, the common app's `.env.example`, the map marking the route encrypted; the start refused without the keys; an encrypted `POST /secure/echo` answered encrypted (the text nowhere in what was sent), a plain one the common app's `415`, a copy `409`, one for another key `422`; SIGTERM ending with status 143 |
| [`ui.ts`](./04-nest/ui.ts) | `--base nest --with jobs,ui`: `src/admin/` (`AdminModule`, the sign-in pages at `/auth`), `src/security-console/` and `src/jobs-console/` (@bunnery/nest's `BunJobsApiModule`), `src/documents.ts`, none of the common app's files; the common app's settings, `gen:client` script and typed client word for word; signed out the console page a `303` to the sign-in page and both APIs `401`, the sign-up page `200`, signed in but not an owner both APIs `403`, after a restart with the id in `SECURITY_OWNERS` both APIs and both consoles `200`, each answer the common app's, each SIGTERM ending with status 143; `--with jobs,ui --without security` without the security console, and `--with ui --without security` refused with the common base's message |
| [`client.ts`](./04-nest/client.ts) | each set (the base with and without security, `--with jobs`, `cache`, `sql`, the three together, `auth` with and without security, `encryption`, and `ui` alone, with jobs, and with jobs without security): its Nest app and common app run their own `gen:client` and `check:client`, and the two maps are equal byte for byte; with security and without, the maps differ (the negative control) |
