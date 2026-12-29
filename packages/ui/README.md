# @bunnery/ui

> Formerly `@kingsleyweb/bun-ui` (3.x and earlier).

The guides, a quick start and the reference are on
[the documentation site](https://bunnery.kingsleyweb.net/ui/).

Every bunnery browser UI in one package, each behind its own subpath. A UI is
a React app prebuilt into `dist/<ui>/` and served by a @bunnery/common router you
mount on any @bunnery/common `BunHttpAdapter`, `BunRouter` or @bunnery/nest's
`BunHttpAdapter`: hash-named immutable assets, computed Subresource Integrity
and a strict Content-Security-Policy. React and TanStack Query are bundled, so
the host installs neither and has no build step.

| Subpath | What | Needs |
|---|---|---|
| `@bunnery/ui/jobs` | `jobsUi()`: the management UI for the `@bunnery/jobs` management API. [Guide](guides/jobs.md) | `@bunnery/jobs` |
| `@bunnery/ui/jobs/browser` | the jobs UI's browser-safe config contract (`JobsUiConfig`, `JOBS_UI_CONFIG_ELEMENT_ID`, …) | nothing |
| `@bunnery/ui/jobs/mount`, `/jobs/mount.css` | `mountJobsUi()`: the jobs UI in your own page's layout, prebuilt with React bundled in ([Mounting a UI in your page](#mounting-a-ui-in-your-page)) | nothing |
| `@bunnery/ui/jobs/embed` | `<JobsConsole>`: the same jobs UI as a React component your own React 19 app renders, with your React; links the same `/jobs/mount.css` ([With your own React](#with-your-own-react-jobsembed-and-securityembed)) | `react`, `react-dom` 19, `@tanstack/react-query` 5, `@bunnery/client`, `@bunnery/jobs` (optional peers, this entry only) |
| `@bunnery/ui/security` | `securityUi()`: the management UI for `@bunnery/security`'s control plane, and `securityStepUpUrl(basePath)`, its step-up page's address before the UI is made. [Guide](guides/security.md) | `@bunnery/security` |
| `@bunnery/ui/security/browser` | the security UI's browser-safe config contract (`SecurityUiConfig`, `SECURITY_UI_CONFIG_ELEMENT_ID`, …), and `securityStepUpUrl(basePath)` for a host's browser code | nothing |
| `@bunnery/ui/security/mount`, `/security/mount.css` | `mountSecurityUi()`: the security UI in your own page's layout, prebuilt with React bundled in ([Mounting a UI in your page](#mounting-a-ui-in-your-page)) | nothing |
| `@bunnery/ui/security/embed` | `<SecurityConsole>`: the same security UI as a React component your own React 19 app renders, with your React; links the same `/security/mount.css` ([With your own React](#with-your-own-react-jobsembed-and-securityembed)) | `react`, `react-dom` 19, `@tanstack/react-query` 5, `@bunnery/client`, `@bunnery/security` (optional peers, this entry only) |
| `@bunnery/ui/idle/mount`, `/idle/mount.css` | `mountIdleTimeout()`: `@bunnery/security`'s idle timeout over your own app (the warning popup, the lock screen, the signed-out screen), prebuilt with React bundled in ([The idle timeout over your own app](#the-idle-timeout-over-your-own-app-idlemount)) | `@bunnery/security`'s control plane on your server |
| `@bunnery/ui/idle/embed` | `<IdleTimeout>` and `useIdleTimeout()`: the same idle timeout as a React component your own React 19 app renders, with your React; links the same `/idle/mount.css` ([With your own React](#with-your-own-react-idleembed)) | `react` and `react-dom` 19 (optional peers, this entry only) |
| `@bunnery/ui/docs` | `docsUi()`: a self-hosted viewer for one OpenAPI 3.1 or AsyncAPI 3.0 document. [Guide](guides/docs.md) | nothing |
| `@bunnery/ui/docs/browser` | the docs viewer's browser-safe config contract and the `unauthorized` helpers | nothing |
| `@bunnery/ui/docs/mount`, `/docs/mount.css` | `mountDocsUi()`: the docs viewer in your own page's layout, prebuilt with React bundled in ([Mounting a UI in your page](#mounting-a-ui-in-your-page)) | nothing |
| `@bunnery/ui/docs/hosted` | what @bunnery/common's `docsRouter` `"self-hosted"` viewer loads to serve the viewer itself | nothing |
| `@bunnery/ui/docs/embed`, `/docs/embed/{routing,router,context,permissions,client,errors,unauthorized}` | the viewer's screens as source, for a React app that bundles them into its own UI | the host's `react`, `react-dom` and `@tanstack/react-query` |
| `@bunnery/ui/auth` | `authUi()`: sign-in pages for your own better-auth instance, and `authUiLinks()`, their addresses ([Sign-in pages](#sign-in-pages-auth)). [Guide](guides/auth.md) | `@bunnery/auth` and `better-auth` |
| `@bunnery/ui/auth/browser` | the sign-in pages' browser-safe contract: `AuthUiConfig`, `isAuthUiDescription`, `checkField`, `safeReturnTo`, and their text's keys (`AuthUiMessageKey`, `AuthUiText`, `checkMessages`) | nothing |
| `@bunnery/ui` | what every UI shares, browser-safe: `UiTheme`, the `unauthorized` option's types and defaults, `ASSET_CACHE_CONTROL` | nothing |

Each UI's domain package is an **optional** peer that only its own subpath
needs: install `@bunnery/jobs` to use `/jobs`. An app that mounts one
UI never loads another's code or bundle.

## Contents

- [Install](#install)
- [The jobs UI: `/jobs`](#the-jobs-ui-jobs)
- [The security UI: `/security`](#the-security-ui-security)
- [The docs viewer: `/docs`](#the-docs-viewer-docs)
- [Serving the viewer from `docsRouter`: `/docs/hosted`](#serving-the-viewer-from-docsrouter-docshosted)
- [Embedding the docs screens: `/docs/embed`](#embedding-the-docs-screens-docsembed)
- [Sign-in pages: `/auth`](#sign-in-pages-auth)
- [The browser entries](#the-browser-entries)
- [Options every UI takes](#options-every-ui-takes)
- [Authorization and sign-in redirects](#authorization-and-sign-in-redirects)
- [Colour themes](#colour-themes)
- [Layout](#layout)
- [Language and direction](#language-and-direction)
- [Frame and sections](#frame-and-sections)
- [Forms](#forms)
- [The mount stylesheet](#the-mount-stylesheet)
- [Mounting a UI in your page](#mounting-a-ui-in-your-page)
- [The idle timeout over your own app: `/idle/mount`](#the-idle-timeout-over-your-own-app-idlemount)
- [What a UI serves](#what-a-ui-serves)
- [Tree-shaking](#tree-shaking)
- [Troubleshooting](#troubleshooting)
- [Guides and examples](#guides-and-examples)

## Install

```bash
bun add @bunnery/ui                              # for /docs
bun add @bunnery/ui @bunnery/jobs       # for /jobs
bun add @bunnery/ui @bunnery/security   # for /security
bun add @bunnery/ui @bunnery/auth       # for /auth, beside your better-auth
```

Requires Bun >= 1.4.2. `@bunnery/common` and `@bunnery/contract`
(the browser-safe core @bunnery/common is built on) are dependencies and are
installed with it; `@bunnery/jobs`, `@bunnery/security`, `@bunnery/auth`
and `better-auth` (>= 1.7.8), and `@types/bun` (>= 1.4.2) are optional peers, and so is
`@bunnery/encryption`, for a mounted UI's
[`encryptor`](#mounting-a-ui-in-your-page) and a served UI's
[`encryption`](#encrypting-a-served-pages-requests) (a served page loads it
only with that option).
Bun runs the shipped TypeScript source in `lib/`; your type
checker reads the built declarations in `dts/`, which describe `lib/` only,
so no React or TanStack type reaches your project.

## The jobs UI: `/jobs`

A management UI and API documentation viewer for the @bunnery/jobs management API
(`createJobsApi`). It holds no data and no secrets of its own: everything it
shows comes from the API, through the API's own `authorize`.

```ts
import { BunHttpAdapter } from "@bunnery/common";
import { createJobsApi } from "@bunnery/jobs";
import { jobsUi } from "@bunnery/ui/jobs";

const api = createJobsApi({ jobs, basePath: "/admin/jobs-api", authorize });
const ui = jobsUi({ api, basePath: "/admin/jobs" });

const app = new BunHttpAdapter();
app.use(api.basePath, api.router);
app.use(ui.basePath, ui.router);
api.websocket?.attach(app);
await app.listen(3000);
```

`jobsUi(options)` returns `{ router, basePath, config }`, all read-only;
`config` is the exact `JobsUiConfig` the page receives. It checks every
option when called and throws @bunnery/jobs' `ConfigError` for anything unusable.

| Option | Default | Notes |
|---|---|---|
| `api` | — | The `createJobsApi` result; the UI reads the API's `basePath`, socket and docs paths from it. Exactly one of `api` and `apiUrl` is required. |
| `apiUrl` | — | An API in another process or origin: a same-origin path (`"/jobs-api"`) or an `http(s)://` URL, with no query, fragment or credentials. A URL's origin is added to the CSP's `connect-src`. A cross-origin API needs `cors`, `csrf.allowedOrigins` and `websocket.allowedOrigins` set on its side. |
| `basePath` | `"/jobs"` | Absolute, not `"/"`. It must not equal or sit under the API's `basePath`. |
| `title` | `"Jobs"` | Page title and brand text, HTML-escaped. |
| `sections` | all on | `{ manage?, docs?, summoning? }`: turn one off (`manage` and `docs` both off is an error). `{ summoning: false }` leaves out the Summoning section, for an app that summons no workers. |
| `csrfHeader` | the API's | Must match the API's `csrf.header`; defaults to it when the API exposes it, `false` for none. |
| `authorize` | none | `(req, { asset, path }) => boolean \| { allow, status?, reason? }`, sync or async, guarding the shell and the bundle. Fails closed: 401 only for `status: 401`, otherwise 403; a throw gives 500. |
| `unauthorized` | off | `{ redirectTo, returnParam?, statuses? }`: send the browser to a sign-in page ([below](#authorization-and-sign-in-redirects)). |
| `middleware` | `[]` | Handlers run before `authorize` on the requests the UI answers. |
| `theme` | `"system"` | `"system"`, `"light"` or `"dark"`, or `{ mode?, light?, dark? }` to set your own colours too ([Colour themes](#colour-themes)). |
| `layout` | centred, 1400px | `{ align?, scope?, maxWidth? }`: where the content sits on a wide screen ([Layout](#layout)). |
| `shell` | `"full"` | `"full"`, `"tabs"` or `"none"`: how much of its own frame the UI draws ([Frame and sections](#frame-and-sections)). |
| `dev` | unset | Unset or `false`: serve the prebuilt `dist/jobs/` (`false` throws without it). `true` rebuilds from the app's source, which the published package does not ship for `/jobs`: leave it unset. |
| `logger` | console | Any `LoggerLike` @bunnery/common's `resolveLogger` accepts. |

On NestJS, mount the router on @bunnery/nest's adapter:
`adapter.getInstance().use(ui.basePath, ui.router)` (or
`adapter.use(ui.basePath, ui.router)`). The guide,
[guides/jobs.md](guides/jobs.md), has every option in full, the screens, the
permissions each element needs, testing with `router.fetch()` and the
[security notes](guides/jobs.md#security-notes).

A remote worker's executor health shows on the Workers page: a badge beside
the worker's state when it is not healthy, and a Health filter (Healthy,
Degraded, Unhealthy, Unknown) applied in the browser. Its Target card has the
health state and why, the last canary, the executor's capacity and, over
sessions, how many are open, resumed and lost.

## The security UI: `/security`

The management UI of `@bunnery/security`'s control plane
(`createSecurityApi`): services and groups, each scope's policy with drafts,
versions and approvals, rules, lists, bans, events, analytics, audit,
agents, partners and alerts. Like the jobs UI it holds no data and no secrets: every
call goes to the API, which authenticates the operator and checks each
permission itself; the UI only hides what `/meta/permissions` says the
operator may not use.

```ts
import { BunHttpAdapter } from "@bunnery/common";
import { createSecurityApi } from "@bunnery/security/control";
import { securityUi } from "@bunnery/ui/security";

const api = createSecurityApi({ store, authenticate, owners, stepUp, signing, audit, bans, basePath: "/admin/security-api" });
const ui = securityUi({ api, basePath: "/admin/security" });

const app = new BunHttpAdapter();
app.use(api.basePath, api.router);
app.use(ui.basePath, ui.router);
await app.listen(3000);
```

Each sits at its own `basePath`: the UI's may not equal or sit under the
API's (a `ConfigError`), while the API's may sit under the UI's (the UI's
router leaves the API's paths to it). With the API elsewhere, name it:
`securityUi({ apiUrl: "https://sec.example.com/api", breakGlass: true })`.

`securityUi(options)` returns `{ router, basePath, config, stepUpUrl }`;
`config` is the exact `SecurityUiConfig` the page receives, and `stepUpUrl`
the UI's step-up page (`<basePath>/step-up`) when `stepUp` is set. It checks every option when
called and throws @bunnery/common's `ConfigError` for anything unusable.

| Option | Default | Notes |
|---|---|---|
| `api` | — | The `createSecurityApi` result: its `basePath` and whether it has a break-glass account are read from it. Exactly one of `api` and `apiUrl` is required. |
| `apiUrl` | — | An API in another process or origin: a same-origin path or an `http(s)://` URL; a URL's origin is added to the CSP's `connect-src`. |
| `breakGlass` | `false` | With `apiUrl`: whether that API has a break-glass account (the sign-in form is offered only then). |
| `stepUp` | none | `{ endpoint }`: serve the UI's own step-up page at `stepUpUrl`, over a step-up handler at `endpoint` on this origin (@bunnery/auth's `stepUpHandler()`); a URL on another origin is a `ConfigError`. Name `stepUpUrl` as the API's challenge ([guide](guides/security.md#the-step-up-page)). |
| `basePath` | `"/security"` | Absolute, not `"/"`. It must not equal or sit under the API's `basePath`. |
| `title` | `"Security"` | Page title and brand text. |
| `idleText` | the defaults | The idle timeout's wording: `{ warningTitle?, lockTitle?, coveredTitle?, signedOut? }`, with `{app}` (and, in `signedOut`, `{duration}`: the timeout in words, from `GET /session`'s `idle.timeoutMs`) filled in; each a non-blank string of at most 120 characters (400 for `signedOut`). `mountSecurityUi()` takes it too ([guide](guides/security.md#the-wording-idletext)). **Deprecated** (removed in 5.0): each key is the message `kit.idle.<key>` in `messages`, per language, with the same placeholders (`signedOut` is also `kit.idle.signedOutNoActivity`, shown before the timeout is known, without `{duration}`); with one set, the UI warns once naming those keys, and a key set in both is refused. |
| `csrfHeader` | `"x-bun-security-csrf"` | The header every change carries, as the API's (`/meta` reports the real one once signed in). |
| `authorize` | none | Guards the shell and the bundle, with the same shape and fail-closed rules as `jobsUi()`'s; the API checks every call itself. |
| `unauthorized` | off | As for `jobsUi()` ([below](#authorization-and-sign-in-redirects)). |
| `middleware` | `[]` | Handlers run before `authorize` on the requests the UI answers. |
| `theme` | `"system"` | As for `jobsUi()` ([Colour themes](#colour-themes)). |
| `layout` | centred, 1400px | As for `jobsUi()` ([Layout](#layout)). |
| `shell` | `"full"` | `"full"`, `"tabs"` or `"none"`; under `"none"` a thin bar keeps the scope picker and the break-glass badge ([Frame and sections](#frame-and-sections)). |
| `dev` | unset | Unset or `false`: serve the prebuilt `dist/security/`. `true` rebuilds from the app's source, which the published package does not ship for `/security`: leave it unset. |
| `logger` | console | Any `LoggerLike`. |

The screens, each a section of the nav (`SECURITY_SECTIONS`, shown only
to an operator with its permission on the scope on screen):

- **Analytics** (`/`): the scope's traffic, refusals, top offenders and
  intel, and its CAPTCHA checks (by provider, by reason, and a histogram
  of scores per action), live.
- **Services** (`/services`, `/groups`): services, groups and their
  effective policy, and on a service's page the CAPTCHA providers its
  agents report, with each one's breaker and last error.
- **Policies** (`/policies`, `/policies/versions`): the policy editor
  (its CAPTCHA tab edits the CAPTCHA rules in order, offering the
  providers the services report), a draft's impact, publishing and
  versions.
- **Rules** (`/rules`, `/rules/test`): the request rules, and a request
  tested against them.
- **Lists** (`/lists`): allow and deny entries.
- **Bans** (`/bans`, `/bans/auto`): bans, automatic bans and lifting them.
- **Events** (`/events`): every stored event, filtered.
- **Audit** (`/audit`): the audit log and its verification.
- **Approvals** (`/approvals`): the approvals a dangerous change opened.
- **Agents** (`/agents`): the agents on other hosts and their state.
- **Partners** (`/partners`): the partner clients, their credentials on a
  timeline (issue, register, rotate with an overlap, revoke), the gateway
  settings, and a tool that shows a signed call's signature base
  (`partners:read`; the API needs `createSecurityApi`'s `partners`).
- **Alerts** (`/alerts`): open alerts, rules, channels and deliveries.
- **Sessions** (`/sessions`): the idle timeout, which signs out or locks an
  operator who leaves the admin unattended (`sessions:write`; the API needs
  `createSecurityApi`'s `sessions` hooks).
- **API reference** (`/api`): the management API's documents.

Every screen that says who did something names the operator when
`createSecurityApi` has `operatorNames` (and the operator holds
`operators:read`), and shows the id otherwise.

Step-up, the break-glass sign-in and the idle timeout's warning, lock
screen and signed-out screen are built in. The signed-out screen says how
long the timeout was, from the API's `GET /session` (`idle.timeoutMs`). The
guide, [guides/security.md](guides/security.md), has every screen, the
scopes, what each element needs, the live updates, step-up, break-glass and
the idle timeout.

## The docs viewer: `/docs`

A self-hosted viewer for one **OpenAPI 3.1** or **AsyncAPI 3.0** document,
under a strict self-only CSP. Nothing comes from a CDN. The document's own
`openapi` or `asyncapi` field decides which reference is shown: operations
by tag (with `x-tagGroups` sections and a try-it panel) for OpenAPI;
channels, operations, messages, limits and close codes for AsyncAPI.

```ts
import { BunRouter } from "@bunnery/common";
import { docsUi } from "@bunnery/ui/docs";

const app = new BunRouter();

// Point at a document your API already serves…
const ui = docsUi({ document: "/api/openapi.json", basePath: "/docs" });
app.use(ui.basePath, ui.router);

// …or hand it a thunk, which the router serves at <basePath>/document.json.
const events = docsUi({
  document: () => buildAsyncApiDocument(),
  basePath: "/events-docs",
  title: "Events API",
});
app.use(events.basePath, events.router);
```

`docsUi(options)` returns `{ router, basePath, config }` and throws
@bunnery/common's `ConfigError` for an unusable option. Every URL under
`basePath` is a client-routed deep link the router answers with the shell.

| Option | Default | Notes |
|---|---|---|
| `document` | — (required) | A same-origin path or an `http(s)://` URL the viewer fetches (a URL's origin joins `connect-src`), or a `() => document` thunk (sync or async) served at `<basePath>/document.json` (`DOCUMENT_SUBPATH`). |
| `basePath` | `"/docs"` | Absolute, not `"/"`, no trailing slash. |
| `title` | `"API docs"` | Page title. |
| `theme` | `"system"` | `"system"`, `"light"` or `"dark"`, or `{ mode?, light?, dark? }` to set your own colours too ([Colour themes](#colour-themes)). |
| `layout` | centred, 1400px | `{ align?, scope?, maxWidth? }`: where the content sits on a wide screen ([Layout](#layout)). |
| `shell` | `"full"` | `"tabs"` names the document's section in a compact bar; `"full"` and `"none"` draw no frame ([Frame and sections](#frame-and-sections)). |
| `extensions` | `["x-bun-common", "x-bun-jobs"]` | Specification-extension prefixes the viewer reads, first hit winning (`DEFAULT_EXTENSION_PREFIXES`). |
| `csrfHeader` | none | A header the try-it panel adds on every mutation, or `false`. |
| `authorize` | none | Guards the shell, the bundle and a thunk's document (not the documented API). Same shape and fail-closed rules as `jobsUi()`'s. |
| `unauthorized` | off | As for `jobsUi()` ([below](#authorization-and-sign-in-redirects)). |
| `middleware` | none | Runs before every route. |
| `dev` | unset | Unset or `false`: serve the prebuilt `dist/docs/` (`false` throws a `ConfigError` without it). `true` rebuilds the bundle in memory from `app/docs/` on the first request, which needs `react`, `react-dom` and `@tanstack/react-query` installed in your app: leave it unset. |
| `logger` | console | Any `LoggerLike`. |

[guides/docs.md](guides/docs.md) has the full options and the embedding
guide.

## Serving the viewer from `docsRouter`: `/docs/hosted`

@bunnery/common's `docsRouter` (from `@bunnery/common/lib/docs`) can serve
this viewer instead of a CDN one, from your own origin, once `@bunnery/ui` is
installed:

```ts
import { docsRouter } from "@bunnery/common/lib/docs";

app.use("/docs", docsRouter({
  openapi: document,
  viewer: { openapi: "self-hosted" },
}));
```

`viewer.asyncapi: "self-hosted"` does the same for an AsyncAPI document.
@bunnery/common loads `@bunnery/ui/docs/hosted` lazily, only for that
viewer; without the package installed, it throws a `ConfigError` saying
`bun add @bunnery/ui`. Each page takes the same `theme` as
`docsUi()`, colours included (`viewer: { openapi: { name: "self-hosted",
theme: { … } } }`; a theme object needs @bunnery/ui 3.2.0 or later), and the
same `layout` (@bunnery/ui 3.3.0 or later). The entry itself is server-side
(`resolveHostedAssets`, `createShellRenderer`, `cspHeader`, `createNonce`
and the asset types): an app rarely imports it directly.

## Embedding the docs screens: `/docs/embed`

`docsUi()` needs nothing beyond this package. The `/docs/embed` entries are
different: they export the viewer's screens (`HttpReference`,
`WsReference`, the schema renderer, the models) as **TSX source**, for a
React app that renders them inside its own UI and bundles them with its own
copies of React and TanStack Query. They are optional peers of this
package, which those entries alone need, so install them:

```bash
bun add react@^19.2.0 react-dom@^19.2.0 @tanstack/react-query@^5.90.0
bun add -d @types/react@^19.2.0   # for TypeScript
```

The entry imports the screens' `.css` files, so your bundler must handle
CSS (`Bun.build` does). Your type checker reads declarations, not the
source: the package ships them for every `/docs/embed` entry, so a project
type-checks them with its own `tsconfig.json`, `skipLibCheck` on or off,
with no `.css` module declaration and no `allowImportingTsExtensions`. An
embedding app passes
`unauthorized: null` in the `DocsUiConfig` it provides and handles sign-in
itself, with `/docs/embed/unauthorized`'s `createUnauthorizedRedirect` and
`watchAuthFailures`. The screens run on your app's own
`QueryClientProvider`, so they take no `queryClient` of their own: their
queries are your client's. [Embedding the screens](guides/docs.md#embedding-the-screens-docsembed)
lists what each entry imports.

## Sign-in pages: `/auth`

Sign-in pages for your app's own better-auth instance: sign in, sign up,
forgot and reset password, served beside `mountAuth` from
[@bunnery/auth](../auth/README.md). The pages read what the instance serves
when they are made (`describeAuth`, with no secret), so they show only the
sign-in methods and fields that work, and check each field with the
server's own rules before they send it.

```ts
import { BunRouter } from "@bunnery/common";
import { mountAuth } from "@bunnery/auth";
import { authUi } from "@bunnery/ui/auth";
import { auth } from "./auth"; // your betterAuth({...})

const app = new BunRouter();
const ui = authUi({ auth, basePath: "/auth", afterSignIn: "/app" });
app.use(ui.basePath, ui.router);
mountAuth(app, auth); // better-auth at /api/auth
```

`authUi(options)` returns `{ router, basePath, links, unauthorized,
description }` and throws @bunnery/common's `ConfigError` for an unusable
option:

- `links` is `authUiLinks()` for these pages (below);
- `unauthorized` is `{ redirectTo, returnParam }`, the sign-in page and its
  return parameter, to hand to another UI's `unauthorized` option
  ([Authorization and sign-in redirects](#authorization-and-sign-in-redirects));
- `description` is a promise of what `describeAuth()` read from the
  instance, read once.

| Option | Default | Notes |
|---|---|---|
| `auth` | — (required) | Your `betterAuth({...})` instance. Its options are read, never changed. |
| `basePath` | `"/auth"` | Absolute, not `"/"`, no trailing slash. It may not equal or sit under better-auth's own base path (`/api/auth` unless you set `basePath` or a `baseURL` path); better-auth's may sit under the pages', and the router leaves its paths to `mountAuth`. |
| `authBase` | better-auth's base path | Where the pages call better-auth: a path on this origin, or an `http(s)://` URL of another origin, which then joins `connect-src`. |
| `afterSignIn` | `"/"` | Where a signed-in visitor goes when the address they came from is missing or refused. A path on this origin. |
| `afterSignOut` | `null` | Where signing out goes; `null` shows the sign-in page. A path on this origin. |
| `returnParam` | `"returnTo"` | The query parameter carrying the address to go back to. |
| `returnOrigins` | `[]` | Other origins a return address may point at, like `https://admin.example.com`. Any other is refused and lands on `afterSignIn`. |
| `pages` | all shown | `{ signUp?: false, forgotPassword?: false }` hides a page even when the instance serves it. |
| `twoFactor` | `{ trustDevice: false }` | `trustDevice: true` shows "Trust this device" on the two-factor prompt, which skips the second step on that browser for better-auth's `trustDeviceMaxAge` (30 days by default). Off by default, since a trusted browser then signs in with the password alone. |
| `stepUp` | none | `{ endpoint }`: "Confirm it's you" at `/confirm` over @bunnery/auth's `stepUpHandler()` at `endpoint`, a path on this origin, not under `basePath` or better-auth's base path ([Confirm it's you](#confirm-its-you)). Refused with `authBase` on another origin. |
| `fields` | none | How your own sign-up and profile fields read, by name: `{ label?, placeholder?, help?, order?, hidden? }`. Their rules are the server's own ([Custom sign-up fields](../auth/README.md#custom-sign-up-fields)). A name the instance does not have is warned about. |
| `frame` | `"card"` | The pages' frame: a centred card. |
| `brand` | none | `{ name, logo?, logoDark?, homeUrl? }`. A logo is a path on this origin or a `data:image/svg+xml` URL, since the pages' CSP allows images from nowhere else. `name` joins the page title. |
| `title` | `"Sign in"` | Page title. |
| `theme` | `"system"` | As for every UI ([Colour themes](#colour-themes)). |
| `layout` | centred, 1400px | As for every UI ([Layout](#layout)). |
| `shell` | `"full"` | As for every UI ([Frame and sections](#frame-and-sections)). |
| `captcha` | none | `{ siteKey?, version?, widgets? }`: the CAPTCHA the pages draw ([CAPTCHA](#captcha-on-the-sign-in-pages)). |
| `encryption` | none | `{ publicKeys, audience? }`: every call the pages make to better-auth is encrypted, for a better-auth behind `encryptedRoute()` ([Encrypting a served page's requests](#encrypting-a-served-pages-requests)). |
| `middleware` | none | Runs before every route. |
| `dev` | unset | As for `docsUi()`: unset or `false` serves the prebuilt `dist/auth/`. |
| `logger` | console | Any `LoggerLike`. |
| `locale`, `fallbackLocale`, `locales`, `messages` | the reader's language, else English | As for every UI ([Language and direction](#language-and-direction)). Every word on the pages is a message you can replace, under `auth.*` (`auth.frame.notFoundTitle`, `auth.errors.INVALID_EMAIL_OR_PASSWORD`) and the kit's `kit.*` (`kit.password.show`). `messages` (and `i18n`) also hold the keys your fields' messages name in `authFields()` (`{ key: "app.fields.companyTooLong" }`), worded with the rule's values as arguments (`"{limit} caractères au plus."`); a key neither the pages nor a field names is refused when `authUi()` is called ([Translated field messages](../auth/README.md#translated-field-messages)). |

The card is 440px wide on a tablet or wider and the whole width of a phone.
Its colours, corners and font are `theme`'s ([Colour themes](#colour-themes)).

The pages, under `basePath`:

| Path | What it does |
|---|---|
| `/sign-in` | E-mail (or username, when the instance has them) and password, "Keep me signed in", links to sign-up and the reset. Under them, the other ways the instance serves: "Continue with …" for each social and generic OAuth provider (the browser leaves for the provider), "Sign in with a passkey" (with the `passkey()` plugin, where the browser has passkeys), and links to `/sign-in/link` and `/sign-in/code`. With `lastLoginMethod()`, the way this browser last signed in is marked "Last used". A visitor already signed in goes on to `afterSignIn`; one who came with an address to return to is asked to continue or use another account. |
| `/sign-in/link` | With better-auth's `magicLink()` plugin: the address, then "check your e-mail", worded alike whether or not an account uses it. better-auth's link signs the person in and lands where they were going, or on `/error` once it has expired. |
| `/sign-in/code` | With better-auth's `emailOTP()` plugin: the address, then the 6-digit code, sent as soon as it is whole. |
| `/sign-up` | Name, e-mail, password and your own sign-up fields, each checked with the server's rules first. |
| `/check-email` | "Check your e-mail", worded alike whether or not an account uses the address, with "Send again" (once a minute) for a confirmation link. |
| `/forgot-password`, `/reset-password` | Asks for a reset link, and sets the new password from it. |
| `/verify-email` | Where better-auth's confirmation link lands: confirmed, or a new link for one that expired. |
| `/sign-out` | Signs out of this device once asked, then `afterSignOut`; a visitor who is not signed in is told so, and offered sign-in. |
| `/two-factor` | With better-auth's `twoFactor()` plugin, the step after the password: the code from an authenticator app (sent as soon as its six digits are in), a code sent by e-mail or text when the plugin has `otpOptions.sendOTP`, or a backup code. It offers the ways better-auth named for that sign-in (the `methods` query parameter the sign-in page sets), then goes on as a sign-in does. |
| `/account` | For a signed-in person, under a menu of the account pages the instance has: their name and the app's profile fields (`profile: "edit"` ones changed, `"show"` ones shown), saved with `/update-user`. The e-mail address is shown, not changed here. A visitor not signed in is sent to sign in and back. |
| `/account/security` | The password (`/change-password`, with "Sign out of all other devices"; an account without one is told so), the e-mail address (when `user.changeEmail.enabled` and better-auth can send the link, `emailVerification.sendVerificationEmail`, or changes an unconfirmed address at once, `updateEmailWithoutVerification`: a link to the new address confirms it; a change better-auth refuses for want of a sender says the app doesn't send confirmation e-mails), passkeys (with the `passkey()` plugin, where the browser has them: listed, added, renamed, removed) and linked accounts (each social provider linked or unlinked). A change better-auth keeps for a recent sign-in offers "Confirm it's you" (with `stepUp`) or "Sign in again", and comes back. |
| `/account/sessions` | Every device signed in, ten to a page: its browser and system, the address it signed in from, when it signed in and was last active, "This device" first. Any other can be signed out, or all of them at once. better-auth lists them only for a recent sign-in, so an older session is offered "Confirm it's you" or "Sign in again" first. |
| `/account/organizations` | With the `organization` plugin: invitations waiting for an answer (accept or decline), then the person's organisations, the active one marked and any other made active. Creating and leaving organisations, and managing members, are not here. |
| `/accept-invitation/:id` | With the `organization` plugin: the address an invitation e-mail links to (point the plugin's `sendInvitationEmail` there). Signed out, it offers to sign in or create an account and come back; signed in, it shows who invited and as what, and accepts or declines. |
| `/account/two-factor` | For a signed-in person: set up an authenticator app (the password, then a QR code with the same key as text, then a first code, which turns it on), make new backup codes, or turn two-factor sign-in off, each after the password. The backup codes show once, with Copy and Download, and the page asks before it is left until the person says they saved them. Loaded on demand, with its QR encoder. |
| `/confirm` | "Confirm it's you": the password, then an authenticator's code when two-factor is on, for a fresh session ([Confirm it's you](#confirm-its-you)). |
| `/error` | better-auth's `onAPIError.errorURL`: what went wrong, in words, and the way back. |

### Confirm it's you

Some of better-auth's routes answer only a recent sign-in (`session.freshAge`,
a day by default): listing the devices signed in, unlinking an account,
adding a passkey. With `stepUp`, `/confirm` makes the session fresh without
signing out: the person enters their password, then a code from their
authenticator app when two-factor is on, over @bunnery/auth's
`stepUpHandler()`, mounted beside better-auth:

```ts
import { DEFAULT_CLIENT_IP_HEADER } from "@bunnery/auth";
import { stepUpHandler } from "@bunnery/auth/security";

const stepUp = stepUpHandler(auth, { clientIpHeader: DEFAULT_CLIENT_IP_HEADER }); // at /api/auth-step-up
app.use(stepUp.basePath, stepUp.router);
const ui = authUi({ auth, basePath: "/auth", stepUp: { endpoint: stepUp.basePath } });
```

It is the security UI's step-up page, the same component, in the sign-in
pages' card. It opens two ways:

- **In place of a page**, with `returnTo`: the account pages link to it
  (`/auth/confirm?returnTo=/auth/account/sessions`) when a change or a list
  needs a recent sign-in, and it goes back there once confirmed, or on "Go
  back".
- **As a popup**, without `returnTo`: name `ui.links.confirm` as a step-up's
  `challenge` (`sessionStepUp(auth, { challenge: ui.links.confirm })` of
  `@bunnery/auth/security`), and it tells the window that opened it as the
  security UI's own step-up page does (`{ type: "bun-security:step-up", ok }`,
  at its own origin), then closes. So one sign-in look can confirm operators
  for the security UI too.

Without `stepUp`, or for an account that signs in without a password (a
social sign-in, which the handler cannot check), it offers "Sign in again":
it signs out and goes to `/sign-in` with the same `returnTo`, which makes a
fresh session too. In a popup it says to sign in again in the main window,
and tells the opener `ok: false`.

### CAPTCHA on the sign-in pages

The pages draw a CAPTCHA above a form's button when a request needs one.
They load what answers a CAPTCHA refusal (about 3 KiB gzipped, with the
proof of work) when a form is first touched, before it is sent: a rule
that asks after failed sign-ins and names a profile asks only on that
profile's routes, but one without a profile asks on every request of the
address, the page's own scripts among them. A refusal whose code could not
be loaded still reaches the form as "Complete the check…", never as the
service being unreachable. Two things can ask for one:

- **better-auth's `captcha()` plugin**, with the `cloudflare-turnstile`,
  `hcaptcha` or `google-recaptcha` provider. The pages read the provider,
  the endpoints it guards and the action it expects (`expectedAction`) from
  the instance, and send the widget's token in `x-captcha-response` to
  those endpoints alone. Turnstile and reCAPTCHA keep their site key out of
  the plugin's options, so give it to the pages:
  `authUi({ auth, captcha: { siteKey: "0x4AAAAAAA…" } })`; with hCaptcha the
  plugin's own `siteKey` is used. `version: 2` draws reCAPTCHA's checkbox
  (the default, `3`, asks the person nothing and sends the action). `authUi()` warns
  at start-up about a provider the pages cannot draw (`captchafox`,
  `vercel-botid`) and a missing site key, since better-auth would then
  refuse those forms.
- **A @bunnery/security CAPTCHA rule** in front of better-auth's routes,
  which answers a `403` problem saying which challenge to solve. The pages
  solve it (the proof-of-work challenge needs no option) and send the request
  once more with its token; a second refusal is shown in words. `widgets`
  names the hosted widgets a rule may ask for (`"turnstile"`, `"hcaptcha"`,
  `"recaptcha"`), so that their hosts join the page's CSP.

The CSP gains each provider's `script-src`, `frame-src` and `connect-src`
hosts only when it is in use (Turnstile's `https://challenges.cloudflare.com`,
hCaptcha's `https://hcaptcha.com` and `https://*.hcaptcha.com`, reCAPTCHA's
`https://www.google.com/recaptcha/` and `https://www.gstatic.com/recaptcha/`),
and the widget's script carries the page's nonce. The secret key stays in
better-auth's options: it never reaches the pages.

A `429` counts down on the form's button, read from `x-retry-after` or
`Retry-After`. The return address (`returnParam`) is kept from page to page
and into the links better-auth e-mails, and is checked before it is used.

The pages take no `authorize`: they are for people who are not signed in
yet. Every write they make goes to better-auth, so the router answers only
`GET` and `HEAD`. Beside the shell and the bundle it serves the pages'
configuration at `<basePath>/config.json` (`Cache-Control: no-store`).

**`authUiLinks({ basePath?, origin?, returnParam? })`** (also exported by
`/auth`) builds the pages' addresses before the UI is made, for better-auth's
own options and your e-mails: `signIn(returnTo?)`, `invitation(id)`, `error`,
`confirm` and `account`. With `origin` (like `https://app.example.com`) they
are absolute.

```ts
const links = authUiLinks({ origin: "https://app.example.com" });
const auth = betterAuth({
  onAPIError: { errorURL: links.error },
  // …
});
```

`@bunnery/auth` and `better-auth` are optional peers that `/auth` alone
needs. Its browser half, `@bunnery/ui/auth/browser`, needs neither.

## The browser entries

These import no server code and no peer, so a browser bundle (or a host
reading the injected config) may import them:

- **`@bunnery/ui`**: `UiTheme`, `ASSET_CACHE_CONTROL`
  (`"public, max-age=31536000, immutable"`), the `unauthorized` option's
  types (`UnauthorizedOptions`, `UiUnauthorized`, `UiUnauthorizedStatus`)
  and defaults (`DEFAULT_RETURN_PARAM`, `"returnTo"`;
  `DEFAULT_UNAUTHORIZED_STATUSES`, `[401]`).
- **`@bunnery/ui/jobs/browser`**: `JobsUiConfig`, `JobsUiSections`,
  `UiTheme` and `JOBS_UI_CONFIG_ELEMENT_ID` (`"bun-jobs-ui-config"`, the id
  of the `<script type="application/json">` the shell inlines the config
  in), and `JOBS_SECTIONS`.
- **`@bunnery/ui/security/browser`**: `SecurityUiConfig`,
  `SECURITY_UI_CONFIG_ELEMENT_ID`, `SECURITY_SECTIONS`, and
  `securityStepUpUrl(basePath)`, the step-up page's address, for a host's
  browser code that links to it (the same function `/security` exports; it
  throws @bunnery/contract's `ConfigError`, the class @bunnery/common re-exports).
- **`@bunnery/ui/auth/browser`**: `AuthUiConfig` (the configuration the
  sign-in pages read, with the instance's description), `isAuthUiDescription(value)`
  (a version and shape check of a description), `checkField(field, value)`
  (one of your fields checked with the server's rules, in the server's
  order: the message, or `null`) and `safeReturnTo(value, { origin, basePath,
  returnOrigins?, fallback })` (a return address kept only when it is a path
  on this origin or an allowed origin, and not a sign-in page; anything else
  is `fallback`).
- **Every `/<ui>/browser` entry** also carries the kit's frame and mount
  contract: `UiSection` and `sectionsFor` ([Frame and
  sections](#frame-and-sections)); `UiShell`, `UI_SHELLS`,
  `isUiShell`, `MountOptions`, `MountedUi`, `MountElement`, `MountTheme`,
  `MountLayout` and their defaults and resolvers, which the mount functions
  take ([Mounting a UI in your page](#mounting-a-ui-in-your-page)).
- **`@bunnery/ui/docs/browser`**: `DocsUiConfig`, `DocsUiTheme`,
  `DOCS_UI_CONFIG_ELEMENT_ID`, `DEFAULT_EXTENSION_PREFIXES`, `DOCS_SECTIONS`,
  and the
  redirect helpers: `unauthorizedRedirectUrl(redirect, returnPath)` (the
  target with the return parameter set), `relativeReturnPath(location)`
  (a location made safe to hand back: always starting with exactly one `/`)
  and `isUiUnauthorized(value)` (a shape check of the config's
  `unauthorized`), with the root's defaults.

## Options every UI takes

`jobsUi()`, `securityUi()` and `docsUi()` take these options with the same
types and meaning; their type is `UiServerOptions`, which each UI's options
extend (each server entry exports it). `authUi()` takes the language options
and `encryption` from it, with their types and meaning unchanged. A mount (`mountJobsUi`, …) and an
embed take the ones that make sense in your page, `MountOptions`. Three
defaults differ on purpose between a served page, which is the whole
window, and a mount, which sits in your layout.

| Option | Type | Served | Mounted | Notes |
|---|---|---|---|---|
| `basePath` | `string` | the UI's (`"/jobs"`, `"/security"`, `"/docs"`) | required | Where the UI's routes live. |
| `title` | `string` | the UI's (`"Jobs"`, `"Security"`, `"API docs"`) | the same | The header's title; a served page's `<title>`. |
| `brand` | `UiBrand` | none | none | [Your brand](#your-brand). |
| `theme` | `UiThemeInput` | `"system"` | `"inherit"` | Served: a scheme or colours by token ([Colour themes](#colour-themes)). Mounted: the same, with `"inherit"` to follow your page, as the string or the object's `mode`. |
| `layout` | `UiLayoutOptions` | centred at 1400px, compact | no width limit, compact | [Layout](#layout). |
| `shell` | `"full" \| "tabs" \| "none"` | `"full"` | `"none"` | [Frame and sections](#frame-and-sections). |
| `sections` | each UI's ids | all on | all on | jobs and security; [Hiding sections](#hiding-sections). |
| `csrfHeader` | `string \| false` | the UI's | the UI's | The security UI always sends one. |
| `unauthorized` | `UnauthorizedOptions` | off | off | [Authorization and sign-in redirects](#authorization-and-sign-in-redirects). |
| `locale`, `fallbackLocale`, `locales`, `messages`, `i18n` | `UiLocaleOptions` | `"auto"`: the visitor's `Accept-Language` | `"auto"`: your `localeSource` | [Language and direction](#language-and-direction). |
| `machineTranslation` | `"on-demand" \| "ahead" \| "off"` | `"on-demand"` | `"on-demand"` | Needs `i18n` with a translator; [Language and direction](#language-and-direction). |
| `imageSources`, `stylesheet` | `string[]`, `string` | none | (your page's CSP and styles) | [Images and your stylesheet on a served page](#images-and-your-stylesheet-on-a-served-page). |
| `encryption` | `{ publicKeys: string, audience?: string }` | none: plain requests | (your `encryptor`) | Every served UI, the sign-in pages included; [Encrypting a served page's requests](#encrypting-a-served-pages-requests). |
| `middleware`, `authorize` | each UI's | none | (none) | Served only: they guard the UI's routes; a mount's page is your app's to guard. |
| `dev`, `logger` | `boolean`, `LoggerLike` | the prebuilt bundle, the console | (none) | Served only. |

**The API is named for what each takes.** A served jobs or security UI
takes the API object (`api`) or its URL (`apiUrl`); a mount takes the URL
alone, as `apiBase`. The docs viewer takes `document` served and
`documentUrl` mounted.

## Authorization and sign-in redirects

A UI's `authorize` protects only its page and bundle; the API's own
`authorize` protects the data. A denial answers an
`application/problem+json` 401 or 403 (code `UNAUTHORIZED` or
`FORBIDDEN`).

Every UI's `authorize` has one type, `UiAuthorize` (exported by `/jobs`,
`/security` and `/docs`; `JobsUiAuthorize`, `SecurityUiAuthorize` and
`DocsUiAuthorize` are it, each with its context): `(req, { asset, path })`
answering a `UiAuthorizeResult` (also in the root entry), sync or async:

```ts
import type { UiAuthorize } from "@bunnery/ui/jobs";

// sessionOf is your app's own session lookup.
const authorize: UiAuthorize = async (req) =>
  (await sessionOf(req))
    ? true
    : { allow: false, status: 401, reason: "Sign in first" };
```

`true` allows, `false` is a 403, and `{ allow: false, status: 401 }` is a
401. Any other status, a throw (a 500) or an answer of another shape fails
closed. One function written for one UI fits every other, and an answer of
@bunnery/jobs' API `authorize` is one of them. The security UI's `authorize`
was typed `unknown` before 4.4.0: an app that returned anything else there
now gets a compile error, with no change at run time.

With `unauthorized: { redirectTo: "/login" }`, a page navigation that
`authorize` denies answers `303 See Other` to
`/login?returnTo=<path and query>` instead, and the app sends the browser
there once per page load when an API call (or, in the docs viewer, the
document read) fails the same way. Bundle files and scripts' `fetch` calls
keep the problem answer.

| Field | Default | Notes |
|---|---|---|
| `redirectTo` | — (required) | A path starting with one `/`, or an absolute `http(s)` URL. A path inside the UI's own `basePath` is a `ConfigError` (a redirect loop); `javascript:`, `data:`, `//host`, a `\`, whitespace, control characters and credentials are refused. |
| `returnParam` | `"returnTo"` | The query parameter carrying the page the user was on, always a relative path; `false` for none. |
| `statuses` | `[401]` | Which failures redirect: `401`, `403` or both. |

A mounted UI and an embed take the same object, checked by the same rules
with the same defaults (a bad value is a `TypeError` there), and also
`ui.config.unauthorized` as it is: `mountJobsUi(el, { ...ui.config })`
keeps the server's choice. A target inside the UI is not refused on a
mount, which does not know the page's origin; the browser never follows one.

With this package's sign-in pages, hand the other UIs `authUi()`'s
`unauthorized`, which is the sign-in page and its return parameter:

```ts
const signIn = authUi({ auth, basePath: "/auth" });
const jobs = jobsUi({ api, basePath: "/admin/jobs", unauthorized: signIn.unauthorized });
```

The sign-in pages check the return address before they go back to it, and
`returnOrigins` lets one point at another origin of yours.

The target is fixed by the option, never read from the request, but the
sign-in page must still check `returnTo` before sending the user back to it.
Details: [jobs](guides/jobs.md#sending-the-browser-to-sign-in),
[docs](guides/docs.md#sending-the-browser-to-sign-in).

## Colour themes

Every UI here (the jobs UI, the security UI, the docs viewer, the sign-in
pages, and `docsRouter`'s `"self-hosted"` viewer) draws with one set of colour tokens, a light and a
dark palette. `theme` takes your own colours for either, by token:

```ts
jobsUi({
  api,
  theme: {
    mode: "system",                                   // where it starts, as the string form
    light: { accent: "#0f766e", focus: "#0f766e" },
    dark: { accent: "#2dd4bf", accentContrast: "#04201c", bg: "#0b1220" },
  },
});
docsUi({ document: "/api/openapi.json", theme: { light: { accent: "#0f766e" } } });
```

- **Tokens** (the `UiColorToken` type): `bg`, `surface`, `surface2`,
  `border`, `borderStrong`, `text`, `textMuted`, `accent`, `accentContrast`
  (text on accent: primary buttons), `focus`, `danger`, `dangerContrast`,
  the badge and notice pairs `infoBg`/`infoText`, `successBg`/`successText`,
  `warningBg`/`warningText`, `dangerBg`/`dangerText`, `neutralBg`/`neutralText`,
  and the job-state colours `stateWaiting`, `stateDelayed`, `stateActive`,
  `stateCompleted`, `stateFailed`, `stateDead`, `stateWaitingChildren`.
  Each is optional; one left out keeps the built-in colour, so changing the
  accent alone is one line.
- **Values are `#rgb` or `#rrggbb`.** Anything else (a name, `rgb()`, an
  unknown token, an unknown key) throws the UI's `ConfigError` when the UI
  is created, so nothing you pass reaches the CSS unchecked.
- **The scheme still switches.** `mode` is where the page starts, and the
  header's toggle still cycles system, light and dark: your `light` colours
  show in the light scheme, your `dark` ones in the dark scheme (the
  system's preference, or the toggle).
- **The CSP is unchanged.** The colours are served as a stylesheet of their
  own, `<basePath>/assets/theme-<hash>.css`, linked after the bundle's with
  SRI and cached like the bundle; the pages still allow styles from their
  own origin only.
- **Contrast is checked.** Each text/background pair the UIs draw that your
  colours touch is checked against WCAG AA (4.5:1 for text, 3:1 for
  outlines, the focus ring and state dots), and one below it is logged as a
  warning at startup, naming the pair and where it is drawn:
  `theme.light: accentContrast #ffffff on accent #8ab4f8 is 2.11:1, below
  4.5:1 (primary buttons, accent badges)`. It warns rather than refuses:
  the palette is yours.
- **Font and corners.** `font` is the text's `font-family` list
  (`font: '"Inter", system-ui, sans-serif'`: names, quoted or not, separated
  by commas), and `radius` the corner radius of cards, fields and buttons in
  whole pixels from 0 to 32 (default 8; small controls take half of it).
  Both hold in either scheme and go in the same theme stylesheet. A web font
  must be served from your own origin, the only one the pages load fonts
  from: link its `@font-face` from your page, or from a mount's host.
- **Mounts, embeds and the idle timeout take it too** (its scheme and
  colours; `font` and `radius` are a served page's), with `"inherit"`
  (the default) as one more `mode`:
  `mountJobsUi(el, { …, theme: { mode: "inherit", light: { accent: "#0f766e" } } })`,
  `<JobsConsole theme={{ light: { accent: "#0f766e" } }} … />`, and
  `setTheme()` takes either form. An embed compares `theme` by value, so a
  new object with the same colours changes nothing. The colours are set as custom
  properties on the UI's own `<div data-bun-ui>`, never on your page, for
  the scheme in effect, following the UI's toggle and the reader's
  preference. A bad value throws a `TypeError`, and a pair below AA is
  warned about in the browser's console, with the same message as above.
- Not themed by `theme`: the dialog backdrop and the card shadow
  (translucent black), and the spacing and type scale.

### The custom properties

Every colour above is a CSS custom property, and these are stable: a
stylesheet of yours may set them, on a mounted UI's root
(`[data-bun-ui="jobs"] { --accent: #0f766e; }`) or on a served page
through `stylesheet` ([Images and your stylesheet on a served
page](#images-and-your-stylesheet-on-a-served-page)). The `theme` option is
the simpler way to set the colours, with its contrast check; the
properties are for a host that styles with its own CSS.

- **Colours**, one per token, its name in kebab case: `--bg`, `--surface`,
  `--surface-2`, `--border`, `--border-strong`, `--text`, `--text-muted`,
  `--accent`, `--accent-contrast`, `--focus`, `--danger`,
  `--danger-contrast`, `--warning-bg`, `--warning-text`, `--info-bg`,
  `--info-text`, `--success-bg`, `--success-text`, `--danger-bg`,
  `--danger-text`, `--neutral-bg`, `--neutral-text`, `--state-waiting`,
  `--state-delayed`, `--state-active`, `--state-completed`,
  `--state-failed`, `--state-dead`, `--state-waiting-children`.
- **Type**: `--font-sans` (the text) and `--font-mono` (ids, JSON, code).
- **Corners**: `--radius` (cards, fields, buttons) and `--radius-sm`
  (badges, small controls).

The dark scheme sets the colours again under its own selectors, so a
colour of yours for both schemes goes in both:

```css
[data-bun-ui="jobs"] { --accent: #0f766e; }
@media (prefers-color-scheme: dark) {
  [data-bun-ui="jobs"]:not([data-theme="light"]) { --accent: #2dd4bf; }
}
[data-bun-ui="jobs"][data-theme="dark"] { --accent: #2dd4bf; }
```

Other custom properties and the kit's class names are not a public API.

## Layout

On a screen wider than the content's width cap, `layout` decides where the
content sits. Every UI takes it (the jobs UI, the security UI, the docs viewer, and
`docsRouter`'s `"self-hosted"` viewer), and the docs screens the jobs UI
embeds follow the jobs UI's:

```ts
jobsUi({ api, layout: { align: "center" } });                 // the default
jobsUi({ api, layout: { align: "right", scope: "page" } });
docsUi({ document: "/api/openapi.json", layout: { align: "left", maxWidth: 1200 } });
securityUi({ api, layout: { density: "comfortable" } });       // 40px table rows
```

- **`align`**: `"center"` (the default), `"left"` or `"right"`.
  `{ align: "left" }` is the layout before this option existed (3.2.0 and
  earlier).
- **`scope`**: what moves. `"content"` (the default) keeps the jobs UI's
  side nav at the window's edge and places the screen in the space beside
  it; `"page"` places the side nav and the screen as one block, and the
  header's items line up with it (its background still spans the window).
  The docs viewer has no side nav, so both look the same there.
- **`maxWidth`**: the content's width cap in CSS pixels, a whole number of
  at least 320. Default 1400. With `scope: "page"` the block is the nav's
  width, the cap and the main area's padding.
- **`density`**: how tightly tables and lists are set. `"compact"` (the
  default) gives 32px table rows, `"comfortable"` 40px. A row's height is a
  minimum: a cell holding a button still fits.
- **The padding around the content is fluid**: 16px on a phone, 2% of the
  window between, 32px from a 1600px window up (the kit's `--gutter`). The
  header's items line up with it.
- **A narrower screen looks the same** whatever the alignment: the content
  fills it, as before.
- **Checked when the UI is created.** An unknown key, an `align`, `scope` or
  `density` outside those values, or a `maxWidth` that is not a whole number
  of at least 320 throws the UI's `ConfigError`.
- **The CSP is unchanged.** The page applies it from its config before the
  first render (three attributes on `<html>` and one custom property); no
  inline style is served.

**Screen widths and the grid.** Inside the frame, a screen is the `.screen`
class, capped at `maxWidth`. Two modifiers change the cap for one screen:
`.screen--narrow` (a form or a single record, at most 720px) and
`.screen--full` (a wide table or a wall of charts, the whole main area).
`.grid-12` lays cells on twelve columns: a cell takes `span-3`, `span-4`,
`span-6`, `span-8`, `span-9` or `span-12` (12 without one), and the dense
flow fills a gap a wide cell left with a later narrow one. Below 1024px the
wide spans (6, 8, 9) fill the row and the narrow ones (3, 4) take half;
below 768px every cell fills the row.

**Tables on narrow windows.** A kit table's column may carry a priority,
`data-priority="2"` or `"3"` on its header cell: priority 3 columns hide
below 1280px and priority 2 below 1024px, so the columns that name a row
stay in view and the table does not scroll sideways. Below 720px a table
becomes cards: one card per row, each cell's value beside its column's name
(copied from the header as `data-label`, or the cell's own `data-label`),
the first cell the card's title, priority 2 and 3 cells left out. A table
whose rows cannot be read that way opts out (`data-cards` absent: it scrolls
sideways in its own box, as before).

**Forms.** `.form-grid` sets a form's fields in one column, two from
1024px; a field that needs the whole row (a long list, a text area) takes
`.form-grid-wide`.

**Touch and phone text.** With a coarse pointer, or in a window under
768px, every control (buttons, inputs, selects, tabs, nav links, a
checkbox's or radio's label, a link in a screen's actions) is at least
44 by 44px, and the small text sizes (`--text-xs`, `--text-sm`, inline
`code`) are at least 14px. The desktop sizes are unchanged.

These styles come with new class names: `.page-header`, `.toolbar`,
`.stat-strip`, `.detail-layout` and `.form-grid`, with their `-*` parts. A
mounted UI's stylesheet stays inside its element
([Mounting a UI in your page](#mounting-a-ui-in-your-page)), but a host
stylesheet that styles one of those names on the whole page reaches into the
UI too.

## Language and direction

Every UI takes the same language options: the jobs UI, the security UI,
the docs viewer, the sign-in pages, and each mount and embed.

```ts
jobsUi({ api });                                     // "auto": the reader's language, else English
jobsUi({ api, locale: "fr" });                       // always French
jobsUi({ api, fallbackLocale: "en", locales: ["en", "fr", "ar"] });
jobsUi({ api, messages: { fr: frMessages } });         // your own French text
jobsUi({ api, messages: { fr: () => fetch(frUrl) } }); // loaded when French is first shown
jobsUi({ api, i18n });                               // your app's createI18n() instance
```

- **`locale`**: `"auto"` (the default) or a BCP 47 tag (`"fr"`, `"pt-BR"`).
  With `"auto"` the page reads the request's `Accept-Language`; a mount
  reads `localeSource()`, then the browser's languages. Either way the tag
  is matched against `locales` as RFC 4647's lookup does: an exact tag,
  then the tag with its last part removed (`fr-CA` finds `fr`).
- **`fallbackLocale`**: the language a missing message falls back to,
  before English. Default `"en"`.
- **`locales`**: the languages offered. Default: the built-in ones, each
  key of `messages`, and a fixed `locale`.
- **`messages`**: your own text, by locale and key, in ICU MessageFormat
  (`{count, plural, one {# job} other {# jobs}}`): a whole language, or one
  sentence changed. A key looks in your messages for its locale, then the
  built-in ones, then the same for each less specific tag (`pt-BR`, then
  `pt`), then `fallbackLocale`, then English, so a partial translation still
  shows a whole page. A locale's messages may also be their JSON text, or
  an async function that loads them, `(lang, { signal }) => …`, answering
  an object, JSON text or a `fetch` `Response`: a UI's server calls it
  before its first page in that locale (again when its copy is ten minutes
  old), a mount the first time the locale is shown. What it loads is
  checked when it arrives, and a message that fails is left out with one
  warning.
- **`i18n`**: your app's instance from @bunnery/i18n's `createI18n()`, on
  the server for a UI's own page, in the browser for a mount or an embed.
  The UI then offers its locales and falls back as it does (`locales` and
  `fallbackLocale` are refused beside it); shows what its sources load for
  the UI's keys, under your `messages` and over the built-in translations;
  and, with its `translate`, machine-translates the UI's text a locale
  lacks, through its limits and cache, as `machineTranslation` says. The
  UI's keys join the instance's: its sources' `english()` lists them, and
  `ready()` waits for them. A source function belongs in `createI18n()`
  then, not in the UI's `messages`.
- **`machineTranslation`**: when the UI asks `i18n`'s translator for the
  text a locale lacks. It needs an `i18n` with a `translate` (the UI's
  `ConfigError` otherwise, a `TypeError` on a mount).
  - `"on-demand"` (the default): only the text a reader's screen shows. A
    UI's own page is sent in English where a translation is missing, then
    posts the keys its screen showed without one, about 100 ms after it
    rendered: one request per screen, never the same key twice while the
    page is open, none when every key has its text. Each translation
    replaces its English where it stands, with no animation, and a later
    page load carries it from the start. A mount or an embed asks the
    instance in the browser the same way, as its screens show each key.
  - `"ahead"`: the whole UI, once per language: a UI's server asks after
    its first page in that language (the translations show from its next
    load), a mount the first time it shows the language.
  - `"off"`: never. Your `messages` and the instance's sources still
    apply, and a missing message shows its fallback.
- **The cost of a machine translator** is per character of English sent.
  The security UI's whole text is about 62,000 characters in 2,082
  distinct messages (42 requests to the translator, of at most 50 messages
  each), the jobs UI's about 81,000 in 1,939, for each language. `"ahead"`
  sends all of it for every language offered, `"on-demand"` only what
  readers open. Give the instance a `cache.store` (a `@bunnery/cache`
  cache, say), so a translation is paid for once and survives a restart,
  and a `limits.charactersPerDay`, past which the text falls back to
  English until the next day.
- **`lang` and `dir`** follow the language: on `<html>` for a UI's own
  page, on the `<div data-bun-ui>` of a mount, never on your page's
  `<html>`. Arabic, Hebrew, Persian, Urdu and the other right-to-left
  languages get `dir="rtl"`, and a value placed inside one of their
  sentences (a queue's name, a number) is isolated, so it reads the right
  way round.
- **Checked when the UI is created.** A `locale`, `fallbackLocale` or
  `locales` entry that is not a language tag, a `locale` that is not one of
  `locales`, a key the UI does not have, a message that is empty or not
  valid ICU, or one that uses an argument or a tag its English message does
  not have throws the UI's `ConfigError`, naming the locale and the key; so
  do JSON text that does not parse, an `i18n` that `createI18n()` did not
  make, and `locales`, `fallbackLocale` or a source function beside `i18n`. A
  mount checks the shape at once (a `TypeError`); a translation whose
  arguments or tags are not the English message's is then skipped, with one
  console warning, the first time it would show.
- **Typed keys.** Each UI's browser entry exports its keys and text type,
  `JobsUiMessageKey` and `JobsUiText` from `@bunnery/ui/jobs/browser`
  (`SecurityUiMessageKey`/`SecurityUiText`, `DocsUiMessageKey`/`DocsUiText`
  and `AuthUiMessageKey`/`AuthUiText` likewise), and the server functions' `messages` take only those keys, so
  a mistyped key does not compile. `checkMessages(messages)` from the same
  entry returns every problem the server would refuse, one sentence each,
  for a test of your own: `expect(checkMessages(messages)).toEqual([])`.
- **A UI's own page** is answered in the language chosen for the request:
  with `locale: "auto"` and more than one language offered, it negotiates
  `Accept-Language` and sends `Vary: Accept-Language`, so a cache keeps
  each language apart. The page carries your messages for that language,
  preloads the built-in translation it needs (with its integrity), and
  fetches another language's messages from `<basePath>/i18n/<locale>.json`
  when the reader switches, behind the UI's `middleware` and `authorize`.
- **The language picker** sits in the jobs and security UIs' own header,
  beside the theme toggle, when more than one language is offered and `locale` is `"auto"`.
  It lists each language under its own name, and the reader's choice is
  remembered in the browser and wins over `Accept-Language` on their next
  visit. A mount has none: your page owns the language there.
- **Test languages.** `en-XA` (accented, bracketed and a third longer, to
  find text that does not translate or does not fit) and `ar-XB` (English
  shown right to left, to check the layout mirrors) are built into every
  UI. They are offered when `locales` names them, or with `dev: true`.
- **A mount switches at run time**: `ui.setLocale("ar")`, or
  `ui.setLocale("auto")` to read `localeSource()` again. The language
  loads first, the old text stays meanwhile, and the switch is one render
  with a short fade (none when the reader asks for reduced motion).
  `onLocaleChange(locale)` tells your page the language shown, once the UI
  has first rendered and after each switch, and `onSectionLabels(labels)`
  the sections' names in it, for your own menu ([Frame and
  sections](#frame-and-sections)).

- **The shared parts are keys too.** What every UI draws the same way
  takes its words from keys under `kit.`: the pager (`kit.pager.next`,
  `kit.pager.of`), the error and problem views (`kit.error.retry`), the
  JSON viewer and editor, the copy button, the time-range picker, the
  charts' tables, the toasts, the date and time field's problems, and the
  idle timeout's popup, lock screen and signed-out screen
  (`kit.idle.warningTitle`, `kit.idle.timeLeft`, `kit.idle.triesLeft`).
  They are in each UI's `messages` type and `checkMessages`, and their
  numbers, dates and durations follow the language. In a right-to-left
  language the layout mirrors (the side menu opens from the right, a
  chevron points the other way), while a play or refresh icon does not.

- **The shared parts behave alike in every UI.** A list's pager is not
  drawn under an empty list, where the screen's empty state says what will
  appear; an empty page further on keeps it, so Previous leads back. A form
  whose submit leaves a field invalid moves focus to the first such field,
  which a screen reader reads with its error.

- **The docs viewer's words are keys under `docs.`**: the HTTP reference
  (`docs.http.sidebar.count`, `docs.http.operation.parameters`), its try-it
  panel (`docs.http.tryIt.send`), the schema tree (`docs.schema.required`),
  the WebSocket reference (`docs.ws.panels.limits`, `docs.ws.items.messages`)
  and the words its model writes, a limit's units among them
  (`docs.ws.format.bytes`). The jobs and security UIs draw the same
  screens for their API reference, so their `messages` take these keys
  too. @bunnery/common's `docsRouter` passes the four options through to
  its `"self-hosted"` viewer.

- **An API's problems are worded by their code.** The APIs answer in
  English, with a stable `code`, and each UI has one key per code:
  `jobs.problems.QUEUE_NOT_FOUND`, `security.problems.conflict`,
  `docs.problems.NETWORK_ERROR`, with `jobs.problems.HTTP` (and the
  others' `HTTP`) for an HTTP error nobody explained. In a language the UI
  is translated into, an error view's heading is the UI's message for the
  code. Under it, the view names the code ("Error code QUEUE_NOT_FOUND",
  `kit.error.code`), or, for an HTTP error nobody explained, the status
  ("The server answered with status 503.", `kit.error.status`). The jobs UI words a detail itself when the problem carries its
  value (`jobs.problemDetails.RUNNER_NOT_FOUND`, from `context.runner`).
  The API's own title and detail are kept wherever the UI has no words of
  its own: in English, for a code newer than the UI, and for a detail or a
  validation issue's message, in a banner or beside the form field it
  names. That text carries `lang="en"` and
  `data-untranslated`, so a screen reader reads it as English. Give the
  key in `messages` to change a problem's words, in English too:
  `messages: { en: { "jobs.problems.QUEUE_NOT_FOUND": "No such queue" } }`.
  The sign-in pages word better-auth's error codes the same way, under
  `auth.errors.`: every one of better-auth's own codes has its message.

The jobs and security UIs' own screens move onto these messages in steps;
until a screen has, it shows its English text whatever the language.

The messages, their ICU parser and the formatters are
@bunnery/i18n's, a dependency of @bunnery/ui: an app that
writes its own text with `createI18n` shares that code with the UIs rather
than bundling a second copy.

## Frame and sections

`shell` decides how much of its own frame a UI draws. Every UI takes it,
like `layout`:

```ts
jobsUi({ api });                      // "full", the default: header and side nav
securityUi({ api, shell: "tabs" });  // a compact bar of the sections above the screen
jobsUi({ api, shell: "none" });      // the screen alone: the page's own menu is the nav
```

- **`"full"`** is the header (your `brand` when given, the UI's title,
  chips, live status, theme toggle) and the side nav, which follows the window's width:
  - **1280px and wider**: the nav at its full 200px, an icon beside each
    label.
  - **768 to 1279px**: an icon rail, 56px wide. Each label stays the link's
    name for screen readers and shows as its tooltip; the toggle at the
    rail's top widens it to the full nav, and back. The jobs UI's API docs
    pages (HTTP, WebSocket) show when it is widened.
  - **Below 768px**: a 56px header with a menu button. The title and the
    live status share its row while both fit whole: a long title wraps onto
    a second line (past it, an ellipsis), but never narrower than its
    longest word. When they do not fit, as with a long status such as
    "Polling 5s · events: local · publishing: no", the status moves to a
    second row of the header, and wraps there if it is still wider than the
    screen, so neither is cut and nothing runs past the screen's edge. The nav is a
    drawer over the page, closed until the button opens it; the header's
    tools that do not fit a phone's row (the security UI's scope picker, the
    jobs UI's chips, the theme toggle) sit at the drawer's top. Escape, the
    backdrop or following a link closes it, and Escape gives focus back to
    the menu button.
- **`"tabs"`** draws one compact bar: the sections the caller may use, as
  tabs, and the UI's working controls (the security UI's scope picker,
  break-glass badge and live status; the jobs UI's live status), after your
  `brand` when given. No title, chips or theme toggle. The jobs UI's API docs is one tab; its HTTP and
  WebSocket pages are reached from it. The docs viewer's bar names the one
  section matching its document.
- **`"none"`** draws no nav and no header. The security UI keeps a thin bar
  with the scope picker and the break-glass badge, so the operator can
  change scope and always sees an elevated session; the jobs UI and the docs
  viewer show the screen alone.
- **The keyboard shortcuts** work in every mode.
- **Checked when the UI is created**: anything else throws the UI's
  `ConfigError`. The CSP is unchanged.

### Your brand

Every UI takes `brand`, the same shape everywhere: the server functions,
the mounts, the embeds and the idle timeout.

```ts
const brand = {
  name: "Acme",                    // required: after the page title, and the logo's text
  logo: "/brand/acme.svg",         // a path on this origin, or a data:image/svg+xml URL
  logoDark: "/brand/acme-dark.svg", // shown instead under a dark scheme
  homeUrl: "https://acme.example", // where the logo and name link; a path or an http(s) URL
};
jobsUi({ api, brand });
securityUi({ api, brand, shell: "tabs" });
```

- **With `"full"` or `"tabs"`** the logo and name come first in the header
  or bar, linking to `homeUrl` when given. On a phone a brand with a logo
  shows the logo alone, its name still read out by screen readers. The
  docs viewer, which has no header, draws one row: the brand, then its
  title.
- **With `"none"`** nothing is drawn: your page's frame carries its own
  brand. That is a mount's default.
- **The served page's `<title>`** becomes `"<title> · <name>"` (`"Jobs · Acme"`);
  a mount leaves your page's title alone.
- **The idle timeout's lock screen** shows the logo above its heading, and
  its `appName` defaults to the brand's name ("Acme is locked").
- **The logo is decorative** (`alt=""`): the name beside it is its text.
  `logoDark` replaces `logo` under the dark scheme, the system's or the
  theme toggle's.
- **Checked when the UI is created**: a missing or empty `name`, an unknown
  key, a logo that is not a path on the page's origin or an SVG `data:` URL
  (the pages' CSP allows images from nowhere else; a served UI also takes a
  URL on one of its [`imageSources`](#images-and-your-stylesheet-on-a-served-page)), or a `homeUrl` that is
  neither a path nor an `http(s)` URL throws the UI's `ConfigError`, or a
  mount's `TypeError`. The CSP is unchanged. Brand colours go through
  [`theme`](#colour-themes).

### Hiding sections

The jobs and security UIs take `sections`, one key per section id, on
unless `false`:

```ts
jobsUi({ api, sections: { providers: false, events: false } });
securityUi({ api, sections: { agents: false, sessions: false } });
mountSecurityUi(element, { apiBase, basePath, sections: { audit: false } });
```

- **The ids are the sections'**: `JOBS_SECTIONS` and `SECURITY_SECTIONS`
  below (`SecurityUiSectionId` names the security UI's). The jobs UI also
  keeps its two groups, `manage` (every screen but the API docs) and
  `docs`.
- **A section turned off** leaves the nav, and a link or bookmark to one of
  its pages shows "Not available here" with a way back to the start page,
  rather than the not-found screen. With the first section (Overview,
  Analytics) off, the start page opens the first section left. That
  includes the jobs UI's `summoning: false`: `/summon` says it is not
  available here, where it was a 404 before.
- **Its words are messages**: `kit.section.unavailable.title`,
  `kit.section.unavailable.description` (with `{section}`, the section's
  name) and `kit.section.unavailable.action`, which `messages` replaces per
  language like any other.
- **It is presentation, not access control.** The API's permissions still
  decide what a caller may read and do, and a request made without the UI
  is answered as before.
- **Checked when the UI is created**: a value that is not a boolean throws
  the UI's `ConfigError` (a mount's `TypeError`); so do an unknown security
  section id, every security section off, and the jobs UI's `manage` and
  `docs` both off. The docs viewer has one screen and takes no `sections`.

**The sections are data**, from each UI's browser entry, so a page's own
side menu lists what the UI's nav lists:

```ts
import { JOBS_SECTIONS, sectionsFor } from "@bunnery/ui/jobs/browser";

// { id, label, path, needs }: `path` is under the UI's basePath.
const menu = sectionsFor(JOBS_SECTIONS, (action) => permissions.actions[action] === true);
```

- `JOBS_SECTIONS`, `SECURITY_SECTIONS` and `DOCS_SECTIONS`, each
  `{ id, label, path, needs }`, in the UI's nav order.
- `needs` is the permission the section needs (a @bunnery/jobs action, a
  @bunnery/security permission), a list of which any one is enough (the jobs
  UI's Overview: `metrics.read` or `queues.list`), or `null`.
- `sectionsFor(sections, can)` keeps those needing nothing and those whose
  permission `can` grants, the filter the UI's own nav applies. The jobs UI
  then also leaves out a section its API does not serve (its mode and
  features, the `sections` option), so a menu built from permissions alone
  may link to a page the UI answers with its not-found screen.
- **For the jobs UI, use `jobsSectionsFor(meta, can, sections?)`**: the
  exact list its own nav shows, permission and what the API serves
  together, from the API's `GET <api>/meta` body and the `can` above
  (`sections` is the UI's `sections` option, every part on by default; pass
  the menu the same one the UI has):

  ```ts
  import { jobsSectionsFor } from "@bunnery/ui/jobs/browser";

  const meta = await (await fetch("/admin/jobs-api/meta")).json();
  const menu = jobsSectionsFor(meta, (action) => permissions.actions[action] === true);
  ```

  The security UI's sections hang on permission alone, so `sectionsFor` is
  its whole rule; leave out the ids you turned off with `sections` as well.
- The docs viewer's two sections need nothing; it shows only the one
  matching its document.

**Their names in your reader's language**: `label` is the English. Each
section's name is the message `<ui>.sections.<id>` (`jobs.sections.queues`,
`security.sections.bans`, `docs.sections.http`), which `messages` replaces
per language like any other, and the UI's own nav and tabs show it.

- **Without mounting**, `jobsSectionLabels(messages?)`,
  `securitySectionLabels(messages?)` and `docsSectionLabels(messages?)`
  (each from its UI's browser entry) name every section by id from one
  locale's messages, the object you give the UI under `messages[locale]`,
  formatted as the UI formats it (`''` is one apostrophe). A section without
  a message keeps its English, and a message that does not fit (it names an
  argument or a tag) is skipped with one console warning, as the UI skips
  it. They carry the UI's message formatter: an app importing one alone
  bundles about 10 KiB (4 KiB gzipped).

  ```ts
  import { jobsSectionLabels, jobsSectionsFor } from "@bunnery/ui/jobs/browser";

  const names = jobsSectionLabels(messages.fr); // { queues: "Files d'attente", … }
  const menu = jobsSectionsFor(meta, can).map((s) => ({ href: s.path, text: names[s.id] }));
  ```
- **Beside a mounted or embedded UI**, the names it shows are its to tell:
  the host's messages, a built-in translation, what a source loaded and what
  a machine translator answered later. `onSectionLabels(labels)` is called
  with every section's name once the UI has first rendered, and again
  whenever one changes (a new locale, a message arriving); `onLocaleChange(locale)`
  with the locale shown, at first and after each change; a mount's
  `ui.sectionLabels()` answers the names at any time (their English until
  it first renders). The sign-in pages have no sections, and their mount's
  `sectionLabels()` answers `{}`.

  ```ts
  const ui = mountJobsUi(element, {
    apiBase, basePath, locales: ["en", "fr"], messages,
    onSectionLabels: (names) => renderMenu(names),
    onLocaleChange: (locale) => (document.documentElement.lang = locale),
  });
  ```

## Forms

Every text field in every UI shows a concrete example of what to type
(`e.g. checkout-api`, `203.0.113.0/24`, `e.g. */5 * * * *`, the JSON's
shape) beside its label, which stays: a placeholder is a hint, never the
label. A select that can be empty shows a "Choose a …" option first (or
an "Any" choice); one that always holds a value (a sort order, a page size)
shows none, since a placeholder is for an empty field. Checkboxes, dates and
files have none. The kit's `TextInput`, `NumberInput` and `JsonEditor`
require a `placeholder`, and `Select` either a `placeholder` or `alwaysSet`;
a test reads every app's fields so no raw one goes without.

## The mount stylesheet

Each UI also ships its stylesheet **scoped to a mount element**, for a page
that shows the UI inside its own layout ([Mounting a UI in your
page](#mounting-a-ui-in-your-page)):

```ts
import "@bunnery/ui/jobs/mount.css";     // a bundling host
// also /security/mount.css and /docs/mount.css
```

It is the UI's own page stylesheet, rewritten when the package is built:

- **Every rule sits under the UI's root**, `[data-bun-ui="jobs"]`, an
  element the UI creates inside the host's: nothing of the UI's reaches the
  host's page.
- **A guard comes first**: the root starts from initial values and every
  element in it from the browser's own styles, so the host's universal and
  element rules (`* { font }`, `button { … }`) do not reach in. A host rule
  more specific than that (`.card p` around the root) still does.
- **`rem` is the reader's size**, not the host's: a host with
  `html { font-size: 62.5% }` does not shrink the UI.
- **Its keyframes are renamed** (`bun-ui-jobs-spin`), so a host's `spin`
  does not replace the UI's.
- **Not in a cascade layer**: the CSS spec ranks a host's unlayered rules
  above every layer, so a layered UI would lose to any global rule.

**To restyle a mounted UI on purpose**, set [the custom
properties](#the-custom-properties) on the root
(`[data-bun-ui="jobs"] { --accent: #0f766e; }`), or pass the `theme`
option's colours, or write a selector at least as specific as the UI's
(`[data-bun-ui="jobs"] .btn { … }`) in a stylesheet linked after it. The
kit's class names are not a public API. The idle timeout's screens (the
warning, the lock, the covered page) render inside the root too, a native
`<dialog>` in the top layer included, so they follow the theme and a restyle
like the rest of the UI.

Within a UI's own page nothing changes: the page links its usual
stylesheet, byte for byte the same, and never the mount one. The router
serves the mount stylesheet as a hashed asset under `<basePath>/assets/`
like the rest (a custom theme's colours get a scoped copy too).

## Mounting a UI in your page

A page of your own (an admin app with its own header and side menu) can show
a UI in its content area instead of linking to the UI's page. One function
per UI, from its own entry:

```ts
import { mountJobsUi, type MountedUi } from "@bunnery/ui/jobs/mount";
import "@bunnery/ui/jobs/mount.css";

const ui: MountedUi = mountJobsUi(document.getElementById("content")!, {
  apiBase: "/admin/jobs-api",   // the management API
  basePath: "/admin/jobs",      // where your page routes the UI's paths
  // optional, all of them:
  shell: "none",                // "none" (default): your menu is the nav; "tabs"; "full"
  theme: "inherit",             // (default) your page's; or "system", "light", "dark", or { mode, light, dark }
  themeSource: () => (darkMode() ? "dark" : "light"),
  layout: { align: "left" },    // default left, no width cap: your area decides
  locale: "auto",               // (default) your page's language, then the browser's; or a tag
  localeSource: () => document.documentElement.lang,
  messages: { fr: frMessages }, // as jobsUi()'s
  sections: { summoning: false }, // mountJobsUi only: leave a section out (default: all shown)
  headers: () => ({ authorization: `Bearer ${token()}` }), // per request
  credentials: "include",       // default "same-origin"
  csrfHeader: "x-jobs-csrf",   // the API's CSRF header; false for none (the default)
  unauthorized: { redirectTo: "/login" }, // as jobsUi()'s: returnTo and [401] by default
  onNavigate: (path, { replace }) => router.go(path, { replace }), // your router owns history
  onUnauthorized: (status) => signIn(),
  onLocaleChange: (locale) => menu.setLang(locale), // the language shown, at first and on each change
  onSectionLabels: (names) => menu.setNames(names), // each section's name, at first and on each change
  fetch: tracedFetch,           // every API request goes through it; default: the page's fetch
  encryptor,                    // createEncryptor() of @bunnery/encryption: the API requests encrypted
});
ui.navigate("/queues/emails");  // when your router moves
ui.setTheme("dark");            // or { mode: "dark", dark: { accent: "#2dd4bf" } }
ui.setLocale("fr");             // or "auto": read localeSource() again
ui.sectionLabels();             // { overview: "Vue d'ensemble", queues: "Files d'attente", … }
ui.unmount();                   // nothing is left behind
```

`mountSecurityUi` (`/security/mount`, with `apiBase`, `basePath`) and
`mountDocsUi` (`/docs/mount`, with `documentUrl`, `basePath`) take the same
options. `csrfHeader` is a header name or `false` everywhere, on the server
functions, the mounts, the embeds and the idle timeout; the security API
checks one on every change, so the security UI and the idle timeout refuse
`false` and send `x-bun-security-csrf` when it is unset. A page that already serves the UI with `jobsUi()` can pass its
`ui.config` as it is (`mountJobsUi(el, { ...ui.config })`): the fields only
the UI's own page needs are accepted and ignored.

- **The UI renders in a `<div data-bun-ui="jobs">` it creates** inside your
  element, which it leaves exactly as you styled it; `unmount()` removes the
  div, and every timer, listener, socket and request with it.
- **History**: by default the UI pushes your page's history and follows
  back and forward. With `onNavigate`, it hands you every navigation (the
  full path, and whether it replaces the entry) and shows the screen at
  once; call `navigate()` when your own route changes. A URL outside
  `basePath` renders nothing: that page is yours.
- **Its sections** for your menu are `JOBS_SECTIONS` and the rest, named
  in the language the UI shows by `onSectionLabels` and `sectionLabels()`
  ([Frame and sections](#frame-and-sections)).
- **Text size** follows the reader's browser default, whatever your
  `<html>` font size: the module measures it once.
- **Keyboard shortcuts** act only when the key is pressed inside the UI.
- **The live updates** of the security UI read through `headers()`; the jobs
  UI's are a WebSocket, which cannot carry headers, so it authenticates by
  cookie. The security UI's stream reconnects after a `429`, a `5xx` or a
  lost connection, and gives its connection back when the page is hidden
  (`pagehide`, the back/forward cache), reopening it when the page comes
  back ([Live updates](guides/security.md#live-updates)). The jobs UI's
  socket does the same: closed on `pagehide`, reconnected and resumed when
  the page comes back ([Refreshing](guides/jobs.md#refreshing)).
- **React is bundled in** (any page, React or not, any React version).
- **Your bundler owns its splitting.** The module's lazy screens are plain
  `import()`s, with no preload table of the package's own: re-bundled, your
  output names only its own chunk files (#880). Loaded from the UI's router
  instead, a screen's chunks are found as the browser reads them.
- **With `shell: "full"`, the side nav follows the window, not your
  area** ([Frame and sections](#frame-and-sections)): from 768 to 1279px it
  is a 56px icon rail, and below 768px it is a drawer behind a menu button
  in the UI's header, drawn `position: fixed` over your whole page (with a
  backdrop) while open. A host that puts the UI in a narrow column of a
  wide page gets the rail or the full nav, whatever the column's width; the
  default `shell: "none"` draws no nav, so your own menu is unaffected.
- **Give it a plain element**, not a `<main>`: the UI renders its own
  `<main>` landmark and its screen's `<h1>`, so your page keeps its own
  header and navigation landmarks beside them, as in the [host-shell
  demo](../../playground/README.md).

**Every API request a mounted UI makes goes through `fetch`** when you
pass one: the screens' reads, the mutations, the documents, the security
UI's live stream and its audit export, the docs viewer's document and its
"try it". It is called as `fetch(url, init)`, `url` a string under
`apiBase` (the document's address for the docs viewer) with its query, and
`init` with the `method`, the `headers` (the UI's own, its CSRF header
among them, over those of `headers()`), the `credentials`, a string `body`
when there is one, and the `signal` that cancels it. Return the `Response`
as `fetch` does, its body unread. Use it to trace, sign or route requests;
without it the UI calls the page's `fetch`, looked up per request.

**`encryptor` encrypts them.** Pass what `createEncryptor()` of
`@bunnery/encryption` returns for your API's public key, and put the API
behind `encryptedRoute()` of `@bunnery/encryption/http`
([Encrypt the consoles](https://bunnery.kingsleyweb.net/encryption/how-to/encrypt-the-consoles/)).
Each request goes out encrypted, method, path and query sealed with it, and
each answer is opened before the UI reads it. The UI never imports
`@bunnery/encryption`: the encryptor loads `encryptedFetch()` itself at the
first request, so an app that passes no `encryptor` bundles none of it.
`@bunnery/encryption` is an optional peer, for its version: the
`encryptor` option needs the same version as `@bunnery/ui` or later.
With `fetch` as well, the UI encrypts first and hands `fetch` the encrypted
request, with the encrypted bytes as a `Uint8Array` body. A server behind
`encryptedRoute()` answers a UI mounted without `encryptor` with `415`.
The docs viewer encrypts its document, and the try-it request of each
operation the document marks with `x-bunnery-encryption`, the same rule as
the served viewer's ([Encrypting a served page's
requests](#encrypting-a-served-pages-requests)); an unmarked operation is
tried in plain text, as its route expects. That rule is the docs
viewer's alone: the jobs UI's API reference sends its try-it requests through
the UI's own client, so they are encrypted like every other call to its API,
whatever the API's document marks. A docs viewer pointed at a management
API's own `/openapi.json`, behind an `encryptedRoute()` the app put in front
of the API, finds its operations marked when the API is made with
`encrypted` (`createJobsApi({ encrypted: true })`, `createSecurityApi({
encrypted: { paths } })`, @bunnery/jobs and @bunnery/security of the same
version or later).

**The jobs UI's live updates are encrypted too**, when its API's socket is:
`createJobsApi`'s `websocket.encryption` (@bunnery/jobs of the same
version as this UI or later), whose `/meta` then says
`websocket.encrypted`. With `encryptor`, the UI
connects only with the `bun-jobs.v1.encrypted` subprotocol, over the
encryptor's own socket, and never in plain text: against a socket that is
not encrypted it opens none, says so in its live status, and refreshes by
polling ([Refreshing](guides/jobs.md#refreshing)). Attach the socket before
`encryptedRoute()`, which would refuse its upgrade
([Encrypt the consoles](https://bunnery.kingsleyweb.net/encryption/how-to/encrypt-the-consoles/)).
A jobs UI mounted without `encryptor`, or one older than this version, is
refused by an encrypted socket and polls too. The console's socket is
`connectJobsLive()` of `@bunnery/jobs/api/contract`, which an app, a
service or a CLI can use to read the same events
([Watch live events](https://bunnery.kingsleyweb.net/jobs/how-to/watch-live-events/)).

What it does not cover:

- the security UI's step-up page, which `securityUi()` serves as a page of
  its own in a popup, and the page a sign-in redirect leads to;
- the docs viewer's try-it requests of the operations its document does not
  mark as encrypted;
- the pages the UIs serve at their own address, which take `encryption`
  instead ([Encrypting a served page's
  requests](#encrypting-a-served-pages-requests)).

**Without a bundler**, load the module from the UI's router: `jobsUi()`
serves `<basePath>/mount.js` and `<basePath>/mount.css` (revalidated on
every load), and `jobsUiMountTags(ui)` (with `securityUiMountTags` and
`docsUiMountTags`) gives the hashed files with their SRI digests, for your
page's `<head>`:

```ts
const tags = await jobsUiMountTags(ui, { nonce });
// <head>: tags.html, the stylesheet links and a modulepreload of the module
// your script: const { mountJobsUi } = await import(tags.module.href);
```

Your page's CSP must allow the module and its chunks (`script-src` your
origin), the stylesheet (`style-src`) and the API (`connect-src`).

### With your own React: `/jobs/embed` and `/security/embed`

A React 19 app can render the jobs and security UIs as components, with its
own React instead of the copy the mounts bundle, inside its own providers,
error boundaries, `Suspense` and routes. Your bundler builds them from
source. Each takes its mount's options as props, plus `location`:

```tsx
import { JobsConsole } from "@bunnery/ui/jobs/embed";
import { SecurityConsole } from "@bunnery/ui/security/embed";
import "@bunnery/ui/jobs/mount.css";
import "@bunnery/ui/security/mount.css";

function JobsPage() {
  const location = useLocation(); // your router's
  const navigate = useNavigate();
  return (
    <JobsConsole
      apiBase="/admin/jobs-api"
      basePath="/admin/jobs"
      theme={darkMode ? "dark" : "light"}
      headers={() => ({ authorization: `Bearer ${token()}` })}
      onNavigate={(path, { replace }) => navigate(path, { replace })}
      location={location.pathname}
    />
  );
}

<SecurityConsole apiBase="/admin/security-api" basePath="/admin/security" shell="tabs" />;
```

```bash
bun add react@^19.2.0 react-dom@^19.2.0 @tanstack/react-query@^5.90.0 @bunnery/client
bun add @bunnery/jobs        # for <JobsConsole>; @bunnery/security for <SecurityConsole>
```

- **It renders a `<div data-bun-ui="jobs">`** (or `"security"`) where you
  place the component, which the same `mount.css` styles, as for the
  mount. Neither entry imports a stylesheet, so none of the UI's rules
  reaches your page unscoped.
- **History**: without `onNavigate` it pushes your page's history and
  follows back and forward, as the mount does. With `onNavigate`, it hands
  you every navigation and shows the screen at once, and `location` (your
  router's current path, read on every render) is how your own navigation
  reaches it, in place of the mount's `navigate()`. A `location` without a
  query keeps the query the UI put in the URL (a filter). Outside
  `basePath` it renders its root and nothing in it.
- **It keeps its own router and query cache** (TanStack Query's, from your
  installed copy), unless you hand it yours.
- **`queryClient`**: your app's own TanStack Query client (the one in your
  `QueryClientProvider`). The UI's queries and mutations then live in its
  caches, so your devtools and persister see them, under keys of their own:
  a key the UI shares with yours (`["meta"]`) is two entries, never one.
  They keep the UI's own retries and stale times. What the UI does to all
  of its queries (the reset when another person signs in, the cache
  emptied when it unmounts) touches its own alone; your client is never
  cleared or closed. Read when it mounts.

  ```tsx
  const queryClient = useQueryClient();
  <JobsConsole apiBase="/admin/jobs-api" basePath="/admin/jobs" queryClient={queryClient} />;
  ```
- `apiBase`, `basePath`, the transport (`fetch`, `headers`, `credentials`,
  `encryptor`, `csrfHeader`), `shell`, `layout`, `queryClient` and the rest
  of the configuration are read when it mounts (give it a new `key` to change
  them). `theme`, `themeSource`, `location` and the callbacks
  (`localeSource`, `onLocaleChange` and `onSectionLabels` among them) are
  read on every render; the last two tell your menu the language and the
  sections' names, as a mount's do.
- **Language**: it takes the mount's language options (`locale`,
  `fallbackLocale`, `locales`, `messages`, `i18n`, `machineTranslation`,
  `localeSource`) and renders inside the kit's language provider, `lang`
  and `dir` on its root. A new `locale` prop switches the language as a
  mount's `setLocale()` does (`"auto"` chooses again); `fallbackLocale`,
  `locales`, `messages`, `i18n` and `machineTranslation` are read when it
  mounts.
- **Bundle it with code splitting** (`splitting: true` in `Bun.build`,
  Vite's and webpack's default). The UI's whole English, which
  `machineTranslation: "ahead"` sends to the translator (about 150 KiB),
  is an `import()`: split, it is a chunk of its own that only that mode
  loads; without splitting it is inlined in your bundle in every mode.
- **Place it in a plain element**, not in a `<main>` of yours: the UI
  renders its own `<main>` landmark and its screen's `<h1>`.
- **Unmounting it** closes every timer, listener, socket and request it
  opened.
- A missing `apiBase` or `basePath`, a bad `fetch`, `encryptor`,
  `queryClient`, `csrfHeader` or `unauthorized`, or (for
  `<SecurityConsole>`) a bad `idleText` throws a `TypeError` when it first
  renders, naming the component. `csrfHeader` and `unauthorized` are
  checked by the mount's rules.
- `react`, `react-dom`, `@tanstack/react-query`, `@bunnery/client` and the
  UI's own package (`@bunnery/jobs`, `@bunnery/security`) are optional
  peers of these entries alone: the app's source imports them.

### The sign-in pages: `/auth/mount` and `/auth/embed`

The sign-in pages mount the same way, in your page's layout. They read the
configuration `authUi()` serves at `<basePath>/config.json` (pass
`configUrl`), or take it as an object you already have (`config`); give one
of the two. Until it arrives they show a loading card, and a retry if it
does not.

```ts
import { mountAuthUi } from "@bunnery/ui/auth/mount";
import "@bunnery/ui/auth/mount.css";

const ui = mountAuthUi(document.getElementById("content")!, {
  configUrl: "/auth/config.json",  // authUi()'s configuration
  basePath: "/account",            // where your page routes the pages (default: authUi()'s)
  onSignedIn: ({ target }) => router.push(target),
  onSignedOut: ({ target }) => router.push(target),
  onNavigate: (path) => router.push(path),
});
```

| Option | What it does |
|---|---|
| `config` / `configUrl` | `authUi()`'s configuration, or where to read it. Exactly one; neither or both is a `TypeError`. |
| `basePath` | Where your page routes the pages' paths. Default: the configuration's, or with `configUrl` the folder it is read from (`/auth` for `/auth/config.json`). |
| `authBase` | better-auth's base URL in place of the configuration's. |
| `onSignedIn({ target })` | Called once a person is signed in, with the checked `returnTo` or `afterSignIn`, instead of a page load to it. |
| `onSignedOut({ target })` | Called once a person is signed out, with `afterSignOut`, instead of a page load. |

The kit's other mount options apply (`theme`, `layout`, `headers`,
`credentials`, `fetch`, `encryptor`, `onNavigate`, the language options). A
React 19 app renders the same pages with its own React through
`<AuthUi>` from `@bunnery/ui/auth/embed`, which takes these options as
props plus `location`, as `<JobsConsole>` does; link `mount.css` for it too.
`react`, `react-dom` and `@bunnery/client` are optional peers that
`/auth/embed` alone needs. The mount draws a CAPTCHA by itself; the embed
draws one only when you pass `captcha`, a function importing
@bunnery/security's browser entry (`captcha={() =>
import("@bunnery/security/challenge/browser")}`, typed `AuthCaptchaModule`),
so that @bunnery/security is an optional peer too, needed only then. Without
it, a form better-auth guards with a CAPTCHA is sent without a token, and the
console says why.

```tsx
import { AuthUi } from "@bunnery/ui/auth/embed";
import "@bunnery/ui/auth/mount.css";

<AuthUi
  configUrl="/auth/config.json"
  basePath="/account"
  location={location.pathname + location.search}
  onNavigate={(path) => navigate(path)}
  onSignedIn={({ target }) => navigate(target)}
/>;
```

To put one page inside your own layout instead (your header, your
heading, the form in a column), wrap the layout in `<AuthUiProvider>`,
which takes the same options plus `hrefs`, and place the page's component
in it. It reads the configuration once and the session, and draws
nothing itself. Each page is its card at your layout's width (440px at most,
`--auth-card-width`), over your page's own background, and keeps its
border on a phone, where the pages' own frame runs the card edge to edge.

```tsx
import { AuthUiProvider, SignInForm, useAuthUi } from "@bunnery/ui/auth/embed";
import "@bunnery/ui/auth/mount.css";

<AuthUiProvider
  configUrl="/auth/config.json"
  hrefs={{ signUp: "/register", forgotPassword: "/forgot" }}
  onNavigate={(path) => navigate(path)}
>
  <MarketingHeader />
  <h1>Welcome back</h1>
  <SignInForm onSignedIn={({ target }) => navigate(target)} />
</AuthUiProvider>;
```

- **The pages:** `SignInForm`, `SignUpForm`, `ForgotPasswordForm`,
  `ResetPasswordForm`, `VerifyEmail`, `TwoFactorForm`, `TwoFactorSetup`,
  `MagicLinkForm`, `AccountProfile`, `AccountSecurity`, `AccountSessions`,
  `Organizations`, `AcceptInvitation` (which takes `invitationId`) and
  `ConfirmIdentity` (`/confirm`, always in place: once confirmed it goes
  back to `returnTo` or calls `onSignedIn`). Each
  is the full UI's page, in its own `<div data-bun-ui="auth">`, titled with
  an `h2` under your heading, and it leaves the tab's title alone. Each
  imports its own page only, so a bundle with `SignInForm` alone has none
  of the others.
- **Bundle them with code splitting** (`splitting: true` in `Bun.build`,
  Vite's and webpack's default). The pages' whole English, which
  `machineTranslation: "ahead"` sends to the translator (about 26 KiB), is
  an `import()`: split, it is a chunk of its own that only that mode loads;
  without splitting it is inlined in your bundle in every mode.
- **Its links** (its "Create one", the next step of a sign-in) go to your
  `hrefs` entry for that page, by name (`signIn`, `signUp`, `checkEmail`,
  `forgotPassword`, `resetPassword`, `verifyEmail`, `signOut`,
  `twoFactor`, `twoFactorSetup`, `magicLink`, `emailCode`, `account`,
  `accountSecurity`, `accountSessions`, `organizations`, `confirm`), with the query
  they carry (`returnTo`, a token). A page with no entry is `authUi()`'s
  own under `basePath`. They go through `onNavigate`, or with a page load
  without it. A page reads its query (a reset link's `token`) from your
  page's address.
- **Signing in** calls the page's `onSignedIn`, else the provider's, else
  loads `target`.
- **`useAuthUi()`** gives your own header `status` (`"loading"`, `"ready"`,
  `"failed"`), `session` (`{ user, session }` or `null`, read again after
  every sign-in and sign-out), `description` (the sign-in methods), and
  `refresh()` and `signOut()`.

## The idle timeout over your own app: `/idle/mount`

`@bunnery/security`'s idle timeout (`createSecurityApi`'s session policy:
sign out or lock an inactive operator) works in any page that asks its
control plane, not only in the security UI. `mountIdleTimeout()` puts the
security UI's own screens over your app, whatever renders it (React of any
version, another framework, none): the warning popup with its countdown and
"Stay signed in", the lock screen (the password and/or authenticator code,
as the session asks, with the tries left, and "Sign out instead") and the
signed-out screen.

```ts
import { mountIdleTimeout } from "@bunnery/ui/idle/mount";
import "@bunnery/ui/idle/mount.css";

const idle = mountIdleTimeout(document.getElementById("app")!, {
  apiBase: "/admin/security-api", // the control plane's basePath: its /session routes
  appName: "Back office",         // "Back office is locked"
  // optional, all of them:
  brand: { name: "Acme", logo: "/brand/acme.svg" }, // its logo on the lock screen; appName defaults to its name
  who: "Ada Obi (ada@example.com)", // on the lock screen
  csrfHeader: "x-bun-security-csrf", // (default) the control plane's
  locale: "auto",                 // the language options every mount takes
  messages: { fr: { "kit.idle.lockTitle": "{app} est verrouillé" } },
  localeSource: () => document.documentElement.lang,
  headers: () => ({ authorization: `Bearer ${token()}` }),
  fetch: tracedFetch,             // every call goes through it; default: the page's fetch
  encryptor,                      // createEncryptor() of @bunnery/encryption
  theme: "inherit",               // or { mode, light, dark }, as the mounts take it
  onCoveredChange: (out) => (out ? queries.pause() : queries.resume()),
  onSignedOut: () => router.go("/sign-in"),
  onSignIn: () => router.go("/sign-in"), // "Sign in again"; default: reload the page
});
router.afterEach(() => idle.report("navigation")); // what the page cannot see
api.on401((code) => {
  if (code === "session_locked") idle.refused("locked");
  if (code === "session_expired") idle.refused("expired");
});
idle.unmount();
```

- **Your app's element leaves the page while it is covered**: until the
  first answer, while the session is locked, and once signed out. It is put
  back where it was, with what was typed, its scroll positions and focus,
  so nothing of your data shows (or is read by an extension) behind the
  lock. Your renderer keeps rendering into it meanwhile.
  `onCoveredChange` tells you when, so you can stop polling. `unmount()`
  always puts it back.
- **The screens render in a `<div data-bun-ui="idle">`** appended to the
  `<body>` (or to `container`), never inside your element. `mount.css` is
  scoped to it as every UI's mount stylesheet is
  ([The mount stylesheet](#the-mount-stylesheet)).
- **It asks `GET /session` at once.** The control plane only locks a
  session whose page has asked it, so the lock screen can show; a session
  of a page that never asked is signed out instead.
- **The lock screen shows the field the session names** (`idle.unlockWith`
  in the `/session` answers): the password field (`autocomplete=
  "current-password"`), the authenticator code (`inputmode="numeric"`,
  `autocomplete="one-time-code"`), or both.
- **Activity anywhere on the page counts**: pointer, keyboard and scroll.
  Tabs on the same `apiBase` (the security UI's included) tell each
  other, so working in one keeps the others open and a lock reaches all.
- An API without the session routes (an older `@bunnery/security`), or a
  caller who is not signed in, answers as "no idle timeout": your app
  shows, and your own sign-in deals with it.
- **Its language** is set as every mount's ([Language and
  direction](#language-and-direction)): `locale`, `fallbackLocale`,
  `locales`, `messages` and `localeSource`, and `idle.setLocale("fr")` (or
  `"auto"`) switches it. `messages` takes the screens' keys,
  `IdleUiMessageKey` (`kit.idle.warningTitle`, `kit.idle.timeLeft`,
  `kit.idle.triesLeft`, …), so a misspelled one does not compile; their
  English is in `IdleUiText`. `lang` and `dir` go on the screens' root,
  never on your page. `idleText` still works, as the security UI's, and is
  deprecated the same way: one console warning naming the keys, and a
  `TypeError` for a key set in both.

### With your own React: `/idle/embed`

A React 19 app can render the same timeout as a component, with its own
React instead of the copy `/idle/mount` bundles. Your bundler builds it
from source. It takes the mount's options as props, and your app as its
children:

```tsx
import { IdleTimeout, useIdleTimeout } from "@bunnery/ui/idle/embed";
import "@bunnery/ui/idle/mount.css";

createRoot(document.getElementById("root")!).render(
  <IdleTimeout
    apiBase="/admin/security-api"
    appName="Back office"
    who={operator.name}
    encryptor={encryptor}
    queryClient={queryClient}
    onCoveredChange={(out) => (out ? queryClient.cancelQueries() : queryClient.invalidateQueries())}
    onSignedOut={() => navigate("/sign-in")}
  >
    <App />
  </IdleTimeout>,
);

function Router() {
  const idle = useIdleTimeout(); // null outside <IdleTimeout>
  useEffect(() => idle?.report("navigation"), [location.pathname]);
  // idle.covered, idle.refused("locked"), idle.signOut()
}
```

- Your app renders from the first answer on, and while the session is locked
  it stays rendered (React state, typed input) but out of the document, as
  with the mount.
- The screens render in a portal to a `<div data-bun-ui="idle">` appended to
  `<body>` (or `container`), never inside your tree, so `mount.css` styles
  them and none of it reaches your page. The entry imports no stylesheet
  of its own.
- **`queryClient`**: your app's TanStack Query client. Its queries are
  reset after signing out and when another person signed in meanwhile (in
  another tab), so nothing cached for the last person is shown to the next. That is
  all it does: stopping and refetching while the page is covered stays
  with `onCoveredChange`, as above. Anything else with a `resetQueries()`
  method works too; a value without one throws a `TypeError` when it first
  renders.
- `apiBase`, the transport (`fetch`, `headers`, `credentials`, `encryptor`,
  `csrfHeader`), `idleText`, `container`, `fallbackLocale`, `locales` and
  `messages` are read when it mounts (give it a new `key` to change them).
  `theme`, `who`, `queryClient` and the callbacks (`localeSource` among
  them) are read on every render, and a new `locale` switches the language
  as the mount's `setLocale()` does.
- `react` and `react-dom` 19 are optional peers of this entry alone. No
  other entry needs them.

## What a UI serves

Each router answers `GET` and `HEAD`, relative to its `basePath`, and the
one `POST` below (other methods fall through to the host):

- `/assets/:file`: the hashed bundle files (and a [colour theme](#colour-themes)'s
  `theme-<hash>.css`), with
  `Cache-Control: public, max-age=31536000, immutable`, an ETag (a matching
  `If-None-Match` gets 304) and `nosniff`. An unknown file gets a 404
  problem, never the shell.
- `/` and every other path: the HTML shell, with a fresh CSP nonce,
  `Cache-Control: no-store`, `Referrer-Policy: no-referrer`, SRI
  `integrity` on every script and stylesheet, and the UI's config inlined as
  escaped JSON (never a secret).
- `/mount.js` and `/mount.css`: the [mount module](#mounting-a-ui-in-your-page)
  (re-exporting its hashed file) and the scoped
  [mount stylesheet](#the-mount-stylesheet), revalidated on every load
  (`Cache-Control: no-cache` and an ETag), for a page that cannot know the
  hashed names; `jobsUiMountTags()`, `securityUiMountTags()` and
  `docsUiMountTags()` give those, with SRI.
- `/i18n/<locale>.json`: a language's messages, for a page that switches
  to it.
- `POST /i18n/<locale>/wanted`, with `i18n` and its translator in
  `"on-demand"` or `"ahead"`: the page's request for the text its screen
  lacks, a JSON body `{ "keys": [...] }` of at most 500 of the UI's own
  keys. It needs the UI's `csrfHeader` (when the UI has one) and JSON, is
  refused to a cross-site request, and sits behind `middleware` and
  `authorize`. It waits for the translator at most its
  `limits.timeoutMs` (10 seconds), and answers `{ "messages": { key: text } }`
  with what arrived. An unknown key, more than 500 or a body over 64 KiB
  is a 400; a language not offered, or `"off"`, a 404.
- `/document.json`: the docs viewer's document, when `document` is a thunk.
- `/config.json`: the sign-in pages' configuration, with `Cache-Control: no-store`.

This holds for each UI (`jobsUi()` at `/jobs`, `securityUi()` at
`/security`, `docsUi()` at `/docs`, `authUi()` at `/auth` by default). The
jobs and security UIs' routers leave their API's paths to it when the API is
mounted under the UI's `basePath`, and the sign-in pages' router leaves
better-auth's.

None of these routes is part of your API, so none appears in the document
@bunnery/common's `generateOpenApi()` makes of the app the UI is mounted in: each
is marked `.describe({ hidden: true })`, as `docsRouter`'s routes are. The
document lists only your own routes, with no filter needed.

The published package ships each UI's prebuilt bundle in `dist/<ui>/`
(hashed files and a `manifest.json` with each file's SRI digest), so a UI
serves it with no build step and no build at runtime.

### Images and your stylesheet on a served page

A served UI's page has its own CSP, so two options say what else it may
load. `jobsUi()`, `securityUi()` and `docsUi()` take both:

```ts
jobsUi({
  api,
  imageSources: ["https://cdn.acme.example"],          // added to the CSP's img-src
  brand: { name: "Acme", logo: "https://cdn.acme.example/acme.svg" },
  stylesheet: "/brand.css",                             // linked after the UI's own
});
```

- **`imageSources`**: `http(s)` origins with no path, added after the CSP's
  `img-src 'self' data:`. A `brand.logo` or `logoDark` may then be a URL on
  one of them. Unset, images load from the page's origin and `data:` URLs
  only.
- **`stylesheet`**: a path on the page's origin, linked after the UI's own
  stylesheets so its rules win, for your overrides of [the custom
  properties](#the-custom-properties). It carries no
  `integrity`, so you may change the file without restarting the app. The
  CSP is unchanged: it already allows stylesheets from the page's origin.
- **Checked when the UI is created**: a value that is not an origin, or a
  stylesheet that is not a path on this origin, throws the UI's
  `ConfigError`. A mount and an embed take neither: they live in your page,
  under its CSP and its stylesheets.

### Encrypting a served page's requests

For a server behind `encryptedRoute()` of `@bunnery/encryption/http`, every
served UI takes the public key of that server's decryptor, and its page then
encrypts the requests it sends there and opens every answer, as a mounted UI
does with `encryptor`:

```ts
import { encryptedRoute } from "@bunnery/encryption/http";

app.use(api.basePath, encryptedRoute(decryptor));
app.use(api.basePath, api.router);
const ui = jobsUi({ api, basePath: "/admin/jobs", encryption: { publicKeys: PUBLIC_KEY } }); // "bxp1.…"
```

- **What is encrypted**, with each request's method, path and query sealed:
  - **the jobs and security UIs**: every call to the API, the try-it
    requests of the jobs UI's API reference included, whatever its document
    marks: every route of the UI's own API is behind the one
    `encryptedRoute()`. The jobs UI's live
    updates too, when its API's socket is encrypted (`websocket.encryption`),
    as for a mounted UI, and the security UI's step-up page, which it
    serves;
  - **the docs viewer**: the document when `document` is a URL (behind the
    same `encryptedRoute()`), and the try-it request of each operation the
    document marks with `x-bunnery-encryption`. `encryptedRoute()` records
    that mark on the routes it covers, and `docsRouter()`'s OpenAPI document
    carries it per operation; the try-it request of an unmarked operation is
    sent plain, as its route expects. A document made elsewhere has no marks
    of its own: a management API's own `openapi()`, mounted behind an
    `encryptedRoute()` it cannot see, carries them when the API is made with
    `encrypted` (`createJobsApi({ encrypted: true })`,
    `createSecurityApi({ encrypted })`), and `markEncrypted()` of
    `@bunnery/encryption/http` marks any other. A thunk's document comes from the viewer's own
    `document.json`, plain;
  - **the sign-in pages**: every call to better-auth, the CAPTCHA's retry
    with its token included (below).
- **What stays plain**: the page itself, its bundle and its languages, which
  the UI's own router serves.
- **The page loads `@bunnery/encryption` at its first request**, as a chunk
  of its own: a page served without `encryption` fetches none of it. So
  `@bunnery/encryption` must be installed beside `@bunnery/ui`. Nothing is
  sent before the chunk has loaded: a chunk that fails to load fails the
  request, which is never sent in plain text.
- **Checked when the UI is created**: `publicKeys` is read with
  `@bunnery/encryption`'s own reader, so a wrong key, or the package
  missing, throws the UI's `ConfigError` at start-up rather than in the
  browser.
- **`audience`**, beside `publicKeys`, for a decryptor that checks one
  (`createDecryptor({ keys, audience })`): the same name on both sides, 1 to
  256 characters. The page names it on every request, and a decryptor
  checking another refuses them.
  `encryption: { publicKeys: PUBLIC_KEY, audience: "shop-admin" }`.
- **The key is in the page**, as any public key is: it is the server that
  serves the page that hands it over.
- A mount and an embed take `encryptor` instead
  ([Mounting a UI in your page](#mounting-a-ui-in-your-page)). A sign-in
  mount reading `config.json` ignores its `encryption`.

**The sign-in pages** put the passwords and one-time codes they send out of
reach of anything between the TLS endpoint and better-auth. Put the
`encryptedRoute()` in `mountAuth`'s `before`, and give the pages its public
key:

```ts
import { mountAuth } from "@bunnery/auth";
import { encryptedRoute, memoryReplayStore } from "@bunnery/encryption/http";
import { createDecryptor } from "@bunnery/encryption/server";
import { authUi } from "@bunnery/ui/auth";

const decryptor = createDecryptor({ keys: process.env.ENCRYPTION_PRIVATE_KEYS! });
const sealed = encryptedRoute(decryptor, { replay: { store: memoryReplayStore() } });
// The routes a browser opens from an e-mail or a provider's redirect: a link, not a call.
const OPENED_BY_LINK = /^\/api\/auth\/(?:verify-email|reset-password\/|magic-link\/verify|callback\/|oauth2\/callback\/)/;
mountAuth(app, auth, {
  before: [(req, res, next) => (OPENED_BY_LINK.test(req.path) ? next() : sealed(req, res, next))],
});
const ui = authUi({ auth, basePath: "/auth", encryption: { publicKeys: PUBLIC_KEY } });
app.use(ui.basePath, ui.router);
```

A browser opening better-auth's own routes from a link (the confirmation
and reset e-mails, a sign-in link, a provider's redirect back after a social
sign-in) cannot encrypt that request, so an `encryptedRoute()` over the whole
base path refuses it with `415`. Leave those routes out of it, as above: they
carry a one-time token in the address, not a password. With
`@bunnery/security` installed, register the `encryptedRoute()` on the base
path before `installSecurity()` instead, so its sign-in defences read the
opened body ([@bunnery/auth's sign-in protection](../auth/README.md#bunnerysecurity-and-bunnerycache)). A CAPTCHA token
goes in a header, which stays plain, so a request defence ahead of the
`encryptedRoute()` reads it.

## Tree-shaking

The package is ESM with named exports and one subpath per UI and layer.
`sideEffects` lists only the stylesheets, each UI's browser entry and the
`/docs/embed` entry that imports its screens' stylesheets
(`["**/*.css", "./app/*/main.tsx", "./app/docs/embed.ts"]`), so a bundle
importing one export from a browser entry keeps only what it uses, and a
bundler keeps the stylesheets `/docs/embed` imports. `/jobs/embed` and
`/security/embed` import none: imported for nothing, they add nothing.

## Troubleshooting

- **`Cannot find module "@bunnery/jobs"`** importing
  `@bunnery/ui/jobs` (or `@bunnery/security` importing
  `/security`): install the optional peer, `bun add @bunnery/jobs`
  (or `@bunnery/security`). No other entry needs it.
- **`authUi()` throws a `ConfigError` about `basePath`**: the pages' base
  path is better-auth's or under it, where `mountAuth` answers every request.
  Mount them beside it (`/auth` with better-auth at `/api/auth`), or
  better-auth under them (`basePath: "/auth/api"` in its options).
- **`jobsUi()` throws a `ConfigError` about `basePath`**: the UI's
  `basePath` equals or sits under the API's. Mount the UI elsewhere; the API
  under the UI works.
- **The UI's mutations fail with `CSRF_REJECTED`**: with `apiUrl`, or an API
  that does not expose `api.info`, set `csrfHeader` to the API's
  `csrf.header`.
- **No live updates with `apiUrl` and a dedicated socket port**: the port is
  only discovered at runtime, so it is not in the CSP's `connect-src`. Serve
  the socket on the API's own port in that setup.
- **`docsRouter` says the `"self-hosted"` viewer needs `@bunnery/ui`**:
  install it beside @bunnery/common.
- **TypeScript cannot find `react` or `@tanstack/react-query` in
  `/docs/embed`'s declarations**: install them; they are optional peers that
  only the embed entries need
  ([Embedding the docs screens](#embedding-the-docs-screens-docsembed)).

## Guides and examples

- [guides/jobs.md](guides/jobs.md): the jobs UI in full (screens, URL
  parameters, what each element needs, runners, API docs, security).
- [guides/security.md](guides/security.md): the security UI in full
  (screens, scopes, what each element needs, live updates, step-up,
  break-glass, the idle timeout, accessibility).
- [guides/docs.md](guides/docs.md): the docs viewer and embedding.
- [guides/auth.md](guides/auth.md): the sign-in pages: which pages show,
  the e-mails and texts sign-in sends, brand and words.
- [examples/ui/jobs](https://github.com/bunnery/bunnery/tree/develop/examples/ui/jobs):
  runnable examples, from a quick start to deployments and options.
- [examples/ui/security](https://github.com/bunnery/bunnery/tree/develop/examples/ui/security):
  the security UI's permissions table checked against its API, mounting it,
  its step-up page and its idle timeout.
- [examples/ui/auth](https://github.com/bunnery/bunnery/tree/develop/examples/ui/auth):
  the sign-in pages' table checked against better-auth, your own sign-up
  fields, and the pages in a host's own bundle.
- [examples/ui/docs](https://github.com/bunnery/bunnery/tree/develop/examples/ui/docs):
  the docs viewer's screens in a host's own React bundle.
- [examples/common/13-api-docs](https://github.com/bunnery/bunnery/tree/develop/examples/common/13-api-docs):
  `docsRouter`, including the self-hosted viewer.
