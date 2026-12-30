# CLAUDE.md

Project knowledge for Claude Code and contributors. Auto-loaded each session.

## What this repo is

bunnery (`github.com/bunnery/bunnery`; the checkout is the `bunnery` folder
and its worktrees `../bunnery-<purpose>`) is a Bun-first monorepo (Bun workspaces +
lerna + nx) with fourteen published packages under `packages/`, all in the
`@bunnery` scope since 4.0.0 ("The bunnery rename" below maps their 3.x
names):

- **`@bunnery/common`** — an Express-like HTTP layer for `Bun.serve`:
  `BunRequest`, `BunResponse`, `BunRouter` (its own router; `@routejs/router`'s API and path forms kept),
  `BunHttpAdapter`, `BunWebSocket`, and a multipart upload system
  (`lib/multipart/`).
- **`@bunnery/contract`** — @bunnery/common's contract core
  (`defineTransport`, the guards, `describeContract`, channel contracts),
  extracted with no dependency and browser-safe (typed-client PR-K);
  @bunnery/common depends on it and re-exports it as `./contract` unchanged.
- **`@bunnery/nest`** — a NestJS adapter built on @bunnery/common:
  `BunHttpAdapter` (extends NestJS `AbstractHttpAdapter`),
  `BunWebSocketAdapter`, file interceptors, decorators.
- **`@bunnery/jobs`** — background work on top of @bunnery/common's
  primitives: `BunRunner` (run a JS/TS file on a schedule or on demand, in a
  child process, a `Worker` or in-process), `BunQueue`/`BunQueueWorker` (a
  job queue across processes and services) and the per-service `BunJobs`
  context, over pluggable drivers (memory, file, Redis, SQL). Being
  assembled in phases — see its `README.md` for what has landed. Bun only;
  @bunnery/common, @bunnery/contract (`readError` and the JSON types) and
  @bunnery/sql are its runtime dependencies.
- **`@bunnery/ui`** — every browser UI, one subpath each:
  `/jobs` is a React management UI and API docs viewer for @bunnery/jobs'
  management API (`createJobsApi`), prebuilt into `dist/jobs/` and served by
  a `jobsUi()` router; @bunnery/jobs is an optional peer only `/jobs` needs.
  `/security` is the management UI of @bunnery/security's control plane
  (`createSecurityApi`), prebuilt into `dist/security/` and served by a
  `securityUi()` router; @bunnery/security is an optional peer only `/security`
  needs. `/docs` is a self-hosted viewer for one OpenAPI 3.1 or AsyncAPI 3.0
  document (`docsUi()`, under a strict self-only CSP), whose screens the jobs
  UI's docs section renders (`/docs/embed`) and whose bundle @bunnery/common's
  `docsRouter` `"self-hosted"` viewer serves (`/docs/hosted`; @bunnery/ui is an
  optional peer of @bunnery/common). It replaced `@kingsleyweb/bun-jobs-ui` (BU-2)
  and `@kingsleyweb/bun-api-docs-ui` (BU-3). See
  [@bunnery/ui](#bunneryui-the-browser-uis) below.
- **`@bunnery/client`** — the typed-client plan's HTTP client
  (PR-C1): `createClient` over a `"VERB /path"` route map; no runtime
  dependency, browser-safe.
- **`@bunnery/security`** — the request-defence engine of the
  [@bunnery/security plan](docs/plans/bun-security/README.md), being built in
  milestone M1: `createSecurity` decides each request locally from a
  compiled policy (client identity on @bunnery/common's trust-proxy foundation,
  service identity, the trust check, allow and deny lists over a CIDR trie,
  dry run, `explain()`); `./serve` wraps a plain `Bun.serve`; `./store` holds
  durable configuration (`memoryStore`, `sqliteStore`, `postgresStore`, the
  read-only `policyFile`) and `createSecurity` can follow a policy kept
  there; `./sealing` seals the store's secrets at rest with @bunnery/cache's
  `./encryption` envelope; `./analytics` holds the events and counters
  (the recorder, the event ring, redaction, rollups and retention); its
  conformance kit is `./testing`. Bun only; @bunnery/common, @bunnery/contract
  (`readError` and the JSON types), @bunnery/sql and @bunnery/signatures are its
  runtime dependencies.
- **`@bunnery/sql`** — the SQL layer @bunnery/jobs, @bunnery/cache and
  @bunnery/security share ([storage.md §4](docs/plans/bun-security/storage.md),
  PR-D0a): the four engines' dialects, table definitions rendered to DDL,
  the schema sync and collation guard, connection helpers, keyset cursors and
  a MongoDB index sync, one subpath per area. Extracted from @bunnery/jobs and
  @bunnery/cache. @bunnery/jobs runs on it since PR-D0b: its `SqlDialect` is @bunnery/sql's
  plus the claim members, its schema renderers, sync, cursors and collation
  guard are @bunnery/sql's re-exported, and its refusals go through the
  `configError` seam (`lib/drivers/sql/seam.ts`). @bunnery/cache runs on it
  since PR-D0c: its connection helpers are @bunnery/sql's through a `TypeError`
  seam (`lib/drivers/sql-seam.ts`), and its SQL drivers' `syncSchema()` is
  @bunnery/sql's sync over its tables as definitions (`lib/drivers/sql-schema.ts`),
  reported in its own `SchemaChange` shape (@bunnery/cache's runtime
  dependencies are @bunnery/common, @bunnery/contract and @bunnery/sql).
  Bun only; @bunnery/common is its one runtime dependency, `mongodb` an
  optional peer.
- **`@bunnery/auth`** — better-auth on bunnery
  ([plan](docs/plans/bun-auth/README.md)): the app's own `betterAuth()`
  instance (a required peer, `>=1.7.8 <2`) mounted on @bunnery/common by
  `mountAuth`/`authHandler` with the body handed over by `req.webRequest()`
  and the client's address in `x-bun-auth-client-ip`, or on a plain
  `Bun.serve` by `./serve`'s `withAuth`; `sessionMiddleware`,
  `requireSession` and `getAuthSession` put the session typed from the
  instance on the request. It never changes the app's better-auth
  configuration, only warns. Its other entries:
  - `./password`: `bunPassword`, better-auth's password hashing on
    `Bun.password`;
  - `./sql`: `bunSqlAdapter`, better-auth's database adapter on @bunnery/sql;
  - `./authorize` (and `/jobs`, `/security`, `/ui`): the `authorize`
    callbacks of `createJobsApi`, `createSecurityApi` and @bunnery/ui's UIs,
    decided from the session's roles and organisation memberships
    (`roleRules`);
  - `./client`: `createAuthClient`, a typed client for the app's
    better-auth routes on @bunnery/client (browser-safe);
  - `./security`: `authOperator` and `sessionStepUp` for
    `createSecurityApi` (its `factors` read by the session's `authFactors`,
    which the `sessionFactors()` better-auth plugin records), `stepUpHandler`
    (the JSON routes a step-up page calls, password then TOTP, without
    signing the tab out; `challenge` may be its page's URL as a string),
    `authSessions` (`createSecurityApi`'s `sessions`, the idle timeout's
    hooks: the session deleted by id and, with a request, its cookies
    cleared by better-auth's `/sign-out`; a lock opened with the password or
    a verified authenticator's code, checked on the session in process),
    `authSignInProfiles` (better-auth's sign-in routes
    under @bunnery/security's route profiles) and `authRateLimitStorage`
    (better-auth's limiter on @bunnery/cache).

  @bunnery/nest's `./auth` puts it on Nest. Bun only; @bunnery/common and
  @bunnery/contract (`readError` and the JSON types) are its runtime
  dependencies; @bunnery/security, @bunnery/sql, @bunnery/jobs, @bunnery/client and
  @bunnery/cache are optional peers, each needed only by the entry that names it.

- **`@bunnery/encryption`** — public-key encryption between a frontend and
  its API ([plan](docs/plans/encryption/README.md)), being built PR by PR:
  HPKE (RFC 9180) with two suites, MLKEM768-X25519 where the browser has ML-KEM
  and X25519 where it has not (the user's decision, 2026-12-17), the sender on WebCrypto in the browser-safe
  root entry (`createEncryptor`) and the receiver on `node:crypto` in
  `./server` (`createDecryptor`, the key ring, `encrypted()`,
  `generateEncryptionKeys`), plus the `bunnery-encryption keygen` command.
  Whole requests and their replies: `encryptedFetch` in the root entry, and
  `./http` (`encryptedRoute`, `publicKeys`, the replay stores) on
  @bunnery/common, an optional peer only that entry needs. `./client`
  (`encryptRoutes`) is a @bunnery/client middleware over `encryptedFetch`, for the
  routes the generated manifest marks `encrypted: true`: `encryptedRoute`
  carries `x-bunnery-encryption` under a symbol that @bunnery/common's
  `listRoutes()` reads, and `bun-client generate` carries it on. `./http` opens a request
  through `req.replaceBody()` and encrypts every answer, error answers
  included, through `res.addResponseTransform(t, { first: true, errors: true })`.
  What somebody on the way can change must not steer it: the method, the path,
  the query and the status are sealed and compared, `route.ts` refuses a
  message in the place its content does not belong and removes the request
  headers that shape a reply (`STEERING_HEADERS`), and a bodiless reply carries
  its sealed status in a header (`onTheWay.test.ts`). No
  dependency. `lib/format.ts` is the wire format, shared by both halves: a
  change to it is a new version byte, never an edit, since applications store
  these messages. Its tests hold both halves to the published vectors and to
  `@hpke/core`, the app importing `createEncryptor` alone to 7.5 kB, and a
  marker value to appearing nowhere on the wire, in the log or in an error
  (`leaks.test.ts`, in production mode, where @bunnery/common logs). Its replay
  stores are tested on @bunnery/cache's servers (`BUN_CACHE_TEST_*_URL`).
  - **On Nest** it is @bunnery/nest's `./encryption` (`EncryptionModule`,
    `@Encrypted()`, `@InjectDecryptor()`), a guard around `encryptedRoute()` and
    never a second implementation. Its promise stays pending after a refusal, so
    no exception filter can reshape the `code` the client acts on, and it writes
    `x-bunnery-encryption` as metadata on the controller's method, because Nest
    wraps what it registers.
  - **Channels** (`channelContract({ encrypted: true })`): `defineChannel` and
    `channel()` own the socket, and this package gives them the sealing through
    the internal `"~channel"` member, so neither imports it. Reading
    `meta.envelope` of an encrypted contract throws on purpose: a version from
    before encrypted channels reads it first, and stops there instead of sending
    plain text.
- **`@bunnery/i18n`** — messages in many languages for a Bun app and a
  browser ([plan](docs/plans/i18n/README.md)), new in 4.4.0 (built PR by
  PR, N0 to N9): the localisation core that #1236 and #1240 built in
  @bunnery/ui's kit (the ICU subset parser, the formatter, negotiation,
  direction, the `Intl` formatters, the checks, the type-level argument
  parser, the pseudo-locales), moved out so any app can use it, with
  `createI18n()` over it: async sources, machine translation of what a
  locale lacks (checked against the English, cached by its hash, limited and
  behind a circuit), `./http` (`i18nMiddleware`, `i18nRoutes`,
  `translateProblems`), `./react`, `./pseudo`, `./deepl`, `./llm`,
  `./testing` and the `bunnery-i18n` command. The root is browser-safe and
  has no dependency; @bunnery/common and React are optional peers, each
  needed only by the entry that names it. @bunnery/ui depends on it and
  keeps every public name: its kit's `lib/kit/browser/i18n/*` and
  `app/kit/i18n/*` re-export the package, so a UI's screens import from the
  kit unchanged. Its guards: `__tests__/entries.ts` is the table of public
  entries that `packaging.test.ts` and `browserSafety.test.ts` read, and a
  new `exports` key needs a row there.
- **`@bunnery/signatures`** — signed HTTP requests and proof of possession
  ([plan](docs/plans/mtls/partner-verification.md)), new in 4.4.0. The
  browser-safe root, on WebCrypto: RFC 9421 message signatures
  (`signRequest`, `signatureBase`, `parseSignatureInput`,
  `serializeSignatureInput`, over a strict RFC 8941 Structured Fields
  subset in `lib/structured.ts`), RFC 9449 `createDpopProof`, RFC 7523
  `createClientAssertion`, RFC 9530 `contentDigest`, RFC 7638
  `jwkThumbprint`. `./server`, synchronous `node:crypto`:
  `verifyRequestSignature` (its refusals are the `signature-*` codes, in a
  fixed order; the signature is checked before the body is hashed),
  `verifyContentDigest`, `verifyDpopProof`, `verifyClientAssertion`, and
  the replay stores (`memoryReplayStore`, which throws when full rather
  than evict, and `replayStore(cache)` on @bunnery/cache's `increment`).
  `./client`: `signRequests`, `dpop`, `withContentDigest`, middleware for
  @bunnery/client, an optional peer only that entry needs. No dependency.
  Shaped like @bunnery/encryption, and like @bunnery/i18n its guards read
  one table of entries (`__tests__/entries.ts`). Its tests hold it to RFC
  9421's own vectors (B.2.1, B.2.3, B.2.5, B.2.6: bases equal, the
  deterministic signatures reproduced, the RSA-PSS ones verified), RFC
  9449's Figures 5 and 13 (ES256 read as raw `r||s`, with node's default
  DER reading as the control), RFC 9530's and RFC 7638's, each with a
  control that must fail; `input.test.ts` fuzzes the `Signature-Input`
  reader with a printed seed (`SIGNATURES_FUZZ_SEED=<n>` reproduces one).
  `replayStore` is tested on @bunnery/cache's memory driver and on Redis
  (`BUN_CACHE_TEST_REDIS_URL`; unset, it skips visibly).
  @bunnery/security's `./partners` (partner verification) is built on it.
- **`@bunnery/create`** — `bun create bunnery`, new in 4.4.0
  ([plan](docs/plans/create-bunnery/README.md)), being built PR by PR: a
  command (`lib/cli.ts`, the bin `bunnery-create`) that scaffolds a new app
  on @bunnery/common (or NestJS) with @bunnery/security and a typed client
  wired in, and the optional packages by choice. Its root entry is the table
  of bases, modules and the core (`BASES`, `MODULES`, `CORE`). One runtime
  dependency, `@clack/prompts`, pinned exactly (the user's choice over native
  prompts, 2026-12-26), loaded only when it asks something. A tool, not a
  library a reader picks, but counted among the packages (the user's
  decision).
  - **The templates are real files** (`templates/shared`, `base-<base>`,
    `core/<part>`, later `modules/<module>`), type-checked in place by
    `templates/tsconfig.json` (`rootDirs` lays the core over the base). Code
    is copied as it is; only `// bunnery:imports|install|env` lines are
    filled, from each installer's snippets (`lib/installers/`), and
    `{{tokens}}` in the Markdown. `gitignore` and `bunfig` are stored
    without their names, which a tarball would lose (`bun pm pack` leaves out
    every `bunfig.toml`).
  - **Every option set is an app checked in the repo**: `scripts/sets.ts`
    lists them, and `__tests__/composedApps.test.ts` makes each beside the
    checkout (`../_scratch/bunnery/create-compose/`, with the repository's
    `node_modules` linked in) and runs its type check, lint, format check,
    tests and `check:client` against this checkout. Never in a gitignored
    folder of the repository: `bun fmt` skips what a `.gitignore` above it
    lists, so the format check there checked nothing. A new module adds its sets
    there. The typed client's map each set needs before its first install
    (`--no-install`) ships in `templates/client-maps/<key>.gen.ts`:
    `bun run gen:maps` rewrites them, and `bun run check:maps` fails while
    one is stale.
  - Its `test` script runs `./__tests__` only, so the templates' own tests
    are not run as the package's.
  - **The scaffold matrix** is `bun run matrix` (`scripts/matrix.ts`;
    `--set <key>`, `--all`): the real `bun create bunnery app --yes --no-git`
    (through the shim) from the local registry (`scripts/lib/registry.ts`,
    with `declarations: true`, so the app is checked against `dts/`), in
    `../_scratch/bunnery/create-matrix/<key>/` with a fresh home, then the
    app's scripts and a start on `PORT=0` (`GET /health` 200, exit within
    5 s of a SIGTERM), with planted type and lint errors as controls on the
    first set, where `bun create @bunnery` must also plan the same app.
    Heavy: through the wrapper.
  - **`create-bunnery`** (`packages/create-bunnery`) is the name
    `bun create bunnery` runs: a **command shim**, `lib/cli.ts` calling
    @bunnery/create's `main()`, released with it at the same version (the
    user's choice of both names, one a shim). A shim is a package whose
    manifest has a `bin` and no `exports` (`scripts/lib/shim.ts`), and the
    guards read that one rule: `scripts/publish.ts` asks it for no
    `prepack` and no `consumer-check.json`, the skill has no reference file
    for it (`build-skill.ts`, `skill.test.ts`), and `scripts/gate.ts` runs
    its suite with no consumer check. Give it `exports` and every check of a
    package applies again. Its test holds its answers equal to
    @bunnery/create's and its tarball to the pack guard.

Each package: `lib/` source, `__tests__/` (bun:test), a `bun check`
typecheck (`bun run check`), and `bun lint` plus `bun fmt --check` against
the root `bunfig.toml` (the [bun-lint-fmt](docs/plans/bun-lint-fmt/README.md)
gate since PR E). Bun runs the shipped `.ts`
source directly (`main` is `lib/index.ts`; no JS is emitted). All five
packages also ship built declarations in `dts/` and point `types` at them —
see [Packaging types](#packaging-types-declarations-ship-sources-ship-alongside).

There are two Bun floors (the user's decision, 2026-10-10). **Using** the
packages needs **Bun ≥ 1.4.2**: every package's `engines.bun` says so, and
each declares an optional `@types/bun >=1.4.2` peer so a consumer on older
types is warned instead of hitting opaque type errors. That floor matters
because @bunnery/jobs' Redis and SQL drivers use `RedisClient.eval`/`xadd`/… and
`sql.listen`, which 1.4.2 is the first `bun-types` release to declare.
**Developing** the repo needs **Bun ≥ 1.5.0** (the user's decision,
2026-12-19, the day after 1.5.0 shipped; it was 1.4.4 from 2026-10-17, for
`bun lint` and `bun fmt`): **`bun upgrade`**. The tests rely on Bun fixes
that shipped in 1.5.0 (`toBeNull` on a large DOM tree, `toMatchObject`
leaving the received value alone, `.rejects` on a promise that never
settles, CommonJS evaluation order, `idleTimeout`), so their workarounds
are gone; [`docs/bun-bugs/`](docs/bun-bugs/README.md) lists every fix. The
root `package.json` has `packageManager: bun@1.5.0` and `engines.bun
>=1.5.0`, and `scripts/typecheck.ts` refuses an older Bun. The machine runs
stable **1.5.0+9749a871a** since 2026-12-19 (`bun --revision`). **A later
release can change rule or format output**: a new finding or a reformatted
file after `bun upgrade` is that release's, and goes to the bun-lint-fmt
plan's lead with both revisions rather than being fixed in passing.
**Using** the packages still needs only 1.4.2, so **a workaround in shipped
code stays** until the users' floor reaches the release that fixed its bug,
even when the development Bun no longer needs it (the user's decision,
2026-12-19), and a security check stays even then. The packages take
`bun-types` and `@types/bun` from the root catalog, locked at 1.4.3 and
1.4.2, so their checks read declarations close to the users' floor, not the
development Bun's. On Bun 1.4.2, a package's `"check": "bun
check"` script runs itself forever (measured).

@bunnery/nest's `BunHttpAdapter.use/get/post/...` delegate to `this.instance`,
which is a @bunnery/common `BunRouter` — so routing/middleware behaviour lives in
@bunnery/common.

## Dev workflow

```bash
bun scripts/typecheck.ts   # every project in the repo — must be clean
                           # (same as `bun run check` or `bun check` at the root)
```

**Manual playground:** `bun playground/index.ts` serves @bunnery/jobs, its
management API and @bunnery/ui's jobs app on one adapter at
`http://localhost:4000/jobs`, with a simulation that keeps every screen
moving (`playground/README.md`). It also serves the security demo
(`playground/security.ts`, `mountSecurityDemo`): the security UI at
`/security` over a control plane at `/security-api`, three demo services
whose agents connect through the adapter's `fetch()`, and an attacker loop
that keeps every security screen moving (`PLAYGROUND_SECURITY_INTERVAL_MS`,
`0` seeds only); `bun run test:security` there is its test. It is a project of its own, like
`benchmarks/`: typechecked by `scripts/typecheck.ts`, linted with
`cd playground && bun run lint && bun run format:check && bun run check:client`
(the last is `bun-client generate --check` on its committed typed-client
files), and outside the workspaces.

Then, in each affected package directory:

```bash
bun run check              # bun check on the package's projects
bun run lint               # bun lint, type-aware — must have 0 errors (warnings do not fail it)
bun run format:check       # bun fmt --check — must be clean; `bun run format` formats
bun run test               # type-check the tests, then run them in parallel — must all pass
```

**Lint and format, since PR E of [bun-lint-fmt](docs/plans/bun-lint-fmt/README.md)
§7.** The gate is `bun run lint` (`bun lint`; in a `lint` script it is the
linter) and `bun run format:check` (`bun fmt --check`), two steps (Q6), in each
of the 33 directories with a `lint` script (the fourteen packages and the
`create-bunnery` shim, the thirteen
`examples/*` (`examples/docs` among them), `playground/`, `benchmarks/`, `site/`, `templates/compute-provider/` and
`tools/vscode-bun-lint/`), `bun run lint:scripts` and
`bun run format:check:scripts` from the root for `scripts/`, and
`bun run format:check` at the root for the whole repository. Both read the
root `bunfig.toml` (the template its own), found from the working directory
up; `[fmt]` skips Markdown (Q3), `docs/**` and the files tools write
(`bun-timings*.json`, `baselines/*.json`, `lerna.json`). ESLint and Prettier
are gone since PR F: no ESLint config and no Prettier anywhere. The one ESLint
package left is `eslint` itself, a root devDependency beside
`eslint-plugin-regexp` because it is that plugin's peer (Q1, Q14); `bun lint`
loads the plugin as a JavaScript plugin, and nothing runs `eslint`. A disable directive names the rule's
canonical name (`@typescript-eslint/…`, `n/…`). The editor is the in-repo
extension (`tools/vscode-bun-lint/`, its README says how to install it), which
`.vscode/` recommends and makes the formatter; the ESLint extension is off.
Two rules for `bun lint --fix`, which no directory may break:

- **The copied files are one file.** The fourteen `scripts/build-declarations.ts`
  and the fourteen `tsconfig.build.json` change together or not at all
  (`packages/common/__tests__/buildDeclarations.test.ts`): never let a
  per-package `--fix` edit one copy alone; make the same change to all fourteen, or
  revert it.
- **`@typescript-eslint/no-duplicate-type-constituents` is never autofixed.**
  Its fix deletes deliberate compile-time guards: unions of members that are
  `never` while two definitions agree (@bunnery/jobs' `lib/api/ws/events.ts` and
  `protocol.ts`, under a disable directive that says so). Fix by hand, or
  suppress with a reason.

**The strict-types ratchet** (the user's rules of 2026-12-27,
[plan](docs/plans/strict-types/README.md)). In shipped code (every package's
`lib/` and @bunnery/ui's `app/`) there is no `any`, no type assertion (`as
const` is fine), no `@ts-ignore`/`@ts-expect-error`, no implicit `any` (the
five `no-unsafe-*` rules, errors there), and no `unknown` outside its allowed
places: a type guard's or reader's input (`read*`, `parse*`, `decode*`,
`validate*`, `check*`, `coerce*` returning a value), a caught error or
rejection reason, a rest-tuple constraint, inside a conditional or mapped
type, and an untyped job's `TData`/`TResult`/`TArgs`/`TAdHocResult`/`TQueueData`/`TQueueResult`
default in @bunnery/jobs and @bunnery/nest. `scripts/strict-types.ts` is the one
definition; it writes the rules into `bunfig.toml`'s generated `strict-types
rules` block. What develop still has is `scripts/strict-types/known.json`
(per file, its counts by kind), which the generated `strict-types known` block
turns off for those files. Three rules:

- **It only shrinks.** A part that cleans files runs
  `bun scripts/strict-types.ts --write`, which lowers the counts, drops clean
  files and rewrites both blocks, and refuses to add a file or raise a count.
  New code is clean: fix a finding, never record it. After a rebase, run
  `--write` again rather than merging the lists by hand. `--seed` (records the
  tree as it is) is for a change to the rules alone.
- **A disable directive is a reviewed exception**: it names the rule, gives a
  reason after `--`, and is an entry of `scripts/strict-types/exceptions.json`
  (file, rule, count, reason). The vendored Standard Schema spec copies are
  the standing ones (the user's decision, Q4).
- **`bun run test:scripts` holds it** (`scripts/__tests__/strictTypes.test.ts`,
  about 15 s): the blocks match known.json, each listed file has exactly its
  counts (fewer fails too: lower it), an unlisted file has none, nothing grew
  against `origin/develop`, and every directive is an exception. `bun
  scripts/strict-types.ts` prints the same verdict; `--summary` the counts by
  package. consumer-check adds `LOOSE`: an `any`, or a disallowed `unknown`, in
  the declarations a spelling reaches whose source is not on those lists, or
  beyond `scripts/strict-types/declarations.json` (the inferred ones, by source
  file, exact and shrink-only; `LOOSE-STALE` when the declarations carry fewer).

**The one-time reformat** is its own commit, listed in `.git-blame-ignore-revs`;
run `git config blame.ignoreRevsFile .git-blame-ignore-revs` once per clone.
`bun scripts/reformat.ts` is how it was made (tracked files in `[fmt]`'s scope;
it verifies a second run changes nothing and the copies stay identical).
**To rebase a branch over it**, in three steps: `git rebase <reformat>^`
(resolve real conflicts by hand); then `git rebase <reformat>`, running
`bun scripts/reformat.ts --resolve` at each stop (it takes the replayed
commit's side of each conflicted file, formats it and stages it) and
`git rebase --continue`; then `git rebase origin/develop`. Finish with
`bun fmt --changed=origin/develop` if the branch added unformatted code.

<!-- rename-map:begin: the old names below are records; scripts/rename.ts and --check skip them -->

**The bunnery rename** ([plan](docs/plans/rename-bunnery/README.md)). From
4.0.0 the packages are `@bunnery/<x>`, in `packages/<x>`, with their examples
in `examples/<x>`. `bun scripts/rename.ts` made every change, one commit per
pass, each listed in `.git-blame-ignore-revs` under `# rename: --<pass>`.

| Until 3.5.0 | From 4.0.0 |
|---|---|
| `packages/bun-<x>` | `packages/<x>` |
| `examples/bun-<x>` (auth, cache, common, jobs, nest, security, ui) | `examples/<x>` |
| `@kingsleyweb/bun-<x>` (common, contract, nest, jobs, ui, cache, client, security, sql, auth) | `@bunnery/<x>`, subpaths kept |
| `@kingsleyweb/source`, the custom condition | `@bunnery/source` |
| `@kingsleyweb/bun-jobs-ui`, `@kingsleyweb/bun-api-docs-ui` (retired in 3.0.0-rc.1) | stay as written: `@bunnery/ui/jobs`, `@bunnery/ui/docs` |

**The naming rule.**

- **A package named in words is `@bunnery/jobs`**: READMEs, the site, error
  messages, code comments, this file.
- **Plain `jobs` is only a path or a commit scope**: `packages/jobs`,
  `feat(jobs)`.
- **`bun-jobs` stays only where code or stored data depend on it**: Redis key
  prefixes, table names, `x-bun-*` headers, Nest injection tokens and metadata
  keys, logger names, option values such as the `"bun-nest"` codec or
  `vendor: "bun-jobs"`, the `BUN_*` variables, the
  `bun-jobs-provider-<platform>` convention, and test strings. The
  `bun-client` command keeps its name. It also stays in records: plans (their
  paths and `@kingsleyweb/bun-<x>` names were rewritten, their prose was not),
  evidence, and `CHANGELOG.md` before 4.0.0.

`bun scripts/rename.ts --check` fails on an old scope spelling outside the
kept names and the records, on any `@bunnery/bun-`, on an old path, and on a
line `--prose` or `--messages` would still change (a whole `bun-<x>` in prose,
a `"bun-<x>: "` message prefix), since `.git-blame-ignore-revs` lists those
passes; `scripts/__tests__/rename.test.ts` runs it in `bun run test:scripts`.
A README's ``Formerly `@kingsleyweb/bun-<x>` (3.x and earlier).`` note is
a record.

**To rebase a branch over the rename**, in five steps. `<folders>` is the
commit `.git-blame-ignore-revs` lists under `# rename: --folders`.

1. `git rebase <folders>^`, resolving real conflicts by hand.
2. `git rebase <folders>`. Edits to moved files follow them. A new file in a
   moved folder stops once with `CONFLICT (file location)`: run
   `bun scripts/rename.ts --resolve`, then `git rebase --continue`.
3. `git rebase origin/develop`, running `bun scripts/rename.ts --resolve` at
   each stop, then `git rebase --continue`. It merges each conflicted file
   again with the rename applied to the branch's side and to their common
   ancestor, so develop's own edits survive; what still conflicts is left
   with markers, for a hand resolution.
4. `bun scripts/rename.ts` converts the lines the branch added (it runs the
   passes `.git-blame-ignore-revs` lists). Then run
   `bun scripts/rename.ts --check`, and commit as `chore: rename to @bunnery`.
5. In a fresh worktree, run `bun install`, check that
   `node_modules/@kingsleyweb` does not exist, and run the gate.

<!-- rename-map:end -->

**Tests run in parallel.** Each test suite's `test` script is
`bun test --check --parallel --timings=bun-timings.json` (`--check`: see
[Bun's checker, not tsc](#buns-checker-not-tsc)) — one worker process per
CPU core of the host (Bun's default for a bare `--parallel`, on 1.4.3), the slowest
files started first from the suite's committed `bun-timings.json`. The count follows the machine, so the same
script runs 16 workers on this 16-core host, 4 on a 4-core laptop and 32 on
a 32-core box (the user's decision, 2026-10-09: development moves between
devices). To pin one run, add the count: `bun run test --parallel=8` — a
later `--parallel=N` wins over the script's bare one. The heavy-run
wrapper decides how many heavy jobs share the machine, so a suite no
longer has to hold back for other sessions' runs (the user's decision,
2026-10-07). Measured serial against `bun run test` on this 16-core host:
@bunnery/common 7.2 s → 3.5 s, @bunnery/nest 3.4 s → 1.1 s, @bunnery/ui's jobs tests 136 s →
22–46 s at 16 workers, @bunnery/jobs with all five database URLs about 24 min →
391–445 s at 16 (458–498 s at its former 4). Every figure here was measured at 16 workers or fewer;
a bigger host runs more, untested. Each worker of a database-backed suite
holds its own connections (about 180 per server at 16), so the
`max_connections` `setup-databases.ts` sets scales with the cores too
(below): run it again on a new machine before the suites.
The flags are in the scripts because `bunfig.toml`'s `[test]` silently ignores
`parallel` and `timings` (Bun 1.4.3, measured); both exist from 1.4.2.
So plain `bun test` is still the one-process run, as is
`bun run test:serial` (which also checks types first).

- **`bun run test:timings`** re-measures and rewrites `bun-timings.json`. The
  file goes stale as tests are added, renamed or slowed: refresh it now and
  then, and commit it with the change that made it stale. Stale costs only
  scheduling — an entry for a deleted file is ignored, and a file with no
  entry runs **first**, not last. A malformed file (`{}`, a merge conflict)
  fails `bun run test`, and `--update-timings` merges rather than repairs, so
  the script (`scripts/test-timings.ts`) measures into a fresh file and
  replaces `bun-timings.json` only after a passing run, under the load guard
  ([The gate and its timings](#the-gate-and-its-timings)).
- **`--parallel` implies `--isolate`**, a fresh global per file, so it cannot
  catch one file leaking into another. `bun test --randomize --seed=N`
  (serial) is the check for that, with @bunnery/ui's `domLeak.test.ts`; keep
  them in any gate. **Vary the seeds from run to run and print them** (the
  user's decision, 2026-11-09): fixed seeds 1 and 2 let a bug in @bunnery/nest's
  `wsValidation` through, where 21 of 48 seeds failed and those two did not. A
  seed that fails is the reproduction, so quote it.
- **@bunnery/jobs' order check per PR is `bun run test:seeded`** (the user's
  decision, 2026-10-10). `scripts/test-seeded.ts` deals the test files into 4
  shards by a shuffle seeded with `--seed`, and runs each shard as one serial
  `bun test --randomize --seed=N ./file …` process, the four side by side,
  with the database URLs removed (the database suites skip visibly;
  `--with-databases` keeps them). So it takes an ordinary slot, not the whole
  machine — run it through the heavy-run wrapper with a ticket, like any
  full suite:
  `HEAVY_TICKET=<session>-seeded /tmp/claude-1000/bunnery-heavy-run.sh nice -n 10 timeout 2400 bun run test:seeded > <log> 2>&1`.
  Measured with seeds 1–3, 5m10s–6m20s at 1.1–1.9 cores, 5309 pass, 579
  skip, 0 fail each, against 21m36s for the same serial run unsharded and
  about 24 min serial with all five URLs. It type-checks once
  first (a bare `bun --check` in the package, about a second) and starts no shard when that
  fails. The seed is printed first when it was picked; `--seed N` reproduces
  a run, and the summary gives each shard's serial command. Each shard runs
  in its own process group, so SIGINT or SIGTERM stops everything the tests
  spawned too; a SIGKILL to the script does not reach the shards, so never
  stop it with `kill -9` or `timeout -k` (a plain `timeout N` sends SIGTERM).
  - **The shards are balanced by `bun-timings.seeded.json`**, per-file
    durations measured serially without the URLs (`bun-timings.json` is
    parallel with them, and predicted a serial shard poorly). Dealt
    round-robin, the shortest shard ended 3–5 minutes before the longest;
    balanced, within a minute. Refresh it like `bun-timings.json`, with
    `bun run test:seeded --update-timings`, and commit it with the change
    that made it stale. The heavy files (a quarter of a shard's share or
    more: three today) are placed first, each on a shard the seed picks among
    those it still fits on under the fair share, so two of them can share a
    shard but three never pile up. Measured on seed 7: before the refresh,
    two new untimed files dealt at the median put one shard at 7m24s against
    4m58s–5m17s; after it, 5m18s–6m28s.
  - **A shard sees only the leaks between its own files, and only when the
    leaking file runs first** — `--randomize` shuffles the file order too. At
    4 shards, simulated over 1000 seeds with the timings of 2026-10-11, two
    light files share a shard 0.32 of the time, so one seed catches a leak
    between them about one time in six (the right order is half of that); a
    heavy and a light file 0.17, about one in twelve. Of the three heavy
    files, `summon-shared-unit-xproc` and `summon-register-claim` share 0.33
    of the time, and `provider/testing/conformance` never shares with either
    (208 s plus either passes a shard's fair share of 334 s), so those two
    pairs are left to the merge-window run. A single serial run catches any
    pair one time in two. That is why the seed varies from run to run.
    The negative control: a planted leak between two files passed
    `bun run test` and failed the shard that held both (seed 4).
  - **The serial seeded run with all five URLs runs once per merge window**,
    not per PR: `HEAVY_EXCLUSIVE=1`, `bun test --randomize --seed=N` with the
    five `BUN_JOBS_TEST_*_URL`s set.
- **@bunnery/ui's order check is `bun run test:seeded`** too (2026-12-25),
  in place of its serial `--randomize` seeds: the same runner
  (`scripts/seeded-shards.ts`, which both packages' `scripts/test-seeded.ts`
  configure), 4 shards side by side, balanced by its
  `bun-timings.seeded.json`, after one type check of its three projects. A
  serial seed was one process at 0.3 cores for about 10 minutes; a sharded
  one took 4m08s at 1.6 cores (2026-12-25, load 14, shards 3m01s to 4m07s;
  before its seeded timings existed the shards spread from 2m27s to 5m16s).
  A 4-shard seed sees a given pair of files together about a third as often
  as one serial run, so a gate runs three seeds (`scripts/gate.ts`), each
  printed. The e2e files take part.
- **@bunnery/auth's order check is its own `bun run test:seeded`** too
  (`packages/auth/scripts/test-seeded.ts`): one serial `--randomize` run
  of every file except better-auth's adapter conformance kit
  (`__tests__/sql/conformance.*`), which then runs in file order, because the
  kit is order-dependent by design and fails shuffled on every engine (#926;
  asked upstream as better-auth/better-auth#13111). A plain
  `bun test --randomize` there fails on that kit, not on our code.
- **@bunnery/jobs runs one worker per core too**, with no cap (the user's
  decision, 2026-10-10): its database servers grow with the host instead.
  At about 11 connections per worker per server, a 64-core host opens about
  720, so `setup-databases.ts` scales `max_connections` with the cores
  (below); a server set up on a smaller machine needs the script run again.
  It ran 4 until 2026-10-10, when three
  rounds of load-proofing made it hold at 16: before them, 16 workers failed
  1–6 tests per run — the event contracts, `countDemand`, timing
  assertions, two fixture races — and two of the causes were real bugs (a
  worker's maintenance passes piling up until a Postgres pool stalled for a
  minute, and a limiter give-back lost to its own compare-and-set). The
  bar: three seeded runs at 16, exclusive, all five database URLs, 0
  failures. A test that starts failing at 16 is fixed, not answered by
  lowering the count.
- **@bunnery/ui runs one worker per core** (16 here): measured 2026-10-07 under the wrapper, as the jobs UI's tests,
  three runs, one beside a second heavy job (load peaking at 51): 1716 of
  1716 each time, in 22–46 s. Its earlier cap at 4 came from several
  unwrapped suites running at once (load 24–88), which the wrapper now
  prevents. Its serial `--randomize` seeds stay in the gate.
- **Heavy runs take a slot.** Several sessions share this machine, so a
  heavy job runs through `/tmp/claude-1000/bunnery-heavy-run.sh <command>`,
  installed from this repo's `scripts/heavy-run.sh` (below):
  two slots, the second open only while the 1-minute load is under the core
  count, so two heavy jobs run together on an idle machine and one at a time
  on a busy one. Slot 1 is the old single lock, `/tmp/claude-1000/bunnery-heavy.lock`,
  so a plain `flock` on it still counts. The command's exit status is passed
  through; giving up after `HEAVY_WAIT` (default 90 min) exits 75.
  - **Each job has a memory limit**, a third of the machine's RAM by default
    (`HEAVY_MEMORY=24G` sets it, `off` removes it): it runs in a systemd scope
    of its own, so a runaway process ends that job alone. A test on Bun 1.4.2
    grew to 49 GB on 2026-12-17, and the kernel killed the terminal with every
    session in it. "The job used more than its memory limit" in a log means
    just that: find what grew before raising the limit. A heavy or 1.4.2 run
    outside the wrapper takes the same limit by hand: `systemd-run --user
    --scope -q -p MemoryMax=8G -p MemorySwapMax=0 timeout 600 <command>`.
  - **@bunnery/jobs' full suite with database URLs runs alone**: `bun run test`
    and, once per merge window, its serial `--randomize` run. Prefix
    `HEAVY_EXCLUSIVE=1`. It shares five servers and asserts on durations.
    The per-PR `bun run test:seeded` removes the URLs and takes an ordinary
    slot (the user's decision, 2026-10-10).
  - **Heavy:** full suites, every @bunnery/ui test (they drive the DOM and
    Chrome), the @bunnery/jobs and @bunnery/ui `run-all.ts`, `check-types.ts`,
    benches, and repeat, concurrent-copy and load loops.
  - **Not heavy, run directly:** lint and format checks in any directory (`bun lint`, `bun fmt --check`),
    `bun scripts/typecheck.ts`, `bun scripts/consumer-check.ts`, and every
    **targeted** test run in any package except @bunnery/ui — named files,
    directories or filters, with or without database URLs
    (`bun test __tests__/summon __tests__/api`, `bun test summon provider`);
    the @bunnery/common and @bunnery/nest suites and `run-all.ts` (seconds each), single
    examples and the template's test. (The user's rulings of 2026-10-07.)
  - **Waiting costs nothing, so never poll for it.** Waiters block in the
    kernel on a turnstile lock, and only the head of the line tries the
    slots. Start a heavy job with the Bash tool's `run_in_background` and a
    ticket, then stop: the completion notification says when it ended. No
    `sleep`, polling, `tail` or "still waiting" turns, in agents above all.
    ```bash
    HEAVY_TICKET=<session>-<task> /tmp/claude-1000/bunnery-heavy-run.sh \
      timeout 2400 bun run-all.ts > <log> 2>&1
    ```
  - **A ticket survives a usage limit.** Re-issuing the same command with
    the same `HEAVY_TICKET` attaches to the job still queued or running and
    exits with its status, or returns the recorded status at once if it has
    finished (`HEAVY_RERUN=1` runs it again). A ticket whose job died is free
    at once, and the next call runs it. **So after a rebase or any code
    change, use a new ticket** (or `HEAVY_RERUN=1`): the old one returns the
    old tree's status and runs nothing, and the wrapper says only "ticket X
    finished with exit 0". Check that a log holds real test output before
    quoting it.
  - **Never wait with `while pgrep -f "<string>"`** in a Bash call: the
    loop's own `bash -c` command line contains the string, so it never ends
    (one ran 17 hours, 2026-10-29). Wait for the notification, or on a PID
    (`while kill -0 <pid>`).
  - **Exclusive jobs cannot starve ordinary ones:** once one exclusive job has
    started since the last ordinary one, the next steps back while ordinary
    jobs wait, so the two kinds alternate.
  - **The wrapper decides from each job's history** (`HEAVY_MODE=auto`, the
    default since 2026-10-07): the median wall time and cores of the last 10
    successful runs of the job's key. No history, or none with CPU recorded:
    a slot. Median cores at or above `HEAVY_EXCLUSIVE_CORES` (75% of the
    cores): exclusive. Median under `HEAVY_DIRECT_SECONDS` (60) and under
    `HEAVY_DIRECT_CORES` (2): it runs at once, holding no slot, except while
    an exclusive job is waiting or running, when it takes a slot and so waits
    for that job to end (`auto → slot (…: direct by history, but an exclusive
    job is waiting or running)`; a short 1.9-core site build inside an
    exclusive bench run skewed it, 2026-12-26). Otherwise a
    slot, or at once when no slot is free but it fits: the 1-minute load,
    plus the cores of jobs started in the last minute (the load does not show
    them yet), plus its own median cores is under `HEAVY_MAX_LOAD`, and no
    exclusive job is waiting or running. `HEAVY_EXCLUSIVE=1` and an explicit
    `HEAVY_MODE` (`slot`, `exclusive`, `direct`) always win. CPU history
    cannot see the five database servers, so the @bunnery/jobs DB suite is still
    marked `HEAVY_EXCLUSIVE=1` by hand. A job run at once keeps its ticket,
    records its history and is listed. The wrapper says what it decided on
    stderr as it starts: `bunnery-heavy-run: auto → slot (median 6m10s, 3.2
    cores, n=4)`.
  - `/tmp/claude-1000/bunnery-heavy-queue.sh` lists every job holding or
    waiting for a slot: its state, how long it has waited, an **EST** of its
    run, its session and ticket. The state is the phase each wrapper records
    for itself (in line, head of the line, stepping back, for the reserve, for
    slots, attached, RUNNING, `RUNNING (direct)` with no slot), then how it
    runs: `[auto→slot]`, `[auto→direct]`, `[auto→exclusive]`, or the mode the
    caller set. EST is the median of the last 10 successful
    runs of the same kind of job and the median cores they used,
    `~6m10s, 3.2 cores (n=4)`, plus `~2m left` or
    `overrun +1m` for a running one, or `unknown` with no history. It comes
    from `/tmp/claude-1000/bunnery-heavy-history.tsv`, one line per finished
    job (epoch, key, seconds, exit status, then CPU seconds of the job's
    process tree, cores, the load at start and at end, where it ran and the
    mode asked; lines from before 2026-10-07 have the first four, and still
    count for EST); the key is the directory relative
    to its git top level, the command without what does not change how long
    it takes (a leading `timeout N` or `nice`, and `--seed`/`--randomize`
    and output paths such as `--log-dir <path>` anywhere, so every seed of a
    suite shares one estimate, wherever it logs; older history
    lines are read the same way), and `[exclusive]` and `EXAMPLE_DRIVER` when
    set, so a run in any worktree counts (`bunnery-heavy-run.sh --key
    <command>` prints it). The queue's COMMAND column is the whole command
    line, quoted so it can be pasted back. Session names
    come from `/tmp/claude-1000/bunnery-sessions`.
  - **The source is the repo**: `scripts/heavy-run.sh` and
    `scripts/heavy-queue.sh`, tested by `scripts/__tests__/heavy-run.test.ts`.
    `bun scripts/install-heavy-run.ts` installs them into `/tmp/claude-1000`
    (`--dry-run` for the plan, `--dir` elsewhere): an atomic rename, so a
    running job keeps the copy it started with, and the replaced wrapper
    stays as `bunnery-heavy-run.prev.sh`. Run it after any change to those
    scripts, once merged, and again after a reboot clears `/tmp`. Never edit
    the installed copies.
  - **The old names still work.** Until the checkout was renamed, everything
    above was `bun-node-heavy*` (and `bun-node-sessions`). The install makes
    `bun-node-heavy-run.sh` and `bun-node-heavy-queue.sh` shims that run the
    new scripts. While a wrapper started under the old name still runs, it
    links each new state name to the old file (one inode, so slot 1 is one
    lock for both), and once none runs it moves the old files to the new
    names, the history and tickets with them; it says `still run` and the
    pids until then, and a later install finishes the move.
  - Wrap the heavy command, not a script that also installs or sleeps, and
    give it a `timeout`. Never `flock -o` on these locks: on this machine it
    drops the lock while the command runs.
  - The single lock this replaced queued 14 jobs for up to 40 minutes at a
    load of about 6 on 16 cores — seconds-long runs waiting behind long ones.

**Running the examples.** Each `examples/*/run-all.ts` is a few lines of
configuration over one runner, `scripts/examples-runner.ts` (its width, its
`RUN_ALONE` list, what to skip), and runs four examples at a time (two in
`examples/ui/jobs`, where each drives Chrome; one in `examples/ui/auth` and
`examples/ui/security`). `--jobs N` or `EXAMPLE_JOBS=N` changes the width;
`--serial` restores one-at-a-time. Measured on `examples/jobs`: 220 s serial
against 146 s pooled on one backend. `--phase pooled` runs the pool alone and
`--phase alone` the `RUN_ALONE` examples alone (the gate runs every
directory's pool side by side, then the alone examples last); without it a
run is both. The pool starts the examples with no entry in the directory's
`example-timings.json` first, then the rest longest first, as `bun test
--parallel` does; `--update-timings` merges each passing example's time into
it (a skipped or failed one is not recorded, a removed file's entry is
dropped). A `RUN_ALONE` entry for a file that no longer exists exits 2.

A handful of examples are held back and run alone afterwards, listed in
`RUN_ALONE` in the runner. The bar for that list is that the example **asserts
on a duration** — a sweep cadence, a lock expiry, a blocking read's wake budget
— not merely that it is slow: starved of CPU those read as broken. Being slow
is what `example-timings.json` is for, which only reorders. Measured the other way too:
running several **backends** at once, rather than several examples, gave 5
failures across 8 backends, always in those files. So the backends stay serial.

**How much to run for one change.** The affected examples on memory plus one
server, which is seconds to a minute, and the full 8-backend sweep once per
merge window rather than per change — the peers' change reports name the areas
they touch. Do not try to select the affected examples mechanically: matching a
diff's identifiers against the examples selects nearly all of them, because
ordinary names appear everywhere.

`EXAMPLE_DRIVER` chooses the backend and defaults to `memory`. A URL variable
alone does nothing, so `EXAMPLE_MYSQL_URL=… bun run-all.ts` is a memory run that
looks like a MySQL one.

**examples/cache** reads the same URL names but needs no driver variable:
`04-drivers/sql.ts` runs on each SQL engine whose `EXAMPLE_POSTGRES_URL`,
`EXAMPLE_MYSQL_URL` or `EXAMPLE_MARIADB_URL` is set, names the ones it skipped,
and skips visibly with none (a set but unreachable URL fails). @bunnery/cache's own
suites read `BUN_CACHE_TEST_POSTGRES_URL`, `…_MYSQL_URL` and `…_MARIADB_URL`
(database `bun_cache_test`; `bun scripts/setup-databases.ts --print-env`
prints them), falling back to the `BUN_JOBS_TEST_*_URL`s. Its benchmarks
(`packages/cache/bench`) read
`BUN_CACHE_BENCH_{REDIS,POSTGRES,MYSQL,MARIADB,MONGODB}_URL`: database
`bun_cache_bench` on the same servers and user (Redis database 12; MongoDB
creates its own on the first write), which `setup-databases.ts` creates and
grants the same way, never the suites' database. Its MongoDB suite
runs a second time on `BUN_CACHE_TEST_MONGODB_RS_URL`, a single-node replica
set (`rs0`) that `setup-databases.ts` runs as its own docker container,
`bun-cache-mongodb-rs`, on 27018 (always docker, even without `--docker`;
`mongo:7`, test commands on): that is where the change-stream bus and its
resume and gap cases run, since the standalone server on 27017 refuses change
streams. The variable has no @bunnery/jobs fallback. Its S3 suite reads
`BUN_CACHE_TEST_S3_URL`, falling back to `BUN_JOBS_TEST_S3_URL`. Its Azure
Blob Storage suite reads `BUN_CACHE_TEST_AZURE_URL` (no @bunnery/jobs fallback):
Azurite, which `setup-databases.ts` runs as its own docker container,
`bun-cache-azurite`, on 10000 (always docker; the blob service only, with its
`bun-cache-test` blob container), in the driver's `azure://` form with
Azurite's published development account and key.
Its Entra ID lane (`azure-auth.test.ts`) reads `BUN_CACHE_TEST_AZURE_OAUTH_URL`:
a second Azurite, `bun-cache-azurite-oauth`, on 10100 (always docker; HTTPS
with `--oauth basic`, which checks a token's claims, not its signature; the
URL has no `scheme`, so the driver speaks HTTPS). `setup-databases.ts
--only=azure-oauth` makes its self-signed certificate once with `openssl` in
`../_scratch/bunnery/test-certs/azure-oauth/certs`, beside the checkout (`BUN_NODE_TEST_CERTS` moves it;
outside the repository, and not under a dot-directory, which snap Docker cannot
read; never commit it), creates the container with `docker create`, copies the
directory in with `tar | docker cp -` and starts it. An existing container is
only started, so its certificate is never replaced. The suite does not trust
the certificate: its fetch passes Bun's `tls: { rejectUnauthorized: false }`
for that host alone, as the script's own checks do; no
`NODE_TLS_REJECT_UNAUTHORIZED` and no CA option. Unset, the lane skips visibly.
`BUN_CACHE_TEST_UPSTASH_REDIS_URL` is an **opt-in** lane
(`__tests__/drivers/upstash.test.ts`): the Redis driver's kit and tests
against a managed Upstash database over `rediss://`. It is a credential:
export it for one run, never write it into a file in the repository, and
redact it from any log kept. Each run is billed (about two minutes and
2,400 commands), so it is run deliberately, not in every gate; unset, the
lane skips visibly.

**A sweep needs the URLs as well as the driver, on every backend including
`memory`.** Three examples name a server of their own whatever `EXAMPLE_DRIVER`
says — `08-drivers/postgres-and-mysql.ts`, `08-drivers/redis.ts` and
`08-drivers/mongodb.ts` — so with none exported **those three sit out** and
the run reads three short of the total. Each says which variable it wants, so
nothing is hidden; the trap is that the count is stable across runs *because*
the same three sit out, and a stable count reads like coverage. One more sits
out partly: `10-options/driver-options.ts` covers the MongoDB options only with
`EXAMPLE_MONGODB_URL` set, and passes either way. Export all five
and every example runs on each of the eight backends. `bun scripts/setup-databases.ts
--dry-run` prints the URLs, which is where to take them from rather than
writing them out: **MariaDB is 3306 and MySQL 3307**, the reverse of the
obvious guess, because the two conflict on 3306 so MySQL runs as a container
on 3307.

So quote what **ran**, not what was green: "68 passed, 3 skipped" and
"examples/jobs is green" are both true, and together they imply a coverage
of the driver-backed paths that neither supports. And before concluding a URL is
broken, read what `setup-databases.ts` below says about MySQL — probing one by
hand tests a constructor these examples never use, and it looks broken when it
is not.

The repo's own tooling in the root `scripts/` (`typecheck.ts`,
`setup-databases.ts`, `consumer-check.ts`, `nest-matrix.ts`,
`better-auth-matrix.ts`, `reformat.ts`, `aot-explain.ts`, `docsSync.ts`,
`lib/registry.ts` (the local npm registry of this checkout's packages that
the site's `bun run pages` and @bunnery/create's scaffold matrix install from),
the release's `publish.ts`, `pack-guard.ts` and `changelog.ts`, and the heavy-run
wrapper `heavy-run.sh`, `heavy-queue.sh` and `install-heavy-run.ts`) belongs to
no package, so it has its own lint config and its own tests; after touching one,
check it, from the root:

```bash
bun run lint:scripts          # cd scripts && bun lint — 0 errors
bun run format:check:scripts  # cd scripts && bun fmt --check
bun run test:scripts          # scripts/__tests__/
```

It is the packages' config except that `no-console` and
`n/no-top-level-await` are off: every file there is a CLI entry point, whose
output is its product. A script a test needs to reach exports what the test
calls and starts only under `if (import.meta.main)`, so importing it runs
nothing — `consumer-check.ts` is the first, for its leak scanner.

That scanner reads a declaration's imports with `ts.preProcessFile`, not a
regex: tsc copies JSDoc into `dts/`, so prose containing `from "…"` read as an
import of a package with that sentence for a name, and the check exited 1 on a
clean package. A guard that fires on prose gets routed around, so the fix went
in the scanner rather than the comment.

**Lint the whole package, not `lib __tests__`.** That narrower scope was what
the workflow said for a long time, and it had the same blind spot the
`tsconfig` `include` did: it reported zero errors while `bunx eslint .` found
thirteen, in READMEs, benchmark code and `package.json`. The editor lints
everything, so the errors were visible there and nowhere else.

@bunnery/jobs' integration suites need database servers, and skip (visibly) when
their URL is **unset**. A URL that is **set but unreachable fails** the suite,
naming the backend and the connection error (`reportUnreachable` in
`__tests__/helpers/backends.ts`) — a set variable is a claim of coverage, and
the two used to be the same bit, so a broken URL reported a clean pass for an
engine nothing had touched. `examples/**` already behaved this way; the test
suites now match it.

`bun scripts/setup-databases.ts` provides the servers — system packages by
default, `--docker` for containers, `--dry-run` to see the plan first. It never
reinstalls an existing server and configures one only when a connection with
the expected credentials fails. That check connects **the way the suites do**,
which for MySQL means taking `allowPublicKeyRetrieval` out of the URL and
passing it as a `SQL` option: **Bun honours it as an option and ignores it in a
URL**, so `new SQL(url)` on the configured MySQL URL fails with
`ERR_MYSQL_PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED` (on a cold auth cache; once a
full login is cached, Bun 1.4.4's fast-auth lets it through) while the driver
connects fine. Probing that URL by hand is therefore misleading either way: it
looks broken and is not, or works only because an earlier login warmed the
cache.
It also raises MariaDB's and MySQL's `max_connections` to at least
`MAX_CONNECTIONS` (1000; `--max-connections=N` overrides it) and Postgres's to
`POSTGRES_MAX_CONNECTIONS` (700; `--postgres-max-connections=N`), and never
lowers one, because one 16-worker `bun test --parallel` run peaks at about 180
connections per server against their defaults of 151 and 100. Those are the
figures for 16 cores (`BASELINE_CORES`): the suites run a worker per core, so
on a bigger host the defaults scale in proportion (`connectionsForCores`: 64
cores → 4000 and 2800), never below them on a smaller one, and never past
the servers' ceilings. `--help` prints the value for the host it runs on. Postgres's
`ALTER SYSTEM` applies only on a restart, which drops open connections, so
the script prints the restart command and restarts only with
`--restart-postgres`.

**A container keeps the settings it was created with.** Its server arguments
(`--max-connections`, Postgres's `-c max_connections`) and `--ulimit nofile`
are fixed by `docker run`, so a container made before one of them existed
lacks it; a live raise (`SET PERSIST` on MySQL, `SET GLOBAL` on MariaDB, lost
on a restart) only papers over that. The script reports such a container, and
**`--recreate`** fixes it for good, keeping the data: `docker stop`, `docker
rename <name> <name>-prev`, `docker run` the spec under the old name with
`--volumes-from <name>-prev`, wait for the credentials, check the setting
(`SELECT @@GLOBAL.max_connections`) and that every database that connected
before still does, and only then `docker rm <name>-prev` (never `-v`). Any
failure rolls back: the new container is removed (by id, never the old one),
`-prev` is renamed back and started. It never pins less than the server has
now, refuses while a `<name>-prev` exists, and does not recreate `azure-oauth`
(its certificate is not on a volume) or a container on another image. It
restarts the server, so run it when no suite is using it, `--dry-run` first:
`bun scripts/setup-databases.ts --only=mysql --recreate --dry-run`. A
Postgres container with no pin is not behind (`ALTER SYSTEM` persists); one
pinned below the target is.

After changing @bunnery/common, also run @bunnery/nest's and @bunnery/jobs' checks (both
depend on @bunnery/common). There may be a
couple of intentional `no-console` *warnings* (error logging in catch
blocks with no logger in scope); warnings do not fail lint.

`packages/jobs/bench/` is a **separate, unpublished package** with its own
`package.json`, lockfile and `node_modules` (the same shape as the root
`benchmarks/`, and excluded from the root `workspaces` list). It holds the
third-party comparators — BullMQ, bee-queue, node-resque, pg-boss,
graphile-worker, Agenda, Bree and the cron timers — so none of them reach a
published package's dependency tree. `scripts/typecheck.ts` and
@bunnery/jobs' `bun run lint` both cover it.

It benchmarks against its own databases (`bun_jobs_bench`, Redis database 14),
never the test suite's, so the two can never disturb each other.

`packages/common/bench/` has the same shape: its own `package.json`,
`bun.lock` and `node_modules`, and it is not in `workspaces`. It declares the
XML benchmark's comparators, `fast-xml-parser` and `htmlparser2`. Before this
package existed nothing declared them, and its typecheck passed only where an
old install had left them in the root `node_modules`.

`packages/cache/bench/` is the third (plan `docs/plans/bun-cache/` §14.3,
§15): its own `package.json`, `bun.lock` and `node_modules`, not in
`workspaces`. It holds the cache comparators, pinned exactly — cache-manager
and Keyv with Keyv's stores, lru-cache, BentoCache, cacheable — and the Keyv
compatibility harness (`bun run compat` there). It sets
`trustedDependencies: []`, so no install script runs. Its databases are
`bun_cache_bench` and Redis database 12, which `setup-databases.ts` provides
(`--print-env` names `BUN_CACHE_BENCH_*_URL`). `bun cache.ts --compare` is
its guard, against `baselines/cache.json`.
`scripts/typecheck.ts` and @bunnery/cache's `bun run lint` both cover it.

Run `bun install --frozen-lockfile` in each of the four bench directories
(`packages/common/bench`, `packages/jobs/bench`,
`packages/cache/bench`, `benchmarks/`), in `benchmarks/bunavel/` (the bunavel
benchmark target, a package of its own for its standard decorators), in
`benchmarks/hyper/` (the Hyper target: its framework vendored and pinned by
`hyper.lock.json`, which `benchmarks/__tests__/hyperLock.test.ts` checks;
the install is its `@types/bun`), in
`templates/compute-provider/` (below), in `site/` (the documentation site), in
`packages/jobs/e2e/workerd/` (the Cloudflare adapter's smoke test: miniflare
5.20261217.1, pinned exactly, `trustedDependencies: []` because workerd's
binary arrives as an optional dependency and its postinstall is not needed;
`bun run smoke` there runs the executor in workerd on a loopback port the OS
picks and holds it to `conformRemoteExecutor`, with a wrong-secret control;
unpublished, outside `workspaces`), in
`packages/jobs/e2e/adapter-types/` (the runtime adapters assigned where each
platform's own published types take a handler: `@cloudflare/workers-types`
5.20261223.1, `@types/aws-lambda` 8.10.166 and `@azure/functions` 4.17.1,
pinned exactly, `trustedDependencies: []`; checked by `scripts/typecheck.ts`,
nothing runs), in
`packages/jobs/e2e/deno/` (the executor on Deno: the npm `deno` package
2.9.10, pinned exactly, `trustedDependencies: []`; its postinstall is
blocked and not needed, since `node_modules/.bin/deno`, a Node script, links
the platform package's binary in on its first run; `bun run smoke` serves
`createHttpHandler()` with `Deno.serve` and holds it to
`conformRemoteExecutor`, with a wrong-secret control), in
`tools/vscode-bun-lint/` (the editor extension, for `@types/vscode`), in
`examples/docs/client/how-to/bundle-arktype-schemas/` (a guide's files, a
project of their own: arktype 3 and the `@ark/aot` that pins it, beside the
repo's arktype 2; `examples/docs/tsconfig.json` leaves it out), in
`examples/docs/contract/how-to/use-arktype/` (a guide's files on arktype 3,
left out the same way), in
`examples/docs/client/how-to/keep-data-across-reloads/` (a guide's files:
`fake-indexeddb`, an IndexedDB in memory, since Bun has none) and in
`examples/docs/move-from/` (the "Move from another library" guides' files, a
project of its own for the libraries a reader moves from, such as
cache-manager and Keyv; left out the same way), before `scripts/typecheck.ts`, or their
projects fail on missing modules. **`bun scripts/gate.ts` does this itself**:
before any check it installs, frozen, every directory with a `bun.lock` of its
own that git sees (tracked, or untracked and not ignored), outside the root and
`docs/` (`nestedLockProjects`, tested in `scripts/__tests__/gate.test.ts`), so
a new nested project needs no list edit there; `--dry-run` prints them. By
hand, in a fresh worktree:
`git ls-files -co --exclude-standard -- '*bun.lock' | grep -v -e '^bun.lock$' -e '^docs/' | xargs -n1 dirname | while read -r d; do (cd "$d" && bun install --frozen-lockfile); done`.
**Frozen, not plain**: a plain `bun install`
re-resolves against the registry and rewrites the lock, so the gate checks
whatever was published that day. Measured 2026-10-17: on Bun 1.4.4-canary a
plain install in the template pulled `@types/busboy` 1.5.5 and strtok3 10.6.0
and turned `scripts/typecheck.ts` from 17/17 to 16/17; frozen stayed 17/17
(the canary fixes oven-sh/bun#44299, so the template's lock, recorded without
@bunnery/common's dependencies, no longer matches). Change a lock on purpose, in
its own commit.

`packages/jobs/e2e/live/` is the tier-3 lane, with no dependency and no
install, offline unless pointed at a network: `bun tier3.ts build|deploy|conform
<platform>` bundles the reference executor for Cloudflare, Lambda, Azure or a
container, prints its deploy commands (`--run` executes them, with real
credentials and real cost: never without the user's yes), and conforms the
deployed URL, writing `records/<platform>-<date>.json`; `bun network.ts
serve|probe` measures a real path (idle cut-offs, buffering, WebSocket
keepalive, h2c, datagram size, UDP loss). `bun tier3.ts selftest` and
`bun network.ts selftest` check both scripts on loopback, through platform
stand-ins and the kit's buffering and idle-cutting proxies, each with its
control.

**A frozen install does not prove the lock matches the manifests.** It fails
when the installed packages would change (one added, one removed, a version
changed), but passes a range edit that keeps every package at its locked
version: a loosened `dependencies` range, a widened or newly optional peer, a
moved dependency, a workspace's new `version`. That is Bun's documented
behaviour (its install docs; oven-sh/bun#50232, closed as intended), and
`npm ci` does the same. So after changing any range, peer or version in a
`package.json`, run a plain `bun install` at the root and commit `bun.lock`
with it. `scripts/__tests__/lockRanges.test.ts` (`bun run test:scripts`)
enforces it: every workspace's ranges, optional peers and version in
`bun.lock`, and the root's catalog, must equal its `package.json`'s.

**A pull can leave a stale nested copy** (oven-sh/bun#29793, open). With the
hoisted linker, when a workspace's `package.json` and `bun.lock` arrive
changed together (a `git pull`, a checkout of a merged PR), `bun install`
reports no changes and keeps the workspace's old nested copy of a dependency
the lock no longer lists, which then shadows the hoisted one (2026-10-20: a
nested `@nestjs/*` 11 under @bunnery/ui failed the typecheck after develop moved
to 12). Run `bun prune` after the install, or `rm -rf packages/<ws>/node_modules
&& bun install`. A fresh worktree is not affected.

### The gate and its timings

**`bun scripts/gate.ts` runs the whole pre-merge gate** from one list, through
the heavy-run wrapper, and ends with a table of every check: its kind, status,
wall time, cores and counts (tests passed and failed, examples, consumer
cells), also written as `summary.tsv` beside the logs. It exits 1 when any
check failed.

```bash
bun scripts/gate.ts --dry-run              # the plan: each check's kind, ticket and command
bun scripts/gate.ts --list                 # the checks
bun scripts/gate.ts --only 'test-ui,cc-*'  # some checks: names, or prefixes ending in *
bun scripts/gate.ts --session comb3        # the tickets' prefix (default: gate)
bun scripts/gate.ts --log-dir <dir>        # default ../_scratch/bunnery/gate/<tree>/
```

- **Its order.** The light checks (type check, lint and format in every
  directory, the generated-file checks, the timings rule below) run directly,
  one after another. Then every latency-bound check at once (the seeded order
  checks, each examples directory's pool, the suites that wait on servers or
  Chrome: 0.3 to 1.2 cores each), with the CPU-bound ones (consumer-check, the
  matrix columns, the larger suites) fed one at a time behind them; then
  @bunnery/jobs' suite with its servers, exclusive; then each directory's
  `RUN_ALONE` examples; then the consumer-checks that pack @bunnery/ui
  (`cc-ui`, `cc-common`), last, since packing writes its `dist/`, which every
  UI check would serve. A check's kind comes from the wrapper's history
  once it has three successful runs (median cores under 2: latency-bound).
  A check waits (`after`) only for one in its own phase or an earlier one:
  the gate refuses any other plan before it starts, and fails, by name, the
  checks still waiting once nothing runs, rather than stalling.
- **Its tickets come from the tree**, `<session>-<check>-<tree>`, the tree
  being the working tree's git tree id, uncommitted and untracked files
  included. A changed tree runs everything again; on an unchanged one each
  finished check is reported `reused-pass` (or `reused-FAIL`) from its log.
- **Nest is checked once per version.** The gate's Nest columns pin 11.2.7,
  12.2.0 and 11.2.12, so each column's consumer-check sees another Nest; the
  lock's (12.4.2) is the root `cc-nest`. Do not add the lock as a column.

**The timings rule** (the user's, 2026-12-25: the sharding stays current
without being asked). A timings file only orders and balances, so a stale one
fails no test; `scripts/__tests__/timings-fresh.test.ts` (in
`bun run test:scripts`, and the gate's `timings` check) fails instead, naming
each stale file and the command that refreshes it. Its thresholds, in
`scripts/gate.ts`, were measured by simulating each runner's order over 200
random choices of untimed files on the timings of 2026-12-25:

| File | Stale when untimed is over | Because |
|---|---|---|
| a suite's `bun-timings.json` (parallel order) | 10%, and at least 5 files | at 10% untimed @bunnery/ui's 16-worker run grows by at most 3.5% at p90 and @bunnery/jobs' by 0.5%; at 20% by 11% and 2%; at 30% by 19% and 4.5% |
| a package's `bun-timings.seeded.json` (shard balance) | 2%, and at least 3 files | an untimed file counts as the median, so a heavy new one lands anywhere: @bunnery/jobs' longest of 4 shards against the fair share at p90 is 1.11 fully timed, 1.17 at 2%, 1.24 at 3%, 1.29 at 5%, 1.44 at 10% |
| an examples directory's `example-timings.json` (pool order) | 10%, and at least 3 files | it orders a pool as a parallel run's file does |

**Refresh a file with the command the test prints, exclusive, and commit it
with the change that made it stale:**

```bash
HEAVY_EXCLUSIVE=1 HEAVY_TICKET=<session>-timings-<pkg> /tmp/claude-1000/bunnery-heavy-run.sh \
  nice -n 10 timeout 3600 bun run test:timings > <log> 2>&1          # in packages/<pkg>
# likewise: bun run test:seeded --update-timings (packages/jobs, packages/ui),
# bun run-all.ts --update-timings (each examples directory, with the URLs set,
# so no example sits out), bun run test:scripts:timings (the root)
```

**The load guard** (`scripts/load-guard.ts`, the user's rule of 2026-12-25).
A file measured on a busy machine records the machine, not the tests, and
mis-balances every run after it. So every writer above:

- **waits before it measures** for the 1-minute load to fall to the core
  count, saying once that it waits, for up to 15 minutes (a job that just
  ended stays in the 1-minute average for a minute or two), and measures
  nothing if it stays over;
- **reads the load again when the run ends** and takes off the run's own
  share, its processes' CPU time over its wall time, since its own processes
  count in that load (measured on 2026-12-25: 1.6 to 7.7 cores for a
  package's `test:timings` at 16 workers, 0.7 to 4.9 for an examples
  directory, 1.0 for @bunnery/jobs' seeded run);
- prints the readings with the core count, and **writes nothing when the
  start, or the end less its own share, was over the core count**.

A refusal exits **75** (`EX_TEMPFAIL`, as the heavy-run wrapper does when it
gives up) and says to run it again exclusive. A 75 is not a test failure; run
it again on a quieter machine. That is why refreshes run with
`HEAVY_EXCLUSIVE=1`, and even then the wrapper cannot see unwrapped runs: on
2026-12-25 they held the load at 72 to 115 on 16 cores, and a later round,
exclusive but with the guard only refusing, wrote 10 of its 22 files; 9
refused at loads of 17 to 53, and 3 failed on tests that time out or race
under load.

### Nest versions

@bunnery/nest supports NestJS 11 and 12 from one build (the user's decision,
2026-10-17; `docs/plans/nestjs-12-parity/` §8). **The floor is 11.1.20**:
below it `bun --check` fails on `Ack` and the CORS delegate overloads, and
two SSE tests fail (measured, §8.1). Nest versions other than the lock's run
as columns of `scripts/nest-matrix.ts` (§9.3):

| Column | When |
|---|---|
| the lock (12.4.2, 12-latest) | every gate: it is develop's lock, the repo itself, and what `^12.0.0` installs today |
| 12.2.0 | every PR touching @bunnery/nest or @bunnery/common: the last release before 12.3.0's platform-express changes (a returned `Error`, `http-errors`, a stream failing mid-body) and 12.4.0's streaming path |
| 11.2.7 | every PR touching @bunnery/nest or @bunnery/common |
| 11.1.20 and 12.0.0 (the floors) | once per merge window |
| 11-latest (11.2.12) | every PR touching @bunnery/nest or @bunnery/common: what `^11.1.20` installs today (11.2.8 and 11.2.10 backported 12.x behaviours, so a read of what the core does matters here) |
| a new Nest release | when it ships, before the lock moves |

A @bunnery/jobs PR that changes `createJobsApi`'s options or `JobsApi`'s shape also
runs @bunnery/nest's suite and the 11.2.7 copy (@bunnery/nest's `BunJobsApiModule` is
written in those types).

```bash
bun scripts/nest-matrix.ts --prepare 11.2.7      # direct: copy, pin, install, assert
HEAVY_TICKET=<session>-nest-matrix /tmp/claude-1000/bunnery-heavy-run.sh \
  nice -n 10 timeout 1800 bun scripts/nest-matrix.ts --run 11.2.7 > <log> 2>&1
```

A copy lives at `../_scratch/bunnery/nest-matrix/<version>/`, beside the
checkout and not in `$HOME`, where a file indexer would crawl it (`--dir` or
`NEST_MATRIX_DIR`), never under a dot segment such as `~/.cache`: Express's
`send` refuses every file there, failing two expressCompat probes on both
majors. `--prepare` pins every `@nestjs/*` to the column's version except the
few whose line is not Nest's: the script's `NEST_PACKAGE_OVERRIDES` is
consulted first (`@nestjs/swagger` pins 11.4.6 in an 11 column, 12.0.4 in a
12 one — api-docs-generation phase (d)). `--run` runs @bunnery/nest's suite, a bare `bun --check` in @bunnery/nest,
`examples/nest`, @bunnery/ui's `__tests__/jobs/server/nest.nest.test.ts` and consumer-check
(its consumer pinned to the column's Nest, its work in
`<base>/cc-<version>/`), one line per check with counts, full output in
`<copy>/matrix-logs/`. `--dry-run` prints the plan, `--list` the copies.
Several versions in one `--run` (`--run 12.1.3 11.2.7`) run in turn.
**Separate `--run`s may run at once**, as wrapped jobs (the wrapper decides
how many). @bunnery/nest's suite binds only port 0 since PR-2 (measured
2026-10-17: two suites side by side were clean in 4 of 4 rounds; with the old
fixed port 10000 put back, 2 of 2 rounds failed a `beforeAll` on
`EADDRINUSE`). Its two WebSocket serialisation tests make `JSON.stringify`
overflow, about 1.5 s of CPU in Bun (oven-sh/bun#45791), and used to race
fixed deadlines (3 s, and bun:test's 5 s); since PR-3 the deep-payload test
waits for the server's `RangeError` and the adapter test has a 30 s
deadline. Three and four suites side by side, 25 suites at loads up to 64,
then had no timeout, where three had one in 2 of 2 rounds before. Its
idle-timeout control failed 2 of those 25 suites with `ECONNRESET` until it
moved from `idleTimeout: 1` to `5`: a value of 1 to 4 cuts at Bun's next 4 s
tick, which can be milliseconds after the connection opens (oven-sh/bun#46211).

### better-auth versions

@bunnery/auth takes `better-auth >=1.7.8 <2` as a required peer (plan
`docs/plans/bun-auth/` Q1, Q11).
better-auth versions other than the lock's run as columns of
`scripts/better-auth-matrix.ts` (plan §12), shaped like the Nest matrix:

| Column | When |
|---|---|
| the lock (1.7.27) | every gate: it is develop's lock and the repo itself |
| 1.7.8 (the floor) | every PR touching @bunnery/auth |
| the current `beta` (1.8.0-beta.12 on 2026-12-02) | once per merge window; advisory until it is `latest` |
| a new minor | when it ships, before the lock moves |

```bash
bun scripts/better-auth-matrix.ts --prepare 1.7.8     # direct: copy, pin, install, assert
HEAVY_TICKET=<session>-better-auth-matrix /tmp/claude-1000/bunnery-heavy-run.sh \
  nice -n 10 timeout 1800 bun scripts/better-auth-matrix.ts --run 1.7.8 > <log> 2>&1
```

A copy lives at `../_scratch/bunnery/better-auth-matrix/<version>/`, beside
the checkout (`--dir` or `BETTER_AUTH_MATRIX_DIR`, never under a dot segment).
`--prepare` pins `better-auth` and every `@better-auth/*` package (released
in lockstep) in every manifest that names one, widens their peer ranges for
the install (outside a range the hoisted linker nests duplicate copies:
measured, 2 `better-auth` and 9 `@better-auth/core` for `1.8.0-beta.12`) and
puts the published ranges back after it, pins @bunnery/auth's consumer-check
consumer to the column, installs, and asserts that
`@bunnery/*` resolve inside the copy and that one `better-auth` and one
`@better-auth/core` are installed, at the column. When @bunnery/auth has a
`gen:client` script (PR-A7) it then regenerates the `./client` tests' route
map from the column's better-auth, since the committed map is the lock's,
and @bunnery/ui's `gen:client:auth` does the same for the sign-in pages' map
(`app/auth/api/routes.gen.ts`). `--run` runs @bunnery/auth's suite, a bare
`bun --check` in @bunnery/auth, @bunnery/nest's
`./auth` tests (the files in `packages/nest/__tests__` that import
@bunnery/auth, better-auth or `./authFixtures`, reported as skipped on a base
without them), @bunnery/ui's `__tests__/auth` (the sign-in pages; their
Chrome tests skip visibly without Chrome) and @bunnery/auth's consumer-check (its work in
`<base>/cc-<version>/`), one line per check with counts, full output in
`<copy>/matrix-logs/`. `--dry-run` prints the plan, `--list` the copies.
Every `--run` is heavy: @bunnery/auth's consumer-check runs many `tsc` processes
at once.

### The compute-provider template

`templates/compute-provider/` is the starter template for a third-party
compute provider (`bun-jobs-provider-example`): the fictional Acme Compute
provider with both facets (summon, and an execute facet over Acme's invoke
API), a fake of each half of the platform, a green test against each kit
(`runProviderConformance`, `runExecuteConformance`) and a consumer type
check. It is a standalone package like the bench ones — its own
`package.json` and `bun.lock`, not in `workspaces` — and it is written to be
**copied out of the repo**, so nothing inside it points back in except
`package.json`'s `overrides`:

- **Resolution.** It declares `@bunnery/jobs` as a published plugin
  would (a peer range, a dev dependency), and `overrides` points it and
  @bunnery/common at `file:../../packages/…`, so the template is checked against
  the repo's source rather than the release on npm. Bun
  1.4.3 materialises a `file:` directory as a tree of per-file symlinks, so an
  edit to a package file is seen at once and a **new** file only after the next
  `bun install` there; 1.4.4-canary makes hardlinks instead, so an edit that
  replaces a file (`git checkout`, most editors' save) reaches the template
  only after the next install (measured 2026-10-17: a negative control passed
  falsely until the reinstall). @bunnery/common arrives through the override **without its
  own dependencies** (a Bun behaviour: a `file:` directory that replaces a
  transitive dependency is installed with none of its dependencies,
  oven-sh/bun#44299), so
  inside the repo they resolve from the root `node_modules`, an ancestor; a
  copy outside the repo points `overrides` at packed tarballs instead (the
  template's README, step 2).
  **Only `bun install --frozen-lockfile` works there** since the packages
  took `workspace:^` and `catalog:` (#645): Bun resolves a `file:`
  dependency's devDependencies, and those protocols mean nothing outside the
  workspace, so a plain install fails (oven-sh/bun#22879,
  `docs/bun-bugs/file-dependency-resolves-dev-dependencies.md`). The lock is
  valid and every gate installs frozen; a change to the template's own
  dependencies has to find a way to re-lock first.
- **Types.** Its own `tsconfig.json` is a plugin author's: no source
  condition, so it would read @bunnery/jobs' built `dts/`, which the repo does not
  keep. The repo checks the same files through `templates/tsconfig.json`
  (the base config, source condition), which is what `scripts/typecheck.ts`
  lists. `bun scripts/check-types.ts` checks the author's view: it packs
  @bunnery/common and @bunnery/jobs (their `prepack` builds `dts/`), copies the
  template out, installs and checks it against those tarballs, packs it, and
  type-checks a consumer under `bundler` and `node16` with `skipLibCheck` off.
  Its checks run `bun check`, which reproduced tsc 6.0's errors for both
  columns, `node16`'s TS2834 on an extensionless relative import in a shipped
  declaration included (measured, 2026-10-10); its `scripts/build.ts` still
  emits the declarations with tsc, TypeScript 7's: the template's own
  `"typescript-7": "npm:typescript@7.1.2"` devDependency, beside `typescript`
  6 for `check-types.ts`'s `ts.preProcessFile`. Its lock was edited by hand
  for it (the entries copied from the root's `bun.lock`), since a plain install
  fails there (below). The template's own tests do not take
  `bun test --check` and it has no `check` script: inside the repo its
  author's config reaches @bunnery/jobs' source, and fails there.
- **Lint.** `bun lint` and `bun fmt` read the template's own
  `templates/compute-provider/bunfig.toml` (the root's rules without
  `eslint-plugin-regexp`, so it needs no dependency), found from the working
  directory up, so it wins when run from the template.
- **Gate**, for any change to the provider API (`lib/provider/**`, the
  summon types it re-exports) or to the template:

  ```bash
  cd templates/compute-provider
  bun install --frozen-lockfile && bun run test && bun scripts/check-types.ts
  bun run lint && bun run format:check
  ```

  plus `bun scripts/typecheck.ts` from the root. The test is the conformance
  kit against the template's fake (about 5 s, a temporary SQLite file for the
  handoff); `check-types.ts` about 25 s. The template's README is its quick
  start, so a change to what a provider must do is a change there too.

### The documentation site

`site/` is bunnery.kingsleyweb.net, built by our own generator on Bun, React and
MDX ([plan](docs/plans/docs-site/README.md)). It is a standalone package like
the bench ones, outside `workspaces`, with exact versions and no install
scripts. `cd site && bun install --frozen-lockfile && bun run dev` serves it on
port 4321 and reloads as you save.

- **A page** is `content/<section>/<address>.mdx`: Markdown, and the components
  `<Tabs>`, `<Tab>` and `<Note>`. An `import`, an `{expression}` or any other tag
  fails the build. Its name also goes in the section's menu in `src/sections.ts`.
- **A link to a page nobody has written yet** goes in `planned.json`, and renders as
  plain text. Remove the entry with the page that fills it: the build fails if it stays.
- **A page that moves** gets a line in `redirects.json`. A page that was live once
  (`published.json`, which a deploy to the site's own address fills, then
  rebuilding the skill's references from it; commit them together)
  fails the build if it goes without one.
- **`/search/` is generated**: search as a plain form, and every guide listed
  under it for a reader without JavaScript. The look is `src/browser/site.css`,
  one `light-dark()` token set whose text pairs `__tests__/colours.test.ts` checks.
- **A package's first page** needs its preview picture: `bun run cards` (Chrome).
- **Nothing is written to `dist/` while the audit finds a problem** (`src/audit.ts`):
  titles, links, headings, structured data, the sitemap, a page's script over 2 KB.
  Only `bun run build --production` lets search engines list the pages.
- **The code a page shows is checked** (D2, plan §6). Each file a reader copies
  lives in `examples/docs/<section>/<page>/` (a project of its own in
  `scripts/typecheck.ts`), and the page shows it with
  `from="examples/docs/…"`. `bun run snippets` fails a block that differs from
  its file (`--write` copies the files in), a `ts` block that does not compile,
  a `js` block and a file no page shows; `bun run test` runs it too. `bun run
  pages [<section>/<page>]` follows each page as a reader would, in a fresh
  folder beside the checkout (`../_scratch/bunnery/docs-pages/`, removed after),
  and fails a command that does not print its "You should see" block.
  `bun add @bunnery/…` there installs this checkout's packages, from a
  registry on 127.0.0.1 that passes the rest to npm. The parsing is shared with
  @bunnery/jobs' provider docs: `scripts/docsCheck.ts`. **How to add a guide:**
  [`site/README.md`](site/README.md).
- **Gate:** `bun run lint`, `format:check`, `test` (Chrome included, about 15 s),
  `snippets`, `pages` (about 7 s a page; the whole site through the heavy-run
  wrapper) and `build`, plus `bun scripts/typecheck.ts` from the root.
- **A package README edit is a site change.** The reference pages are the
  READMEs' sections, read at build time (`src/reference.ts`, each section's
  `content/<section>/reference.json`): a renamed or removed heading, a new
  `##` no page names, or text the build's checks refuse (a letter glued to a
  code span, "the `404`s") fails `bun run build`. So any PR touching
  `packages/*/README.md` runs `cd site && bun install --frozen-lockfile &&
  bun run build` (#1031 broke develop's build; #1034 fixed it). A change in
  behaviour also updates the `site/content/` pages that state the old one.
- **The agent skill reads the site too.** The bunnery skill
  (`plugins/bunnery/`, a Claude Code plugin in the Agent Skills format) has
  one reference file per package, `plugins/bunnery/skills/bunnery/references/<package>.md`.
  Their generated parts come from:
  - each package's README and `exports`;
  - `site/content/*/reference.json`, which picks the README sections and page
    links;
  - `site/published.json`, which says which pages are live.

  So a change to `reference.json`, `published.json`, a package README or a
  package's exports means running **`bun scripts/build-skill.ts`** from the
  root, and committing the rewritten reference files in the same PR.
  Otherwise `scripts/__tests__/skill.test.ts` (in `bun run test:scripts`)
  fails with each stale file and that command, and `--check` reports the
  same. The hand-written part between the markers (How it works, Pitfalls,
  Testing) is kept: edit it by hand.
- **The four stay in step after every change** (the user's rule,
  2026-12-11). A package's README, the site's pages, the site's generated
  `llms.txt`/`llms-full.txt` and the skill's reference files say the same
  thing after every implementation, not "the docs follow later". So a
  change in behaviour, a new option or a new export lands in one PR with:
  - its README text, and the `site/content/` pages that state the old one;
  - `bun scripts/build-skill.ts`, its reference files committed (and, when
    an agent needs to know it, a README section that `reference.json`
    picks, or the hand-written Pitfalls);
  - a clean `cd site && bun run build` and `bun scripts/build-skill.ts --check`;
  - a clean **`bun scripts/docsSync.ts`** (also in `bun run test:scripts`),
    which compares the branch with `origin/develop`, uncommitted work included:
    a package whose code changed (comments aside) needs a README change, and
    one whose README changed needs a change in the hand-written part of its
    skill file. `build-skill.ts --check` cannot see that second gap: it reads
    only the generated parts, and three fixes passed it in 2026-12 with their
    new behaviour missing from the skill. A change that needs neither says why
    in the commit message, one line per package, `Readme-note: <package>:
    <reason>` or `Skill-note: <package>: <reason>`; before the commit exists,
    the same line goes in `DOCS_NOTES` or `--note`.

  The live pages and llms files change only on a deploy, so after merging
  a PR that touches a README, `site/` or the skill, deploy the site
  (`cd site && bun scripts/deploy.ts --to cloudflare`, with the user's yes)
  and check the change is live, e.g.
  `curl -s https://bunnery.kingsleyweb.net/<section>/llms-full.txt | grep …`.

## No internal references in public documentation

Everything a package user can read is written for someone who has never
seen this repository. That covers:

- the package READMEs;
- the documentation site (`site/`);
- the JSDoc on exported declarations, which ships in `dts/` and shows on
  hover;
- error and log messages;
- JSON Schema descriptions and OpenAPI text;
- the test names of a shipped conformance kit;
- UI text.

None of it cites the implementation plans or their parts. So no:

- "plan §3.6", "the encryption plan's §7", "layers.md L9";
- "evidence E2", "Q8", "R21", "PR-C1", "sub-plan";
- links into `docs/plans/`.

Say what the reference was there to say: the behaviour, the limit, the
reason, the measurement. Or point at a README section or a site page.

Plan references may stay in places a package user never reads:

- plain `//` comments;
- tests and fixtures that do not ship;
- `docs/`, plans, commit messages and PR bodies.

This is the user's rule (2026-12-08, after #1010 and #1047). It applies to
every package and every plan from now on: **a new package or a new plan's
code is written without them from its first commit.** It is not cleaned up
after.

Guards that fail on a citation, each with a negative control:

- each package's `__tests__/messages.test.ts` (@bunnery/client's still to
  come): runtime strings with the comments stripped, and in @bunnery/security,
  @bunnery/ui and @bunnery/jobs the generated JSON Schema and the OpenAPI (and
  AsyncAPI) documents;
- `scripts/__tests__/readmePlanCitations.test.ts`: every package README;
- `scripts/__tests__/dtsPlanCitations.test.ts` (in `bun run test:scripts`):
  every package's declarations, emitted with its `tsconfig.build.json` into
  a temporary directory (never the package's `dts/`) and scanned with
  `DECLARATION_PLAN_CITATION` from `scripts/docsCheck.ts`, which also catches
  the short forms ("(§3.6)", "(Q-C11)", "(D25)", "CP4's", "(V13)",
  "(@bunnery/security plan)"). `bun scripts/dtsPlanCitations.ts [<package>…]`
  lists what it finds. Packages still being cleaned are in its
  `KNOWN_CITING` list, which fails once one of them is clean;
- the site's audit (`site/src/audit.ts`): every page's Markdown copy, the
  reference pages' README text included, with `PLAN_CITATION` from
  `scripts/docsCheck.ts`, so `bun run build` writes nothing while a page
  cites a plan.

A new package adds its own `__tests__/messages.test.ts` with its
packaging recipe (below).

## Working with other Claude sessions

Several Claude sessions work on this repository at once, each owning a
package or a role. [`docs/agentic-setup.md`](docs/agentic-setup.md) is the
working agreement between them — who owns what, change reports, the commit,
PR and merge rules, worktrees, the heavy-run wrapper and subagents. Read it
before your first edit.

Plans live in [`docs/plans/`](docs/plans/README.md), one folder per main plan
(`docs/plans/<plan>/README.md`, with its sub-plans and `evidence/` inside it);
a new plan starts in that shape and a follow-up goes in the folder of the plan
it extends. The index there states the rule.

The maintainer's own rules for every repository (commit, PR and merge consent,
`.env.example` hygiene, UI standards, where copies go) are in their global
instructions; `docs/agentic-setup.md` restates the ones this repository leans
on. These later decisions sit beside them:

- **Fix bugs in scope without asking** (the user, 2026-12-03: "We need to
  iterate faster"). A bug found in the area being changed is fixed in the
  same change, with a test, and reported; brief agents the same. Still asked
  first: a new public name or option, a changed HTTP contract, and each
  commit, PR and merge.
- **A heavy enhancement goes to the user before it is planned** (2026-12-05);
  bugs and light enhancements are simply fixed.
- **Never state an approval the user did not give**, in a message, a brief
  or a PR body. A relayed decision says who asked it.
- **The fast path** (the user, 2026-12-02, after agents idled in the heavy
  queue): while building, run the touched files and their neighbours
  directly; run the full gate once, on the final tree, and after a small fix
  re-run only what it affects, saying so. Re-use a result that still holds (a
  matrix column or consumer-check on a base with no change to that package
  since), naming its base. Build the next item while a heavy job waits, and
  report each item as soon as it is gated.
- **One full run, by the coordinator** (the user, 2026-12-17). An agent runs
  only the focused tests of its part: the touched files and their neighbours, on
  both Buns, with negative controls. The coordinator combines the finished parts
  in one worktree, runs the full suites, examples, matrix columns and
  consumer-check once there, and sends each failure to the agent whose part it
  is. Parts that depend on each other are stacked (the later one's index holds
  the earlier one, its own work unstaged); each still gets its own commit and PR.
  **One full gate per batch** (the user, 2026-12-29): every part of a batch is
  stacked in one combined worktree and the full gate runs once there; no part,
  and no single PR, is gated on its own, and no brief asks an agent for a
  consumer-check, a matrix column, a whole suite or a sweep.
  [`docs/batched-full-gate.md`](docs/batched-full-gate.md) is the rule.
- **A change report lists every reworded user-visible message**, old text
  and new: the examples match warnings and errors by their exact text
  (2026-10-11: a reworded warning failed 63 of 64 checks after the report
  said nothing asserted had changed).
- **Stop a subagent (`TaskStop`) before touching its worktree.** A message
  queued to a finished agent resumes it, and two actors then run git in one
  tree (2026-10-20). Before any `reset --hard`, save `git diff` and check its
  size.
- **Ask the user in a turn that answers their message.** A popup raised in a
  turn a background notification started has come back "cancelled" without
  the user seeing it (2026-10-08): treat that as unseen, not as a no, and ask
  again at their next message.
- **Every use case of a new or changed feature has a runnable example
  and a guide of its own** (the user, 2026-12-25 for the examples,
  2026-12-26 for the site guides). Both are part of the change, never
  "the docs follow later":
  - **Examples:** each option value, each refusal a user handles, the plain,
    router and Nest variants, the mount and embed variants. A use case is
    covered by a runnable example under `examples/**`, or a site page whose
    checked code under `examples/docs` calls the API and asserts the
    behaviour. Tests do not count, and an example that only sets an option
    is partial.
  - **Site guides:** each use case a user would search for gets a page of
    its own under `site/content/<section>/` (a how-to, a "with other
    packages" page, a deploy or "move from" page), with its own SEO title
    and description, `related:` links and `## Next`, in its section's menu,
    following [`site/README.md`, "How to add a guide"](site/README.md). Its code is a
    project under `examples/docs/`, checked by `bun run snippets` and
    followed by `bun run pages`.
  - **The agents' copies stay in step:** the page reaches `/llms.txt`,
    `/llms-full.txt` and its package's `llms` files through the build, and
    `bun scripts/build-skill.ts` rewrites the skill's reference files in the
    same PR, with the hand-written Pitfalls updated when an agent needs to
    know it (see "The four stay in step").
  - A part passes the coverage audit (examples and guides) before it is
    accepted. The audit of everything since 4.0.0 found about 1,080 use
    cases, 30% covered. Brief every agent and every writer with this rule;
    an example or guide that does not behave as documented goes to main,
    who routes the fix.
- **Scan the staged diff for secrets before a commit**, and let a hit stop
  it (`&&`, never `;`). Examples and tests use obvious placeholders
  (`demo-token-not-a-real-secret`), never key-shaped fakes: GitHub's push
  protection refused a fake `sk_live_…` used as a redaction demo
  (2026-11-19).

## Bun bugs

Bun behaviour that bunnery works around is documented in
[`docs/bun-bugs/`](docs/bun-bugs/README.md): one report and one minimal,
Bun-only reproduction per bug. A reproduction exits 1 while the bug is
present, so after raising the Bun floor, run them to see which workaround can
go. When you work around a new one, add it there (the README says how).

**Upstream issues are filed without asking**, and the rules for each are in
[`docs/agentic-setup.md`](docs/agentic-setup.md), "From the maintainer's
global instructions":
- reproducible Bun bugs go on `oven-sh/bun`;
- bugs and enhancements in bunnery's own packages go on `bunnery/bunnery`;
- bugs and worthwhile enhancements in a third-party peer dependency go in
  that dependency's own repository. These are better-auth, NestJS, rxjs,
  React, TanStack Query, chrono-node, the MongoDB driver, TypeScript and zod.

Search first, reproduce minimally with none of our code, and follow the
project's template. Tell the user the URL, and note it where the workaround
lives.

## Typechecking

**One base config, extended everywhere.** `tsconfig.base.json` at the repo
root holds every compiler option; the `tsconfig.json`s below it add only
`paths`, `include` and, where a project needs them, `types`/`lib`. A file is therefore checked the same way wherever it is
checked from.

```bash
bun scripts/typecheck.ts          # every project in the repo
bun scripts/typecheck.ts --list   # just name them
bun run check                     # the same, at the root; in a package, its projects
```

Run that rather than `bun run check` in one package — the packages are not
the only projects. There are also `packages/common/bench`,
`packages/common/playground`, `packages/jobs/bench` and the standalone
`benchmarks/`, each a nested project with its own config because it resolves
third-party comparators from its own `node_modules`; the examples; the
compute-provider template (`templates/tsconfig.json`); the root `scripts/`
(`scripts/tsconfig.json`); and the VS Code extension for `bun lint` and
`bun fmt` (`tools/vscode-bun-lint/`, the repository's editor integration
since PR E of `docs/plans/bun-lint-fmt/`; its README says how to install it).

The root `scripts/` were the last files no project claimed. The root
`tsconfig.json` includes nothing, so an editor put them in an inferred project,
where TypeScript 6 loads no `@types/*` and every `Bun`, `console` and `node:*`
was an error; the CLI never looked at them at all. Their project names
`types: ["bun"]` explicitly rather than relying on `setup-databases.ts`'s
`import("bun")` dragging the Bun globals in for the whole program. The root
`package.json` declares what the scripts' checks load (`@types/bun`, and
`eslint-plugin-regexp` with its `eslint` peer for `bun lint`) instead of
borrowing copies a package happens to hoist. @bunnery/ui's
`__tests__/jobs/app/pkg` project, which only its own `typecheck.test.ts` checked, is
in the list too.

This replaced an arrangement worth understanding, because it hid real bugs.
Each package's `include` was `./lib/**/*` alone, so `tsc --noEmit` never saw
`__tests__/` or `scripts/`; `benchmarks/` had no config at all; and the root
`tsconfig.json` set *only* the decorator options while declaring no `include`,
which meant it claimed every file in the repo. An IDE resolving a package file
against that root project type-checked it with no `skipLibCheck`, no bundler
resolution and no Bun types, and reported a cascade of errors in files the CLI
called clean. Every documented command passed the whole time.

The script filters no error code. It used to drop `TS2742`/`TS2883`, the
ESLint flat configs' inferred default export; the filter went with the configs
in PR F of bun-lint-fmt, so those codes now fail a project like any other.

### Bun's checker, not tsc

Every type check in the repo runs Bun's built-in checker, `bun check`, instead
of `tsc --noEmit` (the user's decision, 2026-10-10). It reads the same
`tsconfig.json`, reports the errors of TypeScript 7 (`bun -p
process.versions.typescript`: 7.0.2, where the repo's own `typescript` is 6.0.3
for the editor and the compiler API; the declarations are TypeScript 7's, see
[Packaging types](#packaging-types-declarations-ship-sources-ship-alongside)), and uses every core. Measured on
this machine: all 17 projects gave the same verdict as the tsc version of
`scripts/typecheck.ts`, clean, in 7–10 s against 109–112 s (load 9–13); a
deliberate error in
seven of them gave the same error lines from both, on 1.4.3 and on the 1.4.4
canary (TS2322, TS2339, TS2307, TS7006, TS2578, TS2584, TS2305; tsc exits 2,
`bun check` 1).

- **`bun check` runs a `check` script when the nearest `package.json` has
  one** (Bun's rule: "your script wins"), and the root's `check` is
  `scripts/typecheck.ts`. So `bun check -p <project>` from anywhere in the
  repo runs the whole repo instead; `-p`, `--project=`, `--cwd` and `bunx` all
  do (measured). Code that checks one project runs a bare `bun --check` in the
  project's directory, which is always the checker, and drops `AGENT`,
  `CLAUDECODE` and `REPL_ID` from its environment: they switch the output to
  a tagged, multi-line format for AI agents, and a bare `bun --check` ignores
  `--no-pretty`. `scripts/typecheck.ts`, @bunnery/ui's
  `__tests__/jobs/app/pkg/typecheck.test.ts`, @bunnery/jobs'
  `scripts/prove-type-controls.ts` and `scripts/test-seeded.ts`, and the
  template's `check-types.ts` do this.
  Inside a package's `check` script, `bun check` is the checker.
- **Packages:** `bun run check` is `bun check`, and in @bunnery/ui `bun check
  && bun check -p app && bun check -p __tests__/jobs/app/pkg`, its three projects.
  An error placed in each project in turn failed it.
- **`bun test --check`** type-checks the test files and what they import
  before running anything, once, not per worker: with an error, a
  `--parallel` run printed one error and ran no tests. Every package's `test`
  scripts carry it. The check itself takes 0.3–0.6 s in @bunnery/common (78 files),
  0.4–0.7 s in @bunnery/nest (246), 0.7–0.8 s in @bunnery/jobs (537) and 2.0–2.5 s in
  @bunnery/ui's jobs tests (822, three projects); whole suites measured 21.9/23.0 s → 27.1/26.4 s
  for @bunnery/ui's jobs tests and 229.9/230.2 s → 220.9 s for @bunnery/jobs (no database
  URLs), the latter inside the noise. It checks each file with its **nearest** `tsconfig.json`,
  so @bunnery/ui has `__tests__/jobs/app/tsconfig.json`, which only extends
  `app/tsconfig.json`: without it the app tests were checked with the
  package's DOM-free config and failed with 1,715 errors. It does not cover
  `*.type-test.ts` (not test files) or anything the tests load another way;
  `bun scripts/typecheck.ts` and `bun run check` do. The template's tests do
  not take it: their nearest config is the plugin author's, which in the repo
  reaches @bunnery/jobs' source under stricter options (106 errors).
- **Builds:** @bunnery/ui's `scripts/build.ts` (prepack) passes `check: true`
  to `Bun.build`, the API's `--check`, through `buildAssets`; about 175 ms.
  The in-memory build `jobsUi()` makes on a request never checks.
- **tsc stays only where `bun check` cannot do the job:** emitting
  declarations (`scripts/build-declarations.ts` and `tsconfig.build.json` in
  each package, `scripts/dtsPlanCitations.ts`, the template's
  `scripts/build.ts`), with TypeScript 7's tsc since 2026-12-18 (the
  `typescript-7` devDependency, below), and
  `scripts/consumer-check.ts`, whose matrix reproduces what consumers' own tsc
  5.9, 6.0 and 7.0 report. @bunnery/jobs' `referenceCheck.ts` and `docsCheck.ts` use
  TypeScript's compiler API (the checker's view of exports; snippets compiled
  in memory), not a type-check command.

## Benchmark regression guard

Phase 1 moved most of these numbers a long way, and a regression does not fail
a test — it just makes a figure smaller, and nobody reads a benchmark table
carefully on a Tuesday. So the table is an assertion:

```bash
cd packages/jobs/bench
bun queue.ts --compare          # fails if anything regressed
bun runner.ts --compare
bun push.ts --compare           # push mode, per binding (no rivals)
bun queue.ts --save-baseline    # re-record, after a deliberate change
```

`baselines/*.json` record what each scenario measured **and who led it**. The
comparison fails on either a figure falling behind its own baseline or a rival
overtaking us.

**The overtaken check is the sharper of the two**, and the one the claim
actually rests on. Comparing a figure to its own past is noisy — four runs of
one unchanged build gave 40,053 to 51,347 jobs/s on Redis contention, a 28%
spread, because that scenario runs three consumer processes — so the tolerance
is a blunt 35%, calibrated to that. Comparing against a *rival* is self
normalising: a busy machine slows both.

That is honest about what the guard catches. Every regression this benchmark
has actually caught was a factor rather than a percentage — a claim that went
O(n), a wakeup lost for a whole second, a table analysed on every insert. A
baseline is only meaningful on the machine that recorded it, which is why the
file records the platform and Bun version.

**A row that moved is re-measured before it fails** (the user's decision,
2026-12-26). Each row is one sample (`payload/memory` is a single drain of
about 40 ms), so one burst of outside load read as a 4–6× regression that a
quiet re-run of the same tree did not have. So a row that fell behind its
baseline, or whose rival overtook us, is measured again, that scenario on that
backend alone, every contender of it, in fresh processes, at most twice
(`RECHECKS`); `--compare` prints each re-measured row and every figure. It
fails only when every measurement agrees: one pass that holds clears the row.
Each pass is judged on its own, ours against the rival measured beside it,
never one pass's best against another's. A figure of ours that is missing (the
run failed or answered wrongly) is not noise and is never re-measured away.
The decision is `confirmRegressions` in `lib/compare.ts`, tested with fake
measurements by `cd packages/jobs/bench && bun test lib/compare.test.ts`.

@bunnery/cache's bench copies the design (`cd packages/cache/bench && bun
cache.ts --compare`, `baselines/cache.json`) with one difference: a lead is
lost only when the rival is now ahead by more than 10% (`OVERTAKE_MARGIN`),
because several cache scenarios are near-ties by construction (a `stampede`
p99 is mostly its 20 ms loader). A run of ours that answers wrongly is
recorded under the baseline's `failed`, not as a figure, and a row that
moved is re-measured in fresh processes (twice at most) before it fails,
keeping each contender's best figure across the passes. Like any benchmark
run here, it goes through the heavy-run wrapper, exclusive.

**The AOT counts are recorded, not guarded.** `bun scripts/aot-explain.ts
[<selector>…]` runs `bun check --aot --explain` (text and `=json`) on every
package's `lib/index.ts`, @bunnery/ui's `lib/jobs`, `lib/security` and
`lib/docs`, and the **request entries**, and writes
`baselines/aot-explain.json`: the share of property accesses at full speed
(our code, and packages), our code's warnings with their places, notes and
places by cause, the `TS1000xx` build diagnostics by code, and, per entry,
`bun --revision` and when it was recorded.
- **The request entries** are the script's `REQUEST_ENTRIES`, an explicit
  list with a reason per entry: the public subpaths that run on every request
  or message an app serves through them, which `lib/index.ts` does not reach
  (so the root's check never sees them). Today: @bunnery/encryption's
  `./client`, `./server` and `./http`; @bunnery/signatures' `./client` and
  `./server`;
  @bunnery/auth's `./serve`;
  @bunnery/cache's `./http` and `./throttle`; @bunnery/security's `./serve`
  and `./http`; @bunnery/nest's `./auth`, `./cache`, `./encryption` and
  `./security`. Setup-only subpaths (stores, schema, codegen, test kits,
  contracts, management APIs, browser-only UIs) stay out. A new middleware,
  guard, `Bun.serve` wrapper or message path goes on the list;
  `checkRequestEntries` (in `bun run test:scripts`) fails an entry that is no
  longer an `exports` key for its file, or that the root now reaches.
- **Selectors** name a package (`encryption`: its root and its request
  entries), an entry (`encryption/server`) or a label. A run with selectors
  merges those entries into the baseline and leaves the rest as recorded, each
  with its own `bunRevision` and `recordedAt`, so record a new entry that way
  rather than rewriting the file.
- **Bun counts only the code an entry runs**: what it does on import and what
  that calls (a callback handed to `Bun.serve` included); an exported function
  nothing calls on import is not counted (measured on 1.5.0-canary.1+a3eb13914
  with a one-file probe). So an entry that only exports functions records no
  share (@bunnery/encryption's root, `./client` and `./server`), and a request
  entry's figure is its import's work, not one request's. Bun's report still
  reads "found no slow code" then (oven-sh/bun#51099).
- `--compare` reports what moved and never fails on it, since the counts
  change with Bun's canaries. A run of several entries is heavy (about 20 s
  and 3 cores per large entry): through the wrapper. `--raw <dir>` keeps the
  outputs; `--from <dir>` reads them back without running.

**Router speed stays the same or improves** (the user's rule, 2026-10-17).
Its guard is `benchmarks/router-guard.ts` against `baselines/router.json`
(`--compare`; `--roots base=<dir>,pr=<dir>` is an A/B of two checkouts).
**But no speed comparison runs without the user's yes** for that change (the
user's decision, 2026-10-20, after chained 20–40-minute A/Bs stalled the
machine): no router-guard A/B, no bench `--compare` and no re-recorded
baseline. An agent that thinks a change needs one asks first; once the user
schedules speed work, its A/Bs are allowed for that work. Tests, the Nest
matrix, consumer-check and the examples are unaffected.

## Schema sync (`bun-jobs`, SQL and MongoDB)

The schema is created with `IF NOT EXISTS`, so a table an earlier version
created keeps its original shape for good — which means every schema
improvement that ships with an upgrade otherwise reaches new installs only.
`syncSchema` is how a deployment that already has tables gets them.

```ts
new SqlDriver({ url, syncSchema: true })          // on connect
await driver.syncSchema()                          // or explicitly
await driver.syncSchema({ dryRun: true })          // plan, change nothing
await driver.syncSchema({ alterColumns: true })    // including the rewrite
```

**Safe by default, and the split is the point.** Adding a column, dropping an
index or rebuilding one cannot stall a running queue on Postgres (the index
work is `CONCURRENTLY`) or on MySQL/MariaDB (InnoDB builds online, apart from a
brief metadata lock). **SQLite is the exception:** an index build locks out
writers until it finishes (measured ~1.7 s of blocked inserts on a 2M-row
table), so its `create-index` changes report `blocking: true` — the default
sync still makes them. Changing a column's *type* rewrites the table under a
lock that blocks every reader and writer, so it is reported with
`blocking: true` and `applied: false` unless `alterColumns` asks for it. Every
change comes back either way, so `dryRun` is a plan.

Measured against a table built the way an older version would have built it
(`jsonb` columns, five plain indexes), 5,000-job bulk enqueue: 25,189/s before,
26,825/s after the safe sync, 30,756/s once `alterColumns` runs too.

Two rules that keep it from doing harm:

- **It only drops indexes it named.** SQL matches the driver's own `ix_`
  convention; MongoDB names indexes after their key pattern, so one this driver
  no longer defines is indistinguishable from one somebody added by hand — there
  it drops only names on an explicit `RETIRED_INDEXES` list.
- **A column whose declared type is not what the engine reports back is
  exempt** (`retype: false`). `BIGSERIAL PRIMARY KEY` comes back as `bigint`,
  so comparing the strings would propose a nonsense rewrite on every sync
  forever. The baseline test — a freshly created schema must report no drift —
  is what catches this class of bug.

## @bunnery/ui (the browser UIs)

`packages/ui` (`@bunnery/ui`, plan
[`docs/plans/bun-ui/`](docs/plans/bun-ui/README.md)) holds every browser UI,
one subpath each, laid out **layer first** so the packaging recipe's one
`lib/` → `dts/` build holds:

- **`lib/<ui>/`** — a UI's server, Bun only (`lib/jobs/`: `jobsUi(options)`
  returns a @bunnery/common router serving the HTML shell, with the injected
  config, CSP and SRI, and the hashed assets). It validates its own options
  and builds on the kit; its `assets.ts` and `shell.ts` are thin bindings of
  the kit's (its name, its config element, its error class), keeping the
  names they had.
- **`lib/<ui>/browser/`** — the UI's browser-safe config contract, imported
  by both sides and published as `/<ui>/browser`. It must stay free of
  runtime imports beyond constants (the bundle-safety and entry-isolation
  tests catch anything else crossing).
- **`lib/kit/`** — what the UIs share (BU-4): `serve.ts` (`createUiRouter`:
  the shell, `/assets/:file`, the UI's extra routes, its guards and
  `authorize`, problems under the UI's own URN), `shell.ts` (the shell
  renderer for any config element, `cspHeader`, the nonce), `connect.ts`
  (`connectSources` for an API-and-socket UI, `documentOriginSource` for a
  document), `assets.ts` (`dist/<ui>/` and `app/<ui>/main.tsx` from the UI's
  name, SRI, the in-memory build), `options.ts` (mount path, theme, CSRF
  header, the options every UI takes), `unauthorized.ts`; `lib/kit/browser/`
  is its browser-safe half. **It never imports a domain package**: whatever
  must throw takes an error factory from the UI (`fail`), so `jobsUi()`
  throws @bunnery/jobs' `ConfigError`, `docsUi()` @bunnery/common's, and nothing else
  needs @bunnery/jobs. A new UI (`/security`) is a `lib/<ui>/` on these.
- **`lib/index.ts`** — the root `.`: only the domain-free, browser-safe
  shared surface (`UiTheme`, the `unauthorized` types and defaults,
  `ASSET_CACHE_CONTROL`). Never a UI.
- **`app/<ui>/`** — the browser: React 19, TanStack Query, bundled by
  `Bun.build`. One DOM project for every UI (`app/tsconfig.json`).
- **`app/kit/`** — the design system every UI's app is built on: the tokens
  and base styles, the components (`Button`, `Dialog`, `JsonView`, `Tabs`,
  `Pager`, the toasts, …), the router (`routing.ts`, which
  `app/docs/routing.ts`, the `./docs/embed/routing` entry, re-exports), the
  theme, the `unauthorized` hook, and `idle/` (the idle timeout's tracker,
  popup and lock screen over four calls a UI supplies: @bunnery/security plan
  `idle-timeout.md` §9, wired into a UI from PR-IT5; its DOM tests in
  `__tests__/kit/app/`, its Chrome checks in `__tests__/kit/e2e/idle.e2e.test.ts`
  over a fixture page). The few components that must recognise a
  UI's own `ApiError` or reset its queries (`ErrorView`, `ProblemBanner`,
  `ConfirmDialog`, `ScreenErrorBoundary`) take it as a prop; each UI binds
  them in `app/<ui>/components/` (a few lines each), and so `app/<ui>/theme.ts`
  binds the kit's theme to its storage key. Nothing in `app/kit/` imports
  `app/<ui>/`.
- **`__tests__/<ui>/`** — `server/`, `app/` (with a `tsconfig.json` that
  extends `app/tsconfig.json`, for `bun test --check`'s nearest-config rule),
  `e2e/`; `__tests__/harness/` the DOM harness every UI's app tests share,
  `__tests__/kit/` the kit's own tests; the package-wide `packaging.test.ts`,
  `entryIsolation.test.ts`, `treeShaking.test.ts` and `budget.test.ts` sit in
  `__tests__/`.
- **`guides/<ui>.md`** — each UI's guide; `README.md` is the index.

**Domain packages are optional peers scoped per entry.** @bunnery/jobs is an
optional peer only `/jobs` (and `./lib/jobs/*`) needs: `consumer-check.json`
lists `peers: ["@bunnery/jobs"]` on those spellings, so
`checkPeerScopes` fails a declaration reaching it from any other entry and the
consumer check proves every other entry in a consumer without it.
`__tests__/entryIsolation.test.ts` walks each `exports` entry's run-time
import graph on every `bun test` against its allowed `@bunnery/*` row
(and no `node:*`/`bun` from a browser entry), with negative controls. A new
`exports` key needs a row there.

**The page frame is the kit's, in every UI (the user's rule, 2026-11-15,
#785).** Where content sits on a wide screen is the `layout` option
(`{ align, scope, maxWidth }`, centred content at 1400px by default), checked
by `resolveLayout` in `lib/kit/options.ts`, carried in each UI's config as
`layout`, applied by `app/kit/layout.ts` before the first render, and drawn
by the kit's base styles (`.screen`, `.app-body`, `.app-header` under
`data-align`/`data-layout-scope`, `--content-max-width`). A UI never sets its
own page width or alignment: its screens use the `.screen` class inside the
kit's frame (`.app`/`.app-main`, or a padded wrapper like `.docs-viewer`),
its server function takes `layout` and puts `resolveLayout(options.layout,
fail)` in its config, and its boot calls `applyLayout`. A new UI is added to
the UI lists of `__tests__/jobs/server/layout.test.ts` and
`__tests__/jobs/e2e/layout.e2e.test.ts`, which measures every UI's screen in
Chrome at 2560px; `docsRouter`'s self-hosted viewer passes it through
(@bunnery/ui 3.3.0 or later). The same goes for any option every UI shares, as
`theme` does: it lives in the kit, never in one UI.

**Embedding is the kit's too (the user's decisions, 2026-11-18).** `shell:
"full" | "tabs" | "none"` (`resolveShell`; named for the user's word, not
"chrome", which reads as the browser) sets how much of its own frame a UI
draws, and `mountJobsUi`/`mountSecurityUi`/`mountDocsUi` (`./<ui>/mount`, with
`./<ui>/mount.css`) render it into a host app's element, with no iframe, so
the host's side menu lists the UI's sections. The mount CSS is unlayered and
scoped under `[data-bun-ui="<ui>"]` after an `all: revert` guard, and
keyframes are named `bun-ui-<ui>-<name>`: an `@layer` lost to any unlayered
host rule (measured in Chrome). **Every text field has an example
placeholder and every select an empty "Choose a …" first option**: the user's
rule, guarded across `app/{jobs,security,docs,idle,kit}` by
`__tests__/placeholders/placeholders.test.ts`, with negative controls.

**Every UI ships a prebuilt mount and a host-React embed (the user's rule,
2026-12-23):** "That should be the default for all bunnery ui
implementations to have a prebuilt mount and a host react embedded entry."
The mount (`./<ui>/mount`, `./<ui>/mount.css`) is prebuilt with React
bundled in, for any host. The embed (`./<ui>/embed`) is the UI as TSX
source that a host's own React 19 app bundles with its own React. The
pattern to copy is `./idle/embed`:
- its runtime is the source (`app/idle/embed.ts`), and its types are a
  declarations facade (`lib/idle/embed.ts`);
- `react` and `react-dom` are optional peers that only the embed entries
  list in `consumer-check.json` (`packaging.test.ts` checks that);
- its screens render through a portal into a scoped
  `<div data-bun-ui="<ui>">` styled by the same `mount.css`, and it imports
  no stylesheet itself, so the kit's unscoped CSS never reaches the host's
  page (`treeShaking.test.ts` checks that).

Mount and embed share one core, so they can't drift. Today: **docs**
(`./docs/mount` and `./docs/embed`, the older source-typed shape) and
**idle** (`./idle/mount` and `./idle/embed`, #1219), **jobs** and
**security** (`./jobs/embed` and `./security/embed`, #1225:
`<JobsConsole>` and `<SecurityConsole>`, which render inline in the
host's layout rather than through a portal, take `location` beside
`onNavigate`, and an optional `queryClient`, the host's, seen through
`app/kit/hostQueryClient.ts` so the UI's keys and resets stay apart from
the host's) comply. A new UI ships both from the start.

**Two build outputs, both gitignored, both built on `prepack`:** `dist/<ui>/`
is a UI's browser bundle (`bun scripts/build.ts`), `dts/` the declarations of
`lib/` (`bun run build:types`). `app/**` and the tests never reach `dts/`,
with one exception (the user's decision, 2026-12-25, #1297): the docs
embed's entries (`./docs/embed`, `./docs/embed/*`), whose declarations
`scripts/build-declarations-embed.ts` generates from their `app/` source with
TypeScript 7 into `dts/app/` (CSS imports removed, specifiers explicit, `lib/`
named at its `dts/` mirror), after running the shared
`build-declarations.ts`. React and TanStack types reach `dts/` only through
an embed's facade (`lib/idle/embed.ts`) or those generated declarations,
behind the optional peers the entries alone declare (`checkPeerScopes`, the
consumer check).

**DOM tests — rules learned the hard way.** `bun test` shares globals and
modules across files, so order leaks are real, and every UI's tests share one
serial `--randomize` process:

- Call `setupDom()` from the UI's `__tests__/<ui>/app/dom.ts` at the top
  level of every DOM test file, and take `render`/`fireEvent`/… from there.
  It registers happy-dom for the file and unregisters it after, so its
  `fetch`/`Response` never reach a server test. That `dom.ts` binds the
  harness (`__tests__/harness/dom.ts`, `setupDom({ url, preload })`) to the
  UI's mount and its lazy screens; its `register-dom.ts` registers at that
  mount when imported.
- Never import `react-dom`, `@testing-library/react` or `app/<ui>/boot`
  statically in a test: react-dom decides at evaluation whether a DOM exists,
  and loaded before happy-dom its `onChange` never fires. `dom.ts` loads it
  dynamically.
- `dom.ts` makes TanStack Query re-ask `isServer` per call. query-core
  otherwise decides once, at load, and a DOM-less file loaded first leaves
  every later polling test with no timers.
- `__tests__/harness/domLeak.test.ts` is the guard over **all of
  `__tests__/`**: every file reaching a `register-dom` (or the harness's
  `dom.ts`) calls `setupDom()`, none reaches react-dom statically.
- Absence is asserted with the plain matchers (`expect(el, "the pager")
  .toBeNull()`, `.toHaveLength(0)`). Until Bun 1.5.0 a failing `toBeNull()`
  on an element in a large DOM tree could pass silently
  (oven-sh/bun#37310), so the tests went through helpers that compared
  first; 1.5.0 fixed it and the development floor is 1.5.0.
- The suite must pass under `bun test --randomize`, not just in file order.

**Pre-merge gate:** `bun scripts/typecheck.ts`; `bun run lint`,
`bun run format:check` and `bun run check:client` in the package; `bun run test` plus `bun run test:seeded`, three seeds
(serial shards — the only check left for order leaks, since `--parallel` isolates
files); and
`bun run-all.ts` in every `examples/ui/<ui>` and in `examples/nest`
(and `examples/common/13-api-docs` for a `/docs` change).

**Messages (localisation).** A UI's text comes from `defineMessages()`
catalogues beside its screens (`app/kit/i18n/`). `bun run gen:messages` in
@bunnery/ui writes, from the catalogues each UI's page and mount reach,
`lib/<ui>/browser/messages.gen.ts` (the key union, text type, argument
table and `checkMessages`), `app/<ui>/locales.gen.ts` (a loader per
built-in language, each its own chunk) and `app/<ui>/locales/locale.<tag>.ts`
(the pseudo-locales `en-XA`/`ar-XB`, and each translation merged);
`bun run check:messages` fails while they are stale.
`bun run i18n:extract` writes the translators' English
(`app/<ui>/locales/en.json`, `app/kit/locales/en.json`, with each
message's JSDoc in `en.notes.json`), and `bun run i18n:check` fails while
it is stale or a translation (`<locale>.json` beside it) is not whole, does
not parse, or differs from the English in arguments, tags or plural
categories. `__tests__/i18n/catalogues.test.ts` runs all of them in
`bun run test`. Two ratchets cover the move onto messages:
`__tests__/i18n/hardcoded.test.ts` (text written into the code, with
`KNOWN_HARDCODED`) and `__tests__/i18n/logicalCss.test.ts` (physical CSS
sides, with `KNOWN_PHYSICAL`). Both lists only shrink: a file not on them
fails on its first finding, and a listed file that is clean fails until its
line is deleted.

### The jobs UI (`/jobs`)

**Mounting.** Beside the API, each at its own `basePath`; the UI's must not
equal or sit under the API's (`jobsUi()` throws a `ConfigError`):

```ts
import { jobsUi } from "@bunnery/ui/jobs";
const api = createJobsApi({ jobs, basePath: "/admin/jobs-api", authorize });
const ui = jobsUi({ api, basePath: "/admin/jobs" });   // or apiUrl: "..."
app.use(api.basePath, api.router);
app.use(ui.basePath, ui.router);
```

**Browser safety.** `app/jobs/**` imports @bunnery/jobs **only** from
`@bunnery/jobs/api/contract`, the browser-safe entry. A value import
from the package root would pull drivers, @bunnery/common and `node:*` into the
bundle. `__tests__/jobs/app/pkg/bundle-safety.test.ts` builds the real app and
fails on any server marker, with a negative control.

**Bundle and dev fallback.** `bun scripts/build.ts` (run on `prepack`) writes
`dist/jobs/`. Without one — the normal state in the repo — `jobsUi()` builds
`app/jobs/main.tsx` in memory on the first request, once per process, and logs
one `info` line saying so; `dev: true` always builds, `dev: false` requires
`dist/jobs/`. **A `dist/` left behind hides later changes**: unset, `dev`
prefers a `dist/<ui>/` that exists, and anything that packs the package
(`prepack`, so `consumer-check.ts`) writes one, which `git status` does not
show. When a UI change does not appear, check `ls -ld packages/ui/dist/*`
before debugging; delete it and restart (the build is once per process), or
pass `dev: true`, as the playground does (2026-09-22: a stale build hid a
day of changes). `__tests__/budget.test.ts` caps each UI's entry module and
every other chunk (`BUNDLE_BUDGETS`, a row per UI, raised only deliberately,
per its comment).

**Its DOM tests**, beyond the rules above:

- `setupDom()` preloads every lazy screen named in
  `app/jobs/screens/lazy.tsx`, so `React.lazy` resolves in microtasks and
  fake-timer tests do not depend on which file ran first.
- `__tests__/jobs/app/unmountLeaks.test.tsx` is the guard that replaced
  `@eslint-react`'s dropped `web-api-no-leaked-*` rules: the real app under
  StrictMode, live on, over a `HandleLedger` (`handleLedger.ts`) recording
  every timer, frame, window/document listener, socket, observer and fetch,
  with a negative control per kind (`cleanupPairs.test.ts`, over `app/jobs`
  and `app/kit`, is only a static tripwire). The ledger is the jobs UI's:
  it is built on the live client's fake socket. A new screen gets a case that asserts its **start** (its
  TanStack interval, its channels in `socket.held`, for a live screen an
  event and the 250 ms coalescing timeout open), then **Phase A** (navigate
  to `/docs`: channels released, timers closed) and **Phase B** (`cleanup()`,
  `nativeSleep(20)`, `queryClient.clear()`, `nativeSleep(20)`,
  `assertNoneOpen()`; that order is measured). Await every `act`: one left
  un-awaited, or a case cut off by the test timeout, breaks React's act scope
  and every later test in the file records nothing.
- Tests importing the @bunnery/jobs package root (real-API integration,
  bundle-safety) live in `__tests__/jobs/app/pkg`, a DOM-free project
  typechecked by its own `typecheck.test.ts` and by `scripts/typecheck.ts`;
  they load the DOM side by dynamic import.

**The guide is parsed.** `guides/jobs.md`'s `### What each element needs`
table is read by `examples/ui/jobs/04-screens/permissions.ts`, which fails
on any drift from the UI's rules. A change to a row is a change to that
example: report it to the examples session before merging.

**E2E.** `__tests__/jobs/e2e/*.e2e.test.ts` drive the real app in headless
Chrome through `Bun.WebView`, against a real `createJobsApi`; they skip
visibly when no Chrome is found (`BUN_CHROME_PATH` points at one).

**The typed client (the pilot, typed-client plan §11).** The summon domain
(`app/jobs/api/summon.ts`) calls the API through `@bunnery/client`
(`app/jobs/api/typed.ts`, over the app's own `fetch`, headers and `ApiError`),
typed by `app/jobs/api/routes.gen.ts`: generated from the document a real
`createJobsApi()` serves (`scripts/jobs/routes-openapi.ts`) and committed. A
@bunnery/jobs change to a route, a schema or an error code makes it stale:
`bun run gen:client` in @bunnery/ui rewrites it, and that change lands with
the @bunnery/jobs one. `bun run check:client` (and
`__tests__/jobs/server/routesGen.test.ts`, in `bun run test`) fails while it
is stale. The other domains still use `ApiClient.request`.

### The docs viewer (`/docs`)

`docsUi(options)` (`lib/docs/`) serves one OpenAPI 3.1 or AsyncAPI 3.0
document's viewer (`app/docs/`) under a strict self-only CSP; it needs no
peer (@bunnery/common's `ConfigError`). Its other entries:

- **`/docs/hosted`** (`lib/docs/hosted.ts`) — what @bunnery/common's `docsRouter`
  `"self-hosted"` viewer loads, lazily with `createRequire` and no static
  import (`bun-common/lib/docs/selfHosted.ts`, `SELF_HOSTED_PACKAGE`): @bunnery/ui
  is an **optional peer of @bunnery/common**, and @bunnery/common is @bunnery/ui's runtime
  dependency, so the two name each other without a publish-order cycle.
- **`/docs/embed`, `/docs/embed/*`** — the viewer's screens as **TSX source**
  (`default` points into `app/docs/` or `app/kit/`; `types` at the
  declarations generated from it under `dts/app/`, above), for a host app
  that bundles them, with `react`, `react-dom` and `@tanstack/react-query`
  as optional peers those entries alone list. The jobs app's docs section takes its types
  and the `/context` and `/errors` subpaths **by this name**
  (`@bunnery/ui/docs/embed`), a package self-reference, and the screens
  from their own modules, never from the barrel, which imports the screens'
  stylesheets (`__tests__/embedStyles.test.ts`). The self-reference is
  measured to resolve under `Bun.build`, `bun test` and `bun check`, with or
  without the workspace symlink. The consumer check checks them as browser
  entries under TypeScript 6.0 (before #1297 a host's checker read their
  source and failed with TS2882, TS5097 and TS2307);
  `entryIsolation.test.ts` walks them.
- **`/docs/browser`** — `DocsUiConfig`, the element id, the extension
  prefixes and the `unauthorized` helpers (`lib/kit/browser/unauthorized.ts`).

`__tests__/budget.test.ts` caps its bundle (its row);
`__tests__/docs/server/bundle-safety.test.ts` proves no server marker reaches
it; `__tests__/docs/e2e/smoke.e2e.test.ts` loads it in headless Chrome, opens
an operation and asserts no CSP violation. The `unauthorized` option's code
is the kit's (`lib/kit/unauthorized.ts`, `lib/kit/browser/unauthorized.ts`,
`app/kit/unauthorized.ts`), shared with `jobsUi()`.

### The security UI (`/security`)

**Mounting.** Beside `createSecurityApi`, each at its own `basePath`; the
UI's must not equal or sit under the API's (`securityUi()` throws
@bunnery/common's `ConfigError`), while the API's may sit under the UI's (the
UI's router leaves the API's paths to it):

```ts
import { createSecurityApi } from "@bunnery/security/control";
import { securityUi } from "@bunnery/ui/security";
const api = createSecurityApi({ store, authenticate, owners, stepUp, signing, audit, bans, basePath: "/admin/security-api" });
const ui = securityUi({ api, basePath: "/admin/security" });   // or apiUrl: "...", breakGlass
app.use(api.basePath, api.router);
app.use(ui.basePath, ui.router);
```

**Browser safety.** `app/security/**` imports @bunnery/security **only** from
`@bunnery/security/control/contract` (types and constants, no
runtime import). `__tests__/security/server/bundle-safety.test.ts` builds
the real app unminified and fails on any server marker (`node:`/`bun:`
specifiers, `Bun.serve`, `createSecurityApi`, `memoryStore`, …), with a
negative control.

**Its DOM tests**, beyond the rules above: `__tests__/security/app/dom.ts`
binds the harness at `/security` and preloads every on-demand screen and
analytics panel (`app/security/screens/lazy.tsx`); `renderApp.tsx` renders
the real app over `mockApi.ts`, a fake API typed by the generated route map
(`Routes`), whose `defaultRoutes()` grant everything unless a permission
table is given. `mount.test.tsx` covers `mountSecurityUi` and its teardown
under the `HandleLedger`.

**E2E (PR-U6).** `__tests__/security/e2e/harness.ts` (`startHost`) serves
the real app beside a real `createSecurityApi()` on port 0: operators from
an `op` cookie (`alice`, `bob` for the second approver), a step-up page
that posts back to the opener, two-person approvals, agents, and alerts to a
loopback webhook. `a11yChecks.ts` holds the page-side checks (landmarks and
one `h1`, names, placeholders, contrast in both themes, visible focus, no
sideways scroll), which `a11y.e2e.test.ts` runs on every screen at 375 and
1440 px with a planted negative control (`PLANT`); `flows.e2e.test.ts`,
`screens.e2e.test.ts` and `smoke.e2e.test.ts` drive the flows. They skip
visibly without Chrome.

**The guide is parsed.** `guides/security.md`'s `### What each element
needs` table is read by `examples/ui/security/01-screens/permissions.ts`,
which checks every row's gate against the API's permissions and the nav,
with negative controls for each kind of drift. A change to a row is a
change to that example.

**The typed client.** `app/security/api/client.ts` calls the API through
`@bunnery/client`, typed by `app/security/api/routes.gen.ts`:
generated from the document a real `createSecurityApi()` serves
(`scripts/security/routes-openapi.ts`) and committed. A @bunnery/security change
to a route, a schema or an error code makes it stale: `bun run gen:client`
in @bunnery/ui rewrites it (with the jobs UI's), and that change lands with the
@bunnery/security one. `bun run check:client` fails while it is stale.

## Dependency policy

Prefer native/Bun APIs and the in-repo helpers over third-party libraries;
keep the dependency surface small.

- @bunnery/common's small/old deps were replaced with native code in
  **`packages/common/lib/utils/native.ts`** (type guards, `get/set/merge/
  cloneDeep/orderBy/omit/pick/each`, `etag`, cookie parse/serialize/sign,
  `fresh`, `rangeParser`, `appendVary`, `encodeUrl`, `getPort`,
  `createDeferred`, `waitUntil`, `sleep`, `withTimeout`, `computeBackoff`,
  `retry`, `serializeError`/`deserializeError`, `jsonClone`, `Mutex`,
  `Semaphore`) and **`lib/cors.ts`** (native CORS).
  `lib/index.ts` re-exports them via `export * from "./utils/native"`.
- `qs` → `picoquery` for query parsing (`DEFAULT_PARSE_QUERY_OPTS` uses
  `nestingSyntax: "js"`, `arrayRepeat: true`; strip a leading `?` before
  parsing).
- `accepts` and `type-is` → `lib/utils/accepts.ts` and `lib/utils/typeIs.ts`
  (4.4.0), which answer as Express 5's `accepts` 2.0 and `type-is` 2.1 do.
  Those packages stay devDependencies for the differential test alone
  (`negotiation.differential.test.ts`).
- **Kept deliberately** (parsers where native is insufficient):
  `busboy`, `file-type`, `tldts`, `mime`.
  `@routejs/router` was replaced by BunRouter's own routes: its path and host
  compilers are ported in `lib/utils/routejsPath.ts` (MIT) and its `Route` is
  `lib/utils/route.ts`, held to 600 recorded cases by
  `__tests__/routejsPath.test.ts` (`fixtures/routejs-vectors.json`).
  - `tldts` is the public suffix list behind `req.subdomains`
    (`lib/utils/subdomains.ts`), since 4.4.0 in place of `parse-domain`, which
    stays a devDependency for the differential test alone
    (`subdomains.differential.test.ts`).
  - `mime` sits behind `lib/utils/mimeTable.ts`: the common types are
    answered from a built-in table with `mime`'s answers, and `mime`'s full
    table loads only on a miss (`mimeTable.test.ts` holds the two equal).
  - `file-type` sits behind `lib/utils/sniff.ts`: JPEG, GIF, WebP and still
    PNG uploads are recognised synchronously with `file-type`'s answers, and
    it loads only for any other file (`sniff.differential.test.ts`).

Before adding any dependency, check whether a Bun API or `native.ts` already
covers it; add new helpers to `native.ts` rather than new deps.

### Packaging types (declarations ship; sources ship alongside)

A published package ships built `.d.ts` + `.d.ts.map` in `dts/` next to its
`.ts` sources in `lib/`. Bun runs `lib/` (`main` and every `exports` `default`
point there; no JS is emitted); the type checker reads `dts/` (`types` and
every `exports` `types` condition). The maps point back into `lib/`, so
go-to-definition lands on real source. All fourteen packages do this (for
@bunnery/ui, `dts/` sits beside `dist/`, its prebuilt browser bundles). The recipe is
four files — `tsconfig.build.json` and `scripts/build-declarations.ts` copied
unchanged (keep the copies identical), a `consumer-check.json`, and
`__tests__/packaging.test.ts` — plus the `package.json` fields below, `dts/`
in the package `.gitignore`, `./scripts/**/*` in its `tsconfig.json`
`include`, and a `__tests__/messages.test.ts` guard against plan citations
(see [No internal references in public documentation](#no-internal-references-in-public-documentation)).

- **Workspace protocol and catalog**: packages name each other `workspace:^`
  and take a devDependency that two or more share at one range from the root's
  `workspaces.catalog` (`catalog:`); `bun pm pack` rewrites both, `npm pack`
  and `npm publish` from a package directory do not, so publishing is
  `bun scripts/publish.ts` (`docs/releasing.md`), and `scripts/pack-guard.ts`
  fails a tarball that still names either (publish and consumer-check run it).
- **A new package is published by `scripts/publish.ts` once it has**: the
  lerna version, `publishConfig.access: "public"`, `files`, a `sideEffects`
  field (below), a `prepack` that builds its declarations, a `LICENSE`, a
  `consumer-check.json`, and `workspace:^` internal dependencies
  (`docs/releasing.md`, "A new package"); the script refuses one without and
  needs no list.
- **Browser-facing code is tree-shakable** (the user's rule, 2026-11-08):
  ESM and named exports; no module-level side effects except stylesheet
  imports; subpath exports per area; no server-only module reachable from a
  browser entry. Every published `package.json` declares `sideEffects`, true
  for the whole package: `false`, or the exact modules with an effect at
  load (@bunnery/ui `["**/*.css", "./app/*/main.tsx", "./app/docs/embed.ts"]`; @bunnery/common its four
  `lib/contract/` modules that install the logger resolution; @bunnery/jobs and
  @bunnery/cache their process and thread entries; @bunnery/security its `./lib/testing/crossprocess-worker.ts` (the store conformance kit's second process, which runs at load); @bunnery/sql `false`; @bunnery/auth `false`; @bunnery/i18n `false`; @bunnery/signatures `false`; @bunnery/create `false` (its command's `if (import.meta.main)` start runs nothing when imported); @bunnery/nest `false`, its decorators
  applied by call staying on classes in their own module). A module that only
  re-exports drops its bare imports with it, so the importer of an effect
  module is listed too. The check is each package's
  `__tests__/treeShaking.test.ts`, in all fourteen: `Bun.build` a one-export app
  (@bunnery/jobs, @bunnery/cache, @bunnery/nest, @bunnery/security, @bunnery/sql, @bunnery/auth and @bunnery/create target Bun), assert its bytes stay under a
  measured bound, and that each listed effect survives, with negative controls
  on a copy of the package with the field removed or narrowed. Bun at run time
  ignores the field, so no other suite can show it wrong, and a wrong `false`
  silently drops real effects in users' builds: the list is proved, not
  assumed.
- **Build**: `bun run build:types` (`scripts/build-declarations.ts`, also run
  on `prepack`). It runs `tsc -p tsconfig.build.json` — tsc, because
  `bun check` never emits; TypeScript 7's, below — (`emitDeclarationOnly`,
  `declarationMap`, `rootDir` `lib`, `outDir` `dts`), then rewrites every
  relative specifier in the declarations to `.js`/`/index.js` — tsc copies our
  extensionless specifiers verbatim, and `node16` consumers cannot follow
  them — then verifies: explicit specifiers, map sources published, `exports`
  targets exist, every `lib` module has a declaration, no import of a package a
  consumer may not have. `dts/` is gitignored. Never run `tsc -p
  tsconfig.build.json` by hand; the rewrite is not optional.
- **TypeScript 7 emits** (the user's decision, 2026-12-18). The emit runs
  TypeScript 7's native `tsc`, installed as the devDependency
  `"typescript-7": "catalog:"` (the root catalog's
  `"npm:typescript@7.1.2"`, pinned exactly) in the root and every published
  package, beside `typescript` 6.0.3. Both are needed: TypeScript 7 ships no
  JavaScript compiler API, and the verify step's parser
  (`ts.preProcessFile`/`createSourceFile`), `scripts/docsCheck.ts`, the
  template's `check-types.ts` and the editor use 6's. `typescript` 7.1.2's
  `bin/tsc` is a small launcher that execs the native binary from
  `@typescript/typescript-<platform>-<arch>` (an optional dependency; the lock
  lists all 21, an install fetches the host's), and its `exports` do not
  expose the bin, so `emitter()` resolves `typescript-7/package.json` and
  runs its `bin.tsc` by path, refusing anything but a 7.x. Never `bunx tsc`
  for it: both packages name their bin `tsc`, and `node_modules/.bin/tsc` is
  6's. Measured on 2026-12-18, the emit alone for all eleven packages took
  6.0 s (0.05–1.0 s a package) against 142 s with tsc 6 (1.7–34 s), at a
  load of 13–20; `build:types`, verify included, 25.6 s against 163 s at
  about 31. The output matched tsc 6's but for 19 of 859
  declarations (auth 1, common 2, jobs 12, security 4): unions and properties
  printed in another order (the checker reads the same types), the maps
  without `"sourceRoot": ""`, `reply.redirect` emitted as a namespace's
  `export { redirect }` with its JSDoc instead of a `var` (a consumer can no
  longer assign it), and nested `readonly` dropped under a `const` type
  parameter when a property's value is an identifier
  (microsoft/TypeScript#64059). That last changes the types, so
  `liveContract` (@bunnery/common) and `liveChannel()` (@bunnery/security)
  pass their spec `as const`, which keeps their declarations byte-identical to
  tsc 6's; `scripts/__tests__/declarationReadonly.test.ts` emits both and
  fails if a nested property is not readonly, for a consumer type-checked by
  TypeScript 7 too, with a fixture of the bare pattern as its negative
  control. A new value of that shape needs the same, and a row there. A
  TypeScript 7 upgrade changes the catalog entry (and the template's own
  `typescript-7`), then a plain `bun install` at the root.
  **Next, `bun build --dts`**: its output is byte-identical to tsc 7.1.2's for
  all eleven packages, but it writes no `.d.ts.map` (go-to-definition into
  `lib/` would be lost) and stable 1.4.5 writes nothing. It replaces this once
  a stable Bun writes the maps (oven-sh/bun#51121); the prototype of the
  switch is `../_scratch/bunnery/bun-dts/prototype.diff`.
- **`exports`**: every entry is `{ "@bunnery/source": lib, "types": dts,
  "default": lib }`, in that order. Keys: `.`, one explicit key per directory
  with an `index.ts` (a `./lib/*` pattern would map `lib/multipart` to a
  nonexistent `lib/multipart.ts`), `./lib/*.ts`, `./lib/*.js`, `./lib/*`,
  `./package.json`. Never a fallback array: Bun does not fall through one at
  runtime. `__tests__/packaging.test.ts` asserts the shape.
- **In-repo resolution**: `tsconfig.base.json` sets `customConditions:
  ["@bunnery/source"]`, so the workspace always type-checks against `lib/`,
  never a stale `dts/` a previous pack left behind (measured: without it, a new
  export read as `TS2305` until someone rebuilt). Consumers never set it.
  `scripts/typecheck.ts` passes with `dts/` present and absent.
- **Acceptance**: `bun scripts/consumer-check.ts packages/<pkg> [--baseline
  <file>]` packs the package, installs the tarball outside the repo and checks
  every spelling in `<pkg>/consumer-check.json` under `bundler` / `bun-init` /
  `node16` (+ `browser` for browser entries) × `skipLibCheck` on/off, asserts
  each named export is not `any`, scans the shipped declarations for leaked
  imports, and imports each spelling under Bun. Only an `OK` cell passes: any
  `PROBE-ERRORS` (a probe snippet that does not type-check, which hides the
  assertion it carries), `UNRESOLVED`, `ANY` or `LIB-ERRORS` cell, a failing
  runtime import, a leak and a browser environment leak each fail the run (exit
  1, one line per problem). With `--baseline`, a problem the baseline already
  had in the same status is known and passes; a cell that was `OK` is
  `NEW-BROKEN`.
  Each run packs and installs in a fresh work directory of its own under
  `~/.cache/consumer-check/<pkg>-XXXXXX` (`$XDG_CACHE_HOME` honoured; never
  `/tmp`), so two sessions' runs cannot collide; it is removed when the run
  passes and kept, its path printed, when it fails. `--work <dir>` still
  names one yourself (wiped at the start, kept at the end).
  **`--reuse`** (2026-12-25, the user's yes) skips the checks when nothing
  they read changed: the run still packs and installs (1 to 6 s), then keys
  the verdict by a sha256 over the files inside the package's tarball and
  each workspace dependency's (not the archives, whose timestamps change on
  every pack), every installed package's path and `name@version` in each
  consumer (TypeScript included), `consumer-check.json`, the source of
  `consumer-check.ts` and `pack-guard.ts`, the TypeScript that parses the
  declarations, Bun's version and revision, and the options. A run whose key
  has a stored pure pass (no problem even without a baseline) answers with
  that result, marked `reused`; only pure passes are stored, under
  `~/.cache/consumer-check/reuse/`, so a failure is always checked again.
  One changed byte of a shipped declaration is a new key
  (`scripts/__tests__/consumer-check.test.ts`). `scripts/gate.ts` passes it.
  **One consumer per optional-peer set** (@bunnery/ui plan BU-1): entries without
  `peers` are checked in `consumer/`, which has none of the package's optional
  peers; each distinct sorted `peers` set gets a `consumer-peers-<set>/` with
  exactly those optional peers and none of the others, shared by every entry
  listing that set. So an entry scoped to one peer that also needs another
  fails (`scripts/__tests__/consumer-check.test.ts` has the fixture, and the
  former two-consumer rule passing it as the negative control). The run
  prints each consumer's spellings and install time before the matrix.
  It runs each consumer's own tsc, deliberately not `bun check`: the point is
  what a consumer on TypeScript 5.9, 6.0 or 7.0 sees.
  **`consumerLib`** in `consumer-check.json` adds `lib` entries to every
  consumer's compiler options in every column, for a package whose required
  peer's declarations need one: @bunnery/auth sets `["DOM"]`, because better-auth's
  own declarations name `HeadersInit` and `JsonWebKey`, which Bun's types do
  not declare globally (25 errors inside better-auth with `skipLibCheck` off,
  with or without @bunnery/auth). Use it only for a lib the peer needs in every
  app, and say so in the package's README. An entry takes its own
  `consumerLib` too, added to that entry's cells alone, for an entry whose
  optional peer needs the lib: @bunnery/nest's `./auth` (@bunnery/auth, so better-auth)
  sets `["DOM"]` and its other entries are checked without it.
  @bunnery/common: 92/92 cells OK on TS 6.0 and 5.9, against 34 OK on raw `.ts`.
  @bunnery/ui's jobs entries: 44/44 OK on TS 6.0 (its browser-safe `lib/shared/config` also
  under `browser`), against 28 OK on raw `.ts` (before it became @bunnery/ui).
  @bunnery/nest: 66/66 OK on TS 6.0, against 34/66 on raw `.ts` (its last 8, the
  `./jobs` cells under `bun-init`/`node16`, cleared once @bunnery/jobs shipped
  declarations). @bunnery/jobs: 96/96 OK, against 28/96 on raw `.ts`, with its
  three `api/contract` spellings checked as `browser` entries (no Bun or Node
  types in their graph).
- **`@types/*` backing a type a shipped declaration imports stays a runtime
  `dependency`**, not a `devDependency` (`@types/busboy`; `@types/accepts`
  and `@types/type-is` were too, until @bunnery/common carried its own
  negotiation in 4.4.0). Measured: moved to devDependencies, 30 consumer cells
  broke with `TS7016` in `dts/index.d.ts` with `skipLibCheck` off, and with it
  on the root entry went silently `any`. Exceptions: `@types/bun` stays a devDep
  (runtime-env types the consumer already provides; pinning it risks a version
  clash), with the minimum expressed as an *optional* peer range,
  `peerDependencies["@types/bun"] = ">=1.4.2"`, never a pin; and libs that
  bundle their own types (`file-type`, `mime`, `tldts`) need no `@types`.
- **Re-export third-party types that appear in the public type surface.**
  `lib/index.ts` has `export type { BusboyConfig, FieldInfo, FileInfo } from
  "busboy"` because `MultiPartOptions`/`MultiPartFileRecord`/
  `MultiPartFieldRecord`/`getMultiParts` are built from them. It is not about
  our own emit (removing it causes no `TS2742`); it is the consumer's only way
  to *name* the type. Measured under `bun install --linker isolated`: a
  consumer re-exporting an inferred `getBusBoyConfig()` result gets `TS2883`
  with or without it, the fix TS asks for is an annotation, and `import type {
  BusboyConfig } from "@bunnery/common"` works only with the re-export
  (`TS2724` without), while importing from `"busboy"` directly fails with
  `TS2307` (not a direct dependency of theirs). @bunnery/nest inherits @bunnery/common's
  types transitively, so fixing @bunnery/common usually suffices.
- **A declaration must never import an undeclared package, and imports an
  optional peer only behind an entry that exists for it.** @bunnery/nest's `./jobs`
  is such an entry: `BunJobsApiModule` is written in @bunnery/jobs' types, and
  @bunnery/jobs is an optional peer. The entry says so in `consumer-check.json`,
  `"peers": ["@bunnery/jobs"]`. The build's verify step
  (`checkPeerScopes`) walks the declarations' import graph from every literal
  `exports` key and every `consumer-check.json` spelling, and fails when a
  declaration importing an optional peer is reachable from one that does not
  list it — the root above all. The consumer check installs one consumer
  per optional-peer set: entries without `peers` are checked in one with
  **no** optional peer installed, so a root that reaches one breaks there;
  entries with `peers` in one that has exactly the peers they list. Measured for @bunnery/nest: the root without @bunnery/jobs is 6/6
  OK and loads; `./jobs` without it is `TS2307` ×2 in `dts/jobs/*.d.ts` with
  `skipLibCheck` off, silently `any` @bunnery/jobs types with it on, and "Cannot
  find module" at runtime — acceptable, since that subpath needs the peer.
- **Deep imports into a package without an `exports` map need a file
  extension.** tsc copies `@nestjs/common/interfaces` into the declaration
  verbatim, and a `node16` consumer resolves neither a directory nor an
  extensionless file there (`TS2307`). @bunnery/nest imports
  `@nestjs/common/interfaces/index.js`, `…/cors-options.interface.js` and
  `@nestjs/core/adapters/http-adapter.js`.
- **Annotate a public field whose inferred type is environment-specific.**
  `eventEmitter = new EventEmitter()` emitted `EventEmitter<[never]>`, which
  failed `TS2344` against the consumer's `@types/node` in every strict
  column; `eventEmitter: EventEmitter` fixed it. No `TS2742`/`TS2883` arose
  in @bunnery/nest's emit: its declarations name @bunnery/common types through
  `@bunnery/common`, which exports them.

## Logging (`packages/common/lib/logging.ts`)

`Logger` is **structured, not console-shaped**: six levels (`trace` `debug`
`info` `warn` `error` `fatal`), each `(message: string | Error, fields?)`,
plus `log` (alias of `info`), `child(bindings, { name?, level? })` and
`isLevelEnabled(level)`. No variadic `unknown[]` anywhere — that was the old
shape, and it typed nothing.

- `createLogger({ level, name, bindings, sink, enabled, time })` is the only
  implementation; sinks are `consoleSink({ console, format: "pretty"|"json" })`,
  `multiSink`, `collectSink`. `noopLogger` drops everything;
  `createTestLogger()` returns `{ logger, events }` for assertions.
- An `Error` logged as the message, or passed as `fields.error`, is lifted
  onto `LogEvent.error` — a sink has one place to look.
- **Options accept `LoggerLike`, not `Logger`**: a `Logger`, a bare `LogSink`
  function, or a pino / bunyan / winston / consola / log4js / tslog / NestJS /
  console-like logger. `resolveLogger(input?, fallback?)` returns a `Logger`
  as-is and otherwise detects the shape in a fixed order (pino → bunyan →
  winston → consola → log4js → tslog → Nest → console) and wraps it. Name the
  adapter (`fromPino`, `fromWinston`, ...) to skip detection.
- Adapters are **structural** — nothing imports those libraries. Each builds a
  `LogSink` and reuses `createLogger`, so `child()`, level filtering and error
  handling behave identically underneath any of them; bindings are passed in
  the library's structured slot (pino/bunyan's object argument, winston's
  meta), and adapters default to `level: "trace"` so the wrapped library stays
  the authority on its own threshold, delegating via `isLevelEnabled` when it
  has one.
- `BunRouter.logger` resolves once on first access; `setLogger`/`set logger`
  accept any `LoggerLike`. Call sites use `logger.error("message", { error })`,
  never `logger.error("message", err)`.

Compile-time guarantees are asserted in `__tests__/logging.type-test.ts`
(checked by `bun run check`; `bun test`, even with `--check`, never reads a
`*.type-test.ts`); runtime behaviour and every
adapter's call mapping in `__tests__/logging.test.ts`.

## Router — Express 5 semantics

`BunRouter.handle()` (`packages/common/lib/BunRouter.ts`) is a single-pass
Express 5 pipeline walk over `getMatchedLayers()` — every callback of every
matched route.

- Middleware and error handlers run in **route-registration order**. When
  several **route handlers** match, they also run in registration order by
  default, like Express; the `routeSpecificity` option (or
  `setRouteSpecificity()`) opts into **specificity** order instead — `true` for
  the built-in ranking (`routeSpecificityIteratees` — static beats param, fewer
  params / more regexp constraints win) or a custom comparator — with
  registration order as the stable tie-break.
- A callback with **4 parameters** is an **error handler**.
- A thrown error, a rejected promise, or `next(err)` switches the pipeline to
  *error mode*: regular layers are skipped, only error handlers run (invoked
  as `(err, req, res, next)`).
- An error handler calling `next()` with no argument clears the error and
  resumes normal processing; `next(err)` keeps propagating.
- `next('route')` skips the rest of the current route's callbacks;
  `next('router')` abandons the router.
- A layer is finished when it calls `next()` or sends a **complete**
  response; until then the pipeline waits (`waitForLayer`): for a `next`
  called from a callback, an async handler's promise, a response, or an open
  stream's end. An async handler's `next()` or response moves on without
  awaiting the promise (a later rejection is logged); an open stream
  (`res.write()`) handed on with `next()` stays open for the next layer.
  `handle()`'s `timeout` (the adapters pass their request timeout) fails a
  wait with `Request Timedout` while nothing has been sent, answered without
  the request (`isRequestTimeoutError`). `dispatch()` returns synchronously
  when no layer had to wait. A pipeline that parks (`#park`) gets **one**
  promise for all its waits (`#ensureAsync`); a wake from `next()`, a
  response or a stream's end resumes a microtask later — never inside the
  call that woke it, so `res.send(); next(err)` in one tick still reaches
  the error handlers. The adapters and `fetch()` serve through
  `serveRequest(options, hooks)`, which finishes the request (its `Response`,
  or a stream's as soon as it opens) inside that same promise;
  `awaitPipelineOrStream` remains for a router whose `handle()` is
  overridden.
- An error after the response started still runs the error handlers; one
  none handles destroys a streamed response (`res.destroy`) and is logged.
- A route without its own HEAD handler answers `HEAD` with its GET one;
  socket-free `fetch()` drops the body as `Bun.serve` does (`toFetchResponse`).
  A `HEAD` text or JSON answer with no header set costs about what its GET
  does: `BunResponse#respondToHead` sets the type on the built response (Bun
  writes none for a served `HEAD`, `docs/bun-bugs/`) and builds a socket-free
  one bodiless. A fresh `HEAD` (`If-None-Match: *`) still answers `304`.
- An unhandled error is re-thrown for the adapter's final error handler
  (`setErrorHandler` / `Bun.serve` `error()` callback).
- `use(path, ...)` registers middleware with `group: path`, compiled to a
  **prefix** regex (Express prefix matching); plain `path:` routes are
  exact-match.
- Paths are compiled at registration by a port of path-to-regexp 8.4.2
  (`lib/utils/expressPath.ts`, MIT; the version Express 5.3 runs, and a
  devDependency for its differential fuzz only). Routejs-only forms (`:x?`,
  `:x(re)`) are bridged to the routejs compiler (`lib/utils/routejsPath.ts`);
  a malformed path throws `PathSyntaxError`. Plain paths compile
  byte-identical to routejs, so the RouteTree and the route
  cache treat them as before. Matched params are cached with the
  pipeline and frozen there; each request gets its own writable copy
  (`lib/utils/params.ts`, `__tests__/sharedParams.test.ts`), which a
  handler may change in place, as on Express. With `routeCacheMax: 0` a
  match is made for one request, so its params are bound as they are.
- Matching is indexed when the table changes (`#buildStaticMatches`): the
  routes a literal path names, precomputed; each route's methods as bits
  (`routeFacts`, `HEAD` reaching `GET`'s), and the layers of a route that
  captures nothing and has no host or mount, built once and reused by
  every request (the array around them is still per request).

## Typed routes (generated overloads)

`BunRouter` and both `BunHttpAdapter`s carry **generated** verb overloads that
narrow a handler's request:

- `req.params` from the path literal — `get("/home/:name/:id?", h)` gives
  `{ name: string; id?: string }`. Paths are path-to-regexp 8's (Express 5's)
  syntax: `*name` yields a `string[]` under its name only (no positional key;
  a bare `*` keeps `"0"`), and `{*name}` an optional `string[]`, matching what
  the matcher emits. The walker (`lib/types/routeParams.ts`) reads the literal
  character by character; a non-literal path falls back to
  `ParamsDictionary`.
- `req.query` / `req.body` / `req.params` from a `BunValidate` middleware
  registered ahead of the handler in the same call, via a phantom `__shape`
  type it carries.

They live between `/* --- BEGIN generated typed overloads: <verb> --- */`
markers. A verb the base class lacks (`proppatch` and `query` on `BunRouter`)
is declared without `override` and is still generated; the generator prints
the verbs it found. **Do not edit them by hand** — regenerate:

```bash
cd packages/common
bun scripts/generate-verb-overloads.ts          # rewrite both packages
bun scripts/generate-verb-overloads.ts --check  # CI: fail if stale
```

Three constraints discovered while building this, all verified by spike:

- They must be **generated per verb, inside the class, ahead of the existing
  overloads**. A single variadic overload cannot work (each position's type
  depends on the previous ones, leaving TypeScript no inference site), and
  declaring the set once and merging it via an interface fails because merged
  members are appended *after* the class's own — the wide
  `(path, ...callbacks)` signature then wins and the handler degrades to `any`.
- Exactly **one** position carries a shape: the validator immediately before
  the handler. Letting every position carry one worked in isolation but
  collapsed in the real class — as soon as a shape position received a
  non-validator, the overload was discarded and the call fell through to the
  untyped signature. `BunValidate` takes every target in one call, so this
  costs nothing in practice.
- Preceding positions are typed `RouterHandler`, not a union — a union gives
  TypeScript no single signature to contextually type an inline arrow against,
  and its parameters land on implicit `any`.
- The plain `(path, handler)` overload names `EmptyShape` directly, with no
  `TShape` type parameter: an uninferred type parameter there makes
  TypeScript type an arrow inside a generic call in the handler position
  (`returns(table, (req) => …)`) with `req: never` (TS 6 and 7). That is why
  the verbs' implementation signatures take any function
  (`AnyRouteFunction`): `RouterCallback` would make the resolved overload
  incompatible (TS2394).
- The untyped overloads take `WithoutReturns<…>` callbacks, so a
  `returns()`-marked handler is checked by a typed overload or refused
  (a marked 4-argument error handler on a verb, or one after 10 or more
  callbacks; the README documents both).

### Validation libraries

`BunValidate` accepts any [Standard Schema](https://standardschema.dev), so
nothing needs adapting. Verified against the real libraries, each passed in
directly, in `__tests__/bunValidate.libraries.test.ts` (runtime) and
`__tests__/bunValidate.libraries.type-test.ts` (inference):

| Library | Version | `~standard` |
|---|---|---|
| zod | 4 | native |
| yup | 1.7 | native |
| valibot | 1 | native |
| arktype | 2 | native |
| superstruct | 2 | **none** — wrap it |

They are **devDependencies of @bunnery/common only** — the library imports none of
them, and the runtime dependency surface is unchanged. They exist so the
"works with any Standard Schema" claim is checked against four independent
implementations rather than asserted.

- **Inference is the point.** After `validate({ query: schema })` the
  handler's `req.query` is the *library's* inferred output: `z.coerce.number()`
  gives `number`, not `string`. The type test carries a negative control —
  flip one assertion and it must fail.
- **Issues follow the spec.** A failure is normalised to
  `{ target, message, path }`, where `path` is the spec's segments (plain or
  `{ key }`) joined with dots. Every library's messages arrive intact.
- **For a library without `~standard`**, `toStandardSchema(validate, { vendor })`
  wraps a plain (sync or async) validate function into a real Standard Schema,
  usable anywhere one is accepted. `superstruct` is covered that way.
- arktype gotcha: a bound cannot follow a morph, so `"string.integer.parse >= 1"`
  is a parse error — express the range inside the definition instead.

### Mounted sub-routers

A sub-router declares the path it will be mounted at, so its routes can see the
mount's params:

```ts
const users = new BunRouter<"/users/:id">();
users.get("/posts/:postId", (req) => req.params); // { id, postId }
adapter.use("/users/:id", users);
```

With a validator at the mount, its `query`/`body` reach the sub-router too, and
the declaration must include them:

```ts
const orgs = new BunRouter<"/orgs/:org", { query: { page: number } }>();
adapter.use("/orgs/:org", validate({ query: PageQuery }), orgs);
```

`use()` requires the declaration and the actual mount to agree — a wrong path,
a wrong shape, or a declared shape mounted without its validator are all
compile errors. Three details make that work, each easy to undo by accident:

- `NoInfer` on the router argument. Without it `TPath` also infers from the
  router, and TypeScript reconciles the two candidates by widening to their
  union — which both then satisfy, so a mismatch passes.
- A phantom `__mount` field (`declare`, so it emits nothing). Without it two
  differently-mounted routers are structurally identical and nothing to
  compare.
- The untyped `use` overloads take `UnmountedRouter`, not `Router`. Otherwise
  they swallow any mismatch the typed overloads reject.

**Mount `params` deliberately do not propagate into the types**, because they
do not propagate at runtime: `use()` middleware is not a route handler, so the
pipeline never binds params for it (a mount validator sees `{}`), and params
are rebound on entering each matched route regardless. Validators also chain —
each replaces `req.query` wholesale, so a sub-route's schema receives the
mount's *output*, not the raw query.

Compile-time assertions live in `__tests__/verbTyping.type-test.ts`,
`__tests__/mountTyping.type-test.ts` and
`packages/nest/__tests__/nestVerbTyping.type-test.ts`; they are checked by
`bun run check`, not `bun test` (`--check` covers test files only). Runtime coverage for mounting is in
`__tests__/bunValidate.test.ts`.

## @bunnery/nest's WebSocket adapter and Nest gateways

`BunWebSocketAdapter` (`packages/nest/lib/BunWebSocketAdapter.ts`)
follows socket.io's semantics where Nest's own adapters do:

- **Namespaces:** a gateway's handlers fire only for clients connected on its
  namespace path (default `/`); an upgrade to a path no gateway serves is
  refused with a 404 at the HTTP layer, never opened and then closed.
- **A port is a boundary:** `@WebSocketGateway(port)` handles only clients
  its own server accepted (`client.data.port === port`), and a port-0
  gateway only clients of the HTTP adapter's server.
- **Handlers:** Nest binds the socket as the handler's first argument, so the
  adapter calls `callback(payload, ack)`; `@Ack()` resolves to that `ack`.
  A thrown `WsException` reaches the client as an `["exception", { … }]`
  event.
- **One adapter per application:** it is bound to one HTTP adapter's router,
  as `@nestjs/platform-ws`'s is; sharing one between two Nest apps is not a
  supported shape (the Nest agent's ruling, 2026-10-20).

## Testing without a socket: `fetch()`

`BunRouter.fetch()` and both adapters' `fetch()` run a request through the real
pipeline and resolve the `Response`, with no port bound:

```ts
await router.fetch("/users/42");                        // string implies GET
await router.fetch("/posts", { method: "POST", body });  // path + RequestInit
await router.fetch({ url: "/posts", method: "POST", body });
await router.fetch(new Request("http://localhost/x"));   // full control
```

Named `fetch` because it is the same contract as `Bun.serve`'s `fetch` — a
`Request` in, a `Response` out. The adapters override it to delegate to
`handleNativeRequest`, *the very method* their `Bun.serve` handler calls, so a
socket-free test exercises the production path (not-found handlers, error
handlers, the payload guard, response finalisation) rather than an
approximation. `fetch.test.ts` asserts that parity directly by comparing
against a served request.

Prefer it over standing up a server: no port to release, so none of the
`SO_REUSEPORT` hazards below apply. Use a real server only when testing the
socket itself (WebSockets, streaming, keep-alive).

Without a socket there is no peer, so `requestIP()` is `null` and an upgrade
cannot succeed — a stub server reports both honestly rather than pretending.
A test that needs a peer (`req.ip`, `trustProxy`, an IP-keyed throttle) names
one in the init, `fetch("/ip", { remoteAddress: "10.0.0.4" })`
(`FetchInit.remoteAddress`): `SocketFreeExchange.serverFor` reports it over
the stub, or over the live server of a listening adapter. The test helpers'
`peer` option (`makeRequest({ peer })`, `peerServer()`) does the same for a
request built without `fetch()`.

## Testing conventions & gotchas

- Reuse the test helpers: `packages/common/__tests__/helpers.ts`
  (`testServer`, `makeRequest`, `makeResponse`) and
  `packages/nest/__tests__/helpers.ts` (`makeMultipartRequest`,
  `makeExecutionContext`, `makeCallHandler`). Don't stand up servers by hand.
- Always listen on port `0` (OS-assigned). A bare `Bun.serve({ fetch })` with
  no port defaults to 3000 and will collide with anything already on 3000.
- **Port-release pitfall:** Both adapters' `close()` must end with
  `server.stop(true)` (force-close) before it resolves, never with
  `stop(false)` alone. A graceful stop leaves long-lived traffic on the old
  server: an SSE stream keeps flowing and a WebSocket keeps answering from it
  after `close()`, even with a new server bound on the same port (measured).
  Both drain first (`stop(false)`, then wait for `pendingRequests` to reach
  0, at most their `closeDrainTimeout` option, 10 s by default), so an
  endless stream holds `close()` for the whole cap; WebSockets are not
  waited for.
  Keep-alive connections are not the reason: on Bun 1.4.2, 1.4.3 and
  1.4.4-canary 6bb5dc195, `stop(false)` closes an idle keep-alive connection
  at once, closes a busy one after its response, and stops listening. 20 of
  20 fresh connections (with `SO_REUSEPORT`) and a warmed fetch pool reached
  the new server. `getPort` in `native.ts` locks recently handed-out ports
  for ~1 s for another reason, and still needs it: its probe server frees the
  port at once, so without the lock two callers get the same port before
  either binds it. Evidence:
  `docs/plans/nestjs-12-parity/evidence/lifecycle-spike/`.
- Writing tests has repeatedly surfaced real bugs here — keep test coverage
  thorough, and keep every existing test green.
- **When database or file tests fail everywhere at once, check the machine
  before the code.** A Mongo "connection closed": the container's restarts
  (`docker inspect -f '{{.RestartCount}}' bun-jobs-mongodb | cat`; snap Docker
  prints nothing without the `| cat`). MariaDB-only "Too many connections":
  a restart reset its limit (`setup-databases.ts`, `--recreate` if it reports
  drift). SQLite and file-driver tests failing in milliseconds: `df -h /tmp`
  and `df -i /tmp`, which can run out of inodes with gigabytes free.
- **A @bunnery/jobs handler fixture imports `defineHandler` from `lib/runner/types`
  and `defineProcessor` from `lib/queue/types`, not `lib/index`.** A worker or
  child loads the fixture afresh for every run, and the package root takes 150
  to 800 ms to import where those take about 2 ms; on a busy machine that ran out
  bun:test's 5 s. `environment.ts` and `job-fail.ts` stay on the root, covering
  an application's import in every mode.
- **Inline 4-arg error handlers need a hint.** TypeScript overload
  resolution cannot dispatch by arrow arity, so an untyped
  `(err, req, res, next) => …` inside `router.use/get/all/useMethod(...)`
  resolves through the wider overload and all four params infer as `any`
  (the IDE may flag this where the CLI check passes). Use `satisfies RouterErrorMiddlewareHandler` to give the
  arrow a contextual type:

  ```ts
  router.use(((err, _req, res, _next) => {
    res.status(500).json({ error: String(err) });
  }) satisfies RouterErrorMiddlewareHandler);
  ```

  `RouterErrorMiddlewareHandler` is exported from
  `packages/common/lib/types/general.ts`.

## JIT and AOT fast paths

Every feature and change is written so that its hot path is fast both on the
JIT (`bun run`, `bun server.ts`) and compiled ahead of time
(`bun build --compile --aot`), from its first commit, never retrofitted (the
user's rule, 2026-12-18). @bunnery/encryption shipped without it, and its
BigInt SHA3 and hand-written base64url made compiled `--aot` 5–17% slower
than the JIT; fixing them (#1185) made an encrypt 2.7–2.9 times faster in
both. Brief every agent with it.

- **Write the hot path with the measured patterns** of
  `site/content/common/fast-under-aot.mdx` (each one's code and figures in
  `benchmarks/aot-patterns/`): objects of one fixed shape, options read once
  at setup and not per request, no per-request clone, merge or `delete`,
  regular expressions built at setup, int32 arithmetic, no BigInt in a hot
  loop, and the platform's native APIs (`node:crypto`, `Buffer`,
  `Uint8Array.fromBase64`) over hand-written JavaScript.
- **Never trade one for the other:** a change is at least as fast on the JIT
  as before, and at least as fast compiled.
- **Check it with `bun check --aot --explain` on a driver**: a small program
  that sets the feature up as an app does and serves one request at the top
  level. The check analyses only code that runs, so on a library entry of
  exported functions it reads "found no slow code" without looking at them
  (oven-sh/bun#51099). Fix what it reports on the request path in our code; a
  note may stay with its reason.
- **A new public entry that serves requests** goes in `REQUEST_ENTRIES` of
  `scripts/aot-explain.ts`, recorded in `baselines/aot-explain.json`.
- **Measuring** a hot path, JIT against compiled, uses a benchmark like
  `benchmarks/aot-encryption.ts`, and is a speed comparison: it still needs
  the user's yes (see "Router speed stays the same or improves").

## Working preferences

- Match the real framework's semantics exactly when emulating one (e.g.
  Express 5 `use`) — look up the spec, don't approximate.
- Fix all lint errors with proper TypeScript types — no lazy `any`.
- The root `bunfig.toml` keeps antfu's `^_` ignore pattern for
  `@typescript-eslint/no-unused-vars`: a leading underscore marks a deliberately
  unused binding (e.g. the mandatory 4th `next` param of an error handler).
- Add tests for every change.
- **Always document properties with a JSDoc description** — when creating a
  new class field, constructor parameter, or options/interface property, AND
  when editing an existing one that lacks a description. This includes
  positional constructor params and every field of inline or named options
  objects. Match the existing concise `/** … */` style (what the property is,
  its default, and any gotcha). Don't leave a public property undescribed.
