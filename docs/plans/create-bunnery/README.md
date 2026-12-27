# `bun create bunnery`: a starter app with bunnery wired in — plan

**Status: plan only, researched 2026-12-23. Nothing is built; the open
questions are the maintainer's.** Written against `develop` at `63aa8551`
(#1212), on Bun 1.5.0+9749a871a, linux-x64. Every public name, flag and
option below is a **proposal**; the maintainer decides them (§13).
**Measured** means it was run on this machine for this plan; **read** means
it was read in a source named beside it; **assumed** means neither.

The scaffold-matrix runs will go in an `evidence/` folder beside this file.

## Contents

- [1. Summary](#1-summary)
- [2. What exists today](#2-what-exists-today)
- [3. Research](#3-research)
- [4. Names](#4-names)
- [5. The command](#5-the-command)
- [6. The generated app](#6-the-generated-app)
- [7. The package in the repo](#7-the-package-in-the-repo)
- [8. Keeping the templates compiling](#8-keeping-the-templates-compiling)
- [9. Tests that must exist](#9-tests-that-must-exist)
- [10. PRs in order](#10-prs-in-order)
- [11. Docs to update](#11-docs-to-update)
- [12. Estimates](#12-estimates)
- [13. Open questions](#13-open-questions)
- [14. Risks](#14-risks)

## 1. Summary

`bun create bunnery my-app` scaffolds a working, tested hello-world API on
Bun with the core of bunnery wired in from the first file:

- **@bunnery/common**: the server (`BunHttpAdapter`), schema-validated routes
  with declared responses;
- **@bunnery/security**: the request-defence engine installed first, a
  policy file with a login limit, so the app is defended on day one;
- **@bunnery/client** (with **@bunnery/contract**, its dependency): a typed
  client generated from the app itself (`bun-client generate --module`), with
  the stale-check as a script;
- tests that run the routes and the client socket-free (`app.fetch()`), a
  `tsconfig.json`, a `bunfig.toml` with lint and format rules, a README, a
  documented `.env.example` with no secrets.

Optional packages come in by **flag** (`--with jobs,cache`) or by **prompt**
when a person runs it at a terminal: @bunnery/jobs, @bunnery/cache,
@bunnery/auth (with @bunnery/sql and better-auth), @bunnery/sql,
@bunnery/ui (the dashboards), @bunnery/encryption, and @bunnery/nest as an
alternative base (a Nest app instead of a `BunHttpAdapter` app). Every
`@bunnery/*` version in the generated app equals the create package's own
version, which the repo's lockstep release makes the release's.

It is a new package in this repo (`packages/create/`, published as
`create-bunnery`, name open, Q1), released with the others by
`scripts/publish.ts`, and tested by scaffolding **every option set** into
`../_scratch/bunnery/create-matrix/` against this checkout's packages (served
by a local registry, as the site's `bun run pages` already does) and running
the generated app's own type check, lint, format check, tests, client
check and a real start.

## 2. What exists today

| Path | What it is | What this plan uses or changes |
|---|---|---|
| `packages/*` (11), `lerna.json` (`"version": "4.3.0"`) | lockstep versions: every package is 4.3.0 | the create package joins the lockstep, so its version names the release it scaffolds |
| `scripts/publish.ts`, `docs/releasing.md` "A new package" | a workspace member is published once it has: `version` = lerna's, `publishConfig.access: "public"` **if scoped**, `files`, `sideEffects` (proved by `__tests__/treeShaking.test.ts`), a `prepack` building declarations (`scripts/build-declarations.ts` + `tsconfig.build.json`, copied unchanged, one file across packages), `typescript-7` devDependency, `LICENSE`, `consumer-check.json`, `workspace:^` internal deps | the create package meets every one (§7); an unscoped name is accepted (the access check is for scoped names only, `publish.ts` line 264) |
| `packages/client/package.json` `bin` | `"bun-client": "./lib/codegen/cli.ts"`, a `.ts` file with `#!/usr/bin/env bun` | the precedent for a Bun-run `.ts` bin |
| `templates/compute-provider/` + `templates/tsconfig.json` | a starter template kept in the repo: its own `package.json`, `bun.lock`, `bunfig.toml` (the root rules minus `eslint-plugin-regexp`), tests; checked by `scripts/typecheck.ts` through `templates/tsconfig.json`; written to be copied out | the precedent for template files that stay compiling and linted, and its lesson: `file:` overrides of workspace packages do not install their dependencies (oven-sh/bun#44299), so test installs go through packed tarballs or a registry |
| `site/src/registry.ts` | an npm registry on 127.0.0.1 that answers `@bunnery/*` with this checkout's packages (`bun pm pack --ignore-scripts`, guarded by `scripts/pack-guard.ts`) and passes the rest to npm; `bun run pages` follows each guide in `../_scratch/bunnery/docs-pages/` with it | the scaffold matrix reuses it, extended to serve the create package's (unscoped) name too, and moved to `scripts/` so two users share it (Q9) |
| `examples/docs/common/quick-start/`, `examples/docs/security/quick-start/`, `examples/docs/client/quick-start/` | the site's quick starts: `createSecurity` + `withSecurity`; a `BunHttpAdapter` with `validate(…, { responses })`; `createClient<Routes>({ baseUrl, manifest })` from a committed `api.gen.ts` | the generated app is these three put together (§6) |
| `packages/security/README.md` "A @bunnery/common adapter" | `await installSecurity(app, security)` first, `securityProfile("login")` per route | the generated app's wiring |
| `packages/client/README.md` "Generating the map" | `bunx bun-client generate --module ./server/app.ts --export app --out src/api.gen.ts [--check]` | the generated app's `gen:client` and `check:client` |
| `site/content/start.mdx` ("Which bunnery package do I need?"), each section's `quick-start` page | the site's entry points; "bunnery is eleven packages" | gains "Start a new app" (§11) |
| `plugins/bunnery/skills/bunnery/` (`SKILL.md`, `references/<package>.md`, built by `scripts/build-skill.ts`) | the agent skill | gains the scaffold in its hand-written part, and a reference file if the create package gets a README section the site picks (§11) |
| CLAUDE.md | "eleven published packages", the copied-files rule ("the eleven `scripts/build-declarations.ts`…") | the count and lists change with a twelfth member (§7.4) |
| `scripts/rename.ts --check` | fails on old names in prose | the new package is written in the new names from its first commit |
| `.github/` | **none** (no CI workflows in the repo) | Windows and macOS are untested unless a runner is added (§9.4, Q12) |

## 3. Research

### 3.1 How `bun create` resolves a name (Bun 1.5.0, read from source)

From `https://bun.com/docs/runtime/templating/create.md` and Bun's source at
tag `bun-v1.5.0` (`src/runtime/cli/mod.rs`, the create dispatch;
`src/runtime/cli/bunx_command.rs`, `add_create_prefix`):

- `bun create <name> [dest] [args…]`: unless `<name>` is a local template
  (`./.bun-create/<name>`, `$HOME/.bun-create/<name>`, `BUN_CREATE_DIR`) or a
  path, or contains a `/` without starting with `@` (a GitHub repo), Bun runs
  **`bunx create-<name>`** with every argument after the template name passed
  through. So `bun create bunnery my-app --with jobs` runs
  `bunx create-bunnery my-app --with jobs`. `react` and `next` are hard-coded
  to print a message instead.
- **Scoped names** (`add_create_prefix`, identical in 1.4.2 and 1.5.0):
  `@org/some` → `@org/create-some`; `@org@v` → `@org/create@v`;
  **`@org` → `@org/create`**. So `bun create @bunnery` runs
  `bunx @bunnery/create`, and `bun create @bunnery/app` runs
  `@bunnery/create-app`.
- **Versions**: `bun create bunnery@4.4.0` runs `bunx create-bunnery@4.4.0`;
  `bun create bunnery@next` takes the `next` tag. That is how a user pins
  the release they scaffold.
- **`bunx` caches** a package for a day (`SECONDS_CACHE_VALID`, 24 h), so a
  user who ran it yesterday gets yesterday's version unless they name one;
  the README says `bun create bunnery@latest` for the newest.
- **Bun's own flags**: `--force`, `--no-install`, `--ignore-scripts`,
  `--no-git`, `--open`, `--verbose`, `--no-package-json`. For an npm
  template they are passed through to the package as well (measured with
  `create-hyper`: `--no-install` and `--no-git` reached it), so
  `create-bunnery` should honour the same spellings with the same meaning.
- **Short flags are refused** (measured): `bun create hyper app … -y`
  fails with `error: Invalid Argument '-y'` before anything runs, while
  `--yes` works. Bun parses all arguments with its own parser first, and
  that parser errors on an unknown short flag (oven-sh/bun#7114, open since
  1.0.10, `create-expo -t`). So every `create-bunnery` option has a **long
  form**, and the docs use only long forms. Per the standing instruction, the
  issue (below 1.4.0) gets a fresh one on our build linking #7114; this plan
  only reports it.
- `npm create bunnery` / `npm init bunnery` resolve to `create-bunnery` the
  same way (npm's `init <initializer>` rule), and `npm init @bunnery` to
  `@bunnery/create`. A `.ts` bin with `#!/usr/bin/env bun` needs Bun on the
  `PATH` under npm; since every package needs Bun, that is acceptable, and
  the README shows the `bun create` form only.
- What `bun create` does **not** do for an npm template: the `"bun-create"`
  `preinstall`/`postinstall` section, the `gitignore` → `.gitignore` rename,
  `git init` and `bun install` are the **GitHub and local template** paths.
  An npm `create-*` package does its own (create-hyper runs `git init` and
  `bun install` itself).

### 3.2 Prior art

| Tool | Command | Options and modes | Templates | Testing |
|---|---|---|---|---|
| **create-hyper** 1.3.1 (→ `@usehyper/cli init`) | `bun create hyper my-app` | `--template/-t` (`minimal`, `api`, `ai`, `production`), `--dir`, `--add a,b`, `--yes/-y`, `--json` (machine output), `--no-install`, `--no-git`, `--agent-rules` (an `AGENTS.md`), `--force`; **non-interactive under CI, an AI agent** (`CLAUDECODE`, `CLAUDE_CODE`, `CURSOR_AGENT`, `CODEX_CI`, `GROK_AGENT`…) **or no TTY**; never clobbers a file without `--force`; exit 130 on cancel | template files as strings in `templates.ts`; framework components fetched from a registry with an offline snapshot; versions and file hashes in `hyper.lock.json` | read from `packages/cli/src/commands/init.ts`, `ui/mode.ts` |
| **create-vite** 9.4.2 | `bun create vite my-app --template vue` | `-t/--template`, `-i/--immediate` (install and start), `--overwrite`, `--interactive/--no-interactive` (default: `process.stdin.isTTY`); detects an AI agent and prints the one-shot command | one folder per template, copied | read from `packages/create-vite/src/index.ts` |
| **create-hono** 0.20.0 | `npm create hono@latest my-app -- --template bun` | `-t/--template`, `-i/--install`, `-p/--pm`, `-o/--offline` (local cache instead of fetching) | fetched from a starter repo | README |
| **create-elysia** 0.1.0 | `bun create elysia my-app` | name and `--template` (`bun`, `deno`, `node`, `node-ts`, `plugin`); deps `prompts`, `minimist` | inspired by create-vite | README |
| **create-next-app** 16.5.3 | `bun create next-app` | many booleans with `--no-*` negations (`--ts`, `--tailwind`, `--eslint`, `--biome`, `--app`, `--src-dir`, `--import-alias`, `--empty`, `--api`, `--agents-md`…), `--use-bun`/`--use-npm`/…, `--skip-install`, `--disable-git`, `--yes` (saved preferences or defaults), `--reset-preferences`; **any `--` flag skips prompts** and prints the assumed defaults; CI via `ci-info`; remembers choices (`conf`) | `templates/` folders | read from `packages/create-next-app/index.ts` |
| **create-t3-app** 7.40.0 | `bun create t3-app` | `--CI` (no prompts, packages only from boolean flags `--trpc`, `--tailwind`, `--prisma`…), `-y/--default`, `--noGit`, `--noInstall`, `--dbProvider`; refuses incompatible pairs (Prisma with Drizzle) | **installers**: one per package, each adding its files and dependencies to a base | **E2E matrix in CI**: a script generates every valid flag combination, each scaffolded with `--CI --noGit` and built (`.github/workflows/e2e.yml`) |
| **`nest new`** (@nestjs/cli 12.1.0) | `nest new my-app` | `--directory`, `-d/--dry-run`, `-g/--skip-git`, `-s/--skip-install`, `-p/--package-manager`, `-l/--language`, `-c/--collection`, `--strict`, `-t/--skip-tests`, `--type esm\|cjs`, `--minimal`, `--format`, `--no-interactive` (also without a TTY or under CI), `--skills <agents>` / `--skip-skills` (agent skills) | schematics | read from `nest-cli/commands/new.command.ts` |

What carries over:

1. **Long flags, explicit modes**: `--yes` (defaults for anything not given),
   `--no-interactive` (never prompt), and automatic non-interactive mode
   under CI, an AI agent or no TTY (create-hyper, create-vite, nest).
2. **A list flag for add-ons** (`--add a,b` in Hyper) and **installers per
   add-on** (t3): each optional package is a module that contributes files,
   dependencies, env keys and README text to a base.
3. **Refuse incompatible sets** up front (t3): e.g. `--with ui` without
   something for it to show.
4. **Never overwrite** without `--force` (Hyper, Bun's own templates).
5. **A matrix test** of every valid set, scaffolded and built (t3's E2E).
6. **Agent rules** are now standard (Hyper `--agent-rules`, Next
   `--agents-md`, Nest `--skills`): bunnery has a skill (`plugins/bunnery`)
   to point at.
7. **Machine output** (`--json`, Hyper) for tools that drive it.

## 4. Names

Both names were **free on npm on 2026-12-23** (registry answered "Not
found" for each).

| Option | Users type | For | Against |
|---|---|---|---|
| **A. `create-bunnery`** (proposed) | `bun create bunnery` | the shortest command; the form every framework above uses | unscoped: outside the `@bunnery` scope (the scope's trust signal), and someone could squat it today |
| B. `@bunnery/create` | `bun create @bunnery` | inside the scope; no squatting risk once the scope is ours | an unusual command; one more character to explain |
| C. both, one a shim | either | both commands work; `create-bunnery` re-exports `@bunnery/create`'s bin (Hyper does this with `create-hyper` over `@usehyper/cli`) | two packages to publish (the publish script handles both); a version must match across them |

Recommendation: **C**, with `@bunnery/create` holding the code (in the
scope, beside the others) and `create-bunnery` a two-file shim, and the docs
using `bun create bunnery`. Reserving `create-bunnery` soon matters either
way (Q1).

Other public names, all open (Q2–Q5): the add-on flag (`--with jobs,cache`,
proposed; or `--add`, or one boolean each `--jobs --cache`, or both), the base
flag (`--base common|nest`, proposed; or `--template api|nest`, or `--nest`),
the module names (the package names without the scope: `jobs`, `cache`,
`auth`, `sql`, `ui`, `encryption`, `nest`), and the env keys (§6.4).

## 5. The command

```text
bun create bunnery [directory] [options]

  --with <list>          add packages: jobs, cache, auth, sql, ui, encryption (comma-separated; "all" for every one)
  --base <common|nest>   the app's base (default: common)
  --yes                  take the defaults for anything not given, never prompt
  --no-interactive       never prompt; fail on a missing required answer instead of defaulting
  --no-install           do not run bun install (also Bun's own flag)
  --no-git               do not git init (also Bun's own flag)
  --force                write over existing files (also Bun's own flag)
  --agent-rules / --no-agent-rules   an AGENTS.md pointing at the bunnery skill (default: on)
  --dry-run              print the files and dependencies it would write, write nothing
  --json                 print the result as JSON (for tools)
  --help, --version
```

- **Interactive** when stdin and stdout are TTYs, no `CI` (and
  `GITHUB_ACTIONS`, `GITLAB_CI`, `BUILDKITE`, `CIRCLECI`), no agent variable
  (`CLAUDECODE`, `CLAUDE_CODE`, `CURSOR_AGENT`, `CODEX_CI`…, the list Hyper
  uses), and neither `--yes` nor `--no-interactive`. Then it asks only what
  the flags did not answer: the directory, the base, the packages (a
  multi-select with a one-line description each, from `site/content/start.mdx`'s
  table), agent rules, git, install.
- **Non-interactive** otherwise; under an agent it prints the one-line
  command it would have needed (create-vite does this), and the defaults it
  took (create-next-app does this).
- **Validation before any write**: an unknown module or base, an
  incompatible set (§6.3), a non-empty directory without `--force`, a
  directory name that is not a valid package name (it is turned into one, as
  Hyper's `sanitizePkgName` does, and the change is printed).
- **Prompts are written natively** (`node:readline` and raw-mode key handling
  for the multi-select, about 200 lines, assumed), following the dependency
  policy (CLAUDE.md "Dependency policy"); the alternative is `@clack/prompts`
  (Q6). Colours honour `NO_COLOR`, `FORCE_COLOR`, `TERM=dumb`.
- **Exit codes**: 0 done; 1 a failure (with what to do); 2 a usage error
  (unknown flag or value, as Hyper does); 130 cancelled at a prompt.
- **Afterwards** it prints the next steps (`cd my-app`, `bun run dev`, the
  URL, `bun test`) and, for each module, the one thing to do next (auth:
  "set `BETTER_AUTH_SECRET` in `.env`; `openssl rand -base64 48` makes one").

## 6. The generated app

### 6.1 Files (base `common`, no add-ons)

```text
my-app/
  package.json        name from the directory; "type": "module"; engines.bun (Q8);
                      scripts: dev (bun --hot src/server.ts), start, test (bun test),
                      typecheck (bun check), lint (bun lint), format (bun fmt),
                      format:check (bun fmt --check), gen:client, check:client
  bunfig.toml         [lint] and [fmt]: the repo's rules without its repo-only globs and plugins
                      (as templates/compute-provider/bunfig.toml), [test] nothing special
  tsconfig.json       strict, moduleResolution bundler, types ["bun"], noEmit
  .env.example        documented keys, no secrets (§6.4)
  .gitignore          node_modules, .env, dist (shipped as `gitignore` and renamed: npm strips `.gitignore` from a tarball)
  README.md           what it is, the scripts, where each package's docs are, how to add another package
  AGENTS.md           (with --agent-rules) how to work on it, pointing at the bunnery skill and docs
  src/
    env.ts            reads and checks the environment with zod once at start; refuses to start with a clear message
    app.ts            the adapter, security installed first, the routes; exports `app`
    security.ts       createSecurity({ policy }) with a login limit and dry run off
    server.ts         imports app, listens on env.PORT, logs the URL
    client/api.gen.ts generated by `bun run gen:client` (committed; `check:client` fails when stale)
    client/index.ts   createClient<Routes>({ baseUrl, manifest })
  test/
    app.test.ts       GET /health, GET /hello/:name, a 400 on a bad query — all through app.fetch()
    security.test.ts  the 6th POST /login within a minute from one address gets 429 (remoteAddress in the init)
    client.test.ts    the typed client over app.fetch (createClient's `fetch` option), its 200 and 404 typed
```

The script is named `typecheck`, not `check`: Bun runs a `check` script
when `bun check` is typed in a folder whose `package.json` has one, so
`"check": "bun check"` calls itself forever (CLAUDE.md: measured on Bun
1.4.2). Hyper names it `typecheck` too.

### 6.2 What the code looks like (sketch)

```ts
// src/app.ts
import { BunHttpAdapter, validate } from "@bunnery/common";
import { installSecurity, securityProfile } from "@bunnery/security/http";
import { z } from "zod";
import { env } from "./env";
import { security } from "./security";

const Greeting = z.object({ message: z.string() });
const Problem = z.object({ error: z.string() });

export const app = new BunHttpAdapter(0, { trustProxy: env.TRUST_PROXY });
await installSecurity(app, security); // first, before any route

app.get("/health", validate({}, { responses: { 200: z.object({ ok: z.literal(true) }) } }),
  (_req, res) => res.json({ ok: true }));

app.get(
  "/hello/:name",
  validate(
    { params: z.object({ name: z.string().min(1).max(64) }), query: z.object({ shout: z.coerce.boolean().optional() }) },
    { responses: { 200: Greeting, 400: Problem } },
  ),
  (req, res) => {
    const message = `Hello, ${req.params.name}!`;
    res.json({ message: req.query.shout ? message.toUpperCase() : message });
  },
);

app.post("/login", securityProfile("login"), validate({ body: Login }, { responses: { 204: z.undefined(), 401: Problem } }),
  (req, res) => { /* a stub: replace with @bunnery/auth (bun create bunnery --with auth) */ res.status(401).json({ error: "Not set up yet" }); });
```

```ts
// src/security.ts
import { createSecurity } from "@bunnery/security";
export const security = createSecurity({
  policy: {
    internal: false,
    limits: [{ id: "login", limit: 5, window: "1m", routes: ["POST /login"] }],
  },
});
```

```ts
// src/client/index.ts
import { createClient } from "@bunnery/client";
import { manifest, type Routes } from "./api.gen";
export const createApi = (baseUrl: string, fetch?: (request: Request) => Promise<Response>) =>
  createClient<Routes>({ baseUrl, manifest, fetch });
```

`gen:client` is `bun-client generate --module src/app.ts --export app --out
src/client/api.gen.ts`, and `check:client` the same with `--check`. The
generated `api.gen.ts` is written at scaffold time by running the
generator in the new app (after install), and shipped pre-generated for
`--no-install` (Q7). The exact spellings (`validate({}, …)` with no
targets, `z.undefined()` for a bodiless 204, `trustProxy`'s type) are
checked against the packages' READMEs in PR-C2; this sketch shows the shape.

### 6.3 Modules

Each is an **installer** (t3's word): files it adds, lines it adds to
`app.ts`'s two marked places (`// bunnery:imports`, `// bunnery:install`),
dependencies, env keys with their comment blocks, README and AGENTS.md
paragraphs, and tests.

| Module | Adds | Dependencies | Env keys | Needs |
|---|---|---|---|---|
| (core, always) | `src/app.ts`, `security.ts`, `env.ts`, `client/` | `@bunnery/common`, `@bunnery/security`, `@bunnery/client`, `@bunnery/contract`, `zod`; dev `@types/bun` | `PORT`, `HOST`, `TRUST_PROXY`, `LOG_LEVEL` | — |
| `jobs` | `src/jobs.ts` (a `BunJobs` context on the memory driver, a `sendWelcome` job, a route that enqueues it), `test/jobs.test.ts` | `@bunnery/jobs` | `JOBS_DRIVER` (memory, sqlite, redis, postgres…), `JOBS_URL` (required when the driver needs one) | — |
| `cache` | `src/cache.ts` (memory store; a cached route), test | `@bunnery/cache` | `CACHE_STORE`, `CACHE_URL` | — |
| `sql` | `src/db.ts` (a table definition, the schema sync on start, SQLite by default) | `@bunnery/sql` | `DATABASE_URL` (`sqlite://./data/app.db`) | — |
| `auth` | `src/auth.ts` (`betterAuth()` with `bunPassword` and `bunSqlAdapter`, mounted by `mountAuth`; `requireSession` on a `/me` route), the login stub replaced, `test/auth.test.ts` | `@bunnery/auth`, `better-auth` (`>=1.7.8 <2`, @bunnery/auth's peer range), `@bunnery/sql` | `BETTER_AUTH_SECRET` (**required**; no value in the example, `openssl rand -base64 48`), `BETTER_AUTH_URL` | implies `sql` |
| `ui` | the jobs and/or security dashboards mounted (`jobsUi`, `securityUi`) behind an `authorize` | `@bunnery/ui` | `ADMIN_TOKEN` (required when `ui` is on and `auth` is off; placeholder only) | `jobs` or a security control plane; with `auth`, `@bunnery/auth/ui`'s `authorize` |
| `encryption` | `encryptedRoute` on one route and `publicKeys`; a client using `encryptedFetch`; a `postinstall`-free step that runs `bunnery-encryption keygen` into `keys/` (gitignored) | `@bunnery/encryption` | `ENCRYPTION_KEYS_DIR` | — |
| base `nest` | `src/main.ts`, `app.module.ts`, `hello.controller.ts`, `hello.service.ts`, `hello.dto.ts` (one role per file, the user's Nest conventions), `BunHttpAdapter` from `@bunnery/nest`, `SecurityModule`-style wiring from `@bunnery/nest/security` | `@bunnery/nest`, `@nestjs/core`, `@nestjs/common`, `reflect-metadata`, `rxjs` | as core | the decorator settings in `tsconfig.json` |

Refused sets (before writing anything): `ui` with neither `jobs` nor a
security control plane in the app; an unknown module. `auth` pulls `sql` in
and says so. Whether `ui` sets up `createSecurityApi` (the control plane)
itself is Q4.

### 6.4 `.env.example`

Organised and documented as the maintainer's global rules require: sections
in a fixed order (1. App, 2. Security, then each module's section in the
order of the table above), one comment block per key (what reads it and what
changes; Required/Optional with the default; Values; Example), examples in
the exact format `env.ts` checks, **no secrets** (placeholders and how to
make one). A module adds only its own section. Sketch:

```bash
# ── 1. App ────────────────────────────────────────────────────────
# The port the server listens on (src/server.ts).
# Optional (default: 3000)
# Values: 0-65535 (0 picks a free port)
# Example: 3000
PORT=

# ── 2. Security ───────────────────────────────────────────────────
# Which proxies in front of the app are trusted to report the client's address
# (X-Forwarded-For). Unset, the socket's address is the client's, which is right
# when nothing sits in front.
# Optional (default: none trusted)
# Values: comma-separated addresses or CIDR ranges
# Example: 10.0.0.0/8,127.0.0.1
TRUST_PROXY=

# ── 5. Auth ───────────────────────────────────────────────────────
# Signs and encrypts session cookies (better-auth). The app refuses to start without it.
# Required
# Values: a random string of 32 characters or more; make one with `openssl rand -base64 48`
# Example: change-me-to-a-long-random-string
BETTER_AUTH_SECRET=
```

The scaffold writes `.env` too? Proposed **no**: it copies nothing secret,
prints "copy `.env.example` to `.env`" and `env.ts` defaults every optional
key (Q10).

### 6.5 Versions

- `@bunnery/*`: the create package's own version (lockstep), written as
  `^4.4.0` (proposed; or exact `4.4.0`, or `~4.4.0` as the compute-provider
  template uses; Q11). A prerelease scaffolds the prerelease
  (`bun create bunnery@next`).
- Third parties (`zod`, `better-auth`, `@nestjs/*`, `reflect-metadata`,
  `rxjs`, `@types/bun`): one table in the package, `lib/versions.ts`, each a
  range the packages' peers accept and the matrix test installs. A unit test
  checks each range against the matching peer range in the packages'
  `package.json` (e.g. `better-auth` inside @bunnery/auth's `>=1.7.8 <2`).
- `engines.bun` in the generated app: `>=1.4.4` (the first with `bun lint`
  and `bun fmt`) or `>=1.5.0` (the development floor), Q8; the packages
  themselves need 1.4.2.

### 6.6 Platforms

Paths through `node:path`, files written with `\n`, no shell in the
scaffold (`Bun.spawn` with an argv for `git init` and `bun install`, only
when `git`/`bun` resolve), no symlinks, no executable bits needed (scripts
run through `bun`). Linux is tested by the matrix; macOS and Windows are
**untested** without a CI runner (§9.4, Q12).

## 7. The package in the repo

### 7.1 Layout (name per Q1; folder `packages/create/`)

```text
packages/create/
  package.json        name "@bunnery/create" (or "create-bunnery"); version = lerna's;
                      bin { "create-bunnery": "./lib/cli.ts" } (shebang #!/usr/bin/env bun);
                      files ["dts", "lib", "templates"]; sideEffects false;
                      prepack: bun scripts/build-declarations.ts; dependencies: none (Q6)
  lib/
    index.ts          scaffold(options): Promise<ScaffoldResult>, MODULES, BASES — the programmatic API
    cli.ts            argument parsing, modes, prompts; runs only `if (import.meta.main)`
    args.ts, prompts.ts, modes.ts, installers/<module>.ts, compose.ts, env.ts (the .env.example writer), versions.ts
  templates/
    base-common/      real, compiling files (no placeholders in .ts)
    base-nest/
    modules/<module>/ the files a module adds, and its snippets for the marked places
    shared/           gitignore, bunfig.toml, tsconfig.json, README.md.tmpl, AGENTS.md.tmpl
  __tests__/          §9
  scripts/build-declarations.ts, tsconfig.build.json   (the copied files)
  consumer-check.json, LICENSE, README.md, bun-timings.json
packages/create-bunnery/   (option C) the shim: package.json + bin that imports @bunnery/create's cli
```

### 7.2 Templates as real files

The `.ts` files under `templates/` are **ordinary source**, importing the
real packages, with no `{{placeholders}}`: the only substituted values live
in `package.json` (name, versions) and the Markdown files. So the repo
type-checks and lints them as they are. The two marked places in `app.ts`
are comments the composer fills and removes.

### 7.3 Publishing

It meets `scripts/publish.ts`'s checks as a library would (§2): `lib/index.ts`
exports the programmatic API, so declarations, `consumer-check.json`
(the root entry, `bun-init`/`bundler`/`node16`) and the tree-shaking test
have something to check. `templates/**` ships in `files`; a pack test
asserts every template file is in the tarball (dotfiles are stored without
the dot and renamed on write, because npm and `bun pm pack` drop or rename
some of them).

### 7.4 Repository-wide edits a twelfth member brings

- CLAUDE.md's package list and counts ("eleven"), the copied-files rule's
  count, the `REQUEST_ENTRIES` note (not a request entry).
- The eleven-way tests that enumerate packages
  (`packages/common/__tests__/buildDeclarations.test.ts` and its copies' list,
  `scripts/__tests__/lockRanges.test.ts`, `readmePlanCitations.test.ts`,
  `dtsPlanCitations.ts`): they read `packages/*`, assumed; PR-C1 checks each.
- `site/content/start.mdx` and the home page say "eleven packages": the
  create package is a tool, not a library a reader picks, so the count can
  stay with a sentence about the command (Q13).

## 8. Keeping the templates compiling

- **A repo project per base**: `packages/create/templates/tsconfig.json`
  (like `templates/tsconfig.json`) extends `tsconfig.base.json` and includes
  `base-common/**`, `modules/**` and `shared/**`; `base-nest` has its own for
  the decorator settings. `scripts/typecheck.ts` lists both, so the
  `@bunnery/source` condition checks them against `lib/` of every package,
  in every gate.
- **The "all modules" composition** is generated into a gitignored folder
  inside the package by `bun run compose:all` and checked by the same
  `scripts/typecheck.ts` entry (or the matrix's fast lane, §9.2), because the
  marked places only compile once filled.
- **Lint and format**: the package's `bun run lint` covers `templates/`;
  the root `bun run format:check` covers it.
- **The client map** in `base-common/src/client/api.gen.ts` is checked by a
  test that runs the generator on the template's `app.ts` with `--check`.

## 9. Tests that must exist

### 9.1 In `packages/create/__tests__/` (`bun run test`, fast)

| Test | What it proves | Negative control |
|---|---|---|
| `args.test.ts` | every flag and its long form, `--with all`, unknown flag ⇒ exit 2, unknown module ⇒ exit 2 with the list | a short `-y` is accepted when run directly (bunx), and the docs never show it |
| `modes.test.ts` | interactive only with TTYs and no CI or agent variable; `--yes`; `--no-interactive` failing on a missing answer | `CLAUDECODE=1` with TTYs is non-interactive |
| `compose.test.ts` | each option set's file list and `package.json` (dependencies, scripts) as snapshots; `auth` pulls in `sql`; `ui` alone refused | a module that forgets its marked-place snippet fails the snapshot |
| `envExample.test.ts` | for every option set: no duplicate key (the global rule's `grep \| uniq -d`, in TS), every key has the four-line block, no value that looks like a secret (non-empty value on a key named `*SECRET*`, `*TOKEN*`, `*KEY*`, `*PASSWORD*`, `*_URL` with credentials), and **every key `env.ts` reads is in the example and every example key is read** | a planted duplicate, a planted `sk_test_…` value and a key read but undocumented each fail |
| `versions.test.ts` | every `@bunnery/*` in every generated `package.json` equals `packages/create/package.json`'s version; each third-party range intersects the packages' peer range | a template pinned to the previous version fails |
| `writes.test.ts` | never overwrites without `--force`; refuses a non-empty directory; `--dry-run` writes nothing; `gitignore` → `.gitignore`; paths stay inside the target (no `..` from a crafted name) | a directory name `../escape` is refused |
| `messages.test.ts`, `packaging.test.ts`, `treeShaking.test.ts` | the repo's per-package guards | as in every package |
| `pack.test.ts` | every file under `templates/` is in `bun pm pack`'s tarball, renamed dotfiles included | a file left out of `files` fails |

### 9.2 The scaffold matrix (`packages/create/scripts/matrix.ts`, heavy)

For every option set — `base`, each module alone (`jobs`, `cache`, `sql`,
`auth`, `ui+jobs`, `encryption`), `all`, `nest`, `nest+all` (10 sets;
t3 generates its set list from the valid combinations; ours is small
enough to list, with a pairwise mode for later growth):

1. Start the local registry (`startRegistry`, moved from `site/src/` to
   `scripts/lib/registry.ts` and taught to serve the create package's name).
2. In `../_scratch/bunnery/create-matrix/<set>/` (beside the checkout, per
   the global rule on copies), run the **real command**,
   `BUN_CONFIG_REGISTRY=<local> bun create bunnery app --with … --yes
   --no-git`, so the test covers Bun's resolution, `bunx`, the bin, the
   packed tarball and the install.
3. In the app: `bun run typecheck`, `bun run lint`, `bun run format:check`,
   `bun test`, `bun run check:client`, then `bun src/server.ts` on `PORT=0`,
   `GET /health` = 200, SIGTERM, exit 0 within 5 s.
4. One line per set and step with counts; full logs in the set's folder; a
   passing set's folder is removed (the global rule: clean up what you
   made), a failing one kept and its path printed.

Negative controls of the matrix itself: a set with a planted type error in
a template must fail at `typecheck`; a set whose registry serves the previous
release must fail `versions` (step 2 asserts the installed `@bunnery/common`
is the checkout's).

**When it runs**: per PR touching `packages/create/**` (base and `all`
only, ~2 min estimated), and every set once per merge window and before a
release, through the heavy-run wrapper (it installs and type-checks ten
apps).

### 9.3 The docs path

The site's "Start a new app" page runs through `bun run pages` like every
guide: its commands are run as written in a fresh folder, against the local
registry, and must print their "You should see" block.

### 9.4 Other platforms

No CI exists in the repo. Proposed (Q12): a GitHub Actions workflow running
the matrix's base and `all` sets on `ubuntu-latest`, `macos-latest` and
`windows-latest` with `oven-sh/setup-bun`, on PRs touching `packages/create`
and before a release; until then the README says macOS and Windows are
untested.

## 10. PRs in order

| PR | What | Gate |
|---|---|---|
| **PR-C0** | Reserve the npm names (publish a `0.0.0` placeholder of `create-bunnery`, deprecated, pointing at the plan's issue), if the maintainer wants it before the code (Q1) | — |
| **PR-C1** | `packages/create` skeleton meeting `publish.ts`'s checks: `lib/index.ts` (types, `MODULES`, `BASES`), copied build files, `consumer-check.json`, guards, README stub; the twelfth-member edits (§7.4) | package gate; `consumer-check.ts packages/create` |
| **PR-C2** | `templates/base-common` + `shared/` as real files; the templates' typecheck project; the client map check | `bun scripts/typecheck.ts`; lint |
| **PR-C3** | `scaffold()` for the base: compose, write, rename dotfiles, `.env.example` writer, `--dry-run`, `--force`; unit tests §9.1 | package tests |
| **PR-C4** | `cli.ts`: flags, modes, native prompts, `--json`, install and git steps, exit codes | package tests; a manual run in a TTY |
| **PR-C5** | the local registry moved to `scripts/lib/registry.ts` (the site imports it from there), serving the create package; `scripts/matrix.ts` for the base set | the site's `bun run pages` still green; the matrix base set |
| **PR-C6** | modules `jobs`, `cache`, `sql` | matrix: those sets |
| **PR-C7** | modules `auth` (with `sql`) and `encryption` | matrix: those sets; better-auth floor column? (Q14) |
| **PR-C8** | module `ui` | matrix: `ui+jobs`, `all` |
| **PR-C9** | base `nest` (one role per file, the Nest conventions skill) | matrix: `nest`, `nest+all`; Nest matrix column 11.2.7? (Q14) |
| **PR-C10** | docs: the package README, the site page "Start a new app", `start.mdx` and the package quick starts mentioning it, the skill (`build-skill.ts`), `llms.txt` via the site build | `cd site && bun run build`, `bun run pages` for the new page, `bun scripts/build-skill.ts --check`, `bun scripts/docsSync.ts` |
| **PR-C11** (optional) | the `create-bunnery` shim (option C) and the GitHub Actions workflow (§9.4) | the matrix through the shim |

Each PR's behaviour lands with its README text (the docs-in-sync rule); the
site page lands in PR-C10, once the command exists in a release (the page's
`bun create bunnery` must install something real for `bun run pages`, which
the local registry gives before the release).

## 11. Docs to update

- **`packages/create/README.md`**: the command, every flag, the modules and
  what each adds, the modes (prompts, CI, agents), versions, platforms, "what
  to do next". Written for a reader who has never seen the repo (no plan
  references, CLAUDE.md's rule).
- **The site**: a page "Start a new app" (address open: `/start/new-app/`,
  or the home page's first step), its code from
  `examples/docs/start/new-app/` like every page's; `start.mdx` gains a
  first line ("Or start from a working app: `bun create bunnery`"); each
  package's quick start a one-line aside where a module exists
  (`bun create bunnery --with jobs`); `site/src/sections.ts` menu entry;
  `planned.json` if linked early.
- **The skill**: the hand-written part of `SKILL.md` ("How it works": start a
  project with `bun create bunnery --with …`, the flags an agent should pass,
  `--yes` or `--no-interactive`, never `-y`), a reference file
  `references/create.md` if `reference.json` picks the README (build-skill
  regenerates it), and the AGENTS.md the scaffold writes pointing at the
  skill.
- **Package READMEs**: an "Install" line in each module's README showing
  the scaffold option (each is a README change, so the site build runs).
- **CLAUDE.md**: the package list, the matrix command and when it runs, the
  twelfth-member counts.
- **`docs/releasing.md`**: the create package's version must equal the
  others' (it does by lerna); after publishing, check `bun create
  bunnery@<version>` in a scratch folder.
- **`docs/plans/README.md`**: the plan's row.

## 12. Estimates

Agent-hours (estimates): PR-C1 4 h; PR-C2 5 h; PR-C3 6 h; PR-C4 6 h
(prompts); PR-C5 5 h; PR-C6 6 h; PR-C7 8 h (better-auth and keys); PR-C8 4 h;
PR-C9 6 h; PR-C10 6 h; PR-C11 3 h. About **60 agent-hours**.

Runtime (estimates, nothing run): the package's unit tests a few seconds;
one matrix set ~20–40 s (an install from the local registry with a warm
cache, a type check, lint, tests, a start), so ~2 min for the per-PR pair
and ~6–8 min for all ten sets; a cold Bun cache adds the first install's
download (~1 min). The site page through `bun run pages` ~7 s.

## 13. Open questions

1. **The npm name**: `create-bunnery` (`bun create bunnery`), `@bunnery/create`
   (`bun create @bunnery`), or both with one a shim (proposed)? Reserve the
   name now (PR-C0)?
2. **The add-on flag**: `--with jobs,cache` (proposed), `--add`, one boolean
   per package (`--jobs --cache`), or both forms?
3. **The base**: `--base common|nest` (proposed), `--template api|nest`, or
   `--nest`?
4. **Module set and names**: `jobs`, `cache`, `sql`, `auth`, `ui`,
   `encryption`, base `nest`, as proposed? Does `ui` set up the security
   control plane (`createSecurityApi`) itself, or require `jobs`?
5. **The core**: is @bunnery/security in every app by default (proposed, per
   the brief), with a `--without security` escape, or a module too?
6. **Prompts**: native (proposed, dependency policy) or `@clack/prompts`?
7. **The client map**: generated at scaffold time after install, and shipped
   pre-generated for `--no-install` (proposed)?
8. **`engines.bun` of the generated app**: `>=1.4.4` (`bun lint` exists) or
   `>=1.5.0`?
9. **The local registry**: move `site/src/registry.ts` to `scripts/lib/`
   (proposed), or have the matrix import it from the site?
10. **`.env`**: write only `.env.example` (proposed), or also a `.env` with
    the non-secret defaults?
11. **`@bunnery/*` ranges in the app**: `^x.y.z` (proposed), `~x.y.z`, or exact?
12. **Other platforms**: add a GitHub Actions workflow for macOS and Windows
    (proposed, PR-C11), or state them untested?
13. **Counting**: is the create package "the twelfth package" in the site's
    and CLAUDE.md's counts, or a tool beside the eleven?
14. **Matrix columns**: do the `auth` and `nest` sets also run against
    better-auth's floor (1.7.8) and a Nest 11 column, or only the lock's?
15. **Agent rules**: write an `AGENTS.md` by default (proposed) and/or a
    `CLAUDE.md`, and should it suggest installing the bunnery Claude Code
    plugin?
16. **`--json` output and `--dry-run`**: in the first version?
17. **Templates**: real files with marked places (proposed), or file
    contents as strings in code as Hyper does?

## 14. Risks

- **Bun's short-flag refusal** (oven-sh/bun#7114): anyone typing
  `bun create bunnery app -y` gets Bun's error, not ours. Mitigation: long
  flags everywhere in docs and help; the Bun issue.
- **`bunx`'s one-day cache** serves a stale create package after a release;
  the README says `@latest`.
- **Name squatting** of `create-bunnery` before it is published (PR-C0).
- **Generated code rots** as the packages change: the matrix catches
  compile, lint and test failures, but not a template that still compiles
  while teaching an outdated pattern. The docs-in-sync rule should name the
  templates: a behaviour change in a package updates its template module in
  the same PR.
- **better-auth and Nest versions** move independently of ours; the
  third-party table can drift; the matrix installs real versions and fails
  on a break.
- **Security defaults in a starter** are copied into production: the
  policy must be safe as written (no dry run left on, a trust-proxy default
  of "none", no placeholder secret accepted: `env.ts` refuses
  `change-me…` values).
- **The matrix needs the network** for third-party packages (npm through
  the local registry); offline it fails visibly, never silently passes.
- **Windows and macOS** untested without a runner (§9.4).

## 15. As built: the modules (C6 to C9)

Changes from the sections above, each decided before it was built:

- **One URL setting per backend** (the user, 2026-12-26), in place of §6.3's
  two: `JOBS_URL` (unset: the memory driver; `redis://`/`rediss://`: Redis;
  any other URL or a SQLite path: the SQL driver) instead of `JOBS_DRIVER`
  and `JOBS_URL`, and `CACHE_URL` (unset: memory; `redis://`/`rediss://`:
  Redis) instead of `CACHE_STORE` and `CACHE_URL`. The scheme picks the
  driver.
- **`ENCRYPTION_PRIVATE_KEYS`** (the user, 2026-12-26), the `bxk1.…` value
  `bunx @bunnery/encryption keygen` prints and the name @bunnery/encryption's
  README uses, instead of `ENCRYPTION_KEYS_DIR` and a `keys/` folder.
  `DATABASE_URL`, `BETTER_AUTH_SECRET` and `BETTER_AUTH_URL` are as §6.3.
- **Two files every app has** (main, 2026-12-26): `src/lifecycle.ts`
  (`onClose(app, fn)` and `closeApp(app)`; `src/server.ts` closes the app
  through it, so a SIGTERM closes the jobs' workers, the cache and the
  database after the server), and `test/setup.ts`, the tests' preload
  (`bunfig.toml`'s `[test] preload`), whose marked places
  `// bunnery:test-imports` and `// bunnery:test-env` take each module's
  test-only settings (an in-memory `DATABASE_URL`, a secret made for the
  run), so `bun test` needs no `.env`.
- **The routes each module adds** (main, 2026-12-26): jobs `POST /welcome`
  and `GET /welcome/:id`; cache `GET /squares/:n`; sql `GET /notes` and
  `POST /notes`.
- **The modules' templates are not type-checked in place**: they read their
  settings (`env.JOBS_URL`) from `src/env.ts`, which has them only once a
  module's line fills it, so `templates/tsconfig.json` lists their folders in
  `rootDirs` but not in `include`, and `__tests__/composedApps.test.ts`
  checks them in each option set's app.
- **The matrix may give a start the secrets a set requires**, made at run
  time, since a required secret correctly stops a start with no `.env`.
- **Auth and encryption (C7)**, as built:
  - auth's routes are better-auth's under `/api/auth` and `GET /me`
    (`requireSession`); with security, the `POST /login` stub is gone and
    `authSignInProfiles()` puts better-auth's sign-in under the `login`
    profile, which the `login` limit now names (`profile: "login"` instead
    of `routes: ["POST /login"]`), and better-auth's own limiter is off.
    Its markers are registered by the template, hidden from the documents,
    instead of `app.use(signIn.router)`, which puts them in the typed client
    (bunnery/bunnery#1431).
  - Security marks better-auth's routes, so better-auth must exist before
    security is installed: a new marked place, `// bunnery:open`, between
    the adapter and `// bunnery:install`, where an auth app opens its
    database (`openDatabase()`) and makes better-auth (`createAuth(db)`);
    `installDatabase(app, db)` then takes the opened one. A second new place,
    `// bunnery:auth-options` in `src/auth.ts`, takes the options that
    depend on the rest of the app (`rateLimit: { enabled: false }` with
    security).
  - encryption is not coupled to auth: its `encryptedRoute()` is on
    `POST /secure/echo` alone, and the app's typed client for it is
    `createEncryptedApi()` (`src/client/encrypted.ts`, `encryptRoutes()`
    over the generated map, the public key loaded from
    `GET /encryption-keys`). Encrypting better-auth's sign-in is left to the
    app (@bunnery/auth's README, "Mounting").
  - `gen:client` and `check:client` preload `test/setup.ts`
    (`BUN_OPTIONS=--preload=./test/setup.ts bun-client generate …`): a
    required secret would otherwise stop `createApp()` with no `.env`, and
    the generator no longer makes `data/app.sqlite` or reaches a server.
  - A setting that is not valid is reported in one message: `src/server.ts`
    imports `env.ts` and `app.ts` inside `start()`, so `env.ts`'s refusal
    reaches its `catch` instead of printing a stack trace.
  - A part's `setup` lines (an installer field) come first among the next
    steps: the secret to set before `bun run dev`.
  - The matrix starts an auth or encryption set once without its secret,
    which must be refused, then with one made for the run (`randomBytes(48)`
    as base64, and the app's own `bunx @bunnery/encryption keygen`).
  - Each wrong-password sign-in hashes a password, at argon2id's default
    costs about 1 s on a loaded machine, so the sign-in limit's test (six
    sign-ins) ran past bun:test's 5 s. The tests hash at the lowest cost:
    `src/passwords.ts` (`passwordHashing()`, `hashPasswordsForTests()`,
    called from `test/setup.ts`), with no setting a deployment could turn
    on. Measured at a load of 40–55: the test 1.3 s against 4.8–5.7 s.
- **The admin consoles (C8)**, as built, on the user's decisions of
  2026-12-26:
  - `ui` implies `auth` (and so `sql`); the implications are now worked
    out until nothing more comes in. `--ui --without security` without
    `jobs` is still refused; with `jobs` it makes the jobs console alone.
  - The better-auth session is the operator. `src/admin.ts` serves
    @bunnery/ui's sign-in pages at `/auth` (`authUi`, sign-up on, landing on
    `/admin/security`, or `/admin/jobs` without security), whose
    `unauthorized` the consoles share. `src/securityConsole.ts`:
    `createSecurityApi` at `/admin/security-api` on `memoryStore()`, both
    Ed25519 keys and the bans secret made at start, `authOperator`,
    `authOperatorNames`, `sessionStepUp` (10 minutes) over `stepUpHandler`
    at its default path, `securityUi` at `/admin/security`.
    `src/jobsConsole.ts`: `createJobsApi` at `/admin/jobs-api` and `jobsUi`
    at `/admin/jobs`; the jobs context publishes its events with ui.
  - `SECURITY_OWNERS` (optional, better-auth user ids) operates both
    consoles: the security API's `owners`, and the jobs API's `authorize`
    (401 signed out, 403 otherwise). Unset, the security API is given
    `authorize: () => false`, so every console call is 403. The pages'
    `authorize` is `authorizeUi(auth, [{ allow: ["*"] }])`: any signed-in
    user gets the shell, and the APIs decide.
  - The typed client is generated from `src/documents.ts`
    (`generateOpenApi` with a `filter` leaving `/admin/`, `/auth/` and
    `/api/auth-step-up/` out) through the ui installer's own `gen:client`
    and `check:client` (`clientScripts()` in `lib/installers/common.ts`),
    since a mounted router cannot be left out of the documents yet
    (bunnery/bunnery#1435; with the consoles in it the map was 1.3 MB).
    The in-repo `generateClient(app, check)` runs whatever the composed
    app's script says.
  - `createJobsApi` takes an untyped `BunJobs` (bunnery/bunnery#1434), so
    `src/jobsConsole.ts` casts the context, with a comment linking it.
- **The nest base (C9a)**: `templates/base-nest/` and `core/security-nest/`,
  one role per file (`app.module.ts`, `app.controller.ts`, `app.dto.ts`,
  `app.interface.ts`, `hello/hello.{controller,service,dto}.ts`,
  `security/security.{module,controller,dto}.ts`). The marked places keep
  their names: `imports` above `AppModule`, `install` inside its `imports`
  array, where a part adds its Nest module. `createApp()` (`src/app.ts`)
  returns `{ nest, router, fetch, close }`: `router` is what
  `bun-client generate --export createApp` documents (an object with a
  router), `fetch` what the tests call, so the scripts are the common
  base's. `src/main.ts` turns on `enableShutdownHooks()`: Nest ends the
  process with the SIGTERM it received once its hooks have run, so a nest
  app exits with status 143, which the matrix and the examples accept for
  that base only. The matrix and the examples start the file the app's
  `start` script names. The base's own map is `nest-without-security`'s;
  each nest set's shipped map equals its common twin's, checked by
  `__tests__/nestBase.test.ts` and by `examples/create/04-nest/client.ts`
  from apps generating their own. The templates are checked in place by a
  project of their own, `templates/nest-check/`.
- **The packages on the nest base (C9b)**: `templates/modules-nest/<package>/`,
  chosen by each installer from `selection.base`, with the same settings,
  routes, tests and maps as the common modules. Jobs: `JobsModule`
  (`BunJobsModule.forRootAsync` with the same `jobsDriver()`, and
  `registerQueue` with the job schema and three attempts), `WelcomeQueue`
  as the queue's type and token (`@QueueToken`), and `JobsService` as the
  `@Processor`, whose `onModuleInit` calls `count()` so a bad `JOBS_URL`
  stops the start. Cache: `AppCacheModule` (`BunCacheModule.forRootAsync`,
  global). SQL: @bunnery/nest has no SQL entry, so `DatabaseModule` (global)
  provides the app's own `DatabaseService`, opened by a factory and closed
  in its `onApplicationShutdown`; its test proves the client is closed
  after `app.close()`. New sets: `nest+jobs`, `nest+cache`, `nest+sql`, and
  the composed `nest+jobs+cache+sql` beside its twin
  `common+jobs+cache+sql`.
- **Auth and encryption on the nest base (C9c)**: `modules-nest/auth/`
  (`AppAuthModule`: a global `AuthInstanceModule` providing
  `AppAuthService`, whose `createAuth(db)` takes the same options as the
  common app's over `DatabaseService`, and `AuthModule.forRootAsync` with
  `refusals: "problem"` (bunnery/bunnery#1437, the user's decision), so
  `AuthGuard`'s `401` is `requireSession()`'s Problem Details body; `GET /me`
  is `MeController`, `@UseGuards(AuthGuard)` and `@CurrentUser()`), its own
  copy of `src/passwords.ts`, held identical to `modules/auth`'s by
  `nestBase.test.ts`, and C7's test-setup lines. With security the core is
  `core/security-auth-nest/` instead of `core/security-nest/` (no
  `POST /login` stub): `SecurityModule.forRootAsync` with the `login` limit
  on `profile: "login"`, and `SignInProfilesService`, which registers the
  sign-in markers hidden on the router in `onModuleInit` (#1431), as the
  common template does. `modules-nest/encryption/`: `AppEncryptionModule`
  (`EncryptionModule.forRoot({ keys })`), `@Encrypted()` on
  `POST /secure/echo`, and the common app's encrypting client. The sign-in
  limit's test takes the common app's fix (the tests' cheap hash) and no
  longer raises its timeout. New sets: `nest+sql+auth`,
  `nest-without-security+sql+auth` and `nest+encryption`, whose maps equal
  their twins'. Examples `04-nest/auth.ts` (the `401` compared with the
  common app's, the stored hash at `m=65536,t=2`) and
  `04-nest/encryption.ts`. `ui` stays in `NOT_YET_ON`.
- **The ui module on the nest base (C9d).** `NOT_YET_ON` is gone: every
  module is available on both bases. `modules-nest/ui/` is `src/admin/`
  (`AdminModule.forRoot(afterSignIn)`, global, whose `AdminService` mounts
  `installSignIn()`'s pages in `onModuleInit`; `ADMIN_PATHS`, `operatorOf`,
  the `SignInRedirect` interface) and `src/documents.ts`;
  `modules-nest/ui-security/` is `src/security-console/`
  (`SecurityConsoleModule`, `SecurityConsoleService` calling
  `installSecurityConsole()` in `onModuleInit` and closing the control plane
  in `onApplicationShutdown`); `modules-nest/ui-jobs/` is
  `src/jobs-console/` (`JobsConsoleModule` importing
  `BunJobsApiModule.forRootAsync` with the `operatorOf` authorize, and
  `JobsConsoleService` calling `installJobsConsole()` with the API it
  injects), plus its own `src/jobs/jobs.module.ts`, the jobs module's with
  `publishEvents: true` (a test holds the two to those two lines). The
  consoles' routers are mounted on the BunRouter below Nest's pipeline, so
  @bunnery/nest's SecurityModule gives them its early and response stages
  and not its route stage (sent to the bugs agent for triage). No cast: the
  jobs API comes through `BunJobsApiModule`. New sets `nest+sql+auth+ui`,
  `nest+jobs+sql+auth+ui` and `nest-without-security+jobs+sql+auth+ui`,
  whose maps equal their twins'. Example `04-nest/ui.ts` walks both apps
  (signed out, signed in, an owner after a restart) and compares every
  answer.
