# @bunnery/auth

> Formerly `@kingsleyweb/bun-auth` (3.x and earlier).

The guides, a quick start and the reference are on
[the documentation site](https://bunnery.kingsleyweb.net/auth/).

[better-auth](https://www.better-auth.com) on bunnery. The app brings its own
`betterAuth({...})` instance; @bunnery/auth mounts it on @bunnery/common (or a plain
`Bun.serve`), puts the session typed from that instance on the request, and
guards routes with it.

It does not do authentication: better-auth does. What @bunnery/auth adds is the
fitting between better-auth and bunnery:

- **the body as received.** @bunnery/common reads a request's body before the
  first handler, so handing better-auth `req.request` fails with `Body
  already used`. bun-auth hands over `req.webRequest()`, whatever the
  adapter's body options;
- **the client's address @bunnery/common resolved**, through `trustProxy`, in a
  header @bunnery/auth sets, rather than an `X-Forwarded-For` any client can send;
- **a typed session** on the request, and a guard answering `401` and `403`
  as problem+json;
- **warnings** for the settings that hide errors, trust a forgeable address,
  lose the body's bytes or count a sign-in twice.

@bunnery/auth never changes the app's better-auth configuration. It reads it.

## Contents

- [Requirements](#requirements)
- [Entry points](#entry-points)
- [Quick start](#quick-start)
- [The recommended configuration](#the-recommended-configuration)
- [Mounting](#mounting)
- [The session on the request](#the-session-on-the-request)
- [A plain Bun.serve](#a-plain-bunserve)
- [A SQL database](#a-sql-database)
- [Passwords on Bun.password](#passwords-on-bunpassword)
- [@bunnery/security and @bunnery/cache](#bunnerysecurity-and-bunnerycache)
- [Authorizing the jobs and security APIs and UIs](#authorizing-the-jobs-and-security-apis-and-uis)
- [A typed client](#a-typed-client)
- [Describing the instance for a UI](#describing-the-instance-for-a-ui)
- [Custom sign-up fields](#custom-sign-up-fields)
- [DPoP proofs: one replay store](#dpop-proofs-one-replay-store)
- [Warnings](#warnings)
- [Errors](#errors)
- [Telemetry](#telemetry)
- [Testing](#testing)

## Requirements

Bun 1.4.2 or later; Bun only. `better-auth` `>=1.7.8 <2` and
`@better-auth/core` (the same range) are required peers: the app's own
install. 1.7.6 is the first release with what `./sql` and `./password` use,
and 1.7.8 the first whose own declarations type-check with the admin and
organization plugins under `skipLibCheck: false` (1.7.6 and 1.7.7 report
`TS2536` inside better-auth). Its runtime dependencies are `@bunnery/common`
and `@bunnery/contract`.
`@bunnery/jobs`, `@bunnery/security`, `@bunnery/sql`,
`@bunnery/client` and `@bunnery/cache` are optional peers, each
needed only by the entry that names it. The one browser entry, `./client`, needs only @bunnery/client.

```bash
bun add @bunnery/auth better-auth
```

**better-auth's own types need the DOM lib.** Its declarations name DOM
globals (`HeadersInit`, `JsonWebKey`) that Bun's types do not declare
globally, so an app that type-checks its dependencies (`skipLibCheck: false`)
with `lib: ["ESNext"]` gets 25 errors inside better-auth (1.7.27), with or
without @bunnery/auth. Add `"DOM"` to `lib`:

```jsonc
{ "compilerOptions": { "lib": ["ESNext", "DOM"], "types": ["bun"] } }
```

(or keep `skipLibCheck: true`, `bun init`'s default). The repository's
consumer check runs @bunnery/auth's consumers that way (`consumerLib: ["DOM"]` in
its `consumer-check.json`).

## Entry points

| Entry | What |
|---|---|
| `@bunnery/auth` | `mountAuth`, `authHandler`, `sessionMiddleware`, `requireSession`, `getAuthSession`, `DEFAULT_CLIENT_IP_HEADER`, `dpopReplayStore`; the types `AuthInstance`, `AuthSession`, `AuthRequest`, `BunAuthOptions`, `RequireSessionOptions` |
| `@bunnery/auth/serve` | `withAuth` for a plain `Bun.serve`; the type `ServeServer` |
| `@bunnery/auth/password` | `bunPassword`, better-auth's password hashing on `Bun.password`, and `isBunPasswordHash`; the types `BunPasswordOptions`, `BunPasswordAlgorithm`, `BunPasswordHooks`, `LegacyHashEvent` |
| `@bunnery/auth/authorize` | `authorizeJobsApi`, `authorizeUi`, `authorizeSecurityApi`, `roleRules`, and their types (`AuthRule`, …): every helper below, so its types name both @bunnery/jobs and @bunnery/security |
| `@bunnery/auth/authorize/jobs` | `authorizeJobsApi` for @bunnery/jobs' `createJobsApi` (@bunnery/jobs' types) |
| `@bunnery/auth/authorize/security` | `authorizeSecurityApi` for @bunnery/security's `createSecurityApi` (@bunnery/security's types) |
| `@bunnery/auth/authorize/ui` | `authorizeUi` for @bunnery/ui's `jobsUi()`, `securityUi()` and `docsUi()` (no optional peer) |
| `@bunnery/auth/sql` | `bunSqlAdapter`, better-auth's database adapter on @bunnery/sql (an optional peer this entry needs); the types `BunSqlAdapter`, `BunSqlAdapterOptions`, `AuthSchemaChange` |
| `@bunnery/auth/client` | `createAuthClient`, a typed client for the app's better-auth routes on @bunnery/client (an optional peer this entry needs); the types `AuthClientOptions`, `AuthRoutes`. Browser-safe |
| `@bunnery/auth/ui` | `describeAuth`, `describeAuthHandler`: what the instance serves, described for sign-in pages; the types `AuthUiDescription`, `AuthUiField` |
| `@bunnery/auth/fields` | `authFields`: the app's own user fields declared once, as better-auth's `additionalFields` with validators, a plugin naming every wrong field, and the description the sign-in pages read; the types `AuthFieldDeclaration`, `AuthFields` |
| `@bunnery/auth/security` | `authOperator`, `authOperatorNames`, `sessionStepUp`, `sessionFactors`, `stepUpHandler`, `authSessions`, `authSignInProfiles`, `authRateLimitStorage`, `DEFAULT_SIGN_IN_PROFILES`, `DEFAULT_RATE_LIMIT_NAMESPACE`; their option and result types. Loads without @bunnery/security and @bunnery/cache: `authSignInProfiles` needs @bunnery/security, `authRateLimitStorage` @bunnery/cache, each required when called |

Each is also under `./lib/` (`@bunnery/auth/lib/serve`).

## Quick start

```ts
import { betterAuth } from "better-auth";
import { BunHttpAdapter } from "@bunnery/common";
import type { AuthRequest } from "@bunnery/auth";
import { DEFAULT_CLIENT_IP_HEADER, mountAuth, requireSession } from "@bunnery/auth";

export const auth = betterAuth({
  database, // the app's own
  emailAndPassword: { enabled: true },
  onAPIError: { throw: true },
  advanced: { ipAddress: { ipAddressHeaders: [DEFAULT_CLIENT_IP_HEADER] } },
});

const app = new BunHttpAdapter(0, { trustProxy: "loopback" }); // 0: no request timeout
mountAuth(app, auth); // app.use("/api/auth", …)
app.get("/me", requireSession(auth), (req: AuthRequest<typeof auth>, res) => {
  res.json({ email: req.user?.email });
});
await app.listen(3000);
```

## The recommended configuration

Two settings of better-auth's, which @bunnery/auth recommends and warns about,
once each at mount, when they are missing:

- **`onAPIError: { throw: true }`.** By default better-auth answers an
  internal error (a database failure) with an empty `500` and prints it to
  the console, bypassing its own `logger` and the app's error handlers. With
  `throw: true` the error reaches @bunnery/common's error handlers like any other.
- **`advanced.ipAddress.ipAddressHeaders: ["x-bun-auth-client-ip"]`**
  (`DEFAULT_CLIENT_IP_HEADER`). By default better-auth reads the client's
  address from `X-Forwarded-For`, which any client can send: a new forged
  address per attempt is never rate-limited. @bunnery/auth removes any copy of
  its header a client sent and sets it to `req.clientAddress`, the client
  @bunnery/common resolved through `trustProxy`. With the header named there,
  better-auth's limiter and the session's `ipAddress` use it. Measured on
  better-auth 1.7.27, and checked by @bunnery/auth's tests: six wrong sign-ins from one
  client, each with a new `X-Forwarded-For`, were limited after the third
  with the header named, and never without it.

  Name only this header there. With `trustedProxies` also set, a client
  whose own address falls inside one of its ranges is resolved to no address
  at all (E15); @bunnery/auth's header carries one address, so better-auth needs
  no `trustedProxies` to read it. better-auth records an IPv6 client by its
  `/64` (its `ipv6Subnet`).

When @bunnery/security is installed, let it own rate limiting and set
`rateLimit: { enabled: false }` in better-auth (see [Warnings](#warnings)).

## Mounting

`mountAuth(app, auth, options?)` registers `authHandler(auth, options)` with
`app.use(basePath, …)` on a @bunnery/common router or adapter. The handler:

1. takes the request with its body as received (`req.webRequest()`): the
   original when unread (`deferBody`), else rebuilt from the bytes kept
   (the adapter's default), else, with `retainBuffer: false`, rebuilt from
   the parsed value. better-auth reads such a rebuilt JSON or form body
   correctly, but not byte for byte, so @bunnery/auth warns once;
2. sets the client-address header;
3. hands it to `auth.handler`, and sends its answer as it is, every
   `Set-Cookie` kept. better-auth's `4xx` answers are answers, never errors.

Mount it after any CORS middleware (better-auth answers no preflight) and
ahead of the routes that need a session.

| `BunAuthOptions` | Default | What |
|---|---|---|
| `basePath` | the instance's | The path the handler answers under on this router: the path of the instance's `baseURL` when it has one, else its `basePath`, else `/api/auth`. Set it when the router is mounted under a prefix, or when the base URL comes from `BETTER_AUTH_URL`, which @bunnery/auth does not read. |
| `clientIpHeader` | `x-bun-auth-client-ip` | The header @bunnery/auth sets to the client's address. |
| `warn` | `true` | Log the warnings below. Errors are logged either way. |
| `logger` | the router's (`mountAuth`), else @bunnery/common's console logger | Any logger @bunnery/common accepts. Records are named `bun-auth`. |
| `before` | none | `mountAuth` only: handlers that run on the base path ahead of better-auth, in their order, each calling `next()` or answering itself. They run after everything registered on the router before `mountAuth`. A value that is not an array of functions is a `ConfigError`. |

`authHandler(auth, options?)` is the middleware alone, for registering it
yourself (`app.use("/api/auth", authHandler(auth))`).

**Encrypted sign-ins.** The sign-in, password and two-factor routes carry
passwords and one-time codes. With
[@bunnery/encryption](../encryption/README.md), `before` puts its
`encryptedRoute()` ahead of better-auth, so a proxy or a request log past the
TLS endpoint sees ciphertext, and better-auth gets the opened request:

```ts
import { encryptedRoute, memoryReplayStore } from "@bunnery/encryption/http";
import { createDecryptor } from "@bunnery/encryption/server";

const decryptor = createDecryptor({ keys: process.env.ENCRYPTION_PRIVATE_KEYS! });
mountAuth(app, auth, {
  before: [encryptedRoute(decryptor, { replay: { store: memoryReplayStore() } })],
});
```

The browser calls those routes with `encryptedFetch()`, or the typed client
with `encryptRoutes()` and a manifest marked with `markEncrypted()` (see
[A typed client](#a-typed-client)). An encrypted sign-in answers encrypted
and sets the session cookie as usual (cookies stay in the headers); a plain
one is refused with `415` and `code: "ENCRYPTION_REQUIRED"`, and a copy of
one with `409` and `code: "REPLAYED"` when `replay` is set, neither with a
cookie. With @bunnery/security installed, register the `encryptedRoute()` on
the base path before `installSecurity()` instead, so its login defences read
the opened body (see [Sign-in protection](#bunnerysecurity-and-bunnerycache)).

## The session on the request

- **`sessionMiddleware(auth)`** looks the session up with
  `auth.api.getSession({ headers })`, in process, and sets `req.session` and
  `req.user`, each `null` without one. It never refuses a request.
- **`requireSession(auth, { roles?, organization? })`** does the same and
  refuses:
  - `401` without a session (`urn:bun-auth:error:UNAUTHORIZED`);
  - `403` when `roles` is given and the user has none of them (the admin
    plugin's `user.role`, which may hold several separated by commas);
  - `403` when `organization` is given (an id, or `true` for any) and the
    session does not have it active (the organization plugin's
    `session.activeOrganizationId`).

  Both refusals are `application/problem+json` (`type`, `title`, `status`,
  `code`, `detail`) with `Cache-Control: no-store`.
- **`getAuthSession<typeof auth>(req)`** reads the session again, without a
  lookup: `{ session, user }` or `null`. It throws a `TypeError` when neither
  middleware ran on the request, because "not looked up" is not "signed
  out". It takes the `BunRequest`, its native `Request`, or the `Request`
  an app passed to a socket-free `router.fetch(request)`, which serves a copy
  of it: after that call answered or threw, `getAuthSession(request)` is the
  session the request resolved. The link is @bunnery/common's
  `bunRequestOf()`, held as long as the app holds its `Request`.

The lookup happens once per request however many of these run. A failed
lookup (the database is down) goes to the error handlers.

**Typing.** `AuthSession<typeof auth>` is better-auth's own inference
(`typeof auth.$Infer.Session`), so a plugin's fields are typed: with the
admin plugin, `user.role`. `AuthRequest<typeof auth>` is a `BunRequest` with
`session` and `user` typed from the instance; both are optional, so a route
handler can declare its request as one. Narrowing a handler's request
automatically after `requireSession` needs a change to @bunnery/common's typed
overloads, which has not been made: until then, declare the handler's request
as `AuthRequest<typeof auth>`.

## A plain Bun.serve

```ts
import { withAuth } from "@bunnery/auth/serve";

Bun.serve({
  port: 3000,
  fetch: withAuth(auth, (request) => new Response("app")),
});
```

`withAuth(auth, fetch, options?)` answers requests under the base path with
better-auth's handler and passes every other request to `fetch`. The
client-address header is the socket peer (`server.requestIP()`), so behind a
proxy every client has the proxy's address; mount on @bunnery/common's adapter
with `trustProxy` there instead. An error better-auth throws rejects, for
`Bun.serve`'s `error` handler.

## A SQL database

`bunSqlAdapter` is better-auth's database adapter on
[@bunnery/sql](../sql/README.md): Postgres, MySQL, MariaDB and SQLite through
Bun's own `SQL` client, with no driver to install.

```ts
import { betterAuth } from "better-auth";
import { bunSqlAdapter } from "@bunnery/auth/sql";

const database = bunSqlAdapter({ url: process.env.DATABASE_URL, syncSchema: true });
export const auth = betterAuth({ database, emailAndPassword: { enabled: true } });
```

```bash
bun add @bunnery/sql
```

| `BunSqlAdapterOptions` | Default | What |
|---|---|---|
| `sql` | | An existing Bun `SQL` client. Never closed by the adapter. |
| `url` | | `postgres://…`, `mysql://…`, `mariadb://…`, `sqlite://path`, a file path or `:memory:`. MySQL's `allowPublicKeyRetrieval=true` is passed as the option Bun honours. |
| `connection` | | The connection as fields, when there is no `url` (needs `adapter`). |
| `adapter` | from the URL or client | `postgres`, `mysql`, `mariadb` or `sqlite`. A `mysql://` URL to a MariaDB server needs `"mariadb"`. |
| `prefix` | `""` | Put before every table name (`auth_user`). |
| `syncSchema` | `false` | Create and sync the tables before the first query: `true`, or @bunnery/sql's `SchemaSyncOptions`. |
| `usePlural` | `false` | better-auth's plural table names. |
| `transaction` | `true` | Run better-auth's multi-step writes in a transaction. |
| `debugLogs` | off | better-auth's adapter debug logs. |
| `max` | Bun's | Pool size of a client the adapter opens. |

The returned adapter is also:

- **`syncSchema(auth.options, sync?)`**: creates better-auth's missing tables
  (its plugins' too) and syncs existing ones by @bunnery/sql's rules: columns and
  indexes are added (a column added to a table that has rows is nullable),
  the adapter's own stale `ix_` indexes dropped, and a column type change only
  with `alterColumns: true`. It returns every change; `{ dryRun: true }`
  plans. better-auth's CLI `generate` writes the same plan as SQL (the
  adapter's `createSchema`).
- **`close()`**: closes the client it opened from `url` or `connection`.

**Column types.** Identifiers (ids, references, unique, indexed or sortable
strings) are @bunnery/sql's: `TEXT`, or on MySQL and MariaDB `VARCHAR(191)` in a
binary collation, so they compare exactly; dates are `TIMESTAMPTZ(3)`,
`DATETIME(3)`, or ISO 8601 text on SQLite; JSON is `JSONB`, `JSON`, or
`TEXT`. Unique fields get unique indexes. There are no foreign keys:
better-auth deletes a user's sessions and accounts itself.

**Atomic operations.** `consumeOne` (single-use tokens) and `incrementOne`
(guarded counters, two-factor backup codes) are one statement on Postgres and
SQLite, and a `SELECT … FOR UPDATE` and the write in one transaction on MySQL
and MariaDB, which have no `RETURNING`.

## Passwords on Bun.password

`bunPassword()` hashes better-auth's passwords with `Bun.password` (argon2id
by default) instead of better-auth's own scrypt. It is opt-in: better-auth's
default stays better-auth's choice.

```ts
import { bunPassword } from "@bunnery/auth/password";

export const auth = betterAuth({
  emailAndPassword: {
    enabled: true,
    password: bunPassword({
      onLegacyHash: async ({ rehash }) => {
        await rehash(); // move the user to Bun.password at this sign-in
      },
    }),
  },
});
```

- **Verifying** reads the stored hash's format: `$argon2…$` and bcrypt's
  `$2a$`/`$2b$`/`$2y$` go to `Bun.password.verify`; anything else, which for
  an existing user base is better-auth's own `salt:hash` scrypt form, goes to
  better-auth's `verifyPassword`. `Bun.password.verify` throws on the scrypt
  form, so without this fallback every existing user would be locked out.
- **`onLegacyHash(event)`** is called after a password matches a legacy
  hash: once per successful check, never for a wrong password. `event` names
  the user (`userId`, `accountId`) and the hash, and `rehash()` stores the
  password again as a `Bun.password` hash, so a user base moves over one
  sign-in at a time. An error the callback throws is logged through
  better-auth's logger and does not fail the sign-in.
- **`algorithm`** is what `Bun.password.hash` takes: `"argon2id"`,
  `"argon2i"`, `"argon2d"`, `"bcrypt"`, or one of them with its costs.

better-auth hands the hook only the hash and the password, so `onLegacyHash`
finds the account through better-auth's endpoint context
(`@better-auth/core/context`); called outside a better-auth request, the
event has no user and `rehash()` does nothing.

## Authorizing the jobs and security APIs and UIs

The `authorize` callbacks of @bunnery/jobs' management API, @bunnery/ui's UIs and
@bunnery/security's control plane, decided from the request's better-auth session:
the user's roles (the admin plugin's `user.role`, comma-separated for several)
and organisation memberships (the organization plugin's `member` rows, in any
organisation, not only the active one).

```ts
import { authorizeJobsApi, authorizeSecurityApi, authorizeUi, roleRules } from "@bunnery/auth/authorize";

const rules = [
  ...roleRules({ admin: ["*"], support: ["queues.list", "queues.read", "jobs.read"] }),
  ...roleRules({ owner: ["queues.list"] }, { organization: { slug: "acme" } }),
];
const api = createJobsApi({ jobs, basePath: "/admin/jobs-api", authorize: authorizeJobsApi(auth, rules) });
const ui = jobsUi({ api, basePath: "/admin/jobs", authorize: authorizeUi(auth, rules) });

const security = createSecurityApi({
  ...authorizeSecurityApi(auth, roleRules({ admin: ["*"] }), { scopes: { acme: ["group:acme"] } }),
  store, signing, audit, bans,
});
```

- **Rules.** An `AuthRule` grants its `allow` list (permission names, or
  `"*"`) to the users it names: `roles` (one of them) and `organization`
  (`{ id?, slug?, roles? }`: a membership there, with one of the member
  roles when given). A rule naming neither grants every signed-in user.
  `roleRules(grants, { organization? })` makes one rule per role, and
  throws @bunnery/common's `ConfigError` for a permission that is not a
  string.
- **`authorizeJobsApi(auth, rules)`** is @bunnery/jobs' `JobsApiAuthorize`:
  `401` without a session, `403` when no rule grants the request's `action`
  (`queues.read`, `jobs.retry`, …). An HTTP request's session is read once
  however often the API asks; a WebSocket's is read on every call.
- **`authorizeUi(auth, rules)`** is a UI's `authorize` (`jobsUi`,
  `securityUi`, `docsUi`): `401` without a session, `403` unless some rule
  applies to the user. A UI serves only its page; its API guards the data.
- **`authorizeSecurityApi(auth, rules, { scopes? })`** returns
  `{ authenticate, authorize, operatorNames }` to spread into
  `createSecurityApi`: its `authorize` is given the operator, not the
  request, so `authenticate` reads the session and keeps it with the
  operator it returns. On an impersonation session that operator carries
  the admin as its `realActor`, as `authOperator`'s does (see
  "Impersonation and two-person approval"). A rule naming an organisation grants only on the
  scopes `scopes` maps it to (by id or slug; `global` covers every scope);
  without `scopes`, everywhere. `operatorNames` names other operators from
  better-auth's users, by their name, else their e-mail address, in one
  query per lookup; for the security UI to ask, the rules grant
  `operators:read` (`"*"` does).
- A rule naming an organisation on an instance without the organization
  plugin, or a rule allowing nothing, throws @bunnery/common's `ConfigError`.

@bunnery/jobs and @bunnery/security are imported as types only: nothing of them loads
at run time. `./authorize/jobs`, `./authorize/security` and
`./authorize/ui` each need only their own package's types (`./authorize/ui`
none), and `./authorize` needs both.

## A typed client

`./client` calls the app's better-auth routes through
[@bunnery/client](../client/README.md), typed by a route map generated from the
app's own instance, so the routes, bodies and answers are those of the app's
plugin set. @bunnery/auth ships no map of its own: one map for every app would
type routes an app does not serve.

**1. A module that builds the document.** better-auth's `open-api` plugin
documents the instance's routes; the module's default export resolves
`{ openapi }`:

```ts
// auth-openapi.ts: server code, never bundled for the browser
import { auth } from "./auth"; // the app's betterAuth({ plugins: [..., openAPI()] })

export default async function authOpenApi() {
  return { openapi: await auth.api.generateOpenAPISchema() };
}
```

**2. Generate the map**, and check it in CI as the instance changes:

```bash
bun-client generate --module auth-openapi.ts --out src/auth.gen.ts
bun-client generate --module auth-openapi.ts --out src/auth.gen.ts --check
```

**3. The client**, in the browser:

```ts
import { createAuthClient } from "@bunnery/auth/client";
import { manifest, type Routes } from "./auth.gen";

const authClient = createAuthClient<Routes>({ baseUrl: "/api/auth", manifest });

const signedIn = await authClient.post("/sign-in/email", {
  body: { email, password },
});
if (!signedIn.ok) showError(signedIn.status, signedIn.error.message);

const session = await authClient.get("/get-session"); // data: { session, user } | null
await authClient.op.signOut({ body: {} });             // by operation name
```

- **`baseUrl`** (required) is better-auth's base URL: its base path
  (`basePath`, `/api/auth` by default) on the page's origin, or on another
  (`"https://auth.example.com/api/auth"`). The map's routes are relative to
  it. Trailing slashes are dropped.
- **`credentials`** defaults to `"include"`, so the session cookie goes with
  every request, cross-origin too. A cross-origin auth server must then allow
  the page's origin with credentials and list it in better-auth's
  `trustedOrigins`.
- **`manifest`**, from the generated module, carries each route's declared
  statuses and the operation names `op` calls. An answer comes back as
  `{ ok: true, status, data }` for a `2xx` and `{ ok: false, status, error }`
  otherwise, never thrown (a wrong password is `{ ok: false, status: 401 }`).
  With the manifest, a status the route does not declare throws @bunnery/client's
  `UnexpectedStatusError` (its default `undeclaredStatus: "throw"`;
  `undeclaredStatus: "result"` returns it as `{ ok: false }` instead).
  Without it, no route has a manifest entry, so no status is checked and
  every answer is returned that way, and `op` has no operations (a call
  throws @bunnery/client's `ClientError`). With `throwOnError: true` an error
  status throws `HttpError`, with or without the manifest.
- Every other option is @bunnery/client's `createClient`'s, passed through:
  `fetch`, `headers`, `middleware`, `retry`, `timeout`, `throwOnError`
  (`createAuthClient<Routes, { throwOnError: true }>({ …, throwOnError: true })`).
- **`AuthRoutes`** is what the map must be: a @bunnery/client route map with
  better-auth's session route, `"GET /get-session"`. A map generated from
  another API is a compile error.

**Encrypted routes.** When better-auth's routes are behind an
`encryptedRoute()` (see [Mounting](#mounting)), mark the document with
@bunnery/encryption's `markEncrypted()` in the module of step 1, so the map's
manifest says `encrypted: true` for them and `encryptRoutes()` encrypts them:

```ts
import { markEncrypted } from "@bunnery/encryption/http";

export default async function authOpenApi() {
  return { openapi: markEncrypted(await auth.api.generateOpenAPISchema()) };
}
```

`markEncrypted(document, { paths })` marks only the paths given, as the
document writes them (relative to the base path): `"/sign-in/email"` for every
operation of the path, `"POST /sign-in/email"` for one.

`./client` is the package's one browser entry: ESM, named exports, nothing
run at load, and nothing in its import graph but @bunnery/client (no `node:*`,
`bun` or better-auth). The package's tests walk its imports, build it for a
browser and look for server code, and bound its bundle: `createAuthClient`
adds about 400 bytes to @bunnery/client's `createClient`.

## Describing the instance for a UI

`./ui` tells sign-in pages what the app's instance serves, so they show only
what works: `describeAuth(auth)` resolves an `AuthUiDescription`, plain JSON
with no secret and no function. @bunnery/ui's sign-in pages
(`@bunnery/ui/auth`) read it; any other page may too.

```ts
import { describeAuth, describeAuthHandler } from "@bunnery/auth/ui";

const description = await describeAuth(auth);
description.signIn.social;      // [{ id: "github", name: "GitHub", kind: "social" }]
description.signUp.fields;      // the app's own fields the sign-up form shows
description.password.minLength; // 8 unless the app set minPasswordLength

// For pages on another origin: serve it from one route.
app.get("/auth/config.json", describeAuthHandler(auth, { authBase: "https://id.example.com/api/auth" }));
```

| Part | What it says | Read from |
|---|---|---|
| `authBase` | better-auth's base URL as the browser calls it | the instance's base path, or the `authBase` option (a path, or an absolute URL for pages on another origin) |
| `signIn` | e-mail and password, username, phone, magic link, e-mailed code, passkey; the social and generic OAuth providers (`id`, `name`, `kind`); the last-used method's cookie | `emailAndPassword.enabled`, the plugin ids, the resolved social providers |
| `signUp` | whether sign-up is served, whether it needs e-mail verification, and its fields | `disableSignUp`, `requireEmailVerification`, `user.additionalFields` |
| `password` | the length rules and whether a reset can be requested | `minPasswordLength` (8), `maxPasswordLength` (128), `sendResetPassword` |
| `emailVerification` | whether verification e-mails are sent | `emailVerification.sendVerificationEmail` |
| `twoFactor` | the plugin, its e-mailed or texted code, backup codes, the issuer | the `two-factor` plugin's options |
| `account` | the profile fields, changing the e-mail, deleting the account, linking a provider, passkeys, and how old a session may be before a sensitive change asks to confirm it's you | `user.changeEmail` (offered only with `emailVerification.sendVerificationEmail` or `updateEmailWithoutVerification`), `user.deleteUser`, `account.accountLinking`, `session.freshAge` (one day) |
| `organization` | the plugin, and whether users may create one | `allowUserToCreateOrganization` |
| `captcha` | better-auth's captcha plugin: its provider, its site key when its options hold one, the action its tokens must be made for, its endpoints | the `captcha` plugin's options (`expectedAction` for the action), never its `secretKey` |

- **No secret reaches it**: every value is picked from a known option, one at
  a time, never copied as an object (the captcha plugin keeps its `secretKey`
  beside its `provider`). The tests plant a marker in every secret and every
  callback and find it nowhere in the JSON.
- **Computed once per instance** (and `authBase`), then cached, so a call per
  request costs a lookup. The description is frozen.
- **Fields declared the plain way** (`user.additionalFields`) are described
  from the instance: the type (a literal list becomes a choice), `required`,
  a JSON default, `input: false` (never shown) and `returned: false` (not on
  the profile). Their rules come from the field's validator when the library
  describes itself as JSON Schema (Standard JSON Schema, as zod 4 does):
  lengths, pattern, range, a list of values, an e-mail or web-address
  format. A field without a validator has no rule the server enforces, since
  better-auth stores whatever value a client sends (better-auth/better-auth#13604),
  so the description marks it `enforced: false` and a page checks only its
  type. `describeAuth` warns about each such field. Fields declared with
  [`authFields()`](#custom-sign-up-fields) are described as declared.
- **`describeAuthHandler(auth, options)`** answers `GET` and `HEAD` with the
  same JSON and `Cache-Control: no-store`, and passes other methods on. A
  failure to describe the instance is logged and answered `500`.
- Options: `authBase`, `warn` and `logger`, as the mounts take them.
- It warns once each, through @bunnery/auth's logger, about what a sign-in
  page cannot make safe on its own (see [Warnings](#warnings)): sign-up that
  reveals who has an account, errors landing on better-auth's own page, no
  way to reset a password, and a field with no placeholder or no validator.
  It never changes the configuration.

## Custom sign-up fields

`./fields` declares the app's own user fields once, for better-auth and the
sign-in pages alike: how each is shown and the rules both the form and the
server enforce. better-auth 1.7 stores a field's value whatever its declared
type (a string for a number, a value outside a list:
better-auth/better-auth#13604), so every field `authFields()` makes carries a
validator that refuses what its rules refuse, on every adapter.

```ts
import { authFields } from "@bunnery/auth/fields";

const profile = authFields({
  company: { type: "text", label: "Company", placeholder: "Example Org", maxLength: 80 },
  plan: {
    type: "select",
    required: true,
    defaultValue: "free",
    options: [{ value: "free", label: "Free" }, { value: "team", label: "Team" }],
  },
  seats: { type: "integer", placeholder: "5", min: 1, max: 500 },
  handle: { type: "text", placeholder: "ada-l", pattern: /^[a-z0-9-]+$/, unique: true },
});

export const auth = betterAuth({
  user: { additionalFields: profile.additionalFields },
  plugins: [profile.plugin()],
});
```

| Key | What it does |
|---|---|
| `type` | `text`, `textarea`, `email`, `url`, `tel` (stored as strings), `integer`, `number`, `boolean` (a checkbox), `select` (one of `options`), `multiselect` (several, stored as a string array), `date` (`YYYY-MM-DD`, stored as a date) |
| `label`, `placeholder`, `help` | what the form shows; the label defaults to one made from the name (`companyName` is "Company name"), the placeholder to the type's own example where it has one (`you@example.com`) |
| `required` | sign-up needs a value; for a `boolean`, that it is checked |
| `defaultValue` | the value a new user starts with when none is sent; it must pass the field's rules |
| `options` | `[{ value, label }]`, for `select` and `multiselect` |
| `minLength`, `maxLength`, `pattern`, `patternMessage` | the text types: lengths in characters (code points), a regular expression tested with the `u` flag |
| `min`, `max`, `step` | `integer` and `number`; `min` and `max` also bound a `date` (`YYYY-MM-DD`) |
| `schema` | any synchronous Standard Schema (zod, valibot, arktype, …), run on the server after the rules above, for a rule they cannot say; the form cannot run it, so its refusal shows after sending |
| `unique` | no other user may have the same value (text and number types); the plugin checks it, and better-auth's schema marks the column unique |
| `signUp`, `profile` | whether the sign-up form shows it (default `true`); whether the profile page lets the person change it (`"edit"`, the default), only shows it (`"show"`), or leaves it out (`false`, and better-auth does not return it) |
| `autocomplete`, `inputMode` | the input's own attributes |
| `messages` | replacements for each rule's message (`required`, `type`, `minLength`, `maxLength`, `pattern`, `min`, `max`, `step`, `unique`), used by the form and the server alike: an English string, or `{ key, message? }`, a translation key (see [Translated field messages](#translated-field-messages)) |

- **`additionalFields`** goes to `betterAuth({ user: { additionalFields } })`.
  Each entry has better-auth's storage type, so the session's user is typed
  from the declarations (`plan` is `"free" | "team"`), and a validator that
  trims text, stores a date as a `Date` and refuses with the rule's message.
- **`plugin()`** checks every declared field of `/sign-up/email` and
  `/update-user` at once (better-auth's own validators stop at the first and
  do not name it) and answers `400` with
  `{ code: "VALIDATION_ERROR", message, fields: [{ name, message, keyword, key?, params? }] }`,
  so a form marks each wrong field. It also refuses a profile save that changes a
  field the profile only shows, and checks `unique` fields against the other
  users. Without the plugin the validators still refuse a wrong value.
- **`description`** is the fields as the sign-in pages show and check them;
  `describeAuth` finds it on the instance by itself, marked `enforced: true`.
- A declaration that cannot work throws @bunnery/common's `ConfigError` at
  start-up, naming the field: an unknown key or type, a name better-auth
  already uses (`email`, `name`, `username`, …), a rule on a type it does not
  fit, `min` above `max`, a pattern that does not compile, a default that
  breaks the rules, a required field sign-up can never give.
- The rules run in a fixed order, and the sign-in pages run the same rules in
  the same order, so the message the form shows is the one the server would
  answer.

### Translated field messages

A rule's message can name a key of the app's translations instead of one
English sentence, so the sign-in pages and any client word it in the
reader's language:

```ts
const profile = authFields({
  company: {
    type: "text",
    placeholder: "Example Org",
    required: true,
    maxLength: 80,
    messages: {
      maxLength: { key: "app.fields.companyTooLong" },
      required: { key: "app.fields.companyNeeded", message: "Name your company." },
    },
  },
});
```

- **`key`** is a namespace and a key, dot-separated, as @bunnery/i18n names a
  message (`app.fields.companyTooLong`). Anything else is a `ConfigError` at
  start-up.
- **`message`** is the English, shown where a language has no text for the
  key and answered as `message`, so a client that knows nothing of keys reads
  it as before. Without it, the English is the rule's default message (`Use
  80 characters or fewer.`).
- **The description** keeps every message in English (`messages`) and lists
  the keys by rule in `messageKeys`
  (`{ maxLength: "app.fields.companyTooLong", required: "app.fields.companyNeeded" }`);
  a field that names no key has no `messageKeys`.
- **The `400`** names, for every wrong field, the rule it broke and the
  rule's values, and the key when the app named one:

  ```json
  { "name": "company", "message": "Use 80 characters or fewer.", "keyword": "maxLength", "key": "app.fields.companyTooLong", "params": { "limit": 80 } }
  ```

  | `keyword` | When | `params` |
  |---|---|---|
  | `required` | empty, or a required checkbox not checked | none |
  | `type` | not the field's type or format, or not one of its options | none |
  | `minLength`, `maxLength` | a text too short or too long | `{ limit }`, in characters |
  | `pattern` | a text that does not match `pattern` | none |
  | `min`, `max` | a number or date out of range | `{ limit }`: a number, or the date as `YYYY-MM-DD` |
  | `step` | a number off its step | `{ step, base }`: the step, and the `min` it counts from (`0` without one) |
  | `unique` | another user has the value | none |
  | `readOnly` | a profile save changes a field the profile only shows | none |
  | `schema` | the field's own `schema` refused it (its first issue's message) | none |

  A field that names no key still carries `keyword` and `params`, so a client
  can word the default rules from its own catalogue.
- **Translating it**: @bunnery/ui's sign-in pages look the key up in the
  language they show, with the rule's values as arguments
  (`"app.fields.companyTooLong": "{limit} caractères au plus."`), and show the
  English where the language has no text for it. The keys are given to
  `authUi()`'s `messages` beside the pages' own.

## @bunnery/security and @bunnery/cache

`@bunnery/auth/security` puts better-auth beside
[@bunnery/security](../security/README.md) and
[@bunnery/cache](../cache/README.md). Nothing in it imports either at load:
`authSignInProfiles` requires @bunnery/security and `authRateLimitStorage`
@bunnery/cache when called (a `ConfigError` naming the package when it is not
installed), and its types are @bunnery/auth's own, shaped as theirs.

**The security API's operator and step-up.** `authOperator(auth)` is
`createSecurityApi`'s `authenticate`: the session's user is the operator
(`id` the user id, `name` the user's name or e-mail address, `sessionId` the
session id, never its token), and a request without a session is `null`.
`sessionStepUp(auth, { maxAge, challenge })` is its `stepUp`: `verify` holds
when the request carries the operator's session (the same session when the
operator names one) created within `maxAge`; an older one is answered
`401` with `challenge`'s URL, where the app signs the user in again, which
makes a new session. A session the admin plugin made to impersonate the
operator (`impersonatedBy` set) does not pass, however fresh: the admin
proved their own credentials, not the operator's. `allowImpersonation: true`
lets it pass by `maxAge` like any other session.

**Other operators by name.** `authOperatorNames(auth)` is
`createSecurityApi`'s `operatorNames`: the security UI then shows who made
a change, opened or decided an approval, or wrote an audit entry by name,
not by user id. Each lookup is one query of better-auth's adapter (`id in`
the ids asked); a user is named by the same rule as `authOperator`'s
operator, the user's name, else their e-mail address, so a user without a
name is shown by their e-mail address to every operator who may read
names (`operators:read`, every built-in role). Pass both helpers the same
`name` option, for example `{ name: (user) => user.name }` to never show an
address; an id with no user, or no name, is shown as the id.

```ts
import { authOperator, authOperatorNames } from "@bunnery/auth/security";

createSecurityApi({
  store,
  authenticate: authOperator(auth),
  operatorNames: authOperatorNames(auth),
  owners: [adminUserId],
  // …
});
```

**Impersonation and two-person approval.** On a session the admin plugin
made to impersonate the operator, `authOperator` and
`authorizeSecurityApi`'s `authenticate` both add `realActor`: the
admin's user id, and their name by the same rule as the operator's (left out
when the admin's user is not found; looked up only on such a session, so an
ordinary request costs nothing more). @bunnery/security 3.4.0 records it on every
audit entry and approval made with the request, refuses an approval decided
by anyone who took part in proposing it (so an admin cannot propose as
themselves and approve while impersonating, or the reverse, or impersonate
two operators), and limits such requests with `onBehalfOf`. After
`stop-impersonating` the approval still names the admin: it was recorded
when it opened. **A chain hides the first admin**: when one admin may
impersonate another (`allowImpersonatingAdmins: true`, a role granting
`impersonate-admins`, or an `adminUserIds` entry, which holds every
permission), admin X impersonating admin Y and then a user leaves
`impersonatedBy` set to Y, so `realActor` names Y and the check cannot see
X. @bunnery/auth warns about that at mount (`impersonation-chain`, below).

```ts
import { authOperator, sessionStepUp } from "@bunnery/auth/security";
import { createSecurityApi } from "@bunnery/security/control";

const api = createSecurityApi({
  store,
  authenticate: authOperator(auth),
  owners: [adminUserId],
  stepUp: sessionStepUp(auth, { maxAge: "10m", challenge: "/security/step-up" }),
  signing,
  audit,
  basePath: "/admin/security-api",
});
app.use(api.basePath, api.router);
```

**Which factors made the session.** By default step-up rests on the
session's age alone: better-auth 1.7 records nothing on a session about how
it was made (a session from a two-factor sign-in has the same fields as a
password one). Add `sessionFactors()` to the app's better-auth `plugins` and
each new session records the factors that made it, in the session field
`authFactors` (a string array). `sessionStepUp`'s `factors` then requires
them:

```ts
import { betterAuth } from "better-auth";
import { twoFactor } from "better-auth/plugins";
import { sessionFactors, sessionStepUp } from "@bunnery/auth/security";

const auth = betterAuth({ /* … */ plugins: [twoFactor(), sessionFactors()] });

// createSecurityApi({ ..., stepUp })
const stepUp = sessionStepUp(auth, {
  maxAge: "10m",
  // a password and a TOTP code, or a passkey
  factors: [["password", "totp"], "passkey"],
  challenge: () => "/sign-in?step-up=1",
});
```

Any one entry passing is enough: a factor (`"passkey"`) needs that factor,
an array (`["password", "totp"]`) needs all of its factors. So `factors` is
a list of alternatives, and "all of" is an array inside it: to require a
password **and** a TOTP code, write `factors: [["password", "totp"]]`.
`factors: ["password", "totp"]` is two alternatives, and a session made
with the password alone passes it. A session with
nothing recorded fails (one made before the plugin was added, say, or an
admin's impersonation session, even with `allowImpersonation`), and
`factors` without the plugin in `plugins` is a `ConfigError` at start-up.
The plugin adds one column to the session table: run your migration, or
`syncSchema` with `./sql`, after adding it.

| The sign-in | Records |
|---|---|
| e-mail, username or phone-number and password; sign-up; change-password with `revokeOtherSessions` | `password` |
| a password sign-in finished with two-factor's TOTP, OTP or a backup code | `password` and `totp`, `otp` or `backup-code` |
| the first TOTP code while signed in, which turns two-factor on | `totp` |
| a passkey (`@better-auth/passkey`) | `passkey` |
| a social or generic OAuth provider | `social` |
| a magic link, an e-mail OTP, an SMS code | `magic-link`, `email-otp`, `phone-otp` |
| anything else: verify-email's automatic sign-in, anonymous, admin impersonation, a passkey registration that makes a session, two-factor's disable, a session made outside a request | nothing |

A sign-in of your own maps its endpoint with `resolve`:
`sessionFactors({ resolve: (ctx) => ctx.path === "/sign-in/badge" ? ["passkey"] : undefined })`
(`undefined` falls back to the table above). The field cannot be set by a
client: `/update-session` and `auth.api.updateSession` refuse it.

A session never gains a factor: a code verified while signed in makes no new
session. So a user who signed in with a password alone meets a TOTP
requirement by signing in again, password then code, at `challenge`'s URL.

**The step-up page.** `challenge`'s URL is a page where the operator signs
in again, usually opened in a popup that shares the signed-in tab's
cookies. `challenge` is that URL as a string, or a function answering one
per request; it has no default. @bunnery/ui's security UI serves such a page
(`securityUi({ stepUp: { endpoint } })`, at `ui.stepUpUrl`), over the
routes `stepUpHandler(auth)` mounts:

```ts
import { DEFAULT_CLIENT_IP_HEADER } from "@bunnery/auth";
import { sessionStepUp, stepUpHandler } from "@bunnery/auth/security";
import { securityStepUpUrl, securityUi } from "@bunnery/ui/security";

// mountAuth's clientIpHeader (here its default), so better-auth's limiter counts each client apart
const stepUp = stepUpHandler(auth, { clientIpHeader: DEFAULT_CLIENT_IP_HEADER }); // basePath "/api/auth-step-up"
app.use(stepUp.basePath, stepUp.router);

// bun-ui's security UI at /security: its step-up page's address, known before the UI is made
const api = createSecurityApi({
  // ...
  stepUp: sessionStepUp(auth, { maxAge: "10m", factors: [["password", "totp"]], challenge: securityStepUpUrl("/security") }),
});
const ui = securityUi({ api, basePath: "/security", stepUp: { endpoint: stepUp.basePath } }); // ui.stepUpUrl: the same
```

The same page also serves on @bunnery/ui's sign-in pages, as
"Confirm it's you" at `/confirm`
(`authUi({ auth, stepUp: { endpoint: stepUp.basePath } })`). Opened with a
`returnTo`, it makes the session fresh in place and goes back; opened
without one, it is a step-up popup like the security UI's, so a challenge
may name it instead, in the sign-in pages' look:
`sessionStepUp(auth, { challenge: ui.links.confirm })`, with `ui` what
`authUi()` returned (or `authUiLinks().confirm` before it is made)
([Confirm it's you](../ui/README.md#confirm-its-you)).

| Route (under `basePath`) | Body | Answer |
|---|---|---|
| `GET /state` | | `{ user: { id, email, name }, twoFactor, methods }`: who is signed in, and the second factors this handler can verify for them (`["totp"]`, or `[]`) |
| `POST /password` | `{ password }` | `{ next: "totp", methods }` while a code is due; `{ ok: true }` for a user without two-factor |
| `POST /totp` | `{ code }` | `{ ok: true }`: the new session's cookie is set |

Refusals are `application/problem+json` (`type: "urn:bun-auth:error:<code>"`):

| Code | Status | When |
|---|---|---|
| `UNAUTHORIZED` | 401 | no session: a step-up is for the signed-in user |
| `INVALID_CREDENTIALS` | 401 | a wrong password |
| `INVALID_CODE` | 401 | a wrong or expired code |
| `CHALLENGE_EXPIRED` | 401 | a code with no password step waiting, or one older than two-factor's cookie (10 minutes by default): the password again |
| `DIFFERENT_USER` | 403 | the code finished another user's sign-in: that session is revoked, nothing is set |
| `FORBIDDEN_ORIGIN` | 403 | a `POST` without an `Origin`, or from one not trusted |
| `UNSUPPORTED_MEDIA_TYPE` | 415 | a `POST` that is not `application/json` |
| `SECOND_FACTOR_NOT_SET_UP` | 422 | `secondFactor: "required"` and the user has no TOTP (the session the password made is revoked), or the user's only second factor is one this handler does not verify yet |
| `TOO_MANY_ATTEMPTS` | 429 | too many codes for one password step: the password again |
| `ACCOUNT_LOCKED` | 429 | two-factor's account lockout after too many wrong codes |
| `TOO_MANY_REQUESTS` | 429 | better-auth's rate limiter (`Retry-After` passed on) |

A better-auth answer none of those covers (a `5xx`) goes to the app's error
handlers. Its options:

| Option | Default | |
|---|---|---|
| `basePath` | `"/api/auth-step-up"` | where `router` is mounted; not the root, and not at or under better-auth's base path, which its mount answers whole |
| `revokePrevious` | `true` | revoke the session the request came with once the new one is made, so the replaced cookie cannot be replayed |
| `secondFactor` | `"when-enabled"` | for a user without two-factor, `"when-enabled"` completes with the password alone (as a sign-in would; `factors` still decides), `"required"` refuses |
| `trustedOrigins` | better-auth's own | the origins a `POST` may come from besides the request's own; given, it replaces better-auth's |
| `clientIpHeader` | `x-bun-auth-client-ip` | the header it sets to the client's address on its calls to better-auth (a client's copy is replaced); `mountAuth`'s option, so give both the same value, the one named in `advanced.ipAddress.ipAddressHeaders` |
| `logger` | @bunnery/common's console logger | where a better-auth answer it hands to the error handlers is logged |

What it does that a hand-written page has to get right, all measured on
better-auth 1.7.27 (bunnery/bunnery#937):

- **The password step forwards none of the session's cookies.** When a
  password still needs its code, better-auth answers by expiring the
  session cookie. Passed on, that signs the tab that asked out before the
  code is in: its next request is a `401`, and the change is never retried.
  Only the two-factor cookie is forwarded.
- **The code goes to better-auth without the session's cookies.** Given a
  session, better-auth checks the code against it and makes no new one, so
  the old session stays too old. Without them it makes a new session
  (`password` and `totp` with `sessionFactors()`), whose cookie replaces the
  old one; the old session is revoked (`revokePrevious`). The
  `dont_remember` cookie does go, so a session signed in without "remember
  me" stays a browser-session cookie after the step-up (left out, it became
  a 7-day one).
- **The signed-in user only.** The password is checked against the
  session's own e-mail address (there is no e-mail field), and a code that
  finishes another user's sign-in (a two-factor cookie they left in the
  browser) is refused, its session revoked.
- **No device trust.** `trust_device` is neither sent nor set: a trusted
  device skips the code, and its session would record `password` alone.
- **better-auth's own routes.** It calls `/sign-in/email` and
  `/two-factor/verify-totp` through `auth.handler`, so better-auth's rate
  limiter (which `auth.api` calls skip), its origin check, its hooks and
  `sessionFactors()` apply as to any sign-in. The client's address goes in
  the `clientIpHeader` header, as `mountAuth` sends it, so the limiter
  counts each client's attempts apart; with a header of the app's own,
  give it to both (set on `mountAuth` alone, every step-up shares one
  limit).
- **Login CSRF.** A `POST` must be JSON, from the request's own origin or a
  trusted one.

Password and TOTP only, for now: OTP, backup codes and passkeys have no
route yet, and neither `./serve`'s `withAuth` nor @bunnery/nest's `AuthModule`
mounts it: under Nest, mount the router on @bunnery/nest's adapter,
`app.getHttpAdapter().use(stepUp.basePath, stepUp.router)`.

> **A device trusted for two-factor skips the code.** better-auth's
> `trustDevice` lets a later sign-in on that device pass with the password
> alone, and the session records `password` only. An operator signing in
> there can never meet a `totp` requirement. Where step-up asks for a second
> factor, don't offer "trust this device" to operators.

**The idle timeout.** @bunnery/security signs out an operator who leaves the
security admin unattended, or locks their screen, once an admin turns its
idle timeout on (or `sessions.maxIdle` does). It owns no sign-ins, so the
host ends the session and checks the unlock: `authSessions(auth)` is
`createSecurityApi`'s `sessions` hooks for better-auth (`end`, `factors` and
`verify`; its type is `AuthSessions`).

```ts
import { authOperator, authSessions } from "@bunnery/auth/security";

const api = createSecurityApi({
  // ...
  authenticate: authOperator(auth),
  sessions: { ...authSessions(auth), maxIdle: "15m" }, // maxIdle: an optional ceiling
});
```

- **`end`** deletes the operator's better-auth session by its id, so they
  are signed out of every page of the app that shares it, not only the
  security admin. When a request found the session expired (or `POST
  /session/end` asked), it also runs better-auth's own `/sign-out` and passes
  the cookies it clears on to the answer. That matters with
  better-auth's cookie cache on: the deleted session stays readable from its
  cookie until the cache expires, so a sign-in page would send the person
  straight back. A request carrying another person's session never has its
  cookies cleared. An expiry the server finds on its own (a closed laptop)
  has no request: the session is deleted, and with the cookie cache on the
  app's other pages may accept the cookie until the cache expires (5 minutes
  by default), while @bunnery/security refuses it.
- **`factors`** is what the account can unlock with: `password` when it has
  one, `totp` when two-factor is on with a **verified** authenticator
  (better-auth's `twoFactor()` plugin). An authenticator still being set up
  does not count: a right code for it would finish setting it up, not
  unlock. An account with neither (a social sign-in) is signed out instead
  of locked, and so is a session someone else acts through (`realActor`,
  admin impersonation): only the account's owner knows its secrets.
- **`verify`** checks the password with `auth.api.verifyPassword` and the
  code with `auth.api.verifyTOTP`, on the request's own session of the
  operator's, read from better-auth's store rather than its cookie cache:
  every one given must be right. It makes no session and records
  no factor, so unlocking is not a step-up. Only the session's own cookies
  are sent, so a two-factor cookie a pending sign-in left in the browser can
  never be finished by an unlock. better-auth accepts a code again within its
  window and does not limit these calls: @bunnery/security counts the tries (five)
  and uses each code once.

The security UI follows it with no more setup: its Sessions screen turns
the timeout on, its warning, lock screen and signed-out screen read the
control plane's `GET /session` (how long the timeout is, `idle.timeoutMs`,
and how much is left), and its lock screen's **Unlock** reaches `verify`.
[`examples/auth/04-security/idle-timeout.ts`](https://github.com/bunnery/bunnery/tree/develop/examples/auth/04-security/idle-timeout.ts)
runs it end to end: locked, unlocked with the password, then signed out with
the better-auth session deleted and its cookies cleared.

**Sign-in protection.** `authSignInProfiles(auth)` marks better-auth's
sign-in routes with @bunnery/security's route profiles, so its login defences
(per attempted username, device cookies, credential stuffing, password
spraying) count better-auth's sign-ins:

| Route (under the base path) | Profile | `identify()` gives |
|---|---|---|
| `/sign-in/email`, `/sign-in/username`, `/sign-in/phone-number` | `login` | `username`: the body's `username`, else `email`, else `phoneNumber` |
| `/two-factor/verify-totp`, `/two-factor/verify-otp`, `/two-factor/verify-backup-code` | `mfa` | the same, when the body has one |
| `/email-otp/send-verification-otp`, `/phone-number/send-otp` | `otp` | `destination`: the body's `email`, else `phoneNumber` |
| `/request-password-reset` | `reset` | `destination`: the body's `email` |

Only the routes the instance serves (its plugins) are marked; `routes` adds,
changes or removes one (`{ "/phone-number/request-password-reset": "reset", "/sign-in/username": false }`),
and `basePath` follows `mountAuth`'s. It returns `{ router, identify, routes }`:
mount `router` on the router @bunnery/security is installed on (marker routes that
only call `next()`, so better-auth still answers; they are hidden, like a
route given `.describe({ hidden: true })`, so the app's OpenAPI document and
a typed client generated from it leave them out), and give `identify` to
`createSecurity`. It reads the body through `req.webRequest()`, so
better-auth still gets it. better-auth answers a wrong password and a missing
account alike (`401`), which @bunnery/security counts as a failure with nothing
more.

```ts
import { authSignInProfiles } from "@bunnery/auth/security";

const signIn = authSignInProfiles(auth);
const security = createSecurity<BunRequest>({
  policy,
  secret: process.env.SECURITY_SECRET,
  identify: async (req) => ({ ...(await signIn.identify(req)) }),
});
await installSecurity(app, security);
app.use(signIn.router);
mountAuth(app, auth);
```

With encrypted sign-ins, `identify` must read the opened body: register
`encryptedRoute()` on better-auth's base path **before** `installSecurity()`,
not in `mountAuth`'s `before`. The early stage (the limits keyed on the
address alone) still runs before the body is read, so a flood is refused
before it costs a decryption; the route stage, with `identify` and the limits
keyed on the username, runs after it. Run after the `encryptedRoute()`,
`identify` finds no username and those limits do not count the attempt:
@bunnery/auth then warns, once (`sealed-sign-in`).

```ts
app.use("/api/auth", encryptedRoute(decryptor, { replay: { store } }));
await installSecurity(app, security);
app.use(signIn.router);
mountAuth(app, auth);
```

Under Nest, @bunnery/nest's `AuthModule` runs `SecurityModule`'s route stage
on better-auth's routes itself, after its `before` and `encrypted` (so
`identify` reads the opened body) and ahead of better-auth: give
`identify` to `SecurityModule.forRoot()` and mount `signIn.router` on the
adapter (@bunnery/nest's README, `AuthModule`).

`stepUpHandler`'s routes and the security API's `POST /session/unlock`
(`authSessions`) carry a password or a code too, and take the same
`encryptedRoute()` ahead of them: `app.use(stepUp.basePath, open)` before
`app.use(stepUp.basePath, stepUp.router)`, and
``app.use(`${api.basePath}/session/unlock`, open)`` before
`app.use(api.basePath, api.router)`. Their callers must then encrypt those
requests.

With @bunnery/security installed it owns rate limits: set better-auth's
`rateLimit: { enabled: false }` (@bunnery/auth warns when both count a request,
and never changes the setting itself).

**better-auth's limiter on @bunnery/cache.** Without @bunnery/security,
`authRateLimitStorage(cache)` is better-auth's `rateLimit.customStorage` on a
@bunnery/cache `Cache`, so the count holds across every process and instance on
the cache's backend instead of one process's memory:

```ts
import { createCache, redisDriver } from "@bunnery/cache";
import { authRateLimitStorage } from "@bunnery/auth/security";

const cache = createCache({ driver: redisDriver({ url: process.env.REDIS_URL }) });
export const auth = betterAuth({
  rateLimit: { enabled: true, customStorage: authRateLimitStorage(cache) },
});
```

- Each request is one atomic increment of a counter per key and window
  (@bunnery/cache's `cacheThrottleStore`), so a cache whose driver cannot count
  atomically is refused with a `ConfigError`.
- Windows are fixed and aligned to the clock, where better-auth's memory
  store starts one at a key's first request; processes sharing a backend need
  synchronised clocks. A refused request is counted too.
- The counters live in the cache's `bun-auth-rate-limit` namespace
  (`namespace` changes it); `expiryMargin` is `cacheThrottleStore`'s.
- A failed increment throws, and better-auth answers the request with its
  error.

## DPoP proofs: one replay store

A DPoP proof (RFC 9449) is good for one request: the server keeps each
proof's id once it has accepted it, and refuses a copy. better-auth checks
proofs itself (`verifyDpopProof` and `enforceDpopBinding` in
`@better-auth/core/oauth2`), with a `replayStore` of its own shape.
`dpopReplayStore(store)` makes that store out of @bunnery/signatures'
replay stores, so a better-auth resource server and your own signature and
DPoP checks keep used proofs in one place:

```ts
import { createCache, redisDriver } from "@bunnery/cache";
import { dpopReplayStore } from "@bunnery/auth";
import { replayStore } from "@bunnery/signatures/server";
import { verifyDpopProof } from "@better-auth/core/oauth2";

const cache = createCache({ driver: redisDriver({ url: process.env.REDIS_URL }) });
const replay = replayStore(cache);             // your own checks claim ids here too

const proof = await verifyDpopProof({
  proofJwt: request.headers.get("dpop") ?? "",
  method: request.method,
  url: request.url,
  replayStore: dpopReplayStore(replay),
});
```

- **Any store with `claim(id, ttlMs)`** works: @bunnery/signatures'
  `replayStore(cache)`, shared by every process on the same @bunnery/cache
  backend, or `memoryReplayStore()` for one process; @bunnery/encryption's
  stores have the same shape. Anything else is a `TypeError`.
- **Each proof is claimed once**, under `dpop:better-auth:` and better-auth's
  key for it (a hash of the proof's key thumbprint, method, URL and `jti`),
  until the proof's expiry as better-auth works it out, measured on
  better-auth's own clock. A copy is refused with better-auth's
  `invalid_dpop_proof` error. A proof whose window has already closed is
  held for one second.
- **Your own checks' ids never meet better-auth's**: they use their own
  kinds (`dpop:<client>:…`, `sig:…`), and better-auth's keys all start with
  `dpop:better-auth:`.
- **A store that fails** (its backend down, a full memory store) makes
  better-auth's check reject with the store's error: the proof is refused,
  never let through unchecked. Answer that as a server error the client
  may retry, not as a bad proof.

It needs `@bunnery/signatures` only for the store you pass, and imports
nothing of it.

## Warnings

Each is logged at most once per mount (for `describeAuth`, once per instance), with a `warning` field naming it:

| `warning` | When |
|---|---|
| `error-handling` | `onAPIError.throw` is not `true`. At mount. |
| `client-address` | better-auth reads the client's address from a header other than @bunnery/auth's (its default `x-forwarded-for` included), and IP tracking is on. At mount. |
| `body-bytes` | The adapter reads bodies without keeping their bytes (`retainBuffer: false` without `deferBody`): at mount for `mountAuth` on an adapter, else at the first request whose body arrives rebuilt from its parsed value. |
| `impersonation-chain` | The admin plugin lets an admin impersonate another admin (`allowImpersonatingAdmins: true`, a role granting `impersonate-admins`, or `adminUserIds` set), so a chained impersonation names only the last admin as `authOperator`'s `realActor`. At mount. |
| `sealed-sign-in` | `authSignInProfiles`' `identify()` read a sign-in whose body was still encrypted (an `encryptedRoute()` in `before`, after @bunnery/security's route stage), so the limits keyed on the username did not count it. At the first such request. |
| `account-enumeration` | `describeAuth`: sign-up is on and e-mail verification is not required, so signing up with an address in use answers that it is taken. |
| `error-page` | `describeAuth`: `onAPIError.errorURL` is not set, so a failed social sign-in or an expired link lands on better-auth's own page. |
| `reset-without-sender` | `describeAuth`: e-mail and password is on without `sendResetPassword`, so no password can be reset. |
| `change-email-without-sender` | `describeAuth`: `user.changeEmail` is on without `emailVerification.sendVerificationEmail`, so better-auth refuses every change of address (the account page leaves it out), or, with `updateEmailWithoutVerification`, every change of a confirmed one (the page says it cannot). |
| `field-without-placeholder` | `describeAuth`: a sign-up or profile field has no example to show (once per field). |
| `unvalidated-field` | `describeAuth`: a field of `user.additionalFields` has no validator, so better-auth stores any value for it (once per field). |
| `rate-limit` | better-auth's own limiter is on (`rateLimit.enabled`, or production by default) and a limit of @bunnery/security (a declared limit, a preset, a route profile's, the login defences), or a @bunnery/common `throttle()` ahead of the mount, also counted the request: a sign-in is counted twice by two rules. At the first such request. |
| `double-captcha` | better-auth's `captcha` plugin and a CAPTCHA rule of @bunnery/security both verified a sign-in's token: @bunnery/security verified it, then the plugin refused it (`VERIFICATION_FAILED`), since a token is good once. The fields name the `path` and the @bunnery/security `rule`. Keep one of them on those routes. Once per path, at its first such request. |

For `rate-limit`, @bunnery/auth loads @bunnery/security lazily, only when better-auth's
limiter is on, and only to ask whether one of its limits counted the request
(`requestSecurity(req).counted`), under `installSecurity` on @bunnery/common or
`withSecurity` around `withAuth` on a plain `Bun.serve`; an app without
@bunnery/security loads nothing.
@bunnery/security without a limit on better-auth's routes (its limit presets off,
say, and only bans, honeypots and request rules in use) draws no warning.
@bunnery/security 3.4.0 and older do not say whether they counted a request, so there
the warning is logged for any request they saw. @bunnery/auth never turns either
limiter off.

For `double-captcha`, it loads @bunnery/security only when the instance has
better-auth's `captcha` plugin, and asks only after better-auth refused a
request with `403` (`requestSecurity(req).captcha`, @bunnery/security 4.4.0
or later). The plugin always asks, on its fixed endpoints; @bunnery/security's
CAPTCHA rules can ask only after failed sign-ins, offer several providers and
a fallback, and count passes and failures. `authSignInProfiles(auth)` marks
better-auth's sign-in and password-reset routes with the `login` and `reset`
profiles (sign-up too with `routes: { "/sign-up/email": "signup" }`) and
reads the attempted username, so a rule with
`profile: "login"` (`require: { afterFailures: 3, by: "username" }`
included) works on better-auth with no other change. Both read the token from
the `x-captcha-response` header, so a better-auth client that sends it keeps
working when the app moves from the plugin to @bunnery/security.

## Errors

- With `onAPIError: { throw: true }`, an internal error of better-auth's
  reaches the app's error handlers (`next(error)`), and `withAuth`'s promise
  rejects with it.
- Without it, better-auth answers an empty `500` and prints the error to the
  console itself. @bunnery/auth sends that answer and logs an `error` record
  (`status`, `method`, `path`) to its logger, so it is not lost.
- An option that is invalid, or a value that is not a better-auth instance,
  throws @bunnery/common's `ConfigError` when the mount is made.

## Telemetry

better-auth's telemetry (`@better-auth/telemetry`, a hard dependency of
better-auth) is off by default, and even enabled sends nothing until
`BETTER_AUTH_TELEMETRY_ENDPOINT` is set. It is enabled only by
`telemetry: { enabled: true }` or `BETTER_AUTH_TELEMETRY=1`, never under a test
runner, and its endpoint is empty by default (measured on better-auth 1.7).
@bunnery/auth changes nothing there.

## Testing

```bash
bun run check          # bun check
bun run lint           # bun lint
bun run format:check   # bun fmt --check
bun run test           # type-check the tests, then run them in parallel
bun run test:seeded    # the order check: the files shuffled with a seed, serially
bun run check:client   # the ./client tests' route map is what better-auth generates today
```

`bun run test` runs each file in a fresh global (`--parallel` implies
`--isolate`), so it cannot see one file leaking state into another.
`bun run test:seeded` (`scripts/test-seeded.ts`) is the check for that: it
type-checks once, then runs every test file in one serial
`bun test --randomize --seed=N`, except better-auth's conformance kit
(below), which it runs afterwards in file order. It prints the seed it
picked; `bun run test:seeded --seed N` reproduces a run. The database URLs
below are passed through, so with them set the database suites take part in
both runs.

`./client`'s tests are typed by a map generated from the tests' own instance
(`scripts/client/routes-openapi.ts`, written to
`__tests__/client/routes.gen.ts`). A better-auth upgrade that changes a route
makes it stale: `bun run gen:client` rewrites it.

`./sql`'s suites run better-auth's own adapter conformance kit
(`@better-auth/test-utils/adapter`) and a real `betterAuth()` on SQLite and on
each server whose URL is set: `BUN_AUTH_TEST_{POSTGRES,MYSQL,MARIADB}_URL`,
falling back to @bunnery/jobs' `BUN_JOBS_TEST_*_URL` (`bun
scripts/setup-databases.ts --print-env`). An unset URL skips visibly; a set
URL whose server cannot be reached fails. Each run's tables have a prefix of
their own and are dropped by name. The kit depends on test order (each group
of its cases sets up what the next relies on), so shuffled it fails on every
engine, and on better-auth's own memory adapter too: `test:seeded` leaves
`__tests__/sql/conformance.*` out of its shuffled run and runs them in file
order. The kit's order dependence is reported upstream as
[better-auth/better-auth#13111](https://github.com/better-auth/better-auth/issues/13111).

The other tests run a real `betterAuth()` on better-auth's memory adapter, mounted
on @bunnery/common's adapter under its default body options, `deferBody` and
`retainBuffer: false`, and on a plain `Bun.serve`. `bun
scripts/consumer-check.ts packages/auth` from the repository root checks
the packed package as a consumer sees it.

## License

MIT
