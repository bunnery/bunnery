# The security UI: `@bunnery/ui/security`

`securityUi()` serves the management UI of `@bunnery/security`'s
control plane (`createSecurityApi()`): a React app on @bunnery/ui's kit, mounted
beside the API on the same adapter, or in a page of your own
(`mountSecurityUi`, [Mounting a UI in your
page](../README.md#mounting-a-ui-in-your-page)). Its screens: the analytics
page (the landing screen), services and groups, policies and their
versions, rules and the request tester, lists, bans, events, the audit
log, approvals, agents, alerts and the API reference, with the scope picker, the live updates, step-up and
the break-glass sign-in.

## Install

```sh
bun add @bunnery/ui @bunnery/security
```

`@bunnery/security` is an optional peer of @bunnery/ui that only the
`/security` entries need.

## Mounting

Beside the API, each at its own `basePath`; the UI's may not equal or sit
under the API's (a `ConfigError`). The API's own paths may sit under the
UI's: the UI's router leaves them to the API.

```ts
import { createSecurityApi } from "@bunnery/security/control";
import { securityUi } from "@bunnery/ui/security";

const api = createSecurityApi({ store, authenticate, signing, audit, bans, basePath: "/security/api" });
const ui = securityUi({ api, basePath: "/security" });
app.use(api.basePath, api.router);
app.use(ui.basePath, ui.router);
```

With the API elsewhere, name it: `securityUi({ apiUrl: "https://sec.example.com/api", breakGlass: true })`.
`breakGlass` says whether that API has a break-glass account; with `api` it
is read from the API.

## `securityUi(options)`

The options every UI shares, with their served and mounted defaults side by side, are in [Options every UI takes](../README.md#options-every-ui-takes); the table below gives this UI's own detail.

| Option | Default | What it does |
|---|---|---|
| `api` | — | A `createSecurityApi()` result. Its `basePath`, its CSRF header and whether it has a break-glass account come from it. One of `api` and `apiUrl`. |
| `apiUrl` | — | The API's base, a path or an absolute `http(s)` URL. A cross-origin one is added to the page's `connect-src`. |
| `breakGlass` | `false` | With `apiUrl`: whether the API has a break-glass account (with `api`, read from it). The sign-in view offers the break-glass form only when it is true. |
| `stepUp` | none | `{ endpoint }`: serve the UI's own step-up page at `<basePath>/step-up` (`ui.stepUpUrl`), over a step-up handler on this origin, such as @bunnery/auth's `stepUpHandler()`. `endpoint` is the handler's base path (`"/api/auth-step-up"`), never a URL on another origin, and not under the UI's or the API's `basePath`. See [The step-up page](#the-step-up-page). |
| `basePath` | `"/security"` | Where the UI is mounted. |
| `title` | `"Security"` | The page title. |
| `brand` | none | Your app's `{ name, logo?, logoDark?, homeUrl? }`: first in the header or tab bar, on the idle timeout's lock screen, and after the page title (`"Security · Acme"`). See [Your brand](../README.md#your-brand). |
| `imageSources` | none | Origins the page may load images from besides its own (`["https://cdn.example.com"]`), added to its CSP's `img-src`; a `brand.logo` may then be a URL on one of them. See [Images and your stylesheet on a served page](../README.md#images-and-your-stylesheet-on-a-served-page). |
| `stylesheet` | none | A stylesheet of yours on this origin (`"/brand.css"`), linked after the UI's own so its rules win. See [Images and your stylesheet on a served page](../README.md#images-and-your-stylesheet-on-a-served-page). |
| `encryption` | none | `{ publicKeys, audience? }`, the public key (`bxp1.…`) of the decryptor the API sits behind (`encryptedRoute()` of `@bunnery/encryption/http`), and the `audience` it checks, when it checks one: the page, its step-up page included, encrypts every request to the API, and opens every answer. Needs `@bunnery/encryption` installed. See [Encrypting a served page's requests](../README.md#encrypting-a-served-pages-requests). |
| `csrfHeader` | `"x-bun-security-csrf"` | The header every change carries (the API's default). `false` is a `ConfigError`: the security API checks one on every change. |
| `authorize` | none | Guards the shell and the assets, as every @bunnery/ui UI's: `(req, { asset, path }) => boolean \| { allow, status?, reason? }` (`SecurityUiAuthorize`, the kit's `UiAuthorize`), sync or async. The API checks every call itself whatever this says. |
| `unauthorized` | none | Where the browser goes for a `401` (the kit's option, as the jobs UI's). |
| `theme`, `layout` | `"system"`, centred 1400px, compact | The kit's: the theme, where the content sits on a wide screen, and how tightly tables are set (`density`). |
| `sections` | all on | Sections to show, by id: `analytics`, `services`, `policies`, `rules`, `lists`, `bans`, `events`, `audit`, `approvals`, `agents`, `alerts`, `sessions`, `api` (`SecurityUiSectionId`). `false` leaves a section out of the nav, and its pages say it is not available here; with `analytics` off the start page opens the first section left. An unknown id, a value that is not a boolean, or every section off is a `ConfigError`. Hiding a section is presentation, not access control: the API's permissions still decide what a caller may read and do, and a request made without the UI is answered as before. |
| `shell` | `"full"` | The kit's: `"full"` the header and side nav (a rail from 768 to 1279px, a drawer behind a menu button below 768px); `"tabs"` a compact bar of the sections, the scope picker, the operator badge, the break-glass badge and the live badge; `"none"` the screen under a thin bar of the scope picker, the operator badge and the break-glass badge. The sections are `SECURITY_SECTIONS` (`/security/browser`), named in the reader's language by `securitySectionLabels()` or a mount's `onSectionLabels`. See [Frame and sections](../README.md#frame-and-sections). |
| `middleware`, `dev`, `logger` | | As every @bunnery/ui UI's. |

The page's CSP is the kit's strict nonce policy. The live updates are
server-sent events, so `connect-src` allows no `ws(s)` origin.

### Language

The language options (`locale`, `fallbackLocale`, `locales`, `messages`,
`i18n`, `machineTranslation`) are every UI's, in
[Language and direction](../README.md#language-and-direction). With your
app's `createI18n()` instance and a translator, the UI's text a language
lacks is machine-translated; by default only what a reader's screen shows,
the page posting those keys to `<basePath>/i18n/<locale>/wanted` and showing
each translation in place of its English as it arrives:

```ts
securityUi({ api, i18n, machineTranslation: "on-demand" }); // or "ahead", "off"
```

`"ahead"` asks for the whole UI in each language once, and `"off"` never asks.
A machine translator is paid by the character: give the instance a
`cache.store` and a `limits.charactersPerDay`
([the cost](../README.md#language-and-direction)).

## Screens

Every list screen is laid out the same way: a header with the screen's
title and its actions (the main one last, as a primary button), then a bar
with the search and the filters used most; the rest wait behind
**Filters**, which counts the ones set ("Filters (2)"). On a phone every
filter is behind that button. A list with nothing to show says why, with
its main action when you may take it.

A record's own page (a ban, an agent, an audit entry, an approval, an
alert rule or channel) has a header with a link back to its list, then,
from 1024 px, two columns: the record (its facts, its history and what is
related to it, each a card) and beside it its status and actions, which
stay in view as the record scrolls. Narrower, the status and actions come
first. A diff's before and after values wrap rather than hide the after
column. An alert rule's or channel's Save and Delete sit in the form's bar
(below); its status, and a channel's **Send a test** and **Rotate**, stay
beside it.

A form (a new ban, list entry, agent, service or rule, a rule test, an
alert rule or channel) is a
card of fields: labels on top, two columns from 1024 px, a long field
(headers, hosts, labels) across both, and a short field sized to what it
holds (a number or a country about 12 characters wide, a choice about 24).
Its buttons sit in a bar that stays at the bottom of the window while the
form scrolls.

- **Analytics** (`/`), the landing screen: the scope's panels over a time range, picked in the
  header: 1h, 24h, 7d or 30d at one press, and under **Other…** the last
  15 minutes, the last 6 hours or a custom span (`?range=` in the URL, the
  default 24 hours).
  A range ending now refreshes as it goes, and the traffic chart and the
  activity feed follow the live stream. The panels: headline totals (a
  strip of figures above the others),
  traffic over time (a column per bucket of the range, stacked by action,
  over a value axis of round steps and a time axis whose labels name the
  day where it changes; the busiest bucket's total on its column; hovering
  a column shows its counts; the dry run's would-block as a dashed line
  when there is any), the outcome mix (by action and by status class), top
  offenders (with a column per hour of their refusals, an address's highest offence score, its ban state, and
  links to the ban and allow-list forms), the activity feed (paused while
  hovered or focused, "N new" while paused, each row opening the event),
  per-rule hits (hits, blocks, would-blocks, false positives; sortable, with
  a trend, a column per bucket), services and routes (with each service's p95 decision latency),
  geography and ASN (tables), the ban timeline, sign-in figures (the failure
  ratio against the same hours of the seven days before, successes after
  failures, the most usernames tried from one address in a minute),
  identifier patterns, agent health and IP-intel sources. Each panel loads
  on its own and fails on its own; one a deployment does not record says
  so. Every chart is an image with a text summary and a **Table** button
  that shows the same data as a table. A chart over time has one bucket per
  step of the range's tier (a minute up to 6 hours, an hour up to 14 days,
  a day beyond), an empty one at 0. A range reaching past the last closed
  hour reads its older hours (and days) from the rollups, so run
  `analyticsMaintenance(store).start()` (`@bunnery/security/analytics`)
  beside the control plane: without it those buckets stay empty.
- **Services** (`/services`, `/services/new`, `/services/:id`): every
  service a page at a time, with its groups, environment and topology, its
  agents' health (their states, the bundle version they enforce against
  the latest, the signing key), its requests a minute and blocked share
  over the last hour, and its policy's mode with how many of its items run
  in dry run (read for the first 50 rows of a page). A service's form: its
  name, groups, environment, hosts, topology, labels and whether
  publishing it asks for a step-up; saved at the revision read (someone
  else's change since is shown with **Reload**); **Delete…** once its id is
  typed.
- **Groups** (`/groups`): the groups as a tree, each with its services and
  a link to its policy; **New group**, **Edit** (its name, parent and
  labels; a parent cannot be the group itself or one under it) and
  **Delete**, each at the revision read.
- **Policies** (`/policies`): the scope's policy editor, a section per
  layer, listed in a column beside the form from 1024 px and above it
  narrower (General, Identity and trust, Lists, Crawlers, Connections, Rate limits,
  Counted rules and ladder, Request shape, Request rules, Deception, Bot
  signals, Sign-in, API keys) and the whole policy as JSON. A chip on each
  field's label row says whether it is **Set here** (with **Reset to
  inherited**), **Inherited from** a scope (a link to it, with
  **Override**), or at its **Default**; a
  limit, counted rule or rule a scope above locked is greyed, **Locked by**
  that scope, with no override. Rate limits, counted rules, rules, the
  ladder and the crawler allowance are tables and forms of their own; the
  simple sections are forms made from the policy's JSON Schema (the API's
  OpenAPI document), two columns from 1280 px; a list of objects or a map
  is JSON; and every section can switch to **Edit as JSON**. Changes
  collect as unsaved changes over the
  draft (else the published version): **Save draft** (a `422`'s issues show
  on their fields; someone else's save since is shown with **Reload**),
  **Forget changes**, **Discard draft**, and **Publish…** (the publish
  dialog the lists screen uses: an impact estimate, a typed confirmation for a dangerous change, a step-up,
  or an approval), in a bar that stays at the bottom of the window with
  what is being edited. The draft's changes against the published version
  are listed above the sections, and for a group's or global's draft, what it does to
  each service under it: each one's effective policy as published against
  with the draft (at most 200 services; a service the draft would not
  compile for says why; one you may not read is named as skipped). It
  shares the impact estimate's budget (6 a minute): past it, a notice with
  **Try again**. The **Crawlers** section lists the conflicts the
  services' agents report (an allowed crawler's published range covered by
  a refusing entry or a manual ban), which the publish dialog repeats: they
  are the published policy's, since only the agents hold the ranges, so a
  draft's new conflicts show once it is published. Below them, a switch per
  registry crawler, the allowance's settings, and each verified crawler's
  requests, 404s, 429s from its own limit and the probe and honeypot hits
  its allowance lifted over the last 24 hours, and the spoofed claimants
  under the crawler each claimed.
  The **Request rules** section holds the rule editor (the Rules screen's,
  embedded here):
  each of the scope's rules edited in place with the matcher builder and
  saved with the rest of the draft, the inherited ones read-only with their
  locks, the managed probe set's settings, and a link to **Test a request**.
- **Versions** (`/policies/versions`): a scope's published versions, newest
  first. Tick any two to compare them, or compare one with the published
  version; **Roll back to this** publishes that version's content again as
  a new version, through the publish dialog.
- **Lists** (`/lists`, `/lists/new`): the scope's allow and deny entries
  (addresses and ranges, users, API keys, countries, ASNs), from its draft
  when there is one, else its published version, with the entries a
  service or group inherits from the scopes above shown read-only (and
  locked ones marked). Filter by kind, action and expiry (and, on a
  service or group, by origin, behind **Filters**); search by value (an
  address finds the ranges holding it). The draft's state stays in view in
  a bar under the header as the list scrolls. Changes collect in the draft:
  **Save draft**, **Discard draft**, then **Publish** (an impact estimate
  first if you like; a dangerous change asks you to type the scope's name
  and lists why; a step-up, or an approval). **Import CSV** (up to 10,000
  rows, checked before anything is written) and **Export CSV**. An account
  entry is keyed by the control plane on save: what you typed is shown
  once, then only its key.
- **Bans** (`/bans`): the control plane's bans on the scope and under it,
  filtered by state and source in the bar, and by subject kind and rule
  behind **Filters**, searched by subject (an address finds the ranges
  holding it), sorted by start or end, a page at a time.
  A new ban never moves the page: it is counted in an **N new — show**
  chip. **Lift matching…** lifts every active ban the filter matches,
  after a count ("1,204 active bans match"), behind a step-up or, under
  two-person approvals, by opening an approval. The source filter offers
  **Automatic** once the control plane holds automatic bans: the bans the
  services' engines write themselves, which their agents report; an
  automatic ban shows its rule and, for the ladder's, its step; a CAPTCHA
  ban that asks only on some route profiles (one a CAPTCHA rule naming a
  profile wrote) says so after its action ("only on the login profile").
  Lifting one lifts it on the service's engines too.
- **A ban** (`/bans/:id`): its subject (with its country and ASN when
  known), state and writes; its history (the audit entries on it, or "No
  changes yet."); the subject's events that led to it, as a table, and its
  hits since; its bans in other
  scopes; the escalation ladder's step for a ladder ban; for a CAPTCHA
  ban, which requests it asks on (every request, or the routes with its
  profiles); and, with
  `bans:write` on its scope, **Extend**, **Make
  permanent**, **Widen to the /24** (or /64) and **Lift**. Extending works
  on an account's key: no raw id is asked for.
- **New ban** (`/bans/new`): an address or range, an account id (keyed by
  the control plane: what you typed is shown once, then only its key), or
  an account key; the action, how long (24 h by default, or until lifted)
  and why. It warns when the subject holds your own address (as the API
  sees it).
- **Automatic bans** (`/bans/auto`): the engines' bans as the events show
  them, by rule, each with **Make a fleet ban**.
- **Events** (`/events`, `/events/:id`): every stored event, searched by
  address, filtered by time and action in the bar and by rule, route,
  country, ASN, dry run and the account keys behind **Filters** (applied
  together with **Apply**), paginated, with an **N new — show** chip, and an event's detail with its
  redacted request.
- **Rules** (`/rules`, `/rules/new`, `/rules/edit/:id`): the scope's request
  rules (its draft's when there is one, else its published version's), each
  with its mode, what a hit does, its hits and dry-run would-blocks in the
  last 24 hours and how the draft changes it; the rules it inherits, with
  the scope each came from and whether it is locked; and the managed probe
  set as it applies here, which ships with @bunnery/security's release (the
  version `GET /meta` names). **New rule** and **Edit** open the rule
  editor: its id, what a hit does (block, challenge, captcha, ban, drop, log), mode,
  weight, refusal status and code, a ban's length, verified crawlers,
  whether the scopes below may override it, and its condition in the
  matcher builder (**all** or **any** of a list, **not** one, tests of one
  target each; a regex is checked as you type with the control plane's own
  check, and a refused one is not saved). A save writes the scope's draft
  at the revision read; a draft changed meanwhile is read again. **Remove**,
  **Publish** and **Discard** act on the draft as on the Lists screen.
- **Test a request** (`/rules/test`): a request described in a form (the
  request, where it comes from, who is calling, what to assume), or
  pasted as a raw HTTP request or a `curl` command, with the socket peer,
  the service's trust-proxy setting, the caller's identity, and what to
  assume of the address (country, ASN, classes) and the counters ("as if
  this address had counted 299 on `per-ip`"), run through a service's
  effective policy, or with the scope's draft in its place. It shows the
  decision, every rule that matched, how the client was resolved and
  through which hops, the keys it counts against, the crawler verdict,
  every step, and what the test could not evaluate. Nothing is counted,
  banned or kept.
- **Audit** (`/audit`, `/audit/:n`): the audit log, newest first, filtered
  by actor, real actor (the person who acted on an operator's behalf),
  action, time and (off `global`) the scope on screen; an entry made on an
  operator's behalf reads "B (by X)" in the list and its detail; the latest
  signed checkpoint, and **Verify the chain** (every hash recomputed, the
  first problem first, the external sinks, intents with no done entry); an
  entry's changes, its state before and after, and the entry as hashed.
  **Export (JSON Lines)** downloads the filter's time range behind a
  step-up; the export is itself an audit entry.
- **Approvals** (`/approvals`, `/approvals/:id`): every approval with what
  it would do, where, who asked ("B (by X)" when someone acted for them),
  when it expires and where it stands. A
  policy change shows its own diff (the policy it would publish against the
  version it expects, not the scope's draft, which may have moved on) and,
  on demand, its impact estimate; another change shows its summary.
  **Approve** (or **Close the review** for an emergency publish) and
  **Reject**, with a reason, are offered to an operator who may make the
  change on its scope and shares no person with the request: not its
  author, and not someone who acted for either of them (the API refuses
  that decision as self-approval, and the screen says why); approving
  carries the change out, behind its step-up.
- **Who is signed in.** The header names the operator
  (`GET /operators/me`) in every `shell`, and while a person acts on their
  behalf (`realActor`: an admin impersonating them, a support tool) reads
  "B (by X)", with a title saying who is at the keyboard. A long name is
  cut with an ellipsis rather than widening the header, and read whole in
  the title. During a break-glass session the break-glass badge stands in
  for it.
- **Who acted, by name.** Wherever a screen says who did something (the
  audit list and an entry, an approval's author and decider, a version, a
  saved draft of the lists, a ban, an agent), it names the operator when
  the API has `operatorNames` and the operator holds `operators:read` on
  the scope: every id on screen goes in one `POST /operators/lookup`, and
  each name is kept for five minutes. The signed-in operator is named by
  `GET /operators/me`, and `system`, an agent or break-glass by what they
  are. The id shows while the name loads, when there is none, and on
  hover.
- **Agents** (`/agents`, `/agents/new`, `/agents/:id`): every agent's state
  (OK, late, offline, signature failing, revoked, never seen, key
  unreadable), last
  heartbeat, the bundle version and signing key it last verified, the bans
  it holds and what it reported wrong (warnings, ban reports dropped); an
  agent's warnings, IP feeds and dropped ban reports. **New agent** makes a
  key for a service (a step-up) and shows its secret once; **Rotate** (a
  step-up) shows the new secret once and until when the old one is
  accepted (its first use of the new one, or 24 hours); **Revoke** ends the
  key at once. An agent whose key no longer opens (the store's sealing key
  changed or was lost) says so on its page; **Rotate** replaces its secret,
  with no old one kept.
- **Partners** (`/partners`, `/partners/new`, `/partners/clients/:id`,
  `/partners/clients/:id/edit`, `/partners/settings`,
  `/partners/signature-base`), when the control plane has a partner
  registry (`createSecurityApi({ partners })`; without one the section says
  so): the partner clients a page at a time (how each signs in, signs its
  calls and binds its tokens, its last call, on or off), with a banner
  naming every sealed signing secret that does not open. The last call is
  when the client last made a call that verified, read from the analytics
  over the last 90 days; fetching a token does not count, and a client not
  seen in that time says so. A client's page shows its rules with its last
  call, and its credentials on a timeline (each one's dates,
  last use and state, today marked), so a rotation's overlap reads at a
  glance. A bar starts at the credential's `notBefore`, else at its
  registration; one stored before registrations were recorded is solid
  only from its last use or today, and faint before it. **Issue a new secret** (a step-up) shows it once; **Register a
  key** takes a JWK or a PEM; **Register a certificate** reads it first
  (thumbprint, subject, issuer, dates); each keeps the current credentials
  live for 1, 7 or 30 days. **Revoke** ends one of several at once;
  **Delete** asks for the client's id. Every change asks for a reason, kept
  in the audit log. The form checks what the API checks (a client id, an
  Ed25519 public JWK and never a private one, a 43-character thumbprint,
  the extra signed components, binding tokens to the certificate only with
  the certificate method, the address list), and an edit keeps the
  client's credentials. **Gateway settings** holds the API's public origin,
  its token endpoint, its proxies, when weak clients are refused and where
  a client certificate is read (a known proxy's header, one of your own, or
  nowhere); a save asks for a step-up, waits for a second operator under
  two-person approvals, and is refused while clients still sign in with a
  certificate, naming them. **Check a signature** shows the signature base
  the gateway builds from a pasted signed call, and stores nothing.
- **Alerts** (`/alerts` and its tabs): the alerts open now (read-only: one
  closes when its rule's condition stops holding); the rules (what each
  watches, its channels; made and changed in a form by kind: a metric's
  total or rate, a baseline spike, a metric counting in every one of the
  last hours, a ban storm, an agent gone silent or
  reporting a warning); the channels (webhook, Slack-compatible webhook,
  email; the URL is write-only, a webhook's signing secret is shown once
  when made or rotated behind a step-up; **Send a test**); the delivery log
  and the dead letters (**Replay**). The channels, the log and the dead
  letters are the control plane's own: their tabs need `alerts:read` on
  `global`.
- **Sessions** (`/sessions`): the idle timeout's setting (below), for an
  operator with `sessions:write`: whether it is on, after how long (`15m`,
  `1h 30m`, from 1 minute to 24 hours, or at most the server's `maxIdle`),
  how long before the end the warning shows (10 seconds to half the
  timeout), what counts as activity, and whether the time running out signs
  the person out or locks the screen (and what unlocks it). Each field is
  checked as the API checks it, next to the field. Saving is a step-up, or
  an approval under two-person approvals; someone else's save since shows a
  reload. Without the host's `sessions` hook the setting is read-only and
  says what to add to `createSecurityApi`.
- **API reference** (`/api`): the management API's OpenAPI document, read
  only (no try-it: these calls change what protects the services).

Account subjects (users, API keys, usernames) appear everywhere as the keys
the API returns, never as the ids the services know.

### Links into the forms

Other screens (and other tools) open the forms pre-filled. One subject
parameter per link; a bad value opens the form with that field empty and
flagged, and nothing is sent until the operator confirms.

| Link | Parameters |
|---|---|
| `/bans/new` | `scope`; `ip` (an address or CIDR range), `userHash` or `apiKeyHash` (a key as the API reports it); optional `action` (`ban`, `challenge`, `captcha`), `duration` (`1h`, `24h`, `7d`, `30d`, `permanent`), `reason` |
| `/lists/new` | `scope`; `ip`, `country` (ISO 3166-1 alpha-2), `asn`, `userHash` or `apiKeyHash`; optional `action` (`allow`, `block`, `challenge`, `captcha`, `drop`), `reason` |
| `/events/:id` | an event's id: its detail over the events list |

The nav shows only the sections that are built and that the operator may
use on the scope. A link to a section they may not use shows **No access**:
which section, which scope, and the permission it needs.

### Scopes

Every screen shows one scope: `global`, a group (`group:<id>`) or a service
(`service:<id>`), named in the URL's `scope` parameter, so a link shares
what its sender saw. With no `scope`, the screen shows `global` when the
operator can read it, else their first readable group, then service. The
picker lists only the scopes the operator can read: global and every group
and service for a global reader; otherwise the scopes their roles are bound
on.

### What each element needs

This table is parsed and checked by
[`examples/ui/security/01-screens/permissions.ts`](../../../examples/ui/security/01-screens/permissions.ts):
every row must have a gate there, every permission it names is one the API
checks, the nav gates as the table says, and each element that makes one
call is refused by the API without its permission. A row changed here is a
change to that example.

The app boots with `GET /meta`, `GET /meta/permissions?scope=global` and
`GET /operators/me` (who is signed in, their role bindings, and
`breakGlass` for a break-glass session, which acts as owner on global
whatever its roles say). A screen asks `GET /meta/permissions?scope=<scope>` for
the scope on screen, and its elements read that answer. An element the
operator may not use is absent, not disabled.

A section the host switched off with `sections` is left out of the nav
whatever this table says, and its routes show "Not available here" rather
than "No access". Hiding a section is presentation, not access control: the API's
permissions still decide what a caller may read and do, and a request
made without the UI is answered as before.

| Element | Needs |
|---|---|
| Analytics (nav and route) | `analytics:read` on the scope |
| Analytics: every panel but those below | `analytics:read` on the scope |
| Analytics: headline's ban figure, ban timeline, top offenders' ban state | `bans:read` on the scope |
| Analytics: top offenders by user, username or API key | `events:read` on the scope |
| Analytics: top offenders' Ban link | `bans:write` on the scope |
| Analytics: top offenders' Allow link | `policy:draft` on the scope |
| Analytics: agent health, IP-intel sources | `agents:read` on global |
| API reference (nav and route) | signing in |
| Scope picker: every group and service | `policy:read`, `groups:read`, `services:read` on global |
| Live updates: `bans:<scope>` topic | `bans:read` on the scope |
| Live updates: `policy:<scope>` topic | `policy:read` on the scope |
| Services (nav and route), the services list, a service's form, the groups | `services:read` on the scope |
| Services: agents column | `agents:read` on global |
| Services: requests/min and blocked columns | `analytics:read` on global |
| Services: mode column | `policy:read` on global |
| Services: the latest bundle beside an agent's | `bundles:read` on global |
| Services: New service | `services:write` on global |
| Services: a service's Save and Delete… | `services:write` on the service (a binding on a group above it covers it) |
| Services: a service's CAPTCHA providers | `agents:read` on global |
| Groups: New group | `groups:write` on global |
| Groups: a group's Edit and Delete | `groups:write` on the group (a binding on a group above it covers it) |
| Policies (nav and route), the editor, Versions | `policy:read` on the scope |
| Policies: a field's or an item's origin and lock (a service's or a group's) | `policy:read` on the scope |
| Policies: Override, Reset to inherited, Turn off here, New limit (and the other tables' New), Edit as JSON's changes, Save draft, Forget changes, Discard draft | `policy:draft` on the scope |
| Policies: Publish…, Versions' Roll back to this | `policy:publish` on the scope (a step-up, or an approval under two-person approvals) |
| Policies: Estimate impact (in the publish dialog), Request rules' Test a request link | `rules:test` on the scope |
| Policies: Crawlers' conflicts (in the section and the publish dialog) | `agents:read` on global |
| Policies: Crawlers' traffic and spoofed claimants | `analytics:read` on the scope |
| Policies: the CAPTCHA providers the services report (in the section and its rule editor) | `agents:read` on global |
| Policies: what a draft does to each service | `policy:read` on the scope, and on each service shown |
| Bans (nav and route), the list, a ban's detail | `bans:read` on the scope |
| Bans: New ban, Lift matching…, the New ban form | `bans:write` on the scope |
| A ban: Extend, Make permanent, Widen, Lift | `bans:write` on the ban's scope |
| A ban: what led to it, hits since (an address) | `analytics:read` on the ban's scope |
| A ban: what led to it, hits since (an account) | `analytics:read` and `events:read` on the ban's scope |
| A ban: its bans in other scopes | `bans:read` on each of them |
| Bans: Automatic bans link | `analytics:read` on the scope |
| Live updates: `events:<scope>` topic (while the events list or the analytics page is open) | `analytics:read` on the scope |
| Live updates: `overview:<scope>` topic (while the analytics page is open) | `analytics:read` on the scope |
| Lists (nav and route), the entries, CSV export | `policy:read` on the scope |
| Lists: entries inherited from the scopes above (a service's or a group's) | `policy:read` on the scope |
| Lists: New entry, Remove, CSV import, Save draft, Discard draft | `policy:draft` on the scope |
| Lists: Estimate impact | `rules:test` on the scope |
| Lists: Publish | `policy:publish` on the scope (a step-up, or an approval under two-person approvals) |
| Events (nav and route), the list | `analytics:read` on the scope |
| Events: user key, API key key and username key filters | `events:read` on the scope |
| An event's detail (`/events/:id`) | `events:read` on the event's service (else "No access" in the drawer) |
| An event: Ban this address / user key / API key key | `bans:write` on the scope |
| An event: Allow / deny in lists (an address) | `policy:draft` on the scope |
| Automatic bans (`/bans/auto`) | `analytics:read` on the scope (the Bans section needs `bans:read`) |
| Automatic bans: Make a fleet ban | `bans:write` on the scope |
| Rules (nav and route), the list, inherited rules, the managed set | `policy:read` on the scope |
| Rules: hits and would-blocks | `analytics:read` on the scope |
| Rules: New rule, Edit, Remove, Discard draft, the rule editor's Save | `policy:draft` on the scope |
| Rules: Publish | `policy:publish` on the scope (a step-up, or an approval under two-person approvals) |
| Rules: Test a request link, the test | `rules:test` on the scope (and the service's) |
| Audit (nav and route), the list, an entry, the checkpoint, Verify the chain | `audit:read` on the scope (the API reads it on `global`) |
| Audit: Export | `audit:export` on the scope (the API checks `global`; a step-up) |
| Approvals (nav and route), the list, an approval | `approvals:read` on the scope |
| An approval: its diff | `approvals:read` and `policy:read` on its scope |
| An approval: Estimate impact | `rules:test` on its scope |
| An approval: Approve, Reject, Close the review | the change's permission on its scope (`policy:publish`, `roles:write`, `identities:write` or `bans:write`), and no person shared with the request: not its author, nor whoever acted for the author or acts for you |
| Agents (nav and route), the list, an agent | `agents:read` on the scope (the API reads it on `global`) |
| Agents: New agent | `agents:write` on the scope (the API checks the service's; a step-up) |
| An agent: Rotate, Revoke | `agents:write` on its service |
| Partners (nav and route), the clients, a client, the gateway settings, Check a signature | `partners:read` on the scope (the API reads it on `global`) |
| Partners: New client; a client's Edit, Delete, Revoke, Register a key, Register a certificate | `partners:write` on the scope (the API checks it on `global`) |
| A partner client: Issue a new secret | `partners:write` on the scope (the API checks it on `global`; a step-up) |
| Partners: the gateway settings' Save | `partners:write` on the scope (the API checks it on `global`; a step-up, or an approval under two-person approvals) |
| Alerts (nav and route), open alerts, the rules | `alerts:read` on the scope (each rule shown on its own scope's) |
| Alerts: New rule | `alerts:write` on the scope |
| An alert rule: Save, Delete | `alerts:write` on its scope |
| Alerts: Channels, Delivery log, Dead letters tabs | `alerts:read` on global |
| Alerts: New channel, a channel's Save, Send a test, Rotate, Delete; a dead letter's Replay | `alerts:write` on global (a webhook's secret: a step-up) |
| Sessions (nav and route), the idle timeout's setting | `sessions:write` on the scope (the API reads it on `global`) |
| Sessions: Save changes | `sessions:write` on global (a step-up, or an approval under two-person approvals) |
| Who acted, by name (audit, approvals, versions, lists, bans, agents) | `operators:read` on the scope, and an API given `operatorNames` (else ids) |

### Lists

A list's position is in the URL: `page` is the trail of cursors walked (so
Previous goes back one, and the browser's back button too) and `limit` the
page size, up to 200. Changing the size or the scope starts the list again.

### Live updates

The UI subscribes to the API's `GET /live` (server-sent events) for the
scope's topics the operator may read, resuming with `Last-Event-ID` after a
drop. An event refetches what the screen shows, coalesced over 250 ms. The
header's badge says **Live**, **Connecting…**, **Reconnecting…**, or
**Polling 15s** when the stream is refused or off: the screen then refreshes
every 15 seconds.

- **What reconnects and what ends it.** A `429` (the API allows an operator
  5 live connections) waits for its `Retry-After`; a `5xx` or a lost
  connection waits 1 second, doubling up to 30, jittered. Each reconnects
  and the badge reads **Reconnecting…** meanwhile, with the status in its
  title. A `401` or `403` ends the stream: **Polling 15s**, "refused".
- **A page the browser hides gives its stream back.** On `pagehide` (the
  operator follows a link out, or the browser keeps the page in its
  back/forward cache) the stream closes at once, and with it the
  operator's live connection on the API, so pages left behind never use up
  the 5. A page restored from that cache (`pageshow`) opens it again for
  the same topics, resuming with `Last-Event-ID` after the last event it
  saw (or, before any, after where the stream subscribed). Mounted in your
  page with `mountSecurityUi()`, the UI does this itself; nothing to call.
- **A change of topics loses nothing.** A screen that asks for more (the
  analytics panels' `overview` and `events`, the events list) or a change
  of scope opens a new stream for the new set, resuming with
  `Last-Event-ID` from where the last one was: what was published while
  the two swapped is replayed, so a ban or a policy change in that moment
  still refreshes the screen. A replayed message is applied once, and a
  topic the new stream adds replays nothing from before it was asked for
  (the screen reads its data fresh). When the API no longer holds the
  resume point, its `gap` refetches the screen.

## Step-up

An action the API answers `401 step_up_required` opens the problem's
`stepUpUrl` in a popup. The host's step-up page does its check, then tells
the UI and closes:

```js
// On the step-up page, once the check passed:
window.opener?.postMessage(
  { type: "bun-security:step-up", ok: true },
  "https://admin.example.com", // the UI's origin, never "*"
);
window.close();
```

The UI accepts the message only from the step-up page's origin, and then
runs the action **once** more.

While the popup is open, a **Confirm it's you** notice says so ("Confirm it's
you in the window that opened.") and offers to reopen the window or cancel.
When the popup was blocked, was closed before the page signalled, or the page
posted `ok: false`, the notice says which, in plain words, and offers to open
the window again: the click that opens it is the operator's own, so a pop-up
blocker lets it through. Several actions waiting for the same step-up share
one window. **Cancel** (or Escape) closes the popup and retries nothing: the
action fails with a "Not confirmed" problem (`step_up_required`) that does
not show the step-up page's URL. So does an action the API still answers
`step_up_required` after the page signalled `ok`.

### The step-up page

With `stepUp: { endpoint }`, the UI serves a step-up page of its own at
`<basePath>/step-up`, given back as `ui.stepUpUrl`. Name it as the API's
challenge, so the popup above opens it. The API is made before the UI, so
take the address from `securityStepUpUrl(basePath)`, which normalises
`basePath` as `securityUi()` does and always equals `ui.stepUpUrl`:

```ts
import { DEFAULT_CLIENT_IP_HEADER } from "@bunnery/auth";
import { sessionStepUp, stepUpHandler } from "@bunnery/auth/security";
import { securityStepUpUrl, securityUi } from "@bunnery/ui/security";

// mountAuth's clientIpHeader (here its default), so better-auth's limiter counts each client apart
const handler = stepUpHandler(auth, { clientIpHeader: DEFAULT_CLIENT_IP_HEADER }); // basePath "/api/auth-step-up"
const api = createSecurityApi({
  // ...
  stepUp: sessionStepUp(auth, { maxAge: "10m", factors: [["password", "totp"]], challenge: securityStepUpUrl("/admin/security") }),
  basePath: "/admin/security-api",
});
const ui = securityUi({ api, basePath: "/admin/security", stepUp: { endpoint: handler.basePath } });
// ui.stepUpUrl === "/admin/security/step-up", the challenge above
app.use(handler.basePath, handler.router);
app.use(api.basePath, api.router);
app.use(ui.basePath, ui.router);
```

A host app's browser code that links to the page (a "confirm it's you"
button of its own, say) takes the same function from the browser entry,
`@bunnery/ui/security/browser`, which loads no server code: about
750 bytes in a minified bundle. A bad `basePath` throws the same
`ConfigError` there as on the server (the class is @bunnery/contract's, which
@bunnery/common re-exports).

```ts
import { securityStepUpUrl } from "@bunnery/ui/security/browser";

window.open(securityStepUpUrl("/admin/security"), "step-up", "popup");
```

The page asks for the operator's password, then, when two-factor sign-in is
on, the 6-digit code from the authenticator app. It calls the handler at
`endpoint` (`GET /state`, `POST /password`, `POST /totp`, JSON and the
browser's cookies); @bunnery/ui takes no dependency on @bunnery/auth or better-auth,
only on that HTTP contract. Once confirmed, it posts `{ type:
"bun-security:step-up", ok: true }` to the window that opened it, at its own
origin, and closes. It posts `ok: false` only when the check cannot be done
here: no session in this browser, or no authenticator app set up. Opened
without an opener, it says "Confirmed. You can close this window and go
back to the change." A wrong password or code, an expired challenge, a
locked account and too many tries (with the wait, from `Retry-After`) are
each said in plain words, and **Cancel** just closes the window.

The page is served by the kit's shell behind the UI's own `middleware` and
`authorize`, under the same CSP (`connect-src 'self'` reaches the handler).
It has no frame: no nav, no header, no `/meta` and no live stream. Its code
is a chunk of its own, loaded only on that path.

The sign-in pages serve the same page as "Confirm it's you"
(`authUi({ stepUp: { endpoint } })`, at `<basePath>/confirm`), in their
card. Opened without `returnTo` it is this popup, posting the same
message, so `sessionStepUp(auth, { challenge: authLinks.confirm })` (from
`authUiLinks()`)
works in place of the security UI's own page, for one sign-in look across
the app ([Confirm it's you](../README.md#confirm-its-you)). Its words are
under `kit.stepUp.*` in both.

## Idle timeout

With an idle timeout set on the Sessions screen (@bunnery/security plan
`idle-timeout.md`), the UI follows the API's session routes
(`/session`, `/session/activity`, `/session/unlock`, `/session/end`):

- **It reports what the setting counts**: the pointer, the keyboard,
  scrolling, opening another screen (`navigation`), a new query on the same
  screen (`read`) and a change (`write`), at most every 20 seconds. Polling
  and the live stream never count.
- **The warning** ("Security is checking that you are still there") counts down for the setting's
  `warnBefore`; **Stay signed in** keeps the session, **Sign out now** ends
  it.
- **At the end** the page is covered while the server is asked. A locked
  session takes the page out of the document and shows who is signed in
  and the unlock form (a password, an authenticator code, or both, as the
  setting says); a wrong try says how many are left. Unlocking puts the
  page back as it was and reads it afresh. A session that ended shows how
  long the timeout was, and the sign-in redirect (`unauthorized`) runs
  once.
- **While covered, nothing is fetched**: the UI holds every API call and
  closes the live stream until the page is back. A call the API refuses
  with `401 session_locked` or `session_expired` goes to the lock or the
  signed-out screen, never to the sign-in redirect.
- **Tabs agree**: a lock, an unlock, a sign-out or **Stay signed in** in one
  tab of the same browser reaches the others.
- **Mounted**, the warning and the lock cover the UI only, never your page
  or its address bar, and activity anywhere on your page counts.
- **Motion**: the warning fades in and out (200 ms), and does not move at
  all under `prefers-reduced-motion`.
- **An API without the routes** (an older @bunnery/security), or one with no
  idle timeout set, shows the UI and tracks nothing.

The warning, the lock and the covered screen follow the theme: the `theme`
option's colours, light and dark, and on a mounted UI any restyle of
`[data-bun-ui="security"]` (below). Their colours are tokens the theme's
contrast check already covers, so a custom theme that makes them hard to
read is logged when the UI starts.

### The wording (`idleText`)

`securityUi()` and `mountSecurityUi()` take `idleText`, which replaces any
of four strings; a key left out keeps its default:

| Key | What it is | Default |
|---|---|---|
| `warningTitle` | The warning popup's heading | `{app} is checking that you are still there` |
| `lockTitle` | The lock screen's heading | `{app} is locked` |
| `coveredTitle` | The browser tab's title while the page is covered | `{app} is locked` |
| `signedOut` | The signed-out screen's sentence, after a sign-out for inactivity | `{app} signed you out after {duration} without activity. Sign in again to carry on.` |

`{app}` is filled with the UI's `title` in every string. `{duration}` is the
timeout in words ("15 minutes"), in `signedOut` only: the length the API's
last session answer gave (`idle.timeoutMs` of `GET /session`). It reads "a
while" when the page had no such answer, as when it is loaded after the
session already ended. A sign-out the person chose
(**Sign out now**) keeps its own sentence.

```ts
const ui = securityUi({
  api,
  title: "Acme admin",
  idleText: {
    warningTitle: "Still with us?",
    lockTitle: "{app} is paused",
    signedOut: "You were away for {duration}, so we signed you out.",
  },
});
```

The option is checked when the UI is made (`mountSecurityUi` throws a
`TypeError`): an object of those keys only, each a string that is not
blank, at most 120 characters (400 for `signedOut`), with no placeholder
other than the two above (`{App}` or `{duration}` in a title is refused).

**`idleText` is deprecated, and goes in 5.0.** Each key is a shorthand for
the message `kit.idle.<key>` of the UI's `messages` (`kit.idle.warningTitle`,
`kit.idle.lockTitle`, `kit.idle.coveredTitle`, `kit.idle.signedOut`, with
the same placeholders, `{app}` in each), which takes the sentence per
language, beside the rest of the screens' text (`kit.idle.staySignedIn`,
`kit.idle.triesLeft`, …). `signedOut` is two messages there:
`kit.idle.signedOut`, and `kit.idle.signedOutNoActivity` for before the page
knows the timeout, which takes `{app}` but no `{duration}` (where
`idleText` read `{duration}` as "a while"). A UI given `idleText` warns once, naming the keys to move to (the
server function through its `logger`, a mount in the console), and refuses
a key set in both:

```ts
const ui = securityUi({
  api,
  title: "Acme admin",
  messages: {
    en: { "kit.idle.warningTitle": "Still with us?" },
    fr: { "kit.idle.warningTitle": "Toujours là ?" },
  },
});
```

### Over your own app (`@bunnery/ui/idle/mount`)

An app of your own on the same control plane (an admin back office beside
the security console) can use the same timeout and the same screens:
`mountIdleTimeout()` of `@bunnery/ui/idle/mount` puts the warning, the lock
screen and the signed-out screen over your app's root element, taking it
out of the page while the session is locked or ended, as the security UI
does with its own. It takes the control plane's `apiBase`, your `fetch`,
`headers` or `encryptor`, `csrfHeader`, `appName`, `who`, the language
options every mount takes (`messages` with the screens' `kit.idle.*` keys),
and the same `idleText`, checked and deprecated the same way. Tabs on the same `apiBase` share one
channel with the security UI, so a lock in one reaches the other. See the
README's [The idle timeout over your own app](../README.md#the-idle-timeout-over-your-own-app-idlemount).
A React 19 app can render the same thing as a component with its own React
(`<IdleTimeout>` of `@bunnery/ui/idle/embed`), with the same options and
the same stylesheet: see
[With your own React](../README.md#with-your-own-react-idleembed).

The lock screen shows the field the session's state names
(`idle.unlockWith` of `GET /session`), so it follows the setting as
resolved for the person signed in.

## Break-glass sign-in

When the API has a break-glass account, the **Sign in required** view (a
`401` on loading) offers **Break-glass sign-in**: the account's password and
an authenticator code, sent to `POST /break-glass/session`. The session's
token is kept in `sessionStorage` (gone when the tab closes) and sent in
`x-bun-security-break-glass` on every call. The header shows **Break-glass
session until <time>** while it lasts. The token is cleared when it expires
or when the API refuses it (`401 unauthenticated`); a `401 step_up_required`
keeps it. A sign-in confirms changes for 5 minutes: after that, the
confirmation dialog offers **End break-glass session**, to sign in again. Too many failed attempts lock the account
(`429`), which the form says. Every use is audited and alerted by the API.

## Accessibility and layout

Every screen is checked in Chrome (`__tests__/security/e2e/a11y.e2e.test.ts`)
for one `main`, a `nav`, a banner and one `h1`; a name on every control,
image and link (a placeholder is a hint, and never stands in for a label);
an example placeholder in every text field and a "Choose a …" option in
every select that can be empty (one that always holds a value shows none); text contrast of WCAG AA (4.5:1, 3:1 for large text) in the
light and the dark theme; a visible focus indicator on every control the
Tab key reaches, in document order; and no sideways scroll at 375 px and
1440 px (a wide table scrolls inside its own labelled region). A dialog
opens, keeps focus and closes from the keyboard alone, giving focus back to
what opened it. The step-up page has no frame, so it is checked for one
`main` and one `h1` but no nav or banner. The flows an operator runs (publishing behind a step-up, a
draft changed meanwhile, bans, lists, rules and testing a request, a second
operator's approval, agents, alert channels and rules, paging events while
they arrive) run end to end in `flows.e2e.test.ts`.

The side nav is the kit's: the full nav from 1280 px, an icon rail from 768
to 1279 px, and below 768 px a drawer behind the header's menu button, with
the scope picker and the theme toggle at its top so the header stays one
56 px row ([Frame and sections](../README.md#frame-and-sections)).
`responsive.e2e.test.ts` checks every screen at nine widths, 320 to 2560 px.

## Languages

The UI takes the options every @bunnery/ui UI takes for its language
(`locale`, `fallbackLocale`, `locales`, `messages`, `i18n`;
[Language and direction](../README.md#language-and-direction)). What is the
security UI's own:

- **Its keys** are `security.*` beside the kit's `kit.*` and the docs
  viewer's `docs.*`. `SecurityUiMessageKey` from
  `@bunnery/ui/security/browser` lists them, and `checkMessages` checks a
  translation against them. The idle timeout's words are `kit.idle.*`, and
  `idleText` still sets them per language
  ([The wording](#the-wording-idletext)).
- **An API problem's heading** is worded by its code,
  `security.problems.<code>`: the control plane's codes
  (`security.problems.conflict`, `security.problems.step_up_required`,
  `security.problems.forbidden`), `security.problems.NETWORK_ERROR` and
  `security.problems.HTTP` for an HTTP error with no problem body. A
  problem's detail and a field's message stay the API's English, marked
  `lang="en"`.
- **Checked in Chrome** (`__tests__/i18n/e2e/locales.e2e.test.ts`): every
  word of the Overview, Lists and Rules screens in `en-XA` comes from a
  message, nothing is cut off, and in `ar-XB` the menu is on the right, the
  icons that point along the reading direction are mirrored, and the
  checks of [Accessibility and layout](#accessibility-and-layout) pass in
  both themes.

## Mounting it in your own page

`mountSecurityUi()` from `@bunnery/ui/security/mount` shows the security UI in your
page's content area (`apiBase, basePath`, plus the kit's options: `shell`,
`theme`, `layout`, `headers`, `credentials`, `fetch`, `encryptor`,
`onNavigate`, `onUnauthorized`). See [Mounting a UI in your
page](../README.md#mounting-a-ui-in-your-page); `securityUiMountTags(ui)` gives
the tags for a page without a bundler.

Every API request it makes, the live stream and the audit export
included, goes through the `fetch` you pass, and with `encryptor` (what
`createEncryptor()` of `@bunnery/encryption` returns) it is encrypted, for
an API behind `encryptedRoute()`. The step-up page it opens is a page of its
own, and is not.

With `shell: "full"`, the UI's side nav follows the window's width, not
your area's: an icon rail (56px) from 768 to 1279px, and below 768px a
drawer behind a menu button in the UI's header, drawn over your whole page
with a backdrop while open. The default `shell: "none"` draws no nav. See
[Frame and sections](../README.md#frame-and-sections).

### With your own React

`<SecurityConsole>` from `@bunnery/ui/security/embed` is the same UI as a
component your own React 19 app renders, with your React: the mount's
options as props, and `location` (your router's current path) beside
`onNavigate` when your router owns history. Pass your app's TanStack Query
client as `queryClient` to keep its queries in your caches, apart from
yours. It renders a
`<div data-bun-ui="security">` where you place it, styled by the same
`mount.css`, its idle timeout inside it as for the mount, and imports no
stylesheet. Its source needs `react`, `react-dom`,
`@tanstack/react-query`, `@bunnery/client` and `@bunnery/security`
installed. Bundle it with code splitting: the UI's whole English, which
`machineTranslation: "ahead"` sends to the translator, is an `import()`,
inlined in every mode by a build without splitting. See [With your own
React](../README.md#with-your-own-react-jobsembed-and-securityembed).

## Styling it when mounted

A page that mounts the UI in its own layout links its mount stylesheet
(`@bunnery/ui/security/mount.css`). It keeps the host's global rules
out and its own rules in; to restyle it on purpose, set the theme's custom
properties on `[data-bun-ui="security"]`, or write a selector at least as
specific as the UI's (`[data-bun-ui="security"] .btn`) in a stylesheet linked
after it. The idle timeout's warning, lock and covered screen render inside
that root (the warning's native `<dialog>` too, though the browser draws it
in the top layer), so the theme's colours and a restyle such as
`[data-bun-ui="security"] .idle-warning { … }` reach them. See [The mount
stylesheet](../README.md#the-mount-stylesheet).

## Testing without a socket

`ui.router.fetch("/")` serves the shell, as every @bunnery/ui router does.
