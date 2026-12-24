# One set of options for every @bunnery/ui UI

A sub-plan of [bun-ui](README.md): the options a library user gives the
jobs, security, docs and sign-in UIs (and the idle timeout) made the same
wherever they mean the same thing, so a host that has configured one UI has
configured them all, and nothing trips them when they add a second.

**Status: approved 2026-12-24.** The maintainer accepted every
recommendation of §5 and every name of §6: P1, P2, P4–P8, P10 and P11 are
built for 4.4.0, P3's warning and P9 with I18N-3 in 4.5.0. Q4 is (a): the
sign-in UI's `fields` keeps only `order` and `hidden`, and its labels,
placeholders and help move onto `messages` before 4.4.0; `idleText` is
deprecated in favour of `messages` (Q3).

Written against `develop` at `bf7d9b99`, on Bun 1.5.0+9749a871a, Linux x64,
plus three trees not yet on develop:
- the sign-in UI (`authUi()`) in `../bunnery-auth-ui` (branch `feat/ui-auth`)
  and its UA-4 foundation in `../bunnery-auth-ui-g5`, with its plan
  [auth.md](auth.md);
- the jobs and security embeds (`JobsConsole`, `SecurityConsole`, #1225) in
  `../bunnery-ui-embeds`.

Every path is relative to `packages/ui/` unless it says otherwise. The
inventory was read with TypeScript's parser over each options interface
(the declarations, their JSDoc defaults), not from the READMEs.

### Contents

0. [How to read this plan](#0-how-to-read-this-plan)
1. [Summary](#1-summary)
2. [What each UI takes today](#2-what-each-ui-takes-today)
3. [The proposals](#3-the-proposals)
4. [Order, size and owners](#4-order-size-and-owners)
5. [Open questions](#5-open-questions)
6. [Names needing approval](#6-names-needing-approval)

---

## 0. How to read this plan

- **[S]** read in the source at the commit above; **[D]** a design choice
  this plan proposes; **[I]** inferred, not measured.
- "Every UI" means the four served UIs (`jobsUi`, `securityUi`, `docsUi`,
  `authUi`), their mounts (`mountJobsUi`, `mountSecurityUi`, `mountDocsUi`,
  `mountAuthUi`), their embeds (`JobsConsole`, `SecurityConsole`, the docs
  screens, the planned `AuthUi`), and the idle timeout (`mountIdleTimeout`,
  `IdleTimeout`) where the option applies to it.
- A rename never breaks an app: the old name stays as an alias that logs one
  deprecation warning per process (server) or per page (mount and embed),
  naming the new one, and is removed no earlier than 5.0. **An option that
  has not been published yet (the sign-in UI's) is renamed before it ships,
  with no alias.**

## 1. Summary

The kit already shares most options (`theme`, `layout`, `shell`, the four
language options, `middleware`, `dev`, `logger`, the transport on mounts). A
library user trips where the same idea has a different name, a different
shape, or exists on one UI only. This plan proposes twelve changes (P1 to
P12), about **8.5 agent-days**, of which four touch names the sign-in UI
introduces and must land before 4.4.0 publishes it:

| # | Change | UIs | Size |
|---|---|---|---|
| P1 | `brand` on every UI | jobs, security, docs, idle (auth has it) | 1.5 d |
| P2 | `sections` on every UI, one shape | security (new), auth (`pages` renamed), jobs (per-screen ids added) | 1.5 d |
| P3 | wording through `messages` | idle and security (`idleText`), auth (`fields` labels) | 0.75 d |
| P4 | the look as one documented option, on mounts and embeds too | every mount and embed; `theme.font`/`theme.radius` from UA-4 | 2 d |
| P5 | `queryClient` on every embed | jobs, security (#1225), idle; docs documented; auth asked | 0.5 d |
| P6 | `unauthorized` takes one input shape everywhere | every mount and embed | 0.5 d |
| P7 | `csrfHeader` takes one type everywhere | every server function, mount and embed | 0.25 d |
| P8 | one `authorize` type | jobs, security, docs | 0.5 d |
| P9 | the idle timeout takes the language options and `brand` | idle mount and embed | 0.5 d |
| P10 | `encryption`, `imageSources` and `stylesheet` kit-wide on served UIs | jobs, security, docs (auth proposes them) | 0.75 d |
| P11 | one "Options every UI takes" reference and type | every UI | 0.25 d |
| P12 | the API target named the same on server and mount | asked, recommended unchanged | 0 |

A bug the inventory found is in §3, P6 (filed as bunnery/bunnery#1244): on
a mount, an `unauthorized` without `returnParam` sends the browser to
`…?undefined=/path`.

## 2. What each UI takes today

### 2.1 Shared already [S]

- **Every server function**: `basePath`, `title`, `theme` (`UiThemeInput`,
  colours included), `layout` (`align`, `scope`, `maxWidth`, `density`),
  `shell`, `middleware`, `dev`, `logger`, and `locale`, `fallbackLocale`,
  `locales`, `messages` (`lib/kit/options.ts`, `UiLocaleOptions`).
- **Every mount and embed** (`MountOptions`, `lib/kit/browser/mount.ts`):
  `shell`, `theme` (a scheme or `"inherit"`, no colours), `themeSource`,
  `layout`, `headers`, `credentials`, `fetch`, `encryptor`, `onNavigate`,
  `onUnauthorized`, the four language options and `localeSource`; the handle
  `MountedUi` has `navigate`, `setTheme`, `setLocale`, `unmount`.

### 2.2 Where they differ [S]

| Idea | jobs | security | docs | auth (not released) | idle |
|---|---|---|---|---|---|
| Brand | — | — | — | `brand: { name, logo?, logoDark?, homeUrl? }` | `appName` (a string in sentences) |
| Hiding parts | `sections: { manage, docs, summoning }` | — | — | `pages: { signUp, forgotPassword }` | — |
| Replaceable wording | `messages` | `messages`, `idleText` | `messages` | `messages`, `fields[name].label/placeholder/help` | `idleText`, no language options |
| Look | `theme`, `layout` | same | same | same, plus `theme.font`, `theme.radius` (UA-4), `frame` | `theme` (mount form only) |
| Look on a mount or embed | `theme` scheme only, no colours | same | same | (planned: the kit's) | same |
| `queryClient` | embed: `queryClient` (#1225) | embed: `queryClient` (#1225) | screens read the host's provider | no TanStack in the app | — |
| `unauthorized` (server) | `UnauthorizedOptions` (`returnParam?: string \| false`, `statuses?`) | same | same | gives `ui.unauthorized`, takes `returnParam` | — |
| `unauthorized` (mount) | `UiUnauthorized \| null` (`returnParam: string \| null`, `statuses` required) | same | same | — | — |
| `csrfHeader` (server) | `string \| false` | `string` | `string \| false` | — | — |
| `csrfHeader` (mount) | `string \| null` | `string` | `string \| null` | — | `string` |
| `authorize` result | `JobsApiAuthorizeResult` | `unknown` | `boolean \| { allow, status?, reason? }` | none, by design | — |
| API target (server / mount) | `api` or `apiUrl` / `apiBase` | `api` or `apiUrl` / `apiBase` | `document` / `documentUrl` | `auth` + `authBase` / `authBase` | — / `apiBase` |
| Served-page extras | — | `stepUp`, `breakGlass` | `extensions` | `stepUp`, `captcha`, `encryption`, `imageSources`, `stylesheet` (planned) | — |
| Errors | `ConfigError` (@bunnery/jobs') | `ConfigError` (@bunnery/common's) | same | same | `TypeError` (as every mount) |

Defaults that differ by delivery, deliberately: `shell` is `"full"` served
and `"none"` mounted; `theme` is `"system"` served and `"inherit"` mounted;
`layout.maxWidth` is 1400 served and `"none"` mounted. They stay (P11
documents them in one place).

## 3. The proposals

### P1. `brand` on every UI [D]

- **Name and shape**: the sign-in UI's, moved to the kit as `UiBrand`:
  `brand?: { name: string; logo?: string; logoDark?: string; homeUrl?: string }`.
  `logo` and `logoDark` are paths on the UI's origin or
  `data:image/svg+xml` URLs (the kit's CSP already allows
  `img-src 'self' data:`, `lib/kit/shell.ts:86`); `homeUrl` is a path or an
  `http(s)` URL. Checked by one kit function (`resolveBrand`), so the four
  UIs refuse the same mistakes with the same words.
- **What it changes**: the kit's header (shell `"full"` and `"tabs"`) shows
  the logo and name before the UI's title, the logo linking to `homeUrl`;
  the page `<title>` becomes `"<title> · <brand.name>"`, as the sign-in UI
  does. With shell `"none"` (the mount's default) nothing is drawn, since
  the host's frame carries its own brand. The idle timeout's `appName`
  defaults to `brand.name`, and its lock screen shows the logo.
- **UIs**: jobs, security, docs, idle (server, mount, embed); auth keeps its
  option, now the kit's.
- **Compatibility**: new and optional, nothing removed. `appName` stays (it
  is the sentence name, "Back office is locked").
- **Size**: 1.5 d (the kit's header, `resolveBrand`, the four UIs' configs,
  tests including the layout e2e at 2560px, docs).
- **Owner**: the kit; the shape is UA-4's, so UA-4 moves its check into the
  kit rather than keeping its own (§4).

### P2. `sections` on every UI, one shape [D]

- **Name and shape**: `sections?: Partial<Record<SectionId, boolean>>`, each
  UI's ids typed (`JobsUiSectionId`, `SecurityUiSectionId`,
  `AuthUiSectionId`). `false` hides a section from the navigation and its
  routes show the kit's "not available here" state. **It is presentation,
  not access control**: the API's permissions still decide, and the guide
  says so in the same words for every UI.
- **The ids**:
  - **security** (new): the navigation's own ids, `analytics`, `services`,
    `policies`, `rules`, `lists`, `bans`, `events`, `audit`, `approvals`,
    `agents`, `alerts`, `sessions`, `api` (`lib/security/browser/sections.ts`).
  - **jobs**: today's group switches `manage`, `docs`, `summoning` stay, and
    the navigation's ids join them (`overview`, `queues`, `workers`,
    `providers`, `runners`, `events`, `lib/jobs/browser/sections.ts`), so a
    host can hide one screen without hiding all of "manage".
  - **auth**: `pages: { signUp, forgotPassword }` is renamed `sections`,
    with the same two ids, before it ships.
  - **docs**: none (one screen). It takes no `sections`.
- **Compatibility**: jobs' three keys keep their meaning. Auth's `pages` was
  never published, so it is renamed with no alias.
- **Size**: 1.5 d (security 1 d with its e2e and the guide's parsed "What
  each element needs" table, jobs' ids 0.25 d, auth's rename 0.25 d).
- **Owner**: the kit and the security UI; auth's rename is UA-4's.

### P3. Wording through `messages` [D]

- **`idleText`** (security's server function and mount, the idle mount and
  embed): its four sentences become the keys `kit.idle.*` (I18N-3 already
  maps them, [i18n.md §10.2](i18n.md#102-the-kits-existing-options)). The
  i18n plan, approved, keeps `idleText` as a shorthand without a warning.
  This plan proposes **a deprecation warning** that names the `messages`
  keys, so a host has one place for every string, with removal in 5.0. Q3.
- **The sign-in UI's `fields[name].label`, `.placeholder` and `.help`**
  become translatable keys `auth.fields.<name>.label` (and `.placeholder`,
  `.help`) in `messages`, per locale. `fields` keeps what is not wording:
  `order` and `hidden`. Two ways, Q4:
  - **(a)** before 4.4.0, `fields` loses the three wording keys (no alias,
    never published);
  - **(b)** they stay as the English shorthand, as `idleText` does, and
    `messages` overrides them per locale.
- **UIs**: security, idle, auth.
- **Size**: 0.75 d (0.25 d the warning, inside I18N-3; 0.5 d auth's fields,
  inside UA-4 or UA-5).
- **Owner**: I18N-3 for `idleText`; the sign-in UI agent for `fields`.

### P4. The look as one documented option, on mounts and embeds too [D]

- **The tokens**: the kit's `theme` object becomes the one place for the
  look: `{ mode, light, dark, font, radius }`, where `light` and `dark` set
  the colour tokens (`accent`, `accentContrast`, `bg`, …) and `font` and
  `radius` arrive with UA-4 for every served UI. **`density` stays in
  `layout`**, where it is today and where it already means the same in
  every UI. Q5 asks whether to move it.
- **Mounts and embeds** take only a scheme today (`MountTheme`), so a
  mounted console cannot be given the host's accent except through CSS. The
  proposal: their `theme` also takes the object form. The kit applies it as
  custom properties on the UI's own `<div data-bun-ui>` (never on the
  host's page), and warns in the console about a pair that fails contrast,
  as the server does at start-up. `"inherit"` stays the default.
  `setTheme()` takes either form.
- **A documented CSS surface**: the custom properties a host may set on
  `[data-bun-ui="<ui>"]` (`--accent`, `--accent-contrast`, `--bg`, …,
  `--radius`, `--font-sans`) are named in the README as stable, for a host
  that prefers its own stylesheet. A guard test fails if one is renamed.
- **UIs**: every mount and embed, the idle timeout included.
- **Compatibility**: a widening; every value accepted today still is.
- **Size**: 2 d (the kit's mount theme, contrast in the browser, the CSS
  surface and its guard, the docs, Chrome checks in both schemes).
- **Owner**: the kit; `font` and `radius` are UA-4's, already in its tree.

### P5. `queryClient` on every embed [D]

- **jobs, security**: `queryClient?: QueryClient`, built in #1225. The
  console's queries and mutations live in the host's caches under keys of
  their own; its resets and its unmount touch its own alone.
- **idle** (`IdleTimeout`): `queryClient?: QueryClient`, the host's. While
  the page is covered, the timeout cancels the host's queries and holds
  them. Once uncovered, it invalidates them. When another person signs in,
  it resets them. This replaces the README's hand-written
  `onCoveredChange={(out) => …}` wiring, which stays available.
- **docs**: the docs embed is screens that already run on the host's
  `QueryClientProvider`, so they need no prop. The README says so.
- **auth**: the sign-in app uses no TanStack Query (its calls go through
  its own `useCall`), so a `queryClient` would not be the UI's cache. It
  could reset the host's queries after a sign-in or sign-out, since the
  cached data belonged to another person. Q6.
- **Size**: 0.5 d (idle 0.5 d; jobs and security are done in #1225).
- **Owner**: #1225 for jobs and security; idle's goes with P9.

### P6. `unauthorized` takes one input shape everywhere [D]

- **Today**: a server function takes `UnauthorizedOptions`
  (`{ redirectTo, returnParam?: string | false, statuses? }`, defaults
  filled). A mount and an embed take the resolved `UiUnauthorized`
  (`returnParam: string | null` and `statuses` both required), and pass it
  through unchecked.
- **A bug that follows** [S] (bunnery/bunnery#1244): a mount given
  `unauthorized: { redirectTo: "/login" }` from plain JavaScript, or through
  a cast, redirects to `/login?undefined=%2Fjobs`. `unauthorizedRedirectUrl` calls
  `url.searchParams.set(redirect.returnParam, …)` with `undefined`
  (`lib/kit/browser/unauthorized.ts:101-112`). Typed code gets a compile
  error instead, which is the trip.
- **Proposal**: every mount and embed takes the server's input shape, and
  the kit resolves it with the same defaults (`returnParam` `"returnTo"`,
  `statuses` `[401]`). The resolved shape is still accepted, `null` meaning
  `false`. The sign-in UI's `ui.unauthorized` fits every UI as it is.
- **Compatibility**: a widening; the old shape still works.
- **Size**: 0.5 d, with the bug's test first.
- **Owner**: the kit.

### P7. `csrfHeader` takes one type everywhere [D]

- **Proposal**: `csrfHeader?: string | false` on every server function,
  mount, embed and the idle timeout (`false`: send none), with `null` still
  accepted where it is today. The security UI's API always asks for one, so
  `false` there is refused with the reason, as a `ConfigError` (server) or
  a `TypeError` (mount).
- **Compatibility**: a widening.
- **Size**: 0.25 d.
- **Owner**: the kit.

### P8. One `authorize` type [D]

- **Proposal**: the kit exports `UiAuthorize<Context = UiAuthorizeContext>`,
  returning `UiAuthorizeResult = boolean | { allow: boolean; status?: 401 | 403; reason?: string }`
  (docs' shape today, which jobs' result already is a case of). `JobsUiAuthorize`,
  `SecurityUiAuthorize` and `DocsUiAuthorize` become aliases of it. The
  security UI's result is typed for the first time (it is `unknown` today,
  decided at run time by `decide()`, `lib/kit/serve.ts:130`).
- **Compatibility**: types only. A security `authorize` returning something
  else is a compile error after this; at run time it is decided as today.
  Q7.
- **Size**: 0.5 d.
- **Owner**: the kit.

### P9. The idle timeout takes the language options and `brand` [D]

- **Proposal**: `IdleMountOptions` gains the four language options and
  `localeSource` (I18N-1 left it out), its handle `IdleTimeout` gains
  `setLocale()` as `MountedUi` has, and it takes `brand` (P1) and
  `queryClient` (P5, embed). `onUnauthorized` does not apply: its own
  signed-out screen is that answer.
- **Compatibility**: new, optional.
- **Size**: 0.5 d, beside I18N-3, which moves its four strings onto keys.
- **Owner**: I18N-3.

### P10. `encryption`, `imageSources` and `stylesheet` on every served UI [D]

The sign-in UI's plan proposes three served-page options whose need is not
specific to sign-in. As kit options they mean the same on every served UI:

- **`encryption: { publicKeys: string }`**: the served page builds an
  encryptor (`@bunnery/encryption`'s `createEncryptor`) lazily, so a served
  jobs or security console can reach an API behind `encryptedRoute()`, as a
  mount can with `encryptor` today.
- **`imageSources: readonly string[]`**: origins added to the CSP's
  `img-src`, for a `brand.logo` on a CDN or remote avatars.
- **`stylesheet: string`**: a same-origin stylesheet the shell links after
  the UI's own, for a host's overrides of the P4 surface.
- **Compatibility**: new, optional.
- **Size**: 0.75 d once the sign-in UI has built them, moving them into the
  kit.
- **Owner**: the sign-in UI agent builds them, in the kit's
  `lib/kit/options.ts` rather than in `lib/auth/`. Q8.

### P11. One "Options every UI takes" reference and type [D]

- **A README section** with one table: each shared option, its type, its
  default when served and when mounted (the three that differ, §2.2), and
  which UIs take it. Each UI's guide links to it instead of repeating it.
- **A type**: `UiServerOptions`, the options every server function takes
  (`basePath`, `title`, `brand`, `theme`, `layout`, `shell`, `sections`'s
  shape, `unauthorized`, `csrfHeader`, `middleware`, `dev`, `logger`, the
  language options), which `JobsUiBaseOptions`, `SecurityUiBaseOptions`,
  `DocsUiOptions` and `AuthUiOptions` extend. A guard test fails when a UI
  declares a shared option itself with another type. `MountOptions` is
  already that type for mounts.
- **Size**: 0.25 d.
- **Owner**: the kit.

### P12. The API target named the same on server and mount [D]

The same URL is `apiUrl` on `jobsUi()`/`securityUi()` and `apiBase` on their
mounts; the docs viewer's is `document`/`documentUrl`. The served form also
takes the API object (`api`), which a mount cannot, so the names describe
different inputs. **Recommended: leave them**, and let P11's table map
them. Renaming would touch every existing app for a small gain. Q9.

### Not proposed

- **Errors**: servers throw `ConfigError`, mounts and embeds `TypeError`. A
  browser has no `ConfigError` to import without a server package, so the
  split stays and P11 documents it.
- **`frame`, `fields`, `afterSignIn`, `returnOrigins`, `extensions`,
  `breakGlass`, `stepUp`**: each belongs to one UI's domain.

## 4. Order, size and owners

**About 8.5 agent-days.** The 4.4.0 constraint is that names the sign-in UI
introduces are final when it is published:

1. **Before UA-4 merges** (the sign-in UI agent, inside UA-4): `brand` built
   in the kit (P1's `resolveBrand`, so the other UIs take it after), `pages`
   renamed `sections` (P2), the `fields` wording decided (P3, Q4), and
   `encryption`/`imageSources`/`stylesheet` put in the kit (P10).
2. **#1225** (this agent): `queryClient` on jobs and security, done.
3. **The kit, one agent, after UA-4**: P1 for jobs, security, docs and idle
   (1.5 d); P2 for security and jobs (1.25 d); P4 (2 d); P6, P7, P8, P11
   (1.5 d). These touch `lib/kit/` and `app/kit/` and each UI's options
   file, so one agent avoids four-way conflicts there.
4. **I18N-3**: P3's `idleText` warning and P9 (0.75 d), in 4.5.0 with the
   rest of I18N-3, unless the user wants P9 in 4.4.0.

The kit agent's work and UA-5 (the sign-in pages) can run side by side:
UA-5 changes `app/auth/`, the kit agent `lib/kit/`, `app/kit/` and the
jobs, security and docs options.

## 5. Open questions

1. **Brand everywhere (P1).** Add the sign-in UI's `brand` to jobs,
   security, docs and the idle timeout, shown in the header (shells `full`
   and `tabs`) and in the page title? Recommended: yes.
2. **Sections everywhere (P2).** Give the security UI `sections` with its
   navigation's ids, add per-screen ids to jobs beside `manage`/`docs`/
   `summoning`, and rename the sign-in UI's `pages` to `sections` before it
   ships? Recommended: yes, all three.
3. **`idleText` (P3).** Deprecate it in favour of `messages` (one warning,
   removal in 5.0), instead of keeping it as a quiet shorthand as the i18n
   plan decided? Recommended: deprecate.
4. **The sign-in UI's field labels (P3).** (a) `fields` keeps only `order`
   and `hidden`, labels, placeholders and help go through `messages`, before
   4.4.0; or (b) they stay as the English shorthand, `messages` overriding
   per locale? Recommended: (a), while nothing is published.
5. **`density` (P4).** Keep it in `layout` (recommended), or move it into
   `theme` with `font` and `radius`?
6. **`queryClient` on the sign-in embed (P5).** Accept the host's client to
   reset its queries after a sign-in or sign-out, or leave it out?
   Recommended: accept it, reset only.
7. **Typed `authorize` (P8).** Type the security UI's `authorize` result,
   a compile error for an app returning something else (run time
   unchanged)? Recommended: yes, in 4.4.0, as a minor-version type
   tightening the README notes.
8. **Served-page options kit-wide (P10).** Build the sign-in UI's
   `encryption`, `imageSources` and `stylesheet` as kit options every
   served UI takes? Recommended: yes.
9. **API target names (P12).** Leave `apiUrl`/`apiBase` and
   `document`/`documentUrl` as they are, mapped in one table? Recommended:
   leave them.
10. **When.** Build P1, P2, P4, P6, P7, P8, P10 and P11 in 4.4.0 and P3's
    warning and P9 with I18N-3 in 4.5.0? Recommended: yes.

## 6. Names needing approval

| Name | Where | What |
|---|---|---|
| `brand` (`UiBrand`: `name`, `logo`, `logoDark`, `homeUrl`) | every server function, mount and embed; the idle timeout | P1 |
| `sections` (`SecurityUiSectionId`, `AuthUiSectionId`; jobs' ids added to `JobsUiSections`) | security, auth (replacing `pages`), jobs | P2 |
| the keys `kit.idle.*`, `auth.fields.<name>.label`/`.placeholder`/`.help` | `messages` | P3 |
| `theme` object on mounts and embeds; the documented custom properties | every mount and embed | P4 |
| `queryClient` | `IdleTimeout` (and the sign-in embed, Q6) | P5 |
| `UiAuthorize`, `UiAuthorizeResult` | the root `.` and each UI's types | P8 |
| `locale`, `fallbackLocale`, `locales`, `messages`, `localeSource`, `setLocale` | the idle timeout | P9 |
| `encryption`, `imageSources`, `stylesheet` | every server function | P10 |
| `UiServerOptions` | the root `.` | P11 |
