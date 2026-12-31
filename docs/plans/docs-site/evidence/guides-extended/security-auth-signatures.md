# Guide inventory: @bunnery/security, @bunnery/auth and @bunnery/signatures

Evidence for [`guides-extended.md`](../../guides-extended.md). A research
agent read each package's README, its `package.json` exports, its folder in
`examples/` and the site's pages for the package, on develop at `171ba7944`
(2026-12-26), and wrote what follows. Nothing in the repository was changed.

**How to read it.** This is the page specification a writer starts from:
for each proposed page, its address, title, description, use case, files,
whether its "You should see" can be checked, the example it builds on, its
size and its search value. Lengths were counted by script. Where the plan
decides otherwise, the plan wins: the pages it drops as overlaps
(§3.2), the menu groups (§3.3), the order (§5) and any title it changes.
Re-count a title or description after editing it.

---

This was read-only. I changed nothing in the repo. Every title and description length below was counted with a script: title = the page's own title (the build adds " | bunnery"), description = characters. Each proposed title was checked against every title in `meta.tsv` (none repeats one) and each proposed address against `site/content/` (none clashes).

Three findings shape everything below:
- **@bunnery/signatures has 3 guide pages** and no "How to" group.
- **Partner verification has no guide at all**, only `/security/reference/partners/`. That covers 23-partners and its 11 runnable files.
- **No README positions itself against express-rate-limit, rate-limiter-flexible, helmet, passport, lucia, next-auth, Express or Hono.** I searched all three READMEs. Migration pages are justified only where a README states the move (see 2.4).

---

# 1. @bunnery/security

## 1.1 What it does

It is a request-defence engine for Bun. It decides each request locally, from a policy compiled once, before your handler sees it. The layers:
- client identity (trusted proxy, IPv6 grouped by /64, service identities, a check for a wrong proxy setting);
- allow and deny lists over a CIDR trie, plus a built-in `internal` list;
- rate limits (on @bunnery/common's `throttle`), counted rules, and bans with an offence score and an escalation ladder;
- request shape on a canonical path, request rules, and a managed set of probe rules;
- deception (honeypots, canary credentials, trap fields);
- connection limits and outcomes;
- challenges and CAPTCHA rules, with bot signals;
- the sensitive endpoints (login, mfa, otp, reset, signup), with presets, device cookies and identifier checks;
- IP intelligence, verified crawlers and API keys;
- WebSocket message limits;
- dry run and `explain()`.

Beyond the engine it has integrations, shared state, a security store, analytics, a control plane, agents, partner verification and attack simulators.

Subpath exports (each also has a `./lib/...` twin):

| Export | For |
|---|---|
| `.` | `createSecurity`, `requestFacts`, `compilePolicy`, `securityPolicySchema`, `SECURITY_POLICY_JSON_SCHEMA`, `PRESETS`, `trapField`, the engine's methods (`evaluate`, `explain`, `ban`, `unban`, `signal`, `check`, `revokeApiKey`, `load`, `status`) |
| `./serve` | `withSecurity` and `hardenServe`, for a plain `Bun.serve` |
| `./http` | @bunnery/common: `installSecurity`, `securityMiddleware`, `securityProfile`, `requireCaptcha`, `requestSecurity`, `uniformAuthResponse`, `securityHeaders`, `csrf`, `securityWebSocket` |
| `./stores` | shared state on @bunnery/cache (`cacheStore`, `hybridThrottleStore`) |
| `./store` | the security store (`memoryStore`, `sqliteStore`, `postgresStore`, read-only `policyFile`, `rekeyStore`) |
| `./sealing` | `sealedFields`, `resealStore`: store secrets sealed at rest (needs @bunnery/cache) |
| `./analytics` | `createAnalyticsRecorder`, `createEventRing`, `createRedactor`, `analyticsHook`, `analyticsSignalHook`, `analyticsPartnerHook`, `analyticsMaintenance` |
| `./challenge` | `challenges`, `powChallenge`/`altcha`, `turnstile`, `hcaptcha`, `recaptcha`, `recaptchaEnterprise`, `friendlyCaptcha`, `captchaProviders` |
| `./challenge/browser` | browser-safe: `answerChallenge`, `solvePow`, `attachCaptcha`, `renderCaptcha`, `executeRecaptcha`, `solveCaptchaProblem`, `isCaptchaProblem`, `loadCaptchaScript` |
| `./client` | @bunnery/client middleware: `captchaRetry`, `captchaToken` |
| `./intel` | `ipIntel` (MaxMind DB reader), `rangeFeed`, `torExitFeed`, `crawlerFeeds` |
| `./testing` | attack simulators and `runAttack`, `fakeCaptchaVerifier`, test keys, the store and CAPTCHA conformance kits, `faultyStore` |
| `./control` | the control plane: `createSecurityApi`, `secureAdmin`, `fileCheckpointSink`, `verifyAudit`, alert presets |
| `./control/contract` | types and constants for the UI (browser-safe) |
| `./bundle` | signed policy bundles (`mergePolicies` and the rest) |
| `./agent` | `connectAgent`, which keeps a service current from the control plane |
| `./partners` | `partnerVerification`, `partnerRegistry`, `issueClientSecret`, `rotateCredentials`, `partnerOf`, `partnerClientSchema` |

On Nest it is @bunnery/nest's `./security` (`SecurityModule`, `@SecurityProfile`, `@RequireCaptcha`, `PartnerGuard`, `@Partner`, `@PartnerRoute`).

## 1.2 Existing guide pages

Each line gives the address, the use case, then flags. "Desc N" means a description outside 140–160 characters.

**Idea pages**
- `/security/allow-and-deny/`: block one address or range, and allow an office. **Desc 139.**
- `/security/api-keys/`: a limit per API key and per plan, and spotting a leaked key.
- `/security/bans/`: a counted rule bans after 3 wrong passwords, and ban or unban from code. Its "Ban and unban from your own code" section repeats `how-to/ban-an-address-from-code`.
- `/security/behind-a-proxy/`: `trustProxy` and the settings per host. It competes for the same search with `/common/behind-a-proxy/` ("Find the visitor's real IP address in Bun") and `/auth/how-to/real-ip-behind-a-proxy/`. Suggested title: "Rate limit real visitors behind a proxy in Bun" (46).
- `/security/captcha-providers/`: compares the providers.
- `/security/challenges/` (389 lines): **should be split.** It covers four use cases: the proof-of-work challenge page, a CAPTCHA through the challenge page, the token on the request itself, and the widget, v3 and refusal in code. Keep the proof of work, retitled "Add a proof-of-work challenge to Bun", and move the rest to the per-provider pages and `show-a-captcha-widget` / `retry-after-a-captcha` below. "Check the token on the request itself" also overlaps `how-to/add-a-captcha-to-a-form`.
- `/security/control-plane/`: many services, one policy.
- `/security/crawlers/`: verify Googlebot.
- `/security/dry-run/`: dry run, plus a little of `explain()`.
- `/security/rate-limits/`: the basics, on Bun.serve, common and Nest. Its title "Rate limit an API in Bun" competes with `/common/rate-limits/` and `/nest/security/`.
- `/security/request-rules/`: block by path or User-Agent, and the managed probe set.
- `/security/shared-state/`: two servers on one store; Redis in prose.
- `/security/sign-in/`: login profile, delays, device cookie.
- `/security/quick-start/`: limit login attempts. **Desc 127.** Its title "Limit login attempts in Bun" competes with `/security/sign-in/`, course step 1, `how-to/stop-password-guessing` and `/auth/how-to/limit-sign-in-attempts/`. That is five pages for one search; each needs a clearly different angle in title and description.
- `/security/mistakes/`: **Desc 122.**
- `/security/index/`: the package page.

**How-to pages**
- `how-to/add-a-captcha-to-a-form`: proof of work on a sign-up form. **Desc 139.**
- `how-to/ban-an-address-from-code`: ban a spam commenter for a day.
- `how-to/block-a-country`: DB-IP country database plus a list entry.
- `how-to/captcha-after-failed-sign-ins`: `afterFailures`. **Desc 136.**
- `how-to/catch-scanners-with-a-honeypot`: honeypot routes.
- `how-to/let-googlebot-through`: the not-found ban that spares verified crawlers. Its title is jargon ("not-found ban"). Suggested: "Ban scanners without banning Googlebot" (38).
- `how-to/limit-by-api-key`: the same limit for a key wherever it calls from. **Desc 135.** It overlaps `/security/api-keys/`.
- `how-to/protect-a-webhook`: a provider's addresses, a cap and a signature check.
- `how-to/stop-password-guessing`: credential stuffing across accounts.
- `how-to/write-a-captcha-provider`: a custom provider, with mCaptcha as the example.

**The course.** All 9 titles start "Bun security course N: …". That puts the brand and the step number where the search words should be, and "who is calling?" is a question nobody types. Put the task first and the step last, all ≤50:

| Address | Proposed title (length) |
|---|---|
| course/protect-one-route | Protect a Bun login page (security course 1) (44) |
| course/who-is-calling | Tell visitors apart behind a proxy (course 2) (45) |
| course/allow-and-deny | Block an IP range in Bun (security course 3) (44) |
| course/rate-limits | Limit login attempts per account (course 4) (43) |
| course/bans | Ban password guessers in Bun (security course 5) (48) |
| course/try-it-safely | Try a security rule in dry run (course 6) (41) |
| course/simulate-an-attack | Simulate a credential stuffing attack (course 7) (48) |
| course/control-plane | Add a security dashboard to Bun (course 8) (42) |
| course/approvals | Require approval for security changes (course 9) (48) |

Course descriptions out of range: allow-and-deny **134**, control-plane **135**, protect-one-route **134**. The two longest course pages are control-plane (464 lines: dashboard, analytics and an agent) and approvals (519 lines: step-up, two-person approval and starting the app). They are long but fit a course. Optionally split approvals' step-up into its own step.

Reference page with a short description: `/security/reference/sign-in/` (134).

## 1.3 Examples no page covers

The folders you named, plus every other gap:

- **01-serve/install-security.ts.** The three stages and the boot self-test are covered. These are not: `securityHeaders`, `csrf`, `scrub`, `securityMiddleware` for another router, `installation.remove()`.
- **02-nest/captcha.ts.** `@RequireCaptcha()` in three forms, and an app exception filter that must leave a sent refusal alone (`captcha.filter.ts`). Not covered. `unguarded.module.ts` (the self-test refusing an app with no guard) is at most a mistakes entry.
- **03-identity/service-certificate.ts and service-certificate-rotation.ts.** A sibling service known by its certificate thumbprint, its rotation, and testing it with no handshake. Not covered. Service identity by token (`behind-a-proxy.ts`) is not covered either.
- **04-lists-and-bans.** Partly covered. Scopes (`paths`), `expiresAt`, `override`/`locked`, per-entry dry run, the `internal` list and the offence ladder have no page.
- **05-limits.** Beyond the basics, none of these have a page: keys `user`/`session`/`tenant`/`route` and composite keys, `algorithm` (sliding, fixed, gcra), `cost`, counted rules on `throttled`/`server.error`.
- **06-presets/presets.ts: no page at all.** It covers per-ip, per-user, the login/mfa/otp/reset/signup counters and the dry-run presets.
- **08-deception/honeypots-and-canaries.ts.** Honeypots are covered. **Canary credentials and trap form fields are not.**
- **09-sign-in/failure-rate.ts** (the global password-spray rule): not covered.
- **09-sign-in/identifiers.ts** (`security.check()`, disposable and reserved domains): not covered.
- **09-sign-in/login-under-attack.ts.** Partly covered (course 7 and stop-password-guessing). Distributed guessing with the owner's device still working has no page.
- **10-challenges:**
  - `captcha-outages.ts` (`onUnavailable`, the breaker, `status().captcha`): not covered.
  - `captcha-scores.ts` (`onSignal`, the score histogram): not covered.
  - `captcha-assess.ts` (`assess()`, Enterprise and Friendly Captcha options): not covered.
  - `captcha-rules.ts`: `onChallenge`, `escalate`, `remember`, the `captcha` list action and several providers are not covered (only `afterFailures` is).
- **11-intel/static-ranges.ts: no page.** Static classes, a Tor exit feed served from localhost, `class` conditions.
- **14-shared-store:**
  - `rotate-secret.ts` (the keying secret as a list, `status().keying`): **not covered**.
  - `sealing.ts` (`sealedFields`, `resealStore`): **not covered**.
  - `redis.ts`: prose only.
- **15-policy: nothing covered.** `policy-file.ts` (GitOps file, last known good), `policy-store.ts` (SQLite versions, compare-and-set head), `postgres-store.ts` (LISTEN/NOTIFY).
- **17-testing.** `simulate-attacks.ts`: path scanning and a spoofed crawler are not covered; course 7 shows credential stuffing only. `captcha.ts` (`fakeCaptchaVerifier`, test keys only in test mode): mentioned on challenges, no testing page.
- **18-fleet.** `fleet.ts` (two agents, the nudge, last known good) is partly in course 8. `agent-certificate.ts` (agent key bound to a certificate) is not covered.
- **19-one-host/one-host.ts: not covered.** Three APIs on one host, a shared store, a service identity between two of them.
- **20-control:**
  - `approvals-and-audit.ts`: partly course 9; `verifyAudit()` and the hash chain are not covered.
  - `bundles-and-groups.ts` (groups, inheritance, `mergePolicies`, `origins`): not covered.
  - `idle-timeout-host.ts` (host-set `maxIdle`, `unlockWith`): not covered; `/auth/idle-timeout/` covers only the better-auth variant.
  - `operator-names.ts`, `partner-clients.ts`, `public-admin.ts` (`secureAdmin` on a public bind), `recovery.ts` (bundle renewal, an agent key that no longer opens): not covered.
- **21-analytics/analytics.ts.** Course 8 wires `analyticsHook`. There is no page on the recorder, ring, redactor or rollups themselves.
- **22-alerts/alerts.ts and acknowledge.ts: not covered.** Webhook channel with signature check, a channel's rate limit and digest, open alerts and acknowledgement.
- **23-partners: nothing covered** (reference only):
  - `client-authentication.ts`: client_secret, private_key_jwt, tls_client_auth.
  - `request-signing.ts`: ed25519 and hmac, components, replays, the floor.
  - `token-binding.ts`: none, certificate, DPoP.
  - `rotation.ts`, `registry.ts`, `record.ts`.
  - `nest-partners.ts` and `nest-partners-async.ts`.
- Not in the list, no page: the API key `newAsn` anomaly (13-api-keys covers it in prose only).

## 1.4 Use cases the README documents that no page covers

Read section by section. A number in brackets is the proposed page in 1.5.

**Serving**
- `hardenServe` defaults (`idleTimeout`, `maxRequestBodySize`, refusing `development` in production): fold into [17] or `go-live`.
- `routeNotFound` on a plain Bun.serve. Without it, not-found counted rules and the `not_found_per_minute` preset never fire. This is a real trap: add it to mistakes and to `let-googlebot-through`.
- `failClosedOnEngineError`, and `requestSecurity(req).counted` to tell "limited" from "checked": fold into [47].

**Identity**
- IPv6 grouped by /64.
- Service identity by token, with `forwardsClientIp` and `appliesToServices` [53].
- Service identity by certificate, including behind a proxy with `forwardedClientCertificate` [54].
- The trust check (`public: true` warnings): fold into `go-live`.

**Lists**
- `paths` scopes, `expiresAt`, `override`, `locked`, per-entry `mode` [10].
- `userHash`/`apiKeyHash` entries.
- The `internal` list, the /0 refusal, the /8 allow cap.
- The `captcha` and `drop` actions.

**Rate limits**
- Keys `user`/`session`/`tenant`/`apiKey`/`route` and composite keys [5].
- Route matching [4].
- Units, and `subSecond`.
- Algorithms sliding-window, fixed-window, gcra [2].
- `cost` [3].
- `evenWhenAllowed`.
- `security.load()` keeping counts.

**Counted rules** on `request`, `throttled`, `route.notFound`, `server.error` and your own signals; actions ban, challenge, captcha, ladder. Partly in bans; the rest goes to [8].

**Connections and state**
- Connection limits `perIp` and `total` [7].
- `maxKeys` and the `state.evictions` warning: mistakes or go-live.

**Bans**
- Merging rules, a CAPTCHA ban limited to a profile, `bans.maxActive` and aggregation to /24.
- Banning a user or an API key [9].
- The offence score, half-life, ladder steps and weights, `maxBan` [8].

**Request shape**
- Canonical paths, methods, an encoded slash, sizes.
- A duplicate Host and the `hosts` list [16].
- Per-route `maxBodySize` and `contentTypes` [15].

**Request rules.** Covered, except restricted regular expressions (`regexRefusal`) and `crawlers: "skip"`: add both to request-rules or mistakes.

**Deception.** Canaries [20], trap fields [21].

**Shared state**
- `state` shared, local or hybrid [42].
- `onStoreError` local, open or closed: in shared-state.
- The ban log and bus.
- `state.scope` service or shared [43].
- `flush` and `close`; `hybridThrottleStore` for any throttle.

**Rotating the keying secret.** `secret: [current, previous]`, `status().keying`, `rekeyOnMatch`, `rekeyStore()`, and when the old secret can go [40].

**WebSocket message limits.** `messages.perConnection`, `limits`, `breach`, `closeCode`, `securityWebSocket` [6]. No example exists.

**Challenges**
- The clearance cookie, an API client's `x-security-clearance` header, `answerChallenge` in a single-page app: [37], and keep in challenges.
- Bot signals, `challengeAt`, `browserPaths` [14]. No example.
- Answer signals, and weighting `challenge.failed`.

**CAPTCHA providers**
- Turnstile [30], hCaptcha including Enterprise scores [32], reCAPTCHA v2/v3 including `host: www.recaptcha.net` [31], reCAPTCHA Enterprise with API key or token [33], Friendly Captcha including the EU endpoint [34].
- What every hosted provider checks: replay cache, sizes, `assess()`.
- Test keys only with `testMode`, `fakeCaptchaVerifier`, `runCaptchaProviderConformance` [38].

**CAPTCHA rules**
- `require` with always, `afterFailures`, `onRisk`, `onChallenge`.
- Several providers, `escalate` [31], `onUnavailable` and fallback, the breaker [36].
- Token locations, including `withSecurity(..., { captcha: { body: true } })`.
- `remember`, signals and analytics.
- `requireCaptcha()`, and `@RequireCaptcha()` [68].
- In the browser: `attachCaptcha`, `renderCaptcha`, `executeRecaptcha`, `solveCaptchaProblem`, CSP and nonce [35]; `captchaRetry`/`captchaToken` with @bunnery/client [37].

**IP intelligence**
- Databases (MaxMind, DB-IP Lite, IPinfo Lite) and `reload()`.
- Feeds in `lines` or `json` format with `minEntries`, `maxBytes`, `retry`, `dir` [12, 13].
- ASN entries [11].
- `country` never allowed, and refusal when intel is missing.

**Verified crawlers**
- `exempt` items, the crawler's own limit, `spoofed` action and weight.
- `crawlerConflicts()`.
- `custom` crawlers, including AI crawlers, "not in the default set" [69].

**API keys.** The `newAsn` anomaly, `revokeApiKey`, `onKeyCompromised`. Partly covered; extend `/security/api-keys/`.

**Partners.** All of it [60–67]:
- client auth by secret, private_key_jwt, certificate;
- request signing with hmac or ed25519 and extra components;
- token binding by DPoP or certificate;
- the IP allowlist and the token endpoint's checks in order;
- `publicOrigin` and `proxies`; the floor; the client's rules;
- `record` and `analyticsPartnerHook`, the address memory, the partner alert presets;
- the registry: compare-and-set, sealed HMAC secrets, `unreadable()`, the `partners.sealed-unreadable` warning;
- rotation.

**Presets.** What each ships as, and `true`/`"enforce"`/`false` [1].

**Sensitive endpoints**
- Profiles mfa [27], otp/SMS pumping (`otp.prefix`) [25], reset [26], signup.
- `uniformAuthResponse` [22].
- Password spraying, then the `step-up` tag [23].
- `risky-success`.
- The global failure rate [24].
- Identifier checks [28], `breachedPassword` [29].
- `inferOutcome`, `unlock()`.

**Testing.** The simulator catalogue: `pathScan`, `spoofedCrawler`, `lowAndSlow`, `accountEnumeration`/`enumerationLeaks`, `ipv6Rotation`, `keyCardinalityFlood`, `forwardedForSpoof`, `disposableSignups`, `apiKeyAbuse`, `crossSitePosts`, with `paced`/`sequence` [39, 22, 18].

**The policy and the store**
- `version`, `policy.newer`, `securityPolicySchema`, `SECURITY_POLICY_JSON_SCHEMA` [46].
- `load()`.
- `policyFile` with `lastKnownGood` [44]; `sqliteStore`/`postgresStore` versions [45]; `status().policySource`.
- The store's compare-and-set, keyset pages and closed reads.
- `runSecurityStoreConformance` and `faultyStore` (low value; can sit in a testing page).

**Sealing.** `sealedFields`, the default fields, binding to place, `SealedFieldError`, `acceptUnsealed`, `resealStore` [41].

**Events and analytics.** Counters, the event ring and its caps, the redactor, `agentEvents`, `analyticsMaintenance` (from a @bunnery/jobs schedule) [48, 72].

**Control plane**
- `secureAdmin` public bind [59].
- Agent keys bound to certificates [51].
- Scopes and inheritance, `locked`, `effective` [55].
- Drafts, publish, rollback.
- Bundle repair and renewal.
- Dangerous changes: `confirm`, `emergency`, two-person approval (course 9).
- `realActor` (auth page [17 in 2.5]).
- Operator names, idle timeout set by the host.
- Step-up and `allowWithoutStepUp`.
- Roles and `authorize`, the CSRF header.
- The audit log with intent/done, checkpoints, `verifyAudit`, `purgeAudit` retention [56].
- Break-glass [57].
- Agents: signed both ways, bundles and the nudge, last known good, ban reports, heartbeats, rotation, unreadable keys, several hosts on Postgres [50].
- Live updates over SSE or WebSocket, analytics reads, false positives.
- Alerts: threshold, rate, baseline, sustained, `banStorm`, `agentSilent`, `agentWarning`, presets including `crawlerLimited`; channels as webhook, Slack-compatible or e-mail; digests, retries and dead letters; a delivery queue on @bunnery/jobs [49, 71].
- Partners in the control plane; `/rules/test`, `/impact`, `/draft/effect` [58].

**Deciding and explaining.** `evaluate`, `explain`, `onDecision` [47].

**Positioning and deployment.** No migration page is justified: the README names no rival library. Cloudflare and Railway are already handled by `behindCloudflare()`/`behindRailway()` on `/common/behind-a-proxy/` and the security proxy page's table, so no separate "behind Cloudflare" page is needed. A **go-live checklist** is warranted (70).

## 1.5 Proposed new pages: @bunnery/security

Column key:
- **Chk**: whether a checked "You should see" can run with Bun alone.
- **Builds on**: the path under `examples/security/`, or "README" when no example exists.
- **Sz**: S ≤ 80 lines of MDX, M 80–180, L > 180.
- **Val**: search value, H, M or L.
- Files live in `examples/docs/security/<page>/`.

| # | Address | Title (len) | Description (len) | Use case | Files | Chk | Builds on | Sz | Val | Group |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | `presets` | Built-in rate limits and rules in Bun (37) | The rules every @bunnery/security policy gets without writing them: per-IP and per-user limits, sign-in counters and the not-found ban. Turn each on or off. (156) | presets on/enforce/off, replacing one | server.ts, try.ts | yes, memory | 06-presets/presets.ts | M | M | One idea at a time |
| 2 | `how-to/sliding-or-fixed-window` | Sliding window or fixed window rate limits (42) | Choose how a Bun rate limit counts: a sliding window, a fixed window or GCRA. See each one refuse a burst at a window's edge, with @bunnery/security. (149) | `algorithm` | try.ts (fake clock via `now`) | yes | 05-limits | M | M | How to |
| 3 | `how-to/limit-expensive-requests` | Rate limit expensive endpoints by cost in Bun (45) | Make a search or an export count as ten requests and a page view as one, so the same limit stops heavy callers sooner. One limit, one cost per route. (149) | `cost` | server.ts, try.ts | yes | 05-limits | S | M | How to |
| 4 | `how-to/limit-one-route` | Set a different rate limit per route in Bun (43) | Give your login, your search and the rest of your Bun API each their own rate limit, matched by method and path, with @bunnery/security's routes field. (151) | `routes` matching | server.ts, try.ts | yes | 05-limits | S | H | How to |
| 5 | `how-to/limit-per-user` | Rate limit each signed-in user in Bun (37) | Count requests per account, per team or per session instead of per address, so people behind one office network do not share a limit. With code to copy. (152) | `key: user/tenant/session`, composite | server.ts, try.ts | yes | 05-limits | S | H | How to |
| 6 | `how-to/limit-websocket-messages` | Rate limit WebSocket messages in Bun (36) | An HTTP limit only sees the upgrade. Limit what an open Bun WebSocket sends per second and per user, and close a socket that keeps flooding after a warning. (156) | `messages`, `securityWebSocket` | server.ts, try.ts (a WebSocket client) | yes | README | M | M | How to |
| 7 | `how-to/limit-requests-in-flight` | Limit concurrent requests per IP in Bun (39) | Refuse a visitor with too many requests still running at once, and shed load for everyone past a total, so one slow client cannot hold your Bun server. (151) | `concurrency.perIp/total` | server.ts, try.ts | yes (slow handler with `Bun.sleep`) | README | S | M | How to |
| 8 | `offence-score` | Escalating bans for repeat offenders in Bun (43) | How @bunnery/security scores each address's offences, challenges it first, then bans it for an hour, six hours, a day and a half, longer each time it returns. (158) | ladder, weights, half-life | server.ts, try.ts | yes (fake clock) | 04-lists-and-bans | M | M | One idea at a time |
| 9 | `how-to/ban-a-user-account` | Ban a user account, not an IP address (37) | Lock one account out of your Bun app wherever it signs in from, for a day or until you lift it, and see who is banned. Bans by user id or API key, from code. (157) | `ban({ user })`, `bans()`, `unban` | server.ts, try.ts | yes | 04-lists-and-bans | S | M | How to |
| 10 | `how-to/block-an-address-on-one-route` | Block an IP address from one route in Bun (41) | Keep one address or range away from your admin pages only, until a date you choose, while it can still read the rest of your site. A scoped list entry. (151) | `paths`, `expiresAt` | server.ts, try.ts | yes | 04-lists-and-bans | S | M | How to |
| 11 | `how-to/block-an-asn` | Block a hosting provider's network in Bun (41) | Refuse or challenge every address of one network (an ASN, such as a cloud host's) with a free ASN database and one line of @bunnery/security policy. (148) | `asn` entries | download.ts, server.ts, try.ts | yes (network, DB-IP ASN Lite, as block-a-country does) | how-to/block-a-country | M | M | How to |
| 12 | `how-to/block-tor-exit-nodes` | Block Tor exit nodes from your login in Bun (43) | Load the Tor exit list as a feed, keep the last good copy on disk, and refuse sign-ins from Tor while the rest of your Bun site stays open to everyone. (151) | `torExitFeed`, `class` rule | feed.ts (local list on 4000), server.ts, try.ts | yes (local stand-in feed; real URL in Go live) | 11-intel/static-ranges.ts | M | H | How to |
| 13 | `how-to/challenge-cloud-traffic` | Challenge requests from cloud servers in Bun (44) | Tag addresses from cloud providers' published ranges as hosting, and ask those visitors to prove they are people before they post, with @bunnery/security. (154) | `rangeFeed` json, `botSignals.classes` | feed.ts, server.ts, try.ts | yes (local JSON feed) | 11-intel | M | M | How to |
| 14 | `how-to/detect-bots-by-their-headers` | Detect bots by their headers in Bun (35) | Score requests with no User-Agent, a library's User-Agent, a headless browser or missing browser headers, and challenge the ones that add up. No install. (153) | `botSignals` | server.ts, try.ts | yes | README | M | H | How to |
| 15 | `how-to/limit-request-body-size` | Limit request body size and upload types in Bun (47) | Refuse a too-large upload before Bun reads it, accept only images on an avatar route, and cap header and query sizes, with @bunnery/security's request shape. (157) | `shape.routes`, sizes | server.ts, try.ts | yes | README | M | H | How to |
| 16 | `how-to/refuse-unknown-host-headers` | Refuse requests for the wrong host name in Bun (46) | Answer only requests addressed to your own domain, and refuse a forged or doubled Host header before routing, with one line of @bunnery/security policy. (152) | `shape.hosts` | server.ts, try.ts | yes | README | S | L | How to |
| 17 | `how-to/add-security-headers` | Add security headers to a Bun server (36) | Send Content-Security-Policy, HSTS, X-Frame-Options and the rest from every Bun answer, remove X-Powered-By, and change any header you need to, in one option. (158) | `securityHeaders`, `hardenServe` | server.ts, try.ts | yes | 01-serve/install-security.ts | S | H | How to |
| 18 | `how-to/stop-csrf-attacks` | Protect a Bun app from CSRF attacks (35) | Refuse a form another website posts with your visitor's cookies, using the browser's Fetch Metadata and Origin, or a signed token. Webhooks stay open. (150) | `csrf`, token, `crossSite` | server.ts, try.ts | yes | 01-serve, `crossSitePosts` simulator | M | H | How to |
| 19 | `how-to/hide-stack-traces` | Hide stack traces in Bun error responses (40) | Keep a 500 answer from showing your code's stack trace to visitors in production, while your logs still get the whole error. One option, on by default. (151) | `scrub` | server.ts, try.ts | yes (`scrub: "always"` or `NODE_ENV=production`) | README | S | M | How to |
| 20 | `how-to/plant-a-canary-api-key` | Catch a leaked API key with a canary in Bun (43) | Plant a fake API key in a backup or a config file. The first time anyone uses it, your Bun server refuses them, bans them and tells you where the leak was. (155) | `deception.canaries` | server.ts, try.ts | yes | 08-deception | S | M | How to |
| 21 | `how-to/add-a-honeypot-field` | Stop form spam with a hidden honeypot field (43) | Add a field people never see to your Bun app's forms. Bots fill it in, so @bunnery/security can refuse the post and ban the sender, with no CAPTCHA to solve. (157) | `trapField`, `isTrapFilled`, `trap.filled` | server.ts, try.ts | yes | 08-deception | S | H | How to |
| 22 | `how-to/hide-which-accounts-exist` | Stop account enumeration on a login page (40) | Answer a wrong password and a missing account the same way, in the same time, so nobody can learn who has an account on your Bun app. With a test to prove it. (158) | `uniformAuthResponse`, `enumerationLeaks` | server.ts, enumeration.test.ts | yes | 09-sign-in/sign-in.ts | M | M | How to |
| 23 | `how-to/ask-for-2fa-when-attacked` | Require 2FA when one account is under attack (44) | When one account fails from many addresses, @bunnery/security tags its sign-ins so your Bun app asks for a second factor, while the owner's device signs in. (156) | spraying, then the `step-up` tag | server.ts, try.ts | yes | 09-sign-in/sign-in.ts | M | M | How to |
| 24 | `how-to/catch-a-password-spray` | Catch a password spray from many addresses (42) | Spot sign-in failures rising across every account and address at once, and challenge new devices until it ends, with @bunnery/security's failure-rate rule. (155) | `login.failure-rate` | server.ts, try.ts | yes (fake clock) | 09-sign-in/failure-rate.ts | M | M | How to |
| 25 | `how-to/stop-sms-pumping` | Stop SMS pumping on a one-time code route (41) | Cap how many codes your Bun app texts to one number, one address and one area code, so fraudsters cannot run up your SMS bill through your sign-in page. (152) | `otp` profile presets | server.ts, try.ts | yes | 06-presets | S | H | How to |
| 26 | `how-to/limit-password-reset-requests` | Limit password reset e-mails in Bun (35) | Cap how many reset e-mails one address and one inbox can ask for in an hour, so your Bun app's reset form cannot be used to flood someone's mailbox. (148) | `reset` profile | server.ts, try.ts | yes | 06-presets | S | M | How to |
| 27 | `how-to/limit-two-factor-code-guesses` | Limit two-factor code guesses in Bun (36) | A six-digit code falls to guessing without a limit. Count wrong codes per account and per address on your Bun app's second-factor route, then refuse more. (154) | `mfa` profile | server.ts, try.ts | yes | 06-presets | S | M | How to |
| 28 | `how-to/block-disposable-email-sign-ups` | Block disposable e-mail sign-ups in Bun (39) | Refuse sign-ups and invites from throwaway e-mail domains and reserved addresses wherever your Bun app makes an account, and ban the address that keeps trying. (159) | `security.check()`, `identifiers` | server.ts, try.ts | yes | 09-sign-in/identifiers.ts | S | H | How to |
| 29 | `how-to/refuse-breached-passwords` | Refuse breached passwords at sign-up in Bun (43) | Check a new password against a list of leaked ones before your Bun app stores it, through one hook, and tell the person to choose another. With a stand-in list. (160) | `breachedPassword` hook | server.ts, try.ts | yes (stand-in list) | README | S | H | How to |
| 30 | `how-to/use-turnstile` | Verify Cloudflare Turnstile tokens in Bun (41) | Check a Turnstile widget's token on your Bun server: the host name, the action and a one-time use. Try it offline against a stand-in before your real keys. (155) | `turnstile()` rule | server.ts, try.ts | yes (`fakeCaptchaVerifier`) | 10-challenges/captcha-providers.ts | M | H | How to |
| 31 | `how-to/use-recaptcha-v3` | Use reCAPTCHA v3 scores on a Bun server (39) | Read reCAPTCHA v3's score for each sign-in, refuse the lowest, show a checkbox to the doubtful middle and let people through, tried with a stand-in verifier. (157) | `minScore`, `escalate`, `onSignal` | server.ts, try.ts | yes (fake with scores) | captcha-scores.ts, captcha-rules.ts | M | H | How to |
| 32 | `how-to/use-hcaptcha` | Add hCaptcha to a form on a Bun server (38) | Verify hCaptcha tokens on your Bun server with @bunnery/security, read Enterprise risk scores, and test the whole flow with hCaptcha's published test keys. (155) | `hcaptcha()` | server.ts, try.ts | yes (fake) | captcha-providers.ts | M | H | How to |
| 33 | `how-to/use-recaptcha-enterprise` | Use reCAPTCHA Enterprise in Bun without an SDK (46) | Verify reCAPTCHA Enterprise tokens through Google's assessments API with an API key or an access token, and read its reasons, with no Google library to install. (160) | `recaptchaEnterprise()` | server.ts, try.ts | yes (`fake.url("recaptcha-enterprise")`) | captcha-assess.ts | M | M | How to |
| 34 | `how-to/use-friendly-captcha` | Add Friendly Captcha to a Bun app (33) | Verify Friendly Captcha v2 tokens on your Bun server, choose its EU endpoint, and decide what happens while its API is down. Tried against a stand-in verifier. (159) | `friendlyCaptcha()` | server.ts, try.ts | yes (fake) | captcha-assess.ts | S | M | How to |
| 35 | `how-to/show-a-captcha-widget` | Show a CAPTCHA widget in your page (34) | Draw the widget a refusal names in your own form, hold the submission until its token arrives, and send it again, with a few kilobytes of browser code. (151) | `attachCaptcha`, `renderCaptcha`, CSP nonce | page.ts, server.ts | **no** (needs a browser) | challenges/widget.ts | M | M | How to |
| 36 | `how-to/when-the-captcha-is-down` | Keep forms working when a CAPTCHA is down (41) | Decide what your Bun app does while a CAPTCHA provider times out: refuse, let people through, or fall back to a proof of work, and see the breaker open. (152) | `onUnavailable`, breaker | server.ts, try.ts | yes | captcha-outages.ts | M | M | How to |
| 37 | `how-to/retry-after-a-captcha` | Solve a CAPTCHA and retry a request in your app (47) | Let a single-page app answer a captcha_required refusal and send the same call again with the token, using @bunnery/client middleware. No page reload. (150) | `captchaRetry`, `captchaToken` | client.ts, server.ts | yes (proof of work solved in Bun) | README | M | M | With other packages |
| 38 | `how-to/test-captchas-offline` | Test CAPTCHA checks with bun test (33) | Test every CAPTCHA path of your Bun app with no network: good, reused, expired and slow tokens, a wrong secret and an outage, from one stand-in verifier. (153) | `fakeCaptchaVerifier`, test keys | captcha.test.ts | yes | 17-testing/captcha.ts | M | M | Test (new) |
| 39 | `how-to/test-against-a-path-scan` | Test your Bun app against a path scan (37) | Send a scanner's probes and a fake Googlebot to your app in a bun test, check where @bunnery/security stops them, and prove the test fails without it. (150) | `pathScan`, `spoofedCrawler` | app.ts, scan.test.ts | yes | 17-testing/simulate-attacks.ts | M | M | Test (new) |
| 40 | `how-to/rotate-the-security-secret` | Rotate the security secret without losing bans (46) | Replace the secret that keys user ids and API keys in @bunnery/security while every ban, list entry and device cookie made under the old one keeps matching. (156) | `secret: [new, old]`, `status().keying` | server.ts, try.ts | yes | 14-shared-store/rotate-secret.ts | M | M | Deploy (new) |
| 41 | `how-to/encrypt-store-secrets` | Encrypt the secrets in your security store (42) | Seal the webhook URLs, agent keys and TOTP seeds @bunnery/security keeps in SQLite or Postgres, so a database backup does not hold them in clear. Rotate keys. (158) | `sealedFields`, `resealStore` | store.ts, try.ts | yes (SQLite) | 14-shared-store/sealing.ts | M | M | Deploy |
| 42 | `how-to/fast-limits-across-servers` | Fast approximate rate limits across servers (43) | Count a limit in each Bun server's memory and sync it with the others every 250 ms, so a request never waits for Redis. When exact counts are worth the wait. (157) | `state: hybrid` | server.ts, try.ts | yes (SQLite cache) | 14-shared-store/sqlite.ts | M | M | How to |
| 43 | `how-to/keep-bans-to-one-service` | Keep bans to one service on a shared store (42) | Several apps share one Redis or Postgres. Decide whether an address banned by one is refused by all, or only by the service that banned it, with one setting. (157) | `state.scope` | try.ts | yes (SQLite) | 14-shared-store/helpers/fleet.ts | S | L | How to |
| 44 | `how-to/keep-the-policy-in-a-file` | Keep your security policy in a JSON file (40) | Review security rules in pull requests: @bunnery/security reads a JSON file, reloads it when it changes, refuses a broken edit and keeps the last good copy. (156) | `policyFile`, `lastKnownGood` | security.json, server.ts, try.ts | yes | 15-policy/policy-file.ts | M | H | How to |
| 45 | `how-to/publish-policy-versions` | Publish security policy versions to a database (46) | Keep every version of your rules in SQLite or Postgres, publish a new one without a restart, and let every Bun process follow it. Two writers never both win. (157) | `sqliteStore` versions, `appendVersion` | publish.ts, server.ts | yes (SQLite; Postgres in prose) | 15-policy/policy-store.ts | M | L | How to |
| 46 | `how-to/check-a-policy-in-your-editor` | Check a security policy file in your editor (43) | Point your editor at @bunnery/security's JSON Schema to complete and check a policy file as you type, and validate one in code before it reaches a server. (154) | `SECURITY_POLICY_JSON_SCHEMA`, `securityPolicySchema` | write-schema.ts, check.ts | yes | README | S | L | How to |
| 47 | `how-to/find-out-why-a-request-was-blocked` | Find out why a request was blocked in Bun (41) | Ask @bunnery/security which rule refused a request and how it saw the visitor, from a handler or a script, without counting the request against any limit. (154) | `explain()`, `requestSecurity`, hits | server.ts, try.ts | yes | 16-dry-run | S | H | When it goes wrong |
| 48 | `how-to/record-security-events` | Record security events and analytics in Bun (43) | Count every refusal by rule, route and country, keep a redacted sample of each blocked request, and roll minutes into hours, with no credential stored. (151) | recorder, ring, redactor | server.ts, try.ts | yes | 21-analytics | M | M | How to |
| 49 | `how-to/send-security-alerts` | Send security alerts to Slack or a webhook (42) | Get a message when a rule keeps tripping, an agent goes silent or bans spike: a signed webhook, a Slack channel or e-mail, with digests so a flood is one alert. (160) | alert rules, channels, acknowledge | control.ts, receiver.ts, try.ts | yes (local receiver; Slack and e-mail shown, not run) | 22-alerts/alerts.ts, acknowledge.ts | L | H | How to |
| 50 | `how-to/push-a-policy-to-many-servers` | Push one security policy to many servers (40) | Run a control plane and an agent beside each Bun service, publish once, and watch every server take the signed policy within seconds, even after a restart. (155) | agents, nudge, last known good | control.ts, service.ts, try.ts | yes (SQLite, two processes) | 18-fleet/fleet.ts | L | M | Deploy |
| 51 | `how-to/connect-agents-with-certificates` | Connect security agents with client certificates (48) | Bind each @bunnery/security agent's key to its client certificate, so a stolen agent secret is useless without the certificate, behind mTLS end to end. (151) | `POST /agents` `certificate`, `tls` | control.ts, agent.ts | yes (certificates made in-script) | 18-fleet/agent-certificate.ts | L | L | Deploy |
| 52 | `how-to/protect-several-apis-on-one-host` | Protect several Bun APIs on one server (38) | Run three Bun APIs on one machine that share bans and counts through one SQLite file, and let one API call another without counting against its limits. (151) | one host, shared store, service identity | service.ts, start.ts, try.ts | yes (SQLite in place of the example's Redis) | 19-one-host | L | M | Deploy |
| 53 | `how-to/trust-your-own-services` | Let your own services past rate limits (38) | Recognise calls from your own back-end services by a token, so their shared address is never limited or banned, and count the end user each one forwards. (153) | `serviceIdentity`, `forwardsClientIp` | server.ts, try.ts | yes | 03-identity/behind-a-proxy.ts | M | M | How to |
| 54 | `how-to/recognise-a-service-by-certificate` | Recognise an internal service by its certificate (48) | Name a sibling service by its client certificate's thumbprint, replace that certificate without a gap, and test it in bun test with no TLS handshake. (149) | certificate identity, rotation | server.ts, service.test.ts | yes (`fetch` `clientCertificate`) | 03-identity/service-certificate*.ts | M | L | How to |
| 55 | `how-to/share-rules-with-groups` | Share security rules across groups of services (46) | Put shared security rules on a group of services, override one per service, lock what must not change, and see where each field of a service's policy came from. (160) | scopes, `locked`, effective | control.ts, try.ts | yes | 20-control/bundles-and-groups.ts | M | L | How to |
| 56 | `how-to/check-the-audit-log` | Keep a tamper-evident log of security changes (45) | Every change to your rules is recorded in a hash chain. Verify it, find who changed what and when, and see a log entry edited behind its back fail the check. (157) | audit chain, `verifyAudit`, retention | control.ts, try.ts | yes (SQLite) | 20-control/approvals-and-audit.ts | M | M | How to |
| 57 | `how-to/set-up-a-break-glass-account` | Set up an emergency admin account (33) | Keep one local admin account for the day your sign-in provider is down: a password and an authenticator code, a 15-minute session, a lockout and an alert. (154) | `breakGlass` | control.ts, try.ts | yes (TOTP computed in-script) | README | M | L | Deploy |
| 58 | `how-to/preview-a-rule-change` | Preview a security rule change before publishing (48) | Send a described request through a draft policy, and replay a day of stored traffic through it, to see what it would refuse before anyone is refused. (149) | `/rules/test`, `/impact`, `/draft/effect` | control.ts, try.ts | yes | README | M | L | How to |
| 59 | `how-to/expose-the-security-admin` | Put the security admin on a public address (42) | Serve @bunnery/security's control plane beyond localhost only behind required client certificates or a trusted proxy, and see it refuse to start without one. (157) | `secureAdmin` `allowPublicBind` | admin.ts | yes | 20-control/public-admin.ts | S | L | Deploy |
| 60 | `partners` | Secure a partner API with OAuth clients in Bun (46) | Check each call a partner's server makes: a token, a signed request, a DPoP-bound key and an address list, each set per client, with @bunnery/security in Bun. (158) | `partnerVerification` overview | gateway.ts, partner.ts | yes | 23-partners/helpers/gateway.ts | L | M | One idea at a time |
| 61 | `how-to/build-a-token-endpoint` | Build an OAuth token endpoint for partners (42) | Authenticate partner clients by client secret, private_key_jwt or certificate at your Bun token endpoint, then mint the token yourself, bound to their key. (155) | `tokenEndpoint`, `issueClientSecret` | server.ts, try.ts | yes | client-authentication.ts | L | H | Partners (new) |
| 62 | `how-to/require-signed-partner-calls` | Require HTTP message signatures from partners (45) | Refuse partner calls that are not signed with their registered key, require more signed headers on payment routes, and refuse a replayed call. RFC 9421. (152) | `requestSigning`, `requests({ components })`, floor | server.ts, try.ts | yes | request-signing.ts | M | M | Partners |
| 63 | `how-to/bind-partner-tokens` | Bind partner access tokens to a key or certificate (50) | Make a copied access token useless: bind each partner's token to its DPoP key or its client certificate, and see a stolen token refused on your Bun API. (152) | `tokenBinding` dpop/certificate | server.ts, try.ts | yes | token-binding.ts | M | M | Partners |
| 64 | `how-to/rotate-partner-credentials` | Rotate a partner's credentials without downtime (47) | Issue a partner a new secret, signing key or certificate, keep the old one working for 1, 7 or 30 days, then only the new one. One call, no gap, no outage. (155) | `rotateCredentials` | rotate.ts | yes | rotation.ts | S | M | Partners |
| 65 | `how-to/store-partner-clients` | Keep partner API clients in a database (38) | Store partner clients in SQLite or Postgres with compare-and-set writes and sealed secrets, and let every Bun server see a change on the next call. (147) | `partnerRegistry` | registry.ts, try.ts | yes (SQLite) | registry.ts | M | L | Partners |
| 66 | `how-to/alert-on-partner-failures` | Log and alert on refused partner calls (38) | Record every refused partner call with its reason, notice a partner calling from a new address, and raise an alert after five refusals in ten minutes. (150) | `record`, `analyticsPartnerHook`, presets | server.ts, try.ts | yes | record.ts | M | L | Partners |
| 67 | `how-to/verify-partner-calls-in-nestjs` | Verify partner API calls in NestJS on Bun (41) | Guard a NestJS controller with PartnerGuard, read the verified partner with @Partner(), and require an idempotency key in the signature on payment routes. (154) | Nest partners, `forRootAsync` | main.ts, app.module.ts, orders.controller.ts, partners.service.ts | yes | nest-partners.ts, nest-partners-async.ts | L | M | With other packages |
| 68 | `how-to/require-a-captcha-in-nestjs` | Require a CAPTCHA on a NestJS route on Bun (42) | Mark a NestJS handler with @RequireCaptcha() and @bunnery/security checks the token before it runs: any provider, one rule, or a provider with a minimum score. (159) | `@RequireCaptcha`, filter pitfall | main.ts, app.module.ts, forms.controller.ts | yes | 02-nest/captcha.ts | M | M | With other packages |
| 69 | `how-to/allow-or-block-ai-crawlers` | Allow or block AI crawlers on a Bun site (40) | AI crawlers are not let in by default. Add one as a verified crawler with its own limit, or refuse anything that claims its name, with @bunnery/security. (153) | `crawlers.custom`, spoofed | server.ts, try.ts | yes (`staticCrawlerResolver`) | 12-crawlers | S | H | How to |
| 70 | `go-live` | Security checklist before you go live in Bun (44) | What to change in @bunnery/security before real traffic: the proxy setting, the secret, a shared store, the last good policy, crawler feeds and dry run. (152) | production checklist (trust check, `maxKeys`, presets dry-run to enforce, `hardenServe`) | none | no (a checklist, no command) | all "Before you go live" sections | M | H | Deploy |
| 71 | `how-to/deliver-alerts-through-a-job-queue` | Deliver security alerts through a job queue (43) | Send @bunnery/security alerts through a @bunnery/jobs queue, so a webhook that is down is retried after a restart instead of lost from memory. (142) | `jobsDeliveryQueue` | control.ts, worker.ts | yes (jobs memory driver) | 22-alerts | M | L | With other packages |
| 72 | `how-to/refresh-ip-lists-on-a-schedule` | Refresh IP lists from a scheduled job in Bun (44) | Refresh Tor exits, cloud ranges and crawler lists on a nightly @bunnery/jobs schedule, roll up the security analytics, and keep the last good copy on failure. (158) | `intel.refresh()`, `analyticsMaintenance` | jobs.ts, feed.ts | yes (local feeds) | 11-intel | M | L | With other packages |

Example names: 23-partners uses a fictional client id, "acme-orders". Pages should keep to `example`/`ada` names under the writing rules. No title or description above names a partner or customer.

## 1.6 Internal links, security

- `rate-limits` → 2, 3, 4, 5, 6, 7, 1 (as "The parts of a rule" and Next); `/common/rate-limits/` → 2.
- `bans` → 8, 9; `allow-and-deny` → 10, 11, `how-to/block-a-country`; `how-to/block-a-country` → 11, 12.
- `request-rules` → 15, 16, 20, 21, `how-to/catch-scanners-with-a-honeypot` → 20, 21.
- `sign-in` and `how-to/stop-password-guessing` → 22, 23, 24, 25, 26, 27, 28, 29; `quick-start` "Next" → `sign-in` and 1.
- `challenges` and `captcha-providers` → 30–36; `how-to/add-a-captcha-to-a-form` → 35, 37; `how-to/write-a-captcha-provider` → 38.
- `crawlers`, `how-to/let-googlebot-through` → 69, 39.
- `dry-run`, `mistakes` → 47 (and add the `routeNotFound` trap to mistakes).
- `shared-state` → 42, 43, 40; `control-plane` → 50, 55, 56, 57, 58, 59, 49, 41; course 8 → 48, 50; course 9 → 56, 57.
- `api-keys` → 20, 5; `behind-a-proxy` → 53, 54; `/common/client-certificates/` and `/nest/client-certificates/` → 54, 63.
- `/nest/security/` → 68, 67; `/signatures/quick-start/` and the reference partners page → 60.
- `index` "Start here" → `go-live`; every "Before you go live" section → 70.

---

# 2. @bunnery/auth

## 2.1 What it does

It runs the app's own `betterAuth()` instance on bunnery. It never changes that instance's configuration; it only reads it and warns. What it adds:
- it hands better-auth the body as received (`req.webRequest()`);
- it passes the client address resolved through `trustProxy` in `x-bun-auth-client-ip`;
- it puts a typed session on the request, and a guard that answers 401/403 as problem+json;
- it warns about risky settings.

Integrations: a SQL adapter, `Bun.password`, authorize callbacks for jobs/security/ui, a typed client, a description for sign-in pages, custom fields, and @bunnery/security and @bunnery/cache helpers.

| Export | For |
|---|---|
| `.` | `mountAuth`, `authHandler`, `sessionMiddleware`, `requireSession`, `getAuthSession`, `DEFAULT_CLIENT_IP_HEADER`, `dpopReplayStore`, types |
| `./serve` | `withAuth`, for a plain Bun.serve |
| `./sql` | `bunSqlAdapter` (Postgres, MySQL, MariaDB, SQLite on @bunnery/sql), `syncSchema` |
| `./password` | `bunPassword` (argon2id or bcrypt; rehashes legacy scrypt on sign-in), `isBunPasswordHash` |
| `./authorize` | `authorizeJobsApi`, `authorizeSecurityApi`, `authorizeUi`, `roleRules` (all three) |
| `./authorize/jobs`, `/security`, `/ui` | each helper alone, scoped to its package's types |
| `./client` | `createAuthClient`, typed from a generated route map (browser-safe) |
| `./ui` | `describeAuth`, `describeAuthHandler`: what the instance serves, as secret-free JSON |
| `./fields` | `authFields`: user fields declared once, with validators, a plugin and a description |
| `./security` | `authOperator`, `authOperatorNames`, `sessionStepUp`, `sessionFactors`, `stepUpHandler`, `authSessions`, `authSignInProfiles`, `authRateLimitStorage` |

On Nest it is @bunnery/nest's `./auth` (`AuthModule`, `AuthGuard`).

## 2.2 Existing guide pages

- `quick-start`: sign up and sign in on SQLite.
- `sessions`: read the signed-in user, sign out, the Origin header.
- `protecting-routes`: `requireSession` on common and on Bun.serve. **Desc 137.**
- `roles`: admin plugin, first admin, role-guarded page, "several roles, and teams" (organisations in one paragraph). **Desc 123.**
- `passwords`: argon2 via `Bun.password` and moving legacy users. **Desc 126.**
- `database`: SQLite, Postgres, MySQL, MariaDB, and creating the tables. Its title doesn't say Bun; that is fine.
- `typed-client`: 503 lines, one use case. Its length comes from showing the generated file; consider trimming the page rather than splitting it. **Desc 137.**
- `nestjs`: `AuthModule`, `forRootAsync`, `AuthGuard`. It duplicates `/nest/auth/` ("Sign-in for a NestJS app on Bun"); the two compete for the same search. Make one the canonical page and differentiate the other's title.
- `idle-timeout`: `authSessions` with the security dashboard.
- `how-to/limit-sign-in-attempts`: `authSignInProfiles` and a 429, with a NestJS section. **Desc 138.**
- `how-to/share-rate-limits`: `authRateLimitStorage`.
- `how-to/real-ip-behind-a-proxy`: the session's `ipAddress` behind a proxy.
- `how-to/admin-only-jobs`: `authorizeJobsApi` by role.
- `how-to/test-signed-in-routes`: `bun test` with sign-in.
- `index` (**desc 122**) and `mistakes` (**desc 127**).
- Reference pages with short descriptions: client 131, database 137, install 130, mounting 129, sign-in-pages 128.

Related pages in other sections: `/ui/how-to/*` (sign-in pages, fields, e-mails, React embed), `/nest/how-to/add-sign-in-pages/`, `/encryption/how-to/encrypt-sign-in/`.

## 2.3 Examples no page covers

- **01-serve/with-auth.ts**: `withAuth` on a real socket, and a forged address ignored. Mentioned on protecting-routes only; no page of its own.
- **03-nest/encrypted-sign-in.ts** (`AuthModule.forRoot({ encrypted: true })`, `before`): not covered (the encryption page is common-only). **03-nest/defended-sign-in.ts** is only a section of limit-sign-in-attempts.
- **04-security/captcha.ts**: CAPTCHA after failed sign-ins on better-auth, and the `double-captcha` warning. Not covered (the security CAPTCHA pages don't use better-auth).
- **04-security/control-plane.ts** (`authOperator`, `sessionStepUp`) and **operator-names.ts** (`authOperatorNames`, `authorizeSecurityApi`): not covered.
- **04-security/step-up.ts** (`stepUpHandler`, two-factor, `sessionFactors`): not covered.
- **04-security/impersonation.ts** (`realActor`, two-person approval): not covered.
- **04-security/dpop-replay-store.ts**: not covered.
- **04-security/encrypted-step-up.ts**: only mentioned on encrypt-sign-in.
- **05-authorize/jobs-by-role.ts**: the organisation half (`roleRules(..., { organization })`) and `authorizeUi` are not covered.
- **07-client/encrypted-client.ts** (`markEncrypted`, `encryptRoutes`): partly on typed-client.
- **09-ui/describe.ts** (`describeAuth`, `describeAuthHandler`, the warnings): no page, used implicitly by @bunnery/ui.
- **10-fields/fields.ts**: covered only from the UI side (`/ui/how-to/add-your-own-sign-up-fields/`); server-only validation has no page.

## 2.4 Use cases the README documents that no page covers, and what it does not cover

**From the README:**
- The two recommended settings (`onAPIError.throw`, the IP header): in quick-start; worth a go-live page.
- Turning better-auth's limiter off when @bunnery/security counts (the `rate-limit` warning): fold into limit-sign-in-attempts.
- `before` handlers and encrypted sign-ins: covered by encryption.
- `getAuthSession` throwing when no middleware ran: a mistakes entry.
- `organization` on `requireSession`, and organisation rules with `scopes` on `authorizeSecurityApi`.
- `authorizeUi`.
- `bunSqlAdapter` options (`prefix`, `usePlural`, `transaction`, `alterColumns`, the MySQL `allowPublicKeyRetrieval` handling): mostly in database.
- `onLegacyHash`: covered.
- The typed client: `credentials`, cross-origin `trustedOrigins`, `undeclaredStatus`, `throwOnError`.
- `describeAuth`'s parts and warnings (`account-enumeration`, `error-page`, `reset-without-sender`).
- `authFields` keys and the rules' order.
- Impersonation chains (the `impersonation-chain` warning).
- `sessionFactors` and `factors` on step-up.
- The step-up page's protections (no cookies forwarded, no `trust_device`, login CSRF).
- `authSessions` hooks.
- `authSignInProfiles` routes and profiles (login, mfa, otp, reset, optional signup).
- `authRateLimitStorage` (fixed windows, synchronised clocks).
- `dpopReplayStore`.
- Telemetry: off by default; low value, a sentence in go-live.
- Testing, including the conformance kit being order-dependent: internal, not for users.

**Not in the README, and better-auth's own features:**
- social sign-in (GitHub, Google);
- magic links, e-mail OTP, username;
- two-factor TOTP set-up;
- passkeys;
- API keys, bearer tokens;
- cross-subdomain cookies;
- e-mail verification, password reset.

`describeAuth` names most of them as sign-in methods, so @bunnery/auth serves them unchanged. Pages for them must be checked against better-auth 1.7.27's own documentation. Two cautions:
- The API key and passkey plugins may be separate packages (`@better-auth/api-key`, `@better-auth/passkey`). If either is not already in the root `node_modules`, the guide needs a new repository dependency, and per `site/README.md` that must be asked first.
- Social sign-in can only be checked up to the redirect URL.

**Where the README does position a move:**
- **better-auth's `captcha` plugin → @bunnery/security CAPTCHA rules.** It states that "a better-auth client that sends it keeps working when the app moves from the plugin to @bunnery/security", and warns `double-captcha`.
- **better-auth's own limiter → @bunnery/security, or → @bunnery/cache storage.**
- **better-auth's scrypt → `Bun.password`.** Already the passwords page.

**Where it does not.** Express or Hono better-auth setups, passport, lucia, next-auth: the README never names them. It does warn that handing better-auth `req.request` fails with "Body already used", which suits a mistakes entry. I'd add no migration page for those libraries unless a writer can verify the steps against a real setup.

## 2.5 Proposed new pages: @bunnery/auth

Files live in `examples/docs/auth/<page>/`. "README" in "Builds on" means no example.

| # | Address | Title (len) | Description (len) | Use case | Files | Chk | Builds on | Sz | Val | Group |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | `how-to/add-github-sign-in` | Add GitHub sign-in to a Bun app with better-auth (48) | Let people sign in with their GitHub account on your Bun server: register an OAuth app, add it to better-auth, and mount it with @bunnery/auth. One file. (153) | social provider | auth.ts, server.ts, try.ts | partly: yes up to the redirect to github.com with a placeholder client id; the callback needs a real app | README (`describeAuth` social) | M | H | How to |
| 2 | `how-to/add-google-sign-in` | Add Google sign-in to a Bun server (34) | Sign people in with Google on a Bun server with better-auth and @bunnery/auth: the OAuth client, the callback address, and the session that comes back. (151) | social provider | auth.ts, server.ts, try.ts | partly, as #1 | README | M | H | How to |
| 3 | `how-to/sign-in-with-a-magic-link` | Send magic sign-in links from a Bun server (42) | Let people sign in from a link in an e-mail, with no password, using better-auth's magic link plugin on Bun. The link prints in your terminal while you try it. (159) | magicLink plugin | auth.ts, server.ts, try.ts | yes (link printed to the console) | none | M | H | How to |
| 4 | `how-to/sign-in-with-an-email-code` | Sign in with a one-time e-mail code in Bun (42) | Send a six-digit code by e-mail and sign people in with it, using better-auth's e-mail OTP plugin on your Bun server, and cap how many codes one inbox gets. (156) | emailOTP plus the `otp` profile | auth.ts, server.ts, try.ts | yes | none | M | M | How to |
| 5 | `how-to/add-two-factor-authentication` | Add two-factor authentication (TOTP) in Bun (43) | Turn on better-auth's two-factor plugin on a Bun server: enable an authenticator app, sign in with a password and a code, and keep backup codes. One script. (156) | twoFactor plugin | auth.ts, server.ts, try.ts | yes (TOTP computed in try.ts) | 04-security/step-up.ts | L | H | How to |
| 6 | `how-to/add-passkeys` | Add passkey sign-in to a Bun app (32) | Let people sign in with a passkey, their phone or laptop's fingerprint or face unlock, using better-auth's passkey plugin mounted on a Bun server. (146) | passkey plugin | auth.ts, server.ts | **no** (needs a browser and an authenticator) | none | M | H | How to |
| 7 | `how-to/use-organizations` | Teams and organizations with better-auth in Bun (47) | Put users in organizations with their own roles, keep a route to members of one team, and grant team owners access to admin APIs, with @bunnery/auth's rules. (157) | organization plugin, `requireSession({ organization })`, `roleRules` | auth.ts, server.ts, try.ts | yes | 05-authorize/jobs-by-role.ts | M | H | How to |
| 8 | `how-to/issue-api-keys` | Issue API keys to your users with better-auth (45) | Let signed-in people create API keys with better-auth's API key plugin on Bun, accept them on your routes, and give each key its own rate limit. (144) | apiKey plugin plus @bunnery/security per-key limit | auth.ts, server.ts, try.ts | yes (if the plugin is installable) | none | M | H | With other packages |
| 9 | `how-to/use-bearer-tokens` | Sign in a mobile app with bearer tokens in Bun (46) | Let an app with no cookies sign in to better-auth on Bun and send its session as a bearer token, then read the same signed-in user on your routes. (146) | bearer plugin | auth.ts, server.ts, try.ts | yes | none | S | M | How to |
| 10 | `how-to/share-sign-in-across-subdomains` | Share a better-auth session across subdomains (45) | Sign in once on app.example.com and stay signed in on api.example.com: better-auth's cross-subdomain cookie on a Bun server, and the origins to trust. (150) | crossSubDomainCookies | auth.ts, server.ts, try.ts | yes (prints the cookie's Domain) | none | S | M | How to |
| 11 | `how-to/call-better-auth-from-another-origin` | Use better-auth from a frontend on another domain (49) | Your page is on one domain and your Bun API on another. Set up CORS, trusted origins and credentialed requests so sign-in cookies travel with each call. (152) | CORS first, `trustedOrigins`, `credentials` | server.ts, page-server.ts, try.ts | yes (ports 3000 and 4000) | 02-common/mount-auth.ts | M | H | How to |
| 12 | `how-to/use-better-auth-with-bun-serve` | Use better-auth with a plain Bun.serve (38) | Mount better-auth on Bun.serve with no framework: withAuth answers its routes, passes the rest to your handler, and records each visitor's real address. (152) | `withAuth` | auth.ts, server.ts, try.ts | yes | 01-serve/with-auth.ts | S | H | How to |
| 13 | `how-to/add-a-captcha-to-sign-in` | Add a CAPTCHA to better-auth sign-in in Bun (43) | Ask for a CAPTCHA on better-auth's sign-in only after two wrong passwords for one account, with @bunnery/security, while other people sign in with none. (152) | `authSignInProfiles` plus CAPTCHA rule | auth.ts, server.ts, try.ts | yes (proof of work or fake verifier) | 04-security/captcha.ts | M | H | With other packages |
| 14 | `how-to/replace-the-captcha-plugin` | Move from better-auth's captcha plugin (38) | Replace better-auth's captcha plugin with @bunnery/security's CAPTCHA rules on Bun: the same header, no client change, and a puzzle only after failed sign-ins. (159) | migration; `double-captcha` | auth.ts, server.ts, try.ts | yes | 04-security/captcha.ts | M | L | Migrate (new) |
| 15 | `how-to/sign-in-to-the-security-dashboard` | Sign in to the security dashboard with better-auth (50) | Put @bunnery/security's control plane and dashboard behind your better-auth sign-in: each signed-in admin is an operator, and other users are refused. (150) | `authorizeSecurityApi`, `authOperator`, `authOperatorNames`, `authorizeUi` | auth.ts, server.ts, try.ts | yes (SQLite store) | 04-security/control-plane.ts, operator-names.ts | L | M | With other packages |
| 16 | `how-to/ask-for-2fa-before-a-change` | Ask for 2FA again before a risky change (39) | Before an admin publishes a security rule, ask for their password and authenticator code again in a popup, without signing out the tab they work in. (148) | `sessionStepUp`, `sessionFactors`, `stepUpHandler` | auth.ts, server.ts, try.ts | yes | 04-security/step-up.ts | L | M | With other packages |
| 17 | `how-to/impersonate-users-safely` | Let admins impersonate users, with an audit trail (49) | Let support staff act as a user with better-auth's admin plugin, record the real admin on every change, and stop them approving their own changes. (146) | `realActor`, `self_approval` | auth.ts, server.ts, try.ts | yes | 04-security/impersonation.ts | M | M | With other packages |
| 18 | `how-to/share-a-dpop-replay-store` | Share one DPoP replay store with better-auth (44) | Keep the DPoP proofs better-auth has accepted in the same replay store as your own signature checks, in memory or on Redis, so each proof works only once. (154) | `dpopReplayStore` | proofs.ts | yes (memory store) | 04-security/dpop-replay-store.ts | S | L | With other packages |
| 19 | `how-to/show-only-the-sign-in-methods-you-serve` | Show only the sign-in options you serve (39) | Read what your better-auth instance serves, as JSON with no secret, and draw only those sign-in buttons and fields in your own page. Nothing hard-coded. (152) | `describeAuth`, `describeAuthHandler` | auth.ts, server.ts, try.ts | yes | 09-ui/describe.ts | S | M | How to |
| 20 | `how-to/validate-custom-user-fields` | Validate better-auth's custom user fields (41) | better-auth stores any value for a field you add. Declare a plan, a company or a team size once with rules, and every wrong value is refused, its field named. (158) | `authFields` server side | auth.ts, server.ts, try.ts | yes | 10-fields/fields.ts | M | M | How to |
| 21 | `how-to/require-email-verification` | Require e-mail verification before sign-in (42) | Send a verification link when someone signs up to your Bun app with better-auth, refuse sign-in until they open it, and keep sign-up from revealing accounts. (157) | `requireEmailVerification`, `account-enumeration` | auth.ts, server.ts, try.ts | yes (link printed) | none | M | H | How to |
| 22 | `how-to/reset-a-forgotten-password` | Let users reset a forgotten password in Bun (43) | Send a password reset link with better-auth on Bun, set the new password from it, and limit how many reset e-mails one address can ask for in an hour. (150) | `sendResetPassword` plus the `reset` profile | auth.ts, server.ts, try.ts | yes | none | M | H | How to |
| 23 | `how-to/sign-in-with-a-username` | Sign in with a username instead of an e-mail (44) | Let people choose a username and sign in with it, using better-auth's username plugin on Bun, and count failed attempts per username rather than per address. (157) | username plugin plus `authSignInProfiles` | auth.ts, server.ts, try.ts | yes | none | S | M | How to |
| 24 | `go-live` | better-auth production checklist for Bun (40) | What to set before your Bun app's better-auth goes live: the secret, the base URL, trusted origins, error handling, the client's address, limits and tables. (156) | checklist (telemetry note, one limiter) | none | no (checklist) | README "recommended configuration" | M | H | Deploy (new) |

Left out on purpose:
- Nest encrypted sign-in: add it as a section to `/encryption/how-to/encrypt-sign-in/`.
- Per-engine database pages: they would duplicate `database`.
- Telemetry: a sentence in go-live.

## 2.6 Internal links, auth

- `quick-start` Next → 12, 3, 5; `sessions` → 9, 10, 11; `protecting-routes` → 12, 7.
- `roles` → 7, 17; `how-to/admin-only-jobs` → 7, 15.
- `how-to/limit-sign-in-attempts` → 13, 23, 22; `passwords` → 22.
- `typed-client` → 11.
- `idle-timeout` → 15, 16; `database` → 20.
- `/ui/how-to/add-sign-in-pages/` → 19, 1, 2.
- `/ui/how-to/send-sign-in-emails/` → 3, 21, 22.
- `/ui/how-to/add-your-own-sign-up-fields/` → 20.
- `/security/how-to/captcha-after-failed-sign-ins/` → 13, 14; `/security/api-keys/` → 8; `/security/course/approvals/` → 16, 17; `/security/control-plane/` → 15.
- `/signatures/dpop/` → 18; `index` → 24.

---

# 3. @bunnery/signatures

## 3.1 What it does

Signed HTTP requests and proof of possession, for a browser and Bun. It has no dependency and nothing runs at import.
- RFC 9421 message signatures, with ed25519 or hmac-sha256;
- RFC 9449 DPoP proofs;
- RFC 7523 client assertions (`private_key_jwt`);
- RFC 9530 Content-Digest;
- RFC 7638 JWK thumbprints;
- replay stores.

| Export | Runs in | For |
|---|---|---|
| `.` | browser, Bun | `signRequest`, `createDpopProof`, `createClientAssertion`, `signatureBase`, `parseSignatureInput`, `serializeSignatureInput`, `contentDigest`, `jwkThumbprint` |
| `./client` | browser, Bun | @bunnery/client middleware: `signRequests`, `dpop`, `withContentDigest` |
| `./server` | Bun | `verifyRequestSignature`, `verifyContentDigest`, `verifyDpopProof`, `verifyClientAssertion`, `memoryReplayStore`, `replayStore(cache)` |

## 3.2 Existing guide pages

- `quick-start`: an Ed25519-signed order, checked by your server.
  - Its title, "Verify a signed request in Bun", misses the term people search for. Suggested: "Verify HTTP message signatures in Bun" (37); keep the description (151).
- `mistakes`: every refusal code.
- `index`: the package page.

All six reference descriptions are short: building-blocks 134, client 106, dpop-and-assertions 117, exports 119, install 101, verifying 135.

The menu has no "One idea at a time" or "How to" group. Related pages elsewhere: `/nest/how-to/verify-a-webhook/` (a provider's HMAC, without this package) and `/security/how-to/protect-a-webhook/`.

## 3.3 Examples no page covers

- **01-signing/hmac.ts**: shared secret, length rule, `CryptoKey` or bytes. Not covered.
- **01-signing/ed25519.ts**: options `tag`, `components`, `label`, `lifetime`, `nonce`, `now`. Partly covered (the quick-start shows the basic call).
- **02-verifying/refusals.ts**: every code, multiple signatures by `tag`, `result.base`. Partly covered by mistakes.
- **02-verifying/router.ts**: a @bunnery/common router behind a proxy, `req.buffer`/`req.headersObj`, the public URL, memory and shared replay stores. Not covered.
- **03-tokens/dpop.ts and client-assertion.ts**: not covered.
- **04-client/middleware.ts**: not covered.
- **05-fields/base-and-fields.ts and browser-bundle.ts**: not covered.

## 3.4 Use cases the README documents that no page covers

Signing with HMAC; every `signRequest` option; "sign last, send what you signed". Verifying:
- the URL the client addressed, behind a proxy;
- `keys(keyId)` for rotation and revocation;
- `tag`, `components`, `maxLifetime`, `skew`;
- the order of checks;
- claiming the nonce for `nonceTtlMs`;
- `verifyContentDigest`.

Replay stores: memory, which throws when full so the server must answer 503, and `replayStore(cache)` with a no-eviction backend; ids keyed by kind and client.

DPoP:
- `createDpopProof` with EdDSA or ES256, including non-extractable keys;
- at the token endpoint, no `accessToken`;
- `verifyDpopProof` with `jkt`.

Client assertions: create and verify, keys during rotation, claiming the `jti`.

Also:
- the client middleware's order, and a retry being signed afresh;
- the signature base for debugging;
- reading and writing `Signature-Input`;
- Content-Digest of the coded bytes, with only sha-256 and sha-512 allowed;
- JWK thumbprints, and why hashing the JSON yourself is wrong;
- limits: no `@query-param`, no responses, two algorithms, one signature checked;
- browser safety and bundle size.

Integrations:
- **@bunnery/security partners:** verifies with this package.
- **@bunnery/auth:** `dpopReplayStore`.
- **@bunnery/client:** `./client`.
- **@bunnery/cache:** `replayStore`.
- **Nest and @bunnery/jobs:** neither README covers them, but both are natural pages (verify on a Nest controller; signed webhooks retried from a queue).

## 3.5 Proposed new pages: @bunnery/signatures

All can run with Bun alone (pure WebCrypto or `node:crypto`). Files live in `examples/docs/signatures/<page>/`.

| # | Address | Title (len) | Description (len) | Use case | Files | Chk | Builds on | Sz | Val | Group |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | `http-message-signatures` | HTTP message signatures explained (33) | What RFC 9421 signs: the components of a request, the signature base, Signature-Input and its parameters, with a script that prints each one as Bun builds it. (158) | idea: components, base, params, labels and tags | base.ts | yes | 05-fields/base-and-fields.ts | M | H | One idea at a time (new) |
| 2 | `dpop` | Bind access tokens to a key with DPoP (37) | What DPoP does for a bearer token: the client proves it holds a key with each call, so a stolen token alone is refused. Make and check proofs in Bun, RFC 9449. (159) | idea: DPoP, `jkt`, `ath` | dpop.ts | yes | 03-tokens/dpop.ts | M | H | One idea at a time |
| 3 | `how-to/sign-with-a-shared-secret` | Sign HTTP requests with an HMAC secret in Bun (45) | Sign each request with a secret both sides hold, by HMAC-SHA256 and RFC 9421, and check it on your Bun server. How long the secret must be, and where it lives. (159) | hmac-sha256 | sign.ts | yes | 01-signing/hmac.ts | S | H | How to |
| 4 | `how-to/verify-signed-webhooks` | Verify RFC 9421 signed webhooks in Bun (38) | Check a signed webhook on a Bun router behind a proxy: the public URL, the raw body's digest and a nonce store, so a forged or repeated delivery is refused. (156) | verify on @bunnery/common | server.ts, send.ts | yes | 02-verifying/router.ts | M | H | How to |
| 5 | `how-to/send-signed-webhooks` | Send signed webhooks from a Bun server (38) | Sign each webhook your Bun app sends with Ed25519, so the receiver can check it came from you, unchanged and new. Publish the public key, keep the private one. (159) | sender side | sender.ts, receiver.ts | yes | 01-signing/ed25519.ts | M | H | How to |
| 6 | `how-to/use-private-key-jwt` | Authenticate with private_key_jwt, not a secret (47) | Let a client prove who it is at your token endpoint by signing a short JWT with its private key, so no secret is shared. Make and check one in Bun, RFC 7523. (157) | client assertions | assertion.ts | yes | 03-tokens/client-assertion.ts | M | H | How to |
| 7 | `how-to/stop-replayed-requests` | Stop replayed requests with a nonce store in Bun (48) | Refuse a signed request sent twice by claiming each nonce once, in memory for one Bun process or in a shared cache for every instance, and fail safe when full. (159) | replay stores | check.ts | yes (memory, and @bunnery/cache memory driver) | 02-verifying/router.ts | S | M | How to |
| 8 | `how-to/rotate-signing-keys` | Rotate request signing keys without downtime (44) | Register a new key beside the old one, let callers move over at their pace, then revoke the old key. Both verify meanwhile, and the result names which one. (155) | `keys(keyId)`, rotation | rotate.ts | yes | 01-signing, client-assertion.ts | S | M | How to |
| 9 | `how-to/debug-a-failing-signature` | Debug an HTTP signature that does not verify (44) | Print the signature base on both sides, find the line that differs, and fix the usual causes: the public URL, a re-ordered query, a changed header. (147) | `result.base`, `signatureBase` | debug.ts | yes | base-and-fields.ts, refusals.ts | S | M | When it goes wrong |
| 10 | `how-to/sign-client-requests` | Sign every request a typed API client sends (43) | Add request signing, DPoP proofs and Content-Digest to @bunnery/client calls with three middleware, signed afresh on every retry. Put the signer last. (150) | `signRequests`, `dpop`, `withContentDigest` | client.ts, server.ts | yes | 04-client/middleware.ts | M | M | With other packages (new) |
| 11 | `how-to/add-a-content-digest` | Add a Content-Digest header to requests in Bun (46) | Compute a request body's SHA-256 or SHA-512 Content-Digest (RFC 9530), check it on your Bun server, and cover it in a signature so the body cannot change. (154) | Content-Digest | digest.ts | yes | 05-fields | S | M | How to |
| 12 | `how-to/compute-a-jwk-thumbprint` | Compute a JWK thumbprint in Bun (31) | Get a key's RFC 7638 thumbprint, the value a DPoP-bound token's cnf.jkt holds, from a public or private JWK. Why hashing the JSON yourself gives another value. (159) | `jwkThumbprint` | thumbprint.ts | yes | 05-fields | S | L | How to |
| 13 | `how-to/sign-requests-in-the-browser` | Sign API requests in the browser with WebCrypto (47) | Bundle the signing half of @bunnery/signatures for a web page, sign calls with a key the page cannot export, and keep server code out of the bundle. (148) | browser entry | page.ts, build.ts | yes (`Bun.build`, then run, as the example does) | 05-fields/browser-bundle.ts | M | M | How to |
| 14 | `how-to/require-more-signed-headers` | Require extra headers in a request signature (44) | Make callers sign an idempotency key or an Authorization header too, and pick one of several signatures on a request by its tag, on your Bun server. (148) | `components`, `tag` | sign.ts | yes | 01-signing, refusals.ts | S | L | How to |
| 15 | `how-to/verify-signed-requests-in-nestjs` | Verify signed requests in NestJS on Bun (39) | Check RFC 9421 signatures on a NestJS controller on Bun: keep the raw body, build the public URL, verify with the caller's key and refuse a replay. (147) | Nest, `rawBody` | main.ts, app.module.ts, orders.controller.ts, signatures.service.ts | yes | 23-partners/nest-partners.ts (rawBody) | M | M | With other packages |
| 16 | `how-to/retry-signed-webhooks-from-a-job-queue` | Retry signed webhooks from a Bun job queue (42) | Send each signed webhook from a @bunnery/jobs queue, so a failed delivery is retried with backoff, and sign every attempt afresh with a new nonce and time. (155) | jobs integration | queue.ts, receiver.ts | yes (jobs memory driver) | none | M | L | With other packages |

#15 sits close to `/nest/how-to/verify-a-webhook/`. Keep the difference explicit in both: that page checks a provider's own HMAC header, this one checks RFC 9421 signatures. Link the two to each other.

## 3.6 Internal links, signatures

- `quick-start` Next → 1, 4, 3; `index` → 1, 2, 6, `/security/partners/` (proposed).
- `mistakes` → 9, 7; each reference page's intro → its guide (verifying → 4 and 7, dpop-and-assertions → 2 and 6, client → 10, building-blocks → 1, 11, 12).
- `/nest/how-to/verify-a-webhook/` ↔ 15; `/security/how-to/protect-a-webhook/` → 4, 5; `/client/how-to/refresh-an-expired-token/` → 10, 2.
- `/security/how-to/require-signed-partner-calls/` and `bind-partner-tokens` → 1, 2, 6.
- `/auth/how-to/share-a-dpop-replay-store/` ↔ 2 and 7.

---

# 4. Cross-package pages

These are already counted in the tables above.

| Combination | Pages |
|---|---|
| security + nest | security 67, 68; links from `/nest/security/` |
| security + cache (shared state) | 42, 43, 40, 52 |
| security + client | 37 |
| security + jobs | 71, 72 |
| auth + security | auth 13, 14, 15, 16, 17, 8 |
| auth + ui | auth 19, 20, plus the existing ui pages |
| auth + jobs | existing admin-only-jobs; auth 7 covers organisations |
| signatures + client | signatures 10 |
| signatures + security partners | security 60–64 |
| signatures + nest | signatures 15 |
| signatures + jobs | signatures 16 |
| signatures + auth | auth 18 |

# 5. Menu changes

- **security:** add the groups "Partners", "Test" (38, 39 and the course's attack step), "Deploy" (70, 40, 41, 50, 51, 52, 57, 59) and "With other packages" (37, 67, 68, 71, 72). Put 47 under "When it goes wrong".
- **auth:** add "Migrate" (14) and "Deploy" (24). Move the security-related pages into its existing "With other packages".
- **signatures:** add "One idea at a time" (1, 2), "How to" and "With other packages". Put 9 next to mistakes.

# 6. Totals and what was not verified

**Totals:** 108 new pages proposed (72 security, 20 of them H value; 24 auth, 11 H; 16 signatures, 6 H). Retitles: 9 course titles, `challenges` (after the split), `let-googlebot-through`, `signatures/quick-start`, and the competing proxy and rate-limit pages. **24 existing descriptions** fall outside 140–160: 13 guides and 11 reference pages.

**Not verified:**
- I did not open every existing page body, only its headings and front matter. A page may mention a topic in prose that I counted as uncovered; the grep showed none for the main ones.
- I did not confirm better-auth 1.7.27's plugin packaging for API keys and passkeys.
- I did not check that the auth "You should see" steps (TOTP codes, social redirects) are deterministic.
- Lengths were counted on the strings above. Re-count after any edit.
