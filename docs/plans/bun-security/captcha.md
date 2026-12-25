# CAPTCHAs: more providers, and verification the engine does on its own

A follow-up to [the bun-security plan](README.md); its evidence is in
[`evidence/captcha/`](evidence/captcha/README.md).
**Status: plan only, researched 2026-12-23. Nothing is built; the open
questions are the maintainer's.** Every new name is an open question
([§13](#13-open-questions)).
Written against `develop` at `63aa8551`, Bun 1.5.0+9749a871a, better-auth 1.7.27.
Marks: **[S]** read in the source or the provider's docs, **[M]** measured
([evidence](evidence/captcha/README.md)), **[D]** a design proposal, **[I]** inferred,
**[U]** not verified.

The maintainer's request: *"bun security addition of Google reCAPTCHA and other
famous captcha implementations with auto verification based on set options."*

## Summary

@bunnery/security already has CAPTCHAs, but only as an **interstitial**: when
the engine decides `challenge`, the client gets a challenge page (or a `403`
problem), solves Turnstile, hCaptcha or the built-in ALTCHA-compatible proof of
work, posts the answer to `/__bun-security/challenge`, and gets a 30-minute
clearance cookie. That works for a browser navigating to a page. It does not
cover the common case the request is about: **a form or an API call that must
carry a CAPTCHA token itself** (a sign-in, a sign-up, a password reset, a
contact form), verified on that same request, from options rather than code.

This plan adds:

1. **Providers**: Google reCAPTCHA v2 (checkbox and invisible) and v3 (score
   and action) over `siteverify`; reCAPTCHA Enterprise over its assessments
   API (no Google SDK); Friendly Captcha v2; and fixes and additions to the
   existing Turnstile (`idempotency_key` retries, `cdata`), hCaptcha
   (Enterprise risk score) and proof of work (the `altcha` name, ALTCHA's v3
   widget). Each is a few lines over `fetch`, as today. GeeTest v4 and
   CaptchaFox are second-wave; AWS WAF, Arkose and mCaptcha are left to the
   custom-provider interface, with reasons.
2. **A CAPTCHA gate the engine runs on its own**: rules, as data in the
   policy (so the security UI can edit them, without secrets), say which
   requests need a token (a route, a method, a profile such as `login`), from
   which provider, for which action and score, and **when**: always, after N
   failures (a counted rule's new `captcha` action), or when the engine's
   risk or a `challenge` decision says so. The engine reads the token from a
   header (`x-captcha-response`, the one better-auth's plugin reads), a form
   field or a JSON field, verifies it with a timeout, checks host, action,
   score and single use, and answers `captcha_required` or `captcha_failed`
   when it fails. A pass can be remembered for a while in a signed cookie.
3. **Provider outages decided by option**: fail closed, fail open, or fall
   back to the self-hosted proof of work, which has no third party to fail;
   with a breaker so an outage does not cost every request a timeout.
4. **A tiny browser helper**: render a widget, get a token, attach it; and a
   @bunnery/client middleware that answers `captcha_required` by solving and
   retrying. Tree-shakable, ESM, no side effects at import.
5. **Nest and better-auth**: a `@RequireCaptcha()` decorator on Nest, and in
   @bunnery/auth the sign-in routes gated adaptively (better-auth's own
   captcha plugin can only gate always), with a warning when both verify the
   same single-use token.

Two small bugs in today's adapters were found and measured on the way
([§2.4](#24-bugs-found)).

## Contents

1. [What was tested](#1-what-was-tested)
2. [What exists today](#2-what-exists-today)
3. [The providers](#3-the-providers)
4. [Which providers, and in what order](#4-which-providers-and-in-what-order)
5. [The design](#5-the-design)
6. [Configuration examples](#6-configuration-examples)
7. [The browser side](#7-the-browser-side)
8. [Nest and better-auth](#8-nest-and-better-auth)
9. [Package placement](#9-package-placement)
10. [JIT and AOT](#10-jit-and-aot)
11. [Pull requests](#11-pull-requests)
12. [Tests, docs and risks](#12-tests-docs-and-risks)
13. [Open questions](#13-open-questions)
14. [Sources](#14-sources)

## 1. What was tested

- The providers' published test keys against their real verify endpoints:
  Turnstile (pass and "already spent" secrets), hCaptcha (publisher keys) and
  reCAPTCHA v2 (Google's test pair) [M] ([E1](evidence/captcha/README.md#e1-the-providers-published-test-keys-against-the-real-verify-endpoints)).
  Nothing else was sent anywhere.
- Today's `turnstile()` and `hcaptcha()` adapters against those answers [M]
  ([E2](evidence/captcha/README.md#e2-todays-adapters-probed-adapter-probests)).
- The existing captcha test file: 15 pass [M] (E3).
- better-auth 1.7.27's captcha plugin, read in `node_modules/better-auth/dist/plugins/captcha/` [S].
- ALTCHA's widget source on GitHub (`src/types/index.ts`, `MIGRATION-v2.md`) [S].

Not tested: any widget in a browser, reCAPTCHA Enterprise, Friendly Captcha
(no published test keys), GeeTest, Arkose, AWS WAF.

## 2. What exists today

### 2.1 Files

| File | What it does |
|---|---|
| `packages/security/lib/challenge/types.ts` | `ChallengeProvider` (`id`, `field`, `issue(ctx)`, `verify(answer, ctx)`), `ChallengeContext` (`client`, `risk`, `hostname`), `ChallengeDescriptor` (`provider`, `field`, `html`, `scripts`, `script`, `origins.{frame,connect,style}`, `data`), `ChallengeVerdict` (`ok`, `reason`) [S] |
| `lib/challenge/captcha.ts` | `turnstile(options)` and `hcaptcha(options)` over one internal `captcha(kind, options)`. Options: `siteKey`, `secret`, `hostnames` (default: the request's host), `action`, `fetch`, `timeoutMs` (5000), `verifyUrl`. Posts `secret`, `response`, `remoteip` (and hCaptcha's `sitekey`) as a form; checks `success`, `hostname`, `action`; a network error, a timeout or a non-2xx fails the answer; tokens over 4096 characters are refused unsent [S] |
| `lib/challenge/pow.ts` | `powChallenge({ secret, … })`: ALTCHA v1 wire format, difficulty scaled by `risk`, bound to the client's /24 or /64, a local replay cache plus an optional shared store (`increment`), `solvePowChallenge` for API clients [S] |
| `lib/challenge/flow.ts` | `challenges({ provider, secret, ttl, path, cookie, header, title, page, now })`: `respond` (page for HTML-first `Accept`, else `403` problem `challenge_required` with the descriptor), `answer` (reads the provider's form field or JSON `{ answer }`, at most 16 KiB; on a pass mints a clearance, `303` back or `{ clearance, header, expiresAt }`), `cleared(facts)` [S] |
| `lib/challenge/clearance.ts` | `mintClearance`/`clearanceRefusal`: an HMAC-signed `v1.<expiry>.<nonce>.<binding>` token bound to a hash of the /24-or-/64 and the `User-Agent` [S] |
| `lib/challenge/page.ts` | `challengePage` and `challengeCsp`: `default-src 'none'`, scripts by nonce and from the descriptor's script origins, `frame-src`/`connect-src`/`style-src` from `origins`, `form-action 'self'` [S] |
| `lib/serve/challenge.ts` | what every integration shares: `challengeResponse`, `isChallengeAnswer`, `answerChallenge`, the `challenge.passed`/`challenge.failed` signals [S] |
| `lib/engine/security.ts` | `createSecurity({ challenge })`; a `challenge` hit resolves once per request to `challenge`, `cleared`, `crawler` (never challenged) or `block` (no flow) [S] |
| `lib/http/install.ts`, `lib/http/middleware.ts` | the answer endpoint taken in the early stage (`installSecurity`) or by `securityMiddleware`; route-stage challenges [S] |
| `packages/nest/lib/security/security.challenge.ts` | `SecurityChallengeException`: a route-stage challenge under `SecurityGuard` answers the flow's page or problem [S] |
| `lib/analytics/recorder.ts` | counts `challenges` by `outcome` from the two signals [S] |
| `site/content/security/challenges.mdx` | the guide, with "Use a CAPTCHA instead" [S] |

What triggers a challenge [S]: a list entry's `action: "challenge"`, a request
rule's, a counted rule's (a challenge ban for `duration`), the ladder's
15-minute step, a ban's, the bot signals' `challengeAt`, and the login
profile's account defences (a challenge at 10 failures per username, a
challenge ban at 10 distinct failing usernames per address, the failure-rate
rule's `respond: "challenge"`).

### 2.2 What it does well

Provider-neutral interface; no SDK; server-side verification always; strict
page CSP; clearance bound to network and browser; replay-safe proof of work
across processes; secrets never in a policy or bundle (control-plane.md §8
already plans `secretRef` names resolved from the environment) [S].

### 2.3 What is missing

| Gap | Why it matters |
|---|---|
| **No inline verification.** A token can only arrive at the answer endpoint, after an interstitial. | A sign-in form or a JSON API carries its token in the same request. Today a `challenge` on `POST /login` loses the body (`returnTo` is `/` for a non-GET) and an SPA needs two extra round trips (answer, then retry with the clearance header). |
| **No "this route always needs a CAPTCHA" option.** Only a request rule with `action: "challenge"`, which is the interstitial above. | The most common configuration of all. |
| **No reCAPTCHA** (v2, v3, Enterprise), no Friendly Captcha. | reCAPTCHA is the most deployed; the request names it. layers.md L10.2 listed it for v1; Q9 moved it to later. |
| **No score.** `ChallengeVerdict` is `ok`/`reason`. | reCAPTCHA v3, reCAPTCHA Enterprise and hCaptcha Enterprise answer a score; thresholds per action are the point of them. |
| **One provider per flow**, no fallback. | A provider outage fails every answer; no "low v3 score → show a checkbox". |
| **No fail-open choice and no breaker.** A failure always fails the answer, after up to `timeoutMs`. | Friendly Captcha and GeeTest recommend failing open; a site's sign-in should not wait 5 s per attempt during an outage. |
| **No replay cache for hosted tokens.** | Turnstile's reuse detection is eventually consistent: two submissions within about 5 s can both pass [S]. |
| **No test mode**, and the test keys do not work with the defaults (§2.4). | Every app needs CAPTCHAs off or faked in its tests. |
| **The descriptor has no `script-src` origins of its own** (scripts' origins come from `scripts`, one URL each). | reCAPTCHA's `api.js` loads more script from `www.gstatic.com` [S], which the page's CSP would refuse. |
| **No browser helper** beyond the challenge page's inline callback. | An app rendering its own form wires each provider by hand. |
| **No Nest decorator or @bunnery/auth integration** for a token on the request. | |

### 2.4 Bugs found

Both are in the area this plan changes, so under the project's "fix bugs in
scope" rule they are fixed in PR-C1, with tests; they could also be filed on
bunnery/bunnery first (Q19).

1. **`hcaptcha({ action })` refuses every token** [M]. hCaptcha's siteverify
   answers no `action`; the shared adapter compares `result.action` with the
   option. The option should not exist for hCaptcha (a type error), or be
   refused by a `ConfigError`.
2. **The providers' test keys fail the default hostname check** [M]. Their
   verify answers name a fixed host (`example.com`, `dummy-key-pass`,
   `testkey.google.com`), never the app's. Nothing says to add it to
   `hostnames`. Fix: a test mode that accepts each provider's test host only
   with a test secret, and a README line.

## 3. The providers

Token lifetimes and limits are the providers' own statements.

| Provider | Verify | Request | Answer read | Lifetime, use | Test keys | Client field | CSP (beside a nonce) |
|---|---|---|---|---|---|---|---|
| **reCAPTCHA v2** (checkbox, invisible) | `POST https://www.google.com/recaptcha/api/siteverify` (or `www.recaptcha.net`) | form: `secret`, `response`, `remoteip`? | `success`, `challenge_ts`, `hostname`, `error-codes` | 2 min, once (`timeout-or-duplicate`) | site `6LeIxAcTAAAAAJcZVRqyHh71UMIEGNQ_MXjiZKhI`, secret `6LeIxAcTAAAAAGG-vFI1TnRWxMZNFuojJ4WifJWe`: any token passes, host `testkey.google.com` [M] | `g-recaptcha-response` | script `https://www.google.com/recaptcha/`, `https://www.gstatic.com/recaptcha/`; frame `https://www.google.com/recaptcha/`, `https://recaptcha.google.com/recaptcha/`; connect `https://www.google.com/recaptcha/` |
| **reCAPTCHA v3** (score) | same endpoint | same | plus `score` (0.0 bot … 1.0 human), `action` | 2 min, once; `execute()` at the action, not at load | none fixed: Google advises a separate key; the v2 test pair answers no score [M] | the app's (token from `grecaptcha.execute(key, { action })`) | as v2 |
| **reCAPTCHA Enterprise** (Fraud Defense) | `POST https://recaptchaenterprise.googleapis.com/v1/projects/{project}/assessments`, `?key=API_KEY` or `Authorization: Bearer` | JSON `{ event: { token, siteKey, expectedAction, userIpAddress, userAgent, ja3, ja4 } }` | `tokenProperties.{valid, invalidReason, action, hostname, createTime}`, `riskAnalysis.{score, reasons}`, `name` | 2 min, once | test keys made with `gcloud recaptcha keys create --testing-score=… --testing-challenge=…` (fixed score; cannot be edited later) | as v2/v3 (`grecaptcha.enterprise`) | as v2 [I] |
| **hCaptcha** | `POST https://api.hcaptcha.com/siteverify` (form only) | `secret`, `response`, `remoteip` (recommended), `sitekey` | `success`, `challenge_ts`, `hostname`, `error-codes`; Enterprise `score` (risk: higher is worse [I]), `score_reason` | 120 s, once (`expired-input-response`, `already-seen-response`) | site `10000000-ffff-ffff-ffff-000000000001`, secret `0x0000000000000000000000000000000000000000`, token `10000000-aaaa-bbbb-cccc-000000000001`, host `dummy-key-pass` [M]; Enterprise safe `20000000-…-000000000002`, bot `30000000-…-000000000003` | `h-captcha-response` | `https://hcaptcha.com` and `https://*.hcaptcha.com` in script, frame, style, connect |
| **Cloudflare Turnstile** | `POST https://challenges.cloudflare.com/turnstile/v0/siteverify` (form or JSON) | `secret`, `response` (≤ 2048), `remoteip`, `idempotency_key` (a UUID: retries with it are not reuse) | `success`, `challenge_ts`, `hostname`, `error-codes` (incl. `internal-error`: retry), `action`, `cdata`, `metadata.ephemeral_id` (Enterprise); test results carry `metadata.result_with_testing_key` [M] | 300 s, once; reuse rejected ≥ 99 % from 5 s after the first validation (eventually consistent) | sites `1x00000000000000000000AA` pass, `2x00000000000000000000AB` fail, `1x…BB`/`2x…BB` invisible, `3x00000000000000000000FF` interactive; secrets `1x0000000000000000000000000000000AA` pass, `2x…AA` fail, `3x…AA` spent; token `XXXX.DUMMY.TOKEN.XXXX`; host `example.com`, no `action`/`cdata` [M] | `cf-turnstile-response` | script and frame `https://challenges.cloudflare.com`; nonce propagates; `strict-dynamic` works |
| **Friendly Captcha v2** | `POST https://global.frcapi.com/api/v2/captcha/siteverify` or `https://eu.frcapi.com/…` (Germany; paid plans) | header `X-API-Key`; JSON or form `response` (≤ 16 KB), `sitekey` | `success`; `data.{event_id, challenge.{timestamp, origin}, risk_intelligence}`; `error.{error_code, detail}`: `auth_required`, `auth_invalid`, `sitekey_invalid`, `response_missing`, `bad_request` (4xx: our config), `response_invalid`, `response_timeout`, `response_duplicate` (200) | expires (no figure given), once | **none published**: their guide says mock the call, allow-list IPs or use a bypass secret | `frc-captcha-response` | frame `https://*.frcapi.com` (their guide says that is usually enough) [S]; script: the SDK, best self-hosted [U] |
| **ALTCHA** (our `powChallenge`) | none: verified locally (HMAC, hash, expiry, replay) | — | — | `expiresIn` (300 s), once (our replay cache) | not needed: deterministic | `altcha` | nothing third-party |
| **GeeTest v4** | `POST https://gcaptcha4.geetest.com/validate?captcha_id=…` (form) | `lot_number`, `captcha_output`, `pass_token`, `gen_time`, `captcha_id`, `sign_token` = hex HMAC-SHA256(key, `lot_number`) | `status` (`success`/`error`), `result` (`success`/`fail`), `reason`, `captcha_args`; on error `code`, `msg`, `desc` | short; once [U] | none published [U] | four values (a JSON token on our side) | GeeTest's static and API hosts [U] |
| **Arkose (FunCaptcha)** | Verify API v4 (per-customer host) [U] | private key and session token [U] | `1`/`0` or full JSON [S] | — | not public | — | — |
| **AWS WAF CAPTCHA** | none for an app server: WAF itself enforces at CloudFront, ALB, API Gateway; the token is WAF's `aws-waf-token` cookie [S] | — | — | immunity time (WAF) | — | — | — |
| **mCaptcha** | self-hosted server (AGPL-3.0), last release v0.1.0 on 2024-03-15, last push 2025-10-07 [M] | [U] | [U] | — | — | — | the self-hosted server |

Other facts that shape the design:

- **reCAPTCHA quotas**: above 1,000 QPS or 1,000,000 calls a month per site
  needs Enterprise; **an over-quota v3 key "may fail open" with a static score
  of 0.9** for the rest of the month, silently [S]. Enterprise: 10,000
  assessments a month free [S]. A new Enterprise key answers `0.9` with
  `LOW_CONFIDENCE` for about 48 hours [S].
- **reCAPTCHA v3 action names**: letters, digits, `/` and `_`, never
  user-specific; check the answered action [S]. Default threshold 0.5,
  tuned after running without enforcing [S].
- **reCAPTCHA cookies**: `_GRECAPTCHA`, a necessary cookie; `www.recaptcha.net`
  avoids the `www.google.com` domain and works where it is blocked [S].
- **hCaptcha's `hostname`** comes from the browser, so it is a check against
  misuse, not authentication [S].
- **Turnstile**: up to 20 widgets and 10 hostnames per widget free [S];
  pre-clearance needs `connect-src 'self'` [S].
- **Friendly Captcha** and **GeeTest** both recommend accepting the request
  when their API is down, and alerting [S]. better-auth fails closed after
  10 s [S].
- **ALTCHA**: the widget is at v3 (3.9.1 on 2026-12-19) [M], a rewrite with
  a key-derivation proof of work (PBKDF2, scrypt, Argon2id) and a single
  `challenge` attribute replacing `challengeurl`/`challengejson`; its types
  keep a `ChallengeV1` (`algorithm`, `challenge`, `salt`, `maxnumber`,
  `signature`), so it still reads our format [S], unproven in a browser [U].
  The default bundle needs relaxed CSP (styles and workers inline); the
  strict-CSP build is `altcha/external` [S]. Importing `altcha` registers the
  element (a side effect) [S].

GDPR and privacy, in short: reCAPTCHA and hCaptcha send the visitor's IP and
browser data to a third party (consent banners commonly list reCAPTCHA);
Turnstile is marketed as privacy-preserving but is still a third-party call;
Friendly Captcha offers EU-only processing on paid plans; ALTCHA and our proof
of work send nothing anywhere. The plan's docs page says which is which, and
what `remoteip` sends (§5.6). Not legal advice; the page says so.

## 4. Which providers, and in what order

| Wave | Provider | Why |
|---|---|---|
| **1** | **reCAPTCHA v2 and v3** | the most deployed; the request names it; same `siteverify` shape as ours; free test pair for v2 |
| 1 | **Turnstile, hCaptcha** (exist) | fix §2.4; add `idempotency_key` retries, `cdata`, hCaptcha's Enterprise score |
| 1 | **ALTCHA / proof of work** (exists) | the default and the outage fallback: no third party, no network, no quota, no consent banner |
| **2** | **reCAPTCHA Enterprise** | the same widget with assessments, reasons and a 10k free tier; a different endpoint and auth (API key, or a bearer token the app supplies: no Google SDK) |
| 2 | **Friendly Captcha v2** | the EU and privacy choice; simple JSON API with an API key |
| **3** | **GeeTest v4**, **CaptchaFox** | GeeTest: large in Asia, four-part answer, HMAC `sign_token`; CaptchaFox: what better-auth supports, a `siteverify` clone [I] |
| Custom only | **Arkose**, **AWS WAF**, **mCaptcha**, Vercel BotID | Arkose is an enterprise contract with no public test keys; AWS WAF verifies at its own edge and has no verify call for an app server (an app behind it reads nothing, or WAF's labels in a header); mCaptcha is an AGPL server with no release since 2024; BotID is Vercel-only. Each can be a `ChallengeProvider` of the app's own; the site gets a "write your own provider" how-to with mCaptcha as the worked example (Q7). |

## 5. The design

### 5.1 Two ways a CAPTCHA reaches the server

- **Interstitial** (today): the engine answers a `challenge` with a page or
  problem; the answer endpoint verifies and mints a clearance. Kept unchanged.
- **Inline** (new): the request that needs protection carries the token
  itself; the engine verifies it **before the handler runs** and either lets
  the request through or answers a problem. No extra endpoint, no lost body.

Both use the same providers. Every provider gains a richer verify, so a
score can be checked, while `ChallengeProvider.verify` keeps its signature:

```ts
/** What a provider learned from one token (inline and interstitial). [D] */
interface CaptchaAssessment {
  readonly ok: boolean;               // success, host, action and score all held
  readonly provider: string;          // "recaptcha", "turnstile", …
  readonly score: number | undefined; // normalised: 1 = human, 0 = bot (hCaptcha's risk inverted)
  readonly action: string | undefined;
  readonly hostname: string | undefined;
  readonly codes: readonly string[];  // the provider's error codes, for logs
  readonly reason: string | undefined; // ours: "missing", "host", "action", "score", "replayed", "unavailable", "rejected"
  readonly unavailable: boolean;      // the provider could not answer (timeout, 5xx, network)
  readonly testKey: boolean;          // answered by a test key
}
interface CaptchaProvider extends ChallengeProvider {
  assess(token: string, expect: CaptchaExpectation, context: ChallengeContext): Promise<CaptchaAssessment>;
}
```

One object shape for every outcome (fixed fields, `undefined` where absent)
keeps it fast under the JIT and `--aot` (§10).

### 5.2 Rules: who needs a CAPTCHA, as policy data

The engine is configured in two halves, as the plan already does for
secrets (control-plane.md §8):

- **In code** (secrets, never in a policy): the providers, by name.
- **In the policy** (data the security UI can edit, no secrets): the rules.

```ts
// code [D]
createSecurity({
  policy,
  captcha: captchaProviders({                     // name: Q1
    recaptcha: recaptcha({ siteKey, secret: process.env.RECAPTCHA_SECRET! }),
    turnstile: turnstile({ siteKey, secret: process.env.TURNSTILE_SECRET! }),
    pow: powChallenge({ secret: process.env.POW_SECRET! }),
  }),
});

// policy [D]
captcha: {
  rules: [
    {
      id: "login-v3",
      when: { all: [{ method: { equals: "POST" } }, { path: { equals: "/login" } }] }, // request-rule conditions, reused
      // or profile: "login"
      provider: "recaptcha",           // a name from the code half; a list = alternatives, §5.5
      action: "login",                 // checked against the answer; sent to the widget
      minScore: 0.5,                   // score providers only; refused for v2/Turnstile at compile
      require: "always",               // or { afterFailures, … }, "onRisk", "onChallenge": §5.4
      remember: "10m",                 // optional: a pass clears this rule for the client, §5.7
      onUnavailable: "closed",         // "closed" | "open" | { fallback: "pow" }: §5.6
      mode: "enforce",                 // or "dryRun": verify and record, never refuse
    },
  ],
  token: { header: "x-captcha-response", field: true, jsonField: "captchaToken" }, // §5.3
},
```

- A rule's `provider` naming nothing the code registered refuses the policy
  at load, with the names known (the policy is compiled once).
- `minScore` and `action` are checked at compile against what the provider
  can answer: `minScore` on a v2 or Turnstile key is a `ConfigError`, as is
  `action` on hCaptcha (§2.4).
- **A v3 rule refuses an answer with no score** [D]: the reCAPTCHA v2 test
  pair answers no score [M], and better-auth's handler lets a scoreless
  answer pass a `minScore` check [S] (`isV3(…) && score < minScore`), so a v2
  token satisfies a v3 rule there. Worth an upstream note (Q19).
- Per-action thresholds are one rule per action, or a `minScore` map on one
  rule (`minScore: { login: 0.7, signup: 0.5 }`, Q5).
- `mode: "dryRun"` verifies and records scores without refusing: Google's
  own advice for v3 is to observe before enforcing [S].
- Rules can also be attached in code: `securityProfile("login", { captcha:
  "login-v3" })`, or `requireCaptcha({ provider: "recaptcha", action:
  "login", minScore: 0.5 })` as a route middleware (Q2). Code-attached rules
  compile at registration, never per request.

### 5.3 Where the token is read

In order, the first present wins [D]:

1. **A header**, `x-captcha-response` by default: what better-auth's client
   sends, so one client works with both; readable in the **early stage**,
   before the body is read, which makes a missing token the cheapest refusal.
2. **The provider's form field** (`g-recaptcha-response`,
   `cf-turnstile-response`, `h-captcha-response`, `frc-captcha-response`,
   `altcha`): on @bunnery/common and Nest, from `req.body` as @bunnery/common
   parsed it, in the **route stage**. No second parse.
3. **A JSON field** (`captchaToken`, Q4): the same, for a JSON body.

On a plain `Bun.serve` (`./serve`'s `withSecurity`) the body has not been
parsed: header only by default; `body: true` reads a **clone** capped at
16 KiB (the answer endpoint's cap) for form and JSON (Q4). A token over the
provider's maximum (Turnstile 2048, 4096 for others today) is refused unsent.

Whether the field stays in `req.body` for the handler: kept (Q6); deleting
would be a per-request `delete`, which §10 avoids anyway.

### 5.4 When a CAPTCHA is required (`require`)

| `require` | Meaning | Built on |
|---|---|---|
| `"always"` (default) | every matching request | the rule's matcher |
| `{ afterFailures: 3, window: "15m", by: "username" \| "address" \| ["username", "address"], for: "15m" }` | after N failures of the profile's outcome (`auth.failure`) for that key, for `for` | a **counted rule with a new action, `captcha`** (a "captcha ban"): the existing counters, keys (username as HMAC) and shared store; the trip does not refuse the tripping request, which already ran |
| `"onRisk"` with `riskAt: 2` | when the request's risk (bot signals, IP intelligence classes) reaches it | the bot signals' risk, already computed in the early stage |
| `"onChallenge"` | whenever the engine decides `challenge` for a request this rule matches, answer it **inline** (a token on the retried request) instead of with the interstitial | the existing challenge resolution in `lib/engine/security.ts` |

The counted rule form also works on its own, for lists and request rules:
`action: "captcha"` beside `"challenge"` (Q3). `"challenge"` stays the
interstitial; `"captcha"` means "this request, and the key's next requests
for `duration`, must carry a token".

### 5.5 Several providers

- **Alternatives**: `provider: ["turnstile", "pow"]`: the answer names which
  one it used (`x-captcha-provider`, or the field it arrived in); the
  `captcha_required` problem lists them in order, so the client renders the
  first it can (a browser without third-party scripts allowed uses `pow`).
- **Escalation on a low score**: `escalate: { below: 0.5, to: "recaptcha-v2" }`:
  a v3 score between `minScore` (refuse) and `below` answers
  `captcha_required` for the interactive provider instead of refusing, the
  pattern Google suggests for v3 [I]. With `minScore: 0.3, escalate: { below:
  0.7, to: "turnstile" }`: under 0.3 refused, 0.3–0.7 a checkbox, above 0.7
  through.
- **Fallback on an outage**: §5.6.

### 5.6 Outages, timeouts and the breaker

- **`timeoutMs`**, per provider, default 5000 today (better-auth: 10,000)
  (Q8 for a lower default, e.g. 3000). `AbortSignal.timeout` as today.
- **Retries**: only Turnstile, only with an `idempotency_key` (one UUID per
  token, reused across attempts, so a retry is not reuse), only on
  `internal-error`, a 5xx or a network error, once, inside the same
  timeout [S]. Other providers do not offer a safe retry; reCAPTCHA's single
  use would turn a retry into `timeout-or-duplicate`.
- **`onUnavailable`** (the provider could not answer: timeout, network, 5xx,
  or a 4xx meaning *our* configuration is wrong):
  - `"closed"`: answer `503 captcha_unavailable` (Q9 for the status).
  - `"open"`: let the request through, tagged `captcha-unverified`
    (`decision.tags`), raise a `captcha.unavailable` warning, count it.
  - `{ fallback: "pow" }`: answer `captcha_required` for the fallback
    provider: the client solves the proof of work, which needs no third
    party. Default when a `pow` provider is registered (Q10).
- **The breaker**: after `breaker.failures` (5) consecutive unavailable
  answers from one provider within `breaker.window` (30 s), the provider is
  marked down for `breaker.cooldown` (30 s): `onUnavailable` applies at once,
  without a call, then one trial call. In memory per process; the state shows
  in `security.status().captcha` and the security UI's service page.
- A **4xx from the provider** (`invalid-input-secret`, Friendly Captcha's
  `auth_invalid`) is never failed open: it is a misconfiguration, logged as
  an error once per interval, answered as `"closed"`.
- reCAPTCHA's **over-quota "0.9" answers** cannot be told from real ones [S];
  the docs page says so, and the analytics' score histogram makes a flat 0.9
  visible.

### 5.7 Remembering a pass

`remember: "10m"` mints a **CAPTCHA clearance** after a pass: the existing
clearance format and key, with the rule id in the signed value, bound to the
client's /24-or-/64 and `User-Agent` hash, in a cookie (`__Host-` over HTTPS)
and, for an API client, a header. A later request matching the same rule
with a valid one is not asked again. Off by default; documented as wrong for
sign-in (`afterFailures` wants every attempt checked). Uses
`challenges()`'s `secret` or its own (Q11).

### 5.8 Replay, host, action

- **Replay**: a local LRU of `sha256(token)` (first 16 bytes) for the
  provider's token lifetime (120 s reCAPTCHA and hCaptcha, 300 s Turnstile),
  plus the engine's shared store (`increment` on `captcha:<hash>`, as the
  proof of work does) when there is one, with the same 100 ms store timeout
  and local-only fallback. Catches the same token submitted twice inside
  Turnstile's 5 s consistency window [S], and two concurrent verifications of
  one token (the second waits for the first's promise, then counts as a
  replay).
- **Host**: the answer's `hostname` (Friendly Captcha's `origin`, Enterprise's
  `tokenProperties.hostname`) must be in `hostnames`, default the request's
  host, as today. A provider's test host is accepted only with that
  provider's test secret.
- **Action**: the rule's `action` against the answer's (reCAPTCHA,
  Enterprise, Turnstile); `cdata` optionally against a value the app gives
  (Turnstile, `cdata: (req) => …`, Q12).
- **`remoteip`**: sent from the engine's resolved client address (trust-proxy
  aware), as today; `sendClientIp: false` turns it off for privacy (Q13).
  Enterprise also takes `userAgent` and, behind a proxy that forwards them,
  JA3/JA4 (the engine already reads a trusted proxy's `cf-ja4`) [S].

### 5.9 What a refused request gets

`403` (`400`? Q9) `application/problem+json`, `cache-control: no-store`:

```json
{
  "type": "about:blank", "title": "Forbidden", "status": 403,
  "code": "captcha_required",
  "captcha": {
    "providers": [
      { "provider": "turnstile", "siteKey": "0x4AAA…", "action": "login", "field": "cf-turnstile-response" },
      { "provider": "pow", "field": "altcha", "data": { "algorithm": "SHA-256", "challenge": "…", "maxnumber": 50000, "salt": "…", "signature": "…" } }
    ],
    "header": "x-captcha-response"
  }
}
```

`captcha_failed` carries the same body (a fresh challenge for `pow`). The
reason (`score`, `host`, `replayed`, provider codes) goes to the event and the
log, never to the client. An HTML form post (HTML first in `Accept`) gets the
same status and, through an `onRefused(req, problem)` hook, whatever page the
app renders (re-showing its form with an error); without the hook, the
problem. Signals: `captcha.passed`, `captcha.failed`, `captcha.unavailable`,
with the provider and, for score providers, the score bucket (Q14), so the
ladder's weights and counted rules can use them, and the recorder counts
`captcha` by provider and outcome.

### 5.10 Test mode

- `testMode: true` on the providers object (or per provider): accepts the
  providers' test hosts, and the analytics mark the passes `testKey`.
- **Outside test mode a test-key answer fails** (Turnstile's
  `result_with_testing_key`, the known test hosts) and logs an error once: a
  test secret left in production lets every bot through (Q15).
- Exported constants for the published test keys (`TURNSTILE_TEST_KEYS`,
  `HCAPTCHA_TEST_KEYS`, `RECAPTCHA_V2_TEST_KEYS`) in `./testing`, with what
  each does.
- `fakeCaptchaVerifier()` in `./testing`: a `Bun.serve` on port 0 speaking
  each provider's protocol (form or JSON, their field names and error codes,
  Enterprise's assessment JSON), scripted per token: `pass`, `fail`,
  `duplicate`, `expired`, `lowScore(0.2)`, `hang`, `500`. Point a provider's
  `verifyUrl` at it. Apps use it for their own tests; ours use it for every
  provider.

## 6. Configuration examples

All names are proposals (Q1–Q4).

**reCAPTCHA v3 on `/login`, score at least 0.5**

```ts
import { createSecurity } from "@bunnery/security";
import { captchaProviders, recaptcha } from "@bunnery/security/challenge";

const security = createSecurity({
  policy: {
    captcha: {
      rules: [{
        id: "login",
        when: { all: [{ method: { equals: "POST" } }, { path: { equals: "/login" } }] },
        provider: "recaptcha", action: "login", minScore: 0.5,
      }],
    },
  },
  captcha: captchaProviders({
    recaptcha: recaptcha({
      version: 3,
      siteKey: process.env.RECAPTCHA_SITE_KEY!,
      secret: process.env.RECAPTCHA_SECRET!,
    }),
  }),
});
```

```ts
// browser [D]
import { executeRecaptcha } from "@bunnery/security/challenge/browser";
const token = await executeRecaptcha({ siteKey, action: "login" });
await fetch("/login", { method: "POST", headers: { "x-captcha-response": token }, body });
```

**Turnstile only after 3 failed sign-ins** (per username or per address)

```ts
policy: {
  captcha: {
    rules: [{
      id: "login-after-failures",
      profile: "login",                    // routes marked securityProfile("login")
      provider: "turnstile",
      require: { afterFailures: 3, window: "15m", by: ["username", "address"], for: "15m" },
    }],
  },
},
captcha: captchaProviders({ turnstile: turnstile({ siteKey, secret }) }),
```

The first three attempts carry no token. The fourth from that username or
address gets `403 captcha_required` naming Turnstile; the client renders the
widget and sends the attempt again with the token. Equivalent as a counted
rule: `{ id: "login-captcha", event: "auth.failure", key: "username",
threshold: 3, window: "15m", duration: "15m", action: "captcha", profile:
"login" }`.

**ALTCHA, self-hosted, no third party**

```ts
policy: { captcha: { rules: [{ id: "contact", when: { path: { equals: "/contact" } }, provider: "pow" }] } },
captcha: captchaProviders({ pow: powChallenge({ secret: process.env.POW_SECRET!, store: security.store }) }),
```

The form embeds ALTCHA's widget pointed at a challenge route the engine
serves (`challenge="/__bun-security/captcha/pow"`, Q16) or the descriptor in
`captcha_required`; it posts the `altcha` field; the engine verifies it with
no network call.

**v3 first, a checkbox when the score is middling, the proof of work when Google is down**

```ts
rules: [{
  id: "signup", profile: "signup", provider: "recaptcha", action: "signup",
  minScore: 0.3, escalate: { below: 0.7, to: "turnstile" },
  onUnavailable: { fallback: "pow" },
}],
```

**Tests**

```ts
import { fakeCaptchaVerifier, TURNSTILE_TEST_KEYS } from "@bunnery/security/testing";
const fake = await fakeCaptchaVerifier({ tokens: { good: "pass", reused: "duplicate", slow: "hang" } });
turnstile({ ...TURNSTILE_TEST_KEYS.pass, verifyUrl: fake.url("turnstile") });
```

## 7. The browser side

A browser-safe entry, `@bunnery/security/challenge/browser` (Q17), following
the tree-shaking rule: ESM, named exports, **no side effect at import** (no
global, no script tag, no custom element registered until a function is
called), no `node:*`/`bun` in its graph.

```ts
loadCaptchaScript(provider, { nonce, host? }): Promise<void>     // inserts the provider's script once, with the page's nonce
renderCaptcha(element, descriptor, { nonce }): CaptchaWidget      // { token(): Promise<string>, reset(), remove() }
executeRecaptcha({ siteKey, action, nonce }): Promise<string>     // v3: execute at the action, never at load (2-minute tokens)
attachCaptcha(form, descriptor): () => void                       // fills the provider's field before submit
solveCaptchaProblem(problem, { element, nonce }): Promise<{ header: string; token: string }> // from a captcha_required body
```

- Each provider's loader is its own module, so an app using Turnstile ships
  none of reCAPTCHA's code; the `treeShaking.test.ts` row builds a one-export
  app and asserts its size and the absence of the others.
- The proof of work solves in a `Worker` created on call, with Web Crypto,
  reusing the challenge page's solver; or the app uses ALTCHA's own widget.
- **@bunnery/client middleware**, `captchaRetry({ solve })` (in
  `@bunnery/security/client`, beside encryption's `./client` pattern, Q17):
  on a `403` with `code: "captcha_required"` it calls `solve(problem)` (the
  app shows the widget) and retries the request once with the token header;
  a request body that is a stream is not retried. `captchaToken(getToken)`
  attaches a token before sending, for v3 and invisible Turnstile.
- @bunnery/ui: none of its UIs need a CAPTCHA (operators sign in through the
  app). It gains screens (§12.3).

## 8. Nest and better-auth

**Nest** (`@bunnery/nest/security`): `@RequireCaptcha({ provider, action,
minScore })` (or `@RequireCaptcha("rule-id")`) on a controller or method,
written as metadata `SecurityGuard` reads; the guard runs the inline check
after the route-stage decision, with the body Nest's adapter already parsed
(guards run after the adapter's body parsing on @bunnery/nest [I], to be
measured). A refusal is a `SecurityChallengeException`-like
`SecurityCaptchaException` carrying the problem, sent before any app filter can
reshape `code`, as challenges are today. `@SecurityProfile("login")` plus a
policy rule needs no decorator.

**better-auth.** Its captcha plugin (1.7.27) [S]:

- providers Turnstile, reCAPTCHA, hCaptcha, CaptchaFox, Vercel BotID;
- options `secretKey`, `endpoints` (default `/sign-up/email`,
  `/sign-in/email`, `/request-password-reset`), `minScore` (0.5),
  `expectedAction`, `allowedHostnames`, `siteKey`, `siteVerifyURLOverride`;
- the token in the `x-captcha-response` header; a missing one is a `400`, a
  failure a `403`, a provider error a `500`; a 10 s timeout, failing closed;
- **always on** for its endpoints: no "after N failures", no fallback, no
  replay cache, no test mode; a scoreless (v2) answer passes `minScore`.

How @bunnery/auth relates (Q18):

- **Recommend one verifier per route, never both.** A token is single use: if
  better-auth's plugin and @bunnery/security both verify it, the second gets
  `timeout-or-duplicate` and the sign-in fails. @bunnery/auth already only
  warns about the app's configuration; `authSignInProfiles` (or `mountAuth`)
  warns when the instance has the `captcha` plugin **and** the security
  policy has a captcha rule on the same routes.
- **`authSignInProfiles(auth)`** already marks better-auth's sign-in, sign-up
  and reset routes with profiles and reads the attempted username; so
  `profile: "login"` rules (including `afterFailures` by username) work on
  better-auth with no new API. Its `identify` supplies the username for
  `by: "username"`.
- **The same header** (`x-captcha-response`) means a better-auth client that
  sends `fetchOptions.headers["x-captcha-response"]` keeps working when the app
  moves from the plugin to @bunnery/security; `createAuthClient` (in
  `./client`) can take the `captchaRetry` middleware.
- The docs page compares them: the plugin for "always on, one provider";
  @bunnery/security for adaptive, several providers, fallback, analytics.

## 9. Package placement

| What | Where | Why |
|---|---|---|
| Providers (`recaptcha`, `recaptchaEnterprise`, `friendlyCaptcha`, fixes to `turnstile`/`hcaptcha`, `altcha` alias of `powChallenge`) | `@bunnery/security/challenge` (exists) | they are challenge providers; usable by the interstitial flow unchanged |
| `captchaProviders()`, the inline gate, its compile | engine core (`lib/captcha/`), the option on `createSecurity`; the policy section in `lib/policy/` | the rules are policy; the gate runs in both stages like the other layers |
| `./serve`, `./http` integration | the existing early-stage and route-stage hooks | no new install step |
| Browser helpers | `@bunnery/security/challenge/browser` (new, browser-safe) | first browser entry of the package beside `./control/contract`; `sideEffects` stays as it is (the new modules are side-effect free); the entry-isolation and tree-shaking tests get rows |
| @bunnery/client middleware | `@bunnery/security/client` (new), @bunnery/client an optional peer only it needs (Q17) | as @bunnery/encryption's `./client` |
| Test kit | `@bunnery/security/testing` (exists) | `fakeCaptchaVerifier`, the test-key constants, a provider conformance kit |
| Nest | `@bunnery/nest/security` (exists) | decorator and guard |
| better-auth | `@bunnery/auth/security` (exists) | the warning; docs |
| Request entries for `aot-explain.ts` | `./serve` and `./http` (already listed); the gate is reached through them | no new request entry unless the gate gets its own subpath |

No new runtime dependency anywhere: `fetch`, `node:crypto`, `URLSearchParams`.
reCAPTCHA Enterprise takes an API key or a `token: () => Promise<string>`
callback so an app on Google Cloud can pass its own access-token source;
no `google-auth-library` (Q20).

## 10. JIT and AOT

Under the repo's rule (fast on both from the first commit):

- **Everything is compiled at setup**: rule matchers (the request-rule
  compiler, no regex built per request), the per-provider constants (verify
  URL, field name, the static form fields), the `token` sources as an array of
  small readers, thresholds as numbers. Policy reloads recompile; a request
  never parses options.
- **The hot path is short**: one header `get` (or a property read on the
  parsed body), a length check, `createHash("sha256")` of the token for the
  replay cache, one `fetch`. No clone, no spread, no `delete`, no BigInt;
  results are one fixed-shape object (§5.1).
- **Outbound verify** uses Bun's `fetch`, which keeps connections alive and
  pools them by default [I]; at setup each provider calls `fetch.preconnect`
  on its verify origin (declared in `bun-types` [S]) so the first sign-in
  does not pay DNS and TLS. A Turnstile JSON body is built from a prebuilt
  template; the form body is a `URLSearchParams` with the secret set once.
- **The early stage refuses first**: a rule that only reads the header
  refuses a missing token before the body is read.
- **Measure**: a driver (`benchmarks/aot-captcha/driver.ts`) that sets the gate
  up as an app does and serves one request against the fake verifier, for
  `bun check --aot --explain`; `REQUEST_ENTRIES` unchanged unless a new
  subpath serves requests. A JIT-versus-compiled comparison is a speed
  comparison and needs the maintainer's yes.

## 11. Pull requests

Small and ordered; each with its README, site page, skill reference and
`docsSync` in the same PR (the repo's rule).

| PR | What | Depends on | Size |
|---|---|---|---|
| **C0** | Fix §2.4 (hCaptcha `action` refused at construction; test hosts documented) and `ChallengeDescriptor.origins.script`; tests with negative controls | — | ~0.5 d |
| **C1** | Provider core: `CaptchaProvider.assess`, `CaptchaAssessment`, the shared verify helper (form or JSON, bounded JSON read, `AbortSignal.timeout`, error-code mapping, unavailable vs rejected), the replay cache (local + store), test-key detection and `testMode`; Turnstile `idempotency_key` retry and `cdata`; hCaptcha Enterprise score (inverted) | C0 | ~2 d |
| **C2** | `recaptcha({ version: 2 \| 3, host })`: siteverify, `score`/`action`, scoreless answers refused by v3, the widget's descriptor and page support (v2 checkbox, v2 invisible, v3 execute in the page's inline script), `www.recaptcha.net` | C1 | ~1.5 d |
| **C3** | `testing`: `fakeCaptchaVerifier`, the test-key constants, a provider conformance kit run on every provider | C1 | ~1.5 d |
| **C4** | The inline gate: `captchaProviders`, the policy's `captcha` section (schema, JSON Schema, compile, `explain()`), token sources, `require: "always"`, outcomes and problem codes, signals, analytics counts, `remember`, `mode: "dryRun"`; `./serve` and `./http` | C1, C3 | ~3 d |
| **C5** | `onUnavailable` and the breaker; `escalate`; alternatives; status | C4 | ~1.5 d |
| **C6** | Adaptive: counted rules' and lists' `action: "captcha"`, `require: { afterFailures }`, `"onRisk"`, `"onChallenge"` | C4 | ~2 d |
| **C7** | `recaptchaEnterprise()` (assessments, API key or token callback, reasons) and `friendlyCaptcha()` (global and EU) | C1, C3 | ~1.5 d |
| **C8** | Browser entry `./challenge/browser` and `./client` middleware; tree-shaking, entry-isolation and bundle-safety rows; a Chrome e2e with Turnstile's dummy keys (opt-in lane) and with the proof of work (offline) | C4 | ~2.5 d |
| **C9** | Nest `@RequireCaptcha` and the exception; @bunnery/auth's double-verification warning; the Nest matrix columns | C4 | ~1.5 d |
| **C10** | Control plane and UI: the policy editor's CAPTCHA rules screen, providers' health on the service page, the analytics panel (passes and failures by provider, score histogram, unavailable); the UI's guide table row | C5, C6 | ~3 d |
| **C11** | Site: "Add a CAPTCHA to a form", "CAPTCHA only after failed sign-ins", "Choosing a provider" (privacy, cost, CSP), "Write your own provider" (mCaptcha example); the playground's security demo gets a CAPTCHA-protected sign-in under attack | C6, C8 | ~1.5 d |
| Later | GeeTest v4, CaptchaFox; ALTCHA v2 key-derivation challenges (PBKDF2) for the built-in proof of work | | |

About 22 days in all; C2, C3 and C7 can run beside C4–C6.

## 12. Tests, docs and risks

### 12.1 Tests (no network by default)

- **Every provider through `fakeCaptchaVerifier`**, through the real
  `fetch`: what is posted (form or JSON, field names, `remoteip`,
  `idempotency_key` reused across a retry), each error code mapped, timeouts
  and hangs (`AbortSignal`), 5xx and 4xx, an oversized or non-JSON answer.
- **Negative controls**, each a planted fault the suite must catch: the host
  check removed (a token for another host passes → a test fails); the action
  check removed; the score check removed; a v2 answer under a v3 rule; the
  replay cache off (the same token twice inside 5 s passes); a Turnstile retry
  with a fresh `idempotency_key`; a test-key answer outside `testMode`; a
  breaker that never opens; fail-open on a 4xx.
- **The gate**: each `require` mode, each token source on @bunnery/common,
  Nest and plain `Bun.serve`, the early-stage refusal before the body is read
  (the handler and body parser never run), `remember` bound to network and
  `User-Agent`, dry run, `explain()`.
- **Type tests**: `minScore` refused on a non-score provider, `action` refused
  on hCaptcha, a rule naming an unknown provider (a policy refusal at runtime).
- **Messages**: every new message passes `messages.test.ts` (no plan
  citations).
- **Opt-in live lane**, `BUN_SECURITY_TEST_CAPTCHA_LIVE=1`: the published test
  keys of Turnstile, hCaptcha and reCAPTCHA v2 against the real endpoints, as
  in [E1](evidence/captcha/README.md); skipped visibly when unset, like the Upstash
  lane.
- **Chrome e2e** (opt-in where it needs the network): Turnstile's dummy site
  key renders and yields `XXXX.DUMMY.TOKEN.XXXX`; offline, the proof of work
  through the page and through ALTCHA's v3 widget (if it becomes a
  devDependency, Q16), under the page's strict CSP with no violation.
- Both Buns (1.5.0 and the users' 1.4.2) for the focused tests.

### 12.2 Docs

- `packages/security/README.md`: "Challenges" gains "CAPTCHAs on a request"
  (rules, token sources, providers, outages, test mode), the providers table,
  and the test-hosts note.
- Site: the pages in C11; `challenges.mdx`'s "Use a CAPTCHA instead" updated;
  `reference.json` if a heading moves.
- Skill: `plugins/bunnery/skills/bunnery/references/security.md` regenerated,
  and Pitfalls by hand: "a token is single use: never verify it in both
  better-auth's plugin and @bunnery/security", "test keys answer a fixed
  host", "v3 tokens last 2 minutes: execute at submit".
- @bunnery/nest and @bunnery/auth READMEs and skill files.
- `.env.example` in the examples and playground: `RECAPTCHA_SITE_KEY`,
  `RECAPTCHA_SECRET`, `TURNSTILE_*`, `POW_SECRET`, documented per the
  maintainer's rules, test keys as the examples' values only where they are
  the published ones.

### 12.3 UI

Security UI: a **CAPTCHA rules** tab under Policies (list, editor with the
rule fields, dry-run toggle, the provider names the service reports, no
secret fields), the providers' health on a service page (up, breaker open,
last error code), and an analytics panel (passes, failures by reason,
unavailable, a score histogram per action). Each under the UI standard
(placeholders, validation matching the schema, empty/loading/error states,
responsive, transitions) and the guide's "What each element needs" row.

### 12.4 Risks

| Risk | Answer |
|---|---|
| A single-use token verified twice (better-auth plugin + gate, or a retry) | the warning (§8); retries only with Turnstile's idempotency key |
| reCAPTCHA over quota answers a silent 0.9 | documented; visible in the score histogram |
| Failing open lets bots through during an outage | `"closed"` by default unless a `pow` fallback is registered (Q10); a warning and a count on every open pass |
| A test secret in production | refused outside `testMode` (§5.10) |
| Third-party scripts weaken the page CSP | nonce-based; per-provider origins only; `strict-dynamic` documented as the alternative |
| Privacy: the IP and browser data go to the provider | `sendClientIp: false`; the docs page; ALTCHA as the default |
| ALTCHA's v3 widget drops the v1 format later | our own solver stays; ALTCHA v2 challenges as a later item |
| Users behind corporate proxies share a /24 (clearance binding) | unchanged from today's clearance; `remember` is off by default |
| The provider's API changes fields | read leniently (Google's own advice for assessments), fail on missing required fields only |

## 13. Open questions

**Decided 2026-12-24: every proposal accepted by the user** (asked and
relayed by the coordinator session). Where a question had no proposal, the
first-listed option was taken. What that settles, question by question:

| Q | Decision |
|---|---|
| 1 | `captcha: captchaProviders({ … })` on `createSecurity` |
| 2 | `requireCaptcha({ … })` middleware; `@RequireCaptcha()` on Nest |
| 3 | `action: "captcha"` on counted rules, lists and request rules |
| 4 | header `x-captcha-response`, JSON field `captchaToken`; reading a cloned body on plain `Bun.serve` is opt-in (`body: true`) |
| 5 | one rule per action (no `minScore` map) |
| 6 | the token stays in `req.body` (§5.3's proposal: no per-request `delete`) |
| 7 | wave 1 as §4, wave 2 Enterprise and Friendly Captcha; GeeTest and CaptchaFox later (§11); mCaptcha is a custom-provider example only |
| 8 | 5000 ms |
| 9 | `403` for `captcha_required`/`captcha_failed`, `503` for `captcha_unavailable` |
| 10 | `"closed"` (`{ fallback: "pow" }` only when a rule asks for it) |
| 11 | reuse `challenges()`'s `secret`; cookie `bun-security-captcha`. Not covered by the question, and the builder's call: with no challenge flow, `captchaProviders` takes a `secret` of its own for `remember` |
| 12 | `cdata` checked in wave 1 (C1) |
| 13 | `remoteip` sent by default (`sendClientIp: false` turns it off) |
| 14 | new `captcha.passed`/`captcha.failed`/`captcha.unavailable` |
| 15 | test-key answers refused outside test mode; a known test secret at construction under `NODE_ENV=production` without `testMode` is a `ConfigError` |
| 16 | a challenge route for ALTCHA's widget, `altcha` as a devDependency for its e2e, and an `altcha` name for `powChallenge` |
| 17 | `@bunnery/security/challenge/browser` and `@bunnery/security/client` |
| 18 | warn on double verification only |
| 19 | filed with C0: #1214 (already open), bunnery/bunnery#1230 (test keys and the hostname check), better-auth/better-auth#13602 (a scoreless answer passes `minScore`) |
| 20 | API key and a token callback only |
| 21 | later, in a UI plan (C10 is not built here) |

**Names the plan did not list, approved by the user on 2026-12-24** (asked
and relayed by the coordinator session), as C1–C3 built them: the provider
options `storeTimeoutMs` (how long the shared replay store may take, 100 ms
by default) and `maxReplay` (how many seen tokens are kept locally), the
types `CaptchaFailure` and `CaptchaAnswers`, and the conformance kit
`runCaptchaProviderConformance()` in `@bunnery/security/testing`. A later
PR that needs a public name the plan does not list asks first.

**C4's names, behaviours and problem shape, approved by the user on
2026-12-24** (asked and relayed by the coordinator session):

- names: `captchaProviders` options `cookie` (default
  `bun-security-captcha`) and `header` (default `x-security-captcha`, a
  remembered pass from an API client); the types `CaptchaProviders` and
  `CaptchaProvidersOptions`; a rule field `locked`; `security.checkCaptcha()`
  with `CaptchaCheck`, `CaptchaOutcome`, `CaptchaProblem`,
  `CaptchaProblemProvider`, `CaptchaProblemCode` and `CaptchaTokenReader`;
  `onSignal`'s `detail.captcha` and `ANALYTICS_METRICS.captcha`
  (`{ provider, outcome }`); `withSecurity(…, { captcha: { body: true } })`;
- behaviours: the first rule that covers a request applies (one token, one
  provider), and a rule needs `when` or `profile`, so a policy with a rule
  naming neither is refused;
- the problem's provider entries are `{ provider, field, action?, data }`,
  the site key or the proof of work's challenge inside `data`, as the
  interstitial problem's are (§5.9 had the site key at the top level).

**C4's policy types, approved by the user on 2026-12-24** (asked and
relayed by the coordinator session): `CaptchaPolicy`, `CaptchaRulePolicy`
and `CaptchaTokenPolicy` are exported from `@bunnery/security`'s root, as
`RequestRulesPolicy` is, so an app can type a policy it writes in code.

**C5's names and behaviours, approved by the user on 2026-12-24** (asked
and relayed by the coordinator session):

1. `breaker: { failures, window, cooldown } | false` on `captchaProviders()`
   (type `CaptchaBreakerOptions`), one breaker per provider name, defaults
   5 failures, 30 s window, 30 s cooldown;
2. `security.status().captcha` as `{ providers: readonly
   CaptchaProviderStatus[] }`, each `{ provider, state: "up" | "down" |
   "trial", failures, downUntil, lastUnavailableAt }`;
3. the outcomes `"unverified"` (`onUnavailable: "open"` let the request
   through) and `"escalated"`;
4. the signal `captcha.escalated`;
5. the warning kind `"captcha.unavailable"`, raised when a breaker opens;
6. no `captcha-unverified` tag on the decision (the check runs after the
   decision is returned): the outcome, the signal and its count show it;
7. a fallback provider's token is accepted only while the main provider is
   down, or within its cooldown of its last unavailable answer, per
   process;
8. with alternatives, `action` and `minScore` are checked by each listed
   provider whose answers carry them; the rule is refused only when its
   first provider lacks them.

**C6's names and behaviours, approved by the user on 2026-12-24** (asked
and relayed by the coordinator session):

1. `"captcha"` is a public action of the decision, beside `ban` and
   `challenge`: admitted by the engine (`refuses("captcha")` is false,
   `ACTION_SEVERITY.captcha` 3.5, between `delay` and `challenge`), then
   refused by the CAPTCHA check without a good token;
2. `security.checkCaptcha(facts, request, tokens, decision?)`, the decision
   optional (without it only `require: "always"` rules apply);
3. a CAPTCHA ban is a ban with `action: "captcha"` in the bans store, the
   bans list, `POST /bans` and agent ban reports; the merge order is `ban`,
   `challenge`, `captcha`;
4. agents: a current agent asks for CAPTCHA bans (`GET /agent/bans?…&captcha=1`),
   any other agent gets each as `challenge` (an older agent's engine throws
   on the action and never moves past the batch); a ban report an older
   control plane refuses (`400`) is sent again with `captcha` as
   `challenge`; every reader takes an action it does not know as `challenge`;
5. a request decided `captcha` that no CAPTCHA rule covers is asked by the
   first registered provider; with no providers `captcha` is a `challenge`
   (a `block` without a challenge flow);
6. `require: "onChallenge"` answers a challenge (or a block, with no flow)
   on a covered request with an inline CAPTCHA; a clearance and a verified
   crawler still pass;
7. `require: { afterFailures, window, by, for }` compiles to counted rules
   on `auth.failure` (`counted:captcha:<rule>:<address|username>`), on the
   rule's profile when it names one; `require: "onRisk"` takes `riskAt`;
8. the security UI shows `CAPTCHA` where ban and challenge appear (the bans
   list and form, the events' action filter and table, list entries,
   request rules, the rule test, the impact summary, the activity feed);
   the analytics chart counts it with the challenges. The bans list has no
   action filter today, so none was added. The policy editor edits the
   `captcha` section on the sign-in tab's generated form until C10.

**C7's names and behaviours, approved by the user on 2026-12-24** (asked
and relayed by the coordinator session): `recaptchaEnterprise({ project,
apiKey | token, size? })`, where an unset `size` is a score key and
`secret` is refused with a pointer to `recaptcha()`; `friendlyCaptcha({
apiKey, endpoint?: "global" | "eu" })`; the types
`RecaptchaEnterpriseOptions` and `FriendlyCaptchaOptions` from
`./challenge`; `ChallengeContext.userAgent?` (sent to Enterprise);
`VerifyFetch<Body = URLSearchParams>`; `FakeCaptchaProtocol` widened with
both; and the Enterprise API key sent in the `x-goog-api-key` header, not
`?key=` in the URL.

**C8's names and behaviours, approved by the user on 2026-12-24** (asked
and relayed by the coordinator session): one loader per provider in
`./challenge/browser` (`turnstileLoader`, `hcaptchaLoader`,
`recaptchaLoader`, `powLoader`, the type `CaptchaLoader`), so a page using
one provider bundles only that one (Turnstile 2.8 KB against 7.7 KB for
all); `loadCaptchaScript(loader, { nonce, host? })`, taking a loader rather
than a provider name, for the same reason; `isCaptchaProblem(body)`; the
browser types `CaptchaProblem`, `CaptchaProblemProvider`, `CaptchaSolution
{ header, token, provider? }` (`provider` sent as `x-captcha-provider`) and
each helper's options type; `@bunnery/client` an optional peer of
@bunnery/security, needed only by `./client`; `captchaRetry` retrying once on
a `403 captcha_failed` (which carries a fresh challenge) as well as on
`captcha_required`, never on `503 captcha_unavailable` or a streamed body;
and `attachCaptcha` resetting its widget after each submission, since a
token is good once.

**C9's names and behaviours, approved by the user on 2026-12-24** (asked
and relayed by the coordinator session). Names: the root type
`CaptchaRequirement = string | { provider?, action?, minScore? }`, taken by
`requireCaptcha()` (`./http`) and `@RequireCaptcha()` (@bunnery/nest's
`./security`); `checkCaptcha(facts, request, tokens, decision?, required?)`;
`REQUIRE_CAPTCHA_METADATA = "bun-security:captcha"`; and
`RequestSecurity.captcha`, the gate's `CaptchaCheck` for the request. Behaviours:

1. A code-attached requirement replaces the policy's choice of rule on its
   route (one token, one provider). No argument asks with the first provider
   registered; an object with a rule built once from its fields (an unknown
   provider, or an action or score the provider's answers lack, is a
   `ConfigError`).
2. A rule id asks with that rule whatever its paths and profile; its
   `require` still says when it asks, and a rule turned off does not ask.
3. An id the policy lacks (removed by a reload) asks with the first
   provider, logged once per policy: a reload never opens the route.
4. The shape is checked at once (`TypeError`); the provider at the route's
   first request (a `500`, logged), since `requireCaptcha()` has no engine
   at registration. A route that requires a CAPTCHA on an engine without
   `captcha` fails with a `ConfigError` rather than passing.
5. Rule ids: a named rule's own; `captcha` for the others.
6. Nest had no CAPTCHA check before C9: `SecurityGuard` now runs it once the
   route stage admitted the request (policy rules, the `captcha` action,
   `@RequireCaptcha()`), reading the header, then the body Nest's adapter
   parsed before the guards (measured: a form field and a JSON
   `captchaToken` both reach it). better-auth's mount stage checks the
   header only.
7. `SecurityCaptchaException extends HttpException` (not
   `SecurityRefusalException`), with `check` and `sent: true`; the 403 or
   503 problem is sent before Nest's exception layer, so no filter can
   reshape `code`.
8. @bunnery/auth's double-verification warning fires at run time, once per
   path: when better-auth's `captcha` plugin refused (`VERIFICATION_FAILED`)
   a token @bunnery/security had verified on the same request. The plugin
   does not expose its endpoints, so the outcome is what is read. Log
   field `warning: "double-captcha"`.

The questions as they were asked:

Names are proposals; alternatives in brackets.

1. **The providers option**: `captcha: captchaProviders({ … })` on
   `createSecurity` [`captchas: { … }` as a plain record; `challenge:
   challenges({ providers })` extended instead of a new option].
2. **The code-side attachment**: `requireCaptcha({ … })` middleware
   [`captchaRequired()`; only `securityProfile(name, { captcha })`], and
   `@RequireCaptcha()` on Nest [`@Captcha()`].
3. **The new action**: `action: "captcha"` on counted rules, lists and
   request rules [`"challenge"` with `mode: "inline"`; no new action, only
   `require` in captcha rules].
4. **Token sources and their defaults**: header `x-captcha-response`
   [`x-security-captcha`]; JSON field `captchaToken` [`captcha`, none by
   default]; reading a cloned body on plain `Bun.serve` opt-in (`body: true`)
   or default.
5. **Per-action thresholds**: one rule per action, or a `minScore` map on one
   rule.
6. **Strip the token from `req.body`** before the handler, or leave it.
7. **Provider set**: wave 1 as §4 (reCAPTCHA v2/v3, Turnstile, hCaptcha, ALTCHA),
   wave 2 Enterprise and Friendly Captcha; are GeeTest and CaptchaFox wanted,
   and is mCaptcha a custom-provider example only?
8. **Default verify timeout**: keep 5000 ms, or 3000.
9. **Status codes**: `403` for `captcha_required`/`captcha_failed` (as
   `challenge_required`) [`400` as better-auth's missing token, `401`];
   `503` for `captcha_unavailable` [`403`].
10. **Default `onUnavailable`**: `"closed"`, or `{ fallback: "pow" }` whenever a
    `pow` provider is registered, or `"open"` (Friendly Captcha's and GeeTest's
    advice).
11. **The remembered pass's key**: reuse `challenges()`'s `secret`, or a
    `secret` of its own on `captchaProviders`; cookie name
    (`bun-security-captcha`).
12. **Turnstile `cdata`**: support checking it (`cdata: (req) => string`) in
    wave 1, or later.
13. **`remoteip`**: sent by default (better accuracy, as today), or off by
    default for privacy.
14. **Signals**: new `captcha.passed`/`captcha.failed`/`captcha.unavailable`,
    or reuse `challenge.passed`/`challenge.failed` with a `kind`.
15. **Test keys outside test mode**: refuse the answer (proposed), or only
    warn; and should a known test secret at construction with
    `NODE_ENV=production` be a `ConfigError`?
16. **ALTCHA's widget**: serve a challenge route for it
    (`/__bun-security/captcha/pow`), and make `altcha` a devDependency for an
    e2e that proves its v3 widget solves our challenges; add an `altcha` name
    for `powChallenge` [keep `powChallenge` only].
17. **Browser entries**: `@bunnery/security/challenge/browser` and
    `@bunnery/security/client` [one `./browser` entry; a separate
    `@bunnery/captcha` package; put the middleware in @bunnery/client].
18. **@bunnery/auth**: warn on double verification only (proposed), or also
    offer `authCaptcha()` that wires the rules for better-auth's routes.
19. **Filing**: the two §2.4 bugs on bunnery/bunnery, and a better-auth issue
    or PR for "a scoreless reCAPTCHA answer passes `minScore`" (its handler
    checks the score only when one is present) — file now, or with C0.
20. **reCAPTCHA Enterprise auth**: API key and a token callback only
    (proposed), or also a service-account JSON key signed with `node:crypto`
    (a small JWT flow, no dependency).
21. **The UI's CAPTCHA screens** (C10): in this plan, or a later UI plan.

## 14. Sources

Providers' official documentation, read 2026-12-23:

- reCAPTCHA verify: https://developers.google.com/recaptcha/docs/verify
- reCAPTCHA v3: https://developers.google.com/recaptcha/docs/v3
- reCAPTCHA invisible: https://developers.google.com/recaptcha/docs/invisible
- reCAPTCHA FAQ (test keys, CSP, quotas, recaptcha.net): https://developers.google.com/recaptcha/docs/faq
- reCAPTCHA Enterprise assessments: https://docs.cloud.google.com/recaptcha/docs/create-assessment-website
- reCAPTCHA Enterprise FAQ (test keys via gcloud, free tier): https://docs.cloud.google.com/recaptcha/docs/faq
- hCaptcha: https://docs.hcaptcha.com/ (Enterprise: https://docs.hcaptcha.com/ent_overview)
- Turnstile server-side validation: https://developers.cloudflare.com/turnstile/get-started/server-side-validation/
- Turnstile testing: https://developers.cloudflare.com/turnstile/troubleshooting/testing/
- Turnstile CSP: https://developers.cloudflare.com/turnstile/reference/content-security-policy/
- Turnstile plans: https://developers.cloudflare.com/turnstile/plans/
- Friendly Captcha siteverify: https://developer.friendlycaptcha.com/docs/v2/api/siteverify
- Friendly Captcha verify guide: https://developer.friendlycaptcha.com/docs/v2/getting-started/verify
- Friendly Captcha CSP: https://developer.friendlycaptcha.com/docs/v2/guides/csp
- Friendly Captcha EU endpoint: https://developer.friendlycaptcha.com/docs/v2/guides/eu-endpoint
- Friendly Captcha automated testing: https://developer.friendlycaptcha.com/docs/v2/guides/automated-testing
- ALTCHA widget: https://github.com/altcha-org/altcha (README, `MIGRATION-v2.md`, `src/types/index.ts`); https://unpkg.com/altcha@3.2.0/README.md
- ALTCHA library: https://raw.githubusercontent.com/altcha-org/altcha-lib/main/README.md
- ALTCHA v3 migration: https://altcha.org/docs/v2/migration/widget-v2 (site timed out from here; read through the repo)
- AWS WAF CAPTCHA and Challenge: https://docs.aws.amazon.com/waf/latest/developerguide/waf-captcha-and-challenge.html
- GeeTest v4 server: https://docs.geetest.com/BehaviorVerification/deploy/server
- Arkose Verify API: https://developer.arkoselabs.com/docs/verify-api-v4
- mCaptcha: https://mcaptcha.org/docs/api/browser; repository status via the GitHub API (https://github.com/mCaptcha/mCaptcha)
- better-auth captcha plugin: https://www.better-auth.com/docs/plugins/captcha, and its source in `node_modules/better-auth/dist/plugins/captcha/` (1.7.27)
