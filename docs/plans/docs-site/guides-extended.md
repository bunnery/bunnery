# Extended guides: a page for every use case

Status: **plan written 2026-12-26** against develop at `171ba7944`, for
batch 5 (before 4.4.0). Nothing is built. A sub-plan of the
[documentation site plan](README.md); the site's own rules
([`site/README.md`](../../../site/README.md), [`site/WRITING.md`](../../../site/WRITING.md))
bind every page in it.

The user's request (2026-12-26), word for word:

> Part of the batch 5 should be extended site guide implementation. I want
> extensive examples and guides of all possible use case of all the
> packages. And I would want them in pages of their own with appropriate seo
> descriptions, title, etc to boost proper seo.

## In plain words

The site has 186 written pages and 136 reference pages for thirteen
packages. Read against every README and every runnable example, it leaves
most use cases without a page of their own. Examples are moving off Express,
running jobs on Redis, Google sign-in, Turnstile, Docker and a typed React
client.

This plan names **522 new pages**, each one use case a reader would search
for. Each has a title written as the search, a description of 140 to 160
characters, its code in `examples/docs/`, and, for 435 of them, a "You should
see" block the run check holds it to. It also fixes what the review of the
live pages found:

- 109 descriptions are too short;
- six groups of pages compete for one search;
- 138 pages never link to another package;
- the home page and `/start/` say "eleven packages" where there are thirteen.

The pages go in 54 parts of about ten, one package per part and one PR
each. Four writers can work side by side, and the coordinator lands the
parts in order. The pages most people search for come first.

**About 350 agent-hours** of writing for the pages, about 56,000 lines of MDX
and 36,000 lines of example code. The site's own page count goes from 322 to
about 844.

**What the user decides** (§8): how much of it goes before 4.4.0, the
site-wide features (new audit rules, richer structured data, a "Related
guides" block, a lighter menu), and whether pages may name and compare other
libraries (BullMQ, Express, cache-manager and others).

## Contents

1. [What binds this plan](#1-what-binds-this-plan)
2. [Inventory](#2-inventory)
3. [The new pages](#3-the-new-pages)
4. [SEO review of the pages that exist](#4-seo-review-of-the-pages-that-exist)
5. [The build plan](#5-the-build-plan)
6. [Site-wide changes, for approval](#6-site-wide-changes-for-approval)
7. [Estimates](#7-estimates)
8. [Questions for the user](#8-questions-for-the-user)
9. [What is unproven](#9-what-is-unproven)
10. [The menus, page by page](#10-the-menus-page-by-page)

The full page specifications are in
[`evidence/guides-extended/`](evidence/guides-extended/). There is one file
per group of packages, with each package's inventory and a full row for each
proposed page: description, use case, files, the example it builds on. §10
here is the index of those pages, in menu order.

## 1. What binds this plan

- **One use case per page**, at its own address, with a title and a
  description written for search (the request). A page that would repeat
  another page's search is merged into it, not written (§3.2).
- **The site's rules, unchanged.** These are the address shape
  (`/<section>/<idea>/`, `/<section>/how-to/<task>/`, permanent once live),
  the page parts and voice of `WRITING.md`, code that lives in
  `examples/docs/<section>/<page>/` and is shown with `from=`, a `You should
  see` after every command that `bun run pages` checks, and no `import` or
  expression in a page.
- **Every use case has a runnable example**, audited before acceptance (the
  user's rule of 2026-12-25). Here the page's own `examples/docs/` files are
  that example: `bun run snippets` type-checks them and `bun run pages` runs
  them. A page whose "You should see" cannot be checked (it needs Redis,
  Postgres, Chrome or a third party's key) still has type-checked files. It
  builds on a runnable example in `examples/<package>/`, which the examples
  gate runs on its server.
- **The four stay in step** (the user's rule, 2026-12-11). A guide page
  changes no package, so it needs no README change. Retitling a live page
  changes the skill's reference file for that package, because the skill
  lists each live page's title and description
  (`scripts/build-skill.ts`). So does a `reference.json` edit. Those parts
  run `bun scripts/build-skill.ts` and commit the files (§5.4).
- **No internal references in anything that ships.** No plan, part name,
  issue number, partner organisation or customer appears in a page, a title,
  a description or an example. The site's audit refuses a plan citation.
- **Bun floors.** The pages tell readers Bun 1.4.2 or later, the users'
  floor. Each part's checks run on the development Bun (1.5.0), like every
  site check.

## 2. Inventory

Five research agents read each package's README section by section, its
`exports`, its `examples/<package>/` folder file by file, and the site's
pages for it. Their reports are the evidence files. Each has, per package:

1. what the package does, with every subpath export;
2. its existing pages and the use case each covers, with flags for weak
   titles, short descriptions and pages that hold several use cases;
3. the runnable examples no page covers;
4. the use cases its README documents that no page covers;
5. the proposed pages, as full rows;
6. internal links to add.

| Section | Package | Guides now | Reference now | Proposed | Evidence |
|---|---|---|---|---|---|
| `/common/` | Express-style HTTP on `Bun.serve` | 25 | 15 | 54 | [common-contract-client.md](evidence/guides-extended/common-contract-client.md#bunnerycommon) |
| `/jobs/` | queues, workers, schedules, the runner, remote and summoned workers | 18 | 17 | 101 | [jobs.md](evidence/guides-extended/jobs.md) |
| `/nest/` | NestJS 11 and 12 on Bun | 20 | 16 | 80 | [nest-ui.md](evidence/guides-extended/nest-ui.md#part-a-bunnerynest) |
| `/security/` | request defence | 35 | 15 | 70 | [security-auth-signatures.md](evidence/guides-extended/security-auth-signatures.md#1-bunnerysecurity) |
| `/auth/` | better-auth on bunnery | 16 | 8 | 24 | [security-auth-signatures.md](evidence/guides-extended/security-auth-signatures.md#2-bunneryauth) |
| `/cache/` | one cache API, twelve drivers | 15 | 13 | 47 | [cache-sql-encryption-i18n.md](evidence/guides-extended/cache-sql-encryption-i18n.md#1-bunnerycache) |
| `/client/` | the typed HTTP client | 10 | 12 | 21 | [common-contract-client.md](evidence/guides-extended/common-contract-client.md#bunneryclient) |
| `/i18n/` | messages in many languages | 3 | 7 | 29 | [cache-sql-encryption-i18n.md](evidence/guides-extended/cache-sql-encryption-i18n.md#4-bunneryi18n) |
| `/sql/` | tables, schema sync, cursors | 8 | 6 | 16 | [cache-sql-encryption-i18n.md](evidence/guides-extended/cache-sql-encryption-i18n.md#2-bunnerysql) |
| `/encryption/` | browser-to-server encryption | 10 | 8 | 19 | [cache-sql-encryption-i18n.md](evidence/guides-extended/cache-sql-encryption-i18n.md#3-bunneryencryption) |
| `/signatures/` | signed requests, DPoP | 3 | 6 | 15 | [security-auth-signatures.md](evidence/guides-extended/security-auth-signatures.md#3-bunnerysignatures) |
| `/ui/` | the dashboards and sign-in pages | 12 | 10 | 37 | [nest-ui.md](evidence/guides-extended/nest-ui.md#part-b-bunneryui) |
| `/contract/` | message contracts | 7 | 3 | 9 | [common-contract-client.md](evidence/guides-extended/common-contract-client.md#bunnerycontract) |
| | | **182** | **136** | **522** | |

"Guides now" counts each section's `.mdx` pages, its overview and mistakes
pages included. The site's own pages (`/`, `/start/`, `/words/`,
`/ai-agents/`) are the other four. Every package has a section in
`src/sections.ts`, so none is missing.

What each inventory found, in short:

- **@bunnery/jobs.** The registry, typed jobs, the threads and processes a
  job runs in, and every driver have no page of their own. Neither do remote
  and summoned workers, dead letters, cancelling and progress, and the
  runner's on-demand, logs and remote control. Deployment (Docker, systemd,
  Kubernetes, Lambda, Fly.io, the autoscalers), testing and moving from the
  eight libraries its bench measures against have none either. 15 pages wait
  for worker-runtimes features still being built: the language executors,
  reverse TCP and SSE sessions, the pool, and the Azure, Render and SSH
  summoners. They are written once each feature merges.
- **@bunnery/common.** It has no page for cookies, sub-routers, views,
  streaming, subdomains, AsyncAPI, response checks or channels. It also lacks
  the everyday tasks: a health check, a file download, a custom 404, a 413
  fix, range requests, S3 uploads, webhook signatures, pino, and Swagger UI.
  Nor does it cover deployment: Docker, a single executable, graceful
  shutdown, reload on save, Railway. And it has no page on moving from
  Express, multer or express-rate-limit.
- **@bunnery/nest.** It has no page for the everyday NestJS-on-Bun tasks:
  CORS, HTTPS, body limits, templates, versioning, CSRF, Docker, `bun --hot`
  and NestJS 12 upgrades. WebSocket authentication and rooms have none, and
  neither do typed clients from controllers, cron, dashboards, Redis cache,
  testing or the move from socket.io, `@nestjs/throttler` and
  `@nestjs/cache-manager`. `/nest/auth/` repeats `/auth/nestjs/`.
- **@bunnery/security.** Presets, the offence score, partners (no guide at
  all, only a reference page) and each CAPTCHA provider have no page.
  Neither do Tor and ASN blocking, bot signals, sign-up abuse (disposable
  e-mail, breached passwords, SMS pumping), headers and CSRF, policy files
  and versions, alerts, and a go-live checklist. `/security/challenges/`
  holds four use cases.
- **@bunnery/auth.** Social sign-in, magic links, e-mail codes, two-factor,
  passkeys, organisations, API keys, bearer tokens, cross-origin and
  subdomain cookies, verification and password reset have no page. The
  README covers each through better-auth's own plugins, mounted on bunnery.
- **@bunnery/cache.** Stale-while-revalidate, typed caches, versions,
  compression, counters and distinct counts have no page. Neither does each
  driver, or the HTTP helpers (Cache-Control, CDN purges by tag, collapsing
  duplicate requests). The move from cache-manager, Keyv, lru-cache,
  BentoCache and cacheable has no page; the bench measures the first and
  third, and `examples/cache/07-keyv` shows Keyv.
- **@bunnery/client, @bunnery/contract.** React hooks, TanStack Query, SSE,
  WebSocket channels, GraphQL, file uploads and OpenAPI generation have
  pages only in the reference. Contract channels and other transports have
  no page.
- **@bunnery/i18n, @bunnery/signatures, @bunnery/encryption, @bunnery/sql.**
  i18n and signatures have only a quick start and a mistakes page. Their
  ideas (ICU messages, negotiation, formatting, machine translation; RFC
  9421, DPoP, `private_key_jwt`, signed webhooks) have no page. Encryption
  has no idea page. sql lacks upserts, bulk inserts, API pagination and
  deadlock retries.
- **@bunnery/ui.** There is no page for the security dashboard, mounting or
  embedding a dashboard in a host page or React app, or the idle timeout over
  your own app. The sign-in pages lack social, magic-link, two-factor and
  CAPTCHA pages.

## 3. The new pages

### 3.1 What every row holds

The full rows are in the evidence files. Each gives:

- **Address** under `/<section>/`: kebab-case, and permanent once live. A task
  goes under `how-to/` and an idea at the top level. No new folder: moving
  from another library is `how-to/move-from-<library>` (the live
  `/nest/how-to/move-from-express/` sets the pattern), and testing is
  `how-to/test-…`. The evidence files spell some of these `migrate-from-` or
  `migrate/from-`; §10 has the addresses as decided.
- **Title**: the search, in at most **50 characters**, since the build adds
  ` | bunnery` and caps the whole at 60. A title that names @bunnery/x gets
  no suffix and may run to 60. It is unique on the site, and was checked
  against all 322 existing titles and the other proposals.
- **Description**: 140–160 characters, saying what the page shows and for
  whom. Each is unique, and every one was counted by script.
- **Files** in `examples/docs/<section>/<page>/`.
- **Ck**: whether the "You should see" block can be checked. It can only when
  the page runs with Bun and the network alone: memory, files, SQLite,
  loopback HTTP, no third-party key. A "no" page names the server it needs
  in its prose.
- **Builds on**: the runnable example in `examples/<package>/` it starts
  from, or "README" where none exists. A page with no example adds its files
  to the examples' backlog. The examples agent owns that backlog (the user's
  rule of 2026-12-25).
- **Size**: S up to 80 lines of MDX, M 80–180, L over 180.
- **Value**: H is a common search with the runtime or framework in it ("bun
  cron job", "nestjs bun docker", "bullmq alternative", "better-auth google
  sign-in"), M is a narrower one, L is a niche.

### 3.2 Overlaps decided

The five research agents proposed 534 rows. This plan writes 522. Each row
below was a second page for one search; the first page named takes it, and
the other links there.

| Search | Kept | Not written |
|---|---|---|
| a CAPTCHA in NestJS | `/nest/how-to/add-a-captcha/` | `/security/how-to/require-a-captcha-in-nestjs/` |
| partner calls in NestJS | `/nest/how-to/verify-partner-calls/` | `/security/how-to/verify-partner-calls-in-nestjs/`, `/signatures/how-to/verify-signed-requests-in-nestjs/` |
| translate a NestJS app | `/nest/how-to/translate-responses/` | `/i18n/how-to/translate-a-nestjs-app/` |
| an idempotent NestJS route | `/nest/how-to/safe-retries-with-idempotency-keys/` | `/cache/how-to/make-a-nestjs-route-idempotent/` |
| encrypted live job events | `/jobs/how-to/encrypt-live-job-events/` | `/encryption/how-to/encrypt-the-jobs-live-socket/` |
| a typed client for a NestJS API, and for its gateway | `/nest/how-to/typed-client-from-controllers/`, `/nest/how-to/typed-websocket-client/` | `/client/how-to/call-a-nestjs-api/`, `/client/how-to/talk-to-a-nestjs-gateway/` |
| security headers on Bun | `/security/how-to/add-security-headers/` (`securityHeaders()`) | `/common/how-to/add-security-headers/` |
| a shared throttle on Redis | `/cache/how-to/share-a-rate-limit/` (`cacheThrottleStore`) | `/common/how-to/share-limits-with-redis/` |
| rate limit WebSocket messages | `/security/how-to/limit-websocket-messages/` | `/common/how-to/limit-websocket-messages/` |
| (a fold) | `/jobs/registry/` | `/jobs/how-to/send-jobs-to-another-queue/` |

Two more pairs share one search and keep both pages, with different
titles:

- `/security/how-to/limit-one-route/` and `/common/how-to/rate-limit-each-route/`
  were proposed with the same title. The common page is retitled to name
  `throttle()`, and each page links the other in its first paragraph.
- Three webhook-signing pages:
  - `/common/how-to/sign-outgoing-webhooks/` covers @bunnery/common's
    HMAC envelope;
  - `/signatures/how-to/sign-with-a-shared-secret/` covers RFC 9421 with
    `hmac-sha256`, for API calls;
  - `/signatures/how-to/send-signed-webhooks/` covers Ed25519.

  Each says in its opening which one to use, and links the other two.

Other cross-section near-pairs are kept: they name different frameworks in
their titles, or one adapts what the other replaces. Their writers link
them:

- Docker for common, Nest and job workers;
- graceful shutdown for the same three;
- `/cache/how-to/use-with-nestjs-cache-manager/` beside
  `/nest/how-to/move-from-cache-manager/`;
- the proxy pages (§4.2).

### 3.3 Menus

§10 lists every page in its section's menu groups, in reading order, with
its title, Ck, size and value. The groups follow the site's pattern:

- Start here;
- the course (security);
- One idea at a time;
- How to;
- With other packages;
- Move from another library;
- Deploy;
- Test;
- When it goes wrong;
- Reference.

A section with more than about 15 task pages splits "How to" by subject. jobs
has add and run, failures, schedules and scripts, watch and manage, store,
run elsewhere, and deploy and scale. Nest has requests, WebSockets,
validation and clients, jobs, cache and limits, security and sign-in. UI has
each dashboard, the docs viewer, your own page, look and language, and
sign-in pages. Security has rate limits, sign-in and sign-up, CAPTCHA, bots
and networks, request hygiene, and policy and operations. Common has routes
and answers, bodies and files, validation, real time, and webhooks and
limits.

The existing pages move into those groups in the same parts. A page's
address never changes when its menu group does.

### 3.4 Totals

| Section | Pages | S | M | L | **H** | M | L | Ck yes | Waits for a feature |
|---|---|---|---|---|---|---|---|---|---|
| jobs | 101 | 50 | 49 | 2 | 14 | 44 | 43 | 69 | 15 |
| nest | 80 | 27 | 51 | 2 | 24 | 32 | 24 | 75 | 0 |
| security | 70 | 23 | 41 | 6 | 20 | 36 | 14 | 68 | 0 |
| common | 54 | 30 | 23 | 1 | 22 | 29 | 3 | 48 | 0 |
| cache | 47 | 19 | 26 | 2 | 13 | 27 | 7 | 38 | 0 |
| ui | 37 | 12 | 23 | 2 | 8 | 16 | 13 | 19 | 0 |
| i18n | 29 | 22 | 7 | 0 | 8 | 19 | 2 | 26 | 0 |
| auth | 24 | 6 | 15 | 3 | 13 | 9 | 2 | 20 | 0 |
| client | 21 | 8 | 11 | 2 | 9 | 9 | 3 | 19 | 0 |
| encryption | 19 | 10 | 9 | 0 | 4 | 13 | 2 | 19 | 0 |
| sql | 16 | 11 | 5 | 0 | 6 | 10 | 0 | 10 | 0 |
| signatures | 15 | 7 | 8 | 0 | 6 | 6 | 3 | 15 | 0 |
| contract | 9 | 7 | 2 | 0 | 1 | 5 | 3 | 9 | 0 |
| **All** | **522** | **232** | **270** | **20** | **148** | **255** | **119** | **435** | **15** |

### 3.5 The fifteen pages most worth having first

Chosen from the 148 H pages for search volume with the runtime in it, and
for being the step a newcomer takes first:

| # | Address | Title | Ck | Size |
|---|---|---|---|---|
| 1 | `/common/how-to/move-from-express/` | Move an Express app to Bun | yes | L |
| 2 | `/jobs/compare/` | BullMQ, pg-boss and Agenda alternative for Bun | no | M |
| 3 | `/jobs/how-to/move-from-bullmq/` | Migrate from BullMQ to @bunnery/jobs | yes | M |
| 4 | `/jobs/how-to/use-redis/` | Use Redis as a job queue in Bun | no | M |
| 5 | `/common/how-to/deploy-with-docker/` | Run a Bun API in a Docker container | no | M |
| 6 | `/common/how-to/compile-to-one-file/` | Compile a Bun API into a single executable | yes | S |
| 7 | `/auth/how-to/add-google-sign-in/` | Add Google sign-in to a Bun server | no | M |
| 8 | `/auth/how-to/add-github-sign-in/` | Add GitHub sign-in to a Bun app with better-auth | no | M |
| 9 | `/auth/how-to/add-two-factor-authentication/` | Add two-factor authentication (TOTP) in Bun | yes | L |
| 10 | `/client/how-to/generate-from-an-openapi-file/` | Generate a TypeScript client from OpenAPI | yes | M |
| 11 | `/client/react/` | Call a Bun API from React with typed hooks | yes | L |
| 12 | `/security/how-to/add-security-headers/` | Add security headers to a Bun server | yes | S |
| 13 | `/security/how-to/use-turnstile/` | Verify Cloudflare Turnstile tokens in Bun | yes | M |
| 14 | `/nest/how-to/schedule-cron-jobs/` | Run cron jobs in NestJS on Bun | yes | M |
| 15 | `/cache/stale-while-revalidate/` | Stale-while-revalidate caching in Bun | yes | M |

Rows 2 and 3, and every "move from" page, name other libraries: §8, Q3.

## 4. SEO review of the pages that exist

Measured on 2026-12-26 from the sources (`content/**/*.mdx` front matter and
every `reference.json`) and from the live site
(`https://bunnery.kingsleyweb.net`, deployed from develop): 186 written pages
and 136 reference pages, 292 addresses in the live sitemap.

### 4.1 What the build already enforces

`site/src/audit.ts` refuses, on every build:

- a page with no `<title>` or description, a `<title>` over 60 characters or
  a description over 160, and a title or description another page already
  uses (one map holds both, so a description equal to another page's title
  is caught too);
- anything but exactly one `h1`, and headings that skip a level inside `<main>`;
- a canonical link or `og:url` that is not the page's own address; a missing
  `og:title`, `og:description`, `og:image`, `og:image:alt` or `twitter:card`;
  a preview picture that is missing or not 1200 by 630;
- structured data that does not parse, or lacks `BreadcrumbList` and, on an
  article, `TechArticle` with headline, description, dateModified, author and
  image;
- a broken link or `#heading`, a page no link reaches from `/`, a moved page
  that leads nowhere, a page once live that is gone without a redirect;
- a sitemap that does not list exactly the pages with their dates, a
  `robots.txt` without the sitemap, more than 2,000 `_redirects` rules;
- a plan citation in any Markdown copy or llms file, and an llms file that
  misses a page;
- over 2 KB of script on a page, a picture without alt text or size, or not
  WebP/SVG.

So length caps, uniqueness, one `h1`, canonical links, Open Graph and the
sitemap are held. What is **not** checked: a lower bound on either length, a
title that names no search term, a description that repeats its title,
pages whose titles compete for the same search, and whether a page links
out of its own package.

### 4.2 Titles

The `<title>` is the page's `title` plus ` | bunnery` (10 characters), unless
the title already contains "bunnery" (`src/layout.tsx`). So a guide's own
title has **50 characters** of room, not the "about 45, then
` | @bunnery/security`" that `site/WRITING.md` rule 16 still says. Fix
WRITING.md rule 16 to state the real suffix and the 50-character budget
(page edit).

Findings:

- **Lengths are healthy.** No guide title is over the cap. The shortest
  rendered titles are 32–39 characters (`/nest/quick-start/` "Run a NestJS
  app on Bun", `/security/rate-limits/` "Rate limit an API in Bun",
  `/jobs/schedules/` "Schedule cron jobs in Bun"). Short is fine when it is
  the search phrase; these are, and stay.
- **Reference titles name the API, not the task** ("Allow and deny list
  options", "Shared state store options", "Partner verification options",
  "What @bunnery/signatures exports"). That suits a reference page, but ten of
  them render under 40 characters with no "Bun" in them. Add the runtime or
  the package where it reads naturally: "Shared state store options for Bun
  servers" is a search phrase, "Shared state store options" is not.
  (Page edits in `reference.json`; 10 rows.)
- **The course titles lead with the course, not the task**: "Bun security
  course 3: block an IP address". Put the task first and the step last,
  each with its own angle so none competes with the idea pages: "Protect a
  Bun login page (security course 1)", "Block an IP range in Bun (security
  course 3)", and the rest as the security evidence file lists them. The
  `navTitle` keeps the step. (Page edits, 9 pages.)
- **Pages competing for one search** (keyword cannibalisation). Each pair
  below answers the same query with two pages, so search engines pick one,
  often the weaker:

  | Search | Pages | Fix |
  |---|---|---|
  | real IP behind a proxy in Bun | `/common/behind-a-proxy/` "Find the visitor's real IP address in Bun"; `/security/behind-a-proxy/` "Get the real visitor IP behind a proxy in Bun"; `/auth/how-to/real-ip-behind-a-proxy/` | common keeps the general search; security's becomes "Rate limit real visitors behind a proxy in Bun" (its angle is counting the right visitor); auth's keeps "better-auth" in its title (it does). Link all three to each other |
  | rate limit by API key | `/security/api-keys/` "Rate limit an API per API key in Bun"; `/security/how-to/limit-by-api-key/` "Limit requests by API key in Bun" | merge, or make the idea page about API keys as identities (plans, tiers, revocation) and the recipe the limit. Read both first |
  | limit login attempts | `/security/quick-start/` "Limit login attempts in Bun"; `/security/sign-in/` "Protect a login page from password guessing"; `/security/bans/` "Ban an IP address after failed logins in Bun"; `/security/how-to/stop-password-guessing/`; `/auth/how-to/limit-sign-in-attempts/`; course steps 1 and 5 | the quick start owns "limit login attempts"; sign-in owns "credential stuffing" and per-account limits; bans owns "ban an IP after failed logins"; stop-password-guessing owns "many accounts from one address". Retitle course steps so none repeats these |
  | rate limit requests in Bun | `/security/rate-limits/` "Rate limit an API in Bun"; `/common/rate-limits/` "Rate limit requests in Bun with throttle"; `/nest/security/` "Rate limit a NestJS app on Bun" | common's is the light one (a throttle middleware); say so in its title: "Add a throttle middleware to a Bun server". Each page names the other in its first paragraph |
  | let Googlebot in | `/security/crawlers/` "Let Googlebot crawl your Bun site"; `/security/how-to/let-googlebot-through/` "Let Googlebot through a not-found ban" | crawlers owns "verify Googlebot"; the recipe keeps its narrower angle (already in its title). Cross-link |
  | static files | `/common/how-to/serve-static-files/`, `/nest/how-to/serve-static-files/` | fine: different frameworks in the titles |

### 4.3 Descriptions

- **109 of 322 descriptions are under 140 characters**, 23 under 120. Search
  engines show about 150–160; a short one leaves the snippet to chance. The
  shortest written pages: `/cache/` 107, `/jobs/` 115, `/contract/` 118,
  `/auth/` 122, `/security/mistakes/` 122, `/ui/how-to/send-sign-in-emails/`
  123, `/auth/roles/` 123, `/auth/passwords/` 126, `/security/quick-start/`
  127. The shortest reference rows: `/nest/reference/express-differences/` 89,
  `/client/reference/graphql/` 99, `/cache/reference/tags/` 100,
  `/signatures/reference/install/` 101, `/client/reference/sse/` 102.
- Rewrite every description under 130 to 140–160, saying what the page shows
  and for whom (page edits: about 60 pages and rows; the rest are within 10
  characters and may wait). The four package overview pages first: they rank
  for the package's own name.
- `Section.about` in `src/sections.ts` is one short line for some packages
  ("Queues, schedules and workers for Bun.", "NestJS on Bun's own server.").
  The overview pages have their own descriptions, so `about` shows only where
  the build uses it (cards, lists); bring the short ones up to one full
  sentence, as security's and common's are.
- None repeats its title word for word. Several begin with the title's verb
  phrase ("Rate limit … Rate limit …"); fine.

### 4.4 Structured data and Open Graph

What each page has (`facts()` in `src/layout.tsx`): `["TechArticle",
"Article"]` with headline, description, dateModified, image and author on a
written page; `CollectionPage` on a section's list; `WebSite` on `/`; a
`BreadcrumbList` everywhere. Open Graph: type, site name, title,
description, url, one picture per package (`/cards/<slug>.png`) with an alt
text naming the package, and `twitter:card`.

Missing, and worth adding (site-wide, `src/layout.tsx`; each needs the
user's yes, see §6):

1. **`datePublished`**, from the page's first git date (the build already
   reads git for `dateModified`). Google's article guidance lists it beside
   `dateModified`.
2. **`about`: the package as a `SoftwareSourceCode`** (name `@bunnery/jobs`,
   `codeRepository`, `programmingLanguage: "TypeScript"`, `runtimePlatform:
   "Bun"`), and **`isPartOf`: the `WebSite`**. This ties every guide to the
   package entity, which helps the package's own name rank, and costs a few
   bytes.
3. **`proficiencyLevel`** (`Beginner` on quick starts and the course,
   `Expert` on reference pages), and **`dependencies`** (`Bun 1.4.2`), both
   `TechArticle` properties.
4. **On a section's list page**, an `ItemList` of its guides
   (`hasPart`), so the list is read as a collection of those articles.
5. **Open Graph per page**: `og:image:alt` from the page's own title rather
   than the package's job, `article:modified_time` and `article:section`. A
   preview picture per page (a card with the page's title) would lift clicks
   from shared links, but means about 500 more PNGs from `bun run cards`
   (Chrome) and their weight in the repository: change S5 (§6).

Not proposed: `HowTo` and `FAQPage`. Google stopped showing `HowTo` rich
results in 2023 and limits `FAQPage` to government and health sites, so they
would add bytes and no benefit.

### 4.5 Pages that cover several use cases

From the inventories in §2 (each names the page): the long idea pages that
hold several searches each. Splitting a live page keeps its address for the
main use case and moves the rest to new pages, so no redirect is needed.

| Page | Lines | Holds | Split into |
|---|---|---|---|
| `/security/challenges/` | 389 | proof-of-work page, CAPTCHA through the challenge page, a token on the request, the widget and v3 scores | keep proof of work here (retitled); `how-to/show-a-captcha-widget`, `how-to/use-recaptcha-v3`, and the existing `captcha-providers` take the rest |
| `/security/bans/` | 186 | counted-rule bans, and banning from code | drop "Ban and unban from your own code"; it repeats `how-to/ban-an-address-from-code`, so link there |
| `/security/how-to/limit-by-api-key/` and `/security/api-keys/` | 135, 175 | the same limit per key | `api-keys` becomes API keys as identities (plans, a leaked key); the recipe keeps the limit |
| `/jobs/workers/` | 128 | a worker, concurrency, SIGTERM, a dead worker | summaries here; `how-to/shut-down-workers-gracefully`, `how-to/recover-from-a-crashed-worker` |
| `/jobs/retries/` | 179 | backoff, unrecoverable errors, hung attempts, dead jobs and redrive | `how-to/dead-letter-queue` takes dead jobs and redrive |
| `/jobs/storage/` | 152 | choosing a driver, the config, schema sync after an upgrade | one `how-to/use-<driver>` page each, and `how-to/update-job-tables` |
| `/jobs/scaling/` | 113 | concurrency, more programs, demand, limits, autoscalers in one link | the autoscaler pages (KEDA, Container Apps, Cloud Run, GKE) |
| `/jobs/how-to/stop-duplicate-jobs/` | 102 | job ids, debounce, throttle | keep job ids; `how-to/debounce-jobs`, `how-to/throttle-jobs` |
| `/jobs/how-to/watch-live-events/` | 323 | watching, resuming, refusals, encryption | `how-to/encrypt-live-job-events` takes "Encrypt the events" |
| `/cache/get-and-set/` | 165 | get, set, wrap, typed keys, namespaces | `typed-caches`, `versions` |
| `/cache/stampedes/` | 139 | single flight, stale while loading, a lock | `stale-while-revalidate` |
| `/sql/connections/` | 158 | URLs, logs, a transaction, lock retry | `how-to/retry-deadlocks` |
| `/encryption/how-to/encrypt-a-whole-request/` | 209 | requests and replies, replay, the client, Nest | `how-to/stop-replayed-requests`; the client part a summary linking the client page |
| `/nest/security/` | 187 | limits, bans, request checks, CAPTCHA, a throttler note | `how-to/add-a-captcha`, `how-to/move-from-nestjs-throttler` |
| `/nest/cache/` | 232 | `@Cacheable`, stores, whole answers | `how-to/cache-get-responses` |
| `/nest/jobs/` | 211 | a producer, a processor, cron | `how-to/schedule-cron-jobs` |
| `/nest/adapter/` | 187 | the request path, options, differences from Express | `differences-from-express` |
| `/nest/auth/` and `/auth/nestjs/` | 90, 256 | the same files, the same search | `/auth/nestjs/` stays the setup; `/nest/auth/` becomes guarding routes ("Guard NestJS routes with better-auth on Bun") |
| `/ui/themes-and-layout/` | 127 | colours, layout, the frame, mounted colours | `how-to/hide-dashboard-sections` |
| `/ui/docs-viewer/` | 118 | `docsUi()`, and `docsRouter`'s self-hosted viewer | `how-to/serve-api-docs-without-a-cdn` |
| `/common/validation-libraries/` | 404 | valibot, arktype, yup, class-validator | `how-to/validate-with-valibot`, `-arktype` and `-class-validator`; the page keeps the comparison, and yup |
| `/common/how-to/return-values/` | 562 | `returns()`, `reply()`, a table of statuses, headers and media types | `how-to/declare-response-statuses` |

### 4.6 Internal linking

- **138 of 186 written pages link to no other package.** Every page ends
  with a "Next" (163 of 186 have `## Next`), but almost always inside its
  own package. Cross-package use cases are where readers come from search
  ("rate limit a NestJS app", "show jobs on a dashboard"), so the pages in
  the new "With other packages" groups link both ways: from the page to each
  package it uses, and from each of those packages' idea page back to it.
- **A "Related guides" block** at the foot of a page, from a `related:` list
  in its front matter (addresses, checked by the audit like any link), would
  make those links a habit rather than a writer's memory. It is a new front
  matter field and a new block: change S3 (§6). Without it, writers add
  a "Related" line under "Next" by hand.
- **The section's overview page** lists its own pages (the build's
  `Contents`), never pages elsewhere that use the package. A generated "Used
  with other packages" list there, from the links that point at the section,
  is part of the same change.
- **The site menu is on every page and lists every page**, each branch open
  (`Branch` in `src/layout.tsx`). On `/jobs/schedules/` it is 24.6 KB of the
  55.8 KB page (10.4 KB gzipped), 299 links. With the pages below it roughly
  doubles: about 600 links and 50 KB on every page. Closing the other
  packages' branches (a closed `<details>`, links kept in the HTML) makes it
  readable; dropping the other packages' pages from the menu (their
  overview link kept) makes it light and keeps each page's links about its
  own topic. Change S4 (§6).

### 4.7 The sitemap, robots and llms files

- **Sitemap**: 292 addresses live, each with its git date, every page and
  nothing else, enforced. Under any limit (50,000 addresses, 50 MB) after
  this plan. No change.
- **llms files** (live, 2026-12-26): `/llms.txt` 74 KB; `/llms-full.txt`
  2.9 MB (about 730k tokens); per package `jobs/llms-full.txt` 650 KB,
  `common` 533 KB, `nest` 455 KB, `security` 313 KB. The build notes a file
  over 1 MB and never fails on it. After this plan the site-wide full file is
  about 6 MB and `jobs/llms-full.txt` over 1 MB. The per-package files stay
  the useful unit for an assistant. Options: leave it (recommended: the
  note is the design), or split each package's full file into guides and
  reference (`/jobs/llms-guides.txt`), a new public file name: change S6 (§6).
- **`/start/`, the home page and the header say "eleven packages"**, and
  `/start/`'s table has no row for @bunnery/i18n or @bunnery/signatures. There
  are thirteen. Fix in part P0 (page edits in `content/index.mdx`,
  `content/start.mdx`, and the sentence in `src/layout.tsx`'s home hero,
  which is site code but a wording fix).

### 4.8 New audit rules

Each keeps a standard this plan writes to. Existing pages that fail one go
on a `KNOWN_*` list in the audit, like the repository's other ratchets: the
list only shrinks, a listed page that passes fails until its line goes, and
a page not on it fails on its first finding.

| Rule | Why | Refuses |
|---|---|---|
| Description at least 120 characters (140 for a page not on the list) | a short snippet is filled by the search engine | a description under the floor |
| Title at least 25 characters before the suffix | a two-word title is not a search | `"Bans"` as a title |
| The description is not the title with words added: it shares at most 70% of its words, in order, with the title | a description should add what the title cannot | "Rate limit an API in Bun. Rate limit an API in Bun with …" |
| `navTitle` unique within its section | two menu entries reading the same | two "Rate limits" |
| No two titles with the same words once "in Bun", "on Bun", "with", "a", "the" and the package name are dropped | the cannibalisation pairs in §4.2 | "Limit requests by API key in Bun" beside "Rate limit an API per API key in Bun" (both "limit api key") |
| A guide (not a reference, overview or mistakes page) has a `## Next` heading with at least one link | every page leads somewhere | a guide that stops |
| A page in a menu group named "With other packages" links to every package its code imports | cross-package pages say where each part comes from | a Nest-and-jobs page with no link to `/jobs/` |
| A guide's code files import `@bunnery/<x>` for the section it is in, or the page is in "With other packages" | a page sits where its package is | a cache page whose code is all @bunnery/common |

The last two read `examples/docs/<section>/<page>/` (the snippets check
already parses them). All are site-wide changes in `src/audit.ts` with tests
in `__tests__/`, and need the user's yes (§6).

## 5. The build plan

### 5.1 Part P0, before any new page

One PR, the site's coordinator or one writer, about a day. It changes live
pages, so it lands first and the new pages are written against it.

- **Fixes:**
  - "eleven packages" becomes thirteen in `content/index.mdx`,
    `content/start.mdx` and the home hero's sentence in `src/layout.tsx`;
  - `/start/` gains rows for @bunnery/i18n and @bunnery/signatures;
  - `WRITING.md` rule 16 states the real ` | bunnery` suffix and the
    50-character budget.
- **Retitles** of competing and weak pages (§4.2). This covers the nine
  course steps, the proxy, rate-limit, login and API-key clusters,
  `/security/how-to/let-googlebot-through/`, `/signatures/quick-start/`
  ("Verify HTTP message signatures in Bun"), `/i18n/quick-start/`,
  `/sql/quick-start/`, `/sql/cursors/` ("Keyset pagination…"),
  `/cache/idempotency/`, `/cache/storage/`, `/client/generate/`,
  `/common/client-certificates/`, `/ui/docs-viewer/`, the three sign-in
  how-tos in `/ui/`, `/nest/quick-start/` and `/nest/client-certificates/`.
  The evidence files give each proposed title. An address never changes, so
  no redirect is needed.
- **Descriptions**: the overview pages first, then every one under 130
  characters, guides and `reference.json` rows (§4.3). The evidence files
  give a proposed text for most.
- **The duplicate**: `/nest/auth/` refocused on guarding routes (§4.5).
- **`Section.about`** for jobs, nest, auth and cache becomes one full
  sentence.
- Then `bun scripts/build-skill.ts`, its reference files committed, since
  the skill lists the live titles and descriptions.

The **splits** of §4.5 are not in P0. Each lands in the part that writes
the page taking the moved text, so the text is never in two places or none.

### 5.2 The parts

54 parts: 52 of 7 to 12 pages that can be written now, and 2 that wait for
worker-runtimes features. Each part is one package, one writer and one PR.
A part is named for its package and its place in that package's order.

**Waves.** A part goes in the wave of its best page:

| Wave | Parts | Pages | What |
|---|---|---|---|
| 1 | 20 | 202 | every part holding an H page. Every package has one, so each section gains its most-searched pages first |
| 2 | 24 | 235 | M pages |
| 3 | 8 | 70 | L pages |
| 4 | 2 | 15 | the jobs pages that wait for the language executors, reverse TCP, SSE sessions, the pool, and the AWS, Fly.io, Google Cloud, Azure, Render and SSH summoners, plus OpenTelemetry. Each is written in the PR after its feature merges, or with it |

Inside a wave, parts land in the order below, which follows search value
and then the packages most readers start from (common, jobs, nest,
security, auth, cache, client, i18n, sql, encryption, signatures, ui,
contract). The pages of a part are listed in the order to write them.

| # | Wave | Part | Pages | H / M / L | Sizes S / M / L | Pages in it |
|---|---|---|---|---|---|---|
| 1 | 1 | COMMON-1 | 11 | 11 / 0 / 0 | 9 / 2 / 0 | `how-to/add-a-health-check`, `how-to/deploy-with-docker`, `how-to/compile-to-one-file`, `how-to/shut-down-gracefully`, `how-to/deploy-to-railway`, `how-to/raise-the-body-size-limit`, `how-to/send-a-file-download`, `how-to/upload-files-to-s3`, `how-to/mount-a-fetch-handler`, `how-to/custom-404-page`, `how-to/log-with-pino` |
| 2 | 1 | COMMON-2 | 11 | 11 / 0 / 0 | 2 / 8 / 1 | `how-to/serve-swagger-ui`, `how-to/validate-query-strings`, `how-to/verify-a-webhook-signature`, `how-to/move-from-express`, `cookies`, `sub-routers`, `views`, `http-headers-for-caching`, `response-checks`, `channels`, `compared` |
| 3 | 1 | JOBS-1 | 10 | 10 / 0 / 0 | 3 / 7 / 0 | `how-to/shut-down-workers-gracefully`, `how-to/run-workers-in-docker`, `how-to/run-workers-on-aws-lambda`, `how-to/delay-a-job`, `how-to/accept-work-over-http`, `how-to/send-emails-in-the-background`, `how-to/move-from-bullmq`, `how-to/move-from-node-cron`, `compare`, `how-to/run-jobs-on-a-serverless-function` |
| 4 | 1 | JOBS-2 | 10 | 4 / 6 / 0 | 4 / 6 / 0 | `how-to/use-redis`, `how-to/use-postgres`, `how-to/test-background-jobs`, `how-to/dead-letter-queue`, `how-to/run-workers-on-kubernetes`, `how-to/run-workers-with-systemd`, `how-to/run-workers-on-fly-io`, `how-to/autoscale-workers-with-keda`, `how-to/add-many-jobs-at-once`, `how-to/report-job-progress` |
| 5 | 1 | NEST-1 | 10 | 10 / 0 / 0 | 3 / 6 / 1 | `how-to/schedule-cron-jobs`, `how-to/cache-get-responses`, `how-to/cache-with-redis`, `how-to/shut-down-gracefully`, `how-to/serve-over-https`, `how-to/client-ip-behind-a-proxy`, `how-to/reload-on-save`, `how-to/run-in-docker`, `how-to/move-from-socket-io`, `how-to/upgrade-to-nestjs-12` |
| 6 | 1 | NEST-2 | 10 | 10 / 0 / 0 | 3 / 7 / 0 | `differences-from-express`, `how-to/limit-request-body-size`, `how-to/enable-cors`, `how-to/render-html-templates`, `how-to/version-an-api`, `how-to/protect-forms-from-csrf`, `how-to/add-a-captcha`, `how-to/require-a-role`, `how-to/test-without-a-server`, `how-to/typed-client-from-controllers` |
| 7 | 1 | NEST-3 | 10 | 4 / 6 / 0 | 0 / 10 / 0 | `how-to/authenticate-websockets`, `how-to/send-to-websocket-rooms`, `how-to/add-a-jobs-dashboard`, `how-to/translate-responses`, `how-to/retry-failed-jobs`, `how-to/react-to-job-events`, `how-to/run-jobs-in-another-thread`, `how-to/add-a-jobs-admin-api`, `how-to/safe-retries-with-idempotency-keys`, `how-to/count-only-failed-requests` |
| 8 | 1 | SECURITY-1 | 10 | 10 / 0 / 0 | 2 / 7 / 1 | `go-live`, `how-to/use-turnstile`, `how-to/use-recaptcha-v3`, `how-to/use-hcaptcha`, `how-to/block-tor-exit-nodes`, `how-to/detect-bots-by-their-headers`, `how-to/add-a-honeypot-field`, `how-to/allow-or-block-ai-crawlers`, `how-to/keep-the-policy-in-a-file`, `how-to/send-security-alerts` |
| 9 | 1 | SECURITY-2 | 10 | 10 / 0 / 0 | 7 / 2 / 1 | `how-to/limit-one-route`, `how-to/limit-per-user`, `how-to/limit-request-body-size`, `how-to/add-security-headers`, `how-to/stop-csrf-attacks`, `how-to/stop-sms-pumping`, `how-to/block-disposable-email-sign-ups`, `how-to/refuse-breached-passwords`, `how-to/build-a-token-endpoint`, `how-to/find-out-why-a-request-was-blocked` |
| 10 | 1 | AUTH-1 | 12 | 12 / 0 / 0 | 1 / 10 / 1 | `go-live`, `how-to/add-github-sign-in`, `how-to/add-google-sign-in`, `how-to/sign-in-with-a-magic-link`, `how-to/add-two-factor-authentication`, `how-to/add-passkeys`, `how-to/use-organizations`, `how-to/call-better-auth-from-another-origin`, `how-to/use-better-auth-with-bun-serve`, `how-to/require-email-verification`, `how-to/reset-a-forgotten-password`, `how-to/issue-api-keys` |
| 11 | 1 | AUTH-2 | 12 | 1 / 9 / 2 | 5 / 5 / 2 | `how-to/add-a-captcha-to-sign-in`, `how-to/sign-in-with-an-email-code`, `how-to/use-bearer-tokens`, `how-to/share-sign-in-across-subdomains`, `how-to/show-only-the-sign-in-methods-you-serve`, `how-to/validate-custom-user-fields`, `how-to/sign-in-with-a-username`, `how-to/sign-in-to-the-security-dashboard`, `how-to/ask-for-2fa-before-a-change`, `how-to/impersonate-users-safely`, `how-to/replace-the-captcha-plugin`, `how-to/share-a-dpop-replay-store` |
| 12 | 1 | CACHE-1 | 10 | 10 / 0 / 0 | 2 / 8 / 0 | `how-to/cache-with-cache-control`, `how-to/purge-a-cdn-by-tag`, `how-to/limit-memory-cache-size`, `how-to/move-from-cache-manager`, `how-to/move-from-keyv`, `how-to/use-with-nestjs-cache-manager`, `how-to/move-from-lru-cache`, `stale-while-revalidate`, `when-the-cache-is-down`, `how-to/use-sqlite` |
| 13 | 1 | CACHE-2 | 10 | 3 / 7 / 0 | 4 / 6 / 0 | `how-to/use-postgres`, `how-to/use-upstash`, `how-to/share-a-rate-limit`, `how-to/serve-stale-pages`, `how-to/cache-pages-per-language`, `how-to/collapse-duplicate-requests`, `how-to/share-idempotency-keys`, `how-to/negative-caching`, `how-to/time-out-a-slow-loader`, `how-to/read-and-write-many-keys` |
| 14 | 1 | CLIENT-1 | 11 | 9 / 2 / 0 | 2 / 8 / 1 | `how-to/upload-a-file`, `how-to/generate-from-an-openapi-file`, `react`, `query-layer`, `server-sent-events`, `websocket-client`, `graphql`, `how-to/refetch-when-data-changes`, `how-to/send-an-idempotency-key`, `how-to/regenerate-while-you-work`, `how-to/optimistic-updates` |
| 15 | 1 | I18N-1 | 10 | 8 / 2 / 0 | 3 / 7 / 0 | `how-to/load-translation-files`, `how-to/translate-a-react-app`, `how-to/translate-with-deepl`, `how-to/translate-with-an-llm`, `messages`, `choosing-a-language`, `formatting`, `machine-translation`, `how-to/load-translations-from-a-database`, `how-to/reload-translations-from-a-service` |
| 16 | 1 | SQL-1 | 8 | 6 / 2 / 0 | 5 / 3 / 0 | `how-to/upsert-a-row`, `how-to/insert-many-rows`, `how-to/paginate-an-api`, `how-to/retry-deadlocks`, `migrations-or-sync`, `how-to/fix-mysql-public-key-retrieval`, `how-to/store-json`, `how-to/change-a-column-type` |
| 17 | 1 | ENCRYPTION-1 | 10 | 4 / 6 / 0 | 7 / 3 / 0 | `how-to/generate-keys`, `how-to/encrypt-file-uploads`, `how-to/stop-replayed-requests`, `post-quantum`, `how-to/load-keys-from-a-secret-manager`, `how-to/serve-the-public-key`, `how-to/encrypt-file-downloads`, `how-to/stream-encrypted-replies`, `how-to/encrypt-behind-a-proxy`, `how-to/roll-out-encryption` |
| 18 | 1 | SIGNATURES-1 | 8 | 6 / 2 / 0 | 3 / 5 / 0 | `how-to/sign-with-a-shared-secret`, `how-to/verify-signed-webhooks`, `how-to/send-signed-webhooks`, `how-to/use-private-key-jwt`, `http-message-signatures`, `dpop`, `how-to/stop-replayed-requests`, `how-to/rotate-signing-keys` |
| 19 | 1 | UI-1 | 10 | 8 / 2 / 0 | 1 / 9 / 0 | `how-to/idle-timeout-in-react`, `how-to/mount-a-dashboard-in-your-page`, `how-to/jobs-console-in-react`, `how-to/add-a-security-dashboard`, `how-to/add-google-and-github-sign-in`, `how-to/sign-in-with-a-magic-link`, `how-to/add-two-factor-sign-in`, `how-to/add-a-captcha-to-sign-in`, `how-to/serve-the-dashboard-on-another-origin`, `how-to/serve-a-dashboard-behind-a-proxy` |
| 20 | 1 | CONTRACT-1 | 9 | 1 / 5 / 3 | 7 / 2 / 0 | `channel-contracts`, `how-to/check-messages-on-any-transport`, `how-to/check-worker-messages`, `how-to/hide-values-in-errors`, `how-to/send-failures-to-telemetry`, `how-to/check-job-data`, `how-to/use-arktype`, `how-to/use-yup`, `how-to/combine-contracts` |
| 21 | 2 | COMMON-3 | 11 | 0 / 11 / 0 | 8 / 3 / 0 | `how-to/reload-on-save`, `how-to/refuse-before-reading-the-body`, `how-to/stream-video-with-range-requests`, `how-to/answer-json-or-csv`, `how-to/upload-several-files`, `how-to/limit-upload-size`, `how-to/resume-a-dropped-stream`, `how-to/parse-xml`, `how-to/check-websocket-origin`, `how-to/broadcast-across-servers`, `how-to/declare-response-statuses` |
| 22 | 2 | COMMON-4 | 11 | 0 / 11 / 0 | 8 / 3 / 0 | `how-to/version-an-api`, `how-to/describe-errors-and-tags`, `how-to/retry-with-backoff`, `how-to/validate-with-valibot`, `how-to/validate-with-arktype`, `how-to/validate-with-class-validator`, `how-to/sign-outgoing-webhooks`, `how-to/block-prototype-pollution`, `how-to/rate-limit-each-route`, `how-to/limit-concurrent-work`, `how-to/make-test-certificates` |
| 23 | 2 | COMMON-5 | 10 | 0 / 7 / 3 | 3 / 7 / 0 | `how-to/rotate-tls-certificates`, `how-to/certificates-behind-a-proxy`, `how-to/move-from-multer`, `how-to/move-from-express-rate-limit`, `streaming`, `subdomains`, `asyncapi`, `how-to/accept-compressed-request-bodies`, `how-to/use-the-query-method`, `how-to/build-urls-from-route-names` |
| 24 | 2 | JOBS-3 | 10 | 0 / 10 / 0 | 5 / 5 / 0 | `how-to/cancel-a-running-job`, `how-to/pause-a-queue`, `how-to/limit-jobs-of-one-kind`, `how-to/debounce-jobs`, `how-to/throttle-jobs`, `how-to/validate-job-data`, `how-to/run-a-pipeline-across-queues`, `how-to/move-from-agenda`, `how-to/move-from-pg-boss`, `how-to/move-from-bree` |
| 25 | 2 | JOBS-4 | 10 | 0 / 10 / 0 | 2 / 7 / 1 | `how-to/move-from-set-interval`, `registry`, `typed-jobs`, `where-jobs-run`, `remote-workers`, `summoning`, `analytics`, `how-to/run-each-job-in-a-container`, `how-to/schedule-in-plain-english`, `how-to/schedule-per-time-zone` |
| 26 | 2 | JOBS-5 | 10 | 0 / 10 / 0 | 8 / 2 / 0 | `how-to/check-a-cron-expression`, `how-to/run-a-script-on-demand`, `how-to/stop-a-stuck-script`, `how-to/split-a-nightly-script-into-jobs`, `how-to/use-mysql`, `how-to/use-mongodb`, `how-to/use-sqlite`, `how-to/build-a-queue-dashboard`, `how-to/log-jobs-with-pino`, `how-to/export-queue-metrics-to-prometheus` |
| 27 | 2 | JOBS-6 | 10 | 0 / 4 / 6 | 9 / 1 / 0 | `how-to/health-check-job-workers`, `how-to/retry-after-a-rate-limit`, `how-to/recover-from-a-crashed-worker`, `how-to/alert-when-a-job-fails`, `how-to/scale-on-azure-container-apps`, `how-to/scale-cloud-run-worker-pools`, `how-to/autoscale-workers-on-gke`, `how-to/move-from-bee-queue`, `how-to/move-from-graphile-worker`, `how-to/move-from-node-resque` |
| 28 | 2 | NEST-4 | 10 | 0 / 10 / 0 | 4 / 6 / 0 | `how-to/jobs-health-check`, `how-to/move-from-nestjs-throttler`, `how-to/move-from-cache-manager`, `how-to/move-uploads-from-multer`, `how-to/raise-the-body-limit-for-one-route`, `how-to/compress-responses`, `how-to/set-a-request-timeout`, `how-to/send-a-file-download`, `how-to/apply-middleware`, `how-to/handle-errors` |
| 29 | 2 | NEST-5 | 10 | 0 / 10 / 0 | 3 / 7 / 0 | `how-to/log-every-request`, `how-to/broadcast-server-sent-events`, `how-to/add-security-headers`, `how-to/test-background-jobs`, `how-to/test-signed-in-routes`, `how-to/test-websocket-gateways`, `how-to/validate-with-valibot-or-arktype`, `how-to/validate-params-query-and-headers`, `how-to/validate-responses`, `how-to/asyncapi-for-gateways` |
| 30 | 2 | NEST-6 | 10 | 0 / 6 / 4 | 4 / 5 / 1 | `how-to/typed-websocket-client`, `how-to/websocket-namespaces`, `how-to/acknowledge-websocket-messages`, `how-to/send-websocket-errors`, `how-to/validate-websocket-messages`, `how-to/swagger-without-a-cdn`, `how-to/guard-background-jobs`, `how-to/validate-job-data`, `how-to/run-job-handlers-elsewhere`, `how-to/start-workers-on-demand` |
| 31 | 2 | SECURITY-3 | 10 | 0 / 10 / 0 | 1 / 7 / 2 | `how-to/rotate-the-security-secret`, `how-to/encrypt-store-secrets`, `how-to/push-a-policy-to-many-servers`, `how-to/protect-several-apis-on-one-host`, `how-to/use-recaptcha-enterprise`, `how-to/use-friendly-captcha`, `how-to/show-a-captcha-widget`, `how-to/when-the-captcha-is-down`, `how-to/block-an-asn`, `how-to/challenge-cloud-traffic` |
| 32 | 2 | SECURITY-4 | 10 | 0 / 10 / 0 | 5 / 5 / 0 | `how-to/plant-a-canary-api-key`, `how-to/record-security-events`, `how-to/trust-your-own-services`, `how-to/check-the-audit-log`, `how-to/sliding-or-fixed-window`, `how-to/limit-expensive-requests`, `how-to/limit-websocket-messages`, `how-to/limit-requests-in-flight`, `how-to/limit-password-reset-requests`, `how-to/limit-two-factor-code-guesses` |
| 33 | 2 | SECURITY-5 | 10 | 0 / 10 / 0 | 3 / 6 / 1 | `how-to/fast-limits-across-servers`, `how-to/block-an-address-on-one-route`, `how-to/hide-stack-traces`, `how-to/ban-a-user-account`, `how-to/hide-which-accounts-exist`, `how-to/ask-for-2fa-when-attacked`, `how-to/catch-a-password-spray`, `presets`, `offence-score`, `partners` |
| 34 | 2 | SECURITY-6 | 10 | 0 / 6 / 4 | 3 / 6 / 1 | `how-to/require-signed-partner-calls`, `how-to/bind-partner-tokens`, `how-to/rotate-partner-credentials`, `how-to/test-captchas-offline`, `how-to/test-against-a-path-scan`, `how-to/retry-after-a-captcha`, `how-to/connect-agents-with-certificates`, `how-to/set-up-a-break-glass-account`, `how-to/expose-the-security-admin`, `how-to/refuse-unknown-host-headers` |
| 35 | 2 | CACHE-3 | 10 | 0 / 10 / 0 | 4 / 5 / 1 | `how-to/load-keys-from-a-kms`, `how-to/encrypt-a-database-column`, `how-to/move-from-bentocache`, `how-to/move-from-cacheable`, `typed-caches`, `counters`, `distinct-counts`, `compression`, `soft-purge`, `redundant-drivers` |
| 36 | 2 | CACHE-4 | 10 | 0 / 10 / 0 | 4 / 6 / 0 | `how-to/test-expiry-with-a-fake-clock`, `how-to/test-a-failing-cache`, `how-to/use-files`, `how-to/use-mysql`, `how-to/use-mongodb`, `how-to/use-s3`, `how-to/use-cloudflare-kv`, `how-to/retry-a-post-with-the-same-key`, `how-to/send-live-updates-from-every-server`, `how-to/warm-a-cache-on-a-schedule` |
| 37 | 2 | CLIENT-2 | 10 | 0 / 7 / 3 | 6 / 3 / 1 | `how-to/load-more-on-scroll`, `how-to/download-a-file`, `how-to/read-an-ndjson-stream`, `how-to/retry-failed-requests`, `how-to/add-headers-to-every-call`, `how-to/type-a-client-without-codegen`, `webrtc`, `how-to/keep-data-across-reloads`, `how-to/one-client-per-frontend`, `how-to/render-on-the-server` |
| 38 | 2 | I18N-2 | 10 | 0 / 10 / 0 | 10 / 0 / 0 | `how-to/send-translated-emails`, `how-to/plural-forms`, `how-to/extract-messages`, `how-to/serve-translations-to-the-browser`, `how-to/links-inside-translations`, `how-to/translate-with-google`, `how-to/limit-translation-costs`, `how-to/machine-translate-a-locale-file`, `how-to/translate-error-responses`, `how-to/remember-the-language` |
| 39 | 2 | I18N-3 | 9 | 0 / 7 / 2 | 9 / 0 / 0 | `how-to/translate-bun-serve`, `typed-messages`, `fallbacks`, `right-to-left`, `how-to/check-translations-in-ci`, `how-to/test-with-pseudo-locales`, `how-to/share-machine-translations`, `how-to/translate-templates`, `how-to/fake-the-translator` |
| 40 | 2 | SQL-2 | 8 | 0 / 8 / 0 | 6 / 2 / 0 | `how-to/sync-on-start`, `how-to/add-a-unique-index`, `how-to/quote-column-names`, `how-to/use-a-postgres-schema`, `how-to/fix-mysql-collation`, `how-to/sync-mongodb-indexes`, `dialects`, `how-to/share-a-database-between-packages` |
| 41 | 2 | ENCRYPTION-2 | 9 | 0 / 7 / 2 | 3 / 6 / 0 | `how-to/order-the-middleware`, `what-stays-readable`, `decrypt-and-validate`, `how-to/test-encrypted-routes`, `how-to/handle-encryption-errors`, `how-to/stop-a-double-payment`, `how-to/encrypt-typed-client-calls`, `how-to/reconnect-an-encrypted-channel`, `purpose-and-audience` |
| 42 | 2 | SIGNATURES-2 | 7 | 0 / 4 / 3 | 4 / 3 / 0 | `how-to/add-a-content-digest`, `how-to/sign-requests-in-the-browser`, `how-to/debug-a-failing-signature`, `how-to/sign-client-requests`, `how-to/compute-a-jwk-thumbprint`, `how-to/require-more-signed-headers`, `how-to/retry-signed-webhooks-from-a-job-queue` |
| 43 | 2 | UI-2 | 10 | 0 / 10 / 0 | 3 / 6 / 1 | `how-to/serve-api-docs-without-a-cdn`, `how-to/show-an-asyncapi-document`, `how-to/idle-timeout-over-your-app`, `how-to/security-console-in-react`, `how-to/send-dashboard-calls-through-your-fetch`, `how-to/give-read-only-access`, `how-to/retry-failed-jobs-from-the-dashboard`, `how-to/add-your-logo`, `how-to/machine-translate-a-dashboard`, `jobs-dashboard` |
| 44 | 2 | UI-3 | 10 | 0 / 4 / 6 | 5 / 4 / 1 | `security-dashboard`, `how-to/let-people-manage-their-account`, `how-to/turn-off-public-sign-up`, `how-to/test-a-dashboard`, `how-to/api-reference-in-your-react-app`, `how-to/build-your-menu-from-dashboard-sections`, `how-to/link-to-a-job`, `how-to/try-the-dashboard-with-demo-data`, `how-to/manage-workers-from-the-dashboard`, `how-to/hide-dashboard-sections` |
| 45 | 3 | JOBS-7 | 10 | 0 / 0 / 10 | 5 / 5 / 0 | `namespaces`, `how-to/harden-a-child-process`, `how-to/stream-progress-from-a-remote-job`, `how-to/send-remote-jobs-over-a-websocket`, `how-to/send-remote-jobs-through-a-gateway`, `how-to/secure-a-remote-executor`, `how-to/rotate-a-remote-executor-secret`, `how-to/drain-a-remote-executor`, `how-to/summon-workers-on-this-machine`, `how-to/share-a-summon-budget` |
| 46 | 3 | JOBS-8 | 10 | 0 / 0 / 10 | 6 / 3 / 1 | `how-to/write-a-compute-provider`, `how-to/teach-schedules-new-words`, `how-to/read-a-scripts-logs`, `how-to/control-a-runner-from-another-process`, `how-to/run-a-script-on-another-server`, `how-to/update-job-tables`, `how-to/survive-a-database-failover`, `how-to/test-jobs-across-processes`, `how-to/search-jobs`, `how-to/see-which-worker-ran-a-job` |
| 47 | 3 | JOBS-9 | 6 | 0 / 0 / 6 | 1 / 5 / 0 | `how-to/reconfigure-running-workers`, `how-to/change-retry-settings-without-a-deploy`, `how-to/add-jobs-over-http`, `how-to/serve-the-jobs-api-docs`, `how-to/call-the-jobs-api-with-a-typed-client`, `how-to/encrypt-live-job-events` |
| 48 | 3 | NEST-7 | 10 | 0 / 0 / 10 | 7 / 3 / 0 | `how-to/run-a-script-on-a-schedule`, `how-to/request-scoped-job-providers`, `how-to/cache-for-signed-in-visitors`, `how-to/rate-limit-before-routing`, `how-to/listen-on-a-unix-socket`, `how-to/add-express-style-routes`, `how-to/check-every-response`, `how-to/use-the-query-method`, `how-to/answer-304-with-etags`, `how-to/verify-partner-calls` |
| 49 | 3 | NEST-8 | 10 | 0 / 0 / 10 | 3 / 7 / 0 | `how-to/verify-signed-requests`, `how-to/encrypt-file-uploads`, `how-to/change-the-client-ca-without-a-restart`, `how-to/trust-certificates-by-spiffe-id`, `how-to/sync-client-types-while-coding`, `how-to/refetch-when-data-changes`, `how-to/gateway-on-its-own-port`, `how-to/limit-websocket-load`, `how-to/custom-websocket-adapter`, `how-to/watch-another-apps-jobs` |
| 50 | 3 | SECURITY-7 | 10 | 0 / 0 / 10 | 2 / 8 / 0 | `how-to/check-a-policy-in-your-editor`, `how-to/keep-bans-to-one-service`, `how-to/publish-policy-versions`, `how-to/recognise-a-service-by-certificate`, `how-to/share-rules-with-groups`, `how-to/preview-a-rule-change`, `how-to/store-partner-clients`, `how-to/alert-on-partner-failures`, `how-to/deliver-alerts-through-a-job-queue`, `how-to/refresh-ip-lists-on-a-schedule` |
| 51 | 3 | CACHE-5 | 7 | 0 / 0 / 7 | 5 / 1 / 1 | `how-to/cache-streamed-responses`, `how-to/encrypt-an-existing-cache`, `versions`, `values`, `hide-keys`, `how-to/use-azure-blob-storage`, `how-to/use-cloudflare-d1` |
| 52 | 3 | UI-4 | 7 | 0 / 0 / 7 | 3 / 4 / 0 | `how-to/restyle-a-dashboard`, `how-to/show-a-dashboard-right-to-left`, `ways-to-show-a-dashboard`, `dashboard-security`, `how-to/confirm-risky-changes-with-step-up`, `how-to/break-glass-sign-in`, `how-to/mount-the-sign-in-pages` |
| 53 | 4 | JOBS-R1 | 8 | 0 / 2 / 6 | 2 / 6 / 0 | `how-to/run-jobs-in-python`, `how-to/run-jobs-in-kotlin`, `how-to/run-jobs-in-other-languages`, `how-to/test-a-remote-executor`, `how-to/let-executors-dial-in`, `how-to/send-remote-jobs-over-tcp`, `how-to/send-remote-jobs-over-sse`, `how-to/keep-a-pool-of-workers-warm` |
| 54 | 4 | JOBS-R2 | 7 | 0 / 2 / 5 | 5 / 2 / 0 | `how-to/summon-workers-on-aws`, `how-to/summon-workers-on-fly-io`, `how-to/summon-workers-on-google-cloud`, `how-to/summon-workers-on-azure`, `how-to/summon-workers-on-render`, `how-to/summon-workers-over-ssh`, `how-to/trace-jobs-with-opentelemetry` |

A writer may move a page between two parts of the same package when it
fits better (a split's target with its source). It never moves one across
packages without the coordinator.

### 5.3 How many writers at once

**Four writers in parallel, each on a different package**, plus the
coordinator who lands the parts. A package is never split between two
writers at once: its menu, its `examples/docs/<section>/` folder and its
pages are one writer's while a part is open. Four is set by landing and
review, not by the machine. A part's checks are light (§5.5), and the full
`bun run pages` runs once per wave.

The shared files, and how their edits are kept apart:

| File | Who edits it | How |
|---|---|---|
| `site/src/sections.ts` | each writer, only inside its own package's `menu` | different objects in one file. The coordinator lands parts one at a time and rebases the next. A conflict is two menus' lines, resolved by keeping both |
| `site/planned.json` | the coordinator only | a writer links only to pages on develop or in its own part. Links to pages another part will write are added by that part, from its side, when it lands (each part's "Internal links" list in the evidence files names them) |
| `site/content/words.mdx` | the coordinator, once per wave | writers send their new words with the part; one "words" commit per wave |
| `site/content/<section>/reference.json` | P0 only | no guide part changes a reference page |
| `plugins/bunnery/skills/bunnery/references/<package>.md` | P0, and the deploy after each wave | new pages reach the skill only once live (`published.json`). After each wave's deploy, the coordinator commits `published.json` and `bun scripts/build-skill.ts`'s output together, as `site/README.md` says |
| `site/content/<other section>/` | the writer of that section | a "With other packages" page that should be linked from another package's idea page asks that package's writer, or the coordinator, for the one line |
| `examples/docs/tsconfig.json`, root `node_modules` | nobody | a page needing a package the root does not have stops and asks (`site/README.md`: a new dependency is the user's) |

### 5.4 What every writer is told

The brief for each part repeats these points:

- **The rules:** `WRITING.md`, `site/README.md` "How to add a guide", and
  the part's rows in the evidence file.
- **No plan, part or issue name** in a page, a file, a title or a message.
- **No attribution** in commits or PR bodies (the maintainer's rule): no
  co-author trailer, no "Generated with" line, no session link. Check with
  `grep -i -E "claude|anthropic|co-authored-by"` before each commit.
- **Example code is written to the JIT-and-AOT patterns** of
  `/common/fast-under-aot/` (the maintainer's rule of 2026-12-18): setup
  outside the handler, fixed shapes, native APIs. It is what readers copy.
- **Fix in-scope bugs**, with a test, and report them. A wrong behaviour
  found while writing a page goes to the bugs agent through the coordinator,
  and a bunnery package bug gets an issue on bunnery/bunnery as the
  maintainer's rules say.
- **A page that cannot be made true** (the README says one thing and the
  package does another) stops. It is reported, not written around.

### 5.5 The gate for each part

In `site/`, after `bun install --frozen-lockfile`:

```bash
bun run lint && bun run format:check
bun run snippets                      # same text, types, nothing untested
bun run pages <section>/<page>        # once for each new or changed page, direct
bun run test                          # Chrome included, about 15 s
bun run build                         # the audit
```

From the root:

```bash
bun scripts/typecheck.ts              # examples/docs is a project
bun scripts/build-skill.ts --check    # clean: a new page changes nothing until live
bun scripts/docsSync.ts               # clean: no package code changed
```

A part that retitles a live page (P0, or a split) also runs
`bun scripts/build-skill.ts` and commits the reference files. A part that
touches a package README (none should) runs the README rules of
`CLAUDE.md`.

**Per wave, once, by the coordinator:** the whole site's
`bun run pages` through the heavy-run wrapper
(`HEAVY_TICKET=<session>-pages-w<N> … timeout 3600 bun run pages`; about 7
seconds a page, so about 25 minutes for wave 1's 520 pages, and about 95
minutes once all 844 exist), `bun run build --production`, then the deploy
with the user's yes (`bun scripts/deploy.ts --to cloudflare`). After the
deploy come the live check of a few new addresses, `published.json`, the
skill rebuild, and Search Console's sitemap resubmission (the user's
account).

The examples a page builds on are already run by `examples/<package>/run-all.ts`.
No part changes them; a page that needs a new example asks the examples
agent.

## 6. Site-wide changes, for approval

Each is a change to `site/src/` with tests, and a new site feature or
public field. None is needed to start: wave 1 can be written without any of
them. Each is one small PR, built by the site's owner, not a writer.

| # | Change | Where | Size | Recommended |
|---|---|---|---|---|
| S1 | **New audit rules** (§4.8): a floor on description length, a floor on title length, a description that is not the title padded, unique `navTitle` in a section, no two titles with the same search words, a `## Next` on every guide, cross-package links on "With other packages" pages, and code that imports the section's package. Existing pages that fail go on a `KNOWN_*` list that only shrinks | `src/audit.ts`, `__tests__/` | M | yes, before wave 1, so every new page is held to it |
| S2 | **Richer structured data**: `datePublished`, `about` (the package as `SoftwareSourceCode`), `isPartOf`, `proficiencyLevel`, `dependencies`, and an `ItemList` on section lists. Plus the per-page `og:image:alt`, `article:modified_time` and `article:section` | `src/layout.tsx`, `src/build.tsx` (the first git date) | S | yes |
| S3 | **"Related guides"**: a `related:` list in a page's front matter, audited like any link, drawn at the foot. Plus a generated "Used with other packages" list on each package's overview page, from the pages elsewhere that link to it | `src/markdown.tsx`/`layout.tsx`, `src/audit.ts`, the front-matter reader | M | yes. Without it, writers add a "Related" line under "Next" by hand |
| S4 | **A lighter site menu**: the current package's groups open, the others' closed (`<details>` without `open`), or the other packages reduced to their overview link. Today the menu is 24.6 KB of a 55.8 KB page; with all of this it would be about 68 KB on every page, with about 820 links | `Branch`/`SiteMenu` in `src/layout.tsx`, `__tests__/menu.test.ts` | S | yes, closed branches with every link kept, before wave 1 |
| S5 | **A preview picture per page** instead of per package: a card with the page's title, made by `bun run cards` | `scripts/cards.tsx`, `public/cards/` (about 840 PNGs, about 40 MB in the repository at roughly 50 KB each) | M | no for now. The per-package cards stay, and S2's per-page alt text does most of the work |
| S6 | **llms files split**: each package's `llms-full.txt` beside a `llms-guides.txt` without the reference pages, once a package's file passes 1 MB. `jobs/llms-full.txt` would be about 1.35 MB | `src/llms.ts`, the audit's llms checks | S | no: the build's 1 MB note is the design, and the per-package files are already the unit an assistant reads |

Not proposed: `HowTo` or `FAQPage` structured data (no rich result for this
site since 2023), a new top-level section for recipes or migrations (the
pages sit in the package the reader starts from, §3.1), and a sitemap index
(about 840 addresses, far under the limit).

**Two limits to watch.** Cloudflare's `_redirects` allows 2,000 rules, and
the build writes one per page (its address without the `/`) plus one per
redirect. That is about 860 after this plan, and the audit already refuses
more than 2,000. Pagefind's index grows with the pages, but it loads only
when search opens, and the 2 KB script cap per page does not count it.

## 7. Estimates

| | Count | Each, about | In all |
|---|---|---|---|
| S pages | 232 | 70 lines of MDX, 40 of code, 25 agent-minutes | 16k + 9k lines, 97 h |
| M pages | 270 | 130 lines, 90 of code, 50 minutes | 35k + 24k lines, 225 h |
| L pages | 20 | 220 lines, 160 of code, 90 minutes | 4k + 3k lines, 30 h |
| **Pages** | **522** | | **56k lines of MDX, 36k of code, about 350 agent-hours** |
| P0 | 1 part | about 80 page and row edits | 1 day |
| S1–S4 | 4 PRs | | 2–3 days in all |
| Coordinator, per wave | 4 waves | the whole-site run, deploy, words, published pages and skill | half a day each |

With four writers at about six productive hours a day each, that is about
15 working days for the pages, plus landing. Wave 1 alone (202 pages) is
about six days. These figures come from the sizes the research agents gave
and from the site's history: about 20 to 40 pages a day on the days the
existing sections were written. They are estimates, not measurements.

The site grows from 322 pages to about 844, and its sitemap with it. The
build, measured at 46 seconds for 300 pages when the site was planned,
should stay a few minutes. `/llms-full.txt` grows from 2.9 MB to about
6.5 MB.

## 8. Questions for the user

1. **How much before 4.4.0?** The release waits for batch 5.
   *Recommended: P0, S1–S4 and waves 1 and 2 (437 pages) in batch 5.* Then
   wave 3 (70 L-value pages) right after. The site deploys apart from
   releases, so those pages need not hold 4.4.0. Wave 4 follows its
   features. Other options: all 522 before 4.4.0, or wave 1 only (202).
2. **The site-wide changes S1–S6** (§6). *Recommended: S1, S2, S3 and S4
   yes, before wave 1; S5 and S6 no for now.*
3. **Pages that name other libraries.** There are 20 "move from" pages:
   - jobs: BullMQ, Bee-Queue, Agenda, pg-boss, Graphile Worker,
     node-resque, Bree, node-cron and `setInterval`;
   - cache: cache-manager, Keyv, lru-cache, BentoCache and cacheable;
   - common: Express, multer and express-rate-limit;
   - nest: socket.io, `@nestjs/throttler` and `@nestjs/cache-manager`.

   There are also two comparison pages, `/jobs/compare/` and
   `/common/compared/` (Express, Hono, Elysia).
   *Recommended: yes to the "move from" pages*: each maps one API onto ours
   and claims nothing about the other library beyond its documented API. *The
   comparison pages only with figures from our own benchmarks*
   (`packages/jobs/bench`, `benchmarks/`), dated, with each library's
   version, and no words like "faster" without a number. Running a new
   comparison is a speed comparison and needs your yes on its own.
4. **Third-party services in pages.** Some pages show Google, GitHub,
   Cloudflare Turnstile, reCAPTCHA, hCaptcha, Upstash, DeepL, an LLM,
   Railway, Fly.io, AWS, Azure and Google Cloud. They cannot have a checked
   "You should see", and use placeholder keys. *Recommended: yes*, each with
   a "You will need" line at the top, and a checked local part wherever one
   exists (a test key, a fake provider).
5. **Menu group names** (§3.3): new groups such as "Move from another
   library", "Deploy", "Test", and split "How to" groups in jobs, nest,
   security, ui and common. *Recommended: yes, as listed in §10.*

## 9. What is unproven

- The rows come from five research agents reading READMEs and examples.
  They opened each page's headings and front matter, not every page body,
  so a page may already cover a use case in passing. The writer of each
  part checks the pages it would overlap before writing.
- No proposed page has been written, so its "Ck yes" is a judgement that it
  can run with Bun alone. A page that turns out to need a server becomes
  "no" and says what it needs.
- Some features the auth pages show are better-auth plugins (passkeys, API
  keys, organisations). Their packaging in the locked better-auth 1.7.27
  was not checked. Nor was whether a TOTP or social sign-in step can print
  the same output every run.
- The effort figures (§7) are estimates. The search-value grades are the
  agents' and this plan's judgement, not keyword-tool data, which nobody
  here has.
- The menu weight after S4, the build time at 844 pages, and the whole-site
  run time are extrapolated from today's measurements, not measured.
- Wave 4's pages depend on features still being built, and their titles may
  change with the features' final names.

## 10. The menus, page by page

Every new page, in its section's menu groups and reading order (H first
within a group). Existing pages are not listed. They keep their addresses
and move into the groups beside these. The full row for each page
(description, use case, files, the example it builds on) is in its
package's evidence file.

### /common/ (54 pages)

**One idea at a time**

| Address | Title | Ck | Size | Value |
|---|---|---|---|---|
| `channels` | Validate WebSocket messages with a schema | yes | M | **H** |
| `cookies` | Set and read signed cookies in Bun | yes | M | **H** |
| `http-headers-for-caching` | Send ETag and Cache-Control headers from Bun | yes | M | **H** |
| `response-checks` | Stop a Bun API from leaking fields | yes | M | **H** |
| `sub-routers` | Split a Bun API into routers and files | yes | M | **H** |
| `views` | Render HTML templates from a Bun server | yes | M | **H** |
| `asyncapi` | Document WebSocket channels with AsyncAPI | yes | M | M |
| `streaming` | Stream a response from a Bun server | yes | M | M |
| `subdomains` | Route subdomains to tenants in a Bun API | yes | M | M |

**How to: routes and answers**

| Address | Title | Ck | Size | Value |
|---|---|---|---|---|
| `how-to/custom-404-page` | Show a custom 404 page in a Bun server | yes | S | **H** |
| `how-to/log-with-pino` | Use pino or winston with a Bun server | yes | S | **H** |
| `how-to/mount-a-fetch-handler` | Mount a Hono or Fetch handler in a Bun API | yes | S | **H** |
| `how-to/serve-swagger-ui` | Serve Swagger UI, Redoc or Scalar from Bun | yes | S | **H** |
| `how-to/declare-response-statuses` | Declare every status a Bun route can return | yes | M | M |
| `how-to/describe-errors-and-tags` | Add tags and error answers to OpenAPI docs | yes | M | M |
| `how-to/retry-with-backoff` | Retry a failing call with backoff in Bun | yes | S | M |
| `how-to/version-an-api` | Version a REST API in Bun with /v1 and /v2 | yes | S | M |
| `how-to/build-urls-from-route-names` | Build URLs from named routes in Bun | yes | S | L |
| `how-to/use-the-query-method` | Use the HTTP QUERY method in a Bun API | yes | S | L |

**How to: webhooks, certificates and limits**

| Address | Title | Ck | Size | Value |
|---|---|---|---|---|
| `how-to/verify-a-webhook-signature` | Verify a webhook signature in Bun | yes | M | **H** |
| `how-to/block-prototype-pollution` | Block prototype pollution in a Bun API | yes | S | M |
| `how-to/certificates-behind-a-proxy` | Read client certificates from nginx or Envoy | yes | M | M |
| `how-to/limit-concurrent-work` | Limit concurrent work with a semaphore in Bun | yes | S | M |
| `how-to/make-test-certificates` | Make test TLS certificates with bunnery-tls | yes | S | M |
| `how-to/rate-limit-each-route` | Set a different rate limit per route in Bun | yes | S | M |
| `how-to/rotate-tls-certificates` | Rotate TLS certificates without a restart | yes | M | M |
| `how-to/sign-outgoing-webhooks` | Sign the webhooks your Bun app sends | yes | M | M |

**How to: bodies, uploads and files**

| Address | Title | Ck | Size | Value |
|---|---|---|---|---|
| `how-to/raise-the-body-size-limit` | Fix 413 Payload Too Large in a Bun API | yes | S | **H** |
| `how-to/send-a-file-download` | Send a file download from a Bun API | yes | S | **H** |
| `how-to/upload-files-to-s3` | Upload files straight to S3 from Bun | no | M | **H** |
| `how-to/answer-json-or-csv` | Answer JSON, CSV or HTML from one Bun route | yes | S | M |
| `how-to/limit-upload-size` | Limit upload size and file types in Bun | yes | S | M |
| `how-to/parse-xml` | Parse XML in Bun without another library | yes | S | M |
| `how-to/refuse-before-reading-the-body` | Refuse a request before reading its body | yes | S | M |
| `how-to/resume-a-dropped-stream` | Resume server-sent events after a drop | yes | S | M |
| `how-to/stream-video-with-range-requests` | Stream video with range requests in Bun | yes | M | M |
| `how-to/upload-several-files` | Upload several files in one Bun request | yes | S | M |
| `how-to/accept-compressed-request-bodies` | Accept gzip request bodies in a Bun API | yes | S | L |

**How to: validation**

| Address | Title | Ck | Size | Value |
|---|---|---|---|---|
| `how-to/validate-query-strings` | Validate query strings and headers in Bun | yes | S | **H** |
| `how-to/validate-with-arktype` | Validate a Bun request with arktype | yes | S | M |
| `how-to/validate-with-class-validator` | Validate Bun requests with class-validator | yes | M | M |
| `how-to/validate-with-valibot` | Validate a Bun request with valibot | yes | S | M |

**How to: real time**

| Address | Title | Ck | Size | Value |
|---|---|---|---|---|
| `how-to/broadcast-across-servers` | Send live events across several Bun servers | no | M | M |
| `how-to/check-websocket-origin` | Stop cross-site WebSocket hijacking in Bun | yes | S | M |

**Deploy**

| Address | Title | Ck | Size | Value |
|---|---|---|---|---|
| `how-to/add-a-health-check` | Add a health check endpoint to a Bun API | yes | S | **H** |
| `how-to/compile-to-one-file` | Compile a Bun API into a single executable | yes | S | **H** |
| `how-to/deploy-to-railway` | Deploy a Bun API to Railway | no | S | **H** |
| `how-to/deploy-with-docker` | Run a Bun API in a Docker container | no | M | **H** |
| `how-to/shut-down-gracefully` | Shut down a Bun server without dropping requests | yes | S | **H** |
| `how-to/reload-on-save` | Reload a Bun server when you save a file | no | S | M |

**Move from another library**

| Address | Title | Ck | Size | Value |
|---|---|---|---|---|
| `how-to/move-from-express` | Move an Express app to Bun | yes | L | **H** |
| `how-to/move-from-express-rate-limit` | Replace express-rate-limit in a Bun app | yes | M | M |
| `how-to/move-from-multer` | Replace multer uploads in a Bun app | yes | M | M |

**Start here**

| Address | Title | Ck | Size | Value |
|---|---|---|---|---|
| `compared` | bunnery compared with Express, Hono and Elysia | no | M | **H** |

### /jobs/ (101 pages)

**One idea at a time**

| Address | Title | Ck | Size | Value |
|---|---|---|---|---|
| `compare` | BullMQ, pg-boss and Agenda alternative for Bun | no | M | **H** |
| `analytics` | Job queue metrics and throughput in Bun | yes | M | M |
| `registry` | Define named background jobs with BunJobs | yes | M | M |
| `remote-workers` | Run Bun queue jobs on another server over HTTP | yes | M | M |
| `summoning` | Start job workers on demand in Bun | yes | L | M |
| `typed-jobs` | Type-safe background jobs in TypeScript and Bun | yes | M | M |
| `where-jobs-run` | Run jobs in a worker thread or child process | yes | M | M |
| `namespaces` | Share one job database between Bun services | yes | S | L |

**How to: add and run jobs**

| Address | Title | Ck | Size | Value |
|---|---|---|---|---|
| `how-to/accept-work-over-http` | Return 202 Accepted and do the work in a job | yes | M | **H** |
| `how-to/delay-a-job` | Run a job later, at a set time, in Bun | yes | S | **H** |
| `how-to/send-emails-in-the-background` | Send emails in the background from a Bun app | yes | M | **H** |
| `how-to/add-many-jobs-at-once` | Add many jobs at once with addBulk in Bun | yes | S | M |
| `how-to/cancel-a-running-job` | Cancel a running background job in Bun | yes | M | M |
| `how-to/debounce-jobs` | Debounce jobs in a Bun job queue | yes | S | M |
| `how-to/limit-jobs-of-one-kind` | Limit how many jobs of one kind run at once | yes | S | M |
| `how-to/pause-a-queue` | Pause and resume a Bun job queue | yes | S | M |
| `how-to/report-job-progress` | Show progress of a long-running job in Bun | yes | S | M |
| `how-to/run-a-pipeline-across-queues` | Run a multi-step job pipeline across queues | yes | M | M |
| `how-to/throttle-jobs` | Throttle jobs to one per user per hour in Bun | yes | S | M |
| `how-to/validate-job-data` | Validate job data with Zod in a Bun job queue | yes | M | M |

**When jobs fail**

| Address | Title | Ck | Size | Value |
|---|---|---|---|---|
| `how-to/dead-letter-queue` | Set up a dead-letter queue in Bun | yes | M | **H** |
| `how-to/alert-when-a-job-fails` | Get alerted when a background job fails in Bun | yes | S | M |
| `how-to/recover-from-a-crashed-worker` | Recover jobs when a Bun worker crashes | yes | M | M |
| `how-to/retry-after-a-rate-limit` | Retry a job after a 429 Retry-After in Bun | yes | S | M |

**Schedules and scripts**

| Address | Title | Ck | Size | Value |
|---|---|---|---|---|
| `how-to/check-a-cron-expression` | Validate a cron expression and get its next run | yes | S | M |
| `how-to/run-a-script-on-demand` | Run a script on demand from your Bun app | yes | S | M |
| `how-to/schedule-in-plain-english` | Schedule jobs in plain English in Bun | yes | S | M |
| `how-to/schedule-per-time-zone` | Run a job at 9am in each user's time zone | yes | M | M |
| `how-to/split-a-nightly-script-into-jobs` | Split a nightly script into many queue jobs | yes | S | M |
| `how-to/stop-a-stuck-script` | Time out and kill a stuck script in Bun | yes | S | M |
| `how-to/control-a-runner-from-another-process` | Pause or trigger a scheduled script remotely | yes | S | L |
| `how-to/read-a-scripts-logs` | Capture and read a scheduled script's logs | yes | M | L |
| `how-to/run-a-script-on-another-server` | Run a scheduled script on another server | yes | S | L |
| `how-to/teach-schedules-new-words` | Teach job schedules words like payday in Bun | yes | S | L |

**Watch and manage**

| Address | Title | Ck | Size | Value |
|---|---|---|---|---|
| `how-to/build-a-queue-dashboard` | Show job counts, workers and throughput in Bun | yes | S | M |
| `how-to/export-queue-metrics-to-prometheus` | Export job queue metrics to Prometheus | yes | M | M |
| `how-to/health-check-job-workers` | Add a health check for Bun job workers | yes | S | M |
| `how-to/log-jobs-with-pino` | Log background jobs with pino or winston in Bun | yes | S | M |
| `how-to/add-jobs-over-http` | Let operators add jobs over HTTP | yes | M | L |
| `how-to/call-the-jobs-api-with-a-typed-client` | Call the jobs admin API with a typed client | yes | M | L |
| `how-to/change-retry-settings-without-a-deploy` | Change job retry settings without a redeploy | yes | M | L |
| `how-to/encrypt-live-job-events` | Encrypt a Bun job queue's live events | yes | M | L |
| `how-to/reconfigure-running-workers` | Change running workers' settings without a restart | yes | M | L |
| `how-to/search-jobs` | Search and page through jobs in a Bun queue | yes | S | L |
| `how-to/see-which-worker-ran-a-job` | Find which worker and server ran a job | yes | S | L |
| `how-to/serve-the-jobs-api-docs` | Serve OpenAPI docs for the jobs admin API | yes | S | L |

**Store**

| Address | Title | Ck | Size | Value |
|---|---|---|---|---|
| `how-to/use-postgres` | Run a Postgres job queue in Bun | no | M | **H** |
| `how-to/use-redis` | Use Redis as a job queue in Bun | no | M | **H** |
| `how-to/use-mongodb` | Run a MongoDB job queue in Bun | no | M | M |
| `how-to/use-mysql` | Run a job queue on MySQL or MariaDB in Bun | no | S | M |
| `how-to/use-sqlite` | Run a SQLite job queue on one server in Bun | yes | S | M |
| `how-to/survive-a-database-failover` | Keep a Bun job queue running through a failover | no | M | L |
| `how-to/update-job-tables` | Update job tables after upgrading @bunnery/jobs | yes | S | L |

**Run jobs elsewhere**

| Address | Title | Ck | Size | Value |
|---|---|---|---|---|
| `how-to/run-jobs-on-a-serverless-function` | Run Bun queue jobs on a serverless function | yes | M | **H** |
| `how-to/run-each-job-in-a-container` | Run each job in its own container from Bun | no | M | M |
| `how-to/run-jobs-in-other-languages` (after its feature lands) | Process Bun queue jobs in any language | no | S | M |
| `how-to/run-jobs-in-python` (after its feature lands) | Process Bun queue jobs in Python | no | M | M |
| `how-to/drain-a-remote-executor` | Drain a remote executor before a deploy | yes | S | L |
| `how-to/harden-a-child-process` | Limit a job's memory, CPU and environment | no | M | L |
| `how-to/keep-a-pool-of-workers-warm` (after its feature lands) | Keep a warm pool of Bun job workers ready | no | M | L |
| `how-to/let-executors-dial-in` (after its feature lands) | Let remote executors connect to your worker | no | M | L |
| `how-to/rotate-a-remote-executor-secret` | Rotate a remote executor's secret safely | yes | S | L |
| `how-to/run-jobs-in-kotlin` (after its feature lands) | Process Bun queue jobs in Kotlin or Java | no | M | L |
| `how-to/secure-a-remote-executor` | Secure a remote job executor with mutual TLS | no | M | L |
| `how-to/send-remote-jobs-over-a-websocket` | Send remote jobs over one WebSocket | yes | M | L |
| `how-to/send-remote-jobs-over-sse` (after its feature lands) | Send remote jobs over server-sent events | no | S | L |
| `how-to/send-remote-jobs-over-tcp` (after its feature lands) | Send remote jobs over TCP or a Unix socket | no | M | L |
| `how-to/send-remote-jobs-through-a-gateway` | Send remote jobs through an API gateway | yes | M | L |
| `how-to/share-a-summon-budget` | Share one budget for workers across queues | yes | M | L |
| `how-to/stream-progress-from-a-remote-job` | Stream progress from a remote job in Bun | yes | S | L |
| `how-to/summon-workers-on-this-machine` | Start workers as child processes on demand | yes | S | L |
| `how-to/test-a-remote-executor` (after its feature lands) | Test a remote job executor with the kit | yes | M | L |
| `how-to/write-a-compute-provider` | Write a compute provider for @bunnery/jobs | yes | L | L |

**Deploy and scale**

| Address | Title | Ck | Size | Value |
|---|---|---|---|---|
| `how-to/run-workers-in-docker` | Run Bun job workers in Docker | no | M | **H** |
| `how-to/run-workers-on-aws-lambda` | Run Bun job workers in AWS Lambda | no | S | **H** |
| `how-to/shut-down-workers-gracefully` | Shut down Bun job workers cleanly on SIGTERM | yes | M | **H** |
| `how-to/autoscale-workers-with-keda` | Autoscale Bun job workers with KEDA | no | M | M |
| `how-to/run-workers-on-fly-io` | Run Bun job workers on Fly.io | no | S | M |
| `how-to/run-workers-on-kubernetes` | Run Bun job workers on Kubernetes | no | M | M |
| `how-to/run-workers-with-systemd` | Run a Bun job worker as a systemd service | no | S | M |
| `how-to/summon-workers-on-aws` (after its feature lands) | Start Bun job workers on AWS ECS and Fargate | no | M | M |
| `how-to/trace-jobs-with-opentelemetry` (after its feature lands) | Trace background jobs with OpenTelemetry | no | M | M |
| `how-to/autoscale-workers-on-gke` | Autoscale Bun job workers on GKE with an HPA | no | S | L |
| `how-to/scale-cloud-run-worker-pools` | Scale Cloud Run worker pools for Bun jobs | no | S | L |
| `how-to/scale-on-azure-container-apps` | Scale Bun job workers on Azure Container Apps | no | S | L |
| `how-to/summon-workers-on-azure` (after its feature lands) | Start Bun job workers on Azure on demand | no | S | L |
| `how-to/summon-workers-on-fly-io` (after its feature lands) | Start Bun job workers on Fly Machines on demand | no | S | L |
| `how-to/summon-workers-on-google-cloud` (after its feature lands) | Start Bun job workers on Cloud Run jobs | no | S | L |
| `how-to/summon-workers-on-render` (after its feature lands) | Start Bun job workers on Render on demand | no | S | L |
| `how-to/summon-workers-over-ssh` (after its feature lands) | Start Bun job workers on your servers over SSH | no | S | L |

**Test**

| Address | Title | Ck | Size | Value |
|---|---|---|---|---|
| `how-to/test-background-jobs` | Test background jobs in Bun with bun:test | yes | M | **H** |
| `how-to/test-jobs-across-processes` | Test a worker against a real store in bun:test | yes | M | L |

**Move from another library**

| Address | Title | Ck | Size | Value |
|---|---|---|---|---|
| `how-to/move-from-bullmq` | Migrate from BullMQ to @bunnery/jobs | yes | M | **H** |
| `how-to/move-from-node-cron` | Replace node-cron or croner with a Bun runner | yes | S | **H** |
| `how-to/move-from-agenda` | Migrate from Agenda to @bunnery/jobs | yes | M | M |
| `how-to/move-from-bree` | Migrate from Bree to the @bunnery/jobs runner | yes | S | M |
| `how-to/move-from-pg-boss` | Migrate from pg-boss to @bunnery/jobs | yes | M | M |
| `how-to/move-from-set-interval` | Replace setInterval with a durable Bun schedule | yes | S | M |
| `how-to/move-from-bee-queue` | Migrate from Bee-Queue to @bunnery/jobs | yes | S | L |
| `how-to/move-from-graphile-worker` | Migrate from Graphile Worker to @bunnery/jobs | yes | S | L |
| `how-to/move-from-node-resque` | Migrate from node-resque to @bunnery/jobs | yes | S | L |

### /nest/ (80 pages)

**Move from another library**

| Address | Title | Ck | Size | Value |
|---|---|---|---|---|
| `how-to/move-from-socket-io` | Move NestJS gateways from socket.io to Bun | yes | M | **H** |
| `how-to/upgrade-to-nestjs-12` | Upgrade a NestJS app on Bun from 11 to 12 | yes | L | **H** |
| `how-to/move-from-cache-manager` | Replace @nestjs/cache-manager in NestJS on Bun | yes | M | M |
| `how-to/move-from-nestjs-throttler` | Replace @nestjs/throttler in a NestJS app on Bun | yes | M | M |
| `how-to/move-uploads-from-multer` | Move NestJS Multer uploads to Bun | yes | M | M |

**Requests and responses**

| Address | Title | Ck | Size | Value |
|---|---|---|---|---|
| `how-to/enable-cors` | Enable CORS in a NestJS app on Bun | yes | S | **H** |
| `how-to/limit-request-body-size` | Limit request body size in NestJS on Bun | yes | S | **H** |
| `how-to/render-html-templates` | Render HTML templates in NestJS on Bun | yes | M | **H** |
| `how-to/version-an-api` | Version a NestJS API on Bun | yes | M | **H** |
| `how-to/apply-middleware` | Apply NestJS middleware to some routes on Bun | yes | M | M |
| `how-to/broadcast-server-sent-events` | Broadcast server-sent events from NestJS | yes | M | M |
| `how-to/compress-responses` | Compress NestJS responses with gzip on Bun | yes | S | M |
| `how-to/handle-errors` | Handle errors in a NestJS app on Bun | yes | M | M |
| `how-to/log-every-request` | Log every request in a NestJS app on Bun | yes | S | M |
| `how-to/raise-the-body-limit-for-one-route` | Allow a larger body on one NestJS route | yes | M | M |
| `how-to/send-a-file-download` | Send a file download from NestJS on Bun | yes | S | M |
| `how-to/set-a-request-timeout` | Set a request timeout in NestJS on Bun | yes | S | M |
| `how-to/add-express-style-routes` | Mix Express-style routes into a NestJS app | yes | S | L |
| `how-to/answer-304-with-etags` | Answer 304 Not Modified from NestJS on Bun | yes | S | L |
| `how-to/check-every-response` | Check every NestJS response before it is sent | yes | M | L |
| `how-to/use-the-query-method` | Use the HTTP QUERY method in NestJS on Bun | yes | S | L |

**Deploy**

| Address | Title | Ck | Size | Value |
|---|---|---|---|---|
| `how-to/client-ip-behind-a-proxy` | Get the client IP in NestJS behind a proxy | yes | M | **H** |
| `how-to/reload-on-save` | Reload a NestJS app on save with bun --hot | no | S | **H** |
| `how-to/run-in-docker` | Run a NestJS app on Bun in Docker | no | M | **H** |
| `how-to/serve-over-https` | Serve a NestJS app over HTTPS on Bun | yes | S | **H** |
| `how-to/shut-down-gracefully` | Shut down a NestJS app on Bun gracefully | yes | M | **H** |
| `how-to/jobs-health-check` | Add a jobs health check to NestJS on Bun | yes | S | M |
| `how-to/listen-on-a-unix-socket` | Listen on a unix socket in NestJS on Bun | yes | S | L |

**Security and sign-in**

| Address | Title | Ck | Size | Value |
|---|---|---|---|---|
| `how-to/add-a-captcha` | Add a CAPTCHA to a NestJS form on Bun | no | M | **H** |
| `how-to/protect-forms-from-csrf` | Protect NestJS forms from CSRF on Bun | yes | M | **H** |
| `how-to/require-a-role` | Allow only admins on a NestJS route on Bun | yes | S | **H** |
| `how-to/add-security-headers` | Add security headers to a NestJS app on Bun | yes | S | M |
| `how-to/change-the-client-ca-without-a-restart` | Change a NestJS app's client CA without restart | yes | M | L |
| `how-to/encrypt-file-uploads` | Encrypt file uploads to a NestJS app on Bun | yes | M | L |
| `how-to/trust-certificates-by-spiffe-id` | Trust client certificates by SPIFFE ID in NestJS | yes | M | L |
| `how-to/verify-partner-calls` | Verify a partner's signed calls in NestJS | yes | M | L |
| `how-to/verify-signed-requests` | Verify RFC 9421 signed requests in NestJS | yes | M | L |

**WebSockets**

| Address | Title | Ck | Size | Value |
|---|---|---|---|---|
| `how-to/authenticate-websockets` | Authenticate NestJS WebSocket connections on Bun | yes | M | **H** |
| `how-to/send-to-websocket-rooms` | Send WebSocket messages to rooms in NestJS | yes | M | **H** |
| `how-to/acknowledge-websocket-messages` | Reply to NestJS WebSocket messages with acks | yes | S | M |
| `how-to/send-websocket-errors` | Send errors from a NestJS gateway on Bun | yes | S | M |
| `how-to/validate-websocket-messages` | Validate NestJS WebSocket messages with zod | yes | M | M |
| `how-to/websocket-namespaces` | Use namespaces in NestJS WebSockets on Bun | yes | M | M |
| `how-to/custom-websocket-adapter` | Write a custom WebSocket adapter for NestJS | yes | M | L |
| `how-to/gateway-on-its-own-port` | Run a NestJS gateway on its own port on Bun | yes | S | L |
| `how-to/limit-websocket-load` | Limit WebSocket load per client in NestJS | yes | S | L |

**Validation and typed clients**

| Address | Title | Ck | Size | Value |
|---|---|---|---|---|
| `how-to/typed-client-from-controllers` | Generate a typed client from NestJS controllers | yes | M | **H** |
| `how-to/asyncapi-for-gateways` | Generate AsyncAPI docs for NestJS gateways | yes | M | M |
| `how-to/typed-websocket-client` | Call a NestJS gateway from a typed client | yes | M | M |
| `how-to/validate-params-query-and-headers` | Validate params, query and headers in NestJS | yes | M | M |
| `how-to/validate-responses` | Check NestJS responses against a schema | yes | M | M |
| `how-to/validate-with-valibot-or-arktype` | Validate NestJS requests with valibot or arktype | yes | S | M |
| `how-to/refetch-when-data-changes` | Refresh the browser when NestJS data changes | yes | M | L |
| `how-to/sync-client-types-while-coding` | Keep a NestJS app's client types in step | no | S | L |

**With other packages**

| Address | Title | Ck | Size | Value |
|---|---|---|---|---|
| `how-to/add-a-jobs-dashboard` | Add a jobs dashboard to a NestJS app | yes | M | **H** |
| `how-to/translate-responses` | Translate NestJS responses on Bun | yes | M | **H** |
| `how-to/swagger-without-a-cdn` | Show NestJS Swagger docs without a CDN | yes | S | M |
| `how-to/watch-another-apps-jobs` | Watch another app's background jobs in NestJS | yes | M | L |

**Background jobs**

| Address | Title | Ck | Size | Value |
|---|---|---|---|---|
| `how-to/schedule-cron-jobs` | Run cron jobs in NestJS on Bun | yes | M | **H** |
| `how-to/add-a-jobs-admin-api` | Add an admin API for NestJS background jobs | yes | M | M |
| `how-to/react-to-job-events` | React to background job events in NestJS | yes | M | M |
| `how-to/retry-failed-jobs` | Retry failed background jobs in NestJS | yes | M | M |
| `how-to/run-jobs-in-another-thread` | Run NestJS jobs in another thread or process | yes | M | M |
| `how-to/guard-background-jobs` | Use guards and pipes on NestJS jobs on Bun | yes | M | L |
| `how-to/request-scoped-job-providers` | Use request-scoped providers in NestJS jobs | yes | S | L |
| `how-to/run-a-script-on-a-schedule` | Run a script on a schedule from NestJS | yes | M | L |
| `how-to/run-job-handlers-elsewhere` | Run NestJS job handlers on another server | yes | L | L |
| `how-to/start-workers-on-demand` | Start NestJS workers only when jobs wait | yes | M | L |
| `how-to/validate-job-data` | Validate background job data in NestJS | yes | S | L |

**Test**

| Address | Title | Ck | Size | Value |
|---|---|---|---|---|
| `how-to/test-without-a-server` | Test a NestJS app on Bun without a server | yes | M | **H** |
| `how-to/test-background-jobs` | Test NestJS background jobs with bun test | yes | M | M |
| `how-to/test-signed-in-routes` | Test NestJS routes that need sign-in on Bun | yes | M | M |
| `how-to/test-websocket-gateways` | Test NestJS WebSocket gateways with bun test | yes | M | M |

**Cache and rate limits**

| Address | Title | Ck | Size | Value |
|---|---|---|---|---|
| `how-to/cache-get-responses` | Cache NestJS GET responses on Bun | yes | M | **H** |
| `how-to/cache-with-redis` | Keep the NestJS cache in Redis on Bun | no | S | **H** |
| `how-to/count-only-failed-requests` | Count only failed requests toward a limit | yes | M | M |
| `how-to/safe-retries-with-idempotency-keys` | Make a NestJS POST safe to retry | yes | M | M |
| `how-to/cache-for-signed-in-visitors` | Cache NestJS answers for signed-in visitors | yes | S | L |
| `how-to/rate-limit-before-routing` | Rate limit every request before NestJS | yes | S | L |

**One idea at a time**

| Address | Title | Ck | Size | Value |
|---|---|---|---|---|
| `differences-from-express` | NestJS on Bun vs Express: what changes | yes | M | **H** |

### /security/ (70 pages)

**One idea at a time**

| Address | Title | Ck | Size | Value |
|---|---|---|---|---|
| `offence-score` | Escalating bans for repeat offenders in Bun | yes | M | M |
| `partners` | Secure a partner API with OAuth clients in Bun | yes | L | M |
| `presets` | Built-in rate limits and rules in Bun | yes | M | M |

**How to: rate limits**

| Address | Title | Ck | Size | Value |
|---|---|---|---|---|
| `how-to/limit-one-route` | Set a different rate limit per route in Bun | yes | S | **H** |
| `how-to/limit-per-user` | Rate limit each signed-in user in Bun | yes | S | **H** |
| `how-to/limit-request-body-size` | Limit request body size and upload types in Bun | yes | M | **H** |
| `how-to/fast-limits-across-servers` | Fast approximate rate limits across servers | yes | M | M |
| `how-to/limit-expensive-requests` | Rate limit expensive endpoints by cost in Bun | yes | S | M |
| `how-to/limit-password-reset-requests` | Limit password reset e-mails in Bun | yes | S | M |
| `how-to/limit-requests-in-flight` | Limit concurrent requests per IP in Bun | yes | S | M |
| `how-to/limit-two-factor-code-guesses` | Limit two-factor code guesses in Bun | yes | S | M |
| `how-to/limit-websocket-messages` | Rate limit WebSocket messages in Bun | yes | M | M |
| `how-to/sliding-or-fixed-window` | Sliding window or fixed window rate limits | yes | M | M |

**How to: sign-in and sign-up**

| Address | Title | Ck | Size | Value |
|---|---|---|---|---|
| `how-to/block-disposable-email-sign-ups` | Block disposable e-mail sign-ups in Bun | yes | S | **H** |
| `how-to/refuse-breached-passwords` | Refuse breached passwords at sign-up in Bun | yes | S | **H** |
| `how-to/stop-sms-pumping` | Stop SMS pumping on a one-time code route | yes | S | **H** |
| `how-to/ask-for-2fa-when-attacked` | Require 2FA when one account is under attack | yes | M | M |
| `how-to/ban-a-user-account` | Ban a user account, not an IP address | yes | S | M |
| `how-to/catch-a-password-spray` | Catch a password spray from many addresses | yes | M | M |
| `how-to/hide-which-accounts-exist` | Stop account enumeration on a login page | yes | M | M |

**How to: request hygiene**

| Address | Title | Ck | Size | Value |
|---|---|---|---|---|
| `how-to/add-security-headers` | Add security headers to a Bun server | yes | S | **H** |
| `how-to/stop-csrf-attacks` | Protect a Bun app from CSRF attacks | yes | M | **H** |
| `how-to/block-an-address-on-one-route` | Block an IP address from one route in Bun | yes | S | M |
| `how-to/hide-stack-traces` | Hide stack traces in Bun error responses | yes | S | M |

**How to: bots, scanners and networks**

| Address | Title | Ck | Size | Value |
|---|---|---|---|---|
| `how-to/add-a-honeypot-field` | Stop form spam with a hidden honeypot field | yes | S | **H** |
| `how-to/allow-or-block-ai-crawlers` | Allow or block AI crawlers on a Bun site | yes | S | **H** |
| `how-to/block-tor-exit-nodes` | Block Tor exit nodes from your login in Bun | yes | M | **H** |
| `how-to/detect-bots-by-their-headers` | Detect bots by their headers in Bun | yes | M | **H** |
| `how-to/block-an-asn` | Block a hosting provider's network in Bun | yes | M | M |
| `how-to/challenge-cloud-traffic` | Challenge requests from cloud servers in Bun | yes | M | M |
| `how-to/plant-a-canary-api-key` | Catch a leaked API key with a canary in Bun | yes | S | M |
| `how-to/check-a-policy-in-your-editor` | Check a security policy file in your editor | yes | S | L |
| `how-to/refuse-unknown-host-headers` | Refuse requests for the wrong host name in Bun | yes | S | L |

**How to: CAPTCHA**

| Address | Title | Ck | Size | Value |
|---|---|---|---|---|
| `how-to/use-hcaptcha` | Add hCaptcha to a form on a Bun server | yes | M | **H** |
| `how-to/use-recaptcha-v3` | Use reCAPTCHA v3 scores on a Bun server | yes | M | **H** |
| `how-to/use-turnstile` | Verify Cloudflare Turnstile tokens in Bun | yes | M | **H** |
| `how-to/show-a-captcha-widget` | Show a CAPTCHA widget in your page | no | M | M |
| `how-to/use-friendly-captcha` | Add Friendly Captcha to a Bun app | yes | S | M |
| `how-to/use-recaptcha-enterprise` | Use reCAPTCHA Enterprise in Bun without an SDK | yes | M | M |
| `how-to/when-the-captcha-is-down` | Keep forms working when a CAPTCHA is down | yes | M | M |

**With other packages**

| Address | Title | Ck | Size | Value |
|---|---|---|---|---|
| `how-to/retry-after-a-captcha` | Solve a CAPTCHA and retry a request in your app | yes | M | M |
| `how-to/deliver-alerts-through-a-job-queue` | Deliver security alerts through a job queue | yes | M | L |
| `how-to/refresh-ip-lists-on-a-schedule` | Refresh IP lists from a scheduled job in Bun | yes | M | L |

**Test**

| Address | Title | Ck | Size | Value |
|---|---|---|---|---|
| `how-to/test-against-a-path-scan` | Test your Bun app against a path scan | yes | M | M |
| `how-to/test-captchas-offline` | Test CAPTCHA checks with bun test | yes | M | M |

**Deploy**

| Address | Title | Ck | Size | Value |
|---|---|---|---|---|
| `go-live` | Security checklist before you go live in Bun | no | M | **H** |
| `how-to/encrypt-store-secrets` | Encrypt the secrets in your security store | yes | M | M |
| `how-to/protect-several-apis-on-one-host` | Protect several Bun APIs on one server | yes | L | M |
| `how-to/push-a-policy-to-many-servers` | Push one security policy to many servers | yes | L | M |
| `how-to/rotate-the-security-secret` | Rotate the security secret without losing bans | yes | M | M |
| `how-to/connect-agents-with-certificates` | Connect security agents with client certificates | yes | L | L |
| `how-to/expose-the-security-admin` | Put the security admin on a public address | yes | S | L |
| `how-to/set-up-a-break-glass-account` | Set up an emergency admin account | yes | M | L |

**How to: policy and operations**

| Address | Title | Ck | Size | Value |
|---|---|---|---|---|
| `how-to/keep-the-policy-in-a-file` | Keep your security policy in a JSON file | yes | M | **H** |
| `how-to/send-security-alerts` | Send security alerts to Slack or a webhook | yes | L | **H** |
| `how-to/check-the-audit-log` | Keep a tamper-evident log of security changes | yes | M | M |
| `how-to/record-security-events` | Record security events and analytics in Bun | yes | M | M |
| `how-to/trust-your-own-services` | Let your own services past rate limits | yes | M | M |
| `how-to/keep-bans-to-one-service` | Keep bans to one service on a shared store | yes | S | L |
| `how-to/preview-a-rule-change` | Preview a security rule change before publishing | yes | M | L |
| `how-to/publish-policy-versions` | Publish security policy versions to a database | yes | M | L |
| `how-to/recognise-a-service-by-certificate` | Recognise an internal service by its certificate | yes | M | L |
| `how-to/share-rules-with-groups` | Share security rules across groups of services | yes | M | L |

**When it goes wrong**

| Address | Title | Ck | Size | Value |
|---|---|---|---|---|
| `how-to/find-out-why-a-request-was-blocked` | Find out why a request was blocked in Bun | yes | S | **H** |

**Partners**

| Address | Title | Ck | Size | Value |
|---|---|---|---|---|
| `how-to/build-a-token-endpoint` | Build an OAuth token endpoint for partners | yes | L | **H** |
| `how-to/bind-partner-tokens` | Bind partner access tokens to a key or certificate | yes | M | M |
| `how-to/require-signed-partner-calls` | Require HTTP message signatures from partners | yes | M | M |
| `how-to/rotate-partner-credentials` | Rotate a partner's credentials without downtime | yes | S | M |
| `how-to/alert-on-partner-failures` | Log and alert on refused partner calls | yes | M | L |
| `how-to/store-partner-clients` | Keep partner API clients in a database | yes | M | L |

### /auth/ (24 pages)

**How to**

| Address | Title | Ck | Size | Value |
|---|---|---|---|---|
| `how-to/add-github-sign-in` | Add GitHub sign-in to a Bun app with better-auth | no | M | **H** |
| `how-to/add-google-sign-in` | Add Google sign-in to a Bun server | no | M | **H** |
| `how-to/add-passkeys` | Add passkey sign-in to a Bun app | no | M | **H** |
| `how-to/add-two-factor-authentication` | Add two-factor authentication (TOTP) in Bun | yes | L | **H** |
| `how-to/call-better-auth-from-another-origin` | Use better-auth from a frontend on another domain | yes | M | **H** |
| `how-to/require-email-verification` | Require e-mail verification before sign-in | yes | M | **H** |
| `how-to/reset-a-forgotten-password` | Let users reset a forgotten password in Bun | yes | M | **H** |
| `how-to/sign-in-with-a-magic-link` | Send magic sign-in links from a Bun server | yes | M | **H** |
| `how-to/use-better-auth-with-bun-serve` | Use better-auth with a plain Bun.serve | yes | S | **H** |
| `how-to/use-organizations` | Teams and organizations with better-auth in Bun | yes | M | **H** |
| `how-to/share-sign-in-across-subdomains` | Share a better-auth session across subdomains | yes | S | M |
| `how-to/show-only-the-sign-in-methods-you-serve` | Show only the sign-in options you serve | yes | S | M |
| `how-to/sign-in-with-a-username` | Sign in with a username instead of an e-mail | yes | S | M |
| `how-to/sign-in-with-an-email-code` | Sign in with a one-time e-mail code in Bun | yes | M | M |
| `how-to/use-bearer-tokens` | Sign in a mobile app with bearer tokens in Bun | yes | S | M |
| `how-to/validate-custom-user-fields` | Validate better-auth's custom user fields | yes | M | M |

**With other packages**

| Address | Title | Ck | Size | Value |
|---|---|---|---|---|
| `how-to/add-a-captcha-to-sign-in` | Add a CAPTCHA to better-auth sign-in in Bun | yes | M | **H** |
| `how-to/issue-api-keys` | Issue API keys to your users with better-auth | yes | M | **H** |
| `how-to/ask-for-2fa-before-a-change` | Ask for 2FA again before a risky change | yes | L | M |
| `how-to/impersonate-users-safely` | Let admins impersonate users, with an audit trail | yes | M | M |
| `how-to/sign-in-to-the-security-dashboard` | Sign in to the security dashboard with better-auth | yes | L | M |
| `how-to/share-a-dpop-replay-store` | Share one DPoP replay store with better-auth | yes | S | L |

**Move from another library**

| Address | Title | Ck | Size | Value |
|---|---|---|---|---|
| `how-to/replace-the-captcha-plugin` | Move from better-auth's captcha plugin | yes | M | L |

**Deploy**

| Address | Title | Ck | Size | Value |
|---|---|---|---|---|
| `go-live` | better-auth production checklist for Bun | no | M | **H** |

### /cache/ (47 pages)

**One idea at a time**

| Address | Title | Ck | Size | Value |
|---|---|---|---|---|
| `stale-while-revalidate` | Stale-while-revalidate caching in Bun | yes | M | **H** |
| `when-the-cache-is-down` | Keep a Bun app running when Redis is down | yes | M | **H** |
| `compression` | Compress cached values with zstd in Bun | yes | M | M |
| `counters` | Count page views and hits with a Bun cache | yes | S | M |
| `distinct-counts` | Count unique visitors with HyperLogLog in Bun | yes | S | M |
| `redundant-drivers` | Fail over between two cache servers in Bun | yes | L | M |
| `soft-purge` | Mark cached entries stale instead of deleting | yes | M | M |
| `typed-caches` | Type and validate cached values in Bun | yes | M | M |
| `hide-keys` | Hide cache keys and tags from a database dump | yes | M | L |
| `values` | Cache Dates, Maps and bytes in Bun | yes | S | L |
| `versions` | Change a cached value's shape without a flush | yes | S | L |

**How to**

| Address | Title | Ck | Size | Value |
|---|---|---|---|---|
| `how-to/limit-memory-cache-size` | Limit an in-memory cache's size in Bun | yes | S | **H** |
| `how-to/encrypt-a-database-column` | Encrypt a database column with a secret key | yes | M | M |
| `how-to/load-keys-from-a-kms` | Load cache encryption keys from AWS KMS | yes | S | M |
| `how-to/negative-caching` | Cache "not found" results in Bun | yes | S | M |
| `how-to/read-and-write-many-keys` | Read and write many cache keys at once in Bun | yes | S | M |
| `how-to/time-out-a-slow-loader` | Time out a slow cache loader in Bun | yes | S | M |
| `how-to/encrypt-an-existing-cache` | Turn on encryption for a cache already in use | yes | S | L |

**Where to keep it**

| Address | Title | Ck | Size | Value |
|---|---|---|---|---|
| `how-to/use-postgres` | Use Postgres as a cache in Bun | no | M | **H** |
| `how-to/use-sqlite` | Use SQLite as a cache in Bun | yes | M | **H** |
| `how-to/use-upstash` | Use Upstash Redis as a cache in Bun | no | M | **H** |
| `how-to/use-cloudflare-kv` | Cache in Cloudflare KV from a Bun server | no | M | M |
| `how-to/use-files` | Keep a cache in files on disk in Bun | yes | S | M |
| `how-to/use-mongodb` | Use MongoDB as a cache in Bun | no | M | M |
| `how-to/use-mysql` | Use MySQL or MariaDB as a cache in Bun | no | M | M |
| `how-to/use-s3` | Cache in an S3 bucket from Bun | no | M | M |
| `how-to/use-azure-blob-storage` | Cache in Azure Blob Storage from Bun | no | L | L |
| `how-to/use-cloudflare-d1` | Cache in Cloudflare D1 from a Bun server | no | S | L |

**HTTP**

| Address | Title | Ck | Size | Value |
|---|---|---|---|---|
| `how-to/cache-with-cache-control` | Cache a route for as long as Cache-Control says | yes | M | **H** |
| `how-to/purge-a-cdn-by-tag` | Purge Fastly or Cloudflare by cache tag from Bun | yes | M | **H** |
| `how-to/cache-pages-per-language` | Cache pages that vary by language or cookie | yes | M | M |
| `how-to/collapse-duplicate-requests` | Collapse duplicate GET requests in Bun | yes | S | M |
| `how-to/serve-stale-pages` | Serve stale pages while a Bun route refreshes | yes | M | M |
| `how-to/share-idempotency-keys` | Share idempotency keys between Bun servers | yes | M | M |
| `how-to/cache-streamed-responses` | Cache a streamed response in Bun | yes | S | L |

**With other packages**

| Address | Title | Ck | Size | Value |
|---|---|---|---|---|
| `how-to/share-a-rate-limit` | Share one rate limit across Bun servers | yes | M | **H** |
| `how-to/retry-a-post-with-the-same-key` | Retry a POST safely with a typed client | yes | S | M |
| `how-to/send-live-updates-from-every-server` | Send live updates from every Bun server | no | M | M |
| `how-to/warm-a-cache-on-a-schedule` | Refresh a cache on a schedule with Bun jobs | yes | M | M |

**Move from another library**

| Address | Title | Ck | Size | Value |
|---|---|---|---|---|
| `how-to/move-from-cache-manager` | Migrate from cache-manager to @bunnery/cache | yes | M | **H** |
| `how-to/move-from-keyv` | Migrate from Keyv to @bunnery/cache | yes | M | **H** |
| `how-to/move-from-lru-cache` | Replace lru-cache with @bunnery/cache in Bun | yes | S | **H** |
| `how-to/use-with-nestjs-cache-manager` | Use @bunnery/cache with @nestjs/cache-manager | yes | M | **H** |
| `how-to/move-from-bentocache` | Migrate from BentoCache to @bunnery/cache | yes | M | M |
| `how-to/move-from-cacheable` | Migrate from cacheable to @bunnery/cache | yes | S | M |

**Test**

| Address | Title | Ck | Size | Value |
|---|---|---|---|---|
| `how-to/test-a-failing-cache` | Test your Bun app when the cache server fails | yes | S | M |
| `how-to/test-expiry-with-a-fake-clock` | Test cache expiry without waiting in Bun | yes | S | M |

### /client/ (21 pages)

**One idea at a time**

| Address | Title | Ck | Size | Value |
|---|---|---|---|---|
| `graphql` | Call a GraphQL API with typed results | yes | M | **H** |
| `query-layer` | Use TanStack Query with a typed API client | yes | M | **H** |
| `react` | Call a Bun API from React with typed hooks | yes | L | **H** |
| `server-sent-events` | Read server-sent events with auth headers | yes | M | **H** |
| `websocket-client` | A typed WebSocket client for a Bun server | yes | M | **H** |
| `webrtc` | Send data peer to peer with WebRTC in Bun | yes | L | M |

**How to**

| Address | Title | Ck | Size | Value |
|---|---|---|---|---|
| `how-to/generate-from-an-openapi-file` | Generate a TypeScript client from OpenAPI | yes | M | **H** |
| `how-to/upload-a-file` | Upload a file from a typed API client | yes | S | **H** |
| `how-to/add-headers-to-every-call` | Add tracing headers to every API call | yes | S | M |
| `how-to/download-a-file` | Download a file with a typed API client | yes | S | M |
| `how-to/load-more-on-scroll` | Load more results as the reader scrolls | yes | M | M |
| `how-to/optimistic-updates` | Show an optimistic update and roll it back | yes | S | M |
| `how-to/read-an-ndjson-stream` | Read an NDJSON stream from a typed client | yes | S | M |
| `how-to/regenerate-while-you-work` | Regenerate a typed client while you work | no | M | M |
| `how-to/retry-failed-requests` | Retry failed requests with backoff | yes | S | M |
| `how-to/type-a-client-without-codegen` | Type an API client with no code generation | yes | S | M |
| `how-to/keep-data-across-reloads` | Keep fetched data across page reloads | no | S | L |
| `how-to/one-client-per-frontend` | Generate one client for each frontend | yes | M | L |
| `how-to/render-on-the-server` | Prefetch typed queries for server rendering | yes | M | L |

**With other packages**

| Address | Title | Ck | Size | Value |
|---|---|---|---|---|
| `how-to/refetch-when-data-changes` | Refetch data when the server says it changed | yes | M | **H** |
| `how-to/send-an-idempotency-key` | Charge a card once, even when a call retries | yes | M | **H** |

### /i18n/ (29 pages)

**One idea at a time**

| Address | Title | Ck | Size | Value |
|---|---|---|---|---|
| `choosing-a-language` | Detect the user's language from Accept-Language | yes | S | **H** |
| `formatting` | Format dates, numbers and currency per locale | yes | M | **H** |
| `machine-translation` | Fill missing translations automatically | yes | M | **H** |
| `messages` | Plurals and select in ICU messages for Bun | yes | M | **H** |
| `fallbacks` | Fall back to English when a translation is missing | yes | S | M |
| `right-to-left` | Support right-to-left languages like Arabic | yes | S | M |
| `typed-messages` | Type-checked translation keys in TypeScript | yes | S | M |

**Machine translation**

| Address | Title | Ck | Size | Value |
|---|---|---|---|---|
| `how-to/translate-with-an-llm` | Translate app text with an LLM in Bun | no | M | **H** |
| `how-to/translate-with-deepl` | Translate an app with DeepL in Bun | no | M | **H** |
| `how-to/limit-translation-costs` | Cap machine translation spend per day | yes | S | M |
| `how-to/machine-translate-a-locale-file` | Machine-translate a locale file before deploy | yes | S | M |
| `how-to/translate-with-google` | Translate with Google Cloud Translation in Bun | no | S | M |

**With other packages**

| Address | Title | Ck | Size | Value |
|---|---|---|---|---|
| `how-to/share-machine-translations` | Share machine translations between servers | yes | S | M |

**How to**

| Address | Title | Ck | Size | Value |
|---|---|---|---|---|
| `how-to/load-translation-files` | Load translation JSON files in Bun | yes | S | **H** |
| `how-to/extract-messages` | Export messages for translators as JSON | yes | S | M |
| `how-to/load-translations-from-a-database` | Load translations from a database in Bun | yes | S | M |
| `how-to/plural-forms` | Plural forms for Polish, Russian and Arabic | yes | S | M |
| `how-to/reload-translations-from-a-service` | Reload translations from a service live | yes | M | M |
| `how-to/send-translated-emails` | Send e-mails in the reader's language from Bun | yes | S | M |

**On a server**

| Address | Title | Ck | Size | Value |
|---|---|---|---|---|
| `how-to/remember-the-language` | Let visitors pick a language with a cookie | yes | S | M |
| `how-to/translate-bun-serve` | Translate a plain Bun.serve app | yes | S | M |
| `how-to/translate-error-responses` | Translate API error messages by code in Bun | yes | S | M |
| `how-to/translate-templates` | Use translations in server-rendered templates | yes | S | L |

**In the browser**

| Address | Title | Ck | Size | Value |
|---|---|---|---|---|
| `how-to/translate-a-react-app` | Translate a React app with I18nProvider | yes | M | **H** |
| `how-to/links-inside-translations` | Put links and bold text inside translations | yes | S | M |
| `how-to/serve-translations-to-the-browser` | Serve translations to the browser from Bun | yes | S | M |

**Test**

| Address | Title | Ck | Size | Value |
|---|---|---|---|---|
| `how-to/check-translations-in-ci` | Check translations in CI with bunnery-i18n | yes | S | M |
| `how-to/test-with-pseudo-locales` | Find untranslated text with pseudo-locales | yes | S | M |
| `how-to/fake-the-translator` | Test machine translation without a service | yes | S | L |

### /sql/ (16 pages)

**One idea at a time**

| Address | Title | Ck | Size | Value |
|---|---|---|---|---|
| `migrations-or-sync` | Database migrations or schema sync in Bun | yes | M | **H** |
| `dialects` | Write SQL for Postgres, MySQL and SQLite at once | yes | M | M |

**How to**

| Address | Title | Ck | Size | Value |
|---|---|---|---|---|
| `how-to/insert-many-rows` | Bulk insert rows on Postgres, MySQL and SQLite | yes | S | **H** |
| `how-to/paginate-an-api` | Keyset pagination for a Bun REST API | yes | M | **H** |
| `how-to/retry-deadlocks` | Retry deadlocks and SQLITE_BUSY in Bun | yes | S | **H** |
| `how-to/upsert-a-row` | Upsert a row on Postgres, MySQL and SQLite | yes | S | **H** |
| `how-to/add-a-unique-index` | Add a unique index with schema sync | yes | S | M |
| `how-to/change-a-column-type` | Change a column's type on a live database | no | M | M |
| `how-to/fix-mysql-collation` | Fix case-insensitive ID columns in MySQL | no | S | M |
| `how-to/quote-column-names` | Quote camelCase and reserved SQL column names | yes | S | M |
| `how-to/store-json` | Store JSON columns on any SQL database in Bun | yes | S | M |
| `how-to/sync-mongodb-indexes` | Keep MongoDB indexes in step with your code | no | S | M |
| `how-to/sync-on-start` | Sync the database schema when a Bun app starts | yes | S | M |
| `how-to/use-a-postgres-schema` | Keep tables in their own Postgres schema | no | S | M |

**When it goes wrong**

| Address | Title | Ck | Size | Value |
|---|---|---|---|---|
| `how-to/fix-mysql-public-key-retrieval` | Fix MySQL public key retrieval errors in Bun | no | S | **H** |

**With other packages**

| Address | Title | Ck | Size | Value |
|---|---|---|---|---|
| `how-to/share-a-database-between-packages` | One database for jobs, cache and security | no | M | M |

### /encryption/ (19 pages)

**One idea at a time**

| Address | Title | Ck | Size | Value |
|---|---|---|---|---|
| `post-quantum` | Post-quantum encryption in the browser with ML-KEM | yes | M | **H** |
| `decrypt-and-validate` | Decrypt and validate form fields with zod | yes | M | M |
| `what-stays-readable` | What an encrypted request still shows on the way | yes | M | M |
| `purpose-and-audience` | Keep staging and production encryption apart | yes | S | L |

**How to**

| Address | Title | Ck | Size | Value |
|---|---|---|---|---|
| `how-to/encrypt-file-uploads` | Encrypt file uploads from the browser in Bun | yes | M | **H** |
| `how-to/generate-keys` | Generate an encryption key pair for Bun | yes | S | **H** |
| `how-to/stop-replayed-requests` | Stop replayed requests to a Bun API | yes | M | **H** |
| `how-to/encrypt-behind-a-proxy` | Encrypt requests behind a path-rewriting proxy | yes | S | M |
| `how-to/encrypt-file-downloads` | Download an encrypted file in the browser | yes | S | M |
| `how-to/load-keys-from-a-secret-manager` | Load private keys from a secret manager in Bun | yes | S | M |
| `how-to/order-the-middleware` | Use encryption with CORS, rate limits and gzip | yes | S | M |
| `how-to/roll-out-encryption` | Roll out encryption while old pages are open | yes | S | M |
| `how-to/serve-the-public-key` | Serve a public key that apps can reload | yes | S | M |
| `how-to/stream-encrypted-replies` | Stream encrypted NDJSON and server-sent events | yes | S | M |
| `how-to/reconnect-an-encrypted-channel` | Keep channel messages exact across reconnects | yes | M | L |

**With other packages**

| Address | Title | Ck | Size | Value |
|---|---|---|---|---|
| `how-to/encrypt-typed-client-calls` | Encrypt typed client calls with encryptRoutes | yes | M | M |
| `how-to/stop-a-double-payment` | Stop a double payment with encrypted requests | yes | M | M |

**When it goes wrong**

| Address | Title | Ck | Size | Value |
|---|---|---|---|---|
| `how-to/handle-encryption-errors` | Handle encrypted request errors in the page | yes | M | M |

**Test**

| Address | Title | Ck | Size | Value |
|---|---|---|---|---|
| `how-to/test-encrypted-routes` | Test encrypted routes in bun:test | yes | S | M |

### /signatures/ (15 pages)

**One idea at a time**

| Address | Title | Ck | Size | Value |
|---|---|---|---|---|
| `dpop` | Bind access tokens to a key with DPoP | yes | M | **H** |
| `http-message-signatures` | HTTP message signatures explained | yes | M | **H** |

**How to**

| Address | Title | Ck | Size | Value |
|---|---|---|---|---|
| `how-to/send-signed-webhooks` | Send signed webhooks from a Bun server | yes | M | **H** |
| `how-to/sign-with-a-shared-secret` | Sign HTTP requests with an HMAC secret in Bun | yes | S | **H** |
| `how-to/use-private-key-jwt` | Authenticate with private_key_jwt, not a secret | yes | M | **H** |
| `how-to/verify-signed-webhooks` | Verify RFC 9421 signed webhooks in Bun | yes | M | **H** |
| `how-to/add-a-content-digest` | Add a Content-Digest header to requests in Bun | yes | S | M |
| `how-to/rotate-signing-keys` | Rotate request signing keys without downtime | yes | S | M |
| `how-to/sign-requests-in-the-browser` | Sign API requests in the browser with WebCrypto | yes | M | M |
| `how-to/stop-replayed-requests` | Stop replayed requests with a nonce store in Bun | yes | S | M |
| `how-to/compute-a-jwk-thumbprint` | Compute a JWK thumbprint in Bun | yes | S | L |
| `how-to/require-more-signed-headers` | Require extra headers in a request signature | yes | S | L |

**When it goes wrong**

| Address | Title | Ck | Size | Value |
|---|---|---|---|---|
| `how-to/debug-a-failing-signature` | Debug an HTTP signature that does not verify | yes | S | M |

**With other packages**

| Address | Title | Ck | Size | Value |
|---|---|---|---|---|
| `how-to/sign-client-requests` | Sign every request a typed API client sends | yes | M | M |
| `how-to/retry-signed-webhooks-from-a-job-queue` | Retry signed webhooks from a Bun job queue | yes | M | L |

### /ui/ (37 pages)

**One idea at a time**

| Address | Title | Ck | Size | Value |
|---|---|---|---|---|
| `jobs-dashboard` | What the background jobs dashboard shows | no | L | M |
| `security-dashboard` | What the security dashboard shows | no | L | M |
| `dashboard-security` | How @bunnery/ui keeps your admin pages safe | yes | M | L |
| `ways-to-show-a-dashboard` | Served, mounted or embedded: pick a dashboard | no | M | L |

**Security dashboard**

| Address | Title | Ck | Size | Value |
|---|---|---|---|---|
| `how-to/add-a-security-dashboard` | Add a security dashboard to your Bun app | yes | M | **H** |
| `how-to/break-glass-sign-in` | Sign in to the security dashboard in an outage | no | S | L |
| `how-to/confirm-risky-changes-with-step-up` | Confirm risky security changes with a step-up | yes | M | L |

**Jobs dashboard**

| Address | Title | Ck | Size | Value |
|---|---|---|---|---|
| `how-to/give-read-only-access` | Give read-only access to the jobs dashboard | yes | M | M |
| `how-to/retry-failed-jobs-from-the-dashboard` | Retry failed jobs from the jobs dashboard | no | M | M |
| `how-to/link-to-a-job` | Link straight to a job in the jobs dashboard | yes | S | L |
| `how-to/manage-workers-from-the-dashboard` | Pause and stop workers from the jobs dashboard | no | M | L |
| `how-to/try-the-dashboard-with-demo-data` | Try the jobs dashboard with demo data | yes | M | L |

**Deploy**

| Address | Title | Ck | Size | Value |
|---|---|---|---|---|
| `how-to/serve-a-dashboard-behind-a-proxy` | Serve a dashboard behind a proxy or prefix | yes | M | M |
| `how-to/serve-the-dashboard-on-another-origin` | Serve the jobs dashboard on another origin | yes | M | M |

**Look and language**

| Address | Title | Ck | Size | Value |
|---|---|---|---|---|
| `how-to/add-your-logo` | Add your logo to a @bunnery/ui dashboard | yes | S | M |
| `how-to/machine-translate-a-dashboard` | Machine-translate a dashboard into any language | yes | M | M |
| `how-to/hide-dashboard-sections` | Hide sections of a @bunnery/ui dashboard | yes | S | L |
| `how-to/restyle-a-dashboard` | Restyle a dashboard with your own stylesheet | yes | S | L |
| `how-to/show-a-dashboard-right-to-left` | Show a dashboard right to left in Arabic | no | S | L |

**Test**

| Address | Title | Ck | Size | Value |
|---|---|---|---|---|
| `how-to/test-a-dashboard` | Test a @bunnery/ui dashboard with bun test | yes | S | M |

**In your own page**

| Address | Title | Ck | Size | Value |
|---|---|---|---|---|
| `how-to/idle-timeout-in-react` | Add an idle timeout to a React app | no | M | **H** |
| `how-to/jobs-console-in-react` | Render the jobs dashboard as a React component | no | M | **H** |
| `how-to/mount-a-dashboard-in-your-page` | Show the jobs dashboard inside your admin page | no | M | **H** |
| `how-to/idle-timeout-over-your-app` | Sign out idle users of your own admin app | no | M | M |
| `how-to/security-console-in-react` | Render the security dashboard in React | no | M | M |
| `how-to/send-dashboard-calls-through-your-fetch` | Send a dashboard's API calls through your fetch | no | M | M |
| `how-to/build-your-menu-from-dashboard-sections` | Build your menu from a dashboard's sections | yes | S | L |

**Docs viewer**

| Address | Title | Ck | Size | Value |
|---|---|---|---|---|
| `how-to/serve-api-docs-without-a-cdn` | Serve API docs without a CDN in Bun | yes | S | M |
| `how-to/show-an-asyncapi-document` | Show an AsyncAPI document in your Bun app | yes | S | M |
| `how-to/api-reference-in-your-react-app` | Show an API reference inside your React app | no | M | L |

**Sign-in pages**

| Address | Title | Ck | Size | Value |
|---|---|---|---|---|
| `how-to/add-a-captcha-to-sign-in` | Add Turnstile or reCAPTCHA to sign-in pages | no | M | **H** |
| `how-to/add-google-and-github-sign-in` | Add Google and GitHub sign-in buttons | yes | S | **H** |
| `how-to/add-two-factor-sign-in` | Add two-factor sign-in with an authenticator | no | M | **H** |
| `how-to/sign-in-with-a-magic-link` | Sign in with a magic link in Bun | yes | M | **H** |
| `how-to/let-people-manage-their-account` | Let people manage their account and devices | no | M | M |
| `how-to/turn-off-public-sign-up` | Turn off public sign-up on your sign-in pages | yes | S | M |
| `how-to/mount-the-sign-in-pages` | Mount the sign-in pages in any web page | no | M | L |

### /contract/ (9 pages)

**One idea at a time**

| Address | Title | Ck | Size | Value |
|---|---|---|---|---|
| `channel-contracts` | Type WebSocket messages for server and browser | yes | M | **H** |

**How to**

| Address | Title | Ck | Size | Value |
|---|---|---|---|---|
| `how-to/check-messages-on-any-transport` | Validate messages on any transport in Bun | yes | M | M |
| `how-to/check-worker-messages` | Check messages between threads in Bun | yes | S | M |
| `how-to/hide-values-in-errors` | Keep user data out of validation errors | yes | S | M |
| `how-to/send-failures-to-telemetry` | Send contract failures to your error tracker | yes | S | M |
| `how-to/combine-contracts` | Combine and describe contracts in Bun | yes | S | L |
| `how-to/use-arktype` | Write a @bunnery/contract contract with arktype | yes | S | L |
| `how-to/use-yup` | Check messages with yup's async schemas | yes | S | L |

**With other packages**

| Address | Title | Ck | Size | Value |
|---|---|---|---|---|
| `how-to/check-job-data` | Check background job data with a contract | yes | S | M |
