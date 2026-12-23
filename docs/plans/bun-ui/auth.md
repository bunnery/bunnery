# `@bunnery/ui/auth`: sign-in pages for @bunnery/auth — sub-plan

A sub-plan of [bun-ui](README.md): **the pages an app's own users sign in
through**, built on [@bunnery/auth](../../../packages/auth/README.md) over the
app's better-auth instance. Sign in, sign up (with the app's own fields),
forgot and reset password, verify e-mail, sign out; the two-factor prompt,
backup codes and authenticator setup; magic links, passkeys and the social
providers the app configured; and the account pages (profile, password,
e-mail, sessions, organisations and their invitations). Served by a
@bunnery/common router like the other UIs, mounted prebuilt into any page, or
embedded as React components (whole, or one form at a time) in a host's own
React 19 app.

**The decisions already made (2026-12-24):**

- plan it now, and **build it in 4.4.0**;
- the first version covers **every group**: the core password flows,
  two-factor, passwordless and social, and account and organisation;
- **the sign-up page takes the app's own fields**, and the plan says how they
  are declared, validated like the server and shown on other pages.

**Status: approved by the user (2026-12-24): every proposal in §20 and the names in §21, building the cut version of Q30 for 4.4.0** (phone sign-in, organisation create and leave, delete account and the split frame move to a later minor). Earlier: plan only, no product code changed. Written 2026-12-24 against
`develop` at `85e88ca8`, on Bun 1.5.0+9749a871a, with better-auth 1.7.27 from
the repository's install. Every open question is in [§20](#20-open-questions)
with a proposal; nothing here is approved beyond the three decisions above.

The bun-auth plan's §10 reserved a bun-ui `/auth` entry for an **admin** UI
(users, bans, impersonation), not yet planned. This plan proposes that `/auth`
holds these end-user pages and that an admin UI, when it comes, takes another
name (Q1).

### Contents

0. [How to read this plan](#0-how-to-read-this-plan)
1. [Summary](#1-summary)
2. [What exists today](#2-what-exists-today)
3. [What better-auth gives a sign-in UI (measured)](#3-what-better-auth-gives-a-sign-in-ui-measured)
4. [The pages](#4-the-pages)
5. [Knowing what the app enabled](#5-knowing-what-the-app-enabled)
6. [Custom fields](#6-custom-fields)
7. [Serving](#7-serving)
8. [The typed client](#8-the-typed-client)
9. [Redirects](#9-redirects)
10. [Security](#10-security)
11. [E-mail and SMS](#11-e-mail-and-sms)
12. [Look](#12-look)
13. [Embedding](#13-embedding)
14. [Nest](#14-nest)
15. [Packaging](#15-packaging)
16. [Tests](#16-tests)
17. [Documentation](#17-documentation)
18. [Pull requests, sizes and order](#18-pull-requests-sizes-and-order)
19. [Risks](#19-risks)
20. [Open questions](#20-open-questions)
21. [Names needing approval](#21-names-needing-approval)
22. [What this plan could not verify](#22-what-this-plan-could-not-verify)

---

## 0. How to read this plan

| Mark | Meaning |
|---|---|
| **[S]** | Read in this repository's source at `85e88ca8`, or in the installed better-auth 1.7.27 (`node_modules/…`); the file is named |
| **[M]** | Measured by a probe in [`evidence/auth-ui/`](evidence/auth-ui/README.md), re-runnable (behaviour and bytes, never speed) |
| **[I]** | Inference: a claim to test while building, not a finding |
| **[U]** | Unverified: nothing may rest on it |
| **[D]** | A design decision this plan proposes |

**The app** is the application using bunnery; **its users** are the people
signing in to it (not the operators of the jobs and security consoles).
**better-auth's base** is where `mountAuth` answers (`/api/auth` by
default). **The UI's base** is where these pages live (`/auth` by default,
Q4). **The description** is the JSON the pages read to know what the app
enabled ([§5](#5-knowing-what-the-app-enabled)).

---

## 1. Summary

### 1.1 The answer

- **One UI, `@bunnery/ui/auth`, on the kit**, like `/jobs`, `/security` and
  `/docs`: `authUi({ auth })` returns a @bunnery/common router serving every
  page from one shell, beside `mountAuth`'s routes and never under them
  ([§7](#7-serving)). `mountAuthUi()` (`./auth/mount`) renders it prebuilt into
  any page, and `./auth/embed` gives a React 19 host the whole UI or any
  single page as components ([§13](#13-embedding)). Mount and embed share one
  core, as the rule for every bunnery UI requires.
- **The pages shown follow the instance.** @bunnery/auth gains
  `describeAuth(auth)` (`@bunnery/auth/ui`): a JSON description of what the
  instance serves, read from `auth.options` and `auth.$context`, carrying no
  secret (which sign-in methods, which social providers, the password lengths,
  whether e-mail verification and two-factor are on, the sign-up fields).
  `authUi()` puts it in the page and serves it at `<base>/config.json` for a
  mount or embed ([§5](#5-knowing-what-the-app-enabled)). A page whose
  better-auth route the instance lacks is never shown.
- **Custom sign-up fields are declared once and enforced on both sides.**
  better-auth 1.7.27 **does not check an additional field's declared `type`**:
  a string for a `number`, a value outside a literal list and a string for a
  `boolean` are all stored as sent, on the memory adapter and on SQLite
  [M] (filed as better-auth/better-auth#13604). So `authFields({...})`
  (`@bunnery/auth/fields`) turns one declaration (type, label, placeholder,
  rules, options, where it shows) into better-auth's `additionalFields` with a
  validator that enforces every rule, a plugin that answers which field is
  wrong, and the description the page validates with. Fields an app declared
  the plain way are described from the instance (their types, their literal
  lists, and their validator's own JSON Schema when the library offers one),
  with presentation overrides on `authUi()` ([§6](#6-custom-fields)).
- **Typed calls, generated like the other UIs'.** `app/auth/api/routes.gen.ts`
  is generated from a fixture instance with every plugin the UI supports
  (`scripts/auth/routes-openapi.ts`, `bun run gen:client`, checked by
  `check:client`), and the app calls it through @bunnery/client; the pages
  call only routes the description lists ([§8](#8-the-typed-client)).
- **Redirects are checked twice.** `returnTo` (the kit's `unauthorized`
  parameter, so `jobsUi({ unauthorized: ui.unauthorized })` sends people here
  and back) is accepted only as a path on the page's own origin, or an origin
  the app lists, by one pure function with an attack corpus; better-auth then
  checks every `callbackURL` against its `trustedOrigins` again [M]
  ([§9](#9-redirects)).
- **Security leans on what better-auth already does, measured**: its origin
  check is the CSRF defence (an untrusted `Origin` is `403`, a missing one
  with a cookie `403`), its sign-in and reset answers do not reveal an
  account, and its limiter answers `429` with `x-retry-after` [M]. The pages
  add: the same wording whether an account exists, a countdown on a limit,
  the CAPTCHA hooks of the captcha plan (§7–§8 there), and the security UI's
  step-up page moved into the kit and reused for "confirm it's you", with no
  second implementation ([§10](#10-security)).
- **About 31.5 agent-days in eleven PRs**: one lane of four, then the
  first page group (which builds the end-to-end harness), then three groups
  side by side, so it fits the 4.4.0 window with three agents; the CAPTCHA
  PR waits for the captcha plan's browser entry
  ([§18](#18-pull-requests-sizes-and-order)).

### 1.2 What an app writes

```ts
import { betterAuth } from "better-auth";
import { twoFactor, magicLink, organization } from "better-auth/plugins";
import { passkey } from "@better-auth/passkey";
import { DEFAULT_CLIENT_IP_HEADER, mountAuth } from "@bunnery/auth";
import { authFields } from "@bunnery/auth/fields";
import { authUi, authUiLinks } from "@bunnery/ui/auth";

const links = authUiLinks({ basePath: "/auth" }); // known before the instance exists

const profile = authFields({
  company: { type: "text", label: "Company", placeholder: "Example Org", maxLength: 80 },
  plan: { type: "select", label: "Plan", required: true, options: [
    { value: "free", label: "Free" }, { value: "team", label: "Team" },
  ], defaultValue: "free" },
  seats: { type: "integer", label: "Seats", placeholder: "5", min: 1, max: 500 },
});

export const auth = betterAuth({
  database,
  emailAndPassword: { enabled: true, requireEmailVerification: true,
    sendResetPassword: ({ user, url }) => mail(user.email, "Reset your password", url) },
  emailVerification: { sendOnSignUp: true,
    sendVerificationEmail: ({ user, url }) => mail(user.email, "Confirm your e-mail", url) },
  socialProviders: { github: { clientId, clientSecret } },
  user: { additionalFields: profile.additionalFields },
  onAPIError: { throw: true, errorURL: links.error },
  advanced: { ipAddress: { ipAddressHeaders: [DEFAULT_CLIENT_IP_HEADER] } },
  plugins: [
    profile.plugin(),
    twoFactor(),
    passkey(),
    magicLink({ sendMagicLink: ({ email, url }) => mail(email, "Your sign-in link", url) }),
    organization({ sendInvitationEmail: ({ id, email, organization }) =>
      mail(email, `Join ${organization.name}`, links.invitation(id)) }),
  ],
});

mountAuth(app, auth);                                   // better-auth at /api/auth
const ui = authUi({ auth, basePath: "/auth", brand: { name: "Example", logo: "/logo.svg" } });
app.use(ui.basePath, ui.router);                        // the pages at /auth/*

const jobs = jobsUi({ api, basePath: "/admin/jobs", unauthorized: ui.unauthorized });
```

### 1.3 The decisions this plan proposes

| # | Decision | Where |
|---|---|---|
| D1 | `/auth` holds the end-user pages; a later admin UI takes another name | Q1 |
| D2 | `describeAuth(auth)` lives in @bunnery/auth (`./ui`); @bunnery/ui reads only its JSON | §5, Q2 |
| D3 | `authUi()` is a server router, and the same UI is a prebuilt mount and a host-React embed | §7, §13, Q3 |
| D4 | `authFields()` (in @bunnery/auth) is the recommended way to declare fields: it closes better-auth's type gap and gives per-field errors | §6, Q5, Q6 |
| D5 | The UI's rules come only from the server's; `authUi({ fields })` changes presentation, never a rule | §6.4 |
| D6 | No TanStack Query in this UI (as the idle screens): a public sign-in page stays small | §15.4, Q8 |
| D7 | The security UI's step-up page moves into the kit, unchanged, and this UI reuses it as "confirm it's you" | §10.5, Q14 |
| D8 | Passkeys on the browser's own WebAuthn JSON methods, with a small fallback of our own, no `@simplewebauthn/browser` | §4.4, Q10 |
| D9 | The two-factor QR code from a small SVG encoder in the kit, no dependency | §4.3, Q11 |

### 1.4 Cost

About **31.5 agent-days** in eleven PRs (UA-1 to UA-11), of which UA-6 to
UA-8 run side by side once UA-5 has built the end-to-end harness ([§18](#18-pull-requests-sizes-and-order)).
With three agents, about 12 working days end to end, the CAPTCHA PR (UA-10)
waiting on the captcha plan's C8.

---

## 2. What exists today

### 2.1 @bunnery/ui [S]

- **Four UIs on one kit**: `jobsUi()`, `securityUi()`, `docsUi()` (each a
  router from `lib/kit/serve.ts`'s `createUiRouter`: the shell with a nonce
  CSP, `/assets/:file` with SRI, the UI's extra routes, its `authorize`), and
  the idle screens (`./idle/mount`, `./idle/embed`), which have **no server
  router**: a mount and an embed only.
- **The options every UI shares** are in `lib/kit/options.ts` and
  `lib/kit/browser/`: `basePath`, `title`, `theme` (a scheme, or
  `{ mode, light, dark }` colours over the kit's tokens, checked for contrast
  by `lib/kit/contrast.ts`), `layout` (`{ align, scope, maxWidth, density }`),
  `shell` (`"full" | "tabs" | "none"`), `csrfHeader`, `unauthorized`
  (`{ redirectTo, returnParam = "returnTo", statuses = [401] }`, validated on
  both sides), `middleware`, `authorize`, `dev`.
- **The CSP** (`lib/kit/shell.ts:76`): `script-src 'self' 'nonce-…'`,
  `style-src 'self'`, `img-src 'self' data:`, `connect-src 'self'` plus the
  UI's sources, `frame-ancestors 'none'`, `form-action 'self'`. No way yet to
  add a script or frame source (a CAPTCHA widget needs both: §10.4).
- **The mount and embed pattern** is `./idle/embed`: TSX source as the
  runtime (`app/idle/embed.ts`), a declarations facade (`lib/idle/embed.ts`),
  `react`/`react-dom` optional peers listed only on embed entries, screens in
  a scoped `<div data-bun-ui="idle">` styled by the same `mount.css`, no
  stylesheet import.
- **The security UI's step-up page** (`app/security/screens/stepUp/`, 733
  lines with its client and words): password then authenticator code over
  `stepUpHandler`'s HTTP contract, opened as a popup, posting the outcome to
  its opener. It knows only the HTTP contract, so it takes no @bunnery/auth
  dependency.
- **Bundle budgets** (`__tests__/budget.test.ts`): jobs 348 KiB entry (112
  gzipped), security 370 (119), docs 365 (114). The idle mount, React
  bundled and no TanStack Query, is **243,206 B (76,165 gzipped)**, and
  React with React DOM alone **211,271 B (65,274)** [M].

### 2.2 @bunnery/auth [S]

- `mountAuth`/`authHandler` (better-auth at its base path, the body handed
  over, the client's address in `x-bun-auth-client-ip`), `withAuth` for a
  plain `Bun.serve`, `sessionMiddleware`/`requireSession`.
- `./client`'s `createAuthClient<Routes>()` over @bunnery/client, typed by a
  route map **the app generates** from its own instance (@bunnery/auth ships
  no map: "one map for every app would type routes an app does not serve").
- `./security`: `stepUpHandler` (`GET /state`, `POST /password`,
  `POST /totp`; password and TOTP only so far), `sessionStepUp`,
  `sessionFactors`, `authSessions` (the idle timeout's hooks),
  `authSignInProfiles`.
- `./authorize/ui`: `authorizeUi` for the UIs' `authorize`, typed
  structurally so @bunnery/auth takes no @bunnery/ui dependency.
- It never changes the app's better-auth configuration; it warns.

### 2.3 Elsewhere [S]

- **The playground's sign-in page** (`playground/sign-in.ts`, 254 lines): an
  e-mail and password form and a TOTP code, hand-written on `auth.api`, with
  its own `returnTo` check, feeding the jobs UI's and the docs viewers'
  `unauthorized`. This UI replaces it (UA-10).
- **The captcha plan** ([`../bun-security/captcha.md`](../bun-security/captcha.md),
  proposals accepted): a browser entry `@bunnery/security/challenge/browser`
  (`renderCaptcha`, `executeRecaptcha`, `solveCaptchaProblem`; one module per
  provider, nothing run at import), a @bunnery/client middleware
  `captchaRetry` in `@bunnery/security/client`, the token in
  `x-captcha-response` (the header better-auth's own captcha plugin reads),
  and a `403 captcha_required` problem that carries each provider's site key
  and field. Its §7 says none of @bunnery/ui's UIs needed a CAPTCHA, since
  operators sign in through the app: **this UI is that app's sign-in**, so it
  is the first that does.

---

## 3. What better-auth gives a sign-in UI (measured)

All on better-auth 1.7.27, through `auth.handler` with real requests, in
[`evidence/auth-ui/`](evidence/auth-ui/README.md).

### 3.1 Routes [M]

With e-mail and password, e-mail verification, one social provider and the
`twoFactor`, `passkey`, `magicLink`, `emailOTP`, `phoneNumber`, `username`,
`organization` and `openAPI` plugins, the instance serves **87 endpoints**;
the open-api document lists 85 paths (`routes.out.txt`). The ones the pages
call are in [§4](#4-the-pages). There is **no route that describes the
instance**: `/ok` and `/error` are the only public `GET`s besides
`/get-session`, the verification links and `/passkey/generate-*`.

### 3.2 The hand-offs a page must handle [M]

| Flow | What better-auth does | What the page does |
|---|---|---|
| Sign-in with two-factor on | `200 { twoFactorRedirect: true, twoFactorMethods: ["totp", "otp"] }`, sets `better-auth.two_factor`, and **drops the `url` it was given** | goes to its own `/two-factor?returnTo=…`, keeping the target itself |
| A backup code | `/two-factor/verify-backup-code` finishes the sign-in and sets the session; the two-factor cookie is spent (`INVALID_TWO_FACTOR_COOKIE` after) | offers backup codes beside the authenticator and the e-mailed code |
| Social sign-in | `POST /sign-in/social` answers `{ url, redirect }`; an untrusted `callbackURL` is `403 INVALID_CALLBACK_URL` | navigates to `url` |
| Reset link | the e-mailed `url` is better-auth's `GET /reset-password/<token>?callbackURL=…`, which answers `302` to `callbackURL?token=…`, or `?error=INVALID_TOKEN` | its `/reset-password` reads `token` or `error`; a `callbackURL` rewritten to another origin is `403` |
| Verify link | `GET /verify-email?token=&callbackURL=` answers `302` to `callbackURL`, `?error=INVALID_TOKEN` on a bad token | its `/verify-email` reads `error` |
| OAuth and link errors | `GET /error` answers `302` to `onAPIError.errorURL?error=…` when set | its `/error` explains the code |
| Fresh session needed | `/list-sessions`, `/unlink-account`, passkey registration: `403 SESSION_NOT_FRESH` past `session.freshAge` (one day by default); `/delete-user` without a password: `400 SESSION_EXPIRED` [S] | "Confirm it's you" ([§10.5](#105-step-up-and-the-idle-timeout)) |

### 3.3 Accounts it does not reveal, and one it does [M]

| Flow | Missing account | Existing account |
|---|---|---|
| Sign-in | `401 INVALID_EMAIL_OR_PASSWORD` | the same, for a wrong password (and the same median time, the bun-auth plan's E13) |
| Request a reset | `200 { status: true, message: "If this email exists…" }` | the same |
| Sign-up, `requireEmailVerification: false` | `200`, signed in | **`422 USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL`** |
| Sign-up, `requireEmailVerification: true` | `200 { token: null, user }` | `200 { token: null, user }`, a synthetic user: **the same** |

So a sign-up page can say the same thing either way **only when the app
requires e-mail verification** ([§10.2](#102-not-revealing-an-account)).

### 3.4 Custom fields [M] [S]

- **The declared `type` is not checked.** `parseInputData`
  (`dist/db/schema.mjs:62`) runs `validator.input` when there is one, then
  `transform.input`, else copies the value. A `plan: "enterprise"` for
  `["free", "team"]`, `seats: "many"` for `number` and `marketing: "yes"` for
  `boolean` answer `200` and are stored as sent, on the memory adapter and on
  `bunSqlAdapter` over SQLite (`fields-and-2fa.out.txt`,
  `fields-sqlite.out.txt`). Filed: better-auth/better-auth#13604.
- **A `validator.input` is enforced**, synchronously only (an async one is a
  `500 ASYNC_VALIDATION_NOT_SUPPORTED`), and its failure is
  `400 VALIDATION_ERROR` carrying the first issue's message **without the
  field's name**, on `/sign-up/email` and `/update-user` alike.
- `input: false` given is `400 FIELD_NOT_ALLOWED`; a missing `required` one
  `400 MISSING_FIELD`; an unknown key is dropped silently.
- **A validator can describe itself.** zod 4.6's `~standard.jsonSchema.input()`
  (Standard JSON Schema) gives `{ type: "string", minLength: 3, maxLength: 20,
  pattern: "^[a-z0-9-]+$" }` and `{ enum: ["free", "team"] }`.
- **What `auth.options` holds** (`routes.out.txt`, `plugin-options.out.txt`):
  plugin ids, `socialProviders` keys (and `$context.socialProviders`),
  `emailAndPassword` (`minPasswordLength`, `maxPasswordLength`,
  `requireEmailVerification`, `sendResetPassword`), `user.additionalFields`
  as given, `$context.trustedOrigins` and `baseURL`. A plugin keeps its
  options object only sometimes (`two-factor`, `magic-link`, `email-otp`,
  `phone-number`, `organization`, `captcha`; not `passkey` or `username`), and
  the captcha plugin's `secretKey` sits beside its `provider`: a description
  must pick fields one by one, never copy an object.

### 3.5 Origin and callback checks [M]

- `POST /sign-in/email` from an untrusted `Origin`: `403 INVALID_ORIGIN`,
  with or without a cookie; `POST /update-user` with a cookie and no
  `Origin`: `403 MISSING_OR_NULL_ORIGIN`. A sign-in with no cookie is also
  checked by Fetch Metadata (`Sec-Fetch-Site: cross-site` and
  `Sec-Fetch-Mode: navigate` is `403 CROSS_SITE_NAVIGATION_LOGIN_BLOCKED`)
  [S, `origin-check.mjs:131`].
- `callbackURL` on sign-in: `/dashboard` and a trusted absolute URL pass;
  `https://evil.example/`, `//evil.example/` and `javascript:alert(1)` are
  `403 INVALID_CALLBACK_URL`; `redirectTo` on a reset request the same
  (`INVALID_REDIRECT_URL`).

### 3.6 Limits [M]

better-auth's limiter answers `429 { message: "Too many requests…" }` with
**`x-retry-after: <seconds>`**, not `Retry-After`. The two-factor plugin adds
`TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE` and `ACCOUNT_TEMPORARILY_LOCKED` [S].
@bunnery/security, when it owns the limits, answers its own `429` problem
with `Retry-After`, a ban `403`, and `403 captcha_required`.

---

## 4. The pages

Paths are under the UI's base (`/auth`, Q4). "Shown when" is read from the
description; a page not shown answers the shell's not-found screen, and no
link points at it.

### 4.1 Core password flows

| Page | Path | Shown when | better-auth routes |
|---|---|---|---|
| Sign in | `/sign-in` | any sign-in method is on | `POST /sign-in/email` (`/sign-in/username` with `username`, which also takes an e-mail in the same field when both are on), `GET /get-session` |
| Sign up | `/sign-up` | `emailAndPassword.enabled` and not `disableSignUp` | `POST /sign-up/email` with the fields of [§6](#6-custom-fields) and `callbackURL`; `POST /is-username-available` with `username` (Q23) |
| Check your e-mail | `/check-email` | after a sign-up needing verification, a reset request or a magic link | `POST /send-verification-email` to resend, once a minute |
| Forgot password | `/forgot-password` | `sendResetPassword` is set | `POST /request-password-reset` with `redirectTo: <origin>/auth/reset-password` |
| Reset password | `/reset-password` | the same | `POST /reset-password` `{ newPassword, token }` |
| Verify e-mail | `/verify-email` | `sendVerificationEmail` is set | the landing of better-auth's own link (success, or `?error=`); "send again" |
| Sign out | `/sign-out` | always | `POST /sign-out`, then `afterSignOut` |
| Problem | `/error` | always (it is `onAPIError.errorURL`) | none: explains `?error=` |

Sign-in shows "Keep me signed in" (better-auth's `rememberMe`, checked by
default, Q26), links to sign-up and forgot-password when they exist, and the
passwordless and social choices of §4.3 above or below the form, as the
description orders them. A signed-in visitor without `returnTo` goes on to
`afterSignIn`; with one, sees "Signed in as you@example.com" and
**Continue** or **Use another account**, never an automatic bounce
(§9.3).

### 4.2 Two-factor

| Page | Path | Shown when | better-auth routes |
|---|---|---|---|
| Two-factor prompt | `/two-factor` | `twoFactor` plugin; reached after `twoFactorRedirect` | `POST /two-factor/verify-totp`, `/two-factor/send-otp` then `/two-factor/verify-otp` (method `otp`, when the plugin's `otpOptions.sendOTP` is set), `/two-factor/verify-backup-code` |
| Authenticator setup | `/account/two-factor` | `twoFactor` plugin, signed in | `POST /two-factor/enable` `{ password }` (answers `totpURI` and `backupCodes`), then `POST /two-factor/verify-totp` with the first code, which turns it on [M]; `/two-factor/disable`; `/two-factor/generate-backup-codes` |

- The prompt offers the methods `twoFactorMethods` named [M], in the order
  authenticator, e-mailed or texted code, backup code. "Trust this device"
  is **hidden by default** (Q13): a trusted device records `password` alone,
  so an operator there can never meet a step-up's `totp` requirement (the
  bun-auth plan §8.2).
- The code field is **one** `<input inputmode="numeric"
  autocomplete="one-time-code" maxlength="6">` drawn as six cells (§12.2), so
  SMS and password-manager autofill work and a screen reader hears one field.
- Setup shows the QR code (an SVG from the kit's encoder, D9, in the setup
  page's lazy chunk), the secret as text for manual entry, grouped in fours,
  then the first-code check; the backup codes are shown once, with **Copy**
  and **Download** (a `.txt` from a `Blob`), and a confirmation before
  leaving.
- E-mail and SMS codes "where the app has them" are the two-factor plugin's
  `otp` method (`otpOptions.sendOTP`, the app chooses the channel). The
  `emailOTP` and `phoneNumber` plugins' own sign-ins are passwordless, in
  §4.3.

### 4.3 Passwordless and social

| Choice | Shown when | better-auth routes |
|---|---|---|
| Magic link | `magic-link` plugin | `POST /sign-in/magic-link` `{ email, callbackURL, errorCallbackURL, newUserCallbackURL }`, then `/check-email`; the link is better-auth's `/magic-link/verify`, landing on `callbackURL` |
| E-mailed code | `email-otp` plugin | `POST /email-otp/send-verification-otp` `{ type: "sign-in" }`, then `POST /sign-in/email-otp`; reset by code (`/email-otp/request-password-reset`, `/email-otp/reset-password`) when the app turns off links |
| Phone | `phone-number` plugin | `/phone-number/send-otp`, `/phone-number/verify`; with a password, `/sign-in/phone-number`; reset by `/phone-number/request-password-reset`, `/phone-number/reset-password` |
| Passkey | `passkey` plugin | `GET /passkey/generate-authenticate-options`, then `POST /passkey/verify-authentication`; conditional UI (`autocomplete="username webauthn"` on the e-mail field) where the browser supports it |
| Social | each `socialProviders` entry (and `generic-oauth` providers) | `POST /sign-in/social` `{ provider, callbackURL, errorCallbackURL, newUserCallbackURL }` (`/sign-in/oauth2` for generic OAuth), then navigate to `url` |
| Last used | `last-login-method` plugin | reads its cookie and marks the method used last ("Last used") |

- **Passkeys (D8, Q10).** better-auth's own passkey client depends on
  `@simplewebauthn/browser` ^13.3.0 [S]. The pages use the browser's
  `PublicKeyCredential.parseRequestOptionsFromJSON`,
  `parseCreationOptionsFromJSON` and `credential.toJSON()` where present, and
  a fallback of our own (base64url conversion of the option and credential
  fields, about 80 lines in `app/kit/webauthn.ts`) where not. Which browsers
  lack the JSON methods is [U] (§22). A passkey button is shown only when
  `window.PublicKeyCredential` exists.
- **Social buttons** read "Continue with GitHub", with the provider's name
  from a table for better-auth's built-in providers and the id otherwise.
  Brand marks are Q12.

### 4.4 Account and organisation

| Page | Path | better-auth routes |
|---|---|---|
| Profile | `/account` | `GET /get-session`, `POST /update-user` (`name`, `image` when the app allows it, the profile fields of §6) |
| Security | `/account/security` | `/change-password` (with "sign out other devices", `revokeOtherSessions`), `/change-email` (when `user.changeEmail.enabled`), two-factor (§4.2), passkeys (`/passkey/list-user-passkeys`, `generate-register-options` and `verify-registration`, `update-passkey`, `delete-passkey`), linked accounts (`/list-accounts`, `/link-social`, `/unlink-account`), delete account (`/delete-user`, when `user.deleteUser.enabled`, Q28) |
| Sessions | `/account/sessions` | `GET /list-sessions` (needs a fresh session), `/revoke-session`, `/revoke-other-sessions`; paged on the page (better-auth answers the list whole), each as device, place (the stored address), signed in, last active; "This device" marked; a phone shows cards |
| Organisations | `/account/organizations` | `/organization/list`, `/organization/set-active` (the switcher), `/organization/create` (when the plugin allows users to), `/organization/leave`, `/organization/list-user-invitations` |
| Invitation | `/accept-invitation/:id` | `GET /organization/get-invitation`, `POST /organization/accept-invitation`, `/organization/reject-invitation`; signed out, it signs in or up first and comes back (`returnTo`) |
| Confirm it's you | `/confirm` | `stepUpHandler`'s routes, when `authUi({ stepUp: { endpoint } })` names them (§10.5) |

- The account area is one screen frame with a section nav (Profile,
  Security, Sessions, Organisations), which a mount's host can list in its own
  side menu (the kit's sections, as the other UIs do).
- Member management (roles, removing members, inviting) is an admin's job,
  out of scope here (Q29).
- Avatars from a social provider are remote images; the kit's CSP allows
  `img-src 'self' data:` only. Initials are shown unless the app adds image
  origins (`imageSources`, §21).

### 4.5 States every page has [D]

Per the UI standard: a skeleton in the shape of the form while the
description or session loads (one frame at most on a served page, where the
description is inlined); a button that shows it is working and stays
disabled while a request is out; an error state that says what went wrong
and offers **Try again**; empty states for sessions ("Only this device is
signed in"), passkeys ("No passkeys yet. Add one to sign in without a
password.") and organisations ("You're not in an organisation yet", with
**Create one** when allowed, and pending invitations listed above).

---

## 5. Knowing what the app enabled

### 5.1 `describeAuth(auth)` [D]

`@bunnery/auth/ui` exports `describeAuth(auth, options?)`, which resolves an
**`AuthUiDescription`**: plain JSON, versioned, built from `auth.options` and
`await auth.$context` by picking known fields one at a time. It lives in
@bunnery/auth because that is the package that knows better-auth's internals
and runs the better-auth version matrix (Q2).

```ts
/** What the sign-in pages need to know about an instance. No secret, no function. [D] */
interface AuthUiDescription {
  version: 1;
  /** better-auth's base URL as the browser calls it: a path on this origin, or absolute. */
  authBase: string;
  signIn: {
    email: boolean; username: boolean; phone: boolean;
    magicLink: boolean; emailCode: boolean; passkey: boolean;
    social: Array<{ id: string; name: string; kind: "social" | "oauth2" }>;
    lastMethodCookie: string | null;             // last-login-method's cookie name
  };
  signUp: { enabled: boolean; verifyEmail: boolean; fields: AuthUiField[] };
  password: { minLength: number; maxLength: number; reset: boolean };
  emailVerification: { enabled: boolean; resend: boolean };
  twoFactor: { enabled: boolean; otp: boolean; backupCodes: boolean; issuer: string | null };
  account: {
    profileFields: AuthUiField[]; changeEmail: boolean; deleteUser: boolean;
    linkSocial: boolean; passkeys: boolean; freshAgeSeconds: number;
  };
  organization: { enabled: boolean; allowCreate: boolean } ;
  captcha: { provider: string; siteKey: string | null; endpoints: string[] } | null;
}
```

- **Read once, cached**: computed on the first call per instance (a
  `WeakMap`), so a request never walks the options.
- **No secret reaches it**, by construction (an allow-list of fields) and by
  test: a marker value planted in every secret-bearing option
  (`secret`, each provider's `clientSecret`, the captcha plugin's
  `secretKey`, the database URL, the plugins' callbacks) must appear nowhere
  in the JSON (the shape of @bunnery/encryption's `leaks.test.ts`).
- **What it warns about** (once each, through @bunnery/auth's logger, never
  changing the configuration), for a sign-in UI specifically:
  `account-enumeration` (sign-up on, verification off: §3.3),
  `error-page` (`onAPIError.errorURL` unset: OAuth errors land on
  better-auth's own page), `reset-without-sender` (no `sendResetPassword`:
  no forgot-password page), `trust-device-with-step-up`, and
  `field-without-placeholder` (§6.3).
- **Its version** is `1`. @bunnery/ui's pages check it with
  `isAuthUiDescription` (as the kit checks `unauthorized` read back from a
  page) and refuse an unknown major with a message naming both packages'
  versions, so a mount talking to an older or newer server fails plainly.

### 5.2 How the pages get it [D]

- **Served** (`authUi()`): inlined in the shell's config element, so the
  first paint needs no request; also answered at `GET <base>/config.json`
  (`Cache-Control: no-store`, the same JSON) for a mount or embed on another
  page.
- **Mounted or embedded**: `description` as an object (the host server
  rendered it into its page) or `configUrl` (no default: the host names it,
  usually `/auth/config.json`).
- **An auth server on another origin**: the app runs `describeAuth` there
  and serves the JSON itself (`describeAuthHandler(auth)`, a one-route
  @bunnery/common handler, §21), and the pages' `authBase` is absolute;
  CORS and `trustedOrigins` are the app's (the `./client` README already
  says so).

### 5.3 Turning pages off [D]

`authUi({ pages: { signUp: false, organizations: false, … } })` hides a page
the instance serves (a closed beta keeps sign-up off in the UI while
better-auth still has it, for invitations). A page can only be hidden, never
shown without its routes.

---

## 6. Custom fields

### 6.1 What an app can declare [D]

`authFields(declarations)` (`@bunnery/auth/fields`) takes one entry per
field:

| Key | Values | Maps to better-auth |
|---|---|---|
| `type` | `text`, `textarea`, `email`, `url`, `tel`, `integer`, `number`, `boolean` (a checkbox), `select`, `multiselect`, `date` | `string`, `string`, `string`, `string`, `string`, `number`, `number`, `boolean`, a literal list (`["free", "team"]`), `string[]`, `date` |
| `label` | text | (presentation) |
| `placeholder` | a realistic example | (presentation) |
| `help` | text under the field | (presentation) |
| `required` | `true` / `false` (default) | `required` |
| `defaultValue` | a value of the type | `defaultValue` |
| `options` | `[{ value, label }]`, for `select` and `multiselect` | the literal list |
| `minLength`, `maxLength`, `pattern` (+ `patternMessage`) | text types | the generated validator |
| `min`, `max`, `step` | `integer`, `number`, `date` | the generated validator |
| `schema` | any Standard Schema, for a rule the keys above cannot say (checked after them) | the generated validator runs it |
| `unique` | `true`: no other user may have the value (a handle) | `unique: true` and the plugin's check (§6.2) |
| `signUp` | `true` (default) / `false` | `input: true` unless both `signUp` and `profile` are off |
| `profile` | `"edit"` (default), `"show"`, `false` | `returned: false` for `false` |
| `autocomplete`, `inputMode` | the HTML tokens | (presentation) |

It returns `{ additionalFields, plugin, description }`:

- **`additionalFields`**: better-auth's entries, each with a
  `validator.input` that enforces the type, the list, the lengths, the
  pattern, the range and then `schema`, built on @bunnery/common's
  `toStandardSchema` (no zod dependency). This closes #13604 for the
  declared fields on every adapter, whatever better-auth does next.
- **`plugin()`**: a better-auth plugin (the app adds it to `plugins`, as with
  `sessionFactors()`) whose `before` hooks on `/sign-up/email` and
  `/update-user` check **every** declared field at once and answer
  `400 { code: "VALIDATION_ERROR", message, fields: [{ name, message }] }`,
  so the page marks each wrong field, not only the first. better-auth's
  `APIError` takes any body [S, `better-call/dist/error.mjs:102`]; that the
  extra member reaches the client intact is [I], measured in UA-2. It also
  runs the `unique` checks (asynchronous, which a better-auth validator
  cannot be, §3.4) through the adapter, by the field's value.
- **`description`**: the fields as `AuthUiField[]`; `describeAuth` finds it
  without being told, because `authFields` marks each entry it made with a
  `Symbol.for("bunnery.auth.field")` member that better-auth ignores [I].

Messages are the app's: each rule has a default message ("Use at least 3
characters"), and `messages: { minLength: "…" }` per field replaces it; the
same text is used on both sides, so a localised app localises once.

### 6.2 Fields declared the plain way [D]

An app that wrote `user.additionalFields` itself gets its fields described
from the instance:

- the type from `type` (a literal list becomes a `select` with the values as
  labels; `number` an `integer` field only when the validator says so);
- `required`, `defaultValue`, and `input: false` (never shown) and
  `returned: false` (never on the profile);
- **the rules from the field's validator**, when the library describes
  itself through Standard JSON Schema (`~standard.jsonSchema.input()`: zod
  4.6 does [M]; arktype 2.2 and valibot 1.5 are [U]); the subset read is
  `minLength`, `maxLength`, `pattern`, `minimum`, `maximum`, `enum`,
  `format: "email" | "uri"`;
- a label from the name (`companyName` reads "Company name").

**A field with no validator has no rules the server enforces**, and since
better-auth stores any value (§3.4), the UI checks only its type: it never
refuses what the API accepts beyond that, and `describeAuth` warns
`unvalidated-field` naming it, pointing at `authFields()`.

### 6.3 Placeholders [D]

The UI standard asks every text field for a realistic placeholder. A
declared field has one or gets `field-without-placeholder`; a described
field gets a format example where its type gives one (`you@example.com`,
`https://example.com`, `+44 20 7946 0000` for `tel`, the minimum for a
number) and the warning otherwise. `authUi({ fields })` supplies the rest.

### 6.4 Overrides, and the rule they keep [D]

`authUi({ fields: { company: { label, placeholder, help, order, hidden } } })`
changes presentation only. **Rules come only from the server's own** (the
generated validator, or the app's validator's JSON Schema): an override that
could add a rule would make the page refuse what the API accepts, and one
that removed a rule would make it accept what the API refuses. The UI
standard forbids both, so neither exists.

### 6.5 On other pages [D]

The same list drives the profile page: `profile: "edit"` fields are
editable (sent to `/update-user`, checked by the same validator), `"show"`
read-only. Fields are never shown on sign-in. An organisation's own
`additionalFields` (the organisation plugin's `schema`) are described the
same way for the create-organisation form (Q29).

### 6.6 What the page checks [D]

One function, `checkField(field, value)` in `./auth/browser` (pure, no
dependency), applies the description's rules in the order the server's
validator does and returns the same message. **The parity test**
([§16.2](#162-the-parity-test)) runs it and the generated server validator
over the same table of values for every type and rule, and fails on any
verdict or message that differs.

---

## 7. Serving

### 7.1 `authUi()` [D]

```ts
const ui = authUi({
  auth,                          // the app's betterAuth() instance (required)
  basePath: "/auth",             // default; not at or under better-auth's base path
  authBase: undefined,           // default: the instance's base path on this origin; absolute for another origin
  afterSignIn: "/",              // where to go without a returnTo
  afterSignOut: undefined,       // default: the sign-in page
  returnParam: "returnTo",       // the kit's default, so other UIs' `unauthorized` matches
  returnOrigins: [],             // absolute returnTo origins allowed besides this one (§9)
  pages: {},                     // hide pages (§5.3)
  fields: {},                    // presentation overrides (§6.4)
  frame: "card",                 // "card" | "split" (§12.3)
  brand: undefined,              // { name, logo, logoDark, tagline, homeUrl } (§12.4)
  theme: "system",               // the kit's option, colours included
  layout: undefined,             // the kit's, for the account pages
  text: {}, locale: undefined,   // §12.5
  stepUp: undefined,             // { endpoint }: stepUpHandler's base path (§10.5)
  captcha: undefined,            // §10.4
  title, middleware, dev, logger,// the kit's
});
ui.basePath; ui.router;          // mount: app.use(ui.basePath, ui.router)
ui.links;                        // authUiLinks for this base (§11)
ui.unauthorized;                 // { redirectTo: "/auth/sign-in", returnParam: "returnTo" } for the other UIs
ui.description;                  // Promise<AuthUiDescription>
```

- **Beside `mountAuth`, never under it**: `mountAuth` answers its whole base
  path, so a `basePath` at or under better-auth's is a `ConfigError`
  (@bunnery/common's, since the kit takes the UI's error factory), as
  `jobsUi()` refuses a UI under its API. better-auth's base may sit under the
  UI's (`/auth` and `/auth/api`): the UI's router leaves it alone, as the
  security UI leaves its API's paths.
- **Every page is the one shell** (a history fallback for each page path);
  `/assets/:file` and `/config.json` are the only other routes. No route
  changes state: every write goes to better-auth.
- **No `authorize`**: these pages are for people who are not signed in yet.
  `middleware` stays (a host's own rate limit or logging).
- **Headers**: the kit's CSP, plus `connect-src` for an absolute `authBase`,
  and the CAPTCHA provider's sources when one is configured (§10.4);
  `Referrer-Policy: no-referrer` on every page, since `/reset-password`
  carries its token in the address (the page also replaces the address
  without it once read); `Cache-Control: no-store` on the shell.
- **On a plain `Bun.serve`**: `authUi()`'s router answers through its
  `fetch()` (a @bunnery/common router), so `withAuth(auth, (req) =>
  ui.router.fetch(req))` serves both (@bunnery/common's router `fetch` is
  documented [S]; not run here, §22).

### 7.2 Why a router and a mount [D]

The other UIs are routers first, and the rule since 2026-12-23 is that every
UI also ships a prebuilt mount and a host-React embed. A router also matters
more here than for the consoles: a sign-in page is the first page a person
loads, and the served shell inlines the description, applies the theme
before the first paint and sets the CSP and `Referrer-Policy` a host page
might not. Q3.

---

## 8. The typed client

- **One route map for the UI**, generated from a fixture instance with every
  plugin and option the UI supports (`scripts/auth/routes-openapi.ts`, a
  better-auth on the memory adapter), committed as
  `app/auth/api/routes.gen.ts`, like `app/jobs/api/routes.gen.ts` and
  `app/security/api/routes.gen.ts`. `gen:client` and `check:client` gain it.
- **The pages call only what the description lists**, so a route the app's
  instance lacks is never called: the map types the superset, the
  description chooses.
- **It is @bunnery/client's `createClient`** over the map, with the app's
  `fetch`, `headers` and `credentials` (the kit's mount options), not
  `@bunnery/auth/client`'s `createAuthClient`: that would make @bunnery/auth
  a dependency of the browser entries, for about 400 bytes of convenience
  ([§2.2](#22-bunneryauth-s)). @bunnery/client becomes a runtime dependency of @bunnery/ui (it is
  browser-safe and has none of its own), which the jobs embed (#1225) needs
  too (Q22, §15.2).
- **`undeclaredStatus: "result"`**: better-auth's document declares few
  error statuses, and @bunnery/security adds its own (`403 captcha_required`,
  `429`), so every answer comes back as `{ ok, status, data | error }` and
  the pages map `error.code` (§10.3).
- **Encryption**: the mount's and embed's `encryptor` (the kit's
  `MountEncryptor`) encrypts the password routes when the app put them
  behind `encryptedRoute()` (@bunnery/auth's README, "Encrypted sign-ins");
  the served UI takes `encryption: { publicKeys: "<url>" }` and builds the
  encryptor in the page, lazily (§21).
- **Drift**: a better-auth release that changes a body makes the map stale;
  `check:client` fails in the repository, and the better-auth matrix's `--run`
  regenerates the map for its column and reports a difference (§16.6).

---

## 9. Redirects

### 9.1 Where people come from [D]

- **The other UIs**: `jobsUi({ unauthorized: ui.unauthorized })`,
  `securityUi(…)`, `docsUi(…)`: a `401` (page or API) sends the browser to
  `/auth/sign-in?returnTo=<the page>` (the kit's behaviour, unchanged).
- **The app's own pages**: `ui.links.signIn(returnTo)` builds the address;
  `requireSession`'s refusal stays a `401` problem for APIs, and a page route
  redirects itself (a documented recipe; a helper is not in v1).
- **The idle screens**: `onSignIn: () => location.assign(ui.links.signIn(location.pathname + location.search))`.

### 9.2 `safeReturnTo` [D]

One pure function in `./auth/browser`, used by every page before any
navigation and before passing a target to better-auth:

1. a string of at most 2,048 characters, with no control character, no
   backslash and no whitespace at either end;
2. a path beginning with exactly one `/` (not `//`, not `/\`), resolved
   against the page's origin with `new URL`, whose origin is still the
   page's; or an absolute `http(s)` URL whose origin is in `returnOrigins`;
3. not one of this UI's own sign-in, sign-up, sign-out or two-factor pages
   (a loop);
4. otherwise `afterSignIn`.

It is tested over a corpus of known bypasses (`/\evil.example`,
`/%2F%2Fevil.example`, `%2F%2F`, `/%09/evil.example`, `java\tscript:`,
`https:evil.example`, a userinfo `https://good@evil`, IDN look-alikes in
`returnOrigins`, a 4 KB value), with a negative control (step 2 weakened to
`startsWith("/")` must fail the corpus).

**better-auth checks again**: the target goes to it as `callbackURL` (sign-in,
social, magic link, verification) or `redirectTo` (reset), where an origin
outside `trustedOrigins` is `403` [M]. Two independent checks, so a bug in
one is not an open redirect.

### 9.3 Keeping the target through a flow [D]

- In the address, never in storage: `/sign-in?returnTo=…` →
  `/two-factor?returnTo=…` (better-auth drops the `url` there, §3.2) →
  the target.
- Through e-mail: the verification, magic-link and reset links carry it in
  their `callbackURL` (`/auth/verify-email?returnTo=…`), so the person lands
  back where they started, from any device.
- **No redirect loop**: a signed-in visitor arriving with `returnTo` is
  asked (**Continue** or **Use another account**), because the page that sent
  them may be refusing their session for a reason a new sign-in will not fix.

---

## 10. Security

### 10.1 CSRF and origins [M] [D]

- better-auth's origin check is the CSRF defence for every write
  (`403 INVALID_ORIGIN`, `403 MISSING_OR_NULL_ORIGIN`), sign-in included
  (login CSRF, through `Origin` and Fetch Metadata, §3.5). The pages send JSON
  with `fetch`, so the browser sets `Origin` on every `POST`.
- The UI's own routes are `GET` only, so the kit's `csrfHeader` is `false`
  here.
- An auth server on another origin lists the page's origin in
  `trustedOrigins` and allows it in CORS with credentials (the `./client`
  README's rule); `authUi()` warns when an absolute `authBase`'s description
  does not list the UI's origin [I: it can only see its own instance].
- **Framing**: the served pages keep the kit's `frame-ancestors 'none'`, so
  a sign-in form cannot be framed by another site. An embedded form lives in
  the host's page under the host's own policy, which the embed's README
  section says to keep.

### 10.2 Not revealing an account

| Page | Wording, whatever the answer |
|---|---|
| Sign in | "That e-mail and password don't match. Try again or reset your password." (better-auth answers alike, §3.3) |
| Forgot password | "If an account uses you@example.com, we've sent it a link to reset the password." |
| Sign up, verification on | "Check you@example.com for a link to finish signing up." (alike, §3.3) |
| Sign up, verification off | better-auth already reveals it (`422`); the page says "An account already uses this e-mail. Sign in or reset the password." and `describeAuth` warns `account-enumeration` (Q7) |
| Magic link, e-mailed code | "If you@example.com can sign in, we've sent it a link / code." [I: whether better-auth answers alike, §22] |
| Username check | `is-username-available` reveals by design; called only when the app turns it on (Q23) |

The timing is better-auth's (the bun-auth plan's E13 measured sign-in alike);
the pages add no branch that differs in time.

### 10.3 Limits, lockouts and errors [D]

- A `429` shows "Too many attempts. Try again in 42 seconds." with the
  countdown on the button, read from `x-retry-after` (better-auth) or
  `Retry-After` (@bunnery/security); without either, "Try again in a few
  minutes."
- `ACCOUNT_TEMPORARILY_LOCKED`, `TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE`, the
  step-up handler's `TOO_MANY_ATTEMPTS` and `ACCOUNT_LOCKED`, and
  @bunnery/security's ban each have their own text, none naming the account.
- Every better-auth code the pages can meet (`@better-auth/core`'s
  `BASE_ERROR_CODES`, the two-factor, passkey, magic-link, e-mail-OTP,
  phone, username and organisation plugins' codes) maps to a text key; an
  unknown code shows "Something went wrong. Try again." with **Try again**,
  and is logged to the console with its code (never the body). A field's
  `VALIDATION_ERROR` uses the app's own message (§6.1).

### 10.4 CAPTCHA hooks [D]

Two sources, one widget path, both from the captcha plan:

- **better-auth's `captcha` plugin** (always on for its endpoints, the token
  in `x-captcha-response` [S]): the description names its provider and
  endpoints; its options hold a `siteKey` only for some providers, so
  `authUi({ captcha: { siteKey } })` supplies it. The page renders the widget
  on those forms with `renderCaptcha` and sends the token in the header.
- **@bunnery/security's inline gate** (`require: "always"`, after N
  failures, on risk): its `403 captcha_required` problem carries the
  providers and site keys, so the page calls `solveCaptchaProblem`, shows the
  widget where the form's button is, and retries the request once with the
  header (`captchaRetry`'s behaviour, done in the page so the widget lands in
  the form).
- **Code reaches the page only when needed**: `@bunnery/security/challenge/browser`
  is imported dynamically, per provider module, so an app with no CAPTCHA
  ships none. In the prebuilt bundle each provider is its own lazy chunk;
  the embed imports it dynamically from the host's install (@bunnery/security
  an optional peer of `./auth/embed` alone).
- **The CSP**: the kit's `cspHeader` gains `scriptSrc` and `frameSrc` lists
  (the descriptor's `origins.script`, C0 of the captcha plan), a kit change
  every UI may use, empty by default.
- **One verifier per route**: the captcha plan's warning (better-auth's plugin
  and @bunnery/security on the same route) stands; the page sends one token
  either way.
- Depends on the captcha plan's C8 (browser entry) and C4 (the gate's
  problem); UA-10 waits for both.

### 10.5 Step-up and the idle timeout

- **Step-up, reused (D7, Q14).** The security UI's step-up page and its
  client (`app/security/screens/stepUp/`) move to `app/kit/stepUp/`, with
  their words, unchanged in behaviour; the security UI keeps serving it at
  `/security/step-up`, and its tests move with it. This UI serves the same
  component at `/auth/confirm` when `stepUp: { endpoint }` names a
  `stepUpHandler`, in two modes: **popup** (opened by another window, posting
  the outcome to its opener, as today) and **inline** (the account pages
  send people to it on `SESSION_NOT_FRESH` or `SESSION_EXPIRED` with
  `returnTo`, and it navigates back).
- **Without a step-up handler, or for an account with no password** (a
  social sign-in, which `stepUpHandler` cannot verify): "Sign in again to
  continue" signs out and goes to `/sign-in?returnTo=…`, which makes a fresh
  session.
- **`sessionStepUp({ challenge })`** may name either page:
  `securityStepUpUrl("/security")` (operators, today) or
  `ui.links.confirm` (one sign-in look for the whole app). The README says
  which to choose; nothing is duplicated.
- **The idle timeout** is the operator consoles' (the security UI and
  `./idle`). These pages run none: a person's own account pages are governed
  by better-auth's session lifetimes. The idle screens' "Sign in again" points
  here (`onSignIn`, §9.1), and the idle lock screen stays where it is.

### 10.6 The rest [D]

- `autocomplete` on every field (`email`, `username`, `current-password`,
  `new-password`, `one-time-code`, `tel`), so password managers fill and
  generate; the password field has **Show** and the length rule
  (`password.minLength`/`maxLength`) as its help text before it is broken.
- `haveibeenpwned` plugin's refusal gets its own text ("This password
  appeared in a data breach. Choose another.").
- The reset and verification tokens are read from the address, then removed
  from it with `history.replaceState`, and never logged or sent elsewhere.
- Nothing is stored in `localStorage` except the theme the kit already keeps.

---

## 11. E-mail and SMS

The app sends every message through better-auth's own callbacks; the pages
decide where the links land by the `callbackURL`/`redirectTo` they pass. So
**most callbacks send the `url` better-auth gives, untouched**; two need a
link the app builds with `authUiLinks`.

| Callback | Given | The app sends | Lands on |
|---|---|---|---|
| `emailAndPassword.sendResetPassword` | `{ user, url, token }` | `url` | better-auth's reset route, then `/auth/reset-password?token=` [M] |
| `emailVerification.sendVerificationEmail` | `{ user, url, token }` | `url` | better-auth's verify route, then `/auth/verify-email` [M] |
| `magicLink({ sendMagicLink })` | `{ email, url, token, metadata }` | `url` | better-auth's verify route, then `returnTo` [M] |
| `user.changeEmail.sendChangeEmailConfirmation` | `{ user, newEmail, url, token }` | `url` | `/auth/account/security?changed=email` [S] |
| `user.deleteUser.sendDeleteAccountVerification` | `{ user, url, token }` | `url` | `afterSignOut` [S] |
| `organization({ sendInvitationEmail })` | `{ id, email, role, organization, inviter, invitation }` | **`links.invitation(id)`** | `/auth/accept-invitation/<id>` [M: only the id is given] |
| `onAPIError.errorURL` | (an option) | **`links.error`** | `/auth/error` [M] |
| `twoFactor({ otpOptions: { sendOTP } })` | `{ user, otp }` | the code, by e-mail or SMS | (typed into `/auth/two-factor`) |
| `emailOTP({ sendVerificationOTP })` | `{ email, otp, type }` | the code | (typed into the page that asked) |
| `phoneNumber({ sendOTP })` | `{ phoneNumber, code }` | the code by SMS | (the same) |

`authUiLinks({ basePath, origin? })` is a pure function in `@bunnery/ui/auth`
(also on `ui.links`), usable before the instance exists, as
`securityStepUpUrl(basePath)` is: `signIn(returnTo?)`, `invitation(id)`,
`error`, `confirm`, `account`. With `origin` the links are absolute (what an
e-mail needs); without, paths.

A mailer example in the guide (§17), with the text a person should see:

```ts
import { authUiLinks } from "@bunnery/ui/auth";
const links = authUiLinks({ basePath: "/auth", origin: "https://app.example.com" });

async function mail(to: string, subject: string, link: string) {
  await mailer.send({ to, subject, text: `${subject}: ${link}\n\nIf you didn't ask for this, ignore this e-mail.` });
}
// SMS: a code and nothing else, so it autofills: "123456 is your Example code."
```

---

## 12. Look

### 12.1 The brief, and the direction [D]

- **Subject**: the door into somebody else's product. **Audience**: that
  product's users, mostly on a phone, usually in a hurry, sometimes anxious
  (a lost password, a new device). **Primary job**: get them in, or tell them
  exactly what to do next.
- So the default look must carry **any app's brand** without fighting it: it
  is the kit's (the same tokens as the consoles, so an app's admin pages and
  sign-in agree), with the boldness spent in one place.

**Token system** (the kit's defaults, light / dark):

| Role | Light | Dark |
|---|---|---|
| Page | `--bg` #f6f7f9 | the kit's dark `--bg` |
| Card | `--surface` #ffffff, hairline `--border` #d9dde3, no drop shadow | `--surface` one step up, no shadow |
| Text | `--text` #1b1f24, `--text-muted` #5b6573 | the kit's |
| Action | `--accent` #2957c7 on `--accent-contrast` #ffffff | the kit's |
| Problem | `--danger-text` #92211a on `--danger-bg` #fde5e3 | the kit's |

- **Type**: the kit's system stack (no web font: the CSP serves fonts from
  the app's own origin only, and a sign-in page should not wait on one);
  `theme.font` lets a brand name its self-hosted family (Q21). One size step
  for the page heading (`--text-xl`), body at `--text-md`, help at
  `--text-sm`; sentence case everywhere, no all-caps labels.
- **Layout**, two frames (§12.3), both left-aligned inside the card (a form
  reads down a left edge; centred labels slow it).
- **The one memorable thing: the code entry.** The six-cell one-time-code
  field is where a person stops and types from another device, so it is the
  element drawn with the most care: large tabular digits, the cells' borders
  in `--border-strong`, the caret cell in `--accent`, a filled cell settling
  with a 120 ms scale from 0.96, and a mistake shaking it once (removed under
  reduced motion). Everything around it stays quiet.

**Reviewed against the brief**, the generic default here is the SaaS card:
a soft grey shadow under a rounded card, a gradient wash on the split
panel, an icon in every field. Revised: the card has a hairline border and
no shadow; the split panel is a flat `--accent` field (or the brand's
image) with the logo and the tagline set large, no gradient; fields carry no
decorative icons (only the password's **Show** and the passkey mark).

**Copy**: buttons say what happens ("Sign in", "Create account", "Send reset
link", "Set new password", "Verify", "Add passkey"), the same verb in the
toast after ("Password changed"); "sign in" everywhere, never "log in";
errors say how to fix, in the interface's voice, without apologising.

### 12.2 Components [D]

New in the kit (`app/kit/`), since other UIs can use them: `CodeInput` (the
field above), `PasswordInput` (**Show**, strength hint off by default),
`QrCode` (SVG, from `app/kit/qr.ts`, D9), `ProviderButton`, `Divider`
("or"). The rest exists: `Field`, `TextInput`, `Button`, `Card`, `Dialog`,
`Pager`, `EmptyState`, `ErrorView`, the toasts.

### 12.3 Frames [D]

```
card (default)                         split
┌──────────────────────────────┐       ┌────────────────┬─────────────────────┐
│            [logo]            │       │                │  Sign in             │
│ ┌──────────────────────────┐ │       │   [logo]       │  E-mail              │
│ │ Sign in                  │ │       │                │  [you@example.com ]  │
│ │ E-mail  [you@example.com]│ │       │   Tagline set  │  Password  [Show]    │
│ │ Password [••••••] [Show] │ │       │   large        │  [••••••••••      ]  │
│ │ [ ] Keep me signed in    │ │       │                │  [Sign in]           │
│ │ [Sign in]                │ │       │                │  ── or ──            │
│ │ ── or ──                 │ │       │                │  [Continue with …]   │
│ │ [Continue with GitHub]   │ │       │                │  No account? Sign up │
│ └──────────────────────────┘ │       └────────────────┴─────────────────────┘
│  No account? Create one      │        phone: the panel becomes a 56px strip
└──────────────────────────────┘        with the logo above the form
```

- `frame: "card" | "split"` (Q19); `brand.side: "start" | "end"` for the
  panel. The account pages use the kit's page frame (`.app`, `.screen`,
  the `layout` option), with the section nav.
- Widths: at 390 px the card is the full width with 16 px edges and no
  border; at 768 px it is centred at 440 px; the split panel takes 40% from
  1024 px and collapses to the strip below it. No sideways scroll at any
  width, touch targets at least 44 px.

### 12.4 Theming [D]

- **The kit's `theme`**: `"system" | "light" | "dark"` or
  `{ mode, light, dark }` colours over its tokens, contrast-checked at start
  (`themeContrastProblems` warns, never refuses).
- **`brand`**: `{ name, logo, logoDark?, tagline?, homeUrl?, side? }`. `logo` is
  a path on the app's origin or a `data:image/svg+xml` URL (the CSP's
  `img-src 'self' data:`); `name` is the logo's `alt` and the page title's
  suffix. Brand colours go through `theme` (`accent`, `accentContrast`), so
  they are checked like any other.
- **A CSS-variable surface**: the kit's colour tokens, plus `--radius`,
  `--font-sans` and three of this UI's own (`--auth-card-width`,
  `--auth-panel-bg`, `--auth-panel-text`), documented as the stable names a
  host may set under `[data-bun-ui="auth"]` (mount and embed) or in a
  stylesheet the served UI links (`stylesheet: "/brand.css"`, a same-origin
  path, §21). `theme.font` and `theme.radius` join the kit's theme for
  every UI (Q21).

### 12.5 Words and languages [D]

- **Every string is replaceable**: `text: Partial<AuthUiText>`, about 220
  keys in groups (`signIn.title`, `errors.INVALID_EMAIL_OR_PASSWORD`, …),
  with `{placeholders}`; checked at `authUi()` and at mount the way
  `idleText` is (an unknown key or a missing placeholder is refused, so a
  typo fails at start-up, not in front of a user).
- English is the default and the only language shipped (Q18). `locale` sets
  `Intl` formatting (session times, relative "2 hours ago"); `lang` and
  `dir` on the root follow `text.lang`/`text.dir`, and the styles use logical
  properties so a right-to-left language lays out mirrored (checked in
  Chrome with `dir="rtl"` in UA-4).
- Field labels, placeholders and messages are the app's, from §6.

### 12.6 Accessibility [D]

- One `h1` per page (the form's title), a `main` landmark, every input
  labelled and described (`aria-describedby` to its help and its error).
- On a failed submit, focus moves to the first wrong field; a form-level
  error is in a `role="alert"` region. On a page change, focus moves to the
  new heading.
- The code field is one input (§4.2). The QR code has the secret beside it as
  text. A CAPTCHA widget is the provider's (the README says to choose one
  with an accessible challenge, and ALTCHA's proof of work has none to
  solve).
- Contrast in both schemes and visible focus, checked by the security UI's
  `a11yChecks.ts`, which moves to `__tests__/harness/` for both.

### 12.7 Transitions [D]

- Page to page: a 180 ms cross-fade (View Transitions where the browser has
  them, an opacity fade otherwise); a step inside a flow (password → code,
  request → "check your e-mail"): 200 ms fade with an 8 px rise; errors fade
  in (150 ms); dialogs and toasts use the kit's.
- Leaving animates as arriving does (the kit's `reveal.ts` keeps an element
  until its exit ends).
- Never on a refresh of data, never delaying input, never moving the layout:
  the card's height changes at once, its content fades.
- `prefers-reduced-motion: reduce`: no movement, a 100 ms fade at most, the
  code field's shake removed; checked in Chrome both ways (§16.4).

---

## 13. Embedding

### 13.1 The mount (prebuilt) [D]

```ts
import { mountAuthUi } from "@bunnery/ui/auth/mount";
import "@bunnery/ui/auth/mount.css";

const mounted = mountAuthUi(element, {
  authBase: "/api/auth",
  configUrl: "/auth/config.json",       // or description: {...}
  basePath: "/account",                  // the host's routes the UI owns
  routing: "path",                       // "path" (history) | "memory" (one host route)
  onSignedIn: ({ returnTo }) => router.push(returnTo ?? "/"),
  // the kit's MountOptions: shell, theme, themeSource, layout, headers, credentials, fetch, encryptor, onNavigate
});
mounted.navigate("/sign-in"); mounted.unmount();
```

React is bundled in, for any host (Vue, Svelte, plain pages). Styles are
the scoped `mount.css` (`[data-bun-ui="auth"]` after the kit's `all: revert`
guard, keyframes named `bun-ui-auth-*`).

### 13.2 The embed (the host's React 19) [D]

```tsx
import { AuthUi, AuthUiProvider, SignInForm, useAuthUi } from "@bunnery/ui/auth/embed";
import "@bunnery/ui/auth/mount.css";

// The whole UI, routed inside the host's app:
<AuthUi authBase="/api/auth" description={description} basePath="/account" onNavigate={navigate} />

// Or one page inside the host's own layout:
<AuthUiProvider authBase="/api/auth" description={description} hrefs={{ signUp: "/register", forgotPassword: "/forgot" }}>
  <MarketingHeader />
  <SignInForm onSignedIn={() => navigate("/dashboard")} />
</AuthUiProvider>
```

- **Single pages**: `SignInForm`, `SignUpForm`, `ForgotPasswordForm`,
  `ResetPasswordForm`, `VerifyEmail`, `TwoFactorForm`, `TwoFactorSetup`,
  `MagicLinkForm`, `AccountProfile`, `AccountSecurity`, `AccountSessions`,
  `Organizations`, `AcceptInvitation`, `ConfirmIdentity` (§21). Each
  renders in place inside a `<div data-bun-ui="auth">` (a form belongs in the
  host's layout, unlike the idle screens' overlay, which portals). Its links
  go to `hrefs` the host gives, or call `onNavigate`.
- **`useAuthUi()`**: the session (`{ user, session } | null`, refreshed after
  every sign-in and sign-out), `signOut()`, and the description, for a host's
  own header.
- **Source, as `./idle/embed`**: the runtime is `app/auth/embed.ts` (TSX the
  host bundles with its React), the types a facade `lib/auth/embed.ts`;
  `react` and `react-dom` are optional peers listed only on this entry; it
  imports no stylesheet; nothing runs at import.
- **One core**: the mount is `createRoot(element).render(<AuthUi …/>)` over
  the same components, so the two cannot drift.

---

## 14. Nest

`@bunnery/nest/auth`'s `AuthModule.forRoot({ auth })` mounts better-auth;
the pages mount beside it on the adapter, as Nest apps mount the jobs UI
today (no module, no new Nest name in v1, Q16):

```ts
const adapter = new BunHttpAdapter();
const app = await NestFactory.create(AppModule, adapter);        // AppModule imports AuthModule.forRoot({ auth })
const ui = authUi({ auth: app.get(AUTH), basePath: "/auth" });
adapter.use(ui.basePath, ui.router);
const stepUp = stepUpHandler(auth, { clientIpHeader: DEFAULT_CLIENT_IP_HEADER });
adapter.use(stepUp.basePath, stepUp.router);                      // for /auth/confirm
await app.init();
```

Nest's pipeline and global prefix do not run for these routes (as for the
jobs UI). `examples/nest` gains `07-auth-ui/` and it is added to @bunnery/nest's
README. An `AuthGuard` that redirects a page request (rather than answering
`401`) to `ui.links.signIn(...)` is Q16.

---

## 15. Packaging

### 15.1 Entries [D]

| Entry | Runtime | Types | Needs |
|---|---|---|---|
| `./auth` | `lib/auth/index.ts`: `authUi`, `authUiLinks`, option and result types | `dts/auth/index.d.ts` | `@bunnery/auth` and `better-auth` (optional peers, this entry's alone); `consumerLib: ["DOM"]` for better-auth's declarations |
| `./auth/browser` | `lib/auth/browser/index.ts`: `AuthUiConfig` (the description as the page reads it), `isAuthUiDescription`, `safeReturnTo`, `checkField`, the text keys and defaults | `dts/…` | nothing (browser-safe, no runtime import beyond constants) |
| `./auth/mount`, `./auth/mount.css` | `dist/auth/mount/index.js` (React bundled) | `dts/auth/mount.d.ts` | nothing |
| `./auth/embed` | `app/auth/embed.ts` (TSX source) | `dts/auth/embed.d.ts` (the facade) | `react`, `react-dom`; `@bunnery/security` only for a CAPTCHA (dynamic import) |
| `./lib/auth`, `./lib/auth/browser` | the `./lib/*` mirrors, as every UI has | | |

- `@bunnery/auth`'s description type is mirrored by @bunnery/ui's
  `AuthUiConfig`, with a type test that `describeAuth`'s result is assignable
  to it (no package imports the other's types: §5.1's version check covers a
  run-time mismatch).
- `entryIsolation.test.ts` gets a row per entry (no `node:*`/`bun` from
  `./auth/browser`, `./auth/mount`, `./auth/embed`; `./auth` may reach
  `@bunnery/auth` and nothing else of the domain packages);
  `consumer-check.json` lists `peers: ["@bunnery/auth", "better-auth"]` on
  `./auth` and `./lib/auth`, so `checkPeerScopes` fails any other entry
  reaching them; `packaging.test.ts` checks that only the embed lists React.
- `files` gains `app/auth` (the embed's source), as `app/idle` is listed.
- `sideEffects` stays `["**/*.css", "./app/*/main.tsx"]`: `app/auth/main.tsx`
  is the served bundle's entry and matches; nothing else in `app/auth` runs
  at load (`treeShaking.test.ts` checks: an app importing `SignInForm` alone
  stays under a measured bound and leaves out the account pages, with the
  field removed as the negative control).

### 15.2 Dependencies [D]

- @bunnery/ui: `@bunnery/auth` (workspace) and `better-auth` (`>=1.7.8 <2`)
  as optional peers; **`@bunnery/client` from devDependency to dependency**
  (§8); no new third-party dependency (D8, D9).
- @bunnery/auth: `./ui` (`describeAuth`, `describeAuthHandler`) and
  `./fields` (`authFields`) are new entries, Bun-only and server-side, with
  no new dependency (`toStandardSchema` is @bunnery/common's, already its
  dependency).

### 15.3 The bundle budget row [D]

A public sign-in page is loaded by everyone, so its budget is tighter than
the consoles':

| | entry | entry gzipped | other chunks | gzipped |
|---|---:|---:|---:|---:|
| `auth` | 280 KiB | 88 KiB | 64 KiB | 22 KiB |

The entry holds React, the router, the kit's form components and the
sign-in, sign-up and two-factor-prompt pages; reset, verification, setup
(the QR encoder), passkeys, every account page and each CAPTCHA provider are
lazy chunks. Measured floor: the idle mount, 243 KB (76 KB gzipped) [M]
(Q9).

### 15.4 No TanStack Query (D6, Q8)

The pages are mostly single requests and forms; the account pages' lists are
few and small. A `useCall` hook of about 60 lines (loading, error, retry,
abort on unmount) replaces TanStack Query here, as the idle screens manage
without it, saving roughly 40 KB before gzip [I: measured in UA-4]. The kit
components that import TanStack (`ScreenErrorBoundary`,
`app/kit/unauthorized.ts`) are not used by this UI.

### 15.5 JIT and AOT [D]

`authUi()`'s request path is the kit's (the shell, the assets), so it adds no
request entry. Two hot paths are new and are written to the measured
patterns from the first commit: `describeAuth` (computed once, cached) and
`authFields`' validators and plugin hook (every sign-up and profile save:
the rules compiled at setup into one fixed-shape checker per field, regular
expressions built once, no per-request clone or spread). `@bunnery/auth/fields`
goes into `scripts/aot-explain.ts`'s `REQUEST_ENTRIES` (its hook runs on
requests), checked on a driver that signs one person up.

---

## 16. Tests

### 16.1 Unit and server [D]

- **@bunnery/auth `__tests__/ui/`**: `describeAuth` over a table of
  instances (each plugin on and off, social providers, verification on and
  off, `disableSignUp`, `freshAge`), the warnings, the cache, and the leak
  test (§5.1).
- **@bunnery/auth `__tests__/fields/`**: every type and rule refused and
  accepted by the generated validator, on the memory adapter and on
  `bunSqlAdapter` over SQLite; the wrong-typed values of #13604 refused (the
  negative control: the same sign-up through plain `additionalFields`
  stores them); the plugin's per-field answer; `unique` against an existing
  user; messages replaced per field.
- **@bunnery/ui `__tests__/auth/server/`**: `authUi()`'s options (each
  refusal's message), the base-path conflict with better-auth's, the shell's
  config and CSP (an absolute `authBase`, CAPTCHA sources), `config.json`,
  `Referrer-Policy`, `links`, `unauthorized`, the history fallback;
  `safeReturnTo`'s corpus with its negative control.

### 16.2 The parity test

For every field type and rule, a table of values (in range, at each bound,
past it, wrong type, empty, whitespace, unicode) goes through the server's
generated validator and the page's `checkField`; the verdicts and messages
must be equal. Negative control: a copy of `checkField` with one rule
dropped fails it. This is the test behind "the UI never accepts what the API
refuses".

### 16.3 DOM [D]

`__tests__/auth/app/`, on the harness: `dom.ts` binds `setupDom` at `/auth`
and preloads every lazy page; `renderApp.tsx` renders the real app over
`mockApi.ts`, a fake better-auth typed by `Routes`. Each page: loading,
data, empty, error and retry; every field's validation message beside it;
focus after a failed submit; the rate-limit countdown; each mapped error
code; the hand-offs of §3.2 (two-factor without `url`, reset `?error=`);
`pages` hiding; text overrides and their refusals. The rules of CLAUDE.md
hold (no static `react-dom`, `domLeak.test.ts`, serial `--randomize` with
varied, printed seeds). The placeholders guard
(`__tests__/placeholders/placeholders.test.ts`) gains `app/auth`.

### 16.4 Chrome end to end [D]

`__tests__/auth/e2e/harness.ts` (`startAuthHost`): a `BunHttpAdapter` on port
0, **a real `betterAuth()` on `bunSqlAdapter` over SQLite** (a temporary
file, `syncSchema: true`) with every supported plugin, a sink that captures
each e-mail and SMS (links and codes) for the test to follow, a fake OAuth
provider on the same adapter behind `genericOAuth` (so social sign-in runs
offline), `mountAuth`, `stepUpHandler` and `authUi()`, plus a `docsUi()`
whose `unauthorized` is `ui.unauthorized`.

- **Flows**: sign up with custom fields → follow the e-mailed link → signed
  in; sign out; sign in → set up an authenticator (code computed from the
  shown secret) → sign out → sign in with password and code → with a backup
  code; forgot → follow the link → reset → old password refused; magic link;
  e-mailed code; passkey through Chrome's virtual authenticator over CDP
  (`WebAuthn.addVirtualAuthenticator`, [U] on `Bun.WebView`); social through
  the fake provider; an invitation accepted signed out (sign up, come back);
  sessions listed and one revoked; "confirm it's you" on a stale session;
  `docsUi` → sign-in → back to the docs page; every open-redirect value of the
  corpus lands on `afterSignIn`.
- **Widths and motion**: every page at 390, 768 and 1440 px, with
  `a11yChecks.ts` (landmarks, one `h1`, names, placeholders, contrast in both
  schemes, visible focus, no sideways scroll) and the planted negative
  control (`PLANT`); transitions checked with `Emulation.setEmulatedMedia`
  `prefers-reduced-motion` on and off (as `__tests__/kit/e2e/idle.e2e.test.ts`
  does): computed durations zero under `reduce`, the layout unmoved either
  way. `layout.test.ts` and `layout.e2e.test.ts` gain the UI.
- **Mount and embed**: a fixture page mounting `mountAuthUi` and another
  bundling the embed with its own React (as the idle tests do), the
  single-form case inside a host layout, unmount leaving no listener.
- They skip visibly without Chrome, and run through the heavy-run wrapper
  like every @bunnery/ui test.

### 16.5 Bundle, isolation, messages [D]

The budget row (§15.3), `treeShaking.test.ts` and `entryIsolation.test.ts`
rows, `bundle-safety.test.ts` for `app/auth` (no server marker: `node:`,
`bun:`, `betterAuth`, `describeAuth`), `messages.test.ts` over the new
strings (no plan citations), and the build-declarations and consumer-check
runs (`peers` as §15.1).

### 16.6 The better-auth matrix [D]

`scripts/better-auth-matrix.ts --run` gains @bunnery/auth's `__tests__/ui` and
`__tests__/fields` (already in its suite), @bunnery/ui's `__tests__/auth/server`
and `__tests__/auth/app`, and a regeneration of `app/auth/api/routes.gen.ts`
from the column's better-auth with the difference reported (advisory). Per
CLAUDE.md's table: the lock (1.7.27) in every gate, **the floor (1.7.8) in
every PR touching `lib/auth`, `app/auth` or @bunnery/auth's `./ui` and
`./fields`**, the current beta once per merge window. The e2e runs on the
lock only.

### 16.7 Examples and the playground [D]

`examples/ui/auth/` (`run-all.ts`): `01-pages/pages.ts` reads the guide's
"Which pages show" table and checks it against `describeAuth` on instances
with each plugin (the pattern of the other UIs' parsed tables, with negative
controls), `02-fields/fields.ts` signs up with a declared field set,
`03-embed/`. The playground's hand-written sign-in page is replaced by
`authUi()` (UA-10), keeping its seeded operators and `returnTo` behaviour, and
`playground/sign-in.test.ts` becomes a test of the UI there.

---

## 17. Documentation

In the PR that ships each behaviour (the repository's rule), not after:

- **@bunnery/ui's README**: an "Auth" section (mounting, options table,
  pages, links, embedding); `guides/auth.md` with the "Which pages show"
  table (parsed, §16.7), the e-mail and SMS table of §11, theming and words.
- **@bunnery/auth's README**: "Describing the instance for a UI"
  (`describeAuth`), "Custom sign-up fields" (`authFields`, the type gap and
  why the validator), and the step-up page's two homes.
- **Site** (`site/content/ui/`, `site/content/auth/`): reference pages from the
  READMEs; guides "Add sign-in pages to an app", "Add your own sign-up
  fields", "The e-mails and texts sign-in sends", "Brand the sign-in pages",
  "Sign-in inside your React app", and a Nest page.
- **The skill**: `bun scripts/build-skill.ts`, its reference files committed;
  the hand-written Pitfalls gain "send the `url` better-auth gives",
  "require e-mail verification or sign-up reveals accounts", "declare fields
  with `authFields`, or better-auth stores any type", "never mount the UI
  under better-auth's base path".
- `bun scripts/docsSync.ts` clean on each PR; the site deployed after the
  last one merges (with the maintainer's yes).

---

## 18. Pull requests, sizes and order

| PR | What | Depends on | Size |
|---|---|---|---|
| **UA-1** | @bunnery/auth `./ui`: `describeAuth`, `describeAuthHandler`, `AuthUiDescription`, the warnings, the leak test; README section; matrix rows | — | 2 d |
| **UA-2** | @bunnery/auth `./fields`: `authFields` (declarations, generated validators on `toStandardSchema`, the plugin's per-field answer and `unique`), described by UA-1; memory and SQLite tests with #13604's negative control; `REQUEST_ENTRIES` row and AOT driver; README section | UA-1 | 2.5 d |
| **UA-3** | @bunnery/ui server: `lib/auth/` (`authUi`, `authUiLinks`, CSP and headers, `config.json`), `./auth/browser` (`AuthUiConfig`, `isAuthUiDescription`, `safeReturnTo` and its corpus, `checkField` and the parity test against UA-2), the kit's CSP `scriptSrc`/`frameSrc`; entries, peers, consumer-check, isolation and tree-shaking rows | UA-1, UA-2 | 2.5 d |
| **UA-4** | `app/auth` foundation: the shell's boot, router, frames (card, split), brand and theme extension (`font`, `radius`), text and locale machinery, error-code map, `useCall`, the typed client (`scripts/auth/routes-openapi.ts`, `gen:client`), the kit's `CodeInput`, `PasswordInput`, `ProviderButton`; the DOM harness binding; the budget row; the design pass | UA-3 | 3.5 d |
| **UA-5** | Core password flows (§4.1): sign in, sign up with fields, check e-mail, forgot, reset, verify, sign out, problem page; DOM tests; **the e2e harness** (real better-auth on SQLite, the mail sink) and these flows' e2e at three widths, reduced motion, a11y | UA-4 | 4 d |
| **UA-6** | Two-factor (§4.2): the prompt (TOTP, OTP, backup codes), setup (the kit's QR encoder, backup codes once), disable; DOM and e2e | UA-5 (harness) | 3 d |
| **UA-7** | Passwordless and social (§4.3): magic link, e-mailed code, phone, passkeys (the kit's WebAuthn helpers), social and generic OAuth (the fake provider in the harness), last-used method; DOM and e2e | UA-5 | 3.5 d |
| **UA-8** | Account and organisation (§4.4): profile with fields, security (password, e-mail, passkeys, linked accounts, delete), sessions (paged), organisations (switch, create, leave, invitations), accept invitation; the step-up page moved into the kit and served at `/confirm` (security UI unchanged, its tests moved); DOM and e2e | UA-5, UA-6 (setup screen links) | 4.5 d |
| **UA-9** | Embedding (§13): `./auth/mount` (+ `mount.css`), `./auth/embed` with `AuthUi`, `AuthUiProvider`, the single pages, `useAuthUi`; fixture pages in Chrome; tree-shaking bound for `SignInForm` alone | UA-5 to UA-8 | 2.5 d |
| **UA-10** | Integrations: CAPTCHA (§10.4) on the captcha plan's browser entry and problem; Nest (`examples/nest/07-auth-ui`, README); the other UIs' `unauthorized` recipe; the playground's sign-in replaced | UA-9; captcha C4 and C8 | 2 d |
| **UA-11** | Docs and examples: `examples/ui/auth` (the parsed pages table), site guides, skill, the matrix floor column run, the full gate | UA-10 | 1.5 d |

**About 31.5 agent-days.** UA-1 → UA-2 → UA-3 → UA-4 are one lane (10.5
days); then UA-5 first (it builds the e2e harness the others use), and
UA-6, UA-7 and UA-8 side by side by three agents once UA-5's harness is in
(their screens are separate folders; UA-8's step-up move touches the
security UI, so it lands last of the three); then UA-9 to UA-11. **With
three agents, about 12 to 14 working days**, inside the 4.4.0 window, which
already waits for the other batteries plans. Per the repository's agreement,
each agent runs only the focused tests of its part on both Buns, and the
coordinator runs the full gate once on the combined work.

If the window is short, the cut list (Q30), in order: phone sign-in (UA-7),
organisation create and leave (UA-8), delete account (UA-8), the split frame
(UA-4), each a later minor.

---

## 19. Risks

| Risk | Mitigation |
|---|---|
| better-auth's option shapes (`auth.options`, plugin ids, a plugin's `options`) are not a public contract and change between minors | only `describeAuth` reads them, in one module, each read defended; the matrix's floor and beta columns run its table; a wrong read hides a page rather than showing a broken one |
| The route map drifts from the app's better-auth version | `check:client`; the matrix regenerates per column; the pages call only described routes and treat undeclared statuses as results |
| Sign-up reveals accounts on apps without verification | worded honestly, warned at start-up (Q7) |
| better-auth stores wrong-typed field values (#13604) | `authFields`' validators; `unvalidated-field` warning for plain fields |
| A public page grows past its budget | the tight row (§15.3), lazy pages, no TanStack Query |
| Passkey JSON methods missing in a supported browser | the fallback; e2e on Chrome only, others [U] |
| The CAPTCHA work depends on another plan's schedule | UA-10 last; the pages work without a CAPTCHA |
| Two step-up pages (security UI, this UI) confuse an app | one component, two addresses; the README says which to pick |
| 31 days of work against a release window | three lanes, the cut list (Q30) |
| A theme or brand makes the page unreadable | the kit's contrast check warns at start; the a11y e2e runs on the default and on a branded fixture |

---

## 20. Open questions

**Decided 2026-12-24: the user accepted every proposal below, and chose the cut version of Q30 for 4.4.0.**

Ordered by how much they block. Each has a proposal.

1. **Q1. The name `/auth`.** The bun-auth plan reserved `/auth` for an admin
   UI. *Proposal:* `@bunnery/ui/auth` is these end-user pages; a later admin
   UI is `@bunnery/ui/auth-admin` (or `/users`), planned on its own.
2. **Q2. Where `describeAuth` lives.** *Proposal:* in @bunnery/auth (`./ui`),
   which knows better-auth and runs its matrix; @bunnery/ui reads only the
   JSON, with its own mirrored type and a version check. (The alternative,
   @bunnery/ui reading the instance itself, splits better-auth knowledge across
   two packages.)
3. **Q3. Router, mount and embed.** *Proposal:* all three, the router the
   default (§7.2), as every bunnery UI.
4. **Q4. Paths.** *Proposal:* base `/auth`; pages `/sign-in`, `/sign-up`,
   `/check-email`, `/forgot-password`, `/reset-password`, `/verify-email`,
   `/sign-out`, `/two-factor`, `/error`, `/account` (`/security`,
   `/sessions`, `/organizations`, `/two-factor`), `/accept-invitation/:id`,
   `/confirm`.
5. **Q5. Custom fields: declaration or derivation.** *Proposal:* both;
   `authFields()` recommended (it closes better-auth's type gap and carries
   labels and placeholders), plain `additionalFields` described from the
   instance with `authUi({ fields })` for presentation.
6. **Q6. The field plugin.** *Proposal:* `authFields().plugin()` is a
   better-auth plugin the app adds itself, answering `400` with every wrong
   field and checking `unique`; without it the page still validates, and a
   server refusal shows at the form's top.
7. **Q7. Sign-up without e-mail verification.** *Proposal:* the page follows
   the server (it says the address is taken, since better-auth's `422`
   already did) and `describeAuth` warns once; no option to hide it, which
   would only pretend.
8. **Q8. TanStack Query.** *Proposal:* not in this UI (D6).
9. **Q9. Budget row.** *Proposal:* entry 280 KiB (88 gzipped), chunks 64 KiB
   (22), re-measured in UA-4 and set to the measurement plus 10%.
10. **Q10. Passkeys without `@simplewebauthn/browser`.** *Proposal:* yes (D8):
    the browser's JSON methods and an 80-line fallback of our own.
11. **Q11. The QR code.** *Proposal:* an in-repo SVG encoder (byte mode,
    error correction M, versions 1 to 10, enough for an `otpauth://` URI),
    ported from a small MIT encoder with its notice, in the setup page's
    chunk; no dependency.
12. **Q12. Social brand marks.** *Proposal:* text buttons ("Continue with
    GitHub") with no built-in logos in v1, and `providers: { github: { icon,
    label } }` for an app's own (each brand's guidelines differ, and some
    require their own button).
13. **Q13. "Trust this device".** *Proposal:* hidden by default;
    `twoFactor: { trustDevice: true }` shows it, with a warning when a
    step-up asks for `totp`.
14. **Q14. Step-up reuse.** *Proposal:* move the security UI's step-up page
    into the kit unchanged and serve it at `/auth/confirm` too (D7); the
    security UI's address and behaviour stay.
15. **Q15. Idle on account pages.** *Proposal:* none (§10.5); the idle
    screens' "Sign in again" points here.
16. **Q16. Nest.** *Proposal:* the manual mount beside `AuthModule` in v1 (no
    new Nest name); an `AuthModule.forRoot({ ui })` option and a redirecting
    guard for page routes later, if asked.
17. **Q17. CAPTCHA timing.** *Proposal:* UA-10 waits for the captcha plan's
    C4 and C8; the UI ships without CAPTCHA support if they are not merged by
    then, and gains it in 4.4.x.
18. **Q18. Languages.** *Proposal:* English only, every string replaceable
    and checked; no bundled translations in v1.
19. **Q19. The frame option's name.** *Proposal:* `frame: "card" | "split"`
    (the kit's `layout` already means width and alignment).
20. **Q20. `brand.logo` sources.** *Proposal:* a same-origin path or a
    `data:image/svg+xml` URL, inside the kit's `img-src 'self' data:`.
21. **Q21. Fonts and radius in the kit's theme.** *Proposal:* add
    `theme.font` and `theme.radius` for every UI (a kit change, since an
    option every UI shares lives there).
22. **Q22. @bunnery/client as a dependency of @bunnery/ui.** *Proposal:* yes
    (browser-safe, no dependencies of its own; the jobs embed needs it too).
23. **Q23. Username availability.** *Proposal:* not called by default (it
    reveals accounts); `signUp: { checkUsername: true }` turns it on.
24. **Q24. The matrix.** *Proposal:* the 1.7.8 floor column on every PR
    touching the auth UI or @bunnery/auth's `./ui`/`./fields`, as §16.6.
25. **Q25. Account pages in the same UI.** *Proposal:* yes, at
    `/auth/account`, hideable with `pages: { account: false }`.
26. **Q26. "Keep me signed in".** *Proposal:* shown and checked by default
    (better-auth's own default); `signIn: { rememberMe: "hidden" }` hides it.
27. **Q27. Absolute `returnTo`.** *Proposal:* relative paths only by default;
    `returnOrigins` lists other origins, and must be a subset of better-auth's
    `trustedOrigins` (refused otherwise, since better-auth would refuse them).
28. **Q28. Delete account in v1.** *Proposal:* yes when
    `user.deleteUser.enabled`, behind "confirm it's you" and a typed
    confirmation.
29. **Q29. Organisation scope.** *Proposal:* list, switch, create (when
    allowed), leave, invitations; member management stays with an admin UI.
30. **Q30. If 4.4.0's window is short.** *Proposal:* cut in this order:
    phone sign-in, organisation create and leave, delete account, the split
    frame, each to a later minor.

---

## 21. Names needing approval

| Name | What |
|---|---|
| `@bunnery/ui/auth`, `/auth/browser`, `/auth/mount`, `/auth/mount.css`, `/auth/embed` | the entries |
| `authUi()`, `AuthUiOptions`, `AuthUi` (result: `basePath`, `router`, `links`, `unauthorized`, `description`) | the server function |
| `authUiLinks()` (`signIn`, `invitation`, `error`, `confirm`, `account`) | links for e-mails and other UIs |
| `mountAuthUi()`, `MountAuthUiOptions` | the mount |
| `AuthUi`, `AuthUiProvider`, `useAuthUi`, `SignInForm`, `SignUpForm`, `ForgotPasswordForm`, `ResetPasswordForm`, `VerifyEmail`, `TwoFactorForm`, `TwoFactorSetup`, `MagicLinkForm`, `AccountProfile`, `AccountSecurity`, `AccountSessions`, `Organizations`, `AcceptInvitation`, `ConfirmIdentity` | the embed |
| `AuthUiConfig`, `isAuthUiDescription`, `safeReturnTo`, `checkField`, `AuthUiText`, `DEFAULT_AUTH_UI_TEXT` | the browser contract |
| options `authBase`, `afterSignIn`, `afterSignOut`, `returnParam`, `returnOrigins`, `pages`, `fields`, `frame`, `brand`, `text`, `locale`, `stepUp`, `captcha`, `encryption`, `imageSources`, `stylesheet`, `providers`, `twoFactor.trustDevice`, `signIn.rememberMe`, `signUp.checkUsername` | `authUi()` and the mount |
| `theme.font`, `theme.radius` | the kit's theme, every UI |
| `--auth-card-width`, `--auth-panel-bg`, `--auth-panel-text` | CSS variables |
| `@bunnery/auth/ui`: `describeAuth()`, `describeAuthHandler()`, `AuthUiDescription`, `AuthUiField` | the description |
| `@bunnery/auth/fields`: `authFields()`, `AuthFieldDeclaration`, `AuthFields` (`additionalFields`, `plugin`, `description`) | custom fields |
| warning codes `account-enumeration`, `error-page`, `reset-without-sender`, `trust-device-with-step-up`, `field-without-placeholder`, `unvalidated-field` | @bunnery/auth's warnings |
| kit components `CodeInput`, `PasswordInput`, `QrCode`, `ProviderButton`; kit CSP `scriptSrc`, `frameSrc` | the kit |

---

## 22. What this plan could not verify

- **better-auth 1.7.8**, the floor: not installed; every [M] here is 1.7.27.
  The matrix's floor column (UA-1 onward) is the check.
- **Whether the magic-link, e-mail-OTP and phone sends answer alike for a
  missing account** (§10.2): not probed; UA-7 measures them and words the
  pages from the result.
- **That an extra body member (`fields`) on a plugin's `APIError` reaches
  the client intact** (§6.1): read in `better-call`'s source, not run.
- **That better-auth leaves a `Symbol.for` member on an `additionalFields`
  entry untouched** through `$context` (§6.1): [I]; UA-2 measures, with a
  `WeakMap` keyed by the entry object as the fallback.
- **Standard JSON Schema in arktype 2.2 and valibot 1.5** (§6.2): only zod 4.6
  was run.
- **Which browsers lack WebAuthn's JSON methods**, and whether
  `Bun.WebView`'s CDP (`view.cdp`, which the idle tests use for emulated
  media) reaches Chrome's virtual authenticator (§16.4).
- **Bytes of the real entry** (§15.3): only its floor (the idle mount) was
  measured.
- **Whether `@bunnery/common`'s router `fetch()` composes with `withAuth`** as
  §7.1 writes it: documented, not run here.
- No speed was measured or compared (the standing rule).
