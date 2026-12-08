# `@bunnery/auth` examples

Runnable examples for [`@bunnery/auth`](../../packages/auth):
better-auth on a plain `Bun.serve`, on @bunnery/common's `BunHttpAdapter` and on a
Nest app (@bunnery/nest's `AuthModule`), @bunnery/security's control plane and login
defences and @bunnery/cache's counters beside it, the jobs API and UI authorized
from its session, its database on @bunnery/sql, a typed client generated from the
instance, and its passwords on `Bun.password`.

Each file is a script. Its opening comment says what it shows and how to run
it; its output narrates what happened, and the `✓` lines are assertions (a
failed one exits non-zero, so `run-all.ts` reports it).

```bash
cd examples/auth
bun 01-serve/with-auth.ts   # start here
bun run-all.ts              # every example; prints ok / skip / FAIL
bun run-all.ts 02 08        # only folders 02-* and 08-*
bun run check:client        # 07-client's generated route map is fresh
```

No install step: the examples use the workspace packages through the repo's
root `node_modules`. Nothing reaches the network: requests go through an
adapter's socket-free `fetch()`, better-auth's own `handler`, or a server on
`127.0.0.1`. better-auth runs on its memory adapter, except in `06-sql` and
`03-nest/auth-module-async.ts` (in-memory SQLite).

| Folder | What it shows |
|---|---|
| `01-serve` | `with-auth.ts` — `withAuth` on a real `Bun.serve` (port 0, localhost): sign-up through better-auth's route, the app's own routes reading the session, and the session's `ipAddress` being the socket peer while a client-sent `x-bun-auth-client-ip` is replaced (the negative control, `auth.handler` called directly, records the forged address) |
| `02-common` | `mount-auth.ts` — `mountAuth` on `BunHttpAdapter` behind `cors()` and `trustProxy: "loopback"`: the preflight answered for the app's origin only, the session recording the forwarded client, `requireSession` answering `401` problem+json without a session and `403` without the `admin` role, then `200`, and `getAuthSession` reading the role with no second lookup |
| `03-nest` | `auth-module.ts` — a Nest app on @bunnery/nest's `BunHttpAdapter` with `AuthModule.forRoot({ auth })` from `@bunnery/nest/auth` and `AuthGuard` as `APP_GUARD`, run through the adapter's `fetch()`; the app is in `modules/`, one role per file: `401` without a session, `@AllowAnonymous()` on a public route (`@CurrentUser()` `null` there), sign-up through better-auth's own route (answered ahead of the guard), `@CurrentUser()` and `@Session()`, `@RequireRoles("admin")` (`403` for a user, `200` for an admin), and `@InjectAuth()` calling the admin plugin's `listUsers`; the negative control, the same app without the guard, answers `500` where it answered `401` |
| `03-nest` | `auth-module-async.ts` — the same app with `AuthModule.forRootAsync({ imports, inject, useFactory })`: the instance built on an injected provider's pool (an in-memory SQLite database through `bunSqlAdapter`), the signed-up user found in that pool, a second application in the process with an instance of its own (the first's session is a `401` there), and `app.close()` closing the pool |
| `04-security` | `control-plane.ts` — @bunnery/security's control plane (`createSecurityApi`) gated by better-auth: `authOperator(auth)` as `authenticate` (`401` signed out, `200` for the owner, `403` for a signed-in user with no operator role) and `sessionStepUp(auth, { maxAge: "10m", challenge })` as `stepUp`: a policy publishes on a new session, an eleven-minute-old one is answered `401 step_up_required` with the challenge's URL, and a fresh sign-in publishes; the negative control, the aged cookie, is still asked to step up |
| `04-security` | `impersonation.ts` — better-auth's admin plugin impersonating operators on a two-person control plane: `authOperator` names the admin as `realActor` (`GET /operators/me`; Ada herself has none); the admin cannot approve their own role binding forward (proposes as himself, approves impersonating Bea), reverse (proposes impersonating Ada, stops, approves as himself) or twice (impersonates Ada, then Bea), each `403 self_approval`, and each approval then passes when Bea approves as herself; `GET /audit?realActor=` lists what the admin did while impersonating (none under Ada's id); `onBehalfOf: "read-only"` reads but answers a change `403 acting_on_behalf` (Ada herself makes it); `allowImpersonatingAdmins: true` logs the `impersonation-chain` warning at mount (the defaults are quiet) |
| `04-security` | `step-up.ts` — `stepUpHandler(auth)` beside better-auth with `twoFactor()` and `sessionFactors()`, and `sessionStepUp(auth, { maxAge: "10m", factors: [["password", "totp"]], challenge: "/security/step-up" })` (a plain URL): an aged session's publish is `401 step_up_required` naming the page; one cookie jar, as the tab and its popup share, then calls `GET /api/auth-step-up/state` (the operator, `methods: ["totp"]`), `POST /password` (a wrong one `INVALID_CREDENTIALS`; the right one `{ next: "totp" }`, and the tab still reads `/meta` with `200`) and `POST /totp` (`{ ok: true }`), and the publish goes ahead; the negative control, the replaced cookie, is revoked (`401`) |
| `04-security` | `idle-timeout.ts` — `authSessions(auth)` as `createSecurityApi`'s `sessions`, with `maxIdle: "10m"`, the control plane on a fake clock: `GET /session` answers `idle.timeoutMs` 600000 from the start, and a longer setting is `422` (the negative control for the ceiling); saved at two minutes with `onExpire: "lock"`, two idle minutes later a request is `401 session_locked` while the better-auth session stays, a wrong password is `422 unlock_failed` with 4 tries left, and the right one (checked by better-auth on that session) opens it; with `onExpire: "logout"` the next request is `401 session_expired` and clears `better-auth.session_token` (`Max-Age=0`), better-auth no longer has the session, and another user's session is untouched (the negative control) |
| `04-security` | `sign-in-profiles.ts` — `authSignInProfiles(auth)` under `installSecurity`, with better-auth's limiter off: a `login` limit per address and attempted account refuses the third wrong password for one account (`429`) while another account still signs in; the negative control, without `signIn.router`, never refuses |
| `04-security` | `rate-limit-storage.ts` — `authRateLimitStorage(cache)` as better-auth's `rateLimit.customStorage` on a @bunnery/cache `Cache`: two instances on one cache share the count (the third sign-in is a `429`); the negative control, two caches, counts each alone |
| `05-authorize` | `jobs-by-role.ts` — `./authorize` on a real `createJobsApi` and `jobsUi()`, with better-auth's admin and organization plugins: `roleRules` granting admins everything, support two actions and acme's owners the queue list; the API answering `401` to nobody, `200` or `403` by role and by action (support may list queues, not workers), acme's owner allowed where a plain member of acme is refused (the negative control), and the UI's page let through for any user a rule names |
| `06-sql` | `adapter.ts` — `bunSqlAdapter` on SQLite (a temporary file) and on each server engine whose URL is set: a dry run planning better-auth's four tables, `syncSchema` creating them, a second dry run finding nothing to do, and a sign-up, a refused wrong password and a sign-in on the database (drops exactly the tables it created) |
| `07-client` | `typed-client.ts` — `createAuthClient` against better-auth mounted with `mountAuth` on a real socket (port 0, localhost), typed by `modules/auth.gen.ts`, the route map `bun-client generate --module` builds from this instance's `open-api` document (`modules/auth-openapi.ts`; `bun run gen:client` rewrites it, `bun run check:client` fails while it is stale): sign-up, a wrong password answered as `{ ok: false, status: 401 }`, sign-in, the session read with the admin plugin's `role` typed, sign-out by operation name (`op.signOut`), and a route the instance does not serve refused at compile time; the negative control, a client without the `manifest`, has no operation names |
| `08-password` | `legacy-rehash.ts` — `bunPassword`: a user better-auth hashed with its own scrypt (which `Bun.password.verify` alone refuses) signing in, a wrong password refused without an `onLegacyHash` call, `rehash()` moving the user to argon2id, and a new user hashed on `Bun.password` from the start |

## Servers

`06-sql/adapter.ts` always runs on SQLite, and on each of these that is set.
It names the engines it skipped, and fails when a set URL cannot be reached.

| Variable | Engine |
|---|---|
| `EXAMPLE_POSTGRES_URL` | Postgres: a database the example may create tables in |
| `EXAMPLE_MYSQL_URL` | MySQL (`?allowPublicKeyRetrieval=true` where the server needs it) |
| `EXAMPLE_MARIADB_URL` | MariaDB |

`bun scripts/setup-databases.ts --print-env` prints a local test server's
URLs; MariaDB is on 3306 and MySQL on 3307 there.
